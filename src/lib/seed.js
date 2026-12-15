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

// 오늘 날짜 기준으로 만든 가상 예시 데이터 (실제 학교·실명 아님)
export function makeSeed() {
  const today = todayISO();
  const week = weekDates(today);
  const [mon, tue, wed, thu, fri] = week;

  const events = [
    { id: uid(), date: mon, title: '전교 아침 조회', time: '08:40', place: '운동장' },
    { id: uid(), date: tue, title: '3학년 현장체험학습', time: '09:00', place: '지역 박물관' },
    { id: uid(), date: tue, title: '교직원 회의', time: '15:00', place: '교무실' },
    { id: uid(), date: wed, title: '독서 행사: 동생아, 놀자', time: '10:30', place: '도서관' },
    { id: uid(), date: thu, title: '5~6학년 무용 수업', time: '3~4교시', place: '체육관' },
    { id: uid(), date: fri, title: '나이스 마감', time: '17:00', place: '' },
    { id: uid(), date: addDays(today, 7), title: '학부모 공개수업', time: '10:00', place: '각 교실' },
    { id: uid(), date: addDays(today, 12), title: '학교운영위원회', time: '16:00', place: '회의실' },
    { id: uid(), date: addDays(today, -3), title: '교육과정 협의회', time: '15:30', place: '교무실' },
    { id: uid(), date: addDays(today, 4), title: '전교 학생다모임', time: '10:40', place: '체육관' },
    { id: uid(), date: addDays(today, 9), title: '방과후학교 발표회', time: '14:00', place: '다목적실' },
    { id: uid(), date: addDays(today, 15), title: '학교폭력예방교육', time: '09:00', place: '각 교실' },
    { id: uid(), date: addDays(today, 18), title: '겨울방학식', time: '10:00', place: '체육관' },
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
      id: uid(), title: '겨울방학 계획서 제출', dueDate: fri, useSubmissionCheck: true,
      targetClasses: allClasses,
      submissions: { kinder: true, g1: true, g2: true, g3: false, g4: true, g5: false, g6: false },
    },
    {
      id: uid(), title: '생활기록부 점검표 제출', dueDate: today, useSubmissionCheck: true,
      targetClasses: allClasses,
      submissions: { kinder: true, g1: false, g2: true, g3: true, g4: false, g5: true, g6: true },
    },
    {
      id: uid(), title: '교실 비품 신청서 확인', dueDate: wed, useSubmissionCheck: false,
      targetClasses: allClasses, submissions: {},
    },
    {
      id: uid(), title: '학년별 방학 과제 안내문 발송', dueDate: addDays(today, 3), useSubmissionCheck: false,
      targetClasses: allClasses, submissions: {},
    },
  ];

  // 공문 안내: 마감일 기준으로 날짜 행에 표시, 지난 마감은 흐리게 아래로
  const documents = [
    {
      id: uid(), title: '겨울방학 돌봄교실 운영 계획 제출', dueDate: today,
      target: '담임교사', body: '학년별 신청 현황을 붙임 양식에 작성해 제출해 주세요.',
      attachments: [{ id: uid(), kind: 'link', name: '붙임 양식(공유드라이브 예시)', url: 'https://drive.google.com/', size: 0 }],
    },
    {
      id: uid(), title: '학교폭력 실태조사 결과 보고', dueDate: addDays(today, 1),
      target: '전 교직원', body: '조사 결과를 업무지원팀으로 회신해 주세요.',
    },
    {
      id: uid(), title: '새 학년 교과서 신청', dueDate: addDays(today, 6),
      target: '학년부장', body: '학년별 필요 수량을 확인해 신청해 주세요.',
    },
    {
      id: uid(), title: '11월 급식 운영 보고', dueDate: addDays(today, -8),
      target: '업무지원팀', body: '제출이 끝난 공문 예시예요. 마감일이 지나면 이렇게 흐려져 아래로 내려갑니다.',
    },
  ];

  const trips = [
    { id: uid(), date: today, name: '김교사', reason: '교육청 연수', place: '교육지원청', time: '13:00~17:00' },
    { id: uid(), date: today, name: '이교사', reason: '현장체험학습 인솔', place: '지역 박물관', time: '09:00~15:00' },
    { id: uid(), date: addDays(today, 1), name: '박교사', reason: '수업 컨설팅', place: '인근 초등학교', time: '14:00~16:00' },
  ];

  const reservations = [
    { id: uid(), room: '체육관', date: today, start: '10:00', end: '11:30', classLabel: '4학년', purpose: '체육 수업' },
    { id: uid(), room: '체육관', date: today, start: '13:00', end: '14:00', classLabel: '6학년', purpose: '배구 연습' },
    { id: uid(), room: '과학실', date: today, start: '09:00', end: '10:00', classLabel: '5학년', purpose: '실험 수업' },
    { id: uid(), room: '도서관', date: addDays(today, 1), start: '10:30', end: '11:30', classLabel: '1학년', purpose: '독서 행사' },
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

  return {
    events, notices, tasks, documents, trips, reservations, meetings, driveFolders,
    lastSync: `${today} 07:00`,
  };
}
