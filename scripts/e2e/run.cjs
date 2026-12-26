const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { withBrowser } = require('./browser.cjs');
const opening = require('./opening.cjs');
const stories = require('./stories.cjs');
const exploration = require('./story-exploration.cjs');
const reader = require('./reader.cjs');
const paper = require('./paper.cjs');
const picker = require('./picker.cjs');
const drawer = require('./drawer.cjs');
const { verifyRuler, verifyRulerHistory, verifyModalHistory } = require('./chapter-navigation.cjs');
const { verifyCurveShareBounds, verifyCurveShareConfirmed, verifyCurveShareDesktop, verifyCurveShareLong } = require('./curve-sharing.cjs');
const { checkNativeVisibility } = require('./visibility.cjs');

const { values: options } = parseArgs({ options: {
  suite: { type: 'string', default: 'all' },
  match: { type: 'string' },
  url: { type: 'string' },
  output: { type: 'string' },
  capture: { type: 'string' },
} });

const check = (task, ...args) => ({ browser, base }) => task(browser, base, ...args);
const { phone, desktop } = stories;

async function checkAssets({ base }) {
  const index = await fs.readFile(path.resolve('dist/index.html'));
  const assets = [...index.toString().matchAll(/(?:href|src)="([^"]*\/assets\/([^"]+))"/g)];
  assert.ok(assets.length > 0);
  for (const [url, filename] of [[base, 'index.html'], ...assets.map(([, url, name]) => [url, 'assets/' + name])]) {
    const response = await fetch(new URL(url, base));
    assert.ok(response.ok, `${filename}: HTTP ${response.status}`);
    const built = await fs.readFile(path.resolve('dist', filename));
    assert.ok(Buffer.from(await response.arrayBuffer()).equals(built), filename);
    console.log(JSON.stringify({ publishedAsset: filename, bytes: built.length }));
  }
}
const storyTests = {
  'chapter ruler pointer': check(verifyRuler, desktop, 'no-preference'),
  'chapter ruler keyboard': check(verifyRuler, { width: 1920, height: 955 }, 'reduce'),
  'chapter ruler history': check(verifyRulerHistory),
  'chapter ruler modal history': check(verifyModalHistory),
  layouts: check(stories.checkLayouts),
  chapters: check(stories.checkChapters),
  'chapter readability': check(stories.checkStoryReadability),
  'story history entries': check(stories.checkStoryHistory),
  'modified story link': check(stories.checkModifiedStoryLink),
  'updated story selection': check(stories.checkUpdatedStorySelection),
  'story entry defaults': check(stories.checkStoryEntryDefaults),
  'desktop previews': check(stories.checkPreview, desktop),
  'phone previews': check(stories.checkPreview, phone),
  'preview pauses': check(stories.checkPreviewPauses),
  'story exploration desktop preview': check(exploration.previewPlayback, false),
  'story exploration phone preview': check(exploration.previewPlayback, true),
  'story exploration mouse and keys': check(exploration.chaptersMouse),
  'story exploration touch': check(exploration.chaptersTouch),
  'story exploration preview visibility': exploration.previewVisibility,
};
const openingTests = {
  'desktop timeline': check(opening.timeline, desktop),
  'phone timeline': check(opening.timeline, phone),
  'desktop takeover': check(opening.takeover, desktop),
  'phone takeover': check(opening.takeover, phone),
  'phone gestures': check(opening.gestures),
  'preview takeover': check(opening.previewTakeover),
  '320 px endpoints': check(opening.endpoints, { width: 320, height: 700 }),
  '393 px endpoints': check(opening.endpoints, phone),
  'desktop curve end labels': check(opening.endLabelInput, desktop),
  'phone curve end labels': check(opening.endLabelInput, phone),
  'bill deep link': check(opening.deepLinks),
  'replay boundary': check(opening.race),
  'visibility and reduced motion': check(opening.reducedAndHidden),
  'native background tab': checkNativeVisibility,
  'pending font request': check(opening.weakFonts),
};
const shareTests = {
  'curve sharing desktop': check(verifyCurveShareDesktop),
  'curve sharing confirmed inputs': check(verifyCurveShareConfirmed),
  'curve sharing touch and regions': check(verifyCurveShareLong),
  'curve sharing boundaries': check(verifyCurveShareBounds),
  'desktop sharing': check(stories.checkShare, desktop),
  'phone sharing': check(stories.checkShare, phone),
  'sharing fallback': check(stories.checkFallback),
  'fast share change': check(stories.checkFastShare),
};
const paperTests = {
  'paper hold desktop': check(paper.desktop),
  'paper hold wide': check(paper.wide),
  'paper hold first screen and movement': check(paper.regular),
  'paper hold moving charge': check(paper.tracking),
  'paper hold moving through body': check(paper.bodyTracking),
  'paper hold moving into chart': check(paper.enteringChart),
  'paper hold input and motion guards': check(paper.guards),
  'paper hold touch': check(paper.phone),
  'paper hold background tab': paper.background,
};
const pickerTests = {
  'picker desktop': check(picker.checkDesk),
  'picker search confirmation': check(picker.checkSearchConfirmation),
  'picker mouse sweep': check(picker.checkMouseSweep),
  'picker touch': check(picker.checkTouch),
  'picker wide and price zones': check(picker.checkWide),
  'picker 320 and zero bills': check(picker.checkSmall),
};
const drawerTests = {
  'drawer desktop': check(drawer.checkDrawerDesk),
  'drawer touch': check(drawer.checkDrawerTouch),
};
const readerTests = {
  'reader desktop': check(reader.desktop, desktop),
  'reader wide': check(reader.desktop, { width: 1920, height: 955 }),
  'reader phone': check(reader.phone),
  'reader narrow and rotation': check(reader.narrow),
};
const suites = {
  all: { ...storyTests, ...openingTests, ...shareTests, ...paperTests, ...pickerTests, ...drawerTests, ...readerTests },
  drawer: drawerTests,
  picker: pickerTests,
  layout: { layouts: storyTests.layouts },
  opening: openingTests,
  stories: storyTests,
  share: shareTests,
  reader: readerTests,
  online: {
    'published assets': checkAssets,
    'desktop timeline': openingTests['desktop timeline'],
    'phone timeline': openingTests['phone timeline'],
    'phone takeover': openingTests['phone takeover'],
    'preview takeover': openingTests['preview takeover'],
    'phone sharing': shareTests['phone sharing'],
    'sharing fallback': shareTests['sharing fallback'],
  },
};

async function printArtifacts(directory) {
  if (!options.capture) return;
  const select = new RegExp(options.capture);
  for (const name of (await fs.readdir(directory)).sort()) {
    if (select.test(name)) {
      const content = await fs.readFile(path.join(directory, name));
      console.log('E2E_ARTIFACT ' + name + ' ' + content.toString('base64'));
    }
  }
}

async function main() {
  assert.ok(Object.hasOwn(suites, options.suite), 'Unknown suite: ' + options.suite);
  const match = new RegExp(options.match || '');
  const tasks = Object.entries(suites[options.suite]).filter(([name]) => match.test(name));
  assert.ok(tasks.length > 0, 'No matching tests');
  assert.ok(options.suite !== 'online' || options.url, 'Provide --url for the online suite');
  const url = options.url && new URL(options.url).href.replace(/\/?$/, '/');
  await withBrowser({ url, output: options.output }, async runtime => {
    const failures = [];
    for (const [name, test] of tasks) {
      const start = Date.now();
      try {
        await test(runtime);
        console.log(JSON.stringify({ test: name, status: 'passed', ms: Date.now() - start }));
      } catch (error) {
        failures.push(name);
        console.error(JSON.stringify({ test: name, status: 'failed', error: error.stack }));
      } finally {
        await Promise.all(runtime.browser.contexts().map(context => context.close()));
      }
    }
    await printArtifacts(runtime.artifactDirectory);
    assert.deepEqual(failures, []);
  });
}

main().catch(error => { console.error(error); process.exitCode = 1; });
