
(function (window) {
  'use strict';

  const VIEW = 'home_board';
  const MAX_CACHE_AGE_MS = 24 * 60 * 60 * 1000;
  const LEGACY = 'https://datastudio.google.com/embed/reporting/c3341ade-526b-4ef1-8f77-e04e885ccf81/page/p_7ie80j9qzd';
  const tokyoDay = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit'
  });
  const places = [
    ['weather_miyamae', '宮前'], ['weather_hibiya', '日比谷'],
    ['weather_machida', '町田'], ['weather_tachikawa', '立川']
  ];
  const focusSlots = [['now', 'いま'], ['next', 'つぎ'], ['later', 'そのあと']];
  // Today_Board (signage-hub/calendar.js) writes these slots even when empty.
  const requiredSlots = ['date', ...focusSlots.map(([key]) => key), 'trash',
    'school_1', 'school_2', 'school_3', 'school_tomorrow_1', 'school_tomorrow_2', 'school_tomorrow_3'];
  const boardText = ['key', 'icon', 'title', 'value', 'sub', 'person', 'start', 'end'];
  const hubText = [...places.map(([key]) => key),
    'garbage_short', 'lunch_short', 'school_short', 'wallet_short', 'shimai_message'];
  const signals = {
    '🔴': ['sv-negative', '赤'], '🟡': ['sv-caution', '黄'], '🟢': ['sv-positive', '緑']
  };
  const hasValue = row => row && !['', '-', '—'].includes(row.value.trim());

  function dateKey(date) {
    const parts = Object.fromEntries(tokyoDay.formatToParts(date).map(part => [part.type, part.value]));
    return [parts.year, parts.month, parts.day].join('-');
  }

  function validate(data, {now}) {
    if (!data || data.date !== dateKey(now) || !Array.isArray(data.board) ||
        !data.board.length || data.board.length > 20 || !data.hub) return false;
    const {board, hub} = data;
    if (!board.every(row => row && row.key && boardText.every(key => typeof row[key] === 'string') &&
        [row.start, row.end].every(time => /^(?:(?:[01]\d|2[0-3]):[0-5]\d)?$/.test(time)) &&
        [false, true, 0, 1].includes(row.allDay))) return false;
    const keys = new Set(board.map(row => row.key));
    if (keys.size !== board.length || !requiredSlots.every(key => keys.has(key))) return false;
    if (!hubText.every(key => typeof hub[key] === 'string' || hub[key] === null) ||
        ![null, false, true, '', 0, 1].includes(hub.is_school_day) ||
        typeof hub.updated_at !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}T.+(?:Z|[+-]\d{2}:\d{2})$/.test(hub.updated_at)) return false;
    const stamp = new Date(hub.updated_at);
    return Number.isFinite(stamp.getTime()) && stamp <= now && dateKey(stamp) === data.date;
  }

  function remainingRows(board) {
    return board.filter(row => /^rest_\d+$/.test(row.key) && hasValue(row))
      .sort((a, b) => (a.start || '24:00').localeCompare(b.start || '24:00'));
  }

  function walletParts(value) {
    // The short morning format stores the amount as “1,234/日”.
    return value.replace(/([\d,]+)\/日/g, '$1円/日').split(/(🔴|🟡|🟢)/u)
      .map(text => Object.hasOwn(signals, text) ? {signal: signals[text]} : {text});
  }

  function render(data, meta) {
    const {h} = window.SignageView;
    const el = id => window.document.getElementById(id);
    const {date, board, hub} = data;
    const slots = new Map(board.map(row => [row.key, row]));
    const displayDate = slots.get('date');
    const weekday = new Date(date + 'T00:00:00Z').getUTCDay();
    const dateClass = weekday === 0 || hasValue(slots.get('holiday')) ? 'sv-holiday'
      : weekday === 6 ? 'sv-saturday' : '';
    const empty = () => h('span', {class: 'sv-missing'}, '予定なし');
    const short = value => value?.trim() ? value : h('span', {class: 'sv-missing'}, '—');

    const tag = (key, className) => {
      const row = slots.get(key);
      return hasValue(row) ? h('span', {class: 'date-tag ' + className}, row.title, ' ', row.value) : null;
    };
    el('date-line').replaceChildren(
      h('h2', {class: 'date ' + dateClass},
        h('time', {datetime: date}, hasValue(displayDate) ? displayDate.value : empty(),
          h('small', {}, displayDate.sub))),
      h('div', {class: 'date-tags'}, tag('holiday', 'sv-holiday'), tag('allday', ''))
    );

    function timeRange(row) {
      return row.sub || [row.start, row.end].filter(Boolean).join('〜');
    }

    el('focus').replaceChildren(...focusSlots.map(([key, label]) => {
      const row = slots.get(key);
      return h('div', {class: 'focus-row'},
        h('h3', {}, row && row.title || label),
        hasValue(row) ? h('div', {class: 'focus-event'},
          h('span', {class: 'focus-value'}, row.value),
          h('span', {class: 'event-meta'}, timeRange(row), row.person && h('span', {}, row.person))
        ) : empty()
      );
    }));

    const remaining = remainingRows(board);
    el('remaining').replaceChildren(...(remaining.length ? remaining.map(row =>
      h('li', {class: 'remaining-row'}, h('span', {class: 'event-time'}, timeRange(row)),
        h('span', {class: 'event-value'}, row.value), h('span', {class: 'person'}, row.person)))
      : [h('li', {class: 'remaining-empty'}, empty())]));

    el('weather').replaceChildren(...places.map(([key, label]) =>
      h('tr', {}, h('th', {scope: 'row'}, label), h('td', {}, short(hub[key])))));

    const brief = (label, value) => h('div', {class: 'brief'}, h('dt', {}, label), h('dd', {}, value));
    const trash = slots.get('trash');
    const calendarTrash = hasValue(trash) && h('span', {class: 'brief-secondary'}, '回収 ', trash.value,
      trash.sub && ' ' + trash.sub);
    const garbage = hub.garbage_short?.trim() || calendarTrash ? [hub.garbage_short, calendarTrash] : empty();
    el('briefs').replaceChildren(
      brief('ゴミ', garbage),
      brief('給食', short(hub.lunch_short))
    );

    const schoolSummary = el('school-summary');
    schoolSummary.replaceChildren(short(hub.school_short));
    schoolSummary.classList.toggle('sv-missing', hub.is_school_day === false || hub.is_school_day === 0);
    el('school-days').replaceChildren(...[
      ['今日', /^school_\d+$/], ['明日', /^school_tomorrow_\d+$/]
    ].map(([label, pattern]) => {
      const rows = board.filter(row => pattern.test(row.key) && hasValue(row));
      return h('section', {}, h('h4', {}, label), h('ul', {}, rows.length
        ? rows.map(row => h('li', {}, row.value,
          (row.sub || row.person) && h('span', {class: 'school-detail'}, [row.sub, row.person].filter(Boolean).join('・'))))
        : h('li', {}, empty())));
    }));

    const wallet = hub.wallet_short?.trim() ? walletParts(hub.wallet_short).map(part =>
      part.signal ? h('span', {class: 'wallet-signal ' + part.signal[0], role: 'img',
        'aria-label': part.signal[1] + '信号'}, '●') : part.text) : short(hub.wallet_short);
    el('closing').replaceChildren(brief('家計', wallet), brief('ひとこと', short(hub.shimai_message)));

    el('status').textContent = meta.statusText;
    el('status').classList.toggle('sv-warning', meta.warning);
    el('content').hidden = false;
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = {validate, remainingRows, walletParts, render};
  } else {
    window.SignageView.load({view: VIEW, legacyUrl: LEGACY, maxCacheAgeMs: MAX_CACHE_AGE_MS, validate, render});
  }
})(typeof window === 'undefined' ? undefined : window);
