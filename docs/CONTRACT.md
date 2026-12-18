# 模块契约（多 Agent 协作边界）

修改本文件或 `src/shared/contract.ts` 属于跨模块变更，两者在同一提交中更新。

## 1. 文件归属

| 模块 | 负责范围 |
|---|---|
| templates | `layouts/`（除 `home.html`、`_partials/rhine/home-hud.html`）；`assets/rhine/css/{tokens,base,frame,reader,lists,syntax,responsive}.css`；`assets/rhine/icons/`；`i18n/`；`layouts/_shortcodes/`；`archetypes/`；`data/rhine/` |
| shell | `src/shell/**`；`layouts/home.html`；`layouts/_partials/rhine/home-hud.html`；`assets/rhine/css/{home,modals,transitions,scroll}.css` |
| boot | `src/boot/**`；`assets/rhine/css/boot.css` |
| scene | `src/scene/**` |
| content | `exampleSite/content/**`、`exampleSite/static/**` |
| 集成（main） | `src/shared/`、`scripts/`、`tests/`、`docs/`、根配置、`exampleSite/hugo.toml`、`static/rhine/`、`assets/rhine/visit/` |

`assets/rhine/js/*.js` 由 `npm run build` 生成并提交入库，勿手改。

## 2. 构建产物与加载

- **esbuild 入口**：`src/shell/index.ts → shell.js`、`src/scene/index.ts → scene.js`、`src/boot/index.ts → boot.js`。三者打包为独立 ESM 以支持懒加载，跨 bundle 仅从 `src/shared/contract.ts` 导入类型；首屏 preflight 与 shell 共享 `src/shared/boot-policy.ts`，shell 与 scene 共享 `src/shared/theme-motion.ts` 的主题过渡时间基。
- **加载方式**：模板经 `<script type="module">` 加载 `shell.js`；`scene.js` 与 `boot.js` 由 shell 通过 `import(url)` 懒加载，默认导出分别符合 `MountScene`、`RunBoot`。
- **首屏 preflight**：`src/shell/preflight.ts` 与 shell 共用 `src/shared/boot-policy.ts` 的开场判定与 storage key，打包为极小 IIFE `preflight.js` 内联在 head 的 `rl-config` 之后执行。将播放开场的主页在首帧添加 `.rl-boot-pending`，由 boot DOM 接管或取消/失败时清理；`Settings.reduced` 复用同一动态效果判定。
- **静态资源与 URL**：所有 JS / CSS 与 `assets/rhine/visit/{visit-lighting.bin,visit-stock.json,visit-hero.json,visit-rotors.bin}` 均经 `resources.Get | fingerprint`（JS/CSS 生产环境追加 `minify`），站内 URL 经 `relURL` / `.RelPermalink` 生成以支持子路径部署。3D 基础模型为 `static/rhine/models/archive-cassette.glb`，Film 阵列、外壳与轻量双环数据来自上述 `assets/rhine/visit/` 资产（其中 `visit-rotors.bin` 为离线精简后的 RLR2 轻量双环，独立异步拉取并在缺失或失败时回退 GLB 内构）；默认使用系统字体，不内置 webfont、音频或 Service Worker。

## 3. 数据：Hugo 输出与原生搜索

- **档案索引**：主题 `hugo.toml` 定义输出格式 `ArchiveIndex → /archive.json`（模板 `layouts/home.archiveindex.json`），站点需在 `outputs.home` 中声明。
- **分组与列表**：缓存 partial `rhine/archive-data.html` 计算阵列数据，返回 `dict`：
  - `columns`：`params.rhine.columns = "sections"` 时按 `site.Params.mainSections` 顺序；`"categories"` 时按页面数降序（省略空列）。
  - `records`：每列内按日期降序，`row` 为列内序号；`path` 为页面 `.Path`（稳定身份，用于收藏与去重）；`id` = `filePrefix` + 全站按日期**升序**的三位展示编号，`fileNumber` 可覆盖。
  - `byPage`：`RelPermalink → ArchiveRecord`，供文章页和列表页查询视觉编号与阵列位置。
  - 分区页与标签页（`section.html`、`term.html`）通过 `rhine/page-list.html` 直接按 `$pager.Pages` 渲染，使独立文档计入列表并与分页总数一致，同时避免多分类模式下条目重复。
