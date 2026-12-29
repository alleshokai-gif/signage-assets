(function (window) {
  'use strict';

  // 公的負担・還元分析 (kaz-context #767). Shows only the totals the authenticated API returns.
  const {document, SignageView} = window;
  const {h} = SignageView;
  const NS = 'http://www.w3.org/2000/svg';
  const whole = new Intl.NumberFormat('ja-JP', {maximumFractionDigits:0});
  const tokyoDay = new Intl.DateTimeFormat('ja-JP', {timeZone:'Asia/Tokyo', year:'numeric', month:'numeric', day:'numeric'});
  const maxCacheAgeMs = 24 * 60 * 60 * 1000;
  const staleAfterMs = 3 * 24 * 60 * 60 * 1000;
  const sourceStaleAfterMs = 10 * 24 * 60 * 60 * 1000;
  const color = {tax:'var(--pb-tax)', social:'var(--pb-social)', back:'var(--pb-back)', net:'var(--pb-accent)', total:'var(--pb-border-strong)'};
  const stateLabel = {complete:'確定', provisional:'暫定', partial:'部分集計'};
  const markLabel = {provisional:'暫定', estimated:'推定', missing:'資料なし'};
  const annualSections = [['tax','税',color.tax], ['social','社会保険',color.social], ['credit','税額控除',color.back], ['benefit','給付',color.back]];
  const cashSections = [['tax','税',color.tax], ['settlement','精算の納付',color.tax], ['social','社会保険',color.social],
    ['refund','還付',color.back], ['benefit','給付',color.back]];

  const yen = value => value === null ? '—' : (value < 0 ? '−' : '') + whole.format(Math.abs(value)) + '円';
  const man = value => whole.format(value / 10000);
  const percent = value => (value * 100).toFixed(1) + '%';
  const sum = items => items.reduce((total, item) => total + (item.amount ?? 0), 0);

  // ---- validation: a payload whose totals do not add up is never drawn ----
  const isObject = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));
  const isMoney = value => typeof value === 'number' && Number.isFinite(value);
  const moneyOrNull = value => value === null || isMoney(value);
  const isText = value => typeof value === 'string' && value.length <= 400;
  const isYear = value => Number.isInteger(value) && value >= 2000 && value < 2200;
  const near = (a, b, tolerance = .5) => Math.abs(a - b) <= tolerance;
  const ascending = (rows, key) => rows.every((row, i) => i === 0 || row[key] > rows[i - 1][key]);

  function validItems(items, allowed) {
    return Array.isArray(items) && items.length <= 60 && items.every(item => isObject(item) && allowed.includes(item.section) &&
      isText(item.id) && isText(item.label) && item.label && ['confirmed','provisional','estimated','missing'].includes(item.status) &&
      (item.status === 'missing' ? item.amount === null : isMoney(item.amount) && item.amount >= 0) &&
      [item.target, item.evidence, item.note].every(isText)) &&
      new Set(items.map(item => item.section + '|' + item.id)).size === items.length;
  }
  const part = (items, ...names) => sum(items.filter(item => names.includes(item.section)));

  function validCash(cash) {
    return cash === null || isObject(cash) && ['complete','provisional'].includes(cash.status) && validItems(cash.items, ['tax','social','settlement','refund','benefit']) && cash.items.every(item => item.amount !== null) &&
      [cash.paid, cash.refunds, cash.benefits, cash.net].every(isMoney) && Array.isArray(cash.notes) && cash.notes.every(isText) &&
      near(cash.paid, part(cash.items,'tax','social','settlement')) && near(cash.refunds, part(cash.items,'refund')) &&
      near(cash.benefits, part(cash.items,'benefit')) && near(cash.net, cash.paid - cash.refunds - cash.benefits);
  }

  function validYear(entry) {
    if (!isObject(entry) || !isYear(entry.year) || !Object.prototype.hasOwnProperty.call(stateLabel, entry.status) ||
        !isMoney(entry.burden) || ![entry.credits, entry.preCredit, entry.benefits, entry.net, entry.income, entry.rate].every(moneyOrNull) ||
        !Array.isArray(entry.missing) || !entry.missing.every(isText) || !Array.isArray(entry.notes) || !entry.notes.every(isText) ||
        !isObject(entry.checks) || !['ok','diff','na'].every(key => Number.isInteger(entry.checks[key]) && entry.checks[key] >= 0) ||
        !validItems(entry.items, ['tax','social','credit','benefit','income']) || !validCash(entry.cash)) return false;
    if (!near(entry.burden, part(entry.items,'tax','social')) || !near(entry.credits ?? 0, part(entry.items,'credit')) ||
        !near(entry.benefits ?? 0, part(entry.items,'benefit')) ||
        entry.income !== null && !near(entry.income, part(entry.items,'income')) ||
        entry.preCredit !== null && !near(entry.preCredit, entry.burden + (entry.credits ?? 0))) return false;
    if (entry.status === 'partial') return entry.net === null && entry.rate === null && entry.preCredit === null;
    return entry.items.every(item => item.amount !== null) && isMoney(entry.net) && isMoney(entry.rate) && entry.income > 0 &&
      near(entry.net, entry.burden - (entry.benefits ?? 0)) && near(entry.rate, entry.net / entry.income, 1e-6);
  }

  function validate(data, now) {
    return isObject(data) && data.schema === 'public-burden-v1' && now instanceof Date && Number.isFinite(now.getTime()) &&
      isText(data.updatedAt) && Number.isFinite(Date.parse(data.updatedAt)) && isText(data.sourceGeneratedAt) && Number.isFinite(Date.parse(data.sourceGeneratedAt)) && isText(data.ledgerThrough) &&
      isText(data.scope) && isObject(data.definitions) && ['burden','income','rate','credits'].every(key => isText(data.definitions[key])) &&
      Array.isArray(data.years) && data.years.length > 0 && data.years.length <= 60 && data.years.every(validYear) && ascending(data.years,'year') &&
      data.years.at(-1).year <= now.getFullYear() + 1 &&
      Array.isArray(data.residentFiscal) && data.residentFiscal.length <= 60 && data.residentFiscal.every(row => isObject(row) &&
        isYear(row.fiscalYear) && isYear(row.incomeYear) && (row.status === 'missing' ? row.total === null : row.status === 'confirmed' && isMoney(row.total)) &&
        [row.donationCredit, row.housingCredit, row.otherCredit].every(moneyOrNull) && isText(row.evidence)) && ascending(data.residentFiscal,'fiscalYear');
  }

  // ---- figures ----
  function svg(parent, tag, attributes, text) {
    const node = document.createElementNS(NS, tag);
    for (const [key, value] of Object.entries(attributes || {})) node.setAttribute(key, value);
    if (text !== undefined) node.textContent = text;
    parent.appendChild(node);
    return node;
  }
  function plot(title, draw) {
    const host = h('div',{class:'pb-plot'});
    plots.push(() => {
      const width = host.clientWidth, height = host.clientHeight;
      if (!width || !height) return;
      const root = document.createElementNS(NS,'svg');
      root.setAttribute('viewBox',`0 0 ${width} ${height}`);
      root.setAttribute('aria-label',title);
      draw(root, width, height);
      host.replaceChildren(root);
    });
    return host;
  }

  // steps: {label, from, to, parts:[{value,color}]}
  function waterfall(title, steps) {
    return plot(title, (root, width, height) => {
      const top = 26, low = height - 28, max = Math.max(...steps.flatMap(step => [step.from, step.to]), 1);
      const min = Math.min(...steps.flatMap(step => [step.from, step.to]), 0);
      const y = value => low - (value - min) * (low - top) / (max - min);
      const slot = width / steps.length, bar = Math.min(slot * .62, 150);
      svg(root,'line',{x1:0,x2:width,y1:y(0),y2:y(0),stroke:'var(--pb-border-strong)'});
      steps.forEach((step, i) => {
        const x = slot * i + (slot - bar) / 2, high = Math.max(step.from, step.to);
        let at = Math.min(step.from, step.to);
        for (const {value, color:fill} of step.parts) {
          const size = Math.abs(value) * (low - top) / (max - min);
          svg(root,'rect',{x, y:y(at) - size, width:bar, height:size, fill});
          at += Math.abs(value);
        }
        if (i + 1 < steps.length) svg(root,'line',{x1:x + bar, x2:x + slot, y1:y(step.to), y2:y(step.to), stroke:'var(--pb-border-strong)', 'stroke-dasharray':'4 3'});
        svg(root,'text',{x:x + bar / 2, y:y(high) - 7, 'text-anchor':'middle', class:step.strong ? 'accent' : 'strong'},
          (step.sign || '') + (slot < 100 ? man(Math.abs(step.value)) + '万円' : yen(Math.abs(step.value))));
        svg(root,'text',{x:x + bar / 2, y:height - 7, 'text-anchor':'middle', class:(step.strong ? 'strong' : '') + (slot < 100 ? ' small' : '')}, slot < 100 && step.short || step.label);
      });
    });
  }

  function trend(title, rows, selected, choose) {
    return plot(title, (root, width, height) => {
      const defs = svg(root,'defs');
      for (const [id, fill] of [['tax',color.tax],['social',color.social]]) {
        const pattern = svg(defs,'pattern',{id:'pb-hatch-' + id, width:7, height:7, patternUnits:'userSpaceOnUse', patternTransform:'rotate(45)'});
        svg(pattern,'rect',{width:7,height:7,fill:'var(--pb-card)'});
        svg(pattern,'rect',{width:3,height:7,fill,opacity:.6});
      }
      const max = Math.max(1, ...rows.map(row => sum(row.parts))), min = Math.min(0, ...rows.map(row => row.net ?? 0));
      const top = 24, low = height - 50 - (height - 74) * -min / (max - min);
      const slot = width / rows.length, bar = Math.min(slot * .6, 56);
      const scale = value => value * (low - top) / max;
      rows.forEach((row, i) => {
        const x = slot * i, middle = x + slot / 2;
        const group = svg(root,'g',{role:'button', tabindex:0, 'aria-pressed':String(row.year === selected),
          'aria-label':`${row.year}年 ${row.label}${row.caption}`});
        group.addEventListener('click',() => choose(row.year));
        group.addEventListener('keydown',event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); choose(row.year); } });
        svg(group,'rect',{x, y:0, width:slot, height, fill:row.year === selected ? 'var(--pb-attention)' : 'transparent'});
        let at = low;
        for (const item of row.parts) {
          const size = scale(item.amount);
          at -= size;
          svg(group,'rect',{x:middle - bar / 2, y:at, width:bar, height:size, fill:row.muted ? `url(#pb-hatch-${item.key})` : color[item.key]});
        }
        if (row.net !== null) svg(group,'line',{x1:middle - bar / 2 - 5, x2:middle + bar / 2 + 5, y1:low - scale(row.net), y2:low - scale(row.net), stroke:color.net, 'stroke-width':4});
        svg(group,'text',{x:middle, y:at - 6, 'text-anchor':'middle', class:'small'}, row.label);
        svg(group,'text',{x:middle, y:height - 29, 'text-anchor':'middle', class:row.year === selected ? 'strong' : ''}, slot < 50 ? '’' + String(row.year).slice(2) : String(row.year));
        svg(group,'text',{x:middle, y:height - 8, 'text-anchor':'middle', class:row.strong ? 'accent small' : 'sub small'}, slot < 34 ? (row.year === selected ? row.shortCaption : '') : slot < 70 ? row.shortCaption : row.caption);
      });
      svg(root,'line',{x1:0,x2:width,y1:low,y2:low,stroke:'var(--pb-border-strong)'});
    });
  }

  // ---- page ----
  let plots = [];
  const chosen = {year:null, mode:'annual', tab:'items', item:null};
  let shown, content, board;

  const panel = (title, note, ...children) => h('section',{class:'pb-panel'}, h('h2',{},title,note ? h('span',{},note) : null), ...children);
  function button(label, press, attributes = {}) {
    const node = h('button',{type:'button',...attributes},label);
    if (attributes.disabled) node.disabled = true;
    node.addEventListener('click',press);
    return node;
  }
  function change(patch) {
    const focus = Object.keys(patch).length === 1 && document.activeElement?.getAttribute?.('data-key');
    Object.assign(chosen, patch);
    draw();
    if (focus) content.querySelector(`[data-key="${focus}"]`)?.focus();
  }

  function controls(entry, years) {
    const index = years.indexOf(entry);
    const select = h('select',{'aria-label':'表示する年','data-key':'year'}, years.slice().reverse().map(item =>
      h('option',{value:item.year},`${item.year}年`)));
    select.value = String(entry.year);
    select.addEventListener('change',() => change({year:Number(select.value), item:null}));
    const step = (label, target, key, name) => button(label,() => change({year:target.year, item:null}),
      {'aria-label':name, 'data-key':key, ...(target ? {} : {disabled:'disabled'})});
    const mode = (value, label) => button(label,() => change({mode:value, item:null}),{'aria-pressed':String(chosen.mode === value), 'data-key':value});
    const cash = chosen.mode === 'cash';
    const state = cash ? entry.cash?.status : entry.status;
    const names = entry.missing.map(id => entry.items.find(item => item.id === id)?.label || id);
    const reason = cash ? (entry.cash ? entry.cash.notes : []) :
      [...(names.length ? ['資料なし：' + names.join('、')] : []), ...entry.notes];
    return h('div',{class:'pb-bar'},
      h('div',{class:'pb-group pb-year'}, step('‹',years[index - 1],'prev','前の年'), select, step('›',years[index + 1],'next','次の年')),
      h('div',{class:'pb-group'}, mode('annual','年次の負担'), mode('cash','現金の出入り')),
      state ? h('span',{class:'pb-state ' + state}, cash && state === 'complete' ? '確定' : stateLabel[state]) : null,
      h('span',{class:'pb-reason'}, reason.join('／')));
  }

  function kpi(label, value, note, className = '') {
    const [, number, unit] = /^(.*?)(円|%)?$/.exec(value);
    return h('div',{class:'pb-kpi ' + className}, h('div',{class:'pb-kpi-label'},label),
      h('div',{class:'pb-kpi-value'},number,unit ? h('small',{},unit) : null), h('div',{class:'pb-kpi-note'},note));
  }
  function annualKpis(entry) {
    const pair = (label, value) => h('div',{}, h('div',{class:'pb-kpi-label'},label), h('div',{class:'pb-kpi-value'},value));
    const partial = entry.status === 'partial';
    const benefits = entry.items.filter(item => item.section === 'benefit' && item.amount !== null).length ? entry.benefits : null;
    return h('div',{class:'pb-kpis'},
      kpi(partial ? '負担（わかる分だけ）' : entry.status === 'provisional' ? '負担（暫定）' : '確定負担', yen(entry.burden), [h('span',{class:'pb-tax'},'税 ' + yen(part(entry.items,'tax'))), '　',
        h('span',{class:'pb-social'},'社会保険 ' + yen(part(entry.items,'social')))]),
      h('div',{class:'pb-kpi'}, h('div',{class:'pb-kpi-pair'}, pair('税額控除',yen(entry.credits)), pair('給付',yen(benefits))),
        h('div',{class:'pb-kpi-note'},'税額控除は左の負担に反映済み')),
      kpi('正味負担', yen(entry.net), partial ? '項目がそろわないため出しません' : '確定負担 − 給付', 'key'),
      kpi('実質公的負担率', entry.rate === null ? '—' : percent(entry.rate), partial ? '項目がそろわないため出しません' :
        `収入 ${yen(entry.income)} に対する割合`, 'key'));
  }
  function cashKpis(cash) {
    return h('div',{class:'pb-kpis'},
      kpi('支払', yen(cash.paid), '天引き・納付した税と社会保険'), kpi('還付', yen(cash.refunds), 'その年に口座へ戻った税'),
      kpi('給付', yen(cash.benefits), 'その年に受け取った給付'), kpi('差引', yen(cash.net), '支払 − 還付 − 給付', 'key'));
  }

  function annualSteps(entry) {
    const steps = [];
    const tax = part(entry.items,'tax'), social = part(entry.items,'social');
    const add = (label, value, from, to, parts, extra) => steps.push({label, value, from, to, parts, ...extra});
    if (entry.preCredit !== null && entry.credits > 0) {
      add('控除前負担', entry.preCredit, 0, entry.preCredit, [{value:entry.preCredit, color:color.total}], {short:'控除前'});
      add('税額控除', entry.credits, entry.preCredit, entry.burden, [{value:entry.credits, color:color.back}], {sign:'−'});
    }
    add(entry.status === 'partial' ? 'わかる負担' : entry.status === 'provisional' ? '負担（暫定）' : '確定負担', entry.burden, 0, entry.burden, [{value:tax,color:color.tax},{value:social,color:color.social}]);
    if (entry.net !== null) {
      add('給付', entry.benefits ?? 0, entry.burden, entry.net, [{value:entry.benefits ?? 0, color:color.back}], {sign:'−'});
      add('正味負担', entry.net, 0, entry.net, [{value:entry.net, color:color.net}], {strong:true, sign:entry.net < 0 ? '−' : ''});
    }
    return steps;
  }
  function cashSteps(cash) {
    const afterRefund = cash.paid - cash.refunds;
    return [
      {label:'支払', value:cash.paid, from:0, to:cash.paid, parts:[{value:part(cash.items,'tax','settlement'),color:color.tax},{value:part(cash.items,'social'),color:color.social}]},
      {label:'還付', value:cash.refunds, from:cash.paid, to:afterRefund, sign:'−', parts:[{value:cash.refunds,color:color.back}]},
      {label:'給付', value:cash.benefits, from:afterRefund, to:cash.net, sign:'−', parts:[{value:cash.benefits,color:color.back}]},
      {label:'差引', value:cash.net, from:0, to:cash.net, sign:cash.net < 0 ? '−' : '', strong:true, parts:[{value:cash.net,color:color.net}]}
    ];
  }

  function trendRows(years) {
    const cash = chosen.mode === 'cash';
    return years.map(entry => {
      const source = cash ? entry.cash : entry;
      if (!source) return {year:entry.year, parts:[], net:null, label:'', caption:'台帳なし', shortCaption:'なし', muted:true};
      const parts = [{key:'social', amount:part(source.items,'social')}, {key:'tax', amount:part(source.items,'tax','settlement')}];
      const partial = !cash && entry.status === 'partial';
      const mark = source.status === 'provisional' ? '*' : '';
      const caption = cash ? man(source.net) : partial ? '部分' : percent(entry.rate) + mark;
      return {year:entry.year, parts, muted:partial, net:source.net, label:man(sum(parts)) + (cash ? mark : ''), strong:!partial, caption, shortCaption:caption};
    });
  }

  const legendDot = (name, text) => h('span',{}, h('i',{style:`display:inline-block;width:.8em;height:.8em;margin:0 .3em 0 .9em;outline:1px solid #fff;background:${color[name]}`}), text);

  function itemPanel(entry, source, layout) {
    const incomplete = chosen.mode === 'annual' && entry.status === 'partial';
    const base = chosen.mode === 'cash' ? source.paid : entry.burden;
    const groups = layout.map(([key, label, fill]) => ({key, label, fill, items:source.items.filter(item => item.section === key)})).filter(group => group.items.length);
    const all = groups.flatMap(group => group.items);
    const active = all.find(item => item.section + '-' + item.id === chosen.item);
    const body = h('div',{class:'pb-items'}, groups.map(group => {
      const known = group.items.filter(item => item.amount !== null);
      return h('div',{class:'pb-section',style:`--rows:${group.items.length}`},
        h('div',{class:'pb-section-head'}, group.label, group.items.length > 1 && known.length ? h('small',{}, man(sum(known)) + '万円') : null),
        h('div',{class:'pb-rows'}, group.items.map(item => {
          const key = item.section + '-' + item.id;
          const share = !incomplete && item.amount !== null && base > 0 ? item.amount / base : null;
          const row = h('div',{class:'pb-row',role:'button',tabindex:0,'data-key':key,'aria-pressed':String(chosen.item === key)},
            h('span',{class:'pb-name'}, item.label, ['provisional','estimated'].includes(item.status) ? h('span',{class:'pb-mark'},markLabel[item.status]) : null),
            h('span',{class:'pb-money' + (item.amount === null ? ' missing' : '')}, item.amount === null ? markLabel.missing : yen(item.amount)),
            share === null ? h('span',{}) : h('span',{class:'pb-share',style:`--color:${group.fill}`},
              h('i',{},h('b',{style:`width:${Math.min(100, share * 100).toFixed(1)}%`})), h('span',{},(share * 100).toFixed(share < .1 ? 1 : 0) + '%')));
          const press = () => change({item:chosen.item === key ? null : key});
          row.addEventListener('click',press);
          row.addEventListener('keydown',event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); press(); } });
          return row;
        })));
    }));
    const detail = active ? [active.label, active.target, active.evidence && '根拠 ' + active.evidence, active.note].filter(Boolean).join('／') :
      incomplete ? '割合は、すべての項目がそろう年だけ出します。' :
        `割合は${chosen.mode === 'cash' ? '支払' : '税と社会保険の負担'}を100%とした比。項目を押すと根拠を表示します。`;
    return [body, h('p',{class:'pb-detail','aria-live':'polite'},detail)];
  }

  function residentPanel(rows) {
    if (!rows.length) return [h('p',{class:'pb-empty'},'住民税の資料がありません')];
    return [h('div',{class:'pb-items'}, h('table',{class:'pb-resident'},
      h('thead',{},h('tr',{},['年度','もとの所得','年税額','うち寄附控除'].map(label => h('th',{scope:'col'},label)))),
      h('tbody',{},rows.slice().reverse().slice(0,11).map(row => h('tr',{}, h('td',{},row.fiscalYear + '年度'), h('td',{},row.incomeYear + '年'),
        h('td',{},row.total === null ? row.evidence || '資料なし' : yen(row.total)), h('td',{},row.donationCredit === null ? '—' : yen(row.donationCredit))))))),
    h('p',{class:'pb-detail'},'住民税は前年の所得をもとに、6月から翌年5月に納めます。寄附控除は年税額に反映済み。—は資料に記載なし。直近11年度まで表示。')];
  }

  function draw() {
    const {data, meta} = shown, {years} = data;
    const entry = years.find(item => item.year === chosen.year) || years.filter(item => item.status === 'complete').at(-1) || years.at(-1);
    chosen.year = entry.year;
    const cash = chosen.mode === 'cash', source = cash ? entry.cash : entry;
    plots = [];
    const tab = (value, label) => button(label,() => change({tab:value, item:null}),{'aria-pressed':String(chosen.tab === value), 'data-key':'tab-' + value});
    const updated = Date.parse(data.updatedAt), stale = meta.now.getTime() - updated > staleAfterMs;
    const imported = Date.parse(data.sourceGeneratedAt), importStopped = meta.now.getTime() - imported > sourceStaleAfterMs;
    const main = h('div',{class:'pb-main'},
      h('div',{class:'pb-left'},
        panel(`${entry.year}年 ${cash ? 'お金の出入り' : '負担から正味まで'}`, h('span',{},legendDot('tax','税'),legendDot('social','社会保険'),legendDot('back',cash ? '還付・給付' : '控除・給付')),
          !source ? h('p',{class:'pb-empty'},'この年の台帳がないため、現金の出入りは出せません') :
            waterfall(cash ? '支払から差引まで' : '負担から正味負担まで', cash ? cashSteps(source) : annualSteps(entry))),
        panel('年ごとの推移（万円）', h('span',{}, legendDot('net',cash ? '差引（下の数字）' : '正味負担　下の%は実質負担率'), '　*暫定'),
          trend('年ごとの推移', trendRows(years), entry.year, year => change({year, item:null})))),
      panel(chosen.tab === 'items' ? `${entry.year}年の内訳` : '住民税の年度別', '',
        h('div',{class:'pb-tabs'}, tab('items','内訳'), tab('resident','住民税の年度')),
        chosen.tab === 'resident' ? residentPanel(data.residentFiscal) : source ? itemPanel(entry, source, cash ? cashSections : annualSections) :
          h('p',{class:'pb-empty'},'この年の台帳がありません')));
    const through = /^\d{4}-(\d{2})-(\d{2})/.exec(data.ledgerThrough);
    content.replaceChildren(...[
      stale ? h('p',{class:'pb-banner'},`未更新：集計は${tokyoDay.format(updated)}のままです`) :
        importStopped ? h('p',{class:'pb-banner'},`未更新：給与明細・申告書の取込は${tokyoDay.format(imported)}で止まっています`) : null,
      controls(entry, years), source ? (cash ? cashKpis(source) : annualKpis(entry)) : null, main,
      h('p',{class:'pb-foot'}, `対象：${data.scope}。収入：${data.definitions.income}。集計 ${tokyoDay.format(updated)}` +
        (through ? `・台帳は${Number(through[1])}/${Number(through[2])}まで` : '') + '。割合は家計独自の計算で、税務申告には使えません。')
    ].filter(Boolean));
    plots.forEach(run => run());
  }

  board = document.querySelector('[data-finance-view="finance_public_burden"]');
  if (board) {
    const status = board.querySelector('.sv-status');
    content = board.querySelector('.sv-content');
    let snapshot;
    window.addEventListener('resize',() => plots.forEach(run => run()));
    SignageView.load({view:'finance_public_burden', maxCacheAgeMs, validate:(data, {now}) => validate(data, now),
      render(data, meta) {
        status.textContent = (meta.source === 'fixture' ? 'サンプル · ' : '') + meta.statusText;
        status.classList.toggle('sv-warning',meta.warning);
        const now = meta.now || new Date();
        const next = JSON.stringify([data, now.toDateString()]);
        if (next === snapshot) return;
        snapshot = next;
        shown = {data, meta:{now}};
        draw();
      }});
  }
  window.SignagePublicBurden = {validate};
})(window);
