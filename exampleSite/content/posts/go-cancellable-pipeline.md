---
title: "让 Go 并发流水线在取消时真正停下来"
date: 2025-02-12T10:20:00+08:00
subtitle: "CANCELLABLE PIPELINES"
summary: "并发流水线的难点不是启动 goroutine，而是让所有参与者在下游退出后有序停止。本文从通道所有权、背压和错误传播出发，整理一套可推理的生命周期。"
tags: ["Go", "并发", "可观测性"]
categories: ["系统工程"]
clearance: "LEVEL 2"
toc: true
---

## 问题不是吞吐量，而是生命周期

设想一个日志归档接口：读取对象列表，下载内容，解析记录，最后把聚合结果发送给客户端。最初的实现为每个阶段创建一个 goroutine，再用 channel 串联。数据量很小时它工作正常；客户端提前断开后，内存却没有回到请求前的水平。性能分析里残留的 goroutine，大多停在向下游发送结果的位置。

根因并不神秘：消费者已经返回，生产者却仍然相信有人会接收。无缓冲通道不会替我们识别这个事实；给通道增加缓冲，也只是在缓冲耗尽前推迟阻塞。正确的问题不是“缓冲开多大”，而是“谁拥有本次工作的生命周期，谁负责宣布它已经结束”。

本文把一次流水线调用视为一个有界任务。调用者持有父上下文，协调者创建派生上下文，所有工作者观察同一个取消信号。阶段可以并行执行，但不能脱离这个边界自行存活。后台常驻服务是另一个生命周期，不应顺手从请求函数里启动。

## 先写出不可破坏的约定

### 通道的关闭权属于发送方

关闭通道表示“今后不会再发送值”，不是“我不想接收了”。因此消费者不应关闭输入通道。多个工作者共用一个输出时，任意一个工作者都不能自行关闭它；应该由知道所有发送者已经退出的协调者统一关闭。

我们采用三条约定：

1. 创建结果通道的阶段负责安排它的关闭。
2. 每个可能长时间阻塞的操作都必须有明确的退出条件。
3. 调用者取消之后，协调者仍然等待已经启动的工作者退出，再返回。

第三条很容易被忽略。只调用 `cancel()` 然后立即返回，不能证明任务结束；它只证明取消请求已经发出。资源计量、临时文件清理和测试隔离，都依赖“通知完成”和“执行完成”之间的区分。

### 错误与正常结束不是同一种事件

输出通道关闭不一定意味着成功：上游也可能因下载失败而停止。如果只让消费者 `range` 通道，它无法区分“确实没有更多数据”和“处理到一半丢失了剩余数据”。结果数据和终止原因需要分别表达，最终由协调者组合成返回值。

下面的例子不添加额外依赖，用一个容量为一的错误通道记录最先被观察到的处理错误。这里的“最先”指并发竞争中的观测顺序，不保证对应输入顺序；如果业务需要逐项错误报告，应当把错误纳入结果类型，而不是复用这个快速失败协议。

## 一个完整的有界工作池

### 所有阻塞发送都观察取消

`Map` 以固定数量的工作者处理输入。函数等所有工作者结束后才返回，输出顺序不作保证。`workers` 必须大于零；代码直接检查这个前提，避免空工作池留下永远无法完成的生产者。

```go {title="pipeline.go"}
package pipeline

import (
    "context"
    "fmt"
    "sync"
)

func Map[T, R any](parent context.Context, input []T, workers int,
    fn func(context.Context, T) (R, error),
) ([]R, error) {
    if workers < 1 {
        return nil, fmt.Errorf("workers must be positive")
    }
    ctx, cancel := context.WithCancel(parent)
    defer cancel()

    jobs := make(chan T)
    results := make(chan R)
    failures := make(chan error, 1)
    var wg sync.WaitGroup

    for i := 0; i < workers; i++ {
        wg.Add(1)
        go func() {
            defer wg.Done()
            for {
                select {
                case <-ctx.Done():
                    return
                case item, ok := <-jobs:
                    if !ok {
                        return
                    }
                    value, err := fn(ctx, item)
                    if err != nil {
                        select {
                        case failures <- err:
                        default:
                        }
                        cancel()
                        return
                    }
                    select {
                    case results <- value:
                    case <-ctx.Done():
                        return
                    }
                }
            }
        }()
    }

    go func() {
        defer close(jobs)
        for _, item := range input {
            select {
            case jobs <- item:
            case <-ctx.Done():
                return
            }
        }
    }()

    done := make(chan struct{})
    go func() {
        wg.Wait()
        close(results)
        close(done)
    }()

    var output []R
    for value := range results {
        output = append(output, value)
    }
    <-done
    select {
    case err := <-failures:
        return nil, err
    default:
    }
    if err := parent.Err(); err != nil {
        return nil, err
    }
    return output, nil
}
```

