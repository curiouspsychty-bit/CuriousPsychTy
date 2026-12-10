import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { createInitialStudioStore } from '../src/data/initialStore.ts';
import type {
  AiAgentRole,
  ApprovalRequest,
  AuditLogEntry,
  Conversation,
  OrchestrationRun,
  StudioStore,
  WorkspaceFileAsset,
  YouTubeAnalyticsSnapshot,
} from '../src/types/studio.ts';
import {
  DATA_DIR,
  GENERATED_DIR,
  UPLOADS_DIR,
  ensureMediaDirSafe,
  ensureStorageDirs,
} from './aiService.ts';
import { taskManager } from './taskManager.ts';

export const STORE_PATH = path.resolve(DATA_DIR, 'studio-store.json');
export const PRE_ECOSYSTEM_BACKUP_PATH = path.resolve(DATA_DIR, 'studio-store.pre-ecosystem.bak.json');

export function ensureStorePathSafe(targetPath: string): void {
  const resolved = path.resolve(targetPath);
  if (!resolved.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid store file path');
  }
}

export function inferConversationAgentRole(conv: Conversation): AiAgentRole {
  if (conv.agentRole) return conv.agentRole;
  if (conv.youtubeVideoId) return 'analytics';
  if (conv.scriptId || conv.contextType === 'Script Context') return 'script';
  if (conv.thumbnailId || conv.contextType === 'Thumbnail Context') return 'thumbnail';
  if (conv.contextType === 'Storyboard Context') return 'storyboard';
  if (conv.contextType === 'Research Context') return 'reference';
  return 'main';
}

export function computeLocalMediaSha256(mediaUrl?: string): { sha256?: string; fileSize?: number } {
  if (!mediaUrl || typeof mediaUrl !== 'string') return {};
  let baseDir: string | null = null;
  let fileName = '';
  if (mediaUrl.startsWith('/api/media/uploads/')) {
    baseDir = UPLOADS_DIR;
    fileName = path.basename(mediaUrl.slice('/api/media/uploads/'.length).split('?')[0]);
  } else if (mediaUrl.startsWith('/api/media/generated/')) {
    baseDir = GENERATED_DIR;
    fileName = path.basename(mediaUrl.slice('/api/media/generated/'.length).split('?')[0]);
  }
  if (!baseDir || !fileName) return {};

  try {
    const fullPath = path.resolve(baseDir, fileName);
    ensureMediaDirSafe(baseDir, fullPath);
    if (!fs.existsSync(fullPath)) return {};
    const buf = fs.readFileSync(fullPath);
    return {
      sha256: crypto.createHash('sha256').update(buf).digest('hex'),
      fileSize: buf.length,
    };
  } catch {
    return {};
  }
}

/**
 * Reconciles the unified WorkspaceFileAsset index against references, thumbnails, and storyboard frames
 * without duplicating files or dropping user-updated metadata (like sectionTag / archivedAt).
 */
