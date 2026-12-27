# 模块契约与协作边界

本文定义各模块的目录归属、跨 bundle 接口、DOM 骨架、状态属性与扩展 API。设计原因与渲染细节见 [DESIGN.md](DESIGN.md)。

修改本文或 [`src/shared/contract.ts`](../src/shared/contract.ts) 属于跨模块变更，两者应在同一提交中同步更新。

## 1. 文件归属

| 模块 | 负责范围 |
|---|---|
| `templates` | `layouts/`（除 `home.html`、`_partials/rhine/home-hud.html`）；`assets/rhine/css/{tokens,base,frame,reader,dossier,dossier-rack,lists,syntax,responsive}.css`；`assets/rhine/icons/`；`layouts/_shortcodes/`；`archetypes/`；`i18n/`；`data/rhine/` |
| `shell` | `src/shell/**`；`layouts/home.html`；`layouts/_partials/rhine/home-hud.html`；`assets/rhine/css/{home,modals,transitions,scroll}.css` |
| `boot` | `src/boot/**`；`assets/rhine/css/boot.css` |
| `scene` | `src/scene/**` |
| `content` | `exampleSite/content/**`、`exampleSite/static/**` |
| 集成（main） | `src/shared/`、`scripts/`、`tests/`、`docs/`、根目录配置、`exampleSite/hugo.toml`、`static/rhine/`、`assets/rhine/visit/` |

`assets/rhine/js/*.js` 由 `npm run build` 生成并随仓库提交，不要手动编辑。

## 2. 构建产物与加载

- **四个打包产物**：
  - `src/shell/index.ts` → `assets/rhine/js/shell.js`（ESM，模板经 `<script type="module">` 加载）
  - `src/scene/index.ts` → `assets/rhine/js/scene.js`（ESM，由 `shell` 动态 `import()`，默认导出符合 `MountScene`）
  - `src/boot/index.ts` → `assets/rhine/js/boot.js`（ESM，由 `shell` 动态 `import()`，默认导出符合 `RunBoot`）
  - `src/shell/preflight.ts` → `assets/rhine/js/preflight.js`（IIFE，内联于 `<head>` 中 `rl-config` 之后执行）
- **共享模块**：跨 bundle 仅从 `src/shared/contract.ts` 导入类型；`preflight` 与 `shell` 共享 `src/shared/boot-policy.ts`（开场判定、存储键与减少动效判定）；`shell` 与 `scene` 共享 `src/shared/theme-motion.ts` 的过渡时间基及 `src/shared/dossier-timing.ts` 的版式交接时序。
- **静态资源与 URL**：JS、CSS 与 `assets/rhine/visit/{visit-lighting.bin,visit-stock.json,visit-hero.json,visit-rotors.bin}` 经 Hugo `resources.Get | fingerprint` 处理（生产环境压缩 JS/CSS）；站内 URL 统一经 `relURL` / `.RelPermalink` 生成，兼容子路径部署。

## 3. Hugo 数据与站点配置

### 输出格式与档案索引

- 主题 `hugo.toml` 定义 `ArchiveIndex → /archive.json`（模板 `layouts/home.archiveindex.json`）。安装主题的站点必须在 `outputs.home` 中显式包含 `"ArchiveIndex"`（Hugo 不会从主题合并 `outputs` 与 `markup.highlight`）。
- 缓存 partial `rhine/archive-data.html` 输出 `columns`、`records` 与 `byPage`（`RelPermalink → ArchiveRecord`）：
  - `params.rhine.columns = "sections"` 按 `mainSections` 顺序分列；`"categories"` 按文章数降序并省略空列。
  - 每列内按日期降序排列，`row` 为列内序号；`path` 为页面 `.Path`（稳定身份，用于收藏与去重）；`id` 为 `filePrefix` 加全站按日期升序的三位编号（可被 `fileNumber` 覆盖）。
- 列表页（`section.html`、`term.html`）通过 `rhine/page-list.html` 直接渲染 `$pager.Pages`，保证分页总数准确且多分类条目不重复。

### 原生客户端搜索

- 最低要求 Hugo `0.172.0`（标准版）。主题默认启用 `[search]`（`enable = true`、`fragments = true`、`facets = ["tags", "categories"]`），站点可通过 `enable = false` 关闭。
- `rhine/config.html` 经 `site.SearchClient` 导出 `searchClientURL`，由前端 `SearchService` 按需加载。

### 文章 Front Matter 与扩展插槽

