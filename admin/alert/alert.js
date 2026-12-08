(() => {
  const storageKey = 'SIGNAGE_ALERT_DEVICE_ID';
  const devices = ['living', 'fire', 'pc', 'off'];
  const select = document.getElementById('deviceSelect');
  const deviceStatus = document.getElementById('deviceStatus');
  try {
    const queryDevice = new URLSearchParams(location.search).get('alertDevice');
    if (devices.includes(queryDevice)) localStorage.setItem(storageKey, queryDevice);
    const stored = localStorage.getItem(storageKey);
    select.value = devices.includes(stored) ? stored
      : ['localhost', '127.0.0.1'].includes(location.hostname) ? 'pc' : 'living';
  } catch (_) {
    deviceStatus.textContent = '端末設定の保存領域を利用できません。';
  }

  document.getElementById('deviceSaveButton').addEventListener('click', () => {
    if (!devices.includes(select.value)) return;
    try {
      localStorage.setItem(storageKey, select.value);
      const url = new URL(location.href);
      url.searchParams.delete('alertDevice');
      if (parent !== window) parent.postMessage({type:'SIGNAGE_RELOAD'}, location.origin);
      location.replace(url.href);
    } catch (_) {
      deviceStatus.textContent = '端末設定を保存できませんでした。';
    }
  });

  document.getElementById('topBackButton').addEventListener('click', event => {
    if (parent === window) return;
    event.preventDefault();
    parent.postMessage({type:'SIGNAGE_CLOSE_IFRAME'}, location.origin);
  });

  async function loadOwnerLink() {
    const status = document.getElementById('ownerStatus');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const url = new URL(window.SIGNAGE_CONFIG.apiUrl);
      url.searchParams.set('action', 'ownerAdminUrl');
      const response = await fetch(url, {credentials:'omit', cache:'no-store', signal:controller.signal});
      if (!response.ok) throw new Error('transport');
      const result = await response.json();
      if (result?.ok !== true || typeof result.url !== 'string' ||
          !/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec\?view=owner$/.test(result.url)) {
        throw new Error('unavailable');
      }
      const link = document.getElementById('ownerLink');
      link.href = result.url;
      link.hidden = false;
      status.hidden = true;
    } catch (_) {
      status.textContent = '管理画面の URL を取得できませんでした。';
    } finally {
      clearTimeout(timeout);
    }
  }

  loadOwnerLink();
})();
