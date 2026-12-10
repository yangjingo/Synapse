# Metadata
Category: DeepSeek-V4 推理 · 昇腾低时延
Date/Author: 2026/12/10 · yangjing
Page title: 单用户输出吞吐 605 token/s：DeepSeek V4.1 Flash 在昇腾 950DT 八卡上的低时延工程实践

# TITLE
单用户输出吞吐 605 token/s：DeepSeek V4.1 Flash 在昇腾 950DT 八卡上的低时延工程实践

## LEAD
八张昇腾 950DT 在 Batch Size = 1、百万 token 上下文下报告 P90 TPOT 1.65 ms/token。这个结果由六类优化共同支撑，但 605 token/s 是按 P90 TPOT 折算的速度代理，不能与另一组 623.5 token/s 纯文本测试混为一谈。

## SECTIONS

### Section 1: 605 token/s 是 P90 TPOT 的倒数，5.79 ms 来自理论步长
Type: text
Body: 原文报告 P90 TPOT 1.65 ms/token，按 P90 取倒数折算约 605 token/s；固定 dspark=5、接受率 50.2%，理论步长为 3.51，1.65 ms × 3.51 ≈ 5.79 ms。623.5 token/s 来自另一组 11 秒纯文本长文测试。前两项存在数学派生关系，第三项不能用来验证 AgentX P90 结果。按 P90 延迟取倒数得到的是速度代理，不是独立测得的 P90 吞吐。

### Section 1a: P90 TPOT、理论步长与独立测试的关系
Type: figure
Image: ./figures/figure-01-metric-boundary.svg
Caption: Figure 1: The reported speed is derived from P90 TPOT
Prompt: Warm Minimal 16:9 metric relationship diagram. Show AgentX 8x Ascend 950DT BS1 million-token context, P90 TPOT 1.65 ms/token, reciprocal-derived approximately 605 token/s, fixed dspark=5 acceptance 50.2% theoretical step 3.51, derived decode step 5.79 ms. Put separate pure-text run 11.0 s and 623.5 token/s in a dashed bottom panel.

### Section 2: 单用户解码把优化目标压缩到一条串行关键路径
Type: text
Body: Agent 工具调用通常要等当前轮生成完整参数后才能发起。Batch Size=1 时没有其他请求填补等待窗口，跨卡同步、短 Kernel 启动、采样和 Host 调度都会进入 token 间隔。5.79 ms 描述一次解码轮次，不是包含工具执行和网络等待的完整 Agent 回合时延。

### Section 3: 八卡分工用 TP 摊开专家热点，再用配对计算隐藏 Indexer 等待
Type: text
Body: 原文在 MoE 层采用 TP，把每个激活专家的矩阵计算切分到八张卡，避免 EP 路由集中时的单卡热点。Indexer 更新层将八卡组成四组配对，一侧计算 Indexer 并执行本地注意力头，另一侧并行准备 QKV；索引完成后再通过 Send/Recv 交给配对卡执行稀疏注意力。该配置是单用户低时延特例，不能推导为 DeepInfer 的默认并行策略。

### Section 3a: MoE 的 TP 切分与 Indexer 配对分工
Type: figure
Image: ./figures/figure-02-eight-card-parallelism.svg
Caption: Figure 2: TP distributes expert work while paired ranks overlap Indexer and QKV preparation
Prompt: Warm Minimal 16:9 architecture diagram. Eight equal Rank boxes for MoE TP. Below, four pairs: Rank A runs Indexer plus local attention heads, Rank B prepares QKV concurrently; A sends index to B, then B runs sparse attention. Do not invent exact rank mapping or timing.

### Section 4: MegaKernel 把 Cube 与 Vector 的并行窗口留在同一次设备执行中
Type: text
Body: 多 Stream 适合较长且独立的算子。Kernel 缩短到微秒级后，整算子调度会放大启动与跨流同步空泡。原文把路由分数计算和输入量化、共享专家投影和 TopK 筛选分阶段放进同一个 MegaKernel。公开 DeepInfer 代码存在 mega_moe、Mega Gate 和 Mega-MHC，但不能据名称认定它们与原文完整 Cube/Vector MegaKernel 一一对应。

### Section 4a: Cube 与 Vector 在 MegaKernel 内部并行
Type: figure
Image: ./figures/figure-03-megakernel.svg
Caption: Figure 3: Fine-grained Cube and Vector work stays inside one kernel
Prompt: Warm Minimal comparison: coarse multi-stream path versus one MegaKernel. Stage one runs Cube router score alongside Vector input quant; stage two runs Cube shared expert projection alongside Vector TopK routing.

### Section 5: 核内通信缩短跨卡归约路径，也把缓冲区回收变成同步协议
Type: text
Body: 每个 Rank 将本地输出写入对端可访问的对称内存并发布 ready；Vector 核并行拉取分片并按固定顺序求和。所有读取结束后才发布 read_done，生产者才能复用 buffer。ready 表示数据可读，read_done 表示所有消费者已完成读取，两者承担不同的生命周期语义。

