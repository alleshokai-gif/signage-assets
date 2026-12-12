'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {test} = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname,'..');
const pages = ['dashboard','cashflow','pickup','trend-total','trend-category','trend-yoy','utility','vendor-rank','spend-rank'];
const finance = name => fs.readFileSync(path.join(root,'finance',name),'utf8');
const code = ['assets/signage-view/client.js','assets/signage-view/chart.js',
  'finance/finance-charts.js'].map(name => fs.readFileSync(path.join(root,name),'utf8')).join('\n');
const now = new Date('2026-12-11T15:00:00Z');

class Node {
  constructor(tag, value = '') {
    this.tagName = tag;
    this.attributes = {};
    this.nodes = [];
    this.ownText = value;
    this.nodeType = tag === '#text' ? 3 : 1;
    this.clientWidth = 600;
    this.clientHeight = 250;
    this.classList = {toggle:(name, enabled) => { this.warning = enabled && name === 'sv-warning'; }};
  }
  appendChild(node) { this.nodes.push(node); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  replaceChildren(...nodes) { this.nodes = nodes; }
  set textContent(value) { this.ownText = String(value); this.nodes = []; }
  get textContent() { return this.ownText + this.nodes.map(node => node.textContent).join(''); }
  find(tag) { return this.nodes.flatMap(node => [
    ...(node.tagName === tag ? [node] : []), ...node.find(tag)
  ]); }
}

function harness(page) {
  const status = new Node('span');
  const content = new Node('div');
  const html = finance(page + '/index.html');
  const view = html.match(/data-finance-view="([^"]+)"/)[1];
  const legacyUrl = html.match(/data-legacy-url="([^"]+)"/)[1];
  const document = {
    createElement:tag => new Node(tag),createElementNS:(_,tag) => new Node(tag),
    createTextNode:value => new Node('#text',value),querySelector:() => ({
      dataset:{financeView:view,legacyUrl},querySelector:selector => selector === '.sv-status' ? status : content
    })
  };
  let options;
  const window = {document,addEventListener() {}};
  const context = vm.createContext({window, Date});
  vm.runInContext(code,context);
  window.SignageView.load = value => { options = value; };
  vm.runInContext(finance('finance.js'),context);
  return {status,content,options,window,fixture:JSON.parse(finance(page + '/fixture.json'))};
}

