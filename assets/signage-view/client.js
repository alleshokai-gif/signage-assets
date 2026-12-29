(function (window) {
  'use strict';

  const API_URLS = {
    production: 'https://script.google.com/macros/s/AKfycbxImsH4sWBlEbYaiEl4X7mUmAsuzr3j8hRJeg7Hlq6fXSQRh79XCGB8PoX7arfbPrnbXQ/exec',
    canary: 'https://script.google.com/macros/s/AKfycbxw8cwcexxphsNzWWEwGpaJfwFe7yAD_ACri5EDhGpDLrEYqmDjhgUYkU2Xki5toyUt_Q/exec'
  };
  const CREDENTIAL_KEY = 'signage.scoped-key.v1';
  const SETUP_URL = 'https://alleshokai-gif.github.io/signage-assets/wi59-canary/setup/';
  const SCHEMA = 'signage-view-v1';
  const CACHE_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
  const REFRESH_INTERVAL = 5 * 60 * 1000;
  // Apps Script cold reads of the larger derived sheets can take ~25 s.
  const TIMEOUT = 30000;
  const clock = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: '2-digit', hourCycle: 'h23'
  });
  const retryClock = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  });
  const PALURU_URL = 'https://alleshokai-gif.github.io/paruru-mini/';
  const UNREGISTERED = 'この端末はサイネージ表示用に登録されていません';
  const ERROR_MESSAGES = {
    device_key: UNREGISTERED,
    auth: UNREGISTERED,
    configuration: '端末の保存領域またはサイネージの設定を利用できません。',
    transport: 'サイネージのデータを取得する通信に失敗しました。',
    timeout: 'サイネージのデータ取得がタイムアウトしました。',
    source: 'データ元から情報を取得できませんでした。',
    application: 'サイネージのデータ要求を処理できませんでした。',
    invalid_data: '受け取ったデータを表示できませんでした。',
    fixture: '表示確認用のデータを読み込めませんでした。',
    forbidden: 'このページを見る権限がありません。管理者がPALURUの「家族の利用権限」で変更できます。',
    login: 'PALURUのログインを確認できませんでした。ホームに戻って、もう一度開いてください。',
    access_check: '閲覧権限の確認に失敗しました。ログインの問題ではありません。'
  };
  const DENIED = ['forbidden', 'login'];
  const HOST_RETRY_MS = 30000;

  // PALURU embeds the same pages from the same origin and offers its signed-in session.
  // Reading a cross-origin parent throws, so only a same-origin page can act as the host.
  function accountHost() {
    try {
      const host = window.parent && window.parent !== window && window.parent.PALURU_FINANCE_HOST;
      return host && typeof host.idToken === 'function' ? host : null;
    } catch (_) {
      return null;
    }
  }

  function failure(category) {
    return Object.assign(new Error('signage_view_failed'), {category});
  }

  function fixedTime(value) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value || '')) {
      const date = new Date(value + 'T00:00:00Z');
      if (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value) {
        return Date.parse(value + 'T00:00:00+09:00');
      }
    }
    if (/^\d{4}-\d{2}-\d{2}T.+(?:Z|[+-]\d{2}:\d{2})$/.test(value || '')) return Date.parse(value);
    return NaN;
  }

  function readResponse(record, view, validate, now) {
    if (!record || record.ok !== true || record.schema !== SCHEMA || record.view !== view ||
        typeof record.generatedAt !== 'string' || !Number.isFinite(Date.parse(record.generatedAt)) ||
        !Object.prototype.hasOwnProperty.call(record, 'data') || validate(record.data, {now}) !== true) {
      throw failure('invalid_data');
    }
    return {ok: true, schema: SCHEMA, view, generatedAt: record.generatedAt, data: record.data};
  }

  async function request(endpoint, view, access) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), TIMEOUT);
    try {
      const response = await window.fetch(endpoint, {
        method: 'POST',
        headers: {'Content-Type': 'text/plain;charset=utf-8'},
        body: JSON.stringify({action: access.idToken ? 'paluruFinanceView' : 'signageView', view, ...access}),
        credentials: 'omit',
        cache: 'no-store',
        signal: controller.signal
      });
      if (!response.ok) {
        throw failure(!access.idToken && (response.status === 401 || response.status === 403) ? 'auth' : 'transport');
      }
      const result = await response.json();
      if (result && result.ok === false) {
        const category = result.category;
        if (access.idToken && [...DENIED, 'access_check'].includes(category)) throw failure(category);
        throw failure(['auth', 'configuration', 'source'].includes(category) ? category : 'application');
      }
      return result;
    } catch (error) {
      if (controller.signal.aborted) throw failure('timeout');
      if (error && error.category) throw error;
      throw failure(error && error.name === 'SyntaxError' ? 'invalid_data' : 'transport');
    } finally {
      window.clearTimeout(timer);
    }
  }

  function loadCache(storage, key, maxAge, view, now, validate = () => true) {
    try {
      const saved = storage.getItem(key);
      if (saved === null) return null;
      const record = JSON.parse(saved);
      const age = now.getTime() - Date.parse(record && record.generatedAt);
      if (age >= 0 && age <= maxAge) return readResponse(record, view, validate, now);
    } catch (_) {
      // An invalid or unreadable cache has no usable display data.
    }
    try { storage.removeItem(key); } catch (_) {}
    return null;
  }

  function load({view, cacheKey, maxCacheAgeMs = CACHE_MAX_AGE, validate, render,
    target, refreshMs = REFRESH_INTERVAL, errorTitle = 'サイネージを表示できません'}) {
    if (typeof view !== 'string' || !/^[a-z][a-z0-9_]{1,40}$/.test(view) ||
        cacheKey === CREDENTIAL_KEY ||
        typeof validate !== 'function' || typeof render !== 'function') {
      throw new TypeError('invalid_signage_view_options');
    }
    const query = new URLSearchParams(window.location.search);
    const canary = (query.has('target') ? query.get('target') : target) === 'canary';
    const endpoint = canary ? API_URLS.canary : API_URLS.production;
    const fixture = query.get('fixture') === '1';
    const timestamp = fixture ? fixedTime(query.get('now')) : NaN;
    const key = (cacheKey || `signage.view.${view}.cache.v1`) + (canary ? ':canary' : '');
    const board = window.document.querySelector('.sv-board');
    const host = fixture ? null : accountHost();
    // PALURU data is never kept in browser storage.
    let hostShown = false;
    let hostCleared = false;
    let hostRetry;
    let hostAttempt;
    let errorScreen;
    let busy = false;
    let nextRefreshAt;

    function show(record, source, now) {
      if (board) board.hidden = false;
      const parts = {};
      for (const part of clock.formatToParts(new Date(record.generatedAt))) parts[part.type] = part.value;
      const time = `${Number(parts.hour)}:${parts.minute}`;
      const warning = source === 'cache';
      const statusText = warning
        ? `${parts.month}月${parts.day}日 ${time} 時点のデータ / 更新失敗`
        : `更新 ${time}`;
      render(record.data, {source, now, generatedAt: record.generatedAt, warning, statusText});
      if (errorScreen) errorScreen.hidden = true;
    }

    function showError(category) {
      if (board) board.hidden = true;
      if (!errorScreen) {
        errorScreen = h('div', {class: 'sv-error-screen', role: 'status'});
        window.document.body.appendChild(errorScreen);
      }
      const needsRegistration = category === 'device_key' || category === 'auth';
      const retryTime = nextRefreshAt === undefined ? null : new Date(nextRefreshAt);
      errorScreen.textContent = '';
      errorScreen.appendChild(h('div', {class: 'sv-error-card'},
        h('h1', {}, host ? '表示できません' : errorTitle),
        h('p', {}, host ? ERROR_MESSAGES[category].replace(/サイネージの/g, '') : ERROR_MESSAGES[category]),
        needsRegistration ? h('a', {href: SETUP_URL + (category === 'auth' ? '?replace=1' : ''), target: '_top'},
          '端末の登録画面を開く') :
          host && !DENIED.includes(category) ? retryButton() :
          retryTime && !DENIED.includes(category) && h('p', {}, '次回の再試行 ', h('time', {datetime: retryTime.toISOString()},
            retryClock.format(retryTime) + '（日本時間）')),
        needsRegistration && /^finance_/.test(view) ? h('p', {}, h('a', {target: '_top',
          href: PALURU_URL + '#finance/' + window.location.pathname.split('/').filter(part => part && part !== 'index.html').pop()},
        '家族の方はPALURUで開く')) : null,
        h('p', {class: 'sv-error-code'}, `理由コード ${category}`)));
      errorScreen.hidden = false;
    }

    function retryButton() {
      const button = h('button', {type: 'button'}, 'もう一度読み込む');
      button.onclick = refresh;
      return button;
    }

    async function refreshFromHost() {
      // One check at a time. Only going offline ends the one under way, and its answer is then ignored.
      if (hostAttempt) return;
      const attempt = hostAttempt = {};
      window.clearTimeout(hostRetry);
      try {
        const idToken = await hostToken();
        if (attempt !== hostAttempt) return;
        if (typeof idToken !== 'string' || !idToken) throw failure('login');
        const now = new Date();
        const result = await request(endpoint, view, {idToken});
        if (attempt !== hostAttempt) return;
        const record = readResponse(result, view, validate, now);
        if (hostCleared) {
          // The page was emptied; start it again rather than redraw parts of it.
          window.location.reload();
          return;
        }
        show(record, 'live', now);
        hostShown = true;
      } catch (error) {
        if (attempt !== hostAttempt) return;
        clearForHost(error && Object.prototype.hasOwnProperty.call(ERROR_MESSAGES, error.category)
          ? error.category : 'invalid_data');
      } finally {
        if (attempt === hostAttempt) hostAttempt = undefined;
      }
    }

    function hostToken() {
      return new Promise((resolve, reject) => {
        const timer = window.setTimeout(() => reject(failure('access_check')), TIMEOUT);
        Promise.resolve().then(() => host.idToken()).then(resolve, () => reject(failure('access_check')))
          .finally(() => window.clearTimeout(timer));
      });
    }

    // Inside PALURU, figures stay only while this person's permission can be confirmed.
    function clearForHost(category) {
      hostAttempt = undefined;
      hostCleared = hostCleared || hostShown;
      const content = board && board.querySelector('.sv-content');
      if (content) content.replaceChildren();
      showError(category);
      if (category === 'forbidden' && typeof host.denied === 'function') host.denied();
      window.clearTimeout(hostRetry);
      if (!DENIED.includes(category)) hostRetry = window.setTimeout(refresh, HOST_RETRY_MS);
    }

    async function refresh() {
      if (host) {
        await refreshFromHost();
        return;
      }
      if (busy) return;
      busy = true;
      let storage;
      try {
        if (fixture) {
          const url = new URL('./fixture.json', window.location.href);
          const response = await window.fetch(url.href, {cache: 'no-store', credentials: 'omit'})
            .catch(() => { throw failure('fixture'); });
          if (!response.ok) throw failure('fixture');
          const data = await response.json();
          const now = Number.isFinite(timestamp) ? new Date(timestamp) : new Date();
          const record = {ok: true, schema: SCHEMA, view, generatedAt: now.toISOString(), data};
          show(readResponse(record, view, validate, now), 'fixture', now);
          return;
        }

        let credential;
        try {
          storage = window.localStorage;
          credential = storage.getItem(CREDENTIAL_KEY);
        } catch (_) {
          throw failure('configuration');
        }
        if (!/^sg1_[A-Za-z0-9_-]{43,128}$/.test(credential || '')) throw failure('device_key');

        const result = await request(endpoint, view, {credential});
        const now = new Date();
        const record = readResponse(result, view, validate, now);
        loadCache(storage, key, maxCacheAgeMs, view, now);
        try {
          storage.setItem(key, JSON.stringify(record));
        } catch (_) {
          throw failure('configuration');
        }
        show(record, 'live', now);
      } catch (error) {
        const reason = error && error.category;
        const category = typeof reason === 'string' && Object.prototype.hasOwnProperty.call(ERROR_MESSAGES, reason)
          ? reason : 'invalid_data';
        const now = new Date();
        const canShowCache = !['auth', 'configuration', 'device_key'].includes(category);
        const cached = !fixture && storage
          ? loadCache(storage, key, maxCacheAgeMs, view, now, canShowCache ? validate : undefined) : null;
        if (canShowCache && cached) {
          try {
            show(cached, 'cache', now);
            return;
          } catch (_) {
            showError('invalid_data');
            return;
          }
        }
        showError(category);
      } finally {
        busy = false;
      }
    }

    if (!fixture) {
      // Browser timer delays are converted to signed 32-bit milliseconds.
      const interval = Math.max(1, refreshMs | 0);
      nextRefreshAt = new Date().getTime() + interval;
      if (host) {
        window.addEventListener('offline', () => clearForHost('transport'));
        window.addEventListener('online', refresh);
        window.document.addEventListener('visibilitychange', () => {
          if (window.document.visibilityState === 'visible') refresh();
        });
      }
      window.setInterval(() => {
        nextRefreshAt = new Date().getTime() + interval;
        return refresh();
      }, interval);
    }
    return refresh();
  }

  function h(tag, attrs, ...children) {
    const element = window.document.createElement(tag);
    for (const name of Object.keys(attrs || {})) {
      if (attrs[name] != null && !/^on/i.test(name) && name.toLowerCase() !== 'srcdoc') {
        element.setAttribute(name, attrs[name]);
      }
    }
    for (const child of children.flat(Infinity)) {
      if (typeof child === 'string' || typeof child === 'number') {
        const text = window.document.createTextNode('');
        text.textContent = String(child);
        element.appendChild(text);
      } else if (child && child.nodeType) {
        element.appendChild(child);
      }
    }
    return element;
  }

  function textRects(element) {
    const walker = window.document.createTreeWalker(element, 4); // SHOW_TEXT
    const range = window.document.createRange();
    const rects = [];
    while (walker.nextNode()) {
      range.selectNodeContents(walker.currentNode);
      rects.push(...Array.from(range.getClientRects()));
    }
    return rects;
  }

  window.SignageView = {load, h, textRects};
})(window);
