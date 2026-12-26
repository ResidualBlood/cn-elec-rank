const assert = require('node:assert/strict');
const { at, decode, openPage, scrollAboveViewport, snap } = require('./browser.cjs');
const { withNativeTab } = require('./visibility.cjs');

const desktop = { width: 1440, height: 900 };
const wide = { width: 1920, height: 955 };
const phone = { width: 393, height: 852 };
const narrow = { width: 320, height: 700 };
const reversal = {
  id: 'story-reversal', graphic: '.story-reversal-svg', readout: 'story-act1-tooltip',
  trigger: 'story-jump-qh-400', code: 'QH', bill: '205.84',
  readings: ['¥77.92', '¥138.13', '¥273.55'],
};
const flow = {
  id: 'story-reverse-tier', graphic: '.story-flow-canvas', readout: 'story-flow-hud',
  trigger: 'story-jump-xz-summer', code: 'XZ', bill: '159.25', mode: 'summer_jul',
  readings: ['¥90.65', '¥124.95', '¥193.55'],
};
const sampleKwh = [200, 300, 500];

async function watchPreview(page) {
  await page.evaluate(() => {
    const preview = document.querySelector('.story-preview');
    const selected = () => preview.querySelector('button[aria-pressed="true"]').textContent;
    let previous = selected();
    window.previewReadings = [];
    window.previewStart = performance.now();
    new MutationObserver(() => {
      const label = selected();
      if (label !== previous) {
        const text = preview.querySelector('.story-preview-findings > [aria-hidden="false"]').innerText;
        const href = preview.querySelector('a').getAttribute('href');
        window.previewReadings.push({ ms: Math.round(performance.now() - window.previewStart), label, text, href });
        previous = label;
      }
    }).observe(preview, { attributeFilter: ['aria-pressed'], subtree: true });
  });
}

async function waitForPreview(page, count, timeout, label, artifact) {
  try {
    await page.waitForFunction(number => window.previewReadings.length >= number, count, { timeout });
  } catch (error) {
    if (error.name !== 'TimeoutError') throw error;
  }
  const readings = await page.evaluate(() => window.previewReadings.slice());
  await snap(page, artifact);
  console.log(JSON.stringify({ preview: label, readings }));
  assert.ok(readings.length >= count, label + ' should change ' + count + ' times while playback retains focus');
  return readings;
}

