import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Ban,
  BookOpen,
  Download,
  FolderPlus,
  History,
  Image as ImageIcon,
  Lightbulb,
  Loader2,
  Maximize2,
  Plus,
  RefreshCw,
  RotateCw,
  Sparkles,
  Trash2,
  Type as TypeIcon,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext.tsx';
import type { GeneratedMediaTurn, ThumbnailConcept } from '../../types/studio.ts';
import { createId, formatRelativeDate, isSafeImageSrc } from '../../utils/studioUtils.ts';
import { AiLiveProgress } from '../ui/AiLiveProgress.tsx';
import { ConfirmDialog, StudioModal } from '../ui/StudioPrimitives.tsx';

type ReferenceSourceMode = 'library' | 'upload' | 'none';

export const ThumbnailLabPage: React.FC = () => {
  const {
    store,
    selectedThumbnailId,
    setSelectedThumbnailId,
    createThumbnailConcept,
    updateThumbnailConcept,
    saveThumbnailVersion,
    deleteThumbnailConcept,
    createProject,
    markUnsaved,
    getActiveTaskForModule,
    getTaskById,
    cancelTask,
    cancellingTaskIds,
    registerTaskAbortController,
    unregisterTaskAbortController,
  } = useStudio();

  const activeConcept = useMemo(() => {
    if (!selectedThumbnailId) return null;
    return store.thumbnailConcepts.find((t) => t.id === selectedThumbnailId) ?? null;
  }, [store.thumbnailConcepts, selectedThumbnailId]);

  const [videoTitle, setVideoTitle] = useState('');
  const [textIdeas, setTextIdeas] = useState('');
  const [refMode, setRefMode] = useState<ReferenceSourceMode>('library');
  const [referenceImageUrl, setReferenceImageUrl] = useState('');
  const [generatedImageUrl, setGeneratedImageUrl] = useState('');
  const [refinementHistory, setRefinementHistory] = useState<GeneratedMediaTurn[]>([]);
  const [projectId, setProjectId] = useState('');

  // Loading, Error & Notices
  const [imgLoadingMode, setImgLoadingMode] = useState<'generate' | 'edit' | null>(null);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [dismissedTaskId, setDismissedTaskId] = useState<string | null>(null);
  const [imgError, setImgError] = useState('');
  const [statusNotice, setStatusNotice] = useState('');

  // Interactive Modals
  const [libraryPickerOpen, setLibraryPickerOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [refineOpen, setRefineOpen] = useState(false);
  const [refineInstruction, setRefineInstruction] = useState('');
  const [saveProjectModalOpen, setSaveProjectModalOpen] = useState(false);
  const [saveTargetProjectId, setSaveTargetProjectId] = useState('');
  const [newProjectTitle, setNewProjectTitle] = useState('');
  const [creatingInlineProj, setCreatingInlineProj] = useState(false);
  const [saveVersionLabel, setSaveVersionLabel] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<ThumbnailConcept | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const loadedIdRef = useRef<string | null>(null);
  const autoSaveTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!activeConcept) return;
    if (loadedIdRef.current === activeConcept.id) return;
    loadedIdRef.current = activeConcept.id;
    setVideoTitle((activeConcept.videoTopic || activeConcept.title || '').slice(0, 100));
    setTextIdeas((activeConcept.textOverlay || '').slice(0, 50));
    setProjectId(activeConcept.projectId || '');
    const firstRef = activeConcept.referenceImageUrls?.[0] || '';
    setReferenceImageUrl(firstRef);
    setRefMode(firstRef ? (firstRef.startsWith('data:') ? 'upload' : 'library') : 'library');
    setGeneratedImageUrl(activeConcept.generatedImageUrl || '');
    setRefinementHistory(activeConcept.refinementHistory || []);
    setImgError('');
  }, [activeConcept]);

  // Sync generated image/refinement turns if Main AI updated the active thumbnail on the server
  useEffect(() => {
    if (!activeConcept || loadedIdRef.current !== activeConcept.id) return;
    if (
      activeConcept.generatedImageUrl &&
      activeConcept.generatedImageUrl !== generatedImageUrl &&
      !imgLoadingMode
    ) {
      setGeneratedImageUrl(activeConcept.generatedImageUrl);
    }
    if (
      (activeConcept.refinementHistory?.length || 0) > refinementHistory.length &&
      activeConcept.refinementHistory
    ) {
      setRefinementHistory(activeConcept.refinementHistory);
    }
  }, [
    activeConcept?.id,
    activeConcept?.generatedImageUrl,
    activeConcept?.refinementHistory,
    generatedImageUrl,
    refinementHistory.length,
    imgLoadingMode,
  ]);

  // Debounced autosave of form edits back into the active concept
  useEffect(() => {
    if (!activeConcept || loadedIdRef.current !== activeConcept.id) return;
    const refsList = refMode !== 'none' && referenceImageUrl ? [referenceImageUrl] : [];
    const changed =
      videoTitle !== (activeConcept.videoTopic || activeConcept.title) ||
      textIdeas !== activeConcept.textOverlay ||
      (projectId || undefined) !== activeConcept.projectId ||
      JSON.stringify(refsList) !== JSON.stringify(activeConcept.referenceImageUrls);
    if (!changed) return;

    markUnsaved();
    if (autoSaveTimerRef.current) window.clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = window.setTimeout(() => {
      updateThumbnailConcept(activeConcept.id, {
        title: videoTitle.trim() || 'Untitled Thumbnail',
        videoTopic: videoTitle.trim(),
        textOverlay: textIdeas.trim(),
        projectId: projectId || undefined,
        referenceImageUrls: refsList,
      });
    }, 350);

    return () => {
      if (autoSaveTimerRef.current) window.clearTimeout(autoSaveTimerRef.current);
    };
  }, [activeConcept, videoTitle, textIdeas, projectId, refMode, referenceImageUrl]);

  const libraryImageRefs = useMemo(() => {
    return store.references.filter(
      (r) =>
        !r.archivedAt &&
        ((r.previewKind === 'image' && (r.fileUrl || r.imageUrl)) || isSafeImageSrc(r.imageUrl))
    );
  }, [store.references]);

  const handleUploadFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (isSafeImageSrc(dataUrl)) {
        setReferenceImageUrl(dataUrl);
        setRefMode('upload');
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleClearReference = () => {
    setReferenceImageUrl('');
    setRefMode('none');
  };

  const buildGenerationPrompt = (): string => {
    const cleanTitle = videoTitle.trim();
    const cleanText = textIdeas.trim();
    return [
      `Design a high-CTR 16:9 YouTube thumbnail (1280x720 composition) for the video titled "${cleanTitle}".`,
      cleanText
        ? `Feature punchy, unmistakable readable thumbnail headline text incorporating: "${cleanText}" with crisp typography and clean negative space.`
        : 'Use strong focal framing and leave clean negative space suitable for YouTube mobile preview readability.',
      refMode !== 'none' && referenceImageUrl
        ? 'Use the attached reference image strictly as visual style, lighting, mood, or composition inspiration—do not copy it directly.'
        : 'Use high-contrast minimalist monochrome visual storytelling and strong subject separation.',
    ].join('\n');
  };

  const handleGenerate = async (mode: 'generate' | 'edit' = 'generate') => {
    if (imgLoadingMode) return;
    const cleanTitle = videoTitle.trim();

    if (mode === 'generate' && !cleanTitle) {
      setImgError('Enter a video title first to generate a thumbnail.');
      return;
    }
    if (mode === 'edit' && (!refineInstruction.trim() || !generatedImageUrl)) {
      setImgError('Enter refinement instructions first.');
      return;
    }

    const activeRefs =
      refMode !== 'none' && isSafeImageSrc(referenceImageUrl) ? [referenceImageUrl] : [];

    // Ensure a saved ThumbnailConcept record exists in centralized store
    let concept = activeConcept;
    if (!concept) {
      concept = createThumbnailConcept({
        title: cleanTitle || 'Untitled Thumbnail',
        projectId: projectId || undefined,
        videoTopic: cleanTitle,
        mainVisualConcept: buildGenerationPrompt(),
        textOverlay: textIdeas.trim(),
        compositionNotes: '16:9 (1280x720) YouTube thumbnail composition.',
        colorAndLightingNotes: 'High-contrast CuriousPsychty lighting.',
        referenceImageUrls: activeRefs,
      });
      loadedIdRef.current = concept.id;
    }

    const promptToSend =
      mode === 'edit' ? refineInstruction.trim() : buildGenerationPrompt();
    const taskId = createId('tsk');
    const controller = new AbortController();
    registerTaskAbortController(taskId, controller);

    setActiveTaskId(taskId);
    setDismissedTaskId(null);
    setImgLoadingMode(mode);
    setImgError('');

    try {
      const endpoint = mode === 'edit' ? '/api/gemini/image-edit' : '/api/gemini/image-generate';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          taskId,
          thumbnailConceptId: concept.id,
          prompt: promptToSend,
          mode,
          model: 'gemini-3.1-flash-lite-image',
          aspectRatio: '16:9',
          sourceImageUrl: mode === 'edit' ? generatedImageUrl : undefined,
          referenceImageUrls: activeRefs,
          brandIdentityMode: true,
        }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        imageUrl?: string;
        model?: string;
        note?: string;
        cancelled?: boolean;
        error?: string;
      };

      if (res.status === 499 || data.cancelled) {
        return;
      }

      if (!res.ok || data.error || !data.imageUrl) {
        setImgError(data.error || `Thumbnail generation failed (HTTP ${res.status}).`);
      } else {
        const turn: GeneratedMediaTurn = {
          id: createId('timg'),
          prompt: promptToSend,
          imageUrl: data.imageUrl,
          model: data.model || 'gemini-3.1-flash-lite-image',
          note: data.note,
          createdAt: new Date().toISOString(),
        };
        const nextHistory = [turn, ...refinementHistory].slice(0, 15);
        setGeneratedImageUrl(data.imageUrl);
        setRefinementHistory(nextHistory);
        if (mode === 'edit') {
          setRefineInstruction('');
          setRefineOpen(false);
        }
        updateThumbnailConcept(concept.id, {
          title: cleanTitle || concept.title,
          videoTopic: cleanTitle,
          textOverlay: textIdeas.trim(),
          projectId: projectId || undefined,
          referenceImageUrls: activeRefs,
          generatedImageUrl: data.imageUrl,
          refinementHistory: nextHistory,
        });
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setImgError((err as Error).message || 'Network error during thumbnail generation.');
      }
    } finally {
      unregisterTaskAbortController(taskId);
      setImgLoadingMode(null);
    }
  };

  // Export clean 1280x720 YouTube-ready PNG
  const handleDownload1280x720 = async () => {
    if (!generatedImageUrl) return;
    const filename = `${(videoTitle || 'thumbnail').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-1280x720.png`;
    try {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('load failed'));
        img.src = generatedImageUrl;
      });
      const canvas = document.createElement('canvas');
      canvas.width = 1280;
      canvas.height = 720;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0, 1280, 720);
        const pngUrl = canvas.toDataURL('image/png');
        const a = document.createElement('a');
        a.href = pngUrl;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        return;
      }
    } catch {
      // Fallback to direct download below
    }
    const a = document.createElement('a');
    a.href = generatedImageUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleOpenSaveToProject = () => {
    setSaveTargetProjectId(projectId);
    setCreatingInlineProj(false);
    setNewProjectTitle('');
    setSaveVersionLabel(
      `Thumbnail ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
    );
    setSaveProjectModalOpen(true);
  };

  const handleConfirmSaveToProject = (e: React.FormEvent) => {
    e.preventDefault();
    let finalProjId = saveTargetProjectId;
    if (creatingInlineProj && newProjectTitle.trim()) {
      const createdProj = createProject({
        title: newProjectTitle.trim(),
        description: `Created from Thumbnail Generator for "${videoTitle || 'Thumbnail'}".`,
        category: 'Long-form Video',
        status: 'Production',
      });
      finalProjId = createdProj.id;
    }

    const activeRefs =
      refMode !== 'none' && isSafeImageSrc(referenceImageUrl) ? [referenceImageUrl] : [];
    const cleanTitle = videoTitle.trim() || 'Untitled Thumbnail';

    let targetId = activeConcept?.id;
    if (!targetId) {
      const createdConcept = createThumbnailConcept({
        title: cleanTitle,
        projectId: finalProjId || undefined,
        videoTopic: cleanTitle,
        mainVisualConcept: buildGenerationPrompt(),
        textOverlay: textIdeas.trim(),
        compositionNotes: '1280x720 YouTube 16:9 frame.',
        colorAndLightingNotes: 'High-contrast CuriousPsychty lighting.',
        referenceImageUrls: activeRefs,
        generatedImageUrl: generatedImageUrl || undefined,
        refinementHistory,
      });
      targetId = createdConcept.id;
      loadedIdRef.current = createdConcept.id;
    } else {
      updateThumbnailConcept(targetId, {
        title: cleanTitle,
        videoTopic: cleanTitle,
        textOverlay: textIdeas.trim(),
        projectId: finalProjId || undefined,
        referenceImageUrls: activeRefs,
        generatedImageUrl: generatedImageUrl || undefined,
      });
      saveThumbnailVersion(targetId, saveVersionLabel || 'Saved Version');
    }

    setProjectId(finalProjId);
    setSaveProjectModalOpen(false);
    setStatusNotice(finalProjId ? 'Thumbnail saved to project.' : 'Thumbnail saved to history.');
    window.setTimeout(() => setStatusNotice(''), 2500);
  };

  const handleStartFresh = () => {
    loadedIdRef.current = null;
    setSelectedThumbnailId(null);
    setVideoTitle('');
    setTextIdeas('');
    setReferenceImageUrl('');
    setRefMode('library');
    setGeneratedImageUrl('');
    setRefinementHistory([]);
    setProjectId('');
    setImgError('');
    setHistoryOpen(false);
  };

  const liveTask =
    (activeTaskId ? getTaskById(activeTaskId) : undefined) ||
    getActiveTaskForModule('thumbnails', activeConcept?.id);

  return (
    <div className="w-full flex-1 flex flex-col space-y-4">
      {/* Header matching portrait screenshot */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <ImageIcon className="w-6 h-6 text-white shrink-0 stroke-[1.75]" />
            <h1 className="text-[22px] sm:text-2xl font-bold tracking-tight text-white leading-tight">
              Thumbnail Generator
            </h1>
          </div>
          <p className="text-[12.5px] sm:text-sm text-zinc-400 mt-1">
            Create eye-catching thumbnails for your videos.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setHistoryOpen(true)}
          aria-label="Saved thumbnails and versions"
          title="Saved thumbnails & history"
          className="min-h-[38px] px-3 rounded-full border border-white/15 bg-[#0B0B0D] hover:border-white/35 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 shrink-0"
        >
          <History className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Saved ({store.thumbnailConcepts.length})</span>
        </button>
      </div>

      {/* Top 16:9 Thumbnail Preview Box matching portrait screenshot */}
      <div className="space-y-2.5">
        <div className="aspect-video w-full rounded-2xl border border-white/15 bg-[#0B0B0D] overflow-hidden relative flex items-center justify-center">
          {imgLoadingMode && (
            <div className="absolute inset-0 z-10 bg-black/75 backdrop-blur-sm flex flex-col items-center justify-center gap-2 p-4 text-center">
              <Loader2 className="w-6 h-6 text-white animate-spin" />
              <p className="text-xs sm:text-sm font-medium text-white">
                {liveTask?.activity || liveTask?.stage || 'Generating 1280×720 thumbnail...'}
              </p>
              <span className="text-[11px] font-mono text-zinc-300 tabular-nums">
                {typeof liveTask?.progress === 'number' ? `${liveTask.progress}%` : 'Working'}
              </span>
            </div>
          )}

          {isSafeImageSrc(generatedImageUrl) ? (
            <>
              <img
                src={generatedImageUrl}
                alt={videoTitle || 'Generated YouTube thumbnail'}
                className="w-full h-full object-cover"
              />
              <button
                type="button"
                onClick={() => setPreviewOpen(true)}
                aria-label="Preview thumbnail fullscreen"
                className="absolute top-2.5 right-2.5 w-8 h-8 rounded-full bg-black/75 border border-white/20 text-white hover:bg-white hover:text-black flex items-center justify-center transition-colors"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            </>
          ) : (
            <div className="flex flex-col items-center justify-center text-center px-4">
              <ImageIcon className="w-9 h-9 text-zinc-500 stroke-[1.4] mb-2.5" />
              <p className="text-xs sm:text-sm text-zinc-400">Your thumbnail will appear here</p>
            </div>
          )}
        </div>

        {(imgLoadingMode ||
          (liveTask &&
            (liveTask.status === 'failed' || liveTask.status === 'cancelled') &&
            liveTask.id !== dismissedTaskId)) && (
          <AiLiveProgress
            task={liveTask}
            isLoading={Boolean(imgLoadingMode)}
            defaultMode="task"
            agentName="Thumbnail AI"
            fallbackLabel="Preparing 1280×720 thumbnail render..."
            fallbackSteps={[
              'Preparing visual composition prompt',
              'Loading reference assets',
              'Rendering 1280×720 image frame',
              'Saving generated thumbnail',
            ]}
            compact
            cancelling={Boolean(liveTask && cancellingTaskIds[liveTask.id])}
            onCancel={liveTask ? () => void cancelTask(liveTask.id) : undefined}
            onDismiss={liveTask ? () => setDismissedTaskId(liveTask.id) : undefined}
          />
        )}

        {/* Post-generation utility bar (only shown when a real image exists) */}
        {isSafeImageSrc(generatedImageUrl) && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleGenerate('generate')}
              disabled={Boolean(imgLoadingMode)}
              className="min-h-[36px] px-3 py-1.5 rounded-full border border-white/15 bg-[#0B0B0D] text-xs font-medium text-white hover:border-white/35 disabled:opacity-40 inline-flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Regenerate</span>
            </button>
            <button
              type="button"
              onClick={() => setRefineOpen((prev) => !prev)}
              className="min-h-[36px] px-3 py-1.5 rounded-full border border-white/15 bg-[#0B0B0D] text-xs font-medium text-white hover:border-white/35 inline-flex items-center gap-1.5"
            >
              <Wand2 className="w-3.5 h-3.5" />
              <span>Refine</span>
            </button>
            <button
              type="button"
              onClick={handleOpenSaveToProject}
              className="min-h-[36px] px-3 py-1.5 rounded-full border border-white/15 bg-[#0B0B0D] text-xs font-medium text-white hover:border-white/35 inline-flex items-center gap-1.5"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              <span>{projectId ? 'Saved to Project' : 'Save to Project'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleDownload1280x720()}
              className="min-h-[36px] px-3 py-1.5 rounded-full border border-white/15 bg-[#0B0B0D] text-xs font-medium text-white hover:border-white/35 inline-flex items-center gap-1.5 ml-auto"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download</span>
            </button>
          </div>
        )}

        {/* Inline Refine Prompt Drawer */}
        {refineOpen && isSafeImageSrc(generatedImageUrl) && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleGenerate('edit');
            }}
            className="flex items-center gap-2 p-2.5 rounded-xl border border-white/15 bg-[#0B0B0D]"
          >
            <input
              type="text"
              value={refineInstruction}
              onChange={(e) => setRefineInstruction(e.target.value)}
              placeholder="Refine thumbnail (e.g. 'Make face expression sharper, increase lighting contrast')..."
              className="flex-1 bg-transparent text-xs text-white placeholder:text-zinc-500 focus:outline-none px-1.5"
            />
            <button
              type="submit"
              disabled={Boolean(imgLoadingMode) || !refineInstruction.trim()}
              className="min-h-[34px] px-3.5 rounded-full bg-white text-black text-xs font-semibold disabled:opacity-40 shrink-0"
            >
              Apply
            </button>
          </form>
        )}

        {imgError && (
          <div className="px-3.5 py-2.5 rounded-xl border border-red-500/40 bg-red-950/35 text-xs text-red-200">
            {imgError}
          </div>
        )}

        {statusNotice && (
          <div className="px-3.5 py-2 rounded-xl border border-white/20 bg-white/10 text-xs text-white">
            {statusNotice}
          </div>
        )}
      </div>

      {/* Form Fields matching portrait screenshot */}
      <div className="space-y-4">
        {/* Title Input */}
        <div className="space-y-1.5">
          <label className="flex items-center gap-2 text-xs font-medium text-zinc-200">
            <TypeIcon className="w-3.5 h-3.5 text-zinc-400" />
            <span>Title</span>
          </label>
          <div className="rounded-xl border border-white/12 bg-[#0B0B0D] focus-within:border-white/40 px-3.5 min-h-[46px] flex items-center gap-2 transition-colors">
            <input
              type="text"
              maxLength={100}
              value={videoTitle}
              onChange={(e) => setVideoTitle(e.target.value)}
              placeholder="Enter your video title..."
              className="flex-1 bg-transparent text-sm text-white placeholder:text-zinc-500 focus:outline-none"
            />
            <span className="text-xs font-mono text-zinc-500 tabular-nums shrink-0">
              {videoTitle.length}/100
            </span>
          </div>
        </div>

        {/* Text Ideas Input */}
        <div className="space-y-1.5">
          <label className="flex items-center gap-2 text-xs font-medium text-zinc-200">
            <Lightbulb className="w-3.5 h-3.5 text-zinc-400" />
            <span>
              Text Ideas <span className="text-zinc-500 font-normal">(Optional)</span>
            </span>
          </label>
          <div className="rounded-xl border border-white/12 bg-[#0B0B0D] focus-within:border-white/40 px-3.5 min-h-[46px] flex items-center gap-2 transition-colors">
            <input
              type="text"
              maxLength={50}
              value={textIdeas}
              onChange={(e) => setTextIdeas(e.target.value)}
              placeholder="Add keywords or main text..."
              className="flex-1 bg-transparent text-sm text-white placeholder:text-zinc-500 focus:outline-none"
            />
            <span className="text-xs font-mono text-zinc-500 tabular-nums shrink-0">
              {textIdeas.length}/50
            </span>
          </div>
        </div>

        {/* Reference Selector Section */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-xs font-medium text-zinc-200">
              <ImageIcon className="w-3.5 h-3.5 text-zinc-400" />
              <span>
                Reference <span className="text-zinc-500 font-normal">(Optional)</span>
              </span>
            </label>

            <button
              type="button"
              onClick={handleClearReference}
              className="text-xs text-zinc-300 hover:text-white inline-flex items-center gap-1"
            >
              <span>Clear</span>
              <RotateCw className="w-3 h-3" />
            </button>
          </div>

          {/* 3 Mode Pills: From Library | Upload Image | None */}
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => {
                setRefMode('library');
                if (!referenceImageUrl) setLibraryPickerOpen(true);
              }}
              className={`min-h-[40px] px-2 py-2 rounded-full border text-[11.5px] sm:text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors truncate ${
                refMode === 'library'
                  ? 'border-white text-white bg-[#121215]'
                  : 'border-white/12 bg-[#0B0B0D] text-zinc-300 hover:border-white/30'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">From Library</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setRefMode('upload');
                fileInputRef.current?.click();
              }}
              className={`min-h-[40px] px-2 py-2 rounded-full border text-[11.5px] sm:text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors truncate ${
                refMode === 'upload'
                  ? 'border-white text-white bg-[#121215]'
                  : 'border-white/12 bg-[#0B0B0D] text-zinc-300 hover:border-white/30'
              }`}
            >
              <Upload className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Upload Image</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setRefMode('none');
                setReferenceImageUrl('');
              }}
              className={`min-h-[40px] px-2 py-2 rounded-full border text-[11.5px] sm:text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors truncate ${
                refMode === 'none'
                  ? 'border-white text-white bg-[#121215]'
                  : 'border-white/12 bg-[#0B0B0D] text-zinc-300 hover:border-white/30'
              }`}
            >
              <Ban className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">None</span>
            </button>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={handleUploadFile}
            className="hidden"
          />

          {/* Dropzone or Attached Reference Preview */}
          {refMode !== 'none' && isSafeImageSrc(referenceImageUrl) ? (
            <div className="rounded-2xl border border-white/15 bg-[#0B0B0D] p-3 flex items-center gap-3">
              <div className="w-24 aspect-video rounded-lg overflow-hidden border border-white/12 bg-black shrink-0">
                <img
                  src={referenceImageUrl}
                  alt="Selected thumbnail reference"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-white truncate">
                  {refMode === 'upload' ? 'Uploaded Reference Image' : 'Library Reference Image'}
                </p>
                <p className="text-[11px] text-zinc-400 mt-0.5">
                  Used as composition &amp; mood inspiration
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    refMode === 'upload'
                      ? fileInputRef.current?.click()
                      : setLibraryPickerOpen(true)
                  }
                  className="min-h-[34px] px-3 rounded-full border border-white/15 text-xs text-white hover:bg-white/10"
                >
                  Replace
                </button>
                <button
                  type="button"
                  onClick={() => setReferenceImageUrl('')}
                  aria-label="Remove reference"
                  className="w-8 h-8 rounded-full border border-white/12 text-zinc-400 hover:text-white flex items-center justify-center"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ) : refMode !== 'none' ? (
            <button
              type="button"
              onClick={() =>
                refMode === 'upload' ? fileInputRef.current?.click() : setLibraryPickerOpen(true)
              }
              className="w-full rounded-2xl border border-dashed border-white/20 bg-[#0B0B0D] hover:border-white/40 px-4 py-6 text-center flex flex-col items-center justify-center gap-2 transition-colors"
            >
              <Plus className="w-5 h-5 text-zinc-400" />
              <span className="text-xs text-zinc-400 max-w-[230px] leading-relaxed">
                Choose from reference library or upload your own image
              </span>
            </button>
          ) : null}
        </div>
      </div>

      {/* Primary Generate Thumbnail CTA matching portrait screenshot */}
      <div className="pt-1 pb-2">
        <button
          type="button"
          onClick={() => void handleGenerate('generate')}
          disabled={Boolean(imgLoadingMode) || !videoTitle.trim()}
          className="w-full min-h-[48px] px-6 py-3 rounded-full bg-white text-black text-sm font-semibold hover:bg-zinc-200 disabled:opacity-45 disabled:cursor-not-allowed inline-flex items-center justify-center gap-2 transition-colors"
        >
          {imgLoadingMode === 'generate' ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Generating Thumbnail...</span>
            </>
          ) : (
            <>
              <Sparkles className="w-4 h-4" />
              <span>Generate Thumbnail</span>
            </>
          )}
        </button>
      </div>

      {/* Fullscreen Preview Modal */}
      <StudioModal
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        title={videoTitle || 'Thumbnail Preview'}
        subtitle="1280 × 720 (16:9)"
        maxWidth="max-w-3xl"
      >
        {isSafeImageSrc(generatedImageUrl) && (
          <div className="space-y-4">
            <div className="aspect-video w-full rounded-xl overflow-hidden border border-white/15 bg-black">
              <img
                src={generatedImageUrl}
                alt={videoTitle || 'Thumbnail preview'}
                className="w-full h-full object-cover"
              />
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={handleOpenSaveToProject}
                className="min-h-[40px] px-4 rounded-full border border-white/15 text-xs text-white"
              >
                Save to Project
              </button>
              <button
                type="button"
                onClick={() => void handleDownload1280x720()}
                className="min-h-[40px] px-5 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200 inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download 1280×720 PNG</span>
              </button>
            </div>
          </div>
        )}
      </StudioModal>

      {/* Save to Existing or New Project Modal */}
      <StudioModal
        open={saveProjectModalOpen}
        onClose={() => setSaveProjectModalOpen(false)}
        title="Save Thumbnail to Project"
        subtitle="Link this thumbnail and reference setup to an existing or new project."
        maxWidth="max-w-md"
      >
        <form onSubmit={handleConfirmSaveToProject} className="space-y-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="block text-xs font-medium text-zinc-300">Project</label>
              <button
                type="button"
                onClick={() => setCreatingInlineProj((v) => !v)}
                className="text-xs text-zinc-300 hover:text-white inline-flex items-center gap-1"
              >
                <Plus className="w-3 h-3" />
                <span>{creatingInlineProj ? 'Choose Existing' : 'New Project'}</span>
              </button>
            </div>
            {creatingInlineProj ? (
              <input
                type="text"
                value={newProjectTitle}
                onChange={(e) => setNewProjectTitle(e.target.value)}
                placeholder="Enter new project title..."
                className="w-full min-h-[44px] bg-[#050505] border border-white/15 rounded-xl px-3.5 text-sm text-white"
              />
            ) : (
              <select
                value={saveTargetProjectId}
                onChange={(e) => setSaveTargetProjectId(e.target.value)}
                className="w-full min-h-[44px] bg-[#050505] border border-white/15 rounded-xl px-3.5 text-sm text-white"
              >
                <option value="">Save without linking project</option>
                {store.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">Version Label</label>
            <input
              type="text"
              value={saveVersionLabel}
              onChange={(e) => setSaveVersionLabel(e.target.value)}
              placeholder="e.g. Final v1"
              className="w-full min-h-[44px] bg-[#050505] border border-white/15 rounded-xl px-3.5 text-sm text-white"
            />
          </div>

          <div className="flex justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => setSaveProjectModalOpen(false)}
              className="min-h-[42px] px-4 rounded-full border border-white/15 text-xs text-zinc-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="min-h-[42px] px-5 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200"
            >
              Save
            </button>
          </div>
        </form>
      </StudioModal>

      {/* Pick Reference Image from Library Modal */}
      <StudioModal
        open={libraryPickerOpen}
        onClose={() => setLibraryPickerOpen(false)}
        title="Choose Reference from Library"
        subtitle="Select an image to guide thumbnail style or composition."
        maxWidth="max-w-xl"
      >
        {libraryImageRefs.length === 0 ? (
          <div className="py-6 text-center space-y-2">
            <p className="text-xs text-zinc-400">
              No image references found in Reference Library yet.
            </p>
            <button
              type="button"
              onClick={() => {
                setLibraryPickerOpen(false);
                setRefMode('upload');
                fileInputRef.current?.click();
              }}
              className="min-h-[38px] px-4 rounded-full bg-white text-black text-xs font-semibold"
            >
              Upload Image Instead
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 max-h-[55vh] overflow-y-auto">
            {libraryImageRefs.map((ref) => {
              const src = ref.fileUrl || ref.imageUrl || '';
              return (
                <button
                  key={ref.id}
                  type="button"
                  onClick={() => {
                    if (src) {
                      setReferenceImageUrl(src);
                      setRefMode('library');
                    }
                    setLibraryPickerOpen(false);
                  }}
                  className="rounded-xl border border-white/15 bg-[#050505] hover:border-white overflow-hidden text-left"
                >
                  <div className="aspect-video bg-black">
                    <img src={src} alt={ref.title} className="w-full h-full object-cover" />
                  </div>
                  <p className="p-2 text-xs text-white truncate">{ref.title}</p>
                </button>
              );
            })}
          </div>
        )}
      </StudioModal>

      {/* Saved Thumbnails & History Modal */}
      <StudioModal
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        title="Saved Thumbnails"
        subtitle="Load a saved thumbnail concept or start a new one."
        maxWidth="max-w-lg"
      >
        <div className="space-y-3">
          <button
            type="button"
            onClick={handleStartFresh}
            className="w-full min-h-[42px] px-4 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200 inline-flex items-center justify-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>New Thumbnail</span>
          </button>

          {store.thumbnailConcepts.filter((t) => !t.archivedAt).length === 0 ? (
            <p className="text-xs text-zinc-400 py-6 text-center">No saved thumbnails yet.</p>
          ) : (
            <div className="space-y-2.5 max-h-[52vh] overflow-y-auto pr-0.5">
              {store.thumbnailConcepts
                .filter((t) => !t.archivedAt)
                .map((concept) => {
                const isSelected = activeConcept?.id === concept.id;
                const proj = concept.projectId
                  ? store.projects.find((p) => p.id === concept.projectId)
                  : undefined;
                return (
                  <div
                    key={concept.id}
                    className={`p-2.5 rounded-xl border flex items-center gap-3 ${
                      isSelected
                        ? 'border-white/40 bg-white/[0.06]'
                        : 'border-white/12 bg-[#050505] hover:border-white/25'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        loadedIdRef.current = null;
                        setSelectedThumbnailId(concept.id);
                        setHistoryOpen(false);
                      }}
                      className="flex items-center gap-3 flex-1 min-w-0 text-left"
                    >
                      <div className="w-20 aspect-video rounded-lg overflow-hidden border border-white/10 bg-[#0B0B0D] flex items-center justify-center shrink-0">
                        {isSafeImageSrc(concept.generatedImageUrl) ? (
                          <img
                            src={concept.generatedImageUrl}
                            alt={concept.title}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <ImageIcon className="w-4 h-4 text-zinc-500" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs sm:text-sm font-medium text-white truncate">
                          {concept.title}
                        </p>
                        <p className="text-[11px] text-zinc-400 truncate mt-0.5">
                          {formatRelativeDate(concept.updatedAt)}
                          {proj ? ` · ${proj.title}` : ''}
                        </p>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(concept)}
                      aria-label="Delete thumbnail"
                      className="p-2 text-zinc-500 hover:text-red-400 rounded-lg shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </StudioModal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Thumbnail"
        message={`Delete "${deleteTarget?.title}" and its saved versions?`}
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          if (deleteTarget) deleteThumbnailConcept(deleteTarget.id);
        }}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
