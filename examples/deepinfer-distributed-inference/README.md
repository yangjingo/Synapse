# DeepInfer Distributed Inference Architecture · V2

> **Shared thesis:** Router decides where a request goes. P/D coordinates the compute stages. KV Transfer hands off KV state within one request. KV Pooling reuses state across requests.

This directory tracks the DeepInfer distributed-inference architecture article and slide deck authored with the Synapse `synapse-tech-blog` and `synapse-talk-slides` workflows.

## Scope

The Blog and Slides use one argument, one terminology set, and one source baseline:

1. **Router — request routing:** PrefixMatch supplies prefix-hit context; quota-aware load balancing selects the execution instance.
2. **P/D — stage orchestration:** Prefill and Decode cooperate on one request while preserving the request lifecycle.
3. **KV Transfer — request-scoped handoff:** the Prefill side hands live KV / State to Decode.
4. **KV Pooling — cross-request reuse:** complete prefix blocks are stored and reused through the shared KV Store.

The article follows the request path through these four responsibilities. It separates system topology, request workflow, and resource lifecycle into different figures instead of combining every relation into one diagram.

## Review artifacts

The V2 authoring package currently contains:

- Why.J Theater Blog HTML: 11 sections, 12 inline SVG figures.
- Why.J Theater Slides HTML: 16 pages, 12 inline SVG figures.
- Markdown article source.
- 12 editable SVG figure sources, including the startup design / implementation comparison.
- README and validation metadata.

The final HTML and SVG bundle is maintained in the authoring workspace for this review cycle. This tracking PR adds the project record and acceptance checklist; it does not yet copy the generated HTML / SVG bundle into this repository.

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

The 12 figures follow the current Synapse Warm Minimal Technical Diagram rules:

- Canvas: `#EEEDE4`; content: `#F9F8F3`.
- Ordinary node: `#EDEDE4`; primary node: `#DBD9CF`.
- Borders, control lines, and ACK: `#99998F`.
- KV payload emphasis: muted vermilion `#9C3526`.
- Open arrows, orthogonal routing, short English labels, no gradients / shadows / decorative icons.
- Blog and Slides embed the same corresponding SVG sources.

## Acceptance checklist

- [x] Establish one four-module thesis shared by Blog and Slides.
- [x] Pin the main design baseline and PD1130 implementation snapshot.
- [x] Document the two startup design / implementation review items without claiming confirmed runtime failures.
- [x] Redraw 12 figures in the Synapse Warm Minimal visual system.
- [x] Raster-check the SVG figures at 700px article width.
- [x] Check duplicate HTML IDs and broken in-page anchors.
- [ ] Fix and verify any remaining slide-source placeholders before publishing.
- [ ] Run a browser review of Blog and Slides at desktop and narrow-screen sizes.
- [ ] Copy the final HTML, Markdown, and editable SVG sources into this example directory.
- [ ] Re-run Synapse structural / content validators and record their results here.

## Validation boundary

The current authoring pass rasterized all 12 SVGs at 700px width and checked HTML IDs and in-page anchors. Full browser validation was not completed in the authoring environment. No NPU / Mooncake performance gain or end-to-end runtime acceptance result is claimed.
