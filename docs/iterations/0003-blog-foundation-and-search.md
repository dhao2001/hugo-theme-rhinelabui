# 0003 博客扩展基架与 Hugo 0.172 原生搜索

对应合并：`986de8c`（第一期提交 `bdea2ec`、`21b4896`）。

## 背景与问题

在对比成熟 Hugo 博客主题（Stack v4）后，识别出主题在扩展性、数据一致性与原生搜索上的基础缺口：

- 旧搜索依赖手写 `SearchIndex`（`/search.json`）与前端匹配逻辑，维护成本高且不支持小节锚点。
- 本地收藏依赖视觉文件号（`X-001`），文章增删或调整 `fileNumber` 后身份不稳定。
- 分区页和标签页列表数据与主页阵列耦合，非主分区文档计数与分页容易不一致，多分类下还会出现重复条目。
- 缺少统一的页面级插件生命周期、外部资源按需加载器与浮层协调栈，后续引入数学公式、流程图、灯箱、评论会彼此冲突。

## 方案与关键取舍

- **升级最低 Hugo 版本至 `0.172.0`**：直接采用 Hugo 内置分片客户端搜索（`[search]` + `site.SearchClient`），移除 `layouts/home.searchindex.json`，新增 `src/shell/search.ts` 接入 `SearchService`（支持中英文检索、小节锚点、失败清缓存重试与禁用态提示）。
- **收藏绑定 Hugo 原生 `.Path`**：`X-001` 退回纯视觉展示编号，本地收藏 `rl-saved` 改存 `.Path`；加载 `archive.json` 时自动将历史文件号迁移为 `.Path` 并去重。
- **列表与阵列解耦**：新增 `rhine/page-list.html`，分区页与标签页直接渲染 `$pager.Pages`，保证分页计数准确且多分类不重复。
- **运行时扩展底座（`window.Rhine`）**：
  - `src/shell/lifecycle.ts`（`PageLifecycle`）：统一管理 `PageFeature` 的匹配、挂载、清理、`AbortSignal`、`onThemeChange` 与延迟注册补挂载。
  - `src/shell/resources.ts`（`ResourceLoader`）：按 URL 去重加载外部 JS/CSS/ESM，失败时清除缓存支持重试。
  - `src/shell/overlays.ts`（`OverlayStack`）：统一弹窗与查看器的滚动锁与 `Esc` 关闭优先级。
  - 加固 `src/shell/router.ts`：`script#rl-shell` 指纹校验、`[data-rl-page-head]` 整体替换、跨语言整页回退与导航激活态同步。
- **定制插槽与写作基础**：新增 `extend/{head,footer,article-before,article-after}.html`、`custom.css`/`custom.js`、`data/rhine/external.toml`、GitHub Alerts 引用块、`quote` 短代码、`archetypes/` 及完整的 OG/Twitter 元数据。
- **保持视觉克制**：不在首页添加头像，列表页不渲染文章封面缩略图，避免破坏档案界面的整洁度。

## 验证与结果

- `npm run build`、`npm run build:check` 与 `npm run typecheck` 通过（当时 `shell.js` 约 47 KB raw）。
- `npm run test:unit` 57/57 通过（新增 `archive.test.mjs`、`customization.test.mjs`）。
- 全量 `npm test` 184/184 通过，0 跳过（新增 `search.test.mjs`、`extensions.test.mjs`）。
