# 文字结构

## 先定题再命名

1. 从材料中选一个同行能认出的专业对象，例如 KV Cache 池化、分布式租约或留出集。用一句话写清读者在哪个场景遇到了什么现象、取舍或失败。
2. 写下正文能交付的答案，并找到能改变判断的一条证据。可以是一手论文、固定版本源码、同口径对照或一条失败时序。手头只有工作假说时，标题提出可检验的问题，正文交代怎样验证。
3. 按文章类型选择标题。主标题保留一个中心对象和一个读者关心的关系。场景、版本或基线会改变判断时，把必要的限定写进主标题、导语或紧邻的副标题。沿用用户已经定下的标题。

| 文章类型 | 主标题交代什么 | 示例 |
| --- | --- | --- |
| 机制解释 | 技术对象与一个可观察、值得解释的现象 | Top-K 稀疏注意力为何仍可能保留整段 KV Cache？ |
| 架构与工程取舍 | 机制、它影响的决定及成立条件 | KV Cache 池化命中后，回读何时比重算更慢？ |
| 实验与复盘 | 可追溯的变化及其指标、基线或失败条件 | 推送式 KV 传输把哪些步骤移出首 token 关键路径？ |
| 综述 | 可检索的专业名词和必要的研究范围 | 混合注意力模型的前缀缓存 |
| 教程 | 读者能完成的操作和验收结果 | 用留出集验收 Agent 的工具调用 |

将「提高可靠性」「改善性能」落实到可观察的动作或结果，例如「迟到的完成回报能否让请求提前执行」。标题中的性能幅度由明确的负载、指标、基线和测量结果支撑。用自己稿件中的场景组织这些信息，外部样本用于理解写法。

## 按阅读顺序写节标题

- **机制文沿同一个请求或数据对象推进。** 章节承接前一节的结果，依次解释组件如何改变状态、消费方何时能读、什么情况下需要重放，以及怎样验证。论证节默认用陈述句写出技术主体、动作和结果。
- **综述让同级章节采用同一个分类轴。** 可以按状态类型、训练目标或失效条件组织。具体论文和模型放到相应机制下面。同级章节用同一组问题比较方法，例如用途、前提、代价和边界。
- **教程沿实际执行顺序写。** 章节用动词交代读者要做什么，明确哪一步交付了下一步需要的输入或检查结果。
- **实验和复盘沿决策变化写。** 先交代初始基线，再解释瓶颈、改动和对照，最后指出哪一种负载或反例会改变选择。开放问题可以用问句，正文要给出可判定的条件。

术语、步骤、参考资料等职责明确的标题可用短语。检验同级目录是否处在同一层级，并检查每个论证节是否回答了主标题的一部分。若节标题只能说「恢复机制」，沿请求找出它真正要讲的事，例如「推理引擎重放快照后的 token 来补齐窗口状态」。本节首段用第二轮请求的状态交代为什么需要重放。

## 用 QCSA 组织章节

用 QCSA 规划一个章节。起草时先定 Q，再找出相关的 C 和 S，最后写出 A。

| 要素 | 写作时要回答的事 |
| --- | --- |
| Q · Question | 本节要解决的具体问题是什么 |
| C · Complication | 哪个约束、变化或现象使这个问题值得讨论 |
| S · Situation | 读者需要知道哪些场景、参与方和已有状态 |
| A · Answer | 本节给出的技术判断是什么，在哪些条件下成立 |

成稿首段先落到一个具体场景。沿用同一个例子时，可以接住上一节刚得到的结果，再顺着新出现的限制向前推进。遇到实现与预期不同的地方，也可以用这个差异说清本节的问题。问题可以写成陈述句。直接问句适合请求转折、读者需要做判断或某个结果值得停下来琢磨的地方。

在开头的场景和卡点之后，用一个加粗的完整句给出本节的回答。句子写出具体动作、条件或判断，读者扫读粗体时能直接知道这一节解释了什么。需要展开的机制、证据和验证方法放在其后。附录提供实际操作时，可以在步骤前加粗一条决定何时采用这套做法的判断。连读相邻章节的开头，检查上一节的结果怎样把读者带到下一节。

例如，「Agent 在旧前缀后追加 256 个 token。缓存池找到了全局 KV，短时 DRAM 池却已经回收了 Encoder 的 SWA。推理引擎还缺一份局部状态，才能继续处理这段新输入。」下一段给出回答。**推理引擎复用全局 KV，并重放前缀尾部来重建 Encoder 的 SWA。** 之后再交代回放范围、近似边界和验证指标。

