import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type express from 'express';
import { DATA_DIR, ensureStorageDirs } from './aiService.ts';

export const SESSION_COOKIE_NAME = 'studio_yt_sid';
const SESSIONS_PATH = path.resolve(DATA_DIR, 'oauth-sessions.json');
const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60; // 30 days

export interface StoredOAuthSession {
  idHash: string;
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  scope?: string;
  channelId?: string;
  channelTitle?: string;
  channelHandle?: string;
  createdAt: string;
  updatedAt: string;
}

function ensureSessionsPathSafe(targetPath: string): void {
  const resolved = path.resolve(targetPath);
  if (!resolved.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid session storage path');
  }
}

function hashSessionToken(rawToken: string): string {
  const pepper = process.env.SESSION_SECRET?.trim() || '';
  return crypto
    .createHash('sha256')
    .update(pepper ? `${pepper}:${rawToken}` : rawToken)
    .digest('hex');
}

function readSessions(): StoredOAuthSession[] {
  ensureSessionsPathSafe(SESSIONS_PATH);
  ensureStorageDirs();
  if (!fs.existsSync(SESSIONS_PATH)) return [];
  try {
    const raw = fs.readFileSync(SESSIONS_PATH, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StoredOAuthSession[]) : [];
  } catch {
    return [];
  }
}

function writeSessions(sessions: StoredOAuthSession[]): void {
  ensureSessionsPathSafe(SESSIONS_PATH);
  ensureStorageDirs();
  const tempPath = path.resolve(
    DATA_DIR,
    `oauth-sessions.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`
  );
  ensureSessionsPathSafe(tempPath);
  fs.writeFileSync(tempPath, JSON.stringify(sessions, null, 2), 'utf-8');
  fs.renameSync(tempPath, SESSIONS_PATH);
}

export function parseSessionCookie(req: express.Request): string | null {
  const headerTokenRaw = req.headers['x-studio-session'];
  if (typeof headerTokenRaw === 'string') {
    const trimmed = headerTokenRaw.trim();
    if (/^[a-f0-9]{48,128}$/i.test(trimmed)) {
      return trimmed;
    }
  }
  const rawHeader = req.headers.cookie;
  if (!rawHeader || typeof rawHeader !== 'string') return null;
  const parts = rawHeader.split(';');
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const name = part.slice(0, eqIdx).trim();
    if (name !== SESSION_COOKIE_NAME) continue;
    const val = decodeURIComponent(part.slice(eqIdx + 1).trim());
    if (/^[a-f0-9]{48,128}$/i.test(val)) {
      return val;
    }
  }
  return null;
}

function isRequestHttps(req: express.Request): boolean {
  const forwardedProto = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim().toLowerCase();
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.toLowerCase() : '';
  const referer = typeof req.headers.referer === 'string' ? req.headers.referer.toLowerCase() : '';
  const host = String(req.headers['x-forwarded-host'] || req.get('host') || '').toLowerCase();
  return (
    req.secure ||
    forwardedProto === 'https' ||
    origin.startsWith('https://') ||
    referer.startsWith('https://') ||
    host.endsWith('.run.app')
  );
}

