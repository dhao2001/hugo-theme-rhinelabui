# 开发、测试与调试指南

项目基于 `node:test`、Playwright 与 esbuild 构建开发管线。所有测试、环境诊断、视觉对比、性能测量与海报生成均通过 `scripts/run.mjs` 统一调度，共享 `scripts/runtime/`，将仓库默认配置与本机硬件参数解耦。

## 环境准备

| 工具 | 用途 |
|---|---|
| Node.js（支持原生 TS 导入） | 所有开发脚本与纯逻辑单元测试 |
| Hugo（`≥ 0.172.0`，标准版） | 示例站预览、原生客户端搜索、站点集成测试与视觉工具 |
| Playwright Chromium（锁定版本） | 浏览器测试、视觉对比、性能测量与海报生成 |
| `ffmpeg` | 海报生成（PNG 转 WebP） |

安装依赖并运行环境自检：

```sh
npm ci
npm run doctor
```

`doctor` 常用参数：`--no-local`（跳过本机配置）、`--renderer=hardware|software`、`--verbose`（输出原始渲染器信息）、`--json`。

## 日常开发流程

1. 修改 `src/` 下的 TypeScript 代码时，启动监听构建或手动打包：
   ```sh
   npm run watch   # 开发模式：未压缩 + inline sourcemap
   npm run build   # 正式构建：更新已提交的 assets/rhine/js/*.js
   ```
2. 启动示例站预览（`http://127.0.0.1:1313/`）：
   ```sh
   npm run site
   ```
3. 提交前做类型检查、产物一致性校验与测试：
   ```sh
   npm run typecheck
   npm run build:check
   npm run test:unit
   npm test
   ```

> **提示**：`npm run watch` 会向 `assets/rhine/js/` 写入未压缩的开发产物，提交前务必执行一次 `npm run build` 并用 `npm run build:check` 校验一致。

## 运行测试

| 命令 | 行为 |
|---|---|
| `npm test` | 自动择优：优先使用硬件 GPU，不可用时回退 SwiftShader 并在摘要中标注跳过项 |
| `npm run test:gpu` | 严格硬件模式：非真实硬件直接报错退出 |
| `npm run test:cpu` | 显式软件模式（SwiftShader），不受本机硬件配置影响 |
| `npm run test:ci` | 跳过本机配置的软件模式，供 CI 使用 |
| `npm run test:unit` | 纯逻辑与运行层单元测试（不启动浏览器和 Hugo，约 1 秒） |
| `npm run test:browser` | 仅运行浏览器与站点集成测试 |

筛选与调试参数通过 `--` 透传给测试运行器：

```sh
npm run test:gpu -- --file=smoke            # 按文件名子串筛选
npm run test:gpu -- --grep="quality"        # 按用例名称正则筛选
npm run test:gpu -- --headed --file=smoke   # 显示浏览器窗口排查
npm run test:gpu -- --no-local              # 忽略 rhine.local.json
npm test -- --concurrency=2 --timeout=120000
```

### 能力探测

浏览器测试启动前会实际创建 WebGL2 上下文并探测四项能力：最小绘制校验、`WEBGL_debug_renderer_info` 软硬件分类、`EXT_disjoint_timer_query_webgl2` 异步查询实测与 `MAX_SAMPLES`。由于 SwiftShader 也能创建 WebGL2 上下文并可能暴露计时扩展，判定真实硬件时必须结合 renderer 分类。

测试用例通过 `tests/capabilities.mjs` 声明所需能力（如 `hardware`、`gpuTimer`）。在软件回退模式下，需要硬件的用例会在启动前自动跳过并汇总展示；MSAA 相关用例按设备 `MAX_SAMPLES` 动态对齐预期。

## 本机配置分层

运行配置按以下顺序合并并校验：

1. 仓库默认：`scripts/runtime/defaults.mjs`
2. 本机覆盖：`rhine.local.json`（可选，Git 忽略；`--no-local` 或 `--ci` 时跳过）
3. CLI 参数：`--renderer`、`--headed`、`--concurrency`、`--timeout`
4. 命令约束：如 `test:gpu` 与 `measure:boot` 强制要求真实硬件

多数桌面环境开箱即用。若无显示器 Linux 等环境需要额外 Chromium 参数（例如通过 ANGLE EGL 访问 GPU），可参考 `rhine.local.example.json` 创建 `rhine.local.json`：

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

## 视觉对比、性能测量与海报工具

以下工具均在系统临时目录自动构建示例站（结束时清理），留存产物写入 `.rhine/artifacts/<UTC时间>-<任务>-*/`：

