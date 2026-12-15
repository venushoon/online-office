import { todayISO, weekDates, addDays, uid } from './date.js';

// 학급 목록: 유치원 + 1~6학년 (9학급 소규모 학교 예시)
export const CLASSES = [
  { id: 'kinder', label: '유치원' },
  { id: 'g1', label: '1학년' },
  { id: 'g2', label: '2학년' },
  { id: 'g3', label: '3학년' },
  { id: 'g4', label: '4학년' },
  { id: 'g5', label: '5학년' },
  { id: 'g6', label: '6학년' },
];

export const ROOMS = ['체육관', '과학실', '음악실', '컴퓨터실', '도서관', '다목적실'];

// 시정표 기본값: 초등학교 40분 수업 예시 (설정에서 학교별로 편집 가능)
export const DEFAULT_PERIODS = [
  { id: 'p1', label: '1교시', start: '09:00', end: '09:40' },
  { id: 'p2', label: '2교시', start: '09:50', end: '10:30' },
  { id: 'p3', label: '3교시', start: '10:40', end: '11:20' },
  { id: 'p4', label: '4교시', start: '11:30', end: '12:10' },
  { id: 'p5', label: '5교시', start: '13:00', end: '13:40' },
  { id: 'p6', label: '6교시', start: '13:50', end: '14:30' },
];

export const DEFAULT_SETTINGS = {
  schoolName: '', // 비어 있으면 VITE_SCHOOL_NAME 또는 기본 제목 사용
  defaultEventView: 'week',
  useClassCheck: false,
  classes: CLASSES,
  rooms: ROOMS,
  periods: DEFAULT_PERIODS,
  admins: [{ name: '관리자(예시)', email: 'admin@example.kr' }],
  // 공공데이터 표시 설정. API 키는 여기 저장하지 않고 Apps Script 스크립트 속성에만 둔다.
  publicData: {
    showWeather: true,
    showAir: true,
    showMeal: true,
    regionName: '충청남도', // 에어코리아 시도명(예시)
    gridX: '', // 기상청 격자 X (비우면 Apps Script 스크립트 속성 WEATHER_NX 사용)
    gridY: '', // 기상청 격자 Y (비우면 WEATHER_NY)
    uvAreaNo: '', // 자외선 생활기상지수 행정구역코드 (비우면 UV_AREA_NO, 없으면 자외선 생략)
    educationOfficeCode: '', // 나이스 시도교육청 코드 (예: N10)
    schoolCode: '', // 나이스 학교 코드
  },
};

