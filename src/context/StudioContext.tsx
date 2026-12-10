import React, { createContext, useContext, useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { createDefaultUserSettings, createInitialStudioStore } from '../data/initialStore.ts';
import type {
  AiAgentRole,
  ApiConnectionStatus,
  ApprovalRequest,
  AssistantContextType,
  AuthPlatform,
  ChatMessage,
  ChatReferenceCard,
  Conversation,
  GoogleAuthUser,
  NavSection,
  OrchestrationRun,
  Project,
  QuickNote,
  ReferenceCategory,
  ReferenceItem,
  Script,
  ScriptVersion,
  StoryboardScene,
  StoryboardVersion,
  StudioStorageSummary,
  StudioStore,
  StudioTask,
  StudioTaskEvent,
  StudioUiState,
  ThumbnailConcept,
  UserSettings,
  WorkspaceFileAsset,
  YouTubeAnalyticsSnapshot,
} from '../types/studio.ts';
import { createId, downloadTextFile } from '../utils/studioUtils.ts';
import {
  getOAuthSessionHeaders,
  saveOAuthReturnHash,
  setStoredOAuthSessionHandle,
} from '../utils/authSessionClient.ts';
import {
  fetchGoogleAuthConfig,
  fetchGoogleAuthSession,
  signOutGoogleSession,
  verifyGoogleIdTokenWithServer,
} from '../utils/googleAuthClient.ts';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import {
  auth,
  clearCachedYouTubeAccessToken,
  firebaseProjectInfo,
  isFirestoreQuotaError,
  signInFirebaseWithGoogleAndYouTube,
  signInFirebaseYouTubeOAuth,
  signOutFirebase,
} from '../firebase.ts';
import {
  CLOUD_COLLECTION_SPECS,
  getOrCreateDeviceId,
  loadDeletedCloudItems,
  loadUserCloudWorkspace,
  mergeLocalAndCloudWorkspace,
  removeDeletedCloudItem,
  sanitizeFirestoreId,
  subscribeToWorkspaceRevision,
  syncStoreDiffToFirestore,
  type CloudCollectionName,
  type DeletedCloudItemRecord,
} from '../utils/firebaseSync.ts';
import {
  deleteLocalFileBlob,
  getLocalFileBlob,
  isLikelyOfflineError,
  listLocalFileBlobIds,
  listPendingMediaUploads,
  loadOfflineWorkspaceSnapshot,
  reconcileLoadedStores,
  saveLocalFileBlob,
  saveOfflineWorkspaceSnapshot,
  type LocalFileBlobRecord,
} from '../utils/offlineStore.ts';

const LOCAL_STORAGE_KEY = 'curiouspsychty_personal_ai_studio_v1';
const UI_STATE_STORAGE_KEY = 'curiouspsychty_studio_ui_state_v1';
const DRAFTS_STORAGE_KEY = 'curiouspsychty_assistant_drafts_v1';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'local' | 'syncing' | 'unsaved' | 'error';

export type CloudSyncStatus =
  | 'signed_out'
  | 'loading'
  | 'synced'
  | 'syncing'
  | 'pending_offline'
  | 'error'
  | 'quota_exceeded';

export type CloudStorageStatus = 'idle' | 'ready' | 'pending' | 'unavailable';

export interface CloudAuthUserSummary {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  emailVerified: boolean;
}

export interface UploadQueueItem {
  localId: string;
  taskId: string;
  file: File;
  fileName: string;
  fileType: string;
  fileSize: number;
  projectId?: string;
  sourceKind?: 'upload' | 'camera';
  phase: 'preparing' | 'uploading' | 'processing' | 'completed' | 'duplicate' | 'error';
  stage: string;
  uploadProgress: number | null;
  indeterminate: boolean;
  error?: string;
  referenceId?: string;
}

const VALID_SECTIONS: NavSection[] = [
  'home',
  'assistant',
  'references',
  'projects',
  'scripts',
  'storyboards',
  'thumbnails',
  'analytics',
  'settings',
];

function getInitialSectionFromHash(): NavSection | null {
  if (typeof window === 'undefined') return null;
  const hash = window.location.hash.replace(/^#\/?/, '').trim() as NavSection;
  return VALID_SECTIONS.includes(hash) ? hash : null;
}

function readLocalUiState(): StudioUiState {
  try {
    const raw = localStorage.getItem(UI_STATE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as StudioUiState) : {};
  } catch {
    return {};
  }
}

function readLocalDrafts(): Record<string, string> {
  try {
    const raw = localStorage.getItem(DRAFTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function mergeAdditiveServerUpdates(local: StudioStore, server: StudioStore): StudioStore {
  const projMap = new Map(local.projects.map((p) => [p.id, p]));
  const mergedProjects = local.projects.map((lp) => {
    const sp = server.projects.find((p) => p.id === lp.id);
    if (!sp) return lp;
    return {
      ...lp,
      archivedAt: sp.archivedAt ?? lp.archivedAt,
    };
  });
  for (const sp of server.projects) {
    if (!projMap.has(sp.id)) mergedProjects.unshift(sp);
  }

  const scriptMap = new Map(local.scripts.map((s) => [s.id, s]));
  const mergedScripts = local.scripts.map((ls) => {
    const ss = server.scripts.find((s) => s.id === ls.id);
    if (!ss) return ls;
    return {
      ...ls,
      archivedAt: ss.archivedAt ?? ls.archivedAt,
    };
  });
  for (const ss of server.scripts) {
    if (!scriptMap.has(ss.id)) mergedScripts.unshift(ss);
  }

  const versionIds = new Set(local.scriptVersions.map((v) => v.id));
  const mergedVersions = [...local.scriptVersions];
  for (const sv of server.scriptVersions) {
    if (!versionIds.has(sv.id)) mergedVersions.unshift(sv);
  }

  const noteMap = new Map(local.notes.map((n) => [n.id, n]));
  const mergedNotes = local.notes.map((ln) => {
    const sn = server.notes.find((n) => n.id === ln.id);
    if (!sn) return ln;
    return {
      ...ln,
      archivedAt: sn.archivedAt ?? ln.archivedAt,
    };
  });
  for (const sn of server.notes) {
    if (!noteMap.has(sn.id)) mergedNotes.unshift(sn);
  }

  const refMap = new Map(local.references.map((r) => [r.id, r]));
  const mergedRefs = [...local.references];
  for (const sRef of server.references) {
    const existing = refMap.get(sRef.id);
    if (!existing) {
      mergedRefs.unshift(sRef);
    } else if ((!existing.aiAnalysis && sRef.aiAnalysis) || (!existing.archivedAt && sRef.archivedAt)) {
      const idx = mergedRefs.findIndex((r) => r.id === sRef.id);
      if (idx !== -1) {
        mergedRefs[idx] = {
          ...existing,
          aiAnalysis: existing.aiAnalysis || sRef.aiAnalysis,
          archivedAt: existing.archivedAt ?? sRef.archivedAt,
        };
      }
    }
  }

  const convMap = new Map(local.conversations.map((c) => [c.id, c]));
  const mergedConvs = local.conversations.map((lc) => {
    const sc = server.conversations.find((c) => c.id === lc.id);
    if (!sc) return lc;
    const msgIds = new Set(lc.messages.map((m) => m.id));
    const missingFromLocal = sc.messages.filter((m) => !msgIds.has(m.id));
    if (missingFromLocal.length === 0) return lc;
    return {
      ...lc,
      updatedAt: sc.updatedAt > lc.updatedAt ? sc.updatedAt : lc.updatedAt,
      messages: [...lc.messages, ...missingFromLocal],
    };
  });
  for (const sc of server.conversations) {
    if (!convMap.has(sc.id)) {
      mergedConvs.unshift(sc);
    }
  }

  const sceneIds = new Set(local.storyboardScenes.map((s) => s.id));
  const mergedScenes = local.storyboardScenes.map((ls) => {
    const ss = server.storyboardScenes.find((s) => s.id === ls.id);
    if (!ss) return ls;
    const serverTurnCount = ss.imageHistory?.length || 0;
    const localTurnCount = ls.imageHistory?.length || 0;
    return {
      ...ls,
      generatedImageUrl:
        (!ls.generatedImageUrl && ss.generatedImageUrl) || serverTurnCount > localTurnCount
          ? ss.generatedImageUrl || ls.generatedImageUrl
          : ls.generatedImageUrl,
      imageHistory: serverTurnCount > localTurnCount ? ss.imageHistory : ls.imageHistory,
      archivedAt: ss.archivedAt ?? ls.archivedAt,
    };
  });
  for (const ss of server.storyboardScenes) {
    if (!sceneIds.has(ss.id)) mergedScenes.push(ss);
  }

  const thumbIds = new Set(local.thumbnailConcepts.map((t) => t.id));
  const mergedThumbnails = local.thumbnailConcepts.map((lt) => {
    const st = server.thumbnailConcepts.find((t) => t.id === lt.id);
    if (!st) return lt;
    const serverHasMoreTurns =
      (st.refinementHistory?.length || 0) > (lt.refinementHistory?.length || 0) ||
      (st.versions?.length || 0) > (lt.versions?.length || 0) ||
      st.updatedAt > lt.updatedAt;
    return {
      ...lt,
      generatedImageUrl: serverHasMoreTurns
        ? st.generatedImageUrl || lt.generatedImageUrl
        : lt.generatedImageUrl || st.generatedImageUrl,
      aiCritique: st.aiCritique || lt.aiCritique,
      archivedAt: st.archivedAt ?? lt.archivedAt,
      refinementHistory:
        (lt.refinementHistory?.length || 0) >= (st.refinementHistory?.length || 0)
          ? lt.refinementHistory
          : st.refinementHistory,
      versions:
        (lt.versions?.length || 0) >= (st.versions?.length || 0) ? lt.versions : st.versions,
    };
  });
  for (const st of server.thumbnailConcepts) {
    if (!thumbIds.has(st.id)) mergedThumbnails.unshift(st);
  }

  return {
    ...local,
    projects: mergedProjects,
    scripts: mergedScripts,
    scriptVersions: mergedVersions,
    notes: mergedNotes,
    references: mergedRefs,
    conversations: mergedConvs,
    storyboardScenes: mergedScenes,
    storyboardVersions: server.storyboardVersions ?? local.storyboardVersions,
    thumbnailConcepts: mergedThumbnails,
    fileAssets: server.fileAssets ?? local.fileAssets,
    orchestrationRuns: server.orchestrationRuns ?? local.orchestrationRuns,
    approvalRequests: server.approvalRequests ?? local.approvalRequests,
    auditLogs: server.auditLogs ?? local.auditLogs,
    youtubeSnapshots: server.youtubeSnapshots ?? local.youtubeSnapshots,
    uiState: server.uiState ? { ...(local.uiState || {}), ...server.uiState } : local.uiState,
    revision: server.revision,
    updatedAt: server.updatedAt,
  };
}

interface StudioContextValue {
  store: StudioStore;
  isLoaded: boolean;
  apiStatus: ApiConnectionStatus;
  refreshApiStatus: () => Promise<void>;
  activeSection: NavSection;
  settingsSubView: string | null;
  setSettingsSubView: (view: string | null) => void;
  editorWorkspaceOpen: boolean;
  openEditorWorkspace: () => void;
  closeEditorWorkspace: () => void;
  navigateTo: (section: NavSection, options?: {
    projectId?: string;
    scriptId?: string;
    referenceId?: string;
    thumbnailId?: string;
    conversationId?: string;
    analyticsVideoId?: string | null;
    settingsSubView?: string | null;
    openCreateModal?: boolean;
  }) => void;
  selectedProjectId: string | null;
  setSelectedProjectId: (id: string | null) => void;
  selectedScriptId: string | null;
  setSelectedScriptId: (id: string | null) => void;
  selectedReferenceId: string | null;
  setSelectedReferenceId: (id: string | null) => void;
  selectedThumbnailId: string | null;
  setSelectedThumbnailId: (id: string | null) => void;
  selectedStoryboardSceneId: string | null;
  setSelectedStoryboardSceneId: (id: string | null) => void;
  selectedConversationId: string | null;
  setSelectedConversationId: (id: string | null) => void;
  selectedAnalyticsVideoId: string | null;
  setSelectedAnalyticsVideoId: (id: string | null) => void;
  analyticsDateRange: '7d' | '28d' | '90d' | '365d';
  setAnalyticsDateRange: (range: '7d' | '28d' | '90d' | '365d') => void;
  pendingCreateTrigger: NavSection | null;
  clearPendingCreateTrigger: () => void;

  // Global Auto-Save, Offline Persistence & Sync Tracking
  isOnline: boolean;
  hasPendingOfflineSync: boolean;
  lastLocalSavedAt: string | null;
  lastSyncedAt: string | null;
  justSyncedMessage: string | null;
  saveStatus: SaveStatus;
  lastSavedAt: string | null;
  saveError: string | null;
  markUnsaved: () => void;
  saveNow: () => Promise<void>;
  syncLatestStoreFromServer: () => Promise<void>;

  // Persistent Server-Side YouTube OAuth Session (no token exposed to JS)
  oauthConnecting: boolean;
  oauthError: string;
  connectYouTubeOAuth: () => Promise<void>;
  switchYouTubeOAuthAccount: () => Promise<void>;
  disconnectYouTubeOAuth: () => Promise<void>;

  // Global Task Manager & Live Activity
  tasks: StudioTask[];
  activeTaskCount: number;
  cancellingTaskIds: Record<string, boolean>;
  clearFinishedTasks: () => Promise<void>;
  cancelTask: (taskId: string) => Promise<{ ok: boolean; error?: string }>;
  getTaskById: (taskId?: string | null) => StudioTask | undefined;
  getActiveTaskForModule: (module: NavSection, targetId?: string) => StudioTask | undefined;
  registerTaskAbortController: (taskId: string, controller: AbortController) => void;
  unregisterTaskAbortController: (taskId: string) => void;

  // Universal Upload Reference Progress Queue
  uploadQueue: UploadQueueItem[];
  enqueueUploadFiles: (
    files: File[],
    options?: { projectId?: string; allowDuplicate?: boolean; sourceKind?: 'upload' | 'camera' }
  ) => Promise<void>;
  retryUploadQueueItem: (localId: string, allowDuplicate?: boolean) => Promise<void>;
  dismissUploadQueueItem: (localId: string) => void;
  clearCompletedUploads: () => void;

  // Persistent Assistant Drafts & Background-Safe Messaging
  assistantDrafts: Record<string, string>;
  setAssistantDraft: (key: string, value: string) => void;
  sendAssistantMessageTask: (params: {
    taskId?: string;
    conversationId: string;
    prompt: string;
    contextType: AssistantContextType;
    contextSummary?: string;
    projectId?: string;
    selectedReferenceIds: string[];
    messageReferenceIds?: string[];
    conversationReferenceIds?: string[];
    selectedScriptReferenceIds?: string[];
    selectedScriptsPayload?: Array<Record<string, unknown>>;
    useLearnedStyleProfile?: boolean;
    enableSearchGrounding: boolean;
    thinkingDepth: 'LOW' | 'HIGH' | 'XHIGH';
    attachment?: {
      name: string;
      mimeType: string;
      dataBase64?: string;
      textContent?: string;
    };
  }) => Promise<{
    ok: boolean;
    cancelled?: boolean;
    taskId?: string;
    error?: string;
    usage?: ApiConnectionStatus['sessionUsage'];
    run?: OrchestrationRun;
    approvalsCreated?: ApprovalRequest[];
    processingMode?: 'fast' | 'task';
    taskComplexity?: 'simple' | 'moderate' | 'complex';
    referenceNotice?: string;
  }>;

  // CEO Approval Gate & Archive Restore
  decideApproval: (
    approvalId: string,
    decision: 'approved' | 'rejected',
    decisionNote?: string
  ) => Promise<{
    ok: boolean;
    error?: string;
    resultSummary?: string;
    createdEntityId?: string;
    createdItem?: ReferenceItem;
  }>;
  restoreArchivedAsset: (entityType: string, id: string) => Promise<{ ok: boolean; error?: string }>;

  // Project CRUD
  createProject: (input: Omit<Project, 'id' | 'createdAt' | 'updatedAt'>) => Project;
  updateProject: (id: string, patch: Partial<Project>) => void;
  deleteProject: (id: string) => void;

  // Reference CRUD & Extended Ecosystem Operations
  createReference: (input: Omit<ReferenceItem, 'id' | 'createdAt'>) => ReferenceItem;
  addUploadedReferences: (items: ReferenceItem[], knownRevision?: number) => void;
  importTextReference: (input: {
    title: string;
    content: string;
    description?: string;
    category?: ReferenceCategory | string;
    folderLabel?: string;
    tags?: string[];
    projectId?: string;
    creator?: string;
    allowDuplicate?: boolean;
  }) => Promise<{
    ok: boolean;
    item?: ReferenceItem;
    error?: string;
    existingId?: string;
    existingItem?: ReferenceItem;
  }>;
  ingestReferenceUrl: (
    url: string,
    options?: { projectId?: string; allowDuplicate?: boolean }
  ) => Promise<{ ok: boolean; item?: ReferenceItem; error?: string; existingId?: string }>;
  replaceReferenceFileItem: (
    id: string,
    file: File
  ) => Promise<{ ok: boolean; item?: ReferenceItem; error?: string }>;
  smartOrganizeReferences: () => Promise<{ ok: boolean; updatedCount?: number; error?: string }>;
  toggleReferenceAiSelection: (id: string) => void;
  updateReference: (id: string, patch: Partial<ReferenceItem>) => void;
  deleteReference: (id: string) => void;

  // Script & Version CRUD
  createScript: (input: Omit<Script, 'id' | 'currentVersionId' | 'createdAt' | 'updatedAt'>) => Script;
  saveScript: (
    id: string,
    patch: Partial<Script>,
    versionOptions?: { createNewVersion?: boolean; label?: string; summary?: string }
  ) => void;
  restoreScriptVersion: (scriptId: string, versionId: string) => void;
  deleteScript: (id: string) => void;

  // Storyboard CRUD
  addStoryboardScene: (
    input: Omit<StoryboardScene, 'id' | 'sceneNumber'>,
    options?: { insertAfterSceneId?: string }
  ) => StoryboardScene;
  updateStoryboardScene: (id: string, patch: Partial<StoryboardScene>) => void;
  deleteStoryboardScene: (id: string) => void;
  duplicateStoryboardScene: (id: string) => StoryboardScene | null;
  moveStoryboardScene: (id: string, direction: 'up' | 'down', scopeFilter?: { projectId?: string; scriptId?: string }) => void;
  reorderStoryboardScene: (
    draggedId: string,
    targetId: string,
    scopeFilter?: { projectId?: string; scriptId?: string }
  ) => void;
  appendGeneratedScenes: (
    scenes: Array<Omit<StoryboardScene, 'id' | 'sceneNumber' | 'projectId' | 'scriptId'>>,
    projectId?: string,
    scriptId?: string
  ) => void;
  saveStoryboardDraft: (
    label?: string,
    scopeFilter?: { projectId?: string; scriptId?: string }
  ) => Promise<void>;
  restoreStoryboardVersion: (versionId: string) => void;
  uploadMediaFileToLibrary: (
    file: File,
    options?: { projectId?: string; title?: string; allowDuplicate?: boolean }
  ) => Promise<{ ok: boolean; referenceItem?: ReferenceItem; fileUrl?: string; error?: string }>;

  // Thumbnail CRUD
  createThumbnailConcept: (
    input: Omit<ThumbnailConcept, 'id' | 'versions' | 'updatedAt'>
  ) => ThumbnailConcept;
  updateThumbnailConcept: (id: string, patch: Partial<ThumbnailConcept>) => void;
  saveThumbnailVersion: (id: string, label: string) => void;
  deleteThumbnailConcept: (id: string) => void;

  // Notes CRUD
  createNote: (input: Omit<QuickNote, 'id' | 'createdAt' | 'updatedAt'>) => QuickNote;
  updateNote: (id: string, patch: Partial<QuickNote>) => void;
  deleteNote: (id: string) => void;

  // Conversations CRUD
  createConversation: (options?: {
    title?: string;
    agentRole?: AiAgentRole;
    contextType?: AssistantContextType;
    projectId?: string;
    scriptId?: string;
    thumbnailId?: string;
    youtubeVideoId?: string;
    selectedReferenceIds?: string[];
    skipSelect?: boolean;
    initialMessages?: ChatMessage[];
  }) => Conversation;
  appendConversationMessages: (conversationId: string, messages: ChatMessage[], autoTitle?: string) => void;
  updateConversationMeta: (
    conversationId: string,
    patch: Partial<
      Pick<Conversation, 'title' | 'contextType' | 'projectId' | 'selectedReferenceIds' | 'selectedScriptReferenceIds'>
    >
  ) => void;
  clearConversationMessages: (conversationId: string) => void;
  deleteConversation: (conversationId: string) => void;

  // Settings, Storage & Data Management
  updateSettings: (patch: Partial<UserSettings>) => void;
  markAllNotificationsRead: () => void;
  exportBackup: () => void;
  importBackup: (jsonText: string) => { ok: boolean; error?: string };
  fetchStorageSummary: () => Promise<{ ok: boolean; summary?: StudioStorageSummary; error?: string }>;
  permanentlyDeleteArchivedItem: (
    entityType: 'project' | 'script' | 'reference' | 'thumbnail' | 'note',
    entityId: string
  ) => Promise<{ ok: boolean; summary?: StudioStorageSummary; error?: string }>;
  resetSettingsOnly: () => Promise<{ ok: boolean; error?: string }>;
  resetWorkspace: () => Promise<void>;

  // Shared Google Sign-In Identity (Web GIS Popup + Native Android Credential Manager)
  authUser: GoogleAuthUser | null;
  authLoading: boolean;
  authError: string | null;
  googleSignInConfigured: boolean;
  googleClientId: string | null;
  googleAuthorizedOrigin: string;
  signInWithGoogleIdToken: (
    idToken: string,
    platform?: AuthPlatform
  ) => Promise<{ ok: boolean; user?: GoogleAuthUser; isNewUser?: boolean; error?: string }>;
  signOutGoogleAccount: () => Promise<void>;
  clearGoogleAuthError: () => void;

  // Cloud Firestore Cross-Device Persistence & Account Sync
  cloudAuthReady: boolean;
  cloudUser: CloudAuthUserSummary | null;
  cloudSyncStatus: CloudSyncStatus;
  cloudSyncError: string | null;
  cloudLastSyncedAt: string | null;
  cloudDocCount: number;
  cloudRevision: number;
  cloudAuthBusy: boolean;
  cloudPendingOffline: boolean;
  cloudStorageStatus: CloudStorageStatus;
  cloudPendingMediaCount: number;
  cloudDeletedItems: DeletedCloudItemRecord[];
  signInCloudSync: () => Promise<{ ok: boolean; email?: string | null; error?: string }>;
  signOutCloudSync: () => Promise<void>;
  syncCloudNow: () => Promise<{ ok: boolean; written?: number; error?: string }>;
  retryPendingMediaUploads: () => Promise<{ uploaded: number; remaining: number }>;
  refreshDeletedCloudItems: () => Promise<void>;
  restoreDeletedCloudItem: (deletedId: string) => Promise<{ ok: boolean; title?: string; error?: string }>;

  // Spark-Plan Local IndexedDB File Blobs & Firestore-Synced Custom Storage Folders
  localFileBlobIds: string[];
  refreshLocalFileBlobIds: () => Promise<void>;
  getLocalReferenceBlob: (referenceId: string) => Promise<LocalFileBlobRecord | null>;
  createStorageFolder: (name: string, options?: { projectId?: string; parentFolderId?: string }) => WorkspaceFileAsset | null;
  renameStorageFolder: (folderId: string, nextName: string) => boolean;
  deleteStorageFolder: (folderId: string) => boolean;

  // Firestore-Synced YouTube Analytics Snapshots (metrics/metadata only — never OAuth tokens)
  saveYouTubeSnapshot: (input: {
    channelId?: string;
    channelTitle?: string;
    channelHandle?: string;
    videoId?: string;
    videoTitle?: string;
    projectId?: string;
    dateRange: '7d' | '28d' | '90d' | '365d';
    summary: string;
    notes?: string;
    totals?: Record<string, unknown>;
  }) => YouTubeAnalyticsSnapshot;
  deleteYouTubeSnapshot: (snapshotId: string) => void;
}

const StudioContext = createContext<StudioContextValue | null>(null);

export const StudioProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [store, setStore] = useState<StudioStore>(() => createInitialStudioStore());
  const [isLoaded, setIsLoaded] = useState(false);

  // Shared Google Sign-In identity state (preserved across views without full-page redirects)
  const [authUser, setAuthUser] = useState<GoogleAuthUser | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [googleSignInConfigured, setGoogleSignInConfigured] = useState(false);
  const [googleClientId, setGoogleClientId] = useState<string | null>(null);
  const [googleAuthorizedOrigin, setGoogleAuthorizedOrigin] = useState('');

  useEffect(() => {
    let active = true;
    void Promise.all([fetchGoogleAuthConfig(), fetchGoogleAuthSession()])
      .then(([cfg, sess]) => {
        if (!active) return;
        setGoogleSignInConfigured(Boolean(cfg.configured && cfg.clientId));
        setGoogleClientId(cfg.clientId || null);
        setGoogleAuthorizedOrigin(cfg.authorizedOrigin || window.location.origin);
        setAuthUser(sess.authenticated && sess.user ? sess.user : null);
      })
      .catch(() => {
        // Non-blocking: Studio works even if Google auth check is temporarily unreachable
      });
    return () => {
      active = false;
    };
  }, []);

  const signInWithGoogleIdToken = useCallback(
    async (idToken: string, platform: AuthPlatform = 'web') => {
      setAuthLoading(true);
      setAuthError(null);
      try {
        const result = await verifyGoogleIdTokenWithServer(idToken, platform);
        if (!result.ok || !result.user) {
          const msg = result.error || 'Google Sign-In failed.';
          setAuthError(msg);
          return { ok: false, error: msg };
        }
        setAuthUser(result.user);
        return { ok: true, user: result.user, isNewUser: result.isNewUser };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Google Sign-In failed.';
        setAuthError(msg);
        return { ok: false, error: msg };
      } finally {
        setAuthLoading(false);
      }
    },
    []
  );

  const signOutGoogleAccount = useCallback(async () => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      await signOutGoogleSession();
      setAuthUser(null);
    } finally {
      setAuthLoading(false);
    }
  }, []);

  const clearGoogleAuthError = useCallback(() => {
    setAuthError(null);
  }, []);

  // Cloud Firestore Persistence State & Refs (strict per-UID account isolation)
  const [cloudAuthReady, setCloudAuthReady] = useState(false);
  const [cloudUser, setCloudUser] = useState<CloudAuthUserSummary | null>(null);
  const [cloudSyncStatus, setCloudSyncStatus] = useState<CloudSyncStatus>('signed_out');
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);
  const [cloudLastSyncedAt, setCloudLastSyncedAt] = useState<string | null>(null);
  const [cloudDocCount, setCloudDocCount] = useState(0);
  const [cloudRevision, setCloudRevision] = useState(0);
  const [cloudAuthBusy, setCloudAuthBusy] = useState(false);
  const [cloudPendingOffline, setCloudPendingOffline] = useState(false);
  const [cloudStorageStatus, setCloudStorageStatus] = useState<CloudStorageStatus>('idle');
  const [cloudPendingMediaCount, setCloudPendingMediaCount] = useState(0);
  const [cloudDeletedItems, setCloudDeletedItems] = useState<DeletedCloudItemRecord[]>([]);

  const firebaseUserRef = useRef<FirebaseUser | null>(null);
  const cloudDeviceIdRef = useRef<string>(getOrCreateDeviceId());
  const cloudHydratedUidRef = useRef<string | null>(null);
  const cloudRevisionRef = useRef<number>(0);
  const cloudSyncInFlightRef = useRef<boolean>(false);
  const cloudDirtyWhileInFlightRef = useRef<boolean>(false);
  const cloudSyncTimerRef = useRef<number | null>(null);
  const cloudMediaFlushInFlightRef = useRef<boolean>(false);
  const cloudKnownIdsRef = useRef<Record<CloudCollectionName, Set<string>>>({
    projects: new Set(),
    scripts: new Set(),
    scriptVersions: new Set(),
    storyboardScenes: new Set(),
    storyboardVersions: new Set(),
    thumbnailConcepts: new Set(),
    references: new Set(),
    notes: new Set(),
    conversations: new Set(),
    youtubeSnapshots: new Set(),
    fileAssets: new Set(),
    notifications: new Set(),
    orchestrationRuns: new Set(),
  });
  const cloudFingerprintsRef = useRef<Map<string, string>>(new Map());
  const cloudPreviousSnapshotsRef = useRef<Map<string, Record<string, unknown>>>(new Map());
  const cloudSettingsFpRef = useRef<string>('');
  const suppressNextCloudPushRef = useRef<boolean>(false);
  const cloudPendingOfflineRef = useRef<boolean>(false);

  const initialLocalUi = useMemo(() => readLocalUiState(), []);
  const [activeSection, setActiveSection] = useState<NavSection>(
    () => getInitialSectionFromHash() || initialLocalUi.activeSection || 'home'
  );
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(
    () => initialLocalUi.selectedProjectId ?? null
  );
  const [selectedScriptId, setSelectedScriptId] = useState<string | null>(
    () => initialLocalUi.selectedScriptId ?? null
  );
  const [selectedReferenceId, setSelectedReferenceId] = useState<string | null>(
    () => initialLocalUi.selectedReferenceId ?? null
  );
  const [selectedThumbnailId, setSelectedThumbnailId] = useState<string | null>(
    () => initialLocalUi.selectedThumbnailId ?? null
  );
  const [selectedStoryboardSceneId, setSelectedStoryboardSceneId] = useState<string | null>(
    () => initialLocalUi.selectedStoryboardSceneId ?? null
  );
  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(
    () => initialLocalUi.selectedConversationId ?? null
  );
  const [selectedAnalyticsVideoId, setSelectedAnalyticsVideoId] = useState<string | null>(
    () => initialLocalUi.selectedAnalyticsVideoId ?? null
  );
  const [analyticsDateRange, setAnalyticsDateRange] = useState<'7d' | '28d' | '90d' | '365d'>(
    () => initialLocalUi.analyticsDateRange ?? '28d'
  );
  const [settingsSubView, setSettingsSubView] = useState<string | null>(null);
  const [editorWorkspaceOpen, setEditorWorkspaceOpen] = useState(false);

  const openEditorWorkspace = useCallback(() => {
    if (typeof window !== 'undefined' && window.location.search.includes('editorPreview=1')) {
      return;
    }
    setActiveSection('settings');
    setEditorWorkspaceOpen(true);
  }, []);

  const closeEditorWorkspace = useCallback(() => {
    setEditorWorkspaceOpen(false);
    setActiveSection('settings');
  }, []);

  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [hasPendingOfflineSync, setHasPendingOfflineSync] = useState(false);
  const [lastLocalSavedAt, setLastLocalSavedAt] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [justSyncedMessage, setJustSyncedMessage] = useState<string | null>(null);
  const pendingOfflineSyncRef = useRef(false);
  const syncedToastTimerRef = useRef<number | null>(null);

  const [pendingCreateTrigger, setPendingCreateTrigger] = useState<NavSection | null>(null);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [oauthConnecting, setOauthConnecting] = useState(false);
  const [oauthError, setOauthError] = useState('');
  const [apiStatus, setApiStatus] = useState<ApiConnectionStatus>({
    geminiConfigured: false,
    youtubeDataApiConfigured: false,
    youtubeAnalyticsOAuthReady: false,
    youtubeOAuthConfigured: false,
    youtubeSessionAuthenticated: false,
    activeModel: 'gemini-4-hydrogen',
  });

  const [tasks, setTasks] = useState<StudioTask[]>([]);
  const [cancellingTaskIds, setCancellingTaskIds] = useState<Record<string, boolean>>({});
  const [uploadQueue, setUploadQueue] = useState<UploadQueueItem[]>([]);
  const [assistantDrafts, setAssistantDrafts] = useState<Record<string, string>>(() => readLocalDrafts());

  const taskAbortControllersRef = useRef<Map<string, AbortController>>(new Map());
  const saveTimerRef = useRef<number | null>(null);
  const uiSaveTimerRef = useRef<number | null>(null);
  const storeRef = useRef<StudioStore>(store);
  const serverRevisionRef = useRef<number>(1);
  const lastServerSelectedThumbnailIdRef = useRef<string | null>(null);
  const isDirtyRef = useRef<boolean>(false);
  const savingInFlightRef = useRef<boolean>(false);

  useEffect(() => {
    storeRef.current = store;
  }, [store]);

  const setStoreAndMarkDirty = useCallback((updater: (prev: StudioStore) => StudioStore) => {
    isDirtyRef.current = true;
    setSaveStatus((prev) => (prev === 'saving' ? 'saving' : 'unsaved'));
    setSaveError(null);
    setStore(updater);
  }, []);

  const markUnsaved = useCallback(() => {
    setSaveStatus((prev) => (prev === 'saving' ? 'saving' : 'unsaved'));
    setSaveError(null);
  }, []);

  const refreshApiStatus = useCallback(async () => {
    try {
      const authHeaders = getOAuthSessionHeaders();
      const [statusRes, sessionRes] = await Promise.all([
        fetch('/api/status', { credentials: 'same-origin', cache: 'no-store', headers: authHeaders }),
        fetch('/api/auth/session', { credentials: 'same-origin', cache: 'no-store', headers: authHeaders }),
      ]);
      if (statusRes.ok) {
        const data = (await statusRes.json()) as ApiConnectionStatus;
        if (sessionRes.ok) {
          const sess = (await sessionRes.json()) as {
            authenticated?: boolean;
            expiresAt?: string;
            channelId?: string;
            channelTitle?: string;
            channelHandle?: string;
          };
          data.youtubeSessionAuthenticated = Boolean(sess.authenticated);
          if (!sess.authenticated && authHeaders['X-Studio-Session']) {
            setStoredOAuthSessionHandle(null);
          }
          if (sess.expiresAt) data.youtubeSessionExpiresAt = sess.expiresAt;
          if (sess.channelId) data.youtubeChannelId = sess.channelId;
          if (sess.channelTitle) data.youtubeChannelTitle = sess.channelTitle;
          if (sess.channelHandle) data.youtubeChannelHandle = sess.channelHandle;
        }
        setApiStatus(data);
      }
    } catch {
      // Preserve current status if network temporarily unavailable
    }
  }, []);

  const writeLocalMirror = useCallback(
    (payloadStore: StudioStore, pendingSync: boolean, syncedAtOverride?: string) => {
      const nowIso = new Date().toISOString();
      try {
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(payloadStore));
      } catch {
        // IndexedDB handles larger payloads beyond localStorage quota
      }
      pendingOfflineSyncRef.current = pendingSync;
      setHasPendingOfflineSync(pendingSync);
      setLastLocalSavedAt(nowIso);
      if (syncedAtOverride) {
        setLastSyncedAt(syncedAtOverride);
      }
      const activeCloudUid = firebaseUserRef.current?.uid;
      const scopeKey = activeCloudUid ? `user:${activeCloudUid}` : 'primary';
      void saveOfflineWorkspaceSnapshot(
        {
          store: payloadStore,
          pendingSync,
          lastLocalSavedAt: nowIso,
          lastSyncedRevision: serverRevisionRef.current,
          lastSyncedAt: syncedAtOverride,
        },
        scopeKey
      );
    },
    []
  );

  const flashSyncedNotice = useCallback((message: string) => {
    setJustSyncedMessage(message);
    if (syncedToastTimerRef.current) {
      window.clearTimeout(syncedToastTimerRef.current);
    }
    syncedToastTimerRef.current = window.setTimeout(() => {
      setJustSyncedMessage(null);
      syncedToastTimerRef.current = null;
    }, 3500);
  }, []);

  const persistStoreToServer = useCallback(
    async (payloadStore: StudioStore, opts?: { fromReconnect?: boolean }): Promise<void> => {
      if (savingInFlightRef.current) return;

      // Offline: save safely to IndexedDB + localStorage and mark pending sync
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        writeLocalMirror(payloadStore, true);
        setSaveStatus('local');
        setSaveError(null);
        return;
      }

      savingInFlightRef.current = true;
      const wasPending = pendingOfflineSyncRef.current || Boolean(opts?.fromReconnect);
      setSaveStatus(wasPending ? 'syncing' : 'saving');
      setSaveError(null);
      try {
        const bodyToSend: StudioStore = {
          ...payloadStore,
          revision: serverRevisionRef.current,
        };
        const res = await fetch('/api/studio', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(bodyToSend),
        });

        if (res.status === 409) {
          const conflictData = (await res.json()) as { serverStore?: StudioStore };
          if (conflictData.serverStore) {
            const merged = mergeAdditiveServerUpdates(storeRef.current, conflictData.serverStore);
            serverRevisionRef.current =
              conflictData.serverStore.revision ?? serverRevisionRef.current;
            storeRef.current = merged;
            setStore(merged);

            const retryRes = await fetch('/api/studio', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ...merged, revision: serverRevisionRef.current }),
            });
            if (retryRes.ok) {
              const retryJson = (await retryRes.json()) as {
                revision?: number;
                updatedAt?: string;
              };
              if (typeof retryJson.revision === 'number') {
                serverRevisionRef.current = retryJson.revision;
              }
              const syncedIso = retryJson.updatedAt || new Date().toISOString();
              isDirtyRef.current = false;
              writeLocalMirror(merged, false, syncedIso);
              setSaveStatus('saved');
              setLastSavedAt(syncedIso);
              if (wasPending) {
                flashSyncedNotice('Offline changes merged and synced to cloud');
              }
              return;
            }
          }
          throw new Error('Conflict resolving newer server edits');
        }

        if (!res.ok) {
          const errData = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(errData.error || `Save failed (HTTP ${res.status})`);
        }

        const data = (await res.json()) as { revision?: number; updatedAt?: string };
        if (typeof data.revision === 'number') {
          serverRevisionRef.current = data.revision;
        }
        const syncedIso = data.updatedAt || new Date().toISOString();
        isDirtyRef.current = false;
        writeLocalMirror(payloadStore, false, syncedIso);
        setSaveStatus('saved');
        setLastSavedAt(syncedIso);
        setSaveError(null);
        if (wasPending) {
          flashSyncedNotice('Offline changes synced to cloud');
        }
      } catch (err) {
        writeLocalMirror(payloadStore, true);
        if (isLikelyOfflineError(err)) {
          setSaveStatus('local');
          setSaveError(null);
        } else {
          setSaveStatus('error');
          setSaveError((err as Error).message || 'Could not sync changes — saved locally');
        }
      } finally {
        savingInFlightRef.current = false;
      }
    },
    [flashSyncedNotice, writeLocalMirror]
  );

  const saveNow = useCallback(async () => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    writeLocalMirror(storeRef.current, isDirtyRef.current || pendingOfflineSyncRef.current);
    await persistStoreToServer(storeRef.current);
  }, [persistStoreToServer, writeLocalMirror]);

  const syncLatestStoreFromServer = useCallback(async () => {
    try {
      const res = await fetch('/api/studio', { credentials: 'same-origin' });
      if (!res.ok) return;
      const serverData = (await res.json()) as StudioStore;
      serverRevisionRef.current = serverData.revision ?? serverRevisionRef.current;
      const incomingThumbId = serverData.uiState?.selectedThumbnailId ?? null;
      if (
        incomingThumbId &&
        incomingThumbId !== lastServerSelectedThumbnailIdRef.current &&
        serverData.thumbnailConcepts.some((t) => t.id === incomingThumbId)
      ) {
        lastServerSelectedThumbnailIdRef.current = incomingThumbId;
        setSelectedThumbnailId(incomingThumbId);
      }
      if (isDirtyRef.current) {
        const merged = mergeAdditiveServerUpdates(storeRef.current, serverData);
        setStore(merged);
      } else {
        setStore(serverData);
      }
    } catch {
      // Ignore transient sync error
    }
  }, []);

  // Initial load from IndexedDB/localStorage + server reconciliation (never overwrite newer offline edits)
  useEffect(() => {
    let cancelled = false;
    async function load() {
      const localSnapshot = await loadOfflineWorkspaceSnapshot(LOCAL_STORAGE_KEY);
      let serverStore: StudioStore | null = null;
      const browserOnline = typeof navigator === 'undefined' ? true : navigator.onLine !== false;

      if (browserOnline) {
        try {
          const res = await fetch('/api/studio', { credentials: 'same-origin' });
          if (res.ok) {
            serverStore = (await res.json()) as StudioStore;
          }
        } catch {
          // Offline or server unreachable — local snapshot will be restored below
        }
      }

      const reconciled = reconcileLoadedStores(
        localSnapshot,
        serverStore,
        mergeAdditiveServerUpdates
      );
      const loadedStore = reconciled.resolvedStore;

      if (cancelled) return;
      if (loadedStore) {
        serverRevisionRef.current = reconciled.revision;
        storeRef.current = loadedStore;
        setStore(loadedStore);
        setLastSavedAt(loadedStore.updatedAt || null);

        if (reconciled.shouldPushLocal) {
          isDirtyRef.current = true;
          pendingOfflineSyncRef.current = true;
          setHasPendingOfflineSync(true);
          setLastLocalSavedAt(localSnapshot?.lastLocalSavedAt || loadedStore.updatedAt || null);
          setSaveStatus(serverStore ? 'syncing' : 'local');
        } else {
          isDirtyRef.current = false;
          pendingOfflineSyncRef.current = false;
          setHasPendingOfflineSync(false);
          const syncedAt =
            serverStore?.updatedAt || localSnapshot?.lastSyncedAt || loadedStore.updatedAt || null;
          setLastSyncedAt(syncedAt);
          setLastLocalSavedAt(localSnapshot?.lastLocalSavedAt || syncedAt);
          setSaveStatus('saved');
          if (serverStore) {
            void saveOfflineWorkspaceSnapshot({
              store: serverStore,
              pendingSync: false,
              lastLocalSavedAt: new Date().toISOString(),
              lastSyncedRevision: serverStore.revision ?? 1,
              lastSyncedAt: serverStore.updatedAt || new Date().toISOString(),
            });
            try {
              localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(serverStore));
            } catch {
              // Ignore quota errors
            }
          }
        }

        const localUi = readLocalUiState();
        const mergedUi: StudioUiState = {
          ...(loadedStore.uiState || {}),
          ...localUi,
        };
        const hashSection = getInitialSectionFromHash();
        if (hashSection) {
          setActiveSection(hashSection);
        } else if (mergedUi.activeSection && VALID_SECTIONS.includes(mergedUi.activeSection)) {
          setActiveSection(mergedUi.activeSection);
        }

        const projMode = loadedStore.settings?.defaultProjectMode || 'auto';
        if (projMode === 'none') {
          setSelectedProjectId(null);
        } else if (
          projMode === 'specific' &&
          loadedStore.settings?.defaultProjectId &&
          loadedStore.projects.some(
            (p) => p.id === loadedStore.settings.defaultProjectId && !p.archivedAt
          )
        ) {
          setSelectedProjectId(loadedStore.settings.defaultProjectId);
        } else if (
          mergedUi.selectedProjectId !== undefined &&
          (mergedUi.selectedProjectId === null ||
            loadedStore.projects.some((p) => p.id === mergedUi.selectedProjectId && !p.archivedAt))
        ) {
          setSelectedProjectId(mergedUi.selectedProjectId);
        }

        if (
          mergedUi.selectedScriptId &&
          loadedStore.scripts.some((s) => s.id === mergedUi.selectedScriptId)
        ) {
          setSelectedScriptId(mergedUi.selectedScriptId);
        } else {
          setSelectedScriptId(loadedStore.scripts[0]?.id ?? null);
        }

        if (
          mergedUi.selectedReferenceId &&
          loadedStore.references.some((r) => r.id === mergedUi.selectedReferenceId)
        ) {
          setSelectedReferenceId(mergedUi.selectedReferenceId);
        }

        lastServerSelectedThumbnailIdRef.current = loadedStore.uiState?.selectedThumbnailId ?? null;
        if (
          mergedUi.selectedThumbnailId &&
          loadedStore.thumbnailConcepts.some((t) => t.id === mergedUi.selectedThumbnailId)
        ) {
          setSelectedThumbnailId(mergedUi.selectedThumbnailId);
        } else {
          setSelectedThumbnailId(loadedStore.thumbnailConcepts[0]?.id ?? null);
        }

        if (
          mergedUi.selectedStoryboardSceneId &&
          loadedStore.storyboardScenes.some((s) => s.id === mergedUi.selectedStoryboardSceneId)
        ) {
          setSelectedStoryboardSceneId(mergedUi.selectedStoryboardSceneId);
        } else {
          setSelectedStoryboardSceneId(loadedStore.storyboardScenes[0]?.id ?? null);
        }

        if (
          mergedUi.selectedConversationId &&
          loadedStore.conversations.some((c) => c.id === mergedUi.selectedConversationId)
        ) {
          setSelectedConversationId(mergedUi.selectedConversationId);
        } else {
          setSelectedConversationId(loadedStore.conversations[0]?.id ?? null);
        }

        if (mergedUi.selectedAnalyticsVideoId !== undefined) {
          setSelectedAnalyticsVideoId(mergedUi.selectedAnalyticsVideoId ?? null);
        }
        if (mergedUi.analyticsDateRange) {
          setAnalyticsDateRange(mergedUi.analyticsDateRange);
        }
      }

      setIsLoaded(true);
    }
    load();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    refreshApiStatus();
  }, [refreshApiStatus]);

  // Track online/offline transitions & automatically sync pending local edits on reconnect
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      void refreshApiStatus();
      if (isDirtyRef.current || pendingOfflineSyncRef.current) {
        void persistStoreToServer(storeRef.current, { fromReconnect: true });
      }
    };
    const handleOffline = () => {
      setIsOnline(false);
      if (isDirtyRef.current || pendingOfflineSyncRef.current) {
        writeLocalMirror(storeRef.current, true);
        setSaveStatus('local');
        setSaveError(null);
      }
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [persistStoreToServer, refreshApiStatus, writeLocalMirror]);

  // Debounced auto-save for studio store mutations + instant IndexedDB/localStorage backup
  useEffect(() => {
    if (!isLoaded) return;
    const pending = isDirtyRef.current || pendingOfflineSyncRef.current;
    writeLocalMirror(store, pending);

    if (!pending) return;
    if (store.settings?.autoSaveEnabled === false) return;

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setSaveStatus('local');
      setSaveError(null);
      return;
    }

    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      void persistStoreToServer(store);
    }, 400);
  }, [store, isLoaded, persistStoreToServer, writeLocalMirror]);

  // Format user-friendly Firestore error messages (including free-tier quota reset notice)
  const formatCloudError = useCallback((err: unknown): string => {
    if (isFirestoreQuotaError(err)) {
      return `Cloud Firestore daily free-tier quota exceeded (resets midnight Pacific). Local offline edits remain safe. Upgrade: https://console.firebase.google.com/project/${firebaseProjectInfo.projectId}/firestore/databases/${firebaseProjectInfo.firestoreDatabaseId}/data?openUpgradeDialog=true`;
    }
    const raw = err instanceof Error ? err.message : String(err || 'Cloud sync failed.');
    try {
      const parsed = JSON.parse(raw) as { error?: string; operationType?: string; path?: string };
      if (parsed && typeof parsed.error === 'string') {
        return parsed.error;
      }
    } catch {
      // plain string message
    }
    return raw;
  }, []);

  const hydrateCloudWorkspaceRef = useRef<
    ((fbUser: FirebaseUser, opts?: { isRemoteUpdate?: boolean; isAccountSwitch?: boolean }) => Promise<void>) | null
  >(null);

  const refreshDeletedCloudItems = useCallback(async () => {
    const fbUser = firebaseUserRef.current;
    if (!fbUser || !fbUser.emailVerified) {
      setCloudDeletedItems([]);
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    try {
      const items = await loadDeletedCloudItems(fbUser.uid);
      if (firebaseUserRef.current?.uid === fbUser.uid) {
        setCloudDeletedItems(items);
      }
    } catch {
      // Non-blocking
    }
  }, []);

  // Push only changed/created/deleted records for the authenticated Firebase user
  const pushStoreDiffToCloud = useCallback(
    async (
      targetStore: StudioStore,
      opts?: { allowDeletes?: boolean; migratedAt?: string; noticeOnSuccess?: string; skipRevisionCheck?: boolean }
    ): Promise<{ ok: boolean; written?: number; error?: string }> => {
      const fbUser = firebaseUserRef.current;
      if (!fbUser || !fbUser.emailVerified) {
        return { ok: false, error: 'Sign in with a verified Google account to sync to the cloud.' };
      }
      if (cloudHydratedUidRef.current !== fbUser.uid) {
        return { ok: false, error: 'Cloud workspace is still initializing.' };
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        cloudPendingOfflineRef.current = true;
        setCloudPendingOffline(true);
        setCloudSyncStatus('pending_offline');
        setCloudSyncError(null);
        writeLocalMirror(targetStore, true);
        return { ok: false, error: 'Offline — changes queued locally for cloud sync.' };
      }
      if (cloudSyncInFlightRef.current) {
        // Queue a follow-up push so concurrent edits made mid-sync are never dropped
        cloudDirtyWhileInFlightRef.current = true;
        return { ok: true, written: 0 };
      }

      cloudSyncInFlightRef.current = true;
      cloudDirtyWhileInFlightRef.current = false;
      setCloudSyncStatus('syncing');
      setCloudSyncError(null);
      try {
        const res = await syncStoreDiffToFirestore({
          user: fbUser,
          store: targetStore,
          deviceId: cloudDeviceIdRef.current,
          currentRevision: cloudRevisionRef.current,
          knownIdsByCollection: cloudKnownIdsRef.current,
          fingerprints: cloudFingerprintsRef.current,
          lastSettingsFingerprint: cloudSettingsFpRef,
          allowDeletes: opts?.allowDeletes,
          migratedAt: opts?.migratedAt,
          checkRemoteRevision: !opts?.skipRevisionCheck,
          previousSnapshots: cloudPreviousSnapshotsRef.current,
        });

        // Another device wrote a newer revision first — merge non-destructively instead of overwriting!
        if (res.remoteConflictRevision) {
          cloudPendingOfflineRef.current = true;
          setCloudPendingOffline(true);
          writeLocalMirror(targetStore, true);
          cloudSyncInFlightRef.current = false;
          if (hydrateCloudWorkspaceRef.current) {
            await hydrateCloudWorkspaceRef.current(fbUser);
          }
          return { ok: true, written: 0 };
        }

        cloudRevisionRef.current = res.revision;
        setCloudRevision(res.revision);
        let count = 0;
        for (const s of Object.values(cloudKnownIdsRef.current)) {
          count += s.size;
        }
        setCloudDocCount(count);
        cloudPendingOfflineRef.current = false;
        setCloudPendingOffline(false);
        const nowIso = new Date().toISOString();
        setCloudLastSyncedAt(nowIso);
        setCloudSyncStatus('synced');
        setCloudSyncError(null);
        writeLocalMirror(targetStore, false, nowIso);
        if (res.archivedDeletedCount > 0) {
          void refreshDeletedCloudItems();
        }
        if (opts?.noticeOnSuccess && (res.writtenCount > 0 || res.deletedCount > 0)) {
          flashSyncedNotice(opts.noticeOnSuccess);
        }
        return { ok: true, written: res.writtenCount };
      } catch (err) {
        if (isLikelyOfflineError(err)) {
          cloudPendingOfflineRef.current = true;
          setCloudPendingOffline(true);
          setCloudSyncStatus('pending_offline');
          setCloudSyncError(null);
          writeLocalMirror(targetStore, true);
          return { ok: false, error: 'Offline — saved locally, will sync on reconnect.' };
        }
        const msg = formatCloudError(err);
        setCloudSyncStatus(isFirestoreQuotaError(err) ? 'quota_exceeded' : 'error');
        setCloudSyncError(msg);
        return { ok: false, error: msg };
      } finally {
        cloudSyncInFlightRef.current = false;
        if (cloudDirtyWhileInFlightRef.current) {
          cloudDirtyWhileInFlightRef.current = false;
          if (cloudSyncTimerRef.current) {
            window.clearTimeout(cloudSyncTimerRef.current);
          }
          cloudSyncTimerRef.current = window.setTimeout(() => {
            void pushStoreDiffToCloud(storeRef.current);
          }, 800);
        }
      }
    },
    [flashSyncedNotice, formatCloudError, refreshDeletedCloudItems, writeLocalMirror]
  );

  // Pull remote cloud workspace and safely merge with local state (used on sign-in & cross-device updates)
  const hydrateCloudWorkspaceForUser = useCallback(
    async (
      fbUser: FirebaseUser,
      opts?: { isRemoteUpdate?: boolean; isAccountSwitch?: boolean }
    ) => {
      if (!fbUser.emailVerified) {
        setCloudSyncStatus('error');
        setCloudSyncError('Please sign in with a verified Google account email to use Cloud Sync.');
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        const cached = await loadOfflineWorkspaceSnapshot(LOCAL_STORAGE_KEY, `user:${fbUser.uid}`);
        if (cached?.store) {
          suppressNextCloudPushRef.current = true;
          storeRef.current = cached.store;
          setStore(cached.store);
        }
        cloudHydratedUidRef.current = fbUser.uid;
        cloudPendingOfflineRef.current = Boolean(cached?.pendingSync);
        setCloudSyncStatus(cached?.pendingSync ? 'pending_offline' : 'synced');
        return;
      }

      if (!opts?.isRemoteUpdate) {
        setCloudSyncStatus('loading');
      }
      setCloudSyncError(null);
      try {
        const loaded = await loadUserCloudWorkspace(fbUser.uid);
        // Ignore stale async response if user signed out or switched accounts mid-flight
        if (firebaseUserRef.current?.uid !== fbUser.uid) return;

        cloudKnownIdsRef.current = loaded.knownIdsByCollection;
        cloudFingerprintsRef.current = loaded.fingerprints;
        // Seed previousSnapshots map so any future deletion is captured in users/{uid}/deletedItems
        const prevSnaps = new Map<string, Record<string, unknown>>();
        for (const spec of CLOUD_COLLECTION_SPECS) {
          const list = loaded.store[spec.storeKey];
          if (!Array.isArray(list)) continue;
          for (const entry of list as unknown as Record<string, unknown>[]) {
            if (entry && typeof entry.id === 'string' && entry.id) {
              prevSnaps.set(`${spec.collectionName}/${sanitizeFirestoreId(entry.id)}`, entry);
            }
          }
        }
        cloudPreviousSnapshotsRef.current = prevSnaps;
        cloudRevisionRef.current = loaded.profile.revision;
        setCloudRevision(loaded.profile.revision);
        setCloudDocCount(loaded.totalDocs);

        const accountCached = await loadOfflineWorkspaceSnapshot(
          LOCAL_STORAGE_KEY,
          `user:${fbUser.uid}`
        );
        const hasPendingForAccount = Boolean(accountCached?.pendingSync || cloudPendingOfflineRef.current);

        // Strict account isolation: when switching to an account that ALREADY has cloud data
        // and no pending offline edits for THAT account, adopt its cloud workspace cleanly
        // so another user's local records never bleed into it.
        const cloudHasData = loaded.profile.exists && loaded.totalDocs > 0;
        let nextStore: StudioStore;
        let shouldPushBack = false;
        let migrationStamp: string | undefined;

        if (opts?.isAccountSwitch && cloudHasData && !hasPendingForAccount) {
          const base = createInitialStudioStore();
          nextStore = {
            ...base,
            projects: loaded.store.projects ?? [],
            scripts: loaded.store.scripts ?? [],
            scriptVersions: loaded.store.scriptVersions ?? [],
            storyboardScenes: loaded.store.storyboardScenes ?? [],
            storyboardVersions: loaded.store.storyboardVersions ?? [],
            thumbnailConcepts: loaded.store.thumbnailConcepts ?? [],
            references: loaded.store.references ?? [],
            notes: loaded.store.notes ?? [],
            conversations: loaded.store.conversations ?? [],
            youtubeSnapshots: loaded.store.youtubeSnapshots ?? [],
            fileAssets: loaded.store.fileAssets ?? [],
            notifications: loaded.store.notifications ?? [],
            orchestrationRuns: loaded.store.orchestrationRuns ?? [],
            settings: loaded.store.settings
              ? { ...createDefaultUserSettings(), ...loaded.store.settings }
              : createDefaultUserSettings(),
            uiState: loaded.store.uiState ?? {},
            updatedAt: new Date().toISOString(),
          };
        } else {
          const localSource =
            hasPendingForAccount && accountCached?.store ? accountCached.store : storeRef.current;
          const { mergedStore, localOnlyCount } = mergeLocalAndCloudWorkspace({
            localStore: localSource,
            cloudStore: loaded.store,
            cloudHasData,
            preferLocalOnTie: hasPendingForAccount || !opts?.isRemoteUpdate,
          });
          nextStore = mergedStore;
          if (!loaded.profile.exists || localOnlyCount > 0 || hasPendingForAccount) {
            shouldPushBack = true;
            if (!loaded.profile.exists) {
              migrationStamp = new Date().toISOString();
            }
          }
        }

        cloudHydratedUidRef.current = fbUser.uid;
        suppressNextCloudPushRef.current = true;
        storeRef.current = nextStore;
        setStore(nextStore);
        const nowIso = new Date().toISOString();
        writeLocalMirror(nextStore, shouldPushBack, shouldPushBack ? undefined : nowIso);

        // Keep Express server working mirror aligned for AI tools
        void persistStoreToServer(nextStore);

        if (shouldPushBack && !opts?.isRemoteUpdate) {
          await pushStoreDiffToCloud(nextStore, {
            allowDeletes: false,
            migratedAt: migrationStamp,
            skipRevisionCheck: true,
            noticeOnSuccess: migrationStamp
              ? 'Local workspace safely migrated to Cloud Firestore'
              : 'Local & cloud workspaces merged and synced',
          });
        } else {
          cloudPendingOfflineRef.current = false;
          setCloudPendingOffline(false);
          setCloudLastSyncedAt(nowIso);
          setCloudSyncStatus('synced');
          if (opts?.isRemoteUpdate) {
            flashSyncedNotice('Workspace updated from another device');
          }
        }
        void refreshDeletedCloudItems();
      } catch (err) {
        if (isLikelyOfflineError(err)) {
          setCloudSyncStatus('pending_offline');
          setCloudSyncError(null);
          return;
        }
        const msg = formatCloudError(err);
        setCloudSyncStatus(isFirestoreQuotaError(err) ? 'quota_exceeded' : 'error');
        setCloudSyncError(msg);
      }
    },
    [flashSyncedNotice, formatCloudError, persistStoreToServer, pushStoreDiffToCloud, writeLocalMirror]
  );

  // Subscribe to Firebase Auth state & attach single-document cross-device revision listener
  useEffect(() => {
    let revisionUnsub: (() => void) | null = null;
    let prevUid: string | null = null;

    const authUnsub = onAuthStateChanged(auth, (fbUser) => {
      if (revisionUnsub) {
        revisionUnsub();
        revisionUnsub = null;
      }

      const isAccountSwitch = Boolean(prevUid && fbUser && prevUid !== fbUser.uid);
      prevUid = fbUser?.uid ?? null;
      firebaseUserRef.current = fbUser;
      setCloudAuthReady(true);

      if (!fbUser) {
        clearCachedYouTubeAccessToken();
        cloudHydratedUidRef.current = null;
        cloudRevisionRef.current = 0;
        cloudFingerprintsRef.current.clear();
        cloudPreviousSnapshotsRef.current.clear();
        cloudSettingsFpRef.current = '';
        cloudPendingOfflineRef.current = false;
        setCloudPendingOffline(false);
        setCloudUser(null);
        setCloudSyncStatus('signed_out');
        setCloudSyncError(null);
        setCloudDocCount(0);
        setCloudRevision(0);
        setCloudDeletedItems([]);
        setCloudPendingMediaCount(0);
        setCloudStorageStatus('idle');
        return;
      }

      setCloudUser({
        uid: fbUser.uid,
        email: fbUser.email,
        displayName: fbUser.displayName,
        photoURL: fbUser.photoURL,
        emailVerified: fbUser.emailVerified,
      });

      if (isLoaded) {
        void hydrateCloudWorkspaceForUser(fbUser, { isAccountSwitch });
      }

      // Single lightweight real-time listener for instant cross-device updates
      if (fbUser.emailVerified) {
        revisionUnsub = subscribeToWorkspaceRevision(
          fbUser.uid,
          cloudDeviceIdRef.current,
          (remoteRev) => {
            if (remoteRev > cloudRevisionRef.current && !cloudSyncInFlightRef.current) {
              void hydrateCloudWorkspaceForUser(fbUser, { isRemoteUpdate: true });
            }
          },
          (err) => {
            if (!isLikelyOfflineError(err)) {
              setCloudSyncStatus(isFirestoreQuotaError(err) ? 'quota_exceeded' : 'error');
              setCloudSyncError(formatCloudError(err));
            }
          }
        );
      }
    });

    return () => {
      authUnsub();
      if (revisionUnsub) revisionUnsub();
    };
  }, [formatCloudError, hydrateCloudWorkspaceForUser, isLoaded]);

  // If Firebase Auth restored session before initial local store finished loading, hydrate once ready
  useEffect(() => {
    const fbUser = firebaseUserRef.current;
    if (isLoaded && fbUser && fbUser.emailVerified && cloudHydratedUidRef.current !== fbUser.uid) {
      void hydrateCloudWorkspaceForUser(fbUser);
    }
  }, [isLoaded, hydrateCloudWorkspaceForUser]);

  // Debounced (1.4s) quota-efficient diff sync to Cloud Firestore on store changes
  useEffect(() => {
    if (!isLoaded) return;
    const fbUser = firebaseUserRef.current;
    if (!fbUser || !fbUser.emailVerified) return;
    if (cloudHydratedUidRef.current !== fbUser.uid) return;

    if (suppressNextCloudPushRef.current) {
      suppressNextCloudPushRef.current = false;
      return;
    }

    if (store.settings?.autoSaveEnabled === false) return;

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      cloudPendingOfflineRef.current = true;
      setCloudSyncStatus('pending_offline');
      return;
    }

    if (cloudSyncTimerRef.current) {
      window.clearTimeout(cloudSyncTimerRef.current);
    }
    cloudSyncTimerRef.current = window.setTimeout(() => {
      void pushStoreDiffToCloud(storeRef.current);
    }, 1400);

    return () => {
      if (cloudSyncTimerRef.current) {
        window.clearTimeout(cloudSyncTimerRef.current);
      }
    };
  }, [store, isLoaded, pushStoreDiffToCloud]);

  useEffect(() => {
    hydrateCloudWorkspaceRef.current = hydrateCloudWorkspaceForUser;
  }, [hydrateCloudWorkspaceForUser]);

  const [localFileBlobIds, setLocalFileBlobIds] = useState<string[]>([]);

  const getActiveBlobUid = useCallback((): string => {
    const fbUser = firebaseUserRef.current;
    return fbUser?.uid || 'guest';
  }, []);

  const refreshLocalFileBlobIds = useCallback(async () => {
    const uid = getActiveBlobUid();
    const ids = await listLocalFileBlobIds(uid);
    setLocalFileBlobIds(ids);
  }, [getActiveBlobUid]);

  const getLocalReferenceBlob = useCallback(
    async (referenceId: string): Promise<LocalFileBlobRecord | null> => {
      const uid = getActiveBlobUid();
      return getLocalFileBlob(uid, referenceId);
    },
    [getActiveBlobUid]
  );

  // Spark-Plan Media Retention: Save actual binary File/Blob strictly to per-account local IndexedDB.
  // Never attempt Firebase Storage uploads (Spark plan has Auth + Firestore only).
  // Firestore synchronizes ONLY structured file metadata (name, type, size, folder, timestamps, ownerId).
  const uploadReferenceBinaryToCloudStorage = useCallback(
    async (
      file: Blob & { name?: string },
      item: ReferenceItem,
      opts?: { fileName?: string; mimeType?: string; projectId?: string; sourceKind?: 'upload' | 'camera' }
    ): Promise<{ durableUrl?: string; storagePath?: string; status: 'synced' | 'pending' | 'local_only' }> => {
      const fbUser = firebaseUserRef.current;
      const blobUid = fbUser?.uid || 'guest';
      const fileName = opts?.fileName || file.name || item.fileName || 'file';
      const mimeType = opts?.mimeType || file.type || item.mimeType || 'application/octet-stream';
      const nowIso = new Date().toISOString();

      const saved = await saveLocalFileBlob({
        uid: blobUid,
        referenceId: item.id,
        fileName,
        mimeType,
        blob: file,
      });

      if (saved) {
        setLocalFileBlobIds((prev) => (prev.includes(item.id) ? prev : [...prev, item.id]));
      }

      setCloudStorageStatus('unavailable');
      setStore((prev) => ({
        ...prev,
        references: prev.references.map((r) =>
          r.id === item.id
            ? {
                ...r,
                ownerId: fbUser?.uid || r.ownerId,
                cloudUploadStatus: 'local_only' as const,
                localBlobSavedAt: saved ? nowIso : r.localBlobSavedAt,
                updatedAt: nowIso,
              }
            : r
        ),
      }));

      return { status: 'local_only' };
    },
    []
  );

  // Spark-plan mode: Firebase Storage is disabled; no cloud binary upload retry queue is executed.
  const retryPendingMediaUploads = useCallback(async (): Promise<{
    uploaded: number;
    remaining: number;
  }> => {
    setCloudStorageStatus('unavailable');
    setCloudPendingMediaCount(0);
    return { uploaded: 0, remaining: 0 };
  }, []);

  // Refresh per-account local IndexedDB file blob index whenever authenticated user changes
  useEffect(() => {
    const uid = cloudUser?.uid || 'guest';
    setCloudStorageStatus('unavailable');
    setCloudPendingMediaCount(0);
    void listLocalFileBlobIds(uid).then((ids) => {
      setLocalFileBlobIds(ids);
    });
    if (cloudUser?.uid) {
      void listPendingMediaUploads(cloudUser.uid).then((legacy) => {
        if (legacy.length > 0) {
          // Migrate any legacy pending_media_uploads blobs into per-user local_file_blobs safely
          void Promise.all(
            legacy.map((rec) =>
              saveLocalFileBlob({
                uid: cloudUser.uid,
                referenceId: rec.referenceId,
                fileName: rec.fileName,
                mimeType: rec.mimeType,
                blob: rec.blob,
              })
            )
          ).then(() => listLocalFileBlobIds(cloudUser.uid).then(setLocalFileBlobIds));
        }
      });
    }
  }, [cloudUser?.uid]);

  // Custom Storage Folders (reuses existing `users/{uid}/fileAssets` Firestore subcollection)
  const createStorageFolder = useCallback(
    (
      name: string,
      options?: { projectId?: string; parentFolderId?: string }
    ): WorkspaceFileAsset | null => {
      const trimmed = name.trim().slice(0, 80);
      if (!trimmed) return null;
      const nowIso = new Date().toISOString();
      const id = createId('fld');
      const ownerId = firebaseUserRef.current?.uid;
      const folder: WorkspaceFileAsset = {
        id,
        title: trimmed,
        fileName: trimmed,
        kind: 'folder',
        sourceModule: 'references',
        projectId: options?.projectId,
        parentFolderId: options?.parentFolderId,
        ownerId,
        linkedEntityType: 'folder',
        linkedEntityId: id,
        cloudUploadStatus: 'local_only',
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      setStoreAndMarkDirty((prev) => ({
        ...prev,
        fileAssets: [folder, ...(prev.fileAssets ?? [])],
      }));
      return folder;
    },
    [setStoreAndMarkDirty]
  );

  const renameStorageFolder = useCallback(
    (folderId: string, nextName: string): boolean => {
      const trimmed = nextName.trim().slice(0, 80);
      if (!trimmed) return false;
      let found = false;
      const nowIso = new Date().toISOString();
      setStoreAndMarkDirty((prev) => ({
        ...prev,
        fileAssets: (prev.fileAssets ?? []).map((asset) => {
          if (asset.id === folderId && asset.kind === 'folder') {
            found = true;
            return { ...asset, title: trimmed, fileName: trimmed, updatedAt: nowIso };
          }
          return asset;
        }),
      }));
      return found;
    },
    [setStoreAndMarkDirty]
  );

  const deleteStorageFolder = useCallback(
    (folderId: string): boolean => {
      let existed = false;
      const nowIso = new Date().toISOString();
      setStoreAndMarkDirty((prev) => {
        const nextAssets = (prev.fileAssets ?? []).filter((asset) => {
          if (asset.id === folderId && asset.kind === 'folder') {
            existed = true;
            return false;
          }
          return true;
        });
        return {
          ...prev,
          fileAssets: nextAssets,
          references: prev.references.map((r) =>
            r.customFolderId === folderId
              ? { ...r, customFolderId: undefined, updatedAt: nowIso }
              : r
          ),
        };
      });
      return existed;
    },
    [setStoreAndMarkDirty]
  );

  // Firestore-synced YouTube Analytics snapshots (metrics/notes only — never OAuth tokens)
  const saveYouTubeSnapshot = useCallback(
    (input: {
      channelId?: string;
      channelTitle?: string;
      channelHandle?: string;
      videoId?: string;
      videoTitle?: string;
      projectId?: string;
      dateRange: '7d' | '28d' | '90d' | '365d';
      summary: string;
      notes?: string;
      totals?: Record<string, unknown>;
    }): YouTubeAnalyticsSnapshot => {
      const safeTotals: Record<string, unknown> | undefined = input.totals
        ? Object.fromEntries(
            Object.entries(input.totals).filter(
              ([k]) => !/token|secret|password|cookie|authorization/i.test(k)
            )
          )
        : undefined;
      const snapshot: YouTubeAnalyticsSnapshot = {
        id: createId('yts'),
        ownerId: firebaseUserRef.current?.uid,
        channelId: input.channelId,
        channelTitle: input.channelTitle,
        channelHandle: input.channelHandle,
        videoId: input.videoId,
        videoTitle: input.videoTitle,
        projectId: input.projectId,
        dateRange: input.dateRange,
        capturedAt: new Date().toISOString(),
        summary: input.summary.trim().slice(0, 600),
        notes: input.notes?.trim().slice(0, 2000) || undefined,
        totals: safeTotals,
      };
      setStoreAndMarkDirty((prev) => ({
        ...prev,
        youtubeSnapshots: [snapshot, ...(prev.youtubeSnapshots ?? [])].slice(0, 120),
      }));
      return snapshot;
    },
    [setStoreAndMarkDirty]
  );

  const deleteYouTubeSnapshot = useCallback(
    (snapshotId: string) => {
      setStoreAndMarkDirty((prev) => ({
        ...prev,
        youtubeSnapshots: (prev.youtubeSnapshots ?? []).filter((s) => s.id !== snapshotId),
      }));
    },
    [setStoreAndMarkDirty]
  );

  // Flush pending offline Firestore edits & queued media automatically on reconnect or tab focus
  useEffect(() => {
    const handleCloudReconnect = () => {
      const fbUser = firebaseUserRef.current;
      if (!fbUser || !fbUser.emailVerified) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (cloudPendingOfflineRef.current) {
        void hydrateCloudWorkspaceForUser(fbUser);
      }
      void retryPendingMediaUploads();
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        handleCloudReconnect();
      }
    };
    window.addEventListener('online', handleCloudReconnect);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('online', handleCloudReconnect);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [hydrateCloudWorkspaceForUser, retryPendingMediaUploads]);

  const restoreDeletedCloudItem = useCallback(
    async (deletedId: string): Promise<{ ok: boolean; title?: string; error?: string }> => {
      const fbUser = firebaseUserRef.current;
      if (!fbUser || !fbUser.emailVerified) {
        return { ok: false, error: 'Sign in to Cloud Sync to restore deleted items.' };
      }
      const target = cloudDeletedItems.find((d) => d.id === deletedId);
      if (!target) {
        return { ok: false, error: 'Deleted record not found.' };
      }
      const spec = CLOUD_COLLECTION_SPECS.find((s) => s.collectionName === target.sourceCollection);
      if (!spec) {
        return { ok: false, error: 'Unsupported collection for recovery.' };
      }
      const nowIso = new Date().toISOString();
      const restoredPayload = {
        ...target.snapshot,
        id: target.originalId,
        updatedAt: nowIso,
      };
      setStoreAndMarkDirty((prev) => {
        const list = Array.isArray(prev[spec.storeKey])
          ? ([...(prev[spec.storeKey] as unknown as Array<{ id: string }>)] as Array<{ id: string }>)
          : [];
        const filtered = list.filter((x) => x.id !== target.originalId);
        return {
          ...prev,
          [spec.storeKey]: [restoredPayload, ...filtered],
        };
      });
      try {
        await removeDeletedCloudItem(fbUser.uid, deletedId);
        setCloudDeletedItems((prev) => prev.filter((d) => d.id !== deletedId));
      } catch {
        // Record is already restored into workspace; trash entry can be removed later
      }
      flashSyncedNotice(`Restored "${target.title}" from recovery vault`);
      return { ok: true, title: target.title };
    },
    [cloudDeletedItems, flashSyncedNotice, setStoreAndMarkDirty]
  );

  const registerYouTubeAccessTokenSession = useCallback(
    async (
      accessToken: string,
      options?: { warnIfAnalyticsScopeMissing?: boolean }
    ): Promise<{ ok: boolean; error?: string }> => {
      const isTopLevelWindow = (() => {
        try {
          return window.self === window.top;
        } catch {
          return false;
        }
      })();
      try {
        const sessionRes = await fetch('/api/auth/youtube/firebase-session', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({
            embeddedInIframe: !isTopLevelWindow,
          }),
        });

        const sessionData = (await sessionRes.json().catch(() => ({}))) as {
          authenticated?: boolean;
          sessionHandle?: string;
          scope?: string;
          error?: string;
        };

        if (!sessionRes.ok || !sessionData.authenticated) {
          clearCachedYouTubeAccessToken();
          setStoredOAuthSessionHandle(null);
          return {
            ok: false,
            error: sessionData.error || 'Unable to verify YouTube authorization. Please try again.',
          };
        }

        if (sessionData.sessionHandle) {
          setStoredOAuthSessionHandle(sessionData.sessionHandle);
        }

        const grantedScope = sessionData.scope || '';
        if (options?.warnIfAnalyticsScopeMissing && grantedScope && !grantedScope.includes('yt-analytics')) {
          setOauthError(
            'Google sign-in succeeded, but YouTube Analytics permission was not granted. Click Switch Account and check the YouTube Analytics permission box.'
          );
        }

        await refreshApiStatus();
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error: (err as Error).message || 'Unable to register YouTube authorization.',
        };
      }
    },
    [refreshApiStatus]
  );

  const signInCloudSync = useCallback(async () => {
    setCloudAuthBusy(true);
    setCloudSyncError(null);
    setOauthError('');
    try {
      const { user, accessToken } = await signInFirebaseWithGoogleAndYouTube();
      if (accessToken) {
        await registerYouTubeAccessTokenSession(accessToken, {
          warnIfAnalyticsScopeMissing: false,
        });
      }
      return { ok: true, email: user.email };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Cloud Sign-In was cancelled or failed.';
      setCloudSyncError(msg);
      return { ok: false, error: msg };
    } finally {
      setCloudAuthBusy(false);
    }
  }, [registerYouTubeAccessTokenSession]);

  const signOutCloudSync = useCallback(async () => {
    setCloudAuthBusy(true);
    setCloudSyncError(null);
    try {
      if (cloudSyncTimerRef.current) {
        window.clearTimeout(cloudSyncTimerRef.current);
        cloudSyncTimerRef.current = null;
      }
      await signOutFirebase();
    } finally {
      setCloudAuthBusy(false);
    }
  }, []);

  const syncCloudNow = useCallback(async () => {
    if (cloudSyncTimerRef.current) {
      window.clearTimeout(cloudSyncTimerRef.current);
      cloudSyncTimerRef.current = null;
    }
    await retryPendingMediaUploads();
    return pushStoreDiffToCloud(storeRef.current, {
      noticeOnSuccess: 'Workspace synced to Cloud Firestore',
    });
  }, [pushStoreDiffToCloud, retryPendingMediaUploads]);

  // Persist UI navigation & selection state locally & to server so reloading restores the exact workspace
  useEffect(() => {
    if (!isLoaded) return;
    const uiState: StudioUiState = {
      activeSection,
      selectedProjectId,
      selectedScriptId,
      selectedReferenceId,
      selectedThumbnailId,
      selectedStoryboardSceneId,
      selectedConversationId,
      selectedAnalyticsVideoId,
      analyticsDateRange,
    };
    try {
      localStorage.setItem(UI_STATE_STORAGE_KEY, JSON.stringify(uiState));
    } catch {
      // Ignore
    }
    if (uiSaveTimerRef.current) {
      window.clearTimeout(uiSaveTimerRef.current);
    }
    uiSaveTimerRef.current = window.setTimeout(() => {
      fetch('/api/studio/ui-state', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(uiState),
      }).catch(() => {
        // LocalStorage copy remains intact
      });
    }, 250);
  }, [
    isLoaded,
    activeSection,
    selectedProjectId,
    selectedScriptId,
    selectedReferenceId,
    selectedThumbnailId,
    selectedStoryboardSceneId,
    selectedConversationId,
    selectedAnalyticsVideoId,
    analyticsDateRange,
  ]);

  // Warn only if genuinely unsaved edits remain when closing tab
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isDirtyRef.current || saveStatus === 'saving' || saveStatus === 'unsaved') {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [saveStatus]);

  // Subscribe to Global Task Manager Server-Sent Events stream
  useEffect(() => {
    let es: EventSource | null = null;
    let pollTimer: number | null = null;

    const loadTasksFallback = async () => {
      try {
        const res = await fetch('/api/tasks', { credentials: 'same-origin' });
        if (res.ok) {
          const data = (await res.json()) as { tasks?: StudioTask[] };
          if (Array.isArray(data.tasks)) setTasks(data.tasks);
        }
      } catch {
        // Ignore
      }
    };

    loadTasksFallback();

    try {
      es = new EventSource('/api/tasks/stream');
      es.onopen = () => {
        if (pollTimer) {
          window.clearInterval(pollTimer);
          pollTimer = null;
        }
      };
      es.addEventListener('init', (event) => {
        try {
          const list = JSON.parse((event as MessageEvent).data) as StudioTask[];
          if (Array.isArray(list)) setTasks(list);
        } catch {
          // Ignore malformed event
        }
      });
      es.addEventListener('task', (event) => {
        try {
          const incoming = JSON.parse((event as MessageEvent).data) as StudioTask;
          setTasks((prev) => [incoming, ...prev.filter((t) => t.id !== incoming.id)].slice(0, 50));
          if (incoming.status === 'completed' && incoming.meta?.storeUpdated) {
            syncLatestStoreFromServer();
          }
        } catch {
          // Ignore malformed event
        }
      });
      es.addEventListener('progress', (event) => {
        try {
          const evt = JSON.parse((event as MessageEvent).data) as StudioTaskEvent;
          if (!evt?.taskId) return;
          setTasks((prev) =>
            prev.map((t) =>
              t.id === evt.taskId
                ? {
                    ...t,
                    mode: evt.mode || t.mode,
                    agentName: evt.agentName || t.agentName,
                    status: evt.status || t.status,
                    progress:
                      typeof evt.progress === 'number'
                        ? evt.progress
                        : typeof evt.progressPercentage === 'number'
                        ? evt.progressPercentage
                        : t.progress,
                    stage: evt.activity || t.stage,
                    activity: evt.activity || t.activity,
                    steps: evt.steps || t.steps,
                    artifacts: evt.artifacts || t.artifacts,
                    updatedAt: evt.timestamp || t.updatedAt,
                  }
                : t
            )
          );
        } catch {
          // Ignore malformed event
        }
      });
      es.addEventListener('store_sync', () => {
        syncLatestStoreFromServer();
      });
      es.onerror = () => {
        if (!pollTimer) {
          pollTimer = window.setInterval(loadTasksFallback, 3500);
        }
      };
    } catch {
      pollTimer = window.setInterval(loadTasksFallback, 3500);
    }

    return () => {
      if (es) es.close();
      if (pollTimer) window.clearInterval(pollTimer);
    };
  }, [syncLatestStoreFromServer]);

  // Synchronize live server task stages into any currently active processing queue items
  useEffect(() => {
    setUploadQueue((prev) => {
      let changed = false;
      const next = prev.map((item) => {
        if (item.phase !== 'processing') return item;
        const matched = tasks.find((t) => t.id === item.taskId);
        if (!matched) return item;
        if (matched.status === 'running' && matched.stage !== item.stage) {
          changed = true;
          return { ...item, stage: matched.stage };
        }
        return item;
      });
      return changed ? next : prev;
    });
  }, [tasks]);

  useEffect(() => {
    const handleHashChange = () => {
      const next = getInitialSectionFromHash();
      if (next) setActiveSection(next);
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  const oauthPopupWatchRef = useRef<number | null>(null);
  const oauthHandoffTimerRef = useRef<number | null>(null);
  const oauthResumeCleanupRef = useRef<(() => void) | null>(null);
  const oauthExchangeInFlightRef = useRef<boolean>(false);

  const stopOAuthWatchers = useCallback(() => {
    if (oauthPopupWatchRef.current) {
      window.clearInterval(oauthPopupWatchRef.current);
      oauthPopupWatchRef.current = null;
    }
    if (oauthHandoffTimerRef.current) {
      window.clearInterval(oauthHandoffTimerRef.current);
      oauthHandoffTimerRef.current = null;
    }
    if (oauthResumeCleanupRef.current) {
      oauthResumeCleanupRef.current();
      oauthResumeCleanupRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      stopOAuthWatchers();
    };
  }, [stopOAuthWatchers]);

  const completeOAuthExchangeCode = useCallback(
    async (exchangeCode: string) => {
      if (!exchangeCode || oauthExchangeInFlightRef.current) return;
      oauthExchangeInFlightRef.current = true;
      stopOAuthWatchers();
      const embeddedInIframe = (() => {
        try {
          return window.self !== window.top;
        } catch {
          return true;
        }
      })();
      try {
        const resp = await fetch('/api/auth/youtube/exchange', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ exchangeCode, embeddedInIframe }),
        });
        const data = (await resp.json()) as {
          authenticated?: boolean;
          sessionHandle?: string;
          error?: string;
        };
        if (!resp.ok || !data.authenticated) {
          setOauthError(data.error || 'Failed to establish persistent YouTube OAuth session.');
        } else {
          if (data.sessionHandle) {
            setStoredOAuthSessionHandle(data.sessionHandle);
          }
          setOauthError('');
          await refreshApiStatus();
        }
      } catch (err) {
        setOauthError((err as Error).message);
      } finally {
        oauthExchangeInFlightRef.current = false;
        setOauthConnecting(false);
      }
    },
    [refreshApiStatus, stopOAuthWatchers]
  );

  // Handle OAuth popup message, BroadcastChannel & storage events (survives COOP same-origin opener severance)
  useEffect(() => {
    const processOAuthSignal = (payload: {
      type?: string;
      exchangeCode?: string;
      error?: string;
    }) => {
      if (!payload || typeof payload !== 'object') return;
      if (payload.type === 'YOUTUBE_OAUTH_ERROR') {
        stopOAuthWatchers();
        setOauthConnecting(false);
        setOauthError(String(payload.error || 'Google OAuth authorization failed.'));
        return;
      }
      if (payload.type === 'YOUTUBE_OAUTH_CODE' && typeof payload.exchangeCode === 'string') {
        void completeOAuthExchangeCode(payload.exchangeCode);
      }
    };

    const handleOAuthMessage = (event: MessageEvent) => {
      const origin = event.origin || '';
      const isAllowedOrigin =
        origin === window.location.origin ||
        origin.endsWith('.run.app') ||
        origin.includes('localhost');
      if (!isAllowedOrigin) return;
      processOAuthSignal(event.data as { type?: string; exchangeCode?: string; error?: string });
    };
    window.addEventListener('message', handleOAuthMessage);

    let bc: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        bc = new BroadcastChannel('studio_oauth_channel');
        bc.onmessage = (event: MessageEvent) => {
          const payload = event.data as { type?: string; exchangeCode?: string; error?: string };
          if (
            payload &&
            (payload.type === 'YOUTUBE_OAUTH_CODE' || payload.type === 'YOUTUBE_OAUTH_ERROR')
          ) {
            try {
              bc?.postMessage({ type: 'STUDIO_OAUTH_ACK' });
            } catch {
              // Ignore
            }
            processOAuthSignal(payload);
          }
        };
      }
    } catch {
      bc = null;
    }

    const handleStorageSignal = (event: StorageEvent) => {
      if (event.key !== 'studio_oauth_signal' || !event.newValue) return;
      try {
        const parsed = JSON.parse(event.newValue) as {
          payload?: { type?: string; exchangeCode?: string; error?: string };
        };
        if (parsed.payload) {
          processOAuthSignal(parsed.payload);
        }
      } catch {
        // Ignore malformed signal
      }
    };
    window.addEventListener('storage', handleStorageSignal);

    const handlePageShow = () => {
      void refreshApiStatus();
    };
    window.addEventListener('pageshow', handlePageShow);

    return () => {
      window.removeEventListener('message', handleOAuthMessage);
      window.removeEventListener('storage', handleStorageSignal);
      window.removeEventListener('pageshow', handlePageShow);
      try {
        bc?.close();
      } catch {
        // Ignore
      }
    };
  }, [completeOAuthExchangeCode, refreshApiStatus, stopOAuthWatchers]);

  const launchYouTubeOAuthPopup = useCallback(
    async (options?: { clearExistingSession?: boolean }) => {
      setOauthError('');
      setOauthConnecting(true);
      saveOAuthReturnHash(window.location.hash || '#analytics');
      stopOAuthWatchers();

      const tryServerCloudOAuthFallback = async (): Promise<boolean> => {
        try {
          const urlRes = await fetch('/api/auth/youtube/url', { credentials: 'same-origin' });
          if (!urlRes.ok) return false;
          const urlData = (await urlRes.json().catch(() => ({}))) as {
            url?: string;
            handoffId?: string;
          };
          if (!urlData.url) return false;
          const popup = window.open(
            urlData.url,
            'studio_youtube_oauth',
            'width=520,height=680,menubar=no,toolbar=no'
          );
          if (!popup) return false;
          if (urlData.handoffId) {
            oauthHandoffTimerRef.current = window.setInterval(() => {
              void fetch(`/api/auth/youtube/handoff?handoffId=${encodeURIComponent(urlData.handoffId!)}`, {
                credentials: 'same-origin',
              })
                .then((r) => r.json())
                .then((h: { status?: string; exchangeCode?: string; error?: string }) => {
                  if (h.status === 'ready' && h.exchangeCode) {
                    void completeOAuthExchangeCode(h.exchangeCode);
                  } else if (h.status === 'error') {
                    stopOAuthWatchers();
                    setOauthConnecting(false);
                    setOauthError(h.error || 'Google Cloud OAuth authorization failed.');
                  }
                })
                .catch(() => {
                  // Retry next poll
                });
            }, 1200);
          }
          oauthPopupWatchRef.current = window.setInterval(() => {
            if (popup.closed && !oauthExchangeInFlightRef.current) {
              stopOAuthWatchers();
              setOauthConnecting(false);
            }
          }, 700);
          return true;
        } catch {
          return false;
        }
      };

      try {
        // Trigger unified Firebase + Google Cloud YouTube OAuth popup directly inside the click gesture
        const { accessToken } = await signInFirebaseYouTubeOAuth({
          forceAccountSelect: Boolean(options?.clearExistingSession),
        });

        const reg = await registerYouTubeAccessTokenSession(accessToken, {
          warnIfAnalyticsScopeMissing: true,
        });
        if (!reg.ok && reg.error) {
          setOauthError(reg.error);
        }
      } catch (err) {
        const fbErr = err as { code?: string; message?: string };
        const code = fbErr?.code || '';
        if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
          // User closed or superseded the Google account picker
          setOauthError('');
        } else if (code === 'auth/popup-blocked') {
          setOauthError('Popup blocked by browser. Please allow popups for this site and click Connect again.');
        } else if (code === 'auth/unauthorized-domain') {
          const fallbackStarted = await tryServerCloudOAuthFallback();
          if (fallbackStarted) {
            return;
          }
          setOauthError(
            `This domain (${window.location.hostname}) is not authorized in Firebase Authentication yet. Add it under Firebase Console > Authentication > Settings > Authorized domains.`
          );
        } else {
          setOauthError(fbErr?.message || 'Unable to connect Google / YouTube account.');
        }
      } finally {
        if (!oauthHandoffTimerRef.current) {
          setOauthConnecting(false);
        }
      }
    },
    [completeOAuthExchangeCode, registerYouTubeAccessTokenSession, stopOAuthWatchers]
  );

  const connectYouTubeOAuth = useCallback(async () => {
    await launchYouTubeOAuthPopup({ clearExistingSession: false });
  }, [launchYouTubeOAuthPopup]);

  const switchYouTubeOAuthAccount = useCallback(async () => {
    await launchYouTubeOAuthPopup({ clearExistingSession: true });
  }, [launchYouTubeOAuthPopup]);

  const disconnectYouTubeOAuth = useCallback(async () => {
    setOauthError('');
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
        headers: getOAuthSessionHeaders(),
      });
    } catch {
      // Refresh status regardless
    }
    clearCachedYouTubeAccessToken();
    setStoredOAuthSessionHandle(null);
    await refreshApiStatus();
  }, [refreshApiStatus]);

  const navigateTo = useCallback(
    (
      section: NavSection,
      options?: {
        projectId?: string;
        scriptId?: string;
        referenceId?: string;
        thumbnailId?: string;
        conversationId?: string;
        analyticsVideoId?: string | null;
        settingsSubView?: string | null;
        openCreateModal?: boolean;
      }
    ) => {
      setActiveSection(section);
      const targetHash = `#${section}`;
      if (window.location.hash !== targetHash) {
        window.history.pushState(null, '', targetHash);
      }
      if (options?.projectId !== undefined) setSelectedProjectId(options.projectId);
      if (options?.scriptId !== undefined) setSelectedScriptId(options.scriptId);
      if (options?.referenceId !== undefined) setSelectedReferenceId(options.referenceId);
      if (options?.thumbnailId !== undefined) setSelectedThumbnailId(options.thumbnailId);
      if (options?.conversationId !== undefined) setSelectedConversationId(options.conversationId);
      if (options?.analyticsVideoId !== undefined) setSelectedAnalyticsVideoId(options.analyticsVideoId);
      if (options?.settingsSubView !== undefined) {
        setSettingsSubView(options.settingsSubView);
      } else if (section !== 'settings') {
        setSettingsSubView(null);
      }
      if (options?.openCreateModal) {
        setPendingCreateTrigger(section);
      }
      window.scrollTo({ top: 0, behavior: 'auto' });
    },
    []
  );

  const clearPendingCreateTrigger = useCallback(() => {
    setPendingCreateTrigger(null);
  }, []);

  const activeTaskCount = useMemo(
    () => tasks.filter((t) => t.status === 'running' || t.status === 'queued').length,
    [tasks]
  );

  const clearFinishedTasks = useCallback(async () => {
    try {
      const res = await fetch('/api/tasks/clear', { method: 'POST', credentials: 'same-origin' });
      if (res.ok) {
        const data = (await res.json()) as { tasks?: StudioTask[] };
        if (Array.isArray(data.tasks)) setTasks(data.tasks);
      }
    } catch {
      // Ignore
    }
  }, []);

  const registerTaskAbortController = useCallback((taskId: string, controller: AbortController) => {
    taskAbortControllersRef.current.set(taskId, controller);
  }, []);

  const unregisterTaskAbortController = useCallback((taskId: string) => {
    taskAbortControllersRef.current.delete(taskId);
  }, []);

  const cancelTask = useCallback(async (taskId: string): Promise<{ ok: boolean; error?: string }> => {
    if (!taskId) return { ok: false, error: 'Missing task ID.' };
    setCancellingTaskIds((prev) => ({ ...prev, [taskId]: true }));

    const controller = taskAbortControllersRef.current.get(taskId);
    if (controller && !controller.signal.aborted) {
      controller.abort();
    }

    setTasks((prev) =>
      prev.map((t) =>
        t.id === taskId && (t.status === 'running' || t.status === 'queued')
          ? { ...t, stage: 'Cancelling...', activity: 'Cancelling...' }
          : t
      )
    );

    try {
      const res = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/cancel`, {
        method: 'POST',
        credentials: 'same-origin',
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        task?: StudioTask;
        error?: string;
      };
      if (data.task) {
        setTasks((prev) => [data.task!, ...prev.filter((t) => t.id !== data.task!.id)].slice(0, 50));
      }
      if (!res.ok) {
        return { ok: false, error: data.error || `Cancel failed (${res.status})` };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    } finally {
      setCancellingTaskIds((prev) => {
        const next = { ...prev };
        delete next[taskId];
        return next;
      });
    }
  }, []);

  const getTaskById = useCallback(
    (taskId?: string | null) => {
      if (!taskId) return undefined;
      return tasks.find((t) => t.id === taskId);
    },
    [tasks]
  );

  const getActiveTaskForModule = useCallback(
    (module: NavSection, targetId?: string) => {
      return tasks.find(
        (t) =>
          t.module === module &&
          (t.status === 'running' || t.status === 'queued') &&
          (!targetId || !t.targetId || t.targetId === targetId)
      );
    },
    [tasks]
  );

  const setAssistantDraft = useCallback((key: string, value: string) => {
    setAssistantDrafts((prev) => {
      const next = { ...prev };
      if (!value) {
        delete next[key];
      } else {
        next[key] = value;
      }
      try {
        localStorage.setItem(DRAFTS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore
      }
      return next;
    });
  }, []);

  // Projects
  const createProject = useCallback(
    (input: Omit<Project, 'id' | 'createdAt' | 'updatedAt'>): Project => {
      const now = new Date().toISOString();
      const project: Project = {
        ...input,
        id: createId('proj'),
        createdAt: now,
        updatedAt: now,
      };
      setStoreAndMarkDirty((prev) => ({
        ...prev,
        projects: [project, ...prev.projects],
        notifications:
          prev.settings?.notificationPrefs?.aiActivity !== false
            ? [
                {
                  id: createId('notif'),
                  title: 'Project created',
                  detail: project.title,
                  section: 'projects',
                  createdAt: now,
                  read: false,
                },
                ...prev.notifications.slice(0, 14),
              ]
            : prev.notifications,
      }));
      return project;
    },
    [setStoreAndMarkDirty]
  );

  const updateProject = useCallback(
    (id: string, patch: Partial<Project>) => {
      const now = new Date().toISOString();
      setStoreAndMarkDirty((prev) => ({
        ...prev,
        projects: prev.projects.map((p) => (p.id === id ? { ...p, ...patch, updatedAt: now } : p)),
      }));
    },
    [setStoreAndMarkDirty]
  );

  const deleteProject = useCallback(
    (id: string) => {
      setStoreAndMarkDirty((prev) => ({
        ...prev,
        projects: prev.projects.filter((p) => p.id !== id),
        references: prev.references.map((r) => (r.projectId === id ? { ...r, projectId: undefined } : r)),
        scripts: prev.scripts.map((s) => (s.projectId === id ? { ...s, projectId: undefined } : s)),
        storyboardScenes: prev.storyboardScenes.map((sc) =>
          sc.projectId === id ? { ...sc, projectId: undefined } : sc
        ),
        thumbnailConcepts: prev.thumbnailConcepts.map((th) =>
          th.projectId === id ? { ...th, projectId: undefined } : th
        ),
        notes: prev.notes.map((n) => (n.projectId === id ? { ...n, projectId: undefined } : n)),
      }));
      setSelectedProjectId((curr) => (curr === id ? null : curr));
    },
    [setStoreAndMarkDirty]
  );

  // References
  const createReference = useCallback(
    (input: Omit<ReferenceItem, 'id' | 'createdAt'>): ReferenceItem => {
      const now = new Date().toISOString();
      const refItem: ReferenceItem = {
        ...input,
        id: createId('ref'),
        createdAt: now,
        updatedAt: now,
      };
      setStoreAndMarkDirty((prev) => ({
        ...prev,
        references: [refItem, ...prev.references],
        notifications:
          prev.settings?.notificationPrefs?.fileUploads !== false
            ? [
                {
                  id: createId('notif'),
                  title: 'Reference added',
                  detail: refItem.title,
                  section: 'references',
                  createdAt: now,
                  read: false,
                },
                ...prev.notifications.slice(0, 14),
              ]
            : prev.notifications,
      }));
      return refItem;
    },
    [setStoreAndMarkDirty]
  );

  const addUploadedReferences = useCallback((items: ReferenceItem[], knownRevision?: number) => {
    if (!items || items.length === 0) return;
    const now = new Date().toISOString();
    if (typeof knownRevision === 'number') {
      serverRevisionRef.current = Math.max(serverRevisionRef.current, knownRevision);
    }
    setStore((prev) => {
      const existingIds = new Set(prev.references.map((r) => r.id));
      const fresh = items.filter((item) => !existingIds.has(item.id));
      if (fresh.length === 0) return prev;
      return {
        ...prev,
        references: [...fresh, ...prev.references],
        notifications:
          prev.settings?.notificationPrefs?.fileUploads !== false
            ? [
                {
                  id: createId('notif'),
                  title: fresh.length === 1 ? 'Reference uploaded' : `${fresh.length} references uploaded`,
                  detail: fresh.map((f) => f.fileName || f.title).slice(0, 3).join(', '),
                  section: 'references',
                  createdAt: now,
                  read: false,
                },
                ...prev.notifications.slice(0, 14),
              ]
            : prev.notifications,
      };
    });
    setSaveStatus('saved');
    setLastSavedAt(now);
  }, []);

  // Upload a single file via real XMLHttpRequest upload progress + Firebase Storage durability + offline queue
  const uploadSingleQueueItem = useCallback(
    async (queueItem: UploadQueueItem, allowDuplicate = false) => {
      // Offline upload handling: create reference metadata locally & retain binary Blob in IndexedDB
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        const fbUser = firebaseUserRef.current;
        const nowIso = new Date().toISOString();
        const refId = createId('ref');
        const mime = queueItem.file.type || 'application/octet-stream';
        const isImg = mime.startsWith('image/');
        const offlineRef: ReferenceItem = {
          id: refId,
          projectId: queueItem.projectId,
          title: queueItem.fileName.replace(/\.[^.]+$/, '') || queueItem.fileName,
          url: '',
          creator: storeRef.current.settings.creatorName || 'CuriousPsychTy',
          category: isImg ? 'Images' : 'Research Documents',
          description: 'Queued offline — file is stored locally on this device until internet returns.',
          transcript: '',
          notes: '',
          tags: ['offline-queued'],
          createdAt: nowIso,
          updatedAt: nowIso,
          fileName: queueItem.fileName,
          fileType: queueItem.fileType,
          mimeType: mime,
          fileSize: queueItem.fileSize,
          uploadedAt: nowIso,
          processingStatus: 'ready',
          previewKind: isImg ? 'image' : mime === 'application/pdf' ? 'pdf' : 'other',
          previewSupported: isImg,
          sourceKind: queueItem.sourceKind || 'upload',
          ownerId: fbUser?.uid,
          cloudUploadStatus: 'local_only',
          localBlobSavedAt: nowIso,
        };
        addUploadedReferences([offlineRef]);
        await uploadReferenceBinaryToCloudStorage(queueItem.file, offlineRef, {
          fileName: queueItem.fileName,
          mimeType: mime,
          projectId: queueItem.projectId,
          sourceKind: queueItem.sourceKind,
        });
        setUploadQueue((prev) =>
          prev.map((q) =>
            q.localId === queueItem.localId
              ? {
                  ...q,
                  phase: 'completed',
                  stage: fbUser?.emailVerified
                    ? 'Saved locally (metadata queued for Firestore)'
                    : 'Saved locally in browser',
                  uploadProgress: 100,
                  indeterminate: false,
                  referenceId: refId,
                }
              : q
          )
        );
        return;
      }

      setUploadQueue((prev) =>
        prev.map((q) =>
          q.localId === queueItem.localId
            ? {
                ...q,
                phase: 'uploading',
                stage: 'Uploading — 0%',
                uploadProgress: 0,
                indeterminate: false,
                error: undefined,
              }
            : q
        )
      );

      await new Promise<void>((resolve) => {
        const xhr = new XMLHttpRequest();
        const formData = new FormData();
        formData.append('files', queueItem.file);
        if (queueItem.projectId) formData.append('projectId', queueItem.projectId);
        if (queueItem.sourceKind) formData.append('sourceKind', queueItem.sourceKind);
        if (allowDuplicate) formData.append('allowDuplicate', 'true');
        formData.append('taskIds', JSON.stringify([queueItem.taskId]));

        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable && event.total > 0) {
            const pct = Math.min(100, Math.max(0, Math.round((event.loaded / event.total) * 100)));
            setUploadQueue((prev) =>
              prev.map((q) =>
                q.localId === queueItem.localId
                  ? {
                      ...q,
                      phase: pct >= 100 ? 'processing' : 'uploading',
                      stage: pct >= 100 ? 'Extracting content' : `Uploading — ${pct}%`,
                      uploadProgress: pct,
                      indeterminate: pct >= 100,
                    }
                  : q
              )
            );
          }
        };

        xhr.upload.onload = () => {
          setUploadQueue((prev) =>
            prev.map((q) =>
              q.localId === queueItem.localId
                ? {
                    ...q,
                    phase: 'processing',
                    stage: 'Extracting content',
                    uploadProgress: 100,
                    indeterminate: true,
                  }
                : q
            )
          );
        };

        xhr.onload = () => {
          try {
            const payload = JSON.parse(xhr.responseText || '{}') as {
              uploaded?: ReferenceItem[];
              failures?: Array<{ fileName: string; error: string }>;
              duplicates?: Array<{ fileName: string; existingId: string }>;
              revision?: number;
              error?: string;
            };

            if (payload.uploaded && payload.uploaded.length > 0) {
              addUploadedReferences(payload.uploaded, payload.revision);
              const uploadedItem = payload.uploaded[0];
              setSelectedReferenceId((curr) => curr || uploadedItem.id);
              // Retain actual file binary strictly in per-user local IndexedDB (Spark plan — no Firebase Storage)
              void uploadReferenceBinaryToCloudStorage(queueItem.file, uploadedItem, {
                fileName: queueItem.fileName,
                mimeType: queueItem.file.type || uploadedItem.mimeType,
                projectId: queueItem.projectId || uploadedItem.projectId,
                sourceKind: queueItem.sourceKind,
              });
              setUploadQueue((prev) =>
                prev.map((q) =>
                  q.localId === queueItem.localId
                    ? {
                        ...q,
                        phase: 'completed',
                        stage:
                          uploadedItem.processingStatus === 'error'
                            ? 'Stored (extraction limited)'
                            : 'Completed',
                        uploadProgress: 100,
                        indeterminate: false,
                        referenceId: uploadedItem.id,
                      }
                    : q
                )
              );
              resolve();
              return;
            }

            if (payload.duplicates && payload.duplicates.length > 0) {
              const dup = payload.duplicates[0];
              setUploadQueue((prev) =>
                prev.map((q) =>
                  q.localId === queueItem.localId
                    ? {
                        ...q,
                        phase: 'duplicate',
                        stage: 'Duplicate skipped',
                        uploadProgress: 100,
                        indeterminate: false,
                        referenceId: dup.existingId,
                        error: `"${queueItem.fileName}" already exists in your Reference Library.`,
                      }
                    : q
                )
              );
              resolve();
              return;
            }

            const failMsg =
              payload.failures?.[0]?.error || payload.error || `Upload failed (HTTP ${xhr.status}).`;
            setUploadQueue((prev) =>
              prev.map((q) =>
                q.localId === queueItem.localId
                  ? {
                      ...q,
                      phase: 'error',
                      stage: 'Failed',
                      indeterminate: false,
                      error: failMsg,
                    }
                  : q
              )
            );
          } catch {
            setUploadQueue((prev) =>
              prev.map((q) =>
                q.localId === queueItem.localId
                  ? {
                      ...q,
                      phase: 'error',
                      stage: 'Failed',
                      indeterminate: false,
                      error: 'Unexpected response from upload server.',
                    }
                  : q
              )
            );
          }
          resolve();
        };

        xhr.onerror = () => {
          setUploadQueue((prev) =>
            prev.map((q) =>
              q.localId === queueItem.localId
                ? {
                    ...q,
                    phase: 'error',
                    stage: 'Failed',
                    indeterminate: false,
                    error: 'Network connection interrupted during upload.',
                  }
                : q
            )
          );
          resolve();
        };

        xhr.open('POST', '/api/references/upload');
        xhr.send(formData);
      });
    },
    [addUploadedReferences, uploadReferenceBinaryToCloudStorage]
  );

  const enqueueUploadFiles = useCallback(
    async (
      files: File[],
      options?: { projectId?: string; allowDuplicate?: boolean; sourceKind?: 'upload' | 'camera' }
    ) => {
      if (!files || files.length === 0) return;

      const createdItems: UploadQueueItem[] = files.map((file) => {
        const ext = file.name.includes('.') ? file.name.split('.').pop()?.toUpperCase() || 'FILE' : 'FILE';
        return {
          localId: createId('upl'),
          taskId: createId('tsk'),
          file,
          fileName: file.name,
          fileType: ext,
          fileSize: file.size,
          projectId: options?.projectId,
          sourceKind: options?.sourceKind,
          phase: 'preparing',
          stage: 'Preparing file',
          uploadProgress: null,
          indeterminate: true,
        };
      });

      setUploadQueue((prev) => [...createdItems, ...prev].slice(0, 30));

      for (const item of createdItems) {
        await uploadSingleQueueItem(item, Boolean(options?.allowDuplicate));
      }
    },
    [uploadSingleQueueItem]
  );

  const retryUploadQueueItem = useCallback(
    async (localId: string, allowDuplicate = false) => {
      const target = uploadQueue.find((q) => q.localId === localId);
      if (!target) return;
      const freshTaskItem: UploadQueueItem = {
        ...target,
        taskId: createId('tsk'),
        phase: 'preparing',
        stage: 'Preparing file',
        uploadProgress: null,
        indeterminate: true,
        error: undefined,
      };
      setUploadQueue((prev) => prev.map((q) => (q.localId === localId ? freshTaskItem : q)));
      await uploadSingleQueueItem(freshTaskItem, allowDuplicate);
    },
    [uploadQueue, uploadSingleQueueItem]
  );

  const dismissUploadQueueItem = useCallback((localId: string) => {
    setUploadQueue((prev) => prev.filter((q) => q.localId !== localId));
  }, []);

  const clearCompletedUploads = useCallback(() => {
    setUploadQueue((prev) =>
      prev.filter((q) => q.phase === 'preparing' || q.phase === 'uploading' || q.phase === 'processing')
    );
  }, []);

  const importTextReference = useCallback(
    async (input: {
      title: string;
      content: string;
      description?: string;
      category?: ReferenceCategory | string;
      folderLabel?: string;
      tags?: string[];
      projectId?: string;
      creator?: string;
      allowDuplicate?: boolean;
    }): Promise<{
      ok: boolean;
      item?: ReferenceItem;
      error?: string;
      existingId?: string;
      existingItem?: ReferenceItem;
    }> => {
      try {
        const res = await fetch('/api/references/import-text', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...getOAuthSessionHeaders() },
          credentials: 'same-origin',
          body: JSON.stringify(input),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          item?: ReferenceItem;
          revision?: number;
          existingId?: string;
          existingItem?: ReferenceItem;
          error?: string;
        };
        if (!res.ok || !data.ok || !data.item) {
          return {
            ok: false,
            error: data.error || `Text import failed (HTTP ${res.status})`,
            existingId: data.existingId,
            existingItem: data.existingItem,
          };
        }
        addUploadedReferences([data.item], data.revision);
        return { ok: true, item: data.item };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    },
    [addUploadedReferences]
  );

  const ingestReferenceUrl = useCallback(
    async (
      url: string,
      options?: { projectId?: string; allowDuplicate?: boolean }
    ): Promise<{ ok: boolean; item?: ReferenceItem; error?: string; existingId?: string }> => {
      try {
        const res = await fetch('/api/references/ingest-url', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...getOAuthSessionHeaders() },
          credentials: 'same-origin',
          body: JSON.stringify({
            url,
            projectId: options?.projectId,
            allowDuplicate: options?.allowDuplicate,
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          item?: ReferenceItem;
          revision?: number;
          existingId?: string;
          error?: string;
        };
        if (!res.ok || !data.ok || !data.item) {
          return { ok: false, error: data.error || `Link import failed (HTTP ${res.status})`, existingId: data.existingId };
        }
        addUploadedReferences([data.item], data.revision);
        setSelectedReferenceId(data.item.id);
        return { ok: true, item: data.item };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    },
    [addUploadedReferences]
  );

  const replaceReferenceFileItem = useCallback(
    async (
      id: string,
      file: File
    ): Promise<{ ok: boolean; item?: ReferenceItem; error?: string }> => {
      try {
        const formData = new FormData();
        formData.append('file', file, file.name);
        const res = await fetch(`/api/references/${encodeURIComponent(id)}/replace`, {
          method: 'POST',
          credentials: 'same-origin',
          body: formData,
        });
        const data = (await res.json()) as {
          ok?: boolean;
          item?: ReferenceItem;
          revision?: number;
          error?: string;
        };
        if (!res.ok || !data.ok || !data.item) {
          return { ok: false, error: data.error || `Replace failed (HTTP ${res.status})` };
        }
        if (typeof data.revision === 'number') {
          serverRevisionRef.current = Math.max(serverRevisionRef.current, data.revision);
        }
        setStore((prev) => ({
          ...prev,
          references: prev.references.map((r) => (r.id === id ? data.item! : r)),
        }));
        setSaveStatus('saved');
        setLastSavedAt(new Date().toISOString());
        return { ok: true, item: data.item };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    },
    []
  );

  const smartOrganizeReferences = useCallback(async (): Promise<{
    ok: boolean;
    updatedCount?: number;
    error?: string;
  }> => {
    try {
      const res = await fetch('/api/references/smart-organize', {
        method: 'POST',
        credentials: 'same-origin',
      });
      const data = (await res.json()) as {
        ok?: boolean;
        updatedCount?: number;
        references?: ReferenceItem[];
        revision?: number;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        return { ok: false, error: data.error || `Smart organization failed (${res.status})` };
      }
      if (typeof data.revision === 'number') {
        serverRevisionRef.current = Math.max(serverRevisionRef.current, data.revision);
      }
      if (Array.isArray(data.references)) {
        setStore((prev) => ({ ...prev, references: data.references! }));
      }
      return { ok: true, updatedCount: data.updatedCount ?? 0 };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }, []);

  const toggleReferenceAiSelection = useCallback(
    (id: string) => {
      setStoreAndMarkDirty((prev) => ({
        ...prev,
        references: prev.references.map((r) =>
          r.id === id ? { ...r, selectedForAi: !r.selectedForAi } : r
        ),
      }));
    },
    [setStoreAndMarkDirty]
  );

  const updateReference = useCallback(
    (id: string, patch: Partial<ReferenceItem>) => {
      const nowIso = new Date().toISOString();
      setStoreAndMarkDirty((prev) => ({
        ...prev,
        references: prev.references.map((r) =>
          r.id === id ? { ...r, ...patch, updatedAt: nowIso } : r
        ),
      }));
    },
    [setStoreAndMarkDirty]
  );

  const deleteReference = useCallback(
    (id: string) => {
      setStoreAndMarkDirty((prev) => ({
        ...prev,
        references: prev.references.filter((r) => r.id !== id),
      }));
      setSelectedReferenceId((curr) => (curr === id ? null : curr));
    },
    [setStoreAndMarkDirty]
  );

  // Scripts & Versions
  const createScript = useCallback(
    (input: Omit<Script, 'id' | 'currentVersionId' | 'createdAt' | 'updatedAt'>): Script => {
      const now = new Date().toISOString();
      const scriptId = createId('scr');
      const versionId = createId('ver');
      const initialVersion: ScriptVersion = {
        id: versionId,
        scriptId,
        versionNumber: 1,
        label: 'Initial Version',
        content: input.content,
        summary: 'Initial draft created in Script Lab.',
        createdAt: now,
      };
      const script: Script = {
        ...input,
        id: scriptId,
        currentVersionId: versionId,
        createdAt: now,
        updatedAt: now,
      };
      setStoreAndMarkDirty((prev) => ({
        ...prev,
        scripts: [script, ...prev.scripts],
        scriptVersions: [initialVersion, ...prev.scriptVersions],
      }));
      setSelectedScriptId(scriptId);
      return script;
    },
    [setStoreAndMarkDirty]
  );

  const saveScript = useCallback(
    (
      id: string,
      patch: Partial<Script>,
      versionOptions?: { createNewVersion?: boolean; label?: string; summary?: string }
    ) => {
      const now = new Date().toISOString();
      setStoreAndMarkDirty((prev) => {
        const target = prev.scripts.find((s) => s.id === id);
        if (!target) return prev;
        const nextContent = patch.content !== undefined ? patch.content : target.content;
        const existingVersions = prev.scriptVersions.filter((v) => v.scriptId === id);
        const latestVer = existingVersions.reduce((max, v) => Math.max(max, v.versionNumber), 0);

        let nextVersionId = target.currentVersionId;
        let nextVersions = prev.scriptVersions;

        const shouldSnapshot =
          versionOptions?.createNewVersion === true ||
          (versionOptions?.createNewVersion !== false && nextContent !== target.content);

        if (shouldSnapshot) {
          nextVersionId = createId('ver');
          const newVer: ScriptVersion = {
            id: nextVersionId,
            scriptId: id,
            versionNumber: latestVer + 1,
            label: versionOptions?.label?.trim() || `Version ${latestVer + 1}`,
            content: nextContent,
            summary: versionOptions?.summary?.trim() || 'Saved snapshot in Script Lab.',
            createdAt: now,
          };
          nextVersions = [newVer, ...prev.scriptVersions];
        }

        return {
          ...prev,
          scripts: prev.scripts.map((s) =>
            s.id === id ? { ...s, ...patch, currentVersionId: nextVersionId, updatedAt: now } : s
          ),
          scriptVersions: nextVersions,
        };
      });
    },
    [setStoreAndMarkDirty]
  );

  const restoreScriptVersion = useCallback(
    (scriptId: string, versionId: string) => {
      const now = new Date().toISOString();
      setStoreAndMarkDirty((prev) => {
        const targetVer = prev.scriptVersions.find((v) => v.id === versionId && v.scriptId === scriptId);
        const targetScript = prev.scripts.find((s) => s.id === scriptId);
        if (!targetVer || !targetScript) return prev;

        const existingVersions = prev.scriptVersions.filter((v) => v.scriptId === scriptId);
        const latestVerNum = existingVersions.reduce((max, v) => Math.max(max, v.versionNumber), 0);
        const restoredVerId = createId('ver');

        const restoredSnapshot: ScriptVersion = {
          id: restoredVerId,
          scriptId,
          versionNumber: latestVerNum + 1,
          label: `Restored from v${targetVer.versionNumber}`,
          content: targetVer.content,
          summary: `Restored previous version v${targetVer.versionNumber} (${targetVer.label}) non-destructively.`,
          createdAt: now,
        };

        return {
          ...prev,
          scripts: prev.scripts.map((s) =>
            s.id === scriptId
              ? { ...s, content: targetVer.content, currentVersionId: restoredVerId, updatedAt: now }
              : s
          ),
          scriptVersions: [restoredSnapshot, ...prev.scriptVersions],
        };
      });
    },
    [setStoreAndMarkDirty]
  );

  const deleteScript = useCallback(
    (id: string) => {
      setStoreAndMarkDirty((prev) => ({
        ...prev,
        scripts: prev.scripts.filter((s) => s.id !== id),
        scriptVersions: prev.scriptVersions.filter((v) => v.scriptId !== id),
        storyboardScenes: prev.storyboardScenes.map((sc) =>
          sc.scriptId === id ? { ...sc, scriptId: undefined } : sc
        ),
      }));
      setSelectedScriptId((curr) => (curr === id ? null : curr));
    },
    [setStoreAndMarkDirty]
  );

  // Storyboard Scenes
  const addStoryboardScene = useCallback(
    (
      input: Omit<StoryboardScene, 'id' | 'sceneNumber'>,
      options?: { insertAfterSceneId?: string }
    ): StoryboardScene => {
      const nowIso = new Date().toISOString();
      const newId = createId('scn');
      let created: StoryboardScene = {
        ...input,
        id: newId,
        sceneNumber: 1,
        durationSec: typeof input.durationSec === 'number' && input.durationSec > 0 ? input.durationSec : 5,
        updatedAt: nowIso,
      };
      setStoreAndMarkDirty((prev) => {
        const nextList = [...prev.storyboardScenes];
        const insertAfterId = options?.insertAfterSceneId;
        if (insertAfterId) {
          const anchorIdx = nextList.findIndex((s) => s.id === insertAfterId);
          if (anchorIdx !== -1) {
            nextList.splice(anchorIdx + 1, 0, created);
          } else {
            nextList.push(created);
          }
        } else {
          nextList.push(created);
        }
        const renumbered = nextList.map((sc, idx) => {
          const item = { ...sc, sceneNumber: idx + 1 };
          if (sc.id === newId) created = item;
          return item;
        });
        return {
          ...prev,
          storyboardScenes: renumbered,
        };
      });
      setSelectedStoryboardSceneId(newId);
      return created;
    },
    [setStoreAndMarkDirty]
  );

  const updateStoryboardScene = useCallback(
    (id: string, patch: Partial<StoryboardScene>) => {
      const nowIso = new Date().toISOString();
      setStoreAndMarkDirty((prev) => ({
        ...prev,
        storyboardScenes: prev.storyboardScenes.map((s) =>
          s.id === id ? { ...s, ...patch, updatedAt: nowIso } : s
        ),
      }));
    },
    [setStoreAndMarkDirty]
  );

  const duplicateStoryboardScene = useCallback(
    (id: string): StoryboardScene | null => {
      let cloned: StoryboardScene | null = null;
      const nowIso = new Date().toISOString();
      const newId = createId('scn');
      setStoreAndMarkDirty((prev) => {
        const idx = prev.storyboardScenes.findIndex((s) => s.id === id);
        if (idx === -1) return prev;
        const src = prev.storyboardScenes[idx];
        const copy: StoryboardScene = {
          ...src,
          id: newId,
          title: src.title ? `${src.title} (Copy)` : `Scene ${src.sceneNumber} (Copy)`,
          updatedAt: nowIso,
        };
        const nextList = [...prev.storyboardScenes];
        nextList.splice(idx + 1, 0, copy);
        const renumbered = nextList.map((sc, i) => {
          const item = { ...sc, sceneNumber: i + 1 };
          if (item.id === newId) cloned = item;
          return item;
        });
        return {
          ...prev,
          storyboardScenes: renumbered,
        };
      });
      setSelectedStoryboardSceneId(newId);
      return cloned;
    },
    [setStoreAndMarkDirty]
  );

  const deleteStoryboardScene = useCallback(
    (id: string) => {
      setStoreAndMarkDirty((prev) => {
        const remaining = prev.storyboardScenes.filter((s) => s.id !== id);
        return {
          ...prev,
          storyboardScenes: remaining.map((sc, idx) => ({ ...sc, sceneNumber: idx + 1 })),
        };
      });
      setSelectedStoryboardSceneId((curr) => (curr === id ? null : curr));
    },
    [setStoreAndMarkDirty]
  );

  const moveStoryboardScene = useCallback(
    (id: string, direction: 'up' | 'down', scopeFilter?: { projectId?: string; scriptId?: string }) => {
      setStoreAndMarkDirty((prev) => {
        const matchesScope = (s: StoryboardScene) => {
          if (s.archivedAt) return false;
          if (scopeFilter?.scriptId && s.scriptId !== scopeFilter.scriptId) return false;
          if (scopeFilter?.projectId && s.projectId !== scopeFilter.projectId) return false;
          return true;
        };
        const scoped = prev.storyboardScenes.filter(matchesScope);
        const pos = scoped.findIndex((s) => s.id === id);
        if (pos === -1) return prev;
        const swapPos = direction === 'up' ? pos - 1 : pos + 1;
        if (swapPos < 0 || swapPos >= scoped.length) return prev;

        const targetA = scoped[pos];
        const targetB = scoped[swapPos];

        const reorderedScoped = [...scoped];
        reorderedScoped[pos] = targetB;
        reorderedScoped[swapPos] = targetA;

        const renumberedScoped = reorderedScoped.map((sc, i) => ({
          ...sc,
          sceneNumber: i + 1,
        }));

        const scopedMap = new Map(renumberedScoped.map((s) => [s.id, s]));
        let scopedCursor = 0;
        const nextAll = prev.storyboardScenes.map((s) => {
          if (!matchesScope(s)) return s;
          const nextItem = renumberedScoped[scopedCursor];
          scopedCursor += 1;
          return nextItem ?? scopedMap.get(s.id) ?? s;
        });

        return {
          ...prev,
          storyboardScenes: nextAll,
        };
      });
    },
    [setStoreAndMarkDirty]
  );

  const reorderStoryboardScene = useCallback(
    (
      draggedId: string,
      targetId: string,
      scopeFilter?: { projectId?: string; scriptId?: string }
    ) => {
      if (draggedId === targetId) return;
      setStoreAndMarkDirty((prev) => {
        const matchesScope = (s: StoryboardScene) => {
          if (s.archivedAt) return false;
          if (scopeFilter?.scriptId && s.scriptId !== scopeFilter.scriptId) return false;
          if (scopeFilter?.projectId && s.projectId !== scopeFilter.projectId) return false;
          return true;
        };
        const scoped = prev.storyboardScenes.filter(matchesScope);
        const fromIdx = scoped.findIndex((s) => s.id === draggedId);
        const toIdx = scoped.findIndex((s) => s.id === targetId);
        if (fromIdx === -1 || toIdx === -1) return prev;

        const reorderedScoped = [...scoped];
        const [moved] = reorderedScoped.splice(fromIdx, 1);
        reorderedScoped.splice(toIdx, 0, moved);

        const renumberedScoped = reorderedScoped.map((sc, i) => ({
          ...sc,
          sceneNumber: i + 1,
        }));

        let scopedCursor = 0;
        const nextAll = prev.storyboardScenes.map((s) => {
          if (!matchesScope(s)) return s;
          const nextItem = renumberedScoped[scopedCursor];
          scopedCursor += 1;
          return nextItem ?? s;
        });

        return {
          ...prev,
          storyboardScenes: nextAll,
        };
      });
    },
    [setStoreAndMarkDirty]
  );

  const appendGeneratedScenes = useCallback(
    (
      scenes: Array<Omit<StoryboardScene, 'id' | 'sceneNumber' | 'projectId' | 'scriptId'>>,
      projectId?: string,
      scriptId?: string
    ) => {
      const nowIso = new Date().toISOString();
      let firstCreatedId: string | null = null;
      setStoreAndMarkDirty((prev) => {
        const existingCount = prev.storyboardScenes.filter((s) =>
          scriptId ? s.scriptId === scriptId : projectId ? s.projectId === projectId : true
        ).length;
        const nextItems: StoryboardScene[] = scenes.map((sc, idx) => {
          const id = createId('scn');
          if (idx === 0) firstCreatedId = id;
          return {
            ...sc,
            id,
            projectId,
            scriptId,
            sceneNumber: existingCount + idx + 1,
            title: sc.title || `Scene ${existingCount + idx + 1}`,
            durationSec:
              typeof sc.durationSec === 'number' && sc.durationSec > 0 ? Math.round(sc.durationSec) : 5,
            updatedAt: nowIso,
          };
        });
        return {
          ...prev,
          storyboardScenes: [...prev.storyboardScenes, ...nextItems],
        };
      });
      if (firstCreatedId) setSelectedStoryboardSceneId(firstCreatedId);
    },
    [setStoreAndMarkDirty]
  );

  const saveStoryboardDraft = useCallback(
    async (label?: string, scopeFilter?: { projectId?: string; scriptId?: string }) => {
      const nowIso = new Date().toISOString();
      const snapshotScenes = storeRef.current.storyboardScenes.filter((s) => {
        if (s.archivedAt) return false;
        if (scopeFilter?.projectId && s.projectId !== scopeFilter.projectId) return false;
        if (scopeFilter?.scriptId && s.scriptId !== scopeFilter.scriptId) return false;
        return true;
      });
      const existingVersions = storeRef.current.storyboardVersions ?? [];
      const nextNum = existingVersions.reduce((m, v) => Math.max(m, v.versionNumber), 0) + 1;
      const totalDurationSec = snapshotScenes.reduce(
        (sum, s) => sum + (typeof s.durationSec === 'number' && s.durationSec > 0 ? s.durationSec : 5),
        0
      );
      const versionEntry: StoryboardVersion = {
        id: createId('sbver'),
        projectId: scopeFilter?.projectId,
        scriptId: scopeFilter?.scriptId,
        versionNumber: nextNum,
        label: label?.trim() || `Storyboard Draft v${nextNum}`,
        sceneCount: snapshotScenes.length,
        totalDurationSec,
        scenesSnapshot: snapshotScenes.map((s) => ({ ...s })),
        createdAt: nowIso,
      };
      const nextStore: StudioStore = {
        ...storeRef.current,
        storyboardVersions: [versionEntry, ...existingVersions].slice(0, 20),
      };
      storeRef.current = nextStore;
      isDirtyRef.current = true;
      setStore(nextStore);
      await persistStoreToServer(nextStore);
    },
    [persistStoreToServer]
  );

  const restoreStoryboardVersion = useCallback(
    (versionId: string) => {
      setStoreAndMarkDirty((prev) => {
        const ver = (prev.storyboardVersions ?? []).find((v) => v.id === versionId);
        if (!ver) return prev;
        const otherScenes = prev.storyboardScenes.filter((s) => {
          if (ver.projectId && s.projectId !== ver.projectId) return true;
          if (ver.scriptId && s.scriptId !== ver.scriptId) return true;
          return ver.projectId || ver.scriptId ? false : false;
        });
        const merged = [...ver.scenesSnapshot.map((s) => ({ ...s })), ...otherScenes].map((s, idx) => ({
          ...s,
          sceneNumber: idx + 1,
        }));
        return {
          ...prev,
          storyboardScenes: merged,
        };
      });
    },
    [setStoreAndMarkDirty]
  );

  const uploadMediaFileToLibrary = useCallback(
    async (
      file: File,
      options?: { projectId?: string; title?: string; allowDuplicate?: boolean }
    ): Promise<{ ok: boolean; referenceItem?: ReferenceItem; fileUrl?: string; error?: string }> => {
      try {
        const formData = new FormData();
        formData.append('files', file, file.name);
        if (options?.projectId) formData.append('projectId', options.projectId);
        if (options?.allowDuplicate) formData.append('allowDuplicate', 'true');
        const res = await fetch('/api/references/upload', {
          method: 'POST',
          body: formData,
        });
        const payload = (await res.json()) as {
          uploaded?: ReferenceItem[];
          duplicates?: Array<{ fileName: string; existingId: string; existingTitle: string }>;
          failures?: Array<{ error: string }>;
          revision?: number;
          error?: string;
        };

        if (res.ok && payload.uploaded && payload.uploaded.length > 0) {
          const item = payload.uploaded[0];
          const titledItem =
            options?.title && options.title.trim() ? { ...item, title: options.title.trim() } : item;
          addUploadedReferences([titledItem], payload.revision);
          const cloudRes = await uploadReferenceBinaryToCloudStorage(file, titledItem, {
            fileName: file.name,
            mimeType: file.type || titledItem.mimeType,
            projectId: options?.projectId || titledItem.projectId,
          });
          const resolvedUrl = cloudRes.durableUrl || titledItem.fileUrl || titledItem.imageUrl;
          const isImg = (file.type || titledItem.mimeType || '').startsWith('image/');
          const finalItem: ReferenceItem = {
            ...titledItem,
            ...(cloudRes.storagePath ? { storagePath: cloudRes.storagePath } : {}),
            ...(cloudRes.durableUrl
              ? {
                  storageUrl: cloudRes.durableUrl,
                  fileUrl: cloudRes.durableUrl,
                  ...(isImg ? { imageUrl: cloudRes.durableUrl } : {}),
                }
              : {}),
            cloudUploadStatus: cloudRes.status,
          };
          return {
            ok: true,
            referenceItem: finalItem,
            fileUrl: resolvedUrl,
          };
        }

        if (payload.duplicates && payload.duplicates.length > 0) {
          const existing = storeRef.current.references.find(
            (r) => r.id === payload.duplicates![0].existingId
          );
          if (existing) {
            return {
              ok: true,
              referenceItem: existing,
              fileUrl: existing.storageUrl || existing.fileUrl || existing.imageUrl,
            };
          }
        }

        return {
          ok: false,
          error: payload.failures?.[0]?.error || payload.error || `Upload failed (HTTP ${res.status}).`,
        };
      } catch (err) {
        return { ok: false, error: (err as Error).message || 'Upload failed.' };
      }
    },
    [addUploadedReferences, uploadReferenceBinaryToCloudStorage]
  );

  // Thumbnails
  const createThumbnailConcept = useCallback(
    (input: Omit<ThumbnailConcept, 'id' | 'versions' | 'updatedAt'>): ThumbnailConcept => {
      const now = new Date().toISOString();
      const concept: ThumbnailConcept = {
        ...input,
        id: createId('thm'),
        versions: [
          {
            id: createId('tver'),
            versionNumber: 1,
            label: 'Initial Concept v1',
            mainVisualConcept: input.mainVisualConcept,
            textOverlay: input.textOverlay,
            compositionNotes: input.compositionNotes,
            colorAndLightingNotes: input.colorAndLightingNotes,
            createdAt: now,
          },
        ],
        updatedAt: now,
      };
      setStoreAndMarkDirty((prev) => ({
        ...prev,
        thumbnailConcepts: [concept, ...prev.thumbnailConcepts],
      }));
      setSelectedThumbnailId(concept.id);
      return concept;
    },
    [setStoreAndMarkDirty]
  );

  const updateThumbnailConcept = useCallback(
    (id: string, patch: Partial<ThumbnailConcept>) => {
      const now = new Date().toISOString();
      setStoreAndMarkDirty((prev) => ({
        ...prev,
        thumbnailConcepts: prev.thumbnailConcepts.map((t) =>
          t.id === id ? { ...t, ...patch, updatedAt: now } : t
        ),
      }));
    },
    [setStoreAndMarkDirty]
  );

  const saveThumbnailVersion = useCallback(
    (id: string, label: string) => {
      const now = new Date().toISOString();
      setStoreAndMarkDirty((prev) => ({
        ...prev,
        thumbnailConcepts: prev.thumbnailConcepts.map((t) => {
          if (t.id !== id) return t;
          const nextNum = t.versions.reduce((m, v) => Math.max(m, v.versionNumber), 0) + 1;
          return {
            ...t,
            updatedAt: now,
            versions: [
              ...t.versions,
              {
                id: createId('tver'),
                versionNumber: nextNum,
                label: label.trim() || `Version ${nextNum}`,
                mainVisualConcept: t.mainVisualConcept,
                textOverlay: t.textOverlay,
                compositionNotes: t.compositionNotes,
                colorAndLightingNotes: t.colorAndLightingNotes,
                generatedImageUrl: t.generatedImageUrl,
                createdAt: now,
              },
            ],
          };
        }),
      }));
    },
    [setStoreAndMarkDirty]
  );

  const deleteThumbnailConcept = useCallback(
    (id: string) => {
      setStoreAndMarkDirty((prev) => ({
        ...prev,
        thumbnailConcepts: prev.thumbnailConcepts.filter((t) => t.id !== id),
      }));
      setSelectedThumbnailId((curr) => (curr === id ? null : curr));
    },
    [setStoreAndMarkDirty]
  );

  // Notes
  const createNote = useCallback(
    (input: Omit<QuickNote, 'id' | 'createdAt' | 'updatedAt'>): QuickNote => {
      const now = new Date().toISOString();
      const note: QuickNote = {
        ...input,
        id: createId('note'),
        createdAt: now,
        updatedAt: now,
      };
      setStoreAndMarkDirty((prev) => ({
        ...prev,
        notes: [note, ...prev.notes],
      }));
      return note;
    },
    [setStoreAndMarkDirty]
  );

  const updateNote = useCallback(
    (id: string, patch: Partial<QuickNote>) => {
      const now = new Date().toISOString();
      setStoreAndMarkDirty((prev) => ({
        ...prev,
        notes: prev.notes.map((n) => (n.id === id ? { ...n, ...patch, updatedAt: now } : n)),
      }));
    },
    [setStoreAndMarkDirty]
  );

  const deleteNote = useCallback(
    (id: string) => {
      setStoreAndMarkDirty((prev) => ({
        ...prev,
        notes: prev.notes.filter((n) => n.id !== id),
      }));
    },
    [setStoreAndMarkDirty]
  );

  // Conversations
  const createConversation = useCallback(
    (options?: {
      title?: string;
      agentRole?: AiAgentRole;
      contextType?: AssistantContextType;
      projectId?: string;
      scriptId?: string;
      thumbnailId?: string;
      youtubeVideoId?: string;
      selectedReferenceIds?: string[];
      skipSelect?: boolean;
      initialMessages?: ChatMessage[];
    }): Conversation => {
      const now = new Date().toISOString();
      const inferredRole: AiAgentRole =
        options?.agentRole ||
        (options?.youtubeVideoId
          ? 'analytics'
          : options?.scriptId || options?.contextType === 'Script Context'
          ? 'script'
          : options?.thumbnailId || options?.contextType === 'Thumbnail Context'
          ? 'thumbnail'
          : options?.contextType === 'Storyboard Context'
          ? 'storyboard'
          : options?.contextType === 'Research Context'
          ? 'reference'
          : 'main');
      const conv: Conversation = {
        id: createId('conv'),
        title: options?.title || (inferredRole === 'main' ? 'New Ryuichi Chat' : 'New Studio Session'),
        agentRole: inferredRole,
        contextType: options?.contextType || 'General Assistant',
        projectId: options?.projectId,
        scriptId: options?.scriptId,
        thumbnailId: options?.thumbnailId,
        youtubeVideoId: options?.youtubeVideoId,
        selectedReferenceIds: options?.selectedReferenceIds ?? [],
        messages: options?.initialMessages ?? [],
        updatedAt: now,
      };
      setStoreAndMarkDirty((prev) => ({
        ...prev,
        conversations: [conv, ...prev.conversations],
      }));
      if (!options?.skipSelect) {
        setSelectedConversationId(conv.id);
      }
      return conv;
    },
    [setStoreAndMarkDirty]
  );

  const appendConversationMessages = useCallback(
    (conversationId: string, messages: ChatMessage[], autoTitle?: string) => {
      const now = new Date().toISOString();
      setStoreAndMarkDirty((prev) => ({
        ...prev,
        conversations: prev.conversations.map((c) => {
          if (c.id !== conversationId) return c;
          const existingIds = new Set(c.messages.map((m) => m.id));
          const fresh = messages.filter((m) => !existingIds.has(m.id));
          if (fresh.length === 0) return c;
          return {
            ...c,
            title:
              autoTitle &&
              (c.title === 'New Studio Session' ||
                c.title === 'New Assistant Chat' ||
                c.title === 'New Ryuichi Chat' ||
                c.title === 'New Chat' ||
                c.messages.length === 0)
                ? autoTitle.slice(0, 48)
                : c.title,
            messages: [...c.messages, ...fresh],
            updatedAt: now,
          };
        }),
      }));
    },
    [setStoreAndMarkDirty]
  );

  // Background-resilient Assistant Chat dispatch: survives module switches & page reloads via server commit
  const sendAssistantMessageTask = useCallback(
    async (params: {
      taskId?: string;
      conversationId: string;
      prompt: string;
      contextType: AssistantContextType;
      contextSummary?: string;
      projectId?: string;
      selectedReferenceIds: string[];
      messageReferenceIds?: string[];
      conversationReferenceIds?: string[];
      selectedScriptReferenceIds?: string[];
      selectedScriptsPayload?: Array<Record<string, unknown>>;
      useLearnedStyleProfile?: boolean;
      enableSearchGrounding: boolean;
      thinkingDepth: 'LOW' | 'HIGH' | 'XHIGH';
      attachment?: {
        name: string;
        mimeType: string;
        dataBase64?: string;
        textContent?: string;
      };
    }): Promise<{
      ok: boolean;
      cancelled?: boolean;
      taskId?: string;
      error?: string;
      usage?: ApiConnectionStatus['sessionUsage'];
      run?: OrchestrationRun;
      approvalsCreated?: ApprovalRequest[];
      processingMode?: 'fast' | 'task';
      taskComplexity?: 'simple' | 'moderate' | 'complex';
      referenceNotice?: string;
    }> => {
      const userMsgId = createId('msg');
      const assistantMsgId = createId('msg');
      const taskId = params.taskId || createId('tsk');
      const controller = new AbortController();
      registerTaskAbortController(taskId, controller);

      const userMsg: ChatMessage = {
        id: userMsgId,
        role: 'user',
        content: params.prompt,
        createdAt: new Date().toISOString(),
        attachmentName: params.attachment?.name,
      };

      const targetConv = storeRef.current.conversations.find((c) => c.id === params.conversationId);
      const historyForApi = [
        ...(targetConv?.messages || []).slice(-14).map((m) => ({
          role: m.role,
          content: m.content,
        })),
        { role: 'user' as const, content: params.prompt },
      ];

      appendConversationMessages(params.conversationId, [userMsg], params.prompt);

      try {
        const res = await fetch('/api/gemini/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            taskId,
            conversationId: params.conversationId,
            clientUserMsgId: userMsgId,
            assistantMsgId,
            userMessageText: params.prompt,
            messages: historyForApi,
            contextType: params.contextType,
            contextSummary: params.contextSummary,
            projectId: params.projectId,
            selectedReferenceIds: params.selectedReferenceIds,
            messageReferenceIds: params.messageReferenceIds,
            conversationReferenceIds: params.conversationReferenceIds,
            selectedScriptReferenceIds: params.selectedScriptReferenceIds,
            selectedScriptsPayload: params.selectedScriptsPayload,
            styleProfile: storeRef.current.settings.scriptStyleProfile,
            useLearnedStyleProfile: params.useLearnedStyleProfile ?? true,
            enableSearchGrounding: params.enableSearchGrounding,
            thinkingDepth: params.thinkingDepth,
            attachment: params.attachment,
          }),
        });

        const data = (await res.json().catch(() => ({}))) as {
          text?: string;
          sources?: Array<{ title: string; uri: string }>;
          usage?: ApiConnectionStatus['sessionUsage'];
          referencedIds?: string[];
          referenceCards?: ChatReferenceCard[];
          run?: OrchestrationRun;
          approvalsCreated?: ApprovalRequest[];
          processingMode?: 'fast' | 'task';
          taskComplexity?: 'simple' | 'moderate' | 'complex';
          referenceNotice?: string;
          revision?: number;
          cancelled?: boolean;
          error?: string;
        };

        if (res.status === 499 || data.cancelled) {
          return { ok: false, cancelled: true, taskId, error: data.error || 'Cancelled by user.' };
        }

        if (!res.ok) {
          throw new Error(data.error || 'Ryuichi AI request failed.');
        }

        if (typeof data.revision === 'number') {
          serverRevisionRef.current = Math.max(serverRevisionRef.current, data.revision);
        }

        const aiMsg: ChatMessage = {
          id: assistantMsgId,
          role: 'assistant',
          content: data.text || 'No response returned.',
          createdAt: new Date().toISOString(),
          sources: data.sources,
          referencedIds: data.referencedIds,
          referenceCards: data.referenceCards,
          usage: data.usage,
          processingMode: data.processingMode,
          taskComplexity: data.taskComplexity,
          referenceNotice: data.referenceNotice,
        };

        appendConversationMessages(params.conversationId, [aiMsg]);
        if (data.usage) {
          setApiStatus((prev) => ({ ...prev, sessionUsage: data.usage }));
        }
        if (data.run || (data.referenceCards && data.referenceCards.some((c) => c.relation === 'used'))) {
          void syncLatestStoreFromServer();
        }
        return {
          ok: true,
          taskId,
          usage: data.usage,
          run: data.run,
          approvalsCreated: data.approvalsCreated,
          processingMode: data.processingMode,
          taskComplexity: data.taskComplexity,
          referenceNotice: data.referenceNotice,
        };
      } catch (err) {
        if ((err as Error).name === 'AbortError') {
          return { ok: false, cancelled: true, taskId, error: 'Cancelled by user.' };
        }
        return { ok: false, taskId, error: (err as Error).message };
      } finally {
        unregisterTaskAbortController(taskId);
      }
    },
    [
      appendConversationMessages,
      registerTaskAbortController,
      syncLatestStoreFromServer,
      unregisterTaskAbortController,
    ]
  );

  const decideApproval = useCallback(
    async (
      approvalId: string,
      decision: 'approved' | 'rejected',
      decisionNote?: string
    ): Promise<{
      ok: boolean;
      error?: string;
      resultSummary?: string;
      createdEntityId?: string;
      createdItem?: ReferenceItem;
    }> => {
      try {
        const res = await fetch(`/api/approvals/${encodeURIComponent(approvalId)}/decide`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ decision, decisionNote }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          error?: string;
          resultSummary?: string;
          createdEntityId?: string;
          createdItem?: ReferenceItem;
        };
        if (!res.ok || !data.ok) {
          return { ok: false, error: data.error || `Request failed (${res.status})` };
        }
        await syncLatestStoreFromServer();
        return {
          ok: true,
          resultSummary: data.resultSummary,
          createdEntityId: data.createdEntityId,
          createdItem: data.createdItem,
        };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    },
    [syncLatestStoreFromServer]
  );

  const restoreArchivedAsset = useCallback(
    async (entityType: string, id: string): Promise<{ ok: boolean; error?: string }> => {
      try {
        const res = await fetch(
          `/api/assets/restore/${encodeURIComponent(entityType)}/${encodeURIComponent(id)}`,
          { method: 'POST', credentials: 'same-origin' }
        );
        const data = (await res.json()) as { ok?: boolean; error?: string };
        if (!res.ok || !data.ok) {
          return { ok: false, error: data.error || `Restore failed (${res.status})` };
        }
        await syncLatestStoreFromServer();
        return { ok: true };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    },
    [syncLatestStoreFromServer]
  );

  const updateConversationMeta = useCallback(
    (
      conversationId: string,
      patch: Partial<
        Pick<
          Conversation,
          'title' | 'contextType' | 'projectId' | 'selectedReferenceIds' | 'selectedScriptReferenceIds'
        >
      >
    ) => {
      const now = new Date().toISOString();
      setStoreAndMarkDirty((prev) => ({
        ...prev,
        conversations: prev.conversations.map((c) =>
          c.id === conversationId ? { ...c, ...patch, updatedAt: now } : c
        ),
      }));
    },
    [setStoreAndMarkDirty]
  );

  const clearConversationMessages = useCallback(
    (conversationId: string) => {
      const now = new Date().toISOString();
      setStoreAndMarkDirty((prev) => ({
        ...prev,
        conversations: prev.conversations.map((c) =>
          c.id === conversationId ? { ...c, messages: [], updatedAt: now } : c
        ),
      }));
    },
    [setStoreAndMarkDirty]
  );

  const deleteConversation = useCallback(
    (conversationId: string) => {
      setStoreAndMarkDirty((prev) => ({
        ...prev,
        conversations: prev.conversations.filter((c) => c.id !== conversationId),
      }));
      setSelectedConversationId((curr) => (curr === conversationId ? null : curr));
    },
    [setStoreAndMarkDirty]
  );

  // Settings, Storage & Backup
  const updateSettings = useCallback(
    (patch: Partial<UserSettings>) => {
      setStoreAndMarkDirty((prev) => ({
        ...prev,
        settings: {
          ...prev.settings,
          ...patch,
          aiToolPermissions: patch.aiToolPermissions
            ? { ...(prev.settings.aiToolPermissions || {}), ...patch.aiToolPermissions }
            : prev.settings.aiToolPermissions,
          notificationPrefs: patch.notificationPrefs
            ? { ...(prev.settings.notificationPrefs || {}), ...patch.notificationPrefs }
            : prev.settings.notificationPrefs,
          privacyPrefs: patch.privacyPrefs
            ? { ...(prev.settings.privacyPrefs || {}), ...patch.privacyPrefs }
            : prev.settings.privacyPrefs,
        },
      }));
    },
    [setStoreAndMarkDirty]
  );

  const markAllNotificationsRead = useCallback(() => {
    setStoreAndMarkDirty((prev) => ({
      ...prev,
      notifications: prev.notifications.map((n) => ({ ...n, read: true })),
    }));
  }, [setStoreAndMarkDirty]);

  const exportBackup = useCallback(() => {
    const dateStamp = new Date().toISOString().slice(0, 10);
    downloadTextFile(
      `curiouspsychty-studio-backup-${dateStamp}.json`,
      JSON.stringify(store, null, 2),
      'application/json;charset=utf-8'
    );
  }, [store]);

  const importBackup = useCallback(
    (jsonText: string): { ok: boolean; error?: string } => {
      try {
        const parsed = JSON.parse(jsonText) as Partial<StudioStore>;
        if (!parsed || !Array.isArray(parsed.projects) || !parsed.settings) {
          return { ok: false, error: 'Invalid backup structure: missing projects or settings.' };
        }
        const fallback = createInitialStudioStore();
        const merged: StudioStore = {
          projects: parsed.projects,
          references: Array.isArray(parsed.references) ? parsed.references : [],
          scripts: Array.isArray(parsed.scripts) ? parsed.scripts : [],
          scriptVersions: Array.isArray(parsed.scriptVersions) ? parsed.scriptVersions : [],
          storyboardScenes: Array.isArray(parsed.storyboardScenes) ? parsed.storyboardScenes : [],
          thumbnailConcepts: Array.isArray(parsed.thumbnailConcepts) ? parsed.thumbnailConcepts : [],
          notes: Array.isArray(parsed.notes) ? parsed.notes : [],
          conversations: Array.isArray(parsed.conversations) ? parsed.conversations : [],
          settings: { ...fallback.settings, ...parsed.settings },
          notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
        };
        setStoreAndMarkDirty(() => merged);
        return { ok: true };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    },
    [setStoreAndMarkDirty]
  );

  const fetchStorageSummary = useCallback(async (): Promise<{
    ok: boolean;
    summary?: StudioStorageSummary;
    error?: string;
  }> => {
    try {
      const res = await fetch('/api/storage/summary', { credentials: 'same-origin' });
      const data = (await res.json()) as {
        ok?: boolean;
        summary?: StudioStorageSummary;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.summary) {
        return { ok: false, error: data.error || `Failed (${res.status})` };
      }
      return { ok: true, summary: data.summary };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }, []);

  const permanentlyDeleteArchivedItem = useCallback(
    async (
      entityType: 'project' | 'script' | 'reference' | 'thumbnail' | 'note',
      entityId: string
    ): Promise<{ ok: boolean; summary?: StudioStorageSummary; error?: string }> => {
      try {
        const res = await fetch('/api/storage/permanent-delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ entityType, entityId, confirmed: true }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          revision?: number;
          summary?: StudioStorageSummary;
          error?: string;
        };
        if (!res.ok || !data.ok) {
          return { ok: false, error: data.error || `Delete failed (${res.status})` };
        }
        if (entityType === 'reference') {
          const uid = firebaseUserRef.current?.uid || 'guest';
          await deleteLocalFileBlob(uid, entityId);
          setLocalFileBlobIds((prev) => prev.filter((id) => id !== entityId));
        }
        await syncLatestStoreFromServer();
        return { ok: true, summary: data.summary };
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
    },
    [syncLatestStoreFromServer]
  );

  const resetSettingsOnly = useCallback(async (): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await fetch('/api/settings/reset', {
        method: 'POST',
        credentials: 'same-origin',
      });
      const data = (await res.json()) as {
        ok?: boolean;
        settings?: UserSettings;
        revision?: number;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.settings) {
        return { ok: false, error: data.error || `Reset settings failed (${res.status})` };
      }
      if (typeof data.revision === 'number') {
        serverRevisionRef.current = Math.max(serverRevisionRef.current, data.revision);
      }
      setStore((prev) => ({
        ...prev,
        settings: data.settings!,
      }));
      isDirtyRef.current = false;
      setSaveStatus('saved');
      return { ok: true };
    } catch (err) {
      const defaults = createDefaultUserSettings();
      setStore((prev) => ({ ...prev, settings: defaults }));
      return { ok: false, error: (err as Error).message };
    }
  }, []);

  const resetWorkspace = useCallback(async () => {
    try {
      const res = await fetch('/api/studio/reset', { method: 'POST' });
      if (res.ok) {
        const fresh = (await res.json()) as StudioStore;
        serverRevisionRef.current = fresh.revision ?? 1;
        isDirtyRef.current = false;
        setStore(fresh);
        setSelectedProjectId(null);
        setSelectedScriptId(fresh.scripts[0]?.id ?? null);
        setSelectedThumbnailId(fresh.thumbnailConcepts[0]?.id ?? null);
        setSelectedConversationId(fresh.conversations[0]?.id ?? null);
        setSelectedAnalyticsVideoId(null);
        setSaveStatus('saved');
        return;
      }
    } catch {
      // Fallback
    }
    const fresh = createInitialStudioStore();
    isDirtyRef.current = false;
    setStore(fresh);
    setSelectedProjectId(null);
    setSelectedScriptId(fresh.scripts[0]?.id ?? null);
    setSelectedThumbnailId(fresh.thumbnailConcepts[0]?.id ?? null);
    setSelectedConversationId(fresh.conversations[0]?.id ?? null);
    setSelectedAnalyticsVideoId(null);
  }, []);

  return (
    <StudioContext.Provider
      value={{
        store,
        isLoaded,
        apiStatus,
        refreshApiStatus,
        activeSection,
        settingsSubView,
        setSettingsSubView,
        editorWorkspaceOpen,
        openEditorWorkspace,
        closeEditorWorkspace,
        navigateTo,
        selectedProjectId,
        setSelectedProjectId,
        selectedScriptId,
        setSelectedScriptId,
        selectedReferenceId,
        setSelectedReferenceId,
        selectedThumbnailId,
        setSelectedThumbnailId,
        selectedStoryboardSceneId,
        setSelectedStoryboardSceneId,
        selectedConversationId,
        setSelectedConversationId,
        selectedAnalyticsVideoId,
        setSelectedAnalyticsVideoId,
        analyticsDateRange,
        setAnalyticsDateRange,
        pendingCreateTrigger,
        clearPendingCreateTrigger,
        isOnline,
        hasPendingOfflineSync,
        lastLocalSavedAt,
        lastSyncedAt,
        justSyncedMessage,
        saveStatus,
        lastSavedAt,
        saveError,
        markUnsaved,
        saveNow,
        syncLatestStoreFromServer,
        oauthConnecting,
        oauthError,
        connectYouTubeOAuth,
        switchYouTubeOAuthAccount,
        disconnectYouTubeOAuth,
        tasks,
        activeTaskCount,
        cancellingTaskIds,
        clearFinishedTasks,
        cancelTask,
        getTaskById,
        getActiveTaskForModule,
        registerTaskAbortController,
        unregisterTaskAbortController,
        uploadQueue,
        enqueueUploadFiles,
        retryUploadQueueItem,
        dismissUploadQueueItem,
        clearCompletedUploads,
        assistantDrafts,
        setAssistantDraft,
        sendAssistantMessageTask,
        decideApproval,
        restoreArchivedAsset,
        createProject,
        updateProject,
        deleteProject,
        createReference,
        addUploadedReferences,
        importTextReference,
        ingestReferenceUrl,
        replaceReferenceFileItem,
        smartOrganizeReferences,
        toggleReferenceAiSelection,
        updateReference,
        deleteReference,
        createScript,
        saveScript,
        restoreScriptVersion,
        deleteScript,
        addStoryboardScene,
        updateStoryboardScene,
        deleteStoryboardScene,
        duplicateStoryboardScene,
        moveStoryboardScene,
        reorderStoryboardScene,
        appendGeneratedScenes,
        saveStoryboardDraft,
        restoreStoryboardVersion,
        uploadMediaFileToLibrary,
        createThumbnailConcept,
        updateThumbnailConcept,
        saveThumbnailVersion,
        deleteThumbnailConcept,
        createNote,
        updateNote,
        deleteNote,
        createConversation,
        appendConversationMessages,
        updateConversationMeta,
        clearConversationMessages,
        deleteConversation,
        updateSettings,
        markAllNotificationsRead,
        exportBackup,
        importBackup,
        fetchStorageSummary,
        permanentlyDeleteArchivedItem,
        resetSettingsOnly,
        resetWorkspace,
        authUser,
        authLoading,
        authError,
        googleSignInConfigured,
        googleClientId,
        googleAuthorizedOrigin,
        signInWithGoogleIdToken,
        signOutGoogleAccount,
        clearGoogleAuthError,
        cloudAuthReady,
        cloudUser,
        cloudSyncStatus,
        cloudSyncError,
        cloudLastSyncedAt,
        cloudDocCount,
        cloudRevision,
        cloudAuthBusy,
        cloudPendingOffline,
        cloudStorageStatus,
        cloudPendingMediaCount,
        cloudDeletedItems,
        signInCloudSync,
        signOutCloudSync,
        syncCloudNow,
        retryPendingMediaUploads,
        refreshDeletedCloudItems,
        restoreDeletedCloudItem,
        localFileBlobIds,
        refreshLocalFileBlobIds,
        getLocalReferenceBlob,
        createStorageFolder,
        renameStorageFolder,
        deleteStorageFolder,
        saveYouTubeSnapshot,
        deleteYouTubeSnapshot,
      }}
    >
      {children}
    </StudioContext.Provider>
  );
};

export function useStudio(): StudioContextValue {
  const ctx = useContext(StudioContext);
  if (!ctx) {
    throw new Error('useStudio must be used within StudioProvider');
  }
  return ctx;
}