- **原生客户端搜索**（Hugo ≥ 0.172.0）：主题 `hugo.toml` 默认启用 `[search]`（`enable = true`、`fragments = true`、`facets = ["tags", "categories"]`），站点可通过 `enable = false` 覆盖关闭。`rhine/config.html` 经 `site.SearchClient` 导出客户端脚本路径 `searchClientURL`（生产环境压缩并加指纹），由前端 `SearchService` 按需动态加载。
- **文章 front matter**：`title`、`date`、`subtitle`、`summary`、`description`、`tags`、`categories`、`clearance`（默认 `LEVEL 1`）、`fileNumber`（可选展示编号）、`rhineLayout`（阅读布局白名单，当前默认 `reading`）、`image` / `imageAlt` / `imageCaption` / `cover`、`toc` / `tocNumbered` / `numberHeadings`、`readingTime` / `wordCount` / `headingAnchor`、`math`、`related`、`comments`、`license`、`links`、`canonicalUrl`、`robots`。
- **RSS 与日期**：`layouts/rss.xml` 受 `params.rhine.rss`（`fullContent`、`includeCover`、`mainSectionsOnly`）与 `services.rss.limit` 控制，改写标签内相对链接为绝对地址并剔除交互控件；日期统一经 `_partials/rhine/format-date.html` 按 `params.rhine.dateFormat` 格式化。

## 4. 常驻外壳 DOM（`layouts/baseof.html`）

PJAX 仅替换 `#rl-swap`，其余节点常驻：

```html
<html lang dir data-rl-theme="dark|light" data-rl-kind="home|post|page|list|taxonomy|404" class="no-js">
<head> … {{ partial "rhine/head.html" . }}（含 <title>、带 data-rl-page-head 的页面级元数据、Favicon、styles[+custom.css]、config JSON、preflight、script#rl-shell[+custom.js]、extend/head.html）</head>
<body>
  <div id="rl-scene" aria-hidden="true"></div>         <!-- WebGL canvas、寻道覆层 .rl-intro-overlay 与解密覆层 svg.rl-inspection-marks 宿主，fixed 全屏 -->
  <img id="rl-poster" alt="" aria-hidden="true">      <!-- 响应式静态海报（home + post 横/竖屏，1080p + 4K srcset） -->
  <div id="rl-veil" aria-hidden="true"></div>          <!-- 列表/静态页时压暗 3D/海报；主页与文章页透明 -->
  <header id="rl-hud-top">  .rl-brand(a 链接主页) · nav.rl-nav(a[data-rl-menu-id]) · .rl-lang(多语言切换) · button[data-rl-action=search|saved|settings] </header>
  <main id="rl-main"><div id="rl-swap" data-rl-kind="…" data-rl-title="…">…页面内容…</div></main>
  <footer id="rl-hud-bottom" class="rl-hud-row"> .rl-hud-start(.rl-powered · .rl-session · .rl-hud-text) · .rl-hud-center(.rl-footer-info，仅主页卡片态可见) · .rl-hud-end(.rl-operator · time.rl-clock · a.rl-reinit) </footer>
  {{ partial "rhine/extend/footer.html" . }}
  <div id="rl-modal-root"></div>   <!-- shell 动态渲染检索/收藏/设置弹窗 -->
  <div id="rl-scrollbar"></div>    <!-- shell 动态插入，aria-hidden，自绘滚动条 -->
  <div id="rl-boot"></div>         <!-- boot 宿主 -->
  <div id="rl-announcer" class="rl-sr-only" aria-live="polite"></div>
  <!-- rl-config JSON 位于 head，先于 preflight 与 shell -->
</body>
</html>
```

`rl-config`（由 `rhine/config.html` 输出）：

```json
{ "visitURL": {"lighting": "/rhine/visit/visit-lighting.<hash>.bin", "stock": "…", "hero": "…", "rotors": "…"},
  "archiveURL": "/archive.json", "searchClientURL": "/_search/client.<hash>.js",
  "sceneURL": "/rhine/js/scene.<hash>.js", "bootURL": "/rhine/js/boot.<hash>.js",
  "modelURL": "/rhine/models/archive-cassette.glb",
  "posterURL": {"dark": "…", "light": "…", "home": {"dark": {"src","srcset"}, "light": {…}}, "post": {"landscape": {…}, "portrait": {…}}},
  "homeURL": "/", "theme": "dark|light|auto", "liveBackground": "home|all|off",
  "boot": "session|always|off", "quality": "auto|high|medium|low", "fps": "60|max",
  "transmission": "auto|full|half", "antialias": "auto|4x|2x|smaa|off", "fullEffects": "auto|on|off",
  "brand": {"name","tagline","system","systemMark","poweredBy"}, "operator": "…",
  "i18n": { "searchPlaceholder": "…", … } }
```

### html 状态（CSS 依赖）

