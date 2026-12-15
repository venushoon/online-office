const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

// 설정값이 모두 있을 때만 실연동, 아니면 데모 모드
export const isFirebaseConfigured = Boolean(config.apiKey && config.projectId && config.appId);

let cached = null;

// Firebase SDK는 실연동 모드에서만 불러옴 (데모 로딩을 가볍게)
export async function loadFirebase() {
  if (cached) return cached;
  const [{ initializeApp }, { getAuth, GoogleAuthProvider }, { getFirestore }] = await Promise.all([
    import('firebase/app'),
    import('firebase/auth'),
    import('firebase/firestore'),
  ]);
  const app = initializeApp(config);
  const googleProvider = new GoogleAuthProvider();
  // 로그인할 때마다 계정 선택 화면을 보여 줘 다른 계정으로도 들어갈 수 있게 함
  googleProvider.setCustomParameters({ prompt: 'select_account' });
  cached = {
    app,
    auth: getAuth(app),
    db: getFirestore(app),
    googleProvider,
  };
  return cached;
}
