# DeepInfer 1201 的推理优化，如何验证线上收益？

*Why.J · Engineering Notes · 2026-12-02 · Draft*

拿一条输入为 128K token（131,072 token）的 DeepSeek-V4.1-Flash 请求做验收。离线 Benchmark 可以先在本地准备 124K token 的前缀，只测剩下 4K token 的 Prefill，再单独测 Decode。把请求放到真正的 P/D 服务里，还要把 KV 交给另一个实例。两条路径都能给出 TPS，哪些数字能用于上线验收？

## TL;DR

DeepInfer 的 1201 更新主要解决已有推理架构在不同硬件上的执行效率问题。[本次 Commit](https://github.com/deepseek-ai/DeepInfer/commit/700814822b63fd04b73146b7deb346380cd90351)涉及 259 个文件，并更新了六个外部算子库 Submodule。

**DeepInfer 通过原生融合算子、硬件感知的数据搬运以及设备端运行时协调，进一步释放 Ascend 950 的推理性能。**

- DeepInfer 已经开源 P/D Engine 角色、调度器和阶段级 Benchmark，但完整生产 EPD 服务、KV Store 和全局负载均衡仍未完整开源。
- DeepInfer 补齐 Mega Gate、Mega-MHC、FP8 Einsum Output、Fused Attention 和 Native DeepSelect 的 Ascend 路径，并升级 CANN 9.2 至 9.3。TileLang 编译器版本保持 0.1.15。
- DeepInfer 引入 UDMA Expert Shuffle、可选 Buddy Allocator、1GB HugePage、Prefill In-flight 调度、Target Sampling Graph 和 MTP DP Sync。
- DeepSeek 披露了新机型 950DT-PC16 UBL128 的性能及单卡收入。缓存复用与差异化计价将计算吞吐转化为收入，但收入不能直接代表利润或性价比。

本文将源码变更、生产披露和工程推断分别标注。当前缺少本次 Commit 的同配置端到端消融，不能将线上性能全部归因于此次更新。

## 01. 同一条长请求，离线 Sweep 测阶段，线上服务还要交接 KV

把这 131,072 个 token 拆成 126,976 个已缓存前缀 token（124K）和 4,096 个未缓存后缀 token（4K）。Prefill 需要处理后缀，Decode 需要持续读历史 KV。两条路径都要完成这些计算，差异出现在 Decode 从哪里拿到 KV。

**离线 Sweep 在每次运行自己的 NORMAL Engine 内构造并复用前缀。生产 P/D 则把计算交给独立的 P、D 实例，验收还要覆盖交接和服务开销。**

![同一条长请求在本地 Sweep 内复用前缀，在生产 P/D 中跨实例交接 KV。](figures/figure-01-benchmark.svg)

*Figure 01: One request, two measurement boundaries.* 左图的 P、D 测量分别运行，每次使用一个 NORMAL Engine 和本地缓存。右图展示独立 P、D 之间需要跨实例交接 KV 的概念边界。[Benchmark 实现](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/examples/benchmark.py)

| 生产披露指标 | 950DT-PC16 UBL128 | SM100 |
| --- | --- | --- |
| 未缓存 Prefill TPS / 卡 | 26,030 | 77,740 |
| Decode TPS / 卡 | 7,409 | 17,840 |
| 单用户输出 TPS | 137.9 | 238.9 |
| TTFT P50 / P90 | 277 / 459 ms | 205 / 380 ms |
| TPOT（输出速度倒数） | 7.25 ms | 4.19 ms |
| 平均输入长度（原表共享项） | 98,440 token | 98,440 token |
| 平均输入缓存命中率（原表共享项） | 97.2% | 97.2% |
| 生产集群 P:D 卡数比 | 1.24:1 | 1:1 |
| 闲时收入 / 卡 / 小时 | $17.6 | $47.5 |

[DeepSeek 公开披露（新浪转载）](https://finance.sina.com.cn/jjxw/2026-12-01/doc-inkarxcw7326129.shtml)的[原始表图](https://n.sinaimg.cn/finance/crawl/434/w550h684/20261201/c120-49dfe00292f72c7e7838cf1da7530cbc.png)记录了 2026 年 12 月 1 日北京时间 16:00–18:00（08:00–10:00 UTC）的线上运行数据。原表将平均输入长度 98,440 token 和平均输入缓存命中率 97.2% 列为共享项，未给出各平台的独立值。对照平台在表图中写作「竞品」，[官方部署 Q&A](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/doc/inference_deployment_qa.md#L17)按对应的 $47.5 单卡小时收入标明为 SM100；本文不推断具体 GPU SKU。TPOT 是根据披露的单用户输出速度取倒数得到的。线上数据与下文可复现的离线 Sweep 口径不同。

[官方 README](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/README.md)说明当前公开版本提供 Offline Inference 和规模化服务所需的核心能力。[EngineType](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/deepinfer/engine/engine_type.py)定义 NORMAL、PROMPT、COMPLETION；[LLMEngine 的虚函数](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/deepinfer/engine/llm_engine.py#L829)保留 init_pd_split()、send_processed_prompts()、KV 保存和后处理等服务化接口。

| 已经开源 | 尚未完整开源 |
| --- | --- |
| 模型 Runtime、Sampler、P/D Scheduler | 完整 EPD 服务与跨实例请求交接 |
| Block/State Cache、Wide-EP、EPLB、DSpark | 生产 KV Store 和跨实例全局负载均衡 |
| 高性能算子、离线 Benchmark、结构化输出 | 完整生产 Router、集群编排与故障恢复系统 |

[benchmark.py](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/examples/benchmark.py)先计算真实 Prefix KV，再调用 fork_seq()。以官方 128K token 上下文、4K token 未缓存后缀为例，124K token 前缀在本地生成；Scheduler 共享历史 Block，克隆可变 State，必要时复制未写满的尾块。Benchmark 将额外的 Prefill 请求设为 max_tokens=1，使其产生首 Token 后退出，剩余请求形成指定大小的 Decode Batch。

[Sweep 文档](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/examples/README.md#sweeps-and-pareto-curves)分别使用 Ascend EP8 和 EP64 测 P、D，SM100 使用 EP4 和 EP64；每次运行都是一个 scale-up 域中的 NORMAL Engine。Prefill 吞吐来自稳态窗口内未缓存 Token 数，Decode 曲线由实测 SPS 和假定接受率换算。[绘图源码](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/examples/sweep/plot_pareto.py#L58)设置固定 nextn=3、a=75%，每步期望输出 τ=1+3a=3.25，CP=1 时单卡吞吐为 SPS×并发×τ。

共享 Prefix 降低物理 KV 占用，可能影响访存局部性；NORMAL 与独立 PE/CE 可能选用不同 Kernel。官方 Sweep 默认关闭动态 MTP 和专家周期重排，因此不单独证明 MTP DP Sync 或 UDMA 重排的收益。完整验收应建立 Kernel、NORMAL Stage、Dedicated Engine、KV Transfer 和在线 Serving 五级基线。

## 02. 五处代码改动沿请求路径展开

[直接父版本 a679bb8](https://github.com/deepseek-ai/DeepInfer/commit/a679bb86ce36e883a98a97733492b686e5b9a08e)已经具备 CED/YOCO、DSpark、Wide-EP、EPLB、SWA Bounded Replay 和异步调度等机制。[1201 完整 Diff](https://github.com/deepseek-ai/DeepInfer/compare/a679bb86ce36e883a98a97733492b686e5b9a08e...700814822b63fd04b73146b7deb346380cd90351)显示新版本涉及 259 个变更文件。

**沿这条长请求向下看，算子执行、跨卡数据搬运、并行组调度、CPU 与设备协调、KV 访问都出现了代码变化。** 各项改动能降低多少耗时，需要逐项测量。

![Figure 02: The 1201 optimization landscape](figures/figure-02-landscape.svg)

*Figure 02: The 1201 optimization landscape.* 五个实现方向来自 Commit Diff；部署属于生产披露。 [Source](https://github.com/deepseek-ai/DeepInfer/compare/a679bb86ce36e883a98a97733492b686e5b9a08e...700814822b63fd04b73146b7deb346380cd90351)

| 维度 | 上一版 | 1201 版本 | 属性 |
| --- | --- | --- | --- |
| 算子 | 已有 NPU 路径；部分 Mega 仅 GPU | Fused Attention、Mega Gate/MHC、FP8 Einsum、Native TopK | 新增/扩展 |
| 通信 | DeepEP、已有 Shuffle | SHMEM UDMA、DeepEP-Ascend 更新 | 新增/强化 |
| 负载 | EPLB、DSpark、Balanced CP | 设备 EPLB Kernel、MTP DP Sync、压缩组对齐 | 新增/强化 |
| Runtime | 已有 ZOS、Sampling | Prefill In-flight、Target Sampling Graph、Batched Copy | 新增/强化 |
| KV | Free List、HugePage First | 可选 Buddy、1GB 大页、读写与量化优化 | 新增/强化 |
| 正确性/VE | 部分确定性功能仅 GPU | Ascend 确定性推理、VE GEMM Epilogue Fusion | 扩展 |
| 部署 | 生产 EPD 原有架构 | 新机型、性能与资源配比 | 披露 |

本文将部署单列讨论，但部署披露不等同于本次 Commit 实现了完整 EPD。

## 03. 顺着调用点查 Ascend 算子的实现来源

上一节定位了算子这层改动。现在放大到 MoE 路由。hidden states 到达 Gate 时，谁计算专家得分，谁返回给后续 Dispatch？

**`mlp.py` 把 hidden states 和 Gate 权重交给 DeepGEMM 的 `bf16_mega_gate`，拿到 Top-K 专家 ID 和权重。沿同样的方法，也能定位 Attention、RMSNorm 和引擎准备阶段调用的实现。**

![按调用点对照 DeepGEMM-Ascend、FlashMLA、TileKernels 和 DeepInfer 自定义 TileLang。](figures/figure-03-kernel.svg)

*Figure 03: Where DeepInfer gets its Ascend kernels.* 每行给出一个独立的调用例子。底栏给出 Ascend 的运行环境。[MoE Gate 调用点](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/deepinfer/model_executor/models/v4_modules/mlp.py)

把前两行对照起来看。MoE Gate 返回专家选择和权重，后续需要把 token 激活送去对应 Rank。Attention backend 则把查询和已有 KV 交给 FlashMLA。RMSNorm 依据 FP8 参数选择普通 Norm 或 Norm 加 Cast。读到这里，就能沿调用点找到实际实现，并在 Profile 中检查当前配置走到了哪条路径。

[DeepGEMM-Ascend Diff](https://github.com/deepseek-ai/DeepGEMM-Ascend/compare/3a35326271b069b8b5bf1a754435acd6cc91575b...fd5d22d85e17d6b47bab5587a53cde4a7c3c7cf7)新增 mega_gate、mega_mhc API 和 JIT Kernel。[mlp.py](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/deepinfer/model_executor/models/v4_modules/mlp.py)移除 Mega Gate 的 GPU 限制，调用 deep_gemm.bf16_mega_gate；[hc.py](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/deepinfer/model_executor/models/v4_modules/hc.py)移除 Mega-MHC 的 GPU 限制，但保留 hc_mult 与维度条件。Mega Gate 将专家打分和路由相关计算融合；Mega-MHC 则减少多路残差的中间计算与搬运。[attn.py](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/deepinfer/model_executor/models/v4_modules/attn.py)在量化粒度为 32 且不需要 clamp 时允许 FP8 Einsum 输出，减少后续转换；具体命中率取决于实际模型配置。

[FlashMLA Diff](https://github.com/deepseek-ai/FlashMLA/compare/2e5429fc5653bab6e081f09477126f731882a6a9...bfba1fdfafc28fd9eb9b8e91319033976339940c)新增多个 64/128 Head、FP4、Norm 与 Sink 的组合，[Attention backend](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/deepinfer/model_executor/layers/attention_backend.py)调用 sparse prefill、带 KV cache 的 Attention 和融合路径。[DeepSelect Diff](https://github.com/deepseek-ai/DeepSelect/compare/bfa4507d935f17ebfc3d0f00ff7d3c9a4d0e5c18...e90f113014a2b8ad49082ecc4829c4511b1e9c13)新增 BF16/FP32 原生 Ascend Kernel，同时 DeepInfer 删除 npu_ops/deep_select.py 的旧适配层；TopK 可以用于 Sparse Indexer 等选择任务，不能只归入 Sampling。

[layernorm.py](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/deepinfer/model_executor/layers/layernorm.py)改用 TileKernels 的 norm_forward 和 norm_forward_and_per_token_cast，内部 norm.py 与 rstd_1ulp.py 被删除。[TileKernels 固定版本](https://github.com/deepseek-ai/TileKernels/tree/370fc7fcc09a6f7ea04679ee65c9a9f3b50f4a18)负责公共 Norm、Cast、Quant 与 mHC 子算子。[自定义 Ascend TileLang 目录](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/deepinfer/model_executor/layers/tilelang_ops/asc)则新增 cp_compress_plan.py、prepare_cp_prefill_metadata.py、prepare_verification_input.py、eplb_schedule.py、update_eplb_step.py、prepare_prefill_ngram.py，并重构 KV Store、Sampler、Random Sampling、Fused Transform 等实现。

**1201 的算子与运行时改动**

| 算子 | 实际实现来源 | 本次变化 |
| --- | --- | --- |
| Mega Gate / Mega-MHC | DeepGEMM-Ascend | 新增 API、JIT、Layout、SIMD 及测试 |
| Mega MoE / FP8 Einsum | DeepGEMM-Ascend | 强化已有实现并扩展 FP8 输出路径 |
| Fused Attention / FP4 Sparse Attention | FlashMLA | 扩展 Ascend .asc Kernel 与配置 |
| Native TopK | DeepSelect | 新增 BF16 / FP32 专用实现 |
| Dispatch / Combine | DeepEP-Ascend、Mega MoE | 外部库升级 |
| RMSNorm + Cast / SwiGLU / Quant | TileKernels | 迁移或强化 |
| KV / CP / Sampling / MTP / EPLB | DeepInfer TileLang | 新增与重构 |
| Expert Weight Shuffle | Ascend C + ACLSHMEM | 新增 UDMA 路径 |
| 1GB HugePage | CANN ACL Runtime | 新增集成 |

**依赖版本**

| 依赖 | 上一版 | 1201 |
| --- | --- | --- |
| CANN | 9.2 | 9.3 |
| torch-npu | 2.13.0rc1 | 2.13.0 |
| PyTorch CPU | 2.13.0+cpu | 2.13.0+cpu |
| TileLang | 0.1.15 | 0.1.15 |
| TileKernels | 2.1.0 | Git 370fc7f |
| Triton（Ascend） | 未显式声明 | 3.7.1 |

[Ascend requirements](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/requirements-ascend.txt)和[公共 requirements](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/requirements.txt)给出了依赖版本。CANN 9.3 提供这一版的运行环境，融合算子的实现归属要回到各自的调用点和库版本核对。

验证时先确认路径实际启用，再比较 Kernel 耗时、HBM 流量和阶段用时。要测 CANN 版本本身的收益，还需要保持外部算子库与其他配置一致。

## 04. 每层搬 Token，周期性重排搬专家权重

沿着一次 MoE Forward 看，Token 所在的 Rank 先发送激活，专家计算后再返回结果。运行一段时间后，如果热点专家需要重排，目标 Rank 还会从源 Rank 搬一份权重。要解释 UDMA 能省哪里的时间，先画清楚两次搬运。

**DeepInfer 在继续升级 DeepEP-Ascend 的同时，新增基于 ACLSHMEM UDMA 的 Expert Weight Shuffle，以降低动态专家重排成本。**

![左右对照 MoE 层的激活和输出传输，以及专家重排时方向相反的远端读请求与权重载荷。](figures/figure-04-communication.svg)

*Figure 04: Token traffic and expert weight movement.* 左图的激活与专家输出随 MoE Forward 往返。右图的目标 Rank 发起远端读，权重从源 Rank 移到目标 Rank。[UDMA 实现](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/csrc/eplb/asc/udma_copy.cpp)

| 通信类型 | 搬运对象 | 频率 | 实现 |
| --- | --- | --- | --- |
| Dispatch / Combine | Token Activation | 每层 Forward | DeepEP-Ascend / Mega MoE |
| Expert Shuffle | Expert Weight | 周期重排 | Ascend C + ACLSHMEM UDMA |
| CP Communication | Context / Metadata | CP Prefill | CP / UserBuffer |

[UDMA 实现](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/csrc/eplb/asc/udma_copy.cpp)配置 QP 数量与网络层，构建 Peer Read 描述符，在设备 Stream 提交读取并使用 Barrier；[Shuffle Ops](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/deepinfer/model_executor/eplb/shuffle_ops.py)建立 NPU UDMA 路径，与 GPU IPC 路径区分。[DeepEP-Ascend Diff](https://github.com/deepseek-ai/DeepEP-Ascend/compare/3b25377d04b24fc6154698ded78a2bcb2c59afff...f5ea3045ba7f5c181b10f804f1eabd572db7b431)包含通信库的广泛更新，仍需根据真实 Trace 判断 Dispatch/Combine 的独立收益。

UDMA 主要降低权重重排成本，不代表每层 Token All-to-All 都由同一条 UDMA 路径加速。验证时应分别采集 Shuffle 延迟、重排期间的 Decode 长尾、Dispatch/Combine 耗时和实际链路带宽。

## 05. Decode 同步组要一起决定验证多少 Draft Token

当不同 DP Rank 的请求数量、历史 KV 长度和 Draft 置信度不一致时，单个 Rank 的最优验证预算可能拖慢整个同步执行组。

**DeepInfer 同时优化 Expert Placement 和跨 DP Rank 的验证预算，目标是提升整个执行组的有效 Token 吞吐。**

[MTP Varlen Scheduler](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/csrc/engine/mtp_varlen.hpp)新增 disable、auto、simple、complex 同步策略。simple 采用各 Rank 局部最优 Q 的上中位数并确保 Graph Bucket 可容纳每个 Rank 的请求；complex 在候选区间中聚合期望收益之和与最大执行时间，选择全局更合适的 Q。这里的 Q 是每步验证预算，而非 Attention Query 张量。

[EPLB Device Kernel](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/deepinfer/model_executor/layers/tilelang_ops/asc/eplb_schedule.py)将部分专家调度辅助工作下沉至 Device；CP Mirror 和压缩组对齐则减少序列切分破坏 C2 压缩边界的问题。[官方部署 Q&A](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/doc/inference_deployment_qa.md)另行披露生产 Prefill 按上下文长度分桶和 compute quota 分配负载，Decode 同时平衡并发数与 KV 长度；这些跨实例组件不能视为本次仓库的完整实现。

验证 MTP 应报告实际接受 Token/s、平均验证长度、Rank 等待时间及低并发退化，而不能直接使用关闭动态 MTP 的官方 Sweep 作为消融结果。

![Figure 05: Coordinating verification budgets](figures/figure-05-load.svg)

*Figure 05: Coordinating verification budgets.* 各 Rank 的局部预算可能造成同步等待；全局调度考虑期望收益与执行时间。本图非实测耗时。 [Source](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/csrc/engine/mtp_varlen.hpp)

## 06. Prefill 流水让 CPU 后处理和下一步 Forward 重叠

回到这条请求的 4K 未缓存后缀。如果调度器把它分成多个 Prefill Chunk，设备完成第 N 步后，下一步 Forward 要等 CPU 把本轮结果处理完吗？

**启用异步调度（ZOS）后，CPU 可以提前安排 N+1。N 步的设备结果就绪后，CPU 处理 N 的结果时，设备已经可以执行 N+1 的 Forward。**

![上下对齐同一组 CPU 与设备泳道，比较串行调度的空档和 ZOS 中 N 与 N+1 的重叠。](figures/figure-06-runtime.svg)

*Figure 06: Prefill execution with and without ZOS.* 两组泳道以第 N 步采样结束为对照。上图设备等待 CPU 后处理和下一次调度，下图高亮 CPU 后处理与设备执行的重叠区间。横向长度为示意。[官方调度说明](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/doc/inference_deployment_qa.md#asynchronous-scheduling-zero-overhead-batch-scheduler)

让这两个 Chunk 提前排队，需要 [Scheduler](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/csrc/engine/scheduler.hpp) 把 `total_inflight_tokens` 计入有效已调度长度，并提前为后续 Chunk 预留 KV。若请求取消，Scheduler 先处理未完成的 KV 写入。PROMPT Engine 默认关闭 ZOS，复跑前要核对实际角色配置。

[Target Sampling Graph](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/deepinfer/worker/target_sampling_cuda_graph_runner.py)捕获目标模型的归一化、矩阵乘法、mask 与 verification；Main、Target Sampling 和 DFlash 共用 Graph Memory Pool，并按顺序 replay。[copy_streams.cpp](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/csrc/copy_streams.cpp)将符合条件且不超过 64 KiB 的小 Tensor 聚合至 pinned staging buffer，共享 Device Allocation，以 Event 约束消费者；大 Tensor 不经过这层 staging。NVIDIA D2D 支持 cuMemcpyBatchAsync，Ascend 仍循环提交 aclrtMemcpyAsync。

要验证图中空档是否缩短，先对齐同一负载下的 CPU Launch Gap 和设备空闲区间，再看 TTFT、TPOT 是否跟着变。Sampling Graph 还需要检查 Graph Memory。CP Metadata Fusion、确定性采样和 VE 下采样属于这版的其他改动，各自按对应路径验证。

## 07. KV Block ID 和设备大页由不同的分配层决定

这条请求处理后缀时仍要为新增 KV 分配空间。Scheduler 看到的是可用 Block ID，设备分配器处理的是承载这些数据的内存。追踪这两层，才能知道该看 Block ID 的分布，还是大页分配和访问的结果。

**DeepInfer 在已有 Block/State Cache 机制之上新增 1GB HugePage 和可选 Buddy Allocator，并强化 KV 读写与量化 Kernel。**

![相同的 Block ID 量尺显示 Free List 和 Buddy 的示例分配，设备 KV 内存的大页策略列在下方。](figures/figure-07-kv.svg)

*Figure 07: Logical blocks and physical pages.* 上半图共享同一组示例 Block ID，Buddy 在可用时倾向于分配连续 ID。下半图展示设备为 KV 内存选择的大页策略。[Block Allocator 源码](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/csrc/engine/block_allocator.cpp)

[asc_utils.cpp](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/csrc/asc_utils.cpp)将 KV Cache 的分配改为 ACL_MEM_MALLOC_HUGE1G_ONLY，并按 1 GiB 请求对齐。普通分配仍使用 HugePage First 和 4 KiB 请求对齐。大页可能减轻地址映射与 TLB 压力，但也可能产生对齐浪费和分配失败，不能从代码直接得出性能百分比。

[Block Allocator](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/csrc/engine/block_allocator.cpp)将空闲块策略与引用计数分离，提供 FIFO Free List 和 Buddy 实现。Buddy 尽量为同一请求分配连续 Block ID，释放时合并空闲块。DEEPINFER_KV_BLOCK_ALLOCATOR 默认仍为 freelist，Buddy 是可选策略；逻辑连续性也不自动等于物理连续或显存容量减少。

[KV TileLang Kernel](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/deepinfer/model_executor/layers/tilelang_ops/asc)进一步优化 compress、kv_quant、store_kv_cache、load_paged_kv_cache 和 swa_index。[官方部署 Q&A](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/doc/inference_deployment_qa.md)描述的生产 KV Store 则将 Block KV 存入独立 3FS SSD 集群，将 SWA State 留在 Host Memory 并支持跨机拉取。官方披露约 100 PiB SSD、Agent 3 天和 Chatbot 7 天保留周期；这些是生产设计，不是仓库新增的分布式 KV Store 实现。

对于 PD 服务验收，应分别观察逻辑块分配、1 GiB 大页成功率、KV 访问带宽、跨实例 Block/State 传输、缓存命中率及恢复正确性。

## 08. 950DT-PC16 的 P/D 配置有两种尺度

Prefill 在单步内处理大量 token，Decode 则在小步迭代中频繁读取专家权重和 KV。即使采用同一机型，两阶段也可以使用不同大小的并行组。

**950DT-PC16 是一款完整的 Ascend 950 整机。P/D 分离按请求阶段分配同一机型的资源。EP/DP 决定一个并行组的规模，P:D 卡数比决定整个集群把多少卡分给各阶段。**

![同一 950DT-PC16 整机型号下，Prefill 和 Decode 的并行组推荐值，以及集群一级的 P:D 卡数复算假设。](figures/figure-08-deployment.svg)

*Figure 08: Two sizing decisions on the same machine model.* 上半图列出官方推荐的 P/D 并行组规模。下半图的 1.24:1 是收入复算采用的集群卡数比。[部署 Q&A](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/doc/inference_deployment_qa.md)

[部署 Q&A](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/doc/inference_deployment_qa.md)建议 Prefill 用 EP2–8 / DP2–8，Decode 用 EP64–128 / DP64–128。官方离线 Sweep 则分别用 EP8、EP64 测这两个阶段。两次离线测试的并行规模说明每组有多大；按生产负载配卡时，还要根据输入长度、输出长度、命中率和 KV 交接耗时决定各阶段的资源量。

DeepSeek 披露的性能行使用 950DT-PC16 UBL128。950DT-PC16 的整机口径由作者确认。原表的 1.24:1 是生产集群的 P:D 卡数比。它不说明每台机器承担哪一阶段，也不能用来推导 UBL128 的物理拓扑和布线。

## 09. 用同配置 A/B 验证每一类收益

如果将本次更新逐项写成 Changelog，读者很难理解各项技术之间的共同目标。前述源码可以归纳为四种不同的系统效率优化。

**模型架构减少必须完成的计算，专用算子提高执行效率，内存与通信优化降低数据移动成本，异步调度和全局负载协调减少等待。**

| 技术方向 | 已有基础或新变化 | 演进 |
| --- | --- | --- |
| Compute Less | 已有 CED/YOCO、KV Reuse、DSpark | 减少无效计算 |
| Compute Faster | 新增 Mega Gate/MHC、FP8 Output、FlashMLA | 扩大融合与低精度数据流 |
| Move Less / Faster | HugePage、Buddy、UDMA、Batched Copy | 硬件感知的访存与传输 |
| Overlap / Coordinate | Prefill ZOS、Sampling Graph、MTP DP Sync | 异步流水与全局协调 |

确定性推理与视觉编码优化也补足了生产能力。为了测这次更新带来的性能变化，可以从同一条请求扩展到一组固定负载。两版使用同一 checkpoint、硬件、P/D 配置、请求长度分布和缓存状态。先对比阶段用时，再跑完整服务，检查收益能否在同一延迟目标下转为实际完成的请求。

| 要验证的问题 | 优先记录的证据 |
| --- | --- |
| 融合算子是否减少中间读写和启动开销？ | Kernel 耗时、HBM 流量，以及同一阶段的端到端用时。 |
| UDMA 是否降低专家重排对在线请求的影响？ | Weight Shuffle 耗时、每层 Dispatch/Combine 耗时，以及重排期间的 Decode 长尾。 |
| 流水是否真正缩短等待？ | CPU Launch Gap、设备空闲区间，以及同一负载的 TTFT 和 TPOT。 |
| 阶段收益能否穿过生产 P/D 边界？ | 交接耗时、恢复正确性，以及同一 SLA 下的请求 Goodput。 |

这些对照说明本次更新还需要哪些实验。段落中提到的生产指标保留其原有披露和复算口径。

![Figure 09: Four system efficiency levers](figures/figure-09-summary.svg)

*Figure 09: Four system efficiency levers.* 已有模型机制负责减少计算；本次增量主要改善后三类系统效率。 [Source](https://github.com/deepseek-ai/DeepInfer/compare/a679bb86ce36e883a98a97733492b686e5b9a08e...700814822b63fd04b73146b7deb346380cd90351)

## 10. 同样的单卡 TPS，输入和输出长度会改变 P/D 瓶颈

回到 950DT-PC16 的 26,030 Prefill TPS 和 7,409 Decode TPS。先用缓存命中、利用率、计价和 P:D 卡数复算披露的约 $17.6/card-hour。再固定设备吞吐，只改请求的输入或输出长度，看哪一侧先到容量上限。

**单卡收入衡量设备产生的计费 Token 价值，而真实部署性价比还必须比较满足 SLA 的 Goodput 与包含存储、网络、电力等成本的 TCO。**

设未缓存输入吞吐 Qp=26,030 tokens/s/card，命中率 h=0.972，Prefill 利用率 u=0.8。有效输入吞吐 Qeff=Qp/(1−h)=929,642.9 tokens/s/card（满载）。缓存复用放大有效吞吐约 35.7 倍，但没有改变 NPU 的物理算力。[公开表图](https://n.sinaimg.cn/finance/crawl/434/w550h684/20261201/c120-49dfe00292f72c7e7838cf1da7530cbc.png)列出的闲时价格为：缓存输入 ph=0.02 元/百万 token、未缓存输入 pm=1 元/百万 token、输出 po=4 元/百万 token。80% 是复算采用的 Prefill 利用率假设。

`Rp = 3600 × u × Qp × (pm + h/(1−h) × ph) / 10^6`

`Rd = 3600 × Qd × po / 10^6`

`Rcard = (r × Rp + Rd) / (r + 1)`

代入 Qd=7,409、r=1.24，得到 Rp≈127.01 元/h、Rd≈106.69 元/h、Rcard≈117.94 元/h。SM100 采用 Qp=77,740、Qd=17,840、r=1，同口径复算得到约 318.12 元/卡小时。按复算采用的 6.7 元/USD 折算，两者分别约为 $17.6 和 $47.5，与[官方 Q&A](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/doc/inference_deployment_qa.md#L17)一致。这个数字是按闲时价格折算的收入，没有扣除成本，不能视为利润或 TCO。

![Figure 10: From throughput to revenue](figures/figure-10-economics.svg)

*Figure 10: From throughput to revenue.* 图把 P、D 单卡小时收入按卡数加权。闲时价格来自公开表图，Prefill 利用率是复算假设。最终美元收入可在部署 Q&A 核对。[部署 Q&A](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/doc/inference_deployment_qa.md)

| 比较指标 | 950DT-PC16 | SM100 |
| --- | --- | --- |
| 未缓存 Prefill 吞吐 | 26.03K | 77.74K |
| Decode 吞吐 | 7.409K | 17.84K |
| 单用户输出速度 | 137.9 | 238.9 |
| 复算单卡小时收入 | 约 117.94 元 | 约 318.12 元 |

950DT-PC16 的单卡收入约为 SM100 的 37.1%。如果 SLA、负载结构和收入均可比较，当 950DT-PC16 的每卡小时综合成本低于 SM100 的约 37.1% 时，收入/成本比可能占优；这一阈值并不是采购价格或利润率。TCO 应计入设备折旧、电力、网络、KV 存储、机房和运维。

真实集群还受 P/D 供需约束。若每请求平均输入 L、输出 O，稳态请求率不能超过 min(Np×u×Qp/((1−h)×L), Nd×Qd/O)。供需模型按两侧共同可服务的请求率估算收入。HTML 提供两组可切换的示例，沿用开头 128K token 的输入规模。先预测哪一侧先满，再切换检查。两组场景均为教学假设。

| 950DT-PC16 演示场景 | 输入 / 输出 Token | 先到容量上限 |
| --- | --- | --- |
| 长输入、短输出 | 131,072 / 256 | Prefill |
| 相同输入、更长输出 | 131,072 / 2,048 | Decode |

**WhyJ 分析**　真正接手这条长请求时，我会先复跑 4K token 后缀的阶段基线，再把它接入独立 P/D，记录首 Token、跨实例 KV 交接和后续输出速度。最后改变输入输出比例，观察满足同一 SLA 的吞吐能否保持。这样才能把 1201 的代码改动和同一机型上的 P/D 配卡决定接起来。

## 附录：复现与待核验问题

官方 Sweep 命令（先设置分布式启动环境、可见设备、模型路径和 CANN 9.3）：

`DEEPINFER_OVERRIDE_NUM_EXTRA_EXPERTS=32 bash examples/sweep/run_sweep.sh prefill npu-prefill-128k 131072 --sweep_values 2048 4096 8192 16384 32768 --ep 8 --cp 1 --non_cached_tokens 4096 --decode_num_requests 64`

`DEEPINFER_OVERRIDE_NUM_EXTRA_EXPERTS=64 bash examples/sweep/run_sweep.sh decode npu-decode-128k 131072 3 0.75 --sweep_values 8 16 32 64 128 256 --ep 64 --cp 1 --yoco_clip 0 --prefill_batch_size 32768`

| 待核验 | 建议证据 |
| --- | --- |
| UBL128 的物理拓扑和布线 | 正式机型资料、线上配置 |
| 线上采样与统计细节 | 请求筛选、聚合与分位数口径 |
| CANN 9.3 独立收益 | 官方 release notes、固定库版本实验 |
| 1201 的增量 TPS | 父版本与当前版本同配置曲线 |
| 具体 Kernel 与 UDMA 收益 | msprof Trace、逐项消融 |
| 真实经济性 | 采购、折旧、能耗、网络、存储、SLA Goodput |

本文未执行 NPU/GPU 真机测试；所有新绘制技术图均为源码机制示意，非实测时间线。原始官方离线曲线可分别查看 [Ascend Prefill](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/doc/images/prefill_pareto_ascend.png)、[Ascend Decode](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/doc/images/decode_pareto_ascend.png)、[SM100 Prefill](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/doc/images/prefill_pareto.png) 和 [SM100 Decode](https://github.com/deepseek-ai/DeepInfer/blob/700814822b63fd04b73146b7deb346380cd90351/doc/images/decode_pareto.png)。

