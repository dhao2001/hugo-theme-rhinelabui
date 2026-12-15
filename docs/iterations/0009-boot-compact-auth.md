# 0009 紧凑开场认证（`3613dbc`、`4350f81`）

认证三行的布局与动画已被 0015 替换（固定位置 + 闪烁），时间也在 0015 前移了 0.52 s。本记录保留结构性改动。

## 改动

- 删除原作的 ACCESS PERMISSION REQUIRED 页，步骤、DOM、CSS、字形全部移除，不留开关。app 时钟从 logo 绘制开始计 0。
- 原作逐页清空的认证改成与 logo 垂直居中的三行列表：`ID CONFIRMED : <operator>`、`REQUEST RECEIVED`、`START PROCESSING`，每行带方形项目符号。
- logo 左移与 ID CONFIRMED 右移同时开始，共用角落品牌第一行的 23 帧衰减曲线。两块起始位置相交，所以位移前 28% 认证文字透明，28–40% 淡入，不遮字、不压 logo。原作 logo 在认证前预先左移的动作删除。
- 姓名逐字约 18 帧；点号每 4 帧一个；保留点号起点后 +30 / +36 / +37 帧的 `SING...` 乱码帧，+38 帧切扫描。
- 扫描和欢迎的参考曲线不重新拟合，经阶段映射整体平移。开场从约 20.15 s 缩短到约 15 s。
- 时序常量集中在 `src/boot/boot-timing.ts`（25 fps 帧）。
- 当时的追加方式：新行从右侧 234 px 滑入，已有行上移半个行距。用户先否决了淡入 + 6 px 下滑（"简陋"），滑入版本后又被 0015 替换。

## 验证工具

- `tests/boot.test.mjs`：时间表、曲线、文字、项目符号槽位（x = 931）、跳过 / 取消 / 减少动效的门禁。
- `node tests/boot-captures.mjs` 在 `/tmp/rl-boot/` 生成关键帧 PNG、contact sheet、`measurements.json` 和完整录像。时钟注入只在 `tests/boot-harness.mjs`，生产 bundle 不暴露。
