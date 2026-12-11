'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {test} = require('node:test');
const vm = require('node:vm');
const {buildView, cleanBoard, loadCache, resolveApi} = require('../school/lunch/school-board.js');
const fixture = require('../school/lunch/fixture.json');
const board = cleanBoard(fixture);
const source = fs.readFileSync(require.resolve('../school/lunch/school-board.js'), 'utf8');
const key = 'sg1_' + 'a'.repeat(43);
const clock = Date.parse('2026-12-10T15:01:00Z');
const cacheKey = 'signage.school-board.cache.v1';
class FixedDate extends Date {
  constructor(...args) { super(...(args.length ? args : [clock])); }
  static now() { return clock; }
}

test('renders today and the next school day for both school days and days off', () => {
  const schoolDay = buildView(board, '2026-12-11', 13);
  assert.equal(schoolDay.today.date, '12/11（金）');
  assert.match(schoolDay.today.lunch, /白身魚/);
  assert.equal(schoolDay.today.hours, '5時間');
  assert.equal(schoolDay.today.dismissal, '14:45');
  assert.equal(schoolDay.today.event, '図書の返却日\n持ち物：図書バッグ');
  assert.equal(schoolDay.next.date, '12/14（月）');
  assert.match(schoolDay.next.lunch, /冬野菜カレー/);
  assert.equal(schoolDay.next.event, '音楽発表会の練習');
  assert.equal(schoolDay.next.dismissal, '15:30');
  assert.equal(schoolDay.more, '');

  const closedDay = buildView(board, '2026-12-12', 12);
  assert.equal(closedDay.today.label, 'お休み');
  assert.deepEqual(closedDay.next, schoolDay.next);
  assert.deepEqual(buildView(board, '2026-12-11', 1).next, schoolDay.next);
  assert.equal(buildView(board, '2026-12-23', 13).next, null);
});

test('uses the label for no-lunch days in today, the next school day, and the table', () => {
  const previous = buildView(board, '2026-12-14', 13);
  const {today} = buildView(board, '2026-12-15', 13);
  assert.deepEqual(previous.rows[0], today);
  assert.deepEqual(previous.next, today);
  assert.equal(today.label, '登校日');
  assert.equal(today.lunch, '給食なし');
  assert.equal(today.lunchClass, 'no-lunch');
  assert.equal(today.event, '学年集会');

  const noLunchWithMenu = {...board.days[4], lunch: '架空の献立'};
  assert.deepEqual(buildView({...board, days: [noLunchWithMenu]}, '2026-12-15', 1).today, today);
});

test('marks an empty menu on a regular school day as unregistered', () => {
  const missingMenuDay = {...board.days[3], lunch: ''};
  const data = {...board, days: [missingMenuDay]};
  const previous = buildView(data, '2026-12-13', 1);
  const {today} = buildView(data, '2026-12-14', 1);
  assert.deepEqual(previous.rows[0], today);
  assert.deepEqual(previous.next, today);
  assert.equal(today.label, '登校日');
  assert.equal(today.lunch, '献立未登録');
  assert.equal(today.lunchClass, 'missing');
});

test('retains closed rows, colors weekend and holiday dates, and counts hidden rows', () => {
  const view = buildView(board, '2026-12-11', 6);
  assert.equal(view.rows[0].closed, true);
  assert.equal(view.rows[0].compact, true);
  assert.equal(view.rows[0].dateClass, 'saturday');
  assert.equal(view.rows[0].lunch, '—');
  assert.equal(view.rows[0].lunchClass, '');
  assert.equal(view.rows[1].dateClass, 'holiday');
  assert.equal(view.rows[5].closed, true);
  assert.equal(view.more, 'ほか 7日');

  assert.equal(buildView(board, '2026-12-12', 13).today.dateClass, 'saturday');
  assert.equal(buildView(board, '2026-12-13', 13).today.dateClass, 'holiday');
  const holiday = {...board.days[3], label: '祝・架空の日', isSchoolDay: false};
  assert.equal(buildView({...board, days: [holiday]}, '2026-12-13', 1).rows[0].dateClass, 'holiday');
  const weekendSchool = {...board.days[1], isSchoolDay: true};
  assert.equal(buildView({...board, days: [weekendSchool]}, '2026-12-11', 1).next.dateClass, 'saturday');
  const saturdayWithoutFlag = {...weekendSchool, isWeekend: false};
  assert.equal(buildView({...board, days: [saturdayWithoutFlag]}, '2026-12-11', 1).next.dateClass, '');
  assert.equal(buildView(board, '2026-12-11', 13).rows.find(row => row.label === '休校').compact, false);
});

