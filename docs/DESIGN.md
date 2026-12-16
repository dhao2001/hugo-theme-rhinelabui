# 设计

将 RhineLabUI（LBEILC，MIT）的三维档案阵列改造为 Hugo 技术博客主题。原项目调研见 `iterations/0001-research.md`，模块接口见 `CONTRACT.md`。

## 目标与优先级

1. 博客阅读优先：保证正文排版、阅读与导航体验，3D 场景不阻塞内容加载。
2. 保留原作的阵列、HUD、开场与抽取动效，尽量沿用原视觉参数。
3. 以 GTX 1060 及以上显卡流畅运行为性能基线，在此前提下提升抗锯齿等画质表现。

## 产品决策

| 议题 | 决策 |
|---|---|
| 页面切换 | PJAX 常驻外壳：canvas 与 HUD 保持挂载，仅替换 `#rl-swap` |
| 文章页 3D | `liveBackground`：`home`（默认，非主页冻结最后一帧或海报）/ `all` / `off` |
| 开场 | 每会话首次访问主页播放一次，可随时跳过；支持 `always` / `off` |
| 品牌 | `params.rhine.brand` 可配置；自定义品牌时开场改用文字渲染 |
| 手机与精简效果 | 加载时按物理屏幕判定一次：`pointer: coarse` 且 `screen` 短边 < 600 px（转屏保持不变）。手机默认启用精简效果（logo 开场、静态海报、默认列表视图），可在设置中切回“完整效果”（切换后重载页面）；平板与桌面启用完整效果，布局随窗口宽度响应 |
| 字体 | 默认使用系统字体：界面采用无衬线黑体（`--rl-font-sans`，配合 `tabular-nums` 对齐数字），正文代码采用等宽字体（`--rl-font-mono`）；字体栈覆盖三大平台中文字体，避免 Windows 回退宋体 |
| 裁减范围 | 音频、360° 查看器、拆解模型 `archive-assembly.glb`、MiSans 字体文件、PWA / Service Worker、壁纸模式 |

## 内容映射

| 原项目 | 主题 |
|---|---|
| 5 列 × 8 份固定档案 | 按 `mainSections` 或 `categories` 分列，文章映射为卡片（9×32 实例池循环复用） |
| `FILE NUMBER: X-001` | 纯视觉档案编号：全站按日期升序生成，front matter `fileNumber` 可覆盖 |
| ACCESS FILE 进入内存详情 | 抽取动画配合 PJAX 跳转至文章 permalink |
| 636 px 纯文本详情面板 | 完整文章阅读页：正文、目录（可选多级编号与标题同步编号）、代码高亮、上下篇 |
| 检索 40 条 / 收藏 | Hugo 0.172 原生分片客户端搜索（支持小节锚点）；localStorage 按页面 `.Path` 本地收藏 |
| 1920×1080 JS 缩放舞台 | HUD 使用 `--rl-u` 缩放，正文使用真实像素 |

## 加载

- 首屏模板仅加载 `shell.js`，`scene.js`（含 three）与 `boot.js` 由 shell 懒加载；非主页默认暂停渲染循环。
- head 内联 558 B 的 `preflight.js`（与 shell 共用 `src/shared/boot-policy.ts`），在需要播放开场时于首帧铺白底并隐藏海报，避免海报闪现。
- 所有 3D 揭示路径统一等待 `waitUntilReady()`，就绪前显示海报或开场画面。
- 精简效果（`.rl-lite`）跳过 `scene.js` 与模型加载，以静态海报作背景并直接展示卡片 HUD。

## 布局、视图切换与滚动条

