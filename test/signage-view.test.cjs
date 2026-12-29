'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {test} = require('node:test');
const vm = require('node:vm');

const client = fs.readFileSync(require.resolve('../assets/signage-view/client.js'), 'utf8');
const chart = fs.readFileSync(require.resolve('../assets/signage-view/chart.js'), 'utf8');
const lunch = require('../school/lunch/school-board.js');
const now = Date.parse('2026-12-10T15:01:00Z');
const week = 7 * 86400000;
const credentialKey = 'signage.scoped-key.v1';
const credential = 'sg1_' + 'a'.repeat(43);
const cacheKey = 'synthetic.view.cache';
const legacyUrl = 'https://example.invalid/legacy';
const payload = {
  ok: true, schema: 'signage-view-v1', view: 'synthetic',
  generatedAt: new Date(now - 60000).toISOString(), data: {value: 12}
};

class Element {
  constructor(tag, nodeType = 1) {
    this.tag = tag;
    this.nodeType = nodeType;
    this.attributes = {};
    this.children = [];
  }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  hasAttribute(name) { return Object.hasOwn(this.attributes, name); }
  removeAttribute(name) { delete this.attributes[name]; }
  appendChild(node) { this.children.push(node); }
  replaceChildren(...nodes) { this.children = nodes; }
  set textContent(value) { this.text = value; this.children = []; }
  get textContent() { return this.text === undefined || this.children.length ? this.children.map(node => node.textContent).join('') : this.text; }
}

function environment({search = '', cached, token = credential, result = payload, httpStatus = 200,
  failure, storageError, respond} = {}) {
  const requests = [];
  const renders = [];
  const timers = [];
  const cleared = [];
  const intervals = [];
  const cacheEvents = [];
  let currentTime = now;
  const stored = new Map([[credentialKey, token]]);
  if (cached) stored.set(cacheKey, JSON.stringify(cached));
  const board = new Element('section');
  const body = new Element('body');
  const document = {
    body, querySelector: selector => selector === '.sv-board' ? board : null,
    createElement: tag => new Element(tag), createElementNS: (_, tag) => new Element(tag),
    createTextNode: () => new Element('#text', 3)
  };
  const window = {
    document,
    location: {search, href: 'https://example.invalid/display/synthetic/' + search},
    get localStorage() {
      if (storageError === 'get') throw new Error('storage unavailable');
      return {
        getItem(key) {
          if (key !== credentialKey && storageError === 'read-cache') throw new Error('cache unavailable');
          return stored.get(key) ?? null;
        },
        setItem(key, value) {
          if (storageError === 'write') throw new Error('storage unavailable');
          cacheEvents.push(['set', key]);
          stored.set(key, value);
        },
        removeItem(key) {
          cacheEvents.push(['remove', key]);
          stored.delete(key);
        }
      };
    },
    setTimeout(callback, delay) { timers.push({callback, delay}); return timers.length; },
    clearTimeout(id) { cleared.push(id); },
    setInterval(callback, delay) { intervals.push({callback, delay}); },
    async fetch(url, options) {
      requests.push({url, options});
      if (respond) return respond(url, options);
      if (failure) throw failure;
      return {ok: httpStatus === 200, status: httpStatus, json: async () => result};
    }
  };
  const context = vm.createContext({
    window, AbortController, URL, URLSearchParams,
    Date: class extends Date {
      constructor(...args) { super(...(args.length ? args : [currentTime])); }
    }
  });
  vm.runInContext(client, context);
  vm.runInContext(chart, context);
  const open = options => window.SignageView.load({
    view: 'synthetic', legacyUrl, cacheKey,
    validate: data => Number.isFinite(data && data.value),
    render: (data, meta) => renders.push({data, meta}), ...options
  });
  return {window, open, board, body, renders, requests, timers, cleared, intervals, stored, cacheEvents,
    advanceTime(ms) { currentTime += ms; }};
}

