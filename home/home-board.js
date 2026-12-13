
(function (window) {
  'use strict';

  const VIEW = 'home_board';
  const MAX_CACHE_AGE_MS = 24 * 60 * 60 * 1000;
  const BOARD_SOURCE_LIMIT = 100;
  const PAGE_INTERVAL_MS = 20_000;
  const TOUCH_PAUSE_MS = 60_000;
  const CHARACTER_INTERVAL_MS = 60_000;
  const TOMORROW_HOUR = 15;
  const PARURU_TEXT_GAP_PX = 12;
  const PARURU_MIN_HEIGHT_PX = 40;
  const tokyoDay = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit'
  });
  const tokyoUpdate = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
    second: '2-digit', hourCycle: 'h23'
  });
  const tokyoTime = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  });
  const places = [
    ['weather_miyamae', '宮前'], ['weather_hibiya', '日比谷'],
    ['weather_machida', '町田'], ['weather_tachikawa', '立川']
  ];
  const rooms = ['リビング', '外気'];
  const familyStatuses = new Set(['allday', 'done', 'now', 'upcoming']);
  const familyCategories = new Set(['school', 'trash', 'board', 'family']);
  const focusSlots = ['now', 'next', 'later'];
  const familySlots = new Set([...focusSlots, 'allday', 'holiday']);
  const schoolTypes = [['elementary', '小学校'], ['high_school', '高校'], ['university', '大学']];
  const schoolStates = new Map([
    ['waiting', '更新待ち'], ['ready', '予定なし'], ['stale', '古いデータ'],
    ['not_published', '未公開'], ['error', '取得に失敗しました'],
    ['unavailable', '取得できません'], ['missing', '未取得']
  ]);
  const clockTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  const isoStamp = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T.+(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
    Number.isFinite(Date.parse(value));
  // Today_Board (signage-hub/calendar.js) writes these slots even when empty.
  const requiredSlots = ['date', ...focusSlots, 'trash',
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
  let paruru;
  let tomorrowTimer;

  function dateKey(date) {
    const parts = Object.fromEntries(tokyoDay.formatToParts(date).map(part => [part.type, part.value]));
    return [parts.year, parts.month, parts.day].join('-');
  }

  function hourInTokyo(date) {
    return Number(tokyoUpdate.formatToParts(date).find(part => part.type === 'hour').value);
  }

  function validateFamily(family) {
    if (family === undefined || ['error', 'unavailable', 'not_published'].includes(family?.state)) return true;
    return ['ok', 'stale'].includes(family?.state) && (family.fetchedAt === null || isoStamp(family.fetchedAt)) &&
      Array.isArray(family.events) && family.events.every(event => event && typeof event.person === 'string' &&
        typeof event.personLabel === 'string' && typeof event.title === 'string' && event.title.trim() &&
        typeof event.allDay === 'boolean' && [event.start, event.end].every(time =>
          typeof time === 'string' && (time === '' || clockTime.test(time))) &&
        familyCategories.has(event.category) && familyStatuses.has(event.status));
  }

  function validateClimate(climate) {
    if (climate === undefined || climate?.state === 'unavailable') return true;
    return climate?.state === 'ok' && Array.isArray(climate.rooms) && climate.rooms.every(reading =>
      reading && rooms.includes(reading.room) && isoStamp(reading.at) && typeof reading.stale === 'boolean' &&
      [reading.tempC, reading.humidityPct, reading.absHumidity ?? null]
        .every(value => value === null || Number.isFinite(value)));
  }

  function validate(data, {now}) {
    if (!validateSchedule(data, {now}) || !Array.isArray(data.board) ||
        !data.board.length || data.board.length > BOARD_SOURCE_LIMIT || !data.hub) return false;
    const {board, hub, climate} = data;
    if (!validateClimate(climate)) return false;
    const {message} = data;
    if (message != null && (typeof message.text !== 'string' || !message.text.trim() ||
        typeof message.dateKey !== 'string' || !/^D\d{8}$/.test(message.dateKey) ||
        message.today !== (message.dateKey === 'D' + data.date.replace(/-/g, '')))) return false;
    if (!board.every(row => row && row.key && boardText.every(key => typeof row[key] === 'string') &&
        [row.start, row.end].every(time => time === '' || clockTime.test(time)) &&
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

  function validateSchedule(data, {now}) {
    return Boolean(data && data.date === dateKey(now) && validateFamily(data.family));
  }

  const familyOrder = row => row.allDay ? '' : row.start || row.end || '24:00';
  const orderFamilyRows = rows => [...rows].sort((a, b) => familyOrder(a).localeCompare(familyOrder(b)));
  const titleKey = title => String(title || '').replace(/\s/g, '');

  function schoolTitlesToday(schools, date) {
    const today = Array.isArray(schools?.days)
      ? schools.days.find(day => day?.which === 'today' && (date === undefined || day.date === date)) : undefined;
    const groups = Array.isArray(today?.groups) ? today.groups : [];
    return new Set(groups.flatMap(group => Array.isArray(group?.events) ? group.events.map(event => titleKey(event?.title)) : []));
  }

  function familyRows(board, schools) {
    // Calendar school all-day events (school_1..3) stay visible as family items unless the
    // school snapshot has the very same title today; similar but different events are kept.
    const known = schoolTitlesToday(schools);
    const calendarSchool = row => /^school_[1-3]$/.test(row.key) && !known.has(titleKey(row.value));
    return orderFamilyRows(board.filter(row =>
      (familySlots.has(row.key) || /^rest_\d+$/.test(row.key) || calendarSchool(row)) && hasValue(row)));
  }

  function fullDayFamilyRows({family, schools, date}) {
    const known = schoolTitlesToday(schools, date);
    return orderFamilyRows(family.events.filter(event => event.category !== 'trash' &&
      !(event.category === 'school' && known.has(titleKey(event.title))))
      .map(event => ({...event, allDay: event.allDay || event.category === 'school'})));
  }

  function personLabel(person) {
    if (!person.trim()) return '家族共通/不明';
    return person.trim() === '共通' ? '家族共通' : person;
  }

  function familyTime(row) {
    if (row.allDay) return '終日';
    if (row.start && row.end) return row.start + '〜' + row.end;
    if (row.end) return '〜' + row.end;
    return row.start || '時刻未定';
  }

  function familyNote(row) {
    const normalize = value => value.replace(/\b0(?=\d:)/g, '').replace(/～/g, '〜').replace(/\s/g, '');
    return hasText(row.sub) && normalize(row.sub) !== normalize(familyTime({...row, allDay: false})) ? row.sub : '';
  }

  function renderFamilyItems(rows, legacy = false) {
    const {h} = window.SignageView;
    return rows.map(row => {
      const note = legacy ? familyNote(row) : '';
      const status = row.status === 'done' ? '済' : row.status === 'now' ? 'いま' : '';
      return h('li', {class: status ? 'family-row is-' + row.status : 'family-row'},
        h('span', {}, personLabel(legacy ? row.person : row.personLabel)),
        h('span', {class: 'event-time'}, familyTime(row)),
        h('div', {}, h('span', {class: row.key === 'holiday' ? 'family-title sv-holiday' : 'family-title'},
          legacy ? row.value : row.title, note && [' ', h('span', {class: 'event-note'}, note)]),
        status && [' ', h('small', {class: 'family-status'}, status)]));
    });
  }

  const familyStaleLabel = family => '更新遅れ' + (isoStamp(family.fetchedAt)
    ? ' ' + tokyoTime.format(new Date(family.fetchedAt)) : '');

  function updateTime(value) {
    return isoStamp(value)
      ? window.SignageView.h('time', {datetime: value}, tokyoUpdate.format(new Date(value)))
      : '未取得';
  }

  function schoolTime({startTime, endTime, timeStatus}) {
    if (timeStatus === 'specified' && clockTime.test(startTime) && clockTime.test(endTime)) {
      return startTime + '〜' + endTime;
    }
    if (timeStatus === 'partial' || timeStatus === 'specified') {
      if (clockTime.test(startTime)) return startTime + '〜時刻未定';
      if (clockTime.test(endTime)) return '時刻未定〜' + endTime;
    }
    return '時刻未定';
  }

  function renderSchools(container, {date, schools}, now, {bothDays = false} = {}) {
    const {h} = window.SignageView;
    const showTomorrow = bothDays || hourInTokyo(now) >= TOMORROW_HOUR;
    // Advance the JST calendar key independently of the browser's time zone.
    const nextDate = new Date(date + 'T00:00:00Z');
    nextDate.setUTCDate(nextDate.getUTCDate() + 1);
    const days = [['今日', 'today', date]];
    if (showTomorrow) days.push(['明日', 'tomorrow', nextDate.toISOString().slice(0, 10)]);
    const lists = [];
    container.classList.toggle('has-tomorrow', showTomorrow);
    container.replaceChildren(
      h('div', {class: 'school-row school-day-heading'},
        days.map(([label]) => h('span', {}, label))),
      ...schoolTypes.map(([type, label]) => {
        let name;
        const cells = days.map(([dayLabel, which, dayDate]) => {
          const day = Array.isArray(schools?.days)
            ? schools.days.find(entry => entry?.which === which && entry.date === dayDate) : undefined;
          const group = Array.isArray(day?.groups) ? day.groups.find(entry => entry?.type === type) : undefined;
          const validGroup = Array.isArray(group?.events) && group.events.every(event =>
            event && typeof event.title === 'string');
          const reported = day?.state ?? schools?.state;
          let state = bothDays ? 'missing' : schools === undefined ? 'waiting' : 'unavailable';
          if (schoolStates.has(reported) && reported !== 'waiting' && (reported !== 'ready' || validGroup)) {
            state = reported;
          }
          if (!name && hasText(group?.name)) name = group.name;
          const summary = group?.day;
          const dayLabelText = type === 'elementary' && hasText(summary?.label) && summary.label;
          const dismissal = type === 'elementary' && hasText(summary?.dismissal)
            && summary.dismissal.trim().replace(/^(\d:[0-5]\d)$/, '0$1');
          const showEvents = state === 'ready' || state === 'stale';
          const events = showEvents && validGroup ? group.events : [];
          const truncated = showEvents && Number.isInteger(group?.truncated) && group.truncated > 0;
          const list = h('ul', {'aria-label': label + ' ' + dayLabel + 'の予定'});
          const items = events.map(event => {
            const status = event.status === 'off' ? '休み' : event.status === 'cancelled' ? '中止' : '';
            return h('li', {class: 'school-event'},
              h('span', {class: 'event-time'}, schoolTime(event)),
              event.title !== status && [' ', event.title],
              status && [' ', h('span', {class: 'school-tag is-' + event.status}, status)],
              type === 'university' && hasText(event.kind) && [' ', h('span', {class: 'school-tag'}, event.kind)],
              event.allDay === true && [' ', h('span', {class: 'school-tag'}, '終日')]);
          });
          if (truncated) items.push(h('li', {class: 'event-note'}, 'ほか ' + group.truncated + ' 件'));
          lists.push({list, items});
          const stateClass = ['stale', 'error', 'unavailable'].includes(state) ? 'sv-warning' : 'event-note';
          return h('div', {class: 'school-cell', role: 'group', 'aria-label': dayLabel},
            (dayLabelText || dismissal) && h('p', {class: 'school-day-label'}, dayLabelText,
              dayLabelText && dismissal && '　', dismissal && '下校 ' + dismissal),
            (state !== 'ready' || !items.length) &&
              h('p', {class: 'school-state ' + stateClass}, schoolStates.get(state)),
            list,
            items.length > 0 && h('p', {class: 'schedule-continuation event-note'}, '別のページに表示'));
        });
        return h('section', {class: 'school-row school-group', 'aria-label': label},
          h('h3', {}, label, name && h('small', {class: 'school-name'}, name)), cells);
      })
    );
    return lists;
  }

  function walletParts(value) {
    // The short morning format stores the amount as “1,234/日”.
    const amount = /[+−-]?\d[\d,]*(?:円(?:\/日)?|\/日)/;
    return value.replace(/([\d,]+)\/日/g, '$1円/日')
      .split(new RegExp(`(🔴|🟡|🟢|${amount.source})`, 'u'))
      .map(text => Object.prototype.hasOwnProperty.call(signals, text) ? {signal: signals[text]}
        : amount.test(text) ? {amount: text} : {text});
  }

  function paruruPose(now, hasPlans, schoolDay) {
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) return 'bust_normal';
    const hour = hourInTokyo(now);
    if (hour < 5 || hour >= 21) return 'bust_sleepy';
    if (hour < 10) return 'action_coffee';
    if (hour >= 17) return 'bust_smile';
    if (hasPlans) return 'action_memo';
    return [false, 0].includes(schoolDay) ? 'bust_happy' : 'action_tablet';
  }

  function createParuru(board, life) {
    const {h} = window.SignageView;
    const textRects = typeof window.SignageView.textRects === 'function' ? window.SignageView.textRects : null;
    const motion = h('span', {class: 'schedule-paruru-motion'});
    const frame = h('span', {class: 'schedule-paruru', 'aria-hidden': 'true'}, motion);
    life.appendChild(frame);
    let pose;
    let loaded = false;
    let updatePose;

    function fit() {
      let fits = false;
      if (textRects && loaded && !board.hidden) {
        const area = frame.getBoundingClientRect();
        const card = life.getBoundingClientRect();
        fits = area.height >= PARURU_MIN_HEIGHT_PX && area.width > 0 && area.top >= card.top && area.left >= card.left &&
          area.right <= card.right && area.bottom <= card.bottom &&
          textRects(life).every(text => text.right + PARURU_TEXT_GAP_PX <= area.left ||
            text.left >= area.right + PARURU_TEXT_GAP_PX || text.bottom + PARURU_TEXT_GAP_PX <= area.top ||
            text.top >= area.bottom + PARURU_TEXT_GAP_PX);
      }
      frame.classList.toggle('is-visible', fits);
    }

    function select(next) {
      if (next === pose) {
        fit();
        return;
      }
      pose = next;
      loaded = false;
      fit();
      if (!next) {
        motion.replaceChildren();
        return;
      }
      const image = h('img', {alt: 'ぱるる'});
      motion.replaceChildren(image);
      image.addEventListener('load', () => {
        if (image !== motion.firstChild) return;
        loaded = true;
        fit();
      });
      image.addEventListener('error', () => {
        if (image !== motion.firstChild) return;
        loaded = false;
        pose = undefined; // retry on the next pose check
        fit();
      });
      image.src = '../assets/characters/paruru/' + next + '.png';
    }

    window.addEventListener('resize', fit);
    window.document.fonts?.ready.then(fit);
    window.setInterval(() => updatePose?.(new Date()), CHARACTER_INTERVAL_MS);
    return {
      update({date, hub}, meta, hasPlans) {
        updatePose = meta.source === 'fixture' ? undefined : now => {
          select(!board.hidden && !meta.warning && dateKey(now) === date
            ? paruruPose(now, hasPlans, hub.is_school_day) : null);
        };
        select(meta.warning ? null : paruruPose(meta.now, hasPlans, hub.is_school_day));
      }
    };
  }

  function createRemainingPager(board, body, indicator) {
    let family;
    let schools = [];
    let paging = [];
    let pages = [];
    let page = 0;
    let timer;

    function clearPagingLists() {
      for (const {list} of paging) list.replaceChildren();
    }

    function showPage() {
      clearPagingLists();
      for (const {list, item} of pages[page] || []) list.appendChild(item);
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
      if (board.hidden || !family) return;
      for (const {list, items} of schools) list.replaceChildren(...items);
      family.list.replaceChildren(...family.items);
      let tallest;
      let height = 0;
      for (const row of family.items) {
        const rowHeight = row.getBoundingClientRect().height;
        if (rowHeight > height) {
          height = rowHeight;
          tallest = row;
        }
      }
      family.list.replaceChildren(...(tallest ? [tallest] : []));
      // Keep the school summary on every page if it fits alongside every family row.
      paging = body.scrollHeight <= body.clientHeight ? [family] : [family, ...schools];
      clearPagingLists();
      pages = [];
      let current = [];
      const length = Math.max(...paging.map(({items}) => items.length));
      // Give each visible day and school its first event before adding its next one.
      // Measure the whole section because adjacent day cells share their row height.
      for (let index = 0; index < length; index++) {
        for (const {list, items} of paging) {
          const item = items[index];
          if (!item) continue;
          list.appendChild(item);
          if (current.length && body.scrollHeight > body.clientHeight) {
            pages.push(current);
            clearPagingLists();
            list.appendChild(item);
            current = [];
          }
          current.push({list, item});
        }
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
    window.document.fonts?.ready.then(fitPages);
    window.document.addEventListener('touchstart', () => {
      if (board.hidden || pages.length < 2) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(advance, TOUCH_PAUSE_MS);
    }, {passive: true});

    return (nextFamily, nextSchools) => {
      family = nextFamily;
      schools = nextSchools;
      fitPages();
    };
  }

  function render(data, meta) {
    const {h} = window.SignageView;
    const el = id => window.document.getElementById(id);
    const {board, hub, family, climate} = data;
    const slots = new Map(board.map(row => [row.key, row]));
    const missing = () => h('span', {class: 'sv-missing'}, '—');
    const short = value => hasText(value) ? value : missing();

    const legacy = family === undefined || family.state === 'not_published';
    const fullDay = ['ok', 'stale'].includes(family?.state);
    const rows = legacy ? familyRows(board, data.schools) : fullDay ? fullDayFamilyRows(data) : [];
    el('family-heading').textContent = legacy ? 'これからの予定' : '今日の予定';
    const warning = el('family-warning');
    warning.textContent = family?.state === 'stale'
      ? familyStaleLabel(family)
      : legacy && meta.warning ? '古いデータ（家族予定）' : '';
    warning.hidden = !warning.textContent;
    const empty = el('schedule-empty');
    empty.hidden = rows.length > 0 || (legacy && meta.warning) || family?.state === 'stale';
    empty.textContent = legacy ? '今日のこれからの予定はありません'
      : !fullDay ? '予定を取得できません'
      : family.events.length || family.count > 0 || family.truncated ? '表示する予定はありません' : '今日の予定はありません';
    el('family-continuation').hidden = rows.length === 0;
    const familyItems = renderFamilyItems(rows, legacy);

    const weatherTimes = new Set();
    const measuredTimes = [];
    el('weather').replaceChildren(...places.map(([key, label]) => {
      const value = hub[key];
      const body = hasText(value) ? value.trim() : '';
      const afterLabel = body.slice(label.length);
      const weather = body.startsWith(label) && (!afterLabel || /^[\s：:]/.test(afterLabel))
        ? afterLabel.replace(/^[\s：:]+/, '') : body;
      const summary = weather.replace(`（${label}）`, '').replace(`(${label})`, '').trim();
      // HUB's timed summary includes a condition, observation time, range and precipitation.
      const timed = summary.match(/^(.+?)\s+((?:[01]?\d|2[0-3]):[0-5]\d)\s+(\S+?℃)\s*\/\s*(.+?℃)\s+((?:☔\uFE0F?|降水\s*)\d{1,3}[%％])$/u);
      if (!timed) {
        const embedded = summary.indexOf(label);
        const text = embedded < 0 ? [h('strong', {}, label), ' ', short(summary)]
          : [summary.slice(0, embedded), h('strong', {}, label), summary.slice(embedded + label.length)];
        return h('li', {}, h('div', {class: 'weather-text'}, text));
      }
      const [, condition, time, temperature, range, precipitation] = timed;
      const clock = time.padStart(5, '0');
      weatherTimes.add(clock);
      return h('li', {'aria-describedby': 'weather-at-' + clock},
        h('div', {class: 'weather-reading'}, h('strong', {}, label), ' ', condition, ' ', temperature),
        h('div', {class: 'weather-reading'}, range, ' ', precipitation));
    }), ...rooms.map((room, index) => {
      const reading = climate?.state === 'ok' ? climate.rooms.find(entry => entry.room === room) : undefined;
      const temperature = Number.isFinite(reading?.tempC) ? reading.tempC + '℃' : null;
      const humidity = Number.isFinite(reading?.absHumidity) ? reading.absHumidity.toFixed(1) + ' g/m³' : null;
      const available = temperature !== null || humidity !== null;
      const id = 'measured-at-' + index;
      const missingReading = () => h('span', {class: 'sv-missing'}, '欠測');
      measuredTimes.push(h('span', {id}, available
        ? [h('time', {datetime: reading.at}, tokyoTime.format(new Date(reading.at))),
          reading.stale && [' ', h('span', {class: 'sv-caution'}, '古い')]]
        : missingReading()));
      return h('li', {class: available && reading.stale ? 'weather-measured is-stale' : 'weather-measured',
        'aria-describedby': id},
        h('div', {class: 'weather-reading'}, h('strong', {}, room), ' ', h('small', {}, '実測')),
        h('div', {class: 'weather-reading weather-measurements'}, temperature ?? missingReading(), ' ',
          humidity ?? h('span', {class: 'sv-missing', title: '絶対湿度 欠測'}, '— g/m³')));
    }));
    el('weather-update').replaceChildren('天気取得 ', ...(weatherTimes.size
      ? [...weatherTimes].flatMap((time, index) => [
        ...(index ? [' / '] : []), h('time', {datetime: time, id: 'weather-at-' + time}, time)])
      : [missing()]));
    el('climate-update').replaceChildren('室温/外気 測定 ', measuredTimes[0], ' / ', measuredTimes[1]);

    const briefs = el('briefs');
    const brief = (label, value) => h('div', {class: 'brief'},
      h('dt', {}, h('span', {}, label)),
      h('dd', {}, value));
    const trash = slots.get('trash');
    const trashTimes = [trash.start, trash.end].filter(Boolean).join('〜');
    const trashDetails = [trashTimes, familyNote(trash), trash.person].filter(Boolean).join(' · ');
    const calendarTrash = hasValue(trash) && h('span', {class: 'brief-secondary'}, '回収 ', trash.value,
      trashDetails && ' · ' + trashDetails);
    const wallet = hasText(hub.wallet_short) ? hub.wallet_short.match(/[^｜|]+[｜|]?|[｜|]/g).map(segment =>
      h('span', {class: 'wallet-segment'}, walletParts(segment).map(part => {
        if (part.signal) return h('span', {class: 'wallet-signal ' + part.signal[0], role: 'img',
          'aria-label': part.signal[1] + '信号'}, '●');
        return part.amount ? h('span', {class: 'wallet-amount'}, part.amount) : part.text;
      }))) : short(hub.wallet_short);
    const modeLabel = hub.mode === 'morning' ? '朝' : hub.mode === 'night' ? '夜' : hub.mode;
    briefs.replaceChildren(
      brief('ゴミ', [short(hub.garbage_short), calendarTrash]),
      brief(['給食', h('small', {class: 'brief-qualifier'}, '次回')], short(hub.lunch_short)),
      brief('家計', wallet),
      brief('ひとこと', short(hub.shimai_message))
    );
    el('hub-update').replaceChildren('HUB更新 ',
      h('time', {datetime: hub.updated_at}, tokyoUpdate.format(new Date(hub.updated_at))), ' · ', short(modeLabel));

    el('status').textContent = !meta.warning && isoStamp(meta.generatedAt)
      ? tokyoTime.format(new Date(meta.generatedAt)) : meta.statusText;
    el('status').classList.toggle('sv-warning', meta.warning);
    el('content').hidden = false;
    if (!remainingPager) {
      const boardElement = window.document.querySelector('.sv-board');
      paruru = createParuru(boardElement, el('life'));
      remainingPager = createRemainingPager(boardElement, el('schedule-body'), el('remaining-page'));
    }
    const updateSchedule = now => remainingPager({list: el('family-list'), items: familyItems},
      renderSchools(el('school-days'), data, now));
    updateSchedule(meta.now);
    window.clearTimeout(tomorrowTimer);
    const cutoff = Date.parse(data.date + 'T' + TOMORROW_HOUR + ':00:00+09:00');
    if (meta.source !== 'fixture' && meta.now.getTime() < cutoff) {
      tomorrowTimer = window.setTimeout(() => {
        const now = new Date();
        if (dateKey(now) === data.date) updateSchedule(now);
      }, cutoff - meta.now.getTime());
    }
    paruru.update(data, meta, rows.some(row => row.status !== 'done'));
  }

  const schedule = {validateSchedule, orderFamilyRows, renderFamilyItems, renderSchools, createRemainingPager,
    familyStaleLabel, updateTime};
  function loadHomeBoard(options) {
    window.SignageView.load({view: VIEW, maxCacheAgeMs: MAX_CACHE_AGE_MS,
      errorTitle: '家族予定を取得できません', ...options});
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = {validate, familyRows, personLabel, familyTime, walletParts, paruruPose, render, ...schedule};
  } else {
    window.SignageHomeBoard = {...schedule, loadHomeBoard};
    if (!window.document.currentScript?.hasAttribute('data-shared')) loadHomeBoard({validate, render});
  }
})(typeof window === 'undefined' ? undefined : window);
