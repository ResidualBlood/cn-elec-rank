const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { createHash } = require('node:crypto');
const { at, decode, metric, openPage, scrollAboveViewport, snap } = require('./browser.cjs');

const chapterCases = [
  { id: 'story-reversal', trigger: 'story-jump-sh-400', graphic: '.story-reversal-svg', select: '[data-story-focus="SH"]', text: '253.80', code: 'SH', kwh: '400', mode: null, bill: '253.80' },
  { id: 'story-reverse-tier', trigger: 'story-jump-xz-summer', graphic: '.story-flow-canvas', select: '[data-story-focus="XZ"]', text: '159.25', code: 'XZ', kwh: '400', mode: 'summer_jul', bill: '159.25' },
  { id: 'story-subregions', trigger: 'story-view-tide', graphic: '[data-testid="story-bar-GD-gd-9"]', select: '[data-story-selected="true"]', text: '135.78', code: 'GD', kwh: '200', mode: null, bill: '135.78' },
];
const phone = { width: 393, height: 852 };
const desktop = { width: 1440, height: 900 };
async function scene(page, data) {
  const chapter = page.locator('#' + data.id);
  await at(page, chapter);
  return { chapter, trigger: chapter.getByTestId(data.trigger), graphic: chapter.locator(data.graphic) };
}

async function checkChapters(browser, base) {
  const run = await openPage(browser, base, phone, { suffix: '?p=JS&k=600' });
  const { page } = run;
  const measurements = [];
  for (const item of chapterCases) {
    const { chapter, trigger, graphic } = await scene(page, item);
    await snap(page, 'mobile-' + item.id + '-before');
    const before = await metric(graphic);
    await trigger.tap();
    await chapter.locator(item.select).first().waitFor();
    const detail = chapter.getByTestId('story-detail');
    await detail.waitFor();
    assert.match(await detail.innerText(), new RegExp(item.text));
    const after = await metric(graphic);
    assert.equal(after.scroll, before.scroll, item.id + ' scrolled when opened');
    assert.equal(new URL(page.url()).search, '?p=JS&k=600');
    await snap(page, 'mobile-' + item.id + '-after');
    measurements.push({ id: item.id, before, after });
    {
      const notes = detail.getByText('计算说明');
      await notes.tap();
      assert.equal(await detail.locator('details').getAttribute('open'), '');
      await notes.tap();
      const billButton = detail.getByRole('button', { name: '用此条件看账单' });
      const position = await metric(billButton);
      await billButton.tap();
      await page.waitForURL('**#statement');
      await page.waitForFunction((bill) => document.querySelector('[data-testid="hero-monthly-bill"]').textContent.includes(bill), item.bill);
      assert.equal(new URL(page.url()).hash, '#statement');
      if (item.code === 'GD') assert.equal(new URL(page.url()).searchParams.get('r'), 'GD:gd-9');
      await page.goBack();
      await page.waitForFunction(id => document.activeElement?.id === id, await billButton.getAttribute('id'));
      assert.equal(new URL(page.url()).search, '?p=JS&k=600');
      const restored = await metric(billButton);
      assert.ok(Math.abs(restored.top - position.top) <= 2, JSON.stringify({ restored, position }));
      if (item.mode) {
        await page.goForward();
        await page.waitForURL('**#statement');
        assert.equal(new URL(page.url()).searchParams.get('m'), item.mode);
        await page.getByTestId('hero-monthly-bill').filter({ hasText: item.bill }).waitFor();
        await page.goBack();
        assert.equal(new URL(page.url()).search, '?p=JS&k=600');
        await detail.getByRole('button', { name: '用此条件看账单' }).waitFor();
      }
    }
    await detail.getByRole('button', { name: '收起本段说明' }).tap();
    assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
  }
  console.log(JSON.stringify({ chapters: measurements }));
  await run.close();
  for (const row of measurements) {
    assert.ok(row.after.visible >= row.after.height * 0.92, JSON.stringify(row));
  }
}

