const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { stop } = require('./browser.cjs');

async function withNativeTab({ base, chromium, env, executablePath }, run) {
  const profile = await fs.mkdtemp(path.join(env.TMPDIR, 'visibility-'));
  let chrome;
  let browser;
  try {
    chrome = spawn(executablePath, [
      '--no-first-run', '--no-sandbox', '--remote-debugging-port=0', '--user-data-dir=' + profile,
      '--window-size=1500,970', 'about:blank',
    ], { env });
    const address = await new Promise((resolve, reject) => {
      let pending = '';
      const timer = setTimeout(() => reject(Error('Chrome DevTools address not found')), 12000);
      chrome.stderr.on('data', buffer => {
        pending += buffer.toString();
        const hit = pending.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[a-f\d-]+)/);
        if (hit) { clearTimeout(timer); resolve(hit[1]); }
        if (pending.length > 24000) pending = pending.slice(-6000);
      });
    });
    browser = await chromium.connectOverCDP(address, { noDefaults: true });
    const [page] = browser.contexts()[0].pages();
    const key = name => execFileSync('python3', ['-c', `
from ctypes import CDLL, c_char_p, c_int, c_uint, c_ulong, c_void_p
import sys
x = CDLL('libX11.so.6')
t = CDLL('libXtst.so.6')
x.XOpenDisplay.argtypes = [c_char_p]
x.XOpenDisplay.restype = c_void_p
x.XStringToKeysym.argtypes = [c_char_p]
x.XStringToKeysym.restype = c_ulong
x.XKeysymToKeycode.argtypes = [c_void_p, c_ulong]
x.XKeysymToKeycode.restype = c_uint
t.XTestFakeKeyEvent.argtypes = [c_void_p, c_uint, c_int, c_ulong]
x.XFlush.argtypes = [c_void_p]
x.XCloseDisplay.argtypes = [c_void_p]
d = x.XOpenDisplay(None)
assert d is not None
ctrl = x.XKeysymToKeycode(d, x.XStringToKeysym(b'Control_L'))
key = x.XKeysymToKeycode(d, x.XStringToKeysym(sys.argv[1].encode()))
for code, down in [(ctrl, 1), (key, 1), (key, 0), (ctrl, 0)]:
    t.XTestFakeKeyEvent(d, code, down, 0)
x.XFlush(d)
x.XCloseDisplay(d)
`, name], { env });
    await run({ page, key, base });
  } finally {
    await browser?.close();
    await stop(chrome);
    await fs.rm(profile, { recursive: true, force: true });
  }
}

async function checkNativeVisibility(runtime) {
  await withNativeTab(runtime, async ({ page, key, base }) => {
    await page.addInitScript(() => {
      window.visibleHistory = [];
      document.addEventListener('visibilitychange', () => visibleHistory.push([performance.now(), document.hidden]));
    });
    await page.goto(base, { waitUntil: 'domcontentloaded' });
    const canvas = page.getByTestId('tariff-curve-canvas');
    await page.waitForFunction(() => document.querySelector('canvas[data-demo=true]')?.dataset.frameCount);
    key('t');
    await page.evaluate(() => new Promise(resolve => {
      if (document.hidden) resolve();
      else document.addEventListener('visibilitychange', resolve, { once: true });
    }));
    assert.equal(await page.evaluate(() => document.hidden), true);
    const frames = await canvas.getAttribute('data-frame-count');
    await page.waitForTimeout(3000);
    assert.equal(await canvas.getAttribute('data-frame-count'), frames);
    key('w');
    await page.waitForFunction(() => !document.hidden && document.querySelector('canvas[data-demo=false]')?.dataset.kwh === '300');
    const visibility = await page.evaluate(() => window.visibleHistory);
    assert.deepEqual(visibility.map(([, hidden]) => hidden), [true, false]);
    console.log(JSON.stringify({ visibility, frames, restored: await canvas.getAttribute('data-kwh') }));
  });
}

module.exports = { checkNativeVisibility, withNativeTab };