### Section 5a: 对称内存归约与缓冲区生命周期
Type: figure
Image: ./figures/figure-04-in-kernel-communication.svg
Caption: Figure 4: The read-completion signal protects the lifetime of symmetric buffers
Prompt: Warm Minimal data-flow diagram. Producer ranks write partials to symmetric memory and publish ready. Vector cores pull shards and reduce in fixed order. A separate read_done acknowledgement returns only after all readers finish; the producer may then reuse the buffer.

### Section 6: 图回放减少 Host 逐个下发后，Device 侧启动空泡仍要继续压缩
Type: text
Body: 图回放减少主机逐个下发的开销，但图内短 Kernel 仍有设备侧启动成本。直接依赖的相邻算子融合为一个 Kernel 并复用片上缓存；仍需写回的连续阶段则保留原有读写顺序，在一次设备启动中串接。DeepInfer 公开 TargetSamplingCudaGraphRunner 捕获 norm/matmul、host bitmask 和 verification，但不能直接证明文章中所有 Ascend Kernel 的合并路径。

### Section 6a: 直接依赖融合与连续阶段串接
Type: figure
Image: ./figures/figure-05-graph-replay.svg
Caption: Figure 5: Fusion and graph sequencing remove different launch costs
Prompt: Warm Minimal comparison. Direct dependencies are fused and reuse on-chip data; writeback-required kernels remain separate but are sequenced in one device launch/replay chain.

### Section 7: NOTALLOC_KEEP 让低复用权重绕过 L2 缓存行分配
Type: text
Body: 原文将低复用 FP4 路由专家权重和 FP8 注意力投影权重设为 NOTALLOC_KEEP，跳过 L2 Cache Line 分配，直接进入 Vector UB 或 Cube L1。Ascend C 文档定义该模式为不启用 L2 分配，同时保持已有 Cache Line 状态。公开 DeepInfer 调用点在 KV Cache 和融合输入变换中使用该策略，尚未公开验证原文的专家权重专用路径。

### Section 7a: 低复用权重绕过 L2 分配
Type: figure
Image: ./figures/figure-06-l2-cache-bypass.svg
Caption: Figure 6: NOTALLOC_KEEP preserves hot L2 lines while bypassing low-reuse inputs
Prompt: Warm Minimal memory-path diagram. Low-reuse FP4 and FP8 weights bypass L2 allocation with NOTALLOC_KEEP and flow to Vector UB or Cube L1; existing hot L2 lines remain.

### Section 8: 异步调度要在设备完成当前轮前把下一轮准备好
Type: text
Body: DeepInfer 公开问答描述 CPU 在 GPU 执行 forward(N) 与 sample(N) 时，并行处理 post-process(N−1)、launch_sample(N)、schedule(N+1) 和 launch_forward(N+1)。公开代码还提供按物理设备划分 CPU 核的 worker affinity 与 NUMA 分区能力。文章所述具体线程绑核收益仍需要 trace 证明。

### Section 8a: Host 与 Device 的异步调度重叠
Type: figure
Image: ./figures/figure-07-host-device-scheduling.svg
Caption: Figure 7: CPU work for the next step overlaps the current device execution
Prompt: Warm Minimal two-lane timeline. CPU handles post-process N-1, launch_sample N, schedule N+1 and enqueue forward N+1 while device executes forward and sample for N. Include per-device CPU affinity as a separate note.

### Section 9: 八卡 TP 单用户配置与 DeepInfer 的 Wide-EP 服务配置处于不同工作点
Type: text
Body: 原文的八卡 BS1 与此前 64 卡 BS8、330 token/s 方案具有不同设备规模、并发量和投机解码参数，不能计算直接加速比。DeepInfer 公开问答描述的生产配置主要使用 Prefill EP/DP 2 至 8、Decode EP/DP 64 至 128，并说明当模型能装入显存且 SLA 满足时不使用 TP。两种配置优化的是不同负载。

### Section 10: 复现时要补齐负载、分位数、接受率和逐项消融证据
Type: text
Body: 公开文章未给出 AgentX 版本、请求样本、精确输入输出长度、P90 聚合方式、预热轮数和重复次数。复现需要固定硬件拓扑、CANN/驱动/固件、模型版本和上下文长度，记录逐位置接受率与实际 accepted length，并对 TP、MegaKernel、核内通信、图回放、L2 策略和 Host 调度逐项消融。

### Section 11: 低时延优化的收益来自缩短关键路径，而不是堆叠单点技巧
Type: text
Body: 这套实践把并行切分、Cube/Vector 调度、跨卡归约、设备启动、缓存策略和 Host 调度放在同一条解码关键路径上。605 token/s 是值得关注的工程结果，可迁移的经验是沿 trace 找到等待，再通过重叠、融合或旁路减少等待，并用同口径消融证明收益。

### Section 12: 参考资料
Type: text
Body: 原始 CANN 工程文章；DeepInfer README 与 2026-11-28 Ascend 950DT 更新；DeepInfer inference deployment Q&A；DeepInfer MoE runtime；TargetSamplingCudaGraphRunner；Ascend C L2 Cache Mode；TileLang Ascend copy API；DeepInfer CPU affinity 与 NUMA 分区实现。
