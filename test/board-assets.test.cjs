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
