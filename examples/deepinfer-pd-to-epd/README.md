# DeepInfer 从 PD 到 EPD

- [博客 Markdown](deepinfer-pd-to-epd.md) 是正文源稿。
- [Why.J 离线阅读版](deepinfer-pd-to-epd.html) 和 `figures/` 一起下载后可离线打开。
- 三张 SVG 源自 [REQ-EKV-21 的架构、时序和回收示意](https://github.com/yangjingo/cann-deepinfer-recipe/blob/d6e417015dd86f0d57c0ec180b7b6132da73910c/docs/modules/epd-kv-transfer/REQ-EKV-21-embedding-transfer.md)。SVG 保留可编辑结构。

## 证据与验收跟踪

博客把 Recipe `main@2910eb6` 作为已存在的 PD 路径，以 REQ-EKV-17 v0.9 和 REQ-EKV-21 v0.10 作为 EPD 设计依据。公开实验用于说明比较口径，性能结论等待 DeepInfer 目标环境的运行证据。[PD 架构前篇](https://github.com/yangjingo/Synapse/pull/19) · [上游升级跟踪](https://github.com/cann-framework/cann-deepinfer-recipe/issues/325)

- [x] 记录模型切分、Router 选 P、EC 准入、取消与缓冲区回收。
- [x] 核对 vLLM 与 SGLang 的公开资料，并固定文章引用的实现版本。
- [ ] 用目标 DSv4.1‑Flash 权重核对双图 Span、融合结果和首步输出。
- [ ] 在目标 Ascend / Mooncake 上验证设备可见性、异步等待和在途取消后的回收条件。
- [ ] 运行固定 P/D 及固定总卡数两组 PD／EPD 对照，记录分阶段 Trace、TTFT、每卡吞吐和 Arena 占用。
