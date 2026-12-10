import crypto from 'crypto';
import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import type {
  EditorChatMessage,
  EditorConsoleEntry,
  EditorCredentialStatus,
  EditorFeedbackStep,
  EditorFileChangeStatus,
  EditorFileContentResponse,
  EditorSessionSnapshot,
  EditorTrackedChange,
  EditorTreeNode,
  EditorWorkingState,
} from '../src/types/editor.ts';
import { DATA_DIR, ensureStorageDirs } from './aiService.ts';

export const PROJECT_ROOT = path.resolve(process.cwd());
const EDITOR_STATE_PATH = path.resolve(DATA_DIR, 'editor-state.json');

const BLOCKED_DIR_NAMES = new Set([
  'node_modules',
  '.git',
  'dist',
  '.next',
  '.cache',
  '.vite',
  'coverage',
]);

const PROTECTED_CORE_FILES = new Set([
  'package.json',
  'tsconfig.json',
  'vite.config.ts',
  'index.html',
  'server.ts',
  'src/App.tsx',
  'src/main.tsx',
]);

const TEXT_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.json',
  '.css',
  '.scss',
  '.html',
  '.md',
  '.txt',
  '.yml',
  '.yaml',
  '.xml',
  '.svg',
  '.sh',
  '.sql',
  '.example',
]);

const MAX_READABLE_BYTES = 512 * 1024;
const MAX_CONSOLE_ENTRIES = 250;
const MAX_TREE_NODES = 1500;

interface PersistedEditorState {
  messages: EditorChatMessage[];
  changes: EditorTrackedChange[];
  consoleLogs: EditorConsoleEntry[];
  lastSavedAt?: string;
}

type StreamListener = (snapshot: EditorSessionSnapshot) => void;
const streamListeners = new Set<StreamListener>();

let buildLockActive = false;

const initialWorkingState = (): EditorWorkingState => ({
  active: false,
  taskTitle: 'Ready',
  currentOperation: 'Idle — ready for development instructions.',
  status: 'idle',
  progress: 0,
  inspectedFiles: [],
  modifiedFiles: [],
  steps: [],
  lastBuildStatus: 'idle',
  previewReady: true,
  previewNonce: 1,
});

let liveWorkingState: EditorWorkingState = initialWorkingState();

function nowClockTime(): string {
  const d = new Date();
  return d.toTimeString().slice(0, 8);
}

export function redactSecrets(input: string): string {
  if (!input) return '';
  let out = input;

  for (const [key, val] of Object.entries(process.env)) {
    if (!val || val.length < 8) continue;
    const isSensitiveKey =
      key === 'president_api_key' ||
      key.startsWith('PRESIDENT_API_') ||
      /secret|token|password|api_key|private|client_secret|bearer/i.test(key);
    if (isSensitiveKey) {
      out = out.split(val).join('[REDACTED]');
    }
  }

  // Defensive token pattern redaction
  out = out.replace(
    /\b(AIza[0-9A-Za-z\-_]{20,}|sk-[A-Za-z0-9\-_]{16,}|ghp_[A-Za-z0-9]{20,}|AQ\.[A-Za-z0-9\-_]{20,})\b/g,
    '[REDACTED]'
  );
  return out;
}

export function getEditorCredentialStatus(): EditorCredentialStatus {
  const rawKey = (process.env.president_api_key || '').trim();
  const presidentKeyConfigured = rawKey.length >= 8;

  const providerName = presidentKeyConfigured ? 'Gemini Developer API' : null;
  const defaultModel = presidentKeyConfigured ? 'gemini-4-hydrogen' : null;

  const statusMessage = presidentKeyConfigured
    ? 'Connected via dedicated "president_api_key" (Gemini Developer API).'
    : 'Configure "president_api_key" in server environment secrets to activate Ryuichi AI code editing.';

  return {
    presidentKeyConfigured,
    providerConfigured: presidentKeyConfigured,
    providerName,
    endpointConfigured: presidentKeyConfigured,
    modelName: defaultModel,
    ready: presidentKeyConfigured,
    statusMessage,
  };
}

