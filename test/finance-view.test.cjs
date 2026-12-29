'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {test} = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname,'..');
const pages = ['dashboard','cashflow','pickup','utility','tuition','vendor-rank','spend-rank'];
const finance = name => fs.readFileSync(path.join(root,'finance',name),'utf8');
const code = ['assets/signage-view/client.js','assets/signage-view/chart.js',
  'finance/finance-charts.js'].map(name => fs.readFileSync(path.join(root,name),'utf8')).join('\n');
const now = new Date('2026-12-11T15:00:00Z');

function legacyVendors({month,current,overall,rankings}) {
  const {period,rows} = rankings.monthly.at(-1);
  const recent = rankings.all.rows;
  return {source:'legacy',month,window:'直近12か月',current,overall,rankings:{
    monthly:[{period,rows}],annual:rankings.annual.map(({period,rows}) => ({period,rows})),recent,all:rows
  }};
}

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
  const window = {document,localStorage:storage,addEventListener(name,callback) { this['on' + name] = callback; },
    getComputedStyle:() => ({fontSize:'17px'}),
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
    assert.equal(options.validate(fixture,{now:new Date('2028-01-01T00:00:00+09:00')}),['vendor-rank','tuition'].includes(page));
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
      assert.match(content.textContent,/スーパー.*架空こもれびマート/);
    }
    if (page === 'dashboard') {
      assert.equal(content.find('svg').length,2);
      assert.match(content.textContent,/年間着地見込み.*月別収支.*累計収支.*家族のおさいふ.*カード予算.*直近利用3件/);
      assert.doesNotMatch(content.textContent,/支出カテゴリ順位|収入カテゴリ順位/);
      assert.equal(content.find('li').length,3);
      assert.equal(content.find('tr').length,16);
    }
    if (page === 'utility') assert.equal(content.find('svg').length,1);
    if (page === 'spend-rank') assert.equal(content.find('tr').length,fixture.months.at(-1).items.length + 1);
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
  assert.match(content.textContent,/家族のおさいふ未取得.*カード予算未取得.*直近利用3件未取得/);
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
  assert.match(content.textContent,/カード予算未取得.*当月利用 未取得.*月予算 未取得/);
  assert.equal(content.querySelector('.finance-dashboard-budget-track'),undefined);
  const {month,...oldBudget} = fixture.cardBudget;
  render({...fixture,cardBudget:oldBudget},'2026-12-31T14:59:59Z');
  assert.match(content.textContent,/カード予算未取得/);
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

test('wallet budget displays spending separately from balance and handles all publication states', () => {
  const {options,fixture,content} = harness('dashboard');
  const good = fixture.wallet.budget;
  const render = (budget,time = now) => {
    fixture.wallet.budget = budget;
    assert.equal(options.validate(fixture,{now:time}),true);
    options.render(fixture,{source:'cache',now:time});
    return content.querySelector('.finance-wallet-budget');
  };
  let wallet = render(good);
  assert.match(wallet.textContent,/おさいふ予算.*集計済み.*予算 80,000円.*使用 38,000円.*残り 42,000円.*既定の週予算を含む/);
  assert.doesNotMatch(wallet.textContent,/18,750/);
  assert.equal(wallet.querySelector('.finance-wallet-budget-track').nodes[0].attributes.style,'width:47.5%');
  wallet = render({...good,used:90000,remaining:-10000,over:true,ratio:1.125,sources:{calendar:5,default:0,none:0}});
  assert.match(wallet.textContent,/予算超過.*超過 10,000円/);
  assert.doesNotMatch(wallet.textContent,/残り/);
  assert.equal(wallet.querySelector('.finance-wallet-budget-track').nodes[0].attributes.style,'width:100%');
  assert.doesNotMatch(wallet.textContent,/既定の週予算/);
  for (const [state,status] of [
    ['unset','予算未設定'], ['stale','予算が更新されていません'], ['error','予算の計算に失敗しました'],
    ['not_published','毎朝8時の家計LINE送信時に更新（未更新）'], ['unavailable','予算を取得できません'],
    [undefined,'予算を取得できません']
  ]) {
    wallet = render(state === undefined ? undefined : {state});
    assert.ok(wallet.textContent.includes(status));
    assert.equal(wallet.querySelector('.finance-wallet-budget-track'),undefined);
    assert.doesNotMatch(wallet.textContent,/予算 80,000円|使用 38,000円/);
  }
  const computedAt = '2026-12-11T23:00:00Z';
  assert.match(render({state:'stale',computedAt}).textContent,/予算が更新されていません（前回 12\/12）/);
  wallet = render({...good,computedAt},new Date('2026-12-31T15:00:00Z'));
  assert.match(wallet.textContent,/予算が更新されていません（前回 12\/12）/);
  assert.equal(wallet.querySelector('.finance-wallet-budget-track'),undefined);
  fixture.wallet.budget = {...good,used:'38000'};
  assert.equal(options.validate(fixture,{now}),false);
  // Calendar-sourced budget (HUB reads the weekly 「家計/週予算」 events).
  const week = (start,state,weekly = 1000) => ({start,end:start,days:7,weekly:state === 'ok' ? weekly : null,state});
  const weeks = [week('2026-11-29T15:00:00.000Z','ok'), week('2026-12-06T15:00:00.000Z','ok')];
  wallet = render({...good,source:'calendar',weeks,sources:{calendar:2,default:0,none:0}});
  assert.match(wallet.textContent,/集計済み.*カレンダーの週予算から算出/);
  assert.doesNotMatch(wallet.textContent,/重複|未登録/);
  wallet = render({state:'missing_week',source:'calendar',month:good.month,used:good.used,
    weeks:[weeks[0],week('2026-12-06T15:00:00.000Z','missing')],sources:{calendar:1,default:0,none:1}});
  assert.match(wallet.textContent,/週予算の予定がない週があります.*12\/7〜の週 未登録/);
  assert.equal(wallet.querySelector('.finance-wallet-budget-track'),undefined);
  wallet = render({state:'conflict',source:'calendar',weeks:[week('2026-11-29T15:00:00.000Z','conflict')],
    sources:{calendar:0,default:0,none:1}});
  assert.match(wallet.textContent,/週予算の予定が重複している週があります.*11\/30〜の週 重複/);
  fixture.wallet.budget = {...good,source:'other'};
  assert.equal(options.validate(fixture,{now}),false);
});

