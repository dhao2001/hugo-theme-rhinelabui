# 0004 帧节拍、GPU 实测画质与准备流水线（2026-10-20 / 22）

运行时的升降档逻辑已被 0013 的「定档后锁定」取代；帧节拍和准备流水线仍是现行设计。

## 问题

- 高刷新率独显（170 Hz）：每帧只允许一帧在途，约一半 RAF 在等 GPU，连续跳 1–5 次刷新，节拍不均。trace 显示 3D 新帧约 83 张/s，原项目约 169 张/s。
- 旧 `auto` 按 CPU 核数和 DPR 选档，与 GPU 能力无关。

## 帧节拍（现行）

- 最多两帧 fence 在途，满了才跳帧。
- RAF 间隔中位数估计刷新周期，整数除数 `k` 加相位累加器调度，动画按墙钟。
- `fps`：`max`（默认）/ `60`。`k = max(k_cap, ceil(p75 / (0.85 r)))`，手动档位也适用。
- GPU 计时用 `EXT_disjoint_timer_query_webgl2`，不支持时用 fence 延迟粗估。

## 第一版的失败（`2173c24`）

高刷新率独显实测为负优化：最终落到 low / 0.76，program 数从 32–40 涨到 79，首帧前一个 2014 ms 的长任务，进入阵列后连续 169–917 ms 的长帧。

- 停顿来自 ANGLE D3D11 在 CPU 上同步编译 / link shader，不是 GPU 过载，所以 GPU 时间很低、风扇也安静。
- 首个冷编译帧被当作超预算，校准把 medium 误判为 low。
- low 改变阴影、材质和 AO，整个 program 集合失效；换档后没有暖机，intro 中每张卡首次绘制时继续编译。
- 错误的 low 结果写进 localStorage，下次访问还在。
- 170 Hz 下默认 60 上限强制 `k=3`（56.7 fps）。

## 准备流水线（1b，`f63cccf`，现行）

1. mount 在模型加载后返回 controller，异步 prepare，不阻塞开场。
2. `compileAsync` 覆盖实际用到的卡片、选中、detail、主题、阴影和后处理变体。显式用 `PCFShadowMap`（three 会在首个阴影帧把 `PCFSoftShadowMap` 归一过去，按旧值预编译会多出 36 个 program）；opaque DoubleSide 玻璃要显式预编译 BackSide capture 变体。
3. 真实尺寸、透明度 0 暖机三帧：dark entry、light seek、当前主题 detail，完成纹理上传和渲染目标分配。
4. 之后才测量；编译、暖机和 program 数增长的帧不计入。需要换档时先编译、暖机目标档，一次 prepare 最多两档。
5. `waitUntilReady()` 是揭示门禁：约 2 s 可选工作期限，基线编译 + 暖机不可跳过。
6. 运行时换档用冻结的 scene / material 快照调用 `compileAsync`，同步恢复 live 配置后再等待，避免 three 的 `material.currentProgram` 被 live render 覆盖。
7. `fps` 默认改为 `max`；画质预算固定 14.17 ms，与刷新率无关。

## 结果

实测结果：高配独显保持 high / 100%，中端独显达到 90% 以上分辨率比例。
