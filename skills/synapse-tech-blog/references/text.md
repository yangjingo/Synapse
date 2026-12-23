# 文字结构

## 先定题再命名

主标题放入可检索的技术对象和读者关心的关系。系列名用于导航，保留指定标题。结论依赖特定场景就交代前提。没有同口径实测时，把性能收益写成待验证的问题。

- 机制文跟同一对象推进，例如「从 KV 传输完成到源块回收」。
- 复盘用改变判断的现象或对照，例如「推送式 KV 传输前后的首 token 关键路径对比」。
- 综述选一个共同维度，教程写明读者能完成的操作，例如「用留出集验收 Agent 的工具调用」。

## 按阅读顺序写节标题

二级标题推进主问题，三级标题放机制、条件、证据或反例。同级保持相近粒度。观点用有主体和动作的陈述句。概念、导航、演进或对比可用短语。连续问句先改已有答案的几个，反常现象、真实取舍或需要读者判断的转折可以保留，不设比例。

## 用 QCSA 组织章节

卡在开头时，试着分开写读者的问题（Q）、原解释遇到的困难（C）、必要的背景（S）和有条件的回答（A）。成稿可从现象、场景或上节结果进入。问题可以留在提纲。需要帮助扫读时加粗关键判断，避免每节套用相同版式。

例如，提纲追问 KV 传完后为何仍不能复用源块。标题写「从 KV 传输完成到源块回收」。在引用计数的例子里，首段说明传输占用已解除，但另一请求仍在使用这块内存。图上标出最后一个引用何时解除。下一节再讨论通知迟到的后果。

参考 [Barbara Minto 对 SCQ 的说明](https://www.barbaraminto.com/)。

## 写完整句

角色交接时点明接手的组件。已知信息放在句首，复杂条件随后展开。连读上段末句与下段首句，删去没有新信息的重复总结。润色后回查先后、并发、数量、否定与必要条件，避免把「两项都完成」写成「依次完成」。

## 把引用写进句子

论文提出、源码实现、运行记录显示。把链接放到能识别的对象或记录上。不同来源分别归因，二手解释和自己的推断写明身份。需要权限时说明获取条件。文末按需提供书目与复现入口。

## 逐段核对主体与证据

1. **找到动作的执行者。** 按句标出谁执行了什么操作、操作作用于什么。连续动作由同一主体执行时，可以共用主语。一旦 Router、Worker、Scheduler 等角色之间发生交接，写出接手的组件。对「校验后放行」「超时后释放」这样的句子，写明谁校验、谁放行、谁负责释放。
2. **把证据接到它支撑的主张。** 一个段落涉及多个实现、实验或版本时，按主张拆句，把来源写成对应句子的主语、宾语或依据。保留锚文本并去掉链接格式，句子应当依然通顺，读者也应能判断点开会看到什么。段末、表格单元格或列表项如果只剩一串链接，就回到对应句子重新归因。句尾的链接可以保留在「维护者核对了〔本次 Actions 运行〕」这类句子里，链接是动词的宾语。
3. **核对证据能证明什么。** 打开链接，确认目标能支撑所在句子的动作、条件和版本。用「方案规定」「主干实现」「测试记录显示」区分设计、实现和实测。生成其他格式后，检查链接是否仍位于原句以及锚文本和目标是否一致。

例如，草稿写「数据到了，校验后放行。〔EPD RFC〕」。成稿可以写「按 [DeepInfer 的 Embedding 传输设计](https://github.com/yangjingo/cann-deepinfer-recipe/blob/b2429a1882a5845080749c66bf9f5cbf8de897eb/docs/modules/epd-kv-transfer/REQ-EKV-21-embedding-transfer.md#L183-L187)，P 确认写入成功、目标设备可读、字节范围和模型契约一致后发布 Ready。P 的调度器按照[准入规则](https://github.com/yangjingo/cann-deepinfer-recipe/blob/b2429a1882a5845080749c66bf9f5cbf8de897eb/docs/modules/epd-kv-transfer/REQ-EKV-21-embedding-transfer.md#L202-L204)，等本次请求的每张图片都已 Ready，且请求取得所有对应 Slice 的引用后，才安排 Prefill。」两个句子分别交代了组件、动作、条件及依据。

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