工作者退出以后，任务发送者也能退出：成功路径中它已经发送完所有任务并关闭通道；失败路径中派生上下文被取消。这里没有等待发送者专门的完成信号，因为它只持有输入切片和自身通道，不参与外部资源清理。如果发送者还要关闭文件或提交指标，就应当把它也纳入等待组，令整个阶段的结束定义覆盖那些操作。

注意，`select` 不提供取消优先级。当取消信号和任务通道同时就绪时，工作者仍可能取到一个任务；因此不能声称取消后绝对不会调用 `fn`。真正重要的是 `fn` 自身也尊重上下文，并且取消后的副作用有清楚的业务语义。

### 上下文不能强制中断任意函数

如果 `fn` 调用一个忽略上下文的阻塞库，外层多写几个 `select` 也没有用。把这个调用包进另一个 goroutine，再在外面抢先返回，只会把泄漏藏得更深。应使用支持上下文或超时的 API，例如 `http.NewRequestWithContext`，并为连接建立、响应头和整体请求设置合适的限制。

CPU 密集任务同样需要协作。可以在批次边界检查 `ctx.Err()`，但不必在每条算术指令前都检查。检查频率应根据取消延迟目标和循环成本选择，而不是机械地追求“每次迭代都检查”。对于无法中断的第三方工具，进程隔离有时比 goroutine 包装更诚实。

{{< notice type="warn" >}}
取消不是事务回滚。HTTP 请求被取消时，远端写入可能已经完成；收到超时后直接重试，必须依靠幂等键或可查询的操作状态，而不能假设“没有收到响应就没有执行”。
{{< /notice >}}

> [!NOTE]
> 如果工作池需要与可运行入口一起交付，可以把构造上下文、装配阶段和收集结果的调用模板折叠保存，避免主线论述被样板代码打断。

```go {title="worker_pool.go" collapse=true}
package main

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"time"
)

func runStage(ctx context.Context, jobs <-chan int, out chan<- string) error {
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case id, ok := <-jobs:
			if !ok {
				return nil
			}
			select {
			case <-time.After(15 * time.Millisecond):
			case <-ctx.Done():
				return ctx.Err()
			}
			if id == 7 {
				return fmt.Errorf("record %d rejected", id)
			}
			select {
			case out <- fmt.Sprintf("processed-%02d", id):
			case <-ctx.Done():
				return ctx.Err()
			}
		}
	}
}

func main() {
	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()

	jobs := make(chan int)
	out := make(chan string, 4)
	errs := make(chan error, 1)
	var wg sync.WaitGroup

	for w := 0; w < 3; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := runStage(ctx, jobs, out); err != nil && !errors.Is(err, context.Canceled) {
				select {
				case errs <- err:
				default:
				}
				cancel()
			}
		}()
	}

	go func() {
		defer close(jobs)
		for i := 1; i <= 10; i++ {
			select {
			case jobs <- i:
			case <-ctx.Done():
				return
			}
		}
	}()

	wg.Wait()
	close(out)
	for item := range out {
		fmt.Println(item)
	}
}
```

## 背压是一种资源预算

### 从限制工作者开始

一个工作者不一定对应一个连接：解析器可能缓存完整文件，数据库驱动可能等待连接池，HTTP 客户端也可能复用已有连接。估算并发预算时，先写出每个任务的内存上界、外部请求数和预期耗时，再确定工作者数量。不要直接使用对象总数作为 goroutine 数量。

