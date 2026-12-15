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
- **卡片视图**：窄屏与平板竖屏的 callout 采用底部升起的全宽纸色渐变（保留 `--rl-edge` 边距），标题与摘要各限两行，权限标签并入元信息行，底部控件收为“档案刻度 + 计数与列切换”两行（触控目标 ≥ 44 px）。档案刻度溢出时先按比例收紧间距，仍超出再横向滚动（隐藏滚动条并在溢出侧渐隐，保持选中项可见）。桌面端 `LIST VIEW` 按钮位于 `POWERED BY RHINE LAB` 上方，至少保留 8 px 间距。
- **视图切换（约 0.6 s）**：切到列表时卡片 HUD 淡出下沉，1 px 墨线（左端 6 px 方块）自顶栏下沿扫落磨砂层（手机为实色纸底），列表前几行依次上浮淡入；切回卡片时反向执行并衔接 HUD 分段淡入，中途触发可从当前进度平滑反向。首屏、PJAX 返回与减少动效下直接切换。
- **自绘滚动条**：精确指针设备（`hover: hover` 且 `pointer: fine`）隐藏页面级原生滚动条，改由 shell 在右侧绘制细线滚动条，避免原生滚动条显隐导致视口宽度与 3D 背景抖动。滚动条跟随当前滚动容器（桌面主页列表视图为列表区，其余页面为文档本身），PJAX 返回时同步恢复对应容器的滚动位置；触屏与无 JS 保留原生滚动。

## 渲染管线

composer：`MSAAScenePass → SharedDepthAO → SharedDepthBokeh → OutputPass`。`low` 档走 `superPerformance` 直接渲染到 canvas（context `antialias: true`，像素上限 0.92 MP）；其余档位像素上限 8.3 MP。

| 档位 | pixelRatio 上限 | 阴影 | SSAO | 景深 | transmission 基准 | 场景 MSAA |
|---|---|---|---|---|---|---|
| high | 1.5 | 2048 | 32 采样，全分辨率 | 开 | 1 | 4× |
| medium | 1.5 | 1024 | 16 采样，半分辨率 | 关 | 0.75 | 4× |
| low | 1 | 关 | 关 | 关 | 0.5 | 原生 canvas AA |

- **玻璃透射**：three 0.183 的 transmission 由所有透射材质共用一次 opaque capture；设置 `auto|full|half` 调整 `renderer.transmissionResolutionScale`（档位基准 × 1 或 0.5），不触发重编译。
- **MSAA**：仅对 beauty pass 开启多重采样，resolve 后经 `copyTextureToTexture` 写入 composer readBuffer，保持 AO / Bokeh 与透射路径不变。采样数受 `capabilities.maxSamples` 限制，切换采样数不重编 program；`low` 档保持原生 canvas 抗锯齿。
- **阴影**：显式使用 `PCFShadowMap`（three 首次绘制会把弃用的 `PCFSoftShadowMap` 归一成 `PCFShadowMap`，若按前者预编译会在首帧整套重编）。阴影在实例 caster、选中 / outgoing 卡变换、灯光或画质变化时重绘，idle 节拍下最多每两帧一次。
- **预编译覆盖**：high / medium 预编译适用的 composer 输出变体；opaque DoubleSide 玻璃显式预编译 linear capture 的 BackSide 变体（three 的 `compile` 仅自动覆盖 transparent DoubleSide）。
- **运行时换档**：对冻结的 scene / material 快照（共享 geometry、保留 shader hooks）调用 `compileAsync`，同步恢复 live 配置后再等待，编译暖机完成后切换；克隆材质保留至 dispose、AO pass 按 kernel 缓存，以保住 program 引用。

## 帧节拍