function isProtectedSensitivePath(relPosix: string): boolean {
  const lower = relPosix.toLowerCase();
  const base = path.posix.basename(lower);

  if (!relPosix || relPosix === '.') return false;

  // Allow .env.example (placeholders only), block real .env files
  if (base === '.env' || (base.startsWith('.env.') && base !== '.env.example')) {
    return true;
  }
  if (/\.(pem|key|p12|pfx|keystore|jks|der|crt)$/i.test(base)) {
    return true;
  }
  if (
    lower === 'data/oauth-sessions.json' ||
    lower === 'data/users-auth.json' ||
    lower === 'data/studio-store.json' ||
    lower === 'data/studio-store.pre-ecosystem.bak.json' ||
    lower === 'data/editor-state.json' ||
    lower.startsWith('data/editor-snapshots/')
  ) {
    return true;
  }

  const segments = lower.split('/');
  if (segments.some((seg) => BLOCKED_DIR_NAMES.has(seg))) {
    return true;
  }
  return false;
}

export function normalizeRelPath(rawPath: string): string {
  const trimmed = String(rawPath || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!trimmed || trimmed.includes('\0')) {
    throw new Error('Invalid file path.');
  }
  const normalized = path.posix.normalize(trimmed);
  if (normalized === '..' || normalized.startsWith('../') || path.posix.isAbsolute(normalized)) {
    throw new Error('Path traversal outside workspace is forbidden.');
  }
  return normalized === '.' ? '' : normalized;
}

export function resolveSafeProjectPath(
  rawPath: string,
  options: { allowRoot?: boolean } = {}
): { relPath: string; absPath: string } {
  const trimmedRaw = String(rawPath || '').trim();
  if ((!trimmedRaw || trimmedRaw === '.') && options.allowRoot) {
    return { relPath: '', absPath: PROJECT_ROOT };
  }
  const relPath = normalizeRelPath(rawPath);
  if (!relPath && !options.allowRoot) {
    throw new Error('A workspace relative file path is required.');
  }
  if (relPath && isProtectedSensitivePath(relPath)) {
    throw new Error(`Access denied for protected path "${relPath}".`);
  }

  const absPath = path.resolve(PROJECT_ROOT, relPath || '.');
  if (absPath !== PROJECT_ROOT && !absPath.startsWith(PROJECT_ROOT + path.sep)) {
    throw new Error('Resolved path escapes project workspace.');
  }

  // Verify realpath confinement when path or nearest existing ancestor exists
  let probe = absPath;
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }
  if (fs.existsSync(probe)) {
    const realProbe = fs.realpathSync(probe);
    const realRoot = fs.realpathSync(PROJECT_ROOT);
    if (realProbe !== realRoot && !realProbe.startsWith(realRoot + path.sep)) {
      throw new Error('Symlink path escapes workspace root.');
    }
  }

  return { relPath, absPath };
}

function detectLanguage(relPath: string): string {
  const ext = path.extname(relPath).toLowerCase();
  switch (ext) {
    case '.tsx':
      return 'tsx';
    case '.ts':
      return 'typescript';
    case '.jsx':
      return 'jsx';
    case '.js':
    case '.mjs':
    case '.cjs':
      return 'javascript';
    case '.json':
      return 'json';
    case '.css':
    case '.scss':
      return 'css';
    case '.html':
      return 'html';
    case '.md':
      return 'markdown';
    case '.svg':
    case '.xml':
      return 'xml';
    default:
      return 'text';
  }
}

