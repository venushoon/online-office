/**
 * 온라인교무실 동기화 코드
 *
 * 새 Apps Script 프로젝트(온라인교무실 동기화 전용)에 이 파일 전체를 붙여넣으세요.
 * 기존 아침 불러오기 프로젝트는 건드리지 않습니다.
 * - 웍스 일정 → Firestore events 컬렉션
 * - 공유드라이브 상위 폴더 목록(4개) → Firestore driveFolders 컬렉션
 *   (대시보드에서 관리자가 이름·링크를 고친 폴더는 manual 표시가 붙어 동기화가 덮지 않습니다)
 * - 날씨·대기질·오늘 급식(공공데이터) → Firestore publicData/today
 * - 마지막 동기화 시각 → Firestore meta/sync
 *
 * 준비 (자세한 순서는 apps-script/README.md):
 * 1. 스크립트 속성(Script Properties)에 FIREBASE_PROJECT_ID 등록
 *    (선택) DRIVE_FOLDER_ID: 상위 폴더 목록을 읽을 공유드라이브 폴더 ID
 *    (선택) 공공데이터 키: DATA_GO_KR_SERVICE_KEY(기상청·에어코리아 공용),
 *           NEIS_API_KEY(급식). 따로 쓰면 KMA_SERVICE_KEY / AIRKOREA_SERVICE_KEY.
 *           키는 스크립트 속성에만 두고 코드·대시보드 설정에 넣지 않습니다.
 *           지역·격자·학교 코드는 대시보드 설정(settings/app의 publicData)을 읽고,
 *           없으면 WEATHER_NX / WEATHER_NY / UV_AREA_NO / AIR_SIDO_NAME /
 *           NEIS_OFFICE_CODE / NEIS_SCHOOL_CODE 속성을 씁니다.
 * 2. appsscript.json에 oauthScopes 추가 (datastore, drive)
 * 3. OAuth2 라이브러리 추가 + authorizeWorks 실행해 웍스 인증
 * 4. installSyncTriggers()를 한 번 실행해 시간 트리거 설치
 *
 * 비밀값(CLIENT_SECRET 등)은 이 파일에 넣지 말고 스크립트 속성에만 두세요.
 * 속성: CLIENT_ID, CLIENT_SECRET, TARGET_CALENDAR_ID, FIREBASE_PROJECT_ID
 */

// ------------------------------------------------------------------
// 1) 네이버웍스 캘린더 불러오기 (OAuth2 라이브러리 필요)
// ------------------------------------------------------------------

const WORKS_BASE = 'https://www.worksapis.com/v1.0';
const OAUTH_SERVICE = 'NAVER_WORKS_USER';

function getOAuthService() {
  const prop = PropertiesService.getScriptProperties();
  const clientId = prop.getProperty('CLIENT_ID');
  const clientSecret = prop.getProperty('CLIENT_SECRET');
  if (!clientId || !clientSecret) throw new Error('Script Properties에 CLIENT_ID / CLIENT_SECRET를 먼저 저장하세요.');
  return OAuth2.createService(OAUTH_SERVICE)
    .setAuthorizationBaseUrl('https://auth.worksmobile.com/oauth2/v2.0/authorize')
    .setTokenUrl('https://auth.worksmobile.com/oauth2/v2.0/token')
    .setClientId(clientId)
    .setClientSecret(clientSecret)
    .setCallbackFunction('authCallback')
    .setScope('calendar')
    .setParam('response_type', 'code')
    .setParam('access_type', 'offline')
    .setParam('prompt', 'consent')
    .setPropertyStore(PropertiesService.getScriptProperties());
}

function authorizeWorks() {
  const service = getOAuthService();
  if (service.hasAccess()) { Logger.log('이미 웍스 인증이 완료됐습니다.'); return; }
  Logger.log('아래 주소를 브라우저에서 열어 웍스 인증을 완료하세요:\n' + service.getAuthorizationUrl());
}

function authCallback(request) {
  const service = getOAuthService();
  const ok = service.handleCallback(request);
  return HtmlService.createHtmlOutput(ok ? '웍스 인증 완료. 이 창을 닫고 Apps Script로 돌아가세요.' : '웍스 인증 실패. 다시 시도하세요.');
}

function resetWorksAuth() { getOAuthService().reset(); }

function fetchWorksEvents_() {
  const service = getOAuthService();
  if (!service.hasAccess()) throw new Error('웍스 인증이 없습니다. authorizeWorks를 실행해 실행 로그의 주소로 인증하세요.');
  const calendarId = PropertiesService.getScriptProperties().getProperty('TARGET_CALENDAR_ID');
  if (!calendarId) throw new Error('Script Properties에 TARGET_CALENDAR_ID를 먼저 저장하세요.');
  const components = [];
  const start = new Date(); start.setDate(start.getDate() - 7);
  // 웍스 API는 한 번에 최대 31일이라 30일씩 나눠 조회 (지난 7일~앞으로 60일)
  for (let offset = 0; offset < 68; offset += 30) {
    const from = new Date(start); from.setDate(from.getDate() + offset);
    const until = new Date(from); until.setDate(until.getDate() + Math.min(30, 68 - offset));
    const fromISO = Utilities.formatDate(from, 'Asia/Seoul', "yyyy-MM-dd'T'00:00:00+09:00");
    const untilISO = Utilities.formatDate(until, 'Asia/Seoul', "yyyy-MM-dd'T'00:00:00+09:00");
    const url = WORKS_BASE + '/users/me/calendars/' + encodeURIComponent(calendarId) +
      '/events?fromDateTime=' + encodeURIComponent(fromISO) + '&untilDateTime=' + encodeURIComponent(untilISO);
    const res = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + service.getAccessToken() }, muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) throw new Error('웍스 일정 조회 실패 (' + res.getResponseCode() + '): ' + res.getContentText().slice(0, 300));
    const data = JSON.parse(res.getContentText());
    (data.events || []).forEach(function (item) {
      (item.eventComponents || []).forEach(function (ev) { components.push(ev); });
    });
  }
  const first = Utilities.formatDate(start, 'Asia/Seoul', 'yyyy-MM-dd');
  return expandEvents_(components, first, addDaysISO_(first, 67));
}

