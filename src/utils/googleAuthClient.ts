import type { AuthPlatform, GoogleAuthUser } from '../types/studio.ts';

/**
 * Optional JS bridge injected by a native Android APK using Android Credential Manager.
 * Never run Google Sign-In inside a raw embedded WebView — the native host should
 * invoke CredentialManager / GetGoogleIdOption and return the verified ID token JWT here.
 */
export interface NativeAndroidGoogleAuthBridge {
  requestGoogleIdToken: () => Promise<string | { idToken: string }>;
  signOut?: () => Promise<void> | void;
}

export interface GoogleIdentityCredentialResponse {
  credential?: string;
  select_by?: string;
  clientId?: string;
}

interface GoogleIdentityAccountsId {
  initialize: (config: {
    client_id: string;
    callback: (response: GoogleIdentityCredentialResponse) => void;
    ux_mode?: 'popup' | 'redirect';
    auto_select?: boolean;
    cancel_on_tap_outside?: boolean;
    context?: 'signin' | 'signup' | 'use';
    use_fedcm_for_prompt?: boolean;
    use_fedcm_for_button?: boolean;
  }) => void;
  renderButton: (
    parent: HTMLElement,
    options: {
      type?: 'standard' | 'icon';
      theme?: 'outline' | 'filled_blue' | 'filled_black';
      size?: 'large' | 'medium' | 'small';
      text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
      shape?: 'rectangular' | 'pill' | 'circle' | 'square';
      logo_alignment?: 'left' | 'center';
      width?: number | string;
    }
  ) => void;
  disableAutoSelect?: () => void;
  cancel?: () => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: GoogleIdentityAccountsId;
      };
    };
    CuriousPsychTyNativeAuth?: NativeAndroidGoogleAuthBridge;
  }
}

const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';

// In-memory only session token fallback for cross-site iframe contexts where third-party cookies may be blocked.
// Never persisted in localStorage or sessionStorage.
let inMemoryAppAuthToken: string | null = null;
let gisLoadPromise: Promise<GoogleIdentityAccountsId> | null = null;

export function setInMemoryAppAuthToken(token: string | null): void {
  inMemoryAppAuthToken = token && token.startsWith('stauth_') ? token : null;
}

export function getAppAuthHeaders(): Record<string, string> {
  if (!inMemoryAppAuthToken) return {};
  return { Authorization: `Bearer ${inMemoryAppAuthToken}` };
}

/**
 * Returns true if running inside a native Android APK wrapper that injected
 * `window.CuriousPsychTyNativeAuth` (backed by Android Credential Manager).
 */
export function hasNativeAndroidAuthBridge(): boolean {
  if (typeof window === 'undefined') return false;
  return typeof window.CuriousPsychTyNativeAuth?.requestGoogleIdToken === 'function';
}

/**
 * Detects an embedded Android/iOS WebView where Google blocks embedded web sign-in.
 */
export function isEmbeddedWebView(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isAndroidWebView = /\bwv\b/i.test(ua) || (/Android/i.test(ua) && /Version\/[\d.]+/i.test(ua) && !/Chrome\/[\d.]+ Mobile Safari/i.test(ua));
  const isIosWebView = /(iPhone|iPod|iPad)/i.test(ua) && !/Safari/i.test(ua);
  return isAndroidWebView || isIosWebView;
}

/**
 * Loads Google Identity Services (https://accounts.google.com/gsi/client) once.
 */