async function previewPlayback(browser, base, mobile) {
  const run = await openPage(browser, base, mobile ? phone : desktop, {
    motion: 'no-preference', suffix: '?p=JS&k=310',
  });
  const { page } = run;
  const device = mobile ? 'phone' : 'desktop';
  const preview = page.locator('.story-preview');
  const selected = () => preview.locator('[aria-pressed=true]').innerText();
  const act = (element) => mobile ? element.tap() : element.click();
  const pause = preview.getByRole('button', { name: '暂停故事轮换' });
  const play = preview.getByRole('button', { name: '播放故事轮换' });
  const link = preview.locator('a');
  const main = page.getByTestId('hero-monthly-bill');
  const bill = await main.innerText();

  await at(page, preview, mobile ? 435 : 440);
  await act(preview.getByRole('button', { name: '西藏' }));
  await play.waitFor();
  assert.match(await link.innerText(), /7 月夏季.*400 度[\s\S]*西藏.*159\.25/);
  assert.equal(new URL(await link.getAttribute('href'), base).hash, '#story-reverse-tier');
  await watchPreview(page);
  await act(play);
  await pause.waitFor();
  if (!mobile) await page.mouse.move(20, 260);
  assert.equal(await pause.evaluate(el => el === document.activeElement), true);
  await snap(page, 'explore-' + device + '-play-started');
  const first = await waitForPreview(page, 2, 13500, device, 'explore-' + device + '-play-followup');
  assert.deepEqual(first.map(item => item.label), ['青海', '上海']);
  assert.ok(first[1].ms - first[0].ms >= 3800, JSON.stringify(first));
  assert.equal(await pause.evaluate(el => el === document.activeElement), true);
  await act(pause);
  const pausedAt = await selected();
  await page.waitForTimeout(8600);
  assert.equal(await selected(), pausedAt);
  assert.equal((await page.evaluate(() => window.previewReadings)).length, 2);

  if (!mobile) {
    await page.keyboard.press('Space');
    await pause.waitFor();
    await page.waitForFunction(() => window.previewReadings.length === 3);
    await link.hover();
    await page.waitForTimeout(4400);
    assert.equal((await page.evaluate(() => window.previewReadings)).length, 3);
    await page.keyboard.press('Shift+Tab');
    assert.ok(await link.evaluate(el => el === document.activeElement));
    await page.mouse.move(12, 410);
    await page.waitForTimeout(4400);
    assert.equal((await page.evaluate(() => window.previewReadings)).length, 3);
    await page.keyboard.press('Tab');
    assert.ok(await pause.evaluate(el => el === document.activeElement));
    const capped = await waitForPreview(page, 6, 15500, 'keyboard replay cap', 'explore-keyboard-cap');
    assert.deepEqual(capped.slice(2).map(item => item.label), ['潮汕', '西藏', '青海', '上海']);
    await play.waitFor();
    await page.keyboard.press('Enter');
    await pause.waitFor();
    await page.waitForFunction(() => window.previewReadings.length === 7);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.waitForTimeout(4400);
    assert.equal((await page.evaluate(() => window.previewReadings)).length, 7);
    assert.equal(await preview.locator('.story-preview-play').count(), 0);
  }

  assert.equal(await main.innerText(), bill);
  assert.equal(new URL(page.url()).search, '?p=JS&k=310');
  const chosen = mobile ? '西藏' : '青海';
  await act(preview.getByRole('button', { name: chosen }));
  await act(link);
  await page.waitForURL(mobile ? '**#story-reverse-tier' : '**#story-reversal');
  assert.match(await page.locator(new URL(page.url()).hash).getByTestId('story-detail').innerText(),
    mobile ? /西藏 7 月[\s\S]*159\.25/ : /400 度时，青海反超北京/);
  assert.equal(await main.innerText(), bill);
  assert.equal(new URL(page.url()).search, '?p=JS&k=310');
  await run.close();
}

async function previewVisibility(runtime) {
  await withNativeTab(runtime, async ({ page, key, base }) => {
    await page.goto(base + '?p=JS&k=310', { waitUntil: 'domcontentloaded' });
    const preview = page.locator('.story-preview');
    const pause = preview.getByRole('button', { name: '暂停故事轮换' });
    const placement = () => preview.evaluate(element => {
      const { top, bottom, height } = element.getBoundingClientRect();
      const visibleHeight = Math.max(0, Math.min(bottom, innerHeight) - Math.max(top, 0));
      return {
        top, bottom, height, visibleRatio: visibleHeight / height,
        scroll: scrollY, viewportHeight: innerHeight,
        statementTop: document.querySelector('#statement').getBoundingClientRect().top,
        fonts: document.fonts.status,
        observerInView: element.dataset.inView === 'true',
        playbackFocused: document.activeElement === element.querySelector('.story-preview-play'),
      };
    });
    await at(page, preview, 460);
    await preview.getByRole('button', { name: '西藏' }).click();
    await watchPreview(page);
    await preview.getByRole('button', { name: '播放故事轮换' }).click();
    await pause.waitFor();
    await page.mouse.move(15, 410);
    assert.ok(await pause.evaluate(button => button === document.activeElement));
    const onScreen = await placement();
    assert.ok(onScreen.observerInView && onScreen.visibleRatio >= 0.25, JSON.stringify(onScreen));
    await at(page, page.locator('#statement'), 100);
    console.log(JSON.stringify({ preview: 'previous statement placement', onScreen, placement: await placement() }));

    await scrollAboveViewport(page, '.story-preview');
    await page.waitForFunction(() => document.querySelector('.story-preview').dataset.inView === 'false', null, { timeout: 2000 });
    const offscreen = await placement();
    await page.waitForTimeout(4900);
    const held = await placement();
    console.log(JSON.stringify({ preview: 'held above viewport', offscreen, held }));
    assert.ok(held.bottom <= 0 && !held.observerInView && held.playbackFocused, JSON.stringify(held));
    assert.equal(await page.evaluate(() => document.hidden), false);
    assert.equal(await page.evaluate(() => window.previewReadings.length), 0);
    await snap(page, 'explore-preview-offscreen');

    await at(page, preview, 460);
    await page.waitForFunction(() => window.previewReadings.length === 1);
    key('t');
    await page.evaluate(() => new Promise(resolve => {
      if (document.hidden) resolve();
      else document.addEventListener('visibilitychange', resolve, { once: true });
    }));
    assert.equal(await page.evaluate(() => document.hidden), true);
    await page.waitForTimeout(4900);
    assert.equal(await page.evaluate(() => window.previewReadings.length), 1);
    key('w');
    await page.waitForFunction(() => !document.hidden && window.previewReadings.length === 2);
    console.log(JSON.stringify({ preview: 'offscreen and native background tab', changes: await page.evaluate(() => window.previewReadings) }));
  });
}

