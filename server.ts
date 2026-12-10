import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { createDefaultUserSettings, createInitialStudioStore } from './src/data/initialStore.ts';
import type {
  AudienceRetentionHighlight,
  AudienceRetentionPoint,
  AudienceRetentionReport,
  ChatMessage,
  ChatReferenceCard,
  GeneratedMediaTurn,
  ReferenceItem,
  ScriptAuthorshipType,
  ScriptCorrectionFeedback,
  ScriptStyleProfile,
  StoryboardScene,
  StudioStore,
  StudioUiState,
} from './src/types/studio.ts';
import {
  DATA_DIR,
  GENERATED_DIR,
  ROLE_DEFAULT_MODELS,
  UPLOADS_DIR,
  buildReferenceContextBlock,
  buildSettingsInstructionSuffix,
  ensureMediaDirSafe,
  ensureStorageDirs,
  formatGeminiError,
  getConfiguredGeminiEnvKeyNames,
  getGeminiRolesStatus,
  getSessionUsageStats,
  isAbortError,
  resolveGeminiCredential,
  runAnalysisAgent,
  runAssistantAgent,
  runCreativeScriptAgent,
  runCreativeStoryboardBreakdown,
  runImageGenerationAgent,
  runScriptCorrectionLearning,
  runScriptStyleAnalysis,
  runStoryboardChatAgent,
  runStoryboardSuggestionAgent,
  runVideoAnalyticsAssistant,
  type ScriptContextualAction,
  type SupportedAspectRatio,
  type SupportedImageModel,
} from './server/aiService.ts';
import {
  FILIPINO_STORYTELLING_CORE_SYSTEM_INSTRUCTION,
  buildLearnedStyleProfileBlock,
  buildSelectedScriptReferencesBlock,
  isStyleLearningEligible,
  mergeCorrectionFeedbackIntoProfile,
  mergeObservationIntoStyleProfile,
  type SelectedScriptPayload,
} from './server/scriptLearningService.ts';
import { retrieveProjectIntelligence } from './server/retrievalService.ts';
import { classifyRyuichiIntentWithAi } from './server/intentRouter.ts';
import {
  SUPPORTED_REFERENCE_FORMATS,
  createTextReferenceItem,
  generateAiReferenceTitleAndLabel,
  getSupportedExtensionList,
  ingestReferenceFromUrl,
  processAndStoreUploadedFile,
  replaceReferenceFile,
} from './server/referenceProcessor.ts';
import {
  type AuthPlatform,
  GoogleIdTokenError,
  checkGoogleOriginAuthorization,
  clearAppAuthCookie,
  extractAppAuthToken,
  getGoogleSignInServerConfig,
  resolveAppAuthSession,
  resolvePublicOrigin,
  revokeAppAuthSession,
  setAppAuthCookie,
  upsertGoogleUserAndCreateSession,
  verifyGoogleIdToken,
} from './server/googleAuthService.ts';
import {
  clearOAuthSessionCookie,
  createOAuthSession,
  deleteOAuthSession,
  getValidOAuthAccessToken,
  parseSessionCookie,
  setOAuthSessionCookie,
  updateOAuthSessionChannelTitle,
  verifySameOriginMutation,
} from './server/oauthSessionStore.ts';
import { isTaskCancelledError, taskManager } from './server/taskManager.ts';

import {
  appendAuditLog,
  appendYouTubeSnapshot,
  commitStoreUpdate,
  computeStudioStorageSummary,
  readStudioStore,
  shouldEmitStudioNotification,
  writeStudioStore,
} from './server/studioDb.ts';
import { resolveApprovalDecision, runMainOrchestrator } from './server/orchestrator.ts';
import { getToolRegistryManifest } from './server/toolRegistry.ts';
import { registerPhase3ComponentTools } from './server/componentTools.ts';
import { registerPhase4FileTools } from './server/fileTools.ts';
import {
  buildProjectFileTree,
  clearConsoleLogs,
  clearEditorChatHistory,
  createProjectFile,
  deleteProjectFile,
  getEditorCredentialStatus,
  getEditorSessionSnapshot,
  readProjectFile,
  restoreEditorSessionHistory,
  rollbackProjectChange,
  runProjectBuildCheck,
  saveEditorCheckpoint,
  searchProjectFiles,
  subscribeEditorStream,
  writeProjectFile,
} from './server/editorService.ts';
import { runEditorPresidentTurn } from './server/editorAgent.ts';

const PORT = Number(process.env.PORT) || 3000;

const uploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 45 * 1024 * 1024, // 45 MB per file
    files: 20,
  },
});

function serveSafeMediaFile(baseDir: string, rawFilename: string, req: express.Request, res: express.Response): void {
  const safeName = path.basename(rawFilename || '');
  if (!safeName || safeName !== rawFilename) {
    res.status(400).json({ error: 'Invalid media filename.' });
    return;
  }
  const targetPath = path.resolve(baseDir, safeName);
  try {
    ensureMediaDirSafe(baseDir, targetPath);
  } catch {
    res.status(400).json({ error: 'Invalid media file path.' });
    return;
  }
  if (!fs.existsSync(targetPath)) {
    res.status(404).json({ error: 'Media file not found.' });
    return;
  }

  const ext = path.extname(safeName).toLowerCase();
  const mime = SUPPORTED_REFERENCE_FORMATS[ext]?.mime || 'application/octet-stream';
  const stat = fs.statSync(targetPath);

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Accept-Ranges', 'bytes');
  if (ext === '.svg') {
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline';");
  }

  const rangeHeader = req.headers.range;
  if (rangeHeader && (mime.startsWith('audio/') || mime.startsWith('video/'))) {
    const match = rangeHeader.match(/bytes=(\d+)-(\d*)/);
    if (match) {
      const start = Number(match[1]);
      const end = match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
      if (start >= 0 && start <= end && end < stat.size) {
        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${stat.size}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': end - start + 1,
          'Content-Type': mime,
        });
        fs.createReadStream(targetPath, { start, end }).pipe(res);
        return;
      }
    }
  }

  res.setHeader('Content-Type', mime);
  res.setHeader('Content-Length', stat.size);
  fs.createReadStream(targetPath).pipe(res);
}

