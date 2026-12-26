const assert = require('node:assert/strict');
const { at, openPage, save } = require('./browser.cjs');
const { withNativeTab } = require('./visibility.cjs');

const desktopViewport = { width: 1440, height: 900 };
const wideViewport = { width: 3360, height: 1245 };
const curve = '[data-testid="tariff-curve-canvas"]';
const veil = '.ambient-paper-press-veil';

async function monitor(page, moving = false) {
  await page.addInitScript(moving => {
    const historyCalls = [];
    for (const name of ['pushState', 'replaceState']) {
      const original = history[name];
      history[name] = function(...args) {
        historyCalls.push([name, args[2]]);
        return original.apply(this, args);
      };
    }
    window.paperAcceptance = { events: [], historyCalls };
    const types = ['pointerdown', 'pointerup'];
    if (moving) types.push('pointermove', 'pointercancel');
    for (const type of types) {
      window.addEventListener(type, event => {
        if (event.isTrusted) {
          const node = event.target;
          paperAcceptance.events.push({
            type, time: performance.timeOrigin + event.timeStamp, x: event.clientX, y: event.clientY,
            target: node instanceof Element ? node.getAttribute('data-testid') || node.id || node.localName : null,
            chart: node instanceof Element && node.matches('[data-testid="tariff-curve-canvas"]'), scroll: scrollY,
            ...(moving && {
              id: event.pointerId, buttons: event.buttons,
              hit: document.elementFromPoint(event.clientX, event.clientY)?.closest('button, a')?.tagName,
              card: !!document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-testid="live-share-card-preview"]'),
              focus: document.activeElement?.id || document.activeElement?.tagName,
            }),
          });
        }
      }, { capture: true, passive: true });
    }
  }, moving);
}

function state(page) {
  return page.evaluate((selector) => {
    const chart = document.querySelector(selector);
    const text = id => document.querySelector('[data-testid="' + id + '"]').textContent;
    return {
      usage: chart.getAttribute('aria-valuenow'),
      province: chart.dataset.selectedCode,
      reading: text('curve-current-reading'),
      bill: text('hero-monthly-bill'),
      url: location.href,
      history: paperAcceptance.historyCalls.slice(),
    };
  }, curve);
}

function locationAt(page, point) {
  return page.evaluate(([selector, { x, y }]) => {
    const node = document.elementFromPoint(x, y);
    return {
      scroll: scrollY, chart: !!node?.matches(selector),
      target: node?.getAttribute('data-testid') || node?.id || node?.localName,
      control: !!node?.closest('button, a, input, img, [role="button"]'),
      modal: !!document.querySelector('dialog[open], [aria-modal="true"]'),
    };
  }, [curve, point]);
}

async function pausePreviewAtTop(page) {
  await page.getByRole('button', { name: '暂停故事轮换' }).evaluate(button => button.click());
  await page.getByRole('button', { name: '播放故事轮换' }).waitFor();
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await page.waitForFunction(() => scrollY === 0);
}

async function screen(page, action) {
  const cdp = await page.context().newCDPSession(page);
  const frames = [];
  cdp.on('Page.screencastFrame', frame => {
    void cdp.send('Page.screencastFrameAck', { sessionId: frame.sessionId }).catch(() => {});
    if (frame.metadata.timestamp && frame.data) {
      frames.push({ at: frame.metadata.timestamp * 1000, data: frame.data });
    }
  });
  try {
    const { width, height } = page.viewportSize();
    await cdp.send('Page.startScreencast', {
      format: 'jpeg', quality: 82, maxWidth: Math.min(width, 1500), maxHeight: height, everyNthFrame: 1,
    });
    return { frames, ...(await action()) };
  } finally {
    await cdp.send('Page.stopScreencast');
    await cdp.detach();
  }
}

function saveFrame(filename, data) {
  const jpeg = Buffer.from(data, 'base64');
  assert.ok(jpeg[0] === 0xff && jpeg[1] === 0xd8 && jpeg.at(-2) === 0xff && jpeg.at(-1) === 0xd9,
    'complete front-buffer JPEG for ' + filename);
  return save(filename, jpeg);
}

