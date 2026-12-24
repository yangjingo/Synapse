# DeepInfer Distributed Inference Architecture · V2

> **Shared thesis:** Router decides where a request goes. P/D coordinates the compute stages. KV Transfer hands off KV state within one request. KV Pooling reuses state across requests.

This example tracks the DeepInfer distributed-inference Blog and Slides produced with the Synapse `synapse-tech-blog` and `synapse-talk-slides` workflows.

## Deliverables

- [Why.J Theater Blog HTML](deepinfer-architecture-blog.html) — 11 sections, 12 SVG figures, responsive reading layout.
- [Why.J Theater Slides HTML](deepinfer-architecture-slides.html) — 16 pages, keyboard navigation, 16:9 / 4:3 responsive layouts.
- [Markdown article source](deepinfer-architecture-blog.md).
- [12 editable SVG figures](figures/) — shared by Blog and Slides.
- This README — evidence baseline, engineering review items and acceptance record.

Open either HTML file from this directory after cloning the repository. Both documents load the SVG files through relative paths under `figures/`.

## Shared technical argument

1. **Router — request routing:** PrefixMatch supplies prefix-hit context; quota-aware load balancing selects the execution instance.
2. **P/D — stage orchestration:** Prefill and Decode cooperate on one request while preserving the request lifecycle.
3. **KV Transfer — request-scoped handoff:** the Prefill side hands live KV / State to Decode.
4. **KV Pooling — cross-request reuse:** complete prefix blocks are stored and reused through the shared KV Store.

The article follows the request path through these four responsibilities. It separates system topology, request workflow, and resource lifecycle into different figures instead of combining every relation into one diagram.

## Evidence baseline

| Source | Pinned revision | Role |
| --- | --- | --- |
| `cann-deepinfer-recipe/main` | `2eea906c8aa9ddc1dbfa9b317b0773f154b1405e` | Design-document baseline |
| `cann-deepinfer-recipe/integration/pd-1130` | `a62cefe8860fa25bd27944a8794ac27b10d4b30b` | Inspected implementation snapshot |

Useful source links:

