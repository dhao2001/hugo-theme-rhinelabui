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

## 从列表页需要的结果出发

假设一个档案列表按租户隔离，只显示已发布的文章，并按发布时间倒序翻页。数据库需要先找到指定租户的已发布记录，再按顺序取出下一页。索引设计可以沿着这个读取过程展开，而不是先给每个字段各建一个索引。

下面是翻到下一页时执行的查询。这里假定 `id` 唯一且非空，`published_at` 也非空，类型为 `timestamptz`。

```sql
SELECT id, title, published_at
FROM archives
WHERE tenant_id = 42
  AND status = 'published'
  AND (published_at, id) < (TIMESTAMPTZ '2025-07-01 00:00:00+08', 9001)
ORDER BY published_at DESC, id DESC
LIMIT 30;
```

游标保存上一页最后一条记录的发布时间和 ID。行值比较先比较 `published_at`；时间相同时，再比较 `id`。由于列表按两列降序排列，小于游标的记录正好位于下一页。第一页没有游标，可以去掉这一项条件。

如果只保存时间，相同时间的多条记录就难以完整翻页：用严格小于会跳过剩余的同时间记录，用小于等于又会重复。加入唯一 ID 后，每条记录都有确定的位置。若业务允许空发布时间，则还需要先规定空值排序与游标表示；这里的行值比较不能直接覆盖那种情况。

## 让索引顺序对应读取顺序

针对这条查询，可以建立以下部分覆盖索引：

```sql
CREATE INDEX CONCURRENTLY archives_published_feed_idx
ON archives (tenant_id, published_at DESC, id DESC)
INCLUDE (title)
WHERE status = 'published';
```

`tenant_id` 位于最前面，用等值条件缩小到一个租户。在这个范围内，索引已经按 `published_at DESC, id DESC` 排列，数据库便有机会从游标附近开始顺序读取，凑够 30 条后停止，而不必先收集大量候选行再排序。

`WHERE status = 'published'` 让索引只保存已发布记录。查询固定带有这个条件，未发布记录就无需占用该索引的空间。`title` 放在 `INCLUDE` 中，只携带查询所需的展示字段，不参与索引键的查找和排序。

这几个选择各自服务于查询的一部分。若另一个页面要跨租户按时间排序，最前面的租户分组就不再对应它的读取顺序，应另看那条查询的计划。关于多列 B-tree 如何利用等值与范围条件，可参阅 [PostgreSQL 多列索引文档](https://www.postgresql.org/docs/current/indexes-multicolumn.html)。

## 为什么覆盖字段后仍会访问表

索引包含了返回结果需要的全部字段，数据库就有机会使用 index-only scan。不过 PostgreSQL 还必须判断记录对当前事务是否可见。只有堆页面在可见性映射中被标记为 all-visible 时，才可以省去相应的堆表访问；否则仍需回表检查。

因此，频繁更新的表可能在 index-only scan 中出现不少 `Heap Fetches`。它说明执行过程中仍读取了堆表，不能仅凭计划节点名称判断查询完全没有回表。增加 `INCLUDE` 列也会扩大索引，更新相关字段时需要维护更多数据。标题较长、修改频繁时，这笔成本尤其值得测量。

| 方案 | 能帮助查询的部分 | 需要测量的成本 |
| --- | --- | --- |
| 单列索引 | 单字段过滤，部分查询可组合多个索引 | 组合后可能仍需排序和读取大量行 |
| 组合索引 | 同时匹配过滤与排序 | 索引大小、写入与维护开销 |
| 部分覆盖索引 | 排除无关记录，并携带返回字段 | 谓词匹配、字段宽度与实际回表次数 |

### 用应用实际发送的 SQL 验证

规划器要先证明查询条件满足部分索引的谓词，才能使用它。上面的 SQL 明确写了 `status = 'published'`，证明很直接；如果应用使用 `status = $1`，通用计划必须适用于不同参数值，就无法据此认定所有查询只读取已发布记录。

检查预备语句时，应使用应用真实的参数绑定方式，并区分 custom plan 与 generic plan。只在数据库客户端中运行常量 SQL，可能会漏掉上线后计划不同的原因。

## 用执行计划比较收益

在具有代表性的数据上，为查询加上 `EXPLAIN (ANALYZE, BUFFERS)`。`ANALYZE` 会真正执行查询，所以测试时也要考虑数据规模与运行负载。

先比较估计行数与实际行数，判断统计信息是否反映租户和发布状态的分布；再检查是否出现额外排序、过滤丢弃了多少行，以及 index-only scan 的 `Heap Fetches`。随后记录索引大小、插入与更新延迟，确认列表读取的改善是否值得维护成本。

`CREATE INDEX CONCURRENTLY` 可以在建索引时允许常规写入继续，但它不能放进普通事务块，失败后还可能留下无效索引。迁移工具需要单独处理这类语句，并检查执行结果，具体可接着看[迁移执行器项目记录]({{< ref "/projects/migration-runner" >}})。执行计划中缓存命中与读取计数的含义，见 [BUFFERS 阅读笔记]({{< ref "/notes/explain-buffers" >}})。
