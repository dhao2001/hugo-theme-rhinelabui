# 0004 博客功能补齐与路由/搜索修复

对应合并：`986de8c`（第二期提交 `da22a12` → `6a83b16`、`d91c793`，以及收尾修复 `4e2fd02`、`731665f`）。

## 背景与问题

在 `0003` 的扩展底座就绪后，本轮以“按需加载、默认零负担”为原则补齐技术博客常用能力。功能联调过程中同时暴露出两类交互隐患：顶栏存在重复搜索入口且点击当前页链接仍会触发冗余跳转；文章切换与 3D 暖机时场景姿态、路由状态与模式切换偶发竞态。

## 方案与关键取舍

### 按需加载的博客功能

所有重型第三方库均通过 `data/rhine/external.toml` 声明并由 `PageLifecycle` + `ResourceLoader` 按需加载，未启用功能的页面不产生额外请求：

| 模块 | 主要能力 |
|---|---|
| 图片管线与封面 | 新增 `rhine/image/{resolve,responsive,img}.html`，正文图片输出宽高与 `srcset`，文章页支持可选封面（列表/归档/首页保持无缩略图） |
| PhotoSwipe 灯箱 | `src/shell/features/gallery.ts`，点击正文独立图片时加载并接入 `OverlayStack`，无 JS 直接打开原图 |
| KaTeX 公式 | `src/shell/features/math.ts`，按站点/单篇 `math` 开关加载渲染正文与目录 |
| Mermaid 图表 | `src/shell/features/mermaid.ts`，距视口 200 px 懒渲染、随 `rl:themechange` 重绘，提供放大查看器与源码回退 |
| 代码块与媒体 | 抽离 `_partials/rhine/code.html` 支持 `title`、`collapse`、`wrap`、`copy=false`；新增 `video`、`youtube`、`bilibili` 短代码，切页暂停 `<video>` |
| 专题页 | 年度归档 `archives.html`、友链、相关文章、独立搜索页 `search.html`（`?q=` 与 facets 同步）、404 快捷检索与分页窗口 |
| Hugo 生态 | 自定义 `rss.xml`、日期本地化、多语言切换与 `html[dir]`、SVG 图标集与 `menus.social` |
| Giscus 评论 | 默认关闭（零 DOM 零请求）；启用后距视口 250 px 懒加载，随主题 `postMessage` 同步并在切页时清理 |

### 合并前收尾修复（`4e2fd02`、`731665f`）

- **导航与搜索弹窗统一（`4e2fd02`）**：PJAX 路由忽略同页点击；合并顶栏重复的搜索入口，统一指向同一搜索弹窗。
- **场景暖机隔离与原子路由切换（`731665f`）**：隔离准备暖机阶段与正式首帧姿态；将 `setMode(mode, immediate?, selection?)` 改为原子下发路由模式与选中项并返回 `Promise<boolean>`（被新路由覆盖或销毁时返回 `false`），同时梳理文章间切换顺序。

## 验证与结果

- 第二期合入时 `shell.js` 约 53.4 KB raw（gzip 约 16.5 KiB，较第一期仅增加约 2.1 KiB gzip），外部重型库均未打入主包。
- `npm run test:unit` 60/60 通过，全量 `npm test` 202/202 通过，新增 `gallery`、`math`、`mermaid`、`code-and-media`、`content-pages`、`language-navigation`、`comments` 与 `scene-transitions` 等浏览器测试。
