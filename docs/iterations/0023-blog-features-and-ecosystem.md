# 0023 — 博客写作、内容组织、Hugo 生态与按需交互功能

## 背景

在完成第一期的底层修复、Hugo 0.172 原生搜索迁移与运行时扩展底座（0022）后，本轮在 `feat/blog-features` 分支上以单模块单提交的方式补齐技术博客核心功能，所有重型第三方能力（PhotoSwipe、KaTeX、Mermaid、Giscus）均按需延迟加载，保持首页与普通文章零额外下载。

## 模块与提交清单

| 提交 | 模块 | 主要内容 |
|---|---|---|
| `87e1346` | 图片管线与文章封面 | 新增 `rhine/image/{resolve,responsive,img}.html`，正文图片输出真实宽高与 `srcset`/`sizes`，文章详情页顶部支持可选封面图（列表、归档、搜索、首页保持无缩略图），OG 复用同一解析管线 |
| `605b7cf` | PhotoSwipe 灯箱 | 在 `data/rhine/external.toml` 声明 PhotoSwipe 5 资源；新增 `src/shell/features/gallery.ts`，点击正文独立图片才加载模块并接入 `OverlayStack` 协调 `Esc` 与滚动锁，无 JS 直接打开原图 |
| `c0b1235` | KaTeX 数学公式 | `exampleSite/hugo.toml` 开启 Goldmark `passthrough`；新增 `src/shell/features/math.ts`，按站点/单篇 `math` 开关加载并渲染 `.rl-prose` 与可选 `.rl-toc`，切页中止防过期回调 |
| `c19bfcc` | Mermaid 流程图 | 新增 `render-codeblock-mermaid.html`（源码 `<pre>` 回退）与 `src/shell/features/mermaid.ts`，距视口 200 px 懒渲染，随 `rl:themechange` 重绘并提供接入 `OverlayStack` 的放大查看器 |
| `d09a266` | 代码块增强与视频短代码 | 抽离 `_partials/rhine/code.html` 支持 `title`、`collapse`（原生 `<details>`）、`wrap` 与 `copy=false`；新增 `video`、`youtube`（遵循 Hugo 隐私设置）、`bilibili` 短代码，切页自动暂停 `<video>` |
| `4aeb6fa` | 内容组织专题页 | 新增年度归档 `layouts/archives.html`、友链 `_partials/rhine/links.html`、相关文章 `_partials/rhine/related.html`、独立搜索页 `layouts/search.html` + `search-page.ts`（`?q=` 经 `Router.updateQuery` 同步与 facets 筛选）、404 快捷检索与分页页码窗口 |
| `0401e59` | Hugo 生态增强 | 新增自定义 `layouts/rss.xml`、日期本地化 `format-date.html`、多语言切换与译文链接（`data-rl-no-pjax`）、`html[dir]`、SVG 图标集 `assets/rhine/icons/*.svg` + `icon.html` 与 `menus.social` |
| `9798049` | Giscus 评论系统 | `params.rhine.comments.enabled` 默认 `false`（零 DOM 零请求）；启用后经 `src/shell/features/comments.ts` 在距视口 250 px 懒加载，随 `rl:themechange` 发送 `postMessage` 同步主题，切页彻底清理 iframe |

## 资源体积与验证

- **`assets/rhine/js/shell.js`**：53,423 B（gzip -9 约 16.5 KiB，较第一期 47,159 B 增长 6,264 B / +2.1 KiB gzip），外部重型库均未打入主包。
- **`npm run typecheck` & `npm run build:check`**：通过。
- **`npm run test:unit`**：60/60 通过（新增 `images.test.mjs`、`ecosystem.test.mjs`）。
- **新增浏览器测试**：`gallery`、`math`、`mermaid`、`code-and-media`、`content-pages`、`language-navigation`、`comments` 全部通过（第三方库均采用本地 mock 与路由拦截离线验证）；全量 `npm test` 202/202 通过，0 跳过。
