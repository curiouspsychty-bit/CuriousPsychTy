import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';

const SPLASH_VIDEO_SRC = '/assets/aistudio/CuriousPsychty_Splash_1080x1920_60fps_732d27cc.mp4';
const SPLASH_SESSION_KEY = 'curiouspsychty_splash_played_v1';
const FADE_DURATION_MS = 450;
// Safety guard: if video fails to start on slow/offline Android devices, reveal Studio cleanly
const STARTUP_TIMEOUT_MS = 4500;
// Video is 13.5s; guarantee we never trap users even if 'ended' event doesn't fire
const MAX_SPLASH_MS = 15500;

function shouldShowSplashOnLaunch(): boolean {
  if (typeof window === 'undefined') return false;
  // Never interfere with OAuth callback or special non-app routes
  if (window.location.pathname.startsWith('/auth/')) return false;
  try {
    if (window.sessionStorage.getItem(SPLASH_SESSION_KEY) === '1') {
      return false;
    }
  } catch {
    // Ignore restricted storage environments
  }
  return true;
}

function markSplashPlayed(): void {
  try {
    window.sessionStorage.setItem(SPLASH_SESSION_KEY, '1');
  } catch {
    // Ignore restricted storage environments
  }
}

export const VideoSplashScreen: React.FC = () => {
  const [visible, setVisible] = useState<boolean>(() => shouldShowSplashOnLaunch());
  const [fading, setFading] = useState(false);
  const [hasStarted, setHasStarted] = useState(false);
  const [muted, setMuted] = useState(true);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const dismissedRef = useRef(false);

  const dismiss = useCallback(() => {
    if (dismissedRef.current) return;
    dismissedRef.current = true;
    markSplashPlayed();
    setFading(true);
    window.setTimeout(() => {
      setVisible(false);
    }, FADE_DURATION_MS);
  }, []);

  useEffect(() => {
    if (!visible) return;

    const video = videoRef.current;
    // Start playback explicitly for Android Chrome / TWA / WebView reliability
    if (video) {
      video.defaultMuted = true;
      video.muted = true;
      video.setAttribute('playsinline', 'true');
      video.setAttribute('webkit-playsinline', 'true');
      const playPromise = video.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          // Autoplay rejected (e.g. battery saver or strict policy) -> fall back gracefully to Studio
          dismiss();
        });
      }
    }

    const maxTimer = window.setTimeout(() => {
      dismiss();
    }, MAX_SPLASH_MS);

    return () => {
      window.clearTimeout(maxTimer);
    };
  }, [visible, dismiss]);

  // If the video has not started rendering frames within STARTUP_TIMEOUT_MS (e.g. offline first load), reveal Studio
  useEffect(() => {
    if (!visible || hasStarted) return;
    const startTimer = window.setTimeout(() => {
      if (!hasStarted) {
        dismiss();
      }
    }, STARTUP_TIMEOUT_MS);
    return () => {
      window.clearTimeout(startTimer);
    };
  }, [visible, hasStarted, dismiss]);

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    if (videoRef.current) {
      videoRef.current.muted = next;
    }
  };

  if (!visible) return null;

  return (
    <div
      role="presentation"
      aria-hidden={fading}
      className={`fixed inset-0 z-[100] bg-black flex items-center justify-center overflow-hidden transition-opacity duration-500 ease-out ${
        fading ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      <video
        ref={videoRef}
        src={SPLASH_VIDEO_SRC}
        autoPlay
        muted={muted}
        playsInline
        preload="auto"
        disablePictureInPicture
        controlsList="nodownload nofullscreen noremoteplayback"
        onPlaying={() => setHasStarted(true)}
        onEnded={dismiss}
        onError={dismiss}
        className="w-full h-full object-contain select-none bg-black"
      />

      {/* Minimalist subtle monochrome controls (sound toggle + skip) */}
      <div className="absolute top-[max(1rem,env(safe-area-inset-top))] right-[max(1rem,env(safe-area-inset-right))] flex items-center gap-2">
        <button
          type="button"
          onClick={toggleMute}
          aria-label={muted ? 'Unmute splash audio' : 'Mute splash audio'}
          title={muted ? 'Unmute audio' : 'Mute audio'}
          className="w-9 h-9 rounded-full border border-white/15 bg-black/55 backdrop-blur-sm text-zinc-300 hover:text-white hover:border-white/35 flex items-center justify-center transition-colors"
        >
          {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
        </button>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Skip splash animation"
          className="h-9 px-3.5 rounded-full border border-white/15 bg-black/55 backdrop-blur-sm text-[11px] font-medium text-zinc-300 hover:text-white hover:border-white/35 transition-colors"
        >
          Skip
        </button>
      </div>
    </div>
  );
};