async function measureFrames(page, frames, point) {
  return page.evaluate(async ({ frames, point }) => {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const tile = document.createElement('canvas');
    tile.width = tile.height = 32;
    const tileCtx = tile.getContext('2d', { willReadFrequently: true });
    const size = 660;
    canvas.width = canvas.height = size;
    async function read(data) {
      const image = new Image();
      image.src = 'data:image/jpeg;base64,' + data;
      await image.decode();
      const scale = image.naturalWidth / innerWidth;
      const half = size / 2;
      ctx.clearRect(0, 0, size, size);
      ctx.drawImage(image, (point.x - half) * scale, (point.y - half) * scale,
        size * scale, size * scale, 0, 0, size, size);
      const light = [0.17, 0.53, 0.96].map(fraction => {
        const farX = point.x < innerWidth / 2 ? innerWidth - 48 : 48;
        const farY = point.y < innerHeight / 2 ? innerHeight - 48 : 48;
        const x = point.x + (farX - point.x) * fraction;
        const y = point.y + (farY - point.y) * fraction;
        tileCtx.drawImage(image, (x - 28) * scale, (y - 28) * scale, 56 * scale, 56 * scale, 0, 0, 32, 32);
        const colours = tileCtx.getImageData(0, 0, 32, 32).data;
        let sum = 0;
        for (let i = 0; i < colours.length; i += 4) {
          sum += colours[i] * 0.21 + colours[i + 1] * 0.72 + colours[i + 2] * 0.07;
        }
        return sum / (32 * 32);
      });
      return { pixels: ctx.getImageData(0, 0, size, size).data, light };
    }
    const reference = await read(frames[0].data);
    const metrics = [];
    for (const frame of frames) {
      const { pixels, light } = await read(frame.data);
      const counts = { close: 0, core: 0, fibres: 0, warm: 0, cool: 0, light: 0, sweep: light.map((value, i) =>
        Math.round(value - reference.light[i])) };
      for (let y = 0; y < size; y += 2) {
        for (let x = 0; x < size; x += 2) {
          const r = Math.hypot(x - size / 2, y - size / 2);
          if (r > 320) continue;
          const i = (y * size + x) * 4;
          const red = pixels[i] - reference.pixels[i];
          const green = pixels[i + 1] - reference.pixels[i + 1];
          const blue = pixels[i + 2] - reference.pixels[i + 2];
          if (r <= 80) {
            if (Math.abs(red) + Math.abs(green) + Math.abs(blue) >= 46) counts.close++;
            if (r < 32 && Math.max(red, green, blue) - Math.min(red, green, blue) >= 25) counts.core++;
            if (r >= 35 && Math.max(red, green, blue) - Math.min(red, green, blue) >= 12) counts.fibres++;
          } else if (pixels[i + 3] === 255 && reference.pixels[i + 3] === 255) {
            if (red - blue >= 27) counts.warm++;
            if (blue - red >= 23) counts.cool++;
            if (red + green + blue >= 16) counts.light++;
          }
        }
      }
      metrics.push(counts);
    }
    return metrics;
  }, { frames, point });
}