- **响应式断点**：手机断点为 `max-width: 599px`（竖屏）与 `orientation: landscape` 且 `max-height: 599px`（横屏）；`600–899 px`（含平板竖屏）沿用紧凑 HUD。
- **列表视图**：桌面端背景铺设固定全屏磨砂层（`backdrop-filter` 模糊加半透明纸色，中间近实色并向两侧渐隐露出 3D；不支持 `backdrop-filter` 时回退高不透明度渐变），列表在顶栏与底部控件之间独立滚动（上下边缘渐隐）。移动端以实色纸底铺满内容区，紧接实测顶栏高度并预留底栏空间，视图切换条带与底栏统一采用浅渐变过渡。
- **卡片视图**：窄屏与平板竖屏的 callout 采用底部升起的全宽纸色渐变（保留 `--rl-edge` 边距），标题与摘要各限两行，权限标签并入元信息行。底部控件保持紧凑居中：`.rl-archive-navigation` 的左右箭头固定为 `44 × 44 px`，档案刻度按视口上限（桌面 10 / 宽竖屏 9 / 窄手机 7 / 矮横屏 6）展示，超出上限时在内部横向平滑滚动并叠加边缘渐隐遮罩；切换分类时（包括文章数相同的分类）刻度条整体上翻刷新，切换文章时阅读时长即使同值也触发上翻。桌面大宽屏精确指针下（`≥ 1200×700` 横屏）在 `ARCHIVE / SELECT` 上方展示当前悬停卡片的 `<文件号> / <文章标题>` 翻滚预览（悬停已选卡照常显示，超长省略号截断）。桌面端 `LIST VIEW` 按钮位于 `POWERED BY RHINE LAB` 上方，至少保留 8 px 间距。
- **主题切换渐变**：亮/暗配色切换以共享 `850 ms` smoothstep 时间基同步驱动：3D 阵列从当前聚焦卡起向四周逐张波浪过渡（总时长 `1180 ms`，含背景、雾与光照的 `850 ms` 融合），暂停态路由（标签/归档/关于页及静止文章页）在冻结镜头与物理模拟的前提下通过有界重绘跑完波浪后自动停帧；2D 界面通过私有过渡令牌同步插值全局与文章区配色（及代码块文字/背景），静态海报通过覆盖层交叉淡入淡出。`data-rl-theme` 与 `rl:themechange` 仍按逻辑主题即时触发一次，保证 Mermaid、评论等外部集成离散更新；减少动态模式下立即落地。
- **视图切换（约 0.6 s）**：切到列表时卡片 HUD 淡出下沉，1 px 墨线（左端 6 px 方块）自顶栏下沿扫落磨砂层（手机为实色纸底），列表前几行依次上浮淡入；切回卡片时反向执行并衔接 HUD 分段淡入，中途触发可从当前进度平滑反向。首屏、PJAX 返回与减少动效下直接切换。
- **自绘滚动条**：精确指针设备（`hover: hover` 且 `pointer: fine`）隐藏页面级原生滚动条，改由 shell 在右侧绘制细线滚动条，避免原生滚动条显隐导致视口宽度与 3D 背景抖动。滚动条跟随当前滚动容器（桌面主页列表视图为列表区，其余页面为文档本身），PJAX 返回时同步恢复对应容器的滚动位置；触屏与无 JS 保留原生滚动。

## 渲染管线

composer：`MSAAScenePass → SharedDepthAO → SharedDepthBokeh → [SMAAPass] → OutputPass`（`SMAAPass` 仅在手动选择 `smaa` 时启用且与场景 MSAA 互斥）。`low` 档走 `superPerformance` 直接渲染到 canvas（context `antialias: true`，像素上限 0.92 MP）；其余档位像素上限 8.3 MP。阵列主体采用轻量化 Film 光学模型（`assets/rhine/visit/` 三份资产合计 348 KB gzip，单卡 433 面、单次实例化绘制），抽出卡内部双环沿用轻量 GLB 资产，缺失或加载失败时自动回退标准 PBR 材质。

| 档位 | pixelRatio 上限 | 阴影 | SSAO | 景深 | transmission 基准 | 场景 MSAA |
|---|---|---|---|---|---|---|
| high | 1.5 | 2048 | 32 采样，全分辨率 | 开 | 1 | 4× |
| medium | 1.5 | 1024 | 16 采样，半分辨率 | 关 | 0.75 | 4× |
| low | 1 | 关 | 关 | 关 | 0.5 | 原生 canvas AA |

- **玻璃透射**：three 0.183 的 transmission 由所有透射材质共用一次 opaque capture；设置 `auto|full|half` 直接控制 `renderer.transmissionResolutionScale`（`1` / `0.75` / `0.5`），不再与档位预设二次相乘塌缩，且不触发重编译。
- **MSAA 与可选 SMAA**：默认优先几何 MSAA（仅对 beauty pass 开启多重采样，resolve 后经 `copyTextureToTexture` 写入 composer readBuffer，受 `capabilities.maxSamples` 约束，切换采样数不重编 program）；设置项另保留手动 `smaa` 选项供按需测试；`low` 档保持原生 canvas 抗锯齿。
- **阴影**：显式使用 `PCFShadowMap`（避免首次绘制从弃用的 `PCFSoftShadowMap` 归一触发整套重编）。阴影在实例 caster、选中 / outgoing 卡变换、灯光或画质变化时重绘，idle 节拍下最多每两帧一次。
- **预编译覆盖**：在隔离的离屏目标与临时 AO 上预编译 Film 与标准回退着色器变体，确保运行期跨档位切换与详情抽卡不产生额外编译卡顿，也不污染实时渲染状态。
- **运行时换档**：对冻结的 scene / material 快照（共享 geometry、保留 shader hooks）调用 `compileAsync`，暖机完成后原子切换；克隆材质保留至 dispose、AO pass 按 kernel 缓存，以保住 program 引用。

