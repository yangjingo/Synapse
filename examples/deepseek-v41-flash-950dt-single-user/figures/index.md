# Figure Index

Seven editable SVG figures. All diagrams use the Synapse Warm Minimal Technical Diagram palette: ivory canvas `#EEEDE4`, paper `#F9F8F3`, warm-gray borders, dark-gray labels, and restrained muted-green/orange emphasis. Figures are deterministic, hand-authored SVGs rather than raster image generation.

## Figure 1 — Metric boundary

![Figure 1](./figure-01-metric-boundary.svg)

> Shows that 605 token/s is derived from P90 TPOT, 5.79 ms follows from the theoretical step, and 623.5 token/s is a separate pure-text run. Source: CANN article. generated_by: hand-authored SVG; figure_style: Warm Minimal Technical Diagram; fallback: none.

## Figure 2 — Eight-card parallelism

![Figure 2](./figure-02-eight-card-parallelism.svg)

> Separates MoE TP=8 from the four paired Indexer/QKV roles. Exact rank mapping is intentionally not invented. Source: CANN article. generated_by: hand-authored SVG; figure_style: Warm Minimal Technical Diagram; fallback: none.

## Figure 3 — MegaKernel

![Figure 3](./figure-03-megakernel.svg)

> Contrasts coarse multi-stream scheduling with Cube/Vector overlap inside one kernel. Source: CANN article; DeepInfer public Mega MoE code is cited only as related implementation evidence. generated_by: hand-authored SVG; figure_style: Warm Minimal Technical Diagram; fallback: none.

## Figure 4 — In-kernel communication

![Figure 4](./figure-04-in-kernel-communication.svg)

> Distinguishes ready from read_done and shows why buffer reuse must wait for all remote reads. Source: CANN article. generated_by: hand-authored SVG; figure_style: Warm Minimal Technical Diagram; fallback: none.

## Figure 5 — Graph replay

![Figure 5](./figure-05-graph-replay.svg)

> Separates direct-dependency kernel fusion from sequencing writeback-required kernels inside one device launch chain. Source: CANN article; DeepInfer target-sampling graph runner is cited as related public code. generated_by: hand-authored SVG; figure_style: Warm Minimal Technical Diagram; fallback: none.

## Figure 6 — L2 bypass

![Figure 6](./figure-06-l2-cache-bypass.svg)

> Shows the article's weight path and NOTALLOC_KEEP semantics. Public DeepInfer call sites are not misrepresented as expert-weight loads. Source: CANN article and Ascend C documentation. generated_by: hand-authored SVG; figure_style: Warm Minimal Technical Diagram; fallback: none.

## Figure 7 — Host/device scheduling

![Figure 7](./figure-07-host-device-scheduling.svg)

> Shows CPU preparation of N+1 overlapping device work for N, plus per-device affinity as a separate concern. Source: CANN article and DeepInfer public Q&A/code. generated_by: hand-authored SVG; figure_style: Warm Minimal Technical Diagram; fallback: none.

## Render checks

- ViewBox: 1600 × 900 (16:9).
- Intended blog display width: approximately 700 CSS px.
- Text is authored at approximately 22–42 viewBox px to meet the body-width scale.
- SVGs use explicit arrow markers with `markerUnits="userSpaceOnUse"`.
- Before approval, inspect all seven SVGs at original size, 700 px width and 360 px viewport; confirm text containment, line anchoring, no crossings, and no clipping.
