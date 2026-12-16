---
title: "颜色变灰时，先检查线性空间与输出转换"
date: 2025-09-09T21:00:00+08:00
subtitle: "LINEAR BEFORE LIGHTING"
summary: "颜色纹理与数据纹理需要不同的色彩处理。重复做输出转换，或把法线贴图标成 sRGB，都可能让材质结果偏离预期。"
tags: ["WebGL", "性能", "前端"]
categories: ["前端图形"]
clearance: "LEVEL 1"
toc: true
math: true
---

## 为纹理说明它代表什么

颜色贴图通常带有 sRGB 编码，进入照明计算前应转换到线性工作空间。法线、粗糙度、金属度等贴图存放的是数据，不应经过同样的颜色解码。

以归一化通道值 \(c_{\text{sRGB}} \in [0, 1]\) 为例，IEC 61966-2-1 标准的 sRGB 到线性空间分段转换定义为：

$$c_{\text{linear}} = \begin{cases} \dfrac{c_{\text{sRGB}}}{12.92}, & c_{\text{sRGB}} \le 0.04045 \\[8pt] \left(\dfrac{c_{\text{sRGB}} + 0.055}{1.055}\right)^{2.4}, & c_{\text{sRGB}} > 0.04045 \end{cases}$$

当忽略分段近似直接取 \(\gamma = 2.2\) 或把线性数据误标为 sRGB 时，暗部与高光斜率都会发生偏移，在物理光照与金属粗糙度模型下尤为明显。

> [!WARNING]
> 不要把法线贴图、粗糙度贴图或金属度贴图标记为 `THREE.SRGBColorSpace`。这组贴图存放的是几何方向与材质参数而非感知颜色，经过反伽马解码会直接扭曲高光方向与能量守恒。

```ts
import * as THREE from "three";

colorMap.colorSpace = THREE.SRGBColorSpace;
normalMap.colorSpace = THREE.NoColorSpace;
roughnessMap.colorSpace = THREE.NoColorSpace;
renderer.outputColorSpace = THREE.SRGBColorSpace;
```

### 后处理也属于这条链路

使用后处理管线时，确认最终输出转换只发生在正确位置。自定义 shader 输出的值需要与当前 pass 的约定一致，不能看到画面发暗就随意再加一次幂运算。

## 用中性场景隔离变量

- 固定曝光，暂时关闭复杂后处理。
- 使用已知颜色的测试块和简单照明。
- 分别验证纹理输入、光照结果与输出转换。
- 最后逐个恢复色调映射和视觉效果。

Tone mapping 与 sRGB 输出转换不是同一件事：前者把较大动态范围映射到显示范围，后者处理输出编码。两者顺序和开关都需要明确。

有关实例化与整帧预算的另一半问题，见[减少 draw call 之后还要看什么]({{< ref "/posts/webgl-instancing" >}})。