function testStorage() {
  const values = new Map();
  return {getItem:key => values.get(key) ?? null,setItem:(key,value) => values.set(key,value)};
}

test('utility groups monthly stacks by year and preserves the selected year across reload', () => {
  const storage = testStorage();
  const {options,fixture,content} = harness('utility',{storage});
  Object.assign(fixture,{
    months:['2025-02','2025-04','2026-01','2026-02','2026-03','2026-12'],
    series:[
      {category:'ガス',unit:'m³',points:[{amount:4000},{},{amount:6000},{},{amount:7000},{}]},
      {category:'水道',unit:'m³',points:[{amount:5000},{amount:5000},{},{amount:6000},{},{}]},
      {category:'電気',unit:'kWh',points:[{amount:8000},{},{amount:9000},{amount:10000},{amount:0},{}]}
    ],bills:[]
  });
  assert.equal(options.validate(fixture,{now}),true);
  options.render(fixture,{source:'fixture',now});
  assert.equal(content.find('svg').length,1);
  const [chart] = content.find('svg');
  const monthTexts = chart.find('text').map(item => item.ownText).filter(value => /^\d+月$/.test(value));
  assert.deepEqual(monthTexts,Array.from({length:12},(_,i) => i+1 + '月'));
  assert.match(content.querySelector('.finance-legend').textContent,/2026年 電気.*2026年 ガス.*2025年 電気.*2025年 ガス/);
  assert.match(content.textContent,/水道は隔月請求/);
  const bills = chart.find('rect').filter(node => node.attributes.role === 'img' && node.attributes.fill !== 'transparent');
  assert.deepEqual(bills.map(node => node.textContent.split(' / ').slice(0,3).join(' / ')),[
    '2026-01 / 電気 / 9,000円','2026-01 / ガス / 6,000円',
    '2026-02 / 電気 / 10,000円','2026-02 / 水道 / 6,000円',
    '2025-02 / 電気 / 8,000円','2025-02 / 水道 / 5,000円','2025-02 / ガス / 4,000円',
    '2026-03 / ガス / 7,000円','2025-04 / 水道 / 5,000円'
  ]);
  assert.equal(bills[0].attributes.x,bills[1].attributes.x);
  assert.ok(+bills[1].attributes.y < +bills[0].attributes.y);
  assert.equal(bills[2].attributes.x,bills[3].attributes.x);
  assert.ok(+bills[4].attributes.x > +bills[2].attributes.x);
  assert.equal(bills[4].attributes.x,bills[5].attributes.x);
  assert.equal(bills[4].attributes.x,bills[6].attributes.x);
  assert.equal(bills[2].attributes.fill,'#236aa0');
  assert.equal(bills[4].attributes.fill,'#a9c6dc');
  assert.match(bills[0].attributes['aria-label'],/2026-01.*水道 請求なし/);
  assert.match(bills[3].attributes['aria-label'],/2026-02.*ガス 記録なし/);
  assert.match(bills[7].attributes['aria-label'],/電気 0円/);
  assert.equal(chart.find('text').filter(node => node.find('title')[0]?.textContent.endsWith('/ 未取得')).length,9);
  const year = content.find('select').find(node => node.attributes['aria-label'] === '対象年');
  year.value = '2025';
  year.onchange();
  assert.match(content.textContent,/2025年 電気.*2024年 電気/);
  const restarted = harness('utility',{storage});
  restarted.options.render(fixture,{source:'fixture',now});
  assert.match(restarted.content.textContent,/2025年 電気.*2024年 電気/);
  const tableMode = content.find('select').find(node => node.attributes['aria-label'] === '表示');
  tableMode.value = 'table';
  tableMode.onchange();
  assert.match(content.textContent,/金額使用量単価/);
});

test('utility omits gas from the legend when both years lack gas amounts and dates the last record', () => {
  const {options,fixture,content} = harness('utility');
  Object.assign(fixture,{
    months:['2022-02','2025-04','2026-01'],
    series:[
      {category:'ガス',unit:'m³',points:[{amount:3200},{},{}]},
      {category:'水道',unit:'m³',points:[{},{amount:5500},{}]},
      {category:'電気',unit:'kWh',points:[{},{amount:8300},{amount:9900}]}
    ],bills:[]
  });
  options.render(fixture,{source:'fixture',now});
  assert.doesNotMatch(content.querySelector('.finance-legend').textContent,/ガス/);
  assert.match(content.querySelector('.finance-source-note').textContent,/ガス：2022年2月以降の記録なし/);
  assert.ok(content.find('rect').some(node => node.attributes['aria-label']?.includes('ガス 記録なし')));
});

test('utility ignores empty months in the following calendar year when picking the default', () => {
  const {options,fixture,content} = harness('utility');
  fixture.months.push('2027-01');
  for (const group of fixture.series) group.points.push({});
  const now = new Date('2027-01-15T00:00:00+09:00');
  assert.equal(options.validate(fixture,{now}),true);
  options.render(fixture,{source:'fixture',now});
  const picker = content.find('select').find(node => node.attributes['aria-label'] === '対象年');
  assert.equal(picker.value,'2026');
  assert.ok(!picker.find('option').some(option => option.attributes.value === '2027'));
});