function assertError(env, code, message) {
  assert.equal(env.board.hidden, true);
  assert.equal(env.body.children.length, 1);
  const [screen] = env.body.children;
  assert.equal(screen.hidden, false);
  assert.equal(screen.attributes.class, 'sv-error-screen');
  const descendants = node => [node, ...node.children.flatMap(descendants)];
  const nodes = descendants(screen);
  assert.ok(!nodes.some(node => node.tag === 'iframe' || node.attributes.src));
  assert.ok(!screen.textContent.includes(credential));
  assert.ok(!screen.textContent.includes(legacyUrl));
  if (message) assert.ok(screen.textContent.includes(message));
  assert.equal(nodes.find(node => node.attributes.class === 'sv-error-code').textContent, `理由コード ${code}`);
  return {screen, link: nodes.find(node => node.tag === 'a'), time: nodes.find(node => node.tag === 'time')};
}

test('posts only to the lunch endpoints and keeps canary cache separate', async () => {
  for (const [search, target, expected] of [
    ['?api=https://example.invalid/collect', undefined, 'production'],
    ['?target=canary&api=https://example.invalid/collect', undefined, 'canary'],
    ['?target=CANARY', undefined, 'production'],
    ['', 'canary', 'canary'], ['', 'https://example.invalid/collect', 'production']
  ]) {
    const env = environment({search, result: {...payload, credential: 'discarded'}});
    await env.open({target});
    const [{url, options}] = env.requests;
    assert.equal(url, lunch.resolveApi(expected));
    assert.equal(options.method, 'POST');
    assert.match(options.headers['Content-Type'], /^text\/plain/);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.cache, 'no-store');
    assert.ok(options.signal instanceof AbortSignal);
    assert.deepEqual(JSON.parse(options.body), {action: 'signageView', view: 'synthetic', credential});
    assert.equal(env.timers[0].delay, 30000);
    assert.deepEqual(env.cleared, [1]);
    assert.equal(env.intervals[0].delay, 300000);
    assert.equal(env.renders[0].meta.source, 'live');
    assert.equal(env.renders[0].meta.statusText, '更新 0:00');
    assert.deepEqual(JSON.parse(env.stored.get(cacheKey + (expected === 'canary' ? ':canary' : ''))), payload);
  }
  const canary = environment({search: '?target=canary', cached: payload, failure: new Error('offline')});
  await canary.open();
  assertError(canary, 'transport');
});

test('requires registration for a missing, malformed or rejected key and never reveals the cache', async () => {
  for (const [options, code] of [
    [{token: null}, 'device_key'], [{token: 'sg1_invalid'}, 'device_key'],
    [{result: {ok:false, category:'auth'}}, 'auth'], [{httpStatus: 401}, 'auth'], [{httpStatus: 403}, 'auth']
  ]) {
    const env = environment({cached: payload, ...options});
    await env.open({legacyUrl: undefined});
    assert.deepEqual(env.renders, []);
    const {link, time, screen} = assertError(env, code, 'この端末はサイネージ表示用に登録されていません');
    assert.equal(link.attributes.href, 'https://alleshokai-gif.github.io/signage-assets/wi59-canary/setup/' +
      (code === 'auth' ? '?replace=1' : ''));
    assert.equal(link.attributes.target, '_top');
    assert.equal(time, undefined);
    if (code === 'device_key') assert.deepEqual(env.requests, []);
    assert.ok(!screen.textContent.includes('sg1_invalid'));
    assert.deepEqual(JSON.parse(env.stored.get(cacheKey)), payload);
  }
});

test('reports configuration failures without treating the device as unregistered or showing cached data', async () => {
  for (const options of [{storageError: 'get'}, {storageError: 'write'}, {result: {ok:false, category:'configuration'}}]) {
    const env = environment({cached: payload, ...options});
    await env.open();
    const {link, time} = assertError(env, 'configuration', '端末の保存領域またはサイネージの設定を利用できません。');
    assert.equal(link, undefined);
    assert.ok(time);
    assert.deepEqual(env.renders, []);
    assert.deepEqual(JSON.parse(env.stored.get(cacheKey)), payload);
    if (options.storageError === 'get') assert.deepEqual(env.requests, []);
  }
});