| 属性/类 | 设置者 | 含义 |
|---|---|---|
| `data-rl-kind` | 模板首屏 + shell 每次切换 | 页面类型；全站展示完整三行品牌，除主页外的所有路由均在品牌左侧显示返回箭头，文章页启用阅读分栏/堆叠结构 |
| `data-rl-theme` | 模板首屏（auto 时内联解析）+ shell | 逻辑配色目标；切换时立即提交并触发过渡 |
| `data-rl-theme-motion` | shell（主题过渡期间） | 标记正在执行 850 ms 配色插值，用于协调代码块着色与抑制重复背景过渡 |
| `.no-js` → `.js` | shell 启动时 | JS 就绪标记 |
| `.rl-live` | shell（通过 scene 准备门禁后） | 显示已编译暖机的 canvas，隐藏海报 |
| `.rl-lite` | shell 启动时（`Settings.lite`） | 精简效果：海报作背景，卡片 HUD 直接显示 |
| `.rl-listview` | shell（按 `Settings.listView`） | 主页显示服务端列表而非卡片 HUD |
| `.rl-swapping` | shell（PJAX 替换期间） | 过渡动画（`transitions.css`） |
| `.rl-modal-open`、`.rl-booting` | shell | 锁定背景滚动与输入 |
| `.rl-scrollbar` | shell（JS 初始化后） | 隐藏页面级原生滚动条，在桌面与触屏统一显示 `#rl-scrollbar`（无 JS 时由 CSS scroll-timeline 进度条降级） |
| `data-rl-view-change="list\|card"` | shell（视图切换过渡期间） | 视图切换动画（`transitions.css`），结束或打断后移除 |
| `.rl-boot-pending` | head preflight → shell | 首帧铺开场白底并隐藏海报/HUD，boot DOM 接管后移除 |
| `.rl-intro-seeking` | shell（大寻道 `F673–F762` 期间） | 暂隐主页卡片 HUD（`.rl-archive-hud`、`.rl-list-toggle`），至 `F762` 尾声淡入或任意首次输入/取消时立即移除 |
| `.rl-scene-pending` | head preflight / shell → scene reveal 或失败时移除 | 主页偏好卡片视图或直达完整效果文章页、且 WebGL 挂载中时预留舞台并展示对应静态海报，挂载就绪或失败后移除 |
| `.rl-poster-fade` | shell（非开场冷启动揭示场景时，失败回退时移除） | 配合 `.rl-live` 为静态海报启用 520 ms 透明度淡出，让底层的 3D 场景柔和浮现（减少动效时即时切换） |
| `data-rl-measuring` | shell（`measureLayout` 同步测量期间） | 冷启动文章页在 `.rl-live` 前临时应用布局规则测量静止展示矩形，测量结束立即移除 |

### 页面内容约定（`#rl-swap` 内）

