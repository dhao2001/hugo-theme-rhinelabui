# hugo-theme-rhinelabui

将 [RhineLabUI](https://github.com/LBEILC/RhineLabUI)（LBEILC，MIT）的三维档案阵列界面改造为 Hugo 技术博客主题。

## 目录速查

| 路径 | 内容 |
|---|---|
| `src/shared/contract.ts` | 跨 bundle 共享的类型接口 |
| `src/shell/` | 常驻外壳（PJAX、HUD、搜索/收藏/设置、页面功能）→ `assets/rhine/js/shell.js` |
| `src/scene/` | Three.js 阵列场景 → `assets/rhine/js/scene.js` |
| `src/boot/` | 开场序列 → `assets/rhine/js/boot.js` |
| `assets/rhine/js/` | esbuild 构建产物，随仓库提交（通过 `npm run build` 生成） |
| `assets/rhine/css/` | 样式文件，由 Hugo 拼接并加指纹 |
| `layouts/` | Hugo 模板、partial、shortcode 与 render hook |
| `static/rhine/` | 3D 模型与静态海报 |
| `exampleSite/` | 示例与测试站 |
| `scripts/` | 构建脚本、统一运行器 `run.mjs`、运行层与调试命令 |
| `tests/` | 单元测试与 Playwright 集成测试 |
| `docs/` | `DESIGN.md`、`CONTRACT.md`、`TESTING.md` 与 `iterations/` |

## 常用命令

- 构建与检查：`npm run build`、`npm run build:check`、`npm run watch`、`npm run typecheck`
- 预览与构建示例站：`npm run site`、`npm run site:build`
- 环境诊断：`npm run doctor`
- 测试：`npm test`（自动择优）、`test:gpu`、`test:cpu`、`test:ci`、`test:unit`、`test:browser`
- 视觉与性能工具：`compare:aa`、`compare:glass`、`capture:boot`、`capture:toc`、`measure:boot`、`posters:preview`、`posters`（用法见 `docs/TESTING.md`）

## 工作准则

- **先了解现状再动手**：涉及跨模块或结构性调整时，先查阅 `docs/DESIGN.md`、`docs/CONTRACT.md` 与相关 `docs/iterations/`；若改动改变了模块边界或契约，同步更新文档。
- **以读者体验为先**：在视觉表现与博客实用性之间做权衡时，优先保障正文可读性、导航稳定性与非 WebGL 环境下的基础可用性。
- **保持工程整洁**：控制新增依赖的必要性；修改 `src/` 后重新构建并确认 `npm run build:check` 通过；站内 URL 通过 Hugo `relURL` / `.RelPermalink` 生成以兼容子路径部署。
- **用证据验证改动**：按改动范围运行相应测试与检查（详见 `docs/TESTING.md`），避免在受跟踪文件或报告中提交本机路径与个人硬件信息。
- **提交与记录**：提交信息遵循 Conventional Commits（`<type>(<scope>): <标题>`，scope 常用 `scene` / `boot` / `shell` / `templates` / `content` / `build` / `docs`，可用 `.agents/skills/write-git-commit-message` 辅助起草）。重要设计决策与取舍记录在 `docs/iterations/` 中。