test('utility can chart an old payload without individual bills and still shows usage and unit price', () => {
  const {options,fixture,content} = harness('utility');
  delete fixture.bills;
  assert.equal(options.validate(fixture,{now}),true);
  options.render(fixture,{source:'cache',now});
  assert.equal(content.find('svg').length,1);
  const mode = content.find('select').find(node => node.attributes['aria-label'] === '表示');
  assert.deepEqual(mode.find('option').map(node => node.attributes.value),['trend','table']);
  mode.value = 'table';
  mode.onchange();
  assert.match(content.textContent,/金額使用量単価/);
  assert.match(content.textContent,/kWh/);
});

test('tuition uses Apr–Mar for 年度, keeps Jan–Dec separate, and marks future months', () => {
  const storage = testStorage();
  const {options,fixture,content} = harness('tuition',{storage});
  options.render(fixture,{source:'fixture',now});
  assert.match(content.textContent,/2026年度の月別学費/);
  let cards = content.querySelectorAll('.finance-tuition-card').map(node => node.textContent);
  // In-progress period: compared with the same months (Apr–Nov) of the previous 年度.
  assert.match(cards[0],/架空A270,000円前年同期 200,000円差 ▲70,000円構成比 35.5%/);
  assert.match(cards[4],/4人合計760,000円前年同期 560,000円差 ▲200,000円/);
  assert.match(content.textContent,/学費以外の教育費（共通・未分類） 30,000円教育費還付 20,000円/);
  const svg = content.find('svg')[0];
  assert.ok(svg.find('text').some(node => node.textContent.includes('2026-08 / 支払いなし')));
  assert.ok(svg.find('text').some(node => node.textContent.includes('2027-03 / 未取得')));
  assert.ok(!svg.find('rect').some(node => node.textContent.startsWith('2027-03 / ')));
  assert.ok(svg.find('circle').some(node => node.textContent.startsWith('2026-03 / 2025年度 合計')));
  content.find('button').find(node => node.textContent === '暦年').onclick();
  cards = content.querySelectorAll('.finance-tuition-card').map(node => node.textContent);
  assert.match(cards[0],/架空A350,000円/);
  assert.match(cards[4],/4人合計1,010,000円/);
  assert.match(content.textContent,/2026年の月別学費/);
  assert.match(content.textContent,/学費以外の教育費（共通・未分類） 40,000円教育費還付 30,000円/);
  const restarted = harness('tuition',{storage});
  restarted.options.render(fixture,{source:'fixture',now});
  assert.match(restarted.content.textContent,/2026年の月別学費/);
  fixture.persons[0].months['2026-12'] = 10000;
  assert.equal(options.validate(fixture,{now}),false);
  delete fixture.persons[0].months['2026-12'];
  fixture.persons[0].months['2026-04'] = -10000;
  assert.equal(options.validate(fixture,{now}),true);
  options.render(fixture,{source:'fixture',now});
  assert.match(content.querySelectorAll('.finance-tuition-card')[0].textContent,/架空A200,000円/);
  fixture.through = '2027-02';
  const fiscal = harness('tuition');
  fiscal.options.render(fixture,{source:'fixture',now:new Date('2027-03-02T00:00:00+09:00')});
  assert.match(fiscal.content.textContent,/2026年度の月別学費/);
});

test('tuition 累計 starts at the first person month and restores the previous year and mode', () => {
  const storage = testStorage();
  const key = 'signage-finance-tuition-range-v1';
  storage.setItem(key,JSON.stringify({mode:'fiscal',year:2025}));
  const {options,fixture,content} = harness('tuition',{storage});
  const click = (root,label) => root.find('button').find(node => node.textContent === label).onclick();
  const picker = root => root.querySelector('.finance-choice-label');
  options.render(fixture,{source:'fixture',now});
  assert.match(content.textContent,/2025年度の月別学費/);
  click(content,'累計');
  assert.equal(picker(content).hidden,true);
  assert.match(content.textContent,/累計 2020年7月〜2026年11月（記録開始以前は含まない）/);
  assert.match(content.textContent,/記録期間内の未計上月は0円 · 2020年7月から · 2026年11月まで/);
  const cards = content.querySelectorAll('.finance-tuition-card').map(node => node.textContent);
  assert.deepEqual(cards,[
    '架空A640,000円記録 6年5か月構成比 38.1%', '架空B450,000円記録 6年5か月構成比 26.8%',
    '架空C330,000円記録 6年5か月構成比 19.6%', '架空D260,000円記録 6年5か月構成比 15.5%',
    '4人合計1,680,000円記録 6年5か月'
  ]);
  assert.doesNotMatch(cards.join(''),/前年同期|前期|差 /);
  assert.match(content.textContent,/学費以外の教育費（共通・未分類） 50,000円教育費還付 40,000円/);
  const svg = content.find('svg')[0];
  const barYears = svg.find('rect').map(node => node.textContent.split(' / ')[0]);
  assert.deepEqual([...new Set(barYears)],['2020年','2021年','2022年','2023年','2024年','2025年','2026年']);
  const zeroYears = svg.find('text').filter(node => /年 \/ 0円$/.test(node.textContent));
  assert.deepEqual(zeroYears.map(node => node.find('title')[0].textContent),
    ['2021年 / 0円','2022年 / 0円','2024年 / 0円']);
  const line = svg.find('circle').map(node => node.textContent);
  assert.equal(line.length,7);
  assert.equal(line[1],'2021年 / 累計（右軸） / 10,000円');
  assert.equal(line[6],'2026年 / 累計（右軸） / 1,680,000円');

  const restarted = harness('tuition',{storage});
  restarted.options.render(fixture,{source:'fixture',now});
  assert.equal(picker(restarted.content).hidden,true);
  click(restarted.content,'年度');
  assert.equal(picker(restarted.content).hidden,false);
  assert.equal(picker(restarted.content).find('select')[0].value,'2025');
  assert.match(restarted.content.textContent,/2025年度の月別学費/);
  click(restarted.content,'暦年');
  click(restarted.content,'累計');
  click(restarted.content,'暦年');
  assert.equal(picker(restarted.content).hidden,false);
  assert.equal(picker(restarted.content).find('select')[0].value,'2025');
  assert.match(restarted.content.textContent,/2025年の月別学費/);
});

