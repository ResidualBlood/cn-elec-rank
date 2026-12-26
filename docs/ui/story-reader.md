# 章图阅读器

正文图脚的 `StoryChartActions` 在「分享这张图」旁提供「单独看图」。页面滚过现有回顶部门槛后，粘顶导航显示「读图」，从阶梯反转开始。420 px 及以下可用站名返回首图，导航为「读图」「31 省榜」「口径与来源」留位。

`handleOpenStoryReader` 在打开时读取当前历史条目的章内选择。该章没有明确选择时，`readerScene` 沿用分享的章图代表情境：上海每月 400 度、西藏 7 月 400 度、潮汕片区每月 200 度。`StoryChapters` 复用正文的 SVG、Canvas 和条形行。结论和口径由 `reversalScene`、`flowScene`、`subregionScene` 提供。`useChapterReading` 沿实际图面宽度换算指针位置，和正文一样可横移或用键盘查看临时读数。手指松开、失焦或按 Escape 后回到本章条件，切题时移除前一张图。临时读数不写入历史、分享或预告。读图中的 Canvas 从完整图开始。

`StoryReader` 与选省和详情抽屉共用 `useModalDialog`、`keepDialogTab` 和 `useModalTrigger`，以 `data-lock-page` 锁定底页。图和说明在弹层内滚动，切题从图题开始。「返回正文」或无临时读数时的 Escape 关闭并恢复入口焦点和阅读原位。浏览器前进、后退时清除临时回焦位置，沿用页面的历史恢复。

620 px 及以下的竖屏给两张曲线留出更多绘图高度。`useReaderChartHeight` 按图面的实际宽高更新反转图的 SVG 坐标范围，端签、点和线保持等比例。未聚焦的曲线仍淡化，端签保留足够字色对比。横屏和桌面反转图沿用原图宽高比，读数和口径可在层内滚动查看。

## 不做

- 独立路由、额外历史条目及章图专属分享。读图只在当前页面显示纸面，分享继续使用正文已有动作。
- 在读图时提交账单参数、切换正文展开项、控制预告或主图演示。弹层只消费正文选中的情境。

## 验收

```sh
test-run --where 124 -- 'pnpm build && pnpm test:e2e --match "^(reader |story exploration (mouse and keys|touch)$)" --capture "^(reader-|explore-(mouse|touch|motion))"'
```

`scripts/e2e/reader.cjs` 通过隔离的前台 Chromium 检查桌面三图、手机离开预告后的连续切题、青海情境、弹层内滚动、关闭原位及历史、320 px 和短横屏、原分享卡片的二维码情境。`probeReaderTouch` 与正文共用读数和标记检查，验证 393 px 实际横移时的交点和复位。截图回传方式见 [浏览器验收](browser-acceptance.md)。
