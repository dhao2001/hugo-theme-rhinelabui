<div align="center">

<img src="images/banner.webp" alt="RhineLabUI Hugo 主题 / RhineLabUI for Hugo" width="100%">

<h1>RhineLabUI Hugo 主题 / RhineLabUI for Hugo</h1>

<p>
  以<a href="https://www.bilibili.com/video/BV1rr4y1b7sz/">《明日方舟》特别映像《莱茵生命：访问》</a>为设计范本的 Hugo 博客主题<br>
  A Hugo blog theme inspired by the <i>Arknights</i> short film <a href="https://www.bilibili.com/video/BV1rr4y1b7sz/"><i>Rhine Lab: Access</i></a>
</p>

<p>
  <a href="https://dhao2001.github.io/hugo-theme-rhinelabui/"><img src="https://img.shields.io/badge/LIVE_DEMO-ONLINE-d4a74a?style=flat-square&labelColor=17181b" alt="Live Demo"></a>
  <a href="https://gohugo.io/installation/"><img src="https://img.shields.io/badge/HUGO-%E2%89%A5_0.172.0-eceef2?style=flat-square&labelColor=17181b" alt="Hugo >= 0.172.0"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/LICENSE-MIT-8b929e?style=flat-square&labelColor=17181b" alt="MIT License"></a>
</p>

<p>
  <a href="https://dhao2001.github.io/hugo-theme-rhinelabui/"><b>在线预览 / Live Demo</b></a>
  &nbsp;·&nbsp;
  <a href="#快速安装--quick-start">快速安装 / Quick Start</a>
  &nbsp;·&nbsp;
  <a href="#双文章页版式--dual-post-layouts">文章版式 / Post Layouts</a>
  &nbsp;·&nbsp;
  <a href="#功能与优化--features--optimizations">功能与优化 / Features</a>
  &nbsp;·&nbsp;
  <a href="docs/DESIGN.md">设计说明 / Design Notes</a>
</p>

</div>

