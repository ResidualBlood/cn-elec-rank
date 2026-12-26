const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { decode, openPage, save, snap } = require('./browser.cjs');

const entry = page => page.getByRole('button', { name: '分享折线图', exact: true });
const reading = page => page.getByTestId('curve-current-reading');
const usage = page => reading(page).locator('.curve-current-usage strong');

async function visibleState(page) {
  return {
    reading: (await reading(page).innerText()).replace(/\s+/g, ' '),
    bill: (await page.getByTestId('hero-monthly-bill').innerText()).trim(),
    rank: (await page.getByTestId('hero-rank').innerText()).trim(),
    selected: (await page.getByTestId('open-province-picker-btn').locator('.ink-btn-name').innerText()).trim(),
    kwh: await page.locator('#kwh-input').inputValue(),
    mode: await page.locator('[data-hero-mode][aria-selected="true"]').getAttribute('data-hero-mode'),
    regions: await page.locator('button[data-region-id].subregion-pill-btn-active').evaluateAll(nodes => nodes.map(node => node.dataset.regionId)),
  };
}

async function waitForKwh(page, kwh) {
  await page.waitForFunction(value => document.querySelector('.curve-current-usage strong')?.textContent === value, String(kwh));
}

async function verifyCard(run, browser, base, viewport, name, expected, query) {
  const { page } = run;
  const modal = page.getByTestId('share-card-modal');
  const photo = modal.getByTestId('share-card-image');
  await modal.locator('.share-sheet-image-ready').waitFor();
  assert.equal(await modal.getByRole('heading').innerText(), '分享折线图');
  assert.match(await modal.locator('figcaption').innerText(), /回到折线图/);
  assert.match(await modal.locator('.share-sheet-header p').innerText(), new RegExp(`${expected.kwh} 度/月`));
  assert.equal(await modal.evaluate(node => node.scrollWidth - node.clientWidth), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0);
  const photoSrc = await photo.getAttribute('src');
  const qrSrc = await modal.getByTestId('share-card-qr').getAttribute('src');
  const url = new URL(await decode(page, qrSrc));
  assert.equal(await decode(page, photoSrc), url.href);
  assert.equal(url.hash, '#curve');
  assert.deepEqual(Object.fromEntries(url.searchParams), query);
  const imageAlt = await photo.getAttribute('alt');
  assert.ok(imageAlt.includes(expected.selected));
  assert.ok(imageAlt.includes(expected.bill));
  if (query.c === 'XJ') assert.match(imageAlt, /新疆.*独山子/);
  if (expected.kwh === '0') assert.match(imageAlt, /31 省同为 ¥0\.00/);
  await snap(page, `curve-share-${name}-modal`);

  await modal.getByTestId('modal-copy-link-btn').click();
  assert.equal(await page.evaluate(() => window.__copied.text), url.href);
  await modal.getByRole('button', { name: '复制文字摘要' }).click();
  const summary = await page.evaluate(() => window.__copied.text);
  assert.match(summary, /31 省/);
  assert.ok(summary.includes(expected.bill));
  assert.ok(summary.includes(expected.selected));
  assert.ok(summary.includes(`${expected.kwh} 度`));

  const action = modal.getByTestId('download-share-card-btn');
  assert.equal(await action.getAttribute('href'), photoSrc);
  const [download] = await Promise.all([page.waitForEvent('download'), action.click()]);
  assert.equal(download.suggestedFilename(), 'cn-elec-rank-curve.png');
  const png = await fs.readFile(await download.path());
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(png.readUInt32BE(16), 1080);
  assert.equal(png.readUInt32BE(20), 1440);
  const rendered = await page.evaluate(async src => Array.from(new Uint8Array(await (await fetch(src)).arrayBuffer())), photoSrc);
  assert.ok(png.equals(Buffer.from(rendered)));
  await save(`curve-share-${name}-poster.png`, png);
  await save(`curve-share-${name}-qr.png`, Buffer.from(qrSrc.split(',')[1], 'base64'));

  const close = modal.getByRole('button', { name: '关闭分享卡片弹窗' });
  if (viewport.width <= 720) await close.tap();
  else await page.keyboard.press('Escape');
  await modal.waitFor({ state: 'detached' });
  assert.equal(await entry(page).evaluate(node => node === document.activeElement), true);
  assert.deepEqual(await visibleState(page), expected);

  const landed = await openPage(browser, base, viewport, { motion: 'no-preference', suffix: url.search + url.hash });
  assert.equal(landed.page.url(), url.href);
  assert.deepEqual(await visibleState(landed.page), expected);
  assert.equal(await landed.page.locator('.curve-demo-label').count(), 0);
  assert.equal(await landed.page.evaluate(() => scrollY), 0);
  await snap(landed.page, `curve-share-${name}-landing`);
  await landed.close();
  await page.bringToFront();
  console.log(JSON.stringify({ curveShare: name, query, url: url.href, expected, summary, bytes: png.length }));
}

