# 0002 测试与调试管线重构

对应基线：`28dec89`。

## 背景与问题

早期测试与调试依赖 `RL_GPU=1` 环境变量，把“运行意图”“无头 Linux 专用的 ANGLE EGL 参数”和“硬件门禁”绑在一起，跨平台移植与开源协作成本高：

- 公共测试代码硬编码了 `--use-angle=gl-egl` 与 `--ignore-gpu-blocklist`，且只凭环境变量判断是否执行硬件用例，无法识别浏览器静默回退到 SwiftShader 的情况。
- SwiftShader 同样能创建 WebGL2 上下文并可能暴露 `EXT_disjoint_timer_query_webgl2`，仅靠扩展存在性无法证明是真实硬件。
- 手工对比/录屏/性能脚本与自动化测试混放在 `tests/`，共用 `tests/output/` 或 `/tmp/rl-*`，且默认导出原始显卡型号、本机路径与完整 `localStorage`。
- 缺乏对已提交构建产物 `assets/rhine/js/*.js` 与 `src/` 一致性的校验。

## 方案与关键取舍

保持 `node:test` + Playwright + esbuild 栈，不引入额外依赖，重构为统一运行层：

- **配置分层与统一入口**：新增 `scripts/runtime/` 与统一 CLI `scripts/run.mjs`。配置按 `默认配置（defaults.mjs） → 被忽略的 rhine.local.json（附 rhine.local.example.json） → CLI 参数 → 命令约束` 逐层合并。`package.json` 整理为 `test`（自动择优）、`test:gpu`（严格硬件）、`test:cpu`（显式软件）、`test:ci`（CI 软件）、`test:unit`、`test:browser` 及环境诊断 `doctor`。
- **真实能力探测**：浏览器测试启动前执行实际 WebGL2 绘制、`WEBGL_debug_renderer_info` 软硬件分类、异步 GPU timer 查询与 `MAX_SAMPLES` 读取；测试用例经 `tests/capabilities.mjs` 声明需求，软件回退时自动跳过纯硬件用例并汇总报告。
- **跨平台与临时目录隔离**：所有临时 Hugo 构建迁至 `os.tmpdir()` 独立目录，任务结束自动清理；静态服务统一用 `path.posix` 解析挂载路径；Hugo 动态推导主题目录名以兼容 worktree。
- **调试工具统一与默认脱敏**：`compare:aa`、`compare:glass`、`capture:boot`、`capture:toc`、`measure:boot` 与 `posters` / `posters:preview` 统一迁入 `scripts/commands/`。产物写入 `.rhine/artifacts/`，`report.mjs` 默认脱敏显卡型号、驱动、UA、`localStorage` 与本机路径（排查细节时传 `--save-raw`）。`measure:boot` 独立进程预检以隔离冷启动干扰。
- **构建校验**：新增 `npm run build:check`（`scripts/check-build.mjs`），在内存中逐字节比对已提交的四个 JS 产物与源码。
- **隐私清理**：清除了历史文档中的个人设备显卡型号与本机缓存路径，主文档仅保留 GTX 1060 级别的产品性能目标。

## 验证与结果

- `npm run typecheck`、`npm run build:check` 均通过。
- `npm run doctor` 可准确区分硬件模式与 `--no-local` 软件回退模式。
- `npm run test:unit` 53/53 通过（约 1.2 s），全量 `npm test` 170/170 通过；`test:gpu -- --no-local` 与 `measure:boot -- --no-local` 在软件环境下按预期快速失败。
- 所有视觉对比、截图、性能测量与海报预览命令均完成实跑与脱敏抽查。
