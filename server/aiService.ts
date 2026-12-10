import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  AiUsageMetadata,
  GeminiRoleStatus,
  ReferenceItem,
  ScriptAuthorshipType,
  ScriptStyleObservation,
  ScriptStyleProfile,
  StoryboardScene,
  UserSettings,
} from '../src/types/studio.ts';
import { FILIPINO_STORYTELLING_CORE_SYSTEM_INSTRUCTION } from './scriptLearningService.ts';

export type GeminiAgentRole = 'assistant' | 'analysis' | 'creative' | 'image' | 'interactive';

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');
export const GENERATED_DIR = path.resolve(DATA_DIR, 'generated');

export const ROLE_ENV_VARS: Record<GeminiAgentRole, string[]> = {
  assistant: [
    'GEMINI_ASSISTANT_API_KEY',
    'GEMINI_CHAT_API_KEY',
    'GEMINI_API_KEY',
    'GOOGLE_API_KEY',
    'GENAI_API_KEY',
    'GEMINI_KEY',
  ],
  analysis: [
    'GEMINI_ANALYSIS_API_KEY',
    'GEMINI_ANALYTICS_API_KEY',
    'GEMINI_REFERENCE_API_KEY',
    'GEMINI_API_KEY',
    'GOOGLE_API_KEY',
    'GENAI_API_KEY',
    'GEMINI_KEY',
  ],
  creative: [
    'GEMINI_CREATIVE_API_KEY',
    'GEMINI_SCRIPT_API_KEY',
    'GEMINI_STORYBOARD_API_KEY',
    'GEMINI_API_KEY',
    'GOOGLE_API_KEY',
    'GENAI_API_KEY',
    'GEMINI_KEY',
  ],
  image: [
    'GEMINI_IMAGE_API_KEY',
    'GEMINI_THUMBNAIL_API_KEY',
    'GEMINI_API_KEY',
    'GOOGLE_API_KEY',
    'GENAI_API_KEY',
    'GEMINI_KEY',
  ],
  interactive: [
    'GEMINI_INTERACTIVE_API_KEY',
    'GEMINI_LIVE_API_KEY',
    'GEMINI_API_KEY',
    'GOOGLE_API_KEY',
    'GENAI_API_KEY',
    'GEMINI_KEY',
  ],
};

const BACKUP_ENV_VARS = [
  'GEMINI_BACKUP_API_KEY',
  'BACKUP_GEMINI_API_KEY',
  'GEMINI_FALLBACK_API_KEY',
  'GEMINI_API_KEY_BACKUP',
  'GEMINI_API_KEY_2',
  'GEMINI_API_KEY_3',
  'GOOGLE_BACKUP_API_KEY',
  'BACKUP_GOOGLE_API_KEY',
];

const ROLE_DEDICATED_VARS: Record<GeminiAgentRole, string[]> = {
  assistant: ['GEMINI_ASSISTANT_API_KEY', 'GEMINI_CHAT_API_KEY'],
  analysis: ['GEMINI_ANALYSIS_API_KEY', 'GEMINI_ANALYTICS_API_KEY', 'GEMINI_REFERENCE_API_KEY'],
  creative: ['GEMINI_CREATIVE_API_KEY', 'GEMINI_SCRIPT_API_KEY', 'GEMINI_STORYBOARD_API_KEY'],
  image: ['GEMINI_IMAGE_API_KEY', 'GEMINI_THUMBNAIL_API_KEY'],
  interactive: ['GEMINI_INTERACTIVE_API_KEY', 'GEMINI_LIVE_API_KEY'],
};

// Free-tier primary & fallback models for every AI assistant role
export const FREE_TIER_TEXT_MODELS = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'] as const;

export const ROLE_DEFAULT_MODELS: Record<GeminiAgentRole, string> = {
  assistant: 'gemini-4-hydrogen',
  analysis: 'gemini-4-hydrogen',
  creative: 'gemini-4-hydrogen',
  image: 'gemini-3.1-flash-lite-image',
  interactive: 'gemini-4-hydrogen',
};

const PLACEHOLDER_VALUES = new Set(['MY_GEMINI_API_KEY', 'YOUR_API_KEY', 'REPLACE_ME']);

function isValidKeyCandidate(val?: string): boolean {
  if (!val) return false;
  const trimmed = val.trim();
  if (!trimmed || PLACEHOLDER_VALUES.has(trimmed)) return false;
  return trimmed.length >= 12;
}

function discoverDynamicGeminiEnvKeys(): string[] {
  return Object.keys(process.env).filter((k) => {
    if (
      !/^(GEMINI|GENAI|GOOGLE_GENAI)/i.test(k) &&
      !/^BACKUP.*(GEMINI|GENAI|GOOGLE_API)/i.test(k) &&
      k !== 'GOOGLE_API_KEY'
    ) {
      return false;
    }
    return isValidKeyCandidate(process.env[k]);
  });
}

export function ensureMediaDirSafe(baseDir: string, targetPath: string): void {
  const resolved = path.resolve(targetPath);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid media file path');
  }
}

export function ensureStorageDirs(): void {
  for (const dir of [DATA_DIR, UPLOADS_DIR, GENERATED_DIR]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

export interface ResolvedGeminiCredential {
  role: GeminiAgentRole;
  configured: boolean;
  apiKey?: string;
  credentialSource: string;
  backupCount?: number;
  error?: string;
}

export function getGeminiCredentialsChainForRole(role: GeminiAgentRole): Array<{
  source: string;
  apiKey: string;
}> {
  const orderedNames = Array.from(
    new Set([
      ...ROLE_DEDICATED_VARS[role],
      ...ROLE_ENV_VARS[role],
      ...BACKUP_ENV_VARS,
      ...discoverDynamicGeminiEnvKeys(),
    ])
  );
  const seenKeys = new Set<string>();
  const chain: Array<{ source: string; apiKey: string }> = [];
  for (const varName of orderedNames) {
    const raw = process.env[varName];
    if (!isValidKeyCandidate(raw)) continue;
    const key = raw!.trim();
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    chain.push({ source: varName, apiKey: key });
  }
  return chain;
}

/**
 * Inspects server environment variables for the requested AI role.
 * Never silently falls back if a dedicated role variable was explicitly set to an invalid/empty placeholder.
 */
export function resolveGeminiCredential(role: GeminiAgentRole): ResolvedGeminiCredential {
  const dedicatedVars = ROLE_DEDICATED_VARS[role];
  for (const dedicatedVar of dedicatedVars) {
    if (Object.prototype.hasOwnProperty.call(process.env, dedicatedVar)) {
      const rawDedicated = process.env[dedicatedVar];
      if (!isValidKeyCandidate(rawDedicated)) {
        return {
          role,
          configured: false,
          credentialSource: `${dedicatedVar} (Invalid or empty)`,
          backupCount: 0,
          error: `Dedicated credential ${dedicatedVar} is set in server environment but empty or invalid. Update ${dedicatedVar} in Settings > Secrets.`,
        };
      }
    }
  }

  const chain = getGeminiCredentialsChainForRole(role);
  if (chain.length > 0) {
    const backupCount = Math.max(0, chain.length - 1);
    return {
      role,
      configured: true,
      apiKey: chain[0].apiKey,
      credentialSource:
        backupCount > 0 ? `${chain[0].source} (+${backupCount} backup)` : chain[0].source,
      backupCount,
    };
  }

  return {
    role,
    configured: false,
    credentialSource: 'Missing',
    backupCount: 0,
    error: `Gemini API credential for ${role} is not configured on the server. Add GEMINI_API_KEY (or ${dedicatedVars[0]}) in Settings > Secrets.`,
  };
}

export function createGeminiClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function getGeminiClientForRole(role: GeminiAgentRole): {
  ai: GoogleGenAI | null;
  credential: ResolvedGeminiCredential;
} {
  const credential = resolveGeminiCredential(role);
  if (!credential.configured || !credential.apiKey) {
    return { ai: null, credential };
  }
  return {
    ai: createGeminiClient(credential.apiKey),
    credential,
  };
}

export function getConfiguredGeminiEnvKeyNames(): string[] {
  const all = new Set<string>([...discoverDynamicGeminiEnvKeys(), ...BACKUP_ENV_VARS]);
  for (const vars of Object.values(ROLE_ENV_VARS)) {
    for (const v of vars) all.add(v);
  }
  return Array.from(all).filter((k) => isValidKeyCandidate(process.env[k]));
}

export function getGeminiRolesStatus(): Record<GeminiAgentRole, GeminiRoleStatus> {
  const roles: GeminiAgentRole[] = ['assistant', 'analysis', 'creative', 'image', 'interactive'];
  const result = {} as Record<GeminiAgentRole, GeminiRoleStatus>;
  for (const role of roles) {
    const cred = resolveGeminiCredential(role);
    result[role] = {
      configured: cred.configured,
      model: ROLE_DEFAULT_MODELS[role],
      credentialSource: cred.credentialSource,
      backupCount: cred.backupCount ?? 0,
    };
  }
  return result;
}

const sessionUsageTotals = {
  requests: 0,
  promptTokens: 0,
  candidatesTokens: 0,
  totalTokens: 0,
};

export function getSessionUsageStats() {
  return { ...sessionUsageTotals };
}

export function extractAndRecordUsage(
  response: unknown,
  model: string,
  role: GeminiAgentRole
): AiUsageMetadata {
  const resObj = response as {
    usageMetadata?: {
      promptTokenCount?: number;
      candidatesTokenCount?: number;
      totalTokenCount?: number;
    };
  };
  const meta = resObj?.usageMetadata;
  const promptTokens = typeof meta?.promptTokenCount === 'number' ? meta.promptTokenCount : undefined;
  const candidatesTokens =
    typeof meta?.candidatesTokenCount === 'number' ? meta.candidatesTokenCount : undefined;
  const totalTokens =
    typeof meta?.totalTokenCount === 'number'
      ? meta.totalTokenCount
      : promptTokens !== undefined || candidatesTokens !== undefined
      ? (promptTokens ?? 0) + (candidatesTokens ?? 0)
      : undefined;

  sessionUsageTotals.requests += 1;
  if (promptTokens) sessionUsageTotals.promptTokens += promptTokens;
  if (candidatesTokens) sessionUsageTotals.candidatesTokens += candidatesTokens;
  if (totalTokens) sessionUsageTotals.totalTokens += totalTokens;

  return {
    promptTokens,
    candidatesTokens,
    totalTokens,
    model,
    role,
  };
}

export function extractGroundingSources(response: unknown): Array<{ title: string; uri: string }> {
  const resObj = response as {
    candidates?: Array<{
      groundingMetadata?: {
        groundingChunks?: Array<{
          web?: { uri?: string; title?: string };
        }>;
      };
    }>;
  };
  const chunks = resObj?.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const seen = new Set<string>();
  const sources: Array<{ title: string; uri: string }> = [];
  for (const chunk of chunks) {
    const uri = chunk.web?.uri;
    if (!uri || seen.has(uri)) continue;
    if (!uri.startsWith('https://') && !uri.startsWith('http://')) continue;
    seen.add(uri);
    sources.push({
      title: chunk.web?.title?.trim() || uri,
      uri,
    });
  }
  return sources;
}

function extractCleanGeminiMessage(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return 'AI request failed. Please try again.';
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as {
        error?: { message?: string } | string;
        message?: string;
      };
      if (typeof parsed?.error === 'object' && typeof parsed.error?.message === 'string' && parsed.error.message.trim()) {
        return parsed.error.message.trim();
      }
      if (typeof parsed?.error === 'string' && parsed.error.trim()) {
        return parsed.error.trim();
      }
      if (typeof parsed?.message === 'string' && parsed.message.trim()) {
        return parsed.message.trim();
      }
    } catch {
      // fall through to raw message
    }
  }
  return trimmed;
}

