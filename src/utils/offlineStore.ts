import type { StudioStore } from '../types/studio.ts';

const IDB_NAME = 'curiouspsychty_offline_v1';
const IDB_VERSION = 3;
const IDB_STORE = 'workspace';
const IDB_MEDIA_QUEUE_STORE = 'pending_media_uploads';
const IDB_LOCAL_BLOBS_STORE = 'local_file_blobs';
const PRIMARY_KEY = 'primary';
const META_STORAGE_KEY = 'curiouspsychty_offline_meta_v1';

export interface OfflineWorkspaceSnapshot {
  store: StudioStore;
  pendingSync: boolean;
  lastLocalSavedAt: string;
  lastSyncedRevision: number;
  lastSyncedAt?: string;
}

export interface OfflineSyncMeta {
  pendingSync: boolean;
  lastLocalSavedAt: string;
  lastSyncedRevision: number;
  lastSyncedAt?: string;
}

export interface PendingMediaUploadRecord {
  id: string;
  uid: string;
  referenceId: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  projectId?: string;
  title?: string;
  sourceKind?: 'upload' | 'camera';
  blob: Blob;
  queuedAt: string;
  attempts: number;
  lastError?: string;
}

function openOfflineDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
        if (!db.objectStoreNames.contains(IDB_MEDIA_QUEUE_STORE)) {
          const mediaStore = db.createObjectStore(IDB_MEDIA_QUEUE_STORE, { keyPath: 'id' });
          mediaStore.createIndex('by_uid', 'uid', { unique: false });
        }
        if (!db.objectStoreNames.contains(IDB_LOCAL_BLOBS_STORE)) {
          const blobStore = db.createObjectStore(IDB_LOCAL_BLOBS_STORE, { keyPath: 'id' });
          blobStore.createIndex('by_uid', 'uid', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function getScopedMetaKey(scopeKey: string): string {
  return scopeKey === PRIMARY_KEY ? META_STORAGE_KEY : `${META_STORAGE_KEY}:${scopeKey}`;
}

export function readOfflineSyncMeta(scopeKey = PRIMARY_KEY): OfflineSyncMeta | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(getScopedMetaKey(scopeKey || PRIMARY_KEY));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OfflineSyncMeta>;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      pendingSync: Boolean(parsed.pendingSync),
      lastLocalSavedAt:
        typeof parsed.lastLocalSavedAt === 'string'
          ? parsed.lastLocalSavedAt
          : new Date().toISOString(),
      lastSyncedRevision:
        typeof parsed.lastSyncedRevision === 'number' ? parsed.lastSyncedRevision : 1,
      lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : undefined,
    };
  } catch {
    return null;
  }
}

export function writeOfflineSyncMeta(meta: OfflineSyncMeta, scopeKey = PRIMARY_KEY): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(getScopedMetaKey(scopeKey || PRIMARY_KEY), JSON.stringify(meta));
  } catch {
    // Ignore quota errors
  }
}

/**
 * Persists the user's non-sensitive workspace data (projects, scripts, drafts, notes, etc.)
 * into IndexedDB for reliable offline access beyond localStorage's ~5 MB cap.
 * Auth tokens and secrets are NEVER stored here.
 * Authenticated users use isolated `user:${uid}` keys so accounts never bleed into each other.
 */
