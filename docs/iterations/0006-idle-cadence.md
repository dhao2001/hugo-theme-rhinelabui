# 0006 待机波浪降频与按需阴影（`51ca48d`）

目标：降低主页静置波浪的 GPU 工作量，不改材质、AO、波浪参数和任何 authored 时序。

## 待机节拍

- archive 稳定（无 intro / 抽取 / 拖动 / 脉冲 / 轨道速度，相机和 hover 收敛）且无输入满 2 s 后，目标 30 fps：`k_idle = round(refreshHz / 30)`，再与 cap、GPU-fit 的 `k` 取最大。60 / 120 / 144 / 165 / 170 / 240 Hz 对应 k = 2 / 4 / 5 / 6 / 6 / 8。`max` 只约束活动状态。
- pointermove 在事件到达时就清除稳定计时，不等 hover raycast；wheel、键盘、拖动、主题、resize、模式、设置变化同样。下一个 RAF 即恢复 active。
- 隐藏 / 暂停不累计稳定时间；关闭波浪（含减少动效）时沿用静止画面复用，不进入 idle 节拍。

## 按需阴影

- 复用实例矩阵的实际更新范围和 shadow coverage 数量判断 caster 是否变化，再比较选中 / outgoing 卡的根变换、灯光矩阵和阴影视锥；画质变化、context restore 显式标脏。
- dirty 保留到实际执行阴影为止；idle 下每两个绘制帧最多消费一次，active 不节流。有未消费的阴影时不复用旧画面，避免停在过期阴影上。
- 只改材质或贴图不重绘阴影。

## 验证

单元测试覆盖各刷新率映射、2 s 边界、输入后下一帧恢复、关闭波浪、idle 不放宽 GPU-fit。浏览器 smoke 用合成 60 Hz RAF：idle 1 s 绘制 30 帧、阴影 15 次；静止且只刷新标签贴图时阴影 0 次。
