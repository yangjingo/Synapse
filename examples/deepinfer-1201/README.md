# DeepInfer 1201 draft

- [Markdown](deepinfer-1201-blog.md)
- [Why.J Theater HTML](deepinfer-1201-blog.html)
- [Figures](figures/)

以 a679bb8 → 7008148 为版本基线。正文沿 128K token 的请求展开，先明确阶段测量与跨实例交接的边界，再追踪代码改动和线上验收条件。保留初版 TL;DR。算子图标出真实调用点，ZOS 图对齐 CPU 与设备泳道，P/D 配置图按 950DT-PC16 同一整机型号展开。HTML 内嵌同一组 SVG。容量工具提供两组输出长度预设，用同一量尺显示 P/D 两侧何时成为瓶颈。

已在桌面和 360px 窄屏离线检查目录跳转、插图放大、场景切换，以及 Markdown 与 HTML 的 10 张图和 37 个来源链接。链接扫描把部分内嵌 HTML 转义和 SVG 命名空间也识别成 URL，实际链接以成稿中解析出的目标核对，限流或服务异常的 GitHub 路径通过 GitHub API 复核。仓库的幻灯片结构与内容检查器均未发现适用的幻灯片章节。

950DT-PC16 的整机口径已由作者确认。原始性能截图、UBL128 的实际拓扑和布线、CANN 9.3 的独立收益和同配置逐项消融仍待复核。