function chartAt(page, kind) {
  const chapter = page.locator('#' + kind.id);
  return {
    chapter,
    graphic: chapter.locator(kind.graphic),
    readout: chapter.getByTestId(kind.readout),
    trigger: chapter.getByTestId(kind.trigger),
    detail: chapter.getByTestId('story-detail'),
  };
}

function pointFor(box, kind, kwh) {
  const pad = box.width < 680 ? [42, 20] : Array(2).fill(Math.max(56, Math.min(140, box.width * 0.065)));
  const [left, right] = kind === reversal ? [box.width * 56 / 640, box.width * 64 / 640] : pad;
  return {
    x: Math.round(box.x + left + (box.width - left - right) * kwh / 600),
    y: Math.round(box.y + box.height * 0.46),
  };
}

async function readSample(chart, kind, kwh, bill) {
  const text = await chart.readout.innerText().catch(error => {
    if (error.name === 'TimeoutError') return '';
    throw error;
  });
  assert.ok(text.includes(kwh + ' 度/月') && text.includes(bill), kind.id + ' expected ' + kwh + ' 度/月 and ' + bill + ', saw ' + text);
  assert.match(text, /临时读数/);
  return text.replace(/\s+/g, ' ');
}

async function readFlowMarkers(graphic, point) {
  return graphic.evaluate((canvas, x) => {
    const rect = canvas.getBoundingClientRect();
    const ctx = canvas.getContext('2d');
    const scale = canvas.width / rect.width;
    const center = (x - rect.x) * scale;
    const start = Math.round(center) - 4;
    const width = 5 + Math.ceil(6 * scale);
    const top = Math.round(32 * scale);
    const pixels = ctx.getImageData(start, top, width, Math.round((rect.height - 74) * scale)).data;
    const line = Array.from({ length: 9 }, (_, col) => {
      let dark = 0;
      for (let i = 0; i < pixels.length / (width * 4); i++) {
        const [r, g, b, a] = pixels.subarray((i * width + col) * 4, (i * width + col) * 4 + 4);
        if (a >= 70 && a <= 240 && Math.max(r, g, b) <= 90 && Math.max(r, g, b) - Math.min(r, g, b) <= 22) dark++;
      }
      return dark;
    });
    const dotColumn = line.indexOf(Math.max(...line)) + Math.round(4 * scale);
    let runStart = 0;
    let runLength = 0;
    let longest = 0;
    let dotCenter = null;
    for (let row = 0; row < pixels.length / (width * 4); row++) {
      const [r, g, b, a] = pixels.subarray((row * width + dotColumn) * 4, (row * width + dotColumn) * 4 + 4);
      if (a >= 245 && r >= 248 && g >= 247 && b >= 244) {
        if (runLength === 0) runStart = row;
        runLength++;
        if (runLength > longest) {
          longest = runLength;
          dotCenter = (top + (row + runStart) / 2) / scale;
        }
      } else {
        runLength = 0;
      }
    }
    return { line, dotY: longest >= 3 * scale ? dotCenter : null, longest };
  }, point.x);
}

