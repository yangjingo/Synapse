# DeepInfer 的分布式推理链路：Router、P/D 与 KV 数据路径

从 PrefixMatch 与 Quota-aware LB，到 P/D Startup、Mooncake TransferEngine 和 KV Cache Pooling。

> **核心判断：** Router 决定请求发给谁，P/D 决定计算阶段如何协作，KV Transfer 负责请求内交接，KV Pooling 负责跨请求复用。

> **Evidence baseline：** main@2eea906c8aa9；integration/pd-1130@a62cefe8860f。PR #231 closed / unmerged to main。

## 01 · 三平面协作决定分布式推理的优化空间

推理服务需要同时管理请求、计算与状态。控制面承担接口适配、负载感知和调度决策；执行面完成模型 Forward；数据面负责 KV 的存储与移动。

**DeepInfer 的服务化与 P/D 改造先建立控制面和数据面的协作基础，再为执行面优化释放空间。**

![Figure 1: Three planes of inference serving](figures/context.svg)

三平面图表达的是系统目标，不是 11/30 的性能结果。当前版本的视觉编码仍内嵌 P 实例，后台异步读写也需要通过真实负载验证与计算的重叠程度。

## 02 · 四个模块串起 DeepInfer 的分布式推理链路

一个在线请求进入 DeepInfer 后，会先经过 Router 选择执行实例，再由 P/D 两类实例完成不同的计算阶段。计算过程中，P 需要把当前请求的 KV/State 交给 D；后续请求还可能从共享 Store 复用已经计算过的前缀。

**Router 决定请求发给谁，P/D 决定计算阶段如何协作，KV Transfer 负责请求内交接，KV Pooling 负责跨请求复用。**

![Figure 2: Four responsibilities in DeepInfer distributed inference](figures/overview.svg)

这四个模块分别解决选路、阶段协作、请求内状态交接和跨请求复用。PrefixMatch 只查询元数据，不搬运 KV 字节；KV Transfer 与 KV Pooling 才分别承担请求内搬运和跨请求存储。

Reading Guide：下文按同一条请求链路推进。文章先解释 Router 如何结合前缀命中与负载选择实例，再解释 P/D 如何启动与协作，最后分别展开 KV Transfer 和 KV Pooling 的数据路径与资源生命周期。

## 03 · Router 用 PrefixMatch 估算可复用前缀，再用 Quota-aware LB 选择实例

长 Prompt 和多轮 Agent 请求会重复携带系统提示、工具定义和历史上下文。Router 如果只按请求数轮询，就无法区分一个需要完整 Prefill 的请求与一个可以复用大段前缀的请求。

**PD1130 的 Router 先查询共享 Store 的前缀元数据，再把命中长度用于 Prefill 成本估算，并分别通过 P/D Picker 选择执行实例。**

![Figure 3: Prefix matching and resume position](figures/prefix.svg)

### PrefixMatch 只回答“哪些前缀块存在”，不搬运 KV 字节