function readPersistedState(): PersistedEditorState {
  ensureStorageDirs();
  if (!fs.existsSync(EDITOR_STATE_PATH)) {
    const seeded: PersistedEditorState = {
      messages: [],
      changes: [],
      consoleLogs: [
        {
          id: `clog_${Date.now().toString(36)}`,
          timestamp: nowClockTime(),
          level: 'info',
          source: 'editor',
          message: 'Editor President AI workspace initialized on live project files.',
        },
      ],
    };
    writePersistedState(seeded);
    return seeded;
  }
  try {
    const raw = fs.readFileSync(EDITOR_STATE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedEditorState>;
    return {
      messages: Array.isArray(parsed.messages) ? parsed.messages.slice(-80) : [],
      changes: Array.isArray(parsed.changes) ? parsed.changes.slice(-100) : [],
      consoleLogs: Array.isArray(parsed.consoleLogs)
        ? parsed.consoleLogs.slice(-MAX_CONSOLE_ENTRIES)
        : [],
      lastSavedAt: typeof parsed.lastSavedAt === 'string' ? parsed.lastSavedAt : undefined,
    };
  } catch {
    return { messages: [], changes: [], consoleLogs: [] };
  }
}

function writePersistedState(state: PersistedEditorState): void {
  ensureStorageDirs();
  const payload: PersistedEditorState = {
    messages: state.messages.slice(-80),
    changes: state.changes.slice(-100),
    consoleLogs: state.consoleLogs.slice(-MAX_CONSOLE_ENTRIES),
    lastSavedAt: state.lastSavedAt,
  };
  const tmpPath = `${EDITOR_STATE_PATH}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
  fs.renameSync(tmpPath, EDITOR_STATE_PATH);
}

function notifyListeners(): void {
  const snapshot = getEditorSessionSnapshot();
  for (const listener of streamListeners) {
    try {
      listener(snapshot);
    } catch {
      // Ignore closed subscriber callbacks
    }
  }
}

export function subscribeEditorStream(listener: StreamListener): () => void {
  streamListeners.add(listener);
  return () => {
    streamListeners.delete(listener);
  };
}

export function getEditorSessionSnapshot(): EditorSessionSnapshot {
  const persisted = readPersistedState();
  return {
    credentialStatus: getEditorCredentialStatus(),
    workingState: liveWorkingState,
    changes: persisted.changes,
    consoleLogs: persisted.consoleLogs,
    messages: persisted.messages,
    lastSavedAt: persisted.lastSavedAt,
  };
}

/**
 * Restores a user's sanitized cloud President AI Editor history into the working session.
 * Never alters API keys, .env files, or server-side credential status.
 */
export function restoreEditorSessionHistory(input: {
  messages?: EditorChatMessage[];
  changes?: EditorTrackedChange[];
  lastSavedAt?: string;
  mode?: 'merge' | 'replace';
}): EditorSessionSnapshot {
  const current = readPersistedState();
  const mode = input.mode === 'replace' ? 'replace' : 'merge';

  const sanitizeMessage = (m: EditorChatMessage): EditorChatMessage => ({
    ...m,
    id: String(m.id || `msg_${Date.now().toString(36)}`).slice(0, 128),
    role: m.role === 'user' ? 'user' : 'assistant',
    content: redactSecrets(String(m.content || '')).slice(0, 60_000),
    createdAt: typeof m.createdAt === 'string' && m.createdAt ? m.createdAt : new Date().toISOString(),
  });

  const sanitizeChange = (c: EditorTrackedChange): EditorTrackedChange => ({
    ...c,
    id: String(c.id || `chg_${Date.now().toString(36)}`).slice(0, 128),
    path: String(c.path || '').slice(0, 260),
    status: c.status === 'added' || c.status === 'deleted' ? c.status : 'modified',
    actor: c.actor === 'user' ? 'user' : 'ryuichi',
    summary: redactSecrets(String(c.summary || '')).slice(0, 500),
    timestamp: typeof c.timestamp === 'string' && c.timestamp ? c.timestamp : new Date().toISOString(),
    previousContent:
      typeof c.previousContent === 'string'
        ? redactSecrets(c.previousContent).slice(0, 48_000)
        : undefined,
    newContent:
      typeof c.newContent === 'string'
        ? redactSecrets(c.newContent).slice(0, 48_000)
        : undefined,
    rolledBack: Boolean(c.rolledBack),
  });

  const incomingMessages = Array.isArray(input.messages)
    ? input.messages.filter((m) => m && typeof m === 'object' && m.id).map(sanitizeMessage)
    : [];
  const incomingChanges = Array.isArray(input.changes)
    ? input.changes.filter((c) => c && typeof c === 'object' && c.id).map(sanitizeChange)
    : [];

  let nextMessages: EditorChatMessage[];
  let nextChanges: EditorTrackedChange[];

  if (mode === 'replace') {
    nextMessages = incomingMessages.slice(-80);
    nextChanges = incomingChanges.slice(-100);
  } else {
    const msgMap = new Map<string, EditorChatMessage>();
    for (const m of incomingMessages) msgMap.set(m.id, m);
    for (const m of current.messages) {
      if (!msgMap.has(m.id)) msgMap.set(m.id, m);
    }
    nextMessages = Array.from(msgMap.values())
      .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''))
      .slice(-80);

    const chgMap = new Map<string, EditorTrackedChange>();
    for (const c of incomingChanges) chgMap.set(c.id, c);
    for (const c of current.changes) {
      if (!chgMap.has(c.id)) chgMap.set(c.id, c);
    }
    nextChanges = Array.from(chgMap.values())
      .sort((a, b) => (a.timestamp || '').localeCompare(b.timestamp || ''))
      .slice(-100);
  }

  writePersistedState({
    messages: nextMessages,
    changes: nextChanges,
    consoleLogs: current.consoleLogs,
    lastSavedAt:
      typeof input.lastSavedAt === 'string' && input.lastSavedAt
        ? input.lastSavedAt
        : current.lastSavedAt || new Date().toISOString(),
  });
  notifyListeners();
  return getEditorSessionSnapshot();
}

export function appendConsoleLog(
  level: EditorConsoleEntry['level'],
  source: EditorConsoleEntry['source'],
  message: string
): EditorConsoleEntry {
  const clean = redactSecrets(String(message || '').trim());
  const entry: EditorConsoleEntry = {
    id: `clog_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
    timestamp: nowClockTime(),
    level,
    source,
    message: clean || '(empty output)',
  };
  const state = readPersistedState();
  state.consoleLogs = [...state.consoleLogs, entry].slice(-MAX_CONSOLE_ENTRIES);
  writePersistedState(state);
  notifyListeners();
  return entry;
}

