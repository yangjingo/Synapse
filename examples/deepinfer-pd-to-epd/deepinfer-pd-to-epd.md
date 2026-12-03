# DeepInfer 从 PD 到 EPD：拆出视觉编码后，Prefill 如何接管图片 Embedding？

Prefill 实例 P 收到一条双图请求。P 已确认图片 B 的向量可读，Encoder E 仍在写入图片 A。此时，P 又收到一条纯文本请求。P 的调度器把双图请求留在等待队列，同时继续调度文本请求。只有在 P 核对两张图的顺序、布局和设备可见性，且双图请求取得两个接收缓冲区的引用后，调度器才会安排这次 Prefill。

**TL;DR**　DeepInfer 把视觉编码移到独立实例 E 后，P 可以单独调度语言 Prefill，图文请求也因此多了一次远端输入交接。首版方案由 Router 先选 P，再由 E 把完整图片 Embedding 直写到这个 P。P 在所有图片可读、请求取得引用后才放行。EPD 的收益取决于混合负载下 P 缩短了多少排队时间，以及 E→P 交接又给首 Token 增加了多少等待。

本文以 [Recipe `main@2910eb6`](https://github.com/cann-framework/cann-deepinfer-recipe/commit/2910eb6b8a11a572a99ec359aa9fa332dfb77b86) 的 PD 实现为基线，用一条双图请求说明设计。[实例与编排 RFC](https://github.com/yangjingo/cann-deepinfer-recipe/blob/708460d7c3ab6eddb9528593b5d1a134eb61803b/docs/modules/epd-kv-transfer/REQ-EKV-17-epd-disaggregation.md) 定义 E、P、D 的职责，[传输与准入 RFC](https://github.com/yangjingo/cann-deepinfer-recipe/blob/d6e417015dd86f0d57c0ec180b7b6132da73910c/docs/modules/epd-kv-transfer/REQ-EKV-21-embedding-transfer.md) 说明 E→P 的写入和调度条件。目标 Ascend 环境的通信和性能仍待验收。

## 1. PD 拆开了生成阶段，视觉编码仍占用 P

在现有 PD 路径中，Router 先把双图请求发给 P。P 的 [`get_input_embeddings()`](https://github.com/cann-framework/cann-deepinfer-recipe/blob/2910eb6b8a11a572a99ec359aa9fa332dfb77b86/DeepInfer/deepinfer/model_executor/models/deepseek_vl.py#L194) 在本进程内运行视觉前向，并把图片与文本向量合成语言 Prefill 的输入。按[现有 PD 编排](https://github.com/cann-framework/cann-deepinfer-recipe/blob/2910eb6b8a11a572a99ec359aa9fa332dfb77b86/docs/modules/epd-kv-transfer/REQ-EKV-16-pd-orchestration.md#31-请求链路)，P 执行完 Prefill 后返回首 Token 和交接参数。Router 把交接参数发给 D，D 拉取 KV 和序列状态后接续生成。即使生成长度相同，图片更多的请求也可能让 P 在交接前承担更多工作。

**DeepInfer 拆出 E 后，可以单独扩展视觉编码容量。** 如果 P 的瓶颈主要来自图片预处理和 ViT 前向，独立扩容 E 才可能缓解排队。我们可以先固定文本长度、改变图片数量，再固定图片负载、改变文本长度，并分别记录视觉前向、语言 Prefill 和排队时间。如果长文本占主导，额外部署的 Encoder 可能闲置。

[SGLang 的初始 EPD 实现](https://github.com/sgl-project/sglang/pull/12263) 把视觉服务与语言服务分别部署。[SGLang 官方博客](https://www.lmsys.org/blog/2026-01-12-epd/) 进一步展示了如何横向扩充 Encoder，以及如何把一条请求的多张图片分给多个 Encoder。DeepInfer 首版为每条请求选择一个 E，每张图片仍使用独立的传输标识。Router 和 P 因此需要核对同一次尝试的所有图片是否送达同一个 P。

## 2. E 交付完整图片段，P 保留语言模型的输入融合

DeepInfer 把 ViT 放到 E 后，P 原来从本地计算图获取的图片向量改由远端交付。如果 E 输出的行顺序发生变化，或 P 把图片段放错位置，后续语言模型就会收到不同的输入序列。

**E 应交付包含特殊行的完整 `Image Span`，P 按原始图片顺序核对并融合这些向量。** [DSv4.1‑Flash 的模型职责设计](https://github.com/yangjingo/cann-deepinfer-recipe/blob/708460d7c3ab6eddb9528593b5d1a134eb61803b/docs/modules/epd-kv-transfer/REQ-EKV-17-epd-disaggregation.md#311-ep-模型职责边界) 把图片预处理、Vision Tower、Downsample 和 Aligner 放在 E。P 保留文本 Embedding 和语言 Prefill，CED Language Encoder 属于这条语言模型执行链。P 在 CED Stream Expansion 前融合图片和文本向量，保持原有 Token 类型、图片位置和掩码语义。

即使 B 先到，P 也要按 Prompt 中的 A、B 顺序融合向量。根据[完整图片段契约](https://github.com/yangjingo/cann-deepinfer-recipe/blob/708460d7c3ab6eddb9528593b5d1a134eb61803b/docs/modules/epd-kv-transfer/REQ-EKV-17-epd-disaggregation.md#312-图片-embedding-数据契约)，P 通过 `item_index` 恢复顺序，并核对 Span 长度、Shape、Dtype、Layout、版本指纹和占位区间。E 把 `IMAGE_START`、`IMAGE_NEW_LINE` 和 `IMAGE_END` 构造进图片段，P 直接使用这些行。我们需要用目标权重下的 Processor 和 Aligner 输出核对长度与特殊行的位置。Chunked Prefill 切到图片中间时，P 还要根据图片段与当前 Chunk 的交集取出对应的行。

在 vLLM 已合入的 [DeepSeek‑V4.1 metadata-only 实现](https://github.com/vllm-project/vllm/pull/62802) 中，E 传 `llm_grid`，消费端据此重建图片占位区间，Embedding 继续走 EC 数据路径。vLLM 的 [Token-Level Handoff RFC](https://github.com/vllm-project/vllm/issues/68891) 提议让 E 回传展开后的 Token 和占位布局。这两种接口对 DeepInfer 有不同的验证要求。由 P 重建布局时，P 需要验证自己算出的布局与 E 一致。由 E 交付布局时，E 和 P 需要对位置、掩码和模型版本采用同一份契约。

## 3. Router 先选 P，E 才知道往哪块内存写

如果 Router 在 E 已经开始写入后把 Prefill 改派到另一个 P，新 P 只会收到逐图元数据。图片向量仍会写到原 P 分配的内存区间。因此，Router 必须让同一次尝试的写入和 Prefill 使用同一个 P。

**Router 先选 P，再把该 P 的接收控制地址交给 E，后续 Prefill 也发给同一个实例。** 按[请求编排设计](https://github.com/yangjingo/cann-deepinfer-recipe/blob/708460d7c3ab6eddb9528593b5d1a134eb61803b/docs/modules/epd-kv-transfer/REQ-EKV-17-epd-disaggregation.md#33-请求编排)，Router 把图片和逐图标识发给 E，再把 E 返回的逐图元数据转给 P。按[接收申请和写入协议](https://github.com/yangjingo/cann-deepinfer-recipe/blob/d6e417015dd86f0d57c0ec180b7b6132da73910c/docs/modules/epd-kv-transfer/REQ-EKV-21-embedding-transfer.md#34-接收申请授权写入与完成通知)，E 生成源 Tensor 后，通过 P 的 ZMQ 控制服务申请目标 Slice。P 返回限定写入范围和实例代次的 Grant，E 再通过 Mooncake TransferEngine 把 Embedding 字节直写到 P 的 EC Arena。

![Router 将图文请求绑定到 P，E 通过 Mooncake 将完整 Image Span 直写 P 的 EC Arena](figures/figure-01-epd-architecture.svg)

*图 1｜E 与 P 之间的粗线表示 Embedding 直写。Router 将请求绑定到 P，E 在获得授权后把图片段写入该 P 的接收区间。右侧显示现有 P→D 交接。*

根据[启动与就绪设计](https://github.com/yangjingo/cann-deepinfer-recipe/blob/708460d7c3ab6eddb9528593b5d1a134eb61803b/docs/modules/epd-kv-transfer/REQ-EKV-17-epd-disaggregation.md#323-启动组件修改与时序)，P 在启动时预分配并注册接收内存，确认控制服务和事件通道可用后再报告实例 READY。多个 Router 可以同时选中同一个 P，各 Router 的本地预约用于记录负载，P 的 Worker 按[实际可用容量分配 Slice](https://github.com/yangjingo/cann-deepinfer-recipe/blob/d6e417015dd86f0d57c0ec180b7b6132da73910c/docs/modules/epd-kv-transfer/REQ-EKV-21-embedding-transfer.md#321-多-router-共用接收实例)。如果 Router 重试请求或更换 P，它会创建新的请求尝试和逐图传输标识。旧 Grant 仍对应原来的接收记录。

E 按请求编码，只持有当前传输所需的源 Tensor。P 为每次获得授权的写入保留接收区间，直至满足回收条件。P 还需要在[显存预算](https://github.com/yangjingo/cann-deepinfer-recipe/blob/d6e417015dd86f0d57c0ec180b7b6132da73910c/docs/modules/epd-kv-transfer/REQ-EKV-21-embedding-transfer.md#374-内存预算)中给整个 EC Arena 预留空间，这会影响可用 KV 容量。

vLLM 的[早期 EC Connector PR](https://github.com/vllm-project/vllm/pull/41567) 描述了 Pull。vLLM 在本文核对的[主干写入实现](https://github.com/vllm-project/vllm/blob/b3b07b1466edbcf1886c3f79dae04cbf21907293/vllm/distributed/ec_transfer/ec_connector/mooncake/worker.py#L648)中，由生产端取得目标预留区间并发起 Write。SGLang 的 [Encoder 发送路径](https://github.com/sgl-project/sglang/blob/303484f3da5789f0a405bc8cfc158dff6d3791b8/python/sglang/srt/disaggregation/encoder/server.py#L1979)也在 Mooncake 写入后发送确认。对照这几种实现时，我们要看谁授权目标地址，谁持有源和目标内存，以及消费者根据哪个事件继续执行。

## 4. E 报告写完，P 确认可读，双方各自核对回收条件

Router 已经把双图请求发给 P。P 确认 B 可读时，E 还在写 A。P 的调度器要等 A 也通过校验、双图请求取得两个缓冲区的引用，才会安排 Prefill。

**E 用 `Complete` 报告写入结果，P 用 `Ready` 确认可消费，内存持有方要等最后一次访问结束才能复用缓冲区。** [完成通知协议](https://github.com/yangjingo/cann-deepinfer-recipe/blob/d6e417015dd86f0d57c0ec180b7b6132da73910c/docs/modules/epd-kv-transfer/REQ-EKV-21-embedding-transfer.md#344-complete--ready)要求 E 在传输后端确认 Write 终结后发送 `Complete`。P 的 Worker 核对写入结果、目标设备可见性、传输身份和数据契约，校验通过后才发布 `Ready`。按 [Prefill 准入规则](https://github.com/yangjingo/cann-deepinfer-recipe/blob/d6e417015dd86f0d57c0ec180b7b6132da73910c/docs/modules/epd-kv-transfer/REQ-EKV-21-embedding-transfer.md#36-p-实例何时执行-prefill)，任一图片失败、取消或过期时，P 的调度器要结束请求的等待并回报终态。

![E 提交异步 Write 后可回传元数据，P 在验证设备可读性和图片段契约后再运行 Prefill](figures/figure-02-embedding-sequence.svg)

*图 2｜图中 Router 先把 Prefill 请求发给 P，P 的 Worker 随后发布 EC Ready。Ready 先到时，P 会保留接收记录，等对应请求到达后再关联。*

| 双图请求走到哪一步 | P 如何处理 |
| --- | --- |
| B Ready，A 在途 | P 的调度器把双图请求留在 `WAITING_FOR_EC`，暂不为它分配 KV／State 或 Token 预算。调度器可以继续检查后到的文本请求。 |
| A Ready，请求取得两个 Slice 的引用 | P 的调度器放行，P 的 Runner 按 A、B 的原始顺序融合输入并执行 Prefill。 |
| A 失败或这一尝试被取消 | P 的调度器结束等待并回报终态。P 的 Worker 保留仍在写入的 Slice，直到它满足回收条件。 |

即使没有可执行的模型 Batch，P 也要继续轮询 EC 事件。首版方案计划在现有的 [`EngineCore.busy_loop()`](https://github.com/cann-framework/cann-deepinfer-recipe/blob/2910eb6b8a11a572a99ec359aa9fa332dfb77b86/DeepInfer/deepinfer/entrypoints/engine_core.py#L1460) 中轮询 P Worker 的事件，再把 Ready、Failed 或 Cancelled 交给调度线程处理。vLLM 的[故障隔离修复](https://github.com/vllm-project/vllm/pull/55290)让只有 metadata 的请求在远端编码失败时得到错误，避免错误回退导致 EngineCore 退出。SGLang 的 [EPD 错误回报修复](https://github.com/sgl-project/sglang/pull/16670)则处理了 E 下载或编码失败后，P 可能一直等待的问题。

如果客户端在 A 写到一半时取消，Router 可以停止后续派发，应用层可以返回终态。按[取消与缓冲区回收规则](https://github.com/yangjingo/cann-deepinfer-recipe/blob/d6e417015dd86f0d57c0ec180b7b6132da73910c/docs/modules/epd-kv-transfer/REQ-EKV-21-embedding-transfer.md#37-取消超时与资源回收)，E 继续持有 A 的源 Tensor，直到 Write 终结且源引用归零。P 要等远端 Write 终结、最后一次设备访问结束、本地请求引用归零，才能归还 Slice。如果后端无法确认访问已结束，持有方要隔离缓冲区并保留必要的注册。P 可以用匹配的迟到 `Complete` 核对写入是否已经结束。调度器仍将这次尝试保留在取消终态。

![E 在 Write 终结且源引用归零后释放；P 还必须等待最后一次设备访问结束](figures/figure-03-buffer-lifetime.svg)

*图 3｜E 关注最后一次远端写入是否结束，P 还要关注最后一次本地设备读取。Chunked Prefill 或重算仍需要图片段时，请求继续持有引用。*

## 5. EPD 的收益取决于首 Token 路径和整机资源开销

一条双图请求能完整生成，只能说明系统走通了这个样例。如果图文请求在 P 的排队时间缩短，但在 E 等得更久，客户端收到首 Token 的时间仍可能推迟。Router 派发元数据时，E 的后台写入可能还在进行。我们需要沿同一条请求的 Trace 找出实际阻塞首 Token 的阶段，避免重复计算并行开销。

**我们需要做两组对照，一组固定 P/D，一组固定总卡数。** 第一组给 P/D 保留相同的配置，再增配 E，测量额外视觉容量带来的收益。第二组在相同设备预算下调整 E/P/D 的卡数，测量哪种部署能承载更多满足延迟目标的请求。两组试验都使用纯文本、少图和多图混合流量。我们保持权重、输入分布、缓存条件和并发口径一致，分别报告图文与纯文本的 P95/P99 TTFT、每卡吞吐、EC 等待时间和 P 的可用 KV 容量。

vLLM 的 [DeepSeek‑V4.1‑Flash 对照实验](https://vllm.ai/blog/2026-11-11-encoder-disaggregation-epd#deepseek-v41-flash-epd-in-practice)把所有 E 卡计入每卡吞吐。实验使用 GB200 和多页文档负载，EPD 在高并发时提高了每卡吞吐，在低并发时每卡吞吐低于 PD。SGLang 的 [H20 多图实验](https://www.lmsys.org/blog/2026-01-12-epd/#benchmark)也采用了不同卡数的配置。我们可以借用这两项工作的比较口径，DeepInfer 的收益边界仍要在目标设备和业务负载上测量。

我们可以沿用 [DeepInfer 首版验收用例](https://github.com/yangjingo/cann-deepinfer-recipe/blob/d6e417015dd86f0d57c0ec180b7b6132da73910c/docs/modules/epd-kv-transfer/REQ-EKV-21-embedding-transfer.md#6-测试用例) 的分层思路。在相同权重下，我们先比对双图请求的 Span、融合结果和首步输出，定位模型输入差异。我们再在目标 Ascend / Mooncake 组合上卡住 A 的 Write，检查调度器能否继续安排后到的文本请求、是否只回报一次图文请求的终态，以及 P 是否保留了访问尚未确认结束的 Slice。压测时，我们同时记录 E 的在途 Tensor 峰值、P 的 Arena 使用量和隔离字节数，用这些数据解释吞吐或尾延迟的变化。

## Router 什么时候可以跳过 E？

**YJ’s opinion**　算上 Encoder 卡和接收内存以后，只有当 EPD 能用同样的资源多承载一部分满足 TTFT 目标的流量，独立部署才值得成为默认选项。DeepInfer 首版采用按请求编码和直写，我们可以先测出这条交接路径的成本。vLLM 的[按 Prefill 需求触发编码 RFC](https://github.com/vllm-project/vllm/issues/55639)提出，P 的可复用 KV 如果完整覆盖了某张图的占位区间，系统就可以跳过这张图的编码。对于 DeepInfer，我们还要验证 Router 能否在调用 E 前拿到这个判断，以及预检查会给冷请求增加多少延迟。

两份 RFC 把[上游升级](https://github.com/cann-framework/cann-deepinfer-recipe/issues/325)时的 E→P 验证留在遗留事项里。升级时，我们需要重跑 E 的预处理和 warmup，核对 P 消费完整图片段时的 Chunk／CP 行映射，验证异步 Prefill 的事件回报与回收，并复测 EC Arena 注册和写入可见性。DeepInfer 首版仍以 Recipe `main@2910eb6` 为设计和验收基线。

## 参考资料

- [DeepInfer 的 PD 编排与 KV 交接](https://github.com/cann-framework/cann-deepinfer-recipe/blob/2910eb6b8a11a572a99ec359aa9fa332dfb77b86/docs/modules/epd-kv-transfer/REQ-EKV-16-pd-orchestration.md) 给出本文的请求基线。
- [DeepInfer REQ-EKV-17](https://github.com/yangjingo/cann-deepinfer-recipe/blob/708460d7c3ab6eddb9528593b5d1a134eb61803b/docs/modules/epd-kv-transfer/REQ-EKV-17-epd-disaggregation.md) 和 [REQ-EKV-21](https://github.com/yangjingo/cann-deepinfer-recipe/blob/d6e417015dd86f0d57c0ec180b7b6132da73910c/docs/modules/epd-kv-transfer/REQ-EKV-21-embedding-transfer.md) 分别给出实例边界和 E→P 交接方案。
- [vLLM 的 EPD 架构与 DeepSeek‑V4.1‑Flash 实验](https://vllm.ai/blog/2026-11-11-encoder-disaggregation-epd) 给出 metadata-only、EC 数据路径与每卡性能的对照。
- [SGLang 的 EPD 架构与多图实验](https://www.lmsys.org/blog/2026-01-12-epd/) 给出 Encoder 横向扩容和多图负载的对照。其 [EPD 改进 RFC #24945](https://github.com/sgl-project/sglang/issues/24945) 记录了 Encoder 批处理、数据并行和指标等后续工作，具体状态以对应 PR 为准。
