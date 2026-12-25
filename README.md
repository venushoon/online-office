# 온라인교무실 대시보드

6~12학급 소규모 학교에서 업무지원팀과 선생님들이 한눈에 보는 대시보드예요.

- 왼쪽 이달의 공지(한 달 공지사항)
- 오른쪽 학교 행사: 네이버웍스 캘린더 주중(기본)/월중행사, 행사명만 불러오기 전용
  (시간·장소는 저장·표시하지 않음), 요일 | 행사명 | 할일 | 공문 안내 열 구조
  (공문은 마감일·첨부, 오늘·내일 마감은 강조, 끝난 할일·공문은 체크해 완료 표시,
  완료 안 된 지난 것은 최근 90일까지 ‘마감 지남’에 모아 표시)
- 추가·수정 입력은 모달로 하고, 상단 설정 메뉴(관리자만)에서 학급별 제출 받기
  기본값(기본 꺼짐)·학급 목록·특별실·폴더·학교 이름·관리자 명단·동기화 상태를 관리
- 사진·파일·링크 첨부 (이달 공지·할일·공문 안내)
- 교직원 출장현황, 특별실 예약현황판(시정표 교시 단위 예약), 회의록 안건·결정
- 하단 공유드라이브 폴더 4개 바로가기 (업무자료·학급운영·행사사진·양식모음 등)
- 교직원 누구나 할일·안내·공문 입력 가능, 설정 메뉴만 관리자 접근
- 상단 공공데이터 띠 한 줄: 날씨(지역·온도·상태·체감·습도·풍속·자외선·최저/최고),
  대기질 4종(미세먼지·초미세먼지·오존·이산화질소 수치·등급 막대), 오늘 급식 전체 메뉴
  — API 키는 Apps Script 스크립트 속성에만 보관하고 화면·설정에 입력하지 않음

## 구조

```
네이버웍스 캘린더 ──▶ Apps Script(학교 계정, 아침 자동 실행) ──▶ Firestore ──▶ 대시보드
공유드라이브 폴더 ──▶          (동기화 코드: apps-script/)        ▲
날씨·대기질·급식 ──▶   (공공데이터 키는 스크립트 속성에만 보관)    │
공지·할일·공문·출장·예약·회의록 입력 ────────────────────────────────────────┘
```

- 화면: React(Vite), 호스팅: GitHub Pages
- 데이터: Firebase Firestore (무료 Spark 요금제, Blaze·결제계정 불필요)
- 행사 일정 수정은 웍스 캘린더에서 하고, 대시보드는 불러오기만 해요.
  반영은 Apps Script 실행 주기(아침 1회 또는 1시간 간격)만큼 늦어요.
  나머지 패널은 입력 즉시 반영돼요.

## 데모 모드로 먼저 보기

Firebase 설정값이 없으면 예시 데이터로 동작해요.
입력·제출 체크·예약이 실제로 되고, 내용은 이 브라우저에 저장돼요.

```bash
npm install
npm run dev
```

## 실제 연동 순서 (학교 Google 계정)

