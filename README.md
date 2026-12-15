# 온라인교무실 대시보드

6~12학급 소규모 학교에서 업무지원팀과 선생님들이 한눈에 보는 대시보드예요.

- 왼쪽 이달의 공지(한 달 공지사항)
- 오른쪽 학교 행사: 네이버웍스 캘린더 주중(기본)/월중행사 불러오기 전용,
  날짜별로 직접 입력한 할일·공문 안내를 행사와 함께 표시
  (할일 학급별 제출 체크는 작성 시 토글 옵션, 공문은 마감일·대상·첨부,
  마감 지난 공문은 흐려져 아래로, 오늘·내일 마감은 강조)
- 사진·파일·링크 첨부 (이달 공지·할일·공문 안내)
- 교직원 출장현황, 특별실 예약현황판, 회의록 안건·결정
- 하단 공유드라이브 폴더 4개 바로가기 (업무자료·학급운영·행사사진·양식모음 등)
- 담임교사/업무지원팀 보기 전환

## 구조

```
네이버웍스 캘린더 ──▶ Apps Script(학교 계정, 아침 자동 실행) ──▶ Firestore ──▶ 대시보드
공유드라이브 폴더 ──▶          (동기화 코드: apps-script/)        ▲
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
- 업무지원팀(admin/support)은 입력·수정·삭제, 선생님(teacher)은
  제출 체크와 특별실 예약 추가만 할 수 있어요.
- 행사·자료 목록은 화면에서 쓸 수 없고 Apps Script 동기화만 써요.

### 4. 허용 명단 등록
Firestore → 데이터 → 컬렉션 시작: `members`
문서 ID는 선생님 이메일, 필드는 아래처럼 넣으세요.

| 필드 | 값 예시 |
| --- | --- |
| `role` | `admin` / `support` / `teacher` 중 하나 |
| `name` | `김교사` |
| `classId` | 담임 학급: `kinder`(유치원), `g1`~`g6`. 업무지원팀은 비워도 돼요 |

처음에는 본인 계정을 `admin`으로 등록해 로그인되는지 확인한 뒤 나머지를 추가하세요.
교무실 TV에 띄울 때는 표시 전용 계정을 `teacher`로 등록해 로그인해 두는 방식을 권해요.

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
| `events` | 날짜별 행사 `{date, title, time, place}` | Apps Script |
| `notices` | 이달의 공지(한 달 공지사항) `{date, title, body, pinned, attachments[]}` | 업무지원팀 |
| `tasks` | 날짜별 할일 `{title, dueDate, useSubmissionCheck, targetClasses[], submissions{학급: bool}, attachments[]}` — 제출 체크 칩은 `useSubmissionCheck`가 켜진 할일에만 표시 | 업무지원팀, 제출 체크는 담임 |
| `documents` | 공문 안내 `{title, dueDate(마감일), target, body, attachments[]}` — 마감 지난 공문은 흐려져 아래로, 오늘·내일 마감은 강조 | 업무지원팀 |
| `trips` | 출장 `{date, name, reason, place, time}` | 업무지원팀 |
| `reservations` | 특별실 예약 `{room, date, start, end, classLabel, purpose}` | 구성원 누구나 추가 |
| `meetings` | 회의록 `{date, title, agenda, decision, done}` | 업무지원팀 |
| `driveFolders` | 공유드라이브 폴더 4개 `{name, url, order, manual}` | Apps Script가 상위 폴더 동기화, 이름·링크는 업무지원팀이 화면에서 수정 가능(수정한 폴더는 `manual` 표시로 동기화가 덮지 않음) |
| `members` | 허용 명단 `{role, name, classId}` (문서 ID=이메일) | admin |
| `meta/sync` | 마지막 동기화 시각 `{lastSyncAt}` | Apps Script |

학급 ID: `kinder`(유치원), `g1`~`g6`. 특별실 목록은 `src/lib/seed.js`의
`ROOMS`에서 학교에 맞게 바꾸세요.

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

## 알아둘 한계

- **예약 중복**: 화면에서 시간 겹침을 검사해 막지만, 두 사람이 같은 순간에
  예약하면 둘 다 저장될 수 있어요(Firestore 규칙만으로는 겹침을 막을 수 없음).
  겹친 예약이 보이면 업무지원팀이 하나를 삭제해 주세요.
- **행사 반영 지연**: 웍스 일정 변경은 다음 Apps Script 실행 때 반영돼요.
- **시트 병행**: 처음에는 기존 시트와 함께 돌리고, 확인되면 시트를 백업으로만
  남기거나 정리하세요. 시트 공유 범위는 학교 도메인으로 제한하는 게 좋아요.

## 개발

```bash
npm install
npm run dev     # 개발 서버
npm run build   # dist/ 빌드
```
