const assert = require('node:assert/strict');
const { at, openPage, snap } = require('./browser.cjs');

const desktop = { width: 1440, height: 900 };
const phone = { width: 393, height: 852 };
const testId = (page, id) => page.getByTestId(id);
const dialog = page => testId(page, 'province-picker-modal');
const mainTrigger = page => testId(page, 'open-province-picker-btn');
const choice = (page, code) => dialog(page).locator(`[data-pick-province="${code}"]`);
const search = page => dialog(page).getByRole('combobox');
const readout = page => testId(page, 'picker-readout');
const chart = page => testId(page, 'picker-distribution');

async function snapshot(page) {
  return page.evaluate(() => ({
    url: location.href,
    history: history.length,
    state: history.state,
    scroll: window.scrollY,
    main: document.querySelector('[data-testid="curve-current-reading"]')?.textContent,
    bill: document.querySelector('[data-testid="hero-monthly-bill"]')?.textContent,
    rankRow: document.querySelector('.gallery-rank-row-selected')?.getAttribute('data-province-code'),
  }));
}

async function focusIs(locator) {
  assert.equal(await locator.evaluate(element => element === document.activeElement), true);
}

async function center(locator) {
  const box = await locator.boundingBox();
  assert.ok(box, 'visible target');
  return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
}

async function touch(cdp, type, point) {
  await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [point] : [] });
}

async function paintedPreview(page, code, timeout = 1800) {
  await page.waitForFunction(expected => document.querySelector('[data-testid="picker-readout"]')?.dataset.previewProvince === expected, code, { timeout });
  return readout(page).getAttribute('data-preview-province');
}

async function preview(page, code) {
  await paintedPreview(page, code);
  assert.equal(await readout(page).getAttribute('data-preview-province', { timeout: 1800 }), code, 'visible trial readout follows the active province');
  const name = (await choice(page, code).textContent()).trim();
  assert.match(name, /[\p{Script=Han}]/u);
  assert.equal(await choice(page, code).getAttribute('data-preview'), 'true');
  const selectedDot = chart(page).locator(`[data-marker=preview][data-province="${code}"]`);
  assert.ok(await selectedDot.isVisible(), 'the same province has a visible distribution cursor');
  const bill = await testId(page, `rank-bill-${code}`).textContent();
  assert.ok((await readout(page).textContent()).includes(bill), 'preview and real ranking use the same bill');
  return bill;
}

async function checkDistribution(page) {
  const groups = await chart(page).locator('[data-bill-provinces]').evaluateAll(points =>
    points.map(point => ({ codes: point.dataset.billProvinces.split(' '), bill: point.dataset.bill, x: point.getBoundingClientRect().left })));
  assert.equal(new Set(groups.flatMap(point => point.codes)).size, 31);
  assert.equal(groups.flatMap(point => point.codes).length, 31);
  for (const [index, point] of groups.entries()) {
    if (index) assert.ok(point.x > groups[index - 1].x, 'distinct amounts rise along the axis');
    for (const code of point.codes) assert.equal(await testId(page, `rank-bill-${code}`).textContent(), '¥' + point.bill);
  }
}

async function waitUrl(page, entries) {
  await page.waitForFunction(expected => {
    const actual = new URLSearchParams(location.search);
    return Object.entries(expected).every(([key, value]) => actual.get(key) === value);
  }, entries);
}

async function checkSelection(page, code, name, bill) {
  assert.match(await testId(page, 'curve-current-reading').innerText(), new RegExp(name));
  assert.equal(await testId(page, 'hero-monthly-bill').innerText(), bill);
  const rankRow = testId(page, `rank-row-${code}`);
  assert.match(await rankRow.getAttribute('class'), /gallery-rank-row-selected/);
  assert.equal(await testId(page, `rank-bill-${code}`).innerText(), bill);
  return rankRow;
}

