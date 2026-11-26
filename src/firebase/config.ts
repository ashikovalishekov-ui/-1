import { initializeApp, getApps, deleteApp, type FirebaseApp } from 'firebase/app';
import { getAuth, type Auth } from 'firebase/auth';
import { getDatabase, type Database } from 'firebase/database';
import type { FirebaseConfigData } from '../types/game';

const STORAGE_KEY = 'pp94_firebase_config';

const DEFAULT_FIREBASE_CONFIG: FirebaseConfigData = {
  apiKey: 'AIzaSyAfA-IF3G_Auni6mLgCgUOOnfG0x_BviJ0',
  authDomain: 'webrtc-p.firebaseapp.com',
  databaseURL: 'https://webrtc-p-default-rtdb.firebaseio.com',
  projectId: 'webrtc-p',
  storageBucket: 'webrtc-p.firebasestorage.app',
  messagingSenderId: '711692478182',
  appId: '1:711692478182:web:8fc06ca35662302e353d27',
};

let appInstance: FirebaseApp | null = null;
let authInstance: Auth | null = null;
let dbInstance: Database | null = null;

function cleanEnv(val: string | undefined): string {
  if (!val) return '';
  return val.trim().replace(/^['"`]+|['"`,;]+$/g, '').trim();
}

export function getEnvFirebaseConfig(): FirebaseConfigData | null {
  const apiKey = cleanEnv(
    import.meta.env.VITE_FIREBASE_API_KEY ||
      import.meta.env.VITE_FIRBASE_API_KEY ||
      import.meta.env.VITE_FIRBAS_API_KEY
  );
  const authDomain = cleanEnv(
    import.meta.env.VITE_FIREBASE_AUTH_DOMAIN ||
      import.meta.env.VITE_FIRBASE_AUTH_DOMAIN ||
      import.meta.env.VITE_FIRBAS_AUTH_DOMAIN
  );
  const rawDatabaseURL = cleanEnv(
    import.meta.env.VITE_FIREBASE_DATABASE_URL ||
      import.meta.env.VITE_FIRBASE_DATABASE_URL ||
      import.meta.env.VITE_FIRBAS_DATABASE_URL
  );
  const projectId = cleanEnv(
    import.meta.env.VITE_FIREBASE_PROJECT_ID ||
      import.meta.env.VITE_FIRBASE_PROJECT_ID ||
      import.meta.env.VITE_FIRBAS_PROJECT_ID
  );
  const storageBucket = cleanEnv(
    import.meta.env.VITE_FIREBASE_STORAGE_BUCKET ||
      import.meta.env.VITE_FIRBASE_STORAGE_BUCKET ||
      import.meta.env.VITE_FIRBAS_STORAGE_BUCKET
  );
  const messagingSenderId = cleanEnv(
    import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID ||
      import.meta.env.VITE_FIRBASE_MESSAGING_SENDER_ID ||
      import.meta.env.VITE_FIRBAS_MESSAGING_SENDER_ID
  );
  const appId = cleanEnv(
    import.meta.env.VITE_FIREBASE_APP_ID ||
      import.meta.env.VITE_FIRBASE_APP_ID ||
      import.meta.env.VITE_FIRBAS_APP_ID
  );

  if (!apiKey || !projectId || apiKey === 'your_api_key_here' || projectId === 'your_project_id') {
    return null;
  }

  const databaseURL = rawDatabaseURL || `https://${projectId}-default-rtdb.firebaseio.com`;

  return {
    apiKey,
    authDomain: authDomain || `${projectId}.firebaseapp.com`,
    databaseURL,
    projectId,
    storageBucket,
    messagingSenderId,
    appId,
  };
}

export function getSavedFirebaseConfig(): FirebaseConfigData | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<FirebaseConfigData>;
    if (!parsed.apiKey || !parsed.databaseURL || !parsed.projectId) {
      return null;
    }
    return {
      apiKey: parsed.apiKey,
      authDomain: parsed.authDomain || `${parsed.projectId}.firebaseapp.com`,
      databaseURL: parsed.databaseURL,
      projectId: parsed.projectId,
      storageBucket: parsed.storageBucket || '',
      messagingSenderId: parsed.messagingSenderId || '',
      appId: parsed.appId || '',
    };
  } catch {
    return null;
  }
}

export function getActiveFirebaseConfig(): FirebaseConfigData | null {
  return getEnvFirebaseConfig() ?? getSavedFirebaseConfig() ?? DEFAULT_FIREBASE_CONFIG;
}

export function hasBuiltInFirebaseConfig(): boolean {
  return Boolean(getEnvFirebaseConfig() ?? DEFAULT_FIREBASE_CONFIG);
}

export function isFirebaseConfigured(): boolean {
  return getActiveFirebaseConfig() !== null;
}

export async function saveFirebaseConfig(config: FirebaseConfigData): Promise<void> {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  await resetFirebaseInstances();
  initFirebase();
}

export async function clearSavedFirebaseConfig(): Promise<void> {
  localStorage.removeItem(STORAGE_KEY);
  await resetFirebaseInstances();
}

async function resetFirebaseInstances(): Promise<void> {
  appInstance = null;
  authInstance = null;
  dbInstance = null;
  const existing = getApps();
  await Promise.all(existing.map((app) => deleteApp(app)));
}

export function initFirebase(): { app: FirebaseApp; auth: Auth; db: Database } | null {
  if (appInstance && authInstance && dbInstance) {
    return { app: appInstance, auth: authInstance, db: dbInstance };
  }

  const config = getActiveFirebaseConfig();
  if (!config) return null;

  appInstance = getApps().length > 0 ? getApps()[0] : initializeApp(config);
  authInstance = getAuth(appInstance);
  dbInstance = getDatabase(appInstance);

  return { app: appInstance, auth: authInstance, db: dbInstance };
}

export function getFirebaseServices(): { auth: Auth; db: Database } {
  const initialized = initFirebase();
  if (!initialized) {
    throw new Error('Firebase sozlanmagan. .env yoki SYSTEM CONFIG orqali ulang.');
  }
  return { auth: initialized.auth, db: initialized.db };
}