/**
 * 일정 목록을 [{ date, title }]로 바꾼다. first~last는 동기화 기간.
 * 웍스는 반복 일정을 날짜별로 주지 않고 규칙(recurrence)이 붙은 원본과,
 * 따로 고친 날(recurringEventId)을 함께 주므로 여기서 펼친다.
 */
function expandEvents_(components, first, last) {
  const out = [], seen = {};
  const add = function (from, to, title) {
    for (let date = from < first ? first : from; date <= to; date = addDaysISO_(date, 1)) {
      const key = date + '|' + title;
      if (!seen[key]) { seen[key] = true; out.push({ date: date, title: title }); }
    }
  };
  // 조회 구간이 겹치면 같은 일정이 두 번 온다. 같은 eventId끼리 묶어 한 번만 펼친다
  const masters = {}, changed = {}, done = {};
  components.forEach(function (ev) {
    if (!ev.start) return;
    const id = ev.eventId || (ev.summary + '|' + JSON.stringify(ev.start));
    const key = id + '|' + (ev.recurringEventId || '') + '|' + JSON.stringify(ev.start);
    if (done[key]) return;
    done[key] = true;
    if (ev.recurringEventId) {
      const original = icalTime_(ev.recurringEventId);
      if (original) (changed[id] = changed[id] || {})[original.date] = true;
    }
    if (ev.recurrence && ev.recurrence.length) (masters[id] = masters[id] || []).push(ev);
  });
  components.forEach(function (ev) {
    const title = String(ev.summary || '').trim();
    if (!title || !ev.start) return;
    const startDate = String(ev.start.date || ev.start.dateTime || '').slice(0, 10);
    if (!startDate) return;
    // 여러 날 행사면 날짜마다 표시 (종일 행사의 종료일, 자정에 끝나는 날은 제외)
    let endDate = startDate;
    if (ev.end && ev.end.date) endDate = addDaysISO_(ev.end.date, -1);
    else if (ev.end && ev.end.dateTime) {
      const end = String(ev.end.dateTime);
      endDate = end.slice(0, 10);
      if (end.slice(11, 16) === '00:00' && endDate > startDate) endDate = addDaysISO_(endDate, -1);
    }
    if (endDate < startDate) endDate = startDate;
    const id = ev.eventId || (ev.summary + '|' + JSON.stringify(ev.start));
    // 원본이 하나일 때만 펼친다 (웍스가 이미 날짜별로 나눠 줬다면 그대로 쓴다)
    if (!ev.recurrence || !ev.recurrence.length || masters[id].length > 1) { add(startDate, endDate, title); return; }
    const length = daysBetween_(startDate, endDate);
    const time = ev.start.dateTime ? String(ev.start.dateTime).slice(11, 16).replace(':', '') : '';
    let dates = recurrenceDates_(ev.recurrence, startDate, time, addDaysISO_(first, -length), last);
    if (!dates) {
      Logger.log('지원하지 않는 반복 규칙이라 첫 날짜만 표시: ' + title + ' ' + ev.recurrence.join(' '));
      add(startDate, endDate, title);
      return;
    }
    dates = dates.filter(function (date) { return !(changed[id] && changed[id][date]); });
    Logger.log('반복 일정 ‘' + title + '’ → 이번 기간 ' + dates.length + '회 (' + ev.recurrence.join(' ') + ')');
    dates.forEach(function (date) {
      const to = addDaysISO_(date, length);
      add(date, to < last ? to : last, title);
    });
  });
  return out;
}

function isoDay_(iso) { return Math.round(Date.parse(iso + 'T00:00:00Z') / 86400000); }
function dayISO_(day) { return new Date(day * 86400000).toISOString().slice(0, 10); }
function addDaysISO_(iso, n) { return dayISO_(isoDay_(iso) + n); }
function daysBetween_(a, b) { return isoDay_(b) - isoDay_(a); }

/** '20261225T080000', 'TZID=Asia/Seoul:20261225T080000', '...Z' 등을 서울 기준 { date, time }으로 */
function icalTime_(text) {
  const m = String(text).trim().match(/(\d{4})-?(\d{2})-?(\d{2})(?:T(\d{2}):?(\d{2})(?::?\d{2})?(Z)?)?$/);
  if (!m) return null;
  if (!m[6]) return { date: m[1] + '-' + m[2] + '-' + m[3], time: m[4] ? m[4] + m[5] : '' };
  const kst = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] + 9, +m[5])).toISOString();
  return { date: kst.slice(0, 10), time: kst.slice(11, 13) + kst.slice(14, 16) };
}