async function readMarkers(chart, kind, point) {
  if (kind === reversal) {
    const coords = await chart.graphic.evaluate(svg => {
      const marker = svg.querySelector('g[pointer-events="none"]');
      if (!marker) return null;
      const line = marker.querySelector('line');
      const circles = [...marker.querySelectorAll('circle')];
      const paths = [...svg.querySelectorAll('[data-story-series] path:not(.story-series-leader)')];
      const screenX = svg.createSVGPoint();
      const lineX = Number(line.getAttribute('x1'));
      screenX.x = lineX;
      return {
        x: screenX.matrixTransform(svg.getScreenCTM()).x,
        dots: circles.map(circle => {
          const path = paths.find(series => series.getAttribute('stroke') === circle.getAttribute('stroke'));
          let low = 0;
          let high = path.getTotalLength();
          while (high - low > 0.05) {
            const middle = (low + high) / 2;
            if (path.getPointAtLength(middle).x < lineX) low = middle;
            else high = middle;
          }
          return [Number(circle.getAttribute('cx')), Number(circle.getAttribute('cy')), path.getPointAtLength(high).y];
        }),
        lineX,
        bottom: svg.viewBox.baseVal.height - 38,
      };
    });
    assert.ok(coords && Math.abs(coords.x - point.x) <= 2, JSON.stringify(coords));
    assert.equal(coords.dots.length, 5);
    assert.ok(coords.dots.every(([x, y, plottedY]) => x === coords.lineX && y > 28 && y < coords.bottom && Math.abs(y - plottedY) < 1), JSON.stringify(coords));
    return coords;
  }
  const pixels = await readFlowMarkers(chart.graphic, point);
  assert.ok(Math.max(...pixels.line) > 20, 'Canvas should paint the reference line at ' + point.x + ': ' + JSON.stringify(pixels));
  assert.ok(pixels.dotY !== null, 'Canvas should paint the selected intersection at ' + point.x + ': ' + JSON.stringify(pixels));
  return pixels;
}

async function inspectSamples(page, chart, kind, move, artifact) {
  const box = await chart.graphic.boundingBox();
  const results = [];
  for (const [index, kwh] of sampleKwh.entries()) {
    const point = pointFor(box, kind, kwh);
    await move(point, index, box);
    await page.evaluate(() => new Promise(requestAnimationFrame));
    let sample;
    try {
      const text = await readSample(chart, kind, kwh, kind.readings[index]);
      const marks = await readMarkers(chart, kind, point);
      const layout = await chart.readout.evaluate(element => ({
        scroll: scrollY,
        readout: element.getBoundingClientRect().height,
        fonts: document.fonts.status,
      }));
      const plot = await chart.graphic.boundingBox();
      layout.plotTop = plot.y;
      const readoutBox = await chart.readout.boundingBox();
      assert.ok(readoutBox.y >= plot.y + plot.height, JSON.stringify({ readoutBox, plot }));
      sample = { kwh, text, marks, layout };
    } catch (error) {
      await snap(page, artifact + '-failed');
      throw error;
    }
    results.push(sample);
  }
  if (kind === reversal) {
    assert.notDeepEqual(results[0].marks.dots.map(dot => dot[1]), results[2].marks.dots.map(dot => dot[1]));
  } else {
    assert.ok(results[0].marks.dotY < results[1].marks.dotY && results[1].marks.dotY < results[2].marks.dotY);
  }
  await snap(page, artifact);
  console.log(JSON.stringify({ chart: artifact, results }));
  return box;
}

