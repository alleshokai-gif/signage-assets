const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const preview = require('../assets/signage-preview.js');

function browser(userAgent, pointer = true, hover = true, embedded = false) {
  const win = {
    navigator: {userAgent},
    matchMedia: query => ({matches: query === '(pointer:fine)' ? pointer : hover}),
  };
  win.top = embedded ? {} : win;
  return win;
}

const portal = new URL('https://example.test/signage-assets/index.html');

test('only a top-level desktop with a fine pointer and hover is redirected', () => {
  assert.equal(preview.shouldPreview(browser('Desktop Chrome'), portal, {}), true);
  for (const agent of ['Android', 'Silk', 'KFTRWI', 'FullyKiosk', '; wv)']) {
    assert.equal(preview.shouldPreview(browser(agent), portal, {}), false, agent);
  }
  assert.equal(preview.shouldPreview(browser('Desktop Chrome', false), portal, {}), false);
  assert.equal(preview.shouldPreview(browser('Desktop Chrome', true, false), portal, {}), false);
  assert.equal(preview.shouldPreview(browser('Desktop Chrome', true, true, true), portal, {}), false);
  assert.equal(preview.shouldPreview(browser('Desktop Chrome'), new URL('?full=1', portal), {}), false);
  assert.equal(preview.shouldPreview(browser('Desktop Chrome'), new URL('?preview=1', portal), {}), false);
  assert.equal(preview.shouldPreview(browser('Desktop Chrome'), portal, {full: true}), false);
});

test('portal round trip preserves version and existing navigation parameters', () => {
  const original = new URL('?v=2026.12.13&alertDevice=fire#home', portal);
  const wrapper = preview.portalUrl(original, 'preview/');
  assert.equal(wrapper.pathname, '/signage-assets/preview/');
  wrapper.searchParams.set('vp', '1280x752');
  wrapper.searchParams.set('fit', '0');
  const inner = preview.portalUrl(wrapper, '../index.html', {preview: '1'});
  assert.equal(inner.href, original.href.replace('#home', '&preview=1#home'));
  assert.equal(preview.shouldPreview(browser('Desktop Chrome'), inner, {}), false);
});

test('fit keeps a fixed viewport and scales down only when necessary', () => {
  assert.deepEqual(preview.viewport('1280x752'), {width: 1280, height: 752, value: '1280x752'});
  assert.equal(preview.viewport('0x800'), null);
  assert.equal(preview.scale(1280, 800, 1920, 1200, true), 1);
  assert.equal(preview.scale(1280, 800, 960, 700, true), .75);
  assert.equal(preview.scale(1280, 800, 1600, 600, true), .75);
  assert.equal(preview.scale(1280, 800, 960, 600, false), 1);
});

test('return control is available to top-level desktops and explicitly opted-in touch screens', () => {
  assert.equal(preview.canReturn(browser('Desktop Chrome'), {}), true);
  assert.equal(preview.canReturn(browser('Desktop Chrome', false), {full: true}), true);
  assert.equal(preview.canReturn(browser('Android; Fully Kiosk', false), {}), false);
  assert.equal(preview.canReturn(browser('Desktop Chrome', true, true, true), {full: true}), false);
  const url = new URL('?full=1&preview=1&vp=1200x750&v=fixture.1&mode=demo#home', portal);
  assert.equal(preview.previewUrl(url).href,
    'https://example.test/signage-assets/preview/?vp=1200x750&v=fixture.1&mode=demo#home');
});

const source = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const previewHtml = source('preview/index.html');
const inlineScripts = [...previewHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1]);