/** 반복 규칙에서 from~last 사이의 시작 날짜 목록. 해석할 수 없는 규칙이면 null */
function recurrenceDates_(lines, startDate, startTime, from, last) {
  const WEEK = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
  let rule = null;
  const excluded = {}, extra = [];
  for (let i = 0; i < lines.length; i++) {
    const line = String(lines[i]).trim();
    const colon = line.indexOf(':');
    const name = line.slice(0, colon).split(';')[0].toUpperCase();
    const value = line.slice(colon + 1);
    if (name === 'RRULE') {
      if (rule) return null;
      rule = {};
      value.split(';').forEach(function (part) {
        const pair = part.split('=');
        if (pair[0]) rule[pair[0].toUpperCase()] = String(pair[1] || '').toUpperCase();
      });
    } else if (name === 'EXDATE' || name === 'RDATE') {
      value.split(',').forEach(function (v) {
        const t = icalTime_(v);
        if (!t) return;
        if (name === 'EXDATE') excluded[t.date] = true; else extra.push(t.date);
      });
    }
  }
  if (!rule) return null;
  const known = ['FREQ', 'INTERVAL', 'COUNT', 'UNTIL', 'BYDAY', 'BYMONTHDAY', 'BYMONTH', 'BYSETPOS', 'WKST'];
  if (Object.keys(rule).some(function (k) { return known.indexOf(k) < 0; })) return null;
  const freq = rule.FREQ;
  if (['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].indexOf(freq) < 0) return null;
  const interval = Number(rule.INTERVAL || 1);
  const count = rule.COUNT ? Number(rule.COUNT) : Infinity;
  const until = rule.UNTIL ? icalTime_(rule.UNTIL) : null;
  if (!(interval >= 1) || (rule.UNTIL && !until)) return null;
  const list = function (key) { return rule[key] ? rule[key].split(',') : []; };
  const byDay = [];
  for (let i = 0; i < list('BYDAY').length; i++) {
    const m = list('BYDAY')[i].match(/^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/);
    if (!m) return null;
    byDay.push({ nth: m[1] ? Number(m[1]) : 0, dow: WEEK.indexOf(m[2]) });
  }
  const byMonthDay = list('BYMONTHDAY').map(Number);
  const byMonth = list('BYMONTH').map(Number);
  const bySetPos = list('BYSETPOS').map(Number);
  if (bySetPos.length && freq !== 'MONTHLY' && freq !== 'YEARLY') return null;
  if (freq === 'YEARLY' && byDay.length && !byMonth.length) return null;
  if ((freq === 'DAILY' || freq === 'WEEKLY') && byDay.some(function (d) { return d.nth; })) return null;

  const parts = function (day) {
    const d = new Date(day * 86400000);
    return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), dow: d.getUTCDay() };
  };
  const startDay = isoDay_(startDate), lastDay = isoDay_(last);
  const s = parts(startDay);

  // 한 달 안에서 규칙에 맞는 날
  const inMonth = function (y, m) {
    const head = Date.UTC(y, m - 1, 1) / 86400000;
    const size = new Date(Date.UTC(y, m, 0)).getUTCDate();
    let days = [];
    for (let d = 1; d <= size; d++) {
      const dow = parts(head + d - 1).dow;
      if (byMonthDay.length && !byMonthDay.some(function (n) { return n > 0 ? n === d : size + n + 1 === d; })) continue;
      if (byDay.length && !byDay.some(function (w) {
        if (w.dow !== dow) return false;
        if (!w.nth) return true;
        return w.nth > 0 ? Math.ceil(d / 7) === w.nth : Math.floor((size - d) / 7) + 1 === -w.nth;
      })) continue;
      if (!byMonthDay.length && !byDay.length && d !== s.d) continue;
      days.push(head + d - 1);
    }
    if (bySetPos.length) {
      days = days.filter(function (day, i) {
        return bySetPos.indexOf(i + 1) >= 0 || bySetPos.indexOf(i - days.length) >= 0;
      });
    }
    return days;
  };

  // k번째 주기(일·주·달·해)의 { 시작일, 후보 날짜 }
  const wkst = Math.max(0, WEEK.indexOf(rule.WKST || 'MO'));
  const period = function (k) {
    if (freq === 'DAILY') {
      const day = startDay + k * interval, p = parts(day);
      const ok = (!byDay.length || byDay.some(function (w) { return w.dow === p.dow; }))
        && (!byMonth.length || byMonth.indexOf(p.m) >= 0)
        && (!byMonthDay.length || byMonthDay.indexOf(p.d) >= 0);
      return { head: day, days: ok ? [day] : [] };
    }
    if (freq === 'WEEKLY') {
      const head = startDay - ((s.dow - wkst + 7) % 7) + 7 * interval * k;
      const dows = byDay.length ? byDay.map(function (w) { return w.dow; }) : [s.dow];
      const days = dows.map(function (dow) { return head + ((dow - wkst + 7) % 7); })
        .sort(function (a, b) { return a - b; })
        .filter(function (day) { return !byMonth.length || byMonth.indexOf(parts(day).m) >= 0; });
      return { head: head, days: days };
    }
    if (freq === 'MONTHLY') {
      const index = s.y * 12 + (s.m - 1) + k * interval;
      const y = Math.floor(index / 12), m = (index % 12) + 1;
      return { head: Date.UTC(y, m - 1, 1) / 86400000, days: !byMonth.length || byMonth.indexOf(m) >= 0 ? inMonth(y, m) : [] };
    }
    const y = s.y + k * interval;
    const months = byMonth.length ? byMonth.slice().sort(function (a, b) { return a - b; }) : [s.m];
    let days = [];
    months.forEach(function (m) { days = days.concat(inMonth(y, m)); });
    return { head: Date.UTC(y, 0, 1) / 86400000, days: days };
  };

  const result = {};
  let made = 0;
  const take = function (day) {
    const date = dayISO_(day);
    if (made >= count) return false;
    if (until && (date > until.date || (date === until.date && until.time && startTime > until.time))) return false;
    made++; // 뺀 날도 횟수에는 들어간다
    if (date >= from && day <= lastDay && !excluded[date]) result[date] = true;
    return true;
  };
  take(startDay); // 시작일은 항상 첫 번째
  for (let k = 0, more = true; more && k < 40000; k++) {
    const p = period(k);
    if (p.head > lastDay) break;
    for (let i = 0; i < p.days.length && more; i++) {
      if (p.days[i] > startDay) more = take(p.days[i]);
    }
  }
  extra.forEach(function (date) { if (date >= from && date <= last && !excluded[date]) result[date] = true; });
  return Object.keys(result).sort();
}

