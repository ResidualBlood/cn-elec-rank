# 章节尺与阅读历史

`ChapterRuler` 使用站内章节链接。点按或用键盘打开其他章节时，`handleChapterLink` 用现有锚点标记目标，并保存来源相对章节起点的阅读位置。重复打开同一章节时直接对齐。浏览器后退恢复来源位置，前进可以再到对应章节。滚动只更新刻度尺的高亮。导航遵循浏览器的减少动态设置，修改键仍按链接的默认方式打开。

右侧章节尺沿用当前章内选择。`handlePopState` 从对应历史条目恢复各章已选情境或收起状态。选省和详情展开时使用浏览器历史往返，先关闭弹层并清除该次触发记录，再恢复目标条目的阅读位置。普通锚点导航中的用量、价区、对比省和季节沿用当前确认值，并用它们同步该条目的现有 URL 参数。因此快速编辑后马上往返，仍能看到最新的图与账单。

`handleStoryViewBill` 单独标记显式应用情境的历史范围。跨过这一步才按对应条目的参数还原账单输入。后退到章内触发按钮时，沿用 `storyReturn` 保存的选择、焦点和视口位置。分享深链首次访问仍从原地址解析情境。

定向验收使用 `test-run --where 124 -- 'pnpm build && pnpm test:e2e --suite stories --match "^chapter ruler|story history|story entry|updated story selection"'`。
