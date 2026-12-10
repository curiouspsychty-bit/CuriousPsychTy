import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BarChart2,
  Bold,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Clapperboard,
  Download,
  FileText,
  Heading,
  History,
  Italic,
  Lightbulb,
  List,
  Loader2,
  Maximize2,
  MessageSquare,
  Minus,
  MoreHorizontal,
  Plus,
  Redo2,
  RotateCcw,
  Save,
  Send,
  Sparkles,
  Trash2,
  Underline,
  Undo2,
  Wand2,
  X,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext.tsx';
import type {
  AiUsageMetadata,
  ProjectCategory,
  Script,
  ScriptAuthorshipType,
  ScriptStatus,
  ScriptStyleProfile,
  ScriptVideoType,
} from '../../types/studio.ts';
import { createId, downloadTextFile, formatRelativeDate } from '../../utils/studioUtils.ts';
import { autoResizeTextarea, isMobileKeyboardDevice, shouldSubmitChatOnKeyDown } from '../../utils/chatInputUtils.ts';
import { copyAiText, formatScriptForEditor } from '../../utils/smartCopy.ts';
import { AiLiveProgress } from '../ui/AiLiveProgress.tsx';
import { AiMarkdownRenderer } from '../ui/AiMarkdownRenderer.tsx';
import { ConfirmDialog, StudioModal } from '../ui/StudioPrimitives.tsx';
import {
  AUTHORSHIP_OPTIONS,
  ScriptLearningDrawer,
  buildSelectedScriptsPayload,
} from '../scripts/ScriptLearningDrawer.tsx';

const VIDEO_TYPES: ScriptVideoType[] = [
  'Long-form Video',
  'Short-form Video',
  'Video Essay',
  'Experimental',
];

const SCRIPT_STATUSES: ScriptStatus[] = ['Outline', 'Draft', 'Review', 'Final'];

type ContextualAiAction =
  | 'suggest_ideas'
  | 'analyze_storytelling'
  | 'explain_weaknesses'
  | 'improve'
  | 'rewrite_selection'
  | 'chat_about_script';

interface ScriptChatTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
}

