// Replace the article content in whyj-theater-blog.html, keeping the layout module.
var TITLE = 'CED 的窗口由谁重放？';
var META = 'Why.J   /   AI INFRA     ·     DEEPINFER';
var LEAD = 'Decoder SWA Replay 发生在哪个实例上？D 每生成一个 token，都得把前面的 128 个位置再算一遍吗？';

const handoffSteps = [
  ['P 查找前缀', '3FS 命中了 128K 历史的 Main KV 和 Indexer K。Host 上的 Encoder SWA 快照已过期。'],
  ['P 补 Encoder 窗口', 'P 复用历史全局块，重放命中前缀末尾的 128 个位置补齐局部窗口，并处理 512 个新位置。'],
  ['P 建 Decoder 窗口', 'P 从第 20 层的输出投影出后半模型的全局 KV，只把输入末尾的 128 个位置送入后 20 层。'],
  ['P 交出首 token', 'P 用最后一个输入位置的输出采样 t₀。现在有了 t₀ 的 ID，模型还没读过 t₀。'],
  ['D 拉取 KV 和窗口', 'D 收到全局块和两组窗口。待 D 确认读完，P 才能解除这次传输对源槽位的占用。'],
  ['D 读 t₀，采样 t₁', 't₀ 首次进入模型。D 使用交接来的窗口，跑完 40 层，把 t₀ 写入窗口并采样 t₁。'],
  ['D 读 t₁，采样 t₂', 'D 只处理 t₁ 这一个位置。每层窗口保留 127 项，移出最旧的一项，再写入一项。']
];

var SECTIONS = [
  {
    id: 'two-boundaries',
    heading: 'Decoder 在模型里，D 在部署图里',
    bodyHTML: '<p>以 DeepSeek-V4.1-Flash 为例，前 20 层是 Encoder，后 20 层是 Decoder。这里的预填充实例 P 和解码实例 D 各有完整的 40 层。</p><p><strong>先看 P 采样出首个 token t₀ 的那一刻。D 接手时，缓存里已经有 t₀ 的 KV 了吗？</strong></p>'
  },
  {
    id: 'ced-handoff',
    caption: 'Figure 1 · From a prefix hit to the second decode step',
    description: '机制示意。128K 历史加 512 个新位置，D 无现成前缀，关闭投机解码。每层按 128 个逻辑位置展示，动画不表示耗时。',
    source: 'https://arxiv.org/pdf/2609.19969#page=20',
    sourceLabel: '论文 §3.2.2',
    walkthrough: handoffSteps.map(([label, detail], i) => ({
      label, detail, diagram: (width, motion) => drawHandoff(i, width, motion)
    }))
  },
  {
    id: 'windows',
    heading: '两次重放，取的是两段不同的 128',
    bodyHTML: '<p>第一次从历史末尾取。前缀命中了 131,072 个位置，Encoder SWA 没命中。P 从位置 130,944 开始近似重建这组窗口，旧的全局块保持原样。若快照可用，就能省下这次重放。</p><p>第二次从整段输入末尾取。拼入 512 个新位置后，P 从位置 131,456 开始，让末尾 128 个位置跑完后 20 层。<strong>即使 Encoder 快照命中，P 仍要为 Decoder 建窗。</strong> 这两段重放都发生在预填充阶段。</p>'
  },
  {
    id: 'next-position',
    heading: 'D 已经有了窗口，还差 t₀ 的前向计算',
    bodyHTML: '<p>P 交接的 KV 到位置 131,583 为止。t₀ 是 P 对位置 131,584 的预测，D 把它送进模型后，才写入这个位置的状态。每层注意力都能读到旧窗口，但只有这一个新位置需要经过 40 层。</p><p>核对交接时，可以分开查两个值。首 token 的 ID 到了吗？缓存已经写到了哪个位置？</p>'
  },
  {
    id: 'sources',
    heading: '实现与假设',
    bodyHTML: '<p>模型分层与近似重放见 <a href="https://arxiv.org/pdf/2609.19969">DeepSeek-V4.1-Flash</a> §2 和 §3.2.2。前缀复用依据 <a href="https://github.com/deepseek-ai/DeepInfer/blob/main/doc/inference_deployment_qa.md#swa-kv-cache">DeepInfer 部署说明</a>。<a href="https://github.com/deepseek-ai/DeepInfer/blob/main/deepinfer/worker/cache_engine.py">运行时状态复制</a>还包含跨请求快照省略的窗口和压缩状态。</p><p>本例借用 <a href="https://github.com/cann-framework/cann-deepinfer-recipe/pull/424">CANN TwoStage 的首 token 交接协议</a>说明控制消息，假设 D 主动读取数据。这里将模型机制和接口放在同一条示例请求中，实际槽位大小还取决于引擎配置。</p>'
  }
];

