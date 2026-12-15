# 0001 原项目调研（2026-10-19）

对象：`~/workspace/RhineUI/RhineLabUI`，Vite + TypeScript + Three.js 单页应用，无框架、无路由。下面只记移植需要的事实，行号以当时源码为准。

## 结构

- `index.html` 只有 `#viewport > #stage`；HUD 由 `src/main.ts`（67 KB）的模板字符串生成，main 同时管 DOM、模式、数据、快捷键、弹窗和 RAF。
- 模式只在内存中：`boot | archive | detail` 加弹窗。没有 URL 状态，返回键不能关闭详情。
- 1920×1080 舞台由 JS `transform: scale` 缩放，`body { overflow: hidden }`。

## 3D 场景（`src/scene.ts`）

- 真实 WebGLRenderer，不是预渲染。`PerspectiveCamera(34, 16/9, 5, 300)`，FOV 很小，模拟长焦。
- `archive-cassette.glb` 的可见表面各建一个 `InstancedMesh`，共 9 × 32 = 288 格，共享 `instanceMatrix`；5 列 × 8 份档案在实例池上循环映射。行距 0.62，列距 5.2。
- 材质：带 transmission 的 `MeshPhysicalMaterial`，`appearance.ts`、`glass-reveal.ts`、`internal-optics.ts`、`theme-material.ts` 注入 shader。
- 后处理：`RenderPass → SharedDepthAO → SharedDepthBokeh → SMAAPass → OutputPass`；`superPerformance` 绕过 composer 直接渲染。
- 动效：选中抬升 0.4、详情抽取 4.05、波浪、弹簧阻尼（`motion.ts`），解密曲线（`decryption.ts`）。
- 交互：键盘 `←→↑↓ Enter / Esc`；canvas hover raycast、点击选中、拖动带惯性吸附、滚轮翻档；鼠标视差 ±0.12。
- 详情的拆解模型 `archive-assembly.glb` 和 360° 查看器另开一个 WebGL context。

## 开场

DOM + SVG，由 `boot-motion.ts` 的 25 fps 轨道驱动。参考视频时间（app 时间 = 视频 − 5 s）：

| 视频 s | 阶段 |
|---|---|
| 6.8–9.12 | ACCESS PERMISSION REQUIRED |
| 9.12–11.12 | RHINE·LAB logo 绘制 |
| 11.12–19.48 | 身份认证文字 |
| 19.48–22.76 | 扫描环 |
| 22.76–26.92 | 欢迎页、白场 |
| ≥26.9 | 阵列淡入 |

## 内容与资源

- `content/archives.json` 在构建时打包进 JS：固定 5 类 × 8 条，纯文本字段。
- 运行时资源：两个 GLB 共 6.6 MB；MiSans 分片 webfont 约 19.7 MB；音频约 2.9 MB；PWA 离线包约 34 MiB。
- 字体、音频路径是根绝对路径，子路径部署会失效。Service Worker 的导航回退会劫持多页站点。

## 许可

- 作者代码、模型、文档为 MIT（LBEILC），再分发需保留版权声明。
- 不在 MIT 内：明日方舟 / Rhine Lab 的名称、标志、原 PV 及其音频；MiSans、Novecento、Rolling Number、Three.js 各按其许可。开场字形 SVG 由 Novecento 描边而来。

## 移植结论

- 保留：`ArchiveScene`、阵列导航、材质、后处理、解密、开场、HUD、主题、检索、收藏。
- 重做：内容来自 Hugo 页面（数量可变）；详情改成可链接的阅读页；加 PJAX 路由；HUD 不再依赖 JS 缩放舞台；快捷键只在主页生效。
- 删除：PWA、音频、壁纸模式、360° 查看器、`archive-assembly.glb`、MiSans、review / dev URL 参数。
- 风险：GPU 负载重（transmission、SSAO、景深、阴影、288 个实例）；开场长；视觉 IP 属于非官方同人。
