'use strict';

const API_URLS = Object.freeze({
  production: 'https://script.google.com/macros/s/AKfycbxImsH4sWBlEbYaiEl4X7mUmAsuzr3j8hRJeg7Hlq6fXSQRh79XCGB8PoX7arfbPrnbXQ/exec',
  canary: 'https://script.google.com/macros/s/AKfycbxw8cwcexxphsNzWWEwGpaJfwFe7yAD_ACri5EDhGpDLrEYqmDjhgUYkU2Xki5toyUt_Q/exec'
});
const CREDENTIAL_KEY = 'signage.scoped-key.v1';
const CACHE_KEY = 'signage.school-board.cache.v1';
const CACHE_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
const REFRESH_INTERVAL = 5 * 60 * 1000;
const PAGE_IDLE = 60 * 1000;
const DATE_CHECK_INTERVAL = 30 * 1000;
const TIMEOUT = 10000;
const TIMEZONE = 'Asia/Tokyo';
const MAX_DAYS = 14;
const MISSING_TODAY = '本日分が未作成（元データ更新待ち）';
const UNREGISTERED = 'この端末はサイネージ表示用に登録されていません';
const ERROR_MESSAGES = Object.freeze({
  device_key: UNREGISTERED,
  auth: UNREGISTERED,
  configuration: '端末の保存領域またはサイネージの設定を利用できません。',
  transport: 'サイネージのデータを取得する通信に失敗しました。',
  timeout: 'サイネージのデータ取得がタイムアウトしました。',
  source: 'データ元から情報を取得できませんでした。',
  application: 'サイネージのデータ要求を処理できませんでした。',
  invalid_data: '受け取ったデータを表示できませんでした。',
  fixture: '表示確認用のデータを読み込めませんでした。',
  'missing-today': MISSING_TODAY
});
const TEXT_FIELDS = ['weekday', 'season', 'label', 'event', 'periods', 'dismissal', 'lunch', 'okanMsg'];
const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];
const dateFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit'
});
const clockFormatter = new Intl.DateTimeFormat('ja-JP', {
  timeZone: TIMEZONE, month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit', hourCycle: 'h23'
});
const retryClock = new Intl.DateTimeFormat('ja-JP', {
  timeZone: TIMEZONE, month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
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
  return ['auth', 'configuration', 'device_key'].includes(category);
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
    lunch: day.isSchoolDay ? lunch : day.lunch || '—',
    lunchClass: noLunch ? 'no-lunch' : missingLunch ? 'missing' : '',
    event,
    hours,
    dismissal: day.dismissal,
    schedule: [hours, day.dismissal].filter(Boolean).join(' ') || '—'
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
  return Object.assign(new Error('school_board_failed'), {category});
}

async function requestBoard(endpoint, storage) {
  let credential;
  try { credential = storage.getItem(CREDENTIAL_KEY); }
  catch (_) { throw categorizedError('configuration'); }
  if (!/^sg1_[A-Za-z0-9_-]{43,128}$/.test(credential || '')) throw categorizedError('device_key');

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
    if (data?.ok === false) {
      const category = data.category;
      throw categorizedError(['auth', 'configuration', 'source'].includes(category) ? category : 'application');
    }
    const today = jstDate();
    const clean = cleanBoard(data, today);
    if (!clean) throw categorizedError('invalid_data');
    if (!clean.days.some(day => day.date === today)) throw categorizedError('missing-today');
    return clean;
  } catch (error) {
    if (controller.signal.aborted || error?.name === 'AbortError') throw categorizedError('timeout');
    if (error?.category) throw error;
    throw categorizedError(error?.name === 'SyntaxError' ? 'invalid_data' : 'transport');
  } finally {
    clearTimeout(timer);
  }
}

