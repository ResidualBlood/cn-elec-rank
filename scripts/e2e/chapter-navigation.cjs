const assert = require('node:assert/strict');
const { openPage, snap } = require('./browser.cjs');

const chapter = (page, id) => page.locator(`[data-chapter-target="${id}"]`);
const header = (page, id) => page.locator(`.editorial-nav-links a[href="#${id}"]`);

async function waitAt(page, id) {
  await page.waitForFunction(target => {
    const top = document.getElementById(target).getBoundingClientRect().top;
    return top >= -3 && top <= 70;
  }, id);
}

async function reading(page) {
  return page.evaluate(() => ({
    kwh: document.getElementById('kwh-input').value,
    reading: document.querySelector('[data-testid="curve-current-reading"]').textContent,
    bill: document.querySelector('[data-testid="hero-monthly-bill"]').textContent,
  }));
}

async function position(page) {
  return page.evaluate(() => {
    const bounds = document.getElementById(location.hash.slice(1))?.getBoundingClientRect();
    return {
      hash: location.hash, search: location.search, y: Math.round(scrollY), entries: history.length,
      top: bounds && Math.round(bounds.top), offset: history.state?.chapterOffset,
      active: document.querySelector('.chapter-ruler [aria-current="location"]')?.dataset.chapterTarget,
    };
  });
}

