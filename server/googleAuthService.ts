import crypto from 'crypto';
import type express from 'express';
import fs from 'fs';
import path from 'path';

export type AuthPlatform = 'web' | 'android';

export interface VerifiedGoogleClaims {
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string;
  givenName?: string;
  familyName?: string;
  picture?: string;
  aud: string;
  iss: string;
  exp: number;
  iat?: number;
}

export interface StoredGoogleUser {
  id: string;
  googleSub: string;
  email: string;
  emailVerified: boolean;
  name: string;
  givenName?: string;
  familyName?: string;
  picture?: string;
  platforms: AuthPlatform[];
  createdAt: string;
  lastSignInAt: string;
}

export interface PublicGoogleUser {
  id: string;
  email: string;
  name: string;
  givenName?: string;
  familyName?: string;
  picture?: string;
  platforms: AuthPlatform[];
  createdAt: string;
  lastSignInAt: string;
}

interface StoredAppSession {
  tokenHash: string;
  userId: string;
  googleSub: string;
  platform: AuthPlatform;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: number;
}

interface UsersAuthStoreFile {
  version: 1;
  usersBySub: Record<string, StoredGoogleUser>;
  sessionsByHash: Record<string, StoredAppSession>;
}

const DEFAULT_STORE_PATH = path.resolve(process.cwd(), 'data', 'users-auth.json');
const AUTH_COOKIE_NAME = 'studio_auth_sid';
const BEARER_PREFIX = 'stauth_';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days
const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const VALID_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);
const CLOCK_SKEW_SECONDS = 60;

interface CachedJwks {
  keys: Array<crypto.JsonWebKey & { kid?: string; alg?: string; use?: string }>;
  expiresAt: number;
  fetchedAt: number;
}

let jwksCache: CachedJwks | null = null;

function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function canonicalUserIdFromSub(sub: string): string {
  return `usr_${crypto.createHash('sha256').update(`google:${sub}`).digest('hex').slice(0, 16)}`;
}

function base64UrlToBuffer(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(padLen), 'base64');
}

