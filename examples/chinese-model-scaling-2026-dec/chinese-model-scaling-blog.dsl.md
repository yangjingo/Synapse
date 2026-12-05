# Metadata
Category: Model Scaling
Date/Author: 2026/12/05 · yangjing
Page title: 国产大模型的又一次集体进化
Status: Draft · evidence review required

# TITLE
国产大模型的又一次集体进化：GLM-5.4、Step 5、MiniMax M4 与呼之欲出的 DeepSeek V4.1 Pro

## LEAD
2026 年末，国产模型的新一轮迭代让我们重新审视 Scaling 的含义。对于部署长程 Coding Agent 的工程师而言，模型参数、单次前向计算、生成长度以及强化学习的研发效率都会影响最终交付成本。本文以四款模型为线索，讨论这些变量如何改变模型团队的技术选择。

## TL;DR
- GLM-5.4 的 Loop Transformer 路线值得用参数量与实际执行深度两个指标来理解。
- Step 5 的发布标题给出了智能指数 40 与 Token 消耗减少 38% 两个观察值；具体测量口径仍需复核。
- MiniMax M4 的研究重点是 Agentic RL 如何把更多训练资源转化为有效的任务能力。
- DeepSeek V4.1 Pro 尚待官方确认。本文把架构延续、没有 Loop、后训练主导增益作为待验证假设。

## SECTIONS


### Section 1: Figure 1 · Four research questions
Type: figure
Image: ./figures/figure-01-research-map.svg
Caption: Figure 1 · Four research questions
Description: 四款模型提供四个研究切口；这不是发布时间或性能排名，虚线表示 Pro 的待验证假设。

### Section 2: GLM-5.4 让计算深度成为独立的研发变量
Type: text
Body: 当工程师为 Coding Agent 选择模型时，参数规模通常是判断资源需求的第一项指标。然而，权重数量无法直接说明模型处理一个 token 时执行了多少次变换。**Loop Transformer 允许模型复用部分权重并增加有效执行深度，但这种参数效率不自动等于推理效率。**

在概念上，普通 Transformer 依次执行不同的层；循环架构则让部分层再次处理上一轮产生的 hidden state。假设一个共享模块执行两次，它可以减少相对于两个独立模块的权重存储，但两次执行仍然需要计算。推理引擎还需要明确不同迭代的 KV 状态是否能够复用，以及循环是否改变批处理和并行调度。

