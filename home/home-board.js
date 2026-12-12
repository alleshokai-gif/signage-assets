
(function (window) {
  'use strict';

  const VIEW = 'home_board';
  const MAX_CACHE_AGE_MS = 24 * 60 * 60 * 1000;
  const BOARD_SOURCE_LIMIT = 100;
  const PAGE_INTERVAL_MS = 20_000;
  const TOUCH_PAUSE_MS = 60_000;
  const tokyoDay = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit'
  });
  const tokyoUpdate = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
    second: '2-digit', hourCycle: 'h23'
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
  const hasText = value => typeof value === 'string' && !['', '-', '—'].includes(value.trim());
  const hasValue = row => Boolean(row && hasText(row.value));
  let remainingPager;

  function dateKey(date) {
    const parts = Object.fromEntries(tokyoDay.formatToParts(date).map(part => [part.type, part.value]));
    return [parts.year, parts.month, parts.day].join('-');
  }

  function validate(data, {now}) {
    if (!data || data.date !== dateKey(now) || !Array.isArray(data.board) ||
        !data.board.length || data.board.length > BOARD_SOURCE_LIMIT || !data.hub) return false;
    const {board, hub} = data;
    if (!board.every(row => row && row.key && boardText.every(key => typeof row[key] === 'string') &&
        [row.start, row.end].every(time => /^(?:(?:[01]\d|2[0-3]):[0-5]\d)?$/.test(time)) &&
        [false, true, 0, 1].includes(row.allDay))) return false;
    const keys = new Set(board.map(row => row.key));
    if (keys.size !== board.length || !requiredSlots.every(key => keys.has(key))) return false;
    if (!hubText.every(key => typeof hub[key] === 'string' || hub[key] === null) ||
        !(typeof hub.mode === 'string' || hub.mode === null) ||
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
      .map(text => Object.prototype.hasOwnProperty.call(signals, text) ? {signal: signals[text]} : {text});
  }

  function createRemainingPager(board, list, indicator, section, focus) {
    let rows = [];
    let pages = [];
    let page = 0;
    let timer;
    let hasFocus = false;
    let separateFocus = false;

    function showPage() {
      const visibleRows = pages[page] || [];
      list.replaceChildren(...visibleRows);
      section.hidden = visibleRows.length === 0;
      focus.hidden = !hasFocus || (separateFocus && page !== 0);
      indicator.hidden = pages.length < 2;
      indicator.textContent = indicator.hidden ? '' : `${page + 1} / ${pages.length}`;
    }

    function advance() {
      if (!board.hidden) {
        page = (page + 1) % pages.length;
        showPage();
      }
      timer = window.setTimeout(advance, PAGE_INTERVAL_MS);
    }

    function fitPages() {
      if (board.hidden) return;
      focus.hidden = !hasFocus;
      section.hidden = rows.length === 0;
      list.replaceChildren(...rows);
      let available = list.getBoundingClientRect().height;
      const heights = rows.map(row => row.getBoundingClientRect().height);
      // Let a long remaining event use the focus area on a later page when needed.
      separateFocus = hasFocus && heights.some(height => height > available);
      if (separateFocus) {
        focus.hidden = true;
        available = list.getBoundingClientRect().height;
      }
      pages = separateFocus ? [[]] : [];
      let current = [];
      let used = 0;
      // Use the rendered row height so wrapped titles and details stay together.
      for (const [index, row] of rows.entries()) {
        const height = heights[index];
        if (current.length && used + height > available) {
          pages.push(current);
          current = [];
          used = 0;
        }
        current.push(row);
        used += height;
      }
      if (current.length) pages.push(current);
      page = Math.max(0, Math.min(page, pages.length - 1));
      showPage();
      if (pages.length < 2) {
        window.clearTimeout(timer);
        timer = undefined;
      } else if (timer === undefined) {
        timer = window.setTimeout(advance, PAGE_INTERVAL_MS);
      }
    }

    window.addEventListener('resize', fitPages);
    window.document.addEventListener('touchstart', () => {
      if (board.hidden || pages.length < 2) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(advance, TOUCH_PAUSE_MS);
    }, {passive: true});

    return (nextRows, showFocus) => {
      rows = nextRows;
      hasFocus = showFocus;
      fitPages();
    };
  }

  function render(data, meta) {
    const {h} = window.SignageView;
    const el = id => window.document.getElementById(id);
    const {board, hub} = data;
    const slots = new Map(board.map(row => [row.key, row]));
    const missing = () => h('span', {class: 'sv-missing'}, '—');
    const short = value => hasText(value) ? value : missing();

    function timeRange(row) {
      const times = [row.start, row.end].filter(Boolean).join('〜');
      const normalized = value => value.replace(/\b0(?=\d:)/g, '').replace(/[～〜]/g, '〜').replace(/\s/g, '');
      return row.sub && times && normalized(row.sub) !== normalized(times)
        ? times + ' · ' + row.sub : row.sub || times;
    }

    function eventDetails(row, includeAllDay = true) {
      return [timeRange(row), row.person, includeAllDay && row.allDay && '終日'].filter(Boolean).join(' · ');
    }

    const tag = (key, className) => {
      const row = slots.get(key);
      if (!hasValue(row)) return null;
      const details = eventDetails(row, false);
      return h('span', {class: className}, row.title, ' ', row.value,
        details && h('small', {}, ' · ', details));
    };
    const dayEvents = [tag('holiday', 'sv-holiday'), tag('allday', '')].filter(Boolean);
    el('day-events').replaceChildren(...dayEvents);
    el('day-events').hidden = dayEvents.length === 0;

    const focus = el('focus');
    const hasFocus = focusSlots.some(([key]) => hasValue(slots.get(key)));
    focus.replaceChildren(...(hasFocus ? focusSlots.map(([key, label]) => {
      const row = slots.get(key);
      const details = eventDetails(row);
      return h('div', {class: 'focus-row'},
        h('h3', {}, row && row.title || label),
        hasValue(row) ? h('div', {class: 'focus-event'},
          h('span', {class: 'focus-value'}, row.value),
          details && h('span', {class: 'event-meta'}, ' ', details)
        ) : missing()
      );
    }) : []));

    const remaining = remainingRows(board);
    el('schedule-empty').hidden = hasFocus || remaining.length > 0 || hasValue(slots.get('allday'));
    el('schedule').classList.toggle('has-scheduled-events', hasFocus || remaining.length > 0);
    const remainingItems = remaining.map(row =>
      h('li', {class: 'remaining-row'}, h('span', {class: 'event-time'},
        short(timeRange(row) || (row.allDay ? '終日' : ''))),
        ' ', h('span', {class: 'event-value'}, row.value),
        row.person && h('span', {class: 'person'}, ' ', row.person)));

    el('weather').replaceChildren(...places.map(([key, label]) => {
      const value = hub[key];
      const body = hasText(value) ? value.trim() : '';
      const afterLabel = body.slice(label.length);
      const weather = body.startsWith(label) && (!afterLabel || /^[\s：:]/.test(afterLabel))
        ? afterLabel.replace(/^[\s：:]+/, '') : body;
      const embeddedLabel = weather.indexOf(label);
      if (embeddedLabel !== -1) {
        return h('li', {}, h('span', {class: 'weather-text'}, weather.slice(0, embeddedLabel),
          h('strong', {}, label), weather.slice(embeddedLabel + label.length)));
      }
      // HUB's timed summary includes a condition, observation time, range and precipitation.
      const timed = weather.match(/^(.+?)\s+((?:[01]?\d|2[0-3]):[0-5]\d)\s+(.+?℃)\s+((?:☔\uFE0F?|降水\s*)\d{1,3}[%％])$/u);
      if (!timed) return h('li', {}, h('strong', {}, label), h('span', {class: 'weather-text'}, ' ', short(weather)));

      const [, condition, time, temperature, precipitation] = timed;
      return h('li', {}, h('div', {}, h('strong', {}, label), ' ', condition),
        h('div', {class: 'weather-reading'},
          h('time', {datetime: time.padStart(5, '0')}, time), ' ',
          h('span', {}, temperature), ' ', h('span', {}, precipitation)));
    }));

    const brief = (label, value) => h('div', {class: 'brief'}, h('dt', {}, label), h('dd', {}, value));
    const trash = slots.get('trash');
    const trashDetails = eventDetails(trash, false);
    const calendarTrash = hasValue(trash) && h('span', {class: 'brief-secondary'}, '回収 ', trash.value,
      trashDetails && ' · ' + trashDetails);
    const schoolDay = [true, 1].includes(hub.is_school_day) ? '登校日'
      : [false, 0].includes(hub.is_school_day) ? '登校日なし' : '';
    el('school-days').replaceChildren(...[
      ['今日', /^school_\d+$/], ['明日', /^school_tomorrow_\d+$/]
    ].map(([label, pattern]) => {
      const rows = board.filter(row => pattern.test(row.key) && hasValue(row));
      return h('section', {}, h('h4', {}, label), h('ul', {}, rows.length
        ? rows.map(row => {
          const details = eventDetails(row, false);
          return h('li', {}, row.value, details && h('span', {class: 'school-detail'}, details));
        })
        : h('li', {}, missing())));
    }));

    const wallet = hasText(hub.wallet_short) ? walletParts(hub.wallet_short).map(part =>
      part.signal ? h('span', {class: 'wallet-signal ' + part.signal[0], role: 'img',
        'aria-label': part.signal[1] + '信号'}, '●') : part.text) : short(hub.wallet_short);
    const modeLabel = hub.mode === 'morning' ? '朝' : hub.mode === 'night' ? '夜' : hub.mode;
    el('briefs').replaceChildren(
      brief('学校日', [short(schoolDay), h('span', {class: 'brief-secondary'}, short(hub.school_short))]),
      brief('ゴミ', [short(hub.garbage_short), calendarTrash]),
      brief('給食', short(hub.lunch_short)),
      brief('家計', wallet),
      brief('ひとこと', short(hub.shimai_message))
    );
    el('hub-update').replaceChildren('HUB 更新 ',
      h('time', {datetime: hub.updated_at}, tokyoUpdate.format(new Date(hub.updated_at))), ' · ', short(modeLabel));

    el('status').textContent = meta.statusText;
    el('status').classList.toggle('sv-warning', meta.warning);
    el('content').hidden = false;
    if (!remainingPager) remainingPager = createRemainingPager(window.document.querySelector('.sv-board'),
      el('remaining'), el('remaining-page'), el('remaining-section'), focus);
    remainingPager(remainingItems, hasFocus);
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = {validate, remainingRows, walletParts, render};
  } else {
    window.SignageView.load({view: VIEW, maxCacheAgeMs: MAX_CACHE_AGE_MS, validate, render});
  }
})(typeof window === 'undefined' ? undefined : window);