export function buildReconciledFileAssets(store: StudioStore): WorkspaceFileAsset[] {
  const existingById = new Map((store.fileAssets ?? []).map((a) => [a.id, a]));
  const existingByEntityKey = new Map(
    (store.fileAssets ?? []).map((a) => [`${a.linkedEntityType}:${a.linkedEntityId}`, a])
  );
  const nextAssets: WorkspaceFileAsset[] = [];
  const seenKeys = new Set<string>();

  for (const ref of store.references) {
    const key = `reference:${ref.id}`;
    seenKeys.add(key);
    const prev = existingByEntityKey.get(key) || existingById.get(`asset_ref_${ref.id}`);
    const mediaUrl = ref.fileUrl || ref.imageUrl;
    const diskMeta = mediaUrl?.startsWith('/api/media/') ? computeLocalMediaSha256(mediaUrl) : {};
    const sha256 = ref.sha256 || prev?.sha256 || diskMeta.sha256;
    const fileSize = ref.fileSize ?? prev?.fileSize ?? diskMeta.fileSize;
    const fileName = ref.fileName || (mediaUrl ? path.basename(mediaUrl) : ref.title);

    nextAssets.push({
      id: prev?.id || `asset_ref_${ref.id}`,
      title: ref.title,
      fileName,
      kind: ref.fileUrl ? 'upload' : 'reference_link',
      sourceModule: 'references',
      projectId: ref.projectId,
      linkedEntityType: 'reference',
      linkedEntityId: ref.id,
      mimeType: ref.mimeType || prev?.mimeType,
      fileSize,
      fileUrl: mediaUrl || ref.url || undefined,
      sha256,
      sectionTag: prev?.sectionTag || ref.category,
      archivedAt: ref.archivedAt ?? prev?.archivedAt,
      metadata: {
        ...(prev?.metadata || {}),
        category: ref.category,
        creator: ref.creator || '',
      },
      createdAt: prev?.createdAt || ref.createdAt,
      updatedAt: ref.uploadedAt || prev?.updatedAt || ref.createdAt,
    });
  }

  for (const th of store.thumbnailConcepts) {
    if (!th.generatedImageUrl) continue;
    const key = `thumbnail:${th.id}`;
    seenKeys.add(key);
    const prev = existingByEntityKey.get(key) || existingById.get(`asset_th_${th.id}`);
    const diskMeta = computeLocalMediaSha256(th.generatedImageUrl);
    nextAssets.push({
      id: prev?.id || `asset_th_${th.id}`,
      title: th.title || th.videoTopic || 'Generated Thumbnail',
      fileName: path.basename(th.generatedImageUrl.split('?')[0]) || 'thumbnail.png',
      kind: 'generated_thumbnail',
      sourceModule: 'thumbnails',
      projectId: th.projectId,
      linkedEntityType: 'thumbnail',
      linkedEntityId: th.id,
      mimeType: 'image/png',
      fileSize: prev?.fileSize ?? diskMeta.fileSize,
      fileUrl: th.generatedImageUrl,
      sha256: prev?.sha256 || diskMeta.sha256,
      sectionTag: prev?.sectionTag || 'Thumbnails',
      archivedAt: th.archivedAt ?? prev?.archivedAt,
      metadata: {
        ...(prev?.metadata || {}),
        textOverlay: th.textOverlay || '',
      },
      createdAt: prev?.createdAt || th.updatedAt,
      updatedAt: th.updatedAt,
    });
  }

  for (const sc of store.storyboardScenes) {
    if (!sc.generatedImageUrl) continue;
    const key = `storyboard:${sc.id}`;
    seenKeys.add(key);
    const prev = existingByEntityKey.get(key) || existingById.get(`asset_sb_${sc.id}`);
    const diskMeta = computeLocalMediaSha256(sc.generatedImageUrl);
    const nowIso = new Date().toISOString();
    nextAssets.push({
      id: prev?.id || `asset_sb_${sc.id}`,
      title: sc.title
        ? `Scene ${sc.sceneNumber}: ${sc.title}`
        : `Scene ${sc.sceneNumber}: ${(sc.visualDescription || sc.narration || 'Storyboard Frame').slice(0, 60)}`,
      fileName: path.basename(sc.generatedImageUrl.split('?')[0]) || `scene_${sc.sceneNumber}.png`,
      kind: 'generated_storyboard',
      sourceModule: 'storyboards',
      projectId: sc.projectId,
      linkedEntityType: 'storyboard',
      linkedEntityId: sc.id,
      mimeType: 'image/png',
      fileSize: prev?.fileSize ?? diskMeta.fileSize,
      fileUrl: sc.generatedImageUrl,
      sha256: prev?.sha256 || diskMeta.sha256,
      sectionTag: prev?.sectionTag || 'Storyboards',
      archivedAt: sc.archivedAt ?? prev?.archivedAt,
      metadata: {
        ...(prev?.metadata || {}),
        sceneNumber: String(sc.sceneNumber),
      },
      createdAt: prev?.createdAt || nowIso,
      updatedAt: sc.updatedAt || prev?.updatedAt || nowIso,
    });
  }

  return nextAssets;
}

