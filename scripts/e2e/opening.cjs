const assert = require('node:assert/strict');
const { at, decode, openPage, save, snap } = require('./browser.cjs');

const mobile = { width: 393, height: 852 };
const desktop = { width: 1440, height: 900 };
const meter = '[data-testid="tariff-curve-canvas"]';

async function watch(page, trackLabels = false) {
  await page.addInitScript(({ selector, trackLabels }) => {
    const frames = [];
    const history = [];
    const transitions = [];
    let glyphs = '';
    let ticks = [];
    let hint = '';
    let upperEndpoint = null;
    let endHeading = null;
    let endLabels = [];
    const proto = CanvasRenderingContext2D.prototype;
    const drawText = proto.fillText;
    const arc = proto.arc;
    proto.arc = function(x, y, radius, ...other) {
      if (this.canvas.matches(selector) && this.strokeStyle === '#a63d28' && radius === 1.5) {
        upperEndpoint = { x, y };
      }
      return arc.call(this, x, y, radius, ...other);
    };
    proto.fillText = function(label, x, y, ...other) {
      if (this.canvas.matches(selector)) {
        if (/^[左右拖动]$/.test(label)) glyphs += label;
        if (/^\d+(?: 度)?$/.test(label)) {
          const size = this.measureText(label).width;
          const left = this.textAlign === 'center' ? x - size / 2 : this.textAlign === 'right' ? x - size : x;
          ticks.push({ label, left, right: left + size, y });
        }
        if (label.includes('度')) hint = label;
        if (trackLabels && other.length && this.textAlign === 'left') {
          const match = label.match(/^([\p{Script=Han}·]+)(?:\s+(\d+\.\d{3}))?$/u);
          if (match || /^\d+ 度时 · 元\/度$/.test(label)) {
            const natural = this.measureText(label).width;
            const width = Math.min(natural, other[0]);
            if (match) {
              const nameWidth = width * this.measureText(match[1]).width / natural;
              endLabels.push({ label, left: x, y, width, nameWidth });
            } else {
              endHeading = { left: x, y, width };
            }
          }
        }
      }
      return drawText.call(this, label, x, y, ...other);
    };
    const read = () => {
      const canvas = document.querySelector(selector);
      if (!canvas) return null;
      const anchor = document.querySelector('.story-preview a');
      const link = anchor?.getBoundingClientRect();
      const title = document.querySelector('h1');
      const top = selector => document.querySelector(selector)?.getBoundingClientRect().top;
      return {
        ms: Math.round(performance.now()),
        frame: Number(canvas.dataset.frameCount), kwh: Number(canvas.dataset.kwh),
        demo: canvas.dataset.demo === 'true',
        reveal: Number(canvas.dataset.revealProgress), focus: Number(canvas.dataset.focusReveal),
        avg: Number(canvas.dataset.anchorPrice), end: canvas.dataset.selectedEndPrice,
        cx: Number(canvas.dataset.caliperX), y: Number(canvas.dataset.horizonY),
        left: Number(canvas.dataset.plotLeft), width: Number(canvas.dataset.plotWidth),
        cap: Number(canvas.getAttribute('aria-valuemax')),
        province: canvas.dataset.selectedCode, compare: canvas.dataset.compareCode,
        compact: title.closest('[data-curve-demo-compact]')?.dataset.curveDemoCompact,
        titleY: [...title.children].map(el => Math.round(el.getBoundingClientRect().top)),
        readout: document.querySelector('[data-testid="curve-current-reading"]')?.textContent,
        finding: document.querySelector('[data-testid="hero-live-sentence"]')?.textContent,
        bill: document.querySelector('[data-testid="hero-monthly-bill"]')?.textContent,
        rank: document.querySelector('[data-testid="hero-rank"]')?.textContent,
        presets: [...document.querySelectorAll('[data-kwh-preset][aria-pressed="true"]')].map(el => el.dataset.kwhPreset),
        tone: anchor?.closest('.story-preview').dataset.storyTone,
        readoutY: top('[data-testid="curve-current-reading"]'),
        pickerY: top('.ink-province-btn'),
        story: anchor?.hash,
        storyY: link && Math.round(link.bottom),
        focusElement: document.activeElement?.tagName,
        url: location.search + location.hash,
        fonts: document.fonts.status,
        scroll: scrollY,
        glyphs, ticks, hint, upperEndpoint, ...(trackLabels && { endHeading, endLabels }),
      };
    };
    const observer = new MutationObserver(records => {
      const toneRecord = records.find(item => item.attributeName === 'data-story-tone');
      if (toneRecord) transitions.push({ ms: Math.round(performance.now()), tone: toneRecord.target.dataset.storyTone, chart: document.querySelector(selector)?.dataset.demo });
      const frameRecord = records.find(item => item.attributeName === 'data-frame-count' && item.target.matches(selector));
      if (frameRecord) {
        const last = frames.at(-1);
        const { kwh, demo } = frameRecord.target.dataset;
        if (!last || last.kwh !== Number(kwh) || last.demo !== (demo === 'true') || performance.now() - last.ms >= 80) frames.push(read());
        glyphs = '';
        ticks = [];
        hint = '';
        endLabels = [];
      }
    });
    observer.observe(document, { attributes: true, attributeFilter: ['data-frame-count', 'data-story-tone'], subtree: true });
    for (const method of ['pushState', 'replaceState']) {
      const original = window.history[method];
      window.history[method] = function(...args) {
        history.push({ ms: performance.now(), method, url: args[2] });
        return original.apply(this, args);
      };
    }
    window.trace = { frames, read, history, transitions };
  }, { selector: meter, trackLabels });
}

