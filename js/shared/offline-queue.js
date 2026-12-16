/* =========================================================
   DERA SHANWARI — DURABLE INDEXEDDB OFFLINE QUEUE
   - Never silently drops queued operations
   - Stable idempotency keys & reconcile-before-retry
   - Exponential backoff with jitter
   - Per-record sync states: local_only | pending_sync | synced | failed
   ========================================================= */

const DEFAULT_DB_NAME = 'dera_shanwari_offline_v2';
const STORE_NAME = 'mutations';
const MAX_ATTEMPTS = 8;

export function computeBackoffMs(attemptCount, baseMs = 1500, capMs = 60000, randFn = Math.random) {
  const exp = Math.min(capMs, baseMs * Math.pow(2, Math.max(0, attemptCount)));
  const jitter = Math.floor(randFn() * Math.min(1000, exp * 0.35));
  return Math.min(capMs, exp + jitter);
}

class MemoryStoreAdapter {
  constructor() {
    this.map = new Map();
  }
  async put(record) {
    this.map.set(record.idempotencyKey, structuredClone(record));
  }
  async get(key) {
    const v = this.map.get(key);
    return v ? structuredClone(v) : null;
  }
  async getAll() {
    return Array.from(this.map.values()).map((v) => structuredClone(v));
  }
  async delete(key) {
    this.map.delete(key);
  }
}

class IndexedDbStoreAdapter {
  constructor(dbName) {
    this.dbName = dbName;
    this._dbPromise = null;
  }

  _open() {
    if (this._dbPromise) return this._dbPromise;
    this._dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(this.dbName, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'idempotencyKey' });
          store.createIndex('status', 'status', { unique: false });
          store.createIndex('createdAt', 'createdAt', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return this._dbPromise;
  }

  async put(record) {
    const db = await this._open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async get(key) {
    const db = await this._open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async getAll() {
    const db = await this._open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async delete(key) {
    const db = await this._open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
}

export class DurableOfflineQueue {
  constructor({
    appId = 'app',
    dbName = null,
    executor = null,
    reconciler = null,
    onChange = null,
    maxAttempts = MAX_ATTEMPTS,
    store = null
  } = {}) {
    this.appId = appId;
    this.maxAttempts = maxAttempts;
    this.executor = executor;
    this.reconciler = reconciler;
    this.onChange = onChange;
    this.flushing = false;
    this._timer = null;

    if (store) {
      this.store = store;
    } else if (typeof indexedDB !== 'undefined') {
      this.store = new IndexedDbStoreAdapter(dbName || `${DEFAULT_DB_NAME}_${appId}`);
    } else {
      this.store = new MemoryStoreAdapter();
    }
  }

  async enqueue({ idempotencyKey, type, entityId = '', payload = {}, initialStatus = 'pending_sync' }) {
    if (!idempotencyKey) {
      throw new Error('idempotencyKey is required for durable queue entries');
    }
    const existing = await this.store.get(idempotencyKey);
    if (existing) {
      return existing;
    }

    const now = Date.now();
    const record = {
      idempotencyKey,
      type,
      entityId,
      payload,
      status: initialStatus, // local_only | pending_sync | synced | failed
      attemptCount: 0,
      nextRetryAt: now,
      lastError: '',
      createdAt: now,
      updatedAt: now
    };
    await this.store.put(record);
    await this._notify();
    return record;
  }

  async markSynced(idempotencyKey) {
    const rec = await this.store.get(idempotencyKey);
    if (!rec) return null;
    rec.status = 'synced';
    rec.lastError = '';
    rec.updatedAt = Date.now();
    await this.store.put(rec);
    await this._notify();
    return rec;
  }

  async retryEntry(idempotencyKey) {
    const rec = await this.store.get(idempotencyKey);
    if (!rec) return null;
    rec.status = 'pending_sync';
    rec.attemptCount = 0;
    rec.nextRetryAt = Date.now();
    rec.lastError = '';
    rec.updatedAt = Date.now();
    await this.store.put(rec);
    await this._notify();
    return this.flush({ force: true });
  }

  async dismissEntry(idempotencyKey) {
    await this.store.delete(idempotencyKey);
    await this._notify();
  }

  async getAll() {
    const rows = await this.store.getAll();
    rows.sort((a, b) => a.createdAt - b.createdAt);
    return rows;
  }

  async getStats() {
    const rows = await this.getAll();
    const pending = rows.filter((r) => r.status === 'pending_sync' || r.status === 'local_only');
    const failed = rows.filter((r) => r.status === 'failed');
    const synced = rows.filter((r) => r.status === 'synced');
    const now = Date.now();
    const oldestPendingMs = pending.length ? Math.max(0, now - pending[0].createdAt) : 0;
    return {
      total: rows.length,
      pendingCount: pending.length,
      failedCount: failed.length,
      syncedCount: synced.length,
      oldestPendingMs,
      entries: rows
    };
  }

  async flush({ force = false } = {}) {
    if (this.flushing || !this.executor) return { processed: 0, synced: 0, failed: 0 };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { processed: 0, synced: 0, failed: 0 };
    }

    this.flushing = true;
    let processed = 0;
    let synced = 0;
    let failed = 0;
    let soonestNext = null;

    try {
      const rows = await this.getAll();
      const now = Date.now();

      for (const rec of rows) {
        if (rec.status === 'synced') continue;
        if (rec.status === 'failed' && !force) continue;
        if (!force && rec.nextRetryAt > now) {
          soonestNext = soonestNext === null ? rec.nextRetryAt : Math.min(soonestNext, rec.nextRetryAt);
          continue;
        }

        processed += 1;
        try {
          // Reconcile server state before retrying ambiguous timeout operations
          if (rec.attemptCount > 0 && typeof this.reconciler === 'function') {
            const alreadyApplied = await this.reconciler(rec);
            if (alreadyApplied) {
              rec.status = 'synced';
              rec.lastError = '';
              rec.updatedAt = Date.now();
              await this.store.put(rec);
              synced += 1;
              continue;
            }
          }

          await this.executor(rec);
          rec.status = 'synced';
          rec.lastError = '';
          rec.updatedAt = Date.now();
          await this.store.put(rec);
          synced += 1;
        } catch (err) {
          rec.attemptCount += 1;
          rec.lastError = String(err?.message || err || 'Sync failed');
          rec.updatedAt = Date.now();
          const isPermanent = Boolean(err && err.permanent) || rec.attemptCount >= this.maxAttempts;
          if (isPermanent) {
            rec.status = 'failed';
            failed += 1;
          } else {
            rec.status = 'pending_sync';
            rec.nextRetryAt = Date.now() + computeBackoffMs(rec.attemptCount);
            soonestNext = soonestNext === null ? rec.nextRetryAt : Math.min(soonestNext, rec.nextRetryAt);
          }
          await this.store.put(rec);
        }
      }
    } finally {
      this.flushing = false;
      await this._notify();
      if (soonestNext !== null && typeof setTimeout !== 'undefined') {
        clearTimeout(this._timer);
        const delay = Math.max(500, soonestNext - Date.now());
        this._timer = setTimeout(() => {
          this.flush().catch(() => {});
        }, delay);
      }
    }

    return { processed, synced, failed };
  }

  async _notify() {
    if (typeof this.onChange === 'function') {
      try {
        const stats = await this.getStats();
        this.onChange(stats);
      } catch (_) {}
    }
  }
}
