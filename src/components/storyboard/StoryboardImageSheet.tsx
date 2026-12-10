import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  History,
  ImageOff,
  Loader2,
  Pencil,
  RefreshCw,
  Sparkles,
  SwitchCamera,
  Upload,
  Wand2,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext.tsx';
import type { GeneratedMediaTurn, StoryboardScene } from '../../types/studio.ts';
import { createId, formatRelativeDate, isSafeImageSrc } from '../../utils/studioUtils.ts';
import { AiLiveProgress } from '../ui/AiLiveProgress.tsx';
import { StudioModal } from '../ui/StudioPrimitives.tsx';
import { StoryboardDrawingCanvas } from './StoryboardDrawingCanvas.tsx';

export type FrameSheetTab = 'ai' | 'photo' | 'draw' | 'history';

interface StoryboardImageSheetProps {
  open: boolean;
  initialTab?: FrameSheetTab;
  scene: StoryboardScene | null;
  aspectRatio: '16:9' | '9:16';
  styleDirection: string;
  isGenerating: boolean;
  errorMsg?: string;
  onClose: () => void;
  onGenerateAiImage: (
    scene: StoryboardScene,
    options?: {
      customPrompt?: string;
      editPrompt?: string;
      forceOverwriteManual?: boolean;
      extraRefUrls?: string[];
    }
  ) => Promise<void>;
}

const SOURCE_LABELS: Record<NonNullable<StoryboardScene['imageSource']>, string> = {
  manual_upload: 'Uploaded Photo',
  camera: 'Camera Photo',
  manual_drawing: 'Manual Drawing',
  reference: 'Reference Library',
  ai_generated: 'AI Generated',
};

function buildDefaultScenePrompt(scene: StoryboardScene): string {
  const parts: string[] = [];
  if (scene.visualDescription?.trim()) parts.push(scene.visualDescription.trim());
  else if (scene.title?.trim()) parts.push(scene.title.trim());
  if (scene.characterOrObject?.trim()) parts.push(`Subject: ${scene.characterOrObject.trim()}`);
  if (scene.cameraAngle?.trim()) parts.push(`Camera angle: ${scene.cameraAngle.trim()}`);
  if (scene.composition?.trim()) parts.push(`Composition: ${scene.composition.trim()}`);
  if (scene.lighting?.trim()) parts.push(`Lighting: ${scene.lighting.trim()}`);
  return parts.join('. ');
}