function assertDemo(frame, kwh, expensive, average, bill) {
  assert.equal(frame.kwh, kwh);
  assert.equal(frame.demo, true);
  assert.match(frame.readout, /用电演示/);
  assert.match(frame.readout, new RegExp(String(kwh)));
  assert.match(frame.finding, new RegExp('有\\s*' + expensive + '\\s*个省'));
  assert.ok(Math.abs(frame.avg - average) < 0.001, JSON.stringify(frame));
  assert.equal(frame.hint, `${kwh} 度 · ¥${bill} · 第 ${expensive + 1} 贵`);
  assert.deepEqual(frame.presets, []);
  assert.equal(frame.end, '0.717');
  assert.notEqual(frame.avg, Number(frame.end));
}

async function writeTrace(name, info) {
  await save(name + '.json', JSON.stringify(info, null, 2));
}
async function current(page) { return page.evaluate(() => window.trace.read()); }
async function actual(page, kwh, extra, { drawn = true } = {}) {
  await page.waitForFunction(([selector, value, check, requireFrame]) => {
    const canvas = document.querySelector(selector);
    return canvas?.dataset.demo === 'false'
      && Number(canvas.getAttribute('aria-valuenow')) === value
      && (!requireFrame || Number(canvas.dataset.kwh) === value)
      && (!check || canvas.dataset.selectedCode === check);
  }, [meter, kwh, extra ?? null, drawn]);
}
const measure = (page, selector) => page.locator(selector).boundingBox();
const nominal = (page, predicate, options) => page.waitForFunction(predicate, undefined, options);

