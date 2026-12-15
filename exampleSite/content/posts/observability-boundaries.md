---
title: "从一次跨服务请求超时排查开始重新设计可观测性信号关联方式与低基数指标采集边界"
date: 2026-03-11T10:45:00+08:00
subtitle: "CORRELATE WITHOUT EXPLODING"
summary: "把请求 ID 塞进每个指标标签，并不会让排障更轻松。指标负责发现范围，日志和 trace 承载具体实例，三者通过稳定的上下文关联。"
tags: ["可观测性", "性能", "接口设计"]
categories: ["系统工程"]
clearance: "LEVEL 2"
toc: true
---

## 为什么一张图拖慢了整个系统

请求超时后，我们想看到每个用户、每次请求、每个下游地址的耗时，于是不断往直方图上增加标签。几天后，查询和存储压力明显上升。问题不是直方图本身，而是标签组合数量乘上了桶数与实例数。

### 基数是乘法

如果路由、状态码、实例和租户分别有许多取值，理论组合数会迅速膨胀。实际组合可能少于笛卡尔积，但用户 ID、请求 ID 和完整 URL 这样的无界值，仍会让时间序列不断增长。

把完整路径 `/users/123/files/456` 归一化成路由模板 `/users/:id/files/:fileId`，通常比单纯降低抓取频率更直接。采样减少事件数量，不一定减少已经出现过的标签值。

```diff
- http_duration_seconds{path="/users/123/files/456",request_id="r-8fd3"}
+ http_duration_seconds{route="/users/:id/files/:fileId",method="GET",status_class="2xx"}
```

## 让每种信号承担适合的任务

| 信号 | 擅长回答 | 不适合直接承担 |
| --- | --- | --- |
| 指标 | 哪个服务何时偏离基线 | 保存每次请求的完整细节 |
| 日志 | 某个实例发生了什么 | 低成本表达所有延迟分布 |
| Trace | 一次请求如何跨越边界 | 默认代表全部请求总体 |

### 关联不意味着复制全部字段

日志记录 `trace_id` 与 `span_id`，指标在后端支持时可以附加 exemplar，把某个样本关联到 trace。业务标识留在经过访问控制的事件中，而不是复制到每个指标标签上。

下面一行 JSON 故意不折行，用来保留真实日志被复制时的形式。窄屏阅读时，代码区域应独立横向滚动，而不是撑宽整篇文章。

```json
{"timestamp":"2026-03-11T10:45:12.025+08:00","severity":"WARN","service":"archive-api","route":"/v1/archives/:archiveId/export","trace_id":"4bf92f3577b34da6a3ce929d0e0e4736","span_id":"00f067aa0ba902b7","event":"upstream_deadline_exceeded","upstream":"object-storage","elapsed_ms":1500,"retryable":false,"message":"request exceeded its remaining deadline while waiting for the upstream response headers; cancellation propagated to the active transfer"}
```

## 把时间预算也传播下去

只传播 trace 上下文不够。服务 A 剩余两百毫秒，却让服务 B 启动一个默认三十秒的任务，就会在用户已经离开后继续消耗资源。下游期限应受上游剩余预算约束，并为返回与清理留下空间。

- [x] 统一服务名、环境名和路由模板。
- [x] 移除请求 ID、邮箱和原始查询参数等无界标签。
- [x] 记录丢弃事件数量与队列长度。
- [ ] 按季度复查新增标签的真实取值分布。

最后一项是持续运维工作，不是实现缺失。标签数量不会因为今天受控就永远受控，尤其需要审查新功能把业务枚举变成任意文本的变化。

## 把结论写成可执行规则

日志正文也要考虑隐私，不能为了方便关联就默认记录请求体。采样策略需说明是否保留错误与慢请求；查看 trace 时，应记住当前样本可能经过筛选，不能直接当成总体分位数。

[遥测网关档案]({{< ref "/projects/telemetry-gateway" >}})记录了出口背压和丢弃策略；[Go 并发文章]({{< ref "/posts/go-cancellable-pipeline" >}})则讨论如何让取消真正到达工作者。