export const StoryboardImageSheet: React.FC<StoryboardImageSheetProps> = ({
  open,
  initialTab = 'photo',
  scene,
  aspectRatio,
  styleDirection,
  isGenerating,
  errorMsg,
  onClose,
  onGenerateAiImage,
}) => {
  const {
    store,
    updateStoryboardScene,
    uploadMediaFileToLibrary,
    getActiveTaskForModule,
    cancelTask,
    cancellingTaskIds,
  } = useStudio();

  const [tab, setTab] = useState<FrameSheetTab>(initialTab);
  const [uploading, setUploading] = useState(false);
  const [savingDrawing, setSavingDrawing] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryQuery, setLibraryQuery] = useState('');
  const [scenePrompt, setScenePrompt] = useState('');
  const [editPrompt, setEditPrompt] = useState('');
  const [selectedConsistencyRefIds, setSelectedConsistencyRefIds] = useState<string[]>([]);
  const [confirmOverwriteManual, setConfirmOverwriteManual] = useState(false);

  // WebRTC Live Camera State
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraFacing, setCameraFacing] = useState<'environment' | 'user'>('environment');
  const [cameraLoading, setCameraLoading] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopCameraStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  };

  useEffect(() => {
    if (!open || !cameraOpen || tab !== 'photo') {
      stopCameraStream();
      return;
    }
    let cancelled = false;
    async function startCamera() {
      setCameraError('');
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError(
          'Live browser camera is unavailable here. Use "Native Camera / Photo Picker" below instead.'
        );
        return;
      }
      setCameraLoading(true);
      try {
        stopCameraStream();
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: cameraFacing },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
      } catch (err) {
        const name = (err as DOMException)?.name || '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setCameraError(
            'Camera permission was denied. Allow camera access in your browser settings, or upload a photo from your device.'
          );
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setCameraError('No camera detected on this device. Upload an image from your gallery instead.');
        } else {
          setCameraError(
            `Could not open camera (${(err as Error).message || 'device busy'}). Try Native Camera Picker below.`
          );
        }
      } finally {
        if (!cancelled) setCameraLoading(false);
      }
    }
    void startCamera();
    return () => {
      cancelled = true;
      stopCameraStream();
    };
  }, [open, cameraOpen, cameraFacing, tab]);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      if (scene) {
        setScenePrompt(buildDefaultScenePrompt(scene));
      }
    } else {
      setCameraOpen(false);
      setUploadError('');
      setCameraError('');
      setConfirmOverwriteManual(false);
      setEditPrompt('');
      setLibraryOpen(false);
    }
  }, [open, initialTab, scene?.id]);

  const libraryImages = useMemo(() => {
    const q = libraryQuery.trim().toLowerCase();
    const list = store.references
      .filter((r) => !r.archivedAt)
      .map((r) => ({
        item: r,
        src: isSafeImageSrc(r.fileUrl) ? r.fileUrl! : isSafeImageSrc(r.imageUrl) ? r.imageUrl! : '',
      }))
      .filter((entry) => Boolean(entry.src))
      .filter((entry) => {
        if (!q) return true;
        return `${entry.item.title} ${entry.item.category} ${entry.item.tags.join(' ')}`
          .toLowerCase()
          .includes(q);
      });

    if (scene?.projectId) {
      list.sort((a, b) => {
        const aMatch = a.item.projectId === scene.projectId ? 1 : 0;
        const bMatch = b.item.projectId === scene.projectId ? 1 : 0;
        return bMatch - aMatch;
      });
    }
    return list;
  }, [store.references, libraryQuery, scene?.projectId]);

  if (!scene) return null;

  const activeImageSrc = isSafeImageSrc(scene.generatedImageUrl)
    ? scene.generatedImageUrl!
    : isSafeImageSrc(scene.referenceImageUrl)
    ? scene.referenceImageUrl!
    : '';

  const isManualProtected =
    Boolean(activeImageSrc) &&
    (scene.imageSource === 'manual_upload' ||
      scene.imageSource === 'camera' ||
      scene.imageSource === 'manual_drawing' ||
      scene.imageSource === 'reference');

  const applyNewSceneImage = (
    url: string,
    source: NonNullable<StoryboardScene['imageSource']>,
    labelPrompt: string
  ) => {
    const turn: GeneratedMediaTurn = {
      id: createId('scnimg'),
      prompt: labelPrompt,
      imageUrl: url,
      model: source,
      createdAt: new Date().toISOString(),
    };
    const nextHistory = [turn, ...(scene.imageHistory || [])].slice(0, 14);
    updateStoryboardScene(scene.id, {
      generatedImageUrl: url,
      referenceImageUrl:
        source === 'reference' ||
        source === 'manual_upload' ||
        source === 'camera' ||
        source === 'manual_drawing'
          ? url
          : scene.referenceImageUrl,
      imageSource: source,
      imageHistory: nextHistory,
    });
    setConfirmOverwriteManual(false);
  };

  const handleFilePicked = async (
    e: React.ChangeEvent<HTMLInputElement>,
    source: 'manual_upload' | 'camera'
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setUploadError('Please select a valid image file (PNG, JPG, WebP, GIF).');
      return;
    }

    setUploading(true);
    setUploadError('');
    const result = await uploadMediaFileToLibrary(file, {
      projectId: scene.projectId,
      title: scene.title ? `Scene ${scene.sceneNumber} — ${scene.title}` : `Scene ${scene.sceneNumber} Frame`,
      allowDuplicate: true,
    });
    setUploading(false);

    if (!result.ok || !result.fileUrl) {
      setUploadError(result.error || 'Could not upload image.');
      return;
    }
    applyNewSceneImage(
      result.fileUrl,
      source,
      source === 'camera' ? `Camera photo (${file.name})` : `Uploaded (${file.name})`
    );
  };

  const handleSnapCameraPhoto = async () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) {
      setCameraError('Camera stream is not ready yet. Please wait a second.');
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.9)
    );
    if (!blob) {
      setCameraError('Failed to capture photo frame.');
      return;
    }

    const file = new File([blob], `storyboard-scene-${scene.sceneNumber}-${Date.now()}.jpg`, {
      type: 'image/jpeg',
    });

    setUploading(true);
    setUploadError('');
    const result = await uploadMediaFileToLibrary(file, {
      projectId: scene.projectId,
      title: scene.title ? `Camera: ${scene.title}` : `Scene ${scene.sceneNumber} Camera Capture`,
      allowDuplicate: true,
    });
    setUploading(false);

    if (!result.ok || !result.fileUrl) {
      setCameraError(result.error || 'Failed to save captured photo.');
      return;
    }
    applyNewSceneImage(result.fileUrl, 'camera', 'Camera capture');
    setCameraOpen(false);
  };

  const handleSaveManualDrawing = async (file: File, previewDataUrl: string) => {
    setSavingDrawing(true);
    setUploadError('');
    const result = await uploadMediaFileToLibrary(file, {
      projectId: scene.projectId,
      title: scene.title
        ? `Sketch: Scene ${scene.sceneNumber} — ${scene.title}`
        : `Scene ${scene.sceneNumber} Drawing`,
      allowDuplicate: true,
    });
    setSavingDrawing(false);

    if (result.ok && result.fileUrl) {
      applyNewSceneImage(result.fileUrl, 'manual_drawing', 'Manual drawing');
      onClose();
      return;
    }
    // Fallback to inline PNG data URL if file endpoint is offline
    if (previewDataUrl) {
      applyNewSceneImage(previewDataUrl, 'manual_drawing', 'Manual drawing');
      onClose();
      return;
    }
    setUploadError(result.error || 'Could not save drawing.');
  };

  const handleRemoveImage = () => {
    updateStoryboardScene(scene.id, {
      generatedImageUrl: undefined,
      referenceImageUrl: undefined,
      imageSource: undefined,
    });
  };

  const extraConsistencyUrls = selectedConsistencyRefIds
    .map((id) => {
      const ref = store.references.find((r) => r.id === id);
      return ref?.fileUrl || ref?.imageUrl || '';
    })
    .filter((u) => Boolean(u));

  const historyCount = scene.imageHistory?.length || 0;

  return (
    <StudioModal
      open={open}
      onClose={onClose}
      title={`Scene ${scene.sceneNumber}${scene.title ? `: ${scene.title}` : ''} — Frame Studio`}
      subtitle="Choose Generate, Add / Take Photo, or Manual Drawing for this frame"
      maxWidth={tab === 'draw' ? 'max-w-2xl' : 'max-w-xl'}
    >
      <div className="space-y-4">
        {/* Three Clear Primary Creation Methods */}
        <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#070709] border border-white/12">
          {[
            { id: 'ai' as FrameSheetTab, label: 'Generate', icon: Sparkles },
            { id: 'photo' as FrameSheetTab, label: 'Add / Take Photo', icon: Camera },
            { id: 'draw' as FrameSheetTab, label: 'Manual Drawing', icon: Pencil },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`min-h-[42px] px-2 rounded-lg text-[11px] sm:text-xs font-medium flex items-center justify-center gap-1.5 transition-colors ${
                  active ? 'bg-white text-black' : 'text-zinc-300 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Compact Status & History Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
          <div className="flex items-center gap-1.5 min-w-0">
            <span>{activeImageSrc && scene.imageSource ? SOURCE_LABELS[scene.imageSource] : 'Empty frame'}</span>
            <span aria-hidden="true">·</span>
            <span>{aspectRatio}</span>
          </div>
          <div className="flex items-center gap-2">
            {activeImageSrc && (
              <>
                <a
                  href={activeImageSrc}
                  download={`scene-${scene.sceneNumber}.png`}
                  className="text-zinc-300 hover:text-white inline-flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Save</span>
                </a>
                <button
                  type="button"
                  onClick={handleRemoveImage}
                  className="text-red-300 hover:text-red-200 inline-flex items-center gap-1"
                >
                  <ImageOff className="w-3.5 h-3.5" />
                  <span>Remove</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setTab(tab === 'history' ? 'photo' : 'history')}
              className={`inline-flex items-center gap-1 transition-colors ${
                tab === 'history' ? 'text-white font-semibold' : 'text-zinc-300 hover:text-white'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span>History ({historyCount})</span>
            </button>
          </div>
        </div>

        {/* Current Active Frame Preview (hidden while sketching so the drawing canvas has full room) */}
        {tab !== 'draw' && (
          <div className="relative aspect-video rounded-xl overflow-hidden border border-white/15 bg-[#050505] flex items-center justify-center">
            {activeImageSrc ? (
              <img
                src={activeImageSrc}
                alt={`Scene ${scene.sceneNumber} frame`}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="p-5 text-center space-y-1">
                <p className="text-xs font-medium text-zinc-300">No frame image assigned yet</p>
                <p className="text-[11px] text-zinc-500">
                  Generate with AI, add or take a photo, or draw your own sketch.
                </p>
              </div>
            )}
          </div>
        )}

        {(uploadError || errorMsg) && (
          <div className="rounded-xl border border-red-500/40 bg-red-950/30 px-3 py-2.5 text-xs text-red-200">
            {uploadError || errorMsg}
          </div>
        )}

        {/* METHOD 1: GENERATE WITH AI */}
        {tab === 'ai' && (
          <div className="space-y-3">
            {isManualProtected && !confirmOverwriteManual && (
              <div className="rounded-xl border border-amber-500/35 bg-amber-950/25 p-3 space-y-2">
                <p className="text-xs text-amber-200 leading-relaxed">
                  This scene uses your manually created frame ({SOURCE_LABELS[scene.imageSource!]}). Confirm below before generating an AI replacement (your current version stays saved in History).
                </p>
                <button
                  type="button"
                  onClick={() => setConfirmOverwriteManual(true)}
                  className="min-h-[36px] px-3 rounded-lg bg-amber-400 text-black text-xs font-semibold hover:bg-amber-300"
                >
                  Allow AI Replacement
                </button>
              </div>
            )}

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-zinc-300">
                Scene Prompt
              </label>
              <textarea
                rows={3}
                value={scenePrompt}
                onChange={(e) => setScenePrompt(e.target.value)}
                placeholder="Describe the scene, characters, camera angle, composition, lighting, and visual details..."
                className="w-full bg-[#050505] border border-white/15 rounded-xl p-3 text-xs text-white placeholder:text-zinc-500 leading-relaxed focus:outline-none focus:border-white/40"
              />
            </div>

            {activeImageSrc && (
              <div className="space-y-1.5">
                <label className="block text-[11px] font-medium text-zinc-400">
                  Quick Refinement Note (optional — adjusts current frame)
                </label>
                <input
                  type="text"
                  value={editPrompt}
                  onChange={(e) => setEditPrompt(e.target.value)}
                  placeholder="e.g. 'Closer framing, higher contrast, stronger rim light'..."
                  className="w-full min-h-[42px] bg-[#050505] border border-white/15 rounded-xl px-3.5 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/40"
                />
              </div>
            )}

            {libraryImages.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] text-zinc-400">
                  Visual Consistency References · {selectedConsistencyRefIds.length} selected
                </p>
                <div className="flex items-center gap-2 overflow-x-auto pb-1">
                  {libraryImages.slice(0, 10).map(({ item, src }) => {
                    const checked = selectedConsistencyRefIds.includes(item.id);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() =>
                          setSelectedConsistencyRefIds((prev) =>
                            checked ? prev.filter((x) => x !== item.id) : [...prev, item.id].slice(-3)
                          )
                        }
                        className={`shrink-0 w-16 rounded-lg overflow-hidden border transition-colors ${
                          checked ? 'border-white ring-1 ring-white' : 'border-white/15 opacity-70 hover:opacity-100'
                        }`}
                      >
                        <div className="aspect-video bg-[#050505]">
                          <img src={src} alt={item.title} className="w-full h-full object-cover" />
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={isGenerating || (isManualProtected && !confirmOverwriteManual)}
                onClick={() =>
                  onGenerateAiImage(scene, {
                    customPrompt: scenePrompt.trim() || undefined,
                    editPrompt: undefined,
                    forceOverwriteManual: true,
                    extraRefUrls: extraConsistencyUrls,
                  })
                }
                className="flex-1 min-h-[44px] px-4 rounded-xl bg-white text-black text-xs font-semibold hover:bg-zinc-200 disabled:opacity-40 inline-flex items-center justify-center gap-2"
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span>
                  {isGenerating
                    ? 'Rendering...'
                    : activeImageSrc
                    ? 'Regenerate Frame'
                    : 'Generate Frame'}
                </span>
              </button>

              {activeImageSrc && editPrompt.trim() && (
                <button
                  type="button"
                  disabled={isGenerating || (isManualProtected && !confirmOverwriteManual)}
                  onClick={() =>
                    onGenerateAiImage(scene, {
                      customPrompt: scenePrompt.trim() || undefined,
                      editPrompt: editPrompt.trim(),
                      forceOverwriteManual: true,
                      extraRefUrls: extraConsistencyUrls,
                    })
                  }
                  className="flex-1 min-h-[44px] px-4 rounded-xl border border-white/25 text-xs font-medium text-white hover:bg-white/10 disabled:opacity-40 inline-flex items-center justify-center gap-2"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Refine Current</span>
                </button>
              )}
            </div>

            {(() => {
              const sheetTask = getActiveTaskForModule('storyboards', scene.id);
              if (!isGenerating && !sheetTask) return null;
              return (
                <AiLiveProgress
                  task={sheetTask}
                  isLoading={isGenerating}
                  defaultMode="task"
                  agentName="Storyboard AI"
                  fallbackLabel="Rendering scene frame..."
                  fallbackSteps={[
                    'Preparing scene visual direction',
                    'Applying consistency references',
                    'Rendering scene frame',
                    'Updating storyboard frame',
                  ]}
                  compact
                  cancelling={Boolean(sheetTask && cancellingTaskIds[sheetTask.id])}
                  onCancel={sheetTask ? () => void cancelTask(sheetTask.id) : undefined}
                />
              );
            })()}

            <p className="text-[11px] text-zinc-500">
              Style direction: {styleDirection.slice(0, 90)}
            </p>
          </div>
        )}

        {/* METHOD 2: ADD / TAKE PHOTO (+ Reference Library) */}
        {tab === 'photo' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label className="min-h-[52px] px-4 py-3 rounded-xl border border-white/15 bg-[#111114] hover:border-white/35 text-xs font-medium text-white flex items-center justify-center gap-2 cursor-pointer transition-colors">
                {uploading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Upload className="w-4 h-4" />
                )}
                <span>{uploading ? 'Uploading...' : 'Upload from Gallery / Files'}</span>
                <input
                  type="file"
                  accept="image/*"
                  disabled={uploading}
                  onChange={(e) => handleFilePicked(e, 'manual_upload')}
                  className="hidden"
                />
              </label>

              <button
                type="button"
                onClick={() => setCameraOpen((prev) => !prev)}
                className={`min-h-[52px] px-4 py-3 rounded-xl border text-xs font-medium flex items-center justify-center gap-2 transition-colors ${
                  cameraOpen
                    ? 'bg-white text-black border-white'
                    : 'border-white/15 bg-[#111114] hover:border-white/35 text-white'
                }`}
              >
                <Camera className="w-4 h-4" />
                <span>{cameraOpen ? 'Close Camera' : 'Take Photo (Camera)'}</span>
              </button>
            </div>

            {cameraOpen && (
              <div className="rounded-xl border border-white/15 bg-[#070709] p-3 space-y-3">
                {cameraError ? (
                  <div className="space-y-2.5">
                    <p className="text-xs text-amber-200 bg-amber-950/30 border border-amber-500/35 rounded-lg p-3 leading-relaxed">
                      {cameraError}
                    </p>
                    <label className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-white text-black text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer">
                      <Camera className="w-4 h-4" />
                      <span>Use Native Camera / Photo Picker</span>
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        disabled={uploading}
                        onChange={(e) => handleFilePicked(e, 'camera')}
                        className="hidden"
                      />
                    </label>
                  </div>
                ) : (
                  <>
                    <div className="relative aspect-video rounded-lg overflow-hidden bg-black border border-white/10">
                      <video
                        ref={videoRef}
                        playsInline
                        muted
                        autoPlay
                        className="w-full h-full object-cover"
                      />
                      {cameraLoading && (
                        <div className="absolute inset-0 bg-black/70 flex items-center justify-center text-xs text-zinc-300 gap-2">
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Starting camera...</span>
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setCameraFacing((prev) => (prev === 'environment' ? 'user' : 'environment'))
                        }
                        className="min-h-[44px] px-3.5 rounded-xl border border-white/15 text-xs text-zinc-200 hover:text-white inline-flex items-center gap-1.5"
                      >
                        <SwitchCamera className="w-4 h-4" />
                        <span>Flip</span>
                      </button>
                      <button
                        type="button"
                        disabled={uploading || cameraLoading}
                        onClick={handleSnapCameraPhoto}
                        className="flex-1 min-h-[44px] px-4 rounded-xl bg-white text-black text-xs font-semibold hover:bg-zinc-200 disabled:opacity-40 inline-flex items-center justify-center gap-2"
                      >
                        {uploading ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Camera className="w-4 h-4" />
                        )}
                        <span>{uploading ? 'Saving Photo...' : 'Capture & Insert Photo'}</span>
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Collapsible Reference Library Picker */}
            <div className="rounded-xl border border-white/10 bg-[#070709] overflow-hidden">
              <button
                type="button"
                onClick={() => setLibraryOpen((prev) => !prev)}
                className="w-full min-h-[42px] px-3.5 flex items-center justify-between text-xs font-medium text-zinc-200 hover:text-white"
              >
                <span className="inline-flex items-center gap-2">
                  <BookOpen className="w-3.5 h-3.5 text-zinc-400" />
                  <span>Choose from Reference Library ({libraryImages.length})</span>
                </span>
                {libraryOpen ? (
                  <ChevronUp className="w-4 h-4 text-zinc-400" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-zinc-400" />
                )}
              </button>

              {libraryOpen && (
                <div className="p-3 pt-0 space-y-2.5 border-t border-white/10">
                  <input
                    type="text"
                    value={libraryQuery}
                    onChange={(e) => setLibraryQuery(e.target.value)}
                    placeholder="Search saved library images..."
                    className="w-full min-h-[40px] mt-2.5 bg-[#050505] border border-white/15 rounded-xl px-3 text-xs text-white placeholder:text-zinc-500"
                  />
                  {libraryImages.length === 0 ? (
                    <p className="py-4 text-center text-xs text-zinc-500">
                      No images in your Reference Library yet.
                    </p>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-52 overflow-y-auto pr-1">
                      {libraryImages.map(({ item, src }) => {
                        const selected = activeImageSrc === src;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => applyNewSceneImage(src, 'reference', `Library: ${item.title}`)}
                            className={`text-left rounded-lg overflow-hidden border transition-colors ${
                              selected ? 'border-white ring-1 ring-white' : 'border-white/12 hover:border-white/40'
                            }`}
                          >
                            <div className="aspect-video bg-[#050505] relative">
                              <img
                                src={src}
                                alt={item.title}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                              {selected && (
                                <span className="absolute top-1 right-1 w-5 h-5 rounded-full bg-white text-black flex items-center justify-center">
                                  <Check className="w-3 h-3" />
                                </span>
                              )}
                            </div>
                            <p className="p-1.5 text-[10px] text-zinc-200 truncate">{item.title}</p>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>

            <p className="text-[11px] text-zinc-500 leading-relaxed">
              Photos are saved cleanly to your shared Reference Library and persist across sessions.
            </p>
          </div>
        )}

        {/* METHOD 3: MANUAL PAINT / DRAWING */}
        {tab === 'draw' && (
          <StoryboardDrawingCanvas
            aspectRatio={aspectRatio}
            existingImageUrl={activeImageSrc || undefined}
            saving={savingDrawing}
            saveLabel={activeImageSrc ? 'Save & Replace Frame' : 'Save Drawing to Frame'}
            onSaveDrawing={handleSaveManualDrawing}
          />
        )}

        {/* VERSION HISTORY */}
        {tab === 'history' && (
          <div className="space-y-2.5">
            {!scene.imageHistory || scene.imageHistory.length === 0 ? (
              <div className="py-6 text-center text-xs text-zinc-500 border border-dashed border-white/12 rounded-xl">
                Previous generated images, photos, and drawings for this scene will appear here.
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 max-h-64 overflow-y-auto pr-1">
                {scene.imageHistory.map((h) => {
                  const isCurrent = activeImageSrc === h.imageUrl;
                  return (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() =>
                        updateStoryboardScene(scene.id, {
                          generatedImageUrl: h.imageUrl,
                          imageSource:
                            h.model === 'manual_upload' ||
                            h.model === 'camera' ||
                            h.model === 'manual_drawing' ||
                            h.model === 'reference'
                              ? h.model
                              : 'ai_generated',
                        })
                      }
                      className={`text-left rounded-xl overflow-hidden border transition-colors ${
                        isCurrent ? 'border-white ring-1 ring-white' : 'border-white/15 hover:border-white/40'
                      }`}
                    >
                      <div className="aspect-video bg-[#050505]">
                        <img
                          src={h.imageUrl}
                          alt={h.prompt}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      </div>
                      <p className="p-1.5 text-[10px] text-zinc-300 truncate">
                        {formatRelativeDate(h.createdAt)} · {h.prompt}
                      </p>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </StudioModal>
  );
};
