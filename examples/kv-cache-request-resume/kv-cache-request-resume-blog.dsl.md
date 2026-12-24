# Metadata
Category: inference
Date/Author: 2026/12/01 · Why.J
Page title: 前缀 KV 命中后，推理引擎何时可以安全续算？
Source: [正文稿](./kv-cache-request-resume-blog.md)

# TITLE
前缀 KV 命中后，推理引擎何时可以安全续算？

## LEAD
第一次请求的 100 个 prompt token 已算完。第二次请求带着同样的 prompt 回来，缓存命中了其中 96 个。调度器仍然给本次 Prefill 排了 36 个 token。多排的 32 个 token 去了哪里？

**前缀命中给出了可复用的全局 KV 范围。调度器还要确认滑窗状态如何获得，才能决定下一次 forward 从哪里开始。** 本文沿 [vLLM 的 bounded replay 单测](https://github.com/vllm-project/vllm/blob/80e0cd68f812bfef5e6e7cffef3350daa01ff222/tests/v1/core/test_prefix_replay.py#L116-L156)追踪这两次请求。文中数字来自固定版本的测试配置和源码推导，设备端输出一致性与时延仍待实测。

## SECTIONS

### Section 1: 全局 KV 命中 96 个 token，窗口层仍要补状态
Type: text
Body: 单测构造两个相同的 100-token prompt，设块大小为 16，窗口长度为 32。它把测试缓存分成两组，一组是可做前缀缓存的 full-attention KV，另一组是启用 bounded replay 的滑动窗口注意力（SWA）。此处的组和尺寸只用于放大现象，具体模型的缓存结构要以其配置为准。

**第一轮留下六个可复用的完整全局块，第二轮的窗口组需要重新建立自己的 KV。** [测试的缓存规格](https://github.com/vllm-project/vllm/blob/80e0cd68f812bfef5e6e7cffef3350daa01ff222/tests/v1/core/test_prefix_replay.py#L26-L83)显式启用了 `SlidingWindowMLASpec(bounded_replay=True)`。[该规格](https://github.com/vllm-project/vllm/blob/80e0cd68f812bfef5e6e7cffef3350daa01ff222/vllm/v1/kv_cache_interface.py#L1005-L1034)关闭了这一组的前缀缓存，并把窗口大小交给调度器作为重放长度。全局组的完整块覆盖 `[0, 96)`，位置 `[96, 100)` 位于不足一整块的尾部。

这个设置与常规可命中的窗缓存要分别读。常规窗口组可以核对候选续算点的连续尾块，[混合缓存协调器](https://github.com/vllm-project/vllm/blob/80e0cd68f812bfef5e6e7cffef3350daa01ff222/vllm/v1/core/kv_cache_coordinator.py#L806-L931)再协调各组的命中长度。本文的窗口组通过重放填窗口，因此全局组命中的 96 个 token 仍可被采用，实际起算点随后由调度器决定。

### Section 2: 调度器从位置 64 开始重放，保留全局组的 96 个 token
Type: text
Body: 如果第二轮直接从位置 96 起算，窗口组在这次请求中的本地块还没填好。重复计算整段 prompt 当然可以建立状态。这个实现从命中区间的最后一个窗口开始做有限长度的重放。

**调度器把计算起点回退到位置 64，把 `[64, 96)` 交给窗口组恢复，同时保留已经命中的全局块。** [`_mark_prefix_replay()` 的实现](https://github.com/vllm-project/vllm/blob/80e0cd68f812bfef5e6e7cffef3350daa01ff222/vllm/v1/core/sched/scheduler.py#L3634-L3652)用命中长度减去重放长度，并记录 `request.replay_start`。[新请求调度分支](https://github.com/vllm-project/vllm/blob/80e0cd68f812bfef5e6e7cffef3350daa01ff222/vllm/v1/core/sched/scheduler.py#L1348-L1364)把回退后的 `num_computed_tokens` 用于计算本轮要排的 token 数。按本例的零基位置，第一次 forward 从 64 开始。96 是新尾段的起点，100 是整个 prompt 的结束位置。

| 量 | 本例 | 含义 |
| --- | --- | --- |
| 全局 KV 命中 | 96 个 | 全局组可复用的六个完整块 |
| 实际起算位置 | 64 | 第二轮 Prefill 第一个进入 forward 的位置 |
| 窗口重放 | 32 个 | 用 `[64, 96)` 重建窗口 KV |
| 尾段计算 | 4 个 | 计算 `[96, 100)` 的新 KV 和 Prefill 输出 |

### Section 3: Bounded replay sequence
Type: figure
Image: ./figures/figure-01-bounded-replay.svg
Caption: Figure 1: A 96-token cache hit moves the forward start to position 64.
Description: 第 2 次请求复用 96 个 token 的全局 KV。调度器从位置 64 开始重放 32 个窗口 token，再计算 4 个尾部 token。
Source: https://github.com/vllm-project/vllm/blob/80e0cd68f812bfef5e6e7cffef3350daa01ff222/tests/v1/core/test_prefix_replay.py#L116-L156

### Section 4: 已缓存的全局块与重放范围
Type: text
Body: [本地命中测试](https://github.com/vllm-project/vllm/blob/80e0cd68f812bfef5e6e7cffef3350daa01ff222/tests/v1/core/test_prefix_replay.py#L137-L156)明确比较了两轮全局组的块对象及引用计数。第二轮仍引用第一轮的六个全局块，窗口有效范围则领到新块。到算子一侧，[`sparse_swa` 的索引构造](https://github.com/vllm-project/vllm/blob/80e0cd68f812bfef5e6e7cffef3350daa01ff222/vllm/v1/attention/backends/mla/sparse_swa.py#L369-L389)用 `replay_start` 限制本地窗口历史的可读范围。调度器给出起点，算子才知道重放时可以读哪些位置。

另一个容易混淆的边界是首个生成 token。[缓存管理器](https://github.com/vllm-project/vllm/blob/80e0cd68f812bfef5e6e7cffef3350daa01ff222/vllm/v1/core/kv_cache_manager.py#L313-L326)在完整 prompt 命中时仍给取 logits 留出计算，块粒度有时会让需要补算的范围大于一个 token。本例的 100 个 token 本身就留下了四个尾部 token。

### Section 5: 远端加载完成后，调度器还要核对窗口组
Type: text
Body: 换成远端 Connector 时，第二个请求可能先排一轮加载。Connector 可以报告预计命中范围，此时调度器需要等待异步加载完成，再判断已有状态能把 forward 推到哪里。

**在这个 bounded replay 路径里，远端回读携带了哪些缓存组，决定回读之后还要不要重放窗口。** [调度器的等待分支](https://github.com/vllm-project/vllm/blob/80e0cd68f812bfef5e6e7cffef3350daa01ff222/vllm/v1/core/sched/scheduler.py#L3654-L3722)要求 `finished_recving` 到达后才重新处理等待中的请求。它还通过 [Connector 的缓存组回报](https://github.com/vllm-project/vllm/blob/80e0cd68f812bfef5e6e7cffef3350daa01ff222/vllm/v1/core/sched/scheduler.py#L3624-L3632)检查所有需要重放的窗口组是否已经随本次加载恢复。

- [只加载可共享前缀的测试](https://github.com/vllm-project/vllm/blob/80e0cd68f812bfef5e6e7cffef3350daa01ff222/tests/v1/core/test_prefix_replay.py#L196-L221)报告 64 个 token 命中。完成回报到达前，测试断言该请求没有被排入计算。回报到达后，窗口仍缺 32 个 token，第一次 forward 从位置 32 开始。
- [加载同时携带窗口组的测试](https://github.com/vllm-project/vllm/blob/80e0cd68f812bfef5e6e7cffef3350daa01ff222/tests/v1/core/test_prefix_replay.py#L248-L274)用 mock 模拟 P/D 交接，把两个缓存组都报为已加载。对于该测试中对齐前为 63 的命中，调度器从位置 63 开始，无须窗口重放。对照[缺窗口的 63-token 用例](https://github.com/vllm-project/vllm/blob/80e0cd68f812bfef5e6e7cffef3350daa01ff222/tests/v1/core/test_prefix_replay.py#L224-L245)，后者先把命中取整到 48，再从位置 16 重放。

这里用 mock 说明同一调度接口的分支。真实部署要用所选 Connector 的返回值和数据布局证明窗口组确实随请求交接。

### Section 6: 调度器把恢复失败、请求取消和物理块回收分开处理
Type: text
Body: 等不到有效窗口时，测试可以让调度器走重放。如果请求在传输中被取消，问题换成了另一个：请求已经结束，远端操作是否还可能访问目标块？

**恢复失败时，调度器要修正可用的续算位置。取消时，调度器还要保住在途加载需要的物理块，直至收到对应的完成回报。** [失败加载处理](https://github.com/vllm-project/vllm/blob/80e0cd68f812bfef5e6e7cffef3350daa01ff222/vllm/v1/core/sched/scheduler.py#L3662-L3704)展示了允许重算时的处理。调度器保留已确认有效的前缀，再从修正后的位置继续。[取消分支](https://github.com/vllm-project/vllm/blob/80e0cd68f812bfef5e6e7cffef3350daa01ff222/vllm/v1/core/sched/scheduler.py#L3184-L3202)会推迟回收已经开始加载且尚未完成的目标块。[完成回报处理](https://github.com/vllm-project/vllm/blob/80e0cd68f812bfef5e6e7cffef3350daa01ff222/vllm/v1/core/sched/scheduler.py#L3744-L3770)检查请求状态，等待中的请求进入后续调度，已经结束的请求走释放路径。

验收时可以沿同一个请求 ID 记录四项数据：命中长度、加载完成及缓存组、第一次 forward 的位置、目标块释放事件。正常路径对照表中的 96、64 和 36。失败路径核对调度器是否退回仍有效的位置。取消路径核对在途操作结束与目标块再次分配的先后。如果部署同时报告前缀命中率和首 token 延迟，还要把重放单独计入 Prefill 开销。[分块重放测试](https://github.com/vllm-project/vllm/blob/80e0cd68f812bfef5e6e7cffef3350daa01ff222/tests/v1/core/test_prefix_replay.py#L159-L193)给出了一个直接例子：调度器把 36 个 token 排成 16、16 和 4 三段。

### Section 7: 证据范围
Type: text
Body: 本文固定读取 [vLLM 源码快照](https://github.com/vllm-project/vllm/tree/80e0cd68f812bfef5e6e7cffef3350daa01ff222)，并使用同一版本的调度测试说明数字与分支。要验证真实模型，需在目标设备上固定 prompt、采样条件和 Connector，对比冷启动 Prefill 与缓存命中路径的输出，再查看读回、重放和额外 Prefill 的各自耗时。

## PULSE

先查可复用的 KV，再查窗口状态如何恢复。调度器按实际可执行的起点安排 forward。