async function checkStoryReadability(browser, base) {
  const graph = await openPage(browser, base, desktop, { suffix: '?p=QH&k=400#story-reversal' });
  const chart = graph.page.locator('.story-reversal-svg');
  const captions = await chart.evaluate(svg => {
    const paths = [...svg.querySelectorAll('[data-story-series] path:not(.story-series-leader)')];
    const dots = [...svg.querySelectorAll('circle')];
    return [...svg.querySelectorAll('.story-crossover-caption')].map(label => {
      const box = label.getBBox();
      const hits = (x, y, padding) => x >= box.x - padding && x <= box.x + box.width + padding
        && y >= box.y - padding && y <= box.y + box.height + padding;
      const crossedBy = paths.filter(line => {
        const length = line.getTotalLength();
        for (let distance = 0; distance <= length; distance += 1) {
          const point = line.getPointAtLength(distance);
          if (hits(point.x, point.y, 2)) return true;
        }
        return false;
      }).map(line => line.parentElement.dataset.storySeries);
      const collision = dots.some(dot => hits(dot.cx.baseVal.value, dot.cy.baseVal.value, dot.r.baseVal.value + 1));
      return { text: label.textContent, crossedBy, collision };
    });
  });
  await snap(graph.page, 'chapter-readability-crossover');
  await graph.close();

  const region = await openPage(browser, base, phone, { suffix: '?p=GD&r=GD:gd-9&k=200#story-subregions' });
  const chapter = region.page.locator('#story-subregions');
  const title = (await chapter.locator('h2').innerText()).trim();
  const summary = await chapter.getByTestId('story-detail').innerText();
  const prose = await chapter.locator('.story-prose').innerText();
  await snap(region.page, 'chapter-readability-region');
  await region.close();
  console.log(JSON.stringify({ captions, title }));
  assert.equal(captions.length, 3);
  assert.deepEqual(captions.filter(item => item.crossedBy.length || item.collision), []);
  assert.equal(title, '同用 200 度，广东潮汕比上海贵');
  assert.match(prose, /广东分 9 个价区/);
  assert.match(summary, /135\.78/);
}

async function checkStoryHistory(browser, base) {
  const run = await openPage(browser, base, desktop, { suffix: '?p=JS&k=310' });
  const { page } = run;
  const preview = page.locator('.story-preview');
  const chapter = page.locator('#story-reversal');
  const detail = chapter.getByTestId('story-detail');
  await preview.getByRole('button', { name: '上海' }).click();
  await preview.locator('a').click();
  await page.waitForURL('**#story-reversal');
  await detail.getByText('400 度时，上海退至第 7').waitFor();
  await detail.getByRole('button', { name: '用此条件看账单' }).click();
  await page.waitForURL('**p=SH&k=400#statement');
  await preview.getByRole('button', { name: '青海' }).click();
  await preview.locator('a').click();
  await page.waitForURL('**#story-reversal');
  await detail.getByText('400 度时，青海反超北京').waitFor();
  await page.goBack();
  await page.waitForURL('**p=SH&k=400#statement');
  await page.goBack();
  await page.waitForURL('**p=JS&k=310#story-reversal');
  assert.match(await detail.innerText(), /400 度时，上海退至第 7/);
  await chapter.getByRole('button', { name: '分享这张图' }).click();
  const modal = page.getByTestId('share-card-modal');
  const url = new URL(await decode(page, await modal.getByTestId('share-card-qr').getAttribute('src')));
  assert.equal(url.searchParams.get('p'), 'SH');
  assert.equal(url.hash, '#story-reversal');
  await modal.getByRole('button', { name: '关闭分享卡片弹窗' }).click();
  await page.goForward();
  await page.goForward();
  await page.waitForURL('**p=SH&k=400#story-reversal');
  assert.match(await detail.innerText(), /400 度时，青海反超北京/);
  await run.close();
}

async function checkModifiedStoryLink(browser, base) {
  const run = await openPage(browser, base, desktop, { suffix: '?p=SH&k=400' });
  const { page, context } = run;
  const preview = page.locator('.story-preview');
  await preview.getByRole('button', { name: '青海' }).click();
  const [opened] = await Promise.all([
    context.waitForEvent('page'),
    preview.locator('a').click({ modifiers: ['Control'] }),
  ]);
  await opened.getByTestId('story-detail').waitFor();
  const url = new URL(opened.url());
  assert.equal(url.searchParams.get('p'), 'QH');
  assert.equal(url.searchParams.get('k'), '400');
  assert.equal(url.hash, '#story-reversal');
  assert.match(await opened.getByTestId('story-detail').innerText(), /400 度时，青海反超北京/);
  assert.equal(new URL(page.url()).search, '?p=SH&k=400');
  assert.equal(new URL(page.url()).hash, '');
  await run.close();
}

