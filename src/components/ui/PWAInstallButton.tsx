import React, { useState } from 'react';
import { Check, Download, ExternalLink, Loader2, RefreshCw, Smartphone, WifiOff, X } from 'lucide-react';
import { useStudio } from '../../context/StudioContext.tsx';
import { usePWAInstall } from '../../hooks/usePWAInstall.ts';

interface PWAInstallButtonProps {
  variant?: 'card' | 'button';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ variant = 'card' }) => {
  const { isInstallable, isInstalled, isIOS, isInIframe, install } = usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted) return;
    }
    setShowGuideModal(true);
  };

  const directAppUrl =
    typeof window !== 'undefined' ? window.location.origin : '';

  return (
    <>
      {variant === 'card' ? (
        <section className="bg-[#0B0B0E] border border-white/12 rounded-2xl px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Smartphone className="w-4 h-4 text-zinc-300 shrink-0" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-white">Install Studio App</p>
              <p className="text-[11px] text-zinc-400 truncate">
                {isInstallable
                  ? 'Ready for one-tap native app installation'
                  : isIOS
                    ? 'Add to your iPhone or iPad home screen'
                    : 'Install as a full-screen app (not a shortcut)'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleClick()}
            className="min-h-[36px] px-3.5 rounded-xl bg-white text-black hover:bg-zinc-200 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isInstallable ? 'Install App' : isIOS ? 'How to Install' : 'Install App'}</span>
          </button>
        </section>
      ) : (
        <button
          type="button"
          onClick={() => void handleClick()}
          title={isInstallable ? 'Install CuriousPsychTy Studio App' : 'Install Studio as an App'}
          className="min-h-[36px] px-3 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors"
        >
          <Download className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Install App</span>
          <span className="sm:hidden">Install</span>
        </button>
      )}

      {showGuideModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Install Studio App"
        >
          <div className="w-full max-w-sm rounded-2xl border border-white/15 bg-[#0D0D10] p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-white">
                {isIOS ? 'Install on iPhone / iPad' : 'Install CuriousPsychTy Studio'}
              </h3>
              <button
                type="button"
                onClick={() => setShowGuideModal(false)}
                aria-label="Close install instructions"
                className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="text-xs text-zinc-300 space-y-2 list-decimal list-inside leading-relaxed">
                <li>
                  Tap the <span className="font-semibold text-white">Share</span> button in the Safari
                  toolbar.
                </li>
                <li>
                  Scroll down and tap{' '}
                  <span className="font-semibold text-white">Add to Home Screen</span>.
                </li>
                <li>
                  Tap <span className="font-semibold text-white">Add</span> to launch CuriousPsychTy
                  Studio full-screen.
                </li>
              </ol>
            ) : isInIframe ? (
              <div className="space-y-3 text-xs text-zinc-300 leading-relaxed">
                <p>
                  Browsers block native app installation inside embedded preview frames. Open the
                  standalone app tab directly in Chrome first, then tap{' '}
                  <span className="font-semibold text-white">Install App</span>.
                </p>
                {directAppUrl && (
                  <a
                    href={directAppUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full min-h-[40px] rounded-xl bg-white text-black hover:bg-zinc-200 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Open Direct App Tab</span>
                  </a>
                )}
              </div>
            ) : (
              <div className="space-y-2.5 text-xs text-zinc-300 leading-relaxed">
                <p>
                  Your browser has not released the one-tap install prompt yet. To install the real
                  standalone app (not just a shortcut):
                </p>
                <ol className="space-y-1.5 list-decimal list-inside">
                  <li>
                    Use normal <span className="font-semibold text-white">Google Chrome</span> (not
                    Incognito or an in-app browser).
                  </li>
                  <li>
                    Open Chrome&apos;s <span className="font-semibold text-white">⋮</span> menu and
                    look for <span className="font-semibold text-white">Install app</span> (or the
                    install icon in the address bar on desktop).
                  </li>
                  <li>
                    If Chrome still only shows <span className="font-semibold text-white">Add shortcut</span> on an AI Studio preview link, Google&apos;s login proxy is blocking the manifest on this temporary host—deploying once to Render enables full native WebAPK installation.
                  </li>
                </ol>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowGuideModal(false)}
              className="w-full min-h-[40px] rounded-xl border border-white/15 bg-white/5 text-white hover:bg-white/10 text-xs font-semibold transition-colors"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const { isOnline, hasPendingOfflineSync, saveStatus, justSyncedMessage, saveNow } = useStudio();

  if (!isOnline) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="fixed bottom-20 sm:bottom-4 left-4 z-50 flex items-center gap-2 rounded-xl border border-white/20 bg-[#111114]/95 backdrop-blur-md px-3 py-2 text-xs font-medium text-zinc-200 shadow-2xl"
      >
        <WifiOff className="w-3.5 h-3.5 text-white shrink-0" />
        <span>
          {hasPendingOfflineSync
            ? 'Offline · Saved locally (pending sync)'
            : 'Offline · Local workspace ready'}
        </span>
      </div>
    );
  }

  if (saveStatus === 'syncing') {
    return (
      <div
        role="status"
        aria-live="polite"
        className="fixed bottom-20 sm:bottom-4 left-4 z-50 flex items-center gap-2 rounded-xl border border-white/20 bg-[#111114]/95 backdrop-blur-md px-3 py-2 text-xs font-medium text-zinc-200 shadow-2xl"
      >
        <Loader2 className="w-3.5 h-3.5 text-white animate-spin shrink-0" />
        <span>Back online · Syncing local changes...</span>
      </div>
    );
  }

  if (saveStatus === 'error' && hasPendingOfflineSync) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="fixed bottom-20 sm:bottom-4 left-4 z-50 flex items-center gap-2.5 rounded-xl border border-white/25 bg-[#141418]/95 backdrop-blur-md px-3 py-2 text-xs font-medium text-zinc-200 shadow-2xl"
      >
        <span>Saved locally · Sync failed</span>
        <button
          type="button"
          onClick={() => void saveNow()}
          className="px-2 py-0.5 rounded-lg bg-white text-black hover:bg-zinc-200 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors"
        >
          <RefreshCw className="w-3 h-3" />
          <span>Retry</span>
        </button>
      </div>
    );
  }

  if (justSyncedMessage) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="fixed bottom-20 sm:bottom-4 left-4 z-50 flex items-center gap-2 rounded-xl border border-white/20 bg-[#111114]/95 backdrop-blur-md px-3 py-2 text-xs font-medium text-white shadow-2xl"
      >
        <Check className="w-3.5 h-3.5 text-white shrink-0" />
        <span>{justSyncedMessage}</span>
      </div>
    );
  }

  return null;
};