- 每帧插入非阻塞 WebGL2 fence，最多两帧在途（首个有效 live 计时前限一帧），满队列时跳过以防慢 GPU 积压。
- 刷新周期 `r` 取 RAF 间隔的稳健中位数，以整数除数 `k` 配合相位累加器调度；动画按墙钟推进。
- `fps`：`max`（默认，跟随刷新率）或 `60`，确定 `k_cap`。
- GPU-fit：`k = max(k_cap, k_idle, ceil(p75 / (0.85 r)))`，p75 取最近 60 个绘制帧的 GPU 耗时，手动档位同样适用。
- idle：archive 稳定 2 s 后目标 30 fps，`k_idle = round(refreshHz / 30)`；任何交互、主题、resize、模式或设置变化在下一个 RAF 前恢复 active。
- GPU 计时：通过 `EXT_disjoint_timer_query_webgl2` 测整帧耗时（丢弃 disjoint 样本），不支持时用 fence 完成延迟粗估；perf 探针开启时复用分段结果，确保同一时间只有一个活动 query。

## 自动画质

大寻道 intro 是全流程最重的画面，因此在开场期间隐藏测量定档后锁定，运行中不做常规升降档：

1. **记忆**：localStorage 按 `UNMASKED_RENDERER` 分键存储 schema v4 `{level, scale, capture}`，命中有效记忆时直接编译、暖机并锁定；手动档位不写入记忆，切回 `auto` 沿用当前状态。
2. **校准**（`auto` 且无记忆）：从 high / 100% / 完整 capture 起测，隐藏渲染 intro 的 26.4 / 26.7 / 27.0 s 三个重时刻（light 主题，各 3 帧丢首帧），取 p75 与固定预算 14.17 ms（`0.85 × 1000/60`）比较，依次尝试半 capture → 按 `sqrt(预算/实测)` 下调分辨率（0.6–1）→ 最多降一档，选定后先编译暖机再启用（选帧依据见 0013）。
3. **运行时兜底**：intro 期间不采样；在可见的 archive 静止状态下，独立 5 s 墙钟窗口的 GPU p75 持续 5 s 超过 `1.5 × 0.85 × r × max(k_cap, idle ? k_idle : 1)` 时将分辨率下调 0.08（下限 0.6），冷却 1 s 后重新累计并写回记忆。预算排除 GPU-fit 的 `k`，以免同一份 p75 使条件永不成立。
4. **尺寸变更原子提交**：运行时 resize（宿主尺寸、画质、兜底）标记 `resizePending`，在下一个通过 GPU 门禁的帧里改尺寸并立即补画；暂停状态下改画质同样安排替换帧（`setPixelRatio` 会清空 drawing buffer，需补画以防留白，见 0012）。
5. **手动档位**：固定档位与 100% 分辨率，GPU-fit 节拍调度照常生效。

## 开场与后台准备

开场由 JS 按墙钟逐帧更新 DOM / SVG。主线程长任务会直接引起跳帧，因此同步重活安排在画面静止或低变化窗口执行；时序常量集中在 `src/boot/boot-timing.ts`（25 fps 帧），scan / welcome 曲线沿用原作参考帧并整体平移。

| 时间 s | 画面 | 后台 |
|---|---|---|
| 0–2.00 | 无限 logo 绘制 | 仅下载 scene 源码、模型 bytes、archive |
| 2.00–2.92 | logo 左移，ID CONFIRMED 右移淡入（共用角落品牌 23 帧曲线） | — |
| 2.96–3.68 | 姓名逐字 | — |
| **3.68** | 姓名完成，静止至 4.16 | `context`：import scene、创建 renderer、分 8 段 setup、解析模型、分批编译 |
| 4.16 / 5.16 | REQUEST RECEIVED / START PROCESSING 原位闪烁（复用 `databaseBlinkOpacity`，+9 帧定住） | — |
| 5.52–5.84 | 三个点 | — |
| **6.08** | 静止至 6.72 首个 SING 乱码帧 | `warm`：基线暖机三帧（dark entry / light seek / 当前主题 detail），逐帧让出 |
| 7.04 | 扫描 | 无记忆时校准 |
| **9.76** | 扫描参考帧 555 后的低变化段 | `settle`：校准改变配置时的目标暖机 |
| 10.32 | 欢迎 | — |
| 14.46 | 进入阵列 | `waitUntilReady()` |

