# Mooncake 如何让 vLLM 跨实例传输和复用 KV Cache？

代码 Agent 第一轮发送 32K token，工具返回约 1K token 后，它把旧上下文和新结果一起发回。如果请求落到另一台实例，服务端需要决定该复用哪些状态，以及它应该等待回读还是直接重算。

**vLLM 用 P/D Connector 交接当前请求的 KV，用 Mooncake Store 复用跨请求的前缀。** 两条路径分别受传输完成和有效恢复边界约束。本文用三组实战区分交接提速、前缀复用和窗口重放，最后用 MFlashKV 说明 Decode 期间的 SSD 读请求为何需要另一套调度。

## 多轮 Agent 请求重复携带长前缀

同一个 Agent 在第二轮只追加少量工具结果，但服务端仍会收到大段旧上下文。

**前缀缓存允许推理引擎跳过已经计算过的前缀，P/D 分离允许服务端独立配置两类实例。**

### 1.1 为什么一个 Agent 任务会产生多轮推理请求？

假设一个代码 Agent 第一轮输入包含系统指令、仓库上下文和对话记录，共 32K token。模型调用工具后，工具返回约 1K token；**下一轮通常会把已有上下文和新结果一起发回**。这只是示意，具体长度和前缀是否一致取决于模板、工具结果与上下文管理。

第一轮需要处理长输入；随后生成过程逐 token 进行。第二轮虽然只追加少量内容，完整请求却可能再次包含大段旧前缀。并发 Agent 的 prompt 长度、输出长度与到达间隔又各不相同，因此**推理服务既要处理阶段间的资源竞争，也要避免重复计算**。