async function phaseEvidence(page, name, point, keep, {
  automatic = false, startPoint = point, onChart = true, minScroll = 0,
} = {}) {
  const { frames, down, up, location, end, events } = await screen(page, async () => {
    await page.mouse.move(startPoint.x, startPoint.y);
    await page.waitForTimeout(750);
    await page.evaluate(() => { paperAcceptance.events.length = 0; });
    const location = await locationAt(page, startPoint);
    assert.equal(location.chart, onChart, JSON.stringify(location));
    assert.equal(location.control || location.modal, false, JSON.stringify(location));
    assert.ok(Math.abs(location.scroll - minScroll) <= 4, JSON.stringify(location));
    await page.mouse.down({ button: 'left' });
    if (startPoint !== point) {
      await page.waitForTimeout(1100);
      await page.mouse.move(point.x, point.y, { steps: 8 });
      await page.waitForTimeout(keep - 1100);
    } else {
      await page.waitForTimeout(keep);
    }
    await page.mouse.up({ button: 'left' });
    await page.waitForTimeout(2850);
    const events = await page.evaluate(() => paperAcceptance.events);
    const end = await locationAt(page, point);
    assert.deepEqual(events.map(event => event.type), ['pointerdown', 'pointerup']);
    assert.equal(events[0].chart, onChart, JSON.stringify(events));
    assert.equal(events[0].target, location.target, JSON.stringify(events));
    assert.equal(end.control || end.modal, false, JSON.stringify(end));
    assert.ok(Math.abs(end.scroll - minScroll) <= 4, JSON.stringify(end));
    return { down: events[0].time, up: events[1].time, location, end, events };
  });
  const before = frames.findLast(frame => frame.at < down);
  assert.ok(before, 'front buffer before mouse down');
  const pivot = automatic ? down + 5200 : up;
  const windows = {
    start: [down, down + 500],
    charge: automatic ? [down + 3300, down + 4900] : [down + 1100, up],
    burst: [pivot + 200, pivot + 880],
    scatter: [pivot + 900, pivot + 1480],
    ...(automatic && { release: [up + 70, up + 2090] }),
    settled: [up + 2220, up + 2840],
  };
  const samples = [before];
  const phases = ['before'];
  for (const [phase, [start, end]] of Object.entries(windows)) {
    let last = 0;
    for (const frame of frames) {
      if (frame.at >= start && frame.at < end && frame.at - last > 100) {
        samples.push(frame);
        phases.push(phase);
        last = frame.at;
      }
    }
    assert.ok(phases.includes(phase), 'front buffer in ' + phase);
  }
  const timeline = [];
  if (automatic) {
    for (const ms of [4700, 5100, 5400, 5800, 6000, 6200, 6500, 8000]) {
      const actual = frames.reduce((best, frame) =>
        Math.abs(frame.at - down - ms) < Math.abs(best.at - down - ms) ? frame : best);
      assert.ok(Math.abs(actual.at - down - ms) < 420, 'front buffer near ' + ms + ' ms');
      timeline.push({ ms, index: samples.length, actual: Math.round(actual.at - down) });
      samples.push(actual);
      phases.push('time');
      await saveFrame('hold-' + name + '-t' + ms + '.jpg', actual.data);
    }
  }
  const metrics = await measureFrames(page, samples, point);
  const report = [];
  for (const phase of ['before', ...Object.keys(windows)]) {
    const score = ({ close, warm, cool, light }) => {
      if (phase === 'charge') return close;
      if (phase === 'burst') return Math.min(warm / 75, cool / 45, light / 95);
      return warm + cool + light / 5;
    };
    let best = phases.indexOf(phase);
    phases.forEach((item, index) => {
      if (item === phase && score(metrics[index]) > score(metrics[best])) best = index;
    });
    const frame = samples[best];
    const filename = 'hold-' + name + '-' + phase + '.jpg';
    await saveFrame(filename, frame.data);
    report.push({ phase, fromDown: Math.round(frame.at - down), fromUp: Math.round(frame.at - up), ...metrics[best] });
  }
  for (const frame of timeline) frame.sweep = metrics[frame.index].sweep;
  await save('hold-' + name + '.json',
    JSON.stringify({ point, startPoint, location, end, events, heldMs: up - down, report, timeline }, null, 2));
  console.log(JSON.stringify({ hold: name, point, location, end, heldMs: Math.round(up - down), report, timeline }));
  const [, start, charge, burst, scatter] = report;
  const settled = report.at(-1);
  assert.ok(charge.close >= 85 && charge.close >= start.close + 45, 'visible charge on the paper while held');
  assert.ok(burst.warm >= 75 && burst.cool >= 45 && burst.light >= 95, 'outward warm and cool discharge with paper light');
  assert.ok(scatter.warm + scatter.cool >= 60, 'scattering fibres in the composite');
  assert.ok(settled.close < charge.close / 2 && settled.warm + settled.cool < (burst.warm + burst.cool) / 4,
    'paper recovers after the discharge');
  assert.ok(automatic ? burst.fromUp < 0 : burst.fromUp > 0, 'discharge on the correct side of mouse up');
  if (automatic) {
    const sequence = samples.map((frame, index) => ({
      index, actual: Math.round(frame.at - down), sweep: metrics[index].sweep,
    })).sort((a, b) => a.actual - b.actual);
    const advancing = sequence.find(frame => frame.actual >= 5200 && frame.actual < 6785 &&
      frame.sweep[0] >= 3 && frame.sweep[2] <= -15);
    assert.ok(advancing, 'the leading edge lights the near paper while the far corner is still dark');
    await saveFrame('hold-' + name + '-advancing.jpg', samples[advancing.index].data);
    assert.ok(timeline.some(frame => frame.actual >= 4900 && frame.actual < 6200 && frame.sweep[2] <= -15),
      'the far corner darkens before the front arrives');
    const corner = sequence.find(frame => frame.actual > advancing.actual && frame.actual < 7100 && frame.sweep[2] >= 6);
    assert.ok(corner, 'the far corner gets brighter than the resting paper after the near paper');
    await saveFrame('hold-' + name + '-corner.jpg', samples[corner.index].data);
    console.log(JSON.stringify({ hold: name, advancing, corner }));
    assert.ok(timeline.at(-1).sweep.every(value => Math.abs(value) < 8), 'settled while the left button is still held');
    const afterRelease = metrics.filter((_, index) => phases[index] === 'release');
    assert.ok(afterRelease.length >= 4);
    assert.ok(afterRelease.every(frame => frame.close < charge.close / 4 &&
      frame.sweep.every(value => Math.abs(value) < 8)), 'releasing the used hold does not discharge a second time');
  }
}

