# Metadata
Category: Model Scaling
Date/Author: 2026/12/05 · yangjing
Page title: 国产大模型的又一次集体进化
Status: Draft · revised 2026/12/07

# TITLE
国产大模型的又一次集体进化：GLM-5.4、Step 5、MiniMax M4 与呼之欲出的 DeepSeek V4.1 Pro

## LEAD
过去两周，GLM-5.4、Step 5 和 MiniMax M4 相继公布新的技术进展。它们的共同背景是长程 Agent：一次代码修复可能经历仓库检索、反复生成、工具执行和测试，模型需要读取不断增长的上下文，并为每个决策支付计算成本。如果只比较参数量或排行榜，工程师很难解释为什么更深的模型可能更省输出 token，为什么更大的模型仍要把 KV Cache 放到 SSD，以及为什么强化学习开始要求推理系统具备预测调度能力。本文沿着同一个长程 Coding Agent 请求，分别讨论计算深度、任务效率、训练系统和架构复用。

## TL;DR
- GLM-5.4 在 750B 模型上复用 28 层、执行两次，并通过残差门控、跨循环 KV 共享和索引复用限制额外成本；30B 等参数实验显示，计算深度能够替代一部分显式思考，但不能直接推出服务更快。
- Step 5 的 AA 智能指数从 29 升至 40；整套评测输出量减少约 38%，官方加权单任务输出量减少 53%，单任务 API 成本减少 36%。三种指标不是同一个统计口径。
- MiniMax M4 将大模型、稀疏注意力、SSD KV 和万卡级 Agentic RL 结合起来。Forge V2.0 说明后训练的瓶颈既包含算力，也包含轨迹长尾、训推偏差和奖励设计。
- DeepInfer 11 月 28 日更新仍围绕 V4.1 Flash 的部署优化。本文预期 V4.1 Pro 延续基础架构、不引入 Loop，并把后训练视为潜在的主要增益来源；目前只能提出假设。

## SECTIONS

### Section 1: Figure 1 · Four research questions
Type: figure
Image: ./figures/figure-01-research-map.svg
Caption: Figure 1 · Four research questions
Description: 四款模型提供四个研究切口；这不是发布时间或性能排名，虚线表示 Pro 的待验证假设。


### Section 2: GLM-5.4 通过权重共享增加有效计算深度，但必须控制额外状态
Type: text
Body: 如果一个 Coding Agent 需要跨多个文件维护因果关系，简单扩大模型的知识容量未必能解决多步推理问题。模型团队还可以在每个 token 的内部计算中增加变换次数。**GLM-5.4 的关键实验是用共享权重提高执行深度，并通过 KV 与索引复用控制长上下文成本。**