function isModelOverloadError(error: unknown): boolean {
  const err = error as { status?: number; message?: string };
  const msg = (err?.message || '').toLowerCase();
  return (
    err?.status === 503 ||
    err?.status === 504 ||
    msg.includes('unavailable') ||
    msg.includes('"code":503') ||
    msg.includes('"code": 503') ||
    msg.includes('high demand') ||
    msg.includes('overloaded') ||
    msg.includes('deadline_exceeded')
  );
}

export function formatGeminiError(error: unknown): { status: number; message: string; code?: string } {
  const err = error as { status?: number; message?: string };
  const rawMessage = err?.message || 'Gemini API request failed.';
  const cleanMessage = extractCleanGeminiMessage(rawMessage);
  if (
    rawMessage.includes('PERMISSION_DENIED') ||
    rawMessage.includes('API_KEY_INVALID') ||
    err?.status === 403
  ) {
    return {
      status: 403,
      code: 'PERMISSION_DENIED',
      message:
        'Gemini API permission denied or invalid key. Verify your Gemini API key tier and permissions in Settings > Secrets.',
    };
  }
  if (rawMessage.includes('API_KEY') || err?.status === 401) {
    return {
      status: 401,
      code: 'UNAUTHORIZED',
      message: 'Gemini API key was rejected. Check GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (rawMessage.includes('RESOURCE_EXHAUSTED') || err?.status === 429) {
    const quotaHint = rawMessage.includes('limit: 0') || rawMessage.includes('free_tier')
      ? ' This model requires a billed/paid Gemini API key quota (current key shows zero free-tier quota for this model).'
      : '';
    return {
      status: 429,
      code: 'QUOTA_EXHAUSTED',
      message: `Gemini API rate limit or quota reached.${quotaHint} Please wait a moment and try again, or verify your Gemini key / billing tier in Settings > Secrets.`,
    };
  }
  if (isModelOverloadError(error)) {
    return {
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
      message: 'The AI service is temporarily experiencing high demand. Please try again in a few seconds.',
    };
  }
  if (err?.status === 400) {
    return {
      status: 400,
      message: cleanMessage,
    };
  }
  return {
    status: 502,
    message: cleanMessage,
  };
}

export function isAbortError(error: unknown): boolean {
  if (!error) return false;
  const err = error as { name?: string; code?: string; message?: string };
  return (
    err.name === 'AbortError' ||
    err.code === 'ABORT_ERR' ||
    /task cancelled|cancelled by user/i.test(err.message || '')
  );
}

export async function withGeminiRetry<T>(
  fn: () => Promise<T>,
  maxAttempts = 2,
  signal?: AbortSignal
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (signal?.aborted) {
      throw Object.assign(new Error('Task cancelled by user.'), { name: 'AbortError' });
    }
    try {
      return await fn();
    } catch (error) {
      if (signal?.aborted || isAbortError(error)) {
        throw Object.assign(new Error('Task cancelled by user.'), { name: 'AbortError' });
      }
      lastError = error;
      const err = error as { status?: number; message?: string };
      const msg = err?.message || '';
      const isTransient =
        err?.status === 429 ||
        err?.status === 503 ||
        err?.status === 500 ||
        err?.status === 502 ||
        err?.status === 504 ||
        msg.includes('RESOURCE_EXHAUSTED') ||
        isModelOverloadError(error);
      if (!isTransient || attempt === maxAttempts - 1) {
        throw error;
      }
      const delayMs = 450 * Math.pow(2, attempt);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

function isFailoverEligibleError(error: unknown): boolean {
  if (isAbortError(error)) return false;
  const err = error as { status?: number; message?: string };
  const msg = err?.message || '';
  return (
    err?.status === 429 ||
    err?.status === 404 ||
    err?.status === 500 ||
    err?.status === 502 ||
    err?.status === 503 ||
    err?.status === 504 ||
    err?.status === 401 ||
    err?.status === 403 ||
    isModelOverloadError(error) ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('API_KEY') ||
    msg.includes('INTERNAL') ||
    msg.includes('NOT_FOUND')
  );
}

function isSearchGroundingFallbackError(error: unknown): boolean {
  if (isAbortError(error)) return false;
  const err = error as { status?: number; message?: string };
  const msg = (err?.message || '').toLowerCase();
  return (
    err?.status === 429 ||
    err?.status === 403 ||
    err?.status === 400 ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('search') ||
    msg.includes('grounding') ||
    msg.includes('tool')
  );
}

export function resolveThinkingLevelForModel(model: string, desired: ThinkingLevel): ThinkingLevel {
  if ((model === 'gemini-3.5-flash-lite' || model === 'gemini-3.1-flash-lite') && desired === ThinkingLevel.XHIGH) {
    return ThinkingLevel.HIGH;
  }
  if (model.startsWith('gemini-4-') && desired === ThinkingLevel.MINIMAL) {
    return ThinkingLevel.LOW;
  }
  return desired;
}

/**
 * Consumes an async GenerateContentResponse stream while reporting chunk arrival and checking cancellation.
 */
export interface TextGenResponseLike {
  text?: string;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
  candidates?: Array<{
    groundingMetadata?: {
      groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>;
    };
  }>;
}

export async function collectStreamedGenerateContent(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  streamPromise: Promise<AsyncIterable<any>>,
  options?: {
    abortSignal?: AbortSignal;
    onChunk?: (chunkIndex: number, textLength: number) => void;
  }
): Promise<TextGenResponseLike> {
  if (options?.abortSignal?.aborted) {
    throw Object.assign(new Error('Task cancelled by user.'), { name: 'AbortError' });
  }
  const stream = await streamPromise;
  let fullText = '';
  let chunkIndex = 0;
  let lastUsage:
    | {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        totalTokenCount?: number;
      }
    | undefined;
  let lastCandidates:
    | Array<{
        groundingMetadata?: {
          groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>;
        };
      }>
    | undefined;

  for await (const chunk of stream) {
    if (options?.abortSignal?.aborted) {
      throw Object.assign(new Error('Task cancelled by user.'), { name: 'AbortError' });
    }
    const piece = typeof chunk?.text === 'string' ? chunk.text : '';
    if (piece) {
      fullText += piece;
    }
    if (chunk?.usageMetadata) {
      lastUsage = chunk.usageMetadata;
    }
    if (chunk?.candidates) {
      lastCandidates = chunk.candidates;
    }
    chunkIndex += 1;
    options?.onChunk?.(chunkIndex, fullText.length);
  }

  return {
    text: fullText,
    usageMetadata: lastUsage,
    candidates: lastCandidates,
  };
}

/**
 * Executes a Gemini request across configured primary + backup API keys and free-tier model fallbacks.
 */
export async function executeWithGeminiFailover<T>(
  role: GeminiAgentRole,
  modelsChain: readonly string[],
  runner: (ai: GoogleGenAI, model: string, credentialSource: string) => Promise<T>,
  abortSignal?: AbortSignal
): Promise<{ result: T; model: string; credentialSource: string }> {
  if (abortSignal?.aborted) {
    throw Object.assign(new Error('Task cancelled by user.'), { name: 'AbortError' });
  }

  const primaryCheck = resolveGeminiCredential(role);
  if (!primaryCheck.configured) {
    throw Object.assign(new Error(primaryCheck.error || `Gemini ${role} API not configured.`), {
      status: 503,
    });
  }

  const keyChain = getGeminiCredentialsChainForRole(role);
  if (keyChain.length === 0) {
    throw Object.assign(new Error(`No valid Gemini API credentials configured for ${role}.`), {
      status: 503,
    });
  }

  let lastError: unknown;
  for (let mIdx = 0; mIdx < modelsChain.length; mIdx += 1) {
    const model = modelsChain[mIdx];
    const isLastModel = mIdx === modelsChain.length - 1;
    for (let kIdx = 0; kIdx < keyChain.length; kIdx += 1) {
      const cred = keyChain[kIdx];
      const isLastCandidate = isLastModel && kIdx === keyChain.length - 1;
      if (abortSignal?.aborted) {
        throw Object.assign(new Error('Task cancelled by user.'), { name: 'AbortError' });
      }
      const ai = createGeminiClient(cred.apiKey);
      try {
        const result = await withGeminiRetry(
          () => runner(ai, model, cred.source),
          isLastCandidate ? 2 : 1,
          abortSignal
        );
        return { result, model, credentialSource: cred.source };
      } catch (error) {
        if (abortSignal?.aborted || isAbortError(error)) {
          throw Object.assign(new Error('Task cancelled by user.'), { name: 'AbortError' });
        }
        lastError = error;
        if (!isFailoverEligibleError(error)) {
          throw error;
        }
        // High-demand 503/UNAVAILABLE is model-wide; skip duplicate keys and fail over to the next model immediately.
        if (isModelOverloadError(error) && !isLastModel) {
          break;
        }
      }
    }
  }
  throw lastError;
}

/**
 * Attempts generation with Google Search grounding when requested, and automatically falls back
 * to direct free-tier generation without googleSearch if the key's Search Grounding quota is exhausted (429).
 */
export async function executeTextWithSearchFallback<T>(
  role: GeminiAgentRole,
  enableSearchGrounding: boolean,
  runner: (ai: GoogleGenAI, model: string, useSearch: boolean) => Promise<T>,
  abortSignal?: AbortSignal
): Promise<{ result: T; model: string; credentialSource: string; usedSearchGrounding: boolean }> {
  if (!enableSearchGrounding) {
    const out = await executeWithGeminiFailover(
      role,
      FREE_TIER_TEXT_MODELS,
      (ai, model) => runner(ai, model, false),
      abortSignal
    );
    return { ...out, usedSearchGrounding: false };
  }

  let sawSearchFallbackError = false;
  try {
    const out = await executeWithGeminiFailover(
      role,
      FREE_TIER_TEXT_MODELS,
      async (ai, model) => {
        try {
          return await runner(ai, model, true);
        } catch (innerErr) {
          if (isSearchGroundingFallbackError(innerErr)) {
            sawSearchFallbackError = true;
          }
          throw innerErr;
        }
      },
      abortSignal
    );
    return { ...out, usedSearchGrounding: true };
  } catch (err) {
    if (
      abortSignal?.aborted ||
      isAbortError(err) ||
      (!sawSearchFallbackError && !isSearchGroundingFallbackError(err))
    ) {
      throw err;
    }
    const fallbackOut = await executeWithGeminiFailover(
      role,
      FREE_TIER_TEXT_MODELS,
      (ai, model) => runner(ai, model, false),
      abortSignal
    );
    return { ...fallbackOut, usedSearchGrounding: false };
  }
}

/**
 * Resolves a local studio media URL (/api/media/uploads/x or /api/media/generated/x) or data: URI
 * into base64 inlineData for Gemini multimodal input. Blocks remote arbitrary URLs to avoid SSRF.
 */
export function resolveImageInputToInlineData(
  imageInput: string
): { data: string; mimeType: string } | null {
  if (!imageInput || typeof imageInput !== 'string') return null;

  const dataUriMatch = imageInput.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/i);
  if (dataUriMatch) {
    const mime = dataUriMatch[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : dataUriMatch[1].toLowerCase();
    return { mimeType: mime, data: dataUriMatch[2] };
  }

  let baseDir: string | null = null;
  let fileName = '';
  if (imageInput.startsWith('/api/media/uploads/')) {
    baseDir = UPLOADS_DIR;
    fileName = path.basename(imageInput.slice('/api/media/uploads/'.length).split('?')[0]);
  } else if (imageInput.startsWith('/api/media/generated/')) {
    baseDir = GENERATED_DIR;
    fileName = path.basename(imageInput.slice('/api/media/generated/'.length).split('?')[0]);
  }

  if (!baseDir || !fileName) return null;
  const fullPath = path.resolve(baseDir, fileName);
  ensureMediaDirSafe(baseDir, fullPath);
  if (!fs.existsSync(fullPath)) return null;

  const ext = path.extname(fileName).toLowerCase();
  const mimeType =
    ext === '.jpg' || ext === '.jpeg'
      ? 'image/jpeg'
      : ext === '.webp'
      ? 'image/webp'
      : 'image/png';

  const buf = fs.readFileSync(fullPath);
  return {
    mimeType,
    data: buf.toString('base64'),
  };
}

export function saveGeneratedImageBuffer(buffer: Buffer, mimeType = 'image/png'): string {
  ensureStorageDirs();
  const ext = mimeType.includes('jpeg') ? '.jpg' : mimeType.includes('webp') ? '.webp' : '.png';
  const fileName = `gen_${Date.now()}_${crypto.randomBytes(6).toString('hex')}${ext}`;
  const fullPath = path.resolve(GENERATED_DIR, fileName);
  ensureMediaDirSafe(GENERATED_DIR, fullPath);
  fs.writeFileSync(fullPath, buffer);
  return `/api/media/generated/${fileName}`;
}

export function buildSettingsInstructionSuffix(settings?: UserSettings): string {
  if (!settings) return '';
  const parts: string[] = [];
  if (settings.aiResponseStyle === 'Concise') {
    parts.push('Response Style: Concise — deliver crisp, direct answers and bullet points without unnecessary filler.');
  } else if (settings.aiResponseStyle === 'Detailed') {
    parts.push('Response Style: Detailed — provide thorough step-by-step psychological reasoning, nuanced context, and concrete examples.');
  } else {
    parts.push('Response Style: Balanced — combine clear executive structure with helpful depth and actionable next steps.');
  }
  if (settings.referencePriority) {
    parts.push('Reference Priority Enabled: Always prioritize explicitly selected and AI-active Reference Library files ahead of general assumptions.');
  }
  if (settings.contextRetrievalMode === 'manual_only') {
    parts.push('Context Retrieval Mode: Manual Only — rely strictly on explicitly selected references and provided context.');
  }
  return parts.join('\n');
}

interface CachedReferenceBlock {
  contextText: string;
  usedReferenceIds: string[];
  truncatedReferenceIds: string[];
  truncationNotice?: string;
  expiresAt: number;
}

const REFERENCE_BLOCK_CACHE_TTL_MS = 5 * 60 * 1000;
const REFERENCE_BLOCK_CACHE_MAX = 40;
const referenceBlockCache = new Map<string, CachedReferenceBlock>();

/**
 * Selects the most relevant paragraph chunks from a large document instead of blindly
 * cutting off mid-text, and reports exact truncation counts so limitations are never silent.
 */
function selectRelevantDocumentChunks(
  rawText: string,
  query: string,
  maxChars: number
): { text: string; truncated: boolean; originalLength: number; includedLength: number } {
  const text = String(rawText || '').trim();
  const originalLength = text.length;
  if (originalLength <= maxChars) {
    return { text, truncated: false, originalLength, includedLength: originalLength };
  }

  const queryTerms = String(query || '')
    .toLowerCase()
    .split(/[^a-z0-9\u00c0-\u024f]+/)
    .filter((w) => w.length >= 3);

  // Split into manageable chunks (~500-900 chars) on blank lines or sentence boundaries
  const paragraphs = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const chunks: Array<{ index: number; content: string }> = [];
  let current = '';
  for (const para of paragraphs) {
    if (para.length > 900) {
      if (current) {
        chunks.push({ index: chunks.length, content: current });
        current = '';
      }
      for (let i = 0; i < para.length; i += 800) {
        chunks.push({ index: chunks.length, content: para.slice(i, i + 800) });
      }
    } else if ((current.length + para.length + 2) > 850 && current) {
      chunks.push({ index: chunks.length, content: current });
      current = para;
    } else {
      current = current ? `${current}\n\n${para}` : para;
    }
  }
  if (current) {
    chunks.push({ index: chunks.length, content: current });
  }

  if (chunks.length <= 1 || queryTerms.length === 0) {
    const sliced = text.slice(0, maxChars).trimEnd();
    return {
      text: `${sliced}\n\n[Note: Showing first ${sliced.length.toLocaleString()} of ${originalLength.toLocaleString()} characters due to context budget. Ask about a specific section if needed.]`,
      truncated: true,
      originalLength,
      includedLength: sliced.length,
    };
  }

  const scored = chunks.map((chunk) => {
    const lower = chunk.content.toLowerCase();
    let score = chunk.index === 0 ? 4 : 0; // Prefer keeping opening overview
    for (const term of queryTerms) {
      if (lower.includes(term)) {
        score += 5;
      }
    }
    return { ...chunk, score };
  });

  scored.sort((a, b) => b.score - a.score || a.index - b.index);

  const picked: Array<{ index: number; content: string }> = [];
  let usedChars = 0;
  const budget = Math.max(400, maxChars - 180);
  for (const ch of scored) {
    if (usedChars + ch.content.length + 12 > budget) {
      if (picked.length === 0) {
        picked.push({ index: ch.index, content: ch.content.slice(0, budget) });
        usedChars = budget;
      }
      continue;
    }
    picked.push({ index: ch.index, content: ch.content });
    usedChars += ch.content.length + 12;
  }

  picked.sort((a, b) => a.index - b.index);
  const stitched = picked
    .map((p, i) => (i > 0 && p.index > picked[i - 1].index + 1 ? `[...]\n${p.content}` : p.content))
    .join('\n\n');

  return {
    text: `${stitched}\n\n[Note: Large document chunked — showing ${usedChars.toLocaleString()} of ${originalLength.toLocaleString()} characters (${picked.length}/${chunks.length} most relevant sections). Ask about another section if needed.]`,
    truncated: true,
    originalLength,
    includedLength: usedChars,
  };
}

/**
 * Formats relevant Reference Library records (including extracted uploaded file content) into clean AI context.
 * Supports strict user-selected-only mode, message vs conversation scope tags, ownership validation,
 * relevance-based chunking with explicit truncation notices, and safe in-memory caching.
 */
export function buildReferenceContextBlock(
  references: ReferenceItem[],
  options?: {
    selectedReferenceIds?: string[];
    messageReferenceIds?: string[];
    conversationReferenceIds?: string[];
    projectId?: string;
    query?: string;
    maxRefs?: number;
    maxCharsPerRef?: number;
    strictSelectedOnly?: boolean;
    prioritizeSelected?: boolean;
    allowedOwnerUid?: string | null;
  }
): {
  contextText: string;
  usedReferenceIds: string[];
  truncatedReferenceIds: string[];
  truncationNotice?: string;
  rejectedReferenceIds: string[];
  cacheHit: boolean;
} {
  const safeIdRe = /^[a-zA-Z0-9_-]{1,128}$/;
  const msgIdSet = new Set(
    (options?.messageReferenceIds ?? []).filter((id) => typeof id === 'string' && safeIdRe.test(id))
  );
  const convIdSet = new Set(
    (options?.conversationReferenceIds ?? []).filter((id) => typeof id === 'string' && safeIdRe.test(id))
  );
  const selectedSet = new Set<string>([
    ...(options?.selectedReferenceIds ?? []).filter((id) => typeof id === 'string' && safeIdRe.test(id)),
    ...msgIdSet,
    ...convIdSet,
  ]);

  // Fast exit when strict selective mode has zero selected references (zero library scan / serialization)
  if (options?.strictSelectedOnly && selectedSet.size === 0) {
    return {
      contextText: '',
      usedReferenceIds: [],
      truncatedReferenceIds: [],
      rejectedReferenceIds: [],
      cacheHit: false,
    };
  }

  const rejectedReferenceIds: string[] = [];
  const activeReferences = Array.isArray(references)
    ? references.filter((r) => {
        if (!r || r.archivedAt) return false;
        // Ownership guard: if a reference is tagged with an ownerId, enforce strict caller match
        if (r.ownerId && options?.allowedOwnerUid !== undefined) {
          if (!options.allowedOwnerUid || r.ownerId !== options.allowedOwnerUid) {
            if (selectedSet.has(r.id)) rejectedReferenceIds.push(r.id);
            return false;
          }
        }
        return true;
      })
    : [];

  if (activeReferences.length === 0) {
    return {
      contextText: '',
      usedReferenceIds: [],
      truncatedReferenceIds: [],
      rejectedReferenceIds,
      cacheHit: false,
    };
  }

  const maxRefs = options?.maxRefs ?? 6;
  const maxCharsPerRef = Math.max(1200, Math.min(options?.maxCharsPerRef ?? 4800, 14000));
  const prioritize = options?.prioritizeSelected !== false;

  let chosen: ReferenceItem[];
  if (options?.strictSelectedOnly) {
    chosen = activeReferences.filter((ref) => selectedSet.has(ref.id)).slice(0, maxRefs);
  } else {
    const queryTerms = (options?.query || '')
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length >= 3);

    const scored = activeReferences.map((ref) => {
      let score = 0;
      if (selectedSet.has(ref.id)) score += prioritize ? 120 : 60;
      if (ref.selectedForAi) score += prioritize ? 50 : 25;
      if (options?.projectId && ref.projectId === options.projectId) score += 25;
      if (queryTerms.length > 0) {
        const haystack = `${ref.title} ${ref.description} ${ref.notes} ${ref.extractedContent || ''} ${ref.transcript} ${ref.tags.join(' ')}`.toLowerCase();
        for (const term of queryTerms) {
          if (haystack.includes(term)) score += 6;
        }
      }
      return { ref, score };
    });

    chosen = scored
      .filter((entry) => entry.score > 0 || selectedSet.size === 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, maxRefs)
      .map((entry) => entry.ref);
  }

  if (chosen.length === 0) {
    return {
      contextText: '',
      usedReferenceIds: [],
      truncatedReferenceIds: [],
      rejectedReferenceIds,
      cacheHit: false,
    };
  }

  // Check safe in-memory cache keyed by owner + exact ref versions + scope + budget + query terms
  const cacheKey = [
    options?.allowedOwnerUid || 'local',
    maxCharsPerRef,
    chosen
      .map(
        (r) =>
          `${r.id}:${r.updatedAt || r.createdAt || ''}:${msgIdSet.has(r.id) ? 'm' : 'c'}`
      )
      .sort()
      .join(','),
    (options?.query || '').trim().toLowerCase().slice(0, 140),
  ].join('|');

  const now = Date.now();
  const cached = referenceBlockCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return {
      contextText: cached.contextText,
      usedReferenceIds: cached.usedReferenceIds,
      truncatedReferenceIds: cached.truncatedReferenceIds,
      truncationNotice: cached.truncationNotice,
      rejectedReferenceIds,
      cacheHit: true,
    };
  }

  const truncatedReferenceIds: string[] = [];
  const truncatedTitles: string[] = [];

  const blocks = chosen.map((r, idx) => {
    const scopeLabel = msgIdSet.has(r.id) && !convIdSet.has(r.id)
      ? 'Message-only'
      : convIdSet.has(r.id)
      ? 'Conversation'
      : 'Selected';
    const rawBody = r.extractedContent || r.transcript || r.description || '';
    const chunked = rawBody
      ? selectRelevantDocumentChunks(rawBody, options?.query || '', maxCharsPerRef)
      : { text: '', truncated: false, originalLength: 0, includedLength: 0 };

    if (chunked.truncated) {
      truncatedReferenceIds.push(r.id);
      truncatedTitles.push(r.title);
    }

    const lines = [
      `[Reference ${idx + 1} (${scopeLabel}): ${r.title}]`,
      `ID: ${r.id} | Category: ${r.category}${r.fileType ? ` | File Type: ${r.fileType}` : ''}${r.fileName ? ` | File: ${r.fileName}` : ''}`,
      r.creator ? `Creator/Source: ${r.creator}` : '',
      r.description && r.description !== rawBody ? `Summary: ${r.description.slice(0, 600)}` : '',
      r.notes ? `Creator Notes: ${r.notes.slice(0, 800)}` : '',
      r.aiAnalysis ? `AI Visual/Media Analysis: ${r.aiAnalysis.slice(0, 1200)}` : '',
      chunked.text ? `Extracted Content / Transcript:\n${chunked.text}` : '',
    ].filter(Boolean);
    return lines.join('\n');
  });

  const truncationNotice =
    truncatedTitles.length > 0
      ? `Partial context loaded for large document(s): ${truncatedTitles.slice(0, 3).join(', ')}${
          truncatedTitles.length > 3 ? ` (+${truncatedTitles.length - 3} more)` : ''
        }. Most relevant sections were selected.`
      : undefined;

  const contextText = `EXPLICITLY SELECTED REFERENCES CONTEXT (${chosen.length} attached):\nCite each reference by title when using its content.\n\n${blocks.join('\n\n---\n\n')}`;
  const usedReferenceIds = chosen.map((r) => r.id);

  if (referenceBlockCache.size >= REFERENCE_BLOCK_CACHE_MAX) {
    const oldest = referenceBlockCache.keys().next().value;
    if (oldest !== undefined) referenceBlockCache.delete(oldest);
  }
  referenceBlockCache.set(cacheKey, {
    contextText,
    usedReferenceIds,
    truncatedReferenceIds,
    truncationNotice,
    expiresAt: now + REFERENCE_BLOCK_CACHE_TTL_MS,
  });

  return {
    contextText,
    usedReferenceIds,
    truncatedReferenceIds,
    truncationNotice,
    rejectedReferenceIds,
    cacheHit: false,
  };
}

// ============================================================================
// AGENT 1: General AI Assistant
// ============================================================================
export async function runAssistantAgent(params: {
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  contextType?: string;
  contextSummary?: string;
  referenceContextText?: string;
  enableSearchGrounding?: boolean;
  thinkingDepth?: 'LOW' | 'HIGH' | 'XHIGH';
  attachment?: {
    name: string;
    mimeType: string;
    dataBase64?: string;
    textContent?: string;
  };
  inlineImageUrls?: string[];
  creatorLanguage?: string;
  historyWindow?: number;
  modeLabel?: 'fast' | 'task';
  settingsSuffix?: string;
  lowConfidenceClarify?: boolean;
}) {
  const { ai, credential } = getGeminiClientForRole('assistant');
  if (!ai) {
    throw Object.assign(new Error(credential.error || 'Gemini Assistant API not configured.'), {
      status: 503,
    });
  }

  const modeHint =
    params.modeLabel === 'fast'
      ? 'Response mode: Fast Mode (conversational, direct, natural, thoughtful — avoid unnecessary bloat while keeping accuracy high).'
      : 'Response mode: Work Mode (structured, thorough, actionable, and clearly organized to complete the requested task).';

  const systemInstruction = [
    'You are Ryuichi, the primary creative studio AI assistant inside CuriousPsychTy Studio.',
    'CuriousPsychty creates Filipino/Taglish psychology, social skills, and self-understanding videos ("Maging ikaw kung sino ka.").',
    `Preferred language style: ${params.creatorLanguage || 'Taglish (Filipino + English)'}.`,
    modeHint,
    params.lowConfidenceClarify
      ? 'If the user appears to want a concrete workspace action or substantial task executed but their exact instruction is ambiguous, briefly answer and ask a concise clarifying question rather than assuming.'
      : '',
    params.contextType && params.contextType !== 'General Assistant'
      ? `Active studio mode: ${params.contextType}.`
      : '',
    params.settingsSuffix || '',
    params.contextSummary ? `Relevant workspace context:\n${params.contextSummary}` : '',
    params.referenceContextText || '',
    'Formatting rules: Use clean readable Markdown (short headings, bullet lists, code blocks when needed). When writing video scripts or dialogue, avoid wrapping every line in **bold**—use clean bracketed cues like [HOOK].',
    params.referenceContextText
      ? 'Cite attached references by title when using their extracted content. If a reference note states content was partially chunked, mention that honestly if the user asks for an omitted section.'
      : 'Only answer from the conversation and general knowledge unless the user attaches a reference or asks to search their Reference Library.',
  ]
    .filter(Boolean)
    .join('\n\n');

  const windowSize = Math.max(4, Math.min(params.historyWindow ?? 10, 16));
  const recentHistory = params.messages.slice(-windowSize);
  const formattedContents = recentHistory.map((msg, idx) => {
    const isLastUser = idx === recentHistory.length - 1 && msg.role === 'user';
    const parts: Array<Record<string, unknown>> = [{ text: msg.content }];
    if (isLastUser) {
      if (params.inlineImageUrls && params.inlineImageUrls.length > 0) {
        for (const imgUrl of params.inlineImageUrls.slice(0, 3)) {
          const inline = resolveImageInputToInlineData(imgUrl);
          if (inline) {
            parts.push({ inlineData: inline });
          }
        }
      }
      if (params.attachment) {
        if (params.attachment.textContent) {
          parts.push({
            text: `\n[Attached file: ${params.attachment.name}]\n${params.attachment.textContent.slice(0, 20000)}`,
          });
        } else if (params.attachment.dataBase64 && params.attachment.mimeType) {
          parts.push({
            inlineData: {
              mimeType: params.attachment.mimeType,
              data: params.attachment.dataBase64,
            },
          });
        }
      }
    }
    return {
      role: msg.role === 'assistant' ? 'model' : 'user',
      parts,
    };
  });

  const resolvedThinkingLevel =
    params.thinkingDepth === 'LOW'
      ? ThinkingLevel.LOW
      : params.thinkingDepth === 'XHIGH'
      ? ThinkingLevel.XHIGH
      : ThinkingLevel.HIGH;

  const { result: response, model: usedModel } = await executeTextWithSearchFallback(
    'assistant',
    Boolean(params.enableSearchGrounding),
    (ai, activeModel, useSearch) =>
      ai.models.generateContent({
        model: activeModel,
        contents: formattedContents,
        config: {
          systemInstruction,
          thinkingConfig: {
            thinkingLevel: resolveThinkingLevelForModel(activeModel, resolvedThinkingLevel),
          },
          tools: useSearch ? [{ googleSearch: {} }] : undefined,
        },
      })
  );

  return {
    text: response.text ?? '',
    sources: extractGroundingSources(response),
    usage: extractAndRecordUsage(response, usedModel, 'assistant'),
  };
}

// ============================================================================
// AGENT 2: Analysis Agent (Research synthesis, image/media analysis, critique, analytics)
// ============================================================================
export async function runAnalysisAgent(params: {
  task: 'reference-summarize' | 'reference-visual-analyze' | 'thumbnail-critique' | 'analytics-insight';
  prompt: string;
  systemInstruction: string;
  imageUrls?: string[];
  enableSearchGrounding?: boolean;
  abortSignal?: AbortSignal;
}) {
  const parts: Array<Record<string, unknown>> = [{ text: params.prompt }];

  if (params.imageUrls && params.imageUrls.length > 0) {
    for (const img of params.imageUrls.slice(0, 3)) {
      const inline = resolveImageInputToInlineData(img);
      if (inline) {
        parts.push({ inlineData: inline });
      }
    }
  }

  const { result: response, model: usedModel } = await executeTextWithSearchFallback(
    'analysis',
    Boolean(params.enableSearchGrounding),
    (ai, activeModel, useSearch) =>
      ai.models.generateContent({
        model: activeModel,
        contents: { parts },
        config: {
          systemInstruction: params.systemInstruction,
          thinkingConfig: { thinkingLevel: resolveThinkingLevelForModel(activeModel, ThinkingLevel.HIGH) },
          tools: useSearch ? [{ googleSearch: {} }] : undefined,
        },
      }),
    params.abortSignal
  );

  return {
    text: response.text ?? '',
    sources: extractGroundingSources(response),
    usage: extractAndRecordUsage(response, usedModel, 'analysis'),
  };
}

// ============================================================================
// AGENT 3: Creative Agent (Contextual Script Lab, Storyboard breakdown)
// ============================================================================
export type ScriptContextualAction =
  | 'generate'
  | 'rewrite_selection'
  | 'expand_selection'
  | 'shorten_selection'
  | 'improve_transitions'
  | 'analyze_storytelling'
  | 'suggest_hooks'
  | 'suggest_ideas'
  | 'explain_weaknesses'
  | 'chat_about_script'
  | 'analyze'
  | 'improve'
  | 'outline';

export async function runCreativeScriptAgent(params: {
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
  referenceContextText?: string;
  selectedScriptRefsBlock?: string;
  styleProfileBlock?: string;
  defaultLanguage?: string;
  enableSearchGrounding?: boolean;
  settingsInstruction?: string;
  abortSignal?: AbortSignal;
  onStreamChunk?: (chunkIndex: number, textLength: number) => void;
}) {
  const role: GeminiAgentRole =
    params.action === 'analyze' ||
    params.action === 'analyze_storytelling' ||
    params.action === 'explain_weaknesses'
      ? 'analysis'
      : 'creative';

  const { ai, credential } = getGeminiClientForRole(role);
  if (!ai) {
    throw Object.assign(new Error(credential.error || `Gemini ${role} API not configured.`), {
      status: 503,
    });
  }

  const refBlocks = [
    params.styleProfileBlock?.trim() || '',
    params.selectedScriptRefsBlock?.trim() || '',
    params.referenceContextText?.trim() || '',
  ].filter(Boolean);
  const refBlock = refBlocks.length > 0 ? `\n\n${refBlocks.join('\n\n')}` : '';

  const lang = params.defaultLanguage || 'Tagalog / Taglish (natural conversational Filipino)';
  const safeContent = typeof params.content === 'string' ? params.content : '';
  const safeTitle = params.title || 'Untitled Script';
  const safeTopic = params.topic || 'Psychology & Self-Understanding';
  const safeVideoType = params.videoType || 'Long-form Video';
  const safeAudience = params.targetAudience || 'Filipino psychology viewers';
  const selected = params.selectedText?.trim();

  let prompt = '';
  switch (params.action) {
    case 'generate':
      prompt = `Write a complete, ready-to-record script in natural spoken ${lang}. Follow the creator's storytelling rhythm and principles from their learned voice profile and manually selected reference scripts (if provided). Do NOT force generic English video templates, artificial introductions, repetitive hooks, or rigid bracketed headings unless they naturally fit the creator's style or the creator asked for them. Let psychological concepts emerge organically through clear, relatable Filipino storytelling and smooth transitions.\n\nTitle: ${safeTitle}\nVideo Type: ${safeVideoType}\nTopic: ${safeTopic}\nTarget Audience: ${safeAudience}\nNotes: ${params.notes || 'None'}\nAdditional Direction: ${params.customInstruction || 'None'}${refBlock}`;
      break;
    case 'rewrite_selection':
      prompt = `Rewrite the SELECTED SECTION below so it sounds like a natural Filipino creator speaking in ${lang}—not a translated English script. Match the surrounding draft and any selected script references / learned voice preferences. Output ONLY the rewritten replacement text so it can replace the selection cleanly.\n\nTitle: ${safeTitle}\nDirection: ${params.customInstruction || 'Natural Tagalog/Taglish storytelling flow, clarity, and emotional honesty'}\n\nSELECTED TEXT:\n${selected || safeContent}\n\nFULL SCRIPT CONTEXT:\n${safeContent.slice(0, 6000)}${refBlock}`;
      break;
    case 'expand_selection':
      prompt = `Expand the SELECTED SECTION with a vivid, relatable everyday Filipino story or concrete analogy and a clear, conversational psychological explanation in ${lang}. Avoid textbook phrasing or stiff English-to-Tagalog translation. Output ONLY the expanded replacement text matching the surrounding script tone.\n\nTitle: ${safeTitle}\nTopic: ${safeTopic}\n\nSELECTED TEXT:\n${selected || safeContent}\n\nFULL SCRIPT CONTEXT:\n${safeContent.slice(0, 6000)}${refBlock}`;
      break;
    case 'shorten_selection':
      prompt = `Tighten and shorten the SELECTED SECTION without losing its emotional truth, natural Filipino cadence, or psychological clarity. Keep it conversational and spoken-ready in ${lang}. Output ONLY the shortened replacement text.\n\nSELECTED TEXT:\n${selected || safeContent}\n\nFULL SCRIPT CONTEXT:\n${safeContent.slice(0, 6000)}${refBlock}`;
      break;
    case 'improve_transitions':
      prompt = `Improve the narrative bridges and transitions across this script (or selected section) so stories and psychological explanations flow organically into each other in natural spoken ${lang}, without abrupt jumps or robotic signpost phrases. Output the updated ${selected ? 'section' : 'script'} ready to apply.\n\nTARGET TEXT:\n${selected || safeContent}${refBlock}`;
      break;
    case 'analyze_storytelling':
    case 'analyze':
      prompt = `Analyze this script from a Filipino/Tagalog storytelling perspective: naturalness of Tagalog/Taglish phrasing (flag any parts that sound like translated English), narrative flow, opening engagement, transition smoothness, how clearly psychological concepts are explained, emotional pacing, and how well the ending lands. Cite specific lines from the draft.\n\nTitle: ${safeTitle}\nType: ${safeVideoType}\nTopic: ${safeTopic}\nAudience: ${safeAudience}\nNotes: ${params.notes || 'None'}\n\nScript:\n${safeContent || '(Draft is currently empty — assess based on title/topic and suggest an organic starting flow tailored to the creator.)'}${refBlock}`;
      break;
    case 'suggest_ideas':
      prompt = `Suggest creative topics, opening moments, psychological angles, and natural Filipino storytelling approaches in ${lang} tailored to this script project and the creator's voice.\n\nTitle: ${safeTitle}\nType: ${safeVideoType}\nTopic: ${safeTopic}\nAudience: ${safeAudience}\nCurrent Draft:\n${safeContent.slice(0, 5000) || '(Empty draft)'}\nDirection: ${params.customInstruction || 'Give 4–5 distinct, natural storytelling directions.'}${refBlock}`;
      break;
    case 'suggest_hooks':
      prompt = `Propose 5 distinct, natural opening moments (0:00–0:20) in spoken ${lang} that fit how a real Filipino storyteller pulls viewers in—avoiding clickbaity or translated English formulas. Adapt to the creator's selected reference scripts and learned preferences if provided.\n\nTitle: ${safeTitle}\nTopic: ${safeTopic}\nAudience: ${safeAudience}\nCurrent Script:\n${safeContent.slice(0, 4000)}${refBlock}`;
      break;
    case 'explain_weaknesses':
      prompt = `Identify the 4–6 biggest weaknesses in this script—including any awkward translated-English phrasing, unnatural transitions, textbook-sounding explanations, pacing drops, or forced openings/endings. Quote the line when present and show a natural spoken ${lang} fix.\n\nTitle: ${safeTitle}\nTopic: ${safeTopic}\n\nScript:\n${safeContent || '(Empty draft — highlight common pitfalls to avoid for this topic.)'}${refBlock}`;
      break;
    case 'chat_about_script': {
      const historyBlock = (params.chatHistory || [])
        .slice(-8)
        .map((m) => `${m.role === 'assistant' ? 'Assistant' : 'Creator'}: ${m.content}`)
        .join('\n\n');
      prompt = `You are discussing the creator's active script draft in ${lang}. Answer their question directly, reference exact lines from the draft when helpful, and respect their selected reference scripts and learned Filipino storytelling style without forcing generic English structures.\n\nTitle: ${safeTitle}\nType: ${safeVideoType}\nTopic: ${safeTopic}\nAudience: ${safeAudience}\nSelected Passage: ${selected || 'None'}\n\nACTIVE SCRIPT DRAFT:\n${safeContent.slice(0, 12000) || '(Draft is currently blank.)'}${refBlock}${
        historyBlock ? `\n\nRECENT DISCUSSION:\n${historyBlock}` : ''
      }\n\nCREATOR QUESTION:\n${params.customInstruction || 'What do you think of my script so far and what should I focus on next?'}`;
      break;
    }
    case 'improve':
      prompt = `Improve and elevate this ${lang} script (or selected passage) so it sounds authentically like this creator speaking naturally to their Filipino audience—stronger flow, smoother transitions, clearer psychology, and honest emotional pacing. Do NOT replace their style with a generic English template. Output ONLY the clean improved replacement text.\n\nTitle: ${safeTitle}\nType: ${safeVideoType}\nTopic: ${safeTopic}\nAudience: ${safeAudience}\nDirection: ${params.customInstruction || 'Polish natural Tagalog/Taglish rhythm, sharpen transitions, and elevate clarity'}\n\nTARGET TEXT:\n${selected || safeContent}\n\nFULL SCRIPT CONTEXT:\n${safeContent.slice(0, 6000)}${refBlock}`;
      break;
    case 'outline':
    default:
      prompt = `Sketch a flexible, organic storytelling flow (outline) in ${lang} suited to this topic and the creator's personal storytelling style. Do NOT force a rigid Act 1 / Act 2 / Act 3 template unless it genuinely fits the narrative or matches their selected reference scripts.\n\nTitle: ${safeTitle}\nType: ${safeVideoType}\nTopic: ${safeTopic}\nAudience: ${safeAudience}\nNotes: ${params.notes || 'None'}${refBlock}`;
      break;
  }

  const { result: response, model: usedModel } = await executeTextWithSearchFallback<TextGenResponseLike>(
    role,
    Boolean(params.enableSearchGrounding),
    (ai, activeModel, useSearch) => {
      const config = {
        systemInstruction: [
          FILIPINO_STORYTELLING_CORE_SYSTEM_INSTRUCTION,
          params.settingsInstruction || '',
        ]
          .filter(Boolean)
          .join('\n\n'),
        thinkingConfig: { thinkingLevel: resolveThinkingLevelForModel(activeModel, ThinkingLevel.HIGH) },
        tools: useSearch ? [{ googleSearch: {} }] : undefined,
      };
      if (params.onStreamChunk) {
        return collectStreamedGenerateContent(
          ai.models.generateContentStream({ model: activeModel, contents: prompt, config }),
          { abortSignal: params.abortSignal, onChunk: params.onStreamChunk }
        );
      }
      return ai.models.generateContent({ model: activeModel, contents: prompt, config });
    },
    params.abortSignal
  );

  return {
    result: response.text ?? '',
    sources: extractGroundingSources(response),
    usage: extractAndRecordUsage(response, usedModel, role),
  };
}

/**
 * Analyzes a creator's script across 8 Filipino/Tagalog storytelling dimensions
 * without mutating the original script text.
 */
export async function runScriptStyleAnalysis(params: {
  title: string;
  content: string;
  videoType?: string;
  authorshipType: ScriptAuthorshipType;
  styleNotes?: string;
  existingProfile?: ScriptStyleProfile;
}): Promise<{
  observation: ScriptStyleObservation;
  synthesizedOverview: string;
  usage: AiUsageMetadata;
}> {
  const safeText = params.content.trim().slice(0, 18000);
  const priorSummary = params.existingProfile?.overviewSummary?.trim()
    ? `\nExisting Creator Voice Profile Summary (blend rather than overwrite blindly — remember different scripts can have different valid structures):\n${params.existingProfile.overviewSummary.trim()}`
    : '';

  const { result: response, model: usedModel } = await executeWithGeminiFailover(
    'analysis',
    FREE_TIER_TEXT_MODELS,
    (ai, activeModel) =>
      ai.models.generateContent({
        model: activeModel,
        contents: `Analyze the underlying Filipino/Tagalog/Taglish scripting and storytelling principles in this script. Do NOT reduce it to a rigid template or assume every script the creator writes must copy this exact sequence. Focus on concrete, reusable observations about HOW the creator communicates.\n\nTitle: ${params.title}\nFormat: ${params.videoType || 'Video Script'}\nProvenance: ${params.authorshipType}\nCreator Notes: ${params.styleNotes || 'None'}${priorSummary}\n\nSCRIPT:\n${safeText}`,
        config: {
          systemInstruction:
            'You are a linguistics and Filipino storytelling analyst. Describe the creator’s authentic Tagalog/Taglish language patterns, cadence, narrative transitions, concept simplification, emotional pacing, opening/ending habits, and notable avoidances accurately from the text provided.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              languagePatterns: {
                type: Type.STRING,
                description: 'How Tagalog and Taglish are blended (particles like kasi/diba/parang/eh, phrasing, formality level).',
              },
              storytellingStructure: {
                type: Type.STRING,
                description: 'Narrative flow and sequencing of ideas in this specific script.',
              },
              openingHooks: {
                type: Type.STRING,
                description: 'How the script opens and invites viewer curiosity or emotional connection.',
              },
              sentenceAndTone: {
                type: Type.STRING,
                description: 'Sentence length, spoken rhythm, intimacy, and conversational tone.',
              },
              transitions: {
                type: Type.STRING,
                description: 'How the creator bridges between personal/everyday stories and psychological explanations.',
              },
              conceptSimplification: {
                type: Type.STRING,
                description: 'How complex psychological ideas are made relatable and clear without textbook jargon.',
              },
              emotionalPacing: {
                type: Type.STRING,
                description: 'Emotional arc, pauses, build-up, vulnerability, and delivery cadence.',
              },
              endingsAndConclusions: {
                type: Type.STRING,
                description: 'How the script resolves or leaves the viewer reflecting.',
              },
              signaturePhrases: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Up to 6 short recurring expressions, connectors, or framing habits.',
              },
              avoidances: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Up to 5 generic/unnatural writing habits this script avoids.',
              },
              summary: {
                type: Type.STRING,
                description: '2-3 concise sentences capturing what makes this script feel distinctly written by this creator.',
              },
              synthesizedOverview: {
                type: Type.STRING,
                description: 'Updated 3-4 sentence holistic summary combining prior voice understanding (if any) with this script.',
              },
            },
            required: [
              'languagePatterns',
              'storytellingStructure',
              'openingHooks',
              'sentenceAndTone',
              'transitions',
              'conceptSimplification',
              'emotionalPacing',
              'endingsAndConclusions',
              'signaturePhrases',
              'avoidances',
              'summary',
              'synthesizedOverview',
            ],
          },
        },
      })
  );

  const parsed = JSON.parse(response.text || '{}') as Partial<ScriptStyleObservation> & {
    synthesizedOverview?: string;
  };

  const observation: ScriptStyleObservation = {
    languagePatterns: String(parsed.languagePatterns || '').trim(),
    storytellingStructure: String(parsed.storytellingStructure || '').trim(),
    openingHooks: String(parsed.openingHooks || '').trim(),
    sentenceAndTone: String(parsed.sentenceAndTone || '').trim(),
    transitions: String(parsed.transitions || '').trim(),
    conceptSimplification: String(parsed.conceptSimplification || '').trim(),
    emotionalPacing: String(parsed.emotionalPacing || '').trim(),
    endingsAndConclusions: String(parsed.endingsAndConclusions || '').trim(),
    signaturePhrases: Array.isArray(parsed.signaturePhrases)
      ? parsed.signaturePhrases.map((s) => String(s).trim()).filter(Boolean).slice(0, 6)
      : [],
    avoidances: Array.isArray(parsed.avoidances)
      ? parsed.avoidances.map((s) => String(s).trim()).filter(Boolean).slice(0, 5)
      : [],
    summary: String(parsed.summary || '').trim(),
    analyzedAt: new Date().toISOString(),
  };

  return {
    observation,
    synthesizedOverview: String(parsed.synthesizedOverview || observation.summary || '').trim(),
    usage: extractAndRecordUsage(response, usedModel, 'analysis'),
  };
}

