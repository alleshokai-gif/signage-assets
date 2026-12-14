
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const fixture = require('../home/fixture.json');
const {validate, familyRows, personLabel, familyTime, walletParts, paruruPose} = require('../home/home-board.js');

const now = new Date('2026-12-12T01:20:00Z');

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

test('accepts complete same-day data and rejects stale, future and malformed data', () => {
  assert.equal(validate(fixture, {now}), true);
  assert.equal(validate(fixture, {now: new Date('2026-12-12T15:00:00Z')}), false);
  for (const mutate of [
    copy => { copy.hub.updated_at = '2026-12-11T14:59:00Z'; },
    copy => { copy.hub.updated_at = '2026-12-12T01:21:00Z'; },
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

test('renders independent family and school pages, warnings, and the parent pose message', () => {
  const nodes = new Map();
  const listeners = new Map();
  const poses = [];
  let checkPose;
  const amounts = [];
  const walletSegments = [];
  const board = {hidden: false};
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
      classList: {toggle: (name, enabled) => { node[name] = enabled; }},
      appendChild(item) { children.push(item); },
      replaceChildren(...items) { children = items; },
      get children() { return children.flat(Infinity).filter(Boolean); },
      get firstChild() { return children[0]; },
      getBoundingClientRect: () => ({height: 30}), get textContent() {
      return children.flat(Infinity).map(item => item?.textContent ?? (item || '')).join('');
    }};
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
      addEventListener(name, callback) { listeners.set(name, [...(listeners.get(name) || []), callback]); },
      querySelector(selector) {
        assert.equal(selector, '.sv-board');
        return board;
      },
      getElementById(id) {
        if (!nodes.has(id)) nodes.set(id, {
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
  const visible = id => nodes.get(id).children.map(node => node.textContent ?? node).join('');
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
  assert.match(visible('weather'), /宮前 ☀️ 9℃5–12℃ ☔10%/);
  assert.match(visible('weather'), /町田 ☁️ 8℃3–11℃ ☔20%/);
  assert.match(visible('weather'), /立川 ☁️ 14℃12–15℃ ☔20%/);
  assert.doesNotMatch(visible('weather'), /取得|10:30|11:05/);
  assert.equal(visible('weather-update'), '天気取得 10:30 / 11:05');
  assert.equal(visible('climate-update'), '室温/外気 測定 欠測 / 欠測');
  assert.equal(nodes.get('weather').children.length, 6);
  assert.deepEqual(window.document.getElementById('life').children, [nodes.get('briefs')]);
  assert.match(visible('weather'), /リビング 実測欠測 — g\/m³外気 実測欠測 — g\/m³$/);
  assert.match(visible('briefs'), /ゴミ—/);
  assert.match(visible('school-days'), /今日明日ひかり小学校登校日　下校 14:10.*予定なし高校.*13:00〜14:30 合奏の合わせ.*大学/);
  assert.match(visible('school-days'), /時刻未定 フィールド実習 中止 実習/);
  const schoolLabels = nodes.get('school-days').children.filter(node => node.tag === 'section')
    .map(node => node.children[0].textContent);
  assert.deepEqual(schoolLabels, ['ひかり小学校', '高校青空高校', '大学さざなみ大学']);
  assert.doesNotMatch(visible('school-days'), /合唱練習|地域交流会|別のページに表示/);
  assert.doesNotMatch(visible('briefs'), /学校日|登校日なし|校内イベント|合唱練習/);
  assert.match(visible('briefs'), /ひとこと🐧 /);
  assert.doesNotMatch(visible('briefs'), /今日のメッセージ|架空のメッセージ本文/);
  assert.equal(poses.at(-1), null);
  assert.equal(typeof checkPose, 'function');
  assert.match(visible('hub-update'), /HUB更新.*10:\d{2}:\d{2} · 朝/);
  assert.match(visible('briefs'), /●.*1,280円\/日.*●.*2,400円\/日/);
  assert.deepEqual(amounts, ['1,280円/日', '2,400円/日']);
  assert.deepEqual(walletSegments, ['💰 今日の目安：👛● 1,280円/日｜', '💳● 2,400円/日']);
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
  assert.match(visible('weather'), /立川 くもり　最高 15℃ \/ 最低 12℃　降水 20%/);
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
  assert.match(visible('school-days'), /今日明日.*おやすみ.*時刻未定 部活動 休み.*10:00〜11:00 英語の口頭試験 試験ほか 3 件/);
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
  for (const title of ['合奏の合わせ', '部活動 休み', 'フィールド実習', '英語の口頭試験', 'ほか 3 件']) {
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
    assert.deepEqual(sections.map(node => node.attrs['aria-label']), ['ひかり小学校', '高校', '大学']);
    assert.ok(sections.every(node => node.textContent.includes(expected)), state);
  }
  data.schools = {state: 'unavailable', days: []};
  showAt('14:59:59');
  assert.equal(visible('school-days').match(/取得できません/g).length, 6);
  delete data.schools;
  showAt('14:59:59');
  assert.equal(visible('school-days').match(/更新待ち/g).length, 6);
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
});

test('uses the available schedule height with no manual scrolling and keeps money units together', () => {
  const css = fs.readFileSync(path.join(__dirname, '../home/home-board.css'), 'utf8');
  assert.match(css, /\.schedule-body\s*\{[^}]*flex:\s*1;\s*min-height:\s*0/);
  assert.doesNotMatch(css, /\.(schedule-body|school-events)\s*\{[^}]*overflow-y:\s*(auto|scroll)/);
  assert.doesNotMatch(css, /\.briefs\s*\{[^}]*overflow-y:\s*(auto|scroll)/);
  assert.match(css, /\.wallet-amount\s*\{[^}]*white-space:\s*nowrap/);
});

test('pages an oversized school row without dropping text or breaking a grapheme', () => {
  const idle = new Map();
  const context = {
    module: {exports: {}},
    window: {
      addEventListener() {},
      document: {addEventListener() {}},
      setTimeout(callback, delay) {
        assert.equal(delay, 20_000);
        const id = Symbol();
        idle.set(id, callback);
        return id;
      },
      clearTimeout(id) { idle.delete(id); }
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../home/home-board.js'), 'utf8'), context);
  const {createRemainingPager} = context.module.exports;
  const item = {textContent: '架空の予定👩‍🔬続きまで表示', cloneNode: () => ({textContent: ''})};
  const list = {
    children: [],
    appendChild(node) { this.children.push(node); },
    replaceChildren(...nodes) { this.children = nodes; }
  };
  const indicator = {};
  const segmenter = new Intl.Segmenter('ja');
  const body = {
    clientHeight: 3,
    get scrollHeight() {
      return list.children.reduce((count, node) => count + [...segmenter.segment(node.textContent)].length, 0);
    }
  };
  createRemainingPager({hidden: false}, body, indicator, {splitLongItems: true})(
    null, [{list, items: [item, {...item, textContent: '次の予定'}]}]);

  const pages = [];
  const count = Number(indicator.textContent.split(' / ')[1]);
  for (let page = 1; page <= count; page++) {
    assert.equal(indicator.textContent, `${page} / ${count}`);
    assert.ok(body.scrollHeight <= body.clientHeight);
    pages.push(list.children.map(node => node.textContent).join(''));
    const [[id, advance]] = idle;
    idle.delete(id);
    advance();
  }
  assert.deepEqual(pages, ['架空の', '予定👩‍🔬', '続きま', 'で表示', '次の予', '定']);
  assert.equal(indicator.textContent, `1 / ${count}`);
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
