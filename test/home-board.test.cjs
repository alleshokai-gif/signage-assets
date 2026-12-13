
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const fixture = require('../home/fixture.json');
const {validate, remainingRows, walletParts, paruruPose} = require('../home/home-board.js');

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
  const {message, ...legacy} = fixture;
  assert.equal(validate(legacy, {now}), true);
  assert.equal(validate({...legacy, message: null}, {now}), true);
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
  assert.equal(remainingRows(full.board).length, 15);
});

test('orders remaining events by time, ignores empty slots, and formats both wallet signals and units', () => {
  const rest = fixture.board.filter(row => row.key.startsWith('rest_'));
  assert.deepEqual(remainingRows([...rest.slice().reverse(), {...rest[0], value: '-'}]), rest);
  const parts = walletParts(fixture.hub.wallet_short);
  assert.deepEqual(parts.filter(part => part.signal).map(part => part.signal[0]), ['sv-caution', 'sv-positive']);
  assert.deepEqual(parts.flatMap(part => part.amount || []), ['1,280円/日', '2,400円/日']);
  assert.deepEqual(walletParts('0円/日 · 3,208円/日 · 10,000円').flatMap(part => part.amount || []),
    ['0円/日', '3,208円/日', '10,000円']);
  assert.deepEqual(walletParts('🔴 目安/日 500円')[1].signal, ['sv-negative', '赤']);
});