/** 아침 불러오기 + 동기화를 한 번에 실행 (트리거가 이 함수를 부릅니다) */
function syncAllToDashboard(e) {
  // 시간 트리거로 불렸을 때는 근무 시간(7~18시)에만 동기화
  if (e) {
    var hour = Number(Utilities.formatDate(new Date(), 'Asia/Seoul', 'H'));
    if (hour < 7 || hour > 18) return;
  }
  // 하나가 실패해도 나머지는 계속한다. 마지막 동기화 시각은 행사 동기화가 성공했을 때만 갱신.
  var errors = [];
  var step = function (name, fn) {
    try { fn(); }
    catch (err) { errors.push(name + ' 실패: ' + maskKeys_(err.message)); Logger.log(errors[errors.length - 1]); }
  };
  step('행사 동기화', function () {
    syncEventsToFirestore(fetchWorksEvents_());
    writeSyncMeta_();
  });
  step('폴더 동기화', syncDriveFoldersToFirestore);
  step('공공데이터 동기화', syncPublicDataToFirestore);
  // 실행 기록에 '실패'로 남겨 알아챌 수 있게 함
  if (errors.length) throw new Error(errors.join(' / '));
}

// ------------------------------------------------------------------
// 2) Firestore 쓰기 (REST API, 스크립트 소유자 OAuth 토큰 사용)
//    Firebase 프로젝트와 스크립트 소유 계정이 같은 학교 계정이어야 합니다.
// ------------------------------------------------------------------

function syncEventsToFirestore(events) {
  var cutoff = Utilities.formatDate(
    new Date(Date.now() - 7 * 24 * 60 * 60 * 1000), 'Asia/Seoul', 'yyyy-MM-dd');
  var existing = firestoreIdsSince_('events', 'date', cutoff);
  // 웍스가 일시적으로 빈 목록을 주면 행사가 통째로 사라지므로 지우지 않는다
  if (!events.length && existing.length >= 3) {
    throw new Error('웍스에서 일정이 0건으로 와서 기존 행사 ' + existing.length + '건을 지우지 않았어요.');
  }
  var have = {};
  existing.forEach(function (id) { have[id] = true; });
  var keepIds = {};
  events.forEach(function (ev) {
    if (!ev.date || !ev.title) return;
    var id = eventDocId_(ev);
    keepIds[id] = true;
    // 문서 ID가 날짜+제목이라 이미 있으면 내용이 같다. 새 것만 쓴다
    if (have[id]) return;
    firestorePatch_('events/' + id, {
      date: ev.date,
      title: ev.title,
      source: 'naver-works',
    });
  });
  // 이번 동기화에 없는 최근 행사는 삭제 (취소·변경 반영)
  existing.forEach(function (id) {
    if (!keepIds[id]) firestoreDelete_('events/' + id);
  });
}

function syncDriveFoldersToFirestore() {
  var folderId = PropertiesService.getScriptProperties().getProperty('DRIVE_FOLDER_ID');
  if (!folderId) return; // 폴더를 정하지 않았으면 건너뜀
  if (foldersManagedByAdmin_()) {
    Logger.log('설정에서 폴더를 직접 관리하고 있어 자동 가져오기를 건너뜀');
    return;
  }

  // 공유드라이브 상위 폴더 중 앞의 4개만 대시보드에 표시
  var parent = DriveApp.getFolderById(folderId);
  var folders = [];
  var it = parent.getFolders();
  while (it.hasNext()) {
    var f = it.next();
    folders.push({ id: f.getId(), name: f.getName(), url: f.getUrl() });
  }
  folders.sort(function (a, b) { return a.name.localeCompare(b.name, 'ko'); });
  folders = folders.slice(0, 4);

  // 관리자가 설정에서 고친 폴더(manual='true')는 이름·링크·순서를 유지
  var existing = {};
  firestoreListIds_('driveFolders').forEach(function (doc) { existing[doc.id] = doc.fields; });

  var keepIds = {};
  folders.forEach(function (folder, index) {
    keepIds[folder.id] = true;
    var prev = existing[folder.id];
    if (prev && prev.manual === 'true') {
      firestorePatch_('driveFolders/' + folder.id, {
        name: prev.name || folder.name,
        url: prev.url || folder.url,
        order: prev.order || String(index + 1),
        manual: 'true',
        source: 'apps-script',
      });
    } else {
      firestorePatch_('driveFolders/' + folder.id, {
        name: folder.name,
        url: folder.url,
        order: String(index + 1),
        manual: '',
        source: 'apps-script',
      });
    }
  });
  // 동기화 대상에서 빠진 폴더는 삭제하되, 관리자가 직접 추가한 폴더(manual)는 남김
  Object.keys(existing).forEach(function (id) {
    if (!keepIds[id] && existing[id].manual !== 'true') {
      firestoreDelete_('driveFolders/' + id);
    }
  });
}

/** 설정(settings/app)의 foldersManual. 읽지 못하면 오류를 내서 폴더를 건드리지 않는다 */
function foldersManagedByAdmin_() {
  try {
    var fields = firestoreFetch_('get', 'settings/app', null).fields || {};
    return Boolean(fields.foldersManual && fields.foldersManual.booleanValue);
  } catch (err) {
    if (String(err.message).indexOf('(404)') >= 0) return false; // 설정을 아직 저장한 적 없음
    throw err;
  }
}

function writeSyncMeta_() {
  firestorePatch_('meta/sync', {
    lastSyncAt: Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm'),
  });
}

// ------------------------------------------------------------------
// 3) 시간 트리거 설치 (한 번만 실행)
//    아침 7시 + 평일 근무 시간 1시간 간격
// ------------------------------------------------------------------

function installSyncTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (trigger.getHandlerFunction() === 'syncAllToDashboard') {
      ScriptApp.deleteTrigger(trigger);
    }
  });
  // 매일 아침 7시
  ScriptApp.newTrigger('syncAllToDashboard')
    .timeBased().atHour(7).nearMinute(0).everyDays(1).create();
  // 1시간 간격 (함수 안에서 7~18시만 실제로 동기화)
  ScriptApp.newTrigger('syncAllToDashboard')
    .timeBased().everyHours(1).create();
}

// ------------------------------------------------------------------
// 내부 도우미
// ------------------------------------------------------------------

