'use strict';

const API_URLS = Object.freeze({
  production: 'https://script.google.com/macros/s/AKfycbxImsH4sWBlEbYaiEl4X7mUmAsuzr3j8hRJeg7Hlq6fXSQRh79XCGB8PoX7arfbPrnbXQ/exec',
  canary: 'https://script.google.com/macros/s/AKfycbxw8cwcexxphsNzWWEwGpaJfwFe7yAD_ACri5EDhGpDLrEYqmDjhgUYkU2Xki5toyUt_Q/exec'
});
const LEGACY_LOOKER_URL = 'https://datastudio.google.com/embed/reporting/e56ad71b-8c4c-4a59-88fa-99e773c8809a/page/p_20w8aknpyd';
const CREDENTIAL_KEY = 'signage.scoped-key.v1';
const CACHE_KEY = 'signage.school-board.cache.v1';
const CACHE_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
const REFRESH_INTERVAL = 5 * 60 * 1000;
const TIMEOUT = 10000;
const TIMEZONE = 'Asia/Tokyo';
const MAX_DAYS = 14;
const MISSING_TODAY = '本日分が未作成（元データ更新待ち）';
const TEXT_FIELDS = ['weekday', 'season', 'label', 'event', 'periods', 'dismissal', 'lunch', 'okanMsg'];
const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];
const dateFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit'
});
const clockFormatter = new Intl.DateTimeFormat('ja-JP', {
  timeZone: TIMEZONE, month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit', hourCycle: 'h23'
});

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const stamp = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(stamp.getTime()) && stamp.toISOString().slice(0, 10) === value;
}

function resolveApi(target) {
  return target === 'canary' ? API_URLS.canary : API_URLS.production;
}

