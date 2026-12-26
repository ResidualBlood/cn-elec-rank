# 浏览器验收

在 124 同次构建和验收，项目的 `test:e2e` 打开本次构建的 `dist`。

```sh
test-run --where 124 -- 'pnpm build && pnpm test:e2e'
test-run stats --days 1
```

日常修正可用 `--suite layout|opening|stories|share` 或 `--match` 正则选取有影响的场景。发布后用 `--suite online --url <发布地址>` 在服务端验证开场、真实触控、章节和二维码。分配器退出 75 时先核对任务是否启动或写明排队情况。

`withBrowser` 每次启动独立 Xvfb，用锁定的 Playwright Chromium 路径和临时资料夹，环境需要 Linux、Xvfb 及对应的浏览器系统库。已有独立 Chromium 可在远端命令内部设置 `CHROMIUM_BIN`，Xvfb 可用 `XVFB_BIN` 指定。真后台标签测试还需 Python 3、X11 和 Xtst。浏览器启用短临时目录，适配远端工作目录中的套接字长度限制。

`timeline` 在导航前注册采样，以画布首帧为零点，合成帧截图另记浏览器的时点。测试测量手机关键元素自身的文本边界、可见区域和点按命中。模拟触屏走 Chromium 的触摸事件，系统分享和剪贴板数据留在测试页内。环境字体有差异时，保留其采样证据并定位实际布局。像素二维码用锁定的解码器解出并访问目标，确认账单或章节情境。

需要实拍时，`--capture` 只回传文件名匹配的证据。日志和解出的截图存到仓库外。

```bash
test-run --where 124 -- 'pnpm build && pnpm test:e2e --suite layout --capture "^layout-(320|393)(-rail)?\.png$"' > "$evidence_dir/browser.out"
while read -r marker name data; do
  [[ "$marker" == E2E_ARTIFACT && "$name" =~ ^[a-zA-Z0-9_.-]+\.png$ ]] || continue
  printf '%s' "$data" | base64 -d > "$evidence_dir/$name"
done < "$evidence_dir/browser.out"
```

直接执行浏览器脚本时，也可用 `--output <仓库外目录>` 保留该次的截图和时序记录。`test-run` 来自远端副本的工作目录和产物无需手工访问。

## 故事预告与章图

```sh
test-run --where 124 -- 'pnpm build && pnpm test:e2e --suite stories --match "^story exploration" --capture "^explore-"'
```

`story-exploration.cjs` 在预告保留按钮焦点时记录真实切题，检查暂停、上限后重播与对链接的阅读保护。离屏用例通过 `scrollAboveViewport` 确认预告下缘已超过视口上沿，等可见性观察器更新后再计时。反转和倒阶梯图各用真实鼠标或触摸扫三个点，同时核对读数、SVG 标线和 Canvas 像素。章图在异步样式和字体稳定后，以图在视口中的位置验证横拖。另核对键盘边界、竖滑、指针取消、前后导航和 PNG 实解二维码。触屏走 Chromium 的触摸事件，分享只生成本地卡片。

## 宣纸长按

```sh
test-run --where 124 -- 'pnpm build && pnpm test:e2e --match "^paper hold" --capture "^hold-"'
```

`scripts/e2e/paper.cjs` 用真实鼠标主按钮记录按下和松手。1440×900 在首图曲线下方 (900, 580) 按约 2.65 秒再松开。1920×955 可从标题右侧 (650, 195) 直接起手。3360×1245 下滚约 1090 CSS px 后，从左边留白 (250, 409) 起手，移至 (456, 452)，按约 8.3 秒后再松开，验证持续按住时能自行爆开并回白。坐标以浏览器内容视口左上为原点。实拍前核对指针落点、滚动位置和弹层，实拍后回读用量、省份、读数、月账单和浏览器历史。

要单独复验跟手，用 `--match "^paper hold moving" --capture "^hold-(chart-track|body-track|into-chart)"`。同一指针从主图或纸面起手，跨过前景按钮后折返，逐段检查合成帧中的光核、旋涡和释放位置，并与上一个停点比较。账单预览中心的合成帧用同一悬浮状态的静态卡片作参照，在仍按住、松手和恢复时分别采样。另一条路径从图外留白跨入主图后松手。正文留白穿过文字时核对选区，真表柄即时拖和停留后拖、直接选账单文字、触屏竖滑、减少动态、后台和取消手势由同组测试覆盖。

合成帧还检查暖冷飞纤、亮面推进到远角及恢复。时序文件记录实际帧相对按下和松手的毫秒数，关键帧使用完整 JPEG。性能采样在单独一轮关闭截屏进行。

## 首图端签

`--match "curve end labels$" --capture "^curve-label-"` 从真实 Canvas 字形取得点击坐标。1440×900 用鼠标悬停 (1198, 205) 复查海南约 975 度的同量价差提示，量测与顶部试算读数和端点单位的间隔。点击海南的价格及新疆的省名，随后点 1000 度刻度。393×852 触摸新疆的端签，并在西藏端签竖滑。两端回读实际省份、选定用量、账单、对比省与地址。
