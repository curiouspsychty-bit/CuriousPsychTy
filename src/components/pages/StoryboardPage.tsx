import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BarChart3,
  Bot,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Clock,
  Copy,
  Download,
  Film,
  Folder,
  FolderOpen,
  GripVertical,
  Image as ImageIcon,
  ImageOff,
  LayoutGrid,
  Loader2,
  Maximize2,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext.tsx';
import type {
  AiUsageMetadata,
  GeneratedMediaTurn,
  ProjectCategory,
  StoryboardScene,
} from '../../types/studio.ts';
import {
  createId,
  downloadTextFile,
  formatRelativeDate,
  isSafeImageSrc,
} from '../../utils/studioUtils.ts';
import { AiLiveProgress } from '../ui/AiLiveProgress.tsx';
import { ConfirmDialog, EmptyState, StudioModal } from '../ui/StudioPrimitives.tsx';
import { StoryboardImageSheet, type FrameSheetTab } from '../storyboard/StoryboardImageSheet.tsx';
import { StoryboardDrawingCanvas } from '../storyboard/StoryboardDrawingCanvas.tsx';
import { StoryboardAiSheet } from '../storyboard/StoryboardAiSheet.tsx';

type StoryboardMainTab = 'storyboard' | 'scenes' | 'library' | 'settings';

