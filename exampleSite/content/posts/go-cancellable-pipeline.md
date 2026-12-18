---
title: "让 Go 并发流水线在取消时真正停下来"
date: 2025-02-12T10:20:00+08:00
subtitle: "CANCELLABLE PIPELINES"
summary: "从下游提前退出造成的发送阻塞出发，编写支持取消的工作池，并解释通道关闭、错误传播、等待完成与背压如何配合。"
tags: ["Go", "并发", "可观测性"]
categories: ["系统工程"]
clearance: "LEVEL 2"
toc: true
---

## 下游退出后，谁还在等待

设想一个日志归档接口：先读取对象列表，再并发下载、解析，最后把结果发送给客户端。各阶段用 channel 连接，客户端持续读取时，数据可以依次向前流动。如果客户端中途断开，下游停止接收，上游却仍在发送，就会有 goroutine 卡在通道操作上。

给通道增加缓冲，可以让发送者暂时继续工作；缓冲填满后，它仍会等待。因此，每个阶段都需要知道这次任务何时结束，并让可能阻塞的操作收到同一个取消信号。

下面从一个固定工作者数量的 `Map` 开始。它代表流水线中的一个处理阶段：接收输入，调用处理函数，收集结果；任意任务失败或父上下文取消后，通知所有参与者停止，并等待它们退出再返回。

## 分清通道关闭与任务取消

关闭通道表示以后不会再发送值。只有确认所有发送者都已经退出，才能关闭输出通道，否则还在工作的发送者可能触发向已关闭通道发送的 panic。

本例中，任务生产者独自向 `jobs` 发送，因此由它关闭 `jobs`；多个工作者共同向 `results` 发送，所以安排一个协调 goroutine 等待它们退出，再关闭 `results`。接收者想提前结束时，调用取消函数通知发送者退出，而不去关闭它们仍在使用的通道。

输出关闭还不能说明处理是否成功。下载失败也会让流水线结束，因此结果和错误分别传递：结果进入 `results`，最先成功写入错误通道的错误作为最终返回值。错误通道容量为一，后续错误通过非阻塞发送跳过，避免工作者因无人读取错误而无法退出。

## 一个会等待所有参与者退出的 Map

