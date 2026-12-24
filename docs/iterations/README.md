# 迭代记录索引

本目录记录项目关键设计与工程决策的背景、取舍与验证结果。现行系统设计与接口契约以 [DESIGN.md](../DESIGN.md)、[CONTRACT.md](../CONTRACT.md) 和 [TESTING.md](../TESTING.md) 为准。

> 注：公开基线 `28dec89` 之前的早期记录（原 `0001`–`0020`）已压缩归档至 `0001-early-history.md`；从 `0002` 起与公开分支 `main` 的主要合并节点一一对应。

| 编号 | 文档 | 对应节点 | 核心结论 |
|---|---|---|---|
| `0001` | [早期移植与基础定型](0001-early-history.md) | `28dec89` 之前 | 确立三独立 bundle、裁减重资产、系统字体策略、手机精简模式、帧节拍与已否决的早期渲染实验 |
| `0002` | [测试与调试管线重构](0002-runtime-pipeline.md) | `28dec89` | 统一 `scripts/run.mjs`、本机配置分层、真实 GPU 能力探测、产物脱敏与 `build:check` |
| `0003` | [博客扩展基架与 Hugo 0.172 原生搜索](0003-blog-foundation-and-search.md) | `986de8c`（一期） | 升级至 Hugo 0.172 原生分片搜索、收藏改绑 `.Path`、建立 `window.Rhine` 扩展底座与定制插槽 |
| `0004` | [博客功能补齐与路由/搜索修复](0004-blog-features-and-transitions.md) | `986de8c`（二期与收尾） | 按需接入图片管线、PhotoSwipe、KaTeX、Mermaid、Giscus、专题页；统一搜索弹窗并原子化 `setMode` |
| `0005` | [布局契约、Film 光学阵列与开场大寻道](0005-film-optics-and-seek-intro.md) | `143d1b0`（前半） | 建立 `setLayout` 契约、切换为 Film 光学阵列、主题波浪过渡、悬浮标题预览与三屏认证开场 |
| `0006` | [无框阅读布局、轻量化双环、4K 海报与并行交接](0006-frameless-reader-and-assets.md) | `143d1b0`（后半） | 无框磨砂阅读分栏、横向 Tab 目录、RLR2 轻量双环、12 张响应式海报、文末三键条与解密覆层 |
| `0007` | [三段式错峰交接、渲染减负与 `auto-v2` 实时校准](0007-perf-and-auto-quality.md) | `78e4783` / `0f82e48` / `4c5a65c` | `seal → handoff → decrypt` 错峰交接、Early-Z/R16F AO/GLB 瘦身与真实视角二段校准 |
| `0008` | [固定 HUD 与文档流站脚分离及品牌跨字体对齐](0008-responsive-hud-and-footer.md) | `1904beb` / `dea62d1` | OS 状态行与完整站脚解耦、`T0–T5` 单调阶梯自适应、Level 4 范围查询与三行品牌对齐 |
| `0009` | [寻道 `SELECTING FILES...` 覆层与时钟/Skip 焦点修复](0009-intro-overlay-and-clock-fixes.md) | `7805edf` / `074b4be` | 寻道期同步挂载屏幕空间定位覆层，修复底栏时钟开场唤醒与 Skip 按钮键盘焦点 |
| `0010` | [Archive Dossier 文章版式](0010-archive-dossier.md) | `feat/post-style`（待合并） | 定名 `cassette` / `dossier` 双文章版式；新增高雾度磨砂盘阵、连续滚盘切篇、三段式 ASCII 切换终端与自主巡航舞台 |