async function timeline(browser, base, viewport) {
  const touch = viewport.width < 720;
  const label = touch ? '393x852' : '1440x900';
  const captures = [];
  let cdp;
  const run = await openPage(browser, base, viewport, {
    motion: 'no-preference',
    beforeNavigation: async page => {
      await watch(page);
      cdp = await page.context().newCDPSession(page);
      cdp.on('Page.screencastFrame', frame => {
        void cdp.send('Page.screencastFrameAck', { sessionId: frame.sessionId }).catch(() => {});
        const ms = frame.metadata.timestamp * 1000;
        if (!captures.length || ms - captures.at(-1).ms >= 175) captures.push({ ms, data: frame.data });
      });
      await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 78,
        maxWidth: viewport.width, maxHeight: viewport.height, everyNthFrame: 1 });
    },
  });
  const { page } = run;
  await page.waitForFunction(total => performance.now() - trace.frames[0]?.ms > total, touch ? 36200 : 49000, { timeout: 65000 });
  await cdp.send('Page.stopScreencast');
  const info = await page.evaluate(() => ({
    origin: performance.timeOrigin, frames: trace.frames, history: trace.history, current: trace.read(), transitions: trace.transitions,
  }));
  const epochFirst = info.origin + info.frames[0].ms;
  const keyTimes = [400, 1550, 5200, 10400, 25500, 29900, 33400];
  info.captures = [];
  for (const keyTime of keyTimes) {
    const frame = captures.reduce((nearest, candidate) => {
      if (nearest === null) return candidate;
      return Math.abs(candidate.ms - epochFirst - keyTime) < Math.abs(nearest.ms - epochFirst - keyTime)
        ? candidate : nearest;
    }, null);
    if (!frame || Math.abs(frame.ms - epochFirst - keyTime) > 850) continue;
    const ms = Math.round(frame.ms - epochFirst);
    const file = label + '-' + String(ms).padStart(5, '0') + '.jpg';
    await save(file, Buffer.from(frame.data, 'base64'));
    info.captures.push({ file, ms });
  }
  await writeTrace('timeline-' + label, info);
  const t0 = info.frames[0].ms;
  const times = info.frames.reduce((result, frame, index) => {
    if (index === 0 || frame.demo !== info.frames[index - 1].demo) result.push(frame.ms - t0);
    return result;
  }, []);
  assert.equal(info.frames[0].kwh, 150);
  assert.ok(info.frames.some(f => f.ms - t0 < 2300 && f.kwh === 150 && f.glyphs.includes('左右拖动')));
  assert.deepEqual(info.history, []);
  assert.deepEqual([...new Set(info.frames.map(f => f.url))], ['']);
  assert.ok(info.frames.every(f => f.bill?.includes('161.99') && f.rank?.includes('17')));
  assert.equal(times.length, 4, JSON.stringify(times));
  assert.ok(times[1] >= 7750 && times[1] <= 9500 && times[2] >= 23950 && times[2] <= 27000 && times[3] >= 31700 && times[3] <= 34000, JSON.stringify(times));
  const start = info.frames.find(f => f.kwh === 150 && f.reveal > 0.96 && f.focus > 0.96);
  assert.ok(start, JSON.stringify(info.frames.slice(0, 4)));
  const peaks = info.frames.filter(f => f.kwh === 400);
  assertDemo(start, 150, 10, 0.5283, '79.24');
  assert.ok(peaks.length >= 2);
  for (const peak of peaks) {
    assertDemo(peak, 400, 20, 0.5496, '219.82');
    assert.equal(peak.compact, 'true');
    if (!touch) assert.ok(Math.abs(peak.titleY[1] - peak.titleY[0]) <= 2, JSON.stringify(peak));
  }
  const rested = info.frames.find(f => !f.demo);
  assert.equal(rested.kwh, 300);
  assert.match(rested.finding, /有\s*16\s*个省/);
  assert.deepEqual(rested.presets, ['300']);
  assert.equal(info.current.focusElement, 'BODY');
  assert.equal(info.current.kwh, 300);
  assert.equal(info.current.demo, false);
  const changes = info.transitions.filter(item => item.ms > t0 + 1000);
  assert.equal(changes.length, 4, JSON.stringify(changes));
  assert.ok(changes.every(item => item.chart === 'false'), JSON.stringify(changes));
  if (touch) assert.ok(info.current.storyY <= viewport.height);
  console.log(JSON.stringify({ screen: label, times, changes: changes.map(item => item.ms - t0), captures: info.captures.length, storyY: info.current.storyY }));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await nominal(page, () => trace.frames[0]?.kwh === 150 && trace.frames[0]?.demo);
  await run.close();
}

async function touchEvent(cdp, type, x, y) {
  await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
}
async function findMovement(page) {
  return (await nominal(page, () => {
    const f = trace.frames.at(-1);
    return f?.demo && f.kwh === 400 && f;
  }, { timeout: 9500 })).jsonValue();
}

