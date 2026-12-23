import { useEffect, useRef, useState, useCallback } from 'react';
import { isFirebaseConfigured, loadFirebase } from './firebase.js';
import { makeSeed, DEFAULT_SETTINGS, DEFAULT_PERIODS } from './seed.js';
import { uid, addDays, monthCells, todayISO } from './date.js';

const STORAGE_KEY = 'online-office-demo-v1';
const COLLECTIONS = ['events', 'notices', 'tasks', 'documents', 'trips', 'reservations', 'meetings', 'driveFolders', 'members'];

// 자료가 쌓여도 느려지거나 무료 읽기 한도를 넘지 않도록 필요한 기간만 구독한다.
// 다른 달을 열거나 '이전 보기'를 누르면 그 기간만 더 불러온다.
export const OVERDUE_DAYS = 90; // 마감 지남 목록에 보여 줄 기간
const LIST_DAYS = 120; // 공지·회의록을 처음에 보여 줄 기간
const RESERVATION_AHEAD_DAYS = 45; // 특별실 예약을 미리 불러올 기간
const DATE_FIELD = {
  events: 'date', reservations: 'date', tasks: 'dueDate', documents: 'dueDate', notices: 'date', meetings: 'date',
};

function friendlyAuthError(error) {
  const code = error?.code || '';
  const messages = {
    'auth/unauthorized-domain': '이 주소가 아직 승인되지 않았어요. 관리자 설정을 확인해 주세요.',
    'auth/operation-not-allowed': 'Google 로그인이 아직 켜져 있지 않아요. 관리자 설정을 확인해 주세요.',
    'auth/popup-closed-by-user': '로그인 창이 닫혔어요. 다시 눌러 계정을 선택해 주세요.',
    'auth/cancelled-popup-request': '로그인이 취소됐어요. 다시 눌러 계정을 선택해 주세요.',
    'auth/popup-blocked': '브라우저가 로그인 창을 막았어요. 팝업을 허용한 뒤 다시 시도해 주세요.',
    'auth/network-request-failed': '네트워크 연결을 확인한 뒤 다시 시도해 주세요.',
  };
  const message = messages[code] || '로그인하지 못했어요. 잠시 후 다시 시도해 주세요.';
  return code ? `${message} (${code})` : message;
}

