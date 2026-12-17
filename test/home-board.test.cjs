
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const fixture = require('../home/fixture.json');
const {validate, familyRows, personLabel, familyTime, walletParts, paruruPose} = require('../home/home-board.js');

const now = new Date('2026-12-12T01:20:00Z');

function svgElement(namespace, tag) {
  assert.equal(namespace, 'http://www.w3.org/2000/svg');
  return {tag, attrs: {}, children: [], textContent: '',
    setAttribute(name, value) { this.attrs[name] = value; },
    appendChild(child) { this.children.push(child); }};
}

test('chooses the Paruru pose at JST boundaries and from plans and school status', () => {
  for (const [time, hasPlans, schoolDay, expected] of [
    ['04:59', false, null, 'bust_sleepy'], ['05:00', false, null, 'action_coffee'],
    ['09:59', true, false, 'action_coffee'], ['10:00', true, false, 'action_memo'],
    ['10:00', false, null, 'action_tablet'], ['10:00', false, true, 'action_tablet'],
    ['16:59', false, 0, 'bust_happy'], ['17:00', false, false, 'bust_smile'],
    ['20:59', true, true, 'bust_smile'], ['21:00', true, true, 'bust_sleepy']
  ]) {
    assert.equal(paruruPose(new Date(`2026-12-12T${time}:00+09:00`), hasPlans, schoolDay), expected);
  }
  assert.equal(paruruPose(new Date(NaN), false, null), 'bust_normal');
});

test('accepts complete same-day data and rejects a stale board date, future HUB updates and malformed data', () => {
  assert.equal(validate(fixture, {now}), true);
  assert.equal(validate(fixture, {now: new Date('2026-12-12T15:00:00Z')}), false);
  for (const mutate of [
    copy => { copy.hub.updated_at = '2026-12-12T01:21:00Z'; },
    copy => { copy.hub.updated_at = '2026-12-12T01:15:00'; },
    copy => { delete copy.hub.updated_at; },
    copy => { delete copy.hub.weather_hibiya; },
    copy => { delete copy.hub.mode; },
    copy => { copy.hub.is_school_day = 'true'; },
    copy => { copy.message.dateKey = '2026-12-11'; },
    copy => { copy.message.today = true; },
    copy => { copy.board[0].start = '29:00'; },
    copy => { copy.board.shift(); },
    copy => { copy.board.push(copy.board[0]); },
    copy => { copy.board = Array.from({length: 101}, (_, i) => ({...copy.board[0], key: 'rest_' + i})); }
  ]) {
    const copy = structuredClone(fixture);
    mutate(copy);
    assert.equal(validate(copy, {now}), false);
  }
  const {message, schools, family, climate, ...legacy} = fixture;
  assert.equal(validate(legacy, {now}), true);
  assert.equal(validate({...legacy, message: null}, {now}), true);
});

test('validates board state and optional HUB sources', () => {
  for (const boardState of ['update_pending', 'unavailable']) {
    assert.equal(validate({...fixture, board: [], boardState}, {now}), true);
  }
  for (const boardState of [undefined, null, 'ok', 'unknown']) {
    assert.equal(validate({...fixture, board: [], boardState}, {now}), false);
  }
  assert.equal(validate({...fixture, boardState: 'ok'}, {now}), true);
  assert.equal(validate({...fixture, boardState: 'unavailable'}, {now}), false);

  const sources = {
    weather: {source: 'status', at: '2026-12-12T01:10:00Z', stale: false},
    garbage: {source: 'status', date: '2026-12-12'},
    lunch: {source: 'hub', date: '2026-12-13'},
    school: {source: null, date: null},
    wallet: {source: 'hub'},
    message: {source: null}
  };
  const validateSources = sources => validate({...fixture, hub: {...fixture.hub, sources}}, {now});
  assert.equal(validateSources(sources), true);
  assert.equal(validateSources({weather: {source: null, at: null, stale: false}}), true);
  for (const invalid of [
    null, [], {weather: null},
    {weather: {...sources.weather, source: 'other'}},
    {weather: {...sources.weather, at: '10:10'}},
    {weather: {...sources.weather, stale: 'false'}},
    {lunch: {...sources.lunch, date: 20261213}},
    {wallet: {source: 1}}
  ]) {
    assert.equal(validateSources(invalid), false);
  }
});

test('validates optional family and climate views, including unavailable and old payloads', () => {
  for (const state of ['error', 'unavailable', 'not_published']) {
    assert.equal(validate({...fixture, family: {state}, climate: {state: 'unavailable'}}, {now}), true);
  }
  assert.equal(validate({...fixture, family: {...fixture.family, state: 'stale', fetchedAt: null}}, {now}), true);
  assert.equal(validate({...fixture, climate: {state: 'ok', rooms: []}}, {now}), true);
  const legacyClimate = structuredClone(fixture);
  delete legacyClimate.climate.rooms[0].absHumidity;
  assert.equal(validate(legacyClimate, {now}), true);
  for (const mutate of [
    data => { data.family.events[0].status = 'unknown'; },
    data => { data.family.events[0].start = '13:70'; },
    data => { data.family.events[0].personLabel = null; },
    data => { data.family.fetchedAt = 'invalid'; },
    data => { data.climate.rooms[0].at = 'not a time'; },
    data => { data.climate.rooms[0].tempC = '21.4'; },
    data => { data.climate.rooms[0].absHumidity = '9.2'; },
    data => { data.climate.rooms[0].absHumidity = Infinity; }
  ]) {
    const data = structuredClone(fixture);
    mutate(data);
    assert.equal(validate(data, {now}), false);
  }
});

test('requires the fixed date, focus, school and garbage slots, even when they have no events', () => {
  const required = ['date', 'now', 'next', 'later', 'trash',
    'school_1', 'school_2', 'school_3', 'school_tomorrow_1', 'school_tomorrow_2', 'school_tomorrow_3'];
  for (const key of required) {
    const incomplete = {...fixture, board: fixture.board.filter(row => row.key !== key)};
    assert.equal(validate(incomplete, {now}), false, key);
  }
  const complete = structuredClone(fixture);
  for (const row of complete.board) {
    row.value = '';
    row.allDay = Boolean(row.allDay);
  }
  complete.hub.weather_hibiya = null;
  complete.hub.is_school_day = null;
  assert.equal(validate(complete, {now}), true);
});

test('accepts and lists every populated remaining slot when the board exceeds 20 rows', () => {
  const rest = Array.from({length: 9}, (_, i) => ({...fixture.board[4], key: 'rest_' + (i + 7)}));
  const full = {...fixture, board: [...fixture.board, ...rest]};
  assert.ok(full.board.length > 20);
  assert.equal(validate(full, {now}), true);
  assert.equal(familyRows(full.board).filter(row => row.key.startsWith('rest_')).length, 15);
});