export async function saveOfflineWorkspaceSnapshot(
  snapshot: OfflineWorkspaceSnapshot,
  scopeKey = PRIMARY_KEY
): Promise<boolean> {
  const effectiveKey = scopeKey || PRIMARY_KEY;
  writeOfflineSyncMeta(
    {
      pendingSync: snapshot.pendingSync,
      lastLocalSavedAt: snapshot.lastLocalSavedAt,
      lastSyncedRevision: snapshot.lastSyncedRevision,
      lastSyncedAt: snapshot.lastSyncedAt,
    },
    effectiveKey
  );

  const db = await openOfflineDb();
  if (!db) return false;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const objectStore = tx.objectStore(IDB_STORE);
      objectStore.put(snapshot, effectiveKey);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
      tx.onabort = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function loadOfflineWorkspaceSnapshot(
  localStorageFallbackKey: string,
  scopeKey = PRIMARY_KEY
): Promise<OfflineWorkspaceSnapshot | null> {
  const effectiveKey = scopeKey || PRIMARY_KEY;
  const isScopedAccount = effectiveKey !== PRIMARY_KEY;
  const db = await openOfflineDb();
  if (db) {
    const idbRecord = await new Promise<OfflineWorkspaceSnapshot | null>((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(effectiveKey);
        req.onsuccess = () => {
          const val = req.result as OfflineWorkspaceSnapshot | undefined;
          db.close();
          if (val && typeof val === 'object' && val.store && typeof val.store === 'object') {
            resolve(val);
          } else {
            resolve(null);
          }
        };
        req.onerror = () => {
          db.close();
          resolve(null);
        };
      } catch {
        db.close();
        resolve(null);
      }
    });

    if (idbRecord) {
      // Only cross-check the global localStorage fallback for the unscoped primary workspace
      // so Account B can NEVER inherit Account A's localStorage mirror.
      if (!isScopedAccount) {
        const meta = readOfflineSyncMeta(PRIMARY_KEY);
        if (meta && meta.lastLocalSavedAt > idbRecord.lastLocalSavedAt) {
          try {
            const lsRaw = localStorage.getItem(localStorageFallbackKey);
            if (lsRaw) {
              const lsStore = JSON.parse(lsRaw) as StudioStore;
              return {
                store: lsStore,
                pendingSync: meta.pendingSync,
                lastLocalSavedAt: meta.lastLocalSavedAt,
                lastSyncedRevision: meta.lastSyncedRevision,
                lastSyncedAt: meta.lastSyncedAt,
              };
            }
          } catch {
            // Keep IDB record
          }
        }
      }
      return idbRecord;
    }
  }

  // Strict account isolation: do NOT fall back to the shared unscoped localStorage key
  // when requesting an authenticated `user:${uid}` snapshot.
  if (isScopedAccount) return null;

  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(localStorageFallbackKey);
    if (!raw) return null;
    const parsedStore = JSON.parse(raw) as StudioStore;
    const meta = readOfflineSyncMeta(PRIMARY_KEY);
    return {
      store: parsedStore,
      pendingSync: Boolean(meta?.pendingSync),
      lastLocalSavedAt: meta?.lastLocalSavedAt || parsedStore.updatedAt || new Date().toISOString(),
      lastSyncedRevision: meta?.lastSyncedRevision ?? parsedStore.revision ?? 1,
      lastSyncedAt: meta?.lastSyncedAt,
    };
  } catch {
    return null;
  }
}

// -----------------------------------------------------------------------------
// Offline Pending Media Upload Queue (IndexedDB Blob retention until cloud ack)
// -----------------------------------------------------------------------------

export async function enqueuePendingMediaUpload(
  record: PendingMediaUploadRecord
): Promise<boolean> {
  const db = await openOfflineDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_MEDIA_QUEUE_STORE, 'readwrite');
      tx.objectStore(IDB_MEDIA_QUEUE_STORE).put(record);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
      tx.onabort = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function listPendingMediaUploads(uid: string): Promise<PendingMediaUploadRecord[]> {
  if (!uid) return [];
  const db = await openOfflineDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_MEDIA_QUEUE_STORE, 'readonly');
      const store = tx.objectStore(IDB_MEDIA_QUEUE_STORE);
      const index = store.index('by_uid');
      const req = index.getAll(uid);
      req.onsuccess = () => {
        const items = Array.isArray(req.result)
          ? (req.result as PendingMediaUploadRecord[])
          : [];
        db.close();
        resolve(items.sort((a, b) => a.queuedAt.localeCompare(b.queuedAt)));
      };
      req.onerror = () => {
        db.close();
        resolve([]);
      };
    } catch {
      db.close();
      resolve([]);
    }
  });
}