/**
 * Compares an AI-generated script draft against the creator's manually edited version
 * to extract concrete storytelling, language, and tone preferences.
 */
export async function runScriptCorrectionLearning(params: {
  scriptTitle: string;
  beforeAiText: string;
  afterUserText: string;
  creatorNote?: string;
}): Promise<{
  learnedAdjustments: string[];
  avoidances: string[];
  usage: AiUsageMetadata;
}> {
  const beforeSnippet = params.beforeAiText.trim().slice(0, 9000);
  const afterSnippet = params.afterUserText.trim().slice(0, 9000);

  const { result: response, model: usedModel } = await executeWithGeminiFailover(
    'analysis',
    FREE_TIER_TEXT_MODELS,
    (ai, activeModel) =>
      ai.models.generateContent({
        model: activeModel,
        contents: `Compare the BEFORE (AI-generated draft) and AFTER (Creator's corrected Filipino/Tagalog version). Identify the specific stylistic, linguistic, structural, or tonal preferences revealed by the creator's edits.\n\nScript Title: ${params.scriptTitle}\nCreator's Note: ${params.creatorNote || 'None'}\n\n=== BEFORE (AI DRAFT) ===\n${beforeSnippet}\n\n=== AFTER (CREATOR EDITED) ===\n${afterSnippet}`,
        config: {
          systemInstruction:
            'You extract concise, actionable writing preference signals from before/after script edits. Focus on Tagalog/Taglish naturalness, tone, pacing, transitions, sentence length, hook/ending changes, and removed generic phrasing.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              learnedAdjustments: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '2 to 5 concrete, reusable rules describing what the creator prefers in future scripts.',
              },
              avoidances: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '1 to 4 specific phrasing, translation, or structural habits the creator removed or rejected.',
              },
            },
            required: ['learnedAdjustments', 'avoidances'],
          },
        },
      })
  );

  const parsed = JSON.parse(response.text || '{}') as {
    learnedAdjustments?: string[];
    avoidances?: string[];
  };

  return {
    learnedAdjustments: Array.isArray(parsed.learnedAdjustments)
      ? parsed.learnedAdjustments.map((s) => String(s).trim()).filter(Boolean).slice(0, 5)
      : [],
    avoidances: Array.isArray(parsed.avoidances)
      ? parsed.avoidances.map((s) => String(s).trim()).filter(Boolean).slice(0, 4)
      : [],
    usage: extractAndRecordUsage(response, usedModel, 'analysis'),
  };
}