async function checkUpdatedStorySelection(browser, base) {
  const run = await openPage(browser, base, desktop, { suffix: '?p=JS&k=310' });
  const { page } = run;
  const chapter = page.locator('#story-reversal');
  const detail = chapter.getByTestId('story-detail');
  const ranking = page.locator('.editorial-nav-links a[href="#ranking"]');
  await page.locator('.story-preview a').click();
  await page.waitForURL('**#story-reversal');
  await detail.getByText('400 度时，上海退至第 7').waitFor();
  await chapter.getByTestId('story-jump-qh-400').click();
  await detail.getByText('400 度时，青海反超北京').waitFor();
  await ranking.click();
  await page.waitForURL('**#ranking');
  await page.goBack();
  await page.waitForURL('**p=JS&k=310#story-reversal');
  assert.match(await detail.innerText(), /400 度时，青海反超北京/);
  await chapter.getByRole('button', { name: '分享这张图' }).click();
  const modal = page.getByTestId('share-card-modal');
  const url = new URL(await decode(page, await modal.getByTestId('share-card-qr').getAttribute('src')));
  assert.equal(url.searchParams.get('p'), 'QH');
  await modal.getByRole('button', { name: '关闭分享卡片弹窗' }).click();
  await page.reload();
  await detail.getByText('400 度时，青海反超北京').waitFor();
  await chapter.getByTestId('story-jump-sh-400').click();
  await ranking.click();
  await page.waitForURL('**#ranking');
  await page.goBack();
  await page.waitForURL('**p=JS&k=310#story-reversal');
  await detail.getByText('400 度时，上海退至第 7').waitFor();
  await detail.getByRole('button', { name: '收起本段说明' }).click();
  await ranking.click();
  await page.waitForURL('**#ranking');
  await page.goBack();
  await page.waitForURL('**p=JS&k=310#story-reversal');
  await detail.waitFor({ state: 'detached' });
  await run.close();
}

async function checkStoryEntryDefaults(browser, base) {
  const run = await openPage(browser, base, desktop, { suffix: '?p=QH&k=400#story-reversal' });
  const { page } = run;
  const detail = page.locator('#story-reversal').getByTestId('story-detail');
  await detail.getByText('400 度时，青海反超北京').waitFor();
  await page.locator('.editorial-nav-links a[href="#ranking"]').click();
  await page.waitForURL('**p=QH&k=400#ranking');
  await page.locator('.editorial-nav-links a[href="#story-reversal"]').click();
  await page.waitForURL('**p=QH&k=400#story-reversal');
  assert.equal(await detail.count(), 0);
  await page.goBack();
  await page.goBack();
  await page.waitForURL('**p=QH&k=400#story-reversal');
  await detail.getByText('400 度时，青海反超北京').waitFor();
  await page.goForward();
  await page.goForward();
  await page.waitForURL('**p=QH&k=400#story-reversal');
  assert.equal(await detail.count(), 0);
  await page.reload();
  await page.getByTestId('curve-current-reading').waitFor();
  assert.equal(await detail.count(), 0);
  await run.close();
}

const previewChange = (page, label) => page.waitForFunction((name) =>
  document.querySelector('.story-preview [aria-pressed="true"]')?.textContent === name, label, { timeout: 10000 });