function loadDemo() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      // 공문 안내(documents) 추가 전 데모 데이터 보정
      if (!Array.isArray(parsed.documents)) parsed.documents = [];
      if (!Array.isArray(parsed.driveFolders)) parsed.driveFolders = makeSeed().driveFolders;
      parsed.settings = { ...structuredClone(DEFAULT_SETTINGS), ...(parsed.settings || {}) };
      parsed.settings.publicData = {
        ...structuredClone(DEFAULT_SETTINGS.publicData),
        ...(parsed.settings.publicData || {}),
      };
      // 공공데이터 예시 보정: 옛 데모에 없는 필드(오존·이산화질소 등)를 기본값으로 채우고,
      // 날짜가 오늘이 아니면 오늘 예시로 교체해 '예시 초기화' 없이 보이게 한다
      const seedPublic = makeSeed().publicData;
      if (!parsed.publicData || parsed.publicData.date !== seedPublic.date) {
        parsed.publicData = seedPublic;
      } else {
        const saved = parsed.publicData;
        const mergeAirItem = (key) => {
          const v = saved.air?.[key];
          return v && typeof v === 'object' ? { ...seedPublic.air[key], ...v } : (v ?? seedPublic.air[key]);
        };
        parsed.publicData = {
          ...seedPublic, ...saved,
          weather: { ...seedPublic.weather, ...(saved.weather || {}) },
          air: {
            ...seedPublic.air, ...(saved.air || {}),
            pm10: mergeAirItem('pm10'), pm25: mergeAirItem('pm25'),
            o3: mergeAirItem('o3'), no2: mergeAirItem('no2'),
          },
          meal: { ...seedPublic.meal, ...(saved.meal || {}) },
        };
        if (!parsed.publicData.meal.menu?.length) parsed.publicData.meal = seedPublic.meal;
      }
      // 예약 시간 단위 → 시정표(교시) 보정
      delete parsed.settings.reservationUnitMinutes;
      if (!Array.isArray(parsed.settings.periods) || parsed.settings.periods.length === 0) {
        parsed.settings.periods = structuredClone(DEFAULT_PERIODS);
      }
      // 시간 단위 기존 예약은 시정표 교시로 보정 (시각이 겹치는 교시 범위)
      const periods = parsed.settings.periods;
      (parsed.reservations || []).forEach((r) => {
        if (r.startPeriodId || !r.start || !r.end) return;
        const overlapping = periods.filter((pd) => r.start < pd.end && pd.start < r.end);
        const first = overlapping[0] || periods[periods.length - 1];
        const last = overlapping[overlapping.length - 1] || first;
        if (first && last) {
          r.startPeriodId = first.id; r.endPeriodId = last.id;
          r.startPeriodLabel = first.label; r.endPeriodLabel = last.label;
        }
      });
      // 행사 제목만 표시, 공문 대상·할일별 제출 토글 제거 보정
      (parsed.events || []).forEach((e) => { delete e.time; delete e.place; });
      (parsed.documents || []).forEach((d) => { delete d.target; });
      (parsed.tasks || []).forEach((t) => { delete t.useSubmissionCheck; });
      delete parsed.driveFiles;
      return parsed;
    }
  } catch { /* 무시하고 새로 만듦 */ }
  return makeSeed();
}

/**
 * 데모 모드: 예시 데이터 + localStorage 유지
 * 실연동 모드: Google 로그인 + Firestore 실시간 구독
 * 반환: { mode, user, member, data, actions, authError }
 * member: { role: 'admin'|'member', classId, name } — admin은 설정 접근만, 편집은 전 구성원 가능
 */
