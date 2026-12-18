---
title: "怎样读懂 EXPLAIN 的缓冲区计数"
date: 2025-07-18T12:10:00+08:00
subtitle: "READ THE BUFFER COUNTERS"
summary: "从共享缓冲区、操作系统页缓存和计划节点的统计范围，理解 PostgreSQL 缓冲计数，并找到页面访问量的来源。"
tags: ["PostgreSQL", "数据库", "性能"]
categories: ["数据工程"]
clearance: "LEVEL 1"
toc: true
---

## 先看页面从哪里来

查询变慢时，`EXPLAIN (ANALYZE, BUFFERS)` 可以把执行时间和页面访问放在同一份计划里观察。假设档案列表按租户筛选，再按发布时间取最近的记录，可以先检查这条查询：

```sql {title="查看查询实际执行与缓冲区访问"}
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, title
FROM archives
WHERE tenant_id = 42
ORDER BY published_at DESC
LIMIT 30;
```

其中，`ANALYZE` 让查询真正运行，计划因而包含实际行数、循环次数和耗时；`BUFFERS` 补充它访问了多少缓冲块。阅读这些计数时，先区分 PostgreSQL 共享缓冲区与操作系统页缓存：数据可能已经在数据库进程可直接使用的缓冲区里，也可能还需要通过文件读取进入这层缓冲区。

| 计数 | 表示的访问 |
| --- | --- |
| `shared hit` | 所需块已经在 PostgreSQL 共享缓冲区中 |
| `shared read` | 所需块需要读入共享缓冲区，读取可能命中操作系统页缓存 |
| `temp read` / `temp written` | 排序、哈希等操作使用临时文件时的块读写 |

这些数字统计的是访问次数，同一个块被重复访问时会重复计数。`shared read` 也不能直接换算成物理磁盘 IOPS：一次文件读取究竟由内存还是存储设备满足，需要结合系统 I/O 指标判断。即使全部是 `shared hit`，查找缓冲块、检查元组可见性和计算过滤条件仍要消耗 CPU，反复扫描大量缓存页也会占用内存带宽。

## 沿着计划找到访问量的来源

先从顶层节点了解整条查询的缓冲访问量，再向下寻找扫描和排序发生的位置。上层节点的缓冲统计包含子节点的工作，把每一行都相加会重复计算。比较两个计划时，应选相同的节点范围，并留意缓冲计数与按循环平均展示的实际行数、时间采用了不同的统计口径。

如果最后只返回少量记录，扫描节点却访问了大量页面，可以继续看过滤掉多少行、估计行数是否偏离实际，以及是否先扫描再排序。访问范围缩小后，缓存命中和真实读取通常都能随之减少。[PostgreSQL 组合索引设计]({{< relref "/posts/postgres-index-design" >}})沿着这条列表查询，说明过滤与排序如何共同决定索引顺序。

{{< notice type="warn" title="ANALYZE 会执行语句" >}}
对 `UPDATE`、`DELETE` 等修改语句使用 `EXPLAIN ANALYZE` 时，修改也会执行。事务回滚可以撤销事务内的数据变更，但序列增长和外部副作用可能保留。检查写入计划前，先确认语句会触发哪些操作，并选择合适的测试数据与环境。
{{< /notice >}}