**已观察到的事实。** [GLM-5.4 官方技术博客（11 月 23 日）](https://z.ai/blog/glm-5.4?lang=en) 披露，团队将已预训练的 750B GLM-5 基座中的 28 层循环执行两次，而非从零预训练循环架构。智谱先在 1B、4B、30B 和 750B 规模上逐步验证方案。30B 等参数消融使用约多 10% 的训练计算，在长上下文 SFT 后开启思考模式评测；团队报告多数相关基准的输出长度缩短 10%–14%，长推理任务受益明显。官方同时承认旗舰模型仍存在长时间思考的问题。

**机制一：共享参数并不等于共享计算。** 对普通层堆叠而言，两次变换由两组独立权重完成；循环层让同一模块再次接收前一次的 hidden state。若将一个模块的权重记作 W，普通堆叠执行 f₂(f₁(h))，循环执行 fW(fW(h))。权重容量减少并不意味着第二次矩阵乘法消失。团队还必须处理循环产生的状态分布偏移。直接把新状态写回残差流可能使激活范数异常增长，因此 GLM-5.4 用每轮独立的 token 门控控制更新幅度。用抽象式 h' = h + g·Δh 可以理解其作用，但这不是官方完整计算公式。

**机制二：长上下文的增量成本决定循环能否部署。** 若第二轮独立保存整段 KV，循环次数会放大缓存占用。官方方案让第二轮读取第一轮选择的稀疏全局 KV，同时写入自己的局部 SWA KV，并复用第一轮的稀疏索引。新增缓存因而主要受窗口大小而非完整上下文长度约束。这个选择也限制了第二轮重新检索全局位置的自由度。团队报告复用索引的效果接近重新索引；这属于其内部实验结论，不能直接推广到所有模型。

**我的判断。** GLM 的有趣之处不是简单重复 Transformer，而是把参数容量、内部计算深度、外部推理长度和上下文状态拆开设计。它与传统 Test-time Scaling 有一个可检验的区别：前者把更多计算放进单 token 的前向过程，后者通常扩大输出序列。假设普通模型输出 N 个 token，每 token 成本 c₀；循环模型输出 N' 个 token，每 token 成本 c₁，则只有 N'·c₁ < N·c₀ 时，总生成计算才会下降。即使 N' 比 N 少 14%，如果每 token 成本增加超过约 16.3%，总计算也未必节省。这里忽略 Prefill、工具等待和通信，仅用于判断方向。

GLM 的 30B 消融提供了参数量固定时的证据，但训练计算并未固定；旗舰模型与其他厂商大模型的对比也不构成严格的架构消融。动态门控改变更新强度不等于已经实现动态循环次数。下一步我会观察同一模型在固定上下文和 Harness 下的任务成功率、实际执行层数、TPOT、缓存占用和总完成时间，并等待动态循环次数的实验。
Callout: 参数量、执行深度和生成长度是三种不同的资源；模型团队需要联合优化它们。


### Section 3: Figure 2 · Shared weights, repeated execution
Type: figure
Image: ./figures/figure-02-loop-compute.svg
Caption: Figure 2 · Shared weights, repeated execution
Description: 两条路径都执行两次变换；共享模块只存储一组权重。图为抽象示意，不代表 GLM-5.4 的实际循环层数。

Source: https://z.ai/blog/glm-5.4?lang=en


### Section 4: Step 5 的能力与 Token 效率同步改善，后训练值得成为独立研究变量
Type: text
Body: GLM-5.4 提出内部计算深度是否能够替代一部分外部生成的问题。Step 5 则给出了另一个观察：当模型架构大体延续，模型能否更早找到正确行动并结束任务？**Step 5 最重要的结果是能力提高与输出开销下降同时出现，而非智能指数本身增加了 11 分。**

**已观察到的事实。** [Step 5 官方发布报告](https://www.stepfun.com/step-5) 给出 AA Intelligence Index 29→40、加权单任务输出 token 减少 53%、加权 API 任务成本减少 36%。[12 月 1 日 Neural Brew 的 AA 数据交叉核对](https://neuralbrew.ai/en/articles/2026/12/stepfun-step-5-intelligence-index-price-weights-promised/) 显示，AA v5.0.2 整套评测输出从 129M 降至 79.8M，即约 38.1%；当时任务成本从 3.94 美元降至 2.53 美元。两个版本的输入与输出 API 单价相同。总量下降 38% 和加权平均下降 53% 不矛盾，但不应互相替代。成本是发布时点的观测值，不是当前报价。

**能力增长与任务收敛。** 同一份第三方核对还汇总了阶跃披露的 Coding 结果：Terminal-Bench 4.1 从 33.8% 提升至 44.4%，DeepSWE 从 62.0% 到 74.8%，FrontierCode-AA 2.0 从 11.6% 到 25.1%。这些 Coding 数字来自厂商报告，尚未独立复现。若测试集合、Harness、预算和评分方式不变，这些变化与效率提升一起意味着模型可能减少了低价值的探索；但聚合分数无法告诉我们它究竟减少了重复工具调用、无效代码修改，还是单轮思考长度。

**架构选择。** [Inside Step 5 Preview](https://platform.stepfun.ai/blog/inside-step-5-preview) 披露了 92 个 Transformer Block、Gated SWA 和 Sparse GQA 的混合结构，以及深层训练遇到的数值稳定性问题。阶跃选择了窄而深的模型设计，而 GLM-5.4 通过共享模块增加深度。两者都把长程 Agent 放在设计中心，却采取不同的计算组织方式：前者增加独立层，后者复用部分层。SWA 控制局部注意力状态，稀疏全局路径负责长距离检索；深度增加则可能放大逐层访存、通信和调度成本。正式版是否完全保留 Preview 的所有配置，还需要权重和技术报告核验。

**我的判断。** Step 5 对后训练最有启发的地方，是它让模型的任务收敛行为变成一个可优化的对象。在同一个 Coding Agent 中，如果模型第一次修改就通过测试，它可能比反复修改五次的模型更省计算，即使后者每秒生成 token 的速度更快。一个合理的任务目标应同时约束成功率、代码质量、总输出长度、工具轮数和完成时间。这个目标是本文的研究建议，不代表阶跃公开了具体 Reward Function。

对 Infra 而言，需要将 token throughput 与 successful tasks throughput 区分开。若假设每个任务输出量从 100 降至 62、成功率和 token/s 不变、且 Decode 是唯一瓶颈，则任务吞吐理论上提高至 1/0.62≈1.61 倍。这个推导不能直接套用整套 AA 的 38% 结果，因为不同任务权重、输入长度和工具等待不同。真实系统应计算包含失败重试的总成本除以成功任务数。若平均生成量减少，但失败率提高或者工具次数翻倍，系统仍可能变贵。

我更希望阶跃进一步公开同架构对照、每个任务的长度分布、成功与失败轨迹以及后训练消融。没有这些材料，我们可以确认结果改善，却不能判断 RL、数据合成、蒸馏或推理设置各贡献多少。
Callout: Step 5 提醒我们：推理效率必须与正确率共同测量，模型减少的每一个无效 token 才可能转化为任务级收益。


### Section 5: Figure 3 · Intelligence rises, aggregate output falls
Type: figure
Image: ./figures/figure-03-token-efficiency.svg
Caption: Figure 3 · Intelligence rises, aggregate output falls
Description: 发布时 AA v5.0.2 整套评测输出量从 129M 降至 79.8M，约减少 38.1%；官方另报加权单任务输出下降 53%，两者统计口径不同。

Source: https://platform.stepfun.com/blog/inside-step-5-preview


### Section 6: MiniMax M4 把架构效率与万卡级 Agentic RL 组织成研发闭环
Type: text
Body: Step 5 给出了任务效率改善的结果，但没有完整解释后训练资源如何被组织。MiniMax 则公开了较完整的系统与算法实践。**M4 的核心研究价值在于，模型团队同时优化长上下文的推理状态、强化学习的轨迹生成以及跨领域能力整合，从而提高后训练的实验效率。**

**已观察到的事实。** [M4 官方发布博客](https://www.minimax.io/blog/m4) 给出 2.74T 总参数、66B 激活参数和 1M 上下文。官方称 RL 使用了相当于预训练计算量约 20% 的资源，RL 与评测合计占研发计算的 30%–40%。这些数字描述不同分母，不能相加。M4 并非仅扩大参数：团队还公开 MSA2 与 MFlashKV，以及异构硬件上的实现策略。官方关于不同芯片与其他模型的跨系统吞吐比较不能作为严格同环境消融。

**机制一：模型架构决定后训练的推理资源上限。** M4 使用 MSA2 稀疏注意力，结合 KV 共享、块级检索、压缩索引及提前预测。MFlashKV 将大量冷 KV 状态放到 SSD，仅让热块与索引常驻 HBM，并尝试利用前一层计算覆盖下一层的读取延迟。该方案的本质是把部分显存压力转换为数据搬运与调度压力。如果预测错误、访问局部性不足或者 SSD 尾延迟超过可重叠的计算窗口，冷状态加载仍会进入关键路径。这里的边界是本文推导，并非 M4 已报告的失败实验。

**机制二：RL 负载不同于在线 Serving。** [Forge V2.0 中文技术博客（12 月 4 日）](https://minimax.cn/blog/forge-v2) 说明 M4 的后训练在万卡集群上同时开展多组领域专家 RL 与 MOPD 实验，使用训推共卡、Partial Rollout、EPD 和预测式调度。每轮策略更新之后，旧 KV 与新权重不再一致，活跃轨迹会形成集中 Reprefill；多轮工具交互中，Prefill 与 Decode 的需求比例也不断变化。因此 RL 调度器能够利用自己掌握的轨迹进度与任务信息提前配置角色，而不必完全等到在线请求排队之后再响应。长尾轨迹则被分配到更低延迟的执行路径。

**机制三：能力整合与资源共享。** [Forge V2.0 英文报告](https://www.minimax.io/blog/forge-v2) 描述了从共享 SFT checkpoint 并行训练领域专家、再以 Multi-Teacher On-Policy Distillation 整合的流程。学生使用当前策略在环境中生成轨迹，冻结的领域教师对学生已经采样的 token 计算概率，学生再根据教师与 rollout 策略之间的差异更新。这与静态地收集教师答案不同：训练分布包含学生实际会访问的状态。训练团队能够替换已经改进的领域专家，而无需每次重启其他领域的所有实验。教师模型共享资源池时，checkpoint 的预加载和差分热切换又成为提高设备利用率的必要条件。

**机制四：正确的奖励比更大规模更重要。** Forge 披露了一个直接回应 Step 5 的反例：只约束单轮思考长度时，模型会把原本连续的推理分割到更多工具轮次中。团队改为联合约束思考长度和交互轮次，在 DeepSWE v1.1 上报告各 effort 档位通过率改善，输出长度约为原来的 80%。这个实验说明单一 token 指标可能被策略钻空子。它也提供了一个实用的 reward 设计准则：奖励函数的度量边界应覆盖真实任务，而非模型可以通过改变记账方式规避的局部指标。

**我的判断。** M4 与 Step 5 的关系不只是两款模型谁更强。Step 5 表明任务成本可以独立于智能水平改善；Forge 展示了如何在复杂的训练系统中组织并验证这种改进。GLM 的 KV 复用、M4 的 SSD KV 和 DeepSeek 的推理优化都指向同一个工程现实：强化学习需要大量推理，Serving 的成本会反向决定训练团队能够跑多少实验。若每个有效 rollout 的成本下降，且训练数据分布与正确性保持稳定，团队可以在同样的预算内获得更多验证机会。但如果异步轨迹引入无法控制的策略滞后、数值误差或者奖励失真，吞吐再高也无法保证有效学习。

我会把研发效率拆成三个量：每卡小时生成的有效轨迹、每个实验获得的可信能力增益、每周能够完成的有价值实验。第一个量是系统效率，第二个量是算法效率，第三个量才更接近团队的研发产能。M4 的报告为这些指标提供了研究方向，但没有证明它们与最终模型能力存在普适的线性关系。
Callout: RL Scaling 的竞争单位应从生成多少轨迹扩展到每单位研发资源能产生多少可信的能力增量。


### Section 7: Figure 4 · Agentic RL feedback loop
Type: figure
Image: ./figures/figure-04-agentic-rl.svg
Caption: Figure 4 · Agentic RL feedback loop
Description: Rollout 产生轨迹，环境返回结果，评估器计算奖励，训练器更新策略。该图是本文的通用机制抽象，并非 Forge V2.0 官方架构。

Source: https://www.minimax.io/blog/forge-v2

### Section 8: Figure 4a · MiniMax M4 官方评测与解码吞吐对比
Type: figure
Image: ./figures/official-minimax-m4.png
Caption: Figure 4a · MiniMax M4 官方评测与解码吞吐对比
Description: 该图来自 MiniMax M4 官方仓库，展示 Agent 评测与 Decode 吞吐结果。读图时应区分能力测量和硬件/服务环境差异，不能把跨模型、跨平台对照视为同条件消融。本文引用原图支持已发布结果，图中厂商自报数据尚未独立复现。
Source: https://github.com/MiniMax-AI/MiniMax-M4/blob/d9eb072eccf724f68ad96c53d0a57cd887d4843c/figures/M4.png


### Section 9: DeepSeek V4.1 Pro 可能延续基础架构，后训练增量仍需验证
Type: text
Body: DeepSeek V4.1 Pro 尚缺少可核验的正式模型报告，因此这一节只做前瞻。**我的工作假设是 Pro 延续 V4.1 的基础结构，不采用 GLM 式 Loop，主要借助后训练提高能力；若同时扩大基座规模，必须分开估计两种增益。**

**已有事实。** [DeepInfer README 的 2026 年 11 月 28 日更新记录](https://github.com/deepseek-ai/DeepInfer?fresh=20261023) 将优化对象明确标为 V4.1 Flash。Ascend 950DT 方向增加融合注意力、Mega Gate、Mega-MHC、FP8 einsum、Native DeepSelect，并优化专家重排与 KV 内存分配；Runtime 方向改进 device graph、Prefill 后处理重叠以及 SWA、CP、EPLB。公开更新描述的是已知模型的性能工程，本文尚未将每一项变更定位到固定 commit。该 README 也说明完整生产服务仍需要外部 KV Cache 系统、VE/Prefill/Decode 分离与 DP 负载均衡。

**推断与边界。** 这些变更与现有 V4.1 Flash 的运行路径相符，暂未提供新 Loop 架构的正面证据。如果团队能够复用大量算子、状态布局和部署链路，延续架构就有降低下一版本适配成本的优势。但开源代码只描述被公开的模型，不能排除私有模型正在试验新结构。现有实现优化同样无法证明后训练是 Pro 能力提升的主要来源。

**发布后如何检验。** 我会检查 Pro 的模型配置是否出现共享层及循环次数、每次循环是否需要独立 KV 或共享索引，比较激活参数、层数、注意力与缓存布局，并观察同口径 Agent 成绩与总输出长度。如果 Pro 改了基础计算拓扑，架构延续的假设需要推翻；如果规模发生变化，则需要固定基座的训练消融才能判断后训练贡献。这里的预期与 Step 5 形成 Callback，但两者不能被预先归为同样的升级路径。
Callout: DeepInfer 是公开工程线索，不是尚未发布模型的内部结构说明。


### Section 10: Figure 5 · DeepInfer and the Pro hypothesis
Type: figure
Image: ./figures/figure-05-deepseek-outlook.svg
Caption: Figure 5 · DeepInfer and the Pro hypothesis
Description: 公开推理实现是观察入口。三个虚线框均为发布前假设，不能由公开代码的缺失直接证实。


### Section 11: 模型的长期竞争力取决于单位计算资源能够产生多少有效智能
Type: text
Body: 回到文章开头的 Coding Agent：假设两个模型最终都能提交一份通过测试的补丁，我们真正关心的不仅是最终得分，还包括完成任务经过的前向计算、生成 token、工具交互以及研发团队为改善这些行为付出的成本。**我认为国产模型的竞争正在由单一规模竞争扩展为计算组织、任务效率与研发反馈速度的联合优化。**

GLM 让我们看到内部计算深度可以成为参数规模之外的独立变量；Step 5 让我们看到能力与输出成本并不必然同向变化；M4 进一步说明后训练的规模和效率受到注意力、状态存储、轨迹调度及奖励正确性的共同约束；DeepSeek 提醒我们，已形成的架构和部署资产也可能被下一代模型复用。它们不构成四种排他性技术路线，而是四个观察窗口。尤其不能用已发布三款模型的成绩证明所有国产模型都已追平海外前沿。

我的一个进一步判断是，模型团队的研发壁垒会越来越多地体现在可重复的实验体系，而不只是某一个 checkpoint。能够快速构造困难任务、生成可验证的反馈、从失败轨迹定位瓶颈，再把改进推回模型和推理系统的团队，更有机会持续提高单位算力的产出。这个判断目前属于推论，未来可以用连续版本的公开消融、模型研发周期与实际任务成本检验。

对于自己的 Agent 工程，我会先建立 Model × Harness 的交叉矩阵，固定仓库任务、环境、工具版本和预算，记录通过率、失败原因、输出与输入 token、工具轮数、总耗时以及成功任务成本。之后再测试模型升级、缓存优化或 Harness 修改的单独收益。若 Loop 提高正确率但增加延迟，需要按业务 SLA 决定是否接受；若后训练降低 token 却增加工具轮次，需要重新核对完整任务成本。

这套判断不会因为新模型跑出更高分而自动成立。真正值得追踪的是每一次升级究竟改变了哪一个变量、代价由谁承担，以及是否存在能够否定我们解释的对照实验。
Callout: 模型团队的核心资产是将计算资源稳定转化为可验证的智能增长。


### Section 12: Reference
Type: reference
- **GLM-5.4: Toward Generalized Coding with Our First Loop Transformer** - Z.ai - https://z.ai/blog/glm-5.4?lang=en
- **Introducing Step 5** - StepFun - https://www.stepfun.com/step-5
- **Inside Step 5 Preview** - StepFun - https://platform.stepfun.ai/blog/inside-step-5-preview
- **Step 5 AA 数据交叉核对** - Neural Brew - https://neuralbrew.ai/en/articles/2026/12/stepfun-step-5-intelligence-index-price-weights-promised/
- **MiniMax M4** - MiniMax - https://www.minimax.io/blog/m4
- **Forge V2.0（中文）** - MiniMax - https://minimax.cn/blog/forge-v2
- **Forge V2.0（英文）** - MiniMax - https://www.minimax.io/blog/forge-v2
- **DeepInfer README · 11.28 update** - DeepSeek - https://github.com/deepseek-ai/DeepInfer?fresh=20261023
- **Step 5 研发讨论（正文待获取）** - Yibo Zhu - https://www.zhihu.com/question/2110794425739891109/answer/2111386012131905729
- **社区讨论（正文待获取）** - xiaogaifun - https://x.com/xiaogaifun/status/2128474066680242585
- **2026 年度总结（正文待获取）** - hzwer - https://www.zhihu.com/question/2111045646341728250/answer/2111866313362752450

## PULSE
模型团队需要同时提高智能上限、任务效率和可信研发实验的产出。

## REVIEW NOTES
- 2026-12-07 修订：直接访问原页仍失败，但搜索索引返回 GLM、StepFun、MiniMax 官方文章和 DeepInfer README 的实质内容；本文依据可见原始摘录及明确标注的第三方核对展开。未将无法读取的三篇个人讨论归因于作者。
- 厂商自报结果不等于独立复现。Step 5 三种效率口径分别呈现；DeepInfer 尚未定位固定 commit。V4.1 Pro 仍为发布前假设。
- 现有五张技术图为自绘概念图，另新增 MiniMax 官方原图 Figure 4a。原图版权许可尚未确认，当前用于技术评审与引用。用户提供的模型进化图（IMG_8495.jpeg）拟作为 TL;DR 下的社群文化引子，原图保留署名；它不是官方发布时间或能力排名。当前 GitHub 连接无法读取该附件的原始字节，尚未同步至仓库。 浏览器验收与私有 ROADMAP 同步仍未完成。

## SOURCE FIGURE NOTES
- GLM-5.4 原图入口：[官方博客 · 30B 等参数消融](https://z.ai/blog/glm-5.4?lang=en)。搜索索引可核实该实验及图的存在，但尚未取得原始图片文件；保留 Figure 2 自绘机制图，不将其冒充官方图。
- Step 5 原图入口：[Step 5 Preview 官方架构博客](https://platform.stepfun.com/blog/inside-step-5-preview) 与 [正式发布报告](https://www.stepfun.com/step-5)。原始图像资产未取得；保留 Figure 3 的可追溯数据重绘，并区分评测总量与加权均值。
- Forge V2.0 原图入口：[官方博客 Figure 1、2、3、6](https://www.minimax.io/blog/forge-v2)，分别对应整体架构、预测调度、RL/OPD 时序、Tree-MSA 对照。图注与对应技术内容可通过索引核实，但尚未取得原图，保留 Figure 4 通用反馈闭环。