export async function runCreativeStoryboardBreakdown(params: {
  scriptTitle: string;
  scriptContent: string;
  visualStyleNotes?: string;
  referenceContextText?: string;
  abortSignal?: AbortSignal;
}) {
  const { result: response, model: usedModel } = await executeWithGeminiFailover(
    'creative',
    FREE_TIER_TEXT_MODELS,
    (ai, activeModel) =>
      ai.models.generateContent({
        model: activeModel,
        contents: `Break down the following script/section into 3 to 6 minimalist black-and-white visual storyboard scenes suitable for a CuriousPsychty psychology video essay.\n\nTitle: ${params.scriptTitle}\nStyle Notes: ${params.visualStyleNotes || 'Minimalist monochrome line-art, silhouettes, high-contrast lighting, calm editorial pacing'}\n\n${params.referenceContextText || ''}\n\nScript / Section:\n${params.scriptContent.slice(0, 12000)}`,
        config: {
          systemInstruction:
            'You are a minimalist storyboard director for CuriousPsychty. Design clean monochrome visual scenes with clear camera angle, composition, lighting, and movement.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING, description: 'Short 2-5 word scene title (e.g. "The Beginning", "Quiet Doubt")' },
                durationSec: { type: Type.NUMBER, description: 'Recommended duration in seconds (3 to 15)' },
                narration: { type: Type.STRING, description: 'Exact or condensed voiceover narration line' },
                visualDescription: { type: Type.STRING, description: 'Detailed minimalist black-and-white visual scene' },
                characterOrObject: { type: Type.STRING, description: 'Primary subject, silhouette, or visual metaphor' },
                cameraAngle: { type: Type.STRING, description: 'Camera angle (e.g. Eye-level medium, Low angle wide, Top-down schematic)' },
                cameraMovement: { type: Type.STRING, description: 'Camera movement (e.g. Slow push-in, Static hold, Subtle pan)' },
                composition: { type: Type.STRING, description: 'Framing & composition (e.g. Rule of thirds, negative space left, centered symmetry)' },
                lighting: { type: Type.STRING, description: 'Lighting mood (e.g. Stark white rim light on #050505 void, soft top spotlight)' },
                animationDirection: { type: Type.STRING, description: 'Motion or animation timing note' },
                transition: { type: Type.STRING, description: 'Transition to next scene' },
                productionNotes: { type: Type.STRING, description: 'Audio, timing, or contrast notes' },
              },
              required: [
                'title',
                'durationSec',
                'narration',
                'visualDescription',
                'characterOrObject',
                'cameraAngle',
                'cameraMovement',
                'composition',
                'lighting',
                'animationDirection',
                'transition',
                'productionNotes',
              ],
            },
          },
        },
      }),
    params.abortSignal
  );

  const raw = (response.text ?? '[]').trim();
  const parsed = JSON.parse(raw) as Array<Omit<StoryboardScene, 'id' | 'sceneNumber'>>;
  return {
    scenes: Array.isArray(parsed) ? parsed : [],
    usage: extractAndRecordUsage(response, usedModel, 'creative'),
  };
}

