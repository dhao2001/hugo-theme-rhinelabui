---
title: "耗时测量为什么应该使用单调时钟"
date: 2026-02-06T08:25:00+08:00
subtitle: "DURATION IS NOT A DATE"
summary: "墙上时钟负责回答现在几点，单调时钟负责比较本地经过多久。跨进程事件排序仍需额外处理时钟误差。"
tags: ["Go", "可观测性", "性能"]
categories: ["系统工程"]
clearance: "OPEN"
toc: true
---

## 同一台机器上的耗时

系统时间可能因校时或人工操作发生跳变。Go 的 `time.Now()` 可以同时携带墙上时间和进程内单调时间信息；保留这份值，用 `time.Since` 测量耗时，不要先转换成 Unix 时间戳再相减。

```go
start := time.Now()
processBatch()
elapsed := time.Since(start)
log.Printf("batch elapsed=%s", elapsed)
```

### 序列化之后语义变了

单调时钟信息不会随常规时间序列化跨进程传输。另一个服务拿到时间戳后，无法据此恢复本机同一条单调时间线。跨主机延迟分析还要考虑时钟同步误差，不能把几毫秒的负差值直接认定为系统倒序执行。

## 日志与指标各有用途

日志保存可读的事件时间，同时记录本地测得的耗时。指标聚合耗时分布，trace 保存父子关系及各段边界。因果关系不应该只依赖不同主机墙上时间的数值大小。

浏览器里测量动画和交互间隔，通常使用 `performance.now()`；显示日期则使用 `Date`。两者的时间原点不同，不应直接混算。

更多信号边界见[可观测性文章]({{< ref "/posts/observability-boundaries" >}})。
