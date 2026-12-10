# Evidence boundary and reproduction notes

## Scope

This example synthesizes the CANN developer-community article published in December 2026 with the public DeepInfer repository snapshot at commit `f894829c56c72ac9cfc5ecae95fbe3583c9b0e60` (2026-12-10). The article's measurements and implementation details remain attributed to that article unless a public code or documentation link below independently supports them.

## Primary source

- [CANN developer-community article](https://cann.csdn.net/6b12824b40858c2d88202097.html)
  - Reports 8 × Ascend 950DT, Batch Size = 1, approximately one-million-token context, AgentX Benchmark.
  - Reports P90 TPOT 1.65 ms/token, derived single-user speed 605 token/s, theoretical step 3.51 and one decode round around 5.79 ms.
  - Reports a separate pure-text long-generation result: 11.0 s and 623.5 token/s.
  - Describes six optimizations: eight-card role split, MegaKernel, in-kernel communication, device-side launch optimization in graph replay, NOTALLOC_KEEP for low-reuse weights, and framework scheduling/CPU affinity.

## Metric interpretation

1. (1 / 1.65	ext{ ms} approx 606.1) token/s using the displayed TPOT. The article reports 605 token/s, plausibly from an unrounded underlying TPOT; raw precision is not published.
2. (1.65	ext{ ms} 	imes 3.51 approx 5.79	ext{ ms}). The round latency is mathematically derived from the displayed TPOT and theoretical step, not an independent measurement.
3. (623.5) token/s belongs to a separate pure-text long-generation test and must not be mixed with the AgentX P90 result.
4. The theoretical step follows the fixed-acceptance approximation (1 + n p): (1 + 5 	imes 0.502 = 3.51), versus (1 + 3 	imes 0.75 = 3.25). DeepInfer's public Q&A describes variable-length DSpark verification using position-dependent confidence predictions, so the fixed-acceptance number is a benchmark normalization, not a universal runtime step length.
5. Taking the reciprocal of P90 latency is a conservative speed proxy; it is not the same statistic as a directly measured P90 throughput distribution.

## Public-code checks at the pinned DeepInfer commit

- [README](https://github.com/deepseek-ai/DeepInfer/blob/f894829c56c72ac9cfc5ecae95fbe3583c9b0e60/README.md) lists the 2026-11-28 Ascend 950DT update: fused attention, Mega Gate, Mega-MHC, FP8 einsum output, native DeepSelect, batch-invariant inference, deterministic sampling, UDMA EPLB shuffling, HugePages KV allocation, target-sampling/verification device graphs, pinned-host I/O and asynchronous scheduling.
- [Inference deployment Q&A](https://github.com/deepseek-ai/DeepInfer/blob/f894829c56c72ac9cfc5ecae95fbe3583c9b0e60/doc/inference_deployment_qa.md) describes production prefill EP/DP groups of 2–8 and decode EP/DP groups of 64–128; it says TP is not used when the model fits in memory and the latency SLA can be met without it. This is a different operating point from the article's single-user TP=8 configuration.
- [MoE runtime](https://github.com/deepseek-ai/DeepInfer/blob/f894829c56c72ac9cfc5ecae95fbe3583c9b0e60/deepinfer/model_executor/models/v4_modules/mlp.py#L190-L270) exposes `deep_gemm.fp8_fp4_mega_moe` / `bf16_mega_moe`, EP buffers and a `SymmBuffer`. This does not prove that the article's full Cube/Vector MegaKernel or exact in-kernel reduction protocol is identical to the public Mega MoE path.
- [TargetSamplingCudaGraphRunner](https://github.com/deepseek-ai/DeepInfer/blob/f894829c56c72ac9cfc5ecae95fbe3583c9b0e60/deepinfer/worker/target_sampling_cuda_graph_runner.py#L33-L137) captures norm/matmul, host-bitmask application and verification in a graph, and uses pinned host buffers. This confirms graph-backed target sampling, not every Ascend device-side kernel-chain optimization described in the article.
- [KV-cache store](https://github.com/deepseek-ai/DeepInfer/blob/f894829c56c72ac9cfc5ecae95fbe3583c9b0e60/deepinfer/model_executor/layers/tilelang_ops/asc/store_kv_cache.py#L410-L436) and [fused transform](https://github.com/deepseek-ai/DeepInfer/blob/f894829c56c72ac9cfc5ecae95fbe3583c9b0e60/deepinfer/model_executor/layers/tilelang_ops/asc/fused_transform.py#L360-L390) use `l2_cache_ctrl="NOTALLOC_KEEP"` in visible KV-cache / activation-copy paths. These call sites do not independently verify the article's use of the same policy for routed-expert and attention weights.
- [CPU binding](https://github.com/deepseek-ai/DeepInfer/blob/f894829c56c72ac9cfc5ecae95fbe3583c9b0e60/deepinfer/utils.py#L75-L100) and [device CPU partitioning](https://github.com/deepseek-ai/DeepInfer/blob/f894829c56c72ac9cfc5ecae95fbe3583c9b0e60/deep_cluster/topology/cpu.py) show per-device CPU partitioning and affinity/NUMA support. The exact thread roles and measured jitter reduction in the article still require runtime traces.
- [Ascend C L2 Cache Mode documentation](https://asc.gitcode.com/guide/operator_practice/simd_operator_optimization/memory_access/l2_cache_mode_config.html) defines NOTALLOC_KEEP as bypassing L2 allocation while retaining the state of existing Cache Lines. [TileLang copy API](https://www.tilelang.com/autoapi/tilelang/ascend/language/copy_op/index.html) exposes the `l2_cache_ctrl` parameter.

## Claims that remain article-reported or unverified

- Exact rank-to-pair mapping, per-layer TP layout, and odd/even Indexer/QKV schedule.
- The exact MegaKernel fusion boundary, Cube/Vector instruction schedule, occupancy and register/UB usage.
- The symmetric-memory ready/read_done protocol and fixed-order reduction implementation.
- The specific Ascend device-side kernel-launch chain used by graph replay.
- NOTALLOC_KEEP applied specifically to FP4 routed-expert and FP8 attention weight transfers.
- The precise host-thread affinity map and its measured impact on per-rank skew.
- The 605 token/s benchmark's raw per-request samples, TPOT aggregation, AgentX version, exact input/output lengths, warmup, repetitions, firmware and CANN versions.

## Reproduction checklist

- Freeze model checkpoint, tokenizer, CANN/driver/firmware, compiler, host CPU topology, NUMA placement, card interconnect and clock/power mode.
- Publish the AgentX workload version, exact prompt/output token lengths, concurrency, tool-call composition, warmup, repetitions and P90 calculation.
- Report fixed acceptance and dynamic DSpark separately. Include per-position acceptance rates, verified length, accepted length and actual output tokens per decode round.
- Capture per-rank forward, Indexer, Send/Recv, reduction, graph replay, sampling, CPU schedule and enqueue timestamps; report GPU idle gaps and rank skew.
- Run one-variable-at-a-time ablations for TP vs EP, MegaKernel vs multi-stream, in-kernel communication vs standalone reduction, graph replay vs eager, cache policy on/off, and affinity/scheduler changes.
- Report TTFT, P50/P90/P99 TPOT, whole-request throughput, peak memory and stability duration. A single P90 TPOT value is not a complete deployment benchmark.