export function normalizeStudioStore(rawStore: Partial<StudioStore>): StudioStore {
  const fallback = createInitialStudioStore();
  const base: StudioStore = {
    projects: Array.isArray(rawStore.projects) ? rawStore.projects : fallback.projects,
    references: Array.isArray(rawStore.references) ? rawStore.references : fallback.references,
    scripts: Array.isArray(rawStore.scripts) ? rawStore.scripts : fallback.scripts,
    scriptVersions: Array.isArray(rawStore.scriptVersions)
      ? rawStore.scriptVersions
      : fallback.scriptVersions,
    storyboardScenes: Array.isArray(rawStore.storyboardScenes)
      ? rawStore.storyboardScenes
      : fallback.storyboardScenes,
    storyboardVersions: Array.isArray(rawStore.storyboardVersions)
      ? rawStore.storyboardVersions
      : [],
    thumbnailConcepts: Array.isArray(rawStore.thumbnailConcepts)
      ? rawStore.thumbnailConcepts
      : fallback.thumbnailConcepts,
    notes: Array.isArray(rawStore.notes) ? rawStore.notes : fallback.notes,
    conversations: Array.isArray(rawStore.conversations)
      ? rawStore.conversations.map((c) => ({
          ...c,
          agentRole: inferConversationAgentRole(c),
        }))
      : fallback.conversations.map((c) => ({
          ...c,
          agentRole: inferConversationAgentRole(c),
        })),
    settings: (() => {
      const s = rawStore.settings || ({} as Partial<StudioStore['settings']>);
      return {
        ...fallback.settings,
        ...s,
        aiToolPermissions: {
          ...fallback.settings.aiToolPermissions!,
          ...(s.aiToolPermissions || {}),
        },
        notificationPrefs: {
          ...fallback.settings.notificationPrefs!,
          ...(s.notificationPrefs || {}),
        },
        privacyPrefs: {
          ...fallback.settings.privacyPrefs!,
          ...(s.privacyPrefs || {}),
        },
      };
    })(),
    notifications: Array.isArray(rawStore.notifications) ? rawStore.notifications : fallback.notifications,
    fileAssets: Array.isArray(rawStore.fileAssets) ? rawStore.fileAssets : [],
    orchestrationRuns: Array.isArray(rawStore.orchestrationRuns) ? rawStore.orchestrationRuns : [],
    approvalRequests: Array.isArray(rawStore.approvalRequests) ? rawStore.approvalRequests : [],
    auditLogs: Array.isArray(rawStore.auditLogs) ? rawStore.auditLogs : [],
    youtubeSnapshots: Array.isArray(rawStore.youtubeSnapshots) ? rawStore.youtubeSnapshots : [],
    revision: typeof rawStore.revision === 'number' ? rawStore.revision : 1,
    updatedAt: typeof rawStore.updatedAt === 'string' ? rawStore.updatedAt : new Date().toISOString(),
    uiState: rawStore.uiState && typeof rawStore.uiState === 'object' ? rawStore.uiState : {},
  };

  base.fileAssets = buildReconciledFileAssets(base);
  return base;
}

export function shouldEmitStudioNotification(
  store: StudioStore,
  category: 'completedTasks' | 'failedTasks' | 'pendingApprovals' | 'aiActivity' | 'fileUploads' | 'systemAlerts'
): boolean {
  const prefs = store.settings?.notificationPrefs;
  if (!prefs) return true;
  return prefs[category] !== false;
}

function getDirTotalBytes(dirPath: string): { bytes: number; fileCount: number } {
  try {
    if (!fs.existsSync(dirPath)) return { bytes: 0, fileCount: 0 };
    const entries = fs.readdirSync(dirPath);
    let bytes = 0;
    let fileCount = 0;
    for (const entry of entries) {
      const full = path.resolve(dirPath, entry);
      if (!full.startsWith(dirPath + path.sep)) continue;
      const st = fs.statSync(full);
      if (st.isFile()) {
        bytes += st.size;
        fileCount += 1;
      }
    }
    return { bytes, fileCount };
  } catch {
    return { bytes: 0, fileCount: 0 };
  }
}

export interface StudioStorageSummary {
  uploadedBytes: number;
  uploadedFileCount: number;
  generatedBytes: number;
  generatedFileCount: number;
  databaseBytes: number;
  totalUsedBytes: number;
  workspaceBudgetBytes: number;
  diskAvailableBytes: number | null;
  referenceCount: number;
  archivedReferenceCount: number;
  archivedTotalCount: number;
  duplicateGroups: Array<{
    sha256: string;
    fileSize: number;
    items: Array<{ id: string; title: string; fileName?: string; createdAt: string }>;
  }>;
  projectBreakdown: Array<{
    projectId: string;
    projectTitle: string;
    assetCount: number;
    bytes: number;
  }>;
}

