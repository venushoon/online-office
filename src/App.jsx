import { useEffect, useMemo, useRef, useState } from 'react';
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
  const [noticeFormOpen, setNoticeFormOpen] = useState(false);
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
          <NoticesPanel
            data={data} actions={actions} canEdit={canEdit} today={today}
            formOpen={noticeFormOpen} setFormOpen={setNoticeFormOpen}
          />
          <EventsPanel
            data={data} actions={actions} canEdit={canEdit}
            view={effectiveView} myClass={effectiveClass} today={today} mode={mode}
            onAddNotice={() => {
              setNoticeFormOpen(true);
              document.querySelector('.panel-tasks')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
          />
        </div>
        <div className="board-trio">
          <MeetingsPanel data={data} actions={actions} canEdit={canEdit} today={today} />
          <RoomsPanel data={data} actions={actions} canEdit={canEdit} today={today} />
          <TripsPanel data={data} actions={actions} canEdit={canEdit} today={today} />
        </div>
        <DrivePanel data={data} actions={actions} canEdit={canEdit} mode={mode} />
      </main>

      <footer className="footer">
        행사 일정은 네이버웍스 캘린더에서 입력하고, 이 화면은 불러오기만 해요.
        {mode === 'demo' && ' 지금은 예시 데이터로 동작하는 데모예요. 입력한 내용은 이 브라우저에 저장돼요.'}
      </footer>
    </div>
  );
}

/* ---------- 첨부 (사진·파일·링크) ---------- */
function AttachmentList({ attachments, compact = false }) {
  const [lightbox, setLightbox] = useState(null);
  if (!attachments?.length) return null;
  if (compact) {
    // 주중행사 열 안에서는 첨부를 파일명 한 줄 링크로만 표시
    return (
      <div className="attachments compact">
        {attachments.map((a) => (
          <div key={a.id} className="attach-row">
            {a.kind === 'photo' ? (
              <button type="button" className="attach-file-link" title={`${a.name} 크게 보기`} onClick={() => setLightbox(a)}>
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
                <a href={lightbox.dataUrl} download={lightbox.name}>내려받기</a>
                <button type="button" className="btn btn-mini" onClick={() => setLightbox(null)}>닫기</button>
              </figcaption>
            </figure>
          </div>
        )}
      </div>
    );
  }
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

/* ---------- 왼쪽: 이달의 공지 (한 달 공지사항) ---------- */
function NoticesPanel({ data, actions, canEdit, today, formOpen, setFormOpen }) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [pinned, setPinned] = useState(false);
  const [attachments, setAttachments] = useState([]);
  const [editing, setEditing] = useState(null); // {id, title, body, pinned, attachments}
  const [formError, setFormError] = useState('');

  const notices = [...data.notices].sort((a, b) =>
    Number(b.pinned || false) - Number(a.pinned || false) || (b.date || '').localeCompare(a.date || ''));

  return (
    <Panel
      className="panel-tasks"
      title="이달의 공지"
      badge="한 달 공지사항"
      action={canEdit && <AddToggle open={formOpen} onClick={() => setFormOpen(!formOpen)} label="공지 추가" />}
    >
      <p className="hint panel-intro">한 달 동안 계속 확인하는 공지를 올려 두는 곳이에요. 날짜별 할일과 공문 안내는 오른쪽 학교 행사 화면에서 날짜와 함께 보여요.</p>
      {notices.map((n) => (
        <article key={n.id} className={`notice${n.pinned ? ' pinned' : ''}`}>
          <div className="notice-text">
            <strong>{n.pinned ? '📌 ' : ''}{n.title}</strong>
            {n.body && <p>{n.body}</p>}
            <AttachmentList attachments={n.attachments} />
            {editing?.id === n.id && (
              <form
                className="inline-form"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!editing.title.trim()) return;
                  const problem = validateAttachments(editing.attachments);
                  if (problem) { setFormError(problem); return; }
                  setFormError('');
                  await actions.updateItem('notices', n.id, {
                    title: editing.title.trim(), body: editing.body.trim(),
                    pinned: editing.pinned, attachments: editing.attachments,
                  });
                  setEditing(null);
                }}
              >
                <input value={editing.title} required placeholder="공지 제목"
                  onChange={(e) => setEditing({ ...editing, title: e.target.value })} />
                <input value={editing.body} placeholder="내용 (선택)"
                  onChange={(e) => setEditing({ ...editing, body: e.target.value })} />
                <label className="check-toggle">
                  <input type="checkbox" checked={editing.pinned}
                    onChange={(e) => setEditing({ ...editing, pinned: e.target.checked })} />
                  맨 위에 고정
                </label>
                <AttachmentPicker attachments={editing.attachments}
                  onChange={(next) => setEditing({ ...editing, attachments: next })} />
                {formError && <p className="error">{formError}</p>}
                <span className="head-actions">
                  <button type="submit" className="btn btn-primary">수정 저장</button>
                  <button type="button" className="btn" onClick={() => setEditing(null)}>취소</button>
                </span>
              </form>
            )}
          </div>
          {canEdit && (
            <span className="head-actions">
              <button type="button" className="btn btn-mini"
                onClick={() => setEditing({ id: n.id, title: n.title, body: n.body || '', pinned: Boolean(n.pinned), attachments: n.attachments || [] })}
              >수정</button>
              <button type="button" className="btn btn-mini" onClick={() => actions.deleteItem('notices', n.id)}>삭제</button>
            </span>
          )}
        </article>
      ))}
      {notices.length === 0 && <p className="empty">등록된 공지가 없어요.</p>}

      {formOpen && canEdit && (
        <form
          className="inline-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!title.trim()) return;
            const problem = validateAttachments(attachments);
            if (problem) { setFormError(problem); return; }
            setFormError('');
            await actions.addItem('notices', {
              date: today, title: title.trim(), body: body.trim(), pinned, attachments,
            });
            setTitle(''); setBody(''); setPinned(false); setAttachments([]); setFormOpen(false);
          }}
        >
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="공지 제목" required />
          <input value={body} onChange={(e) => setBody(e.target.value)} placeholder="내용 (선택)" />
          <label className="check-toggle">
            <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} />
            맨 위에 고정
          </label>
          <AttachmentPicker attachments={attachments} onChange={setAttachments} />
          {formError && <p className="error">{formError}</p>}
          <button type="submit" className="btn btn-primary">공지 등록</button>
        </form>
      )}
    </Panel>
  );
}