// Each frame derives from its index. The two rows and layer coordinates stay fixed.
function drawHandoff(step, width, motion) {
  const w = Math.max(250, Math.floor(width));
  const compact = w < 520;
  const mid = w / 2;
  const ink = '#30302D', muted = '#625F56', idle = '#EAE9E4';
  const compute = '#396EB1', cached = '#27806B', replay = '#C45A20';
  const parts = [];
  const prompt = 131072 + 512;
  function text(x, y, value, size = 13, anchor = 'middle', color = ink, weight = 400) {
    parts.push(`<text x="${x}" y="${y}" font-size="${size}" fill="${color}" font-weight="${weight}" text-anchor="${anchor}">${value}</text>`);
  }
  function box(x, y, width, height, color, delay = null) {
    const pulse = motion && delay !== null
      ? `<animate attributeName="width" from="0" to="${width}" begin="${delay}ms" dur="175ms" fill="freeze"/>`
      : '';
    parts.push(`<rect x="${x}" y="${y}" width="${pulse ? 0 : width}" height="${height}" rx="${Math.min(3, width / 4)}" fill="${color}">${pulse}</rect>`);
  }
  function bars(x, y, span, count, color, delay = null) {
    const gap = Math.min(2, span / count / 4);
    const unit = (span + gap) / count;
    for (let i = 0; i < count; i++) {
      box(x + i * unit, y, unit - gap, 16, color, delay === null ? null : delay + i * 16);
    }
  }
  function arrow(a, b, y, color, dashed = false, start = 0) {
    const tail = b - Math.sign(b - a) * 6;
    const dash = dashed ? 'stroke-dasharray="4 4"' : '';
    parts.push(`<path d="M${a} ${y}H${b}" stroke="${color}" stroke-width="1.5" ${dash}/>
      <path d="M${tail} ${y - 4}L${b} ${y}L${tail} ${y + 4}" stroke="${color}" stroke-width="1.5" fill="none"/>`);
    if (motion) parts.push(`<circle r="3.5" fill="${color}" visibility="hidden" cy="${y}">
      <set attributeName="visibility" to="visible" begin="${start}ms" dur="450ms"/>
      <animate attributeName="cx" from="${a}" to="${b}" begin="${start}ms" dur="450ms"/></circle>`);
  }
  function title(left, right) {
    text(2, 191, left, 14, 'start', ink, 600);
    text(w - 2, 191, right, 12, 'end', muted);
  }
  function lane(y, left, right, label, detail, color, reverse = false, dashed = false, start = 0) {
    const side = compact ? 49 : 92;
    text(2, y + 4, left, compact ? 12 : 14, 'start');
    text(w - 2, y + 4, right, compact ? 12 : 14, 'end');
    arrow(reverse ? w - side : side, reverse ? side : w - side, y, color, dashed, start);
    text(mid, y - 11, label, compact ? 12 : 13);
    if (detail) text(mid, y + 18, detail, 12, 'middle', muted);
  }
  const legend = [[compute, '本步计算'], [cached, '已有状态'], [replay, '重放']];
  legend.forEach(([color, label], i) => {
    const x = 2 + i * (compact ? 81 : 98);
    box(x, 4, 10, 10, color);
    text(x + 15, 14, label, 12, 'start');
  });
  if (!compact) text(w - 2, 14, '每行一个实例 · 每格一层', 12, 'end', muted);
  const offset = compact ? 24 : 76;
  const gap = compact ? 16 : 32;
  const span = (w - offset - gap - 2) / 2;
  text(offset + span / 2, 44, 'Encoder · 1–20', compact ? 12 : 14);
  text(w - span / 2 - 2, 44, 'Decoder · 21–40', compact ? 12 : 14);
  const pNote = step > 4 ? ['已交接', '已交接'] : [
    step ? '640 个位置' : '等前缀', step > 1 ? '末尾 128' : '等第 20 层'
  ];
  const dNote = ['等待', '等待', '等待', '等 KV', '窗口就绪', '只算 t₀', '只算 t₁'][step];
  for (const row of [0, 1]) {
    const y = 55 + 56 * row;
    text(2, y + 13, row ? (compact ? 'D' : 'D · 解码') : (compact ? 'P' : 'P · 预填充'), 13, 'start', ink, 600);
    for (const col of [0, 1]) {
      const active = row ? step >= 5 : step === col + 1;
      const ready = row ? step === 4 : step > col + 1 && step <= 4;
      const color = active ? (!row && col ? replay : compute) : (ready ? cached : idle);
      const x = offset + col * (span + gap);
      const delay = row && col ? 320 : 0;
      bars(x, y, span, 20, color, active ? delay : null);
      text(x + span / 2, y + 34, row ? dNote : pNote[col], compact ? 12 : 13, 'middle', active ? ink : muted);
    }
  }
  box(1, 161, w - 2, 1, '#DEDAD0');

  if (step === 0) {
    title('前缀查找', '128K 历史');
    lane(244, '3FS', 'P', 'Main KV + Indexer K', '经 Host 载入 1,024 个块', cached);
    text(2, 323, 'Host', 13, 'start');
    text(w - 2, 323, 'P', 13, 'end');
    text(mid, 306, 'Encoder SWA 未命中', 13);
    parts.push(`<path d="M48 319H${mid - 11}M${mid + 11} 319H${w - 48}" stroke="${muted}" stroke-dasharray="4 4"/>`);
    text(mid, 325, '×', 18, 'middle', replay);
    text(mid, 342, 'P 回退一个块，准备补窗', 12, 'middle', muted);
    text(mid, 396, '一个逻辑块覆盖 128 个位置', 12, 'middle', muted);
  } else if (step === 1) {
    title('P · 前 20 层', '128 + 512 = 640');
    const offset = compact ? 63 : 88, col = (w - offset) / 3;
    const data = [
      ['旧前缀', '130,944', '复用', '复用', '跳过'],
      ['历史末尾', '128', '只读', '只读', '补窗'],
      ['新输入', '512', '新增', '新增', '滑动更新']
    ];
    ['Main KV', 'Indexer K', 'SWA'].forEach((v, i) => text(2, 279 + i * 40, v, compact ? 12 : 14, 'start'));
    data.forEach(([name, count, ...states], j) => {
      const x = offset + j * col;
      text(x + col / 2, 222, name, 12);
      text(x + col / 2, 242, count, 12, 'middle', muted);
      states.forEach((v, i) => {
        const fill = j === 2 ? '#E7EFF9' : i < 2 ? '#E2F1EB' : j === 1 ? '#F9E5D2' : '#F5F4F0';
        box(x + 2, 258 + i * 40, col - 4, 33, fill);
        text(x + col / 2, 279 + i * 40, v, compact ? 12 : 14);
      });
    });
    text(mid, 399, '重放区间 [130,944, 131,072) · 非等比', 12, 'middle', muted);
  } else if (step === 2) {
    title('P · 第 20 层输出 H₂₀', '512 个新位置');
    const unit = Math.min(w * .035, 18);
    bars(mid - 8 * unit, 214, 12 * unit - 1, 12, compute);
    bars(mid + 4 * unit, 214, 4 * unit, 4, replay);
    for (const sign of [-1, 1]) {
      const global = sign === -1;
      const x = mid + sign * w / 4, from = mid + sign * 6 * unit;
      const color = global ? compute : replay;
      parts.push(`<path d="M${from} 235V245H${x}V259m-4 -6l4 6 4 -6" fill="none" stroke="${color}" stroke-width="1.6"/>`);
      text(x, 280, global ? '全部 512 个位置' : '末尾 128 个位置', compact ? 12 : 14);
      text(x, 301, global ? '投影生成' : '跑后 20 层', 12, 'middle', muted);
      bars(x - w * .2, 318, w * .4, global ? 12 : 20, global ? cached : replay, 0);
      text(x, 358, global ? 'Main KV + Indexer K' : 'Decoder SWA', compact ? 12 : 14);
      text(x, 380, global ? '增补全局块' : '末位采样 t₀', 12, 'middle', muted);
    }
  } else if (step === 3) {
    title('控制面 · P 经 Router 交接', 'TwoStage');
    lane(245, 'P', 'D', 't₀ 的 ID 与传输参数', 'D 分配本地槽位', compute);
    text(mid, 302, 'P 端此刻的缓存边界', 13);
    bars(3, 321, w * .68, 16, cached);
    box(w * .73, 317, w * .26, 24, '#E7EFF9');
    text(w * .86, 334, 't₀', 14);
    text(w * .34, 363, '已有 KV 至 131,583', 12);
    text(w * .86, 363, '尚无 KV', 12);
  } else if (step === 4) {
    title('数据面 · D 发起读取', 'D 无已有前缀');
    lane(232, 'P', 'D', '校验布局后请求读取', '', muted, true);
    lane(278, 'P', 'D', 'Main KV + Indexer K', '1,028 个逻辑块', cached, false, false, 400);
    lane(338, 'P', 'D', '两组 SWA 和 C2 状态', '前后各 20 层的窗口', cached, false, false, 400);
    lane(392, 'P', 'D', '确认读完', '', muted, true, true, 850);
  } else {
    const input = step === 5 ? 't₀' : 't₁', output = step === 5 ? 't₁' : 't₂';
    const pos = prompt + step - 5;
    const number = n => n.toLocaleString('en-US');
    title('D · 第 ' + (step - 4) + ' 步', '重放 0 个位置');
    lane(237, input, output, '一个位置跑完 40 层', '采样下一个 token', compute);
    text(2, 293, '每层 SWA', 13, 'start');
    text(w - 2, 293, '窗口前移 1 位', 12, 'end', muted);
    const span = w - 49, x = 47, side = Math.max(52, span * .22);
    ['更新前', '更新后'].forEach((name, i) => {
      const y = 305 + 39 * i;
      text(2, y + 20, name, 12, 'start');
      box(x + side, y, span - 2 * side - 4, 31, '#E2F1EB');
      text(x + span / 2 - 2, y + 20, '保留 127 项', 12);
    });
    box(x, 305, side - 4, 31, idle);
    text(x + side / 2 - 2, 325, number(pos - 128), 12);
    text(x + side / 2 - 2, 364, '移出', 12, 'middle', muted);
    box(w - side - 2, 344, side, 31, '#E7EFF9');
    text(w - side / 2 - 2, 325, '写入', 12, 'middle', muted);
    text(w - side / 2 - 2, 364, input, 14);
    text(mid, 401, '窗口 [' + number(pos - 127) + ', ' + number(pos + 1) + ')', 12, 'middle', muted);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} 414" role="img"
    aria-label="${handoffSteps[step][0]}" font-family="Inter, Segoe UI, Microsoft YaHei, sans-serif"
    style="display:block;width:100%;height:auto;font-variant-numeric:tabular-nums">
    <rect width="${w}" height="414" fill="#fff"/>${parts.join('')}</svg>`;
}
