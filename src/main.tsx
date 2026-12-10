import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

declare global {
  interface Window {
    __cptDeferredInstallPrompt?: Event | null;
  }
}

if (typeof window !== 'undefined') {
  // Capture Chrome's beforeinstallprompt immediately before React mounts so it is never missed
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    window.__cptDeferredInstallPrompt = event;
  });
  window.addEventListener('appinstalled', () => {
    window.__cptDeferredInstallPrompt = null;
  });
}

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  if (import.meta.env.PROD) {
    // Register the single app-wide service worker (scope: '/') with safe automatic update handling.
    registerSW({
      immediate: true,
      onRegisteredSW(_swUrl, registration) {
        if (registration) {
          // Periodically check for updated deployments while online
          window.setInterval(() => {
            if (navigator.onLine) {
              void registration.update().catch(() => {});
            }
          }, 60 * 60 * 1000);
        }
      },
      onRegisterError() {
        // Non-blocking: Studio remains usable even if the host browser restricts service workers
      },
    });
  } else {
    // In dev preview, unregister any previously installed dev service worker and clear stale
    // Workbox caches so Vite never serves mismatched cached modules (which causes blank screens).
    const hadController = Boolean(navigator.serviceWorker.controller);
    void navigator.serviceWorker
      .getRegistrations()
      .then(async (regs) => {
        if (regs.length === 0) return;
        await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
        if ('caches' in window) {
          const keys = await caches.keys().catch(() => [] as string[]);
          await Promise.all(keys.map((k) => caches.delete(k).catch(() => false)));
        }
        try {
          if (hadController && !window.sessionStorage.getItem('cpt_dev_sw_cleared_v1')) {
            window.sessionStorage.setItem('cpt_dev_sw_cleared_v1', '1');
            window.location.reload();
          }
        } catch {
          // Ignore storage restrictions
        }
      })
      .catch(() => {});
  }
}

createRoot(document.getElementById('root')!).render(<App />);