场景、卡点与问题的关系可以参照 [Barbara Minto 对 SCQ 的说明](https://www.barbaraminto.com/)。

## 写完整句

摘要、正文和图注中的每个叙述句都要写清主语和谓语。动作涉及对象时，把宾语写全。状态句要交代对象与状态，例如「请求已完成」。

- 主体变化时，直接写出组件、团队或对象的名称。一个主体执行连续动作时，同一句可以共用一个主语。
- 多个主体分别执行关键动作时，可以按动作拆成短句。每个句子都要写出实际执行者。
- 标题、表头和图里的组件标签可以用短语。正文列表里用于解释机制或报告结果的条目仍要用完整句。

把「第二轮请求到来后，找到已有 KV，再恢复状态」改成「第二轮请求到来后，缓存管理器查找已有的 KV。推理引擎根据命中的 KV 恢复请求状态。」实际写作时，按具体系统的职责确定主语。

## 把引用写进句子

先找出需要核验的主张，再决定谁做了什么、读者该点开什么。论文名、工作名、函数名和运行记录可以充当主语、宾语或依据，也可以链接到动作中具体的可核验对象。比如，「Worker 根据〔GitHub Webhook 投递指南〕中的投递 ID 识别重发」把链接放在规则出处上。「维护者检查〔Windows Desktop 基线运行〕中的安装步骤」把链接放在被检查的记录上。

遇到「V1 调度器按 token 分配预算。〔参考资料〕」这样的段落，先改写归因。「[vLLM V1 的调度器设计](https://vllm.ai/blog/2025-01-27-v1-alpha-release)使用固定的 token 预算，并在每步为各请求分配 token。」如果同一段随后讨论另一个系统，就为那个系统另写主张和来源。一条运行链接放在它能证明的结果旁，一条接口文档放在它说明的能力或限制旁。一个段落有多份证据时，可拆句分配来源。

正文用能识别对象的短名，链接到原论文、官方文档、固定版本的实现或具体运行。精确到章节、代码行或工作流运行时，打开目标确认该处真的支持主张。需要权限时在附近说明读者到哪里取得访问。同一来源已清楚归因且上下文连续时，可沿用短称。文末按需提供完整书目、独立导航或复现材料。

按证据选择动词。论文「提出」机制，源码「实现」某步骤，运行记录「显示」某提交的结果，外部文档「说明」平台具备的能力。本文把外部机制用于自己项目时，用「我会」「本文设计」「拟验证」交代推断或方案。作者自述的观察保留归因，待核实的证据写明缺口。

## 逐段核对主体与证据

1. **找到动作的执行者。** 按句标出谁执行了什么操作、操作作用于什么。连续动作由同一主体执行时，可以共用主语。一旦 Router、Worker、Scheduler 等角色之间发生交接，写出接手的组件。对「校验后放行」「超时后释放」这样的句子，写明谁校验、谁放行、谁负责释放。
2. **把证据接到它支撑的主张。** 一个段落涉及多个实现、实验或版本时，按主张拆句，把来源写成对应句子的主语、宾语或依据。保留锚文本并去掉链接格式，句子应当依然通顺，读者也应能判断点开会看到什么。段末、表格单元格或列表项如果只剩一串链接，就回到对应句子重新归因。句尾的链接可以保留在「维护者核对了〔本次 Actions 运行〕」这类句子里，链接是动词的宾语。
3. **核对证据能证明什么。** 打开链接，确认目标能支撑所在句子的动作、条件和版本。用「方案规定」「主干实现」「测试记录显示」区分设计、实现和实测。生成其他格式后，检查链接是否仍位于原句以及锚文本和目标是否一致。

例如，草稿写「数据到了，校验后放行。〔EPD RFC〕」。成稿可以写「按 [DeepInfer 的 Embedding 传输设计](https://github.com/yangjingo/cann-deepinfer-recipe/blob/d6e417015dd86f0d57c0ec180b7b6132da73910c/docs/modules/epd-kv-transfer/REQ-EKV-21-embedding-transfer.md#344-complete--ready)，P 的 Worker 在确认写入成功、设备可读且数据符合契约后发布 Ready。P 的调度器按照[准入规则](https://github.com/yangjingo/cann-deepinfer-recipe/blob/d6e417015dd86f0d57c0ec180b7b6132da73910c/docs/modules/epd-kv-transfer/REQ-EKV-21-embedding-transfer.md#36-p-实例何时执行-prefill)，等全部图片 Ready 且请求取得缓冲区引用后才安排 Prefill。」两个句子分别交代了组件、动作、条件及依据。

## 参考同行的写法

| 原文 | 可以复用的写法 |
| --- | --- |
| [Anthropic · Effective harnesses for long-running agents](https://www.anthropic.com/research/effective-harnesses-for-long-running-agents) 和 [Scaling Managed Agents with stable interfaces](https://www.anthropic.com/research/managed-agents) | 从会话中断等失败切入，把先前的工作放进叙述，再交代下一次会话靠什么制品恢复。讲接口演进时，给出设计成立的条件和后来改变的假设。 |
| [vLLM · PagedAttention](https://vllm.ai/blog/2023-06-20-vllm) 和 [vLLM V1](https://vllm.ai/blog/2025-01-27-v1-alpha-release) | 把比较对象写进基准句，说明硬件、模型、请求和指标。机制段落可沿一个对象解释它如何跨组件流动，读者据此理解结果的适用范围。 |
| [SGLang · RadixAttention](https://www.lmsys.org/blog/2024-01-17-sglang/) 和 [Unified Radix Cache](https://www.lmsys.org/blog/2026-08-11-unified-radix-cache) | 用一个请求序列把缓存状态变化、图和操作关联起来。出现共享对象时，进一步说明各组件在哪个条件下能复用，与实现链接对应。 |
| [Lil’Log · LLM Powered Autonomous Agents](https://lilianweng.github.io/posts/2023-06-23-agent/) 和 [Contrastive Representation Learning](https://lilianweng.github.io/posts/2021-05-31-contrastive/) | 先按问题组织概念，再以工作名配作者归因，说明一项工作如何解决当前问题。相邻工作可以沿同一个变量比较，正文保留必要连接，书目承担查找功能。 |
| [Andrej Karpathy · The Unreasonable Effectiveness of Recurrent Neural Networks](https://karpathy.github.io/2015/05/21/rnn-effectiveness/) 和 [A Recipe for Training Neural Networks](https://karpathy.github.io/2019/04/25/recipe/) | 展示意外的输出再解释机制。写操作手册时按数据、基线、过拟合检查、正则化和调参的依赖顺序命名。 |
| [Latent Space · The Inference Engineering Masterclass](https://latent.space/p/inference-eng/) | 用一个长请求打开宽主题，先走缓存感知路由和 Prefill/Decode，再扩展到部署取舍。 |
| [LMCache · How gRPC in LMCache Closed the Gap and Surpassed ZMQ](https://blog.lmcache.ai/en/2026/11/23/grpc-in-lmcache-surpassed-zmq/) | 用具体基线让性能主张可核对。逐节交代初始差距、瓶颈、改动，以及单引擎和饱和服务端的不同结果。 |
| [Simon Willison · Agentic Engineering Patterns](https://simonwillison.net/guides/agentic-engineering-patterns/) | 系列名标明专业主题。单篇提出具体判断或操作，子节交代实践条件、测试和反例。 |
| [Eugene Yan · Patterns for Building LLM-based Systems & Products](https://eugeneyan.com/writing/llm-patterns/) | 每节用「机制 + 用途」命名，再用同一组问题解释为什么需要、机制是什么和怎么采用。 |
| [Martin Kleppmann · How to do distributed locking](https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html) | 先用一次租约过期后的迟到写入暴露问题，再以 fencing token 和存储端检查回答。 |
| [知乎 · 如何理解 attention 中的 Q、K、V](https://www.zhihu.com/tardis/bd/ans/3224081301) | 答主先交代 Q/K 用于计算权重、V 用于加权求和，再展开例子。提问标题体现读者的疑问，首段和答主自设的小标题体现回答的组织方式。 |


## 统一术语

中文稿沿用同行常用的英文、缩写或成熟中文术语，例如 `logits`、`LM head`、`KV Cache`、前向计算、交叉熵。读者可能不熟悉的术语首次出现时，用一句完整的话说明它在当前流程里做什么。例如，「LM head 把每个位置的 hidden state 投影成整个词表的 logits。」正文、图注和配图用同一写法。
