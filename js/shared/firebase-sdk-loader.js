/* =========================================================
   DERA SHANWARI — OFFLINE-RESILIENT FIREBASE SDK LOADER
   - Dynamically loads provisioned firebase-applet-config.json
   - Runs startup testConnection() via getDocFromServer
   - Exports canonical OperationType & handleFirestoreError
   ========================================================= */

import { loadAppletFirebaseConfig, resolveFirebaseRuntime } from './firebase-config.js';

const FB_CDN = 'https://www.gstatic.com/firebasejs/11.4.0';

export const OperationType = Object.freeze({
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write'
});

let activeAuthRef = null;

/**
 * Structured Firestore error logger & re-thrower for security rule diagnostics.
 */
export function handleFirestoreError(error, operationType, path, authInstance = null) {
  const authObj = authInstance || activeAuthRef;
  const currentUser = authObj?.currentUser || null;
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: currentUser?.uid ?? null,
      email: currentUser?.email ?? null,
      emailVerified: currentUser?.emailVerified ?? null,
      isAnonymous: currentUser?.isAnonymous ?? null,
      tenantId: currentUser?.tenantId ?? null,
      providerInfo: currentUser?.providerData?.map((provider) => ({
        providerId: provider.providerId,
        email: provider.email
      })) || []
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function initFirebaseBundle({ needAuth = false, needStorage = false } = {}) {
  const appletConfig = await loadAppletFirebaseConfig();
  const runtime = resolveFirebaseRuntime(appletConfig);
  try {
    const [appMod, fsMod, authMod, storageMod] = await Promise.all([
      import(`${FB_CDN}/firebase-app.js`),
      import(`${FB_CDN}/firebase-firestore.js`),
      needAuth ? import(`${FB_CDN}/firebase-auth.js`) : Promise.resolve(null),
      needStorage ? import(`${FB_CDN}/firebase-storage.js`) : Promise.resolve(null)
    ]);

    const existingApps = typeof appMod.getApps === 'function' ? appMod.getApps() : [];
    const app = existingApps.length ? appMod.getApp() : appMod.initializeApp(runtime.config);
    const db = fsMod.initializeFirestore(
      app,
      { experimentalForceLongPolling: true, ignoreUndefinedProperties: true },
      runtime.databaseId
    );
    const auth = authMod ? authMod.getAuth(app) : null;
    if (auth) activeAuthRef = auth;
    const storage = storageMod ? storageMod.getStorage(app) : null;

    if (runtime.useEmulator && runtime.emulatorHosts) {
      try {
        if (auth && authMod && runtime.emulatorHosts.auth) {
          authMod.connectAuthEmulator(auth, runtime.emulatorHosts.auth, { disableWarnings: true });
        }
        if (runtime.emulatorHosts.firestore) {
          const [fh, fp] = runtime.emulatorHosts.firestore;
          fsMod.connectFirestoreEmulator(db, fh, fp);
        }
        if (storage && storageMod && runtime.emulatorHosts.storage) {
          const [sh, sp] = runtime.emulatorHosts.storage;
          storageMod.connectStorageEmulator(storage, sh, sp);
        }
      } catch (_) {}
    }

    // Startup connection validation against provisioned Firestore database
    let connectionChecked = false;
    if (typeof window !== 'undefined' && typeof fsMod.getDocFromServer === 'function') {
      fsMod.getDocFromServer(fsMod.doc(db, 'test', 'connection'))
        .then(() => { connectionChecked = true; })
        .catch((error) => {
          if (error instanceof Error && error.message.includes('the client is offline')) {
            console.error('Please check your Firebase configuration.');
          }
        });
    }

    return {
      available: true,
      connectionChecked,
      runtime,
      app,
      db,
      auth,
      storage,
      fs: fsMod,
      authApi: authMod,
      storageApi: storageMod,
      error: null
    };
  } catch (err) {
    return {
      available: false,
      connectionChecked: false,
      runtime,
      app: null,
      db: null,
      auth: null,
      storage: null,
      fs: null,
      authApi: null,
      storageApi: null,
      error: err
    };
  }
}