- [REQ-EKV-16 · P/D orchestration and READY gate](https://github.com/cann-framework/cann-deepinfer-recipe/blob/2eea906c8aa9ddc1dbfa9b317b0773f154b1405e/docs/modules/epd-kv-transfer/REQ-EKV-16-pd-orchestration.md)
- [REQ-EKV-01 · KV Transfer and connector startup](https://github.com/cann-framework/cann-deepinfer-recipe/blob/2eea906c8aa9ddc1dbfa9b317b0773f154b1405e/docs/modules/epd-kv-transfer/REQ-EKV-01-kv-transfer.md)
- [PD1130 · EngineCore startup](https://github.com/cann-framework/cann-deepinfer-recipe/blob/a62cefe8860fa25bd27944a8794ac27b10d4b30b/DeepInfer/deepinfer/entrypoints/engine_core.py)
- [PD1130 · LLMEngine startup](https://github.com/cann-framework/cann-deepinfer-recipe/blob/a62cefe8860fa25bd27944a8794ac27b10d4b30b/DeepInfer/deepinfer/engine/llm_engine.py)
- [PD1130 · Worker initialization](https://github.com/cann-framework/cann-deepinfer-recipe/blob/a62cefe8860fa25bd27944a8794ac27b10d4b30b/DeepInfer/deepinfer/worker/base.py)
- [DeepInfer PD1130 integration PR #231](https://github.com/cann-framework/cann-deepinfer-recipe/pull/231)

## Engineering review items

These are source-level design / implementation differences found while comparing the pinned design and PD1130 snapshots. They are **review items, not confirmed runtime failures**.

### 1. READY gate call site

- REQ-EKV-16 requires `ensure_pd_ready()` before READY.
- PD1130 defines the helper and directly tests its checks.
- No explicit invocation was found in the inspected `EngineCore → build_engine → LLMEngine` startup path.
- Follow-up: add a startup integration test proving the gate executes before READY is emitted, including a negative case where a required P/D dependency is absent.

### 2. P/D Worker Connector initialization order

- REQ-EKV-01 places P/D Worker Connector setup after CacheEngine allocation and before model Warmup; Scheduler Connector binding follows Warmup.
- In the inspected PD1130 `LLMEngine.from_engine_args()` path, `warm_up_model()` runs inside construction, while `_init_kv_connector()` is called after the constructor returns.
- `init_kv_store()` initializes the Pool Store client / shared TransferEngine. It is not the P/D `KVConnectorWorker` or Scheduler binding.
- Follow-up: record startup events and test whether the P/D Worker Connector must be available before Warmup and whether any missing dependency must block READY.

## Illustration system

All 12 SVGs are stored as editable source files in `figures/` and shared by both HTML documents.

- Canvas: `#EEEDE4`; content: `#F9F8F3`.
- Ordinary node: `#EDEDE4`; primary node: `#DBD9CF`.
- Borders, control lines, and ACK: `#99998F`.
- KV payload emphasis: muted vermilion `#9C3526`.
- Open arrows, orthogonal routing, short labels, no gradients / shadows / decorative icons.
- Every SVG font-size declaration was reduced by 4px / 4 SVG user units. Other SVG geometry, paths, colors and line styles were preserved.

## Acceptance checklist

- [x] Establish one four-module thesis shared by Blog and Slides.
- [x] Pin the main design baseline and PD1130 implementation snapshot.
- [x] Document the two startup design / implementation review items without claiming confirmed runtime failures.
- [x] Redraw and include 12 SVG source figures.
- [x] Reduce SVG typography by 4px and synchronize the figures in Blog and Slides.
- [x] Add Blog HTML, Slides HTML and Markdown source to this PR.
- [x] Check HTML image paths, duplicate IDs and in-page anchors.
- [ ] Run a browser review of Blog and Slides at desktop and narrow-screen sizes.
- [ ] Re-run Synapse structural / content validators and record their results here.

## Validation boundary

The SVGs were raster-checked at 700px article width. HTML source paths point to the SVG assets in this directory. Structural checks cover the 11-section Blog and 16-page Slides. Full browser validation was not completed in the authoring environment. No NPU / Mooncake performance gain or end-to-end runtime acceptance result is claimed.

## SVG typography scale

The 12 SVG figures use this shared semantic typography scale:

| Role | Font size | Weight |
| --- | ---: | ---: |
| Router, instance and swimlane titles | 30px | 600 |
| Component names | 26px | 600 |
| Compact component names and emphasized states | 21px | 600 |
| Primary connector labels | 29px | 400 |
| Role descriptions and secondary connector labels | 27px | 400 |
| Auxiliary notes | 23px | 400 |

The scale is applied by text role. Geometry, spacing, colors, strokes, arrow routing, and viewBox are unchanged. Blog and Slides reference the same SVG files under `figures/`.

### Non-bold annotation refinement

Non-bold SVG text has been enlarged by +2px while bold titles and component names remain unchanged:

- Primary connector labels: 25px → 27px.
- Role descriptions and secondary connector labels: 23px → 25px.
- Auxiliary notes: 21px → 23px.

Only typography values changed. Diagram geometry, node dimensions, spacing, colors, strokes, arrow routing, and viewBox remain unchanged.

### Component and connector annotation refinement

The non-bold annotations inside components and beside connector lines have received a further +2px increase:

- Compact in-component annotations: 21px → 23px.
- Component descriptions and secondary connector labels: 25px → 27px.
- Primary connector labels: 27px → 29px.
- Auxiliary footnotes remain 23px.

Bold titles and component names remain unchanged. Diagram geometry, node dimensions, spacing, colors, strokes, arrow routing, and viewBox remain unchanged.