async function desktop(browser, base) {
  const run = await openPage(browser, base, desktopViewport, {
    motion: 'no-preference', suffix: '?k=300&p=JS', beforeNavigation: monitor,
  });
  const { page } = run;
  await page.locator(curve).waitFor();
  await pausePreviewAtTop(page);
  const point = { x: 900, y: 580 };
  assert.equal(await page.evaluate(([selector, point]) =>
    document.elementFromPoint(point.x, point.y).matches(selector), [curve, point]), true);
  const before = await state(page);
  await phaseEvidence(page, 'desktop', point, 2650);
  assert.deepEqual(await state(page), before);
  await run.close();
}

async function movingCharge(page, name, start, legs, last, { dwell = 1650, card, entersChart = false } = {}) {
  const before = await state(page);
  const { frames, events, selection } = await screen(page, async () => {
    await page.mouse.move(start.x, start.y);
    await page.waitForTimeout(350);
    await page.evaluate(alignPaper => {
      if (alignPaper) window.scrollTo({ top: 1090, behavior: 'instant' });
      paperAcceptance.events.length = 0;
    }, Boolean(card));
    await page.mouse.down({ button: 'left' });
    await page.waitForTimeout(dwell);
    for (const { via, stop, pause } of legs) {
      for (const point of via) {
        await page.mouse.move(point.x, point.y);
        await page.waitForTimeout(45);
      }
      await page.mouse.move(stop.x, stop.y);
      await page.waitForTimeout(pause);
    }
    await page.mouse.move(last.x, last.y);
    await page.mouse.up({ button: 'left' });
    await page.waitForTimeout(2350);
    return page.evaluate(() => ({
      events: paperAcceptance.events,
      selection: document.getSelection()?.toString(),
    }));
  });
  const down = events.find(event => event.type === 'pointerdown');
  const up = events.find(event => event.type === 'pointerup');
  assert.ok(down && up && !events.some(event => event.type === 'pointercancel'), 'one down-to-up gesture');
  assert.ok(events.every(event => event.id === down.id), 'one continuous pointer id');
  assert.ok(events.slice(0, -1).every(event => event.buttons === 1), 'left button stays held through the turn');
  assert.ok(events.some(event => event.hit === 'BUTTON'), 'the pointer crosses a foreground button');
  if (entersChart) assert.ok(!down.chart && up.chart, 'a blank-origin hold enters the curve before release');
  const reference = frames.findLast(frame => frame.at < down.time);
  assert.ok(reference, 'paper before the press');
  await saveFrame(`hold-${name}-before.jpg`, reference.data);
  const cardReference = card && frames.findLast(frame => frame.at >= up.time + 2140);
  if (card) {
    assert.ok(cardReference, 'matching hovered card after the discharge');
    assert.ok(events.some(event => event.card && event.x === card.x && event.y === card.y), 'the pointer crosses the actual preview');
    await saveFrame(`hold-${name}-card-reference.jpg`, cardReference.data);
  }
  const checkpoints = [
    ...legs.flatMap(({ stop, witness = true }, index) => witness ? [{
      point: stop, time: events.find(({ x, y }) => x === stop.x && y === stop.y)?.time,
      former: legs[index - 1]?.stop || start, span: [65, 445], phase: 'track', obscured: stop === card,
    }] : []),
    { point: last, former: legs.at(-1).stop, time: up.time, span: [50, 360], phase: 'release', obscured: last === card },
    { point: last, time: up.time, span: [520, 980], phase: 'wave', obscured: last === card },
    { point: last, time: up.time, span: [2090, 2350], phase: 'settled', obscured: last === card },
  ];
  const report = [];
  for (const [index, check] of checkpoints.entries()) {
    const { point, time, former, span, phase, obscured } = check;
    const samples = frames.filter(frame => frame.at - time >= span[0] && frame.at - time < span[1]);
    assert.ok(samples.length, `composited frames at ${phase} near ${point.x},${point.y}`);
    const scores = (await measureFrames(page, [obscured ? cardReference : reference, ...samples], point)).slice(1);
    const score = value => phase === 'wave' && !obscured ? Math.min(value.warm, value.cool) : value.core;
    const best = scores.reduce((index, sample, i) => score(sample) > score(scores[index]) ? i : index, 0);
    const sample = samples[best];
    const staleCore = former ? (await measureFrames(page, [reference, sample], former))[1].core : 0;
    await saveFrame(`hold-${name}-${index}-${phase}.jpg`, sample.data);
    report.push({
      phase, point, sinceDown: Math.round(sample.at - down.time), sinceUp: Math.round(sample.at - up.time),
      ...scores[best], staleCore, obscured,
    });
  }
  const after = await state(page);
  await save(`hold-${name}.json`, JSON.stringify({ before, after, selection, events, report }, null, 2));
  console.log(JSON.stringify({ hold: name, selection: selection?.length, before, after, report }));
  if (card) {
    assert.equal(down.scroll, 1090, 'the paper hold starts at the original scroll position');
    assert.ok(events.every(event => Math.abs(event.scroll - down.scroll) <= 4), 'the page stays within its scroll anchor tolerance');
    assert.equal(up.focus, down.focus, 'a paper hold keeps the original focus');
  }
  for (const frame of report.filter(frame => frame.phase === 'track')) {
    assert.ok(frame.core >= (frame.obscured ? 95 : 28) && frame.core > frame.staleCore + 20 &&
      (frame.obscured || frame.fibres >= 36),
      'the visible core and fibres follow to each held waypoint');
  }
  const recoil = report.find(frame => frame.phase === 'release');
  assert.ok(recoil.core >= 24 && recoil.core > recoil.staleCore + 20,
    'the visible recoil is centred on the last pointer position');
  const wave = report.find(frame => frame.phase === 'wave');
  assert.ok(wave.obscured ? wave.core >= 95 : wave.warm >= 50 && wave.cool >= 30,
    'discharge stays visible from the release point');
  assert.ok(report.at(-1).core < (card ? 28 : 12), 'the core clears after release');
  assert.equal(await page.locator('.ambient-paper-press-core').isVisible(), false, 'the foreground core clears');
  assert.equal(selection, '', 'a blank-origin hold does not select crossed text');
  assert.deepEqual(after, before);
}

