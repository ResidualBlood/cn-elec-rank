# 首图分享

主折线图下的结论旁可以打开「分享折线图」。`handleOpenCurveShare` 停止开场演示，并完成已经确认的快捷档位过渡。主图临时悬停不进入分享情境。一次打开使用同一组省份、所有已选价区、对比省、月份口径和确认用量构建图、文字和地址。

`CurveShareCaption` 在 360 CSS px 及以下用 16 px 结论字号，为分享按钮保留 44 px 点击高度，让默认 320×700 首屏的选省按钮完整可见。

`createCurveShareImage` 和主图用 `buildCurveDataset` 取得 31 省曲线，使用 `rankProvinces` 计算当下的同量结论。海报用黑线标主省、绿色虚线标对比省，游标放在确认用量。暖色、冷色和中性色对应当下比主省贵、省及并列的其余曲线。0 度时 31 省月费同为零，曲线在原点的价格读数仍采用首档价。横轴沿用主图的月用量范围。已有非默认价区均写入深链，可复算全部曲线。

`ShareCardModal` 复用本地生成、预览、文字、二维码和下载。首图分享沿用已有参数和 `#curve`。新会话直接看到图及当前条件，略过首访演示。原来以 `#statement` 落地的账单卡适合分享金额与阶梯拆解，故事卡沿用各自章节地址。

定向验收使用 `test-run --where 124 -- 'pnpm build && pnpm test:e2e --suite share --match "^curve sharing" --capture "^curve-share-"'`。实际下载文件、弹层独立二维码和扫码回流截图按 [浏览器验收](browser-acceptance.md) 回传。