// 오늘 날짜 기준으로 만든 가상 예시 데이터 (실제 학교·실명 아님)
export function makeSeed() {
  const today = todayISO();
  const week = weekDates(today);
  const [mon, tue, wed, thu, fri] = week;

  const events = [
    { id: uid(), date: mon, title: '전교 아침 조회' },
    { id: uid(), date: tue, title: '3학년 현장체험학습' },
    { id: uid(), date: tue, title: '교직원 회의' },
    { id: uid(), date: wed, title: '독서 행사' },
    { id: uid(), date: thu, title: '무용 수업' },
    { id: uid(), date: fri, title: '행정 업무 마감' },
    { id: uid(), date: addDays(today, 7), title: '학부모 공개수업' },
    { id: uid(), date: addDays(today, 12), title: '학교운영위원회' },
    { id: uid(), date: addDays(today, -3), title: '교육과정 협의회' },
    { id: uid(), date: addDays(today, 4), title: '전교 학생다모임' },
    { id: uid(), date: addDays(today, 9), title: '방과후학교 발표회' },
    { id: uid(), date: addDays(today, 15), title: '학교폭력예방교육' },
    { id: uid(), date: addDays(today, 18), title: '겨울방학식' },
  ];

  // 왼쪽: 한 달 동안 계속 보는 공지
  const notices = [
    {
      id: uid(), date: today, title: '겨울방학 운영 안내',
      body: '방학 중 돌봄교실은 2개 반으로 운영하고, 교무실은 도서관으로 임시 이동합니다.', pinned: true,
      attachments: [{ id: uid(), kind: 'link', name: '공유드라이브 업무자료 폴더(예시)', url: 'https://drive.google.com/', size: 0 }],
    },
    { id: uid(), date: today, title: '급식실 공사 안내', body: '다음 주 월요일부터 3일간 급식실 공사로 도시락 급식을 합니다.', pinned: false },
    { id: uid(), date: today, title: '교실 난방 점검', body: '이번 달 동안 학년별로 난방 상태를 확인해 업무지원팀에 알려 주세요.', pinned: false },
  ];

  const allClasses = CLASSES.map((c) => c.id);
  // 오른쪽 날짜 행에 행사와 함께 표시되는 할일 (제출 체크는 옵션)
  const tasks = [
    {
      id: uid(), title: '겨울방학 계획서 제출', dueDate: fri, targetClasses: allClasses,
      submissions: { kinder: true, g1: true, g2: true, g3: false, g4: true, g5: false, g6: false },
    },
    {
      id: uid(), title: '생활기록부 점검표 제출', dueDate: today, targetClasses: allClasses,
      submissions: { kinder: true, g1: false, g2: true, g3: true, g4: false, g5: true, g6: true },
    },
    {
      id: uid(), title: '교실 비품 신청서 확인', dueDate: wed, targetClasses: allClasses, submissions: {},
    },
    {
      id: uid(), title: '학년별 방학 과제 안내문 발송', dueDate: addDays(today, 3), targetClasses: allClasses, submissions: {},
    },
  ];

  // 공문 안내: 마감일 기준으로 날짜 행에 표시, 마감 지난 항목은 화면에 표시하지 않음
  const documents = [
    {
      id: uid(), title: '겨울방학 돌봄교실 운영 계획 제출', dueDate: today,
      body: '학년별 신청 현황을 붙임 양식에 작성해 제출해 주세요.',
      attachments: [{ id: uid(), kind: 'link', name: '붙임 양식(공유드라이브 예시)', url: 'https://drive.google.com/', size: 0 }],
    },
    {
      id: uid(), title: '학교폭력 실태조사 결과 보고', dueDate: addDays(today, 1),
      body: '조사 결과를 업무지원팀으로 회신해 주세요.',
    },
    {
      id: uid(), title: '새 학년 교과서 신청', dueDate: addDays(today, 6),
      body: '학년별 필요 수량을 확인해 신청해 주세요.',
    },
    {
      id: uid(), title: '11월 급식 운영 보고', dueDate: addDays(today, -8),
      body: '제출이 끝난 공문 예시예요. 마감일이 지난 항목은 화면에 표시되지 않아요.',
    },
  ];

  const trips = [
    { id: uid(), date: today, name: '김교사', reason: '교육청 연수', place: '교육지원청', time: '13:00~17:00' },
    { id: uid(), date: today, name: '이교사', reason: '현장체험학습 인솔', place: '지역 박물관', time: '09:00~15:00' },
    { id: uid(), date: addDays(today, 1), name: '박교사', reason: '수업 컨설팅', place: '인근 초등학교', time: '14:00~16:00' },
  ];

  // 특별실 예약: 시정표 교시 단위 (start/end는 겹침 검사용 교시 시각)
  const reservations = [
    { id: uid(), room: '체육관', date: today, startPeriodId: 'p2', endPeriodId: 'p3', startPeriodLabel: '2교시', endPeriodLabel: '3교시', start: '09:50', end: '11:20', classLabel: '4학년', purpose: '체육 수업' },
    { id: uid(), room: '체육관', date: today, startPeriodId: 'p5', endPeriodId: 'p5', startPeriodLabel: '5교시', endPeriodLabel: '5교시', start: '13:00', end: '13:40', classLabel: '6학년', purpose: '배구 연습' },
    { id: uid(), room: '과학실', date: today, startPeriodId: 'p1', endPeriodId: 'p1', startPeriodLabel: '1교시', endPeriodLabel: '1교시', start: '09:00', end: '09:40', classLabel: '5학년', purpose: '실험 수업' },
    { id: uid(), room: '도서관', date: addDays(today, 1), startPeriodId: 'p3', endPeriodId: 'p3', startPeriodLabel: '3교시', endPeriodLabel: '3교시', start: '10:40', end: '11:20', classLabel: '1학년', purpose: '독서 행사' },
  ];

  const meetings = [
    {
      id: uid(), date: tue, title: '교직원 회의', agenda: '겨울방학 운영 계획, 급식실 공사 기간 급식 방안',
      decision: '방학 중 돌봄교실은 2개 반 운영, 공사 기간은 도시락 급식', done: true,
    },
    {
      id: uid(), date: addDays(today, 5), title: '학년 부장 회의', agenda: '새 학년 교육과정 편성 협의',
      decision: '', done: false,
    },
    {
      id: uid(), date: addDays(today, -6), title: '업무지원팀 회의', agenda: '방학 중 공사 일정 공유',
      decision: '공사 기간 교무실은 도서관으로 임시 이동', done: true,
    },
  ];

  // 하단: 공유드라이브 폴더 4개 (예시 링크)
  const driveFolders = [
    { id: uid(), name: '업무자료', url: 'https://drive.google.com/', order: '1' },
    { id: uid(), name: '학급운영', url: 'https://drive.google.com/', order: '2' },
    { id: uid(), name: '행사사진', url: 'https://drive.google.com/', order: '3' },
    { id: uid(), name: '양식모음', url: 'https://drive.google.com/', order: '4' },
  ];

  // 상단 공공데이터 예시 (실연동에서는 Apps Script가 publicData/today 문서에 써 줌)
  const publicData = {
    date: today,
    weather: {
      condition: '흐림', temp: 7, minTemp: 2, maxTemp: 11, pop: 20,
      humidity: 75, windSpeed: 3.6, feelsLike: 2, uvIndex: 0,
    },
    air: {
      grade: '보통', regionName: '충청남도',
      pm10: { value: 7, grade: '좋음' },
      pm25: { value: 1, grade: '좋음' },
      o3: { value: 33, grade: '보통' },
      no2: { value: 5, grade: '좋음' },
    },
    meal: {
      menu: ['현미밥', '된장국', '닭갈비', '시금치나물', '깍두기', '우유'],
      calories: '612.4 Kcal',
    },
    updatedAt: `${today} 07:00`,
  };

  return {
    settings: structuredClone(DEFAULT_SETTINGS),
    publicData,
    events, notices, tasks, documents, trips, reservations, meetings, driveFolders,
    lastSync: `${today} 07:00`,
  };
}
