import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  ArrowLeft,
  ArrowRight,
  Box,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Database,
  Download,
  ExternalLink,
  FileAudio,
  FileCode2,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Folder,
  FolderOpen,
  Grid2x2,
  Image as ImageIcon,
  Lightbulb,
  Link2,
  List as ListIcon,
  Loader2,
  MoreVertical,
  Music,
  Pencil,
  Presentation,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Search,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  Video,
  X,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext.tsx';
import type { ReferenceCategory, ReferenceItem, StudioStorageSummary } from '../../types/studio.ts';
import {
  formatFileSize,
  formatShortDate,
  isSafeHttpUrl,
  isSafeImageSrc,
} from '../../utils/studioUtils.ts';
import { AiLiveProgress } from '../ui/AiLiveProgress.tsx';
import { AiMarkdownRenderer } from '../ui/AiMarkdownRenderer.tsx';
import { ImportTextReferenceModal } from '../ui/ImportTextReferenceModal.tsx';
import { ConfirmDialog, EmptyState, StudioModal } from '../ui/StudioPrimitives.tsx';

const BLOCKED_EXECUTABLE_EXTENSIONS = new Set([
  '.exe',
  '.bat',
  '.cmd',
  '.com',
  '.msi',
  '.scr',
  '.pif',
  '.vbs',
  '.vbe',
  '.ps1',
  '.sh',
  '.app',
  '.dmg',
  '.pkg',
  '.deb',
  '.rpm',
]);

const MAX_UPLOAD_BYTES = 45 * 1024 * 1024;

type FolderKey = 'youtube' | 'videos' | 'images' | 'documents' | 'audio' | '3d';
type FilterTab =
  | 'All'
  | 'Folders'
  | 'Images'
  | 'Videos'
  | 'Documents'
  | 'Audio'
  | '3D Models'
  | 'Links'
  | 'AI Active'
  | 'Archive';

interface FolderMeta {
  key: FolderKey;
  title: string;
  badgeType: FolderKey;
}

const FOLDERS: FolderMeta[] = [
  { key: 'youtube', title: 'YouTube', badgeType: 'youtube' },
  { key: 'videos', title: 'MP4', badgeType: 'videos' },
  { key: 'images', title: 'PNG', badgeType: 'images' },
  { key: 'documents', title: 'Documents', badgeType: 'documents' },
  { key: 'audio', title: 'Audio', badgeType: 'audio' },
  { key: '3d', title: '3D Models', badgeType: '3d' },
];

const REFERENCE_CATEGORIES: ReferenceCategory[] = [
  'YouTube Videos',
  'Transcripts',
  'Thumbnails',
  'Images',
  'Screenshots',
  'Articles',
  'Research Documents',
  'Audio',
  'Videos',
  'Presentations',
  'Spreadsheets',
  '3D Models',
  'Code & Web',
  'Other References',
];

function getFileExtension(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx).toLowerCase() : '';
}

function getFolderKeyForItem(item: ReferenceItem): FolderKey {
  const label = (item.folderLabel || '').toLowerCase();
  if (label === 'youtube' || item.category === 'YouTube Videos' || item.sourceKind === 'youtube') {
    return 'youtube';
  }
  if (label === '3d models' || item.category === '3D Models' || item.previewKind === '3d') {
    return '3d';
  }
  if (label === 'audio' || item.category === 'Audio' || item.previewKind === 'audio') {
    return 'audio';
  }
  if (label === 'mp4' || label === 'videos' || item.category === 'Videos' || item.previewKind === 'video') {
    return 'videos';
  }
  if (
    label === 'png' ||
    label === 'images' ||
    item.category === 'Images' ||
    item.category === 'Thumbnails' ||
    item.category === 'Screenshots' ||
    item.previewKind === 'image'
  ) {
    return 'images';
  }
  return 'documents';
}

function getItemFormatLabel(item: ReferenceItem): string {
  if (item.folderLabel && item.folderLabel.trim()) {
    return item.folderLabel.trim();
  }
  if (item.category === 'YouTube Videos' || item.sourceKind === 'youtube') return 'YouTube';
  if (item.fileType && item.fileType.trim()) {
    const clean = item.fileType.trim();
    if (clean.length <= 14) return clean.toUpperCase();
  }
  if (item.fileName) {
    const ext = getFileExtension(item.fileName).replace(/^\./, '').toUpperCase();
    if (ext) return ext;
  }
  if (item.previewKind === 'link') return 'Link';
  return item.category;
}

function formatStorageCompact(bytes?: number | null): string {
  if (bytes === undefined || bytes === null || Number.isNaN(bytes)) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb < 1024) {
    return mb < 1 && bytes > 0 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
  }
  return `${(mb / 1024).toFixed(2)} GB`;
}

const SilverFolderGraphic: React.FC<{ badgeType: FolderKey }> = ({ badgeType }) => {
  return (
    <div className="relative w-14 h-12 shrink-0 select-none">
      <svg viewBox="0 0 64 52" className="w-full h-full drop-shadow-[0_2px_8px_rgba(255,255,255,0.08)]" fill="none">
        <defs>
          <linearGradient id={`folderBack_${badgeType}`} x1="0" y1="0" x2="64" y2="52" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#9FA3AB" />
            <stop offset="100%" stopColor="#5D6169" />
          </linearGradient>
          <linearGradient id={`folderFront_${badgeType}`} x1="0" y1="10" x2="64" y2="52" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#F4F5F7" />
            <stop offset="48%" stopColor="#D7D9DF" />
            <stop offset="100%" stopColor="#A6AAB4" />
          </linearGradient>
        </defs>
        <path
          d="M4 9C4 5.686 6.686 3 10 3H23.5C25.5 3 27.3 4 28.4 5.6L30.4 8.5C31.1 9.4 32.2 10 33.4 10H54C57.314 10 60 12.686 60 16V43C60 46.314 57.314 49 54 49H10C6.686 49 4 46.314 4 43V9Z"
          fill={`url(#folderBack_${badgeType})`}
        />
        <rect x="4" y="13" width="56" height="36" rx="6" fill={`url(#folderFront_${badgeType})`} />
        <rect x="4" y="13" width="56" height="1.5" rx="0.75" fill="rgba(255,255,255,0.75)" />
      </svg>
      <div className="absolute right-2 bottom-1.5 w-6 h-6 rounded-md bg-[#131418] border border-black/30 flex items-center justify-center text-white shadow-sm">
        {badgeType === 'youtube' && <Video className="w-3.5 h-3.5" />}
        {badgeType === 'videos' && <FileVideo className="w-3.5 h-3.5" />}
        {badgeType === 'images' && <ImageIcon className="w-3.5 h-3.5" />}
        {badgeType === 'documents' && <FileText className="w-3.5 h-3.5" />}
        {badgeType === 'audio' && <Music className="w-3.5 h-3.5" />}
        {badgeType === '3d' && <Box className="w-3.5 h-3.5" />}
      </div>
    </div>
  );
};

function renderItemGlyph(item: ReferenceItem, className = 'w-6 h-6 text-zinc-200') {
  const folder = getFolderKeyForItem(item);
  if (folder === 'youtube') return <Video className={className} />;
  if (folder === 'videos' || item.previewKind === 'video') return <FileVideo className={className} />;
  if (folder === 'audio' || item.previewKind === 'audio') return <FileAudio className={className} />;
  if (folder === '3d' || item.previewKind === '3d') return <Box className={className} />;
  if (folder === 'images' || item.previewKind === 'image') return <ImageIcon className={className} />;
  if (item.previewKind === 'code') return <FileCode2 className={className} />;
  if (item.category === 'Presentations') return <Presentation className={className} />;
  if (item.category === 'Spreadsheets') return <FileSpreadsheet className={className} />;
  if (item.previewKind === 'link') return <Link2 className={className} />;
  return <FileText className={className} />;
}

