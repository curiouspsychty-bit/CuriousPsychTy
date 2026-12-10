import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase.ts';
import type {
  EditorAgentMode,
  EditorChatMessage,
  EditorTrackedChange,
} from '../types/editor.ts';
import type {
  Conversation,
  OrchestrationRun,
  Project,
  QuickNote,
  ReferenceItem,
  Script,
  ScriptVersion,
  StoryboardScene,
  StoryboardVersion,
  StudioNotification,
  StudioStore,
  StudioUiState,
  ThumbnailConcept,
  UserSettings,
  WorkspaceFileAsset,
  YouTubeAnalyticsSnapshot,
} from '../types/studio.ts';

export type CloudEntityType =
  | 'project'
  | 'script'
  | 'scriptVersion'
  | 'storyboardScene'
  | 'storyboardVersion'
  | 'thumbnailConcept'
  | 'reference'
  | 'note'
  | 'conversation'
  | 'youtubeSnapshot'
  | 'fileAsset'
  | 'notification'
  | 'orchestrationRun';

export type CloudCollectionName =
  | 'projects'
  | 'scripts'
  | 'scriptVersions'
  | 'storyboardScenes'
  | 'storyboardVersions'
  | 'thumbnailConcepts'
  | 'references'
  | 'notes'
  | 'conversations'
  | 'youtubeSnapshots'
  | 'fileAssets'
  | 'notifications'
  | 'orchestrationRuns';

interface CollectionSpec {
  collectionName: CloudCollectionName;
  entityType: CloudEntityType;
  storeKey: keyof StudioStore;
  maxDocs: number;
}

export const CLOUD_COLLECTION_SPECS: CollectionSpec[] = [
  { collectionName: 'projects', entityType: 'project', storeKey: 'projects', maxDocs: 200 },
  { collectionName: 'scripts', entityType: 'script', storeKey: 'scripts', maxDocs: 200 },
  { collectionName: 'scriptVersions', entityType: 'scriptVersion', storeKey: 'scriptVersions', maxDocs: 250 },
  { collectionName: 'storyboardScenes', entityType: 'storyboardScene', storeKey: 'storyboardScenes', maxDocs: 300 },
  { collectionName: 'storyboardVersions', entityType: 'storyboardVersion', storeKey: 'storyboardVersions', maxDocs: 100 },
  { collectionName: 'thumbnailConcepts', entityType: 'thumbnailConcept', storeKey: 'thumbnailConcepts', maxDocs: 200 },
  { collectionName: 'references', entityType: 'reference', storeKey: 'references', maxDocs: 300 },
  { collectionName: 'notes', entityType: 'note', storeKey: 'notes', maxDocs: 300 },
  { collectionName: 'conversations', entityType: 'conversation', storeKey: 'conversations', maxDocs: 150 },
  { collectionName: 'youtubeSnapshots', entityType: 'youtubeSnapshot', storeKey: 'youtubeSnapshots', maxDocs: 120 },
  { collectionName: 'fileAssets', entityType: 'fileAsset', storeKey: 'fileAssets', maxDocs: 300 },
  { collectionName: 'notifications', entityType: 'notification', storeKey: 'notifications', maxDocs: 100 },
  { collectionName: 'orchestrationRuns', entityType: 'orchestrationRun', storeKey: 'orchestrationRuns', maxDocs: 80 },
];

const WORKSPACE_SCHEMA_VERSION = 1;
const DEVICE_ID_STORAGE_KEY = 'curiouspsychty_device_id_v1';
const MAX_ID_LEN = 128;
const MAX_TITLE_LEN = 300;
const MAX_STRING_FIELD_LEN = 180_000; // Guard well below Firestore's 1 MiB document cap
const MAX_DATA_URI_LEN = 40_000; // Avoid storing huge base64 images inside Firestore docs
const MAX_BATCH_OPS = 380;

export function getOrCreateDeviceId(): string {
  if (typeof localStorage === 'undefined') return 'dev_ssr';
  try {
    const existing = localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_-]{4,128}$/.test(existing)) {
      return existing;
    }
    const generated = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(DEVICE_ID_STORAGE_KEY, generated);
    return generated;
  } catch {
    return `dev_${Date.now().toString(36)}`;
  }
}

export function sanitizeFirestoreId(rawId: string): string {
  const cleaned = String(rawId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_');
  const nonEmpty = cleaned.length > 0 ? cleaned : `id_${Date.now().toString(36)}`;
  return nonEmpty.slice(0, MAX_ID_LEN);
}

/**
 * Recursively strips `undefined`, functions, NaN/Infinity, oversized base64 blobs,
 * and truncates excessively large strings so every document is valid native Firestore data
 * well within the 1 MiB Firestore document limit.
 */
function sanitizeForFirestore(value: unknown, depth = 0): unknown {
  if (depth > 10) return null;
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }
  if (typeof value === 'string') {
    // Never persist ephemeral browser object URLs into Cloud Firestore
    if (value.startsWith('blob:')) {
      return '';
    }
    if (value.startsWith('data:') && value.length > MAX_DATA_URI_LEN) {
      return '';
    }
    if (value.length > MAX_STRING_FIELD_LEN) {
      return value.slice(0, MAX_STRING_FIELD_LEN);
    }
    return value;
  }
  if (Array.isArray(value)) {
    const bounded = value.slice(0, 400);
    const out: unknown[] = [];
    for (const item of bounded) {
      const clean = sanitizeForFirestore(item, depth + 1);
      if (clean !== undefined) out.push(clean);
    }
    return out;
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    const out: Record<string, unknown> = {};
    for (const [k, v] of entries) {
      if (!k || k.startsWith('__')) continue;
      const clean = sanitizeForFirestore(v, depth + 1);
      if (clean !== undefined) {
        out[k] = clean;
      }
    }
    return out;
  }
  return undefined;
}

