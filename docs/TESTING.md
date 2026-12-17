# 测试与调试指南

项目基于 `node:test`、Playwright 与 esbuild 构建开发管线，所有测试、环境诊断、视觉对比、性能测量与海报生成统一通过 `scripts/run.mjs` 调度，共享 `scripts/runtime/`，将仓库默认配置与本机硬件适配分离。

## 环境与自检

| 工具 | 适用范围 |
|---|---|
| Node.js（支持原生 TS 导入） | 所有开发脚本与 `test:unit` |
| Hugo（≥ 0.172.0 标准版） | 示例站、原生客户端搜索、站点集成测试、视觉对比与海报 |
| Playwright Chromium（锁定版本） | 浏览器测试、对比、性能测量与海报 |
| `ffmpeg` | 海报生成（PNG 转 WebP） |

安装依赖后运行 `npm run doctor` 检查工具链与渲染能力：

```sh
npm ci
npm run doctor
```

常用参数：`--no-local`（跳过本机配置）、`--renderer=hardware|software`、`--verbose`（输出原始渲染器信息）、`--json`。

## 运行测试

| 命令 | 说明 |
|---|---|
| `npm test` | 优先硬件 GPU，不可用时自动回退 SwiftShader |
| `npm run test:gpu` | 严格硬件验收，非硬件环境直接报错退出 |
| `npm run test:cpu` | 显式软件渲染（SwiftShader） |
| `npm run test:ci` | 跳过本机配置的软件渲染模式（CI 用） |
| `npm run test:unit` | 纯逻辑与运行层单测（约 1 秒） |
| `npm run test:browser` | 仅运行浏览器与站点测试 |

筛选与调试参数通过 `--` 透传：

```sh
npm run test:gpu -- --file=smoke            # 按文件名子串筛选
npm run test:gpu -- --grep="quality"        # 按用例名称正则筛选
npm run test:gpu -- --headed --file=smoke   # 可视化浏览器排查
npm run test:gpu -- --no-local
npm test -- --concurrency=2 --timeout=120000
```

### 能力探测

浏览器测试启动前会创建 WebGL2 上下文并探测四项能力：最小绘制校验、`WEBGL_debug_renderer_info` 软硬件分类、`EXT_disjoint_timer_query_webgl2` 异步查询实测与 `MAX_SAMPLES`。SwiftShader 同样支持 WebGL2 且可能暴露有效的 timer 扩展，因此必须结合 renderer 分类判断真实硬件。

测试通过 `tests/capabilities.mjs` 声明能力需求（`hardware`、`gpuTimer`）：软件回退模式下，纯硬件用例会在初始化前直接跳过并在运行摘要中列出；MSAA 用例按设备 `MAX_SAMPLES` 对齐预期。

## 本机配置分层

配置按以下顺序合并并校验：

1. 仓库默认：`scripts/runtime/defaults.mjs`
2. 本机覆盖：`rhine.local.json`（Git 忽略，可选；`--no-local` 或 `--ci` 时跳过）
3. CLI 参数：`--renderer`、`--headed`、`--concurrency`、`--timeout`
4. 命令约束：如 `test:gpu` 与 `measure:boot` 强制要求真实硬件

多数桌面环境开箱即用。若机器需要额外的 Chromium 参数（例如无显示器 Linux 主机需通过 ANGLE EGL 访问 GPU），参考 `rhine.local.example.json` 创建 `rhine.local.json`：

```json
{
  "renderers": {
    "hardware": {
      "extraArgs": ["--use-angle=gl-egl"]
    }
  }
}
```

其中 `extraArgs` 追加到默认参数之后，`args` 整体替换对应模式的默认参数。

## 视觉对比、性能测量与海报

以下工具自动在系统临时目录构建站点（结束时清理），将留存产物输出到 `.rhine/artifacts/<UTC时间>-<任务>-*/`（历史 `tests/output/` 中的人工资料保留原样）：

| 命令 | 用途 | 常用参数 |
|---|---|---|
| `npm run compare:aa` | 抗锯齿 off / 2× / 4× 同相位对比与放大裁剪 | `--scenes=...` `--modes=off,2x,4x` `--motion-frames=8` `--no-quality-switch` `--compose-only --input=<dir>` `--resume --out=<dir>` `--renderer=...` `--save-raw` |
| `npm run compare:glass` | 玻璃透射 full / half 对比 | `--scenes=...` `--modes=full,half` `--resume --out=<dir>` `--renderer=...` `--save-raw` |
| `npm run capture:boot` | 开场关键帧 PNG、contact sheet 与 `boot.webm` | `--out=<dir>` `--renderer=...` |
| `npm run capture:toc` | 多级目录编号多视口与明暗截图 | `--out=<dir>` `--renderer=...` |
| `npm run measure:boot` | 开场长任务、rAF 与准备步骤时间线 | `--site=<dir>` `--source=src` `--intro` `--gl-calls` `--memory=<file>` `--out=<dir>` `--save-raw` |
| `npm run posters:preview` | 预览生成全套 12 张 1080p/4K 暗/亮海报（主页 + 文章横/竖屏）到 `.rhine/artifacts/` | `--out=<dir>` `--renderer=...` |
| `npm run posters` | 生成并校验全套 12 张海报后原子替换 `static/rhine/poster-*.webp` | `--renderer=...` |

- **续跑与重合成**：向已有 `--out` 目录续跑时传 `--resume`，或使用 `--compose-only --input=<dir>`；脚本会校验 `manifest.json` 确认环境与 bundle 版本一致。
- **报告脱敏**：默认生成的 `manifest.json` 与 `summary.json` 会隐去显卡型号、驱动、UA、`localStorage` 与本机路径；需要完整原始数据时传 `--save-raw`，原始文件另存至同目录 `raw/` 下。
- **冷启动测量隔离**：`measure:boot` 强制要求真实硬件渲染与 GPU timer；能力预检在独立浏览器完成后即关闭，随后另启新进程采样并复核有效计时样本，减少预检对冷启动的影响。

## 构建校验与 CI

`npm run watch` 会输出未压缩且带 inline sourcemap 的开发产物到 `assets/rhine/js/`；提交或发布前执行 `npm run build`，并通过 `npm run build:check` 在内存中逐字节核对四个已提交产物（`shell.js`、`scene.js`、`boot.js`、`preflight.js`）与源码一致。

推荐的 CI 流程：

```sh
npm ci
npm run typecheck
npm run build:check
npm run test:unit
npm run test:ci
```

## 旧命令对照

| 旧用法 | 新用法 |
|---|---|
| `npm test`（原固定 SwiftShader） | `npm run test:cpu` 或 `npm run test:ci` |
| `RL_GPU=1 npm test` / 旧 `test:gpu` | `npm test`（自动）或 `npm run test:gpu`（严格硬件） |
| `RL_GPU=1 node tests/aa-compare.mjs` + `RL_COMPARE_*` | `npm run compare:aa -- --scenes=... --modes=...` |
| `RL_GPU=1 node tests/glass-compare.mjs` + `RL_COMPARE_*` | `npm run compare:glass -- --scenes=... --modes=...` |
| `RL_GPU=1 node tests/boot-captures.mjs` | `npm run capture:boot` |
| `RL_TOC_CAPTURE=1 node --test tests/toc.test.mjs` | `npm run capture:toc` |
| `RL_GPU=1 node tests/boot-prepare-measure.mjs` | `npm run measure:boot` |
| `RL_GPU=1 npm run posters` | `npm run posters:preview` / `npm run posters` |