test('preserves school hours after removing duplicated event text and shows a distinct season', () => {
  const day = {...board.days[0], season: '学期末'};
  for (const [periods, dismissal, schedule] of [
    ['5', '14:45', '5時間 14:45'], ['5', '', '5時間'], ['', '14:45', '14:45'], ['', '', '—']
  ]) {
    const {rows: [row]} = buildView({days: [{...day, periods, dismissal}]}, '2026-12-10', 1);
    assert.equal(row.schedule, schedule);
    assert.equal(row.season, '学期末');
    if (periods && dismissal) assert.equal(row.event, '図書の返却日\n持ち物：図書バッグ');
  }
  assert.equal(buildView({days: [{...day, season: '通常'}]}, day.date, 1).today.season, '');
  assert.equal(buildView(board, '2026-12-24', 1).today.season, '');
});

test('only keeps display data and discards the cache after seven days', () => {
  const key = 'signage.school-board.cache.v1';
  const storage = new Map();
  storage.set(key, JSON.stringify({...fixture, credential: 'fixture-unused'}));
  const store = {getItem: k => storage.get(k) ?? null, removeItem: k => storage.delete(k)};
  const week = 7 * 86400000;
  const generated = Date.parse(board.generatedAt);
  assert.deepEqual(loadCache(store, generated + week), board);
  assert.equal(loadCache(store, generated + week + 1), null);
  assert.equal(storage.has(key), false);
  storage.set(key, '{broken');
  assert.equal(loadCache(store, generated), null);
  assert.equal(storage.has(key), false);
});

test('sends only the scoped POST payload and clears the ten-second timeout', async () => {
  let timeoutCleared = false;
  const context = vm.createContext({
    module: {exports: {}}, Date: FixedDate, AbortController,
    setTimeout(_callback, delay) {
      assert.equal(delay, 10000);
      return 1;
    },
    clearTimeout(timer) {
      assert.equal(timer, 1);
      timeoutCleared = true;
    },
    async fetch(endpoint, options) {
      assert.equal(endpoint, resolveApi(null));
      assert.equal(options.method, 'POST');
      assert.match(options.headers['Content-Type'], /^text\/plain/);
      assert.equal(options.credentials, 'omit');
      assert.equal(options.cache, 'no-store');
      assert.ok(options.signal instanceof AbortSignal);
      assert.deepEqual(JSON.parse(options.body), {action: 'schoolBoard', credential: key});
      return {ok: true, json: async () => fixture};
    },
    storage: {getItem(storageKey) {
      assert.equal(storageKey, 'signage.scoped-key.v1');
      return key;
    }}
  });
  vm.runInContext(source, context);
  const result = await vm.runInContext('requestBoard(resolveApi(null), storage)', context);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), board);
  assert.equal(timeoutCleared, true);
});

async function openBoard({data = fixture, cached = board, credential = key, search = '', failure, unreadable = false} = {}) {
  const previous = cached && JSON.stringify({...cached, generatedAt: '2026-12-10T14:50:00Z'});
  const values = new Map([[cacheKey, previous], ['signage.scoped-key.v1', credential]]);
  const elements = new Map();
  const makeElement = () => ({
    append() {}, clientHeight: 0, classList: {toggle() {}},
    hasAttribute(name) { return name in this; }, removeAttribute(name) { delete this[name]; }
  });
  const requests = [];
  const context = vm.createContext({
    Date: FixedDate, URLSearchParams, AbortController, setTimeout, clearTimeout, setInterval() {},
    ResizeObserver: class { observe() {} },
    location: {search, hostname: 'localhost'},
    get localStorage() {
      if (unreadable) throw new Error('storage unavailable');
      return {getItem: name => values.get(name) ?? null, setItem: (name, value) => values.set(name, value)};
    },
    document: {
      createElement: makeElement,
      getElementById(id) {
        if (!elements.has(id)) elements.set(id, makeElement());
        return elements.get(id);
      }
    },
    async fetch(endpoint) {
      requests.push(endpoint);
      if (failure) throw failure;
      return {ok: true, json: async () => data};
    }
  });
  vm.runInContext(source, context);
  await new Promise(resolve => setImmediate(resolve));
  return {legacy: elements.get('legacy'), status: elements.get('status').textContent,
    requests, values, previous};
}

