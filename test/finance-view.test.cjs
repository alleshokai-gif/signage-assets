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
  addEventListener(name, callback) { this['on' + name] = callback; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  replaceChildren(...nodes) { this.nodes = nodes; }
  get rows() { return this.find('tr'); }
  get tHead() { return this.querySelector('thead'); }
  getBoundingClientRect() { return {height:this.tagName === 'div' ? 90 : 30}; }
  querySelector(selector) { return this.querySelectorAll(selector)[0]; }
  querySelectorAll(selector) {
    const match = node => selector.startsWith('.')
      ? (node.attributes?.class || '').split(' ').includes(selector.slice(1))
      : node.tagName === selector;
    return this.nodes.flatMap(node => [
      ...(match(node) ? [node] : []), ...(node.querySelectorAll?.(selector) || [])
    ]);
  }
  set textContent(value) { this.ownText = String(value); this.nodes = []; }
  get textContent() { return this.ownText + this.nodes.map(node => node.textContent).join(''); }
  find(tag) { return this.nodes.flatMap(node => [
    ...(node.tagName === tag ? [node] : []), ...node.find(tag)
  ]); }
}

function harness(page,{height = 760,storage} = {}) {
  const status = new Node('span');
  const content = new Node('div');
  const html = finance(page + '/index.html');
  const view = html.match(/data-finance-view="([^"]+)"/)[1];
  const board = {
    hidden:false,dataset:{financeView:view},querySelector:selector => selector === '.sv-status' ? status : content,
    querySelectorAll:selector => content.querySelectorAll(selector)
  };
  const document = {
    createElement:tag => {
      const node = new Node(tag);
      node.clientHeight = height;
      return node;
    },createElementNS:(_,tag) => new Node(tag),
    createTextNode:value => new Node('#text',value),querySelector:() => board
  };
  let options;
  const scheduled = new Map();
  let timer = 0;
  let onVisibilityChange;
  const window = {document,localStorage:storage,addEventListener() {},getComputedStyle:() => ({fontSize:'17px'}),
    MutationObserver:class {
      constructor(callback) { onVisibilityChange = callback; }
      observe(target,options) {
        assert.equal(target,board);
        assert.equal(options.attributeFilter.join(','),'hidden');
      }
    },
    setTimeout(fn,delay) { scheduled.set(++timer,{fn,delay}); return timer; },
    clearTimeout(id) { scheduled.delete(id); }};
  const context = vm.createContext({window, Date});
  vm.runInContext(code,context);
  window.SignageView.load = value => { options = value; };
  vm.runInContext(finance('finance.js'),context);
  return {status,content,html,options,window,scheduled,fixture:JSON.parse(finance(page + '/fixture.json')),
    setHidden(hidden) { board.hidden = hidden; onVisibilityChange?.(); }};
}

