# 0008 固定 HUD 与文档流站脚分离及品牌跨字体对齐

对应合并：`1904beb`、`dea62d1`。

## 背景与问题

1. **固定底栏职责过载**：站点引入版权、社交链接、带图标外链和自定义文案后，固定在视口底部的 `#rl-hud-bottom` 在窄屏、平板及含长外链时反复出现挤压、重叠、断崖式跳行和遮挡正文的问题；基于固定视口断点的样式难以适应不同长度的站点配置。
2. **默认三行品牌右缘不齐**：在不同操作系统的默认无衬线字体回退下，`RHINE LAB`、`SYNTHESIZE INFORMATION`、`ANALYSIS OS` 三行文字的渲染宽度不一致，视觉上不如原作工整。

## 方案与关键取舍

### 分层底栏与单调阶梯（`1904beb`）

- **职责分离（`fea7fe2`、`4174288`）**：
  - 所有可滚动页面（文章、列表、归档、标签、关于、搜索、404 与主页列表视图）的固定底栏 `#rl-hud-bottom` 只保留纯净 OS 状态行（可选短文 `footer.hudText`）。
  - 完整站脚信息（社交链接、版权、方点分隔外链组、行内 Markdown `customText`、扩展插槽 `extend/site-footer.html`）移至文档流末尾的 `footer.rl-site-footer`（复用 `_partials/rhine/footer-info.html`），并新增 `footer.links[].icon` 徽标字段。
- **内容实测驱动的单调阶梯（`3763766`、`b702e70`）**：
  - 不可滚动的主页 3D 卡片态由 `src/shell/hud-fit.ts` 在独立 RAF 内离屏批量测宽，按 `T0 → T5` 单调渐进收缩次要信息，尽量维持单行居中对齐，仅在空间确实不足时（`T5`）折为两行。
  - 新增 `footer.infoRow` 配置（默认 `"below"`，可选 `"above"`）控制 T5 折行时的上下行顺序。
  - 全站媒体查询统一改为无亚像素裂缝的 Media Queries Level 4 范围语法（`width < 600px` / `width >= 600px` 等）。
  - 顺带恢复了 `visit-hero.json` 原始字节，确保 Film 渲染一致性。

### 三行品牌跨字体对齐（`dea62d1` / `9d2e26d`）

- 默认品牌（`RHINE LAB` 三行）改为按字符拆分的 flex 间距分布，使其在 Windows / macOS / Linux 不同系统字体回退下均保持对齐；自定义品牌保持普通文本排版，避免破坏中文或其他词长比例。

## 验证与结果

- 新增并扩展 `hud-fit.test.mjs`、`responsive-footer.test.mjs`、`customization.test.mjs` 等用例，覆盖多宽度连续缩放、对称居中预算、分组外链、`infoRow` 两种顺序、触控避让、跨字体与断点品牌对齐，全部通过。
