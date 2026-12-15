# 0011 抗锯齿：原型与 MSAA 定稿（`8b26ae4` → `e246573`）

## 原型

比较 off / OutputPass 后的 SMAA / 4× 场景 MSAA。用户连续观察波浪：SMAA 在运动的细棱上与 off 一样有锯齿，MSAA 明显平滑。原因是这些棱只有一两个像素宽，每帧覆盖的像素都在变；SMAA 只能按当前帧的边缘形状模糊，补不回像素内的覆盖信息。

本地硬件渲染环境，1920×1080，high，完整透射：SMAA 通道 +1.13 ms；4× MSAA 的 scene（含 resolve 和 copy）+0.5 ms。

只保留 MSAA。SMAA、`?rl-aa` 参数、`antialias-prototype.ts` 及其测试已删除。

## 定稿

| 档位 | 默认 | 路径 |
|---|---|---|
| high | 4× | HalfFloat 多重采样 beauty 目标 → resolve → `copyTextureToTexture` 到单采样 composer |
| medium | 4× | 同上 |
| low | 无场景 MSAA | 直接画到 canvas，靠 context 原生 AA |

- 采样数 ≤ `capabilities.maxSamples`；0 采样直接用 RenderPass；采样数变化时释放旧目标、按需新建。不改变 program，切换无冷编译。
- 设置 `auto|4x|2x|off`，Hugo 参数 `params.rhine.antialias`，本地设置优先。覆盖只作用于 high / medium；low 忽略，选 off 也关不掉 canvas 原生 AA。
- 不作为自动画质的降级手段。画质记忆 schema 升到 v3（后在 0013 升到 v4）。
- perf 显示实际 `msaa` 采样数；low 为 0 只表示没有场景目标。

## medium 选 4× 的依据

本地硬件渲染环境，1920×1080，medium，交替 2× / 4× 各 80 帧：scene 5.276 / 5.446 ms，total 14.738 / 14.913 ms，差 0.17 ms。

## 省掉 copy：不采用

让 MSAA 目标的 resolve 纹理直接引用 composer 的 readBuffer 纹理，scene 时间变化 -0.006 ~ 0.022 ms，没有收益。共享纹理还会让 `dispose` / `setSize` 释放 composer 正在用的纹理。保留独立目标 + copy。

## 工具

`RL_GPU=1 node tests/aa-compare.mjs` 通过真实设置生成 off / 2× / 4× 同相位三联图和裁剪，输出 `/tmp/rl-compare/aa/`。