- **常用字段**：`title`、`date`、`subtitle`、`summary`、`description`、`tags`、`categories`、`clearance`（默认 `LEVEL 1`）、`fileNumber`、`rhineLayout`、`rhineBadge`、`image` / `imageAlt` / `imageCaption` / `cover`、`toc` / `tocNumbered` / `numberHeadings`、`readingTime` / `wordCount` / `headingAnchor`、`math`、`related`、`comments`、`license`、`links`、`canonicalUrl`、`robots`。
- **文章版式解析**：`_partials/rhine/article-layout.html` 将归档文章版式统一解析为 `"cassette"` 或 `"dossier"`（站点默认 `params.rhine.article.layout` 默认为 `"cassette"`，单篇可通过 `rhineLayout` 覆盖；普通独立页面固定为 `"cassette"`）。`dossier` 版式下可用 `rhineBadge` 自定义黑色标牌短文案。
- **RSS 与日期**：`layouts/rss.xml` 受 `params.rhine.rss` 与 `services.rss.limit` 控制；日期统一经 `_partials/rhine/format-date.html` 按 `params.rhine.dateFormat` 格式化。
- **用户覆盖点**：`_partials/rhine/extend/{head,footer,site-footer,article-before,article-after}.html`、`assets/rhine/css/custom.css`、`assets/rhine/js/custom.js`。第三方库版本集中声明在 `data/rhine/external.toml` 并经 `_partials/rhine/external.html` 读取。

## 4. 常驻外壳 DOM 骨架

定义位于 `layouts/baseof.html`。PJAX 切换时只替换 `#rl-swap` 与带有 `data-rl-page-head` 的 `<head>` 节点，其余节点常驻：

```html
<html lang dir data-rl-theme="dark|light" data-rl-kind="home|post|page|list|taxonomy|404" class="no-js">
<head>
  <!-- 内联主题解析脚本 + rhine/head.html（含元数据、CSS、#rl-config、preflight、script#rl-shell、extend/head.html） -->
</head>
<body>
  <div id="rl-scene" aria-hidden="true"></div>         <!-- WebGL canvas 与寻道/解密覆层宿主 -->
  <img id="rl-poster" alt="" aria-hidden="true">      <!-- 响应式静态海报（1080p/4K srcset） -->
  <div id="rl-veil" aria-hidden="true"></div>          <!-- 非主页背景遮罩 -->
  <header id="rl-hud-top">…</header>                  <!-- 品牌、nav.rl-nav、语言切换、功能按钮 -->
  <main id="rl-main">
    <div id="rl-swap" data-rl-kind="…" data-rl-title="…">…</div>
  </main>
  <footer id="rl-hud-bottom" class="rl-hud-row">…</footer>
  <div id="rl-modal-root"></div>                      <!-- 搜索 / 收藏 / 设置弹窗宿主 -->
  <div id="rl-boot"></div>                            <!-- 开场宿主 -->
  <div id="rl-announcer" class="rl-sr-only" aria-live="polite"></div>
  <!-- extend/footer.html -->
</body>
</html>
```

### `rl-config` 配置载荷

由 `layouts/_partials/rhine/config.html` 输出为 `<script type="application/json" id="rl-config">`：

| 字段 | 说明 |
|---|---|
| `visitURL` | `{ lighting, stock, hero, rotors? }`，均为加指纹资源路径 |
| `archiveURL` / `searchClientURL` | 档案索引与 Hugo 原生搜索客户端路径 |
| `sceneURL` / `bootURL` / `modelURL` | 懒加载 JS bundle 与 `archive-cassette.glb` 路径 |
| `posterURL` | `{ dark, light, home: { dark, light }, post: { landscape, portrait } }`，各项含 `{ src, srcset }` |
| `homeURL` | 站点首页 `RelPermalink` |
| `theme` / `liveBackground` / `boot` | 站点默认主题、实时背景与开场策略 |
| `quality` / `fps` / `transmission` / `antialias` / `fullEffects` | 渲染偏好默认值 |
| `brand` / `operator` / `i18n` | 品牌信息、认证操作员名与界面本地化文案 |

### 根元素与底栏状态属性

