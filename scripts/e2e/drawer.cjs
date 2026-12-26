const assert = require('node:assert/strict');
const { at, openPage, snap } = require('./browser.cjs');

const drawer = page => page.getByTestId('province-drawer');
const contents = page => drawer(page).locator('.drawer-body');
const close = page => drawer(page).getByRole('button', { name: '关闭详情抽屉' });
const row = page => page.getByTestId('rank-row-GD');
const filter = page => page.getByRole('button', { name: '省内多价区', exact: true });

async function focusIs(locator) {
  assert.equal(await locator.evaluate(element => element === document.activeElement), true);
}

async function drawerFocus(page) {
  return drawer(page).evaluate(element => ({
    inside: element.contains(document.activeElement),
    row: document.activeElement?.getAttribute('data-province-code'),
  }));
}

async function touchSwipe(cdp, x, from, to) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: from }] });
  for (const step of [0.2, 0.45, 0.75, 1]) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove', touchPoints: [{ x, y: Math.round(from + (to - from) * step) }],
    });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function checkDrawerDesk(browser, base) {
  const session = await openPage(browser, base, { width: 1440, height: 900 }, { suffix: '?p=JS&k=200' });
  const { page } = session;
  await filter(page).click();
  assert.equal(await page.locator('[data-province-code]').count(), 5);
  await at(page, row(page), 380);
  const scroll = await page.evaluate(() => scrollY);
  const url = page.url();
  await row(page).focus();
  await page.keyboard.press('Enter');
  await drawer(page).waitFor();
  const opened = await drawerFocus(page);
  await page.keyboard.press('Tab');
  const afterTab = await drawerFocus(page);
  await snap(page, 'drawer-desktop-tab');
  console.log(JSON.stringify({ drawerDesktop: { opened, afterTab, filteredRows: 5 } }));
  assert.equal(opened.inside, true, 'opening the details drawer moves focus off the ranking row');
  assert.equal(afterTab.inside, true, 'Tab stays inside the details drawer');
  const focusable = await drawer(page).locator('button, a[href], [tabindex="0"]').count();
  for (const key of ['Tab', 'Shift+Tab']) {
    for (let step = 0; step < focusable + 2; step += 1) {
      await page.keyboard.press(key);
      assert.equal((await drawerFocus(page)).inside, true, key + ' must stay inside the drawer');
    }
  }
  await page.mouse.move(350, 430);
  await page.mouse.wheel(0, 380);
  await page.waitForTimeout(220);
  assert.equal(await page.evaluate(() => scrollY), scroll);
  await page.keyboard.press('Escape');
  await drawer(page).waitFor({ state: 'hidden' });
  await focusIs(row(page));
  assert.equal(await page.evaluate(() => scrollY), scroll);
  assert.equal(page.url(), url);

  await row(page).click();
  await page.mouse.click(350, 430);
  await drawer(page).waitFor({ state: 'hidden' });
  await focusIs(row(page));
  assert.equal(await page.evaluate(() => scrollY), scroll);

  await row(page).click();
  const billBefore = await page.getByTestId('rank-bill-GD').innerText();
  await drawer(page).getByRole('button', { name: /潮汕/ }).click();
  await page.waitForFunction(() => new URLSearchParams(location.search).get('r') === 'GD:gd-9');
  assert.match(await drawer(page).locator('.drawer-title').innerText(), /广东.*潮汕/s);
  const newBill = await page.getByTestId('rank-bill-GD').innerText();
  assert.notEqual(newBill, billBefore);
  assert.match(await drawer(page).locator('.drawer-snapshot-bill').innerText(), /¥135\.78/);
  assert.equal(newBill, '¥135.78');
  await drawer(page).getByRole('button', { name: '在主图表中高亮此省' }).click();
  await page.waitForFunction(() => new URLSearchParams(location.search).get('p') === 'GD');
  assert.ok(await drawer(page).isVisible(), 'pinning applies the province and keeps the drawer open');
  assert.equal((await drawerFocus(page)).inside, true, 'pinning keeps focus inside when the used button disappears');
  await close(page).click();
  await drawer(page).waitFor({ state: 'hidden' });
  await focusIs(row(page));
  assert.equal(await page.locator('[data-province-code]').count(), 5);
  assert.equal(await page.getByTestId('hero-monthly-bill').innerText(), newBill);
  assert.match(await page.getByTestId('curve-current-reading').innerText(), /广东.*潮汕/s);

  const billEntry = page.getByTestId('open-selected-detail-btn');
  await billEntry.click();
  assert.match(await drawer(page).locator('.drawer-title').innerText(), /广东/);
  await close(page).click();
  await focusIs(billEntry);

  await page.getByTestId('toggle-sources-index-btn').click();
  const methodologyEntry = page.getByTestId('sources-index-grid').getByRole('button', { name: /查看广东官方文件/ });
  await methodologyEntry.click();
  assert.match(await drawer(page).locator('.drawer-title').innerText(), /广东/);
  await close(page).click();
  await focusIs(methodologyEntry);
  await session.close();
}

async function checkDrawerTouch(browser, base) {
  const session = await openPage(browser, base, { width: 393, height: 852 }, { suffix: '?p=JS&k=200' });
  const { page, context } = session;
  await filter(page).tap();
  await at(page, row(page), 345);
  const scroll = await page.evaluate(() => scrollY);
  await row(page).tap();
  await drawer(page).waitFor();
  const cdp = await context.newCDPSession(page);
  await touchSwipe(cdp, 25, 54, 290);
  await page.waitForTimeout(300);
  const afterHeader = await page.evaluate(() => scrollY);
  await snap(page, 'drawer-phone-header-swipe');

  const source = page.getByTestId('drawer-official-sources').getByRole('link').first();
  for (let step = 0; step < 12; step += 1) {
    const inView = await source.evaluate(element => {
      const { top, bottom } = element.getBoundingClientRect();
      return top > 100 && bottom < innerHeight - 10;
    });
    if (inView) break;
    await touchSwipe(cdp, 355, 720, 370);
    await page.waitForTimeout(230);
  }
  const bodyScroll = await contents(page).evaluate(element => element.scrollTop);
  await snap(page, 'drawer-phone-official-sources');
  console.log(JSON.stringify({ drawerTouch: { initial: scroll, afterHeader, bodyScroll } }));
  assert.equal(afterHeader, scroll, 'touching the drawer header never scrolls the ranking below');
  assert.ok(bodyScroll > 750, 'touch swipes inside the drawer reach long content');
  const sourceBox = await source.boundingBox();
  assert.ok(sourceBox && sourceBox.y > 100 && sourceBox.y + sourceBox.height < 852, 'an official source link is visible without navigating externally');
  assert.equal(await page.evaluate(() => scrollY), scroll);
  await close(page).tap();
  await drawer(page).waitFor({ state: 'hidden' });
  await focusIs(row(page));
  assert.equal(await page.evaluate(() => scrollY), scroll);
  assert.equal(await page.locator('[data-province-code]').count(), 5);
  await snap(page, 'drawer-phone-close');
  await session.close();
}

module.exports = { checkDrawerDesk, checkDrawerTouch };
