import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Eraser,
  ImagePlus,
  Loader2,
  Paintbrush,
  Pencil,
  Redo2,
  Trash2,
  Undo2,
} from 'lucide-react';

type DrawingTool = 'pencil' | 'brush' | 'eraser';
type CanvasBackdrop = 'dark' | 'light';

interface StoryboardDrawingCanvasProps {
  aspectRatio: '16:9' | '9:16';
  existingImageUrl?: string;
  saving?: boolean;
  saveLabel?: string;
  onSaveDrawing: (file: File, previewDataUrl: string) => Promise<void> | void;
  onCancel?: () => void;
  compact?: boolean;
}

const SWATCH_COLORS = [
  { hex: '#FFFFFF', label: 'White' },
  { hex: '#D4D4D8', label: 'Light Gray' },
  { hex: '#71717A', label: 'Mid Gray' },
  { hex: '#27272A', label: 'Charcoal' },
  { hex: '#09090B', label: 'Black' },
  { hex: '#F5E6C8', label: 'Warm Sand' },
  { hex: '#93C5FD', label: 'Soft Blue' },
  { hex: '#FCA5A5', label: 'Soft Red' },
  { hex: '#86EFAC', label: 'Sage' },
];

const SIZE_PRESETS = [
  { label: 'S', value: 3 },
  { label: 'M', value: 8 },
  { label: 'L', value: 18 },
  { label: 'XL', value: 34 },
];

const MAX_HISTORY = 25;

