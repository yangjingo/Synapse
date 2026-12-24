# 当 Agent 成为系统工程师，推理引擎如何降低架构演进成本？

2026-12-07 · YJ Tech Blog · AI Infra

TL;DR：vLLM 通过社区接口与外部插件扩展架构，DeepInfer 通过模型、硬件及 Vendor 算子协同优化，RSInfer 则将兼容代码变更的激活与恢复纳入运行时。Nano-XPU 拟将 Agent 友好、易用性和 10K LoC 作为硬约束，以 EPD、AFD 和新硬件后端检验演进成本。本文区分公开实现、作者实验和设计推演，不将后两者当作已经交付的功能。

## vLLM 将新架构变成社区可复用的扩展能力

假设一个多模态服务同时收到长文本和多图请求。视觉编码的计算量随图片变化，而语言模型的 Prefill 和 Decode 具有独立的资源需求。开发者需要把 Encoder 拆出，却不能破坏已有模型的请求语义。

**vLLM 通过稳定扩展接口、社区集成与回归测试，将新架构逐步转化为通用服务能力。** [vLLM V1](https://vllm.ai/blog/2025-01-27-v1-alpha-release) 已将 EngineCore、调度与 Worker 的职责拆开。[2025 年 EPD 设计](https://vllm-project.github.io/2025/12/15/vllm-epd.html)进一步引入独立 Encoder 与 EC Connector，使 E 侧产生的 embedding 能交给 P 侧消费，P/D 之间继续使用 KV 交接。开发者还需要处理多模态占位位置、缓存命中、取消与资源释放；这些功能不能由简单增加一个进程替代。

AFD 的粒度不同。Attention Worker 每层将 hidden states 交给 FFN Worker，再等待结果推进下一层。[vLLM AFD Plugin](https://github.com/vllm-project/afd-plugin)采用独立扩展包，复用主框架的调度和服务能力，增加 A/F 执行、模型适配和连接器。它说明成熟引擎同样可以低侵入地扩展架构。插件版本兼容、模型支持和 Graph 边界仍需逐项验收；不能把插件存在等同于任意模型或设备组合可用。

从 Agent 的角度，稳定扩展接口减少源码修改范围，但大型框架的兼容矩阵仍要求 Agent 理解接口之外的约束。社区 PR 与 CI 提供了优秀的证据基础，却不天然提供任意代码的运行时事务更新。

![Figure 1: EPD and AFD use different execution boundaries.](figures/fig1.svg)

**Figure 1: EPD and AFD use different execution boundaries.** EPD 的 Feature/KV 为阶段交接；AFD 的 Activation 与 FFN 输出在每层双向交换。

## DeepInfer 通过模型、硬件与 Vendor 算子的共同演进获得性能

当相同需求落到 DeepSeek 模型时，开发者还要考虑压缩 KV、局部窗口状态、专家权重和通信拓扑。简单复用通用执行路径未必能够达到目标性能。

**DeepInfer 将模型执行、C++ 调度和硬件专项算子共同优化，并通过 Vendor 构建复用独立算子库。** [DeepInfer 官方仓库](https://github.com/deepseek-ai/DeepInfer)描述了 VE/Prefill/Decode 解耦的方向，但公开代码与内部生产部署的范围不同。不能把生产架构描述视为完整公开 EPD 服务的证据。DP+EP 同样不等于 AFD；本文未核实独立 A/F 服务的完整公开实现。

对于假设的 AFD 开发，开发者需要重新划分 Attention 与 Expert 的计算边界，检查融合算子是否跨越分界，并调整通信组、Graph Capture 和 microbatch。DeepEP、DeepGEMM 等库可以提供实现基础，但不能替代执行依赖与故障处理协议。该路径是基于源码的推演，不是已完成的开发历史。

DeepInfer 的 [Platform 实现](https://github.com/deepseek-ai/DeepInfer/blob/main/deepinfer/platform.py)在主仓中提供 GPU/NPU 设备差异，[Vendor 构建脚本](https://github.com/deepseek-ai/DeepInfer/blob/main/scripts/build_vendor.sh)根据 DEEPINFER_ACCELERATOR 选择 DeepSelect、FlashMLA、DeepEP/DeepEP-Ascend 与 DeepGEMM/DeepGEMM-Ascend，构建并安装对应 wheel。TileLang 的设备实现也可以独立选择。这个模式有利于保留紧密的模型与硬件协同，但新增硬件通常仍需修改主仓的平台或运行时。

![Figure 2: Hardware integration boundaries.](figures/fig2.svg)

**Figure 2: Hardware integration boundaries.** vLLM-Ascend 使用外部平台插件；DeepInfer 将 Platform 保留在主仓并通过专项构建引入 Vendor 库。

## 外部硬件插件降低主仓侵入，却仍需要治理接口兼容性

如果团队已经完成 CUDA EPD，接下来希望让 Ascend 执行同一架构，就会遇到设备运行时、Graph、Attention、通信和内存布局差异。

**vLLM-Ascend 将硬件实现移出核心仓库，而 DeepInfer 通过平台选择与专项构建统一模型运行时；两者都没有自动消除跨版本和跨设备验证成本。** [vLLM Hardware Plugin 的设计文章](https://vllm-project.github.io/2025/05/12/hardware-plugin.html)描述了外部硬件适配的动机。[vLLM-Ascend 的 AGENTS.md](https://github.com/vllm-project/vllm-ascend/blob/main/AGENTS.md)明确规定优先使用上游接口、继承和组合，必要时使用 Patch，并要求说明移除计划。插件可以独立维护 NPU Platform、Worker、Graph、CustomOp 和传输实现，但当上游接口变化时，适配方仍需验证兼容性。

DeepInfer 的方式则让平台与模型运行时在同一仓库共同演进，独立的高性能库通过 Vendor 构建引入。这样减少了跨仓运行时接口治理，却可能让硬件条件判断进入通用算子调用层。对于希望长期控制核心规模的项目，硬件专项策略与通用正确性规则应具有不同的所有者。

两种方式都不意味着 NVIDIA 与 Ascend 已经可以在同一请求中任意混用。跨设备 PD 还必须验证模型身份、KV 格式、传输可见性和数值容差；AFD 则要额外验证每层的双向通信、批次关联以及超时后的资源回收。

## RSInfer 将一次性能实验的变更过程纳入运行时

在架构基线已经可以运行之后，Agent 可能连续尝试几十次 Encoder batching、FFN microbatch 或 Kernel 替换。此时每次重新加载权重、建立通信组和捕获 Graph 的成本会不断累积。

**RSInfer 通过 Logic/State Unit、依赖分析和变更事务，降低兼容变更的激活成本，并把候选改进与系统身份绑定。** [RSInfer](https://github.com/open-agent-infra/RSInfer)的 Microkernel 管理 Unit 生命周期，core.deps 推导重载、排空、重建和重启范围。[变更协议](https://github.com/open-agent-infra/RSInfer/blob/master/doc/specs/change.md)要求协调者在安全边界暂停参与者、执行变更并确认提交，再恢复服务；提交前失败可以撤回，提交后的异常需要恢复。Graph 对地址与实现的绑定意味着代码替换并不自动安全。

实际开发记录提供了重要反例。[DS1017 单 rank 记录](https://github.com/open-agent-infra/RSInfer/blob/master/doc/rsi/2026-11-14-ds1017-on-a-live-engine.md)说明，新模型先用进程内测试栈开发，模型能运行之后才进入热更新。[多 rank 记录](https://github.com/open-agent-infra/RSInfer/blob/master/doc/rsi/2026-11-15-ds1017-several-gpus.md)显示，开发者为调度域、通信和 EPLB 增加组件，并因通信成员互相等待而修改 core.change 的进程启动方式。大部分多卡开发依然采用测试夹具与冷启动。RSI 并未消除首次架构开发的成本。

[HiCache 实验](https://github.com/open-agent-infra/RSInfer/blob/master/doc/rsi/2026-11-27-hicache-on-a-live-engine.md)进一步表明，Agent 在 CPU 完成功能后，在 GPU 上两轮修改逻辑单元，未重启引擎；逻辑单元 generation 从 1 到 3，host cache、allocator 和 weights 保持 generation 1。但每次提交清空 L1，再从 L2 恢复。状态保留具有明确边界。

RSInfer README 报告了 DeepSeek-V4.1、4×SM100、六小时会话中的 95 次在线更新、零重启、5.18 秒中位代码重载耗时。该数字来自作者实验，不能外推为 EPD/AFD 的实测收益，也不包括全部开发与独立验收成本。

![Figure 3: Cold development and repeated optimization.](figures/fig3.svg)

**Figure 3: Cold development and repeated optimization.** RSInfer 的首次架构开发仍需独立验证；兼容的后续变更通过依赖分析和 Apply 进入实验，独立冷启动验收后才提升基线。

## Nano-XPU 将架构和硬件作为两个独立的演进轴

如果 Nano-XPU 同时支持 EPD、AFD 与多个硬件平台，最危险的结果是为每种组合复制一套 Engine，最终失去轻量性。

**我建议 Nano-XPU 将 Agent 友好、持续迭代、易用性以及不超过 10,000 行第一方核心代码作为首要约束，把异构与阶段解耦作为验证场景。** [现有 Roadmap](https://github.com/yangjingo/nano-xpu/blob/69b7f92b3e5bc37042add731ee172883c5c8e204/docs/roadmap.md)以异构和阶段解耦为中心，现有 StageEngine、KVConnector、KVDescriptor、LeaseTable、部署 Planner 提供了良好起点；真实设备 PD 和新的架构能力仍需验收。

架构扩展点定义执行关系：EPD 新增 Encoder 与独立 Feature 契约，复用 P→D KV 交接；AFD 在模型层拆出 FFN Executor，独立定义 Activation、layer/step/microbatch 标识及通信生命周期。Vendor 扩展点提供 Platform、Operator、Communication、Graph 和专项 Strategy。两类契约应保持分离，但可复用 transport handle、fence 与结构化诊断。第一方适配胶水仍计入 10K，不允许通过移动目录规避预算。

我会保留统一 CLI 和配置驱动部署，提供 doctor、inspect、plan、verify、bench 等逐步落地的机器可读入口。Agent 优化工具与推理热路径分离，初期通过独立进程、Git Worktree、固定基线及 CI 验证。只有重启成本成为实测瓶颈，才增加局部热更新与依赖失效规则，不立即复制 RSInfer 的完整微内核。

![Figure 4: Nano-XPU evolution boundaries.](figures/fig4.svg)

**Figure 4: Nano-XPU evolution boundaries.** 目标设计：Core 控制第一方生产代码规模，架构和 Vendor 通过不同扩展点演进；Agent 位于热路径之外。

## EPD 和 AFD 可以成为 Agent 工程效率的可证伪实验

新架构的功能正确性只是第一道门槛。如果 Agent 能快速实现功能，却留下更多难以理解的代码，项目仍然没有完成自己的首要目标。

**Nano-XPU 应固定任务、Agent、硬件与独立验收规则，分别测量首次架构开发和后续优化的成本。** EPD 实验先建立多模态合部基线，再验证 E→P Feature 与 P→D KV 的交接、取消、过期和故障回收。AFD 实验先建立 LocalFFN 与 RemoteFFN 的逐层数值对照，再验证独立权重加载、重复 activation 交换和微批流水线。新增 Ascend 后端时先验证同平台，再进行跨平台的数据协议测试。

记录理解成本（Agent tokens）、变更文件与代码行数、反馈时间、GPU hours、首次通过率、失败恢复成本和独立验收后的性能收益。保持 TTFT、TPOT、goodput 与数值容差作为不可绕过的约束。CPU 测试不能证明设备正确性，独立验收规则也不能由优化 Agent 随意改写。

外循环负责新架构的设计、实现和冷启动验收；内循环负责已经可运行的基线上的 profile、mutation、evaluation 与 promotion。若接口扩展已经足够简单，在线热更新就无需抢占其他工作。若实测重启成为主瓶颈，再为兼容变更增加受限的热更新。Nano-XPU 的研究命题最终由同口径实验回答，而非由框架架构图宣判。

![Figure 5: Two evolution loops.](figures/fig5.svg)

**Figure 5: Two evolution loops.** 外循环建立可运行架构；内循环以独立验收通过的候选更新基线。

## 两种架构的验证需要不同的数据契约

EPD 的 Feature 在语言模型计算前交接。AFD 的 Activation 则在每一层反复往返。**Nano-XPU 应独立定义 Feature、KV 和 Activation 的数据语义，同时复用安全传输句柄、计算可见性与 fence 机制。** 以下两张图是 RFC-0003 的设计示意，而非已交付功能。

![Figure 6: Proposed EPD topology.](figures/fig6.svg)

**Figure 6: Proposed EPD topology.** 目标设计：Router 负责控制路由；E→P 与 P→D 使用不同的数据契约。虚线 ACK 表示完成通知，实际传输与释放以 fence/可见性契约为准。

![Figure 7: Proposed AFD layer exchange.](figures/fig7.svg)

**Figure 7: Proposed AFD layer exchange.** 目标设计：A 侧持有 KV、LayerNorm 和 residual；F 侧返回 FFN 输出。每层完成后 A 才推进，首版拟采用同步 Dense。

## 参考资料

- [2025-01-27-v1-alpha-release](https://vllm.ai/blog/2025-01-27-v1-alpha-release)
- [vllm-epd.html](https://vllm-project.github.io/2025/12/15/vllm-epd.html)
- [afd-plugin](https://github.com/vllm-project/afd-plugin)
- [hardware-plugin.html](https://vllm-project.github.io/2025/05/12/hardware-plugin.html)
- [AGENTS.md](https://github.com/vllm-project/vllm-ascend/blob/main/AGENTS.md)
- [platform.py](https://github.com/deepseek-ai/DeepInfer/blob/main/deepinfer/platform.py)
- [build_vendor.sh](https://github.com/deepseek-ai/DeepInfer/blob/main/scripts/build_vendor.sh)
- [DeepInfer](https://github.com/deepseek-ai/DeepInfer)
- [RSInfer](https://github.com/open-agent-infra/RSInfer)
- [2026-11-15-ds1017-several-gpus.md](https://github.com/open-agent-infra/RSInfer/blob/master/doc/rsi/2026-11-15-ds1017-several-gpus.md)
- [2026-11-27-hicache-on-a-live-engine.md](https://github.com/open-agent-infra/RSInfer/blob/master/doc/rsi/2026-11-27-hicache-on-a-live-engine.md)
- [2026-11-14-ds1017-on-a-live-engine.md](https://github.com/open-agent-infra/RSInfer/blob/master/doc/rsi/2026-11-14-ds1017-on-a-live-engine.md)
- [change.md](https://github.com/open-agent-infra/RSInfer/blob/master/doc/specs/change.md)
- [roadmap.md](https://github.com/yangjingo/nano-xpu/blob/69b7f92b3e5bc37042add731ee172883c5c8e204/docs/roadmap.md)