async function tracking(browser, base) {
  const run = await openPage(browser, base, desktopViewport, {
    motion: 'no-preference', suffix: '?k=300&p=JS', beforeNavigation: page => monitor(page, true),
  });
  const { page } = run;
  await pausePreviewAtTop(page);
  const start = { x: 900, y: 580 };
  assert.equal((await locationAt(page, start)).chart, true);
  const button = await page.locator('[data-kwh-preset="400"]').boundingBox();
  await movingCharge(page, 'chart-track', start, [
    { via: [{ x: 840, y: 580 }, { x: 780, y: 580 }], stop: { x: 700, y: 580 }, pause: 340 },
    {
      via: [{ x: 840, y: 660 }, { x: 1000, y: 750 },
        { x: Math.round(button.x + button.width / 2), y: Math.round(button.y + button.height / 2) },
        { x: 1240, y: 732 }],
      stop: { x: 1170, y: 555 }, pause: 340,
    },
  ], { x: 990, y: 610 });
  await run.close();
}

async function bodyTracking(browser, base) {
  const run = await openPage(browser, base, { width: 1920, height: 955 }, {
    motion: 'no-preference', suffix: '?k=300&p=JS', beforeNavigation: page => monitor(page, true),
  });
  const { page } = run;
  await pausePreviewAtTop(page);
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.wheel(0, 1090);
  await page.waitForFunction(() => scrollY === 1090);
  await page.waitForTimeout(1000);
  const start = { x: 145, y: 452 };
  const origin = await locationAt(page, start);
  assert.ok(origin.scroll === 1090 && origin.target === 'statement' && !origin.chart && !origin.control);
  const button = await page.getByTestId('open-share-card-btn').boundingBox();
  const preview = await page.getByTestId('live-share-card-preview').boundingBox();
  const card = { x: Math.round(preview.x + preview.width / 2), y: Math.round(preview.y + preview.height / 2) };
  assert.equal((await locationAt(page, card)).control, true);
  await movingCharge(page, 'body-track', start, [
    {
      via: [{ x: 440, y: 525 },
        { x: Math.round(button.x + button.width / 2), y: Math.round(button.y + button.height / 2) }],
      stop: card, pause: 445,
    },
    { via: [{ x: 1450, y: 650 }], stop: { x: 1630, y: 600 }, pause: 300, witness: false },
  ], card, { card });
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).overflowAnchor), 'auto',
    'the page restores its normal scroll anchoring after the discharge');
  assert.equal(await page.getByTestId('share-card-modal').count(), 0);
  await page.mouse.down({ button: 'left' });
  await page.waitForTimeout(1750);
  await plainPaper(page, 'starting on the live preview leaves the press with the button');
  await page.mouse.up({ button: 'left' });
  await page.getByTestId('share-card-modal').getByTestId('share-card-image').waitFor();
  await run.close();
}

