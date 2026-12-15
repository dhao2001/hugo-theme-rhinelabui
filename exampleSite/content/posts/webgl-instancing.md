---
title: "WebGL 实例化：减少提交次数之后，还要看什么"
date: 2025-08-16T13:05:00+08:00
subtitle: "BEYOND DRAW CALLS"
summary: "InstancedMesh 能合并重复几何的提交，但不会消除片元着色、阴影和后处理成本。用明确的更新频率与可见性策略，避免把 CPU 优化误当成整帧优化。"
tags: ["WebGL", "性能", "TypeScript"]
categories: ["前端图形"]
clearance: "LEVEL 2"
toc: true
---

## 同一个模型，不等于一次渲染

若一个模型包含三种材质的网格，通常需要分别处理各自的提交。把一百份模型变成三个实例化网格，可以大幅减少 CPU 发出绘制命令的次数，但三种材质、阴影通道和后处理依然有自己的成本。

### 只在数据变化时上传

以下示例假定已经创建 `geometry` 与 `material`，并且实例在静态排列完成后不再移动。

```ts
import * as THREE from "three";

const count = 120;
const mesh = new THREE.InstancedMesh(geometry, material, count);
const transform = new THREE.Object3D();

for (let i = 0; i < count; i++) {
  transform.position.set((i % 6) * 5.2, Math.floor(i / 6) * 0.62, 0);
  transform.updateMatrix();
  mesh.setMatrixAt(i, transform.matrix);
}
mesh.instanceMatrix.needsUpdate = true;
mesh.computeBoundingBox();
mesh.computeBoundingSphere();
```

移动实例后要重新考虑包围体，否则视锥裁剪和射线拾取可能基于过时范围。也不要在每帧为每个实例创建一个临时 `Object3D`；复用矩阵或临时对象即可。

## 区分 CPU 与 GPU 瓶颈

下面是一张刻意保留详细列名的预算表，适合在窄屏中横向阅读。它是分析维度，不是某台设备的跑分。

| 场景组成与工作内容 | CPU 侧主要成本和可测信号 | GPU 侧主要成本和可测信号 | 降级时优先保留的视觉信息 | 建议首先尝试的可逆调整 |
| --- | --- | --- | --- | --- |
| 大量重复的实体档案外壳 | 场景遍历、矩阵更新、draw call 提交 | 顶点变换、深度测试 | 阵列轮廓、列间距、选中层级 | 实例化并减少不变矩阵上传 |
| 半透明磨砂盖板与透射材质 | 材质切换和渲染列表组织 | 屏幕覆盖、透射采样、叠层过绘制 | 明暗关系和封面可识别性 | 降低透射细节或减少重叠面 |
| 阴影、环境遮蔽与景深后处理 | 多个 pass 的调度 | 阴影贴图和全屏采样带宽 | 选中对象与背景的分离 | 先降低阴影分辨率，再关闭昂贵 pass |

### DPR 是面积倍率

宽高同时乘以 DPR，像素总数按平方增长。从 DPR 1 提升到 2，约为四倍像素，并不是两倍。填充率受限时，降低分辨率往往比继续减少几个 draw call 更有效。

## 停止无意义的帧

静态阅读页如果没有可见动画，就不必持续 RAF。恢复时重新计算当前时间与状态，避免把暂停期间的巨大时间差直接送进弹簧积分器。

- 保留：相机、选择状态、已加载几何与材质。
- 暂停：逐帧动画与不必要的渲染提交。
- 销毁：只有整个场景确实退出生命周期时才释放资源。

色彩链路另见[线性空间笔记]({{< ref "/notes/shader-color-space" >}})，常驻画布的路由边界则见[档案终端项目]({{< ref "/projects/archive-terminal" >}})。
