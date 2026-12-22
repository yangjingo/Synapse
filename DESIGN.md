---
version: alpha
name: Synapse Warm Minimal Research
description: A technical illustration design system for Tech Blog, YJ Paper, and Talk Slides.
omitted:
  - section: rounded
    reason: Shapes follow the component role. Corner radii scale with the finished figure.
colors:
  primary: "#F9E5D2"
  canvas: "#FFFFFF"
  surface: "#F9F8F3"
  module: "#EDEDE4"
  coordinator: "#E9EBEF"
  storage: "#EEEFDF"
  ink: "#30302D"
  outline: "#99998F"
typography:
  component-name:
    fontFamily: "system-ui, sans-serif"
    fontSize: 14px
    fontWeight: 600
  edge-label:
    fontFamily: "system-ui, sans-serif"
    fontSize: 12px
    fontWeight: 400
  state-label:
    fontFamily: "system-ui, sans-serif"
    fontSize: 11px
    fontWeight: 400
spacing:
  body-width: 700px
  narrow-preview: 360px
  node-inline-min: 12px
  node-inline-max: 16px
  node-block-min: 10px
  node-block-max: 14px
  within-group-min: 16px
  within-group-max: 22px
  between-groups-min: 36px
  between-groups-max: 52px
  edge-label-gap-min: 6px
  edge-label-gap-max: 10px
components:
  figure-canvas:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
  figure-panel:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
  standard-node:
    backgroundColor: "{colors.module}"
    textColor: "{colors.ink}"
    typography: "{typography.component-name}"
  coordinator-node:
    backgroundColor: "{colors.coordinator}"
    textColor: "{colors.ink}"
    typography: "{typography.component-name}"
  compute-node:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.ink}"
    typography: "{typography.component-name}"
  storage-node:
    backgroundColor: "{colors.storage}"
    textColor: "{colors.ink}"
    typography: "{typography.component-name}"
  decision-node:
    backgroundColor: "{colors.module}"
    textColor: "{colors.ink}"
    typography: "{typography.state-label}"
---

# Synapse · Warm Minimal Research

## Overview

Design technical illustrations for engineers who need to understand a system, follow its execution, or interpret measured results. Give each figure one question to answer and a clear path from input through the central relationship to the result. Reuse the same request, token, or state when moving from an overview to a detail view. Preserve terminology and alignment across the two views.

Use editable SVG or deterministic HTML for complex architecture, operators, formulas, quantitative charts, and precise redraws. Use Codex ImageGen for static conceptual illustrations and visual restyling. Deliver the finished figure with its editable source or with the reusable prompt and reference material.

## Colors

| Token | Role |
| --- | --- |
| `canvas` / `surface` | Use pure white (`#FFFFFF`) for the page and figure canvas. Keep the existing panel and module fills. |
| `module` | Standard modules and decision nodes. |
| `coordinator` | Schedulers or shared coordination layers that need a distinct treatment. |
| `primary` | Compute units that readers need to identify separately. |
| `storage` | Caches, buffers, and persistent state. |
| `ink` / `outline` | Deep gray labels and warm gray outlines. Darken important connectors when the displayed background calls for more contrast. |

Reserve `outline` for separators and outlines that carry no essential information on their own. Use `ink` for essential connectors and markers unless a lighter stroke still meets 3:1 against adjacent fills. Target at least 4.5:1 for the small labels. Keep role fills consistent across related figures. Reinforce color with position, shape, line style, or a short label. To highlight a step, strengthen its outline or related edges while preserving the role fill. Include legend entries only for styles that appear in the figure and need an explanation.

## Typography

Set node labels in deep gray sans serif. At a display width of roughly 700 CSS px, start with 14–15 px at weight 600 for component names, 11.5–12.5 px for actions and edge labels, and 11–12 px for short states and ticks. Give group headings a distinct level. Align peer nodes and use consistent type sizes and weights. Aim for two lines per node and move explanations to the caption.

Convert SVG text and arrow dimensions using `target CSS pixels × viewBox width ÷ displayed width`. When using fixed-size SVG markers, check that `refX` and `refY` place the visible arrow tip on the receiving port.

## Layout

Start at 16:9 for landscape figures. Adjust the aspect ratio to fit the medium and labels, with outer margins of roughly 4% of the figure width. Place the outer boundaries and alignment grid and reserve routing lanes before sizing nodes around their text. Leave more space between groups than within them. When space runs out, cut repeated copy, wrap labels, or split the figure.

| Figure type | Reading order and alignment |
| --- | --- |
| Architecture | Group by instance or process, put the entry at the top or left, and draw each shared resource once. |
| Flowchart | Run the main path along one axis and place conditional branches to the side. |
| Sequence | Arrange participants across the figure and let time run down the page. Attach events to lifelines or activation bars. State whether vertical position represents event order or measured time. |
| Comparison | Align shared inputs, objects, and events. Use comparable axes and units for quantitative comparisons. |
| Data flow or state | Identify producers, consumers, and state boundaries. Use bands for continuous ranges and points for discrete checkpoints. |
| Evidence chart | Plot the source data and preserve the axes, units, baselines, and experimental conditions. |

### Align multi-instance diagrams

Give each repeated stack the same row centers. Reserve a column for each communication lane, sized for its longest label and clearance on both sides. For similar three-stack diagrams, start with nodes at 80% of the instance width, vertical gaps at 1.2 times the node height, and dense communication lanes at 55% of the instance width. Adjust for text and actual topology. Align only comparable roles across different stacks.

Span shared pools across their consumers. Align internal tiers with the inner nodes and route direct access around intervening tiers. Place the legend in unused space. For a dense grid, try 20 / 16 / 14 / 11.5 CSS px for figure title, group titles, nodes and protocols. Emphasize titles and keep repeated nodes at regular weight.