async function checkDesk(browser, base) {
  const session = await openPage(browser, base, desktop);
  const { page, context } = session;
  await at(page, mainTrigger(page), 650);
  const initial = await snapshot(page);
  await mainTrigger(page).click();
  await snap(page, 'picker-desktop-open');
  assert.equal(await dialog(page).evaluate(element => element.contains(document.activeElement)), true, 'opening focus stays inside the chooser');
  await preview(page, 'JS');
  await checkDistribution(page);
  assert.equal(await chart(page).locator('[data-marker=current]').getAttribute('data-province'), 'JS');
  await choice(page, 'GD').hover();
  const gdBill = await preview(page, 'GD');
  assert.match(await readout(page).innerText(), /广州/);
  assert.notEqual(gdBill, initial.bill);
  await snap(page, 'picker-desktop-hover');
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let step = 0; step < 8; step += 1) {
      await page.keyboard.press(key);
      assert.equal(await dialog(page).evaluate(element => element.contains(document.activeElement)), true, key + ' must stay inside the chooser');
    }
  }
  await search(page).fill('sx');
  assert.deepEqual((await dialog(page).locator('[data-pick-province]').evaluateAll(items => items.map(i => i.dataset.pickProvince))).sort(), ['SN', 'SX']);
  await search(page).press('Enter');
  assert.ok(await dialog(page).isVisible(), 'ambiguous initials cannot silently commit');
  await search(page).press('ArrowDown');
  const keyedCode = await readout(page).getAttribute('data-preview-province');
  await preview(page, keyedCode);
  await search(page).press('ArrowUp');
  assert.notEqual(await readout(page).getAttribute('data-preview-province'), keyedCode);
  await search(page).fill('jiangsu');
  await preview(page, 'JS');
  await search(page).fill('  Si Chuan ');
  await preview(page, 'SC');
  await search(page).fill('no such province');
  assert.match(await dialog(page).innerText(), /没有匹配/);
  await search(page).press('Enter');
  assert.ok(await dialog(page).isVisible());
  await search(page).press('Escape');
  await dialog(page).waitFor({ state: 'hidden' });
  await focusIs(mainTrigger(page));
  assert.deepEqual(await snapshot(page), initial, 'search, hover, keyboard preview and Escape leave the page untouched');

  await mainTrigger(page).click();
  const cdp = await context.newCDPSession(page);
  await search(page).focus();
  await cdp.send('Input.imeSetComposition', { text: '浙江', selectionStart: 2, selectionEnd: 2 });
  await page.keyboard.press('Enter');
  assert.ok(await dialog(page).isVisible(), 'IME Enter must not confirm a province');
  await cdp.send('Input.insertText', { text: '浙江' });
  assert.equal(await search(page).inputValue(), '浙江');
  await preview(page, 'ZJ');
  await search(page).fill('');
  const grid = dialog(page).getByRole('listbox');
  await grid.focus();
  await page.keyboard.press('Home');
  const visited = new Set();
  for (let i = 0; i < 31; i += 1) {
    visited.add(await readout(page).getAttribute('data-preview-province'));
    await page.keyboard.press('ArrowDown');
  }
  assert.equal(visited.size, 31);
  await search(page).fill('shanghai');
  const bill = await preview(page, 'SH');
  await search(page).press('Enter');
  await dialog(page).waitFor({ state: 'hidden' });
  await focusIs(mainTrigger(page));
  await checkSelection(page, 'SH', '上海', bill);
  await waitUrl(page, { p: 'SH', k: '300', c: null });
  assert.equal((await snapshot(page)).history, initial.history);
  await session.close();
}

async function checkSearchConfirmation(browser, base) {
  const session = await openPage(browser, base, desktop, { suffix: '?p=JS&k=310' });
  const { page } = session;
  const observations = [];
  for (const action of ['', 'shǎn xī', 'shān xī']) {
    await mainTrigger(page).click();
    await search(page).fill('jiangsu');
    await search(page).fill(action);
    const codes = await dialog(page).locator('[data-pick-province]').evaluateAll(items => items.map(item => item.dataset.pickProvince));
    const trial = await readout(page).getAttribute('data-preview-province');
    if (action === 'shǎn xī') await snap(page, 'picker-toned-shaanxi');
    await search(page).press('Enter');
    const open = await dialog(page).isVisible();
    if (open) await search(page).press('Escape');
    await dialog(page).waitFor({ state: 'hidden' });
    const rank = page.locator('.gallery-rank-row-selected');
    const selected = await rank.getAttribute('data-province-code');
    await waitUrl(page, { p: selected, k: '310' });
    if (action === '') await snap(page, 'picker-cleared-search');
    const bill = await testId(page, 'hero-monthly-bill').innerText();
    observations.push({ action, open, matches: action ? codes : codes.length, trial: action ? trial : null, selected, bill });
    assert.equal(bill, await testId(page, `rank-bill-${selected}`).innerText());
  }
  console.log(JSON.stringify({ pickerSearch: observations, url: page.url() }));
  assert.deepEqual(observations.map(({ bill, ...result }) => result), [
    { action: '', open: true, matches: 31, trial: null, selected: 'JS' },
    { action: 'shǎn xī', open: false, matches: ['SN'], trial: 'SN', selected: 'SN' },
    { action: 'shān xī', open: false, matches: ['SX'], trial: 'SX', selected: 'SX' },
  ]);
  await session.close();
}

