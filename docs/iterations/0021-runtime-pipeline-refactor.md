# 0021 测试与调试管线重构：配置分层、能力探测与产物脱敏

## 问题

- `RL_GPU=1` 把运行意图、无显示器 Linux 专用的 ANGLE EGL 参数以及硬件测试门禁绑在一起：公共代码硬编码了 `--use-angle=gl-egl` 与 `--ignore-gpu-blocklist`，换到其他操作系统或桌面环境容易失效；测试仅凭环境变量决定是否运行硬件用例，也无法察觉浏览器静默回退到 SwiftShader。
- 实测发现 SwiftShader 同样能通过基础 WebGL2 创建并暴露 `EXT_disjoint_timer_query_webgl2`，仅检查扩展存在无法证明真实硬件。
- 视觉对比、录屏、性能测量等手工脚本与自动化测试混放在 `tests/` 下，使用含义冲突的 `RL_COMPARE_*` 环境变量和共享输出目录（`tests/output/site`、`/tmp/rl-*`），容易互相覆盖，且默认直接导出原始显卡名、本机路径与完整 `localStorage`。
- 存在跨平台和构建漂移问题：POSIX 环境变量语法、URL 路径调用系统 `path.normalize()` 导致 Windows 子路径挂载失效、固定 `--theme hugo-theme-rhinelabui` 无法兼容改名目录或 worktree，以及缺少对已提交 `assets/rhine/js/` 的一致性检查。
- 历史文档和迭代记录中混入了个人开发与测试设备的显卡型号。

## 做法

保持 `node:test + Playwright + esbuild` 技术栈，分两阶段完成基础设施与文档重构：

- **配置分层与统一入口**：新增 `scripts/runtime/`（`defaults`、`config`、`gpu`、`browser`、`paths`、`site`、`artifacts`、`process`）和统一 CLI `scripts/run.mjs`。配置按“公共默认 → 被忽略的 `rhine.local.json` → CLI 参数 → 命令约束”逐层合并校验；无显示器 Linux 所需的 `--use-angle=gl-egl` 移出仓库，改为本地 `rhine.local.json` 配置（附通用模板 `rhine.local.example.json`）。`package.json` 整理为 `test`（auto，优先硬件并自动回退软件）、`test:gpu`、`test:cpu`、`test:ci`、`test:unit`、`test:browser` 及环境诊断 `doctor`。
- **真实能力探测与测试隔离**：启动浏览器时通过实际 WebGL2 绘制、`WEBGL_debug_renderer_info` 分类、异步 GPU timer 查询及 `MAX_SAMPLES` 读取生成能力快照；测试通过 `tests/capabilities.mjs` 声明所需能力，取代对 `RL_GPU` 的依赖，`antialias-render` 按设备实际采样上限与 timer 可用性执行断言。所有临时 Hugo 构建迁至 `os.tmpdir()` 独立目录，静态服务改用 `path.posix` 解析挂载路径，Hugo 命令改为动态推导主题目录名；顺带修复软件渲染下暴露的开场假时钟未暂停和搜索弹窗退场竞态两处测试时序问题。
- **调试工具统一与默认脱敏**：将 `aa-compare`、`glass-compare`、`boot-captures`、`boot-prepare-measure` 及 TOC 截图统一迁入 `scripts/commands/`（插桩逻辑独立到 `scripts/instrumentation/boot-prepare.mjs`），以作用域明确的 CLI 参数替代 `RL_COMPARE_*` 与 `RL_TOC_CAPTURE`。产物按次写入 `.rhine/artifacts/`，`scripts/runtime/report.mjs` 默认生成脱敏的 `manifest.json` 与 `summary.json`，原始数据需通过 `--save-raw` 另存 `raw/`。`measure:boot` 强制预检硬件渲染与 GPU timer，并使用独立浏览器进程做预检以减少冷启动干扰。`scripts/posters.mjs` 解除对 `tests/harness.mjs` 的反向依赖，拆为默认预览（`posters:preview`）和双图校验后替换（`posters`）。
- **构建校验与运行层单测**：`scripts/build.mjs` 导出正式构建配置，新增 `scripts/check-build.mjs`（`npm run build:check`）在内存中逐字节核对四个已提交 JS 产物与当前源码一致。新增 6 组运行层单元测试（配置、GPU 分类、路径、临时目录、脱敏报告、插桩锚点）纳入 `npm run test:unit`。
- **文档整理与隐私匿名化**：新增 `docs/TESTING.md`，同步更新 `README.md`、`AGENTS.md` 与 `docs/DESIGN.md`（保留公开的 GTX 1060 级别产品目标，移出个人参考设备实测），并匿名化历史迭代记录中的个人显卡型号与本地缓存路径。

## 验证

- `npm run typecheck` 通过；`npm run build:check` 核对四个已提交产物逐字节一致。
- `npm run doctor` 在本机硬件配置下识别为硬件渲染且 `performance suite: available`；加 `--no-local` 时透明回退软件渲染，`hardware` 与 `performance` 套件均显示 `unavailable`。
- `npm run test:unit` 53/53 通过（约 1.2 秒）；完整 `npm test` 170/170 全部通过，运行后系统临时目录无残留。
- `npm run test:gpu -- --no-local` 与 `npm run measure:boot -- --no-local` 在软件环境下均按预期快速失败（退出码 1）；`RL_GPU=1 npm run test:cpu -- --file=quality-memory` 保持软件模式并跳过纯硬件用例。
- `compare:aa`、`compare:glass`、`capture:boot`、`capture:toc`、`measure:boot`、`posters:preview` 全部完成真实运行验证，抽查默认 `manifest.json` / `summary.json` 确认已完成脱敏；历史 `tests/output/` 与正式海报文件保持原样。