async function enteringChart(browser, base) {
  const run = await openPage(browser, base, desktopViewport, {
    motion: 'no-preference', suffix: '?k=300&p=JS', beforeNavigation: page => monitor(page, true),
  });
  const { page } = run;
  await pausePreviewAtTop(page);
  const start = { x: 690, y: 750 };
  const origin = await locationAt(page, start);
  assert.ok(!origin.chart && !origin.control);
  const button = await page.locator('[data-kwh-preset="400"]').boundingBox();
  await movingCharge(page, 'into-chart', start, [
    {
      via: [{ x: Math.round(button.x + button.width / 2), y: Math.round(button.y + button.height / 2) }],
      stop: { x: 1160, y: 620 }, pause: 340,
    },
    { via: [{ x: 970, y: 565 }], stop: { x: 790, y: 535 }, pause: 340 },
  ], { x: 990, y: 610 }, { entersChart: true });
  await run.close();
}

async function wide(browser, base) {
  const run = await openPage(browser, base, wideViewport, {
    motion: 'no-preference', suffix: '?k=300&p=JS', beforeNavigation: monitor,
  });
  const { page } = run;
  await page.mouse.wheel(0, 1090);
  await page.waitForFunction(() => scrollY === 1090);
  await page.waitForTimeout(600);
  const before = await state(page);
  await phaseEvidence(page, 'wide', { x: 456, y: 452 }, 8300, {
    automatic: true, startPoint: { x: 250, y: 409 }, onChart: false, minScroll: 1090,
  });
  assert.deepEqual(await state(page), before);
  await run.close();
}

function paperLight(page) {
  return page.locator(veil).evaluate(element => Number(getComputedStyle(element).opacity));
}

async function plainPaper(page, note) {
  assert.equal(await paperLight(page), 0, note);
}

async function clickAt(page, { x, y }, button = 'left', hold = 0) {
  await page.mouse.move(x, y);
  await page.mouse.down({ button });
  if (hold) await page.waitForTimeout(hold);
  await page.mouse.up({ button });
}

async function currentMeter(page) {
  return page.locator(curve).evaluate(element => {
    const { x, y } = element.getBoundingClientRect();
    return { x: x + Number(element.dataset.caliperX), y: y + Number(element.dataset.horizonY) };
  });
}

async function regular(browser, base) {
  const run = await openPage(browser, base, { width: 1920, height: 955 }, {
    motion: 'no-preference', beforeNavigation: monitor,
  });
  const { page } = run;
  const titleSide = { x: 650, y: 195 };
  assert.equal(await page.evaluate(([selector, point]) =>
    document.elementFromPoint(point.x, point.y).matches(selector), [curve, titleSide]), true);
  const before = await state(page);
  assert.equal(await page.locator(curve).getAttribute('data-demo'), 'true');
  await page.mouse.move(titleSide.x, titleSide.y);
  await page.mouse.down({ button: 'left' });
  await page.waitForTimeout(1950);
  assert.ok(await paperLight(page) > 0.01, 'charge during opening chart takeover');
  assert.equal((await state(page)).bill, before.bill);
  await page.mouse.up({ button: 'left' });
  await page.waitForFunction(selector => document.querySelector(selector).dataset.demo === 'false', curve);
  assert.deepEqual(await state(page), { ...before, usage: '300', reading: (await state(page)).reading });
  await page.waitForTimeout(2300);
  await plainPaper(page, 'settled after first-screen charge');
  await pausePreviewAtTop(page);
  await phaseEvidence(page, 'title-side', titleSide, 2650);
  await page.mouse.wheel(0, 1090);
  await page.waitForFunction(() => scrollY >= 1050);
  await page.waitForTimeout(550);
  const rest = await state(page);
  await phaseEvidence(page, 'follow', { x: 250, y: 442 }, 2550, {
    startPoint: { x: 102, y: 392 }, onChart: false, minScroll: 1090,
  });
  assert.deepEqual(await state(page), rest);
  await page.mouse.move(104, 390);
  await page.mouse.down({ button: 'left' });
  await page.waitForTimeout(1850);
  assert.ok(await paperLight(page) > 0.01, 'charge before leaving the viewport');
  await page.mouse.move(-20, 390, { steps: 4 });
  await page.mouse.up({ button: 'left' });
  await page.mouse.move(104, 390);
  await page.waitForTimeout(1440);
  await plainPaper(page, 'return after releasing outside the viewport');
  assert.deepEqual(await state(page), rest);
  await run.close();
}

