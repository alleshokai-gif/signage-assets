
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
    copy => { copy.hub.is_school_day = 'true'; },
    copy => { copy.board[0].start = '29:00'; },
    copy => { copy.board.shift(); },
    copy => { copy.board.push(copy.board[0]); },
    copy => { copy.board = Array(21).fill(copy.board[0]); }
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
  function h(tag, attrs, ...children) {
    return {tag, attrs, get textContent() {
      return children.flat(Infinity).map(item => item?.textContent ?? (item || '')).join('');
    }};
  }
  const window = {
    SignageView: {
      h,
      load(options) {
        assert.equal(options.view, 'home_board');
        assert.match(options.legacyUrl, /page\/p_7ie80j9qzd$/);
        assert.equal(options.maxCacheAgeMs, 24 * 60 * 60 * 1000);
        const data = structuredClone(fixture);
        data.board.find(row => row.key === 'now').value = '-';
        data.board.push({...data.board[0], key: 'holiday', title: '祝日', value: '架空の祝日'});
        data.board.find(row => row.key === 'trash').value = '-';
        data.hub.weather_hibiya = null;
        data.hub.garbage_short = null;
        data.hub.is_school_day = false;
        options.render(data, {warning: true, statusText: '12月12日 10:15 時点のデータ / 更新失敗'});
      }
    },
    document: {
      getElementById(id) {
        if (!nodes.has(id)) nodes.set(id, {
          replaceChildren(...children) { this.children = children.filter(Boolean); },
          classList: {toggle: (name, enabled) => { nodes.get(id).warning = [name, enabled]; }}
        });
        return nodes.get(id);
      }
    }
  };
  const file = fs.readFileSync(path.join(__dirname, '../home/home-board.js'), 'utf8');
  vm.runInNewContext(file, {window});
  const visible = id => nodes.get(id).children.map(node => node.textContent).join('');
  assert.match(visible('focus'), /いま予定なし/);
  assert.match(visible('date-line'), /祝日 架空の祝日/);
  assert.match(visible('weather'), /日比谷—/);
  assert.match(visible('briefs'), /ゴミ予定なし/);
  assert.match(visible('school-days'), /今日.*合唱練習.*明日.*地域交流会/);
  assert.deepEqual(nodes.get('school-summary').warning, ['sv-missing', true]);
  assert.match(visible('closing'), /●.*1,280円\/日.*●.*2,400円\/日/);
  assert.match(nodes.get('status').textContent, /10:15.*更新失敗/);
  assert.deepEqual(nodes.get('status').warning, ['sv-warning', true]);
  assert.equal(nodes.get('content').hidden, false);
});
