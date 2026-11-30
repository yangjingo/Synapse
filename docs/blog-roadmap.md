# Why.J Blog Roadmap

更新：2026-11-30。维护入口：[总跟踪 Issue #4](https://github.com/yangjingo/Synapse/issues/4)。

本路线图管理研究、写作和交付，不把文件存在、代码合入或研究材料送达视为文章发布或用户已经掌握。GitHub Projects 可视化看板尚待登录后创建；目前 Issue 与本文已经构成可用的跟踪入口。

## 当前优先级

本周主推荐是 [多窗口 KV 池文章 #8](https://github.com/yangjingo/Synapse/issues/8)：先审定 TL;DR、每节观点及三张机制图，再归档源稿和 HTML。它已有交付记录，距离可评审成稿最近。另一条 [逐层 PD 传输 #9](https://github.com/yangjingo/Synapse/issues/9) 先补证据，不并行开新正文。

阶段顺序固定为 **稀疏注意力 → 线性注意力 → 混合架构**。阶段不按周自动推进；当前阶段的机制解释、关键证据和文章素材完成后，由用户反馈确认切换。Connector、PD 分离、传输与分布式池是每个阶段的工程落点。

## 已建立的任务

以下是编辑基线，不是完成百分比。历史交付来自可访问对话或文件记录；没有迁入仓库的稿件必须重新定位。所有文章的发布状态目前均未核验。

| 顺序 | 任务 | 写作状态 | 最关键缺口 |
| --- | --- | --- | --- |
| S1 | [TopK 与 KV 显存 #5](https://github.com/yangjingo/Synapse/issues/5) | 研究中，已有资产待盘点 | MLA→NSA→DSA→CSA/HCA→CSA2 的状态账；Indexer 与后续模型 |
| S2 | [GPU 页安全复用 #6](https://github.com/yangjingo/Synapse/issues/6) | 历史记录为 HTML / Markdown 已交付 | 归档稿件，固定实现版本，核验读者与回收事件 |
| S3 | [前缀命中后重算 #7](https://github.com/yangjingo/Synapse/issues/7) | 有草稿与后文引用线索 | 定位独立稿件，核验恢复边界算例 |
| S4 · 本周 | [多窗口 KV 池 #8](https://github.com/yangjingo/Synapse/issues/8) | HTML 已交付，待评审 | 结构与 TL;DR、三张计划图、视觉验收 |
| S5 | [逐层 PD 的 50 / 48 边界 #9](https://github.com/yangjingo/Synapse/issues/9) | 研究包线索，非完整文章 | 固定 PR、尾块与 Indexer 边界；数字仍须复核 |
| 工程配套 | [Mooncake × vLLM #10](https://github.com/yangjingo/Synapse/issues/10) | 多格式草稿交付记录 | 公开证据、来源五图与实际嵌图数量、产物归档 |
| L1 | [线性注意力状态 #11](https://github.com/yangjingo/Synapse/issues/11) | 候选，依赖稀疏阶段验收 | 模型状态、chunk、快照、分支/回滚与传输 |
| H1 | [混合状态的完整恢复 #12](https://github.com/yangjingo/Synapse/issues/12) | 候选，依赖前两阶段 | groups、对齐/碎片、跨组命中及部分失败 |

S1–S5 是建议叙事顺序，不是强制执行顺序。已接近成稿的 S4 可以先收尾；上下篇关系要以源稿和用户审定为准。

## 每篇文章怎样算推进

写作阶段使用 **候选、研究中、结构待审、写作中、稿件待审、可发布、已发布、搁置**。同时独立记录证据状态与发布状态；不要只靠 Issue 开关表示文章发布。

每个 Issue 必须维护：

| 记录项 | 要回答的问题 |
| --- | --- |
| 问题、建议论点、最强反对意见 | 读者面临哪个具体选择？什么证据会改变判断？ |
| 证据地图 | 哪个来源支持哪句话？读过正文、源码还是只看摘要？版本是什么？ |
| 结构与段落判断 | 4–6 节如何连续推进？删除论文名后是否仍有主线？ |
| TL;DR | 1–3 个完整句能否独立回答核心问题？ |
| 插图 | 计划、已生成、已嵌入各多少？每张图证明哪项判断？ |
| 系列衔接 | 上篇留下什么问题？本篇解决什么？下篇继续验证什么？ |
| 产物 | 可编辑源稿、HTML、figures 与核验记录的实际路径 |
| 下一步 | 一项 20–30 分钟动作，写清输入、输出与完成标准 |
| 发布 | 只有确认的公开 URL 和日期才记为已发布 |

研究记录区分直接事实、作者主张、我们的推断和待验证假说。代码固定 commit/tag；设计、未合入 PR、合入未发布与正式发布分别记录。GPU 上游结论不能代替 Ascend / 950 的实际验证。

成稿使用 [Tech Blog 入口](../skills/synapse-tech-blog/SKILL.md) 的写作与交付规范。已有引用整改复用 [#2](https://github.com/yangjingo/Synapse/issues/2)，不重复建质量任务。对话稿件归档时放入 `examples/<topic>/`，保留源稿、HTML、可编辑图及来源记录。

## 每周怎样通过 GitHub 推进

1. 先读 #4、本文、关联 Issue / PR 及用户最新反馈，列出上次承诺与真实变更。
2. 选择一项主推荐：优先收尾当前文章或解除最关键证据阻塞。没有足够新证据就补缺口，不按周凑新题。
3. 按“问题 + 中心论点 + 关键证据”比对旧任务；已有主题更新原 Issue，仅在真实新问题出现时新建。
4. 在目标 Issue 更新状态、证据、产物、图示和唯一下一步；在 #4 留一条当周计划记录，链接目标任务。每周记录至少包含：周起始日、推荐理由、预期产物、完成标准、阻塞、用户待评审项。
5. 在同一周重复运行时更新已有记录，避免重复评论或任务。后续用户反馈优先记入对应文章 Issue，再调整路线图。
6. 文章与图的编辑走关联 PR。研究或模块测试通过只更新证据状态；没有用户确认，不代标行动已执行，不自动合并或发布。

每周建议采用 **一篇正文推进 + 一处证据补缺** 的工作量上限；候选池可以积累，当前正文只保留一个主目标。每周交付是推进建议和具体素材，不承诺每周发表一篇。

## 当前一项写作行动

**待执行，25 分钟。** 输入 #8 原 HTML 与用户关于结构、TL;DR、插图的反馈，输出一页结构审定稿：三条完整句 TL;DR，以及三张图各自必须证明的一句话。完成标准是每条判断都有正文承接，每张图都推进论证，尚未核验处明确留标记。

## 仓库已有文章资产

本次只核对文件路径，未重新逐篇审稿。以下不自动拆成新选题，也不标为已发布；每周如需重访，先判断与上述问题、论点及证据是否重叠。

| 方向 | 已有目录 |
| --- | --- |
| 注意力与模型 | [deepseek-v4-attention](../examples/deepseek-v4-attention/)、[deepseek-v4](../examples/deepseek-v4/) |
| Infra 与异构推理 | [deepseek-v4-infra-ascend](../examples/deepseek-v4-infra-ascend/)、[heterogeneous-inference-progress](../examples/heterogeneous-inference-progress/) |
| Agent 与团队研发 | [github-superagent-24h](../examples/github-superagent-24h/)、[team-vibe-coding-404](../examples/team-vibe-coding-404/)、[quant-agent](../examples/quant-agent/) |
| 训练、工具与工程 | [opd](../examples/opd/)、[claude-opd-vs-rl-vs-sft](../examples/claude-opd-vs-rl-vs-sft/)、[cli-revolution](../examples/cli-revolution/)、[nano-cc](../examples/nano-cc/) |

MemCache 部署篇已有结构讨论，后续先核验前两节，不作为本周新正文。Benchmark / RSI、Agent 评测及多人 Agent CI 保留在后续候选范围，不能因热点跳过当前 KV 主线。

## Projects 看板配置

待浏览器登录后创建名为 **Why.J Blog Roadmap** 的项目，关联本仓库和 #4–#12，并复用 #2。建议保留表格总览与按写作阶段分组的看板；不为未知排期填虚构日期。

建议字段：写作阶段、研究阶段（稀疏 / 线性 / 混合 / 配套）、优先级、证据状态、发布状态、下一动作。默认 Done 不能自动解释为已发布。Project 是可视化入口，Issue 保存细节；两者冲突时先核对实际产物与用户反馈后修正。

## 索引与去重

索引单位是“问题 + 建议论点 + 关键证据”，同题新增证据优先更新原任务。初始范围为本次可访问的历史交付、仓库文件与公开 Issue；未访问的记录不视为已盘点。

| 日期 | 问题 / 任务 | 建议论点 | 核验状态 | 下一步 |
| --- | --- | --- | --- | --- |
| 2026-11-30 | #8 多窗口 KV 池 | 运行态与可恢复前缀服务不同复用目标，成本取决于物理共享 | 历史 HTML 交付已定位；图、证据与发布未验收 | TL;DR 与三图图意审定 |
