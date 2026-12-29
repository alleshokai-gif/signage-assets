(function (window) {
  'use strict';

  const {document, SignageView, SignageChart} = window;
  const {h} = SignageView;
  const {negative, blue, ink, muted} = SignageChart.financeColors;
  const whole = new Intl.NumberFormat('ja-JP', {maximumFractionDigits:0});
  const decimal = new Intl.NumberFormat('ja-JP', {maximumFractionDigits:1});
  const dateKey = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Tokyo', year:'numeric', month:'2-digit'});
  const dashboardDate = new Intl.DateTimeFormat('ja-JP', {timeZone:'Asia/Tokyo',
    year:'numeric',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const dashboardDay = new Intl.DateTimeFormat('ja-JP', {timeZone:'Asia/Tokyo',
    year:'numeric',month:'numeric',day:'numeric'});
  const budgetDay = new Intl.DateTimeFormat('ja-JP', {timeZone:'Asia/Tokyo',month:'numeric',day:'numeric'});
  const maxCacheAgeMs = 24 * 60 * 60 * 1000;
  const moneyScale = 10000;
  const pageIntervalMs = 20 * 1000;
  const touchPauseMs = 60 * 1000;
  const cashflowRangeKey = 'signage-finance-cashflow-range-v1';
  const utilityYearKey = 'signage-finance-utility-year-v1';
  const tuitionRangeKey = 'signage-finance-tuition-range-v1';
  const utilityCategories = [
    ['電気','#236aa0','#a9c6dc'], ['水道','#287c65','#a6cdc2'], ['ガス','#a95322','#e2b99f']
  ];
  const popioImageSrc = '../../assets/characters/popio/finance.png';
  const popioRisks = new Map([
    ['🔴',['赤字に注意','sv-negative']],
    ['🟡',['ようすを見よう','sv-caution']],
    ['🟢',['順調','sv-positive']]
  ]);
  let popio, popioLabel;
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
  const periodRange = (from,to) => from === to ? period(from) :
    period(from) + '〜' + (yearOf(from) === yearOf(to) ? monthNumber(to) : period(to));
  const yens = {unit:'万円', scaleBy:moneyScale, format:amount};

  // Phone layout: one natural vertical scroll, so tables show every row. Same query as finance.css.
  const scrollLayout = () => Boolean(window.matchMedia?.('(max-width: 620px), (max-width: 1000px) and (max-height: 500px)').matches);

  const isMonth = value => typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
  const index = key => Number(key.slice(0,4)) * 12 + Number(key.slice(5));
  const yearOf = key => Number(key.slice(0,4));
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
  const closedIn = (month,year,now) => isMonth(month) && month.startsWith(year + '-') && month <= now;
  const distinct = values => new Set(values).size === values.length;
  // The view envelope already bounds bytes. These limits leave room for the full
  // history since 2020 and for categories added to the aggregated source sheets.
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

  const count = value => Number.isSafeInteger(value) && value >= 0;
  const vendorYear = value => detailText(value) && /^\d{4}$/.test(value);
  const vendorV2Summary = {
    total:number,
    unclassified:value => row(value,{amount:number,share:number}),
    rows:rows => vendorRows(rows) && rows.length <= 20 && rows.every(([,label,value,share]) =>
      label.trim() !== '未分類' && number(value) && number(share))
  };
  function vendorRankingPeriods(rankings, now, summary, extra = {}) {
    const throughNow = value => isMonth(value) && value <= now;
    const groups = (values, fields, check) => Array.isArray(values) &&
      values.every(value => row(value,{...fields,...summary}) && (!extra.check || extra.check(value))) &&
      (!values.length || ordered(values.map(value => value.period),check));
    return row(rankings,{
      ...extra.fields,
      monthly:values => groups(values,{period:throughNow},throughNow) && values.length <= (extra.maxMonths ?? Infinity),
      annual:values => groups(values,{period:vendorYear,through:throughNow},vendorYear) &&
        values.every(value => value.through.startsWith(value.period + '-')),
      all:value => row(value,{firstMonth:throughNow,lastMonth:throughNow,...summary}) &&
        value.firstMonth <= value.lastMonth && (!extra.check || extra.check(value))
    });
  }
  function vendorV2Rankings(rankings, month, now, summary) {
    return vendorRankingPeriods(rankings,now,summary) && latest(rankings.monthly)?.period === month;
  }
  const vendorCategoryGroups = ['store','service','payment','money','unknown'];
  const vendorName = value => detailText(value) && !!value.trim();
  const vendorRatio = value => nonnegative(value) && value <= 1;
  const vendorRate = total => value => vendorRatio(value) || row(value,{ratio:vendorRatio,total});
  const vendorCategoryRate = value => row(value,{rows:vendorRate(count),amount:vendorRate(nonnegative)});
  const vendorCategoryRow = item => Array.isArray(item) && item.length === 8 && count(item[0]) && item[0] > 0 &&
    vendorName(item[1]) && vendorName(item[2]) && vendorCategoryGroups.includes(item[3]) &&
    nonnegative(item[4]) && vendorRatio(item[5]) && nonnegative(item[6]) && nonnegative(item[7]);
  const vendorBreakdownRow = item => Array.isArray(item) && item.length === 6 && count(item[0]) && item[0] > 0 &&
    vendorName(item[1]) && vendorName(item[2]) && vendorName(item[3]) && nonnegative(item[4]) && vendorRatio(item[5]);
  const vendorCategoryRows = (rows, check) => list(rows,categoryLimit,check) &&
    rows.every((item,i) => i === 0 || item[0] > rows[i-1][0]) && distinct(rows.map(item => item[1]));
  function vendorCategories(categories, now) {
    return vendorRankingPeriods(categories,now,{
      total:nonnegative,rows:rows => vendorCategoryRows(rows,vendorCategoryRow),
      vendors:value => !!value && typeof value === 'object' && !Array.isArray(value)
    },{
      maxMonths:24,
      fields:{
        rates:value => row(value,{store:vendorCategoryRate,service:vendorCategoryRate,payment:vendorCategoryRate}),
        definitions:value => row(value,{storeRate:vendorName,paymentRate:vendorName,share:vendorName})
      },
      check:({rows,vendors}) => {
        const ids = new Set(rows.map(item => item[1]));
        return Object.entries(vendors).every(([id,items]) => ids.has(id) && vendorCategoryRows(items,vendorBreakdownRow));
      }
    });
  }
  const vendorReasons = values => Array.isArray(values) && values.every(item => Array.isArray(item) &&
    item.length === 4 && detailText(item[0]) && !!item[0].trim() && detailText(item[1]) && !!item[1].trim() &&
    count(item[2]) && number(item[3]));
  const vendorStoreSummary = {...vendorV2Summary,
    scope:value => row(value,{total:number,nonStore:number,store:number,storeUnclassified:number})};
  function vendorV2(data, now) {
    return detailText(data.generatedAt) && Number.isFinite(Date.parse(data.generatedAt)) &&
      (number(data.ruleVersion) || detailText(data.ruleVersion) && !!data.ruleVersion.trim()) &&
      row(data.coverage,{targetRows:count,classifiedRows:count,targetSpend:number,classifiedAmount:number,
        unclassifiedRows:count,unclassifiedAmount:number,rateByCount:number,rateByAmount:number}) &&
      vendorV2Rankings(data.rankings,data.month,now,vendorV2Summary) &&
      (data.store === undefined || row(data.store,{
        coverage:value => row(value,{totalRows:count,totalSpend:number,nonStoreRows:count,nonStoreAmount:number,
          storeRows:count,storeSpend:number,storeClassifiedRows:count,storeClassifiedAmount:number,
          storeUnclassifiedRows:count,storeUnclassifiedAmount:number,rateByCount:number,rateByAmount:number}),
        nonStore:vendorReasons,unclassified:vendorReasons,
        master:value => row(value,{rules:count,activeRules:count,hitRules:count,learnedRules:count,newRulesThisRun:count,
          updatedAt:value => detailText(value) && Number.isFinite(Date.parse(value))}),
        rankings:value => vendorV2Rankings(value,data.month,now,vendorStoreSummary),
        categories:optional(value => vendorCategories(value,now))
      }));
  }
  const walletBudgetStates = new Map([
    ['unset','予算未設定'],['stale','予算が更新されていません'],
    ['error','予算の計算に失敗しました'],['not_published','毎朝8時の家計LINE送信時に更新（未更新）'],
    ['unavailable','予算を取得できません'],
    ['missing_week','週予算の予定がない週があります'],['conflict','週予算の予定が重複している週があります']
  ]);
  const budgetWeek = value => row(value,{start:detailText,end:detailText,days:count,
    weekly:nullable(nonnegative),state:detailText});
  function walletBudget(value) {
    const fields = {month:nullable(isMonth),budget:nullable(nonnegative),used:nullable(number),
      remaining:nullable(number),over:nullable(value => typeof value === 'boolean'),ratio:nullable(number),
      sources:value => row(value,{calendar:count,default:count,none:count}),
      computedAt:nullable(value => detailText(value) && Number.isFinite(Date.parse(value))),
      source:optional(value => value === 'calendar' || value === 'wallet'),
      weeks:optional(value => list(value,6,budgetWeek))};
    if (value?.state === 'ok') {
      return row(value,{...fields,state:state => state === 'ok'}) && isMonth(value.month) &&
        value.budget > 0 && number(value.used) && number(value.remaining) &&
        typeof value.over === 'boolean' && number(value.ratio);
    }
    return row(value,{state:state => walletBudgetStates.has(state),
      ...Object.fromEntries(Object.entries(fields).map(([key,check]) => [key,optional(nullable(check))]))});
  }

  const validators = {
    finance_dashboard(data, now) {
      const rank = item => row(item,{label:string(200),amount:maybe}) && !!item.label.trim();
      return annual(data.year,now) && closedIn(data.closedMonth,data.year,now) &&
        row(data.outlook,{expense:maybe,income:maybe,balance:maybe}) &&
        [data.expenseRank,data.incomeRank].every(items => items === undefined || list(items,categoryLimit,rank)) &&
        (data.wallet == null || row(data.wallet,{balance:nullable(number),asOf:nullable(isoInstant),budget:optional(walletBudget)}) &&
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
    finance_utility(data, now) {
      return Array.isArray(data.months) && sourceMonths(data.months,now) && fresh(latest(data.months),now) &&
        Array.isArray(data.series) && data.series.length > 0 && data.series.every(item =>
          row(item,{category:string(40),unit:value => ['', 'kWh','m³'].includes(value),
            points:value => points(value,data.months,{amount:maybe,used:maybe,unitPrice:maybe})})) &&
        distinct(data.series.map(item => item.category)) &&
        (data.bills === undefined || Array.isArray(data.bills) && data.bills.every(item =>
          row(item,utilityBills) && data.months.includes(item.month) && item.date.startsWith(item.month)));
    },
    finance_tuition({through,firstMonth,persons,others,refunds,skipped}, now) {
      const amounts = months => Boolean(months && typeof months === 'object' && !Array.isArray(months) &&
        Object.entries(months).every(([key,value]) => isMonth(key) && firstMonth !== null &&
          key >= firstMonth && key <= through && number(value)));
      return isMonth(through) && through <= now && (firstMonth === null || isMonth(firstMonth) && firstMonth <= through) &&
        Array.isArray(persons) && persons.every(item => row(item,{person:value => detailText(value) && !!value.trim(),months:amounts})) &&
        distinct(persons.map(item => item.person)) &&
        Array.isArray(others) && others.every(item => row(item,{category:detailText,months:amounts})) &&
        amounts(refunds) && count(skipped);
    },
    finance_vendor_rank(data, now) {
      const compatibility = isMonth(data.month) && data.month <= now && string(32)(data.window) &&
        Array.isArray(data.current) && data.current.every(rankItem) &&
        Array.isArray(data.overall) && data.overall.every(rankItem);
      if (!compatibility) return false;
      if (data.source === 'v2') return vendorV2(data,now);
      return (data.source === undefined || data.source === 'legacy') && (data.rankings === undefined ||
          row(data.rankings,{monthly:groups => vendorPeriods(groups,key => isMonth(key) && key <= now),
            annual:groups => vendorPeriods(groups,key => vendorYear(key) && key <= now.slice(0,4)),
            recent:vendorRows,all:vendorRows}) && data.rankings.monthly.length > 0 &&
          latest(data.rankings.monthly).period === data.month);
    },
    finance_spend_rank(data, now) {
      return annual(data.year,now) && closedIn(data.month,data.year,now) &&
        list(data.items,categoryLimit,item => row(item,{category:string(80),amount:maybe,prior:maybe,
          change:maybe,changeRate:maybe}),1) &&
        (data.months === undefined || Array.isArray(data.months) && data.months.every(group =>
          row(group,{month:isMonth,items:items => list(items,categoryLimit,item =>
            row(item,{category:string(80),amount:number}),1)})) &&
          (!data.months.length || sourceMonths(data.months.map(group => group.month),data.month)));
    }
  };

  const expectedKeys = {
    finance_dashboard:['year','closedMonth','brief','outlook','months',
      ...['expenseRank','incomeRank','wallet','cardBudget','recentCardUses'].map(optional => ({optional}))],
    finance_cashflow:['months','bridgeMonth','steps',{optional:'history'}],
    finance_pickup:['month','items',{optional:'periods'}],
    finance_utility:['months','series',{optional:'bills'}],
    finance_tuition:['through','firstMonth','persons','others','refunds','skipped'],
    finance_vendor_rank:['month','window','current','overall',{optional:'rankings'},{optional:'source'}],
    finance_spend_rank:['year','month','items',{optional:'months'}]
  };
  function validate(view, data, now) {
    const keys = view === 'finance_vendor_rank' && data?.source === 'v2'
      ? [...expectedKeys[view],'generatedAt','ruleVersion','coverage',{optional:'store'}] : expectedKeys[view];
    return Boolean(keys && now instanceof Date && Number.isFinite(now.getTime()) &&
      row(data,Object.fromEntries(keys.map(key => typeof key === 'string' ? [key,() => true] : [key.optional,optional(() => true)]))) && validators[view](data,monthAt(now)));
  }

  let plots = [];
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
  function graph(title, options, {showLegend = true, year = false, note = '', legendItems, responsiveAxes = false} = {}) {
    const host = h('div',{class:'finance-plot'});
    plots.push(() => {
      const compact = responsiveAxes && (host.clientWidth < 440 || host.clientHeight < 128);
      SignageChart.financePlot(host,{title,...options,...(compact ? {compact:true,tight:true,axisSize:14,shortAxis:true} : {}),
        short:options.short || (year ? options.labels.map(monthNumber) : options.labels)});
    });
    const items = legendItems || [...(options.bars || []), ...(options.lines || []).map(line => ({...line,line:true}))];
    const section = panel(title,[showLegend && items.length ? legend(items) : null,
      note ? h('p',{class:'finance-source-note'},note) : null,host]);
    section.setAttribute('class','finance-panel finance-graph');
    return section;
  }
  function split(left,right) {
    return h('div',{class:'sv-split finance-split'},left,right);
  }
  function table(headings, rows, numeric = [], caption) {
    if (!rows.length) return h('p',{class:'sv-missing'},'表示できる集計がありません');
    const cell = (tag, value, index) => {
      const descriptor = typeof value === 'object' && !value.nodeType ? value : {value};
      return h(tag,{class:[numeric.includes(index) ? 'numeric' : '',descriptor.className].filter(Boolean).join(' '),
        scope:tag === 'th' ? 'col' : null,'data-label':descriptor.label ?? null},descriptor.value);
    };
    return h('table',{class:'sv-table finance-table'},
      caption ? h('caption',{},caption) : null,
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
    const controls = h('div',{class:'finance-table-page-controls'},previous,counter,next);
    const pager = h('div',{class:'finance-table-pager'},viewport,controls);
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
      controls.hidden = scrollLayout();
      counter.textContent = (page + 1) + ' / ' + starts.length + ' ページ';
      previous.hidden = next.hidden = starts.length === 1;
    }

    function move(step) {
      page = (page + step + starts.length) % starts.length;
      draw();
    }

    function fit() {
      if (scrollLayout()) {
        page = 0;
        starts = [0];
        width = height = undefined;
        draw();
        return;
      }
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
  const bridgeMovements = bridgeFields.slice(1,-1);
  const bridgeTolerance = 1;
  const pickupNames = [['income','収入'],['expense','支出'],['balance','収支'],
    ['fixed','固定費'],['variable','変動費'],['event','イベント費']];
  const precise = new Intl.NumberFormat('ja-JP',{maximumFractionDigits:6});
  const measurement = (value,unit = '') => number(value) ? precise.format(value) + (unit ? ' ' + unit : '') : '—';
  const shortMonth = key => key.slice(2).replace('-','/');
  const showText = value => value || '—';
  const scroll = (child,label) => h('div',{class:'finance-detail-scroll',tabindex:'0','aria-label':label},child);

  function choiceControl(label, entries, draw, initial = entries[0][0]) {
    const select = h('select',{'aria-label':label},entries.map(([value,name]) => h('option',{value},name)));
    const display = h('div',{class:'finance-choice-content'});
    let selected = initial;
    select.value = initial;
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
  const periodMonths = (year, start) => Array.from({length:12},(_,i) => monthKey(year * 12 + start + i));
  function missingMonthKeys(from,to,available) {
    const keys = [];
    for (let i = index(from); i <= index(to); i++) {
      const key = monthKey(i);
      if (!available.has(key)) keys.push(key);
    }
    return keys;
  }
  function monthList(keys) {
    const ranges = [];
    for (const key of keys) {
      const run = latest(ranges);
      if (run && index(key) === index(run[1]) + 1) run[1] = key;
      else ranges.push([key,key]);
    }
    return ranges.map(([from,to]) => from === to ? from : from + '〜' + to).join('、');
  }
  function sumAvailable(values) {
    const present = values.filter(number);
    return present.length ? present.reduce((sum,value) => sum + value,0) : null;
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

  const vendorYen = new Intl.NumberFormat('en-US',{style:'currency',currency:'JPY'});
  const vendorPercent = new Intl.NumberFormat('ja-JP',{style:'percent',minimumFractionDigits:1,maximumFractionDigits:1});
  const vendorUpdated = new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',month:'numeric',day:'numeric',
    hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const vendorModes = [['monthly','月'],['annual','年'],['all','全期間']];
  const vendorScopes = [['store','店舗'],['allSpend','支出全体']];
  const vendorColumns = ['順位','支払先','金額','構成比'];
  const [,vendorOrange,vendorGreen,vendorPurple,,vendorTeal] = categoryColors;
  const vendorSegmentColors = [vendorTeal,vendorOrange,vendorGreen,vendorPurple];
  const vendorTableHead = labels => h('thead',{},h('tr',{},labels.map((label,i) =>
    h('th',{scope:'col',class:i === 1 ? null : 'numeric'},label))));
  const vendorShareWidth = share => Math.min(100,Math.max(0,share * 100)) + '%';
  const vendorShareCell = (share,color) => h('td',{class:'numeric'},vendorPercent.format(share),
    h('span',{class:'finance-vendor-share','aria-hidden':'true',
      style:'--vendor-share:' + vendorShareWidth(share) + (color ? ';--vendor-color:' + color : '')}));
  const vendorMoneyCell = value => h('td',{class:'numeric'},vendorYen.format(value));
  let vendorMode = 'monthly';
  let vendorScope;
  const vendorPeriodsSelected = {};
  let fitVendorRows;

  function fitVendorTable(viewport,head,body,foot,rows,more) {
    const height = viewport.clientHeight;
    if (more) foot.hidden = true;
    if (!height) return;
    body.replaceChildren(...rows);
    if (scrollLayout()) return;
    if (more && window.getComputedStyle(viewport).overflowY === 'visible') return;
    const heights = rows.map(item => item.getBoundingClientRect().height);
    let remaining = height - head.getBoundingClientRect().height - (more ? 0 : foot.getBoundingClientRect().height) - 1;
    let shown = heights.findIndex(rowHeight => (remaining -= rowHeight) < 0);
    if (shown === -1) return;
    if (more) {
      foot.hidden = false;
      // Reserve the note before deciding how many whole rows fit.
      more.textContent = 'ほか ' + (rows.length - shown) + '件';
      remaining += heights[shown] - foot.getBoundingClientRect().height;
      while (remaining < 0 && shown > 0) remaining += heights[--shown];
      more.textContent = 'ほか ' + (rows.length - shown) + '件';
    }
    body.replaceChildren(...rows.slice(0,shown));
  }

  const vendorRateRatio = rate => number(rate) ? rate : rate.ratio;
  function combinedVendorRate(store,service) {
    if (!number(store) && !number(service)) {
      const total = store.total + service.total;
      if (total) return store.ratio * (store.total / total) + service.ratio * (service.total / total);
    }
    return vendorRateRatio(store);
  }
  function vendorCategoryCoverage({store,service,payment}) {
    const formatRate = (a,b) => vendorPercent.format(combinedVendorRate(a,b));
    return [h('span',{},'店・事業者の特定率 件数 ' + formatRate(store.rows,service.rows)),h('wbr'),
      h('span',{},' ・ 金額 ' + formatRate(store.amount,service.amount)),h('wbr'),
      h('span',{},' ｜ 税・社会保険などの項目特定率 金額 ' + vendorPercent.format(vendorRateRatio(payment.amount))),h('wbr'),
      h('span',{},' ｜ 割合は期間の支出合計に対する比率')];
  }

  function vendorCategoryTable(labels,description) {
    const head = vendorTableHead(labels);
    const body = h('tbody');
    const more = h('td',{colspan:labels.length});
    const foot = h('tfoot',{},h('tr',{},more));
    foot.hidden = true;
    const viewport = h('div',{class:'finance-vendor-rows'},
      h('table',{class:'sv-table finance-table','aria-label':description},head,body,foot));
    let rows = [];
    const fit = () => fitVendorTable(viewport,head,body,foot,rows,more);
    return {viewport,fit,setRows(items) { rows = items; body.replaceChildren(...rows); }};
  }

  function showVendorCategories(target, group) {
    if (!group.rows.length) {
      target.replaceChildren(h('p',{class:'sv-missing'},'表示できるカテゴリー集計がありません'));
      return;
    }
    const ranking = vendorCategoryTable(['順位','カテゴリー','金額','構成比'],'カテゴリー別の支出');
    const breakdown = vendorCategoryTable(['順位','支払先・項目','金額','構成比'],'選択したカテゴリー内の支払先・支払項目');
    const title = h('h3',{'aria-live':'polite'});
    const stack = h('div',{class:'finance-vendor-stack',role:'img','aria-label':'支払先・支払項目の構成比'});
    const empty = h('p',{class:'sv-missing'},'表示できる内訳がありません');
    const right = h('section',{class:'finance-panel'},title,stack,breakdown.viewport,empty);
    const choices = group.rows.map(([rank,id,name,kind,value,share]) => {
      const isUnknown = kind === 'unknown';
      const label = isUnknown ? '業態未特定' : name;
      const button = h('button',{type:'button',class:'finance-vendor-name',title:label,'aria-pressed':'false'},label);
      const row = h('tr',{class:isUnknown ? 'finance-vendor-muted' : null},
        h('td',{class:'numeric'},rank),h('td',{},button),vendorMoneyCell(value),vendorShareCell(share));
      const choice = {row,button,id,label,value,share};
      button.onclick = () => {
        select(choice);
        // On a phone the breakdown sits below the list, so bring it into view.
        if (scrollLayout()) right.scrollIntoView({block:'start',behavior:'smooth'});
      };
      return choice;
    });
    let active;
    function select(choice) {
      if (choice === active) return;
      active?.button.setAttribute('aria-pressed','false');
      choice.button.setAttribute('aria-pressed','true');
      active = choice;
      const {id,label,value,share} = choice;
      title.replaceChildren(document.createTextNode(label + ' ' + vendorYen.format(value)),
        h('span',{class:'finance-vendor-category-share'},'（支出の ' + vendorPercent.format(share) + '）'));
      const items = Object.hasOwn(group.vendors,id) ? group.vendors[id] : [];
      const colors = items.map(([, ,name],i) => name === '(未特定)' ? 'var(--sv-missing)' :
        name === 'その他' ? 'var(--sv-rule)' : vendorSegmentColors[i % vendorSegmentColors.length]);
      stack.hidden = breakdown.viewport.hidden = !items.length;
      empty.hidden = !!items.length;
      stack.replaceChildren(...items.map(([, ,name, , ,portion],i) => h('span',{
        title:name + ' ' + vendorPercent.format(portion),
        style:'--vendor-share:' + vendorShareWidth(portion) + ';--vendor-color:' + colors[i]
      })));
      breakdown.setRows(items.map(([rank, ,name, ,itemAmount,portion],i) => h('tr',{
        class:['(未特定)','その他'].includes(name) ? 'finance-vendor-muted' : null
      },h('td',{class:'numeric'},rank),h('td',{},h('span',{class:'finance-vendor-name',title:name},
        h('i',{class:'finance-vendor-swatch','aria-hidden':'true',style:'--vendor-color:' + colors[i]}),name)),
      vendorMoneyCell(itemAmount),vendorShareCell(portion,colors[i]))));
      breakdown.fit();
    }
    ranking.setRows(choices.map(choice => choice.row));
    target.replaceChildren(ranking.viewport,right);
    select(choices[0]);
    return () => { ranking.fit(); breakdown.fit(); };
  }

  function renderVendorV2({rankings,generatedAt,coverage,store}) {
    const categories = store?.categories;
    const scopes = categories ? [['categories','カテゴリー'],...vendorScopes] : vendorScopes;
    let groups, selected, activeScope;
    function selectScope() {
      const defaultScope = categories ? 'categories' : store ? 'store' : 'allSpend';
      activeScope = store && scopes.some(([key]) => key === vendorScope) ? vendorScope : defaultScope;
      const ranking = activeScope === 'categories' ? categories : activeScope === 'store' ? store.rankings : rankings;
      groups = {...ranking,all:[ranking.all]};
      if (!groups[vendorMode].length) vendorMode = groups.monthly.length ? 'monthly' : 'all';
      selected = Object.fromEntries(vendorModes.map(([key]) => {
        const i = groups[key].findIndex(group => group.period === vendorPeriodsSelected[key]);
        return [key,i < 0 ? groups[key].length - 1 : i];
      }));
    }
    selectScope();
    const heading = h('h2',{'aria-live':'polite'});
    const date = h('time',{datetime:generatedAt},'更新 ' + vendorUpdated.format(new Date(generatedAt)));
    const previous = h('button',{type:'button','aria-label':'前の期間'},'‹');
    const next = h('button',{type:'button','aria-label':'次の期間'},'›');
    const navigation = h('div',{class:'finance-cf-presets',role:'group','aria-label':'期間移動'},previous,next);
    const buttons = vendorModes.map(([key,label]) => {
      const button = h('button',{type:'button'},label);
      button.onclick = () => {
        if (key === vendorMode || button.disabled) return;
        vendorMode = key;
        showPeriod();
      };
      return button;
    });
    const scopeButtons = store ? scopes.map(([key,label]) => {
      const button = h('button',{type:'button'},label);
      button.onclick = () => {
        if (key === activeScope) return;
        vendorScope = key;
        selectScope();
        showPeriod();
      };
      return button;
    }) : [];
    const periods = h('div',{class:'finance-cf-presets',role:'group','aria-label':'集計区分'},buttons);
    const filters = store ? h('div',{class:'finance-vendor-filters'},periods,
      h('div',{class:'finance-cf-presets finance-vendor-scope',role:'group','aria-label':'集計範囲'},scopeButtons)) : periods;
    const viewport = h('div',{class:'finance-vendor-rows'});
    const categoryViewport = categories && h('div',{class:'finance-vendor-categories'});
    const head = vendorTableHead(vendorColumns);
    const body = h('tbody');
    const foot = h('tfoot');
    const coverageLine = h('footer',{class:'finance-vendor-coverage'});
    viewport.appendChild(h('table',{class:'sv-table finance-table'},head,body,foot));
    function showPeriod() {
      const i = selected[vendorMode];
      const group = groups[vendorMode][i];
      navigation.hidden = vendorMode === 'all';
      previous.disabled = i <= 0;
      next.disabled = i >= groups[vendorMode].length - 1;
      buttons.forEach((button,j) => {
        const [key] = vendorModes[j];
        button.disabled = !groups[key].length;
        button.setAttribute('aria-pressed',key === vendorMode);
      });
      scopeButtons.forEach((button,j) => button.setAttribute('aria-pressed',scopes[j][0] === activeScope));
      const labels = {
        monthly:() => period(group.period),
        annual:() => group.period + '年（' + monthNumber(group.through) + 'まで）',
        all:() => '全期間 ' + span([group.firstMonth,group.lastMonth])
      };
      heading.textContent = labels[vendorMode]();
      const showCategories = activeScope === 'categories';
      viewport.hidden = showCategories;
      if (categoryViewport) categoryViewport.hidden = !showCategories;
      coverageLine.setAttribute('class','finance-vendor-coverage' + (showCategories ? ' finance-vendor-category-coverage' : ''));
      if (showCategories) {
        coverageLine.replaceChildren(...vendorCategoryCoverage(categories.rates));
        fitVendorRows = showVendorCategories(categoryViewport,group);
        fitVendorRows?.();
        return;
      }
      categoryViewport?.replaceChildren();
      const rows = group.rows.map(([rank,label,value,share]) => h('tr',{},h('td',{class:'numeric'},rank),
        h('td',{},h('span',{class:'finance-vendor-name',title:label},label)),vendorMoneyCell(value),vendorShareCell(share)));
      const unclassified = h('tr',{},h('td'),h('th',{scope:'row'},'未分類'),
        vendorMoneyCell(group.unclassified.amount),vendorShareCell(group.unclassified.share));
      const {scope} = group;
      if (scope) {
        const nonStoreShare = scope.total ? '支出の ' + vendorPercent.format(scope.nonStore / scope.total) : '—';
        foot.replaceChildren(unclassified,h('tr',{},h('td'),
          h('th',{scope:'row',class:'finance-vendor-non-store'},'対象外（ローン・税など）'),
          vendorMoneyCell(scope.nonStore),h('td',{class:'numeric'},nonStoreShare)));
        coverageLine.replaceChildren(
          h('span',{},'店舗の分類率 件数 ' + vendorPercent.format(store.coverage.rateByCount)),
          h('wbr'),
          h('span',{},' ・ 金額 ' + vendorPercent.format(store.coverage.rateByAmount)),
          h('wbr'),
          h('span',{},' ｜ 支出 ' + vendorYen.format(scope.total)),
          h('wbr'),
          h('span',{},' = 店舗 ' + vendorYen.format(scope.store)),
          h('wbr'),
          h('span',{},' + 対象外 ' + vendorYen.format(scope.nonStore)));
      } else {
        foot.replaceChildren(unclassified);
        coverageLine.replaceChildren(document.createTextNode('分類率 件数 ' + vendorPercent.format(coverage.rateByCount) +
          ' ・ 金額 ' + vendorPercent.format(coverage.rateByAmount)));
      }
      fitVendorRows = () => fitVendorTable(viewport,head,body,foot,rows);
      fitVendorRows();
    }

    const move = step => {
      const i = selected[vendorMode] + step;
      if (vendorMode === 'all' || !groups[vendorMode][i]) return;
      selected[vendorMode] = i;
      vendorPeriodsSelected[vendorMode] = groups[vendorMode][i].period;
      showPeriod();
    };
    previous.onclick = () => move(-1);
    next.onclick = () => move(1);
    showPeriod();
    return h('section',{class:'finance-panel finance-vendor-v2'},
      h('div',{class:'finance-cf-range finance-vendor-controls'},filters,navigation),
      h('div',{class:'finance-vendor-heading'},heading,date),viewport,categoryViewport,coverageLine);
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

  function walletBudgetIndicator(budget, now) {
    const state = budget?.state === 'ok' && budget.month !== now ? 'stale' : budget?.state;
    const ok = state === 'ok';
    const status = ok ? budget.over ? '予算超過' : '集計済み' :
      walletBudgetStates.get(state) || walletBudgetStates.get('unavailable');
    const previous = state === 'stale' && budget.computedAt && Number.isFinite(Date.parse(budget.computedAt))
      ? '（前回 ' + budgetDay.format(new Date(budget.computedAt)) + '）' : '';
    const progress = ok ? decimal.format(budget.ratio * 100) + '%' : '';
    return h('div',{class:'finance-wallet-budget'},
      h('div',{class:'finance-dashboard-budget-heading'},
        h('strong',{},'おさいふ予算'),
        h('span',{class:ok && budget.over ? 'sv-negative' : 'finance-dashboard-meta'},status + previous)),
      ok ? h('div',{class:'finance-wallet-budget-track',role:'img','aria-label':'おさいふ予算の消化率 ' + progress},
        h('div',{class:budget.over ? 'is-over' : '',style:'width:' + Math.max(0,Math.min(budget.ratio * 100,100)) + '%'})) : null,
      ok ? h('div',{class:'finance-dashboard-budget-totals'},
        h('span',{},'予算 ' + amount(budget.budget)),
        h('span',{},'使用 ' + amount(budget.used)),
        h('strong',{class:budget.over ? 'sv-negative' : ''},
          budget.over ? '超過 ' + amount(Math.abs(budget.remaining)) : '残り ' + amount(budget.remaining))) : null,
      ok && budget.sources.default > 0 ? h('small',{class:'finance-dashboard-meta'},'既定の週予算を含む') : null,
      // Name the weeks that block the calendar budget, so the cause is fixable from the calendar.
      Array.isArray(budget?.weeks) && budget.weeks.some(week => week.state !== 'ok')
        ? h('small',{class:'finance-dashboard-meta'},budget.weeks.filter(week => week.state !== 'ok')
          .map(week => budgetWeekLabel(week)).join('・')) : null,
      ok && budget.source === 'calendar' ? h('small',{class:'finance-dashboard-meta'},'カレンダーの週予算から算出') : null);
  }

  function budgetWeekLabel(week) {
    const start = Date.parse(week.start);
    const day = Number.isFinite(start) ? budgetDay.format(new Date(start)) : '';
    return (day ? day + '〜の週 ' : '') + (week.state === 'conflict' ? '重複' : week.state === 'missing' ? '未登録' : '要確認');
  }

  function dashboardLedger(wallet, budget, recent, now) {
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
        h('p',{class:'finance-dashboard-meta'},wallet?.asOf ? '残高基準 ' + date(wallet.asOf) : '残高基準 未取得'),
        walletBudgetIndicator(wallet?.budget,now)
      ]),
      panel('カード予算',[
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

  function dashboardPopio(rate, riskEmoji) {
    const [label, color] = (rate > 1 ? ['予算オーバー','sv-negative']
      : rate >= .8 ? ['予算に注意','sv-caution']
      : popioRisks.get(riskEmoji.replace(/\uFE0F/g, ''))) || ['',''];
    if (!popio) {
      popioLabel = h('span');
      const image = h('img',{class:'is-entering',alt:'ぽぴお'});
      popio = h('span',{class:'finance-dashboard-popio'},popioLabel,image);
      image.addEventListener('load', () => {
        popio.classList.toggle('is-visible',true);
      });
      image.addEventListener('error', () => {
        popio.classList.toggle('is-visible',false);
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
  function readSelection(key) {
    try { return JSON.parse(window.localStorage.getItem(key)); }
    catch (_) { return null; }
  }
  function saveSelection(key,value) {
    try { window.localStorage.setItem(key,JSON.stringify(value)); }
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

  function cashflowBridgeSteps(item) {
    return bridgeSteps.map(([step,order,kind],i) => ({step,order,kind,amount:item[bridgeFields[i]]}));
  }
  const noCashflowBridge = () => h('p',{class:'sv-missing'},'この期間の資金増減はありません');

  function cashflowBridge(history,from,to) {
    const records = new Map(history.map(item => [item.month,item]));
    const opening = records.get(from)?.opening;
    const ending = records.get(to)?.ending;
    const gaps = missingMonthKeys(from,to,records);
    const checks = history.filter(item => number(item.checkDiff) && item.checkDiff !== 0).map(item => item.month);
    const notes = [];
    if (gaps.length) notes.push('欠測月あり（' + monthList(gaps) + '）: 完全なブリッジを作れません');
    else if (!number(opening) || !number(ending) || history.some(item => bridgeMovements.some(key => !number(item[key])))) {
      notes.push('未取得の金額があるため、完全なブリッジを作れません');
    }
    let steps;
    if (!notes.length) {
      const totals = Object.fromEntries(bridgeMovements.map(key => [key,sumAvailable(history.map(item => item[key]))]));
      const difference = ending - (opening + sumAvailable(Object.values(totals)));
      if (Math.abs(difference) > bridgeTolerance) notes.push('照合差異 ' + precise.format(difference) + '円');
      steps = cashflowBridgeSteps({opening,...totals,ending});
    }
    if (checks.length) notes.push('月次照合差額あり（' + monthList(checks) + '）');
    return {title:periodRange(from,to) + 'の資金増減 · 管理対象銀行', opening, ending, steps, notes};
  }

  function cashflowBridgeGraph({title,steps,notes}) {
    const note = notes.join(' · ');
    if (!steps) return panel(title,h('p',{class:'finance-source-note sv-missing'},note));
    return graph(title,{
      ...yens,labels:steps.map(item => item.step),short:bridgeLabels,steps,allLabels:true
    },{note,responsiveAxes:true});
  }

  function cashflowBridgeDetail(history, bridge, fallback) {
    const records = history.slice();
    if (fallback && !records.some(item => item.month === fallback.month)) {
      records.push({month:fallback.month,...Object.fromEntries(bridgeFields.map((key,i) => [key,fallback.steps[i].amount]))});
    }
    records.sort((a,b) => b.month.localeCompare(a.month));
    const details = records.length ? chooser('資金増減の月',records.map(({month}) => [month,period(month)]),month => {
      const item = records.find(record => record.month === month);
      return [h('h2',{},'管理対象銀行 · ' + period(month) + 'の明細'),
        fieldsGrid([['集計日',showText(item.periodDate)],['開始日',showText(item.startDate)],['終了日',showText(item.endDate)],
          ...bridgeNames.map(([key,name]) => [name,amount(item[key])])])];
    }) : noCashflowBridge();
    return split(cashflowBridgeGraph(bridge),details);
  }

  function cashflowMonthlyGraph(months) {
    if (!months.length) return panel('月次キャッシュフロー',noCashflowBridge());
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
    const note = [gaps.size ? '網掛けは省略した欠測期間　' + [...gaps.values()].join('、') : '',
      months.some(item => !number(item.net)) ? '分類済み純CFの欠測月も網掛け' : ''].filter(Boolean).join(' · ');
    return graph('月次キャッシュフロー · ' + span(sourceKeys),{
      ...yens,labels:keys.map((key,i) => key || gaps.get(i)),short:keys.map(key => key ? shortMonth(key) : ''),
      gapSlots:plotMonths.flatMap((item,i) => number(item.net) ? [] : [i]),stacked:true,
      bars:[series(plotMonths,'operating','生活CF',blue),series(plotMonths,'investing','投資CF','#985114'),
        series(plotMonths,'financing','財務CF','#764781'),series(plotMonths,'unclassified','未分類CF','#227179')],
      lines:[series(plotMonths,'net','分類済み純増減',ink)]
    },{note,responsiveAxes:true});
  }

  function cashflowOverview(months, bridge, from, to) {
    const label = periodRange(from,to);
    const net = months.map(item => item.net).filter(number);
    const total = sumAvailable(net);
    const missingMonths = index(to) - index(from) + 1 - net.length;
    const countNote = missingMonths ? '欠測' + missingMonths + 'か月を除く' : '';
    const cashKpi = (name, value, className, note) => kpi(name,
      number(value) ? amount(value) : '未取得',missing(value) || className,note);
    const kpis = [
      cashKpi('分類済み純CF合計',total,sign(total),countNote ? h('small',{class:'finance-source-note'},countNote) : null),
      cashKpi('期初資金',bridge.opening),
      cashKpi('期末資金',bridge.ending)
    ];
    return [h('section',{class:'finance-cf-summary'},h('h2',{},label + 'の集計'),
        h('div',{class:'sv-kpis finance-kpis finance-cf-kpis'},kpis)),
      split(cashflowMonthlyGraph(months),cashflowBridgeGraph(bridge)),
      ...(bridge.steps ? [table(bridgeLabels,[bridge.steps.map((item,i) => ({label:bridgeLabels[i],
        value:item.kind.startsWith('Balance') ? amount(item.amount) : delta(item.amount,amount),
        className:item.kind.startsWith('Balance') ? '' : sign(item.amount)}))],[0,1,2,3,4,5,6],bridge.title)] : [])
    ];
  }

  function renderCashflow({months,bridgeMonth,steps,history = []}) {
    const keys = [...new Set([...months,...history].map(item => item.month))].sort();
    const years = [...new Set(keys.map(yearOf))];
    const available = new Set(keys);
    const valid = range => range?.mode === 'all' || range?.mode === 'year' && years.includes(range.year) ||
      range?.mode === 'range' && available.has(range.from) && available.has(range.to) && range.from <= range.to;
    if (cashflowRange === undefined) cashflowRange = readSelection(cashflowRangeKey);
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
      const inRange = ({month}) => month >= from && month <= to;
      const selectedMonths = months.filter(inRange);
      if (selected === '1') return panel(span([from,to]),
        pagedTable(['月',...cashNames.map(([,name]) => name)],selectedMonths.slice().reverse().map(item =>
          [item.month,...cashNames.map(([key,label]) => ({value:amount(item[key]),label}))]),cashNames.map((_,i) => i+1)));
      const selectedHistory = history.filter(inRange);
      const bridge = cashflowBridge(selectedHistory,from,to);
      if (selected === '0') return cashflowOverview(selectedMonths,bridge,from,to);
      return cashflowBridgeDetail(selectedHistory,bridge,inRange(legacyBridge) ? legacyBridge : null);
    });
    const bar = cashflowRangeBar(years,keys,() => ({range,...bounds()}),next => {
      if (!valid(next)) return;
      range = canonical(next);
      cashflowRange = range;
      saveSelection(cashflowRangeKey,range);
      bar.sync();
      display.refresh();
    });
    return [bar.element,display.element];
  }

  function yearPicker(label, change) {
    const select = h('select',{'aria-label':'対象年'});
    select.onchange = () => change(Number(select.value));
    return {
      element:h('label',{class:'finance-choice-label'},h('span',{},'対象年'),select),
      sync(values, year) {
        select.replaceChildren(...values.map(value => h('option',{value:String(value)},label(value))));
        select.value = String(year);
      }
    };
  }

  function monthlyComparison(labels, through) {
    return {...yens,labels,short:labels.map(monthNumber),
      narrowLabels:labels.map(key => String(Number(key.slice(5)))),allLabels:true,tight:true,compact:true,
      gapSlots:labels.flatMap((month,i) => !through || month > through ? [i] : []),
      gapLabel:'未取得',gapTitle:'未取得'};
  }

  let utilityYear;
  function utilityChart(months, groups, through, year) {
    const labels = periodMonths(year,1);
    const prior = periodMonths(year-1,1);
    const displayed = [...labels,...prior];
    const categories = utilityCategories.map(([label,color,pale]) => {
      const points = groups.find(item => item.category === label)?.points;
      const amounts = new Map(months.flatMap((key,i) => number(points?.[i]?.amount) ? [[key,points[i].amount]] : []));
      return {label,color,pale,amounts};
    });
    const [,,gas] = categories;
    const gasShown = displayed.some(key => gas.amounts.has(key));
    const active = gasShown ? categories : categories.filter(category => category !== gas);
    const notes = ['網掛けは対象年の未取得'];
    if (!gasShown) {
      const last = latest([...gas.amounts.keys()]);
      notes.push('ガス：' + (last ? period(last) + '以降の記録なし' : '記録なし'));
    }
    const water = categories[1];
    const firstWater = water.amounts.keys().next().value;
    const waterGap = key => firstWater && key >= firstWater && key <= through && !water.amounts.has(key);
    if (displayed.some(waterGap)) notes.push('水道は隔月請求');

    const bars = [labels,prior].flatMap((keys,stack) => active.map(category => ({
      label:category.label, color:stack === 0 ? category.color : category.pale, labels:keys, stack,
      values:keys.map(key => category.amounts.get(key) || null)
    })));
    const stackNotes = [labels,prior].map(keys => keys.map(key => {
      if (!through || key > through) return period(key) + ' / 未取得';
      const details = categories.flatMap(({label,amounts}) => {
        if (amounts.has(key)) return amounts.get(key) === 0 ? [label + ' 0円'] : [];
        return [label + (label === water.label && waterGap(key) ? ' 請求なし' : ' 記録なし')];
      });
      return details.length ? period(key) + ' / ' + details.join('・') : '';
    }));
    return graph('月別光熱費', {...monthlyComparison(labels,through),bars,stackNotes},
      {note:notes.join(' ／ '),legendItems:bars.map(bar => ({
        color:bar.color,label:yearOf(bar.labels[0]) + '年 ' + bar.label
      }))});
  }

  const tuitionPeriodYear = (key,mode) => yearOf(key) - (mode === 'fiscal' && Number(key.slice(5)) < 4 ? 1 : 0);
  const sumTuitionMonths = (months,keys) => keys.reduce((sum,key) => sum + (months[key] ?? 0),0);
  const addTuitionAmounts = values => values.reduce((a,b) => a+b,0);
  const tuitionColor = i => categoryColors[i % categoryColors.length];
  let tuitionRange;
  function renderTuition({through,firstMonth,persons,others,refunds}) {
    const modes = [['fiscal','年度'],['calendar','暦年'],['total','累計']];
    const firstTuition = persons.flatMap(({months}) => Object.keys(months)).sort()[0];
    const years = mode => {
      const end = tuitionPeriodYear(through,mode);
      const start = tuitionPeriodYear(firstMonth || through,mode);
      return Array.from({length:end-start+1},(_,i) => end-i);
    };
    if (tuitionRange === undefined) tuitionRange = readSelection(tuitionRangeKey);
    const back = tuitionRange?.mode === 'total' ? tuitionRange.back : tuitionRange;
    let periodMode = back?.mode === 'calendar' ? 'calendar' : 'fiscal';
    let mode = tuitionRange?.mode === 'total' ? 'total' : periodMode;
    let year = years(periodMode).includes(back?.year) ? back.year : years(periodMode)[0];
    const yearLabel = value => value + (mode === 'fiscal' ? '年度' : '年');
    const content = h('div',{class:'finance-tuition-grid'});
    const rangeNote = h('span',{class:'finance-source-note'});
    const picker = yearPicker(yearLabel, next => select(mode,next));
    const buttons = modes.map(([key,label]) => {
      const button = h('button',{type:'button'},label);
      button.onclick = () => {
        if (mode === key) return;
        const useLatest = key !== periodMode && (year === years(periodMode)[0] || !years(key).includes(year));
        select(key,key === 'total' || !useLatest ? year : years(key)[0]);
      };
      return button;
    });
    function select(nextMode,nextYear) {
      if (nextMode !== 'total') {
        if (!years(nextMode).includes(nextYear)) return;
        periodMode = nextMode;
        year = nextYear;
      }
      mode = nextMode;
      tuitionRange = mode === 'total' ? {mode,back:{mode:periodMode,year}} : {mode,year};
      saveSelection(tuitionRangeKey,tuitionRange);
      sync();
    }
    function show(totals,observed,details,chart) {
      const currentTotal = addTuitionAmounts(totals);
      const card = (label,value,color,notes) => h('section',
        {class:'finance-tuition-card',style:'--tuition-color:' + color},
        h('div',{},h('h2',{},label),h('strong',{},amount(value))),
        h('div',{class:'finance-source-note'},notes));
      const cards = persons.map(({person},i) => {
        const value = totals[i];
        const share = currentTotal !== 0 ? decimal.format(value / currentTotal * 100) + '%' : '—';
        return card(person,value,tuitionColor(i),[...details(value,i),h('span',{},'構成比 ' + share)]);
      });
      const otherTotal = addTuitionAmounts(others.map(({months}) => sumTuitionMonths(months,observed)));
      content.replaceChildren(
        h('div',{class:'finance-tuition-cards'},cards,
          card(persons.length + '人合計',observed.length ? currentTotal : null,ink,details(currentTotal,persons.length))),
        h('div',{class:'finance-tuition-chart'},chart,
          h('div',{class:'finance-tuition-reference finance-source-note'},
            h('span',{},'学費以外の教育費（共通・未分類） ',h('strong',{},amount(observed.length ? otherTotal : null))),
            h('span',{},'教育費還付 ',h('strong',{},amount(observed.length ? sumTuitionMonths(refunds,observed) : null))))));
    }
    function showPeriod() {
      const start = mode === 'fiscal' ? 4 : 1;
      const labels = periodMonths(year,start);
      const prior = periodMonths(year-1,start);
      const observed = labels.filter(key => key <= through);
      const totals = persons.map(({months}) => sumTuitionMonths(months,observed));
      // Compare like with like: the same months of the previous period while this period is still in progress.
      const priorSame = prior.slice(0,observed.length);
      const priorName = observed.length < labels.length ? '前年同期' : '前期';
      const priorTotals = persons.map(({months}) => sumTuitionMonths(months,priorSame));
      priorTotals.push(addTuitionAmounts(priorTotals));
      const details = (value,i) => [h('span',{},priorName + ' ' + amount(priorTotals[i])),
        h('span',{},'差 ' + delta(value-priorTotals[i],amount))];
      const bars = persons.map(({person,months},i) => ({
        label:person,color:tuitionColor(i),
        values:labels.map(key => key <= through ? months[key] ?? 0 : null)
      }));
      show(totals,observed,details,graph(yearLabel(year) + 'の月別学費',{
        ...monthlyComparison(labels,through),axisSize:15,stacked:true,bars,
        monthNotes:labels.map((key,i) => key <= through && bars.every(bar => bar.values[i] === 0)
          ? '支払いなし' : ''),
        lines:[{label:yearLabel(year-1) + ' 合計',color:muted,dash:'5 4',labels:prior,
          values:prior.map(key => addTuitionAmounts(persons.map(({months}) => months[key] ?? 0)))}]
      },{note:'– は支払いなし · 網掛けは未取得'}));
    }
    function showTotal() {
      if (!firstTuition) {
        show(persons.map(() => null),[],() => [],panel('学費の記録なし',[]));
        return;
      }
      const firstYear = yearOf(firstTuition);
      const periods = Array.from({length:yearOf(through)-firstYear+1},(_,i) =>
        periodMonths(firstYear+i,1).filter(key => key >= firstTuition && key <= through));
      const labels = periods.map((_,i) => firstYear+i + '年');
      const observed = periods.flat();
      const totals = persons.map(({months}) => sumTuitionMonths(months,observed));
      const bars = persons.map(({person,months},i) => ({
        label:person,color:tuitionColor(i),values:periods.map(keys => sumTuitionMonths(months,keys))
      }));
      let cumulative = 0;
      const running = labels.map((_,i) => {
        cumulative += addTuitionAmounts(bars.map(bar => bar.values[i]));
        return cumulative / moneyScale;
      });
      const recordLength = [Math.floor(observed.length/12),observed.length%12];
      const detail = '記録 ' + (recordLength[0] ? recordLength[0] + '年' : '') +
        (recordLength[1] ? recordLength[1] + 'か月' : '');
      const notes = ['記録期間内の未計上月は0円'];
      if (firstTuition.slice(5) !== '01') notes.push(period(firstTuition) + 'から');
      if (through.slice(5) !== '12') notes.push(period(through) + 'まで');
      show(totals,observed,() => [h('span',{},detail)],graph('暦年別の学費',{
        ...yens,labels,axisSize:15,tight:true,compact:true,stacked:true,bars,rightUnit:yens.unit,
        monthNotes:labels.map((_,i) => bars.every(bar => bar.values[i] === 0) ? '0円' : ''),
        lines:[{label:'累計（右軸）',color:ink,secondary:true,values:running,
          format:value => amount(value * moneyScale)}]
      },{note:notes.join(' · ')}));
    }
    function sync() {
      const totalMode = mode === 'total';
      picker.element.hidden = totalMode;
      if (!totalMode) picker.sync(years(mode),year);
      buttons.forEach((button,i) => button.setAttribute('aria-pressed',modes[i][0] === mode));
      rangeNote.textContent = totalMode
        ? firstTuition ? '累計 ' + period(firstTuition) + '〜' + period(through) + '（記録開始以前は含まない）' : '累計対象の記録なし'
        : '取得済み ' + period(through) + 'まで';
      plots = [];
      if (totalMode) showTotal();
      else showPeriod();
      plots.forEach(draw => draw());
    }
    sync();
    return [h('div',{class:'finance-cf-range finance-comparison-range'},
      h('div',{class:'finance-cf-presets',role:'group','aria-label':'集計区分'},buttons),picker.element,
      rangeNote),content];
  }

  const rateText = value => decimal.format(value * 100) + '%';

  function spendTotals(groups) {
    const totals = new Map();
    for (const {items} of groups) {
      for (const {category,amount} of items) totals.set(category,(totals.get(category) ?? 0) + amount);
    }
    return totals;
  }

  function spendRankTable(title,items,mode,notes) {
    const total = sumAvailable(items.map(item => item.amount));
    const compare = mode !== 'all';
    const prior = mode === 'month' ? ['前年同月支出','前年同月差','前年同月比'] : ['前年同期支出','前年同期差','前年同期比'];
    return panel(title,[
      h('div',{class:'finance-spend-notes'},
        notes.map(note => h('p',{class:'finance-source-note'},note)),
        compare ? h('div',{class:'finance-legend'},
          h('span',{class:'sv-negative'},'▲ 支出増'),h('span',{class:'sv-positive'},'▼ 支出減')) : null),
      pagedTable(['順位','大分類','支出','構成比',...(compare ? prior : [])],items.map((item,i) => [
        number(item.amount) ? i + 1 : '—',item.category,{value:amount(item.amount),label:'支出'},
        {value:total > 0 && number(item.amount) ? rateText(item.amount / total) : '—',label:'構成比'},
        ...(compare ? [{value:number(item.prior) ? amount(item.prior) : '比較対象なし',label:prior[0]},
          {value:delta(item.change,amount),label:prior[1],className:missing(item.change) || spendSign(item.change)},
          {value:delta(item.changeRate,rateText),label:prior[2],
            className:missing(item.changeRate) || spendSign(item.changeRate)}] : [])
      ]),[0,2,3,4,5,6])
    ]);
  }

  function renderSpendRank({month,items,months}) {
    if (months === undefined) return spendRankTable(period(month),items,'month',[]);
    if (!months.length) return spendRankTable(period(month),[],'month',['支出の実績月は未取得']);
    const byKey = new Map(months.map(group => [group.month,group]));
    const years = [...new Set(months.map(group => yearOf(group.month)))].reverse();
    let mode = 'month';
    let selectedMonth = latest(months).month;
    let selectedYear = years[0];
    const display = h('div',{class:'finance-choice-content'});
    const presets = [['month','月'],['year','年'],['all','全期間']];
    const buttons = presets.map(([value,label]) => {
      const button = h('button',{type:'button'},label);
      button.onclick = () => {
        mode = value;
        sync();
      };
      return button;
    });
    const monthSelect = h('select',{'aria-label':'対象月'},months.slice().reverse().map(({month}) =>
      h('option',{value:month},period(month))));
    const yearSelect = h('select',{'aria-label':'対象年'},years.map(year =>
      h('option',{value:String(year)},year + '年')));
    const monthLabel = h('label',{},h('span',{},'対象月'),monthSelect);
    const yearLabel = h('label',{},h('span',{},'対象年'),yearSelect);
    const dates = h('div',{class:'finance-cf-dates'},monthLabel,yearLabel);
    monthSelect.value = selectedMonth;
    yearSelect.value = String(selectedYear);
    monthSelect.onchange = () => { selectedMonth = monthSelect.value; sync(); };
    yearSelect.onchange = () => { selectedYear = Number(yearSelect.value); sync(); };

    function sync() {
      buttons.forEach((button,i) => button.setAttribute('aria-pressed',mode === presets[i][0]));
      dates.hidden = mode === 'all';
      monthLabel.hidden = mode !== 'month';
      yearLabel.hidden = mode !== 'year';
      const groups = mode === 'all' ? months : mode === 'year' ?
        months.filter(group => yearOf(group.month) === selectedYear) : [byKey.get(selectedMonth)];
      const from = groups[0].month;
      const to = latest(groups).month;
      const notes = [];
      const gaps = missingMonthKeys(from,to,byKey);
      if (gaps.length) notes.push('集計から除外した欠測月（' + monthList(gaps) + '）');
      const priorKeys = mode === 'all' ? [] : groups.map(group => monthKey(index(group.month)-12));
      const absent = priorKeys.filter(key => !byKey.has(key));
      if (mode === 'all') notes.push('全期間の比較対象なし');
      else if (absent.length) notes.push('比較対象なし（欠測月 ' + monthList(absent) + '）');
      else notes.push('比較対象 ' + periodRange(priorKeys[0],latest(priorKeys)) + (gaps.length ? '（対応する実績月のみ）' : ''));
      const prior = absent.length ? new Map() : spendTotals(priorKeys.map(key => byKey.get(key)));
      const ranking = [...spendTotals(groups)].map(([category,amount]) => {
        // The comparison months exist, so a category with no rows there spent 0円 (not missing).
        const previous = mode === 'all' || absent.length ? undefined : prior.get(category) ?? 0;
        const change = previous === undefined ? null : amount - previous;
        return {category,amount,prior:previous,change,changeRate:previous > 0 ? change / previous : null};
      }).sort((a,b) => b.amount - a.amount);
      display.replaceChildren(spendRankTable(periodRange(from,to) + 'の支出ランク',ranking,mode,notes));
      layoutTablePages(display);
    }

    sync();
    return [h('div',{class:'finance-cf-range finance-spend-range','aria-label':'表示期間',role:'group'},
      h('div',{class:'finance-cf-presets'},buttons),dates),display];
  }

  const renderers = {
    finance_dashboard({brief,year,closedMonth,outlook,months,wallet,cardBudget,recentCardUses},meta) {
      const now = monthAt(meta.now || new Date());
      const budget = cardBudget?.month === now ? cardBudget : null;
      return [
        h('section',{class:'finance-dashboard-top'},
          h('div',{class:'finance-dashboard-brief'},h('h2',{},period(brief.month) + 'の家計'),
            h('p',{class:'finance-dashboard-state'},
              [brief.risk && !brief.status.includes(brief.risk) ? brief.risk : '',brief.status || '—'].filter(Boolean).join(' ')),
            h('p',{class:'finance-comment'},brief.comment || '—'),
            h('div',{class:'finance-dashboard-brief-totals'},
              h('span',{},'収入 ' + amount(brief.income)),h('span',{},'支出 ' + amount(brief.expense)),
              h('span',{},'収支 ' + amount(brief.balance)))),
          h('div',{class:'finance-dashboard-outlook'},h('h2',{},year + '年 年間着地見込み'),
            h('div',{class:'sv-kpis finance-kpis'},
              kpi('支出',amount(outlook.expense)),kpi('収入',amount(outlook.income)),
              kpi('収支',amount(outlook.balance),sign(outlook.balance)))),
          dashboardPopio(budget?.rate,brief.risk)),
        h('div',{class:'finance-dashboard-grid'},
          h('section',{class:'finance-dashboard-charts'},dashboardCharts(months,closedMonth)),
          dashboardLedger(wallet,budget,recentCardUses,now)),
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
          {value:amount(item.amount),className:missing(item.amount),label:'金額'},
          {value:delta(item.change,amount),label:'前月差'},{...risk(item.risk),label:'リスク'}
        ]),[2,3],intro);
      };
      return periods ? monthChoices('対象月',periods,breakdown) : panel(period(month),breakdown({items}));
    },
    finance_utility({months,series:groups,bills}) {
      const dataMonths = months.filter((_,i) => groups.some(item => number(item.points[i].amount)));
      const through = latest(dataMonths);
      const firstYear = yearOf(months[0]);
      const endYear = yearOf(through || latest(months));
      const years = Array.from({length:endYear-firstYear+1},(_,i) => endYear-i);
      if (utilityYear === undefined) utilityYear = readSelection(utilityYearKey);
      let year = years.includes(utilityYear) ? utilityYear : endYear;
      const picker = yearPicker(value => value + '年',next => {
        if (!years.includes(next)) return;
        utilityYear = year = next;
        saveSelection(utilityYearKey,year);
        display.refresh();
      });
      picker.sync(years,year);
      const records = months.map((month,i) => ({month,i,bills:bills?.filter(bill => bill.month === month) || []}));
      const summary = () => monthChoices('請求月',records,({month,i}) =>
        panel(period(month) + 'の請求',table(['種別','金額','使用量','単価'],groups.map(({category,unit,points}) => {
          const {amount:value,used,unitPrice} = points[i];
          return [category,amount(value),measurement(used,unit),measurement(unitPrice,unit ? '円/' + unit : '円')];
        }),[1,2,3])));
      const entries = [['trend','請求月別グラフ'],['table','請求月別一覧']];
      const billedMonths = records.filter(item => item.bills.length);
      if (billedMonths.length) entries.push(['bills','請求明細']);
      const display = choiceControl('表示',entries,view => {
        if (view === 'trend') return [
          h('div',{class:'finance-comparison-range finance-utility-range'},picker.element),
          utilityChart(months,groups,through,year)
        ];
        if (view === 'table') return summary();
        return monthChoices('請求月',billedMonths,({bills}) => chooser('請求',bills.map((item,i) =>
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
        }));
      });
      return display.element;
    },
    finance_tuition:renderTuition,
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
    finance_spend_rank:renderSpendRank
  };

  const board = document.querySelector('[data-finance-view]');
  if (board) {
    const {financeView:view} = board.dataset;
    const status = board.querySelector('.sv-status');
    const content = board.querySelector('.sv-content');
    const redraw = () => {
      if (board.hidden) return;
      layoutTablePages(content);
      fitVendorRows?.();
      plots.forEach(draw => draw());
    };
    const rotatesTables = ['finance_cashflow','finance_pickup','finance_vendor_rank','finance_spend_rank'].includes(view);
    let shownSnapshot;
    if (rotatesTables) {
      content.addEventListener('pointerdown',event => {
        if (event.pointerType === 'touch' && !fitVendorRows) scheduleTablePages(touchPauseMs);
      });
    }
    if (rotatesTables) {
      new window.MutationObserver(() => {
        if (board.hidden) return;
        redraw();
      }).observe(board,{attributes:true,attributeFilter:['hidden']});
    }
    window.addEventListener('resize',redraw);
    SignageView.load({view,maxCacheAgeMs,
      validate:(data,{now}) => validate(view,data,now),
      render(data,meta) {
        const vendorV2 = view === 'finance_vendor_rank' && data.source === 'v2';
        status.textContent = vendorV2 && !meta.warning ? (meta.source === 'fixture' ? 'サンプル' : '') :
          (meta.source === 'fixture' ? 'サンプル · ' : '') + meta.statusText;
        status.classList.toggle('sv-warning',meta.warning);
        // A routine refresh of identical data must not turn a page during a touch pause.
        const snapshot = rotatesTables ? JSON.stringify([view === 'finance_vendor_rank' ?
          monthAt(meta.now || new Date()) : '',data]) : undefined;
        if (rotatesTables && snapshot === shownSnapshot) return;
        plots = [];
        fitVendorRows = undefined;
        if (vendorV2) {
          window.clearTimeout(tablePageTimer);
          tablePageTimer = undefined;
        }
        content.replaceChildren(...[].concat(vendorV2 ? renderVendorV2(data) : renderers[view](data,meta)));
        shownSnapshot = snapshot;
        redraw();
      }
    });
  }

  window.SignageFinance = {validate, amount, delta, maxCacheAgeMs};
})(window);
