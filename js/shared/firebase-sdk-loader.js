/* =========================================================
   DERA SHANWARI — OFFLINE-RESILIENT FIREBASE SDK LOADER
   - Dynamically imports Firebase v11.4.0 ES modules so offline
     or blocked-CDN boots never crash the UI before hydration.
   - Preserves exact production Firebase project & named DB ID.
   ========================================================= */

import { resolveFirebaseRuntime } from './firebase-config.js';

const FB_CDN = 'https://www.gstatic.com/firebasejs/11.4.0';

export async function initFirebaseBundle({ needAuth = false, needStorage = false } = {}) {
  const runtime = resolveFirebaseRuntime();
  try {
    const [appMod, fsMod, authMod, storageMod] = await Promise.all([
      import(`${FB_CDN}/firebase-app.js`),
      import(`${FB_CDN}/firebase-firestore.js`),
      needAuth ? import(`${FB_CDN}/firebase-auth.js`) : Promise.resolve(null),
      needStorage ? import(`${FB_CDN}/firebase-storage.js`) : Promise.resolve(null)
    ]);

    const app = appMod.initializeApp(runtime.config);
    const db = fsMod.initializeFirestore(
      app,
      { experimentalForceLongPolling: true, ignoreUndefinedProperties: true },
      runtime.databaseId
    );
    const auth = authMod ? authMod.getAuth(app) : null;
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

    return {
      available: true,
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