export function clearConsoleLogs(): EditorSessionSnapshot {
  const state = readPersistedState();
  state.consoleLogs = [
    {
      id: `clog_${Date.now().toString(36)}`,
      timestamp: nowClockTime(),
      level: 'info',
      source: 'editor',
      message: 'Console cleared.',
    },
  ];
  writePersistedState(state);
  notifyListeners();
  return getEditorSessionSnapshot();
}

export function appendEditorChatMessage(msg: EditorChatMessage): void {
  const state = readPersistedState();
  state.messages = [
    ...state.messages,
    {
      ...msg,
      content: redactSecrets(msg.content),
    },
  ].slice(-80);
  writePersistedState(state);
  notifyListeners();
}

export function clearEditorChatHistory(): EditorSessionSnapshot {
  const state = readPersistedState();
  state.messages = [];
  writePersistedState(state);
  notifyListeners();
  return getEditorSessionSnapshot();
}

export function updateWorkingState(patch: Partial<EditorWorkingState>): EditorWorkingState {
  liveWorkingState = {
    ...liveWorkingState,
    ...patch,
  };
  notifyListeners();
  return liveWorkingState;
}

function getActiveChangeMap(changes: EditorTrackedChange[]): Map<string, EditorFileChangeStatus> {
  const map = new Map<string, EditorFileChangeStatus>();
  for (const ch of changes) {
    if (!ch.rolledBack) {
      map.set(ch.path, ch.status);
    }
  }
  return map;
}

