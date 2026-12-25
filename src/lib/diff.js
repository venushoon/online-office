// 저장할 때 '내가 바꾼 것'만 골라내기 위한 비교 도우미.
// 옛 문서에 없던 필드가 빈 값으로 채워진 것은 바뀐 것으로 보지 않는다.
const isBlank = (v) => v === undefined || v === null || v === false || v === ''
  || (Array.isArray(v) && v.length === 0);

// 객체는 키 순서와 상관없이 같은 문자열이 되게 한다
function stable(v) {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort()
      .map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

export const sameValue = (a, b) => (isBlank(a) && isBlank(b)) || stable(a) === stable(b);

export const changedKeys = (before, after) => Object.keys(after).filter((k) => !sameValue(before?.[k], after[k]));

// 창을 연 뒤 다른 사람이 바꾼 칸 가운데, 내가 다른 값으로 덮으려는 칸
const NOT_CONTENT = ['confirmations', 'updatedBy', 'updatedAt'];
export const conflictKeys = (opened, current, patch) => Object.keys(patch).filter((k) => !NOT_CONTENT.includes(k)
  && !sameValue(opened?.[k], current?.[k]) && !sameValue(current?.[k], patch[k]));
