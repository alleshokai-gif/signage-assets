const assert = require('node:assert/strict');
const test = require('node:test');
const fixture = require('../climate/temp/fixture.json');
const {validate, roomDisplay, chartInput} = require('../climate/temp/temp-board.js');
const now = new Date(fixture.asOf);

test('room snapshot validation enforces size, point order, reading types and freshness', () => {
  assert.equal(validate(fixture, {now}), true);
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
  const history = chartInput(fixture, 'tempC');
  assert.equal(history.labels.length, 48);
  assert.equal(history.series.length, 8);
  assert.equal(history.series[2].values[13], null);
});

test('humidity chart has one named series per room and keeps missing points as gaps', () => {
  const history = chartInput(fixture, 'humidityPct');
  assert.deepEqual(history.series.map(series => series.name), fixture.rooms.map(room => room.room));
  assert.deepEqual(history.series[2].values, fixture.history[2].points.map(point => point.humidityPct));
  assert.ok(history.series[2].values.includes(null));
});
