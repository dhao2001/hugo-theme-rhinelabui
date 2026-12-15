# 0019 卡片 / 列表视图切换：扫描帘幕

## 问题

桌面点 LIST VIEW / CARD VIEW 时，旧视图直接 `display:none`，没有退场；全屏磨砂瞬间盖上，3D 一下变糊；列表 0.25 s 整块淡入，偏快且没有层次。

## 做法

- 候选方案：A 交叉淡化（0.45 s），B 扫描帘幕。不用左右滑窗，因为 ←→ 已用于换列，方向含义会冲突。先实现 B，用户看过后确认保留。
- 切到列表，全程约 0.6 s：卡片 HUD 180 ms 淡出并下沉 6 px；50 ms 起，1 px 墨线（左端 6 px 方块）从顶栏下沿向下扫，350 ms 扫完，扫过处落下磨砂；260 ms 起，可见的前 8 项各自上浮 8 px 淡入，间隔 35 ms。
- 切回卡片：列表 150 ms 淡出，墨线自下而上收起磨砂，卡片 HUD 在 150 ms 时接原有的分段淡入。
- 帘幕进度是注册的 CSS 属性 `--rl-view-reveal`，墨线和磨砂裁切都由它驱动。用 transition 实现，中途再按会从当前进度反向。
- 状态立即切换：点击后 `.rl-listview`、按钮文字、ARIA、键盘行为和滚动对象马上指向新视图。过渡期间旧视图只保留画面，设 `inert`、`aria-hidden`，不接收指针。`data-rl-view-change="list|card"` 只在过渡期间存在，600 ms 后或被打断时移除，替代原来的 `.rl-view-changing`。
- 手机流程相同，帘幕用纸色实底。首屏、PJAX 返回、开场期间和减少动效时不播放。
- 卡片视图静止时移除磨砂层（`display:none`），不只是裁成零高度，避免 3D 上常驻一层 `backdrop-filter` 合成。
- 没有卡片 HUD 可显示时（无 WebGL、加载失败、`liveBackground="off"`）隐藏 LIST VIEW 按钮。

实现：`src/shell/view-transition.ts`，`assets/rhine/css/{home,transitions}.css`，`src/shell/settings.ts`。

## 验证

- `npm run test:gpu` 147/147，新增 `tests/view-switch.test.mjs`（23 项）：两个方向的时间轴与清理时刻（实测 600–611 ms）、打断时从当前进度反向（0.94 处反向，墨线 248→910→248 px）、立即切换的状态与 ARIA、旧视图 `inert`、首屏 / 返回 / 减少动效不播放、无卡片时隐藏按钮。
- 静止画面像素不变量 36/36 与 0018 一致：桌面与手机的暗 / 亮卡片、列表。
- 性能（本地硬件渲染环境，1920×1080 high，场景持续运行，连续切换）：过渡期间最长帧间隔 48.9 ms（静止列表 42.7 ms），无超过 50 ms 的帧；场景保持 30 fps。
- 观感由用户在实机上确认。