for (const page of pages) {
  test(page + ' loads a valid synthetic contract with a 24-hour cache', () => {
    const {options,fixture,html} = harness(page);
    assert.equal(options.view,'finance_' + page.replaceAll('-','_'));
    assert.equal(options.legacyUrl,undefined);
    assert.doesNotMatch(html,/data-legacy-url|datastudio\.google|lookerstudio\.google/);
    assert.equal(options.maxCacheAgeMs,86400000);
    assert.equal(options.validate(fixture,{now}),true);
    assert.equal(options.validate({...fixture,detail:'private'},{now}),false);
    assert.equal(options.validate(fixture,{now:new Date('2028-01-01T00:00:00+09:00')}),page === 'vendor-rank');
    assert.equal(options.validate(fixture,{now:new Date('2025-08-01T00:00:00+09:00')}),false);
    assert.equal(options.validate({}, {now}),false);
  });
  test(page + ' renders its data and applies the cache warning', () => {
    const {options,fixture,content,status} = harness(page);
    options.render(fixture,{source:'cache',warning:true,statusText:'11月30日 7:00 時点のデータ / 更新失敗'});
    assert.match(status.textContent,/更新失敗/);
    assert.equal(status.warning,true);
    assert.ok(content.find('h2').length > 0 || page === 'pickup' && content.find('select').length === 1);
    assert.ok(content.find('svg').length > 0 || content.find('tbody').length > 0);
    if (page === 'vendor-rank') {
      assert.equal(content.find('tr').length,32);
      assert.match(content.textContent,/サンプルマーケット/);
    }
    if (page === 'trend-yoy') {
      assert.ok(content.find('svg').length <= fixture.series.length);
      assert.match(content.textContent,/中分類.*2026年 計.*2025年 計.*前年差/);
    }
    if (page === 'trend-category') {
      assert.equal(content.find('svg').length,2);
      assert.equal(content.find('td').length,(fixture.months.length + 2) * fixture.series.length);
    }
    if (page === 'dashboard') {
      assert.equal(content.find('svg').length,2);
      assert.match(content.textContent,/年間着地見込み.*月別収支.*累計収支.*家族のおさいふ.*カード利用料の予算達成度.*直近利用3件/);
      assert.doesNotMatch(content.textContent,/支出カテゴリ順位|収入カテゴリ順位/);
      assert.equal(content.find('li').length,3);
      assert.equal(content.find('tr').length,16);
    }
    if (page === 'utility') assert.equal(content.find('svg').length,3);
    if (page === 'spend-rank') assert.equal(content.find('tr').length,fixture.items.length + 1);
    if (page === 'pickup') assert.equal(content.find('tr').length,11);
  });
}

test('dashboard uses a common zero and month axis with a dashed continuation and explicit gaps', () => {
  const {options,fixture,content} = harness('dashboard');
  const gap = fixture.months[1];
  Object.assign(gap,{income:null,expense:null,balance:null,incomeForecast:null,expenseForecast:null});
  options.render(fixture,{source:'fixture',statusText:'確認用'});
  const [monthly] = content.find('svg');
  assert.deepEqual(monthly.find('text').filter(label => /^\d+月$/.test(label.textContent))
    .map(label => label.textContent),Array.from({length:12},(_,i) => i + 1 + '月'));
  const zero = monthly.find('line').find(line => line.attributes.stroke === 'var(--sv-muted)' &&
    line.attributes.y1 === line.attributes.y2);
  const bars = monthly.find('rect');
  const income = bars.find(bar => bar.textContent.includes('2026-01 / 収入 実績'));
  const expense = bars.find(bar => bar.textContent.includes('2026-01 / 支出 実績'));
  assert.ok(+income.attributes.y < +zero.attributes.y1);
  assert.equal(expense.attributes.y,zero.attributes.y1);
  assert.equal(bars.filter(bar => bar.attributes['fill-opacity'] === '0.38').length,2);
  assert.ok(!bars.some(bar => bar.textContent.includes('2026-02')));
  assert.ok(monthly.find('title').some(label => label.textContent === '2026-02 / 欠測'));
  assert.ok(monthly.find('path').some(line => line.attributes['stroke-dasharray'] && line.attributes.d.includes('L')));
});

test('dashboard accepts older cached data and displays uncollected ledger values explicitly', () => {
  const {options,fixture,content} = harness('dashboard');
  const {wallet,cardBudget,recentCardUses,...cached} = fixture;
  assert.equal(options.validate(cached,{now}),true);
  assert.equal(options.validate({...fixture,wallet:{...wallet,AccountKey:'private'}},{now}),false);
  assert.equal(options.validate({...fixture,cardBudget:{...cardBudget,rate:-1}},{now}),false);
  assert.equal(options.validate({...fixture,recentCardUses:recentCardUses.map(item => ({...item,MsgId:'private'}))},{now}),false);
  assert.equal(options.validate({...fixture,recentCardUses:recentCardUses.map(({user,...item}) => item)},{now}),true);
  assert.equal(options.validate({...fixture,recentCardUses:[{...recentCardUses[0],user:42}]},{now}),false);
  options.render(cached,{source:'cache',statusText:'確認用'});
  assert.match(content.textContent,/家族のおさいふ未取得.*カード利用料の予算達成度未取得.*直近利用3件未取得/);
});

