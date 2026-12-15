# 0016 界面改用黑体，等宽只留给代码

## 问题

Windows 11 上，如果没有安装 JetBrains Mono 或 Noto Sans Mono，所有用 `--rl-font-mono` 的界面元素都会显示成宋体，中英文都是。例如主页 callout 的 `.rl-eyebrow`，在一片黑体里单独一行衬线字。

原因是原字体列表 `"JetBrains Mono","Noto Sans Mono CJK SC",ui-monospace,monospace` 在 Windows 上没有一个能命中：前两个不是系统字体，`ui-monospace` 只有 Safari 支持，最后落到通用族 `monospace`。中文页面下，Chrome 在 Windows 上把它映射为新宋体。

## 决策

- 原作界面全部使用 MiSans，没有等宽字体。等宽是移植时为了"终端感"加的，界面元素统一改回 `--rl-font-sans`。需要数字对齐的地方用 `font-variant-numeric: tabular-nums`；字距保持不变，对比截图后确认黑体下也不显宽。
- `--rl-font-mono` 只用于正文的 `code`、`kbd`、`samp` 和代码块 `pre`。代码块标题栏算界面，用黑体。
- 等宽列表按平台覆盖系统字体：JetBrains Mono（用户安装）→ Cascadia Mono / Consolas（Windows）→ SF Mono / Menlo（macOS）→ Noto Sans Mono / DejaVu Sans Mono / Liberation Mono / Noto Sans Mono CJK SC（Linux）。之后接中文黑体，最后才是 `monospace`，这样代码里的中文不会落到宋体。Cascadia 选 Mono 而不是 Code，因为 Code 默认开启连字。
- 浏览器按字符逐个回退，列表里只要有一个字体含拉丁字形，英文就停在它上面。所以中文黑体之前必须有一个本机一定存在的等宽字体，否则代码会变成比例字体。初版漏了 Linux 上常见的 Liberation Mono 和 Noto Sans Mono CJK SC，在只装了这两个等宽字体的机器上，代码块变成了 Noto Sans CJK SC 比例字体，截图对比时发现。
- 黑体列表显式加入苹方和微软雅黑，不依赖浏览器对 `sans-serif` 的映射。
- 不选 webfont：中文字体分片后仍要按需下载上百 KB，换页时还可能闪字。

## 验证

- 在浏览器里逐个读取元素的计算样式：首页、列表、404、文章、搜索、设置中没有界面元素再使用等宽字体，等宽只出现在正文 `code` 和代码块 `pre` 及其高亮 token 上。
- CDP `CSS.getPlatformFontsForNode`：在只装了 Liberation Mono 和 Noto Sans Mono CJK SC 的 Linux 机器上，代码里的英文用 Liberation Mono，中文用 Noto Sans Mono CJK SC。`iiii` 与 `MMMM` 宽度相等（13px 时均为 31.22px）。
- 改前/改后对比截图：1920×1080，覆盖首页、列表、文章（代码、notice、pager）、搜索、设置、404，首页和文章另有亮色主题。
- 数字对齐：时钟、收藏计数、档案编号、列序号/总数、列表编号、日期、分页、搜索结果计数、设置值加 `tabular-nums`。工具栏 `kbd` 显式 `font-family: inherit`，否则会用浏览器默认的等宽字体。
- `npm run test:gpu` 78/78。
- Windows 上的效果尚未在真机确认。
