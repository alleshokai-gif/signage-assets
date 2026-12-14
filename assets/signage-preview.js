(function (root, factory) {
  const preview = factory();
  if (typeof module === 'object' && module.exports) module.exports = preview;
  else root.SignagePreview = preview;
})(typeof window === 'object' ? window : globalThis, function () {
  const key = 'signage-preview-v1';
  const presets = ['1280x800', '1280x752', '1334x800', '1440x900', '1200x750', '1920x1200'];

  function read(storage) {
    try { return JSON.parse(storage().getItem(key)) || {}; }
    catch (_) { return {}; }
  }

  function write(storage, changes) {
    try { storage().setItem(key, JSON.stringify({...read(storage), ...changes})); }
    catch (_) { /* URL settings still work if storage is unavailable. */ }
  }

  function isDesktop(win) {
    return !/Android|Silk|KF|Fully[ -]?Kiosk|wv/i.test(win.navigator.userAgent)
      && typeof win.matchMedia === 'function'
      && win.matchMedia('(pointer:fine)').matches
      && win.matchMedia('(hover:hover)').matches;
  }

  function shouldPreview(win, url, settings) {
    return win.top === win && !url.searchParams.has('preview')
      && url.searchParams.get('full') !== '1' && settings.full !== true && isDesktop(win);
  }

  function canReturn(win, settings) {
    return win.top === win && (settings.full === true || isDesktop(win));
  }

  function viewport(value) {
    const match = /^(\d{1,5})x(\d{1,5})$/.exec(value || '');
    if (!match) return null;
    const width = Number(match[1]);
    const height = Number(match[2]);
    return width && height ? {width, height, value: width + 'x' + height} : null;
  }

  function scale(width, height, availableWidth, availableHeight, fit) {
    return fit ? Math.max(0, Math.min(1, availableWidth / width, availableHeight / height)) : 1;
  }

  function portalUrl(base, page, params = {}) {
    const url = new URL(page, base);
    url.search = base.search;
    url.hash = base.hash;
    for (const name of ['vp', 'fit', 'full', 'preview']) url.searchParams.delete(name);
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
    return url;
  }

  function previewUrl(base) {
    const url = new URL('preview/', base);
    url.search = base.search;
    url.hash = base.hash;
    url.searchParams.delete('full');
    url.searchParams.delete('preview');
    return url;
  }

  return {presets, read, write, isDesktop, shouldPreview, canReturn, viewport, scale, portalUrl, previewUrl};
});
