---
title: "取消通知为什么不是 join"
date: 2025-02-20T20:05:00+08:00
subtitle: "NOTIFY THEN WAIT"
summary: "用 context 发出取消通知，再用完成通道等待清理结束，让调用者与工作者约定清楚退出顺序。"
tags: ["Go", "并发"]
categories: ["系统工程"]
clearance: "OPEN"
toc: false
---

## 让调用者等到清理结束

一个 goroutine 收到取消信号后，通常还要停止当前工作、关闭自己持有的资源，然后才能退出。如果调用者在 `cancel()` 返回后立即复用这些资源，就可能与尚未完成的清理发生冲突。这里需要区分两个时刻：发出停止请求，以及工作者已经完成退出。

`context` 提供前一个信号。调用 `cancel()` 会触发 `ctx.Done()` 的关闭，工作者通过接收这个通道得知任务已取消；调度器何时让工作者继续执行、退出前还有多少工作，都由另一条执行路径决定。可以再建一个 `done` 通道，让工作者在返回前关闭它，调用者则等待这个关闭事件。

```go {title="通知取消，并等待工作者退出"}
ctx, cancel := context.WithCancel(context.Background())
done := make(chan struct{})

go func() {
    defer close(done)
    <-ctx.Done()
    // 在这里释放该工作者持有的资源，再返回。
}()

cancel()
<-done
```

`defer close(done)` 在函数返回时执行，因此写在返回前的清理会先完成，调用者随后才从 `<-done` 继续。若清理也用 `defer` 注册，就把它放在 `defer close(done)` 之后：Go 按后注册、先执行的顺序调用延迟函数。这样完成信号仍然排在清理之后。

这个约定也要求工作者能从阻塞操作中退出。向下游发送数据时，可以用 `select` 同时等待发送机会和 `ctx.Done()`；调用网络接口时，则使用支持上下文或截止时间的 API。若某个调用一直阻塞，工作者就到不了返回处，调用者也会一直等在 `done` 上。排查这种等待时，应沿着工作者的执行路径找到尚未结束的操作。

多个工作者可以共用取消上下文，再由 `sync.WaitGroup` 汇合退出信号；每个工作者都应在清理完成后调用 `Done()`。如何把这个顺序放进生产、处理和消费三个阶段，见[可取消的 Go 流水线]({{< relref "/posts/go-cancellable-pipeline" >}})。
