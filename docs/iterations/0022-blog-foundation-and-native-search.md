# 0022 — 博客扩展基架、数据一致性修复与 Hugo 原生搜索迁移

## 背景

在对比成熟 Hugo 博客主题（Stack v4）后，识别出 Rhinelab 在主题扩展能力、内容数据一致性、运行时插件生命周期与 Hugo 新特性集成上的关键缺口。本轮作为功能演进第一期，优先修复现存数据隐患、升级至 Hugo 0.172 原生客户端搜索，并搭建后续数学公式、Mermaid、灯箱、评论等能力所需的统一扩展底座。

## 关键决策

- **最低 Hugo 版本升至 `0.172.0`**：直接采用 Hugo 0.172 内置的分片客户端搜索（`[search]` + `site.SearchClient`），移除旧 `SearchIndex`（`/search.json`）与前端手写匹配逻辑。经实测，主题顶层 `[search]` 配置可正常合并至站点，站点可通过 `enable = false` 覆盖关闭，子路径部署（如 `/blog/`）自动带正确前缀。
- **收藏绑定 Hugo 原生 `.Path`**：文件号（`X-001`）退回纯视觉展示编号，本地收藏 `rl-saved` 改存页面 `.Path`，免造自定义 key，且加载 `archive.json` 时自动将旧版文件号迁移为 `.Path` 并去重。
- **列表与阵列数据解耦**：分区页与标签页直接基于 `$pager.Pages` 渲染，非主分区文档与计数、分页保持一致，多分类模式下列表页不重复。
- **两类页脚分离定制**：底部 HUD 开放版权、自定义短文本、备案链接与各状态项显隐开关；新增文章底部页脚承载文章许可、文末说明与扩展插槽。
- **视觉克制**：本轮不在首页加头像，也不在列表页渲染文章封面缩略图；Front Matter `image` 先用于生成 OG / Twitter 分享预览图。

## 主要变更

- **原生搜索与版本升级**：更新 `hugo.toml`、`theme.toml`、`exampleSite/hugo.toml` 与 `layouts/_partials/rhine/config.html`，删除 `layouts/home.searchindex.json`，新增 `src/shell/search.ts` 并改造 `src/shell/modals.ts`（支持中英文检索、小节锚点跳转、失败清缓存重试与禁用态提示）。
- **数据修复与模板整理**：
  - 新增 `layouts/_partials/rhine/{page-list,record-data,record-items,toc-numbers,article-option}.html`，更新 `term.html`、`section.html`、`record-list.html`、`page.html` 与 `archive-data.html`；
  - 更新 `src/shared/contract.ts`（`ArchiveRecord.path`、`rl:themechange`）与 `src/shell/archive.ts`（`.Path` 收藏、旧数据迁移、请求失败清缓存）；
  - 修复 `layouts/_markup/render-link.html` 保留站内链接的查询参数（`RawQuery`）。
- **运行时扩展底座**：
  - 新增 `src/shell/lifecycle.ts`（`PageLifecycle`，提供 `PageContext`、`AbortSignal`、`onThemeChange` 与延迟注册补挂载）、`src/shell/resources.ts`（`ResourceLoader`，按 URL 去重与失败重试）、`src/shell/overlays.ts`（统一浮层栈与 `Esc` 优先级，配合 `--rl-z-viewer: 50`）；
  - 在 `window.Rhine` 暴露 `registerFeature`、`loadScript`、`loadStyle`、`loadModule`、`pushOverlay`、`getTheme`、`navigate`、`updateQuery`；
  - 加固 `src/shell/router.ts`：`script#rl-shell` 校验、`[data-rl-page-head]` 整体替换、按 `data-rl-menu-id` 同步导航激活态、跨语言切页整页回退；
  - 新增 `data/rhine/external.toml` 与 `layouts/_partials/rhine/external.html`。
- **定制、写作与 SEO**：
  - 新增扩展插槽 `layouts/_partials/rhine/extend/{head,footer,article-before,article-after}.html`，支持站点 `assets/rhine/css/custom.css` 与 `assets/rhine/js/custom.js`；
  - 扩展 `hud-bottom.html` 并新增 `article-footer.html`，同步调整 `frame.css`、`reader.css`、`responsive.css`；
  - 新增 `layouts/_markup/render-blockquote.html`（GitHub Alerts）与 `layouts/_shortcodes/quote.html`；
  - `head.html` 补全 Favicon、`canonicalUrl`、`robots`、`og:locale`、`article:*`、`og:image` / `twitter:image` 与 `hreflang`；`page.html` 补全分类链接与 `readingTime` / `wordCount` / `headingAnchor` 开关；
  - 新增 `archetypes/{default,posts,notes,projects,categories}.md` 并补全 `i18n/{en,zh}.yaml`。

## 验证

- `npm run build` & `npm run build:check`：通过（`assets/rhine/js/shell.js` 47,159 B）。
- `npm run typecheck`：通过。
- `npm run test:unit`：57/57 通过（新增 `tests/archive.test.mjs`、`tests/customization.test.mjs`）。
- `npm test`：184/184 通过，0 跳过（新增 `tests/search.test.mjs`、`tests/extensions.test.mjs`，更新 `tests/smoke.test.mjs`、`tests/toc.test.mjs`）。
