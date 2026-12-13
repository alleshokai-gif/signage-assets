(function (window) {
  'use strict';

  const {document, SignageHomeBoard, SignageView} = window;
  const {validateSchedule, orderFamilyRows, renderFamilyItems, renderSchools, createRemainingPager,
    familyStaleLabel, updateTime, loadHomeBoard} = SignageHomeBoard;
  const el = id => document.getElementById(id);
  const boardDate = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo', month: 'long', day: 'numeric', weekday: 'short'
  });
  const familyStates = new Map([
    ['not_published', '家族予定は未公開です'],
    ['error', '家族予定の取得に失敗しました'],
    ['unavailable', '家族予定を取得できません']
  ]);
  let pager;

  function render(data, meta) {
    const {date, family, schools} = data;
    const day = el('board-date');
    day.setAttribute('datetime', date);
    day.textContent = boardDate.format(meta.now);

    const state = family?.state ?? 'not_published';
    const rows = ['ok', 'stale'].includes(state) ? orderFamilyRows(family.events) : [];
    const items = renderFamilyItems(rows);
    if (rows.length && family.truncated) {
      items.push(SignageView.h('li', {class: 'event-note'}, '取得上限に達したため、一部の予定は未取得です'));
    }
    const message = el('family-state');
    message.textContent = state === 'stale' ? familyStaleLabel(family)
      : state !== 'ok' ? familyStates.get(state)
      : family.truncated && !rows.length ? '一部の予定は未取得です'
      : rows.length ? '' : '今日の予定はありません';
    message.hidden = !message.textContent;
    message.classList.toggle('sv-warning', state !== 'ok');
    el('family-continuation').hidden = !items.length;

    el('family-update').replaceChildren('家族予定 取得 ', updateTime(family?.fetchedAt));
    el('school-update').replaceChildren('学校の予定 取得（今日分） ', updateTime(schools?.generatedAt));
    const status = el('status');
    status.textContent = meta.warning ? meta.statusText : meta.source === 'fixture' ? 'サンプル' : '';
    status.classList.toggle('sv-warning', meta.warning);
    status.hidden = !status.textContent;

    const schoolLists = renderSchools(el('school-days'), data, meta.now, {bothDays: true});
    el('content').hidden = false;
    pager ||= createRemainingPager(document.querySelector('.sv-board'), el('schedule-body'), el('remaining-page'));
    pager({list: el('family-list'), items}, schoolLists);
  }

  // The schedule-only view validates fewer fields than TOP, so its cache has a separate key.
  loadHomeBoard({cacheKey: 'signage.view.family_schedule.cache.v1', validate: validateSchedule, render});
})(window);