export function useDashboard() {
  const mode = isFirebaseConfigured ? 'firebase' : 'demo';
  const [user, setUser] = useState(null);
  const [member, setMember] = useState(null);
  const [authError, setAuthError] = useState('');
  const [storageError, setStorageError] = useState('');
  const [data, setData] = useState(() => (mode === 'demo' ? loadDemo() : null));
  const rangeRef = useRef(null); // 실연동 구독 기간을 넓히는 함수들

  // 데모: 변경 시 localStorage 저장
  useEffect(() => {
    if (mode === 'demo' && data) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
        setStorageError('');
      } catch {
        setStorageError('브라우저 저장 공간이 가득 차서 데모 내용이 저장되지 않았어요. 첨부 사진·파일을 줄이거나 예시 초기화를 눌러 주세요.');
      }
    }
  }, [mode, data]);

  // 실연동: 로그인 상태 + members 문서 + 컬렉션 구독
  useEffect(() => {
    if (mode !== 'firebase') return undefined;
    let unsubs = [];
    let dataUnsubs = [];
    const stopData = () => { dataUnsubs.forEach((fn) => fn()); dataUnsubs = []; rangeRef.current = null; };
    let unsubAuthRef = null;
    let cancelled = false;

    (async () => {
      const { auth, db } = await loadFirebase();
      const { onAuthStateChanged, getRedirectResult } = await import('firebase/auth');
      getRedirectResult(auth).catch((e) => setAuthError(friendlyAuthError(e)));
      const { collection, doc, onSnapshot, query, where, orderBy, limit, getDocs } = await import('firebase/firestore');

      const unsubAuth = onAuthStateChanged(auth, (u) => {
        unsubs.forEach((fn) => fn());
        unsubs = [];
        stopData();
        setUser(u);
        setMember(null);
        setAuthError('');
        if (!u) { setData(null); return; }
        const stillCurrent = () => !cancelled && auth.currentUser?.uid === u.uid;

        // 허용 명단: members/{이메일}. 명단에 있을 때만 자료를 구독한다.
        // (권한 오류가 난 구독은 되살아나지 않으므로, 나중에 등록돼도 바로 열리게 하려면 이 순서여야 함)
        // 연결이 안 되면 빈 캐시가 '문서 없음'으로 오므로 서버 응답일 때만 미등록으로 본다.
        unsubs.push(onSnapshot(doc(db, 'members', u.email), { includeMetadataChanges: true }, (snap) => {
          if (cancelled) return;
          if (snap.exists()) {
            setMember({ email: u.email, ...snap.data() });
            if (!dataUnsubs.length) { setAuthError(''); startData(); }
            return;
          }
          if (snap.metadata.fromCache) {
            setAuthError('서버에 연결하지 못해 명단을 확인하지 못했어요. 인터넷 연결을 확인해 주세요. 연결되면 자동으로 열려요.');
            return;
          }
          stopData();
          setData(null);
          setMember(null);
          setAuthError('교직원 명단에 등록되지 않은 계정이에요. 위 이메일이 학교 계정이 맞는지 확인해 주세요. 맞다면 관리자에게 등록을 요청해 주세요.');
        }, (e) => { if (stillCurrent()) setAuthError(`명단 확인 실패: ${e.message}`); }));

        const startData = () => {
          const next = { lastSync: '', settings: structuredClone(DEFAULT_SETTINGS), publicData: null };
          COLLECTIONS.forEach((name) => { next[name] = []; });
          next.older = {}; // 더 불러올 이전 자료가 있는지 {notices, meetings}

          // 한 컬렉션을 여러 구간으로 나눠 구독하고 합친다 (새 구간만 읽으면 되도록)
          const parts = {};
          const watch = (name, part, ...conditions) => {
            dataUnsubs.push(onSnapshot(query(collection(db, name), ...conditions), (snap) => {
              if (cancelled) return;
              (parts[name] ||= {})[part] = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
              const merged = new Map(Object.values(parts[name]).flat().map((item) => [item.id, item]));
              next[name] = [...merged.values()];
              setData({ ...next });
            }, (e) => { if (stillCurrent()) setAuthError(`데이터 불러오기 실패(${name}): ${e.message}`); }));
          };
          watch('driveFolders', 'all');
          watch('members', 'all');

          const today = todayISO();
          const from = {};
          const extendFrom = (name, date) => {
            if (from[name] && date >= from[name]) return;
            const field = DATE_FIELD[name];
            const upper = from[name] ? [where(field, '<', from[name])] : [];
            from[name] = date;
            watch(name, `from-${date}`, where(field, '>=', date), ...upper);
          };
          const monthStart = monthCells(today)[0];
          const overdueStart = addDays(today, -OVERDUE_DAYS);
          extendFrom('events', monthStart);
          extendFrom('tasks', overdueStart);
          extendFrom('documents', overdueStart);

          // 예약은 매주 반복으로 1년 뒤까지 쌓일 수 있어 앞쪽도 끊어서 읽는다
          from.reservations = monthStart;
          let reservationTo = addDays(today, RESERVATION_AHEAD_DAYS);
          watch('reservations', 'main', where('date', '>=', monthStart), where('date', '<=', reservationTo));

          // 부재: 앞으로 시작하는 것 + 이미 시작해 아직 안 끝난 것
          watch('trips', 'start', where('date', '>=', today));
          watch('trips', 'end', where('endDate', '>=', today));

          // 공지·회의록: 최근 것 + 고정 공지
          const checkOlder = async (name) => {
            try {
              const snap = await getDocs(query(collection(db, name),
                where(DATE_FIELD[name], '<', from[name]), orderBy(DATE_FIELD[name], 'desc'), limit(1)));
              if (cancelled || !stillCurrent()) return;
              next.older = { ...next.older, [name]: snap.docs[0]?.data()[DATE_FIELD[name]] || '' };
              setData({ ...next });
            } catch { /* 확인하지 못하면 버튼만 안 보임 */ }
          };
          watch('notices', 'pinned', where('pinned', '==', true));
          ['notices', 'meetings'].forEach((name) => { extendFrom(name, addDays(today, -LIST_DAYS)); checkOlder(name); });

          rangeRef.current = {
            // 화면이 보는 날짜가 속한 달까지 자료를 넓힌다
            ensure(names, date) {
              const cells = monthCells(date);
              names.forEach((name) => {
                extendFrom(name, cells[0]);
                if (name === 'reservations' && cells[41] > reservationTo) {
                  watch(name, `to-${cells[41]}`, where('date', '>', reservationTo), where('date', '<=', cells[41]));
                  reservationTo = cells[41];
                }
              });
            },
            // 남아 있는 가장 최근 이전 자료부터 120일치를 더 보여 준다
            older(name) {
              if (!next.older[name]) return;
              extendFrom(name, addDays(next.older[name], -LIST_DAYS));
              checkOlder(name);
            },
          };
          dataUnsubs.push(onSnapshot(doc(db, 'settings', 'app'), (snap) => {
            if (cancelled) return;
            const saved = snap.exists() ? snap.data() : {};
            next.settings = {
              ...structuredClone(DEFAULT_SETTINGS), ...saved,
              publicData: { ...structuredClone(DEFAULT_SETTINGS.publicData), ...(saved.publicData || {}) },
            };
            setData({ ...next });
          }, () => { /* 설정 문서가 아직 없을 수 있음 */ }));
          // 공공데이터(날씨·대기질·급식): Apps Script가 publicData/today에 써 줌
          dataUnsubs.push(onSnapshot(doc(db, 'publicData', 'today'), (snap) => {
            if (cancelled) return;
            next.publicData = snap.exists() ? snap.data() : null;
            setData({ ...next });
          }, () => { /* 공공데이터 문서가 아직 없을 수 있음 */ }));
          dataUnsubs.push(onSnapshot(doc(db, 'meta', 'sync'), (snap) => {
            if (cancelled) return;
            next.lastSync = snap.exists() ? (snap.data().lastSyncAt || '') : '';
            setData({ ...next });
          }, () => { /* 동기화 문서가 아직 없을 수 있음 */ }));
        };
      });
      unsubAuthRef = unsubAuth;
    })();

    return () => { cancelled = true; unsubs.forEach((fn) => fn()); stopData(); unsubAuthRef?.(); };
  }, [mode]);

  const signIn = useCallback(async () => {
    const { auth, googleProvider } = await loadFirebase();
    const { signInWithPopup } = await import('firebase/auth');
    try {
      setAuthError('');
      const result = await signInWithPopup(auth, googleProvider);
      setUser(result.user);
    } catch (e) {
      setAuthError(friendlyAuthError(e));
    }
  }, []);

  const getDriveAccessToken = useCallback(async () => {
    const { auth } = await loadFirebase();
    const { GoogleAuthProvider, signInWithPopup } = await import('firebase/auth');
    const provider = new GoogleAuthProvider();
    provider.addScope('https://www.googleapis.com/auth/drive.file');
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) throw new Error('드라이브 권한을 받지 못했어요.');
    return credential.accessToken;
  }, []);

  const getIdToken = useCallback(async () => {
    const { auth } = await loadFirebase();
    if (!auth.currentUser) throw new Error('로그인이 필요해요.');
    return auth.currentUser.getIdToken();
  }, []);

  const signOut = useCallback(async () => {
    const { auth } = await loadFirebase();
    const { signOut: fbSignOut } = await import('firebase/auth');
    await fbSignOut(auth);
    setUser(null);
    setMember(null);
    setData(null);
    setAuthError('');
  }, []);

  // ---- 쓰기 동작 (데모/Firestore 공통 인터페이스) ----
  const mutateDemo = useCallback((fn) => {
    setData((prev) => fn(structuredClone(prev)));
  }, []);

  const fsWrite = useCallback(async (fn) => {
    const { db } = await loadFirebase();
    const fs = await import('firebase/firestore');
    await fn(fs, db);
  }, []);

  const actions = {
    ensureRange(names, date) { rangeRef.current?.ensure(names, date); },
    loadOlder(name) { rangeRef.current?.older(name); },
    // 예약 겹침·반복 묶음은 화면에 없는 기간도 봐야 하므로 저장·삭제 직전에 서버에서 확인한다
    async findReservations({ from, to, seriesId }) {
      const inRange = (r) => (!from || r.date >= from) && (!to || r.date <= to) && (!seriesId || r.seriesId === seriesId);
      if (mode === 'demo') return data.reservations.filter(inRange);
      let found = [];
      await fsWrite(async ({ collection, query, where, getDocsFromServer }, db) => {
        const conditions = seriesId ? [where('seriesId', '==', seriesId)] : [where('date', '>=', from), where('date', '<=', to)];
        const snap = await getDocsFromServer(query(collection(db, 'reservations'), ...conditions));
        found = snap.docs.map((d) => ({ id: d.id, ...d.data() })).filter(inRange);
      });
      return found;
    },
    async setDone(kind, id, done, email) {
      const doneAt = done ? new Date().toLocaleString('sv-SE').slice(0, 16) : '';
      await actions.updateItem(kind, id, { done, doneBy: done ? email : '', doneAt });
    },
    async addItem(collectionName, item) {
      if (mode === 'demo') {
        mutateDemo((d) => { d[collectionName].push({ id: uid(), ...item }); return d; });
      } else {
        await fsWrite(async ({ collection, addDoc }, db) => {
          await addDoc(collection(db, collectionName), item);
        });
      }
    },
    async updateItem(collectionName, id, patch) {
      if (mode === 'demo') {
        mutateDemo((d) => {
          const it = d[collectionName].find((x) => x.id === id);
          if (it) Object.assign(it, patch);
          return d;
        });
      } else {
        await fsWrite(async ({ doc, updateDoc }, db) => {
          await updateDoc(doc(db, collectionName, id), patch);
        });
      }
    },
    async deleteItem(collectionName, id) {
      if (mode === 'demo') {
        mutateDemo((d) => {
          d[collectionName] = d[collectionName].filter((x) => x.id !== id);
          return d;
        });
      } else {
        await fsWrite(async ({ doc, deleteDoc }, db) => {
          await deleteDoc(doc(db, collectionName, id));
        });
      }
    },
    async saveSettings(patch) {
      if (mode === 'demo') {
        mutateDemo((d) => {
          d.settings = { ...d.settings, ...patch };
          delete d.settings.reservationUnitMinutes;
          return d;
        });
      } else {
        await fsWrite(async ({ doc, setDoc, deleteField }, db) => {
          await setDoc(doc(db, 'settings', 'app'),
            { ...patch, reservationUnitMinutes: deleteField() }, { merge: true });
        });
      }
    },
    async saveMembers(members) {
      await actions.saveAllSettings({ members });
    },
    async saveAllSettings({ settings, members, folders, oldFolderIds }) {
      if (mode === 'demo') {
        mutateDemo((d) => {
          if (settings) { d.settings = { ...d.settings, ...settings }; delete d.settings.reservationUnitMinutes; }
          if (members) d.members = members.map((m) => ({ id: m.email, ...m }));
          if (folders) d.driveFolders = folders.map((f) => ({ id: f.id || uid(), ...f.data }));
          return d;
        });
        return;
      }
      await fsWrite(async ({ collection, doc, getDocs, writeBatch, deleteField }, db) => {
        const batch = writeBatch(db);
        if (settings) {
          batch.set(doc(db, 'settings', 'app'),
            { ...settings, reservationUnitMinutes: deleteField() }, { merge: true });
        }
        if (members) {
          const snap = await getDocs(collection(db, 'members'));
          const existing = new Map(snap.docs.map((d) => [d.id, d.data()]));
          const keep = new Set(members.map((m) => m.email));
          for (const old of snap.docs) if (!keep.has(old.id)) batch.delete(doc(db, 'members', old.id));
          for (const m of members) {
            batch.set(doc(db, 'members', m.email), { ...(existing.get(m.email) || {}), ...m });
          }
        }
        if (folders) {
          const keep = new Set(folders.map((f) => f.id).filter(Boolean));
          for (const id of oldFolderIds || []) if (!keep.has(id)) batch.delete(doc(db, 'driveFolders', id));
          for (const f of folders) {
            const ref = f.id ? doc(db, 'driveFolders', f.id) : doc(collection(db, 'driveFolders'));
            batch.set(ref, f.data, { merge: true });
          }
        }
        await batch.commit();
      });
    },
    // 선생님별 확인: 내 칸만 써서 다른 선생님 기록을 덮지 않음
    async toggleConfirm(kind, id, email, confirmed) {
      const stamp = new Date().toLocaleString('sv-SE').slice(0, 16);
      if (mode === 'demo') {
        mutateDemo((d) => {
          const it = d[kind].find((x) => x.id === id);
          if (it) {
            it.confirmations = { ...(it.confirmations || {}) };
            if (confirmed) it.confirmations[email] = stamp;
            else delete it.confirmations[email];
          }
          return d;
        });
        return;
      }
      await fsWrite(async ({ doc, updateDoc, FieldPath, deleteField }, db) => {
        await updateDoc(doc(db, kind, id),
          new FieldPath('confirmations', email), confirmed ? stamp : deleteField());
      });
    },
    // 반복 예약: 한 번에 저장하고 한 번에 삭제
    async addItems(collectionName, items) {
      if (mode === 'demo') {
        mutateDemo((d) => { d[collectionName].push(...items.map((item) => ({ id: uid(), ...item }))); return d; });
        return;
      }
      await fsWrite(async ({ collection, doc, writeBatch }, db) => {
        const batch = writeBatch(db);
        items.forEach((item) => batch.set(doc(collection(db, collectionName)), item));
        await batch.commit();
      });
    },
    async deleteItems(collectionName, ids) {
      if (mode === 'demo') {
        mutateDemo((d) => { d[collectionName] = d[collectionName].filter((x) => !ids.includes(x.id)); return d; });
        return;
      }
      await fsWrite(async ({ doc, writeBatch }, db) => {
        const batch = writeBatch(db);
        ids.forEach((id) => batch.delete(doc(db, collectionName, id)));
        await batch.commit();
      });
    },
    async toggleSubmission(task, classId) {
      if (mode === 'demo') {
        mutateDemo((d) => {
          const t = d.tasks.find((x) => x.id === task.id);
          if (t) t.submissions = { ...(t.submissions || {}), [classId]: !(t.submissions || {})[classId] };
          return d;
        });
        return;
      }
      await fsWrite(async ({ doc, runTransaction }, db) => {
        const ref = doc(db, 'tasks', task.id);
        await runTransaction(db, async (tx) => {
          const snap = await tx.get(ref);
          if (!snap.exists()) return;
          const submissions = { ...(snap.data().submissions || {}) };
          submissions[classId] = !submissions[classId];
          tx.update(ref, { submissions });
        });
      });
    },
    resetDemo() {
      if (mode !== 'demo') return;
      localStorage.removeItem(STORAGE_KEY);
      setData(makeSeed());
    },
  };

  return { mode, user, member, data, actions, authError, storageError, signIn, signOut, getDriveAccessToken, getIdToken };
}