test('renders empty slots, holiday, school groups, and the common warning timestamp', () => {
  const nodes = new Map();
  const lifeClasses = new Set();
  const listeners = new Map();
  let frame;
  let scheduleText = [];
  let checkPose;
  const amounts = [];
  const walletSegments = [];
  const board = {hidden: false};
  let availableBriefHeight = 500;
  let pending;
  let render;
  let data;
  function h(tag, attrs, ...children) {
    const events = new Map();
    const node = {tag, attrs, hidden: 'hidden' in attrs, events, style: {},
      addEventListener: (type, callback) => { events.set(type, callback); },
      classList: {toggle: (name, enabled) => { node[name] = enabled; }},
      replaceChildren(...items) { children = items; },
      get firstChild() { return children[0]; },
      getBoundingClientRect: () => ({height: 30}), get textContent() {
      return children.flat(Infinity).map(item => item?.textContent ?? (item || '')).join('');
    }};
    if (attrs.class === 'schedule-paruru') {
      frame = node;
      node.getBoundingClientRect = () => ({height: 170, width: 100, top: 460, left: 550, right: 650});
    }
    if (attrs.class === 'wallet-amount') amounts.push(node.textContent);
    if (attrs.class === 'wallet-segment') walletSegments.push(node.textContent);
    if (attrs.id) nodes.set(attrs.id, node);
    return node;
  }
  const window = {
    addEventListener(name, callback) { listeners.set(name, [...(listeners.get(name) || []), callback]); },
    getComputedStyle() { return {fontSize: '22px'}; },
    setTimeout(callback, delay) { pending = {callback, delay}; return pending; },
    setInterval(callback, delay) { assert.equal(delay, 60_000); checkPose = callback; },
    clearTimeout(timer) { if (pending === timer) pending = undefined; },
    SignageView: {
      h,
      textRects: () => scheduleText,
      load(options) {
        assert.equal(options.view, 'home_board');
        assert.equal(options.maxCacheAgeMs, 24 * 60 * 60 * 1000);
        data = structuredClone(fixture);
        render = options.render;
        data.board.find(row => row.key === 'now').value = '-';
        Object.assign(data.board.find(row => row.key === 'next'), {sub: '開館後'});
        data.board.push({...data.board[0], key: 'holiday', title: '祝日', value: '架空の祝日'});
        data.board.find(row => row.key === 'trash').value = '-';
        data.hub.weather_hibiya = null;
        data.hub.weather_miyamae = '宮前 ' + fixture.hub.weather_miyamae;
        data.hub.weather_machida = fixture.hub.weather_machida + '（町田）';
        data.hub.weather_tachikawa = ' 立川：☁️ 10:30 14℃ / 12–15℃ ☔20%';
        data.hub.shimai_message = '🐧 ' + data.hub.shimai_message;
        data.hub.garbage_short = null;
        data.hub.is_school_day = false;
        data.message.text = '架空のメッセージ本文を最後まで表示します。\r\n \t\n'.repeat(6) + '末尾';
        options.render(data, {warning: true, statusText: '12月12日 10:15 時点のデータ / 更新失敗'});
      }
    },
    document: {
      addEventListener(name, callback) { listeners.set(name, callback); },
      querySelector(selector) {
        assert.equal(selector, '.sv-board');
        return board;
      },
      getElementById(id) {
        if (!nodes.has(id)) nodes.set(id, {
          appendChild(child) { this.child = child; },
          replaceChildren(...children) { this.children = children.filter(Boolean); },
          parentElement: {classList: {add: name => lifeClasses.add(name), remove: name => lifeClasses.delete(name)}},
          get clientHeight() { return availableBriefHeight + (lifeClasses.has('is-compact') ? 20 : 0); },
          get scrollHeight() { return (parseInt(nodes.get('home-message').style.fontSize, 10) || 22) * 20; },
          getBoundingClientRect: () => ({height: 65, top: 240, left: 30}),
          classList: {toggle: (name, enabled) => { nodes.get(id).warning = [name, enabled]; }}
        });
        return nodes.get(id);
      }
    }
  };
  const file = fs.readFileSync(path.join(__dirname, '../home/home-board.js'), 'utf8');
  vm.runInNewContext(file, {window, Date});
  const visible = id => nodes.get(id).children.map(node => node.textContent ?? node).join('');
  assert.match(visible('focus'), /いま—/);
  assert.match(visible('focus'), /10:45〜11:15 · 開館後/);
  assert.match(visible('day-events'), /祝日 架空の祝日/);
  assert.equal(nodes.has('date-line'), false);
  assert.match(visible('weather'), /日比谷 —/);
  assert.equal(visible('weather').split('宮前').length, 2);
  assert.equal(visible('weather').split('立川').length, 2);
  assert.equal(visible('weather').split('町田').length, 2);
  assert.match(visible('weather'), /宮前 ☀️ 9℃5–12℃ ☔10%/);
  assert.match(visible('weather'), /町田 ☁️ 8℃3–11℃ ☔20%/);
  assert.match(visible('weather'), /立川 ☁️ 14℃12–15℃ ☔20%/);
  assert.doesNotMatch(visible('weather'), /10:30/);
  assert.equal(visible('weather-update'), '取得10:30');
  assert.match(visible('briefs'), /ゴミ—/);
  assert.match(visible('school-days'), /今日.*合唱練習.*明日.*地域交流会/);
  assert.match(visible('briefs'), /学校日登校日なし 今日：お休み.*校内イベント/s);
  assert.match(visible('briefs'), /ひとこと🐧 /);
  const foldedMessage = '架空のメッセージ本文を最後まで表示します。 '.repeat(6) + '末尾';
  assert.ok(visible('briefs').includes('今日のメッセージ' + foldedMessage + ' 12/11 のメッセージ'));
  const message = nodes.get('home-message');
  assert.equal(message.style.fontSize, '');
  assert.equal(lifeClasses.has('is-compact'), false);
  availableBriefHeight = 420;
  listeners.get('resize').forEach(callback => callback());
  assert.equal(lifeClasses.has('is-compact'), true);
  assert.equal(message.style.fontSize, '');
  availableBriefHeight = 380;
  listeners.get('resize').forEach(callback => callback());
  assert.equal(message.style.fontSize, '20px');
  availableBriefHeight = 340;
  listeners.get('resize').forEach(callback => callback());
  assert.equal(message.style.fontSize, '18px');
  availableBriefHeight = 500;
  listeners.get('resize').forEach(callback => callback());
  assert.equal(message.style.fontSize, '');
  assert.equal(lifeClasses.has('is-compact'), false);
  assert.equal(frame.firstChild.firstChild, undefined);
  assert.equal(typeof checkPose, 'function');
  assert.match(visible('hub-update'), /HUB 更新.*10:\d{2}:\d{2} · 朝/);
  assert.match(visible('briefs'), /●.*1,280円\/日.*●.*2,400円\/日/);
  assert.deepEqual(amounts, ['1,280円/日', '2,400円/日']);
  assert.deepEqual(walletSegments, ['💰 今日の目安：👛● 1,280円/日｜', '💳● 2,400円/日']);
  assert.match(nodes.get('status').textContent, /10:15.*更新失敗/);
  assert.deepEqual(nodes.get('status').warning, ['sv-warning', true]);
  assert.equal(nodes.get('content').hidden, false);

  const titles = remainingRows(data.board).map(row => row.value);
  const remainingText = visible('remaining');
  assert.ok(titles.slice(0, 2).every(title => remainingText.includes(title)));
  assert.equal(nodes.get('remaining-page').textContent, '1 / 3');
  assert.equal(pending.delay, 20_000);
  board.hidden = true;
  pending.callback();
  listeners.get('resize').forEach(callback => callback());
  listeners.get('touchstart')();
  assert.equal(visible('remaining'), remainingText);
  assert.equal(nodes.get('remaining-page').textContent, '1 / 3');
  assert.equal(pending.delay, 20_000);
  board.hidden = false;
  pending.callback();
  assert.ok(titles.slice(2, 4).every(title => visible('remaining').includes(title)));
  assert.equal(nodes.get('remaining-page').textContent, '2 / 3');
  listeners.get('touchstart')();
  assert.equal(pending.delay, 60_000);
  data.message = {text: '今日の文', today: true, dateKey: 'D20261212'};
  data.hub.weather_tachikawa = 'くもり　最高 15℃ / 最低 12℃　降水 20%';
  render(data, {warning: false, statusText: '更新', now});
  assert.match(visible('weather'), /立川 くもり　最高 15℃ \/ 最低 12℃　降水 20%/);
  frame.firstChild.firstChild.events.get('load')();
  assert.equal(frame['is-visible'], false, 'a paginated schedule leaves no room');
  assert.match(visible('briefs'), /今日のメッセージ今日の文$/);
  assert.equal(pending.delay, 60_000);
  pending.callback();
  assert.ok(titles.slice(4).every(title => visible('remaining').includes(title)));
  assert.equal(nodes.get('remaining-page').textContent, '3 / 3');
  pending.callback();
  assert.equal(nodes.get('remaining-page').textContent, '1 / 3');

  for (const row of data.board.filter(row => /^(now|next|later|rest_\d+)$/.test(row.key))) row.value = '-';
  render(data, {warning: false, statusText: '更新', now});
  assert.equal(nodes.get('schedule-empty').hidden, true);
  data.board.find(row => row.key === 'allday').value = '-';
  data.message = null;
  render(data, {warning: false, statusText: '更新', now});
  assert.match(visible('briefs'), /今日のメッセージ—$/);
  assert.equal(nodes.get('schedule-empty').hidden, false);
  assert.equal(nodes.get('focus').hidden, true);
  assert.equal(nodes.get('remaining-section').hidden, true);
  assert.equal(nodes.get('remaining-page').hidden, true);
  assert.equal(pending, undefined);
  const image = frame.firstChild.firstChild;
  assert.equal(image.attrs.alt, 'ぱるる');
  assert.equal(image.src, '../assets/characters/paruru/bust_happy.png');
  assert.equal(frame['is-visible'], false);
  image.events.get('load')();
  assert.equal(frame['is-visible'], true);
  scheduleText = [{left: 75, right: 530, bottom: 500}];
  listeners.get('resize').forEach(callback => callback());
  assert.equal(frame['is-visible'], true, 'school text on the left has room');
  scheduleText[0].right = 580;
  listeners.get('resize').forEach(callback => callback());
  assert.equal(frame['is-visible'], false, 'text reaches the image area');
  scheduleText = [];
  listeners.get('resize').forEach(callback => callback());
  assert.equal(frame['is-visible'], true);
  image.events.get('error')();
  assert.equal(frame['is-visible'], false);
  render(data, {warning: true, statusText: '更新失敗', now});
  assert.equal(frame.firstChild.firstChild, undefined);
});

test('lets schedule and school rows take natural heights and keeps money units together', () => {
  const css = fs.readFileSync(path.join(__dirname, '../home/home-board.css'), 'utf8');
  assert.match(css, /\.remaining\s*\{[^}]*flex:\s*0 1 auto/);
  assert.doesNotMatch(css, /\.school-events\s*\{[^}]*margin-top:\s*auto/);
  assert.doesNotMatch(css, /\.schedule:not\(\.has-scheduled-events\) \.school-days\s*\{[^}]*grid-template-rows/);
  assert.doesNotMatch(css, /\.briefs\s*\{[^}]*overflow-y:\s*(auto|scroll)/);
  assert.match(css, /\.wallet-amount\s*\{[^}]*white-space:\s*nowrap/);
  assert.match(css, /\(prefers-reduced-motion: reduce\)[^{]*\{[^}]*\.schedule-paruru\.is-visible img\s*\{\s*animation: none/);
});
