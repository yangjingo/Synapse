# DeepInfer 从 PD 到 EPD：拆出视觉编码后，Prefill 如何接管图片 Embedding？

一条双图请求已经进入 Prefill 实例。图片 B 先传完，图片 A 的写入还在进行，后面又到了一条纯文本请求。P 现在可以做两件事：让文本请求继续执行，把双图请求留在等待队列。等 A 到了，P 还要核对两张图的顺序、布局和设备可见性，并持有接收缓冲区，才会安排这次 Prefill。

**TL;DR**　把视觉编码移到独立实例 E 后，P 可以单独调度语言 Prefill，但每条图文请求多了一次远端输入交接。DeepInfer 首版由 Router 先选 P，E 将完整图片 Embedding 直写该 P，P 在所有图片可读并取得引用后才放行。EPD 的收益要看混合负载下 P 减少了多少排队，以及 E→P 又给首 Token 增加了多少等待。

本文以 Recipe `main@2910eb6` 的 PD 路径为基线。双图请求是用于走读机制的例子。EPD 部分来自首版 RFC，目标 Ascend 环境的通信和性能验收仍待完成。[Recipe 基线](https://github.com/cann-framework/cann-deepinfer-recipe/commit/2910eb6b8a11a572a99ec359aa9fa332dfb77b86) · [实例与编排 RFC](https://github.com/yangjingo/cann-deepinfer-recipe/blob/708460d7c3ab6eddb9528593b5d1a134eb61803b/docs/modules/epd-kv-transfer/REQ-EKV-17-epd-disaggregation.md) · [传输与准入 RFC](https://github.com/yangjingo/cann-deepinfer-recipe/blob/d6e417015dd86f0d57c0ec180b7b6132da73910c/docs/modules/epd-kv-transfer/REQ-EKV-21-embedding-transfer.md)

## 1. PD 拆开了生成阶段，视觉编码仍占用 P

先让同一条双图请求走一遍 PD。Router 把图文输入送给 P。P 准备图片输入，执行视觉前向，把图片与文本向量合成模型输入，再完成语言 Prefill。正常生成路径中，P 返回首 Token 和交接参数，Router 将交接参数送给 D，D 拉取 KV 和序列状态后接续生成。视觉编码发生在 P→D 交接之前。图片越多，即使生成长度相同，P 处理这批输入所需的工作也可能越多。[PD 请求编排](https://github.com/cann-framework/cann-deepinfer-recipe/blob/2910eb6b8a11a572a99ec359aa9fa332dfb77b86/docs/modules/epd-kv-transfer/REQ-EKV-16-pd-orchestration.md#31-请求链路) · [`get_input_embeddings()`](https://github.com/cann-framework/cann-deepinfer-recipe/blob/2910eb6b8a11a572a99ec359aa9fa332dfb77b86/DeepInfer/deepinfer/model_executor/models/deepseek_vl.py#L194)

**当图片处理与视觉前向让 P 的等待时间随图片负载一起增长时，拆出 E 才能单独扩展这部分容量。** 判断压力落在哪儿，需要把图片预处理、ViT 前向、语言 Prefill 和排队时间分别看。固定文本长度改变图片数量，再固定图片负载改变文本长度，才能判断增加 E 是否对症。长文本占主导时，额外的 Encoder 容量也可能闲置。

SGLang 的实现给了一个有用的对照。它可以横向扩充 Encoder，也可以把一条请求的多张图片分给多个 Encoder。DeepInfer 首版为一条请求选择一个 E，每张图片仍使用独立的传输标识。这把多图并发先收敛到一个可核对的问题：同一次尝试的所有图片，怎样交给同一个 P。[SGLang EPD 官方博客](https://www.lmsys.org/blog/2026-01-12-epd/) · [SGLang 初始实现 #12263](https://github.com/sgl-project/sglang/pull/12263)

## 2. E 交付完整图片段，P 保留语言模型的输入融合

把 ViT 搬出去后，P 原来从模型计算图里直接拿到的图片向量，变成了一个来自远端的输入。同样的图片向量，只要行顺序或者插入位置偏一行，后续语言模型看到的序列就变了。

**E 应交付包含特殊行的完整 `Image Span`，P 按原始图片顺序核对并融合这些向量。** DSv4.1‑Flash 首版把图片预处理、Vision Tower、Downsample 和 Aligner 放在 E。P 保留文本 Embedding 和语言 Prefill，其中包括 CED Language Encoder。这里的 E 是独立的视觉服务，CED Language Encoder 则是语言模型执行链里的层。P 在 CED Stream Expansion 前完成融合，保持原有 Token 类型、图片位置和掩码语义。[模型职责与数据契约](https://github.com/yangjingo/cann-deepinfer-recipe/blob/708460d7c3ab6eddb9528593b5d1a134eb61803b/docs/modules/epd-kv-transfer/REQ-EKV-17-epd-disaggregation.md)

对双图请求来说，B 可以先到内存，Prompt 里的图片顺序仍然是 A、B。P 通过 `item_index` 恢复顺序，并把实际 Span 长度、Shape、Dtype、Layout 和版本指纹，与占位位置及本次接收记录对上。`IMAGE_START`、`IMAGE_NEW_LINE` 和 `IMAGE_END` 由 E 构造进完整图片段，P 消费时直接使用。长度与特殊行的位置需要由目标权重下的真实 Processor、Aligner 输出验证，才能写成断言。Chunked Prefill 切到图片中间时，也要按图片段与当前 Chunk 的位置关系取行。[完整图片段契约](https://github.com/yangjingo/cann-deepinfer-recipe/blob/708460d7c3ab6eddb9528593b5d1a134eb61803b/docs/modules/epd-kv-transfer/REQ-EKV-17-epd-disaggregation.md#312-图片-embedding-数据契约)

vLLM 已合入的同模型 metadata-only 实现传 `llm_grid`，由消费端重建图片占位区间，Embedding 继续走 EC 数据路径。Token-Level Handoff RFC 则提出让 E 回传已经展开的 Token 和占位布局。这给 DeepInfer 留下一个具体的接口问题：如果布局由消费端重建，就应逐项验证两端计算一致。如果由 E 交付，则要把位置、掩码和模型版本纳入同一份契约。[vLLM DeepSeek‑V4.1 实现 #62802](https://github.com/vllm-project/vllm/pull/62802) · [Token-Level Handoff RFC #68891](https://github.com/vllm-project/vllm/issues/68891)

## 3. Router 先选 P，E 才知道往哪块内存写

假设 Router 在 E 已经开始写入后把 Prefill 改派到另一个 P。新 P 拿得到逐图元数据，却没有原 P 分配的内存区间。这个例子说明，消费位置属于一次请求尝试的一部分。

**Router 先选 P，再把该 P 的接收控制地址交给 E，后续 Prefill 也发给同一个实例。** Router 调用 E 时携带图片和逐图标识。E 生成源 Tensor 后，通过 P 的 ZMQ 控制服务申请目标 Slice，取得限定写入范围和代次的 Grant，再提交后台 Mooncake TransferEngine Write。Router 接收 E 返回的逐图元数据并转给 P。Embedding 字节直接从 E 写到 P 的 EC Arena。[Router 请求编排](https://github.com/yangjingo/cann-deepinfer-recipe/blob/708460d7c3ab6eddb9528593b5d1a134eb61803b/docs/modules/epd-kv-transfer/REQ-EKV-17-epd-disaggregation.md#33-请求编排) · [Reserve 至 Ready](https://github.com/yangjingo/cann-deepinfer-recipe/blob/d6e417015dd86f0d57c0ec180b7b6132da73910c/docs/modules/epd-kv-transfer/REQ-EKV-21-embedding-transfer.md#34-接收申请授权写入与完成通知)

![Router 将图文请求绑定到 P，E 通过 Mooncake 将完整 Image Span 直写 P 的 EC Arena](figures/figure-01-epd-architecture.svg)

*图 1｜看 E 与 P 之间的粗线。Router 将请求绑定到消费实例，E 在获得授权后把图片段写到该实例的接收区间。右侧为已有 P→D 交接。*

P 启动时预分配并注册接收内存，确认控制服务和事件通道可用后再报告实例 READY。Router 可以用本地预约记账，多 Router 也可以同时选中同一个 P。能否分配 Slice 由 P 的真实容量决定。若要重试或换 P，Router 创建新的请求尝试和逐图传输标识，旧授权继续对应原记录。E 按请求编码，只持有当前传输所需的源 Tensor。P 的接收区间则从获准写入起一直占用到满足回收条件，这笔常驻显存预算会影响可用 KV 容量。[启动与 READY](https://github.com/yangjingo/cann-deepinfer-recipe/blob/708460d7c3ab6eddb9528593b5d1a134eb61803b/docs/modules/epd-kv-transfer/REQ-EKV-17-epd-disaggregation.md#323-启动组件修改与时序) · [内存预算](https://github.com/yangjingo/cann-deepinfer-recipe/blob/d6e417015dd86f0d57c0ec180b7b6132da73910c/docs/modules/epd-kv-transfer/REQ-EKV-21-embedding-transfer.md#374-内存预算)

同样使用 Mooncake TransferEngine，实例间的控制协议也可以不同。vLLM 最初的 EC Connector PR 描述了 Pull，本文核对的主干实现由生产端解析目标预留区间并发起 Write。SGLang 所查版本也在 Mooncake 写入后发送确认。比较这些方案时，值得对齐的是谁授权目的地址、谁拥有源和目标内存，以及消费者依据哪个事件继续执行。[vLLM 早期 PR #41567](https://github.com/vllm-project/vllm/pull/41567) · [vLLM 主干写入实现](https://github.com/vllm-project/vllm/blob/b3b07b1466edbcf1886c3f79dae04cbf21907293/vllm/distributed/ec_transfer/ec_connector/mooncake/worker.py#L648) · [SGLang 主干发送实现](https://github.com/sgl-project/sglang/blob/303484f3da5789f0a405bc8cfc158dff6d3791b8/python/sglang/srt/disaggregation/encoder/server.py#L1979)

## 4. 写完、能读、能复用，是三个不同的时刻

回到开篇。B 先 Ready，A 仍在写，Router 的 Prefill 请求已经到达。P 知道 B 可用，但只有在 A 也通过校验、请求取得两张图的引用后，调度器才会放行。

**`Complete` 记录写入结果，`Ready` 由 P 确认可以消费，内存复用还要等最后一次访问结束。** E 从传输后端得知 Write 已终结后发送 `Complete`。P 确认写入成功、目标设备可读、身份和数据契约匹配后发布 Ready。任何一图失败、取消或过期，都要让正在等待的请求得到终态。[完成通知与调度准入](https://github.com/yangjingo/cann-deepinfer-recipe/blob/d6e417015dd86f0d57c0ec180b7b6132da73910c/docs/modules/epd-kv-transfer/REQ-EKV-21-embedding-transfer.md#344-complete--ready)

![E 提交异步 Write 后可回传元数据，P 在验证设备可读性和图片段契约后再运行 Prefill](figures/figure-02-embedding-sequence.svg)

*图 2｜沿着 Prefill 请求和 EC Ready 两条路径看。图示是请求先到的分支。Ready 先到时，P 保留接收记录，等对应的请求到达后再关联。*

| 双图请求走到哪一步 | P 如何处理 |
| --- | --- |
| B Ready，A 在途 | Scheduler 把双图请求留在 `WAITING_FOR_EC`，暂不为它分配 KV／State 或 Token 预算。可以继续检查后到的文本请求。 |
| A Ready，请求取得两个 Slice 的引用 | Scheduler 放行，Runner 按 A、B 的原始顺序融合输入并执行 Prefill。 |
| A 失败或这一尝试被取消 | Scheduler 结束等待并回报终态。P 对仍在途的写入按访问状态回收内存。 |

这一组行为要求 Engine 在没有可执行模型 Batch 时也能轮询 EC 事件。设计把 P Worker 的 Ready、Failed 或 Cancelled 回报交给调度线程处理，接入现有的 [`EngineCore.busy_loop()`](https://github.com/cann-framework/cann-deepinfer-recipe/blob/2910eb6b8a11a572a99ec359aa9fa332dfb77b86/DeepInfer/deepinfer/entrypoints/engine_core.py#L1460)。vLLM 修过只有 metadata 的请求在远端编码失败后误入本地回退的问题。SGLang 修过 E 的图片下载或编码失败后，P 可能得不到明确终态的问题。[vLLM #55290](https://github.com/vllm-project/vllm/pull/55290) · [SGLang #16670](https://github.com/sgl-project/sglang/pull/16670)

现在让客户端在 A 写到一半时取消。Router 可以停止后续派发，应用层可以返回终态。E 仍须持有 A 的源 Tensor，直到 Write 终结且源引用归零。P 要等待对应远端 Write 终结、最后一次设备访问结束，并且本地请求引用归零，才能归还 Slice。如果后端无法确认访问已结束，持有方隔离该缓冲区并保留必要的注册。匹配的迟到 `Complete` 可以帮助确认何时能回收；已取消的尝试保持终态。[取消与缓冲区回收](https://github.com/yangjingo/cann-deepinfer-recipe/blob/d6e417015dd86f0d57c0ec180b7b6132da73910c/docs/modules/epd-kv-transfer/REQ-EKV-21-embedding-transfer.md#37-取消超时与资源回收)

![E 在 Write 终结且源引用归零后释放；P 还必须等待最后一次设备访问结束](figures/figure-03-buffer-lifetime.svg)

*图 3｜E 关注最后一次远端写入是否结束，P 还要关注最后一次本地设备读取。Chunked Prefill 或重算仍需要图片段时，请求继续持有引用。*

## 5. EPD 值不值得，要看首 Token 路径和整机资源账

双图请求能完整输出只是第一步。若混合请求在 P 的排队时间缩短，同时视觉任务又在 E 堵起来，图文首 Token 仍可能更慢。由于元数据派发和后台写入可以重叠，需要用一次请求的 Trace 找出实际关键路径，避免把并行阶段重复计入开销。

**应同时做固定 P/D 的扩容试验和固定总卡数的部署对照。** 固定 P/D 并增配 E，回答拆出视觉容量能换来多少收益。固定总卡数并调整 E/P/D 分配，回答同一设备预算下哪种部署能承载更多满足延迟目标的请求。两种试验都保留纯文本与少图、多图混合流量。在相同权重、输入分布、缓存条件和并发口径下，报告图文与纯文本的 P95/P99 TTFT、每卡吞吐、EC 等待时间和 P 的可用 KV 容量。

vLLM 的 DeepSeek‑V4.1‑Flash 实验把所有 Encoder 卡都计入每卡吞吐。GB200 上的多页文档负载在高并发看到了 EPD 收益，在低并发则出现每卡吞吐下降。SGLang 的 H20 多图实验也使用了不同卡数的几组配置。两组结果说明对照需要交代负载、资源数和统计口径，DeepInfer 的阈值由目标机器上的测量决定。[vLLM PD／EPD 实验](https://vllm.ai/blog/2026-11-11-encoder-disaggregation-epd#deepseek-v41-flash-epd-in-practice) · [SGLang 多图实验](https://www.lmsys.org/blog/2026-01-12-epd/#benchmark)

验收可以依次回答三个问题。首先，在同一权重下捕获双图请求的 Span、融合结果和首步输出，定位模型语义差异。然后，在目标 Ascend / Mooncake 组合上故意卡住 A 的 Write，检查同批文本能继续、等待请求只回报一次终态、未确认访问结束的 Slice 未被复用。最后跑双基线压测，同时记录 E 的在途 Tensor 峰值、P 的 Arena 使用量与隔离字节数，解释吞吐或尾延迟的变化。[DeepInfer 首版测试设计](https://github.com/yangjingo/cann-deepinfer-recipe/blob/d6e417015dd86f0d57c0ec180b7b6132da73910c/docs/modules/epd-kv-transfer/REQ-EKV-21-embedding-transfer.md#6-测试用例)

## 哪些请求值得启动 E？

**YJ’s opinion**　算上 Encoder 卡和接收内存以后，只有当 EPD 能用同样的资源多承载一部分满足 TTFT 目标的流量，独立部署才值得成为默认选项。首版采用按请求编码和直写，可以先测出这条交接路径的成本。如果 P 已可复用的 KV 完整覆盖某张图的占位区间，下一步值得验证的是：能否在调用 E 前跳过这张图，以及预检查本身会给冷请求增加多少延迟。[vLLM 按 Prefill 需求触发编码的 RFC #55639](https://github.com/vllm-project/vllm/issues/55639)

上游升级另有四项 E→P 验证：E 的预处理与 warmup、P 消费完整图片段与 Chunk/CP 行映射、异步 Prefill 的事件回报与回收，以及 EC Arena 注册和写入可见性。首版的设计和验收基线仍是 Recipe `main@2910eb6`。[DeepInfer 上游升级 #325](https://github.com/cann-framework/cann-deepinfer-recipe/issues/325)

## 参考资料

- [DeepInfer 的 PD 编排与 KV 交接](https://github.com/cann-framework/cann-deepinfer-recipe/blob/2910eb6b8a11a572a99ec359aa9fa332dfb77b86/docs/modules/epd-kv-transfer/REQ-EKV-16-pd-orchestration.md) 给出本文的请求基线。
- [DeepInfer REQ-EKV-17](https://github.com/yangjingo/cann-deepinfer-recipe/blob/708460d7c3ab6eddb9528593b5d1a134eb61803b/docs/modules/epd-kv-transfer/REQ-EKV-17-epd-disaggregation.md) 和 [REQ-EKV-21](https://github.com/yangjingo/cann-deepinfer-recipe/blob/d6e417015dd86f0d57c0ec180b7b6132da73910c/docs/modules/epd-kv-transfer/REQ-EKV-21-embedding-transfer.md) 分别给出实例边界和 E→P 交接方案。
- [vLLM 的 EPD 架构与 DeepSeek‑V4.1‑Flash 实验](https://vllm.ai/blog/2026-11-11-encoder-disaggregation-epd) 给出 metadata-only、EC 数据路径与每卡性能的对照。
- [SGLang 的 EPD 架构与多图实验](https://www.lmsys.org/blog/2026-01-12-epd/) 给出 Encoder 横向扩容和多图负载的对照。其 [EPD 改进 RFC #24945](https://github.com/sgl-project/sglang/issues/24945) 记录了 Encoder 批处理、数据并行和指标等后续工作，具体状态以对应 PR 为准。