test('dashboard keeps monthly charts when ledgers are unavailable or have no records', () => {
  const {options,fixture,content} = harness('dashboard');
  for (const data of [
    {...fixture,wallet:null,cardBudget:null,recentCardUses:null},
    {...fixture,wallet:{balance:null,asOf:null},cardBudget:{...fixture.cardBudget,spent:0,rate:0},recentCardUses:[]}
  ]) {
    assert.equal(options.validate(data,{now}),true);
    options.render(data,{source:'live',statusText:'確認用',now});
    assert.equal(content.find('svg').length,2);
    assert.match(content.textContent,/家族のおさいふ未取得/);
    if (data.cardBudget) {
      assert.match(content.textContent,/当月利用 0円.*直近利用3件利用記録なし/);
    } else {
      assert.match(content.textContent,/当月利用 未取得.*直近利用3件未取得/);
    }
  }
});

test('cached budget is displayed only for the device current Tokyo month', () => {
  const {options,fixture,content} = harness('dashboard');
  const render = (data, time) => {
    const now = new Date(time);
    assert.equal(options.validate(data,{now}),true);
    options.render(data,{source:'cache',statusText:'確認用',now});
    assert.equal(content.find('svg').length,2);
    assert.equal(content.querySelector('.finance-dashboard-recent').find('li').length,3);
  };
  render(fixture,'2026-12-31T14:59:59Z');
  assert.match(content.textContent,/63%.*2026年12月.*当月利用 157,500円.*月予算 250,000円/);
  assert.ok(content.querySelector('.finance-dashboard-budget-track'));
  render(fixture,'2026-12-31T15:00:00Z');
  assert.match(content.textContent,/カード利用料の予算達成度未取得.*当月利用 未取得.*月予算 未取得/);
  assert.equal(content.querySelector('.finance-dashboard-budget-track'),undefined);
  const {month,...oldBudget} = fixture.cardBudget;
  render({...fixture,cardBudget:oldBudget},'2026-12-31T14:59:59Z');
  assert.match(content.textContent,/カード利用料の予算達成度未取得/);
  assert.equal(options.validate({...fixture,cardBudget:{...oldBudget,month:'2026-13'}},{now}),false);
});

test('dashboard uses the cardholder for a blank merchant and hides Tokyo midnight', () => {
  const {options,fixture,content} = harness('dashboard');
  assert.equal(options.validate(fixture,{now}),true);
  options.render(fixture,{source:'fixture',statusText:'確認用'});
  const items = content.querySelector('.finance-dashboard-recent').find('li');
  const labels = items.map(item => [item.querySelector('.finance-dashboard-merchant').textContent,
    item.querySelector('.finance-dashboard-meta').textContent]);
  assert.deepEqual(labels,[
    ['サンプルストア','2026/12/12 10:42 · 楽天 · 架空利用者A'],
    ['架空利用者B','2026/12/11 · 楽天'],
    ['テスト商店','2026/12/10 12:30 · オリコ']
  ]);
  delete fixture.recentCardUses[1].user;
  options.render(fixture,{source:'cache',statusText:'確認用'});
  assert.equal(content.querySelector('.finance-dashboard-recent').find('li')[1]
    .querySelector('.finance-dashboard-merchant').textContent,'—');
});