async function checkPreview(browser, base, viewport) {
  const run = await openPage(browser, base, viewport, { motion: 'no-preference', suffix: '?p=JS&k=310' });
  const { page } = run;
  const mobile = viewport.width < 721;
  const device = mobile ? 'mobile' : 'desktop';
  const preview = page.getByRole('region', { name: '电价故事预告' });
  const link = preview.locator('a');
  const linkRect = () => link.boundingBox().then(({ x, y, width, height }) => ({ x, y, width, height }));
  const selected = () => preview.locator('[aria-pressed=true]').innerText();
  await at(page, page.locator('#statement'), 100);
  await page.waitForLoadState('load');
  await page.locator('.hero-controls-shell').evaluate(async (shell) => {
    await document.fonts.ready;
    await Promise.all(shell.getAnimations().map(animation => animation.finished));
  });
  await at(page, preview, mobile ? 620 : 680);
  assert.match(await page.getByTestId('curve-current-reading').innerText(), /310 度/);
  const firstPosition = await linkRect();
  const sampledFrom = await page.evaluate(() => performance.now());
  const readings = [];
  for (const label of ['上海', '潮汕', '西藏', '青海', '上海']) {
    await previewChange(page, label);
    await page.waitForTimeout(680);
    const id = new URL(await link.getAttribute('href'), page.url()).hash.slice(1);
    const text = await link.innerText();
    const needle = await preview.locator('.story-preview-needle').evaluate(el => {
      const style = getComputedStyle(el);
      return { axis: style.left, color: style.backgroundColor };
    });
    const activeStyle = await preview.locator('[aria-pressed=true]').evaluate(el =>
      getComputedStyle(el, '::before').transform);
    const ms = Math.round(await page.evaluate(() => performance.now()) - sampledFrom);
    readings.push({ label, id, text: text.replace(/\s+/g, ' ').trim(), ...needle, activeStyle, ms });
    assert.deepEqual(await linkRect(), firstPosition);
    if (label === '西藏') {
      const belowChart = await page.locator('.hero-controls-right').innerText();
      assert.equal(belowChart.split('159.25').length, 2);
    }
    assert.equal(new URL(page.url()).search, '?p=JS&k=310');
    if (readings.length < 5) await snap(page, device + '-preview-' + readings.length);
  }
  assert.equal(await preview.locator('[aria-live]').count(), 0);
  assert.equal(readings.map(({ id }) => id).join(','), 'story-reversal,story-subregions,story-reverse-tier,story-reversal,story-reversal');
  assert.match(readings[1].text, /200 度.*135\.78/);
  assert.match(readings[2].text, /7 月夏季.*400 度.*159\.25/);
  assert.notEqual(readings[0].axis, readings[1].axis);
  assert.equal(readings[2].axis, readings[3].axis);
  assert.notEqual(readings[2].color, readings[3].color);
  assert.ok(readings.every(({ activeStyle }) => activeStyle.startsWith('matrix(1.4')));
  const replay = preview.getByRole('button', { name: '播放故事轮换' });
  if (mobile) {
    await replay.tap();
    await link.focus();
    await page.waitForFunction(() => document.querySelector('.story-preview').contains(document.activeElement));
    await page.waitForTimeout(8400);
    assert.equal(await selected(), '上海');
    await preview.getByRole('button', { name: '潮汕' }).tap();
  } else {
    await replay.click();
    await page.locator('body').evaluate(body => {
      if (body.contains(document.activeElement)) document.activeElement.blur();
    });
    await link.hover();
    await page.waitForTimeout(8400);
    assert.equal(await selected(), '上海');
    await link.focus();
    await page.mouse.move(12, 400);
    await page.waitForTimeout(8400);
    assert.equal(await selected(), '上海');
    await preview.getByRole('button', { name: '青海' }).click();
  }
  await snap(page, device + '-preview-interaction-paused');
  const yBefore = await page.evaluate(() => scrollY);
  if (mobile) await link.tap(); else await link.press('Enter');
  await page.waitForURL(mobile ? '**#story-subregions' : '**#story-reversal');
  const chapter = page.locator(new URL(page.url()).hash);
  const detail = chapter.getByTestId('story-detail');
  await detail.waitFor();
  assert.match(await detail.innerText(), mobile ? /135\.78/ : /205\.84/);
  assert.equal(new URL(page.url()).search, '?p=JS&k=310');
  await page.waitForTimeout(1100);
  await snap(page, device + '-preview-destination');
  await page.goBack();
  await page.waitForFunction(previous => Math.abs(scrollY - previous) <= 4, yBefore);
  await page.waitForTimeout(500);
  const after = await page.evaluate(() => scrollY);
  assert.ok(Math.abs(after - yBefore) <= 4, JSON.stringify({ yBefore, after }));
  assert.equal(new URL(page.url()).search, '?p=JS&k=310');
  console.log(JSON.stringify({ device, readings, yBefore, after }));
  await run.close();
}