- **主页**（`home.html`，归属 shell）：`.rl-home` 包含卡片 HUD（callout、`.rl-hover-label` 悬浮标题预览、`ARCHIVE / SELECT`、档案刻度、列切换、按键提示）及服务端渲染的 `.rl-fallback` 列表（`partial "rhine/record-list.html"`）。在无 JS、`.rl-listview`，或未处于 `.rl-live`、`.rl-lite`、`.rl-scene-pending` 时展示 fallback。`button.rl-list-toggle` 切换两种视图，按钮文案显示目标视图（`LIST VIEW` / `CARD VIEW`），无可显示卡片 HUD 时隐藏。桌面有 JS 时 `.rl-fallback` 为固定在顶栏与底部控件之间的独立滚动区，手机与无 JS 随页面滚动。`.rl-hover-label` 仅在精确指针横屏（`≥ 1200×700`）的主页 3D 卡片态显示当前悬停卡的 `<文件号> / <标题>`（悬停已选卡照常显示，超长省略号截断）。
- **文章页与普通文档页**：文章页在 `#rl-swap` 内包一层 `.rl-post`（`.rl-stage` 含待测槽位 `.rl-stage-slot` 与仅在宽屏实时分栏展示的舞台角标 `.rl-caption`：`FILE <id>` + `INTERNAL DATABASE` + `button[data-rl-action=share]`；`.rl-flow` 承载正文流）。正文主体为 `article.rl-reader[data-reading-layout][data-rl-path][data-rl-id][data-rl-column][data-rl-row]`（`rhineLayout` 白名单解析，默认 `reading`；普通页面带 `.rl-reader--page` 且不含舞台与归档字段；可选 `data-rl-gallery`、`data-rl-math="katex"`）。页眉 `header.rl-reader-head` 包含密级眉标、标题、副标题、`_partials/rhine/article-meta.html`（2×2 语义 `<dl>` 元信息 + 标签行）及可选封面 `figure.rl-cover`；文章目录 `aside.rl-toc > nav#TableOfContents[data-rl-toc]` 置于正文前（普通页保留 `<details>` 折叠）；正文依次承接 `extend/article-before.html`、`div.rl-prose`（`.Content`）、可选 `section.rl-links`、`_partials/rhine/article-actions.html`（全布局统一的文末三键指令条：`button[data-rl-action=save][data-rl-path]`、`a[data-rl-action=top]` 与 `.rl-actions-share` 分享控件，无 JS 仅留回顶）、`footer.rl-article-footer`（`article.license` 与 front matter `license` 支持全局/单篇开关及行内 Markdown 渲染与超链接）、可选 `section.rl-related`、`nav.rl-pager` 及可选 `section.rl-comments[data-rl-comments=giscus]`（默认禁用）；文章页 `.rl-flow` 及其余全部可滚动页面（列表、归档、标签、关于、搜索、404、主页列表视图）末尾均承接文档流站脚 `footer.rl-site-footer`（`_partials/rhine/site-footer.html`，复用 `_partials/rhine/footer-info.html` 按社交、版权、方点分隔链接组、自定义文案与 `.rl-site-footer-extra`（`extend/site-footer.html`）纵向分组，支持行内 Markdown `customText` 与 `footer.links[].icon` 徽标）。
- **专题页**：`layouts/archives.html`（`.rl-archives`，按年分组，无缩略图）；`layouts/search.html`（`.rl-search-page`，复用原生搜索客户端与 facets 筛选）；标签、归档、关于、搜索与 404 页共用无外框渐变通栏版式。
- **代码块、图片、图表与引注**：Chroma 输出 `div.highlight > pre.chroma`，代码块 render hook（经 `_partials/rhine/code.html`）外包 `figure.rl-code[data-lang]`，支持 `title`、`collapse`（`<details class="rl-code-fold">`）、`wrap` 与 `copy=false`，shell 在 `figcaption` 右侧注入 `button.rl-copy`；`render-codeblock-mermaid.html` 输出 `figure.rl-diagram[data-rl-diagram=mermaid]`（含源码 `<pre>` 回退）；`render-image.html` 经 `_partials/rhine/image/{resolve,responsive,img}.html` 生成响应式图片与可选 `a[data-rl-lightbox][data-rl-no-pjax]`；标题 render hook 按 `headingAnchor` 输出 `h2..h6#id` 与 `a.rl-anchor`；`render-blockquote.html` 将 GitHub Alerts 渲染为 `aside.rl-notice`；`quote`、`video`、`youtube`、`bilibili` 短代码提供引文与懒加载媒体嵌入。
- **结构化目录与编号**（`layouts/page.html` + `_partials/rhine/{toc-numbers,toc-tree}.html` + `layouts/_markup/render-heading.html`，归属 templates）：基于 Hugo `.Fragments.Headings` 递归构建语义化层级大纲，并用站点 `markup.tableOfContents` 生成的目录校验层级范围与列表类型。`params.rhine.toc.numbered` 默认开启（设为 `false` 或 front matter `tocNumbered = false` 可关闭），由服务端统一为一级与子级目录链接前置多级 `span.rl-toc-number`（如 `1.`、`1.1.`）；开启 `numberHeadings` 时通过命名 Markup scope 在正文标题内前置 `span.rl-heading-number[aria-hidden]`，保持 Markdown 原文与标题 `id` 不变。文章页在前端增强为横向一级标题 Tab 与可展开子标题面板，无 JS 时直接按文档顺序展示全部语义链接。
- **用户扩展与外部资源**：站点可覆盖 `_partials/rhine/extend/{head,footer,site-footer,article-before,article-after}.html` 以及 `assets/rhine/{css/custom.css,js/custom.js}`；第三方库版本清单集中声明在 `data/rhine/external.toml` 并经 `_partials/rhine/external.html` 读取。

## 5. 运行时行为

### shell