**多轮 Agent 的计算机会来自反复出现的长前缀。** 上面的 32K 请求是示例。vLLM 团队从 610 条 Codex / SWE-bench Pro trace 中提取了每轮的中位数，这些 trace 到第 30 轮时的上下文约为 80K token，而每轮通常只新增数百到数千个 token。实例若能恢复前面算过的状态，就有机会跳过这部分重复的 Prefill。 [vLLM 原文](https://vllm.ai/blog/2026-05-06-mooncake-store#agentic-workloads-are-reshaping-llm-serving)

![官方 Figure 1。Codex 的每轮请求复用长前缀，工具返回增加少量新输入。](https://vllm.ai/blog-assets/figures/2026-05-06-mooncake-store/agentic_trace.svg)

*原文 Figure 1。每一行代表一次模型调用。读者可以沿着前几轮看系统提示、历史内容和工具输出怎样累积成下一轮的前缀。 [vLLM 官方博客](https://vllm.ai/blog/2026-05-06-mooncake-store#agentic-workloads-are-reshaping-llm-serving)。*

### 1.2 P/D 分离解决了什么问题，又带来了哪些开销？

Prefill 并行处理输入，Decode 逐步生成输出；两者的资源需求和延迟目标不同。在适合的负载下，**P/D 分离允许两类实例独立配置和扩容，减少相互干扰**。但 P 算出的 KV 得送到 D，**网络、跨节点排队和块生命周期就进入了首 token 的关键路径**。是否值得拆分仍要与混合部署实测比较。 [vLLM P/D 文档](https://docs.vllm.ai/en/latest/features/disagg_prefill/)

### 1.3 Prefix Cache 如何减少重复计算，为什么还需要 KV 池？

Prefix Cache 按可复用前缀保留结果，后续请求可以跳过已命中部分的计算。若第二轮被路由到另一台机器、原实例缓存被驱逐，或本地显存不够，原先计算过的状态未必仍在当前实例里。**KV 池化的思路是把集群里的额外内存或存储组织成共享缓存，让不同实例能够查询和回读**；它有查询、传输和存储成本，**命中并不必然比重算快**。

P/D 和 Prefix Cache 可以独立使用，也可以组合；Agent 负载使二者的组合更有吸引力，但这不是所有部署的必选项。**当前请求要交接，后续请求要复用**：这两件事把我们的注意力带向同一份 KV，却有不同的目标和生命周期。

## Mooncake 将请求交接与共享缓存分开

第一轮需要把刚算出的 KV 交给 D。下一轮如果换了 P，服务端还需要找到已经保存的前缀。

**Transfer Engine 搬运 KV，Store 管理共享对象，vLLM 负责模型执行和实例内调度。**

**Mooncake 提供通信和存储基础设施，vLLM 继续负责模型执行与实例内调度**。下图只展示本文关注的组件与路径；路由、Store 和直传可以按部署选择，Conductor 不是使用 Store 的必选依赖。 [Mooncake 架构](https://github.com/kvcache-ai/Mooncake/blob/main/docs/source/design/architecture.md)

![Mooncake 组件与 KV 数据路径](figures/figure-01-mooncake-overview.svg)

*图中展示当前请求的 P/D 交接，以及后续请求通过共享池复用前缀的路径。*

图中的箭头是职责示意，**不表示 Master 转发 KV 字节，也不表示每个请求都会走 Store**。

### 2.1 Mooncake 的三个组件如何分工？

| 组件 | 解决的问题 | 边界 |
|---|---|---|
| **Transfer Engine** | 在注册的内存区域之间发起批量读写，可用于 P→D 直传，也为 Store 搬运数据 | 本身不决定请求调度和缓存淘汰；实际协议依硬件与配置选择 |
| **Mooncake Store** | 管理共享对象、副本与容量，供实例写入和回读 | Master 管元数据和位置，客户端通过数据路径传输对象；Store 命中不代表已在设备可用 |
| **Conductor（可选）** | 汇总缓存事件和前缀位置索引，供 Router 查询 | 缓存位置是路由输入；它不替代 vLLM 的实例内 Scheduler |

这里的“三个”是理解本文 KV 路径的三个组成部分，并非 Mooncake 项目全部组件。Mooncake 还包含 PG/EP 等能力；**原始论文的全局调度设计也不应直接等同于开源 Conductor 的具体实现**。 [Transfer Engine](https://github.com/kvcache-ai/Mooncake/blob/main/docs/source/design/transfer-engine/index.md) · [Store](https://github.com/kvcache-ai/Mooncake/blob/main/docs/source/design/store/mooncake-store.md) · [Conductor](https://kvcache-ai.github.io/Mooncake/design/conductor/conductor-architecture-design.html)

## 部署者按用途配置两个 Connector

同一套服务可以只做 P/D 交接，也可以同时接入共享前缀池。

**MooncakeConnector 接入当前请求的直传，MooncakeStoreConnector 接入跨请求的对象查询与读写。**

### 3.1 两种 Mooncake Connector 分别接入了什么能力？

| 接入点 | 用途 | 是否要求 Store |
|---|---|---|
| `MooncakeConnector` | 当前请求的 P/D 点对点交接 | 不要求 |
| `MooncakeStoreConnector` | 访问共享池，写入与跨实例复用 | 要求 |
| `MultiConnector` | 在同一 vLLM 入口组合多个 Connector | 取决于被组合的组件 |

按 [vLLM MooncakeConnector 指南](https://docs.vllm.ai/en/latest/features/mooncake_connector_usage/)，最小 P/D 示例分别在 P、D 启动；随后由 proxy 关联请求。模型、网络地址、环境及命令需按实际部署调整：

```bash
# P 节点
vllm serve Qwen/Qwen2.5-7B-Instruct --port 8010 \
  --kv-transfer-config '{"kv_connector":"MooncakeConnector","kv_role":"kv_producer"}'

# D 节点
vllm serve Qwen/Qwen2.5-7B-Instruct --port 8020 \
  --kv-transfer-config '{"kv_connector":"MooncakeConnector","kv_role":"kv_consumer"}'

# Proxy：在有对应 vLLM 示例脚本的环境中运行
python examples/disaggregated/mooncake_connector/mooncake_connector_proxy.py \
  --prefill http://P_HOST:8010 --decode http://D_HOST:8020
```

**上面仅启用直传，不会自动建立共享池**。若还需要跨实例复用，要部署 Store Master 和提供容量的 Store client，准备 `MOONCAKE_CONFIG_PATH`，并按 [Store Connector 官方指南](https://docs.vllm.ai/en/stable/features/mooncake_store_connector_usage/) 配置各实例的 `MultiConnector` 和角色。Store 单实例卸载可以单独使用；组合配置和字段以部署版本为准。生产部署还需检查模型、分片、地址、注册与实际数据可达性。

### 3.2 启动后，Mooncake 和 vLLM 分别管理什么？

| 层次 | 控制与管理 | 数据在哪里 |
|---|---|---|
| 集群 / Mooncake 层 | Router 选择实例；可选 Conductor 提供位置索引；Store Master 管理对象位置、副本及生命周期 | 共享池 DRAM，按配置可扩展至 SSD 等层；Transfer Engine 在端点搬运 |
| vLLM 实例 / EngineCore 层 | Scheduler 管请求准入与执行；KVCacheManager 管本地逻辑块；Connector 调度侧协调查找、分配与异步状态 | Worker 持有设备 KV tensor；Connector Worker 执行传输并回报结果 |

接下来从一台实例内部出发，沿请求走到远端，再回来确认它能否继续运行。

## vLLM 等到远端 KV 可读后才推进计算

D 已经拿到了交接描述，但分配好的目标块仍可能在等待数据。

**vLLM 调度器通过 Connector 取得传输状态，并在目标块可用后调度后续计算。**



### 4.1 EngineCore 内的 Scheduler、KVCacheManager 和 Worker 如何协作？


![vLLM Scheduler 与 Connector 的调度侧和执行侧](figures/figure-02-instance-scheduler.svg)

*YJ’s note — Scheduler 先把目标块和任务交给 Worker，Worker 的完成回报再让请求具备下一轮准入条件。建议依据 [KVConnectorFactory](https://docs.vllm.ai/en/latest/api/vllm/distributed/kv_transfer/kv_connector/factory/) 和 [KVConnectorBase_V1](https://docs.vllm.ai/en/v0.33.0/api/vllm/distributed/kv_transfer/kv_connector/v1/base/) 绘制。*


**P 已经算完，为什么 D 还不能立即执行？** D 除了需要知道远端数据的位置，还必须为它分配可写入的本地块，并等待传输完成。以文档中的 MooncakeConnector push 路径为例，D 先确定本地已有多少前缀，再为缺失的 KV 分配目标块。D 发送控制消息，带上关联两端请求的 transfer ID 与目的地址。P 侧发起实际写入，数据从 P 流向 D。这里有两个方向：**控制请求 D → P，数据写入 P → D**。 [MooncakeConnector 使用文档](https://docs.vllm.ai/en/v0.33.0/features/mooncake_connector_usage/) · [MooncakeConnector 源码](https://github.com/vllm-project/vllm/blob/main/vllm/distributed/kv_transfer/kv_connector/v1/mooncake/mooncake_connector.py)

因此，传输不是一个孤立的网络调用：**Scheduler 必须把本地块生命周期和异步完成事件接起来**。顺着这条路径，可以拆成四步：

1. **确认缺多少。** `get_num_new_matched_tokens()` 给出新增外部命中和是否异步加载。
2. **确定写到哪。** `allocate_slots()` 分配目标块，`update_state_after_alloc()` 把块交给 Connector，`build_connector_meta()` 把当轮任务送给 Worker。
3. **确认写好了。** 异步加载时，请求可以持有 GPU 块，同时仍处于 `WAITING_FOR_REMOTE_KVS`。收到完成回报后，Scheduler 才能重新准入这个请求。失败时根据回报修正请求进度并进入配置对应的恢复路径。
4. **确认哪边能释放。** P 的 prefill 完成后，交接仍可能在途。Connector 可要求延迟释放源块。D 取消时，也要避免未完成写入的目标块提前分给别的请求。

[Scheduler 源码与 API](https://docs.vllm.ai/en/latest/api/vllm/v1/core/sched/scheduler/) · [Connector 接口](https://docs.vllm.ai/en/v0.33.0/api/vllm/distributed/kv_transfer/kv_connector/v1/base/)

传输层可以访问地址，是否就意味着这块内存可以安全释放？**RDMA 内存注册只解决传输层能访问这段地址**。**请求级的块保留解决的是，在传输完成以前，谁有权重用这段地址**。排查「偶发请求取消后 KV 内容异常」，要把 transfer ID、目标块、完成与回收信号串起来。 [Transfer Engine 设计](https://kvcache-ai.github.io/Mooncake/design/transfer-engine/index.html) · [Scheduler 完成路径](https://docs.vllm.ai/en/latest/api/vllm/v1/core/sched/scheduler/)

### Scheduler 和 Worker 分别持有哪些状态？

为什么 Connector 要分成调度侧和 Worker 侧？**Scheduler 侧拿到的是请求状态和逻辑块分配结果。Worker 侧掌握具体 tensor、设备内存和传输执行状态**。在 P/D push 路径上，D 侧控制消息可以理解成「这笔请求缺这些块，请写到已注册的目标区域」。P 侧则要把请求关联到仍受保护的源 KV。对端请求 ID 能对上只是第一步，分片和布局也要能对应。改变 TP 或模型缓存格式时，要重新核对分片映射、块跨度和实际目标地址。 [MooncakeConnector 实现](https://github.com/vllm-project/vllm/blob/main/vllm/distributed/kv_transfer/kv_connector/v1/mooncake/mooncake_connector.py)

这些职责在代码里如何衔接？下面是 D 侧最小路径的伪码。它抽去了 token budget、抢占、混合缓存分组和错误恢复，只保留对理解这次交接有用的接口。注意**最后一步是在收到结果后重新调度，可能还要等 forward 的执行名额**。

~~~python
external_tokens, load_async = connector.get_num_new_matched_tokens(
    request, local_hit_tokens
)
if external_tokens is None:
    defer_lookup(request)
    return

blocks = kv_cache_manager.allocate_slots(...)  # 目标块
if blocks is None:
    defer_admission(request)
    return

connector.update_state_after_alloc(request, blocks, external_tokens)
output.kv_connector_metadata = connector.build_connector_meta(output)
if load_async:
    request.status = WAITING_FOR_REMOTE_KVS
    dispatch_connector_work(output)             # 可走无 model forward 的步骤
    return

# 后续步骤消费 Worker 的完成与错误信息，再执行正常调度。
~~~

读这段路径时，哪些数字最容易造成误判？有两个值需要分开看。其一，外部匹配返回的是 **相对本地已命中的新增量**。例如 D 本地覆盖 8K，Connector 返回新增 16K，逻辑覆盖才是 24K。其二，在异步加载期间，Scheduler 可能提前更新用于记账的计算进度。日志里出现 `num_computed_tokens`，并不等于 attention 已能访问全部目标块。**判断是否可用，要同时看请求状态、Worker 的完成回报和失败块处理。** [vLLM Scheduler 源码](https://docs.vllm.ai/en/latest/api/vllm/v1/core/sched/scheduler/) · [KVConnectorBase_V1 接口](https://docs.vllm.ai/en/v0.33.0/api/vllm/distributed/kv_transfer/kv_connector/v1/base/)

### vLLM 为什么为远端 KV 请求设置不同的等待队列？

请求都在等待，为什么还要区分队列？关键在于它们是否已经占用稀缺的 KV 块。所引最新 Scheduler 快照有普通 waiting、记录可能启动异步加载的 `async_kv_waiting`，以及已经持块的 `kv_holding_waiting`，另有 running 列表。早期实现会看到 waiting 和 `skipped_waiting`。读代码时先找本版本记录请求的位置，再沿状态追下去。对性能分析而言，最重要的区别是 **等查询时通常还没为此次 load 占目标块，等加载时目标块可能已经保留**。两种请求都在等，使用的资源却不同。 [最新 Scheduler](https://docs.vllm.ai/en/latest/api/vllm/v1/core/sched/scheduler/) · [旧版 Scheduler](https://docs.vllm.ai/en/v0.29.0/api/vllm/v1/core/sched/scheduler/)

为什么要优先处理持块请求？假设 X 正等远端 KV，已经拿了很多显存块。Y 需要更多块才能准入，碰巧排在 X 前面。如果 Y 分不到块就结束这一轮扫描，X 即便收到完成事件，也可能迟迟进不了执行阶段，已经占住的块继续留在等待路径上。从监控看，表现可以是 GPU 还有空档、等待队列变长，**真正要查的是持块请求能否在下一轮被推进**。 [Scheduler 队列选择与等待状态](https://docs.vllm.ai/en/latest/api/vllm/v1/core/sched/scheduler/)

请求取消后，资源是否能立即释放？假设 D 已把地址发给 P，此时客户端断开。如果只把请求从队列移掉就释放目标块，旧传输仍有机会写入该地址。**正确的释放条件需要覆盖 in-flight I/O 的结束或安全清理。**P 侧也一样，request finished 只说明模型计算走到结束，源块可能还在被传输层使用。调查故障时可以把资源分成两条链：P 的源块等谁确认可释放，D 的目标块等谁确认可进入 forward 或可安全回收。 [Scheduler 完成与释放逻辑](https://docs.vllm.ai/en/latest/api/vllm/v1/core/sched/scheduler/) · [MooncakeConnector 超时与指标](https://docs.vllm.ai/en/v0.33.0/features/mooncake_connector_usage/)



### 4.2 Mooncake 如何查找、保留和回读 KV 对象？

第二轮换了一台 P，上一轮的计算结果还能找到吗？本地 HBM 不一定保留那段前缀，但共享池可能仍有副本。本地前缀未充分命中时，Store Connector 可以用前缀哈希查共享池。这里的 **lookup 和 load 有各自的等待**。例如异步 lookup 尚未返回时，Connector 可以让请求稍后重试。命中确认且目标块分配后，Worker 才把对象加载到本地。**Master 管对象元数据与副本位置，Worker 和 Store 节点之间传实际字节**。 [MooncakeStoreScheduler 源码与 API](https://docs.vllm.ai/en/stable/api/vllm/distributed/kv_transfer/kv_connector/v1/mooncake/store/scheduler/) · [Store Connector 使用文档](https://docs.vllm.ai/en/latest/features/mooncake_store_connector_usage/)

![vLLM 官方分布式 KV 池架构图，展示 Master 的控制面与 Worker 的数据面。](https://vllm.ai/blog-assets/figures/2026-05-06-mooncake-store/overall_design_option_C.svg)

*原文 Figure 2。Master 管理对象元数据与副本位置，Worker 在设备与共享池之间传输 KV。工程师可以分别记录查询耗时和数据回读耗时，确认请求卡在哪一段。 [vLLM 官方博客](https://vllm.ai/blog/2026-05-06-mooncake-store#distributed-kv-cache-pool-with-mooncake-store)。*

找到对象之后，字节一定立即可用吗？共享池也有层次。Mooncake 团队的 SSD 设计将新对象先写到 DRAM，再异步下沉一部分 KV 到各节点的本地 NVMe。只命中 SSD 副本时，Master 返回副本位置，存储节点把对象从 SSD 读入临时 DRAM，再由请求方经 RDMA 或 TCP 取回。访问变热的对象可以晋升回 DRAM。这样能把复用窗口拉长，同时 **SSD 回读仍会带来 I/O 和排队成本**。 [Mooncake SSD Offloading，Data Flow](https://kvcache.ai/blog/scaling-kv-cache-beyond-memory/)

有了命中，是否就一定缩短 TTFT？判断这次远端命中值不值，先比较 **lookup、等待与回读在关键路径上的增量耗时** 和 **省掉的 prefill 耗时**。能与计算重叠的部分要单独测。Store 的总体命中率相同，热 DRAM 和冷 SSD 占比不同，TTFT 也可能完全不同。

> **YJ’s note**　如果加 SSD 以后只报告一个总命中率，很难知道 p99 会往哪边走。**分开记录各层回读时间和实际省掉的 prefill token，才能看出哪些命中有净收益**。

### 一段 32K token 前缀如何变成跨实例可识别的 KV 对象？

两台实例怎样确认自己说的是同一段前缀？本地缓存块 ID 只在本实例有意义，共享池需要另一种身份。以 vLLM 的前缀缓存为切入点，一个块的匹配由此前缀、当前块 token 和配置相关的附加身份共同约束。只拿两个块内部的 token 作比较会有歧义，同样的一小段代码跟在两个不同的历史后面，算出的状态也可能不同。**父前缀哈希形成链条，把每个块放回完整的因果上下文**。真正跨实例加载时还需要校验可兼容的模型、缓存组、并行布局和命名空间。不要把一个引擎的本地 key 格式直接当成所有 Store backend 的统一协议。 [vLLM Prefix Caching 设计](https://docs.vllm.ai/en/latest/design/prefix_caching/) · [MooncakeStoreConnector 配置](https://docs.vllm.ai/en/latest/features/mooncake_store_connector_usage/)

对象存在，就一定能跳过对应计算吗？设第二轮前缀仍有 32K，其中本地连续命中 8K，Store 可以补到 24K。对 Scheduler 来说，是本地 8K 加远端新增 16K。剩余 8K 历史和本轮新增部分还要算。若中间一块缺失，**后面某些键存在也不能直接当成连续前缀跳过。**例子忽略了块对齐、最后 token 所需的 logits 和混合模型组间约束，目的是把「查到了什么」和「能跳过多少」分开。

查询已经成功，为什么请求仍然很慢？Store lookup 可以提前发起，配置文档也给出了 lookup 超时转 miss 的保护。那解决的是一次索引查找长时间占住调度等待的问题。实际回读另有数据面和错误路径。日志上「lookup 成功」之后仍 TTFT 很长，**先查是否正在等目标块，再查 load 队列、回读与完成回报**。把这两项合并成一个 remote cache latency，会让 Master 饱和与网络饱和看起来像同一类故障。 [Lookup 超时与 circuit breaker](https://docs.vllm.ai/en/latest/features/mooncake_store_connector_usage/#lookup-timeout-and-circuit-breaker)

### 不同层次的 Pin 分别保护了哪些资源？

为什么同样叫 pin，却有不同的释放条件？前缀复用中这个词会指向不同资源；**把保护对象标出来，才知道它影响的是 RDMA、GPU 块池，还是共享池驱逐**。

| 被保护的东西 | 哪层负责 | 保护到什么时候 |
|---|---|---|
| 可供 RDMA 操作的内存区域 | Transfer Engine / 传输后端 | 由内存注册生命周期决定 |
| P→D 在途传输涉及的本地块 | vLLM Scheduler 与 P/D Connector | 交接或清理路径确认该块可安全重用 |
| 正在写回 Store 的源设备块 | MooncakeStoreScheduler 与 vLLM BlockPool | 相关 store job 的 Worker 完成报告齐全 |
| 已写入共享池的对象 | Mooncake Store 的对象与驱逐策略 | 取决于 read lease、soft pin 或 hard pin 等策略 |

请求结束后，为什么 GPU 块还不能立刻归还？Store 写回的那一行可以直接追代码。在所引实现里，Scheduler 按 store job 记录源块，给这些块增加引用。**即使请求本身结束，写回 job 仍可能在读这些显存块**。等相关 rank 回报后再归还引用，块池才可以按计数处理。排查写回堆积时，除了网络带宽，也要量尚未完成的 job 数和它们长期持有的设备块数量。 [MooncakeStoreScheduler 源码](https://docs.vllm.ai/en/stable/api/vllm/distributed/kv_transfer/kv_connector/v1/mooncake/store/scheduler/)

共享池里的 pin 又保护什么？**Store 对象的 soft pin 是带时限的保留策略，在相应容量压力和配置下仍可能被驱逐**。hard pin 让对象跳过常规驱逐。前者适合表达「这段前缀近期大概率回来」这样的策略意图，实际是否划算要看热度、容量和其他请求的等待。**异步写回期间正在使用的 GPU 块则是正确性问题**。若它被提前重用，之后写入 Store 的数据可能已经属于另一条请求。 [Mooncake Store 对象策略](https://kvcache-ai.github.io/Mooncake/design/store/mooncake-store.html)

### 系统如何衡量从 DRAM 或 SSD 回读 KV 的收益？

同样是缓存命中，DRAM 和 SSD 为什么可能得出相反的收益？试着给第二轮做一次假设测量。重算那段远端前缀需要 170 ms。DRAM 读路径需要 5 ms lookup、15 ms 等块/排队、55 ms 搬运，其中 10 ms 能和别的工作重叠，暴露在关键路径上的成本约 65 ms。假如 SSD 多出 130 ms 暴露 I/O，成本约变成 195 ms。两次都能报命中，**DRAM 路径能省时间，SSD 路径却可能拉长这次 TTFT**。这里的数字只用于展示判断口径。

容量更大，为什么热门前缀的命中反而可能下降？磁盘这一层还有一个容易忽略的写侧条件。若一个前缀只出现一次，落盘会消耗写带宽和容量，却没有第二次读取。**若配额大量挤给这类对象，热门 prefix 的有效保留时间反而可能下降**。把所有数据先放进去再看命中率，只能看到结果。要定位策略好坏，可以按对象保留时长、复用间隔、回读成本拆开，观察长尾数据是否覆盖了足够多原本要重算的 token。 [Mooncake SSD 数据流与工作负载](https://kvcache.ai/blog/scaling-kv-cache-beyond-memory/)



## P/D 直传缩短交接中的数据搬运

P 算完 32K 输入后，D 还要等待目标块就绪。链路测到的搬运时间只是这段等待的一部分。

**判断 P/D 直传的收益，需要同时量出数据搬运和端到端 TTFT，并保留各自的基线。**

### 当第 32,769 个 token 到来时，推理系统需要哪些历史状态？

为什么第一轮交接成功，仍不能保证第二轮可以直接复用？把示例再走一遍。第一轮 P 算完第 32,768 个输入 token，D 接下来要生成响应。对普通自回归模型，前面的 K/V 是之后 attention 的历史输入。交接时缺了一块，D 就不能把那段历史当成已经准备好。第二轮则有机会从上一轮留下的状态继续。工具返回插在末尾时，重复部分通常是长前缀，新增部分只有末尾一小段。两轮看起来都在「复用 KV」，实际要证明的事情不同：**第一轮要证明 P 交来的数据属于这个请求，第二轮要证明另一个请求拿到的是语义相同、布局兼容的前缀**。

KV 移出显存后，究竟省下了什么？容量扩展和计算节省发生在不同阶段。把部分 KV 移出 HBM，可以扩大能保留的历史范围。**只有后续真的访问这段历史，且使用远端副本比重算便宜，这部分容量才会体现为算力收益。**反过来，P/D 直传可以改善交接，即使整个业务没有第二轮，或者所有 prompt 都不重复。用单一指标评价两条路径，很容易把一个能力的收益算到另一个能力头上。

### 系统由哪一层决定请求交给哪个实例？

| 决策者 | 它知道什么 | 它作什么决定 |
|---|---|---|
| Router 与缓存索引 | 可选实例、负载、哪里可能已有前缀 | 把请求送到哪台 P / D |
| 实例内 Scheduler + Connector Scheduler | 当前请求进度、外部命中、目标块和异步状态 | 本轮分什么块、算哪些 token、是否等待 |
| Worker + Transfer Engine / Store | 实际设备内存、远端地址、对象副本及完成状态 | 具体搬哪些字节，何时回报完成 |

有缓存的实例一定是最好的落点吗？假设 P1 有 24K 本地前缀，却已经排队很久。P2 本地空闲，可以从 Store 取回相同前缀。**请求该去哪边，至少需要对比两条路径的排队、回读和剩余计算**。仅按最长命中前缀路由，会漏掉 P1 的排队。仅按最空闲实例路由，则会漏掉已有副本的位置。原始 Mooncake 把缓存位置纳入全局调度，正是为了让这个取舍可以被计算。 [FAST ’25 §3–4](https://www.usenix.org/system/files/fast25-qin.pdf) · [Conductor Architecture](https://kvcache-ai.github.io/Mooncake/design/conductor/conductor-architecture-design.html)

部署时怎样确认请求走通了对应路径？先把「连接到了 Mooncake」拆成两个检查。P/D 直传先确认 P worker 已经在 bootstrap 路径注册，D 能解析到对端并建立数据链路。使用 Store 时，先检查 Master 和提供容量的 client，再看 vLLM worker 是否能查到对象并回读。前者查的是「这笔传输该找谁」，后者查的是「这个缓存键有哪些副本」。**TCP 连接能通只说明控制路径的一部分正常，KV 的可达性还得从实际传输验证**。 [MooncakeConnector 部署示例](https://docs.vllm.ai/en/v0.33.0/features/mooncake_connector_usage/) · [Mooncake Store 部署指南](https://kvcache-ai.github.io/Mooncake/deployment/mooncake-store-deployment-guide.html)

### P/D 直传变快后，请求的 TTFT 能缩短多少？



把 KV 搬得更快，用户能感知多少？早期 vLLM 的 **A10、TP=1** 测试给了一个 TCP 和 Mooncake RDMA 的直接对照。平均 TTFT **1.41 s → 1.06 s**，P99 TTFT **6.04 s → 4.01 s**，两组输出吞吐都约 **12 tokens/s**。在这组负载下，更明显的变化是首 token 延迟。 [实验原表](https://github.com/xLLM-AI/Mooncake/blob/main/doc/en/vllm-benchmark-results-v0.2.md) · [vLLM 合入 PR](https://github.com/vllm-project/vllm/pull/10884)

这部分收益在另一套部署中还有多少空间？V1 的另一组实验测的是传输开销，不能与前面的 TCP 实验视为同一组对照。**Qwen3-8B、双机 H800、1P1D、8 路 RoCE**，输入 32,768 tokens，实际搬运约 **4.50 GB**，耗时 **31.65 ms**，有效带宽约 **142.25 GB/s**。平均 TTFT 是 **749.62 ms**，数据传输约占 **4.2%**。这里的 V1 测点给出 RDMA 路径拆解，TCP 对照属于前面的早期实验。 [V1 实验参数、曲线和命令](https://kvcache-ai.github.io/Mooncake/performance/vllm/vllm-v1-pd-performance.html)

这意味着什么？如果其余阶段不变，传输耗时减半只会少约 **15.8 ms**。接下来最值得加的采样点是 **P 的 KV 就绪、D 的目标块就绪、传输完成、D 实际进入 forward**。这四个时间点可以拆开物理复制、握手与准入等待。只看 142 GB/s，无从判断还要优化哪一段。

### 142 GB/s 的测量结果能代表真实请求的交接速度吗？

短请求也能达到长请求的有效带宽吗？原测试从 128 到 32,768 token 做了长度扫描。128 token 样本搬约 20 MB，耗时 0.54 ms，有效带宽 36.53 GB/s。32K 样本则接近 142 GB/s。**小传输时，提交、握手、完成通知等固定成本的占比更高，大传输才更容易把链路打满**。这个趋势也解释了为什么单看峰值带宽，预测不了交互式小请求的延迟。 [V1 原始测点](https://kvcache-ai.github.io/Mooncake/performance/vllm/vllm-v1-pd-performance.html)

剩余的 TTFT 应该如何拆解？样本里的 749.62 ms 需要沿同一请求的时间线观察。以请求的因果顺序看，首 token 经过排队、P 端计算、交接及 D 端下一步执行，具体重叠取决于实现。可先记录代理收到请求与发出首 token 的时间，再把两端 worker 的局部时间段关联到同一个 transfer ID。**跨机直接减时间戳，需要验证时钟同步**。否则用同进程时长，或用握手事件对齐因果顺序。也别把各阶段的 p99 直接相加，同一个最慢请求未必同时落在每个阶段的 p99 上。

如果把并发提高，单次传输节省的时间还等于最终收益吗？队列和资源占用会改变这个关系。轻载没排队，压缩一次传输的耗时通常只影响请求自己的关键路径。**链路或块池接近饱和时，更短的传输可能更早释放资源，队列随之缩短**。反过来，如果更激进的复制抢了其他流量的带宽，平均传输更快也可能伴随尾延迟恶化。固定输入和请求率，分别比较轻载和接近饱和两档，比解释一张平均值表更有说服力。

传输变快，是否就能证明 P/D 分离值得启用？要回答这个更大的部署问题，实验还应加入同一模型、相近资源预算的混合部署。当前两组数据显示 Mooncake 直传的表现和一组早期传输对照。**要回答 P/D 是否值得，还得同时衡量 prefill 对 decode 的干扰、端到端 SLO 和有效吞吐**。输出来得快一部分，也可能以首 token 多一道交接为代价。 [vLLM Disaggregated Prefilling](https://docs.vllm.ai/en/latest/features/disagg_prefill/)

## 共享池让下一轮 Prefill 复用旧前缀

工具结果到达后，Router 可能把下一轮交给另一台 P。

**新 P 可以从 Store 取回命中的历史 KV，在剩余输入上继续 Prefill，再完成本轮 P→D 交接。**

沿用前面的例子：第一轮结束后，某些已完成的前缀块按配置写入 Store；第二轮可能被路由到 P2。**P2 先检查本地命中，再查询共享池，分配设备块并等待回读，随后计算未命中的尾部，最后仍需把本次请求需要的 KV 交给 D**。写回是否完成、保留多久、实际命中到哪里都取决于版本和配置。

**新 P 从共享池取回历史前缀，再把本轮需要的 KV 交给 D。** 回到第一节的第二轮请求。原文的组合部署让 P 从 Store 读回历史前缀，再通过 P/D Connector 把相应的 KV 交给 D。P 和 D 都可以把新产生的 KV 块写回共享池，供后续 P 复用。 [vLLM 原文](https://vllm.ai/blog/2026-05-06-mooncake-store#enabling-pd--distributed-kv-cache-pool-with-multiconnector)

![官方 Figure 3。MultiConnector 把 P/D 交接与共享池的回读和写回组合在一起。](https://vllm.ai/blog-assets/figures/2026-05-06-mooncake-store/animation.gif)

*原文 Figure 3。动图展示了该部署中的两段字节路径。P 从 Store 加载命中的前缀，随后通过 P/D Connector 把 KV 交给 D。 [vLLM 官方博客](https://vllm.ai/blog/2026-05-06-mooncake-store#enabling-pd--distributed-kv-cache-pool-with-multiconnector)。*

### Kimi-2.5 的 Codex 请求为什么能从共享 KV 池中获得明显收益？



共享池在真实 Agent 负载里能省下多少计算？vLLM 团队用 **Kimi-2.5 NVFP4、12 张 GB200、1P1D** 回放真实 Codex agentic traces。P 用 TP4，D 用 DP8 + EP。基线主要命中 system prompt。启用共享 KV 池后，命中率 **1.7% → 92.2%**，吞吐达到基线的 **3.8 倍**，P50 TTFT 降到约 **1/46**，端到端 P50 延迟从 **93.3 s 降至 10.8 s**。这组数字对应长前缀、多轮复用的具体负载。 [实验与脚本入口](https://vllm.ai/blog/2026-05-06-mooncake-store#performance)

![官方 Figure 4。vLLM 比较启用与关闭 Mooncake 共享池时的每卡吞吐、P50 首 token 延迟和 P50 端到端延迟。](https://vllm.ai/blog-assets/figures/2026-05-06-mooncake-store/pd_compare_mooncake_vs_nixl.png)

*原文 Figure 4。横向比较三个面板时，读者要留意中间的 TTFT 面板使用对数坐标。原文正文另行给出了缓存命中率从 1.7% 到 92.2% 的变化。 [vLLM 官方博客](https://vllm.ai/blog/2026-05-06-mooncake-store#speeding-up-real-agentic-traces)。*



两条路径同时启用时，代码如何组织它们？vLLM 主 Scheduler 持有一个 Connector 入口，MultiConnector 持有两个子 Connector，它们又各自持有 MooncakeConnectorScheduler 与 MooncakeStoreScheduler。按所引 MultiConnector 实现，**加载采用配置顺序里第一个正命中**，分配好的真实块会传给各子 Connector，只有获选的一方收到非零外部加载 token 数。所以**两个 Connector 都报命中时，长度不能直接相加**。 [MultiConnector 源码](https://docs.vllm.ai/en/latest/api/vllm/distributed/kv_transfer/kv_connector/v1/multi_connector/) · [Store Connector 源码](https://docs.vllm.ai/en/stable/api/vllm/distributed/kv_transfer/kv_connector/v1/mooncake/store/connector/)

### 当两个 Connector 都发现命中时，vLLM 会选择谁来加载？

MultiConnector 让 Scheduler 只面向一个外层接口，各子 Connector 各自负责自己的匹配和保存逻辑。以配置顺序「直传在前、Store 在后」为例。某一次 D 的请求，直传报告新增 512，Store 报告新增 768。**按照所引实现的首个正命中策略，本次选直传的 512**。这个例子只说明组合器的选路语义，与两边在实际部署中是否同时开启读能力是两回事。

没有被选中加载的 Connector，还会收到块信息吗？查询可以继续问后面的 Connector。如果有子 Connector 返回 None，表示外部命中尚未确定，外层会把这次匹配交回 Scheduler 稍后重试。到分配阶段，只有选中的子 Connector 拿到实际外部 token 数，但其他子 Connector 仍接收真实的目标块信息。因此「只从一个来源加载」和「只有那个 Connector 能参与后续保存」是两件事。**调试时需要记录选中的来源**，而不是只记录每个子 Connector 分别看到的候选命中。 [MultiConnector 加载选择与块分配转发](https://docs.vllm.ai/en/latest/api/vllm/distributed/kv_transfer/kv_connector/v1/multi_connector/)

共享传输引擎，是否意味着两个调度器合并？如果配置共享 Transfer Engine，复用发生在同一个 worker 内，**两个 Connector 的调度侧仍各自管理状态**。可以用一个实际问题验证理解：Store Worker 一批读回来了，谁判断本地设备块可用于下一步？答案要沿 Worker 回报、外层 Connector 汇总，再回到 vLLM Scheduler 的准入条件。网络层完成只是链路上的一个节点。 [共享 Transfer Engine 配置](https://docs.vllm.ai/en/latest/features/mooncake_store_connector_usage/)

### 实验中 46 倍的 TTFT 改善应该如何归因？

为什么不能把 46 倍直接归因给网络或存储？这组负载的起点很重要。基线命中率只有 1.7%，报告称命中的主要是 system prompt。一旦把长的历史前缀保住，可以少做大量 prefill，排队中的工作量也可能下降。共享池组依然需要把已有 KV 搬回设备，可能还要按原路径再交给 D。它赢在减少了足够多的重复工作。**仅根据 46 倍那个数字，无法把收益拆成「少算了多少毫秒」「排队少了多少毫秒」「回读新增多少毫秒」。** [vLLM Blog Figure 4](https://vllm.ai/blog/2026-05-06-mooncake-store)

命中率能直接换算成延迟收益吗？可以做一个量级检验。把 32K 输入、1K 新输入当成简化玩具负载，保持 32K 旧前缀都能复用，只需要 prefill 末尾新增的那部分。实际算力开销不会简单按 token 个数同比例缩小，剩余 query 仍要关注允许访问的历史，kernel 形状和 batching 也会改变。**更不能用命中率直接换算成 TTFT 倍数**，这个指标还包含排队、通信和首 token 发出。若同一个实验只提升了命中率却没有检查真实 prefill token 数，归因链条还缺一截。

这组结果能推广到所有业务吗？把业务换成短 prompt 或低复用的 workload，应该重做基线。共享池可能找不到足够长的前缀，更多请求只经历一次 lookup 就转本地计算。反过来，已经高度粘滞路由、HBM 本地命中很高的 workload，其对照组的重算本来就少。**两种情形的结果都不能从这次 Codex traces 直接外推**。复制同一条 trace、同样的到达时间和相同的预热约定，比复制一个公开的峰值数字更重要。

### 集群扩到 60 张 GPU 时，共享池还能跟上吗？

**在原文的合成扩容实验中，吞吐随 GPU 数量接近线性增长，P50 TTFT 和 TPOT 保持在相近水平。** 团队在轮询路由下，把 12 张 GB200 扩到 60 张，同时把会话数从 75 增至 375。每轮请求可能被发往不同节点，共享池在各个测点的命中率都超过 95%。这组测点回答的是固定负载构造下的扩容表现。上一张图的真实 Codex 回放回答的是固定资源下打开共享池能带来多少变化。 [vLLM 扩容实验](https://vllm.ai/blog/2026-05-06-mooncake-store#scaling-out-to-multiple-nodes)

![官方 Figure 5。左图展示 12 至 60 张 GB200 的实测总吞吐与理想线性曲线，右图展示 P50 TTFT 和 TPOT。](https://vllm.ai/blog-assets/figures/2026-05-06-mooncake-store/pd_scaling.png)

*原文 Figure 5。左图对照实测和理想线性吞吐，右图检验 P50 延迟有没有随扩容明显上升。读者需要把两张子图放在一起看。 [vLLM 官方博客](https://vllm.ai/blog/2026-05-06-mooncake-store#scaling-out-to-multiple-nodes)。*

## 混合注意力要求状态在同一位置恢复

如果 MLA 命中了 8K，但 KDA 只有 6K 处可用的快照，前缀匹配长度就超过了可恢复长度。

**引擎必须找到 MLA KV 和 KDA state 都能恢复的位置，再重放之后的 token。**

有了相同前缀，混合模型是否就能从命中位置继续执行？回到第二轮，假设 MLA 的有效前缀到 8K，但 8K 处没有 KDA state，只有 6K 与 10K 的 checkpoint。10K 的循环状态吸收了后面 2K token，不能截成 8K 的状态。要从 6K 恢复，MLA KV 与 KDA state 都必须满足这个边界的恢复条件，6K 之后再重放。到这里，**token 匹配长度** 和 **实际可恢复长度** 就成了两个指标。 [KVCache.AI，Kimi K3 Day-0](https://kvcache.ai/blog/kimi-k3-day0-support/)

系统如何记录更细的合法恢复位置？vLLM 用 Hybrid KV Cache Manager 管理 MLA 和 KDA 的不同物理布局。原文举了一个更细的例子：物理 state block 对应 4,096 token 的粒度，但两个请求共享到 4,480。只要 4,480 已经有合法 checkpoint，细粒度 prefix entry 就可以标出这一恢复点。写入 Mooncake 时，cache group、prefix hash 与并行配置等信息帮助区分对象，**回读时仍要把 MLA KV 和 KDA state 对齐到同一个逻辑前缀。** [K3 Day-0，Fine-Grained Partial Hits 与 Mooncake Integration](https://kvcache.ai/blog/kimi-k3-day0-support/)

### 混合注意力模型如何确定能够恢复的前缀边界？

怎样判断损失发生在匹配、存储还是恢复阶段？**把这三个长度同时写进一次 trace**。第一个长度是两个请求的最大共有 token 前缀。第二个长度是分组后的缓存对象可以覆盖到哪里。第三个长度是最终能拿来继续执行的边界，其中需要同时满足当前模型所有必要状态的恢复条件。对 K3，这意味着要同时看 MLA 的有效 KV 与 KDA 的合法状态。有了这三个字段，一条看起来「命中 8K 最后却算了 2K」的请求，才能分辨是对象不可用、边界没存状态，还是在实际回读时出了错。 [K3 混合缓存设计](https://kvcache.ai/blog/kimi-k3-day0-support/)

为什么不在每一个 token 都做 checkpoint？循环状态需要保留下来，频繁快照会占容量并增加状态复制成本。K3 适配文章给了两个方向。一个在选定的间隔保留更可预测的恢复点。另一个按前缀是否再次出现来决定是否保留，以减少一次性 prompt 的快照开销。**实际选哪种策略，取决于共享前缀的边界是否稳定，以及 checkpoint 占用的内存是否挤掉了更值得保留的对象**。 [K3 Day-0 的状态保留策略](https://kvcache.ai/blog/kimi-k3-day0-support/)

哪些位置值得多存一份 checkpoint？可以做一个假设实验。某份仓库上下文在第 18K 处有明显边界，团队的大多数 Agent 都会读完它，再追加各自的短指令。选一个比 18K 更早的固定快照，所有请求都要重放到 18K。多保留 18K 的恢复点，更容易省下重复计算。若每个请求的仓库片段都不一样，同样的保留策略可能为大量只访问一次的前缀占容量。这里值得跟踪的是**每份额外状态带来的重放 token 减少量，以及这些收益是否跨实例出现**。

恢复路径看起来更快，怎样确认结果仍然正确？需要检查跨实例的兼容性。即使两个实例的输入文本一样，独立构造的请求也可能因为 token 模板、模型配置、cache group 或并行分片不一致而无从恢复。同一次恢复还要保证被读取的两类状态对应一个逻辑位置。评测时挑一条固定输入，**拿完全重算与恢复路径做输出或数值一致性对照，再测不同 checkpoint 保留策略的延迟**。错误状态恰好更快的情况，在只看速度的实验里是发现不了的。 [K3 Day-0 跨实例缓存集成](https://kvcache.ai/blog/kimi-k3-day0-support/)

![技术架构图。Mooncake Store 提供 MLA KV 和 KDA checkpoint。vLLM 选择共同有效的 6K 恢复点，Worker 重放 6K 到 8K 的 2K token。](figures/figure-03-hybrid-checkpoint.svg)

*YJ’s opinion — 对混合模型，保存 checkpoint 的收益可以用「每新增一份状态，省下了多少重放 token」来衡量。这个量比存储字节数更接近调度器实际能跳过的工作。*

## Ascend 的窗口重放减少共享池写入

扩大共享池可以保留更多对象。DeepSeek-V4.1-Flash 的滑窗状态也可以在 Prefill 侧重新生成。

**在给定的 Ascend 压测中，开启 bounded replay 缩小了写入集合，使外部命中全部由 DRAM 提供。**

这组实验补上了前面两个案例留下的问题。P/D 直传改变了搬运开销，Codex 回放展示了复用长前缀的价值。到了 DeepSeek-V4.1-Flash，工程师还可以问一句：**模型能在本地重建的状态，是否值得为每个前缀写入共享池？** 这次对照只切换 P 侧的 SWA bounded replay。vLLM Ascend 改变了写入哪些缓存组，Mooncake Store 随后承受了不同的容量与 I/O 压力。

### 为什么外部命中率更低，首 token 反而更快？

**这次压测的收益主要出现在首 token 之前，Decode 的每 token 时间基本持平。** 实验使用 vLLM Ascend 0.32.0rc1 镜像、DeepSeek-V4.1-Flash W4A8 和两台 Ascend A3 节点。P 使用 TP8 × DP1，D 使用 TP4 × DP2。两端的 Mooncake standalone client 各提供 160 GiB fabric memory segment，小池合计 320 GiB。压测共发出 500 个请求，并发为 3。每个请求包含 115,200 个 prefix token、12,800 个 suffix token，输出目标为 380 token。100 种前缀各出现 5 次。下表来自本文补充的实测记录。

| 指标 | 160 GiB × 2，Replay 关闭 | 160 GiB × 2，Replay 开启 | 500 GiB × 2，Replay 开启 |
|---|---:|---:|---:|
| 整轮耗时（s） | 3,434.8 | 2,450.8 | 2,414.1 |
| 总吞吐（tok/s） | 18,692.7 | 26,197.6 | 26,595.7 |
| 平均 TTFT（ms） | 13,691.8 | 7,669.4 | 7,553.4 |
| P99 TTFT（ms） | 51,490.3 | 29,252.1 | 27,496.8 |
| 平均 TPOT（ms） | 18.17 | 18.44 | 18.22 |
| HBM miss 后的外部命中率 | 71.13% | 69.56% | 69.56% |
| 外部命中中 DRAM / SSD 的占比 | 55.85% / 44.15% | 100% / 0% | 100% / 0% |
| 外部读取量（GB） | 1,787.7 | 945.7 | 945.7 |
| 唯一写入量（GB） | 840.75 | 51.70 | 51.70 |
| 驱逐次数 / SSD 落盘量（GB） | 35 / 622.5 | 0 / 0 | 0 / 0 |

**小池开启 replay 后，平均 TTFT 下降约 44%，总吞吐提高约 40%。** 三组都完成了 500 个请求。外部命中率以经过本地查询后再查外部缓存的请求 token 为口径，DRAM 与 SSD 的占比则描述外部命中来自哪一层。工程师要同时看外部读取量和命中来源，才能解释为什么命中率从 71.13% 降到 69.56%，首 token 仍来得更快。

### vLLM Ascend 和 Mooncake 分别做了什么？

**vLLM Ascend 在命中前缀后重算受限的滑窗，从源头减少了写入共享池的对象。** 在本案例的镜像和配置中，P 侧开启 `--swa-bounded-replay` 后，SWA（滑动窗口注意力）只保留最近 128 token 的物理窗口，命中前缀后在本地重建滑窗。开启前，每个可写入块最多对应 12 个对象，分别来自 1 个全注意力组、10 个 SWA 组和 1 个 draft 组。开启后，每块只写 1 个全注意力组对象。两组都跳过标记为不可做前缀缓存的 state 环组。记录中的对象数从 168 万降至 14 万，累计唯一写入量从 840.75 GB 降至 51.70 GB，约为原来的 1/16.26。这里的唯一写入量汇总了每个新建对象的大小，期末 DRAM 驻留量需要单独读取分配指标。 [vLLM Ascend 版本说明](https://github.com/vllm-project/vllm-ascend/issues/19888)

**Mooncake Store 承接了写入集合变小带来的收益，P/D KV 交接依旧走原有连接器。** 实验用 `MultiConnector` 组合 `MooncakeHybridConnector` 和后端设为 Mooncake 的 `AscendStoreConnector`。前者传递同一请求的 P→D KV，后者管理跨请求的共享前缀。关闭 replay 时，小池记录了 35 次驱逐和 622.5 GB SSD 落盘。开启 replay 后，小池没有发生驱逐或 SSD 落盘，外部命中全部由 DRAM 提供，外部读取量也下降约 47%。这些数据说明对象规模和存储路径同时改变了。若要进一步给 TTFT 的变化做归因，工程师需要用逐请求 trace 分开测回读、replay 和排队。 [vLLM Ascend 官方部署示例](https://docs.vllm.ai/projects/ascend/en/v0.30.0/tutorials/models/DeepSeek-V4.1-Flash.html#p1d-deployment-with-mooncake-kv-cache-pool)

### 大池还值得开吗？

**在这次 replay 已开启的负载下，160 GiB × 2 已经装得下被反复使用的对象。** 把容量提高到 500 GiB × 2 后，两组的唯一写入量、外部读取量和命中构成相同，总吞吐只再提高约 1.5%。这项对照测的是 replay 开启后的容量收益。实验记录没有给出 500 GiB × 2 且关闭 replay 的结果，也没有提供重复运行的波动范围，因此还无法回答扩容能替代多少 replay 收益。

**复测时，工程师可以先确认写入集合，再判断瓶颈是否来自池容量。** 先启动 Mooncake Master，等两个 standalone client 注册容量后，再启动使用 thin client 的 P 和 D。两端健康检查通过后，工程师可以启动 Router，先验证单请求输出，再跑相同的 500 请求。对照保留同一套拓扑、模型、并发和池配置，只切换 P 侧的 replay；同时记录唯一写入、驻留峰值、驱逐、SSD I/O、replay 时间、TTFT 和 TPOT，并用固定输入核对启用前后的输出。回到开篇的第二轮 Agent 请求，这次优化把问题推进了一步：**P 除了可以选择回读或重算整段前缀，还可以回读较贵的历史状态，只重建较短的滑窗。**

## MFlashKV 在 Decode 期间预取历史页

Store 的 SSD 层能保留下一轮可能复用的前缀。稀疏注意力的 Decode 还可能在当前轮访问同样冷的历史页。

**Mooncake Store 按共享对象回读前缀，MFlashKV 按模型选中的历史块在 Decode 期间预取 SSD 页。**

Mooncake Store 用 SSD 延长前缀对象的可复用时间。MFlashKV 用 SSD 承载 Decode 期间仍可能被稀疏注意力访问的历史 KV。 [Mooncake SSD 分层设计](https://kvcache.ai/blog/scaling-kv-cache-beyond-memory/) · [MiniMax 开源公告](https://www.minimax.io/blog/mflashkv-open)

| 工程问题 | Mooncake | MiniMax MFlashKV |
|---|---|---|
| 谁决定读哪些数据？ | 引擎按前缀查共享对象，Store Master 定位副本。P/D 交接则按请求所需的 KV 块进行。 | M4 的 MSA2 indexer 为目标层选出 Top-K 历史块，运行时把 HBM 未命中的块组成 I/O 批次。 |
| SSD 在哪一段？ | Store 把冷对象下沉到 SSD。公开设计里的远端回读先把对象读到存储节点的临时 DRAM，再由请求方取回。 | Decode 把冷历史 KV 留在 SSD。加速器发起块级 I/O，在目标注意力层到达前把所需页面读回。 |
| 对外提供什么接口？ | Store 提供对象级查询、读写和副本管理。Transfer Engine 提供跨端点搬运，支持同一请求的 P→D 交接。 | 公开仓库提供按 4 KiB 块地址提交 I/O 的 API。应用负责选择 IoLink、分配缓冲区以及维护模型块到 SSD 页的映射。 |
| 应该看什么指标？ | 前缀命中、重算量、回读等待和 TTFT。P/D 直传还要量 KV 交接耗时。 | SSD 读取暴露在关键路径上的时间、HBM 占用、并发上限，以及相同 TPOT 目标下的输出吞吐。 |

**MFlashKV 的提前量来自模型设计。** M4 训练目标层的 indexer，使它从前两层的 pre-MoE 状态得出目标层的 Top-K 读集合。运行时为未驻留 HBM 的块发起读取，让中间层计算与 I/O 重叠，并在目标层消费数据前等待完成。公开的 I/O 接口把这两个时点显式拆成 `submit_batches` 和 `finish_batches`。论文中 M4 把 16 token 的共享 FP8 KV 块映射到一个对齐的 4 KiB 页，这个模型布局让一次读请求正好取回所需块。 [MFlashKV 论文](https://arxiv.org/html/2612.09588v1) · [开源传输设计](https://github.com/MiniMax-AI/MFlashKV/blob/main/DESIGN.md)

**MiniMax 公布的完整方案和当前仓库的交付范围需要分别看。** 论文评测覆盖 MSA2、HBM 缓存规划和 SSD I/O 的组合，开源公告明确公布的是 NVMe 读写引擎。CUDA 实现通过 RoCEv2 连接 SSD 端 target。昇腾 950 的公开路径让 AIV 通过 UDMA 访问同机 CPU URMA endpoint，仓库的 Ascend 示例使用 DRAM-backed target。对昇腾的判断应以该后端和示例的实际范围为准。 [MiniMax 开源公告](https://www.minimax.io/blog/mflashkv-open) · [仓库 README](https://github.com/MiniMax-AI/MFlashKV/blob/main/README.md)

**两篇文章的性能数字回答了不同问题。** MFlashKV 论文表 3 中，M4 在 P50 TPOT 不超过 25 ms 的条件下，SSD 方案达到 53.8K 输出 tokens/s，全 HBM 方案达到 38.8K，约为 1.39 倍。这个结果衡量了扩大 Decode 并发后的有效吞吐。前文 Mooncake 的 Codex 对照衡量的是跨轮找回前缀以后节省了多少 Prefill。两组实验的模型、负载和指标口径均不同，尚无同条件数据可以给两套方案排出性能高低。 [MFlashKV 论文，表 3](https://arxiv.org/html/2612.09588v1) · [vLLM × Mooncake 实测](https://vllm.ai/blog/2026-05-06-mooncake-store)

回到开篇的 32K 例子。**第二轮的新 P 可以用 Mooncake Store 找回上轮前缀。当前轮的 D 如果运行具备提前选块能力的稀疏模型，也可以在各层计算前把所需的冷历史页读回。** 两条路径可以在架构上组合。实际集成仍需要引擎处理对象到页面的映射、缓存一致性和预取调度，并验证当前模型是否给得出足够长的预取窗口。

## 四组对照实验定位延迟收益

同一个 32K 请求可以同时经历 P/D 交接和跨轮复用，两段等待最终都反映在 TTFT 上。

**固定模型和请求序列，分别切换传输后端和共享池状态，就能区分两类收益。**

带宽、命中率和端到端延迟经常一起变化，怎样判断真正的收益来源？**先把传输和复用分成两组实验，并为每组保留可以推翻结论的证据**。

**测 P/D 直传。** 固定模型、拓扑、输入输出长度和请求率。用冷前缀跑 TCP 和 RDMA 对照，再扫 prompt 长度与并发。记录传输字节、传输时长、交接总等待、p50/p99 TTFT 和 TPOT。带宽涨了而 TTFT 轮廓几乎不动，优先查 P 端排队和 D 端准入等待。 [V1 benchmark 复现](https://kvcache-ai.github.io/Mooncake/performance/vllm/vllm-v1-pd-performance.html)

**测共享 KV 池。** 固定 P/D 链路，跑「只有直传」「直传加冷 Store」「直传加热 Store」，用另一实例预热共享池，并控制本地 prefix cache 热度。一起看外部命中 token、实际 prefill token、lookup/load 耗时、P→D 字节和 TTFT。若命中率升高却没减少实际 prefill，就先检查缓存边界和加载来源。若 prefill 确实少算但 TTFT 仍变差，再拆网络、SSD 与目标块的排队。 [vLLM 工作负载与实验脚本入口](https://vllm.ai/blog/2026-05-06-mooncake-store#performance)

### 四组对照实验如何区分 KV 传输与前缀复用的收益？

| 组别 | 唯一主要变化 | 用来回答什么 | 主要读数 |
|---|---|---|---|
| A · P/D + TCP | P/D 固定，使用基线传输 | 当前请求交接有多贵 | 交接等待、传输时长、TTFT |
| B · P/D + RDMA | 相比 A，改变传输路径 | 搬运提速能传导多少给首 token | 字节 / 秒、交接等待、TTFT、TPOT |
| C · B + 冷 Store | 相比 B，考虑首次访问的 Store 成本 | 查询和写回本身增加了多少负担 | lookup 延迟、写回积压、块占用、TTFT |
| D · B + 热 Store | 相比 C，先在另一实例写入重复前缀 | 跨实例复用实际少做多少工作 | 外部命中、实际 prefill token、回读、TTFT |

四组数据怎样才可比较？A 与 B 用同一 vLLM 构建及支持的传输对照，记录改动的协议或后端。C 与 D 复用同一组 trace 与到达时刻，分别声明初始池状态。**冷池长时间跑起来也会逐渐变热，所以应区分首次写入窗口和稳态窗口**。做跨实例复用时，预热应由另一实例完成，当前请求落点的本地 HBM 热度保持一致。建议保留成功、超时和失败三类样本的计数，避免尾延迟改善只是因为慢请求被排除。

延迟变低，是否就意味着服务承载能力变强？一个容易漏掉的控制条件是压测产生的请求率跟实际完成率。固定到达率只能说明负载一致。当某组拥塞，成功完成率可能下降。同样的 p50 也可能对应不同的失败率。要比较有效吞吐，**先选好 TTFT 和 TPOT 的目标，再统计单位时间里有多少成功请求同时满足两者**。扩容或更换 P:D 比例时，把变化后的资源数和并行方式写出来，避免把多用的 GPU 当成传输优化。

### 一条请求 trace 应该记录哪些证据？

- **客户端或代理**记录请求开始、首 token、最后一个 token，并保留发往 P 和 D 的关联标识。TTFT 与整体完成时间在这里量。
- **P Scheduler**记录出队、实际 prefill token、KV 可交接时刻，还有源块释放。P→D 的逻辑 KV 大小与实际发送字节分别记录，后者会受到 D 本地命中和分片方式影响。
- **D Scheduler / Worker**记录目标块分配、提交传输、Worker 完成、回到可运行和第一次 forward。Trace 列不全时，优先补上「完成回报到真正开始执行」，这个间隔不会反映在链路带宽里。
- **Store 路径**把查询时长、返回长度、实际加载长度、来源介质、回读时长和写回积压分开。混合模型再加恢复边界及重放范围。不要让「发现了对象」和「成功用上对象」共享同一个计数。

为什么还需要逐请求 trace？**生产 metrics 适合验证曲线，逐请求关联适合归因**。采样时记录测量位置、聚合窗口和版本。若只拿聚合指标做计算，至少区分按请求统计的命中率与按输入 token 加权的命中率。一个命中 200 token 的短请求和一个命中 20K token 的长请求，对省算力的贡献不一样。 [vLLM Production Metrics](https://docs.vllm.ai/en/latest/usage/metrics/) · [MooncakeConnector Prometheus 指标](https://docs.vllm.ai/en/v0.33.0/features/mooncake_connector_usage/)

### 当实验结果与预期不符时，工程师应该先检查什么？

| 观察 | 优先验证 | 能推翻初步判断的证据 |
|---|---|---|
| 链路带宽升高，TTFT 基本不动 | 复制是否已经只占很小一段，剩余是否卡在 P 排队或 D 准入 | 端到端交接等待和实际 RDMA 时长都没有改善 |
| 外部 hit 增加，prefill token 没有下降 | 对比候选命中、选中来源、最终恢复边界 | 恢复边界已前移，变化来自输入长度分布或统计口径 |
| 绝大多数请求更快，p99 反而变差 | 按 DRAM / SSD、回读字节和队列深度分桶 | 慢请求没有远端读，尾部集中在其他队列 |

命中率上升但 p99 变差，应该怎样定位？拿「hit 高但 p99 差」再走一步。把当前组与基线里同一个会话、同一轮和同一类输入长度对齐，确认慢样本究竟是热 DRAM、冷 SSD 还是未命中。若增量主要出现在 load 开始前，先看目标块和排队。若出现在 load 内，再查底层读盘、网络、分片。**若回读很快却没省下 prefill，才需要继续追引擎实际采纳的边界。**每一项都有可以反驳的观测，定位会比直接换硬件更快。

回到第二轮的 32K 请求。工程师可以先核对恢复点，再比较回读加等待的成本与重算时间。选用 Decode 预取时，工程师还要确认模型提前给出的选块结果能否为 SSD I/O 留出足够时间。

## 参考资料

1. Kaiyun. [Mooncake：以 KVCache 为中心的分离式推理架构](https://w2ongq6.github.io/2026/08/10/kv-cache/Mooncake-%E4%BB%A5KVCache%E4%B8%BA%E4%B8%AD%E5%BF%83%E7%9A%84%E5%88%86%E7%A6%BB%E5%BC%8F%E6%8E%A8%E7%90%86%E6%9E%B6%E6%9E%84/). 中文导读。
2. Qin et al. [Mooncake: Trading More Storage for Less Computation](https://www.usenix.org/conference/fast25/presentation/qin). FAST ’25.
3. Mooncake Team. [Mooncake Joins PyTorch Ecosystem](https://pytorch.org/blog/mooncake-joins-pytorch-ecosystem/). PyTorch, 2026.
4. Mooncake Community. [Scaling KV Cache Beyond Memory with Mooncake SSD Offloading](https://kvcache.ai/blog/scaling-kv-cache-beyond-memory/). KVCache.AI, 2026.
5. Mooncake Community. [When Prefix Cache Meets KDA](https://kvcache.ai/blog/kimi-k3-day0-support/). KVCache.AI, 2026.
6. Mooncake Team. [早期 vLLM RDMA/TCP 结果](https://github.com/xLLM-AI/Mooncake/blob/main/doc/en/vllm-benchmark-results-v0.2.md) · [vLLM V1 PD Disaggregation Performance](https://kvcache-ai.github.io/Mooncake/performance/vllm/vllm-v1-pd-performance.html).
7. Qiao et al. [Serving Agentic Workloads at Scale with vLLM x Mooncake](https://vllm.ai/blog/2026-05-06-mooncake-store). vLLM Blog, 2026.