async function assertShare(page, chart, kind) {
  const trigger = chart.chapter.getByRole('button', { name: '分享这张图' });
  await trigger.click();
  const modal = page.getByTestId('share-card-modal');
  const image = modal.getByTestId('share-card-image');
  await image.waitFor();
  const encoded = await decode(page, await image.getAttribute('src'));
  assert.equal(encoded, await decode(page, await modal.getByTestId('share-card-qr').getAttribute('src')));
  const url = new URL(encoded);
  assert.equal(url.hash, '#' + kind.id);
  assert.equal(url.searchParams.get('p'), kind.code);
  assert.equal(url.searchParams.get('k'), '400');
  assert.equal(url.searchParams.get('m'), kind.mode ?? null);
  await snap(page, 'explore-share-' + kind.code);
  await modal.getByRole('button', { name: '关闭分享卡片弹窗' }).click();
  await modal.waitFor({ state: 'detached' });
  assert.equal(await trigger.evaluate(element => element === document.activeElement), true);
  console.log(JSON.stringify({ share: url.pathname + url.search + url.hash }));
  return url;
}

async function chaptersMouse(browser, base) {
  const run = await openPage(browser, base, wide, { suffix: '?p=JS&k=310' });
  const { page, context } = run;
  await page.waitForLoadState('load');
  await page.evaluate(() => document.fonts.ready);
  const stableBill = await page.getByTestId('hero-monthly-bill').innerText();

  for (const kind of [reversal, flow]) {
    const chart = chartAt(page, kind);
    await at(page, chart.trigger, 250);
    await chart.trigger.click();
    await at(page, chart.graphic, 335);
    assert.match(await chart.detail.innerText(), new RegExp(kind.bill.replace('.', '\\.')));
    await inspectSamples(page, chart, kind, point => page.mouse.move(point.x, point.y, { steps: 5 }), 'explore-mouse-' + kind.code);
    await page.mouse.move(6, 200);
    assert.match(await chart.readout.innerText(), /400 度\/月/);
    const slider = chart.chapter.getByRole('slider');
    await chart.trigger.focus();
    const tabPath = [];
    for (let i = 0; i < 5 && !await slider.evaluate(el => el === document.activeElement); i++) {
      await page.keyboard.press('Tab');
      tabPath.push(await page.evaluate(() => document.activeElement.getAttribute('role') || document.activeElement.tagName));
    }
    assert.equal(tabPath.at(-1), 'slider', JSON.stringify(tabPath));
    await page.keyboard.press('ArrowLeft');
    assert.match(await chart.readout.innerText(), /临时读数.*395 度\/月/s);
    await page.keyboard.press('Home');
    assert.match(await chart.readout.innerText(), /0 度\/月/);
    await page.keyboard.press('End');
    assert.match(await chart.readout.innerText(), /600 度\/月/);
    await page.keyboard.press('Escape');
    assert.match(await chart.readout.innerText(), /400 度\/月/);
    assert.equal(await chart.trigger.getAttribute('aria-expanded'), 'true');
    await page.keyboard.press('ArrowRight');
    assert.match(await chart.readout.innerText(), /临时读数.*405 度\/月/s);
    const link = await assertShare(page, chart, kind);
    assert.match(await chart.readout.innerText(), /400 度\/月/);
    assert.equal(await chart.trigger.getAttribute('aria-expanded'), 'true');
    assert.equal(await page.getByTestId('hero-monthly-bill').innerText(), stableBill);
    assert.equal(new URL(page.url()).search, '?p=JS&k=310');

    const landing = await context.newPage();
    await landing.goto(link.href, { waitUntil: 'domcontentloaded' });
    const opened = chartAt(landing, kind);
    await opened.detail.waitFor();
    assert.match(await opened.detail.innerText(), new RegExp(kind.bill.replace('.', '\\.')));
    assert.match(await opened.readout.innerText(), /400 度\/月/);
    await landing.close();
    await page.bringToFront();

    const apply = chart.detail.getByRole('button', { name: '用此条件看账单' });
    await apply.click();
    await page.waitForURL('**#statement');
    assert.equal(new URL(page.url()).searchParams.get('k'), '400');
    assert.equal(new URL(page.url()).searchParams.get('p'), kind.code);
    await page.goBack();
    assert.equal(new URL(page.url()).search, '?p=JS&k=310');
    assert.equal(await chart.trigger.getAttribute('aria-expanded'), 'true');
    assert.match(await chart.readout.innerText(), /400 度\/月/);
    await page.goForward();
    await page.waitForURL('**#statement');
    assert.equal(new URL(page.url()).searchParams.get('p'), kind.code);
    await page.goBack();
    assert.equal(await chart.trigger.getAttribute('aria-expanded'), 'true');

    if (kind === flow) {
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await at(page, chart.graphic, 315);
      await page.waitForFunction(() => {
        const canvas = document.querySelector('.story-flow-canvas');
        return canvas.dataset.paused === 'false' && canvas.dataset.revealProgress === '1.00';
      });
      await inspectSamples(page, chart, kind, point => page.mouse.move(point.x, point.y, { steps: 5 }), 'explore-motion-XZ');
    }
  }
  await run.close();
}

