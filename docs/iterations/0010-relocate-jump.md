# 0010 开场交接时的镜头跳变（`dc8f14b`）

## 现象

用户录像 `tests/output/screenrec_relocate_crash.mkv` 在 5.488 → 5.504 s 阵列与选中卡一起横跳，随后约 0.5 s 缓回。

## 根因

`src/scene/index.ts` 的 `drawFrame → update`，intro 到 5.1 s 交接给 live 时两个状态不连续：

1. **横向原点**：cinematic 分支已把 `columnCamera.value` 设为选中卡的 `chosen.x`，绘制却用 `trackX = 0`；live 第一帧才改用真实值。默认第一列 x = -10.4，阵列横跳 10.4 单位，相机再按阻尼追回。原项目默认 lane 2 的 x 恰好为 0，所以看不出。
2. **波浪时钟**：cinematic 的 `settlingWave` 用当前 shot（约 27 s），live 跳回固定的 26.56 s，卡片再上跳约 8 px。

调用记录确认跳变帧没有 select、setMode、resize 或换档，唯一变化是 cinematic 结束。

## 修复

- `trackX = this.columnCamera.value`，cinematic 与 live 共用。
- cinematic 基准 aim 同步减去 `trackX`，保留原开场构图。
- live 的 `settlingWave(distance, this.scanTime)` 沿用连续时钟。

没有加相机平滑、时间窗或特判。交接帧卡片世界位移 10.40 → 0.0009，投影位移 781.8 → 0.9 px（1920×1080）。

## 回归

`tests/relocate-jump.test.mjs`：真实开场路径，固定场景时钟，选中非零横移的第一列，逐帧跨过交接，要求卡片世界位移 < 0.01、投影位移 < 2 px。

## 残留

用户反馈交接后仍有一次小位移，不突兀。线索：`previewAim` 仍用固定的 `settlingWave(0, 26.56)`。