export function loadGoogleIdentityServices(): Promise<GoogleIdentityAccountsId> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('Google Sign-In is only available in the browser.'));
  }
  if (window.google?.accounts?.id) {
    return Promise.resolve(window.google.accounts.id);
  }
  if (gisLoadPromise) return gisLoadPromise;

  gisLoadPromise = new Promise<GoogleIdentityAccountsId>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${GIS_SCRIPT_SRC}"]`
    );

    const onReady = () => {
      if (window.google?.accounts?.id) {
        resolve(window.google.accounts.id);
      } else {
        gisLoadPromise = null;
        reject(new Error('Google Identity Services loaded without accounts.id.'));
      }
    };

    const onError = () => {
      gisLoadPromise = null;
      reject(new Error('Failed to load Google Sign-In script. Check your internet connection or blocker.'));
    };

    if (existing) {
      if (window.google?.accounts?.id) {
        resolve(window.google.accounts.id);
      } else {
        existing.addEventListener('load', onReady, { once: true });
        existing.addEventListener('error', onError, { once: true });
      }
      return;
    }

    const script = document.createElement('script');
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = onReady;
    script.onerror = onError;
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

export async function fetchGoogleAuthConfig(): Promise<{
  configured: boolean;
  clientId: string | null;
  authorizedOrigin: string;
  androidBridgeSupported: boolean;
}> {
  const res = await fetch('/api/auth/google/config', {
    credentials: 'include',
  });
  if (!res.ok) {
    return {
      configured: false,
      clientId: null,
      authorizedOrigin: typeof window !== 'undefined' ? window.location.origin : '',
      androidBridgeSupported: true,
    };
  }
  return (await res.json()) as {
    configured: boolean;
    clientId: string | null;
    authorizedOrigin: string;
    androidBridgeSupported: boolean;
  };
}

export async function checkCurrentGoogleOrigin(): Promise<{
  checked: boolean;
  authorized: boolean;
  status: number;
  origin: string;
  reason?: string;
}> {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  if (!origin) {
    return { checked: false, authorized: true, status: 0, origin: '' };
  }
  try {
    const res = await fetch(
      `/api/auth/google/origin-check?origin=${encodeURIComponent(origin)}`,
      { credentials: 'include' }
    );
    if (!res.ok) {
      return { checked: false, authorized: true, status: res.status, origin };
    }
    return (await res.json()) as {
      checked: boolean;
      authorized: boolean;
      status: number;
      origin: string;
      reason?: string;
    };
  } catch {
    return { checked: false, authorized: true, status: 0, origin };
  }
}

export async function fetchGoogleAuthSession(): Promise<{
  authenticated: boolean;
  user: GoogleAuthUser | null;
  platform?: AuthPlatform;
}> {
  const res = await fetch('/api/auth/google/session', {
    credentials: 'include',
    headers: getAppAuthHeaders(),
  });
  if (!res.ok) {
    return { authenticated: false, user: null };
  }
  return (await res.json()) as {
    authenticated: boolean;
    user: GoogleAuthUser | null;
    platform?: AuthPlatform;
  };
}

export async function verifyGoogleIdTokenWithServer(
  idToken: string,
  platform: AuthPlatform
): Promise<{
  ok: boolean;
  user?: GoogleAuthUser;
  isNewUser?: boolean;
  error?: string;
}> {
  const res = await fetch('/api/auth/google/verify', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...getAppAuthHeaders(),
    },
    body: JSON.stringify({ idToken, platform }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    user?: GoogleAuthUser;
    isNewUser?: boolean;
    sessionToken?: string;
    error?: string;
  };
  if (!res.ok || !data.ok || !data.user) {
    return {
      ok: false,
      error: data.error || `Google Sign-In failed (HTTP ${res.status}).`,
    };
  }
  if (typeof data.sessionToken === 'string') {
    setInMemoryAppAuthToken(data.sessionToken);
  }
  return {
    ok: true,
    user: data.user,
    isNewUser: Boolean(data.isNewUser),
  };
}

export async function signOutGoogleSession(): Promise<void> {
  try {
    await fetch('/api/auth/google/logout', {
      method: 'POST',
      credentials: 'include',
      headers: getAppAuthHeaders(),
    });
  } finally {
    setInMemoryAppAuthToken(null);
    try {
      window.google?.accounts?.id?.disableAutoSelect?.();
    } catch {
      // Ignore GIS cleanup errors
    }
    try {
      await window.CuriousPsychTyNativeAuth?.signOut?.();
    } catch {
      // Ignore native bridge cleanup errors
    }
  }
}