test('other failures show eligible cache with its timestamp and enforce expiry and validation', async () => {
  for (const options of [{failure: new Error('offline')}, {httpStatus: 503}, {result: {ok:false, category:'source'}},
    {result: {...payload, view:'other'}}, {result:{...payload, data:{value:'invalid'}}}]) {
    const env = environment({cached: payload, ...options});
    await env.open();
    assert.equal(env.renders[0].meta.source, 'cache');
    assert.equal(env.renders[0].meta.warning, true);
    assert.equal(env.renders[0].meta.statusText, '12月11日 0:00 時点のデータ / 更新失敗');
    assert.equal(env.board.hidden, false);
    assert.deepEqual(env.body.children, []);
    assert.deepEqual(JSON.parse(env.stored.get(cacheKey)), payload);
  }
  for (const [age, usable] of [[week, true], [week + 1, false], [-1, false]]) {
    const cached = {...payload, generatedAt: new Date(now - age).toISOString()};
    const env = environment({cached, failure: new Error('offline')});
    await env.open();
    assert.equal(env.renders.length, Number(usable));
    assert.equal(env.body.children.length, Number(!usable));
  }
  for (const options of [{}, {cached: {...payload, data:{value:null}}}, {cached: payload, storageError: 'read-cache'}]) {
    const env = environment({failure: new Error('offline'), ...options});
    await env.open();
    assertError(env, 'transport');
  }
  const short = environment({cached: payload, failure: new Error('offline')});
  await short.open({maxCacheAgeMs: 59999});
  assertError(short, 'transport');
});

test('supports a view-specific error title when no cache can be displayed', async () => {
  const env = environment({failure: new Error('offline')});
  await env.open({errorTitle: '家族予定を取得できません'});
  const {screen} = assertError(env, 'transport', '通信に失敗しました');
  assert.equal(screen.children[0].children[0].textContent, '家族予定を取得できません');
  assert.equal(env.renders.length, 0);
});

test('uncached failures show a fixed reason and the exact scheduled JST retry', async () => {
  for (const [options, reason, message] of [
    [{failure: new Error(credential)}, 'transport', '通信に失敗しました'],
    [{httpStatus: 503}, 'transport', '通信に失敗しました'],
    [{result: {ok:false, category:'source', error: credential}}, 'source', 'データ元から情報を取得できませんでした'],
    [{result: {ok:false, category:credential}}, 'application', 'データ要求を処理できませんでした'],
    [{result: {...payload, view:'other'}}, 'invalid_data', '受け取ったデータを表示できませんでした'],
    [{respond: () => ({ok:true, json: async () => { throw new SyntaxError(credential); }})},
      'invalid_data', '受け取ったデータを表示できませんでした']
  ]) {
    const env = environment(options);
    await env.open();
    const {link, time} = assertError(env, reason, message);
    assert.equal(link, undefined);
    assert.equal(time.attributes.datetime, '2026-12-10T15:06:00.000Z');
    assert.match(time.textContent, /^12\/11 0:06:00（日本時間）$/);
  }
});

test('live refresh ignores query time and removes expired data before saving the response', async () => {
  const cached = {...payload, generatedAt: new Date(now - week - 1).toISOString()};
  const env = environment({search: '?now=2026-12-08', cached});
  await env.open({validate: (_, meta) => meta.now.getTime() === now});
  assert.equal(env.renders[0].meta.source, 'live');
  assert.equal(env.renders[0].meta.now.getTime(), now);
  assert.deepEqual(env.cacheEvents, [['remove', cacheKey], ['set', cacheKey]]);
  assert.deepEqual(JSON.parse(env.stored.get(cacheKey)), payload);
});

