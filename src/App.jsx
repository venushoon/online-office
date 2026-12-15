import { useMemo, useState } from 'react';
import { useDashboard } from './lib/useDashboard.js';
import { CLASSES, ROOMS } from './lib/seed.js';
import {
  DAY_NAMES, todayISO, weekDates, monthCells,
  formatKoreanDate, formatFullDate,
} from './lib/date.js';
import {
  MAX_PHOTOS, MAX_FILE_BYTES, MAX_TOTAL_BYTES,
  formatBytes, attachmentsBytes, validateAttachments,
  compressPhoto, fileToAttachment, linkToAttachment,
} from './lib/attachments.js';

const SCHOOL_NAME = import.meta.env.VITE_SCHOOL_NAME || '온라인교무실';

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

function AddToggle({ open, onClick, label }) {
  return (
    <button type="button" className="btn btn-small" onClick={onClick}>
      {open ? '닫기' : label}
    </button>
  );
}

export default function App() {
  const { mode, user, member, data, actions, authError, storageError, signIn, signOut } = useDashboard();
  const today = todayISO();

  // 보기 전환: 실연동에서는 역할이 기준, 업무지원팀만 담임 보기로 미리 볼 수 있음
  const realRole = mode === 'demo' ? null : member?.role;
  const [view, setView] = useState('support');
  const effectiveView = mode === 'firebase' && realRole === 'teacher' ? 'teacher' : view;
  const canEdit = effectiveView === 'support' && (mode === 'demo' || realRole === 'support' || realRole === 'admin');
  const [myClass, setMyClass] = useState(mode === 'firebase' ? '' : 'g4');
  const effectiveClass = mode === 'firebase' && member?.classId ? member.classId : myClass;

  if (mode === 'firebase' && !user) {
    return (
      <div className="gate">
        <h1>{SCHOOL_NAME}</h1>
        <p>학교 Google 계정으로 로그인해 주세요.</p>
        {authError && <p className="error">{authError}</p>}
        <button type="button" className="btn btn-primary" onClick={signIn}>Google 계정으로 로그인</button>
      </div>
    );
  }
  if (mode === 'firebase' && user && !member) {
    return (
      <div className="gate">
        <h1>{SCHOOL_NAME}</h1>
        <p>{user.email}</p>
        <p className="error">{authError || '허용 명단을 확인하고 있어요…'}</p>
        <button type="button" className="btn" onClick={signOut}>로그아웃</button>
      </div>
    );
  }
  if (!data) {
    return <div className="gate"><p>불러오는 중이에요…</p></div>;
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-title">
          <h1>{SCHOOL_NAME}</h1>
          <p>{formatFullDate(today)}</p>
        </div>
        <div className="topbar-right">
          <span className="sync-note">
            {mode === 'demo'
              ? '데모 모드 · 예시 데이터'
              : `행사 동기화 ${data.lastSync || '기록 없음'}`}
          </span>
          <div className="view-switch" role="tablist" aria-label="보기 전환">
            <button
              type="button" role="tab" aria-selected={effectiveView === 'teacher'}
              className={effectiveView === 'teacher' ? 'active' : ''}
              onClick={() => setView('teacher')}
            >담임교사</button>
            <button
              type="button" role="tab" aria-selected={effectiveView === 'support'}
              className={effectiveView === 'support' ? 'active' : ''}
              disabled={mode === 'firebase' && realRole === 'teacher'}
              onClick={() => setView('support')}
            >업무지원팀</button>
          </div>
          {effectiveView === 'teacher' && !(mode === 'firebase' && member?.classId) && (
            <label className="class-select">
              내 학급
              <select value={effectiveClass} onChange={(e) => setMyClass(e.target.value)}>
                {CLASSES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </label>
          )}
          {mode === 'demo' && (
            <button type="button" className="btn btn-ghost" onClick={actions.resetDemo}>예시 초기화</button>
          )}
          {mode === 'firebase' && (
            <button type="button" className="btn btn-ghost" onClick={signOut}>
              {member?.name || user.email} · 로그아웃
            </button>
          )}
        </div>
      </header>

      {authError && mode === 'firebase' && <p className="error banner">{authError}</p>}
      {storageError && <p className="error banner">{storageError}</p>}

      <main className="board">
        <div className="board-top">
          <TasksPanel
            data={data} actions={actions} canEdit={canEdit}
            view={effectiveView} myClass={effectiveClass} today={today}
          />
          <EventsPanel events={data.events} today={today} lastSync={data.lastSync} mode={mode} />
        </div>
        <div className="board-trio">
          <MeetingsPanel data={data} actions={actions} canEdit={canEdit} today={today} />
          <RoomsPanel data={data} actions={actions} canEdit={canEdit} today={today} />
          <TripsPanel data={data} actions={actions} canEdit={canEdit} today={today} />
        </div>
        <DrivePanel files={data.driveFiles} mode={mode} />
      </main>

      <footer className="footer">
        행사 일정은 네이버웍스 캘린더에서 입력하고, 이 화면은 불러오기만 해요.
        {mode === 'demo' && ' 지금은 예시 데이터로 동작하는 데모예요. 입력한 내용은 이 브라우저에 저장돼요.'}
      </footer>
    </div>
  );
}

/* ---------- 첨부 (사진·파일·링크) ---------- */
function AttachmentList({ attachments }) {
  const [lightbox, setLightbox] = useState(null);
  if (!attachments?.length) return null;
  const photos = attachments.filter((a) => a.kind === 'photo');
  const rest = attachments.filter((a) => a.kind !== 'photo');
  return (
    <div className="attachments">
      {photos.length > 0 && (
        <div className="attach-photos">
          {photos.map((a) => (
            <button
              key={a.id} type="button" className="attach-thumb"
              title={`${a.name} 크게 보기`} onClick={() => setLightbox(a)}
            >
              <img src={a.dataUrl} alt={a.name} loading="lazy" />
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
              <a href={lightbox.dataUrl} download={lightbox.name}>내려받기</a>
              <button type="button" className="btn btn-mini" onClick={() => setLightbox(null)}>닫기</button>
            </figcaption>
          </figure>
        </div>
      )}
    </div>
  );
}

function AttachmentPicker({ attachments, onChange }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkName, setLinkName] = useState('');

  const addAttachments = (next) => {
    const merged = [...attachments, ...next];
    const problem = validateAttachments(merged);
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
      for (const file of files.slice(0, room)) compressed.push(await compressPhoto(file));
      if (files.length > room) setError(`사진은 ${MAX_PHOTOS}장까지라 앞의 ${room}장만 넣었어요.`);
      addAttachments(compressed);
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
      for (const file of files) converted.push(await fileToAttachment(file));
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
        {total > 0 && <span className="attach-note">{formatBytes(total)} / {formatBytes(MAX_TOTAL_BYTES)}</span>}
      </div>
      {linkOpen && (
        <div className="attach-link-form">
          <input value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} placeholder="링크 주소 (공유드라이브 등)" />
          <input value={linkName} onChange={(e) => setLinkName(e.target.value)} placeholder="링크 이름 (선택)" />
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
        사진은 자동으로 줄여서 저장해요(최대 {MAX_PHOTOS}장). 파일은 {formatBytes(MAX_FILE_BYTES)} 이하만 직접 첨부되고,
        큰 파일은 공유드라이브에 올리고 링크로 첨부해 주세요.
      </p>
      {error && <p className="error">{error}</p>}
    </div>
  );
}

/* ---------- 할일·전달사항 + 제출 현황 ---------- */
function TasksPanel({ data, actions, canEdit, view, myClass, today }) {
  const [formOpen, setFormOpen] = useState(false);
  const [noticeOpen, setNoticeOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [dueDate, setDueDate] = useState(today);
  const [taskAttachments, setTaskAttachments] = useState([]);
  const [noticeTitle, setNoticeTitle] = useState('');
  const [noticeBody, setNoticeBody] = useState('');
  const [noticeAttachments, setNoticeAttachments] = useState([]);
  const [editing, setEditing] = useState(null); // {kind:'notices'|'tasks', id, title, body, dueDate, attachments}
  const [formError, setFormError] = useState('');

  const notices = [...data.notices].sort((a, b) =>
    Number(b.pinned || false) - Number(a.pinned || false) || (b.date || '').localeCompare(a.date || ''));
  const tasks = [...data.tasks].sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || ''));

  const canToggle = (classId) => canEdit || (view === 'teacher' && classId === myClass);

  const submitEdit = async (e) => {
    e.preventDefault();
    if (!editing.title.trim()) return;
    const problem = validateAttachments(editing.attachments);
    if (problem) { setFormError(problem); return; }
    setFormError('');
    const patch = editing.kind === 'notices'
      ? { title: editing.title.trim(), body: editing.body.trim(), attachments: editing.attachments }
      : { title: editing.title.trim(), dueDate: editing.dueDate, attachments: editing.attachments };
    await actions.updateItem(editing.kind, editing.id, patch);
    setEditing(null);
  };

  const editForm = editing && (
    <form className="inline-form" onSubmit={submitEdit}>
      <input
        value={editing.title} required placeholder="제목"
        onChange={(e) => setEditing({ ...editing, title: e.target.value })}
      />
      {editing.kind === 'notices' ? (
        <input
          value={editing.body} placeholder="내용 (선택)"
          onChange={(e) => setEditing({ ...editing, body: e.target.value })}
        />
      ) : (
        <input
          type="date" value={editing.dueDate} required
          onChange={(e) => setEditing({ ...editing, dueDate: e.target.value })}
        />
      )}
      <AttachmentPicker
        attachments={editing.attachments}
        onChange={(attachments) => setEditing({ ...editing, attachments })}
      />
      {formError && <p className="error">{formError}</p>}
      <span className="head-actions">
        <button type="submit" className="btn btn-primary">수정 저장</button>
        <button type="button" className="btn" onClick={() => setEditing(null)}>취소</button>
      </span>
    </form>
  );

  return (
    <Panel
      className="panel-tasks"
      title="중요 전달사항"
      badge="오늘 할일 · 제출 체크"
      action={canEdit && (
        <span className="head-actions">
          <AddToggle open={noticeOpen} onClick={() => setNoticeOpen(!noticeOpen)} label="전달 추가" />
          <AddToggle open={formOpen} onClick={() => setFormOpen(!formOpen)} label="할일 추가" />
        </span>
      )}
    >
      {notices.map((n) => (
        <article key={n.id} className={`notice${n.pinned ? ' pinned' : ''}`}>
          <div className="notice-text">
            <strong>{n.title}</strong>
            {n.body && <p>{n.body}</p>}
            <AttachmentList attachments={n.attachments} />
            {editing?.kind === 'notices' && editing.id === n.id && editForm}
          </div>
          {canEdit && (
            <span className="head-actions">
              <button
                type="button" className="btn btn-mini"
                onClick={() => setEditing({ kind: 'notices', id: n.id, title: n.title, body: n.body || '', attachments: n.attachments || [] })}
              >수정</button>
              <button type="button" className="btn btn-mini" onClick={() => actions.deleteItem('notices', n.id)}>삭제</button>
            </span>
          )}
        </article>
      ))}

      {noticeOpen && canEdit && (
        <form
          className="inline-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!noticeTitle.trim()) return;
            const problem = validateAttachments(noticeAttachments);
            if (problem) { setFormError(problem); return; }
            setFormError('');
            await actions.addItem('notices', {
              date: today, title: noticeTitle.trim(), body: noticeBody.trim(),
              pinned: false, attachments: noticeAttachments,
            });
            setNoticeTitle(''); setNoticeBody(''); setNoticeAttachments([]); setNoticeOpen(false);
          }}
        >
          <input value={noticeTitle} onChange={(e) => setNoticeTitle(e.target.value)} placeholder="전달 제목" required />
          <input value={noticeBody} onChange={(e) => setNoticeBody(e.target.value)} placeholder="내용 (선택)" />
          <AttachmentPicker attachments={noticeAttachments} onChange={setNoticeAttachments} />
          {formError && <p className="error">{formError}</p>}
          <button type="submit" className="btn btn-primary">전달 등록</button>
        </form>
      )}

      <div className="task-list">
        {tasks.map((t) => {
          const targets = t.targetClasses?.length ? t.targetClasses : CLASSES.map((c) => c.id);
          const done = targets.filter((id) => t.submissions?.[id]).length;
          const overdue = t.dueDate < today && done < targets.length;
          return (
            <div key={t.id} className="task">
              <div className="task-head">
                <strong>{t.title}</strong>
                <span className={`due${overdue ? ' overdue' : ''}`}>
                  {formatKoreanDate(t.dueDate)}까지 · {done}/{targets.length} 제출
                </span>
                {canEdit && (
                  <span className="head-actions">
                    <button
                      type="button" className="btn btn-mini"
                      onClick={() => setEditing({ kind: 'tasks', id: t.id, title: t.title, dueDate: t.dueDate, attachments: t.attachments || [] })}
                    >수정</button>
                    <button type="button" className="btn btn-mini" onClick={() => actions.deleteItem('tasks', t.id)}>삭제</button>
                  </span>
                )}
              </div>
              <AttachmentList attachments={t.attachments} />
              {editing?.kind === 'tasks' && editing.id === t.id && editForm}
              <div className="chips">
                {targets.map((classId) => {
                  const label = CLASSES.find((c) => c.id === classId)?.label || classId;
                  const submitted = Boolean(t.submissions?.[classId]);
                  return (
                    <button
                      key={classId} type="button"
                      className={`chip${submitted ? ' done' : ''}${classId === myClass && view === 'teacher' ? ' mine' : ''}`}
                      disabled={!canToggle(classId)}
                      title={canToggle(classId) ? '눌러서 제출 상태 바꾸기' : ''}
                      onClick={() => actions.toggleSubmission(t, classId)}
                    >
                      {submitted ? '✓ ' : ''}{label}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
        {tasks.length === 0 && <p className="empty">등록된 할일이 없어요.</p>}
      </div>

      {formOpen && canEdit && (
        <form
          className="inline-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!title.trim()) return;
            const problem = validateAttachments(taskAttachments);
            if (problem) { setFormError(problem); return; }
            setFormError('');
            await actions.addItem('tasks', {
              title: title.trim(), dueDate,
              targetClasses: CLASSES.map((c) => c.id), submissions: {},
              attachments: taskAttachments,
            });
            setTitle(''); setTaskAttachments([]); setFormOpen(false);
          }}
        >
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="제출할 일 이름" required />
          <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} required />
          <AttachmentPicker attachments={taskAttachments} onChange={setTaskAttachments} />
          {formError && <p className="error">{formError}</p>}
          <button type="submit" className="btn btn-primary">할일 등록</button>
        </form>
      )}
      {view === 'teacher' && (
        <p className="hint">내 학급 칩을 눌러 제출 완료를 표시해 주세요.</p>
      )}
    </Panel>
  );
}

/* ---------- 학교 행사 (주중 기본 · 월중 전환, 같은 큰 화면) ---------- */
function EventsPanel({ events, today, lastSync, mode }) {
  const [eventMode, setEventMode] = useState('week');
  const byDate = useMemo(() => {
    const map = {};
    events.forEach((ev) => { (map[ev.date] ||= []).push(ev); });
    Object.values(map).forEach((list) => list.sort((a, b) => (a.time || '').localeCompare(b.time || '')));
    return map;
  }, [events]);

  // 주중: 월~금 항상, 토·일은 행사가 있을 때만
  const week = weekDates(today);
  const weekRows = week.filter((date, i) => i < 5 || (byDate[date] || []).length > 0);
  const monthLabel = `${Number(today.slice(0, 4))}년 ${Number(today.slice(5, 7))}월`;

  return (
    <Panel
      className="panel-events"
      title="학교 행사"
      badge={mode === 'demo' ? 'Naver Works · 예시' : `Naver Works · 동기화 ${lastSync || '-'}`}
      action={(
        <div className="view-switch small" role="tablist" aria-label="행사 보기">
          <button type="button" role="tab" aria-selected={eventMode === 'week'} className={eventMode === 'week' ? 'active' : ''} onClick={() => setEventMode('week')}>주중행사</button>
          <button type="button" role="tab" aria-selected={eventMode === 'month'} className={eventMode === 'month' ? 'active' : ''} onClick={() => setEventMode('month')}>월중행사</button>
        </div>
      )}
    >
      <div className="events-body">
        {eventMode === 'week' ? (
          <div className="week-list">
            {weekRows.map((date) => {
              const dow = DAY_NAMES[week.indexOf(date)];
              const dayEvents = byDate[date] || [];
              return (
                <div key={date} className={`week-row${date === today ? ' today' : ''}`}>
                  <div className="date-chip">
                    <span>{dow}</span>
                    <strong>{Number(date.slice(8, 10))}</strong>
                  </div>
                  <div className="week-events">
                    {dayEvents.length === 0 && <p className="week-none">행사 없음</p>}
                    {dayEvents.map((ev) => (
                      <div key={ev.id} className="week-event">
                        <strong>{ev.title}</strong>
                        {(ev.time || ev.place) && (
                          <span>{[ev.time, ev.place].filter(Boolean).join(' · ')}</span>
                        )}
                      </div>
                    ))}
                  </div>
                  {date === today && <span className="today-tag">오늘</span>}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="month-wrap">
            <p className="month-label">{monthLabel}</p>
            <div className="month-grid">
              {DAY_NAMES.map((d) => <div key={d} className="month-dow">{d}</div>)}
              {monthCells(today).map((date) => {
                const inMonth = date.slice(0, 7) === today.slice(0, 7);
                const dayEvents = byDate[date] || [];
                return (
                  <div key={date} className={`month-cell${date === today ? ' today' : ''}${inMonth ? '' : ' dim'}`}>
                    <strong>{Number(date.slice(8, 10))}</strong>
                    {dayEvents.slice(0, 3).map((ev) => (
                      <div key={ev.id} className="month-event" title={`${ev.time ? `${ev.time} ` : ''}${ev.title}`}>{ev.title}</div>
                    ))}
                    {dayEvents.length > 3 && (
                      <div className="month-more">외 {dayEvents.length - 3}건</div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </Panel>
  );
}

/* ---------- 출장현황 ---------- */
function TripsPanel({ data, actions, canEdit, today }) {
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState({ name: '', reason: '', place: '', time: '', date: today });
  const trips = [...data.trips]
    .filter((t) => t.date >= today)
    .sort((a, b) => `${a.date}${a.time || ''}`.localeCompare(`${b.date}${b.time || ''}`));

  return (
    <Panel
      title="출장현황"
      badge={`오늘 ${trips.filter((t) => t.date === today).length}명`}
      action={canEdit && <AddToggle open={formOpen} onClick={() => setFormOpen(!formOpen)} label="출장 추가" />}
    >
      {trips.map((t) => (
        <div key={t.id} className="row-item">
          <div className="row-main">
            <strong>{t.name}</strong>
            <span>{t.reason}{t.place ? ` · ${t.place}` : ''}</span>
          </div>
          <span className="row-side">{t.date === today ? '오늘' : formatKoreanDate(t.date)}{t.time ? ` ${t.time}` : ''}</span>
          {canEdit && (
            <button type="button" className="btn btn-mini" onClick={() => actions.deleteItem('trips', t.id)}>삭제</button>
          )}
        </div>
      ))}
      {trips.length === 0 && <p className="empty">예정된 출장이 없어요.</p>}
      {formOpen && canEdit && (
        <form
          className="inline-form"
          onSubmit={async (e) => {
            e.preventDefault();
            await actions.addItem('trips', { ...form });
            setForm({ name: '', reason: '', place: '', time: '', date: today });
            setFormOpen(false);
          }}
        >
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="이름" required />
          <input value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="사유" required />
          <input value={form.place} onChange={(e) => setForm({ ...form, place: e.target.value })} placeholder="장소" />
          <input value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} placeholder="시간 예: 13:00~17:00" />
          <input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} required />
          <button type="submit" className="btn btn-primary">출장 등록</button>
        </form>
      )}
    </Panel>
  );
}

/* ---------- 특별실 예약 ---------- */
function RoomsPanel({ data, actions, canEdit, today }) {
  const [date, setDate] = useState(today);
  const [formOpen, setFormOpen] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ room: ROOMS[0], start: '10:00', end: '11:00', classLabel: '1학년', purpose: '' });

  const dayReservations = data.reservations
    .filter((r) => r.date === date)
    .sort((a, b) => `${a.room}${a.start}`.localeCompare(`${b.room}${b.start}`));

  const overlaps = (candidate) => data.reservations.some((r) =>
    r.room === candidate.room && r.date === candidate.date &&
    candidate.start < r.end && r.start < candidate.end);

  return (
    <Panel
      title="특별실 예약현황판"
      action={(
        <span className="head-actions">
          <input type="date" className="date-input" value={date} onChange={(e) => setDate(e.target.value)} aria-label="예약 날짜" />
          <AddToggle open={formOpen} onClick={() => setFormOpen(!formOpen)} label="예약하기" />
        </span>
      )}
    >
      {ROOMS.map((room) => {
        const list = dayReservations.filter((r) => r.room === room);
        return (
          <div key={room} className="room-row">
            <strong className="room-name">{room}</strong>
            <div className="room-slots">
              {list.length === 0 && <span className="room-free">예약 없음</span>}
              {list.map((r) => (
                <span key={r.id} className="slot">
                  {r.start}~{r.end} {r.classLabel}{r.purpose ? ` · ${r.purpose}` : ''}
                  {canEdit && (
                    <button type="button" className="slot-x" aria-label="예약 삭제" onClick={() => actions.deleteItem('reservations', r.id)}>×</button>
                  )}
                </span>
              ))}
            </div>
          </div>
        );
      })}
      {formOpen && (
        <form
          className="inline-form"
          onSubmit={async (e) => {
            e.preventDefault();
            const candidate = { ...form, date };
            if (candidate.start >= candidate.end) { setError('끝 시간이 시작 시간보다 빨라요.'); return; }
            if (overlaps(candidate)) { setError('같은 시간에 이미 예약이 있어요. 다른 시간을 골라 주세요.'); return; }
            setError('');
            await actions.addItem('reservations', candidate);
            setFormOpen(false);
          }}
        >
          <select value={form.room} onChange={(e) => setForm({ ...form, room: e.target.value })}>
            {ROOMS.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
          <span className="time-range">
            <input type="time" value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} required />
            ~
            <input type="time" value={form.end} onChange={(e) => setForm({ ...form, end: e.target.value })} required />
          </span>
          <select value={form.classLabel} onChange={(e) => setForm({ ...form, classLabel: e.target.value })}>
            {CLASSES.map((c) => <option key={c.id} value={c.label}>{c.label}</option>)}
            <option value="업무지원팀">업무지원팀</option>
          </select>
          <input value={form.purpose} onChange={(e) => setForm({ ...form, purpose: e.target.value })} placeholder="용도 (선택)" />
          {error && <p className="error">{error}</p>}
          <button type="submit" className="btn btn-primary">{formatKoreanDate(date)} 예약 등록</button>
        </form>
      )}
    </Panel>
  );
}

/* ---------- 회의록 ---------- */
function MeetingsPanel({ data, actions, canEdit, today }) {
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState({ title: '', agenda: '', decision: '', date: today });
  const meetings = [...data.meetings].sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  return (
    <Panel
      title="회의록"
      badge="안건 · 결정"
      action={canEdit && <AddToggle open={formOpen} onClick={() => setFormOpen(!formOpen)} label="회의 추가" />}
    >
      {meetings.map((m) => (
        <article key={m.id} className="meeting">
          <div className="meeting-head">
            <strong>{m.title}</strong>
            <span className="row-side">{formatKoreanDate(m.date)}{m.done ? '' : ' · 예정'}</span>
            {canEdit && (
              <button type="button" className="btn btn-mini" onClick={() => actions.deleteItem('meetings', m.id)}>삭제</button>
            )}
          </div>
          {m.agenda && <p><span className="label">안건</span> {m.agenda}</p>}
          {m.decision
            ? <p><span className="label decided">결정</span> {m.decision}</p>
            : <p className="hint">결정 사항은 회의 후 기록해요.</p>}
        </article>
      ))}
      {meetings.length === 0 && <p className="empty">등록된 회의가 없어요.</p>}
      {formOpen && canEdit && (
        <form
          className="inline-form"
          onSubmit={async (e) => {
            e.preventDefault();
            await actions.addItem('meetings', { ...form, done: Boolean(form.decision.trim()) });
            setForm({ title: '', agenda: '', decision: '', date: today });
            setFormOpen(false);
          }}
        >
          <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="회의 이름" required />
          <input value={form.agenda} onChange={(e) => setForm({ ...form, agenda: e.target.value })} placeholder="안건" />
          <input value={form.decision} onChange={(e) => setForm({ ...form, decision: e.target.value })} placeholder="결정 사항 (회의 후 입력 가능)" />
          <input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} required />
          <button type="submit" className="btn btn-primary">회의 등록</button>
        </form>
      )}
    </Panel>
  );
}

/* ---------- 공유드라이브 자료 ---------- */
function DrivePanel({ files, mode }) {
  const sorted = [...files].sort((a, b) => (b.modifiedAt || '').localeCompare(a.modifiedAt || ''));
  return (
    <Panel className="panel-drive" title="공유드라이브 자료" badge={mode === 'demo' ? '예시 목록' : '최근 파일'}>
      <div className="drive-grid">
        {sorted.map((f) => (
          <div key={f.id} className="drive-item">
            <div className="row-main">
              {f.url && f.url !== '#'
                ? <a href={f.url} target="_blank" rel="noreferrer">{f.name}</a>
                : <strong>{f.name}</strong>}
              <span>{f.folder || '공유드라이브'}</span>
            </div>
            <span className="row-side">{f.modifiedAt}</span>
          </div>
        ))}
      </div>
      {sorted.length === 0 && <p className="empty">동기화된 자료가 아직 없어요.</p>}
      <p className="hint">파일은 공유드라이브에 두고, 이 화면에서는 목록과 링크만 보여줘요.</p>
    </Panel>
  );
}