/* ---------- 오른쪽 날짜 행에 함께 보이는 할일·공문 조각 ---------- */
function deadlineInfo(dueDate, today) {
  if (!dueDate) return { label: '', state: '' };
  const diff = Math.round((new Date(`${dueDate}T00:00:00`) - new Date(`${today}T00:00:00`)) / 86400000);
  if (diff < 0) return { label: '마감 지남', state: 'past' };
  if (diff === 0) return { label: '오늘 마감', state: 'urgent' };
  if (diff === 1) return { label: '내일 마감', state: 'urgent' };
  return { label: `D-${diff}`, state: '' };
}

function SubmissionChips({ task, actions, canEdit, view, myClass }) {
  const targets = task.targetClasses?.length ? task.targetClasses : CLASSES.map((c) => c.id);
  const canToggle = (classId) => canEdit || (view === 'teacher' && classId === myClass);
  return (
    <div className="chips compact">
      {targets.map((classId) => {
        const label = CLASSES.find((c) => c.id === classId)?.label || classId;
        const submitted = Boolean(task.submissions?.[classId]);
        return (
          <button
            key={classId} type="button"
            className={`chip${submitted ? ' done' : ''}${classId === myClass && view === 'teacher' ? ' mine' : ''}`}
            disabled={!canToggle(classId)}
            title={canToggle(classId) ? '눌러서 제출 상태 바꾸기' : ''}
            onClick={() => actions.toggleSubmission(task, classId)}
          >
            {submitted ? '✓ ' : ''}{label}
          </button>
        );
      })}
    </div>
  );
}

