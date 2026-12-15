---
title: "取消通知为什么不是 join"
date: 2025-02-20T20:05:00+08:00
subtitle: "NOTIFY THEN WAIT"
summary: "关闭 Done 通道只说明取消已经发出，不代表所有工作者退出。通知与等待应分别建模。"
tags: ["Go", "并发"]
categories: ["系统工程"]
clearance: "OPEN"
toc: false
---

## 两个不同的事件

调用 `cancel()` 后，`ctx.Done()` 会变得可接收，但工作者可能仍在释放连接或写入缓冲区。需要等待清理完成时，额外提供一个完成信号。

```go
ctx, cancel := context.WithCancel(context.Background())
done := make(chan struct{})
go func() {
    defer close(done)
    <-ctx.Done()
    // 在这里完成该工作者拥有的资源清理。
}()
cancel()
<-done
```

这段代码只说明顺序关系，不是强制终止机制。若工作者卡在不观察上下文的调用中，等待仍然不会结束。应修复阻塞操作的退出条件，而不是移除等待。

> `cancel()` 是请求；`<-done` 才是对这个工作者结束的确认。

完整例子见[可取消的 Go 流水线]({{< ref "/posts/go-cancellable-pipeline" >}})。