// ============================================================================
// AGENT 2B: Individual Video Analytics AI Assistant (Free Tier + Backup Keys)
// ============================================================================
export async function runVideoAnalyticsAssistant(params: {
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  video: Record<string, unknown>;
  videoAnalytics?: unknown;
  channelOverview?: unknown;
  compareVideo?: Record<string, unknown> | null;
  savedNotes?: Array<{ title: string; content: string; createdAt: string }>;
  referenceContextText?: string;
  settingsInstruction?: string;
  abortSignal?: AbortSignal;
  onStreamChunk?: (chunkIndex: number, textLength: number) => void;
}) {
  const analyticsObj = params.videoAnalytics as
    | {
        audienceRetention?: {
          available?: boolean;
          points?: Array<{
            elapsedPercent: number;
            audienceWatchPercent: number;
            relativeRetentionPerformance: number | null;
          }>;
          highlights?: Array<{
            type: 'high' | 'low';
            elapsedPercent: number;
            audienceWatchPercent: number;
            title: string;
            detail: string;
          }>;
          unavailableReason?: string;
        };
      }
    | undefined;

  const retentionSummary = analyticsObj?.audienceRetention?.available
    ? `AUDIENCE RETENTION CURVE & HIGHLIGHTS (from YouTube Analytics API v2 elapsedVideoTimeRatio):
Highlights: ${JSON.stringify(analyticsObj.audienceRetention.highlights ?? [])}
Sampled Curve Points (% elapsed -> % watching): ${(analyticsObj.audienceRetention.points ?? [])
        .filter((_, idx, arr) => idx % Math.max(1, Math.floor(arr.length / 20)) === 0 || idx === arr.length - 1)
        .map(
          (p) =>
            `${p.elapsedPercent}%: ${p.audienceWatchPercent}%${
              p.relativeRetentionPerformance !== null ? ` (rel ${p.relativeRetentionPerformance.toFixed(2)})` : ''
            }`
        )
        .join(', ')}`
    : `AUDIENCE RETENTION: ${
        analyticsObj?.audienceRetention?.unavailableReason ||
        'Detailed elapsed-time audience retention curve is currently unavailable for this video.'
      }`;

  const systemInstruction = [
    'You are the dedicated YouTube Video Strategy & Analytics Assistant inside CuriousPsychty Personal AI Studio.',
    'Analyze ONLY the selected YouTube video and the verified metrics, metadata, audience retention, notes, and references supplied below.',
    'CRITICAL ANALYTICAL RULES:',
    '1. Separate OBSERVED DATA (exact numbers/dates/retention percentages/timestamps present in the payload) from POSSIBLE REASONS / HYPOTHESES.',
    '2. When analyzing Audience Retention, explicitly examine the intro hook retention (0%-10% elapsed), any observed High Retention plateaus/peaks, and steep Low Retention drop-offs (cite exact % elapsed and % watching), plus relative retention performance vs similar videos when present.',
    '3. Explain the concrete reasoning behind every recommendation, tying back to CuriousPsychty (Filipino/Taglish psychology, social skills, and self-understanding).',
    '4. Explicitly identify LIMITATIONS and MISSING INFORMATION (e.g. if Impressions, CTR, Retention Curve, or OAuth Analytics API v2 data is unavailable).',
    '5. NEVER claim that a single metric proves a specific cause (correlation does not prove causation).',
    '6. NEVER fabricate analytics numbers, retention timestamps, audience demographics, CTR, impressions, or traffic percentages not present in the context.',
    '',
    `SELECTED VIDEO METADATA:\n${JSON.stringify(params.video).slice(0, 4500)}`,
    params.videoAnalytics
      ? `SELECTED VIDEO ANALYTICS (YouTube Analytics API v2 filtered to this video):\n${JSON.stringify(params.videoAnalytics).slice(0, 6000)}`
      : 'SELECTED VIDEO ANALYTICS: YouTube Analytics API v2 OAuth data is currently unavailable; only public Data API v3 stats are present.',
    retentionSummary,
    params.channelOverview
      ? `CHANNEL CONTEXT & BENCHMARK OVERVIEW:\n${JSON.stringify(params.channelOverview).slice(0, 4000)}`
      : '',
    params.compareVideo
      ? `COMPARISON VIDEO FROM CHANNEL LIBRARY:\n${JSON.stringify(params.compareVideo).slice(0, 3500)}`
      : '',
    params.savedNotes && params.savedNotes.length > 0
      ? `SAVED NOTES & PREVIOUS ANALYSES FOR THIS VIDEO/PROJECT:\n${params.savedNotes
          .slice(0, 6)
          .map((n) => `- ${n.title} (${n.createdAt}): ${n.content.slice(0, 800)}`)
          .join('\n')}`
      : '',
    params.referenceContextText || '',
    params.settingsInstruction || '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const formattedContents = params.messages.slice(-12).map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));

  const { result: response, model: usedModel } = await executeWithGeminiFailover<TextGenResponseLike>(
    'analysis',
    FREE_TIER_TEXT_MODELS,
    (ai, activeModel) => {
      const config = {
        systemInstruction,
        thinkingConfig: { thinkingLevel: resolveThinkingLevelForModel(activeModel, ThinkingLevel.HIGH) },
      };
      if (params.onStreamChunk) {
        return collectStreamedGenerateContent(
          ai.models.generateContentStream({
            model: activeModel,
            contents: formattedContents,
            config,
          }),
          { abortSignal: params.abortSignal, onChunk: params.onStreamChunk }
        );
      }
      return ai.models.generateContent({
        model: activeModel,
        contents: formattedContents,
        config,
      });
    },
    params.abortSignal
  );

  return {
    text: response.text ?? '',
    usage: extractAndRecordUsage(response, usedModel, 'analysis'),
  };
}

// ============================================================================
// AGENT 4: Image Generation & Editing Agent
// ============================================================================
export type SupportedImageModel =
  | 'gemini-3.1-flash-lite-image'
  | 'gemini-nano-banana-2.1'
  | 'gemini-3-pro-image';

export type SupportedAspectRatio = '16:9' | '9:16' | '1:1' | '4:3' | '3:4';

export async function runImageGenerationAgent(params: {
  prompt: string;
  mode: 'generate' | 'edit' | 'variation';
  model?: SupportedImageModel;
  aspectRatio?: SupportedAspectRatio;
  imageSize?: '1K' | '2K';
  sourceImageUrl?: string;
  referenceImageUrls?: string[];
  brandIdentityMode?: boolean;
  abortSignal?: AbortSignal;
}) {
  const chosenModel: SupportedImageModel =
    params.model === 'gemini-nano-banana-2.1' || params.model === 'gemini-3-pro-image'
      ? params.model
      : 'gemini-3.1-flash-lite-image';

  const aspectRatio: SupportedAspectRatio = params.aspectRatio || '16:9';

  const parts: Array<Record<string, unknown>> = [];

  if (params.sourceImageUrl) {
    const inlineSource = resolveImageInputToInlineData(params.sourceImageUrl);
    if (inlineSource) {
      parts.push({ inlineData: inlineSource });
    }
  }

  if (params.referenceImageUrls && params.referenceImageUrls.length > 0) {
    for (const refUrl of params.referenceImageUrls.slice(0, 3)) {
      if (refUrl === params.sourceImageUrl) continue;
      const inlineRef = resolveImageInputToInlineData(refUrl);
      if (inlineRef) {
        parts.push({ inlineData: inlineRef });
      }
    }
  }

  const brandGuide =
    params.brandIdentityMode !== false
      ? 'Visual style baseline: CuriousPsychty minimalist black-and-white monochrome illustration / cinematic chiaroscuro aesthetic, stark obsidian shadows (#050505), luminous white rim lighting, subtle psychological symbolism, high visual clarity, clean negative space, zero garbled text.'
      : '';

  const hasRefs = Boolean(params.referenceImageUrls && params.referenceImageUrls.length > 0);
  const referenceGuide = hasRefs
    ? 'Reference usage: Use the attached reference image(s) strictly as visual, lighting, mood, or composition inspiration—generate an original thumbnail rather than copying the reference verbatim.'
    : '';

  const modeInstruction =
    params.mode === 'edit'
      ? `Edit the provided source image according to these exact instructions while preserving subject identity and visual continuity: ${params.prompt}`
      : params.mode === 'variation'
      ? `Create a fresh alternative composition / visual variation inspired by the provided concept and references: ${params.prompt}`
      : params.prompt;

  parts.push({
    text: [modeInstruction, referenceGuide, brandGuide].filter(Boolean).join('\n\n'),
  });

  const imageConfig: Record<string, string> = {
    aspectRatio,
  };
  if (
    (chosenModel === 'gemini-nano-banana-2.1' || chosenModel === 'gemini-3-pro-image') &&
    params.imageSize
  ) {
    imageConfig.imageSize = params.imageSize;
  }

  const { result: response, model: usedModel } = await executeWithGeminiFailover(
    'image',
    [chosenModel],
    (ai, activeModel) =>
      ai.models.generateContent({
        model: activeModel,
        contents: { parts },
        config: {
          imageConfig,
        },
      }),
    params.abortSignal
  );

  // Iterate ALL response parts to locate the image part (do not assume part[0] is image)
  const responseParts = response.candidates?.[0]?.content?.parts ?? [];
  let imageUrl = '';
  const textNotes: string[] = [];

  for (const part of responseParts) {
    if (part.inlineData?.data) {
      const buf = Buffer.from(part.inlineData.data, 'base64');
      if (buf.length > 0) {
        const mime = part.inlineData.mimeType || 'image/png';
        imageUrl = saveGeneratedImageBuffer(buf, mime);
      }
    } else if (part.text) {
      textNotes.push(part.text.trim());
    }
  }

  if (!imageUrl) {
    const fallbackNote = textNotes.join(' ').trim();
    throw Object.assign(
      new Error(
        fallbackNote
          ? `Image model returned text instead of an image: ${fallbackNote}`
          : 'Image generation returned an empty image payload. Try refining your prompt.'
      ),
      { status: 502 }
    );
  }

  return {
    imageUrl,
    model: usedModel,
    note: textNotes.join('\n').trim() || undefined,
    usage: extractAndRecordUsage(response, usedModel, 'image'),
  };
}

export async function runStoryboardSuggestionAgent(params: {
  sceneTitle?: string;
  visualDescription?: string;
  narration?: string;
  projectTitle?: string;
  projectDescription?: string;
  scriptExcerpt?: string;
  neighborSummary?: string;
  styleDirection?: string;
  abortSignal?: AbortSignal;
}) {
  const { result: response, model: usedModel } = await executeWithGeminiFailover(
    'creative',
    FREE_TIER_TEXT_MODELS,
    (ai, activeModel) =>
      ai.models.generateContent({
        model: activeModel,
        contents: [
          'Suggest a cohesive, cinematic visual scene and direction for CuriousPsychTy Studio (monochrome psychological storytelling).',
          params.projectTitle ? `Project: ${params.projectTitle} — ${params.projectDescription || ''}` : '',
          params.scriptExcerpt ? `Script excerpt:\n${params.scriptExcerpt.slice(0, 3000)}` : '',
          params.neighborSummary ? `Adjacent scenes:\n${params.neighborSummary}` : '',
          params.styleDirection ? `Style direction: ${params.styleDirection}` : '',
          `Current Scene Draft:\nTitle: ${params.sceneTitle || '(untitled)'}\nDescription: ${params.visualDescription || '(empty)'}\nNarration: ${params.narration || '(empty)'}`,
        ]
          .filter(Boolean)
          .join('\n\n'),
        config: {
          systemInstruction:
            'You are the Storyboard Director AI for CuriousPsychty. Return concise, practical suggestions that fit a black/white/charcoal visual essay.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              visualDescription: { type: Type.STRING },
              narration: { type: Type.STRING },
              characterOrObject: { type: Type.STRING },
              cameraAngle: { type: Type.STRING },
              cameraMovement: { type: Type.STRING },
              composition: { type: Type.STRING },
              lighting: { type: Type.STRING },
              durationSec: { type: Type.NUMBER },
              transition: { type: Type.STRING },
            },
            required: [
              'title',
              'visualDescription',
              'narration',
              'cameraAngle',
              'cameraMovement',
              'composition',
              'lighting',
              'durationSec',
            ],
          },
        },
      }),
    params.abortSignal
  );

  const parsed = JSON.parse((response.text ?? '{}').trim()) as Partial<StoryboardScene>;
  return {
    suggestion: parsed,
    usage: extractAndRecordUsage(response, usedModel, 'creative'),
  };
}

