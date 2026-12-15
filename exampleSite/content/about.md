---
title: "关于这座档案馆"
date: 2025-01-01T09:00:00+08:00
subtitle: "ABOUT THIS ARCHIVE"
summary: "一座以技术写作为核心的档案馆，也是 RhineLabUI 的非官方 Hugo 主题改编示例。"
tags: ["Hugo", "WebGL"]
categories: ["前端图形"]
clearance: "OPEN"
toc: true
license: false
links:
  - title: "RhineLabUI"
    website: "https://github.com/LBEILC/RhineLabUI"
    category: "原项目"
    description: "LBEILC 创作的三维档案界面原型，以 MIT 许可证开源。"
  - title: "Hugo"
    website: "https://gohugo.io/"
    category: "构建工具"
    description: "静态站点生成器，提供内容模型、资源管线与原生分片搜索索引。"
  - title: "Three.js"
    website: "https://threejs.org/"
    category: "WebGL"
    description: "负责首页三维档案阵列、材质、光照与后处理渲染。"
---

## 先有内容，再有终端

这个站点把技术博客当作长期维护的工程笔记：文章应当有稳定链接，代码应当能够复制，长文应当顺畅滚动。首页的三维档案阵列是一种浏览方式，不是阅读内容的门槛；无需 WebGL，也可以通过列表、标签和普通链接访问文章。

示例内容覆盖系统工程、前端图形与数据工程。代码片段用于说明局部机制，涉及生产环境时仍需结合自己的版本、权限和数据规模进行判断。

## 来源与致谢

主题主界面改编自 **LBEILC** 创作的 **RhineLabUI**，原项目以 **MIT 许可证**发布。感谢原作者对三维档案阵列、材质、镜头和终端交互的探索。移植保留相关版权与许可声明，Three.js 等第三方组件仍遵循各自许可证。

这是基于《明日方舟》莱茵生命视觉意象的**非官方同人改编**，不代表游戏权利方、原作者或任何真实机构的官方产品。作品名称、商标与原作视觉设计不因代码采用 MIT 许可证而转移权利。本站技术示例也不构成任何商业或安全承诺。

## 阅读与操作

- 首页可按 `←`、`→` 切换列，按 `↑`、`↓` 选择档案，再用 `Enter` 打开。
- 使用 `/` 打开检索，或直接访问[标签索引]({{< ref "/tags" >}})。
- 可在[时间归档]({{< ref "/archives" >}})按年份回溯全站记录，或在[独立检索页]({{< ref "/search" >}})组合标签与分类筛选；长文可按需开启目录与正文标题同步多级编号。
- 收藏保存在当前浏览器本地，不上传账号，也不会自动跨设备同步。
- 减少动态效果、关闭实时背景或改用列表，不会影响正文内容。

如果想了解实现中的边界，可以从[档案终端项目记录]({{< ref "/projects/archive-terminal" >}})开始。