`Map` 使用 Go 1.18 起支持的泛型。`T` 是输入类型，`R` 是结果类型，`fn` 接收上下文并处理一个输入。`workers` 必须大于零，函数在启动 goroutine 前检查这一点。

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

    wg.Add(1)
    go func() {
        defer wg.Done()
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

派生上下文 `ctx` 将本次调用的取消传给所有工作者。发生处理错误时，工作者先尝试保存错误，再调用 `cancel()`；任务生产者和其他工作者在等待通道时，都能通过 `ctx.Done()` 分支退出。

等待组同时跟踪工作者和任务生产者。协调 goroutine 在 `wg.Wait()` 返回后关闭 `results`，调用方的 `range` 才结束；随后通过 `done` 确认协调动作已完成。这样，函数返回时，不仅处理函数已经退出，负责分发输入的 goroutine 也已结束。

正常返回的结果按接收顺序排列，可能与输入顺序不同。发生错误时，函数丢弃已收集的部分结果，优先返回记录下来的处理错误；若没有处理错误，再检查父上下文是否取消。这是一个整批成功或返回错误的接口。若业务需要保留每项成功与失败，应把错误放进逐项结果中，再决定是否继续处理后续任务。

### 取消需要处理函数配合

`select` 在多个分支同时就绪时不会优先选择取消。因此，取消发生后，工作者仍可能取到一个已经就绪的任务。处理函数也要检查或传递上下文，才能及时停止自己的工作。

例如，HTTP 调用可以使用 `http.NewRequestWithContext`，并按需求配置连接建立、响应头等待和整体请求的超时。CPU 密集处理可以每完成一批记录检查 `ctx.Err()`，让检查频率与可接受的取消延迟相匹配。

如果 `fn` 卡在一个既不接受上下文也没有超时的调用里，`Map` 就会继续等它返回。把这个调用再包进 goroutine，并不能使它停止。需要从所用 API 的超时、连接关闭机制入手；对于适合独立运行的第三方工具，也可以通过子进程管理执行与终止。

{{< notice type="warn" >}}
取消只通知当前工作停止，不会回滚已经完成的远端写入。超时后要重试写操作，应使用幂等键或查询操作状态，避免将“没有收到响应”当成“没有执行”。
{{< /notice >}}

## 在收集结果的同时等待结束

下面保留一个可独立运行的 `worker_pool.go`。三个工作者模拟处理十条记录，第七条返回错误；其他工作者收到取消后退出。将代码保存为该文件后，可用 `go run worker_pool.go` 观察已交付的结果与最终错误。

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

	wg.Add(1)
	go func() {
		defer wg.Done()
		defer close(jobs)
		for i := 1; i <= 10; i++ {
			select {
			case jobs <- i:
			case <-ctx.Done():
				return
			}
		}
	}()

	go func() {
		wg.Wait()
		close(out)
	}()
	for item := range out {
		fmt.Println(item)
	}
	select {
	case err := <-errs:
		fmt.Println("stage failed:", err)
	default:
		if err := ctx.Err(); err != nil {
			fmt.Println("stage stopped:", err)
		}
	}
}
```

主 goroutine 从启动工作者后就开始读取 `out`，另外安排一个 goroutine 等待发送者结束并关闭输出。如果先在主 goroutine 中执行 `wg.Wait()`，再读取结果，工作者可能在缓冲区装满后阻塞，等待组也就无法结束。这种情况下，即使超时最终让程序退出，正常处理也会被错误地拖到超时。

示例中的四格缓冲只用于吸收短暂的收发节奏差异。它并不要求所有结果都装得进去，因为接收和处理一直并行进行。运行时，结果顺序和取消前已交付的数量可能变化；最终错误会包含 `record 7 rejected`，说明停止来自处理失败。

## 根据资源决定并发与缓冲

工作者数量限制同时执行的任务数，但一个任务可能占用多种资源：解析器会缓存文件，HTTP 调用会等待连接，数据库操作可能受连接池限制。先估计每项任务的内存、外部请求数量和耗时，再选择并发数，才容易解释增加工作者之后的变化。

无缓冲 `jobs` 让任务生产者等待空闲工作者，形成自然的背压。有界缓冲允许提前排队，代价是更多存活对象和更长的等待。对于在线请求，如果任务在队列里已经消耗掉大半期限，增加缓冲可能只会让更多请求最终超时。

| 资源 | 限制方式 | 观察信号 |
| --- | --- | --- |
| 活跃处理任务 | 固定工作者数 | 活跃数、处理耗时 |
| 等待任务 | 有界通道 | 队列长度、排队时间 |
| 外部连接 | 客户端连接池 | 获取连接耗时、失败率 |
| 临时内容 | 文件大小与总预算 | 存活字节、拒绝计数 |

这里的 `Map` 接收完整输入切片，并在内存中收集全部结果，所以固定工作者数只约束并发处理，不会限制整批输入和输出的总内存。处理持续增长的数据时，可以改成流式输入和输出，同时让消费者提前结束时也能传递取消。

离线批处理通常容许较长等待，在线请求则更关心剩余期限。两者即使共用处理函数，也可以使用不同队列和并发预算，避免大批离线任务占满在线请求的等待空间。

### 如果结果必须保持输入顺序

已知输入规模时，可以给任务附上索引，预先分配结果切片，让每个工作者写入互不重叠的位置。等所有工作者退出后再读取切片，就能按输入顺序返回，无需额外排序。

流式有序输出还需要暂存提前完成的结果。假如第一项很慢，后面已经完成的项都要等它，因此重排窗口也需要限制。否则处理并发虽然有限，等待输出的结果仍可能不断积累。

## 把退出过程写进测试

并发测试可以用通道建立同步点。例如，处理函数进入后关闭 `started`，测试收到它再取消上下文；处理函数收到取消后关闭 `stopped`，测试据此检查 `Map` 返回前是否已经完成清理。这样可以直接验证事件顺序，而不必睡眠一段固定时间猜测调度进度。

测试至少应覆盖以下情况：

- 正常输入全部完成，返回数量和内容符合预期。
- 空输入可以结束，非法工作者数量会返回错误。
- 父上下文在调用前或处理过程中取消。
- 某个任务失败，其他处理函数收到取消并完成清理。
- 消费者放慢时，结果发送受背压约束；取消后发送者仍能退出。

无序结果应排序后比较，或按业务定义比较集合。使用 `go test -race` 检查共享内存访问，再通过带期限的测试检测无法完成的等待，两者关注的问题不同。

运行时可分别记录排队、执行和交付结果的耗时，结合 goroutine 堆栈、队列长度与连接池等待判断阻塞位置。连续观察几个时间点，能区分正常的短暂等待与持续积压；请求标识留给日志和 trace，指标只使用取值可控的阶段标签，具体见[信号关联文章]({{< ref "/posts/observability-boundaries" >}})。

整条流水线的结束过程由几个具体动作组成：停止派发任务，让处理函数收到取消，等待发送者退出，再关闭结果通道。将这些动作落实到代码中，调用者才能在函数返回后放心回收本次任务的资源。取消通知与等待完成的区别，也可以用[取消为什么不是 join]({{< ref "/notes/cancellation-is-not-join" >}})中的短例子进一步验证。