function startBoard() {
  const params = new URLSearchParams(location.search);
  const fixtureMode = params.get('fixture') === '1';
  const fixedDate = params.get('now');
  const version = params.get('v');
  const build = /^[a-z0-9._-]{1,32}$/i.test(version || '') ? ` ／ Build ${version}` : '';
  const endpoint = resolveApi(params.get('target'));
  const cacheKey = endpoint === API_URLS.canary ? `${CACHE_KEY}:${endpoint}` : CACHE_KEY;
  const byId = id => document.getElementById(id);
  const status = byId('status');
  const board = byId('board');
  const content = byId('content');
  const errorScreen = byId('error-screen');
  const table = byId('table-body');
  const rows = byId('rows');
  const nextSchool = byId('next-school');
  const paging = byId('paging');
  const previousPage = byId('previous-page');
  const nextPage = byId('next-page');
  const showDetails = byId('show-details');
  let storage;
  try { storage = localStorage; } catch (_) {}
  let displayed;
  let allRows = [];
  let pages = [];
  let page = 0;
  let idleTimer;
  let detailPage;
  let renderedDate;
  let measuredSize;
  let nextRefreshAt;

  function displayDate() {
    return fixtureMode && validDate(fixedDate) ? fixedDate : jstDate();
  }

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
    for (const [text, className, detailText] of cells) {
      const cell = document.createElement('div');
      cell.setAttribute('role', 'cell');
      const value = document.createElement('span');
      value.className = className;
      value.textContent = text;
      cell.append(value);
      if (detailText) {
        const detail = document.createElement('span');
        detail.className = 'season';
        detail.textContent = detailText;
        cell.append(detail);
      }
      line.append(cell);
    }
    return line;
  }

  function makeDetail(title) {
    const row = document.createElement('div');
    row.className = 'table-row detail-row';
    row.setAttribute('role', 'row');
    const cell = document.createElement('div');
    cell.setAttribute('role', 'cell');
    cell.setAttribute('aria-colspan', '5');
    const heading = document.createElement('strong');
    heading.className = 'detail-heading';
    heading.textContent = title;
    const text = document.createElement('span');
    text.className = 'cell-text detail-text';
    cell.append(heading, text);
    row.append(cell);
    return {row, text};
  }

  function showPage() {
    rows.replaceChildren(...(pages[page] || []));
    paging.hidden = pages.length <= 1;
    const number = pages.length > 1 ? `${page + 1} / ${pages.length} ページ` : '';
    const indicator = byId('page-number');
    if (indicator.textContent !== number) indicator.textContent = number;
    previousPage.disabled = page === 0;
    nextPage.disabled = page + 1 >= pages.length;
    if (page === 0) clearTimeout(idleTimer);
  }

  function restartIdle() {
    clearTimeout(idleTimer);
    if (page === 0) return;
    idleTimer = setTimeout(() => {
      page = 0;
      showPage();
    }, PAGE_IDLE);
  }

  function goToPage(index) {
    if (!displayed) return;
    if (renderedDate !== displayDate()) {
      render();
      return;
    }
    if (index === undefined || index < 0 || index >= pages.length || index === page) return;
    page = index;
    showPage();
    restartIdle();
  }

  function paginate(force = false) {
    if (!displayed) return;
    const {width, height: available} = table.getBoundingClientRect();
    if (!width || !available) {
      measuredSize = undefined;
      page = 0;
      clearTimeout(idleTimer);
      return;
    }
    const size = `${width}:${available}`;
    if (!force && size === measuredSize) return;
    measuredSize = size;
    pages = [];
    let used = 0;
    let current = [];
    function finishPage() {
      if (current.length) pages.push(current);
      current = [];
      used = 0;
    }
    function addRow(row, height) {
      if (used + height > available) finishPage();
      current.push(row);
      used += height;
    }

    // A wide detail row can hold more than a table cell. Split only if even that row exceeds a page.
    function addDetail(title, value) {
      const chars = Array.from(value);
      let start = 0;
      while (start < chars.length) {
        const {row, text} = makeDetail(title);
        rows.append(row);
        let end = chars.length;
        text.textContent = chars.slice(start, end).join('');
        const measure = () => row.getBoundingClientRect().height;
        if (measure() > available) {
          let first = start + 1;
          let last = end - 1;
          end = first;
          while (first <= last) {
            const middle = Math.floor((first + last) / 2);
            text.textContent = chars.slice(start, middle).join('');
            if (measure() <= available) {
              end = middle;
              first = middle + 1;
            } else {
              last = middle - 1;
            }
          }
          text.textContent = chars.slice(start, end).join('');
        }
        addRow(row, measure());
        start = end;
      }
    }

    rows.replaceChildren(...allRows.map(entry => entry.node));
    for (const {node, day} of allRows) {
      const height = node.getBoundingClientRect().height;
      if (height <= available) {
        addRow(node, height);
      } else {
        const title = [day.date, day.label, day.season].filter(Boolean).join(' ');
        const fields = [day.lunch !== '—' && `献立　${day.lunch}`, day.event && `行事・連絡　${day.event}`,
          day.schedule !== '—' && `授業・下校　${day.schedule}`];
        addDetail(title, fields.filter(Boolean).join('\n') || '—');
      }
    }
    const details = [
      ['today-lunch', '今日の献立'], ['today-event', '今日の行事・連絡'],
      ['next-lunch', '次の登校日の献立'], ['next-event', '次の登校日の行事・連絡']
    ].map(([id, title]) => [byId(id), title]).filter(([node]) => node.scrollHeight > node.clientHeight + 1);
    detailPage = undefined;
    if (details.length) {
      finishPage();
      detailPage = pages.length;
      for (const [node, title] of details) addDetail(title, node.textContent);
    }
    showDetails.hidden = !detailPage;
    finishPage();
    page = Math.min(page, Math.max(0, pages.length - 1));
    showPage();
  }

  function render() {
    if (!displayed) return;
    const today = displayDate();
    renderedDate = today;
    page = 0;
    clearTimeout(idleTimer);
    const view = buildView(displayed, today, MAX_DAYS);
    const current = view.today;

    setText('today-date', current.date, false).className = `date-cell ${current.dateClass || ''}`;
    setText('today-label', current.label).classList.toggle('closed', Boolean(current.closed));
    setText('today-season', current.season);
    const lunch = setText('today-lunch', current.lunch || '予定データなし');
    lunch.className = `today-lunch summary-text ${current.lunchClass || ''}`;
    setText('today-event', current.event);
    setText('today-hours', [current.hours, current.dismissal && `下校 ${current.dismissal}`].filter(Boolean).join('　'));
    nextSchool.hidden = !view.next;
    if (view.next) {
      setText('next-date', view.next.date).className = `date-cell ${view.next.dateClass}`;
      setText('next-kind', [view.next.label, view.next.season].filter(Boolean).join('・'));
      setText('next-lunch', view.next.lunch).className = `summary-text ${view.next.lunchClass}`;
      setText('next-event', view.next.event);
      setText('next-hours', [view.next.hours, view.next.dismissal && `下校 ${view.next.dismissal}`].filter(Boolean).join('　'));
    }
    allRows = view.rows.map(day => ({node: makeRow(day), day}));
    paginate(true);
  }

  function showBoard(data, warning = '') {
    displayed = data;
    errorScreen.hidden = true;
    board.hidden = false;
    content.hidden = false;
    status.classList.toggle('warning', Boolean(warning));
    const clock = Object.fromEntries(clockFormatter.formatToParts(new Date(data.generatedAt)).map(part => [part.type, part.value]));
    const time = `${Number(clock.hour)}:${clock.minute}`;
    status.textContent = (warning ? `${clock.month}月${clock.day}日 ${time} 時点のデータ / ${warning}`
      : fixtureMode ? '検証データ' : `更新 ${time}`) + build;
    render();
  }

  function showError(category) {
    displayed = null;
    clearTimeout(idleTimer);
    board.hidden = true;
    setText('error-message', ERROR_MESSAGES[category], false);
    setText('error-code', `理由コード ${category}`, false);
    const needsRegistration = category === 'auth' || category === 'device_key';
    byId('registration').hidden = !needsRegistration;
    byId('error-retry').hidden = needsRegistration || nextRefreshAt === undefined;
    if (!byId('error-retry').hidden) {
      const retry = new Date(nextRefreshAt);
      setText('retry-time', `${retryClock.format(retry)}（日本時間）`, false).dateTime = retry.toISOString();
    }
    errorScreen.hidden = false;
  }

  async function refresh() {
    try {
      let data;
      if (fixtureMode) {
        const response = await fetch('fixture.json', {cache: 'no-store'})
          .catch(() => { throw categorizedError('fixture'); });
        if (!response.ok) throw categorizedError('fixture');
        data = cleanBoard(await response.json());
        if (!data) throw categorizedError('fixture');
      } else {
        data = await requestBoard(endpoint, storage);
        saveCache(storage, data, cacheKey);
      }
      showBoard(data);
    } catch (error) {
      const category = Object.prototype.hasOwnProperty.call(ERROR_MESSAGES, error?.category)
        ? error.category : 'invalid_data';
      const cached = !fixtureMode && !isConfigurationFailure(category)
        ? loadCache(storage, Date.now(), cacheKey) : null;
      const today = jstDate();
      const last = lastDate(today);
      if (cached?.days.some(day => day.date >= today && day.date <= last)) {
        showBoard(cached, category === 'missing-today' ? MISSING_TODAY : '更新失敗');
      } else {
        showError(category);
      }
    }
  }

  new ResizeObserver(() => paginate()).observe(table);
  previousPage.addEventListener('click', () => goToPage(page - 1));
  nextPage.addEventListener('click', () => goToPage(page + 1));
  showDetails.addEventListener('click', () => goToPage(detailPage));
  document.addEventListener('pointerdown', restartIdle);
  document.addEventListener('keydown', restartIdle);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') render();
  });
  if (!fixtureMode) {
    setInterval(() => {
      if (displayed && renderedDate !== displayDate()) render();
    }, DATE_CHECK_INTERVAL);
    nextRefreshAt = Date.now() + REFRESH_INTERVAL;
    setInterval(() => {
      nextRefreshAt = Date.now() + REFRESH_INTERVAL;
      refresh();
    }, REFRESH_INTERVAL);
  }
  refresh();
}

if (typeof module === 'object' && module.exports) {
  module.exports = {buildView, cleanBoard, loadCache, resolveApi};
} else {
  startBoard();
}