- **PJAX 与顶栏变换**：拦截同源、非 `download`/`target`、非 hash-only、非 `.xml/.json` 资源、无修饰键的左键点击与 `popstate`；拉取 HTML 替换 `#rl-swap` 与所有 `[data-rl-page-head]` 元信息节点，按 `data-rl-menu-id` 同步顶栏导航激活态，执行内嵌脚本，更新 `data-rl-kind`，恢复或重置滚动并移焦至 `#rl-main`，经 `rl-announcer` 播报标题并派发 `rl:beforeswap` / `rl:navigate`。换页前后由 `src/shell/hud-morph.ts` 对 `.rl-brand`、`.rl-nav`、`.rl-tools` 做 380 ms WAAPI FLIP 位置插值（连续导航与视口变化自动重采样或取消，减弱动效时跳过）。新请求取消旧请求；响应非 HTML、缺 `#rl-swap`、目标 `html[lang]` 变化或 `script#rl-shell` 指纹变化时整页跳转；支持悬停/触摸预取与 `Router.updateQuery` 保留 `history.state.rl`。
- **扩展底座（`window.Rhine`）**：
  - `PageLifecycle`（`src/shell/lifecycle.ts`）管理页面级功能（`registerFeature`），内置注册 `reader`（复制、TOC 联动、切页暂停 `<video>`）、`gallery`（PhotoSwipe 按点击加载）、`math`（KaTeX 按需渲染）、`mermaid`（视口懒渲染、主题重绘与放大查看器）、`search-page`（独立搜索页 `?q=` 与 facets）与 `comments`（Giscus 视口懒加载与 `postMessage` 主题同步）；在 `rl:beforeswap` 时中止 `AbortSignal` 并执行清理，在 `rl:navigate` 时挂载匹配功能，晚于首屏注册的自定义功能会立即对当前页面挂载；
  - `ResourceLoader`（`src/shell/resources.ts`）对 `loadScript` / `loadStyle` / `loadModule` 按 URL 去重并在失败时清除缓存重试（动态 ESM 重试附带缓存破坏参数），另提供 `mountScript` 用于页面容器内脚本挂载与清理；
  - `OverlayStack`（`src/shell/overlays.ts`）协调弹窗与查看器的打开态、`.rl-modal-open` 滚动锁与 `Esc` 关闭优先级，打开浮层时同步取消进行中的大寻道；
  - `Settings` 在解析后的亮/暗主题实际变化时立即提交 `data-rl-theme` 并派发一次 `rl:themechange`（联动活动页面功能的离散 `onThemeChange`），同时以共享 `850 ms` smoothstep 曲线逐帧插值 2D 私有过渡令牌与静态海报覆盖层，并与 3D `setTheme` 同步启动；支持中途平滑反转，开启减少动态效果时立即落地。