test('tuition accepts an empty source without inventing person names or payments', () => {
  const {options,content} = harness('tuition');
  const empty = {through:'2026-11',firstMonth:null,persons:[],others:[],refunds:{},skipped:0};
  assert.equal(options.validate(empty,{now}),true);
  options.render(empty,{source:'fixture',now});
  assert.equal(content.querySelectorAll('.finance-tuition-card').length,1);
  assert.match(content.textContent,/0人合計0円.*支払いなし.*未取得/);
  assert.doesNotMatch(content.textContent,/架空/);
  assert.equal(options.validate({...empty,refunds:{'2026-10':1000}},{now}),false);
  content.find('button').find(node => node.textContent === '累計').onclick();
  assert.match(content.textContent,/累計対象の記録なし.*0人合計—.*学費の記録なし/);
  assert.equal(content.find('svg').length,0);
});

test('tuition updates the year picker when changing the period definition in January', () => {
  const {options,fixture,content} = harness('tuition');
  const jan = new Date('2027-01-16T00:00:00+09:00');
  fixture.through = '2027-01';
  options.render(fixture,{source:'fixture',now:jan});
  const picker = content.find('select').find(node => node.attributes['aria-label'] === '対象年');
  assert.equal(picker.value,'2026');
  assert.match(content.textContent,/2026年度の月別学費/);
  content.find('button').find(node => node.textContent === '暦年').onclick();
  assert.equal(picker.value,'2027');
  assert.match(content.textContent,/2027年の月別学費/);
});