export function buildProjectFileTree(subPath = ''): EditorTreeNode[] {
  const { absPath: startAbs, relPath: startRel } = resolveSafeProjectPath(subPath, {
    allowRoot: true,
  });
  if (!fs.existsSync(startAbs) || !fs.statSync(startAbs).isDirectory()) {
    return [];
  }
  const persisted = readPersistedState();
  const changeMap = getActiveChangeMap(persisted.changes);
  let nodeCount = 0;

  const walk = (dirAbs: string, dirRel: string): EditorTreeNode[] => {
    if (nodeCount >= MAX_TREE_NODES) return [];
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dirAbs, { withFileTypes: true });
    } catch {
      return [];
    }

    entries.sort((a, b) => {
      if (a.isDirectory() && !b.isDirectory()) return -1;
      if (!a.isDirectory() && b.isDirectory()) return 1;
      return a.name.localeCompare(b.name);
    });

    const nodes: EditorTreeNode[] = [];
    for (const entry of entries) {
      if (nodeCount >= MAX_TREE_NODES) break;
      if (entry.isSymbolicLink()) continue;

      const rel = dirRel ? `${dirRel}/${entry.name}` : entry.name;
      if (isProtectedSensitivePath(rel)) continue;
      if (entry.isDirectory() && BLOCKED_DIR_NAMES.has(entry.name)) continue;

      nodeCount++;
      if (entry.isDirectory()) {
        const children = walk(path.join(dirAbs, entry.name), rel);
        // Hide empty data/uploads/generated clutter only if huge; keep normal project dirs visible
        nodes.push({
          name: entry.name,
          path: rel,
          type: 'directory',
          children,
        });
      } else {
        let size = 0;
        try {
          size = fs.statSync(path.join(dirAbs, entry.name)).size;
        } catch {
          size = 0;
        }
        nodes.push({
          name: entry.name,
          path: rel,
          type: 'file',
          size,
          changeStatus: changeMap.get(rel),
        });
      }
    }
    return nodes;
  };

  return walk(startAbs, startRel);
}

export function searchProjectFiles(query: string, limit = 30): Array<{
  path: string;
  name: string;
  matchType: 'filename' | 'content';
  lineNumber?: number;
  preview?: string;
}> {
  const q = query.trim().toLowerCase();
  if (!q) return [];

  const results: Array<{
    path: string;
    name: string;
    matchType: 'filename' | 'content';
    lineNumber?: number;
    preview?: string;
  }> = [];

  const scan = (dirAbs: string, dirRel: string) => {
    if (results.length >= limit) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dirAbs, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (results.length >= limit) break;
      if (entry.isSymbolicLink()) continue;
      const rel = dirRel ? `${dirRel}/${entry.name}` : entry.name;
      if (isProtectedSensitivePath(rel)) continue;
      if (entry.isDirectory()) {
        if (!BLOCKED_DIR_NAMES.has(entry.name) && rel !== 'data') {
          scan(path.join(dirAbs, entry.name), rel);
        }
        continue;
      }

      if (rel.toLowerCase().includes(q)) {
        results.push({ path: rel, name: entry.name, matchType: 'filename' });
        continue;
      }

      const ext = path.extname(entry.name).toLowerCase();
      if (!TEXT_EXTENSIONS.has(ext) && entry.name !== '.env.example') continue;
      try {
        const full = path.join(dirAbs, entry.name);
        const stat = fs.statSync(full);
        if (stat.size > 256 * 1024) continue;
        const content = fs.readFileSync(full, 'utf8');
        const lines = content.split('\n');
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].toLowerCase().includes(q)) {
            results.push({
              path: rel,
              name: entry.name,
              matchType: 'content',
              lineNumber: i + 1,
              preview: redactSecrets(lines[i].trim().slice(0, 140)),
            });
            break;
          }
        }
      } catch {
        // Ignore unreadable binary/transient file
      }
    }
  };

  scan(PROJECT_ROOT, '');
  return results;
}

export function readProjectFile(rawPath: string): EditorFileContentResponse {
  const { relPath, absPath } = resolveSafeProjectPath(rawPath);
  if (!fs.existsSync(absPath)) {
    throw new Error(`File not found: ${relPath}`);
  }
  const stat = fs.statSync(absPath);
  if (!stat.isFile()) {
    throw new Error(`Path is not a file: ${relPath}`);
  }
  if (stat.size > MAX_READABLE_BYTES) {
    throw new Error(`File "${relPath}" exceeds 512 KB viewer limit.`);
  }

  const ext = path.extname(relPath).toLowerCase();
  const isText = TEXT_EXTENSIONS.has(ext) || path.basename(relPath) === '.env.example' || ext === '';
  if (!isText) {
    throw new Error(`Binary file "${relPath}" cannot be edited in text mode.`);
  }

  const content = redactSecrets(fs.readFileSync(absPath, 'utf8'));
  const persisted = readPersistedState();
  const activeChange = [...persisted.changes]
    .reverse()
    .find((c) => c.path === relPath && !c.rolledBack);

  return {
    path: relPath,
    name: path.basename(relPath),
    language: detectLanguage(relPath),
    content,
    size: stat.size,
    updatedAt: stat.mtime.toISOString(),
    changeStatus: activeChange?.status,
    previousContent: activeChange?.previousContent,
  };
}