- **HUD 滚动动画、底栏自适应与悬浮预览**：`src/shell/index.ts` 通过 `ResizeObserver` 同步写入 `--rl-header-height` 与 `--rl-hud-bottom-height`（驱动主页控件与键盘提示的 `--floor` 避让）；`src/shell/hud-fit.ts` 仅在主页卡片态通过独立 RAF 离屏批量测宽（监听尺寸、路由/视图切换、字体与徽标图片加载），按严格单调的 `T0–T5` 阶梯写入 `data-rl-hud-tier` 与 `data-rl-hud-align="center|gap"`（窄竖屏 `< 600px` 以 `T3` 起步，T5 折行顺序由 `footer.infoRow` 对应的 `data-rl-info-row` 控制）；`.rl-clock` 监听 `visibilitychange`、`resize`、`ResizeObserver`、根元素 `class` 变更与 `#rl-boot` 淡出事件（`rl:bootfade`），在隐藏、标签页切后台或全屏开场遮盖期间暂停计时翻滚，开场淡出及恢复可见时无动画即时同步。`Archive` 按当前 HUD 节点记录上次渲染的 `{ column, row }`，仅在切换分类时（包含文章数相同的分类）对齐新列选中项后对 `.rl-file-ticks` 执行 300 ms 整条上翻，仅在切换文章时对 `[data-rl-field="reading"]` 即使数值相同也触发上翻。shell 订阅 `SceneEvents.hover` 驱动 `.rl-hover-label`，换卡时 220 ms 纵向翻滚、进出 140 ms 淡入淡出，切视图/弹窗/换页或跨视口阈值时即时清空。
- **布局与滚动**：DOM 替换后等待两次 RAF 完成自然布局，再恢复焦点、滚动（`behavior: "instant"`）并移除 `.rl-swapping`。history 记录并恢复当前滚动容器（桌面主页列表视图的 `.rl-fallback` 或页面文档）的位置；全站由单一文档容器配合 `#rl-scrollbar` 控制滚动（桌面与触屏统一，触屏保留原生手势滑动并支持滑块拖拽）。文章页在桌面宽屏（`≥ 1100px` 且宽高比 `≥ 21/20`）为左 44% 硬盘舞台 + 右侧紧邻起步的半透明磨砂正文流（`min(780px, 46vw)`），矮横屏（`≥ 740px`、`≤ 599px`）为左 38% 分栏，其余竖屏/窄屏在正文上方预留展示舞台；窄屏向下滚动时 `#rl-scene` 随滚动进度渐隐并由正文渐进覆盖，不触发 WebGL 重绘（精简模式、无 JS、失败回退及 `.rl-reader--page` 居中排版，无空舞台）。`src/shell/reader.ts` 按正文真实标题顺序跟踪目录高亮，在视口或分栏模式切换时以最近可见标题保持阅读位置，并管理横向一级 Tab 目录（隐藏原生横滚条、溢出侧渐隐、悬停滚轮横滚、指示条与子面板过渡、全一级标题统一先选中再点击跳转）、链接复制（含剪贴板降级）与回顶动作。
- **场景布局接口**：类型定义见 `src/shared/contract.ts`（`ReadingLayoutMode`、`SceneRect`、`SceneLayoutInput`），由 `SceneOptions.initialLayout` 与 `SceneController.setLayout(layout)` 传入纯 CSS 像素坐标。`src/shell/scene-layout.ts` 直接测量 `.rl-stage-slot` 的静止展示矩形（排除文档滚动、PJAX 位移与舞台角标高度），并在挂载、PJAX 切页、`ResizeObserver` 与方向变化时更新；Scene 根据绕竖直世界 Y 轴 `+0.06 rad` 逆时针偏转的抽出包围盒，在距离 `66` 下将磁碟投影适配进展示区（限制轴 91%，变化 `< 0.5px` 跳过），未传入展示区时回退 `archiveFraming`，暂停态 `detail` 在展示区变化时同帧重算相机并补画。
- **场景模式**：home → `archive`；post → `detail`（选中当前文章卡）；其余页 → `ambient`。路由到达后由 `setMode(mode, immediate?, selection?)` 原子下发目标模式与选中项并返回是否真正落位（`true` 为落位，`false` 为被新路由覆盖或销毁）。文章间切换（`detail → detail`）启用三段式错峰交接（`seal → handoff → decrypt`）：`seal` 阶段先由原盘原地封回磨砂、回正并伴随 `+12%`–`+18%` 呼吸后撤（约 0.46 s，期间暂不克隆也不切换实体选中）；进入 `handoff` 后以 `512×220` 轻量标签快照将旧卡移入 `outgoing` 平滑落槽、触发背景柔和寻道波纹，镜头平稳平移至最近等效槽位并在 `0.40 s` 后错峰抬升新卡入画；就位后进入 `decrypt` 以 `2.5×` 速率及剪短静止段的紧凑时间轴播放盘面 SVG 解密覆层（首页/专题页进入文章保持 `1.5×` 完整时间轴），直至进入 `clear` 相位且 `outgoing` 清空后落定暂停。唤醒首帧步进限幅 `16.7 ms`、切换期间每帧限幅 `50 ms`；在 `seal` / `handoff` / `decrypt` 任意阶段连续切篇（含 `A → B → C` 与 `A → B → A` 折返）、立即跳态、开启减少动效或切回首页/专题页均无缝接管。`liveBackground="home"` 下，完整效果的冷启动直达文章页同样会在正文可用后异步挂载场景，落位当前磁碟后即刻 `pause()` 省电；非主页在当前路由落位后暂停，页面切回可见（`visibilitychange`）时续完未完成过渡再重新暂停；暂停态下切换亮/暗主题或从首页中途跳入暂停页时，场景在冻结镜头与物理模拟的前提下执行有界重绘直至 1180 ms 主题波浪终点帧落定后停止 RAF。其余直接落地非主页显示海报；`"off"`、`.rl-lite`、无 WebGL2 或加载失败时回退海报；`prefers-reduced-motion` 下关闭波浪并直接落位。
- **悬停拾取**：`SceneEvents.hover` 在主页可浏览态上报命中的逻辑卡片（含当前选中卡），在拖拽、寻道、列表/弹窗或离开画布时上报 `null`；指针静止在阵列上方时在已准入帧上按 ≤10 Hz 节流复核。
- **设备与效果**：`Settings.compact` 在构造时判定一次（`pointer: coarse` 且 `min(screen.width, screen.height) < 600`）；`Settings.lite` 取偏好 `fullEffects`（默认读 config）为 `off`，或 `auto` 且 `compact`；`Settings.listView` 优先读用户偏好，否则等于 `compact`。切换“完整效果”时写入偏好、清除 `rl-booted` 并重载页面；精简效果下禁用画质、帧率、透射与抗锯齿四项设置。
- **交互与存储**：选择状态由 shell 持有，scene 的 `select` / `activate` 事件回流至 shell；`ACCESS FILE` / `Enter` / `activate` 发起 PJAX 导航，由到达后的路由统一驱动 `detail` 抽出。快捷键：主页 `←→` 切列、`↑↓` 切档、`Enter` 打开、`L` 切视图；全局 `/` 检索、`Esc` 关闭最顶层浮层或返回（输入框聚焦、浮层打开或带修饰键时忽略）。存储键：localStorage `rl-settings`、`rl-saved`（存储页面 `.Path`，加载 `archive.json` 时自动将旧版文件号迁移为 `.Path` 并按路径去重）、scene 自用 `rl-quality:v6:<renderer>:<pixelBucket>:<dpr4>`；sessionStorage `rl-booted`。`archive.load()` 与 `SearchService` 在网络失败后均会释放失败缓存以便重试。