export const ReferencesPage: React.FC = () => {
  const {
    store,
    selectedReferenceId,
    setSelectedReferenceId,
    uploadQueue,
    enqueueUploadFiles,
    retryUploadQueueItem,
    dismissUploadQueueItem,
    clearCompletedUploads,
    createReference,
    ingestReferenceUrl,
    replaceReferenceFileItem,
    smartOrganizeReferences,
    toggleReferenceAiSelection,
    updateReference,
    deleteReference,
    restoreArchivedAsset,
    permanentlyDeleteArchivedItem,
    fetchStorageSummary,
    createConversation,
    navigateTo,
    pendingCreateTrigger,
    clearPendingCreateTrigger,
    getActiveTaskForModule,
    getTaskById,
    cancelTask,
    cancellingTaskIds,
    registerTaskAbortController,
    unregisterTaskAbortController,
    cloudUser,
    cloudSyncStatus,
    cloudSyncError,
    cloudAuthBusy,
    cloudPendingOffline,
    signInCloudSync,
    syncCloudNow,
    localFileBlobIds,
    getLocalReferenceBlob,
    createStorageFolder,
    renameStorageFolder,
    deleteStorageFolder,
  } = useStudio();

  // Primary browsing & layout state
  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [activeTab, setActiveTab] = useState<FilterTab>('All');
  const [activeFolderKey, setActiveFolderKey] = useState<FolderKey | null>(null);
  const [activeCustomFolderId, setActiveCustomFolderId] = useState<string | null>(null);
  const [showAllItems, setShowAllItems] = useState(false);
  const [sortOrder, setSortOrder] = useState<'newest' | 'oldest' | 'title'>('newest');
  const [projectFilterId, setProjectFilterId] = useState('');
  const [storageSummary, setStorageSummary] = useState<StudioStorageSummary | null>(null);

  // Custom Storage Folders (synced via existing Firestore `fileAssets` subcollection)
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [folderModalMode, setFolderModalMode] = useState<'create' | 'rename'>('create');
  const [folderModalTargetId, setFolderModalTargetId] = useState<string | null>(null);
  const [folderNameInput, setFolderNameInput] = useState('');
  const [activeDetailBlobUrl, setActiveDetailBlobUrl] = useState<string | null>(null);
  const [activeDetailBlobChecked, setActiveDetailBlobChecked] = useState(false);

  // Inputs & upload helpers
  const anyFileInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement | null>(null);
  const replaceFileInputRef = useRef<HTMLInputElement | null>(null);
  const [replaceTargetId, setReplaceTargetId] = useState<string | null>(null);
  const [replaceBusy, setReplaceBusy] = useState(false);
  const [replaceStatus, setReplaceStatus] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [uploadFailures, setUploadFailures] = useState<Array<{ fileName: string; error: string }>>([]);

  // Menus & Modals
  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [textImportOpen, setTextImportOpen] = useState(false);
  const [linkUrlInput, setLinkUrlInput] = useState('');
  const [linkProjectId, setLinkProjectId] = useState('');
  const [linkSubmitting, setLinkSubmitting] = useState(false);
  const [linkError, setLinkError] = useState('');
  const [linkDuplicateNotice, setLinkDuplicateNotice] = useState('');

  // Manual link/note editor fallback & metadata modal
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [metaTitle, setMetaTitle] = useState('');
  const [metaLabel, setMetaLabel] = useState('');
  const [metaUrl, setMetaUrl] = useState('');
  const [metaCreator, setMetaCreator] = useState('');
  const [metaCategory, setMetaCategory] = useState<ReferenceCategory>('Other References');
  const [metaProjectId, setMetaProjectId] = useState('');
  const [metaDescription, setMetaDescription] = useState('');
  const [metaNotes, setMetaNotes] = useState('');
  const [metaTagsText, setMetaTagsText] = useState('');

  // Camera capture modal
  const [cameraModalOpen, setCameraModalOpen] = useState(false);
  const [cameraFacing, setCameraFacing] = useState<'environment' | 'user'>('environment');
  const [cameraStreamError, setCameraStreamError] = useState('');
  const [cameraStarting, setCameraStarting] = useState(false);
  const videoPreviewRef = useRef<HTMLVideoElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);

  // Smart Organization & Manage Labels Modal
  const [labelsModalOpen, setLabelsModalOpen] = useState(false);
  const [smartOrganizeBusy, setSmartOrganizeBusy] = useState(false);
  const [smartOrganizeMessage, setSmartOrganizeMessage] = useState('');

  // Delete / Archive confirmation
  const [deleteTarget, setDeleteTarget] = useState<ReferenceItem | null>(null);
  const [permDeleteTarget, setPermDeleteTarget] = useState<ReferenceItem | null>(null);
  const [statusBanner, setStatusBanner] = useState('');

  // AI insight / visual analysis inside Preview Modal
  const [aiAnalysisLoading, setAiAnalysisLoading] = useState<'insights' | 'visual_style' | null>(null);
  const [aiTaskId, setAiTaskId] = useState<string | null>(null);
  const [dismissedAiTaskId, setDismissedAiTaskId] = useState<string | null>(null);
  const [aiSummaryText, setAiSummaryText] = useState('');
  const [aiSummaryError, setAiSummaryError] = useState('');

  const loadStorage = useCallback(async () => {
    const res = await fetchStorageSummary();
    if (res.ok && res.summary) {
      setStorageSummary(res.summary);
    }
  }, [fetchStorageSummary]);

  useEffect(() => {
    void loadStorage();
  }, [loadStorage, store.references.length]);

  useEffect(() => {
    if (pendingCreateTrigger === 'references') {
      setLinkModalOpen(true);
      clearPendingCreateTrigger();
    }
  }, [pendingCreateTrigger, clearPendingCreateTrigger]);

  // Close menus on outside click
  useEffect(() => {
    if (!openMenuKey) return;
    const handleDocClick = () => setOpenMenuKey(null);
    window.addEventListener('click', handleDocClick);
    return () => window.removeEventListener('click', handleDocClick);
  }, [openMenuKey]);

  const stopCameraStream = useCallback(() => {
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
    }
    if (videoPreviewRef.current) {
      videoPreviewRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    if (!cameraModalOpen) {
      stopCameraStream();
      return;
    }

    let cancelled = false;
    const startCamera = async () => {
      stopCameraStream();
      setCameraStreamError('');
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraStreamError('Live camera preview is unavailable in this browser. Use Native Camera below.');
        return;
      }
      setCameraStarting(true);
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: cameraFacing },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        mediaStreamRef.current = stream;
        if (videoPreviewRef.current) {
          videoPreviewRef.current.srcObject = stream;
          await videoPreviewRef.current.play().catch(() => {});
        }
      } catch (err) {
        if (!cancelled) {
          setCameraStreamError(
            (err as Error)?.message || 'Camera permission denied or unavailable. Use Native Camera below.'
          );
        }
      } finally {
        if (!cancelled) setCameraStarting(false);
      }
    };

    void startCamera();
    return () => {
      cancelled = true;
      stopCameraStream();
    };
  }, [cameraModalOpen, cameraFacing, stopCameraStream]);

  const handleCaptureCameraFrame = () => {
    const video = videoPreviewRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const file = new File([blob], `camera-capture-${stamp}.jpg`, { type: 'image/jpeg' });
        setCameraModalOpen(false);
        void enqueueUploadFiles([file], {
          projectId: projectFilterId || undefined,
          sourceKind: 'camera',
        });
      },
      'image/jpeg',
      0.92
    );
  };

  const handleUniversalFileUpload = async (
    fileList: FileList | File[],
    sourceKind: 'upload' | 'camera' = 'upload'
  ) => {
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;

    const clientFailures: Array<{ fileName: string; error: string }> = [];
    const validFiles: File[] = [];

    for (const f of incoming) {
      const ext = getFileExtension(f.name);
      if (BLOCKED_EXECUTABLE_EXTENSIONS.has(ext)) {
        clientFailures.push({
          fileName: f.name,
          error: `Executable file "${ext}" is blocked for security.`,
        });
      } else if (f.size > MAX_UPLOAD_BYTES) {
        clientFailures.push({
          fileName: f.name,
          error: 'Exceeds the 45 MB per-file upload limit.',
        });
      } else {
        validFiles.push(f);
      }
    }

    if (clientFailures.length > 0) {
      setUploadFailures((prev) => [...clientFailures, ...prev].slice(0, 8));
    }

    if (validFiles.length === 0) return;

    await enqueueUploadFiles(validFiles, {
      projectId: projectFilterId || undefined,
      sourceKind,
    });
    void loadStorage();
  };

  const handleReplaceFileSelected = async (file: File) => {
    if (!replaceTargetId) return;
    const ext = getFileExtension(file.name);
    if (BLOCKED_EXECUTABLE_EXTENSIONS.has(ext)) {
      setReplaceStatus(`Executable file "${ext}" is blocked.`);
      return;
    }
    setReplaceBusy(true);
    setReplaceStatus('');
    const result = await replaceReferenceFileItem(replaceTargetId, file);
    setReplaceBusy(false);
    if (result.ok) {
      setReplaceStatus('File replaced safely. Labels & edits preserved.');
      void loadStorage();
      window.setTimeout(() => setReplaceStatus(''), 3000);
    } else {
      setReplaceStatus(result.error || 'Could not replace file.');
    }
    setReplaceTargetId(null);
  };

  const handleIngestUrlSubmit = async (allowDuplicate = false) => {
    const cleanUrl = linkUrlInput.trim();
    if (!cleanUrl || linkSubmitting) return;
    setLinkSubmitting(true);
    setLinkError('');
    setLinkDuplicateNotice('');

    const result = await ingestReferenceUrl(cleanUrl, {
      projectId: linkProjectId || projectFilterId || undefined,
      allowDuplicate,
    });

    setLinkSubmitting(false);
    if (result.ok && result.item) {
      setLinkUrlInput('');
      setLinkModalOpen(false);
      setStatusBanner(`Added "${result.item.title}" to ${getItemFormatLabel(result.item)}.`);
      void loadStorage();
      window.setTimeout(() => setStatusBanner(''), 3500);
      return;
    }

    if (result.existingId) {
      setLinkDuplicateNotice(result.error || 'This link already exists in your library.');
    } else {
      setLinkError(result.error || 'Failed to add URL.');
    }
  };

  const openMetadataModal = (item?: ReferenceItem) => {
    if (item) {
      setEditingId(item.id);
      setMetaTitle(item.title);
      setMetaLabel(item.folderLabel || getItemFormatLabel(item));
      setMetaUrl(item.url || '');
      setMetaCreator(item.creator || '');
      setMetaCategory(item.category);
      setMetaProjectId(item.projectId || '');
      setMetaDescription(item.description || '');
      setMetaNotes(item.notes || '');
      setMetaTagsText((item.tags || []).join(', '));
    } else {
      setEditingId(null);
      setMetaTitle('');
      setMetaLabel('');
      setMetaUrl('');
      setMetaCreator('');
      setMetaCategory('Articles');
      setMetaProjectId(projectFilterId || '');
      setMetaDescription('');
      setMetaNotes('');
      setMetaTagsText('');
    }
    setEditModalOpen(true);
  };

  const handleSaveMetadata = (e: React.FormEvent) => {
    e.preventDefault();
    if (!metaTitle.trim()) return;
    const tags = metaTagsText
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    if (editingId) {
      const existing = store.references.find((r) => r.id === editingId);
      const nextTitle = metaTitle.trim();
      const nextLabel = metaLabel.trim();
      updateReference(editingId, {
        title: nextTitle,
        folderLabel: nextLabel || undefined,
        url: metaUrl.trim(),
        creator: metaCreator.trim(),
        category: metaCategory,
        projectId: metaProjectId || undefined,
        description: metaDescription.trim(),
        notes: metaNotes.trim(),
        tags,
        userEditedTitle: existing ? existing.userEditedTitle || nextTitle !== existing.title : true,
        userEditedLabel: existing
          ? existing.userEditedLabel || nextLabel !== (existing.folderLabel || '')
          : Boolean(nextLabel),
      });
    } else {
      createReference({
        title: metaTitle.trim(),
        folderLabel: metaLabel.trim() || undefined,
        url: metaUrl.trim(),
        creator: metaCreator.trim(),
        category: metaCategory,
        projectId: metaProjectId || undefined,
        description: metaDescription.trim(),
        transcript: '',
        notes: metaNotes.trim(),
        tags,
        sourceKind: metaUrl.trim() ? 'url' : 'note',
        previewKind: 'link',
        processingStatus: 'ready',
        selectedForAi: true,
        userEditedTitle: true,
        userEditedLabel: Boolean(metaLabel.trim()),
      });
    }
    setEditModalOpen(false);
  };

  const handleSmartOrganize = async () => {
    if (smartOrganizeBusy) return;
    setSmartOrganizeBusy(true);
    setSmartOrganizeMessage('');
    const res = await smartOrganizeReferences();
    setSmartOrganizeBusy(false);
    if (res.ok) {
      setSmartOrganizeMessage(
        res.updatedCount
          ? `Smart Organization updated ${res.updatedCount} unedited reference${res.updatedCount === 1 ? '' : 's'}.`
          : 'All references already have clear titles and folder labels.'
      );
    } else {
      setSmartOrganizeMessage(res.error || 'Smart Organization failed.');
    }
  };

  const handleAnalyzeReference = async (item: ReferenceItem, mode: 'insights' | 'visual_style') => {
    const taskId = `tsk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const controller = new AbortController();
    registerTaskAbortController(taskId, controller);
    setAiTaskId(taskId);
    setDismissedAiTaskId(null);
    setAiAnalysisLoading(mode);
    setAiSummaryText('');
    setAiSummaryError('');
    try {
      const res = await fetch('/api/gemini/reference-analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          taskId,
          referenceId: item.id,
          title: item.title,
          creator: item.creator,
          category: item.category,
          description: item.description,
          transcript: item.transcript,
          extractedContent: item.extractedContent,
          notes: item.notes,
          imageUrl: item.imageUrl,
          fileUrl: item.fileUrl,
          mode,
          enableSearchGrounding: store.settings.enableSearchGrounding,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        summary?: string;
        cancelled?: boolean;
        error?: string;
      };
      if (res.status === 499 || data.cancelled) {
        return;
      }
      if (!res.ok || data.error) {
        setAiSummaryError(data.error || `Request failed (${res.status})`);
      } else {
        const text = data.summary || '';
        setAiSummaryText(text);
        if (mode === 'visual_style' && text) {
          updateReference(item.id, { aiAnalysis: text });
        }
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setAiSummaryError((err as Error).message);
      }
    } finally {
      unregisterTaskAbortController(taskId);
      setAiAnalysisLoading(null);
    }
  };

  const handleAskAiAboutReference = (refItem: ReferenceItem) => {
    updateReference(refItem.id, { selectedForAi: true });
    const conv = createConversation({
      title: `Ref: ${refItem.title.slice(0, 32)}`,
      agentRole: 'main',
      contextType: 'Research Context',
      projectId: refItem.projectId,
      selectedReferenceIds: [refItem.id],
      initialMessages: [
        {
          id: `msg_ref_${Date.now()}`,
          role: 'assistant',
          content: `Loaded reference "${refItem.title}" (${getItemFormatLabel(refItem)}). Its extracted context is now active for Ryuichi & specialist assistants.\n\nWhat would you like to analyze or create from this reference?`,
          createdAt: new Date().toISOString(),
        },
      ],
    });
    setSelectedReferenceId(null);
    navigateTo('assistant', { conversationId: conv.id });
  };

  // Data derivations
  const activeReferences = useMemo(
    () =>
      store.references.filter((r) => {
        if (r.archivedAt) return false;
        if (projectFilterId && r.projectId !== projectFilterId) return false;
        return true;
      }),
    [store.references, projectFilterId]
  );

  const archivedReferences = useMemo(
    () => store.references.filter((r) => Boolean(r.archivedAt)),
    [store.references]
  );

  const folderStats = useMemo(() => {
    return FOLDERS.map((folder) => {
      const items = activeReferences.filter((r) => getFolderKeyForItem(r) === folder.key);
      const totalBytes = items.reduce((sum, r) => sum + (r.fileSize || 0), 0);
      return { ...folder, count: items.length, totalBytes, items };
    });
  }, [activeReferences]);

  const recentItems = useMemo(() => {
    const copy = [...activeReferences];
    copy.sort((a, b) => {
      const tA = new Date(a.uploadedAt || a.createdAt).getTime();
      const tB = new Date(b.uploadedAt || b.createdAt).getTime();
      return tB - tA;
    });
    return copy.slice(0, 12);
  }, [activeReferences]);

  const localBlobIdSet = useMemo(() => new Set(localFileBlobIds), [localFileBlobIds]);

  const customFolders = useMemo(() => {
    const folders = (store.fileAssets ?? []).filter(
      (a) =>
        a.kind === 'folder' &&
        !a.archivedAt &&
        (!cloudUser?.uid || !a.ownerId || a.ownerId === cloudUser.uid)
    );
    return folders.map((folder) => {
      const items = activeReferences.filter((r) => r.customFolderId === folder.id);
      const totalBytes = items.reduce((sum, r) => sum + (r.fileSize || 0), 0);
      return { ...folder, count: items.length, totalBytes, items };
    });
  }, [store.fileAssets, activeReferences, cloudUser?.uid]);

  const activeCustomFolder = useMemo(
    () => (activeCustomFolderId ? customFolders.find((f) => f.id === activeCustomFolderId) ?? null : null),
    [customFolders, activeCustomFolderId]
  );

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    const base = activeTab === 'Archive' ? archivedReferences : activeReferences;
    const list = base.filter((r) => {
      if (activeCustomFolderId && r.customFolderId !== activeCustomFolderId) return false;
      if (activeFolderKey && getFolderKeyForItem(r) !== activeFolderKey) return false;
      if (activeTab === 'Images' && getFolderKeyForItem(r) !== 'images') return false;
      if (activeTab === 'Videos' && getFolderKeyForItem(r) !== 'videos' && getFolderKeyForItem(r) !== 'youtube') {
        return false;
      }
      if (activeTab === 'Documents' && getFolderKeyForItem(r) !== 'documents') return false;
      if (activeTab === 'Audio' && getFolderKeyForItem(r) !== 'audio') return false;
      if (activeTab === '3D Models' && getFolderKeyForItem(r) !== '3d') return false;
      if (activeTab === 'Links' && r.sourceKind !== 'url' && r.sourceKind !== 'youtube' && r.previewKind !== 'link' && !r.url) {
        return false;
      }
      if (activeTab === 'AI Active' && !r.selectedForAi) return false;

      if (!q) return true;
      return (
        r.title.toLowerCase().includes(q) ||
        (r.folderLabel || '').toLowerCase().includes(q) ||
        (r.fileName || '').toLowerCase().includes(q) ||
        (r.fileType || '').toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q) ||
        r.creator.toLowerCase().includes(q) ||
        r.tags.some((t) => t.toLowerCase().includes(q)) ||
        (r.extractedContent || '').toLowerCase().includes(q)
      );
    });

    list.sort((a, b) => {
      if (sortOrder === 'title') return a.title.localeCompare(b.title);
      const tA = new Date(a.uploadedAt || a.createdAt).getTime();
      const tB = new Date(b.uploadedAt || b.createdAt).getTime();
      return sortOrder === 'newest' ? tB - tA : tA - tB;
    });

    return list;
  }, [activeReferences, archivedReferences, activeTab, activeFolderKey, activeCustomFolderId, search, sortOrder]);

  const isFolderOverview =
    !search.trim() &&
    !activeFolderKey &&
    !activeCustomFolderId &&
    !showAllItems &&
    (activeTab === 'All' || activeTab === 'Folders');

  const activeDetailItem = store.references.find((r) => r.id === selectedReferenceId) ?? null;

  // Resolve local IndexedDB binary Blob URL when inspecting a reference item
  useEffect(() => {
    let revoked = false;
    let createdUrl: string | null = null;
    setActiveDetailBlobUrl(null);
    setActiveDetailBlobChecked(false);
    if (!activeDetailItem?.id) return;
    void getLocalReferenceBlob(activeDetailItem.id).then((rec) => {
      if (revoked) return;
      if (rec?.blob) {
        createdUrl = URL.createObjectURL(rec.blob);
        setActiveDetailBlobUrl(createdUrl);
      }
      setActiveDetailBlobChecked(true);
    });
    return () => {
      revoked = true;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [activeDetailItem?.id, getLocalReferenceBlob, cloudUser?.uid]);

  const isOfflineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
  const storageAuthLabel = isOfflineNow
    ? 'Offline'
    : cloudAuthBusy || cloudSyncStatus === 'loading'
      ? 'Connecting'
      : cloudSyncStatus === 'error'
        ? 'Connection failed'
        : cloudUser
          ? cloudPendingOffline || cloudSyncStatus === 'syncing'
            ? 'Synchronization pending'
            : cloudSyncStatus === 'synced'
              ? 'Connected'
              : 'Signed in'
          : 'Not signed in';
  const aiActiveCount = activeReferences.filter((r) => r.selectedForAi).length;
  const uploading = uploadQueue.some(
    (q) => q.phase === 'preparing' || q.phase === 'uploading' || q.phase === 'processing'
  );

  const storageUsedLabel = storageSummary
    ? formatStorageCompact(storageSummary.totalUsedBytes)
    : formatStorageCompact(activeReferences.reduce((acc, r) => acc + (r.fileSize || 0), 0));

  return (
    <div
      className={`w-full flex-1 flex flex-col space-y-4 transition-colors ${
        isDragging ? 'ring-1 ring-white/40 rounded-2xl' : ''
      }`}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          void handleUniversalFileUpload(e.dataTransfer.files, 'upload');
        }
      }}
    >
      {/* Hidden native inputs */}
      <input
        ref={anyFileInputRef}
        type="file"
        multiple
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void handleUniversalFileUpload(e.target.files, 'upload');
          }
          e.target.value = '';
        }}
        className="hidden"
      />
      <input
        ref={galleryInputRef}
        type="file"
        multiple
        accept="image/*,video/*"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void handleUniversalFileUpload(e.target.files, 'upload');
          }
          e.target.value = '';
        }}
        className="hidden"
      />
      <input
        ref={nativeCameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            setCameraModalOpen(false);
            void handleUniversalFileUpload(e.target.files, 'camera');
          }
          e.target.value = '';
        }}
        className="hidden"
      />
      <input
        ref={replaceFileInputRef}
        type="file"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleReplaceFileSelected(f);
          e.target.value = '';
        }}
        className="hidden"
      />

      {/* 1. Header Row matching Reference Library screenshot */}
      <div className="flex items-start justify-between gap-3 pt-0.5">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-12 h-12 rounded-2xl bg-[#101014] border border-white/15 flex items-center justify-center shrink-0">
            <Folder className="w-6 h-6 text-white" />
          </div>
          <div className="min-w-0">
            <h1 className="text-[22px] sm:text-2xl font-semibold tracking-tight text-white leading-tight truncate">
              Reference Library
            </h1>
            <p className="text-xs text-zinc-400 mt-0.5 leading-snug">
              Your central library for all reference files.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => navigateTo('settings', { settingsSubView: 'storage' })}
          title="Open Storage & Data Management"
          className="min-h-[38px] px-3 py-1.5 rounded-full bg-[#0D0D11] border border-white/15 hover:border-white/30 text-xs font-medium text-white inline-flex items-center gap-1.5 shrink-0 tabular-nums transition-colors"
        >
          <Database className="w-3.5 h-3.5 text-zinc-300" />
          <span>{storageUsedLabel} / 10 GB</span>
        </button>
      </div>

      {/* Spark-plan Account & Storage Persistence Status Strip */}
      <div className="rounded-xl border border-white/12 bg-[#0B0B0E] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-zinc-300">
          <span className="font-mono text-white border border-white/15 bg-[#050505] px-1.5 py-0.5 rounded text-[10px]">
            {storageAuthLabel}
          </span>
          <span className="text-zinc-400 truncate">
            {cloudUser
              ? `${cloudUser.email || 'Google account'} · Firestore metadata synced · Files stored locally in IndexedDB (${localFileBlobIds.length} on this device)`
              : 'Local IndexedDB mode · Sign in with Google to sync folders & file metadata via Firestore'}
          </span>
          {cloudSyncStatus === 'error' && cloudSyncError && (
            <span className="text-red-300 truncate">{cloudSyncError}</span>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              setFolderModalMode('create');
              setFolderModalTargetId(null);
              setFolderNameInput('');
              setFolderModalOpen(true);
            }}
            className="min-h-[28px] px-2.5 rounded-lg border border-white/15 text-[11px] text-zinc-200 hover:text-white hover:border-white/35 transition-colors"
          >
            + New Folder
          </button>
          {cloudUser ? (
            <button
              type="button"
              onClick={() => void syncCloudNow()}
              disabled={isOfflineNow || cloudSyncStatus === 'syncing'}
              className="min-h-[28px] px-2.5 rounded-lg border border-white/15 text-[11px] text-zinc-300 hover:text-white hover:border-white/35 disabled:opacity-40 transition-colors"
            >
              Sync
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void signInCloudSync()}
              disabled={cloudAuthBusy || isOfflineNow}
              className="min-h-[28px] px-2.5 rounded-lg bg-white text-black text-[11px] font-medium hover:bg-zinc-200 disabled:opacity-40 transition-colors"
            >
              {cloudAuthBusy ? 'Connecting...' : 'Sign in'}
            </button>
          )}
        </div>
      </div>

      {/* 2. Search Bar + Grid / List View Segmented Toggle */}
      <div className="flex items-center gap-2.5">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search references..."
            className="w-full min-h-[44px] bg-[#0B0B0E] border border-white/12 rounded-xl pl-10 pr-9 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/35"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-md flex items-center justify-center text-zinc-400 hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="bg-[#0B0B0E] border border-white/12 rounded-xl p-1 inline-flex items-center shrink-0">
          <button
            type="button"
            onClick={() => setViewMode('grid')}
            aria-label="Grid view"
            className={`min-w-[38px] min-h-[36px] rounded-lg flex items-center justify-center transition-colors ${
              viewMode === 'grid'
                ? 'bg-[#222229] text-white border border-white/15'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            <Grid2x2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setViewMode('list')}
            aria-label="List view"
            className={`min-w-[38px] min-h-[36px] rounded-lg flex items-center justify-center transition-colors ${
              viewMode === 'list'
                ? 'bg-[#222229] text-white border border-white/15'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            <ListIcon className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* 3. Quick Action Dock */}
      <div className="bg-white/10 border border-white/12 rounded-2xl grid grid-cols-3 sm:grid-cols-5 gap-px overflow-hidden">
        <button
          type="button"
          onClick={() => anyFileInputRef.current?.click()}
          disabled={uploading}
          className="bg-[#0B0B0E] min-h-[72px] px-1.5 py-2.5 flex flex-col items-center justify-center text-center hover:bg-[#131318] active:bg-[#191920] transition-colors disabled:opacity-50"
        >
          <Upload className="w-5 h-5 text-white mb-1" />
          <span className="text-[11px] font-medium text-white leading-tight">Upload Files</span>
          <span className="text-[10px] text-zinc-400 leading-tight mt-0.5">(Any Type)</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setLinkError('');
            setLinkDuplicateNotice('');
            setLinkModalOpen(true);
          }}
          className="bg-[#0B0B0E] min-h-[72px] px-1.5 py-2.5 flex flex-col items-center justify-center text-center hover:bg-[#131318] active:bg-[#191920] transition-colors"
        >
          <Link2 className="w-5 h-5 text-white mb-1" />
          <span className="text-[11px] font-medium text-white leading-tight">Add from Link</span>
          <span className="text-[10px] text-zinc-400 leading-tight mt-0.5">(URL)</span>
        </button>

        <button
          type="button"
          onClick={() => setTextImportOpen(true)}
          className="bg-[#0B0B0E] min-h-[72px] px-1.5 py-2.5 flex flex-col items-center justify-center text-center hover:bg-[#131318] active:bg-[#191920] transition-colors"
        >
          <FileText className="w-5 h-5 text-white mb-1" />
          <span className="text-[11px] font-medium text-white leading-tight">Import from Text</span>
          <span className="text-[10px] text-zinc-400 leading-tight mt-0.5">(Notes / Paste)</span>
        </button>

        <button
          type="button"
          onClick={() => setCameraModalOpen(true)}
          className="bg-[#0B0B0E] min-h-[72px] px-1.5 py-2.5 flex flex-col items-center justify-center text-center hover:bg-[#131318] active:bg-[#191920] transition-colors"
        >
          <Camera className="w-5 h-5 text-white mb-1" />
          <span className="text-[11px] font-medium text-white leading-tight">Take Photo</span>
          <span className="text-[10px] text-zinc-400 leading-tight mt-0.5">(Camera)</span>
        </button>

        <button
          type="button"
          onClick={() => galleryInputRef.current?.click()}
          disabled={uploading}
          className="bg-[#0B0B0E] min-h-[72px] px-1.5 py-2.5 flex flex-col items-center justify-center text-center hover:bg-[#131318] active:bg-[#191920] transition-colors disabled:opacity-50 col-span-2 sm:col-span-1"
        >
          <FolderOpen className="w-5 h-5 text-white mb-1" />
          <span className="text-[11px] font-medium text-white leading-tight">From Device</span>
          <span className="text-[10px] text-zinc-400 leading-tight mt-0.5">(Gallery)</span>
        </button>
      </div>

      {/* Transient Status / Blocked Files */}
      {statusBanner && (
        <div className="px-3.5 py-2.5 rounded-xl border border-white/20 bg-[#121216] text-xs text-white flex items-center justify-between gap-2">
          <span>{statusBanner}</span>
          <button type="button" onClick={() => setStatusBanner('')} className="text-zinc-400 hover:text-white">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {uploadFailures.length > 0 && (
        <div className="px-3.5 py-2.5 rounded-xl border border-red-500/40 bg-red-950/30 text-xs text-red-200 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold">Blocked / Over-Limit Files</span>
            <button type="button" onClick={() => setUploadFailures([])} className="text-red-300 hover:text-white">
              Dismiss
            </button>
          </div>
          {uploadFailures.map((f, idx) => (
            <p key={`${f.fileName}_${idx}`}>
              • <span className="font-mono">{f.fileName}</span>: {f.error}
            </p>
          ))}
        </div>
      )}

      {/* Real Upload Queue Progress */}
      {uploadQueue.length > 0 && (
        <section className="border border-white/15 bg-[#0B0B0E] rounded-2xl p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-white">
              Import Queue ({uploadQueue.length})
            </span>
            {uploadQueue.some((q) => q.phase === 'completed' || q.phase === 'duplicate') && (
              <button
                type="button"
                onClick={clearCompletedUploads}
                className="text-[11px] text-zinc-400 hover:text-white"
              >
                Clear Completed
              </button>
            )}
          </div>
          <div className="space-y-2">
            {uploadQueue.map((item) => (
              <div
                key={item.localId}
                className="border border-white/10 bg-[#050507] rounded-xl p-2.5 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 flex items-center gap-2">
                    {item.phase === 'completed' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    ) : item.phase === 'error' || item.phase === 'duplicate' ? (
                      <AlertCircle
                        className={`w-4 h-4 shrink-0 ${
                          item.phase === 'duplicate' ? 'text-amber-300' : 'text-red-400'
                        }`}
                      />
                    ) : (
                      <Loader2 className="w-4 h-4 text-white animate-spin shrink-0" />
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-white truncate">{item.fileName}</p>
                      <p className="text-[10px] font-mono text-zinc-400">
                        {item.fileType} · {formatFileSize(item.fileSize)}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-[11px] font-mono text-zinc-300">{item.stage}</span>
                    {item.phase === 'error' && (
                      <button
                        type="button"
                        onClick={() => void retryUploadQueueItem(item.localId)}
                        className="px-2 py-1 rounded border border-white/20 text-[10px] text-white"
                      >
                        <RotateCw className="w-3 h-3" />
                      </button>
                    )}
                    {item.phase === 'duplicate' && (
                      <button
                        type="button"
                        onClick={() => void retryUploadQueueItem(item.localId, true)}
                        className="px-2 py-1 rounded border border-amber-400/40 text-[10px] text-amber-200"
                      >
                        Save Copy
                      </button>
                    )}
                    {(item.phase === 'completed' ||
                      item.phase === 'error' ||
                      item.phase === 'duplicate') && (
                      <button
                        type="button"
                        onClick={() => dismissUploadQueueItem(item.localId)}
                        className="text-zinc-500 hover:text-white p-1"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                {(item.phase === 'preparing' ||
                  item.phase === 'uploading' ||
                  item.phase === 'processing') && (
                  <div className="w-full h-1 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-white transition-all duration-150"
                      style={{
                        width:
                          item.phase === 'uploading' && typeof item.uploadProgress === 'number'
                            ? `${item.uploadProgress}%`
                            : '45%',
                      }}
                    />
                  </div>
                )}
                {item.error && <p className="text-[11px] text-amber-300/90">{item.error}</p>}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 4. Category Filter Pills Strip matching screenshot */}
      <div className="bg-[#0B0B0E] border border-white/12 rounded-2xl p-1.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
        {(
          [
            { id: 'All', label: 'All', icon: <Grid2x2 className="w-3.5 h-3.5" /> },
            { id: 'Folders', label: 'Folders', icon: <Folder className="w-3.5 h-3.5" /> },
            { id: 'Images', label: 'Images', icon: <ImageIcon className="w-3.5 h-3.5" /> },
            { id: 'Videos', label: 'Videos', icon: <FileVideo className="w-3.5 h-3.5" /> },
            { id: 'Documents', label: 'Documents', icon: <FileText className="w-3.5 h-3.5" /> },
            { id: 'Audio', label: 'Audio', icon: <Music className="w-3.5 h-3.5" /> },
            { id: '3D Models', label: '3D Models', icon: <Box className="w-3.5 h-3.5" /> },
            { id: 'Links', label: 'Links', icon: <Link2 className="w-3.5 h-3.5" /> },
            { id: 'AI Active', label: `AI Active (${aiActiveCount})`, icon: <Sparkles className="w-3.5 h-3.5" /> },
            { id: 'Archive', label: `Archive (${archivedReferences.length})`, icon: <Archive className="w-3.5 h-3.5" /> },
          ] as Array<{ id: FilterTab; label: string; icon: React.ReactNode }>
        ).map((tab) => {
          const isActive = activeTab === tab.id && !activeFolderKey;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
                setActiveFolderKey(null);
                setShowAllItems(false);
              }}
              className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                isActive
                  ? 'bg-gradient-to-b from-zinc-200 to-zinc-400 text-black font-semibold shadow-sm'
                  : 'text-zinc-300 hover:text-white hover:bg-white/5'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Optional compact Sort / Project Scope Bar when drilled down or filtering */}
      {!isFolderOverview && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {(activeFolderKey || activeCustomFolderId || showAllItems) && (
              <button
                type="button"
                onClick={() => {
                  setActiveFolderKey(null);
                  setActiveCustomFolderId(null);
                  setShowAllItems(false);
                  setActiveTab('All');
                }}
                className="min-h-[38px] px-3 rounded-xl bg-[#0B0B0E] border border-white/15 text-xs font-medium text-white hover:bg-white/10 inline-flex items-center gap-1.5 shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Folders</span>
              </button>
            )}
            <span className="text-xs font-semibold text-white truncate">
              {activeCustomFolder
                ? activeCustomFolder.title
                : activeFolderKey
                  ? FOLDERS.find((f) => f.key === activeFolderKey)?.title || 'Folder'
                  : showAllItems
                    ? 'All References'
                    : activeTab}
              {' · '}
              <span className="text-zinc-400 font-normal">{filteredItems.length}</span>
            </span>
          </div>

          <div className="flex items-center gap-2">
            <select
              aria-label="Filter by project"
              value={projectFilterId}
              onChange={(e) => setProjectFilterId(e.target.value)}
              className="min-h-[36px] max-w-[140px] bg-[#0B0B0E] border border-white/12 rounded-xl px-2.5 text-xs text-zinc-200 focus:outline-none"
            >
              <option value="">All Projects</option>
              {store.projects
                .filter((p) => !p.archivedAt)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
            </select>
            <select
              aria-label="Sort references"
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value as 'newest' | 'oldest' | 'title')}
              className="min-h-[36px] bg-[#0B0B0E] border border-white/12 rounded-xl px-2.5 text-xs text-zinc-200 focus:outline-none"
            >
              <option value="newest">Newest</option>
              <option value="oldest">Oldest</option>
              <option value="title">Title A-Z</option>
            </select>
          </div>
        </div>
      )}

      {/* 5A. Folder Grid / List Overview matching screenshot */}
      {isFolderOverview ? (
        <div
          className={
            viewMode === 'grid' ? 'grid grid-cols-2 gap-3' : 'flex flex-col space-y-2.5'
          }
        >
          {folderStats.map((folder) => {
            const menuId = `folder_${folder.key}`;
            return (
              <div
                key={folder.key}
                className="relative bg-[#0B0B0E] border border-white/12 hover:border-white/25 rounded-2xl p-3.5 transition-colors flex flex-col justify-between gap-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveFolderKey(folder.key);
                      setShowAllItems(false);
                    }}
                    className={`flex ${
                      viewMode === 'list' ? 'items-center gap-3.5 text-left flex-1' : 'flex-col items-start text-left flex-1'
                    }`}
                  >
                    <SilverFolderGraphic badgeType={folder.badgeType} />
                    {viewMode === 'list' && (
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white truncate">{folder.title}</p>
                        <p className="text-[11px] text-zinc-400 tabular-nums mt-0.5">
                          {folder.count} {folder.count === 1 ? 'item' : 'items'} · {formatStorageCompact(folder.totalBytes)}
                        </p>
                      </div>
                    )}
                  </button>

                  <button
                    type="button"
                    aria-label={`${folder.title} actions`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setOpenMenuKey((prev) => (prev === menuId ? null : menuId));
                    }}
                    className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10 shrink-0"
                  >
                    <MoreVertical className="w-4 h-4" />
                  </button>
                </div>

                {viewMode === 'grid' && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveFolderKey(folder.key);
                      setShowAllItems(false);
                    }}
                    className="text-left"
                  >
                    <p className="text-sm font-semibold text-white truncate">{folder.title}</p>
                    <p className="text-[11px] text-zinc-400 tabular-nums mt-0.5">
                      {folder.count} {folder.count === 1 ? 'item' : 'items'} · {formatStorageCompact(folder.totalBytes)}
                    </p>
                  </button>
                )}

                {openMenuKey === menuId && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute right-2.5 top-11 z-30 w-44 rounded-xl bg-[#141419] border border-white/15 shadow-2xl py-1 text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setOpenMenuKey(null);
                        setActiveFolderKey(folder.key);
                      }}
                      className="w-full px-3 py-2 text-left text-white hover:bg-white/10"
                    >
                      Open Folder
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setOpenMenuKey(null);
                        anyFileInputRef.current?.click();
                      }}
                      className="w-full px-3 py-2 text-left text-zinc-200 hover:bg-white/10"
                    >
                      Upload Here
                    </button>
                    {folder.items.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setOpenMenuKey(null);
                          folder.items.forEach((it) => updateReference(it.id, { selectedForAi: true }));
                        }}
                        className="w-full px-3 py-2 text-left text-zinc-200 hover:bg-white/10"
                      >
                        Enable All for AI
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {/* User-created Custom Folders (metadata synced via Firestore `fileAssets`) */}
          {customFolders.map((cf) => (
            <div
              key={cf.id}
              className="relative bg-[#0B0B0E] border border-white/15 hover:border-white/30 rounded-2xl p-3.5 transition-colors flex flex-col justify-between gap-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setActiveCustomFolderId(cf.id);
                    setActiveFolderKey(null);
                    setShowAllItems(false);
                  }}
                  className="flex flex-col items-start text-left flex-1 min-w-0"
                >
                  <div className="w-10 h-10 rounded-xl border border-white/15 bg-[#121216] flex items-center justify-center mb-2">
                    <Folder className="w-5 h-5 text-white" />
                  </div>
                  <p className="text-sm font-semibold text-white truncate w-full">{cf.title}</p>
                  <p className="text-[11px] text-zinc-400 tabular-nums mt-0.5">
                    {cf.count} {cf.count === 1 ? 'item' : 'items'} · {formatStorageCompact(cf.totalBytes)}
                  </p>
                </button>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    aria-label={`Rename folder ${cf.title}`}
                    onClick={() => {
                      setFolderModalMode('rename');
                      setFolderModalTargetId(cf.id);
                      setFolderNameInput(cf.title);
                      setFolderModalOpen(true);
                    }}
                    className="w-7 h-7 rounded-lg border border-white/12 text-zinc-400 hover:text-white hover:border-white/30 flex items-center justify-center"
                  >
                    <Pencil className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete folder ${cf.title}`}
                    onClick={() => {
                      deleteStorageFolder(cf.id);
                      if (activeCustomFolderId === cf.id) setActiveCustomFolderId(null);
                      setStatusBanner(`Deleted folder "${cf.title}". Files inside remain in your library.`);
                    }}
                    className="w-7 h-7 rounded-lg border border-white/12 text-zinc-400 hover:text-red-300 hover:border-red-400/40 flex items-center justify-center"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
              <span className="text-[10px] font-mono text-zinc-500">
                {cloudUser ? 'Custom · Metadata synced' : 'Custom · Local'}
              </span>
            </div>
          ))}
        </div>
      ) : (
        /* 5B. Clean Items Grid or List (ONLY Title + File Type/Source Label + Menu/Open) */
        filteredItems.length === 0 ? (
          <EmptyState
            icon={<Folder className="w-5 h-5" />}
            title={activeTab === 'Archive' ? 'Archive is empty' : 'No matching references'}
            description={
              activeTab === 'Archive'
                ? 'Archived references stay here until restored or permanently deleted.'
                : 'Upload any file, capture a photo, or paste a link to add to this view.'
            }
            actionLabel={activeTab === 'Archive' ? undefined : 'Upload Files'}
            onAction={activeTab === 'Archive' ? undefined : () => anyFileInputRef.current?.click()}
          />
        ) : (
          <div
            className={
              viewMode === 'grid'
                ? 'grid grid-cols-2 sm:grid-cols-3 gap-3'
                : 'flex flex-col space-y-2'
            }
          >
            {filteredItems.map((item) => {
              const label = getItemFormatLabel(item);
              const thumbSrc =
                item.imageUrl || (item.previewKind === 'image' ? item.fileUrl : undefined);
              const menuId = `item_${item.id}`;

              if (viewMode === 'list') {
                return (
                  <div
                    key={item.id}
                    className="relative bg-[#0B0B0E] border border-white/12 hover:border-white/25 rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-3"
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedReferenceId(item.id)}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left"
                    >
                      <div className="w-11 h-11 rounded-xl bg-[#141418] border border-white/10 overflow-hidden flex items-center justify-center shrink-0">
                        {isSafeImageSrc(thumbSrc) ? (
                          <img
                            src={thumbSrc}
                            alt={item.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          renderItemGlyph(item, 'w-5 h-5 text-zinc-200')
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-white truncate">{item.title}</p>
                        <p className="text-[11px] text-zinc-400 font-mono truncate mt-0.5">
                          {label}
                        </p>
                      </div>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      {item.selectedForAi && !item.archivedAt && (
                        <span
                          title="AI Active"
                          className="w-2 h-2 rounded-full bg-white shrink-0 mr-1"
                        />
                      )}
                      <button
                        type="button"
                        aria-label={`Actions for ${item.title}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpenMenuKey((prev) => (prev === menuId ? null : menuId));
                        }}
                        className="w-9 h-9 rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10"
                      >
                        <MoreVertical className="w-4 h-4" />
                      </button>
                    </div>

                    {openMenuKey === menuId && (
                      <ItemActionPopover
                        item={item}
                        onClose={() => setOpenMenuKey(null)}
                        onOpen={() => setSelectedReferenceId(item.id)}
                        onRenameLabel={() => openMetadataModal(item)}
                        onToggleAi={() => toggleReferenceAiSelection(item.id)}
                        onReplace={() => {
                          setReplaceTargetId(item.id);
                          replaceFileInputRef.current?.click();
                        }}
                        onArchive={() =>
                          updateReference(item.id, { archivedAt: new Date().toISOString() })
                        }
                        onRestore={() => void restoreArchivedAsset('reference', item.id)}
                        onDelete={() =>
                          item.archivedAt ? setPermDeleteTarget(item) : setDeleteTarget(item)
                        }
                      />
                    )}
                  </div>
                );
              }

              return (
                <div
                  key={item.id}
                  className="relative bg-[#0B0B0E] border border-white/12 hover:border-white/25 rounded-2xl overflow-hidden flex flex-col"
                >
                  <button
                    type="button"
                    onClick={() => setSelectedReferenceId(item.id)}
                    className="w-full aspect-[4/3] bg-[#131318] relative flex items-center justify-center overflow-hidden"
                  >
                    {isSafeImageSrc(thumbSrc) ? (
                      <img
                        src={thumbSrc}
                        alt={item.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      renderItemGlyph(item, 'w-8 h-8 text-zinc-300')
                    )}
                    {item.previewKind === 'video' && (
                      <div className="absolute inset-0 flex items-center justify-center bg-black/25">
                        <div className="w-8 h-8 rounded-full bg-black/70 border border-white/25 flex items-center justify-center">
                          <Video className="w-3.5 h-3.5 text-white" />
                        </div>
                      </div>
                    )}
                    {item.selectedForAi && !item.archivedAt && (
                      <span
                        title="AI Active"
                        className="absolute left-2 top-2 w-2 h-2 rounded-full bg-white shadow"
                      />
                    )}
                  </button>

                  <div className="px-3 py-2.5 flex items-center justify-between gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSelectedReferenceId(item.id)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="text-xs font-semibold text-white truncate">{item.title}</p>
                      <p className="text-[10px] font-mono text-zinc-400 truncate mt-0.5">{label}</p>
                    </button>
                    <button
                      type="button"
                      aria-label={`Actions for ${item.title}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenMenuKey((prev) => (prev === menuId ? null : menuId));
                      }}
                      className="w-7 h-7 rounded-md flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10 shrink-0"
                    >
                      <MoreVertical className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {openMenuKey === menuId && (
                    <ItemActionPopover
                      item={item}
                      onClose={() => setOpenMenuKey(null)}
                      onOpen={() => setSelectedReferenceId(item.id)}
                      onRenameLabel={() => openMetadataModal(item)}
                      onToggleAi={() => toggleReferenceAiSelection(item.id)}
                      onReplace={() => {
                        setReplaceTargetId(item.id);
                        replaceFileInputRef.current?.click();
                      }}
                      onArchive={() =>
                        updateReference(item.id, { archivedAt: new Date().toISOString() })
                      }
                      onRestore={() => void restoreArchivedAsset('reference', item.id)}
                      onDelete={() =>
                        item.archivedAt ? setPermDeleteTarget(item) : setDeleteTarget(item)
                      }
                    />
                  )}
                </div>
              );
            })}
          </div>
        )
      )}

      {/* 6. Recent Items Strip matching screenshot */}
      {isFolderOverview && recentItems.length > 0 && (
        <section className="space-y-2.5 pt-1">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-zinc-300" />
              <h2 className="text-base font-semibold text-white">Recent Items</h2>
            </div>
            <button
              type="button"
              onClick={() => setShowAllItems(true)}
              className="min-h-[34px] px-3 rounded-xl bg-[#0D0D11] border border-white/15 hover:border-white/30 text-xs font-medium text-white inline-flex items-center gap-1.5"
            >
              <span>See All</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-stretch gap-2.5 overflow-x-auto pb-1 no-scrollbar">
            {recentItems.map((item) => {
              const label = getItemFormatLabel(item);
              const sizeStr =
                item.fileSize !== undefined ? formatStorageCompact(item.fileSize) : item.creator || 'Ref';
              const thumbSrc =
                item.imageUrl || (item.previewKind === 'image' ? item.fileUrl : undefined);
              const menuId = `recent_${item.id}`;

              return (
                <div
                  key={item.id}
                  className="relative w-[132px] shrink-0 bg-[#0B0B0E] border border-white/12 hover:border-white/25 rounded-2xl overflow-hidden flex flex-col"
                >
                  <button
                    type="button"
                    onClick={() => setSelectedReferenceId(item.id)}
                    className="w-full h-[86px] bg-[#141418] relative flex items-center justify-center overflow-hidden"
                  >
                    {isSafeImageSrc(thumbSrc) ? (
                      <img
                        src={thumbSrc}
                        alt={item.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      renderItemGlyph(item, 'w-7 h-7 text-zinc-200')
                    )}
                    {item.previewKind === 'video' && (
                      <div className="absolute inset-0 flex items-center justify-center bg-black/25">
                        <div className="w-7 h-7 rounded-full bg-black/75 border border-white/25 flex items-center justify-center">
                          <Video className="w-3 h-3 text-white" />
                        </div>
                      </div>
                    )}
                  </button>

                  <button
                    type="button"
                    aria-label={`Recent actions for ${item.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setOpenMenuKey((prev) => (prev === menuId ? null : menuId));
                    }}
                    className="absolute right-1.5 top-1.5 w-6 h-6 rounded-full bg-black/70 border border-white/15 flex items-center justify-center text-white"
                  >
                    <MoreVertical className="w-3.5 h-3.5" />
                  </button>

                  <div className="px-2.5 py-2 flex items-center justify-between gap-1">
                    <button
                      type="button"
                      onClick={() => setSelectedReferenceId(item.id)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="text-[11px] font-semibold text-white truncate">{item.title}</p>
                      <p className="text-[10px] text-zinc-400 truncate mt-0.5">
                        {label} · {sizeStr}
                      </p>
                    </button>
                  </div>

                  {openMenuKey === menuId && (
                    <ItemActionPopover
                      item={item}
                      onClose={() => setOpenMenuKey(null)}
                      onOpen={() => setSelectedReferenceId(item.id)}
                      onRenameLabel={() => openMetadataModal(item)}
                      onToggleAi={() => toggleReferenceAiSelection(item.id)}
                      onReplace={() => {
                        setReplaceTargetId(item.id);
                        replaceFileInputRef.current?.click();
                      }}
                      onArchive={() =>
                        updateReference(item.id, { archivedAt: new Date().toISOString() })
                      }
                      onRestore={() => void restoreArchivedAsset('reference', item.id)}
                      onDelete={() => setDeleteTarget(item)}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 7. Smart Organization Bottom Card matching screenshot */}
      <div className="bg-[#0B0B0E] border border-white/12 rounded-2xl p-3.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-full bg-[#15151A] border border-white/15 flex items-center justify-center shrink-0">
            <Lightbulb className="w-4 h-4 text-zinc-200" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-white">Smart Organization</h3>
            <p className="text-[11px] text-zinc-400 leading-snug">
              AI will automatically label and categorize your files.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            setSmartOrganizeMessage('');
            setLabelsModalOpen(true);
          }}
          className="min-h-[40px] px-3.5 rounded-xl bg-[#16161B] border border-white/15 hover:border-white/30 text-xs font-semibold text-white whitespace-nowrap shrink-0"
        >
          Manage Labels
        </button>
      </div>

      {/* Add from Link Modal */}
      <StudioModal
        open={linkModalOpen}
        onClose={() => setLinkModalOpen(false)}
        title="Add from Link"
        subtitle="Paste a YouTube video, article, or resource URL. Metadata is fetched cleanly on the server."
      >
        <div className="space-y-4">
          <div>
            <label className="block text-xs text-zinc-400 mb-1">URL (https:// or http://)</label>
            <input
              type="url"
              inputMode="url"
              value={linkUrlInput}
              onChange={(e) => setLinkUrlInput(e.target.value)}
              placeholder="https://youtube.com/watch?v=... or https://..."
              className="w-full min-h-[44px] bg-[#050507] border border-white/15 rounded-xl px-3 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/40"
            />
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1">Link to Project (Optional)</label>
            <select
              value={linkProjectId}
              onChange={(e) => setLinkProjectId(e.target.value)}
              className="w-full min-h-[44px] bg-[#050507] border border-white/15 rounded-xl px-3 text-sm text-white"
            >
              <option value="">Global Library (No specific project)</option>
              {store.projects
                .filter((p) => !p.archivedAt)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
            </select>
          </div>

          {linkError && (
            <p className="text-xs text-red-300 bg-red-950/30 border border-red-500/40 rounded-xl px-3 py-2">
              {linkError}
            </p>
          )}

          {linkDuplicateNotice && (
            <div className="text-xs text-amber-200 bg-amber-950/30 border border-amber-400/35 rounded-xl px-3 py-2.5 flex items-center justify-between gap-2">
              <span>{linkDuplicateNotice}</span>
              <button
                type="button"
                onClick={() => void handleIngestUrlSubmit(true)}
                className="px-2.5 py-1 rounded-lg bg-white text-black font-semibold shrink-0"
              >
                Save Copy
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <button
              type="button"
              onClick={() => {
                setLinkModalOpen(false);
                openMetadataModal();
              }}
              className="min-h-[44px] px-3.5 rounded-xl border border-white/15 text-xs text-zinc-300 hover:text-white"
            >
              Create Manual Note / Entry
            </button>
            <button
              type="button"
              onClick={() => void handleIngestUrlSubmit(false)}
              disabled={!linkUrlInput.trim() || linkSubmitting}
              className="min-h-[44px] px-5 rounded-xl bg-white text-black text-xs font-semibold hover:bg-zinc-200 disabled:opacity-50 inline-flex items-center gap-2"
            >
              {linkSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Link2 className="w-4 h-4" />}
              <span>{linkSubmitting ? 'Fetching...' : 'Add Link'}</span>
            </button>
          </div>
        </div>
      </StudioModal>

      {/* Live WebRTC Camera Modal + Native Fallback */}
      <StudioModal
        open={cameraModalOpen}
        onClose={() => setCameraModalOpen(false)}
        title="Take Photo"
        subtitle="Capture an image directly into your Reference Library."
      >
        <div className="space-y-4">
          <div className="w-full aspect-[4/3] rounded-2xl bg-[#050507] border border-white/15 overflow-hidden flex items-center justify-center relative">
            <video
              ref={videoPreviewRef}
              playsInline
              muted
              autoPlay
              className="w-full h-full object-cover"
            />
            {cameraStarting && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/70 text-xs text-zinc-200 gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Starting camera...</span>
              </div>
            )}
            {cameraStreamError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/85 p-5 text-center space-y-3">
                <Camera className="w-7 h-7 text-zinc-400" />
                <p className="text-xs text-zinc-300 leading-relaxed">{cameraStreamError}</p>
                <button
                  type="button"
                  onClick={() => nativeCameraInputRef.current?.click()}
                  className="min-h-[44px] px-4 rounded-xl bg-white text-black text-xs font-semibold"
                >
                  Open Device Camera
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() =>
                setCameraFacing((prev) => (prev === 'environment' ? 'user' : 'environment'))
              }
              className="min-h-[44px] px-3.5 rounded-xl border border-white/15 text-xs text-white hover:bg-white/10 inline-flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Flip Lens</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => nativeCameraInputRef.current?.click()}
                className="min-h-[44px] px-3.5 rounded-xl border border-white/15 text-xs text-zinc-200 hover:bg-white/10"
              >
                Native Picker
              </button>
              <button
                type="button"
                disabled={Boolean(cameraStreamError) || cameraStarting}
                onClick={handleCaptureCameraFrame}
                className="min-h-[44px] px-5 rounded-xl bg-white text-black text-xs font-semibold hover:bg-zinc-200 disabled:opacity-40 inline-flex items-center gap-2"
              >
                <Camera className="w-4 h-4" />
                <span>Capture</span>
              </button>
            </div>
          </div>
        </div>
      </StudioModal>

      {/* Manage Labels & Smart Organization Modal */}
      <StudioModal
        open={labelsModalOpen}
        onClose={() => setLabelsModalOpen(false)}
        title="Smart Organization & Labels"
        subtitle="AI labels unedited items automatically without overwriting your manual edits."
        maxWidth="max-w-2xl"
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-[#050507] border border-white/10">
            <p className="text-xs text-zinc-300">
              {activeReferences.length} active references · {aiActiveCount} enabled in AI context
            </p>
            <button
              type="button"
              onClick={() => void handleSmartOrganize()}
              disabled={smartOrganizeBusy}
              className="min-h-[40px] px-4 rounded-xl bg-white text-black text-xs font-semibold hover:bg-zinc-200 disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              {smartOrganizeBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>{smartOrganizeBusy ? 'Organizing...' : 'Auto-Organize Unedited'}</span>
            </button>
          </div>

          {smartOrganizeMessage && (
            <p className="text-xs text-emerald-300 bg-emerald-950/30 border border-emerald-500/30 rounded-xl px-3 py-2">
              {smartOrganizeMessage}
            </p>
          )}

          <div className="space-y-2 max-h-[55vh] overflow-y-auto pr-1">
            {activeReferences.map((item) => (
              <div
                key={item.id}
                className="border border-white/10 bg-[#050507] rounded-xl p-3 flex flex-col sm:flex-row sm:items-center gap-2.5"
              >
                <div className="flex-1 min-w-0 grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    aria-label={`Title for ${item.title}`}
                    value={item.title}
                    onChange={(e) =>
                      updateReference(item.id, {
                        title: e.target.value,
                        userEditedTitle: true,
                      })
                    }
                    className="min-h-[38px] bg-[#0B0B0E] border border-white/12 rounded-lg px-2.5 text-xs text-white"
                  />
                  <select
                    aria-label={`Folder label for ${item.title}`}
                    value={item.folderLabel || getItemFormatLabel(item)}
                    onChange={(e) =>
                      updateReference(item.id, {
                        folderLabel: e.target.value,
                        userEditedLabel: true,
                      })
                    }
                    className="min-h-[38px] bg-[#0B0B0E] border border-white/12 rounded-lg px-2.5 text-xs text-zinc-200"
                  >
                    <option value="YouTube">YouTube</option>
                    <option value="MP4">MP4</option>
                    <option value="PNG">PNG</option>
                    <option value="Documents">Documents</option>
                    <option value="Audio">Audio</option>
                    <option value="3D Models">3D Models</option>
                    <option value="Article">Article</option>
                    <option value="PDF">PDF</option>
                    <option value="Note">Note</option>
                  </select>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => toggleReferenceAiSelection(item.id)}
                    className={`min-h-[36px] px-2.5 rounded-lg border text-[11px] font-medium ${
                      item.selectedForAi
                        ? 'bg-white text-black border-white'
                        : 'border-white/15 text-zinc-300'
                    }`}
                  >
                    {item.selectedForAi ? 'AI Active' : 'AI Off'}
                  </button>
                  {(item.userEditedTitle || item.userEditedLabel) && (
                    <span className="text-[10px] font-mono text-zinc-400">Pinned</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </StudioModal>

      {/* Edit Metadata / Manual Entry Modal */}
      <StudioModal
        open={editModalOpen}
        onClose={() => setEditModalOpen(false)}
        title={editingId ? 'Edit Reference Metadata' : 'Create Manual Reference'}
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleSaveMetadata} className="space-y-3.5">
          <div>
            <label className="block text-xs text-zinc-400 mb-1">Title</label>
            <input
              type="text"
              required
              value={metaTitle}
              onChange={(e) => setMetaTitle(e.target.value)}
              className="w-full min-h-[42px] bg-[#050507] border border-white/15 rounded-xl px-3 text-sm text-white"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Label</label>
              <input
                type="text"
                value={metaLabel}
                onChange={(e) => setMetaLabel(e.target.value)}
                placeholder="e.g. PNG, YouTube, Documents"
                className="w-full min-h-[42px] bg-[#050507] border border-white/15 rounded-xl px-3 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Category</label>
              <select
                value={metaCategory}
                onChange={(e) => setMetaCategory(e.target.value as ReferenceCategory)}
                className="w-full min-h-[42px] bg-[#050507] border border-white/15 rounded-xl px-2.5 text-sm text-white"
              >
                {REFERENCE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Source URL (Optional)</label>
              <input
                type="url"
                value={metaUrl}
                onChange={(e) => setMetaUrl(e.target.value)}
                className="w-full min-h-[42px] bg-[#050507] border border-white/15 rounded-xl px-3 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Linked Project</label>
              <select
                value={metaProjectId}
                onChange={(e) => setMetaProjectId(e.target.value)}
                className="w-full min-h-[42px] bg-[#050507] border border-white/15 rounded-xl px-2.5 text-sm text-white"
              >
                <option value="">None (Global Library)</option>
                {store.projects
                  .filter((p) => !p.archivedAt)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1">Creator / Author</label>
            <input
              type="text"
              value={metaCreator}
              onChange={(e) => setMetaCreator(e.target.value)}
              className="w-full min-h-[42px] bg-[#050507] border border-white/15 rounded-xl px-3 text-sm text-white"
            />
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1">Description</label>
            <textarea
              rows={2}
              value={metaDescription}
              onChange={(e) => setMetaDescription(e.target.value)}
              className="w-full bg-[#050507] border border-white/15 rounded-xl p-3 text-sm text-white"
            />
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1">Personal Notes</label>
            <textarea
              rows={3}
              value={metaNotes}
              onChange={(e) => setMetaNotes(e.target.value)}
              className="w-full bg-[#050507] border border-white/15 rounded-xl p-3 text-sm text-white"
            />
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1">Tags (comma-separated)</label>
            <input
              type="text"
              value={metaTagsText}
              onChange={(e) => setMetaTagsText(e.target.value)}
              className="w-full min-h-[42px] bg-[#050507] border border-white/15 rounded-xl px-3 text-sm text-white"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEditModalOpen(false)}
              className="min-h-[42px] px-4 rounded-xl border border-white/15 text-xs text-zinc-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="min-h-[42px] px-5 rounded-xl bg-white text-black text-xs font-semibold hover:bg-zinc-200"
            >
              Save Changes
            </button>
          </div>
        </form>
      </StudioModal>

      {/* Full Reference Preview & Management Modal */}
      <StudioModal
        open={Boolean(activeDetailItem)}
        onClose={() => {
          setSelectedReferenceId(null);
          setAiSummaryText('');
          setAiSummaryError('');
          setReplaceStatus('');
        }}
        title={activeDetailItem?.title || 'Reference'}
        subtitle={
          activeDetailItem
            ? `${getItemFormatLabel(activeDetailItem)}${
                activeDetailItem.fileSize !== undefined
                  ? ` · ${formatFileSize(activeDetailItem.fileSize)}`
                  : ''
              } · ${formatShortDate(activeDetailItem.uploadedAt || activeDetailItem.createdAt)}`
            : ''
        }
        maxWidth="max-w-3xl"
      >
        {activeDetailItem && (() => {
          const isUploadedFile =
            activeDetailItem.sourceKind === 'upload' ||
            activeDetailItem.sourceKind === 'camera' ||
            Boolean(activeDetailItem.fileName);
          const hasLocalBlob = localBlobIdSet.has(activeDetailItem.id) || Boolean(activeDetailBlobUrl);
          const effectiveMediaSrc = activeDetailBlobUrl || activeDetailItem.fileUrl;
          return (
          <div className="space-y-4">
            {/* Honest Local Binary vs Cloud Metadata Availability Indicator */}
            <div className="rounded-xl border border-white/12 bg-[#08080A] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded border border-white/15 text-white bg-[#121215]">
                  {hasLocalBlob
                    ? 'Local File Ready'
                    : isUploadedFile
                      ? 'Metadata Only'
                      : 'Reference Record'}
                </span>
                <span className="text-zinc-400">
                  {hasLocalBlob
                    ? cloudUser
                      ? 'Stored locally in IndexedDB on this device · Metadata synced to Firestore.'
                      : 'Stored locally in IndexedDB on this device.'
                    : isUploadedFile && activeDetailBlobChecked && !activeDetailItem.fileUrl
                      ? 'Metadata synced from Firestore · Binary file only exists on the device where it was uploaded.'
                      : cloudUser
                        ? 'Structured metadata synced to Firestore (Spark plan — no Firebase Storage).'
                        : 'Saved locally in this browser.'}
                </span>
              </div>
              {customFolders.length > 0 && (
                <select
                  aria-label="Assign custom folder"
                  value={activeDetailItem.customFolderId || ''}
                  onChange={(e) =>
                    updateReference(activeDetailItem.id, {
                      customFolderId: e.target.value || undefined,
                    })
                  }
                  className="min-h-[28px] bg-[#050505] border border-white/15 rounded-lg px-2 text-[11px] text-zinc-200 focus:outline-none"
                >
                  <option value="">No custom folder</option>
                  {customFolders.map((cf) => (
                    <option key={cf.id} value={cf.id}>
                      {cf.title}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {/* Format-specific Preview (prefers local IndexedDB Blob URL) */}
            {activeDetailItem.previewKind === 'image' &&
              (activeDetailBlobUrl || isSafeImageSrc(activeDetailItem.fileUrl || activeDetailItem.imageUrl)) && (
                <div className="rounded-xl overflow-hidden border border-white/10 bg-[#050507]">
                  <img
                    src={activeDetailBlobUrl || activeDetailItem.fileUrl || activeDetailItem.imageUrl}
                    alt={activeDetailItem.title}
                    referrerPolicy="no-referrer"
                    className="w-full max-h-80 object-contain"
                  />
                </div>
              )}

            {activeDetailItem.previewKind === 'audio' && effectiveMediaSrc && (
              <div className="rounded-xl border border-white/10 bg-[#050507] p-3">
                <audio controls src={effectiveMediaSrc} className="w-full" />
              </div>
            )}

            {activeDetailItem.previewKind === 'video' && effectiveMediaSrc && (
              <video
                controls
                src={effectiveMediaSrc}
                className="w-full max-h-80 rounded-xl border border-white/10 bg-[#050507]"
              />
            )}

            {activeDetailItem.previewKind === 'pdf' && effectiveMediaSrc && (
              <iframe
                title={activeDetailItem.title}
                src={effectiveMediaSrc}
                className="w-full h-72 rounded-xl border border-white/10 bg-[#050507]"
              />
            )}

            {activeDetailItem.previewKind !== 'image' &&
              isSafeImageSrc(activeDetailItem.imageUrl) && (
                <div className="rounded-xl overflow-hidden border border-white/10 bg-[#050507]">
                  <img
                    src={activeDetailItem.imageUrl}
                    alt={activeDetailItem.title}
                    referrerPolicy="no-referrer"
                    className="w-full max-h-64 object-cover"
                  />
                </div>
              )}

            {activeDetailItem.limitationReason && (
              <div className="border border-white/15 bg-[#050507] rounded-xl p-3.5 text-xs text-zinc-300 leading-relaxed flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 text-zinc-300 shrink-0 mt-0.5" />
                <span>{activeDetailItem.limitationReason}</span>
              </div>
            )}

            {replaceStatus && (
              <p className="text-xs text-emerald-300 bg-emerald-950/30 border border-emerald-500/30 rounded-xl px-3 py-2">
                {replaceStatus}
              </p>
            )}

            {/* Quick Management Row */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="flex items-center justify-between gap-2 border border-white/10 bg-[#050507] rounded-xl px-3 py-2">
                <span className="text-xs text-zinc-300">Share in AI Context</span>
                <button
                  type="button"
                  onClick={() => toggleReferenceAiSelection(activeDetailItem.id)}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold ${
                    activeDetailItem.selectedForAi
                      ? 'bg-white text-black'
                      : 'border border-white/15 text-zinc-300'
                  }`}
                >
                  {activeDetailItem.selectedForAi ? 'AI Active' : 'Enable AI'}
                </button>
              </div>

              <select
                aria-label="Link Reference to Project"
                value={activeDetailItem.projectId || ''}
                onChange={(e) =>
                  updateReference(activeDetailItem.id, { projectId: e.target.value || undefined })
                }
                className="min-h-[42px] bg-[#050507] border border-white/10 rounded-xl px-3 text-xs text-white"
              >
                <option value="">Linked Project: Global Library</option>
                {store.projects
                  .filter((p) => !p.archivedAt)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      Project: {p.title}
                    </option>
                  ))}
              </select>
            </div>

            {activeDetailItem.description && (
              <div>
                <h4 className="text-xs font-mono text-zinc-400 mb-1">Summary</h4>
                <p className="text-sm text-zinc-200 leading-relaxed whitespace-pre-wrap">
                  {activeDetailItem.description}
                </p>
              </div>
            )}

            {activeDetailItem.aiAnalysis && (
              <div>
                <h4 className="text-xs font-mono text-zinc-400 mb-1">AI Visual / Style Notes</h4>
                <div className="border border-white/10 bg-[#050507] rounded-xl p-3 max-h-60 overflow-y-auto">
                  <AiMarkdownRenderer content={activeDetailItem.aiAnalysis} compact showCopyButton />
                </div>
              </div>
            )}

            {(activeDetailItem.extractedContent || activeDetailItem.transcript) && (
              <div>
                <h4 className="text-xs font-mono text-zinc-400 mb-1">
                  Extracted Content (Shared with AI Assistants)
                </h4>
                <pre className="text-xs font-sans text-zinc-300 leading-relaxed whitespace-pre-wrap border border-white/10 bg-[#050507] rounded-xl p-3 max-h-60 overflow-y-auto">
                  {activeDetailItem.extractedContent || activeDetailItem.transcript}
                </pre>
              </div>
            )}

            {activeDetailItem.notes && (
              <div>
                <h4 className="text-xs font-mono text-zinc-400 mb-1">Notes</h4>
                <p className="text-sm text-zinc-300 leading-relaxed whitespace-pre-wrap border border-white/10 bg-[#050507] rounded-xl p-3">
                  {activeDetailItem.notes}
                </p>
              </div>
            )}

            {(() => {
              const refTask =
                (aiTaskId ? getTaskById(aiTaskId) : undefined) ||
                getActiveTaskForModule('references', activeDetailItem.id);
              const showRefProgress =
                Boolean(aiAnalysisLoading) ||
                Boolean(
                  refTask &&
                    (refTask.status === 'failed' || refTask.status === 'cancelled') &&
                    refTask.id !== dismissedAiTaskId
                );
              if (!showRefProgress) return null;
              return (
                <AiLiveProgress
                  task={refTask}
                  isLoading={Boolean(aiAnalysisLoading)}
                  defaultMode="task"
                  agentName="Reference AI"
                  fallbackLabel={
                    aiAnalysisLoading === 'visual_style'
                      ? 'Inspecting visual style...'
                      : 'Extracting structured insights...'
                  }
                  fallbackSteps={[
                    'Reading reference content & metadata',
                    aiAnalysisLoading === 'visual_style'
                      ? 'Analyzing visual composition & lighting'
                      : 'Synthesizing creator takeaways',
                    'Preparing structured summary',
                  ]}
                  compact
                  cancelling={Boolean(refTask && cancellingTaskIds[refTask.id])}
                  onCancel={refTask ? () => void cancelTask(refTask.id) : undefined}
                  onDismiss={refTask ? () => setDismissedAiTaskId(refTask.id) : undefined}
                />
              );
            })()}

            {(aiSummaryText || aiSummaryError) && (
              <div className="border border-white/20 bg-[#050507] rounded-xl p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold text-white">AI Insights</h4>
                  {aiSummaryText && (
                    <button
                      type="button"
                      onClick={() => {
                        const nextNotes = activeDetailItem.notes
                          ? `${activeDetailItem.notes}\n\n---\n${aiSummaryText}`
                          : aiSummaryText;
                        updateReference(activeDetailItem.id, { notes: nextNotes });
                        setAiSummaryText('');
                      }}
                      className="text-xs px-2.5 py-1 rounded-lg bg-white text-black font-semibold"
                    >
                      Save to Notes
                    </button>
                  )}
                </div>
                {aiSummaryError ? (
                  <p className="text-xs text-red-300">{aiSummaryError}</p>
                ) : (
                  <div className="max-h-64 overflow-y-auto">
                    <AiMarkdownRenderer content={aiSummaryText} compact showCopyButton />
                  </div>
                )}
              </div>
            )}

            {/* Modal Footer Actions */}
            <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-white/10">
              <button
                type="button"
                onClick={() => void handleAnalyzeReference(activeDetailItem, 'insights')}
                disabled={Boolean(aiAnalysisLoading)}
                className="min-h-[42px] px-3.5 rounded-xl bg-white text-black text-xs font-semibold hover:bg-zinc-200 disabled:opacity-40 inline-flex items-center gap-1.5"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{aiAnalysisLoading === 'insights' ? 'Analyzing...' : 'Extract Insights'}</span>
              </button>

              {(activeDetailItem.previewKind === 'image' ||
                isSafeImageSrc(activeDetailItem.imageUrl)) && (
                <button
                  type="button"
                  onClick={() => void handleAnalyzeReference(activeDetailItem, 'visual_style')}
                  disabled={Boolean(aiAnalysisLoading)}
                  className="min-h-[42px] px-3.5 rounded-xl border border-white/15 text-xs text-white hover:bg-white/10 disabled:opacity-40 inline-flex items-center gap-1.5"
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  <span>
                    {aiAnalysisLoading === 'visual_style' ? 'Inspecting...' : 'Inspect Visuals'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => handleAskAiAboutReference(activeDetailItem)}
                className="min-h-[42px] px-3.5 rounded-xl border border-white/15 text-xs text-white hover:bg-white/10"
              >
                Ask Ryuichi
              </button>

              <button
                type="button"
                disabled={replaceBusy}
                onClick={() => {
                  setReplaceTargetId(activeDetailItem.id);
                  replaceFileInputRef.current?.click();
                }}
                className="min-h-[42px] px-3.5 rounded-xl border border-white/15 text-xs text-zinc-200 hover:bg-white/10 inline-flex items-center gap-1.5"
              >
                <RotateCw className="w-3.5 h-3.5" />
                <span>{replaceBusy ? 'Replacing...' : 'Replace File'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const target = activeDetailItem;
                  setSelectedReferenceId(null);
                  openMetadataModal(target);
                }}
                className="min-h-[42px] px-3.5 rounded-xl border border-white/15 text-xs text-zinc-200 hover:bg-white/10 inline-flex items-center gap-1.5"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>Rename / Label</span>
              </button>

              {(activeDetailBlobUrl || activeDetailItem.fileUrl) ? (
                <a
                  href={activeDetailBlobUrl || activeDetailItem.fileUrl}
                  download={activeDetailItem.fileName || activeDetailItem.title}
                  className="min-h-[42px] px-3.5 rounded-xl border border-white/15 text-xs text-zinc-200 hover:bg-white/10 inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{activeDetailBlobUrl ? 'Download Local File' : 'Download'}</span>
                </a>
              ) : isUploadedFile ? (
                <span
                  title="Actual file contents are stored locally on the device where it was uploaded."
                  className="min-h-[42px] px-3.5 rounded-xl border border-white/10 text-xs text-zinc-500 inline-flex items-center gap-1.5 cursor-not-allowed"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Local File Unavailable</span>
                </span>
              ) : null}

              {!activeDetailBlobUrl && !activeDetailItem.fileUrl && isSafeHttpUrl(activeDetailItem.url) && (
                <a
                  href={activeDetailItem.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[42px] px-3.5 rounded-xl border border-white/15 text-xs text-zinc-200 hover:bg-white/10 inline-flex items-center gap-1.5"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open Link</span>
                </a>
              )}

              {activeDetailItem.archivedAt ? (
                <>
                  <button
                    type="button"
                    onClick={() => void restoreArchivedAsset('reference', activeDetailItem.id)}
                    className="min-h-[42px] px-3.5 rounded-xl border border-white/15 text-xs text-white hover:bg-white/10 inline-flex items-center gap-1.5"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Restore</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPermDeleteTarget(activeDetailItem)}
                    className="min-h-[42px] px-3.5 rounded-xl border border-red-500/40 text-xs text-red-300 hover:bg-red-950/30 inline-flex items-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete Forever</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      updateReference(activeDetailItem.id, {
                        archivedAt: new Date().toISOString(),
                      });
                      setSelectedReferenceId(null);
                    }}
                    className="min-h-[42px] px-3.5 rounded-xl border border-white/15 text-xs text-zinc-300 hover:bg-white/10 inline-flex items-center gap-1.5"
                  >
                    <Archive className="w-3.5 h-3.5" />
                    <span>Archive</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(activeDetailItem)}
                    className="min-h-[42px] px-3.5 rounded-xl border border-red-500/40 text-xs text-red-300 hover:bg-red-950/30 inline-flex items-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>
                </>
              )}
            </div>
          </div>
          );
        })()}
      </StudioModal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Reference"
        message={`Remove "${deleteTarget?.title}" from your Reference Library? This also unlinks it from any project references.`}
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          if (deleteTarget) {
            if (selectedReferenceId === deleteTarget.id) setSelectedReferenceId(null);
            deleteReference(deleteTarget.id);
          }
        }}
        onCancel={() => setDeleteTarget(null)}
      />

      <ConfirmDialog
        open={Boolean(permDeleteTarget)}
        title="Permanently Delete Reference"
        message={`Permanently delete "${permDeleteTarget?.title}" and its stored file from disk? This cannot be undone.`}
        confirmLabel="Delete Forever"
        destructive
        onConfirm={() => {
          if (permDeleteTarget) {
            void permanentlyDeleteArchivedItem('reference', permDeleteTarget.id).then(() => {
              if (selectedReferenceId === permDeleteTarget.id) setSelectedReferenceId(null);
              void loadStorage();
            });
          }
        }}
        onCancel={() => setPermDeleteTarget(null)}
      />

      <ImportTextReferenceModal
        open={textImportOpen}
        onClose={() => setTextImportOpen(false)}
        defaultProjectId={projectFilterId || undefined}
        onSaved={(item) => {
          setSelectedReferenceId(item.id);
          setStatusBanner(`Saved "${item.title}" to Reference Library.`);
          void loadStorage();
        }}
        onOpenExisting={(refId) => setSelectedReferenceId(refId)}
      />

      {/* Create / Rename Custom Storage Folder Modal */}
      <StudioModal
        open={folderModalOpen}
        onClose={() => setFolderModalOpen(false)}
        title={folderModalMode === 'create' ? 'Create Folder' : 'Rename Folder'}
        subtitle="Folder metadata is saved to your account via Cloud Firestore."
        maxWidth="max-w-sm"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const trimmed = folderNameInput.trim();
            if (!trimmed) return;
            if (folderModalMode === 'create') {
              const created = createStorageFolder(trimmed, {
                projectId: projectFilterId || undefined,
              });
              if (created) {
                setStatusBanner(`Created folder "${created.title}".`);
              }
            } else if (folderModalTargetId) {
              if (renameStorageFolder(folderModalTargetId, trimmed)) {
                setStatusBanner(`Renamed folder to "${trimmed}".`);
              }
            }
            setFolderModalOpen(false);
          }}
          className="space-y-3"
        >
          <input
            type="text"
            autoFocus
            maxLength={80}
            value={folderNameInput}
            onChange={(e) => setFolderNameInput(e.target.value)}
            placeholder="e.g. B-Roll Notes, Thumbnails, Sources"
            className="w-full min-h-[42px] rounded-xl border border-white/15 bg-[#050505] px-3 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/40"
          />
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setFolderModalOpen(false)}
              className="min-h-[38px] px-3.5 rounded-xl border border-white/15 text-xs text-zinc-300 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!folderNameInput.trim()}
              className="min-h-[38px] px-4 rounded-xl bg-white text-black text-xs font-semibold hover:bg-zinc-200 disabled:opacity-40"
            >
              {folderModalMode === 'create' ? 'Create' : 'Save'}
            </button>
          </div>
        </form>
      </StudioModal>
    </div>
  );
};