async function guards(browser, base) {
  const run = await openPage(browser, base, desktopViewport, {
    motion: 'no-preference', suffix: '?k=300&p=JS', beforeNavigation: monitor,
  });
  const { page } = run;
  const plot = page.locator(curve);
  const point = { x: 900, y: 580 };
  const initial = await state(page);
  for (const button of ['right', 'middle']) {
    await clickAt(page, point, button, 1810);
    await page.keyboard.press('Escape');
    await plainPaper(page, 'native ' + button + ' button');
    assert.deepEqual(await state(page), initial);
  }
  const knob = await currentMeter(page);
  await clickAt(page, knob);
  assert.deepEqual(await state(page), initial);
  await page.mouse.down({ button: 'left' });
  await page.mouse.move(knob.x + 45, knob.y, { steps: 6 });
  await page.mouse.up({ button: 'left' });
  await page.waitForFunction(selector => Number(document.querySelector(selector).getAttribute('aria-valuenow')) > 310, curve);
  await plainPaper(page, 'an immediate grip drag belongs to the meter');
  const draggedKnob = await currentMeter(page);
  await page.mouse.move(draggedKnob.x, draggedKnob.y);
  await page.mouse.down({ button: 'left' });
  await page.waitForTimeout(1900);
  await plainPaper(page, 'a held meter grip reserves its drag');
  await page.mouse.move(draggedKnob.x + 72, draggedKnob.y, { steps: 6 });
  await page.mouse.up({ button: 'left' });
  await page.waitForFunction(selector => Number(document.querySelector(selector).getAttribute('aria-valuenow')) > 330, curve);
  const moved = Number(await plot.getAttribute('aria-valuenow'));
  await plainPaper(page, 'drag cancels the charge');
  await plot.press('ArrowRight');
  await page.waitForFunction(([selector, x]) => Number(document.querySelector(selector).getAttribute('aria-valuenow')) === x + 5,
    [curve, moved]);
  await clickAt(page, point);
  await page.waitForFunction(selector => Number(document.querySelector(selector).getAttribute('aria-valuenow')) > 640, curve);
  await page.waitForFunction(selector =>
    new URL(location.href).searchParams.get('k') === document.querySelector(selector).getAttribute('aria-valuenow'), curve);
  const clicked = await state(page);
  await page.locator('[data-kwh-preset="300"]').click();
  await page.waitForFunction(selector => document.querySelector(selector).getAttribute('aria-valuenow') === '300' &&
    document.querySelector('[data-testid="hero-monthly-bill"]').textContent === '¥161.99' &&
    !new URL(location.href).searchParams.has('k'), curve);
  const changed = await state(page);
  assert.notEqual(changed.usage, clicked.usage, 'cancelled press starts from a different usage than a plot click');

  await page.mouse.move(point.x, point.y);
  await page.mouse.down({ button: 'left' });
  await page.waitForTimeout(1900);
  assert.ok(await paperLight(page) > 0.01);
  await plot.dispatchEvent('pointercancel', { pointerId: 1, isPrimary: true, pointerType: 'mouse' });
  await page.mouse.up({ button: 'left' });
  await page.waitForTimeout(450);
  await plainPaper(page, 'pointercancel clears the active charge');
  assert.deepEqual(await state(page), changed);

  await page.mouse.move(point.x, point.y);
  await page.mouse.down({ button: 'left' });
  await page.waitForTimeout(1900);
  assert.ok(await paperLight(page) > 0.01);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const paper = page.getByTestId('ambient-paper-canvas');
  await page.waitForFunction(() => document.querySelector('.ambient-paper-canvas').dataset.paused === 'true');
  const frames = await paper.getAttribute('data-frame-count');
  await page.waitForTimeout(1250);
  await plainPaper(page, 'motion preference change during hold');
  assert.equal(await paper.getAttribute('data-frame-count'), frames);
  await page.mouse.up({ button: 'left' });
  assert.deepEqual(await state(page), changed);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.waitForTimeout(750);
  await plainPaper(page, 'new motion preference does not resume the hold');

  await page.mouse.move(point.x, point.y);
  await page.mouse.down({ button: 'left' });
  await page.waitForTimeout(1850);
  assert.ok(await paperLight(page) > 0.01);
  await page.mouse.wheel(0, 105);
  await page.waitForFunction(() => scrollY >= 95);
  await page.mouse.up({ button: 'left' });
  await page.waitForTimeout(550);
  await plainPaper(page, 'the wheel cancels the held charge and scrolls');
  assert.deepEqual(await state(page), changed);

  await at(page, page.locator('#statement'), 75);
  const amount = await page.getByTestId('hero-monthly-bill').boundingBox();
  const textY = amount.y + amount.height * 0.5;
  await page.mouse.move(amount.x + amount.width * 0.15, textY);
  await page.mouse.down({ button: 'left' });
  await page.waitForTimeout(1800);
  await plainPaper(page, 'a press on bill text makes it available for native selection');
  await page.mouse.move(amount.x + amount.width * 0.9, textY, { steps: 7 });
  await page.mouse.up({ button: 'left' });
  assert.match(await page.evaluate(() => document.getSelection().toString()), /\d.*\d/);
  assert.deepEqual(await state(page), changed);
  const input = page.locator('#kwh-input');
  await input.dblclick();
  assert.ok(await input.evaluate(element => element.selectionEnd - element.selectionStart >= 3));
  await page.getByTestId('open-share-card-btn').click();
  const modal = page.getByTestId('share-card-modal');
  const image = modal.getByTestId('share-card-image');
  await image.waitFor();
  const imageBox = await image.boundingBox();
  await clickAt(page, { x: imageBox.x + imageBox.width / 2, y: imageBox.y + imageBox.height / 2 }, 'left', 1810);
  await plainPaper(page, 'share image keeps its native press');
  await page.keyboard.press('Escape');
  await modal.waitFor({ state: 'hidden' });
  const link = page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '折线', exact: true });
  const linkBox = await link.boundingBox();
  await clickAt(page, { x: linkBox.x + linkBox.width / 2, y: linkBox.y + linkBox.height / 2 }, 'left', 1810);
  await page.waitForURL('**#curve');
  await plainPaper(page, 'a navigation link keeps its native action');
  await run.close();
}