无缓冲 `jobs` 让生产速度自然受消费者约束；有界缓冲允许吸收短暂抖动，但会增加排队延迟和存活对象数量。如果缓冲容量为一千而工作者只有四个，系统可以看起来一直忙碌，同时让大多数任务在队列里等待。吞吐量没有变好，超时却可能变多。

| 资源 | 限制方式 | 应观察的信号 |
| --- | --- | --- |
| 活跃处理任务 | 固定工作者数 | 活跃数、处理耗时 |
| 等待任务 | 有界通道 | 队列长度、排队时间 |
| 外部连接 | 客户端连接池 | 获取连接耗时、失败率 |
| 临时内容 | 文件大小与总预算 | 存活字节、拒绝计数 |

对离线批处理而言，等待通常可以接受；对在线接口而言，过长的队列往往意味着请求在开始执行前就消耗完期限。两种负载可以共用处理逻辑，但不一定应该共用同一个队列。把业务优先级隐含在到达顺序里，最终会演变为难以解释的尾延迟。

### 有序输出需要额外成本

上面的实现返回完成顺序。如果必须保持输入顺序，可以发送带索引的任务，把结果写入预先分配的结果切片中互不重叠的位置，等所有工作者结束后读取。这样避免排序，但要求输入规模已知，并且不能在尚未完成时把切片暴露给读取者。

流式有序输出更复杂：慢任务前面的结果不能越过它，已经完成的后续结果需要暂存。这个重排窗口也必须有限，否则一个卡住的早期任务就能把整条流水线变成无界缓存。顺序是一项业务需求，同时也是一笔需要明确支付的内存和延迟成本。

## 把退出路径当作功能测试

### 不靠固定睡眠猜测调度

并发测试最脆弱的写法，是启动任务后睡眠几十毫秒，再断言某件事“应该已经发生”。低负载机器上可能通过，持续集成环境稍忙就失败。更可靠的做法是用测试专用的通道表达“已经进入处理函数”和“允许继续”的同步点。

至少覆盖以下情形：

- 正常输入全部处理完，数量符合预期。
- 空输入能结束，不遗留等待者。
- 父上下文在开始前就已取消。
- 某个任务失败，其他任务收到取消信号。
- 接收侧暂时放慢，发送侧不会越过资源上界。
- 处理函数在取消后退出，协调者确实等待退出。

针对顺序不保证的函数，测试应比较集合或排序后的结果，不应把调度偶然性写成接口契约。竞态检测有助于发现共享内存错误，但不能证明没有死锁；没有出现竞态报告，也不等于生命周期正确。

### 用可观测性解释等待发生在哪里

排队、执行和向下游交付是三个不同阶段。只记录一个总耗时，很难判断是处理慢了，还是消费者不再及时接收。可以为阶段增加低基数的状态标签，把等待原因拆开；请求标识留在日志和 trace 中，不要变成指标标签。相关取舍见[信号关联与指标边界]({{< ref "/posts/observability-boundaries" >}})。

线上排查时，我会先看 goroutine 堆栈中的阻塞位置，再结合队列长度、请求取消率与连接池等待时间判断。堆栈是一个时间截面，不是完整因果链；连续观察多个截面，比看到一次发送阻塞就宣布“通道泄漏”更可靠。

## 收束：让结束也成为接口

并发模型的价值不是把程序画成许多同时运动的箭头，而是让资源与结束条件可推理。每个阶段都应回答：输入何时结束、输出由谁关闭、失败如何传播、取消如何到达阻塞点、谁确认所有参与者已经停止。

当这些答案写进接口之后，缓冲容量、工作者数量和批次大小才成为可以测量的参数，而不是掩盖退出缺陷的补丁。下一次增加并发之前，先检查结束路径；一个能够可靠停下来的系统，才值得继续加速。

[^cancel]: Go 的上下文取消是协作式通知，不会终止 goroutine；`Done()` 关闭也不表示由该上下文派生的工作已经全部结束。

本文使用的取消语义建立在协作式通知之上[^cancel]。更短的实验可以参见[取消通知为什么不是 join]({{< ref "/notes/cancellation-is-not-join" >}})。
