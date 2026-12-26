const assert = require('node:assert/strict');
const { at, decode, openPage, save } = require('./browser.cjs');
const { probeReaderTouch } = require('./story-exploration.cjs');

const phoneViewport = { width: 393, height: 852 };
const narrowViewport = { width: 320, height: 700 };
const suffix = '?p=JS&k=600';
const chapters = [
  { id: 'story-reversal', tab: '阶梯反转', chart: 'story-act1-chart', title: /上海退至第/, readout: '253.80', unit: '元/度', focus: 'SH' },
  { id: 'story-reverse-tier', tab: '倒阶梯', chart: 'story-flow-canvas', title: /西藏 7 月/, readout: '159.25', unit: '元/度', focus: 'XZ' },
  { id: 'story-subregions', tab: '省内价区', chart: 'story-subregion-bars', title: /潮汕/, readout: '135.78', unit: '上海为基准', focus: 'GD-gd-9' },
];
const getReader = page => page.getByRole('dialog', { name: '单图阅读' });
const getClose = dialog => dialog.getByRole('button', { name: '关闭读图，返回正文' });
const getOpener = chapter => chapter.getByRole('button', { name: '单独看图' });
const getNav = page => page.getByRole('navigation', { name: '主导航' });
const getDock = page => getNav(page).getByRole('button', { name: '打开章图阅读器' });
const getTab = (dialog, chapter) => dialog.getByRole('button', { name: chapter.tab, exact: true });

async function photo(page, name) {
  await save('reader-' + name + '.jpg', await page.screenshot({ type: 'jpeg', quality: 85, scale: 'css' }));
}

async function snapshot(page) {
  return page.evaluate(() => ({
    url: location.href,
    entries: history.length,
    history: history.state,
    scroll: scrollY,
    bill: document.querySelector('[data-testid="hero-monthly-bill"]')?.textContent,
    cursor: document.querySelector('[data-testid="curve-current-reading"]')?.textContent,
    story: document.querySelector('.story-preview')?.dataset.storyTone,
    playing: document.querySelector('.story-preview-play')?.textContent,
    expanded: [...document.querySelectorAll('main .story-inline-trigger[aria-expanded="true"]')].map(el => el.id),
  }));
}

async function target(locator, minSize = 44) {
  await locator.waitFor();
  const geometry = await locator.evaluate(el => {
    const { x, y, width, height } = el.getBoundingClientRect();
    return { x, y, width, height, maxX: innerWidth, maxY: innerHeight, hit: el.contains(document.elementFromPoint(x + width / 2, y + height / 2)) };
  });
  const { x, y, width, height, maxX, maxY, hit } = geometry;
  assert.ok(x >= -1 && y >= -1 && x + width <= maxX + 1 && y + height <= maxY + 1, JSON.stringify(geometry));
  assert.ok(width >= minSize && height >= minSize && hit, JSON.stringify(geometry));
}

async function checkChart(dialog, chapter, expected = chapter) {
  await dialog.getByRole('heading', { name: expected.title }).waitFor();
  const chart = dialog.getByTestId(chapter.chart);
  await chart.waitFor();
  assert.ok((await chart.boundingBox()).width >= 288, chapter.id + ' chart is too narrow');
  const selection = chapter.focus.startsWith('GD-')
    ? await chart.getByTestId('story-bar-' + expected.focus).getAttribute('data-story-selected')
    : await chart.getAttribute('data-story-focus');
  assert.equal(selection, chapter.focus.startsWith('GD-') ? 'true' : expected.focus);
  assert.match(await dialog.innerText(), new RegExp(expected.readout.replace('.', '\\.')));
  assert.ok((await dialog.innerText()).includes(chapter.unit));
  assert.equal(await getTab(dialog, chapter).getAttribute('aria-current'), 'true');
  assert.equal(await dialog.locator('[aria-current="true"]').count(), 1);
  assert.equal(await dialog.locator('img').count(), 0);
  for (const other of chapters.filter(item => item !== chapter)) {
    assert.equal(await dialog.getByTestId(other.chart).count(), 0);
  }
  const geometry = await chart.evaluate(node => {
    const ids = [...document.querySelectorAll('[id]')].map(element => element.id);
    let graphic = node.querySelector('svg path, .story-bar-fill');
    if (node instanceof HTMLCanvasElement) {
      const { width, height } = node;
      const data = node.getContext('2d').getImageData(0, 0, width, height).data;
      graphic = data.some((value, index) => index % 4 === 3 && value > 0);
    }
    const { clientWidth, scrollWidth } = node.closest('.story-reader-scroll');
    return { graphic: Boolean(graphic), idsUnique: ids.length === new Set(ids).size, overflow: scrollWidth - clientWidth };
  });
  assert.deepEqual(geometry, { graphic: true, idsUnique: true, overflow: 0 });
}