test('a failed live refresh uses real time and purges expired data even when cache display is forbidden', async () => {
  const expired = {...payload, generatedAt: new Date(now - week - 1).toISOString()};
  for (const [options, code] of [[{failure: new Error('offline')}, 'transport'], [{httpStatus: 403}, 'auth'],
    [{token: null}, 'device_key'], [{result: {ok:false, category:'configuration'}}, 'configuration'],
    [{storageError: 'write'}, 'configuration']]) {
    const env = environment({search: '?now=2026-12-08', cached: expired, ...options});
    await env.open();
    assert.deepEqual(env.renders, []);
    assertError(env, code);
    assert.deepEqual(env.cacheEvents, [['remove', cacheKey]]);
    assert.equal(env.stored.has(cacheKey), false);
  }
  const usable = environment({search: '?now=2027-01-01', cached: payload, httpStatus: 503});
  await usable.open({validate: (_, meta) => meta.now.getTime() === now});
  assert.equal(usable.renders[0].meta.source, 'cache');
  assert.equal(usable.renders[0].meta.now.getTime(), now);
  assert.deepEqual(usable.cacheEvents, []);
});

test('aborts at thirty seconds, reports the next available retry, then recovers', async () => {
  let requests = 0;
  const env = environment({respond: (_, {signal}) => {
    if (++requests > 1) return {ok:true, json: async () => payload};
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('timeout'))));
  }});
  const first = env.open({refreshMs: 25000});
  assert.equal(env.timers[0].delay, 30000);
  assert.equal(env.intervals[0].delay, 25000);
  env.advanceTime(25000);
  await env.intervals[0].callback();
  assert.equal(requests, 1);
  env.advanceTime(5000);
  env.timers[0].callback();
  await first;
  const {screen, time} = assertError(env, 'timeout', 'データ取得がタイムアウトしました');
  assert.equal(time.attributes.datetime, '2026-12-10T15:01:50.000Z');
  env.advanceTime(20000);
  await env.intervals[0].callback();
  assert.equal(screen.hidden, true);
  assert.equal(env.board.hidden, false);
  assert.equal(env.renders[0].meta.source, 'live');
});

test('fixture uses a sibling JSON document and fixed JST time without storage or polling', async () => {
  const env = environment({
    search: '?fixture=1&now=2026-12-12&target=canary', result: {value: 5}, storageError: 'get'
  });
  await env.open({validate: (data, meta) => data.value === 5 && meta.now.toISOString() === '2026-12-11T15:00:00.000Z'});
  assert.deepEqual(env.requests.map(request => request.url), ['https://example.invalid/display/synthetic/fixture.json']);
  assert.equal(env.requests[0].options.credentials, 'omit');
  assert.equal(env.renders[0].meta.source, 'fixture');
  assert.equal(env.renders[0].meta.generatedAt, '2026-12-11T15:00:00.000Z');
  assert.deepEqual(env.intervals, []);
  assert.equal(env.stored.has(cacheKey), false);
  const invalid = environment({search: '?fixture=1', result: {value: 'invalid'}, cached: payload});
  await invalid.open();
  assert.deepEqual(invalid.renders, []);
  assert.equal(assertError(invalid, 'invalid_data').time, undefined);
  for (const options of [{httpStatus: 404}, {failure: new Error('offline')}]) {
    const missing = environment({search: '?fixture=1', ...options});
    await missing.open();
    assert.equal(assertError(missing, 'fixture').time, undefined);
  }
  assert.deepEqual(invalid.cacheEvents, []);
});

test('h inserts values as text nodes and omits inline handlers', () => {
  const {window} = environment();
  const element = window.SignageView.h('p', {class:'sv-kpi-value', onclick:'unused'}, '<img src=x>', 0);
  assert.deepEqual(element.attributes, {class:'sv-kpi-value'});
  assert.deepEqual(element.children.map(node => [node.tag, node.textContent]), [['#text', '<img src=x>'], ['#text', '0']]);
});

