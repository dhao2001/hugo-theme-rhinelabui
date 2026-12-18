---
title: "在 RhineLabUI 中写一篇技术文章"
date: 2026-11-02T10:00:00+08:00
subtitle: "WRITE AND PREVIEW"
summary: "从文章头部到代码、提示框和流程图，这篇文章把写法与实际效果放在一起，方便边看边试。"
tags: ["Hugo", "主题使用", "Markdown"]
categories: ["主题指南"]
clearance: "OPEN"
toc: true
---

技术文章往往有两种阅读方式：第一次从头读，理解问题和解法；过几天再回来，找一段命令或某个配置项。正文负责把事情讲清楚，目录、代码标题和提示框则帮助读者找到需要的地方。本文用一个简短的文章模板，逐步展示 RhineLabUI 中这些元素的写法。

## 先写标题和摘要

在站点的 `content/posts/` 下新建 Markdown 文件，文件开头用两行 `---` 围住文章信息。例如：

```yaml {title="content/posts/hello.md"}
---
title: "第一次整理技术笔记"
date: 2025-05-02T10:00:00+08:00
subtitle: "FIELD NOTES"
summary: "记录一次排查过程，以及最后采用的解决办法。"
tags: ["笔记", "Hugo"]
categories: ["主题指南"]
toc: true
draft: false
---
```

`title` 是文章标题，`summary` 概括文章内容，`subtitle` 则用于标题旁的副标题。主题还支持用 `clearance` 显示档案标记，本站示例填写的是 `OPEN`。这些字段都写在文件头部；下面空一行，就可以开始写正文。

文章标题已经由模板显示，正文可以从二级标题 `##` 写起，再用三级标题 `###` 展开。本站目录收录二级和三级标题，阅读长文时可以直接跳到相应小节。目录深度由站点配置中的 `markup.tableOfContents` 决定。

## 给代码加一个便于辨认的标题

围栏代码块的开头填写语言名称，主题会按语言高亮。下面这段示例还加了标题，读者复制时就知道代码属于哪个文件。

````markdown
```ts {title="state.ts"}
type State = "idle" | "loading" | "ready";
const initial: State = "idle";
```
````

实际效果如下：

```ts {title="state.ts"}
type State = "idle" | "loading" | "ready";
const initial: State = "idle";
```

如果一段输出很长，可以让它默认折叠；只是展示日志时，也可以隐藏复制按钮。下面的属性分别控制折叠、复制和长行换行。

````markdown
```text {title="构建摘要" collapse=true copy=false wrap=true}
Pages: 42
Static files: 12
Build completed.
```
````

```text {title="构建摘要" collapse=true copy=false wrap=true}
Pages: 42
Static files: 12
Build completed.
```

这里的数字只是排版示例。写真实排查记录时，可以像[查询计划笔记]({{< relref "/notes/explain-buffers" >}})那样，在输出后解释哪些字段值得看，再接着分析原因。

## 在操作旁边放提示

简短的操作提示可以用 GitHub 风格的 Markdown 警示块。先写 `> [!NOTE]`，后面的内容仍按引用块缩进。

```markdown
> [!NOTE]
> 保存文章后，在本地预览中检查标题、目录和代码块。
```

> [!NOTE]
> 保存文章后，在本地预览中检查标题、目录和代码块。

主题识别 `NOTE`、`TIP`、`IMPORTANT`、`WARNING` 和 `CAUTION`。需要自定标题时，可以使用 `notice` 短代码，其 `type` 支持 `info`、`warn` 和 `danger`。

```text
{{</* notice type="info" title="试着修改这段文字" */>}}
提示框内部也能使用 **粗体**、行内代码和链接。
{{</* /notice */>}}
```

{{< notice type="info" title="试着修改这段文字" >}}
提示框内部也能使用 **粗体**、行内代码和链接。
{{< /notice >}}

提示框适合放当前操作需要注意的事。解释原因、比较方案时，把话接在正文里，读起来会更连贯。

## 用流程图交代先后关系

将代码块语言设为 `mermaid`，就可以描述流程。下面沿用[加载状态文章]({{< relref "/posts/typescript-state-machines" >}})中的例子，把请求开始、成功和失败画成一张图。

````markdown
```mermaid
flowchart LR
  Idle[等待检索] --> Loading[请求中]
  Loading --> Ready[显示结果]
  Loading --> Failed[显示错误]
  Failed --> Loading
```
````

```mermaid
flowchart LR
  Idle[等待检索] --> Loading[请求中]
  Loading --> Ready[显示结果]
  Loading --> Failed[显示错误]
  Failed --> Loading
```

主题默认启用 Mermaid，由浏览器将源文本绘成图。图中每个框保留一个动作或状态，复杂的处理细节放在相邻段落里解释，图就能承担总览的作用。

## 把相关文章连起来

文章之间可以用 Hugo 的 `relref` 按内容路径建立链接。例如，下面的写法会链接到本站的 TypeScript 文章：

```text
[加载状态文章]({{</* relref "/posts/typescript-state-machines" */>}})
```

写完一个机制后，可以把读者引向进一步的例子：[Go 流水线]({{< relref "/posts/go-cancellable-pipeline" >}})展示任务之间怎样传递数据，[取消与退出]({{< relref "/notes/cancellation-is-not-join" >}})接着讨论任务何时真正结束。这样安排链接，读者能沿着当前的问题继续读。

## 预览时检查什么

写作时运行 `hugo server`，保存文件后就能在浏览器查看修改。可以先从文章目录跳到各节，再试代码复制和折叠，最后缩窄窗口，看表格、长行和提示框在手机宽度下是否便于阅读。

- [ ] 标题和摘要能说明文章内容。
- [ ] 各节目录能跳到正确位置。
- [ ] 示例代码可以复制，长代码能按预期展开。
- [ ] 提示框靠近相关操作，链接能打开对应文章。

图片、引文和公式的写法放在[另一篇排版示例]({{< relref "/posts/article-media" >}})里，可以接着对照效果尝试。
