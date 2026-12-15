# 0015 认证三行固定位置与电子屏闪烁（`34d1eb6`、`6b3a6d5`）

## 改动

用户认为右侧滑入缺乏科技感，与整体不搭。

- 三行固定在原先全部出现后的位置：相对 logo 中线 y = 531.3 偏移 -36 / 0 / 36 px。ID CONFIRMED 一出现就在第一行，后两行位置先空着，不再把已有行顶上去。
- REQUEST RECEIVED、START PROCESSING 改为原位闪烁出现。直接复用开场最后一屏 INTERNAL DATABASE 的显隐轨道（参考帧 626 起），提取为 `boot-tracks.ts::databaseBlinkOpacity`，三处共用：

  | 相对帧 | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 起 |
  |---|---|---|---|---|---|---|---|---|---|---|
  | 透明度 | 1 | 1 | 0 | 0 | 1 | 0 | 1 | 1 | 0 | 1 |

- 删除 `shiftFrames`、行上移计算、`lineTravel` 和这两行的 `slideIn`；角落品牌的滑入保留。
- 保留 ID CONFIRMED 跟随 logo 的左滑入场、姓名逐字、三个点、SING 乱码帧。

## 节奏微调

用户觉得姓名打完到 REQUEST 出现慢了一拍。`requestGapFrames` 25 → 12（0.48 s），之后所有时间整体前移 0.52 s，内部间隔不变：

| 事件 | 秒 |
|---|---:|
| 姓名完成 / `context` | 3.68 |
| REQUEST 出现 → 定住 | 4.16 → 4.52 |
| START 出现 → 定住 | 5.16 → 5.52 |
| 三个点 | 5.52 / 5.68 / 5.84 |
| `warm` | 6.08 |
| SING 乱码帧 | 6.72 / 6.96 / 7.00 |
| 扫描 / `settle` / 欢迎 | 7.04 / 9.76 / 10.32 |
| 进入阵列 | 14.46 |

间隔缩短后，`context` 释放的 renderer 创建和 lighting 必须在 REQUEST 闪烁前结束。硬件 GPU 实测：空存储时 lighting 在 REQUEST 前 75 ms 结束，有记忆时提前 142 ms；logo 左移、姓名、两次闪烁期间均无长任务。ready 为 10.07 / 6.44 s。CPU 更慢的机器可能不够，届时把 gap 加回一两帧。

## 测试与截图

- `tests/boot.test.mjs`：三行位置从出现到开场结束不变；两行透明度逐帧与 INTERNAL DATABASE 一致，并单独断言原始显隐序列；默认字形和文字回退的槽位（x = 931）。
- `tests/boot-prepare.test.mjs`：`context` / `warm` 窗口内认证文字、logo、品牌状态不变。
- 截图、测量和测试的时间都从 `boot-timing.ts` 推导，不再写死秒数。
- `RL_GPU=1 node tests/boot-captures.mjs` 额外生成 `/tmp/rl-boot/auth-blink-contact-sheet.png`（两行闪烁的明暗帧和三个点完成帧）。