本项目基于 LBEILC 对映像内三维档案终端的 Web 重现 [RhineLabUI](https://github.com/LBEILC/RhineLabUI)，并融合了博客文章与档案卡片的设计理念。通过将一篇篇博客化为阵列里的卡片，您可以亲手感受莱茵的科技律动。特此，向明日方舟制作组与 [RhineLabUI by LBEILC](https://github.com/LBEILC/RhineLabUI) 先导项目致以衷心感谢。

This theme builds on [RhineLabUI](https://github.com/LBEILC/RhineLabUI), LBEILC’s web recreation of the 3D archive terminal in the film. Each blog post becomes a card in the array, letting you feel the pulse of Rhine Lab’s technology as you browse. Heartfelt thanks to the *Arknights* team and to [LBEILC](https://github.com/LBEILC/RhineLabUI), whose work on RhineLabUI laid the foundation for this project.



## 快速安装 / Quick Start

准备好 Git 和 [Hugo](https://gohugo.io/installation/) **0.172.0 或更高版本**。

Install Git and [Hugo](https://gohugo.io/installation/) **0.172.0 or later**.

> [!NOTE]
> 主题仓库已打包好 JavaScript，使用时无需安装 Node.js。
>
> The theme ships with prebuilt JavaScript, so you don’t need Node.js.

> [!NOTE]
> 主题的站内搜索用到了 [Hugo v0.172.0 引入的客户端搜索功能](https://github.com/gohugoio/hugo/releases/tag/v0.172.0)。从 [v0.170.0](https://github.com/gohugoio/hugo/releases/tag/v0.170.0) 起，Hugo 已将扩展版的功能并入标准版，安装时无需另选扩展版。
>
> The theme uses the client-side search feature introduced in [Hugo v0.172.0](https://github.com/gohugoio/hugo/releases/tag/v0.172.0). Since [v0.170.0](https://github.com/gohugoio/hugo/releases/tag/v0.170.0), the standard Hugo build has included all the features of the extended edition, so you don’t need to install it separately.

### 1. 创建站点并安装主题 / Create a site and install the theme

```sh
hugo new site my-blog
cd my-blog
git init
git submodule add https://github.com/dhao2001/hugo-theme-rhinelabui.git themes/hugo-theme-rhinelabui
```

### 2. 配置站点 / Configure the site

用以下内容替换新站点的 `hugo.toml`。

Replace the new site’s `hugo.toml` with the following.

```toml
baseURL = "http://localhost:1313/"
locale = "zh-CN"
defaultContentLanguage = "zh"
title = "我的技术档案"
theme = "hugo-theme-rhinelabui"
hasCJKLanguage = true

[outputs]
  home = ["HTML", "RSS", "ArchiveIndex"]

[markup.highlight]
  noClasses = false

[markup.goldmark.parser]
  wrapStandAloneImageWithinParagraph = false

[params]
  # 首页档案阵列按栏目分列展示，可在此指定首页展示的栏目列表。
  # 例如，填入 ["posts", "notes"] 可在首页分列展示这两个栏目。
  # List the sections to display in the archive on the homepage, one per column.
  # For example, ["posts", "notes"] displays the two sections side by side.
  mainSections = ["posts"]
```

> [!NOTE]
> 首页的三维档案架需从索引文件 `archive.json` 读取文章标题、链接等信息。为已有站点安装本主题时，请确保为 `outputs.home` 加上 `"ArchiveIndex"`，以便 Hugo 自动生成该索引。
>
> The 3D archive on the homepage reads post titles, links, and other details from `archive.json`. If you’re installing the theme on an existing site, add `"ArchiveIndex"` to `outputs.home` so Hugo generates the index automatically.

### 3. 创作第一篇文章 / Write your first post

```sh
hugo new content posts/hello.md
```

打开 `content/posts/hello.md`，把文件头里的 `draft` 改为 `false`，在第二个 `---` 下方写下正文。

Open `content/posts/hello.md`, set `draft` to `false` in the front matter, and write your post below the closing `---` delimiter.

### 4. 预览站点 / Preview the site

```sh
hugo server
```

打开 <http://localhost:1313/>，即可看到整个博客站点与刚刚创作的第一篇文章。

Visit <http://localhost:1313/> to preview your blog and read your first post.



## 功能与优化 / Features & Optimizations

- **三维档案架**：按栏目或分类分列，用方向键、滚轮或拖动翻找文章。
- **双文章页版式**：内置三维磁盘抽出（`cassette`）与档案卷宗（`dossier`）两种阅读界面，可按全站或单篇文章灵活切换。
- **搜索与收藏**：按 `/` 搜索全站，常读的文章可以收藏在本机浏览器里。
- **技术文章**：支持多级目录、代码高亮、一键复制和 Mermaid 图表，也可以启用 KaTeX 公式和 Giscus 评论。
- **针对不同设备的 3D 优化**：桌面和平板默认显示 3D 档案阵列，主题将根据设备的渲染性能自动选择画质。同时，在文章阅读界面暂停背景渲染，减少阅读状态能耗。手机端默认加载静态效果，亦可按需在设置中开启完整视觉体验。
- **阅读与视觉偏好**：可切换明暗配色，手动调整画质、帧率上限和抗锯齿设置。浏览器会记住这些选择。
- **静态站点支持**：Hugo 为每篇文章生成完整的 HTML 页面。即使浏览器禁用了 JavaScript 或不支持 WebGL 2，读者仍可从首页列表进入文章，或通过链接直接阅读。

- **3D archive** — Posts are arranged in columns by section or category. Browse with the arrow keys or scroll wheel, or drag to move through the archive.
- **Dual post layouts** — Choose between `cassette` (extracted 3D archive cassette) and `dossier` (telemetry consoles & frosted disk rack) globally or per post.
- **Search and bookmarks** — Press `/` to search the entire site. You can bookmark posts you read often. Bookmarks are stored locally in your browser.
- **Technical writing** — Posts support nested tables of contents, syntax highlighting, one-click code copying, and Mermaid diagrams. You can also enable KaTeX for math and Giscus for comments.
- **3D performance across devices** — On desktops and tablets, the theme displays the 3D archive by default and automatically adjusts graphics quality to suit the device’s rendering capabilities. It pauses background rendering to save power while reading. Phones use static visuals by default. The full 3D experience could be enabled in settings.
- **Reading and display preferences** — Switch between light and dark modes and fine-tune graphics quality, the frame rate limit, and anti-aliasing. Your browser remembers your choices.
- **Static pages** — Hugo generates a complete HTML page for each post. Even with JavaScript disabled or without WebGL 2, readers can open posts from the homepage list or follow a direct link.

### 双文章页版式 / Dual Post Layouts

| `cassette`（默认 / Default） | `dossier`（档案卷宗 / Archive Dossier） |
| :---: | :---: |
| <picture><source media="(prefers-color-scheme: dark)" srcset="images/layout-cassette-dark.webp"><img src="images/layout-cassette-light.webp" alt="Cassette post layout" width="100%"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="images/layout-dossier-dark.webp"><img src="images/layout-dossier-light.webp" alt="Dossier post layout" width="100%"></picture> |
| 正文旁展示单张三维抽出磁碟，与首页阵列运镜衔接<br><sub>Displays an extracted 3D archive cassette beside the article</sub> | 左侧展示实时终端与磨砂磁盘阵列（窄屏下收为页首横幅）<br><sub>Pairs the article with live telemetry consoles and a frosted-glass disk rack</sub> |

可在站点 `hugo.toml` 中设置全站默认版式：

Set the site-wide default layout in `hugo.toml`:

```toml
[params.rhine.article]
  layout = "dossier" # "cassette" (default) | "dossier"
```

单篇文章可在 Front Matter 中用 `rhineLayout: cassette` 或 `rhineLayout: dossier` 单独覆盖；`dossier` 版式下还可用 `rhineBadge: LAB` 将黑色标牌上的档案编号替换为自定义短标签。

Override the layout on individual posts with `rhineLayout: cassette` or `rhineLayout: dossier` in front matter. In `dossier` layout, set `rhineBadge: LAB` to replace the file number on the badge with a custom short label.



## 已知问题 / Known Issues

- **硬件性能瓶颈**：尽管本项目已尝试优化页内 3D 性能，但掉帧等现象仍较为明显。配备更高性能显卡或能缓解这一现象。欢迎共同改进渲染性能与视觉效果。
- **Firefox兼容问题**：本项目在 Firefox 浏览器上存在较多兼容性问题，优先建议在 Chromium 内核浏览器上使用。

- **Hardware performance bottlenecks** — Although we’ve worked to optimize the in-page 3D performance, frame drops can still be noticeable. A more capable GPU may help. Contributions to improve rendering performance and visual quality are welcome.
- **Firefox compatibility** — There are currently several compatibility issues in Firefox. Chromium-based browsers are recommended for the best experience.



## 参考 / Resources

- [在线示例站 / Live example site](https://dhao2001.github.io/hugo-theme-rhinelabui/)
- [主题默认配置 / Theme defaults](hugo.toml)
- [示例站配置 / Example site configuration](exampleSite/hugo.toml)
- [示例文章 / Sample posts](exampleSite/content/posts/)
- [设计说明 / Design notes](docs/DESIGN.md)
- [开发与测试 / Development and testing](docs/TESTING.md)



## 许可 / License

本仓库代码采用 [MIT 许可证](LICENSE)。您可以自由使用、复制、修改、合并、发布、分发、再许可或出售代码副本，无须另行征得本人同意。请在所有副本或包含本软件实质性部分的作品中保留原有的版权声明和许可声明。

The code in this repository is licensed under the [MIT License](LICENSE). You may freely use, copy, modify, merge, publish, distribute, sublicense, or sell copies of the code without seeking further permission. Please retain the original copyright and permission notices in all copies and in any work that includes a substantial portion of the software.

本软件按现状提供，不附带任何明示或默示的担保。对于因本软件或其使用、分发等行为引起的索赔或损失，作者和版权持有人不承担责任。

The software is provided “as is,” without warranty of any kind, express or implied. The authors and copyright holders are not liable for any claims or damages arising from the software, its use or distribution, or other dealings in the software.

本主题为非官方同人作品。《明日方舟》与莱茵生命相关名称、标识、设定及原始视觉设计归各自权利人所有，不在 MIT 许可范围内。详见[版权声明](NOTICE.md)。

This is an unofficial fan project. The *Arknights* and Rhine Lab names, logos, settings, and original visual design belong to their respective rights holders and are not covered by the MIT License. See [Notices](NOTICE.md) for details.

如果您改进了这个主题，也欢迎通过 Pull Request 把改动分享给大家。

If you’ve made improvements to the theme, you’re welcome to share them with the community by submitting a pull request.

## 致谢 / Acknowledgments

档案卡片模型、场景资源和开场代码来自 [LBEILC 的 RhineLabUI](https://github.com/LBEILC/RhineLabUI)。感谢 [PacificSauryMan 在 PR #15 中贡献的渲染优化](https://github.com/LBEILC/RhineLabUI/pull/15)。三维场景由 [three.js](https://threejs.org/) 渲染。

The archive card model, scene assets, and opening animation code come from [RhineLabUI by LBEILC](https://github.com/LBEILC/RhineLabUI). Thanks to [PacificSauryMan for the rendering improvements in PR #15](https://github.com/LBEILC/RhineLabUI/pull/15). [three.js](https://threejs.org/) renders the 3D scene.