- 认证三行固定在相对 logo 中线 y=531.3 的 -36 / 0 / 36 px 处。
- 跳过或减少动效时三个准备节点立即依次释放；精简效果仅播放 0–2.00 s 的 logo 绘制后直接淡出进入主页（手机端 logo 放大至约屏宽三分之一）。
- `waitUntilReady()` 触发后开启约 2 s 的可选工作期限，到期则放弃测量或切档，直接启用已暖机的基线；基线编译暖机及已启动的目标暖机均会完整结束。
- intro 交接时 cinematic 与 live 共用 `columnCamera.value` 作横向原点，settling 波浪沿用 `scanTime`（0010）。

## 页面切换连续性

- PJAX 替换后等待两次 RAF 让浏览器自然布局（避免读取 `offsetHeight` 触发强制同步重排），再恢复焦点、滚动位置（`behavior: "instant"`）并移除 `.rl-swapping`。
- ResizeObserver 缓存尺寸，在尺寸与 DPR 均未变化时跳过重置 drawing buffer。
- 打开文章后卡面先保持约 3.15 s 不透明，再经约 0.48 s 显影，对应原作解密时间轴（`detail > .78 && lift > 3.3` 起动，参考时码 34.12–38.84，1.5× 速度）。

## 已否决方案

| 方案 | 原因 |
|---|---|
| 廉价不透明玻璃 | 外观割裂；选中卡仍需 capture，省不掉透射 |
| 低精度模型（LOD） | 桌面独显实测三角形减 46–58%，scene 时间不变：瓶颈在填充与后处理 |
| SSAO lite / half | 整帧收益 ≤2%，half 还让景深多一次全分辨率深度 |
| SSAO / 顶点 AO 烘焙 | 模型无 UV2、大三角形难以承载接触阴影；波浪中的卡间遮蔽无法静态烘焙 |
| SMAA | 运动细棱与 off 观感接近，且额外耗时 1.13 ms |
| TAA / 超采样 | 缺乏运动向量易拖影，且填充已是瓶颈 |
| 运行时常规升降档 | 在最重的 intro 之后降档收益有限，延迟提交易引发卡顿或空白画面 |
| MSAA 共享 resolve 纹理省 copy | 收益 <0.1 ms，且破坏 render target 纹理所有权 |

## 已知问题

- 首次访问（无记忆）时，扫描阶段仍有两次同步绘制：约 7.1 s 的校准帧（~60 ms）和约 9.8 s 的目标暖机（~105 ms），可能轻微跳帧；首次定档约 8.3 s 完成，晚于扫描开始。
- renderer 创建（180–250 ms）和 `PMREMGenerator.fromScene`（~90 ms）不可拆，放在 3.68–4.16 s 的静止窗；较慢 CPU 可能压进 REQUEST 闪烁。
- `KHR_parallel_shader_compile` 可用时，首个编译快照提交仍有 35–70 ms 同步段；暖机后 program 数仍会从 39 增至 43，首次绘制有少量编译未被覆盖。
- logo 左移段存在 50–83 ms 长帧且无对应 longtask，来源尚待定位。
- intro 交接后仍有轻微位移，线索为 `index.ts` 中 `previewAim` 仍使用固定 `settlingWave(0, 26.56)`。
- 中端参考显卡在 1920×1080 high 下可能超出 14.17 ms 预算，自动定档会退到半 capture 或略降分辨率；透射与 SSAO 是后续优化重点。
- 兜底逻辑仅在 archive settled 状态生效，文章页长时间过载不会触发降分辨率。

## 验证约定

- 测试与调试统一经 `scripts/run.mjs` 调度，本机显卡参数放在被忽略的 `rhine.local.json`，详细用法与命令见 `docs/TESTING.md`。
- WebGL backbuffer 默认不保留，画面可见性断言通过 compositor 截图验证。
- 修改 `src/` 后通过 `npm run build` 更新 `assets/rhine/js/`，验收与 CI 使用 `npm run build:check` 核对产物一致。