async function phone(browser, base) {
  const run = await openPage(browser, base, { width: 393, height: 852 }, {
    motion: 'no-preference', suffix: '?k=300&p=JS', beforeNavigation: monitor,
  });
  const { page, context } = run;
  const before = await state(page);
  const cdp = await context.newCDPSession(page);
  const point = await currentMeter(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  await page.waitForTimeout(1900);
  await plainPaper(page, 'a real touch hold on the meter');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: point.x, y: point.y - 50 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: point.x, y: point.y - 160 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForFunction(() => scrollY > 45);
  await plainPaper(page, 'native vertical scrolling');
  assert.deepEqual(await state(page), before);
  await run.close();
}

async function background(runtime) {
  await withNativeTab(runtime, async ({ page, key, base }) => {
    await monitor(page);
    await page.goto(base + '?k=300&p=JS', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.querySelector('.ambient-paper-canvas')?.dataset.paused === 'false');
    const before = await state(page);
    await page.mouse.move(900, 580);
    await page.mouse.down({ button: 'left' });
    await page.waitForTimeout(1900);
    assert.ok(await paperLight(page) > 0.01, 'the actual tab runs the charge before losing focus');
    key('t');
    await page.waitForFunction(() => document.hidden, undefined, { polling: 100 });
    const paper = page.getByTestId('ambient-paper-canvas');
    const frames = await paper.getAttribute('data-frame-count');
    await page.waitForTimeout(3900);
    assert.equal(await paper.getAttribute('data-frame-count'), frames);
    key('w');
    await page.waitForFunction(() => !document.hidden && document.querySelector('.ambient-paper-canvas').dataset.paused === 'false');
    await page.waitForTimeout(500);
    await plainPaper(page, 'foreground does not resume the hidden press');
    await page.mouse.up({ button: 'left' });
    await page.waitForTimeout(1750);
    await plainPaper(page, 'the stale release does not discharge');
    assert.deepEqual(await state(page), before);
  });
}

module.exports = { background, bodyTracking, desktop, enteringChart, guards, phone, regular, tracking, wide };
