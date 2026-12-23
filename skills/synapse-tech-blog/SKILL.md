---
name: synapse-tech-blog
description: >-
  为面向同行的技术博客、论文解读和工程复盘定题、写作或审稿。交付有证据的 Markdown
  或 Why.J 离线 HTML，也适用于单独制作、重绘或验收技术插图。
---

# Tech Blog · 技术博客

1. **从读者的问题定题。** 写清场景、目标和约束。主标题点出同行能识别的技术对象与正文能回答的问题。每节先在提纲写一个引导问题，再按本节内容拟展示标题。
2. **每节先给出可复述的回答。** 从具体场景和卡点引出问题，用一个加粗的完整句回答，再解释机制、证据与适用条件。写清谁对什么做了什么。
3. **让证据跟着主张走。** 在句子里链接原论文、实现或运行记录，交代性能结果的负载、环境、指标和基线。结尾回到开篇的决定，说明读者怎样在自己的系统中验证。

重点是回顾自己的经历、误判或所得时，选用 [Life Note](../synapse-life-note/SKILL.md)。整理同题 [Talk Slides](../synapse-talk-slides/SKILL.md) 时共用主张、数字与来源。

## 按任务选读

| 任务 | 参考 |
| --- | --- |
| 起草、改写或审稿 | 先读[文字结构、标题与引用](references/text.md) |
| 系统、模型与工程机制 | [技术文章](references/blog.md) |
| 论文解读、论文合成或 YJ Paper | [论文解读](references/paper.md) |
| 团队、项目与工程决策 | [技术复盘](references/techreview.md) |
| Blog、Paper 或 Slides 制图、重绘与验收，含多实例架构图 | [Warm Minimal Research 技术插图](references/image.md) |
| 离线 HTML、Pretext 版式与文章内交互 | [HTML 排版](references/html-layout.md) · [Why.J Theater 博客模板](templates/whyj-theater-blog.html) |
| 多来源资料提取与结构化中间稿 | [资料提取](workflows/forge/WORKFLOW.md) · [DSL 格式](workflows/forge/FORGE.DSL.md) |

## 交付前核对

- 分两遍连读。只读主标题和目录，确认能复述技术主线。只读提纲里的引导问题，确认前一节的答案能引出下一节。再核对各节的场景、回答、证据和强调。
- 在生成 HTML、交付 Markdown 或提交 PR 前，按[文字结构](references/text.md#逐段核对主体与证据)逐段核对动作主体、主张和证据。先修正文，再生成其他格式。输出后对照审定稿，核对链接所在句子、锚文本和目标。
- 修订时对照作者指定保留的内容。用同一份审定稿核对各语言和格式中的术语、数值、图序和链接。交付插图前执行技术插图规范中的逐项验收。多实例图沿列核对职责，沿行核对通信，单独检查共享范围。