export const StoryboardDrawingCanvas: React.FC<StoryboardDrawingCanvasProps> = ({
  aspectRatio,
  existingImageUrl,
  saving = false,
  saveLabel = 'Save Drawing to Frame',
  onSaveDrawing,
  onCancel,
  compact = false,
}) => {
  const internalWidth = aspectRatio === '9:16' ? 720 : 1280;
  const internalHeight = aspectRatio === '9:16' ? 1280 : 720;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const historyRef = useRef<ImageData[]>([]);
  const historyIndexRef = useRef<number>(-1);
  const isDrawingRef = useRef<boolean>(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const activePointerIdRef = useRef<number | null>(null);

  const [tool, setTool] = useState<DrawingTool>('pencil');
  const [backdrop, setBackdrop] = useState<CanvasBackdrop>('dark');
  const [color, setColor] = useState<string>('#FFFFFF');
  const [brushSize, setBrushSize] = useState<number>(8);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [hasStrokes, setHasStrokes] = useState(false);
  const [canvasNotice, setCanvasNotice] = useState('');
  const [loadingExisting, setLoadingExisting] = useState(false);

  const backdropHex = backdrop === 'dark' ? '#09090B' : '#FFFFFF';

  const syncHistoryFlags = useCallback(() => {
    setCanUndo(historyIndexRef.current > 0);
    setCanRedo(historyIndexRef.current >= 0 && historyIndexRef.current < historyRef.current.length - 1);
  }, []);

  const pushSnapshot = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    try {
      const snapshot = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const truncated = historyRef.current.slice(0, historyIndexRef.current + 1);
      truncated.push(snapshot);
      if (truncated.length > MAX_HISTORY) {
        truncated.shift();
      }
      historyRef.current = truncated;
      historyIndexRef.current = truncated.length - 1;
      syncHistoryFlags();
    } catch {
      // Ignore tainted canvas snapshot errors if remote image lacked CORS
    }
  }, [syncHistoryFlags]);

  const fillCanvasBackdrop = useCallback(
    (hex: string, resetHistory = false) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.save();
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.fillStyle = hex;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.restore();
      if (resetHistory) {
        historyRef.current = [];
        historyIndexRef.current = -1;
      }
      pushSnapshot();
    },
    [pushSnapshot]
  );

  // Initialize blank canvas on mount or aspect ratio change
  useEffect(() => {
    fillCanvasBackdrop(backdrop === 'dark' ? '#09090B' : '#FFFFFF', true);
    setHasStrokes(false);
    setCanvasNotice('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [internalWidth, internalHeight]);

  const handleUndo = useCallback(() => {
    if (historyIndexRef.current <= 0) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    historyIndexRef.current -= 1;
    const snap = historyRef.current[historyIndexRef.current];
    if (snap) {
      ctx.putImageData(snap, 0, 0);
    }
    syncHistoryFlags();
  }, [syncHistoryFlags]);

  const handleRedo = useCallback(() => {
    if (historyIndexRef.current >= historyRef.current.length - 1) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    historyIndexRef.current += 1;
    const snap = historyRef.current[historyIndexRef.current];
    if (snap) {
      ctx.putImageData(snap, 0, 0);
    }
    syncHistoryFlags();
  }, [syncHistoryFlags]);

  // Keyboard shortcuts for Undo / Redo
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo]);

  const handleClearCanvas = () => {
    fillCanvasBackdrop(backdropHex, false);
    setCanvasNotice('Canvas cleared (use Undo to restore).');
  };

  const handleSwitchBackdrop = (next: CanvasBackdrop) => {
    if (next === backdrop) return;
    setBackdrop(next);
    const nextHex = next === 'dark' ? '#09090B' : '#FFFFFF';
    // Automatically flip pen color for contrast when switching paper color
    if (next === 'light' && color.toUpperCase() === '#FFFFFF') {
      setColor('#09090B');
    } else if (next === 'dark' && color.toUpperCase() === '#09090B') {
      setColor('#FFFFFF');
    }
    fillCanvasBackdrop(nextHex, false);
    setCanvasNotice(
      next === 'light'
        ? 'Switched to white storyboard paper (Undo restores previous layer).'
        : 'Switched to dark canvas (Undo restores previous layer).'
    );
  };

  const handleLoadExistingImage = async () => {
    if (!existingImageUrl) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    setLoadingExisting(true);
    setCanvasNotice('');

    try {
      const img = new Image();
      if (!existingImageUrl.startsWith('data:') && !existingImageUrl.startsWith('blob:')) {
        img.crossOrigin = 'anonymous';
      }
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('Could not load existing frame image.'));
        img.src = existingImageUrl;
      });

      // Cover-fit image cleanly into the storyboard aspect ratio
      const scale = Math.max(canvas.width / img.naturalWidth, canvas.height / img.naturalHeight);
      const drawW = img.naturalWidth * scale;
      const drawH = img.naturalHeight * scale;
      const dx = (canvas.width - drawW) / 2;
      const dy = (canvas.height - drawH) / 2;

      ctx.save();
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.fillStyle = backdropHex;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, dx, dy, drawW, drawH);
      ctx.restore();

      pushSnapshot();
      setHasStrokes(true);
      setCanvasNotice('Loaded current frame. You can sketch or annotate over it now.');
    } catch {
      setCanvasNotice('Unable to import this external image onto the canvas due to browser security.');
    } finally {
      setLoadingExisting(false);
    }
  };

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const applyStrokeStyle = (ctx: CanvasRenderingContext2D, pressure = 0.5) => {
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalCompositeOperation = 'source-over';

    if (tool === 'eraser') {
      ctx.strokeStyle = backdropHex;
      ctx.fillStyle = backdropHex;
      ctx.globalAlpha = 1;
      ctx.lineWidth = Math.max(4, brushSize * 2.1);
      ctx.shadowBlur = 0;
    } else if (tool === 'brush') {
      const pressureFactor = pressure > 0 ? 0.7 + pressure * 0.6 : 1;
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.88;
      ctx.lineWidth = Math.max(2, brushSize * 1.45 * pressureFactor);
      ctx.shadowColor = color;
      ctx.shadowBlur = Math.max(1, brushSize * 0.2);
    } else {
      // Crisp pencil for storyboard sketching
      const pressureFactor = pressure > 0 ? 0.8 + pressure * 0.4 : 1;
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.globalAlpha = 1;
      ctx.lineWidth = Math.max(1.5, brushSize * 0.85 * pressureFactor);
      ctx.shadowBlur = 0;
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (saving) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    activePointerIdRef.current = e.pointerId;
    isDrawingRef.current = true;
    setCanvasNotice('');

    const pt = getCanvasPoint(e);
    lastPointRef.current = pt;

    ctx.save();
    applyStrokeStyle(ctx, e.pointerType === 'pen' ? e.pressure : 0.5);
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    setHasStrokes(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || activePointerIdRef.current !== e.pointerId) return;
    const canvas = canvasRef.current;
    if (!canvas || !lastPointRef.current) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    e.preventDefault();
    const pt = getCanvasPoint(e);
    const prev = lastPointRef.current;
    const midX = (prev.x + pt.x) / 2;
    const midY = (prev.y + pt.y) / 2;

    ctx.save();
    applyStrokeStyle(ctx, e.pointerType === 'pen' ? e.pressure : 0.5);
    ctx.beginPath();
    ctx.moveTo(prev.x, prev.y);
    ctx.quadraticCurveTo(prev.x, prev.y, midX, midY);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    ctx.restore();

    lastPointRef.current = pt;
  };

  const finishStroke = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || activePointerIdRef.current !== e.pointerId) return;
    const canvas = canvasRef.current;
    if (canvas && canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }
    isDrawingRef.current = false;
    activePointerIdRef.current = null;
    lastPointRef.current = null;
    pushSnapshot();
  };

  const handleSave = async () => {
    const canvas = canvasRef.current;
    if (!canvas || saving) return;
    setCanvasNotice('');

    try {
      const dataUrl = canvas.toDataURL('image/png');
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/png')
      );
      if (!blob) {
        setCanvasNotice('Failed to export drawing. Please try again.');
        return;
      }
      const file = new File([blob], `storyboard-sketch-${Date.now()}.png`, {
        type: 'image/png',
      });
      await onSaveDrawing(file, dataUrl);
    } catch {
      setCanvasNotice('Could not export drawing. Please clear external image and try again.');
    }
  };

  return (
    <div className="space-y-3">
      {/* Top Tool Strip: Tools + Undo/Redo/Clear */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#070709] border border-white/12">
          {[
            { id: 'pencil' as DrawingTool, label: 'Pencil', icon: Pencil },
            { id: 'brush' as DrawingTool, label: 'Brush', icon: Paintbrush },
            { id: 'eraser' as DrawingTool, label: 'Eraser', icon: Eraser },
          ].map((item) => {
            const Icon = item.icon;
            const active = tool === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTool(item.id)}
                className={`min-h-[38px] px-2.5 sm:px-3 rounded-lg text-[11px] font-medium inline-flex items-center gap-1.5 transition-colors ${
                  active ? 'bg-white text-black' : 'text-zinc-300 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            onClick={handleUndo}
            disabled={!canUndo || saving}
            aria-label="Undo stroke"
            title="Undo (Ctrl+Z)"
            className="min-h-[38px] min-w-[38px] px-2 rounded-xl border border-white/12 bg-[#111114] text-zinc-200 hover:text-white hover:border-white/30 disabled:opacity-30 inline-flex items-center justify-center"
          >
            <Undo2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={!canRedo || saving}
            aria-label="Redo stroke"
            title="Redo (Ctrl+Y)"
            className="min-h-[38px] min-w-[38px] px-2 rounded-xl border border-white/12 bg-[#111114] text-zinc-200 hover:text-white hover:border-white/30 disabled:opacity-30 inline-flex items-center justify-center"
          >
            <Redo2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleClearCanvas}
            disabled={saving}
            aria-label="Clear canvas"
            title="Clear canvas"
            className="min-h-[38px] px-2.5 rounded-xl border border-white/12 bg-[#111114] text-zinc-300 hover:text-red-200 hover:border-red-500/40 disabled:opacity-30 inline-flex items-center gap-1 text-[11px] font-medium"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Clear</span>
          </button>
        </div>
      </div>

      {/* Interactive Drawing Canvas */}
      <div
        className={`relative w-full mx-auto rounded-xl overflow-hidden border border-white/20 bg-[#050505] select-none ${
          aspectRatio === '9:16'
            ? compact
              ? 'max-w-[220px] aspect-[9/16]'
              : 'max-w-[290px] aspect-[9/16]'
            : 'aspect-video'
        }`}
      >
        <canvas
          ref={canvasRef}
          width={internalWidth}
          height={internalHeight}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishStroke}
          onPointerCancel={finishStroke}
          className="w-full h-full block touch-none cursor-crosshair"
        />
        {!hasStrokes && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span
              className={`text-xs font-medium tracking-wide ${
                backdrop === 'dark' ? 'text-zinc-600' : 'text-zinc-400'
              }`}
            >
              Sketch your scene here with touch, stylus, or mouse
            </span>
          </div>
        )}
      </div>

      {/* Color Swatches + Paper Mode + Load Existing */}
      <div className="rounded-xl border border-white/10 bg-[#070709] p-2.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {SWATCH_COLORS.map((swatch) => {
              const selected = tool !== 'eraser' && color.toUpperCase() === swatch.hex.toUpperCase();
              return (
                <button
                  key={swatch.hex}
                  type="button"
                  title={swatch.label}
                  aria-label={`Color ${swatch.label}`}
                  onClick={() => {
                    setColor(swatch.hex);
                    if (tool === 'eraser') setTool('pencil');
                  }}
                  style={{ backgroundColor: swatch.hex }}
                  className={`w-7 h-7 rounded-lg border transition-transform ${
                    selected
                      ? 'border-white ring-2 ring-white/80 scale-105'
                      : 'border-white/25 hover:scale-105'
                  }`}
                />
              );
            })}
            <label
              title="Custom color"
              aria-label="Custom color picker"
              className="w-7 h-7 rounded-lg border border-dashed border-white/35 bg-[#16161B] flex items-center justify-center cursor-pointer overflow-hidden relative"
            >
              <span className="text-[10px] font-semibold text-zinc-200">+</span>
              <input
                type="color"
                value={color}
                onChange={(e) => {
                  setColor(e.target.value);
                  if (tool === 'eraser') setTool('pencil');
                }}
                className="opacity-0 absolute inset-0 w-full h-full cursor-pointer"
              />
            </label>
          </div>

          <div className="inline-flex items-center gap-1 rounded-lg bg-[#111114] border border-white/10 p-0.5 text-[10px]">
            <button
              type="button"
              onClick={() => handleSwitchBackdrop('dark')}
              className={`px-2 py-1 rounded-md font-medium transition-colors ${
                backdrop === 'dark' ? 'bg-white text-black' : 'text-zinc-400 hover:text-white'
              }`}
            >
              Dark
            </button>
            <button
              type="button"
              onClick={() => handleSwitchBackdrop('light')}
              className={`px-2 py-1 rounded-md font-medium transition-colors ${
                backdrop === 'light' ? 'bg-white text-black' : 'text-zinc-400 hover:text-white'
              }`}
            >
              White
            </button>
          </div>
        </div>

        {/* Brush Size Controls */}
        <div className="flex flex-wrap items-center gap-2.5 pt-1 border-t border-white/10">
          <span className="text-[11px] text-zinc-400 whitespace-nowrap">
            Size · {brushSize}px
          </span>
          <input
            type="range"
            min={2}
            max={48}
            value={brushSize}
            onChange={(e) => setBrushSize(Number(e.target.value))}
            aria-label="Brush size"
            className="flex-1 min-w-[100px] accent-white cursor-pointer"
          />
          <div className="inline-flex items-center gap-1">
            {SIZE_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => setBrushSize(preset.value)}
                className={`min-h-[28px] min-w-[28px] px-1.5 rounded-md text-[10px] font-semibold border transition-colors ${
                  brushSize === preset.value
                    ? 'bg-white text-black border-white'
                    : 'bg-[#111114] text-zinc-300 border-white/12 hover:border-white/30'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        {existingImageUrl && (
          <div className="pt-1 border-t border-white/10 flex items-center justify-between gap-2">
            <span className="text-[11px] text-zinc-400">
              Want to sketch over or edit the current frame?
            </span>
            <button
              type="button"
              disabled={loadingExisting || saving}
              onClick={handleLoadExistingImage}
              className="min-h-[34px] px-2.5 rounded-lg border border-white/15 bg-[#121216] hover:border-white/35 text-[11px] font-medium text-white inline-flex items-center gap-1.5 shrink-0 disabled:opacity-40"
            >
              {loadingExisting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ImagePlus className="w-3.5 h-3.5" />
              )}
              <span>Load Current Frame</span>
            </button>
          </div>
        )}
      </div>

      {canvasNotice && (
        <p className="text-[11px] text-zinc-400 px-1">{canvasNotice}</p>
      )}

      {/* Save Action Row */}
      <div className="flex items-center justify-end gap-2">
        {onCancel && (
          <button
            type="button"
            disabled={saving}
            onClick={onCancel}
            className="min-h-[44px] px-4 rounded-xl border border-white/15 text-xs font-medium text-zinc-300 hover:text-white disabled:opacity-40"
          >
            Cancel
          </button>
        )}
        <button
          type="button"
          disabled={saving}
          onClick={handleSave}
          className="flex-1 sm:flex-none min-h-[44px] px-5 rounded-xl bg-white text-black text-xs font-semibold hover:bg-zinc-200 disabled:opacity-45 inline-flex items-center justify-center gap-2 transition-colors"
        >
          {saving ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Check className="w-4 h-4" />
          )}
          <span>{saving ? 'Saving Drawing...' : saveLabel}</span>
        </button>
      </div>
    </div>
  );
};
