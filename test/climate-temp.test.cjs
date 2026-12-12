const assert = require('node:assert/strict');
const test = require('node:test');
const fixture = require('../climate/temp/fixture.json');
const {validate, roomDisplay, chartInput, missingText} = require('../climate/temp/temp-board.js');
const now = new Date(fixture.asOf);

test('room snapshot validation enforces size, point order, reading types and freshness', () => {
  assert.equal(validate(fixture, {now}), true);
  assert.equal(validate({...fixture, context: undefined}, {now}), true);
  assert.equal(validate(fixture, {now: new Date(+now + 24 * 3600000 + 1)}), false);
  assert.equal(validate(fixture, {now: new Date(+now - 5 * 60000)}), false);
  for (const mutate of [
    data => data.rooms.push(data.rooms[0]),
    data => { data.rooms[0].humidityPct = ''; },
    data => { data.rooms[0].stale = true; },
    data => { data.history[0].points[0].t = data.history[0].points[1].t; },
    data => { delete data.range[0].minC; }
  ]) {
    const invalid = structuredClone(fixture);
    mutate(invalid);
    assert.equal(validate(invalid, {now}), false);
  }
});

test('room formatting keeps missing values, warning thresholds, age and units distinct', () => {
  const range = fixture.range[0];
  const room = fixture.rooms[0];
  assert.equal(roomDisplay({...room, tempC: 28}, range, now).tone, 'temp-hot');
  assert.equal(roomDisplay({...room, tempC: 18}, range, now).tone, '');
  assert.equal(roomDisplay({...room, tempC: 17.9}, range, now).tone, 'temp-cold');
  assert.equal(roomDisplay({...room, absHumidity: null}, range, now).absolute, '—');
  assert.equal(roomDisplay({...room, humidityPct: 0}, range, now).humidity, '0%');
  assert.equal(roomDisplay(room, range, new Date(Date.parse(room.at) + 7200000)).age, '2時間前');
});

test('both charts compare living room and outside on the same 48 time slots', () => {
  const data = {...fixture, history: [...fixture.history].reverse()};
  const temperature = chartInput(data, 'tempC');
  const humidity = chartInput(data, 'humidityPct');
  assert.equal(temperature.labels.length, 48);
  assert.deepEqual(temperature.labels, humidity.labels);
  assert.equal(temperature.labels[0], '08:30');
  assert.equal(temperature.labels.at(-1), '08:00');
  for (const [field, chart] of [['tempC', temperature], ['humidityPct', humidity]]) {
    assert.deepEqual(chart.series.map(({name}) => name), ['リビング', '外気']);
    for (const {name, values} of chart.series) {
      assert.deepEqual(values, fixture.history.find(item => item.room === name).points.map(point => point[field]));
    }
    assert.ok(chart.series[0].values.includes(null));
    assert.equal(missingText(chart.series), '線の途切れは欠測');
  }
});

test('an absent comparison room stays missing without substituting another sensor', () => {
  const data = {...fixture};
  for (const key of ['rooms', 'history', 'range']) {
    data[key] = fixture[key].filter(({room}) => room !== '外気');
  }
  assert.equal(validate(data, {now}), true);
  const chart = chartInput(data, 'tempC');
  assert.deepEqual(chart.series[1], {name: '外気', values: Array(48).fill(null)});
  assert.equal(missingText(chart.series), '外気 —（欠測） ／ 線の途切れは欠測');
});
