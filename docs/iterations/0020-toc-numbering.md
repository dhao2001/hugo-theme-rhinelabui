# 0020 文章目录编号

## 问题

文章目录只有标题没有编号，长文定位不便。目录能否显示、包含哪些层级也只能靠 front matter `toc` 和站点 `markup`，没有站点级开关。

## 做法

- 参考 hugo-theme-stack：`markup.tableOfContents` 设 `ordered = true`，再用 CSS 计数器在 `<ol>` 上生成 `1.2.3.`；正文标题不编号。标题跳级时 Hugo 会生成无链接的占位 `<li>`，编号为 `1.0.1.`。
- 本主题新增 `params.rhine.toc.{enable,numbered,numberHeadings}`，默认 `true / false / false`；front matter `toc` / `tocNumbered` / `numberHeadings` 逐篇覆盖，显式 `false` 能盖过站点 `true`。
- 层级仍由站点 `markup.tableOfContents` 决定（用户选定），主题不再加一套层级参数。`ordered` 开关都可以。
- 编号在 `page.html` 里按 Hugo 生成的目录结构计算，规则与参考站的 CSS 计数器相同：每层列表从 0 开始，只有带链接的项计数。标题跳级时空出的一级保留 0（h2 下直接 h4 为 `1.0.1.`）。曾试过跳过占位层级、编为连续的 `1.1.`，用户否决：那会掩盖写作者的层级错误、产生意外编号，标题层级由写作者负责。startLevel 以上的 h1 会把顶层拆成几个并列列表，顶层计数跨列表连续。目录和正文共用同一张编号表，保证逐项一致。
- `page.html` 只替换本页输出的目录与正文 HTML：目录链接内前置 `span.rl-toc-number`，正文标题前置 `span.rl-heading-number[aria-hidden]`。编号不进入 id、锚点、`aria-label`、`.Plain`、检索和 RSS；`user-select: none`，复制标题不带编号。无 JS，PJAX 下照常工作。
- 占位 `<li>` 保留 Hugo 的原有缩进，层级与编号一致。
- 顺带修正：没有标题落在层级范围内时不再输出空目录。
- 默认全关时不执行编号计算，输出与之前一致。

## 验证

- 新增 `tests/toc.test.mjs`（6 项）：默认输出不变；`ul` / `ol` 下跳级保留 0、目录与正文一致、超出 `endLevel` 的标题不编号；front matter 双向覆盖、目录关闭时标题仍编号；空目录与全部超出范围时不渲染；检索与 RSS 不含编号；PJAX 进入后编号与滚动高亮正常。
- `npm run test:gpu` 154/154。
- 截图：1920×1080 侧栏目录、1440×900 与 390×844 折叠目录，暗 / 亮，编号开 / 关。
