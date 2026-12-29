'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

for (const [page, expected, shared] of [
  ['home', ['../assets/signage-view/base.css', 'home-board.css', '../assets/signage-view/client.js',
    'home-board.js'], false],
  ['family', ['../assets/signage-view/base.css', '../home/home-board.css', 'family.css',
    '../assets/signage-view/client.js', '../home/home-board.js', 'family.js'], true]
]) {
  test(`${page} uses one release key for all assets and defers scripts in dependency order`, () => {
    const html = fs.readFileSync(path.join(__dirname, '..', page, 'index.html'), 'utf8');
    const [, loader] = html.match(/<script>([\s\S]*?)<\/script>/);
    assert.doesNotMatch(html.replace(loader, ''), /<(?:link|script)[^>]+(?:href|src)=/);
    for (const [search, global, version] of [
      ['?v=2026.12.13.1234&fixture=1', 'ignored', '2026.12.13.1234'],
      ['?v=%22%3E%26', 'ignored', '%22%3E%26'],
      ['', 'build-key', 'build-key'],
      ['', undefined, '123456789']
    ]) {
      const tags = [];
      vm.runInNewContext(loader, {URLSearchParams, location: {search}, window: {APP_VERSION: global},
        Date: {now: () => 123456789}, document: {write: tag => tags.push(tag)}});
      assert.deepEqual(tags.map(tag => tag.match(/(?:href|src)="([^"]+)"/)[1]),
        expected.map(url => url + '?v=' + version));
      assert.ok(tags.filter(tag => tag.startsWith('<script')).every(tag => tag.startsWith('<script defer ')));
      assert.equal(tags.some(tag => /home-board\.js\?v=[^"]+" data-shared/.test(tag)), shared);
    }
  });
}

const migratedPages = [
  'climate/energy', 'climate/temp', 'finance/cashflow', 'finance/dashboard', 'finance/pickup', 'finance/public-burden',
  'finance/spend-rank', 'finance/tuition', 'finance/utility', 'finance/vendor-rank', 'growth'
];
const root = path.join(__dirname, '..');
const origin = 'https://example.test';

function htmlFiles(dir) {
  return fs.readdirSync(path.join(root, dir), {withFileTypes: true}).flatMap(entry => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return htmlFiles(file);
    return entry.name.endsWith('.html') ? [file] : [];
  });
}

function localAssets(html) {
  // Also matches literal tags inside document.write, where the value can end in ?v=.
  return [...html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)]
    .map(match => new URL(match[1] ?? match[2] ?? match[3], origin))
    .filter(url => url.origin === origin && /\.(?:css|js)$/i.test(url.pathname));
}

test('every same-origin JS and CSS tag in the served pages carries a version query', () => {
  const pages = ['index.html', ...[...migratedPages, 'preview', 'home', 'family', 'school/lunch'].flatMap(htmlFiles)];
  for (const file of pages) {
    const html = fs.readFileSync(path.join(root, file), 'utf8');
    const assets = localAssets(html);
    assert.ok(assets.length, file);
    for (const asset of assets) assert.ok(asset.searchParams.get('v'), `${file}: ${asset.pathname}`);
  }
});

test('climate, finance and growth loaders emit one key and keep scripts deferred', () => {
  for (const page of migratedPages) {
    const html = fs.readFileSync(path.join(root, page, 'index.html'), 'utf8');
    const [, loader] = html.match(/<script>([\s\S]*?)<\/script>/);
    const expectedCount = page === 'finance/public-burden' ? 4 : page.startsWith('finance/') ? 6 : page === 'growth' ? 2 : 5;
    for (const [search, global, version] of [['?v=fixture.1', 'ignored', 'fixture.1'],
      ['', 'fixture.2', 'fixture.2'], ['', undefined, '123456789']]) {
      const tags = [];
      vm.runInNewContext(loader, {URLSearchParams, location: {search}, window: {APP_VERSION: global},
        Date: {now: () => 123456789}, document: {write: tag => tags.push(tag)}});
      const assets = localAssets(tags.join('\n'));
      assert.equal(assets.length, expectedCount, page);
      assert.ok(assets.every(url => url.searchParams.get('v') === version), page);
      assert.ok(tags.filter(tag => tag.startsWith('<script')).every(tag => tag.startsWith('<script defer ')), page);
    }
  }
});