test('orders family events by time, keeps all-day rows and excludes other sources', () => {
  const noSchool = fixture.board.filter(row => !/^school_/.test(row.key));
  const rows = familyRows([...noSchool].reverse());
  assert.deepEqual(rows.map(row => row.key),
    ['allday', 'now', 'next', 'later', 'rest_1', 'rest_2', 'rest_3', 'rest_4', 'rest_5', 'rest_6']);
  // Calendar school all-day events stay as family items unless the snapshot has the same title today.
  const board = fixture.board.map(row => row.key === 'school_1' ? {...row, value: '合奏の 合わせ'} : row);
  const keys = familyRows(board, fixture.schools).map(row => row.key);
  assert.ok(!keys.includes('school_1'));
  assert.ok(keys.includes('school_2') && keys.includes('school_3'));
  assert.ok(!keys.some(key => key.startsWith('school_tomorrow')));
  const rest = fixture.board.filter(row => row.key.startsWith('rest_'));
  assert.deepEqual(familyRows([...rest.slice().reverse(), {...rest[0], value: '-'}]), rest);
  assert.equal(personLabel('共通'), '家族共通');
  assert.equal(personLabel(''), '不明');
  assert.equal(personLabel('  '), '不明');
  assert.equal(personLabel('子ども'), '子ども');
  assert.equal(familyTime({allDay: 1, start: '09:00', end: '12:00'}), '終日');
  assert.equal(familyTime({allDay: false, start: '09:00', end: '12:00'}), '09:00〜12:00');
  assert.equal(familyTime({allDay: false, start: '', end: ''}), '時刻未定');
});

test('formats both wallet signals and units', () => {
  const parts = walletParts(fixture.hub.wallet_short);
  assert.deepEqual(parts.filter(part => part.signal).map(part => part.signal[0]), ['sv-caution', 'sv-positive']);
  assert.deepEqual(parts.flatMap(part => part.amount || []), ['1,280円/日', '2,400円/日']);
  assert.deepEqual(walletParts('0円/日 · 3,208円/日 · 10,000円').flatMap(part => part.amount || []),
    ['0円/日', '3,208円/日', '10,000円']);
  assert.deepEqual(walletParts('🔴 目安/日 500円')[1].signal, ['sv-negative', '赤']);
});

