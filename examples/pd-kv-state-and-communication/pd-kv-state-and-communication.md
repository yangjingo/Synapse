# PD 分离之后，Agent 推理需要同时调度 KV 状态与通信路径

Why.J / Engineering Notes · 2026-12-01 · 约 15 分钟阅读

从 Decode KV 回写、双向 P2P 到 Decode-side Prefix Reuse，本文沿一次多轮 Agent 请求解释：系统如何减少重复计算、重复传输，以及何时应该放弃一次远端缓存命中。

> **TL;DR**
>
> - D 侧 KV 回写可以减少下一轮 P 的重复计算，但系统只有在复用收益覆盖保存、回读、驻留和通信竞争成本时才应开启回写。
> - P 侧 Prefix Cache 决定需要计算的 token，D 侧 Prefix Cache 决定需要搬运的 token。系统应分别管理两条边界。
> - 当共享 Store 的入口网卡成为瓶颈时，系统需要联合考虑 P2P、分层恢复、多路径加载以及短后缀在 D 本地执行的可能性。

## 01. Agent 的下一轮请求会消费上一轮 Decode 的结果

假设一个 Coding Agent 首轮输入 8K token，生成 2K token 的分析与工具调用，随后收到 4K token 的工具结果。第二轮输入增长到 14K token，其中 10K 已经参与过模型执行。传统 PD 分离把前 8K 的状态留在 P，而新增 2K 的状态主要留在 D。如果第二轮仍然交给 P 执行，P 即使拥有本地 Prompt Cache，也可能重新计算这 2K token。

**Agent 的 Decode KV 具有跨请求的计算价值，因为上一轮输出会成为下一轮输入的公共前缀。**