test('dashboard keeps one Popio image and labels the current JST budget first, then household risk', () => {
  const {options,fixture,content} = harness('dashboard');
  let firstImage;
  for (const [rate, month, risk, text, color] of [
    [1.01, '2026-12', '🟢', '予算オーバー', 'sv-negative'],
    [1, '2026-12', '🔴', '予算に注意', 'sv-caution'],
    [.8, '2026-12', '🟢', '予算に注意', 'sv-caution'],
    [.79, '2026-12', '🟡', 'ようすを見よう', 'sv-caution'],
    [1.01, '2026-11', '🟢', '順調', 'sv-positive'],
    [null, '2026-12', '🔴\uFE0F', '赤字に注意', 'sv-negative'],
    [null, '2026-12', '🟠', '', ''],
    [null, '2026-12', '', '', '']
  ]) {
    const data = {...fixture,cardBudget:{...fixture.cardBudget,month,rate},brief:{...fixture.brief,risk}};
    options.render(data,{source:'fixture',now});
    const popio = content.querySelector('.finance-dashboard-popio');
    const [image] = popio.querySelectorAll('img');
    assert.equal(popio.querySelectorAll('img').length,1);
    firstImage ??= image;
    assert.equal(image,firstImage);
    assert.equal(image.src,'../../assets/characters/popio/finance.png');
    assert.equal(image.attributes.alt,'ぽぴお');
    const label = popio.querySelector('.finance-dashboard-popio-label');
    assert.equal(label.textContent,text);
    assert.equal(label.hidden,!text);
    assert.equal(label.attributes.class,color ? 'finance-dashboard-popio-label ' + color : 'finance-dashboard-popio-label');
  }
  assert.match(finance('finance.css'),
    /\(prefers-reduced-motion: reduce\)[^{]*\{[^}]*\.finance-dashboard-popio\.is-visible \.is-entering\s*\{\s*animation: none/);
});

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
  const [recent,overview] = content.find('svg');
  assert.equal(recent.find('rect').length,24);
  assert.equal(overview.find('rect').length,fixture.months.filter(item => Number.isFinite(item.expense)).length);
  assert.match(overview.find('path')[0].attributes.d,/^M.+M/);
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
  assert.ok(category.content.find('rect').length <= 2 * 9 * category.fixture.months.length);
  assert.ok(category.content.find('td').some(node => node.textContent === '—'));
  assert.ok(category.content.find('rect').some(node => node.textContent.includes('0円')));

  const yoy = harness('trend-yoy');
  const points = yoy.fixture.series[0].points;
  points[1].actual = null;
  points[2].actual = 0;
  assert.equal(yoy.options.validate(yoy.fixture,{now}),true);
  yoy.options.render(yoy.fixture,{source:'fixture',statusText:'更新',warning:false});
  const yearLine = yoy.content.find('path').find(node => node.attributes.stroke === 'var(--sv-saturday)');
  assert.match(yearLine.attributes.d,/^M[^L]*M/);
  assert.ok(yoy.content.find('circle').some(node => node.textContent.includes(' / 2026 / 0円')));
});

test('groups earlier classifications on screen and rotates complete groups, including after touch', () => {
  const {options,fixture,content,scheduled} = harness('trend-yoy',{height:310});
  const example = fixture.series[0];
  fixture.series = Array.from({length:3},(_,i) => Array.from({length:2},(_,j) => ({
    ...example,category:'大分類' + i + ' / 中分類' + i + j
  }))).flat();
  assert.equal(options.validate(fixture,{now}),true);
  const render = () => options.render(fixture,{source:'fixture',statusText:'更新',warning:false});
  render();
  const pageContent = () => content.querySelector('.finance-page-body').nodes
    .filter(node => node.tagName === 'section').map(node => node.find('h2')[0].textContent);
  assert.deepEqual(pageContent(),['大分類0']);
  assert.match(content.textContent,/1 \/ 3/);
  const nextTimer = () => [...scheduled.values()][0];
  assert.ok(nextTimer().delay > 19000 && nextTimer().delay <= 20000);
  const region = content.find('section').find(node => node.attributes.class === 'finance-rotation');
  region.onpointerdown();
  assert.ok(nextTimer().delay > 59000 && nextTimer().delay <= 60000);
  render();
  assert.equal(scheduled.size,1);
  assert.ok(nextTimer().delay > 59000 && nextTimer().delay <= 60000);
  nextTimer().fn();
  assert.deepEqual(pageContent(),['大分類1']);
  assert.match(content.textContent,/2 \/ 3/);
});

