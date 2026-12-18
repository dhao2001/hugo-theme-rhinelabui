# hugo-theme-rhinelabui

将 [RhineLabUI](https://github.com/LBEILC/RhineLabUI) 的三维档案阵列终端改造为 Hugo 技术博客主题。

- **三维档案主页**：基于 Three.js 实时渲染档案阵列，支持方向键、拖动与滚轮浏览，选中后抽出档案进入文章。
- **常驻外壳与 PJAX**：文章、列表与独立页面通过 PJAX 切换，canvas 与 HUD 常驻不重载。
- **技术阅读体验**：提供目录（可选多级编号）、Chroma 代码高亮与复制按钮、标签及上下篇导航，支持全站检索（`/`）、本地收藏、亮暗配色与渲染设置。
- **开场序列与优雅降级**：每会话首次访问主页播放约 15 s 开场（可随时跳过）；无 JS 或无 WebGL2 时退化为服务端渲染列表与静态海报。
- **轻量资源**：默认使用系统字体，不含音频与 Service Worker。

## 要求

Hugo ≥ 0.172（标准版即可）。主题已内置打包后的 JS，使用主题无需安装 Node。

## 安装

```sh
git submodule add <repo-url> themes/hugo-theme-rhinelabui
```

Hugo 不会从主题自动合并 `outputs` 和 `markup`，站点 `hugo.toml` 需显式声明以下配置（完整示例见 `exampleSite/hugo.toml`）；主题默认开启 Hugo 原生客户端搜索（`[search]`），如需关闭可在站点配置中设置 `enable = false`：

```toml
theme = "hugo-theme-rhinelabui"

[outputs]
  home = ["HTML", "RSS", "ArchiveIndex"]       # 生成 /archive.json

[markup.highlight]
  noClasses = false                            # highlight 短代码复用主题的 Chroma 样式

[markup.goldmark.parser]
  wrapStandAloneImageWithinParagraph = false   # 独立图片输出为 <figure>

# 如需数学公式（KaTeX），另启 Goldmark passthrough：
[markup.goldmark.extensions.passthrough]
  enable = true
  [markup.goldmark.extensions.passthrough.delimiters]
    block = [["\\[", "\\]"], ["$$", "$$"]]
    inline = [["\\(", "\\)"]]

[params]
  mainSections = ["posts", "notes"]            # 映射为阵列中的列
```

## 配置 `params.rhine`

| 键 | 默认值 | 说明 |
|---|---|---|
| `theme` | `"dark"` | `dark` / `light` / `auto`（跟随系统） |
| `columns` | `"sections"` | 阵列分列依据：`sections`（取 `mainSections`）或 `categories` |
| `liveBackground` | `"home"` | `home`（主页实时、其余页冻结或海报）/ `all`（处处实时）/ `off`（静态海报） |
| `boot` | `"session"` | 开场策略：`session`（每会话一次）/ `always` / `off` |
| `quality` | `"auto"` | `auto`（开场隐藏校准定档后锁定，持续严重过载时微调分辨率）/ `high` / `medium` / `low` |
| `fps` | `"max"` | 帧率上限：`max`（跟随屏幕刷新率）或 `60`，按整数刷新周期均匀绘制 |
| `transmission` | `"auto"` | 玻璃透射采集分辨率：`auto`（优先完整、超预算减半）/ `full` / `half` |
| `antialias` | `"auto"` | 场景 MSAA：`auto`（high / medium 默认 4×）/ `4x` / `2x` / `off`；`low` 档使用原生 canvas 抗锯齿 |
| `fullEffects` | `"auto"` | `auto`（手机启用精简效果：logo 开场、静态海报、默认列表视图；其余设备完整效果）/ `on` / `off` |
| `fontCSS` | `""` | 可选外部字体样式表 URL；默认使用系统无衬线黑体与等宽字体 |
| `operator` | `"JOYCE MOORE"` | 页脚身份文案 |
| `filePrefix` | `"X-"` | 档案编号前缀 |
| `brand.*` | RHINE LAB 原文案 | `name` / `tagline` / `system` / `systemMark` / `poweredBy`；自定义后开场切换为文字渲染 |
| `toc.enable` | `true` | 文章页显示目录 |
| `toc.numbered` | `false` | 目录项启用多级编号（如 `1.2.3.`） |
| `toc.numberHeadings` | `false` | 正文标题同步显示多级编号（目录关闭时同样生效） |
| `footer.show*` | 全部 `true` | 分别控制底部 HUD 与站点页脚的 `showSocial`、`showSession`、`showOperator`、`showClock`、`showReinitialize`、`showPoweredBy` |
| `footer.since` / `copyright` | `0` / `""` | 站点版权年份与文字（`copyright` 留空时回退 `site.Copyright`；主页卡片态显示于底部 HUD，其余可滚动页面归位至正文末尾站脚） |
| `footer.customText` / `links` | `""` / `[]` | 站点页脚自定义文案（支持行内 Markdown，混排原生 HTML 需开启 `markup.goldmark.renderer.unsafe = true`）与链接数组（`[{ name, url, icon }]`，`icon` 可选，适合放带徽标的站点外链或合规声明） |
| `footer.hudText` | `""` | 底部 OS 状态行中段的可选极短状态文案（支持行内 Markdown，留空不生成元素；字数过长时的窄屏视觉平衡需自行把控） |
| `footer.infoRow` | `"below"` | 窄屏主页 3D 卡片态底栏折为两行时，站点信息行相对 OS 状态行的位置：`below`（默认，位于 OS 状态行下方）或 `above`（位于上方） |
| `article.cover` | `true` | 文章详情页顶部是否显示封面图（单篇 `cover: false` 可关闭） |
| `article.readingTime` / `wordCount` / `headingAnchor` | 全部 `true` | 文章页阅读时间、字数与标题锚点开关（单篇 front matter 可覆盖） |
| `article.footerText` | `""` | 文章底部页脚自定义说明文字 |
| `article.license.enabled` / `default` | `false` / `""` | 文章底部许可声明总开关与默认文案（支持行内 Markdown 与超链接） |
| `icons.favicon` / `appleTouch` | `""` | 站点图标路径（支持 `assets/`、`static/` 与外部 URL） |
| `images.responsive` / `widths` / `autoOrient` | `true` / `[480,800,1200,1600]` / `false` | 正文与封面响应式缩放尺寸及 EXIF 方向修正 |
| `gallery.lightbox` | `true` | 点击正文独立图片按需加载 PhotoSwipe 灯箱 |
| `math.enabled` / `renderTOC` | `false` / `true` | KaTeX 数学公式全站开关及是否同时渲染目录中的公式 |
| `mermaid.*` | `enabled = true` | Mermaid 流程图视口懒渲染、`lightTheme` / `darkTheme`、`securityLevel` 与透明背景 |
| `code.*` | `copy = true`、`collapse = false` | 代码块复制、语言名显示、自动换行与长代码自动折叠（默认阈值 `collapseAfter = 30` 行） |
| `related.enabled` / `limit` | `true` / `4` | 文章末尾相关推荐（基于 Hugo 原生 Related） |
| `rss.*` | `fullContent = false` | 自定义 RSS：`fullContent`、`includeCover`、`mainSectionsOnly`（篇数沿用 `services.rss.limit`） |
| `dateFormat.published` / `updated` | `"2006-01-02"` | 发布与更新日期格式，支持 Hugo 本地化预设（如 `:date_medium`） |
| `comments.enabled` / `provider` / `lazy` | `false` / `"giscus"` / `true` | 评论系统总开关（默认彻底禁用）、提供商与视口懒加载；Giscus 参数位于 `comments.giscus.*` |

画质、帧率、玻璃透射、抗锯齿与完整效果均可在设置弹窗中调整并本地保存，优先级高于站点配置。`auto` 画质在首次访问开场期间完成后台测量并按显卡缓存；主页静置 2 秒后帧率自动降至约 30 fps。更多渲染与加载细节见 `docs/DESIGN.md`。

目录收录的标题层级由站点 `markup.tableOfContents` 控制（Hugo 默认 `startLevel = 2`、`endLevel = 3`）：

```toml
[markup.tableOfContents]
  startLevel = 2
  endLevel = 4
  ordered = false
```

编号按目录收录层级生成，跳级时缺失层级补 0（例如 h2 下的 h4 编为 `1.0.1.`）。

## 文章 front matter 与写作

主题内置 `archetypes/` 脚手架（`default`、`posts`、`notes`、`projects`、`categories`），可直接通过 `hugo new content posts/my-post.md` 创建文章。常用字段：

```yaml
title: "Go 并发模式"
date: 2026-03-01
subtitle: "CONCURRENCY PATTERNS"   # 卡片与标题下的英文副标题
summary: "一两句摘要，显示在主页档案说明里。"
categories: [系统编程]
tags: [go, concurrency]
clearance: "LEVEL 2"                # 权限标签，默认 LEVEL 1
fileNumber: "X-099"                 # 可选，覆盖展示用档案编号
image: "cover.webp"                 # 可选，文章顶部封面与 OG / RSS 配图
imageAlt: "系统架构图"              # 可选，封面替代文本
imageCaption: "图 1：渲染管线"      # 可选，封面图注
cover: true                         # 覆盖 article.cover
canonicalUrl: ""                    # 可选，覆盖默认 canonical 链接
robots: ""                          # 可选，如 "noindex, nofollow"
toc: true                           # 覆盖 toc.enable
tocNumbered: true                   # 覆盖 toc.numbered
numberHeadings: true                # 覆盖 toc.numberHeadings
readingTime: true                   # 覆盖 article.readingTime
wordCount: true                     # 覆盖 article.wordCount
headingAnchor: true                 # 覆盖 article.headingAnchor
math: true                          # 覆盖 math.enabled
related: true                       # 覆盖 related.enabled
comments: false                     # 覆盖 comments.enabled（独立页设为 true 也可开启）
license: "本作品采用 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) 许可协议。"  # 单篇覆盖许可（支持 Markdown 链接）；true 复用默认，false 单篇关闭
```

文件号（`X-001`、`X-002`……）为纯展示编号，本地收藏按 Hugo 页面路径（`.Path`）记录，不受编号变动影响。

正文内置以下 Markdown 扩展与短代码：

- **GitHub Alerts**：支持 `> [!NOTE]`、`[!TIP]`、`[!IMPORTANT]`、`[!WARNING]`、`[!CAUTION]` 五种提示块，同时保留 `{{< notice type="warn" title="…" >}}` 短代码。
- **引文与视频**：`{{< quote author="…" source="…" url="…" >}}…{{< /quote >}}`、`{{< video src="demo.mp4" poster="poster.jpg" >}}`、`{{< youtube id="…" >}}`（遵守 Hugo YouTube 隐私配置）、`{{< bilibili bvid="BV…" page="1" >}}`。
- **代码块属性**：围栏支持 `{title="main.go" collapse=true wrap=true copy=false}`，长代码折叠使用原生 `<details>` 保证无 JS 可展开。
- **数学公式与流程图**：启用 `math` 后支持 `$$…$$`、`\[…\]`、`\(...\)`；`mermaid` 代码块在接近视口时懒渲染并随深浅主题重绘，点击可放大查看。

## 专题页、菜单与多语言

- **年度归档页**：创建 `layout: "archives"` 页面即可按年份展示时间轴档案列表。
- **独立搜索页**：创建 `layout: "search"` 页面即可使用全宽检索界面（支持 `?q=` URL 参数与标签/分类筛选），404 页面同时提供快捷检索入口。
- **友链**：在任意页面 Front Matter 写入 `links` 数组（`title`、`website`、`description`、`image`）即可渲染友链卡片。
- **图标与社交菜单**：内置线性 SVG 图标位于 `assets/rhine/icons/`（站点可放同名文件覆盖或新增）；`menus.main` 支持 `params.icon` 与 `params.newTab`，`menus.social` 显示在站点页脚与宽屏主页卡片态底栏。
- **多语言**：配置多语言站点后，顶栏自动显示语言切换器，文章元信息展示译文链接，并按语言设置 `dir` 属性。

## 主题扩展

站点无需修改主题源码即可通过以下位置扩展样式、脚本与资源：

- **模板插槽**：在站点目录创建同名文件覆盖 `layouts/_partials/rhine/extend/{head,footer,site-footer,article-before,article-after}.html`（`site-footer.html` 为可滚动页面末尾的可见站脚扩展区，`footer.html` 位于 `</body>` 前）。
- **自定义样式与脚本**：放置 `assets/rhine/css/custom.css`（自动并入主样式表压缩并加指纹）与 `assets/rhine/js/custom.js`（作为 ES Module 加载）。
- **外部库自托管**：PhotoSwipe、KaTeX、Mermaid 与 Giscus 的脚本/样式地址集中声明在 `data/rhine/external.toml`，站点可覆盖同名数据文件指向自托管资源。
- **前端扩展 API**：`custom.js` 可通过 `window.Rhine` 注册随 PJAX 切页自动挂载与清理的功能（`registerFeature`）、按需加载脚本/样式/模块（`loadScript` / `loadStyle` / `loadModule`）、接入浮层栈（`pushOverlay`）以及订阅 `rl:themechange` / `rl:navigate` / `rl:beforeswap` 事件。

## 键盘

| 按键 | 作用 |
|---|---|
| `←` `→` | 切换列（主页） |
| `↑` `↓` | 切换档案（主页） |
| `Enter` | 打开选中档案 |
| `L` | 切换卡片 / 列表视图（主页） |
| `/` | 检索 |
| `Esc` | 关闭弹窗 / 跳过开场 / 返回 |

## 开发

```sh
npm ci
npm run doctor           # 检查工具链、渲染器与各测试套件可用性
npm run watch            # 监听 src/ 并打包到 assets/rhine/js/
npm run site             # 示例站 http://127.0.0.1:1313/
npm run build            # 发布前：重新打包并提交 assets/rhine/js/
npm run build:check      # 核对已提交的 assets/rhine/js/ 与当前源码一致
npm run typecheck
npm test                 # 优先硬件 GPU，不可用时自动回退软件渲染
npm run test:unit        # 纯逻辑与运行层单元测试
npm run test:gpu         # 严格硬件 GPU 验收
npm run test:cpu         # 显式软件渲染测试（SwiftShader）
npm run posters:preview  # 预览生成海报到 .rhine/artifacts/（需要 ffmpeg）
npm run posters          # 正式重新生成 static/rhine/poster-*.webp（2560×1440）
```

仓库结构与协作规范见 `AGENTS.md`、`docs/DESIGN.md`、`docs/CONTRACT.md`；完整测试、本机配置与 CI 用法见 `docs/TESTING.md`。

### 渲染模式与本机配置

`npm test` 优先使用硬件 GPU，不可用时自动回退 SwiftShader 并在摘要中标明跳过的纯硬件用例；严格硬件验收用 `npm run test:gpu`，软件路径排查用 `npm run test:cpu`。

通用默认参数位于 `scripts/runtime/defaults.mjs`。若本机需要额外的 Chromium 启动参数（例如无显示器 Linux 需通过 ANGLE EGL 访问 GPU），参考 `rhine.local.example.json` 创建被 Git 忽略的 `rhine.local.json`：

```json
{
  "renderers": {
    "hardware": {
      "extraArgs": ["--use-angle=gl-egl"]
    }
  }
}
```

配置后运行 `npm run doctor` 确认渲染能力，加 `--no-local` 可检查仓库默认配置。

### 渲染性能浮层

URL 附加 `?rl-debug=perf` 开启（本次会话保持），`?rl-debug=off` 关闭。浮层实时展示当前画质、capture 比例、MSAA 采样数、渲染分辨率、帧率与帧间隔分布、近 120 帧的分段 GPU/CPU 耗时与 draw call、自动画质决策状态以及加载时间线。点击 Download JSON（或在控制台调用 `__rlPerf()`）可导出最近 1200 帧明细；`await __rlScene.capture({ dark: true, hover: false, time: 60 })` 可冻结到确定时刻供视觉对比脚本使用。

### 视觉对比与性能测量

以下工具按次输出到 `.rhine/artifacts/`（默认报告已脱敏，需要原始数据时加 `--save-raw`）：

- `npm run compare:aa`：抗锯齿 off / 2× / 4× 同相位对比与放大裁剪；
- `npm run compare:glass`：玻璃透射 full / half 对比；
- `npm run capture:boot`：开场关键帧、contact sheet 与录屏；
- `npm run capture:toc`：目录多级编号多视口截图；
- `npm run measure:boot`：开场长任务、rAF 与准备步骤时间线（要求硬件渲染与 GPU timer）。

## 许可与声明

MIT，见 `LICENSE` 与 `NOTICE.md`。原始界面、模型与开场动效来自 LBEILC / RhineLabUI。本主题是非官方同人改编，《明日方舟》及莱茵生命相关名称、标志与设定归各自权利人所有，不在 MIT 授权范围内。
