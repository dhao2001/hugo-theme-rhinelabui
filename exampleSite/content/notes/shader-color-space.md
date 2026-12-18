---
title: "颜色变灰时，先检查线性空间与输出转换"
date: 2025-09-09T21:00:00+08:00
subtitle: "LINEAR BEFORE LIGHTING"
summary: "沿着纹理输入、线性光照和最终输出检查色彩转换，区分颜色编码、材质数据与 tone mapping。"
tags: ["WebGL", "性能", "前端"]
categories: ["前端图形"]
clearance: "LEVEL 1"
toc: true
math: true
---

## 先分清颜色与材质数据

材质的颜色显得发灰或明暗不对时，可以沿着纹理输入、光照计算和最终输出逐段检查。常见的颜色贴图使用 sRGB 编码，通道数值与光的强度并非线性关系。光照计算需要先把这些值解码到线性工作空间，才能按光强叠加和缩放。

法线、粗糙度和金属度贴图则存放几何方向或材质参数。它们虽然也用图像文件保存，像素值却不表示供人观看的颜色；若套用 sRGB 解码，数值会被改写，后续计算使用的法线方向和粗糙度也就变了。在 three.js 中，可以按纹理用途声明色彩空间：

```ts {title="为已加载的纹理声明色彩空间"}
import * as THREE from "three";

colorMap.colorSpace = THREE.SRGBColorSpace;
normalMap.colorSpace = THREE.NoColorSpace;
roughnessMap.colorSpace = THREE.NoColorSpace;
metalnessMap.colorSpace = THREE.NoColorSpace;
```

这里假定颜色贴图本身采用 sRGB 编码，几个变量分别指向已经加载的纹理。`NoColorSpace` 表示纹理不参与颜色空间转换，让 shader 按材质约定解释原始通道值；若输入是线性编码的 HDR 颜色纹理，则需要按其编码另行标注。

## sRGB 解码改变了哪些数值

对归一化的 sRGB 通道值，解码到线性空间的转换分为两段：

$$c_{\text{linear}} = \begin{cases} \dfrac{c_{\text{sRGB}}}{12.92}, & c_{\text{sRGB}} \le 0.04045 \\[8pt] \left(\dfrac{c_{\text{sRGB}} + 0.055}{1.055}\right)^{2.4}, & c_{\text{sRGB}} > 0.04045 \end{cases}$$

靠近黑色的一段使用线性函数，其余部分使用带偏移的幂函数。因此，直接对整个区间取 2.2 次幂只是近似，尤其不能用来解释本应保持原值的数据纹理。排查时让渲染器根据正确的纹理标注完成转换，比在 shader 末尾补一段幂运算更容易追踪。

## 顺着后处理检查最终输出

光照与混合得到线性结果后，显示输出还需要相应编码。直接渲染到画布时，可以为 three.js 渲染器设置输出色彩空间：

```ts {title="声明画布输出编码"}
renderer.outputColorSpace = THREE.SRGBColorSpace;
```

如果使用后处理，场景通常先写入中间渲染目标，再经过多个 pass，最终输出转换也要放到这条链路的末端。应检查最后一个 pass 是否负责转换，以及自定义 shader 写出的值是否符合下一个 pass 的输入约定。在线性处理尚未结束时提前编码，或对已编码的结果再次转换，都会改变明暗关系。

Tone mapping 也常在末端出现，但它解决的是另一件事：把高动态范围的光照结果映射到输出范围；sRGB 转换则负责输出编码。两者都可能影响观感，排查时需要分别确认。

可以先固定曝光，使用已知颜色的测试块和简单照明，暂时关闭复杂后处理。输入纹理和直接输出都确认后，再逐个恢复 tone mapping 与其他效果，观察变化从哪一步出现。这样每次只引入一个变量，比同时调整曝光、材质和 shader 更容易找到原因。若色彩已经正确，而渲染仍然偏慢，再转向[实例化与整帧开销]({{< relref "/posts/webgl-instancing" >}})讨论的性能问题。