async function checkMouseSweep(browser, base) {
  const session = await openPage(browser, base, desktop, { suffix: '?p=JS&k=310' });
  const { page } = session;
  await mainTrigger(page).click();
  const baseline = await snapshot(page);
  const [first, second, third] = await Promise.all(['BJ', 'TJ', 'HE'].map(code => center(choice(page, code))));
  for (const last of [{ x: 5, y: 10 }, third]) {
    await page.mouse.move(first.x, first.y);
    await page.mouse.down();
    await preview(page, 'BJ');
    await page.mouse.move(second.x, second.y);
    await preview(page, 'TJ');
    if (last === third) await snap(page, 'picker-mouse-sweep-tianjin');
    await page.mouse.move(last.x, last.y);
    if (last === third) await preview(page, 'HE');
    assert.deepEqual(await snapshot(page), baseline);
    await page.mouse.up();
    if (last !== third) assert.deepEqual(await snapshot(page), baseline);
  }
  const open = await dialog(page).isVisible();
  await snap(page, 'picker-mouse-sweep-release');
  console.log(JSON.stringify({ pickerMouseSweep: { first, second, third, open, before: baseline, after: await snapshot(page) } }));
  assert.equal(open, false, 'a primary mouse sweep commits the province under the release point');
  await waitUrl(page, { p: 'HE', k: '310' });
  await checkSelection(page, 'HE', '河北', await testId(page, 'rank-bill-HE').innerText());
  await focusIs(mainTrigger(page));
  await session.close();
}

async function checkTouch(browser, base) {
  const session = await openPage(browser, base, phone, {
    motion: 'no-preference',
    suffix: '?p=JS&k=300',
  });
  const { page, context } = session;
  await at(page, mainTrigger(page), 590);
  await page.waitForFunction(() => !new URLSearchParams(location.search).has('p'));
  const initial = await snapshot(page);
  await mainTrigger(page).tap();
  const opened = await snapshot(page);
  await snap(page, 'picker-phone-open');
  assert.equal(await dialog(page).locator('[data-pick-province]').evaluateAll(items => items.filter(item => {
    const area = item.closest('.picker-directory').getBoundingClientRect();
    const { top, bottom } = item.getBoundingClientRect();
    return top >= area.top && bottom <= area.bottom;
  }).length), 31, 'all province names fit the standard phone viewport');
  const cdp = await context.newCDPSession(page);
  const edge = { x: 4, y: 710 };
  await touch(cdp, 'touchStart', edge);
  for (const y of [675, 614, 550, 484]) await touch(cdp, 'touchMove', { ...edge, y });
  await touch(cdp, 'touchEnd');
  await page.waitForTimeout(350);
  await snap(page, 'picker-phone-edge-swipe');
  const afterEdge = await snapshot(page);
  const steps = await Promise.all(['BJ', 'TJ', 'HE'].map(code => center(choice(page, code))));
  await touch(cdp, 'touchStart', steps[0]);
  await page.waitForTimeout(550);
  const first = await paintedPreview(page, 'BJ').catch(() => null);
  await snap(page, 'picker-phone-hold-beijing');
  await touch(cdp, 'touchMove', steps[1]);
  const second = await paintedPreview(page, 'TJ').catch(() => null);
  await snap(page, 'picker-phone-hold-tianjin');
  await touch(cdp, 'touchMove', steps[2]);
  const third = await paintedPreview(page, 'HE').catch(() => null);
  await snap(page, 'picker-phone-hold-hebei');
  const during = await snapshot(page);
  const targetBill = await testId(page, 'rank-bill-HE').textContent();
  await touch(cdp, 'touchEnd');
  await snap(page, 'picker-phone-release');
  console.log(JSON.stringify({ pickerTouch: { afterEdge: afterEdge.scroll, opened: opened.scroll, initial: initial.scroll, previews: [first, second, third], steps } }));
  assert.deepEqual(opened, initial, 'opening preserves the underlying reading position');
  assert.deepEqual(afterEdge, initial, 'swiping the edge locks the underlying reading position');
  assert.deepEqual([first, second, third], ['BJ', 'TJ', 'HE'], 'touch hold and movement preview three provinces');
  assert.deepEqual(during, initial, 'touch preview never commits before release');
  await dialog(page).waitFor({ state: 'hidden' });
  await waitUrl(page, { p: 'HE', k: '300', c: null });
  await focusIs(mainTrigger(page));
  assert.equal((await snapshot(page)).scroll, initial.scroll);
  assert.equal((await snapshot(page)).history, initial.history);
  await page.waitForFunction(bill => document.querySelector('[data-testid="hero-monthly-bill"]')?.textContent === bill, targetBill);
  await checkSelection(page, 'HE', '河北', targetBill);

  await mainTrigger(page).tap();
  assert.equal(await search(page).evaluate(element => element === document.activeElement), false, 'touch opening does not focus the text field');
  await touch(cdp, 'touchStart', await center(choice(page, 'BJ')));
  await touch(cdp, 'touchMove', await center(choice(page, 'TJ')));
  await preview(page, 'TJ');
  await touch(cdp, 'touchCancel');
  await preview(page, 'HE');
  await touch(cdp, 'touchStart', await center(choice(page, 'BJ')));
  await touch(cdp, 'touchMove', { x: 3, y: 4 });
  await touch(cdp, 'touchEnd');
  await preview(page, 'HE');
  await waitUrl(page, { p: 'HE' });
  await choice(page, 'BJ').tap();
  await dialog(page).waitFor({ state: 'hidden' });
  await waitUrl(page, { p: 'BJ' });
  await session.close();
}

