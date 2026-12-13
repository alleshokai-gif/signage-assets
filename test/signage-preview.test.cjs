const assert = require('node:assert/strict');
const test = require('node:test');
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
