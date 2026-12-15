# 0012 文章揭示后 3D 画面整体消失（`4673c62`）

## 现象

用户录像 `tests/output/screenrec_bug_post_model_lost.mkv`：开场结束后点击选中卡进入文章，6.538 s 时圆盘和阵列还在，6.554 s 整个 3D 区域同时消失，正文和 HUD 正常。

## 复现与根因

硬件 GPU、1920×1080、完整开场、auto（实际 high、4× MSAA）可自然复现；手动锁定档位不复现。全程无 GL 错误。

```text
SceneManager.navigate
  await setMode("detail")        // 揭示完成
  pause()
    cancelAnimationFrame
    updateGovernor()             // 暂停被当作可提交的稳定状态
      提交积压的 scale 0.96 → 0.88
      applyQuality → resize → setPixelRatio   // 清空 drawing buffer
      if (changedTier) drawImmediately()       // 同档，不补画
```

RAF 已停，同档的分辨率变化又不补画，canvas 一直是空的。缺陷自 `2173c24` 引入运行时 governor 时就存在；`dc8f14b`、`8b26ae4` 同样复现，与 MSAA 无关。

只在 `pause()` 后补画一帧也不够：前一帧还在 GPU 队列时，门禁会推迟提交，而 resize 已经清空了画面。尺寸变更和替换帧必须在同一个可提交的绘制步骤里完成。

## 修复

- 运行时 `applyQuality` 只标记 `resizePending`，与宿主 resize 一样在下一个通过 GPU 门禁的帧里改尺寸并立即绘制。
- 暂停状态下应用画质也安排替换帧。

0013 之后暂停不再提交任何自动决定，但这条原子提交规则对所有运行时 resize 仍然有效。

## 回归

`tests/post-model-visible.test.mjs`（high / medium）：完整开场，真实点击选中卡，构造一次同档分辨率下调，暂停后 0 / 0.25 / 1 / 2 s 读 compositor 截图，检查圆盘和阵列区域的亮度与方差。修复前两项都失败（均值 16、标准差 0）。