| 命令 | 用途 | 常用参数 |
|---|---|---|
| `npm run compare:aa` | 抗锯齿 `off` / `2x` / `4x` 同相位对比与放大裁剪 | `--scenes=...` `--modes=off,2x,4x` `--motion-frames=8` `--no-quality-switch` `--compose-only --input=<dir>` `--resume --out=<dir>` `--renderer=...` `--save-raw` |
| `npm run compare:glass` | 玻璃透射 `full` / `half` 对比 | `--scenes=...` `--modes=full,half` `--resume --out=<dir>` `--renderer=...` `--save-raw` |
| `npm run capture:boot` | 开场关键帧截图、contact sheet 与 `boot.webm` | `--out=<dir>` `--renderer=...` |
| `npm run capture:toc` | 多级目录编号的多视口与明暗主题截图 | `--out=<dir>` `--renderer=...` |
| `npm run measure:boot` | 开场长任务、rAF 与后台准备时间线 | `--site=<dir>` `--source=src` `--intro` `--gl-calls` `--memory=<file>` `--out=<dir>` `--save-raw` |
| `npm run posters:preview` | 预览生成全套 12 张 1080p / 4K 海报到 `.rhine/artifacts/` | `--out=<dir>` `--renderer=...` |
| `npm run posters` | 生成并校验全套 12 张海报后原子替换 `static/rhine/poster-*.webp` | `--renderer=...` |

说明：

- **续跑与重合成**：向已有 `--out` 目录续跑传 `--resume`，仅重合成传 `--compose-only --input=<dir>`；脚本会校验 `manifest.json` 中的环境与 bundle 版本。
- **报告脱敏**：默认生成的 `manifest.json` 与 `summary.json` 会隐去显卡型号、驱动、UA、`localStorage` 与本机路径；如需完整原始数据请传 `--save-raw`（另存至同目录 `raw/`）。
- **冷启动测量隔离**：`measure:boot` 强制要求真实硬件与 GPU timer；能力预检在独立浏览器进程中完成并关闭，随后新启进程采样以减少对冷启动的干扰。

## 常见问题排查

- **`build:check` 失败**：通常是因为改了 `src/` 忘记 `npm run build`，或仍留着 `npm run watch` 生成的带 sourcemap 产物；执行 `npm run build` 后重试。
- **`test:gpu` 报错退出**：先运行 `npm run doctor -- --verbose` 查看实际渲染器分类与 WebGL2 探测结果；若在无头环境，检查是否需要配置 `rhine.local.json`。
- **浏览器测试跑了旧页面逻辑**：站点测试读取已提交的 `assets/rhine/js/*.js`，请先执行 `npm run build`。
- **Hugo 搜索或构建报错**：确认本机安装的是 Hugo `≥ 0.172.0` 标准版。

## CI 推荐流程

```sh
npm ci
npm run typecheck
npm run build:check
npm run test:unit
npm run test:ci
```

## 示例站 CI 与 GitHub Pages

`.github/workflows/pages.yml` 独立于上面的开发测试流程，直接使用 Git 中的 JavaScript 产物，无需安装 Node.js。推送到 `ci`、`dev`、`main`，向 `main` 提交 PR，或手动触发工作流时，都会构建并检查根路径和项目子路径。只有推送到 `main` 或在 `main` 手动执行时，工作流才会读取 Pages 地址、重新构建并检查正式站点，随后上传该目录并部署到 `github-pages` 环境。仓库 Settings → Pages 的 Source 需选择 GitHub Actions。

升级时修改工作流的 `HUGO_VERSION`。Linux amd64 安装脚本通过 GitHub Release API 精确匹配标准版压缩包，读取 `digest` 并在解压前校验 SHA-256。查询失败、缺失摘要、校验失败或版本不符均会停止构建。工作流用内置令牌查询 API，本地可用 `GH_TOKEN` 提高请求额度。

已安装相应 Hugo 和 Python 3.9+ 时，在主题仓库根目录复现路径检查：

```bash
out=$(mktemp -d)
for path in root project; do
  base=https://example.org/
  if [ "$path" = project ]; then base="${base}hugo-theme-rhinelabui/"; fi
  hugo --source exampleSite --themesDir "$PWD/.." --theme "${PWD##*/}" \
    --environment production --baseURL "$base" --destination "$out/$path" &&
    python3 scripts/ci/check-site.py "$out/$path" "$base" || break
done
```

检查脚本只依赖 Python 标准库。它校验示例站的 HTML 引用、运行时配置、模型和海报、档案记录、搜索分片、RSS、Sitemap 与 robots.txt。脚本不请求外链，也不执行浏览器交互。首次部署后仍需在线验证开场、3D 场景、搜索、换页和移动端回退。
