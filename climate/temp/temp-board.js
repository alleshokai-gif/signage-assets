(function () {
  'use strict';

  const HOUR = 60 * 60 * 1000;
  const HALF_HOUR = HOUR / 2;
  const POINTS = 48;
  const STALE_AFTER = 2 * HOUR;
  const MAX_SNAPSHOT_AGE = 24 * HOUR;
  const FIXTURE_NOW = '2026-12-12T08:00:00+09:00';
  const AIRCON_ROOMS = ['リビング', '寝室', '子供部屋'];
  const AIRCON_MODES = {heat: '暖房', cool: '冷房', dry: '除湿', fan: '送風', auto: '自動'};
  const AIRCON_FANS = {auto: '自動', low: '弱', medium: '中', high: '強'};
  const WEATHER = {
    weather_miyamae: '宮前', weather_hibiya: '日比谷', weather_machida: '町田', weather_tachikawa: '立川'
  };
  const CONTEXT_FIELDS = ['date_str', 'weekday', 'time_str', ...Object.keys(WEATHER), 'garbage_today', 'garbage_next'];
  const clock = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  });
  const dateTime = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  });
  const calendarDay = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo', year: 'numeric', month: 'numeric', day: 'numeric'
  });
  const stamp = value => typeof value === 'string' && value.endsWith('+09:00') ? Date.parse(value) : NaN;
  const between = (value, min, max) => value === null || (Number.isFinite(value) && value >= min && value <= max);
  const reading = (value, digits = 1) => value === null ? '—' : value.toFixed(digits);
  const enumOrNull = (choices, value) => value === null || Object.prototype.hasOwnProperty.call(choices, value);

  function validate(data, {now}) {
    const asOf = stamp(data?.asOf);
    if (!(now - asOf >= -2 * 60 * 1000 && now - asOf <= MAX_SNAPSHOT_AGE) ||
        !Array.isArray(data.rooms) || data.rooms.length < 1 || data.rooms.length > 8 ||
        !Array.isArray(data.history) || data.history.length !== data.rooms.length ||
        !Array.isArray(data.range) || data.range.length !== data.rooms.length) return false;
    if (new Set(data.rooms.map(item => item?.room)).size !== data.rooms.length) return false;
    if (data.aircon !== undefined && (!Array.isArray(data.aircon) ||
        new Set(data.aircon.map(item => item?.room)).size !== data.aircon.length ||
        !data.aircon.every(item => AIRCON_ROOMS.includes(item?.room) && stamp(item.at) <= asOf &&
          ['on', 'off'].includes(item.power) && enumOrNull(AIRCON_MODES, item.mode) &&
          enumOrNull(AIRCON_FANS, item.fan) && between(item.setTemp, 10, 40)))) return false;
    if (data.context != null && (!(stamp(data.context.at) <= asOf) ||
        !CONTEXT_FIELDS.every(key => data.context[key] === null ||
          (typeof data.context[key] === 'string' && data.context[key].length <= 100)))) return false;
    const firstEnd = asOf - (POINTS - 1) * HALF_HOUR;
    return data.rooms.every((item, index) => {
      const history = data.history[index];
      const range = data.range[index];
      const at = stamp(item?.at);
      return typeof item?.room === 'string' && item.room.length > 0 && item.room.length <= 20 &&
        Number.isFinite(at) && at <= asOf && item.stale === (asOf - at >= STALE_AFTER) &&
        between(item.tempC, -100, 100) && between(item.humidityPct, 0, 100) && between(item.absHumidity, 0, 100) &&
        history?.room === item.room && Array.isArray(history.points) && history.points.length === POINTS &&
        history.points.every((point, i) => stamp(point?.t) === firstEnd + i * HALF_HOUR &&
          between(point.tempC, -100, 100) && between(point.humidityPct, 0, 100)) &&
        range?.room === item.room && between(range.minC, -100, 100) && between(range.maxC, -100, 100) &&
        (range.minC === null ? range.maxC === null : range.maxC !== null && range.minC <= range.maxC);
    });
  }

  function roomDisplay(item, range, now) {
    const at = stamp(item.at);
    const age = now - at;
    const stale = item.stale || age >= STALE_AFTER;
    const tone = Number.isFinite(item.tempC) && (item.tempC >= 28 ? 'temp-hot' : item.tempC < 18 ? 'temp-cold' : '');
    return {
      stale,
      tone: tone || '',
      temperature: item.tempC === null ? '—' : reading(item.tempC),
      humidity: item.humidityPct === null ? '—' : reading(item.humidityPct, 0) + '%',
      absolute: item.absHumidity === null ? '—' : reading(item.absHumidity) + ' g/m³',
      time: (calendarDay.format(now) === calendarDay.format(at) ? clock : dateTime).format(at),
      age: stale ? Math.floor(age / HOUR) + '時間前' : '',
      range: range.minC === null ? '—' : reading(range.minC) + '〜' + reading(range.maxC) + '℃'
    };
  }

  function chartInput(data, field) {
    return {
      labels: data.history[0].points.map(point => clock.format(stamp(point.t))),
      series: data.history.map(item => ({name: item.room, values: item.points.map(point => point[field])}))
    };
  }

  function renderSupplement(id, h, {aircon = [], context}) {
    id('aircon').replaceChildren(...AIRCON_ROOMS.map(room => {
      const state = aircon.find(item => item.room === room);
      const detail = !state ? '—' : state.power === 'off' ? '停止' : [
        AIRCON_MODES[state.mode] || '運転',
        state.setTemp === null ? '設定 —' : `${state.setTemp}℃`,
        state.fan === null ? '風量 —' : `風量 ${AIRCON_FANS[state.fan]}`
      ].join(' ');
      return h('li', {}, h('strong', {}, room), ' ', detail,
        state ? h('small', {}, dateTime.format(stamp(state.at))) : '');
    }));
    const cells = (fields, values) => Object.entries(fields).map(([key, label]) =>
      h('div', {}, h('dt', {}, label), h('dd', {}, values?.[key] || '—')));
    id('context').replaceChildren(
      h('div', {class: 'temp-context-heading'}, h('h2', {}, '天気・ごみ'),
        h('p', {}, context ? [context.date_str || '—', context.weekday || '—', context.time_str || '—'].join(' ') : '—'),
        h('small', {}, context ? `表更新 ${dateTime.format(stamp(context.at))}` : '表更新 —')),
      h('dl', {class: 'temp-weather'}, cells(WEATHER, context)),
      h('dl', {class: 'temp-garbage'}, cells({garbage_today: '今日のごみ', garbage_next: '次の収集'}, context)));
  }

  function fitChart(host) {
    const svg = host.firstElementChild;
    if (!svg || !host.clientWidth || !host.clientHeight) return;
    const {width, height} = svg.viewBox.baseVal;
    const xScale = host.clientWidth / width;
    const yScale = host.clientHeight / height;
    const fontSize = parseFloat(getComputedStyle(host).fontSize);
    // The axes stretch with the panel. Compensate so the text keeps its proportions.
    svg.style.fontSize = `${fontSize / xScale}px`;
    svg.style.setProperty('--temp-text-scale', xScale / yScale);

    // Use the series endpoints, not the label positions in the chart's original aspect ratio.
    const leaders = [...svg.querySelectorAll('line[stroke-dasharray="2 2"]')]
      .sort((a, b) => Number(a.getAttribute('y1')) - Number(b.getAttribute('y1')));
    if (!leaders.length) return;
    const labelHeight = Math.max(...leaders.map(leader => {
      const label = leader.nextElementSibling;
      label.setAttribute('dominant-baseline', 'central');
      return label.getBoundingClientRect().height;
    }));
    const top = svg.viewBox.baseVal.y + (labelHeight / 2 + 3) / yScale;
    const bottom = svg.viewBox.baseVal.y + height - (labelHeight / 2 + fontSize) / yScale;
    const gap = Math.max(0, Math.min((labelHeight + 4) / yScale, (bottom - top) / Math.max(1, leaders.length - 1)));
    let previous = top - gap;
    leaders.forEach((leader, index) => {
      const label = leader.nextElementSibling;
      const y = Number(leader.getAttribute('y1'));
      const labelY = Math.min(Math.max(y, previous + gap), bottom - (leaders.length - 1 - index) * gap);
      leader.setAttribute('y2', labelY);
      label.setAttribute('y', labelY);
      previous = labelY;
    });
  }

  function lineChart(host, input, isTemperature) {
    const svg = SignageChart.line(host, {
      ...input, endLabels: true, title: isTemperature ? '部屋別の温度推移（℃）' : '部屋別の湿度推移（%）'
    });
    const ticks = [...svg.querySelectorAll('text[text-anchor="middle"]')];
    ticks.forEach((tick, index) => {
      if (!isTemperature && index % 2 && index !== ticks.length - 1) tick.remove();
      else {
        tick.classList.add('temp-time-tick');
        tick.setAttribute('y', Number(tick.getAttribute('y')) + 16);
      }
    });
    // Right-align the last times to leave room for the endpoint names.
    [...svg.querySelectorAll('.temp-time-tick')].slice(isTemperature ? -1 : -2)
      .forEach(tick => tick.setAttribute('text-anchor', 'end'));
    // The narrower humidity panel uses extra horizontal room for the same endpoint names.
    svg.setAttribute('viewBox', isTemperature ? '-12 10 880 367' : '-26 10 1000 367');
    svg.setAttribute('preserveAspectRatio', 'none');
    fitChart(host);
    return [...svg.querySelectorAll(':scope > g[stroke]')].map(group => group.getAttribute('stroke'));
  }

  function start() {
    const {h, load} = SignageView;
    const id = name => document.getElementById(name);
    const temperature = id('temperature');
    const humidity = id('humidity');
    const resize = new ResizeObserver(entries => entries.forEach(({target}) => fitChart(target)));
    resize.observe(temperature);
    resize.observe(humidity);
    const params = new URLSearchParams(location.search);
    const version = params.get('v');
    const build = /^[a-z0-9._-]{1,32}$/i.test(version || '') ? ` ／ Build ${version}` : '';
    const fixtureClock = params.get('fixture') === '1' && !params.has('now') ? new Date(FIXTURE_NOW) : null;
    load({
      view: 'climate_board', maxCacheAgeMs: MAX_SNAPSHOT_AGE,
      validate: (data, meta) => validate(data, fixtureClock ? {now: fixtureClock} : meta),
      render(data, meta) {
        const now = fixtureClock || meta.now;
        renderSupplement(id, h, data);
        const colors = lineChart(temperature, chartInput(data, 'tempC'), true);
        lineChart(humidity, chartInput(data, 'humidityPct'), false);
        const first = stamp(data.history[0].points[0].t) - HALF_HOUR;
        id('period').textContent = `${dateTime.format(first)} 〜 ${dateTime.format(stamp(data.asOf))} JST`;
        id('rooms').style.setProperty('--sv-kpi-count', data.rooms.length);
        const displays = data.rooms.map((item, index) => roomDisplay(item, data.range[index], now));
        id('rooms').replaceChildren(...data.rooms.map((item, index) => {
          const display = displays[index];
          return h('li', {class: `temp-room ${display.stale ? 'temp-stale' : ''}`},
            h('h2', {}, h('span', {class: 'temp-swatch', style: `background:${colors[index]}`}), item.room),
            h('p', {class: 'temp-value'}, h('span', {class: display.tone ? `temp-badge ${display.tone}` : ''},
              h('strong', {}, display.temperature), item.tempC === null ? '' : h('small', {}, '℃'))),
            h('p', {class: 'temp-stats'}, display.humidity, ' · ', display.absolute),
            h('p', {class: 'temp-meta'}, display.time, display.age ? ` · ${display.age}` : ''),
            h('p', {class: 'temp-meta temp-range'}, h('span', {}, '24h 最低〜最高'), display.range));
        }));
        const allStale = displays.every(display => display.stale);
        const status = meta.warning ? meta.statusText : allStale
          ? `${dateTime.format(Math.max(...data.rooms.map(item => stamp(item.at))))} 時点の測定 / 全室更新待ち`
          : fixtureClock ? `更新 ${clock.format(fixtureClock)}` : meta.statusText;
        id('status').textContent = status + build;
        id('status').classList.toggle('sv-warning', meta.warning || allStale);
      }
    });
  }

  if (typeof module === 'object' && module.exports) module.exports = {validate, roomDisplay, chartInput};
  else start();
})();