test('posts only to the selected allowlisted endpoint and ignores the api parameter', async () => {
  const external = 'https://script.google.com/macros/s/unknown/exec';
  const production = 'https://script.google.com/macros/s/AKfycbxImsH4sWBlEbYaiEl4X7mUmAsuzr3j8hRJeg7Hlq6fXSQRh79XCGB8PoX7arfbPrnbXQ/exec';
  const canary = 'https://script.google.com/macros/s/AKfycbxw8cwcexxphsNzWWEwGpaJfwFe7yAD_ACri5EDhGpDLrEYqmDjhgUYkU2Xki5toyUt_Q/exec';
  const query = `&api=${encodeURIComponent(external)}`;
  for (const [target, expected] of [['canary', canary], ['CANARY', production], ['__proto__', production], ['', production]]) {
    const result = await openBoard({search: `?target=${target}${query}`});
    assert.deepEqual(result.requests, [expected]);
    assert.equal(result.legacy.hidden, true);
  }
});

test('rejects a response without JST today, preserving the cache or showing Looker', async () => {
  for (const days of [[], fixture.days.slice(1)]) {
    const data = {...fixture, days};
    const withCache = await openBoard({data, search: '?now=2026-12-12'});
    assert.equal(withCache.legacy.hidden, true);
    assert.equal(withCache.status, '12月10日 23:50 時点のデータ / 本日分が未作成（元データ更新待ち）');
    assert.equal(withCache.values.get(cacheKey), withCache.previous);
    const withoutCache = await openBoard({data, cached: null});
    assert.equal(withoutCache.legacy.hidden, false);
    assert.match(withoutCache.legacy.src, /^https:\/\/datastudio\.google\.com\/embed\//);
    assert.equal(withoutCache.values.get(cacheKey), null);
  }
});

test('filters dates outside the JST window before saving and displaying', async () => {
  const outside = ['2026-12-10', '2026-12-25'].map(date => ({...fixture.days[0], date}));
  const data = {...fixture, days: [...outside, ...fixture.days]};
  const result = await openBoard({data});
  assert.equal(result.legacy.hidden, true);
  assert.deepEqual(JSON.parse(result.values.get(cacheKey)).days, board.days);
  const {rows, next} = buildView({days: outside}, '2026-12-11', 20);
  assert.deepEqual(rows, []);
  assert.equal(next, null);
});

test('uses Looker for auth and configuration failures even with a valid cache', async () => {
  for (const options of [{credential: null}, {unreadable: true},
    {data: {ok: false, category: 'auth'}}, {data: {ok: false, category: 'configuration'}}]) {
    const result = await openBoard(options);
    assert.equal(result.legacy.hidden, false);
    assert.equal(result.values.get(cacheKey), result.previous);
  }
});

test('shows valid cached data for other failures and Looker when no cache is usable', async () => {
  for (const options of [{data: {ok: false, category: 'source'}},
    {failure: new TypeError('offline')}, {failure: new DOMException('timed out', 'AbortError')}]) {
    const result = await openBoard(options);
    assert.equal(result.legacy.hidden, true);
    assert.match(result.status, /時点のデータ \/ 更新失敗$/);
    for (const cached of [null, {...board, days: [{...board.days[0], date: '2026-12-10'}]}]) {
      assert.equal((await openBoard({...options, cached})).legacy.hidden, false);
    }
  }
});
