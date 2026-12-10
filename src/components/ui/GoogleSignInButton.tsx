import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, Loader2, Smartphone } from 'lucide-react';
import type { AuthPlatform } from '../../types/studio.ts';
import {
  checkCurrentGoogleOrigin,
  hasNativeAndroidAuthBridge,
  isEmbeddedWebView,
  loadGoogleIdentityServices,
} from '../../utils/googleAuthClient.ts';

interface GoogleSignInButtonProps {
  clientId: string | null;
  configured: boolean;
  loading?: boolean;
  onCredential: (idToken: string, platform: AuthPlatform) => Promise<void>;
  onError?: (message: string) => void;
  compact?: boolean;
}

export const GoogleSignInButton: React.FC<GoogleSignInButtonProps> = ({
  clientId,
  configured,
  loading = false,
  onCredential,
  onError,
  compact = false,
}) => {
  const gisContainerRef = useRef<HTMLDivElement | null>(null);
  const [gisReady, setGisReady] = useState(false);
  const [gisLoadError, setGisLoadError] = useState<string | null>(null);
  const [unregisteredOrigin, setUnregisteredOrigin] = useState<string | null>(null);
  const [copiedOrigin, setCopiedOrigin] = useState(false);
  const [nativeBusy, setNativeBusy] = useState(false);

  const onCredentialRef = useRef(onCredential);
  const onErrorRef = useRef(onError);
  onCredentialRef.current = onCredential;
  onErrorRef.current = onError;

  const nativeBridgeAvailable = hasNativeAndroidAuthBridge();
  const inPlainWebView = !nativeBridgeAvailable && isEmbeddedWebView();

  useEffect(() => {
    if (nativeBridgeAvailable || inPlainWebView || !configured || !clientId) {
      return;
    }

    let cancelled = false;
    setGisLoadError(null);
    setUnregisteredOrigin(null);

    // Check whether Google Identity Services accepts the exact running window.location.origin
    void checkCurrentGoogleOrigin().then((result) => {
      if (cancelled) return;
      if (result.checked && !result.authorized && result.status === 403) {
        setUnregisteredOrigin(result.origin || window.location.origin);
      }
    });

    loadGoogleIdentityServices()
      .then((gis) => {
        if (cancelled || !gisContainerRef.current) return;
        gis.initialize({
          client_id: clientId,
          ux_mode: 'popup',
          auto_select: false,
          cancel_on_tap_outside: true,
          context: 'signin',
          use_fedcm_for_prompt: false,
          use_fedcm_for_button: false,
          callback: (response) => {
            const token = typeof response?.credential === 'string' ? response.credential.trim() : '';
            if (!token) {
              const msg = 'Google Sign-In did not return an identity token.';
              setGisLoadError(msg);
              onErrorRef.current?.(msg);
              return;
            }
            void onCredentialRef.current(token, 'web');
          },
        });

        gisContainerRef.current.innerHTML = '';
        gis.renderButton(gisContainerRef.current, {
          type: 'standard',
          theme: 'filled_black',
          size: compact ? 'medium' : 'large',
          text: 'signin_with',
          shape: 'pill',
          logo_alignment: 'left',
        });
        setGisReady(true);
      })
      .catch((err) => {
        if (cancelled) return;
        const msg =
          err instanceof Error ? err.message : 'Unable to load Google Sign-In popup.';
        setGisLoadError(msg);
        onErrorRef.current?.(msg);
      });

    return () => {
      cancelled = true;
    };
  }, [clientId, configured, compact, nativeBridgeAvailable, inPlainWebView]);

  const handleNativeAndroidSignIn = async () => {
    const bridge = window.CuriousPsychTyNativeAuth;
    if (!bridge?.requestGoogleIdToken || nativeBusy || loading) return;
    setNativeBusy(true);
    setGisLoadError(null);
    try {
      const result = await bridge.requestGoogleIdToken();
      const token =
        typeof result === 'string'
          ? result.trim()
          : typeof result?.idToken === 'string'
          ? result.idToken.trim()
          : '';
      if (!token) {
        throw new Error('Android Credential Manager did not return an ID token.');
      }
      await onCredential(token, 'android');
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Native Android Google Sign-In was cancelled or failed.';
      setGisLoadError(msg);
      onError?.(msg);
    } finally {
      setNativeBusy(false);
    }
  };

  const handleCopyOrigin = () => {
    if (!unregisteredOrigin) return;
    void navigator.clipboard?.writeText(unregisteredOrigin).then(() => {
      setCopiedOrigin(true);
      window.setTimeout(() => setCopiedOrigin(false), 1800);
    });
  };

  if (nativeBridgeAvailable) {
    return (
      <div className="space-y-1.5">
        <button
          type="button"
          onClick={() => void handleNativeAndroidSignIn()}
          disabled={nativeBusy || loading}
          className="min-h-[40px] px-4 rounded-full bg-white text-black hover:bg-zinc-200 disabled:opacity-50 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors"
        >
          {nativeBusy || loading ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Smartphone className="w-3.5 h-3.5" />
          )}
          <span>{nativeBusy || loading ? 'Signing in...' : 'Sign in with Google'}</span>
        </button>
        {gisLoadError && <p className="text-[11px] text-zinc-400">{gisLoadError}</p>}
      </div>
    );
  }

  if (inPlainWebView) {
    return (
      <div className="rounded-xl border border-white/15 bg-[#121216] px-3 py-2.5 text-[11px] text-zinc-300 leading-relaxed">
        Google blocks web sign-in inside embedded WebViews. Open CuriousPsychTy Studio in Chrome, or
        connect Android Credential Manager via the native APK bridge.
      </div>
    );
  }

  if (!configured || !clientId) {
    return (
      <p className="text-[11px] text-zinc-500">
        Google Sign-In requires a server-side GOOGLE_CLIENT_ID configuration.
      </p>
    );
  }

  return (
    <div className="inline-flex flex-col items-start gap-2 max-w-full">
      <div className="relative inline-flex items-center min-h-[36px]">
        <div
          ref={gisContainerRef}
          className={`transition-opacity ${loading ? 'opacity-40 pointer-events-none' : 'opacity-100'}`}
        />
        {!gisReady && !gisLoadError && (
          <div className="min-h-[36px] px-4 rounded-full border border-white/15 bg-[#141418] text-xs text-zinc-300 inline-flex items-center gap-2">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>Loading Google Sign-In...</span>
          </div>
        )}
        {loading && gisReady && (
          <div className="absolute inset-0 flex items-center justify-center">
            <Loader2 className="w-4 h-4 text-white animate-spin" />
          </div>
        )}
      </div>
      {unregisteredOrigin && !compact && (
        <div className="w-full rounded-xl border border-white/15 bg-[#111115] px-3 py-2.5 space-y-1.5 text-[11px] text-zinc-300">
          <p className="font-medium text-white">Origin not registered in Google Cloud</p>
          <p className="text-zinc-400 leading-relaxed">
            Google returned <span className="text-zinc-200 font-mono">403 / no registered origin</span> for this page. Add this exact URL to <span className="text-zinc-200">Authorized JavaScript origins</span> on your existing OAuth Web Client ID:
          </p>
          <div className="flex items-center gap-2 rounded-lg border border-white/10 bg-[#08080A] px-2.5 py-1.5">
            <code className="text-[10px] font-mono text-zinc-200 break-all flex-1">
              {unregisteredOrigin}
            </code>
            <button
              type="button"
              onClick={handleCopyOrigin}
              className="p-1 rounded hover:bg-white/10 text-zinc-300 hover:text-white shrink-0"
              aria-label="Copy origin URL"
              title="Copy origin URL"
            >
              {copiedOrigin ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
      )}
      {gisLoadError && <p className="text-[11px] text-zinc-400">{gisLoadError}</p>}
    </div>
  );
};