async function verifyCurveShareDesktop(browser, base) {
  const viewport = { width: 1440, height: 900 };
  const run = await openPage(browser, base, viewport, { motion: 'no-preference' });
  const { page } = run;
  const button = entry(page);
  if (await button.count() === 0) await snap(page, 'curve-share-1440-entry-missing');
  assert.equal(await button.count(), 1, 'A dedicated chart-sharing entry belongs to the curve section');
  await page.locator('.curve-demo-label').waitFor();
  const demoKwh = await usage(page).innerText();
  assert.notEqual(demoKwh, '300');
  assert.equal(await page.locator('#kwh-input').inputValue(), '300');
  await button.evaluate(node => node.focus({ preventScroll: true }));
  await page.keyboard.press('Enter');
  await waitForKwh(page, 300);
  const expected = await visibleState(page);
  assert.equal(expected.bill, '¥161.99');
  await verifyCard(run, browser, base, viewport, '1440-standard', expected, {});
  await run.close();
}

async function verifyCurveShareConfirmed(browser, base) {
  const viewport = { width: 1440, height: 900 };
  const run = await openPage(browser, base, viewport, { motion: 'no-preference', suffix: '?p=JS&k=310' });
  const { page } = run;
  await page.evaluate(() => document.fonts.ready);
  const button = entry(page);
  const tooltip = page.getByTestId('curve-hover-tooltip');
  const modal = page.getByTestId('share-card-modal');
  const qr = modal.getByTestId('share-card-qr');
  for (const y of [205, 200, 210, 195, 215, 190, 220, 185, 225]) {
    await page.mouse.move(1198, y);
    if (await tooltip.isVisible() && (await tooltip.innerText()).includes('海南')) break;
  }
  const provisional = await tooltip.innerText();
  assert.match(provisional, /海南/);
  assert.equal(await usage(page).innerText(), '310');
  await snap(page, 'curve-share-1440-provisional');
  await button.evaluate(node => node.focus({ preventScroll: true }));
  await page.keyboard.press('Enter');
  const fromHover = new URL(await decode(page, await qr.getAttribute('src')));
  assert.equal(fromHover.searchParams.get('p'), 'JS');
  assert.equal(fromHover.searchParams.get('k'), '310');
  await page.keyboard.press('Escape');
  await modal.waitFor({ state: 'detached' });

  const preset = page.locator('button[data-kwh-preset="600"]');
  await preset.click();
  const intermediate = await usage(page).innerText();
  assert.notEqual(intermediate, '600');
  await button.evaluate(node => node.focus({ preventScroll: true }));
  await page.keyboard.press('Enter');
  await waitForKwh(page, 600);
  const fromPreset = new URL(await decode(page, await qr.getAttribute('src')));
  assert.equal(fromPreset.searchParams.get('k'), '600');
  const photo = modal.getByTestId('share-card-image');
  const imageAlt = await photo.getAttribute('alt');
  await page.waitForFunction(alt => alt.includes(document.querySelector('[data-testid="hero-monthly-bill"]').textContent.trim()), imageAlt);
  console.log(JSON.stringify({ curveShareConfirmed: { provisional, intermediate, fromHover: fromHover.href, fromPreset: fromPreset.href, imageAlt } }));
  await page.keyboard.press('Escape');
  await run.close();
}

async function verifyCurveShareLong(browser, base) {
  const viewport = { width: 393, height: 852 };
  const regionMap = 'GD:gd-9,HE:he-2,NM:nm-3,SN:sn-2,XJ:xj-3';
  const suffix = `?${new URLSearchParams({ p: 'GD', r: regionMap, k: '400', m: 'summer_jul', c: 'XJ' })}#curve`;
  const run = await openPage(browser, base, viewport, { suffix });
  const { page } = run;
  const pick = page.locator('[data-hero-mode="winter_jan"]');
  await pick.tap();
  const button = entry(page);
  await button.scrollIntoViewIfNeeded();
  const bounds = await button.boundingBox();
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= viewport.width && bounds.height >= 36);
  await snap(page, 'curve-share-393-entry');
  const expected = await visibleState(page);
  assert.match(expected.reading, /潮汕.*新疆.*独山子/);
  assert.deepEqual(expected.regions, ['gd-9']);
  await button.tap();
  await verifyCard(run, browser, base, viewport, '393-pk-winter', expected, {
    p: 'GD', r: regionMap, k: '400', m: 'winter_jan', c: 'XJ',
  });
  await run.close();
}

async function verifyCurveShareBounds(browser, base) {
  const viewport = { width: 320, height: 700 };
  const run = await openPage(browser, base, viewport, { suffix: '?p=JS&k=0#curve' });
  const { page } = run;
  const button = entry(page);
  await button.scrollIntoViewIfNeeded();
  await snap(page, 'curve-share-320-entry');
  const zero = await visibleState(page);
  assert.equal(zero.bill, '¥0.00');
  assert.match(zero.rank, /31 省并列/);
  await button.tap();
  await verifyCard(run, browser, base, viewport, '320-zero', zero, { p: 'JS', k: '0' });

  const input = page.locator('#kwh-input');
  await input.scrollIntoViewIfNeeded();
  await input.fill('1000');
  await waitForKwh(page, 1000);
  await button.tap();
  const edge = await visibleState(page);
  assert.equal(edge.kwh, '1000');
  assert.match(edge.rank, /排第 \d+ 贵/);
  await verifyCard(run, browser, base, viewport, '320-1000', edge, { p: 'JS', k: '1000' });
  await run.close();
}

module.exports = { verifyCurveShareBounds, verifyCurveShareConfirmed, verifyCurveShareDesktop, verifyCurveShareLong };