for (const [page,height,counter] of [
  ['trend-yoy',310,'.finance-page-counter'],
  ['vendor-rank',152,'.finance-table-page-count']
]) {
  test(page + ' keeps its page during an error and resumes when shown', () => {
    const {options,fixture,content,scheduled,setHidden} = harness(page,{height});
    if (page === 'trend-yoy') {
      fixture.series = Array.from({length:5},(_,i) => ({...fixture.series[0],category:'大分類' + i + ' / 中分類'}));
    }
    options.render(fixture,{source:'live',statusText:'更新',warning:false,now});
    const position = () => content.querySelector(counter).textContent;
    const tick = () => {
      assert.equal(scheduled.size,1);
      const [[id,timer]] = scheduled;
      scheduled.delete(id);
      timer.fn();
    };
    assert.match(position(),/^1 \/ [2-9]/);
    const initial = position();
    setHidden(true);
    tick();
    assert.equal(position(),initial);
    assert.equal(scheduled.size,0);
    setHidden(false);
    assert.equal(position(),initial);
    tick();
    assert.match(position(),/^2 \/ /);
  });
}

test('retains the remaining category names and combines values while omitting the income graph', () => {
  const {options,fixture,content} = harness('trend-category');
  fixture.series = Array.from({length:10},(_,i) => ({
    category:i === 9 ? 'その他' : '分類' + i,
    points:fixture.months.map((_,j) => ({amount:j === 0 && i < 2 ? null : i + 1}))
  }));
  fixture.series.push({category:'収入',points:fixture.months.map(() => ({amount:0}))});
  options.render(fixture,{source:'fixture',statusText:'更新',warning:false});
  const [recent,overview] = content.find('svg');
  assert.match(content.textContent,/その他の内訳　分類1、分類0/);
  assert.ok(recent.find('rect').some(node => node.textContent.endsWith(' / その他（元分類） / 10円')));
  assert.ok(recent.find('rect').some(node => node.textContent.endsWith(' / その他 / 3円')));
  assert.ok(!recent.find('rect').some(node => node.textContent.startsWith(fixture.months[0] + ' / その他 / ')));
  assert.ok(!overview.find('rect').some(node => node.textContent.includes(' / 収入 / ')));
  assert.ok(content.find('td').some(node => node.textContent === '収入'));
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
  assert.equal(cells[4].textContent,'▲10円');
  assert.match(cells[4].attributes.class,/sv-negative/);
  assert.equal(cells[5].textContent,'—');
  assert.equal(cells[10].textContent,'▼10円');
  assert.match(cells[10].attributes.class,/sv-positive/);
});

test('shows the recent aggregate first and identifies the final monthly source period', () => {
  const {options,fixture,content} = harness('vendor-rank');
  const label = '架'.repeat(22) + '🛒長い支払先';
  fixture.month = fixture.rankings.monthly.at(-1).period = '2025-12';
  fixture.rankings.monthly.at(-1).rows[0] = [1,label,100,0.125];
  fixture.rankings.annual.at(-1).rows = [[15,'年間の架空支払先',0,null]];
  assert.equal(options.validate(fixture,{now}),true);
  options.render(fixture,{source:'cache',statusText:'更新',warning:false,now});
  const [totals,monthly] = content.querySelectorAll('.finance-table-pager');
  assert.match(content.textContent,/表の最終更新月: 2025年12月（以降未更新）/);
  assert.equal(totals.find('td')[1].textContent,fixture.rankings.recent[0][1]);
  assert.deepEqual(monthly.find('td').slice(0,4).map(cell => cell.textContent),['1',label,'100円','12.5%']);
  assert.equal(monthly.querySelector('.finance-vendor-name').attributes.title,label);
  const select = content.find('select')[0];
  select.value = 'annual';
  select.onchange();
  assert.deepEqual(content.find('td').slice(0,4).map(cell => cell.textContent),['15','年間の架空支払先','0円','—']);
});

test('advances all fitted table pages after 20 seconds and holds them for 60 seconds on touch', () => {
  const {options,fixture,content,scheduled} = harness('vendor-rank',{height:152});
  const render = () => options.render(fixture,{source:'fixture',statusText:'更新',warning:false,now});
  const counters = () => content.querySelectorAll('.finance-table-page-count').map(node => node.textContent);
  const tick = delay => {
    const [[id,timer]] = scheduled;
    assert.equal(timer.delay,delay);
    scheduled.delete(id);
    timer.fn();
  };
  render();
  assert.deepEqual(counters(),['1 / 3 ページ','1 / 5 ページ']);
  tick(20000);
  assert.deepEqual(counters(),['2 / 3 ページ','2 / 5 ページ']);
  content.onpointerdown({pointerType:'touch'});
  assert.equal(scheduled.size,1);
  assert.equal([...scheduled.values()][0].delay,60000);
  render();
  assert.equal([...scheduled.values()][0].delay,60000);
  assert.deepEqual(counters(),['2 / 3 ページ','2 / 5 ページ']);
  tick(60000);
  assert.deepEqual(counters(),['3 / 3 ページ','3 / 5 ページ']);
});

