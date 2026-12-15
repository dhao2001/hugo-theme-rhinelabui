# 0007 廉价玻璃原型（否决）与透射采集比例（`4aae407` → `6d46889`）

## 廉价玻璃：否决

原型把非选中卡换成不透明磨砂材质。dark 变亮变灰、light 变白变平，选中卡与邻卡割裂。而且 three 的 transmission 是共享的一次 opaque capture，选中卡仍需要它，换材质省不掉 capture。原型、hover 提升、调试开关和对应编译 / 测试已全部删除。

## 采用：capture 分辨率

桌面独显实测：完整 capture 每帧 7.30 ms（transmission 2.84），半 capture 5.89 ms（transmission 1.08），整帧省 1.41 ms。两者观感都可接受，优先完整；半 capture 下 detail 圆盘边缘和内部印刷略软。

- `params.rhine.transmission` / 设置：`auto|full|half`，默认 auto。只改 `renderer.transmissionResolutionScale`，同一材质、同一组 program，切换无需编译。
- 倍率乘在档位基准上：high 1 → 0.5，medium 0.75 → 0.375，low 0.5 → 0.25。
- 自动画质先减半 capture，再降分辨率、降档（运行时的恢复逻辑后来在 0013 删除，现在只在首次校准时自动选择）。
- `SceneController.setTransmission`；`SceneQualityState.capture`；画质记忆 schema 升到 v2。
- `tests/glass-compare.mjs` 用真实设置生成 full / half 对照，输出 `/tmp/rl-compare/transmission/`。