[GLM-5.4 技术博客](https://z.ai/blog/glm-5.4?lang=en) 是本节需要复核的原始材料。正式稿需要确认实际循环层数、残差更新机制和对照实验，并区分固定循环与根据任务动态调整计算量的机制。

如果同一个 Coding Agent 使用固定循环深度，工程师可以固定上下文、采样参数和任务集合，分别记录任务通过率、TPOT、峰值显存和端到端耗时。只有这些指标共同改善时，参数效率才可能转化为实际服务收益。
Callout: 权重规模和执行深度描述的是两种不同的资源；模型团队需要分别衡量它们。


### Section 3: Figure 2 · Shared weights, repeated execution
Type: figure
Image: ./figures/figure-02-loop-compute.svg
Caption: Figure 2 · Shared weights, repeated execution
Description: 两条路径都执行两次变换；共享模块只存储一组权重。图为抽象示意，不代表 GLM-5.4 的实际循环层数。

### Section 4: Step 5 将推理 Token 效率纳入智能增长的讨论
Type: text
Body: 一个 Agent 在修复代码时需要阅读仓库、调用工具、修改文件并运行测试。更长的思考可能帮助模型找到正确方案，也可能让模型重复探索已经排除的路径。**模型团队应该同时衡量任务成功率和完成任务所需的计算，而不能仅凭生成长度判断推理能力。**

用户提供的 [Step 5 发布讨论](https://www.zhihu.com/question/2110794425739891109/answer/2111386012131905729) 标题给出了智能指数升至 40、Token 消耗减少 38% 的信息。本文暂时保留这两个标题级数字，不把它们解释为所有工作负载的平均收益，也不据此断言具体强化学习算法。正式稿需要核对 [Step 5 官方报告](https://www.stepfun.com/step-5) 中的基线、聚合方式、采样配置和 Harness。

如果正式版确实延续 Preview 的基础架构，那么固定架构的版本对照会成为研究后训练收益的有价值案例。然而，团队仍需核对数据、训练计算与推理配置，才能判断哪些因素促成了能力增量。

对于 Decode 占主导的理想负载，若每个任务的输出 token 从 100 降至 62，而 token 吞吐量不变，理论任务吞吐量将提高到约 1.61 倍。这个计算仅用于说明指标关系。真实 Agent 的工具耗时、输入长度、缓存命中和失败重试均可能改变结果。
Callout: Infra 决定每秒能够生成多少 Token，模型决定任务需要多少 Token；成功任务的成本需要同时考虑二者。


### Section 5: Figure 3 · Fewer tokens per task
Type: figure
Image: ./figures/figure-03-token-efficiency.svg
Caption: Figure 3 · Fewer tokens per task
Description: 以 100 个输出 token 为归一化假设基线，减少 38% 后为 62；40 为用户提供的发布标题中的智能指数。指标口径仍待核实，图不代表真实单任务测量。

### Section 6: MiniMax M4 将长程 Agentic RL 的系统效率带入模型研发
Type: text
Body: 当训练任务由单轮答案扩展到多个工具调用时，不同轨迹需要的时间可能相差很大。同步等待可能降低设备利用率，异步执行又可能引入策略版本差异。**大规模 Agentic RL 需要同时解决轨迹生成效率、训练反馈正确性和能力整合的问题。**

在一个概念性的训练闭环中，Rollout Worker 使用当前策略生成轨迹，环境返回工具结果，评估器根据任务结果形成奖励，训练器再利用轨迹更新策略。团队需要记录每条轨迹的模型版本以及环境状态，才能识别过期样本与不可复现的反馈。

[MiniMax M4 发布博客](https://www.minimax.io/blog/m4) 与 [Forge V2.0](https://www.minimax.io/blog/forge-v2) 是本节待核验的一手资料。正式稿将重点确认多领域训练、Multi-teacher On-policy Distillation、异步调度及训推一致性的具体实现；当前版本不把概念流程当作 MiniMax 内部架构。

Step 5 的 Token 效率问题在这里具有直接的对应关系。假如奖励只惩罚单轮思考长度，策略可能通过增加工具调用轮数来减少单轮输出，却提高完整任务的总成本。这是本文构造的反例，并非已经核实的 M4 实验。评测器应同时记录总输出长度、工具次数、完成时间、代码质量和成功率。
Callout: 训练系统的价值需要体现为单位研发资源能够验证多少有效假设，以及这些假设能否稳定改善任务表现。


### Section 7: Figure 4 · Agentic RL feedback loop
Type: figure
Image: ./figures/figure-04-agentic-rl.svg
Caption: Figure 4 · Agentic RL feedback loop
Description: Rollout 产生轨迹，环境返回结果，评估器计算奖励，训练器更新策略。该图是本文的通用机制抽象，并非 Forge V2.0 官方架构。

### Section 8: DeepSeek V4.1 Pro 可能延续既有架构并通过后训练扩大能力
Type: text
Body: 推理框架的公开更新可以帮助工程师观察模型部署侧的资源需求，但公开实现通常无法完整反映尚未发布模型的训练过程。**本文将 V4.1 Pro 延续既有架构、不采用 Loop Transformer、主要依靠后训练提高能力作为发布前的技术假设。**

[DeepInfer 官方仓库](https://github.com/deepseek-ai/DeepInfer) 是本节的证据入口。正式稿需要将近期变更固定到具体提交，区分算子融合、通信、缓存与调度优化和模型结构改动。当前无法从这些更新直接确认 Pro 的内部结构，也不能根据未观察到 Loop 代码推断私有模型必然没有 Loop。

这一假设与 Step 5 的研究问题相呼应：如果基础架构保持稳定，后训练可以带来怎样的智能与任务效率增量？如果 Pro 同时扩大参数规模，团队还需要区分预训练规模和后训练的贡献。正式发布后，应比较模型配置、技术报告、同口径评测和推理实现，再判断上述假设是否成立。
Callout: DeepInfer 的工程更新提供观察窗口，但尚不能替代 Pro 的模型卡与训练报告。


### Section 9: Figure 5 · DeepInfer and the Pro hypothesis
Type: figure
Image: ./figures/figure-05-deepseek-outlook.svg
Caption: Figure 5 · DeepInfer and the Pro hypothesis
Description: 公开推理实现是观察入口。三个虚线框均为发布前假设，不能由公开代码的缺失直接证实。

### Section 10: 模型团队需要把计算资源稳定转化为有效智能
Type: text
Body: 四个案例分别引出了计算深度、任务效率、强化学习系统以及架构复用的问题。**模型研发的长期竞争力取决于团队能否提出可检验的假设、组织计算资源并通过可复现的实验持续改善任务结果。**

对于自己的 Agent 项目，我会固定一组包含仓库理解、代码修改、测试与失败恢复的任务，并交叉更换 Model 和 Harness。评测同时记录成功率、成功任务成本、总生成 token、工具调用次数及端到端耗时。失败任务也计入总资源消耗，避免只统计成功样本而低估成本。

这个框架能够帮助工程师区分模型升级与系统优化的收益。若 Loop 架构提高通过率但增加延迟，部署团队需要根据业务 SLA 权衡；若后训练降低 token 但增加工具耗时，团队需要重新检查任务级指标。本文将在原始材料和 Pro 技术报告可读后更新判断。

### Section 11: Reference
Type: reference
- **GLM-5.4** - Z.ai - https://z.ai/blog/glm-5.4?lang=en
- **Step 5** - StepFun - https://www.stepfun.com/step-5
- **Step 5 研发讨论** - Yibo Zhu - https://www.zhihu.com/question/2110794425739891109/answer/2111386012131905729
- **MiniMax M4** - MiniMax - https://www.minimax.io/blog/m4
- **Forge V2.0** - MiniMax - https://www.minimax.io/blog/forge-v2
- **DeepInfer** - DeepSeek - https://github.com/deepseek-ai/DeepInfer
- **社区讨论（正文待获取）** - xiaogaifun - https://x.com/xiaogaifun/status/2128474066680242585
- **2026 年度总结（正文待获取）** - hzwer - https://www.zhihu.com/question/2111045646341728250/answer/2111866313362752450

## PULSE
模型团队需要同时提高智能的上限、任务执行效率与研发实验效率。

## REVIEW NOTES
- 2026-12-05：外部网页直接读取失败，连接浏览器也无法访问。本文只保留用户已确认的研究方向、标题级数字与明确标注的概念推导，不将此前讨论中的未核实具体数据写作事实。
- 已增加五张 Warm Minimal SVG 概念图与 Why.J Theater HTML 预览；正式图稿与浏览器验收仍待审定。
- 待同步私有 ROADMAP 的已有模型研究主线，不新增第十条。当前仓库未找到该 ROADMAP 文件。

