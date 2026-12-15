/**
 * 온라인교무실 동기화 코드
 *
 * 기존 아침 불러오기 Apps Script 프로젝트에 이 파일을 추가하세요.
 * - 웍스 일정 → Firestore events 컬렉션
 * - 공유드라이브 상위 폴더 목록(4개) → Firestore driveFolders 컬렉션
 *   (대시보드에서 관리자가 이름·링크를 고친 폴더는 manual 표시가 붙어 동기화가 덮지 않습니다)
 * - 마지막 동기화 시각 → Firestore meta/sync
 *
 * 준비 (자세한 순서는 apps-script/README.md):
 * 1. 스크립트 속성(Script Properties)에 FIREBASE_PROJECT_ID 등록
 *    (선택) DRIVE_FOLDER_ID: 상위 폴더 목록을 읽을 공유드라이브 폴더 ID
 * 2. appsscript.json에 oauthScopes 추가 (datastore, drive.readonly)
 * 3. 아래 fetchWorksEvents_()를 기존 웍스 불러오기 코드와 연결
 * 4. installSyncTriggers()를 한 번 실행해 시간 트리거 설치
 *
 * 비밀값(웍스 키 등)은 이 파일에 넣지 마세요. 기존 방식대로
 * 스크립트 속성이나 기존 코드에만 두세요.
 */

// ------------------------------------------------------------------
// 1) 기존 웍스 불러오기와 연결하는 부분
// ------------------------------------------------------------------

/**
 * 기존 아침 불러오기 코드가 가져오는 웍스 일정을
 * [{ date: 'yyyy-MM-dd', title: '행사명', time: '09:00', place: '장소' }, ...]
 * 형태로 돌려주도록 이 함수 안을 바꿔 주세요.
 * time, place는 없어도 됩니다.
 */
function fetchWorksEvents_() {
  // TODO: 기존 웍스 캘린더 조회 코드를 호출해 위 형태로 변환해 반환
  // 예) return getWorksCalendarEvents().map(function (ev) {
  //       return { date: ev.date, title: ev.summary, time: ev.time || '', place: ev.location || '' };
  //     });
  throw new Error('fetchWorksEvents_()를 기존 웍스 불러오기 코드와 연결해 주세요.');
}

/** 아침 불러오기 + 동기화를 한 번에 실행 (트리거가 이 함수를 부릅니다) */
function syncAllToDashboard(e) {
  // 시간 트리거로 불렸을 때는 근무 시간(7~18시)에만 동기화
  if (e) {
    var hour = Number(Utilities.formatDate(new Date(), 'Asia/Seoul', 'H'));
    if (hour < 7 || hour > 18) return;
  }
  var events = fetchWorksEvents_();
  syncEventsToFirestore(events);
  syncDriveFoldersToFirestore();
  writeSyncMeta_();
}

// ------------------------------------------------------------------
// 2) Firestore 쓰기 (REST API, 스크립트 소유자 OAuth 토큰 사용)
//    Firebase 프로젝트와 스크립트 소유 계정이 같은 학교 계정이어야 합니다.
// ------------------------------------------------------------------

function syncEventsToFirestore(events) {
  var keepIds = {};
  events.forEach(function (ev) {
    if (!ev.date || !ev.title) return;
    var id = eventDocId_(ev);
    keepIds[id] = true;
    firestorePatch_('events/' + id, {
      date: ev.date,
      title: ev.title,
      time: ev.time || '',
      place: ev.place || '',
      source: 'naver-works',
    });
  });
  // 이번 동기화에 없는 최근 행사는 삭제 (취소·변경 반영)
  var cutoff = Utilities.formatDate(
    new Date(Date.now() - 7 * 24 * 60 * 60 * 1000), 'Asia/Seoul', 'yyyy-MM-dd');
  firestoreListIds_('events').forEach(function (doc) {
    if (doc.fields.date >= cutoff && !keepIds[doc.id]) {
      firestoreDelete_('events/' + doc.id);
    }
  });
}

function syncDriveFoldersToFirestore() {
  var folderId = PropertiesService.getScriptProperties().getProperty('DRIVE_FOLDER_ID');
  if (!folderId) return; // 폴더를 정하지 않았으면 건너뜀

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

  // 관리자가 대시보드에서 고친 폴더(manual='true')는 이름·링크·순서를 유지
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

/** 문자열 값만 있는 객체를 Firestore REST 형식으로 변환 */
function toFirestoreFields_(obj) {
  var fields = {};
  Object.keys(obj).forEach(function (key) {
    fields[key] = { stringValue: String(obj[key] == null ? '' : obj[key]) };
  });
  return fields;
}

/** 날짜+제목+시간으로 일정 문서 ID를 고정 (중복 생성 방지) */
function eventDocId_(ev) {
  var raw = ev.date + '|' + ev.title + '|' + (ev.time || '');
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, raw);
  return ev.date + '-' + digest.map(function (b) {
    return ('0' + (b & 0xff).toString(16)).slice(-2);
  }).join('').slice(0, 16);
}
