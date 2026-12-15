# Apps Script 동기화 적용 안내

기존 아침 불러오기 Apps Script 프로젝트에 `sync-to-firestore.gs`를 추가하면
웍스 일정과 공유드라이브 상위 폴더 목록(4개)이 Firestore로 동기화돼요.
행사 일정은 대시보드가 읽기만 하고, 폴더 이름·링크는 업무지원팀이
대시보드 화면에서 고칠 수 있어요(고친 폴더는 동기화가 덮어쓰지 않아요).

## 순서

1. **파일 추가**: 기존 Apps Script 프로젝트에서 `+` → 스크립트를 눌러
   `sync-to-firestore` 파일을 만들고, 이 폴더의 `sync-to-firestore.gs` 내용을 붙여 넣으세요.

2. **스크립트 속성 등록**: 프로젝트 설정(톱니바퀴) → 스크립트 속성에서 추가하세요.
   - `FIREBASE_PROJECT_ID`: 학교 계정 Firebase 프로젝트 ID (예: `online-office-xxxxx`)
   - `DRIVE_FOLDER_ID` (선택): 상위 폴더 목록을 읽을 공유드라이브 폴더 ID.
     이 폴더 바로 아래 폴더 중 이름순 앞의 4개가 대시보드 하단에 표시돼요.
     폴더를 열었을 때 주소창의 `folders/` 뒤 문자열이에요. 없으면 폴더 동기화는 건너뜁니다.
   - 웍스 키 같은 비밀값은 여기에 새로 넣지 말고 기존 방식 그대로 두세요.

3. **권한 범위 추가**: 프로젝트 설정 → "appsscript.json 매니페스트 파일 표시"를 켠 뒤,
   `appsscript.json`의 `oauthScopes`에 아래 두 줄을 추가하세요.
   (이미 `oauthScopes`가 있으면 배열에 이어 붙이세요.)

   ```json
   "oauthScopes": [
     "https://www.googleapis.com/auth/datastore",
     "https://www.googleapis.com/auth/drive.readonly"
   ]
   ```

   주의: `oauthScopes`를 직접 적으면 기존에 자동으로 잡히던 권한(시트, 외부 요청 등)이
   빠질 수 있어요. 기존 아침 불러오기가 쓰던 권한이 있으면 함께 적어 주세요.
   예: 시트 `https://www.googleapis.com/auth/spreadsheets`,
   외부 요청 `https://www.googleapis.com/auth/script.external_request`.

4. **웍스 일정 연결**: `fetchWorksEvents_()` 함수 안을 기존 불러오기 코드와 연결해,
   일정 배열을 아래 형태로 돌려주게 하세요.

   ```js
   [
     { date: '2026-12-15', title: '교직원 회의', time: '15:00', place: '교무실' },
     { date: '2026-12-16', title: '독서 행사', time: '10:30', place: '도서관' }
   ]
   ```

   월중행사까지 보이려면 오늘부터 최소 다음 달 말까지의 일정을 반환하는 게 좋아요.

5. **한 번 실행해 확인**: `syncAllToDashboard`를 선택해 실행하세요.
   권한 승인 창이 뜨면 학교 계정으로 승인하세요.
   Firebase 콘솔 → Firestore에서 `events`, `driveFolders`, `meta/sync` 문서가 생겼는지 확인하세요.

6. **트리거 설치**: `installSyncTriggers`를 한 번 실행하세요.
   매일 아침 7시와 1시간 간격(7~18시만 실제 동기화) 트리거가 설치돼요.
   기존 아침 불러오기 트리거는 그대로 두셔도 되고, 시트를 정리할 때 함께 끄시면 돼요.

## 알아둘 점

- 스크립트 소유 계정과 Firebase 프로젝트 소유 계정이 같은 학교 계정이어야
  별도 키 파일 없이 Firestore에 쓸 수 있어요.
- 취소된 일정은 다음 동기화 때 대시보드에서도 사라져요(최근 7일 이후 일정 기준).
- 공유드라이브 폴더는 이름순 앞의 4개만 표시돼요. 표시할 폴더를 바꾸려면
  폴더 이름을 조정하거나, 대시보드에서 폴더를 직접 추가·수정하세요.
  직접 추가·수정한 폴더는 동기화가 지우거나 덮어쓰지 않아요.
- 동기화가 실패하면 Apps Script 실행 기록에 오류가 남아요.
  대시보드 상단의 "행사 동기화" 시각이 오래됐으면 실행 기록을 확인하세요.
