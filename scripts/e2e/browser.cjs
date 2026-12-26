const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright-core');

const decoder = require.resolve('jsqr');
const executablePath = process.env.CHROMIUM_BIN || chromium.executablePath();
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };
let artifactDirectory;

async function save(name, data) {
  assert.equal(path.basename(name), name);
  await fs.writeFile(path.join(artifactDirectory, name), data);
}

async function snap(page, name) {
  await save(name + '.png', await page.screenshot({ timeout: 12000, scale: 'css' }));
}

async function stop(child) {
  if (child && child.exitCode === null && child.signalCode === null) {
    const done = once(child, 'close');
    child.kill();
    await done;
  }
}

async function withBrowser({ url, output }, run) {
  await fs.access(executablePath);
  artifactDirectory = output || await fs.mkdtemp(path.join(os.tmpdir(), 'elec-acceptance-'));
  await fs.mkdir(artifactDirectory, { recursive: true });
  const browserTemp = await fs.mkdtemp('/tmp/elec-e2e-');
  const dist = path.resolve('dist');
  const server = !url && http.createServer(async (request, response) => {
    try {
      const route = new URL(request.url, 'http://localhost').pathname.replace(/^\/cn-elec-rank\//, '');
      const filename = path.resolve(dist, route || 'index.html');
      assert.ok(filename.startsWith(dist + path.sep));
      response.setHeader('Content-Type', mime[path.extname(filename)] || 'application/octet-stream');
      response.end(await fs.readFile(filename));
    } catch {
      response.writeHead(404).end();
    }
  });
  if (server) {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
  }

  const display = spawn(process.env.XVFB_BIN || 'Xvfb', [
    '-displayfd', '1', '-screen', '0', '3456x1400x24', '-nolisten', 'tcp', '-ac',
  ]);
  let browser;
  try {
    const [number] = await Promise.race([
      once(display.stdout, 'data'),
      once(display, 'exit').then(([code]) => { throw new Error('Xvfb exited with ' + code); }),
    ]);
    assert.match(number.toString().trim(), /^\d+$/);
    const env = { ...process.env, DISPLAY: ':' + number.toString().trim(), TMPDIR: browserTemp };
    browser = await chromium.launch({
      headless: false, executablePath, env, args: ['--no-sandbox', '--disable-gpu'],
    });
    const base = url || 'http://127.0.0.1:' + server.address().port + '/cn-elec-rank/';
    console.log(JSON.stringify({ browser: browser.version(), renderer: 'isolated Xvfb', node: process.version, platform: process.platform }));
    await run({ browser, base, env, chromium, executablePath, artifactDirectory });
  } finally {
    await browser?.close();
    await stop(display);
    if (server) server.close();
    await fs.rm(browserTemp, { recursive: true, force: true });
    if (!output) await fs.rm(artifactDirectory, { recursive: true, force: true });
  }
}

async function metric(loc) {
  return loc.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const height = Math.max(0, Math.min(rect.bottom, innerHeight) - Math.max(rect.top, 48));
    return { top: Math.round(rect.top), height: Math.round(rect.height), visible: Math.round(height), scroll: Math.round(scrollY) };
  });
}

async function at(page, loc, top = 86) {
  await loc.evaluate((element, y) => window.scrollBy({
    top: element.getBoundingClientRect().top - y,
    behavior: 'instant',
  }), top);
  await page.waitForTimeout(400);
}

async function scrollAboveViewport(page, selector) {
  await page.locator(selector).evaluate(element => window.scrollBy({
    top: element.getBoundingClientRect().bottom + innerHeight / 4,
    behavior: 'instant',
  }));
  await page.waitForFunction(selector => document.querySelector(selector)?.getBoundingClientRect().bottom <= 0, selector);
}


async function openPage(browser, base, viewport, options = {}) {
  const { motion = 'reduce', system = false, weak = false, suffix = '', beforeNavigation, mobile = viewport.width <= 720 } = options;
  const context = await browser.newContext({
    viewport,
    isMobile: mobile, hasTouch: mobile,
    deviceScaleFactor: mobile ? 2.625 : 1,
    reducedMotion: motion,
  });
  const errors = [];
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', entry => {
    if (entry.type() === 'error' && !/net::ERR_|Failed to load resource/.test(entry.text())) errors.push(entry.text());
  });
  if (weak) {
    await context.route(url => !url.href.startsWith(base), route => route.abort());
  }
  await context.addInitScript(({ enabled }) => {
    window.__shareChecks = { enabled, abort: false, fail: false, checked: null, requests: [] };
    window.__copied = { permit: true };
    const clip = {
      async write([item]) {
        if (!window.__copied.permit) throw new DOMException('Mock denied', 'NotAllowedError');
        window.__copied.blob = await item.getType('image/png');
      },
      async writeText(text) {
        if (!window.__copied.permit) throw new DOMException('Mock denied', 'NotAllowedError');
        window.__copied.text = text;
      },
    };
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clip });
    document.execCommand = () => false;
    Object.defineProperties(navigator, {
      canShare: { configurable: true, value: (data) => {
        window.__shareChecks.checked = data;
        return window.__shareChecks.enabled && data.files?.length === 1 && data.files[0].type === 'image/png';
      } },
      share: { configurable: true, value: async data => {
        const state = window.__shareChecks;
        state.requests.push({ file: data.files[0], confirmed: state.checked === data, userActivation: navigator.userActivation.isActive });
        if (state.abort) throw new DOMException('Mock cancel', 'AbortError');
        if (state.fail) throw new DOMException('Mock share error', 'NotAllowedError');
      } },
    });
  }, { enabled: system });
  await beforeNavigation?.(page);
  await page.goto(base + suffix, { waitUntil: 'domcontentloaded' });
  await page.bringToFront();
  await page.waitForFunction(() => document.visibilityState === 'visible');
  page.setDefaultTimeout(12000);
  await page.getByTestId('curve-current-reading').waitFor();
  return {
    page, context,
    async close() {
      assert.deepEqual(errors, []);
      await context.close();
    },
  };
}


async function decode(page, src) {
  if (!await page.evaluate(() => typeof window.jsQR === 'function')) {
    await page.addScriptTag({ path: decoder });
  }
  return page.evaluate(async (source) => {
    const image = new Image();
    image.src = source;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return window.jsQR(pixels.data, pixels.width, pixels.height)?.data;
  }, src);
}


module.exports = { at, decode, metric, openPage, save, scrollAboveViewport, snap, stop, withBrowser };
