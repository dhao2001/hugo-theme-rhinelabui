# 0014 认证阶段的准备窗口（`1096bce`）

## 问题

0013 之后 logo 不卡了，但 logo 左移和 ID CONFIRMED（2.00–2.92 s）、姓名输入明显卡顿。

## 做法

把准备拆成三个节点，由 boot 在画面静止的时刻释放（`BOOT_PREPARE_FRAMES`，从时序常量推导，不用定时器）：

| 节点 | 当时时间 | 画面 | 释放的工作 |
|---|---|---|---|
| `context` | 姓名完成（3.68 s） | 静止至下一行出现 | import scene、创建 renderer、setup、解析模型、编译 |
| `warm` | 三个点出齐后 | 静止至首个乱码帧 | 基线暖机三帧 |
| `settle` | 扫描参考帧 555 | 主环缓慢收敛，不是静止 | 校准改变配置时的目标暖机 |

- 删除外壳额外的 WebGL 能力探针，由实际 renderer 创建判定 WebGL2。
- renderer 之外的 setup 分 8 段（quality、renderer 配置、lighting、composer、AO、Bokeh、bindings、probe），段间让帧；模型逐 mesh 构建、编译逐快照提交、暖机逐帧绘制，GPU drain 用非阻塞轮询。
- 有记忆时不校准，也不等 `settle`。
- 生产 User Timing 增加 setup、compile submit、每张暖机 / 测量帧的 draw 与 drain 标记。

## 结果

logo 左移 + ID CONFIRMED 段，发布 bundle，硬件 GPU：

| | 空存储 改前 → 改后 | 有记忆 改前 → 改后 |
|---|---:|---:|
| 长任务 | 589 ms → 0 | 330 ms → 0 |
| 帧间隔 p95 | 349.9 → 16.8 ms | 116.6 → 16.8 ms |
| 最长帧 | 349.9 → 83.3 ms | 316.7 → 66.8 ms |
| scene ready | 5.41 → 10.57 s | 3.73 → 6.97 s |

## 不可拆的同步任务

| 任务 | 时长 | 位置 |
|---|---:|---|
| renderer 创建 | 180–250 ms | 姓名完成后的静止段 |
| `PMREMGenerator.fromScene`（lighting） | 70–95 ms | 同上 |
| 首个编译快照提交 | 35–70 ms | 同上；`KHR_parallel_shader_compile` 可用也有同步段，原生 `linkProgram` 等单次调用都 < 1 ms，未能定位到具体调用 |
| 基线暖机 entry / seek 帧 | 160–200 / 63–80 ms | 三个点出齐后的静止段 |
| 首次访问校准帧 | ~58 ms（偶发） | 扫描开始后 |
| 首次访问目标暖机 entry 帧 | 102–108 ms | 扫描低变化段 |

PMREM 是 three 的同步公共 API，要拆需改 three 内部。最后两项落在扫描动画里，首次访问可能轻微跳帧。首次访问定档约 8.3 s 完成，晚于扫描开始；把基线暖机让给静止窗，代价就是这一点。

split 段剩余的 83 / 67 ms 长帧没有对应长任务，来源未知。

## 测试

`tests/boot-prepare.test.mjs`：三个节点各释放一次、落在对应阶段；`context` 前只下载；跳过 / 减少动效同步释放；中途跳过；cancel 释放等待但不揭示过期页面。
