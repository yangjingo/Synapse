# CED 的窗口由谁重放？

P 采样出首个 token t₀ 后，D 还需要重放历史吗？跟着一条 128K 历史加 512 个新位置的请求，从前缀未命中局部窗口一直看到 D 的第二次采样。假定 D 没有现成前缀，关闭投机解码，窗口按 128 个逻辑位置展示。

## 从同一张底图读出两个时刻

**交接前，P 已建好窗口，手上有 t₀ 的 ID。** 全局块命中、Encoder SWA 快照过期，P 在历史末尾重放 128 个位置。再从完整输入末尾取 128 个位置，在后 20 层重建 Decoder SWA。两次重放都发生在 P。

![P 的 KV 截止到位置 131,583，t₀ 尚无 KV](figure-01-sampled.png)

**交接后，D 用 t₀ 做第一次前向。** D 拉取全局块和运行时状态，读完后通知 P。t₀ 是位置 131,584 的输入。D 只让这一个位置跑完 40 层，更新每层窗口，再采样 t₁。

![D 读入 t₀，窗口保留 127 项并新增一项](figure-02-decoded.png)

## 生成离线文章

在仓库根目录执行下面的命令。它把[示例文章及绘图函数](ced-handoff.js)放进[博客模板](../../skills/synapse-tech-blog/templates/whyj-theater-blog.html)的内容区，保留内嵌排版库和交互。生成的文章用浏览器直接打开。

```sh
node <<'JS'
const fs = require('node:fs');
const dir = 'examples/ced-handoff/';
const template = fs.readFileSync('skills/synapse-tech-blog/templates/whyj-theater-blog.html', 'utf8');
const article = fs.readFileSync(dir + 'ced-handoff.js', 'utf8');
const start = template.indexOf('var TITLE =');
const end = template.indexOf('// ③ 排版', start);
if (start < 0 || end < start) throw new Error('Missing article markers');
fs.writeFileSync(dir + 'ced-handoff.html', template.slice(0, start) + article + '\n' + template.slice(end));
JS
```

按顺序走完七步，再直接跳到第 5 步。对照 D 发起读取、P 提供数据和 D 确认读完的方向。第 6 步和第 7 步只移动一个位置。放大图面后可以继续操作，按 Esc 退出。打印时保留步骤和每步的结论。

## 证据边界

- [DeepSeek-V4.1-Flash §3.2.2](https://arxiv.org/pdf/2609.19969#page=20) 描述两类近似重放。[DeepInfer 部署说明](https://github.com/deepseek-ai/DeepInfer/blob/main/doc/inference_deployment_qa.md#swa-kv-cache) 和 [cache_engine.py](https://github.com/deepseek-ai/DeepInfer/blob/main/deepinfer/worker/cache_engine.py) 区分跨请求快照与 P/D 交接时的完整运行时状态。
- 控制面借用 [CANN TwoStage 的首 token 交接协议](https://github.com/cann-framework/cann-deepinfer-recipe/pull/424)，数据面假设 D 拉取。图中各步表示机制顺序，实际耗时与槽位大小取决于部署配置。
