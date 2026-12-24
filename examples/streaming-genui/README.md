# Agent 还在回答，图表已经可以操作

这组图用一个行情研究请求说明对话内的流式 GenUI。用户先问哪些上涨伴随成交量放大，再缩放 K 线、查看成交量，或者选中一根 K 线交给 Agent 追问。示例沿用 Pi Agent、SessionSnapshot、React、json-render 和 ECharts 的 Workbench 架构。图示表达的是设计与验收口径，时序图中的间距仅用于阅读。

## 1. 同一会话怎样同时更新文字和图表？

![Host 汇集 Pi 和 Source 的事件。Workbench 经 HTTP 读取快照并经 SSE 接收更新，React 分别渲染文字和图表。](figures/figure-01-session-architecture.svg)

Host 将 Pi 的运行事件投影到会话状态。前端用 HTTP 读取基线快照，用 SSE 接收后续状态更新。React Session 根据工具结果派生 json-render Spec，并为图表分配稳定的组件标识。注册在组件目录里的图表使用 ECharts 渲染。

**YJ’s note.** 文本和图表从同一份会话状态派生，仍可按各自的数据依赖更新。文本增量可以继续追加，已经挂载的图表可以保留自己的视图范围。

[Pi SDK 会话事件](https://docs.pi.dev/latest/sdk#subscribing-to-events) · [json-render 组件目录与渲染](https://github.com/vercel-labs/json-render) · [可编辑源图](figures/figure-01-session-architecture.excalidraw)

## 2. 用户什么时候能在回答中操作图表？

![工具返回数据后，图表控件就绪。用户缩放成功，随后浏览器在同一轮又收到文字增量。](figures/figure-02-first-interactive-chart.svg)

使用一份固定的 OHLCV 样例和同一组事件回放。浏览器按同一个 `runId` 记录首次图表可见、首次缩放成功、后续正文增量与运行结束。缩放成功以可视时间范围实际变化为准。收到后续正文时，再核对缩放范围是否保持。

**YJ’s opinion.** 「首个可操作图表的时间」应从首次成功改变视图来测量。这个时点能区分渐进出现的图表和已经可以用来研究的图表。

[ChatGPT 网页端渐进展示说明](https://help.openai.com/en/articles/6825453-chatgpt-release-notes#h_interactive-content-appears-sooner-on-the-web) · [可编辑源图](figures/figure-02-first-interactive-chart.excalidraw)

## 3. 图表动作应该交给谁？

![缩放由浏览器处理，缺失周期的数据交给 Source，针对选中 K 线的解释交给 Pi Agent。](figures/figure-03-chart-action-routing.svg)

浏览器用已加载的行情处理缩放。Source 接受标的、时间范围和周期，返回缺失的数据。Agent 接受选中的 K 线以及标的、时间、周期和数据版本，继续调查用户指向的对象。

**YJ’s opinion.** 图表向 Agent 传递选中的证据，可以省掉用户重新描述「哪只票、哪一天、哪个周期」的往返。

[ECharts 事件和动作](https://echarts.apache.org/handbook/en/concepts/event/) · [可编辑源图](figures/figure-03-chart-action-routing.excalidraw)