async function checkWide(browser, base) {
  const session = await openPage(browser, base, { width: 1920, height: 955 }, {
    suffix: '?p=GD&r=GD%3Agd-8&k=400&m=summer_jul&c=SH',
  });
  const { page } = session;
  const statement = page.locator('#statement');
  const statementMain = statement.getByRole('button', { name: /当前省份 .*，点击切换省份/ });
  const statementCompare = testId(page, 'statement-compare-btn');
  const compareChange = testId(page, 'compare-active-pill').getByRole('button', { name: /^PK / });
  await at(page, statementMain, 240);
  const initial = await snapshot(page);
  await statementMain.click();
  assert.match(await readout(page).innerText(), /400 度.*7 月夏季/s);
  const gdBill = await preview(page, 'GD');
  assert.match(await readout(page).innerText(), /深圳/);
  assert.match(await choice(page, 'GD').innerText(), /9 区/);
  await checkDistribution(page);
  await snap(page, 'picker-wide-july-shenzhen');
  await dialog(page).getByRole('button', { name: '关闭省份选择弹窗' }).click();
  await dialog(page).waitFor({ state: 'hidden' });
  await focusIs(statementMain);
  assert.deepEqual(await snapshot(page), initial);
  await checkSelection(page, 'GD', '广东.*深圳', gdBill);

  await statementMain.click();
  await choice(page, 'SH').click();
  await dialog(page).waitFor({ state: 'hidden' });
  await focusIs(statementMain);
  await waitUrl(page, { p: 'SH', r: 'GD:gd-8', k: '400', m: 'summer_jul', c: null });
  assert.equal(await testId(page, 'curve-current-compare').count(), 0, 'selecting the comparison as primary clears that comparison');

  await statementCompare.click();
  assert.equal(await choice(page, 'SH').isDisabled(), true);
  assert.match(await choice(page, 'SH').innerText(), /主省/);
  assert.equal(await chart(page).locator('[data-marker=current]').getAttribute('data-province'), 'SH');
  await search(page).fill('shanghai');
  assert.match(await readout(page).innerText(), /不能与自身对比/);
  await search(page).press('Enter');
  assert.ok(await dialog(page).isVisible());
  await search(page).fill('gd');
  assert.equal(await preview(page, 'GD'), gdBill);
  assert.match(await readout(page).innerText(), /深圳/);
  assert.match(await dialog(page).getByRole('status').innerText(), /1 个省份匹配/);
  const searchBox = await search(page).boundingBox();
  const matchBox = await choice(page, 'GD').boundingBox();
  assert.ok(matchBox.x + matchBox.width / 2 > searchBox.x && matchBox.x < searchBox.x + searchBox.width,
    'the desktop result is horizontally aligned below search');
  await snap(page, 'picker-wide-compare-filter');
  await dialog(page).getByRole('button', { name: '确认选择广东' }).click();
  await dialog(page).waitFor({ state: 'hidden' });
  await focusIs(statementCompare);
  await waitUrl(page, { p: 'SH', r: 'GD:gd-8', k: '400', m: 'summer_jul', c: 'GD' });
  assert.match(await testId(page, 'curve-current-compare').innerText(), /广东.*深圳/);
  assert.match(await statement.innerText(), /PK 对比.*广东.*深圳/);
  assert.match(await testId(page, 'rank-row-GD').innerText(), /深圳/);
  assert.equal(await testId(page, 'tariff-curve-canvas').getAttribute('aria-valuenow'), '400');

  await at(page, compareChange, 580);
  await compareChange.click();
  assert.equal(await preview(page, 'GD'), gdBill);
  assert.equal(await chart(page).locator('[data-marker=current]').getAttribute('data-province'), 'GD');
  await choice(page, 'XZ').hover();
  assert.equal(await preview(page, 'XZ'), '¥159.25');
  await page.keyboard.press('Escape');
  await focusIs(compareChange);
  await waitUrl(page, { p: 'SH', c: 'GD' });
  assert.equal((await snapshot(page)).history, initial.history);

  const deepLink = new URL(page.url()).search;
  const reloaded = await openPage(browser, base, { width: 1920, height: 955 }, { suffix: deepLink + '#statement' });
  assert.match(await testId(reloaded.page, 'curve-current-compare').innerText(), /广东.*深圳/);
  assert.equal(await testId(reloaded.page, 'rank-bill-GD').innerText(), gdBill);
  assert.equal(await testId(reloaded.page, 'tariff-curve-canvas').getAttribute('aria-valuenow'), '400');
  await reloaded.close();

  await testId(page, 'compare-clear-btn').click();
  const addCompare = testId(page, 'compare-picker-btn');
  await addCompare.click();
  await choice(page, 'BJ').click();
  await focusIs(compareChange);
  await waitUrl(page, { p: 'SH', c: 'BJ' });
  await page.locator('[data-quick-province="GD"]').click();
  await waitUrl(page, { p: 'GD', r: 'GD:gd-8', c: 'BJ' });
  await checkSelection(page, 'GD', '广东.*深圳', gdBill);
  await page.locator('[data-region-id="gd-1"]').click();
  await waitUrl(page, { p: 'GD', r: null, c: 'BJ' });
  await mainTrigger(page).click();
  assert.notEqual(await preview(page, 'GD'), gdBill);
  assert.match(await readout(page).innerText(), /广州/);
  await page.keyboard.press('Escape');
  await session.close();
}