export async function runStoryboardChatAgent(params: {
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  projectSummary?: string;
  storyboardSummary?: string;
  referenceContextText?: string;
  abortSignal?: AbortSignal;
  onStreamChunk?: (chunkIndex: number, textLength: number) => void;
}) {
  const recent = params.messages.slice(-14).map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));

  const systemInstruction = [
    'You are the dedicated Storyboard AI Assistant for CuriousPsychTy Studio.',
    'You help the creator (CEO) plan scene flow, pacing, durations, camera angles, lighting, visual metaphors, and Reference Library image consistency.',
    'Respect that the user is the creative director: suggest options clearly without forcing destructive replacements of manual scenes or uploaded artwork.',
    params.projectSummary ? `ACTIVE PROJECT CONTEXT:\n${params.projectSummary}` : '',
    params.storyboardSummary ? `CURRENT STORYBOARD SCENES:\n${params.storyboardSummary}` : '',
    params.referenceContextText || '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const { result: response, model: usedModel } = await executeWithGeminiFailover<TextGenResponseLike>(
    'creative',
    FREE_TIER_TEXT_MODELS,
    (ai, activeModel) => {
      const config = {
        systemInstruction,
        thinkingConfig: {
          thinkingLevel: resolveThinkingLevelForModel(activeModel, ThinkingLevel.LOW),
        },
      };
      if (params.onStreamChunk) {
        return collectStreamedGenerateContent(
          ai.models.generateContentStream({
            model: activeModel,
            contents: recent,
            config,
          }),
          { abortSignal: params.abortSignal, onChunk: params.onStreamChunk }
        );
      }
      return ai.models.generateContent({
        model: activeModel,
        contents: recent,
        config,
      });
    },
    params.abortSignal
  );

  return {
    text: (response.text ?? '').trim(),
    usage: extractAndRecordUsage(response, usedModel, 'creative'),
  };
}