| 属性 / 类名 | 挂在 | 维护者 | 含义 |
|---|---|---|---|
| `data-rl-dossier` | `html` | 模板 + `shell` | 当前为 `dossier` 文章页时存在，跳过静态海报与 3D 舞台展示 |
| `.rl-dossier-pending` | `html` | `preflight` → `shell` | 首屏直达 `dossier` 文章页待播放入场动效时暂隐侧栏装饰，保持正文立即可读 |
| `data-rl-kind` | `html` | 模板 + `shell` | 当前页面类型 |
| `data-rl-theme` | `html` | 模板 + `shell` | 当前逻辑主题（`dark` / `light`） |
| `data-rl-motion` | `html` | `shell` | `reduced` / `full` |
| `data-rl-theme-motion` | `html` | `shell` | 主题 850 ms 平滑插值期间存在 |
| `data-rl-view-change` | `html` | `shell` | 视图切换过渡期间为 `list` / `card` |
| `.no-js` → `.js` | `html` | `shell` | JS 初始化就绪 |
| `.rl-live` | `html` | `shell` | 3D 场景已通过准备门禁并显示 |
| `.rl-lite` | `html` | `shell` | 精简效果模式 |
| `.rl-listview` | `html` | `shell` | 主页处于列表视图 |
| `.rl-swapping` | `html` | `shell` | PJAX 换页进行中 |
| `.rl-modal-open` / `.rl-booting` | `html` | `shell` | 弹窗或开场期间锁定背景交互与滚动 |
| `.rl-scrollbar` | `html` | `shell` | 启用自绘滚动条 `#rl-scrollbar` |
| `.rl-boot-pending` | `html` | `preflight` → `shell` | 首帧待开场，遮挡海报与 HUD 防止闪现 |
| `.rl-scene-pending` | `html` | `preflight` / `shell` | 场景挂载中，暂留舞台并显示对应海报 |
| `.rl-poster-fade` | `html` | `shell` | 冷启动揭示 3D 时为海报启用 520 ms 淡出 |
| `.rl-intro-seeking` | `html` | `shell` | 开场大寻道期间暂隐主页卡片 HUD |
| `data-rl-hud-tier` | `#rl-hud-bottom` | `shell` | 主页卡片态宽度阶梯 `0`–`5` |
| `data-rl-hud-align` | `#rl-hud-bottom` | `shell` | 单行对齐方式（`center` / `gap`） |
| `data-rl-info-row` | `#rl-hud-bottom` | 模板 | 可选 `above`，控制 T5 折行时信息行位置 |

### `#rl-swap` 关键语义约定

- **主页（`layouts/home.html`）**：包含卡片 HUD 与服务端渲染的 `.rl-fallback` 列表；`button.rl-list-toggle` 切换视图；`.rl-hover-label` 在宽屏精确指针 3D 卡片态显示悬停卡预览。
- **文章页与普通文档页**：`cassette` 文章页结构为 `.rl-post > (.rl-stage > .rl-stage-slot + .rl-caption) + .rl-flow > article.rl-reader[data-rl-layout="cassette"]`；`dossier` 文章页结构为 `.rl-post.rl-post--dossier > .rl-dossier-stage + (.rl-flow > .rl-dossier-plate + article.rl-reader[data-rl-layout="dossier"])`；普通文档页直接渲染 `article.rl-reader.rl-reader--page`。存在 `[data-rl-toc]` 时，`reader` 在 `#rl-main` 下按页面生命周期挂载随滚动/折叠接力的侧边目录锚点 `.rl-toc-dock`。
- **动作与插槽**：`[data-rl-action]` 约定取值包括 `open`、`search`、`saved`、`settings`、`save`、`top`、`share`、`reinit`、`prev`、`next`、`column-prev`、`column-next`、`listview`。
- **代码块与媒体**：代码块外包 `figure.rl-code[data-lang]`（折叠态使用 `<details class="rl-code-fold">`）；Mermaid 输出 `figure.rl-diagram[data-rl-diagram="mermaid"]`；图片灯箱链接带 `a[data-rl-lightbox][data-rl-no-pjax]`；站内链接若需跳过 PJAX 可加 `data-rl-no-pjax`。
- **站脚**：所有可滚动页面末尾渲染 `footer.rl-site-footer`（复用 `_partials/rhine/footer-info.html`），包含社交链接、版权、方点分隔链接组（支持 `icon` 字段）、行内 Markdown `customText` 与 `extend/site-footer.html`。

## 5. 运行时接口与事件

### TypeScript 共享契约（`src/shared/contract.ts`）