async function waitForRest(page) {
  await page.evaluate(() => new Promise(resolve => {
    let y = scrollY;
    let stable = 0;
    const sample = () => {
      stable = scrollY === y ? stable + 1 : 0;
      y = scrollY;
      if (stable >= 5) resolve();
      else requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  }));
}

async function verifyRuler(browser, base, viewport, motion) {
  const run = await openPage(browser, base, viewport, { suffix: '?p=JS&k=310', motion });
  const { page } = run;
  const tag = `ruler-${viewport.width}`;
  await page.evaluate(() => document.fonts.ready);
  await header(page, 'ranking').click();
  await waitAt(page, 'ranking');
  await waitForRest(page);
  await page.mouse.move(840, 420);
  const initial = await position(page);
  await page.mouse.wheel(0, 160);
  await page.waitForFunction(y => scrollY > y + 60, initial.y);
  await waitForRest(page);
  const source = await position(page);
  assert.equal(source.entries, initial.entries);
  assert.equal(source.hash, '#ranking');
  const inputs = await reading(page);
  const jump = chapter(page, 'story-reversal');
  if (motion === 'reduce') {
    await jump.focus();
    await page.keyboard.press('Enter');
  } else {
    await jump.click();
  }
  await waitAt(page, 'story-reversal');
  await waitForRest(page);
  await page.waitForFunction(() => document.querySelector('[data-chapter-target="story-reversal"]').getAttribute('aria-current') === 'location');
  const destination = await position(page);
  await snap(page, `${tag}-jump`);
  await page.goBack();
  await waitForRest(page);
  const back = await position(page);
  await snap(page, `${tag}-back`);
  console.log(JSON.stringify({ ruler: viewport.width, source, destination, back, inputs }));
  assert.equal(destination.hash, '#story-reversal');
  assert.equal(destination.entries, source.entries + 1);
  assert.equal(back.hash, '#ranking');
  assert.ok(Math.abs(back.top - source.top) <= 2, JSON.stringify({ source, back }));
  assert.deepEqual(await reading(page), inputs);
  await page.goForward();
  await waitAt(page, 'story-reversal');
  assert.equal((await position(page)).hash, '#story-reversal');
  assert.deepEqual(await reading(page), inputs);
  await jump.click();
  assert.equal((await position(page)).entries, destination.entries);
  await run.close();
}

async function verifyRulerHistory(browser, base) {
  const run = await openPage(browser, base, { width: 1440, height: 900 }, { suffix: '?p=QH&k=400#story-reversal' });
  const { page } = run;
  const reversal = page.locator('#story-reversal');
  const detail = reversal.getByTestId('story-detail');
  await detail.getByText('400 度时，青海反超北京').waitFor();
  await reversal.getByTestId('story-jump-sh-400').click();
  await detail.getByText('400 度时，上海退至第 7').waitFor();
  await chapter(page, 'statement').click();
  await waitAt(page, 'statement');
  await page.locator('#kwh-input').fill('575');
  await page.goBack();
  await page.waitForURL('**p=QH&k=575#story-reversal');
  await detail.getByText('400 度时，上海退至第 7').waitFor();
  const edited = await reading(page);
  assert.equal(edited.kwh, '575');
  await page.goForward();
  await page.waitForURL('**p=QH&k=575#statement');
  assert.deepEqual(await reading(page), edited);
  await page.goBack();
  await detail.getByRole('button', { name: '收起本段说明' }).click();
  await chapter(page, 'ranking').click();
  await waitAt(page, 'ranking');
  await page.goBack();
  await detail.waitFor({ state: 'detached' });
  assert.deepEqual(await reading(page), edited);
  await reversal.getByTestId('story-jump-sh-400').click();
  const viewBill = detail.getByRole('button', { name: '用此条件看账单' });
  await viewBill.scrollIntoViewIfNeeded();
  await waitForRest(page);
  const buttonBounds = await viewBill.boundingBox();
  const buttonTop = Math.round(buttonBounds.y);
  await page.mouse.click(buttonBounds.x + buttonBounds.width / 2, buttonBounds.y + buttonBounds.height / 2);
  await page.waitForURL('**p=SH&k=400#statement');
  assert.equal((await reading(page)).kwh, '400');
  await chapter(page, 'story-reverse-tier').click();
  await waitAt(page, 'story-reverse-tier');
  await page.goBack();
  await page.waitForURL('**p=SH&k=400#statement');
  assert.equal((await reading(page)).kwh, '400');
  await page.goBack();
  await page.waitForURL('**p=QH&k=575#story-reversal');
  await viewBill.evaluate((button, top) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Story button returned to ${button.getBoundingClientRect().top}, expected ${top}, focus ${document.activeElement.id}`)), 3000);
    const check = () => {
      if (document.activeElement !== button || Math.abs(button.getBoundingClientRect().top - top) > 2) {
        requestAnimationFrame(check);
      } else {
        clearTimeout(timer);
        resolve();
      }
    };
    requestAnimationFrame(check);
  }), buttonTop);
  assert.deepEqual(await reading(page), edited);
  await snap(page, 'ruler-1440-story-return');
  console.log(JSON.stringify({ rulerHistory: { edited, restored: await position(page), buttonTop } }));
  await run.close();
}

async function verifyModalHistory(browser, base) {
  const results = [];
  for (const [target, testId, trigger] of [
    ['ranking', 'province-drawer', page => page.getByTestId('rank-row-GD')],
    ['statement', 'province-picker-modal', page => page.locator('#statement .inline-prov-trigger')],
  ]) {
    const run = await openPage(browser, base, { width: 1440, height: 900 }, { suffix: '?p=JS&k=310#curve' });
    const { page } = run;
    await page.evaluate(() => document.fonts.ready);
    await waitForRest(page);
    const start = await position(page);
    const initial = await reading(page);
    await chapter(page, target).click();
    await waitAt(page, target);
    await trigger(page).click();
    const dialog = page.getByTestId(testId);
    await dialog.waitFor();
    const opened = await position(page);
    await page.goBack();
    await page.waitForURL('**#curve');
    await waitForRest(page);
    const stayedOpen = await dialog.isVisible();
    if (stayedOpen) await page.keyboard.press('Escape');
    await waitForRest(page);
    const back = await position(page);
    await snap(page, 'ruler-modal-history-' + target);
    results.push({ target, stayedOpen, start, opened, back, bill: await reading(page) });
    assert.deepEqual(await reading(page), initial);
    await run.close();
  }
  console.log(JSON.stringify({ rulerModalHistory: results }));
  assert.ok(results.every(result => !result.stayedOpen && result.back.hash === '#curve' &&
    Math.abs(result.back.y - result.start.y) <= 2), JSON.stringify(results));
}

module.exports = { verifyRuler, verifyRulerHistory, verifyModalHistory };