/* ---------- 학교 행사 (주중 기본 · 월중 전환, 같은 큰 화면)
   주중행사는 요일 | 행사명 | 할일 | 공문 안내 열 구조로,
   날짜 행마다 불러온 행사와 직접 입력한 할일·공문이 옆 셀에 나란히 들어간다 ---------- */
const DOC_TARGETS = ['전 교직원', '담임교사', '업무지원팀', '학년부장'];

function EventsPanel({ data, actions, canEdit, view, myClass, today, mode, onAddNotice }) {
  const [eventMode, setEventMode] = useState('week');
  const [formKind, setFormKind] = useState(null); // 'tasks' | 'documents' | null
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const addMenuRef = useRef(null);

  useEffect(() => {
    if (!addMenuOpen) return undefined;
    const onPointerDown = (e) => {
      if (!addMenuRef.current?.contains(e.target)) setAddMenuOpen(false);
    };
    const onKeyDown = (e) => { if (e.key === 'Escape') setAddMenuOpen(false); };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [addMenuOpen]);

  const pickAddKind = (kind) => {
    setAddMenuOpen(false);
    if (kind === 'notices') { setFormKind(null); onAddNotice?.(); return; }
    setFormKind(formKind === kind ? null : kind);
  };
  const [editing, setEditing] = useState(null); // {kind, id, title, dueDate, body, target, useSubmissionCheck, attachments}
  const [formError, setFormError] = useState('');
  const [taskForm, setTaskForm] = useState({ title: '', dueDate: today, useSubmissionCheck: true, attachments: [] });
  const [docForm, setDocForm] = useState({ title: '', dueDate: today, target: DOC_TARGETS[0], body: '', attachments: [] });

  const tasks = data.tasks || [];
  const documents = data.documents || [];

  const byDate = useMemo(() => {
    const map = {};
    const push = (date, item) => { if (date) (map[date] ||= []).push(item); };
    data.events.forEach((ev) => push(ev.date, { kind: 'event', ...ev }));
    tasks.forEach((t) => push(t.dueDate, { kind: 'task', ...t }));
    documents.forEach((d) => push(d.dueDate, { kind: 'document', ...d }));
    const order = { event: 0, task: 1, document: 2 };
    Object.values(map).forEach((list) => list.sort((a, b) =>
      order[a.kind] - order[b.kind] || (a.time || '').localeCompare(b.time || '')));
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.events, data.tasks, data.documents]);

  const week = weekDates(today);
  const weekRows = week.filter((date, i) => i < 5 || (byDate[date] || []).length > 0);
  const monthLabel = `${Number(today.slice(0, 4))}년 ${Number(today.slice(5, 7))}월`;

  // 주간 화면 밖으로 밀린 마감 지난 할일·공문은 아래에 흐리게 모아 표시
  const overdueItems = [
    ...tasks.filter((t) => t.dueDate < week[0]).map((t) => ({ kind: 'task', ...t })),
    ...documents.filter((d) => d.dueDate < week[0]).map((d) => ({ kind: 'document', ...d })),
  ].sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || ''));

  const submitTask = async (e) => {
    e.preventDefault();
    if (!taskForm.title.trim()) return;
    const problem = validateAttachments(taskForm.attachments);
    if (problem) { setFormError(problem); return; }
    setFormError('');
    await actions.addItem('tasks', {
      title: taskForm.title.trim(), dueDate: taskForm.dueDate,
      useSubmissionCheck: taskForm.useSubmissionCheck,
      targetClasses: CLASSES.map((c) => c.id), submissions: {},
      attachments: taskForm.attachments,
    });
    setTaskForm({ title: '', dueDate: today, useSubmissionCheck: true, attachments: [] });
    setFormKind(null);
  };

  const submitDocument = async (e) => {
    e.preventDefault();
    if (!docForm.title.trim()) return;
    const problem = validateAttachments(docForm.attachments);
    if (problem) { setFormError(problem); return; }
    setFormError('');
    await actions.addItem('documents', {
      title: docForm.title.trim(), dueDate: docForm.dueDate,
      target: docForm.target, body: docForm.body.trim(),
      attachments: docForm.attachments,
    });
    setDocForm({ title: '', dueDate: today, target: DOC_TARGETS[0], body: '', attachments: [] });
    setFormKind(null);
  };

  const submitEdit = async (e) => {
    e.preventDefault();
    if (!editing.title.trim()) return;
    const problem = validateAttachments(editing.attachments);
    if (problem) { setFormError(problem); return; }
    setFormError('');
    const patch = editing.kind === 'tasks'
      ? {
          title: editing.title.trim(), dueDate: editing.dueDate,
          useSubmissionCheck: editing.useSubmissionCheck, attachments: editing.attachments,
        }
      : {
          title: editing.title.trim(), dueDate: editing.dueDate,
          target: editing.target, body: editing.body.trim(), attachments: editing.attachments,
        };
    await actions.updateItem(editing.kind, editing.id, patch);
    setEditing(null);
  };

  const editForm = editing && (
    <form className="inline-form" onSubmit={submitEdit}>
      <input value={editing.title} required placeholder={editing.kind === 'tasks' ? '할일 이름' : '공문 제목'}
        onChange={(e) => setEditing({ ...editing, title: e.target.value })} />
      <label className="field-label">
        {editing.kind === 'tasks' ? '날짜' : '마감일'}
        <input type="date" value={editing.dueDate} required
          onChange={(e) => setEditing({ ...editing, dueDate: e.target.value })} />
      </label>
      {editing.kind === 'tasks' ? (
        <label className="check-toggle">
          <input type="checkbox" checked={editing.useSubmissionCheck}
            onChange={(e) => setEditing({ ...editing, useSubmissionCheck: e.target.checked })} />
          학급별 제출 체크 사용
        </label>
      ) : (
        <>
          <label className="field-label">
            대상
            <select value={editing.target} onChange={(e) => setEditing({ ...editing, target: e.target.value })}>
              {DOC_TARGETS.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
          <input value={editing.body} placeholder="안내 내용 (선택)"
            onChange={(e) => setEditing({ ...editing, body: e.target.value })} />
        </>
      )}
      <AttachmentPicker attachments={editing.attachments}
        onChange={(attachments) => setEditing({ ...editing, attachments })} />
      {formError && <p className="error">{formError}</p>}
      <span className="head-actions">
        <button type="submit" className="btn btn-primary">수정 저장</button>
        <button type="button" className="btn" onClick={() => setEditing(null)}>취소</button>
      </span>
    </form>
  );

  const itemActions = (kind, item, editState) => canEdit && (
    <span className="item-actions">
      <button type="button" className="item-action" onClick={() => setEditing(editState)}>수정</button>
      <button type="button" className="item-action" onClick={() => actions.deleteItem(kind, item.id)}>삭제</button>
    </span>
  );

  const renderEvent = (item) => (
    <div key={`event-${item.id}`} className="cell-item cell-event">
      <strong title={item.title}>{item.title}</strong>
      {(item.time || item.place) && (
        <span className="cell-meta">{[item.time, item.place].filter(Boolean).join(' · ')}</span>
      )}
    </div>
  );

  const renderTask = (item) => {
    const useCheck = item.useSubmissionCheck !== false;
    const targets = item.targetClasses?.length ? item.targetClasses : CLASSES.map((c) => c.id);
    const done = targets.filter((id) => item.submissions?.[id]).length;
    const dl = deadlineInfo(item.dueDate, today);
    return (
      <div key={`task-${item.id}`} className={`cell-item cell-task${dl.state === 'past' && done < targets.length ? ' past' : ''}`}>
        <div className="cell-item-head">
          <strong title={item.title}>{item.title}</strong>
          {useCheck && <span className="cell-meta">{done}/{targets.length} 제출</span>}
          {itemActions('tasks', item, {
            kind: 'tasks', id: item.id, title: item.title, dueDate: item.dueDate,
            useSubmissionCheck: useCheck, attachments: item.attachments || [],
          })}
        </div>
        <AttachmentList attachments={item.attachments} compact />
        {editing?.kind === 'tasks' && editing.id === item.id && editForm}
        {useCheck && (
          <SubmissionChips task={item} actions={actions} canEdit={canEdit} view={view} myClass={myClass} />
        )}
      </div>
    );
  };

  const renderDocument = (item) => {
    const dl = deadlineInfo(item.dueDate, today);
    return (
      <div key={`document-${item.id}`} className={`cell-item cell-document${dl.state === 'past' ? ' past' : ''}${dl.state === 'urgent' ? ' urgent' : ''}`}>
        <div className="cell-item-head">
          <strong title={item.title}>{item.title}</strong>
          <span className={`deadline-tag ${dl.state}`}>{dl.label}</span>
          {itemActions('documents', item, {
            kind: 'documents', id: item.id, title: item.title, dueDate: item.dueDate,
            target: item.target || DOC_TARGETS[0], body: item.body || '', attachments: item.attachments || [],
          })}
        </div>
        {(item.target || item.body) && (
          <span className="cell-meta" title={item.body || ''}>
            {[item.target, item.body].filter(Boolean).join(' · ')}
          </span>
        )}
        <AttachmentList attachments={item.attachments} compact />
        {editing?.kind === 'documents' && editing.id === item.id && editForm}
      </div>
    );
  };

  const renderOverdueItem = (item) => (item.kind === 'task' ? renderTask(item) : renderDocument(item));

  return (
    <Panel
      className="panel-events"
      title="학교 행사"
      badge={mode === 'demo' ? '행사 Naver Works 불러오기 · 예시' : `행사 Naver Works · 동기화 ${data.lastSync || '-'}`}
      action={(
        <span className="head-actions">
          {canEdit && (
            <span className="add-menu-wrap" ref={addMenuRef}>
              <button
                type="button" className="btn btn-small"
                aria-haspopup="menu" aria-expanded={addMenuOpen}
                onClick={() => setAddMenuOpen(!addMenuOpen)}
              >
                추가 ▾
              </button>
              {addMenuOpen && (
                <span className="add-menu" role="menu" aria-label="추가할 항목 선택">
                  <button type="button" role="menuitem" onClick={() => pickAddKind('tasks')}>
                    할일
                    <span>날짜별 할일 · 제출 체크 선택</span>
                  </button>
                  <button type="button" role="menuitem" onClick={() => pickAddKind('documents')}>
                    공문 안내
                    <span>마감일 · 대상 · 첨부</span>
                  </button>
                  <button type="button" role="menuitem" onClick={() => pickAddKind('notices')}>
                    기타
                    <span>이달의 공지 입력</span>
                  </button>
                </span>
              )}
            </span>
          )}
          <div className="view-switch small" role="tablist" aria-label="행사 보기">
            <button type="button" role="tab" aria-selected={eventMode === 'week'} className={eventMode === 'week' ? 'active' : ''} onClick={() => setEventMode('week')}>주중행사</button>
            <button type="button" role="tab" aria-selected={eventMode === 'month'} className={eventMode === 'month' ? 'active' : ''} onClick={() => setEventMode('month')}>월중행사</button>
          </div>
        </span>
      )}
    >
      {formKind === 'tasks' && canEdit && (
        <form className="inline-form event-add-form" onSubmit={submitTask}>
          <input value={taskForm.title} onChange={(e) => setTaskForm({ ...taskForm, title: e.target.value })}
            placeholder="할일 이름 (예: 겨울방학 계획서 제출)" required />
          <label className="field-label">
            날짜
            <input type="date" value={taskForm.dueDate} required
              onChange={(e) => setTaskForm({ ...taskForm, dueDate: e.target.value })} />
          </label>
          <label className="check-toggle">
            <input type="checkbox" checked={taskForm.useSubmissionCheck}
              onChange={(e) => setTaskForm({ ...taskForm, useSubmissionCheck: e.target.checked })} />
            학급별 제출 체크 사용
            <span className="check-toggle-note">켜면 학급별 제출 칩이 붙고, 끄면 내용만 표시돼요</span>
          </label>
          <AttachmentPicker attachments={taskForm.attachments}
            onChange={(attachments) => setTaskForm({ ...taskForm, attachments })} />
          {formError && <p className="error">{formError}</p>}
          <button type="submit" className="btn btn-primary">할일 등록</button>
        </form>
      )}
      {formKind === 'documents' && canEdit && (
        <form className="inline-form event-add-form" onSubmit={submitDocument}>
          <input value={docForm.title} onChange={(e) => setDocForm({ ...docForm, title: e.target.value })}
            placeholder="공문 제목" required />
          <label className="field-label">
            마감일
            <input type="date" value={docForm.dueDate} required
              onChange={(e) => setDocForm({ ...docForm, dueDate: e.target.value })} />
          </label>
          <label className="field-label">
            대상
            <select value={docForm.target} onChange={(e) => setDocForm({ ...docForm, target: e.target.value })}>
              {DOC_TARGETS.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
          <input value={docForm.body} onChange={(e) => setDocForm({ ...docForm, body: e.target.value })}
            placeholder="안내 내용 (선택)" />
          <AttachmentPicker attachments={docForm.attachments}
            onChange={(attachments) => setDocForm({ ...docForm, attachments })} />
          {formError && <p className="error">{formError}</p>}
          <button type="submit" className="btn btn-primary">공문 안내 등록</button>
        </form>
      )}

      <div className="events-body">
        {eventMode === 'week' ? (
          <div className="week-list">
            <div className="week-grid week-head" aria-hidden="true">
              <span>요일</span>
              <span>행사명</span>
              <span>할일</span>
              <span>공문 안내</span>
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
                    <div className="date-chip">
                      <span>{dow}</span>
                      <strong>{Number(date.slice(8, 10))}</strong>
                    </div>
                    {date === today && <span className="today-tag">오늘</span>}
                  </div>
                  <div className={`week-cell cell-events${dayEvents.length === 0 ? ' is-empty' : ''}`} data-label="행사명">
                    {dayEvents.length === 0
                      ? <span className="cell-empty">행사 없음</span>
                      : dayEvents.map(renderEvent)}
                  </div>
                  <div className={`week-cell cell-tasks${dayTasks.length === 0 ? ' is-empty' : ''}`} data-label="할일">
                    {dayTasks.length === 0
                      ? <span className="cell-empty">—</span>
                      : dayTasks.map(renderTask)}
                  </div>
                  <div className={`week-cell cell-documents${dayDocuments.length === 0 ? ' is-empty' : ''}`} data-label="공문 안내">
                    {dayDocuments.length === 0
                      ? <span className="cell-empty">—</span>
                      : dayDocuments.map(renderDocument)}
                  </div>
                </div>
              );
            })}
            {overdueItems.length > 0 && (
              <div className="overdue-box">
                <p className="overdue-title">마감 지난 할일·공문</p>
                {overdueItems.map((item) => (
                  <div key={`${item.kind}-overdue-${item.id}`} className="overdue-row">
                    <span className="overdue-date">{formatKoreanDate(item.dueDate)}</span>
                    <div className="overdue-item">{renderOverdueItem(item)}</div>
                  </div>
                ))}
              </div>
            )}
            {view === 'teacher' && (
              <p className="hint">제출 체크가 있는 할일은 내 학급 칩을 눌러 제출 완료를 표시해 주세요.</p>
            )}
          </div>
        ) : (
          <div className="month-wrap">
            <p className="month-label">{monthLabel}</p>
            <div className="month-grid">
              {DAY_NAMES.map((d) => <div key={d} className="month-dow">{d}</div>)}
              {monthCells(today).map((date) => {
                const inMonth = date.slice(0, 7) === today.slice(0, 7);
                const dayItems = byDate[date] || [];
                return (
                  <div key={date} className={`month-cell${date === today ? ' today' : ''}${inMonth ? '' : ' dim'}`}>
                    <strong>{Number(date.slice(8, 10))}</strong>
                    {dayItems.slice(0, 4).map((item) => (
                      <div
                        key={`${item.kind}-${item.id}`}
                        className={`month-event month-${item.kind}${item.kind === 'document' && deadlineInfo(item.dueDate, today).state === 'past' ? ' past' : ''}`}
                        title={item.kind === 'event'
                          ? `${item.time ? `${item.time} ` : ''}${item.title}`
                          : `${item.kind === 'task' ? '할일' : '공문 마감'} · ${item.title}`}
                      >
                        {item.kind === 'task' ? '할일 · ' : item.kind === 'document' ? '공문 · ' : ''}{item.title}
                      </div>
                    ))}
                    {dayItems.length > 4 && (
                      <div className="month-more">외 {dayItems.length - 4}건</div>
                    )}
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

/* ---------- 하단: 공유드라이브 폴더 (4개) ---------- */
function DrivePanel({ data, actions, canEdit, mode }) {
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState({ name: '', url: '' });
  const [editing, setEditing] = useState(null); // {id, name, url}
  const [formError, setFormError] = useState('');

  const folders = [...(data.driveFolders || [])]
    .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0)
      || (a.name || '').localeCompare(b.name || ''))
    .slice(0, 4);

  const validUrl = (url) => /^https?:\/\/.+/.test(url.trim());

  return (
    <Panel
      className="panel-drive" title="공유드라이브 자료"
      badge={mode === 'demo' ? '폴더 예시' : '폴더 바로가기'}
      action={canEdit && <AddToggle open={formOpen} onClick={() => setFormOpen(!formOpen)} label="폴더 추가" />}
    >
      <div className="folder-grid">
        {folders.map((f) => (
          <div key={f.id} className="folder-card">
            <a className="folder-link" href={f.url} target="_blank" rel="noreferrer">
              <span className="folder-icon" aria-hidden="true">📁</span>
              <span className="folder-name">{f.name}</span>
              <span className="folder-open">폴더 열기 ↗</span>
            </a>
            {canEdit && (
              <span className="head-actions folder-actions">
                <button type="button" className="btn btn-mini"
                  onClick={() => setEditing({ id: f.id, name: f.name, url: f.url })}>수정</button>
                <button type="button" className="btn btn-mini"
                  onClick={() => actions.deleteItem('driveFolders', f.id)}>삭제</button>
              </span>
            )}
            {editing?.id === f.id && (
              <form
                className="inline-form"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!editing.name.trim() || !validUrl(editing.url)) {
                    setFormError('폴더 이름과 http(s)로 시작하는 링크를 입력해 주세요.');
                    return;
                  }
                  setFormError('');
                  // manual: Apps Script 동기화가 관리자 수정값을 덮어쓰지 않게 표시
                  await actions.updateItem('driveFolders', f.id, {
                    name: editing.name.trim(), url: editing.url.trim(), manual: 'true',
                  });
                  setEditing(null);
                }}
              >
                <input value={editing.name} required placeholder="폴더 이름"
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
                <input value={editing.url} required placeholder="드라이브 폴더 링크"
                  onChange={(e) => setEditing({ ...editing, url: e.target.value })} />
                {formError && <p className="error">{formError}</p>}
                <span className="head-actions">
                  <button type="submit" className="btn btn-primary">수정 저장</button>
                  <button type="button" className="btn" onClick={() => setEditing(null)}>취소</button>
                </span>
              </form>
            )}
          </div>
        ))}
      </div>
      {folders.length === 0 && <p className="empty">등록된 공유드라이브 폴더가 없어요.</p>}
      {formOpen && canEdit && (
        <form
          className="inline-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!form.name.trim() || !validUrl(form.url)) {
              setFormError('폴더 이름과 http(s)로 시작하는 링크를 입력해 주세요.');
              return;
            }
            setFormError('');
            await actions.addItem('driveFolders', {
              name: form.name.trim(), url: form.url.trim(),
              order: String((data.driveFolders || []).length + 1), manual: 'true',
            });
            setForm({ name: '', url: '' }); setFormOpen(false);
          }}
        >
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })}
            placeholder="폴더 이름 (예: 업무자료)" required />
          <input value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })}
            placeholder="드라이브 폴더 링크" required />
          {formError && <p className="error">{formError}</p>}
          <button type="submit" className="btn btn-primary">폴더 등록</button>
        </form>
      )}
      <p className="hint">자주 쓰는 공유드라이브 폴더 4개를 보여줘요. 카드를 누르면 해당 폴더가 열립니다.</p>
    </Panel>
  );
}
