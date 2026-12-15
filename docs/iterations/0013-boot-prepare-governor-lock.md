# 0013 准备推迟到 logo 之后，自动画质定档后锁定（`a32e45d`）

## 问题

1. 开场 logo 动画（0–2 s）明显卡顿，而 logo 本身渲染很轻。
2. 大寻道 intro 结束、进入呼吸波浪后，自动画质还会降档。

## 原因

- 场景在开场 DOM 创建约 2 帧后就开始挂载，WebGL 探针、renderer、模型解析、编译、暖机、测量全部在主线程和 logo 重叠。开场按墙钟逐帧写 DOM，长任务直接造成跳帧。改前 logo 内 4 个长任务共 855 ms：外壳 WebGL 能力探针 279 ms、renderer 创建 + setup 322 ms，其余是暖机。
- 运行时 governor 在 intro 期间持续采样并提出降级，但要等画面"稳定"才提交；intro 一结束就稳定了，积压的降级正好落在呼吸阶段。idle 30 fps 时预算仍按 14.17 ms 判断。原本最重的就是 intro，能跑完它就不该再降。

## 做法

**准备时机**：boot 在 logo 结束（2 s）调用 `onPrepare`，之前 shell 只下载 scene 源码、模型 bytes、archive；模型 bytes 经 `SceneOptions.modelData` 交给 `GLTFLoader.parseAsync`。各步骤间让出一帧。跳过 / 减少动效立即释放，无开场不等待。（节点在 0014 细分为三个。）

**校准帧**：在 high / 完整 capture / 4× MSAA 下扫描真实 cinematic（21.9–27.0 s，每 0.3 s），GPU p75 从 10.4 ms 爬升到 26.4–27.0 s 的平台约 17.7 ms，明暗主题差 < 0.04 ms。原来测的静态 seek 帧（26.8 s，lift 0.4）只有约 17.2 ms。改为测 26.4 / 26.7 / 27.0 s 三个 light 主题 shot，每个 3 帧丢首帧，取 p75，预算仍 14.17 ms。

**锁定**：校准后锁定 level / scale / capture。删除常规降级、全部升档、capture 恢复和 pending 提交。intro 期间不采样。

**兜底**：只在可见、运行中的 archive settled 状态判断。独立 5 s 墙钟窗口，GPU p75 持续 5 s 超过 `1.5 × 0.85 × r × max(k_cap, idle ? k_idle : 1)` 时降 0.08 分辨率（下限 0.6），不动档位和 capture，冷却 1 s。预算用目标节拍而不是实际 `k`：GPU-fit 的 `k` 由同一份 p75 推出，套进去后条件永远不成立。idle 下阈值约 42 ms。

**记忆**：schema v4。有效记忆直接编译、暖机并锁定，跳过测量；v3 作废。手动档位不写记忆，切回 auto 沿用当前状态。

## 结果

1920×1080，auto，空存储，完整开场，硬件 GPU：

| | 改前 | 改后 |
|---|---:|---:|
| logo 内长任务 | 4 次 / 855 ms | 0 |
| logo 帧间隔 p95 | 100 ms | 16.8 ms |
| logo 最长帧 | 316.6 ms | 50 ms |
| scene ready | 2.55 s | 5.18 s |

用户确认 logo 不再卡、呼吸阶段不再降档。长任务移到了认证阶段：renderer + setup 约 305 ms、首轮暖机 207 ms，导致 ID CONFIRMED 段卡顿，在 0014 处理。

## 测试与工具

- `tests/boot-prepare.test.mjs`：准备步骤顺序与节点。
- `tests/quality-memory.test.mjs`：v4 记忆跳过校准、v3 作废、intro 期间的 GPU 结果不影响状态。
- `tests/quality-governor.test.mjs`：兜底的触发、不触发与冷却。
- `RL_GPU=1 node tests/boot-prepare-measure.mjs --out=/tmp/…`：开场长任务、LoAF、rAF 与 User Timing，按开场阶段分桶。`--source=src` 做逐步骤归因，`--intro` 重扫 cinematic 耗时，`--memory=<boot.json>` 模拟有记忆访问。
