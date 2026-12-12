(function () {
  'use strict';

  const HOUR = 60 * 60 * 1000;
  const HALF_HOUR = HOUR / 2;
  const POINTS = 48;
  const STALE_AFTER = 2 * HOUR;
  const MAX_SNAPSHOT_AGE = 24 * HOUR;
  const FIXTURE_NOW = '2026-12-12T08:00:00+09:00';
  const COMPARISON_ROOMS = ['リビング', '外気'];
  const AIRCON_ROOMS = ['リビング', '寝室', '子供部屋'];
  const AIRCON_MODES = {heat: '暖房', cool: '冷房', dry: '除湿', fan: '送風', auto: '自動'};
  const AIRCON_FANS = {auto: '自動', low: '弱', medium: '中', high: '強'};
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
    const labels = data.history[0].points.map(point => clock.format(stamp(point.t)));
    const series = COMPARISON_ROOMS.map(name => {
      const history = data.history.find(item => item.room === name);
      return {name, values: history ? history.points.map(point => point[field]) : labels.map(() => null)};
    });
    return {labels, series};
  }

  function missingText(series) {
    const empty = series.filter(({values}) => values.every(value => value === null));
    const partial = series.some(({values}) => values.includes(null) && values.some(Number.isFinite));
    return [
      empty.length ? `${empty.map(({name}) => name).join('・')} —（欠測）` : '',
      partial ? '線の途切れは欠測' : ''
    ].filter(Boolean).join(' ／ ');
  }

  function renderAircon(host, h, aircon = []) {
    host.replaceChildren(...AIRCON_ROOMS.map(room => {
      const state = aircon.find(item => item.room === room);
      const detail = !state ? '—' : state.power === 'off' ? '停止' : [
        AIRCON_MODES[state.mode] || '運転',
        state.setTemp === null ? '設定 —' : `${state.setTemp}℃`,
        state.fan === null ? '風量 —' : `風量 ${AIRCON_FANS[state.fan]}`
      ].join(' ');
      return h('li', {}, h('strong', {}, room), ' ', detail,
        state ? h('small', {}, dateTime.format(stamp(state.at))) : '');
    }));
  }

  function fitChart(host) {
    const svg = host.firstElementChild;
    if (!svg || !host.clientWidth || !host.clientHeight) return;
    const valueTicks = [...svg.querySelectorAll('.temp-value-tick')];
    const bottom = Number(valueTicks[0].getAttribute('y'));
    const top = Number(valueTicks[valueTicks.length - 1].getAttribute('y'));
    const fontSize = parseFloat(getComputedStyle(host).fontSize);
    const topInset = fontSize;
    const bottomInset = 2 * fontSize;
    const plotHeight = host.clientHeight - topInset - bottomInset;
    if (plotHeight <= 0) return;
    const visibleWidth = 786;
    const xScale = host.clientWidth / visibleWidth;
    const yScale = plotHeight / (bottom - top);
    svg.setAttribute('viewBox', `12 ${top - topInset / yScale} ${visibleWidth} ${host.clientHeight / yScale}`);
    svg.style.fontSize = `${fontSize / xScale}px`;
    svg.style.setProperty('--temp-text-scale', xScale / yScale);
    const timeY = bottom + 1.25 * fontSize / yScale;
    svg.querySelectorAll('.temp-time-tick').forEach(tick => tick.setAttribute('y', timeY));

    // Keep the grid and thin its labels when the shorter plot cannot fit every label.
    const lastTick = valueTicks.length - 1;
    const stride = Math.ceil(1.4 * fontSize / (plotHeight / lastTick));
    valueTicks.forEach((tick, index) => {
      tick.style.display = index === lastTick || (index % stride === 0 && lastTick - index >= stride) ? '' : 'none';
    });
  }

  function lineChart(host, note, input, title) {
    const svg = SignageChart.line(host, {...input, title});
    const children = [...svg.children];
    // Both plots use the same HTML legend above the chart panels.
    children.filter(node => node.matches('text[text-anchor="start"], line[stroke-dasharray]'))
      .forEach(node => node.classList.add('temp-native-legend'));
    children.filter(node => node.matches('text[text-anchor="end"], text[text-anchor="middle"]')).forEach(tick => {
      const valueTick = tick.getAttribute('text-anchor') === 'end';
      tick.classList.add(valueTick ? 'temp-value-tick' : 'temp-time-tick');
      tick.setAttribute('dominant-baseline', 'central');
      if (valueTick) tick.setAttribute('y', Number(tick.getAttribute('y')) - 5);
    });
    svg.setAttribute('preserveAspectRatio', 'none');
    fitChart(host);
    note.textContent = missingText(input.series);
    note.hidden = !note.textContent;
    if (!note.hidden) svg.setAttribute('aria-describedby', note.id);
    return children.filter(node => node.matches('g[stroke]')).map(group => group.getAttribute('stroke'));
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
        renderAircon(id('aircon'), h, data.aircon);
        const colors = lineChart(temperature, id('temperature-missing'), chartInput(data, 'tempC'),
          'リビングと外気の温度推移（℃）');
        lineChart(humidity, id('humidity-missing'), chartInput(data, 'humidityPct'),
          'リビングと外気の湿度推移（%）');
        id('legend').replaceChildren(...COMPARISON_ROOMS.map((room, index) =>
          h('li', {style: `--temp-series-color:${colors[index]}`}, h('span', {class: 'temp-swatch'}), room)));
        const first = stamp(data.history[0].points[0].t) - HALF_HOUR;
        id('period').textContent = `${dateTime.format(first)} 〜 ${dateTime.format(stamp(data.asOf))} JST`;
        id('rooms').style.setProperty('--sv-kpi-count', data.rooms.length);
        const displays = data.rooms.map((item, index) => roomDisplay(item, data.range[index], now));
        id('rooms').replaceChildren(...data.rooms.map((item, index) => {
          const display = displays[index];
          const color = colors[COMPARISON_ROOMS.indexOf(item.room)];
          const classes = ['temp-room', color && 'temp-room-focus', display.stale && 'temp-stale'];
          return h('li', {class: classes.filter(Boolean).join(' '), style: color ? `--temp-series-color:${color}` : ''},
            h('h2', {}, item.room),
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

  if (typeof module === 'object' && module.exports) module.exports = {validate, roomDisplay, chartInput, missingText};
  else start();
})();