test('marks skipped cashflow months with their calendar range and a gap in the plot', () => {
  const {options,fixture,content} = harness('cashflow');
  fixture.months.unshift({month:'2020-01',operating:150,net:150});
  const lastMissing = fixture.months[1].month.replace(/-(\d\d)$/,(_,month) => '年' + (Number(month)-1) + '月');
  options.render(fixture,{source:'fixture',statusText:'更新',warning:false,now});
  content.find('button').find(button => button.textContent === '全期間').onclick();
  assert.ok(content.textContent.includes('網掛けは省略した欠測期間　2020年2月〜' + lastMissing));
  assert.match(content.find('path')[0].attributes.d,/^M[^L]*M/);
});

const cfRangeKey = 'signage-finance-cashflow-range-v1';
function cashflowHarness(settings) {
  const state = harness('cashflow',settings);
  const {content,fixture,options} = state;
  return {...state,
    render(data = fixture) { options.render(data,{source:'fixture',statusText:'更新',warning:false,now}); },
    button(label) { return content.find('button').find(node => node.textContent === label); },
    select(label) { return content.find('select').find(node => node.attributes['aria-label'] === label); },
    kpis() { return content.querySelector('.finance-cf-kpis').nodes.map(group => group.nodes.map(node => node.textContent)); },
    title() { return content.find('svg')[0].attributes['aria-label']; }
  };
}

function change(select,value) {
  select.value = value;
  select.onchange();
}

test('cashflow starts in the latest year and filters the plotted values, period and both detail views', () => {
  const cf = cashflowHarness();
  const {fixture,content} = cf;
  fixture.months[0].operating = 100000000;
  fixture.history.unshift({month:'2024-12',opening:10},{month:'2025-03',opening:30},
    {month:'2025-12',opening:55,ending:65},{month:'2026-01',opening:70});
  assert.equal(cf.options.validate(fixture,{now}),true);
  cf.render();
  assert.deepEqual(content.querySelector('.finance-cf-presets').find('button').map(node => node.textContent),
    ['2024年','2025年','2026年','全期間','期間指定']);
  assert.equal(cf.button('2026年').attributes['aria-pressed'],'true');
  assert.equal(content.querySelector('.finance-cf-dates').hidden,true);
  assert.equal(cf.title(),'月次キャッシュフロー · 2026年1月〜2026年11月');
  const svg = () => content.find('svg')[0];
  const axis = () => svg().find('text').filter(node => node.attributes['text-anchor'] === 'end').map(node => node.textContent);
  const yearAxis = axis();
  cf.button('全期間').onclick();
  assert.equal(cf.title(),'月次キャッシュフロー · 2024年12月〜2026年11月');
  assert.notDeepEqual(axis(),yearAxis);
  assert.equal(new Set(svg().find('title').map(node => node.textContent.split(' / ')[0])).size,fixture.months.length);
  assert.equal(cf.kpis().length,3);
  assert.equal(cf.kpis()[1][0],'2026年11月 期初資金');
  cf.button('2025年').onclick();
  assert.equal(cf.title(),'月次キャッシュフロー · 2025年1月〜2025年12月');
  assert.equal(content.find('svg')[1].attributes['aria-label'],'2025年12月の資金増減 · 管理対象銀行');
  assert.equal(content.find('td')[0].textContent,'55円');
  cf.button('期間指定').onclick();
  assert.equal(content.querySelector('.finance-cf-dates').hidden,false);
  assert.deepEqual(cf.select('開始年月').find('option').map(node => node.attributes.value),fixture.months.map(row => row.month));
  change(cf.select('開始年月'),'2025-03');
  change(cf.select('終了年月'),'2025-04');
  assert.equal(cf.title(),'月次キャッシュフロー · 2025年3月〜2025年4月');
  change(cf.select('表示'),'1');
  assert.deepEqual(content.find('tr').slice(1).map(row => row.find('td')[0].textContent),['2025-04','2025-03']);
  const display = cf.select('表示');
  cf.button('2026年').onclick();
  assert.equal(cf.select('表示'),display);
  assert.ok(content.find('tr').slice(1).every(row => row.find('td')[0].textContent.startsWith('2026-')));
  change(display,'2');
  assert.deepEqual(cf.select('資金増減の月').find('option').map(node => node.attributes.value),['2026-11','2026-01']);
});