async function takeover(browser, base, viewport) {
  const touch = viewport.width < 720;
  const run = await openPage(browser, base, viewport, { motion: 'no-preference', beforeNavigation: watch });
  const { page, context } = run;
  const box = await measure(page, meter);
  await findMovement(page);
  const before = await current(page);
  const x = box.x + before.cx + 11;
  const y = box.y + before.y;
  const dx = 65;
  const cdp = await context.newCDPSession(page);
  if (touch) {
    await touchEvent(cdp, 'touchStart', x, y);
    assert.equal((await current(page)).kwh, 400);
    await touchEvent(cdp, 'touchMove', x + 20, y);
    await touchEvent(cdp, 'touchMove', x + dx, y);
    await touchEvent(cdp, 'touchEnd');
  } else {
    await page.mouse.move(x, y);
    assert.equal((await current(page)).demo, true);
    await page.mouse.down();
    assert.equal((await current(page)).kwh, 400);
    await page.mouse.move(x + dx, y, { steps: 5 });
    await page.mouse.up();
  }
  await page.waitForFunction(() => trace.read().kwh > 410 && !trace.read().demo);
  const moved = await current(page);
  const expected = 400 + dx * before.cap / before.width;
  assert.ok(Math.abs(moved.kwh - expected) <= 4, JSON.stringify({ moved, expected }));
  await page.waitForFunction(kwh => new URL(location.href).searchParams.get('k') === String(kwh), moved.kwh);
  const point = await page.evaluate(() => trace.frames.at(-1).upperEndpoint);
  const restingBox = await measure(page, meter);
  assert.ok(point && point.y >= 0 && point.y <= restingBox.height);
  const clickX = restingBox.x + point.x - 1;
  const clickY = restingBox.y + point.y;
  if (touch) await page.touchscreen.tap(clickX, clickY); else await page.mouse.click(clickX, clickY);
  await actual(page, moved.kwh, 'HI');
  const js = page.locator('[data-quick-province="JS"]');
  if (touch) await js.tap(); else await js.click();
  await actual(page, moved.kwh, 'JS');
  const preset = page.locator('[data-kwh-preset="600"]');
  if (touch) await preset.tap(); else await preset.click();
  const share = page.getByTestId('open-share-card-btn');
  if (touch) await share.tap(); else await share.click();
  const panel = page.getByTestId('share-card-modal');
  await panel.waitFor();
  const url = new URL(await decode(page, await panel.getByTestId('share-card-qr').getAttribute('src')));
  assert.equal(url.searchParams.get('k'), '600');
  assert.equal(url.searchParams.get('p'), 'JS');
  assert.equal(url.hash, '#statement');
  await writeTrace('takeover-' + viewport.width, { before, moved, expected, url: url.href });
  await run.close();
}

async function firstPageForInput(browser, base, viewport = mobile, suffix = '') {
  const run = await openPage(browser, base, viewport, { motion: 'no-preference', suffix, beforeNavigation: watch });
  await nominal(run.page, () => trace.frames.length);
  return run;
}