function touchEvent(cdp, kind, point) {
  return cdp.send('Input.dispatchTouchEvent', { type: kind, touchPoints: point ? [point] : [] });
}

async function probeReaderTouch(page, dialog, cdp, chapterId) {
  const kind = chapterId === reversal.id ? reversal : flow;
  const chart = { graphic: dialog.locator(kind.graphic), readout: dialog.getByTestId(kind.readout) };
  const originalScroll = await chart.graphic.evaluate(el => el.closest('.story-reader-scroll').scrollTop);
  await inspectSamples(page, chart, kind, async (point, index, bounds) => {
    if (index === 0) {
      const start = kind === reversal ? pointFor(bounds, kind, 330) : { x: point.x - 30, y: point.y };
      assert.ok(await chart.graphic.evaluate((el, { x, y }) => el.contains(document.elementFromPoint(x, y)), start));
      await touchEvent(cdp, 'touchStart', start);
    }
    await touchEvent(cdp, 'touchMove', point);
  }, 'reader-probe-' + kind.code);
  assert.equal(await chart.graphic.evaluate(el => el.closest('.story-reader-scroll').scrollTop), originalScroll);
  await touchEvent(cdp, 'touchEnd');
  assert.equal(await chart.graphic.getAttribute('aria-valuenow'), '400');
  assert.doesNotMatch(await chart.readout.innerText(), /临时读数/);
}