function formatTimecode(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export const StoryboardPage: React.FC = () => {
  const {
    store,
    selectedProjectId,
    setSelectedProjectId,
    selectedStoryboardSceneId,
    setSelectedStoryboardSceneId,
    createProject,
    addStoryboardScene,
    updateStoryboardScene,
    deleteStoryboardScene,
    duplicateStoryboardScene,
    moveStoryboardScene,
    reorderStoryboardScene,
    saveStoryboardDraft,
    restoreStoryboardVersion,
    uploadMediaFileToLibrary,
    pendingCreateTrigger,
    clearPendingCreateTrigger,
    getActiveTaskForModule,
    getTaskById,
    cancelTask,
    cancellingTaskIds,
    registerTaskAbortController,
    unregisterTaskAbortController,
    saveStatus,
  } = useStudio();

  const activeStoryboardTask = getActiveTaskForModule('storyboards');

  // Navigation & Tabs
  const [activeTab, setActiveTab] = useState<StoryboardMainTab>('storyboard');
  const [scopeScriptId, setScopeScriptId] = useState<string>('ALL');
  const [sceneSearch, setSceneSearch] = useState('');

  // Storyboard Visual Settings
  const [sceneAspectRatio, setSceneAspectRatio] = useState<'16:9' | '9:16'>('16:9');
  const [defaultDurationSec, setDefaultDurationSec] = useState<number>(5);
  const [consistentVisualChain, setConsistentVisualChain] = useState(true);
  const [styleDirection, setStyleDirection] = useState(
    'Minimalist black-and-white silhouettes, subtle atmospheric contrast, calm psychological pacing'
  );

  // Scene Editor expandable direction panel & dropdown
  const [directionExpanded, setDirectionExpanded] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);

  // Modals & Sheets
  const [frameSheetSceneId, setFrameSheetSceneId] = useState<string | null>(null);
  const [frameSheetInitialTab, setFrameSheetInitialTab] = useState<FrameSheetTab>('photo');
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);
  const [aiSheetOpen, setAiSheetOpen] = useState(false);
  const [aiSheetMode, setAiSheetMode] = useState<'generate_script' | 'chat'>('generate_script');

  // Manual Scene Creation Modal
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [insertAfterId, setInsertAfterId] = useState<string | undefined>(undefined);
  const [newTitle, setNewTitle] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newNarration, setNewNarration] = useState('');
  const [newCameraAngle, setNewCameraAngle] = useState('Eye-level medium shot');
  const [newCameraMovement, setNewCameraMovement] = useState('Slow push-in');
  const [newLighting, setNewLighting] = useState('Crisp white rim light on dark backdrop');
  const [newDurationSec, setNewDurationSec] = useState(5);
  const [newInitialImageUrl, setNewInitialImageUrl] = useState('');
  const [newInitialImageSource, setNewInitialImageSource] = useState<
    StoryboardScene['imageSource'] | undefined
  >(undefined);
  const [newFrameMethod, setNewFrameMethod] = useState<'ai' | 'photo' | 'draw'>('photo');
  const [newAiPrompt, setNewAiPrompt] = useState('');
  const [newAiGenerating, setNewAiGenerating] = useState(false);
  const [newDrawingSaving, setNewDrawingSaving] = useState(false);
  const [manualUploading, setManualUploading] = useState(false);
  const [manualUploadError, setManualUploadError] = useState('');

  // Quick New Project Modal
  const [newProjectModalOpen, setNewProjectModalOpen] = useState(false);
  const [projTitle, setProjTitle] = useState('');
  const [projDesc, setProjDesc] = useState('');
  const [projCategory, setProjCategory] = useState<ProjectCategory>('Long-form Video');

  // Confirm dialogs & feedback
  const [deleteTarget, setDeleteTarget] = useState<StoryboardScene | null>(null);
  const [manualRegenerateConfirmScene, setManualRegenerateConfirmScene] =
    useState<StoryboardScene | null>(null);
  const [generatingSceneIds, setGeneratingSceneIds] = useState<Record<string, boolean>>({});
  const [activeSceneTaskIds, setActiveSceneTaskIds] = useState<Record<string, string>>({});
  const [sceneErrors, setSceneErrors] = useState<Record<string, string>>({});
  const [suggestLoading, setSuggestLoading] = useState(false);
  const [suggestTaskId, setSuggestTaskId] = useState<string | null>(null);
  const [dismissedTaskIds, setDismissedTaskIds] = useState<Record<string, boolean>>({});
  const [pendingSuggestion, setPendingSuggestion] = useState<{
    sceneId: string;
    data: Partial<StoryboardScene>;
  } | null>(null);
  const [draftFeedback, setDraftFeedback] = useState('');

  // Drag-and-drop state
  const [draggedSceneId, setDraggedSceneId] = useState<string | null>(null);

  // Visual Library upload feedback
  const [libraryQuery, setLibraryQuery] = useState('');
  const [libraryUploading, setLibraryUploading] = useState(false);
  const [libraryMessage, setLibraryMessage] = useState('');

  const activeProjects = useMemo(
    () => store.projects.filter((p) => !p.archivedAt),
    [store.projects]
  );

  const activeScripts = useMemo(
    () =>
      store.scripts.filter(
        (s) => !s.archivedAt && (!selectedProjectId || !s.projectId || s.projectId === selectedProjectId)
      ),
    [store.scripts, selectedProjectId]
  );

  // Active storyboard scenes filtered by Project & optional Script
  const scopedScenes = useMemo(() => {
    return store.storyboardScenes.filter((sc) => {
      if (sc.archivedAt) return false;
      if (selectedProjectId && sc.projectId !== selectedProjectId) return false;
      if (scopeScriptId !== 'ALL' && sc.scriptId !== scopeScriptId) return false;
      return true;
    });
  }, [store.storyboardScenes, selectedProjectId, scopeScriptId]);

  const activeSceneIndex = useMemo(() => {
    if (scopedScenes.length === 0) return -1;
    const foundIdx = scopedScenes.findIndex((s) => s.id === selectedStoryboardSceneId);
    return foundIdx !== -1 ? foundIdx : 0;
  }, [scopedScenes, selectedStoryboardSceneId]);

  const activeScene = activeSceneIndex >= 0 ? scopedScenes[activeSceneIndex] : null;

  useEffect(() => {
    if (scopedScenes.length > 0 && activeSceneIndex >= 0 && !selectedStoryboardSceneId) {
      setSelectedStoryboardSceneId(scopedScenes[0].id);
    }
  }, [scopedScenes, activeSceneIndex, selectedStoryboardSceneId, setSelectedStoryboardSceneId]);

  useEffect(() => {
    if (pendingCreateTrigger === 'storyboards') {
      openManualCreateModal();
      clearPendingCreateTrigger();
    }
  }, [pendingCreateTrigger, clearPendingCreateTrigger]);

  // Cumulative timing windows (e.g. 0:00 - 0:05)
  const sceneTimings = useMemo(() => {
    let cursor = 0;
    return scopedScenes.map((sc) => {
      const dur = typeof sc.durationSec === 'number' && sc.durationSec > 0 ? sc.durationSec : 5;
      const start = cursor;
      const end = cursor + dur;
      cursor = end;
      return { start, end, duration: dur };
    });
  }, [scopedScenes]);

  const totalDurationSec =
    sceneTimings.length > 0 ? sceneTimings[sceneTimings.length - 1].end : 0;

  // Genuine completion %: average readiness across scenes (title + description + image)
  const completionPct = useMemo(() => {
    if (scopedScenes.length === 0) return 0;
    const points = scopedScenes.reduce((sum, sc) => {
      let score = 0;
      if (sc.title?.trim() || sc.narration?.trim()) score += 1;
      if (sc.visualDescription?.trim()) score += 1;
      if (isSafeImageSrc(sc.generatedImageUrl) || isSafeImageSrc(sc.referenceImageUrl)) score += 1;
      return sum + score / 3;
    }, 0);
    return Math.round((points / scopedScenes.length) * 100);
  }, [scopedScenes]);

  const activeProject = useMemo(
    () => activeProjects.find((p) => p.id === selectedProjectId) || null,
    [activeProjects, selectedProjectId]
  );

  const libraryImages = useMemo(() => {
    const q = libraryQuery.trim().toLowerCase();
    return store.references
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
  }, [store.references, libraryQuery]);

  const getSceneImageSrc = (sc: StoryboardScene | null | undefined): string => {
    if (!sc) return '';
    if (isSafeImageSrc(sc.generatedImageUrl)) return sc.generatedImageUrl!;
    if (isSafeImageSrc(sc.referenceImageUrl)) return sc.referenceImageUrl!;
    return '';
  };

  const openFrameSheet = (sceneId: string, initialTab: FrameSheetTab = 'photo') => {
    setFrameSheetInitialTab(initialTab);
    setFrameSheetSceneId(sceneId);
  };

  const openManualCreateModal = (afterSceneId?: string) => {
    setInsertAfterId(afterSceneId);
    setNewTitle('');
    setNewDescription('');
    setNewNarration('');
    setNewCameraAngle('Eye-level medium shot');
    setNewCameraMovement('Slow push-in');
    setNewLighting('Crisp white rim light on dark charcoal backdrop');
    setNewDurationSec(defaultDurationSec);
    setNewInitialImageUrl('');
    setNewInitialImageSource(undefined);
    setNewFrameMethod('photo');
    setNewAiPrompt('');
    setNewAiGenerating(false);
    setNewDrawingSaving(false);
    setManualUploadError('');
    setManualModalOpen(true);
  };

  const handleManualModalImagePick = async (
    e: React.ChangeEvent<HTMLInputElement>,
    source: 'manual_upload' | 'camera'
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setManualUploading(true);
    setManualUploadError('');
    const res = await uploadMediaFileToLibrary(file, {
      projectId: selectedProjectId || undefined,
      title: newTitle.trim() || `Scene Frame (${file.name})`,
      allowDuplicate: true,
    });
    setManualUploading(false);
    if (!res.ok || !res.fileUrl) {
      setManualUploadError(res.error || 'Failed to upload image.');
      return;
    }
    setNewInitialImageUrl(res.fileUrl);
    setNewInitialImageSource(source);
  };

  const handleManualModalSaveDrawing = async (file: File, previewDataUrl: string) => {
    setNewDrawingSaving(true);
    setManualUploadError('');
    const res = await uploadMediaFileToLibrary(file, {
      projectId: selectedProjectId || undefined,
      title: newTitle.trim() ? `Sketch: ${newTitle.trim()}` : `Scene Sketch`,
      allowDuplicate: true,
    });
    setNewDrawingSaving(false);
    if (res.ok && res.fileUrl) {
      setNewInitialImageUrl(res.fileUrl);
      setNewInitialImageSource('manual_drawing');
      return;
    }
    if (previewDataUrl) {
      setNewInitialImageUrl(previewDataUrl);
      setNewInitialImageSource('manual_drawing');
      return;
    }
    setManualUploadError(res.error || 'Could not save drawing.');
  };

  const handleManualModalGenerateAi = async () => {
    const promptToUse = newAiPrompt.trim() || newDescription.trim() || newTitle.trim();
    if (!promptToUse) {
      setManualUploadError('Enter a scene prompt or description before generating.');
      return;
    }
    setNewAiGenerating(true);
    setManualUploadError('');
    try {
      const res = await fetch('/api/gemini/storyboard-scene-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          taskId: createId('tsk'),
          sceneId: 'new_scene_preview',
          narration: newNarration.trim(),
          visualDescription: promptToUse,
          cameraAngle: newCameraAngle.trim() || undefined,
          cameraMovement: newCameraMovement.trim(),
          lighting: newLighting.trim() || undefined,
          styleDirection,
          aspectRatio: sceneAspectRatio,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        imageUrl?: string;
        error?: string;
      };
      if (!res.ok || data.error || !data.imageUrl) {
        setManualUploadError(data.error || `Image generation failed (${res.status}).`);
      } else {
        setNewInitialImageUrl(data.imageUrl);
        setNewInitialImageSource('ai_generated');
      }
    } catch (err) {
      setManualUploadError((err as Error).message || 'Could not reach image generator.');
    } finally {
      setNewAiGenerating(false);
    }
  };

  const handleSaveManualScene = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() && !newDescription.trim() && !newNarration.trim() && !newInitialImageUrl) {
      return;
    }
    const created = addStoryboardScene(
      {
        projectId: selectedProjectId || undefined,
        scriptId: scopeScriptId !== 'ALL' ? scopeScriptId : undefined,
        title: newTitle.trim() || `Scene ${scopedScenes.length + 1}`,
        durationSec: Math.max(1, Math.min(180, Number(newDurationSec) || 5)),
        imageSource: newInitialImageUrl ? newInitialImageSource || 'manual_upload' : undefined,
        narration: newNarration.trim(),
        visualDescription: newDescription.trim() || newTitle.trim(),
        characterOrObject: '',
        cameraAngle: newCameraAngle.trim() || undefined,
        cameraMovement: newCameraMovement.trim(),
        composition: 'Rule of thirds with clean negative space',
        lighting: newLighting.trim() || undefined,
        animationDirection: '',
        transition: 'Clean cut',
        referenceImageUrl: newInitialImageUrl || undefined,
        generatedImageUrl: newInitialImageUrl || undefined,
        imageHistory: newInitialImageUrl
          ? [
              {
                id: createId('scnimg'),
                prompt: newTitle.trim() || 'Initial manual image',
                imageUrl: newInitialImageUrl,
                model: newInitialImageSource || 'manual_upload',
                createdAt: new Date().toISOString(),
              },
            ]
          : undefined,
        productionNotes: '',
      },
      { insertAfterSceneId: insertAfterId }
    );
    setSelectedStoryboardSceneId(created.id);
    setManualModalOpen(false);
  };

  const handleCreateQuickProject = (e: React.FormEvent) => {
    e.preventDefault();
    if (!projTitle.trim()) return;
    const proj = createProject({
      title: projTitle.trim(),
      description: projDesc.trim() || 'Created from Storyboard Studio',
      category: projCategory,
      status: 'Storyboarding',
    });
    setSelectedProjectId(proj.id);
    setProjTitle('');
    setProjDesc('');
    setNewProjectModalOpen(false);
  };

  const handleGenerateSceneImage = async (
    scene: StoryboardScene,
    options?: {
      customPrompt?: string;
      editPrompt?: string;
      forceOverwriteManual?: boolean;
      extraRefUrls?: string[];
    }
  ) => {
    if (generatingSceneIds[scene.id]) return;

    const existingImg = getSceneImageSrc(scene);
    const isManual =
      Boolean(existingImg) &&
      (scene.imageSource === 'manual_upload' ||
        scene.imageSource === 'camera' ||
        scene.imageSource === 'manual_drawing' ||
        scene.imageSource === 'reference');

    if (isManual && !options?.forceOverwriteManual) {
      setManualRegenerateConfirmScene(scene);
      return;
    }

    const taskId = createId('tsk');
    const controller = new AbortController();
    registerTaskAbortController(taskId, controller);
    setActiveSceneTaskIds((prev) => ({ ...prev, [scene.id]: taskId }));
    setDismissedTaskIds((prev) => {
      const next = { ...prev };
      delete next[taskId];
      return next;
    });
    setGeneratingSceneIds((prev) => ({ ...prev, [scene.id]: true }));
    setSceneErrors((prev) => ({ ...prev, [scene.id]: '' }));

    const consistencyReferenceUrls: string[] = [...(options?.extraRefUrls || [])];
    if (scene.referenceImageUrl && !consistencyReferenceUrls.includes(scene.referenceImageUrl)) {
      consistencyReferenceUrls.push(scene.referenceImageUrl);
    }
    if (consistentVisualChain) {
      const sibling = store.storyboardScenes.find(
        (s) =>
          s.id !== scene.id &&
          !s.archivedAt &&
          ((scene.projectId && s.projectId === scene.projectId) ||
            (scene.scriptId && s.scriptId === scene.scriptId)) &&
          Boolean(s.generatedImageUrl)
      );
      if (sibling?.generatedImageUrl && !consistencyReferenceUrls.includes(sibling.generatedImageUrl)) {
        consistencyReferenceUrls.push(sibling.generatedImageUrl);
      }
    }

    try {
      const res = await fetch('/api/gemini/storyboard-scene-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          taskId,
          sceneId: scene.id,
          narration: scene.narration,
          visualDescription:
            options?.customPrompt ||
            scene.visualDescription ||
            scene.title ||
            `Scene ${scene.sceneNumber}`,
          characterOrObject: scene.characterOrObject,
          cameraAngle: scene.cameraAngle,
          cameraMovement: scene.cameraMovement,
          composition: scene.composition,
          lighting: scene.lighting,
          styleDirection,
          editPrompt: options?.editPrompt,
          sourceImageUrl: options?.editPrompt ? existingImg || undefined : undefined,
          consistencyReferenceUrls: consistencyReferenceUrls.slice(0, 3),
          aspectRatio: sceneAspectRatio,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        imageUrl?: string;
        model?: string;
        note?: string;
        usage?: AiUsageMetadata;
        cancelled?: boolean;
        error?: string;
      };
      if (res.status === 499 || data.cancelled) {
        return;
      }
      if (!res.ok || data.error || !data.imageUrl) {
        setSceneErrors((prev) => ({
          ...prev,
          [scene.id]: data.error || `Image render failed (${res.status}).`,
        }));
      } else {
        const turn: GeneratedMediaTurn = {
          id: createId('scnimg'),
          prompt:
            options?.editPrompt ||
            options?.customPrompt ||
            scene.visualDescription ||
            scene.title ||
            'AI Frame',
          imageUrl: data.imageUrl,
          model: data.model || 'gemini-3.1-flash-lite-image',
          note: data.note,
          createdAt: new Date().toISOString(),
        };
        updateStoryboardScene(scene.id, {
          generatedImageUrl: data.imageUrl,
          imageSource: 'ai_generated',
          imageHistory: [turn, ...(scene.imageHistory || [])].slice(0, 14),
        });
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setSceneErrors((prev) => ({
          ...prev,
          [scene.id]: (err as Error).message || 'Frame render error.',
        }));
      }
    } finally {
      unregisterTaskAbortController(taskId);
      setGeneratingSceneIds((prev) => ({ ...prev, [scene.id]: false }));
    }
  };

  const handleSuggestSceneDirection = async (scene: StoryboardScene) => {
    const taskId = createId('tsk');
    const controller = new AbortController();
    registerTaskAbortController(taskId, controller);
    setSuggestTaskId(taskId);
    setDismissedTaskIds((prev) => {
      const next = { ...prev };
      delete next[taskId];
      return next;
    });
    setSuggestLoading(true);
    setSceneErrors((prev) => ({ ...prev, [scene.id]: '' }));
    const idx = scopedScenes.findIndex((s) => s.id === scene.id);
    const neighborSummary = [
      idx > 0 ? `Previous: ${scopedScenes[idx - 1].title || scopedScenes[idx - 1].visualDescription}` : '',
      idx >= 0 && idx < scopedScenes.length - 1
        ? `Next: ${scopedScenes[idx + 1].title || scopedScenes[idx + 1].visualDescription}`
        : '',
    ]
      .filter(Boolean)
      .join(' | ');

    try {
      const res = await fetch('/api/gemini/storyboard-suggest-scene', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          taskId,
          projectId: scene.projectId || selectedProjectId || undefined,
          scriptId: scene.scriptId || (scopeScriptId !== 'ALL' ? scopeScriptId : undefined),
          sceneId: scene.id,
          sceneTitle: scene.title,
          visualDescription: scene.visualDescription,
          narration: scene.narration,
          neighborSummary,
          styleDirection,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        suggestion?: Partial<StoryboardScene>;
        cancelled?: boolean;
        error?: string;
      };
      if (res.status === 499 || data.cancelled) {
        return;
      }
      if (!res.ok || !data.suggestion) {
        setSceneErrors((prev) => ({
          ...prev,
          [scene.id]: data.error || 'Could not generate scene suggestion.',
        }));
      } else {
        setPendingSuggestion({ sceneId: scene.id, data: data.suggestion });
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setSceneErrors((prev) => ({
          ...prev,
          [scene.id]: (err as Error).message || 'Failed to suggest scene direction.',
        }));
      }
    } finally {
      unregisterTaskAbortController(taskId);
      setSuggestLoading(false);
    }
  };

  const handleSaveDraftClick = async () => {
    await saveStoryboardDraft(
      activeProject ? `${activeProject.title} Draft` : 'Storyboard Draft',
      {
        projectId: selectedProjectId || undefined,
        scriptId: scopeScriptId !== 'ALL' ? scopeScriptId : undefined,
      }
    );
    setDraftFeedback('Draft saved');
    window.setTimeout(() => setDraftFeedback(''), 2500);
  };

  const handleExportStoryboard = () => {
    const title = activeProject ? activeProject.title : 'All Projects';
    const lines = scopedScenes.map((sc, idx) => {
      const timing = sceneTimings[idx];
      return [
        `## Scene ${idx + 1}: ${sc.title || `Scene ${idx + 1}`} (${formatTimecode(timing.start)} - ${formatTimecode(timing.end)})`,
        `- **Duration:** ${timing.duration}s`,
        `- **Visual Description:** ${sc.visualDescription || '—'}`,
        `- **Narration:** ${sc.narration || '—'}`,
        `- **Camera Angle:** ${sc.cameraAngle || '—'} | **Movement:** ${sc.cameraMovement || '—'}`,
        `- **Lighting:** ${sc.lighting || '—'} | **Composition:** ${sc.composition || '—'}`,
        `- **Transition:** ${sc.transition || '—'}`,
        `- **Image URL:** ${getSceneImageSrc(sc) || 'None'}`,
      ].join('\n');
    });

    downloadTextFile(
      `storyboard-${(activeProject?.title || 'studio').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${new Date().toISOString().slice(0, 10)}.md`,
      `# CuriousPsychTy Storyboard — ${title}\nTotal Scenes: ${scopedScenes.length} | Runtime: ${formatTimecode(totalDurationSec)}\n\n${lines.join('\n\n')}`,
      'text/markdown;charset=utf-8'
    );
  };

  const handleLibraryUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLibraryUploading(true);
    setLibraryMessage('');
    const out = await uploadMediaFileToLibrary(file, {
      projectId: selectedProjectId || undefined,
      allowDuplicate: true,
    });
    setLibraryUploading(false);
    setLibraryMessage(
      out.ok ? `Added "${file.name}" to Visual Library.` : out.error || 'Upload failed.'
    );
    window.setTimeout(() => setLibraryMessage(''), 3200);
  };

  const statusText = activeStoryboardTask
    ? 'Rendering'
    : saveStatus === 'saving'
    ? 'Saving'
    : saveStatus === 'unsaved'
    ? 'Draft'
    : 'Ready';

  const frameSheetScene = useMemo(
    () => scopedScenes.find((s) => s.id === frameSheetSceneId) || null,
    [scopedScenes, frameSheetSceneId]
  );

  // Completion ring SVG geometry
  const ringRadius = 22;
  const ringCirc = 2 * Math.PI * ringRadius;
  const ringOffset = ringCirc - (Math.min(100, Math.max(0, completionPct)) / 100) * ringCirc;

  return (
    <div className="w-full max-w-5xl mx-auto flex-1 flex flex-col gap-3.5 pb-2">
      {/* 1. HERO HEADER (Matches Reference Screenshot) */}
      <div className="flex items-center justify-between gap-2.5 pt-0.5">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-11 h-11 rounded-xl bg-[#16161A] border border-white/15 flex items-center justify-center shrink-0">
            <Clapperboard className="w-5 h-5 text-white" />
          </div>
          <div className="min-w-0">
            <h1 className="text-lg sm:text-2xl font-bold tracking-tight text-white truncate">
              Storyboard Studio
            </h1>
            <p className="text-[11px] sm:text-xs text-zinc-400 truncate">
              Plan. Visualize. Bring your story to life.
            </p>
          </div>
        </div>

        <div className="shrink-0 flex items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-[#131317] border border-white/12 text-[11px] font-medium text-zinc-200">
          <span
            className={`w-2 h-2 rounded-full ${
              statusText === 'Rendering'
                ? 'bg-amber-400'
                : statusText === 'Draft'
                ? 'bg-zinc-400'
                : 'bg-emerald-400'
            }`}
          />
          <span>{statusText}</span>
        </div>
      </div>

      {/* 2. PROJECT SELECTOR BAR */}
      <div className="flex items-center gap-2">
        <div className="flex-1 min-w-0 min-h-[44px] bg-[#111114] border border-white/12 rounded-xl px-3 flex items-center gap-2">
          <Folder className="w-4 h-4 text-zinc-300 shrink-0" />
          <select
            aria-label="Select Storyboard Project"
            value={selectedProjectId || ''}
            onChange={(e) => {
              const pid = e.target.value || null;
              setSelectedProjectId(pid);
              setScopeScriptId('ALL');
            }}
            className="w-full bg-transparent text-xs sm:text-sm font-medium text-white focus:outline-none truncate"
          >
            <option value="" className="bg-[#0D0D10]">
              All Projects ({store.storyboardScenes.filter((s) => !s.archivedAt).length} scenes)
            </option>
            {activeProjects.map((p) => (
              <option key={p.id} value={p.id} className="bg-[#0D0D10]">
                Project: {p.title}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={() => setNewProjectModalOpen(true)}
          className="min-h-[44px] px-3.5 rounded-xl bg-[#16161A] border border-white/15 hover:border-white/35 text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>New Project</span>
        </button>
      </div>

      {/* 3. SUB-NAVIGATION TABS (Storyboard / Scenes / Visual Library / Settings) */}
      <div className="grid grid-cols-4 border-b border-white/10">
        {[
          { id: 'storyboard' as StoryboardMainTab, label: 'Storyboard', icon: LayoutGrid },
          { id: 'scenes' as StoryboardMainTab, label: 'Scenes', icon: ImageIcon },
          { id: 'library' as StoryboardMainTab, label: 'Visual Library', icon: FolderOpen },
          { id: 'settings' as StoryboardMainTab, label: 'Settings', icon: Settings },
        ].map((tabItem) => {
          const Icon = tabItem.icon;
          const active = activeTab === tabItem.id;
          return (
            <button
              key={tabItem.id}
              type="button"
              onClick={() => setActiveTab(tabItem.id)}
              className={`min-h-[44px] px-1.5 py-2 flex items-center justify-center gap-1.5 text-[11px] sm:text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                active
                  ? 'border-white text-white'
                  : 'border-transparent text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{tabItem.label}</span>
            </button>
          );
        })}
      </div>

      {activeStoryboardTask && (
        <div className="px-3.5 py-2.5 rounded-xl border border-white/15 bg-[#121216] text-xs text-zinc-200 flex items-center justify-between gap-2">
          <span className="truncate">
            {activeStoryboardTask.title} — {activeStoryboardTask.stage}
          </span>
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 text-white" />
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 1: STORYBOARD MAIN STUDIO VIEW                                */}
      {/* ================================================================= */}
      {activeTab === 'storyboard' && (
        <div className="space-y-3.5">
          {/* STORYBOARD OVERVIEW CARD */}
          <section className="rounded-2xl border border-white/12 bg-[#0D0D10] p-3.5 sm:p-4 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-zinc-300" />
                <h2 className="text-sm font-semibold text-white">Storyboard Overview</h2>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('scenes')}
                className="min-h-[34px] px-2.5 py-1 rounded-full bg-[#16161B] border border-white/12 text-[11px] font-medium text-zinc-200 hover:text-white inline-flex items-center gap-1 whitespace-nowrap"
              >
                <span>View Details</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>

            {/* Hero Preview + Scene Count + Completion Ring */}
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  if (activeScene) {
                    const src = getSceneImageSrc(activeScene);
                    if (src) setLightboxSrc(src);
                    else setFrameSheetSceneId(activeScene.id);
                  } else {
                    openManualCreateModal();
                  }
                }}
                className="w-[38%] sm:w-44 aspect-video rounded-xl overflow-hidden border border-white/12 bg-[#050505] shrink-0 flex items-center justify-center relative text-left"
              >
                {getSceneImageSrc(activeScene || scopedScenes[0]) ? (
                  <img
                    src={getSceneImageSrc(activeScene || scopedScenes[0])}
                    alt="Storyboard overview preview"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="p-2 text-center space-y-1">
                    <Film className="w-4 h-4 text-zinc-500 mx-auto" />
                    <span className="block text-[10px] text-zinc-500 truncate max-w-[110px]">
                      {scopedScenes[0]?.title || 'Empty Canvas'}
                    </span>
                  </div>
                )}
              </button>

              <div className="flex-1 min-w-0 flex items-center justify-around gap-2">
                <div>
                  <p className="text-xl sm:text-2xl font-bold text-white tabular-nums leading-none">
                    {scopedScenes.length}
                  </p>
                  <p className="text-[11px] text-zinc-400 mt-1">Scenes</p>
                  <p className="text-[10px] font-mono text-zinc-500 tabular-nums mt-0.5">
                    {formatTimecode(totalDurationSec)} total
                  </p>
                </div>

                <div className="h-10 w-px bg-white/10" />

                <div className="flex items-center gap-2">
                  <div>
                    <p className="text-xl sm:text-2xl font-bold text-white tabular-nums leading-none">
                      {completionPct}%
                    </p>
                    <p className="text-[11px] text-zinc-400 mt-1">Complete</p>
                  </div>
                  <svg className="w-12 h-12 -rotate-90 shrink-0" viewBox="0 0 56 56" aria-hidden="true">
                    <circle
                      cx="28"
                      cy="28"
                      r={ringRadius}
                      fill="none"
                      stroke="rgba(255,255,255,0.1)"
                      strokeWidth="5"
                    />
                    <circle
                      cx="28"
                      cy="28"
                      r={ringRadius}
                      fill="none"
                      stroke="#5eead4"
                      strokeWidth="5"
                      strokeLinecap="round"
                      strokeDasharray={ringCirc}
                      strokeDashoffset={ringOffset}
                    />
                  </svg>
                </div>
              </div>
            </div>

            {/* Connected Horizontal Flow Strip (1 -> 2 -> 3) */}
            {scopedScenes.length > 0 && (
              <div className="rounded-xl border border-white/10 bg-[#08080A] p-2.5 space-y-2.5">
                <div className="flex items-center gap-2 overflow-x-auto pb-1">
                  {scopedScenes.map((sc, idx) => {
                    const img = getSceneImageSrc(sc);
                    const isSelected = activeScene?.id === sc.id;
                    const timing = sceneTimings[idx];
                    return (
                      <React.Fragment key={sc.id}>
                        <button
                          type="button"
                          onClick={() => setSelectedStoryboardSceneId(sc.id)}
                          className="shrink-0 w-[104px] text-left group"
                        >
                          <div
                            className={`aspect-video rounded-lg overflow-hidden relative bg-[#050505] border transition-all ${
                              isSelected
                                ? 'border-white ring-1 ring-white'
                                : 'border-white/15 group-hover:border-white/40'
                            }`}
                          >
                            {img ? (
                              <img
                                src={img}
                                alt={`Scene ${idx + 1}`}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-[10px] text-zinc-500 px-1.5 text-center line-clamp-2">
                                {sc.title || sc.visualDescription || `Scene ${idx + 1}`}
                              </div>
                            )}
                            <span className="absolute top-1 right-1 w-4 h-4 rounded-full bg-white text-black text-[10px] font-bold flex items-center justify-center tabular-nums">
                              {idx + 1}
                            </span>
                          </div>
                          <p className="text-[11px] font-medium text-white truncate mt-1">
                            {sc.title || `Scene ${idx + 1}`}
                          </p>
                          <p className="text-[10px] font-mono text-zinc-500 tabular-nums">
                            {formatTimecode(timing.start)} - {formatTimecode(timing.end)}
                          </p>
                        </button>
                        {idx < scopedScenes.length - 1 && (
                          <ArrowRight className="w-3.5 h-3.5 text-zinc-500 shrink-0 -mt-5" />
                        )}
                      </React.Fragment>
                    );
                  })}
                </div>

                {/* Progress Indicator Track */}
                <div className="flex items-center gap-1.5 px-1">
                  {scopedScenes.map((sc, idx) => {
                    const isSelected = activeScene?.id === sc.id;
                    return (
                      <button
                        key={`dot_${sc.id}`}
                        type="button"
                        aria-label={`Jump to Scene ${idx + 1}`}
                        onClick={() => setSelectedStoryboardSceneId(sc.id)}
                        className={`h-1.5 rounded-full transition-all ${
                          isSelected ? 'flex-1 bg-white' : 'w-2 bg-white/20 hover:bg-white/40'
                        }`}
                      />
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {/* SCENE EDITOR CARD */}
          <section className="rounded-2xl border border-white/12 bg-[#0D0D10] p-3.5 sm:p-4 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <Film className="w-4 h-4 text-zinc-300 shrink-0" />
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-white">Scene Editor</h2>
                  <p className="text-[11px] text-zinc-400 truncate">Edit your storyboard scene</p>
                </div>
              </div>

              {scopedScenes.length > 0 && (
                <div className="flex items-center gap-1 rounded-full bg-[#151519] border border-white/12 px-1.5 py-0.5 shrink-0">
                  <button
                    type="button"
                    aria-label="Previous scene"
                    disabled={activeSceneIndex <= 0}
                    onClick={() =>
                      setSelectedStoryboardSceneId(scopedScenes[activeSceneIndex - 1]?.id || null)
                    }
                    className="min-h-[34px] min-w-[34px] flex items-center justify-center text-zinc-300 hover:text-white disabled:opacity-30"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="text-xs font-mono font-medium text-white px-1 tabular-nums">
                    {activeSceneIndex + 1}/{scopedScenes.length}
                  </span>
                  <button
                    type="button"
                    aria-label="Next scene"
                    disabled={activeSceneIndex >= scopedScenes.length - 1}
                    onClick={() =>
                      setSelectedStoryboardSceneId(scopedScenes[activeSceneIndex + 1]?.id || null)
                    }
                    className="min-h-[34px] min-w-[34px] flex items-center justify-center text-zinc-300 hover:text-white disabled:opacity-30"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>

            {!activeScene ? (
              <div className="rounded-xl border border-dashed border-white/15 bg-[#070709] p-5 text-center space-y-3">
                <p className="text-xs font-medium text-white">
                  Build your storyboard manually or start from a script
                </p>
                <p className="text-[11px] text-zinc-400 max-w-md mx-auto">
                  Add scenes with your own photos, camera captures, or Reference Library images—AI generation is completely optional.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => openManualCreateModal()}
                    className="min-h-[44px] px-4 rounded-xl bg-white text-black text-xs font-semibold hover:bg-zinc-200 inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Create Scene Manually</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAiSheetMode('generate_script');
                      setAiSheetOpen(true);
                    }}
                    className="min-h-[44px] px-4 rounded-xl border border-white/20 text-xs font-medium text-white hover:bg-white/10 inline-flex items-center gap-1.5"
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>Generate from Script</span>
                  </button>
                </div>
              </div>
            ) : (
              <>
                {/* Two-Column Mobile-Compatible Split Editor */}
                <div className="grid grid-cols-12 gap-3 items-start">
                  {/* Left: Scene Image Frame + 3 Creation Method Buttons */}
                  <div className="col-span-12 sm:col-span-5 space-y-2">
                    <div className="aspect-video rounded-xl overflow-hidden border border-white/15 bg-[#050505] relative">
                      {getSceneImageSrc(activeScene) ? (
                        <>
                          <img
                            src={getSceneImageSrc(activeScene)}
                            alt={activeScene.title || `Scene ${activeScene.sceneNumber}`}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                          <button
                            type="button"
                            onClick={() => setLightboxSrc(getSceneImageSrc(activeScene))}
                            aria-label="Expand scene frame"
                            className="absolute bottom-1.5 right-1.5 w-8 h-8 rounded-lg bg-black/75 border border-white/20 text-white flex items-center justify-center hover:bg-black"
                          >
                            <Maximize2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center gap-1 p-3 text-center">
                          <ImageIcon className="w-4 h-4 text-zinc-500" />
                          <span className="text-[11px] font-medium text-zinc-300">No frame yet</span>
                          <span className="text-[10px] text-zinc-500">Choose a method below</span>
                        </div>
                      )}
                    </div>

                    {activeScene.imageSource && getSceneImageSrc(activeScene) && (
                      <p className="text-[10px] text-zinc-400 px-0.5">
                        Source ·{' '}
                        {activeScene.imageSource === 'manual_drawing'
                          ? 'Manual Drawing'
                          : activeScene.imageSource === 'camera'
                          ? 'Camera Photo'
                          : activeScene.imageSource === 'manual_upload'
                          ? 'Uploaded Photo'
                          : activeScene.imageSource === 'reference'
                          ? 'Reference Library'
                          : 'AI Generated'}
                      </p>
                    )}

                    {/* Three Clear Frame Creation Options */}
                    <div className="grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        onClick={() => openFrameSheet(activeScene.id, 'ai')}
                        className="min-h-[38px] px-1.5 py-1.5 rounded-lg border border-white/12 bg-[#070709] hover:border-white/35 hover:text-white text-[10px] sm:text-[11px] font-medium text-zinc-200 flex flex-col items-center justify-center gap-1 transition-colors"
                      >
                        <Sparkles className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate max-w-full">Generate</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openFrameSheet(activeScene.id, 'photo')}
                        className="min-h-[38px] px-1.5 py-1.5 rounded-lg border border-white/12 bg-[#070709] hover:border-white/35 hover:text-white text-[10px] sm:text-[11px] font-medium text-zinc-200 flex flex-col items-center justify-center gap-1 transition-colors"
                      >
                        <Camera className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate max-w-full">Add / Photo</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openFrameSheet(activeScene.id, 'draw')}
                        className="min-h-[38px] px-1.5 py-1.5 rounded-lg border border-white/12 bg-[#070709] hover:border-white/35 hover:text-white text-[10px] sm:text-[11px] font-medium text-zinc-200 flex flex-col items-center justify-center gap-1 transition-colors"
                      >
                        <Pencil className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate max-w-full">Draw</span>
                      </button>
                    </div>
                  </div>

                  {/* Right: Scene Title, Description, Duration */}
                  <div className="col-span-12 sm:col-span-7 space-y-2">
                    <div>
                      <label className="block text-[10px] font-medium text-zinc-400 mb-1">
                        Scene Title
                      </label>
                      <input
                        type="text"
                        value={activeScene.title ?? ''}
                        onChange={(e) =>
                          updateStoryboardScene(activeScene.id, { title: e.target.value })
                        }
                        placeholder={`Scene ${activeScene.sceneNumber} title`}
                        className="w-full min-h-[38px] bg-[#070709] border border-white/12 rounded-xl px-3 text-xs font-medium text-white focus:outline-none focus:border-white/40"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-medium text-zinc-400 mb-1">
                        Description
                      </label>
                      <textarea
                        rows={2}
                        value={activeScene.visualDescription}
                        onChange={(e) =>
                          updateStoryboardScene(activeScene.id, {
                            visualDescription: e.target.value,
                          })
                        }
                        placeholder="Describe what appears in this scene..."
                        className="w-full bg-[#070709] border border-white/12 rounded-xl p-2.5 text-xs text-zinc-100 leading-snug focus:outline-none focus:border-white/40"
                      />
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span className="text-[11px] text-zinc-300 whitespace-nowrap">
                        Duration (sec)
                      </span>
                      <div className="flex items-center rounded-xl bg-[#070709] border border-white/12 px-1.5 min-h-[36px] gap-1">
                        <Clock className="w-3.5 h-3.5 text-zinc-400 ml-1" />
                        <input
                          type="number"
                          min={1}
                          max={180}
                          aria-label="Scene duration in seconds"
                          value={activeScene.durationSec ?? 5}
                          onChange={(e) =>
                            updateStoryboardScene(activeScene.id, {
                              durationSec: Math.max(1, Math.min(180, Number(e.target.value) || 5)),
                            })
                          }
                          className="w-10 bg-transparent text-xs font-mono text-white text-center focus:outline-none tabular-nums"
                        />
                        <div className="flex flex-col">
                          <button
                            type="button"
                            aria-label="Increase duration"
                            onClick={() =>
                              updateStoryboardScene(activeScene.id, {
                                durationSec: Math.min(180, (activeScene.durationSec ?? 5) + 1),
                              })
                            }
                            className="text-zinc-400 hover:text-white leading-none px-1"
                          >
                            <ArrowUp className="w-2.5 h-2.5" />
                          </button>
                          <button
                            type="button"
                            aria-label="Decrease duration"
                            onClick={() =>
                              updateStoryboardScene(activeScene.id, {
                                durationSec: Math.max(1, (activeScene.durationSec ?? 5) - 1),
                              })
                            }
                            className="text-zinc-400 hover:text-white leading-none px-1"
                          >
                            <ArrowDown className="w-2.5 h-2.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Expandable Visual Direction & Narration Drawer */}
                <div className="rounded-xl border border-white/10 bg-[#08080A] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setDirectionExpanded((prev) => !prev)}
                    className="w-full min-h-[40px] px-3 py-2 flex items-center justify-between text-xs font-medium text-zinc-300 hover:text-white"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      <span>Visual Direction, Narration & Shot Notes</span>
                    </span>
                    <ChevronDown
                      className={`w-4 h-4 transition-transform ${
                        directionExpanded ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  {directionExpanded && (
                    <div className="p-3 pt-1 border-t border-white/10 space-y-2.5">
                      <div>
                        <label className="block text-[10px] font-medium text-zinc-400 mb-1">
                          Narration / Dialogue
                        </label>
                        <textarea
                          rows={2}
                          value={activeScene.narration}
                          onChange={(e) =>
                            updateStoryboardScene(activeScene.id, { narration: e.target.value })
                          }
                          placeholder="Spoken line or caption for this scene..."
                          className="w-full bg-[#050505] border border-white/12 rounded-xl p-2.5 text-xs text-white"
                        />
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[10px] font-medium text-zinc-400 mb-1">
                            Camera Angle
                          </label>
                          <input
                            type="text"
                            value={activeScene.cameraAngle || ''}
                            onChange={(e) =>
                              updateStoryboardScene(activeScene.id, { cameraAngle: e.target.value })
                            }
                            placeholder="e.g. Eye-level medium"
                            className="w-full min-h-[38px] bg-[#050505] border border-white/12 rounded-lg px-2.5 text-xs text-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-medium text-zinc-400 mb-1">
                            Camera Movement
                          </label>
                          <input
                            type="text"
                            value={activeScene.cameraMovement || ''}
                            onChange={(e) =>
                              updateStoryboardScene(activeScene.id, {
                                cameraMovement: e.target.value,
                              })
                            }
                            placeholder="e.g. Slow push-in"
                            className="w-full min-h-[38px] bg-[#050505] border border-white/12 rounded-lg px-2.5 text-xs text-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-medium text-zinc-400 mb-1">
                            Lighting
                          </label>
                          <input
                            type="text"
                            value={activeScene.lighting || ''}
                            onChange={(e) =>
                              updateStoryboardScene(activeScene.id, { lighting: e.target.value })
                            }
                            placeholder="e.g. Soft rim light"
                            className="w-full min-h-[38px] bg-[#050505] border border-white/12 rounded-lg px-2.5 text-xs text-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-medium text-zinc-400 mb-1">
                            Transition
                          </label>
                          <input
                            type="text"
                            value={activeScene.transition || ''}
                            onChange={(e) =>
                              updateStoryboardScene(activeScene.id, { transition: e.target.value })
                            }
                            placeholder="e.g. Clean cut / Dissolve"
                            className="w-full min-h-[38px] bg-[#050505] border border-white/12 rounded-lg px-2.5 text-xs text-white"
                          />
                        </div>
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          disabled={suggestLoading}
                          onClick={() => handleSuggestSceneDirection(activeScene)}
                          className="min-h-[36px] px-3 rounded-lg border border-white/20 text-[11px] font-medium text-white hover:bg-white/10 inline-flex items-center gap-1.5 disabled:opacity-50"
                        >
                          {suggestLoading ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Wand2 className="w-3.5 h-3.5" />
                          )}
                          <span>Suggest Direction (AI)</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Inline AI Suggestion Preview Banner */}
                {pendingSuggestion && pendingSuggestion.sceneId === activeScene.id && (
                  <div className="rounded-xl border border-white/20 bg-[#121216] p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-white inline-flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>AI Scene Suggestion Ready</span>
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            updateStoryboardScene(activeScene.id, pendingSuggestion.data);
                            setPendingSuggestion(null);
                          }}
                          className="min-h-[32px] px-3 rounded-lg bg-white text-black text-[11px] font-semibold"
                        >
                          Apply
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingSuggestion(null)}
                          className="min-h-[32px] px-2.5 rounded-lg border border-white/15 text-[11px] text-zinc-300"
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                    <p className="text-[11px] text-zinc-300">
                      <strong className="text-white">{pendingSuggestion.data.title}:</strong>{' '}
                      {pendingSuggestion.data.visualDescription}
                    </p>
                    <p className="text-[10px] text-zinc-400">
                      Angle: {pendingSuggestion.data.cameraAngle} · Lighting:{' '}
                      {pendingSuggestion.data.lighting}
                    </p>
                  </div>
                )}

                {(() => {
                  const activeSceneTaskId = activeSceneTaskIds[activeScene.id];
                  const sceneTask =
                    (activeSceneTaskId ? getTaskById(activeSceneTaskId) : undefined) ||
                    getActiveTaskForModule('storyboards', activeScene.id);
                  const suggestTask = suggestTaskId ? getTaskById(suggestTaskId) : undefined;
                  const showSceneProgress =
                    Boolean(generatingSceneIds[activeScene.id]) ||
                    Boolean(
                      sceneTask &&
                        (sceneTask.status === 'failed' || sceneTask.status === 'cancelled') &&
                        !dismissedTaskIds[sceneTask.id]
                    );
                  const showSuggestProgress =
                    suggestLoading ||
                    Boolean(
                      suggestTask &&
                        (suggestTask.status === 'failed' || suggestTask.status === 'cancelled') &&
                        !dismissedTaskIds[suggestTask.id]
                    );
                  return (
                    <>
                      {showSceneProgress && (
                        <AiLiveProgress
                          task={sceneTask}
                          isLoading={Boolean(generatingSceneIds[activeScene.id])}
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
                          cancelling={Boolean(sceneTask && cancellingTaskIds[sceneTask.id])}
                          onCancel={sceneTask ? () => void cancelTask(sceneTask.id) : undefined}
                          onDismiss={
                            sceneTask
                              ? () =>
                                  setDismissedTaskIds((prev) => ({
                                    ...prev,
                                    [sceneTask.id]: true,
                                  }))
                              : undefined
                          }
                        />
                      )}
                      {showSuggestProgress && (
                        <AiLiveProgress
                          task={suggestTask}
                          isLoading={suggestLoading}
                          defaultMode="task"
                          agentName="Storyboard AI"
                          fallbackLabel="Drafting scene direction..."
                          fallbackSteps={[
                            'Inspecting neighboring scenes',
                            'Designing camera angle & lighting',
                            'Preparing scene suggestion',
                          ]}
                          compact
                          cancelling={Boolean(suggestTask && cancellingTaskIds[suggestTask.id])}
                          onCancel={suggestTask ? () => void cancelTask(suggestTask.id) : undefined}
                          onDismiss={
                            suggestTask
                              ? () =>
                                  setDismissedTaskIds((prev) => ({
                                    ...prev,
                                    [suggestTask.id]: true,
                                  }))
                              : undefined
                          }
                        />
                      )}
                      {!aiSheetOpen && activeStoryboardTask && (
                        <AiLiveProgress
                          task={activeStoryboardTask}
                          isLoading
                          defaultMode="task"
                          agentName="Storyboard AI"
                          compact
                          cancelling={Boolean(cancellingTaskIds[activeStoryboardTask.id])}
                          onCancel={() => void cancelTask(activeStoryboardTask.id)}
                        />
                      )}
                    </>
                  );
                })()}

                {sceneErrors[activeScene.id] && (
                  <p className="text-xs text-red-300 bg-red-950/30 border border-red-500/40 rounded-xl px-3 py-2">
                    {sceneErrors[activeScene.id]}
                  </p>
                )}

                {/* 3 SCENE EDITOR ACTION BUTTONS (Regenerate / Edit Frame / More Options) */}
                <div className="relative grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    disabled={Boolean(generatingSceneIds[activeScene.id])}
                    onClick={() => openFrameSheet(activeScene.id, 'ai')}
                    className="min-h-[42px] px-2.5 rounded-xl bg-[#16161B] border border-white/12 hover:border-white/35 text-xs font-medium text-white inline-flex items-center justify-center gap-1.5 disabled:opacity-45 whitespace-nowrap"
                  >
                    {generatingSceneIds[activeScene.id] ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span className="truncate">
                      {generatingSceneIds[activeScene.id]
                        ? 'Rendering'
                        : getSceneImageSrc(activeScene)
                        ? 'Regenerate'
                        : 'Generate'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => openFrameSheet(activeScene.id, 'photo')}
                    className="min-h-[42px] px-2.5 rounded-xl bg-[#16161B] border border-white/12 hover:border-white/35 text-xs font-medium text-white inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <ImageIcon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">Edit Frame</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setMoreMenuOpen((prev) => !prev)}
                    className="min-h-[42px] px-2.5 rounded-xl bg-[#16161B] border border-white/12 hover:border-white/35 text-xs font-medium text-white inline-flex items-center justify-center gap-1 whitespace-nowrap"
                  >
                    <span className="truncate">More Options</span>
                    <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                  </button>

                  {moreMenuOpen && (
                    <div className="absolute right-0 top-12 w-60 rounded-2xl border border-white/15 bg-[#121216] shadow-2xl z-30 p-1.5 space-y-0.5">
                      {[
                        {
                          label: 'Add / Take Photo',
                          icon: Upload,
                          action: () => openFrameSheet(activeScene.id, 'photo'),
                        },
                        {
                          label: 'Manual Drawing',
                          icon: Pencil,
                          action: () => openFrameSheet(activeScene.id, 'draw'),
                        },
                        {
                          label: 'Suggest Direction (AI)',
                          icon: Wand2,
                          action: () => handleSuggestSceneDirection(activeScene),
                        },
                        {
                          label: 'Insert Scene After',
                          icon: Plus,
                          action: () => openManualCreateModal(activeScene.id),
                        },
                        {
                          label: 'Duplicate Scene',
                          icon: Copy,
                          action: () => duplicateStoryboardScene(activeScene.id),
                        },
                        {
                          label: 'Ask Storyboard AI',
                          icon: Bot,
                          action: () => {
                            setAiSheetMode('chat');
                            setAiSheetOpen(true);
                          },
                        },
                        ...(getSceneImageSrc(activeScene)
                          ? [
                              {
                                label: 'Remove Image Only',
                                icon: ImageOff,
                                action: () =>
                                  updateStoryboardScene(activeScene.id, {
                                    generatedImageUrl: undefined,
                                    referenceImageUrl: undefined,
                                    imageSource: undefined,
                                  }),
                              },
                            ]
                          : []),
                        {
                          label: 'Delete Scene',
                          icon: Trash2,
                          danger: true,
                          action: () => setDeleteTarget(activeScene),
                        },
                      ].map((opt) => {
                        const Icon = opt.icon;
                        return (
                          <button
                            key={opt.label}
                            type="button"
                            onClick={() => {
                              setMoreMenuOpen(false);
                              opt.action();
                            }}
                            className={`w-full min-h-[40px] px-3 rounded-xl text-left text-xs font-medium flex items-center gap-2.5 transition-colors ${
                              opt.danger
                                ? 'text-red-300 hover:bg-red-950/50'
                                : 'text-zinc-200 hover:bg-white/10 hover:text-white'
                            }`}
                          >
                            <Icon className="w-3.5 h-3.5 shrink-0" />
                            <span>{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            )}
          </section>

          {/* TIMELINE CARD */}
          <section className="rounded-2xl border border-white/12 bg-[#0D0D10] p-3.5 sm:p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-zinc-300" />
                <h2 className="text-sm font-semibold text-white">Timeline</h2>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => openManualCreateModal(activeScene?.id)}
                  className="min-h-[34px] px-2.5 py-1 rounded-full bg-white text-black text-[11px] font-semibold hover:bg-zinc-200 inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Plus className="w-3 h-3" />
                  <span>Add Scene</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('scenes')}
                  className="min-h-[34px] px-2.5 py-1 rounded-full bg-[#16161B] border border-white/12 text-[11px] font-medium text-zinc-200 hover:text-white inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <span>View All</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              </div>
            </div>

            {scopedScenes.length === 0 ? (
              <p className="text-xs text-zinc-500 py-3 text-center">
                Timeline appears once you add scenes manually or generate from a script.
              </p>
            ) : (
              <div className="space-y-2">
                <div className="flex items-stretch gap-2 overflow-x-auto pb-1">
                  {scopedScenes.map((sc, idx) => {
                    const img = getSceneImageSrc(sc);
                    const timing = sceneTimings[idx];
                    const isSelected = activeScene?.id === sc.id;
                    return (
                      <div
                        key={`tl_${sc.id}`}
                        draggable
                        onDragStart={() => setDraggedSceneId(sc.id)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={() => {
                          if (draggedSceneId && draggedSceneId !== sc.id) {
                            reorderStoryboardScene(draggedSceneId, sc.id, {
                              projectId: selectedProjectId || undefined,
                              scriptId: scopeScriptId !== 'ALL' ? scopeScriptId : undefined,
                            });
                          }
                          setDraggedSceneId(null);
                        }}
                        onDragEnd={() => setDraggedSceneId(null)}
                        className="shrink-0 w-[104px] flex flex-col gap-1"
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedStoryboardSceneId(sc.id)}
                          className={`rounded-xl overflow-hidden border text-left transition-all ${
                            isSelected
                              ? 'border-white ring-1 ring-white'
                              : 'border-white/15 hover:border-white/40'
                          }`}
                        >
                          <div className="aspect-video bg-[#050505] relative">
                            {img ? (
                              <img
                                src={img}
                                alt={`Timeline Scene ${idx + 1}`}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-[10px] text-zinc-500 px-1 text-center truncate">
                                {sc.title || `Scene ${idx + 1}`}
                              </div>
                            )}
                            <span className="absolute top-1 left-1 w-4 h-4 rounded-full bg-white text-black text-[10px] font-bold flex items-center justify-center tabular-nums">
                              {idx + 1}
                            </span>
                          </div>
                          <div className="px-2 py-1 bg-[#141418] text-[10px] font-mono text-zinc-300 tabular-nums text-center">
                            {formatTimecode(timing.start)}–{formatTimecode(timing.end)}
                          </div>
                        </button>

                        {isSelected && (
                          <div className="flex items-center justify-between gap-0.5 px-0.5">
                            <button
                              type="button"
                              aria-label="Move scene earlier"
                              disabled={idx === 0}
                              onClick={() =>
                                moveStoryboardScene(sc.id, 'up', {
                                  projectId: selectedProjectId || undefined,
                                  scriptId: scopeScriptId !== 'ALL' ? scopeScriptId : undefined,
                                })
                              }
                              className="p-1 rounded bg-[#16161B] text-zinc-300 hover:text-white disabled:opacity-25"
                            >
                              <ArrowLeft className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              aria-label="Insert scene right after"
                              onClick={() => openManualCreateModal(sc.id)}
                              className="p-1 rounded bg-[#16161B] text-zinc-300 hover:text-white"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              aria-label="Move scene later"
                              disabled={idx === scopedScenes.length - 1}
                              onClick={() =>
                                moveStoryboardScene(sc.id, 'down', {
                                  projectId: selectedProjectId || undefined,
                                  scriptId: scopeScriptId !== 'ALL' ? scopeScriptId : undefined,
                                })
                              }
                              className="p-1 rounded bg-[#16161B] text-zinc-300 hover:text-white disabled:opacity-25"
                            >
                              <ArrowRight className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {/* BOTTOM ACTION BAR (Save Draft / Generate Scenes / Export Storyboard) */}
          <div className="grid grid-cols-3 gap-2 pt-1">
            <button
              type="button"
              onClick={handleSaveDraftClick}
              className="min-h-[46px] px-2.5 rounded-xl bg-[#16161B] border border-white/15 hover:border-white/35 text-xs font-medium text-white inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              {draftFeedback ? <Check className="w-4 h-4 text-emerald-400 shrink-0" /> : <Save className="w-4 h-4 shrink-0" />}
              <span className="truncate">{draftFeedback || 'Save Draft'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setAiSheetMode('generate_script');
                setAiSheetOpen(true);
              }}
              className="min-h-[46px] px-2.5 rounded-xl bg-white text-black hover:bg-zinc-200 text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shadow-sm"
            >
              <Sparkles className="w-4 h-4 shrink-0" />
              <span className="truncate">Generate Scenes</span>
            </button>

            <button
              type="button"
              disabled={scopedScenes.length === 0}
              onClick={handleExportStoryboard}
              className="min-h-[46px] px-2.5 rounded-xl bg-[#16161B] border border-white/15 hover:border-white/35 disabled:opacity-40 text-xs font-medium text-white inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span className="truncate">Export Storyboard</span>
            </button>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 2: SCENES MANAGEMENT & REORDERING VIEW                        */}
      {/* ================================================================= */}
      {activeTab === 'scenes' && (
        <div className="space-y-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={sceneSearch}
              onChange={(e) => setSceneSearch(e.target.value)}
              placeholder="Filter scenes..."
              className="flex-1 min-w-[160px] min-h-[44px] bg-[#111114] border border-white/12 rounded-xl px-3.5 text-xs text-white placeholder:text-zinc-500"
            />
            <select
              aria-label="Filter by script"
              value={scopeScriptId}
              onChange={(e) => setScopeScriptId(e.target.value)}
              className="min-h-[44px] bg-[#111114] border border-white/12 rounded-xl px-3 text-xs text-white"
            >
              <option value="ALL">All Scripts</option>
              {activeScripts.map((s) => (
                <option key={s.id} value={s.id}>
                  Script: {s.title}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => openManualCreateModal()}
              className="min-h-[44px] px-3.5 rounded-xl bg-white text-black text-xs font-semibold hover:bg-zinc-200 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Add Scene</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setAiSheetMode('chat');
                setAiSheetOpen(true);
              }}
              className="min-h-[44px] px-3.5 rounded-xl border border-white/15 bg-[#141418] text-xs font-medium text-white hover:border-white/35 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Bot className="w-4 h-4" />
              <span>Storyboard AI</span>
            </button>
          </div>

          {scopedScenes.length === 0 ? (
            <EmptyState
              icon={<Clapperboard className="w-5 h-5" />}
              title="No scenes in this storyboard"
              description="Add manual scenes or run Script-to-Storyboard generation."
              actionLabel="Add First Scene"
              onAction={() => openManualCreateModal()}
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {scopedScenes
                .map((sc, idx) => ({ sc, idx }))
                .filter(({ sc }) => {
                  const q = sceneSearch.trim().toLowerCase();
                  if (!q) return true;
                  return `${sc.title || ''} ${sc.visualDescription} ${sc.narration}`.toLowerCase().includes(q);
                })
                .map(({ sc, idx }) => {
                  const img = getSceneImageSrc(sc);
                  const timing = sceneTimings[idx];
                  return (
                    <article
                      key={sc.id}
                      draggable
                      onDragStart={() => setDraggedSceneId(sc.id)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => {
                        if (draggedSceneId && draggedSceneId !== sc.id) {
                          reorderStoryboardScene(draggedSceneId, sc.id, {
                            projectId: selectedProjectId || undefined,
                            scriptId: scopeScriptId !== 'ALL' ? scopeScriptId : undefined,
                          });
                        }
                        setDraggedSceneId(null);
                      }}
                      onDragEnd={() => setDraggedSceneId(null)}
                      className="rounded-2xl border border-white/12 bg-[#0D0D10] p-3.5 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <GripVertical className="w-4 h-4 text-zinc-500 shrink-0 cursor-grab" />
                          <span className="text-xs font-mono font-semibold text-white">
                            Scene {idx + 1}
                          </span>
                          <span className="text-xs text-zinc-300 truncate">
                            {sc.title || 'Untitled'}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <span className="text-[11px] font-mono text-zinc-400 mr-1 tabular-nums">
                            {formatTimecode(timing.start)}–{formatTimecode(timing.end)}
                          </span>
                          <button
                            type="button"
                            disabled={idx === 0}
                            aria-label="Move up"
                            onClick={() =>
                              moveStoryboardScene(sc.id, 'up', {
                                projectId: selectedProjectId || undefined,
                                scriptId: scopeScriptId !== 'ALL' ? scopeScriptId : undefined,
                              })
                            }
                            className="p-1.5 rounded-lg bg-[#16161B] text-zinc-300 hover:text-white disabled:opacity-25"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === scopedScenes.length - 1}
                            aria-label="Move down"
                            onClick={() =>
                              moveStoryboardScene(sc.id, 'down', {
                                projectId: selectedProjectId || undefined,
                                scriptId: scopeScriptId !== 'ALL' ? scopeScriptId : undefined,
                              })
                            }
                            className="p-1.5 rounded-lg bg-[#16161B] text-zinc-300 hover:text-white disabled:opacity-25"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="flex gap-3 items-start">
                        <button
                          type="button"
                          onClick={() => setFrameSheetSceneId(sc.id)}
                          className="w-28 aspect-video rounded-xl overflow-hidden border border-white/12 bg-[#050505] shrink-0 flex items-center justify-center"
                        >
                          {img ? (
                            <img
                              src={img}
                              alt={`Scene ${idx + 1}`}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <Upload className="w-4 h-4 text-zinc-500" />
                          )}
                        </button>
                        <div className="flex-1 min-w-0 space-y-1">
                          <p className="text-xs text-zinc-200 line-clamp-2">
                            {sc.visualDescription || 'No visual description yet.'}
                          </p>
                          <p className="text-[11px] text-zinc-500">
                            {sc.cameraAngle || 'Standard angle'} · {sc.lighting || 'Studio lighting'}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedStoryboardSceneId(sc.id);
                              setActiveTab('storyboard');
                            }}
                            className="min-h-[36px] px-3 rounded-lg bg-white text-black text-[11px] font-semibold"
                          >
                            Edit Scene
                          </button>
                          <button
                            type="button"
                            onClick={() => openFrameSheet(sc.id, 'ai')}
                            className="min-h-[36px] px-2.5 rounded-lg border border-white/15 text-[11px] text-zinc-200 hover:text-white inline-flex items-center gap-1"
                          >
                            <Sparkles className="w-3 h-3" />
                            <span>Generate</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openFrameSheet(sc.id, 'photo')}
                            className="min-h-[36px] px-2.5 rounded-lg border border-white/15 text-[11px] text-zinc-200 hover:text-white inline-flex items-center gap-1"
                          >
                            <Camera className="w-3 h-3" />
                            <span>Photo</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openFrameSheet(sc.id, 'draw')}
                            className="min-h-[36px] px-2.5 rounded-lg border border-white/15 text-[11px] text-zinc-200 hover:text-white inline-flex items-center gap-1"
                          >
                            <Pencil className="w-3 h-3" />
                            <span>Draw</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => duplicateStoryboardScene(sc.id)}
                            className="min-h-[36px] px-2.5 rounded-lg border border-white/15 text-[11px] text-zinc-200 hover:text-white inline-flex items-center gap-1"
                          >
                            <Copy className="w-3 h-3" />
                            <span>Duplicate</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openManualCreateModal(sc.id)}
                            className="min-h-[36px] px-2.5 rounded-lg border border-white/15 text-[11px] text-zinc-200 hover:text-white inline-flex items-center gap-1"
                          >
                            <Plus className="w-3 h-3" />
                            <span>Insert</span>
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(sc)}
                          aria-label="Delete scene"
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-red-400 hover:bg-white/10"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </article>
                  );
                })}
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 3: VISUAL LIBRARY (CENTRALIZED REFERENCE IMAGES + UPLOAD)     */}
      {/* ================================================================= */}
      {activeTab === 'library' && (
        <div className="space-y-3.5">
          <div className="rounded-2xl border border-white/12 bg-[#0D0D10] p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-white">Centralized Visual Library</h2>
                <p className="text-[11px] text-zinc-400">
                  Shared Reference Library images—tap any frame to assign it to{' '}
                  {activeScene ? `Scene ${activeSceneIndex + 1}` : 'a new scene'} without duplicate storage.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <label className="min-h-[40px] px-3.5 rounded-xl bg-white text-black text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:bg-zinc-200">
                  {libraryUploading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Upload className="w-3.5 h-3.5" />
                  )}
                  <span>{libraryUploading ? 'Uploading...' : 'Upload Image'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    disabled={libraryUploading}
                    onChange={handleLibraryUpload}
                    className="hidden"
                  />
                </label>
                <label className="min-h-[40px] px-3 rounded-xl border border-white/15 bg-[#16161B] text-xs font-medium text-white inline-flex items-center gap-1.5 cursor-pointer hover:border-white/35">
                  <Camera className="w-3.5 h-3.5" />
                  <span>Camera</span>
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    disabled={libraryUploading}
                    onChange={handleLibraryUpload}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            <input
              type="text"
              value={libraryQuery}
              onChange={(e) => setLibraryQuery(e.target.value)}
              placeholder="Search visual assets..."
              className="w-full min-h-[44px] bg-[#060608] border border-white/12 rounded-xl px-3.5 text-xs text-white placeholder:text-zinc-500"
            />

            {libraryMessage && (
              <p className="text-xs text-zinc-200 bg-white/[0.06] border border-white/15 rounded-xl px-3 py-2">
                {libraryMessage}
              </p>
            )}
          </div>

          {libraryImages.length === 0 ? (
            <EmptyState
              icon={<ImageIcon className="w-5 h-5" />}
              title="No images in Visual Library yet"
              description="Upload photos from your device or capture via camera above to share them across projects and scenes."
            />
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
              {libraryImages.map(({ item, src }) => (
                <div
                  key={item.id}
                  className="rounded-xl border border-white/12 bg-[#0D0D10] overflow-hidden flex flex-col justify-between"
                >
                  <button
                    type="button"
                    onClick={() => setLightboxSrc(src)}
                    className="aspect-video bg-[#050505] overflow-hidden"
                  >
                    <img
                      src={src}
                      alt={item.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </button>
                  <div className="p-2.5 space-y-2">
                    <p className="text-xs font-medium text-white truncate">{item.title}</p>
                    <button
                      type="button"
                      onClick={() => {
                        if (activeScene) {
                          const turn: GeneratedMediaTurn = {
                            id: createId('scnimg'),
                            prompt: `Library: ${item.title}`,
                            imageUrl: src,
                            model: 'reference',
                            createdAt: new Date().toISOString(),
                          };
                          updateStoryboardScene(activeScene.id, {
                            generatedImageUrl: src,
                            referenceImageUrl: src,
                            imageSource: 'reference',
                            imageHistory: [turn, ...(activeScene.imageHistory || [])].slice(0, 14),
                          });
                          setActiveTab('storyboard');
                        } else {
                          const created = addStoryboardScene({
                            projectId: selectedProjectId || item.projectId,
                            title: item.title,
                            durationSec: defaultDurationSec,
                            imageSource: 'reference',
                            narration: '',
                            visualDescription: item.description || item.title,
                            characterOrObject: '',
                            cameraMovement: 'Slow push-in',
                            animationDirection: '',
                            transition: 'Clean cut',
                            referenceImageUrl: src,
                            generatedImageUrl: src,
                            productionNotes: '',
                          });
                          setSelectedStoryboardSceneId(created.id);
                          setActiveTab('storyboard');
                        }
                      }}
                      className="w-full min-h-[34px] px-2.5 rounded-lg bg-white text-black text-[11px] font-semibold hover:bg-zinc-200"
                    >
                      {activeScene ? `Use in Scene ${activeSceneIndex + 1}` : 'Create Scene with Image'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 4: STORYBOARD SETTINGS, AI CHAT & SAVED DRAFT VERSIONS        */}
      {/* ================================================================= */}
      {activeTab === 'settings' && (
        <div className="space-y-3.5">
          <div className="rounded-2xl border border-white/12 bg-[#0D0D10] p-4 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-white">Storyboard Production Settings</h2>
              <button
                type="button"
                onClick={() => {
                  setAiSheetMode('chat');
                  setAiSheetOpen(true);
                }}
                className="min-h-[36px] px-3 rounded-xl bg-white text-black text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Bot className="w-3.5 h-3.5" />
                <span>Open Storyboard AI Chat</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  AI Frame Aspect Ratio
                </label>
                <select
                  value={sceneAspectRatio}
                  onChange={(e) => setSceneAspectRatio(e.target.value as '16:9' | '9:16')}
                  className="w-full min-h-[44px] bg-[#060608] border border-white/15 rounded-xl px-3 text-xs text-white"
                >
                  <option value="16:9">16:9 Widescreen (Long-Form)</option>
                  <option value="9:16">9:16 Portrait (Shorts / Reels)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Default New Scene Duration (sec)
                </label>
                <input
                  type="number"
                  min={1}
                  max={120}
                  value={defaultDurationSec}
                  onChange={(e) =>
                    setDefaultDurationSec(Math.max(1, Math.min(120, Number(e.target.value) || 5)))
                  }
                  className="w-full min-h-[44px] bg-[#060608] border border-white/15 rounded-xl px-3 text-xs text-white tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Global Visual & Style Direction
              </label>
              <textarea
                rows={3}
                value={styleDirection}
                onChange={(e) => setStyleDirection(e.target.value)}
                className="w-full bg-[#060608] border border-white/15 rounded-xl p-3 text-xs text-white"
              />
            </div>

            <label className="flex items-center gap-2.5 text-xs text-zinc-200 cursor-pointer">
              <input
                type="checkbox"
                checked={consistentVisualChain}
                onChange={(e) => setConsistentVisualChain(e.target.checked)}
                className="w-4 h-4 accent-white"
              />
              <span>Maintain visual style consistency across related project scenes</span>
            </label>
          </div>

          {/* Saved Draft Versions */}
          <div className="rounded-2xl border border-white/12 bg-[#0D0D10] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-white">Saved Draft Versions</h3>
                <p className="text-[11px] text-zinc-400">
                  Snapshots saved when you tap Save Draft. Restore any earlier storyboard state.
                </p>
              </div>
              <button
                type="button"
                onClick={handleSaveDraftClick}
                className="min-h-[38px] px-3 rounded-xl border border-white/20 text-xs font-medium text-white hover:bg-white/10 inline-flex items-center gap-1.5"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Save Snapshot Now</span>
              </button>
            </div>

            {!store.storyboardVersions || store.storyboardVersions.length === 0 ? (
              <p className="text-xs text-zinc-500 py-4 text-center border border-dashed border-white/12 rounded-xl">
                No storyboard snapshots saved yet.
              </p>
            ) : (
              <div className="divide-y divide-white/10 border border-white/10 rounded-xl overflow-hidden">
                {store.storyboardVersions.map((ver) => (
                  <div
                    key={ver.id}
                    className="p-3 bg-[#08080A] flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-white truncate">
                        v{ver.versionNumber} · {ver.label}
                      </p>
                      <p className="text-[11px] font-mono text-zinc-400 mt-0.5 tabular-nums">
                        {ver.sceneCount} scenes · {formatTimecode(ver.totalDurationSec)} ·{' '}
                        {formatRelativeDate(ver.createdAt)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        restoreStoryboardVersion(ver.id);
                        setActiveTab('storyboard');
                      }}
                      className="min-h-[36px] px-3 rounded-lg border border-white/15 text-[11px] font-medium text-white hover:bg-white hover:text-black inline-flex items-center gap-1 shrink-0 transition-colors"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Restore</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* MODALS & DRAWERS                                                  */}
      {/* ================================================================= */}
      <StoryboardImageSheet
        open={Boolean(frameSheetScene)}
        initialTab={frameSheetInitialTab}
        scene={frameSheetScene}
        aspectRatio={sceneAspectRatio}
        styleDirection={styleDirection}
        isGenerating={Boolean(frameSheetScene && generatingSceneIds[frameSheetScene.id])}
        errorMsg={frameSheetScene ? sceneErrors[frameSheetScene.id] : ''}
        onClose={() => setFrameSheetSceneId(null)}
        onGenerateAiImage={handleGenerateSceneImage}
      />

      <StoryboardAiSheet
        open={aiSheetOpen}
        initialMode={aiSheetMode}
        activeProjectId={selectedProjectId}
        styleDirection={styleDirection}
        onStyleDirectionChange={setStyleDirection}
        onScenesGenerated={(sid) => setScopeScriptId(sid)}
        onClose={() => setAiSheetOpen(false)}
      />

      {/* Scene Creation Modal (Generate, Add / Take Photo, or Manual Drawing) */}
      <StudioModal
        open={manualModalOpen}
        onClose={() => setManualModalOpen(false)}
        title="Add Storyboard Scene"
        subtitle="Create a frame using Generate, Add / Take Photo, or Manual Drawing"
        maxWidth={newFrameMethod === 'draw' ? 'max-w-2xl' : 'max-w-lg'}
      >
        <form onSubmit={handleSaveManualScene} className="space-y-3.5">
          <div className="grid grid-cols-3 gap-2.5">
            <div className="col-span-2">
              <label className="block text-xs font-medium text-zinc-300 mb-1">Scene Title *</label>
              <input
                type="text"
                required
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="e.g. The Quiet Moment"
                className="w-full min-h-[44px] bg-[#050505] border border-white/15 rounded-xl px-3 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1">Duration (s)</label>
              <input
                type="number"
                min={1}
                max={180}
                value={newDurationSec}
                onChange={(e) => setNewDurationSec(Number(e.target.value) || 5)}
                className="w-full min-h-[44px] bg-[#050505] border border-white/15 rounded-xl px-3 text-sm text-white tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1">
              Scene Visual Description
            </label>
            <textarea
              rows={2}
              value={newDescription}
              onChange={(e) => setNewDescription(e.target.value)}
              placeholder="What the viewer sees on screen (optional if attaching a photo or drawing)..."
              className="w-full bg-[#050505] border border-white/15 rounded-xl p-3 text-sm text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1">
              Narration / Caption (optional)
            </label>
            <input
              type="text"
              value={newNarration}
              onChange={(e) => setNewNarration(e.target.value)}
              placeholder="Voiceover line or subtitle..."
              className="w-full min-h-[44px] bg-[#050505] border border-white/15 rounded-xl px-3 text-sm text-white"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1">Visual Direction</label>
              <input
                type="text"
                value={newCameraAngle}
                onChange={(e) => setNewCameraAngle(e.target.value)}
                placeholder="Camera angle & framing"
                className="w-full min-h-[42px] bg-[#050505] border border-white/15 rounded-xl px-3 text-xs text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1">Lighting & Mood</label>
              <input
                type="text"
                value={newLighting}
                onChange={(e) => setNewLighting(e.target.value)}
                placeholder="Lighting mood"
                className="w-full min-h-[42px] bg-[#050505] border border-white/15 rounded-xl px-3 text-xs text-white"
              />
            </div>
          </div>

          {/* Scene Frame Creation Methods: Generate, Add / Take Photo, Manual Drawing */}
          <div className="rounded-xl border border-white/12 bg-[#070709] p-3 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-zinc-200">Scene Frame (optional)</p>
              {newInitialImageSource && newInitialImageUrl && (
                <span className="text-[10px] text-zinc-400">
                  {newInitialImageSource === 'manual_drawing'
                    ? 'Manual Drawing saved'
                    : newInitialImageSource === 'ai_generated'
                    ? 'AI Generated'
                    : newInitialImageSource === 'camera'
                    ? 'Camera Photo'
                    : newInitialImageSource === 'reference'
                    ? 'Library Image'
                    : 'Uploaded Photo'}
                </span>
              )}
            </div>

            <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#050505] border border-white/10">
              {[
                { id: 'ai' as const, label: 'Generate', icon: Sparkles },
                { id: 'photo' as const, label: 'Add / Take Photo', icon: Camera },
                { id: 'draw' as const, label: 'Manual Drawing', icon: Pencil },
              ].map((m) => {
                const Icon = m.icon;
                const active = newFrameMethod === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setNewFrameMethod(m.id);
                      setManualUploadError('');
                    }}
                    className={`min-h-[38px] px-1.5 rounded-lg text-[11px] font-medium flex items-center justify-center gap-1 transition-colors ${
                      active ? 'bg-white text-black' : 'text-zinc-300 hover:text-white'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{m.label}</span>
                  </button>
                );
              })}
            </div>

            {newInitialImageUrl && newFrameMethod !== 'draw' && (
              <div className="aspect-video rounded-lg overflow-hidden border border-white/15 relative">
                <img
                  src={newInitialImageUrl}
                  alt="Selected initial scene frame"
                  className="w-full h-full object-cover"
                />
                <button
                  type="button"
                  onClick={() => {
                    setNewInitialImageUrl('');
                    setNewInitialImageSource(undefined);
                  }}
                  className="absolute top-2 right-2 px-2.5 py-1 rounded-lg bg-black/80 text-[11px] text-red-200 border border-red-500/40"
                >
                  Remove
                </button>
              </div>
            )}

            {newFrameMethod === 'ai' && (
              <div className="space-y-2">
                <textarea
                  rows={2}
                  value={newAiPrompt}
                  onChange={(e) => setNewAiPrompt(e.target.value)}
                  placeholder="Describe the scene, characters, camera angle, composition, and visual details (or leave blank to use description above)..."
                  className="w-full bg-[#050505] border border-white/15 rounded-xl p-2.5 text-xs text-white placeholder:text-zinc-500"
                />
                <button
                  type="button"
                  disabled={newAiGenerating}
                  onClick={handleManualModalGenerateAi}
                  className="w-full min-h-[42px] px-4 rounded-xl bg-white text-black text-xs font-semibold hover:bg-zinc-200 disabled:opacity-45 inline-flex items-center justify-center gap-2"
                >
                  {newAiGenerating ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Wand2 className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {newAiGenerating
                      ? 'Generating Frame...'
                      : newInitialImageUrl
                      ? 'Regenerate Frame'
                      : 'Generate Frame'}
                  </span>
                </button>
              </div>
            )}

            {newFrameMethod === 'photo' && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label className="min-h-[42px] px-3 rounded-xl border border-white/15 bg-[#121216] hover:border-white/35 text-xs font-medium text-white inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors">
                    {manualUploading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" />
                    )}
                    <span>{manualUploading ? 'Uploading...' : 'Upload Image'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      disabled={manualUploading}
                      onChange={(e) => handleManualModalImagePick(e, 'manual_upload')}
                      className="hidden"
                    />
                  </label>

                  <label className="min-h-[42px] px-3 rounded-xl border border-white/15 bg-[#121216] hover:border-white/35 text-xs font-medium text-white inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors">
                    <Camera className="w-3.5 h-3.5" />
                    <span>Take Photo</span>
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      disabled={manualUploading}
                      onChange={(e) => handleManualModalImagePick(e, 'camera')}
                      className="hidden"
                    />
                  </label>
                </div>
                {libraryImages.length > 0 && (
                  <div className="flex items-center gap-2 overflow-x-auto pt-1">
                    {libraryImages.slice(0, 8).map(({ item, src }) => (
                      <button
                        key={`pick_${item.id}`}
                        type="button"
                        onClick={() => {
                          setNewInitialImageUrl(src);
                          setNewInitialImageSource('reference');
                        }}
                        className={`shrink-0 w-16 rounded-lg overflow-hidden border ${
                          newInitialImageUrl === src ? 'border-white ring-1 ring-white' : 'border-white/15'
                        }`}
                      >
                        <div className="aspect-video bg-[#050505]">
                          <img src={src} alt={item.title} className="w-full h-full object-cover" />
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}

            {newFrameMethod === 'draw' && (
              <StoryboardDrawingCanvas
                aspectRatio={sceneAspectRatio}
                existingImageUrl={newInitialImageUrl || undefined}
                saving={newDrawingSaving}
                compact
                saveLabel={newInitialImageUrl ? 'Update Drawing Preview' : 'Attach Drawing to Scene'}
                onSaveDrawing={async (file, dataUrl) => {
                  await handleManualModalSaveDrawing(file, dataUrl);
                  setNewFrameMethod('photo');
                }}
              />
            )}

            {manualUploadError && <p className="text-xs text-red-300">{manualUploadError}</p>}
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setManualModalOpen(false)}
              className="min-h-[44px] px-4 rounded-xl border border-white/15 text-xs text-zinc-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="min-h-[44px] px-5 rounded-xl bg-white text-black text-xs font-semibold hover:bg-zinc-200"
            >
              Save Scene
            </button>
          </div>
        </form>
      </StudioModal>

      {/* Quick Create Project Modal */}
      <StudioModal
        open={newProjectModalOpen}
        onClose={() => setNewProjectModalOpen(false)}
        title="New Storyboard Project"
        subtitle="Creates a centralized workspace project and binds this storyboard to it"
        maxWidth="max-w-md"
      >
        <form onSubmit={handleCreateQuickProject} className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1">Project Title *</label>
            <input
              type="text"
              required
              value={projTitle}
              onChange={(e) => setProjTitle(e.target.value)}
              placeholder="e.g. Good Listener"
              className="w-full min-h-[44px] bg-[#050505] border border-white/15 rounded-xl px-3.5 text-sm text-white"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1">Category</label>
            <select
              value={projCategory}
              onChange={(e) => setProjCategory(e.target.value as ProjectCategory)}
              className="w-full min-h-[44px] bg-[#050505] border border-white/15 rounded-xl px-3.5 text-sm text-white"
            >
              <option value="Long-form Video">Long-form Video</option>
              <option value="Short-form Video">Short-form Video</option>
              <option value="Research">Research</option>
              <option value="Experimental Project">Experimental Project</option>
              <option value="Other">Other</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1">Description</label>
            <textarea
              rows={2}
              value={projDesc}
              onChange={(e) => setProjDesc(e.target.value)}
              placeholder="Brief creative direction..."
              className="w-full bg-[#050505] border border-white/15 rounded-xl p-3 text-sm text-white"
            />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setNewProjectModalOpen(false)}
              className="min-h-[44px] px-4 rounded-xl border border-white/15 text-xs text-zinc-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="min-h-[44px] px-5 rounded-xl bg-white text-black text-xs font-semibold hover:bg-zinc-200"
            >
              Create & Select
            </button>
          </div>
        </form>
      </StudioModal>

      {/* Lightbox Image Preview Modal */}
      <StudioModal
        open={Boolean(lightboxSrc)}
        onClose={() => setLightboxSrc(null)}
        title="Scene Frame Preview"
        maxWidth="max-w-2xl"
      >
        {lightboxSrc && (
          <div className="space-y-3">
            <div className="rounded-xl overflow-hidden border border-white/15 bg-black">
              <img
                src={lightboxSrc}
                alt="Expanded storyboard frame"
                referrerPolicy="no-referrer"
                className="w-full max-h-[70vh] object-contain mx-auto"
              />
            </div>
            <div className="flex justify-between items-center gap-2">
              {activeScene && (
                <button
                  type="button"
                  onClick={() => {
                    setLightboxSrc(null);
                    setFrameSheetSceneId(activeScene.id);
                  }}
                  className="min-h-[40px] px-3.5 rounded-xl bg-white text-black text-xs font-semibold"
                >
                  Replace / Edit Image
                </button>
              )}
              <a
                href={lightboxSrc}
                download="storyboard-frame.png"
                className="min-h-[40px] px-3.5 rounded-xl border border-white/20 text-xs text-white inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download</span>
              </a>
            </div>
          </div>
        )}
      </StudioModal>

      {/* Manual Image Overwrite Confirmation */}
      <ConfirmDialog
        open={Boolean(manualRegenerateConfirmScene)}
        title="Replace Manual Image with AI?"
        message="This scene currently uses a manually uploaded, captured, or Reference Library image. Generating an AI image will replace it visually, while keeping your current image saved in Frame History."
        confirmLabel="Generate AI Replacement"
        onConfirm={() => {
          if (manualRegenerateConfirmScene) {
            const target = manualRegenerateConfirmScene;
            setManualRegenerateConfirmScene(null);
            void handleGenerateSceneImage(target, { forceOverwriteManual: true });
          }
        }}
        onCancel={() => setManualRegenerateConfirmScene(null)}
      />

      {/* Delete Scene Confirmation */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Storyboard Scene"
        message={`Remove Scene ${deleteTarget?.sceneNumber}${deleteTarget?.title ? ` ("${deleteTarget.title}")` : ''}? Remaining scenes renumber automatically.`}
        confirmLabel="Delete Scene"
        destructive
        onConfirm={() => {
          if (deleteTarget) deleteStoryboardScene(deleteTarget.id);
          setDeleteTarget(null);
        }}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
