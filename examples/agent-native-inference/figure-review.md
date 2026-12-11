# Figure review · 2026-12-08

All seven images are editable deterministic SVG, using the Warm Minimal palette and English labels. Figure 1 and 6 distinguish forward payload and return notification; Figure 7 keeps residual and KV on Attention side and returns FFN output before advancing. Figure 2 is a logical ownership comparison, not a literal call graph. Figures 3–5 distinguish verified RSInfer mechanisms from Nano-XPU design proposals.

| Image | Basis | Main edge semantics |
| --- | --- | --- |
| fig1 | vLLM EPD/AFD sources in article | E→P feature, P→D KV; A→F activation, F→A output |
| fig2 | vLLM-Ascend platform and DeepInfer platform/vendor build | Component selection and dependencies |
| fig3 | RSInfer change protocol and DS1017 logs | First build vs compatible mutation; independent evaluation |
| fig4 | RFC-0003 | Proposed control, architecture and vendor extension boundaries |
| fig5 | RFC-0003 | Iteration and baseline promotion |
| fig6 | RFC-0003 | Router control, distinct feature/KV payloads and completion notifications |
| fig7 | Qwen3 layer forward and RFC-0003 | A owns residual/KV; FFN output returns to A |

Checked programmatically: SVG node bounds, orthogonal edge segments and anchored endpoints; seven Markdown and HTML image paths match committed SVG names; HTML sections generated from the same Markdown with captions and links; original Why.J Theater template retained. Visual browser rendering (700/360 px), font metrics, offline behavior, full external link and keyboard checks remain unverified in this session. Draft status retained. No device/Agent benchmark claimed.