### 1. Firebase 프로젝트 만들기
1. 학교 Google 계정으로 [Firebase 콘솔](https://console.firebase.google.com)에 접속해
   프로젝트를 만드세요. (학교 Workspace 관리자가 생성을 막아 둔 경우 관리자 허용이 필요해요.)
2. **Firestore Database**를 만들고, 위치는 `asia-northeast3`(서울)를 고르세요.
   보안 규칙은 일단 "프로덕션 모드"로 시작하세요.
3. **Authentication → 로그인 방법**에서 **Google**을 사용 설정하세요.
4. 프로젝트 설정 → 내 앱 → **웹 앱 추가**(`</>`)를 눌러 앱을 등록하고,
   표시되는 설정값(apiKey 등)을 복사해 두세요.

### 2. 설정값 입력
`.env.example`을 복사해 `.env` 파일을 만들고 설정값을 채우세요.

```
VITE_FIREBASE_API_KEY=...
VITE_FIREBASE_AUTH_DOMAIN=프로젝트ID.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=프로젝트ID
VITE_FIREBASE_STORAGE_BUCKET=프로젝트ID.firebasestorage.app
VITE_FIREBASE_MESSAGING_SENDER_ID=...
VITE_FIREBASE_APP_ID=...
VITE_SCHOOL_NAME=○○초등학교 온라인교무실
```

설정값이 모두 있으면 실연동 모드(Google 로그인 + Firestore 실시간),
없으면 데모 모드로 동작해요. 웹 설정값은 비밀이 아니에요.
접근 제어는 아래 보안 규칙과 허용 명단이 맡아요.

### 3. 보안 규칙 게시
Firebase 콘솔 → Firestore → 규칙 탭에 이 저장소의 `firestore.rules` 내용을
붙여 넣고 게시하세요.

- 허용 명단(`members`)에 있는 학교 계정만 읽을 수 있어요.
- 구성원 전원이 할일·안내·공문·공지·출장·회의록·예약을 입력·수정·삭제할 수 있어요.
- 설정(`settings`)과 관리자 명단, 폴더 이름·링크는 관리자만 바꿀 수 있어요.
- 행사 목록은 화면에서 쓸 수 없고 Apps Script 동기화만 써요.

### 4. 허용 명단 등록
Firestore → 데이터 → 컬렉션 시작: `members`
문서 ID는 선생님 이메일, 필드는 아래처럼 넣으세요.

| 필드 | 값 예시 |
| --- | --- |
| `role` | `admin`(설정 접근 가능) / `member` 중 하나 |
| `name` | `김교사` |
| `classId` | 담임 학급 ID(학급별 제출을 받는 할일이 있을 때 내 학급 표시용). 비워도 돼요 |

처음에는 본인 계정을 `admin`으로 등록해 로그인되는지 확인한 뒤 나머지를 추가하세요.
관리자 추가는 대시보드 설정의 관리자 명단에서도 할 수 있어요.
교무실 TV에 띄울 때는 표시 전용 계정을 `member`로 등록해 로그인해 두는 방식을 권해요.

### 5. Apps Script 동기화 추가
기존 아침 불러오기 스크립트에 동기화 코드를 추가하세요.
순서는 [apps-script/README.md](apps-script/README.md)를 따라 하시면 돼요.

### 6. GitHub Pages 배포
1. 이 폴더를 GitHub 저장소에 올리세요.
2. 저장소 Settings → Secrets and variables → Actions에
   `VITE_FIREBASE_*` 값들을 등록하세요. (또는 `.env` 값을 워크플로에 직접 넣어도 돼요.
   웹 설정값은 공개돼도 규칙이 막아 주지만, 저장소 변수로 관리하는 편이 깔끔해요.)
3. Settings → Pages → Source를 **GitHub Actions**로 고르고,
   아래 워크플로를 `.github/workflows/deploy.yml`로 추가하세요.

```yaml
name: Deploy to GitHub Pages
on:
  push:
    branches: [main]
permissions:
  contents: read
  pages: write
  id-token: write
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - run: npm install
      - run: npm run build
        env:
          VITE_FIREBASE_API_KEY: ${{ secrets.VITE_FIREBASE_API_KEY }}
          VITE_FIREBASE_AUTH_DOMAIN: ${{ secrets.VITE_FIREBASE_AUTH_DOMAIN }}
          VITE_FIREBASE_PROJECT_ID: ${{ secrets.VITE_FIREBASE_PROJECT_ID }}
          VITE_FIREBASE_STORAGE_BUCKET: ${{ secrets.VITE_FIREBASE_STORAGE_BUCKET }}
          VITE_FIREBASE_MESSAGING_SENDER_ID: ${{ secrets.VITE_FIREBASE_MESSAGING_SENDER_ID }}
          VITE_FIREBASE_APP_ID: ${{ secrets.VITE_FIREBASE_APP_ID }}
          VITE_SCHOOL_NAME: ${{ vars.VITE_SCHOOL_NAME }}
      - uses: actions/upload-pages-artifact@v3
        with:
          path: dist
  deploy:
    needs: build
    runs-on: ubuntu-latest
    environment:
      name: github-pages
    steps:
      - uses: actions/deploy-pages@v4
```

4. Firebase 콘솔 → Authentication → 설정 → 승인된 도메인에
   `사용자이름.github.io`를 추가하세요. (로그인 팝업이 막히는 것을 방지)

## 데이터 모델

| 컬렉션 | 내용 | 쓰는 쪽 |
| --- | --- | --- |
| `events` | 날짜별 행사 `{date, title}` — 행사명만 저장 | Apps Script |
| `notices` | 이달의 공지(한 달 공지사항) `{date, title, body, pinned, attachments[]}` | 구성원 전원 |
| `tasks` | 날짜별 할일 `{title, dueDate, classCheck, submissions{학급: bool}, attachments[]}` — 제출 체크 칩은 `classCheck`가 켜진 할일에만 표시(값이 없는 예전 할일은 설정의 기본값을 따름) | 구성원 전원 |
| `documents` | 공문 안내 `{title, dueDate(마감일), body, attachments[], done, doneBy, doneAt}` — 오늘·내일 마감은 강조, `done`이면 완료(할일도 같음) | 구성원 전원 |
| `trips` | 출장 `{date, name, reason, place, time}` | 구성원 전원 |
| `reservations` | 특별실 예약 `{room, date, startPeriodId, endPeriodId, startPeriodLabel, endPeriodLabel, start, end, classLabel, purpose}` — 시작 교시~종료 교시로 예약하고 현황판에도 교시로 표시(예: 1교시, 1~2교시). `start`/`end`는 겹침 검사용 교시 시각. 시간 단위 옛 예약은 시정표 교시로 환산해 표시 | 구성원 누구나 추가 |
| `meetings` | 회의록 `{date, title, agenda, decision, done}` | 구성원 전원 |
| `driveFolders` | 공유드라이브 폴더 4개 `{name, url, order, manual}` | Apps Script가 상위 폴더 동기화, 이름·링크는 관리자가 설정에서 수정 가능(수정한 폴더는 `manual` 표시로 동기화가 덮지 않음) |
| `members` | 허용 명단 `{role, name, classId}` (문서 ID=이메일) | admin |
| `settings/app` | 학교 이름·기본 보기·학급별 제출 받기 기본값·학급 목록·특별실 목록·시정표·관리자 명단·공공데이터 표시 설정 `{schoolName, defaultEventView, useClassCheck, classes[], rooms[], periods[{id, label, start, end}], admins[], adminEmails[], publicData{showWeather, showAir, showMeal, regionName, gridX, gridY, uvAreaNo, educationOfficeCode, schoolCode}}` — API 키는 저장하지 않음 | admin(설정 화면) |
| `publicData/today` | 오늘 날씨·대기질·급식 `{date, weather{condition, temp, minTemp, maxTemp, pop, humidity, windSpeed, feelsLike, uvIndex}, air{grade, regionName, pm10{value, grade}, pm25{value, grade}, o3{value, grade}, no2{value, grade}}, meal{menu[], calories}, updatedAt}` | Apps Script |
| `meta/sync` | 마지막 동기화 시각 `{lastSyncAt}` | Apps Script |

학급 목록과 특별실 목록은 관리자 설정 화면에서 바꿀 수 있어요.
특별실 예약은 설정의 시정표(교시별 시작·종료 시각 수동 입력)를 기준으로 해요.
기본값은 초등학교 40분 수업 예시(1교시 09:00~09:40 등)이고, 중학교 45분·고등학교
50분처럼 학교 시정에 맞게 교시를 추가·삭제·편집하면 돼요.
학급별 제출은 할일을 추가·수정할 때 ‘학급별 제출 받기’로 글마다 켜요. 설정에서는 기본값만 정해요(기본 꺼짐).

## 공공데이터(날씨·대기질·급식)

헤더 오른쪽에 반투명 띠 하나로 보여요. 날씨 칸(지역·상태, 큰 온도,
체감·습도·풍속·자외선, 최저·최고), 대기질 칸(미세먼지 PM10·초미세먼지 PM2.5·
오존 O₃·이산화질소 NO₂ 수치·등급·등급 막대), 급식 칸(전체 메뉴 작은 글씨 두 줄)이
세로 구분선으로 나뉘고 라벨·수치·아래 줄이 한 선에 정렬돼요.

- 출처: 기상청 단기예보·초단기실황·생활기상지수(자외선), 한국환경공단 에어코리아,
  나이스 급식식단정보. 체감온도는 기온·습도·풍속으로 계산해요.
  자외선은 설정에 행정구역코드를 넣었을 때만 불러와요.
- **API 키는 대시보드 설정에 입력하지 않아요.** Apps Script 프로젝트 설정의
  스크립트 속성에만 보관하고, 스크립트가 불러온 결과만 Firestore
  `publicData/today`에 써요. 키가 브라우저로 내려가지 않아요.
- 설정 화면(공공데이터 묶음)에서는 표시 여부, 지역명(시도명), 기상청 격자 X·Y,
  자외선 지역 코드(행정구역코드, 선택), 시도교육청 코드·학교 코드만 정해요. 키 변경 방법 안내도 설정 안에 있어요.
- 키 발급과 스크립트 속성 등록 순서는 [apps-script/README.md](apps-script/README.md)를 보세요.

## 첨부파일·사진

이달의 공지, 할일, 공문 안내에 사진·파일·링크를 첨부할 수 있어요. Firebase Storage는
Blaze(결제계정)가 필요해서 쓰지 않고, 첨부를 Firestore 문서 안에 직접 저장해요.

- **사진**: 최대 3장. 올릴 때 브라우저에서 긴 변 1600px 이하로 줄이고
  장당 약 200KB 이하로 압축해요. 썸네일을 누르면 크게 볼 수 있어요.
- **파일**: 500KB 이하만 직접 첨부돼요(양식 파일 등). 목록에서 내려받을 수 있어요.
- **링크**: 크기 제한이 없어요. 큰 파일은 공유드라이브에 올리고 링크로 첨부하세요.
- 항목당 첨부 총량은 700KB까지예요(Firestore 문서 1MB 상한 보호).
  보안 규칙도 첨부 개수·크기·형식을 검사해요.
- 데모 모드에서는 첨부가 브라우저 저장 공간(localStorage)에 들어가요.
  공간이 가득 차면 화면에 안내가 뜨니, 첨부를 줄이거나 예시 초기화를 눌러 주세요.

## 불러오는 기간

자료가 쌓여도 느려지지 않도록 필요한 기간만 읽어요. 다른 달을 열면 그 달을 더 불러와요.

- 행사: 이번 달부터, 할일·공문: 최근 90일부터, 예약: 이번 달부터 45일 뒤까지
- 부재: 오늘 이후와 진행 중인 것, 공지·회의록: 최근 120일(고정 공지는 항상). 이전 것은 ‘더 보기’

## 삭제와 되살리기

공지·할일·공문·부재·회의록·예약을 지우면 문서에 `deletedAt`·`deletedBy`를 적어 화면에서 감춰요.
30일 안에는 화면 맨 아래 ‘삭제한 글’에서 누구나 되살리거나 완전히 지울 수 있어요.
그 뒤에도 문서는 Firestore에 남아 있어요.

## 알아둘 한계

- **예약 중복**: 화면에서 교시 시각 겹침을 검사해 막지만, 두 사람이 같은 순간에
  예약하면 둘 다 저장될 수 있어요(Firestore 규칙만으로는 겹침을 막을 수 없음).
  겹친 예약이 보이면 하나를 삭제해 주세요.
- **행사 반영 지연**: 웍스 일정 변경은 다음 Apps Script 실행 때 반영돼요.
- **시트 병행**: 처음에는 기존 시트와 함께 돌리고, 확인되면 시트를 백업으로만
  남기거나 정리하세요. 시트 공유 범위는 학교 도메인으로 제한하는 게 좋아요.

## 개발

```bash
npm install
npm run dev     # 개발 서버
npm run build   # dist/ 빌드
```
