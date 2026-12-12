(function (window) {
  'use strict';

  const {document, SignageView, SignageChart} = window;
  const {h} = SignageView;
  const {positive, negative, blue, ink, muted} = SignageChart.financeColors;
  const whole = new Intl.NumberFormat('ja-JP', {maximumFractionDigits:0});
  const decimal = new Intl.NumberFormat('ja-JP', {maximumFractionDigits:1});
  const dateKey = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Tokyo', year:'numeric', month:'2-digit'});
  const maxCacheAgeMs = 24 * 60 * 60 * 1000;
  const moneyScale = 10000;
  const categoryColors = [blue, '#985114', positive, '#764781', '#a0363d',
    '#227179', '#656125', '#4d5771', '#8793a3'];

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
  const rankItem = value => row(value,{label:string(200),amount:number}) && !!value.label.trim();
  const bridgeSteps = [
    ['期初資金',0,'BalanceStart'], ['生活CF',1,'CF'], ['投資CF',2,'CF'], ['財務CF',3,'CF'],
    ['未分類CF',4,'Review'], ['調整差額',5,'Adjustment'], ['期末資金',9,'BalanceEnd']
  ];
  const plSchema = {expense:maybe,income:maybe,expenseForecast:maybe,incomeForecast:maybe,cumulative:maybe};

  const validators = {
    finance_dashboard(data, now) {
      return annual(data.year,now) && row(data.brief,{month:isMonth,status:string(80),risk:string(12),
        comment:string(200),income:maybe,expense:maybe,balance:maybe}) && fresh(data.brief.month,now) &&
        list(data.months,12,item => row(item,{month:isMonth,...plSchema}),12) &&
        annualKeys(data.months.map(item => item.month),data.year,now,true) &&
        data.months.every(item => item.month <= now || ['expense','income','cumulative'].every(key => item[key] == null)) &&
        data.months.some(item => Object.keys(plSchema).some(key => number(item[key])));
    },
    finance_cashflow(data, now) {
      return monthly(data.months,24,{operating:maybe,investing:maybe,financing:maybe,net:maybe},now) &&
        fresh(data.bridgeMonth,now) && list(data.steps,7,value => row(value,
          {step:string(12),kind:string(12),order:Number.isInteger,amount:maybe}),7) &&
        data.steps.every(({step,order,kind},i) => step === bridgeSteps[i][0] && order === bridgeSteps[i][1] &&
          kind === bridgeSteps[i][2]);
    },
    finance_pickup(data, now) {
      return fresh(data.month,now) && list(data.items,10,item => row(item,
        {kind:string(40),category:string(80),risk:string(24),amount:maybe}),1);
    },
    finance_trend_total(data, now) {
      return monthly(data.months,36,{expense:maybe,average:maybe},now);
    },
    finance_trend_category(data, now) {
      return annual(data.year,now) && Array.isArray(data.months) && annualKeys(data.months,data.year,now) &&
        list(data.series,9,item => row(item,{category:string(80),points:value => points(value,data.months,{amount:maybe})}));
    },
    finance_trend_yoy(data, now) {
      return annual(data.year,now) && list(data.months,12,isMonth,12) && annualKeys(data.months,data.year,now,true) &&
        list(data.series,8,item => row(item,{category:string(80),points:value => points(value,data.months,{actual:maybe,prior:maybe})}) &&
          item.points.every((point,i) => data.months[i] <= now || point.actual == null));
    },
    finance_utility(data, now) {
      return sequence(data.months,24,key => key <= now) && fresh(latest(data.months),now) &&
        list(data.series,6,item => row(item,{category:string(40),unit:value => ['', 'kWh','m³'].includes(value),
          points:value => points(value,data.months,{amount:maybe,used:maybe,unitPrice:maybe})}),1);
    },
    finance_vendor_rank(data, now) {
      return fresh(data.month,now) && string(32)(data.window) && list(data.current,20,rankItem) &&
        list(data.overall,10,rankItem);
    },
    finance_spend_rank(data, now) {
      return annual(data.year,now) && isMonth(data.month) && data.month.startsWith(data.year + '-') && data.month <= now &&
        list(data.items,20,item => row(item,{category:string(80),amount:number,change:maybe,changeRate:maybe}));
    }
  };

  const expectedKeys = {
    finance_dashboard:['year','brief','months'],
    finance_cashflow:['months','bridgeMonth','steps'],
    finance_pickup:['month','items'],
    finance_trend_total:['months'],
    finance_trend_category:['year','months','series'],
    finance_trend_yoy:['year','months','series'],
    finance_utility:['months','series'],
    finance_vendor_rank:['month','window','current','overall'],
    finance_spend_rank:['year','month','items']
  };
  function validate(view, data, now) {
    const keys = expectedKeys[view];
    return Boolean(keys && now instanceof Date && Number.isFinite(now.getTime()) &&
      row(data,Object.fromEntries(keys.map(key => [key,() => true]))) && validators[view](data,monthAt(now)));
  }

  let plots = [];
  function panel(title, child) {
    return h('section',{class:'finance-panel'},h('h2',{},title),child);
  }
  function legend(items) {
    return h('div',{class:'finance-legend'},items.map(item =>
      h('span',{},h('i',{class:item.dash ? 'dashed' : item.line ? 'line' : '',
        style:'--legend-color:' + item.color}),item.label)));
  }
  function series(rows, key, label, color, options = {}) {
    return {label,color,values:rows.map(row => row[key]),...options};
  }
  function graph(title, options, {showLegend = true, year = false} = {}) {
    const host = h('div',{class:'finance-plot'});
    plots.push(() => SignageChart.financePlot(host,{title,...options,
      short:options.short || (year ? options.labels.map(monthNumber) : options.labels)}));
    const items = [...(options.bars || []), ...(options.lines || []).map(line => ({...line,line:true}))];
    return panel(title,[showLegend && items.length ? legend(items) : null,host]);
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
  function kpi(label, value, className = '') {
    return h('div',{},h('div',{class:'finance-kpi-label'},label),
      h('div',{class:'sv-kpi-value ' + className},value));
  }

  const kinds = new Map([
    ['monthly_story','月次診断'],['main_cause','主因'],['one_time_factor','一時要因'],
    ['ongoing_risk','継続リスク'],['not_main_cause','主因の評価'],['family_comment','共有コメント案']
  ]);
  function risk(level) {
    switch (level.toLowerCase()) {
      case 'red':
      case 'high': return {value:'高',className:'sv-warning'};
      case 'yellow':
      case 'medium': return {value:'中',className:'sv-caution'};
      case 'green':
      case 'low': return {value:'低',className:'sv-positive'};
      default: return {value:level || '—',className:level ? '' : 'sv-missing'};
    }
  }

  function ranking(items, color) {
    const max = Math.max(1,...items.map(item => item.amount));
    return table(['順位','支払先','金額'],items.map((item,i) => {
      const characters = Array.from(item.label);
      const label = characters.length > 24 ? characters.slice(0,23).join('') + '…' : item.label;
      return [i+1, h('div',{class:'finance-rank-label',title:label},
        h('span',{class:'finance-rank-bar',style:'--rank-share:' + (item.amount/max*100) + '%;--rank-color:' + color}),
        h('span',{},label)),amount(item.amount)];
    }),[0,2]);
  }

  const renderers = {
    finance_dashboard({brief,year,months}) {
      const actual = months.filter(item => number(item.expense) || number(item.income));
      return [
        h('section',{class:'finance-summary'},h('h2',{},period(brief.month) + 'の家計'),
          h('div',{class:'sv-kpis finance-kpis'},
            kpi('状態',brief.risk + ' ' + (brief.status || '—')),
            kpi('収入',amount(brief.income),missing(brief.income)),
            kpi('支出',amount(brief.expense),missing(brief.expense)),
            kpi('収支',amount(brief.balance),missing(brief.balance) || sign(brief.balance))),
          h('p',{class:'finance-comment'},brief.comment || '—')),
        graph(year + '年の月別収支' + (actual.length ? ' · 実績 ' + monthNumber(latest(actual).month) + 'まで' : ''),{
          ...yens, labels:months.map(record => record.month),
          bars:[series(months,'expense','支出実績',negative),series(months,'income','収入実績',blue),
            series(months,'expenseForecast','支出見込み','#deaab0'),series(months,'incomeForecast','収入見込み','#b4cbe3')],
          lines:[series(months,'cumulative','累計収支',ink)]},{year:true})
      ];
    },
    finance_cashflow({months,bridgeMonth,steps}) {
      const keys = months.map(item => item.month);
      const bridgeLabels = ['期首','生活','投資','財務','未分類','調整','期末'];
      const end = latest(months);
      return [
        h('div',{class:'sv-kpis finance-kpis finance-cf-kpis'},
          kpi(period(end.month) + ' 分類済み純CF',amount(end.net),missing(end.net) || sign(end.net)),
          kpi(period(bridgeMonth) + ' 期首資金',amount(steps[0].amount),missing(steps[0].amount)),
          kpi(period(bridgeMonth) + ' 期末資金',amount(latest(steps).amount),missing(latest(steps).amount))),
        split(graph('月次キャッシュフロー · ' + span(keys),{
          ...yens,labels:keys,stacked:true,bars:[series(months,'operating','生活CF',blue),
            series(months,'investing','投資CF','#985114'),series(months,'financing','財務CF','#764781')],
          lines:[series(months,'net','分類済み純CF',ink)]
        }),graph(period(bridgeMonth) + 'の資金増減 · 管理対象銀行',{
          ...yens, labels:steps.map(item => item.step), short:bridgeLabels, steps, allLabels:true
        })),
        table(bridgeLabels,[steps.map(item => ({
          value:item.kind.startsWith('Balance') ? amount(item.amount) : delta(item.amount,amount),
          className:missing(item.amount) || (item.kind.startsWith('Balance') ? '' : sign(item.amount))}))],[0,1,2,3,4,5,6])
      ];
    },
    finance_pickup({month,items}) {
      return panel(period(month),table(['種別','カテゴリ','金額','リスク'],items.map(item => [
        kinds.get(item.kind) || item.kind || '—',item.category || '—',
        {value:amount(item.amount),className:missing(item.amount)},risk(item.risk)
      ]),[2]));
    },
    finance_trend_total({months}) {
      const keys = months.map(item => item.month);
      const last = latest(months);
      return [
        h('div',{class:'sv-kpis finance-kpis finance-two-kpis'},
          kpi(period(last.month) + ' 支出',amount(last.expense),missing(last.expense)),
          kpi('12か月移動平均',amount(last.average),missing(last.average))),
        graph('月別の支出 · ' + span(keys),{...yens,labels:keys,
          bars:[series(months,'expense','支出',negative)],lines:[series(months,'average','12か月移動平均',blue)]})
      ];
    },
    finance_trend_category({year,months,series:groups}) {
      const title = year + '年の大分類別支出 · ' + monthNumber(months[0]) + '〜' + monthNumber(latest(months));
      if (!groups.length) return panel(title,h('p',{class:'sv-missing'},'表示できる集計がありません'));
      if (groups.length <= 8) {
        const host = h('div',{class:'finance-plot'});
        plots.push(() => SignageChart.columns(host,{title,labels:months.map(monthNumber),unit:'万円',stacked:true,
          series:groups.map(item => ({name:item.category,
            values:item.points.map(point => number(point.amount) ? point.amount / moneyScale : null)}))}));
        return panel(title,host);
      }
      return graph(title,{...yens,labels:months,stacked:true,bars:groups.map((item,i) =>
        series(item.points,'amount',item.category,categoryColors[i]))},{year:true});
    },
    finance_trend_yoy({year,months,series:groups}) {
      return [
        h('div',{class:'finance-subhead'},h('h2',{},year + '年と' + (year-1) + '年の中分類別支出'),
          legend([{label:year + '年',color:blue,line:true},{label:(year-1) + '年',color:muted,dash:true}])),
        groups.length ? h('div',{class:'finance-grid finance-multiples'},groups.map(item => graph(item.category,{
          ...yens,labels:months,compact:true,
          lines:[series(item.points,'actual',String(year),blue),series(item.points,'prior',String(year-1),muted,{dash:'5 4'})]
        },{showLegend:false,year:true}))) : h('p',{class:'sv-missing'},'表示できる集計がありません')
      ];
    },
    finance_utility({months,series:groups}) {
      const last = latest(months);
      const latestRows = groups.map(({category,unit,points}) => {
        const point = latest(points);
        return [category,{value:amount(point.amount),className:missing(point.amount)},
          {value:quantity(point.used,unit),className:missing(point.used)},
          {value:quantity(point.unitPrice,unit ? '円/' + unit : '円/使用量'),className:missing(point.unitPrice)}];
      });
      return [
        h('div',{class:'finance-subhead'},h('h2',{},'請求月別 · ' + span(months)),
          legend([{label:'金額（左軸）',color:blue},{label:'使用量（右軸）',color:positive,line:true}])),
        h('div',{class:'finance-grid finance-utility-grid',style:'--utility-count:' + Math.min(3,groups.length)},groups.map(item =>
          graph(item.category,{...yens,labels:months,
            short:months.map(key => key.slice(2).replace('-','/')),compact:true,
            bars:[series(item.points,'amount','金額',blue)],
            lines:[series(item.points,'used','使用量',positive,{secondary:true,
              format:value => quantity(value,item.unit)})],rightUnit:item.unit || '使用量'
          },{showLegend:false}))),
        panel(period(last) + 'の請求',table(['種別','金額','使用量','単価'],latestRows,[1,2,3]))
      ];
    },
    finance_vendor_rank({month,window,current,overall}) {
      return split(panel(period(month) + ' · Top 20',ranking(current,blue)),
        panel(window + ' · Top 10',ranking(overall,blue)));
    },
    finance_spend_rank({month,items}) {
      return panel(period(month),[
        h('div',{class:'finance-legend'},
          h('span',{class:'sv-negative'},'▲ 支出増'),h('span',{class:'sv-positive'},'▼ 支出減')),
        table(['順位','大分類','支出','前年同月差','前年同月比'],
          items.map((item,i) => [i+1,item.category,amount(item.amount),
            {value:delta(item.change,amount),className:missing(item.change) || spendSign(item.change)},
            {value:delta(item.changeRate,value => decimal.format(value * 100) + '%'),
              className:missing(item.changeRate) || spendSign(item.changeRate)}]),[0,2,3,4])
      ]);
    }
  };

  const board = document.querySelector('[data-finance-view]');
  if (board) {
    const {financeView:view,legacyUrl} = board.dataset;
    const status = board.querySelector('.sv-status');
    const content = board.querySelector('.sv-content');
    const redraw = () => plots.forEach(draw => draw());
    window.addEventListener('resize',redraw);
    SignageView.load({view,legacyUrl,maxCacheAgeMs,
      validate:(data,{now}) => validate(view,data,now),
      render(data,meta) {
        plots = [];
        content.replaceChildren(...[].concat(renderers[view](data)));
        status.textContent = (meta.source === 'fixture' ? 'サンプル · ' : '') + meta.statusText;
        status.classList.toggle('sv-warning',meta.warning);
        redraw();
      }
    });
  }

  window.SignageFinance = {validate, amount, delta, maxCacheAgeMs};
})(window);
