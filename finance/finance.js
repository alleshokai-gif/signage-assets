(function (window) {
  'use strict';

  const {document, SignageView, SignageChart} = window;
  const {h} = SignageView;
  const {positive, negative, blue, ink, muted} = SignageChart.financeColors;
  const whole = new Intl.NumberFormat('ja-JP', {maximumFractionDigits:0});
  const decimal = new Intl.NumberFormat('ja-JP', {maximumFractionDigits:1});
  const dateKey = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Tokyo', year:'numeric', month:'2-digit'});
  const dashboardDate = new Intl.DateTimeFormat('ja-JP', {timeZone:'Asia/Tokyo',
    year:'numeric',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const dashboardDay = new Intl.DateTimeFormat('ja-JP', {timeZone:'Asia/Tokyo',
    year:'numeric',month:'numeric',day:'numeric'});
  const maxCacheAgeMs = 24 * 60 * 60 * 1000;
  const moneyScale = 10000;
  const recentMonths = 24;
  const leadingCategories = 8;
  const yoyRowHeightEm = 1.95;
  const pageIntervalMs = 20 * 1000;
  const touchPauseMs = 60 * 1000;
  const cashflowRangeKey = 'signage-finance-cashflow-range-v1';
  const popioTextGapPx = 12;
  const popioImageSrc = '../../assets/characters/popio/finance.png';
  const popioRisks = new Map([
    ['🔴',['赤字に注意','sv-negative']],
    ['🟡',['ようすを見よう','sv-caution']],
    ['🟢',['順調','sv-positive']]
  ]);
  let popio, popioLabel, popioReady;
  const categoryColors = [
    '#215f9d','#ab581d','#3b7d54','#7d4d96','#b13d4c','#008288','#827515','#b16a9f'
  ];

  const amount = value => Number.isFinite(value) ? whole.format(value) + '円' : '—';
  const quantity = (value, unit) => Number.isFinite(value) ? decimal.format(value) + (unit ? ' ' + unit : '') : '—';
  const sign = value => value > 0 ? 'sv-positive' : value < 0 ? 'sv-negative' : '';
  const spendSign = value => sign(-value);
  const missing = value => Number.isFinite(value) ? '' : 'sv-missing';
  const delta = (value, format) => Number.isFinite(value)
    ? (value > 0 ? '▲' : value < 0 ? '▼' : '') + format(Math.abs(value)) : '—';
  const monthNumber = key => Number(key.slice(5)) + '月';
  const period = key => Number(key.slice(0,4)) + '年' + monthNumber(key);
  const latest = list => list[list.length - 1];
  const compactAmount = value => Number.isFinite(value) ? whole.format(value) : '—';
  const span = keys => period(keys[0]) + '〜' + period(latest(keys));
  const yens = {unit:'万円', scaleBy:moneyScale, format:amount};

  const isMonth = value => typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
  const index = key => Number(key.slice(0,4)) * 12 + Number(key.slice(5));
  const string = max => value => typeof value === 'string' && Array.from(value).length <= max;
  const number = Number.isFinite;
  const optional = check => Object.assign(value => value === undefined || check(value), {optional:true});
  const row = (value, schema) => Boolean(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every(key => Object.prototype.hasOwnProperty.call(schema,key)) &&
    Object.entries(schema).every(([key,check]) => (check.optional || Object.prototype.hasOwnProperty.call(value,key)) &&
      check(value[key])));
  const list = (array, max, check, min = 0) => Array.isArray(array) && array.length >= min &&
    array.length <= max && array.every(check);
  const maybe = optional(value => value === null || number(value));
  const isoInstant = value => typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) && Number.isFinite(Date.parse(value));
  const nullable = check => value => value === null || check(value);
  const nonnegative = value => number(value) && value >= 0;
  const monthAt = now => {
    const parts = dateKey.formatToParts(now);
    return parts.find(part => part.type === 'year').value + '-' + parts.find(part => part.type === 'month').value;
  };
  const fresh = (month, now) => isMonth(month) && month <= now && index(month) >= index(now) - 3;
  const annual = (year, now) => Number.isInteger(year) && [Number(now.slice(0,4)), Number(now.slice(0,4))-1].includes(year);
  const sequence = (keys, size, check) => list(keys, size, isMonth, 1) &&
    keys.every((key,i) => (i === 0 || index(key) === index(keys[i-1]) + 1) && check(key));
  const annualKeys = (keys, year, now, forecasts = false) => keys[0] === year + '-01' &&
    sequence(keys, 12, key => key.startsWith(year + '-') && (forecasts || key <= now));
  const monthly = (records, size, schema, now) => list(records, size, value => row(value,{month:isMonth,...schema}), 1) &&
    sequence(records.map(item => item.month), size, key => key <= now) && fresh(latest(records).month, now) &&
    records.some(item => Object.keys(schema).some(key => number(item[key])));
  const points = (value, keys, schema) => list(value,keys.length,item => row(item,schema),keys.length);
  const rankItem = value => row(value,{label:value => typeof value === 'string',amount:number}) && !!value.label.trim();
  const bridgeSteps = [
    ['期初資金',0,'BalanceStart'], ['生活CF',1,'CF'], ['投資CF',2,'CF'], ['財務CF',3,'CF'],
    ['未分類CF',4,'Review'], ['調整差額',5,'Adjustment'], ['期末資金',9,'BalanceEnd']
  ];
  const plMetrics = [
    ['expense','支出 実績'], ['income','収入 実績'], ['balance','収支 実績'],
    ['expenseForecast','支出 見込み'], ['incomeForecast','収入 見込み'], ['balanceForecast','収支 見込み'],
    ['expenseFinal','支出 最終'], ['incomeFinal','収入 最終'], ['balanceFinal','収支 最終'],
    ['balancePrior','収支 前年'], ['cumulative','累計収支 実績'], ['cumulativePrior','累計収支 前年'],
    ['cumulativeFinal','累計収支 最終'], ['expenseDown','支出 最終（下向き）'], ['incomeUp','収入 最終（上向き）']
  ];
  const plSchema = Object.fromEntries(plMetrics.map(([key]) => [key,maybe]));
  const comparison = {actual:maybe,prior:maybe,change:maybe};
  const closedIn = (month,year,now) => isMonth(month) && month.startsWith(year + '-') && month <= now;
  const distinct = values => new Set(values).size === values.length;
  // The view envelope already bounds bytes. These limits leave room for the full
  // history since 2020 and for categories added to the aggregated source sheets.
  const historyLimit = 600;
  const categoryLimit = 240;

  const cashFields = {operating:maybe,investing:maybe,financing:maybe,net:maybe,
    free:maybe,unclassified:maybe,transfer:maybe,all:maybe};
  const cashHistory = {month:isMonth,opening:maybe,operating:maybe,investing:maybe,financing:maybe,
    unclassified:maybe,net:maybe,balanceDelta:maybe,adjustment:maybe,ending:maybe,checkDiff:maybe,
    periodDate:optional(string(32)),startDate:optional(string(32)),endDate:optional(string(32))};
  const detailText = value => typeof value === 'string';
  const optionalText = optional(detailText);
  const pickupAmounts = {income:maybe,expense:maybe,balance:maybe,fixed:maybe,variable:maybe,event:maybe};
  const pickupSummary = {...pickupAmounts,diagnosis:detailText,risk:string(24),cause:detailText,
    story:detailText,comment:detailText,updated:detailText};
  const pickupItems = items => Array.isArray(items) && items.every(item => row(item,{
    kind:string(40),category:string(80),risk:string(24),amount:maybe,categoryL:optionalText,categoryM:optionalText,
    title:optionalText,detail:optionalText,updated:optionalText,priority:maybe,change:maybe
  }));
  const utilityBills = {month:isMonth,category:string(40),date:string(10),amount:maybe,used:maybe,unitPrice:maybe,
    daytimeUsed:maybe,nighttimeUsed:maybe,daytimeCharge:maybe,nighttimeCharge:maybe,basicCharge:maybe,
    fuelAdjustment:maybe,renewableSurcharge:maybe,usageDays:maybe,usageStart:optionalText,usageEnd:optionalText,
    reading:optionalText,nextReading:optionalText,provider:optionalText,plan:optionalText,memo:optionalText};
  const ordered = (keys,check) => keys.length > 0 && keys.every((key,i) => check(key) && (i === 0 || key > keys[i-1]));
  const sourceMonths = (keys,now) => ordered(keys,key => isMonth(key) && key <= now);
  const vendorTuple = item => Array.isArray(item) && item.length === 4 &&
    Number.isSafeInteger(item[0]) && item[0] > 0 && detailText(item[1]) && !!item[1].trim() &&
    [item[2],item[3]].every(value => value === null || number(value));
  const vendorRows = rows => Array.isArray(rows) && rows.every((item,i) =>
    vendorTuple(item) && (i === 0 || item[0] > rows[i-1][0]));
  const vendorPeriods = (groups,check) => Array.isArray(groups) &&
    groups.every(group => row(group,{period:check,rows:vendorRows})) &&
    (!groups.length || ordered(groups.map(group => group.period),check));

  const validators = {
    finance_dashboard(data, now) {
      const rank = item => row(item,{label:string(200),amount:maybe}) && !!item.label.trim();
      return annual(data.year,now) && closedIn(data.closedMonth,data.year,now) &&
        row(data.outlook,{expense:maybe,income:maybe,balance:maybe}) &&
        [data.expenseRank,data.incomeRank].every(items => items === undefined || list(items,categoryLimit,rank)) &&
        (data.wallet == null || row(data.wallet,{balance:nullable(number),asOf:nullable(isoInstant)}) &&
          (data.wallet.balance === null) === (data.wallet.asOf === null)) &&
        (data.cardBudget == null || row(data.cardBudget,{month:optional(isMonth),monthlyBudget:nullable(nonnegative),
          spent:nullable(nonnegative),rate:nullable(nonnegative),daysLeft:nullable(value => Number.isInteger(value) && value >= 1 && value <= 31)})) &&
        (data.recentCardUses == null || list(data.recentCardUses,3,item => row(item,{
          at:isoInstant, merchant:string(120), user:optionalText, amount:value => number(value) && value > 0,
          cardType:string(12)
        }))) &&
        row(data.brief,{month:isMonth,status:string(80),risk:string(12),
        comment:string(200),income:maybe,expense:maybe,balance:maybe}) && fresh(data.brief.month,now) &&
        list(data.months,12,item => row(item,{month:isMonth,...plSchema}),12) &&
        annualKeys(data.months.map(item => item.month),data.year,now,true) &&
        data.months.every(item => item.month <= data.closedMonth || ['expense','income','balance','cumulative'].every(key => item[key] == null)) &&
        data.months.some(item => Object.keys(plSchema).some(key => number(item[key])));
    },
    finance_cashflow(data, now) {
      return Array.isArray(data.months) && data.months.every(value => row(value,{month:isMonth,...cashFields})) &&
        sourceMonths(data.months.map(value => value.month),now) && fresh(latest(data.months).month,now) &&
        fresh(data.bridgeMonth,now) && list(data.steps,7,value => row(value,
          {step:string(12),kind:string(12),order:Number.isInteger,amount:maybe}),7) &&
        data.steps.every(({step,order,kind},i) => step === bridgeSteps[i][0] && order === bridgeSteps[i][1] &&
          kind === bridgeSteps[i][2]) && (data.history === undefined || Array.isArray(data.history) &&
            data.history.every(value => row(value,cashHistory)) &&
            sourceMonths(data.history.map(value => value.month),now) && latest(data.history).month === data.bridgeMonth);
    },
    finance_pickup(data, now) {
      return fresh(data.month,now) && pickupItems(data.items) && (data.periods === undefined || Array.isArray(data.periods) &&
        data.periods.every(value => row(value,{month:isMonth,items:pickupItems,
          summary:optional(report => row(report,pickupSummary)),changes:changes => row(changes,pickupAmounts)})) &&
        sourceMonths(data.periods.map(value => value.month),now) && latest(data.periods).month === data.month);
    },
    finance_trend_total(data, now) {
      return monthly(data.months,historyLimit,{expense:maybe,income:maybe,outflow:maybe,net:maybe,average:maybe},now);
    },
    finance_trend_category(data, now) {
      return sequence(data.months,historyLimit,key => key <= now) && fresh(latest(data.months),now) &&
        list(data.series,categoryLimit,item =>
          row(item,{category:string(200),points:value => points(value,data.months,{amount:maybe})}) &&
          !!item.category.trim(),1) && distinct(data.series.map(item => item.category));
    },
    finance_trend_yoy(data, now) {
      return annual(data.year,now) && closedIn(data.closedMonth,data.year,now) &&
        list(data.months,12,isMonth,12) && annualKeys(data.months,data.year,now,true) &&
        list(data.series,categoryLimit,item => row(item,{category:string(80),
          total:value => row(value,comparison),points:value => points(value,data.months,comparison)}) &&
          item.points.every((point,i) => data.months[i] <= data.closedMonth ||
            (point.actual == null && point.change == null)),1);
    },
    finance_utility(data, now) {
      return Array.isArray(data.months) && sourceMonths(data.months,now) && fresh(latest(data.months),now) &&
        Array.isArray(data.series) && data.series.length > 0 && data.series.every(item =>
          row(item,{category:string(40),unit:value => ['', 'kWh','m³'].includes(value),
            points:value => points(value,data.months,{amount:maybe,used:maybe,unitPrice:maybe})})) &&
        (data.bills === undefined || Array.isArray(data.bills) && data.bills.every(item =>
          row(item,utilityBills) && data.months.includes(item.month) && item.date.startsWith(item.month)) && data.months.every(month => data.bills.some(item => item.month === month)));
    },
    finance_vendor_rank(data, now) {
      return isMonth(data.month) && data.month <= now && string(32)(data.window) &&
        Array.isArray(data.current) && data.current.every(rankItem) &&
        Array.isArray(data.overall) && data.overall.every(rankItem) && (data.rankings === undefined ||
          row(data.rankings,{monthly:groups => vendorPeriods(groups,key => isMonth(key) && key <= now),
            annual:groups => vendorPeriods(groups,key => typeof key === 'string' && /^\d{4}$/.test(key) && key <= now.slice(0,4)),
            recent:vendorRows,all:vendorRows}) && data.rankings.monthly.length > 0 &&
          latest(data.rankings.monthly).period === data.month);
    },
    finance_spend_rank(data, now) {
      return annual(data.year,now) && closedIn(data.month,data.year,now) &&
        list(data.items,categoryLimit,item => row(item,{category:string(80),amount:maybe,prior:maybe,
          change:maybe,changeRate:maybe}),1);
    }
  };

  const expectedKeys = {
    finance_dashboard:['year','closedMonth','brief','outlook','months',
      ...['expenseRank','incomeRank','wallet','cardBudget','recentCardUses'].map(optional => ({optional}))],
    finance_cashflow:['months','bridgeMonth','steps',{optional:'history'}],
    finance_pickup:['month','items',{optional:'periods'}],
    finance_trend_total:['months'],
    finance_trend_category:['months','series'],
    finance_trend_yoy:['year','closedMonth','months','series'],
    finance_utility:['months','series',{optional:'bills'}],
    finance_vendor_rank:['month','window','current','overall',{optional:'rankings'}],
    finance_spend_rank:['year','month','items']
  };
  function validate(view, data, now) {
    const keys = expectedKeys[view];
    return Boolean(keys && now instanceof Date && Number.isFinite(now.getTime()) &&
      row(data,Object.fromEntries(keys.map(key => typeof key === 'string' ? [key,() => true] : [key.optional,optional(() => true)]))) && validators[view](data,monthAt(now)));
  }

  let plots = [];
  let layoutPages;
  let stopPaging;
  let resumePaging;
  const pagingState = {index:0, changedAt:null, pausedUntil:0};
  function panel(title, child) {
    return h('section',{class:'finance-panel'},h('h2',{},title),child);
  }
  function legend(items) {
    return h('div',{class:'finance-legend'},items.map(item =>
      h('span',{},h('i',{class:item.dotted ? 'dotted' : item.dash ? 'dashed' : item.line ? 'line' : '',
        style:'--legend-color:' + item.color + (item.opacity === undefined ? '' : ';opacity:' + item.opacity)}),item.label)));
  }
  function series(rows, key, label, color, options = {}) {
    return {label,color,values:rows.map(row => row[key]),...options};
  }
  function graph(title, options, {showLegend = true, year = false, note = '', legendItems} = {}) {
    const host = h('div',{class:'finance-plot'});
    plots.push(() => SignageChart.financePlot(host,{title,...options,
      short:options.short || (year ? options.labels.map(monthNumber) : options.labels)}));
    const items = legendItems || [...(options.bars || []), ...(options.lines || []).map(line => ({...line,line:true}))];
    const section = panel(title,[showLegend && items.length ? legend(items) : null,
      note ? h('p',{class:'finance-source-note'},note) : null,host]);
    section.setAttribute('class','finance-panel finance-graph' + (options.overview ? ' finance-history-overview' : ''));
    return section;
  }
  function split(left,right) {
    return h('div',{class:'sv-split finance-split'},left,right);
  }
  function table(headings, rows, numeric = []) {
    if (!rows.length) return h('p',{class:'sv-missing'},'表示できる集計がありません');
    const cell = (tag, value, index) => {
      const descriptor = typeof value === 'object' && !value.nodeType ? value : {value};
      return h(tag,{class:[numeric.includes(index) ? 'numeric' : '',descriptor.className].filter(Boolean).join(' '),
        scope:tag === 'th' ? 'col' : null},descriptor.value);
    };
    return h('table',{class:'sv-table finance-table'},
      h('thead',{},h('tr',{},headings.map((value,i) => cell('th',value,i)))),
      h('tbody',{},rows.map(entries => h('tr',{},entries.map((value,i) => cell('td',value,i))))));
  }
  function kpi(label, value, className = '', note) {
    return h('div',{},h('div',{class:'finance-kpi-label'},label),
      h('div',{class:'sv-kpi-value ' + className},value),note);
  }

  const tablePagers = new WeakMap();
  let tablePageTimer;
  const pagersIn = root => Array.from(root.querySelectorAll('.finance-table-pager'),node => tablePagers.get(node));

  function scheduleTablePages(delay) {
    window.clearTimeout(tablePageTimer);
    tablePageTimer = window.setTimeout(() => {
      tablePageTimer = undefined;
      if (board.hidden) return;
      const visible = pagersIn(board).filter(pager => pager.multiple());
      if (!visible.length) return;
      visible.forEach(pager => pager.move(1));
      scheduleTablePages(pageIntervalMs);
    },delay);
  }

  function layoutTablePages(root) {
    const visible = pagersIn(root);
    visible.forEach(pager => pager.fit());
    if (tablePageTimer === undefined && visible.some(pager => pager.multiple())) scheduleTablePages(pageIntervalMs);
  }

  function pagedTable(headings, rows, numeric, intro) {
    return paginateTable(table(headings,rows,numeric),intro);
  }

  function paginateTable(grid, intro) {
    const body = grid.querySelector('tbody');
    if (!body) return h('div',{},intro,grid);
    const tableRows = Array.from(body.rows);
    const viewport = h('div',{class:'finance-table-page-body'},intro,grid);
    const counter = h('span',{class:'finance-table-page-count','aria-live':'polite'});
    const previous = h('button',{type:'button','aria-label':'前のページ'},'‹');
    const next = h('button',{type:'button','aria-label':'次のページ'},'›');
    const pager = h('div',{class:'finance-table-pager'},viewport,
      h('div',{class:'finance-table-page-controls'},previous,counter,next));
    let page = 0;
    let starts = [0];
    let width;
    let height;
    let repeatIntro = false;

    function draw() {
      const end = starts[page + 1] ?? tableRows.length;
      if (intro) intro.hidden = page !== 0 && !repeatIntro;
      grid.hidden = starts[page] === end;
      body.replaceChildren(...tableRows.slice(starts[page],end));
      counter.textContent = (page + 1) + ' / ' + starts.length + ' ページ';
      previous.hidden = next.hidden = starts.length === 1;
    }

    function move(step) {
      page = (page + step + starts.length) % starts.length;
      draw();
    }

    function fit() {
      const available = viewport.clientHeight;
      const wide = viewport.clientWidth;
      if (!available || !wide || (available === height && wide === width)) return;
      height = available;
      width = wide;
      const firstRow = starts[page];
      grid.hidden = false;
      if (intro) intro.hidden = false;
      body.replaceChildren(...tableRows);
      const capacity = height - grid.tHead.getBoundingClientRect().height - 2;
      const firstCapacity = capacity - (intro ? intro.getBoundingClientRect().height : 0);
      const heights = tableRows.map(row => row.getBoundingClientRect().height);
      repeatIntro = Boolean(intro) && heights.every(rowHeight => rowHeight <= firstCapacity);
      let remaining = firstCapacity;
      starts = [0];
      heights.forEach((rowHeight,i) => {
        if (rowHeight > remaining && (i > latest(starts) || (i === 0 && intro))) {
          starts.push(i);
          remaining = repeatIntro ? firstCapacity : capacity;
        }
        remaining -= rowHeight;
      });
      page = firstRow === 0 ? 0 : starts.reduce((found,start,i) => start <= firstRow ? i : found,0);
      draw();
    }

    previous.onclick = () => { move(-1); scheduleTablePages(touchPauseMs); };
    next.onclick = () => { move(1); scheduleTablePages(touchPauseMs); };
    tablePagers.set(pager,{fit,move,multiple:() => viewport.clientHeight > 0 && starts.length > 1});
    draw();
    return pager;
  }

  const kinds = new Map([
    ['monthly_story','月次診断'],['main_cause','主因'],['one_time_factor','一時要因'],
    ['ongoing_risk','継続リスク'],['not_main_cause','主因の評価'],['family_comment','共有コメント案']
  ]);
  function risk(level) {
    switch (level.toLowerCase()) {
      case 'red':
      case 'high': return {value:'高',className:'sv-warning'};
      case 'orange': return {value:'要注意',className:'sv-caution'};
      case 'yellow':
      case 'medium': return {value:'中',className:'sv-caution'};
      case 'green':
      case 'low': return {value:'低',className:'sv-positive'};
      default: return {value:level || '—',className:level ? '' : 'sv-missing'};
    }
  }

  const cashNames = [['operating','生活CF'],['investing','投資CF'],['financing','財務CF'],
    ['free','フリーCF'],['unclassified','未分類CF'],['transfer','除外振替'],['net','分類済み純増減'],['all','全体純CF']];
  const bridgeNames = [['opening','期初資金'],['operating','生活CF'],['investing','投資CF'],['financing','財務CF'],
    ['unclassified','未分類CF'],['net','純CF'],['balanceDelta','残高増減'],['adjustment','調整差額'],
    ['ending','期末資金'],['checkDiff','照合差額']];
  const bridgeFields = ['opening','operating','investing','financing','unclassified','adjustment','ending'];
  const bridgeLabels = ['期首','生活','投資','財務','未分類','調整','期末'];
  const pickupNames = [['income','収入'],['expense','支出'],['balance','収支'],
    ['fixed','固定費'],['variable','変動費'],['event','イベント費']];
  const precise = new Intl.NumberFormat('ja-JP',{maximumFractionDigits:6});
  const measurement = (value,unit = '') => number(value) ? precise.format(value) + (unit ? ' ' + unit : '') : '—';
  const shortMonth = key => key.slice(2).replace('-','/');
  const showText = value => value || '—';
  const scroll = (child,label) => h('div',{class:'finance-detail-scroll',tabindex:'0','aria-label':label},child);

  function choiceControl(label, entries, draw) {
    const select = h('select',{'aria-label':label},entries.map(([value,name]) => h('option',{value},name)));
    const display = h('div',{class:'finance-choice-content'});
    let selected = entries[0][0];
    const refresh = () => {
      if (display.querySelector('.finance-plot')) plots = [];
      display.replaceChildren(...[].concat(draw(selected)));
      layoutTablePages(display);
      plots.forEach(draw => draw());
    };
    select.onchange = () => {
      selected = select.value;
      refresh();
    };
    refresh();
    const element = h('div',{class:'finance-choice'},
      h('label',{class:'finance-choice-label'},h('span',{},label),select),display);
    return {element,refresh};
  }
  function chooser(label, entries, draw) {
    return choiceControl(label,entries,draw).element;
  }
  function monthChoices(label,records,draw,latestLabel = '（最新）') {
    if (!records.length) return h('p',{class:'sv-missing'},'表示できる集計がありません');
    const choices = records.slice().reverse();
    return chooser(label,choices.map(({month},i) => [month,period(month) + (i === 0 ? latestLabel : '')]),
      month => draw(choices.find(item => item.month === month)));
  }
  function fieldsGrid(fields) {
    return h('dl',{class:'finance-field-grid'},fields.map(([label,value]) =>
      h('div',{},h('dt',{},label),h('dd',{},value))));
  }
  const monthKey = ordinal => Math.floor((ordinal-1)/12) + '-' + String((ordinal-1)%12+1).padStart(2,'0');
  function timeline(keys) {
    const start = index(keys[0]);
    return Array.from({length:index(latest(keys))-start+1},(_,i) => monthKey(start+i));
  }
  function byMonth(records,keys) {
    const lookup = new Map(records.map(item => [item.month,item]));
    return keys.map(month => lookup.get(month) || {month});
  }
  function financeRankTable(rows) {
    const percent = new Intl.NumberFormat('ja-JP',{style:'percent',maximumFractionDigits:2});
    return pagedTable(['順位','支払先','金額','構成比'],rows.map(([rank,label,value,share]) =>
      [rank,h('span',{class:'finance-vendor-name',title:label},label),amount(value),
        number(share) ? percent.format(share) : '—']),[0,2,3]);
  }
  function details(title, children) {
    const tables = [].concat(children);
    const paginate = child => {
      const grid = child.querySelector('table');
      return grid ? panel(child.querySelector('h2').textContent,paginateTable(grid)) : paginateTable(child);
    };
    const entries = tables.length === 1 ? [] : tables.map((item,i) => [String(i),item.querySelector('h2').textContent]);
    const pages = tables.map(paginate);
    const content = pages.length === 1 ? pages[0] : chooser('明細',entries,selected => {
      pages.forEach((page,i) => { page.hidden = i !== Number(selected); });
      return pages;
    });
    const detail = h('details',{class:'finance-details'},h('summary',{},title),
      h('div',{class:'finance-detail-panel'},content));
    detail.ontoggle = () => {
      if (detail.open) layoutTablePages(detail);
    };
    return detail;
  }
  function moneyTable(headings, values) {
    return table(headings,values.map(([label,...amounts]) => [label,...amounts.map(compactAmount)]),
      headings.map((_,i) => i).slice(1));
  }
  function historyAxis(keys) {
    return {short:keys.map((key,i) => i === keys.length - 1 ? key.replace('-','/') :
      (i === 0 || key.endsWith('-01')) && i < keys.length - 5 ? key.slice(0,4) : ''), allLabels:true};
  }
  function recentAxis(keys) {
    return {short:keys.map(shortMonth),allLabels:false};
  }
  function peakIndex(values) {
    return values.reduce((peak,value,i) => number(value) && (peak < 0 || value > values[peak]) ? i : peak,-1);
  }
  function sumAvailable(values) {
    const amounts = values.filter(number);
    return amounts.length ? amounts.reduce((total,value) => total + value,0) : null;
  }
  function expenseStacks(groups, keys) {
    const expenses = groups.filter(item => item.category !== '収入');
    const ordered = expenses.map(item => ({item,total:sumAvailable(item.points.slice(-recentMonths).map(point => point.amount))}))
      .sort((a,b) => (b.total ?? -Infinity) - (a.total ?? -Infinity));
    const rest = ordered.slice(leadingCategories).map(({item}) => item);
    const leading = ordered.slice(0,leadingCategories).map(({item},i) => series(item.points,'amount',
      rest.length && item.category === 'その他' ? 'その他（元分類）' : item.category,categoryColors[i]));
    if (rest.length) leading.push({label:'その他',color:'#667288',
      values:keys.map((_,i) => sumAvailable(rest.map(item => item.points[i].amount)))});
    return {bars:leading,rest};
  }
  function categoryTables(months, groups) {
    const years = [...new Set(months.map(month => month.slice(0,4)))].reverse();
    return years.map(year => {
      const selected = months.map((month,i) => ({month,i})).filter(entry => entry.month.startsWith(year + '-'));
      return panel(year + '年',moneyTable(['大分類',...selected.map(({month}) => monthNumber(month))],
        groups.map(item => [item.category,...selected.map(({i}) => item.points[i].amount)])));
    });
  }

  function yoySections(groups) {
    const sections = new Map();
    for (const item of groups) {
      // The annual DRILL projection joins the parent and child with this separator.
      const boundary = item.category.indexOf(' / ');
      const parent = boundary < 0 ? '大分類の記載なし' : item.category.slice(0,boundary);
      const name = boundary < 0 ? item.category : item.category.slice(boundary + 3);
      if (!sections.has(parent)) sections.set(parent,[]);
      sections.get(parent).push({...item,name});
    }
    return [...sections].map(([parent,items]) => ({parent,items}));
  }

  function packSections(sections, capacity) {
    const pages = [];
    const headingRows = 2.2;
    for (const {parent,items} of sections) {
      let firstPage = 0;
      for (let start = 0; start < items.length;) {
        const count = Math.min(items.length - start,Math.floor(capacity - headingRows));
        const cost = count + headingRows;
        let pageIndex = pages.findIndex((page,i) => i >= firstPage && page.remaining >= cost);
        if (pageIndex < 0) {
          pageIndex = pages.length;
          pages.push({sections:[],remaining:capacity});
        }
        const page = pages[pageIndex];
        page.sections.push({parent,items:items.slice(start,start + count)});
        page.remaining -= cost;
        firstPage = pageIndex + 1;
        start += count;
      }
    }
    return pages.map(page => page.sections);
  }

  function rotatingSections(capacity, buildPage, draw) {
    const position = h('span',{class:'finance-page-counter'});
    const display = h('div',{class:'finance-page-body'});
    const region = h('section',{class:'finance-rotation',style:'--finance-yoy-row-height:' + yoyRowHeightEm + 'em'},display);
    let pages;
    let rows;
    let timer;
    const schedule = () => {
      window.clearTimeout(timer);
      if (pages.length < 2) return;
      const nextAt = Math.max(pagingState.changedAt + pageIntervalMs,pagingState.pausedUntil);
      timer = window.setTimeout(() => {
        timer = undefined;
        if (board.hidden) return;
        if (display.querySelector('details[open]')) {
          pagingState.changedAt = Date.now();
          schedule();
          return;
        }
        pagingState.index = (pagingState.index + 1) % pages.length;
        pagingState.changedAt = Date.now();
        show();
      },Math.max(0,nextAt - Date.now()));
    };
    const show = () => {
      display.replaceChildren(...[].concat(draw(pages[pagingState.index])));
      position.textContent = (pagingState.index + 1) + ' / ' + pages.length;
      position.hidden = pages.length < 2;
      schedule();
    };
    region.onpointerdown = () => {
      pagingState.pausedUntil = Date.now() + touchPauseMs;
      schedule();
    };
    layoutPages = () => {
      const next = capacity(display);
      if (rows === next) return;
      rows = next;
      pages = buildPage(rows);
      pagingState.index = Math.min(pagingState.index,pages.length - 1);
      if (pagingState.changedAt === null) pagingState.changedAt = Date.now();
      show();
    };
    resumePaging = () => {
      if (timer !== undefined) return;
      pagingState.changedAt = Date.now();
      schedule();
    };
    stopPaging = () => window.clearTimeout(timer);
    return {region,position};
  }

  function yoyTable(parent, items, year, months) {
    const rows = items.map(({name,points,total}) => {
      const actual = series(points,'actual',String(year),blue);
      const prior = series(points,'prior',String(year - 1),muted,{dash:'5 4'});
      const spark = SignageChart.financeSparkline(name,months,actual,prior,amount);
      return [name,spark,compactAmount(total.actual),compactAmount(total.prior),
        {value:delta(total.change,compactAmount),className:missing(total.change) || spendSign(total.change)}];
    });
    return panel(parent,table(['中分類','1〜12月',year + '年 計',(year - 1) + '年 計','前年差'],rows,[2,3,4]));
  }

  function forecastValues(actual, forecast) {
    // Start each forecast segment at the adjacent actual point only when both exist.
    return forecast.map((value,i) => number(value) ? value :
      number(forecast[i + 1]) && number(actual[i]) ? actual[i] : null);
  }

  function dashboardCharts(months, closedMonth) {
    const monthly = months.map(month => {
      const isActual = month.month <= closedMonth && (number(month.income) || number(month.expense));
      const income = isActual ? month.income : month.incomeForecast;
      const expense = isActual ? month.expense : month.expenseForecast;
      return {isActual, income:number(income) ? Math.abs(income) : null,
        expense:number(expense) ? 0 - Math.abs(expense) : null,
        net:number(income) && number(expense) ? income - expense : null};
    });
    const drawn = monthly.map(item => number(item.income) || number(item.expense));
    const gaps = drawn.flatMap((available,i) => available ? [] : [i]);
    const actual = monthly.map(item => item.isActual ? item.net : null);
    const forecast = monthly.map(item => item.isActual ? null : item.net);
    const opacity = 0.38;
    const dash = '7 5';
    const bars = [['income','収入',blue],['expense','支出',negative]].map(([key,label,color]) =>
      series(monthly,key,label,color,{
        opacities:monthly.map(item => item.isActual ? 1 : opacity),
        captions:monthly.map(item => label + (item.isActual ? ' 実績' : ' 見込み'))
      }));
    const total = months.map(item => item.month <= closedMonth ? item.cumulative : null);
    const totalForecast = months.map(item => item.month > closedMonth ? item.cumulativeFinal : null);
    const base = {...yens, labels:months.map(record => record.month), tight:true, allLabels:true,
      narrowLabels:months.map(record => String(Number(record.month.slice(5))))};
    return [
      graph('月別収支',{
        ...base, bars, gapSlots:gaps, gapLabel:'—', lines:[
          {label:'純収支 見込み',color:ink,values:forecastValues(actual,forecast),dash,hollow:true},
          {label:'純収支 実績',color:ink,values:actual}
        ]
      },{year:true, legendItems:[
        ...bars, {label:'淡色の棒は見込み',color:ink,opacity},
        {label:'純収支 実績',color:ink,line:true}, {label:'純収支 見込み',color:ink,dash},
        ...(gaps.length ? [{label:'— 欠測',color:'transparent'}] : [])
      ]}),
      graph('累計収支',{
        ...base, lines:[
          series(months,'cumulativePrior','前年',muted,{dash:'2 5',dotted:true}),
          {label:'当年 見込み',color:ink,values:forecastValues(total,totalForecast),dash,hollow:true},
          {label:'当年 実績',color:blue,values:total}
        ]
      },{year:true})
    ];
  }

  function dashboardLedger(wallet, budget, recent) {
    const availableAmount = value => number(value) ? amount(value) : '未取得';
    const date = value => dashboardDate.format(new Date(value));
    const rate = budget?.rate;
    const progress = number(rate) ? decimal.format(rate * 100) + '%' : '未取得';
    const budgetTrack = number(rate) ? h('div',{class:'finance-dashboard-budget-track',
      role:'img','aria-label':'月予算の消化率 ' + progress},
      h('div',{class:rate > 1 ? 'is-over' : '',style:'width:' + Math.min(rate * 100,100) + '%'})) : null;
    return h('aside',{class:'finance-dashboard-ledger'},
      panel('家族のおさいふ',[
        h('div',{class:'finance-dashboard-value ' + missing(wallet?.balance)},availableAmount(wallet?.balance)),
        h('p',{class:'finance-dashboard-meta'},wallet?.asOf ? '残高基準 ' + date(wallet.asOf) : '残高基準 未取得')
      ]),
      panel('カード利用料の予算達成度',[
        h('div',{class:'finance-dashboard-budget-heading'},
          h('div',{class:'finance-dashboard-value ' + (rate > 1 ? 'sv-negative' : missing(rate))},progress),
          h('span',{class:'finance-dashboard-meta'},number(budget?.daysLeft)
            ? period(budget.month) + ' · 月末まで ' + budget.daysLeft + '日' : '残り日数 未取得')),
        budgetTrack,
        h('div',{class:'finance-dashboard-budget-totals'},
          h('span',{},'当月利用 ' + availableAmount(budget?.spent)),
          h('span',{},'月予算 ' + availableAmount(budget?.monthlyBudget)))
      ]),
      panel('直近利用3件',recent?.length ? h('ul',{class:'finance-dashboard-recent'},recent.map(item => {
        const merchant = item.merchant.trim();
        const user = item.user?.trim() ? item.user : '';
        const at = new Date(item.at);
        const time = dashboardDate.formatToParts(at)
          .filter(part => part.type === 'hour' || part.type === 'minute').map(part => part.value).join(':');
        const when = time === '00:00' ? dashboardDay.format(at) : date(item.at);
        const detail = [when,item.cardType,merchant && user].filter(Boolean).join(' · ');
        return h('li',{},h('div',{},
          h('div',{class:'finance-dashboard-merchant'},merchant || user || '—'),
          h('div',{class:'finance-dashboard-meta'},detail)),h('strong',{},amount(item.amount)));
      })) :
        h('p',{class:'finance-dashboard-meta'},recent ? '利用記録なし' : '未取得')));
  }

  function fitPopio() {
    const brief = popio?.parentElement;
    if (!brief) return;
    const area = popio.getBoundingClientRect();
    const label = popioLabel.hidden ? null : popioLabel.getBoundingClientRect();
    const fits = popioReady && typeof SignageView.textRects === 'function' && area.width > 0 && area.height > 0 &&
      (!label || label.left >= brief.getBoundingClientRect().left) &&
      Array.from(brief.children).filter(element => element !== popio).every(element =>
        SignageView.textRects(element).every(text => text.right + popioTextGapPx <= area.left &&
          (!label || text.bottom <= label.top || text.top >= label.bottom ||
            text.right + popioTextGapPx <= label.left)));
    popio.classList.toggle('is-visible', fits);
  }

  function dashboardPopio(rate, riskEmoji) {
    const [label, color] = (rate > 1 ? ['予算オーバー','sv-negative']
      : rate >= .8 ? ['予算に注意','sv-caution']
      : popioRisks.get(riskEmoji.replace(/\uFE0F/g, ''))) || ['',''];
    if (!popio) {
      popioLabel = h('span');
      const image = h('img',{class:'is-entering',alt:'ぽぴお'});
      popio = h('span',{class:'finance-dashboard-popio'},popioLabel,image);
      image.addEventListener('load', () => {
        popioReady = true;
        fitPopio();
      });
      image.addEventListener('error', () => {
        popioReady = false;
        fitPopio();
        popio = null; // recreate (and retry the image) on the next refresh
      });
      image.addEventListener('animationend', () => image.classList.remove('is-entering'));
      image.src = popioImageSrc;
    }
    popioLabel.textContent = label;
    popioLabel.setAttribute('class', ['finance-dashboard-popio-label',color].filter(Boolean).join(' '));
    popioLabel.hidden = !label;
    return popio;
  }

  let cashflowRange;
  function readCashflowRange() {
    try { return JSON.parse(window.localStorage.getItem(cashflowRangeKey)); }
    catch (_) { return null; }
  }
  function saveCashflowRange(range) {
    cashflowRange = range;
    try { window.localStorage.setItem(cashflowRangeKey,JSON.stringify(range)); }
    catch (_) { /* The current selection still works without storage. */ }
  }

  function cashflowRangeBar(years, keys, getRange, choose) {
    const presets = years.map(year => [{mode:'year',year},year + '年']);
    presets.push([{mode:'all'},'全期間'],[{mode:'range'},'期間指定']);
    const buttons = presets.map(([preset,label]) => {
      const button = h('button',{type:'button'},label);
      button.onclick = () => {
        const {range,from,to} = getRange();
        if (range.mode === preset.mode && range.year === preset.year) return;
        choose(preset.mode === 'range' ? {mode:'range',from,to} : preset);
      };
      return button;
    });
    const selectMonth = label => h('select',{'aria-label':label},keys.map(key => h('option',{value:key},period(key))));
    const start = selectMonth('開始年月');
    const end = selectMonth('終了年月');
    start.onchange = () => choose({mode:'range',from:start.value,to:start.value > end.value ? start.value : end.value});
    end.onchange = () => choose({mode:'range',from:end.value < start.value ? end.value : start.value,to:end.value});
    const dates = h('div',{class:'finance-cf-dates'},
      h('label',{},h('span',{},'開始年月'),start),h('label',{},h('span',{},'終了年月'),end));
    const element = h('div',{class:'finance-cf-range','aria-label':'表示期間',role:'group'},
      h('div',{class:'finance-cf-presets'},buttons),dates);
    function sync() {
      const {range,from,to} = getRange();
      buttons.forEach((button,i) => {
        const [preset] = presets[i];
        button.setAttribute('aria-pressed',range.mode === preset.mode && range.year === preset.year);
      });
      dates.hidden = range.mode !== 'range';
      start.value = from;
      end.value = to;
    }
    sync();
    return {element,sync};
  }

  function cashflowBridgeGraph(month, steps, scope = '') {
    return graph(period(month) + 'の資金増減' + scope,{
      ...yens,labels:steps.map(item => item.step),short:bridgeLabels,steps,allLabels:true
    });
  }
  function cashflowBridgeSteps(item) {
    return bridgeSteps.map(([step,order,kind],i) => ({step,order,kind,amount:item[bridgeFields[i]]}));
  }
  const noCashflowBridge = () => h('p',{class:'sv-missing'},'この期間の資金増減はありません');

  function cashflowBridgeDetail(history, bridge, fallback) {
    const records = history.slice().reverse();
    if (fallback && !records.some(item => item.month === fallback.month)) {
      records.push({month:fallback.month,...Object.fromEntries(bridgeFields.map((key,i) => [key,fallback.steps[i].amount]))});
    }
    if (!records.length) return noCashflowBridge();
    const choices = records.map(({month}) => [month,period(month)]);
    if (!bridge) choices.unshift(['','月を選択']);
    else {
      const initial = choices.findIndex(([month]) => month === bridge.month);
      choices.unshift(...choices.splice(initial,1));
    }
    return chooser('資金増減の月',choices,month => {
      if (!month) return noCashflowBridge();
      const item = records.find(record => record.month === month);
      return [h('h2',{},'管理対象銀行 · 月次'),
        fieldsGrid([['集計日',showText(item.periodDate)],['開始日',showText(item.startDate)],['終了日',showText(item.endDate)],
          ...bridgeNames.map(([key,name]) => [name,amount(item[key])])]),
        cashflowBridgeGraph(month,cashflowBridgeSteps(item))];
    });
  }

  function cashflowOverview(months, history, range, bridge, legacyBridge) {
    const sourceKeys = months.map(item => item.month);
    const keys = [];
    const gaps = new Map();
    for (const key of sourceKeys) {
      if (keys.length && index(key) > index(latest(keys))+1) {
        const first = monthKey(index(latest(keys))+1);
        const last = monthKey(index(key)-1);
        gaps.set(keys.length,first === last ? period(first) : span([first,last]));
        keys.push(null);
      }
      keys.push(key);
    }
    const plotMonths = byMonth(months,keys);
    const net = months.map(item => item.net);
    const total = sumAvailable(net);
    const end = latest(months);
    const start = months[0].month;
    const missingMonths = index(end.month) - index(start) + 1 - net.filter(number).length;
    const countNote = missingMonths ? `欠測${missingMonths}か月を除く` : '';
    const note = [gaps.size ? '網掛けは省略した欠測期間　' + [...gaps.values()].join('、') : '',
      net.some(value => !number(value)) ? '分類済み純CFの欠測月も網掛け' : '',
      range.mode === 'all' ? countNote : ''].filter(Boolean).join(' · ');
    const opening = history.find(item => item.month === start)?.opening;
    const ending = history.find(item => item.month === end.month)?.ending;
    const cashKpi = (label, value, className, note) =>
      kpi(label,number(value) ? amount(value) : '未取得',missing(value) || className,note);
    const endLabel = period(end.month) + ' 分類済み純CF';
    const kpis = range.mode === 'all' ? [
      kpi(endLabel,amount(end.net),missing(end.net) || sign(end.net)),
      kpi(period(legacyBridge.month) + ' 期初資金',amount(legacyBridge.steps[0].amount),missing(legacyBridge.steps[0].amount)),
      kpi(period(legacyBridge.month) + ' 期末資金',amount(latest(legacyBridge.steps).amount),missing(latest(legacyBridge.steps).amount))
    ] : [
      cashKpi('選択期間 分類済み純CF合計',total,sign(total),countNote && h('small',{class:'finance-source-note'},countNote)),
      cashKpi(endLabel,end.net,sign(end.net)),
      cashKpi(period(start) + ' 期初資金',opening),
      cashKpi(period(end.month) + ' 期末資金',ending)
    ];
    return [h('div',{class:'sv-kpis finance-kpis finance-cf-kpis' + (range.mode === 'all' ? ' finance-cf-kpis-all' : '')},kpis),
      split(graph('月次キャッシュフロー · ' + span(sourceKeys),{
        ...yens,labels:keys.map((key,i) => key || gaps.get(i)),short:keys.map(key => key ? shortMonth(key) : ''),
        gapSlots:plotMonths.flatMap((item,i) => number(item.net) ? [] : [i]),stacked:true,
        bars:[series(plotMonths,'operating','生活CF',blue),series(plotMonths,'investing','投資CF','#985114'),
          series(plotMonths,'financing','財務CF','#764781'),series(plotMonths,'unclassified','未分類CF','#227179')],
        lines:[series(plotMonths,'net','分類済み純増減',ink)]
      },{note}),bridge ? cashflowBridgeGraph(bridge.month,bridge.steps,' · 管理対象銀行') :
        panel('資金増減 · 管理対象銀行',noCashflowBridge())),
      ...(bridge ? [table(bridgeLabels,[bridge.steps.map(item => ({
        value:item.kind.startsWith('Balance') ? amount(item.amount) : delta(item.amount,amount),
        className:missing(item.amount) || (item.kind.startsWith('Balance') ? '' : sign(item.amount))}))],[0,1,2,3,4,5,6])] : [])
    ];
  }

  function renderCashflow({months,bridgeMonth,steps,history = []}) {
    const keys = months.map(item => item.month);
    const years = [...new Set(keys.map(key => Number(key.slice(0,4))))];
    const available = new Set(keys);
    const valid = range => range?.mode === 'all' || range?.mode === 'year' && years.includes(range.year) ||
      range?.mode === 'range' && available.has(range.from) && available.has(range.to) && range.from <= range.to;
    if (cashflowRange === undefined) cashflowRange = readCashflowRange();
    // Keep only the fields of each mode so the bar always shows the restored choice.
    const canonical = value => value.mode === 'all' ? {mode:'all'} : value.mode === 'year' ?
      {mode:'year',year:value.year} : {mode:'range',from:value.from,to:value.to};
    cashflowRange = valid(cashflowRange) ? canonical(cashflowRange) : null;
    let range = cashflowRange || {mode:'year',year:latest(years)};
    const bounds = () => {
      if (range.mode === 'range') return range;
      const selected = range.mode === 'all' ? keys : keys.filter(key => Number(key.slice(0,4)) === range.year);
      return {from:selected[0],to:latest(selected)};
    };
    const legacyBridge = {month:bridgeMonth,steps};
    const display = choiceControl('表示',['グラフ','月次CF明細','資金増減明細'].map((name,i) => [String(i),name]),selected => {
      const {from,to} = bounds();
      const inRange = ({month}) => range.mode === 'all' || month >= from && month <= to;
      const selectedMonths = months.filter(inRange);
      if (selected === '1') return panel(span([from,to]),
        pagedTable(['月',...cashNames.map(([,name]) => name)],selectedMonths.slice().reverse().map(item =>
          [item.month,...cashNames.map(([key]) => amount(item[key]))]),cashNames.map((_,i) => i+1)));
      const selectedHistory = history.filter(inRange);
      const end = selectedHistory.find(item => item.month === to);
      const fallback = inRange(legacyBridge) ? legacyBridge : null;
      // 全期間 keeps the previous bridge (bridgeMonth/steps) exactly.
      const bridge = range.mode === 'all' ? legacyBridge : end ? {month:to,steps:cashflowBridgeSteps(end)} : fallback;
      if (selected === '0') return cashflowOverview(selectedMonths,selectedHistory,range,bridge,legacyBridge);
      return cashflowBridgeDetail(selectedHistory,bridge,fallback);
    });
    const bar = cashflowRangeBar(years,keys,() => ({range,...bounds()}),next => {
      if (!valid(next)) return;
      range = canonical(next);
      saveCashflowRange(range);
      bar.sync();
      display.refresh();
    });
    return [bar.element,display.element];
  }

  const renderers = {
    finance_dashboard({brief,year,closedMonth,outlook,months,wallet,cardBudget,recentCardUses},meta) {
      const budget = cardBudget?.month === monthAt(meta.now || new Date()) ? cardBudget : null;
      return [
        h('section',{class:'finance-dashboard-top'},
          h('div',{class:'finance-dashboard-brief'},h('h2',{},period(brief.month) + 'の家計'),
            h('p',{class:'finance-dashboard-state'},
              [brief.risk && !brief.status.includes(brief.risk) ? brief.risk : '',brief.status || '—'].filter(Boolean).join(' ')),
            h('p',{class:'finance-comment'},brief.comment || '—'),
            h('div',{class:'finance-dashboard-brief-totals'},
              h('span',{},'収入 ' + amount(brief.income)),h('span',{},'支出 ' + amount(brief.expense)),
              h('span',{},'収支 ' + amount(brief.balance))),
            dashboardPopio(budget?.rate,brief.risk)),
          h('div',{class:'finance-dashboard-outlook'},h('h2',{},year + '年 年間着地見込み'),
            h('div',{class:'sv-kpis finance-kpis'},
              kpi('支出',amount(outlook.expense)),kpi('収入',amount(outlook.income)),
              kpi('収支',amount(outlook.balance),sign(outlook.balance))))),
        h('div',{class:'finance-dashboard-grid'},
          h('section',{class:'finance-dashboard-charts'},dashboardCharts(months,closedMonth)),
          dashboardLedger(wallet,budget,recentCardUses)),
        details('月別明細 · 実績・見込み・最終・前年比較（円）',
          moneyTable(['指標',...months.map(item => monthNumber(item.month))],
            plMetrics.map(([key,label]) => [label,...months.map(item => item[key])])))
      ];
    },
    finance_cashflow:renderCashflow,
    finance_pickup({month,items,periods}) {
      const breakdown = ({summary,changes = {},items}) => {
        const analysis = summary ? h('section',{class:'finance-pickup-summary'},
          fieldsGrid(pickupNames.map(([key,name]) => [name,h('span',{},amount(summary[key]),
            h('small',{},'前月差 ' + delta(changes[key],amount)))])),
          h('p',{class:'finance-pickup-diagnosis'},showText(summary.diagnosis) + ' · リスク ',
            risk(summary.risk).value + ' · 主因 ' + showText(summary.cause) + ' · 更新 ' + showText(summary.updated)),
          h('p',{},'月次診断　' + showText(summary.story)),
          h('p',{},'共有コメント　' + showText(summary.comment))) : null;
        const dates = new Set(items.map(item => item.updated || ''));
        const commonUpdate = dates.size === 1 ? dates.values().next().value : '';
        const intro = analysis || commonUpdate ? h('div',{class:'finance-pickup-intro'},analysis,
          commonUpdate ? h('small',{class:'finance-pickup-update'},'診断行の更新 ' + commonUpdate) : null) : null;
        return pagedTable(['種別・分類','理由','金額','前月差','リスク'],items.map(item => [
          h('div',{},kinds.get(item.kind) || item.kind || '—',
            h('small',{},([item.categoryL,item.categoryM].filter(Boolean).join(' / ') || item.category || '—') +
              ' · 優先度 ' + (item.priority ?? '—')),
            commonUpdate ? null : h('small',{},'更新 ' + showText(item.updated))),
          h('div',{},h('strong',{},showText(item.title)),'　'+showText(item.detail)),
          {value:amount(item.amount),className:missing(item.amount)},delta(item.change,amount),risk(item.risk)
        ]),[2,3],intro);
      };
      return periods ? monthChoices('対象月',periods,breakdown) : panel(period(month),breakdown({items}));
    },
    finance_trend_total({months}) {
      const keys = months.map(item => item.month);
      const last = latest(months);
      const recent = months.slice(-recentMonths);
      const recentKeys = keys.slice(-recentMonths);
      const peak = peakIndex(months.map(item => item.expense));
      return [
        h('div',{class:'sv-kpis finance-kpis finance-two-kpis'},
          kpi(period(last.month) + ' 支出',amount(last.expense),missing(last.expense)),
          kpi('12か月移動平均',amount(last.average),missing(last.average))),
        graph('月別の支出 · ' + span(recentKeys),{...yens,labels:recentKeys,...recentAxis(recentKeys),tight:true,
          bars:[series(recent,'expense','支出',negative)],lines:[series(recent,'average','12か月移動平均',blue)]}),
        graph('全期間 · ' + span(keys),{...yens,labels:keys,...historyAxis(keys),axisSize:15,compact:true,tight:true,
          overview:true,bars:[series(months,'expense','支出',negative)],
          lines:[series(months,'average','12か月移動平均',blue)],
          highlight:peak < 0 ? null : {index:peak,value:months[peak].expense,text:period(keys[peak]) + '  ' + amount(months[peak].expense)}
        },{showLegend:false}),
        details('月別明細（円）',moneyTable(['月','支出','12か月移動平均','入金（IN）','出金（OUT）','差引（Net）'],
          months.map(item => [period(item.month),item.expense,item.average,item.income,item.outflow,item.net])))
      ];
    },
    finance_trend_category({months,series:groups}) {
      const {bars,rest} = expenseStacks(groups,months);
      const recent = months.slice(-recentMonths);
      const totals = months.map((_,i) => sumAvailable(bars.map(bar => bar.values[i])));
      const peak = peakIndex(totals);
      return [
        graph('大分類別支出 · ' + span(recent),{...yens,labels:recent,...recentAxis(recent),tight:true,
          stacked:true,bars:bars.map(bar => ({...bar,values:bar.values.slice(-recentMonths)}))}),
        rest.length ? h('p',{class:'finance-other-categories'},'その他の内訳　' + rest
          .map(item => item.category === 'その他' ? 'その他（元分類）' : item.category).join('、')) : null,
        graph('全期間 · ' + span(months),{...yens,labels:months,...historyAxis(months),axisSize:15,compact:true,tight:true,
          overview:true,stacked:true,bars,highlight:peak < 0 ? null :
            {index:peak,value:sumAvailable(bars.map(bar => bar.values[peak]).filter(value => value >= 0)),
              text:period(months[peak]) + '  ' + amount(totals[peak])}
        },{showLegend:false}),
        details('大分類別の月別明細（円）',categoryTables(months,groups))
      ];
    },
    finance_trend_yoy({year,closedMonth,months,series:groups}) {
      const sections = yoySections(groups);
      const capacity = display => {
        const rowHeight = yoyRowHeightEm * parseFloat(window.getComputedStyle(display).fontSize);
        return Math.max(4,Math.floor((display.clientHeight - 52) / rowHeight));
      };
      const {region,position} = rotatingSections(capacity,rows => packSections(sections,rows),page => [
        ...page.map(({parent,items}) => yoyTable(parent,items,year,months)),
        details('月別明細（円）',page.map(({parent,items}) => panel(parent,moneyTable(
          ['中分類・指標',...months.map(monthNumber)],items.flatMap(({name,points}) => [
            [name + ' · ' + year + '年',...points.map(point => point.actual)],
            [name + ' · ' + (year - 1) + '年',...points.map(point => point.prior)],
            [name + ' · 前年差',...points.map(point => point.change)]
          ])))))
      ]);
      return [
        h('div',{class:'finance-subhead'},h('h2',{},'中分類別支出 ' + groups.length + '分類 · ' + year + '年は' + monthNumber(closedMonth) + 'まで'),
          legend([{label:year + '年',color:blue,line:true},{label:(year-1) + '年',color:muted,dash:true}]),
          h('div',{class:'finance-yoy-meta'},h('span',{},'金額 円'),position)),
        region
      ];
    },
    finance_utility({months,series:groups,bills}) {
      const keys = timeline(months);
      const trend = () => [
        h('div',{class:'finance-subhead'},h('h2',{},'請求月別 · ' + span(months)),
          legend([{label:'金額（左軸）',color:blue},{label:'使用量（右軸）',color:positive,line:true}])),
        h('div',{class:'finance-grid finance-utility-grid',style:'--utility-count:' + Math.min(3,groups.length)},groups.map(item => {
          const points = byMonth(item.points.map((point,i) => ({month:months[i],...point})),keys);
          return graph(item.category,{...yens,labels:keys,short:keys.map(shortMonth),compact:true,
            bars:[series(points,'amount','金額',blue)],
            lines:[series(points,'used','使用量',positive,{secondary:true,format:value => measurement(value,item.unit)})],
            rightUnit:item.unit || '使用量'}, {showLegend:false});
        })),
        panel(period(latest(months)) + 'の請求',table(['種別','金額','使用量','単価'],groups.map(({category,unit,points}) => {
          const point = latest(points);
          return [category,amount(point.amount),measurement(point.used,unit),measurement(point.unitPrice,unit ? '円/' + unit : '円')];
        }),[1,2,3]))
      ];
      if (!bills) return trend();
      const records = months.map(month => ({month,bills:bills.filter(bill => bill.month === month)}));
      return chooser('表示',[['trend','請求月別グラフ'],['bills','請求明細']],view => view === 'trend' ? trend() :
        monthChoices('請求月',records,({bills}) => chooser('請求',bills.map((item,i) =>
          [String(i),item.category + ' · ' + item.date + ' · ' + amount(item.amount)]),id => {
          const bill = bills[Number(id)];
          const unit = groups.find(item => item.category === bill.category)?.unit || '';
          return scroll(fieldsGrid([
            ['請求月',period(bill.month)],['請求日',bill.date],['種別',bill.category],['請求額',amount(bill.amount)],
            ['使用量',measurement(bill.used,unit)],['請求単価',measurement(bill.unitPrice,unit ? '円/' + unit : '円')],
            ['昼間使用量',measurement(bill.daytimeUsed,unit)],['夜間使用量',measurement(bill.nighttimeUsed,unit)],
            ['昼間料金',measurement(bill.daytimeCharge,'円')],['夜間料金',measurement(bill.nighttimeCharge,'円')],
            ['基本料金',measurement(bill.basicCharge,'円')],['燃料費調整',measurement(bill.fuelAdjustment,'円')],
            ['再エネ賦課金',measurement(bill.renewableSurcharge,'円')],['使用日数',measurement(bill.usageDays,'日')],
            ['使用開始日',showText(bill.usageStart)],['使用終了日',showText(bill.usageEnd)],
            ['検針日',showText(bill.reading)],['次回検針日',showText(bill.nextReading)],
            ['供給会社',showText(bill.provider)],['料金プラン',showText(bill.plan)],['メモ',showText(bill.memo)]
          ]),'請求明細');
        })));
    },
    finance_vendor_rank({month,window,current,overall,rankings},meta) {
      const compatRows = items => items.map((item,i) => [i+1,item.label,item.amount,null]);
      const stopped = index(month) < index(monthAt(meta.now || new Date())) - 1;
      const updated = '表の最終更新月: ' + period(month) + (stopped ? '（以降未更新）' : '');
      const monthlyPanel = children => panel('月間ランキング',[
        h('p',{class:'finance-source-note'},updated),children]);
      if (!rankings) return split(panel(window,financeRankTable(compatRows(overall))),
        monthlyPanel(financeRankTable(compatRows(current))));
      const monthly = rankings.monthly.map(group => ({month:group.period,rows:group.rows}));
      const annual = rankings.annual.slice().reverse();
      const totals = chooser('集計',[['recent',window],['all','全期間'],['annual','年間']],key => {
        if (key === 'annual') {
          if (!annual.length) return h('p',{class:'sv-missing'},'表示できる集計がありません');
          return chooser('対象年',annual.map(group => [group.period,group.period + '年']),
            year => {
              const group = annual.find(item => item.period === year);
              return panel(year + '年 · ' + group.rows.length + '件',financeRankTable(group.rows));
            });
        }
        const rows = rankings[key];
        return panel((key === 'recent' ? window : '全期間') + ' · ' + rows.length + '件',financeRankTable(rows));
      });
      return split(totals,monthlyPanel(monthChoices('対象月',monthly,({rows}) =>
        financeRankTable(rows),'（表の最終月）')));
    },
    finance_spend_rank({month,items}) {
      return panel(period(month),[
        h('div',{class:'finance-legend'},
          h('span',{class:'sv-negative'},'▲ 支出増'),h('span',{class:'sv-positive'},'▼ 支出減')),
        table(['順位','大分類','支出','前年同月支出','前年同月差','前年同月比'],
          items.map((item,i) => [number(item.amount) ? i + 1 : '—',item.category,amount(item.amount),amount(item.prior),
            {value:delta(item.change,amount),className:missing(item.change) || spendSign(item.change)},
            {value:delta(item.changeRate,value => decimal.format(value * 100) + '%'),
              className:missing(item.changeRate) || spendSign(item.changeRate)}]),[0,2,3,4,5])
      ]);
    }
  };

  const board = document.querySelector('[data-finance-view]');
  if (board) {
    const {financeView:view} = board.dataset;
    const status = board.querySelector('.sv-status');
    const content = board.querySelector('.sv-content');
    const redraw = () => {
      if (board.hidden) return;
      layoutPages?.();
      layoutTablePages(content);
      plots.forEach(draw => draw());
      if (view === 'finance_dashboard') fitPopio();
    };
    const rotatesTables = ['finance_cashflow','finance_pickup','finance_vendor_rank'].includes(view);
    let shownSnapshot;
    if (rotatesTables) {
      content.addEventListener('pointerdown',event => {
        if (event.pointerType === 'touch') scheduleTablePages(touchPauseMs);
      });
    }
    if (rotatesTables || view === 'finance_trend_yoy') {
      new window.MutationObserver(() => {
        if (board.hidden) return;
        resumePaging?.();
        redraw();
      }).observe(board,{attributes:true,attributeFilter:['hidden']});
    }
    window.addEventListener('resize',redraw);
    SignageView.load({view,maxCacheAgeMs,
      validate:(data,{now}) => validate(view,data,now),
      render(data,meta) {
        status.textContent = (meta.source === 'fixture' ? 'サンプル · ' : '') + meta.statusText;
        status.classList.toggle('sv-warning',meta.warning);
        // A routine refresh of identical data must not turn a page during a touch pause.
        const snapshot = rotatesTables ? JSON.stringify([view === 'finance_vendor_rank' ?
          monthAt(meta.now || new Date()) : '',data]) : undefined;
        if (rotatesTables && snapshot === shownSnapshot) return;
        stopPaging?.();
        stopPaging = resumePaging = layoutPages = undefined;
        plots = [];
        content.replaceChildren(...[].concat(renderers[view](data,meta)));
        shownSnapshot = snapshot;
        redraw();
      }
    });
  }

  window.SignageFinance = {validate, amount, delta, maxCacheAgeMs};
})(window);
