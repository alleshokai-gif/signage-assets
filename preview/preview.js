(() => {
  const preview = window.SignagePreview;
  if (window.top !== window || !preview) return;

  const url = new URL(location.href);
  const storage = () => localStorage;
  const stored = preview.read(storage);
  const get = id => document.getElementById(id);
  const size = get('size');
  const fit = get('fit');
  const custom = get('custom');
  const input = get('viewport');
  const normal = get('normal');
  const frame = get('portal');
  const stage = get('stage');
  const main = stage.parentElement;
  let box = preview.viewport(url.searchParams.get('vp')) || preview.viewport(stored.vp)
    || preview.viewport(preview.presets[0]);

  for (const preset of preview.presets) size.add(new Option(preset.replace('x', '×'), preset), size.options.length - 1);
  size.value = preview.presets.includes(box.value) ? box.value : 'custom';
  fit.value = ['0', '1'].includes(url.searchParams.get('fit')) ? url.searchParams.get('fit')
    : stored.fit === false ? '0' : '1';
  custom.hidden = size.value !== 'custom';
  input.value = box.value;
  normal.href = preview.portalUrl(url, '../index.html', {full: '1'});
  normal.addEventListener('click', () => preview.write(storage, {full: true}));

  function layout() {
    const factor = preview.scale(box.width, box.height, main.clientWidth, main.clientHeight, fit.value === '1');
    frame.style.width = box.width + 'px';
    frame.style.height = box.height + 'px';
    frame.style.transform = 'scale(' + factor + ')';
    stage.style.width = box.width * factor + 'px';
    stage.style.height = box.height * factor + 'px';
    const provisional = preview.presets.includes(box.value) ? '（暫定）' : '';
    get('summary').textContent = 'シャオ美 ' + box.width + '×' + box.height + provisional
      + '・表示倍率 ' + Math.round(factor * 100) + '%';
  }

  function save() {
    url.searchParams.set('vp', box.value);
    url.searchParams.set('fit', fit.value);
    history.replaceState(null, '', url);
    preview.write(storage, {vp: box.value, fit: fit.value === '1', full: false});
    layout();
  }

  size.addEventListener('change', () => {
    custom.hidden = size.value !== 'custom';
    if (!custom.hidden) return input.focus();
    box = preview.viewport(size.value);
    input.value = box.value;
    save();
  });
  fit.addEventListener('change', save);
  input.addEventListener('input', () => input.setCustomValidity(''));
  get('size-form').addEventListener('submit', event => {
    event.preventDefault();
    const value = preview.viewport(input.value.trim());
    if (!value) {
      input.setCustomValidity('正の幅と高さを指定してください');
      input.reportValidity();
      return;
    }
    box = value;
    save();
  });
  window.addEventListener('resize', layout);
  if (typeof ResizeObserver === 'function') new ResizeObserver(layout).observe(main);
  save();

  async function openPortal() {
    const portal = preview.portalUrl(url, '../index.html', {preview: '1'});
    if (!/^[\w.-]+$/.test(portal.searchParams.get('v') || '')) {
      portal.searchParams.delete('v');
      try {
        const response = await fetch('../assets/version.js?t=' + Date.now(), {cache: 'no-store'});
        if (response.ok) {
          const version = (await response.text()).match(/\bversion\s*:\s*"([\w.-]+)"/)?.[1];
          if (version) portal.searchParams.set('v', version);
        }
      } catch (_) { /* The portal can resolve its release on load. */ }
    }
    frame.src = portal.href;
  }

  openPortal();
})();