function firestoreBaseUrl_() {
  var projectId = PropertiesService.getScriptProperties().getProperty('FIREBASE_PROJECT_ID');
  if (!projectId) throw new Error('스크립트 속성에 FIREBASE_PROJECT_ID를 등록해 주세요.');
  return 'https://firestore.googleapis.com/v1/projects/' + projectId +
    '/databases/(default)/documents/';
}

function firestoreFetch_(method, path, payload) {
  var options = {
    method: method,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true,
  };
  if (payload) {
    options.contentType = 'application/json';
    options.payload = JSON.stringify(payload);
  }
  var res = UrlFetchApp.fetch(firestoreBaseUrl_() + path, options);
  var code = res.getResponseCode();
  if (code < 200 || code >= 300) {
    throw new Error('Firestore ' + method + ' ' + path + ' 실패 (' + code + '): ' + res.getContentText());
  }
  return res.getContentText() ? JSON.parse(res.getContentText()) : {};
}

function firestorePatch_(path, obj) {
  firestoreFetch_('patch', path, { fields: toFirestoreFields_(obj) });
}

function firestoreDelete_(path) {
  firestoreFetch_('delete', path, null);
}

/** field 값이 from 이상인 문서 ID 목록. 지난 자료가 쌓여도 최근 것만 읽는다 */
function firestoreIdsSince_(collection, field, from) {
  var url = firestoreBaseUrl_().replace(/\/$/, '') + ':runQuery';
  var res = UrlFetchApp.fetch(url, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    payload: JSON.stringify({ structuredQuery: {
      from: [{ collectionId: collection }],
      select: { fields: [{ fieldPath: field }] },
      where: { fieldFilter: { field: { fieldPath: field }, op: 'GREATER_THAN_OR_EQUAL', value: { stringValue: from } } },
    } }),
  });
  if (res.getResponseCode() !== 200) {
    throw new Error('Firestore 조회 실패 (' + res.getResponseCode() + '): ' + res.getContentText().slice(0, 300));
  }
  return JSON.parse(res.getContentText())
    .filter(function (row) { return row.document; })
    .map(function (row) { return row.document.name.split('/').pop(); });
}

/** 컬렉션 문서 목록을 [{ id, fields: {키: 문자열값} }] 형태로 반환 (최대 300개) */
function firestoreListIds_(collection) {
  var data = firestoreFetch_('get', collection + '?pageSize=300', null);
  return (data.documents || []).map(function (doc) {
    var fields = {};
    Object.keys(doc.fields || {}).forEach(function (key) {
      fields[key] = doc.fields[key].stringValue || '';
    });
    return { id: doc.name.split('/').pop(), fields: fields };
  });
}

function toFirestoreValue_(value) {
  if (value == null) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    return Number.isInteger(value)
      ? { integerValue: String(value) }
      : { doubleValue: value };
  }
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map(toFirestoreValue_) } };
  }
  if (typeof value === 'object') {
    return { mapValue: { fields: toFirestoreFields_(value) } };
  }
  return { stringValue: String(value) };
}

/** 객체를 Firestore REST 형식으로 변환 (문자열·숫자·배열·하위 객체 지원) */
function toFirestoreFields_(obj) {
  var fields = {};
  Object.keys(obj).forEach(function (key) {
    fields[key] = toFirestoreValue_(obj[key]);
  });
  return fields;
}

function fromFirestoreValue_(value) {
  if (!value) return null;
  if ('stringValue' in value) return value.stringValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return value.doubleValue;
  if ('booleanValue' in value) return value.booleanValue;
  if ('arrayValue' in value) {
    return (value.arrayValue.values || []).map(fromFirestoreValue_);
  }
  if ('mapValue' in value) {
    var out = {};
    var fields = value.mapValue.fields || {};
    Object.keys(fields).forEach(function (key) { out[key] = fromFirestoreValue_(fields[key]); });
    return out;
  }
  return null;
}

/** 문서 하나를 일반 객체로 읽기 (없으면 null) */
function firestoreGetDoc_(path) {
  try {
    var data = firestoreFetch_('get', path, null);
    var out = {};
    Object.keys(data.fields || {}).forEach(function (key) {
      out[key] = fromFirestoreValue_(data.fields[key]);
    });
    return out;
  } catch (err) {
    return null;
  }
}

/** 날짜+제목으로 일정 문서 ID를 고정 (중복 생성 방지) */
function eventDocId_(ev) {
  var raw = ev.date + '|' + ev.title;
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, raw);
  return ev.date + '-' + digest.map(function (b) {
    return ('0' + (b & 0xff).toString(16)).slice(-2);
  }).join('').slice(0, 16);
}

// ------------------------------------------------------------------
// 4) 공공데이터: 날씨(기상청) · 대기질(에어코리아) · 급식(나이스)
//    키는 스크립트 속성에만 둡니다. 대시보드 설정에는 키 입력칸이 없습니다.
//    결과는 publicData/today 문서에 쓰고 대시보드는 읽기만 합니다.
// ------------------------------------------------------------------