const ItemActionPopover: React.FC<{
  item: ReferenceItem;
  onClose: () => void;
  onOpen: () => void;
  onRenameLabel: () => void;
  onToggleAi: () => void;
  onReplace: () => void;
  onArchive: () => void;
  onRestore: () => void;
  onDelete: () => void;
}> = ({
  item,
  onClose,
  onOpen,
  onRenameLabel,
  onToggleAi,
  onReplace,
  onArchive,
  onRestore,
  onDelete,
}) => (
  <div
    onClick={(e) => e.stopPropagation()}
    className="absolute right-2 bottom-10 z-30 w-44 rounded-xl bg-[#141419] border border-white/15 shadow-2xl py-1 text-xs"
  >
    <button
      type="button"
      onClick={() => {
        onClose();
        onOpen();
      }}
      className="w-full px-3 py-2 text-left text-white hover:bg-white/10"
    >
      Preview &amp; Details
    </button>
    <button
      type="button"
      onClick={() => {
        onClose();
        onRenameLabel();
      }}
      className="w-full px-3 py-2 text-left text-zinc-200 hover:bg-white/10 inline-flex items-center gap-2"
    >
      <Tag className="w-3.5 h-3.5" />
      <span>Rename / Label</span>
    </button>
    {!item.archivedAt && (
      <>
        <button
          type="button"
          onClick={() => {
            onClose();
            onToggleAi();
          }}
          className="w-full px-3 py-2 text-left text-zinc-200 hover:bg-white/10 inline-flex items-center gap-2"
        >
          {item.selectedForAi ? <Check className="w-3.5 h-3.5" /> : <Sparkles className="w-3.5 h-3.5" />}
          <span>{item.selectedForAi ? 'AI Active (Turn Off)' : 'Enable for AI'}</span>
        </button>
        <button
          type="button"
          onClick={() => {
            onClose();
            onReplace();
          }}
          className="w-full px-3 py-2 text-left text-zinc-200 hover:bg-white/10 inline-flex items-center gap-2"
        >
          <RotateCw className="w-3.5 h-3.5" />
          <span>Replace File</span>
        </button>
        <button
          type="button"
          onClick={() => {
            onClose();
            onArchive();
          }}
          className="w-full px-3 py-2 text-left text-zinc-200 hover:bg-white/10 inline-flex items-center gap-2"
        >
          <Archive className="w-3.5 h-3.5" />
          <span>Archive</span>
        </button>
      </>
    )}
    {item.archivedAt && (
      <button
        type="button"
        onClick={() => {
          onClose();
          onRestore();
        }}
        className="w-full px-3 py-2 text-left text-white hover:bg-white/10 inline-flex items-center gap-2"
      >
        <RotateCcw className="w-3.5 h-3.5" />
        <span>Restore</span>
      </button>
    )}
    <button
      type="button"
      onClick={() => {
        onClose();
        onDelete();
      }}
      className="w-full px-3 py-2 text-left text-red-300 hover:bg-red-950/40 inline-flex items-center gap-2"
    >
      <Trash2 className="w-3.5 h-3.5" />
      <span>{item.archivedAt ? 'Delete Forever' : 'Delete'}</span>
    </button>
  </div>
);