### 开场与准备门禁

- `boot="session"` 时在会话首次访问主页且未启用减少动效时播放；boot 运行期间接管 `Esc` / `Enter` 与跳过按钮；仅默认品牌启用 `useLetteringArt=true`。
- `BootOptions.onPrepare(phase)` 按 `boot-timing.ts` 的 `BOOT_PREPARE_FRAMES` 依次触发 `context`（`F100` / `4.00 s`，身份名完成）、`warm`（`F206` / `8.24 s`，三点出齐后静止段）、`settle`（`F298` / `11.92 s`，扫描参考帧 `F555`）；跳过或减少动效时同步依次释放。
- 精简效果下 shell 传 `BootOptions.logoOnly = true`，跳过 scene / 模型预取与挂载；boot 播完 `BOOT_TIMING.logoFrames` 后直接调用 `onArrayEntry` 淡出（不触发 `onPrepare`）。
- shell 先启动 boot DOM，`context` 前仅做 scene 源码、模型 bytes、Visit 轻量光学资产与 archive 的网络预取，延后模块解析与 WebGL 初始化以保障 logo 阶段流畅；`context` 后挂载场景，通过 `SceneOptions.modelData`、`SceneOptions.visitData`（`VisitAssets<ArrayBuffer>`）与 `SceneOptions.preparation(phase)` 移交数据与节点等待（无开场时立即挂载）。
- `BootOptions.onArrayEntry` 是正常进入、跳过与减少动效的统一最终门禁，可返回 Promise；shell 在其中 `await waitUntilReady()` 后调用 `holdIntro(onReveal)` 停在 `F673` 开场首帧并落位 `archive`，待 boot 淡出完成且未跳过（`BootOptions.onSkip`）时挂上 `.rl-intro-seeking` 并调用 `playIntro()` 播放 `F673 → F792`（25 fps，约 4.76 s）的大寻道动画并无缝收敛至首页预览态（`detail=0`、`lift=0.4`），随后立即平滑接入呼吸微动（无需等待 2.5 s 静置间隔；真实鼠标/选卡/拖拽输入仍保持静置抑振窗口）。正式寻道（持有 `onReveal` 且存在档案记录）于 `F674–F762` 在 `#rl-scene` 内按需挂载屏幕空间 `.rl-intro-overlay`（`SELECTING FILES...`、7 点方标与右缘锚定细线，跟随主题变量且在系统减少动效下关闭孤立微闪），并在任意释放/打断路径进入 `releaseIntroHUD()` 时于回调前同步销毁。`onReveal(animate)` 至多触发一次：正常推进至 `F762` 尾声时以 `animate=true` 触发 700 ms 平滑淡入，用户首次按键/指针交互、跳过、导航、弹窗、取消或销毁时以 `animate=false` 立即恢复 HUD 且不吞掉首次输入。无开场、会话已播及文章 live background 同样等待门禁通过并提交目标首帧后添加 `.rl-poster-fade` 与 `.rl-live`（海报经 520 ms 淡出揭示 3D，文章页落位后即刻暂停）并 resume。实时文章页与主页共用 `#rl-scene::after` 的克制顶/底边缘渐隐，文章页保持 `14%–88%` 中间展示带完全透明。

### scene 准备

- `MountScene` 在模型加载与场景构建后返回 controller 并异步执行 prepare，`ready` 在 prepare 结束时 resolve，失败时 reject。
- prepare 流程：编译当前档位 → 等 `warm` 隐藏暖机 → `auto` 且无记忆时校准 → 若配置改变则编译目标档并在 `settle` 后暖机 → 锁定、写记忆 → 按最新路由重置姿态并提交首帧 → ready（单次最多两档，编译与暖机帧不计入样本）。
- `waitUntilReady()` 触发约 2000 ms 的可选工作期限，到期放弃测量或切档并锁定已暖机基线（基线编译暖机与已启动的目标暖机均会完整结束）。期限由 scene 持有，shell 不自行 race。
- 运行中换档先编译、暖机目标档，完成后再切换；分辨率比例与 capture 变化无需重编。

### 画质与帧率接口

类型定义见 `src/shared/contract.ts`（`QualityPreference`、`FrameRateCap`、`TransmissionPreference`、`AntialiasPreference`、`SceneQualityState`）。`SceneOptions` 中四项均必填，站点默认分别为 `auto`、`max`、`auto`、`auto`，本地设置优先。