test('line coordinates break at missing values and keep separate series and latest labels', () => {
  const {window} = environment();
  const target = new Element('div');
  const svg = window.SignageChart.line(target, {
    labels: ['A', 'B', 'C', 'D', 'E'],
    series: [{name:'室内', values:[1, 2, null, 3, 4]}, {name:'室外', values:[0, 1, 2, 3, null]}], unit: '℃'
  });
  assert.equal(target.children[0], svg);
  assert.equal(svg.attributes.viewBox, '0 0 800 360');
  const paths = svg.children.filter(node => node.tag === 'g').map(group => group.children.find(node => node.tag === 'path'));
  assert.match(paths[0].attributes.d, /^M[\d.,]+ L[\d.,]+ M[\d.,]+ L[\d.,]+$/);
  assert.match(paths[1].attributes.d, /^M[^M]+$/);
  assert.notEqual(paths[0].attributes['stroke-dasharray'], paths[1].attributes['stroke-dasharray']);
  assert.ok(svg.children.some(node => node.textContent === '室内  4 ℃'));
  assert.ok(svg.children.some(node => node.textContent === '室外  3 ℃'));
});

test('end labels point to the last finite point and separate coinciding series', () => {
  const {window} = environment();
  const svg = window.SignageChart.line(new Element('div'), {
    labels: ['A', 'B', 'C', 'D'], endLabels: true,
    series: [{name:'室内', values:[1, null, 4, 4]}, {name:'室外', values:[2, 3, 4, null]},
      {name:'欠測', values:[null, null, null, null]}]
  });
  const captions = svg.children.filter(node => node.tag === 'text' && ['室内', '室外'].includes(node.textContent));
  const leaders = svg.children.filter(node => node.tag === 'line' && node.attributes['stroke-dasharray'] === '2 2');
  const paths = svg.children.filter(node => node.tag === 'g').slice(0, 2)
    .map(group => group.children.find(node => node.tag === 'path'));
  assert.deepEqual(captions.map(caption => caption.textContent), ['室内', '室外']);
  assert.ok(Number(captions[1].attributes.y) - Number(captions[0].attributes.y) >= 24);
  assert.equal(leaders.length, 2);
  leaders.forEach(({attributes}, index) => {
    assert.equal(`${attributes.x1},${attributes.y1}`, paths[index].attributes.d.split(' ').at(-1).slice(1));
    assert.equal(attributes.stroke, captions[index].attributes.fill);
    assert.ok(Number(captions[index].attributes.x) > Number(attributes.x2));
  });
  assert.ok(!svg.children.some(node => node.tag === 'text' && node.textContent === '欠測'));
});

test('allLabels renders every column caption and wraps long text into two lines', () => {
  const {window} = environment();
  const labels = ['期首', '生活', '投資', '財務', '未分類', '合成データの区分名', '調整', '振替', '期末'];
  const series = [{name:'合成', values: labels.map((_, index) => index + 1)}];
  const axis = options => window.SignageChart.columns(new Element('div'), {labels, series, ...options}).children
    .filter(node => node.tag === 'text' && node.attributes['text-anchor'] === 'middle');
  assert.ok(axis().length < labels.length);
  const captions = axis({allLabels: true});
  assert.deepEqual(captions.map(node => node.textContent ?? node.children.map(row => row.textContent).join('')), labels);
  const wrapped = captions[5];
  assert.deepEqual(wrapped.children.map(node => node.tag), ['tspan', 'tspan']);
  assert.equal(wrapped.children[1].attributes.dy, '14');
  assert.ok(wrapped.children.every(node => node.attributes.x === wrapped.attributes.x));
});

