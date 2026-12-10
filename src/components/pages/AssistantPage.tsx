import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  BarChart2,
  BookOpen,
  Check,
  Copy,
  Edit3,
  ExternalLink,
  FileText,
  FolderKanban,
  Globe,
  History,
  Lightbulb,
  Link2,
  MoreVertical,
  Paperclip,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  StickyNote,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext.tsx';
import type {
  AiAgentRole,
  ChatAttachment,
  ChatReferenceCard,
  Conversation,
  NavSection,
} from '../../types/studio.ts';
import { autoResizeTextarea, isMobileKeyboardDevice, shouldSubmitChatOnKeyDown } from '../../utils/chatInputUtils.ts';
import { copyAiText, formatScriptForEditor } from '../../utils/smartCopy.ts';
import { createId, formatRelativeDate, isSafeHttpUrl } from '../../utils/studioUtils.ts';
import { BrandBrainMark } from '../artwork/MonochromeHeroArt.tsx';
import { AiLiveProgress } from '../ui/AiLiveProgress.tsx';
import { AiMarkdownRenderer } from '../ui/AiMarkdownRenderer.tsx';
import { ImportTextReferenceModal } from '../ui/ImportTextReferenceModal.tsx';
import { ConfirmDialog, StudioModal } from '../ui/StudioPrimitives.tsx';
import { ScriptLearningDrawer, buildSelectedScriptsPayload } from '../scripts/ScriptLearningDrawer.tsx';

const STEP_ROLE_LABEL: Record<AiAgentRole, string> = {
  main: 'Ryuichi',
  script: 'Script AI',
  thumbnail: 'Thumbnail AI',
  storyboard: 'Storyboard AI',
  reference: 'Reference AI',
  analytics: 'YouTube AI',
};

const STEP_MODULE_TARGET: Record<string, { section: NavSection; label: string }> = {
  generateThumbnail: { section: 'thumbnails', label: 'Open Thumbnail Generator' },
  refineThumbnail: { section: 'thumbnails', label: 'Open Thumbnail Generator' },
  critiqueThumbnail: { section: 'thumbnails', label: 'Open Thumbnail Generator' },
  createScript: { section: 'scripts', label: 'Open Script Lab' },
  improveScriptWithAi: { section: 'scripts', label: 'Open Script Lab' },
  updateScript: { section: 'scripts', label: 'Open Script Lab' },
  restoreVersion: { section: 'scripts', label: 'Open Script Lab' },
  createStoryboardFromScript: { section: 'storyboards', label: 'Open Storyboard' },
  renderStoryboardFrame: { section: 'storyboards', label: 'Open Storyboard' },
  analyzeYouTubeChannel: { section: 'analytics', label: 'Open Analytics' },
  analyzeYouTubeVideo: { section: 'analytics', label: 'Open Analytics' },
  searchReferences: { section: 'references', label: 'Open References' },
  summarizeOrAnalyzeReference: { section: 'references', label: 'Open References' },
  createProject: { section: 'projects', label: 'Open Project' },
  organizeProjectAssets: { section: 'projects', label: 'Open Project' },
};

const STARTER_PROMPTS: string[] = [
  'Give me 5 tips on being a good listener.',
  'Break down cognitive dissonance for a 60-second psychology Short with a strong hook.',
  'Give me 3 psychology video essay angles about why people stay in one-sided friendships.',
  'Compare intrinsic and extrinsic motivation using relatable everyday creator examples.',
  'Help me outline a clear, engaging study guide on attachment styles and emotional regulation.',
];

type QuickToolKey = 'script_ideas' | 'research' | 'thumbnail' | 'study_help';

const QUICK_TOOLS: Array<{
  key: QuickToolKey;
  label: string;
  prompt: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    key: 'script_ideas',
    label: 'Script Ideas',
    prompt: 'Give me 5 high-retention YouTube script ideas about ',
    icon: Lightbulb,
  },
  {
    key: 'research',
    label: 'Research',
    prompt: 'Research and summarize the key psychology insights behind ',
    icon: BarChart2,
  },
  {
    key: 'thumbnail',
    label: 'Thumbnail',
    prompt: 'Suggest 3 high-CTR monochrome thumbnail concepts and text hooks for a video about ',
    icon: Play,
  },
  {
    key: 'study_help',
    label: 'Study Help',
    prompt: 'Explain simply with clear examples and key takeaways: ',
    icon: BookOpen,
  },
];