- `setQuality(preference)`：手动档位固定档位与 `scale=1`（节拍调度照常）；切回 `auto` 后从当前状态重新按实时负载评估。
- `setFrameRateCap(cap)`：`max` 跟随刷新率，`60` 为上限，均按整数刷新除数调度，archive 稳定 2 s 后降至约 30 fps。
- `setTransmission(preference)`：`full`（`1`）/ `half`（`0.5`）固定 capture；`auto` 按档位与负载在 `1` / `0.75` / `0.5` 间调节，不再与档位预设二次相乘塌缩。
- `setAntialias(preference)`：`auto` 跟随档位与调速器（high / medium 起步 4×，必要时可降至 2× / off）；`4x` / `2x` / `smaa` / `off` 覆盖 high / medium 并独立于自动调速（`4x` / `2x` 受 `maxSamples` 约束，`smaa` 位于 Bokeh 之后、`OutputPass` 之前并与场景 MSAA 互斥）；`low` 保持原生 canvas 抗锯齿。
- `getQuality()` 与 `quality` 事件结构一致：`level`、`scale`、`capture`（`1 | 0.75 | 0.5`）、`fps`、`auto`。设置弹窗在 `auto` 模式下显示实际值并实时监听 `quality` 事件刷新。
- `auto` 策略（`auto-v2`）：按 `rl-quality:v6:<renderer>:<pixelBucket>:<dpr4>` 记忆（每 0.5 MP 分桶、DPR 按 0.25 分档，旧版 v5 缓存自动作废重测）。无记忆时从 `medium` 起步，在真实交互态（`seek` 主页与 `detail` 抽盘，含实时阴影与 SSAO）测量；仅具备精确 GPU timer 且 `medium p75 < 0.55 × budget` 时进入 `high` 暖机与二段实测，且仅在 `high p75 ≤ 0.85 × budget` 时提交 `high`（超标、粗粒度围栏计时或超时打断均回退并锁定 `medium`）。运行中在活动 `archive` 窗口采用双向迟滞调节——连续 2 个 1 s 窗口超预算（`p75 > budget` 或 `p95 > 1.25 × budget`）时按 `DOF → AO 32→16 → capture 1→0.75 → 阴影 2048→1024 → AO 16→0 → capture 0.75→0.5 → 阴影 1024→0 → MSAA → scale → low` 逐项降级并冷却 2 s；连续 10 个活动窗口稳定富裕（`p75 < 0.65 × budget` 且 `p95 < 0.85 × budget`、无显著 `gpuWait`）时按逆序尝试向上恢复一级并观察 3 s，观察期超标则退回并冻结升档 30 s（idle 不触发升档，手动项不被覆盖）。
- 任何运行时 resize（宿主尺寸、画质、兜底）在下一个可提交 GPU 帧中改尺寸并立即补画；暂停状态下改设置同样安排替换帧，防止 `setPixelRatio` 清空画布后留白。
- `rl-debug=perf` 暴露的 `__rlPerf()` 与 `__rlScene.capture()` 为调试接口，不纳入稳定契约。

## 6. 设计令牌（`tokens.css`）

CSS 变量（亮/暗端点存于私有 `--rl-{light,dark}-*-rgb`，过渡期间由 shell 写入私有 `--rl-motion-*-rgb` 驱动公开变量平滑插值，结束后清除瞬态属性，保留用户自定义的公开变量覆盖）：
`--rl-ink --rl-muted --rl-line --rl-paper --rl-panel --rl-field --rl-accent`（及 `-rgb` 三元组与非主页覆盖通道 `--rl-reader-{paper,ink,muted,accent}-rgb`），
`--rl-font-sans: "Noto Sans CJK SC","Noto Sans SC","Source Han Sans SC","PingFang SC","Microsoft YaHei","Noto Sans",sans-serif`（界面文字），
`--rl-font-mono: "JetBrains Mono","Cascadia Mono",Consolas,"SF Mono",Menlo,"Noto Sans Mono","DejaVu Sans Mono","Liberation Mono","Noto Sans Mono CJK SC","Noto Sans CJK SC","PingFang SC","Microsoft YaHei",monospace`（正文 `code` / `kbd` / `samp` 与代码块 `pre`），
`--rl-edge`（HUD 边距，桌面 `clamp(20px, 3.1vw, 59px)`），`--rl-u`（HUD 缩放单位 `min(100vw/1920, 100vh/1080)`），
`--rl-z-scene:0 --rl-z-poster:1 --rl-z-veil:2 --rl-z-main:10 --rl-z-hud:20 --rl-z-modal:40 --rl-z-viewer:50 --rl-z-boot:60`，
`--rl-ease: cubic-bezier(.2,.7,.2,1)`。
