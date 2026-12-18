---
title: "Rust 所有权：从借用文本到保存记录"
date: 2025-03-08T14:30:00+08:00
subtitle: "OWNERSHIP BOUNDARIES"
summary: "用一个键值解析器说明 `&str`、`String` 与 `Arc<str>` 的选择：解析时借用输入，长期保存时复制，多处读取时共享。"
tags: ["Rust", "并发", "接口设计"]
categories: ["系统工程"]
clearance: "LEVEL 1"
toc: true
---

## 先决定文本由谁保存

一个配置解析器接收 `mode = archive`，将它拆成键和值。如果调用者只需要立即读取结果，解析器可以返回指向原始文本的切片，省去复制；如果结果要写入长期索引，就需要让索引持有自己的文本。

这两种用法对应不同的接口。`&str` 借用已有文本，`String` 拥有文本存储。生命周期参数描述借用能持续多久：当函数返回指向输入的引用时，编译器据此检查调用者是否仍然保留输入。

## 从输入中借用一个视图

先看只借用输入的版本。`Entry` 的两个字段都是字符串切片，`'a` 表示它们依赖的文本至少要在借用期间保持有效。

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

`split_once('=')` 找到第一个等号，将左右两部分作为切片返回；没有等号时，`?` 使函数直接返回 `None`。`trim()` 再缩小切片范围，去掉两端空白。这些操作都沿用 `buffer` 的存储，没有为键和值另建字符串。

返回类型里的 `'_` 让编译器推导生命周期。这里只有一个输入引用，返回的 `Entry` 就与它关联：最后一次使用 `entry` 之前，调用者必须保留 `buffer`，也不能通过可变借用修改它。示例先打印结果，再结束函数，因而满足这个要求。

如果函数改为在内部创建 `String`，随后返回其中的切片，函数结束时文本就会释放。增加生命周期注解无法改变释放时机；这种接口需要返回拥有数据的类型。生命周期注解表达的是引用关系，不会延长对象的存活时间。

## 在需要长期保存时复制

索引器通常比输入缓冲区活得更久。可以保留上面的借用解析器，在真正写入索引时才把视图转换成拥有的数据。以下类型与转换可以接在前一个示例中：

```rust
#[derive(Debug)]
struct OwnedEntry {
    key: String,
    value: String,
}

impl From<Entry<'_>> for OwnedEntry {
    fn from(view: Entry<'_>) -> Self {
        Self {
            key: view.key.to_owned(),
            value: view.value.to_owned(),
        }
    }
}
```

调用 `OwnedEntry::from(entry)` 时，两个 `to_owned()` 分别复制键和值。之后即使释放输入缓冲区，新记录仍可独立保存。复制发生在保存记录这一处，解析过程和临时检查仍使用借用视图，也就不必在每层函数里重复 `clone()`。

类型命名可以随项目约定调整：若拥有的数据才是主要对象，可以将它命名为 `Entry`，把借用版本命名为 `EntryView`。关键是让调用者从类型和转换处看出，哪些值依赖输入，哪些值已经有了自己的存储。

## 多个使用者共享同一份文本

| 类型 | 数据如何保存 | 适合的使用方式 |
| --- | --- | --- |
| `&str` | 借用已有存储 | 解析、检查、短期读取 |
| `String` | 值持有字符串存储 | 独立保存与修改 |
| `Arc<str>` | 多个值共享同一份文本 | 多个任务长期读取相同内容 |

`Arc<str>` 的克隆只增加引用计数，不会复制整段文本；最后一个持有者释放它时，文本才被回收。代价是原子引用计数操作，以及把原有文本放进共享存储时可能需要的分配与复制。

对于一般的 `Arc<T>`，共享所有权和并发修改是两件事。`Arc` 的引用计数可以跨线程工作，但 `T` 自身仍需满足相应的 `Send`、`Sync` 要求。若多个任务需要修改内容，再根据读写方式选择 `Mutex`、`RwLock` 或消息传递；只读文本则直接共享即可。

沿着“解析时借用、保存时拥有、多处使用时共享”的顺序选择类型，接口就能说明数据如何流动。任务退出后何时回收资源是下一步要考虑的问题，可接着阅读[Go 流水线的生命周期]({{< ref "/posts/go-cancellable-pipeline" >}})。关于生命周期标注的推导，Rust 官方书籍的[生命周期章节](https://doc.rust-lang.org/book/ch10-03-lifetime-syntax.html)给出了更多例子。
