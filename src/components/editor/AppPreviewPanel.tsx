import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Loader2,
  Maximize2,
  Minimize2,
  Monitor,
  RefreshCw,
  Smartphone,
} from 'lucide-react';
import type { EditorWorkingState } from '../../types/editor.ts';

interface AppPreviewPanelProps {
  previewDevice: 'mobile' | 'desktop';
  onChangeDevice: (mode: 'mobile' | 'desktop') => void;
  workingState: EditorWorkingState;
  onTriggerBuildRefresh: () => void;
  isFullScreen: boolean;
  onToggleFullScreen: () => void;
}

export const AppPreviewPanel: React.FC<AppPreviewPanelProps> = ({
  previewDevice,
  onChangeDevice,
  workingState,
  onTriggerBuildRefresh,
  isFullScreen,
  onToggleFullScreen,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [boxSize, setBoxSize] = useState({ width: 320, height: 500 });
  const [manualReloadKey, setManualReloadKey] = useState(0);
  const [iframeLoaded, setIframeLoaded] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const obs = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) {
        setBoxSize({
          width: Math.max(180, Math.floor(rect.width)),
          height: Math.max(200, Math.floor(rect.height)),
        });
      }
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const previewUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/?editorPreview=1&v=${workingState.previewNonce}_${manualReloadKey}`
      : `/?editorPreview=1&v=${workingState.previewNonce}_${manualReloadKey}`;

  const targetW = previewDevice === 'mobile' ? 390 : 1200;
  const targetH = previewDevice === 'mobile' ? 820 : 780;
  const availW = Math.max(160, boxSize.width - 16);
  const availH = Math.max(180, boxSize.height - 16);
  const scale = Math.min(1, availW / targetW, availH / targetH);
  const scaledW = Math.round(targetW * scale);
  const scaledH = Math.round(targetH * scale);

  const isBuilding = workingState.lastBuildStatus === 'running';
  const isBuildFailed = workingState.lastBuildStatus === 'failed' || !workingState.previewReady;

  return (
    <div className="flex flex-col h-full min-h-0 bg-[#08080B]">
      {/* Header */}
      <div className="px-3 py-2 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          {previewDevice === 'mobile' ? (
            <Smartphone className="w-4 h-4 text-zinc-300 shrink-0" />
          ) : (
            <Monitor className="w-4 h-4 text-zinc-300 shrink-0" />
          )}
          <span className="text-xs font-semibold text-white truncate">App Preview</span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => onChangeDevice('desktop')}
            aria-label="Desktop preview"
            title="Desktop layout"
            className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors ${
              previewDevice === 'desktop'
                ? 'bg-white text-black'
                : 'text-zinc-400 hover:text-white hover:bg-white/10'
            }`}
          >
            <Monitor className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onChangeDevice('mobile')}
            aria-label="Mobile preview"
            title="Mobile layout"
            className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors ${
              previewDevice === 'mobile'
                ? 'bg-white text-black'
                : 'text-zinc-400 hover:text-white hover:bg-white/10'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setIframeLoaded(false);
              setManualReloadKey((k) => k + 1);
            }}
            aria-label="Reload preview"
            title="Reload preview"
            className="w-7 h-7 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 flex items-center justify-center transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isBuilding ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={onToggleFullScreen}
            aria-label={isFullScreen ? 'Exit full screen preview' : 'Expand preview full screen'}
            title={isFullScreen ? 'Exit full screen' : 'Full Screen Preview'}
            className="w-7 h-7 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 flex items-center justify-center transition-colors"
          >
            {isFullScreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Viewport Canvas */}
      <div
        ref={containerRef}
        className="relative flex-1 min-h-0 flex items-center justify-center p-2 overflow-hidden bg-[#050507]"
      >
        {/* Device Frame */}
        <div
          style={{ width: `${scaledW}px`, height: `${scaledH}px` }}
          className={`relative overflow-hidden bg-[#050505] border border-white/15 shadow-2xl ${
            previewDevice === 'mobile' ? 'rounded-[24px]' : 'rounded-xl'
          }`}
        >
          <iframe
            key={`${workingState.previewNonce}_${manualReloadKey}`}
            title="CuriousPsychTy Live App Preview"
            src={previewUrl}
            onLoad={() => setIframeLoaded(true)}
            style={{
              width: `${targetW}px`,
              height: `${targetH}px`,
              transform: `scale(${scale})`,
              transformOrigin: 'top left',
            }}
            className="border-0 bg-[#050505]"
          />

          {!iframeLoaded && !isBuildFailed && !isBuilding && (
            <div className="absolute inset-0 bg-[#050507]/90 flex flex-col items-center justify-center gap-2 p-4 text-center">
              <Loader2 className="w-5 h-5 text-white animate-spin" />
              <p className="text-xs text-zinc-300">Loading live application...</p>
            </div>
          )}

          {isBuilding && (
            <div className="absolute inset-0 bg-[#050507]/90 backdrop-blur-sm flex flex-col items-center justify-center gap-2 p-4 text-center">
              <Loader2 className="w-6 h-6 text-white animate-spin" />
              <p className="text-xs font-semibold text-white">Building updated application...</p>
              <p className="text-[11px] text-zinc-400 max-w-xs truncate">
                {workingState.currentOperation}
              </p>
            </div>
          )}

          {!isBuilding && isBuildFailed && (
            <div className="absolute inset-0 bg-[#090607]/95 backdrop-blur-sm flex flex-col items-center justify-center gap-3 p-5 text-center">
              <AlertTriangle className="w-7 h-7 text-red-400 shrink-0" />
              <div className="space-y-1 max-w-xs">
                <p className="text-sm font-semibold text-white">Preview Blocked by Build Error</p>
                <p className="text-xs text-red-200/90 break-words leading-relaxed">
                  {workingState.lastBuildSummary || workingState.error || 'Fix build errors before previewing.'}
                </p>
              </div>
              <button
                type="button"
                onClick={onTriggerBuildRefresh}
                className="min-h-[38px] px-4 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200"
              >
                Re-run Build Check
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