export async function removePendingMediaUpload(id: string): Promise<boolean> {
  if (!id) return false;
  const db = await openOfflineDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_MEDIA_QUEUE_STORE, 'readwrite');
      tx.objectStore(IDB_MEDIA_QUEUE_STORE).delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function updatePendingMediaUploadAttempt(
  id: string,
  lastError: string
): Promise<boolean> {
  if (!id) return false;
  const db = await openOfflineDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_MEDIA_QUEUE_STORE, 'readwrite');
      const store = tx.objectStore(IDB_MEDIA_QUEUE_STORE);
      const getReq = store.get(id);
      getReq.onsuccess = () => {
        const existing = getReq.result as PendingMediaUploadRecord | undefined;
        if (existing) {
          store.put({
            ...existing,
            attempts: (existing.attempts || 0) + 1,
            lastError: String(lastError || '').slice(0, 300),
          });
        }
      };
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export function isLikelyOfflineError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (err instanceof TypeError) return true;
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err || '').toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('load failed') ||
    msg.includes('network request failed') ||
    msg.includes('offline') ||
    msg.includes('storage/retry-limit-exceeded')
  );
}

/**
 * Pure reconciliation helper ensuring newer unsynced local offline edits
 * are NEVER overwritten by older cloud data when reopening the app.
 */
export function reconcileLoadedStores(
  localSnapshot: OfflineWorkspaceSnapshot | null,
  serverStore: StudioStore | null,
  mergeAdditive: (local: StudioStore, server: StudioStore) => StudioStore
): {
  resolvedStore: StudioStore | null;
  revision: number;
  shouldPushLocal: boolean;
  source: 'server' | 'local-only' | 'local-merged-pending' | 'none';
} {
  if (!localSnapshot && !serverStore) {
    return { resolvedStore: null, revision: 1, shouldPushLocal: false, source: 'none' };
  }

  // Offline or server unreachable -> restore local snapshot faithfully
  if (!serverStore && localSnapshot) {
    return {
      resolvedStore: localSnapshot.store,
      revision: localSnapshot.lastSyncedRevision ?? localSnapshot.store.revision ?? 1,
      shouldPushLocal: Boolean(localSnapshot.pendingSync),
      source: 'local-only',
    };
  }

  // No local snapshot -> adopt cloud snapshot
  if (serverStore && !localSnapshot) {
    return {
      resolvedStore: serverStore,
      revision: serverStore.revision ?? 1,
      shouldPushLocal: false,
      source: 'server',
    };
  }

  // Both exist: if user has unsynced offline edits, preserve local changes and merge additive server items
  if (localSnapshot!.pendingSync) {
    const merged = mergeAdditive(localSnapshot!.store, serverStore!);
    return {
      resolvedStore: {
        ...merged,
        updatedAt:
          localSnapshot!.lastLocalSavedAt > (serverStore!.updatedAt || '')
            ? localSnapshot!.lastLocalSavedAt
            : new Date().toISOString(),
      },
      revision: serverStore!.revision ?? localSnapshot!.lastSyncedRevision ?? 1,
      shouldPushLocal: true,
      source: 'local-merged-pending',
    };
  }

  // Otherwise check if local timestamp is strictly newer AND server revision didn't advance
  const serverRev = serverStore!.revision ?? 1;
  const localRev = localSnapshot!.lastSyncedRevision ?? localSnapshot!.store.revision ?? 1;
  if (
    serverRev === localRev &&
    localSnapshot!.store.updatedAt &&
    serverStore!.updatedAt &&
    localSnapshot!.store.updatedAt > serverStore!.updatedAt
  ) {
    return {
      resolvedStore: localSnapshot!.store,
      revision: serverRev,
      shouldPushLocal: true,
      source: 'local-merged-pending',
    };
  }

  return {
    resolvedStore: serverStore!,
    revision: serverRev,
    shouldPushLocal: false,
    source: 'server',
  };
}

// -----------------------------------------------------------------------------
// Spark-Plan Per-Account Local File Blob Store (IndexedDB)
// Stores actual uploaded file binaries strictly scoped to `${uid}:${referenceId}`.
// Cloud Firestore stores ONLY structured file/folder metadata (never raw binaries).
// -----------------------------------------------------------------------------