function syncPublicDataToFirestore() {
  var props = PropertiesService.getScriptProperties();
  var settings = firestoreGetDoc_('settings/app') || {};
  var cfg = settings.publicData || {};
  var today = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd');
  var result = {
    date: today,
    updatedAt: Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm'),
  };
  var dataGoKrKey = props.getProperty('DATA_GO_KR_SERVICE_KEY') || '';
  // 조회가 실패하면 오늘 앞서 받은 값을 그대로 둔다 (한 번 실패로 칸이 사라지지 않게)
  var saved = firestoreGetDoc_('publicData/today');
  var prev = saved && saved.date === today ? saved : {};
  var load = function (key, label, fn) {
    try { result[key] = fn(); Logger.log(label + ' 정상'); }
    catch (err) {
      if (prev[key]) result[key] = prev[key];
      Logger.log(label + ' 불러오기 실패' + (prev[key] ? '(앞서 받은 값 유지)' : '') + ': ' + maskKeys_(err.message));
    }
  };

  // 날씨: 기상청 단기예보/초단기실황 (격자는 설정 우선, 없으면 스크립트 속성)
  var nx = cfg.gridX || props.getProperty('WEATHER_NX');
  var ny = cfg.gridY || props.getProperty('WEATHER_NY');
  var kmaKey = props.getProperty('KMA_SERVICE_KEY') || dataGoKrKey;
  var uvAreaNo = cfg.uvAreaNo || props.getProperty('UV_AREA_NO');
  if (cfg.showWeather !== false && kmaKey && nx && ny) {
    load('weather', '날씨', function () { return fetchKmaWeather_(kmaKey, nx, ny, uvAreaNo); });
  } else Logger.log('날씨 건너뜀: 설정에서 껐거나 키·격자 값이 없음');

  // 대기질: 에어코리아 시도별 실시간 (지역명은 설정 우선)
  var sido = cfg.regionName || props.getProperty('AIR_SIDO_NAME');
  var airKey = props.getProperty('AIRKOREA_SERVICE_KEY') || dataGoKrKey;
  if (cfg.showAir !== false && airKey && sido) {
    load('air', '대기질', function () { return fetchAirKorea_(airKey, sido); });
  } else Logger.log('대기질 건너뜀: 설정에서 껐거나 키·지역명이 없음');

  // 급식: 나이스 급식식단정보 (학교 코드는 설정 우선)
  var officeCode = cfg.educationOfficeCode || props.getProperty('NEIS_OFFICE_CODE');
  var schoolCode = cfg.schoolCode || props.getProperty('NEIS_SCHOOL_CODE');
  var neisKey = props.getProperty('NEIS_API_KEY');
  if (cfg.showMeal !== false && neisKey && officeCode && schoolCode) {
    load('meal', '급식', function () { return fetchNeisMeal_(neisKey, officeCode, schoolCode, today); });
  } else Logger.log('급식 건너뜀: 설정에서 껐거나 키·학교 코드가 없음');

  firestorePatch_('publicData/today', result);
}

/** 오류 문구에 섞인 인증키를 가린다 (실행 기록을 공유해도 키가 드러나지 않게) */
function maskKeys_(text) {
  return String(text).replace(/((?:serviceKey|KEY|key)=)[^&\s]+/g, '$1***');
}

/** JSON 조회. 공공데이터 서버가 가끔 끊겨서 한 번 더 시도한다 */
function fetchJson_(url) {
  var lastError;
  for (var attempt = 0; attempt < 2; attempt++) {
    if (attempt) Utilities.sleep(1500);
    try {
      var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
      var code = res.getResponseCode();
      var text = res.getContentText();
      if (code < 200 || code >= 300) throw new Error('HTTP ' + code + ': ' + text.slice(0, 200));
      // 키 오류 등은 200이어도 XML로 온다. 원인을 알 수 있게 앞부분을 남김
      try { return JSON.parse(text); }
      catch (e) { throw new Error('JSON이 아닌 응답: ' + text.slice(0, 300)); }
    } catch (err) { lastError = err; }
  }
  throw lastError;
}

function kmaItems_(json) {
  var body = json && json.response && json.response.body;
  var item = body && body.items && body.items.item;
  if (!item) return [];
  return Array.isArray(item) ? item : [item];
}

function fetchKmaWeather_(serviceKey, nx, ny, uvAreaNo) {
  var base = 'https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0/';
  var key = encodeURIComponent(serviceKey);
  var now = new Date();

  // 초단기실황: 매시 정시 자료가 40분쯤 뒤에 나옵니다
  var ncstTime = new Date(now.getTime() - 45 * 60 * 1000);
  var ncst = fetchJson_(base + 'getUltraSrtNcst?serviceKey=' + key +
    '&numOfRows=100&pageNo=1&dataType=JSON' +
    '&base_date=' + Utilities.formatDate(ncstTime, 'Asia/Seoul', 'yyyyMMdd') +
    '&base_time=' + Utilities.formatDate(ncstTime, 'Asia/Seoul', 'HH') + '00' +
    '&nx=' + nx + '&ny=' + ny);
  var obs = {};
  kmaItems_(ncst).forEach(function (it) { obs[it.category] = it.obsrValue; });

  // 단기예보: 하늘상태·강수확률·최저/최고 기온 (발표 시각 02·05·08·11·14·17·20·23시)
  var fcstBase = new Date(now.getTime() - 15 * 60 * 1000);
  var hour = Number(Utilities.formatDate(fcstBase, 'Asia/Seoul', 'H'));
  var baseHours = [23, 20, 17, 14, 11, 8, 5, 2];
  var baseHour = baseHours.filter(function (h) { return h <= hour; })[0];
  if (baseHour == null) {
    fcstBase = new Date(fcstBase.getTime() - 24 * 60 * 60 * 1000);
    baseHour = 23;
  }
  var fcst = fetchJson_(base + 'getVilageFcst?serviceKey=' + key +
    '&numOfRows=1000&pageNo=1&dataType=JSON' +
    '&base_date=' + Utilities.formatDate(fcstBase, 'Asia/Seoul', 'yyyyMMdd') +
    '&base_time=' + ('0' + baseHour).slice(-2) + '00' +
    '&nx=' + nx + '&ny=' + ny);
  var today = Utilities.formatDate(now, 'Asia/Seoul', 'yyyyMMdd');
  var nowHHmm = Utilities.formatDate(now, 'Asia/Seoul', 'HHmm');
  var sky = null, pop = null, tmn = null, tmx = null, tmp = null;
  kmaItems_(fcst).forEach(function (it) {
    if (it.fcstDate !== today) return;
    if (it.category === 'TMN') tmn = Number(it.fcstValue);
    if (it.category === 'TMX') tmx = Number(it.fcstValue);
    if (it.fcstTime >= nowHHmm) {
      if (it.category === 'SKY' && sky == null) sky = it.fcstValue;
      if (it.category === 'POP' && pop == null) pop = Number(it.fcstValue);
      if (it.category === 'TMP' && tmp == null) tmp = Number(it.fcstValue);
    }
  });

  // 오늘 최저(06시)·최고(15시)는 그 시각이 지난 뒤의 발표에는 없으므로 새벽 2시 발표에서 채운다
  var clock = Number(Utilities.formatDate(now, 'Asia/Seoul', 'HHmm'));
  if ((tmn == null || tmx == null) && clock >= 215) {
    try {
      kmaItems_(fetchJson_(base + 'getVilageFcst?serviceKey=' + key +
        '&numOfRows=1000&pageNo=1&dataType=JSON&base_date=' + today + '&base_time=0200' +
        '&nx=' + nx + '&ny=' + ny)).forEach(function (it) {
        if (it.fcstDate !== today) return;
        if (it.category === 'TMN' && tmn == null) tmn = Number(it.fcstValue);
        if (it.category === 'TMX' && tmx == null) tmx = Number(it.fcstValue);
      });
    } catch (err) { Logger.log('최저·최고 기온 불러오기 실패: ' + maskKeys_(err.message)); }
  }

  var pty = String(obs.PTY == null ? '0' : obs.PTY);
  var condition = pty === '1' || pty === '5' ? '비'
    : pty === '2' || pty === '6' ? '비/눈'
    : pty === '3' || pty === '7' ? '눈'
    : pty === '4' ? '소나기'
    : String(sky) === '4' ? '흐림'
    : String(sky) === '3' ? '구름많음'
    : '맑음';
  var temp = obs.T1H != null ? Number(obs.T1H) : tmp;
  if (temp == null) throw new Error('자료 없음: ' + JSON.stringify([ncst, fcst]).slice(0, 300));
  var humidity = obs.REH != null ? Math.round(Number(obs.REH)) : null;
  var windSpeed = obs.WSD != null ? Math.round(Number(obs.WSD) * 10) / 10 : null;
  var weather = {
    condition: condition,
    temp: temp != null ? Math.round(temp) : null,
    minTemp: tmn,
    maxTemp: tmx,
    pop: pop,
    humidity: humidity,
    windSpeed: windSpeed,
    feelsLike: feelsLike_(temp, humidity, windSpeed),
    uvIndex: null,
  };
  // 자외선: 생활기상지수 (행정구역코드가 있을 때만, 실패해도 날씨 나머지는 유지)
  if (uvAreaNo) {
    try { weather.uvIndex = fetchUvIndex_(serviceKey, uvAreaNo, now); }
    catch (err) { Logger.log('자외선 불러오기 실패: ' + maskKeys_(err.message)); }
  }
  return weather;
}