test('cashflow totals measured net including zero, shades gaps and uses exact endpoint balances', () => {
  const cf = cashflowHarness();
  cf.fixture.months = [{month:'2026-07',net:150},{month:'2026-09',net:null},
    {month:'2026-10',net:0},{month:'2026-11',net:-20}];
  cf.fixture.history.unshift({month:'2026-06',opening:999},{month:'2026-07',opening:70});
  cf.fixture.history.at(-1).ending = 88;
  cf.render();
  assert.deepEqual(cf.kpis(),[['選択期間 分類済み純CF合計','130円','欠測2か月を除く'],
    ['2026年11月 分類済み純CF','-20円'],['2026年7月 期初資金','70円'],['2026年11月 期末資金','88円']]);
  assert.match(cf.content.textContent,/網掛けは省略した欠測期間　2026年8月/);
  assert.equal(cf.content.find('svg')[0].find('rect').length,2);
  cf.button('期間指定').onclick();
  assert.ok(!cf.select('開始年月').find('option').some(node => node.attributes.value === '2026-08'));
  change(cf.select('開始年月'),'2026-09');
  change(cf.select('終了年月'),'2026-09');
  assert.deepEqual(cf.kpis(),[['選択期間 分類済み純CF合計','未取得','欠測1か月を除く'],
    ['2026年9月 分類済み純CF','未取得'],['2026年9月 期初資金','未取得'],['2026年9月 期末資金','未取得']]);
  assert.match(cf.content.textContent,/この期間の資金増減はありません/);
  assert.equal(cf.content.find('svg').length,1);
});

test('cashflow uses legacy bridge steps only inside the selected range and never for range KPIs', () => {
  const cf = cashflowHarness();
  delete cf.fixture.history;
  cf.fixture.bridgeMonth = '2026-10';
  cf.render();
  assert.deepEqual(cf.kpis().slice(-2),[['2026年1月 期初資金','未取得'],['2026年11月 期末資金','未取得']]);
  assert.equal(cf.content.find('svg')[1].attributes['aria-label'],'2026年10月の資金増減 · 管理対象銀行');
  change(cf.select('表示'),'2');
  assert.deepEqual(cf.select('資金増減の月').find('option').map(node => node.attributes.value),['2026-10']);
  cf.button('2025年').onclick();
  assert.match(cf.content.textContent,/この期間の資金増減はありません/);
  assert.equal(cf.select('資金増減の月'),undefined);
});

