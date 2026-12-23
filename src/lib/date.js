export const DAY_NAMES = ['월', '화', '수', '목', '금', '토', '일'];

export function toISODate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function todayISO() {
  return toISODate(new Date());
}

export function addDays(iso, n) {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + n);
  return toISODate(d);
}

// 월요일 시작 주간 날짜 7개
export function weekDates(anchorISO = todayISO()) {
  const d = new Date(`${anchorISO}T00:00:00`);
  const dow = (d.getDay() + 6) % 7; // 월=0
  const monday = addDays(anchorISO, -dow);
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

// 해당 월 달력 셀 (월요일 시작, 앞뒤 달 포함 6주)
export function monthCells(anchorISO = todayISO()) {
  const d = new Date(`${anchorISO}T00:00:00`);
  const first = toISODate(new Date(d.getFullYear(), d.getMonth(), 1));
  const start = weekDates(first)[0];
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

export function formatKoreanDate(iso) {
  const d = new Date(`${iso}T00:00:00`);
  const dow = DAY_NAMES[(d.getDay() + 6) % 7];
  return `${d.getMonth() + 1}월 ${d.getDate()}일 (${dow})`;
}

export function formatFullDate(iso) {
  const d = new Date(`${iso}T00:00:00`);
  const dow = DAY_NAMES[(d.getDay() + 6) % 7];
  return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 ${dow}요일`;
}

// 행사 동기화가 멈췄는지: 평일 근무 시간에 마지막 동기화가 3시간 넘게 지났을 때만 true.
// 밤사이에는 동기화가 없으므로 아침 7시부터 센다 (첫 동기화 전 오경보 방지)
export function isSyncStale(lastSync, now = new Date()) {
  const day = now.getDay();
  if (day === 0 || day === 6 || now.getHours() >= 18) return false;
  const m = String(lastSync || '').match(/(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/);
  const last = m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime() : 0;
  const morning = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 7).getTime();
  return now.getTime() - Math.max(last, morning) > 3 * 3600000;
}

export function uid() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