export function computeStudioStorageSummary(store: StudioStore): StudioStorageSummary {
  ensureStorageDirs();
  const uploadsStat = getDirTotalBytes(UPLOADS_DIR);
  const generatedStat = getDirTotalBytes(GENERATED_DIR);
  let databaseBytes = 0;
  try {
    if (fs.existsSync(STORE_PATH)) {
      databaseBytes = fs.statSync(STORE_PATH).size;
    }
  } catch {
    databaseBytes = 0;
  }

  let diskAvailableBytes: number | null = null;
  try {
    const statfs = fs.statfsSync(DATA_DIR);
    diskAvailableBytes = Number(statfs.bavail) * Number(statfs.bsize);
  } catch {
    diskAvailableBytes = null;
  }

  const hashGroups = new Map<
    string,
    { fileSize: number; items: Array<{ id: string; title: string; fileName?: string; createdAt: string }> }
  >();
  for (const r of store.references) {
    if (r.archivedAt || !r.sha256) continue;
    const prev = hashGroups.get(r.sha256) || { fileSize: r.fileSize || 0, items: [] };
    prev.items.push({ id: r.id, title: r.title, fileName: r.fileName, createdAt: r.createdAt });
    hashGroups.set(r.sha256, prev);
  }
  const duplicateGroups = Array.from(hashGroups.entries())
    .filter(([, g]) => g.items.length > 1)
    .map(([sha256, g]) => ({ sha256, fileSize: g.fileSize, items: g.items }));

  const projMap = new Map<string, { projectTitle: string; assetCount: number; bytes: number }>();
  for (const p of store.projects) {
    if (!p.archivedAt) {
      projMap.set(p.id, { projectTitle: p.title, assetCount: 0, bytes: 0 });
    }
  }
  projMap.set('__unlinked__', { projectTitle: 'Central / Unlinked Library', assetCount: 0, bytes: 0 });

  for (const fa of store.fileAssets ?? []) {
    if (fa.archivedAt) continue;
    const key = fa.projectId && projMap.has(fa.projectId) ? fa.projectId : '__unlinked__';
    const entry = projMap.get(key)!;
    entry.assetCount += 1;
    entry.bytes += fa.fileSize || 0;
  }

  const archivedReferenceCount = store.references.filter((r) => Boolean(r.archivedAt)).length;
  const archivedTotalCount =
    archivedReferenceCount +
    store.projects.filter((p) => Boolean(p.archivedAt)).length +
    store.scripts.filter((s) => Boolean(s.archivedAt)).length +
    store.thumbnailConcepts.filter((t) => Boolean(t.archivedAt)).length +
    store.storyboardScenes.filter((sc) => Boolean(sc.archivedAt)).length +
    store.notes.filter((n) => Boolean(n.archivedAt)).length;

  return {
    uploadedBytes: uploadsStat.bytes,
    uploadedFileCount: uploadsStat.fileCount,
    generatedBytes: generatedStat.bytes,
    generatedFileCount: generatedStat.fileCount,
    databaseBytes,
    totalUsedBytes: uploadsStat.bytes + generatedStat.bytes + databaseBytes,
    workspaceBudgetBytes: 10 * 1024 * 1024 * 1024, // 10 GB workspace budget target
    diskAvailableBytes,
    referenceCount: store.references.filter((r) => !r.archivedAt).length,
    archivedReferenceCount,
    archivedTotalCount,
    duplicateGroups,
    projectBreakdown: Array.from(projMap.entries())
      .map(([projectId, val]) => ({ projectId, ...val }))
      .filter((x) => x.assetCount > 0 || x.projectId !== '__unlinked__'),
  };
}

export function ensurePreEcosystemBackup(): void {
  ensureStorePathSafe(STORE_PATH);
  ensureStorePathSafe(PRE_ECOSYSTEM_BACKUP_PATH);
  if (fs.existsSync(STORE_PATH) && !fs.existsSync(PRE_ECOSYSTEM_BACKUP_PATH)) {
    fs.copyFileSync(STORE_PATH, PRE_ECOSYSTEM_BACKUP_PATH);
  }
}