/** 체감온도: 겨울은 풍속냉각지수, 여름은 습도를 반영한 겉보기온도, 그 외는 기온 그대로 */
function feelsLike_(temp, humidity, windSpeed) {
  if (temp == null) return null;
  var feels = temp;
  if (temp <= 10 && windSpeed != null && windSpeed * 3.6 >= 4.8) {
    var v = Math.pow(windSpeed * 3.6, 0.16); // 풍속 km/h
    feels = 13.12 + 0.6215 * temp - 11.37 * v + 0.3965 * v * temp;
  } else if (temp >= 27 && humidity != null) {
    var e = humidity / 100 * 6.105 * Math.exp(17.27 * temp / (237.7 + temp));
    feels = temp + 0.33 * e - 0.70 * (windSpeed || 0) - 4.0;
  }
  return Math.round(feels);
}

/** 자외선지수: 기상청 생활기상지수 조회서비스 V5 (areaNo는 행정구역코드 10자리) */
function fetchUvIndex_(serviceKey, areaNo, now) {
  var json = fetchJson_(
    'https://apis.data.go.kr/1360000/LivingWthrIdxServiceV5/getUVIdxV5' +
    '?serviceKey=' + encodeURIComponent(serviceKey) +
    '&pageNo=1&numOfRows=10&dataType=JSON' +
    '&areaNo=' + encodeURIComponent(areaNo) +
    '&time=' + Utilities.formatDate(now, 'Asia/Seoul', 'yyyyMMddHH'));
  var items = kmaItems_(json);
  if (!items.length) return null;
  // h0(현재)~h24(24시간 뒤) 중 현재 이후 첫 값
  for (var h = 0; h <= 24; h += 3) {
    var v = items[0]['h' + h];
    if (v !== '' && v != null) return Math.round(Number(v));
  }
  return null;
}

function fetchAirKorea_(serviceKey, sidoName) {
  var sidoMap = { '충청남도': '충남', '충청북도': '충북', '전라남도': '전남', '전북특별자치도': '전북', '전라북도': '전북', '경상남도': '경남', '경상북도': '경북', '경기도': '경기', '강원특별자치도': '강원', '강원도': '강원', '제주특별자치도': '제주', '서울특별시': '서울', '부산광역시': '부산', '대구광역시': '대구', '인천광역시': '인천', '광주광역시': '광주', '대전광역시': '대전', '울산광역시': '울산', '세종특별자치시': '세종' };
  sidoName = sidoMap[sidoName] || sidoName;
  var json = fetchJson_(
    'https://apis.data.go.kr/B552584/ArpltnInforInqireSvc/getCtprvnRltmMesureDnsty' +
    '?serviceKey=' + encodeURIComponent(serviceKey) +
    '&returnType=json&numOfRows=200&pageNo=1&ver=1.3' +
    '&sidoName=' + encodeURIComponent(sidoName));
  var items = (json.response && json.response.body && json.response.body.items) || [];
  // 빈 응답은 실패로 다뤄 앞서 받은 값을 지우지 않게 한다
  if (!items.length) throw new Error('자료 없음: ' + JSON.stringify(json).slice(0, 200));
  // 항목별 평균: 미세먼지·초미세먼지는 ㎍/㎥, 오존·이산화질소는 ppm으로 와서 ppb로 환산
  var collect = function (field, scale) {
    var values = [];
    items.forEach(function (it) {
      var v = it[field];
      if (v && v !== '-') values.push(Number(v) * scale);
    });
    return values.length
      ? Math.round(values.reduce(function (a, b) { return a + b; }, 0) / values.length)
      : null;
  };
  var gradeOf = function (value, cuts) {
    if (value == null) return 0;
    return value <= cuts[0] ? 1 : value <= cuts[1] ? 2 : value <= cuts[2] ? 3 : 4;
  };
  var itemOf = function (value, cuts) {
    return { value: value, grade: ['', '좋음', '보통', '나쁨', '매우나쁨'][gradeOf(value, cuts)] || '' };
  };
  var pm10 = itemOf(collect('pm10Value', 1), [30, 80, 150]);
  var pm25 = itemOf(collect('pm25Value', 1), [15, 35, 75]);
  var o3 = itemOf(collect('o3Value', 1000), [30, 90, 150]);
  var no2 = itemOf(collect('no2Value', 1000), [30, 60, 200]);
  var level = Math.max(
    gradeOf(pm10.value, [30, 80, 150]), gradeOf(pm25.value, [15, 35, 75]),
    gradeOf(o3.value, [30, 90, 150]), gradeOf(no2.value, [30, 60, 200]));
  return {
    grade: ['', '좋음', '보통', '나쁨', '매우나쁨'][level] || '',
    pm10: pm10,
    pm25: pm25,
    o3: o3,
    no2: no2,
    regionName: sidoName,
  };
}

