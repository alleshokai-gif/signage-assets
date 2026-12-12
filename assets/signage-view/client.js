(function (window) {
  'use strict';

  const API_URLS = {
    production: 'https://script.google.com/macros/s/AKfycbxImsH4sWBlEbYaiEl4X7mUmAsuzr3j8hRJeg7Hlq6fXSQRh79XCGB8PoX7arfbPrnbXQ/exec',
    canary: 'https://script.google.com/macros/s/AKfycbxw8cwcexxphsNzWWEwGpaJfwFe7yAD_ACri5EDhGpDLrEYqmDjhgUYkU2Xki5toyUt_Q/exec'
  };
  const CREDENTIAL_KEY = 'signage.scoped-key.v1';
  const SCHEMA = 'signage-view-v1';
  const CACHE_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
  const REFRESH_INTERVAL = 5 * 60 * 1000;
  // Apps Script cold reads of the larger derived sheets can take ~25 s.
  const TIMEOUT = 30000;
  const clock = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: '2-digit', hourCycle: 'h23'
  });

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

  async function request(endpoint, view, credential) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), TIMEOUT);
    try {
      const response = await window.fetch(endpoint, {
        method: 'POST',
        headers: {'Content-Type': 'text/plain;charset=utf-8'},
        body: JSON.stringify({action: 'signageView', view, credential}),
        credentials: 'omit',
        cache: 'no-store',
        signal: controller.signal
      });
      if (!response.ok) {
        throw failure(response.status === 401 || response.status === 403 ? 'auth' : 'transport');
      }
      const result = await response.json();
      if (result && result.ok === false) throw failure(result.category);
      return result;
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

  function load({view, legacyUrl, cacheKey, maxCacheAgeMs = CACHE_MAX_AGE, validate, render,
    target, refreshMs = REFRESH_INTERVAL}) {
    if (typeof view !== 'string' || !/^[a-z][a-z0-9_]{1,40}$/.test(view) ||
        !legacyUrl || cacheKey === CREDENTIAL_KEY ||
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
    let frame;
    let busy = false;

    function show(record, source, now) {
      if (frame) {
        frame.hidden = true;
        frame.removeAttribute('src');
      }
      if (board) board.hidden = false;
      const parts = {};
      for (const part of clock.formatToParts(new Date(record.generatedAt))) parts[part.type] = part.value;
      const time = `${Number(parts.hour)}:${parts.minute}`;
      const warning = source === 'cache';
      const statusText = warning
        ? `${parts.month}月${parts.day}日 ${time} 時点のデータ / 更新失敗`
        : `更新 ${time}`;
      render(record.data, {source, now, generatedAt: record.generatedAt, warning, statusText});
    }

    function showLegacy() {
      if (board) board.hidden = true;
      if (!frame) {
        frame = h('iframe', {class: 'sv-legacy', title: '従来の表示'});
        window.document.body.appendChild(frame);
      }
      if (!frame.hasAttribute('src')) frame.setAttribute('src', legacyUrl);
      frame.hidden = false;
    }

    async function refresh() {
      if (busy) return;
      busy = true;
      let storage;
      try {
        if (fixture) {
          const url = new URL('./fixture.json', window.location.href);
          const response = await window.fetch(url.href, {cache: 'no-store', credentials: 'omit'});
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
        if (!/^sg1_[A-Za-z0-9_-]{43,128}$/.test(credential || '')) throw failure('configuration');

        const result = await request(endpoint, view, credential);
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
        const category = error && error.category;
        const now = new Date();
        const canShowCache = category !== 'auth' && category !== 'configuration';
        const cached = !fixture && storage
          ? loadCache(storage, key, maxCacheAgeMs, view, now, canShowCache ? validate : undefined) : null;
        if (canShowCache && cached) show(cached, 'cache', now);
        else showLegacy();
      } finally {
        busy = false;
      }
    }

    if (!fixture) window.setInterval(refresh, refreshMs);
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

  window.SignageView = {load, h};
})(window);