async function checkSmall(browser, base) {
  const session = await openPage(browser, base, { width: 320, height: 568 }, {
    suffix: '?p=JS&k=0&m=summer_jul',
  });
  const { page, context } = session;
  await at(page, mainTrigger(page), 445);
  const initial = await snapshot(page);
  await mainTrigger(page).tap();
  await preview(page, 'JS');
  assert.match(await readout(page).innerText(), /0 度.*7 月夏季.*¥0\.00.*31 省同额/s);
  await checkDistribution(page);
  const directory = testId(page, 'picker-directory');
  const size = await directory.evaluate(element => ({
    height: element.clientHeight, contentHeight: element.scrollHeight,
    viewport: innerWidth,
    pageWidth: document.querySelector('dialog').scrollWidth,
  }));
  assert.ok(size.height < size.contentHeight, 'small viewport uses a locally scrolling directory');
  assert.equal(size.viewport, size.pageWidth, 'small viewport has no horizontal overflow');
  const rect = await directory.boundingBox();
  const cdp = await context.newCDPSession(page);
  const x = Math.round(rect.x + 3);
  const y = Math.round(rect.y + rect.height - 19);
  await touch(cdp, 'touchStart', { x, y });
  for (const dy of [20, 60, 110, 150]) await touch(cdp, 'touchMove', { x, y: y - dy });
  await touch(cdp, 'touchEnd');
  await directory.evaluate(element => new Promise(resolve => {
    function waitFrame() {
      if (element.scrollTop > 35) resolve();
      else requestAnimationFrame(waitFrame);
    }
    setTimeout(resolve, 1000);
    waitFrame();
  }));
  assert.ok(await directory.evaluate(element => element.scrollTop > 35), 'scrolling the directory gutter reaches further provinces');
  assert.deepEqual(await snapshot(page), initial);

  await search(page).fill('hlj');
  await preview(page, 'HL');
  const markers = await chart(page).locator('[data-marker]').evaluateAll(items =>
    items.map(item => ({ province: item.dataset.province, x: item.getBoundingClientRect().left, y: item.getBoundingClientRect().top })));
  assert.deepEqual(markers.map(m => m.province), ['JS', 'HL']);
  assert.equal(markers[0].x, markers[1].x, 'equal bill means same x coordinate');
  assert.notEqual(markers[0].y, markers[1].y, 'equal bill markers remain separately legible');
  await snap(page, 'picker-320-zero-tied');
  await choice(page, 'HL').tap();
  await waitUrl(page, { p: 'HL', k: '0', m: 'summer_jul' });
  await checkSelection(page, 'HL', '黑龙江', '¥0.00');
  assert.match(await testId(page, 'hero-rank').innerText(), /31 省并列/);
  await session.close();
}

module.exports = { checkDesk, checkSearchConfirmation, checkMouseSweep, checkTouch, checkWide, checkSmall };