[vLLM 与 Mooncake 的联合博客](https://vllm.ai/blog/2026-05-06-mooncake-store)分析了 610 条 Codex / SWE-bench Pro traces，发现会话通常经历数十轮，后期输入长度远大于每轮新增内容。该负载让 KV 的保留时间和跨实例可达性成为吞吐的关键约束。工具执行期间的间隔也为异步写回留下窗口，但窗口不保证写入能够完成。

本文统一使用 1K = 1024 token，并在前几节假设普通 Full Attention、前缀 token 完全一致、所有示意区间都已完成 KV 计算且满足 block 对齐。真实请求的最后一个采样 token 可能尚未经过 forward，不能把输出 token 数直接当成可保存 KV 数。Agent 还可能裁剪 reasoning、重写历史或改变 chat template，因此下一轮实际命中必须重新验证 token 序列。

<figure class="figure" id="figure-1">
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540" role="img" aria-label="Multi-turn agent sequence: the output of one turn becomes the prompt of the next" style="display:block;width:100%;height:auto;font-family:Arial,'Microsoft YaHei',sans-serif"><rect width="960" height="540" rx="8" fill="#EEEDE4"/><rect x="36" y="36" width="888" height="468" rx="8" fill="#F9F8F3"/><text x="68" y="88" text-anchor="start" font-size="18" fill="#62756A" font-weight="600">TURN 1</text><rect x="68" y="111" width="517" height="48" rx="3" fill="#D7E1D6" stroke="none" stroke-width="1.6"/><text x="326.5" y="141" text-anchor="middle" font-size="17" fill="#41413B">Prompt · 8K</text><rect x="588" y="111" width="127" height="48" rx="3" fill="#E6D2C5" stroke="none" stroke-width="1.6"/><text x="651.5" y="141" text-anchor="middle" font-size="17" fill="#41413B">Output · 2K</text><text x="68" y="202" text-anchor="start" font-size="18" fill="#62756A" font-weight="600">TURN 2</text><rect x="68" y="225" width="461" height="48" rx="3" fill="#D7E1D6" stroke="none" stroke-width="1.6"/><text x="298.5" y="255" text-anchor="middle" font-size="17" fill="#41413B">History · 8K</text><rect x="532" y="225" width="113" height="48" rx="3" fill="#E6D2C5" stroke="none" stroke-width="1.6"/><text x="588.5" y="255" text-anchor="middle" font-size="17" fill="#41413B">Old output</text><rect x="648" y="225" width="229" height="48" rx="3" fill="#DFE4E8" stroke="none" stroke-width="1.6"/><text x="762.5" y="255" text-anchor="middle" font-size="17" fill="#41413B">Tool · 4K</text><path d="M590 160L590 224 M584.0 212.0L590 224L596.0 212.0" fill="none" stroke="#A66D51" stroke-width="2.3"/><text x="68" y="340" text-anchor="start" font-size="18" fill="#41413B" font-weight="600">P-side only</text><rect x="68" y="358" width="461" height="48" rx="3" fill="#D7E1D6" stroke="none" stroke-width="1.6"/><text x="298.5" y="388" text-anchor="middle" font-size="17" fill="#41413B">Reuse 8K</text><rect x="532" y="358" width="345" height="48" rx="3" fill="#E6D2C5" stroke="none" stroke-width="1.6"/><text x="704.5" y="388" text-anchor="middle" font-size="17" fill="#41413B">Recompute 6K</text><text x="68" y="443" text-anchor="start" font-size="18" fill="#A66D51">The decoded suffix is already computed, but lives on D.</text><text x="896" y="486" font-family="Georgia,serif" font-style="italic" font-size="20" fill="#99998F" opacity=".65" text-anchor="end">yj</text></svg>
<figcaption><strong>Figure 1 · Decode output becomes the next prompt</strong><p>同一个 Agent 请求在第二轮把上一轮输出并入输入。图中 8K、2K、4K 均为示意值。</p></figcaption>
</figure>

## 02. Mooncake Store 让 Decode KV 跨实例可见，但不自动减少 P 到 D 的传输

第二轮 Agent 请求可能由于 P 实例负载变化被调度到另一台机器。此时，D 上保留的 2K 新增 KV 和 P 上保留的 8K Prompt KV 都需要在新的执行位置可达。单机 APC 无法提供这种集群范围的保证。

**Mooncake Store 将缓存生产者与未来消费者解耦，使任意兼容 P 实例能够读取已经提交的公共前缀。**

[vLLM 的 Mooncake 集成](https://vllm.ai/blog/2026-05-06-mooncake-store)通过 MultiConnector 组合两条数据路径：`MooncakeConnector` 负责当次请求的 P/D 直传，`MooncakeStoreConnector` 负责分布式缓存池的读写。Scheduler 根据 token block hash 查找缓存，Worker 通过已注册的设备缓冲区发起传输，Mooncake Master 管理对象元数据与位置。Router 和 Master 不需要中转 KV tensor。

在 2026 年 5 月博客描述的拓扑中，D 可以写入共享池，但 D 不直接从池读取前缀；P 先加载缓存，再将当次请求需要的 KV 转交 D。这个历史实现边界很重要：即使 P 命中全部旧历史，D 仍可能收到完整 14K KV。后续版本与其他 Connector 可以具有不同能力。

[vLLM v0.33.0 的 Store 使用指南](https://docs.vllm.ai/en/v0.33.0/features/mooncake_store_connector_usage/)记录了 `save_decode_cache` 开关。该开关默认关闭；开启后，consumer 会在 decode 阶段补齐 Store 中缺失的、block 对齐的 prompt 前缀，再追加已完成的 decode block。因此，系统不能假定每一个 output block 都已经具备可恢复的父前缀。Store 的命名空间、TP、PP 和布局兼容性仍受版本约束。

```json
{
  "kv_connector": "MooncakeStoreConnector",
  "kv_role": "kv_consumer",
  "kv_connector_extra_config": {
    "save_decode_cache": true
  }
}
```

这段 JSON 只表示 D 侧 MultiConnector 中的 Store 子项；完整部署仍需要 PD Connector、Store 配置和 Router。对异构 TP，v0.33.0 文档描述了特定 Full Attention 拓扑下的 `store_tp_size` 共享约束；本文不把它推广到任意 Hybrid Attention 或 Ascend 布局。

<figure class="figure" id="figure-2">
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540" role="img" aria-label="PD data plane plus independent Store data plane" style="display:block;width:100%;height:auto;font-family:Arial,'Microsoft YaHei',sans-serif"><rect width="960" height="540" rx="8" fill="#EEEDE4"/><rect x="36" y="36" width="888" height="468" rx="8" fill="#F9F8F3"/><rect x="365" y="66" width="230" height="64" rx="6" fill="#EDEDE4" stroke="#99998F" stroke-width="1.6"/><text x="480.0" y="93.0" text-anchor="middle" font-size="21" fill="#41413B" font-weight="600">Router</text><text x="480.0" y="119.0" text-anchor="middle" font-size="16" fill="#41413B">Metadata only</text><rect x="88" y="190" width="264" height="94" rx="6" fill="#DBD9CF" stroke="#99998F" stroke-width="1.6"/><text x="220.0" y="232.0" text-anchor="middle" font-size="21" fill="#41413B" font-weight="600">Prefill</text><text x="220.0" y="258.0" text-anchor="middle" font-size="16" fill="#41413B">MooncakeConnector</text><rect x="608" y="190" width="264" height="94" rx="6" fill="#DBD9CF" stroke="#99998F" stroke-width="1.6"/><text x="740.0" y="232.0" text-anchor="middle" font-size="21" fill="#41413B" font-weight="600">Decode</text><text x="740.0" y="258.0" text-anchor="middle" font-size="16" fill="#41413B">MooncakeConnector</text><path d="M412 130 L412 155 L220 155" fill="none" stroke="#99998F" stroke-width="2.3" stroke-dasharray="7 5"/><path d="M220 155L220 190 M214.0 178.0L220 190L226.0 178.0" fill="none" stroke="#99998F" stroke-width="2.3" stroke-dasharray="7 5"/><path d="M548 130 L548 155 L740 155" fill="none" stroke="#99998F" stroke-width="2.3" stroke-dasharray="7 5"/><path d="M740 155L740 190 M734.0 178.0L740 190L746.0 178.0" fill="none" stroke="#99998F" stroke-width="2.3" stroke-dasharray="7 5"/><path d="M352 237L608 237 M596.0 243.0L608 237L596.0 231.0" fill="none" stroke="#62756A" stroke-width="2.3"/><text x="480" y="219" text-anchor="middle" font-size="18" fill="#41413B">P → D · KV</text><rect x="88" y="380" width="784" height="86" rx="6" fill="#EDEDE4" stroke="#99998F" stroke-width="1.6"/><text x="480.0" y="418.0" text-anchor="middle" font-size="21" fill="#41413B" font-weight="600">Distributed Store</text><text x="480.0" y="444.0" text-anchor="middle" font-size="16" fill="#41413B">Hash index + DRAM / SSD</text><path d="M176 284L176 380 M170.0 368.0L176 380L182.0 368.0" fill="none" stroke="#62756A" stroke-width="2.3"/><text x="160" y="337" text-anchor="end" font-size="16" fill="#62756A">PUT</text><path d="M273 380L273 284 M279.0 296.0L273 284L267.0 296.0" fill="none" stroke="#657A8B" stroke-width="2.3"/><text x="286" y="337" text-anchor="start" font-size="16" fill="#657A8B">GET</text><path d="M740 284L740 380 M734.0 368.0L740 380L746.0 368.0" fill="none" stroke="#A66D51" stroke-width="2.3"/><text x="756" y="337" text-anchor="start" font-size="17" fill="#A66D51">Decode PUT</text><text x="896" y="486" font-family="Georgia,serif" font-style="italic" font-size="20" fill="#99998F" opacity=".65" text-anchor="end">yj</text></svg>
<figcaption><strong>Figure 2 · PD and Store have independent data paths</strong><p>vLLM 的 MultiConnector 将 P/D 直传与 Store 读写组合起来。图示依据 2026 年 5 月 Mooncake 博客，箭头表示 KV 数据流，虚线表示控制关系。</p></figcaption>
</figure>

## 03. NIXL 双向传输允许下一轮 Prefill 直接消费上一轮 Decoder

如果 Agent 在工具执行后很快发起第二轮，上一轮 D 可能仍然拥有 10K 历史 KV。此时把数据先保存到远端 Store、再从 Store 读回 P，可能产生一次不必要的中间搬运。

**当上一轮 D 的缓存仍然存活且传输成本低于重算成本时，P 可以直接从 D 读回缺失前缀。**

AWS 在 [vLLM 双向 KV Transfer 博客](https://vllm.ai/blog/2026-10-12-bidirectional-kvxfer-multiturn-agentic-workload)中描述了 NIXL Connector 的反向读取能力。D 在生成结束后以 TTL 保留可复用块，并把元数据随响应返回；Router 按 `conversation_id` 保存元数据。下一轮 P 首先进行本地 cache lookup，再依据 `kv_recompute_threshold` 判断远端缺失前缀是否值得拉取。P 与 D 两个方向的数据搬运都可以使用 NIXL READ。

D→P 描述的是 payload 的方向；在 READ 模式下，发起操作的是 P，D 是源端。Router 只转发地址、块标识和会话元数据。源块在读取结束前必须保持有效，目标块只有在完成通知之后才能参与模型执行。

P2P 省掉了 Store 的中转，但它把缓存保留压力放在 D 的 HBM 上。当工具调用等待很久、下一轮不再发生，或 D 必须释放空间服务新请求时，TTL 保留会影响可用并发。Store 的容量和共享范围仍然有价值。系统可以把 D 本地、P2P 与 Store 组织成分层候选，而不应把 P2P 当作所有负载的默认赢家。

<figure class="figure" id="figure-3">
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540" role="img" aria-label="NIXL bidirectional peer-to-peer reuse over two turns" style="display:block;width:100%;height:auto;font-family:Arial,'Microsoft YaHei',sans-serif"><rect width="960" height="540" rx="8" fill="#EEEDE4"/><rect x="36" y="36" width="888" height="468" rx="8" fill="#F9F8F3"/><text x="75" y="86" text-anchor="start" font-size="18" fill="#62756A" font-weight="600">TURN 1</text><rect x="95" y="112" width="240" height="77" rx="6" fill="#EDEDE4" stroke="#99998F" stroke-width="1.6"/><text x="215.0" y="145.5" text-anchor="middle" font-size="21" fill="#41413B" font-weight="600">P₁</text><text x="215.0" y="171.5" text-anchor="middle" font-size="16" fill="#41413B">Prompt KV</text><rect x="625" y="112" width="240" height="77" rx="6" fill="#DBD9CF" stroke="#99998F" stroke-width="1.6"/><text x="745.0" y="145.5" text-anchor="middle" font-size="21" fill="#41413B" font-weight="600">D₁</text><text x="745.0" y="171.5" text-anchor="middle" font-size="16" fill="#41413B">Prompt + output</text><path d="M335 150L625 150 M613.0 156.0L625 150L613.0 144.0" fill="none" stroke="#62756A" stroke-width="2.3"/><text x="480" y="134" text-anchor="middle" font-size="17" fill="#41413B">NIXL READ</text><text x="75" y="270" text-anchor="start" font-size="18" fill="#62756A" font-weight="600">TURN 2</text><rect x="95" y="304" width="240" height="77" rx="6" fill="#EDEDE4" stroke="#99998F" stroke-width="1.6"/><text x="215.0" y="337.5" text-anchor="middle" font-size="21" fill="#41413B" font-weight="600">P₂</text><text x="215.0" y="363.5" text-anchor="middle" font-size="16" fill="#41413B">Load + suffix</text><rect x="625" y="304" width="240" height="77" rx="6" fill="#EDEDE4" stroke="#99998F" stroke-width="1.6"/><text x="745.0" y="337.5" text-anchor="middle" font-size="21" fill="#41413B" font-weight="600">D₂</text><text x="745.0" y="363.5" text-anchor="middle" font-size="16" fill="#41413B">Generate</text><path d="M745 189 L745 235 L215 235" fill="none" stroke="#A66D51" stroke-width="2.3"/><path d="M215 235L215 304 M209.0 292.0L215 304L221.0 292.0" fill="none" stroke="#A66D51" stroke-width="2.3"/><text x="480" y="220" text-anchor="middle" font-size="18" fill="#A66D51">D₁ → P₂ · retained blocks</text><path d="M335 342L625 342 M613.0 348.0L625 342L613.0 336.0" fill="none" stroke="#62756A" stroke-width="2.3"/><text x="480" y="326" text-anchor="middle" font-size="17" fill="#41413B">P₂ → D₂</text><text x="480" y="449" text-anchor="middle" font-size="18" fill="#41413B">Router carries conversation ID and block metadata, not tensors.</text><text x="896" y="486" font-family="Georgia,serif" font-style="italic" font-size="20" fill="#99998F" opacity=".65" text-anchor="end">yj</text></svg>
<figcaption><strong>Figure 3 · Reverse transfer reuses the previous decoder</strong><p>NIXL 在下一轮将 D₁ 保留的 KV 读回 P₂。图示依据 AWS 的双向传输文章。</p></figcaption>
</figure>

## 04. SGLang 将 Prefill 计算边界与 Decode 传输边界分开

第二轮请求已经通过 Store 或 D→P 恢复了 10K 历史。假设 Router 恰好又选择上一轮 D，D 的 HBM 还保留 8K，Host Cache 还保留 2K。如果 P 再把 14K 全量发给 D，网络会承担本可以省略的历史流量。

**P 的 Prefix Hit 决定需要重新计算多少 token，D 的 Prefix Hit 决定需要从远端接收多少 KV。**

[SGLang 与阿里云的 HiCache 分布式服务文章](https://www.alibabacloud.com/blog/hicache-across-multi%E2%80%91parallelism-and-distributed-serving_603726)第 5 节说明了 Decode-side Prefix Reuse：D 匹配 Radix Tree，锁住设备前缀并为恢复和接收分配目标空间，随后向 P 通告 `decode_prefix_len`。P 根据该边界发送缺失后缀；D 同时恢复 Host Cache，直到本地恢复与远端接收均完成，才允许进入 Decode。

这里的两个前缀长度独立：如果 P 命中 10K，而 D 只命中 6K，则 P 计算 4K 但传输 8K。如果 P 只命中 8K，而 D 命中 10K，则 P 仍要为自己的计算路径恢复或计算缺失状态，但只需向 D 传输 4K。P 不能因为 D 已经拥有状态就跳过自己需要的历史 attention。

SGLang 的 [PR #43548](https://github.com/sgl-project/sglang/pull/43548)记录了 L3 prefetch 尚未被接受时提前承诺前缀导致的失败问题。该修复说明 `decode_prefix_len` 代表一项恢复承诺，而不只是缓存查询结果。D 一旦承诺某段前缀，便需要完成对应恢复；系统必须显式处理承诺失效，而不能让 D 在缺少 KV 的情况下继续生成。

<figure class="figure" id="figure-4">
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540" role="img" aria-label="Separate prefill compute boundary and decode transfer boundary" style="display:block;width:100%;height:auto;font-family:Arial,'Microsoft YaHei',sans-serif"><rect width="960" height="540" rx="8" fill="#EEEDE4"/><rect x="36" y="36" width="888" height="468" rx="8" fill="#F9F8F3"/><text x="80" y="86" text-anchor="start" font-size="20" fill="#41413B" font-weight="600">14K prompt</text><rect x="80" y="111" width="453" height="48" rx="3" fill="#D7E1D6" stroke="none" stroke-width="1.6"/><text x="306.5" y="141" text-anchor="middle" font-size="17" fill="#41413B">A · 8K</text><rect x="536" y="111" width="111" height="48" rx="3" fill="#E6D2C5" stroke="none" stroke-width="1.6"/><text x="591.5" y="141" text-anchor="middle" font-size="17" fill="#41413B">B · 2K</text><rect x="650" y="111" width="225" height="48" rx="3" fill="#DFE4E8" stroke="none" stroke-width="1.6"/><text x="762.5" y="141" text-anchor="middle" font-size="17" fill="#41413B">C · 4K</text><text x="80" y="207" text-anchor="start" font-size="19" fill="#41413B" font-weight="600">Prefill compute</text><rect x="80" y="227" width="567" height="48" rx="3" fill="#D7E1D6" stroke="none" stroke-width="1.6"/><text x="363.5" y="257" text-anchor="middle" font-size="17" fill="#41413B">Cached · 10K</text><rect x="650" y="227" width="225" height="48" rx="3" fill="#E6D2C5" stroke="none" stroke-width="1.6"/><text x="762.5" y="257" text-anchor="middle" font-size="17" fill="#41413B">Compute · 4K</text><text x="80" y="320" text-anchor="start" font-size="19" fill="#41413B" font-weight="600">Decode receive</text><rect x="80" y="340" width="453" height="48" rx="3" fill="#D7E1D6" stroke="none" stroke-width="1.6"/><text x="306.5" y="370" text-anchor="middle" font-size="17" fill="#41413B">GPU · 8K</text><rect x="536" y="340" width="111" height="48" rx="3" fill="#DFE4E8" stroke="none" stroke-width="1.6"/><text x="591.5" y="370" text-anchor="middle" font-size="17" fill="#41413B">Host</text><rect x="650" y="340" width="225" height="48" rx="3" fill="#E6D2C5" stroke="none" stroke-width="1.6"/><text x="762.5" y="370" text-anchor="middle" font-size="17" fill="#41413B">Receive · 4K</text><text x="80" y="439" text-anchor="start" font-size="18" fill="#A66D51">Both restore and receive must complete before Decode.</text><text x="896" y="486" font-family="Georgia,serif" font-style="italic" font-size="20" fill="#99998F" opacity=".65" text-anchor="end">yj</text></svg>
<figcaption><strong>Figure 4 · Compute and transfer have different boundaries</strong><p>P 命中 10K 并不自动代表 D 命中 10K；图中 D 从本地 HBM 与 DRAM 恢复前缀，并接收剩余 4K。</p></figcaption>
</figure>

## 05. 缓存命中率无法直接预测通信量与 TTFT

上一节的三条路径都可能提高缓存命中率，但相同命中率可以对应完全不同的搬运字节数。要比较它们，系统必须先把 token 换算为真实传输量。

**通信成本取决于 KV 的物理字节数、有效带宽、传输描述符数量，以及资源竞争造成的等待。**

对于同质 GQA/MHA 模型，不考虑 padding、量化 scale、replication 和额外状态时，整个模型每个 token 的逻辑 KV 大小为 `s = 2 × L × Hkv × dh × b`。其中 L 是层数，Hkv 是 KV head 数，dh 是 head dimension，b 是每个元素的字节数。若 L=80、Hkv=8、dh=128、b=2（BF16），则 s=327,680 B，即 320 KiB/token。本文使用这一假设模型演示通信，不将它冒充 Kimi、GLM 或 Ascend 950 的实测值。

设 N 为输入 token 数，p 为 P 本地连续可用前缀，r 为 P 最终恢复后的连续可用前缀，d 为 D 已承诺且最终能恢复的连续前缀，w 为新写回的 KV token 数。对于上述 Full-KV 简化模型：

```text
P recompute tokens  = N - r
P external read     = s × (r - p)   # 连续缺失前缀
P → D payload       = s × (N - d)
D → Store payload   = s × w        # 不含复制、补齐与重试
Tio ≈ Tqueue + Tsetup + V / Beff + Tlayout + Tfence
```

实际链路应按每个 rank 的分片、复制和网络路径统计；逻辑总量不一定等于物理线速流量。在异构 TP/PP/CP 下，系统还要处理 rank mapping、KV head duplication 和 layout conversion。`Tlayout` 包含必要的 pack/unpack 或重排，`Tsetup` 包含对象查找、descriptor 准备及提交等固定成本。链路的 `Beff` 应使用实际并发下的 payload goodput，而不是网卡宣传值。

第二轮例子取 N=14K、p=8K、r=10K。假设只有 D 产生的 2K 需要写回，且 P 的 8K 已在池内。下表只统计跨节点 KV payload，假设 Store 远端、无副本、无重试；D 本地恢复不计入跨节点字节。四种路径是本文的控制变量模型，并非三个框架之间的实测对比。

| 路径 | 下一轮 P 计算 | Store PUT | P 远端 GET / READ | P→D | 跨节点合计 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 仅 P 本地 APC | 6K | 0 | 0 | 14K | 4.375 GiB |
| D 回写 Store | 4K | 2K | 2K | 14K | 5.625 GiB |
| NIXL 直接 D→P | 4K | 0 | 2K | 14K | 5.000 GiB |
| Store + D 侧命中 10K | 4K | 2K | 2K | 4K | 2.500 GiB |

表中的跨节点总量包含前一轮 D 的增量写回和下一轮读取，但不包含首轮 P 的写入、首轮 P→D 传输等共同成本。若 P 完全冷启动，则远端恢复可能需要整段历史；若 Store 的一部分与 P 同节点，则 GET 的跨节点量也会变化。最后一行通过组合机制展示目标架构，不能据此宣称 vLLM 与 SGLang 能直接互操作。

在这一简化场景中，单独开启 Store 会增加跨节点字节数，同时减少 2K token 的 Prefill 计算。联合 D 侧前缀复用后，系统才同时获得计算与网络流量收益。这解释了为什么 Cache Hit Rate 单独无法描述优化效果。

<figure class="figure" id="figure-5">
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540" role="img" aria-label="Communication throughput break-even: illustrative payload times" style="display:block;width:100%;height:auto;font-family:Arial,'Microsoft YaHei',sans-serif"><rect width="960" height="540" rx="8" fill="#EEEDE4"/><rect x="36" y="36" width="888" height="468" rx="8" fill="#F9F8F3"/><text x="75" y="85" text-anchor="start" font-size="20" fill="#41413B" font-weight="600">10K tokens · 3.125 GiB · full KV example</text><text x="75" y="149" text-anchor="start" font-size="19" fill="#41413B">20 GB/s</text><rect x="215" y="120" width="630" height="46" rx="6" fill="#E6D2C5" stroke="none" stroke-width="1.6"/><text x="831" y="149" text-anchor="end" font-size="18" fill="#41413B">168 ms</text><text x="75" y="230" text-anchor="start" font-size="19" fill="#41413B">40 GB/s</text><rect x="215" y="201" width="315" height="46" rx="6" fill="#D7E1D6" stroke="none" stroke-width="1.6"/><text x="546" y="230" text-anchor="start" font-size="18" fill="#41413B">84 ms</text><text x="75" y="311" text-anchor="start" font-size="19" fill="#41413B">80 GB/s</text><rect x="215" y="282" width="157.5" height="46" rx="6" fill="#DFE4E8" stroke="none" stroke-width="1.6"/><text x="389" y="311" text-anchor="start" font-size="18" fill="#41413B">42 ms</text><text x="75" y="405" text-anchor="start" font-size="19" fill="#62756A" font-weight="600">Wire time = bytes / effective bandwidth</text><text x="75" y="444" text-anchor="start" font-size="17" fill="#41413B">Queueing, descriptors and layout conversion are excluded.</text><text x="896" y="486" font-family="Georgia,serif" font-style="italic" font-size="20" fill="#99998F" opacity=".65" text-anchor="end">yj</text></svg>
<figcaption><strong>Figure 5 · The network changes the reuse threshold</strong><p>本文按 10,240 token、320 KiB/token 和十进制 GB/s 计算理想传输时间；这些数值不是实测。</p></figcaption>
</figure>

## 06. 调度器应该比较回读和重算的实际成本

假设 P 本地已经命中 8K，但 Store 或旧 D 还能提供 2K。以本例的 KV 大小计算，2K 需要搬运 640 MiB；当有效带宽为 40 GB/s 时，单次传输的理想下限约为 16.8 ms。若链路进入拥塞，实际等待时间可能远高于该下限。

**调度器只有在远端恢复的边际时间和资源成本低于重新计算的边际成本时，才应该选择远端命中。**

对固定后缀 C 和历史 A，本文将 P 的计算节省定义为 `ΔTcompute = Tprefill(A, B+C) − Tprefill(A+B, C)`；B 是远端可以恢复的前缀增量。模型实际的 chunked prefill、attention 长度、批次及并发都会改变这两个时间，不能用固定 token/s 直接推出所有场景的阈值。

一个可部署的近似决策可以写成 `ΔTcompute > Tload_critical + ΔThandoff + ΔTqueue`。`Tload_critical` 表示未被其他执行重叠的恢复时间，`ΔThandoff` 表示不同候选路径导致的 P→D 交接变化，`ΔTqueue` 表示额外排队影响。调度器还需要把 HBM 驻留、Store 占用和后台 IO 对其他请求的 TPOT 影响纳入系统代价。

本轮是否回写与下一轮是否读取是不同决策。对于写回，系统可以用 `E[reuse_count × net_saved_cost] > Cput + Chold + Cpollution` 作为近似准入规则。其中 `net_saved_cost` 已扣除下一轮读回成本，`Cput` 包含后台传输与其竞争成本，`Chold` 包含驻留占用，`Cpollution` 表示驱逐其他高价值缓存的损失；所有项必须使用同一成本单位，例如归一化资源成本。这一式子是本文提出的决策模型，不是 vLLM 的现有调度公式。

## 07. Store 的入口带宽会成为独立于计算的新瓶颈

当大量 Agent 会话都命中长前缀时，P 的计算负载下降，但所有缓存恢复流量可能汇聚到少数 Prefill 节点。增加 Store 总容量无法自动增加这些节点的入口带宽。

**KV 池化必须同时调度数据位置和通信路径，否则系统会把计算瓶颈转移到存储网卡。**

[DualPath: Breaking the Storage Bandwidth Bottleneck in Agentic LLM Inference](https://arxiv.org/abs/2602.21548)指出了 PD 架构中 P 侧存储网卡繁忙、D 侧存储网卡闲置的不对称性。论文让一部分缓存先从外部存储加载到 D，再通过计算网络的 RDMA 路径发往 P，并利用全局调度器平衡两条路径。论文摘要报告其内部系统在线吞吐平均提升 1.96×，且满足 SLO；这不是 Mooncake Store 或 SGLang 在本文配置下的实测结果。

<figure class="figure" id="figure-6">
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540" role="img" aria-label="DualPath separates storage ingress and compute network traffic" style="display:block;width:100%;height:auto;font-family:Arial,'Microsoft YaHei',sans-serif"><rect width="960" height="540" rx="8" fill="#EEEDE4"/><rect x="36" y="36" width="888" height="468" rx="8" fill="#F9F8F3"/><rect x="305" y="65" width="350" height="80" rx="6" fill="#EDEDE4" stroke="#99998F" stroke-width="1.6"/><text x="480.0" y="100.0" text-anchor="middle" font-size="21" fill="#41413B" font-weight="600">Shared KV Store</text><text x="480.0" y="126.0" text-anchor="middle" font-size="16" fill="#41413B">Storage network</text><rect x="87" y="303" width="286" height="104" rx="6" fill="#DBD9CF" stroke="#99998F" stroke-width="1.6"/><text x="230.0" y="350.0" text-anchor="middle" font-size="21" fill="#41413B" font-weight="600">Prefill pool</text><text x="230.0" y="376.0" text-anchor="middle" font-size="16" fill="#41413B">Storage NIC saturated</text><rect x="587" y="303" width="286" height="104" rx="6" fill="#EDEDE4" stroke="#99998F" stroke-width="1.6"/><text x="730.0" y="350.0" text-anchor="middle" font-size="21" fill="#41413B" font-weight="600">Decode pool</text><text x="730.0" y="376.0" text-anchor="middle" font-size="16" fill="#41413B">Spare storage ingress</text><path d="M376 145 L376 210 L230 210" fill="none" stroke="#62756A" stroke-width="2.3"/><path d="M230 210L230 303 M224.0 291.0L230 303L236.0 291.0" fill="none" stroke="#62756A" stroke-width="2.3"/><text x="195" y="194" text-anchor="middle" font-size="17" fill="#62756A">Direct load</text><path d="M584 145 L584 210 L730 210" fill="none" stroke="#A66D51" stroke-width="2.3"/><path d="M730 210L730 303 M724.0 291.0L730 303L736.0 291.0" fill="none" stroke="#A66D51" stroke-width="2.3"/><text x="755" y="194" text-anchor="middle" font-size="17" fill="#A66D51">Alternate load</text><path d="M587 355L373 355 M385.0 349.0L373 355L385.0 361.0" fill="none" stroke="#A66D51" stroke-width="2.3"/><text x="480" y="339" text-anchor="middle" font-size="17" fill="#A66D51">D → P RDMA</text><text x="480" y="458" text-anchor="middle" font-size="18" fill="#41413B">The compute fabric carries the second leg.</text><text x="896" y="486" font-family="Georgia,serif" font-style="italic" font-size="20" fill="#99998F" opacity=".65" text-anchor="end">yj</text></svg>
<figcaption><strong>Figure 6 · DualPath adds another storage ingress</strong><p>DualPath 将部分外部缓存从 D 侧网卡读入，再经计算网络发往 P；该图表达论文机制，不代表 Mooncake Store 已默认实现。</p></figcaption>
</figure>

对于必须恢复的 V 字节，设直接路径分配 x 字节，备用路径分配 V−x。理想流水模型可将完成时间下界写成 `max(x/B_SP, (V−x)/B_SD, (V−x)/B_DP)`。如果备用路径无法流水化，则其两个串行传输时延还需要相加。这里 B_SP、B_SD、B_DP 分别表示 Store→P、Store→D、D→P 的有效带宽，且它们可能共享 NIC、PCIe root complex 或交换机端口，因此不能简单相加。

在具体的 GPU 集群中，Mooncake 的 GPUDirect RDMA 可以让 RNIC 直接搬运注册的设备内存，并借助多 NIC 和拓扑感知选择路径。它减少 CPU staging 与 GPU SM 参与，但并不消除 HBM、PCIe、RNIC、网络交换和 CPU descriptor 的开销。Ascend 部署则需要根据实际 HIXL/通信栈、设备内存注册能力及拓扑验证相应的数据路径；本文不假设 GPU 的 GPUDirect 实现可以原样迁移到 NPU。

对于单个 400 Gbit/s 端口，十进制理论单向线速为 50 GB/s；若有效 payload goodput 为 40 GB/s，则本文的 14K KV 理想交接时间约为 117.4 ms。多端口并行时，应先核对设备到 NIC 的亲和性、交换网络的超售、每条路径的并行度和可用带宽。若每秒有 λ 个请求经过一条链路，单请求平均在该链路搬运 V 字节，则该方向的平均负载为 λV；系统只有在 λV 小于有效服务带宽时才有稳定的队列条件，还需要预留突发与尾延迟余量。

系统还应区分三类通信：当前请求 P→D Handoff、下一轮 Store GET / D→P READ，以及后台 D→Store PUT。它们的逻辑优先级不同，但物理上可能共用 NIC、DMA 与 HBM。特别是 EP All-to-All、TP collective 与 PD 通信共享计算网时，系统应该通过独立队列、并发上限、带宽预算和必要的网络隔离保护 Decode TPOT，而不能因为 PUT 是异步的就认为它没有开销。

## 08. 异步写回必须把所有权延续到传输完成

D 在 Decode 循环中每次增加少量 token。如果每个 token 都发起一次 Store PUT，系统会产生大量小传输和提交开销；如果等请求结束再集中写入，系统又可能遇到下一轮到达早于写回完成的问题。

**D 应该以已提交的完整 block 为主要保存单位，并让后台写任务持有独立的源端资源引用。**

本文建议采用如下生命周期：Worker 完成 forward，Cache Manager 识别新封存 block，后台任务 pin 住源块并批量提交 PUT。Store 只在确认数据可读后发布对象，调度器随后推进已保存水位并释放任务引用。对于 partial block，可按实际 Connector 的支持选择丢弃或保存有效区间，不能把未写入的空间声明为命中。对于 speculative decoding，系统必须排除被拒绝的 draft token。

<figure class="figure" id="figure-7">
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540" role="img" aria-label="A safe asynchronous writeback lifecycle" style="display:block;width:100%;height:auto;font-family:Arial,'Microsoft YaHei',sans-serif"><rect width="960" height="540" rx="8" fill="#EEEDE4"/><rect x="36" y="36" width="888" height="468" rx="8" fill="#F9F8F3"/><rect x="72" y="109" width="224" height="77" rx="6" fill="#EDEDE4" stroke="#99998F" stroke-width="1.6"/><text x="184.0" y="142.5" text-anchor="middle" font-size="21" fill="#41413B" font-weight="600">Forward</text><text x="184.0" y="168.5" text-anchor="middle" font-size="16" fill="#41413B">Committed KV</text><rect x="368" y="109" width="224" height="77" rx="6" fill="#DBD9CF" stroke="#99998F" stroke-width="1.6"/><text x="480.0" y="142.5" text-anchor="middle" font-size="21" fill="#41413B" font-weight="600">Seal block</text><text x="480.0" y="168.5" text-anchor="middle" font-size="16" fill="#41413B">Pin reference</text><rect x="664" y="109" width="224" height="77" rx="6" fill="#EDEDE4" stroke="#99998F" stroke-width="1.6"/><text x="776.0" y="142.5" text-anchor="middle" font-size="21" fill="#41413B" font-weight="600">Async PUT</text><text x="776.0" y="168.5" text-anchor="middle" font-size="16" fill="#41413B">Transfer queue</text><path d="M296 147L368 147 M356.0 153.0L368 147L356.0 141.0" fill="none" stroke="#62756A" stroke-width="2.3"/><path d="M592 147L664 147 M652.0 153.0L664 147L652.0 141.0" fill="none" stroke="#A66D51" stroke-width="2.3"/><rect x="664" y="312" width="224" height="77" rx="6" fill="#EDEDE4" stroke="#99998F" stroke-width="1.6"/><text x="776.0" y="345.5" text-anchor="middle" font-size="21" fill="#41413B" font-weight="600">Completion</text><text x="776.0" y="371.5" text-anchor="middle" font-size="16" fill="#41413B">Data is readable</text><rect x="368" y="312" width="224" height="77" rx="6" fill="#DBD9CF" stroke="#99998F" stroke-width="1.6"/><text x="480.0" y="345.5" text-anchor="middle" font-size="21" fill="#41413B" font-weight="600">Publish key</text><text x="480.0" y="371.5" text-anchor="middle" font-size="16" fill="#41413B">Advance watermark</text><rect x="72" y="312" width="224" height="77" rx="6" fill="#EDEDE4" stroke="#99998F" stroke-width="1.6"/><text x="184.0" y="345.5" text-anchor="middle" font-size="21" fill="#41413B" font-weight="600">Unpin</text><text x="184.0" y="371.5" text-anchor="middle" font-size="16" fill="#41413B">Release when safe</text><path d="M776 186L776 312 M770.0 300.0L776 312L782.0 300.0" fill="none" stroke="#A66D51" stroke-width="2.3"/><path d="M664 350L592 350 M604.0 344.0L592 350L604.0 356.0" fill="none" stroke="#A66D51" stroke-width="2.3"/><path d="M368 350L296 350 M308.0 344.0L296 350L308.0 356.0" fill="none" stroke="#62756A" stroke-width="2.3"/><path d="M184 186 L184 245" fill="none" stroke="#62756A" stroke-width="2.3"/><path d="M184 245L368 245 M356.0 251.0L368 245L356.0 239.0" fill="none" stroke="#62756A" stroke-width="2.3"/><rect x="368" y="219" width="224" height="52" rx="6" fill="#EDEDE4" stroke="#99998F" stroke-width="1.6"/><text x="480.0" y="251.0" text-anchor="middle" font-size="21" fill="#41413B" font-weight="600">Next Decode step</text><text x="480" y="451" text-anchor="middle" font-size="18" fill="#A66D51">Timeout alone is not a DMA completion fence.</text><text x="896" y="486" font-family="Georgia,serif" font-style="italic" font-size="20" fill="#99998F" opacity=".65" text-anchor="end">yj</text></svg>
<figcaption><strong>Figure 7 · Write-back retains ownership until completion</strong><p>本文建议独立维护异步写回引用，并在传输完成后发布缓存键。</p></figcaption>
</figure>

```python
# 本文建议的接口语义，并非 vLLM/DeepInfer 源码。
def on_forward_committed(req):
    blocks = cache.new_sealed_blocks(req)
    for batch in admission.select(blocks, req):
        lease = cache.pin(batch)
        io.submit_put(batch, lease, req.generation)

def on_put_terminal(job):
    assert job.dma_quiesced  # 成功、取消或失败均需确认不再访问源内存
    if job.success:
        index.publish_readable(job.keys)
        saved.advance_contiguous(job.req, job.generation, job.keys)
    cache.unpin(job.lease)
```

任务失败不应该推进可复用前缀。若超时无法证明远端设备已经停止访问源地址，系统应隔离该资源直到传输终止或完成，而不能直接 unpin 后重新分配。对于并行写回，系统还需要区分已完成对象集合与连续可恢复水位，避免后面的 block 先完成却使缺失的父前缀被误报为命中。

Hybrid Attention 进一步增加恢复约束。GDN/KDA 的 recurrent state 可能原地更新，因此系统需要在固定 token 位置形成不可变 checkpoint；单纯 pin 指针不能冻结状态。CSA/HCA、SWA、Indexer 和 draft cache 则可能要求各自的对齐及状态组合。系统应以模型可恢复的逻辑位置为单位发布完整状态，普通 Full-KV 的字节模型不能直接替代 Hybrid State 的容量与传输清单。

## 09. 同一个 Agent 会话可能不再需要每轮都执行 PD 分离

如果下一轮只有很短的新输入，而且 D 已经持有全部可复用历史，P 侧的计算优势可能不足以覆盖 D→P、P→D 及排队开销。此时强制每轮经过独立 Prefill 实例反而不经济。

**当新后缀足够短且 D 的 Decode SLO 仍可满足时，系统可以考虑在原 D 上直接执行短 Prefill。**

SGLang 的 [PPD RFC #45416](https://github.com/sgl-project/sglang/issues/45416)提出了将短 Prefill 留在拥有历史 prefix 的 Decode Worker 上的思路。本文将它视作待验证的设计方向，而不是已经普遍上线的能力。它的竞争方案是常规 PD + Store / P2P 复用，核心风险是 D 内部的 Prefill 与 Decode 争抢计算资源。

Router 可以先评估会话亲和性、可恢复前缀、后缀长度、D 当前 batch 与 TPOT 预算，再决定本地短 Prefill、远端 P2P、共享池恢复或重新计算。对于长后缀、D 饱和、缓存失效以及布局不兼容的请求，传统 PD 路径仍然有价值。

## 10. 工程验证应该同时证明计算收益、通信收益与正确性

如果只打开 `save_decode_cache`，再观察 Prefix Cache Hit Rate，实验无法区分 Store 去重、D 侧生成缓存复用、路由亲和性以及通信拥塞的影响。

**DeepInfer 应先建立可复现的跨轮请求基线，再逐项开启回写、反向恢复和 D 侧差量接收。**

本文建议用同一模型、相同 KV dtype、同一 P/D 拓扑、固定并发与 token trace 做如下消融。实验覆盖 8K/2K/4K 的贯穿例子及真实 Agent traces，扫描 tool 间隔、前缀长度、输出长度、会话迁移率、Store 容量、NIC 带宽和后台 PUT 并发。所有结果分别报告 warm/cold cache，并记录硬件、模型版本、框架 commit 与完整启动配置。

| 组别 | 配置 | 需要回答的问题 |
| --- | --- | --- |
| A | PD + P 侧 APC | 基线重复计算与传输是多少？ |
| B | A + Store，仅 P 保存 | 共享 Prompt Cache 带来多少收益？ |
| C | B + D 增量回写 | Output KV 回写本身贡献多少？ |
| D | A + D→P P2P 保留 | 短间隔会话是否适合绕过 Store？ |
| E | C + D 侧前缀差量接收 | 联合优化能否降低 Handoff 字节？ |
| F | E + 带宽/QoS 准入 | 高负载下能否保护 P99 TPOT？ |

每个组别应采集请求级 TTFT、TPOT、E2E、SLO goodput，分别记录 P 本地/远端命中 token 数、D 已承诺/实际恢复 token 数、各类传输的 bytes 与耗时、NIC/RDMA goodput、队列深度、HBM pin 时长、Store 驱逐率和有效写回复用率。对 D 侧 PUT，建议额外统计 `后来实际被消费的写回字节 / 写回总字节`，而不只统计写入成功率。

正确性测试至少覆盖以下场景：下一轮在 PUT 完成前到达；D 发生 abort、preemption 或 worker restart；prefix namespace 或模型版本变化；异构 TP 布局不匹配；L3 prefetch 被拒绝；最后一个采样 token 未计算；speculative token 被拒绝；Hybrid State 在异步保存时发生更新。测试应检查与无缓存基线的 logits/输出在相应数值容差内一致，并检查请求生命周期不存在提前复用、重复释放和引用泄漏。

Mooncake 联合博客的 [真实 Codex trace 结果](https://vllm.ai/blog/2026-05-06-mooncake-store#performance)在 Kimi-2.5 NVFP4、12 张 GB200、1P1D 环境下报告总体吞吐提升 3.8×、P50 TTFT 改善 46×，缓存命中率从 1.7% 增至 92.2%。这些指标证明该联合方案在该负载下具有价值，但不能隔离 D 回写的独立贡献，也不能直接外推到 NPU 或网络受限的场景。上述 A–F 实验尚未执行。

## 结语：系统需要为可复用状态选择最低成本的下一跳

回到首轮 8K prompt、2K output 和次轮 4K tool result 的例子，系统真正需要判断的事情有三个：D 产生的 2K 是否值得保留，下一轮 P 应该在哪里恢复这 2K，以及 D 是否仍然需要接收整个 14K。Store、NIXL 和 HiCache 分别改变这些决策的可行路径。

**PD 分离把执行阶段拆开，KV 池化让历史状态可达，而通信感知调度决定这种解耦是否真的降低系统成本。** 对 DeepInfer 的最小实现，我会先把 D 增量保存与 P/D handoff 的生命周期分离，再实现 D 侧可恢复前缀协议。随后使用实际的设备间带宽、HBM 占用和 TPOT 约束决定 Store、P2P、多路径与局部执行的准入策略。下一篇可以进一步讨论异构 TP/CP 下的 KV layout、rank mapping 与多路径传输规划。

## References

1. [Serving Agentic Workloads at Scale with vLLM x Mooncake](https://vllm.ai/blog/2026-05-06-mooncake-store), Qiao et al., vLLM, 2026-05-06.
2. [MooncakeStoreConnector Usage Guide, v0.33.0](https://docs.vllm.ai/en/v0.33.0/features/mooncake_store_connector_usage/), vLLM. 该版本文档提供回写开关与拓扑约束。
3. [Improve TTFT for Multi-Turn Agentic Workloads with Bi-Directional KV Transfer in vLLM](https://vllm.ai/blog/2026-10-12-bidirectional-kvxfer-multiturn-agentic-workload), Sunita Nadampalli (AWS), 2026-10-12.
4. [HiCache Across Multi-Parallelism and Distributed Serving](https://www.alibabacloud.com/blog/hicache-across-multi%E2%80%91parallelism-and-distributed-serving_603726), Alibaba Cloud Community, 2026-11.
5. [HiCache in SGLang](https://www.sglang.io/blog/hicache), SGLang, 2026. 该文说明 L1/L2/L3 分层和 Hybrid State 的恢复问题。
6. [DualPath: Breaking the Storage Bandwidth Bottleneck in Agentic LLM Inference](https://arxiv.org/abs/2602.21548), Wu et al., 2026-02.
7. [SGLang PR #43548](https://github.com/sgl-project/sglang/pull/43548) 与 [PPD RFC #45416](https://github.com/sgl-project/sglang/issues/45416). 前者是修复记录，后者是设计提案。

*本文使用公开博客、版本文档与论文组织机制；示例和成本模型均为作者推演，不代表真实跑分。具体功能以部署版本和硬件适配为准。*