async function checkPortraitCurve(page, dialog, inlineHeight) {
  await page.waitForFunction(() => {
    const svg = document.querySelector('dialog .story-reversal-svg');
    const { width, height } = svg.getBoundingClientRect();
    const view = svg.viewBox.baseVal;
    return Math.abs(view.height / height - view.width / width) < 0.01;
  });
  const svg = dialog.locator('.story-reversal-svg');
  const geometry = await svg.evaluate(node => {
    const bounds = node.getBoundingClientRect();
    const matrix = node.getScreenCTM();
    const ticks = [...node.querySelectorAll('.curve-axis-text')];
    const tick = ticks.find(el => el.textContent === '400°');
    const priceTicks = ticks.filter(el => /^0\./.test(el.textContent));
    const marker = node.querySelector('g[pointer-events="none"] line');
    const point = node.createSVGPoint();
    point.x = marker.x1.baseVal.value;
    const displayX = point.matrixTransform(matrix).x;
    const relativeX = bounds.left + tick.x.baseVal[0].value / node.viewBox.baseVal.width * bounds.width;
    const labels = [...node.querySelectorAll('[data-story-series] text')];
    const projectedSize = element => Number.parseFloat(getComputedStyle(element).fontSize) * matrix.a;
    const ends = labels.map(label => label.getBoundingClientRect()).sort((a, b) => a.top - b.top);
    const labelGap = Math.min(...ends.slice(1).map((rect, i) => rect.top - ends[i].bottom));
    const rightSpace = innerWidth - Math.max(...ends.map(rect => rect.right));
    const leftSpace = Math.min(...priceTicks.map(el => el.getBoundingClientRect().left));
    const clip = getComputedStyle(node).clipPath;
    return {
      width: bounds.width, height: bounds.height, scaleX: matrix.a, scaleY: matrix.d, displayX, relativeX,
      labelSize: Math.min(...labels.map(projectedSize)), axisSize: Math.min(projectedSize(tick), ...priceTicks.map(projectedSize)),
      labelGap, leftSpace, rightSpace, clip,
    };
  });
  assert.ok(geometry.height >= inlineHeight + 100, JSON.stringify({ inlineHeight, geometry }));
  assert.ok(Math.abs(geometry.scaleX - geometry.scaleY) < 0.005, JSON.stringify(geometry));
  assert.ok(geometry.labelSize >= 10.5 && geometry.axisSize >= 10.5, JSON.stringify(geometry));
  assert.ok(geometry.labelGap >= 0 && geometry.leftSpace >= 8 && geometry.rightSpace >= 10 && geometry.clip === 'none', JSON.stringify(geometry));
  assert.ok(Math.abs(geometry.displayX - geometry.relativeX) < 1, JSON.stringify(geometry));
  const labels = await svg.evaluate(node => {
    const ctx = document.createElement('canvas').getContext('2d');
    const luminance = (fill) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = fill;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b] = [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)].map(value => {
        const s = value / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const paper = luminance(getComputedStyle(node.closest('dialog')).backgroundColor);
    return [...node.querySelectorAll('[data-story-series] text')].map(label => {
      const color = luminance(getComputedStyle(label).fill);
      return {
        name: label.textContent,
        opacity: Number(getComputedStyle(label.parentElement).opacity),
        contrast: (paper + 0.05) / (color + 0.05),
      };
    });
  });
  assert.equal(labels.length, 5);
  assert.ok(labels.every(label => label.opacity === 1 && label.contrast >= 4.5), JSON.stringify(labels));
  console.log(JSON.stringify({ reader: 'portrait reversal', inlineHeight, geometry, labels }));
}