## 帧节拍

- 每帧插入非阻塞 WebGL2 fence，最多两帧在途（首个有效 live 计时前限一帧），满队列时跳过以防慢 GPU 积压。
- 刷新周期 `r` 取 RAF 间隔的稳健中位数，以整数除数 `k` 配合相位累加器调度；动画按墙钟推进。
- `fps`：`max`（默认，跟随刷新率）或 `60`，确定 `k_cap`。
- GPU-fit：`k = max(k_cap, k_idle, ceil(p75 / (0.85 r)))`，p75 取最近 60 个绘制帧的 GPU 耗时，手动档位同样适用。
- idle：archive 稳定 2 s 后目标 30 fps，`k_idle = round(refreshHz / 30)`；任何交互、主题、resize、模式或设置变化在下一个 RAF 前恢复 active。
- GPU 计时：通过 `EXT_disjoint_timer_query_webgl2` 测整帧耗时（丢弃 disjoint 样本），不支持时用 fence 完成延迟粗估；perf 探针开启时复用分段结果，确保同一时间只有一个活动 query。

## 自动画质（`auto-v2`）

在兼顾中低端核显流畅度与高端独显视觉上限的目标下，自动画质采用“安全冷启动 + 双向迟滞调节”策略：

1. **记忆**：localStorage 按 `rl-quality:v5:<renderer>:<pixelBucket>:<dpr4>` 分键存储（每 0.5 MP 分桶、DPR 按 0.25 分档），命中有效记忆时直接编译、暖机并启用；手动设置项不写入自动记忆。
2. **校准**（`auto` 且无记忆）：从稳妥的 `medium` 起步校准并落位，避免弱核显冷启动时直接陷入长卡顿；随后由运行期调速器按真实负载平滑升降。
3. **双向迟滞调节**：在活动 `archive` 渲染窗口中以 1 s 为统计步长：
   - **降级**：连续 2 个窗口超预算（`p75 > budget` 或 `p95 > 1.25 × budget`）时，按 `capture → DOF → AO → 阴影 → MSAA → scale → low` 每次仅降一项并冷却 2 s；
   - **升档**：连续 10 个活动窗口稳定富裕（`p75 < 0.65 × budget` 且 `p95 < 0.85 × budget`、无显著 GPU 等待）时尝试向上恢复一级并进入 3 s 观察期，观察期超标则回退并冻结升档 30 s；idle 节拍下不触发升档，手动固定项不受覆盖。
4. **尺寸变更原子提交**：运行时 resize（宿主尺寸、画质、分辨率调整）标记 `resizePending`，在下一个通过 GPU 门禁的帧里调用 `setDrawingBufferSize` 改尺寸并立即补画；暂停状态下改设置同样安排替换帧，避免清屏白闪。
5. **手动档位**：固定档位与 100% 分辨率，GPU-fit 节拍调度照常生效。

## 开场与后台准备

开场由 JS 按墙钟逐帧更新 DOM / SVG，主线程同步重活安排在画面静止或低变化窗口执行。时序常量集中在 `src/boot/boot-timing.ts`（25 fps 帧），认证阶段按三屏单行依次切屏（180 帧 / 7.20 s），Logo 外框后段轮廓与 `scan` / `welcome` 沿用原作参考轨迹并整体重映射。

