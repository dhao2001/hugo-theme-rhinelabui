# hugo-theme-rhinelabui

将 [RhineLabUI](../RhineLabUI)（LBEILC，MIT）的三维档案阵列界面改造为 Hugo 技术博客主题。

## 仓库结构

| 路径 | 内容 |
|---|---|
| `src/shared/contract.ts` | 跨 bundle 共享的类型接口 |
| `src/shell/` | 常驻外壳：PJAX、HUD、检索/收藏/设置、快捷键 → `assets/rhine/js/shell.js` |
| `src/scene/` | Three.js 阵列场景 → `assets/rhine/js/scene.js` |
| `src/boot/` | 开场序列 → `assets/rhine/js/boot.js` |
| `assets/rhine/js/` | esbuild 产物，随仓库提交（由 `npm run build` 生成，勿手改） |
| `assets/rhine/css/` | 样式文件，由 Hugo 拼接并加指纹 |
| `layouts/` | Hugo 新模板系统（`home.html`、`page.html`、`_partials/` 等） |
| `static/rhine/` | 3D 模型与静态海报 |
| `exampleSite/` | 示例与测试站 |
| `scripts/` | 构建脚本、统一 CLI（`run.mjs`）、运行层（`runtime/`）、调试命令（`commands/`）与插桩模块（`instrumentation/`） |
| `tests/` | 单元测试与 Playwright 集成测试 |
| `rhine.local.example.json` | 本机运行配置模板（本机覆盖写入被忽略的 `rhine.local.json`） |
| `docs/` | `DESIGN.md` 设计决策、`CONTRACT.md` 模块契约、`TESTING.md` 测试指南、`iterations/` 迭代记录 |

## 常用命令

- `npm run build` / `npm run build:check` / `npm run watch`：打包 TS、核对已提交产物一致性、开发监听。
- `npm run typecheck`：TypeScript 类型检查。
- `npm run site` / `npm run site:build`：启动（`http://127.0.0.1:1313/`）或构建示例站。
- `npm run doctor`：检查工具链与渲染能力（支持 `--no-local`、`--verbose`、`--json`）。
- `npm test` / `test:gpu` / `test:cpu` / `test:ci` / `test:unit`：分别为自动择优、严格硬件、显式软件、CI 软件和纯逻辑测试。日常复用当前锁定 Playwright 版本对应的已有 Chromium，本机显卡参数放在被忽略的 `rhine.local.json`。
- `compare:aa` / `compare:glass` / `capture:boot` / `capture:toc` / `measure:boot` / `posters:preview` / `posters`：视觉对比、性能测量与海报生成，详见 `docs/TESTING.md`。

## 工作原则

- 改动前先读 `docs/DESIGN.md` 和 `docs/CONTRACT.md`，按契约的文件归属修改；跨模块变更同步更新契约。
- 博客实用性优先于视觉还原度：保障正文阅读与导航体验，3D 场景不阻塞内容加载。
- 尽量保留原项目的视觉参数与动效；已裁减模块（壁纸、音频、360° 查看器、PWA）保持彻底移除。
- 保持最小依赖（确需新增时先说明理由），默认使用系统字体。
- 站内 URL 统一经 Hugo `relURL` / `RelPermalink` 生成，兼容子路径部署。
- 协作分工：子代理负责代码实现、测试验证与汇报；git 操作和文档（`docs/`、`README.md`、`AGENTS.md`）由主 Agent 与用户确认后维护。
- 提交信息遵循 Conventional Commits：`<type>(<scope>): <标题>`，空一行后写正文要点（以 `feat:`/`fix:`/`refactor:`/`docs:`/`test:`/`build:`/`chore:` 开头，最多 8 条），scope 取 `scene`/`boot`/`shell`/`templates`/`content`/`build`/`docs`，可用 `.agents/skills/write-git-commit-message` 起草。
- 重要设计变化在 `docs/iterations/NNNN-*.md` 记录背景、方案与验证结果。