async function chaptersTouch(browser, base) {
  for (const kind of [reversal, flow]) {
    const run = await openPage(browser, base, phone, { suffix: '?p=JS&k=310' });
    const { page, context } = run;
    await page.waitForLoadState('load');
    await page.evaluate(() => document.fonts.ready);
    const cdp = await context.newCDPSession(page);
    const chart = chartAt(page, kind);
    await at(page, chart.trigger, 270);
    await chart.trigger.tap();
    await chart.detail.waitFor();
    assert.equal(await chart.trigger.getAttribute('aria-expanded'), 'true');
    await at(page, chart.graphic, 290);
    const box = await inspectSamples(page, chart, kind, async (point, i, bounds) => {
      if (i === 0) {
        const start = kind === reversal ? pointFor(bounds, kind, 330) : { x: point.x - 30, y: point.y };
        if (kind === reversal) {
          const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.tagName, start);
          assert.equal(hit, 'rect');
        }
        await touchEvent(cdp, 'touchStart', start);
      }
      await touchEvent(cdp, 'touchMove', point);
    }, 'explore-touch-' + kind.code);
    const followed = await chart.graphic.boundingBox();
    if (Math.abs(followed.y - box.y) > 2) await snap(page, 'explore-scroll-' + kind.code + '-failed');
    assert.ok(Math.abs(followed.y - box.y) <= 2, JSON.stringify({ chapter: kind.id, box, followed }));
    await touchEvent(cdp, 'touchCancel');
    assert.match(await chart.readout.innerText(), /400 度\/月/);
    assert.doesNotMatch(await chart.readout.innerText(), /临时读数/);
    assert.equal(await chart.trigger.getAttribute('aria-expanded'), 'true');

    const before = await page.evaluate(() => scrollY);
    const first = pointFor(await chart.graphic.boundingBox(), kind, 400);
    await touchEvent(cdp, 'touchStart', first);
    assert.match(await chart.readout.innerText(), /400 度\/月/);
    await touchEvent(cdp, 'touchMove', { x: first.x, y: first.y - 15 });
    await touchEvent(cdp, 'touchMove', { x: first.x, y: first.y - 115 });
    await touchEvent(cdp, 'touchMove', { x: first.x, y: first.y - 175 });
    await touchEvent(cdp, 'touchEnd');
    await page.waitForFunction(previous => scrollY >= previous + 55, before);
    console.log(JSON.stringify({ touchScroll: kind.id, before, after: await page.evaluate(() => scrollY) }));
    assert.doesNotMatch(await chart.readout.innerText(), /临时读数/);
    assert.equal(await chart.trigger.getAttribute('aria-expanded'), 'true');

    await chart.trigger.tap();
    await chart.detail.waitFor({ state: 'detached' });
    await at(page, chart.graphic, 260);
    const closed = pointFor(await chart.graphic.boundingBox(), kind, 300);
    await touchEvent(cdp, 'touchStart', { x: closed.x - 28, y: closed.y });
    await touchEvent(cdp, 'touchMove', closed);
    await readSample(chart, kind, 300, kind.readings[1]);
    await touchEvent(cdp, 'touchEnd');
    if (kind === reversal) await chart.readout.waitFor({ state: 'detached' });
    else assert.match(await chart.readout.innerText(), /400 度\/月/);
    assert.equal(await chart.trigger.getAttribute('aria-expanded'), 'false');
    assert.equal(new URL(page.url()).search, '?p=JS&k=310');
    await run.close();
  }

  const small = await openPage(browser, base, narrow, { suffix: '?p=QH&k=400#story-reversal' });
  await small.page.waitForLoadState('load');
  await small.page.evaluate(() => document.fonts.ready);
  const chart = chartAt(small.page, reversal);
  await chart.detail.waitFor();
  await at(small.page, chart.graphic, 175);
  assert.equal(await small.page.evaluate(() => document.documentElement.scrollWidth), 320);
  const smallTouch = await small.context.newCDPSession(small.page);
  const target = pointFor(await chart.graphic.boundingBox(), reversal, 500);
  await touchEvent(smallTouch, 'touchStart', { x: target.x - 30, y: target.y });
  await touchEvent(smallTouch, 'touchMove', target);
  await readSample(chart, reversal, 500, reversal.readings[2]);
  await snap(small.page, 'explore-touch-320');
  await touchEvent(smallTouch, 'touchEnd');
  await at(small.page, small.page.locator('#source-index'), 620);
  const nearBottom = await small.page.evaluate(() => scrollY);
  await touchEvent(smallTouch, 'touchStart', { x: 155, y: 515 });
  await touchEvent(smallTouch, 'touchMove', { x: 155, y: 490 });
  await touchEvent(smallTouch, 'touchMove', { x: 155, y: 355 });
  await touchEvent(smallTouch, 'touchMove', { x: 155, y: 195 });
  await touchEvent(smallTouch, 'touchEnd');
  await small.page.waitForFunction(previous => scrollY > previous + 25
    && document.querySelector('.editorial-footer').getBoundingClientRect().bottom <= innerHeight + 2, nearBottom);
  assert.equal(await small.page.evaluate(() => document.documentElement.scrollWidth), 320);
  await snap(small.page, 'explore-bottom-320');
  await small.close();
}

module.exports = { previewPlayback, previewVisibility, chaptersMouse, chaptersTouch, probeReaderTouch };