| 时间 s | 应用帧 | 画面 | 后台 |
|---|---|---|---|
| 0.00–2.00 | F0–49 | 居中无限 logo 绘制 | 仅网络预取 scene 源码、模型、Visit 光学资产与 archive |
| 2.00–2.32 | F50–57 | logo 左移、角落品牌进入，认证行暂隐 | — |
| 2.32–4.80 | F58–119 | 第一屏：`ID CONFIRMED` → ` : <operator>` 逐字打字并短停（logo 于 F73 到位） | **F100（4.00 s）** `context`：import scene、创建 renderer、分段 setup、解析模型、分批编译 |
| 4.80–6.56 | F120–163 | 第二屏：切至 `REQUEST RECEIVED` 逐字打字并短停 | — |
| 6.56–9.20 | F164–229 | 第三屏：空切 2 帧后打字 `START PROCESSING` → 逐点 `...` → `SING...` 故障闪动（F222、F228–229） | **F206（8.24 s）** `warm`：基线暖机三帧（文字静止期，逐帧让出） |
| 9.20–12.48 | F230–311 | 扫描（参考帧 F487–568） | 无记忆时校准；**F298（11.92 s）** `settle`（对齐参考帧 F555）：目标暖机 |
| 12.48–16.64 | F312–415 | 欢迎（参考帧 F569–672） | — |
| 16.62 | F415.5 | 请求进入 3D 阵列 | `waitUntilReady()` → `holdIntro()` → 淡出后播放 `F673 → F792`（4.76 s）大寻道动画并收敛至首页预览态 |

- 认证单行固定在舞台 `x = 931`、相对 logo 中线 `y = 531.3` 垂直居中；非默认 `operator` 时整段身份行统一使用实时字体并按剩余舞台宽度（929 px）从左中基准自适应防溢出。
- 跳过或减少动效时三个准备节点立即依次释放；精简效果仅播放 0–2.00 s 的 logo 绘制后直接淡出进入主页（手机端 logo 放大至约屏宽三分之一）。
- `waitUntilReady()` 触发后开启约 2 s 的可选工作期限，到期则放弃测量或切档，直接启用已暖机的基线；基线编译暖机及已启动的目标暖机均会完整结束。
- 大寻道动画（`F673 → F792`）在 `F744–756` 平滑混合进实时交互支架，并在 `F756–792` 直接收敛至首页预览姿态，消除旧版交接重定位跳变。

## 页面切换连续性

- PJAX 替换后等待两次 RAF 让浏览器自然布局（避免读取 `offsetHeight` 触发强制同步重排），再恢复焦点、滚动位置（`behavior: "instant"`）并移除 `.rl-swapping`。
- ResizeObserver 缓存尺寸，在尺寸与 DPR 均未变化时跳过重置 drawing buffer。
- 打开文章后卡面先保持约 3.15 s 不透明，再经约 0.48 s 显影，对应原作解密时间轴（`detail > .78 && lift > 3.3` 起动，参考时码 34.12–38.84，1.5× 速度）。

## 已否决方案

| 方案 | 原因 |
|---|---|
| 廉价不透明玻璃 | 外观割裂；选中卡仍需 capture，省不掉透射 |
| 重型 25 万面双环模型（`visit-rotors.bin`） | 原片建筑展开与 360° 查看专用，加载体积大（5.29 MB）且抽卡帧耗时陡增，博客场景无此需求 |
| SSAO lite / half | 整帧收益 ≤2%，half 还让景深多一次全分辨率深度 |
| SSAO / 顶点 AO 烘焙 | 模型无 UV2、大三角形难以承载接触阴影；波浪中的卡间遮蔽无法静态烘焙 |
| 默认启用 SMAA | 细棱抗锯齿与边缘观感不如几何 MSAA，且额外增加后处理耗时；保留为手动可选项 |
| TAA / 超采样 | 缺乏运动向量易拖影，且填充已是瓶颈 |
| MSAA 共享 resolve 纹理省 copy | 收益 <0.1 ms，且破坏 render target 纹理所有权 |

## 已知问题

- 首次访问（无记忆）时，renderer 创建（180–250 ms）与 `PMREMGenerator.fromScene`（~90 ms）不可拆分，已安排在第一屏 `ID CONFIRMED` 静止停留段（`F100`）；较慢 CPU 上偶发单帧间隔接近 230 ms。
- logo 左移段存在 50–83 ms 长帧且无对应 longtask，来源尚待定位。
- 亮暗主题过渡至中点（~425 ms）时，前景与背景处于相近灰度区，瞬时对比度低于两端稳态（已叠加短暂文字光晕缓解）。
- 双向调速器仅在活动 `archive` 状态下升降档，持续驻留的文章页不会触发运行期降分辨率。

## 验证约定

- 测试与调试统一经 `scripts/run.mjs` 调度，本机显卡参数放在被忽略的 `rhine.local.json`，详细用法与命令见 `docs/TESTING.md`。
- WebGL backbuffer 默认不保留，画面可见性断言通过 compositor 截图验证。
- 修改 `src/` 后通过 `npm run build` 更新 `assets/rhine/js/`，验收与 CI 使用 `npm run build:check` 核对产物一致。