async function restored(page, dialog, button, before) {
  await dialog.waitFor({ state: 'hidden' });
  assert.ok(await button.evaluate(el => document.activeElement === el));
  assert.deepEqual(await snapshot(page), before);
}

async function swipe(cdp, x, fromY, toY) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: fromY }] });
  for (let step = 1; step <= 6; step++) {
    const y = fromY + (toY - fromY) * step / 6;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function desktop(browser, base, viewport) {
  const run = await openPage(browser, base, viewport, { suffix, motion: 'no-preference' });
  const { page } = run;
  const dialog = getReader(page);
  for (const item of chapters) {
    const chapter = page.locator('#' + item.id);
    const opener = getOpener(chapter);
    await at(page, chapter.getByRole('button', { name: '分享这张图' }), 690);
    if (!await opener.isVisible()) await photo(page, `${viewport.width}-${item.id}-missing`);
    assert.ok(await opener.isVisible(), 'missing standalone control for ' + item.id);
    await target(opener);
    await opener.focus();
    const before = await snapshot(page);
    await opener.press('Enter');
    await checkChart(dialog, item);
    assert.ok(await getClose(dialog).evaluate(el => document.activeElement === el));
    if (item === chapters[0]) {
      const footer = dialog.getByText('折合均价（元/度） · 月用电量（度）');
      const fullyShown = await footer.evaluate(el => {
        const rect = el.getBoundingClientRect();
        const scroll = el.closest('.story-reader-scroll').getBoundingClientRect();
        return rect.top >= scroll.top && rect.bottom <= scroll.bottom;
      });
      assert.ok(fullyShown, 'desktop reversal footnote is clipped');
    }
    await photo(page, `${viewport.width}-${item.id}`);
    if (item.chart === 'story-flow-canvas') {
      const chart = dialog.getByTestId(item.chart);
      const count = await chart.getAttribute('data-frame-count');
      await page.waitForTimeout(160);
      assert.equal(await chart.getAttribute('data-frame-count'), count);
    }
    if (item !== chapters[2]) {
      const slider = dialog.getByRole('slider');
      await slider.press('ArrowLeft');
      assert.equal(await slider.getAttribute('aria-valuenow'), '395');
      await slider.press('Escape');
      assert.equal(await slider.getAttribute('aria-valuenow'), '400');
    }
    await page.keyboard.press('Escape');
    await restored(page, dialog, opener, before);
  }
  await run.close();
}

async function phone(browser, base) {
  const run = await openPage(browser, base, phoneViewport, { suffix });
  const { page, context } = run;
  const cdp = await context.newCDPSession(page);
  const preview = page.locator('.story-preview');
  await at(page, preview, 110);
  await swipe(cdp, 325, 730, 160);
  await page.waitForFunction(() => document.querySelector('.story-preview').getBoundingClientRect().bottom < 0);
  await page.waitForTimeout(360);
  await photo(page, '393-after-preview');
  const opener = getDock(page);
  assert.ok(await opener.isVisible(), 'missing sticky reader entry after scrolling away from the preview');
  await target(opener);
  const before = await snapshot(page);
  const dialog = getReader(page);
  const inlineHeight = (await page.locator('#story-reversal .story-reversal-svg').boundingBox()).height;
  await opener.tap();
  await checkChart(dialog, chapters[0]);
  await checkPortraitCurve(page, dialog, inlineHeight);
  await photo(page, '393-docked-open');
  for (const item of [chapters[1], chapters[2], chapters[0], chapters[2]]) {
    const switcher = getTab(dialog, item);
    await target(switcher);
    await switcher.tap();
    await checkChart(dialog, item);
    if (item === chapters[1]) {
      const pixels = await dialog.getByTestId(item.chart).evaluate(canvas => ({ drawn: canvas.height, shown: canvas.clientHeight }));
      assert.ok(pixels.shown >= 350 && pixels.drawn >= pixels.shown * 2, JSON.stringify(pixels));
      await photo(page, '393-flow');
      await probeReaderTouch(page, dialog, cdp, item.id);
    }
    assert.deepEqual(await snapshot(page), before);
  }
  const scroller = dialog.getByRole('region', { name: '图表与读数' });
  await swipe(cdp, 270, 730, 260);
  assert.ok(await scroller.evaluate(node => node.scrollTop > 0));
  assert.equal((await snapshot(page)).scroll, before.scroll);
  await photo(page, '393-bars-scroll');
  await getClose(dialog).tap();
  await restored(page, dialog, opener, before);
  await photo(page, '393-docked-return');

  const chapter = page.locator('#' + chapters[0].id);
  await at(page, chapter, 80);
  await chapter.getByTestId('story-jump-qh-400').tap();
  const detail = chapter.getByTestId('story-detail');
  await detail.getByRole('heading', { name: /青海反超北京/ }).waitFor();
  const qinghaiBill = (await detail.locator('dd').first().innerText()).replace('¥', '');
  const chapterOpener = getOpener(chapter);
  await at(page, chapterOpener, 665);
  await target(chapterOpener);
  await photo(page, '393-chapter-actions');
  const selected = await snapshot(page);
  await chapterOpener.tap();
  const qinghai = { title: /青海反超北京/, focus: 'QH', readout: qinghaiBill };
  await checkChart(dialog, chapters[0], qinghai);
  await probeReaderTouch(page, dialog, cdp, chapters[0].id);
  assert.deepEqual(await snapshot(page), selected);
  await photo(page, '393-qinghai');
  await getTab(dialog, chapters[1]).tap();
  await getTab(dialog, chapters[0]).tap();
  await checkChart(dialog, chapters[0], qinghai);
  await getClose(dialog).tap();
  await restored(page, dialog, chapterOpener, selected);

  const share = chapter.getByRole('button', { name: '分享这张图' });
  await share.tap();
  const card = page.getByTestId('share-card-modal');
  const image = card.getByTestId('share-card-image');
  await image.waitFor();
  const targetUrl = new URL(await decode(page, await image.getAttribute('src')));
  assert.equal(targetUrl.searchParams.get('p'), 'QH');
  assert.equal(targetUrl.searchParams.get('k'), '400');
  assert.equal(targetUrl.hash, '#story-reversal');
  await photo(page, '393-share');
  await card.getByRole('button', { name: '关闭分享卡片弹窗' }).tap();
  await restored(page, card, share, selected);

  await getNav(page).getByRole('link', { name: '31 省榜' }).tap();
  await page.waitForURL('**#ranking');
  await opener.tap();
  await dialog.waitFor();
  await page.goBack();
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(new URL(page.url()).hash, '');
  await page.goForward();
  await page.waitForURL('**#ranking');
  assert.equal(await dialog.count(), 0);
  assert.equal((await snapshot(page)).entries, selected.entries + 1);
  console.log(JSON.stringify({ reader: 'phone', before, selected, qinghaiBill, share: targetUrl.href }));
  await run.close();
}

async function narrow(browser, base) {
  const run = await openPage(browser, base, narrowViewport, { suffix });
  const { page } = run;
  const opener = getDock(page);
  await at(page, page.locator('#story-reverse-tier'), 110);
  if (!await opener.isVisible()) await photo(page, '320-missing');
  assert.ok(await opener.isVisible(), 'missing entry at 320 px');
  await target(opener);
  await target(getNav(page).getByRole('link', { name: '口径与来源' }), 14);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth));
  const inlineHeight = (await page.locator('#story-reversal .story-reversal-svg').boundingBox()).height;
  await opener.tap();
  const dialog = getReader(page);
  await checkChart(dialog, chapters[0]);
  await checkPortraitCurve(page, dialog, inlineHeight);
  for (const item of chapters) await target(getTab(dialog, item));
  await target(getClose(dialog));
  await photo(page, '320-reader');
  await page.setViewportSize({ width: 700, height: 320 });
  await page.waitForFunction(() => Math.abs(document.querySelector('dialog .story-reversal-svg').viewBox.baseVal.height - 350) < 1);
  await checkChart(dialog, chapters[0]);
  await getTab(dialog, chapters[1]).tap();
  await checkChart(dialog, chapters[1]);
  await target(getClose(dialog));
  await target(getTab(dialog, chapters[2]));
  await photo(page, '320-rotated');
  await getClose(dialog).tap();
  await dialog.waitFor({ state: 'hidden' });
  assert.ok(await opener.evaluate(el => document.activeElement === el));
  await run.close();
}

module.exports = { desktop, phone, narrow };