async function checkPreviewPauses(browser, base) {
  const run = await openPage(browser, base, desktop, { motion: 'no-preference' });
  const { page } = run;
  const preview = page.locator('.story-preview');
  const selected = () => preview.locator('[aria-pressed=true]').innerText();
  await at(page, preview, 610);
  await preview.locator('.story-preview-track').hover();
  await page.mouse.down();
  await page.mouse.move(10, 440);
  await page.waitForTimeout(8400);
  assert.equal(await selected(), '上海');
  await page.mouse.up();
  await scrollAboveViewport(page, '.story-preview');
  await page.waitForFunction(() => document.querySelector('.story-preview').dataset.inView === 'false');
  await page.waitForTimeout(8400);
  assert.equal(await selected(), '上海');
  assert.ok(await preview.evaluate(element => element.getBoundingClientRect().bottom <= 0));
  await at(page, preview, 610);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForTimeout(8400);
  assert.equal(await selected(), '上海');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForTimeout(8400);
  assert.equal(await selected(), '上海');
  assert.equal(await preview.locator('.story-preview-play').count(), 0);
  console.log(JSON.stringify({ previewStops: ['pointerdown after moving away', 'offscreen', 'visibilitychange to hidden with active browser timers', 'reduced motion'] }));
  await run.close();
}

async function checkShare(browser, base, viewport) {
  const mobile = viewport.width < 721;
  const device = mobile ? 'mobile' : 'desktop';
  const run = await openPage(browser, base, viewport, { motion: 'no-preference', system: mobile, suffix: '?p=JS&k=400' });
  const { page, context } = run;
  const results = [];
  for (const item of [null, ...chapterCases]) {
    let button = page.getByTestId('open-share-card-btn');
    if (item) {
      const { chapter, trigger } = await scene(page, item);
      await trigger.click();
      button = chapter.getByRole('button', { name: '分享这张图' });
    }
    const mark = item?.id || 'bill';
    await button.focus();
    await page.evaluate(() => {
      window.__opening = null;
      const observer = new MutationObserver(() => {
        const el = document.querySelector('.share-sheet-image-ready');
        if (!el) return;
        const motion = el.getAnimations().find(animation => animation.animationName === 'share-paper-rise');
        observer.disconnect();
        if (!motion) {
          window.__opening = { css: getComputedStyle(el).animationName, visibility: document.visibilityState };
          return;
        }
        const sample = () => {
          const t = motion.currentTime;
          if (t === null || t < 55) {
            requestAnimationFrame(sample);
            return;
          }
          motion.pause();
          window.__opening = {
            ms: Math.round(motion.currentTime), actual: t < 400,
            opacity: Number(getComputedStyle(el).opacity), transform: getComputedStyle(el).transform,
          };
        };
        requestAnimationFrame(sample);
      });
      observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    });
    await button.press('Enter');
    const modal = page.getByTestId('share-card-modal');
    const photo = modal.getByTestId('share-card-image');
    const independent = modal.getByTestId('share-card-qr');
    const close = modal.getByRole('button', { name: '关闭分享卡片弹窗' });
    await photo.waitFor();
    const sample = await page.waitForFunction(() => window.__opening);
    const animated = await sample.jsonValue();
    assert.ok(animated?.actual && animated?.opacity < 1 && animated?.transform !== 'none', JSON.stringify(animated));
    await snap(page, device + '-share-' + mark + '-opening');
    await photo.evaluate(el => el.getAnimations().forEach(animation => animation.play()));
    await page.waitForTimeout(510);
    await snap(page, device + '-share-' + mark + '-settled');
    const photoSrc = await photo.getAttribute('src');
    const link = new URL(await decode(page, await independent.getAttribute('src')));
    assert.equal(await decode(page, photoSrc), link.href);
    assert.equal(link.hash, '#' + (item?.id || 'statement'));
    assert.equal(link.searchParams.get('k'), item?.kwh || '400');
    assert.equal(link.searchParams.get('m'), item?.mode || null);
    assert.equal(link.searchParams.get('p'), item?.code || 'JS');
    assert.equal(await photo.evaluate(el => el.naturalWidth + '×' + el.naturalHeight), '1080×1440');
    assert.match(await modal.locator('header, .share-sheet-header').innerText(), new RegExp((item?.kwh || '400') + ' 度/月'));
    assert.match(await modal.locator('figcaption').innerText(), item ? /故事图/ : /电费账单/);
    assert.deepEqual(await modal.evaluate(el => el.scrollWidth - el.clientWidth), 0);
    const copy = modal.getByRole('button', { name: '复制图片' });
    const native = modal.getByRole('button', { name: '分享图片' });
    if (mobile) {
      assert.match(await modal.locator('.share-sheet-instructions').innerText(), /长按.*粘贴到聊天/);
      await native.waitFor();
      await native.tap();
      const record = await page.evaluate(async (src) => {
        const { file, confirmed, userActivation } = window.__shareChecks.requests.at(-1);
        const preview = await (await fetch(src)).blob();
        const hash = async blob => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))).join(',');
        return { same: (await hash(file)) === (await hash(preview)), type: file.type, name: file.name, confirmed, userActivation };
      }, photoSrc);
      assert.ok(record.same && record.confirmed && record.userActivation && record.type === 'image/png' && record.name.endsWith('.png'), JSON.stringify(record));
    } else {
      assert.equal(await native.count(), 0);
    }
    await copy.click();
    assert.ok(await page.evaluate(() => window.__copied.blob?.size > 0));
    await modal.getByTestId('modal-copy-link-btn').click();
    assert.equal(await page.evaluate(() => window.__copied.text), link.href);
    const download = modal.getByTestId('download-share-card-btn');
    assert.equal(await download.getAttribute('href'), photoSrc);
    const [file] = await Promise.all([page.waitForEvent('download'), download.click()]);
    const png = await fs.readFile(await file.path());
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(png.readUInt32BE(16), 1080);
    assert.equal(png.readUInt32BE(20), 1440);
    const copiedPng = await page.evaluate(async () => Array.from(new Uint8Array(
      await crypto.subtle.digest('SHA-256', await window.__copied.blob.arrayBuffer()),
    ), byte => byte.toString(16).padStart(2, '0')).join(''));
    assert.equal(createHash('sha256').update(png).digest('hex'), copiedPng);
    await close.click();
    await modal.waitFor({ state: 'detached' });
    assert.ok(await button.evaluate(el => el === document.activeElement));
    const landing = await context.newPage();
    await landing.goto(link.href, { waitUntil: 'domcontentloaded' });
    await landing.waitForFunction(id => {
      const area = document.getElementById(id)?.getBoundingClientRect();
      return area?.top >= 0 && area.top <= 135;
    }, item?.id || 'statement');
    if (item) assert.match(await landing.locator(link.hash).getByTestId('story-detail').innerText(), new RegExp(item.text));
    await landing.waitForFunction((bill) => document.querySelector('[data-testid="hero-monthly-bill"]').textContent.includes(bill), item?.bill || '219.82');
    await landing.close();
    await page.bringToFront();
    results.push({ mark, animated, link: link.pathname + link.search + link.hash });
    console.log(JSON.stringify({ shareCase: device, ...results.at(-1) }));
  }
  console.log(JSON.stringify({ share: device, results }));
  await run.close();
}