[router/src/backend/prefix_store.rs](https://github.com/cann-framework/cann-deepinfer-recipe/blob/a62cefe8860fa25bd27944a8794ac27b10d4b30b/router/src/backend/prefix_store.rs) 的 `query_prefix()` 根据已准备的 Prompt 生成 Block Hash / Shard Key，再批量查询 Store 元数据。当前实现每批最多查询 16 个 key，并在遇到第一个缺失块后停止扩展连续命中长度。多模态请求如果缺少可用的图片前缀配置，查询会直接降级为无命中。

Router 随后通过 `project_match()` 生成两个量：完整命中覆盖长度 `H = hit_blocks × block_size`，以及真正传给 P 的恢复位置 `S = max(0, H − block_size)`。实现会保留最后一个命中 Block 供 P 重新计算，避免把边界 Block 当作已经完全可恢复的数据。

当 `S > 0` 时，Router 生成精简的 `prefix_match`，包含 `resume_position`、`swa_valid_start`、`swa_key`、`hash_version` 和 `reason`。Router 不向 P 发送完整 key 列表或远端显存地址。P 的 API Server 会校验字段类型，Engine 侧的 [PrefixMatch](https://github.com/cann-framework/cann-deepinfer-recipe/blob/a62cefe8860fa25bd27944a8794ac27b10d4b30b/DeepInfer/deepinfer/engine/prefix_match.py) 再校验命中量是否按 Block 对齐、是否超出 Prompt，以及是否给后缀 Prefill 留出至少一个 Token。

**因此，Router PrefixMatch 是命中判定和恢复位置投影；真正的 Store Get 仍由 Engine 的异步 KV Pool 路径执行。**这两个动作处在不同组件，不能把“命中”误画成“数据已经进入 HBM”。

### Quota-aware LB 用两种评分逻辑分别处理 P 与 D

![Figure 4: Quota-aware stage selection](figures/lb.svg)

[REQ-SRV-06](https://github.com/cann-framework/cann-deepinfer-recipe/blob/2eea906c8aa9ddc1dbfa9b317b0773f154b1405e/docs/modules/serving-scheduler/REQ-SRV-06-quota-aware-lb.md) 将 P 和 D 的资源压力拆成不同量纲。P 侧更关心新增 Prompt 需要多少计算时间，D 侧需要同时考虑序列并发与 KV 容量。

| 阶段 | 估算与选择 | 保护机制 |
| --- | --- | --- |
| Prefill | cost(P,c)=k0·P·(P/2+c)+k1·P+k2 P = prompt_tokens − cached_tokens；c = cached_tokens。选择 backlog 最小的合格实例。 | backlog_ms + compute_quota ≤ compute_quota_limit ；等值候选轮询。 |
| Decode | score=(1−λ)·conc+λ·kv 。短请求偏重并发，长请求逐步偏重 KV 占用（长度包含 Prompt 与预期输出）。 | KV 水位默认硬阈值 95%；并发和 KV 计算都计入 Router 在途预留。 |

Router 的 `QuotaLedger` 在选择临界区内先写入预留，再把请求派发给实例。后续快照确认、请求清理或 TTL 到期会终止这笔预留。这个设计解决了一个常见竞态：同一份 200 ms 周期快照可能服务多个连续到来的请求，如果只看快照，Router 会在 Worker 上报前把请求重复压到同一个实例。

当前 [TwoStagePDRouter](https://github.com/cann-framework/cann-deepinfer-recipe/blob/a62cefe8860fa25bd27944a8794ac27b10d4b30b/router/src/routers/http/two_stage_pd_router.rs) 在 P 选择之前执行 PrefixMatch，并把 `cached_tokens` 带入 Prefill 成本估算；P 完成后再根据当时的 D 候选选择 Decode 实例。PrefixMatch 因而不仅优化缓存命中，也改变了 Router 对 P 侧计算成本的判断。

## 04 · READY 必须建立在 P/D 依赖完成初始化之后

一个 P/D 实例完成 EngineCore 进程启动，并不代表它已经具备安全接流的全部条件。实例还需要完成模型加载、CacheEngine 分配、P/D Worker Connector 注册和 Scheduler 侧参数绑定。READY 如果只表示进程构造结束，就无法准确表达这些依赖是否已经接好。

**设计文档把 P/D Connector 初始化和 READY 门禁放在启动链中；PD1130 当前代码已经定义相关能力，但显式 READY 门禁调用与 Worker Connector 初始化顺序仍需要核对。**

[REQ-EKV-16 的启动流程](https://github.com/cann-framework/cann-deepinfer-recipe/blob/2eea906c8aa9ddc1dbfa9b317b0773f154b1405e/docs/modules/epd-kv-transfer/REQ-EKV-16-pd-orchestration.md#L178)把配置生成、引擎构造、CacheEngine 分配、Connector 初始化、P/D 挂载和 READY 握手串成一条启动链。[REQ-EKV-01 的初始化流程](https://github.com/cann-framework/cann-deepinfer-recipe/blob/2eea906c8aa9ddc1dbfa9b317b0773f154b1405e/docs/modules/epd-kv-transfer/REQ-EKV-01-kv-transfer.md#L155)进一步规定 Worker 在 CacheEngine 分配后创建 KVConnectorWorker、初始化 MooncakeTE 和 LiveKVRegistry，并完成 HBM 注册，然后才进入模型 Warmup。

![Figure 5: PD1130 startup sequence and readiness boundary](figures/startup.svg)

![Figure 6: REQ-EKV-16 / REQ-EKV-01 startup contract compared with PD1130](figures/startup-review.svg)

### 差异一 · ensure_pd_ready() 已定义，但检查的启动路径没有调用它

[REQ-EKV-16 的启动伪代码](https://github.com/cann-framework/cann-deepinfer-recipe/blob/2eea906c8aa9ddc1dbfa9b317b0773f154b1405e/docs/modules/epd-kv-transfer/REQ-EKV-16-pd-orchestration.md#L588)明确在创建 Scheduler 后调用 `engine.ensure_pd_ready()`，并要求该门禁在 READY 之前检查交接配置、Worker Connector 和 Scheduler 侧绑定。

PD1130 在 [pd_startup.py](https://github.com/cann-framework/cann-deepinfer-recipe/blob/a62cefe8860fa25bd27944a8794ac27b10d4b30b/DeepInfer/deepinfer/engine/pd_startup.py#L18) 定义了 `ensure_pd_ready()`。[LLMEngine.ensure_pd_ready()](https://github.com/cann-framework/cann-deepinfer-recipe/blob/a62cefe8860fa25bd27944a8794ac27b10d4b30b/DeepInfer/deepinfer/engine/llm_engine.py#L1217) 也提供了包装方法。这个检查会验证 `kv_transfer_config`、Worker 的 `get_kv_connector_ready()` 和 `_kv_connector_scheduler_ready`。

但是，[EngineCore.build_engine()](https://github.com/cann-framework/cann-deepinfer-recipe/blob/a62cefe8860fa25bd27944a8794ac27b10d4b30b/DeepInfer/deepinfer/entrypoints/engine_core.py#L829) 调用 [LLMEngine.from_engine_args()](https://github.com/cann-framework/cann-deepinfer-recipe/blob/a62cefe8860fa25bd27944a8794ac27b10d4b30b/DeepInfer/deepinfer/engine/llm_engine.py#L685) 后，EngineCore 会继续构造 READY metadata 并在 [send_ready()](https://github.com/cann-framework/cann-deepinfer-recipe/blob/a62cefe8860fa25bd27944a8794ac27b10d4b30b/DeepInfer/deepinfer/entrypoints/engine_core.py#L1165) 处发送 READY。在这条被检查的 EngineCore → build_engine → LLMEngine 启动路径中，没有找到显式的 `ensure_pd_ready()` 调用。

[test_pd_startup.py](https://github.com/cann-framework/cann-deepinfer-recipe/blob/a62cefe8860fa25bd27944a8794ac27b10d4b30b/DeepInfer/tests/engine/test_pd_startup.py) 直接测试了门禁函数的三项检查，但直接测试 helper 并不能证明 EngineCore 在发送 READY 前实际调用了它。因此，当前证据支持“门禁定义和单测存在，但启动调用点未找到”，还不足以证明某个线上实例已经因缺少该调用而错误接流。

### 差异二 · PD1130 在 Warmup 之后才接入 P/D Worker Connector

[REQ-EKV-01 的设计流程](https://github.com/cann-framework/cann-deepinfer-recipe/blob/2eea906c8aa9ddc1dbfa9b317b0773f154b1405e/docs/modules/epd-kv-transfer/REQ-EKV-01-kv-transfer.md#L155)把 `kv_connector_config` 传入 Worker 的 `init_cache_engine`。Worker 分配 CacheEngine 后，会在 `warm_up_model` 之前创建 P/D `KVConnectorWorker`、初始化 TE/Registry 并注册显存。设计流程随后执行 Warmup，再创建 C++ Scheduler 与 `KVConnectorScheduler`。

PD1130 的 [LLMEngine._init_cache()](https://github.com/cann-framework/cann-deepinfer-recipe/blob/a62cefe8860fa25bd27944a8794ac27b10d4b30b/DeepInfer/deepinfer/engine/llm_engine.py#L625) 先调用 Worker 的 `init_cache_engine()`，随后执行 `init_pd_split()` 和 `warm_up_model()`。[LLMEngine.from_engine_args()](https://github.com/cann-framework/cann-deepinfer-recipe/blob/a62cefe8860fa25bd27944a8794ac27b10d4b30b/DeepInfer/deepinfer/engine/llm_engine.py#L685) 只有在 `cls(...)` 构造完成后，才调用 `_init_kv_connector()`。该方法再调用 Worker 的 `init_kv_connector_worker()`，并注入 Scheduler timeout 与 Notify metadata。

这里需要区分两种初始化。[WorkerBase.init_cache_engine()](https://github.com/cann-framework/cann-deepinfer-recipe/blob/a62cefe8860fa25bd27944a8794ac27b10d4b30b/DeepInfer/deepinfer/worker/base.py#L331) 在分配 CacheEngine 后会调用 `init_kv_store()`；如果启用 KV Pooling，这一步会创建 Mooncake Store Client 并建立共享 TransferEngine。它属于 KV Pooling 的 Store 初始化，不等于 P/D 的 `KVConnectorWorker` 注册。WorkerBase 的 [init_kv_connector_worker()](https://github.com/cann-framework/cann-deepinfer-recipe/blob/a62cefe8860fa25bd27944a8794ac27b10d4b30b/DeepInfer/deepinfer/worker/base.py#L445) 注释也说明，P/D Connector 会复用此前创建的 TE 单例。

> 工程检视边界： 当前证据确认了设计顺序与 PD1130 调用顺序不同，但这本身不等于已经确认运行时故障。建议补充启动阶段事件时间线和集成测试，验证 P/D Worker Connector 是否在 Warmup 前完成注册、Connector 依赖缺失时是否阻断 READY，以及 Scheduler 侧绑定是否在 READY 前完成。REQ-EKV-01 已明确给出 Worker Connector → Warmup → Scheduler Connector 的顺序；当前实现需要通过集成测试证明这一顺序是否被满足。

## 05 · Router 先完成 P，再根据 P 的交接结果选择 D

两阶段请求的关键不是把请求同时发给两个实例，而是让 D 的请求依赖 P 的真实输出。P 只有在完整 Prefill 结束后，才能提供首 Token、已计算 Token 数和远端 KV 地址描述。

**PD1130 的 TwoStagePDRouter 先选择 P 并读取完整响应，再选择 D，把 P 返回的 kv_transfer_params 原样交给 D。**

![Figure 7: Two-stage request workflow](figures/orchestration.svg)

Router 收到 Client 请求后，由 Recipe 完成一次请求准备，并可在 P 选路前执行 PrefixMatch。Router 选择 P 后，构造 Prefill 请求，使用 `max_tokens=1`，让 P 完整计算 Prompt 并采样首 Token。P 返回首 Token 和 `kv_transfer_params` 后，Router 才选择 D，并将原始 Prompt、多模态输入和交接参数构造成 Decode 请求。

D 的 API Server 校验 `kv_transfer_params` 必须存在且为对象，并校验 `first_sampled_token` 是合法的 int32 Token ID。D 不把这个请求作为普通新请求入队，而是将远端交接信息写入 Sequence，交给 Scheduler 处理。对需要远端 KV 的请求，D Scheduler 进入 `WAITING_FOR_REMOTE_KV`，完成本地 Block/State 分配后登记 Pull 计划。Pull 完成后，Scheduler 把请求提升到 `prompted`，后续调度轮才执行 Decode。

首 Token 只应输出一次。D 的 API Server 负责把 P 生成的 `first_sampled_token` 注入响应；当 P 已经以 EOS/stop 结束，或有效生成预算只剩首 Token 时，D 可以走快捷结束路径，不再 Pull 和 Decode。

多模态请求有一个容易忽略的边界：Router 把原始 `multi_modal_data` 分别发送给 P 和 D，P/D 使用一致的多模态处理配置各自展开输入。KV 交接参数不承载原始图片或展开后的 Token 列表，D 必须验证本地展开后的序列长度与 P 报告的 `num_computed_tokens` 一致。

## 06 · Mooncake TE 让 D 直接读取 P 注册的 HBM

Prefill 完成后，D 需要获得 P 已经写入的 KV Block，以及可能存在的 State。把 KV 先复制到中转 Buffer 再转发会增加一次搬运和额外资源占用。REQ-EKV-01 选择让 D 主动读取 P 的已注册显存。

**KV Transfer 通过 Mooncake TE 注册两侧 live HBM，P 发布地址元数据并 Pin 住源资源，D 使用 PullWorker 直接 Read 到本地 Block/State。**

![Figure 8: Direct KV transfer](figures/transfer.svg)

P 侧的 Worker 初始化 Mooncake TE，并通过 `LiveKVRegistry` 注册 `gpu_blocks` 和 `gpu_states`。Prefill 完成时，C++ `KVConnectorScheduler::request_finished()` 裁剪本次请求的有效 Block，生成包含远端 Segment、Block ID、State Slot、布局版本、注册代次、已计算 Token 数和首 Token 的交接元数据。

当请求确实需要远端 Decode、首 Token 没有提前结束且不属于 `kv_no_pin` 快捷路径时，P 会对 Block 和 State 执行 Pin，并把资源放入 delayed-free 表。Router 不解析显存地址，也不搬运 KV；它只把 `kv_transfer_params` 透传给 D。

D 收到请求后，Scheduler 分配本地 Block/State，并把 Pull 计划交给 D Worker。PullWorker 根据源地址、目标地址和长度构造 Read Range，再调用 `read_with_notify()`。当前实现只在本地 Block stride 等于 Block bytes、且源和目标 Block ID 都连续时合并 Read；State 使用 `raw_slot` 逐字节复制，并校验两侧 State Slot 大小与布局。

D Read 完成后，TransferNotify 送到 P 的 NotifyListener。Listener 只把通知写入本地队列，随后由引擎主线程调用 Scheduler 的 `on_notify()`。P 收齐预期 rank 的通知后执行 Unpin 和释放；通知丢失时，P 的 delayed-free deadline 提供超时兜底。

D 在 Pull 尚未结束时收到 Abort，不能立即释放目标 Block/State，因为 DMA 可能仍在写入。PD1130 增加 `WAITING_FOR_REMOTE_KV_ABORT`，让请求终止与远端 Read 完成分开处理。这个机制保护的是传输期间的内存生命周期，而不是简单的请求状态。

![Figure 9: Source and target resource lifecycles](figures/transfer-lifecycle.svg)

> Boundary 当前方案要求 CP=1、P/D KV 布局一致，State 使用 raw_slot ，不走 staging。D Read 失败会终止当前请求；当前设计没有把它描述成 D 内部自动重试或 Router 自动重路由。

## 07 · KV Pooling 让后续请求复用已经写入 Store 的完整前缀块

直接 P/D Transfer 解决的是同一个请求从 P 到 D 的状态交接。多轮对话里的另一个问题是：下一轮请求可能重复携带上一轮已经计算过的系统提示、工具描述和历史前缀。这个问题需要共享 Store，而不是再次读取上一个请求的 P 实例显存。

**KV Pooling 用 Router PrefixMatch 找到可复用前缀，再由 Engine Scheduler 异步 Get 命中块、计算后缀，并在合适的生命周期节点异步 Put 完整块。**

![Figure 10: Shared KV pool and asynchronous Get/Put](figures/pooling.svg)

### Router 查询命中长度，Engine 才把 KV Get 到本地 HBM

Router 的 PrefixMatch 查询 Store 元数据并返回 `resume_position`。P API Server 校验并把它放进请求的 `extra`；Engine 的 `PrefixMatch` 负责把命中量校验成按 Block 对齐的 Token 数。随后 Scheduler 检查本地容量，分配命中前缀的 Block、Pin 住目标块，并为尚未计算的后缀预留 Block。

Scheduler 创建 `KVLoadTask` 后，把请求放入 `kv_loading`。KVPoolWorker 的后台 Get 线程根据 Token 和多模态特征生成 Store Key，再把 Store 数据写入对应的本地 HBM Segment。后台线程只负责 I/O 和 completion，不直接修改 Scheduler 队列或 BlockManager。

LLMEngine 在 step 边界轮询 completion，并由引擎主线程调用 `Scheduler.apply_kv_completion()`。Get 成功时，Scheduler 释放临时 Pin、保留请求持有的 Block 引用，把请求移入 `kv_ready`，再由后续调度计算后缀 Prefill。Get 失败时，Scheduler 释放前缀块与后缀预留、清空命中量，并把请求重新放回完整 Prefill 路径。

### Put 只写完整 Block，并把 HBM Pin 延续到写入完成

![Figure 11: Put completion owns the release point](figures/pool-put.svg)

P Prefill 在 Chunked Prefill 的剩余长度归零时才提交完整 Block；D Decode 则在请求结束、最终 Token 已记账后提交新增完整 Block。`KVPoolCoordinator` 在提交 Put 前调用 `pin_blocks()`，后台 Put 线程等待 KV 写入事件同步，再向 Mooncake Store 写入完整 Block。

Put completion 回到引擎主线程后，Coordinator 按 `task_id` 找到任务台账并调用 `unpin_blocks()`。请求结束不代表 Put 已完成，因此 Put 任务台账独立于请求生命周期；引擎关闭时也必须先停止接收任务、等待在途 Store I/O 结束，再释放引用。

Prefix Utils 在 PD1130 中进一步迁移到共享 Rust Core。PR #281 将 Key 计算、多模态几何和 Token 展开统一到 Rust 实现，并把 Key 版本升级为 `deepinfer-kv-v2`；旧 v1 Key 不会被 v2 命中，需要按普通 Prefill 重新生成。

> Pooling Scope REQ-KVP-04 当前限定单 Driver Worker / CP=1；设计文档没有承诺同一 Engine 多 Worker 的任务分发聚合，也没有把 SWA 远端加载纳入本期范围。Put 以完整 Block 为单位，不会把未完成的 Chunked Prefill 块写入 Store。

## 08 · 四个模块分别管理路由、阶段、请求内数据与跨请求状态

PrefixMatch、Quota-aware LB、Mooncake TransferEngine 和 Mooncake Store 都围绕 KV 与请求路由工作，但它们处理的对象、作用范围和生命周期并不相同。把这些机制混为一谈，会让命中查询、KV 字节搬运和跨请求复用看起来像同一条路径。

| 模块 | 要解决的问题 | 核心机制 | 作用范围 | 关键边界 |
| --- | --- | --- | --- | --- |
| Router | 请求发给谁 | PrefixMatch 查询 Store 元数据；Quota-aware LB 按 P/D 成本模型与负载快照选路 | 请求级选路 | PrefixMatch 不搬运 KV 字节；LB 通过 QuotaLedger 预留与释放计算配额 |
| P/D | 计算阶段如何协作 | P 完成 Prefill 并产出 t0；D 等待 KV 到位后接管 Decode | 同一请求的两个计算阶段 | Router 需要等待 P 的真实结果后再选择 D；t0 只输出一次 |
| KV Transfer | 请求内状态如何交接 | P HBM → Mooncake TE → D HBM；D Pull，TransferNotify 驱动源端释放 | 同一请求 P → D | CP=1、raw_slot、no staging；Pin / delayed-free 保护在途 Read |
| KV Pooling | 跨请求状态如何复用 | HBM ↔ Mooncake Store；异步 Get/Put 与 completion、Pin/Unpin | 跨请求前缀复用 | 只写完整 Block；当前实现边界包含单 Driver Worker / CP=1 |

部署时仍需核对最终生效的 `kv_connector` 与 `kv_pool_connector` 配置。PD1130 的 `MoRIIOConfig` 同时暴露了两类配置入口；不能只看旧 PR 中某个 Connector 名称，就推断运行时一定只启用直传或池化中的一条路径。

### 把四个模块落成回归测试

| 模块 | 必须覆盖的行为 | 通过证据 |
| --- | --- | --- |
| Router | 完整命中、部分命中、无命中、图片配置缺失、快照过期、QuotaLedger 清理 | PrefixMatch 恢复位置与 P 成本输入一致；P/D 选路不重复过载 |
| P/D | P 安全重试、P 返回 stop、max_tokens=1、多模态 P/D 输入一致、D 入口参数非法 | t0 只输出一次；D 只在 P 完成后被选定 |
| KV Transfer | 连续 Block 合并、padding、State 字节不匹配、Read 失败、Notify 丢失、D Abort 在途 Read | 数据完整；源端与目标端都不在 DMA 结束前复用内存 |
| KV Pooling | Get hit / partial / miss、Get 失败回退、Put 只写完整块、Engine shutdown | completion 幂等；每个 Pin 都恰好释放一次 |

当前 PR #233 的记录显示，池化代码完成了静态检查和 Python 编译检查，但当时没有执行完整单测与 A3 + Mooncake ST。文章只记录代码路径和已有验证，不给出未经实测的性能提升数字。

## 09 · PR 历史显示设计文档、联调代码和后续修复并不是同一个合入状态

main 设计基线为 [2eea906c8aa9](https://github.com/cann-framework/cann-deepinfer-recipe/commit/2eea906c8aa9ddc1dbfa9b317b0773f154b1405e)；PD1130 联调快照为 [a62cefe8860f](https://github.com/cann-framework/cann-deepinfer-recipe/commit/a62cefe8860fa25bd27944a8794ac27b10d4b30b)。截至 2026/12/02，两条分支处于 diverged 状态：PD1130 比 main ahead 74 commits、behind 6 commits。PR 状态需要按目标分支分别理解，不能把“代码进入联调分支”写成“已经合入 main”。

| 方向 | PR / 状态 | 主要内容 |
| --- | --- | --- |
| 设计文档 | #135 · main 已合入 #170 · main 已合入 | KV Transfer 设计；P/D 启动、编排与多模态展开口径。 |
| Router / P/D | #218 · 源 PR #222 · 源 PR #231 · closed / unmerged to main | TwoStagePDRouter、Quota-aware LB、P/D KV 交接核心链路汇入 PD1130。 |
| Router 修复 | #236 、 #243 、 #247 · PD1130 已合入 | 配额选路、P/D 交接、快照水位、D 入口校验与运维接口。 |
| KV Transfer 修复 | #255 、 #272 · PD1130 已合入 | 取消回收、Pull 在途保护、Abort 延迟释放与失败路径。 |
| KV Pooling | #233 · PD1130 已合入 | REQ-KVP-01～07：Store 初始化、PrefixMatch、异步 Get/Put、指标与测试登记。 |
| Prefix Utils | #281 · PD1130 已合入 | 共享 Rust Core、Key 编码统一、deepinfer-kv-v2。 |
| Quota 默认值 | #283 · PD1130 已合入 | 缺省计算配额上限调整为 600 秒。 |

> Branch Status PR #231 是建立 PD1130 联调基线的集成 PR；截至 2026/12/02，该 PR 已关闭但未合入 main。#222 的实现内容通过联调合流进入该分支，不能把 #222 本身标记为已合入。后续 #233、#236、#243、#247、#255、#272、#281 和 #283 则分别已合入 integration/pd-1130 。当前源码检视固定在 PD1130 commit {PD_SHA[:12]} ，避免将后续分支变更混入本次判断。

## 10 · 12/30 的性能优化仍依赖 11/30 联调链路完成验收

项目计划依次经过基础能力补齐、分布式推理能力构建和性能与稳定性优化三个阶段。11/15 对应混部部署，11/30 对应 P/D 分离部署，12/30 对应框架性能优化。

**11/30 阶段先验证跨实例请求与 KV 生命周期的一致性，12/30 阶段再推进 P/D 动态扩缩容、KV 分层传输和性能优化。**

![Figure 12: Milestone roadmap](figures/roadmap.svg)

截至 2026/12/02，11/30 联调目标仍有多模态 Message、Recipe 转换和池化端到端验证等事项需要闭环。12/30 的计划包含异常恢复与可维可测，不应被表述为当前已实现的能力。后续建议以 TTFT、TPOT、吞吐、Get/Put 时延、KV 水位和回收正确性作为验收口径。

## 11 · References 与源码入口

下面的链接按设计文档、Router、启动与编排、KV 数据路径分组。设计文档用于理解目标契约，PD1130 源码用于核对当前实现。

### Design Documents · main

- [REQ-SRV-06 · Quota-aware Load Balancing](https://github.com/cann-framework/cann-deepinfer-recipe/blob/2eea906c8aa9ddc1dbfa9b317b0773f154b1405e/docs/modules/serving-scheduler/REQ-SRV-06-quota-aware-lb.md)Prefix-aware P cost、P/D Picker、LoadSnapshotStore、QuotaLedger。
- [REQ-SRV-16 · API Server Startup and Deployment](https://github.com/cann-framework/cann-deepinfer-recipe/blob/2eea906c8aa9ddc1dbfa9b317b0773f154b1405e/docs/modules/serving-scheduler/REQ-SRV-16-start-up.md)deepinfer serve、EngineCore、READY、HTTP 服务装配。
- [REQ-EKV-16 · P/D Startup, Orchestration and KV Handoff](https://github.com/cann-framework/cann-deepinfer-recipe/blob/2eea906c8aa9ddc1dbfa9b317b0773f154b1405e/docs/modules/epd-kv-transfer/REQ-EKV-16-pd-orchestration.md)启动门禁、请求入口、P/D 交接、多模态与生命周期。
- [REQ-EKV-01 · Mooncake TE KV Transfer](https://github.com/cann-framework/cann-deepinfer-recipe/blob/2eea906c8aa9ddc1dbfa9b317b0773f154b1405e/docs/modules/epd-kv-transfer/REQ-EKV-01-kv-transfer.md)TE、LiveKVRegistry、Pull、Notify、Pin 与 delayed-free。
- [REQ-KVP-01 · Mooncake Store Initialization](https://github.com/cann-framework/cann-deepinfer-recipe/blob/2eea906c8aa9ddc1dbfa9b317b0773f154b1405e/docs/modules/kv-cache-pooling/REQ-KVP-01-mooncake-store-init.md) · [REQ-KVP-02 · PrefixMatcher](https://github.com/cann-framework/cann-deepinfer-recipe/blob/2eea906c8aa9ddc1dbfa9b317b0773f154b1405e/docs/modules/kv-cache-pooling/REQ-KVP-02-prefix-matcher.md) · [REQ-KVP-04 · Async Get/Put](https://github.com/cann-framework/cann-deepinfer-recipe/blob/2eea906c8aa9ddc1dbfa9b317b0773f154b1405e/docs/modules/kv-cache-pooling/REQ-KVP-04-async-kv-cache-get-put.md)Store 初始化、前缀 Key、异步读写和 HBM 生命周期。

### Implementation · integration/pd-1130

- [Router Prefix Store](https://github.com/cann-framework/cann-deepinfer-recipe/blob/a62cefe8860fa25bd27944a8794ac27b10d4b30b/router/src/backend/prefix_store.rs) · [Quota-aware Policy](https://github.com/cann-framework/cann-deepinfer-recipe/blob/a62cefe8860fa25bd27944a8794ac27b10d4b30b/router/src/policies/quota_aware.rs) · [TwoStagePDRouter](https://github.com/cann-framework/cann-deepinfer-recipe/blob/a62cefe8860fa25bd27944a8794ac27b10d4b30b/router/src/routers/http/two_stage_pd_router.rs)
- [serve.py](https://github.com/cann-framework/cann-deepinfer-recipe/blob/a62cefe8860fa25bd27944a8794ac27b10d4b30b/DeepInfer/deepinfer/entrypoints/cli/serve.py) · [engine_core.py](https://github.com/cann-framework/cann-deepinfer-recipe/blob/a62cefe8860fa25bd27944a8794ac27b10d4b30b/DeepInfer/deepinfer/entrypoints/engine_core.py) · [llm_engine.py](https://github.com/cann-framework/cann-deepinfer-recipe/blob/a62cefe8860fa25bd27944a8794ac27b10d4b30b/DeepInfer/deepinfer/engine/llm_engine.py) · [pd_startup.py](https://github.com/cann-framework/cann-deepinfer-recipe/blob/a62cefe8860fa25bd27944a8794ac27b10d4b30b/DeepInfer/deepinfer/engine/pd_startup.py) · [worker/base.py](https://github.com/cann-framework/cann-deepinfer-recipe/blob/a62cefe8860fa25bd27944a8794ac27b10d4b30b/DeepInfer/deepinfer/worker/base.py) · [test_pd_startup.py](https://github.com/cann-framework/cann-deepinfer-recipe/blob/a62cefe8860fa25bd27944a8794ac27b10d4b30b/DeepInfer/tests/engine/test_pd_startup.py) · [api_server.py](https://github.com/cann-framework/cann-deepinfer-recipe/blob/a62cefe8860fa25bd27944a8794ac27b10d4b30b/DeepInfer/deepinfer/entrypoints/api_server.py)
- [C++ Scheduler](https://github.com/cann-framework/cann-deepinfer-recipe/blob/a62cefe8860fa25bd27944a8794ac27b10d4b30b/DeepInfer/csrc/engine/scheduler.hpp) · [KVConnectorScheduler](https://github.com/cann-framework/cann-deepinfer-recipe/blob/a62cefe8860fa25bd27944a8794ac27b10d4b30b/DeepInfer/csrc/engine/connector_scheduler.hpp)
- [Mooncake KVConnectorWorker](https://github.com/cann-framework/cann-deepinfer-recipe/blob/a62cefe8860fa25bd27944a8794ac27b10d4b30b/DeepInfer/deepinfer/kv_cache/transfer/backends/mooncake/worker.py) · [PullWorker](https://github.com/cann-framework/cann-deepinfer-recipe/blob/a62cefe8860fa25bd27944a8794ac27b10d4b30b/DeepInfer/deepinfer/kv_cache/transfer/backends/mooncake/pull_worker.py) · [Worker Base / Store Registration](https://github.com/cann-framework/cann-deepinfer-recipe/blob/a62cefe8860fa25bd27944a8794ac27b10d4b30b/DeepInfer/deepinfer/worker/base.py)
- [KVPoolWorker](https://github.com/cann-framework/cann-deepinfer-recipe/blob/a62cefe8860fa25bd27944a8794ac27b10d4b30b/DeepInfer/deepinfer/kv_cache/pool/worker.py) · [KVPoolCoordinator](https://github.com/cann-framework/cann-deepinfer-recipe/blob/a62cefe8860fa25bd27944a8794ac27b10d4b30b/DeepInfer/deepinfer/kv_cache/pool/kv_pool_coordinator.py)
