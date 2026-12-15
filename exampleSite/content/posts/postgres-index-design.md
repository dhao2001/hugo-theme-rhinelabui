---
title: "PostgreSQL 组合索引应该从查询形状开始设计"
date: 2025-07-04T11:25:00+08:00
subtitle: "INDEX THE QUERY SHAPE"
summary: "等值过滤、排序与分页共同决定组合索引的顺序。用执行计划验证假设，同时把写入成本、可见性映射和统计信息纳入判断。"
tags: ["PostgreSQL", "性能", "数据库"]
categories: ["数据工程"]
clearance: "LEVEL 2"
toc: true
---

## 先固定一条查询

假设档案表按租户隔离，列表只显示已发布文章，并按发布时间倒序分页。仅给每个字段分别建索引，不一定能避免排序或扫描大量候选行。

```sql
CREATE INDEX CONCURRENTLY archives_published_feed_idx
ON archives (tenant_id, published_at DESC, id DESC)
INCLUDE (title)
WHERE status = 'published';

SELECT id, title, published_at
FROM archives
WHERE tenant_id = 42
  AND status = 'published'
  AND (published_at, id) < (TIMESTAMPTZ '2025-07-01 00:00:00+08', 9001)
ORDER BY published_at DESC, id DESC
LIMIT 30;
```

### 把并列值也纳入游标

只用 `published_at` 分页会在时间相同的行之间产生不明确边界。加入唯一的 `id`，并让游标条件、排序与索引顺序一致，才能得到稳定的后续页。这里假定 `published_at` 非空；允许空值时需要另行规定排序与游标编码。

## 索引覆盖不是免费午餐

`INCLUDE` 列可以支持 index-only scan，但是否需要访问堆表，仍取决于可见性映射等条件。频繁更新的表，即使查询字段都在索引中，也可能产生大量 heap fetch。

| 方案 | 读取收益 | 写入代价 | 容易遗漏的前提 |
| --- | --- | --- | --- |
| 单列索引 | 改善单字段过滤 | 每次写入维护一个结构 | 可能仍需排序 |
| 组合索引 | 同时匹配过滤与顺序 | 更宽的索引与维护成本 | 需要匹配查询形状 |
| 部分覆盖索引 | 缩小候选集合并携带展示字段 | 更新相关列时维护更复杂 | 查询必须能蕴含部分索引条件 |

### 不要忽略参数化计划

部分索引要求规划器证明查询条件蕴含索引谓词。若把 `status` 写成参数，在某些通用计划场景下规划器无法证明参数恒等于 `published`，就可能不使用该索引。需要结合实际预备语句和计划模式观察，不能只在手写常量 SQL 上确认。

## 评估步骤

1. 收集具有代表性的数据分布，而不仅是表大小。
2. 用 `EXPLAIN (ANALYZE, BUFFERS)` 比较估计与实际行数。
3. 检查排序、过滤丢弃行和 heap fetch。
4. 观察写入延迟、索引大小与维护时间。

`CREATE INDEX CONCURRENTLY` 不能放在普通事务块中，失败后还可能留下无效索引。迁移流程必须显式处理这条边界，详见[迁移执行器项目记录]({{< ref "/projects/migration-runner" >}})。执行计划中的缓存数字则另见[BUFFERS 阅读笔记]({{< ref "/notes/explain-buffers" >}})。
