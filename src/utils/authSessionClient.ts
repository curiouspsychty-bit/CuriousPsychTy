import { getCachedYouTubeAccessToken } from '../firebase.ts';

const OAUTH_SESSION_HANDLE_KEY = 'studio_oauth_session_handle';
const OAUTH_RETURN_HASH_KEY = 'studio_oauth_return_hash';

export function getStoredOAuthSessionHandle(): string {
  try {
    const val = sessionStorage.getItem(OAUTH_SESSION_HANDLE_KEY) || '';
    return /^[a-f0-9]{48,128}$/i.test(val) ? val : '';
  } catch {
    return '';
  }
}

export function setStoredOAuthSessionHandle(handle: string | null | undefined): void {
  try {
    if (handle && /^[a-f0-9]{48,128}$/i.test(handle)) {
      sessionStorage.setItem(OAUTH_SESSION_HANDLE_KEY, handle);
    } else {
      sessionStorage.removeItem(OAUTH_SESSION_HANDLE_KEY);
    }
  } catch {
    // Ignore storage restrictions cleanly
  }
}

export function getOAuthSessionHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  const handle = getStoredOAuthSessionHandle();
  if (handle) {
    headers['X-Studio-Session'] = handle;
  }
  const inMemoryToken = getCachedYouTubeAccessToken();
  if (inMemoryToken) {
    headers.Authorization = `Bearer ${inMemoryToken}`;
  }
  return headers;
}

export function saveOAuthReturnHash(hash: string): void {
  const safeHash = /^#[a-z0-9_-]+$/i.test(hash) ? hash : '#analytics';
  try {
    sessionStorage.setItem(OAUTH_RETURN_HASH_KEY, safeHash);
    localStorage.setItem(OAUTH_RETURN_HASH_KEY, safeHash);
  } catch {
    // Ignore storage restrictions
  }
}

export function getPreferredAppWebUrl(): string {
  const fallback = 'https://ais-dev-kc3ky54mkrf2rejswx2icn-763701182866.asia-northeast1.run.app';
  if (typeof window !== 'undefined' && window.location.origin.includes('.run.app')) {
    return window.location.origin;
  }
  return fallback;
}
