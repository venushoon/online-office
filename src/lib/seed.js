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
  ];

  const notices = [
    {
      id: uid(), date: today, title: '겨울방학 계획서 제출 안내',
      body: '학년별 계획서를 금요일까지 공유드라이브에 올려 주세요.', pinned: true,
      attachments: [{ id: uid(), kind: 'link', name: '공유드라이브 업무자료 폴더(예시)', url: 'https://drive.google.com/', size: 0 }],
    },
    { id: uid(), date: today, title: '급식실 공사 안내', body: '다음 주 월요일부터 3일간 급식실 공사로 도시락 급식을 합니다.', pinned: false },
  ];

  const allClasses = CLASSES.map((c) => c.id);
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
      id: uid(), title: '교실 비품 신청', dueDate: addDays(today, 3), targetClasses: ['g1', 'g2', 'g3', 'g4', 'g5', 'g6'],
      submissions: { g1: false, g2: false, g3: true, g4: false, g5: false, g6: false },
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
  ];

  const driveFiles = [
    { id: uid(), name: '겨울방학 계획서 양식.hwpx', folder: '업무자료', modifiedAt: `${today} 08:12`, url: '#' },
    { id: uid(), name: '12월 월중행사표.pdf', folder: '월중행사', modifiedAt: `${addDays(today, -1)} 16:40`, url: '#' },
    { id: uid(), name: '교직원 회의록(12월).docx', folder: '회의록', modifiedAt: `${addDays(today, -2)} 17:05`, url: '#' },
    { id: uid(), name: '특별실 사용 안내.hwpx', folder: '업무자료', modifiedAt: `${addDays(today, -5)} 09:30`, url: '#' },
  ];

  return {
    events, notices, tasks, trips, reservations, meetings, driveFiles,
    lastSync: `${today} 07:00`,
  };
}
