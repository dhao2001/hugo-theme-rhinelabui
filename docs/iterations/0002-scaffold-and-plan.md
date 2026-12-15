# 0002 脚手架与实施计划（2026-10-20）

## 已完成

- Git 仓库、`package.json`（依赖版本精确锁定：three 0.183.2、esbuild 0.28.2、typescript 5.9.3、playwright 1.58.2，复用已缓存的 Playwright Chromium，无需另行下载）。
- `scripts/build.mjs`：esbuild 打包三个独立 ESM 入口到 `assets/rhine/js/`。
- 主题 `hugo.toml`（输出格式、`params.rhine` 默认值），`exampleSite/hugo.toml`。
- `src/shared/contract.ts` 与 `docs/CONTRACT.md`：模块边界与接口。
- 唯一 3D 资源 `static/rhine/models/archive-cassette.glb`。

## Hugo 约束（查自 0.168 文档）

- 新模板系统：`layouts/home.html`、`page.html`、`section.html`、`taxonomy.html`、`term.html`、`baseof.html`；目录 `_partials`、`_markup`、`_shortcodes`。
- 主题配置合并：`params` 深合并，`outputFormats` 浅合并；`outputs`、`markup` **不合并**，所以站点必须自己声明 `outputs.home` 和 `markup.highlight.noClasses=false`。

## 切片

| 切片 | 内容 |
|---|---|
| scene | 移植 `ArchiveScene` 及依赖，改成可变列/行，实现 `MountScene` |
| boot | 移植开场序列，实现 `RunBoot` |
| shell | PJAX、HUD 交互、主页模板、弹窗、快捷键、设置 |
| templates | baseof、阅读页、列表、分类、JSON 输出、render hooks、基础 CSS |
| content | 示例站内容（多栏目、技术长文） |

集成负责：构建、Hugo 构建、Playwright 冒烟测试、海报生成、文档。