function lifeRows(hub, trash = {}) {
  function h(tag, attrs, ...children) {
    const content = children.flat(Infinity).filter(Boolean);
    return {tag, attrs, children: content,
      textContent: content.map(child => child.textContent ?? child).join('')};
  }
  const context = {window: {SignageView: {h}}, module: {exports: {}}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../home/home-board.js'), 'utf8'), context);
  return Array.from(context.module.exports.renderBriefs(hub, {
    value: '', sub: '', start: '', end: '', person: '共通', ...trash
  }));
}

const briefLines = ([, body]) => body.children.map(line => line.textContent);
const trashLines = (garbage, trash) => briefLines(lifeRows({garbage_short: garbage}, trash)[0].children);

test('deduplicates every same-day trash type and retains the collection deadline', () => {
  for (const [hub, calendar] of [
    ['普通🗑️', '🗑️普通ごみ'],
    ['普通🗑️', '🗑️燃やすごみ'],
    ['ｶﾝﾋﾞﾝﾍﾟｯﾄ♻️🪫', '🗑️缶/ペット/びん/電池'],
    ['ｶﾝﾋﾞﾝﾍﾟｯﾄ♻️🪫', '🗑️カンビンペット'],
    ['ﾐｯｸｽ📄', '🗑️ミックスペーパー'],
    ['ﾐｯｸｽ📄', '🗑️雑がみ'],
    ['プラ♻️', '🗑️プラスチック'],
    ['プラ♻️', '🗑️プラ'],
    ['📦📚', '🗑️段ボール/雑誌'],
    ['📦📚', '🗑️本'],
    ['粗大🛋️・小物🔩', '🗑️粗大ごみ/小物金属']
  ]) {
    assert.deepEqual(trashLines('🗑️ 今日：' + hub, {value: calendar, sub: '〜12:00'}),
      ['今日：' + hub, '〜12:00まで'], calendar);
    assert.deepEqual(trashLines('🗑️ 今日：' + hub, {value: calendar}), ['今日：' + hub], calendar);
  }
});

test('keeps calendar-only items, time range and a non-shared person in one supplementary block', () => {
  const [garbage] = lifeRows({garbage_short: '🗑️ 今日：粗大🛋️・小物🔩 / プラ♻️'}, {
    value: '🗑️粗大ごみ/小物金属 / 🗑️缶/ペット/びん/電池', sub: '〜12:00',
    start: '09:00', end: '12:00', person: '担当A'
  });
  const [primary, secondary] = garbage.children[1].children;
  assert.deepEqual(primary.children.map(item => item.textContent ?? item),
    ['今日：', '粗大🛋️・小物🔩', 'プラ♻️']);
  assert.equal(secondary.attrs.class, 'brief-secondary');
  assert.deepEqual(secondary.children.map(item => item.textContent), ['缶/ペット/びん/電池', '09:00〜12:00', '担当A']);
  assert.ok([...primary.children.slice(1), ...secondary.children].every(item => item.attrs.class === 'brief-item'));
  assert.deepEqual(trashLines('🗑️ 今日：粗大🛋️', {value: '🗑️粗大ごみ/小物金属'}), ['今日：粗大🛋️', '小物金属']);
});

test('keeps today calendar trash separate from tomorrow and next collection', () => {
  for (const day of ['明日：プラ♻️', '次：プラ♻️（12/15）']) {
    assert.deepEqual(trashLines('🗑️ ' + day, {value: '🗑️プラ', end: '12:00'}), [day, '今日：プラ〜12:00まで']);
  }
  assert.deepEqual(trashLines(null, {value: '🗑️普通ごみ'}), ['今日：普通ごみ']);
});

test('preserves no-collection reports and unknown items from both trash sources', () => {
  for (const text of ['なし', '収集なし']) {
    assert.deepEqual(trashLines('🗑️ 今日：' + text, {}), ['今日：' + text]);
    assert.deepEqual(trashLines('🗑️ 今日：' + text, {value: '🗑️プラ'}), ['今日：' + text, 'プラ']);
  }
  assert.deepEqual(trashLines('🗑️ 今日：プラ♻️ / 架空品目', {
    value: '🗑️架空品目 / 🗑️プラ/架空プラ用品'
  }), ['今日：プラ♻️架空品目', '架空品目架空プラ用品']);
  assert.deepEqual(trashLines('🗑️ 架空の回収案内', {value: '🗑️プラ'}), ['架空の回収案内', '今日：プラ']);
});

test('adds the lunch qualifier only when a day label is absent', () => {
  for (const [body, qualifier] of [
    ['今日：架空メニュー', ''], ['明日：架空メニュー', ''],
    ['今日：給食なし', ''], ['明日：給食なし', ''],
    ['明後日：架空メニュー', ''], ['12/15（火）架空メニュー', ''],
    ['架空メニュー', '次回']
  ]) {
    const [heading, value] = lifeRows({lunch_short: '🍱 ' + body})[1].children;
    assert.equal(heading.textContent, '🍱給食' + qualifier);
    assert.equal(value.children[0].attrs.class, 'brief-line');
    assert.equal(value.textContent, body);
  }
});

test('renders a wallet heading and one line per means, even when the input is truncated', () => {
  const wallet = value => lifeRows({wallet_short: value})[2].children;
  const complete = wallet('💰 今日の目安：👛🟢 1,234/日｜💳🔴 0/日');
  assert.deepEqual(briefLines(complete), ['今日の目安', '👛 ● 1,234円/日', '💳 ● 0円/日']);
  assert.deepEqual(complete[1].children.slice(1).map(line => {
    const signal = line.children.find(item => item.attrs?.role === 'img');
    return {...signal.attrs};
  }),
    [{class: 'wallet-signal sv-positive', role: 'img', 'aria-label': '緑信号'},
      {class: 'wallet-signal sv-negative', role: 'img', 'aria-label': '赤信号'}]);
  for (const [value, expected] of [
    ['💰 今日の目安：👛🟢 1,234/日｜💳🔴 0/', ['今日の目安', '👛 ● 1,234円/日', '💳 ● 0/']],
    ['💰 今日の目安：👛🟢 1,234/日｜', ['今日の目安', '👛 ● 1,234円/日']],
    ['💰 今日の目安：', ['今日の目安']],
    ['💰 ｜', ['—']],
    [null, ['—']]
  ]) assert.deepEqual(briefLines(wallet(value)), expected);
});

test('moves one decorative icon to each heading and keeps meaningful body icons', () => {
  const rows = lifeRows({
    garbage_short: '🗑️ 今日：普通🗑️ / ﾐｯｸｽ📄', lunch_short: '🍱 今日：給食なし',
    wallet_short: '💰 今日の目安：👛🟢 1,234/日｜💳🔴 0/日', shimai_message: '👩🏽‍🔬 架空のひとこと 🐧'
  }, {value: '🗑️プラ / 🗑️段ボール/雑誌'});
  const icons = rows.map(({children}) => children[0].children[0]);
  assert.deepEqual(icons.map(icon => icon.textContent), ['🗑️', '🍱', '💰', '👩🏽‍🔬']);
  assert.ok(icons.every(icon => icon.attrs['aria-hidden'] === 'true'));
  const bodies = rows.map(({children}) => children[1].textContent);
  assert.deepEqual(bodies, [
    '今日：普通🗑️ﾐｯｸｽ📄プラ段ボール/雑誌', '今日：給食なし',
    '今日の目安👛 ● 1,234円/日💳 ● 0円/日', '架空のひとこと 🐧'
  ]);
  const [heading, body] = lifeRows({shimai_message: '架空のひとこと'})[3].children;
  assert.equal(heading.textContent, '🐧ひとこと');
  assert.equal(body.textContent, '架空のひとこと');
});

test('renders independent family and school pages, warnings, and the parent pose message', async t => {
  const nodes = new Map();
  const listeners = new Map();
  const poses = [];
  let checkPose;
  const amounts = [];
  const walletSegments = [];
  const board = {hidden: false};
  const schoolCard = {addEventListener(type, callback) { listeners.set('school-' + type, [callback]); }};
  let maximumFamilyItems = 100;
  let maximumSchoolItems = 100;
  let pending;
  let render;
  let data;
  let liveNow = now.getTime();
  function h(tag, attrs, ...children) {
    const events = new Map();
    const node = {tag, attrs, hidden: 'hidden' in attrs, events, style: {},
      addEventListener: (type, callback) => { events.set(type, callback); },
      classList: {
        toggle: (name, enabled) => { node[name] = enabled; },
        contains: name => (attrs.class || '').split(' ').includes(name)
      },
      appendChild(item) { children.push(item); },
      replaceChildren(...items) { children = items; },
      get children() { return children.flat(Infinity).filter(Boolean); },
      get firstChild() { return children[0]; },
      getBoundingClientRect: () => ({height: 30}), get textContent() {
      return children.flat(Infinity).map(item => item?.textContent ?? (item || '')).join('');
    }};
    for (const child of node.children) {
      if (typeof child === 'object') child.parentElement = node;
    }
    if (attrs.class === 'wallet-amount') amounts.push(node.textContent);
    if (attrs.class === 'wallet-segment') walletSegments.push(node.textContent);
    if (attrs.id) nodes.set(attrs.id, node);
    return node;
  }
  const window = {
    location: {origin: 'https://signage.example'},
    parent: {postMessage(message, origin) {
      assert.equal(origin, 'https://signage.example');
      assert.equal(message.type, 'SIGNAGE_HOME_PARURU_POSE');
      poses.push(message.pose);
    }},
    addEventListener(name, callback) { listeners.set(name, [...(listeners.get(name) || []), callback]); },
    setTimeout(callback, delay) { pending = {callback, delay}; return pending; },
    setInterval(callback, delay) { assert.equal(delay, 60_000); checkPose = callback; },
    clearTimeout(timer) { if (pending === timer) pending = undefined; },
    SignageView: {
      h,
      load(options) {
        assert.equal(options.view, 'home_board');
        assert.equal(options.errorTitle, '家族予定を取得できません');
        assert.equal(options.maxCacheAgeMs, 24 * 60 * 60 * 1000);
        data = structuredClone(fixture);
        delete data.family;
        delete data.climate;
        render = options.render;
        data.board.find(row => row.key === 'now').value = '-';
        Object.assign(data.board.find(row => row.key === 'next'), {sub: '開館後'});
        data.board.push({...data.board[0], key: 'holiday', title: '祝日', sub: '', value: '架空の祝日'});
        data.board.find(row => row.key === 'trash').value = '-';
        data.hub.weather_hibiya = null;
        data.hub.weather_miyamae = '宮前 ' + fixture.hub.weather_miyamae;
        data.hub.weather_machida = fixture.hub.weather_machida + '（町田）';
        data.hub.weather_tachikawa = ' 立川：☁️ 11:05 14℃ / 12–15℃ ☔20%';
        data.hub.shimai_message = '🐧 ' + data.hub.shimai_message;
        data.hub.garbage_short = null;
        data.hub.is_school_day = false;
        data.message.text = '架空のメッセージ本文を最後まで表示します。\r\n \t\n'.repeat(6) + '末尾';
        options.render(data, {source: 'fixture', now, warning: true, statusText: '12月12日 10:15 時点のデータ / 更新失敗'});
      }
    },
    document: {
      createElementNS: svgElement,
      addEventListener(name, callback) { listeners.set(name, [...(listeners.get(name) || []), callback]); },
      querySelector(selector) {
        assert.equal(selector, '.sv-board');
        return board;
      },
      getElementById(id) {
        if (!nodes.has(id)) nodes.set(id, {
          parentElement: id === 'school-body' ? schoolCard : undefined,
          children: id === 'life' ? [this.getElementById('briefs')] : [],
          appendChild(child) { this.children.push(child); },
          replaceChildren(...children) { this.children = children.filter(Boolean); },
          get clientHeight() { return id === 'school-body' ? maximumSchoolItems : maximumFamilyItems; },
          get scrollHeight() {
            const countItems = node => Number(node.tag === 'li') + (node.children || [])
              .filter(child => typeof child === 'object').reduce((total, child) => total + countItems(child), 0);
            return countItems(nodes.get(id === 'school-body' ? 'school-days' : 'family-list'));
          },
          getBoundingClientRect: () => ({height: 400, top: 240, left: 30, right: 670, bottom: 640}),
          classList: {toggle: (name, enabled) => { nodes.get(id).warning = [name, enabled]; }}
        });
        return nodes.get(id);
      }
    }
  };
  const file = fs.readFileSync(path.join(__dirname, '../home/home-board.js'), 'utf8');
  vm.runInNewContext(file, {window, Date: class extends Date {
    constructor(...args) { super(...(args.length ? args : [liveNow])); }
    static [Symbol.hasInstance](value) { return value instanceof Date; }
  }});
  const visible = id => nodes.get(id).children.filter(node => !node.hidden).map(node => node.textContent ?? node).join('');
  assert.doesNotMatch(visible('family-list'), /図書館で本を借りる/);
  assert.equal(nodes.get('family-heading').textContent, 'これからの予定');
  assert.match(visible('family-list'), /家族10:45〜11:15広場で読み聞かせ 開館後/);
  assert.match(visible('family-list'), /家族共通終日読み聞かせ週間/);
  assert.match(visible('family-list'), /不明終日架空の祝日/);
  assert.equal(nodes.has('date-line'), false);
  assert.match(visible('weather'), /日比谷 —/);
  assert.equal(visible('weather').split('宮前').length, 2);
  assert.equal(visible('weather').split('立川').length, 2);
  assert.equal(visible('weather').split('町田').length, 2);
  assert.match(visible('weather'), /宮前  9℃5–12℃ 10%/);
  assert.match(visible('weather'), /町田  8℃3–11℃ 20%/);
  assert.match(visible('weather'), /立川  14℃12–15℃ 20%/);
  assert.doesNotMatch(visible('weather'), /\p{Extended_Pictographic}/u);
  assert.doesNotMatch(visible('weather'), /取得|10:30|11:05/);
  assert.equal(visible('weather-update'), '天気取得 10:30 / 11:05');
  assert.equal(visible('climate-update'), '室温/外気 測定 欠測 / 欠測');
  assert.equal(nodes.get('weather').children.length, 6);
  assert.deepEqual(window.document.getElementById('life').children, [nodes.get('briefs')]);
  assert.match(visible('weather'), /リビング 実測欠測 — g\/m³外気 実測欠測 — g\/m³$/);
  assert.match(visible('briefs'), /ゴミ—/);
  assert.match(visible('school-days'), /今日明日小学校ひかり小学校登校日下校 14:10(?!予定なし)おやすみ高校.*13:00〜14:30 合奏の合わせ.*大学/);
  assert.match(visible('school-days'), /時刻未定フィールド実習 休講 実習/);
  const schoolLabels = nodes.get('school-days').children.filter(node => node.tag === 'section')
    .map(node => node.children[0].textContent);
  assert.deepEqual(schoolLabels, ['小学校ひかり小学校', '高校青空高校', '大学さざなみ大学']);
  assert.doesNotMatch(visible('school-days'), /合唱練習|地域交流会|別のページに表示/);
  assert.doesNotMatch(visible('briefs'), /学校日|登校日なし|校内イベント|合唱練習/);
  assert.match(visible('briefs'), /🐧ひとこと/);
  assert.doesNotMatch(visible('briefs'), /今日のメッセージ|架空のメッセージ本文/);
  assert.equal(poses.at(-1), null);
  assert.equal(typeof checkPose, 'function');
  assert.equal(visible('hub-update'), 'HUB更新 12/12 10:15:00 · 朝');
  assert.match(visible('briefs'), /●.*1,280円\/日.*●.*2,400円\/日/);
  assert.deepEqual(amounts, ['1,280円/日', '2,400円/日']);
  assert.deepEqual(walletSegments, ['👛 ● 1,280円/日', '💳 ● 2,400円/日']);
  assert.match(nodes.get('status').textContent, /10:15.*更新失敗/);
  assert.deepEqual(nodes.get('status').warning, ['sv-warning', true]);
  assert.equal(nodes.get('content').hidden, false);
  assert.equal(nodes.get('family-warning').hidden, false);

  maximumFamilyItems = 2;
  listeners.get('resize').forEach(callback => callback());
  const titles = familyRows(data.board).map(row => row.value);
  const remainingText = visible('family-list');
  assert.ok(titles.slice(0, 2).every(title => remainingText.includes(title)));
  const pageCount = Number(nodes.get('remaining-page').textContent.split(' / ')[1]);
  assert.ok(pageCount > 1);
  assert.equal(pending.delay, 20_000);
  board.hidden = true;
  pending.callback();
  listeners.get('resize').forEach(callback => callback());
  listeners.get('touchstart').forEach(callback => callback());
  assert.equal(visible('family-list'), remainingText);
  assert.equal(nodes.get('remaining-page').textContent, `1 / ${pageCount}`);
  assert.equal(pending.delay, 20_000);
  board.hidden = false;
  pending.callback();
  assert.ok(titles.slice(2, 4).every(title => visible('family-list').includes(title)));
  assert.equal(nodes.get('remaining-page').textContent, `2 / ${pageCount}`);
  listeners.get('touchstart').forEach(callback => callback());
  assert.equal(pending.delay, 60_000);
  data.message = {text: '今日の文', today: true, dateKey: 'D20261212'};
  data.hub.weather_tachikawa = 'くもり　最高 15℃ / 最低 12℃　降水 20%';
  render(data, {source: 'fixture', warning: false, statusText: '更新 9:05',
    generatedAt: '2026-12-12T00:05:00Z', now});
  assert.equal(nodes.get('status').textContent, '09:05');
  assert.match(visible('weather'), /立川 くもり　最高 15℃ \/ 最低 12℃　20%/);
  assert.equal(poses.at(-1), 'action_memo');
  assert.deepEqual(window.document.getElementById('life').children, [nodes.get('briefs')], 'ぱるる belongs to the parent screen');
  assert.doesNotMatch(visible('briefs'), /今日のメッセージ|今日の文/);
  assert.equal(pending.delay, 60_000);
  const shownPages = [remainingText, visible('family-list')];
  for (let number = 3; number <= pageCount; number++) {
    pending.callback();
    assert.equal(nodes.get('remaining-page').textContent, `${number} / ${pageCount}`);
    shownPages.push(visible('family-list'));
  }
  assert.ok(titles.every(title => shownPages.filter(text => text.includes(title)).length === 1));
  pending.callback();
  assert.equal(nodes.get('remaining-page').textContent, `1 / ${pageCount}`);

  for (const row of data.board.filter(row => /^(now|next|later|rest_\d+)$/.test(row.key))) row.value = '-';
  render(data, {source: 'fixture', warning: false, statusText: '更新', now});
  assert.equal(nodes.get('schedule-empty').hidden, true);
  data.board.find(row => row.key === 'allday').value = '-';
  data.board.find(row => row.key === 'holiday').value = '-';
  for (const row of data.board.filter(row => /^school_[1-3]$/.test(row.key))) row.value = '-';
  data.message = null;
  render(data, {source: 'fixture', warning: false, statusText: '更新', now});
  assert.doesNotMatch(visible('briefs'), /今日のメッセージ/);
  assert.equal(nodes.get('schedule-empty').hidden, false);
  assert.equal(nodes.get('family-warning').hidden, true);
  assert.equal(visible('family-list'), '');
  assert.equal(nodes.get('remaining-page').hidden, true);
  assert.equal(pending, undefined);
  assert.equal(poses.at(-1), 'bust_happy');
  render(data, {source: 'fixture', warning: true, statusText: '更新失敗', now});
  assert.equal(poses.at(-1), null);
  assert.equal(nodes.get('schedule-empty').hidden, true);
  assert.equal(nodes.get('family-warning').hidden, false);

  maximumFamilyItems = 100;
  maximumSchoolItems = 100;
  const showAt = time => render(data, {source: 'fixture', warning: false, statusText: '更新',
    now: new Date(`2026-12-12T${time}+09:00`)});
  showAt('14:59:59');
  assert.match(visible('school-days'), /今日明日.*部活動 休み/);
  data.schools.days[1].groups[2].truncated = 3;
  showAt('15:00:00');
  assert.match(visible('school-days'), /今日明日.*おやすみ.*部活部活動 休み.*10:00〜11:00英語の口頭試験 試験ほか 3 件/);
  assert.equal(nodes.get('school-days').warning[1], true);
  assert.doesNotMatch(visible('school-days'), /合唱練習|地域交流会/);

  maximumSchoolItems = 2;
  listeners.get('resize').forEach(callback => callback());
  assert.equal(nodes.get('remaining-page').hidden, true);
  const schoolPageCount = Number(nodes.get('school-page').textContent.split(' / ')[1]);
  assert.ok(schoolPageCount > 1);
  const schoolPages = [visible('school-days')];
  for (let index = 1; index < schoolPageCount; index++) {
    pending.callback();
    schoolPages.push(visible('school-days'));
  }
  for (const title of ['登校日', '下校 14:10', '合奏の合わせ', '部活動 休み', 'フィールド実習', '英語の口頭試験', 'ほか 3 件']) {
    assert.equal(schoolPages.filter(text => text.includes(title)).length, 1, title);
  }
  maximumFamilyItems = 100;
  maximumSchoolItems = 100;

  for (const [state, expected] of [
    ['ready', '予定なし'], ['stale', '古いデータ'], ['not_published', '未公開'], ['unavailable', '取得できません']
  ]) {
    data.schools = structuredClone(fixture.schools);
    data.schools.days[0].state = state;
    for (const group of data.schools.days[0].groups) group.events = [];
    showAt('14:59:59');
    const sections = nodes.get('school-days').children.filter(node => node.tag === 'section');
    assert.deepEqual(sections.map(node => node.attrs['aria-label']), ['小学校', '高校', '大学']);
    const today = sections.map(node => node.children[1].textContent);
    // The elementary day already shows attendance/dismissal, so a ready empty day adds no 「予定なし」.
    assert.ok((state === 'ready' ? !today[0].includes(expected) : today[0].includes(expected)) &&
      today[2].includes(expected), state);
    const clubState = ['ready', 'stale'].includes(state) ? '予定なし' : '未取得';
    assert.equal(today[1], (state === 'stale' ? '古いデータ' : '') + '学校未取得部活' + clubState);
  }
  data.schools = {state: 'unavailable', days: []};
  showAt('14:59:59');
  assert.equal(visible('school-days').match(/取得できません/g).length, 4);
  assert.equal(visible('school-days').match(/未取得/g).length, 4);
  delete data.schools;
  showAt('14:59:59');
  assert.equal(visible('school-days').match(/更新待ち/g).length, 4);
  assert.doesNotMatch(visible('school-days'), /予定なし/);

  data.schools = structuredClone(fixture.schools);
  liveNow = Date.parse('2026-12-12T14:59:59+09:00');
  render(data, {source: 'live', warning: false, statusText: '更新', now: new Date(liveNow)});
  assert.equal(pending, undefined);
  assert.match(visible('school-days'), /今日明日/);
  checkPose();
  assert.equal(poses.at(-1), 'bust_happy');
  liveNow += 24 * 60 * 60 * 1000;
  checkPose();
  assert.equal(poses.at(-1), null);
  data = structuredClone(fixture);
  // Titles from tomorrow and similar spellings do not match today's snapshot.
  data.family.events.find(event => event.title === '合奏の準備').allDay = false;
  data.family.events.push({...data.family.events[3], title: '英語の口頭試験'});
  showAt('16:00:00');
  assert.equal(nodes.get('family-heading').textContent, '今日の予定');
  const rows = nodes.get('family-list').children;
  assert.deepEqual(rows.map(row => row.textContent), [
    '不明終日合奏の準備', '家族共通終日読み聞かせ週間', '不明終日英語の口頭試験',
    'あおい09:00〜09:30図書館へ本を返す 済', 'みどり15:45〜16:30木の実を集める いま',
    'みどり17:30〜18:15紙のランタンを作る', '不明19:30明日の持ち物を用意'
  ]);
  assert.equal(rows[3].attrs.class, 'family-row is-done');
  assert.equal(rows[4].attrs.class, 'family-row is-now');
  assert.match(visible('weather'), /リビング 実測21\.4℃ 9\.2 g\/m³外気 実測8\.7℃ — g\/m³$/);
  assert.equal(visible('climate-update'), '室温/外気 測定 10:12 / 09:50 古い');
  const outdoor = nodes.get('weather').children[5];
  assert.equal(outdoor.attrs.class, 'weather-measured is-stale');
  assert.equal(outdoor.children[1].children[2].attrs.title, '絶対湿度 欠測');
  assert.doesNotMatch(visible('weather'), /49%|10:12|09:50/);
  data.climate.rooms[1].absHumidity = 4;
  showAt('16:00:00');
  assert.match(visible('weather'), /外気 実測8\.7℃ 4\.0 g\/m³$/);
  delete data.climate.rooms[1].absHumidity;
  data.climate.rooms[1].humidityPct = 61;
  showAt('16:00:00');
  assert.match(visible('weather'), /外気 実測8\.7℃ — g\/m³$/);
  assert.doesNotMatch(visible('weather'), /61%/);

  data.family.state = 'stale';
  data.climate.rooms[0].tempC = null;
  data.climate.rooms[0].absHumidity = null;
  data.climate.rooms.pop();
  showAt('16:00:00');
  assert.equal(nodes.get('family-warning').textContent, '更新遅れ 10:10');
  assert.equal(nodes.get('family-warning').hidden, false);
  assert.match(visible('family-list'), /図書館へ本を返す 済/);
  assert.match(visible('weather'), /リビング 実測欠測 — g\/m³外気 実測欠測 — g\/m³$/);
  assert.equal(visible('climate-update'), '室温/外気 測定 欠測 / 欠測');

  data.climate = {state: 'unavailable'};
  for (const state of ['error', 'unavailable']) {
    data.family = {state};
    showAt('16:00:00');
    assert.equal(visible('family-list'), '');
    assert.equal(nodes.get('schedule-empty').textContent, '予定を取得できません');
    assert.equal(nodes.get('schedule-empty').hidden, false);
    assert.equal(nodes.get('family-warning').hidden, true);
    assert.match(visible('weather'), /リビング 実測欠測 — g\/m³外気 実測欠測 — g\/m³$/);
  }
  data.family = {...fixture.family, events: [], count: 0};
  showAt('16:00:00');
  assert.equal(nodes.get('schedule-empty').textContent, '今日の予定はありません');
  assert.equal(nodes.get('schedule-empty').hidden, false);
  data.family.events = fixture.family.events.filter(event => event.category === 'trash');
  showAt('16:00:00');
  assert.equal(nodes.get('schedule-empty').textContent, '表示する予定はありません');
  data.family = {state: 'not_published'};
  showAt('16:00:00');
  assert.equal(nodes.get('family-heading').textContent, 'これからの予定');
  assert.match(visible('family-list'), /図書館で本を借りる/);

  const midnight = new Date('2026-12-12T00:01:00+09:00');
  const partial = {
    ...structuredClone(fixture), board: [], boardState: 'update_pending', message: null,
    hub: {...fixture.hub, updated_at: '2026-12-11T09:16:59Z', mode: 'night', is_school_day: null,
      lunch_short: '🍱 今日：テストカレー', wallet_short: null}
  };
  partial.family.fetchedAt = '2026-12-11T15:00:00Z';
  for (const reading of partial.climate.rooms) reading.at = '2026-12-11T14:50:00Z';
  const showPartial = (data, warning = false) => {
    assert.equal(validate(data, {now: midnight}), true);
    render(data, {source: 'fixture', warning, statusText: '更新', now: midnight});
  };

  await t.test('renders lunch, family, school and climate with an empty board just after midnight', () => {
    showPartial(partial);
    assert.equal(visible('hub-update'), 'HUB更新 12/11 18:16 · 夜');
    assert.match(visible('briefs'), /🍱給食今日：テストカレー/);
    const wallet = nodes.get('briefs').children.find(row => row.children[0].textContent === '💰家計');
    assert.equal(wallet.children[1].textContent, '—');
    assert.equal(wallet.children[1].children[0].attrs.class, 'sv-missing');
    assert.match(visible('family-list'), /紙のランタンを作る/);
    assert.match(visible('school-days'), /ひかり小学校登校日/);
    assert.match(visible('weather'), /リビング 実測21\.4℃ 9\.2 g\/m³/);
    assert.equal(poses.at(-1), 'bust_sleepy');
    assert.equal(validate({...partial, hub: {...partial.hub, updated_at: '2026-12-11T15:02:00Z'}},
      {now: midnight}), false);
  });

  await t.test('marks missing HUB fields and shows the legacy empty state without board rows', () => {
    const hub = Object.fromEntries(Object.keys(fixture.hub).map(key => [key, null]));
    const unavailable = {...partial, hub, family: {state: 'not_published'}, boardState: 'unavailable'};
    showPartial(unavailable);
    assert.equal(visible('hub-update'), 'HUB更新 —');
    assert.equal(visible('weather-update'), '天気取得 —');
    assert.match(visible('weather'), /宮前 —.*リビング 実測21\.4℃/);
    assert.match(visible('briefs'), /ゴミ—.*給食—.*家計—.*ひとこと—/);
    assert.match(visible('school-days'), /ひかり小学校登校日/);
    assert.equal(visible('family-list'), '');
    assert.equal(nodes.get('schedule-empty').hidden, false);
    assert.equal(nodes.get('schedule-empty').textContent, '今日のこれからの予定はありません');
    showPartial(unavailable, true);
    assert.equal(nodes.get('schedule-empty').hidden, false);
    showPartial({...partial, hub: {...partial.hub, updated_at: null}});
    assert.equal(visible('hub-update'), 'HUB更新 —');
  });

  await t.test('uses the weather source time and shows caution only when it is stale', () => {
    const at = '2026-12-11T12:31:00Z';
    for (const stale of [true, false]) {
      const sources = {weather: {source: 'status', at, stale}};
      showPartial({...partial, hub: {...partial.hub, sources}});
      assert.equal(visible('weather-update'), stale ? '天気取得 21:31 古い' : '天気取得 21:31');
      const update = nodes.get('weather-update').children;
      assert.equal(update[1].attrs.datetime, at);
      assert.equal(nodes.get('weather').children[0].attrs['aria-describedby'], update[1].attrs.id);
      assert.equal(update.filter(node => node.attrs?.class === 'sv-caution').length, Number(stale));
    }
  });
});

test('uses the available schedule height with no manual scrolling and keeps money units together', () => {
  const css = fs.readFileSync(path.join(__dirname, '../home/home-board.css'), 'utf8');
  assert.match(css, /\.schedule-body\s*\{[^}]*flex:\s*1;\s*min-height:\s*0/);
  assert.doesNotMatch(css, /\.(schedule-body|school-events)\s*\{[^}]*overflow-y:\s*(auto|scroll)/);
  assert.doesNotMatch(css, /\.briefs\s*\{[^}]*overflow-y:\s*(auto|scroll)/);
  assert.match(css, /\.wallet-amount\s*\{[^}]*white-space:\s*nowrap/);
});

test('TOP renders the new school fields and keeps the old high school feed in 部活', () => {
  function node(tag, attrs, ...content) {
    return {tag, attrs, children: content.flat(Infinity).filter(Boolean),
      classList: {toggle() {}},
      replaceChildren(...children) { this.children = children; },
      get textContent() { return this.children.map(child => child.textContent ?? child).join(''); }};
  }
  const context = {module: {exports: {}}, window: {SignageView: {h: node}}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../home/home-board.js'), 'utf8'), context);
  const {renderSchools} = context.module.exports;
  const container = node('div', {});
  const event = (title, fields = {}) => ({title, startTime: '', endTime: '', timeStatus: 'not_listed',
    status: 'planned', category: '', allDay: false, kind: '', ...fields});
  const date = '2026-12-14';
  const groups = [
    {type: 'elementary', name: '架空第一小学校', day: {label: '登校日', periods: '5', dismissal: '15:17'},
      events: [event('架空の作品展示')]},
    {type: 'high_school', name: '架空 第二高校', clubName: '架空部',
      school: {state: 'ready', events: []},
      club: {state: 'ready', events: [
        event('休み', {category: 'rest', timeStatus: 'undecided'}),
        event('架空の部活動', {status: 'off', timeStatus: 'specified', startTime: '16:12', endTime: '17:13'})
      ]}, events: [event('架空のミラー')]},
    {type: 'university', name: '架空第三大学', events: [
      event('架空の科目甲', {timeStatus: 'specified', startTime: '09:21', endTime: '10:22', status: 'cancelled', kind: '授業'}),
      event('架空の科目乙', {timeStatus: 'partial', endTime: '12:23', status: 'tentative', kind: '試験'}),
      event('架空の科目丙', {timeStatus: 'undecided'})
    ]}
  ];
  const next = [
    {...groups[0], day: {label: 'おやすみ', periods: ''}, events: []},
    {...groups[1], school: {state: 'unavailable', events: [event('架空の古い行事')]},
      club: {state: 'not_published', events: []}, events: []},
    {...groups[2], events: []}
  ];
  const schools = {days: [{date, which: 'today', state: 'ready', groups},
    {date: '2026-12-15', which: 'tomorrow', state: 'ready', groups: next}]};
  const render = () => {
    const lists = renderSchools(container, {date, schools});
    const sections = container.children.slice(1);
    assert.deepEqual(Array.from(lists, entry => sections.indexOf(entry.block)), [0, 0, 1, 1, 1, 1, 2, 2]);
    for (const {list, items} of lists) list.replaceChildren(...items);
    return container.children.slice(1).map(section => section.children);
  };

  const [elementary, high, university] = render();
  assert.deepEqual([elementary, high, university].map(([heading]) =>
    [heading.children[0], heading.children[1].tag, heading.children[1].textContent]), [
    ['小学校', 'small', '架空第一小学校'], ['高校', 'small', '架空 第二高校'], ['大学', 'small', '架空第三大学']
  ]);
  assert.deepEqual(elementary[1].children[0].children.map(item => item.textContent),
    ['登校日', '5校時', '下校 15:17', '架空の作品展示']);
  assert.doesNotMatch(elementary[2].textContent, /校時/);
  assert.deepEqual(high[1].children.map(section => section.textContent), ['学校予定なし', '部活 休み架空の部活動 休み']);
  assert.deepEqual(high[2].children.map(section => section.textContent), ['学校未取得', '部活未取得']);
  for (const rest of high[1].children[1].children[1].children) {
    assert.equal(rest.children[0].children.at(-1).attrs.class, 'school-tag is-off');
  }
  const classes = university[1].children[0].children;
  assert.deepEqual(classes.map(item => item.children.map(line => [line.attrs.class, line.textContent])), [
    [['school-time', '09:21〜10:22'], ['school-content', '架空の科目甲 休講']],
    [['school-time', '〜12:23'], ['school-content', '架空の科目乙 未定 試験']],
    [['school-time', '時刻未定'], ['school-content', '架空の科目丙']]
  ]);
  assert.equal(classes[0].children[1].children.at(-1).attrs.class, 'school-tag is-cancelled');
  assert.equal(classes[1].children[1].children.at(-1).attrs.class, 'school-tag');

  groups[0].day.periods = '短縮校時';
  groups[1].school.events = [event('架空の式典', {allDay: true, timeStatus: 'undecided'})];
  assert.equal(render()[0][1].children[0].children[1].textContent, '短縮校時');
  assert.equal(render()[1][1].children[0].textContent, '学校架空の式典');

  groups[1] = {type: 'high_school', name: '架空旧高校 架空旧部',
    events: [event('架空の旧部活動', {timeStatus: 'partial', endTime: '17:25'})]};
  const [heading, today] = render()[1];
  assert.equal(heading.children[1].textContent, '架空旧高校');
  assert.deepEqual(today.children.map(section => section.textContent), ['学校未取得', '部活〜17:25 架空の旧部活動']);
});

function schoolPagerHarness(blockItems, height, rowHeight = () => 1) {
  const idle = new Map();
  const listeners = new Map();
  const schoolCard = {addEventListener(type, callback) { listeners.set(type, callback); }};
  const indicator = {};
  const context = {
    module: {exports: {}},
    window: {
      addEventListener(type, callback) { listeners.set(type, callback); },
      document: {
        addEventListener(type, callback) { listeners.set(type, callback); },
        fonts: {ready: {then(callback) { listeners.set('fonts', callback); }}}
      },
      setTimeout(callback, delay) {
        const id = Symbol();
        idle.set(id, {callback, delay});
        return id;
      },
      clearTimeout(id) { idle.delete(id); }
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../home/home-board.js'), 'utf8'), context);
  const {createRemainingPager} = context.module.exports;
  const headings = ['小学校 架空第一小学校', '高校 架空第二高校', '大学 架空第三大学'];
  const blocks = blockItems.map((lists, index) => ({
    heading: headings[index],
    entries: lists.map(items => {
      const list = {children: [],
        parentElement: {classList: {contains: name => name === 'school-subsection' && index === 1}},
        appendChild(node) { this.children.push(node); },
        replaceChildren(...nodes) { this.children = nodes; }};
      return {list, items: items.map(textContent => ({textContent, cloneNode: () => ({textContent: ''})}))};
    })
  }));
  const entries = blocks.flatMap(block => block.entries.map(entry => ({...entry, block})));
  const body = {
    clientHeight: height,
    get scrollHeight() {
      return 1 + blocks.filter(block => !block.hidden).reduce((total, block) => total + 1 +
        block.entries.filter(({list}) => !list.parentElement.hidden).reduce((sum, {list}) =>
          sum + list.children.reduce((count, node) => count + rowHeight(node), 0), 0), 0);
    }
  };
  createRemainingPager({hidden: false}, body, indicator, {schoolCard})(null, entries);
  function advance() {
    assert.equal(idle.size, 1);
    const [[id, {callback}]] = idle;
    idle.delete(id);
    callback();
  }
  function visible() {
    return ['今日 / 明日', ...blocks.filter(block => !block.hidden).map(block => [
      block.heading,
      ...block.entries.flatMap(({list}) => list.children.map(node => node.textContent))
    ])];
  }
  return {blocks, body, indicator, listeners, idle, advance, visible};
}

test('TOP school pages pack whole schools in order and tap resets the timer', () => {
  const {blocks, body, indicator, listeners, idle, advance, visible} = schoolPagerHarness([
    [['架空の行事甲']], [['架空の行事乙'], ['架空の行事丙'], []], [['架空の行事丁']]
  ], 8);
  assert.equal(indicator.hidden, true);
  assert.equal(visible().length, 4);
  assert.equal(idle.size, 0);
  listeners.get('click')();
  assert.equal(idle.size, 0);

  body.clientHeight = 6;
  listeners.get('resize')();
  assert.equal(indicator.textContent, '1 / 2');
  assert.deepEqual(visible(), ['今日 / 明日', ['小学校 架空第一小学校', '架空の行事甲'],
    ['高校 架空第二高校', '架空の行事乙', '架空の行事丙']]);
  assert.deepEqual(blocks.map(block => block.hidden), [false, false, true]);
  assert.deepEqual(blocks[1].entries.map(({list}) => list.parentElement.hidden), [false, false, true]);
  assert.equal([...idle.values()][0].delay, 20_000);
  listeners.get('touchstart')();
  assert.equal(indicator.textContent, '1 / 2');
  assert.equal([...idle.values()][0].delay, 60_000);
  listeners.get('click')();
  assert.equal(indicator.textContent, '2 / 2');
  assert.deepEqual(visible(), ['今日 / 明日', ['大学 架空第三大学', '架空の行事丁']]);
  assert.deepEqual(blocks.map(block => block.hidden), [true, true, false]);
  assert.ok(blocks[1].entries.every(({list}) => list.parentElement.hidden));
  assert.deepEqual([...idle.values()].map(({delay}) => delay), [60_000]);
  advance();
  assert.equal(indicator.textContent, '1 / 2');
  assert.equal([...idle.values()][0].delay, 20_000);
  body.clientHeight = 8;
  listeners.get('fonts')();
  assert.equal(indicator.hidden, true);
  assert.equal(visible().length, 4);
  assert.equal(idle.size, 0);
});

test('an oversized school continues in list order with its heading and no empty pages', () => {
  const {blocks, body, indicator, advance, visible} = schoolPagerHarness([
    [[]], [['架空の今日甲', '架空の今日乙', '架空の今日丙'], ['架空の明日甲', '架空の明日乙']], [[]]
  ], 4);
  for (const [index, items] of [
    ['架空の今日甲', '架空の明日甲'], ['架空の今日乙', '架空の明日乙'], ['架空の今日丙']
  ].entries()) {
    assert.equal(indicator.textContent, `${index + 1} / 3`);
    assert.deepEqual(visible(), ['今日 / 明日', ['高校 架空第二高校', ...items]]);
    assert.deepEqual(blocks.map(block => block.hidden), [true, false, true]);
    assert.equal(blocks[1].entries[1].list.parentElement.hidden, index === 2);
    assert.ok(body.scrollHeight <= body.clientHeight);
    advance();
  }
  const empty = schoolPagerHarness([[[]], [[]], [[]]], 4);
  assert.equal(empty.indicator.hidden, true);
  assert.ok(empty.blocks.every(block => block.hidden));
  assert.equal(empty.idle.size, 0);
});

test('pages an oversized school row without dropping text or breaking a grapheme', () => {
  const segmenter = new Intl.Segmenter('ja');
  const {body, indicator, advance, visible} = schoolPagerHarness(
    [[['架空の予定👩‍🔬続きまで表示', '次の予定']]], 5,
    node => [...segmenter.segment(node.textContent)].length);
  const pages = [];
  const count = Number(indicator.textContent.split(' / ')[1]);
  for (let page = 1; page <= count; page++) {
    assert.equal(indicator.textContent, `${page} / ${count}`);
    assert.ok(body.scrollHeight <= body.clientHeight);
    const [days, [heading, ...items]] = visible();
    assert.equal(days, '今日 / 明日');
    assert.equal(heading, '小学校 架空第一小学校');
    pages.push(items.join(''));
    advance();
  }
  assert.deepEqual(pages, ['架空の', '予定👩‍🔬', '続きま', 'で表示', '次の予', '定']);
  assert.equal(indicator.textContent, `1 / ${count}`);
});

test('weather renders filled SVGs and Japanese labels without emoji text', () => {
  const h = (tag, attrs, ...content) => ({
    tag, attrs, children: content.flat(Infinity),
    get textContent() { return this.children.map(child => child.textContent ?? child).join(''); }
  });
  const context = {module: {exports: {}}, window: {SignageView: {h}, document: {createElementNS: svgElement}}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../home/home-board.js'), 'utf8'), context);
  const {renderWeatherCell} = context.module.exports;
  const render = (value, place = '宮前') => {
    const times = new Set();
    const cell = renderWeatherCell(value, place, times);
    assert.doesNotMatch(cell.textContent, /\p{Extended_Pictographic}|\uFE0F/u);
    return {cell, times};
  };
  const css = fs.readFileSync(path.join(__dirname, '../home/home-board.css'), 'utf8');
  const assertFilledIcon = svg => {
    assert.equal(svg.tag, 'svg');
    assert.equal(svg.attrs.role, 'img');
    assert.equal(svg.attrs.viewBox, '0 0 32 32');
    assert.ok(svg.children.length > 0);
    for (const shape of svg.children) {
      assert.match(shape.tag, /^(path|circle|ellipse)$/);
      assert.notEqual(shape.attrs.fill, 'none');
      assert.match(css, new RegExp(`\\.${shape.attrs.class}\\s*\\{\\s*fill:\\s*var\\(--weather-`));
    }
  };
  const iconsIn = node => node.children.flatMap(child => {
    if (child.attrs?.class === 'weather-fog') {
      const [icon, label] = child.children;
      assert.equal(label.attrs.class, 'weather-fog-label');
      assert.equal(label.attrs['aria-hidden'], 'true');
      assert.equal(label.textContent, '霧');
      return [icon];
    }
    return child.tag === 'svg' ? [child] : [];
  });
  const labels = node => iconsIn(node).map(svg => {
    assertFilledIcon(svg);
    assert.match(svg.attrs.class, /^weather-icon\b/);
    return svg.attrs['aria-label'];
  });
  const drawing = svg => svg.children.map(({tag, attrs}) => ({tag, attrs}));
  const cases = [
    ['⛈', '雷'], ['🌧', '雨'], ['❄', '雪'], ['🌫', '霧・もや'], ['☀', '晴れ'], ['🌤', '晴れ時々くもり'],
    ['☁', 'くもり'], ['❓', '不明'], ['🌦', '晴れ時々雨'], ['🌥', 'くもり時々晴れ'],
    ['⛅', '晴れ時々くもり'], ['🌨', '雪'], ['☃', '雪'], ['🌩', '雷'], ['🌞', '晴れ']
  ];
  for (const [emoji, label] of cases) {
    for (const variation of ['', '\uFE0F']) {
      const {cell, times} = render(`宮前 ${emoji}${variation} 8:09 8℃ / 8–10℃ ☔${variation}100%`);
      const [reading, lowHigh] = cell.children;
      assert.deepEqual(labels(reading), [label], emoji + variation);
      assert.equal(reading.textContent, emoji === '🌫' ? '宮前 霧 8℃' : '宮前  8℃');
      assert.equal(lowHigh.textContent, '8–10℃ 100%');
      const drop = lowHigh.children.at(-1);
      assert.equal(drop.attrs['aria-label'], '降水確率 100%');
      const [dropIcon] = drop.children;
      assertFilledIcon(dropIcon);
      assert.equal(dropIcon.attrs.class, 'weather-droplet');
      assert.equal(dropIcon.attrs['aria-label'], '降水確率');
      assert.ok(dropIcon.children.every(shape => !shape.attrs.class.startsWith('weather-cloud')));
      if (emoji === '🌧') {
        const [rainIcon] = iconsIn(reading);
        assert.ok(rainIcon.children.some(shape => shape.attrs.class === 'weather-cloud'));
        assert.notDeepEqual(drawing(rainIcon), drawing(dropIcon));
      }
      assert.deepEqual([...times], ['08:09']);
      assert.equal(cell.attrs['aria-describedby'], 'weather-at-08:09');
    }
  }
  for (const [condition, ...expected] of [
    ['晴れ時々曇り', '晴れ', 'くもり'], ['曇り一時雨', 'くもり', '雨'], ['雨のち雪', '雨', '雪'],
    ['霧 後 晴', '霧・もや', '晴れ'], ['くもり時々みぞれ', 'くもり', 'みぞれ'], ['もや', '霧・もや'], ['雷', '雷'],
    ['通信待ち', '不明']
  ]) {
    const {cell} = render(`${condition} 08:09 8℃ / 8–10℃ 降水 10％`);
    assert.deepEqual(labels(cell.children[0]), expected);
    assert.equal(cell.children[0].children.filter(node => node.attrs?.class === 'weather-connector').length, expected.length - 1);
    assert.equal(cell.children[1].children.at(-1).attrs['aria-label'], '降水確率 10%');
  }
  const {cell, times} = render('🌫️ 最高 10℃ ☔30% / 🌩 ☔');
  const [fallback] = cell.children;
  assert.deepEqual(labels(fallback), ['霧・もや', '雷']);
  assert.equal(fallback.children.filter(child => child.attrs?.class === 'weather-precipitation').length, 2);
  assert.match(fallback.textContent, /最高 10℃ 30%/);
  assert.equal(times.size, 0);
  const icons = ['宮前', '日比谷', '町田', '立川'].map(place =>
    iconsIn(render('🌫️ 08:09 8℃ / 8–10℃ 降水10%', place).cell.children[0])[0]);
  for (const icon of icons) assert.deepEqual(drawing(icon), drawing(icons[0]));
  assert.deepEqual(icons[0].children.filter(shape => /weather-(cloud|mist|mist-shade)$/.test(shape.attrs.class))
    .map(shape => shape.attrs.class), ['weather-cloud', 'weather-mist', 'weather-mist-shade']);
  const compounds = ['🌤', '🌥', '🌦'].map(condition =>
    iconsIn(render(`${condition} 08:09 8℃ / 8–10℃ 降水10%`).cell.children[0])[0]);
  assert.equal(new Set(compounds.map(icon => JSON.stringify(drawing(icon)))).size, 3);
});

test('uses three TOP cards and a common footer, with Paruru in the parent', () => {
  const html = fs.readFileSync(path.join(__dirname, '../home/index.html'), 'utf8');
  const cards = [...html.matchAll(/<section[^>]+class="home-panel home-card [^"]+"[^>]*aria-labelledby="([^"]+)"/g)];
  assert.deepEqual(cards.map(match => match[1]), ['schedule-title', 'school-title', 'life-title']);
  assert.doesNotMatch(html, /paruru/i);
  const weather = html.match(/<section[^>]*weather-panel[^>]*>([\s\S]*?)<\/section>/)[1];
  const life = html.match(/<section id="life"[^>]*>([\s\S]*?)<\/section>/)[1];
  const footer = html.match(/<\/section>\s*<footer class="home-updates">([\s\S]*?)<\/footer>/)[1];
  assert.doesNotMatch(weather, /weather-update|取得/);
  assert.doesNotMatch(life, /hub-update|status|<footer/);
  assert.match(footer, /id="weather-update"[\s\S]*id="climate-update"[\s\S]*id="hub-update"[\s\S]*ホーム更新.*id="status"/);

  const portal = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  assert.match(portal, /<img id="homeParuru" alt="" hidden>/);
  const style = portal.match(/#homeParuru\s*\{([^}]+)\}/)[1];
  assert.match(style, /pointer-events:\s*none\s*;/);
  assert.doesNotMatch(style, /opacity|filter|mix-blend|background|border/);
});