- `ArchiveIndex` / `ArchiveColumn` / `ArchiveRecord`：`/archive.json` 结构。
- `ArticleLayout`：文章版式类型（`"cassette" | "dossier"`）。
- `SceneOptions` / `SceneController` / `SceneEvents` / `MountScene`：外壳与 3D 场景的完整通信接口。`setMode(mode, immediate?, selection?)` 原子提交路由与选中项，返回 `Promise<boolean>`（`false` 表示被新路由覆盖或已销毁）；`setLayout(layout)` 接收 `.rl-stage-slot` 的 CSS 像素矩形；`selectedCardRect()` 与 `setDossierLift(active)` 供首页切入 `dossier` 文章页时读取选中磁碟投影并驱动微幅抬升；`waitUntilReady()` 触发准备门禁（内部含约 2000 ms 可选工作期限）；`holdIntro(onReveal)` 锁定寻道首帧并在尾声或打断时最多回调一次 `onReveal(animate)`。
- `BootOptions` / `BootHandle` / `RunBoot`：开场控制器接口。`onPrepare(phase)` 按 `context` / `warm` / `settle` 释放后台工作；`logoOnly = true` 时仅播 Logo 动画并直接调用 `onArrayEntry`。
- 画质与帧率类型：`QualityPreference`、`FrameRateCap`、`TransmissionPreference`、`AntialiasPreference`、`SceneQualityState`。调试模式（`rl-debug=perf`）下挂载的 `__rlPerf()` 与 `__rlScene.capture()` 不属于稳定契约。

### `window.Rhine` 扩展底座

| 方法 | 说明 |
|---|---|
| `registerFeature(feature)` | 注册 `PageFeature`（`name`、`match`、`mount`、`onThemeChange?`）；在 `rl:beforeswap` 自动中止 `AbortSignal` 并执行清理，在 `rl:navigate` 重新挂载匹配项；晚于首屏注册会立即尝试挂载当前页 |
| `loadScript` / `loadStyle` / `loadModule` | 按 URL 去重加载外部资源，失败时清除缓存以便重试（ESM 重试附带缓存破坏参数） |
| `pushOverlay` | 接入统一浮层栈，协调 `.rl-modal-open` 滚动锁与 `Esc` 关闭优先级，打开时取消进行中的大寻道 |
| `getTheme()` | 返回当前逻辑主题（`"dark" | "light"`） |
| `navigate(url)` | 触发 PJAX 导航 |
| `updateQuery(...)` | 更新查询参数并保留 `history.state.rl` |

内置注册的 `PageFeature`：`reader`、`gallery`、`math`、`mermaid`、`archives`、`search-page`、`comments`。

### 自定义事件与本地存储

- **自定义事件**（派发于 `document`）：
  - `rl:beforeswap`：`{ url }`，替换 `#rl-swap` 前触发，用于释放页面级资源
  - `rl:navigate`：`{ url, kind }`，首屏就绪及每次替换完成后触发
  - `rl:themechange`：`{ theme }`，逻辑主题实际变化时触发一次
  - `rl:bootfade`：派发于 `#rl-boot`，开场开始淡出时触发（底栏时钟据此恢复并同步）
- **localStorage**：
  - `rl-settings`：用户偏好（主题、画质、帧率、透射、抗锯齿、完整效果、列表视图等）
  - `rl-saved`：收藏页面的 `.Path` 数组（加载 `archive.json` 时自动迁移历史文件号并去重）
  - `rl-quality:v6:<renderer>:<pixelBucket>:<dpr4>`：自动画质测量记忆
- **sessionStorage**：
  - `rl-booted`：标记当前会话已播放开场
  - `rl-search`：保留检索浮窗的查询词、筛选器与滚动位置
- **全局快捷键**：主页 `←/→` 切列、`↑/↓` 切档、`Enter` 打开、`L` 切视图；全局 `/` 搜索、`Esc` 依次关闭已展开的侧边目录抽屉、顶层浮层或返回上一级（输入框聚焦或带修饰键时忽略）。

## 6. CSS 设计令牌（`assets/rhine/css/tokens.css`）

公开令牌（亮/暗端点存于 `--rl-{light,dark}-*-rgb`，主题过渡期间由 `shell` 写入私有 `--rl-motion-*-rgb` 驱动平滑插值）：

- **色彩**：`--rl-ink`、`--rl-muted`、`--rl-line`、`--rl-paper`、`--rl-panel`、`--rl-field`、`--rl-accent`（均配对应 `-rgb` 三元组）以及非主页阅读覆盖通道 `--rl-reader-{paper,ink,muted,accent}-rgb`。
- **字体**：
  - `--rl-font-sans`：系统无衬线中英文字体栈
  - `--rl-font-mono`：系统等宽代码字体栈
- **布局与动效**：
  - `--rl-edge: clamp(20px, 3.1vw, 59px)`
  - `--rl-u: min(calc(100vw / 1920), calc(100vh / 1080))`
  - `--rl-ease: cubic-bezier(.2, .7, .2, 1)`
- **层级**：`--rl-z-scene: 0`、`--rl-z-poster: 1`、`--rl-z-veil: 2`、`--rl-z-main: 10`、`--rl-z-hud: 20`、`--rl-z-modal: 40`、`--rl-z-viewer: 50`、`--rl-z-boot: 60`。