function clampString(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.length > maxLen ? val.slice(0, maxLen) : val;
}

function getEntityTitle(entityType: CloudEntityType, item: Record<string, unknown>): string {
  const raw =
    item.title ||
    item.label ||
    item.summary ||
    item.userGoal ||
    item.fileName ||
    (entityType === 'storyboardScene' ? `Scene ${String(item.sceneNumber ?? '')}` : '') ||
    entityType;
  return clampString(String(raw || entityType), MAX_TITLE_LEN);
}

function getEntityTimestamp(item: Record<string, unknown>): string {
  const candidates = [item.updatedAt, item.uploadedAt, item.capturedAt, item.createdAt];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim().length > 0) {
      return clampString(c.trim(), 64);
    }
  }
  return '1970-01-01T00:00:00.000Z';
}

function computeEntityFingerprint(item: Record<string, unknown>): string {
  try {
    return JSON.stringify(sanitizeForFirestore(item));
  } catch {
    return getEntityTimestamp(item);
  }
}

export interface CloudWorkspaceProfileMeta {
  exists: boolean;
  revision: number;
  lastWriterDeviceId?: string;
  settings?: Partial<UserSettings>;
  uiState?: StudioUiState;
  migratedAt?: string;
}

export interface LoadedCloudWorkspace {
  profile: CloudWorkspaceProfileMeta;
  store: Partial<StudioStore>;
  knownIdsByCollection: Record<CloudCollectionName, Set<string>>;
  fingerprints: Map<string, string>;
  totalDocs: number;
}

export async function loadUserCloudWorkspace(uid: string): Promise<LoadedCloudWorkspace> {
  const safeUid = sanitizeFirestoreId(uid);
  const profilePath = `users/${safeUid}`;
  let profile: CloudWorkspaceProfileMeta = { exists: false, revision: 0 };

  try {
    const profileSnap = await getDoc(doc(db, 'users', safeUid));
    if (profileSnap.exists()) {
      const data = profileSnap.data();
      profile = {
        exists: true,
        revision: typeof data.revision === 'number' ? data.revision : 1,
        lastWriterDeviceId:
          typeof data.lastWriterDeviceId === 'string' ? data.lastWriterDeviceId : undefined,
        settings:
          data.settings && typeof data.settings === 'object'
            ? (data.settings as Partial<UserSettings>)
            : undefined,
        uiState:
          data.uiState && typeof data.uiState === 'object'
            ? (data.uiState as StudioUiState)
            : undefined,
        migratedAt: typeof data.migratedAt === 'string' ? data.migratedAt : undefined,
      };
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, profilePath);
  }

  const knownIdsByCollection = {} as Record<CloudCollectionName, Set<string>>;
  const fingerprints = new Map<string, string>();
  const partialStore: Partial<StudioStore> = {};
  let totalDocs = 0;

  if (profile.settings) {
    partialStore.settings = profile.settings as UserSettings;
  }
  if (profile.uiState) {
    partialStore.uiState = profile.uiState;
  }

  if (!profile.exists) {
    for (const spec of CLOUD_COLLECTION_SPECS) {
      knownIdsByCollection[spec.collectionName] = new Set<string>();
    }
    return { profile, store: partialStore, knownIdsByCollection, fingerprints, totalDocs: 0 };
  }

  await Promise.all(
    CLOUD_COLLECTION_SPECS.map(async (spec) => {
      const colPath = `users/${safeUid}/${spec.collectionName}`;
      const idSet = new Set<string>();
      knownIdsByCollection[spec.collectionName] = idSet;
      try {
        const q = query(
          collection(db, 'users', safeUid, spec.collectionName),
          where('ownerId', '==', safeUid),
          limit(spec.maxDocs)
        );
        const snap = await getDocs(q);
        const items: Record<string, unknown>[] = [];
        snap.forEach((docSnap) => {
          const data = docSnap.data();
          const payload =
            data.payload && typeof data.payload === 'object'
              ? ({ ...(data.payload as Record<string, unknown>) } as Record<string, unknown>)
              : null;
          if (!payload) return;
          if (!payload.id) payload.id = docSnap.id;
          idSet.add(docSnap.id);
          fingerprints.set(`${spec.collectionName}/${docSnap.id}`, computeEntityFingerprint(payload));
          items.push(payload);
          totalDocs++;
        });
        items.sort((a, b) => getEntityTimestamp(b).localeCompare(getEntityTimestamp(a)));
        (partialStore as Record<string, unknown>)[spec.storeKey] = items;
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, colPath);
      }
    })
  );

  return {
    profile,
    store: partialStore,
    knownIdsByCollection,
    fingerprints,
    totalDocs,
  };
}

export async function ensureUserWorkspaceProfile(params: {
  user: User;
  settings: UserSettings;
  uiState?: StudioUiState;
  deviceId: string;
  initialRevision: number;
  migratedAt?: string;
}): Promise<boolean> {
  const safeUid = sanitizeFirestoreId(params.user.uid);
  const profileRef = doc(db, 'users', safeUid);
  const profilePath = `users/${safeUid}`;

  const existing = await getDoc(profileRef).catch((err) => {
    handleFirestoreError(err, OperationType.GET, profilePath);
  });

  const cleanSettings = (sanitizeForFirestore(params.settings) as Record<string, unknown>) || {};
  const cleanUiState = params.uiState
    ? ((sanitizeForFirestore(params.uiState) as Record<string, unknown>) || {})
    : undefined;

  if (!existing.exists()) {
    const newDoc: Record<string, unknown> = {
      uid: safeUid,
      workspaceVersion: WORKSPACE_SCHEMA_VERSION,
      revision: Math.max(1, Math.floor(params.initialRevision || 1)),
      lastWriterDeviceId: sanitizeFirestoreId(params.deviceId),
      settings: cleanSettings,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (params.user.email) newDoc.email = clampString(params.user.email, 320);
    if (params.user.displayName) newDoc.displayName = clampString(params.user.displayName, 200);
    if (params.user.photoURL) newDoc.photoURL = clampString(params.user.photoURL, 2048);
    if (cleanUiState) newDoc.uiState = cleanUiState;
    if (params.migratedAt) newDoc.migratedAt = clampString(params.migratedAt, 64);

    try {
      await setDoc(profileRef, newDoc);
      return true;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, profilePath);
    }
  }
  return false;
}