### Display sizes

| Destination | What to check |
| --- | --- |
| Blog at about 700 CSS px | Read component labels, edge labels, and tick marks in place. |
| Narrow screen at about 360 CSS px | Keep the whole figure in view. If shrinking makes labels unclear, use a simplified view or link to a readable full-size version. |
| Paper or slides | Inspect the final paper column or presentation viewport. Use displayed sizes for labels and markers. |

## Elevation & Depth

Use light fills, fine outlines, and space between groups to convey hierarchy. Establish reading order through position and connections. Avoid shadows, gradients, highlights, and decorative textures.

## Shapes

| Shape | Meaning |
| --- | --- |
| Rounded rectangle | Module, scheduling, or compute node. Align nodes at the same level to a common baseline. |
| Ellipse | Individual cache or persistent state. |
| Long capsule | Shared storage tier within a pool. |
| Diamond | Choice or decision. Label the conditions on outgoing edges. |
| Thin-outline container | Instance, subsystem, or repeated group. A dashed outline may mark a conditional group. |
| Open arrowhead | A directed relationship. Place the tip at the receiving port and represent one relationship per edge. |

## Voice & Content Strategy

Use short English labels. Preserve implementation names, capitalization, formula notation, dimensions, numeric values, and units. In the caption, tell readers where to look, state the conditions, and cite the source. Cite the source figure number or implementation location for redraws. For conceptual diagrams derived from prose, identify the material they are based on. Add alt text that describes the visible figure.

## Components

| Edge type | Treatment |
| --- | --- |
| Control call | Thin neutral solid line. Start at 1.0–1.2 px at roughly 700 CSS px display width. |
| Payload | Slightly heavier solid line. Start at 1.5–1.8 px. Darken the main path when it needs emphasis. |
| ACK or response | Neutral dashed line in a dedicated return lane. |
| Conditional path | Lighter dashed line with a short label naming the trigger. |

Route architecture edges horizontally, vertically, or with right-angle bends. Use top and bottom ports for vertical handoffs and opposing side ports for cross-instance handoffs. Give parallel edges separate ports and lanes. Keep labels next to their edges and clear of arrowheads, corners, and crossings.

Use small rounded bends where space permits. Prefer labels to the right of vertical runs or above horizontal runs. A long unbranched segment may break around a centered label. Reserve double-ended arrows for symmetric relations. If dashes encode control metadata, use explicit labels and a legend to distinguish replies and optional paths.

### Worked example: cache read

Use `standard-node` for **Worker** and `storage-node` for **Cache**. Put both on one row with two parallel lanes between their facing sides. Draw `Read request` from Worker to Cache using the control line. Draw `Cached payload` from Cache to Worker using the payload line. Use distinct port heights and position each label next to its lane. The reader should be able to trace both directions without relying on color.

## Do's and Don'ts

- Pin the paper, implementation, or runtime evidence before drawing a precise figure. Record each node's ID, name, role, group, shape, fill, and source. Record each edge's source and destination ports, direction, payload, condition, line style, and source. Verify the direction of the request that initiates a pull and the direction of the payload as separate edges.
- Before redrawing, extract the original topology, groups, reading order, and alignment. Verify relationships against the technical source. Explain documented corrections in the caption.
- Use `Group × N` only for contiguous, equivalent layers. Check the layers per group, repeat count, index range, and special layers outside the group. Then trace execution order, skip connections, and dependencies between groups.
- Give ImageGen the figure question, source image and version, node and edge tables, target display size, repetition counts, and exact labels. Specify which visual changes are allowed. Keep unlisted nodes, edges, and explanatory text out of the figure.
- Review the finished file node by node and edge by edge against the evidence. Check topology, direction, counts, and fidelity to the original. Inspect port placement, routes, and labels for overlaps or occlusion. Verify that readers can trace the caption to the source.
- Open the final file at native size and at the applicable display sizes above. Correct clipping, unreadable labels, or unverified relationships and repeat the checks.

### ImageGen prompt template

```text
Answer [one reading question] for [medium and display size].
Use Warm Minimal Research on a pure white (#FFFFFF) canvas. Follow [node table] and [edge table].
Preserve [source and version, original topology, exact labels, formulas and units].
Draw the main path [input to output] with orthogonal edges and arrows on the receiving ports.
Use [group count, layer ranges and exceptions] where units repeat.
Limit visual changes to [allowed changes]. Keep other nodes, edges and copy outside the figure.
```

### Validation scope

A token lint checks the document structure and token references. A rendered preview checks the actual appearance. Reviewing the source and the final figure checks engineering accuracy. Use all three where they apply.

### Sources

Drawn from the [Synapse illustration guidelines merged in PR #24](https://github.com/yangjingo/Synapse/blob/9ad8be024638972952c9f98be74ca9873f6f2d3d/skills/synapse-tech-blog/references/image.md) and structured according to the [Google Labs DESIGN.md alpha specification](https://github.com/google-labs-code/design.md/blob/main/docs/spec.md). YAML font sizes are starting points within the ranges given above.

The display-size checks and worked example draw on the documentation patterns in VoltAgent's collection, including its [Anthropic analysis](https://github.com/VoltAgent/awesome-design-md/blob/main/design-md/anthropic/DESIGN.md), [Linear analysis](https://github.com/VoltAgent/awesome-design-md/blob/main/design-md/linear.app/DESIGN.md), and [Vercel analysis](https://github.com/VoltAgent/awesome-design-md/blob/main/design-md/vercel/DESIGN.md). The contrast targets follow [WCAG 2.2 text contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) and [non-text contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html).