function safeJsonParse<T>(raw: string): T | null {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function getGoogleSignInServerConfig(): {
  webClientId: string;
  androidClientId: string;
  allowedClientIds: string[];
  configured: boolean;
} {
  // Match existing YouTube OAuth env var resolution order without creating/replacing credentials
  const webClientId = String(
    process.env.GOOGLE_CLIENT_ID ||
      process.env.YOUTUBE_CLIENT_ID ||
      process.env.CLIENT_ID ||
      process.env.OAUTH_CLIENT_ID ||
      ''
  ).trim();
  const androidClientId = String(process.env.GOOGLE_ANDROID_CLIENT_ID || '').trim();
  const extraRaw = String(process.env.GOOGLE_ALLOWED_CLIENT_IDS || '').trim();
  const extraIds = extraRaw
    ? extraRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  const unique = Array.from(
    new Set([webClientId, androidClientId, ...extraIds].filter(Boolean))
  );

  return {
    webClientId,
    androidClientId,
    allowedClientIds: unique,
    configured: Boolean(webClientId),
  };
}

/**
 * Resolves the actual running request origin without silently substituting the
 * AI Studio dev/preview APP_URL when accessed from another host or custom domain.
 */
export function resolvePublicOrigin(req: express.Request): string {
  const originHeader = String(req.headers.origin || '').trim();
  if (originHeader && /^https?:\/\/[^/\s]+$/i.test(originHeader)) {
    return originHeader.replace(/\/+$/, '');
  }

  const forwardedHost = String(req.headers['x-forwarded-host'] || '')
    .split(',')[0]
    .trim();
  const host = forwardedHost || String(req.headers.host || '').split(',')[0].trim();
  const protoHeader = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();

  const isLoopback = /^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(host);
  if (host && !isLoopback) {
    const proto =
      protoHeader === 'http' || protoHeader === 'https'
        ? protoHeader
        : host.endsWith('.run.app')
        ? 'https'
        : req.protocol || 'https';
    return `${proto}://${host}`;
  }

  const envUrl = String(process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (envUrl && envUrl !== 'MY_APP_URL' && /^https?:\/\//i.test(envUrl)) {
    return envUrl;
  }

  const proto = protoHeader || req.protocol || 'http';
  return `${proto}://${host || 'localhost:3000'}`;
}

interface OriginCheckCacheEntry {
  authorized: boolean;
  status: number;
  reason?: string;
  checkedAt: number;
}

const originCheckCache = new Map<string, OriginCheckCacheEntry>();
const ORIGIN_CHECK_TTL_MS = 30_000;

/**
 * Probes Google Identity Services' status endpoint for the exact given origin
 * so the UI can report the exact missing Authorized JavaScript Origin if Google returns 403.
 */
export async function checkGoogleOriginAuthorization(
  rawOrigin: string
): Promise<{
  checked: boolean;
  authorized: boolean;
  status: number;
  origin: string;
  reason?: string;
}> {
  const cfg = getGoogleSignInServerConfig();
  let normalizedOrigin = '';
  try {
    const parsed = new URL(rawOrigin);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('Invalid scheme');
    }
    normalizedOrigin = parsed.origin;
  } catch {
    return {
      checked: false,
      authorized: false,
      status: 400,
      origin: rawOrigin,
      reason: 'Invalid origin format.',
    };
  }

  if (!cfg.configured || !cfg.webClientId) {
    return {
      checked: false,
      authorized: false,
      status: 503,
      origin: normalizedOrigin,
      reason: 'GOOGLE_CLIENT_ID is not configured on the server.',
    };
  }

  const cacheKey = `${cfg.webClientId}|${normalizedOrigin}`;
  const cached = originCheckCache.get(cacheKey);
  if (cached && Date.now() - cached.checkedAt < ORIGIN_CHECK_TTL_MS) {
    return {
      checked: true,
      authorized: cached.authorized,
      status: cached.status,
      origin: normalizedOrigin,
      reason: cached.reason,
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const url = `https://accounts.google.com/gsi/status?client_id=${encodeURIComponent(
      cfg.webClientId
    )}&as=origin_check`;
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Origin: normalizedOrigin,
        Referer: `${normalizedOrigin}/`,
      },
      signal: controller.signal,
    });
    const authorized = res.status === 200;
    const reason = authorized
      ? undefined
      : res.status === 403
      ? `Origin "${normalizedOrigin}" is not registered under Authorized JavaScript origins for this Google OAuth Web Client ID.`
      : `Google Identity Services returned HTTP ${res.status} for origin "${normalizedOrigin}".`;
    originCheckCache.set(cacheKey, {
      authorized,
      status: res.status,
      reason,
      checkedAt: Date.now(),
    });
    return {
      checked: true,
      authorized,
      status: res.status,
      origin: normalizedOrigin,
      reason,
    };
  } catch {
    return {
      checked: false,
      authorized: true, // Do not block button if probe itself fails due to transient network error
      status: 0,
      origin: normalizedOrigin,
    };
  } finally {
    clearTimeout(timeout);
  }
}

function isSecureRequest(req: express.Request): boolean {
  const protoHeader = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  if (protoHeader === 'https') return true;
  if (req.secure) return true;
  const appUrl = String(process.env.APP_URL || '').trim().toLowerCase();
  return appUrl.startsWith('https://');
}

function parseCookies(req: express.Request): Record<string, string> {
  const header = String(req.headers.cookie || '');
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export function extractAppAuthToken(req: express.Request): string | null {
  const cookies = parseCookies(req);
  const fromCookie = cookies[AUTH_COOKIE_NAME];
  if (fromCookie && fromCookie.startsWith(BEARER_PREFIX) && fromCookie.length >= 24) {
    return fromCookie;
  }
  const authHeader = String(req.headers.authorization || '').trim();
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token.startsWith(BEARER_PREFIX) && token.length >= 24) {
      return token;
    }
  }
  return null;
}