export const ScriptLabPage: React.FC = () => {
  const {
    store,
    cloudUser,
    updateSettings,
    selectedScriptId,
    setSelectedScriptId,
    createScript,
    saveScript,
    restoreScriptVersion,
    deleteScript,
    createProject,
    appendGeneratedScenes,
    toggleReferenceAiSelection,
    createConversation,
    appendConversationMessages,
    navigateTo,
    pendingCreateTrigger,
    clearPendingCreateTrigger,
    markUnsaved,
    saveStatus,
    getActiveTaskForModule,
    getTaskById,
    cancelTask,
    cancellingTaskIds,
    registerTaskAbortController,
    unregisterTaskAbortController,
  } = useStudio();

  const activeScript = useMemo(() => {
    return (
      store.scripts.find((s) => s.id === selectedScriptId && !s.archivedAt) ??
      store.scripts.find((s) => !s.archivedAt) ??
      null
    );
  }, [store.scripts, selectedScriptId]);

  const [title, setTitle] = useState('Untitled Script');
  const [projectId, setProjectId] = useState('');
  const [videoType, setVideoType] = useState<ScriptVideoType>('Long-form Video');
  const [topic, setTopic] = useState('');
  const [targetAudience, setTargetAudience] = useState('');
  const [status, setStatus] = useState<ScriptStatus>('Draft');
  const [content, setContent] = useState('');
  const [notes, setNotes] = useState('');

  // Undo / Redo history for canvas
  const [undoStack, setUndoStack] = useState<string[]>([]);
  const [redoStack, setRedoStack] = useState<string[]>([]);
  const lastUndoCommitRef = useRef<string>('');

  // Personal Script Learning & strict per-script manual reference selection
  const [learningDrawerOpen, setLearningDrawerOpen] = useState(false);
  const [pendingScriptRefIds, setPendingScriptRefIds] = useState<string[]>([]);
  const [learningEditsBusy, setLearningEditsBusy] = useState(false);
  const [editFeedbackNote, setEditFeedbackNote] = useState('');
  const [dismissedEditBannerScriptId, setDismissedEditBannerScriptId] = useState<string | null>(null);

  const selectedScriptRefIds = useMemo(() => {
    if (activeScript) return activeScript.selectedReferenceScriptIds ?? [];
    return pendingScriptRefIds;
  }, [activeScript, pendingScriptRefIds]);

  const handleChangeSelectedScriptRefIds = (nextIds: string[]) => {
    if (activeScript) {
      saveScript(activeScript.id, { selectedReferenceScriptIds: nextIds });
    } else {
      setPendingScriptRefIds(nextIds);
    }
  };

  const hasMeaningfulAiEdits = useMemo(() => {
    if (!activeScript?.lastAiGeneratedContent) return false;
    if (dismissedEditBannerScriptId === activeScript.id) return false;
    const base = activeScript.lastAiGeneratedContent.trim();
    const curr = content.trim();
    if (!base || !curr || base === curr) return false;
    return Math.abs(curr.length - base.length) >= 12 || curr.slice(0, 120) !== base.slice(0, 120);
  }, [activeScript, content, dismissedEditBannerScriptId]);

  const handleLearnFromMyEdits = async () => {
    if (!activeScript?.lastAiGeneratedContent || learningEditsBusy) return;
    setLearningEditsBusy(true);
    try {
      const res = await fetch('/api/gemini/script-style/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scriptId: activeScript.id,
          scriptTitle: title || activeScript.title,
          beforeAiText: activeScript.lastAiGeneratedContent,
          afterUserText: content,
          creatorNote: editFeedbackNote.trim() || undefined,
          existingProfile: store.settings.scriptStyleProfile,
          ownerId: cloudUser?.uid,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        updatedProfile?: ScriptStyleProfile;
        feedback?: { learnedAdjustments?: string[] };
        error?: string;
      };
      if (!res.ok || !data.updatedProfile) {
        setSaveNotice(data.error || 'Could not learn from edits right now.');
        window.setTimeout(() => setSaveNotice(''), 3500);
        return;
      }
      updateSettings({ scriptStyleProfile: data.updatedProfile });
      saveScript(activeScript.id, {
        authorshipType: 'user_edited',
        lastAiGeneratedContent: '',
      });
      setEditFeedbackNote('');
      const count = data.feedback?.learnedAdjustments?.length || 0;
      setSaveNotice(`Captured ${count} storytelling preference(s) from your edits into your voice profile.`);
      window.setTimeout(() => setSaveNotice(''), 4000);
    } catch {
      setSaveNotice('Network error while saving edit feedback.');
      window.setTimeout(() => setSaveNotice(''), 3000);
    } finally {
      setLearningEditsBusy(false);
    }
  };

  const editorRef = useRef<HTMLTextAreaElement | null>(null);
  const [selectionRange, setSelectionRange] = useState<{ start: number; end: number; text: string }>({
    start: 0,
    end: 0,
    text: '',
  });

  // Modals & Drawers
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [newScriptModalOpen, setNewScriptModalOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newTopic, setNewTopic] = useState('');
  const [newType, setNewType] = useState<ScriptVideoType>('Long-form Video');
  const [newProjectId, setNewProjectId] = useState('');

  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [snapshotLabel, setSnapshotLabel] = useState('');
  const [saveProjectId, setSaveProjectId] = useState('');
  const [inlineNewProjTitle, setInlineNewProjTitle] = useState('');
  const [creatingInlineProj, setCreatingInlineProj] = useState(false);

  const [versionsOpen, setVersionsOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [refsModalOpen, setRefsModalOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Script | null>(null);
  const [saveNotice, setSaveNotice] = useState('');

  // Floating AI Assistant state (open | minimized | closed)
  const [aiPanelMode, setAiPanelMode] = useState<'open' | 'minimized' | 'closed'>('open');
  const [aiView, setAiView] = useState<'menu' | 'result' | 'chat'>('menu');
  const [aiExpandedOpen, setAiExpandedOpen] = useState(false);
  const [aiLoading, setAiLoading] = useState<ContextualAiAction | 'storyboard' | null>(null);
  const [activeAiTaskId, setActiveAiTaskId] = useState<string | null>(null);
  const [dismissedAiTaskId, setDismissedAiTaskId] = useState<string | null>(null);
  const [aiResultTitle, setAiResultTitle] = useState('');
  const [aiResultText, setAiResultText] = useState('');
  const [aiResultAction, setAiResultAction] = useState<ContextualAiAction | null>(null);
  const [aiUsage, setAiUsage] = useState<AiUsageMetadata | null>(null);
  const [aiError, setAiError] = useState('');
  const [aiInput, setAiInput] = useState('');
  const [copiedAi, setCopiedAi] = useState(false);

  const activeScriptConversation = useMemo(() => {
    if (!activeScript) return null;
    return (
      store.conversations.find(
        (c) =>
          (c.agentRole || (c.scriptId ? 'script' : 'main')) === 'script' &&
          c.scriptId === activeScript.id
      ) ?? null
    );
  }, [store.conversations, activeScript?.id]);

  const scriptChat = useMemo<ScriptChatTurn[]>(() => {
    if (!activeScriptConversation) return [];
    return activeScriptConversation.messages.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
    }));
  }, [activeScriptConversation]);

  const loadedScriptIdRef = useRef<string | null>(null);
  const prevServerScriptSnapshotRef = useRef<{ id: string; content: string; title: string; updatedAt: string } | null>(null);
  const autoSaveTimerRef = useRef<number | null>(null);
  const latestDraftRef = useRef<{
    id: string;
    title: string;
    projectId: string;
    videoType: ScriptVideoType;
    topic: string;
    targetAudience: string;
    status: ScriptStatus;
    content: string;
    notes: string;
  } | null>(null);

  const flushPendingDraft = () => {
    if (autoSaveTimerRef.current) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    const draft = latestDraftRef.current;
    if (!draft) return;
    const target = store.scripts.find((s) => s.id === draft.id);
    if (!target) return;
    const changed =
      draft.title !== target.title ||
      (draft.projectId || undefined) !== target.projectId ||
      draft.videoType !== target.videoType ||
      draft.topic !== target.topic ||
      draft.targetAudience !== target.targetAudience ||
      draft.status !== target.status ||
      draft.content !== target.content ||
      draft.notes !== target.notes;
    if (!changed) return;
    saveScript(
      draft.id,
      {
        title: draft.title.trim() || 'Untitled Script',
        projectId: draft.projectId || undefined,
        videoType: draft.videoType,
        topic: draft.topic.trim(),
        targetAudience: draft.targetAudience.trim(),
        status: draft.status,
        content: draft.content,
        notes: draft.notes,
      },
      { createNewVersion: false }
    );
  };

  useEffect(() => {
    if (pendingCreateTrigger === 'scripts') {
      setNewScriptModalOpen(true);
      clearPendingCreateTrigger();
    }
  }, [pendingCreateTrigger, clearPendingCreateTrigger]);

  useEffect(() => {
    if (!activeScript) return;
    if (loadedScriptIdRef.current && loadedScriptIdRef.current !== activeScript.id) {
      flushPendingDraft();
    }
    loadedScriptIdRef.current = activeScript.id;
    prevServerScriptSnapshotRef.current = {
      id: activeScript.id,
      content: activeScript.content,
      title: activeScript.title,
      updatedAt: activeScript.updatedAt,
    };
    setTitle(activeScript.title);
    setProjectId(activeScript.projectId || '');
    setVideoType(activeScript.videoType);
    setTopic(activeScript.topic);
    setTargetAudience(activeScript.targetAudience);
    setStatus(activeScript.status);
    setContent(activeScript.content);
    setNotes(activeScript.notes);
    setUndoStack([]);
    setRedoStack([]);
    lastUndoCommitRef.current = activeScript.content;
    latestDraftRef.current = {
      id: activeScript.id,
      title: activeScript.title,
      projectId: activeScript.projectId || '',
      videoType: activeScript.videoType,
      topic: activeScript.topic,
      targetAudience: activeScript.targetAudience,
      status: activeScript.status,
      content: activeScript.content,
      notes: activeScript.notes,
    };
    setSelectionRange({ start: 0, end: 0, text: '' });
    setAiResultText('');
    setAiError('');
    setAiView('menu');
  }, [activeScript?.id]);

  // Safely adopt server updates (e.g. CEO-approved Script Lab AI edits) only when user has no unsaved draft edits
  useEffect(() => {
    if (!activeScript || loadedScriptIdRef.current !== activeScript.id) return;
    const prevSnap = prevServerScriptSnapshotRef.current;
    if (!prevSnap || prevSnap.id !== activeScript.id) return;
    if (
      activeScript.updatedAt !== prevSnap.updatedAt &&
      (activeScript.content !== prevSnap.content || activeScript.title !== prevSnap.title)
    ) {
      const hasLocalUnsavedEdits =
        latestDraftRef.current?.id === activeScript.id &&
        (latestDraftRef.current.content !== prevSnap.content ||
          latestDraftRef.current.title !== prevSnap.title);
      prevServerScriptSnapshotRef.current = {
        id: activeScript.id,
        content: activeScript.content,
        title: activeScript.title,
        updatedAt: activeScript.updatedAt,
      };
      if (!hasLocalUnsavedEdits) {
        setTitle(activeScript.title);
        setContent(activeScript.content);
        setStatus(activeScript.status);
        setProjectId(activeScript.projectId || '');
        lastUndoCommitRef.current = activeScript.content;
      }
    }
  }, [activeScript?.id, activeScript?.updatedAt, activeScript?.content, activeScript?.title, activeScript?.status, activeScript?.projectId]);

  // Debounced autosave
  useEffect(() => {
    if (!activeScript || loadedScriptIdRef.current !== activeScript.id) return;
    latestDraftRef.current = {
      id: activeScript.id,
      title,
      projectId,
      videoType,
      topic,
      targetAudience,
      status,
      content,
      notes,
    };
    const changed =
      title !== activeScript.title ||
      (projectId || undefined) !== activeScript.projectId ||
      videoType !== activeScript.videoType ||
      topic !== activeScript.topic ||
      targetAudience !== activeScript.targetAudience ||
      status !== activeScript.status ||
      content !== activeScript.content ||
      notes !== activeScript.notes;
    if (!changed) return;

    markUnsaved();
    if (autoSaveTimerRef.current) {
      window.clearTimeout(autoSaveTimerRef.current);
    }
    autoSaveTimerRef.current = window.setTimeout(() => {
      flushPendingDraft();
    }, 350);
  }, [
    activeScript,
    title,
    projectId,
    videoType,
    topic,
    targetAudience,
    status,
    content,
    notes,
  ]);

  useEffect(() => {
    return () => {
      flushPendingDraft();
    };
  }, []);

  const ensureActiveScript = (): Script => {
    if (activeScript) return activeScript;
    const created = createScript({
      title: title.trim() || 'Untitled Script',
      projectId: projectId || undefined,
      videoType,
      topic: topic.trim(),
      targetAudience: targetAudience.trim() || 'CuriousPsychty viewers',
      status,
      content,
      notes,
    });
    setSelectedScriptId(created.id);
    return created;
  };

  const applyContentChange = (next: string, pushHistory = true) => {
    if (pushHistory && next !== content) {
      setUndoStack((prev) => [...prev.slice(-79), content]);
      setRedoStack([]);
      lastUndoCommitRef.current = next;
    }
    setContent(next);
    if (!activeScript && next.length > 0) {
      const created = createScript({
        title: title.trim() || 'Untitled Script',
        projectId: projectId || undefined,
        videoType,
        topic: topic.trim(),
        targetAudience: targetAudience.trim() || 'CuriousPsychty viewers',
        status,
        content: next,
        notes,
      });
      setSelectedScriptId(created.id);
    }
  };

  const handleTextareaChange = (next: string) => {
    // Group rapid typing pauses into clean undo checkpoints
    if (Math.abs(next.length - lastUndoCommitRef.current.length) >= 18 || next.endsWith('\n')) {
      setUndoStack((prev) => [...prev.slice(-79), lastUndoCommitRef.current]);
      setRedoStack([]);
      lastUndoCommitRef.current = next;
    }
    setContent(next);
    if (!activeScript && next.trim().length > 0) {
      const created = createScript({
        title: title.trim() || 'Untitled Script',
        projectId: projectId || undefined,
        videoType,
        topic: topic.trim(),
        targetAudience: targetAudience.trim() || 'CuriousPsychty viewers',
        status,
        content: next,
        notes,
      });
      setSelectedScriptId(created.id);
    }
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prevValue = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((r) => [...r, content]);
    lastUndoCommitRef.current = prevValue;
    setContent(prevValue);
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const nextValue = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((s) => [...s, content]);
    lastUndoCommitRef.current = nextValue;
    setContent(nextValue);
  };

  const wrapSelectionOrInsert = (prefix: string, suffix: string, fallbackText: string) => {
    const el = editorRef.current;
    const start = el?.selectionStart ?? selectionRange.start ?? content.length;
    const end = el?.selectionEnd ?? selectionRange.end ?? content.length;
    const selected = content.slice(start, end);
    const inner = selected || fallbackText;
    const next = content.slice(0, start) + prefix + inner + suffix + content.slice(end);
    applyContentChange(next, true);
    window.requestAnimationFrame(() => {
      if (!editorRef.current) return;
      editorRef.current.focus();
      const newStart = start + prefix.length;
      const newEnd = newStart + inner.length;
      editorRef.current.setSelectionRange(newStart, newEnd);
      setSelectionRange({ start: newStart, end: newEnd, text: inner });
    });
  };

  const toggleLinePrefix = (linePrefix: string) => {
    const el = editorRef.current;
    const start = el?.selectionStart ?? selectionRange.start ?? 0;
    const end = el?.selectionEnd ?? selectionRange.end ?? start;
    const lineStart = content.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
    const rawLineEnd = content.indexOf('\n', end);
    const lineEnd = rawLineEnd === -1 ? content.length : rawLineEnd;
    const block = content.slice(lineStart, lineEnd);
    const lines = block.split('\n');
    const allHavePrefix = lines.every((l) => l.startsWith(linePrefix));
    const transformed = lines
      .map((l) => (allHavePrefix ? l.slice(linePrefix.length) : linePrefix + l))
      .join('\n');
    const next = content.slice(0, lineStart) + transformed + content.slice(lineEnd);
    applyContentChange(next, true);
    window.requestAnimationFrame(() => {
      editorRef.current?.focus();
    });
  };

  const syncSelection = () => {
    const el = editorRef.current;
    if (!el) return;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    const text = end > start ? content.slice(start, end) : '';
    setSelectionRange({ start, end, text });
  };

  const scriptVersions = useMemo(() => {
    if (!activeScript) return [];
    return store.scriptVersions
      .filter((v) => v.scriptId === activeScript.id)
      .sort((a, b) => b.versionNumber - a.versionNumber);
  }, [store.scriptVersions, activeScript]);

  const activeReferenceIds = useMemo(() => {
    return store.references.filter((r) => r.selectedForAi).map((r) => r.id);
  }, [store.references]);

  const wordCount = useMemo(() => {
    const trimmed = content.trim();
    if (!trimmed) return 0;
    return trimmed.split(/\s+/).length;
  }, [content]);

  const estimatedMinutes = wordCount === 0 ? 0 : Math.max(1, Math.round(wordCount / 135));

  const openSaveDialog = () => {
    setSaveProjectId(projectId);
    setSnapshotLabel(`Draft ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
    setInlineNewProjTitle('');
    setCreatingInlineProj(false);
    setSaveModalOpen(true);
  };

  const handleConfirmSaveModal = (e: React.FormEvent) => {
    e.preventDefault();
    let finalProjId = saveProjectId;
    if (creatingInlineProj && inlineNewProjTitle.trim()) {
      const createdProj = createProject({
        title: inlineNewProjTitle.trim(),
        description: `Created from Script Lab for "${title || 'Untitled Script'}".`,
        category: (videoType === 'Short-form Video' ? 'Short-form Video' : 'Long-form Video') as ProjectCategory,
        status: 'Scripting',
      });
      finalProjId = createdProj.id;
    }

    const scriptRecord = ensureActiveScript();
    setProjectId(finalProjId);
    saveScript(
      scriptRecord.id,
      {
        title: title.trim() || 'Untitled Script',
        projectId: finalProjId || undefined,
        videoType,
        topic: topic.trim(),
        targetAudience: targetAudience.trim(),
        status,
        content,
        notes,
      },
      {
        createNewVersion: true,
        label: snapshotLabel.trim() || undefined,
      }
    );
    setSaveModalOpen(false);
    setSaveNotice(finalProjId ? 'Script saved & linked to project.' : 'Script version saved.');
    window.setTimeout(() => setSaveNotice(''), 2500);
  };

  const handleCreateScript = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    const created = createScript({
      title: newTitle.trim(),
      projectId: newProjectId || undefined,
      videoType: newType,
      topic: newTopic.trim(),
      targetAudience: 'CuriousPsychty viewers',
      status: 'Outline',
      content: `# ${newTitle.trim()}\n\n[HOOK]\n\n[ACT 1]\n\n[ACT 2]\n\n[CLOSING]\n`,
      notes: '',
    });
    setSelectedScriptId(created.id);
    setNewTitle('');
    setNewTopic('');
    setNewProjectId('');
    setNewScriptModalOpen(false);
    setSwitcherOpen(false);
  };

  const runContextualAi = async (action: ContextualAiAction, questionOverride?: string) => {
    if (aiLoading) return;
    const scriptRecord = ensureActiveScript();

    const effectiveAction: ContextualAiAction =
      action === 'improve' && selectionRange.text ? 'rewrite_selection' : action;

    const labels: Record<ContextualAiAction, string> = {
      suggest_ideas: 'Ideas & Hooks',
      analyze_storytelling: 'Script Analysis',
      explain_weaknesses: 'Weakness Review',
      improve: 'Suggested Improvements',
      rewrite_selection: 'Improved Selection',
      chat_about_script: 'Script Discussion',
    };

    if (effectiveAction === 'chat_about_script') {
      const q = (questionOverride ?? aiInput).trim() || 'What do you think of my script so far and what can I improve?';
      setAiInput('');
      setAiPanelMode('open');
      setAiView('chat');

      let targetConv = activeScriptConversation;
      if (!targetConv) {
        targetConv = createConversation({
          title: `Script AI: ${scriptRecord.title.slice(0, 34)}`,
          agentRole: 'script',
          contextType: 'Script Context',
          projectId: projectId || scriptRecord.projectId,
          scriptId: scriptRecord.id,
          skipSelect: true,
        });
      }

      const userTurnId = createId('msg');
      const nowUserIso = new Date().toISOString();
      const userTurn: ScriptChatTurn = { id: userTurnId, role: 'user', content: q };
      const nextHistory = [...scriptChat, userTurn];
      appendConversationMessages(targetConv.id, [
        { id: userTurnId, role: 'user', content: q, createdAt: nowUserIso },
      ]);

      const taskId = createId('tsk');
      const controller = new AbortController();
      registerTaskAbortController(taskId, controller);
      setActiveAiTaskId(taskId);
      setDismissedAiTaskId(null);
      setAiLoading('chat_about_script');
      setAiError('');
      setAiResultTitle('Chat About Your Script');

      try {
        const res = await fetch('/api/gemini/script-contextual', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            taskId,
            scriptId: scriptRecord.id,
            action: 'chat_about_script',
            title,
            topic,
            videoType,
            targetAudience,
            content,
            selectedText: selectionRange.text || undefined,
            notes,
            customInstruction: q,
            chatHistory: nextHistory.map((t) => ({ role: t.role, content: t.content })),
            projectId: projectId || undefined,
            selectedReferenceIds: activeReferenceIds,
            selectedScriptReferenceIds: selectedScriptRefIds,
            selectedScriptsPayload: buildSelectedScriptsPayload(
              store.scripts,
              store.projects,
              selectedScriptRefIds,
              scriptRecord.id
            ),
            styleProfile: store.settings.scriptStyleProfile,
            useLearnedStyleProfile: store.settings.scriptStyleProfile?.enabled !== false,
            enableSearchGrounding: store.settings.enableSearchGrounding,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          result?: string;
          usage?: AiUsageMetadata;
          cancelled?: boolean;
          error?: string;
        };
        if (res.status === 499 || data.cancelled) {
          return;
        }
        if (!res.ok || data.error) {
          setAiError(data.error || `Request failed (${res.status})`);
        } else {
          appendConversationMessages(targetConv.id, [
            {
              id: createId('msg'),
              role: 'assistant',
              content: data.result || '',
              createdAt: new Date().toISOString(),
              usage: data.usage,
            },
          ]);
          setAiUsage(data.usage || null);
        }
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          setAiError((err as Error).message);
        }
      } finally {
        unregisterTaskAbortController(taskId);
        setAiLoading(null);
      }
      return;
    }

    const taskId = createId('tsk');
    const controller = new AbortController();
    registerTaskAbortController(taskId, controller);
    setActiveAiTaskId(taskId);
    setDismissedAiTaskId(null);
    setAiPanelMode('open');
    setAiView('result');
    setAiLoading(effectiveAction);
    setAiError('');
    setAiResultText('');
    setAiUsage(null);
    setAiResultAction(effectiveAction);
    setAiResultTitle(labels[effectiveAction]);

    try {
      const res = await fetch('/api/gemini/script-contextual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          taskId,
          scriptId: scriptRecord.id,
          action: effectiveAction,
          title,
          topic,
          videoType,
          targetAudience,
          content,
          selectedText: selectionRange.text || undefined,
          notes,
          customInstruction: questionOverride || undefined,
          projectId: projectId || undefined,
          selectedReferenceIds: activeReferenceIds,
          selectedScriptReferenceIds: selectedScriptRefIds,
          selectedScriptsPayload: buildSelectedScriptsPayload(
            store.scripts,
            store.projects,
            selectedScriptRefIds,
            scriptRecord.id
          ),
          styleProfile: store.settings.scriptStyleProfile,
          useLearnedStyleProfile: store.settings.scriptStyleProfile?.enabled !== false,
          enableSearchGrounding: store.settings.enableSearchGrounding,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        result?: string;
        usage?: AiUsageMetadata;
        cancelled?: boolean;
        error?: string;
      };
      if (res.status === 499 || data.cancelled) {
        return;
      }
      if (!res.ok || data.error) {
        setAiError(data.error || `Request failed (${res.status})`);
      } else {
        setAiResultText(data.result || '');
        setAiUsage(data.usage || null);
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setAiError((err as Error).message);
      }
    } finally {
      unregisterTaskAbortController(taskId);
      setAiLoading(null);
    }
  };

  const handleGenerateStoryboardFromScript = async () => {
    const scriptRecord = ensureActiveScript();
    const sectionText = selectionRange.text.trim() || content.trim();
    if (!sectionText || aiLoading) return;

    const taskId = createId('tsk');
    const controller = new AbortController();
    registerTaskAbortController(taskId, controller);
    setActiveAiTaskId(taskId);
    setDismissedAiTaskId(null);
    setAiLoading('storyboard');
    setAiError('');
    try {
      const res = await fetch('/api/gemini/storyboard-generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          taskId,
          scriptId: scriptRecord.id,
          scriptTitle: title,
          scriptContent: sectionText,
          projectId: projectId || undefined,
          selectedReferenceIds: activeReferenceIds,
          persistOnServer: true,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        scenes?: Parameters<typeof appendGeneratedScenes>[0];
        cancelled?: boolean;
        error?: string;
      };
      if (res.status === 499 || data.cancelled) {
        return;
      }
      if (!res.ok || data.error) {
        setAiError(data.error || `Storyboard generation failed (${res.status})`);
      } else if (data.scenes && data.scenes.length > 0) {
        appendGeneratedScenes(data.scenes, projectId || undefined, scriptRecord.id);
        setMoreOpen(false);
        navigateTo('storyboards');
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setAiError((err as Error).message);
      }
    } finally {
      unregisterTaskAbortController(taskId);
      setAiLoading(null);
    }
  };

  const isRewriteSuggestion =
    aiResultAction === 'improve' || aiResultAction === 'rewrite_selection';

  const handleAcceptRewrite = (insertAtCursor = false) => {
    if (!aiResultText) return;
    const scriptRecord = ensureActiveScript();
    saveScript(
      scriptRecord.id,
      { content },
      { createNewVersion: true, label: `Pre-AI Snapshot` }
    );

    const cleanedSuggestion = formatScriptForEditor(aiResultText) || aiResultText;
    let nextContent = cleanedSuggestion;
    if (insertAtCursor) {
      const pos = editorRef.current?.selectionStart ?? content.length;
      nextContent =
        content.slice(0, pos) + (pos > 0 ? '\n\n' : '') + cleanedSuggestion + content.slice(pos);
    } else if (
      selectionRange.text &&
      selectionRange.end > selectionRange.start &&
      aiResultAction === 'rewrite_selection'
    ) {
      nextContent =
        content.slice(0, selectionRange.start) + cleanedSuggestion + content.slice(selectionRange.end);
    }

    applyContentChange(nextContent, true);
    saveScript(
      scriptRecord.id,
      {
        content: nextContent,
        originalContentSnapshot: scriptRecord.originalContentSnapshot || (content.trim() ? content : undefined),
        lastAiGeneratedContent: nextContent,
        authorshipType: scriptRecord.authorshipType || 'ai_draft',
      },
      { createNewVersion: true, label: `AI Improved` }
    );
    setDismissedEditBannerScriptId(null);
    setAiResultText('');
    setAiView('menu');
    setAiExpandedOpen(false);
    setSaveNotice('AI suggestion applied (edit it freely — you can capture your corrections into your voice profile).');
    window.setTimeout(() => setSaveNotice(''), 3500);
  };

  const handleExport = () => {
    const md = `# ${title}\n\n- Video Type: ${videoType}\n- Topic: ${topic}\n- Target Audience: ${targetAudience}\n- Status: ${status}\n\n## Script\n\n${content}\n\n## Delivery & Production Notes\n\n${notes}\n`;
    const safeSlug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'script';
    downloadTextFile(`${safeSlug}.md`, md, 'text/markdown;charset=utf-8');
  };

  const liveTask =
    (activeAiTaskId ? getTaskById(activeAiTaskId) : undefined) ||
    getActiveTaskForModule('scripts', activeScript?.id);

  return (
    <div className="w-full flex-1 flex flex-col min-h-[calc(100vh-9.5rem)] gap-3">
      {/* Header matching portrait screenshot */}
      <div className="shrink-0">
        <div className="flex items-center gap-2.5">
          <FileText className="w-6 h-6 text-white shrink-0 stroke-[1.75]" />
          <h1 className="text-[22px] sm:text-2xl font-bold tracking-tight text-white leading-tight">
            Script Lab
          </h1>
        </div>
        <p className="text-[12.5px] sm:text-sm text-zinc-400 mt-1">
          Write, improve, and analyze your scripts with AI.
        </p>
      </div>

      {/* Toolbar Row 2: [<-] | [Script Title v]    [Save] [History] [...] */}
      <div className="flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <button
            type="button"
            onClick={() => {
              if (projectId) {
                navigateTo('projects', { projectId });
              } else {
                setSwitcherOpen(true);
              }
            }}
            aria-label={projectId ? 'Back to linked project' : 'Switch script'}
            className="w-10 h-9 rounded-xl border border-white/12 bg-[#0B0B0D] hover:border-white/30 flex items-center justify-center text-white shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>

          <span className="w-px h-5 bg-white/15 shrink-0" aria-hidden="true" />

          <button
            type="button"
            onClick={() => setSwitcherOpen(true)}
            className="h-9 min-w-0 max-w-[200px] sm:max-w-[280px] rounded-xl border border-white/12 bg-[#0B0B0D] hover:border-white/30 px-3 flex items-center justify-between gap-2 text-xs sm:text-sm font-medium text-zinc-100"
          >
            <span className="truncate">{title || 'Untitled Script'}</span>
            <ChevronDown className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
          </button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setLearningDrawerOpen(true)}
            title="Personal Filipino voice profile & manually selected script references"
            className={`h-9 px-2.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
              selectedScriptRefIds.length > 0
                ? 'border-white/40 bg-white/10 text-white'
                : 'border-white/12 bg-[#0B0B0D] text-zinc-200 hover:border-white/30 hover:text-white'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">Voice &amp; Refs</span>
            {selectedScriptRefIds.length > 0 && (
              <span className="font-mono text-[11px]">({selectedScriptRefIds.length})</span>
            )}
          </button>

          <button
            type="button"
            onClick={openSaveDialog}
            aria-label="Save script version and project link"
            title="Save version & project link"
            className="w-9 h-9 rounded-xl border border-white/12 bg-[#0B0B0D] hover:border-white/30 flex items-center justify-center text-white"
          >
            <Save className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setVersionsOpen(true)}
            aria-label="Version history"
            title="Version history"
            className="w-9 h-9 rounded-xl border border-white/12 bg-[#0B0B0D] hover:border-white/30 flex items-center justify-center text-white"
          >
            <History className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            aria-label="Script details and options"
            title="Script details, undo/redo, storyboard, export"
            className="w-9 h-9 rounded-xl border border-white/12 bg-[#0B0B0D] hover:border-white/30 flex items-center justify-center text-white"
          >
            <MoreHorizontal className="w-4 h-4" />
          </button>
        </div>
      </div>

      {saveNotice && (
        <div className="px-3.5 py-2 rounded-xl border border-white/20 bg-white/10 text-xs text-white shrink-0">
          {saveNotice}
        </div>
      )}

      {hasMeaningfulAiEdits && activeScript && (
        <div className="px-3.5 py-2 rounded-xl border border-white/15 bg-[#101014] flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <Sparkles className="w-3.5 h-3.5 text-white shrink-0" />
            <span className="text-zinc-200 truncate">
              You edited the AI draft. Capture these corrections for your voice profile?
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <input
              type="text"
              value={editFeedbackNote}
              onChange={(e) => setEditFeedbackNote(e.target.value)}
              placeholder="Optional why..."
              className="hidden sm:block w-36 rounded-lg bg-[#070709] border border-white/12 px-2 py-1 text-[11px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/30"
            />
            <button
              type="button"
              disabled={learningEditsBusy}
              onClick={() => void handleLearnFromMyEdits()}
              className="px-2.5 py-1 rounded-lg bg-white text-black font-semibold text-[11px] hover:bg-zinc-200 transition-colors disabled:opacity-50"
            >
              {learningEditsBusy ? 'Learning...' : 'Learn From Edits'}
            </button>
            <button
              type="button"
              aria-label="Dismiss edit learning prompt"
              onClick={() => setDismissedEditBannerScriptId(activeScript.id)}
              className="p-1 text-zinc-500 hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {(aiLoading === 'storyboard' ||
        (liveTask &&
          liveTask.type === 'storyboard_generate' &&
          (liveTask.status === 'running' ||
            liveTask.status === 'failed' ||
            liveTask.status === 'cancelled') &&
          liveTask.id !== dismissedAiTaskId)) && (
        <AiLiveProgress
          task={liveTask}
          isLoading={aiLoading === 'storyboard'}
          defaultMode="task"
          agentName="Storyboard AI"
          fallbackLabel="Converting script into storyboard scenes..."
          fallbackSteps={[
            'Reading script structure',
            'Designing scene sequence',
            'Saving storyboard scenes',
          ]}
          compact
          cancelling={Boolean(liveTask && cancellingTaskIds[liveTask.id])}
          onCancel={liveTask ? () => void cancelTask(liveTask.id) : undefined}
          onDismiss={liveTask ? () => setDismissedAiTaskId(liveTask.id) : undefined}
        />
      )}

      {/* Spacious Writing Canvas with Collapsible Floating AI Assistant */}
      <div className="flex-1 min-h-[52vh] rounded-2xl border border-white/12 bg-[#08080A] relative flex flex-col overflow-hidden">
        {/* Subtle Canvas Top-Right Controls: Undo / Redo / Autosave */}
        <div className="flex items-center justify-between px-4 pt-2.5 pb-1 text-[11px] text-zinc-500 border-b border-white/[0.04]">
          <div className="flex items-center gap-2 min-w-0 truncate">
            {projectId ? (
              <span className="truncate font-mono text-zinc-400">
                Project: {store.projects.find((p) => p.id === projectId)?.title || 'Linked'}
              </span>
            ) : (
              <span className="font-mono">{status}</span>
            )}
            {activeScript && (
              <>
                <span className="text-zinc-700" aria-hidden="true">·</span>
                <select
                  aria-label="Script authorship type"
                  value={activeScript.authorshipType || 'user_written'}
                  onChange={(e) =>
                    saveScript(activeScript.id, {
                      authorshipType: e.target.value as ScriptAuthorshipType,
                    })
                  }
                  className="bg-transparent text-[11px] text-zinc-400 hover:text-zinc-200 focus:outline-none cursor-pointer"
                >
                  {AUTHORSHIP_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value} className="bg-[#0b0b0e] text-white">
                      {o.shortLabel}
                    </option>
                  ))}
                </select>
              </>
            )}
            {selectionRange.text && (
              <span className="text-zinc-300 font-mono">
                · {selectionRange.text.length} selected
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={handleUndo}
              disabled={undoStack.length === 0}
              aria-label="Undo"
              title="Undo (Ctrl+Z)"
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white disabled:opacity-30"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={redoStack.length === 0}
              aria-label="Redo"
              title="Redo (Ctrl+Shift+Z)"
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white disabled:opacity-30"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
            <span className="font-mono text-[10px] text-zinc-500 ml-1">
              {saveStatus === 'syncing'
                ? 'Syncing...'
                : saveStatus === 'saving'
                ? 'Saving...'
                : saveStatus === 'local'
                ? 'Saved locally'
                : saveStatus === 'unsaved'
                ? 'Draft'
                : saveStatus === 'error'
                ? 'Local only'
                : 'Synced'}
            </span>
          </div>
        </div>

        <textarea
          ref={editorRef}
          value={content}
          onChange={(e) => handleTextareaChange(e.target.value)}
          onSelect={syncSelection}
          onKeyUp={syncSelection}
          onMouseUp={syncSelection}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
              e.preventDefault();
              if (e.shiftKey) {
                handleRedo();
              } else {
                handleUndo();
              }
            }
          }}
          placeholder="Start writing your script here..."
          className="flex-1 w-full bg-transparent px-4 sm:px-6 py-4 pb-20 text-[15px] leading-relaxed text-zinc-100 placeholder:text-zinc-500 focus:outline-none resize-none font-sans"
        />

        {/* Collapsible Floating AI Assistant Panel matching portrait screenshot */}
        {aiPanelMode === 'open' ? (
          <div className="absolute right-2.5 bottom-2.5 w-[min(305px,calc(100%-1.25rem))] sm:w-[350px] rounded-2xl border border-white/15 bg-[#0D0D0F]/95 backdrop-blur-md shadow-2xl overflow-hidden flex flex-col max-h-[78%] z-20">
            {/* Assistant Card Header */}
            <div className="px-3.5 py-2.5 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                {aiView !== 'menu' ? (
                  <button
                    type="button"
                    onClick={() => {
                      setAiView('menu');
                      setAiError('');
                    }}
                    aria-label="Back to assistant actions"
                    className="p-1 -ml-1 text-zinc-300 hover:text-white rounded"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                  </button>
                ) : (
                  <Sparkles className="w-4 h-4 text-white shrink-0" />
                )}
                <span className="text-xs font-semibold text-white truncate">
                  {aiView === 'menu' ? 'AI Assistant' : aiResultTitle || 'AI Assistant'}
                </span>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {aiView !== 'menu' && (
                  <button
                    type="button"
                    onClick={() => setAiExpandedOpen(true)}
                    aria-label="Expand AI response"
                    title="Expand full screen"
                    className="p-1.5 text-zinc-400 hover:text-white rounded-lg"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setAiPanelMode('minimized')}
                  aria-label="Minimize AI Assistant"
                  className="p-1.5 text-zinc-400 hover:text-white rounded-lg"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setAiPanelMode('closed')}
                  aria-label="Close AI Assistant"
                  className="p-1.5 text-zinc-400 hover:text-white rounded-lg"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Body: Menu vs Result vs Chat */}
            <div className="overflow-y-auto flex-1 p-3 space-y-2">
              {aiView === 'menu' && (
                <>
                  <div className="px-1 pb-1">
                    <p className="text-sm font-medium text-white">Hey there! 👋</p>
                    <p className="text-xs text-zinc-300 mt-0.5 leading-snug">
                      What do you want to do with your script today?
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <button
                      type="button"
                      onClick={() => void runContextualAi('suggest_ideas')}
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-white/12 bg-[#070709] hover:border-white/35 flex items-center justify-between gap-2 text-left transition-colors"
                    >
                      <span className="flex items-center gap-2.5 text-xs font-medium text-zinc-100">
                        <Lightbulb className="w-4 h-4 text-zinc-300 shrink-0" />
                        <span>Suggest Ideas</span>
                      </span>
                      <ChevronRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                    </button>

                    <button
                      type="button"
                      onClick={() => void runContextualAi('analyze_storytelling')}
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-white/12 bg-[#070709] hover:border-white/35 flex items-center justify-between gap-2 text-left transition-colors"
                    >
                      <span className="flex items-center gap-2.5 text-xs font-medium text-zinc-100">
                        <BarChart2 className="w-4 h-4 text-zinc-300 shrink-0" />
                        <span>Analyze Script</span>
                      </span>
                      <ChevronRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                    </button>

                    <button
                      type="button"
                      onClick={() => void runContextualAi('explain_weaknesses')}
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-white/12 bg-[#070709] hover:border-white/35 flex items-center justify-between gap-2 text-left transition-colors"
                    >
                      <span className="flex items-center gap-2.5 text-xs font-medium text-zinc-100">
                        <AlertTriangle className="w-4 h-4 text-zinc-300 shrink-0" />
                        <span>Find Weaknesses</span>
                      </span>
                      <ChevronRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                    </button>

                    <button
                      type="button"
                      onClick={() => void runContextualAi('improve')}
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-white/12 bg-[#070709] hover:border-white/35 flex items-center justify-between gap-2 text-left transition-colors"
                    >
                      <span className="flex items-center gap-2.5 text-xs font-medium text-zinc-100">
                        <Wand2 className="w-4 h-4 text-zinc-300 shrink-0" />
                        <span>
                          {selectionRange.text ? 'Improve Selected Text' : 'Improve Writing'}
                        </span>
                      </span>
                      <ChevronRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setAiView('chat');
                        setAiResultTitle('Chat About Your Script');
                      }}
                      className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-white/12 bg-[#070709] hover:border-white/35 flex items-center justify-between gap-2 text-left transition-colors"
                    >
                      <span className="flex items-center gap-2.5 text-xs font-medium text-zinc-100">
                        <MessageSquare className="w-4 h-4 text-zinc-300 shrink-0" />
                        <span>Chat About Your Script</span>
                      </span>
                      <ChevronRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                    </button>
                  </div>
                </>
              )}

              {aiView === 'result' && (
                <div className="space-y-2.5">
                  {(Boolean(aiLoading && aiLoading !== 'chat_about_script' && aiLoading !== 'storyboard') ||
                    (liveTask &&
                      liveTask.mode === 'task' &&
                      (liveTask.status === 'failed' || liveTask.status === 'cancelled') &&
                      liveTask.id !== dismissedAiTaskId)) && (
                    <AiLiveProgress
                      task={liveTask}
                      isLoading={Boolean(
                        aiLoading && aiLoading !== 'chat_about_script' && aiLoading !== 'storyboard'
                      )}
                      defaultMode="task"
                      agentName="Script AI"
                      fallbackLabel="Analyzing script..."
                      fallbackSteps={[
                        'Reading script draft & notes',
                        'Applying creative direction',
                        'Formatting script suggestions',
                      ]}
                      compact
                      cancelling={Boolean(liveTask && cancellingTaskIds[liveTask.id])}
                      onCancel={liveTask ? () => void cancelTask(liveTask.id) : undefined}
                      onDismiss={liveTask ? () => setDismissedAiTaskId(liveTask.id) : undefined}
                    />
                  )}
                  {aiError && (
                    <div className="p-2.5 rounded-xl border border-red-500/35 bg-red-950/30 text-xs text-red-200">
                      {aiError}
                    </div>
                  )}
                  {!aiLoading && aiResultText && (
                    <>
                      <div className="max-h-52 overflow-y-auto pr-1 text-xs">
                        <AiMarkdownRenderer
                          content={aiResultText}
                          showCopyButton
                          copyMode="script"
                          variant="script"
                        />
                      </div>
                      {isRewriteSuggestion && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-white/10">
                          <button
                            type="button"
                            onClick={() => handleAcceptRewrite(false)}
                            className="min-h-[34px] px-3 rounded-full bg-white text-black text-[11px] font-semibold hover:bg-zinc-200"
                          >
                            {selectionRange.text ? 'Accept Selection' : 'Accept & Apply'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleAcceptRewrite(true)}
                            className="min-h-[34px] px-2.5 rounded-full border border-white/15 text-[11px] text-zinc-200 hover:text-white"
                          >
                            Insert at Cursor
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setAiResultText('');
                              setAiView('menu');
                            }}
                            className="min-h-[34px] px-2.5 rounded-full text-[11px] text-zinc-400 hover:text-white"
                          >
                            Reject
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {aiView === 'chat' && (
                <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                  {scriptChat.length === 0 ? (
                    <p className="text-xs text-zinc-400 py-3 px-1 leading-relaxed">
                      Ask any question about your draft, hook, pacing, or structure below.
                    </p>
                  ) : (
                    scriptChat.map((turn) => (
                      <div
                        key={turn.id}
                        className={`rounded-xl px-3 py-2 text-xs leading-relaxed ${
                          turn.role === 'user'
                            ? 'bg-white text-black ml-4 font-medium'
                            : 'bg-[#070709] border border-white/10 text-zinc-200 mr-2'
                        }`}
                      >
                        {turn.role === 'assistant' ? (
                          <AiMarkdownRenderer
                            content={turn.content}
                            copyMode="script"
                            variant="script"
                          />
                        ) : (
                          turn.content
                        )}
                      </div>
                    ))
                  )}
                  {(aiLoading === 'chat_about_script' ||
                    (liveTask &&
                      liveTask.mode === 'chat' &&
                      (liveTask.status === 'failed' || liveTask.status === 'cancelled') &&
                      liveTask.id !== dismissedAiTaskId)) && (
                    <AiLiveProgress
                      task={liveTask}
                      isLoading={aiLoading === 'chat_about_script'}
                      defaultMode="chat"
                      agentName="Script AI"
                      fallbackLabel="Script AI is responding..."
                      compact
                      cancelling={Boolean(liveTask && cancellingTaskIds[liveTask.id])}
                      onCancel={liveTask ? () => void cancelTask(liveTask.id) : undefined}
                      onDismiss={liveTask ? () => setDismissedAiTaskId(liveTask.id) : undefined}
                    />
                  )}
                  {aiError && (
                    <p className="text-xs text-red-300 px-1">{aiError}</p>
                  )}
                </div>
              )}
            </div>

            {/* Panel Bottom Input */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!aiInput.trim() || aiLoading) return;
                void runContextualAi('chat_about_script', aiInput.trim());
              }}
              className="p-2.5 border-t border-white/10 shrink-0"
            >
              <div className="rounded-2xl border border-white/15 bg-[#070709] pl-3.5 pr-1 py-1 flex items-end gap-1.5 focus-within:border-white/40">
                <textarea
                  rows={1}
                  value={aiInput}
                  enterKeyHint={isMobileKeyboardDevice() ? 'enter' : 'send'}
                  onChange={(e) => {
                    setAiInput(e.target.value);
                    autoResizeTextarea(e.currentTarget, 128);
                  }}
                  onKeyDown={(e) => {
                    if (shouldSubmitChatOnKeyDown(e)) {
                      e.preventDefault();
                      if (!aiInput.trim() || aiLoading) return;
                      void runContextualAi('chat_about_script', aiInput.trim());
                    }
                  }}
                  placeholder="Ask anything..."
                  className="flex-1 bg-transparent text-xs text-white placeholder:text-zinc-500 focus:outline-none min-w-0 resize-none max-h-32 overflow-y-auto py-1.5 leading-snug"
                />
                <button
                  type="submit"
                  disabled={Boolean(aiLoading) || !aiInput.trim()}
                  aria-label="Send script question"
                  className="w-7 h-7 rounded-full bg-white/15 hover:bg-white hover:text-black text-white disabled:opacity-40 flex items-center justify-center shrink-0 transition-colors"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </div>
            </form>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setAiPanelMode('open')}
            className="absolute right-3 bottom-3 min-h-[38px] px-3.5 py-1.5 rounded-full border border-white/20 bg-[#0D0D0F]/95 text-xs font-medium text-white hover:border-white/45 shadow-lg inline-flex items-center gap-1.5 z-20"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>AI Assistant</span>
          </button>
        )}
      </div>

      {/* Bottom Utility Strip matching portrait screenshot */}
      <div className="rounded-xl border border-white/12 bg-[#0B0B0D] px-3.5 py-2 flex items-center justify-between gap-2 shrink-0">
        <span className="text-xs text-zinc-400 tabular-nums whitespace-nowrap">
          {wordCount} words • {estimatedMinutes} min read
        </span>

        <div className="flex items-center gap-0.5 sm:gap-1">
          <button
            type="button"
            onClick={() => toggleLinePrefix('# ')}
            aria-label="Toggle heading"
            title="Section heading (#)"
            className="w-8 h-8 rounded-lg text-zinc-300 hover:text-white hover:bg-white/10 flex items-center justify-center"
          >
            <Heading className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => wrapSelectionOrInsert('**', '**', 'bold')}
            aria-label="Bold"
            title="Bold (**text**)"
            className="w-8 h-8 rounded-lg text-zinc-200 hover:text-white hover:bg-white/10 flex items-center justify-center"
          >
            <Bold className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => wrapSelectionOrInsert('*', '*', 'italic')}
            aria-label="Italic"
            title="Italic (*text*)"
            className="w-8 h-8 rounded-lg text-zinc-200 hover:text-white hover:bg-white/10 flex items-center justify-center"
          >
            <Italic className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => wrapSelectionOrInsert('<u>', '</u>', 'underline')}
            aria-label="Underline"
            title="Underline"
            className="w-8 h-8 rounded-lg text-zinc-200 hover:text-white hover:bg-white/10 flex items-center justify-center"
          >
            <Underline className="w-3.5 h-3.5" />
          </button>

          <span className="w-px h-4 bg-white/15 mx-1" aria-hidden="true" />

          <button
            type="button"
            onClick={() => toggleLinePrefix('- ')}
            aria-label="Bullet list"
            title="Bullet list (- )"
            className="w-8 h-8 rounded-lg text-zinc-200 hover:text-white hover:bg-white/10 flex items-center justify-center"
          >
            <List className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Expanded AI Reader Modal */}
      <StudioModal
        open={aiExpandedOpen}
        onClose={() => setAiExpandedOpen(false)}
        title={aiResultTitle || 'AI Script Assistant'}
        subtitle={title || 'Untitled Script'}
        maxWidth="max-w-2xl"
      >
        <div className="space-y-4">
          {(Boolean(aiLoading) ||
            (liveTask &&
              (liveTask.status === 'failed' || liveTask.status === 'cancelled') &&
              liveTask.id !== dismissedAiTaskId)) && (
            <AiLiveProgress
              task={liveTask}
              isLoading={Boolean(aiLoading)}
              defaultMode={aiView === 'chat' ? 'chat' : 'task'}
              agentName="Script AI"
              fallbackLabel="Working on your script..."
              compact
              cancelling={Boolean(liveTask && cancellingTaskIds[liveTask.id])}
              onCancel={liveTask ? () => void cancelTask(liveTask.id) : undefined}
              onDismiss={liveTask ? () => setDismissedAiTaskId(liveTask.id) : undefined}
            />
          )}
          {aiUsage?.totalTokens && (
            <p className="text-[11px] font-mono text-zinc-500">
              {aiUsage.model} · {aiUsage.totalTokens.toLocaleString()} tokens
            </p>
          )}
          {aiView === 'chat' ? (
            <div className="space-y-3 max-h-[60vh] overflow-y-auto pr-1">
              {scriptChat.map((turn) => (
                <div
                  key={turn.id}
                  className={`rounded-2xl px-4 py-3 text-sm ${
                    turn.role === 'user'
                      ? 'bg-white text-black ml-8 font-medium'
                      : 'bg-[#050505] border border-white/12 text-zinc-100'
                  }`}
                >
                  {turn.role === 'assistant' ? (
                    <AiMarkdownRenderer
                      content={turn.content}
                      showCopyButton
                      copyMode="script"
                      variant="script"
                    />
                  ) : (
                    turn.content
                  )}
                </div>
              ))}
            </div>
          ) : (
            <>
              <div className="max-h-[60vh] overflow-y-auto pr-1">
                <AiMarkdownRenderer
                  content={aiResultText}
                  showCopyButton
                  copyMode="script"
                  variant="script"
                />
              </div>
              {isRewriteSuggestion && aiResultText && (
                <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-white/10">
                  <button
                    type="button"
                    onClick={async () => {
                      const ok = await copyAiText(aiResultText, { mode: 'script' });
                      if (ok) {
                        setCopiedAi(true);
                        window.setTimeout(() => setCopiedAi(false), 1600);
                      }
                    }}
                    className="min-h-[40px] px-4 rounded-full border border-white/15 text-xs text-zinc-200 inline-flex items-center gap-1.5"
                  >
                    {copiedAi ? <Check className="w-3.5 h-3.5" /> : null}
                    <span>{copiedAi ? 'Copied' : 'Copy Text'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAcceptRewrite(true)}
                    className="min-h-[40px] px-4 rounded-full border border-white/25 text-xs text-white hover:bg-white/10"
                  >
                    Insert at Cursor
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAcceptRewrite(false)}
                    className="min-h-[40px] px-5 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200"
                  >
                    {selectionRange.text ? 'Accept & Replace Selection' : 'Accept & Replace Draft'}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </StudioModal>

      {/* Save Script & Project Assignment Modal */}
      <StudioModal
        open={saveModalOpen}
        onClose={() => setSaveModalOpen(false)}
        title="Save Script & Project"
        subtitle="Save a new version snapshot and link to a project."
        maxWidth="max-w-md"
      >
        <form onSubmit={handleConfirmSaveModal} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">Script Title</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full min-h-[44px] bg-[#050505] border border-white/15 rounded-xl px-3.5 text-sm text-white"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">Version Label</label>
            <input
              type="text"
              value={snapshotLabel}
              onChange={(e) => setSnapshotLabel(e.target.value)}
              placeholder="e.g. Hook Revision v2"
              className="w-full min-h-[44px] bg-[#050505] border border-white/15 rounded-xl px-3.5 text-sm text-white"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="block text-xs font-medium text-zinc-300">Project</label>
              <button
                type="button"
                onClick={() => setCreatingInlineProj((v) => !v)}
                className="text-xs text-zinc-300 hover:text-white inline-flex items-center gap-1"
              >
                <Plus className="w-3 h-3" />
                <span>{creatingInlineProj ? 'Use Existing' : 'New Project'}</span>
              </button>
            </div>

            {creatingInlineProj ? (
              <input
                type="text"
                value={inlineNewProjTitle}
                onChange={(e) => setInlineNewProjTitle(e.target.value)}
                placeholder="New project name..."
                className="w-full min-h-[44px] bg-[#050505] border border-white/15 rounded-xl px-3.5 text-sm text-white"
              />
            ) : (
              <select
                value={saveProjectId}
                onChange={(e) => setSaveProjectId(e.target.value)}
                className="w-full min-h-[44px] bg-[#050505] border border-white/15 rounded-xl px-3.5 text-sm text-white"
              >
                <option value="">No Linked Project</option>
                {store.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => setSaveModalOpen(false)}
              className="min-h-[42px] px-4 rounded-full border border-white/15 text-xs text-zinc-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="min-h-[42px] px-5 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200"
            >
              Save Version
            </button>
          </div>
        </form>
      </StudioModal>

      {/* Switch Script Modal */}
      <StudioModal
        open={switcherOpen}
        onClose={() => setSwitcherOpen(false)}
        title="Your Scripts"
        subtitle="Select a script or create a new draft."
        maxWidth="max-w-md"
      >
        <div className="space-y-3">
          <button
            type="button"
            onClick={() => setNewScriptModalOpen(true)}
            className="w-full min-h-[42px] px-4 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200 inline-flex items-center justify-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>New Script</span>
          </button>

          <div className="space-y-2 max-h-[50vh] overflow-y-auto pr-0.5">
            {store.scripts.length === 0 ? (
              <p className="text-xs text-zinc-400 text-center py-6">No saved scripts yet.</p>
            ) : (
              store.scripts.map((s) => {
                const isSelected = activeScript?.id === s.id;
                const proj = s.projectId
                  ? store.projects.find((p) => p.id === s.projectId)
                  : undefined;
                return (
                  <div
                    key={s.id}
                    className={`p-3 rounded-xl border flex items-center justify-between gap-2 ${
                      isSelected
                        ? 'border-white/40 bg-white/[0.06]'
                        : 'border-white/12 bg-[#050505] hover:border-white/25'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedScriptId(s.id);
                        setSwitcherOpen(false);
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="text-xs sm:text-sm font-medium text-white truncate">{s.title}</p>
                      <p className="text-[11px] text-zinc-400 truncate mt-0.5">
                        {s.videoType} · {s.status}
                        {proj ? ` · ${proj.title}` : ''}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(s)}
                      aria-label="Delete script"
                      className="p-2 text-zinc-500 hover:text-red-400 rounded-lg"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </StudioModal>

      {/* Script Details, Metadata & Actions Modal */}
      <StudioModal
        open={moreOpen}
        onClose={() => setMoreOpen(false)}
        title="Script Details & Tools"
        maxWidth="max-w-lg"
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs text-zinc-400 mb-1">Script Title</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full min-h-[42px] bg-[#050505] border border-white/15 rounded-xl px-3 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Video Type</label>
              <select
                value={videoType}
                onChange={(e) => setVideoType(e.target.value as ScriptVideoType)}
                className="w-full min-h-[42px] bg-[#050505] border border-white/15 rounded-xl px-3 text-sm text-white"
              >
                {VIDEO_TYPES.map((vt) => (
                  <option key={vt} value={vt}>
                    {vt}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as ScriptStatus)}
                className="w-full min-h-[42px] bg-[#050505] border border-white/15 rounded-xl px-3 text-sm text-white"
              >
                {SCRIPT_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Topic</label>
              <input
                type="text"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                className="w-full min-h-[42px] bg-[#050505] border border-white/15 rounded-xl px-3 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Linked Project</label>
              <select
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="w-full min-h-[42px] bg-[#050505] border border-white/15 rounded-xl px-3 text-sm text-white"
              >
                <option value="">None</option>
                {store.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1">Target Audience</label>
            <input
              type="text"
              value={targetAudience}
              onChange={(e) => setTargetAudience(e.target.value)}
              className="w-full min-h-[42px] bg-[#050505] border border-white/15 rounded-xl px-3 text-sm text-white"
            />
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1">Delivery & Production Notes</label>
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Voiceover pacing, pause cues, B-roll reminders..."
              className="w-full bg-[#050505] border border-white/15 rounded-xl p-3 text-sm text-zinc-200"
            />
          </div>

          <div className="flex flex-wrap gap-2 pt-1 border-t border-white/10">
            <button
              type="button"
              onClick={() => {
                setMoreOpen(false);
                setRefsModalOpen(true);
              }}
              className="min-h-[38px] px-3.5 rounded-full border border-white/15 text-xs text-white inline-flex items-center gap-1.5"
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>AI References ({activeReferenceIds.length})</span>
            </button>

            <button
              type="button"
              onClick={() => void handleGenerateStoryboardFromScript()}
              disabled={Boolean(aiLoading) || !content.trim()}
              className="min-h-[38px] px-3.5 rounded-full border border-white/15 text-xs text-white disabled:opacity-40 inline-flex items-center gap-1.5"
            >
              <Clapperboard className="w-3.5 h-3.5" />
              <span>
                {aiLoading === 'storyboard' ? 'Building...' : 'Build Storyboard'}
              </span>
            </button>

            <button
              type="button"
              onClick={handleExport}
              className="min-h-[38px] px-3.5 rounded-full border border-white/15 text-xs text-white inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export .md</span>
            </button>

            {activeScript && (
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  setDeleteTarget(activeScript);
                }}
                className="min-h-[38px] px-3.5 rounded-full border border-red-500/35 text-xs text-red-300 inline-flex items-center gap-1.5 ml-auto"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete</span>
              </button>
            )}
          </div>
        </div>
      </StudioModal>

      {/* References Modal */}
      <StudioModal
        open={refsModalOpen}
        onClose={() => setRefsModalOpen(false)}
        title="Script Lab References"
        subtitle="Selected references provide research context for AI actions."
        maxWidth="max-w-lg"
      >
        <div className="space-y-2.5 max-h-[55vh] overflow-y-auto">
          {store.references.length === 0 ? (
            <p className="text-xs text-zinc-400">No references in library yet.</p>
          ) : (
            store.references.map((ref) => (
              <label
                key={ref.id}
                className="flex items-start gap-3 p-3 rounded-xl border border-white/12 bg-[#050505] hover:border-white/25 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={Boolean(ref.selectedForAi)}
                  onChange={() => toggleReferenceAiSelection(ref.id)}
                  className="mt-0.5 w-4 h-4 accent-white"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium text-white truncate">{ref.title}</p>
                  <p className="text-[11px] text-zinc-400 mt-0.5 truncate">
                    {ref.fileType || ref.category}
                  </p>
                </div>
              </label>
            ))
          )}
        </div>
      </StudioModal>

      {/* New Script Modal */}
      <StudioModal
        open={newScriptModalOpen}
        onClose={() => setNewScriptModalOpen(false)}
        title="New Script"
        subtitle="Creates a fresh draft with Version 1 history."
        maxWidth="max-w-md"
      >
        <form onSubmit={handleCreateScript} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">Script Title *</label>
            <input
              type="text"
              required
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="e.g. Why People Overthink Late at Night"
              className="w-full min-h-[44px] bg-[#050505] border border-white/15 rounded-xl px-3.5 text-sm text-white"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">Video Type</label>
            <select
              value={newType}
              onChange={(e) => setNewType(e.target.value as ScriptVideoType)}
              className="w-full min-h-[44px] bg-[#050505] border border-white/15 rounded-xl px-3.5 text-sm text-white"
            >
              {VIDEO_TYPES.map((vt) => (
                <option key={vt} value={vt}>
                  {vt}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">Topic</label>
            <input
              type="text"
              value={newTopic}
              onChange={(e) => setNewTopic(e.target.value)}
              placeholder="Core psychological theme"
              className="w-full min-h-[44px] bg-[#050505] border border-white/15 rounded-xl px-3.5 text-sm text-white"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">Linked Project</label>
            <select
              value={newProjectId}
              onChange={(e) => setNewProjectId(e.target.value)}
              className="w-full min-h-[44px] bg-[#050505] border border-white/15 rounded-xl px-3.5 text-sm text-white"
            >
              <option value="">None</option>
              {store.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </div>
          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setNewScriptModalOpen(false)}
              className="min-h-[42px] px-4 rounded-full border border-white/15 text-xs text-zinc-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="min-h-[42px] px-5 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200"
            >
              Create Script
            </button>
          </div>
        </form>
      </StudioModal>

      {/* Version History Modal */}
      <StudioModal
        open={versionsOpen}
        onClose={() => setVersionsOpen(false)}
        title="Script Version History"
        subtitle="Previous versions are saved non-destructively."
        maxWidth="max-w-xl"
      >
        <div className="space-y-3 max-h-[60vh] overflow-y-auto">
          {scriptVersions.length === 0 ? (
            <p className="text-xs text-zinc-400 py-4 text-center">No version snapshots yet.</p>
          ) : (
            scriptVersions.map((ver) => {
              const isCurrent = activeScript?.currentVersionId === ver.id;
              return (
                <div
                  key={ver.id}
                  className="border border-white/12 bg-[#050505] rounded-xl p-4 space-y-2"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-white">
                        v{ver.versionNumber} — {ver.label} {isCurrent ? '(Active)' : ''}
                      </p>
                      <p className="text-xs text-zinc-400">
                        {formatRelativeDate(ver.createdAt)} · {ver.summary}
                      </p>
                    </div>
                    {!isCurrent && activeScript && (
                      <button
                        type="button"
                        onClick={() => {
                          restoreScriptVersion(activeScript.id, ver.id);
                          applyContentChange(ver.content, true);
                          setVersionsOpen(false);
                        }}
                        className="min-h-[36px] px-3 py-1.5 rounded-full border border-white/20 text-xs text-white hover:bg-white hover:text-black inline-flex items-center gap-1.5 shrink-0"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Restore</span>
                      </button>
                    )}
                  </div>
                  <pre className="text-xs font-sans text-zinc-400 whitespace-pre-wrap line-clamp-4 border-t border-white/10 pt-2">
                    {ver.content}
                  </pre>
                </div>
              );
            })
          )}
        </div>
      </StudioModal>

      <ScriptLearningDrawer
        open={learningDrawerOpen}
        onClose={() => setLearningDrawerOpen(false)}
        selectedScriptIds={selectedScriptRefIds}
        onChangeSelectedScriptIds={handleChangeSelectedScriptRefIds}
        activeScript={activeScript}
        activeScriptDraftContent={content}
        activeScriptTitle={title}
        defaultProjectFilterId={projectId || undefined}
        taskLabel="this script"
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Script"
        message={`Delete "${deleteTarget?.title}" and all of its version history?`}
        confirmLabel="Delete Script"
        destructive
        onConfirm={() => {
          if (deleteTarget) deleteScript(deleteTarget.id);
        }}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
