const assert = require('node:assert/strict');
const test = require('node:test');
const fixture = require('../climate/energy/fixture.json');
const {validate, dailyDisplay, hourlyInput, circuitRows, measurement, selfConsumption} = require('../climate/energy/energy-board.js');
const now = new Date(fixture.asOf);

test('power view validates its bounded JST windows, category names and freshness', () => {
  assert.equal(validate(fixture, {now}), true);
  assert.equal(validate(fixture, {now: new Date(+now + 25 * 3600000)}), false);
  for (const mutate of [
    data => { data.current.flowAt = null; },
    data => { data.current.pvW = '200'; },
    data => { data.current.categoriesW.freeText = 300; },
    data => { data.hourly[0].hour = data.hourly[1].hour; },
    data => { data.daily[0].date = '2026-12-01'; }
  ]) {
    const invalid = structuredClone(fixture);
    mutate(invalid);
    assert.equal(validate(invalid, {now}), false);
  }
});

test('circuit rows keep contract order and distinguish missing readings from measured zero', () => {
  const rows = circuitRows({ecocuteW: 0, livingW: 300, airconW: -100, unknownW: null});
  assert.deepEqual(rows.map(row => row.label), ['空調', '給湯', '台所', '書斎', '居室', '浴室', '寝室', '居間', '共用', 'その他']);
  assert.deepEqual(rows.map(row => row.reading), ['-100', '0', '—', '—', '—', '—', '—', '300', '—', '—']);
  assert.deepEqual(rows.map(row => row.width), [25, 0, 0, 0, 0, 0, 0, 75, 0, 0]);
  assert.equal(rows[7].start, 25);
  assert.ok(circuitRows({}).every(row => row.reading === '—' && row.width === 0));
});

test('daily self-consumption is absent when missing, zero generation or inconsistent', () => {
  assert.equal(selfConsumption({pvKWh: 8, sellKWh: 3}), 62.5);
  assert.equal(selfConsumption({pvKWh: 8, sellKWh: 8}), 0);
  assert.equal(selfConsumption({pvKWh: 0, sellKWh: 0}), null);
  assert.equal(selfConsumption({pvKWh: 8, sellKWh: null}), null);
  assert.equal(selfConsumption({pvKWh: 8, sellKWh: 9}), null);
  assert.deepEqual(dailyDisplay(fixture.daily[3]).cells, ['—', '—', '—', '—', '—']);
  assert.equal(dailyDisplay(fixture.daily[6]).cells[3], '0.00');
  assert.equal(dailyDisplay(fixture.daily[6]).dateClass, 'sv-saturday');
});

test('time series and independent freshness flags preserve missing and measured zero', () => {
  const input = hourlyInput(fixture.hourly);
  assert.equal(input.labels.length, 24);
  assert.deepEqual(input.series.map(item => item.name), ['発電', '消費', '買電', '売電']);
  assert.equal(input.series[0].values[5], null);
  assert.equal(input.series[0].values[9], 0);
  assert.equal(measurement(fixture.current.flowAt, now).stale, false);
  assert.equal(measurement('2026-12-12T07:30:00+09:00', now).stale, true);
  assert.deepEqual(measurement(null, now), {label: '計測時刻 —', stale: true});
});