function fetchNeisMeal_(apiKey, officeCode, schoolCode, today) {
  var json = fetchJson_('https://open.neis.go.kr/hub/mealServiceDietInfo' +
    '?KEY=' + encodeURIComponent(apiKey) + '&Type=json&pIndex=1&pSize=10' +
    '&ATPT_OFCDC_SC_CODE=' + encodeURIComponent(officeCode) +
    '&SD_SCHUL_CODE=' + encodeURIComponent(schoolCode) +
    '&MLSV_YMD=' + today.replace(/-/g, ''));
  var rows = json.mealServiceDietInfo && json.mealServiceDietInfo[1] &&
    json.mealServiceDietInfo[1].row;
  if (!rows || !rows.length) {
    // INFO-200은 '자료 없음'(방학·주말). 그 밖의 코드는 키·학교 코드 오류
    var code = json.RESULT && json.RESULT.CODE;
    if (code && code !== 'INFO-200') throw new Error(code + ' ' + json.RESULT.MESSAGE);
    return { menu: [], calories: '' };
  }
  var lunch = rows.filter(function (r) { return r.MMEAL_SC_NM === '중식'; })[0] || rows[0];
  var menu = String(lunch.DDISH_NM || '')
    .split(/<br\s*\/?>/i)
    .map(function (dish) {
      return dish.replace(/\s*\([\d.\s]+\)\s*$/, '').trim(); // 알레르기 번호 제거
    })
    .filter(Boolean);
  return { menu: menu, calories: lunch.CAL_INFO || '' };
}

// ---------- 첨부 업로드 (웹 앱) ----------
// 배포: 배포 > 새 배포 > 웹 앱, 실행: 나, 액세스: 모든 사용자
// 스크립트 속성 FIREBASE_API_KEY 필요 (웹 앱 apiKey, 공개 식별자)
function doPost(e) {
  try {
    var body = JSON.parse(e.postData.contents);
    var props = PropertiesService.getScriptProperties();
    var apiKey = props.getProperty('FIREBASE_API_KEY');
    var projectId = props.getProperty('FIREBASE_PROJECT_ID');
    if (!apiKey || !projectId) throw new Error('스크립트 속성이 설정되지 않았어요.');
    var lookup = UrlFetchApp.fetch(
      'https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + encodeURIComponent(apiKey),
      { method: 'post', contentType: 'application/json',
        payload: JSON.stringify({ idToken: body.idToken }), muteHttpExceptions: true });
    var users = JSON.parse(lookup.getContentText()).users || [];
    var email = users[0] && users[0].email;
    if (!email) throw new Error('로그인을 확인할 수 없어요.');
    var memberRes = UrlFetchApp.fetch(
      'https://firestore.googleapis.com/v1/projects/' + projectId
        + '/databases/(default)/documents/members/' + encodeURIComponent(email),
      { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
    if (memberRes.getResponseCode() !== 200) throw new Error('교직원 명단에 없는 계정이에요.');
    var match = String(body.dataUrl || '').match(/^data:([^;,]+);base64,(.+)$/);
    if (!match) throw new Error('첨부 형식이 맞지 않아요.');
    var bytes = Utilities.base64Decode(match[2]);
    if (bytes.length > 20 * 1024 * 1024) throw new Error('20MB를 넘는 파일은 첨부할 수 없어요.');
    var blob = Utilities.newBlob(bytes, body.type || match[1], body.name || '첨부');
    // 저장 폴더는 관리자 설정에서만 정한다 (요청에 담긴 폴더는 믿지 않음)
    var folderId = props.getProperty('ATTACHMENT_FOLDER_ID') || attachmentFolderId_();
    if (!folderId) throw new Error('첨부 폴더가 설정되지 않았어요. 관리자 설정을 확인해 주세요.');
    var file = DriveApp.getFolderById(folderId).createFile(blob);
    if (/^image\//.test(body.type || match[1])) {
      try { file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {}
    }
    return ContentService.createTextOutput(JSON.stringify({ ok: true, url: file.getUrl() }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: err.message }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

/** 대시보드 설정(settings/app)의 첨부 폴더 링크에서 폴더 ID를 꺼낸다 */
function attachmentFolderId_() {
  var raw = String((firestoreGetDoc_('settings/app') || {}).attachmentFolder || '').trim();
  var match = raw.match(/folders\/([A-Za-z0-9_-]+)/) || raw.match(/[?&]id=([A-Za-z0-9_-]+)/);
  return match ? match[1] : raw;
}

function authorizeDrive() {
  DriveApp.getRootFolder().getName();
}
