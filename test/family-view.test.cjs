'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const fixture = require('../family/fixture.json');
const now = new Date(fixture.date + 'T10:20:00+09:00');
const source = name => fs.readFileSync(path.join(__dirname,'..',name),'utf8');

class Element {
  constructor(tag, attributes = {}, children = []) {
    this.tag = tag;
    this.attributes = attributes;
    this.children = children.flat(Infinity).filter(Boolean);
    this.classList = {toggle: (name, on) => { this[name] = on; }};
  }
  setAttribute(name, value) { this.attributes[name] = value; }
  appendChild(child) { this.children.push(child); }
  replaceChildren(...children) { this.children = children; }
  getBoundingClientRect() { return {height: 1}; }
  get textContent() { return this.children.map(child => child.textContent ?? child).join(''); }
  set textContent(value) { this.children = [value]; }
  find(tag) {
    return this.children.flatMap(child => child instanceof Element
      ? [...(child.tag === tag ? [child] : []), ...child.find(tag)] : []);
  }
}

function harness(maximum = 100) {
  const html = source('family/index.html');
  const nodes = new Map([...html.matchAll(/<([a-z]+)[^>]* id="([^"]+)"/g)]
    .map(([, tag, id]) => [id, new Element(tag)]));
  const el = id => nodes.get(id);
  const board = new Element('main');
  const body = el('schedule-body');
  Object.defineProperties(body, {
    clientHeight: {get: () => maximum},
    scrollHeight: {get: () => Math.max(el('family-list').children.length,el('school-days').find('li').length)}
  });
  const timers = new Map();
  let sequence = 0;
  const loads = [];
  const window = {
    document: {
      currentScript: {hasAttribute: name => name === 'data-shared'},
      getElementById: el, querySelector: () => board, addEventListener() {}
    },
    SignageView: {
      h: (tag, attributes, ...children) => new Element(tag, attributes, children),
      load(options) { loads.push(options); }
    },
    addEventListener() {},
    setTimeout(callback, delay) { timers.set(++sequence,{callback,delay}); return sequence; },
    clearTimeout(id) { timers.delete(id); }
  };
  const context = vm.createContext({window,Date});
  vm.runInContext(source('home/home-board.js'),context);
  vm.runInContext(source('family/family.js'),context);
  assert.equal(loads.length,1);
  const [options] = loads;
  return {el,options,timers,render: (data, meta = {}) => options.render(data,{source:'fixture',now,...meta})};
}

test('family uses the shared read-only view, displaying every event and both school days in the morning', () => {
  const {el,options,render} = harness();
  assert.match(source('index.html'), /label:'家族予定', iconImg:'ICON_schoolTOP.png', url:withVersionParam_\('family\/'\)/);
  assert.equal(options.view,'home_board');
  assert.equal(options.maxCacheAgeMs,86400000);
  assert.equal(options.validate(fixture,{now}),true);
  assert.equal(options.validate(fixture,{now:new Date('2026-12-13T00:00:00+09:00')}),false);
  assert.equal(options.validate({...fixture,family:{...fixture.family,events:[{}]}},{now}),false);
  render(fixture);
  assert.equal(el('content').hidden,false);
  assert.equal(el('board-date').attributes.datetime,fixture.date);
  assert.match(el('board-date').textContent,/12月12日/);
  const family = el('family-list');
  assert.equal(family.children.length,fixture.family.count);
  for (const event of fixture.family.events) assert.ok(family.textContent.includes(event.title));
  assert.match(family.textContent,/あおい09:00〜09:30図書館へ本を返す 済/);
  assert.match(el('school-days').textContent,/今日明日ひかり小学校.*予定なし.*高校.*合奏の合わせ.*休み.*大学.*中止.*英語の口頭試験/);
  assert.equal(el('family-update').find('time')[0].attributes.datetime,fixture.family.fetchedAt);
  assert.equal(el('school-update').find('time')[0].attributes.datetime,fixture.schools.generatedAt);
  assert.equal(el('status').textContent,'サンプル');
});

test('family and school preserve missing, unpublished, stale, error and unavailable states', () => {
  const {el,render} = harness();
  const data = structuredClone(fixture);
  data.family.events = [];
  data.family.count = 0;
  data.schools.days[0].groups.pop();
  render(data);
  assert.match(el('family-state').textContent,/今日の予定はありません/);
  assert.match(el('school-days').textContent,/予定なし.*大学.*未取得/);
  data.family.truncated = true;
  render(data);
  assert.match(el('family-state').textContent,/一部の予定は未取得/);
  for (const [state, familyLabel, schoolLabel] of [
    ['not_published', /未公開/, /未公開/],
    ['error', /取得に失敗しました/, /取得に失敗しました/],
    ['unavailable', /取得できません/, /取得できません/]
  ]) {
    render({...data,family:{state},schools:{state,days:[]}});
    assert.match(el('family-state').textContent,familyLabel);
    assert.match(el('school-days').textContent,schoolLabel);
    assert.match(el('family-update').textContent,/未取得/);
    assert.match(el('school-update').textContent,/未取得/);
    assert.equal(el('family-list').children.length,0);
    assert.equal(el('school-days').find('li').length,0);
  }
  const schools = {...fixture.schools,days:fixture.schools.days.map(day => ({...day,state:'stale'}))};
  render({...fixture,family:{...fixture.family,state:'stale'},schools},
    {source:'cache',warning:true,statusText:'時点のデータ / 更新失敗'});
  assert.match(el('family-state').textContent,/更新遅れ 10:10/);
  assert.equal(el('family-list').children.length,fixture.family.count);
  assert.match(el('school-days').textContent,/古いデータ.*合奏の合わせ/);
  assert.match(el('status').textContent,/更新失敗/);
});

test('family pager cycles through the full day with the school summary kept on each fitting page', () => {
  const {el,timers,render} = harness(5);
  render(fixture);
  const list = el('family-list');
  const school = el('school-days').textContent;
  const total = Math.ceil(fixture.family.count / 5);
  const seen = [];
  const titles = () => list.find('span').filter(node => node.attributes.class === 'family-title')
    .map(node => node.textContent);
  const first = titles();
  for (let page = 1; page <= total; page++) {
    assert.equal(el('remaining-page').textContent,`${page} / ${total}`);
    assert.equal(el('school-days').textContent,school);
    assert.ok(titles().length <= 5);
    seen.push(...titles());
    const [[id, timer]] = timers;
    assert.equal(timer.delay,20_000);
    timers.delete(id);
    timer.callback();
  }
  assert.deepEqual(titles(),first);
  assert.deepEqual(seen.slice().sort(),fixture.family.events.map(event => event.title).sort());
});
