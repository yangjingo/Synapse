# AIDO 的 SuperAgent 如何跟进十个群的工作

[阅读正文](aido-superagent.md) · [下载离线交互版](aido-superagent.html?raw=1) · [核对公开资料](claims.json)

十个群里有十一件事。性能分析在等用户确认，周报已交初稿。用户在 Jarvis 里说「排除预热」后，哪件工作应该继续？

文章沿这个问题对照 DSH 的研究原型和 AIDO 的设计提案。三张可编辑 SVG 保存在 [figures](figures/) 中，HTML 已内嵌所有图和脚本，可单独下载后用浏览器打开。

## 试一试

在「排除预热」一节切换六种答复情境，观察 A 的状态和 B 的待验收状态。下图演示 A 同一轮提出两道问题时，只回答其中一道的情形。演示采用预设状态，不连接真实群聊。

![同轮两问时 A 仍有一问，B 保持待验收](figures/answer-demo.png)

## 核对正文

在仓库根目录运行以下命令，检查 Markdown 里的图片、引用及主张位置。

```sh
python3 skills/synapse-tech-blog/scripts/blog_check.py examples/aido-superagent/aido-superagent.md --ledger examples/aido-superagent/claims.json --strict
```
