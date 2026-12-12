
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const fixture = require('../home/fixture.json');
const {validate, remainingRows, walletParts} = require('../home/home-board.js');

const now = new Date('2026-12-12T01:20:00Z');

test('accepts complete same-day data and rejects stale, future and malformed data', () => {
  assert.equal(validate(fixture, {now}), true);
  assert.equal(validate(fixture, {now: new Date('2026-12-12T15:00:00Z')}), false);
  for (const mutate of [
    copy => { copy.hub.updated_at = '2026-12-11T14:59:00Z'; },
    copy => { copy.hub.updated_at = '2026-12-12T01:21:00Z'; },
    copy => { delete copy.hub.weather_hibiya; },
    copy => { delete copy.hub.mode; },
    copy => { copy.hub.is_school_day = 'true'; },
    copy => { copy.board[0].start = '29:00'; },
    copy => { copy.board.shift(); },
    copy => { copy.board.push(copy.board[0]); },
    copy => { copy.board = Array.from({length: 101}, (_, i) => ({...copy.board[0], key: 'rest_' + i})); }
  ]) {
    const copy = structuredClone(fixture);
    mutate(copy);
    assert.equal(validate(copy, {now}), false);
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
  assert.equal(remainingRows(full.board).length, 15);
});

test('orders remaining events by time, ignores empty slots, and formats both wallet signals and units', () => {
  const rest = fixture.board.filter(row => row.key.startsWith('rest_'));
  assert.deepEqual(remainingRows([...rest.slice().reverse(), {...rest[0], value: '-'}]), rest);
  const parts = walletParts(fixture.hub.wallet_short);
  assert.deepEqual(parts.filter(part => part.signal).map(part => part.signal[0]), ['sv-caution', 'sv-positive']);
  assert.match(parts.map(part => part.text || '').join(''), /1,280円\/日.*2,400円\/日/);
  assert.deepEqual(walletParts('🔴 目安/日 500円')[1].signal, ['sv-negative', '赤']);
});

test('renders empty slots, holiday, school groups, and the common warning timestamp', () => {
  const nodes = new Map();
  const listeners = new Map();
  const board = {hidden: false};
  let pending;
  let render;
  let data;
  function h(tag, attrs, ...children) {
    return {tag, attrs, getBoundingClientRect: () => ({height: 30}), get textContent() {
      return children.flat(Infinity).map(item => item?.textContent ?? (item || '')).join('');
    }};
  }
  const window = {
    addEventListener(name, callback) { listeners.set(name, callback); },
    setTimeout(callback, delay) { pending = {callback, delay}; return pending; },
    clearTimeout(timer) { if (pending === timer) pending = undefined; },
    SignageView: {
      h,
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
        data.hub.garbage_short = null;
        data.hub.is_school_day = false;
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
          replaceChildren(...children) { this.children = children.filter(Boolean); },
          getBoundingClientRect: () => ({height: 65}),
          classList: {toggle: (name, enabled) => { nodes.get(id).warning = [name, enabled]; }}
        });
        return nodes.get(id);
      }
    }
  };
  const file = fs.readFileSync(path.join(__dirname, '../home/home-board.js'), 'utf8');
  vm.runInNewContext(file, {window});
  const visible = id => nodes.get(id).children.map(node => node.textContent ?? node).join('');
  assert.match(visible('focus'), /いま—/);
  assert.match(visible('focus'), /10:45〜11:15 · 開館後/);
  assert.match(visible('day-events'), /祝日 架空の祝日/);
  assert.equal(nodes.has('date-line'), false);
  assert.match(visible('weather'), /日比谷 —/);
  assert.equal(visible('weather').split('宮前').length, 2);
  assert.ok(visible('weather').includes('宮前 ' + fixture.hub.weather_miyamae));
  for (const key of ['weather_miyamae', 'weather_machida']) {
    assert.ok(visible('weather').includes(fixture.hub[key]));
  }
  assert.equal(visible('weather').split('立川').length, 2);
  assert.equal(visible('weather').split('町田').length, 2);
  assert.ok(visible('weather').includes(data.hub.weather_machida));
  assert.match(visible('weather'), /立川.*10:30 14℃ \/ 12–15℃ ☔20%/);
  assert.match(visible('briefs'), /ゴミ—/);
  assert.match(visible('school-days'), /今日.*合唱練習.*明日.*地域交流会/);
  assert.match(visible('briefs'), /学校日登校日なし今日：お休み.*校内イベント/s);
  assert.match(visible('hub-update'), /HUB 更新.*10:\d{2}:\d{2} · 朝/);
  assert.match(visible('briefs'), /●.*1,280円\/日.*●.*2,400円\/日/);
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
  listeners.get('resize')();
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
  render(data, {warning: false, statusText: '更新'});
  assert.equal(pending.delay, 60_000);
  pending.callback();
  assert.ok(titles.slice(4).every(title => visible('remaining').includes(title)));
  assert.equal(nodes.get('remaining-page').textContent, '3 / 3');
  pending.callback();
  assert.equal(nodes.get('remaining-page').textContent, '1 / 3');

  for (const row of data.board.filter(row => /^(now|next|later|rest_\d+)$/.test(row.key))) row.value = '-';
  render(data, {warning: false, statusText: '更新'});
  assert.equal(nodes.get('schedule-empty').hidden, true);
  data.board.find(row => row.key === 'allday').value = '-';
  render(data, {warning: false, statusText: '更新'});
  assert.equal(nodes.get('schedule-empty').hidden, false);
  assert.equal(nodes.get('focus').hidden, true);
  assert.equal(nodes.get('remaining-section').hidden, true);
  assert.equal(nodes.get('remaining-page').hidden, true);
  assert.equal(pending, undefined);
});