export interface LocalFileBlobRecord {
  id: string; // `${safeUid}:${referenceId}`
  uid: string;
  referenceId: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  blob: Blob;
  savedAt: string;
}

function buildLocalBlobKey(uid: string, referenceId: string): string {
  const safeUid = (uid || 'guest').trim() || 'guest';
  return `${safeUid}:${referenceId}`;
}

export async function saveLocalFileBlob(params: {
  uid: string;
  referenceId: string;
  fileName: string;
  mimeType: string;
  blob: Blob;
}): Promise<boolean> {
  const db = await openOfflineDb();
  if (!db) return false;
  const safeUid = (params.uid || 'guest').trim() || 'guest';
  const record: LocalFileBlobRecord = {
    id: buildLocalBlobKey(safeUid, params.referenceId),
    uid: safeUid,
    referenceId: params.referenceId,
    fileName: params.fileName || 'file',
    mimeType: params.mimeType || params.blob.type || 'application/octet-stream',
    fileSize: params.blob.size,
    blob: params.blob,
    savedAt: new Date().toISOString(),
  };
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_LOCAL_BLOBS_STORE, 'readwrite');
      tx.objectStore(IDB_LOCAL_BLOBS_STORE).put(record);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
      tx.onabort = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function getLocalFileBlob(
  uid: string,
  referenceId: string
): Promise<LocalFileBlobRecord | null> {
  const db = await openOfflineDb();
  if (!db) return null;
  const key = buildLocalBlobKey(uid, referenceId);
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_LOCAL_BLOBS_STORE, 'readonly');
      const req = tx.objectStore(IDB_LOCAL_BLOBS_STORE).get(key);
      req.onsuccess = () => {
        const val = req.result as LocalFileBlobRecord | undefined;
        db.close();
        if (val && val.uid === ((uid || 'guest').trim() || 'guest') && val.blob instanceof Blob) {
          resolve(val);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function listLocalFileBlobIds(uid: string): Promise<string[]> {
  const db = await openOfflineDb();
  if (!db) return [];
  const safeUid = (uid || 'guest').trim() || 'guest';
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_LOCAL_BLOBS_STORE, 'readonly');
      const index = tx.objectStore(IDB_LOCAL_BLOBS_STORE).index('by_uid');
      const req = index.getAll(safeUid);
      req.onsuccess = () => {
        const rows = (req.result as LocalFileBlobRecord[] | undefined) ?? [];
        db.close();
        resolve(rows.map((r) => r.referenceId));
      };
      req.onerror = () => {
        db.close();
        resolve([]);
      };
    } catch {
      db.close();
      resolve([]);
    }
  });
}

export async function deleteLocalFileBlob(uid: string, referenceId: string): Promise<boolean> {
  const db = await openOfflineDb();
  if (!db) return false;
  const key = buildLocalBlobKey(uid, referenceId);
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_LOCAL_BLOBS_STORE, 'readwrite');
      tx.objectStore(IDB_LOCAL_BLOBS_STORE).delete(key);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
      tx.onabort = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function getLocalFileBlobSummary(
  uid: string
): Promise<{ count: number; totalBytes: number }> {
  const db = await openOfflineDb();
  if (!db) return { count: 0, totalBytes: 0 };
  const safeUid = (uid || 'guest').trim() || 'guest';
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_LOCAL_BLOBS_STORE, 'readonly');
      const index = tx.objectStore(IDB_LOCAL_BLOBS_STORE).index('by_uid');
      const req = index.getAll(safeUid);
      req.onsuccess = () => {
        const rows = (req.result as LocalFileBlobRecord[] | undefined) ?? [];
        db.close();
        const totalBytes = rows.reduce((sum, r) => sum + (Number(r.fileSize) || 0), 0);
        resolve({ count: rows.length, totalBytes });
      };
      req.onerror = () => {
        db.close();
        resolve({ count: 0, totalBytes: 0 });
      };
    } catch {
      db.close();
      resolve({ count: 0, totalBytes: 0 });
    }
  });
}