async function openPreview({query = '', embedded = false, helper = preview, available = true} = {}) {
  const window = browser('Android; Fully Kiosk', false, false, embedded);
  window.SignagePreview = helper;
  window.addEventListener = () => {};
  const location = {href: new URL('preview/' + query, portal).href};
  const navigations = [], tags = [], requests = [];
  location.replace = next => navigations.push(next);
  const storage = new Map([['signage-preview-v1', JSON.stringify({full: true, fit: false})]]);
  const nodes = new Map();
  let onReady;
  function getElementById(id) {
    if (!nodes.has(id)) nodes.set(id, {
      addEventListener() {}, add() {}, style: {}, textContent: '', options: ['custom'],
      parentElement: {clientWidth: 1280, clientHeight: 800},
    });
    return nodes.get(id);
  }
  const context = vm.createContext({window, location, URL, Option: class {}, Date: {now: () => 123456789},
    history: {replaceState() {}}, localStorage: {
      getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value),
    }, document: {getElementById, write: tag => tags.push(tag), addEventListener: (_, callback) => { onReady = callback; }},
    fetch: async (url, options) => {
      requests.push([url, options.cache]);
      return {ok: available, text: async () => 'window.APP = {version: "fixture.latest"};'};
    },
  });
  for (const script of inlineScripts) vm.runInContext(script, context);
  if (tags.some(tag => tag.includes('src="preview.js?'))) vm.runInContext(source('preview/preview.js'), context);
  onReady?.();
  await new Promise(resolve => setImmediate(resolve));
  return {navigations, tags, requests, nodes, settings: JSON.parse(storage.get('signage-preview-v1'))};
}

test('explicit preview opens on a coarse pointer and passes the page version to its portal', async () => {
  const result = await openPreview({query: '?v=fixture.1&mode=demo'});
  assert.deepEqual(result.navigations, []);
  assert.deepEqual(result.requests, []);
  assert.match(result.nodes.get('summary').textContent, /1280×800/);
  assert.equal(result.nodes.get('portal').src,
    'https://example.test/signage-assets/index.html?v=fixture.1&mode=demo&preview=1');
  assert.equal(result.settings.full, false);
  assert.equal(result.settings.fit, false);
});

test('preview looks up an absent or invalid page version without caching and can recover in the portal', async () => {
  const result = await openPreview({query: '?v=%22%3E'});
  assert.ok(result.tags.every(tag => tag.includes('?v=123456789"')));
  assert.deepEqual(result.requests, [['../assets/version.js?t=123456789', 'no-store']]);
  assert.equal(result.nodes.get('portal').src,
    'https://example.test/signage-assets/index.html?preview=1&v=fixture.latest');
  const unavailable = await openPreview({available: false});
  assert.equal(unavailable.nodes.get('portal').src, 'https://example.test/signage-assets/index.html?preview=1');
});

test('preview still clears full mode and displays an error when the shared script is empty', async () => {
  const result = await openPreview({helper: null});
  assert.equal(result.settings.full, false);
  assert.equal(result.settings.fit, false);
  assert.match(result.nodes.get('summary').textContent, /再読み込み/);
  assert.deepEqual(result.navigations, []);
});

test('only embedded preview redirects to the portal without clearing the stored preference', async () => {
  const result = await openPreview({query: '?v=fixture.1&full=1&fit=0#home', embedded: true, helper: null});
  assert.deepEqual(result.navigations, ['https://example.test/signage-assets/index.html?v=fixture.1&preview=1#home']);
  assert.deepEqual(result.tags, []);
  assert.equal(result.settings.full, true);
});

test('portal icons try the release URL, retry once, then show the label', () => {
  const index = source('index.html');
  const loader = index.match(/    function loadMenuIcon\([\s\S]*?\n    }/)[0];
  const load = vm.runInNewContext(loader + '\nloadMenuIcon', {
    ICON_BASE: 'assets/icons/', Date: {now: () => 123456789}, withVersionParam_: url => url + '?v=fixture.1',
  });
  const icon = new EventTarget();
  let fallbacks = 0;
  load(icon, 'fixture.png', () => ++fallbacks);
  assert.equal(icon.src, 'assets/icons/fixture.png?v=fixture.1');
  icon.dispatchEvent(new Event('error'));
  assert.equal(icon.src, 'assets/icons/fixture.png?v=fixture.1&r=123456789');
  assert.equal(fallbacks, 0);
  icon.dispatchEvent(new Event('error'));
  icon.dispatchEvent(new Event('error'));
  assert.equal(fallbacks, 1);
});