export function setAppAuthCookie(req: express.Request, res: express.Response, rawToken: string): void {
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  const secure = isSecureRequest(req);
  const parts = [
    `${AUTH_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSec}`,
  ];
  if (secure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

export function clearAppAuthCookie(req: express.Request, res: express.Response): void {
  const secure = isSecureRequest(req);
  const parts = [`${AUTH_COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (secure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

function readStore(storePath = DEFAULT_STORE_PATH): UsersAuthStoreFile {
  const empty: UsersAuthStoreFile = {
    version: 1,
    usersBySub: {},
    sessionsByHash: {},
  };
  try {
    if (!fs.existsSync(storePath)) return empty;
    const raw = fs.readFileSync(storePath, 'utf8');
    const parsed = safeJsonParse<UsersAuthStoreFile>(raw);
    if (!parsed || typeof parsed !== 'object') return empty;
    return {
      version: 1,
      usersBySub:
        parsed.usersBySub && typeof parsed.usersBySub === 'object' ? parsed.usersBySub : {},
      sessionsByHash:
        parsed.sessionsByHash && typeof parsed.sessionsByHash === 'object'
          ? parsed.sessionsByHash
          : {},
    };
  } catch {
    return empty;
  }
}

function writeStore(store: UsersAuthStoreFile, storePath = DEFAULT_STORE_PATH): void {
  const dir = path.dirname(storePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  // Prune expired sessions before writing
  const now = Date.now();
  for (const [hash, session] of Object.entries(store.sessionsByHash)) {
    if (!session || typeof session.expiresAt !== 'number' || session.expiresAt <= now) {
      delete store.sessionsByHash[hash];
    }
  }
  const tmpPath = `${storePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, storePath);
}

export function toPublicGoogleUser(user: StoredGoogleUser): PublicGoogleUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    givenName: user.givenName,
    familyName: user.familyName,
    picture: user.picture,
    platforms: [...user.platforms],
    createdAt: user.createdAt,
    lastSignInAt: user.lastSignInAt,
  };
}

function parseMaxAgeMs(cacheControlHeader: string | null): number {
  if (!cacheControlHeader) return 1000 * 60 * 60;
  const match = cacheControlHeader.match(/max-age=(\d+)/i);
  if (!match) return 1000 * 60 * 60;
  const seconds = Number(match[1]);
  if (!Number.isFinite(seconds) || seconds <= 0) return 1000 * 60 * 60;
  return Math.min(Math.max(seconds, 60), 60 * 60 * 24) * 1000;
}

async function fetchGoogleJwks(forceRefresh = false): Promise<CachedJwks['keys']> {
  const now = Date.now();
  if (
    !forceRefresh &&
    jwksCache &&
    jwksCache.expiresAt > now &&
    jwksCache.keys.length > 0
  ) {
    return jwksCache.keys;
  }
  // Avoid hammering Google JWKS on repeated forged kid values
  if (forceRefresh && jwksCache && now - jwksCache.fetchedAt < 30_000) {
    return jwksCache.keys;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(GOOGLE_JWKS_URL, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Failed to fetch Google signing keys (HTTP ${res.status}).`);
    }
    const body = (await res.json()) as { keys?: CachedJwks['keys'] };
    const keys = Array.isArray(body?.keys) ? body.keys : [];
    if (keys.length === 0) {
      throw new Error('Google signing keys response was empty.');
    }
    const maxAgeMs = parseMaxAgeMs(res.headers.get('cache-control'));
    jwksCache = {
      keys,
      fetchedAt: now,
      expiresAt: now + maxAgeMs,
    };
    return keys;
  } finally {
    clearTimeout(timeout);
  }
}

export class GoogleIdTokenError extends Error {
  status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.name = 'GoogleIdTokenError';
    this.status = status;
  }
}

/**
 * Cryptographically verifies a Google ID token (JWT) issued by Google Identity Services (web)
 * or Android Credential Manager (native APK) against Google's official RS256 JWKS.
 */
export async function verifyGoogleIdToken(
  idToken: string,
  allowedClientIds?: string[]
): Promise<VerifiedGoogleClaims> {
  const trimmed = String(idToken || '').trim();
  if (!trimmed || trimmed.length > 8192) {
    throw new GoogleIdTokenError('Missing or invalid Google ID token.', 400);
  }

  const parts = trimmed.split('.');
  if (parts.length !== 3 || parts.some((p) => !p)) {
    throw new GoogleIdTokenError('Malformed Google ID token.', 401);
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = safeJsonParse<{ alg?: string; kid?: string; typ?: string }>(
    base64UrlToBuffer(headerB64).toString('utf8')
  );
  const payload = safeJsonParse<Record<string, unknown>>(
    base64UrlToBuffer(payloadB64).toString('utf8')
  );

  if (!header || !payload) {
    throw new GoogleIdTokenError('Unreadable Google ID token payload.', 401);
  }
  if (header.alg !== 'RS256' || !header.kid || typeof header.kid !== 'string') {
    throw new GoogleIdTokenError('Unsupported Google ID token signature algorithm.', 401);
  }

  const expectedAudiences =
    allowedClientIds && allowedClientIds.length > 0
      ? allowedClientIds
      : getGoogleSignInServerConfig().allowedClientIds;

  if (expectedAudiences.length === 0) {
    throw new GoogleIdTokenError(
      'Google Sign-In is not configured on the server (missing GOOGLE_CLIENT_ID).',
      503
    );
  }

  // Locate signing key (refresh once if kid rotated)
  let keys = await fetchGoogleJwks(false);
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    keys = await fetchGoogleJwks(true);
    jwk = keys.find((k) => k.kid === header.kid);
  }
  if (!jwk) {
    throw new GoogleIdTokenError('Google ID token signing key could not be verified.', 401);
  }

  let signatureValid = false;
  try {
    const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
    const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'utf8');
    const signature = base64UrlToBuffer(signatureB64);
    signatureValid = crypto.verify('RSA-SHA256', signingInput, publicKey, signature);
  } catch {
    signatureValid = false;
  }

  if (!signatureValid) {
    throw new GoogleIdTokenError('Invalid Google ID token signature.', 401);
  }

  const iss = typeof payload.iss === 'string' ? payload.iss : '';
  if (!VALID_ISSUERS.has(iss)) {
    throw new GoogleIdTokenError('Invalid Google ID token issuer.', 401);
  }

  const aud = typeof payload.aud === 'string' ? payload.aud : '';
  if (!aud || !expectedAudiences.includes(aud)) {
    throw new GoogleIdTokenError('Google ID token audience does not match this app.', 401);
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const exp = typeof payload.exp === 'number' ? payload.exp : Number(payload.exp);
  if (!Number.isFinite(exp) || exp + CLOCK_SKEW_SECONDS <= nowSec) {
    throw new GoogleIdTokenError('Google ID token has expired. Please sign in again.', 401);
  }

  const nbf = payload.nbf !== undefined ? Number(payload.nbf) : undefined;
  if (nbf !== undefined && Number.isFinite(nbf) && nbf - CLOCK_SKEW_SECONDS > nowSec) {
    throw new GoogleIdTokenError('Google ID token is not yet valid.', 401);
  }

  const sub = typeof payload.sub === 'string' ? payload.sub.trim() : '';
  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  const emailVerified = payload.email_verified === true || payload.email_verified === 'true';

  if (!sub || !email) {
    throw new GoogleIdTokenError('Google ID token is missing required identity claims.', 401);
  }
  if (!emailVerified) {
    throw new GoogleIdTokenError('Google account email must be verified to sign in.', 401);
  }

  const name =
    typeof payload.name === 'string' && payload.name.trim()
      ? payload.name.trim()
      : email.split('@')[0] || 'Creator';
  const givenName =
    typeof payload.given_name === 'string' && payload.given_name.trim()
      ? payload.given_name.trim()
      : undefined;
  const familyName =
    typeof payload.family_name === 'string' && payload.family_name.trim()
      ? payload.family_name.trim()
      : undefined;
  const picture =
    typeof payload.picture === 'string' && /^https:\/\//i.test(payload.picture.trim())
      ? payload.picture.trim()
      : undefined;

  return {
    sub,
    email,
    emailVerified: true,
    name,
    givenName,
    familyName,
    picture,
    aud,
    iss,
    exp,
    iat: typeof payload.iat === 'number' ? payload.iat : undefined,
  };
}

/**
 * Upserts a Google user strictly keyed by canonical immutable Google `sub`
 * so the same Google account signing in on Web and Android APK maps to ONE account.
 */
export function upsertGoogleUserAndCreateSession(
  claims: VerifiedGoogleClaims,
  platform: AuthPlatform,
  storePath = DEFAULT_STORE_PATH
): {
  user: PublicGoogleUser;
  isNewUser: boolean;
  rawSessionToken: string;
  expiresAt: string;
} {
  const store = readStore(storePath);
  const nowIso = new Date().toISOString();
  const existing = store.usersBySub[claims.sub];
  const isNewUser = !existing;

  const platforms = existing
    ? Array.from(new Set<AuthPlatform>([...existing.platforms, platform]))
    : [platform];

  const record: StoredGoogleUser = {
    id: existing?.id || canonicalUserIdFromSub(claims.sub),
    googleSub: claims.sub,
    email: claims.email,
    emailVerified: claims.emailVerified,
    name: claims.name || existing?.name || claims.email,
    givenName: claims.givenName ?? existing?.givenName,
    familyName: claims.familyName ?? existing?.familyName,
    picture: claims.picture ?? existing?.picture,
    platforms,
    createdAt: existing?.createdAt || nowIso,
    lastSignInAt: nowIso,
  };

  store.usersBySub[claims.sub] = record;

  const rawSessionToken = `${BEARER_PREFIX}${crypto.randomBytes(32).toString('base64url')}`;
  const tokenHash = hashToken(rawSessionToken);
  const expiresAtMs = Date.now() + SESSION_TTL_MS;

  store.sessionsByHash[tokenHash] = {
    tokenHash,
    userId: record.id,
    googleSub: record.googleSub,
    platform,
    createdAt: nowIso,
    lastUsedAt: nowIso,
    expiresAt: expiresAtMs,
  };

  writeStore(store, storePath);

  return {
    user: toPublicGoogleUser(record),
    isNewUser,
    rawSessionToken,
    expiresAt: new Date(expiresAtMs).toISOString(),
  };
}

export function resolveAppAuthSession(
  rawToken: string | null,
  storePath = DEFAULT_STORE_PATH
): { authenticated: true; user: PublicGoogleUser; platform: AuthPlatform; expiresAt: string } | { authenticated: false; user: null } {
  if (!rawToken || !rawToken.startsWith(BEARER_PREFIX)) {
    return { authenticated: false, user: null };
  }
  const store = readStore(storePath);
  const tokenHash = hashToken(rawToken);
  const session = store.sessionsByHash[tokenHash];
  if (!session || session.expiresAt <= Date.now()) {
    if (session) {
      delete store.sessionsByHash[tokenHash];
      writeStore(store, storePath);
    }
    return { authenticated: false, user: null };
  }
  const user = store.usersBySub[session.googleSub];
  if (!user) {
    delete store.sessionsByHash[tokenHash];
    writeStore(store, storePath);
    return { authenticated: false, user: null };
  }
  return {
    authenticated: true,
    user: toPublicGoogleUser(user),
    platform: session.platform,
    expiresAt: new Date(session.expiresAt).toISOString(),
  };
}

export function revokeAppAuthSession(rawToken: string | null, storePath = DEFAULT_STORE_PATH): void {
  if (!rawToken) return;
  const store = readStore(storePath);
  const tokenHash = hashToken(rawToken);
  if (store.sessionsByHash[tokenHash]) {
    delete store.sessionsByHash[tokenHash];
    writeStore(store, storePath);
  }
}