async function checkFallback(browser, base) {
  const size = { width: 320, height: 560 };
  const run = await openPage(browser, base, size, { system: true, weak: true, suffix: '?p=JS&k=400' });
  const { page } = run;
  const bill = page.getByTestId('open-share-card-btn');
  const modal = page.getByTestId('share-card-modal');
  const native = modal.getByRole('button', { name: '分享图片' });
  const photo = modal.getByTestId('share-card-image');
  const status = modal.locator('.share-sheet-status');
  const copy = modal.getByRole('button', { name: '复制图片' });
  const close = modal.getByRole('button', { name: '关闭分享卡片弹窗' });
  await bill.tap();
  await native.waitFor();
  assert.equal(await photo.evaluate(el => el.getAnimations().length), 0);
  await page.evaluate(() => { window.__shareChecks.abort = true; });
  await native.tap();
  assert.equal(await status.innerText(), '');
  await page.evaluate(() => { window.__shareChecks.abort = false; window.__shareChecks.fail = true; });
  await native.tap();
  await status.getByText(/系统分享未能打开/).waitFor();
  await page.evaluate(() => { window.__copied.permit = false; });
  await copy.tap();
  await status.getByText(/可下载 PNG/).waitFor();
  await modal.getByTestId('modal-copy-link-btn').tap();
  const manual = modal.getByRole('textbox', { name: '链接' });
  await manual.waitFor();
  assert.match(await manual.inputValue(), /k=400#statement$/);
  assert.ok(await manual.evaluate(el => el === document.activeElement && el.selectionStart === 0 && el.selectionEnd === el.value.length));
  assert.ok(await modal.evaluate(el => el.scrollHeight > el.clientHeight && el.scrollTop > 0));
  const button = await close.boundingBox();
  assert.ok(button.y >= 0 && button.y + button.height < 80);
  await snap(page, 'mobile-320-share-fallback-bottom');
  await close.tap();
  await page.evaluate(() => { window.__shareChecks.enabled = false; });
  await bill.tap();
  await photo.waitFor();
  assert.equal(await native.count(), 0);
  assert.ok(await copy.isEnabled());
  assert.ok(await modal.getByTestId('download-share-card-btn').isEnabled());
  await snap(page, 'mobile-320-share-no-system');
  await page.keyboard.press('Escape');
  assert.ok(await bill.evaluate(el => document.activeElement === el));
  console.log(JSON.stringify({ fallback: '320×560', abortQuiet: true, failureAndManualCopy: true, unsupportedHidden: true, stickyClose: true, weakNetwork: true }));
  await run.close();
}

async function checkFastShare(browser, base) {
  const run = await openPage(browser, base, phone, { system: true, suffix: '?p=JS&k=400' });
  const { page } = run;
  const bill = page.getByTestId('open-share-card-btn');
  const modal = page.getByTestId('share-card-modal');
  await page.evaluate(() => {
    const encode = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (callback, ...options) {
      if (window.__delayedPng || this.width !== 1080) return encode.call(this, callback, ...options);
      window.__delayedPng = {};
      encode.call(this, blob => {
        window.__delayedPng.release = () => callback(blob);
      }, ...options);
    };
  });
  await bill.tap();
  await page.waitForFunction(() => typeof window.__delayedPng?.release === 'function');
  await modal.getByRole('button', { name: '关闭分享卡片弹窗' }).tap();
  await page.locator('[data-kwh-preset="600"]').tap();
  await page.waitForFunction(() => document.querySelector('[data-kwh-preset="600"]').classList.contains('kwh-preset-pill-active'));
  await bill.tap();
  const photo = modal.getByTestId('share-card-image');
  await photo.waitFor();
  await page.evaluate(() => window.__delayedPng.release());
  await page.waitForTimeout(300);
  assert.match(await photo.getAttribute('alt'), /600 度.*385\.48/);
  const download = modal.getByTestId('download-share-card-btn');
  assert.match(await download.getAttribute('download'), /600kwh/);
  const link = await decode(page, await photo.getAttribute('src'));
  assert.match(link, /k=600#statement$/);
  console.log(JSON.stringify({ quickShare: '旧 400 度编码回调迟到，预览与二维码保持江苏 600 度', link: new URL(link).search + new URL(link).hash }));
  await run.close();
}

async function checkLayouts(browser, base) {
  const results = [];
  const viewports = [
    { width: 320, height: 700 }, phone,
    { width: 620, height: 800 }, { width: 621, height: 800 },
    { width: 720, height: 850 }, { width: 721, height: 850 },
    { width: 1079, height: 900 }, { width: 1080, height: 900 },
    desktop, { width: 1920, height: 935 }, { width: 3360, height: 1301 },
  ];
  for (const viewport of viewports) {
    const run = await openPage(browser, base, viewport);
    const { page } = run;
    const preview = page.locator('.story-preview');
    assert.equal(await preview.getByRole('button', { name: /故事轮换/ }).count(), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    const link = preview.locator('a');
    await page.waitForFunction(() => document.fonts.status === 'loaded', null, { timeout: 2000 }).catch(() => {});
    const current = await preview.evaluate(element => {
      const province = document.querySelector('.ink-province-btn').getBoundingClientRect();
      const current = element.getBoundingClientRect();
      const shortcuts = [...document.querySelectorAll('[data-kwh-preset]')].map(el => Math.round(el.getBoundingClientRect().bottom));
      const storyLinkBottom = Math.round(element.querySelector('a').getBoundingClientRect().bottom);
      const essential = ['.hero-live-sentence', '.curve-share-trigger', '.ink-province-btn', '.story-preview-link', '.story-preview-go'].map(selector => {
        const rect = document.querySelector(selector).getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(document.querySelector(selector));
        const text = range.getBoundingClientRect();
        return { selector, left: Math.floor(Math.min(rect.left, text.left)), right: Math.ceil(Math.max(rect.right, text.right)) };
      });
      return { size: [innerWidth, innerHeight], essential, provinceBottom: Math.round(province.bottom), railTop: Math.round(current.top), railBottom: Math.round(current.bottom), storyLinkBottom, overflow: element.scrollWidth - element.clientWidth, shortcuts };
    });
    assert.ok(current.provinceBottom <= viewport.height, JSON.stringify(current));
    assert.ok(current.overflow <= 1);
    assert.ok(current.essential.every(({ left, right }) => left >= 0 && right <= viewport.width), JSON.stringify(current));
    if (viewport.width === 393) {
      assert.ok(current.storyLinkBottom <= viewport.height, JSON.stringify(current));
      const go = await preview.locator('.story-preview-go').boundingBox();
      const center = { x: go.x + go.width / 2, y: go.y + go.height / 2 };
      assert.ok(await page.evaluate(({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest('.story-preview-link')), center));
      await page.touchscreen.tap(center.x, center.y);
      await page.waitForURL('**#story-reversal');
      await page.locator('#story-reversal').getByTestId('story-detail').waitFor();
      await page.goBack();
      await page.waitForFunction(() => scrollY <= 4);
    }
    if (viewport.width === 1440) {
      assert.ok(current.shortcuts.every(y => y <= viewport.height), JSON.stringify(current));
      assert.equal(new Set(current.shortcuts).size, 1);
    }
    results.push(current);
    console.log(JSON.stringify({ screen: current }));
    if ([320, 393, 1440, 1920, 3360].includes(viewport.width)) await snap(page, 'layout-' + viewport.width);
    await at(page, preview, 138);
    assert.ok((await link.boundingBox()).height >= 44);
    if (viewport.width <= 393) {
      const nodes = await page.locator('.story-preview-nodes button, .story-preview-track i, [data-kwh-preset]').evaluateAll(elements =>
        elements.map(el => {
          const { left, right, top, bottom } = el.getBoundingClientRect();
          const x = (left + right) / 2;
          const y = (top + bottom) / 2;
          return { text: el.textContent, left, right, top, bottom, hit: el.tagName !== 'BUTTON' || el.contains(document.elementFromPoint(x, y)) };
        }));
      assert.ok(nodes.every(item =>
        item.left >= 0 && item.right <= viewport.width && item.top >= 48 && item.bottom <= viewport.height && item.hit), JSON.stringify(nodes));
      console.log(JSON.stringify({ width: viewport.width, nodes }));
    }
    if ([320, 393, 1440, 1920, 3360].includes(viewport.width)) await snap(page, 'layout-' + viewport.width + '-rail');
    if (viewport.width === 1440) {
      const direct = page.getByTestId('hero-insight-btn');
      assert.match(await direct.innerText(), /广东潮汕/);
      await direct.click();
      await page.waitForFunction(() => location.search.includes('p=GD') && location.search.includes('k=200'));
      assert.match(await page.getByTestId('curve-current-reading').innerText(), /200 度.*广东/);
      assert.equal(new URL(page.url()).searchParams.get('r'), 'GD:gd-9');
    }
    await run.close();
  }
  console.log(JSON.stringify({ layout: results }));
  const run = await openPage(browser, base, phone);
  const { page } = run;
  const last = page.locator('.quick-prov-pills button').last();
  await last.focus();
  const visible = await last.evaluate(el => {
    const strip = el.closest('.quick-prov-pills');
    return strip.scrollLeft > 0 && el.getBoundingClientRect().right <= strip.getBoundingClientRect().right;
  });
  assert.ok(visible);
  await last.press('Enter');
  await page.waitForFunction(() => new URL(location.href).searchParams.get('p') === 'XJ');
  await run.close();
}

module.exports = { checkChapters, checkFastShare, checkFallback, checkLayouts, checkModifiedStoryLink, checkPreview, checkPreviewPauses, checkShare, checkStoryEntryDefaults, checkStoryHistory, checkStoryReadability, checkUpdatedStorySelection, desktop, phone };
