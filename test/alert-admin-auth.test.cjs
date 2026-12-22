const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {execFileSync} = require('node:child_process');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const script = read('admin/alert/alert.js');
const page = read('admin/alert/index.html');
const boundary = read('wi59-canary/assets/signage-boundary.js');
const RETIRED_KEY = ['SIGNAGE', 'API', 'TOKEN', 'PLACEHOLDER'].join('_');
const DEVICE_KEY = 'sg1_' + 'a'.repeat(43);

function load(respond, credential = DEVICE_KEY) {
  const calls = [];
  const stored = new Map(credential ? [['signage.scoped-key.v1', credential]] : []);
  const element = {addEventListener() {}, classList: {add() {}, toggle() {}}, value: '', textContent: ''};
  const context = vm.createContext({
    console: {log() {}, error() {}}, URL, URLSearchParams, AbortController, setTimeout, clearTimeout, confirm: () => true,
    crypto: require('node:crypto').webcrypto,
    location: {href: 'https://example.test/admin/alert/', protocol: 'https:', search: ''},
    localStorage: {getItem: k => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v), removeItem: k => stored.delete(k)},
    document: {readyState: 'loading', addEventListener() {}, getElementById: () => element, querySelector: () => null, querySelectorAll: () => []},
    addEventListener() {},
    fetch: async (url, options) => { calls.push({url, options}); return respond(); },
  });
  context.window = context;
  vm.runInContext(boundary, context);
  vm.runInContext(script, context);
  return {calls, clearDate: date => { element.value = date; return context.clearTodayAlerts(); }, callApi: values => context.callApi(new URLSearchParams(values))};
}
const json = value => () => ({ok: true, json: async () => value});

test('the retired shared key is absent from every tracked file', () => {
  const files = execFileSync('git', ['ls-files', '-z', '*.js', '*.html', '*.cjs', '*.md', '*.json'], {cwd: root, encoding: 'utf8'});
  const leaks = files.split('\0').filter(Boolean).filter(file => fs.existsSync(path.join(root, file)) && read(file).includes(RETIRED_KEY));
  assert.deepEqual(leaks, []);
});

test('every element the script requires exists in the page', () => {
  const ids = vm.runInNewContext(script.match(/const REQUIRED_DOM_IDS = (\[[\s\S]*?\]);/)[1]);
  for (const id of ids) assert.match(page, new RegExp(`id="${id}"`), id);
  assert.match(page, /wi59-canary\/assets\/signage-boundary\.js/);
});

test('requests carry the device credential in a POST body, never in the URL', async () => {
  const app = load(json({ok: true, alerts: []}));
  await app.callApi({action: 'listAlerts', date: '2026-12-22'});
  const [{url, options}] = app.calls;
  assert.equal(options.method, 'POST');
  assert.equal(new URL(url).search, '');
  const body = JSON.parse(options.body);
  assert.deepEqual([body.action, body.credential, 'token' in body], ['listAlerts', DEVICE_KEY, false]);
});

test('retrying the same timer reuses its operation ID', async () => {
  const app = load(json({ok: true, created: 1}));
  const timer = {action: 'setAlert', category: 'kitchen', mode: 'timer3', date: '2026-12-22', time: '', durationMin: '3', notify5min: 'false', target: '家族'};
  await app.callApi(timer);
  await app.callApi(timer);
  const ids = app.calls.map(call => JSON.parse(call.options.body).operationId);
  assert.match(ids[0], /^[a-f0-9-]{36}$/);
  assert.equal(ids[0], ids[1]);
});

test('an unregistered device sends nothing and is told where to register', async () => {
  const app = load(json({ok: true}), null);
  await assert.rejects(app.callApi({action: 'listAlerts', date: '2026-12-22'}), /まだ登録されていません/);
  assert.equal(app.calls.length, 0);
});

test('a rejected credential is reported in plain words', async () => {
  const app = load(json({ok: false, error: 'unauthorized', category: 'auth'}));
  await assert.rejects(app.callApi({action: 'listAlerts', date: '2026-12-22'}), /この端末では操作できません/);
});

for (const [cleared, reused] of [['2026-12-22', false], ['2026-12-23', true]]) {
  test(`clearing ${cleared} ${reused ? 'keeps' : 'resets'} the retry ID of a 2026-12-22 timer`, async () => {
    const app = load(json({ok: true, disabled: 1, alerts: []}));
    const timer = {action: 'setAlert', category: 'kitchen', mode: 'timer3', date: '2026-12-22', time: '', durationMin: '3', notify5min: 'false', target: '家族'};
    await app.callApi(timer);
    await app.clearDate(cleared);
    await app.callApi(timer);
    const bodies = app.calls.map(call => JSON.parse(call.options.body));
    assert.equal(bodies.find(body => body.action === 'clearAlerts').date, cleared);
    const ids = bodies.filter(body => body.action === 'setAlert').map(body => body.operationId);
    assert.equal(ids.length, 2);
    assert.equal(ids[0] === ids[1], reused);
  });
}

test('a server configuration fault is not reported as an unregistered device', async () => {
  const app = load(json({ok: false, error: 'key_configuration_unavailable', category: 'configuration'}));
  await assert.rejects(app.callApi({action: 'listAlerts', date: '2026-12-22'}), /サーバー側の設定/);
});
