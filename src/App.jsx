import { createPortal } from 'react-dom';
import { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { useDashboard, nowStamp, OVERDUE_DAYS, TRASH_DAYS } from './lib/useDashboard.js';
import { CLASSES, ROOMS, DEFAULT_PERIODS } from './lib/seed.js';
import {
  DAY_NAMES, todayISO, weekDates, monthCells, addDays,
  formatKoreanDate, formatFullDate, isSyncStale, uid,
} from './lib/date.js';
import {
  MAX_PHOTOS, MAX_FILE_BYTES, MAX_TOTAL_BYTES, MAX_DRIVE_FILE_BYTES,
  formatBytes, attachmentsBytes, validateAttachments, driveFolderId, rawFileAttachment, uploadViaAppsScript,
  compressPhoto, fileToAttachment, linkToAttachment,
} from './lib/attachments.js';
import { sameValue, changedKeys } from './lib/diff.js';

const SCHOOL_NAME = import.meta.env.VITE_SCHOOL_NAME || '온라인교무실';

/* ---------- 시정표(교시) ---------- */
function getPeriods(settings) {
  return settings?.periods?.length ? settings.periods : DEFAULT_PERIODS;
}
// 시간 단위 기존 예약을 시정표 교시 범위로 환산
function inferPeriodRange(reservation, periods) {
  const byId = (id) => periods.find((pd) => pd.id === id);
  let first = byId(reservation?.startPeriodId);
  let last = byId(reservation?.endPeriodId);
  if ((!first || !last) && reservation?.start && reservation?.end) {
    const overlapping = periods.filter((pd) => reservation.start < pd.end && pd.start < reservation.end);
    first = first || overlapping[0];
    last = last || overlapping[overlapping.length - 1];
  }
  if (!first && !last) return null;
  first = first || last;
  last = last || first;
  if (periods.indexOf(first) > periods.indexOf(last)) [first, last] = [last, first];
  return { first, last };
}
function periodRangeLabel(firstLabel, lastLabel) {
  if (!firstLabel) return '';
  if (!lastLabel || firstLabel === lastLabel) return firstLabel;
  const a = /^(\d+)교시$/.exec(firstLabel);
  const b = /^(\d+)교시$/.exec(lastLabel);
  if (a && b) return `${a[1]}~${b[1]}교시`;
  return `${firstLabel}~${lastLabel}`;
}
function reservationLabel(reservation, periods) {
  const range = inferPeriodRange(reservation, periods);
  if (range) return periodRangeLabel(range.first.label, range.last.label);
  if (reservation.startPeriodLabel) {
    return periodRangeLabel(reservation.startPeriodLabel, reservation.endPeriodLabel);
  }
  return reservation.start && reservation.end ? `${reservation.start}~${reservation.end}` : '';
}
// 겹침 검사용 시각 범위: 시정표가 바뀌어도 교시 기준으로 다시 계산
function reservationTimeRange(reservation, periods) {
  const range = inferPeriodRange(reservation, periods);
  if (range) return { start: range.first.start, end: range.last.end };
  return { start: reservation.start || '', end: reservation.end || '' };
}

function Panel({ title, badge, children, action, className = '' }) {
  return (
    <section className={`panel ${className}`}>
      <header className="panel-head">
        <h2>{title}</h2>
        {badge && <span className="panel-badge">{badge}</span>}
        <span className="panel-head-spacer" />
        {action}
      </header>
      <div className="panel-body">{children}</div>
    </section>
  );
}
async function confirmDelete(actions, collection, id, label = '이 항목') {
  if (!window.confirm(`${label} 삭제할까요?\n${TRASH_DAYS}일 동안 화면 맨 아래 '삭제한 글'에서 되살릴 수 있어요.`)) return;
  try { await actions.deleteItem(collection, id); }
  catch (err) { window.alert(`삭제하지 못했어요: ${err.message}`); }
}
// 할일·공문 완료 표시 (교직원 누구나, 다시 누르면 취소)
function DoneCheck({ kind, item, who, actions }) {
  const [busy, setBusy] = useState(false);
  const by = item.doneBy ? who.roster.find((m) => m.id === item.doneBy)?.name || item.doneBy : '';
  return (
    <input type="checkbox" className="done-check" checked={Boolean(item.done)} disabled={busy}
      aria-label={`${item.title} 완료`} title={item.done ? `완료${by ? ` · ${by}` : ''} ${item.doneAt || ''}` : '끝났으면 체크'}
      onChange={async (e) => {
        setBusy(true);
        try { await actions.setDone(kind, item.id, e.target.checked, who.me); }
        catch (err) { window.alert(`완료 표시를 저장하지 못했어요: ${err.message}`); }
        finally { setBusy(false); }
      }} />
  );
}
function OlderButton({ name, label, data, actions }) {
  if (!data.older?.[name]) return null;
  return <button type="button" className="btn btn-small older-btn" onClick={() => actions.loadOlder(name)}>이전 {label} 더 보기</button>;
}
// 화면을 켜 둔 채로도 경고가 뜨도록 스스로 1분마다 다시 확인한다
function SyncWarning({ lastSync }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(id);
  }, []);
  return isSyncStale(lastSync, now)
    ? <p className="error banner">행사 동기화가 3시간 넘게 안 됐어요. Apps Script 실행 기록을 확인해 주세요.</p>
    : null;
}
// 연결이 끊기거나 저장이 밀리면 알려 준다 (설정·입력 창이 닫힌 뒤에도 보이게 화면 아래에 고정)
function SaveStatus({ online, unsynced, writeError, clearWriteError }) {
  if (online && !unsynced && !writeError) return null;
  return (
    <div className="save-status" role="status">
      {unsynced > 0 && <p>아직 서버에 저장되지 않은 내용이 {unsynced}건 있어요. 연결되면 자동으로 저장돼요. 그 전에 새로고침하거나 탭을 닫으면 사라져요.</p>}
      {!unsynced && !online && <p>인터넷 연결이 끊겼어요. 지금 입력하는 내용은 연결될 때까지 저장되지 않아요.</p>}
      {writeError && <p>{writeError} <button type="button" className="btn btn-mini" onClick={clearWriteError}>닫기</button></p>}
    </div>
  );
}
const nameOf = (who, email) => who.roster.find((m) => m.id === email)?.name || email || '';

// 할일마다 '학급별 제출 받기'를 정한다. 값이 없는 예전 할일은 설정의 기본값을 따른다
const usesClassCheck = (task, settings) => Boolean(task?.classCheck ?? settings.useClassCheck);

/* ---------- 내가 볼 것: 아직 확인하지 않은 글 + 오늘·내일 마감 ---------- */
const KIND_NAMES = {
  notices: '공지', tasks: '할일', documents: '공문', trips: '부재', meetings: '회의록', reservations: '예약',
};
function MyPanel({ data, actions, who, today, classes, settings }) {
  const [openKey, setOpenKey] = useState('');
  const [busy, setBusy] = useState('');
  const tomorrow = addDays(today, 1);
  const rows = ['notices', 'tasks', 'documents'].flatMap((kind) => (data[kind] || []).map((item) => {
    const targets = item.confirmTargets || [];
    const toConfirm = Boolean(item.confirmRequired) && (!targets.length || targets.includes(who.me))
      && !item.confirmations?.[who.me];
    const submitted = kind === 'tasks' && usesClassCheck(item, settings) && classes.every((c) => item.submissions?.[c.id]);
    const due = kind !== 'notices' && !item.done && !submitted && (item.dueDate === today || item.dueDate === tomorrow);
    return { kind, item, toConfirm, due, key: `${kind}-${item.id}` };
  })).filter((r) => r.toConfirm || r.due)
    .sort((a, b) => Number(b.due) - Number(a.due)
      || String(a.item.dueDate || a.item.date).localeCompare(String(b.item.dueDate || b.item.date)));
  if (!rows.length) return null;
  const shown = rows.find((r) => r.key === openKey);
  const run = async (key, fn) => {
    setBusy(key);
    try { await fn(); }
    catch (err) { window.alert(`저장하지 못했어요: ${err.message}`); }
    finally { setBusy(''); }
  };
  const confirmButton = (r) => r.toConfirm && (
    <button type="button" className="btn btn-mini confirm-btn" disabled={busy === r.key}
      onClick={() => run(r.key, () => actions.toggleConfirm(r.kind, r.item.id, who.me, true))}>확인</button>
  );
  return (
    <Panel className="panel-mine" title="내가 볼 것" badge={`${rows.length}건`}>
      <ul className="mine-list">
        {rows.map((r) => (
          <li key={r.key}>
            {r.kind !== 'notices' && <DoneCheck kind={r.kind} item={r.item} who={who} actions={actions} />}
            <span className="label">{KIND_NAMES[r.kind]}</span>
            <button type="button" className="mine-title" onClick={() => setOpenKey(r.key)}>{r.item.title}</button>
            {r.due && <span className="deadline-tag urgent">{deadlineInfo(r.item.dueDate, today).label}</span>}
            {confirmButton(r)}
          </li>
        ))}
      </ul>
      {shown && (
        <Modal title={shown.item.title} onClose={() => setOpenKey('')}>
          {shown.kind !== 'notices' && <p className="hint">{formatKoreanDate(shown.item.dueDate)}</p>}
          {shown.item.body && <p className="mine-body">{shown.item.body}</p>}
          <AttachmentList attachments={shown.item.attachments} />
          <div className="modal-actions">{confirmButton(shown)}</div>
        </Modal>
      )}
    </Panel>
  );
}

/* ---------- 삭제한 글 ---------- */
function TrashModal({ actions, who, settings, onClose }) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () => actions.listDeleted().then(setItems)
    .catch((err) => { setItems([]); setError(`불러오지 못했어요: ${err.message}`); });
  // 데모는 저장이 다음 화면 갱신에 반영되므로 actions가 바뀔 때마다가 아니라 직접 다시 부른다
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 반복 예약을 한 번에 지운 것은 한 줄로 묶는다
  const groups = [...(items || []).reduce((map, x) => {
    const key = x.seriesId ? `${x.seriesId}|${x.deletedAt}` : `${x.kind}-${x.id}`;
    return map.set(key, [...(map.get(key) || []), x]);
  }, new Map())];
  const periods = getPeriods(settings);
  const titleOf = (list) => {
    const x = list[0];
    if (x.kind === 'reservations') {
      const dates = list.map((r) => r.date).sort();
      return `${x.room} ${formatKoreanDate(dates[0])} ${reservationLabel(x, periods)} ${x.classLabel || ''}${list.length > 1 ? ` 외 ${list.length - 1}일` : ''}`;
    }
    return x.title || `${x.name || ''} ${x.type || ''}`;
  };
  const ids = (list) => list.map((x) => x.id);
  const act = async (fn, done) => {
    setBusy(true); setError('');
    try {
      await fn();
      setItems((prev) => prev.filter((x) => !done.includes(x.id)));
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };
  const restore = (list) => {
    const { kind } = list[0];
    if (kind !== 'reservations') return act(() => actions.restoreItems(kind, ids(list)), ids(list));
    const free = [];
    return act(async () => {
      // 지운 사이에 같은 교시가 다시 예약됐으면 되살리지 않는다
      const dates = list.map((r) => r.date).sort();
      const booked = await actions.findReservations({ from: dates[0], to: dates[dates.length - 1] });
      list.forEach((r) => {
        const mine = reservationTimeRange(r, periods);
        const taken = booked.some((b) => {
          const other = reservationTimeRange(b, periods);
          return b.room === r.room && b.date === r.date && mine.start < other.end && other.start < mine.end;
        });
        if (!taken) free.push(r.id);
      });
      if (!free.length) throw new Error('그 교시에 다른 예약이 있어 되살릴 수 없어요.');
      await actions.restoreItems(kind, free);
      if (free.length < list.length) window.alert(`${list.length - free.length}일은 다른 예약이 있어 되살리지 않았어요.`);
    }, free);
  };
  return (
    <Modal title="삭제한 글" onClose={onClose}>
      <p className="hint modal-hint">지운 지 {TRASH_DAYS}일 안의 글이에요. 개인정보를 잘못 올린 글은 ‘완전 삭제’해 주세요.</p>
      {items === null && <p className="empty">불러오는 중이에요…</p>}
      {items?.length === 0 && !error && <p className="empty">삭제한 글이 없어요.</p>}
      {groups.map(([key, list]) => (
        <div key={key} className="row-item">
          <div className="row-main">
            <strong><span className="label">{KIND_NAMES[list[0].kind]}</span>{titleOf(list)}</strong>
            <span>{nameOf(who, list[0].deletedBy)} · {list[0].deletedAt.slice(5)} 삭제</span>
          </div>
          <span className="head-actions">
            <button type="button" className="btn btn-mini" disabled={busy} onClick={() => restore(list)}>되살리기</button>
            <button type="button" className="btn btn-mini" disabled={busy}
              onClick={() => { if (window.confirm('완전히 삭제할까요? 되살릴 수 없어요.')) act(() => actions.purgeItems(list[0].kind, ids(list)), ids(list)); }}>완전 삭제</button>
          </span>
        </div>
      ))}
      {error && <p className="error">{error}</p>}
    </Modal>
  );
}

/* ---------- 선생님별 확인 ---------- */
// who: { me: 내 이메일, roster: [{id, name}], isAdmin }
const DEMO_MEMBERS = [
  { id: 'admin@demo', name: '관리자' }, { id: 'me@demo', name: '김교사' }, { id: 'lee@demo', name: '이교사' },
  { id: 'park@demo', name: '박교사' }, { id: 'choi@demo', name: '최교사' }, { id: 'jung@demo', name: '정교사' },
];
function ConfirmBar({ kind, item, who, actions }) {
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  if (!item.confirmRequired) return null;
  // 대상이 비어 있으면 전체. 현황은 관리자와 글을 올린 사람만 봄
  const picked = item.confirmTargets || [];
  const targets = picked.length ? who.roster.filter((m) => picked.includes(m.id)) : who.roster;
  const isTarget = !picked.length || picked.includes(who.me);
  const canSee = who.isAdmin || item.createdBy === who.me;
  if (!isTarget && !canSee) return null;
  const done = Boolean(item.confirmations?.[who.me]);
  const checked = targets.filter((m) => item.confirmations?.[m.id]);
  const waiting = targets.filter((m) => !item.confirmations?.[m.id]);
  const all = targets.length > 0 && waiting.length === 0;
  return (
    <div className="confirm-bar">
      {isTarget && (
        <button type="button" className={`btn btn-mini confirm-btn${done ? ' done' : ''}`} disabled={busy}
          aria-pressed={done} title={done ? '다시 누르면 취소돼요' : '확인했다고 표시하기'}
          onClick={async () => {
            setBusy(true);
            try { await actions.toggleConfirm(kind, item.id, who.me, !done); }
            catch (err) { window.alert(`확인 표시를 저장하지 못했어요: ${err.message}`); }
            finally { setBusy(false); }
          }}>
          {done ? '✓ 확인함' : '확인'}
        </button>
      )}
      {canSee && (
        <button type="button" className="confirm-count" onClick={() => setOpen(true)}>
          {all ? '✓ 전원 확인' : `현황 ${checked.length}/${targets.length}`}
        </button>
      )}
      {open && createPortal(
        <Modal title={`확인 현황 · ${item.title}`} onClose={() => setOpen(false)}>
          <div className="confirm-status">
            <h4>아직 안 본 선생님 {waiting.length}명</h4>
            <div className="confirm-names">
              {waiting.map((m) => <span key={m.id} className="confirm-cell">{m.name || m.id}</span>)}
              {waiting.length === 0 && <span className="hint">모두 확인했어요.</span>}
            </div>
            <h4>확인한 선생님 {checked.length}명</h4>
            <div className="confirm-names">
              {checked.map((m) => (
                <span key={m.id} className="confirm-cell done">{m.name || m.id} <small>{String(item.confirmations[m.id]).slice(5)}</small></span>
              ))}
              {checked.length === 0 && <span className="hint">아직 없어요.</span>}
            </div>
          </div>
        </Modal>, document.body)}
    </div>
  );
}