function jstDate(now = new Date()) {
  const parts = Object.fromEntries(dateFormatter.formatToParts(now).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function lastDate(today) {
  // Use UTC for calendar arithmetic on the JST date string.
  const last = new Date(`${today}T00:00:00Z`);
  last.setUTCDate(last.getUTCDate() + MAX_DAYS - 1);
  return last.toISOString().slice(0, 10);
}

function cleanBoard(data, today) {
  if (data?.ok !== true || data.schema !== 'school-board-v1' || data.timezone !== TIMEZONE ||
      typeof data.generatedAt !== 'string' || !Number.isFinite(Date.parse(data.generatedAt)) ||
      !Array.isArray(data.days)) return null;

  const last = today && lastDate(today);
  const days = [];
  for (const day of data.days) {
    if (!validDate(day?.date)) return null;
    if (today && (day.date < today || day.date > last)) continue;
    if (typeof day.isWeekend !== 'boolean' || typeof day.isSchoolDay !== 'boolean' ||
        TEXT_FIELDS.some(field => typeof day[field] !== 'string')) return null;
    const clean = {date: day.date, isWeekend: day.isWeekend, isSchoolDay: day.isSchoolDay};
    for (const field of TEXT_FIELDS) clean[field] = day[field].trim().slice(0, 400).trimEnd();
    days.push(clean);
  }
  if (days.length > MAX_DAYS) return null;
  days.sort((a, b) => a.date.localeCompare(b.date));
  return {ok: true, schema: 'school-board-v1', generatedAt: new Date(data.generatedAt).toISOString(), timezone: TIMEZONE, days};
}

function loadCache(storage, now, key = CACHE_KEY) {
  try {
    const saved = storage.getItem(key);
    if (saved === null) return null;
    const data = cleanBoard(JSON.parse(saved));
    const age = data ? now - Date.parse(data.generatedAt) : NaN;
    if (age >= 0 && age <= CACHE_MAX_AGE) return data;
  } catch (_) {
    // An unreadable cache has no usable display data.
  }
  try { storage.removeItem(key); } catch (_) {}
  return null;
}

function saveCache(storage, data, key) {
  try { storage.setItem(key, JSON.stringify(data)); } catch (_) {}
}

function isConfigurationFailure(category) {
  return category === 'auth' || category === 'configuration';
}

function formatDate(date, weekday = WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]) {
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}（${weekday}）`;
}

function formatDay(day) {
  const weekday = WEEKDAYS[new Date(`${day.date}T00:00:00Z`).getUTCDay()];
  const holiday = day.label.includes('祝') || (day.isWeekend && weekday === '日');
  const noLunch = day.isSchoolDay && day.label.includes('給食なし');
  const missingLunch = day.isSchoolDay && !noLunch && !day.lunch;
  const defaultLabel = day.isSchoolDay ? '登校日' : 'お休み';
  const lunch = noLunch ? '給食なし' : day.lunch || '献立未登録';
  const eventLines = day.event.split('\n').map(line => line.trim());
  // The source composes its event cell with the label and timetable as separate lines.
  if (eventLines[0] === day.label) {
    eventLines.shift();
    const timetable = [
      day.periods && `${day.periods}校時`,
      day.dismissal && `下校 ${day.dismissal.replace(/^(\d):/, '0$1:')}ごろ`
    ].filter(Boolean).join('　');
    const scheduleLine = eventLines.indexOf(timetable);
    if (timetable && scheduleLine !== -1) eventLines.splice(scheduleLine, 1);
  }
  const event = eventLines.join('\n').trim();
  const hours = /^\d+$/.test(day.periods) ? `${day.periods}時間` : day.periods;
  return {
    date: formatDate(day.date, day.weekday || weekday),
    dateClass: holiday ? 'holiday' : day.isWeekend && weekday === '土' ? 'saturday' : '',
    closed: !day.isSchoolDay,
    compact: !day.isSchoolDay && !day.lunch && !event,
    label: noLunch ? defaultLabel : day.label || defaultLabel,
    season: day.season !== '通常' && !day.label.includes(day.season) ? day.season : '',
    lunch: day.isSchoolDay ? lunch : '—',
    lunchClass: noLunch ? 'no-lunch' : missingLunch ? 'missing' : '',
    event,
    hours,
    dismissal: day.dismissal,
    schedule: [hours, day.dismissal].filter(Boolean).join(' ') || '—',
    message: day.okanMsg
  };
}

function buildView(data, today, maxRows) {
  const current = data.days.find(day => day.date === today);
  const last = lastDate(today);
  const upcoming = data.days.filter(day => day.date > today && day.date <= last);
  const next = upcoming.find(day => day.isSchoolDay);
  return {
    today: current ? formatDay(current) : {date: formatDate(today)},
    next: next ? formatDay(next) : null,
    rows: upcoming.slice(0, maxRows).map(formatDay),
    more: moreDays(upcoming.length - maxRows)
  };
}

function moreDays(count) {
  return count > 0 ? `ほか ${count}日` : '';
}

function categorizedError(category) {
  const message = category === 'missing-today' ? MISSING_TODAY : '学校予定の取得に失敗しました';
  return Object.assign(new Error(message), {category});
}

async function requestBoard(endpoint, storage) {
  let credential;
  try { credential = storage.getItem(CREDENTIAL_KEY); }
  catch (_) { throw categorizedError('configuration'); }
  if (!/^sg1_[A-Za-z0-9_-]{43,128}$/.test(credential || '')) throw categorizedError('configuration');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT);
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {'Content-Type': 'text/plain;charset=utf-8'},
      body: JSON.stringify({action: 'schoolBoard', credential}),
      credentials: 'omit',
      cache: 'no-store',
      signal: controller.signal
    });
    if (!response.ok) throw categorizedError(response.status === 401 || response.status === 403 ? 'auth' : 'transport');
    const data = await response.json();
    if (data?.ok === false) throw categorizedError(data.category);
    const today = jstDate();
    const clean = cleanBoard(data, today);
    if (!clean) throw categorizedError('parse');
    if (!clean.days.some(day => day.date === today)) throw categorizedError('missing-today');
    return clean;
  } finally {
    clearTimeout(timer);
  }
}

function startBoard() {
  const params = new URLSearchParams(location.search);
  const fixtureMode = params.get('fixture') === '1';
  const fixedDate = params.get('now');
  const endpoint = resolveApi(params.get('target'));
  const cacheKey = endpoint === API_URLS.canary ? `${CACHE_KEY}:${endpoint}` : CACHE_KEY;
  const byId = id => document.getElementById(id);
  const status = byId('status');
  const content = byId('content');
  const legacy = byId('legacy');
  const body = byId('table-body');
  const rows = byId('rows');
  const more = byId('more');
  const nextSchool = byId('next-school');
  for (const id of ['next-event', 'next-dismissal']) {
    const detail = document.createElement('p');
    detail.id = id;
    nextSchool.append(detail);
  }
  let storage;
  try { storage = localStorage; } catch (_) {}
  let displayed;

  function setText(id, value, optional = true) {
    const element = byId(id);
    element.textContent = value || '';
    if (optional) element.hidden = !value;
    return element;
  }

  function makeRow(row) {
    const line = document.createElement('div');
    line.className = ['table-row', row.closed && 'closed', row.compact && 'compact'].filter(Boolean).join(' ');
    line.setAttribute('role', 'row');
    const cells = [
      [row.date, `date-cell ${row.dateClass}`],
      [row.label, row.closed ? 'badge closed' : 'badge', row.season],
      [row.lunch, `cell-text ${row.lunchClass}`],
      [row.event || '—', 'cell-text'],
      [row.schedule, 'cell-text']
    ];
    for (const [text, className, season] of cells) {
      const cell = document.createElement('div');
      cell.setAttribute('role', 'cell');
      const value = document.createElement('span');
      value.className = className;
      value.textContent = text;
      cell.append(value);
      if (season) {
        const detail = document.createElement('span');
        detail.className = 'season';
        detail.textContent = season;
        cell.append(detail);
      }
      line.append(cell);
    }
    return line;
  }

  function render() {
    if (!displayed) return;
    const today = fixtureMode && validDate(fixedDate) ? fixedDate : jstDate();
    const available = body.clientHeight;
    if (!available) return;
    const view = buildView(displayed, today, MAX_DAYS);
    const current = view.today;

    setText('today-date', current.date, false).className = `date-cell ${current.dateClass || ''}`;
    setText('today-label', current.label).classList.toggle('closed', Boolean(current.closed));
    const lunch = setText('today-lunch', current.lunch || '予定データなし');
    lunch.className = `today-lunch ${current.lunchClass || ''}`;
    if (current.lunch && /[・、]/.test(current.lunch)) {
      const dishes = current.lunch.match(/[^・、]+[・、]?|[・、]/g);
      lunch.replaceChildren(...dishes.map(dish => {
        const part = document.createElement('span');
        part.textContent = dish;
        return part;
      }));
    }
    setText('today-event', current.event);
    setText('today-hours', [current.hours, current.dismissal && `下校 ${current.dismissal}`].filter(Boolean).join('　'));
    setText('today-message', current.message);
    nextSchool.hidden = !view.next;
    if (view.next) {
      setText('next-date', view.next.date).className = `date-cell ${view.next.dateClass}`;
      setText('next-lunch', view.next.lunch).className = view.next.lunchClass;
      setText('next-event', view.next.event);
      setText('next-dismissal', view.next.dismissal && `下校 ${view.next.dismissal}`);
    }
    const lines = view.rows.map(makeRow);
    rows.replaceChildren(...lines);
    let visible = lines.length;
    if (rows.getBoundingClientRect().height > available) {
      setText('more', moreDays(1));
      const limit = available - more.getBoundingClientRect().height;
      let height = 0;
      visible = 0;
      for (const line of lines) {
        height += line.getBoundingClientRect().height;
        if (height > limit) break;
        visible++;
      }
      rows.replaceChildren(...lines.slice(0, visible));
    }
    setText('more', moreDays(lines.length - visible));
  }

  function showBoard(data, warning = '') {
    displayed = data;
    legacy.hidden = true;
    legacy.removeAttribute('src');
    byId('board').hidden = false;
    content.hidden = false;
    status.classList.toggle('warning', Boolean(warning));
    const clock = Object.fromEntries(clockFormatter.formatToParts(new Date(data.generatedAt)).map(part => [part.type, part.value]));
    const time = `${Number(clock.hour)}:${clock.minute}`;
    status.textContent = warning ? `${clock.month}月${clock.day}日 ${time} 時点のデータ / ${warning}` : `更新 ${time}`;
    render();
  }

  async function refresh() {
    try {
      let data;
      if (fixtureMode) {
        const response = await fetch('fixture.json', {cache: 'no-store'});
        if (!response.ok) throw categorizedError('fixture');
        data = cleanBoard(await response.json());
        if (!data) throw categorizedError('fixture');
      } else {
        data = await requestBoard(endpoint, storage);
        saveCache(storage, data, cacheKey);
      }
      showBoard(data);
    } catch (error) {
      const cached = !fixtureMode && !isConfigurationFailure(error.category)
        ? loadCache(storage, Date.now(), cacheKey) : null;
      const today = jstDate();
      const last = lastDate(today);
      if (cached?.days.some(day => day.date >= today && day.date <= last)) {
        showBoard(cached, error.category === 'missing-today' ? error.message : '更新失敗');
      } else {
        displayed = null;
        byId('board').hidden = true;
        if (!legacy.hasAttribute('src')) legacy.src = LEGACY_LOOKER_URL;
        legacy.hidden = false;
      }
    }
  }

  new ResizeObserver(render).observe(body);
  refresh();
  if (!fixtureMode) setInterval(refresh, REFRESH_INTERVAL);
}

if (typeof module === 'object' && module.exports) {
  module.exports = {buildView, cleanBoard, loadCache, resolveApi};
} else {
  startBoard();
}
