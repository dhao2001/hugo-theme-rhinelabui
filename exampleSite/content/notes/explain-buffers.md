---
title: "EXPLAIN 的 shared hit 不等于没有 I/O 成本"
date: 2025-07-18T12:10:00+08:00
subtitle: "READ THE BUFFER COUNTERS"
summary: "shared hit 表示命中 PostgreSQL 共享缓冲区，shared read 则不必然等于物理磁盘读取。缓存层次和计数范围决定解释方式。"
tags: ["PostgreSQL", "数据库", "性能"]
categories: ["数据工程"]
clearance: "LEVEL 1"
toc: true
---

## 两层缓存不要混为一谈

`shared hit` 表示所需页已经在 PostgreSQL 共享缓冲区中；`shared read` 表示需要读入共享缓冲区，但底层读取可能命中操作系统页缓存。没有存储层观测时，不能把 read 数直接换算成真实磁盘 IOPS。

```sql
BEGIN;
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, title
FROM archives
WHERE tenant_id = 42
ORDER BY published_at DESC
LIMIT 30;
ROLLBACK;
```

### ANALYZE 会执行语句

对修改语句使用 `EXPLAIN ANALYZE` 时，它会真的执行。事务回滚能撤销许多数据库内变更，但不能保证撤销序列增长或外部副作用，因此不能把 `BEGIN` 加 `ROLLBACK` 当作任意语句的安全沙箱。

## 不要把父子节点简单相加

计划中上层节点的缓冲统计可能包含子节点工作；直接把每一行统计求和会重复计算。分析时先定位负责扫描的节点，再比较过滤行数、循环次数与实际返回数量。

```
观察顺序：查询形状 → 估计行数偏差 → 扫描范围 → 排序与临时文件 → 缓存和 I/O
```

即使命中缓存，访问大量页面仍然消耗 CPU 和内存带宽。[组合索引文章]({{< ref "/posts/postgres-index-design" >}})讨论了怎样先缩小扫描范围，而不是只扩大缓存。
