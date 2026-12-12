(function () {
  'use strict';

  const LEGACY_URL = 'https://datastudio.google.com/embed/reporting/4c3f690d-87ad-4ad1-b1f2-fac126a4a816/page/p_2o3y60glyd';
  const FIXTURE_NOW = '2026-12-12T08:00:00+09:00';
  const HOUR = 60 * 60 * 1000;
  const DAY = 24 * HOUR;
  const JST_OFFSET = 9 * HOUR;
  const STALE_AFTER = HOUR / 2;
  const NS = 'http://www.w3.org/2000/svg';
  const SERIES = [
    {key: 'pv', label: '発電', color: 'var(--energy-pv-bar)'},
    {key: 'consumption', label: '消費', color: 'var(--energy-use)'},
    {key: 'buy', label: '買電', color: 'var(--energy-buy)', dash: '7 4'},
    {key: 'sell', label: '売電', color: 'var(--energy-sell)', dash: ''}
  ];
  const CATEGORIES = {
    airconW: '空調', ecocuteW: '給湯', kitchenW: '台所', studyW: '書斎', roomW: '居室',
    bathW: '浴室', bedroomW: '寝室', livingW: '居間', commonW: '共用', unknownW: 'その他'
  };
  const STATUS_LABELS = {buying: '買電中', selling: '売電中', neutral: '売買なし', unknown: '—'};
  const dateTime = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  });
  const clock = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  });
  const watts = new Intl.NumberFormat('ja-JP', {maximumFractionDigits: 0});
  const finiteOrNull = value => value === null || Number.isFinite(value);
  const stamp = value => typeof value === 'string' && value.endsWith('+09:00') ? Date.parse(value) : NaN;

  function validate(data, {now}) {
    const asOf = stamp(data?.asOf);
    const current = data?.current;
    if (!(now - asOf >= -2 * 60 * 1000 && now - asOf <= DAY) || !current ||
        !Object.hasOwn(STATUS_LABELS, current.status) || !current.categoriesW || Array.isArray(current.categoriesW) ||
        typeof current.categoriesW !== 'object') return false;
    const validTime = value => value === null || stamp(value) <= asOf;
    if (!validTime(current.flowAt) || !validTime(current.circuitAt) ||
        !SERIES.every(({key}) => finiteOrNull(current[key + 'W']) &&
          (current.flowAt !== null || current[key + 'W'] === null)) ||
        !Object.entries(current.categoriesW).every(([key, value]) => Object.hasOwn(CATEGORIES, key) &&
          finiteOrNull(value) && (current.circuitAt !== null || value === null))) return false;
    const lastHour = Math.floor(asOf / HOUR) * HOUR;
    const today = Math.floor((asOf + JST_OFFSET) / DAY) * DAY - JST_OFFSET;
    const validValues = row => row && SERIES.every(({key}) => finiteOrNull(row[key + 'KWh']));
    return Array.isArray(data.hourly) && data.hourly.length === 24 &&
      data.hourly.every((row, index) => validValues(row) && stamp(row.hour) === lastHour - (23 - index) * HOUR) &&
      Array.isArray(data.daily) && data.daily.length === 7 &&
      data.daily.every((row, index) => validValues(row) &&
        row.date === new Date(today + JST_OFFSET - (6 - index) * DAY).toISOString().slice(0, 10));
  }

  function selfConsumption({pvKWh, sellKWh}) {
    if (!(Number.isFinite(pvKWh) && pvKWh > 0 && Number.isFinite(sellKWh) && sellKWh >= 0 && sellKWh <= pvKWh)) {
      return null;
    }
    return (pvKWh - sellKWh) / pvKWh * 100;
  }

  function dailyDisplay(row) {
    const date = new Date(row.date + 'T00:00:00Z');
    const weekday = date.getUTCDay();
    const rate = selfConsumption(row);
    return {
      date: `${date.getUTCMonth() + 1}/${date.getUTCDate()}（${'日月火水木金土'[weekday]}）`,
      dateClass: weekday === 0 ? 'sv-holiday' : weekday === 6 ? 'sv-saturday' : '',
      cells: [...SERIES.map(({key}) => row[key + 'KWh'] === null ? '—' : row[key + 'KWh'].toFixed(2)),
        rate === null ? '—' : rate.toFixed(0) + '%']
    };
  }

  function hourlyInput(rows) {
    return {
      labels: rows.map(row => clock.format(stamp(row.hour))),
      series: SERIES.map(({key, label}) => ({name: label, values: rows.map(row => row[key + 'KWh'])}))
    };
  }

  function circuitRows(categories) {
    const rows = Object.entries(CATEGORIES).map(([key, label]) => ({label, value: categories[key] ?? null}));
    const measured = rows.map(({value}) => value ?? 0);
    const min = Math.min(0, ...measured);
    const span = Math.max(0, ...measured) - min || 1;
    return rows.map(({label, value}) => ({
      label, value,
      reading: value === null ? '—' : watts.format(value),
      start: (Math.min(0, value ?? 0) - min) / span * 100,
      width: Math.abs(value ?? 0) / span * 100
    }));
  }

  function svgNode(tag, attributes) {
    const node = document.createElementNS(NS, tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    return node;
  }

  function drawHourly(host, input) {
    const svg = SignageChart.columns(host, {...input, title: '時間別の発電・消費と売買電（kWh）'});
    // Reuse the shared axis and its grouped-column coordinates for all four series.
    // The last two series use the column tops (or bottoms for negative values) as line points.
    const columns = [...svg.querySelectorAll(':scope > rect:not(.sv-chart-key)')];
    const grid = [...svg.querySelectorAll(':scope > line')];
    const top = Math.min(...grid.map(line => Number(line.getAttribute('y1'))));
    for (const node of svg.querySelectorAll(':scope > .sv-chart-key, :scope > text')) {
      if (node.matches('.sv-chart-key') || Number(node.getAttribute('y')) < top - 10) node.remove();
    }
    svg.setAttribute('viewBox', `0 ${top - 18} 800 ${370 - top + 18}`);
    const lines = SERIES.slice(2).map(() => []);
    let column = 0;
    for (let hour = 0; hour < input.labels.length; hour++) {
      for (let index = 0; index < SERIES.length; index++) {
        const value = input.series[index].values[hour];
        if (!Number.isFinite(value)) continue;
        const bar = columns[column++];
        const width = Number(bar.getAttribute('width'));
        const x = Number(bar.getAttribute('x')) + (2 - index) * width;
        const y = Number(bar.getAttribute('y'));
        if (index < 2) {
          bar.setAttribute('x', x + (index - 1) * width * 1.5);
          bar.setAttribute('width', width * 1.5);
          bar.setAttribute('fill', SERIES[index].color);
        } else {
          lines[index - 2][hour] = [x, y + (value < 0 ? Number(bar.getAttribute('height')) : 0)];
          bar.remove();
        }
      }
    }
    lines.forEach((points, index) => {
      const {color, dash} = SERIES[index + 2];
      const path = points.map(([x, y], i) => `${points[i - 1] ? 'L' : 'M'}${x},${y}`).join(' ');
      svg.append(svgNode('path', {d: path, fill: 'none', stroke: color, 'stroke-width': 3, 'stroke-dasharray': dash}));
      points.forEach(([cx, cy], i) => {
        if (!points[i - 1] && !points[i + 1]) svg.append(svgNode('circle', {cx, cy, r: 4, fill: color}));
      });
    });
  }

  function measurement(value, now) {
    if (value === null) return {label: '計測時刻 —', stale: true};
    const at = stamp(value);
    const stale = now - at >= STALE_AFTER;
    return {label: `計測 ${dateTime.format(at)}${stale ? '・更新待ち' : ''}`, stale};
  }

  function start() {
    const {h, load} = SignageView;
    const id = name => document.getElementById(name);
    const params = new URLSearchParams(location.search);
    const version = params.get('v');
    const build = /^[a-z0-9._-]{1,32}$/i.test(version || '') ? ` ／ Build ${version}` : '';
    const fixtureClock = params.get('fixture') === '1' && !params.has('now') ? new Date(FIXTURE_NOW) : null;
    load({
      view: 'energy_board', legacyUrl: LEGACY_URL, maxCacheAgeMs: DAY,
      validate: (data, meta) => validate(data, fixtureClock ? {now: fixtureClock} : meta),
      render(data, meta) {
        const now = fixtureClock || meta.now;
        const {current, hourly, daily} = data;
        for (const {key} of SERIES) {
          const value = current[key + 'W'];
          id(key).replaceChildren(h('strong', {}, value === null ? '—' : watts.format(value)),
            value === null ? '' : h('small', {}, ' W'));
        }
        const flow = measurement(current.flowAt, now);
        const circuits = measurement(current.circuitAt, now);
        for (const [node, item] of [[id('flow-at'), flow], [id('circuit-at'), circuits]]) {
          node.textContent = item.label;
          node.classList.toggle('sv-warning', item.stale);
        }
        id('flow-status').textContent = `状態 ${STATUS_LABELS[current.status]}`;
        id('circuits').replaceChildren(...circuitRows(current.categoriesW).map(row =>
          h('li', {}, h('span', {}, row.label),
            h('span', {class: 'energy-circuit-track', 'aria-hidden': 'true'},
              row.width > 0 ? h('span', {style: `inset-inline-start:${row.start}%;width:${row.width}%`}) : ''),
            h('span', {class: row.value === null ? 'sv-missing' : ''}, row.reading))));
        id('hourly-period').textContent = `${dateTime.format(stamp(hourly[0].hour))} 〜 ${dateTime.format(stamp(hourly.at(-1).hour))} JST`;
        drawHourly(id('hourly'), hourlyInput(hourly));
        id('daily').replaceChildren(...daily.map(row => {
          const display = dailyDisplay(row);
          return h('tr', {}, h('td', {class: display.dateClass}, display.date),
            display.cells.map(value => h('td', {class: value === '—' ? 'is-missing' : ''}, value)));
        }));
        const stale = flow.stale || circuits.stale;
        const status = meta.warning ? meta.statusText : stale
          ? `${dateTime.format(stamp(data.asOf))} 時点 / 計測更新待ち`
          : fixtureClock ? `更新 ${clock.format(fixtureClock)}` : meta.statusText;
        id('status').textContent = status + build;
        id('status').classList.toggle('sv-warning', meta.warning || stale);
      }
    });
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = {validate, selfConsumption, dailyDisplay, hourlyInput, circuitRows, measurement};
  }
  else start();
})();
