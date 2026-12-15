# 0005 页面切换的可见断层（2026-10-22，`aebe2f9`）

## 首屏海报闪现

服务端渲染的海报和 HUD 立即可见，而开场 DOM 要等 shell 和 boot 动态加载后才出现，于是先闪一下海报。

做法：新增无依赖的 `src/shared/boot-policy.ts`（会话 key、开场判定、减少动效判定），shell 和 head 内联的 `preflight.js`（558 B）共用。需要播放开场时 preflight 加 `.rl-boot-pending`，首帧铺白底并隐藏海报、HUD、正文；boot DOM 接管后移除。不播放开场、无 JS 时照常显示服务端内容。

回归：暂停 shell 下载，在 `first-paint` 回调里检查白底且海报 / 正文不可见。

## PJAX 强制布局与黑帧

- router 替换 DOM 后立即读 `offsetHeight`，用户 trace 中这次强制布局 53 ms。改为写入后等两次 RAF 再恢复焦点和滚动。
- 黑帧：ResizeObserver 无条件 `setPixelRatio / setSize`，清空了 drawing buffer，而节拍门禁不保证同一帧有新画面。改为只缓存尺寸并标记 pending，在下一个可提交的 GPU 帧里 resize 并立即绘制；尺寸不变不重设。没有用 `preserveDrawingBuffer`。

回归：CDP screencast 逐帧采样 home → post 的阵列区域亮度和空间方差，不允许空帧。不能读 canvas 像素判断，backbuffer 不保留。

## 文章打开后卡面停留约 1.45 s

不是加载等待，是原作的解密时间轴：`detail > .78 && lift > 3.3` 起动，参考时码 34.12–38.84 保持不透明，38.84–39.56 变清晰，1.5× 速度，即约 3.15 s 不透明加 0.48 s 揭示。相机在不透明阶段已基本到位，所以末段看似停住。保留原时间轴，加了确定性单元测试。