async function previewTakeover(browser, base) {
  const run = await firstPageForInput(browser, base, mobile);
  const { page } = run;
  await findMovement(page);
  const link = page.locator('.story-preview a');
  const bounds = await link.boundingBox();
  assert.ok(bounds.y + bounds.height <= mobile.height, JSON.stringify(bounds));
  const chapter = new URL(await link.getAttribute('href'), page.url()).hash;
  const startScroll = await page.evaluate(() => scrollY);
  assert.ok(startScroll <= 4);
  await page.touchscreen.tap(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.waitForURL('**' + chapter);
  await page.locator(chapter).getByTestId('story-detail').waitFor();
  assert.equal(new URL(page.url()).search, '');
  assert.match(await page.getByTestId('hero-monthly-bill').innerText(), /161\.99/);
  const scenario = page.locator(chapter).getByRole('button', { name: '用此条件看账单' });
  await scenario.tap();
  await page.waitForURL('**#statement');
  await actual(page, 400, 'SH', { drawn: false });
  const billUrl = new URL(page.url());
  assert.equal(billUrl.searchParams.get('p'), 'SH');
  assert.equal(billUrl.searchParams.get('k'), '400');
  await page.getByTestId('hero-monthly-bill').filter({ hasText: /^¥253\.80$/ }).waitFor();
  await page.goBack();
  await actual(page, 300, 'JS', { drawn: false });
  await page.getByTestId('hero-monthly-bill').filter({ hasText: /^¥161\.99$/ }).waitFor();
  await page.locator(chapter).getByTestId('story-detail').waitFor();
  await page.goBack();
  await page.waitForURL(base);
  await page.waitForFunction(start => Math.abs(scrollY - start) <= 4, startScroll);
  await actual(page, 300, 'JS');
  await page.goForward();
  await page.waitForURL('**' + chapter);
  await actual(page, 300, 'JS', { drawn: false });
  await run.close();
}

async function gestures(browser, base) {
  const run = await firstPageForInput(browser, base);
  const { page, context } = run;
  await findMovement(page);
  const box = await measure(page, meter);
  const before = await current(page);
  const x = box.x + before.cx;
  const y = box.y + before.y;
  const cdp = await context.newCDPSession(page);
  await touchEvent(cdp, 'touchStart', x, y);
  await touchEvent(cdp, 'touchMove', x + 1, y - 35);
  await touchEvent(cdp, 'touchMove', x + 1, y - 150);
  await touchEvent(cdp, 'touchEnd');
  await nominal(page, () => scrollY >= 50);
  await actual(page, 300, 'JS');
  const scrolled = await page.evaluate(() => scrollY);
  await at(page, page.locator('#statement'), 90);
  await page.waitForFunction(selector => document.querySelector(selector).dataset.paused === 'true', meter);
  const off = await current(page);
  await page.waitForTimeout(550);
  assert.equal((await current(page)).frame, off.frame);
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await actual(page, 300, 'JS');
  const rect = await measure(page, meter);
  const now = await current(page);
  await page.touchscreen.tap(rect.x + now.cx, rect.y + now.y);
  await actual(page, 300, 'JS');
  assert.equal(new URL(page.url()).search, '');
  await writeTrace('vertical-and-offscreen', { scrolled, off, returned: await current(page) });
  await run.close();
}

async function endpoints(browser, base, viewport) {
  const run = await openPage(browser, base, viewport, { beforeNavigation: watch, suffix: '?p=JS' });
  const { page } = run;
  const canvas = page.locator(meter);
  await canvas.focus();
  for (const [key, value] of [['Home', 0], ['End', 1000]]) {
    await page.keyboard.press(key);
    await actual(page, value, 'JS');
    const check = await page.evaluate(selector => {
      const canvas = document.querySelector(selector);
      const hint = document.getElementById('curve-stage-hint');
      const outline = getComputedStyle(canvas);
      const outBottom = canvas.getBoundingClientRect().bottom + Number.parseFloat(outline.outlineOffset) + Number.parseFloat(outline.outlineWidth);
      return {
        outline: outline.outlineStyle,
        inset: -Number.parseFloat(outline.outlineOffset),
        width: Number.parseFloat(outline.outlineWidth),
        separation: hint.getBoundingClientRect().top - outBottom,
        current: trace.frames.at(-1),
      };
    }, meter);
    assert.equal(check.outline, 'solid');
    assert.ok(check.inset >= check.width && check.width >= 2 && check.separation >= 0, JSON.stringify(check));
    const ticks = check.current.ticks.filter(t => t.y === check.current.ticks[0].y);
    assert.equal(ticks.at(-1).label, '1000 度');
    for (let i = 1; i < ticks.length; i++) {
      assert.ok(ticks[i].left - ticks[i - 1].right >= 7.95, JSON.stringify(ticks));
    }
    if (value === 0) assert.match(check.current.readout, /首档参考价/);
    else assert.match(check.current.readout, /0\.717/);
    await snap(page, `endpoint-${viewport.width}-${value}`);
  }
  await run.close();
}

async function labelPoint(page, name, part) {
  await page.waitForFunction(name => trace.frames.at(-1)?.endLabels.some(tag => tag.label.startsWith(name)), name);
  return page.evaluate(([selector, name, part]) => {
    const canvas = document.querySelector(selector);
    const box = canvas.getBoundingClientRect();
    const tag = trace.frames.at(-1).endLabels.find(item => item.label.startsWith(name));
    const localX = tag.left + (part === 'price' ? (tag.nameWidth + tag.width) / 2 : tag.nameWidth / 2);
    return { x: box.left + localX, y: box.top + tag.y, tag };
  }, [meter, name, part]);
}

function overlaps(a, b) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

async function endLabelInput(browser, base, viewport) {
  const phone = viewport.width < 720;
  const name = phone ? '新疆' : '海南';
  const province = phone ? 'XJ' : 'HI';
  const run = await openPage(browser, base, viewport, {
    motion: 'no-preference', beforeNavigation: page => watch(page, true),
    suffix: phone ? '?k=300&p=JS&c=XZ' : '?k=300&p=JS&c=BJ',
  });
  const { page, context } = run;
  const tag = await labelPoint(page, name, phone ? 'name' : 'price');
  const before = await current(page);
  const prefix = phone ? 'curve-label-phone' : 'curve-label-desktop';
  await snap(page, prefix + '-before');

  let hover = null;
  if (!phone) {
    const tooltip = page.getByTestId('curve-hover-tooltip');
    const reading = page.getByTestId('curve-current-reading');
    const compare = page.getByTestId('curve-current-compare');
    await page.mouse.move(1198, 205);
    await tooltip.waitFor();
    const bounds = await tooltip.boundingBox();
    const box = await page.locator(meter).boundingBox();
    const heading = await page.evaluate(() => trace.frames.at(-1).endHeading);
    const headingBox = { x: box.x + heading.left, y: box.y + heading.y - 7, width: heading.width, height: 14 };
    hover = {
      tooltip: await tooltip.innerText(), pressed: await current(page), bounds, headingBox,
      compareOnCurve: await compare.innerText(),
      coversReading: overlaps(bounds, await reading.boundingBox()), coversHeading: overlaps(bounds, headingBox),
    };
    await snap(page, prefix + '-near-reading');
    await page.mouse.move(40, 30);
    await tooltip.waitFor({ state: 'hidden' });
    hover.left = await current(page);
    await page.mouse.move(tag.x, tag.y);
    await page.waitForTimeout(220);
    hover.endLabel = await current(page);
    hover.compareOnLabel = await compare.innerText();
    hover.hasTooltipOnEndLabel = await tooltip.isVisible();
    await snap(page, prefix + '-price-hover');
    await page.mouse.click(tag.x, tag.y);
  } else {
    await page.touchscreen.tap(tag.x, tag.y);
  }
  await page.waitForTimeout(430);
  const selected = await current(page);
  await snap(page, prefix + '-selected');
  await writeTrace(prefix, { before, hover, tag, selected });
  assert.equal(selected.province, province, 'tapping the visible label confirms its province');
  assert.equal(selected.kwh, 300, 'the label does not set the axis to its endpoint kWh');
  assert.equal(selected.bill, phone ? '¥117.00' : '¥188.78');
  assert.equal(selected.compare, phone ? 'XZ' : 'BJ');
  const selectedUrl = new URL(page.url());
  assert.equal(selectedUrl.searchParams.get('p'), province);
  assert.ok(selectedUrl.searchParams.get('k') === null || selectedUrl.searchParams.get('k') === '300');
  assert.equal(selectedUrl.searchParams.get('c'), phone ? 'XZ' : 'BJ');

  if (phone) {
    const cdp = await context.newCDPSession(page);
    const topTag = await labelPoint(page, '西藏', 'name');
    await touchEvent(cdp, 'touchStart', topTag.x, topTag.y);
    await touchEvent(cdp, 'touchMove', topTag.x, topTag.y - 45);
    await touchEvent(cdp, 'touchMove', topTag.x, topTag.y - 155);
    await touchEvent(cdp, 'touchEnd');
    await nominal(page, () => scrollY > 45);
    const swiped = await current(page);
    await writeTrace(prefix + '-vertical', { swiped, topTag });
    assert.equal(swiped.province, province);
    assert.equal(swiped.kwh, 300);
    await cdp.detach();
  } else {
    assert.match(hover.tooltip, /海南.*975 度/s);
    assert.match(hover.pressed.readout, /预览.*海南.*0\.629/s);
    assert.match(hover.endLabel.readout, /预览.*海南.*0\.629/s);
    for (const comparison of [hover.compareOnCurve, hover.compareOnLabel]) {
      assert.match(comparison, /北京 0\.498 元\/度/);
      assert.match(comparison, /江苏较北京月费多 12\.50 元/);
    }
    assert.equal(hover.hasTooltipOnEndLabel, false);
    assert.equal(hover.coversReading || hover.coversHeading, false, 'the local cursor tooltip clears the reading and endpoint units');
    for (const reading of [hover.pressed, hover.left, hover.endLabel]) {
      assert.equal(reading.bill, before.bill);
      assert.equal(reading.url, before.url);
      assert.equal(reading.province, before.province);
    }
    assert.doesNotMatch(hover.left.readout, /预览/);
    const other = await labelPoint(page, '新疆', 'name');
    await page.mouse.move(other.x, other.y);
    const settled = await current(page);
    await page.mouse.down({ button: 'left' });
    await page.waitForTimeout(1840);
    assert.equal(await page.locator('.ambient-paper-press-core').isVisible(), false);
    await page.mouse.up({ button: 'left' });
    await actual(page, 300, 'XJ');
    assert.equal((await current(page)).compare, settled.compare);
    const box = await measure(page, meter);
    const tick = await page.evaluate(() => trace.frames.at(-1).ticks.find(item => item.label === '1000 度'));
    assert.ok(tick);
    await page.mouse.click(box.x + (tick.left + tick.right) / 2, box.y + tick.y);
    await actual(page, 1000, 'XJ');
    await page.waitForURL(url =>
      url.searchParams.get('k') === '1000' && url.searchParams.get('p') === 'XJ' &&
      url.searchParams.get('c') === 'BJ');
    const actualTick = await current(page);
    assert.equal(actualTick.bill, '¥390.00');
    await writeTrace(prefix + '-tick', { tick, actual: actualTick, settledUrl: page.url() });
    await snap(page, prefix + '-tick');
  }
  await run.close();
}

async function deepLinks(browser, base) {
  const run = await openPage(browser, base, mobile, {
    motion: 'no-preference', beforeNavigation: watch, suffix: '?p=GD&r=GD:gd-9&k=1845&m=summer_jul&c=XZ#statement',
  });
  const { page } = run;
  await actual(page, 1845, 'GD', { drawn: false });
  await snap(page, 'mobile-direct-bill');
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await actual(page, 1845, 'GD');
  const info = await current(page);
  assert.match(info.readout, /潮汕/);
  assert.ok(info.cap > 1000);
  assert.equal(info.compare, 'XZ');
  assert.equal(await page.getByTestId('curve-current-compare').isVisible(), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth), true);
  await snap(page, 'mobile-wide-range');
  await run.close();
}