function unlinkUnreferencedMediaFile(store: StudioStore, mediaUrl?: string): boolean {
  if (!mediaUrl || typeof mediaUrl !== 'string') return false;
  const cleanUrl = mediaUrl.split('?')[0];
  let baseDir: string | null = null;
  let filename = '';
  if (cleanUrl.startsWith('/api/media/uploads/')) {
    baseDir = UPLOADS_DIR;
    filename = path.basename(cleanUrl.slice('/api/media/uploads/'.length));
  } else if (cleanUrl.startsWith('/api/media/generated/')) {
    baseDir = GENERATED_DIR;
    filename = path.basename(cleanUrl.slice('/api/media/generated/'.length));
  }
  if (!baseDir || !filename) return false;

  const stillReferenced =
    store.references.some((r) => (r.fileUrl || '').split('?')[0] === cleanUrl || (r.imageUrl || '').split('?')[0] === cleanUrl) ||
    store.thumbnailConcepts.some((t) => (t.generatedImageUrl || '').split('?')[0] === cleanUrl) ||
    store.storyboardScenes.some(
      (s) =>
        (s.referenceImageUrl || '').split('?')[0] === cleanUrl ||
        (s.generatedImageUrl || '').split('?')[0] === cleanUrl
    ) ||
    (store.settings.profileAvatarUrl || '').split('?')[0] === cleanUrl;

  if (stillReferenced) return false;

  try {
    const fullPath = path.resolve(baseDir, filename);
    ensureMediaDirSafe(baseDir, fullPath);
    if (fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

function extractYouTubeVideoId(input: string): string | null {
  const trimmed = input.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.replace(/^www\./, '');
    if (host === 'youtu.be') {
      const id = parsed.pathname.slice(1).split('/')[0];
      return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host === 'youtube.com' || host === 'm.youtube.com') {
      const v = parsed.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
      const match = parsed.pathname.match(/\/(?:shorts|embed|live)\/([a-zA-Z0-9_-]{11})/);
      if (match) return match[1];
    }
  } catch {
    return null;
  }
  return null;
}

function resolveYouTubeCredential(): { apiKey?: string; envBearer?: string } {
  const candidates = [
    process.env.YOUTUBE_API_KEY,
    process.env.YOUTUBE_DATA_API_KEY,
    process.env.YOUTUBE_ANALYTICS_API_KEY,
    process.env.ANALYSIS_DATA_API_KEY,
  ];
  for (const raw of candidates) {
    const val = raw?.trim();
    if (!val || val === 'MY_YOUTUBE_API_KEY') continue;
    if (val.startsWith('ya29.')) {
      return { envBearer: val };
    }
    return { apiKey: val };
  }
  return {};
}

function resolveGoogleOAuthConfig(): { clientId: string; clientSecret: string } | null {
  const clientId =
    process.env.GOOGLE_CLIENT_ID?.trim() ||
    process.env.YOUTUBE_CLIENT_ID?.trim() ||
    process.env.CLIENT_ID?.trim() ||
    process.env.OAUTH_CLIENT_ID?.trim() ||
    '';
  const clientSecret =
    process.env.GOOGLE_CLIENT_SECRET?.trim() ||
    process.env.YOUTUBE_CLIENT_SECRET?.trim() ||
    process.env.CLIENT_SECRET?.trim() ||
    process.env.OAUTH_CLIENT_SECRET?.trim() ||
    '';
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

function getYouTubeRedirectUri(req: express.Request): string {
  const explicitOverride =
    process.env.GOOGLE_REDIRECT_URI?.trim() ||
    process.env.YOUTUBE_REDIRECT_URI?.trim() ||
    process.env.OAUTH_REDIRECT_URI?.trim();
  if (explicitOverride && /^https?:\/\//i.test(explicitOverride)) {
    return explicitOverride.replace(/\/+$/, '');
  }
  const forwardedHost = (req.headers['x-forwarded-host'] as string | undefined)?.split(',')[0]?.trim();
  const rawHost = (forwardedHost || req.get('host') || '').toLowerCase();
  const appUrl = process.env.APP_URL?.trim();
  let appHost = '';
  if (appUrl && appUrl !== 'MY_APP_URL' && /^https?:\/\//i.test(appUrl)) {
    try {
      appHost = new URL(appUrl).host.toLowerCase();
    } catch {
      appHost = '';
    }
  }
  const isKnownRunAppHost =
    Boolean(rawHost) &&
    rawHost.endsWith('.run.app') &&
    (/^ais-(dev|pre)-/i.test(rawHost) || (Boolean(appHost) && rawHost === appHost));

  if (isKnownRunAppHost) {
    return `https://${rawHost}/auth/youtube/callback`;
  }
  if (appUrl && appUrl !== 'MY_APP_URL' && /^https?:\/\//i.test(appUrl)) {
    return `${appUrl.replace(/\/+$/, '')}/auth/youtube/callback`;
  }
  const forwardedProto = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim();
  const proto = forwardedProto || req.protocol || 'http';
  const host = rawHost || `localhost:${PORT}`;
  return `${proto}://${host}/auth/youtube/callback`;
}

const oauthStates = new Map<string, { expiresAt: number; handoffId: string }>();
const oauthExchangeCodes = new Map<
  string,
  { accessToken: string; refreshToken?: string; scope?: string; expiresIn: number; expiresAt: number }
>();
const oauthHandoffs = new Map<
  string,
  { status: 'pending' | 'ready' | 'error'; exchangeCode?: string; error?: string; expiresAt: number }
>();

function pruneOAuthMaps(): void {
  const now = Date.now();
  for (const [k, entry] of oauthStates.entries()) {
    if (entry.expiresAt < now) oauthStates.delete(k);
  }
  for (const [k, entry] of oauthExchangeCodes.entries()) {
    if (entry.expiresAt < now) oauthExchangeCodes.delete(k);
  }
  for (const [k, entry] of oauthHandoffs.entries()) {
    if (entry.expiresAt < now) oauthHandoffs.delete(k);
  }
}

async function resolveEffectiveYouTubeBearer(req: express.Request): Promise<{
  bearerToken: string;
  sessionAuthenticated: boolean;
  sessionExpiresAt?: string;
  channelId?: string;
  channelTitle?: string;
  channelHandle?: string;
}> {
  const authHeader = req.headers.authorization;
  const headerToken =
    typeof authHeader === 'string' && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  const rawSessionToken = parseSessionCookie(req);
  if (rawSessionToken) {
    const resolved = await getValidOAuthAccessToken(rawSessionToken, resolveGoogleOAuthConfig());
    if (resolved.accessToken) {
      return {
        bearerToken: resolved.accessToken,
        sessionAuthenticated: true,
        sessionExpiresAt: resolved.expiresAt ? new Date(resolved.expiresAt).toISOString() : undefined,
        channelId: resolved.channelId,
        channelTitle: resolved.channelTitle,
        channelHandle: resolved.channelHandle,
      };
    }
  }

  if (headerToken) {
    return { bearerToken: headerToken, sessionAuthenticated: true };
  }

  const ytCred = resolveYouTubeCredential();
  if (ytCred.envBearer) {
    return { bearerToken: ytCred.envBearer, sessionAuthenticated: false };
  }

  return { bearerToken: '', sessionAuthenticated: false };
}

function extractCleanGoogleErrorText(rawPayload: string): { reason?: string; message: string; isHtml: boolean } {
  const trimmed = (rawPayload || '').trim();
  if (/^<!doctype\s+html|^<html[\s>]/i.test(trimmed)) {
    return { message: '', isHtml: true };
  }
  try {
    const parsed = JSON.parse(trimmed) as {
      error?: {
        message?: string;
        status?: string;
        errors?: Array<{ reason?: string; message?: string }>;
      };
    };
    const reason = parsed?.error?.errors?.[0]?.reason || parsed?.error?.status;
    const rawMsg = parsed?.error?.message || parsed?.error?.errors?.[0]?.message || '';
    const cleaned = rawMsg
      .replace(/<[^>]*>/g, ' ')
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/\s+/g, ' ')
      .trim();
    return { reason, message: cleaned, isHtml: false };
  } catch {
    const stripped = trimmed
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return { message: stripped.slice(0, 220), isHtml: /<[a-z][\s\S]*>/i.test(trimmed) };
  }
}

function formatYouTubeAuthError(status: number, rawPayload: string, apiKeyUsed?: string): string {
  const { reason, message, isHtml } = extractCleanGoogleErrorText(rawPayload);
  if (isHtml) {
    return `YouTube Data API returned an unexpected response (HTTP ${status}). Please refresh and try again.`;
  }
  if (status === 401 && rawPayload.includes('API keys are not supported')) {
    if (apiKeyUsed && !apiKeyUsed.startsWith('AIza')) {
      return 'YouTube Data API v3 rejected the server credential (HTTP 401) because YOUTUBE_API_KEY is not a standard Google Cloud API key (AIza...).';
    }
    return 'YouTube Data API v3 rejected the server credential (HTTP 401). Check that YOUTUBE_API_KEY is a valid Google Cloud API key with YouTube Data API v3 enabled.';
  }
  if (reason === 'accessNotConfigured' || /has not been used in project|is disabled/i.test(message)) {
    return 'YouTube Data API v3 is not enabled for this Google Cloud project yet. Enable it in Google Cloud Console > APIs & Services > Library.';
  }
  if (status === 401 || reason === 'authError') {
    return 'Your Google OAuth session expired. Click Switch Account to sign in again.';
  }
  if (status === 403) {
    return message
      ? `YouTube Data API v3 denied access (HTTP 403): ${message}`
      : 'YouTube Data API v3 returned HTTP 403. Verify that YouTube Data API v3 is enabled in your Google Cloud project.';
  }
  return message
    ? `YouTube Data API v3 returned HTTP ${status}: ${message}`
    : `YouTube Data API v3 returned HTTP ${status}.`;
}

function extractYouTubeAnalyticsEnableDetails(rawPayload: string): {
  reason?: string;
  message: string;
  isHtml: boolean;
  enableApiUrl?: string;
} {
  const { reason, message, isHtml } = extractCleanGoogleErrorText(rawPayload);
  let enableApiUrl: string | undefined;
  const projectMatch = message.match(/project\s+([a-z0-9-]{4,64}|\d{6,20})/i);
  const urlMatch = message.match(/https:\/\/console\.(?:developers|cloud)\.google\.com\/[^\s"'<>]+/i);
  if (urlMatch) {
    enableApiUrl = urlMatch[0];
  } else if (projectMatch) {
    enableApiUrl = `https://console.cloud.google.com/apis/library/youtubeanalytics.googleapis.com?project=${encodeURIComponent(projectMatch[1])}`;
  }
  return { reason, message, isHtml, enableApiUrl };
}

function formatYouTubeAnalyticsError(
  status: number,
  rawPayload: string
): { message: string; enableApiUrl?: string } {
  const { reason, message, isHtml, enableApiUrl } = extractYouTubeAnalyticsEnableDetails(rawPayload);
  if (isHtml) {
    return {
      message: `YouTube Analytics API returned an unexpected response (HTTP ${status}). Try reconnecting your Google account.`,
    };
  }
  if (reason === 'accessNotConfigured' || /has not been used in project|is disabled/i.test(message)) {
    const projectMatch = message.match(/project\s+([a-z0-9-]{4,64}|\d{6,20})/i);
    const projectHint = projectMatch ? ` (Project: ${projectMatch[1]})` : '';
    return {
      message: `YouTube Analytics API is not enabled on your Google Cloud project${projectHint} yet. Click "Enable YouTube Analytics API" below, turn it on, then refresh.`,
      enableApiUrl:
        enableApiUrl || 'https://console.cloud.google.com/apis/library/youtubeanalytics.googleapis.com',
    };
  }
  if (
    status === 401 ||
    reason === 'authError' ||
    reason === 'UNAUTHENTICATED' ||
    /invalid authentication credentials/i.test(message)
  ) {
    return { message: 'Your YouTube OAuth token expired. Click Switch Account to reconnect.' };
  }
  if (
    reason === 'insufficientPermissions' ||
    reason === 'forbidden' ||
    /insufficient.*scope|insufficient.*permission/i.test(message)
  ) {
    return {
      message:
        'YouTube Analytics permission was not granted for this sign-in. Click Switch Account and allow YouTube Analytics read-only access.',
    };
  }
  if (status === 403) {
    return {
      message: message
        ? `YouTube Analytics access denied (HTTP 403): ${message}`
        : 'YouTube Analytics API returned HTTP 403. Make sure you signed in with the channel owner account and enabled YouTube Analytics API.',
    };
  }
  return {
    message: message
      ? `YouTube Analytics API returned HTTP ${status}: ${message}`
      : `YouTube Analytics API returned HTTP ${status}.`,
  };
}

async function startServer() {
  ensureStorageDirs();
  registerPhase3ComponentTools();
  registerPhase4FileTools();
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '20mb' }));
  app.use((req, res, next) => {
    // Required by Google Identity Services (ux_mode: 'popup') so the Google account chooser
    // popup can communicate back to the opener page and receive the full requesting origin.
    if (!req.path.startsWith('/api/')) {
      res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
      res.setHeader('Referrer-Policy', 'no-referrer-when-downgrade');
    }
    next();
  });
  app.use(['/api/auth', '/auth', '/api/status', '/api/youtube'], (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('Vary', 'Cookie, Origin, X-Studio-Session');
    next();
  });

  // Serve safe uploaded & generated studio media
  app.get('/api/media/uploads/:filename', (req, res) => {
    serveSafeMediaFile(UPLOADS_DIR, req.params.filename, req, res);
  });

  app.get('/api/media/generated/:filename', (req, res) => {
    serveSafeMediaFile(GENERATED_DIR, req.params.filename, req, res);
  });

  // Studio store read/write (with optimistic revision protection so stale tabs don't overwrite server updates)
  app.get('/api/studio', (_req, res) => {
    try {
      const store = readStudioStore();
      res.json(store);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.put('/api/studio', (req, res) => {
    try {
      const body = req.body as StudioStore;
      if (!body || typeof body !== 'object' || !Array.isArray(body.projects) || !body.settings) {
        return res.status(400).json({ error: 'Invalid studio store payload.' });
      }
      const current = readStudioStore();
      const serverRev = current.revision ?? 1;
      if (typeof body.revision === 'number' && body.revision < serverRev) {
        return res.status(409).json({
          error: 'Newer server updates exist. Reloading latest studio state.',
          serverStore: current,
        });
      }
      const saved = writeStudioStore({
        ...body,
        fileAssets: current.fileAssets,
        orchestrationRuns: current.orchestrationRuns,
        approvalRequests: current.approvalRequests,
        auditLogs: current.auditLogs,
        youtubeSnapshots: current.youtubeSnapshots,
        uiState: body.uiState ? { ...(current.uiState || {}), ...body.uiState } : current.uiState,
        revision: serverRev + 1,
      });
      res.json({
        ok: true,
        revision: saved.revision,
        updatedAt: saved.updatedAt,
        fileAssets: saved.fileAssets,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.patch('/api/studio/ui-state', (req, res) => {
    try {
      const patch = req.body as Partial<StudioUiState>;
      if (!patch || typeof patch !== 'object') {
        return res.status(400).json({ error: 'Invalid UI state payload.' });
      }
      const current = readStudioStore();
      const nextUiState: StudioUiState = {
        ...(current.uiState || {}),
        ...patch,
      };
      // Save uiState without bumping data revision so it never conflicts with editor auto-saves
      writeStudioStore({
        ...current,
        uiState: nextUiState,
      });
      res.json({ ok: true, uiState: nextUiState });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/studio/reset', (_req, res) => {
    try {
      const initial: StudioStore = {
        ...createInitialStudioStore(),
        revision: 1,
        updatedAt: new Date().toISOString(),
        uiState: {},
      };
      const written = writeStudioStore(initial);
      res.json(written);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Global Task Manager API + Server-Sent Events Stream
  app.get('/api/tasks', (_req, res) => {
    res.json({ tasks: taskManager.listTasks() });
  });

  app.post('/api/tasks/clear', (_req, res) => {
    const tasks = taskManager.clearFinished();
    res.json({ tasks });
  });

  app.post('/api/tasks/:id/cancel', (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: 'Forbidden origin for task cancellation.' });
    }
    const taskId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
    if (!taskId) {
      return res.status(400).json({ error: 'Task ID is required.' });
    }
    const existing = taskManager.getTask(taskId);
    if (!existing) {
      return res.status(404).json({ error: 'Task not found.' });
    }
    const cancelled = taskManager.cancelTask(taskId, 'Cancelled by user');
    res.json({ ok: true, task: cancelled });
  });

  app.get('/api/tasks/stream', (req, res) => {
    taskManager.subscribeStream(req, res);
  });

  // Centralized Orchestration State (Runs, Approvals, Audit Logs, Unified File Assets)
  app.get('/api/orchestration/state', (_req, res) => {
    try {
      const store = readStudioStore();
      res.json({
        orchestrationRuns: store.orchestrationRuns ?? [],
        approvalRequests: store.approvalRequests ?? [],
        auditLogs: store.auditLogs ?? [],
        fileAssets: store.fileAssets ?? [],
        youtubeSnapshots: store.youtubeSnapshots ?? [],
        revision: store.revision,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/orchestration/tools', (_req, res) => {
    res.json({ tools: getToolRegistryManifest() });
  });

  // =========================================================================
  // EDITOR PRESIDENT AI WORKSPACE ROUTES (Settings-Only, Secret-Isolated)
  // =========================================================================
  app.get('/api/editor/state', (_req, res) => {
    try {
      const snapshot = getEditorSessionSnapshot();
      const tree = buildProjectFileTree();
      res.json({ ok: true, ...snapshot, tree });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.get('/api/editor/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendSnapshot = (snapshot: ReturnType<typeof getEditorSessionSnapshot>) => {
      res.write(`data: ${JSON.stringify(snapshot)}\n\n`);
    };

    sendSnapshot(getEditorSessionSnapshot());
    const unsub = subscribeEditorStream(sendSnapshot);
    const heartbeat = setInterval(() => {
      res.write(': keepalive\n\n');
    }, 25000);

    req.on('close', () => {
      clearInterval(heartbeat);
      unsub();
    });
  });

  app.get('/api/editor/tree', (req, res) => {
    try {
      const subPath = typeof req.query.path === 'string' ? req.query.path : '';
      res.json({ ok: true, tree: buildProjectFileTree(subPath) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/editor/search', (req, res) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q : '';
      res.json({ ok: true, results: searchProjectFiles(q) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/editor/file', (req, res) => {
    const filePath = typeof req.query.path === 'string' ? req.query.path : '';
    if (!filePath) {
      return res.status(400).json({ error: 'Query parameter "path" is required.' });
    }
    try {
      const file = readProjectFile(filePath);
      res.json({ ok: true, file });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.put('/api/editor/file', (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: 'Forbidden origin for editor file update.' });
    }
    const { path: relPath, content, summary } = req.body as {
      path?: string;
      content?: string;
      summary?: string;
    };
    if (typeof relPath !== 'string' || typeof content !== 'string') {
      return res.status(400).json({ error: 'File path and content string are required.' });
    }
    try {
      const out = writeProjectFile({ relPath, content, actor: 'user', summary });
      res.json({
        ok: true,
        file: out.file,
        change: out.change,
        tree: buildProjectFileTree(),
        snapshot: getEditorSessionSnapshot(),
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/editor/file', (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: 'Forbidden origin for editor file creation.' });
    }
    const { path: relPath, content, summary } = req.body as {
      path?: string;
      content?: string;
      summary?: string;
    };
    if (typeof relPath !== 'string' || !relPath.trim()) {
      return res.status(400).json({ error: 'New file path is required.' });
    }
    try {
      const out = createProjectFile({
        relPath,
        content: typeof content === 'string' ? content : '',
        actor: 'user',
        summary,
      });
      res.json({
        ok: true,
        file: out.file,
        change: out.change,
        tree: buildProjectFileTree(),
        snapshot: getEditorSessionSnapshot(),
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.delete('/api/editor/file', (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: 'Forbidden origin for editor file deletion.' });
    }
    const relPath =
      typeof req.query.path === 'string'
        ? req.query.path
        : typeof (req.body as { path?: string })?.path === 'string'
        ? (req.body as { path: string }).path
        : '';
    if (!relPath) {
      return res.status(400).json({ error: 'File path is required.' });
    }
    try {
      const change = deleteProjectFile({ relPath, actor: 'user' });
      res.json({
        ok: true,
        change,
        tree: buildProjectFileTree(),
        snapshot: getEditorSessionSnapshot(),
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/editor/rollback', (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: 'Forbidden origin for editor rollback.' });
    }
    const { changeId } = req.body as { changeId?: string };
    if (!changeId) {
      return res.status(400).json({ error: 'changeId is required.' });
    }
    const outcome = rollbackProjectChange(changeId);
    if (!outcome.ok) {
      return res.status(400).json({ error: outcome.error || 'Rollback failed.' });
    }
    res.json({
      ok: true,
      restoredPath: outcome.restoredPath,
      tree: buildProjectFileTree(),
      snapshot: getEditorSessionSnapshot(),
    });
  });

  app.post('/api/editor/save', (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: 'Forbidden origin for editor save.' });
    }
    res.json({ ok: true, snapshot: saveEditorCheckpoint() });
  });

  app.post('/api/editor/build', async (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: 'Forbidden origin for editor build.' });
    }
    const result = await runProjectBuildCheck();
    res.status(result.ok ? 200 : 422).json({
      ok: result.ok,
      durationMs: result.durationMs,
      summary: result.summary,
      error: result.error,
      tree: buildProjectFileTree(),
      snapshot: getEditorSessionSnapshot(),
    });
  });

  app.post('/api/editor/console/clear', (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: 'Forbidden origin for console clear.' });
    }
    res.json({ ok: true, snapshot: clearConsoleLogs() });
  });

  app.post('/api/editor/chat/clear', (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: 'Forbidden origin for chat clear.' });
    }
    res.json({ ok: true, snapshot: clearEditorChatHistory() });
  });

  app.post('/api/editor/state/restore', (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: 'Forbidden origin for editor state restore.' });
    }
    const { messages, changes, lastSavedAt, mode } = (req.body || {}) as {
      messages?: unknown[];
      changes?: unknown[];
      lastSavedAt?: string;
      mode?: 'merge' | 'replace';
    };
    const snapshot = restoreEditorSessionHistory({
      messages: Array.isArray(messages) ? (messages as any[]) : [],
      changes: Array.isArray(changes) ? (changes as any[]) : [],
      lastSavedAt: typeof lastSavedAt === 'string' ? lastSavedAt : undefined,
      mode: mode === 'replace' ? 'replace' : 'merge',
    });
    res.json({ ok: true, snapshot });
  });

  app.post('/api/editor/chat', async (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: 'Forbidden origin for editor AI chat.' });
    }
    const { prompt, mode, activeFilePath, selectedReferenceIds, attachedFiles } = req.body as {
      prompt?: string;
      mode?: 'advisor' | 'execution';
      activeFilePath?: string;
      selectedReferenceIds?: string[];
      attachedFiles?: Array<{ name: string; content: string }>;
    };
    const outcome = await runEditorPresidentTurn({
      prompt: typeof prompt === 'string' ? prompt : '',
      mode: mode === 'advisor' ? 'advisor' : 'execution',
      activeFilePath: typeof activeFilePath === 'string' ? activeFilePath : undefined,
      selectedReferenceIds: Array.isArray(selectedReferenceIds) ? selectedReferenceIds : [],
      attachedFiles: Array.isArray(attachedFiles) ? attachedFiles : [],
    });
    const status = outcome.ok ? 200 : outcome.statusCode || 400;
    res.status(status).json({
      ok: outcome.ok,
      error: outcome.error,
      assistantMessage: outcome.assistantMessage,
      tree: buildProjectFileTree(),
      snapshot: outcome.snapshot,
    });
  });

  app.post('/api/approvals/:id/decide', async (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: 'Forbidden origin for approval decision.' });
    }
    const { decision, decisionNote } = req.body as {
      decision?: 'approved' | 'rejected';
      decisionNote?: string;
    };
    if (decision !== 'approved' && decision !== 'rejected') {
      return res.status(400).json({ error: 'Decision must be "approved" or "rejected".' });
    }
    try {
      const outcome = await resolveApprovalDecision({
        approvalId: req.params.id,
        decision,
        decisionNote,
      });
      if (!outcome.ok) {
        const status = /already exists|duplicate/i.test(outcome.error || '') ? 409 : 404;
        return res.status(status).json({ error: outcome.error || 'Could not resolve approval.' });
      }
      const updated = readStudioStore();
      res.json({
        ok: true,
        approval: outcome.approval,
        createdEntityId: outcome.approval?.createdEntityId,
        createdItem: outcome.createdItem,
        resultSummary: outcome.resultSummary,
        revision: updated.revision,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/assets/restore/:entityType/:id', (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: 'Forbidden origin for asset restore.' });
    }
    const { entityType, id } = req.params;
    const allowed = ['project', 'script', 'reference', 'thumbnail', 'note'];
    if (!allowed.includes(entityType)) {
      return res.status(400).json({ error: 'Unsupported entityType.' });
    }
    let restored = false;
    const updated = commitStoreUpdate((curr) => {
      const nextProjects =
        entityType === 'project'
          ? curr.projects.map((p) => {
              if (p.id !== id) return p;
              restored = true;
              return { ...p, archivedAt: undefined, status: p.status === 'Archived' ? 'Planning' : p.status };
            })
          : curr.projects;
      const nextScripts =
        entityType === 'script'
          ? curr.scripts.map((s) => {
              if (s.id !== id) return s;
              restored = true;
              return { ...s, archivedAt: undefined };
            })
          : curr.scripts;
      const nextReferences =
        entityType === 'reference'
          ? curr.references.map((r) => {
              if (r.id !== id) return r;
              restored = true;
              return { ...r, archivedAt: undefined };
            })
          : curr.references;
      const nextThumbs =
        entityType === 'thumbnail'
          ? curr.thumbnailConcepts.map((t) => {
              if (t.id !== id) return t;
              restored = true;
              return { ...t, archivedAt: undefined };
            })
          : curr.thumbnailConcepts;
      const nextNotes =
        entityType === 'note'
          ? curr.notes.map((n) => {
              if (n.id !== id) return n;
              restored = true;
              return { ...n, archivedAt: undefined };
            })
          : curr.notes;

      if (!restored) return curr;
      return {
        ...curr,
        projects: nextProjects,
        scripts: nextScripts,
        references: nextReferences,
        thumbnailConcepts: nextThumbs,
        notes: nextNotes,
        auditLogs: appendAuditLog(curr, {
          actorAi: 'ceo',
          action: 'restore_from_archive',
          toolName: 'restoreFromArchive',
          entityType,
          entityId: id,
          summary: `Restored ${entityType} [${id}] from Archive.`,
          status: 'executed',
          reversible: true,
        }),
      };
    });
    if (!restored) {
      return res.status(404).json({ error: 'Archived record not found.' });
    }
    res.json({ ok: true, revision: updated.revision });
  });

  // Universal Reference File Upload & Processing Pipeline (with per-file Task Manager progress & duplicate protection)
  app.post('/api/references/upload', (req, res) => {
    uploadMiddleware.array('files', 20)(req, res, async (uploadErr: unknown) => {
      if (uploadErr) {
        const msg =
          (uploadErr as { code?: string; message?: string }).code === 'LIMIT_FILE_SIZE'
            ? 'One or more files exceeded the 45 MB per-file upload limit.'
            : (uploadErr as Error).message || 'File upload failed.';
        return res.status(400).json({ error: msg });
      }

      const files = (req.files as Express.Multer.File[]) || [];
      if (files.length === 0) {
        return res.status(400).json({ error: 'Select or drop at least one file to upload.' });
      }

      const projectId =
        typeof req.body?.projectId === 'string' && req.body.projectId.trim()
          ? req.body.projectId.trim()
          : undefined;
      const allowDuplicate = req.body?.allowDuplicate === 'true';
      const sourceKind = req.body?.sourceKind === 'camera' ? 'camera' : 'upload';

      let rawClientTaskIds: string[] = [];
      if (typeof req.body?.taskIds === 'string') {
        try {
          const parsed = JSON.parse(req.body.taskIds);
          if (Array.isArray(parsed)) rawClientTaskIds = parsed.map(String);
        } catch {
          // Ignore malformed taskIds
        }
      }

      const currentStore = readStudioStore();
      const uploaded: ReferenceItem[] = [];
      const failures: Array<{ fileName: string; error: string }> = [];
      const duplicates: Array<{ fileName: string; existingId: string }> = [];
      const taskIds: string[] = [];

      for (let i = 0; i < files.length; i += 1) {
        const file = files[i];
        const task = taskManager.createTask({
          id: rawClientTaskIds[i],
          type: 'upload_reference',
          title: `Import "${file.originalname}"`,
          module: 'references',
          stage: 'Preparing file',
          progress: null,
          indeterminate: true,
        });
        taskIds.push(task.id);

        const fileSha256 = crypto.createHash('sha256').update(file.buffer).digest('hex');

        if (!allowDuplicate) {
          const dup = currentStore.references.find(
            (r) =>
              !r.archivedAt &&
              ((r.sha256 && r.sha256 === fileSha256) ||
                (r.fileName === file.originalname && r.fileSize === file.size))
          );
          if (dup) {
            duplicates.push({ fileName: file.originalname, existingId: dup.id });
            taskManager.failTask(
              task.id,
              `Duplicate file: "${file.originalname}" is already in your Reference Library.`,
              'Duplicate skipped'
            );
            continue;
          }
        }

        const result = await processAndStoreUploadedFile({
          originalName: file.originalname,
          buffer: file.buffer,
          size: file.size,
          projectId,
          sourceKind,
          fileHandlingMode: currentStore.settings?.defaultFileHandling || 'ai_label_and_extract',
          onProgress: (stage) => {
            taskManager.updateTask(task.id, {
              stage,
              indeterminate: true,
              progress: null,
            });
          },
        });

        if (result.ok) {
          result.item.sha256 = fileSha256;
          uploaded.push(result.item);
          taskManager.completeTask(task.id, {
            stage: result.item.processingStatus === 'error' ? 'Stored with warning' : 'Completed',
            resultSummary: result.item.description,
            targetId: result.item.id,
          });
        } else {
          failures.push({ fileName: result.fileName, error: result.error });
          taskManager.failTask(task.id, result.error, 'Unsupported or failed');
        }
      }

      let updatedRevision = currentStore.revision ?? 1;
      if (uploaded.length > 0) {
        try {
          const nowIso = new Date().toISOString();
          const savedStore = commitStoreUpdate((latest) => ({
            ...latest,
            references: [...uploaded, ...latest.references],
            notifications: shouldEmitStudioNotification(latest, 'fileUploads')
              ? [
                  {
                    id: `notif_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
                    title:
                      uploaded.length === 1
                        ? `Reference imported: ${uploaded[0].title}`
                        : `${uploaded.length} references imported`,
                    detail: uploaded.map((u) => u.fileType || u.category).slice(0, 3).join(', '),
                    section: 'references',
                    createdAt: nowIso,
                    read: false,
                  },
                  ...latest.notifications.slice(0, 14),
                ]
              : latest.notifications,
          }));
          updatedRevision = savedStore.revision ?? updatedRevision;
        } catch (err) {
          return res.status(500).json({ error: (err as Error).message });
        }
      }

      return res.status(uploaded.length > 0 || duplicates.length > 0 ? 200 : 400).json({
        uploaded,
        failures,
        duplicates,
        taskIds,
        revision: updatedRevision,
        supportedFormats: getSupportedExtensionList(),
      });
    });
  });

  // Reference URL / Link Ingestion (YouTube, web article, direct media URL with SSRF protection)
  app.post('/api/references/ingest-url', async (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: 'Forbidden origin for reference URL import.' });
    }
    const { url, projectId, allowDuplicate = false } = req.body as {
      url?: string;
      projectId?: string;
      allowDuplicate?: boolean;
    };
    if (!url || typeof url !== 'string' || !url.trim()) {
      return res.status(400).json({ error: 'A valid http:// or https:// URL is required.' });
    }

    try {
      const currentStore = readStudioStore();
      const trimmedUrl = url.trim();
      if (!allowDuplicate) {
        const dup = currentStore.references.find(
          (r) => !r.archivedAt && r.url && r.url.trim() === trimmedUrl
        );
        if (dup) {
          return res.status(409).json({
            error: `This URL is already in your Reference Library as "${dup.title}".`,
            existingId: dup.id,
          });
        }
      }

      const ytCred = resolveYouTubeCredential();
      const authCtx = await resolveEffectiveYouTubeBearer(req);
      const outcome = await ingestReferenceFromUrl({
        url: trimmedUrl,
        projectId: projectId?.trim() || undefined,
        youtubeApiKey: ytCred.apiKey,
        youtubeBearerToken: authCtx.bearerToken || undefined,
        fileHandlingMode: currentStore.settings?.defaultFileHandling || 'ai_label_and_extract',
      });

      if (!outcome.ok) {
        return res.status(400).json({ error: outcome.error });
      }

      const nowIso = new Date().toISOString();
      const savedStore = commitStoreUpdate((curr) => ({
        ...curr,
        references: [outcome.item, ...curr.references],
        notifications: shouldEmitStudioNotification(curr, 'fileUploads')
          ? [
              {
                id: `notif_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
                title: `Link saved: ${outcome.item.title}`,
                detail: outcome.item.folderLabel || outcome.item.category,
                section: 'references',
                createdAt: nowIso,
                read: false,
              },
              ...curr.notifications.slice(0, 14),
            ]
          : curr.notifications,
      }));

      res.json({ ok: true, item: outcome.item, revision: savedStore.revision });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Import Reference directly from Text (real backend validation, duplicate protection & persistence)
  app.post('/api/references/import-text', (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: 'Forbidden origin for text reference import.' });
    }

    const {
      title,
      content,
      description,
      category,
      folderLabel,
      tags,
      projectId,
      creator,
      allowDuplicate = false,
      selectedForAi = true,
    } = req.body as {
      title?: string;
      content?: string;
      description?: string;
      category?: string;
      folderLabel?: string;
      tags?: string[] | string;
      projectId?: string;
      creator?: string;
      allowDuplicate?: boolean;
      selectedForAi?: boolean;
    };

    try {
      const currentStore = readStudioStore();
      const trimmedProjectId = typeof projectId === 'string' && projectId.trim() ? projectId.trim() : undefined;
      if (trimmedProjectId && !currentStore.projects.some((p) => p.id === trimmedProjectId && !p.archivedAt)) {
        return res.status(400).json({ error: 'Selected linked project was not found.' });
      }

      const outcome = createTextReferenceItem({
        title: typeof title === 'string' ? title : '',
        content: typeof content === 'string' ? content : '',
        description,
        category,
        folderLabel,
        tags,
        projectId: trimmedProjectId,
        creator,
        selectedForAi,
        allowDuplicate: Boolean(allowDuplicate),
        existingReferences: currentStore.references,
      });

      if (!outcome.ok) {
        if (outcome.duplicate) {
          return res.status(409).json({
            error: outcome.error,
            existingId: outcome.duplicate.id,
            existingItem: outcome.duplicate,
          });
        }
        return res.status(400).json({ error: outcome.error });
      }

      const nowIso = new Date().toISOString();
      const savedStore = commitStoreUpdate((curr) => ({
        ...curr,
        references: [outcome.item, ...curr.references],
        auditLogs:
          curr.settings?.privacyPrefs?.auditLoggingEnabled === false
            ? curr.auditLogs
            : appendAuditLog(curr, {
                actorAi: 'ceo',
                action: 'importTextReference',
                toolName: 'importTextReference',
                entityType: 'reference',
                entityId: outcome.item.id,
                projectId: outcome.item.projectId,
                summary: `Imported text reference "${outcome.item.title}"`,
                status: 'executed',
                reversible: true,
              }),
        notifications: shouldEmitStudioNotification(curr, 'fileUploads')
          ? [
              {
                id: `notif_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
                title: `Reference saved: ${outcome.item.title}`,
                detail: outcome.item.folderLabel || outcome.item.category,
                section: 'references',
                createdAt: nowIso,
                read: false,
              },
              ...curr.notifications.slice(0, 14),
            ]
          : curr.notifications,
      }));

      return res.json({ ok: true, item: outcome.item, revision: savedStore.revision });
    } catch (err) {
      return res.status(500).json({ error: (err as Error).message });
    }
  });

  // Replace existing Reference file while keeping item ID, project link, notes & user-edited labels
  app.post('/api/references/:id/replace', (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: 'Forbidden origin for reference file replacement.' });
    }
    uploadMiddleware.single('file')(req, res, async (uploadErr: unknown) => {
      if (uploadErr) {
        return res.status(400).json({ error: (uploadErr as Error).message || 'File upload failed.' });
      }
      const file = req.file;
      if (!file) {
        return res.status(400).json({ error: 'Select a replacement file.' });
      }

      const currentStore = readStudioStore();
      const existing = currentStore.references.find((r) => r.id === req.params.id);
      if (!existing) {
        return res.status(404).json({ error: 'Reference item not found.' });
      }

      const sha256 = crypto.createHash('sha256').update(file.buffer).digest('hex');
      const outcome = await replaceReferenceFile({
        existing,
        originalName: file.originalname,
        buffer: file.buffer,
        size: file.size,
        sha256,
        fileHandlingMode: currentStore.settings?.defaultFileHandling || 'ai_label_and_extract',
      });

      if (!outcome.ok) {
        return res.status(400).json({ error: outcome.error });
      }

      const savedStore = commitStoreUpdate((curr) => ({
        ...curr,
        references: curr.references.map((r) => (r.id === existing.id ? outcome.updated : r)),
        auditLogs:
          curr.settings?.privacyPrefs?.auditLoggingEnabled === false
            ? curr.auditLogs
            : appendAuditLog(curr, {
                actorAi: 'ceo',
                action: 'replaceReferenceFile',
                toolName: 'replaceReferenceFile',
                entityType: 'reference',
                entityId: existing.id,
                projectId: existing.projectId,
                summary: `Replaced file for "${outcome.updated.title}" with "${file.originalname}"`,
                status: 'executed',
                reversible: false,
              }),
      }));

      if (outcome.oldFileUrl && outcome.oldFileUrl !== outcome.updated.fileUrl) {
        unlinkUnreferencedMediaFile(savedStore, outcome.oldFileUrl);
      }

      res.json({ ok: true, item: outcome.updated, revision: savedStore.revision });
    });
  });

  // Smart Organization & AI Labeling for unedited references
  app.post('/api/references/smart-organize', async (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: 'Forbidden origin for smart organization.' });
    }
    try {
      const store = readStudioStore();
      const candidates = store.references.filter(
        (r) => !r.archivedAt && (!r.userEditedTitle || !r.userEditedLabel)
      );

      const updates = new Map<string, ReferenceItem>();
      const nowIso = new Date().toISOString();

      for (const ref of candidates) {
        const aiLabels = await generateAiReferenceTitleAndLabel({
          fileName: ref.fileName,
          url: ref.url,
          mimeType: ref.mimeType,
          defaultTitle: ref.title,
          defaultLabel: ref.folderLabel || ref.fileType || ref.category,
          category: ref.category,
          extractedText: ref.extractedContent || ref.transcript,
          description: ref.description,
        });
        const nextTitle = ref.userEditedTitle ? ref.title : aiLabels.title || ref.title;
        const nextLabel = ref.userEditedLabel
          ? ref.folderLabel || ref.fileType
          : aiLabels.label || ref.folderLabel || ref.fileType;
        const mergedTags = Array.from(new Set([...(ref.tags || []), ...aiLabels.tags])).slice(0, 8);
        updates.set(ref.id, {
          ...ref,
          title: nextTitle,
          folderLabel: nextLabel,
          aiSuggestedTitle: aiLabels.title,
          aiSuggestedLabel: aiLabels.label,
          tags: mergedTags,
          updatedAt: nowIso,
        });
      }

      const savedStore = commitStoreUpdate((curr) => ({
        ...curr,
        references: curr.references.map((r) => updates.get(r.id) || r),
      }));

      res.json({
        ok: true,
        updatedCount: updates.size,
        references: savedStore.references,
        revision: savedStore.revision,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Real Disk Storage & Library Usage Inspector
  app.get('/api/storage/summary', (_req, res) => {
    try {
      const store = readStudioStore();
      res.json({ ok: true, summary: computeStudioStorageSummary(store) });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Permanent Archive Removal (explicit CEO confirmation + safe disk file cleanup)
  app.post('/api/storage/permanent-delete', (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: 'Forbidden origin for permanent delete.' });
    }
    const { entityType, entityId, confirmed } = req.body as {
      entityType?: string;
      entityId?: string;
      confirmed?: boolean;
    };
    if (!confirmed || !entityType || !entityId) {
      return res.status(400).json({ error: 'Explicit confirmation, entityType, and entityId are required.' });
    }
    const allowed = ['project', 'script', 'reference', 'thumbnail', 'note'];
    if (!allowed.includes(entityType)) {
      return res.status(400).json({ error: 'Unsupported entityType.' });
    }

    const beforeStore = readStudioStore();
    const urlsToInspect: string[] = [];
    if (entityType === 'reference') {
      const ref = beforeStore.references.find((r) => r.id === entityId);
      if (!ref) return res.status(404).json({ error: 'Reference not found.' });
      if (ref.fileUrl) urlsToInspect.push(ref.fileUrl);
      if (ref.imageUrl) urlsToInspect.push(ref.imageUrl);
    } else if (entityType === 'thumbnail') {
      const th = beforeStore.thumbnailConcepts.find((t) => t.id === entityId);
      if (!th) return res.status(404).json({ error: 'Thumbnail not found.' });
      if (th.generatedImageUrl) urlsToInspect.push(th.generatedImageUrl);
    }

    const updatedStore = commitStoreUpdate((curr) => ({
      ...curr,
      projects: entityType === 'project' ? curr.projects.filter((x) => x.id !== entityId) : curr.projects,
      scripts: entityType === 'script' ? curr.scripts.filter((x) => x.id !== entityId) : curr.scripts,
      references: entityType === 'reference' ? curr.references.filter((x) => x.id !== entityId) : curr.references,
      thumbnailConcepts:
        entityType === 'thumbnail'
          ? curr.thumbnailConcepts.filter((x) => x.id !== entityId)
          : curr.thumbnailConcepts,
      notes: entityType === 'note' ? curr.notes.filter((x) => x.id !== entityId) : curr.notes,
      auditLogs:
        curr.settings?.privacyPrefs?.auditLoggingEnabled === false
          ? curr.auditLogs
          : appendAuditLog(curr, {
              actorAi: 'ceo',
              action: 'permanentDelete',
              toolName: 'permanentDelete',
              entityType,
              entityId,
              summary: `Permanently removed ${entityType} [${entityId}]`,
              status: 'executed',
              reversible: false,
            }),
    }));

    for (const u of urlsToInspect) {
      unlinkUnreferencedMediaFile(updatedStore, u);
    }

    res.json({
      ok: true,
      revision: updatedStore.revision,
      summary: computeStudioStorageSummary(updatedStore),
    });
  });

  // Reset Settings ONLY (strictly preserves all projects, scripts, references, storyboards, thumbnails, notes, chats, and files)
  app.post('/api/settings/reset', (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: 'Forbidden origin for settings reset.' });
    }
    try {
      const defaults = createDefaultUserSettings();
      const updated = commitStoreUpdate((curr) => ({
        ...curr,
        settings: defaults,
        auditLogs: appendAuditLog(curr, {
          actorAi: 'ceo',
          action: 'resetSettings',
          toolName: 'resetSettings',
          entityType: 'settings',
          summary: 'Restored default Studio Settings (all projects, files, scripts, and chats preserved)',
          status: 'executed',
          reversible: false,
        }),
      }));
      res.json({ ok: true, settings: updated.settings, revision: updated.revision });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Safe connection status (never exposes keys, tokens, or secrets)
  app.get('/api/status', async (req, res) => {
    const ytCred = resolveYouTubeCredential();
    const oauthCfg = resolveGoogleOAuthConfig();
    const assistantCred = resolveGeminiCredential('assistant');
    const resolvedBearer = await resolveEffectiveYouTubeBearer(req);
    const hasBearer = Boolean(resolvedBearer.bearerToken);

    res.json({
      appVersion: '1.0.0',
      geminiConfigured: assistantCred.configured,
      youtubeDataApiConfigured: Boolean(ytCred.apiKey || hasBearer),
      youtubeAnalyticsOAuthReady: hasBearer,
      youtubeOAuthConfigured: Boolean(oauthCfg) || true,
      youtubeSessionAuthenticated: resolvedBearer.sessionAuthenticated,
      youtubeSessionExpiresAt: resolvedBearer.sessionExpiresAt,
      youtubeChannelId: resolvedBearer.channelId,
      youtubeChannelTitle: resolvedBearer.channelTitle,
      youtubeChannelHandle: resolvedBearer.channelHandle,
      youtubeRedirectUri: oauthCfg ? getYouTubeRedirectUri(req) : undefined,
      activeModel: ROLE_DEFAULT_MODELS.assistant,
      imageModel: ROLE_DEFAULT_MODELS.image,
      configuredEnvKeys: getConfiguredGeminiEnvKeyNames(),
      geminiRoles: getGeminiRolesStatus(),
      sessionUsage: getSessionUsageStats(),
      editorPresident: getEditorCredentialStatus(),
    });
  });

  // Google OAuth 2.0 URL builder for YouTube Analytics & Data API v3
  app.get('/api/auth/youtube/url', (req, res) => {
    const oauthCfg = resolveGoogleOAuthConfig();
    if (!oauthCfg) {
      return res.status(503).json({
        error:
          'Google OAuth Client ID and Client Secret are not configured on the server. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (or CLIENT_ID and CLIENT_SECRET) in Settings > Secrets.',
      });
    }
    pruneOAuthMaps();
    const state = crypto.randomBytes(24).toString('hex');
    const handoffId = crypto.randomBytes(24).toString('hex');
    const expiresAt = Date.now() + 10 * 60 * 1000;
    oauthStates.set(state, { expiresAt, handoffId });
    oauthHandoffs.set(handoffId, { status: 'pending', expiresAt });

    const redirectUri = getYouTubeRedirectUri(req);
    const params = new URLSearchParams({
      client_id: oauthCfg.clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/yt-analytics.readonly',
      access_type: 'offline',
      prompt: 'select_account consent',
      include_granted_scopes: 'true',
      state,
    });
    res.json({
      url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
      redirectUri,
      handoffId,
    });
  });

  // Safe one-time polling endpoint for iframes/WebViews where window.opener is dropped
  app.get('/api/auth/youtube/handoff', (req, res) => {
    pruneOAuthMaps();
    const handoffId = typeof req.query.handoffId === 'string' ? req.query.handoffId.trim() : '';
    if (!handoffId) {
      return res.status(400).json({ status: 'error', error: 'Missing handoffId.' });
    }
    const entry = oauthHandoffs.get(handoffId);
    if (!entry) {
      return res.json({ status: 'expired' });
    }
    if (entry.status === 'pending') {
      return res.json({ status: 'pending' });
    }
    oauthHandoffs.delete(handoffId);
    if (entry.status === 'error') {
      return res.json({ status: 'error', error: entry.error || 'Google OAuth authorization failed.' });
    }
    return res.json({ status: 'ready', exchangeCode: entry.exchangeCode });
  });

  // OAuth callback (renders minimal postMessage snippet to close popup safely)
  app.get(['/auth/youtube/callback', '/auth/youtube/callback/'], async (req, res) => {
    const oauthCfg = resolveGoogleOAuthConfig();
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const oauthError = typeof req.query.error === 'string' ? req.query.error : '';

    pruneOAuthMaps();
    const stateEntry = state ? oauthStates.get(state) : undefined;
    const handoffId = stateEntry?.handoffId;

    const recordHandoffError = (msg: string) => {
      if (handoffId) {
        oauthHandoffs.set(handoffId, {
          status: 'error',
          error: msg,
          expiresAt: Date.now() + 2 * 60 * 1000,
        });
      }
    };

    const sendPopupResult = (payload: Record<string, unknown>, message: string) => {
      const serialized = JSON.stringify(payload).replace(/</g, '\\u003c');
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"/></head><body style="background:#050505;color:#fff;font-family:-apple-system,BlinkMacSystemFont,sans-serif;padding:24px;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;">
        <div style="max-width:360px;width:100%;border:1px solid rgba(255,255,255,0.14);background:#0c0c0e;border-radius:16px;padding:20px;text-align:center;">
          <p id="oauth-msg" style="font-size:14px;line-height:1.5;margin:0 0 14px 0;">${message}</p>
          <a id="oauth-return-link" href="/#analytics" style="display:inline-block;padding:10px 18px;border-radius:999px;background:#fff;color:#000;font-size:13px;font-weight:600;text-decoration:none;">Return to Studio</a>
        </div>
        <script>
          (function(){
            var data = ${serialized};
            var returnHash = '#analytics';
            try {
              var savedHash = sessionStorage.getItem('studio_oauth_return_hash') || localStorage.getItem('studio_oauth_return_hash');
              if (savedHash && /^#[a-z0-9_-]+$/i.test(savedHash)) returnHash = savedHash;
            } catch (e) {}
            var returnLink = document.getElementById('oauth-return-link');
            if (returnLink) returnLink.setAttribute('href', '/' + returnHash);

            var openerNotified = false;
            try {
              if (window.opener && !window.opener.closed) {
                window.opener.postMessage(data, '*');
                openerNotified = true;
              }
            } catch (e) {}

            var bc = null;
            var sameOriginAck = false;
            try {
              if (typeof BroadcastChannel !== 'undefined') {
                bc = new BroadcastChannel('studio_oauth_channel');
                bc.onmessage = function(ev) {
                  if (ev && ev.data && ev.data.type === 'STUDIO_OAUTH_ACK') {
                    sameOriginAck = true;
                  }
                };
                bc.postMessage(data);
              }
            } catch (e) {}

            try {
              localStorage.setItem('studio_oauth_signal', JSON.stringify({ ts: Date.now(), payload: data }));
            } catch (e) {}

            if (openerNotified) {
              setTimeout(function(){ try { window.close(); } catch (e) {} }, 120);
              return;
            }

            // Wait briefly to see if another same-origin tab (e.g. .run.app/#home -> #analytics) already handled it via BroadcastChannel
            setTimeout(function(){
              if (sameOriginAck) {
                var msgEl = document.getElementById('oauth-msg');
                if (msgEl) msgEl.textContent = 'Account connected! You can close this window and return to Personal AI Studio.';
                try { window.close(); } catch (e) {}
                return;
              }
              if (data && data.type === 'YOUTUBE_OAUTH_CODE' && data.exchangeCode) {
                fetch('/api/auth/youtube/exchange', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  credentials: 'same-origin',
                  body: JSON.stringify({ exchangeCode: data.exchangeCode, embeddedInIframe: false })
                })
                .then(function(r){ return r.json().catch(function(){ return {}; }); })
                .then(function(ex){
                  if (ex && ex.sessionHandle) {
                    try { sessionStorage.setItem('studio_oauth_session_handle', ex.sessionHandle); } catch (e) {}
                  }
                })
                .finally(function(){
                  window.location.replace('/' + returnHash);
                });
              } else {
                setTimeout(function(){ window.location.replace('/' + returnHash); }, 600);
              }
            }, 320);
          })();
        </script>
      </body></html>`);
    };

    if (oauthError) {
      if (state) oauthStates.delete(state);
      const errMsg = `Google OAuth denied: ${oauthError}`;
      recordHandoffError(errMsg);
      return sendPopupResult(
        { type: 'YOUTUBE_OAUTH_ERROR', error: errMsg },
        'Authorization cancelled or denied. You may close this window.'
      );
    }

    if (!state || !stateEntry || stateEntry.expiresAt < Date.now()) {
      return sendPopupResult(
        { type: 'YOUTUBE_OAUTH_ERROR', error: 'Invalid or expired OAuth state. Please try connecting again.' },
        'Invalid or expired authorization session.'
      );
    }
    oauthStates.delete(state);

    if (!oauthCfg || !code) {
      const errMsg = 'Missing OAuth authorization code or server credentials.';
      recordHandoffError(errMsg);
      return sendPopupResult(
        { type: 'YOUTUBE_OAUTH_ERROR', error: errMsg },
        'Missing authorization code.'
      );
    }

    try {
      const redirectUri = getYouTubeRedirectUri(req);
      const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: oauthCfg.clientId,
          client_secret: oauthCfg.clientSecret,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
        }),
      });
      const tokenJson = (await tokenResp.json()) as {
        access_token?: string;
        refresh_token?: string;
        scope?: string;
        expires_in?: number;
        error?: string;
        error_description?: string;
      };

      if (!tokenResp.ok || !tokenJson.access_token) {
        const errMsg = tokenJson.error_description || tokenJson.error || 'Failed to exchange OAuth code.';
        recordHandoffError(errMsg);
        return sendPopupResult(
          {
            type: 'YOUTUBE_OAUTH_ERROR',
            error: errMsg,
          },
          'Token exchange failed. You may close this window.'
        );
      }

      const exchangeCode = crypto.randomBytes(24).toString('hex');
      const tokenPayload = {
        accessToken: tokenJson.access_token,
        refreshToken: tokenJson.refresh_token,
        scope: tokenJson.scope,
        expiresIn: Number(tokenJson.expires_in || 3600),
        expiresAt: Date.now() + 2 * 60 * 1000,
      };
      oauthExchangeCodes.set(exchangeCode, tokenPayload);

      if (handoffId) {
        const handoffExchangeCode = crypto.randomBytes(24).toString('hex');
        oauthExchangeCodes.set(handoffExchangeCode, {
          ...tokenPayload,
          expiresAt: Date.now() + 3 * 60 * 1000,
        });
        oauthHandoffs.set(handoffId, {
          status: 'ready',
          exchangeCode: handoffExchangeCode,
          expiresAt: Date.now() + 3 * 60 * 1000,
        });
      }

      return sendPopupResult(
        { type: 'YOUTUBE_OAUTH_CODE', exchangeCode },
        'YouTube OAuth authorized. Returning to Personal AI Studio...'
      );
    } catch (err) {
      const errMsg = (err as Error).message;
      recordHandoffError(errMsg);
      return sendPopupResult(
        { type: 'YOUTUBE_OAUTH_ERROR', error: errMsg },
        'Authorization error. You may close this window.'
      );
    }
  });

  // One-time code-to-persistent-HttpOnly-session exchange (Google access/refresh tokens never returned to frontend JS)
  app.post('/api/auth/youtube/exchange', async (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: 'Forbidden origin for OAuth session exchange.' });
    }
    const { exchangeCode, embeddedInIframe } = req.body as {
      exchangeCode?: string;
      embeddedInIframe?: boolean;
    };
    pruneOAuthMaps();
    if (!exchangeCode || typeof exchangeCode !== 'string') {
      return res.status(400).json({ error: 'Exchange code is required.' });
    }
    const entry = oauthExchangeCodes.get(exchangeCode);
    if (!entry || entry.expiresAt < Date.now()) {
      oauthExchangeCodes.delete(exchangeCode);
      return res.status(401).json({ error: 'OAuth exchange code expired or invalid.' });
    }
    oauthExchangeCodes.delete(exchangeCode);

    let channelId: string | undefined;
    let channelTitle: string | undefined;
    let channelHandle: string | undefined;
    try {
      const chResp = await fetch(
        'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true',
        { headers: { Authorization: `Bearer ${entry.accessToken}` } }
      );
      if (chResp.ok) {
        const chData = (await chResp.json()) as {
          items?: Array<{ id?: string; snippet?: { title?: string; customUrl?: string } }>;
        };
        const ch = chData.items?.[0];
        channelId = ch?.id;
        channelTitle = ch?.snippet?.title;
        channelHandle = ch?.snippet?.customUrl;
      }
    } catch {
      // Optional enrichment only
    }

    const { rawToken, expiresAt } = createOAuthSession({
      accessToken: entry.accessToken,
      refreshToken: entry.refreshToken,
      expiresIn: entry.expiresIn,
      scope: entry.scope,
      channelId,
      channelTitle,
      channelHandle,
    });
    setOAuthSessionCookie(req, res, rawToken, { partitioned: Boolean(embeddedInIframe) });

    res.json({
      authenticated: true,
      sessionHandle: rawToken,
      expiresAt: new Date(expiresAt).toISOString(),
      channelId,
      channelTitle,
      channelHandle,
    });
  });

  // Register a client-side Firebase Auth Google OAuth access token into an HttpOnly server session
  app.post('/api/auth/youtube/firebase-session', async (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: 'Forbidden origin for OAuth session registration.' });
    }
    const authHeader = req.headers.authorization;
    const headerToken =
      typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : '';
    const { accessToken: bodyToken, embeddedInIframe } = (req.body || {}) as {
      accessToken?: string;
      embeddedInIframe?: boolean;
    };
    const accessToken =
      (typeof bodyToken === 'string' && bodyToken.trim()) || headerToken;

    if (!accessToken || accessToken.length < 20 || accessToken.length > 4096) {
      return res.status(400).json({ error: 'Valid Google OAuth access token is required.' });
    }

    // Validate the token against Google tokeninfo so only genuine, active Google OAuth tokens are accepted
    let expiresIn = 3500;
    let grantedScope =
      'https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/yt-analytics.readonly';
    try {
      const infoResp = await fetch(
        `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(accessToken)}`
      );
      if (!infoResp.ok) {
        return res.status(401).json({
          error: 'Google rejected the OAuth access token. Please sign in again.',
        });
      }
      const info = (await infoResp.json()) as {
        expires_in?: string | number;
        scope?: string;
      };
      const parsedExp = Number(info.expires_in);
      if (Number.isFinite(parsedExp) && parsedExp > 60) {
        expiresIn = Math.min(parsedExp, 7200);
      }
      if (typeof info.scope === 'string' && info.scope.trim()) {
        grantedScope = info.scope.trim();
      }
    } catch {
      return res.status(502).json({
        error: 'Could not verify Google OAuth token right now. Please try again.',
      });
    }

    // Replace any previous YouTube OAuth session on this browser when switching accounts
    const previousSessionToken = parseSessionCookie(req);
    if (previousSessionToken) {
      deleteOAuthSession(previousSessionToken);
    }

    let channelId: string | undefined;
    let channelTitle: string | undefined;
    let channelHandle: string | undefined;
    try {
      const chResp = await fetch(
        'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true',
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );
      if (chResp.ok) {
        const chData = (await chResp.json()) as {
          items?: Array<{ id?: string; snippet?: { title?: string; customUrl?: string } }>;
        };
        const ch = chData.items?.[0];
        channelId = ch?.id;
        channelTitle = ch?.snippet?.title;
        channelHandle = ch?.snippet?.customUrl;
      }
    } catch {
      // Optional enrichment only
    }

    const { rawToken, expiresAt } = createOAuthSession({
      accessToken,
      expiresIn,
      scope: grantedScope,
      channelId,
      channelTitle,
      channelHandle,
    });
    setOAuthSessionCookie(req, res, rawToken, { partitioned: Boolean(embeddedInIframe) });

    res.json({
      authenticated: true,
      sessionHandle: rawToken,
      expiresAt: new Date(expiresAt).toISOString(),
      channelId,
      channelTitle,
      channelHandle,
      scope: grantedScope,
    });
  });

  app.get('/api/auth/session', async (req, res) => {
    const rawToken = parseSessionCookie(req);
    if (!rawToken) {
      return res.json({ authenticated: false });
    }
    const resolved = await getValidOAuthAccessToken(rawToken, resolveGoogleOAuthConfig());
    if (!resolved.accessToken) {
      clearOAuthSessionCookie(req, res);
      return res.json({ authenticated: false });
    }
    return res.json({
      authenticated: true,
      expiresAt: resolved.expiresAt ? new Date(resolved.expiresAt).toISOString() : undefined,
      channelId: resolved.channelId,
      channelTitle: resolved.channelTitle,
      channelHandle: resolved.channelHandle,
      hasRefreshToken: resolved.hasRefreshToken,
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: 'Forbidden origin for logout request.' });
    }
    const rawToken = parseSessionCookie(req);
    deleteOAuthSession(rawToken);
    clearOAuthSessionCookie(req, res);
    res.json({ ok: true, authenticated: false });
  });

  // =========================================================================
  // Shared Google Sign-In Identity (Web GIS Popup + Native Android APK)
  // Separate from YouTube Analytics OAuth (studio_yt_sid).
  // =========================================================================
  app.get('/api/auth/google/config', (req, res) => {
    const cfg = getGoogleSignInServerConfig();
    res.json({
      configured: cfg.configured,
      // Public OAuth Client ID only — safe for Google Identity Services client init.
      clientId: cfg.webClientId || null,
      androidBridgeSupported: true,
      authorizedOrigin: resolvePublicOrigin(req),
    });
  });

  app.get('/api/auth/google/origin-check', async (req, res) => {
    const requested =
      typeof req.query.origin === 'string' && req.query.origin.trim()
        ? req.query.origin.trim()
        : resolvePublicOrigin(req);
    const result = await checkGoogleOriginAuthorization(requested);
    return res.json(result);
  });

  app.get('/api/auth/google/session', (req, res) => {
    const rawToken = extractAppAuthToken(req);
    const resolved = resolveAppAuthSession(rawToken);
    if (!resolved.authenticated) {
      if (rawToken) {
        clearAppAuthCookie(req, res);
      }
      return res.json({ authenticated: false, user: null });
    }
    return res.json({
      authenticated: true,
      user: resolved.user,
      platform: resolved.platform,
      expiresAt: resolved.expiresAt,
    });
  });

  app.post('/api/auth/google/verify', async (req, res) => {
    const body = (req.body || {}) as { idToken?: unknown; platform?: unknown };
    const platform: AuthPlatform = body.platform === 'android' ? 'android' : 'web';

    // Always block cross-site browser requests. Native Android HTTP clients send no Origin header.
    const hasBrowserOrigin = Boolean(req.headers.origin || req.headers.referer);
    if ((platform === 'web' || hasBrowserOrigin) && !verifySameOriginMutation(req)) {
      return res.status(403).json({ error: 'Forbidden origin for Google Sign-In request.' });
    }

    const idToken = typeof body.idToken === 'string' ? body.idToken.trim() : '';
    if (!idToken) {
      return res.status(400).json({ error: 'Missing Google ID token.' });
    }

    try {
      const claims = await verifyGoogleIdToken(idToken);
      const result = upsertGoogleUserAndCreateSession(claims, platform);
      setAppAuthCookie(req, res, result.rawSessionToken);
      return res.json({
        ok: true,
        authenticated: true,
        user: result.user,
        isNewUser: result.isNewUser,
        platform,
        expiresAt: result.expiresAt,
        // Returned for in-memory Authorization: Bearer fallback (iframe) or native Android secure storage.
        sessionToken: result.rawSessionToken,
      });
    } catch (err) {
      if (err instanceof GoogleIdTokenError) {
        return res.status(err.status).json({ error: err.message });
      }
      console.error('[GoogleAuth] Verification failed:', err instanceof Error ? err.message : 'Unknown error');
      return res.status(401).json({ error: 'Could not verify Google ID token. Please try again.' });
    }
  });

  app.post('/api/auth/google/logout', (req, res) => {
    const hasBrowserOrigin = Boolean(req.headers.origin || req.headers.referer);
    if (hasBrowserOrigin && !verifySameOriginMutation(req)) {
      return res.status(403).json({ error: 'Forbidden origin for sign-out request.' });
    }
    const rawToken = extractAppAuthToken(req);
    revokeAppAuthSession(rawToken);
    clearAppAuthCookie(req, res);
    return res.json({ ok: true, authenticated: false, user: null });
  });

  // Helper for bounded inference progress updates during active AI steps

  async function runWithTaskPulse<T>(
    taskId: string,
    ceiling: number,
    fn: () => Promise<T>
  ): Promise<T> {
    let tick = 1;
    const timer = setInterval(() => {
      if (taskManager.isCancelled(taskId)) return;
      const current = taskManager.getTask(taskId);
      if (!current || current.status !== 'running') return;
      tick += 1;
      taskManager.recordStreamProgress(taskId, tick, {
        base: typeof current.progress === 'number' ? current.progress : 20,
        ceiling,
        estimated: true,
      });
    }, 650);
    try {
      return await fn();
    } finally {
      clearInterval(timer);
    }
  }

  // Gemini AI Assistant Chat with Reference Library Retrieval, Google Search Grounding, Task Tracking & Server Persistence
  app.post('/api/gemini/chat', async (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: 'Forbidden origin for assistant orchestration request.' });
    }
    const {
      messages,
      contextType,
      contextSummary,
      projectId,
      selectedReferenceIds,
      messageReferenceIds,
      conversationReferenceIds,
      selectedScriptReferenceIds,
      selectedScriptsPayload,
      styleProfile: incomingChatStyleProfile,
      useLearnedStyleProfile = true,
      enableSearchGrounding = true,
      thinkingDepth: requestedThinkingDepth,
      attachment,
      taskId: incomingTaskId,
      conversationId,
      clientUserMsgId,
      assistantMsgId,
      userMessageText,
    } = req.body as {
      messages: Array<{ role: 'user' | 'assistant'; content: string }>;
      contextType?: string;
      contextSummary?: string;
      projectId?: string;
      selectedReferenceIds?: string[];
      messageReferenceIds?: string[];
      conversationReferenceIds?: string[];
      selectedScriptReferenceIds?: string[];
      selectedScriptsPayload?: SelectedScriptPayload[];
      styleProfile?: ScriptStyleProfile;
      useLearnedStyleProfile?: boolean;
      enableSearchGrounding?: boolean;
      thinkingDepth?: 'LOW' | 'HIGH' | 'XHIGH';
      attachment?: {
        name: string;
        mimeType: string;
        dataBase64?: string;
        textContent?: string;
      };
      taskId?: string;
      conversationId?: string;
      clientUserMsgId?: string;
      assistantMsgId?: string;
      userMessageText?: string;
    };

    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: 'Messages array is required.' });
    }

    const lastUserPrompt =
      userMessageText || [...messages].reverse().find((m) => m.role === 'user')?.content || '';

    const normalizedMsgRefIds = Array.isArray(messageReferenceIds)
      ? messageReferenceIds.slice(0, 20)
      : [];
    const normalizedConvRefIds = Array.isArray(conversationReferenceIds)
      ? conversationReferenceIds.slice(0, 20)
      : [];
    const normalizedLegacyRefIds = Array.isArray(selectedReferenceIds)
      ? selectedReferenceIds.slice(0, 20)
      : [];
    const uniqueSelectedRefCount = new Set([
      ...normalizedMsgRefIds,
      ...normalizedConvRefIds,
      ...normalizedLegacyRefIds,
    ]).size;

    const priorHistory = messages.length > 1 ? messages.slice(0, -1) : [];

    const task = taskManager.createTask({
      id: incomingTaskId,
      type: 'ai_chat',
      title: `Ryuichi: ${lastUserPrompt.slice(0, 48) || 'Generating response'}`,
      module: 'assistant',
      mode: 'chat',
      agentRole: 'main',
      agentName: 'Ryuichi',
      stage: 'Evaluating Fast Mode vs Work Mode...',
      progress: 6,
      targetId: conversationId,
    });

    const abortSignal = taskManager.getAbortSignal(task.id);

    try {
      const route = await classifyRyuichiIntentWithAi({
        prompt: lastUserPrompt,
        history: priorHistory,
        selectedReferenceCount: uniqueSelectedRefCount,
        messageReferenceCount: normalizedMsgRefIds.length,
        hasAttachment: Boolean(attachment),
        hasLinkedProject: Boolean(projectId),
        enableSearchGrounding: Boolean(enableSearchGrounding),
        abortSignal,
      });

      const useOrchestrator = route.mode === 'task' && route.needsTools;
      const taskMode: 'task' | 'chat' = route.mode === 'task' ? 'task' : 'chat';

      // Respect explicit XHIGH request only for complex tasks; otherwise use AI judge's optimal depth
      const effectiveThinkingDepth: 'LOW' | 'HIGH' | 'XHIGH' =
        route.mode === 'fast'
          ? 'LOW'
          : requestedThinkingDepth === 'XHIGH' && route.complexity === 'complex'
            ? 'XHIGH'
            : route.thinkingDepth;

      if (taskMode === 'task') {
        taskManager.promoteToTaskMode(
          task.id,
          useOrchestrator ? 'Work Mode · Analyzing request...' : 'Work Mode · Preparing task...',
          [
            {
              id: 'understand',
              label: 'Analyzing your request',
              status: 'active',
              weight: 1,
              agentRole: 'main',
              agentName: 'Ryuichi',
            },
            {
              id: 'search_refs',
              label:
                uniqueSelectedRefCount > 0
                  ? `Reading ${uniqueSelectedRefCount} selected reference(s)`
                  : 'Preparing workspace context',
              status: 'pending',
              weight: 1,
              agentRole: 'reference',
              agentName: 'Reference AI',
            },
            {
              id: 'plan',
              label: useOrchestrator ? 'Planning response & tool actions' : 'Working on your task',
              status: 'pending',
              weight: 1.5,
              agentRole: 'main',
              agentName: 'Ryuichi',
            },
            {
              id: 'finalize',
              label: 'Preparing the final result',
              status: 'pending',
              weight: 1,
              agentRole: 'main',
              agentName: 'Ryuichi',
            },
          ]
        );
      }

      const studio = readStudioStore();
      taskManager.throwIfCancelled(task.id);

      // Verify authenticated session ownership on backend (never trust client-supplied userId)
      const rawAuthToken = extractAppAuthToken(req);
      const authSession = resolveAppAuthSession(rawAuthToken);
      const allowedOwnerUid: string | null = authSession.authenticated
        ? authSession.user.id
        : null;

      // Persist user message immediately if conversationId was passed so switching/reloading preserves it
      if (conversationId && clientUserMsgId && lastUserPrompt) {
        commitStoreUpdate((curr) => ({
          ...curr,
          conversations: curr.conversations.map((c) => {
            if (c.id !== conversationId) return c;
            const exists = c.messages.some((m) => m.id === clientUserMsgId);
            if (exists) return c;
            const userMsg: ChatMessage = {
              id: clientUserMsgId,
              role: 'user',
              content: lastUserPrompt,
              createdAt: new Date().toISOString(),
              attachmentName: attachment?.name,
            };
            return {
              ...c,
              title:
                c.title === 'New Assistant Chat' ||
                c.title === 'New Ryuichi Chat' ||
                c.title === 'New Chat' ||
                c.messages.length === 0
                  ? lastUserPrompt.slice(0, 46)
                  : c.title,
              projectId: projectId ?? c.projectId,
              updatedAt: new Date().toISOString(),
              messages: [...c.messages, userMsg],
            };
          }),
        }));
      }

      if (taskMode === 'task') {
        taskManager.advanceStep(task.id, 'understand', 'search_refs', {
          stage:
            uniqueSelectedRefCount > 0
              ? `Reading ${uniqueSelectedRefCount} selected reference(s)`
              : 'Preparing workspace context',
        });
      } else {
        taskManager.recordStreamProgress(task.id, 1, {
          base: 18,
          ceiling: 86,
          stage: 'Fast Mode · Responding...',
          estimated: true,
        });
      }

      const retrievalMode = studio.settings.contextRetrievalMode || 'focused';
      const maxRefs = retrievalMode === 'project_wide' ? 8 : 6;
      const {
        contextText,
        usedReferenceIds,
        truncatedReferenceIds,
        truncationNotice,
        rejectedReferenceIds,
        cacheHit: refCacheHit,
      } = buildReferenceContextBlock(studio.references, {
        selectedReferenceIds: normalizedLegacyRefIds,
        messageReferenceIds: normalizedMsgRefIds,
        conversationReferenceIds: normalizedConvRefIds,
        projectId,
        query: lastUserPrompt,
        maxRefs,
        maxCharsPerRef: route.maxRefCharsPerDoc,
        strictSelectedOnly: true,
        prioritizeSelected: studio.settings.referencePriority !== false,
        allowedOwnerUid,
      });

      const effectiveSearchGrounding =
        studio.settings.privacyPrefs?.allowWebGrounding !== false &&
        studio.settings.enableSearchGrounding !== false &&
        Boolean(enableSearchGrounding) &&
        route.needsWebGrounding;

      const inlineImageUrls =
        usedReferenceIds.length > 0
          ? studio.references
              .filter(
                (r) =>
                  usedReferenceIds.includes(r.id) &&
                  r.previewKind === 'image' &&
                  (r.fileUrl || r.imageUrl)
              )
              .map((r) => r.fileUrl || r.imageUrl!)
              .slice(0, 2)
          : [];

      taskManager.throwIfCancelled(task.id);

      let responseText = '';
      let responseSources: Array<{ title: string; uri: string }> = [];
      let responseUsage: ChatMessage['usage'];
      let orchestratorReferenceCards: ChatReferenceCard[] = [];
      let orchestratorRun: Awaited<ReturnType<typeof runMainOrchestrator>>['run'] | undefined;
      let approvalsCreated: Awaited<ReturnType<typeof runMainOrchestrator>>['approvalsCreated'] = [];

      // Strictly inject ONLY the creator's manually selected reference scripts for this conversation
      const normalizedScriptRefIds = Array.isArray(selectedScriptReferenceIds)
        ? selectedScriptReferenceIds.slice(0, 8)
        : [];
      const { blockText: chatScriptRefsBlock, usedScriptIds: chatUsedScriptIds } =
        buildSelectedScriptReferencesBlock({
          selectedScriptIds: normalizedScriptRefIds,
          selectedScriptsPayload: Array.isArray(selectedScriptsPayload)
            ? selectedScriptsPayload.slice(0, 8)
            : undefined,
          storeScripts: studio.scripts.filter(
            (s) => !allowedOwnerUid || !s.ownerId || s.ownerId === allowedOwnerUid
          ),
          projects: studio.projects,
        });

      const isScriptingConversation =
        contextType === 'Script Context' ||
        chatUsedScriptIds.length > 0 ||
        /\b(script|iskrip|storytelling|hook|outline|monologue|intro|narration|tagalog|taglish|rewrite|draft)\b/i.test(
          lastUserPrompt
        );
      const effectiveChatStyleProfile =
        incomingChatStyleProfile || studio.settings.scriptStyleProfile;
      const chatStyleProfileBlock = isScriptingConversation
        ? buildLearnedStyleProfileBlock(effectiveChatStyleProfile, useLearnedStyleProfile)
        : '';

      const combinedChatReferenceText = [
        chatStyleProfileBlock,
        chatScriptRefsBlock,
        contextText,
      ]
        .filter(Boolean)
        .join('\n\n');

      const chatSettingsSuffix = [
        buildSettingsInstructionSuffix(studio.settings),
        isScriptingConversation ? FILIPINO_STORYTELLING_CORE_SYSTEM_INSTRUCTION : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      if (useOrchestrator) {
        const ytSession = await resolveEffectiveYouTubeBearer(req);
        const out = await runMainOrchestrator({
          messages,
          conversationId,
          projectId,
          contextType,
          contextSummary,
          referenceContextText: combinedChatReferenceText,
          selectedReferenceIds: usedReferenceIds,
          enableSearchGrounding: effectiveSearchGrounding,
          thinkingDepth: effectiveThinkingDepth,
          historyWindow: route.historyWindow,
          includeProjectIntel: route.needsProjectIntel,
          attachment,
          inlineImageUrls,
          bearerToken: ytSession.bearerToken || undefined,
          taskId: task.id,
          abortSignal,
        });
        responseText = out.text;
        responseUsage = out.usage;
        orchestratorReferenceCards = out.referenceCards;
        orchestratorRun = out.run;
        approvalsCreated = out.approvalsCreated;
      } else {
        if (taskMode === 'task') {
          taskManager.advanceStep(task.id, 'search_refs', 'plan', {
            stage: 'Work Mode · Working on your task...',
            progressCap: 68,
          });
        }
        // Direct path: executes Fast Mode chat or direct Work Mode deliverable without tool overhead
        const out = await runWithTaskPulse(task.id, 88, () =>
          runAssistantAgent({
            messages,
            contextType,
            contextSummary: projectId ? contextSummary : undefined,
            referenceContextText: combinedChatReferenceText || undefined,
            enableSearchGrounding: effectiveSearchGrounding,
            thinkingDepth: effectiveThinkingDepth,
            attachment,
            inlineImageUrls,
            creatorLanguage: studio.settings.defaultLanguage,
            historyWindow: route.historyWindow,
            modeLabel: route.mode,
            settingsSuffix: chatSettingsSuffix,
            lowConfidenceClarify: route.confidence === 'low',
          })
        );
        if (taskMode === 'task') {
          taskManager.advanceStep(task.id, 'plan', 'finalize', {
            stage: 'Preparing the final result',
            progressCap: 96,
          });
        }
        responseText = out.text;
        responseSources = out.sources;
        responseUsage = out.usage;
      }

      taskManager.throwIfCancelled(task.id);

      const latestAfterTools = useOrchestrator ? readStudioStore() : studio;
      const cardMap = new Map<string, ChatReferenceCard>();
      for (const refId of usedReferenceIds) {
        const ref = latestAfterTools.references.find((r) => r.id === refId && !r.archivedAt);
        if (ref) {
          cardMap.set(ref.id, {
            id: ref.id,
            title: ref.title,
            category: ref.category,
            folderLabel: ref.folderLabel,
            snippet: (ref.description || ref.extractedContent || ref.transcript || '').slice(0, 160),
            projectId: ref.projectId,
            relation: 'used',
          });
        }
      }
      for (const card of orchestratorReferenceCards) {
        const existing = cardMap.get(card.id);
        if (!existing || card.relation === 'used') {
          cardMap.set(card.id, card);
        }
      }
      const finalReferenceCards = Array.from(cardMap.values());
      const finalReferencedIds = Array.from(
        new Set([
          ...usedReferenceIds,
          ...orchestratorReferenceCards.filter((c) => c.relation === 'used').map((c) => c.id),
        ])
      );

      let updatedRevision: number | undefined;
      if (conversationId) {
        const finalAssistantId =
          assistantMsgId || `msg_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
        const updatedStore = commitStoreUpdate((curr) => ({
          ...curr,
          conversations: curr.conversations.map((c) => {
            if (c.id !== conversationId) return c;
            if (c.messages.some((m) => m.id === finalAssistantId)) return c;
            const assistantMsg: ChatMessage = {
              id: finalAssistantId,
              role: 'assistant',
              content: responseText,
              createdAt: new Date().toISOString(),
              sources: responseSources.length > 0 ? responseSources : undefined,
              referencedIds: finalReferencedIds.length > 0 ? finalReferencedIds : undefined,
              referenceCards: finalReferenceCards.length > 0 ? finalReferenceCards : undefined,
              usage: responseUsage,
              processingMode: route.mode,
              taskComplexity: route.complexity,
              referenceNotice: truncationNotice,
            };
            return {
              ...c,
              updatedAt: new Date().toISOString(),
              messages: [...c.messages, assistantMsg],
            };
          }),
        }));
        updatedRevision = updatedStore.revision;
      } else {
        updatedRevision = latestAfterTools.revision;
      }

      const storeMutated =
        Boolean(conversationId) ||
        Boolean(
          orchestratorRun?.steps.some(
            (s) => s.status === 'Completed' || s.status === 'Awaiting Review'
          )
        );

      taskManager.completeTask(task.id, {
        stage: approvalsCreated.length > 0 ? 'Awaiting confirmation' : 'Completed',
        resultSummary:
          orchestratorRun && orchestratorRun.steps.length > 0
            ? `Ryuichi coordinated ${orchestratorRun.steps.length} step(s)`
            : route.mode === 'fast'
              ? 'Fast Mode response ready'
              : 'Work Mode response ready',
        targetId: conversationId,
        meta: { storeUpdated: storeMutated, runId: orchestratorRun?.id },
      });

      res.json({
        text: responseText,
        sources: responseSources,
        usage: responseUsage,
        referencedIds: finalReferencedIds,
        referenceCards: finalReferenceCards,
        run: orchestratorRun,
        approvalsCreated,
        processingMode: route.mode,
        taskComplexity: route.complexity,
        referenceNotice: truncationNotice,
        routing: {
          mode: route.mode,
          complexity: route.complexity,
          confidence: route.confidence,
          reason: route.reason,
          judgedBy: route.judgedBy,
          usedOrchestrator: useOrchestrator,
          referenceCount: usedReferenceIds.length,
          truncatedReferenceCount: truncatedReferenceIds.length,
          rejectedReferenceCount: rejectedReferenceIds.length,
          refCacheHit,
          classifierCacheHit: route.cacheHit,
        },
        taskId: task.id,
        revision: updatedRevision,
      });
    } catch (error) {
      if (isTaskCancelledError(error) || isAbortError(error) || taskManager.isCancelled(task.id)) {
        taskManager.cancelTask(task.id, 'Cancelled by user');
        return res.status(499).json({ cancelled: true, error: 'Request cancelled by user.', taskId: task.id });
      }
      const formatted = formatGeminiError(error);
      taskManager.failTask(task.id, formatted.message);
      res.status(formatted.status).json({ error: formatted.message, taskId: task.id });
    }
  });

  // Script Lab AI Actions (supports legacy analyze/improve/outline + contextual actions + references)
  app.post(['/api/gemini/script-assist', '/api/gemini/script-contextual'], async (req, res) => {
    const {
      action,
      title,
      topic,
      videoType,
      targetAudience,
      content,
      selectedText,
      notes,
      customInstruction,
      chatHistory,
      projectId,
      selectedReferenceIds,
      selectedScriptReferenceIds,
      selectedScriptsPayload,
      styleProfile: incomingStyleProfile,
      useLearnedStyleProfile = true,
      enableSearchGrounding = true,
      scriptId,
      taskId: incomingTaskId,
    } = req.body as {
      action: ScriptContextualAction;
      title: string;
      topic: string;
      videoType: string;
      targetAudience: string;
      content: string;
      selectedText?: string;
      notes?: string;
      customInstruction?: string;
      chatHistory?: Array<{ role: 'user' | 'assistant'; content: string }>;
      projectId?: string;
      selectedReferenceIds?: string[];
      selectedScriptReferenceIds?: string[];
      selectedScriptsPayload?: SelectedScriptPayload[];
      styleProfile?: ScriptStyleProfile;
      useLearnedStyleProfile?: boolean;
      enableSearchGrounding?: boolean;
      scriptId?: string;
      taskId?: string;
    };

    const isChatAction = action === 'chat_about_script';
    const task = taskManager.createTask({
      id: incomingTaskId,
      type: isChatAction ? 'script_chat' : 'script_ai',
      title: isChatAction
        ? `Script AI Chat: ${title || 'Untitled Script'}`
        : `Script AI (${action || 'assist'}): ${title || 'Untitled Script'}`,
      module: 'scripts',
      mode: isChatAction ? 'chat' : 'task',
      agentRole: 'script',
      agentName: 'Script AI',
      stage: isChatAction ? 'Script AI is responding...' : 'Inspecting active script & selection',
      steps: isChatAction
        ? undefined
        : [
            {
              id: 'inspect_script',
              label: 'Inspecting active script & selection',
              status: 'active',
              weight: 1,
              agentRole: 'script',
              agentName: 'Script AI',
            },
            {
              id: 'search_refs',
              label: 'Checking Reference Library context',
              status: 'pending',
              weight: 1,
              agentRole: 'reference',
              agentName: 'Reference AI',
            },
            {
              id: 'generate_script',
              label:
                action === 'improve' || action === 'rewrite_selection'
                  ? 'Drafting script improvements'
                  : action === 'analyze' || action === 'analyze_storytelling' || action === 'explain_weaknesses'
                  ? 'Analyzing pacing, hooks, and narrative structure'
                  : 'Generating script output',
              status: 'pending',
              weight: 3,
              agentRole: 'script',
              agentName: 'Script AI',
            },
            {
              id: 'finalize',
              label: 'Preparing final result',
              status: 'pending',
              weight: 1,
              agentRole: 'script',
              agentName: 'Script AI',
            },
          ],
      targetId: scriptId,
    });

    const abortSignal = taskManager.getAbortSignal(task.id);

    try {
      const studio = readStudioStore();
      taskManager.throwIfCancelled(task.id);

      if (!isChatAction) {
        taskManager.advanceStep(task.id, 'inspect_script', 'search_refs', {
          stage: 'Checking Reference Library context',
        });
      }

      const allowSharing = studio.settings.privacyPrefs?.allowReferenceSharingAcrossAssistants !== false;
      const retrievalMode = studio.settings.contextRetrievalMode || 'focused';
      const { contextText, usedReferenceIds } =
        allowSharing || (selectedReferenceIds && selectedReferenceIds.length > 0)
          ? buildReferenceContextBlock(studio.references, {
              selectedReferenceIds,
              projectId,
              query: `${title} ${topic} ${selectedText || ''}`,
              maxRefs: retrievalMode === 'project_wide' ? 8 : 5,
              strictSelectedOnly: !allowSharing || retrievalMode === 'manual_only',
              prioritizeSelected: studio.settings.referencePriority !== false,
            })
          : { contextText: '', usedReferenceIds: [] };

      const effectiveSearch =
        studio.settings.privacyPrefs?.allowWebGrounding !== false &&
        studio.settings.enableSearchGrounding !== false &&
        Boolean(enableSearchGrounding);

      if (!isChatAction) {
        taskManager.advanceStep(task.id, 'search_refs', 'generate_script', {
          stage: effectiveSearch
            ? 'Researching & drafting script output'
            : 'Generating script output',
        });
      } else {
        taskManager.recordStreamProgress(task.id, 1, {
          base: 15,
          ceiling: 90,
          stage: 'Script AI is responding...',
          estimated: true,
        });
      }

      const { blockText: selectedScriptRefsBlock, usedScriptIds } =
        buildSelectedScriptReferencesBlock({
          selectedScriptIds: Array.isArray(selectedScriptReferenceIds)
            ? selectedScriptReferenceIds.slice(0, 8)
            : [],
          selectedScriptsPayload: Array.isArray(selectedScriptsPayload)
            ? selectedScriptsPayload.slice(0, 8)
            : undefined,
          storeScripts: studio.scripts,
          projects: studio.projects,
          excludeScriptId: scriptId,
        });

      const effectiveStyleProfile =
        incomingStyleProfile || studio.settings.scriptStyleProfile;
      const styleProfileBlock = buildLearnedStyleProfileBlock(
        effectiveStyleProfile,
        useLearnedStyleProfile
      );

      const out = await runWithTaskPulse(task.id, isChatAction ? 90 : 88, () =>
        runCreativeScriptAgent({
          action,
          title,
          topic,
          videoType,
          targetAudience,
          content,
          selectedText,
          notes,
          customInstruction,
          chatHistory,
          referenceContextText: contextText,
          selectedScriptRefsBlock,
          styleProfileBlock,
          defaultLanguage: studio.settings.defaultLanguage,
          enableSearchGrounding: effectiveSearch,
          settingsInstruction: buildSettingsInstructionSuffix(studio.settings),
          abortSignal,
          onStreamChunk: isChatAction
            ? (chunkIdx) => {
                taskManager.recordStreamProgress(task.id, chunkIdx, {
                  base: 18,
                  ceiling: 92,
                  stage: 'Script AI is responding...',
                  estimated: true,
                });
              }
            : undefined,
        })
      );

      taskManager.throwIfCancelled(task.id);

      const artifact: {
        id: string;
        label: string;
        kind: 'script';
        module: 'scripts';
        targetId?: string;
      } | undefined = scriptId
        ? {
            id: `script_${scriptId}`,
            label: title || 'Active Script',
            kind: 'script',
            module: 'scripts',
            targetId: scriptId,
          }
        : undefined;

      if (!isChatAction) {
        taskManager.advanceStep(task.id, 'generate_script', 'finalize', {
          stage: 'Preparing final result',
          artifact,
        });
      }

      taskManager.completeTask(task.id, {
        stage: 'Completed',
        resultSummary: `Script suggestion (${action}) generated`,
        artifacts: artifact ? [artifact] : undefined,
      });

      res.json({
        result: out.result,
        sources: out.sources,
        usage: out.usage,
        referencedIds: usedReferenceIds,
        referencedScriptIds: usedScriptIds,
        taskId: task.id,
      });
    } catch (error) {
      if (isTaskCancelledError(error) || isAbortError(error) || taskManager.isCancelled(task.id)) {
        taskManager.cancelTask(task.id, 'Cancelled by user');
        return res.status(499).json({ cancelled: true, error: 'Request cancelled by user.', taskId: task.id });
      }
      const formatted = formatGeminiError(error);
      taskManager.failTask(task.id, formatted.message);
      res.status(formatted.status).json({ error: formatted.message, taskId: task.id });
    }
  });

  // Analyze a single script across 8 Filipino/Tagalog storytelling dimensions
  // Only merges into the permanent personal ScriptStyleProfile when authorship is user_written / user_edited / user_approved.
  app.post('/api/gemini/script-style/analyze', async (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: 'Forbidden origin for script style analysis.' });
    }
    const {
      scriptId,
      title,
      content,
      videoType,
      authorshipType = 'user_written',
      styleNotes,
      existingProfile,
      updateProfile = true,
      ownerId,
    } = (req.body || {}) as {
      scriptId?: string;
      title?: string;
      content?: string;
      videoType?: string;
      authorshipType?: ScriptAuthorshipType;
      styleNotes?: string;
      existingProfile?: ScriptStyleProfile;
      updateProfile?: boolean;
      ownerId?: string;
    };

    if (!content || typeof content !== 'string' || content.trim().length < 40) {
      return res.status(400).json({
        error: 'Provide at least a short paragraph (~40+ characters) so the AI can accurately analyze your writing patterns.',
      });
    }

    try {
      const { observation, synthesizedOverview, usage } = await runScriptStyleAnalysis({
        title: title || 'Untitled Script',
        content,
        videoType,
        authorshipType,
        styleNotes,
        existingProfile,
      });

      const eligibleForProfile = Boolean(updateProfile) && isStyleLearningEligible(authorshipType);
      const updatedProfile = eligibleForProfile
        ? mergeObservationIntoStyleProfile(existingProfile, observation, {
            scriptId: scriptId || `scr_${Date.now()}`,
            authorshipType,
            ownerId,
            synthesizedOverview,
          })
        : existingProfile;

      res.json({
        observation,
        profileUpdated: eligibleForProfile,
        updatedProfile,
        usage,
      });
    } catch (error) {
      const formatted = formatGeminiError(error);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Learn from a creator's manual edits / corrections to an AI-generated script draft
  app.post('/api/gemini/script-style/feedback', async (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: 'Forbidden origin for script correction learning.' });
    }
    const {
      scriptId,
      scriptTitle,
      beforeAiText,
      afterUserText,
      creatorNote,
      existingProfile,
      ownerId,
    } = (req.body || {}) as {
      scriptId?: string;
      scriptTitle?: string;
      beforeAiText?: string;
      afterUserText?: string;
      creatorNote?: string;
      existingProfile?: ScriptStyleProfile;
      ownerId?: string;
    };

    if (!beforeAiText?.trim() || !afterUserText?.trim()) {
      return res.status(400).json({
        error: 'Both the AI-generated draft and your edited version are required to learn from corrections.',
      });
    }
    if (beforeAiText.trim() === afterUserText.trim()) {
      return res.status(400).json({
        error: 'No edits detected yet between the AI draft and your current script.',
      });
    }

    try {
      const { learnedAdjustments, avoidances, usage } = await runScriptCorrectionLearning({
        scriptTitle: scriptTitle || 'Untitled Script',
        beforeAiText,
        afterUserText,
        creatorNote,
      });

      const feedback: ScriptCorrectionFeedback = {
        id: `fb_${crypto.randomBytes(6).toString('hex')}`,
        scriptId: scriptId || 'unknown',
        scriptTitle: (scriptTitle || 'Untitled Script').slice(0, 120),
        createdAt: new Date().toISOString(),
        note: creatorNote?.trim() ? creatorNote.trim().slice(0, 280) : undefined,
        learnedAdjustments,
        beforeExcerpt: beforeAiText.trim().slice(0, 240),
        afterExcerpt: afterUserText.trim().slice(0, 240),
      };

      const updatedProfile = mergeCorrectionFeedbackIntoProfile(
        existingProfile,
        feedback,
        avoidances,
        ownerId
      );

      res.json({
        feedback,
        avoidances,
        updatedProfile,
        usage,
      });
    } catch (error) {
      const formatted = formatGeminiError(error);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Storyboard Studio AI Concept Breakdown (with cameraAngle, composition, lighting & server persistence)
  app.post('/api/gemini/storyboard-generate', async (req, res) => {
    const {
      scriptTitle,
      scriptContent,
      visualStyleNotes,
      projectId,
      scriptId,
      selectedReferenceIds,
      persistOnServer = false,
      taskId: incomingTaskId,
    } = req.body as {
      scriptTitle: string;
      scriptContent: string;
      visualStyleNotes?: string;
      projectId?: string;
      scriptId?: string;
      selectedReferenceIds?: string[];
      persistOnServer?: boolean;
      taskId?: string;
    };

    if (!scriptContent?.trim()) {
      return res.status(400).json({ error: 'Script content or concept text is required to generate storyboard scenes.' });
    }

    const task = taskManager.createTask({
      id: incomingTaskId,
      type: 'storyboard_generate',
      title: `Storyboard Breakdown: ${scriptTitle || 'Concept'}`,
      module: 'storyboards',
      mode: 'task',
      agentRole: 'storyboard',
      agentName: 'Storyboard AI',
      stage: 'Reading script & scene narrative',
      steps: [
        {
          id: 'read_script',
          label: 'Reading script & scene narrative',
          status: 'active',
          weight: 1,
          agentRole: 'storyboard',
          agentName: 'Storyboard AI',
        },
        {
          id: 'search_refs',
          label: 'Checking Reference Library visual style',
          status: 'pending',
          weight: 1,
          agentRole: 'reference',
          agentName: 'Reference AI',
        },
        {
          id: 'breakdown',
          label: 'Designing scenes, camera angles & lighting',
          status: 'pending',
          weight: 3,
          agentRole: 'storyboard',
          agentName: 'Storyboard AI',
        },
        {
          id: 'save_scenes',
          label: persistOnServer ? 'Saving scenes to Storyboard Studio' : 'Preparing generated scenes',
          status: 'pending',
          weight: 1,
          agentRole: 'storyboard',
          agentName: 'Storyboard AI',
        },
      ],
      targetId: scriptId || projectId,
    });

    const abortSignal = taskManager.getAbortSignal(task.id);

    try {
      const studio = readStudioStore();
      taskManager.throwIfCancelled(task.id);
      taskManager.advanceStep(task.id, 'read_script', 'search_refs', {
        stage: 'Checking Reference Library visual style',
      });

      const allowSharing = studio.settings.privacyPrefs?.allowReferenceSharingAcrossAssistants !== false;
      const retrievalMode = studio.settings.contextRetrievalMode || 'focused';
      const { contextText } =
        allowSharing || (selectedReferenceIds && selectedReferenceIds.length > 0)
          ? buildReferenceContextBlock(studio.references, {
              selectedReferenceIds,
              projectId,
              query: scriptTitle,
              maxRefs: retrievalMode === 'project_wide' ? 6 : 4,
              strictSelectedOnly: !allowSharing || retrievalMode === 'manual_only',
              prioritizeSelected: studio.settings.referencePriority !== false,
            })
          : { contextText: '' };

      taskManager.advanceStep(task.id, 'search_refs', 'breakdown', {
        stage: 'Designing scenes, camera angles & lighting',
      });

      const out = await runWithTaskPulse(task.id, 84, () =>
        runCreativeStoryboardBreakdown({
          scriptTitle,
          scriptContent,
          visualStyleNotes,
          referenceContextText: contextText,
          abortSignal,
        })
      );

      taskManager.throwIfCancelled(task.id);

      let savedScenes: StoryboardScene[] | undefined;
      let updatedRevision: number | undefined;
      if (persistOnServer && Array.isArray(out.scenes) && out.scenes.length > 0) {
        taskManager.advanceStep(task.id, 'breakdown', 'save_scenes', {
          stage: `Saving ${out.scenes.length} storyboard scenes`,
        });
        const now = Date.now();
        const existingCount = studio.storyboardScenes.length;
        const createdScenes: StoryboardScene[] = out.scenes.map((scene, idx) => ({
          id: `sb_${now}_${idx}_${crypto.randomBytes(2).toString('hex')}`,
          projectId,
          scriptId,
          sceneNumber: existingCount + idx + 1,
          title: scene.title || `Scene ${existingCount + idx + 1}`,
          durationSec:
            typeof scene.durationSec === 'number' && scene.durationSec > 0
              ? Math.round(scene.durationSec)
              : 5,
          narration: scene.narration || '',
          visualDescription: scene.visualDescription || '',
          characterOrObject: scene.characterOrObject || '',
          cameraAngle: scene.cameraAngle || '',
          cameraMovement: scene.cameraMovement || '',
          composition: scene.composition || '',
          lighting: scene.lighting || '',
          animationDirection: scene.animationDirection || '',
          transition: scene.transition || '',
          productionNotes: scene.productionNotes || '',
          updatedAt: new Date(now).toISOString(),
        }));
        const updatedStore = commitStoreUpdate((curr) => ({
          ...curr,
          storyboardScenes: [...curr.storyboardScenes, ...createdScenes],
        }));
        savedScenes = createdScenes;
        updatedRevision = updatedStore.revision;
      } else {
        taskManager.advanceStep(task.id, 'breakdown', 'save_scenes', {
          stage: 'Preparing generated scenes',
        });
      }

      taskManager.completeTask(task.id, {
        stage: 'Completed',
        resultSummary: `Generated ${out.scenes.length} storyboard scenes`,
        artifacts: [
          {
            id: `sb_${scriptId || task.id}`,
            label: `${out.scenes.length} Storyboard Scenes`,
            kind: 'storyboard',
            module: 'storyboards',
            targetId: savedScenes?.[0]?.id,
          },
        ],
        meta: { storeUpdated: Boolean(savedScenes?.length) },
      });

      res.json({
        scenes: out.scenes,
        savedScenes,
        revision: updatedRevision,
        usage: out.usage,
        taskId: task.id,
      });
    } catch (error) {
      if (isTaskCancelledError(error) || isAbortError(error) || taskManager.isCancelled(task.id)) {
        taskManager.cancelTask(task.id, 'Cancelled by user');
        return res.status(499).json({ cancelled: true, error: 'Request cancelled by user.', taskId: task.id });
      }
      const formatted = formatGeminiError(error);
      taskManager.failTask(task.id, formatted.message);
      res.status(formatted.status).json({ error: formatted.message, taskId: task.id });
    }
  });

  // Storyboard Scene Native Image Generation & Visual Consistency Editing
  app.post('/api/gemini/storyboard-scene-image', async (req, res) => {
    const {
      sceneId,
      narration,
      visualDescription,
      characterOrObject,
      cameraAngle,
      cameraMovement,
      composition,
      lighting,
      styleDirection,
      editPrompt,
      sourceImageUrl,
      consistencyReferenceUrls,
      aspectRatio = '16:9',
      model = 'gemini-3.1-flash-lite-image',
      taskId: incomingTaskId,
    } = req.body as {
      sceneId?: string;
      narration?: string;
      visualDescription: string;
      characterOrObject?: string;
      cameraAngle?: string;
      cameraMovement?: string;
      composition?: string;
      lighting?: string;
      styleDirection?: string;
      editPrompt?: string;
      sourceImageUrl?: string;
      consistencyReferenceUrls?: string[];
      aspectRatio?: SupportedAspectRatio;
      model?: SupportedImageModel;
      taskId?: string;
    };

    if (!visualDescription?.trim() && !editPrompt?.trim()) {
      return res.status(400).json({ error: 'Visual description or edit prompt is required to render a storyboard frame.' });
    }

    const task = taskManager.createTask({
      id: incomingTaskId,
      type: 'storyboard_scene_image',
      title: `Storyboard Frame${editPrompt?.trim() ? ' Edit' : ''}`,
      module: 'storyboards',
      mode: 'task',
      agentRole: 'storyboard',
      agentName: 'Storyboard AI',
      stage: 'Planning frame composition & continuity',
      steps: [
        {
          id: 'plan_frame',
          label: 'Planning frame composition & visual continuity',
          status: 'active',
          weight: 1,
          agentRole: 'storyboard',
          agentName: 'Storyboard AI',
        },
        {
          id: 'render_image',
          label: editPrompt?.trim() ? 'Editing storyboard frame artwork' : 'Generating storyboard frame artwork',
          status: 'pending',
          weight: 3,
          agentRole: 'storyboard',
          agentName: 'Storyboard AI',
        },
        {
          id: 'save_frame',
          label: 'Saving frame to Storyboard scene',
          status: 'pending',
          weight: 1,
          agentRole: 'storyboard',
          agentName: 'Storyboard AI',
        },
      ],
      targetId: sceneId,
    });

    const abortSignal = taskManager.getAbortSignal(task.id);

    try {
      const scenePrompt = editPrompt?.trim()
        ? `${editPrompt.trim()}\n\nScene context: ${visualDescription || ''}. Camera angle: ${cameraAngle || 'Eye-level'}. Composition: ${composition || 'Clean negative space'}. Lighting: ${lighting || 'Monochrome rim lighting'}.`
        : [
            `Create a single cinematic storyboard frame illustration for a CuriousPsychty psychology video.`,
            `Visual scene: ${visualDescription}`,
            characterOrObject ? `Subject / Object: ${characterOrObject}` : '',
            cameraAngle ? `Camera angle: ${cameraAngle}` : '',
            cameraMovement ? `Camera movement implied: ${cameraMovement}` : '',
            composition ? `Composition: ${composition}` : '',
            lighting ? `Lighting mood: ${lighting}` : '',
            narration ? `Emotional narration tone: "${narration}"` : '',
            styleDirection ? `Style direction: ${styleDirection}` : '',
            'Maintain visual continuity with any provided reference frames. Do not include text captions or UI borders.',
          ]
            .filter(Boolean)
            .join('\n');

      taskManager.advanceStep(task.id, 'plan_frame', 'render_image', {
        stage: editPrompt?.trim() ? 'Editing frame artwork' : 'Generating frame artwork',
      });

      const out = await runWithTaskPulse(task.id, 85, () =>
        runImageGenerationAgent({
          prompt: scenePrompt,
          mode: sourceImageUrl && editPrompt?.trim() ? 'edit' : 'generate',
          model,
          aspectRatio,
          sourceImageUrl,
          referenceImageUrls: consistencyReferenceUrls,
          brandIdentityMode: true,
          abortSignal,
        })
      );

      taskManager.throwIfCancelled(task.id);

      let updatedRevision: number | undefined;
      if (sceneId && out.imageUrl) {
        taskManager.advanceStep(task.id, 'render_image', 'save_frame', {
          stage: 'Saving frame to Storyboard scene',
        });
        const turn: GeneratedMediaTurn = {
          id: `turn_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
          prompt: editPrompt?.trim() || visualDescription,
          imageUrl: out.imageUrl,
          model: out.model,
          note: out.note,
          createdAt: new Date().toISOString(),
        };
        const updatedStore = commitStoreUpdate((curr) => ({
          ...curr,
          storyboardScenes: curr.storyboardScenes.map((s) =>
            s.id === sceneId
              ? {
                  ...s,
                  generatedImageUrl: out.imageUrl,
                  imageSource: 'ai_generated',
                  imageHistory: [turn, ...(s.imageHistory || [])].slice(0, 12),
                  updatedAt: new Date().toISOString(),
                }
              : s
          ),
        }));
        updatedRevision = updatedStore.revision;
      }

      taskManager.completeTask(task.id, {
        stage: 'Completed',
        resultSummary: 'Storyboard frame rendered',
        targetId: sceneId,
        artifacts: out.imageUrl
          ? [
              {
                id: `sb_frame_${sceneId || task.id}`,
                label: out.imageUrl.split('/').pop() || 'Scene Frame',
                kind: 'storyboard',
                module: 'storyboards',
                targetId: sceneId,
              },
            ]
          : undefined,
        meta: { storeUpdated: Boolean(sceneId && out.imageUrl) },
      });

      res.json({ ...out, revision: updatedRevision, taskId: task.id });
    } catch (error) {
      if (isTaskCancelledError(error) || isAbortError(error) || taskManager.isCancelled(task.id)) {
        taskManager.cancelTask(task.id, 'Cancelled by user');
        return res.status(499).json({ cancelled: true, error: 'Request cancelled by user.', taskId: task.id });
      }
      const formatted = formatGeminiError(error);
      taskManager.failTask(task.id, formatted.message);
      res.status(formatted.status).json({ error: formatted.message, taskId: task.id });
    }
  });

  // Storyboard AI Single-Scene Direction Suggestion
  app.post('/api/gemini/storyboard-suggest-scene', async (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: 'Forbidden origin.' });
    }
    const {
      projectId,
      scriptId,
      sceneId,
      sceneTitle,
      visualDescription,
      narration,
      neighborSummary,
      styleDirection,
      taskId: incomingTaskId,
    } = req.body as {
      projectId?: string;
      scriptId?: string;
      sceneId?: string;
      sceneTitle?: string;
      visualDescription?: string;
      narration?: string;
      neighborSummary?: string;
      styleDirection?: string;
      taskId?: string;
    };

    const task = taskManager.createTask({
      id: incomingTaskId,
      type: 'storyboard_suggest',
      title: `Scene Direction: ${sceneTitle || 'Storyboard Scene'}`,
      module: 'storyboards',
      mode: 'task',
      agentRole: 'storyboard',
      agentName: 'Storyboard AI',
      stage: 'Inspecting adjacent scenes & project script',
      steps: [
        {
          id: 'inspect_scene',
          label: 'Inspecting adjacent scenes & project script',
          status: 'active',
          weight: 1,
          agentRole: 'storyboard',
          agentName: 'Storyboard AI',
        },
        {
          id: 'suggest_dir',
          label: 'Designing camera, framing & lighting direction',
          status: 'pending',
          weight: 3,
          agentRole: 'storyboard',
          agentName: 'Storyboard AI',
        },
        {
          id: 'finalize',
          label: 'Preparing scene suggestion',
          status: 'pending',
          weight: 1,
          agentRole: 'storyboard',
          agentName: 'Storyboard AI',
        },
      ],
      targetId: sceneId || projectId,
    });

    const abortSignal = taskManager.getAbortSignal(task.id);

    try {
      const studio = readStudioStore();
      taskManager.throwIfCancelled(task.id);
      const proj = projectId ? studio.projects.find((p) => p.id === projectId && !p.archivedAt) : undefined;
      const scr = scriptId ? studio.scripts.find((s) => s.id === scriptId && !s.archivedAt) : undefined;

      taskManager.advanceStep(task.id, 'inspect_scene', 'suggest_dir', {
        stage: 'Designing camera, framing & lighting direction',
      });

      const out = await runWithTaskPulse(task.id, 88, () =>
        runStoryboardSuggestionAgent({
          sceneTitle,
          visualDescription,
          narration,
          projectTitle: proj?.title,
          projectDescription: proj?.description,
          scriptExcerpt: scr?.content,
          neighborSummary,
          styleDirection,
          abortSignal,
        })
      );

      taskManager.throwIfCancelled(task.id);
      taskManager.completeTask(task.id, {
        stage: 'Completed',
        resultSummary: 'Scene direction suggestion ready',
        targetId: sceneId,
      });

      res.json({ ok: true, suggestion: out.suggestion, usage: out.usage, taskId: task.id });
    } catch (error) {
      if (isTaskCancelledError(error) || isAbortError(error) || taskManager.isCancelled(task.id)) {
        taskManager.cancelTask(task.id, 'Cancelled by user');
        return res.status(499).json({ cancelled: true, error: 'Request cancelled by user.', taskId: task.id });
      }
      const formatted = formatGeminiError(error);
      taskManager.failTask(task.id, formatted.message);
      res.status(formatted.status).json({ error: formatted.message, taskId: task.id });
    }
  });

  // Dedicated Storyboard AI Assistant Chat (persisted with agentRole: 'storyboard')
  app.post('/api/gemini/storyboard-chat', async (req, res) => {
    if (!verifySameOriginMutation(req)) {
      return res.status(403).json({ error: 'Forbidden origin.' });
    }
    const {
      conversationId,
      projectId,
      messages,
      userMessageText,
      clientUserMsgId,
      assistantMsgId,
      taskId: incomingTaskId,
    } = req.body as {
      conversationId?: string;
      projectId?: string;
      messages: Array<{ role: 'user' | 'assistant'; content: string }>;
      userMessageText?: string;
      clientUserMsgId?: string;
      assistantMsgId?: string;
      taskId?: string;
    };

    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: 'Messages are required.' });
    }

    const task = taskManager.createTask({
      id: incomingTaskId,
      type: 'storyboard_chat',
      title: 'Storyboard AI Chat',
      module: 'storyboards',
      mode: 'chat',
      agentRole: 'storyboard',
      agentName: 'Storyboard AI',
      stage: 'Storyboard AI is responding...',
      targetId: conversationId,
    });

    const abortSignal = taskManager.getAbortSignal(task.id);

    try {
      const studio = readStudioStore();
      taskManager.throwIfCancelled(task.id);

      const intel = projectId
        ? retrieveProjectIntelligence(studio, {
            projectId,
            query: messages[messages.length - 1]?.content,
            maxCharsPerScript: 1800,
          })
        : null;

      const scopedScenes = studio.storyboardScenes.filter(
        (s) => !s.archivedAt && (!projectId || s.projectId === projectId)
      );
      const storyboardSummary =
        scopedScenes.length > 0
          ? scopedScenes
              .slice(0, 20)
              .map(
                (sc, idx) =>
                  `Scene ${idx + 1}: "${sc.title || 'Untitled'}" (${sc.durationSec || 5}s) — ${sc.visualDescription || sc.narration}`
              )
              .join('\n')
          : 'No storyboard scenes created yet.';

      taskManager.recordStreamProgress(task.id, 1, {
        base: 18,
        ceiling: 90,
        stage: 'Storyboard AI is responding...',
        estimated: true,
      });

      const out = await runWithTaskPulse(task.id, 90, () =>
        runStoryboardChatAgent({
          messages,
          projectSummary: intel?.contextText,
          storyboardSummary,
          abortSignal,
          onStreamChunk: (chunkIdx) => {
            taskManager.recordStreamProgress(task.id, chunkIdx, {
              base: 22,
              ceiling: 92,
              stage: 'Storyboard AI is responding...',
              estimated: true,
            });
          },
        })
      );

      taskManager.throwIfCancelled(task.id);

      let updatedRevision: number | undefined;
      if (conversationId) {
        const nowIso = new Date().toISOString();
        const latestUser = userMessageText || messages[messages.length - 1]?.content || '';
        const userMsg: ChatMessage | null = latestUser
          ? {
              id: clientUserMsgId || `msg_${Date.now()}_u`,
              role: 'user',
              content: latestUser,
              createdAt: nowIso,
            }
          : null;
        const asstMsg: ChatMessage = {
          id: assistantMsgId || `msg_${Date.now()}_a`,
          role: 'assistant',
          content: out.text,
          usage: out.usage,
          createdAt: nowIso,
        };

        const updatedStore = commitStoreUpdate((curr) => {
          const exists = curr.conversations.some((c) => c.id === conversationId);
          if (exists) {
            return {
              ...curr,
              conversations: curr.conversations.map((c) => {
                if (c.id !== conversationId) return c;
                const existingIds = new Set(c.messages.map((m) => m.id));
                const nextMsgs = [...c.messages];
                if (userMsg && !existingIds.has(userMsg.id)) nextMsgs.push(userMsg);
                if (!existingIds.has(asstMsg.id)) nextMsgs.push(asstMsg);
                return { ...c, agentRole: 'storyboard', messages: nextMsgs, updatedAt: nowIso };
              }),
            };
          }
          return {
            ...curr,
            conversations: [
              {
                id: conversationId,
                title: 'Storyboard AI Chat',
                agentRole: 'storyboard',
                contextType: 'Storyboard Context',
                projectId,
                messages: [...(userMsg ? [userMsg] : []), asstMsg],
                updatedAt: nowIso,
              },
              ...curr.conversations,
            ],
          };
        });
        updatedRevision = updatedStore.revision;
      }

      taskManager.completeTask(task.id, {
        stage: 'Completed',
        resultSummary: 'Storyboard AI response ready',
        targetId: conversationId,
        meta: { storeUpdated: Boolean(conversationId) },
      });

      res.json({ ok: true, text: out.text, usage: out.usage, revision: updatedRevision, taskId: task.id });
    } catch (error) {
      if (isTaskCancelledError(error) || isAbortError(error) || taskManager.isCancelled(task.id)) {
        taskManager.cancelTask(task.id, 'Cancelled by user');
        return res.status(499).json({ cancelled: true, error: 'Request cancelled by user.', taskId: task.id });
      }
      const formatted = formatGeminiError(error);
      taskManager.failTask(task.id, formatted.message);
      res.status(formatted.status).json({ error: formatted.message, taskId: task.id });
    }
  });

  // Native Image Generation & Editing (Thumbnail Lab & Creative Canvas)
  app.post(['/api/gemini/image-generate', '/api/gemini/image-edit'], async (req, res) => {
    const {
      thumbnailConceptId,
      prompt,
      mode = 'generate',
      model = 'gemini-3.1-flash-lite-image',
      aspectRatio = '16:9',
      imageSize,
      sourceImageUrl,
      referenceImageUrls,
      brandIdentityMode = true,
      taskId: incomingTaskId,
    } = req.body as {
      thumbnailConceptId?: string;
      prompt: string;
      mode?: 'generate' | 'edit' | 'variation';
      model?: SupportedImageModel;
      aspectRatio?: SupportedAspectRatio;
      imageSize?: '1K' | '2K';
      sourceImageUrl?: string;
      referenceImageUrls?: string[];
      brandIdentityMode?: boolean;
      taskId?: string;
    };

    if (!prompt?.trim()) {
      return res.status(400).json({ error: 'An image prompt is required.' });
    }

    const task = taskManager.createTask({
      id: incomingTaskId,
      type: 'thumbnail_image',
      title: `Thumbnail AI (${mode}): ${prompt.trim().slice(0, 40)}`,
      module: 'thumbnails',
      mode: 'task',
      agentRole: 'thumbnail',
      agentName: 'Thumbnail AI',
      stage: 'Preparing visual concept & reference style',
      steps: [
        {
          id: 'prepare_concept',
          label: 'Preparing visual concept & reference style',
          status: 'active',
          weight: 1,
          agentRole: 'thumbnail',
          agentName: 'Thumbnail AI',
        },
        {
          id: 'render_thumbnail',
          label:
            mode === 'edit'
              ? 'Applying visual refinements to thumbnail'
              : 'Generating 1280×720 thumbnail artwork',
          status: 'pending',
          weight: 3.5,
          agentRole: 'thumbnail',
          agentName: 'Thumbnail AI',
        },
        {
          id: 'save_artwork',
          label: 'Saving thumbnail artwork to workspace',
          status: 'pending',
          weight: 1,
          agentRole: 'thumbnail',
          agentName: 'Thumbnail AI',
        },
      ],
      targetId: thumbnailConceptId,
    });

    const abortSignal = taskManager.getAbortSignal(task.id);

    try {
      taskManager.throwIfCancelled(task.id);
      taskManager.advanceStep(task.id, 'prepare_concept', 'render_thumbnail', {
        stage: mode === 'edit' ? 'Refining thumbnail artwork' : 'Generating thumbnail artwork',
      });

      const out = await runWithTaskPulse(task.id, 86, () =>
        runImageGenerationAgent({
          prompt: prompt.trim(),
          mode,
          model,
          aspectRatio,
          imageSize,
          sourceImageUrl,
          referenceImageUrls,
          brandIdentityMode,
          abortSignal,
        })
      );

      taskManager.throwIfCancelled(task.id);

      let updatedRevision: number | undefined;
      if (thumbnailConceptId && out.imageUrl) {
        taskManager.advanceStep(task.id, 'render_thumbnail', 'save_artwork', {
          stage: 'Saving thumbnail artwork to workspace',
        });
        const turn: GeneratedMediaTurn = {
          id: `turn_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
          prompt: prompt.trim(),
          imageUrl: out.imageUrl,
          model: out.model,
          note: out.note,
          createdAt: new Date().toISOString(),
        };
        const updatedStore = commitStoreUpdate((curr) => ({
          ...curr,
          thumbnailConcepts: curr.thumbnailConcepts.map((c) =>
            c.id === thumbnailConceptId
              ? {
                  ...c,
                  generatedImageUrl: out.imageUrl,
                  refinementHistory: [...(c.refinementHistory || []), turn],
                  updatedAt: new Date().toISOString(),
                }
              : c
          ),
        }));
        updatedRevision = updatedStore.revision;
      } else {
        taskManager.advanceStep(task.id, 'render_thumbnail', 'save_artwork');
      }

      taskManager.completeTask(task.id, {
        stage: 'Completed',
        resultSummary: 'Thumbnail artwork generated',
        targetId: thumbnailConceptId,
        artifacts: out.imageUrl
          ? [
              {
                id: `thumb_${thumbnailConceptId || task.id}`,
                label: out.imageUrl.split('/').pop() || 'Thumbnail PNG',
                kind: 'thumbnail',
                module: 'thumbnails',
                targetId: thumbnailConceptId,
              },
            ]
          : undefined,
        meta: { storeUpdated: Boolean(thumbnailConceptId && out.imageUrl) },
      });

      res.json({ ...out, revision: updatedRevision, taskId: task.id });
    } catch (error) {
      if (isTaskCancelledError(error) || isAbortError(error) || taskManager.isCancelled(task.id)) {
        taskManager.cancelTask(task.id, 'Cancelled by user');
        return res.status(499).json({ cancelled: true, error: 'Request cancelled by user.', taskId: task.id });
      }
      const formatted = formatGeminiError(error);
      taskManager.failTask(task.id, formatted.message);
      res.status(formatted.status).json({ error: formatted.message, taskId: task.id });
    }
  });

  // Reference Library AI Summarize & Multimodal Visual/Media Analysis
  app.post(['/api/gemini/reference-summarize', '/api/gemini/reference-analyze'], async (req, res) => {
    const {
      referenceId,
      title,
      creator,
      category,
      description,
      transcript,
      extractedContent,
      notes,
      imageUrl,
      fileUrl,
      mode = 'insights',
      enableSearchGrounding = true,
      taskId: incomingTaskId,
    } = req.body as {
      referenceId?: string;
      title: string;
      creator?: string;
      category?: string;
      description?: string;
      transcript?: string;
      extractedContent?: string;
      notes?: string;
      imageUrl?: string;
      fileUrl?: string;
      mode?: 'insights' | 'visual_style';
      enableSearchGrounding?: boolean;
      taskId?: string;
    };

    const isVisual = mode === 'visual_style';
    const task = taskManager.createTask({
      id: incomingTaskId,
      type: 'reference_analyze',
      title: `Reference AI: ${title || 'Reference'}`,
      module: 'references',
      mode: 'task',
      agentRole: 'reference',
      agentName: 'Reference AI',
      stage: 'Reading reference metadata & extracted content',
      steps: [
        {
          id: 'read_ref',
          label: 'Reading reference metadata & extracted content',
          status: 'active',
          weight: 1,
          agentRole: 'reference',
          agentName: 'Reference AI',
        },
        {
          id: 'analyze_ref',
          label: isVisual
            ? 'Inspecting visual composition & lighting cues'
            : 'Extracting psychological insights & hook angles',
          status: 'pending',
          weight: 3,
          agentRole: 'reference',
          agentName: 'Reference AI',
        },
        {
          id: 'save_ref',
          label: 'Saving insights to Reference Library',
          status: 'pending',
          weight: 1,
          agentRole: 'reference',
          agentName: 'Reference AI',
        },
      ],
      targetId: referenceId,
    });

    const abortSignal = taskManager.getAbortSignal(task.id);

    try {
      taskManager.throwIfCancelled(task.id);
      const contentBody = (extractedContent || transcript || '').slice(0, 14000);
      const imageTargets = [imageUrl, fileUrl].filter(
        (u): u is string => Boolean(u && (u.startsWith('/api/media/') || u.startsWith('data:image/')))
      );

      const prompt =
        mode === 'visual_style' && imageTargets.length > 0
          ? `Analyze the visual composition, character/silhouette treatment, lighting, contrast, typography, and emotional hooks of this CuriousPsychty reference image.\nReturn:\n1. Visual Composition & Lighting Breakdown\n2. Character / Style Consistency Notes\n3. Suggested Tags (comma-separated)\n4. How to adapt this for a CuriousPsychty thumbnail or storyboard\n\nTitle: ${title}\nNotes: ${notes || 'None'}`
          : `Analyze this research reference for CuriousPsychty (Filipino/Taglish psychology & self-understanding YouTube channel). Extract:\n1. Core Psychological Insight (2-3 crisp sentences)\n2. Relatable Taglish Hook Angle\n3. Visual Metaphor Idea for Storyboard\n4. Suggested Searchable Tags\n\nTitle: ${title}\nCategory: ${category || 'Reference'}\nCreator: ${creator || 'Unknown'}\nDescription: ${description || ''}\nNotes: ${notes || ''}\nExtracted Content / Transcript:\n${contentBody}`;

      const studio = readStudioStore();
      const allowWeb =
        studio.settings.privacyPrefs?.allowWebGrounding !== false &&
        studio.settings.enableSearchGrounding !== false &&
        Boolean(enableSearchGrounding);
      const settingsSuffix = buildSettingsInstructionSuffix(studio.settings);

      taskManager.advanceStep(task.id, 'read_ref', 'analyze_ref', {
        stage: isVisual ? 'Inspecting visual style & composition' : 'Analyzing reference content',
      });

      const out = await runWithTaskPulse(task.id, 85, () =>
        runAnalysisAgent({
          task: mode === 'visual_style' ? 'reference-visual-analyze' : 'reference-summarize',
          prompt: settingsSuffix ? `${prompt}\n\n${settingsSuffix}` : prompt,
          systemInstruction:
            'You are a multimodal research and visual synthesis analyst for CuriousPsychty. Be accurate, practical, and grounded in psychological theory and visual craft.',
          imageUrls: imageTargets,
          enableSearchGrounding: imageTargets.length > 0 ? false : allowWeb,
          abortSignal,
        })
      );

      taskManager.throwIfCancelled(task.id);

      let updatedRevision: number | undefined;
      if (referenceId && out.text) {
        taskManager.advanceStep(task.id, 'analyze_ref', 'save_ref', {
          stage: 'Saving insights to Reference Library',
        });
        const updatedStore = commitStoreUpdate((curr) => ({
          ...curr,
          references: curr.references.map((r) =>
            r.id === referenceId ? { ...r, aiAnalysis: out.text } : r
          ),
        }));
        updatedRevision = updatedStore.revision;
      }

      taskManager.completeTask(task.id, {
        stage: 'Completed',
        resultSummary: 'Reference analysis complete',
        targetId: referenceId,
        artifacts: referenceId
          ? [
              {
                id: `ref_${referenceId}`,
                label: title || 'Reference Insight',
                kind: 'reference',
                module: 'references',
                targetId: referenceId,
              },
            ]
          : undefined,
        meta: { storeUpdated: Boolean(referenceId && out.text) },
      });

      res.json({
        summary: out.text,
        sources: out.sources,
        usage: out.usage,
        revision: updatedRevision,
        taskId: task.id,
      });
    } catch (error) {
      if (isTaskCancelledError(error) || isAbortError(error) || taskManager.isCancelled(task.id)) {
        taskManager.cancelTask(task.id, 'Cancelled by user');
        return res.status(499).json({ cancelled: true, error: 'Request cancelled by user.', taskId: task.id });
      }
      const formatted = formatGeminiError(error);
      taskManager.failTask(task.id, formatted.message);
      res.status(formatted.status).json({ error: formatted.message, taskId: task.id });
    }
  });

  // Thumbnail Lab AI Critique & Alternative Hook Overlays (supports multimodal inspection of generated image)
  app.post('/api/gemini/thumbnail-critique', async (req, res) => {
    const {
      thumbnailConceptId,
      title,
      videoTopic,
      mainVisualConcept,
      textOverlay,
      compositionNotes,
      colorAndLightingNotes,
      generatedImageUrl,
      taskId: incomingTaskId,
    } = req.body as {
      thumbnailConceptId?: string;
      title: string;
      videoTopic: string;
      mainVisualConcept: string;
      textOverlay: string;
      compositionNotes: string;
      colorAndLightingNotes: string;
      generatedImageUrl?: string;
      taskId?: string;
    };

    const task = taskManager.createTask({
      id: incomingTaskId,
      type: 'thumbnail_critique',
      title: `Thumbnail Critique: ${title || 'Concept'}`,
      module: 'thumbnails',
      mode: 'task',
      agentRole: 'thumbnail',
      agentName: 'Thumbnail AI',
      stage: 'Inspecting thumbnail layout & contrast',
      steps: [
        {
          id: 'inspect_thumb',
          label: 'Inspecting thumbnail layout & contrast',
          status: 'active',
          weight: 1,
          agentRole: 'thumbnail',
          agentName: 'Thumbnail AI',
        },
        {
          id: 'evaluate_ctr',
          label: 'Evaluating mobile readability & curiosity gap',
          status: 'pending',
          weight: 3,
          agentRole: 'thumbnail',
          agentName: 'Thumbnail AI',
        },
        {
          id: 'save_critique',
          label: 'Saving thumbnail critique',
          status: 'pending',
          weight: 1,
          agentRole: 'thumbnail',
          agentName: 'Thumbnail AI',
        },
      ],
      targetId: thumbnailConceptId,
    });

    const abortSignal = taskManager.getAbortSignal(task.id);

    try {
      taskManager.throwIfCancelled(task.id);
      const prompt = `Critique this CuriousPsychty YouTube thumbnail concept${generatedImageUrl ? ' (inspecting the attached rendered thumbnail artwork)' : ''} for mobile readability, curiosity gap, emotional clarity, and minimalist black-and-white visual hierarchy. Then propose 3 concise Taglish/English text-overlay alternatives (max 4 words each) and 2 concrete visual refinement prompts.\n\nConcept Title: ${title}\nVideo Topic: ${videoTopic}\nCurrent Text Overlay: ${textOverlay}\nMain Visual Concept: ${mainVisualConcept}\nComposition Notes: ${compositionNotes}\nLighting Notes: ${colorAndLightingNotes}`;

      taskManager.advanceStep(task.id, 'inspect_thumb', 'evaluate_ctr', {
        stage: 'Evaluating mobile readability & curiosity gap',
      });

      const out = await runWithTaskPulse(task.id, 88, () =>
        runAnalysisAgent({
          task: 'thumbnail-critique',
          prompt,
          systemInstruction:
            'You are a minimalist YouTube creative director specializing in high-contrast psychological video essay thumbnails.',
          imageUrls: generatedImageUrl ? [generatedImageUrl] : undefined,
          abortSignal,
        })
      );

      taskManager.throwIfCancelled(task.id);

      let updatedRevision: number | undefined;
      if (thumbnailConceptId && out.text) {
        taskManager.advanceStep(task.id, 'evaluate_ctr', 'save_critique', {
          stage: 'Saving thumbnail critique',
        });
        const updatedStore = commitStoreUpdate((curr) => ({
          ...curr,
          thumbnailConcepts: curr.thumbnailConcepts.map((c) =>
            c.id === thumbnailConceptId
              ? { ...c, aiCritique: out.text, updatedAt: new Date().toISOString() }
              : c
          ),
        }));
        updatedRevision = updatedStore.revision;
      }

      taskManager.completeTask(task.id, {
        stage: 'Completed',
        resultSummary: 'Thumbnail critique complete',
        targetId: thumbnailConceptId,
        meta: { storeUpdated: Boolean(thumbnailConceptId && out.text) },
      });

      res.json({ critique: out.text, usage: out.usage, revision: updatedRevision, taskId: task.id });
    } catch (error) {
      if (isTaskCancelledError(error) || isAbortError(error) || taskManager.isCancelled(task.id)) {
        taskManager.cancelTask(task.id, 'Cancelled by user');
        return res.status(499).json({ cancelled: true, error: 'Request cancelled by user.', taskId: task.id });
      }
      const formatted = formatGeminiError(error);
      taskManager.failTask(task.id, formatted.message);
      res.status(formatted.status).json({ error: formatted.message, taskId: task.id });
    }
  });

  // Analytics AI Insight (strictly grounded in real fetched metrics)
  app.post('/api/gemini/analytics-insight', async (req, res) => {
    const { channelOverview, analyticsReport, taskId: incomingTaskId } = req.body as {
      channelOverview?: unknown;
      analyticsReport?: unknown;
      taskId?: string;
    };

    if (!channelOverview && !analyticsReport) {
      return res.status(400).json({ error: 'Real YouTube metrics are required before generating insights.' });
    }

    const task = taskManager.createTask({
      id: incomingTaskId,
      type: 'analytics_insight',
      title: 'Channel Analytics AI Insight',
      module: 'analytics',
      mode: 'task',
      agentRole: 'analytics',
      agentName: 'YouTube Analytics AI',
      stage: 'Inspecting real YouTube channel metrics',
      steps: [
        {
          id: 'inspect_metrics',
          label: 'Inspecting real YouTube channel metrics',
          status: 'active',
          weight: 1,
          agentRole: 'analytics',
          agentName: 'YouTube Analytics AI',
        },
        {
          id: 'analyze_patterns',
          label: 'Evaluating growth trends & content experiments',
          status: 'pending',
          weight: 3,
          agentRole: 'analytics',
          agentName: 'YouTube Analytics AI',
        },
        {
          id: 'finalize',
          label: 'Preparing channel insight report',
          status: 'pending',
          weight: 1,
          agentRole: 'analytics',
          agentName: 'YouTube Analytics AI',
        },
      ],
    });

    const abortSignal = taskManager.getAbortSignal(task.id);

    try {
      taskManager.throwIfCancelled(task.id);
      taskManager.advanceStep(task.id, 'inspect_metrics', 'analyze_patterns', {
        stage: 'Evaluating growth trends & content experiments',
      });

      const out = await runWithTaskPulse(task.id, 88, () =>
        runAnalysisAgent({
          task: 'analytics-insight',
          prompt: `Analyze ONLY the real YouTube metrics provided below for CuriousPsychty. Do NOT invent any missing numbers or assume unavailable Studio metrics (such as Impressions or CTR if null). Highlight concrete patterns and 3 next content experiments.\n\nMetrics JSON:\n${JSON.stringify({ channelOverview, analyticsReport }).slice(0, 12000)}`,
          systemInstruction:
            'You are a strictly factual YouTube channel strategist. Never hallucinate or extrapolate missing metrics.',
          abortSignal,
        })
      );

      taskManager.throwIfCancelled(task.id);
      taskManager.completeTask(task.id, {
        stage: 'Completed',
        resultSummary: 'Channel analytics insight ready',
      });

      res.json({ insight: out.text, usage: out.usage, taskId: task.id });
    } catch (error) {
      if (isTaskCancelledError(error) || isAbortError(error) || taskManager.isCancelled(task.id)) {
        taskManager.cancelTask(task.id, 'Cancelled by user');
        return res.status(499).json({ cancelled: true, error: 'Request cancelled by user.', taskId: task.id });
      }
      const formatted = formatGeminiError(error);
      taskManager.failTask(task.id, formatted.message);
      res.status(formatted.status).json({ error: formatted.message, taskId: task.id });
    }
  });

  // Individual Video Analytics Workspace AI Assistant (Free-tier Gemini + Reference Library + Retention + Saved Notes)
  app.post('/api/gemini/video-assistant', async (req, res) => {
    const {
      video,
      videoAnalytics,
      channelOverview,
      compareVideo,
      messages,
      selectedReferenceIds,
      projectId,
      conversationId,
      clientUserMsgId,
      assistantMsgId,
      taskId: incomingTaskId,
    } = req.body as {
      video?: Record<string, unknown> & { id?: string; title?: string; description?: string };
      videoAnalytics?: unknown;
      channelOverview?: unknown;
      compareVideo?: (Record<string, unknown> & { id?: string; title?: string }) | null;
      messages?: Array<{ role: 'user' | 'assistant'; content: string }>;
      selectedReferenceIds?: string[];
      projectId?: string;
      conversationId?: string;
      clientUserMsgId?: string;
      assistantMsgId?: string;
      taskId?: string;
    };

    if (!video || !video.id) {
      return res.status(400).json({ error: 'Selected video metadata is required.' });
    }
    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: 'Messages array is required.' });
    }

    const task = taskManager.createTask({
      id: incomingTaskId,
      type: 'video_assistant',
      title: `Video AI: ${String(video.title || video.id).slice(0, 42)}`,
      module: 'analytics',
      mode: 'chat',
      agentRole: 'analytics',
      agentName: 'YouTube Analytics AI',
      stage: 'YouTube Analytics AI is responding...',
      targetId: String(video.id),
    });

    const abortSignal = taskManager.getAbortSignal(task.id);

    try {
      const studio = readStudioStore();
      taskManager.throwIfCancelled(task.id);
      const linkedProject =
        (projectId ? studio.projects.find((p) => p.id === projectId) : undefined) ||
        studio.projects.find((p) => p.youtubeVideoId === video.id);

      const lastQuestion = [...messages].reverse().find((m) => m.role === 'user')?.content || '';

      if (conversationId && clientUserMsgId && lastQuestion) {
        commitStoreUpdate((curr) => ({
          ...curr,
          conversations: curr.conversations.map((c) => {
            if (c.id !== conversationId) return c;
            if (c.messages.some((m) => m.id === clientUserMsgId)) return c;
            const userMsg: ChatMessage = {
              id: clientUserMsgId,
              role: 'user',
              content: lastQuestion,
              createdAt: new Date().toISOString(),
            };
            return {
              ...c,
              updatedAt: new Date().toISOString(),
              messages: [...c.messages, userMsg],
            };
          }),
        }));
      }

      taskManager.recordStreamProgress(task.id, 1, {
        base: 16,
        ceiling: 90,
        stage: 'YouTube Analytics AI is responding...',
        estimated: true,
      });

      const allowSharing = studio.settings.privacyPrefs?.allowReferenceSharingAcrossAssistants !== false;
      const retrievalMode = studio.settings.contextRetrievalMode || 'focused';
      const { contextText, usedReferenceIds } =
        allowSharing || (selectedReferenceIds && selectedReferenceIds.length > 0)
          ? buildReferenceContextBlock(studio.references, {
              selectedReferenceIds,
              projectId: linkedProject?.id,
              query: `${video.title || ''} ${video.description || ''} ${lastQuestion}`,
              maxRefs: retrievalMode === 'project_wide' ? 8 : 5,
              strictSelectedOnly: !allowSharing || retrievalMode === 'manual_only',
              prioritizeSelected: studio.settings.referencePriority !== false,
            })
          : { contextText: '', usedReferenceIds: [] };

      const savedNotes = studio.notes
        .filter(
          (n) =>
            n.youtubeVideoId === video.id ||
            (linkedProject && n.projectId === linkedProject.id) ||
            n.content.includes(String(video.id))
        )
        .map((n) => ({
          title: n.title,
          content: n.content,
          createdAt: n.createdAt,
        }));

      const out = await runWithTaskPulse(task.id, 90, () =>
        runVideoAnalyticsAssistant({
          messages,
          video,
          videoAnalytics,
          channelOverview,
          compareVideo,
          savedNotes,
          referenceContextText: contextText,
          settingsInstruction: buildSettingsInstructionSuffix(studio.settings),
          abortSignal,
          onStreamChunk: (chunkIdx) => {
            taskManager.recordStreamProgress(task.id, chunkIdx, {
              base: 22,
              ceiling: 92,
              stage: 'YouTube Analytics AI is responding...',
              estimated: true,
            });
          },
        })
      );

      taskManager.throwIfCancelled(task.id);

      let updatedRevision: number | undefined;
      if (conversationId) {
        const finalAssistantId = assistantMsgId || `vmsg_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
        const updatedStore = commitStoreUpdate((curr) => ({
          ...curr,
          conversations: curr.conversations.map((c) => {
            if (c.id !== conversationId) return c;
            if (c.messages.some((m) => m.id === finalAssistantId)) return c;
            const assistantMsg: ChatMessage = {
              id: finalAssistantId,
              role: 'assistant',
              content: out.text,
              createdAt: new Date().toISOString(),
              referencedIds: usedReferenceIds,
              usage: out.usage,
            };
            return {
              ...c,
              updatedAt: new Date().toISOString(),
              messages: [...c.messages, assistantMsg],
            };
          }),
        }));
        updatedRevision = updatedStore.revision;
      }

      taskManager.completeTask(task.id, {
        stage: 'Completed',
        resultSummary: 'Video analysis response ready',
        targetId: String(video.id),
        meta: { storeUpdated: Boolean(conversationId) },
      });

      res.json({
        text: out.text,
        usage: out.usage,
        referencedIds: usedReferenceIds,
        revision: updatedRevision,
        taskId: task.id,
      });
    } catch (error) {
      if (isTaskCancelledError(error) || isAbortError(error) || taskManager.isCancelled(task.id)) {
        taskManager.cancelTask(task.id, 'Cancelled by user');
        return res.status(499).json({ cancelled: true, error: 'Request cancelled by user.', taskId: task.id });
      }
      const formatted = formatGeminiError(error);
      taskManager.failTask(task.id, formatted.message);
      res.status(formatted.status).json({ error: formatted.message, taskId: task.id });
    }
  });

  // YouTube Data API v3 proxy (strictly real data or explicit unavailable status)
  app.get('/api/youtube/channel', async (req, res) => {
    const ytCred = resolveYouTubeCredential();
    const apiKey = ytCred.apiKey;
    const authCtx = await resolveEffectiveYouTubeBearer(req);
    const bearerToken = authCtx.bearerToken;

    if (!apiKey && !bearerToken) {
      return res.json({
        connected: false,
        source: 'Unavailable',
        videos: [],
        unavailableReason:
          'YouTube Data API v3 is not connected. Configure YOUTUBE_API_KEY on the server or authenticate with OAuth to load live channel and video metrics.',
      });
    }

    try {
      const handle = typeof req.query.handle === 'string' ? req.query.handle.trim() : '';
      const channelId = typeof req.query.channelId === 'string' ? req.query.channelId.trim() : '';
      const pageToken = typeof req.query.pageToken === 'string' ? req.query.pageToken.trim() : '';
      const requestedMax = Number(req.query.maxResults || 24);
      const maxResults = Number.isFinite(requestedMax)
        ? Math.min(50, Math.max(1, Math.floor(requestedMax)))
        : 24;

      const params = new URLSearchParams({
        part: 'snippet,statistics,contentDetails',
      });
      if (channelId) {
        params.set('id', channelId);
      } else if (handle) {
        params.set('forHandle', handle.startsWith('@') ? handle : `@${handle}`);
      } else if (bearerToken) {
        params.set('mine', 'true');
      } else {
        return res.status(400).json({
          connected: false,
          source: 'Unavailable',
          videos: [],
          unavailableReason: 'Provide a YouTube Channel Handle (e.g. @CuriousPsychty) or Channel ID.',
        });
      }

      let useBearer = Boolean(bearerToken);
      const buildAuthParamsAndHeaders = (baseParams: URLSearchParams, forceApiKey = false) => {
        const p = new URLSearchParams(baseParams);
        const h: Record<string, string> = {};
        if (!forceApiKey && useBearer && bearerToken) {
          h.Authorization = `Bearer ${bearerToken}`;
        } else if (apiKey) {
          p.set('key', apiKey);
        }
        return { p, h };
      };

      const fetchYouTubeDataWithFallback = async (
        endpoint: string,
        baseParams: URLSearchParams,
        allowApiKeyFallback: boolean
      ) => {
        const primary = buildAuthParamsAndHeaders(baseParams, false);
        const primaryResp = await fetch(`${endpoint}?${primary.p.toString()}`, {
          headers: primary.h,
        });
        if (!primaryResp.ok && useBearer && apiKey && allowApiKeyFallback) {
          // OAuth token may lack YouTube Data API scope or be from a project without Data API v3 enabled;
          // fall back cleanly to the configured server YOUTUBE_API_KEY so public channel & video data still loads.
          const fallback = buildAuthParamsAndHeaders(baseParams, true);
          const fallbackResp = await fetch(`${endpoint}?${fallback.p.toString()}`, {
            headers: fallback.h,
          });
          if (fallbackResp.ok) {
            useBearer = false;
            return fallbackResp;
          }
        }
        return primaryResp;
      };

      const headers: Record<string, string> = {};
      if (useBearer && bearerToken) {
        headers.Authorization = `Bearer ${bearerToken}`;
      }

      const channelResp = await fetchYouTubeDataWithFallback(
        'https://www.googleapis.com/youtube/v3/channels',
        params,
        Boolean(channelId || handle)
      );

      if (!channelResp.ok) {
        const errPayload = await channelResp.text();
        return res.json({
          connected: false,
          source: 'Unavailable',
          videos: [],
          unavailableReason: formatYouTubeAuthError(channelResp.status, errPayload, apiKey),
        });
      }

      let channelData = (await channelResp.json()) as {
        items?: Array<{
          id: string;
          snippet?: {
            title?: string;
            customUrl?: string;
            thumbnails?: {
              high?: { url?: string };
              medium?: { url?: string };
              default?: { url?: string };
            };
          };
          statistics?: {
            viewCount?: string;
            subscriberCount?: string;
            hiddenSubscriberCount?: boolean;
            videoCount?: string;
          };
          contentDetails?: { relatedPlaylists?: { uploads?: string } };
        }>;
      };

      // If authenticated via OAuth and handle lookup returned no items, fall back to the authorized user's own channel
      let resolvedViaMine = !channelId && !handle && Boolean(bearerToken);
      if ((!channelData.items || channelData.items.length === 0) && bearerToken && !channelId) {
        const mineParams = new URLSearchParams({
          part: 'snippet,statistics,contentDetails',
          mine: 'true',
        });
        const mineResp = await fetch(`https://www.googleapis.com/youtube/v3/channels?${mineParams.toString()}`, {
          headers,
        });
        if (mineResp.ok) {
          channelData = (await mineResp.json()) as typeof channelData;
          resolvedViaMine = true;
        }
      }

      const item = channelData.items?.[0];
      if (!item) {
        return res.json({
          connected: true,
          source: 'YouTube Data API v3',
          videos: [],
          unavailableReason: 'No YouTube channel matched that handle or ID.',
        });
      }

      if (resolvedViaMine && item.snippet?.title && authCtx.sessionAuthenticated) {
        updateOAuthSessionChannelTitle(
          parseSessionCookie(req),
          item.snippet.title,
          item.id,
          item.snippet.customUrl
        );
      }

      const uploadsPlaylistId = item.contentDetails?.relatedPlaylists?.uploads;
      let videos: Array<Record<string, unknown>> = [];
      let nextPageToken: string | null = null;
      let totalVideoResults: number | null = null;

      if (uploadsPlaylistId) {
        const playlistParams = new URLSearchParams({
          part: 'snippet,contentDetails',
          playlistId: uploadsPlaylistId,
          maxResults: String(maxResults),
        });
        if (pageToken) {
          playlistParams.set('pageToken', pageToken);
        }

        const plResp = await fetchYouTubeDataWithFallback(
          'https://www.googleapis.com/youtube/v3/playlistItems',
          playlistParams,
          true
        );
        if (plResp.ok) {
          const plData = (await plResp.json()) as {
            nextPageToken?: string;
            pageInfo?: { totalResults?: number };
            items?: Array<{ contentDetails?: { videoId?: string } }>;
          };
          nextPageToken = plData.nextPageToken ?? null;
          totalVideoResults =
            typeof plData.pageInfo?.totalResults === 'number' ? plData.pageInfo.totalResults : null;
          const videoIds = (plData.items ?? [])
            .map((v) => v.contentDetails?.videoId)
            .filter((id): id is string => Boolean(id));

          if (videoIds.length > 0) {
            const vidParams = new URLSearchParams({
              part: 'snippet,statistics,contentDetails,status',
              id: videoIds.join(','),
            });
            const vidResp = await fetchYouTubeDataWithFallback(
              'https://www.googleapis.com/youtube/v3/videos',
              vidParams,
              true
            );
            if (vidResp.ok) {
              const vidData = (await vidResp.json()) as {
                items?: Array<{
                  id: string;
                  snippet?: {
                    title?: string;
                    description?: string;
                    tags?: string[];
                    publishedAt?: string;
                    thumbnails?: {
                      high?: { url?: string };
                      medium?: { url?: string };
                      default?: { url?: string };
                    };
                  };
                  statistics?: {
                    viewCount?: string;
                    likeCount?: string;
                    commentCount?: string;
                  };
                  contentDetails?: { duration?: string };
                  status?: { privacyStatus?: string };
                }>;
              };
              videos = (vidData.items ?? []).map((v) => ({
                id: v.id,
                title: v.snippet?.title ?? 'Untitled Video',
                publishedAt: v.snippet?.publishedAt ?? '',
                thumbnailUrl:
                  v.snippet?.thumbnails?.high?.url ||
                  v.snippet?.thumbnails?.medium?.url ||
                  v.snippet?.thumbnails?.default?.url,
                description: v.snippet?.description ?? '',
                tags: (v.snippet?.tags ?? []).slice(0, 12),
                privacyStatus: v.status?.privacyStatus ?? 'public',
                watchUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(v.id)}`,
                viewCount: v.statistics?.viewCount !== undefined ? Number(v.statistics.viewCount) : null,
                likeCount: v.statistics?.likeCount !== undefined ? Number(v.statistics.likeCount) : null,
                commentCount: v.statistics?.commentCount !== undefined ? Number(v.statistics.commentCount) : null,
                duration: v.contentDetails?.duration,
              }));
            }
          }
        }
      }

      res.json({
        connected: true,
        source: 'YouTube Data API v3',
        channelId: item.id,
        title: item.snippet?.title,
        handle: item.snippet?.customUrl,
        avatarUrl:
          item.snippet?.thumbnails?.high?.url ||
          item.snippet?.thumbnails?.medium?.url ||
          item.snippet?.thumbnails?.default?.url,
        subscriberCount: item.statistics?.hiddenSubscriberCount
          ? null
          : item.statistics?.subscriberCount !== undefined
          ? Number(item.statistics.subscriberCount)
          : null,
        hiddenSubscriberCount: Boolean(item.statistics?.hiddenSubscriberCount),
        viewCount: item.statistics?.viewCount !== undefined ? Number(item.statistics.viewCount) : null,
        videoCount: item.statistics?.videoCount !== undefined ? Number(item.statistics.videoCount) : null,
        videos,
        nextPageToken,
        totalVideoResults,
      });
    } catch (error) {
      res.status(502).json({
        connected: false,
        source: 'Unavailable',
        videos: [],
        unavailableReason: (error as Error).message,
      });
    }
  });

  // YouTube Video Metadata Lookup for Reference Library
  app.get('/api/youtube/video', async (req, res) => {
    const ytCred = resolveYouTubeCredential();
    const apiKey = ytCred.apiKey;
    const authCtx = await resolveEffectiveYouTubeBearer(req);
    const bearerToken = authCtx.bearerToken;

    if (!apiKey && !bearerToken) {
      return res.status(503).json({
        error: 'YouTube Data API v3 is not connected on the server.',
      });
    }

    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    const videoId = extractYouTubeVideoId(rawUrl);
    if (!videoId) {
      return res.status(400).json({ error: 'Enter a valid YouTube video URL or 11-character video ID.' });
    }

    try {
      const params = new URLSearchParams({
        part: 'snippet,statistics,contentDetails',
        id: videoId,
      });
      if (!bearerToken && apiKey) {
        params.set('key', apiKey);
      }
      const headers: Record<string, string> = {};
      if (bearerToken) {
        headers.Authorization = `Bearer ${bearerToken}`;
      }

      let resp = await fetch(`https://www.googleapis.com/youtube/v3/videos?${params.toString()}`, { headers });
      if (!resp.ok && bearerToken && apiKey) {
        const keyParams = new URLSearchParams({
          part: 'snippet,statistics,contentDetails',
          id: videoId,
          key: apiKey,
        });
        const fallbackResp = await fetch(`https://www.googleapis.com/youtube/v3/videos?${keyParams.toString()}`);
        if (fallbackResp.ok) {
          resp = fallbackResp;
        }
      }
      if (!resp.ok) {
        const errPayload = await resp.text();
        return res.status(resp.status).json({
          error: formatYouTubeAuthError(resp.status, errPayload, apiKey),
        });
      }

      const data = (await resp.json()) as {
        items?: Array<{
          id: string;
          snippet?: {
            title?: string;
            channelTitle?: string;
            description?: string;
            tags?: string[];
            thumbnails?: { maxres?: { url?: string }; high?: { url?: string }; medium?: { url?: string } };
          };
        }>;
      };
      const item = data.items?.[0];
      if (!item) {
        return res.status(404).json({ error: 'No public YouTube video found for that URL or ID.' });
      }

      res.json({
        id: item.id,
        title: item.snippet?.title || '',
        creator: item.snippet?.channelTitle || '',
        description: (item.snippet?.description || '').slice(0, 600),
        thumbnailUrl:
          item.snippet?.thumbnails?.maxres?.url ||
          item.snippet?.thumbnails?.high?.url ||
          item.snippet?.thumbnails?.medium?.url ||
          '',
        tags: (item.snippet?.tags || []).slice(0, 6),
      });
    } catch (error) {
      res.status(502).json({ error: (error as Error).message });
    }
  });

  // YouTube Analytics API v2 proxy (uses persistent HttpOnly OAuth session cookie with auto-refresh)
  app.get('/api/youtube/analytics', async (req, res) => {
    const startDate =
      typeof req.query.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.startDate)
        ? req.query.startDate
        : new Date(Date.now() - 28 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const endDate =
      typeof req.query.endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.endDate)
        ? req.query.endDate
        : new Date().toISOString().slice(0, 10);
    const videoId = typeof req.query.videoId === 'string' ? req.query.videoId.trim() : '';

    const authCtx = await resolveEffectiveYouTubeBearer(req);
    const bearerToken = authCtx.bearerToken;

    const studioOnlyMetrics = [
      'Impressions (Studio / YouTube Reporting Bulk Export only — not exposed in standard Analytics API v2)',
      'Click-Through Rate / CTR (Studio / YouTube Reporting Bulk Export only)',
    ];

    const emptyRetention: AudienceRetentionReport | undefined = videoId
      ? {
          available: false,
          points: [],
          highlights: [],
          unavailableReason:
            'Audience retention requires an authorized YouTube Analytics OAuth 2.0 session with yt-analytics.readonly scope.',
        }
      : undefined;

    if (!bearerToken) {
      return res.json({
        connected: false,
        source: 'Unavailable',
        videoId: videoId || null,
        dateRange: { startDate, endDate },
        totals: {
          views: null,
          estimatedMinutesWatched: null,
          averageViewDuration: null,
          averageViewPercentage: null,
          subscribersGained: null,
          subscribersLost: null,
          likes: null,
          comments: null,
          shares: null,
          impressions: null,
          clickThroughRate: null,
        },
        dailyRows: [],
        trafficSources: [],
        audienceRetention: emptyRetention,
        unavailableMetrics: [
          'All private YouTube Analytics API v2 metrics (Watch Time, Average View Duration, Average Percentage Viewed, Subscribers Gained/Lost, Shares, Traffic Sources, Audience Retention Curve)',
          ...studioOnlyMetrics,
        ],
        unavailableReason:
          'YouTube Analytics API requires an authorized OAuth 2.0 session with yt-analytics.readonly scope. No fabricated metrics are displayed.',
      });
    }

    const TRAFFIC_SOURCE_LABELS: Record<string, string> = {
      YT_SEARCH: 'YouTube Search',
      RELATED_VIDEO: 'Suggested Videos',
      SUBSCRIBER: 'Browse Features',
      YT_CHANNEL: 'Channel Pages',
      EXT_URL: 'External',
      PLAYLIST: 'Playlists',
      NO_LINK_OTHER: 'Direct or Unknown',
      NOTIFICATION: 'Notifications',
      END_SCREEN: 'End Screens',
      SHORTS: 'Shorts Feed',
    };

    try {
      const params = new URLSearchParams({
        ids: 'channel==MINE',
        startDate,
        endDate,
        dimensions: 'day',
        sort: 'day',
        metrics:
          'views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,subscribersGained,subscribersLost,likes,comments,shares',
      });
      const trafficParams = new URLSearchParams({
        ids: 'channel==MINE',
        startDate,
        endDate,
        dimensions: 'insightTrafficSourceType',
        metrics: 'views,estimatedMinutesWatched',
        sort: '-views',
      });
      if (videoId) {
        params.set('filters', `video==${videoId}`);
        trafficParams.set('filters', `video==${videoId}`);
      }

      const retentionParams = videoId
        ? new URLSearchParams({
            ids: 'channel==MINE',
            startDate,
            endDate,
            dimensions: 'elapsedVideoTimeRatio',
            metrics: 'audienceWatchRatio,relativeRetentionPerformance',
            filters: `video==${videoId}`,
            sort: 'elapsedVideoTimeRatio',
          })
        : null;

      const [analyticsResp, trafficResp, retentionResp] = await Promise.all([
        fetch(`https://youtubeanalytics.googleapis.com/v2/reports?${params.toString()}`, {
          headers: { Authorization: `Bearer ${bearerToken}` },
        }),
        fetch(`https://youtubeanalytics.googleapis.com/v2/reports?${trafficParams.toString()}`, {
          headers: { Authorization: `Bearer ${bearerToken}` },
        }),
        retentionParams
          ? fetch(`https://youtubeanalytics.googleapis.com/v2/reports?${retentionParams.toString()}`, {
              headers: { Authorization: `Bearer ${bearerToken}` },
            })
          : Promise.resolve(null),
      ]);

      if (!analyticsResp.ok) {
        const errText = await analyticsResp.text();
        const formatted = formatYouTubeAnalyticsError(analyticsResp.status, errText);
        return res.json({
          connected: false,
          source: 'Unavailable',
          videoId: videoId || null,
          dateRange: { startDate, endDate },
          totals: {
            views: null,
            estimatedMinutesWatched: null,
            averageViewDuration: null,
            averageViewPercentage: null,
            subscribersGained: null,
            subscribersLost: null,
            likes: null,
            comments: null,
            shares: null,
            impressions: null,
            clickThroughRate: null,
          },
          dailyRows: [],
          trafficSources: [],
          audienceRetention: emptyRetention,
          unavailableMetrics: studioOnlyMetrics,
          unavailableReason: formatted.message,
          ...(formatted.enableApiUrl ? { enableApiUrl: formatted.enableApiUrl } : {}),
        });
      }

      const report = (await analyticsResp.json()) as {
        rows?: Array<Array<string | number>>;
      };
      const rows = report.rows ?? [];
      let views = 0;
      let estimatedMinutesWatched = 0;
      let durationWeighted = 0;
      let percentageWeighted = 0;
      let subscribersGained = 0;
      let subscribersLost = 0;
      let likes = 0;
      let comments = 0;
      let shares = 0;

      const dailyRows = rows.map((r) => {
        const dayViews = Number(r[1] ?? 0);
        const dayWatchMin = Number(r[2] ?? 0);
        const dayAvgDur = Number(r[3] ?? 0);
        const dayAvgPct = Number(r[4] ?? 0);
        const daySubGain = Number(r[5] ?? 0);
        const daySubLoss = Number(r[6] ?? 0);
        const dayLikes = Number(r[7] ?? 0);
        const dayComments = Number(r[8] ?? 0);
        const dayShares = Number(r[9] ?? 0);

        views += dayViews;
        estimatedMinutesWatched += dayWatchMin;
        durationWeighted += dayAvgDur * dayViews;
        percentageWeighted += dayAvgPct * dayViews;
        subscribersGained += daySubGain;
        subscribersLost += daySubLoss;
        likes += dayLikes;
        comments += dayComments;
        shares += dayShares;

        return {
          date: String(r[0]),
          views: dayViews,
          estimatedMinutesWatched: dayWatchMin,
          subscribersGained: daySubGain,
        };
      });

      let trafficSources: Array<{
        sourceType: string;
        label: string;
        views: number;
        estimatedMinutesWatched: number;
        percentage: number;
      }> = [];

      if (trafficResp.ok) {
        const tJson = (await trafficResp.json()) as { rows?: Array<Array<string | number>> };
        const tRows = tJson.rows ?? [];
        const totalTrafficViews = tRows.reduce((sum, r) => sum + Number(r[1] ?? 0), 0);
        if (totalTrafficViews > 0) {
          trafficSources = tRows.slice(0, 6).map((r) => {
            const code = String(r[0] ?? 'OTHER');
            const v = Number(r[1] ?? 0);
            const mins = Number(r[2] ?? 0);
            return {
              sourceType: code,
              label: TRAFFIC_SOURCE_LABELS[code] || code.replace(/_/g, ' '),
              views: v,
              estimatedMinutesWatched: mins,
              percentage: Number(((v / totalTrafficViews) * 100).toFixed(1)),
            };
          });
        }
      }

      let audienceRetention: AudienceRetentionReport | undefined = undefined;
      if (videoId) {
        if (retentionResp && retentionResp.ok) {
          const rJson = (await retentionResp.json()) as { rows?: Array<Array<string | number>> };
          const rawRows = rJson.rows ?? [];
          const points: AudienceRetentionPoint[] = rawRows
            .map((r) => {
              const elapsedRatio = Number(r[0] ?? 0);
              const watchRatio = Number(r[1] ?? 0);
              const relPerf = r[2] !== undefined && r[2] !== null ? Number(r[2]) : null;
              return {
                elapsedRatio,
                elapsedPercent: Math.round(elapsedRatio * 100),
                audienceWatchRatio: watchRatio,
                audienceWatchPercent: Number((watchRatio * 100).toFixed(1)),
                relativeRetentionPerformance: relPerf !== null ? Number(relPerf.toFixed(2)) : null,
              };
            })
            .sort((a, b) => a.elapsedRatio - b.elapsedRatio);

          if (points.length === 0) {
            audienceRetention = {
              available: false,
              points: [],
              highlights: [],
              unavailableReason:
                'YouTube Analytics returned no audience retention curve rows for this video in the selected date range (retention data typically requires sufficient organic views).',
            };
          } else {
            const highlights: AudienceRetentionHighlight[] = [];
            const nonZeroIntro = points.filter((p) => p.elapsedPercent >= 5);
            const pool = nonZeroIntro.length > 3 ? nonZeroIntro : points;

            // Steepest upward jump / peak retention segment
            let bestJumpIdx = -1;
            let bestJumpDelta = -Infinity;
            for (let i = 1; i < pool.length; i++) {
              const delta = pool[i].audienceWatchPercent - pool[i - 1].audienceWatchPercent;
              if (delta > bestJumpDelta) {
                bestJumpDelta = delta;
                bestJumpIdx = i;
              }
            }
            if (bestJumpIdx >= 0 && bestJumpDelta > 0.4) {
              const pt = pool[bestJumpIdx];
              highlights.push({
                type: 'high',
                elapsedPercent: pt.elapsedPercent,
                audienceWatchPercent: pt.audienceWatchPercent,
                deltaPercent: Number(bestJumpDelta.toFixed(1)),
                title: `Rewatch / Peak Hold around ${pt.elapsedPercent}%`,
                detail: `Audience retention rose by +${bestJumpDelta.toFixed(1)}% to ${pt.audienceWatchPercent}% at the ${pt.elapsedPercent}% mark, indicating viewers rewatched or stayed strongly engaged here.`,
              });
            }

            // Highest relative retention vs similar-length videos
            const bestRelative = [...pool]
              .filter((p) => p.relativeRetentionPerformance !== null)
              .sort(
                (a, b) =>
                  (b.relativeRetentionPerformance ?? 0) - (a.relativeRetentionPerformance ?? 0)
              )[0];
            if (bestRelative && (bestRelative.relativeRetentionPerformance ?? 0) >= 1.05) {
              highlights.push({
                type: 'high',
                elapsedPercent: bestRelative.elapsedPercent,
                audienceWatchPercent: bestRelative.audienceWatchPercent,
                deltaPercent: Number(
                  (((bestRelative.relativeRetentionPerformance ?? 1) - 1) * 100).toFixed(1)
                ),
                title: `Outperforms Similar Videos at ${bestRelative.elapsedPercent}%`,
                detail: `Relative retention reached ${bestRelative.relativeRetentionPerformance}x benchmark at ${bestRelative.elapsedPercent}% (${bestRelative.audienceWatchPercent}% watching), outperforming similar-length YouTube videos.`,
              });
            }

            // Steepest drop-off segment
            let worstDropIdx = -1;
            let worstDropDelta = 0;
            for (let i = 1; i < points.length; i++) {
              const delta = points[i].audienceWatchPercent - points[i - 1].audienceWatchPercent;
              if (delta < worstDropDelta) {
                worstDropDelta = delta;
                worstDropIdx = i;
              }
            }
            if (worstDropIdx >= 0 && worstDropDelta < -1) {
              const pt = points[worstDropIdx];
              highlights.push({
                type: 'low',
                elapsedPercent: pt.elapsedPercent,
                audienceWatchPercent: pt.audienceWatchPercent,
                deltaPercent: Number(worstDropDelta.toFixed(1)),
                title: `Steepest Drop-Off near ${pt.elapsedPercent}%`,
                detail: `Viewership fell by ${Math.abs(worstDropDelta).toFixed(1)}% reaching ${pt.audienceWatchPercent}% at ${pt.elapsedPercent}% elapsed — check pacing, intro payoff, or transition clarity there.`,
              });
            }

            // Intro retention check (~10%-15% mark)
            const introCheck = points.find((p) => p.elapsedPercent >= 10 && p.elapsedPercent <= 18);
            if (introCheck && introCheck.audienceWatchPercent < 55) {
              highlights.push({
                type: 'low',
                elapsedPercent: introCheck.elapsedPercent,
                audienceWatchPercent: introCheck.audienceWatchPercent,
                deltaPercent: Number((introCheck.audienceWatchPercent - 100).toFixed(1)),
                title: `Early Intro Exit by ${introCheck.elapsedPercent}%`,
                detail: `Only ${introCheck.audienceWatchPercent}% of viewers remained by the ${introCheck.elapsedPercent}% mark. Tightening the opening hook may lift overall watch time.`,
              });
            }

            audienceRetention = {
              available: true,
              points,
              highlights: highlights.slice(0, 4),
            };
          }
        } else {
          const rErr = retentionResp ? await retentionResp.text() : 'Retention query failed';
          audienceRetention = {
            available: false,
            points: [],
            highlights: [],
            unavailableReason: `YouTube Analytics retention report unavailable: ${rErr.slice(0, 180)}`,
          };
        }
      }

      res.json({
        connected: true,
        source: 'YouTube Analytics API v2',
        videoId: videoId || null,
        dateRange: { startDate, endDate },
        totals: {
          views,
          estimatedMinutesWatched,
          averageViewDuration: views > 0 ? Math.round(durationWeighted / views) : 0,
          averageViewPercentage: views > 0 ? Number((percentageWeighted / views).toFixed(1)) : 0,
          subscribersGained,
          subscribersLost,
          likes,
          comments,
          shares,
          impressions: null,
          clickThroughRate: null,
        },
        dailyRows,
        trafficSources,
        audienceRetention,
        unavailableMetrics: studioOnlyMetrics,
      });
    } catch (error) {
      res.status(502).json({
        connected: false,
        source: 'Unavailable',
        videoId: videoId || null,
        dateRange: { startDate, endDate },
        totals: {
          views: null,
          estimatedMinutesWatched: null,
          averageViewDuration: null,
          averageViewPercentage: null,
          subscribersGained: null,
          subscribersLost: null,
          likes: null,
          comments: null,
          shares: null,
          impressions: null,
          clickThroughRate: null,
        },
        dailyRows: [],
        trafficSources: [],
        audienceRetention: emptyRetention,
        unavailableMetrics: studioOnlyMetrics,
        unavailableReason: (error as Error).message,
      });
    }
  });

  // Ensure unknown /api/* paths always return structured JSON instead of falling through to SPA HTML
  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Serve Web App Manifest with explicit application/manifest+json MIME type
  app.get('/manifest.json', (_req, res) => {
    const manifestPath =
      process.env.NODE_ENV === 'production'
        ? path.resolve(process.cwd(), 'dist', 'manifest.json')
        : path.resolve(process.cwd(), 'public', 'manifest.json');
    if (fs.existsSync(manifestPath)) {
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      return res.sendFile(manifestPath);
    }
    return res.status(404).json({ error: 'Manifest not found.' });
  });

  // Vite dev middleware or production static assets
  if (process.env.NODE_ENV !== 'production') {
    // Self-destruct any previously installed dev service worker so stale Workbox caches
    // never hijack Vite dev module loading with a white screen.
    app.get(['/dev-sw.js', '/sw.js'], (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.send(`
self.addEventListener('install', () => { self.skipWaiting(); });
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    } catch {}
    try { await self.registration.unregister(); } catch {}
    try {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      clients.forEach((client) => client.navigate(client.url));
    } catch {}
  })());
});
`);
    });
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Personal AI Studio running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