export function readStudioStore(): StudioStore {
  ensureStorePathSafe(STORE_PATH);
  ensureStorageDirs();
  if (!fs.existsSync(STORE_PATH)) {
    const initial = normalizeStudioStore({
      ...createInitialStudioStore(),
      revision: 1,
      updatedAt: new Date().toISOString(),
      uiState: {},
    });
    fs.writeFileSync(STORE_PATH, JSON.stringify(initial, null, 2), 'utf-8');
    return initial;
  }

  try {
    ensurePreEcosystemBackup();
    const raw = fs.readFileSync(STORE_PATH, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<StudioStore>;
    return normalizeStudioStore(parsed);
  } catch {
    const initial = normalizeStudioStore({
      ...createInitialStudioStore(),
      revision: 1,
      updatedAt: new Date().toISOString(),
      uiState: {},
    });
    fs.writeFileSync(STORE_PATH, JSON.stringify(initial, null, 2), 'utf-8');
    return initial;
  }
}

export function writeStudioStore(nextStore: StudioStore, options?: { broadcast?: boolean }): StudioStore {
  ensureStorePathSafe(STORE_PATH);
  ensureStorageDirs();
  const normalized = normalizeStudioStore({
    ...nextStore,
    revision: typeof nextStore.revision === 'number' ? nextStore.revision : 1,
    updatedAt: new Date().toISOString(),
  });
  const tempPath = path.resolve(DATA_DIR, `studio-store.${Date.now()}.${crypto.randomBytes(2).toString('hex')}.tmp`);
  ensureStorePathSafe(tempPath);
  fs.writeFileSync(tempPath, JSON.stringify(normalized, null, 2), 'utf-8');
  fs.renameSync(tempPath, STORE_PATH);

  if (options?.broadcast) {
    taskManager.broadcastEvent('store_sync', {
      revision: normalized.revision,
      updatedAt: normalized.updatedAt,
    });
  }
  return normalized;
}

export function commitStoreUpdate(
  mutator: (current: StudioStore) => StudioStore,
  options?: { broadcast?: boolean }
): StudioStore {
  const current = readStudioStore();
  const next = mutator(current);
  next.revision = (current.revision ?? 1) + 1;
  return writeStudioStore(next, { broadcast: options?.broadcast ?? true });
}

export function createAuditEntry(input: Omit<AuditLogEntry, 'id' | 'timestamp'>): AuditLogEntry {
  return {
    ...input,
    id: `aud_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    timestamp: new Date().toISOString(),
  };
}

export function appendAuditLog(
  store: StudioStore,
  entry: Omit<AuditLogEntry, 'id' | 'timestamp'>
): AuditLogEntry[] {
  const created = createAuditEntry(entry);
  return [created, ...(store.auditLogs ?? []).slice(0, 199)];
}

export function appendYouTubeSnapshot(
  snapshot: Omit<YouTubeAnalyticsSnapshot, 'id' | 'capturedAt'>
): YouTubeAnalyticsSnapshot {
  const created: YouTubeAnalyticsSnapshot = {
    ...snapshot,
    id: `ytsnap_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    capturedAt: new Date().toISOString(),
  };
  commitStoreUpdate(
    (curr) => ({
      ...curr,
      youtubeSnapshots: [created, ...(curr.youtubeSnapshots ?? []).slice(0, 39)],
    }),
    { broadcast: false }
  );
  return created;
}

export function upsertOrchestrationRun(run: OrchestrationRun): StudioStore {
  return commitStoreUpdate((curr) => ({
    ...curr,
    orchestrationRuns: [run, ...(curr.orchestrationRuns ?? []).filter((r) => r.id !== run.id)].slice(0, 50),
  }));
}

export function upsertApprovalRequest(approval: ApprovalRequest): StudioStore {
  return commitStoreUpdate((curr) => ({
    ...curr,
    approvalRequests: [
      approval,
      ...(curr.approvalRequests ?? []).filter((a) => a.id !== approval.id),
    ].slice(0, 80),
  }));
}