test('cashflow saves the range and preserves the selected detail, page and touch pause on identical data', () => {
  const values = new Map();
  const storage = {getItem:key => values.get(key),setItem:(key,value) => values.set(key,value)};
  const cf = cashflowHarness({height:150,storage});
  cf.render();
  cf.button('2025年').onclick();
  assert.deepEqual(JSON.parse(values.get(cfRangeKey)),{mode:'year',year:2025});
  cf.button('全期間').onclick();
  assert.deepEqual(JSON.parse(values.get(cfRangeKey)),{mode:'all'});
  cf.button('期間指定').onclick();
  change(cf.select('終了年月'),'2026-03');
  change(cf.select('開始年月'),'2026-04');
  assert.equal(cf.select('終了年月').value,'2026-04');
  change(cf.select('終了年月'),'2025-09');
  assert.equal(cf.select('開始年月').value,'2025-09');
  change(cf.select('開始年月'),'2025-01');
  assert.deepEqual(JSON.parse(values.get(cfRangeKey)),{mode:'range',from:'2025-01',to:'2025-09'});
  const reload = cashflowHarness({storage});
  reload.render();
  assert.equal(reload.title(),'月次キャッシュフロー · 2025年1月〜2025年9月');
  change(cf.select('表示'),'1');
  cf.content.find('button').find(button => button.attributes['aria-label'] === '次のページ').onclick();
  const children = cf.content.nodes;
  const page = cf.content.querySelector('.finance-table-page-count');
  assert.match(page.textContent,/^2 \/ /);
  cf.render(structuredClone(cf.fixture));
  assert.equal(cf.content.nodes,children);
  assert.match(page.textContent,/^2 \/ /);
  assert.equal([...cf.scheduled.values()][0].delay,60000);
  cf.render({...cf.fixture,months:cf.fixture.months.map(row => ({...row,net:100}))});
  assert.equal(cf.title(),'月次キャッシュフロー · 2025年1月〜2025年9月');
});

test('cashflow falls back to the latest year for stale or malformed stored values', () => {
  for (const raw of ['{',{mode:'year',year:2020},{mode:'range',from:'2024-06',to:'2026-02'},
    {mode:'range',from:'2026-02',to:'2026-01'},{mode:'other'}]) {
    const cf = cashflowHarness({storage:{getItem:() => typeof raw === 'string' ? raw : JSON.stringify(raw)}});
    cf.render();
    assert.equal(cf.title(),'月次キャッシュフロー · 2026年1月〜2026年11月');
  }
});

test('cashflow remains selectable across storage exceptions and refreshes', () => {
  const denied = () => { throw new Error('storage denied'); };
  const cf = cashflowHarness({storage:{getItem:denied,setItem:denied}});
  cf.render();
  assert.equal(cf.button('2026年').attributes['aria-pressed'],'true');
  cf.button('2025年').onclick();
  cf.render({...cf.fixture,months:cf.fixture.months.map(row => ({...row,net:100}))});
  assert.equal(cf.title(),'月次キャッシュフロー · 2025年1月〜2025年12月');
});

test('cashflow all-period keeps the legacy bridge month and a restored choice stays pressed', () => {
  const cf = cashflowHarness({storage:{getItem:() => JSON.stringify({mode:'all',year:2025})}});
  cf.fixture.months = cf.fixture.months.filter(row => row.month !== '2026-11');
  cf.fixture.history.unshift({month:'2026-10',opening:40,ending:50});
  cf.render();
  assert.equal(cf.button('全期間').attributes['aria-pressed'],'true');
  assert.equal(cf.content.find('svg')[1].attributes['aria-label'],
    cf.fixture.bridgeMonth.replace(/^(\d{4})-0?(\d+)$/,'$1年$2月') + 'の資金増減 · 管理対象銀行');
});

test('shows pickup reasons, explicit source gaps and previous-month amounts', () => {
  const {options,fixture,content} = harness('pickup');
  assert.equal(options.validate(fixture,{now}),true);
  options.render(fixture,{source:'fixture',statusText:'更新',warning:false});
  assert.match(content.textContent,/表示確認用の架空の理由/);
  assert.match(content.textContent,/前月差 ▼2,300円/);
  assert.equal(content.find('td')[2].textContent,'43,000円');
  assert.equal(content.find('td')[3].textContent,'▲1,300円');
  assert.equal(content.find('td')[7].textContent,'—');
});

test('opens the utility invoice without dropping posted charges or metadata', () => {
  const {options,fixture,content} = harness('utility');
  options.render(fixture,{source:'fixture',statusText:'更新',warning:false});
  const view = content.find('select')[0];
  view.value = 'bills';
  view.onchange();
  const bill = content.find('select')[2];
  const last = fixture.bills.filter(item => item.month === fixture.months.at(-1));
  bill.value = String(last.findIndex(item => item.category === '電気'));
  bill.onchange();
  assert.ok(content.find('dd').some(node => node.textContent === 'サンプル電力'));
  assert.ok(content.find('dd').some(node => node.textContent === '2,300.25 円'));
});