function recordTrackedChange(entry: Omit<EditorTrackedChange, 'id' | 'timestamp'>): EditorTrackedChange {
  const state = readPersistedState();
  const change: EditorTrackedChange = {
    ...entry,
    id: `chg_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
    timestamp: new Date().toISOString(),
  };
  state.changes = [...state.changes, change].slice(-100);
  writePersistedState(state);
  return change;
}

export function writeProjectFile(params: {
  relPath: string;
  content: string;
  actor: 'ryuichi' | 'user';
  summary?: string;
}): { change: EditorTrackedChange; file: EditorFileContentResponse } {
  const { relPath, absPath } = resolveSafeProjectPath(params.relPath);
  const exists = fs.existsSync(absPath);
  const previousContent = exists && fs.statSync(absPath).isFile() ? fs.readFileSync(absPath, 'utf8') : undefined;

  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  const tmpPath = `${absPath}.editor.tmp.${process.pid}`;
  fs.writeFileSync(tmpPath, params.content, 'utf8');
  fs.renameSync(tmpPath, absPath);

  const status: EditorFileChangeStatus = exists ? 'modified' : 'added';
  const change = recordTrackedChange({
    path: relPath,
    status,
    actor: params.actor,
    summary:
      params.summary ||
      `${status === 'added' ? 'Created' : 'Updated'} ${relPath} (${params.actor === 'ryuichi' ? 'Ryuichi' : 'Creator'})`,
    previousContent,
    newContent: params.content,
  });

  appendConsoleLog(
    'info',
    params.actor === 'ryuichi' ? 'ai' : 'editor',
    `${status === 'added' ? 'Created' : 'Saved'} ${relPath}`
  );
  notifyListeners();

  return {
    change,
    file: readProjectFile(relPath),
  };
}

export function createProjectFile(params: {
  relPath: string;
  content?: string;
  actor: 'ryuichi' | 'user';
  summary?: string;
}): { change: EditorTrackedChange; file: EditorFileContentResponse } {
  const { relPath, absPath } = resolveSafeProjectPath(params.relPath);
  if (fs.existsSync(absPath)) {
    throw new Error(`File "${relPath}" already exists.`);
  }
  return writeProjectFile({
    relPath,
    content: params.content ?? '',
    actor: params.actor,
    summary: params.summary || `Created ${relPath}`,
  });
}

export function deleteProjectFile(params: {
  relPath: string;
  actor: 'ryuichi' | 'user';
  summary?: string;
}): EditorTrackedChange {
  const { relPath, absPath } = resolveSafeProjectPath(params.relPath);
  if (PROTECTED_CORE_FILES.has(relPath)) {
    throw new Error(`Protected core file "${relPath}" cannot be deleted.`);
  }
  if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
    throw new Error(`File not found: ${relPath}`);
  }
  const previousContent = fs.readFileSync(absPath, 'utf8');
  fs.unlinkSync(absPath);

  const change = recordTrackedChange({
    path: relPath,
    status: 'deleted',
    actor: params.actor,
    summary: params.summary || `Deleted ${relPath}`,
    previousContent,
  });

  appendConsoleLog('warn', params.actor === 'ryuichi' ? 'ai' : 'editor', `Deleted ${relPath}`);
  notifyListeners();
  return change;
}

export function rollbackProjectChange(changeId: string): {
  ok: boolean;
  restoredPath?: string;
  error?: string;
} {
  const state = readPersistedState();
  const target = state.changes.find((c) => c.id === changeId);
  if (!target) {
    return { ok: false, error: 'Change record not found.' };
  }
  if (target.rolledBack) {
    return { ok: false, error: 'This change has already been rolled back.' };
  }

  try {
    const { relPath, absPath } = resolveSafeProjectPath(target.path);
    if (target.status === 'added') {
      if (fs.existsSync(absPath)) {
        fs.unlinkSync(absPath);
      }
    } else if (typeof target.previousContent === 'string') {
      fs.mkdirSync(path.dirname(absPath), { recursive: true });
      fs.writeFileSync(absPath, target.previousContent, 'utf8');
    } else {
      return { ok: false, error: `No snapshot content stored for ${relPath}.` };
    }

    state.changes = state.changes.map((c) =>
      c.id === changeId ? { ...c, rolledBack: true } : c
    );
    writePersistedState(state);
    appendConsoleLog('info', 'editor', `Rolled back ${target.status} change on ${target.path}`);
    notifyListeners();
    return { ok: true, restoredPath: target.path };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

export function saveEditorCheckpoint(): EditorSessionSnapshot {
  const state = readPersistedState();
  state.lastSavedAt = new Date().toISOString();
  writePersistedState(state);
  appendConsoleLog('success', 'editor', 'Project changes saved to workspace.');
  notifyListeners();
  return getEditorSessionSnapshot();
}

function runExecFileAsync(
  command: string,
  args: string[],
  timeoutMs = 90000
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      {
        cwd: PROJECT_ROOT,
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        env: {
          ...process.env,
          NO_COLOR: '1',
          FORCE_COLOR: '0',
        },
      },
      (error, stdout, stderr) => {
        const exitCode =
          error && typeof (error as NodeJS.ErrnoException & { code?: unknown }).code === 'number'
            ? Number((error as NodeJS.ErrnoException & { code?: unknown }).code)
            : error
            ? 1
            : 0;
        resolve({
          code: exitCode,
          stdout: redactSecrets(String(stdout || '')),
          stderr: redactSecrets(String(stderr || '')),
        });
      }
    );
  });
}

export async function runProjectBuildCheck(options?: {
  preserveWorkingSteps?: EditorFeedbackStep[];
  taskTitle?: string;
}): Promise<{
  ok: boolean;
  durationMs: number;
  summary: string;
  error?: string;
}> {
  if (buildLockActive) {
    return {
      ok: false,
      durationMs: 0,
      summary: 'A build check is already running.',
      error: 'Build already in progress.',
    };
  }

  buildLockActive = true;
  const startedMs = Date.now();
  const startedAt = new Date(startedMs).toISOString();

  const buildSteps: EditorFeedbackStep[] = options?.preserveWorkingSteps
    ? [...options.preserveWorkingSteps]
    : [
        { id: 'tsc', label: 'Running TypeScript check', status: 'running', startedAt },
        { id: 'vite', label: 'Building Vite bundle', status: 'pending' },
        { id: 'preview', label: 'Preparing live preview', status: 'pending' },
      ];

  const markStep = (
    id: string,
    status: EditorFeedbackStep['status'],
    detail?: string
  ) => {
    const idx = buildSteps.findIndex((s) => s.id === id);
    if (idx !== -1) {
      buildSteps[idx] = {
        ...buildSteps[idx],
        status,
        detail,
        startedAt: buildSteps[idx].startedAt || new Date().toISOString(),
        completedAt:
          status === 'completed' || status === 'failed' ? new Date().toISOString() : undefined,
      };
    }
  };

  const computeProgress = () => {
    const total = Math.max(1, buildSteps.length);
    const done = buildSteps.filter((s) => s.status === 'completed').length;
    const running = buildSteps.some((s) => s.status === 'running') ? 0.5 : 0;
    return Math.min(99, Math.round(((done + running) / total) * 100));
  };

  try {
    updateWorkingState({
      active: true,
      taskTitle: options?.taskTitle || 'Build & Verification',
      currentOperation: 'Running TypeScript type check...',
      status: 'running',
      progress: computeProgress(),
      steps: [...buildSteps],
      lastBuildStatus: 'running',
      startedAt,
      error: undefined,
    });

    appendConsoleLog('info', 'typecheck', 'Starting TypeScript verification (tsc --noEmit)...');
    const tscRes = await runExecFileAsync('npx', ['tsc', '--noEmit'], 60000);
    const tscLines = `${tscRes.stdout}\n${tscRes.stderr}`
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    if (tscRes.code !== 0) {
      for (const line of tscLines.slice(0, 12)) {
        appendConsoleLog('error', 'typecheck', line);
      }
      markStep('tsc', 'failed', tscLines[0] || 'TypeScript errors detected.');
      const durationMs = Date.now() - startedMs;
      const errMsg = tscLines.slice(0, 4).join(' | ') || 'TypeScript verification failed.';
      updateWorkingState({
        active: false,
        currentOperation: 'TypeScript check failed.',
        status: 'failed',
        progress: computeProgress(),
        steps: [...buildSteps],
        error: errMsg,
        resultSummary: 'Build blocked by TypeScript errors.',
        completedAt: new Date().toISOString(),
        lastBuildStatus: 'failed',
        lastBuildDurationMs: durationMs,
        lastBuildAt: new Date().toISOString(),
        lastBuildSummary: errMsg,
        previewReady: false,
      });
      return { ok: false, durationMs, summary: 'TypeScript check failed.', error: errMsg };
    }

    appendConsoleLog('success', 'typecheck', 'TypeScript verification passed with 0 errors.');
    markStep('tsc', 'completed', '0 TypeScript errors');
    markStep('vite', 'running');

    updateWorkingState({
      currentOperation: 'Building production bundle (vite build)...',
      progress: computeProgress(),
      steps: [...buildSteps],
    });

    appendConsoleLog('info', 'build', 'Starting Vite production build...');
    const viteRes = await runExecFileAsync('npm', ['run', 'build'], 90000);
    const viteLines = `${viteRes.stdout}\n${viteRes.stderr}`
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    if (viteRes.code !== 0) {
      for (const line of viteLines.slice(-12)) {
        appendConsoleLog('error', 'build', line);
      }
      markStep('vite', 'failed', viteLines[viteLines.length - 1] || 'Vite build failed.');
      const durationMs = Date.now() - startedMs;
      const errMsg = viteLines.slice(-4).join(' | ') || 'Vite build failed.';
      updateWorkingState({
        active: false,
        currentOperation: 'Build failed.',
        status: 'failed',
        progress: computeProgress(),
        steps: [...buildSteps],
        error: errMsg,
        resultSummary: 'Build failed during bundle compilation.',
        completedAt: new Date().toISOString(),
        lastBuildStatus: 'failed',
        lastBuildDurationMs: durationMs,
        lastBuildAt: new Date().toISOString(),
        lastBuildSummary: errMsg,
        previewReady: false,
      });
      return { ok: false, durationMs, summary: 'Build failed.', error: errMsg };
    }

    for (const line of viteLines) {
      if (/warn/i.test(line)) {
        appendConsoleLog('warn', 'build', line);
      }
    }

    const durationMs = Date.now() - startedMs;
    const durationSec = (durationMs / 1000).toFixed(1);
    appendConsoleLog('success', 'build', `Build completed successfully in ${durationSec}s.`);
    appendConsoleLog('info', 'build', 'Ready for preview.');

    markStep('vite', 'completed', `Built in ${durationSec}s`);
    markStep('preview', 'completed', 'App preview refreshed');

    updateWorkingState({
      active: false,
      currentOperation: 'Build successful! Ready for preview.',
      status: 'success',
      progress: 100,
      steps: [...buildSteps],
      resultSummary: `Build completed successfully in ${durationSec}s.`,
      error: undefined,
      completedAt: new Date().toISOString(),
      lastBuildStatus: 'success',
      lastBuildDurationMs: durationMs,
      lastBuildAt: new Date().toISOString(),
      lastBuildSummary: `Build completed in ${durationSec}s with 0 errors.`,
      previewReady: true,
      previewNonce: liveWorkingState.previewNonce + 1,
    });

    return {
      ok: true,
      durationMs,
      summary: `Build completed successfully in ${durationSec}s.`,
    };
  } finally {
    buildLockActive = false;
  }
}