async function race(browser, base) {
  for (const input of ['key', 'pointer', 'wheel']) {
    const run = await openPage(browser, base, desktop, {
      motion: 'no-preference', beforeNavigation: async page => {
        await page.clock.install({ time: new Date('2026-12-26T05:00:00Z') });
        await page.clock.pauseAt(new Date('2026-12-26T05:00:05Z'));
        await watch(page);
      },
    });
    const { page } = run;
    await page.clock.runFor(1000);
    const elapsed = (await current(page)).ms - await page.evaluate(() => trace.frames[0].ms);
    assert.ok(elapsed < 23970);
    await page.clock.fastForward(23980 - elapsed);
    const before = await current(page);
    if (input === 'key') await page.keyboard.press('Escape');
    if (input === 'pointer') await page.mouse.click(10, 46);
    if (input === 'wheel') await page.mouse.wheel(0, 50);
    await page.clock.runFor(700);
    await actual(page, 300, 'JS');
    const after = await current(page);
    assert.ok(before.ms < after.ms);
    assert.equal(after.url, '');
    await writeTrace('race-' + input, { before, after });
    await run.close();
  }
}

async function weakFonts(browser, base) {
  let requested = 0;
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const run = await openPage(browser, base, mobile, {
    motion: 'no-preference',
    beforeNavigation: async page => {
      await watch(page);
      await page.route('https://fonts.googleapis.com/**', async route => {
        requested++;
        await pending;
        await route.abort();
      });
    },
  });
  try {
    const { page } = run;
    await nominal(page, () => trace.frames.length);
    const first = await page.evaluate(() => trace.frames[0]);
    assert.ok(requested > 0);
    assert.equal(first.kwh, 150);
    const before = await current(page);
    await snap(page, '393x852-font-request-pending');
    await actual(page, 300, 'JS');
    await writeTrace('nonblocking-font', { requested, first, before, after: await current(page) });
  } finally {
    release();
    await run.close();
  }
}

async function reducedAndHidden(browser, base) {
  const reduce = await openPage(browser, base, desktop, { beforeNavigation: watch });
  await actual(reduce.page, 300, 'JS');
  assert.equal((await reduce.page.evaluate(() => trace.frames[0])).demo, false);
  await reduce.close();
  const run = await firstPageForInput(browser, base, desktop);
  assert.equal((await current(run.page)).demo, true);
  await run.page.emulateMedia({ reducedMotion: 'reduce' });
  await actual(run.page, 300, 'JS');
  await run.page.emulateMedia({ reducedMotion: 'no-preference' });
  await actual(run.page, 300, 'JS');
  await run.close();

  const hidden = await firstPageForInput(browser, base, desktop);
  await hidden.page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await hidden.page.waitForFunction(selector => document.querySelector(selector).dataset.paused === 'true', meter);
  const paused = await current(hidden.page);
  await hidden.page.waitForTimeout(700);
  assert.equal((await current(hidden.page)).frame, paused.frame);
  await hidden.page.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await actual(hidden.page, 300, 'JS');
  await hidden.close();
}

module.exports = { endLabelInput, deepLinks, desktop, endpoints, gestures, mobile, previewTakeover, race, reducedAndHidden, takeover, timeline, weakFonts };
