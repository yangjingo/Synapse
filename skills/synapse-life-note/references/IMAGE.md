# IMAGE.md · 微信文章插图设计系统

Version: 1.0 · 2026-12-10

## 0. Scope

仅用于微信公众号文章的观点插图、叙事插图、概念隐喻图及适合该风格的封面。默认视觉方向：**Editorial Sketch / 编辑式手绘插图**。像独立思想杂志中的插画，用少量图形帮助读者理解并记住一个判断。

不替代技术博客的架构图、时序图、源码流程图和实测数据图规范。即使文章讨论技术主题，也按图的表达目的选择规范。证据原图保持原比例与来源，不强行风格化。

## 1. Color & paper

| Token | Value | 用途 |
| --- | --- | --- |
| Paper | `#F0ECE0` | 暖米白纸张，统一画布 |
| Ink | `#24221E` | 墨黑，主线稿、标题、主要文字 |
| Muted | `#746F63` | 暖灰，次要注释、辅助线 |
| Accent | `#B96343` | 低饱和陶土橙，唯一可选强调色 |

- 颜色承担语义：橙色只突出一个焦点、关键变化或矛盾，无须每幅图都使用；差异还应能通过形状、位置或文字识别。
- 纸面温暖、平整，允许极轻微的纸张颗粒；缩略图仍须干净。避免仿旧污迹、折痕、厚重纤维和复杂水彩背景。
- 禁止渐变、光效、重投影、玻璃拟态、立体渲染及高饱和彩色装饰。

色值是为 YJ 文章场景选取的近似设计值，并非原作者发布的官方色值。

## 2. Typography

| 层级 | 字体方向 | 规范 |
| --- | --- | --- |
| Title | 中文宋体 / 思源宋体；英文 Georgia 等衬线体 | 编辑式短标题，封面可放大，正文图可省略 |
| Annotation | 中文清晰常规字重；英文打字机式等宽体 | 短标签、少量注释 |
| Caption | 常规字重，暖灰或墨黑 | 可选的一句完整判断 |

中文优先，英文术语按需保留。避免装饰性手写字、混用多种字体、过小字号和沿曲线排列文字。图内不机械重复正文标题；只保留理解画面所需的信息。生成模型难以保证中文准确时，先生成干净底图，再排版文字。

## 3. Stroke & shape

- 炭黑或墨黑的纤细线稿，轻微不规则，接近钢笔手稿与编辑插画；笔触统一，不追求机械精确。
- 实线表达主体和现有关系；虚线仅表达缺席、可能性或尚未发生的变化等明确语义。
- 橙色线条、局部填色或下划线仅强化一个视觉焦点。
- 用简单几何、少量重复元素及具象物品构图，允许轻微自然不对称。
- 避免重描边、凌乱涂鸦、密集排线、图标拼贴；不强制采用节点、框线与箭头。

## 4. Layout & hierarchy

遵循 [公众号排版与复制](wechat-layout.md)：公众号新作主插图默认原生 **16:9**（如 1600 × 900）；需要更紧凑的正文图可用 3:2，独立分享卡片可用 3:4。证据原图保留原比例。用户明确指定比例优先。

- 四周预留约 8–12% 安全边距；一个视觉中心、一个主要隐喻，大量有意义的留白。
- 可比较对象在相同尺度下对齐或并列；先确定主图重心，再安排标题与注释。
- 可在底部放极细分割线与一句结论式图注；若正文邻近图注已表达同样判断，则省略图内图注。
- 如需品牌标识，仅在右下角使用极淡小号 `yj` 签名，不作醒目水印。
- 不为填满画面加入装饰性边框、图标、卡片或文字。

## 5. Visual grammar

根据观点选构图，不套同一种信息图模板。

| 构图 | 表达方式 | 适用观点 |
| --- | --- | --- |
| Contrast | 两组共享结构，仅突出关键差异 | 新旧范式、前后变化、认知冲突 |
| Metaphor | 熟悉物体或场景解释抽象概念 | 瓶颈、组织、激励、个人成长 |
| Funnel | 重复元素逐层减少 | 筛选、实验、取舍、聚焦 |
| Trend | 简化曲线、数量与方向关系 | 概念趋势、相对变化 |
| Scene | 少量人物与物件组成叙事情境 | 职场观察、社会现象、个人随笔 |

概念趋势需明确示意性质，不伪造实测数据或貌似精确的统计坐标。隐喻用于降低理解成本，不是装饰。

## 6. Generation prompt

先提取一句完整核心判断，再选择一个中心隐喻和构图类型；删除无关元素，确定唯一视觉焦点及强调色的具体用途。每张图在基础提示词后补充 Thesis、画面对象和关系、必要文字及比例。

```text
Editorial hand-drawn conceptual illustration for a thoughtful WeChat essay.
Warm ivory paper (#F0ECE0), subtle paper texture, fine slightly imperfect charcoal ink outlines (#24221E), muted warm gray annotations (#746F63), and muted terracotta (#B96343) as the only optional accent. Independent editorial magazine aesthetic, vintage pen-and-ink sketch, simplified geometric forms and meaningful real-world visual metaphor, generous negative space, one dominant focal point, one figure communicates one idea. Restrained editorial serif title if needed, concise readable annotations, optional fine divider and one-sentence takeaway caption. Mobile-readable composition, default landscape 16:9.
No gradients, shadows, glossy 3D, neon, corporate icon grids, dashboard cards, dense infographics, fake metrics, decorative clutter, illegible text or unnecessary arrows.
```

## 7. Quality gate

- [ ] 单图单观点；不读正文也能大致理解画面的中心意思。
- [ ] 纸底、墨黑、暖灰及可选陶土橙；强调色具有语义。
- [ ] 线稿轻盈，纸张克制，留白充足；无广告感和重装饰。
- [ ] 约 390px 手机预览下，主图及文字清晰，无裁切、重叠或乱码。
- [ ] 不机械复述文章，不引入无依据的数字或事实。
- [ ] 作为公众号观点插图成立，不误用为技术架构图规范。

## 8. Design principles

One Figure, One Idea. / 单图单观点。  
Form Follows Meaning. / 构图服务于含义。  
Color Is Semantic. / 色彩具有语义。  
Metaphor Before Decoration. / 隐喻优先于装饰。  
Negative Space Is Structure. / 留白也是结构。  
Caption Is the Takeaway. / 图注提炼判断。

视觉灵感：[Addy Osmani 的文章插图](https://x.com/addyosmani/status/2128026328871952420)。本规范是 YJ 微信文章场景的独立归纳与适配，不是原图复刻或作者官方设计规范。