test('FINANCE menu contains exactly the eight ordered targets and trend pages are gone', () => {
  const index = fs.readFileSync(path.join(root,'index.html'),'utf8');
  const menu = index.match(/\n\s*finance: \[([^]*?)\n\s*\],/)[1];
  assert.deepEqual([...menu.matchAll(/label:'([^']+)'/g)].map(match => match[1]),
    ['家計ダッシュ','キャッシュフロー分析','収支診断','光熱費','学費まとめ','ベンダーランク','支出ランク','公的負担・還元分析']);
  assert.deepEqual([...menu.matchAll(/withVersionParam_\('finance\/([^/]+)\/'\)/g)].map(match => match[1]),
    ['cashflow','pickup','utility','tuition','vendor-rank','spend-rank','public-burden']);
  assert.match(menu,/label:'家計ダッシュ'.*page:'finance'/);
  assert.match(index,/finance: \{ url: withVersionParam_\('finance\/dashboard\/'\), auto:true/);
  assert.match(finance('pickup/index.html'),/<h1>収支診断<\/h1>/);
  assert.ok(fs.existsSync(path.join(root,'assets','icons','ICON_financeTUITION.png')));
  for (const page of ['trend-total','trend-category','trend-yoy']) {
    assert.doesNotMatch(index,new RegExp('finance/' + page));
    assert.equal(fs.existsSync(path.join(root,'finance',page,'index.html')),false);
  }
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

for (const [page,height,counter] of [
  ['vendor-rank',152,'.finance-table-page-count'],
  ['spend-rank',152,'.finance-table-page-count']
]) {
  test(page + ' keeps its page during an error and resumes when shown', () => {
    const {options,fixture,content,scheduled,setHidden} = harness(page,{height});
    options.render(page === 'vendor-rank' ? legacyVendors(fixture) : fixture,{source:'live',statusText:'更新',warning:false,now});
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

test('colors spending increases red and decreases green and labels missing rates', () => {
  const {options,fixture,content} = harness('spend-rank');
  delete fixture.months;
  fixture.items[0].change = 10;
  fixture.items[0].changeRate = null;
  fixture.items[1].change = -10;
  assert.equal(options.validate(fixture,{now}),true);
  options.render(fixture,{source:'fixture',statusText:'更新',warning:false});
  assert.match(content.textContent,/▲ 支出増.*▼ 支出減/);
  const cells = content.find('td');
  assert.equal(cells[5].textContent,'▲10円');
  assert.match(cells[5].attributes.class,/sv-negative/);
  assert.equal(cells[6].textContent,'—');
  assert.equal(cells[12].textContent,'▼10円');
  assert.match(cells[12].attributes.class,/sv-positive/);
});

test('spend ranking switches period, compares only matching actual months and distinguishes zero from missing', () => {
  const {options,fixture,content} = harness('spend-rank');
  const group = (month,food,home) => ({month,items:[
    {category:'食費',amount:food},{category:'住居',amount:home}
  ]});
  fixture.months = [group('2025-01',10,0),group('2025-03',20,0),group('2025-11',500,500),
    group('2026-01',20,5),group('2026-03',0,30)];
  assert.equal(options.validate(fixture,{now}),true);
  assert.equal(options.validate({...fixture,months:[...fixture.months,group('2026-12',1,1)]},{now}),false);
  options.render(fixture,{source:'fixture',statusText:'更新',warning:false,now});
  const button = text => content.find('button').find(node => node.textContent === text);
  const select = label => content.find('select').find(node => node.attributes['aria-label'] === label);
  const rows = () => content.find('tr').slice(1).map(row => row.find('td').map(cell => cell.textContent));
  assert.equal(button('月').attributes['aria-pressed'],'true');
  assert.equal(select('対象月').value,'2026-03');
  assert.match(content.textContent,/2026年3月の支出ランク/);
  assert.deepEqual(rows(),[
    ['1','住居','30円','100%','0円','▲30円','—'],
    ['2','食費','0円','0%','20円','▼20円','▼100%']]);
  change(select('対象月'),'2025-01');
  assert.match(content.textContent,/比較対象なし（欠測月 2024-01）/);
  assert.deepEqual(rows()[1],['2','住居','0円','0%','比較対象なし','—','—']);
  button('年').onclick();
  assert.equal(select('対象年').value,'2026');
  assert.match(content.textContent,/2026年1月〜3月の支出ランク/);
  assert.match(content.textContent,/集計から除外した欠測月（2026-02）/);
  assert.match(content.textContent,/比較対象 2025年1月〜3月/);
  assert.deepEqual(rows(),[
    ['1','住居','35円','63.6%','0円','▲35円','—'],
    ['2','食費','20円','36.4%','30円','▼10円','▼33.3%']]);
  change(select('対象年'),'2025');
  assert.match(content.textContent,/比較対象なし（欠測月 2024-01、2024-03、2024-11）/);
  button('全期間').onclick();
  assert.match(content.textContent,/全期間の比較対象なし/);
  assert.deepEqual(rows(),[['1','食費','550円','50.7%'],['2','住居','535円','49.3%']]);
});

test('shows the recent aggregate first and identifies the final monthly source period', () => {
  const {options,fixture:v2,content} = harness('vendor-rank');
  const fixture = legacyVendors(v2);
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
  const {options,fixture:v2,content,scheduled} = harness('vendor-rank',{height:152});
  const fixture = legacyVendors(v2);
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

test('vendor rank still accepts cached data without a source or rankings', () => {
  const {options,fixture,content} = harness('vendor-rank');
  const {month,window,current,overall} = legacyVendors(fixture);
  const data = {month,window,current,overall};
  assert.equal(options.validate(data,{now}),true);
  options.render(data,{source:'cache',statusText:'更新失敗',warning:true,now});
  assert.match(content.textContent,/直近12か月.*月間ランキング/);
  assert.match(content.textContent,/12,345円/);
  assert.doesNotMatch(content.textContent,/分類率/);
});

test('vendor v2 rejects an invalid timestamp, missing coverage and ranked 未分類', () => {
  const {options,fixture} = harness('vendor-rank');
  assert.equal(options.validate({...fixture,generatedAt:'更新日時'},{now}),false);
  assert.equal(options.validate({...fixture,coverage:undefined},{now}),false);
  assert.equal(options.validate({...fixture,ruleVersion:2},{now}),true);
  fixture.rankings.monthly.at(-1).rows[0][1] = '未分類';
  assert.equal(options.validate(fixture,{now}),false);
});

test('vendor v2 accepts optional store data and validates all of its sections when present', () => {
  const {options,fixture} = harness('vendor-rank');
  const {store,...withoutStore} = fixture;
  assert.equal(options.validate(withoutStore,{now}),true);
  assert.equal(options.validate(fixture,{now}),true);
  for (const invalid of [
    null,
    {...store,coverage:{...store.coverage,storeRows:-1}},
    {...store,nonStore:[['loan','ローン',1]]},
    {...store,unclassified:[['no_rule','分類ルールなし',1,'1000']]},
    {...store,master:{...store.master,updatedAt:'更新日時'}},
    {...store,rankings:{...store.rankings,monthly:[{...store.rankings.monthly.at(-1),scope:undefined}]}},
    {...store,rankings:{...store.rankings,annual:[{...store.rankings.annual[0],through:'2026-01'}]}},
    {...store,rankings:{...store.rankings,all:{...store.rankings.all,scope:{...store.rankings.all.scope,store:null}}}}
  ]) {
    assert.equal(options.validate({...fixture,store:invalid},{now}),false);
  }
  assert.equal(options.validate({...legacyVendors(fixture),store},{now}),false);
});

test('vendor v2 defaults to the latest month, fits ranked rows and always shows the summary', () => {
  const {options,fixture:{store,...fixture},content,scheduled,window} = harness('vendor-rank',{height:391});
  options.render(fixture,{source:'live',statusText:'更新',warning:false,now});
  const button = label => content.find('button').find(node => (node.attributes['aria-label'] || node.textContent) === label);
  const ranks = () => content.find('tbody')[0].find('tr');
  const unclassified = () => content.find('tfoot')[0].find('tr')[0];
  assert.equal(content.find('h2')[0].textContent,'2026年11月');
  assert.equal(content.find('time')[0].textContent,'更新 12/14 20:05');
  assert.equal(button('月').attributes['aria-pressed'],'true');
  assert.equal(button('店舗'),undefined);
  assert.equal(button('支出全体'),undefined);
  assert.equal(button('次の期間').disabled,true);
  assert.equal(ranks().length,11);
  assert.deepEqual(ranks()[0].find('td').slice(2).map(cell => cell.textContent),['¥12,345','12.3%']);
  assert.equal(ranks()[0].querySelector('.finance-vendor-share').attributes.style,'--vendor-share:12.345%');
  assert.equal(unclassified().textContent,'未分類¥17,15517.2%');
  assert.equal(unclassified().find('td')[0].textContent,'');
  assert.equal(content.find('footer')[0].textContent,'分類率 件数 85.0% ・ 金額 80.0%');

  const longName = ranks()[0].querySelector('.finance-vendor-name');
  const label = fixture.rankings.monthly.at(-1).rows[0][1];
  assert.equal(longName.textContent,label);
  assert.equal(longName.attributes.title,label);
  assert.match(finance('finance.css'),/\.finance-vendor-v2 \.finance-vendor-name\s*\{\s*white-space: nowrap;\s*overflow: hidden;\s*text-overflow: ellipsis;/);

  content.querySelector('.finance-vendor-rows').clientHeight = 761;
  window.onresize();
  assert.equal(ranks().length,20);
  assert.equal(unclassified().textContent,'未分類¥17,15517.2%');
  content.onpointerdown({pointerType:'touch'});
  assert.equal(scheduled.size,0);
});

test('vendor v2 switches periods, stops at both bounds and keeps the manual choice on refresh', () => {
  const {options,fixture:{store,...fixture},content} = harness('vendor-rank');
  const render = () => options.render(fixture,{source:'live',statusText:'更新',warning:false,now});
  const button = label => content.find('button').find(node => (node.attributes['aria-label'] || node.textContent) === label);
  const heading = () => content.find('h2')[0].textContent;
  const summary = () => content.find('tfoot')[0].textContent;
  const stepBetween = (earlier,later) => {
    const previous = button('前の期間');
    const next = button('次の期間');
    assert.equal(next.disabled,true);
    next.onclick();
    assert.equal(heading(),later);
    previous.onclick();
    assert.equal(heading(),earlier);
    assert.equal(previous.disabled,true);
    assert.equal(next.disabled,false);
    previous.onclick();
    assert.equal(heading(),earlier);
    next.onclick();
    assert.equal(heading(),later);
  };

  render();
  stepBetween('2026年10月','2026年11月');
  button('前の期間').onclick();
  assert.equal(summary(),'未分類¥12,00020.0%');
  button('年').onclick();
  assert.equal(button('年').attributes['aria-pressed'],'true');
  assert.equal(summary(),'未分類¥30,00015.0%');
  stepBetween('2025年（12月まで）','2026年（11月まで）');
  button('全期間').onclick();
  assert.equal(button('全期間').attributes['aria-pressed'],'true');
  assert.equal(heading(),'全期間 2019年12月〜2026年11月');
  assert.equal(summary(),'未分類¥80,00020.0%');
  assert.equal(content.find('div').find(node => node.attributes['aria-label'] === '期間移動').hidden,true);
  button('月').onclick();
  fixture.generatedAt = '2026-12-15T00:06:00Z';
  render();
  assert.equal(heading(),'2026年10月');
  assert.equal(content.find('time')[0].textContent,'更新 12/15 09:06');
});

test('vendor v2 toggles store reconciliation across all periods and remembers the scope on refresh', () => {
  const {options,fixture,content} = harness('vendor-rank');
  delete fixture.store.categories;
  const render = data => options.render(data,{source:'live',statusText:'更新',warning:false,now});
  const button = label => content.find('button').find(node => (node.attributes['aria-label'] || node.textContent) === label);
  const foot = () => content.find('tfoot')[0].find('tr');
  const footRows = () => foot().map(row => row.textContent);
  const coverage = () => content.find('footer')[0].textContent;
  const title = () => content.find('h2')[0].textContent;
  const firstShop = () => content.find('tbody')[0].find('td').slice(1,4).map(cell => cell.textContent);
  const storeCoverage = '店舗の分類率 件数 90.0% ・ 金額 85.0% ｜ 支出 ';
  const allCoverage = '分類率 件数 85.0% ・ 金額 80.0%';

  render(fixture);
  const groups = content.querySelector('.finance-vendor-filters').nodes;
  assert.deepEqual(groups.map(group => [group.attributes.role,group.attributes['aria-label'],
    group.find('button').map(node => node.textContent)]), [
    ['group','集計区分',['月','年','全期間']],['group','集計範囲',['店舗','支出全体']]
  ]);
  assert.equal(button('店舗').attributes['aria-pressed'],'true');
  assert.equal(button('支出全体').attributes['aria-pressed'],'false');
  assert.deepEqual(firstShop(),['架空こもれび商店','¥15,000','25.0%']);
  assert.deepEqual(footRows(),['未分類¥10,00016.7%','対象外（ローン・税など）¥40,000支出の 40.0%']);
  assert.deepEqual(foot().map(row => row.querySelectorAll('.finance-vendor-share').length),[1,0]);
  assert.equal(coverage(),storeCoverage + '¥100,000 = 店舗 ¥60,000 + 対象外 ¥40,000');

  button('前の期間').onclick();
  assert.equal(title(),'2026年10月');
  assert.deepEqual(footRows(),['未分類¥5,00014.3%','対象外（ローン・税など）¥25,000支出の 41.7%']);
  button('支出全体').onclick();
  assert.equal(button('店舗').attributes['aria-pressed'],'false');
  assert.equal(button('支出全体').attributes['aria-pressed'],'true');
  assert.equal(title(),'2026年10月');
  assert.deepEqual(firstShop(),['架空十月商店','¥24,000','40.0%']);
  assert.deepEqual(footRows(),['未分類¥12,00020.0%']);
  assert.equal(coverage(),allCoverage);

  button('年').onclick();
  assert.deepEqual(footRows(),['未分類¥30,00015.0%']);
  button('店舗').onclick();
  assert.equal(title(),'2026年（11月まで）');
  assert.deepEqual(footRows(),['未分類¥20,00016.0%','対象外（ローン・税など）¥75,000支出の 37.5%']);
  assert.equal(coverage(),storeCoverage + '¥200,000 = 店舗 ¥125,000 + 対象外 ¥75,000');
  button('全期間').onclick();
  assert.deepEqual(footRows(),['未分類¥36,00015.0%','対象外（ローン・税など）¥160,000支出の 40.0%']);
  assert.equal(coverage(),storeCoverage + '¥400,000 = 店舗 ¥240,000 + 対象外 ¥160,000');
  button('支出全体').onclick();
  assert.deepEqual(footRows(),['未分類¥80,00020.0%']);
  render({...fixture,generatedAt:'2026-12-15T00:06:00Z'});
  assert.equal(button('支出全体').attributes['aria-pressed'],'true');
  assert.equal(button('全期間').attributes['aria-pressed'],'true');
  assert.equal(coverage(),allCoverage);

  Object.assign(fixture.store.rankings.all,{
    rows:[],unclassified:{amount:0,share:0},scope:{total:0,nonStore:0,store:0,storeUnclassified:0}
  });
  render(fixture);
  button('店舗').onclick();
  assert.deepEqual(footRows(),['未分類¥00.0%','対象外（ローン・税など）¥0—']);
  assert.deepEqual(foot().map(row => row.querySelectorAll('.finance-vendor-share').length),[1,0]);
});

test('vendor categories accepts ratios with or without totals and validates all three periods', () => {
  const {options,fixture} = harness('vendor-rank');
  const {categories,...store} = fixture.store;
  const valid = input => options.validate(input,{now});
  const withCategories = categories => ({...fixture,store:{...store,categories}});
  assert.equal(valid(fixture),true);
  assert.equal(valid({...fixture,store}),true);
  assert.equal(valid(withCategories(null)),false);
  const ratios = structuredClone(categories);
  for (const rate of Object.values(ratios.rates)) {
    rate.rows = rate.rows.ratio;
    rate.amount = rate.amount.ratio;
  }
  assert.equal(valid(withCategories(ratios)),true);

  for (const invalidate of [
    block => { block.rates.service.rows.total = -1; },
    block => { block.rates.payment.amount = 1.5; },
    block => { delete block.definitions.share; },
    block => { block.monthly.reverse(); },
    block => { block.monthly = Array.from({length:25},(_,i) => ({...block.monthly[0],
      period:`${2024 + Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2,'0')}`})); },
    block => { block.monthly[0].rows[0][3] = 'invalid'; },
    block => { block.annual[0].through = '2026-01'; },
    block => { block.annual[0].vendors.supermarket[0][4] = '500'; },
    block => { block.all.vendors.unlisted = []; },
    block => { block.all.rows[1][1] = block.all.rows[0][1]; },
    block => { block.all.firstMonth = '2026-12'; }
  ]) {
    const invalid = structuredClone(categories);
    invalidate(invalid);
    assert.equal(valid(withCategories(invalid)),false,invalidate.toString());
  }
});

test('vendor categories selects a breakdown in each period, independently of store months', () => {
  const {options,fixture,content} = harness('vendor-rank');
  fixture.store.rankings.monthly.shift();
  const render = () => options.render(fixture,{source:'live',statusText:'更新',warning:false,now});
  const button = label => content.find('button').find(node => (node.attributes['aria-label'] || node.textContent) === label);
  const title = () => content.find('h2')[0].textContent;
  const detail = () => content.find('h3')[0].textContent;
  const coverage = () => content.find('footer')[0].textContent;
  const panes = () => content.querySelector('.finance-vendor-categories');
  render();
  assert.equal(button('カテゴリー').attributes['aria-pressed'],'true');
  assert.equal(button('スーパー').attributes['aria-pressed'],'true');
  assert.equal(title(),'2026年11月');
  assert.equal(detail(),'スーパー ¥26,000（支出の 26.0%）');
  assert.match(coverage(),/件数 87.0% ・ 金額 80.0% ｜ 税・社会保険などの項目特定率 金額 92.0%/);
  assert.deepEqual(panes().querySelectorAll('.finance-vendor-muted').map(node => node.find('td')[1].textContent),
    ['業態未特定','(未特定)']);
  for (const [mode,expected] of [['月','22,000'],['年','44,000'],['全期間','88,000']]) {
    button(mode).onclick();
    const tax = button('税・社会保険');
    tax.onclick();
    assert.equal(button('税・社会保険'),tax);
    assert.equal(tax.attributes['aria-pressed'],'true');
    assert.equal(button('スーパー').attributes['aria-pressed'],'false');
    assert.equal(detail(),`税・社会保険 ¥${expected}（支出の 22.0%）`);
    assert.deepEqual(panes().querySelector('.finance-vendor-stack').nodes.map(node => node.attributes.title),
      ['所得税 40.0%','住民税 25.0%','健康保険 20.0%','年金保険料 15.0%']);
  }
  button('光熱・水道').onclick();
  assert.equal(panes().querySelectorAll('.finance-vendor-muted').at(-1).find('td')[1].textContent,'その他');
  button('月').onclick();
  button('前の期間').onclick();
  assert.equal(title(),'2026年10月');
  assert.equal(button('前の期間').disabled,true);
  button('店舗').onclick();
  assert.equal(title(),'2026年11月');
  assert.equal(button('前の期間').disabled,true);
  button('カテゴリー').onclick();
  assert.equal(title(),'2026年10月');

  const {store,service} = fixture.store.categories.rates;
  store.rows = 0.9;
  service.rows = 0.75;
  render();
  assert.match(coverage(),/件数 90.0% ・ 金額 80.0%/);
});

test('vendor categories reserves room for a separate omitted-row count in each pane', () => {
  const {options,fixture,content} = harness('vendor-rank',{height:121});
  options.render(fixture,{source:'fixture',statusText:'更新',warning:false,now});
  const panes = content.querySelector('.finance-vendor-categories');
  assert.deepEqual(panes.find('tbody').map(body => body.find('tr').length),[2,2]);
  assert.deepEqual(panes.find('tfoot').map(foot => foot.textContent),['ほか 8件','ほか 2件']);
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
  assert.equal(content.querySelector('.finance-cf-summary').find('h2')[0].textContent,'2024年12月〜2026年11月の集計');
  assert.equal(cf.kpis()[1][0],'期初資金');
  cf.button('2025年').onclick();
  assert.equal(cf.title(),'月次キャッシュフロー · 2025年1月〜2025年12月');
  assert.equal(content.find('svg')[1].attributes['aria-label'],'2025年1月〜12月の資金増減 · 管理対象銀行');
  assert.equal(content.find('caption')[0].textContent,'2025年1月〜12月の資金増減 · 管理対象銀行');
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
  assert.deepEqual(cf.select('資金増減の月').find('option').map(node => node.attributes.value),
    fixture.history.filter(row => row.month.startsWith('2026')).map(row => row.month).reverse());
  assert.equal(content.find('svg')[0].attributes['aria-label'],'2026年1月〜11月の資金増減 · 管理対象銀行');
  change(cf.select('資金増減の月'),'2026-01');
  assert.equal(content.find('svg')[0].attributes['aria-label'],'2026年1月〜11月の資金増減 · 管理対象銀行');
});

test('cashflow builds the year, all and custom waterfalls from the same period history', () => {
  const cf = cashflowHarness();
  const row = (month,opening,operating,investing,financing,unclassified,adjustment,ending,checkDiff = 0) =>
    ({month,opening,operating,investing,financing,unclassified,adjustment,ending,checkDiff});
  cf.fixture.history = [row('2025-12',100,10,0,0,0,0,110),
    ...Array.from({length:9},(_,i) => row('2026-0' + (i+1),110,0,0,0,0,0,110)),
    row('2026-10',110,20,-5,-2,5,2,130,-2),
    row('2026-11',130,30,-15,10,2,3,160)];
  cf.fixture.months = cf.fixture.history.map(({month,operating}) => ({month,net:operating}));
  assert.equal(cf.options.validate(cf.fixture,{now}),true);
  cf.render();
  const table = () => cf.content.find('td').map(node => node.textContent);
  assert.equal(cf.content.find('svg')[1].attributes['aria-label'],'2026年1月〜11月の資金増減 · 管理対象銀行');
  assert.deepEqual(table(),['110円','▲50円','▼20円','▲8円','▲7円','▲5円','160円']);
  assert.deepEqual(cf.kpis(),[['分類済み純CF合計','50円'],
    ['期初資金','110円'],['期末資金','160円']]);
  assert.match(cf.content.textContent,/月次照合差額あり（2026-10）/);
  assert.doesNotMatch(cf.content.textContent,/照合差異/);
  cf.button('全期間').onclick();
  assert.equal(cf.content.find('svg')[1].attributes['aria-label'],'2025年12月〜2026年11月の資金増減 · 管理対象銀行');
  assert.deepEqual(table(),['100円','▲60円','▼20円','▲8円','▲7円','▲5円','160円']);
  cf.button('期間指定').onclick();
  change(cf.select('開始年月'),'2026-10');
  assert.equal(cf.content.find('svg')[1].attributes['aria-label'],'2026年10月〜11月の資金増減 · 管理対象銀行');
  assert.equal(cf.content.find('caption')[0].textContent,'2026年10月〜11月の資金増減 · 管理対象銀行');

  cf.fixture.history.at(-1).ending = 161;
  cf.render();
  assert.doesNotMatch(cf.content.textContent,/照合差異/);
  cf.fixture.history.at(-1).ending = 157;
  cf.render();
  assert.match(cf.content.textContent,/照合差異 -3円/);
  assert.deepEqual(table(),['110円','▲50円','▼20円','▲8円','▲7円','▲5円','157円']);
});

test('cashflow keeps the monthly chart and reports missing history without a waterfall', () => {
  const cf = cashflowHarness();
  const all = cf.fixture.history;
  cf.fixture.months = [{month:'2026-07',net:150},{month:'2026-09',net:null},
    {month:'2026-10',net:0},{month:'2026-11',net:-20}];
  cf.fixture.history = all.filter(row => ['2026-07','2026-11'].includes(row.month));
  cf.fixture.history[0].opening = 70;
  cf.fixture.history[1].ending = 88;
  cf.render();
  assert.deepEqual(cf.kpis(),[['分類済み純CF合計','130円','欠測2か月を除く'],
    ['期初資金','70円'],['期末資金','88円']]);
  assert.match(cf.content.textContent,/網掛けは省略した欠測期間　2026年8月/);
  assert.match(cf.content.textContent,/欠測月あり（2026-08〜2026-10）: 完全なブリッジを作れません/);
  assert.equal(cf.content.find('svg').length,1);
  assert.equal(cf.content.find('svg')[0].find('rect').length,2);
  assert.equal(cf.content.find('table').length,0);
  cf.button('期間指定').onclick();
  change(cf.select('開始年月'),'2026-09');
  change(cf.select('終了年月'),'2026-09');
  assert.match(cf.content.textContent,/欠測月あり（2026-09）/);
  assert.doesNotMatch(cf.content.textContent,/2026-08/);
});

test('cashflow retains legacy month details and reports missing history in the period view', () => {
  const cf = cashflowHarness();
  delete cf.fixture.history;
  cf.fixture.bridgeMonth = '2026-10';
  cf.render();
  assert.match(cf.content.textContent,/欠測月あり（2026-01〜2026-11）/);
  assert.equal(cf.content.find('svg').length,1);
  change(cf.select('表示'),'2');
  assert.deepEqual(cf.select('資金増減の月').find('option').map(node => node.attributes.value),['2026-10']);
  assert.equal(cf.content.find('svg').length,0);
  cf.button('2025年').onclick();
  assert.match(cf.content.textContent,/欠測月あり（2025-01〜2025-12）/);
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

test('cashflow restores all periods and includes history endpoints absent from the monthly chart', () => {
  const cf = cashflowHarness({storage:{getItem:() => JSON.stringify({mode:'all',year:2025})}});
  cf.fixture.months = cf.fixture.months.filter(row => row.month !== '2026-11');
  cf.render();
  assert.equal(cf.button('全期間').attributes['aria-pressed'],'true');
  assert.equal(cf.content.find('svg')[1].attributes['aria-label'],'2024年12月〜2026年11月の資金増減 · 管理対象銀行');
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

test('phones show every vendor row and scroll instead of dropping rows to fit', () => {
  const {options,fixture,content,window} = harness('vendor-rank',{height:121});
  window.matchMedia = query => ({matches:query.includes('max-width: 620px')});
  options.render(fixture,{source:'fixture',statusText:'更新',warning:false,now});
  const panes = content.querySelector('.finance-vendor-categories');
  assert.deepEqual(panes.find('tbody').map(body => body.find('tr').length),[10,4]);
  assert(!panes.textContent.includes('ほか '));
});
