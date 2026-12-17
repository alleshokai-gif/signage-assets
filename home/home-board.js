
(function (window) {
  'use strict';

  const VIEW = 'home_board';
  const MAX_CACHE_AGE_MS = 24 * 60 * 60 * 1000;
  const BOARD_SOURCE_LIMIT = 100;
  const PAGE_INTERVAL_MS = 20_000;
  const TOUCH_PAUSE_MS = 60_000;
  const CHARACTER_INTERVAL_MS = 60_000;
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
  const tokyoDatedTime = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  });
  const places = [
    ['weather_miyamae', '宮前'], ['weather_hibiya', '日比谷'],
    ['weather_machida', '町田'], ['weather_tachikawa', '立川']
  ];
  const sunRay = 'M14.5 3a1.5 1.5 0 0 1 3 0v2a1.5 1.5 0 0 1-3 0Zm0 24a1.5 1.5 0 0 1 3 0v2a1.5 1.5 0 0 1-3 0Z';
  const sunShapes = [
    ['path', 'sun-ray', {d: sunRay}],
    ...[45, 90, 135].map(angle => ['path', 'sun-ray', {d: sunRay, transform: `rotate(${angle} 16 16)`}]),
    ['circle', 'sun', {cx: 16, cy: 16, r: 8.2}],
    ['ellipse', 'sun-glint', {cx: 13.4, cy: 12.7, rx: 2.8, ry: 1.4, transform: 'rotate(-25 13.4 12.7)'}]
  ];
  function placeWeatherShapes(shapes, placement) {
    return shapes.map(([tag, color, {transform, ...attrs}]) =>
      [tag, color, {...attrs, transform: transform ? `${placement} ${transform}` : placement}]);
  }

  const cloudShapes = [
    ['path', 'cloud', {d: 'M8.4 25C4.6 25 2 22.5 2 19.1a6 6 0 0 1 6.4-6A8 8 0 0 1 23.8 14a5.5 5.5 0 1 1 .7 11Z'}],
    ['path', 'cloud-shade', {d: 'M2.3 20.9c1.5 1.2 3.8 1.5 6.1 1.5h16.1c2.2 0 4.1-.7 5.4-1.8a5.5 5.5 0 0 1-5.4 4.4H8.4c-3.1 0-5.4-1.7-6.1-4.1Z'}],
    ['ellipse', 'glint', {cx: 13.9, cy: 11.5, rx: 2.7, ry: 1.2, transform: 'rotate(-28 13.9 11.5)'}]
  ];
  const highCloud = placeWeatherShapes(cloudShapes, 'translate(0 -6)');
  const raindrop = (x, y) => ['path', 'rain', {
    d: 'M0 0c1.1 1.6 3 4.1 3 5.8a3 3 0 0 1-6 0C-3 4.1-1.1 1.6 0 0Z',
    transform: `translate(${x} ${y})`
  }];
  const snowDot = (cx, cy) => ['circle', 'snow', {cx, cy, r: 2.2}];
  const weatherIcons = {
    clear: ['晴れ', ...sunShapes],
    partlyCloudy: ['晴れ時々くもり', ...placeWeatherShapes(sunShapes, 'translate(1 1) scale(.74)'),
      ...placeWeatherShapes(cloudShapes, 'translate(9 9) scale(.73)')],
    cloudyBreaks: ['くもり時々晴れ', ...placeWeatherShapes(sunShapes, 'translate(15 1) scale(.5)'),
      ...placeWeatherShapes(cloudShapes, 'translate(0 5)')],
    showers: ['晴れ時々雨', ...placeWeatherShapes(sunShapes, 'translate(1 1) scale(.58)'),
      ...placeWeatherShapes(cloudShapes, 'translate(5 1) scale(.85)'), raindrop(12, 22), raindrop(22, 22)],
    cloudy: ['くもり', ...cloudShapes],
    rain: ['雨', ...highCloud, raindrop(9, 20), raindrop(16, 22), raindrop(23, 20)],
    snow: ['雪', ...highCloud, snowDot(8.5, 23.7), snowDot(16, 27.5), snowDot(23.5, 23.7)],
    sleet: ['みぞれ', ...highCloud, raindrop(11.5, 21), snowDot(21, 26.5)],
    thunder: ['雷', ...highCloud,
      ['path', 'thunder', {d: 'M15.3 15.6a1.5 1.5 0 0 1 1.3-.8h4.1c.8 0 1.1.7.7 1.3l-3.5 5.3h4.2c.7 0 1 .8.5 1.3l-8.4 7.7c-.6.5-1.4-.1-1.1-.8l2.5-6h-4c-.7 0-1.1-.7-.7-1.3Z'}]],
    fog: ['霧・もや', ...placeWeatherShapes(cloudShapes, 'translate(1 -3)'),
      ['path', 'mist', {d: 'M5 19.5h20a2 2 0 0 1 0 4H5a2 2 0 0 1 0-4Z'}],
      ['path', 'mist-shade', {d: 'M9 25.5h19a1.8 1.8 0 0 1 0 3.6H9a1.8 1.8 0 0 1 0-3.6Z'}]],
    unknown: ['不明',
      ['circle', 'unknown', {cx: 16, cy: 16, r: 12}],
      ['ellipse', 'badge-glint', {cx: 10.4, cy: 10, rx: 2.8, ry: 1.4, transform: 'rotate(-36 10.4 10)'}],
      ['path', 'question', {d: 'M11.1 13.2a4.9 4.9 0 1 1 7 4.4c-.8.4-1.1.9-1.1 1.5a1.25 1.25 0 0 1-2.5 0c0-1.8 1-2.9 2.5-3.7a2.4 2.4 0 1 0-3.4-2.2 1.25 1.25 0 0 1-2.5 0Z'}],
      ['circle', 'question', {cx: 15.8, cy: 23.6, r: 1.4}]],
    droplet: ['降水確率',
      ['path', 'rain', {d: 'M16 2.5c2.1 3.4 9.2 11 9.2 17.6a9.2 9.2 0 1 1-18.4 0C6.8 13.5 13.9 5.9 16 2.5Z'}],
      ['ellipse', 'glint', {cx: 12.2, cy: 17.3, rx: 1.6, ry: 3.1, transform: 'rotate(23 12.2 17.3)'}]]
  };
  const weatherConditions = new Map([
    ['☀', 'clear'], ['🌞', 'clear'], ['晴', 'clear'], ['晴れ', 'clear'],
    ['🌤', 'partlyCloudy'], ['⛅', 'partlyCloudy'], ['🌥', 'cloudyBreaks'], ['🌦', 'showers'],
    ['☁', 'cloudy'], ['曇', 'cloudy'], ['曇り', 'cloudy'], ['くもり', 'cloudy'],
    ['🌧', 'rain'], ['雨', 'rain'],
    ['❄', 'snow'], ['🌨', 'snow'], ['☃', 'snow'], ['雪', 'snow'],
    ['みぞれ', 'sleet'], ['⛈', 'thunder'], ['🌩', 'thunder'], ['雷', 'thunder'],
    ['🌫', 'fog'], ['霧', 'fog'], ['もや', 'fog'], ['❓', 'unknown']
  ]);
  const precipitationPattern = /(?:☔[\uFE0E\uFE0F]?|降水)\s*\d{1,3}[%％]/u;
  const timedWeatherPattern = new RegExp(
    `^(.+?)\\s+((?:[01]?\\d|2[0-3]):[0-5]\\d)\\s+(\\S+?℃)\\s*/\\s*(.+?℃)\\s+(${precipitationPattern.source})$`, 'u');
  const weatherTextTokens = new RegExp(
    `(${precipitationPattern.source}|\\p{Extended_Pictographic}[\\uFE0E\\uFE0F]?)`, 'u');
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
  const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const nullableText = value => value === null || typeof value === 'string';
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
  let schoolPager;
  let updatePose;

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

  function validateHubSources(sources) {
    if (sources === undefined) return true;
    if (!isRecord(sources)) return false;
    const {weather} = sources;
    if (weather !== undefined && (!isRecord(weather) || !['status', 'hub', null].includes(weather.source) ||
        !(weather.at === null || isoStamp(weather.at)) || typeof weather.stale !== 'boolean')) return false;
    return ['garbage', 'lunch', 'school', 'wallet', 'message'].every(key => {
      const entry = sources[key];
      return entry === undefined || (isRecord(entry) && nullableText(entry.source) &&
        (key === 'wallet' || key === 'message' || entry.date === null ||
          (typeof entry.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(entry.date))));
    });
  }

  function validate(data, {now}) {
    if (!validateSchedule(data, {now}) || !Array.isArray(data.board) ||
        data.board.length > BOARD_SOURCE_LIMIT || !isRecord(data.hub)) return false;
    const {board, boardState, hub, climate} = data;
    if (board.length ? boardState !== undefined && boardState !== 'ok'
      : !['update_pending', 'unavailable'].includes(boardState)) return false;
    if (!validateClimate(climate)) return false;
    const {message} = data;
    if (message != null && (typeof message.text !== 'string' || !message.text.trim() ||
        typeof message.dateKey !== 'string' || !/^D\d{8}$/.test(message.dateKey) ||
        message.today !== (message.dateKey === 'D' + data.date.replace(/-/g, '')))) return false;
    if (!board.every(row => row && row.key && boardText.every(key => typeof row[key] === 'string') &&
        [row.start, row.end].every(time => time === '' || clockTime.test(time)) &&
        [false, true, 0, 1].includes(row.allDay))) return false;
    const keys = new Set(board.map(row => row.key));
    if (keys.size !== board.length || (board.length && !requiredSlots.every(key => keys.has(key)))) return false;
    return hubText.every(key => nullableText(hub[key])) && nullableText(hub.mode) &&
      [null, false, true, '', 0, 1].includes(hub.is_school_day) && validateHubSources(hub.sources) &&
      (hub.updated_at === null || (isoStamp(hub.updated_at) && Date.parse(hub.updated_at) <= now));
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
    if (!person.trim()) return '不明';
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

  function familySchoolTime({startTime, endTime, timeStatus}) {
    if (timeStatus === 'specified' && clockTime.test(startTime) && clockTime.test(endTime)) {
      return startTime + '〜' + endTime;
    }
    if (timeStatus === 'partial' || timeStatus === 'specified') {
      if (clockTime.test(startTime)) return startTime + '〜時刻未定';
      if (clockTime.test(endTime)) return '時刻未定〜' + endTime;
    }
    return '時刻未定';
  }

  const validSchoolEvents = events => Array.isArray(events) && events.every(event =>
    event && typeof event.title === 'string');
  const isSchoolRest = event => event.status === 'off' || event.category === 'rest';
  const hasSchoolSections = group => group?.school !== undefined || group?.club !== undefined;
  const schoolStateClass = state => ['stale', 'error', 'unavailable'].includes(state) ? 'sv-warning' : 'event-note';
  const schoolDismissal = day => hasText(day?.dismissal)
    ? day.dismissal.trim().replace(/^(\d:[0-5]\d)$/, '0$1') : '';

  function schoolTime({startTime, endTime, timeStatus, allDay}, rest) {
    if (allDay || rest) return '';
    if (timeStatus === 'undecided') return '時刻未定';
    if (timeStatus !== 'specified' && timeStatus !== 'partial') return '';
    const start = clockTime.test(startTime) ? startTime : '';
    const end = clockTime.test(endTime) ? endTime : '';
    return end ? start + '〜' + end : start ? start + '〜' : '';
  }

  function renderSchoolEvent(event, type) {
    const {h} = window.SignageView;
    const rest = isSchoolRest(event);
    const university = type === 'university';
    const status = rest ? '休み' : event.status === 'cancelled' ? (university ? '休講' : '中止')
      : university && event.status === 'tentative' ? '未定' : '';
    const time = schoolTime(event, rest);
    const content = h('span', {class: 'school-content'},
      (event.title !== status && event.title) && h('span', {class: 'school-event-title'}, event.title),
      status && [' ', h('span', {class: 'school-tag is-' + (rest ? 'off' : event.status)}, status)],
      university && hasText(event.kind) && event.kind.trim() !== '授業' &&
        [' ', h('span', {class: 'school-tag'}, event.kind)]);
    return h('li', {class: university ? 'school-event school-class' : 'school-event'},
      time && h('span', {class: 'school-time'}, time), time && !university && ' ', content);
  }

  function renderFamilySchoolCell({type, group, state, events, makeList}) {
    const {h} = window.SignageView;
    const summary = type === 'elementary' ? group?.day : undefined;
    const label = hasText(summary?.label) && summary.label;
    const dismissal = schoolDismissal(summary);
    const items = events.map(event => {
      const status = event.status === 'off' ? '休み' : event.status === 'cancelled' ? '中止' : '';
      return h('li', {class: 'school-event'},
        h('span', {class: 'event-time'}, familySchoolTime(event)),
        event.title !== status && [' ', event.title],
        status && [' ', h('span', {class: 'school-tag is-' + event.status}, status)],
        type === 'university' && hasText(event.kind) && [' ', h('span', {class: 'school-tag'}, event.kind)],
        event.allDay === true && [' ', h('span', {class: 'school-tag'}, '終日')]);
    });
    if (['ready', 'stale'].includes(state) && Number.isInteger(group?.truncated) && group.truncated > 0) {
      items.push(h('li', {class: 'event-note'}, 'ほか ' + group.truncated + ' 件'));
    }
    return [
      (label || dismissal) && h('p', {class: 'school-day-label'}, label,
        label && dismissal && '　', dismissal && '下校 ' + dismissal),
      (state !== 'ready' || !items.length) &&
        h('p', {class: 'school-state ' + schoolStateClass(state)}, schoolStates.get(state)),
      makeList(items),
      items.length > 0 && h('p', {class: 'schedule-continuation event-note'}, '別のページに表示')
    ];
  }

  function renderTopSchoolCell({type, group, state, events, makeList}) {
    const {h} = window.SignageView;
    const available = state === 'ready' || state === 'stale';
    const stale = state === 'stale';
    const omitted = available && Number.isInteger(group?.truncated) && group.truncated > 0 &&
      h('li', {class: 'school-state'}, 'ほか ' + group.truncated + ' 件');
    if (type === 'high_school') {
      const legacy = !hasSchoolSections(group);
      const school = group?.school;
      const club = legacy ? {state: available && validSchoolEvents(group?.events) ? 'ready' : state, events} : group?.club;
      const section = (label, source, extra) => {
        const ready = available && source?.state === 'ready' && validSchoolEvents(source.events);
        const items = ready ? source.events.map(event => renderSchoolEvent(event, type)) : [];
        if (ready && extra) items.push(extra);
        if (!items.length) items.push(h('li', {class: 'school-state'}, ready ? '予定なし' : '未取得'));
        return h('div', {class: 'school-subsection'}, h('p', {class: 'school-subtitle'}, label), makeList(items, label));
      };
      return [stale && h('p', {class: 'school-state sv-warning'}, schoolStates.get(state)),
        section('学校', school), section('部活', club, omitted)];
    }

    const summary = type === 'elementary' ? group?.day : undefined;
    const periods = typeof summary?.periods === 'string' ? summary.periods.trim() : '';
    const dismissal = schoolDismissal(summary);
    const items = [];
    if (hasText(summary?.label)) items.push(h('li', {class: 'school-day-label'}, summary.label));
    if (periods) items.push(h('li', {}, /^\d+$/.test(periods) ? periods + '校時' : summary.periods));
    if (dismissal) items.push(h('li', {class: 'school-time'}, '下校 ' + dismissal));
    // A ready day that already shows attendance/dismissal needs no extra 「予定なし」 line.
    const dayShown = hasText(summary?.label) || Boolean(dismissal) || Boolean(periods);
    if ((!available || (!events.length && !dayShown)) && !stale && !omitted) {
      items.push(h('li', {class: 'school-state ' + schoolStateClass(state)}, schoolStates.get(state)));
    }
    items.push(...events.map(event => renderSchoolEvent(event, type)));
    if (omitted) items.push(omitted);
    if (stale) items.unshift(h('li', {class: 'school-state sv-warning'}, schoolStates.get(state)));
    return makeList(items);
  }

  function renderSchools(container, {date, schools}, {familyView = false} = {}) {
    const {h} = window.SignageView;
    // Advance the JST calendar key independently of the browser's time zone.
    const nextDate = new Date(date + 'T00:00:00Z');
    nextDate.setUTCDate(nextDate.getUTCDate() + 1);
    const days = [['今日', 'today', date], ['明日', 'tomorrow', nextDate.toISOString().slice(0, 10)]]
      .map(([label, which, key]) => [label, Array.isArray(schools?.days)
        ? schools.days.find(day => day?.which === which && day.date === key) : undefined]);
    const lists = [];
    container.classList.toggle('has-tomorrow', true);
    container.replaceChildren(
      h('div', {class: 'school-row school-day-heading'},
        days.map(([label]) => h('span', {}, label))),
      ...schoolTypes.map(([type, typeLabel]) => {
        const groups = days.map(([, day]) => Array.isArray(day?.groups)
          ? day.groups.find(group => group?.type === type) : undefined);
        const named = groups.find(group => hasText(group?.name) && group.name.trim() !== typeLabel)
          || groups.find(group => hasText(group?.name));
        const name = named?.name.trim();
        const familyElementary = familyView && type === 'elementary' && name !== typeLabel && name;
        const label = familyElementary || typeLabel;
        let formalName = familyElementary ? '' : name;
        if (type === 'high_school' && name) {
          if (!familyView && !hasSchoolSections(named)) formalName = name.split(/\s/u, 1)[0];
          if (familyView && hasText(named.clubName)) formalName = name + ' ' + named.clubName;
        }
        const blockLists = [];
        const cells = days.map(([dayLabel, day], index) => {
          const group = groups[index];
          const validEvents = validSchoolEvents(group?.events);
          const validGroup = validEvents || (!familyView && type === 'high_school' && hasSchoolSections(group));
          const reported = day?.state ?? schools?.state;
          let state = familyView ? 'missing' : schools === undefined ? 'waiting' : 'unavailable';
          if (schoolStates.has(reported) && reported !== 'waiting' && (reported !== 'ready' || validGroup)) {
            state = reported;
          }
          const showEvents = state === 'ready' || state === 'stale';
          const events = showEvents && validEvents ? group.events : [];
          const makeList = (items, section = '') => {
            const list = h('ul', {'aria-label': [label, dayLabel, section].filter(Boolean).join(' ') + 'の予定'});
            blockLists.push({list, items});
            return list;
          };
          const renderCell = familyView ? renderFamilySchoolCell : renderTopSchoolCell;
          return h('div', {class: 'school-cell', role: 'group', 'aria-label': dayLabel},
            renderCell({type, group, state, events, makeList}));
        });
        const block = h('section', {class: 'school-row school-group', 'aria-label': label},
          h('h3', {}, label, formalName && h('small', {class: 'school-name'}, formalName)), cells);
        for (const entry of blockLists) lists.push(familyView ? entry : {...entry, block});
        return block;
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

  const trashTypes = [
    ['normal', /^(?:普通|燃やす)(?:ごみ|ゴミ)?$/],
    ['canbinpet', /^(?:缶|カン|ビン|びん|ペット(?:ボトル)?|電池|カンビンペット)$/],
    ['mix', /^(?:ミックス(?:ペーパー)?|雑がみ)$/],
    ['pla', /^(?:プラ|プラスチック)$/],
    ['boxbook', /^(?:📦📚|段ボール|ダンボール|雑誌|本)$/u],
    ['bulky', /^粗大(?:ごみ|ゴミ)?$/],
    ['metal', /^小物(?:金属)?$/]
  ];
  const trashParts = /([/／・])/u;
  const trashItems = value => value.split(/\s+[/／]\s+/u).filter(hasText);
  const trashKey = item => {
    const name = item.normalize('NFKC').replace(/[🗑♻🪫📄🛋🔩\uFE0F\s]/gu, '');
    return trashTypes.find(([, pattern]) => pattern.test(name))?.[0];
  };
  const stripTrashIcon = value => value.trim().replace(/^🗑\uFE0F?\s*/u, '');

  function calendarOnlyTrash(item, hubKeys) {
    // Calendar items can group several names with unspaced slashes (e.g. bulky/metal).
    const parts = item.split(trashParts);
    return parts.flatMap((part, index) => {
      if (index % 2 || hubKeys.has(trashKey(part))) return [];
      return [parts[index - 1] || '', part];
    }).slice(1).join('');
  }

  function trashCollectionTime(row) {
    const time = (row.start || row.end) && familyTime({...row, allDay: false});
    const note = familyNote(row);
    const end = note.match(/^[〜～]\s*((?:[01]?\d|2[0-3]):[0-5]\d)(?:まで)?$/u)?.[1];
    if (end && row.start && end.padStart(5, '0') === row.end) return time;
    if (end && (!time || (!row.start && end.padStart(5, '0') === row.end))) return '〜' + end + 'まで';
    if (!note && !row.start && row.end) return time + 'まで';
    return [time, note].filter(Boolean).join(' · ');
  }

  function renderTrash(value, row) {
    const {h} = window.SignageView;
    const body = stripTrashIcon(value || '');
    const day = body.match(/^(今日|明日|次)[：:]\s*/u);
    const items = trashItems(day ? body.slice(day[0].length) : body);
    const line = (label, chunks, secondary) => h('div', {class: secondary ? 'brief-secondary' : 'brief-line'},
      label, chunks.map(chunk => h('span', {class: 'brief-item'}, chunk)));
    const lines = hasText(body) ? [line(day ? day[1] + '：' : '', items)] : [];
    if (hasValue(row)) {
      const sameDay = day?.[1] === '今日';
      const keys = new Set(sameDay ? items.flatMap(item => item.split(trashParts)).map(trashKey).filter(Boolean) : []);
      const calendarItems = trashItems(row.value).map(stripTrashIcon)
        .map(item => calendarOnlyTrash(item, keys)).filter(hasText);
      const person = row.person.trim();
      const details = [trashCollectionTime(row), person !== '共通' && person].filter(Boolean);
      const supplementary = [...calendarItems, ...details];
      if (supplementary.length) lines.push(line(sameDay ? '' : '今日：', supplementary, true));
    }
    return lines;
  }

  function renderWallet(value) {
    const {h} = window.SignageView;
    const body = (value || '').trim().replace(/^💰\uFE0F?\s*/u, '');
    const heading = body.match(/^今日の目安\s*(?:[：:]\s*|$)/u);
    const segments = (heading ? body.slice(heading[0].length) : body)
      .split(/[｜|]|(?=[👛💳])/u).map(segment => segment.trim()).filter(hasText);
    return [
      heading && h('div', {class: 'brief-line'}, '今日の目安'),
      ...segments.map(segment => h('div', {class: 'wallet-segment'},
        walletParts(segment.replace(/^(👛|💳)(?!\s|$)/u, '$1 ')).map(part => {
          if (part.signal) return h('span', {class: 'wallet-signal ' + part.signal[0], role: 'img',
            'aria-label': part.signal[1] + '信号'}, '●');
          return part.amount ? h('span', {class: 'wallet-amount'}, part.amount) : part.text;
        })))
    ].filter(Boolean);
  }

  function renderBriefs(hub, trash) {
    const {h} = window.SignageView;
    const brief = (icon, label, value, qualifier) => h('div', {class: 'brief'},
      h('dt', {}, h('span', {class: 'brief-icon', 'aria-hidden': 'true'}, icon),
        h('span', {}, label, qualifier && h('small', {class: 'brief-qualifier'}, qualifier))),
      h('dd', {}, value || h('span', {class: 'sv-missing'}, '—')));
    const garbage = renderTrash(hub.garbage_short, trash);
    const lunch = (hub.lunch_short || '').trim().replace(/^🍱\uFE0F?\s*/u, '');
    const lunchDay = /^(?:今日|明日)|^(?:明後日|次回?|来週|[月火水木金土日]曜(?:日)?)[：:]|^\d{1,2}[月/]\d{1,2}/u;
    const wallet = renderWallet(hub.wallet_short);
    const message = (hub.shimai_message || '').trim();
    const first = typeof Intl.Segmenter === 'function'
      ? new Intl.Segmenter('ja').segment(message).containing(0)?.segment
      : message.match(/^\p{Extended_Pictographic}\uFE0F?/u)?.[0];
    const emoji = first && /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3/u.test(first) ? first : '';
    const messageBody = message.slice(emoji.length).trimStart();
    return [
      brief('🗑️', 'ゴミ', garbage.length && garbage),
      brief('🍱', '給食', hasText(lunch) && h('div', {class: 'brief-line'}, lunch),
        hasText(lunch) && !lunchDay.test(lunch) && '次回'),
      brief('💰', '家計', wallet.length && wallet),
      brief(emoji || '🐧', 'ひとこと', hasText(messageBody) && messageBody)
    ];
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

  function sendParuruPose(pose) {
    if (window.parent !== window) {
      window.parent.postMessage({type: 'SIGNAGE_HOME_PARURU_POSE', pose}, window.location.origin);
    }
  }

  // Split an oversized title at grapheme boundaries, retaining time and badges on its first page.
  function splitSchoolItem(list, item, fits, title = item.querySelector?.('.school-event-title')) {
    const text = title?.textContent ?? item.textContent;
    const graphemes = typeof Intl.Segmenter === 'function'
      ? Array.from(new Intl.Segmenter('ja').segment(text), part => part.segment)
      : Array.from(text);
    const fragments = [];
    while (graphemes.length) {
      const fragment = item.cloneNode(Boolean(title));
      const target = title ? fragment.querySelector('.school-event-title') : fragment;
      if (title && fragments.length) {
        const content = target.parentElement;
        content.replaceChildren(target);
        fragment.replaceChildren(content);
      }
      list.replaceChildren(fragment);
      let low = 1;
      let high = graphemes.length;
      let length = 0;
      while (low <= high) {
        const middle = Math.floor((low + high) / 2);
        target.textContent = graphemes.slice(0, middle).join('');
        if (fits()) {
          length = middle;
          low = middle + 1;
        } else {
          high = middle - 1;
        }
      }
      if (!length) {
        list.replaceChildren();
        if (title) return splitSchoolItem(list, item, fits, null);
        return [item];
      }
      target.textContent = graphemes.splice(0, length).join('');
      fragments.push(fragment);
    }
    list.replaceChildren();
    return fragments;
  }

  function updateSchoolVisibility(entries) {
    const visibleBlocks = new Set();
    for (const {list, block} of entries) {
      const empty = list.children.length === 0;
      if (!empty) visibleBlocks.add(block);
      const parent = list.parentElement;
      if (parent.classList.contains('school-subsection')) parent.hidden = empty;
    }
    for (const {block} of entries) block.hidden = !visibleBlocks.has(block);
  }

  function packSchoolPages(entries, fits, clearLists) {
    const blocks = new Map();
    for (const entry of entries) {
      if (!blocks.has(entry.block)) blocks.set(entry.block, []);
      blocks.get(entry.block).push(entry);
    }

    const pages = [];
    let current = [];
    const finishPage = () => {
      pages.push(current);
      current = [];
      clearLists();
    };
    for (const lists of blocks.values()) {
      const whole = lists.flatMap(({list, items}) => items.map(item => ({list, item})));
      if (!whole.length) continue;
      for (const {list, items} of lists) list.replaceChildren(...items);
      let wholeFits = fits();
      if (!wholeFits && current.length) {
        finishPage();
        for (const {list, items} of lists) list.replaceChildren(...items);
        wholeFits = fits();
      }
      if (wholeFits) {
        current.push(...whole);
        continue;
      }

      // A school too tall for its own page continues in round-robin list order.
      clearLists();
      const length = Math.max(...lists.map(({items}) => items.length));
      for (let index = 0; index < length; index++) {
        for (const {list, items} of lists) {
          const item = items[index];
          if (!item) continue;
          list.appendChild(item);
          if (!fits()) {
            if (current.length) {
              finishPage();
              list.appendChild(item);
            }
            if (!fits()) {
              const fragments = splitSchoolItem(list, item, fits);
              for (const fragment of fragments.slice(0, -1)) pages.push([{list, item: fragment}]);
              const last = fragments.at(-1);
              list.appendChild(last);
              current.push({list, item: last});
              continue;
            }
          }
          current.push({list, item});
        }
      }
    }
    if (current.length) pages.push(current);
    return pages;
  }

  function createRemainingPager(board, body, indicator, {schoolCard} = {}) {
    let family;
    let schools;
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
      if (schoolCard) updateSchoolVisibility(paging);
      indicator.hidden = pages.length < 2;
      indicator.textContent = indicator.hidden ? '' : `${page + 1} / ${pages.length}`;
    }

    function nextPage() {
      page = (page + 1) % pages.length;
      showPage();
    }

    function advance() {
      if (!board.hidden) nextPage();
      timer = window.setTimeout(advance, PAGE_INTERVAL_MS);
    }

    const fits = () => body.scrollHeight <= body.clientHeight;

    function fitFamilyPages() {
      for (const {list, items} of schools) list.replaceChildren(...items);
      paging = schools;
      if (family) {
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
        paging = fits() ? [family] : [family, ...schools];
      }
      clearPagingLists();
      const familyPages = [];
      let current = [];
      const length = Math.max(...paging.map(({items}) => items.length));
      // Give each visible day and school its first event before adding its next one.
      // Measure the whole section because adjacent day cells share their row height.
      for (let index = 0; index < length; index++) {
        for (const {list, items} of paging) {
          const item = items[index];
          if (!item) continue;
          list.appendChild(item);
          if (current.length && !fits()) {
            familyPages.push(current);
            clearPagingLists();
            list.appendChild(item);
            current = [];
          }
          current.push({list, item});
        }
      }
      if (current.length) familyPages.push(current);
      return familyPages;
    }

    function fitPages() {
      if (board.hidden || !schools) return;
      if (schoolCard) {
        paging = schools;
        clearPagingLists();
        pages = packSchoolPages(paging, () => {
          updateSchoolVisibility(paging);
          return fits();
        }, clearPagingLists);
      } else {
        pages = fitFamilyPages();
      }
      page = Math.max(0, Math.min(page, pages.length - 1));
      showPage();
      if (pages.length < 2) {
        window.clearTimeout(timer);
        timer = undefined;
      } else if (timer === undefined) {
        timer = window.setTimeout(advance, PAGE_INTERVAL_MS);
      }
    }

    function pauseAdvance() {
      window.clearTimeout(timer);
      timer = window.setTimeout(advance, TOUCH_PAUSE_MS);
    }

    window.addEventListener('resize', fitPages);
    window.document.fonts?.ready.then(fitPages);
    window.document.addEventListener('touchstart', () => {
      if (!board.hidden && pages.length >= 2) pauseAdvance();
    }, {passive: true});
    schoolCard?.addEventListener('click', () => {
      if (board.hidden || pages.length < 2) return;
      nextPage();
      pauseAdvance();
    });

    return (nextFamily, nextSchools) => {
      family = nextFamily;
      schools = nextSchools;
      fitPages();
    };
  }

  function weatherSvg(kind) {
    const namespace = 'http://www.w3.org/2000/svg';
    const [label, ...shapes] = weatherIcons[kind];
    const svg = window.document.createElementNS(namespace, 'svg');
    svg.setAttribute('class', kind === 'droplet' ? 'weather-droplet' :
      kind === 'thunder' ? 'weather-icon weather-storm' : 'weather-icon');
    svg.setAttribute('viewBox', '0 0 32 32');
    svg.setAttribute('focusable', 'false');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', label);
    for (const [tag, color, attrs] of shapes) {
      const shape = window.document.createElementNS(namespace, tag);
      shape.setAttribute('class', 'weather-' + color);
      for (const [name, value] of Object.entries(attrs)) shape.setAttribute(name, value);
      svg.appendChild(shape);
    }
    return svg;
  }

  function renderWeatherCondition(condition) {
    const {h} = window.SignageView;
    return condition.replace(/[\uFE0E\uFE0F]/gu, '').split(/\s*(?:時々|一時|のち|後)\s*/u)
      .flatMap((part, index) => {
        const kind = weatherConditions.get(part.trim()) || 'unknown';
        const icon = weatherSvg(kind);
        return [
          ...(index ? [h('span', {class: 'weather-connector'}, '/')] : []),
          kind === 'fog' ? h('span', {class: 'weather-fog'}, icon,
            h('small', {class: 'weather-fog-label', 'aria-hidden': 'true'}, '霧')) : icon
        ];
      });
  }

  function renderPrecipitation(text) {
    const {h} = window.SignageView;
    const percent = text.match(/\d{1,3}/)?.[0];
    const value = percent === undefined ? '' : percent + '%';
    return h('span', {class: 'weather-precipitation', role: 'img',
      'aria-label': value ? '降水確率 ' + value : '降水確率'}, weatherSvg('droplet'), value);
  }

  function renderWeatherText(text) {
    return text.split(weatherTextTokens).flatMap((part, index) => {
      if (index % 2 === 0) return part;
      if (precipitationPattern.test(part) || part.startsWith('☔')) return renderPrecipitation(part);
      return renderWeatherCondition(part);
    });
  }

  function renderWeatherCell(value, label, weatherTimes, weatherUpdateId) {
    const {h} = window.SignageView;
    const body = hasText(value) ? value.trim() : '';
    const afterLabel = body.slice(label.length);
    const weather = body.startsWith(label) && (!afterLabel || /^[\s：:]/.test(afterLabel))
      ? afterLabel.replace(/^[\s：:]+/, '') : body;
    const summary = weather.replace(`（${label}）`, '').replace(`(${label})`, '').trim();
    const timed = summary.match(timedWeatherPattern);
    const place = h('strong', {}, label);
    if (!timed) {
      const embedded = summary.indexOf(label);
      const text = embedded < 0 ? [place, ' ', hasText(summary) ? renderWeatherText(summary)
        : h('span', {class: 'sv-missing'}, '—')]
        : [renderWeatherText(summary.slice(0, embedded)), place, renderWeatherText(summary.slice(embedded + label.length))];
      return h('li', {}, h('div', {class: 'weather-text'}, text));
    }
    const [, condition, time, temperature, range, precipitation] = timed;
    const clock = time.padStart(5, '0');
    weatherTimes.add(clock);
    return h('li', {'aria-describedby': weatherUpdateId || 'weather-at-' + clock},
      h('div', {class: 'weather-reading'}, place, ' ', renderWeatherCondition(condition), ' ', temperature),
      h('div', {class: 'weather-reading'}, range, ' ', renderPrecipitation(precipitation)));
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
    empty.hidden = rows.length > 0 || (legacy && board.length > 0 && meta.warning) || family?.state === 'stale';
    empty.textContent = legacy ? '今日のこれからの予定はありません'
      : !fullDay ? '予定を取得できません'
      : family.events.length || family.count > 0 || family.truncated ? '表示する予定はありません' : '今日の予定はありません';
    el('family-continuation').hidden = rows.length === 0;
    const familyItems = renderFamilyItems(rows, legacy);

    const weatherSource = hub.sources?.weather;
    const weatherAt = weatherSource?.at;
    const weatherUpdateId = weatherAt ? 'weather-at-source' : undefined;
    const weatherTimes = new Set();
    const measuredTimes = [];
    const forecasts = places.map(([key, label]) => renderWeatherCell(hub[key], label, weatherTimes, weatherUpdateId));
    el('weather').replaceChildren(...forecasts, ...rooms.map((room, index) => {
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
    if (weatherAt) {
      const time = h('time', {datetime: weatherAt, id: weatherUpdateId}, tokyoTime.format(new Date(weatherAt)));
      el('weather-update').replaceChildren('天気取得 ', time,
        ...(weatherSource.stale ? [' ', h('span', {class: 'sv-caution'}, '古い')] : []));
    } else {
      el('weather-update').replaceChildren('天気取得 ', ...(weatherTimes.size
        ? [...weatherTimes].flatMap((time, index) => [
          ...(index ? [' / '] : []), h('time', {datetime: time, id: 'weather-at-' + time}, time)])
        : [missing()]));
    }
    el('climate-update').replaceChildren('室温/外気 測定 ', measuredTimes[0], ' / ', measuredTimes[1]);

    el('briefs').replaceChildren(...renderBriefs(hub, slots.get('trash')));
    if (hub.updated_at === null) {
      el('hub-update').replaceChildren('HUB更新 ', missing());
    } else {
      const stamp = new Date(hub.updated_at);
      const format = dateKey(stamp) === data.date ? tokyoUpdate : tokyoDatedTime;
      const modeLabel = hub.mode === 'morning' ? '朝' : hub.mode === 'night' ? '夜' : hub.mode;
      el('hub-update').replaceChildren('HUB更新 ',
        h('time', {datetime: hub.updated_at}, format.format(stamp)), ' · ', short(modeLabel));
    }

    el('status').textContent = !meta.warning && isoStamp(meta.generatedAt)
      ? tokyoTime.format(new Date(meta.generatedAt)) : meta.statusText;
    el('status').classList.toggle('sv-warning', meta.warning);
    el('content').hidden = false;
    if (!remainingPager) {
      const boardElement = window.document.querySelector('.sv-board');
      remainingPager = createRemainingPager(boardElement, el('schedule-body'), el('remaining-page'));
      const schoolBody = el('school-body');
      schoolPager = createRemainingPager(boardElement, schoolBody, el('school-page'),
        {schoolCard: schoolBody.parentElement});
      window.setInterval(() => updatePose?.(new Date()), CHARACTER_INTERVAL_MS);
    }
    remainingPager({list: el('family-list'), items: familyItems}, []);
    schoolPager(null, renderSchools(el('school-days'), data));
    const hasPlans = rows.some(row => row.status !== 'done');
    const poseAt = now => paruruPose(now, hasPlans, hub.is_school_day);
    updatePose = meta.source === 'fixture' ? undefined : now => {
      const board = window.document.querySelector('.sv-board');
      sendParuruPose(!board.hidden && !meta.warning && dateKey(now) === data.date ? poseAt(now) : null);
    };
    sendParuruPose(meta.warning ? null : poseAt(meta.now));
  }

  const schedule = {validateSchedule, orderFamilyRows, renderFamilyItems, renderSchools, createRemainingPager,
    familyStaleLabel, updateTime};
  function loadHomeBoard(options) {
    window.SignageView.load({view: VIEW, maxCacheAgeMs: MAX_CACHE_AGE_MS,
      errorTitle: '家族予定を取得できません', ...options});
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = {validate, familyRows, personLabel, familyTime, walletParts, paruruPose, render, renderBriefs, renderWeatherCell,
      ...schedule};
  } else {
    window.SignageHomeBoard = {...schedule, loadHomeBoard};
    if (!window.document.currentScript?.hasAttribute('data-shared')) loadHomeBoard({validate, render});
  }
})(typeof window === 'undefined' ? undefined : window);
