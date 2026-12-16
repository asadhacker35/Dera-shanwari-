/* =========================================================
   DERA SHANWARI — SHARED FIREBASE CONFIGURATION & ENV GUARD
   - Loads provisioned firebase-applet-config.json dynamically
   - Supports isolated local Emulator / Staging override for tests
   - Preserves canonical IMG_BASE and owner email allowlist
   ========================================================= */

export const PRODUCTION_FIREBASE_CONFIG = Object.freeze({
  projectId: 'gen-lang-client-0720723059',
  appId: '1:1062585678016:web:7399103cf40658114a1525',
  apiKey: 'AIzaSyA-iOJ7Sx0pENh5EKh3gPSYEnibjIGVdnA',
  authDomain: 'gen-lang-client-0720723059.firebaseapp.com',
  storageBucket: 'gen-lang-client-0720723059.firebasestorage.app',
  messagingSenderId: '1062585678016'
});

export const PRODUCTION_FIRESTORE_DB_ID =
  'ai-studio-derashanwari-5223801c-0e4b-422b-b4e4-ebc5058c5293';

export const OWNER_ADMIN_EMAILS = Object.freeze([
  'derashanwariresturantfastfood@gmail.com',
  'derashanwarirestaurantfastfood@gmail.com'
]);

export const IMG_BASE =
  'https://botline-media.s3.ap-southeast-1.amazonaws.com/13f22484-af5c-4bed-bb19-f452fd39b8c9/inventory/';

export const DEFAULT_CUSTOMER_WEBSITE_URL = 'https://derashanwariss.cc.cd/';

let cachedAppletConfig = null;

/**
 * Fetches /firebase-applet-config.json at runtime so all ecosystem apps
 * stay synchronized with the provisioned Firebase project and database ID.
 */
export async function loadAppletFirebaseConfig() {
  if (cachedAppletConfig) return cachedAppletConfig;
  if (typeof fetch !== 'function') return null;
  try {
    const res = await fetch('/firebase-applet-config.json', { cache: 'no-store' });
    if (!res.ok) return null;
    const json = await res.json();
    if (json && json.projectId && json.apiKey) {
      cachedAppletConfig = json;
      return json;
    }
  } catch (_) {}
  return null;
}

/**
 * Resolves runtime environment (provisioned production vs staging vs emulator).
 */
export function resolveFirebaseRuntime(appletConfig = null) {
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

  const cfg = appletConfig || cachedAppletConfig;
  const resolvedConfig = cfg
    ? {
        projectId: cfg.projectId,
        appId: cfg.appId,
        apiKey: cfg.apiKey,
        authDomain: cfg.authDomain,
        storageBucket: cfg.storageBucket,
        messagingSenderId: cfg.messagingSenderId
      }
    : PRODUCTION_FIREBASE_CONFIG;

  const resolvedDbId = (cfg && cfg.firestoreDatabaseId) || PRODUCTION_FIRESTORE_DB_ID;

  return {
    mode: 'production',
    config: resolvedConfig,
    databaseId: resolvedDbId,
    useEmulator: false,
    appCheckSiteKey: (override && override.appCheckSiteKey) || '',
    functionsBaseUrl: (override && override.functionsBaseUrl) || ''
  };
}