for (const page of pages) {
  test(page + ' loads a valid synthetic contract with a 24-hour cache and old Looker fallback', () => {
    const {options,fixture} = harness(page);
    assert.equal(options.view,'finance_' + page.replaceAll('-','_'));
    assert.match(options.legacyUrl,/^https:\/\/datastudio\.google\.com\/embed\/reporting\/[a-f0-9-]+\/page\//);
    assert.equal(options.maxCacheAgeMs,86400000);
    assert.equal(options.validate(fixture,{now}),true);
    assert.equal(options.validate({...fixture,detail:'private'},{now}),false);
    assert.equal(options.validate(fixture,{now:new Date('2028-01-01T00:00:00+09:00')}),false);
    assert.equal(options.validate(fixture,{now:new Date('2025-08-01T00:00:00+09:00')}),false);
    assert.equal(options.validate({}, {now}),false);
  });
  test(page + ' renders its data and applies the cache warning', () => {
    const {options,fixture,content,status} = harness(page);
    options.render(fixture,{source:'cache',warning:true,statusText:'11月30日 7:00 時点のデータ / 更新失敗'});
    assert.match(status.textContent,/更新失敗/);
    assert.equal(status.warning,true);
    assert.ok(content.find('h2').length > 0);
    assert.ok(content.find('svg').length > 0 || content.find('tbody').length > 0);
    if (page === 'vendor-rank') {
      assert.equal(content.find('tr').length,32);
      assert.match(content.textContent,/サンプルマーケット/);
    }
    if (page === 'trend-yoy') assert.equal(content.find('svg').length,8);
    if (page === 'trend-category') assert.equal(content.find('rect').length,99);
    if (page === 'utility') assert.equal(content.find('svg').length,3);
    if (page === 'spend-rank') assert.equal(content.find('tr').length,21);
    if (page === 'pickup') assert.equal(content.find('tr').length,11);
  });
}

test('formats yen, signed changes and missing values separately', () => {
  const {window:{SignageFinance:{amount,delta}}} = harness('dashboard');
  assert.equal(amount(1234567),'1,234,567円');
  assert.equal(amount(0),'0円');
  assert.equal(amount(undefined),'—');
  assert.equal(delta(-1250,amount),'▼1,250円');
  assert.equal(delta(110,amount),'▲110円');
});

test('retains a break in a moving-average line and rejects nonnumeric points', () => {
  const {options,fixture,content} = harness('trend-total');
  options.render(fixture,{source:'fixture',statusText:'更新 9:00',warning:false});
  assert.match(content.find('path')[0].attributes.d,/^M.+M/);
  fixture.months[0].expense='123';
  assert.equal(options.validate(fixture,{now}),false);
});

test('keeps signed stacks separate and breaks waterfall at missing movements', () => {
  const {window:{SignageFinanceChartMath:math},fixture} = harness('cashflow');
  const checked = value => JSON.parse(JSON.stringify(value));
  const columns = checked(math.columnSegments([
    {values:[20]},{values:[-5]},{values:[6]},{values:[-3]}
  ],1,true));
  assert.deepEqual(columns[0].map(({from,to}) => [from,to]),[[0,20],[0,-5],[20,26],[-5,-8]]);
  delete fixture.steps[2].amount;
  const waterfall = checked(math.waterfallSegments(fixture.steps));
  assert.deepEqual(waterfall[2],[]);
  assert.deepEqual(waterfall[5],[]);
  assert.deepEqual([waterfall[6][0].from,waterfall[6][0].to],[0,1916500]);
});

test('shows each waterfall label at widths where the chart normally skips labels', () => {
  const {window,fixture} = harness('cashflow');
  const host = new Node('div');
  host.clientWidth = 440;
  const labels = ['期首','生活','投資','財務','未分類','調整','期末'];
  window.SignageChart.financePlot(host,{title:'CF',labels,steps:fixture.steps,allLabels:true});
  assert.deepEqual(host.find('text').slice(-7).map(node => node.textContent),labels);
});

test('renders explicit nulls as missing while keeping measured zero', () => {
  const category = harness('trend-category');
  const empty = category.fixture.series[0].points.at(-2);
  empty.amount = null;
  category.fixture.series[1].points.at(-2).amount = 0;
  assert.equal(category.options.validate(category.fixture,{now}),true);
  category.options.render(category.fixture,{source:'fixture',statusText:'更新',warning:false});
  assert.equal(category.content.find('rect').length,98);
  assert.ok(category.content.find('rect').some(node => node.textContent.includes('0円')));

  const yoy = harness('trend-yoy');
  const points = yoy.fixture.series[0].points;
  points[1].actual = null;
  points[2].actual = 0;
  assert.equal(yoy.options.validate(yoy.fixture,{now}),true);
  yoy.options.render(yoy.fixture,{source:'fixture',statusText:'更新',warning:false});
  const yearLine = yoy.content.find('path')[0];
  assert.match(yearLine.attributes.d,/^M[^L]*M/);
  assert.ok(yoy.content.find('circle').some(node => node.textContent.includes(' / 2026 / 0円')));
});

test('colors spending increases red and decreases green and labels missing rates', () => {
  const {options,fixture,content} = harness('spend-rank');
  fixture.items[0].change = 10;
  fixture.items[0].changeRate = null;
  fixture.items[1].change = -10;
  assert.equal(options.validate(fixture,{now}),true);
  options.render(fixture,{source:'fixture',statusText:'更新',warning:false});
  assert.match(content.textContent,/▲ 支出増.*▼ 支出減/);
  const cells = content.find('td');
  assert.equal(cells[3].textContent,'▲10円');
  assert.match(cells[3].attributes.class,/sv-negative/);
  assert.equal(cells[4].textContent,'—');
  assert.equal(cells[8].textContent,'▼10円');
  assert.match(cells[8].attributes.class,/sv-positive/);
});

test('truncates cached vendor labels to 24 characters including the ellipsis', () => {
  const {options,fixture,content} = harness('vendor-rank');
  fixture.current[0].label = '架'.repeat(22) + '🛒' + '長い支払先';
  assert.equal(options.validate(fixture,{now}),true);
  options.render(fixture,{source:'cache',statusText:'更新',warning:false});
  assert.equal(content.find('td')[1].textContent,'架'.repeat(22) + '🛒…');
});