test('stacked columns accumulate positive and negative totals on the same scale', () => {
  const {window} = environment();
  const svg = window.SignageChart.columns(new Element('div'), {
    labels: ['A'], stacked: true, unit: 'kWh',
    series: [{name:'一', values:[2]}, {name:'二', values:[3]}, {name:'三', values:[-2]}, {name:'四', values:[-1]}]
  });
  const barNodes = svg.children.filter(node => node.tag === 'rect' && node.attributes.class !== 'sv-chart-key');
  const keys = svg.children.filter(node => node.attributes.class === 'sv-chart-key');
  assert.deepEqual(barNodes.map(node => node.attributes.fill), keys.map(node => node.attributes.fill));
  assert.equal(new Set(keys.map(node => node.attributes.fill)).size, 4);
  const [one, two, three, four] = barNodes.map(node => ({
    x: Number(node.attributes.x), y: Number(node.attributes.y), height: Number(node.attributes.height)
  }));
  const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} vs ${b}`);
  assert.equal(one.x, two.x);
  close(one.y, two.y + two.height);
  close(one.y + one.height, three.y);
  close(three.y + three.height, four.y);
  const perUnit = one.height / 2;
  close((one.height + two.height) / perUnit, 5);
  close((three.height + four.height) / perUnit, 3);
});

test('ranking sorts finite readings, includes zero in its scale, and labels signed values', () => {
  const {window} = environment();
  const svg = window.SignageChart.ranking(new Element('div'), {
    items: [{label:'低', value:-2}, {label:'欠測', value:null}, {label:'高', value:4}], unit: 'W'
  });
  const rows = svg.children.filter(node => node.tag === 'g');
  assert.deepEqual(rows.map(node => node.children[0].textContent), ['高 / 4 W', '低 / -2 W']);
  const [positive, negative] = rows.map(node => node.children[2].attributes);
  assert.equal(Number(negative.x) + Number(negative.width), Number(positive.x));
});

// ---- Opened inside PALURU (kaz-context#768) ----
function insidePaluru(options, idToken = async () => 'a.b.c') {
  const env = environment(options);
  env.denied = 0;
  env.content = new Element('div');
  env.board.querySelector = selector => selector === '.sv-content' ? env.content : null;
  env.events = {};
  env.window.addEventListener = env.window.document.addEventListener = (name, run) => { env.events[name] = run; };
  env.window.parent = {PALURU_FINANCE_HOST: {idToken, denied: () => { env.denied++; }}};
  return env;
}

test('inside PALURU the member session is used and nothing touches browser storage', async () => {
  const env = insidePaluru({cached: payload});
  await env.open();
  assert.deepEqual(JSON.parse(env.requests[0].options.body), {action: 'paluruFinanceView', view: 'synthetic', idToken: 'a.b.c'});
  assert.equal(env.requests[0].options.body.includes(credential), false);
  assert.equal(env.renders[0].meta.source, 'live');
  assert.deepEqual(env.cacheEvents, []);
});

test('figures disappear whenever permission cannot be confirmed, and come back after recovery', async () => {
  for (const [broken, code, denied, retries] of [
    ['offline', 'transport', 0, true],
    [{ok: false, error: 'access_check', category: 'access_check'}, 'access_check', 0, true],
    [{ok: false, error: 'login', category: 'login'}, 'login', 0, false],
    [{ok: false, error: 'forbidden', category: 'forbidden'}, 'forbidden', 1, false]
  ]) {
    let reply = payload;
    let reloads = 0;
    const env = insidePaluru({respond: async () => {
      if (reply === 'offline') throw new TypeError('offline');
      return {ok: true, status: 200, json: async () => reply};
    }});
    env.window.location.reload = () => { reloads++; };
    await env.open();
    env.content.appendChild(new Element('table'));
    reply = broken;
    await env.intervals[0].callback();
    assert.equal(env.content.children.length, 0, code);
    assertError(env, code);
    assert.equal(env.denied, denied);
    const retry = env.timers.filter(timer => timer.callback && timer.delay === 30000).at(-1);
    reply = payload;
    if (retries) await retry.callback();
    else await env.intervals[0].callback();
    assert.equal(reloads, 1, code);
    assert.equal(env.renders.length, 1);
  }
});

test('going offline clears at once; coming back online or to the front checks again', async () => {
  const env = insidePaluru({});
  await env.open();
  env.content.appendChild(new Element('table'));
  env.events.offline();
  assert.equal(env.content.children.length, 0);
  assertError(env, 'transport');
  let reloads = 0;
  env.window.location.reload = () => { reloads++; };
  await env.events.online();
  assert.equal(reloads, 1);
  const before = env.requests.length;
  env.window.document.visibilityState = 'visible';
  env.events.visibilitychange();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(env.requests.length, before + 1);
});

test('an answer from before the connection was lost never brings figures back', async () => {
  let release;
  const env = insidePaluru({respond: () => new Promise(resolve => {
    release = () => resolve({ok: true, status: 200, json: async () => payload});
  })});
  let reloads = 0;
  env.window.location.reload = () => { reloads++; };
  const opening = env.open();
  await new Promise(resolve => setImmediate(resolve));
  env.events.offline();
  release();
  await opening;
  assert.equal(env.renders.length, 0);
  assertError(env, 'transport');
  const recovering = env.events.online();
  await new Promise(resolve => setImmediate(resolve));
  release();
  await recovering;
  assert.deepEqual([env.renders.length, reloads], [1, 0]);
});

test('a refusal is honoured even when the page returns to the front during the check', async () => {
  let answer;
  const env = insidePaluru({respond: () => env.requests.length === 1
    ? {ok: true, status: 200, json: async () => payload} : new Promise(resolve => { answer = resolve; })});
  await env.open();
  env.content.appendChild(new Element('table'));
  const check = env.intervals[0].callback();
  await new Promise(resolve => setImmediate(resolve));
  env.window.document.visibilityState = 'visible';
  env.events.visibilitychange();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(env.requests.length, 2);
  answer({ok: true, status: 200, json: async () => ({ok: false, error: 'forbidden', category: 'forbidden'})});
  await check;
  assert.equal(env.content.children.length, 0);
  assertError(env, 'forbidden');
});

test('a stuck session lookup ends in a cleared page that can still recover', async () => {
  let stuck = false;
  const env = insidePaluru({}, () => stuck ? new Promise(() => {}) : Promise.resolve('a.b.c'));
  let reloads = 0;
  env.window.location.reload = () => { reloads++; };
  await env.open();
  env.content.appendChild(new Element('table'));
  stuck = true;
  const waiting = env.intervals[0].callback();
  env.timers.at(-1).callback();
  await waiting;
  assert.equal(env.content.children.length, 0);
  assertError(env, 'access_check');
  stuck = false;
  await env.events.online();
  assert.equal(reloads, 1);
});

test('a page that cannot draw its data does not reload itself', async () => {
  const env = insidePaluru({});
  let reloads = 0;
  env.window.location.reload = () => { reloads++; };
  await env.open({render: () => { throw new Error('draw'); }});
  assertError(env, 'invalid_data');
  await env.events.online();
  assert.equal(reloads, 0);
});

test('a registered signage device keeps its cached figures through an outage', async () => {
  let down = false;
  const env = environment({respond: async () => {
    if (down) throw new TypeError('offline');
    return {ok: true, status: 200, json: async () => payload};
  }});
  await env.open();
  down = true;
  await env.intervals[0].callback();
  assert.equal(env.renders.at(-1).meta.source, 'cache');
});

test('inside PALURU an HTTP refusal is a connection problem, not device registration', async () => {
  const env = insidePaluru({httpStatus: 403});
  await env.open();
  assert.equal(assertError(env, 'transport').link, undefined);
});

test('inside PALURU sign-in and check failures are told apart and never ask for device registration', async () => {
  for (const [idToken, code] of [[async () => null, 'login'], [async () => { throw new Error('offline'); }, 'access_check']]) {
    const env = insidePaluru({}, idToken);
    await env.open();
    assert.equal(env.requests.length, 0);
    assert.equal(assertError(env, code).link, undefined);
  }
});

test('an unreadable parent page falls back to the device key', async () => {
  const env = environment();
  env.window.parent = {get PALURU_FINANCE_HOST() { throw new Error('cross origin'); }};
  await env.open();
  assert.equal(JSON.parse(env.requests[0].options.body).action, 'signageView');
});
