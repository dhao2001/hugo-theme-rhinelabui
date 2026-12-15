---
title: "在 Hugo 中只计算一次档案数据，然后让页面与索引共用它"
date: 2025-10-02T08:50:00+08:00
subtitle: "ONE CONTENT MODEL"
summary: "HTML 卡片、文章文件号与检索 JSON 应当从同一份数据推导。集中计算规则，可以避免多个模板各自排序后出现难以发现的编号偏差。"
tags: ["Hugo", "接口设计", "前端"]
categories: ["前端图形"]
clearance: "LEVEL 1"
toc: true
---

## 同一字段不应该有两套算法

如果首页按日期倒序生成编号，而文章页又按文件路径排序，两个页面上的“同一份档案”就会拥有不同身份。更稳妥的设计是集中生成数据：先决定页面集合，再分组、排序、编号，最后让 HTML 和 JSON 消费相同结果。

### 缓存键必须表达上下文

`partialCached` 适合复用计算结果，但缓存键不是越短越好。多语言站点至少要区分语言；依赖页面上下文的结果还需要相应的变体。不要把当前页面的参数读取藏进一个全站缓存 partial。

```go-html-template {title="archive-data.html" wrap=true}
{{ $label := .Title }}
{{ $items := where site.RegularPages "Section" "posts" }}
<section aria-label="{{ $label }}">
  {{ range $items.ByDate.Reverse }}
    <a href="{{ .RelPermalink }}" data-path="{{ .Path }}">{{ .LinkTitle }}</a>
  {{ end }}
</section>
```

这里把外层标题保存成变量，避免在 `range` 中误把新的点上下文当成列表页。更深的模板应通过明确的 `dict` 传参，而不是依赖一长串隐式上下文。

## 让 URL 保持语义

文章链接优先使用 `.RelPermalink`；静态资源根据用途经过 `relURL` 或 Hugo 资源管线。不要在模板中硬编码域名和根路径，否则把站点部署到 `/lab/` 后，部分入口会悄悄跳回域名根目录。

内容中的内部引用可以使用 `ref` shortcode，这样构建时就能发现目标不存在。本文链接到[组合索引设计]({{< ref "/posts/postgres-index-design" >}})，无需自己维护部署前缀。

## 转义与序列化分开考虑

- HTML 文本由模板自动转义，不需要手工替换引号。
- JSON 用 `jsonify` 序列化真实对象，不靠字符串拼接。
- 只有来源明确、内容可信时才使用 `safeHTML`；用户可编辑的 Markdown 不应为了方便就全局开启原始 HTML。

> 静态生成减少了运行时变量，但并不自动保证多个输出之间的数据一致性。

排序编号还有一个长期问题：补录更早日期的文章会改变后续序号。需要严格永久标识时，应在发布后固定 `fileNumber`，而不是把日期排序当成不可变身份。同时，本地收藏与前端状态按 Hugo 的 `.Path` 稳定路径键存储，避免因文件号调整而丢失既有记录；检索索引则由 Hugo 原生分片（`/_search/`）与 `/archive.json` 共同消费同一份内容模型。
