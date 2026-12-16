/* =========================================================
   DERA SHANWARI — SHARED FIREBASE CONFIGURATION & ENV GUARD
   - Preserves exact production Firebase project & named DB
   - Supports isolated local Emulator / Staging override for tests
   - Never mutates production when emulator/staging mode is active
   ========================================================= */

export const PRODUCTION_FIREBASE_CONFIG = Object.freeze({
  projectId: 'gen-lang-client-0720723059',
  appId: '1:1062585678016:web:0287b16466c046ec4a1525',
  apiKey: 'AIzaSyA-iOJ7Sx0pENh5EKh3gPSYEnibjIGVdnA',
  authDomain: 'gen-lang-client-0720723059.firebaseapp.com',
  storageBucket: 'gen-lang-client-0720723059.firebasestorage.app',
  messagingSenderId: '1062585678016'
});

export const PRODUCTION_FIRESTORE_DB_ID =
  'ai-studio-android-derashan-98dceec4-93fc-4e01-84ca-3f9b56493693';

export const IMG_BASE =
  'https://botline-media.s3.ap-southeast-1.amazonaws.com/13f22484-af5c-4bed-bb19-f452fd39b8c9/inventory/';

export const DEFAULT_CUSTOMER_WEBSITE_URL = 'https://derashanwariss.cc.cd/';

/**
 * Resolves runtime environment (production vs staging vs local emulator).
 * Staging or emulator is activated ONLY via explicit window.__DERA_ENV__
 * or URL query ?env=emulator / ?env=staging. Production remains untouched.
 */
export function resolveFirebaseRuntime() {
  const g = typeof globalThis !== 'undefined' ? globalThis : {};
  const override = g.__DERA_ENV__ || null;

  let queryEnv = '';
  try {
    if (typeof window !== 'undefined' && window.location && window.location.search) {
      const p = new URLSearchParams(window.location.search);
      queryEnv = (p.get('env') || '').toLowerCase();
    }
  } catch (_) {}

  if (override && override.mode === 'staging' && override.firebaseConfig) {
    return {
      mode: 'staging',
      config: override.firebaseConfig,
      databaseId: override.firestoreDatabaseId || '(default)',
      useEmulator: false,
      appCheckSiteKey: override.appCheckSiteKey || '',
      functionsBaseUrl: override.functionsBaseUrl || ''
    };
  }

  if (queryEnv === 'emulator' || (override && override.mode === 'emulator')) {
    return {
      mode: 'emulator',
      config: {
        ...PRODUCTION_FIREBASE_CONFIG,
        projectId: (override && override.projectId) || 'demo-dera-shanwari-staging'
      },
      databaseId: '(default)',
      useEmulator: true,
      emulatorHosts: (override && override.emulatorHosts) || {
        firestore: ['127.0.0.1', 8080],
        auth: 'http://127.0.0.1:9099',
        storage: ['127.0.0.1', 9199],
        functions: ['127.0.0.1', 5001]
      },
      appCheckSiteKey: '',
      functionsBaseUrl:
        (override && override.functionsBaseUrl) ||
        'http://127.0.0.1:5001/demo-dera-shanwari-staging/us-central1'
    };
  }

  return {
    mode: 'production',
    config: PRODUCTION_FIREBASE_CONFIG,
    databaseId: PRODUCTION_FIRESTORE_DB_ID,
    useEmulator: false,
    appCheckSiteKey: (override && override.appCheckSiteKey) || '',
    functionsBaseUrl: (override && override.functionsBaseUrl) || ''
  };
}
