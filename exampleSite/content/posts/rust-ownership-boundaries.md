---
title: "Rust 所有权：把借用边界画在接口上"
date: 2025-03-08T14:30:00+08:00
subtitle: "OWNERSHIP BOUNDARIES"
summary: "从一个索引器接口出发，区分拥有数据、借用视图与共享所有权。生命周期参数描述关系，而不是延长对象的生命。"
tags: ["Rust", "并发", "接口设计"]
categories: ["系统工程"]
clearance: "LEVEL 1"
toc: true
---

## 不要先问如何消除编译错误

解析器返回 `&str` 时，真正的问题是这段文本由谁持有。如果解析器读取局部 `String`，随后返回其中的切片，那么无论给函数添加多少生命周期参数，都无法让局部变量在返回后继续存在。

生命周期注解只表达引用之间的约束，不负责分配内存，也不会把栈变量变成静态数据。接口应先决定是借用调用者的缓冲区，还是返回独立拥有的数据。

### 借用视图

```rust
#[derive(Debug)]
struct Entry<'a> {
    key: &'a str,
    value: &'a str,
}

fn parse_line(line: &str) -> Option<Entry<'_>> {
    let (key, value) = line.split_once('=')?;
    Some(Entry {
        key: key.trim(),
        value: value.trim(),
    })
}

fn main() {
    let buffer = String::from("mode = archive");
    let entry = parse_line(&buffer).expect("key-value line");
    println!("{}: {}", entry.key, entry.value);
}
```

`Entry` 不能比 `buffer` 活得更久。这正是我们需要的约束：输入缓冲区仍在，视图就有效；缓冲区释放，引用也不能再被使用。

## 拥有数据的代价与收益

跨异步任务、跨队列或者写入长期索引时，借用关系可能让接口变得难以组合。此时转换成拥有的 `String` 是合理选择，但应把复制放在边界上，而不是在每一层调用里重复 `clone()`。

| 表达 | 适合场景 | 主要约束 |
| --- | --- | --- |
| `&str` | 同步读取、短期视图 | 依赖原始存储 |
| `String` | 独立保存、修改内容 | 独占所有权 |
| `Arc<str>` | 多处共享不可变文本 | 原子引用计数成本 |

### 共享不等于可以并发修改

`Arc<T>` 提供共享所有权，不自动让 `T` 具备线程安全的内部可变性。需要修改时，再根据访问模式选择互斥锁、读写锁或消息传递。不要因为“以后也许多线程”就把所有字段都包进 `Arc<Mutex<_>>`。

> 一个好接口会让正确的数据流自然发生，而不是让调用者不断证明某个全局容器还活着。

## 给边界命名

我倾向于把借用类型命名为 `EntryView`，把拥有类型命名为 `Entry`，并提供显式的转换。这样代码评审可以直接看到分配发生的位置，也能发现不必要的跨层复制。

如果问题进一步变成任务退出和资源回收，可以继续阅读[Go 流水线的生命周期]({{< ref "/posts/go-cancellable-pipeline" >}})。语言机制不同，但“谁拥有资源，谁确认工作结束”是同一个问题。
