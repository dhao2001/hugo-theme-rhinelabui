---
title: "让 Hugo 页面与档案索引共用一份数据"
date: 2025-10-02T08:50:00+08:00
subtitle: "ONE CONTENT MODEL"
summary: "从主题的 archive-data partial 出发，说明排序编号、缓存变体、模板上下文与 JSON 序列化怎样配合，让页面和档案索引使用一致的数据。"
tags: ["Hugo", "接口设计", "前端"]
categories: ["前端图形"]
clearance: "LEVEL 1"
toc: true
---

## 先把编号规则放到同一个地方

首页卡片、文章页和前端索引都会显示档案信息。如果各自筛选页面、排序并生成文件号，同一篇文章就可能在不同入口显示不同编号。将这些规则集中到一个返回数据的 partial 中，页面模板和 JSON 模板便可以共用结果。

本主题的 `layouts/_partials/rhine/archive-data.html` 就负责这项工作。它先遍历 `site.RegularPages.ByDate`，为页面生成默认文件号；随后按栏目或分类建立分组，在每组内按日期倒序排列记录，最后返回 `columns`、`records` 和 `byPage`。编号按全站日期升序生成，列内展示按日期降序排列，两种顺序各有用途，但都在这一处定义。

每条记录的标题、链接、摘要等字段来自 `layouts/_partials/rhine/record-data.html`。`byPage` 则以 `.RelPermalink` 为键，让文章模板能直接查到自身对应的记录，无需再走一遍分组和编号过程。

## 缓存计算结果，再分别输出

调用档案数据 partial 时，模板使用以下写法：

```go-html-template
{{ $data := partialCached "rhine/archive-data.html" . site.Language.Lang }}
```

第一个参数是 partial 路径，第二个参数 `.` 是传入的上下文，后面的参数是缓存变体。这里显式传入语言代码，方便看出数据与语言有关；Hugo 本身也为不同语言站点分别维护缓存。

需要特别区分上下文和缓存键：即使第二个参数变化，只要 partial 名称与变体相同，后续调用仍可能拿到已有结果。如果计算依赖当前栏目，就要将栏目加入变体；如果结果确实只依赖全站内容，就不应在里面读取某一篇页面特有的参数。

`partialCached` 适合减少重复计算，但[官方文档](https://gohugo.io/functions/partials/includecached/)也说明，页面并行构建时，首次并发调用可能执行多次。因而 partial 应只根据输入计算结果，不依赖“刚好执行一次”来累计编号或修改共享状态。

### JSON 直接序列化数据对象

主题的 `layouts/home.archiveindex.json` 读取同一份档案数据，再选出前端需要的字段：

```go-html-template
{{- $data := partialCached "rhine/archive-data.html" . site.Language.Lang -}}
{{- dict "site" (dict "title" site.Title "baseURL" site.BaseURL) "columns" $data.columns "records" $data.records | jsonify -}}
```

`dict` 建立对象，`jsonify` 负责字符串转义和 JSON 序列化。标题含有引号或换行时，也由序列化器处理，模板不需要手工拼接逗号和引号。HTML 端则从同一个 `$data` 中取记录，按页面结构输出。

`/archive.json` 是档案阵列的数据入口；全文检索由 Hugo 原生客户端搜索另外生成 `/_search/` 下的数据。它们来源于同一站点内容，但不是同一份 JSON，也不应将搜索分片描述为这个 partial 的输出。

## 在循环中看清点上下文

除了数据一致性，模板里另一个常见问题是 `.` 随着 `range` 改变。下面用一个独立列表说明：外层的点是当前列表页，进入循环后，点变成当前文章。

```go-html-template {title="archive-data.html" wrap=true}
{{ $label := .Title }}
{{ $items := where site.RegularPages "Section" "posts" }}
<section aria-label="{{ $label }}">
  {{ range $items.ByDate.Reverse }}
    <a href="{{ .RelPermalink }}" data-path="{{ .Path }}">{{ .LinkTitle }}</a>
  {{ end }}
</section>
```

先将外层标题保存到 `$label`，就能明确区分列表标题与每篇文章的标题。这个片段演示的是 HTML 上下文用法；实际主题的同名 partial 返回数据对象。层级继续加深时，可以用 `dict` 明确传递页面、记录和选项，让被调用的 partial 直接按字段读取。

HTML 模板会按输出位置转义文本。`safeHTML` 会将字符串标记为可信 HTML，因此只应在来源与内容都已确认时使用。Markdown 是否允许原始 HTML，则由 Goldmark 的渲染配置控制；它和 JSON 序列化是不同的环节。

## 链接与收藏各自保存什么

文章链接使用 `.RelPermalink`，可以沿用 Hugo 的站点地址和 permalink 规则。静态路径需要按用途经过 `relURL` 或资源管线，避免部署到 `/lab/` 这样的子路径后，硬编码的根路径跳到站点之外。正文中的站内引用可以使用 `ref` 或 `relref`，构建时便能检查目标是否存在，例如[组合索引设计]({{< ref "/posts/postgres-index-design" >}})。

展示用文件号与收藏键也应分开。补录一篇日期更早的文章会改变后续默认序号；如果某个档案编号需要固定，可以在 front matter 中显式设置 `fileNumber`。本主题的收藏按 Hugo `.Path` 保存，因此调整文件号不影响已有收藏；移动内容路径时，则仍需考虑旧收藏如何迁移。

从页面集合、排序编号到链接生成，每项规则有了明确来源，HTML 和前端索引就能保持一致。文章字段与正文排版的实际写法，可继续参阅[主题写作示例]({{< ref "/posts/writing-with-rhinelabui" >}})。
