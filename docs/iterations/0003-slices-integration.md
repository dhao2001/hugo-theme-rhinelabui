# 0003 五个切片实现与首次集成（2026-10-20）

## 产出

| 切片 | 结果 |
|---|---|
| scene | `src/scene/`；archive / detail / ambient 三种模式；三档画质；暂停保留最后一帧 |
| boot | 开场原样移植；默认品牌用描边字形，自定义品牌用文字 |
| shell | PJAX、主页 HUD、检索 / 收藏 / 设置、快捷键、阅读页增强 |
| templates | baseof、阅读页、列表、分类、404、JSON 输出、render hooks、基础 CSS |
| content | 3 个栏目共 17 篇，外加关于页 |

## 与原项目的差异

- 详情只用 `archive-cassette.glb`：抽取的卡片复用卡带自带的内部光学网格和解密 shader。去掉了拆解模型的六组构图，这是唯一刻意放弃的视觉元素。
- 0001 的开场时间表把参考视频时间当成了 app 时间（`bootMotion` 内部有 +5 s 偏移）。移植版从开始到阵列出现约 20.15 s（后续已压缩，见 0009 / 0015）。
- 卡片铭牌文字取自 `brand`，编号取自 `fileNumber`；列数、行数可变，在 9×32 实例池上循环映射。

## 慢 GPU 下 GPU 队列积压

SwiftShader 下 `page.screenshot` 不返回：CPU 提交帧远快于 GPU 消化，排队约 32.5 s，合成器一直在等。改为每帧非阻塞 WebGL2 fence 限制在途帧数，mount 等首帧 GPU 完成才 resolve。真实慢显卡同样受益。后续 0004 放宽到最多两帧在途。

## PJAX 换页平滑滚动

`html { scroll-behavior: smooth }` 让 router 的 `scrollTo` 也变成动画，新页面先停在旧位置再滚到顶。换页和前进后退改用 `behavior: "instant"`，页内锚点仍平滑。

## 海报

`npm run posters` 以 high 画质、1600×900 渲染主页场景，输出 `static/rhine/poster-{dark,light}.webp`，用于 `liveBackground=off`、无 WebGL2 和直接打开非主页。

## 站点配置要求

Hugo 不从主题合并 `outputs` 和 `markup`，站点必须声明：`outputs.home` 含 `ArchiveIndex`、`SearchIndex`；`markup.highlight.noClasses=false`；`markup.goldmark.parser.wrapStandAloneImageWithinParagraph=false`。`languageCode` 自 0.158 起弃用，改用 `locale`，主题最低 Hugo 0.158。

## 验证

`npm test` 12/12：数据输出、主页挂载与键盘、PJAX 往返（canvas 保持挂载）、无 JS 回退、阅读页、换页滚动、检索、404、`/blog/` 子路径、开场每会话一次且可跳过。