export interface SyncDiffResult {
  writtenCount: number;
  deletedCount: number;
  archivedDeletedCount: number;
  revision: number;
  profileUpdated: boolean;
  remoteConflictRevision?: number;
}

export async function checkRemoteWorkspaceRevision(
  uid: string
): Promise<{ exists: boolean; revision: number; lastWriterDeviceId?: string }> {
  const safeUid = sanitizeFirestoreId(uid);
  const path = `users/${safeUid}`;
  try {
    const snap = await getDoc(doc(db, 'users', safeUid));
    if (!snap.exists()) return { exists: false, revision: 0 };
    const data = snap.data();
    return {
      exists: true,
      revision: typeof data.revision === 'number' ? data.revision : 1,
      lastWriterDeviceId:
        typeof data.lastWriterDeviceId === 'string' ? data.lastWriterDeviceId : undefined,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

/**
 * Quota-efficient diff sync: computes entity fingerprints and writes ONLY created,
 * changed, or deleted records in Firestore batches, plus updates users/{uid}.revision
 * once per sync cycle so other signed-in devices pick up changes via 1 listener.
 */
export async function syncStoreDiffToFirestore(params: {
  user: User;
  store: StudioStore;
  deviceId: string;
  currentRevision: number;
  knownIdsByCollection: Record<CloudCollectionName, Set<string>>;
  fingerprints: Map<string, string>;
  lastSettingsFingerprint: { current: string };
  allowDeletes?: boolean;
  migratedAt?: string;
  checkRemoteRevision?: boolean;
  previousSnapshots?: Map<string, Record<string, unknown>>;
}): Promise<SyncDiffResult> {
  const safeUid = sanitizeFirestoreId(params.user.uid);
  const safeDeviceId = sanitizeFirestoreId(params.deviceId);
  const allowDeletes = params.allowDeletes !== false;

  // Prevent an older device from silently overwriting newer cloud data
  if (params.checkRemoteRevision && params.currentRevision > 0) {
    const remote = await checkRemoteWorkspaceRevision(safeUid);
    if (
      remote.exists &&
      remote.revision > params.currentRevision &&
      remote.lastWriterDeviceId &&
      remote.lastWriterDeviceId !== safeDeviceId
    ) {
      return {
        writtenCount: 0,
        deletedCount: 0,
        archivedDeletedCount: 0,
        revision: remote.revision,
        profileUpdated: false,
        remoteConflictRevision: remote.revision,
      };
    }
  }

  // Ensure parent doc exists BEFORE subcollection writes (Master Gate invariant)
  const createdProfile = await ensureUserWorkspaceProfile({
    user: params.user,
    settings: params.store.settings,
    uiState: params.store.uiState,
    deviceId: safeDeviceId,
    initialRevision: Math.max(1, params.currentRevision || 1),
    migratedAt: params.migratedAt,
  });

  type PendingOp =
    | { kind: 'create'; col: CloudCollectionName; id: string; data: Record<string, unknown>; fp: string }
    | { kind: 'update'; col: CloudCollectionName; id: string; data: Record<string, unknown>; fp: string }
    | { kind: 'delete'; col: CloudCollectionName; id: string };

  const ops: PendingOp[] = [];

  for (const spec of CLOUD_COLLECTION_SPECS) {
    const rawList = params.store[spec.storeKey];
    const items = Array.isArray(rawList) ? (rawList as unknown as Record<string, unknown>[]) : [];
    const knownSet = params.knownIdsByCollection[spec.collectionName] ?? new Set<string>();
    params.knownIdsByCollection[spec.collectionName] = knownSet;

    const currentIds = new Set<string>();

    for (const rawItem of items.slice(0, spec.maxDocs)) {
      if (!rawItem || typeof rawItem !== 'object') continue;
      const rawId = typeof rawItem.id === 'string' ? rawItem.id : '';
      if (!rawId) continue;
      const docId = sanitizeFirestoreId(rawId);
      currentIds.add(docId);

      const fpKey = `${spec.collectionName}/${docId}`;
      const cleanPayload = (sanitizeForFirestore(rawItem) as Record<string, unknown>) || {};
      cleanPayload.id = rawId;
      const fp = JSON.stringify(cleanPayload);

      if (params.fingerprints.get(fpKey) === fp && knownSet.has(docId)) {
        continue; // Unchanged — skip write to conserve Firestore quota
      }

      const title = getEntityTitle(spec.entityType, cleanPayload);
      const clientUpdatedAt = getEntityTimestamp(cleanPayload);
      const projectId =
        typeof cleanPayload.projectId === 'string' && cleanPayload.projectId.trim()
          ? clampString(cleanPayload.projectId.trim(), MAX_ID_LEN)
          : undefined;
      const archivedAt =
        typeof cleanPayload.archivedAt === 'string' && cleanPayload.archivedAt.trim()
          ? clampString(cleanPayload.archivedAt.trim(), 64)
          : undefined;

      if (knownSet.has(docId)) {
        const updateData: Record<string, unknown> = {
          title,
          clientUpdatedAt,
          payload: cleanPayload,
          updatedAt: serverTimestamp(),
        };
        if (projectId !== undefined) updateData.projectId = projectId;
        if (archivedAt !== undefined) updateData.archivedAt = archivedAt;
        ops.push({ kind: 'update', col: spec.collectionName, id: docId, data: updateData, fp });
      } else {
        const createData: Record<string, unknown> = {
          ownerId: safeUid,
          entityId: docId,
          entityType: spec.entityType,
          title,
          clientUpdatedAt,
          payload: cleanPayload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (projectId !== undefined) createData.projectId = projectId;
        if (archivedAt !== undefined) createData.archivedAt = archivedAt;
        ops.push({ kind: 'create', col: spec.collectionName, id: docId, data: createData, fp });
      }
    }

    if (allowDeletes) {
      for (const oldId of Array.from(knownSet)) {
        if (!currentIds.has(oldId)) {
          ops.push({ kind: 'delete', col: spec.collectionName, id: oldId });
        }
      }
    }
  }

  const cleanSettings = (sanitizeForFirestore(params.store.settings) as Record<string, unknown>) || {};
  const cleanUiState = params.store.uiState
    ? ((sanitizeForFirestore(params.store.uiState) as Record<string, unknown>) || {})
    : undefined;
  const settingsFp = JSON.stringify({ settings: cleanSettings, uiState: cleanUiState ?? null });
  const settingsChanged = settingsFp !== params.lastSettingsFingerprint.current;

  if (ops.length === 0 && !settingsChanged && !createdProfile) {
    return {
      writtenCount: 0,
      deletedCount: 0,
      archivedDeletedCount: 0,
      revision: params.currentRevision,
      profileUpdated: false,
    };
  }

  let writtenCount = 0;
  let deletedCount = 0;
  let archivedDeletedCount = 0;

  const RECOVERABLE_COLLECTIONS = new Set<CloudCollectionName>([
    'projects',
    'scripts',
    'storyboardScenes',
    'thumbnailConcepts',
    'references',
    'notes',
    'conversations',
  ]);

  for (let i = 0; i < ops.length; i += MAX_BATCH_OPS) {
    const slice = ops.slice(i, i + MAX_BATCH_OPS);
    const batch = writeBatch(db);
    for (const op of slice) {
      const ref = doc(db, 'users', safeUid, op.col, op.id);
      if (op.kind === 'create') {
        batch.set(ref, op.data);
      } else if (op.kind === 'update') {
        batch.update(ref, op.data);
      } else {
        batch.delete(ref);
      }
    }
    try {
      await batch.commit();
    } catch (err) {
      // Fallback per-doc commit if a stale update targets a doc deleted on another device
      const firstOp = slice[0];
      const msg = err instanceof Error ? err.message : String(err);
      if (/not[-_\s]?found/i.test(msg)) {
        for (const op of slice) {
          const ref = doc(db, 'users', safeUid, op.col, op.id);
          const path = `users/${safeUid}/${op.col}/${op.id}`;
          try {
            if (op.kind === 'delete') {
              await deleteDoc(ref);
            } else if (op.kind === 'create') {
              await setDoc(ref, op.data);
            } else {
              await updateDoc(ref, op.data).catch(async () => {
                // Document was removed remotely — recreate cleanly
                const spec = CLOUD_COLLECTION_SPECS.find((s) => s.collectionName === op.col);
                if (!spec) return;
                await setDoc(ref, {
                  ...op.data,
                  ownerId: safeUid,
                  entityId: op.id,
                  entityType: spec.entityType,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
              });
            }
          } catch (innerErr) {
            handleFirestoreError(innerErr, OperationType.WRITE, path);
          }
        }
      } else {
        handleFirestoreError(
          err,
          OperationType.WRITE,
          firstOp ? `users/${safeUid}/${firstOp.col}/${firstOp.id}` : `users/${safeUid}`
        );
      }
    }

    for (const op of slice) {
      const fpKey = `${op.col}/${op.id}`;
      if (op.kind === 'delete') {
        const prevSnapshot = params.previousSnapshots?.get(fpKey);
        if (prevSnapshot && RECOVERABLE_COLLECTIONS.has(op.col)) {
          const deletedAt = new Date().toISOString();
          const trashId = sanitizeFirestoreId(`del_${op.col}_${op.id}_${Date.now().toString(36)}`);
          const spec = CLOUD_COLLECTION_SPECS.find((s) => s.collectionName === op.col);
          const trashTitle = spec ? getEntityTitle(spec.entityType, prevSnapshot) : op.id;
          try {
            await setDoc(doc(db, 'users', safeUid, 'deletedItems', trashId), {
              ownerId: safeUid,
              entityId: trashId,
              entityType: 'deletedItem',
              title: clampString(trashTitle, MAX_TITLE_LEN),
              clientUpdatedAt: deletedAt,
              payload: {
                id: trashId,
                sourceCollection: op.col,
                originalId: typeof prevSnapshot.id === 'string' ? prevSnapshot.id : op.id,
                title: clampString(trashTitle, MAX_TITLE_LEN),
                deletedAt,
                deletedByDeviceId: safeDeviceId,
                snapshot: sanitizeForFirestore(prevSnapshot) || {},
              },
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            archivedDeletedCount++;
          } catch {
            // Non-blocking: deletion already succeeded; never fail sync on trash backup
          }
        }
        params.knownIdsByCollection[op.col].delete(op.id);
        params.fingerprints.delete(fpKey);
        params.previousSnapshots?.delete(fpKey);
        deletedCount++;
      } else {
        params.knownIdsByCollection[op.col].add(op.id);
        params.fingerprints.set(fpKey, op.fp);
        if (op.data.payload && typeof op.data.payload === 'object') {
          params.previousSnapshots?.set(fpKey, op.data.payload as Record<string, unknown>);
        }
        writtenCount++;
      }
    }
  }

  const nextRevision = Math.max(1, Math.floor(params.currentRevision || 0) + 1);
  const profilePatch: Record<string, unknown> = {
    revision: nextRevision,
    lastWriterDeviceId: safeDeviceId,
    updatedAt: serverTimestamp(),
  };
  if (settingsChanged) {
    profilePatch.settings = cleanSettings;
    if (cleanUiState) profilePatch.uiState = cleanUiState;
  }
  if (params.user.email) profilePatch.email = clampString(params.user.email, 320);
  if (params.user.displayName) profilePatch.displayName = clampString(params.user.displayName, 200);
  if (params.user.photoURL) profilePatch.photoURL = clampString(params.user.photoURL, 2048);
  if (params.migratedAt) profilePatch.migratedAt = clampString(params.migratedAt, 64);

  try {
    await updateDoc(doc(db, 'users', safeUid), profilePatch);
    params.lastSettingsFingerprint.current = settingsFp;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${safeUid}`);
  }

  return {
    writtenCount,
    deletedCount,
    archivedDeletedCount,
    revision: nextRevision,
    profileUpdated: true,
  };
}

function mergeByIdAndTimestamp<T extends { id: string }>(
  localList: T[] = [],
  cloudList: T[] = [],
  preferLocalOnTie: boolean
): T[] {
  const map = new Map<string, T>();
  for (const item of cloudList) {
    if (item && item.id) map.set(item.id, item);
  }
  for (const localItem of localList) {
    if (!localItem || !localItem.id) continue;
    const cloudItem = map.get(localItem.id);
    if (!cloudItem) {
      map.set(localItem.id, localItem);
      continue;
    }
    const lt = getEntityTimestamp(localItem as unknown as Record<string, unknown>);
    const ct = getEntityTimestamp(cloudItem as unknown as Record<string, unknown>);
    if (lt > ct || (lt === ct && preferLocalOnTie)) {
      map.set(localItem.id, localItem);
    }
  }
  return Array.from(map.values()).sort((a, b) =>
    getEntityTimestamp(b as unknown as Record<string, unknown>).localeCompare(
      getEntityTimestamp(a as unknown as Record<string, unknown>)
    )
  );
}

function mergeConversations(
  localConvs: Conversation[] = [],
  cloudConvs: Conversation[] = [],
  preferLocalOnTie: boolean
): Conversation[] {
  const map = new Map<string, Conversation>();
  for (const c of cloudConvs) {
    if (c && c.id) map.set(c.id, c);
  }
  for (const lc of localConvs) {
    if (!lc || !lc.id) continue;
    const cc = map.get(lc.id);
    if (!cc) {
      map.set(lc.id, lc);
      continue;
    }
    // Additive message deduplication by message ID preserving chronological order
    const msgMap = new Map(cc.messages.map((m) => [m.id, m]));
    for (const lm of lc.messages) {
      if (!msgMap.has(lm.id)) {
        msgMap.set(lm.id, lm);
      }
    }
    const mergedMessages = Array.from(msgMap.values()).sort((a, b) =>
      (a.createdAt || '').localeCompare(b.createdAt || '')
    );
    const localNewer = lc.updatedAt > cc.updatedAt || (lc.updatedAt === cc.updatedAt && preferLocalOnTie);
    map.set(lc.id, {
      ...(localNewer ? lc : cc),
      messages: mergedMessages,
      updatedAt: lc.updatedAt > cc.updatedAt ? lc.updatedAt : cc.updatedAt,
    });
  }
  return Array.from(map.values()).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
}

/**
 * Safely merges local workspace data with the authenticated user's cloud workspace
 * without duplicating records or silently overwriting newer changes.
 */
export function mergeLocalAndCloudWorkspace(params: {
  localStore: StudioStore;
  cloudStore: Partial<StudioStore>;
  cloudHasData: boolean;
  preferLocalOnTie: boolean;
}): { mergedStore: StudioStore; localOnlyCount: number } {
  const { localStore, cloudStore, cloudHasData, preferLocalOnTie } = params;

  if (!cloudHasData) {
    const localCount =
      localStore.projects.length +
      localStore.scripts.length +
      localStore.references.length +
      localStore.conversations.length +
      localStore.notes.length +
      localStore.storyboardScenes.length +
      localStore.thumbnailConcepts.length;
    return { mergedStore: localStore, localOnlyCount: localCount };
  }

  let localOnlyCount = 0;
  const countLocalOnly = <T extends { id: string }>(l: T[] = [], c: T[] = []) => {
    const cIds = new Set(c.map((x) => x.id));
    for (const item of l) {
      if (item?.id && !cIds.has(item.id)) localOnlyCount++;
    }
  };

  countLocalOnly(localStore.projects, cloudStore.projects);
  countLocalOnly(localStore.scripts, cloudStore.scripts);
  countLocalOnly(localStore.references, cloudStore.references);
  countLocalOnly(localStore.conversations, cloudStore.conversations);
  countLocalOnly(localStore.notes, cloudStore.notes);
  countLocalOnly(localStore.storyboardScenes, cloudStore.storyboardScenes);
  countLocalOnly(localStore.thumbnailConcepts, cloudStore.thumbnailConcepts);

  const mergedStore: StudioStore = {
    ...localStore,
    projects: mergeByIdAndTimestamp<Project>(localStore.projects, cloudStore.projects, preferLocalOnTie),
    scripts: mergeByIdAndTimestamp<Script>(localStore.scripts, cloudStore.scripts, preferLocalOnTie),
    scriptVersions: mergeByIdAndTimestamp<ScriptVersion>(
      localStore.scriptVersions,
      cloudStore.scriptVersions,
      preferLocalOnTie
    ),
    storyboardScenes: mergeByIdAndTimestamp<StoryboardScene>(
      localStore.storyboardScenes,
      cloudStore.storyboardScenes,
      preferLocalOnTie
    ),
    storyboardVersions: mergeByIdAndTimestamp<StoryboardVersion>(
      localStore.storyboardVersions,
      cloudStore.storyboardVersions,
      preferLocalOnTie
    ),
    thumbnailConcepts: mergeByIdAndTimestamp<ThumbnailConcept>(
      localStore.thumbnailConcepts,
      cloudStore.thumbnailConcepts,
      preferLocalOnTie
    ),
    references: mergeByIdAndTimestamp<ReferenceItem>(
      localStore.references,
      cloudStore.references,
      preferLocalOnTie
    ),
    notes: mergeByIdAndTimestamp<QuickNote>(localStore.notes, cloudStore.notes, preferLocalOnTie),
    conversations: mergeConversations(
      localStore.conversations,
      cloudStore.conversations,
      preferLocalOnTie
    ),
    youtubeSnapshots: mergeByIdAndTimestamp<YouTubeAnalyticsSnapshot>(
      localStore.youtubeSnapshots,
      cloudStore.youtubeSnapshots,
      preferLocalOnTie
    ),
    fileAssets: mergeByIdAndTimestamp<WorkspaceFileAsset>(
      localStore.fileAssets,
      cloudStore.fileAssets,
      preferLocalOnTie
    ),
    notifications: mergeByIdAndTimestamp<StudioNotification>(
      localStore.notifications,
      cloudStore.notifications,
      preferLocalOnTie
    ),
    orchestrationRuns: mergeByIdAndTimestamp<OrchestrationRun>(
      localStore.orchestrationRuns,
      cloudStore.orchestrationRuns,
      preferLocalOnTie
    ),
    settings: cloudStore.settings
      ? preferLocalOnTie
        ? { ...cloudStore.settings, ...localStore.settings }
        : { ...localStore.settings, ...cloudStore.settings }
      : localStore.settings,
    uiState: cloudStore.uiState
      ? { ...(localStore.uiState || {}), ...cloudStore.uiState }
      : localStore.uiState,
  };

  return { mergedStore, localOnlyCount };
}

/**
 * Single lightweight real-time listener on users/{uid} (1 read unit per remote sync).
 * Fires when another device increments revision with a different deviceId.
 */
export function subscribeToWorkspaceRevision(
  uid: string,
  localDeviceId: string,
  onRemoteUpdate: (remoteRevision: number) => void,
  onError: (err: unknown) => void
): Unsubscribe {
  const safeUid = sanitizeFirestoreId(uid);
  const safeLocalDev = sanitizeFirestoreId(localDeviceId);
  const path = `users/${safeUid}`;
  return onSnapshot(
    doc(db, 'users', safeUid),
    (snap) => {
      if (!snap.exists()) return;
      const data = snap.data();
      const rev = typeof data.revision === 'number' ? data.revision : 0;
      const writer = typeof data.lastWriterDeviceId === 'string' ? data.lastWriterDeviceId : '';
      if (rev > 0 && writer && writer !== safeLocalDev) {
        onRemoteUpdate(rev);
      }
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (wrapped) {
        onError(wrapped);
      }
    }
  );
}

// -----------------------------------------------------------------------------
// Soft-Delete Recovery Vault (users/{uid}/deletedItems)
// -----------------------------------------------------------------------------

export interface DeletedCloudItemRecord {
  id: string;
  sourceCollection: CloudCollectionName;
  originalId: string;
  title: string;
  deletedAt: string;
  deletedByDeviceId?: string;
  snapshot: Record<string, unknown>;
}

export async function loadDeletedCloudItems(uid: string): Promise<DeletedCloudItemRecord[]> {
  if (!uid) return [];
  const safeUid = sanitizeFirestoreId(uid);
  const path = `users/${safeUid}/deletedItems`;
  try {
    const q = query(
      collection(db, 'users', safeUid, 'deletedItems'),
      where('ownerId', '==', safeUid),
      limit(60)
    );
    const snap = await getDocs(q);
    const items: DeletedCloudItemRecord[] = [];
    snap.forEach((docSnap) => {
      const data = docSnap.data();
      const payload = data.payload as Partial<DeletedCloudItemRecord> | undefined;
      if (!payload || !payload.sourceCollection || !payload.snapshot) return;
      items.push({
        id: docSnap.id,
        sourceCollection: payload.sourceCollection,
        originalId: payload.originalId || docSnap.id,
        title: String(payload.title || data.title || payload.originalId || 'Untitled item'),
        deletedAt: String(payload.deletedAt || data.clientUpdatedAt || ''),
        deletedByDeviceId: payload.deletedByDeviceId,
        snapshot: payload.snapshot,
      });
    });
    return items.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function removeDeletedCloudItem(uid: string, deletedId: string): Promise<void> {
  if (!uid || !deletedId) return;
  const safeUid = sanitizeFirestoreId(uid);
  const safeId = sanitizeFirestoreId(deletedId);
  const path = `users/${safeUid}/deletedItems/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', safeUid, 'deletedItems', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// Durable Firebase Storage Upload / Delete (users/{uid}/media/{assetId}_{name})
// -----------------------------------------------------------------------------

export const MAX_FIREBASE_STORAGE_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MiB (matches storage.rules)

export type FirebaseStorageUploadResult =
  | {
      ok: true;
      downloadUrl: string;
      storagePath: string;
    }
  | {
      ok: false;
      code: string;
      reason: string;
      retryable: boolean;
      bucketUnavailable: boolean;
    };

export async function tryUploadMediaToFirebaseStorage(
  _uid: string,
  _file: Blob & { name?: string },
  _assetId: string,
  _options?: { fileName?: string; mimeType?: string; projectId?: string }
): Promise<FirebaseStorageUploadResult> {
  // Spark-plan mode: Do NOT attempt binary uploads to Firebase Storage.
  // Actual uploaded file contents remain in per-user local IndexedDB; only metadata syncs via Firestore.
  return {
    ok: false,
    code: 'storage/spark-plan-disabled',
    reason: 'Firebase Storage is disabled (Spark plan). File content is saved locally in IndexedDB; metadata syncs via Cloud Firestore.',
    retryable: false,
    bucketUnavailable: true,
  };
}

export async function deleteMediaFromFirebaseStorage(_storagePath: string): Promise<boolean> {
  return false;
}

// -----------------------------------------------------------------------------
// President AI Editor Cloud Session Sync (Redacted, User-Scoped)
// Never uploads API keys, .env files, tokens, or server credentialStatus.
// -----------------------------------------------------------------------------

const SENSITIVE_EDITOR_PATH_RE =
  /(^|\/)(\.env(\..*)?|.*\.pem|.*\.key|.*\.p12|.*secret.*|.*credentials.*|firebase-applet-config\.json)$/i;

export function isSensitiveEditorFilePath(filePath: string): boolean {
  return SENSITIVE_EDITOR_PATH_RE.test(String(filePath || '').trim());
}

export function redactSensitiveEditorText(input: string): string {
  if (!input) return '';
  return String(input)
    .replace(
      /\b(AIza[0-9A-Za-z\-_]{20,}|sk-[A-Za-z0-9\-_]{16,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|AQ\.[A-Za-z0-9\-_]{20,}|ya29\.[0-9A-Za-z\-_]{20,})\b/g,
      '[REDACTED]'
    )
    .replace(
      /(president_api_key|GEMINI_API_KEY|GOOGLE_CLIENT_SECRET|OAUTH_SESSION_SECRET|PRIVATE_KEY|API_SECRET)\s*[:=]\s*['"]?[^\s'"\n]{6,}['"]?/gi,
      '$1=[REDACTED]'
    );
}

export interface CloudEditorSessionData {
  id: string;
  messages: EditorChatMessage[];
  changes: EditorTrackedChange[];
  agentMode: EditorAgentMode;
  activeFilePath?: string | null;
  lastSavedAt: string;
  updatedAt: string;
  lastWriterDeviceId: string;
}

const MAX_EDITOR_MESSAGES_CLOUD = 60;
const MAX_EDITOR_CHANGES_CLOUD = 60;
const MAX_EDITOR_SNIPPET_LEN = 12_000; // Keep total session doc safely under Firestore's 1 MiB limit

export function sanitizeEditorSessionForCloud(input: {
  messages: EditorChatMessage[];
  changes: EditorTrackedChange[];
  agentMode: EditorAgentMode;
  activeFilePath?: string | null;
  lastSavedAt?: string;
  deviceId: string;
  sessionId?: string;
}): CloudEditorSessionData {
  const now = new Date().toISOString();
  const cleanMessages: EditorChatMessage[] = (input.messages || [])
    .slice(-MAX_EDITOR_MESSAGES_CLOUD)
    .filter((m) => m && m.id)
    .map((m) => ({
      id: sanitizeFirestoreId(m.id),
      role: m.role === 'user' ? 'user' : 'assistant',
      content: clampString(redactSensitiveEditorText(m.content || ''), 24_000),
      createdAt: clampString(m.createdAt || now, 64),
      ...(m.isError ? { isError: true } : {}),
      ...(m.mode ? { mode: m.mode } : {}),
      ...(typeof m.progress === 'number' ? { progress: m.progress } : {}),
      ...(typeof m.buildPassed === 'boolean' ? { buildPassed: m.buildPassed } : {}),
      ...(Array.isArray(m.modifiedFiles)
        ? { modifiedFiles: m.modifiedFiles.filter((p) => !isSensitiveEditorFilePath(p)).slice(0, 30) }
        : {}),
      ...(Array.isArray(m.inspectedFiles)
        ? { inspectedFiles: m.inspectedFiles.filter((p) => !isSensitiveEditorFilePath(p)).slice(0, 40) }
        : {}),
      ...(Array.isArray(m.referenceTitles) ? { referenceTitles: m.referenceTitles.slice(0, 20) } : {}),
      ...(Array.isArray(m.attachmentNames) ? { attachmentNames: m.attachmentNames.slice(0, 20) } : {}),
    }));

  const cleanChanges: EditorTrackedChange[] = (input.changes || [])
    .slice(-MAX_EDITOR_CHANGES_CLOUD)
    .filter((c) => c && c.id)
    .map((c) => {
      const sensitive = isSensitiveEditorFilePath(c.path);
      return {
        id: sanitizeFirestoreId(c.id),
        path: clampString(c.path || '', 260),
        status: c.status === 'added' || c.status === 'deleted' ? c.status : 'modified',
        actor: c.actor === 'user' ? 'user' : 'ryuichi',
        summary: clampString(redactSensitiveEditorText(c.summary || ''), 500),
        timestamp: clampString(c.timestamp || now, 64),
        ...(c.rolledBack ? { rolledBack: true } : {}),
        // Omit file contents for sensitive paths; bound snippets for safe files
        ...(!sensitive && typeof c.previousContent === 'string'
          ? {
              previousContent: clampString(
                redactSensitiveEditorText(c.previousContent),
                MAX_EDITOR_SNIPPET_LEN
              ),
            }
          : {}),
        ...(!sensitive && typeof c.newContent === 'string'
          ? {
              newContent: clampString(
                redactSensitiveEditorText(c.newContent),
                MAX_EDITOR_SNIPPET_LEN
              ),
            }
          : {}),
      };
    });

  return {
    id: sanitizeFirestoreId(input.sessionId || 'primary'),
    messages: cleanMessages,
    changes: cleanChanges,
    agentMode: input.agentMode === 'execution' ? 'execution' : 'advisor',
    activeFilePath:
      input.activeFilePath && !isSensitiveEditorFilePath(input.activeFilePath)
        ? clampString(input.activeFilePath, 260)
        : null,
    lastSavedAt: clampString(input.lastSavedAt || now, 64),
    updatedAt: now,
    lastWriterDeviceId: sanitizeFirestoreId(input.deviceId),
  };
}

export function mergeEditorSessions(
  local: { messages: EditorChatMessage[]; changes: EditorTrackedChange[]; lastSavedAt?: string },
  cloud: CloudEditorSessionData
): { messages: EditorChatMessage[]; changes: EditorTrackedChange[]; lastSavedAt: string } {
  const msgMap = new Map<string, EditorChatMessage>();
  for (const m of cloud.messages || []) {
    if (m?.id) msgMap.set(m.id, m);
  }
  for (const m of local.messages || []) {
    if (m?.id && !msgMap.has(m.id)) {
      msgMap.set(m.id, m);
    }
  }
  const messages = Array.from(msgMap.values())
    .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''))
    .slice(-80);

  const chgMap = new Map<string, EditorTrackedChange>();
  for (const c of cloud.changes || []) {
    if (c?.id) chgMap.set(c.id, c);
  }
  for (const c of local.changes || []) {
    if (c?.id) {
      const existing = chgMap.get(c.id);
      if (!existing || (c.rolledBack && !existing.rolledBack)) {
        chgMap.set(c.id, c);
      }
    }
  }
  const changes = Array.from(chgMap.values())
    .sort((a, b) => (a.timestamp || '').localeCompare(b.timestamp || ''))
    .slice(-100);

  const lastSavedAt =
    (local.lastSavedAt || '') > (cloud.lastSavedAt || '')
      ? local.lastSavedAt || cloud.lastSavedAt
      : cloud.lastSavedAt || local.lastSavedAt || new Date().toISOString();

  return { messages, changes, lastSavedAt };
}

export async function loadEditorSessionFromCloud(
  uid: string,
  sessionId = 'primary'
): Promise<CloudEditorSessionData | null> {
  if (!uid) return null;
  const safeUid = sanitizeFirestoreId(uid);
  const safeSessionId = sanitizeFirestoreId(sessionId);
  const path = `users/${safeUid}/editorSessions/${safeSessionId}`;
  try {
    const snap = await getDoc(doc(db, 'users', safeUid, 'editorSessions', safeSessionId));
    if (!snap.exists()) return null;
    const data = snap.data();
    const payload = data.payload as Partial<CloudEditorSessionData> | undefined;
    if (!payload) return null;
    return {
      id: safeSessionId,
      messages: Array.isArray(payload.messages) ? payload.messages : [],
      changes: Array.isArray(payload.changes) ? payload.changes : [],
      agentMode: payload.agentMode === 'execution' ? 'execution' : 'advisor',
      activeFilePath: typeof payload.activeFilePath === 'string' ? payload.activeFilePath : null,
      lastSavedAt: String(payload.lastSavedAt || data.clientUpdatedAt || new Date().toISOString()),
      updatedAt: String(payload.updatedAt || data.clientUpdatedAt || new Date().toISOString()),
      lastWriterDeviceId: String(payload.lastWriterDeviceId || ''),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function saveEditorSessionToCloud(params: {
  user: User;
  messages: EditorChatMessage[];
  changes: EditorTrackedChange[];
  agentMode: EditorAgentMode;
  activeFilePath?: string | null;
  lastSavedAt?: string;
  deviceId: string;
  settingsFallback?: UserSettings;
  sessionId?: string;
}): Promise<CloudEditorSessionData> {
  const safeUid = sanitizeFirestoreId(params.user.uid);
  const safeSessionId = sanitizeFirestoreId(params.sessionId || 'primary');
  const path = `users/${safeUid}/editorSessions/${safeSessionId}`;

  // Guarantee root owner profile exists (Master Gate invariant)
  if (params.settingsFallback) {
    await ensureUserWorkspaceProfile({
      user: params.user,
      settings: params.settingsFallback,
      deviceId: params.deviceId,
      initialRevision: 1,
    });
  }

  const sanitized = sanitizeEditorSessionForCloud({
    messages: params.messages,
    changes: params.changes,
    agentMode: params.agentMode,
    activeFilePath: params.activeFilePath,
    lastSavedAt: params.lastSavedAt,
    deviceId: params.deviceId,
    sessionId: safeSessionId,
  });

  const cleanPayload = (sanitizeForFirestore(sanitized) as Record<string, unknown>) || {};
  const title = `President AI Session (${sanitized.messages.length} msg · ${sanitized.changes.length} changes)`;
  const docRef = doc(db, 'users', safeUid, 'editorSessions', safeSessionId);

  try {
    const existing = await getDoc(docRef);
    if (existing.exists()) {
      await updateDoc(docRef, {
        title: clampString(title, MAX_TITLE_LEN),
        clientUpdatedAt: sanitized.updatedAt,
        payload: cleanPayload,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(docRef, {
        ownerId: safeUid,
        entityId: safeSessionId,
        entityType: 'editorSession',
        title: clampString(title, MAX_TITLE_LEN),
        clientUpdatedAt: sanitized.updatedAt,
        payload: cleanPayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return sanitized;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}