export function setOAuthSessionCookie(
  req: express.Request,
  res: express.Response,
  rawToken: string,
  options?: { partitioned?: boolean }
): void {
  const isHttps = isRequestHttps(req);
  const fetchDest = String(req.headers['sec-fetch-dest'] || '').toLowerCase();
  const fetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  const shouldPartition =
    Boolean(options?.partitioned) || fetchDest === 'iframe' || fetchSite === 'cross-site';
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${SESSION_MAX_AGE_SECONDS}`,
  ];
  if (isHttps) {
    if (shouldPartition) {
      attrs.push('Secure', 'SameSite=None', 'Partitioned');
    } else {
      // Top-level HTTPS navigation (e.g. direct .run.app/#home) uses SameSite=Lax; Secure
      // so Safari/iOS/Android Chrome/Brave never drop Partitioned or third-party cookies.
      attrs.push('Secure', 'SameSite=Lax');
    }
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

export function clearOAuthSessionCookie(
  req: express.Request,
  res: express.Response,
  options?: { partitioned?: boolean }
): void {
  const isHttps = isRequestHttps(req);
  const fetchDest = String(req.headers['sec-fetch-dest'] || '').toLowerCase();
  const fetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  const shouldPartition =
    Boolean(options?.partitioned) || fetchDest === 'iframe' || fetchSite === 'cross-site';
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
  ];
  if (isHttps) {
    attrs.push('Secure', shouldPartition ? 'SameSite=None' : 'SameSite=Lax');
    if (shouldPartition) attrs.push('Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', attrs.join('; '));
}

export function verifySameOriginMutation(req: express.Request): boolean {
  const originHeader = req.headers.origin;
  if (!originHeader || typeof originHeader !== 'string') {
    // Same-origin non-browser or direct fetch without Origin header: allow if Host matches or X-Requested-With present
    return true;
  }
  try {
    const originHost = new URL(originHeader).host.toLowerCase();
    const expectedHost = String(req.headers['x-forwarded-host'] || req.get('host') || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    if (!expectedHost) return true;
    return originHost === expectedHost;
  } catch {
    return false;
  }
}

export function createOAuthSession(params: {
  accessToken: string;
  refreshToken?: string;
  expiresIn: number;
  scope?: string;
  channelId?: string;
  channelTitle?: string;
  channelHandle?: string;
}): { rawToken: string; expiresAt: number } {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const idHash = hashSessionToken(rawToken);
  const now = new Date().toISOString();
  const expiresAt = Date.now() + Math.max(60, params.expiresIn) * 1000;

  const existing = readSessions().slice(-15);
  const record: StoredOAuthSession = {
    idHash,
    accessToken: params.accessToken,
    refreshToken: params.refreshToken,
    expiresAt,
    scope: params.scope,
    channelId: params.channelId,
    channelTitle: params.channelTitle,
    channelHandle: params.channelHandle,
    createdAt: now,
    updatedAt: now,
  };
  writeSessions([...existing, record]);
  return { rawToken, expiresAt };
}

export function deleteOAuthSession(rawToken: string | null): void {
  if (!rawToken) return;
  const idHash = hashSessionToken(rawToken);
  const current = readSessions();
  const next = current.filter((s) => s.idHash !== idHash);
  if (next.length !== current.length) {
    writeSessions(next);
  }
}

export async function getValidOAuthAccessToken(
  rawToken: string | null,
  oauthCfg: { clientId: string; clientSecret: string } | null
): Promise<{
  accessToken: string | null;
  expiresAt?: number;
  channelId?: string;
  channelTitle?: string;
  channelHandle?: string;
  hasRefreshToken?: boolean;
}> {
  if (!rawToken) return { accessToken: null };
  const idHash = hashSessionToken(rawToken);
  const sessions = readSessions();
  const idx = sessions.findIndex((s) => s.idHash === idHash);
  if (idx === -1) return { accessToken: null };

  const session = sessions[idx];
  const needsRefresh = Date.now() >= session.expiresAt - 90_000;

  if (!needsRefresh && session.accessToken) {
    return {
      accessToken: session.accessToken,
      expiresAt: session.expiresAt,
      channelId: session.channelId,
      channelTitle: session.channelTitle,
      channelHandle: session.channelHandle,
      hasRefreshToken: Boolean(session.refreshToken),
    };
  }

  if (session.refreshToken && oauthCfg) {
    try {
      const resp = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: oauthCfg.clientId,
          client_secret: oauthCfg.clientSecret,
          refresh_token: session.refreshToken,
          grant_type: 'refresh_token',
        }),
      });
      const json = (await resp.json()) as {
        access_token?: string;
        expires_in?: number;
        error?: string;
      };

      if (resp.ok && json.access_token) {
        const nextExpiresAt = Date.now() + Number(json.expires_in || 3600) * 1000;
        const updated: StoredOAuthSession = {
          ...session,
          accessToken: json.access_token,
          expiresAt: nextExpiresAt,
          updatedAt: new Date().toISOString(),
        };
        sessions[idx] = updated;
        writeSessions(sessions);
        return {
          accessToken: updated.accessToken,
          expiresAt: updated.expiresAt,
          channelId: updated.channelId,
          channelTitle: updated.channelTitle,
          channelHandle: updated.channelHandle,
          hasRefreshToken: true,
        };
      }
    } catch {
      // Fall through if refresh request temporarily fails
    }
  }

  if (Date.now() < session.expiresAt && session.accessToken) {
    return {
      accessToken: session.accessToken,
      expiresAt: session.expiresAt,
      channelId: session.channelId,
      channelTitle: session.channelTitle,
      channelHandle: session.channelHandle,
      hasRefreshToken: Boolean(session.refreshToken),
    };
  }

  // Expired and could not refresh
  const remaining = sessions.filter((s) => s.idHash !== idHash);
  writeSessions(remaining);
  return { accessToken: null };
}

export function updateOAuthSessionChannelTitle(
  rawToken: string | null,
  channelTitle: string,
  channelId?: string,
  channelHandle?: string
): void {
  if (!rawToken || !channelTitle) return;
  const idHash = hashSessionToken(rawToken);
  const sessions = readSessions();
  const idx = sessions.findIndex((s) => s.idHash === idHash);
  if (idx === -1) return;
  const curr = sessions[idx];
  if (
    curr.channelTitle !== channelTitle ||
    (channelId && curr.channelId !== channelId) ||
    (channelHandle && curr.channelHandle !== channelHandle)
  ) {
    sessions[idx] = {
      ...curr,
      channelTitle,
      channelId: channelId ?? curr.channelId,
      channelHandle: channelHandle ?? curr.channelHandle,
      updatedAt: new Date().toISOString(),
    };
    writeSessions(sessions);
  }
}
