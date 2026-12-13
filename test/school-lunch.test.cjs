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

async function openBoard({data = fixture, cached = board, credential = key, search = '', failure,
  unreadable = false, tableHeight = 800} = {}) {
  const previous = cached && JSON.stringify({...cached, generatedAt: '2026-12-10T14:50:00Z'});
  const values = new Map([[cacheKey, previous], ['signage.scoped-key.v1', credential]]);
  const elements = new Map();
  const timers = new Map();
  const intervals = new Map();
  const listeners = new Map();
  let timerId = 0;
  let now = clock;
  const makeElement = () => ({
    children: [], textContent: '', handlers: new Map(), append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; },
    addEventListener(name, callback) { this.handlers.set(name, callback); },
    setAttribute() {}, classList: {toggle() {}, add() {}, remove() {}},
    getBoundingClientRect() { return {width: 800, height: this.height ?? 38}; }
  });
  const requests = [];
  const context = vm.createContext({
    Date: class extends Date {
      constructor(...args) { super(...(args.length ? args : [now])); }
      static now() { return now; }
    }, URLSearchParams, AbortController,
    setTimeout(callback, delay) {
      timers.set(++timerId, {callback, delay});
      return timerId;
    },
    clearTimeout(id) { timers.delete(id); },
    setInterval(callback, delay) { intervals.set(delay, callback); },
    ResizeObserver: class { observe() {} },
    location: {search, hostname: 'localhost'},
    get localStorage() {
      if (unreadable) throw new Error('storage unavailable');
      return {getItem: name => values.get(name) ?? null, setItem: (name, value) => values.set(name, value)};
    },
    document: {
      visibilityState: 'visible',
      createElement: makeElement,
      addEventListener: (name, callback) => listeners.set(name, callback),
      getElementById(id) {
        if (!elements.has(id)) elements.set(id, makeElement());
        if (id === 'table-body') elements.get(id).height = tableHeight;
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
  return {errorScreen: elements.get('error-screen'), status: elements.get('status').textContent,
    requests, values, previous, elements, timers, listeners, intervals, setClock(value) { now = Date.parse(value); }};
}

test('renders upcoming events and omits all reading scripts from the view', async () => {
  const data = structuredClone(fixture);
  const script = '架空原稿'.repeat(75);
  for (const day of data.days) day.okanMsg = script;
  data.days[13].event = '架空の行事連絡';
  assert.equal(cleanBoard(data).days[13].okanMsg, script);
  assert.equal(Object.hasOwn(buildView(cleanBoard(data), '2026-12-11', 13).today, 'message'), false);
  const {elements} = await openBoard({data});
  assert.equal(elements.get('rows').children.length, 13);
  assert.equal(elements.get('paging').hidden, true);
  const row = elements.get('rows').children[12];
  assert.deepEqual(row.children[3].children.map(cell => cell.textContent), ['架空の行事連絡']);
  assert.equal(elements.has('today-message'), false);
  assert.equal(elements.has('next-message'), false);
});

test('allows manual paging, clamps the ends, and returns to page one after idle', async () => {
  const {elements, timers, listeners} = await openBoard({tableHeight: 380});
  const rows = elements.get('rows');
  const page = elements.get('page-number');
  const previous = elements.get('previous-page');
  const next = elements.get('next-page');
  assert.equal(rows.children.length, 10);
  assert.equal(page.textContent, '1 / 2 ページ');
  assert.equal(previous.disabled, true);
  assert.equal(next.disabled, false);
  assert.equal(timers.size, 0);
  next.handlers.get('click')();
  assert.equal(rows.children.length, 3);
  assert.equal(rows.children[2].children[0].children[0].textContent, '12/24（木）');
  assert.equal(page.textContent, '2 / 2 ページ');
  assert.equal(next.disabled, true);
  next.handlers.get('click')();
  assert.equal(page.textContent, '2 / 2 ページ');
  previous.handlers.get('click')();
  assert.equal(page.textContent, '1 / 2 ページ');
  assert.equal(timers.size, 0);

  next.handlers.get('click')();
  const [beforeTouch] = timers.keys();
  listeners.get('pointerdown')();
  assert.equal(timers.has(beforeTouch), false);
  const [idle] = timers.values();
  assert.equal(idle.delay, 60000);
  idle.callback();
  assert.equal(page.textContent, '1 / 2 ページ');
  assert.equal(timers.size, 0);
});

test('resets to page one on refresh, JST date change, and return to visibility', async () => {
  const {elements, intervals, listeners, setClock} = await openBoard({tableHeight: 380});
  const page = elements.get('page-number');
  const next = elements.get('next-page').handlers.get('click');
  next();
  assert.equal(page.textContent, '2 / 2 ページ');
  intervals.get(300000)();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(page.textContent, '1 / 2 ページ');

  next();
  setClock('2026-12-11T15:01:00Z');
  intervals.get(30000)();
  assert.equal(page.textContent, '1 / 2 ページ');
  assert.equal(elements.get('today-date').textContent, '12/12（土）');

  next();
  listeners.get('visibilitychange')();
  assert.equal(page.textContent, '1 / 2 ページ');
});

test('posts only to the selected allowlisted endpoint and ignores the api parameter', async () => {
  const external = 'https://script.google.com/macros/s/unknown/exec';
  const production = 'https://script.google.com/macros/s/AKfycbxImsH4sWBlEbYaiEl4X7mUmAsuzr3j8hRJeg7Hlq6fXSQRh79XCGB8PoX7arfbPrnbXQ/exec';
  const canary = 'https://script.google.com/macros/s/AKfycbxw8cwcexxphsNzWWEwGpaJfwFe7yAD_ACri5EDhGpDLrEYqmDjhgUYkU2Xki5toyUt_Q/exec';
  const query = `&api=${encodeURIComponent(external)}`;
  for (const [target, expected] of [['canary', canary], ['CANARY', production], ['__proto__', production], ['', production]]) {
    const result = await openBoard({search: `?target=${target}${query}`});
    assert.deepEqual(result.requests, [expected]);
    assert.equal(result.errorScreen.hidden, true);
  }
});

test('rejects a response without JST today, preserving the cache or showing the reason', async () => {
  for (const days of [[], fixture.days.slice(1)]) {
    const data = {...fixture, days};
    const withCache = await openBoard({data, search: '?now=2026-12-12'});
    assert.equal(withCache.errorScreen.hidden, true);
    assert.equal(withCache.status, '12月10日 23:50 時点のデータ / 本日分が未作成（元データ更新待ち）');
    assert.equal(withCache.values.get(cacheKey), withCache.previous);
    const withoutCache = await openBoard({data, cached: null});
    assert.equal(withoutCache.errorScreen.hidden, false);
    assert.equal(withoutCache.elements.get('error-code').textContent, '理由コード missing-today');
    assert.equal(withoutCache.elements.get('error-message').textContent, '本日分が未作成（元データ更新待ち）');
    assert.equal(withoutCache.values.get(cacheKey), null);
  }
});

test('filters dates outside the JST window before saving and displaying', async () => {
  const outside = ['2026-12-10', '2026-12-25'].map(date => ({...fixture.days[0], date}));
  const data = {...fixture, days: [...outside, ...fixture.days]};
  const result = await openBoard({data});
  assert.equal(result.errorScreen.hidden, true);
  assert.deepEqual(JSON.parse(result.values.get(cacheKey)).days, board.days);
  const {rows, next} = buildView({days: outside}, '2026-12-11', 20);
  assert.deepEqual(rows, []);
  assert.equal(next, null);
});

test('shows registration or configuration guidance even with a valid cache', async () => {
  for (const [options, reason] of [[{credential: null}, 'device_key'], [{unreadable: true}, 'configuration'],
    [{data: {ok: false, category: 'auth'}}, 'auth'], [{data: {ok: false, category: 'configuration'}}, 'configuration']]) {
    const result = await openBoard(options);
    assert.equal(result.errorScreen.hidden, false);
    assert.equal(result.elements.get('error-code').textContent, `理由コード ${reason}`);
    assert.equal(result.elements.get('registration').hidden, reason === 'configuration');
    assert.equal(result.values.get(cacheKey), result.previous);
  }
});

test('shows cache freshness or the specific reason when no cache is usable', async () => {
  for (const [options, reason] of [[{data: {ok: false, category: 'source'}}, 'source'],
    [{failure: new TypeError('offline')}, 'transport'], [{failure: new DOMException('timed out', 'AbortError')}, 'timeout']]) {
    const result = await openBoard(options);
    assert.equal(result.errorScreen.hidden, true);
    assert.match(result.status, /時点のデータ \/ 更新失敗$/);
    for (const cached of [null, {...board, days: [{...board.days[0], date: '2026-12-10'}]}]) {
      const noCache = await openBoard({...options, cached});
      assert.equal(noCache.errorScreen.hidden, false);
      assert.equal(noCache.elements.get('error-code').textContent, `理由コード ${reason}`);
    }
  }
});
