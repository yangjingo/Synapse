---
name: synapse-tech-blog
description: >-
  为面向同行的技术博客、论文解读和工程复盘定题、组织目录、写作或审稿。
  交付有来源、有技术判断的 Markdown 或 Why.J 离线 HTML，按需制作技术插图。
---

# Tech Blog · 技术博客

## 写给谁

写给正在理解系统或做工程选择的同行。技术影响力来自读者能验证你的判断，并知道什么时候能用到自己的项目里。

## 怎么写

1. **交代问题。** 写清读者面对的场景、目标、约束和预期落空的地方。篇幅有限时优先保住问题与背景，实现细节按论证所需取舍。
2. **用标题和正文给出判断。** 选一个同行能认出的专业对象定题，让主标题提出正文能回答的问题或判断。章节标题按文章类型安排阅读顺序。论证节的首段从具体场景和卡点引出问题，紧接着用一个加粗的完整句给出回答。后续段落沿同一个问题解释机制、证据与适用条件。
3. **给出验证。** 写清关键动作由谁完成、依赖什么、怎样知道成功。在主张所在的句子里链接原论文、实现或运行证据，把可核验的对象写成句子的成分。性能结果交代负载、环境、指标和基线。结尾回到开篇的决定，让读者知道怎样在自己的系统中验证。
4. **让插图回答正文提出的问题。** 用同一个请求、输入或反例串联总览和局部图。图中标出这一节要理解的动作或差异，图注指出该看哪里，并交代适用条件。读者需要亲自改变条件才能验证判断时，再安排交互。
5. **写完整句。** 摘要、正文和图注中的每个叙述句都要交代主语与谓语。动作涉及对象时，把宾语写全。

## 按场景打开参考

| 任务 | 参考 |
| --- | --- |
| 系统、模型与工程机制 | [技术文章](references/blog.md) |
| 定题、主标题、节标题、QCSA 与引用 | [文字结构](references/text.md) |
| 单篇论文、多论文合成或 YJ Paper | [论文解读](references/paper.md) |
| 团队、项目与工程决策 | [技术复盘](references/techreview.md) |
| 架构、流程、对照或实验结果图 | [技术插图](references/image.md) |
| 博客总目录、Pretext 正文版式、文章内交互 | [HTML 排版](references/html-layout.md) |
| 多来源资料提取和结构化中间稿 | [资料提取](workflows/forge/WORKFLOW.md) · [DSL 格式](workflows/forge/FORGE.DSL.md) |
| 独立可编辑的 Excalidraw 图 | [绘图流程](workflows/excalidraw/WORKFLOW.md) · [CLI](workflows/excalidraw/references/excalidraw-cli-reference.md) |

起草、改写或审稿前，先读[文字结构](references/text.md)。再按任务选读其他参考。交付 HTML 时复制 [Why.J Theater 博客模板](templates/whyj-theater-blog.html)。与 [Talk Slides](../synapse-talk-slides/SKILL.md) 同题交付时，两份作品沿用同一组主张、数字和来源。

只有编辑 Excalidraw JSON 或需要专门的动画导出时，才查 [字段结构](workflows/excalidraw/references/copilot-ref/excalidraw-schema.md)、[元素类型](workflows/excalidraw/references/copilot-ref/element-types.md)或[动画 API](workflows/excalidraw/references/excalidraw-animate-api.md)。

## 交付前核对

- 只读主标题，确认能指出技术对象和读者将得到的答案。只扫目录，确认同级标题粒度一致，论证节依次解释机制、证据或适用条件。
- 逐节连读标题、开头场景与加粗的回答，核对回答能否独立复述判断，后续证据能否支撑它。检查成稿中强调的位置与可见性。
- 在生成 HTML、交付 Markdown 或提交 PR 前，按[文字结构](references/text.md)逐段核对动作主体、主张和证据。发现主语不清或来源游离时，先修正文，再生成其他格式。输出后对照审定稿，确认链接仍留在原来的句子里，且锚文本和目标一致。
- 修订稿对照作者指定保留的内容，例如原版 TL;DR。检查正文判断、机制图与实验结果是否使用各自的证据口径。
- 作者经历和引语可追溯。不同语言和格式共用审定稿，核对术语、数字、图序和来源。
- 同一次线上故障，问「哪条机制推高了尾延迟，同行怎样复现」用本入口。要记录当时为何误判或自己学到了什么时，用 `synapse-life-note`。