export const AssistantPage: React.FC = () => {
  const {
    store,
    apiStatus,
    selectedConversationId,
    setSelectedConversationId,
    selectedScriptId,
    createConversation,
    appendConversationMessages,
    updateConversationMeta,
    clearConversationMessages,
    deleteConversation,
    createNote,
    createScript,
    saveScript,
    createReference,
    navigateTo,
    assistantDrafts,
    setAssistantDraft,
    sendAssistantMessageTask,
    decideApproval,
    getActiveTaskForModule,
    getTaskById,
    cancelTask,
    cancellingTaskIds,
  } = useStudio();

  const [attachment, setAttachment] = useState<ChatAttachment | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [projectPickerOpen, setProjectPickerOpen] = useState(false);
  const [refsDrawerOpen, setRefsDrawerOpen] = useState(false);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [deleteChatTarget, setDeleteChatTarget] = useState<Conversation | null>(null);
  const [editingChatId, setEditingChatId] = useState<string | null>(null);
  const [editingChatTitle, setEditingChatTitle] = useState('');
  const [historySearch, setHistorySearch] = useState('');
  const [projectSearch, setProjectSearch] = useState('');
  const [refSearch, setRefSearch] = useState('');
  const [searchGrounding, setSearchGrounding] = useState(store.settings.enableSearchGrounding);
  const [pendingProjectId, setPendingProjectId] = useState<string | undefined>(undefined);
  const [pendingReferenceIds, setPendingReferenceIds] = useState<string[]>([]);
  const [pendingScriptRefIds, setPendingScriptRefIds] = useState<string[]>([]);
  const [scriptRefsDrawerOpen, setScriptRefsDrawerOpen] = useState(false);
  const [messageOnlyReferenceIds, setMessageOnlyReferenceIds] = useState<string[]>([]);
  const [refPickerScope, setRefPickerScope] = useState<'message' | 'conversation'>('message');
  const [savedNotice, setSavedNotice] = useState('');
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [localSending, setLocalSending] = useState(false);
  const [activeAssistantTaskId, setActiveAssistantTaskId] = useState<string | null>(null);
  const [dismissedTaskId, setDismissedTaskId] = useState<string | null>(null);
  const [decidingId, setDecidingId] = useState<string | null>(null);
  const [starterIdx, setStarterIdx] = useState(0);
  const [activeToolKey, setActiveToolKey] = useState<QuickToolKey | null>(null);
  const [openMenuMsgId, setOpenMenuMsgId] = useState<string | null>(null);
  const [textImportOpen, setTextImportOpen] = useState(false);
  const [textImportPrefill, setTextImportPrefill] = useState<{
    title: string;
    content: string;
    description: string;
  }>({ title: '', content: '', description: '' });
  const [savedRefNotices, setSavedRefNotices] = useState<
    Array<{ id: string; title: string; category: string; folderLabel?: string }>
  >([]);

  // "Insert to Script" & "+ Add to Project" dialogs
  const [scriptInsertContent, setScriptInsertContent] = useState<string | null>(null);
  const [addToProjectContent, setAddToProjectContent] = useState<string | null>(null);
  const [targetProjectIdForAdd, setTargetProjectIdForAdd] = useState<string>('');
  const [addToProjectKind, setAddToProjectKind] = useState<'note' | 'script'>('note');

  const pendingApprovals = useMemo(
    () => (store.approvalRequests ?? []).filter((a) => a.status === 'pending'),
    [store.approvalRequests]
  );

  const pendingReferenceApprovals = useMemo(
    () =>
      pendingApprovals.filter(
        (a) =>
          a.actionType === 'create_reference' &&
          (!a.conversationId || !selectedConversationId || a.conversationId === selectedConversationId)
      ),
    [pendingApprovals, selectedConversationId]
  );

  const pendingGovernanceApprovals = useMemo(
    () => pendingApprovals.filter((a) => a.actionType !== 'create_reference'),
    [pendingApprovals]
  );

  const activeConvRuns = useMemo(() => {
    if (!selectedConversationId) return [];
    return (store.orchestrationRuns ?? [])
      .filter((r) => r.conversationId === selectedConversationId && r.steps.length > 0)
      .slice(0, 3);
  }, [store.orchestrationRuns, selectedConversationId]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const composerInputRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const activeConversation = useMemo(() => {
    if (!selectedConversationId) return null;
    const found = store.conversations.find((c) => c.id === selectedConversationId) ?? null;
    if (!found) return null;
    const role = found.agentRole || (found.youtubeVideoId ? 'analytics' : 'main');
    return role === 'main' ? found : null;
  }, [store.conversations, selectedConversationId]);

  const draftKey = activeConversation?.id || '__default_assistant__';
  const input = assistantDrafts[draftKey] ?? '';
  const setInput = (next: string) => setAssistantDraft(draftKey, next);

  const activeTask = getActiveTaskForModule('assistant', activeConversation?.id);
  const trackedTask = (activeAssistantTaskId ? getTaskById(activeAssistantTaskId) : undefined) || activeTask;
  const sending = localSending || Boolean(activeTask);

  const effectiveProjectId = activeConversation ? activeConversation.projectId : pendingProjectId;
  const effectiveReferenceIds = useMemo(
    () => (activeConversation ? activeConversation.selectedReferenceIds ?? [] : pendingReferenceIds),
    [activeConversation, pendingReferenceIds]
  );

  const effectiveScriptRefIds = useMemo(
    () => (activeConversation ? activeConversation.selectedScriptReferenceIds ?? [] : pendingScriptRefIds),
    [activeConversation, pendingScriptRefIds]
  );

  const linkedProject = useMemo(
    () => (effectiveProjectId ? store.projects.find((p) => p.id === effectiveProjectId) ?? null : null),
    [store.projects, effectiveProjectId]
  );

  const selectedRefs = useMemo(() => {
    const idSet = new Set(effectiveReferenceIds);
    return store.references.filter((r) => idSet.has(r.id) && !r.archivedAt);
  }, [store.references, effectiveReferenceIds]);

  const selectedScriptRefs = useMemo(() => {
    const idSet = new Set(effectiveScriptRefIds);
    return store.scripts.filter((s) => idSet.has(s.id) && !s.archivedAt);
  }, [store.scripts, effectiveScriptRefIds]);

  const handleChangeScriptRefIds = (nextIds: string[]) => {
    if (activeConversation) {
      updateConversationMeta(activeConversation.id, { selectedScriptReferenceIds: nextIds });
    } else {
      setPendingScriptRefIds(nextIds);
    }
  };

  const allAttachedRefs = useMemo(() => {
    const convSet = new Set(effectiveReferenceIds);
    const msgSet = new Set(messageOnlyReferenceIds);
    const list: Array<{ ref: (typeof store.references)[number]; scope: 'message' | 'conversation' }> = [];
    for (const ref of store.references) {
      if (ref.archivedAt) continue;
      if (msgSet.has(ref.id)) {
        list.push({ ref, scope: 'message' });
      } else if (convSet.has(ref.id)) {
        list.push({ ref, scope: 'conversation' });
      }
    }
    return list;
  }, [store.references, effectiveReferenceIds, messageOnlyReferenceIds]);

  const activeProjects = useMemo(
    () => store.projects.filter((p) => !p.archivedAt),
    [store.projects]
  );

  const activeScripts = useMemo(
    () => store.scripts.filter((s) => !s.archivedAt),
    [store.scripts]
  );

  const filteredConversations = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    const mainOnly = store.conversations.filter(
      (c) => (c.agentRole || (c.youtubeVideoId ? 'analytics' : 'main')) === 'main'
    );
    const sorted = [...mainOnly].sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
    if (!q) return sorted;
    return sorted.filter((c) => {
      const projTitle = c.projectId
        ? store.projects.find((p) => p.id === c.projectId)?.title.toLowerCase() || ''
        : '';
      return c.title.toLowerCase().includes(q) || projTitle.includes(q);
    });
  }, [store.conversations, store.projects, historySearch]);

  const filteredProjects = useMemo(() => {
    const q = projectSearch.trim().toLowerCase();
    if (!q) return activeProjects;
    return activeProjects.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
    );
  }, [activeProjects, projectSearch]);

  const filteredReferences = useMemo(() => {
    const active = store.references.filter((r) => !r.archivedAt);
    const q = refSearch.trim().toLowerCase();
    if (!q) return active;
    return active.filter(
      (r) =>
        r.title.toLowerCase().includes(q) ||
        (r.fileName || '').toLowerCase().includes(q) ||
        (r.fileType || '').toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q) ||
        (r.folderLabel || '').toLowerCase().includes(q) ||
        r.creator.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q) ||
        (r.extractedContent || '').toLowerCase().includes(q) ||
        r.tags.some((t) => t.toLowerCase().includes(q))
    );
  }, [store.references, refSearch]);

  // Clear one-shot message-only references when switching conversations to prevent cross-chat leaks
  useEffect(() => {
    setMessageOnlyReferenceIds([]);
  }, [selectedConversationId]);

  // Auto-resize composer textarea cleanly
  useEffect(() => {
    const el = composerInputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
  }, [input]);

  // Scroll to bottom when conversation changes, message count increases, or task starts
  useEffect(() => {
    if (activeConversation && activeConversation.messages.length > 0) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [activeConversation?.id, activeConversation?.messages.length, sending]);

  // Keep conversation anchored smoothly when mobile virtual keyboard resizes viewport
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const onResize = () => {
      if (document.activeElement === composerInputRef.current && activeConversation?.messages.length) {
        window.setTimeout(() => {
          messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
        }, 80);
      }
    };
    vv.addEventListener('resize', onResize);
    return () => vv.removeEventListener('resize', onResize);
  }, [activeConversation?.messages.length]);

  // Close message overflow menu on outside pointerdown or Escape
  useEffect(() => {
    if (!openMenuMsgId) return;
    const closeMenu = () => setOpenMenuMsgId(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeMenu();
    };
    window.addEventListener('pointerdown', closeMenu);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', closeMenu);
      window.removeEventListener('keydown', onKey);
    };
  }, [openMenuMsgId]);

  const showToastNotice = (text: string, duration = 2600) => {
    setSavedNotice(text);
    window.setTimeout(() => setSavedNotice(''), duration);
  };

  const buildWorkspaceContextSummary = (projectIdToUse?: string): string => {
    const parts: string[] = [];
    const proj = projectIdToUse ? store.projects.find((p) => p.id === projectIdToUse) : undefined;

    if (proj) {
      parts.push(
        `LINKED PROJECT: "${proj.title}" (${proj.category}, Status: ${proj.status})\nDescription: ${proj.description || 'None'}`
      );
      const projScripts = store.scripts.filter((s) => s.projectId === proj.id);
      if (projScripts.length > 0) {
        parts.push(
          'PROJECT SCRIPTS:\n' +
            projScripts
              .map(
                (s) =>
                  `- ${s.title} (${s.status} · ${s.videoType}):\n${s.content.slice(0, 1400)}`
              )
              .join('\n')
        );
      }
      const projNotes = store.notes.filter((n) => n.projectId === proj.id);
      if (projNotes.length > 0) {
        parts.push(
          'PROJECT NOTES:\n' +
            projNotes.map((n) => `- ${n.title}: ${n.content.slice(0, 500)}`).join('\n')
        );
      }
      const projScenes = store.storyboardScenes.filter((sc) => sc.projectId === proj.id);
      if (projScenes.length > 0) {
        parts.push(
          'PROJECT STORYBOARD SCENES:\n' +
            projScenes
              .map(
                (sc) =>
                  `- Scene ${sc.sceneNumber}: ${sc.visualDescription}${
                    sc.narration ? ` (VO: "${sc.narration}")` : ''
                  }`
              )
              .join('\n')
        );
      }
      const projThumbnails = store.thumbnailConcepts.filter((t) => t.projectId === proj.id);
      if (projThumbnails.length > 0) {
        parts.push(
          'PROJECT THUMBNAIL CONCEPTS:\n' +
            projThumbnails
              .map(
                (t) =>
                  `- ${t.title}: Overlay="${t.textOverlay}" · Visual=${t.mainVisualConcept}`
              )
              .join('\n')
        );
      }
      const projRefs = store.references.filter((r) => r.projectId === proj.id);
      if (projRefs.length > 0) {
        parts.push(
          'PROJECT REFERENCES:\n' +
            projRefs
              .map(
                (r) =>
                  `- ${r.title} (${r.category}): ${r.description}${
                    r.notes ? `\n  Notes: ${r.notes}` : ''
                  }${
                    r.extractedContent || r.transcript
                      ? `\n  Excerpt: ${(r.extractedContent || r.transcript).slice(0, 600)}`
                      : ''
                  }`
              )
              .join('\n')
        );
      }
    }
    return parts.join('\n\n');
  };

  const handleSelectProject = (projectIdValue: string | undefined) => {
    if (activeConversation) {
      updateConversationMeta(activeConversation.id, {
        projectId: projectIdValue,
        contextType: projectIdValue ? 'Project Context' : 'General Assistant',
      });
    } else {
      setPendingProjectId(projectIdValue);
    }
    setProjectPickerOpen(false);
  };

  const setConversationRefs = (nextIds: string[]) => {
    if (activeConversation) {
      updateConversationMeta(activeConversation.id, { selectedReferenceIds: nextIds });
    } else {
      setPendingReferenceIds(nextIds);
    }
  };

  const handleToggleReference = (refId: string, scopeOverride?: 'message' | 'conversation') => {
    const isMsg = messageOnlyReferenceIds.includes(refId);
    const isConv = effectiveReferenceIds.includes(refId);
    if (isMsg || isConv) {
      if (isMsg) {
        setMessageOnlyReferenceIds((prev) => prev.filter((id) => id !== refId));
      }
      if (isConv) {
        setConversationRefs(effectiveReferenceIds.filter((id) => id !== refId));
      }
      return;
    }
    const targetScope = scopeOverride ?? refPickerScope;
    if (targetScope === 'message') {
      setMessageOnlyReferenceIds((prev) => (prev.includes(refId) ? prev : [...prev, refId]));
    } else {
      setConversationRefs([...effectiveReferenceIds, refId]);
    }
  };

  const handleSwitchReferenceScope = (refId: string, nextScope: 'message' | 'conversation') => {
    if (nextScope === 'message') {
      if (effectiveReferenceIds.includes(refId)) {
        setConversationRefs(effectiveReferenceIds.filter((id) => id !== refId));
      }
      setMessageOnlyReferenceIds((prev) => (prev.includes(refId) ? prev : [...prev, refId]));
    } else {
      setMessageOnlyReferenceIds((prev) => prev.filter((id) => id !== refId));
      if (!effectiveReferenceIds.includes(refId)) {
        setConversationRefs([...effectiveReferenceIds, refId]);
      }
    }
  };

  const handleRemoveAttachedReference = (refId: string) => {
    setMessageOnlyReferenceIds((prev) => prev.filter((id) => id !== refId));
    if (effectiveReferenceIds.includes(refId)) {
      setConversationRefs(effectiveReferenceIds.filter((id) => id !== refId));
    }
  };

  const handleClearReferences = () => {
    setMessageOnlyReferenceIds([]);
    setConversationRefs([]);
  };

  const handleAttachReference = (refId: string, title?: string) => {
    if (!effectiveReferenceIds.includes(refId)) {
      const nextIds = [...effectiveReferenceIds, refId];
      if (activeConversation) {
        updateConversationMeta(activeConversation.id, { selectedReferenceIds: nextIds });
      } else {
        setPendingReferenceIds(nextIds);
      }
      showToastNotice(title ? `Using reference "${title}" in chat.` : 'Reference attached to Ryuichi.');
    } else {
      showToastNotice(title ? `"${title}" is already active in this chat.` : 'Reference already active.');
    }
  };

  const handleStartNewChat = () => {
    const created = createConversation({
      title: 'New Ryuichi Chat',
      agentRole: 'main',
      contextType: pendingProjectId ? 'Project Context' : 'General Assistant',
      projectId: pendingProjectId,
      selectedReferenceIds: pendingReferenceIds,
    });
    setSelectedConversationId(created.id);
    setSavedRefNotices([]);
    setHistoryOpen(false);
    setToolsOpen(false);
    setActiveToolKey(null);
    window.setTimeout(() => composerInputRef.current?.focus(), 60);
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      setAttachment(null);
      showToastNotice('File exceeds the 4 MB attachment limit.');
      e.target.value = '';
      return;
    }

    if (file.type.startsWith('image/')) {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || '');
        const base64 = result.split(',')[1] || '';
        setAttachment({
          name: file.name,
          mimeType: file.type,
          dataBase64: base64,
        });
      };
      reader.readAsDataURL(file);
    } else {
      const reader = new FileReader();
      reader.onload = () => {
        setAttachment({
          name: file.name,
          mimeType: file.type || 'text/plain',
          textContent: String(reader.result || ''),
        });
      };
      reader.readAsText(file);
    }
    e.target.value = '';
  };

  const dispatchPrompt = async (promptText: string, attachedFile?: ChatAttachment | null) => {
    let targetConv = activeConversation;
    const convProjectId = targetConv ? targetConv.projectId : pendingProjectId;
    const convRefIds = targetConv ? targetConv.selectedReferenceIds ?? [] : pendingReferenceIds;
    const convScriptRefIds = targetConv
      ? targetConv.selectedScriptReferenceIds ?? []
      : pendingScriptRefIds;
    const msgRefIdsSnapshot = [...messageOnlyReferenceIds];
    const combinedRefIds = Array.from(new Set([...msgRefIdsSnapshot, ...convRefIds]));

    // Clear one-shot message-only references immediately so subsequent messages do not reuse them
    if (msgRefIdsSnapshot.length > 0) {
      setMessageOnlyReferenceIds([]);
    }

    if (!targetConv) {
      targetConv = createConversation({
        title: promptText.slice(0, 46) || 'New Chat',
        contextType: convProjectId ? 'Project Context' : 'General Assistant',
        projectId: convProjectId,
        selectedReferenceIds: convRefIds,
      });
      if (convScriptRefIds.length > 0) {
        updateConversationMeta(targetConv.id, { selectedScriptReferenceIds: convScriptRefIds });
      }
    }

    const taskId = createId('tsk');
    setActiveAssistantTaskId(taskId);
    setDismissedTaskId(null);
    setLocalSending(true);

    try {
      const result = await sendAssistantMessageTask({
        taskId,
        conversationId: targetConv.id,
        prompt: promptText,
        contextType: convProjectId ? 'Project Context' : targetConv.contextType,
        contextSummary: convProjectId ? buildWorkspaceContextSummary(convProjectId) : undefined,
        projectId: convProjectId,
        selectedReferenceIds: combinedRefIds,
        selectedScriptReferenceIds: convScriptRefIds,
        selectedScriptsPayload: buildSelectedScriptsPayload(store.scripts, store.projects, convScriptRefIds),
        useLearnedStyleProfile: store.settings.scriptStyleProfile?.enabled !== false,
        messageReferenceIds: msgRefIdsSnapshot,
        conversationReferenceIds: convRefIds,
        enableSearchGrounding: searchGrounding,
        thinkingDepth: 'HIGH',
        attachment: attachedFile ?? undefined,
      });

      if (!result.ok && !result.cancelled && result.error) {
        appendConversationMessages(targetConv.id, [
          {
            id: createId('msg'),
            role: 'assistant',
            content: result.error,
            createdAt: new Date().toISOString(),
            isError: true,
          },
        ]);
      }
    } finally {
      setLocalSending(false);
      window.setTimeout(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
      }, 60);
    }
  };

  const handleSend = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = input.trim();
    if ((!trimmed && !attachment) || sending) return;

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      showToastNotice(
        'Internet connection required for Ryuichi AI. Your draft is kept and local projects remain editable offline.'
      );
      return;
    }

    const promptText = trimmed || `Attached ${attachment?.name}`;
    const currentAttachment = attachment;
    setAssistantDraft(draftKey, '');
    setAttachment(null);
    setActiveToolKey(null);
    await dispatchPrompt(promptText, currentAttachment);
  };

  const handleRegenerateForIndex = async (assistantIndex: number) => {
    if (!activeConversation || sending) return;
    let userPrompt = '';
    for (let i = assistantIndex - 1; i >= 0; i -= 1) {
      if (activeConversation.messages[i]?.role === 'user') {
        userPrompt = activeConversation.messages[i].content;
        break;
      }
    }
    if (!userPrompt.trim()) {
      showToastNotice('No previous prompt found to regenerate.');
      return;
    }
    await dispatchPrompt(userPrompt.trim());
  };

  const handleCopyMessage = async (msgId: string, rawContent: string, mode: 'general' | 'script' = 'general') => {
    const ok = await copyAiText(rawContent, { mode });
    if (ok) {
      setCopiedMsgId(msgId);
      window.setTimeout(() => setCopiedMsgId(null), 1800);
    }
  };

  const handleOpenAddToProject = (rawContent: string) => {
    setTargetProjectIdForAdd(effectiveProjectId || activeProjects[0]?.id || '');
    setAddToProjectKind('note');
    setAddToProjectContent(rawContent);
  };

  const handleConfirmAddToProject = () => {
    if (!addToProjectContent) return;
    const chosenProj = activeProjects.find((p) => p.id === targetProjectIdForAdd);
    if (!chosenProj) return;

    if (addToProjectKind === 'script') {
      const cleaned = formatScriptForEditor(addToProjectContent) || addToProjectContent;
      createScript({
        projectId: chosenProj.id,
        title: `${(activeConversation?.title || 'AI Draft').slice(0, 36)}`,
        videoType: 'Long-form Video',
        topic: chosenProj.title,
        targetAudience: 'CuriousPsychty viewers',
        status: 'Draft',
        content: cleaned,
        notes: 'Added from Ryuichi.',
      });
      showToastNotice(`Added script to "${chosenProj.title}".`);
    } else {
      const cleanedNote = formatScriptForEditor(addToProjectContent) || addToProjectContent;
      createNote({
        projectId: chosenProj.id,
        title: `${(activeConversation?.title || 'AI Insight').slice(0, 42)}`,
        content: cleanedNote,
        pinned: false,
      });
      showToastNotice(`Added note to "${chosenProj.title}".`);
    }
    setAddToProjectContent(null);
  };

  const handleCreateNewScriptFromAi = (rawContent: string) => {
    const cleaned = formatScriptForEditor(rawContent) || rawContent;
    const created = createScript({
      projectId: activeConversation?.projectId,
      title: `${(activeConversation?.title || 'AI Draft').slice(0, 36)}`,
      videoType: 'Long-form Video',
      topic: activeConversation?.contextType || 'AI Draft',
      targetAudience: 'CuriousPsychty viewers',
      status: 'Draft',
      content: cleaned,
      notes: 'Created from Ryuichi.',
    });
    setScriptInsertContent(null);
    navigateTo('scripts', { scriptId: created.id });
  };

  const handleAppendToExistingScript = (scriptId: string, rawContent: string) => {
    const targetScript = activeScripts.find((s) => s.id === scriptId);
    if (!targetScript) return;
    const cleaned = formatScriptForEditor(rawContent) || rawContent;
    saveScript(
      targetScript.id,
      { content: targetScript.content },
      { createNewVersion: true, label: 'Pre-AI Insert Snapshot' }
    );
    const merged = targetScript.content.trim()
      ? `${targetScript.content.replace(/\s+$/, '')}\n\n${cleaned}`
      : cleaned;
    saveScript(
      targetScript.id,
      { content: merged },
      { createNewVersion: true, label: 'Inserted from Ryuichi' }
    );
    setScriptInsertContent(null);
    navigateTo('scripts', { scriptId: targetScript.id });
  };

  const handleStarterPromptClick = () => {
    const prompt = STARTER_PROMPTS[starterIdx % STARTER_PROMPTS.length];
    setStarterIdx((prev) => (prev + 1) % STARTER_PROMPTS.length);
    setInput(prompt);
    window.setTimeout(() => composerInputRef.current?.focus(), 40);
  };

  const handleQuickToolClick = (tool: (typeof QUICK_TOOLS)[number]) => {
    setActiveToolKey(tool.key);
    setInput(tool.prompt);
    window.setTimeout(() => {
      const el = composerInputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(tool.prompt.length, tool.prompt.length);
    }, 40);
  };

  const messages = activeConversation?.messages ?? [];
  const mainConversationsCount = store.conversations.filter(
    (c) => (c.agentRole || (c.youtubeVideoId ? 'analytics' : 'main')) === 'main' && c.messages.length > 0
  ).length;

  return (
    <div className="w-full flex-1 h-full min-h-0 flex flex-col overflow-hidden bg-[#050505] relative">
      {/* Subtle monochrome curved background lines matching reference canvas */}
      <svg
        viewBox="0 0 400 320"
        fill="none"
        aria-hidden="true"
        className="pointer-events-none absolute top-0 left-0 w-full h-72 opacity-55 select-none"
      >
        <path
          d="M-30 160 C 90 140, 210 70, 320 -20"
          stroke="rgba(255,255,255,0.06)"
          strokeWidth="1"
        />
        <path
          d="M110 -15 C 185 85, 290 120, 425 90"
          stroke="rgba(255,255,255,0.045)"
          strokeWidth="1"
        />
      </svg>

      {/* Scrollable Conversation Area (ONLY this container scrolls vertically) */}
      <div
        ref={scrollContainerRef}
        className="relative z-10 flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 sm:px-6 pt-3 sm:pt-4 pb-3 space-y-3.5"
      >
        {/* Welcome Block + Starter Prompt + 4 Quick Tools */}
        <div className="space-y-2.5 max-w-3xl mx-auto">
          <div className="flex items-start gap-2.5">
            <div className="w-11 h-11 rounded-full bg-[#111114] border border-white/25 flex items-center justify-center shrink-0 shadow-[0_0_24px_rgba(255,255,255,0.06)]">
              <BrandBrainMark className="w-6 h-6 text-white" />
            </div>

            <div className="flex-1 min-w-0 max-w-[310px] sm:max-w-md rounded-2xl border border-white/14 bg-[#121215]/95 px-4 py-2.5">
              <p className="text-[14px] sm:text-[15px] font-semibold text-white leading-snug">
                Hello! I’m Ryuichi.
              </p>
              <p className="text-[12px] sm:text-[13px] text-zinc-300 mt-1 leading-snug">
                Ask me anything, or choose a tool below to get started.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleStarterPromptClick}
            className="w-full max-w-[295px] sm:max-w-sm min-h-[38px] rounded-full border border-white/14 bg-[#121215]/90 hover:border-white/30 px-3.5 py-2 flex items-center gap-2 text-left transition-colors"
          >
            <Sparkles className="w-4 h-4 text-white shrink-0" />
            <span className="text-xs sm:text-[13px] text-zinc-300 truncate">Try asking...</span>
          </button>

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5">
            {QUICK_TOOLS.map((tool) => {
              const Icon = tool.icon;
              const active = activeToolKey === tool.key;
              return (
                <button
                  key={tool.key}
                  type="button"
                  onClick={() => handleQuickToolClick(tool)}
                  className={`min-h-[36px] px-2.5 sm:px-3 py-1.5 rounded-full border text-[11px] sm:text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                    active
                      ? 'border-white/45 bg-white/12 text-white'
                      : 'border-white/14 bg-[#121215]/90 hover:border-white/30 text-zinc-100'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 text-zinc-200 shrink-0" />
                  <span>{tool.label}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setScriptRefsDrawerOpen(true)}
              className={`min-h-[36px] px-2.5 sm:px-3 py-1.5 rounded-full border text-[11px] sm:text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                selectedScriptRefs.length > 0
                  ? 'border-white/45 bg-white/12 text-white'
                  : 'border-white/14 bg-[#121215]/90 hover:border-white/30 text-zinc-100'
              }`}
              title="Select personal script references & learned storytelling voice for this chat"
            >
              <FileText className="w-3.5 h-3.5 text-zinc-200 shrink-0" />
              <span>
                Script Refs{selectedScriptRefs.length > 0 ? ` (${selectedScriptRefs.length})` : ''}
              </span>
            </button>
          </div>
        </div>

        {/* Context & System Alerts (shown only when relevant) */}
        <div className="max-w-3xl mx-auto space-y-2">
          {!apiStatus.geminiConfigured && (
            <div className="px-3.5 py-2 rounded-xl border border-amber-500/35 bg-amber-500/10 text-xs text-amber-200">
              Gemini API is not configured on the server. Add GEMINI_API_KEY in Settings &gt; Secrets.
            </div>
          )}

          {savedNotice && (
            <div className="px-3.5 py-2 rounded-xl border border-white/20 bg-white/10 text-xs text-white">
              {savedNotice}
            </div>
          )}

          {(linkedProject || selectedRefs.length > 0 || selectedScriptRefs.length > 0) && (
            <div className="flex flex-wrap items-center gap-1.5">
              {linkedProject && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-white/25 bg-[#121215] text-[11px] text-white">
                  <FolderKanban className="w-3 h-3 text-zinc-300" />
                  <span className="max-w-[160px] truncate">Project: {linkedProject.title}</span>
                  <button
                    type="button"
                    onClick={() => handleSelectProject(undefined)}
                    aria-label="Unlink project"
                    className="text-zinc-400 hover:text-white"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              )}
              {selectedRefs.map((ref) => (
                <span
                  key={ref.id}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-white/15 bg-[#121215] text-[11px] text-zinc-200"
                >
                  <BookOpen className="w-3 h-3 text-zinc-400" />
                  <span className="max-w-[140px] truncate">{ref.title}</span>
                  <button
                    type="button"
                    onClick={() => handleToggleReference(ref.id)}
                    aria-label={`Remove ${ref.title}`}
                    className="text-zinc-400 hover:text-white"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
              {selectedScriptRefs.map((script) => (
                <span
                  key={script.id}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-white/25 bg-[#16161b] text-[11px] text-zinc-100"
                >
                  <FileText className="w-3 h-3 text-zinc-300" />
                  <span className="max-w-[150px] truncate">Script: {script.title}</span>
                  <button
                    type="button"
                    onClick={() =>
                      handleChangeScriptRefIds(effectiveScriptRefIds.filter((id) => id !== script.id))
                    }
                    aria-label={`Remove script reference ${script.title}`}
                    className="text-zinc-400 hover:text-white"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          )}

          {pendingGovernanceApprovals.length > 0 && (
            <div className="space-y-2">
              {pendingGovernanceApprovals.slice(0, 3).map((apr) => (
                <div
                  key={apr.id}
                  className="rounded-2xl border border-amber-400/35 bg-[#121215] p-3.5 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <ShieldCheck className="w-4 h-4 text-amber-300 shrink-0" />
                      <p className="text-xs font-semibold text-white truncate">{apr.title}</p>
                    </div>
                    <span className="text-[10px] font-mono text-amber-200 uppercase shrink-0">
                      CEO Approval
                    </span>
                  </div>
                  <p className="text-xs text-zinc-300 leading-relaxed">{apr.summary}</p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={decidingId === apr.id}
                      onClick={async () => {
                        setDecidingId(apr.id);
                        const out = await decideApproval(apr.id, 'approved');
                        setDecidingId(null);
                        showToastNotice(
                          out.ok ? out.resultSummary || 'Action approved.' : out.error || 'Failed to approve.',
                          3000
                        );
                      }}
                      className="min-h-[34px] px-3.5 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200 disabled:opacity-50"
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      disabled={decidingId === apr.id}
                      onClick={async () => {
                        setDecidingId(apr.id);
                        const out = await decideApproval(apr.id, 'rejected');
                        setDecidingId(null);
                        showToastNotice(
                          out.ok ? 'Action rejected — unchanged.' : out.error || 'Failed to reject.',
                          3000
                        );
                      }}
                      className="min-h-[34px] px-3.5 rounded-full border border-white/15 text-xs text-zinc-200 hover:border-white/35 disabled:opacity-50"
                    >
                      Reject
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Active Conversation Messages */}
        <div className="max-w-3xl mx-auto space-y-3.5">
          {messages.map((msg, idx) => {
            if (msg.role === 'user') {
              return (
                <div key={msg.id} className="flex items-start justify-end gap-2.5">
                  <div className="max-w-[78%] sm:max-w-[72%] rounded-2xl border border-white/12 bg-[#1A1A1E] px-4 py-2.5 text-[13.5px] sm:text-sm text-white leading-relaxed whitespace-pre-wrap break-words">
                    {msg.attachmentName && (
                      <div className="text-[11px] font-mono text-zinc-400 mb-1.5 pb-1 border-b border-white/10">
                        Attachment: {msg.attachmentName}
                      </div>
                    )}
                    {msg.content}
                  </div>
                  <div className="w-9 h-9 rounded-full bg-[#1C1C20] border border-white/20 flex items-center justify-center shrink-0 mt-0.5">
                    <User className="w-4 h-4 text-white" />
                  </div>
                </div>
              );
            }

            const isMenuOpen = openMenuMsgId === msg.id;
            const hasContent = msg.content.trim().length > 0;

            return (
              <div key={msg.id} className="flex items-start gap-2.5">
                <div className="w-9 h-9 rounded-full bg-[#111114] border border-white/25 flex items-center justify-center shrink-0 mt-0.5">
                  <BrandBrainMark className="w-5 h-5 text-white" />
                </div>

                <div
                  className={`flex-1 min-w-0 rounded-2xl p-3.5 sm:p-4 relative ${
                    msg.isError
                      ? 'bg-red-950/35 border border-red-500/40 text-red-200'
                      : 'bg-[#121215]/95 border border-white/14 text-zinc-100'
                  }`}
                >
                  {/* Top-Right Overflow Menu Trigger */}
                  {!msg.isError && hasContent && (
                    <div
                      className="float-right ml-2 -mr-1 -mt-1 relative z-20"
                      onPointerDown={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => setOpenMenuMsgId(isMenuOpen ? null : msg.id)}
                        aria-label="Message actions"
                        aria-expanded={isMenuOpen}
                        className="w-8 h-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
                      >
                        <MoreVertical className="w-4 h-4" />
                      </button>

                      {isMenuOpen && (
                        <div className="absolute right-0 top-9 w-48 rounded-xl border border-white/15 bg-[#101014] shadow-2xl py-1 z-30">
                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenuMsgId(null);
                              void handleCopyMessage(msg.id, msg.content, 'general');
                            }}
                            className="w-full px-3 py-2 text-left text-xs text-zinc-200 hover:bg-white/10 hover:text-white flex items-center gap-2"
                          >
                            <Copy className="w-3.5 h-3.5 text-zinc-400" />
                            <span>Copy Clean Text</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenuMsgId(null);
                              void handleCopyMessage(msg.id, msg.content, 'script');
                            }}
                            className="w-full px-3 py-2 text-left text-xs text-zinc-200 hover:bg-white/10 hover:text-white flex items-center gap-2"
                          >
                            <FileText className="w-3.5 h-3.5 text-zinc-400" />
                            <span>Copy as Script</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenuMsgId(null);
                              setScriptInsertContent(msg.content);
                            }}
                            className="w-full px-3 py-2 text-left text-xs text-zinc-200 hover:bg-white/10 hover:text-white flex items-center gap-2"
                          >
                            <FileText className="w-3.5 h-3.5 text-zinc-400" />
                            <span>Insert to Script</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenuMsgId(null);
                              createNote({
                                projectId: activeConversation?.projectId,
                                title: activeConversation?.title || 'Ryuichi Note',
                                content: formatScriptForEditor(msg.content) || msg.content,
                                pinned: false,
                              });
                              showToastNotice('Saved response to Notes.');
                            }}
                            className="w-full px-3 py-2 text-left text-xs text-zinc-200 hover:bg-white/10 hover:text-white flex items-center gap-2"
                          >
                            <StickyNote className="w-3.5 h-3.5 text-zinc-400" />
                            <span>Save to Notes</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenuMsgId(null);
                              setTextImportPrefill({
                                title: `Research: ${(activeConversation?.title || 'Ryuichi Summary').slice(0, 40)}`,
                                content: msg.content,
                                description: msg.content.slice(0, 180).replace(/\s+/g, ' '),
                              });
                              setTextImportOpen(true);
                            }}
                            className="w-full px-3 py-2 text-left text-xs text-zinc-200 hover:bg-white/10 hover:text-white flex items-center gap-2"
                          >
                            <BookOpen className="w-3.5 h-3.5 text-zinc-400" />
                            <span>Add to Library</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenuMsgId(null);
                              void handleRegenerateForIndex(idx);
                            }}
                            className="w-full px-3 py-2 text-left text-xs text-zinc-200 hover:bg-white/10 hover:text-white flex items-center gap-2 border-t border-white/10"
                          >
                            <RefreshCw className="w-3.5 h-3.5 text-zinc-400" />
                            <span>Regenerate</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {msg.isError ? (
                    <div className="text-sm whitespace-pre-wrap break-words">{msg.content}</div>
                  ) : (
                    <AiMarkdownRenderer
                      content={msg.content}
                      variant="assistant"
                      copyMode="general"
                      streaming={sending && idx === messages.length - 1}
                    />
                  )}

                  {msg.sources && msg.sources.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {msg.sources.map((src) =>
                        isSafeHttpUrl(src.uri) ? (
                          <a
                            key={src.uri}
                            href={src.uri}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-[11px] text-zinc-300 hover:text-white border border-white/12 bg-[#0B0B0D] rounded-full px-2.5 py-1 inline-flex items-center gap-1"
                          >
                            <ExternalLink className="w-3 h-3 shrink-0" />
                            <span className="truncate max-w-[180px]">{src.title}</span>
                          </a>
                        ) : null
                      )}
                    </div>
                  )}

                  {(() => {
                    const cardList: ChatReferenceCard[] =
                      msg.referenceCards && msg.referenceCards.length > 0
                        ? msg.referenceCards
                        : (msg.referencedIds ?? [])
                            .map((rid) => store.references.find((r) => r.id === rid && !r.archivedAt))
                            .filter((r): r is NonNullable<typeof r> => Boolean(r))
                            .map((r) => ({
                              id: r.id,
                              title: r.title,
                              category: r.category,
                              folderLabel: r.folderLabel,
                              snippet: (r.description || r.extractedContent || '').slice(0, 140),
                              projectId: r.projectId,
                              relation: 'used' as const,
                            }));
                    if (cardList.length === 0) return null;
                    return (
                      <div className="mt-3 pt-2.5 border-t border-white/[0.08] space-y-2">
                        <p className="text-[11px] font-mono text-zinc-400">
                          Reference Library ({cardList.length})
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {cardList.map((card) => {
                            const isActiveRef = effectiveReferenceIds.includes(card.id);
                            return (
                              <div
                                key={`${msg.id}_${card.id}`}
                                className="rounded-xl border border-white/12 bg-[#08080A] p-2.5 space-y-1.5"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <button
                                    type="button"
                                    onClick={() => navigateTo('references', { referenceId: card.id })}
                                    className="text-left min-w-0 flex-1 group"
                                  >
                                    <p className="text-xs font-medium text-white truncate group-hover:underline">
                                      {card.title}
                                    </p>
                                    <p className="text-[10px] text-zinc-400 truncate mt-0.5">
                                      {card.folderLabel || card.category} ·{' '}
                                      {card.relation === 'used'
                                        ? 'Used Reference'
                                        : card.relation === 'created'
                                        ? 'Saved'
                                        : 'Found in Library'}
                                    </p>
                                  </button>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => navigateTo('references', { referenceId: card.id })}
                                    className="min-h-[28px] px-2.5 rounded-full border border-white/15 text-[10px] text-zinc-200 hover:bg-white/10 inline-flex items-center gap-1"
                                  >
                                    <span>Open Reference</span>
                                    <ArrowUpRight className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleAttachReference(card.id, card.title)}
                                    className={`min-h-[28px] px-2.5 rounded-full text-[10px] font-medium inline-flex items-center gap-1 ${
                                      isActiveRef
                                        ? 'bg-white text-black'
                                        : 'border border-white/15 text-zinc-200 hover:border-white/35'
                                    }`}
                                  >
                                    <span>{isActiveRef ? 'Active' : 'Use Reference'}</span>
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}

                  {/* Footer Action Bar inside Assistant Card matching screenshot */}
                  {!msg.isError && hasContent && (
                    <div className="mt-3.5 pt-2.5 border-t border-white/[0.08] flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleCopyMessage(msg.id, msg.content, 'general')}
                        className="min-h-[30px] px-2.5 py-1 rounded-full border border-white/14 bg-[#0B0B0E] hover:border-white/30 text-[11px] font-medium text-zinc-200 hover:text-white inline-flex items-center gap-1 transition-colors"
                      >
                        {copiedMsgId === msg.id ? (
                          <Check className="w-3 h-3 text-emerald-400" />
                        ) : (
                          <Copy className="w-3 h-3 text-zinc-300" />
                        )}
                        <span>{copiedMsgId === msg.id ? 'Copied' : 'Copy'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setScriptInsertContent(msg.content)}
                        className="min-h-[30px] px-2.5 py-1 rounded-full border border-white/14 bg-[#0B0B0E] hover:border-white/30 text-[11px] font-medium text-zinc-200 hover:text-white inline-flex items-center gap-1 transition-colors"
                      >
                        <FileText className="w-3 h-3 text-zinc-300" />
                        <span>Insert to Script</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleOpenAddToProject(msg.content)}
                        className="min-h-[30px] px-2.5 py-1 rounded-full border border-white/14 bg-[#0B0B0E] hover:border-white/30 text-[11px] font-medium text-zinc-200 hover:text-white inline-flex items-center gap-1 transition-colors"
                      >
                        <Plus className="w-3 h-3 text-zinc-300" />
                        <span>Add to Project</span>
                      </button>

                      <button
                        type="button"
                        disabled={sending}
                        onClick={() => void handleRegenerateForIndex(idx)}
                        className="min-h-[30px] px-2.5 py-1 rounded-full border border-white/14 bg-[#0B0B0E] hover:border-white/30 text-[11px] font-medium text-zinc-200 hover:text-white inline-flex items-center gap-1 transition-colors disabled:opacity-40"
                      >
                        <RefreshCw className="w-3 h-3 text-zinc-300" />
                        <span>Regenerate</span>
                      </button>

                      {msg.processingMode && (
                        <span
                          title={
                            msg.processingMode === 'task' && msg.taskComplexity
                              ? `Work Mode (${msg.taskComplexity})`
                              : msg.processingMode === 'task'
                                ? 'Work Mode'
                                : 'Fast Mode'
                          }
                          className="ml-auto text-[10px] font-mono tracking-wide text-zinc-400 border border-white/12 bg-[#08080A] px-2 py-0.5 rounded"
                        >
                          {msg.processingMode === 'task' ? 'Work Mode' : 'Fast Mode'}
                        </span>
                      )}
                    </div>
                  )}

                  {!msg.isError && msg.referenceNotice && (
                    <p className="mt-2 text-[10px] font-mono text-zinc-400 border-l-2 border-white/20 pl-2">
                      {msg.referenceNotice}
                    </p>
                  )}
                </div>
              </div>
            );
          })}

          {activeConvRuns.length > 0 && !sending && (
            <div className="rounded-2xl border border-white/12 bg-[#101013] p-3 space-y-2 ml-0 sm:ml-11">
              <p className="text-[11px] font-mono text-zinc-400">
                Delegated Ecosystem Actions ({activeConvRuns[0].steps.length})
              </p>
              <div className="flex flex-wrap gap-1.5">
                {activeConvRuns[0].steps.map((step) => {
                  const target = STEP_MODULE_TARGET[step.toolName];
                  return (
                    <div
                      key={step.id}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-white/12 bg-[#070709] text-[11px] text-zinc-200"
                    >
                      <span className="font-mono text-white">
                        {STEP_ROLE_LABEL[step.assignedAi]}
                      </span>
                      <span className="text-zinc-500">· {step.status}</span>
                      {target && step.status === 'Completed' && (
                        <button
                          type="button"
                          onClick={() =>
                            navigateTo(
                              target.section,
                              target.section === 'thumbnails' && step.targetId
                                ? { thumbnailId: step.targetId }
                                : target.section === 'scripts' && step.targetId
                                ? { scriptId: step.targetId }
                                : target.section === 'projects' && step.projectId
                                ? { projectId: step.projectId }
                                : undefined
                            )
                          }
                          className="text-white hover:underline inline-flex items-center gap-0.5 ml-1"
                        >
                          <span>{target.label}</span>
                          <ArrowUpRight className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Confirmation-Gated Reference Save Previews */}
          {pendingReferenceApprovals.map((apr) => {
            const p = apr.payload || {};
            const previewTitle = typeof p.title === 'string' ? p.title : apr.title;
            const previewCat =
              typeof p.folderLabel === 'string' && p.folderLabel
                ? p.folderLabel
                : typeof p.category === 'string'
                ? p.category
                : 'Note';
            const previewContent = typeof p.content === 'string' ? p.content : apr.summary;
            return (
              <div
                key={apr.id}
                className="ml-0 sm:ml-11 rounded-2xl border border-white/25 bg-[#121215] p-3.5 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <BookOpen className="w-4 h-4 text-white shrink-0" />
                    <p className="text-xs font-semibold text-white">Your reference is ready to be saved.</p>
                  </div>
                  <span className="text-[10px] font-mono text-zinc-400 shrink-0">{previewCat}</span>
                </div>
                <div className="rounded-xl border border-white/10 bg-[#08080A] p-2.5 space-y-1">
                  <p className="text-xs font-medium text-white">Reference: {previewTitle}</p>
                  <p className="text-[11px] text-zinc-400 line-clamp-3 whitespace-pre-wrap">
                    {previewContent}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={decidingId === apr.id}
                    onClick={async () => {
                      setDecidingId(apr.id);
                      const out = await decideApproval(apr.id, 'approved');
                      setDecidingId(null);
                      if (out.ok && out.createdEntityId) {
                        setSavedRefNotices((prev) => [
                          {
                            id: out.createdEntityId!,
                            title: out.createdItem?.title || previewTitle,
                            category: out.createdItem?.category || 'Research Documents',
                            folderLabel: out.createdItem?.folderLabel || previewCat,
                          },
                          ...prev,
                        ]);
                        showToastNotice('Reference successfully added to your Library.', 3000);
                      } else {
                        showToastNotice(
                          out.ok ? out.resultSummary || 'Reference saved.' : out.error || 'Failed to save reference.',
                          3200
                        );
                      }
                    }}
                    className="min-h-[36px] px-4 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200 disabled:opacity-50"
                  >
                    {decidingId === apr.id ? 'Saving...' : 'Confirm Save'}
                  </button>
                  <button
                    type="button"
                    disabled={decidingId === apr.id}
                    onClick={async () => {
                      setDecidingId(apr.id);
                      const out = await decideApproval(apr.id, 'rejected');
                      setDecidingId(null);
                      showToastNotice(
                        out.ok ? 'Save cancelled — no reference was created.' : out.error || 'Failed to cancel.',
                        2800
                      );
                    }}
                    className="min-h-[36px] px-4 rounded-full border border-white/15 text-xs text-zinc-200 hover:border-white/35 disabled:opacity-50"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            );
          })}

          {savedRefNotices.map((savedRef) => (
            <div
              key={savedRef.id}
              className="ml-0 sm:ml-11 rounded-2xl border border-white/20 bg-[#101014] p-3.5 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-white">
                  Reference successfully added to your Library.
                </p>
                <button
                  type="button"
                  onClick={() => setSavedRefNotices((prev) => prev.filter((x) => x.id !== savedRef.id))}
                  aria-label="Dismiss saved reference card"
                  className="text-zinc-500 hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="rounded-xl border border-white/12 bg-[#070709] p-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-white truncate">{savedRef.title}</p>
                  <p className="text-[10px] text-zinc-400">{savedRef.folderLabel || savedRef.category}</p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => navigateTo('references', { referenceId: savedRef.id })}
                    className="min-h-[30px] px-3 rounded-full bg-white text-black text-[11px] font-semibold inline-flex items-center gap-1"
                  >
                    <span>Open Reference</span>
                    <ArrowUpRight className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAttachReference(savedRef.id, savedRef.title)}
                    className="min-h-[30px] px-3 rounded-full border border-white/15 text-[11px] text-zinc-200 hover:border-white/35"
                  >
                    Use Reference
                  </button>
                </div>
              </div>
            </div>
          ))}

          {(sending ||
            (trackedTask &&
              (trackedTask.status === 'failed' || trackedTask.status === 'cancelled') &&
              trackedTask.id !== dismissedTaskId)) && (
            <div className="max-w-md ml-0 sm:ml-11">
              <AiLiveProgress
                task={trackedTask}
                isLoading={sending}
                defaultMode="chat"
                agentName="Ryuichi"
                fallbackLabel="Thinking..."
                cancelling={Boolean(trackedTask && cancellingTaskIds[trackedTask.id])}
                onCancel={trackedTask ? () => void cancelTask(trackedTask.id) : undefined}
                onDismiss={trackedTask ? () => setDismissedTaskId(trackedTask.id) : undefined}
                onOpenArtifact={(artifact) => {
                  if (artifact.kind === 'script') {
                    navigateTo('scripts', artifact.id ? { scriptId: artifact.id } : undefined);
                  } else if (artifact.kind === 'thumbnail') {
                    navigateTo('thumbnails', artifact.id ? { thumbnailId: artifact.id } : undefined);
                  } else if (artifact.kind === 'storyboard') {
                    navigateTo('storyboards');
                  } else if (artifact.kind === 'reference') {
                    navigateTo('references', artifact.id ? { referenceId: artifact.id } : undefined);
                  } else if (artifact.kind === 'analytics') {
                    navigateTo('analytics');
                  }
                }}
              />
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>
      </div>

      {/* Fixed Bottom Rounded Composer Bar */}
      <form
        onSubmit={handleSend}
        className="relative z-20 shrink-0 border-t border-white/[0.06] bg-[#050505] px-3 sm:px-6 pt-2 pb-2.5"
      >
        <div className="max-w-3xl mx-auto space-y-2">
          {attachment && (
            <div className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-full border border-white/15 bg-[#121215] text-xs text-zinc-200">
              <span className="truncate">Attached: {attachment.name}</span>
              <button
                type="button"
                onClick={() => setAttachment(null)}
                aria-label="Remove attachment"
                className="text-zinc-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {allAttachedRefs.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 px-1">
              {allAttachedRefs.map(({ ref, scope }) => {
                const displayName = ref.fileName || ref.title;
                const typeLabel = (ref.fileType || ref.category || '').split('/').pop();
                return (
                  <div
                    key={ref.id}
                    className="inline-flex items-center gap-1.5 max-w-full rounded-lg border border-white/15 bg-[#121215] px-2 py-1 text-[11px] text-zinc-200"
                  >
                    <BookOpen className="w-3 h-3 text-zinc-400 shrink-0" />
                    <span className="truncate max-w-[140px] sm:max-w-[180px]" title={displayName}>
                      {displayName}
                    </span>
                    {typeLabel && (
                      <span className="hidden sm:inline text-[10px] text-zinc-500 font-mono truncate max-w-[64px]">
                        {typeLabel}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        handleSwitchReferenceScope(
                          ref.id,
                          scope === 'message' ? 'conversation' : 'message'
                        )
                      }
                      title={
                        scope === 'message'
                          ? 'Message-only (click to keep for whole conversation)'
                          : 'Whole conversation (click to switch to message-only)'
                      }
                      className={`px-1.5 py-0.5 rounded text-[9px] font-mono uppercase tracking-wider border transition-colors shrink-0 ${
                        scope === 'conversation'
                          ? 'border-white/40 bg-white/10 text-white'
                          : 'border-white/15 bg-[#050505] text-zinc-300 hover:text-white'
                      }`}
                    >
                      {scope === 'message' ? 'Once' : 'Chat'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveAttachedReference(ref.id)}
                      aria-label={`Remove reference ${ref.title}`}
                      className="text-zinc-400 hover:text-white shrink-0"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
              <button
                type="button"
                onClick={handleClearReferences}
                className="px-2 py-1 rounded-lg border border-white/12 text-[10px] font-mono text-zinc-400 hover:text-white hover:border-white/30 transition-colors"
              >
                Remove all
              </button>
            </div>
          )}

          <div className="rounded-[26px] border border-white/18 bg-[#121215] focus-within:border-white/40 px-1.5 py-1.5 flex items-end gap-1 shadow-[0_8px_30px_rgba(0,0,0,0.6)]">
            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,.md,.json,.csv,.srt,image/png,image/jpeg,image/webp"
              onChange={handleFileSelect}
              className="hidden"
            />

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              aria-label="Attach file"
              title="Attach image or document"
              className="w-10 h-10 rounded-full text-zinc-300 hover:text-white hover:bg-white/10 flex items-center justify-center shrink-0 transition-colors"
            >
              <Paperclip className="w-4 h-4" />
            </button>

            <textarea
              ref={composerInputRef}
              rows={1}
              value={input}
              enterKeyHint={isMobileKeyboardDevice() ? 'enter' : 'send'}
              onChange={(e) => {
                setInput(e.target.value);
                autoResizeTextarea(e.currentTarget, 176);
              }}
              onKeyDown={(e) => {
                if (shouldSubmitChatOnKeyDown(e)) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder="Type your message..."
              className="flex-1 min-w-0 bg-transparent text-sm text-white placeholder:text-zinc-500 focus:outline-none resize-none max-h-44 overflow-y-auto py-2 px-1 leading-snug"
            />

            <span className="w-px h-6 bg-white/15 self-center mx-0.5 shrink-0" aria-hidden="true" />

            <button
              type="button"
              onClick={() => setRefsDrawerOpen(true)}
              aria-label="Choose References"
              title={
                allAttachedRefs.length > 0
                  ? `${allAttachedRefs.length} reference(s) attached`
                  : 'Attach references selectively'
              }
              className="relative w-10 h-10 rounded-full text-zinc-300 hover:text-white hover:bg-white/10 flex items-center justify-center shrink-0 transition-colors"
            >
              <BookOpen className="w-4 h-4" />
              {allAttachedRefs.length > 0 && (
                <span className="absolute top-1.5 right-1.5 min-w-[14px] h-3.5 px-1 rounded-full bg-white text-black text-[9px] font-bold flex items-center justify-center leading-none">
                  {allAttachedRefs.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setToolsOpen(true)}
              aria-label="Chat controls, history, and project linking"
              title="Chat History, Link Project, Web Search & Controls"
              className="relative w-10 h-10 rounded-full text-zinc-300 hover:text-white hover:bg-white/10 flex items-center justify-center shrink-0 transition-colors"
            >
              <SlidersHorizontal className="w-4 h-4" />
              {(linkedProject || pendingApprovals.length > 0) && (
                <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-white ring-2 ring-[#121215]" />
              )}
            </button>

            <button
              type="submit"
              disabled={sending || (!input.trim() && !attachment)}
              aria-label="Send message"
              className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ml-0.5 transition-colors ${
                input.trim() || attachment
                  ? 'bg-white text-black hover:bg-zinc-200'
                  : 'bg-white/15 text-zinc-500 cursor-not-allowed'
              }`}
            >
              <Send className="w-4 h-4" />
            </button>
          </div>
        </div>
      </form>

      {/* AI Tools & Chat Controls Modal */}
      <StudioModal
        open={toolsOpen}
        onClose={() => setToolsOpen(false)}
        title="AI Chat Controls"
        subtitle={activeConversation ? activeConversation.title : 'New Conversation'}
        maxWidth="max-w-md"
      >
        <div className="space-y-2.5">
          <button
            type="button"
            onClick={handleStartNewChat}
            className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-white/15 bg-[#070709] hover:border-white/35 text-left flex items-center justify-between gap-2 transition-colors"
          >
            <div className="flex items-center gap-2.5">
              <Plus className="w-4 h-4 text-white" />
              <span className="text-xs sm:text-sm font-medium text-white">New Conversation</span>
            </div>
            <span className="text-[11px] text-zinc-400">Start fresh</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setToolsOpen(false);
              setHistoryOpen(true);
            }}
            className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-white/15 bg-[#070709] hover:border-white/35 text-left flex items-center justify-between gap-2 transition-colors"
          >
            <div className="flex items-center gap-2.5">
              <History className="w-4 h-4 text-zinc-200" />
              <span className="text-xs sm:text-sm font-medium text-white">Chat History</span>
            </div>
            <span className="text-[11px] text-zinc-400">{mainConversationsCount} saved</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setToolsOpen(false);
              setProjectPickerOpen(true);
            }}
            className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-white/15 bg-[#070709] hover:border-white/35 text-left flex items-center justify-between gap-2 transition-colors"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Link2 className="w-4 h-4 text-zinc-200 shrink-0" />
              <span className="text-xs sm:text-sm font-medium text-white">Link Project</span>
            </div>
            <span className="text-[11px] text-zinc-400 truncate max-w-[140px]">
              {linkedProject ? linkedProject.title : 'None'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setToolsOpen(false);
              setRefsDrawerOpen(true);
            }}
            className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-white/15 bg-[#070709] hover:border-white/35 text-left flex items-center justify-between gap-2 transition-colors"
          >
            <div className="flex items-center gap-2.5">
              <Search className="w-4 h-4 text-zinc-200" />
              <span className="text-xs sm:text-sm font-medium text-white">Search in Library</span>
            </div>
            <span className="text-[11px] text-zinc-400">
              {allAttachedRefs.length > 0 ? `${allAttachedRefs.length} attached` : 'None attached'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setToolsOpen(false);
              setTextImportPrefill({ title: '', content: '', description: '' });
              setTextImportOpen(true);
            }}
            className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-white/15 bg-[#070709] hover:border-white/35 text-left flex items-center justify-between gap-2 transition-colors"
          >
            <div className="flex items-center gap-2.5">
              <FileText className="w-4 h-4 text-zinc-200" />
              <span className="text-xs sm:text-sm font-medium text-white">Import from Text</span>
            </div>
            <span className="text-[11px] text-zinc-400">Paste notes to Library</span>
          </button>

          <button
            type="button"
            onClick={() => setSearchGrounding((prev) => !prev)}
            className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-white/15 bg-[#070709] hover:border-white/35 text-left flex items-center justify-between gap-2 transition-colors"
          >
            <div className="flex items-center gap-2.5">
              <Globe className="w-4 h-4 text-zinc-200" />
              <span className="text-xs sm:text-sm font-medium text-white">Google Search Grounding</span>
            </div>
            <span
              className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium ${
                searchGrounding ? 'bg-white text-black' : 'bg-white/10 text-zinc-400'
              }`}
            >
              {searchGrounding ? 'On' : 'Off'}
            </span>
          </button>

          {activeConversation && (
            <div className="grid grid-cols-2 gap-2 pt-1.5 border-t border-white/10">
              <button
                type="button"
                onClick={() => {
                  setEditingChatId(activeConversation.id);
                  setEditingChatTitle(activeConversation.title);
                  setToolsOpen(false);
                  setHistoryOpen(true);
                }}
                className="min-h-[40px] px-3 rounded-xl border border-white/15 bg-[#070709] hover:border-white/35 text-xs text-zinc-200 inline-flex items-center justify-center gap-1.5"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Rename Chat</span>
              </button>
              <button
                type="button"
                disabled={messages.length === 0}
                onClick={() => {
                  setToolsOpen(false);
                  setClearConfirmOpen(true);
                }}
                className="min-h-[40px] px-3 rounded-xl border border-white/15 bg-[#070709] hover:border-red-400/50 text-xs text-zinc-200 hover:text-red-300 disabled:opacity-40 inline-flex items-center justify-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear Messages</span>
              </button>
            </div>
          )}
        </div>
      </StudioModal>

      {/* Insert to Script Modal */}
      <StudioModal
        open={Boolean(scriptInsertContent)}
        onClose={() => setScriptInsertContent(null)}
        title="Insert into Script Lab"
        subtitle="Markdown symbols and code clutter are automatically removed before inserting."
        maxWidth="max-w-md"
      >
        {scriptInsertContent && (
          <div className="space-y-3">
            <button
              type="button"
              onClick={() => handleCreateNewScriptFromAi(scriptInsertContent)}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-full bg-white text-black text-xs sm:text-sm font-semibold hover:bg-zinc-200 inline-flex items-center justify-center gap-2"
            >
              <Plus className="w-4 h-4" />
              <span>Create New Script Draft</span>
            </button>

            {activeScripts.length > 0 && (
              <div className="space-y-1.5 pt-2 border-t border-white/10">
                <p className="text-xs font-medium text-zinc-400">Or append to an existing script:</p>
                <div className="max-h-56 overflow-y-auto space-y-1.5 pr-0.5">
                  {activeScripts.map((scr) => {
                    const isCurrent = scr.id === selectedScriptId;
                    return (
                      <button
                        key={scr.id}
                        type="button"
                        onClick={() => handleAppendToExistingScript(scr.id, scriptInsertContent)}
                        className={`w-full p-3 rounded-xl border text-left transition-colors ${
                          isCurrent
                            ? 'border-white/40 bg-white/[0.06]'
                            : 'border-white/12 bg-[#070709] hover:border-white/30'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-white truncate">{scr.title}</span>
                          <span className="text-[10px] text-zinc-400 shrink-0">{scr.status}</span>
                        </div>
                        <p className="text-[11px] text-zinc-400 mt-0.5 truncate">
                          {scr.videoType} · Updated {formatRelativeDate(scr.updatedAt)}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </StudioModal>

      {/* Add to Project Modal */}
      <StudioModal
        open={Boolean(addToProjectContent)}
        onClose={() => setAddToProjectContent(null)}
        title="Add to Project"
        subtitle="Save this cleaned response directly inside a project workspace."
        maxWidth="max-w-md"
      >
        {addToProjectContent && (
          <div className="space-y-3">
            {activeProjects.length === 0 ? (
              <div className="text-center py-4 space-y-3">
                <p className="text-xs text-zinc-400">No projects exist yet.</p>
                <button
                  type="button"
                  onClick={() => {
                    setAddToProjectContent(null);
                    navigateTo('projects', { openCreateModal: true });
                  }}
                  className="min-h-[40px] px-4 rounded-full bg-white text-black text-xs font-semibold"
                >
                  Create a Project
                </button>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setAddToProjectKind('note')}
                    className={`min-h-[40px] rounded-xl border text-xs font-medium inline-flex items-center justify-center gap-1.5 ${
                      addToProjectKind === 'note'
                        ? 'border-white bg-white text-black'
                        : 'border-white/15 bg-[#070709] text-zinc-300'
                    }`}
                  >
                    <StickyNote className="w-3.5 h-3.5" />
                    <span>Save as Note</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setAddToProjectKind('script')}
                    className={`min-h-[40px] rounded-xl border text-xs font-medium inline-flex items-center justify-center gap-1.5 ${
                      addToProjectKind === 'script'
                        ? 'border-white bg-white text-black'
                        : 'border-white/15 bg-[#070709] text-zinc-300'
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>Save as Script</span>
                  </button>
                </div>

                <div className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5">
                  {activeProjects.map((proj) => {
                    const selected = targetProjectIdForAdd === proj.id;
                    return (
                      <button
                        key={proj.id}
                        type="button"
                        onClick={() => setTargetProjectIdForAdd(proj.id)}
                        className={`w-full p-3 rounded-xl border text-left transition-colors ${
                          selected
                            ? 'border-white bg-white/[0.08]'
                            : 'border-white/12 bg-[#070709] hover:border-white/30'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-white truncate">{proj.title}</span>
                          {selected && <Check className="w-4 h-4 text-white shrink-0" />}
                        </div>
                        <p className="text-[11px] text-zinc-400 mt-0.5 truncate">
                          {proj.category} · {proj.status}
                        </p>
                      </button>
                    );
                  })}
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setAddToProjectContent(null)}
                    className="min-h-[40px] px-4 rounded-full border border-white/15 text-xs text-zinc-300"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={!targetProjectIdForAdd}
                    onClick={handleConfirmAddToProject}
                    className="min-h-[40px] px-5 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200 disabled:opacity-40"
                  >
                    Save to Project
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </StudioModal>

      {/* Chat History Modal: Search, Reopen, Rename, Delete with Confirmation */}
      <StudioModal
        open={historyOpen}
        onClose={() => {
          setHistoryOpen(false);
          setEditingChatId(null);
        }}
        title="Chat History"
        subtitle="Reopen, rename, or manage saved conversations."
        maxWidth="max-w-md"
      >
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <div className="flex-1 min-h-[42px] bg-[#050505] border border-white/12 rounded-xl px-3 flex items-center gap-2">
              <Search className="w-4 h-4 text-zinc-400 shrink-0" />
              <input
                type="search"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Search conversations..."
                className="w-full bg-transparent text-xs text-white placeholder:text-zinc-500 focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={handleStartNewChat}
              className="min-h-[42px] px-3.5 py-2 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200 inline-flex items-center gap-1.5 shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Chat</span>
            </button>
          </div>

          {filteredConversations.length === 0 ? (
            <p className="text-xs text-zinc-400 py-6 text-center">No saved conversations found.</p>
          ) : (
            <div className="space-y-2 max-h-[52vh] overflow-y-auto pr-0.5">
              {filteredConversations.map((conv) => {
                const isSelected = activeConversation?.id === conv.id;
                const proj = conv.projectId
                  ? store.projects.find((p) => p.id === conv.projectId)
                  : undefined;
                const isEditing = editingChatId === conv.id;

                return (
                  <div
                    key={conv.id}
                    className={`p-3 rounded-xl border transition-colors ${
                      isSelected
                        ? 'border-white/40 bg-white/[0.06]'
                        : 'border-white/12 bg-[#050505] hover:border-white/25'
                    }`}
                  >
                    {isEditing ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const nextTitle = editingChatTitle.trim();
                          if (nextTitle) {
                            updateConversationMeta(conv.id, { title: nextTitle });
                          }
                          setEditingChatId(null);
                        }}
                        className="flex items-center gap-2"
                      >
                        <input
                          type="text"
                          autoFocus
                          value={editingChatTitle}
                          onChange={(e) => setEditingChatTitle(e.target.value)}
                          className="flex-1 min-h-[36px] bg-[#0B0B0D] border border-white/25 rounded-lg px-2.5 text-xs text-white focus:outline-none"
                        />
                        <button
                          type="submit"
                          className="min-h-[36px] px-3 rounded-full bg-white text-black text-xs font-semibold"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingChatId(null)}
                          className="min-h-[36px] px-2.5 rounded-full border border-white/15 text-xs text-zinc-300"
                        >
                          Cancel
                        </button>
                      </form>
                    ) : (
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedConversationId(conv.id);
                            setHistoryOpen(false);
                          }}
                          className="min-w-0 flex-1 text-left"
                        >
                          <p className="text-xs sm:text-sm font-medium text-white truncate">
                            {conv.title}
                          </p>
                          <p className="text-[11px] text-zinc-400 truncate mt-0.5">
                            {conv.messages.length} msgs · {formatRelativeDate(conv.updatedAt)}
                            {proj ? ` · Project: ${proj.title}` : ''}
                          </p>
                        </button>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingChatId(conv.id);
                              setEditingChatTitle(conv.title);
                            }}
                            aria-label="Rename conversation"
                            className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white hover:bg-white/10"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteChatTarget(conv)}
                            aria-label="Delete conversation"
                            className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-red-400 hover:bg-white/10"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </StudioModal>

      {/* Project Linking Modal */}
      <StudioModal
        open={projectPickerOpen}
        onClose={() => setProjectPickerOpen(false)}
        title="Link Project to Chat"
        subtitle="Retrieve scripts, notes, storyboards, thumbnails, and references from a project."
        maxWidth="max-w-md"
      >
        <div className="space-y-3">
          <div className="min-h-[42px] bg-[#050505] border border-white/12 rounded-xl px-3 flex items-center gap-2">
            <Search className="w-4 h-4 text-zinc-400 shrink-0" />
            <input
              type="search"
              value={projectSearch}
              onChange={(e) => setProjectSearch(e.target.value)}
              placeholder="Search projects..."
              className="w-full bg-transparent text-xs text-white placeholder:text-zinc-500 focus:outline-none"
            />
          </div>

          <div className="space-y-2 max-h-[50vh] overflow-y-auto pr-0.5">
            <button
              type="button"
              onClick={() => handleSelectProject(undefined)}
              className={`w-full p-3 rounded-xl border text-left transition-colors ${
                !effectiveProjectId
                  ? 'border-white bg-white/[0.08] text-white'
                  : 'border-white/12 bg-[#050505] text-zinc-300 hover:border-white/25'
              }`}
            >
              <p className="text-xs font-semibold">No Linked Project</p>
              <p className="text-[11px] text-zinc-400 mt-0.5">General creative conversation</p>
            </button>

            {filteredProjects.length === 0 ? (
              <p className="text-xs text-zinc-500 py-4 text-center">No projects available yet.</p>
            ) : (
              filteredProjects.map((proj) => {
                const active = effectiveProjectId === proj.id;
                const scriptsN = store.scripts.filter((s) => s.projectId === proj.id).length;
                const notesN = store.notes.filter((n) => n.projectId === proj.id).length;
                const refsN = store.references.filter((r) => r.projectId === proj.id).length;
                const scenesN = store.storyboardScenes.filter((sc) => sc.projectId === proj.id).length;
                return (
                  <button
                    key={proj.id}
                    type="button"
                    onClick={() => handleSelectProject(proj.id)}
                    className={`w-full p-3 rounded-xl border text-left transition-colors ${
                      active
                        ? 'border-white bg-white/[0.08]'
                        : 'border-white/12 bg-[#050505] hover:border-white/25'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs sm:text-sm font-medium text-white truncate">
                        {proj.title}
                      </p>
                      {active && <Check className="w-4 h-4 text-white shrink-0" />}
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-0.5">
                      {scriptsN} scripts · {notesN} notes · {scenesN} scenes · {refsN} refs
                    </p>
                  </button>
                );
              })
            )}
          </div>
        </div>
      </StudioModal>

      {/* Reference Choosing & Search Library Modal */}
      <StudioModal
        open={refsDrawerOpen}
        onClose={() => setRefsDrawerOpen(false)}
        title="Attach References"
        subtitle="Only selected references are sent to Ryuichi. Choose scope for new selections."
        maxWidth="max-w-lg"
      >
        <div className="space-y-3">
          {/* Scope Selector */}
          <div className="space-y-1.5">
            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl border border-white/12 bg-[#050505]">
              <button
                type="button"
                onClick={() => setRefPickerScope('message')}
                className={`min-h-[34px] rounded-lg text-xs font-medium transition-colors ${
                  refPickerScope === 'message'
                    ? 'bg-white text-black'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                This message only
              </button>
              <button
                type="button"
                onClick={() => setRefPickerScope('conversation')}
                className={`min-h-[34px] rounded-lg text-xs font-medium transition-colors ${
                  refPickerScope === 'conversation'
                    ? 'bg-white text-black'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                Whole conversation
              </button>
            </div>
            <p className="text-[11px] text-zinc-400 px-0.5">
              {refPickerScope === 'message'
                ? 'New selections apply only to your next message and clear automatically after sending.'
                : 'New selections stay attached for subsequent messages in this conversation until removed.'}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex-1 min-h-[42px] bg-[#050505] border border-white/12 rounded-xl px-3 flex items-center gap-2">
              <Search className="w-4 h-4 text-zinc-400 shrink-0" />
              <input
                type="search"
                value={refSearch}
                onChange={(e) => setRefSearch(e.target.value)}
                placeholder="Search filenames, titles, types, tags..."
                className="w-full bg-transparent text-xs text-white placeholder:text-zinc-500 focus:outline-none"
              />
            </div>
            {allAttachedRefs.length > 0 && (
              <button
                type="button"
                onClick={handleClearReferences}
                className="min-h-[42px] px-3 rounded-xl border border-white/15 text-xs text-zinc-300 hover:text-white hover:border-white/35 shrink-0"
              >
                Remove all ({allAttachedRefs.length})
              </button>
            )}
          </div>

          <div className="space-y-2 max-h-[46vh] overflow-y-auto pr-0.5">
            {filteredReferences.length === 0 ? (
              <p className="text-xs text-zinc-400 py-6 text-center">
                {store.references.length === 0
                  ? 'No references in your Reference Library yet.'
                  : 'No references match your search.'}
              </p>
            ) : (
              filteredReferences.map((ref) => {
                const isMsg = messageOnlyReferenceIds.includes(ref.id);
                const isConv = effectiveReferenceIds.includes(ref.id);
                const checked = isMsg || isConv;
                const activeScope: 'message' | 'conversation' = isMsg ? 'message' : 'conversation';
                const fileTypeDisplay = ref.fileType || ref.category;
                return (
                  <div
                    key={ref.id}
                    className={`flex items-start justify-between gap-2 p-3 rounded-xl border transition-colors ${
                      checked
                        ? 'border-white/45 bg-white/[0.06]'
                        : 'border-white/12 bg-[#050505] hover:border-white/25'
                    }`}
                  >
                    <label className="flex items-start gap-2.5 min-w-0 flex-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => handleToggleReference(ref.id)}
                        className="mt-0.5 w-4 h-4 accent-white shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-medium text-white truncate">{ref.title}</p>
                        {ref.fileName && ref.fileName !== ref.title && (
                          <p className="text-[10px] font-mono text-zinc-400 truncate mt-0.5">
                            {ref.fileName}
                          </p>
                        )}
                        <p className="text-[11px] text-zinc-400 mt-0.5 truncate">
                          {fileTypeDisplay}
                          {ref.folderLabel && ref.folderLabel !== fileTypeDisplay
                            ? ` · ${ref.folderLabel}`
                            : ''}
                          {ref.extractedContent ? ' · Extracted text ready' : ''}
                        </p>
                      </div>
                    </label>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {checked && (
                        <button
                          type="button"
                          onClick={() =>
                            handleSwitchReferenceScope(
                              ref.id,
                              activeScope === 'message' ? 'conversation' : 'message'
                            )
                          }
                          title="Click to switch reference scope"
                          className={`min-h-[28px] px-2 rounded-lg border text-[10px] font-mono uppercase tracking-wider transition-colors ${
                            activeScope === 'conversation'
                              ? 'border-white/45 bg-white/15 text-white'
                              : 'border-white/20 bg-[#050505] text-zinc-200 hover:border-white/40'
                          }`}
                        >
                          {activeScope === 'message' ? 'Once' : 'Chat'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setRefsDrawerOpen(false);
                          navigateTo('references', { referenceId: ref.id });
                        }}
                        className="min-h-[28px] px-2 rounded-lg border border-white/15 text-[10px] text-zinc-200 hover:bg-white/10 inline-flex items-center gap-1"
                      >
                        <span>Open</span>
                        <ArrowUpRight className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/10">
            <button
              type="button"
              onClick={() => {
                setRefsDrawerOpen(false);
                setTextImportPrefill({ title: '', content: '', description: '' });
                setTextImportOpen(true);
              }}
              className="min-h-[40px] px-4 rounded-full border border-white/15 text-xs text-zinc-200 hover:text-white hover:border-white/35 inline-flex items-center gap-1.5"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Import from Text</span>
            </button>
            <button
              type="button"
              onClick={() => setRefsDrawerOpen(false)}
              className="min-h-[40px] px-5 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200"
            >
              Done
            </button>
          </div>
        </div>
      </StudioModal>

      <ImportTextReferenceModal
        open={textImportOpen}
        onClose={() => setTextImportOpen(false)}
        defaultProjectId={effectiveProjectId}
        initialTitle={textImportPrefill.title}
        initialContent={textImportPrefill.content}
        initialDescription={textImportPrefill.description}
        onSaved={(item) => {
          setSavedRefNotices((prev) => [
            {
              id: item.id,
              title: item.title,
              category: item.category,
              folderLabel: item.folderLabel,
            },
            ...prev,
          ]);
          showToastNotice(`Saved "${item.title}" to Reference Library.`);
        }}
        onOpenExisting={(refId) => navigateTo('references', { referenceId: refId })}
      />

      <ConfirmDialog
        open={clearConfirmOpen}
        title="Clear Conversation"
        message="Clear all messages in this conversation? This action cannot be undone."
        confirmLabel="Clear Messages"
        destructive
        onConfirm={() => {
          if (activeConversation) clearConversationMessages(activeConversation.id);
        }}
        onCancel={() => setClearConfirmOpen(false)}
      />

      <ConfirmDialog
        open={Boolean(deleteChatTarget)}
        title="Delete Conversation"
        message={`Delete "${deleteChatTarget?.title}" from your Chat History?`}
        confirmLabel="Delete Chat"
        destructive
        onConfirm={() => {
          if (deleteChatTarget) deleteConversation(deleteChatTarget.id);
        }}
        onCancel={() => setDeleteChatTarget(null)}
      />

      <ScriptLearningDrawer
        open={scriptRefsDrawerOpen}
        onClose={() => setScriptRefsDrawerOpen(false)}
        selectedScriptIds={effectiveScriptRefIds}
        onChangeSelectedScriptIds={handleChangeScriptRefIds}
        defaultProjectFilterId={effectiveProjectId || undefined}
        taskLabel="this conversation"
      />
    </div>
  );
};
