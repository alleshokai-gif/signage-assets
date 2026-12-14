const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const [loader, bootstrap] = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1]);
const flush = () => new Promise(resolve => setImmediate(resolve));
const old = '2026.12.13.1421';
const updated = '2026.12.13.1530';

function portal({embedded = false, query = 'v=' + old, seen = new Map(), appVersion = old} = {}) {
  const location = {href: 'https://example.test/signage/index.html?' + query + '#home'};
  const navigations = [];
  const requests = [];
  const scripts = [];
  const timers = [];
  let onLoad;
  let respond = () => ({ok: true, text: async () => `window.APP = {version: "${old}"};`});
  location.replace = href => navigations.push(href);
  const window = {
    APP_VERSION: appVersion,
    sessionStorage: {getItem: key => seen.get(key), setItem: (key, value) => seen.set(key, value)},
    addEventListener: (event, callback) => { assert.equal(event, 'load'); onLoad = callback; },
    setInterval: (callback, delay) => timers.push({callback, delay})
  };
  window.top = embedded ? {} : window;
  const context = {
    URL, location, window, document: {write: html => scripts.push(html)},
    fetch: async (url, options) => { requests.push([url, options.cache]); return respond(); }
  };
  vm.runInNewContext(loader, context);
  vm.runInNewContext(bootstrap, context);
  return {navigations, requests, scripts, timers, seen, window, setResponse: fn => { respond = fn; },
    load: async () => { onLoad?.(); await flush(); }};
}

test('checks the version on load and every five minutes, then preserves the preview URL', async () => {
  const browser = portal({embedded: true, query: `preview=1&v=${old}&mode=demo`});
  assert.match(browser.scripts[0], /assets\/version\.js\?v=2026\.12\.13\.1421/);
  assert.match(browser.scripts[1], /assets\/signage-preview\.js\?v=2026\.12\.13\.1421/);
  await browser.load();
  assert.equal(browser.timers[0].delay, 300_000);
  assert.match(browser.requests[0][0], /^assets\/version\.js\?t=\d+$/);
  assert.equal(browser.requests[0][1], 'no-store');
  assert.deepEqual(browser.navigations, []);

  browser.setResponse(() => ({ok: true, text: async () => `window.APP = {version: "${updated}"};`}));
  await browser.timers[0].callback();
  await browser.timers[0].callback();
  assert.equal(browser.requests.length, 3);
  assert.deepEqual(browser.navigations, [
    `https://example.test/signage/index.html?preview=1&v=${updated}&mode=demo#home`
  ]);

  const reloaded = portal({embedded: true, query: `preview=1&v=${updated}`, seen: browser.seen});
  assert.match(reloaded.scripts[0], /assets\/version\.js\?v=2026\.12\.13\.1530/);
  reloaded.setResponse(() => ({ok: true, text: async () => `window.APP = {version: "${updated}"};`}));
  await reloaded.load();
  assert.deepEqual(reloaded.navigations, [], 'a stale script after reload must not bounce back to the old URL');
  assert.equal(reloaded.window.signageAssetVersion, updated);
});

test('uses a timestamp for both portal scripts when the page version is invalid', () => {
  const browser = portal({query: 'v=%22%3E'});
  const versions = browser.scripts.map(tag => tag.match(/\?v=(\d+)"/)?.[1]);
  assert.ok(versions[0]);
  assert.deepEqual(versions, [versions[0], versions[0]]);
});

test('keeps the preview iframe on the supplied release if version.js is empty', async () => {
  const browser = portal({embedded: true, query: `preview=1&v=${old}`, appVersion: null});
  await browser.load();
  assert.equal(browser.window.signageAssetVersion, old);
  assert.deepEqual(browser.navigations, []);
});

test('leaves the top-level portal in place if the version request fails or has no version', async () => {
  const browser = portal();
  browser.setResponse(() => { throw new Error('offline'); });
  await browser.load();
  browser.setResponse(() => ({ok: false, text: async () => { throw new Error('HTTP failure'); }}));
  await browser.timers[0].callback();
  browser.setResponse(() => ({ok: true, text: async () => 'unrecognized response'}));
  await browser.timers[0].callback();
  assert.equal(browser.requests.length, 3);
  assert.deepEqual(browser.navigations, []);
});

test('skips version polling inside an iframe without the preview flag', async () => {
  const browser = portal({embedded: true});
  await browser.load();
  assert.deepEqual(browser.requests, []);
  assert.deepEqual(browser.timers, []);
});
