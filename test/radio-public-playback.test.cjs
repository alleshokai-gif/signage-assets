const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const boundaryStart = html.indexOf('/* Purpose-limited bearer key');
const boundary = html.slice(boundaryStart, html.indexOf('</script>', boundaryStart));
const playback = html.slice(html.indexOf('let __radioPlaybackActive'), html.indexOf('function localClock1830TestResultText_'));

function fixture(fetchPublic) {
  const played = [];
  const requests = [];
  const context = vm.createContext({
    AbortController, URL,
    GAS_API_URL: 'https://script.google.com/macros/s/test-deployment/exec',
    localStorage: {getItem: () => null},
    fetch: (url, init) => {
      requests.push([new URL(url), init]);
      return fetchPublic();
    },
    setTimeout: () => 1,
    clearTimeout: () => {},
    playRadioQueue: async (items, diag) => {
      for (const item of items) {
        played.push(item.key);
        diag.events.push({event:'play-start'}, {event:'play-ended'});
      }
      // Let a ready response complete during the opening cue.
      await new Promise(resolve => setImmediate(resolve));
      return {wavComplete:items.length, wavFailed:0, ttsComplete:0, ttsFailed:0};
    },
    radioDiagRequestId_: () => 'test-request',
    RADIO_DIAG_ALLOWED_REASONS_: ['clock_0655', 'clock_2100'],
    radioDiagNow_: () => 1,
    radioDiagSnapshot_: () => {},
    recordRadioQueueResult_: () => {},
    radioQueueOutcome_: () => { throw new Error('anonymous playback reached private queue'); },
    radioQueueErrorClass_: () => 'none',
  });
  vm.runInContext(boundary, context);
  vm.runInContext(playback, context);
  return {context, played, requests};
}

test('unconfigured playback completes locally when anonymous GET never responds', {timeout:1000}, async () => {
  const app = fixture(() => new Promise(() => {}));
  const result = await app.context.requestRadioItems('clock_0655');
  assert.equal(result.ok, true);
  assert.equal(result.requestOutcome, 'public_playback');
  assert.deepEqual(app.played, ['MORNING_SUMMARY', 'CLOSE_MORNING_SHORT']);
  assert.equal(app.requests.length, 1);
  const [[url, init]] = app.requests;
  assert.deepEqual(Object.fromEntries(url.searchParams), {action:'publicRadio', reason:'clock_0655'});
  assert.equal(init.credentials, 'omit');
  assert.equal(init.method, undefined);
  assert.equal(init.body, undefined);
});

test('an approved garbage cue ready during the opening plays before the night clock close', async () => {
  const app = fixture(async () => ({
    ok:true,
    json:async () => ({ok:true, type:'publicRadio', items:[{type:'wav', key:'GARBAGE_TOMORROW_BURN'}]}),
  }));
  const result = await app.context.requestRadioItems('clock_2100');
  assert.equal(result.ok, true);
  assert.deepEqual(app.played, ['NIGHT_SUMMARY', 'CLOSE_NIGHT_SHORT', 'GARBAGE_TOMORROW_BURN', 'NERO']);
});

test('anonymous response items outside the garbage allow-list cannot enter playback', async () => {
  const app = fixture(async () => ({
    ok:true,
    json:async () => ({ok:true, type:'publicRadio', items:[{type:'wav', key:'SCHOOL_GEAR_WEEKSTART'}]}),
  }));
  await app.context.requestRadioItems('clock_2100');
  assert.deepEqual(app.played, ['NIGHT_SUMMARY', 'CLOSE_NIGHT_SHORT', 'NERO']);
});