// 확인 받을 선생님 고르기. value가 null이면 전체(나중에 추가된 선생님 포함)
function TargetPicker({ roster, value, onChange }) {
  const sorted = [...roster].sort((a, b) => (a.name || a.id).localeCompare(b.name || b.id, 'ko'));
  const toggle = (id) => {
    const current = value ?? roster.map((m) => m.id);
    const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
    onChange(roster.every((m) => next.includes(m.id)) ? null : next);
  };
  return (
    <div className="target-picker">
      <label className="check-toggle">
        <input type="checkbox" checked={value === null} onChange={() => onChange(value === null ? [] : null)} />
        전체 선택 ({value === null ? roster.length : roster.filter((m) => value.includes(m.id)).length}/{roster.length}명)
      </label>
      <div className="target-list">
        {sorted.map((m) => (
          <label key={m.id} className="target-item">
            <input type="checkbox" checked={value === null || value.includes(m.id)} onChange={() => toggle(m.id)} />
            {m.name || m.id}
          </label>
        ))}
      </div>
    </div>
  );
}

/* ---------- 첨부 (사진·파일·링크) ---------- */
function driveThumb(url, name = '') {
  if (!/\.(png|jpe?g|gif|webp|bmp)$/i.test(name)) return '';
  const m = String(url || '').match(/\/d\/([A-Za-z0-9_-]+)/);
  return m ? `https://drive.google.com/thumbnail?id=${m[1]}&sz=w1600` : '';
}
function AttachmentList({ attachments, compact = false }) {
  const [lightbox, setLightbox] = useState(null);
  useEffect(() => {
    if (!lightbox) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setLightbox(null); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [lightbox]);
  if (!attachments?.length) return null;
  if (compact) {
    // 주중행사 열 안에서는 첨부를 파일명 한 줄 링크로만 표시
    return (
      <div className="attachments compact">
        {attachments.map((a) => (
          <div key={a.id} className="attach-row">
            {a.kind === 'photo' || driveThumb(a.url, a.name) ? (
              <button type="button" className="attach-file-link" title={`${a.name} 크게 보기`} onClick={() => setLightbox({ ...a, dataUrl: a.dataUrl || driveThumb(a.url, a.name) })}>
                🖼 {a.name}
              </button>
            ) : a.kind === 'link' ? (
              <a href={a.url} target="_blank" rel="noreferrer" title={a.name}>🔗 {a.name}</a>
            ) : (
              <a href={a.dataUrl} download={a.name} title={a.name}>📎 {a.name}</a>
            )}
            {a.kind === 'file' && <span className="attach-size">{formatBytes(a.size)}</span>}
          </div>
        ))}
        {lightbox && (
          <div className="lightbox" role="dialog" aria-label="사진 크게 보기" onClick={() => setLightbox(null)}>
            <figure onClick={(e) => e.stopPropagation()}>
              <img src={lightbox.dataUrl} alt={lightbox.name} />
              <figcaption>
                <span>{lightbox.name}</span>
                <a href={lightbox.url || lightbox.dataUrl} target="_blank" rel="noreferrer">원본 열기</a>
                <button type="button" className="btn btn-mini" onClick={() => setLightbox(null)}>닫기</button>
              </figcaption>
            </figure>
          </div>
        )}
      </div>
    );
  }
  const photos = attachments.filter((a) => a.kind === 'photo' || driveThumb(a.url, a.name));
  const rest = attachments.filter((a) => !(a.kind === 'photo' || driveThumb(a.url, a.name)));
  return (
    <div className="attachments">
      {photos.length > 0 && (
        <div className="attach-photos">
          {photos.map((a) => (
            <button
              key={a.id} type="button" className="attach-thumb"
              title={`${a.name} 크게 보기`} onClick={() => setLightbox({ ...a, dataUrl: a.dataUrl || driveThumb(a.url, a.name) })}
            >
              <img src={a.dataUrl || driveThumb(a.url, a.name)} alt={a.name} loading="lazy" />
            </button>
          ))}
        </div>
      )}
      {rest.map((a) => (
        <div key={a.id} className="attach-row">
          {a.kind === 'link' ? (
            <a href={a.url} target="_blank" rel="noreferrer">🔗 {a.name}</a>
          ) : (
            <a href={a.dataUrl} download={a.name}>📎 {a.name}</a>
          )}
          {a.kind === 'file' && <span className="attach-size">{formatBytes(a.size)}</span>}
        </div>
      ))}
      {lightbox && (
        <div className="lightbox" role="dialog" aria-label="사진 크게 보기" onClick={() => setLightbox(null)}>
          <figure onClick={(e) => e.stopPropagation()}>
            <img src={lightbox.dataUrl} alt={lightbox.name} />
            <figcaption>
              <span>{lightbox.name}</span>
              <a href={lightbox.url || lightbox.dataUrl} target="_blank" rel="noreferrer">원본 열기</a>
              <button type="button" className="btn btn-mini" onClick={() => setLightbox(null)}>닫기</button>
            </figcaption>
          </figure>
        </div>
      )}
    </div>
  );
}

function AttachmentPicker({ attachments, onChange, settings }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkName, setLinkName] = useState('');

  const scriptMode = Boolean(settings?.uploadUrl && settings?.attachmentFolder);

  const addAttachments = (next) => {
    const merged = [...attachments, ...next];
    const problem = scriptMode ? (merged.length > 6 ? '첨부는 항목당 6개까지 가능해요.' : '') : validateAttachments(merged);
    if (problem) { setError(problem); return false; }
    setError('');
    onChange(merged);
    return true;
  };

  const onPhotos = async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    if (!files.length) return;
    const room = MAX_PHOTOS - attachments.filter((a) => a.kind === 'photo').length;
    if (room <= 0) { setError(`사진은 항목당 ${MAX_PHOTOS}장까지 첨부할 수 있어요.`); return; }
    setBusy(true);
    try {
      const compressed = [];
      for (const file of files.slice(0, room)) compressed.push(scriptMode ? { ...(await compressPhoto(file, 800 * 1024)), pendingDrive: true } : await compressPhoto(file));
      if (addAttachments(compressed) && files.length > room) setError(`사진은 ${MAX_PHOTOS}장까지라 앞의 ${room}장만 넣었어요.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const onFiles = async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    if (!files.length) return;
    setBusy(true);
    try {
      const converted = [];
      for (const file of files) converted.push(scriptMode ? await rawFileAttachment(file, 'file') : await fileToAttachment(file));
      addAttachments(converted);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const onAddLink = () => {
    try {
      if (addAttachments([linkToAttachment(linkUrl, linkName)])) {
        setLinkUrl(''); setLinkName(''); setLinkOpen(false);
      }
    } catch (err) {
      setError(err.message);
    }
  };

  const remove = (id) => { setError(''); onChange(attachments.filter((a) => a.id !== id)); };
  const total = attachmentsBytes(attachments);

  return (
    <div className="attach-picker">
      <div className="attach-actions">
        <label className="btn btn-small attach-btn">
          사진 첨부
          <input type="file" accept="image/*" multiple hidden onChange={onPhotos} disabled={busy} />
        </label>
        <label className="btn btn-small attach-btn">
          파일 첨부
          <input type="file" multiple hidden onChange={onFiles} disabled={busy} />
        </label>
        <button type="button" className="btn btn-small" onClick={() => setLinkOpen(!linkOpen)}>링크 첨부</button>
        {busy && <span className="attach-note">첨부 준비 중…</span>}
        {total > 0 && <span className="attach-note">{formatBytes(total)}{scriptMode ? '' : ` / ${formatBytes(MAX_TOTAL_BYTES)}`}</span>}
      </div>
      {linkOpen && (
        <div className="attach-link-form">
          <input value={linkUrl} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onAddLink(); } }} onChange={(e) => setLinkUrl(e.target.value)} placeholder="링크 주소 (공유드라이브 등)" />
          <input value={linkName} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onAddLink(); } }} onChange={(e) => setLinkName(e.target.value)} placeholder="링크 이름 (선택)" />
          <button type="button" className="btn btn-small" onClick={onAddLink}>링크 추가</button>
        </div>
      )}
      {attachments.length > 0 && (
        <ul className="attach-draft">
          {attachments.map((a) => (
            <li key={a.id}>
              {a.kind === 'photo'
                ? <img className="attach-draft-thumb" src={a.dataUrl} alt="" />
                : <span className="attach-draft-icon">{a.kind === 'link' ? '🔗' : '📎'}</span>}
              <span className="attach-draft-name">{a.name}</span>
              {a.kind !== 'link' && <span className="attach-size">{formatBytes(a.size)}</span>}
              <button type="button" className="slot-x" aria-label={`${a.name} 첨부 삭제`} onClick={() => remove(a.id)}>×</button>
            </li>
          ))}
        </ul>
      )}
      <p className="attach-note">
        {scriptMode
          ? `사진(최대 ${MAX_PHOTOS}장)과 파일(${formatBytes(MAX_DRIVE_FILE_BYTES)} 이하)은 학교 드라이브에 저장돼요. 사진은 링크를 아는 사람이면 누구나 볼 수 있고 글을 지워도 드라이브에 남으니, 학생 얼굴이나 개인정보가 담긴 사진은 올리지 마세요.`
          : `사진은 자동으로 줄여서 저장해요(최대 ${MAX_PHOTOS}장). 파일은 ${formatBytes(MAX_FILE_BYTES)} 이하만 직접 첨부되고, 큰 파일은 공유드라이브에 올리고 링크로 첨부해 주세요.`}
      </p>
      {error && <p className="error">{error}</p>}
    </div>
  );
}


/* ---------- 상단 공공데이터: 날씨 · 대기질 · 오늘 급식 ----------
   실연동에서는 Apps Script가 publicData/today 문서에 써 주고 화면은 읽기만 한다.
   API 키는 브라우저에 내려오지 않는다. */
const AIR_GRADE_CLASS = { '좋음': 'good', '보통': 'normal', '나쁨': 'bad', '매우나쁨': 'very-bad' };
const AIR_ITEMS = [
  { key: 'pm10', label: '미세먼지', sub: 'PM10', unit: '㎍/㎥', cuts: [30, 80, 150] },
  { key: 'pm25', label: '초미세먼지', sub: 'PM2.5', unit: '㎍/㎥', cuts: [15, 35, 75] },
  { key: 'o3', label: '오존', sub: 'O₃', unit: 'ppb', cuts: [30, 90, 150] },
  { key: 'no2', label: '이산화질소', sub: 'NO₂', unit: 'ppb', cuts: [30, 60, 200] },
];
function airGradeOf(value, cuts) {
  if (value == null || Number.isNaN(Number(value))) return '';
  const v = Number(value);
  return v <= cuts[0] ? '좋음' : v <= cuts[1] ? '보통' : v <= cuts[2] ? '나쁨' : '매우나쁨';
}
// air.pm10이 숫자(옛 형식)여도, {value, grade} 객체여도 같은 모양으로 맞춘다
function airItem(air, spec) {
  const raw = air?.[spec.key];
  const value = raw && typeof raw === 'object' ? raw.value : raw;
  const grade = (raw && typeof raw === 'object' && raw.grade) || airGradeOf(value, spec.cuts);
  return { ...spec, value: value ?? null, grade };
}
// 신호등 점 3개 중 켜질 자리: 좋음 0, 보통 1, 나쁨·매우나쁨 2
const AIR_GRADE_DOT = { '좋음': 0, '보통': 1, '나쁨': 2, '매우나쁨': 2 };
function mealCalories(calories) {
  if (!calories) return '';
  const n = parseFloat(String(calories).replace(/[^0-9.]/g, ''));
  return Number.isNaN(n) ? String(calories) : `${Math.round(n)}kcal`;
}
function PublicDataBar({ publicData, settings, today }) {
  const cfg = settings.publicData || {};
  const showWeather = cfg.showWeather !== false;
  const showAir = cfg.showAir !== false;
  const showMeal = cfg.showMeal !== false;
  if (!showWeather && !showAir && !showMeal) return null;
  const fresh = publicData && publicData.date === today;
  const weather = fresh ? publicData.weather : null;
  const air = fresh ? publicData.air : null;
  const meal = fresh ? publicData.meal : null;
  const hasWeather = showWeather && weather;
  const hasAir = showAir && air;
  const menu = meal?.menu || [];
  // 급식이 없는 날(빈 메뉴)도 칸은 남긴다. meal 자체가 없으면(조회 실패·키 없음) 숨긴다
  const hasMeal = showMeal && Boolean(meal);
  if (!hasWeather && !hasAir && !hasMeal) {
    return (
      <div className="public-strip public-strip-empty" aria-label="오늘 날씨·대기질·급식">
        날씨·급식 불러오는 중
      </div>
    );
  }
  const region = cfg.regionName || air?.regionName || '';
  const cols = [
    hasWeather && 'minmax(200px, 1.05fr)',
    hasAir && 'minmax(270px, 1.35fr)',
    hasMeal && 'minmax(170px, 0.95fr)',
  ].filter(Boolean).join(' ');
  const weatherDetail = weather ? [
    ['체감', weather.feelsLike != null ? `${weather.feelsLike}°` : '–'],
    ['습도', weather.humidity != null ? `${weather.humidity}%` : '–'],
    ['풍속', weather.windSpeed != null ? String(weather.windSpeed) : '–'],
    ['자외선', weather.uvIndex != null ? String(weather.uvIndex) : '–'],
  ] : [];
  const airItems = hasAir ? AIR_ITEMS.map((spec) => airItem(air, spec)) : [];
  const mealHalf = Math.ceil(menu.length / 2);
  const mealLines = [menu.slice(0, mealHalf), menu.slice(mealHalf)].filter((l) => l.length > 0);
  return (
    <div className="public-strip" aria-label="오늘 날씨·대기질·급식"
      style={{ '--strip-cols': cols }}>
      {hasWeather && (
        <section className="strip-sec"
          title={weather.pop != null ? `강수확률 ${weather.pop}%` : undefined}>
          <div className="strip-lab">
            <span className="strip-lab-name">{region || '날씨'}</span>
            <b className="strip-condition">{weather.condition}</b>
          </div>
          <div className="strip-main strip-weather-main">
            <span className="strip-temp">{weather.temp != null ? `${weather.temp}°` : '–'}</span>
            <span className="strip-detail">
              {weatherDetail.map(([label, value]) => (
                <span key={label}>{label} <b>{value}</b></span>
              ))}
            </span>
          </div>
          <div className="strip-sub">
            {[['최저', weather.minTemp], ['최고', weather.maxTemp]]
              .filter(([, v]) => v != null).map(([label, v]) => `${label} ${v}°`).join(' · ')}
          </div>
        </section>
      )}
      {hasAir && (
        <section className="strip-sec">
          <div className="strip-lab">
            <span className="strip-lab-name">대기질</span>
            <span className="strip-lab-unit">㎍/㎥ · ppb</span>
          </div>
          <div className="strip-main strip-air-grid">
            {airItems.map((item) => (
              <div key={item.key} className="strip-air-item"
                title={`${item.label}(${item.sub}) ${item.value ?? '-'} ${item.unit} · ${item.grade || '등급 없음'}`}>
                <div className="strip-air-name">{item.label}</div>
                <div className="strip-air-value">
                  <span>{item.value ?? '–'}</span>
                  <span className={`strip-air-grade ${AIR_GRADE_CLASS[item.grade] || ''}`}>
                    {item.grade || ''}
                  </span>
                </div>
              </div>
            ))}
          </div>
          <div className="strip-sub strip-air-grid strip-air-dots" aria-hidden="true">
            {airItems.map((item) => (
              <div key={item.key} className="strip-dots">
                {[0, 1, 2].map((i) => (
                  <i key={i}
                    className={AIR_GRADE_DOT[item.grade] === i
                      ? `on ${AIR_GRADE_CLASS[item.grade] || ''}` : ''} />
                ))}
              </div>
            ))}
          </div>
        </section>
      )}
      {hasMeal && (
        <section className="strip-sec">
          <div className="strip-lab">
            <span className="strip-lab-name">오늘 급식</span>
            <span className="strip-lab-unit">{mealCalories(meal.calories)}</span>
          </div>
          <div className="strip-main strip-meal">
            {menu.length === 0 && <span>오늘은 급식이 없어요</span>}
            {mealLines.map((line, i) => (
              <span key={i}>{line.join(' · ')}</span>
            ))}
          </div>
          <div className="strip-sub" aria-hidden="true" />
        </section>
      )}
    </div>
  );
}


export default function App() {
  const { mode, user, member, data, actions, authError, storageError, saveState, signIn, signOut, getIdToken } = useDashboard();
  const [today, setToday] = useState(todayISO());
  useEffect(() => {
    const id = setInterval(() => setToday(todayISO()), 60000);
    return () => clearInterval(id);
  }, []);
  const settings = data?.settings || {};
  const schoolName = settings.schoolName || SCHOOL_NAME;
  const classes = settings.classes?.length ? settings.classes : CLASSES;
  // 데모: 관리자/일반 교직원 보기 전환으로 설정 접근 차이를 보여준다.
  // 실연동: members role=admin 또는 설정 관리자 명단 이메일이면 관리자.
  const [demoAdmin, setDemoAdmin] = useState(true);
  const isAdmin = mode === 'demo'
    ? demoAdmin
    : member?.role === 'admin'
      || (settings.admins || []).some((a) => a.email && a.email === user?.email);
  const [modal, setModal] = useState(null); // {kind, item?}
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const [myClass, setMyClass] = useState(() => localStorage.getItem('online-office-my-class') || '');
  // 교직원 명단에 정해 둔 학급이 먼저. 지워진 학급이면 직접 고르게 둔다
  const memberClass = mode === 'firebase' ? classes.find((c) => c.id === member?.classId) : null;
  const effectiveClass = memberClass?.id || (classes.some((c) => c.id === myClass) ? myClass : '');

  if (mode === 'firebase' && !user) {
    return (
      <div className="gate">
        <h1>{schoolName}</h1>
        <p>학교 Google 계정으로 로그인해 주세요.</p>
        {authError && <p className="error">{authError}</p>}
        <button type="button" className="btn btn-primary" onClick={signIn}>Google 계정으로 로그인</button>
      </div>
    );
  }
  if (mode === 'firebase' && user && !member) {
    return (
      <div className="gate">
        <h1>{schoolName}</h1>
        <p>{user.email}</p>
        <p className="error">{authError || '허용 명단을 확인하고 있어요…'}</p>
        <button type="button" className="btn" onClick={signOut}>로그아웃</button>
      </div>
    );
  }
  if (!data) return <div className="gate"><p>불러오는 중이에요…</p></div>;

  const openModal = (kind, item = null, extra = {}) => setModal({ kind, item, ...extra });
  // '내 학급'은 학급별 제출을 받는 할일이 있을 때만 필요하다
  const showMyClass = Boolean(settings.useClassCheck) || (data.tasks || []).some((t) => t.classCheck && !t.deletedAt);
  // 확인 표시: 실연동은 로그인 계정, 데모는 보기 전환에 따른 예시 계정
  const who = {
    me: mode === 'firebase' ? user.email : (demoAdmin ? 'admin@demo' : 'me@demo'),
    roster: mode === 'firebase' ? (data.members || []) : (data.members?.length ? data.members : DEMO_MEMBERS),
    isAdmin,
  };

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-brand">
          <h1>{schoolName}</h1>
          <p className="topbar-date">
            {formatFullDate(today)}
            <span className="sync-note">
              {mode === 'demo' ? ' · 데모' : ` · 동기화 ${data.lastSync || '기록 없음'}`}
            </span>
          </p>
        </div>
        <PublicDataBar publicData={data.publicData} settings={settings} today={today} />
        <div className="topbar-controls">
          {mode === 'demo' && (
            <div className="view-switch" role="tablist" aria-label="관리자 보기 전환">
              <button type="button" role="tab" aria-selected={!demoAdmin}
                className={!demoAdmin ? 'active' : ''} onClick={() => setDemoAdmin(false)}>일반</button>
              <button type="button" role="tab" aria-selected={demoAdmin}
                className={demoAdmin ? 'active' : ''} onClick={() => setDemoAdmin(true)}>관리자</button>
            </div>
          )}
          {showMyClass && memberClass && (
            <span className="class-select">내 학급 <b>{memberClass.label}</b></span>
          )}
          {showMyClass && !memberClass && (
            <label className="class-select">
              내 학급
              <select value={effectiveClass} onChange={(e) => { setMyClass(e.target.value); localStorage.setItem('online-office-my-class', e.target.value); }}>
                <option value="">선택 안 함</option>
                {classes.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </label>
          )}
          {isAdmin && (
            <button type="button" className="btn btn-ghost btn-pill" onClick={() => setSettingsOpen(true)}>
              설정
            </button>
          )}
          {mode === 'demo' && (
            <button type="button" className="btn btn-ghost btn-pill btn-quiet" onClick={actions.resetDemo}>예시 초기화</button>
          )}
          {mode === 'firebase' && (
            <button type="button" className="btn btn-ghost btn-pill" onClick={signOut}>
              {member?.name || user.email} · 로그아웃
            </button>
          )}
        </div>
      </header>

      {mode === 'firebase' && <SyncWarning lastSync={data.lastSync} />}
      {authError && mode === 'firebase' && <p className="error banner">{authError}</p>}
      {storageError && <p className="error banner">{storageError}</p>}
      {mode === 'firebase' && <SaveStatus {...saveState} />}

      <main className="board">
        <MyPanel data={data} actions={actions} who={who} today={today} classes={classes} settings={settings} />
        <div className="board-top">
          <NoticesPanel data={data} actions={actions} openModal={openModal} who={who} />
          <EventsPanel
            data={data} actions={actions} openModal={openModal}
            settings={settings} classes={classes} myClass={effectiveClass} who={who}
            today={today} mode={mode}
          />
        </div>
        <div className="board-trio">
          <MeetingsPanel data={data} actions={actions} openModal={openModal} settings={settings} />
          <RoomsPanel data={data} actions={actions} openModal={openModal} settings={settings} classes={classes} today={today} />
          <TripsPanel data={data} actions={actions} openModal={openModal} today={today} />
        </div>
        <DrivePanel data={data} mode={mode} />
      </main>

      <footer className="footer">
        행사 일정은 네이버웍스 캘린더에서 입력하고, 이 화면은 행사명만 불러와요.
        할일·안내·공문은 교직원 누구나 적을 수 있어요.
        {mode === 'demo' && ' 지금은 예시 데이터로 동작하는 데모예요. 입력한 내용은 이 브라우저에 저장돼요.'}
        <br />
        <button type="button" className="trash-link" onClick={() => setTrashOpen(true)}>삭제한 글</button>
      </footer>
      {trashOpen && <TrashModal actions={actions} who={who} settings={settings} onClose={() => setTrashOpen(false)} />}

      {modal && (
        <ItemModal
          modal={modal} data={data} actions={actions} settings={settings}
          classes={classes} who={who} today={today} getIdToken={mode === 'firebase' ? getIdToken : null} onClose={() => setModal(null)}
        />
      )}
      {settingsOpen && isAdmin && (
        <SettingsModal
          data={data} actions={actions} mode={mode}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </div>
  );
}

/* ---------- 모달 공통 ---------- */
function Modal({ title, onClose, children, wide = false }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !e.isComposing) onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" role="presentation">
      <div
        className={`modal${wide ? ' modal-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}
      >
        <header className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="modal-x" aria-label="닫기" onClick={onClose}>×</button>
        </header>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

const ABSENCE_TYPES = ['출장', '연가', '병가', '조퇴', '외출', '기타'];
const FIELD_NAMES = {
  title: '제목', body: '내용', dueDate: '날짜', date: '날짜', endDate: '끝나는 날짜', time: '시간', name: '이름',
  type: '구분', reason: '사유', place: '장소', substitute: '보결', pinned: '고정', attachments: '첨부',
  agendaItems: '안건', agenda: '안건', decision: '결정', done: '완료 상태',
  confirmRequired: '확인 받기', confirmTargets: '확인 대상', classCheck: '학급별 제출', room: '특별실', classLabel: '학급', purpose: '용도',
  startPeriodId: '교시', endPeriodId: '교시', start: '교시', end: '교시', startPeriodLabel: '교시', endPeriodLabel: '교시',
};
const MODAL_TITLES = {
  notices: '공지사항', tasks: '할일', documents: '공문 안내',
  trips: '부재', meetings: '회의록', reservations: '특별실 예약',
};

/* 추가·수정 입력 모달 (전 패널 공통) */
function ItemModal({ modal, data, actions, settings, classes, who, today, getIdToken, onClose }) {
  const { kind, item } = modal;
  const editing = Boolean(item);
  const periods = getPeriods(settings);
  const range = kind === 'reservations' && item ? inferPeriodRange(item, periods) : null;
  const [form, setForm] = useState(() => ({
    title: item?.title || '', body: item?.body || '', pinned: Boolean(item?.pinned),
    dueDate: item?.dueDate || today, date: item?.date || modal.date || today,
    name: item?.name || '', reason: item?.reason || '', place: item?.place || '',
    time: item?.time || '', agenda: item?.agenda || '', decision: item?.decision || '',
    room: item?.room || settings.rooms?.[0] || ROOMS[0],
    startPeriodId: kind === 'reservations' ? range?.first.id || periods[0]?.id || '' : '',
    endPeriodId: kind === 'reservations' ? range?.last.id || periods[0]?.id || '' : '',
    classLabel: item?.classLabel || classes[0]?.label || '1학년', purpose: item?.purpose || '',
    attachments: item?.attachments || [],
    confirmRequired: Boolean(item?.confirmRequired), resetConfirm: false,
    confirmTargets: item?.confirmTargets?.length ? item.confirmTargets : null,
    classCheck: usesClassCheck(item, settings),
    repeat: false, repeatUntil: '',
    type: item?.type || '출장', substitute: item?.substitute || '', endDate: item?.endDate || '',
    agendaItems: item?.agendaItems?.length ? item.agendaItems.map((a) => ({ ...a }))
      : [{ agenda: item?.agenda || '', decision: item?.decision || '' }],
  }));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const [openedForm] = useState(form);
  const open = useRef(true);
  useEffect(() => { open.current = true; return () => { open.current = false; }; }, []);
  // 입력하던 내용이 있거나 저장 중이면 닫기 전에 묻는다 (Esc·×·취소 공통)
  const requestClose = () => {
    if (saving && !window.confirm('아직 저장 중이에요. 그래도 창을 닫을까요?')) return;
    if (!saving && !sameValue(openedForm, form) && !window.confirm('입력한 내용이 사라져요. 닫을까요?')) return;
    onClose();
  };
  // 창을 닫은 뒤에 저장이 실패해도 알 수 있게 한다
  const fail = (message) => { if (open.current) setError(message); else window.alert(message); };
  const hasAttachments = ['notices', 'tasks', 'documents'].includes(kind);

  const submit = async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try { await save(); } finally { setSaving(false); }
  };
  const save = async () => {
    const required = { notices: form.title, tasks: form.title, documents: form.title, trips: form.name, meetings: form.title }[kind];
    if (required !== undefined && !required.trim()) { setError('필수 내용을 입력해 주세요.'); return; }
    if (kind === 'trips' && form.type === '출장' && !form.reason.trim()) { setError('출장 사유를 입력해 주세요.'); return; }
    const scriptMode = Boolean(settings?.uploadUrl && settings?.attachmentFolder && getIdToken);
    if (hasAttachments && !scriptMode) {
      const problem = validateAttachments(form.attachments);
      if (problem) { setError(problem); return; }
    }
    if (['notices', 'tasks', 'documents'].includes(kind) && form.confirmRequired && form.confirmTargets
      && !who.roster.some((m) => form.confirmTargets.includes(m.id))) {
      setError('확인 받을 선생님을 한 명 이상 골라 주세요.'); return;
    }
    let payload;
    let repeatItems = null;
    if (kind === 'notices') {
      payload = { date: item?.date || today, title: form.title.trim(), body: form.body.trim(), pinned: form.pinned, attachments: form.attachments, confirmRequired: form.confirmRequired };
    } else if (kind === 'tasks') {
      payload = {
        title: form.title.trim(), dueDate: form.dueDate, attachments: form.attachments, confirmRequired: form.confirmRequired,
        classCheck: form.classCheck,
        ...(editing ? {} : { targetClasses: classes.map((c) => c.id), submissions: {} }),
      };
    } else if (kind === 'documents') {
      payload = { title: form.title.trim(), dueDate: form.dueDate, body: form.body.trim(), attachments: form.attachments, confirmRequired: form.confirmRequired };
    } else if (kind === 'trips') {
      if (form.endDate && form.endDate < form.date) { setError('끝나는 날짜가 시작 날짜보다 빨라요.'); return; }
      // 출장이 아닌 부재는 사유·장소를 저장하지 않음
      const trip = form.type === '출장';
      payload = {
        type: form.type, name: form.name.trim(), reason: trip ? form.reason.trim() : '', place: trip ? form.place.trim() : '',
        time: form.time.trim(), date: form.date, endDate: form.endDate, substitute: form.substitute.trim(),
      };
    } else if (kind === 'meetings') {
      const agendaItems = form.agendaItems
        .map((a) => ({ agenda: a.agenda.trim(), decision: a.decision.trim() }))
        .filter((a) => a.agenda || a.decision);
      payload = {
        title: form.title.trim(), agendaItems,
        agenda: agendaItems[0]?.agenda || '', decision: agendaItems.map((a) => a.decision).filter(Boolean).join(' / '),
        date: form.date, done: agendaItems.some((a) => a.decision),
      };
    } else if (kind === 'reservations') {
      const first = periods.find((pd) => pd.id === form.startPeriodId) || periods[0];
      const last = periods.find((pd) => pd.id === form.endPeriodId) || first;
      if (!first || !last) { setError('설정에서 시정표를 먼저 입력해 주세요.'); return; }
      if (periods.indexOf(first) > periods.indexOf(last)) {
        setError('종료 교시가 시작 교시보다 빨라요.'); return;
      }
      payload = {
        room: form.room, date: form.date,
        startPeriodId: first.id, endPeriodId: last.id,
        startPeriodLabel: first.label, endPeriodLabel: last.label,
        start: first.start, end: last.end,
        classLabel: form.classLabel, purpose: form.purpose.trim(),
      };
      const repeating = !editing && form.repeat;
      if (repeating && (!form.repeatUntil || form.repeatUntil < form.date)) { setError('반복이 끝나는 날짜를 골라 주세요.'); return; }
      if (repeating && form.repeatUntil > addDays(form.date, 53 * 7)) { setError('반복 예약은 1년까지 가능해요.'); return; }
      let booked;
      try { booked = await actions.findReservations({ from: form.date, to: repeating ? form.repeatUntil : form.date }); }
      catch { setError('기존 예약을 확인하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요.'); return; }
      const taken = (date) => booked.some((r) => {
        if (r.id === item?.id || r.room !== payload.room || r.date !== date) return false;
        const range = reservationTimeRange(r, periods);
        return payload.start < range.end && range.start < payload.end;
      });
      if (repeating) {
        const dates = [];
        for (let d = form.date; d <= form.repeatUntil && dates.length <= 53; d = addDays(d, 7)) dates.push(d);
        if (dates.length > 53) { setError('반복 예약은 1년까지 가능해요.'); return; }
        const busy = dates.filter(taken);
        const free = dates.filter((d) => !busy.includes(d));
        if (!free.length) { setError('모든 날짜에 이미 예약이 있어요.'); return; }
        if (busy.length && !window.confirm(
          `${busy.map(formatKoreanDate).join(', ')}에는 이미 예약이 있어요.\n나머지 ${free.length}건만 예약할까요?`)) return;
        const seriesId = `s${Date.now()}`;
        repeatItems = free.map((date) => ({ ...payload, date, seriesId }));
      } else if (taken(payload.date)) {
        setError('같은 교시에 이미 예약이 있어요. 다른 교시를 골라 주세요.'); return;
      }
    }
    setError('');
    try {
      if (scriptMode && payload.attachments?.some((a) => a.pendingDrive)) {
        const idToken = await getIdToken();
        const folderId = driveFolderId(settings.attachmentFolder);
        const uploaded = [];
        try {
          for (const a of payload.attachments) {
            uploaded.push(a.pendingDrive
              ? await uploadViaAppsScript(a, settings.uploadUrl, folderId, idToken)
              : a);
          }
        } catch (err) {
          const done = new Map(uploaded.map((a) => [a.id, a]));
          set({ attachments: form.attachments.map((a) => done.get(a.id) || a) });
          throw err;
        }
        payload = { ...payload, attachments: uploaded };
      }
      if (['notices', 'tasks', 'documents'].includes(kind)) {
        const targets = form.confirmRequired && form.confirmTargets
          ? form.confirmTargets.filter((id) => who.roster.some((m) => m.id === id)) : [];
        payload = { ...payload, confirmTargets: targets };
      }
      if (!editing) {
        payload = { ...payload, createdBy: who.me };
        if (repeatItems) repeatItems = repeatItems.map((r) => ({ ...r, createdBy: who.me }));
      }
      if (editing && form.resetConfirm) payload = { ...payload, confirmations: {} };
      if (editing) {
        // 바꾼 칸만 저장한다. 예약은 방·날짜·교시가 한 묶음이라 전부 쓴다
        // 값이 없는 예전 할일은 창에 보였던 값과 비교해야, 끈 것은 저장되고 안 건드린 것은 그대로 남는다
        const shown = kind === 'tasks' ? { ...item, classCheck: openedForm.classCheck } : item;
        const keys = kind === 'reservations' ? Object.keys(payload) : changedKeys(shown, payload);
        const patch = { ...Object.fromEntries(keys.map((k) => [k, payload[k]])), updatedBy: who.me, updatedAt: nowStamp() };
        let base = item;
        while (keys.length) {
          const result = await actions.editItem(kind, item.id, patch, base);
          if (result.ok) break;
          const names = [...new Set(result.clash.map((k) => FIELD_NAMES[k] || '내용'))].join(', ');
          if (!window.confirm(`이 창을 연 뒤 다른 선생님이 ${names}을(를) 고쳤어요.\n내가 입력한 내용으로 덮어쓸까요?\n(취소하면 저장하지 않고 입력한 내용은 그대로 남아요)`)) {
            fail('저장하지 않았어요. 창을 닫고 다시 열면 최신 내용이 보여요.');
            return;
          }
          base = result.current;
        }
      }
      else if (repeatItems) await actions.addItems(kind, repeatItems);
      else await actions.addItem(kind, payload);
      onClose();
    } catch (err) {
      fail(`저장하지 못했어요: ${err.message}`);
    }
  };

  return (
    <Modal title={`${MODAL_TITLES[kind]} ${editing ? '수정' : '추가'}`} onClose={requestClose}>
      <form className="modal-form" onSubmit={submit}>
        {kind === 'notices' && (<>
          <input autoFocus value={form.title} required placeholder="공지 제목" onChange={(e) => set({ title: e.target.value })} />
          <textarea value={form.body} rows={5} placeholder="내용 (선택)" onChange={(e) => set({ body: e.target.value })} />
          <label className="check-toggle">
            <input type="checkbox" checked={form.pinned} onChange={(e) => set({ pinned: e.target.checked })} />
            맨 위에 고정
          </label>
        </>)}
        {kind === 'tasks' && (<>
          <input autoFocus value={form.title} required placeholder="할일 이름 (예: 겨울방학 계획서 제출)" onChange={(e) => set({ title: e.target.value })} />
          <label className="field-label">날짜
            <input type="date" value={form.dueDate} required onChange={(e) => set({ dueDate: e.target.value })} />
          </label>
          <label className="check-toggle">
            <input type="checkbox" checked={form.classCheck} onChange={(e) => set({ classCheck: e.target.checked })} />
            학급별 제출 받기
            <span className="check-toggle-note">낸 학급을 칩으로 표시해요</span>
          </label>
        </>)}
        {kind === 'documents' && (<>
          <input autoFocus value={form.title} required placeholder="공문 제목" onChange={(e) => set({ title: e.target.value })} />
          <label className="field-label">마감일
            <input type="date" value={form.dueDate} required onChange={(e) => set({ dueDate: e.target.value })} />
          </label>
          <input value={form.body} placeholder="안내 내용 (선택)" onChange={(e) => set({ body: e.target.value })} />
        </>)}
        {kind === 'trips' && (<>
          <label className="field-label">구분
            <select value={form.type} onChange={(e) => set({ type: e.target.value })}>
              {ABSENCE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
          <input autoFocus value={form.name} required placeholder="이름" onChange={(e) => set({ name: e.target.value })} />
          {form.type === '출장' ? (<>
            <input value={form.reason} required placeholder="사유" onChange={(e) => set({ reason: e.target.value })} />
            <input value={form.place} placeholder="장소" onChange={(e) => set({ place: e.target.value })} />
          </>) : <p className="hint modal-hint">출장이 아닌 부재는 사유를 적지 않고 구분만 보여요.</p>}
          <input value={form.substitute} placeholder="보결 담당 (선택)" onChange={(e) => set({ substitute: e.target.value })} />
          <input value={form.time} placeholder="시간 예: 13:00~17:00" onChange={(e) => set({ time: e.target.value })} />
          <label className="field-label">날짜
            <input type="date" value={form.date} required onChange={(e) => set({ date: e.target.value })} />
          </label>
          <label className="field-label">끝나는 날짜 (여러 날일 때만)
            <input type="date" value={form.endDate} min={form.date} onChange={(e) => set({ endDate: e.target.value })} />
          </label>
        </>)}
        {kind === 'meetings' && (<>
          <input autoFocus value={form.title} required placeholder="회의 이름" onChange={(e) => set({ title: e.target.value })} />
          {form.agendaItems.map((a, i) => (
            <div key={i} className="agenda-row">
              <input value={a.agenda} placeholder={`안건 ${i + 1}`}
                onChange={(e) => set({ agendaItems: form.agendaItems.map((x, j) => (j === i ? { ...x, agenda: e.target.value } : x)) })} />
              <input value={a.decision} placeholder="결정 사항 (회의 후 입력 가능)"
                onChange={(e) => set({ agendaItems: form.agendaItems.map((x, j) => (j === i ? { ...x, decision: e.target.value } : x)) })} />
              {form.agendaItems.length > 1 && (
                <button type="button" className="btn btn-mini"
                  onClick={() => set({ agendaItems: form.agendaItems.filter((_, j) => j !== i) })}>안건 삭제</button>
              )}
            </div>
          ))}
          <button type="button" className="btn btn-small"
            onClick={() => set({ agendaItems: [...form.agendaItems, { agenda: '', decision: '' }] })}>안건 추가</button>
          <label className="field-label">날짜
            <input type="date" value={form.date} required onChange={(e) => set({ date: e.target.value })} />
          </label>
        </>)}
        {kind === 'reservations' && (<>
          <label className="field-label">특별실
            <select value={form.room} onChange={(e) => set({ room: e.target.value })}>
              {[...new Set([...(settings.rooms?.length ? settings.rooms : ROOMS), form.room])].map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </label>
          <label className="field-label">날짜
            <input type="date" value={form.date} required onChange={(e) => set({ date: e.target.value })} />
          </label>
          <span className="period-range">
            <label className="field-label">시작 교시
              <select value={form.startPeriodId} required
                onChange={(e) => {
                  const startPeriodId = e.target.value;
                  const startIdx = periods.findIndex((pd) => pd.id === startPeriodId);
                  const endIdx = periods.findIndex((pd) => pd.id === form.endPeriodId);
                  set({ startPeriodId, endPeriodId: endIdx < startIdx ? startPeriodId : form.endPeriodId });
                }}>
                {periods.map((pd) => (
                  <option key={pd.id} value={pd.id}>{pd.label} ({pd.start}~{pd.end})</option>
                ))}
              </select>
            </label>
            <span className="period-range-sep">~</span>
            <label className="field-label">종료 교시
              <select value={form.endPeriodId} required onChange={(e) => set({ endPeriodId: e.target.value })}>
                {periods.map((pd) => (
                  <option key={pd.id} value={pd.id}>{pd.label} ({pd.start}~{pd.end})</option>
                ))}
              </select>
            </label>
          </span>
          <p className="hint modal-hint">교시 시각은 관리자 설정의 시정표에서 바꿀 수 있어요.</p>
          <label className="field-label">사용 학급·부서
            <select value={form.classLabel} onChange={(e) => set({ classLabel: e.target.value })}>
              {classes.map((c) => <option key={c.id} value={c.label}>{c.label}</option>)}
              <option value="업무지원팀">업무지원팀</option>
              {form.classLabel !== '업무지원팀' && !classes.some((c) => c.label === form.classLabel)
                && <option value={form.classLabel}>{form.classLabel}</option>}
            </select>
          </label>
          <input value={form.purpose} placeholder="용도 (선택)" onChange={(e) => set({ purpose: e.target.value })} />
          {!editing && (<>
            <label className="check-toggle">
              <input type="checkbox" checked={form.repeat} onChange={(e) => set({ repeat: e.target.checked })} />
              매주 같은 요일에 반복
            </label>
            {form.repeat && (
              <label className="field-label">반복 끝나는 날짜
                <input type="date" value={form.repeatUntil} min={form.date} required onChange={(e) => set({ repeatUntil: e.target.value })} />
              </label>
            )}
          </>)}
          {editing && item.seriesId && (() => {
            const remove = async (all) => {
              try {
                const ids = all
                  ? (await actions.findReservations({ from: item.date, seriesId: item.seriesId })).map((r) => r.id) : [item.id];
                if (!window.confirm(`${all ? `이 날짜부터 반복 예약 ${ids.length}건을 삭제할까요?` : '이 날짜 예약만 삭제할까요?'}\n${TRASH_DAYS}일 동안 '삭제한 글'에서 되살릴 수 있어요.`)) return;
                await actions.deleteItems('reservations', ids);
                onClose();
              } catch (err) { setError(`삭제하지 못했어요: ${err.message}`); }
            };
            return (
              <div className="series-actions">
                <span className="hint">매주 반복 예약이에요. 수정은 이 날짜에만 적용돼요.</span>
                <button type="button" className="btn btn-mini" onClick={() => remove(false)}>이 날짜만 삭제</button>
                <button type="button" className="btn btn-mini" onClick={() => remove(true)}>이후 반복 모두 삭제</button>
              </div>
            );
          })()}
        </>)}
        {(kind === 'notices' || kind === 'documents' || kind === 'tasks') && (<>
          <label className="check-toggle">
            <input type="checkbox" checked={form.confirmRequired} onChange={(e) => set({ confirmRequired: e.target.checked })} />
            선생님 확인 받기
          </label>
          {form.confirmRequired && (
            <TargetPicker roster={who.roster} value={form.confirmTargets} onChange={(confirmTargets) => set({ confirmTargets })} />
          )}
          {editing && form.confirmRequired && Object.keys(item.confirmations || {}).length > 0 && (
            <label className="check-toggle">
              <input type="checkbox" checked={form.resetConfirm} onChange={(e) => set({ resetConfirm: e.target.checked })} />
              내용이 바뀌었어요. 확인 기록을 지우고 다시 확인받기
            </label>
          )}
        </>)}
        {hasAttachments && (
          <AttachmentPicker attachments={form.attachments} settings={settings} onChange={(attachments) => set({ attachments })} />
        )}
        {editing && (item.createdBy || item.updatedBy) && (
          <p className="hint modal-hint">
            {[item.createdBy && `작성 ${nameOf(who, item.createdBy)}`,
              item.updatedBy && `마지막 수정 ${nameOf(who, item.updatedBy)} ${String(item.updatedAt || '').slice(5)}`]
              .filter(Boolean).join(' · ')}
          </p>
        )}
        {error && <p className="error">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={requestClose}>취소</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? '저장 중…' : editing ? '수정 저장' : '등록'}</button>
        </div>
      </form>
    </Modal>
  );
}

/* ---------- 왼쪽: 이달의 공지 ---------- */
function NoticesPanel({ data, actions, openModal, who }) {
  const notices = [...data.notices].sort((a, b) =>
    Number(b.pinned || false) - Number(a.pinned || false) || (b.date || '').localeCompare(a.date || ''));
  return (
    <Panel
      className="panel-tasks" title="공지사항"
      action={<button type="button" className="btn btn-small" onClick={() => openModal('notices')}>공지 추가</button>}
    >
      {notices.map((n) => (
        <article key={n.id} className={`notice${n.pinned ? ' pinned' : ''}`}>
          <div className="notice-text">
            <strong>{n.pinned ? '📌 ' : ''}{n.title}</strong>
            {n.body && <p>{n.body}</p>}
            <AttachmentList attachments={n.attachments} />
            <ConfirmBar kind="notices" item={n} who={who} actions={actions} />
          </div>
          <span className="head-actions">
            <button type="button" className="btn btn-mini" onClick={() => openModal('notices', n)}>수정</button>
            <button type="button" className="btn btn-mini" onClick={() => confirmDelete(actions, 'notices', n.id, '공지')}>삭제</button>
          </span>
        </article>
      ))}
      {notices.length === 0 && <p className="empty">{data.older?.notices ? '최근 공지가 없어요.' : '등록된 공지가 없어요.'}</p>}
      <OlderButton name="notices" label="공지" data={data} actions={actions} />
    </Panel>
  );
}

function deadlineInfo(dueDate, today) {
  if (!dueDate) return { label: '', state: '' };
  const diff = Math.round((new Date(`${dueDate}T00:00:00`) - new Date(`${today}T00:00:00`)) / 86400000);
  if (diff === 0) return { label: '오늘 마감', state: 'urgent' };
  if (diff === 1) return { label: '내일 마감', state: 'urgent' };
  if (diff < 0) return { label: `${-diff}일 지남`, state: 'urgent' };
  return { label: `D-${diff}`, state: '' };
}

function SubmissionChips({ task, actions, classes, myClass }) {
  return (
    <div className="chips compact">
      {classes.map((c) => {
        const submitted = Boolean(task.submissions?.[c.id]);
        return (
          <button
            key={c.id} type="button" title="눌러서 제출 상태 바꾸기"
            className={`chip${submitted ? ' done' : ''}${c.id === myClass ? ' mine' : ''}`}
            onClick={async () => {
              try { await actions.toggleSubmission(task, c.id); }
              catch (err) { window.alert(`제출 상태를 바꾸지 못했어요: ${err.message}`); }
            }}
          >
            {submitted ? '✓ ' : ''}{c.label}
          </button>
        );
      })}
    </div>
  );
}

/* ---------- 학교 행사: 요일 | 행사명 | 할일 | 공문 안내 ---------- */
function EventsPanel({ data, actions, openModal, settings, classes, myClass, who, today, mode }) {
  // 직접 고르기 전에는 설정의 기본 보기를 따른다 (설정이 화면보다 늦게 도착해도 반영)
  const [pickedMode, setEventMode] = useState(null);
  const eventMode = pickedMode || (settings.defaultEventView === 'month' ? 'month' : 'week');
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  // 다른 주를 보고 있지 않으면 오늘을 따라간다 (켜 둔 화면이 지난주에 머물지 않게)
  const [pickedAnchor, setPickedAnchor] = useState(null);
  const anchor = pickedAnchor || today;
  const setAnchor = (date) => setPickedAnchor(date === today ? null : date);
  useEffect(() => { actions.ensureRange(['events', 'tasks', 'documents'], anchor); }, [anchor]); // eslint-disable-line react-hooks/exhaustive-deps
  const addMenuRef = useRef(null);
  useEffect(() => {
    if (!addMenuOpen) return undefined;
    const onPointerDown = (e) => { if (!addMenuRef.current?.contains(e.target)) setAddMenuOpen(false); };
    const onKeyDown = (e) => { if (e.key === 'Escape') setAddMenuOpen(false); };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [addMenuOpen]);

  const tasks = data.tasks || [];
  const documents = data.documents || [];
  const byDate = useMemo(() => {
    const map = {};
    const push = (date, item) => { if (date) (map[date] ||= []).push(item); };
    data.events.forEach((ev) => push(ev.date, { kind: 'event', ...ev }));
    tasks.forEach((t) => push(t.dueDate, { kind: 'task', ...t }));
    documents.forEach((d) => push(d.dueDate, { kind: 'document', ...d }));
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.events, data.tasks, data.documents, today]);

  const week = weekDates(anchor);
  const weekRows = week.filter((date, i) => i < 5 || (byDate[date] || []).length > 0);
  const monthLabel = `${Number(anchor.slice(0, 4))}년 ${Number(anchor.slice(5, 7))}월`;
  // 오래된 것까지 끝없이 쌓이지 않게 최근 기간만 (이전 것은 해당 달로 가면 보임)
  const isOverdue = (item) => !item.done && item.dueDate < today && item.dueDate >= addDays(today, -OVERDUE_DAYS);
  const overdue = [
    ...tasks.filter((t) => isOverdue(t)
      && !(usesClassCheck(t, settings) && classes.every((c) => t.submissions?.[c.id]))).map((t) => ({ kind: 'task', ...t })),
    ...documents.filter(isOverdue).map((d) => ({ kind: 'document', ...d })),
  ].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const moveAnchor = (dir) => {
    if (eventMode === 'week') setAnchor(addDays(anchor, dir * 7));
    else {
      const d = new Date(`${anchor}T00:00:00`);
      d.setMonth(d.getMonth() + dir, 1);
      setAnchor(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`);
    }
  };

  const itemActions = (kind, item) => (
    <span className="item-actions">
      <button type="button" className="item-action" onClick={() => openModal(kind, item)}>수정</button>
      <button type="button" className="item-action" onClick={() => confirmDelete(actions, kind, item.id)}>삭제</button>
    </span>
  );

  const renderTask = (item) => {
    const done = classes.filter((c) => item.submissions?.[c.id]).length;
    const classCheck = usesClassCheck(item, settings);
    return (
      <div key={`task-${item.id}`} className={`cell-item cell-task${item.done ? ' is-done' : ''}`}>
        <div className="cell-item-head">
          <DoneCheck kind="tasks" item={item} who={who} actions={actions} />
          <strong title={item.title}>{item.title}</strong>
          {classCheck && <span className="cell-meta">{done}/{classes.length} 제출</span>}
          {itemActions('tasks', item)}
        </div>
        <AttachmentList attachments={item.attachments} compact />
        <ConfirmBar kind="tasks" item={item} who={who} actions={actions} />
        {classCheck && (
          <SubmissionChips task={item} actions={actions} classes={classes} myClass={myClass} />
        )}
      </div>
    );
  };

  const renderDocument = (item) => {
    const dl = item.done ? { label: '완료', state: '' } : deadlineInfo(item.dueDate, today);
    return (
      <div key={`document-${item.id}`} className={`cell-item cell-document${dl.state === 'urgent' ? ' urgent' : ''}${item.done ? ' is-done' : ''}`}>
        <div className="cell-item-head">
          <DoneCheck kind="documents" item={item} who={who} actions={actions} />
          <strong title={item.title}>{item.title}</strong>
          <span className={`deadline-tag ${dl.state}`}>{dl.label}</span>
          {itemActions('documents', item)}
        </div>
        {item.body && <span className="cell-meta" title={item.body}>{item.body}</span>}
        <AttachmentList attachments={item.attachments} compact />
        <ConfirmBar kind="documents" item={item} who={who} actions={actions} />
      </div>
    );
  };

  return (
    <Panel
      className="panel-events" title="학교 행사"
      badge={mode === 'demo' ? '예시' : `동기화 ${data.lastSync || '-'}`}
      action={(
        <span className="head-actions">
          <span className="add-menu-wrap" ref={addMenuRef}>
            <button type="button" className="btn btn-small" aria-haspopup="menu" aria-expanded={addMenuOpen}
              onClick={() => setAddMenuOpen(!addMenuOpen)}>추가 ▾</button>
            {addMenuOpen && (
              <span className="add-menu" role="menu" aria-label="추가할 항목 선택">
                <button type="button" role="menuitem" onClick={() => { setAddMenuOpen(false); openModal('tasks'); }}>
                  할일<span>날짜별 할일 입력</span>
                </button>
                <button type="button" role="menuitem" onClick={() => { setAddMenuOpen(false); openModal('documents'); }}>
                  공문 안내<span>마감일 · 첨부</span>
                </button>
                <button type="button" role="menuitem" onClick={() => { setAddMenuOpen(false); openModal('notices'); }}>
                  기타<span>공지사항 입력</span>
                </button>
              </span>
            )}
          </span>
          <span className="head-actions">
            <button type="button" className="btn btn-small" onClick={() => window.print()}>인쇄</button>
            <button type="button" className="btn btn-small" aria-label="이전" onClick={() => moveAnchor(-1)}>‹</button>
            <button type="button" className="btn btn-small" onClick={() => setAnchor(today)}>오늘</button>
            <button type="button" className="btn btn-small" aria-label="다음" onClick={() => moveAnchor(1)}>›</button>
          </span>
          <div className="view-switch small" role="tablist" aria-label="행사 보기">
            <button type="button" role="tab" aria-selected={eventMode === 'week'} className={eventMode === 'week' ? 'active' : ''} onClick={() => setEventMode('week')}>주중행사</button>
            <button type="button" role="tab" aria-selected={eventMode === 'month'} className={eventMode === 'month' ? 'active' : ''} onClick={() => setEventMode('month')}>월중행사</button>
          </div>
        </span>
      )}
    >
      {overdue.length > 0 && (
        <details className="overdue-strip">
          <summary>마감 지남 {overdue.length}건 <span className="overdue-note">끝난 일은 체크하면 사라져요 · 최근 {OVERDUE_DAYS}일</span></summary>
          <div className="overdue-list">
          {overdue.map((item) => (
            <span key={`${item.kind}-${item.id}`} className="overdue-item">
              <DoneCheck kind={item.kind === 'task' ? 'tasks' : 'documents'} item={item} who={who} actions={actions} />
              <button type="button" className="overdue-title" onClick={() => openModal(item.kind === 'task' ? 'tasks' : 'documents', item)}>
                {item.kind === 'task' ? '할일' : '공문'} · {item.title} ({deadlineInfo(item.dueDate, today).label})
              </button>
              <button type="button" className="item-action" onClick={() => confirmDelete(actions, item.kind === 'task' ? 'tasks' : 'documents', item.id)}>삭제</button>
            </span>
          ))}
          </div>
        </details>
      )}
      <div className="events-body">
        {eventMode === 'week' ? (
          <div className="week-list">
            <div className="week-grid week-head" aria-hidden="true">
              <span>요일</span><span>행사명</span><span>할일</span><span>공문 안내</span>
            </div>
            {weekRows.map((date) => {
              const dow = DAY_NAMES[week.indexOf(date)];
              const dayItems = byDate[date] || [];
              const dayEvents = dayItems.filter((i) => i.kind === 'event');
              const dayTasks = dayItems.filter((i) => i.kind === 'task');
              const dayDocuments = dayItems.filter((i) => i.kind === 'document');
              return (
                <div key={date} className={`week-grid week-row${date === today ? ' today' : ''}`}>
                  <div className="week-date">
                    <div className="date-chip"><span>{dow}</span><strong>{Number(date.slice(8, 10))}</strong></div>
                    {date === today && <span className="today-tag">오늘</span>}
                  </div>
                  <div className={`week-cell cell-events${dayEvents.length === 0 ? ' is-empty' : ''}`} data-label="행사명">
                    {dayEvents.length === 0
                      ? <span className="cell-empty">행사 없음</span>
                      : dayEvents.map((item) => (
                        <div key={`event-${item.id}`} className="cell-item cell-event">
                          <strong title={item.title}>{item.title}</strong>
                        </div>
                      ))}
                  </div>
                  <div className={`week-cell cell-tasks${dayTasks.length === 0 ? ' is-empty' : ''}`} data-label="할일">
                    {dayTasks.length === 0 ? <span className="cell-empty">—</span> : dayTasks.map(renderTask)}
                  </div>
                  <div className={`week-cell cell-documents${dayDocuments.length === 0 ? ' is-empty' : ''}`} data-label="공문 안내">
                    {dayDocuments.length === 0 ? <span className="cell-empty">—</span> : dayDocuments.map(renderDocument)}
                  </div>
                </div>
              );
            })}
            {weekRows.some((date) => (byDate[date] || []).some((i) => i.kind === 'task' && usesClassCheck(i, settings))) && (
              <p className="hint">제출 체크는 학급 칩을 눌러 표시해 주세요.</p>
            )}
          </div>
        ) : (
          <div className="month-wrap">
            <p className="month-label">{monthLabel}</p>
            <div className="month-grid">
              {DAY_NAMES.map((d) => <div key={d} className="month-dow">{d}</div>)}
              {monthCells(anchor).map((date) => {
                const inMonth = date.slice(0, 7) === anchor.slice(0, 7);
                const dayItems = byDate[date] || [];
                return (
                  <div key={date} className={`month-cell${date === today ? ' today' : ''}${inMonth ? '' : ' dim'}`}>
                    <strong>{Number(date.slice(8, 10))}</strong>
                    {dayItems.slice(0, 4).map((item) => (
                      <button
                        type="button"
                        key={`${item.kind}-${item.id}`}
                        className={`month-event month-${item.kind}${item.done ? ' is-done' : ''}`}
                        title={item.kind === 'event' ? item.title : `${item.kind === 'task' ? '할일' : '공문 마감'} · ${item.title}`}
                        onClick={() => { if (item.kind !== 'event') openModal(item.kind === 'task' ? 'tasks' : 'documents', item); }}
                      >
                        {item.kind === 'task' ? '할일 · ' : item.kind === 'document' ? '공문 · ' : ''}{item.title}
                      </button>
                    ))}
                    {dayItems.length > 4 && <button type="button" className="month-more" onClick={() => { setAnchor(date); setEventMode('week'); }}>외 {dayItems.length - 4}건</button>}
                  </div>
                );
              })}
            </div>
            <p className="hint">달력 칸의 ‘할일’은 그 날짜의 할일, ‘공문’은 공문 마감일이에요.</p>
          </div>
        )}
      </div>
    </Panel>
  );
}

/* ---------- 출장현황 ---------- */
function TripsPanel({ data, actions, openModal, today }) {
  const endOf = (t) => t.endDate || t.date;
  const isToday = (t) => t.date <= today && endOf(t) >= today;
  const trips = [...data.trips]
    .filter((t) => endOf(t) >= today)
    .sort((a, b) => Number(isToday(b)) - Number(isToday(a))
      || `${a.date}${a.time || ''}`.localeCompare(`${b.date}${b.time || ''}`));
  const when = (t) => {
    if (t.endDate && t.endDate !== t.date) return `${formatKoreanDate(t.date)}~${formatKoreanDate(t.endDate)}`;
    return t.date === today ? '오늘' : formatKoreanDate(t.date);
  };
  return (
    <Panel
      title="오늘 부재" badge={`오늘 ${trips.filter(isToday).length}명`}
      action={<button type="button" className="btn btn-small" onClick={() => openModal('trips')}>부재 등록</button>}
    >
      {trips.map((t, i) => (
        <div key={t.id}>
          {!isToday(t) && (i === 0 || isToday(trips[i - 1])) && <p className="absence-divider">예정</p>}
          <div className="row-item">
            <div className="row-main">
              <strong><span className="label">{t.type || '출장'}</span>{t.name}</strong>
              {(t.reason || t.place) && <span>{[t.reason, t.place].filter(Boolean).join(' · ')}</span>}
              {t.substitute && <span>보결 {t.substitute}</span>}
            </div>
            <span className="row-side">{when(t)}{t.time ? ` ${t.time}` : ''}</span>
            <span className="head-actions">
              <button type="button" className="btn btn-mini" onClick={() => openModal('trips', t)}>수정</button>
              <button type="button" className="btn btn-mini" onClick={() => confirmDelete(actions, 'trips', t.id, '부재 기록')}>삭제</button>
            </span>
          </div>
        </div>
      ))}
      {trips.length === 0 && <p className="empty">오늘 부재와 예정된 부재가 없어요.</p>}
    </Panel>
  );
}

/* ---------- 특별실 예약 ---------- */
function RoomsPanel({ data, actions, openModal, settings, today }) {
  const [date, setDate] = useState(today);
  const [touched, setTouched] = useState(false);
  useEffect(() => { if (!touched) setDate(today); }, [today, touched]);
  useEffect(() => { if (date) actions.ensureRange(['reservations'], date); }, [date]); // eslint-disable-line react-hooks/exhaustive-deps
  const rooms = settings.rooms?.length ? settings.rooms : ROOMS;
  const periods = getPeriods(settings);
  const dayReservations = data.reservations
    .filter((r) => r.date === date)
    .sort((a, b) => `${a.room}${reservationTimeRange(a, periods).start}`
      .localeCompare(`${b.room}${reservationTimeRange(b, periods).start}`));
  return (
    <Panel
      title="특별실 예약현황판"
      action={(
        <span className="head-actions">
          <input type="date" className="date-input" value={date} onChange={(e) => { setTouched(e.target.value !== today); setDate(e.target.value); }} aria-label="예약 날짜" />
          <button type="button" className="btn btn-small" onClick={() => openModal('reservations', null, { date })}>예약하기</button>
        </span>
      )}
    >
      {[...new Set([...rooms, ...dayReservations.map((r) => r.room)])].map((room) => {
        const list = dayReservations.filter((r) => r.room === room);
        return (
          <div key={room} className="room-row">
            <strong className="room-name">{room}{!rooms.includes(room) && <small className="room-gone">목록에 없음</small>}</strong>
            <div className="room-slots">
              {list.length === 0 && <span className="room-free">예약 없음</span>}
              {list.map((r) => (
                <span key={r.id} className="slot">
                  <button type="button" className="slot-main"
                    title={`예약 수정 (${reservationTimeRange(r, periods).start}~${reservationTimeRange(r, periods).end})`}
                    onClick={() => openModal('reservations', r)}>
                    {r.seriesId ? '↻ ' : ''}{reservationLabel(r, periods)} {r.classLabel}{r.purpose ? ` · ${r.purpose}` : ''}
                  </button>
                  <button type="button" className="slot-x" aria-label="예약 삭제" onClick={() => (r.seriesId ? openModal('reservations', r) : confirmDelete(actions, 'reservations', r.id, '예약'))}>×</button>
                </span>
              ))}
            </div>
          </div>
        );
      })}
    </Panel>
  );
}

/* ---------- 회의록 ---------- */
function MeetingsPanel({ data, actions, openModal, settings }) {
  const [detail, setDetail] = useState(null);
  const meetings = [...data.meetings].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  return (
    <Panel
      title="회의록" badge="안건 · 결정"
      action={(
        <span className="head-actions">
          {settings?.meetingFolder && (
            <a className="btn btn-small" href={settings.meetingFolder} target="_blank" rel="noreferrer">회의록 폴더 ↗</a>
          )}
          <button type="button" className="btn btn-small" onClick={() => openModal('meetings')}>회의 추가</button>
        </span>
      )}
    >
      {meetings.map((m) => (
        <article key={m.id} className="meeting">
          <div className="meeting-head">
            <button type="button" className="meeting-title" onClick={() => setDetail(m)}>{m.title}</button>
            <span className="row-side">{formatKoreanDate(m.date)}{m.done ? '' : ' · 예정'}</span>
            <span className="head-actions">
              <button type="button" className="btn btn-mini" onClick={() => openModal('meetings', m)}>수정</button>
              <button type="button" className="btn btn-mini" onClick={() => confirmDelete(actions, 'meetings', m.id, '회의록')}>삭제</button>
            </span>
          </div>
        </article>
      ))}
      {meetings.length === 0 && <p className="empty">{data.older?.meetings ? '최근 회의가 없어요.' : '등록된 회의가 없어요.'}</p>}
      <OlderButton name="meetings" label="회의록" data={data} actions={actions} />
      {detail && (
        <Modal title={detail.title} onClose={() => setDetail(null)}>
          <p className="hint">{formatKoreanDate(detail.date)}</p>
          {(detail.agendaItems?.length ? detail.agendaItems : [{ agenda: detail.agenda, decision: detail.decision }])
            .map((a, i) => (
              <div key={i} className="agenda-detail">
                <p><span className="label">안건 {i + 1}</span> {a.agenda || '—'}</p>
                {a.decision
                  ? <p><span className="label decided">결정</span> {a.decision}</p>
                  : <p className="hint">결정 사항은 회의 후 기록해요.</p>}
              </div>
            ))}
          {settings?.meetingFolder && (
            <p><a href={settings.meetingFolder} target="_blank" rel="noreferrer">회의록 폴더에서 결과 보기 ↗</a></p>
          )}
        </Modal>
      )}
    </Panel>
  );
}

/* ---------- 하단: 공유드라이브 폴더 4개 (편집은 설정에서) ---------- */
function DrivePanel({ data, mode }) {
  const folders = [...(data.driveFolders || [])]
    .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0)
      || (a.name || '').localeCompare(b.name || ''))
    .slice(0, 4);
  return (
    <Panel className="panel-drive" title="공유드라이브 자료" badge={mode === 'demo' ? '폴더 예시' : '폴더 바로가기'}>
      <div className="folder-grid">
        {folders.map((f) => (
          <div key={f.id} className="folder-card">
            <a className="folder-link" href={f.url} target="_blank" rel="noreferrer">
              <span className="folder-icon" aria-hidden="true">📁</span>
              <span className="folder-name">{f.name}</span>
              <span className="folder-open">폴더 열기 ↗</span>
            </a>
          </div>
        ))}
      </div>
      {folders.length === 0 && <p className="empty">등록된 공유드라이브 폴더가 없어요. 관리자 설정에서 폴더를 추가해 주세요.</p>}
      <p className="hint">자주 쓰는 공유드라이브 폴더 4개를 보여줘요. 카드를 누르면 해당 폴더가 열립니다.</p>
    </Panel>
  );
}

/* ---------- 학급 설정: 학년별 학급 수를 −/+로 정한다 ---------- */
const GRADES = ['유치원', '1학년', '2학년', '3학년', '4학년', '5학년', '6학년'];
const MAX_BAN = 15;
// '3학년' → 3학년 0반, '3학년 2반' → 3학년 2반. '3학년 사랑반' 같은 그 밖의 이름은 null
const parseClass = (label) => {
  const found = label.trim().match(/^(유치원|[1-6]학년)(?:\s*([1-9]\d?)반)?$/);
  return found ? { grade: found[1], ban: Number(found[2] || 0) } : null;
};
// 없던 학년을 넣을 자리를 찾는 순서. 유치원 0, 'N학년' N, 그 밖은 맨 뒤
const gradeRank = (label) => {
  if (label.trim().startsWith('유치원')) return 0;
  const found = label.match(/^\s*(\d+)\s*학년/);
  return found ? Number(found[1]) : 99;
};
// 명패에 적는 반 이름: '1·2반', '1~4반'. 반을 나누지 않았으면 빈 글
const banSummary = (bans) => {
  const nums = bans.filter(Boolean);
  if (!nums.length) return '';
  if (nums.length > 2 && nums.every((n, i) => n === i + 1)) return `1~${nums.length}반`;
  return `${nums.join('·')}반`;
};
// 한 학년의 학급을 count개로 맞춘다. 1학급이면 '3학년', 2학급부터 '3학년 1반', '3학년 2반'.
// 남는 학급은 id를 유지해 제출 기록과 교직원의 학급이 이어진다. isMine은 그 학년의 명패에 속하는지
function setGradeCount(classes, grade, count, original, isMine) {
  const banOf = (c) => parseClass(c.label).ban;
  const kept = classes.filter(isMine).sort((a, b) => banOf(a) - banOf(b)).slice(0, count);
  const rest = classes.filter((c) => !isMine(c));
  const used = new Set(kept.map(banOf));
  const freeBan = () => { let n = 1; while (used.has(n)) n += 1; used.add(n); return n; };
  const taken = new Set([...rest, ...kept].map((c) => c.id));
  const block = Array.from({ length: count }, (_, i) => {
    const old = kept[i];
    const ban = count === 1 ? 0 : (old && banOf(old)) || freeBan();
    const label = ban ? `${grade} ${ban}반` : grade;
    if (old) return { ...old, label };
    // 뺐다가 다시 넣으면 창을 열 때 있던 id를 되살린다
    const spare = original.filter((c) => parseClass(c.label)?.grade === grade && !taken.has(c.id));
    const id = (spare.find((c) => c.label.trim() === label) || spare[0])?.id || `c${uid()}`;
    taken.add(id);
    return { id, label };
  }).sort((a, b) => banOf(a) - banOf(b));
  let at = classes.findIndex(isMine);
  if (at < 0) {
    const rank = gradeRank(grade);
    const after = rest.reduce((last, c, i) => (gradeRank(c.label) === rank ? i + 1 : last), -1);
    const next = rest.findIndex((c) => gradeRank(c.label) > rank);
    at = after >= 0 ? after : next >= 0 ? next : rest.length;
  }
  return [...rest.slice(0, at), ...block, ...rest.slice(at)];
}

// 직접 적은 이름이 'N학년' 꼴이고 그 학년이 2학급 이상이 되면 명패 규칙(1반, 2반)에 맞춘다
function tidyGrade(classes, id, original) {
  const found = parseClass(classes.find((c) => c.id === id)?.label || '');
  if (!found) return classes;
  const isMine = (c) => parseClass(c.label)?.grade === found.grade;
  const mine = classes.filter(isMine);
  if (mine.length < 2) return classes;
  // 반을 나누지 않은 칸이 있는데 '1반'을 적었으면, 원래 있던 칸이 1반(id)을 이어받는다
  const hasPlain = mine.some((c) => c.id !== id && parseClass(c.label).ban === 0);
  const list = hasPlain && found.ban === 1
    ? classes.map((c) => (c.id === id ? { ...c, label: found.grade } : c)) : classes;
  return setGradeCount(list, found.grade, mine.length, original, isMine);
}

function ClassEditor({ classes, original, onChange }) {
  // 이름을 적는 중인 칸은 '3학년'까지만 쳐도 명패로 옮겨 가지 않게 붙잡아 둔다
  const [editingId, setEditingId] = useState('');
  const isCustom = (c) => c.id === editingId || !parseClass(c.label);
  const total = classes.filter((c) => c.label.trim()).length;
  const remove = (id) => onChange(classes.filter((c) => c.id !== id));
  const addCustom = () => {
    const id = `c${uid()}`;
    onChange([...classes, { id, label: '' }]);
    setEditingId(id);
  };

  return (
    <>
      <p className="settings-note">−, +로 학년별 학급 수를 정해요. 2학급부터 1반, 2반으로 나뉘어요.</p>
      <div className="class-board">
        {GRADES.map((grade) => {
          const isMine = (c) => !isCustom(c) && parseClass(c.label).grade === grade;
          const bans = classes.filter(isMine).map((c) => parseClass(c.label).ban).sort((a, b) => a - b);
          const count = bans.length;
          const change = (next) => onChange(setGradeCount(classes, grade, next, original, isMine));
          return (
            <div key={grade} role="group" aria-label={grade}
              className={`class-col${count === 0 ? ' none' : count > 1 ? ' split' : ''}`}>
              <div className="class-col-head">{grade}</div>
              <div className="class-col-body" aria-live="polite">
                <span className="class-col-count">{count}</span>
                <span className="class-col-names">{count === 0 ? '없음' : banSummary(bans)}</span>
              </div>
              <div className="class-step">
                <button type="button" aria-label={`${grade} 학급 줄이기`} disabled={count === 0}
                  onClick={() => change(count - 1)}>−</button>
                <button type="button" aria-label={`${grade} 학급 늘리기`} disabled={count >= MAX_BAN}
                  onClick={() => change(count + 1)}>+</button>
              </div>
            </div>
          );
        })}
        <div className="class-col class-col-total">
          <div className="class-col-head">계</div>
          <div className="class-col-body" aria-live="polite">
            <span className="class-col-count">{total}</span>
            <span className="class-col-names">학급</span>
          </div>
          <div className="class-step" aria-hidden="true" />
        </div>
      </div>
      <div className="class-extra">
        <span className="class-extra-title">그 밖의 학급</span>
        {classes.filter(isCustom).map((c) => (
          <span className="class-pill" key={c.id}>
            <input value={c.label} aria-label="학급 이름" placeholder="예: 특수학급" autoFocus={c.id === editingId}
              style={{ width: `${Math.min(14, Math.max(7, c.label.length + 1))}em` }}
              onFocus={() => setEditingId(c.id)}
              onBlur={() => {
                setEditingId('');
                if (!c.label.trim()) remove(c.id);
                else onChange(tidyGrade(classes, c.id, original));
              }}
              onChange={(e) => onChange(classes.map((x) => (x.id === c.id ? { ...x, label: e.target.value } : x)))}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault(); // 설정 저장으로 넘어가지 않게. 한글 조합 중의 Enter는 흘려보낸다
                if (!e.nativeEvent.isComposing) e.currentTarget.blur();
              }} />
            <button type="button" aria-label={`${c.label} 삭제`} onClick={() => remove(c.id)}>×</button>
          </span>
        ))}
        <button type="button" className="class-pill-add" onClick={addCustom}>+ 직접 입력</button>
      </div>
    </>
  );
}

/* ---------- 설정 (관리자만) ---------- */
function SettingsModal({ data, actions, mode, onClose }) {
  const s = data.settings || {};
  const [draft, setDraft] = useState(() => ({
    foldersManual: Boolean(s.foldersManual),
    schoolName: s.schoolName || SCHOOL_NAME,
    defaultEventView: s.defaultEventView || 'week',
    useClassCheck: Boolean(s.useClassCheck),
    classes: (s.classes?.length ? s.classes : CLASSES).map((c) => ({ ...c })),
    rooms: (s.rooms?.length ? s.rooms : ROOMS).map((name) => ({ orig: name, name })),
    periods: getPeriods(s).map((pd) => ({ ...pd })),
    admins: (s.admins || []).map((a) => ({ ...a })),
    attachmentFolder: s.attachmentFolder || '',
    uploadUrl: s.uploadUrl || '',
    meetingFolder: s.meetingFolder || '',
    members: (data.members || []).map((m) => ({
      id: m.id || m.email || '', name: m.name || '', email: m.email || m.id || '', role: m.role === 'admin' ? 'admin' : 'teacher', classId: m.classId || '',
    })),
    publicData: {
      showWeather: true, showAir: true, showMeal: true,
      regionName: '', gridX: '', gridY: '', uvAreaNo: '', educationOfficeCode: '', schoolCode: '',
      ...(s.publicData || {}),
    },
  }));
  const [folders, setFolders] = useState(() => [...(data.driveFolders || [])]
    .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0))
    .map((f) => ({ id: f.id, name: f.name, url: f.url, manual: f.manual, origName: f.name, origUrl: f.url })));
  const [openedDraft] = useState(draft);
  const [openedFolders] = useState(folders);
  const [error, setError] = useState('');
  const [importText, setImportText] = useState('');
  const [qrUrl, setQrUrl] = useState('');
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    QRCode.toDataURL(window.location.href, { width: 220, margin: 1 }).then(setQrUrl).catch(() => {});
  }, []);
  const [saving, setSaving] = useState(false);
  // 큰 목록별 접기: 처음 열면 첫 묶음만 펼침
  const [openGroup, setOpenGroup] = useState('school');
  const groupHead = (id, title) => (
    <button type="button" className="settings-group-head" aria-expanded={openGroup === id}
      onClick={() => setOpenGroup(openGroup === id ? '' : id)}>
      <span>{title}</span>
      <span aria-hidden="true">{openGroup === id ? '▴' : '▾'}</span>
    </button>
  );
  const setPublic = (patch) => setDraft((d) => ({ ...d, publicData: { ...d.publicData, ...patch } }));
  const set = (patch) => setDraft((d) => ({ ...d, ...patch }));

  const move = (list, index, dir) => {
    const next = [...list];
    const target = index + dir;
    if (target < 0 || target >= next.length) return list;
    [next[index], next[target]] = [next[target], next[index]];
    return next;
  };

  const parseMembers = (text) => text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    .filter((line) => !/^이름\s*[,	]/.test(line))
    .map((line) => {
      const parts = line.split(/[,	;]/).map((p) => p.trim());
      const email = parts.find((p) => p.includes('@')) || '';
      const name = parts.find((p) => p && !p.includes('@') && !/^(admin|teacher|member|관리자|교직원)$/i.test(p)) || '';
      let role = '';
      if (parts.some((p) => /^(admin|관리자)$/i.test(p))) role = 'admin';
      else if (parts.some((p) => /^(teacher|member|교직원)$/i.test(p))) role = 'teacher';
      return { name, email: email.toLowerCase(), role };
    }).filter((m) => m.email);
  const applyImport = (text) => {
    const imported = parseMembers(text);
    if (!imported.length) { setError('가져올 명단이 없어요. 이름,이메일,권한 형식으로 넣어 주세요.'); return; }
    const merged = new Map(draft.members.filter((m) => m.email.trim()).map((m) => [m.email.trim().toLowerCase(), m]));
    imported.forEach((m) => {
      const old = merged.get(m.email);
      merged.set(m.email, { ...old, email: m.email, name: m.name || old?.name || '', role: m.role || old?.role || 'teacher' });
    });
    set({ members: [...merged.values()] });
    setImportText('');
    setError('');
  };
  const exportMembers = () => {
    const csv = '이름,이메일,권한\n' + draft.members.filter((m) => m.email.trim())
      .map((m) => `${m.name},${m.email},${m.role}`).join('\n');
    const url = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = '온라인교무실-교직원명단.csv'; a.click();
    URL.revokeObjectURL(url);
  };

  // 화면의 입력값을 저장 모양으로 바꾼다. 처음 연 값에도 똑같이 적용해 '바꾼 것'만 골라낸다
  const buildSettings = (d) => ({
    schoolName: d.schoolName.trim(),
    defaultEventView: d.defaultEventView,
    useClassCheck: d.useClassCheck,
    classes: d.classes.filter((c) => c.label.trim()),
    rooms: d.rooms.map((r) => r.name.trim()).filter(Boolean),
    periods: d.periods.map((pd) => ({ id: pd.id, label: pd.label.trim(), start: pd.start, end: pd.end }))
      .filter((pd) => pd.label || pd.start || pd.end),
    attachmentFolder: d.attachmentFolder.trim(),
    uploadUrl: d.uploadUrl.trim(),
    meetingFolder: d.meetingFolder.trim(),
    foldersManual: d.foldersManual,
    publicData: {
      ...d.publicData,
      regionName: d.publicData.regionName.trim(),
      gridX: String(d.publicData.gridX).trim(),
      gridY: String(d.publicData.gridY).trim(),
      educationOfficeCode: d.publicData.educationOfficeCode.trim().toUpperCase(),
      schoolCode: d.publicData.schoolCode.trim(),
      uvAreaNo: String(d.publicData.uvAreaNo || '').trim(),
    },
  });
  const buildMembers = (d) => d.members.filter((m) => m.email.trim() || m.name.trim()).map((m) => ({
    id: m.id || '',
    data: {
      name: m.name.trim(), email: m.email.trim().toLowerCase(), role: m.role,
      // 빈 값도 보내야 '학급 없음'이 저장된다. 목록에서 지운 학급도 비운다
      classId: d.classes.some((c) => c.id === m.classId && c.label.trim()) ? m.classId : '',
    },
  }));
  const buildFolders = (list) => list.filter((f) => f.name.trim() || f.url.trim()).map((f, index) => {
    const changed = !f.id || f.name.trim() !== f.origName || f.url.trim() !== f.origUrl;
    return {
      id: f.id || null,
      data: {
        name: f.name.trim(), url: f.url.trim(), order: String(index + 1),
        ...(changed ? { manual: 'true' } : (f.manual ? { manual: f.manual } : {})),
      },
    };
  });

  const dirty = () => !sameValue(openedDraft, draft) || !sameValue(openedFolders, folders);
  const requestClose = () => {
    if (saving && !window.confirm('아직 저장 중이에요. 그래도 창을 닫을까요?')) return;
    if (!saving && dirty() && !window.confirm('바꾼 설정이 저장되지 않았어요. 닫을까요?')) return;
    onClose();
  };

  const save = async (e) => {
    e.preventDefault();
    if (saving) return;
    const full = buildSettings(draft);
    const before = buildSettings(openedDraft);
    const members = buildMembers(draft);
    const cleanFolders = buildFolders(folders);
    const { classes, rooms, periods } = full;
    if (!full.schoolName) { setError('학교 이름을 입력해 주세요.'); return; }
    if (draft.useClassCheck && classes.length === 0) { setError('학급을 하나 이상 입력해 주세요.'); return; }
    const classNames = classes.map((c) => c.label.replace(/\s/g, ''));
    // 학급을 바꾼 경우에만 확인한다 (다른 설정 저장까지 막지 않게)
    if (!sameValue(classes, before.classes) && new Set(classNames).size !== classNames.length) {
      setError('학급 이름이 겹쳐요.'); return;
    }
    if (rooms.length === 0) { setError('특별실을 하나 이상 입력해 주세요.'); return; }
    if (new Set(rooms).size !== rooms.length) { setError('특별실 이름이 겹쳐요.'); return; }
    if (periods.length === 0) { setError('시정표에 교시를 하나 이상 입력해 주세요.'); return; }
    if (periods.some((pd) => !pd.label || !pd.start || !pd.end || pd.start >= pd.end)) {
      setError('시정표 교시 이름과 시작·종료 시각을 확인해 주세요. 종료 시각은 시작보다 늦어야 해요.'); return;
    }
    if (new Set(periods.map((pd) => pd.label)).size !== periods.length) {
      setError('시정표 교시 이름이 겹쳐요.'); return;
    }
    if (periods.some((pd, i) => i > 0 && pd.start < periods[i - 1].end)) {
      setError('시정표 교시 시각이 겹치거나 순서가 맞지 않아요.'); return;
    }

    // 교직원: 바꾸거나 새로 넣은 사람, 지운 사람만
    const opened = buildMembers(openedDraft);
    const openedById = new Map(opened.filter((m) => m.id).map((m) => [m.id, m.data]));
    const upserts = members.filter((m) => !m.id || !sameValue(openedById.get(m.id), m.data))
      .map((m) => ({ oldId: m.id, data: m.data }));
    const removed = [...openedById.keys()].filter((id) => !members.some((m) => m.id === id));
    if (upserts.length || removed.length) {
      if (members.some(({ data: m }) => !m.name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(m.email))) {
        setError('교직원 명단의 이름과 이메일을 확인해 주세요.'); return;
      }
      if (new Set(members.map((m) => m.data.email)).size !== members.length) {
        setError('교직원 명단에 같은 이메일이 겹쳐요.'); return;
      }
      if (!members.some((m) => m.data.role === 'admin')) { setError('관리자가 한 명 이상 있어야 해요.'); return; }
    }
    if (cleanFolders.some((f) => !f.data.name || !/^https?:\/\/.+/.test(f.data.url))) {
      setError('폴더 이름과 http(s)로 시작하는 링크를 입력해 주세요.'); return;
    }

    // 폴더: 순서·개수가 바뀌면 전부, 아니면 고친 것만
    const openedList = buildFolders(openedFolders);
    const openedByFolder = new Map(openedList.map((f) => [f.id, f.data]));
    const moved = !sameValue(openedList.map((f) => f.id), cleanFolders.map((f) => f.id));
    const folderChanges = {
      upserts: moved ? cleanFolders : cleanFolders.filter((f) => !sameValue(openedByFolder.get(f.id), f.data)),
      removed: openedList.map((f) => f.id).filter((id) => !cleanFolders.some((f) => f.id === id)),
    };

    const patch = Object.fromEntries(changedKeys(before, full).filter((k) => k !== 'publicData').map((k) => [k, full[k]]));
    const publicPatch = changedKeys(before.publicData, full.publicData);
    if (publicPatch.length) patch.publicData = Object.fromEntries(publicPatch.map((k) => [k, full.publicData[k]]));

    setError(''); setSaving(true);
    try {
      // 특별실 이름을 바꾸거나 지웠으면 앞으로 잡힌 예약을 확인한다
      const renames = new Map(draft.rooms.filter((r) => r.orig && r.name.trim() && r.name.trim() !== r.orig)
        .map((r) => [r.orig, r.name.trim()]));
      const gone = openedDraft.rooms.map((r) => r.orig).filter((o) => !draft.rooms.some((r) => r.orig === o && r.name.trim()));
      let roomMoves = [];
      if (renames.size || gone.length) {
        const future = await actions.findReservations({ from: todayISO(), to: '9999-12-31' });
        roomMoves = future.filter((r) => renames.has(r.room)).map((r) => ({ id: r.id, room: renames.get(r.room) }));
        const lost = future.filter((r) => gone.includes(r.room) && !renames.has(r.room)).length;
        if (lost && !window.confirm(`삭제하는 특별실에 앞으로 잡힌 예약이 ${lost}건 있어요.\n예약은 현황판에 '목록에 없음'으로 남아요. 저장할까요?`)) {
          setSaving(false); return;
        }
      }
      await actions.saveAllSettings({
        patch,
        full: { ...full, admins: members.filter((m) => m.data.role === 'admin').map((m) => ({ name: m.data.name, email: m.data.email })),
          adminEmails: members.filter((m) => m.data.role === 'admin').map((m) => m.data.email) },
        members: { upserts, removed },
        folders: folderChanges,
        roomMoves,
      });
      onClose();
    } catch (err) {
      setError(`저장하지 못했어요: ${err.message}`);
      setSaving(false);
    }
  };

  const listRow = (key, input, onRemove, onUp, onDown) => (
    <div className="settings-row" key={key}>
      {input}
      <button type="button" className="btn btn-mini" aria-label="위로" onClick={onUp}>↑</button>
      <button type="button" className="btn btn-mini" aria-label="아래로" onClick={onDown}>↓</button>
      <button type="button" className="btn btn-mini" onClick={onRemove}>삭제</button>
    </div>
  );

  return (
    <Modal title="설정" onClose={requestClose} wide>
      <form className="modal-form settings-form" onSubmit={save}>
        <div className="settings-group">
          {groupHead('school', '학교 · 학급')}
          {openGroup === 'school' && (<>
        <fieldset>
          <legend>학교 이름 · 표시</legend>
          <label className="field-label">상단 제목
            <input value={draft.schoolName} onChange={(e) => set({ schoolName: e.target.value })} placeholder="예: ○○초등학교 온라인교무실" />
          </label>
          <label className="field-label">학교 행사 기본 보기
            <select value={draft.defaultEventView} onChange={(e) => set({ defaultEventView: e.target.value })}>
              <option value="week">주중행사</option>
              <option value="month">월중행사</option>
            </select>
          </label>
        </fieldset>

        <fieldset>
          <legend>학급 설정</legend>
          <label className="check-toggle">
            <input type="checkbox" checked={draft.useClassCheck}
              onChange={(e) => set({ useClassCheck: e.target.checked })} />
            학급별 제출 받기를 기본으로 켜기
            <span className="check-toggle-note">할일마다 추가·수정 창에서 따로 켜고 끌 수 있어요. 켜 두면 따로 정하지 않은 할일에 학급 칩이 보여요</span>
          </label>
          <ClassEditor classes={draft.classes} original={openedDraft.classes}
            onChange={(classes) => set({ classes })} />
        </fieldset>
          </>)}
        </div>

        <div className="settings-group">
          {groupHead('rooms', '특별실 · 시정표')}
          {openGroup === 'rooms' && (<>
        <fieldset>
          <legend>특별실 설정</legend>
          {draft.rooms.map((room, i) => listRow(`room-${i}`,
            <input value={room.name} aria-label="특별실 이름"
              onChange={(e) => set({ rooms: draft.rooms.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />,
            () => set({ rooms: draft.rooms.filter((_, j) => j !== i) }),
            () => set({ rooms: move(draft.rooms, i, -1) }),
            () => set({ rooms: move(draft.rooms, i, 1) })))}
          <button type="button" className="btn btn-small settings-add"
            onClick={() => set({ rooms: [...draft.rooms, { orig: '', name: '' }] })}>특별실 추가</button>
          <p className="hint">특별실 이름을 바꾸면 오늘 이후 예약도 새 이름으로 바뀌어요. 지난 예약은 옛 이름으로 남아요.</p>
        </fieldset>

        <fieldset>
          <legend>시정표 (특별실 예약 교시)</legend>
          <p className="hint settings-note">
            학교 시정표대로 교시별 시작·종료 시각을 입력해 주세요.
            초등학교 40분, 중학교 45분, 고등학교 50분 수업처럼 학교마다 달라요.
            예약은 시작 교시~종료 교시로 잡아요.
          </p>
          {draft.periods.map((pd, i) => listRow(pd.id,
            <span className="settings-period-inputs">
              <input value={pd.label} placeholder="예: 1교시" aria-label="교시 이름"
                onChange={(e) => set({ periods: draft.periods.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} />
              <input type="time" value={pd.start} aria-label={`${pd.label || '교시'} 시작 시각`}
                onChange={(e) => set({ periods: draft.periods.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)) })} />
              <span aria-hidden="true">~</span>
              <input type="time" value={pd.end} aria-label={`${pd.label || '교시'} 종료 시각`}
                onChange={(e) => set({ periods: draft.periods.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)) })} />
            </span>,
            () => set({ periods: draft.periods.filter((_, j) => j !== i) }),
            () => set({ periods: move(draft.periods, i, -1) }),
            () => set({ periods: move(draft.periods, i, 1) })))}
          <button type="button" className="btn btn-small settings-add"
            onClick={() => set({
              periods: [...draft.periods, {
                id: `p${Date.now()}`, label: `${draft.periods.length + 1}교시`, start: '', end: '',
              }],
            })}>교시 추가</button>
        </fieldset>
          </>)}
        </div>

        <div className="settings-group">
          {groupHead('folders', '공유드라이브 폴더')}
          {openGroup === 'folders' && (<>
        <fieldset>
          <legend>공유드라이브 폴더</legend>
          {folders.map((f, i) => listRow(f.id || `new-${i}`,
            <span className="settings-folder-inputs">
              <input value={f.name} placeholder="폴더 이름" aria-label="폴더 이름"
                onChange={(e) => setFolders(folders.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
              <input value={f.url} placeholder="드라이브 폴더 링크" aria-label="폴더 링크"
                onChange={(e) => setFolders(folders.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)))} />
            </span>,
            () => { setFolders(folders.filter((_, j) => j !== i)); set({ foldersManual: true }); },
            () => { setFolders(move(folders, i, -1)); set({ foldersManual: true }); },
            () => { setFolders(move(folders, i, 1)); set({ foldersManual: true }); }))}
          <button type="button" className="btn btn-small settings-add"
            onClick={() => { setFolders([...folders, { id: null, name: '', url: '' }]); set({ foldersManual: true }); }}>폴더 추가</button>
          <label className="check-toggle">
            <input type="checkbox" checked={!draft.foldersManual} onChange={(e) => set({ foldersManual: !e.target.checked })} />
            공유드라이브에서 폴더 자동으로 가져오기
            <span className="check-toggle-note">폴더를 추가·삭제하거나 순서를 바꾸면 꺼져요</span>
          </label>
          <p className="hint">하단에는 앞의 4개 폴더가 보여요. 여기서 고친 폴더 이름·링크는 자동 가져오기가 덮어쓰지 않아요.</p>
          <label className="field-label">첨부 자동 업로드 폴더 (공유드라이브 폴더 링크, 선택)
            <input value={draft.attachmentFolder} placeholder="비워 두면 첨부가 문서에 직접 저장돼요"
              onChange={(e) => set({ attachmentFolder: e.target.value })} />
          </label>
          <p className="hint">첨부 폴더 링크예요. 업로드 주소와 함께 지정하면 등록할 때 이 폴더에 저장돼요.</p>
          <label className="field-label">첨부 업로드 주소 (Apps Script 웹 앱 주소)
            <input value={draft.uploadUrl} placeholder="https://script.google.com/macros/s/.../exec"
              onChange={(e) => set({ uploadUrl: e.target.value })} />
          </label>
          <p className="hint">업로드 주소와 첨부 폴더를 모두 지정하면 등록할 때 Apps Script가 폴더에 저장해요. 선생님은 추가 권한 동의가 필요 없어요.</p>
          <label className="field-label">회의록 폴더 링크 (공유드라이브, 선택)
            <input value={draft.meetingFolder} placeholder="회의록 패널에 폴더 버튼이 생겨요"
              onChange={(e) => set({ meetingFolder: e.target.value })} />
          </label>
        </fieldset>
          </>)}
        </div>

        <div className="settings-group">
          {groupHead('public', '공공데이터')}
          {openGroup === 'public' && (<>
        <fieldset>
          <legend>날씨 · 대기질 · 급식 표시</legend>
          <label className="check-toggle">
            <input type="checkbox" checked={draft.publicData.showWeather}
              onChange={(e) => setPublic({ showWeather: e.target.checked })} />
            날씨·온도 표시
          </label>
          <label className="check-toggle">
            <input type="checkbox" checked={draft.publicData.showAir}
              onChange={(e) => setPublic({ showAir: e.target.checked })} />
            대기질(미세먼지) 표시
          </label>
          <label className="check-toggle">
            <input type="checkbox" checked={draft.publicData.showMeal}
              onChange={(e) => setPublic({ showMeal: e.target.checked })} />
            오늘 급식 표시
          </label>
          <label className="field-label">지역명 (에어코리아 시도명)
            <input value={draft.publicData.regionName} placeholder="예: 충청남도"
              onChange={(e) => setPublic({ regionName: e.target.value })} />
          </label>
          <span className="settings-folder-inputs">
            <label className="field-label">기상청 격자 X
              <input value={draft.publicData.gridX} placeholder="예: 63" inputMode="numeric"
                onChange={(e) => setPublic({ gridX: e.target.value })} />
            </label>
            <label className="field-label">기상청 격자 Y
              <input value={draft.publicData.gridY} placeholder="예: 110" inputMode="numeric"
                onChange={(e) => setPublic({ gridY: e.target.value })} />
            </label>
          </span>
          <label className="field-label">자외선 지역 코드 (행정구역코드, 선택)
            <input value={draft.publicData.uvAreaNo || ''} placeholder="예: 4420000000" inputMode="numeric"
              onChange={(e) => setPublic({ uvAreaNo: e.target.value })} />
          </label>
          <span className="settings-folder-inputs">
            <label className="field-label">시도교육청 코드 (나이스)
              <input value={draft.publicData.educationOfficeCode} placeholder="예: N10"
                onChange={(e) => setPublic({ educationOfficeCode: e.target.value })} />
            </label>
            <label className="field-label">학교 코드 (나이스)
              <input value={draft.publicData.schoolCode} placeholder="예: 8140000"
                onChange={(e) => setPublic({ schoolCode: e.target.value })} />
            </label>
          </span>
          <div className="settings-guide">
            <strong>API 키는 이 화면에 입력하지 않아요</strong>
            <p>
              공공데이터 키는 Apps Script 프로젝트 설정의 <b>스크립트 속성</b>에만 보관해요.
              브라우저로 내려보내지 않기 위해서예요. 키를 바꾸거나 새로 발급받으면:
            </p>
            <ol>
              <li>학교 Google 계정으로 Apps Script 프로젝트(아침 불러오기 스크립트)를 여세요.</li>
              <li>왼쪽 톱니바퀴 <b>프로젝트 설정 → 스크립트 속성</b>으로 가세요.</li>
              <li><code>DATA_GO_KR_SERVICE_KEY</code>(기상청·에어코리아 공용),
                <code>NEIS_API_KEY</code>(급식) 값을 새 키로 교체하고 저장하세요.
                기상청·에어코리아 키를 따로 쓰면 <code>KMA_SERVICE_KEY</code>,
                <code>AIRKOREA_SERVICE_KEY</code>에 각각 넣으면 돼요.</li>
              <li>다음 동기화(아침 7시 또는 1시간 간격)부터 새 키로 불러와요.
                바로 확인하려면 스크립트에서 <code>syncPublicDataToFirestore</code>를 한 번 실행하세요.</li>
            </ol>
            <p>
              키 발급: 기상청·에어코리아는 공공데이터포털(data.go.kr)에서
              ‘기상청 단기예보 조회서비스’, ‘기상청 생활기상지수 조회서비스(자외선)’와 ‘한국환경공단 에어코리아 대기오염정보’를 신청하고,
              급식은 나이스 교육정보 개방 포털(open.neis.go.kr)에서 인증키를 발급받아요.
              학교 코드와 시도교육청 코드는 나이스 포털의 학교 기본정보에서 확인할 수 있어요.
            </p>
          </div>
        </fieldset>
          </>)}
        </div>

        <div className="settings-group">
          {groupHead('admin', '교직원 · 동기화')}
          {openGroup === 'admin' && (<>
        <fieldset>
          <legend>교직원 명단</legend>
          <p className="hint settings-note">
            여기에 등록된 이메일만 로그인해서 볼 수 있어요. 학교 계정을 권해요.
            관리자는 설정 메뉴까지 열 수 있고, 교직원은 할일·공지·예약 등을 입력할 수 있어요.
            학급을 정하면 제출 체크의 '내 학급'에 자동으로 표시돼요.
          </p>
          {draft.members.map((m, i) => (
            <div className="settings-row settings-member-row" key={`member-${i}`}>
              <span className="settings-folder-inputs settings-member-inputs">
                <input value={m.name} placeholder="이름" aria-label="교직원 이름"
                  onChange={(e) => set({ members: draft.members.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
                <input value={m.email} placeholder="학교 계정 이메일" aria-label="교직원 이메일"
                  onChange={(e) => set({ members: draft.members.map((x, j) => (j === i ? { ...x, email: e.target.value } : x)) })} />
                <select value={draft.classes.some((c) => c.id === m.classId) ? m.classId : ''} aria-label="담당 학급"
                  onChange={(e) => set({ members: draft.members.map((x, j) => (j === i ? { ...x, classId: e.target.value } : x)) })}>
                  <option value="">학급 없음</option>
                  {draft.classes.filter((c) => c.label.trim()).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                </select>
                <select value={m.role} aria-label="권한"
                  onChange={(e) => set({ members: draft.members.map((x, j) => (j === i ? { ...x, role: e.target.value } : x)) })}>
                  <option value="teacher">교직원</option>
                  <option value="admin">관리자</option>
                </select>
              </span>
              <button type="button" className="btn btn-mini"
                onClick={() => set({ members: draft.members.filter((_, j) => j !== i) })}>삭제</button>
            </div>
          ))}
          <button type="button" className="btn btn-small settings-add"
            onClick={() => set({ members: [...draft.members, { name: '', email: '', role: 'teacher' }] })}>교직원 추가</button>
          <p className="hint settings-note">일괄 가져오기: 한 줄에 이름,이메일,권한(admin 또는 teacher). 엑셀에서 복사한 표도 붙여넣을 수 있어요. 같은 이메일은 새 값으로 교체돼요.</p>
          <textarea value={importText} rows={4} placeholder={'홍길동,hong@school.kr,teacher\n김영희,kim@school.kr,admin'}
            aria-label="교직원 명단 일괄 가져오기" onChange={(e) => setImportText(e.target.value)} />
          <div className="settings-row">
            <button type="button" className="btn btn-small" onClick={() => applyImport(importText)}>붙여넣은 명단 가져오기</button>
            <label className="btn btn-small">
              CSV 파일 가져오기
              <input type="file" accept=".csv,.txt,text/csv,text/plain" hidden
                onChange={async (e) => { const f = e.target.files?.[0]; if (f) applyImport(await f.text()); e.target.value = ''; }} />
            </label>
            <button type="button" className="btn btn-small" onClick={exportMembers}>CSV 내보내기</button>
          </div>
        </fieldset>

        <fieldset>
          <legend>동기화 상태</legend>
          <p className="settings-sync">
            {mode === 'demo'
              ? '데모 모드예요. 실연동에서는 웍스 행사와 드라이브 폴더를 마지막으로 불러온 시각이 여기에 표시돼요.'
              : `마지막 동기화: ${data.lastSync || '기록 없음'} (웍스 행사명 · 공유드라이브 폴더)`}
          </p>
        </fieldset>
          </>)}
        </div>

        <div className="settings-group">
          {groupHead('share', '선생님께 알리기')}
          {openGroup === 'share' && (<>
        <fieldset>
          <div className="settings-share">
            {qrUrl && <img src={qrUrl} alt="온라인교무실 접속 QR" width="132" height="132" />}
            <div>
              <p className="hint settings-note">휴대폰 카메라로 QR을 찍으면 바로 열려요. 열린 뒤 공유 메뉴에서 홈 화면에 추가하면 앱처럼 쓸 수 있어요.</p>
              <p className="settings-share-url">{window.location.href}</p>
              <button type="button" className="btn btn-small" onClick={async () => {
                await navigator.clipboard.writeText(window.location.href);
                setCopied(true);
              }}>{copied ? '복사됐어요' : '주소 복사'}</button>
            </div>
          </div>
        </fieldset>
          </>)}
        </div>
        {error && <p className="error">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={requestClose}>취소</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? '저장 중…' : '설정 저장'}</button>
        </div>
      </form>
    </Modal>
  );
}
