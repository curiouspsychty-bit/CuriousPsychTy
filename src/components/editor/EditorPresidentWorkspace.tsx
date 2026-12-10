import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  Code2,
  Copy,
  Eye,
  FileCode2,
  FilePlus2,
  FolderGit2,
  History,
  Loader2,
  Maximize2,
  Minimize2,
  Monitor,
  Paperclip,
  Play,
  RotateCcw,
  Save,
  Send,
  Smartphone,
  Sparkles,
  Terminal,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext.tsx';
import { auth } from '../../firebase.ts';
import type {
  EditorAgentMode,
  EditorChatMessage,
  EditorConsoleEntry,
  EditorCredentialStatus,
  EditorFileContentResponse,
  EditorLeftSubTab,
  EditorSessionSnapshot,
  EditorTabId,
  EditorTrackedChange,
  EditorTreeNode,
  EditorWorkingState,
} from '../../types/editor.ts';
import { autoResizeTextarea, isMobileKeyboardDevice, shouldSubmitChatOnKeyDown } from '../../utils/chatInputUtils.ts';
import {
  getOrCreateDeviceId,
  loadEditorSessionFromCloud,
  mergeEditorSessions,
  saveEditorSessionToCloud,
} from '../../utils/firebaseSync.ts';
import { copyRawToClipboard } from '../../utils/smartCopy.ts';
import { BrandBrainMark } from '../artwork/MonochromeHeroArt.tsx';
import { AiMarkdownRenderer } from '../ui/AiMarkdownRenderer.tsx';
import { ConfirmDialog, StudioModal } from '../ui/StudioPrimitives.tsx';
import { AppPreviewPanel } from './AppPreviewPanel.tsx';
import { CodeSyntaxView } from './CodeSyntaxView.tsx';
import { FileTreePanel } from './FileTreePanel.tsx';

interface EditorPresidentWorkspaceProps {
  onClose: () => void;
}

const DEFAULT_CREDENTIAL_STATUS: EditorCredentialStatus = {
  presidentKeyConfigured: false,
  providerConfigured: false,
  providerName: null,
  endpointConfigured: false,
  modelName: null,
  ready: false,
  statusMessage: 'Checking Editor President AI configuration...',
};

const DEFAULT_WORKING_STATE: EditorWorkingState = {
  active: false,
  taskTitle: 'Ready',
  currentOperation: 'Idle — ready for development instructions.',
  status: 'idle',
  progress: 0,
  inspectedFiles: [],
  modifiedFiles: [],
  steps: [],
  lastBuildStatus: 'idle',
  previewReady: true,
  previewNonce: 1,
};

function detectIsLandscape(): boolean {
  if (typeof window === 'undefined') return false;
  return window.innerWidth > window.innerHeight && window.innerWidth >= 560;
}

export const EditorPresidentWorkspace: React.FC<EditorPresidentWorkspaceProps> = ({ onClose }) => {
  const { store, cloudUser } = useStudio();
  const editorHydratedUidRef = useRef<string | null>(null);
  const editorLastCloudFpRef = useRef<string>('');
  const editorCloudTimerRef = useRef<number | null>(null);
  const editorDeviceIdRef = useRef<string>(getOrCreateDeviceId());

  // Responsive Orientation State (auto-updates without resetting workspace state)
  const [isLandscape, setIsLandscape] = useState<boolean>(() => detectIsLandscape());
  useEffect(() => {
    const syncOrientation = () => {
      setIsLandscape(detectIsLandscape());
    };
    window.addEventListener('resize', syncOrientation);
    window.addEventListener('orientationchange', syncOrientation);
    const mq = window.matchMedia?.('(orientation: landscape)');
    mq?.addEventListener?.('change', syncOrientation);
    return () => {
      window.removeEventListener('resize', syncOrientation);
      window.removeEventListener('orientationchange', syncOrientation);
      mq?.removeEventListener?.('change', syncOrientation);
    };
  }, []);

  // Layout & Navigation State inside Editor
  const [portraitTab, setPortraitTab] = useState<EditorTabId>('chat');
  const [landscapeLeftTab, setLandscapeLeftTab] = useState<EditorLeftSubTab>('chat');
  const [landscapeFilesPane, setLandscapeFilesPane] = useState<'tree' | 'code'>('tree');
  const [portraitFilesPane, setPortraitFilesPane] = useState<'tree' | 'code'>('tree');
  const [fullScreenTab, setFullScreenTab] = useState<EditorTabId | null>(null);
  const [previewDevice, setPreviewDevice] = useState<'mobile' | 'desktop'>('mobile');
  const [previewMenuOpen, setPreviewMenuOpen] = useState(false);

  // Backend-Synced Workspace State
  const [loading, setLoading] = useState(true);
  const [tree, setTree] = useState<EditorTreeNode[]>([]);
  const [credentialStatus, setCredentialStatus] = useState<EditorCredentialStatus>(
    DEFAULT_CREDENTIAL_STATUS
  );
  const [workingState, setWorkingState] = useState<EditorWorkingState>(DEFAULT_WORKING_STATE);
  const [changes, setChanges] = useState<EditorTrackedChange[]>([]);
  const [consoleLogs, setConsoleLogs] = useState<EditorConsoleEntry[]>([]);
  const [messages, setMessages] = useState<EditorChatMessage[]>([]);
  const [lastSavedAt, setLastSavedAt] = useState<string | undefined>(undefined);

  // File Viewer & Code Editing State
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);
  const [fileData, setFileData] = useState<EditorFileContentResponse | null>(null);
  const [fileLoading, setFileLoading] = useState(false);
  const [fileError, setFileError] = useState('');
  const [codeViewMode, setCodeViewMode] = useState<'view' | 'edit' | 'diff'>('view');
  const [codeDraft, setCodeDraft] = useState('');
  const [savingFile, setSavingFile] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  // Chat Composer, Mode & Attachments
  const [agentMode, setAgentMode] = useState<EditorAgentMode>(() => {
    if (typeof window === 'undefined') return 'advisor';
    try {
      return window.localStorage.getItem('cpt_editor_agent_mode_v1') === 'execution'
        ? 'execution'
        : 'advisor';
    } catch {
      return 'advisor';
    }
  });
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem('cpt_editor_agent_mode_v1', agentMode);
    } catch {
      // ignore storage restrictions
    }
  }, [agentMode]);
  const [draftPrompt, setDraftPrompt] = useState('');
  const [sendingChat, setSendingChat] = useState(false);
  const [selectedRefIds, setSelectedRefIds] = useState<string[]>([]);
  const [attachedFiles, setAttachedFiles] = useState<Array<{ name: string; content: string }>>([]);
  const [refPickerOpen, setRefPickerOpen] = useState(false);
  const [refSearchQuery, setRefSearchQuery] = useState('');

  // Modals & Action Feedback
  const [newFileModalOpen, setNewFileModalOpen] = useState(false);
  const [newFilePathInput, setNewFilePathInput] = useState('');
  const [newFileError, setNewFileError] = useState('');
  const [deleteFileConfirmOpen, setDeleteFileConfirmOpen] = useState(false);
  const [unsavedExitConfirmOpen, setUnsavedExitConfirmOpen] = useState(false);
  const [noticeBanner, setNoticeBanner] = useState('');
  const [savingProject, setSavingProject] = useState(false);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);

  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const consoleScrollRef = useRef<HTMLDivElement | null>(null);
  const localAttachInputRef = useRef<HTMLInputElement | null>(null);

  const hasUnsavedCodeDraft = Boolean(fileData && codeViewMode === 'edit' && codeDraft !== fileData.content);

  const flashNotice = useCallback((msg: string) => {
    setNoticeBanner(msg);
    window.setTimeout(() => setNoticeBanner(''), 3200);
  }, []);

  const applySnapshot = useCallback((snap: EditorSessionSnapshot, nextTree?: EditorTreeNode[]) => {
    if (snap.credentialStatus) setCredentialStatus(snap.credentialStatus);
    if (snap.workingState) setWorkingState(snap.workingState);
    if (Array.isArray(snap.changes)) setChanges(snap.changes);
    if (Array.isArray(snap.consoleLogs)) setConsoleLogs(snap.consoleLogs);
    if (Array.isArray(snap.messages)) setMessages(snap.messages);
    if (snap.lastSavedAt) setLastSavedAt(snap.lastSavedAt);
    if (nextTree) setTree(nextTree);
  }, []);

  const loadInitialEditorState = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/editor/state');
      const data = (await res.json()) as EditorSessionSnapshot & {
        ok?: boolean;
        tree?: EditorTreeNode[];
      };
      if (data.ok) {
        applySnapshot(data, data.tree);
      }
    } catch {
      flashNotice('Could not load Editor workspace state.');
    } finally {
      setLoading(false);
    }
  }, [applySnapshot, flashNotice]);

  useEffect(() => {
    void loadInitialEditorState();
  }, [loadInitialEditorState]);

  // Live SSE Stream for real Working Feedback & Console updates
  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    const es = new EventSource('/api/editor/stream');
    es.onmessage = (ev) => {
      try {
        const snap = JSON.parse(ev.data) as EditorSessionSnapshot;
        applySnapshot(snap);
      } catch {
        // ignore parse noise
      }
    };
    return () => es.close();
  }, [applySnapshot]);

  // Hydrate user-scoped, secret-redacted President AI Editor history from Cloud Firestore
  useEffect(() => {
    if (loading) return;
    const uid = cloudUser?.emailVerified ? cloudUser.uid : null;
    if (!uid) {
      editorHydratedUidRef.current = null;
      return;
    }
    if (editorHydratedUidRef.current === uid) return;
    const isAccountSwitch = Boolean(editorHydratedUidRef.current && editorHydratedUidRef.current !== uid);
    let cancelled = false;

    void (async () => {
      try {
        const cloudSession = await loadEditorSessionFromCloud(uid);
        if (cancelled) return;
        editorHydratedUidRef.current = uid;

        if (cloudSession) {
          if (cloudSession.agentMode === 'advisor' || cloudSession.agentMode === 'execution') {
            setAgentMode(cloudSession.agentMode);
          }
          const resolved = isAccountSwitch
            ? {
                messages: cloudSession.messages,
                changes: cloudSession.changes,
                lastSavedAt: cloudSession.lastSavedAt,
              }
            : mergeEditorSessions({ messages, changes, lastSavedAt }, cloudSession);

          const hasCloudAdditions =
            isAccountSwitch ||
            resolved.messages.length !== messages.length ||
            resolved.changes.length !== changes.length;

          editorLastCloudFpRef.current = JSON.stringify({
            m: resolved.messages.map((m) => `${m.id}:${m.content.length}`),
            c: resolved.changes.map((c) => `${c.id}:${c.rolledBack ? 1 : 0}`),
            mode: cloudSession.agentMode,
          });

          if (hasCloudAdditions) {
            setMessages(resolved.messages);
            setChanges(resolved.changes);
            setLastSavedAt(resolved.lastSavedAt);
            // Restore into Express working session so Advisor/Execution AI retains cross-device memory
            await fetch('/api/editor/state/restore', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                messages: resolved.messages,
                changes: resolved.changes,
                lastSavedAt: resolved.lastSavedAt,
                mode: isAccountSwitch ? 'replace' : 'merge',
              }),
            }).catch(() => undefined);
          }
        } else if (isAccountSwitch) {
          // Switching to a fresh cloud account with no prior Editor history: isolate cleanly
          setMessages([]);
          setChanges([]);
          await fetch('/api/editor/state/restore', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ messages: [], changes: [], mode: 'replace' }),
          }).catch(() => undefined);
        }
      } catch {
        // Non-blocking: local editor state remains usable offline
        editorHydratedUidRef.current = uid;
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [loading, cloudUser?.uid, cloudUser?.emailVerified]);

  // Debounced cloud backup of redacted President AI Editor conversation & rollback history
  useEffect(() => {
    if (loading || sendingChat || workingState.active) return;
    const fbUser = auth.currentUser;
    if (!fbUser || !fbUser.emailVerified) return;
    if (editorHydratedUidRef.current !== fbUser.uid) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    if (messages.length === 0 && changes.length === 0) return;

    const fp = JSON.stringify({
      m: messages.map((m) => `${m.id}:${m.content.length}`),
      c: changes.map((c) => `${c.id}:${c.rolledBack ? 1 : 0}`),
      mode: agentMode,
    });
    if (fp === editorLastCloudFpRef.current) return;

    if (editorCloudTimerRef.current) {
      window.clearTimeout(editorCloudTimerRef.current);
    }
    editorCloudTimerRef.current = window.setTimeout(() => {
      void saveEditorSessionToCloud({
        user: fbUser,
        messages,
        changes,
        agentMode,
        activeFilePath: selectedFilePath,
        lastSavedAt,
        deviceId: editorDeviceIdRef.current,
        settingsFallback: store.settings,
      })
        .then(() => {
          editorLastCloudFpRef.current = fp;
        })
        .catch(() => {
          // Local editor-state.json remains intact; will retry on next change
        });
    }, 1600);

    return () => {
      if (editorCloudTimerRef.current) {
        window.clearTimeout(editorCloudTimerRef.current);
      }
    };
  }, [
    loading,
    sendingChat,
    workingState.active,
    messages,
    changes,
    agentMode,
    selectedFilePath,
    lastSavedAt,
    store.settings,
  ]);

  // Auto-scroll chat & console when new items or streamed tokens arrive
  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [messages.length, workingState.currentOperation, workingState.streamingReply]);

  useEffect(() => {
    if (consoleScrollRef.current) {
      consoleScrollRef.current.scrollTop = consoleScrollRef.current.scrollHeight;
    }
  }, [consoleLogs.length]);

  const refreshTreeOnly = useCallback(async () => {
    try {
      const res = await fetch('/api/editor/tree');
      const data = (await res.json()) as { ok?: boolean; tree?: EditorTreeNode[] };
      if (data.ok && data.tree) setTree(data.tree);
    } catch {
      // ignore
    }
  }, []);

  const openFile = useCallback(
    async (relPath: string, switchPane = true) => {
      setSelectedFilePath(relPath);
      setFileLoading(true);
      setFileError('');
      if (switchPane) {
        setLandscapeFilesPane('code');
        setPortraitFilesPane('code');
      }
      try {
        const res = await fetch(`/api/editor/file?path=${encodeURIComponent(relPath)}`);
        const data = (await res.json()) as {
          ok?: boolean;
          file?: EditorFileContentResponse;
          error?: string;
        };
        if (!res.ok || !data.ok || !data.file) {
          setFileError(data.error || 'Could not load file.');
          setFileData(null);
        } else {
          setFileData(data.file);
          setCodeDraft(data.file.content);
          setCodeViewMode('view');
        }
      } catch (err) {
        setFileError((err as Error).message || 'Could not read file.');
      } finally {
        setFileLoading(false);
      }
    },
    []
  );

  // Auto-open src/App.tsx once tree loads if nothing is selected
  useEffect(() => {
    if (!selectedFilePath && tree.length > 0) {
      void openFile('src/App.tsx', false);
    }
  }, [selectedFilePath, tree.length, openFile]);

  const handleSaveCurrentFile = async (): Promise<boolean> => {
    if (!fileData) return true;
    setSavingFile(true);
    try {
      const res = await fetch('/api/editor/file', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: fileData.path,
          content: codeDraft,
          summary: `Edited ${fileData.path} in Code Viewer`,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        file?: EditorFileContentResponse;
        tree?: EditorTreeNode[];
        snapshot?: EditorSessionSnapshot;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.file) {
        flashNotice(data.error || 'Failed to save file.');
        return false;
      }
      setFileData(data.file);
      setCodeDraft(data.file.content);
      setCodeViewMode('view');
      if (data.snapshot) applySnapshot(data.snapshot, data.tree);
      flashNotice(`Saved ${data.file.path}`);
      return true;
    } catch (err) {
      flashNotice((err as Error).message || 'Save failed.');
      return false;
    } finally {
      setSavingFile(false);
    }
  };

  const handleSaveProject = async (): Promise<boolean> => {
    setSavingProject(true);
    try {
      if (hasUnsavedCodeDraft) {
        const okFile = await handleSaveCurrentFile();
        if (!okFile) return false;
      }
      const res = await fetch('/api/editor/save', { method: 'POST' });
      const data = (await res.json()) as { ok?: boolean; snapshot?: EditorSessionSnapshot };
      if (data.ok && data.snapshot) {
        applySnapshot(data.snapshot);
      }
      flashNotice('Project changes saved.');
      return true;
    } catch {
      flashNotice('Could not save project checkpoint.');
      return false;
    } finally {
      setSavingProject(false);
    }
  };

  const handleRunBuild = async () => {
    if (hasUnsavedCodeDraft) {
      await handleSaveCurrentFile();
    }
    try {
      const res = await fetch('/api/editor/build', { method: 'POST' });
      const data = (await res.json()) as {
        ok?: boolean;
        summary?: string;
        error?: string;
        tree?: EditorTreeNode[];
        snapshot?: EditorSessionSnapshot;
      };
      if (data.snapshot) applySnapshot(data.snapshot, data.tree);
      flashNotice(data.ok ? data.summary || 'Build passed!' : data.error || 'Build failed.');
    } catch (err) {
      flashNotice((err as Error).message || 'Build check failed.');
    }
  };

  const handleCreateFile = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newFilePathInput.trim();
    if (!trimmed) {
      setNewFileError('Enter a relative file path (e.g. src/components/NewPanel.tsx).');
      return;
    }
    setNewFileError('');
    try {
      const res = await fetch('/api/editor/file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: trimmed, content: '' }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        file?: EditorFileContentResponse;
        tree?: EditorTreeNode[];
        snapshot?: EditorSessionSnapshot;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.file) {
        setNewFileError(data.error || 'Could not create file.');
        return;
      }
      if (data.snapshot) applySnapshot(data.snapshot, data.tree);
      setFileData(data.file);
      setSelectedFilePath(data.file.path);
      setCodeDraft(data.file.content);
      setCodeViewMode('edit');
      setLandscapeFilesPane('code');
      setPortraitFilesPane('code');
      setNewFileModalOpen(false);
      setNewFilePathInput('');
      flashNotice(`Created ${data.file.path}`);
    } catch (err) {
      setNewFileError((err as Error).message || 'File creation failed.');
    }
  };

  const handleDeleteCurrentFile = async () => {
    if (!fileData) return;
    try {
      const res = await fetch(`/api/editor/file?path=${encodeURIComponent(fileData.path)}`, {
        method: 'DELETE',
      });
      const data = (await res.json()) as {
        ok?: boolean;
        tree?: EditorTreeNode[];
        snapshot?: EditorSessionSnapshot;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        flashNotice(data.error || 'Cannot delete file.');
        return;
      }
      if (data.snapshot) applySnapshot(data.snapshot, data.tree);
      flashNotice(`Deleted ${fileData.path}`);
      setFileData(null);
      setSelectedFilePath(null);
      setLandscapeFilesPane('tree');
      setPortraitFilesPane('tree');
    } catch (err) {
      flashNotice((err as Error).message || 'Delete failed.');
    }
  };

  const handleRollbackChange = async (changeId: string) => {
    try {
      const res = await fetch('/api/editor/rollback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ changeId }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        restoredPath?: string;
        tree?: EditorTreeNode[];
        snapshot?: EditorSessionSnapshot;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        flashNotice(data.error || 'Rollback failed.');
        return;
      }
      if (data.snapshot) applySnapshot(data.snapshot, data.tree);
      if (selectedFilePath && selectedFilePath === data.restoredPath) {
        void openFile(selectedFilePath, false);
      }
      flashNotice(`Rolled back ${data.restoredPath}`);
    } catch (err) {
      flashNotice((err as Error).message || 'Rollback failed.');
    }
  };

  const handleClearConsole = async () => {
    try {
      const res = await fetch('/api/editor/console/clear', { method: 'POST' });
      const data = (await res.json()) as { ok?: boolean; snapshot?: EditorSessionSnapshot };
      if (data.ok && data.snapshot) applySnapshot(data.snapshot);
    } catch {
      // ignore
    }
  };

  const handleSendEditorChat = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const prompt = draftPrompt.trim();
    if (!prompt || sendingChat) return;

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      flashNotice(
        'Internet connection required for Editor President AI. Reconnect to inspect or edit project files.'
      );
      return;
    }

    setSendingChat(true);
    setDraftPrompt('');
    try {
      const res = await fetch('/api/editor/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt,
          mode: agentMode,
          activeFilePath: selectedFilePath || undefined,
          selectedReferenceIds: selectedRefIds,
          attachedFiles,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        tree?: EditorTreeNode[];
        snapshot?: EditorSessionSnapshot;
      };
      if (data.snapshot) applySnapshot(data.snapshot, data.tree);
      setAttachedFiles([]);
      if (selectedFilePath && agentMode === 'execution' && !hasUnsavedCodeDraft) {
        void openFile(selectedFilePath, false);
      }
      if (!data.ok && data.error) {
        flashNotice(data.error);
      }
    } catch (err) {
      flashNotice((err as Error).message || 'Could not reach Editor President AI backend.');
    } finally {
      setSendingChat(false);
    }
  };

  const handleAttachLocalFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 200 * 1024) {
      flashNotice('Attached snippet must be under 200 KB.');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setAttachedFiles((prev) => [
        ...prev.slice(-3),
        { name: file.name, content: String(reader.result || '') },
      ]);
      flashNotice(`Attached ${file.name}`);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleDoneEditClick = () => {
    if (hasUnsavedCodeDraft || workingState.active || workingState.lastBuildStatus === 'running') {
      setUnsavedExitConfirmOpen(true);
      return;
    }
    onClose();
  };

  const activeChanges = useMemo(() => changes.filter((c) => !c.rolledBack), [changes]);
  const consoleErrorCount = useMemo(
    () => consoleLogs.filter((l) => l.level === 'error').length,
    [consoleLogs]
  );

  const availableRefs = useMemo(() => {
    const q = refSearchQuery.trim().toLowerCase();
    return store.references.filter((r) => {
      if (r.archivedAt) return false;
      if (!q) return true;
      return (
        r.title.toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q) ||
        (r.description || '').toLowerCase().includes(q)
      );
    });
  }, [store.references, refSearchQuery]);

  // ===========================================================================
  // REUSABLE WORKSPACE PANELS
  // ===========================================================================

  const renderChatPanel = (showTopSubTabs: boolean) => (
    <div className="flex flex-col h-full min-h-0 bg-[#09090C] border border-white/10 rounded-2xl overflow-hidden">
      {/* Header / Sub-Tabs (Chat | Tasks | Changes) */}
      <div className="px-2.5 py-2 border-b border-white/10 flex items-center justify-between gap-2 shrink-0 bg-[#0B0B0F]">
        {showTopSubTabs ? (
          <div className="flex items-center gap-1 min-w-0 overflow-x-auto">
            {(
              [
                { id: 'chat', label: 'Chat' },
                { id: 'tasks', label: 'Tasks' },
                {
                  id: 'changes',
                  label: `Changes${activeChanges.length > 0 ? ` (${activeChanges.length})` : ''}`,
                },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setLandscapeLeftTab(t.id)}
                className={`min-h-[32px] px-2.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  landscapeLeftTab === t.id
                    ? 'bg-white text-black font-semibold'
                    : 'text-zinc-400 hover:text-white hover:bg-white/[0.05]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        ) : (
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-4 h-4 text-white shrink-0" />
            <span className="text-xs font-semibold text-white truncate">Ryuichi Development AI</span>
            <span className="text-[10px] font-mono text-zinc-400 px-1.5 py-0.5 rounded border border-white/15 shrink-0">
              AI
            </span>
          </div>
        )}

        <button
          type="button"
          onClick={() => setFullScreenTab(fullScreenTab === 'chat' ? null : 'chat')}
          aria-label={fullScreenTab === 'chat' ? 'Exit full screen chat' : 'Expand chat full screen'}
          title={fullScreenTab === 'chat' ? 'Exit full screen' : 'Full Screen Chat'}
          className="w-7 h-7 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 flex items-center justify-center shrink-0"
        >
          {fullScreenTab === 'chat' ? (
            <Minimize2 className="w-3.5 h-3.5" />
          ) : (
            <Maximize2 className="w-3.5 h-3.5" />
          )}
        </button>
      </div>

      {/* Sub-tab: Tasks (Landscape Left Pane) */}
      {showTopSubTabs && landscapeLeftTab === 'tasks' ? (
        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
          {renderWorkingFeedbackBody()}
        </div>
      ) : showTopSubTabs && landscapeLeftTab === 'changes' ? (
        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2">
          {activeChanges.length === 0 ? (
            <div className="py-10 text-center text-xs text-zinc-500">
              No active file modifications recorded yet.
            </div>
          ) : (
            activeChanges.map((chg) => (
              <div
                key={chg.id}
                className="p-2.5 rounded-xl bg-[#0D0D12] border border-white/10 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      void openFile(chg.path, true);
                      setCodeViewMode('diff');
                    }}
                    className="text-xs font-medium text-white hover:underline truncate text-left"
                  >
                    {chg.path}
                  </button>
                  <span className="text-[10px] font-mono text-zinc-300 uppercase shrink-0">
                    {chg.status}
                  </span>
                </div>
                <p className="text-[11px] text-zinc-400 leading-snug">{chg.summary}</p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      void openFile(chg.path, true);
                      setCodeViewMode('diff');
                    }}
                    className="min-h-[28px] px-2.5 rounded-lg border border-white/15 text-[11px] text-zinc-200 hover:bg-white/10"
                  >
                    Inspect Diff
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRollbackChange(chg.id)}
                    className="min-h-[28px] px-2.5 rounded-lg border border-white/15 text-[11px] text-zinc-300 hover:text-white hover:bg-white/10 inline-flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Rollback</span>
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      ) : (
        <>
          {/* Credential Banner when president_api_key or provider is not configured */}
          {!credentialStatus.ready && (
            <div className="mx-2.5 mt-2.5 p-2.5 rounded-xl bg-[#111116] border border-amber-400/25 flex items-start gap-2 shrink-0">
              <AlertCircle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
              <div className="min-w-0 text-[11px] leading-snug">
                <p className="font-semibold text-amber-100">
                  {credentialStatus.presidentKeyConfigured
                    ? 'Provider Endpoint Required'
                    : 'Secret "president_api_key" Required'}
                </p>
                <p className="text-zinc-300 mt-0.5">{credentialStatus.statusMessage}</p>
              </div>
            </div>
          )}

          {/* Scrollable Chat History ONLY */}
          <div
            ref={chatScrollRef}
            className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3 space-y-3"
          >
            {messages.length === 0 ? (
              <div className="py-6 px-2 space-y-3">
                <div className="flex items-start gap-2.5">
                  <div className="w-8 h-8 rounded-full bg-[#141418] border border-white/20 flex items-center justify-center shrink-0">
                    <BrandBrainMark className="w-5 h-5 text-white" />
                  </div>
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-white">Ryuichi</span>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/10 text-zinc-200">
                        {agentMode === 'advisor' ? 'Advisor' : 'Execution'}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-300 leading-relaxed">
                      {agentMode === 'advisor'
                        ? 'Talk through ideas, challenge implementation choices, or ask for a candid review of CuriousPsychTy Studio. In Advisor Mode I inspect the live codebase read-only and never modify files.'
                        : 'Tell me what to build, fix, or inspect across CuriousPsychTy Studio. I read the live codebase first, share candid trade-offs, modify files safely with rollback snapshots, and run build checks.'}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5 pl-10">
                  {(agentMode === 'advisor'
                    ? [
                        'Review project architecture & risks',
                        'Critique mobile UX & performance',
                        'What should I improve next?',
                      ]
                    : [
                        'Inspect project structure and explain layout',
                        'Check why the build might fail',
                        'Improve mobile spacing on Settings',
                      ]
                  ).map((example) => (
                    <button
                      key={example}
                      type="button"
                      onClick={() => setDraftPrompt(example)}
                      className="px-2.5 py-1.5 rounded-lg bg-[#131318] border border-white/12 hover:border-white/30 text-[11px] text-zinc-300 hover:text-white text-left transition-colors"
                    >
                      {example}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg) => (
                <div key={msg.id} className="space-y-2">
                  {msg.role === 'user' ? (
                    <div className="flex items-start justify-end gap-2">
                      <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-[#16161B] border border-white/12 px-3 py-2 text-xs text-white leading-relaxed">
                        {msg.mode && (
                          <div className="flex items-center justify-end mb-1">
                            <span className="text-[9px] font-mono uppercase tracking-wider text-zinc-400">
                              {msg.mode === 'advisor' ? 'Advisor' : 'Execution'}
                            </span>
                          </div>
                        )}
                        <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                        {((msg.referenceTitles && msg.referenceTitles.length > 0) ||
                          (msg.attachmentNames && msg.attachmentNames.length > 0)) && (
                          <p className="text-[10px] text-zinc-400 mt-1">
                            {[
                              ...(msg.referenceTitles || []).map((r) => `Ref: ${r}`),
                              ...(msg.attachmentNames || []).map((a) => `File: ${a}`),
                            ].join(' · ')}
                          </p>
                        )}
                      </div>
                      <div className="w-7 h-7 rounded-full bg-[#1B1B20] border border-white/20 flex items-center justify-center shrink-0">
                        <User className="w-3.5 h-3.5 text-zinc-200" />
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-start gap-2.5">
                      <div className="w-8 h-8 rounded-full bg-[#141418] border border-white/20 flex items-center justify-center shrink-0">
                        <BrandBrainMark className="w-5 h-5 text-white" />
                      </div>
                      <div className="flex-1 min-w-0 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 flex-wrap min-w-0">
                            <span className="text-xs font-semibold text-white">Ryuichi</span>
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/10 text-zinc-200">
                              AI
                            </span>
                            {msg.mode && (
                              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-white/15 text-zinc-400">
                                {msg.mode === 'advisor' ? 'Advisor' : 'Execution'}
                              </span>
                            )}
                          </div>
                          {!msg.isError && msg.content.trim().length > 0 && (
                            <button
                              type="button"
                              onClick={async () => {
                                const ok = await copyRawToClipboard(msg.content);
                                if (ok) {
                                  setCopiedMsgId(msg.id);
                                  window.setTimeout(() => {
                                    setCopiedMsgId((curr) => (curr === msg.id ? null : curr));
                                  }, 1800);
                                }
                              }}
                              aria-label="Copy response"
                              title="Copy response (Markdown)"
                              className="px-2 py-0.5 rounded-md border border-white/12 bg-[#0B0B0E] hover:bg-white hover:text-black text-[10px] font-mono text-zinc-400 inline-flex items-center gap-1 shrink-0 transition-colors"
                            >
                              {copiedMsgId === msg.id ? (
                                <Check className="w-3 h-3" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                              <span>{copiedMsgId === msg.id ? 'Copied' : 'Copy'}</span>
                            </button>
                          )}
                        </div>

                        {msg.steps && msg.steps.length > 0 && (
                          <div className="space-y-1 text-[11px]">
                            {msg.steps.map((st) => (
                              <div key={st.id} className="flex items-center gap-2 text-zinc-300">
                                {st.status === 'completed' ? (
                                  <CheckCircle2 className="w-3.5 h-3.5 text-white shrink-0" />
                                ) : st.status === 'failed' ? (
                                  <AlertCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
                                ) : (
                                  <Loader2 className="w-3.5 h-3.5 text-zinc-400 animate-spin shrink-0" />
                                )}
                                <span className="truncate">{st.label}</span>
                              </div>
                            ))}
                          </div>
                        )}

                        {msg.isError ? (
                          <p className="text-xs leading-relaxed whitespace-pre-wrap break-words text-red-300">
                            {msg.content}
                          </p>
                        ) : (
                          <AiMarkdownRenderer
                            content={msg.content}
                            compact
                            copyRawMarkdown
                            className="max-w-full overflow-hidden"
                          />
                        )}

                        {msg.modifiedFiles && msg.modifiedFiles.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5 pt-1">
                            <button
                              type="button"
                              onClick={() => {
                                if (isLandscape) {
                                  setPreviewDevice('mobile');
                                } else {
                                  setPortraitTab('preview');
                                }
                              }}
                              className="min-h-[30px] px-2.5 rounded-full bg-[#15151A] border border-white/15 hover:border-white/35 text-[11px] text-white inline-flex items-center gap-1"
                            >
                              <Eye className="w-3 h-3" />
                              <span>Preview Changes</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const firstFile = msg.modifiedFiles?.[0];
                                if (firstFile) void openFile(firstFile, true);
                                if (!isLandscape) setPortraitTab('files');
                              }}
                              className="min-h-[30px] px-2.5 rounded-full bg-[#15151A] border border-white/15 hover:border-white/35 text-[11px] text-white inline-flex items-center gap-1"
                            >
                              <Code2 className="w-3 h-3" />
                              <span>View Code</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              ))
            )}

            {/* Live Streaming Markdown Bubble while Ryuichi tokens arrive (cleared before final message is persisted) */}
            {workingState.active &&
              workingState.streamingReply &&
              workingState.streamingReply.trim().length > 0 && (
                <div className="flex items-start gap-2.5">
                  <div className="w-8 h-8 rounded-full bg-[#141418] border border-white/20 flex items-center justify-center shrink-0">
                    <BrandBrainMark className="w-5 h-5 text-white" />
                  </div>
                  <div className="flex-1 min-w-0 space-y-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-semibold text-white">Ryuichi</span>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/10 text-zinc-200">
                        AI
                      </span>
                      {workingState.streamingMode && (
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-white/15 text-zinc-400">
                          {workingState.streamingMode === 'advisor' ? 'Advisor' : 'Execution'}
                        </span>
                      )}
                      <Loader2 className="w-3 h-3 text-zinc-400 animate-spin" />
                    </div>
                    <AiMarkdownRenderer
                      content={workingState.streamingReply}
                      streaming
                      compact
                      className="max-w-full overflow-hidden"
                    />
                  </div>
                </div>
              )}

            {/* Live Progress Card while Ryuichi or Build is active */}
            {workingState.active && (
              <div className="rounded-xl bg-[#101015] border border-white/15 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Loader2 className="w-4 h-4 text-white animate-spin shrink-0" />
                    <span className="text-xs text-white truncate">
                      {workingState.currentOperation}
                    </span>
                  </div>
                  <span className="text-xs font-mono text-zinc-300 tabular-nums shrink-0">
                    {workingState.progress}%
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full bg-white rounded-full transition-[width] duration-300"
                    style={{ width: `${Math.max(5, Math.min(100, workingState.progress))}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Attached Context Chips + Fixed Bottom Composer */}
          <form
            onSubmit={(e) => void handleSendEditorChat(e)}
            className="shrink-0 border-t border-white/10 bg-[#070709] p-2.5 space-y-2"
          >
            {(selectedRefIds.length > 0 || attachedFiles.length > 0) && (
              <div className="flex flex-wrap items-center gap-1.5">
                {selectedRefIds.map((rid) => {
                  const ref = store.references.find((x) => x.id === rid);
                  if (!ref) return null;
                  return (
                    <button
                      key={rid}
                      type="button"
                      onClick={() => setSelectedRefIds((p) => p.filter((x) => x !== rid))}
                      className="px-2 py-0.5 rounded-full bg-white/10 border border-white/15 text-[10px] text-zinc-200 inline-flex items-center gap-1"
                    >
                      <span className="truncate max-w-[120px]">Ref: {ref.title}</span>
                      <X className="w-2.5 h-2.5" />
                    </button>
                  );
                })}
                {attachedFiles.map((af, idx) => (
                  <button
                    key={`${af.name}_${idx}`}
                    type="button"
                    onClick={() => setAttachedFiles((p) => p.filter((_, i) => i !== idx))}
                    className="px-2 py-0.5 rounded-full bg-white/10 border border-white/15 text-[10px] text-zinc-200 inline-flex items-center gap-1"
                  >
                    <span className="truncate max-w-[120px]">{af.name}</span>
                    <X className="w-2.5 h-2.5" />
                  </button>
                ))}
              </div>
            )}

            {/* Operating Mode Switcher: Advisor (Read-only) vs Execution (Can Edit) */}
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div
                role="group"
                aria-label="Ryuichi operating mode"
                className="inline-flex items-center rounded-lg bg-[#0D0D12] border border-white/12 p-0.5"
              >
                <button
                  type="button"
                  onClick={() => setAgentMode('advisor')}
                  aria-pressed={agentMode === 'advisor'}
                  className={`min-h-[26px] px-2.5 rounded-md text-[11px] font-medium inline-flex items-center gap-1.5 transition-colors ${
                    agentMode === 'advisor'
                      ? 'bg-white text-black font-semibold'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <Eye className="w-3 h-3" />
                  <span>Advisor</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAgentMode('execution')}
                  aria-pressed={agentMode === 'execution'}
                  className={`min-h-[26px] px-2.5 rounded-md text-[11px] font-medium inline-flex items-center gap-1.5 transition-colors ${
                    agentMode === 'execution'
                      ? 'bg-white text-black font-semibold'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <Code2 className="w-3 h-3" />
                  <span>Execution</span>
                </button>
              </div>
              <span className="text-[10px] text-zinc-500 truncate">
                {agentMode === 'advisor'
                  ? "Read-only · Won't modify files"
                  : 'Can inspect, edit & build'}
              </span>
            </div>

            <textarea
              rows={2}
              value={draftPrompt}
              enterKeyHint={isMobileKeyboardDevice() ? 'enter' : 'send'}
              onChange={(e) => {
                setDraftPrompt(e.target.value);
                autoResizeTextarea(e.currentTarget, 160);
              }}
              onKeyDown={(e) => {
                if (shouldSubmitChatOnKeyDown(e)) {
                  e.preventDefault();
                  void handleSendEditorChat();
                }
              }}
              placeholder={
                agentMode === 'advisor'
                  ? 'Ask Ryuichi for technical advice, critique, or review (read-only)...'
                  : 'Ask Ryuichi to edit your app or ask a technical question...'
              }
              className="w-full bg-[#0D0D12] border border-white/12 rounded-xl px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/30 resize-none max-h-40 overflow-y-auto leading-snug"
            />

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <input
                  ref={localAttachInputRef}
                  type="file"
                  accept=".txt,.md,.json,.ts,.tsx,.js,.jsx,.css,.html"
                  onChange={handleAttachLocalFile}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => localAttachInputRef.current?.click()}
                  title="Attach file snippet"
                  className="min-h-[34px] px-2.5 rounded-full bg-[#131318] border border-white/12 hover:border-white/30 text-[11px] text-zinc-200 inline-flex items-center gap-1.5 shrink-0"
                >
                  <Paperclip className="w-3.5 h-3.5" />
                  <span>Add File</span>
                </button>
                <button
                  type="button"
                  onClick={() => setRefPickerOpen(true)}
                  title="Attach from Reference Library"
                  className="min-h-[34px] px-2.5 rounded-full bg-[#131318] border border-white/12 hover:border-white/30 text-[11px] text-zinc-200 inline-flex items-center gap-1.5 shrink-0"
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  <span>Use Ref.</span>
                </button>
              </div>

              <button
                type="submit"
                disabled={!draftPrompt.trim() || sendingChat}
                aria-label={
                  agentMode === 'advisor'
                    ? 'Ask Ryuichi for technical advice'
                    : 'Send development instruction'
                }
                className="w-9 h-9 rounded-full bg-white text-black hover:bg-zinc-200 disabled:opacity-40 flex items-center justify-center shrink-0 transition-colors"
              >
                {sendingChat ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
              </button>
            </div>
          </form>
        </>
      )}
    </div>
  );

  const renderCodeViewer = (onBackToTree?: () => void) => (
    <div className="flex flex-col h-full min-h-0 bg-[#08080B]">
      {/* File Viewer Header */}
      <div className="px-2.5 py-2 border-b border-white/10 flex items-center justify-between gap-2 shrink-0 bg-[#0B0B0F]">
        <div className="flex items-center gap-1.5 min-w-0">
          {onBackToTree && (
            <button
              type="button"
              onClick={onBackToTree}
              className="min-h-[30px] px-2 rounded-lg bg-[#141419] border border-white/12 text-[11px] text-zinc-200 hover:text-white inline-flex items-center gap-1 shrink-0"
            >
              <ArrowLeft className="w-3 h-3" />
              <span>Files</span>
            </button>
          )}
          <FileCode2 className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
          <span className="text-xs font-mono text-white truncate">
            {fileData ? fileData.path : selectedFilePath || 'Select a file'}
          </span>
          {hasUnsavedCodeDraft && (
            <span className="w-2 h-2 rounded-full bg-amber-300 shrink-0" title="Unsaved draft" />
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {fileData && (
            <>
              <button
                type="button"
                onClick={() => setCodeViewMode(codeViewMode === 'edit' ? 'view' : 'edit')}
                className={`min-h-[28px] px-2 rounded-lg text-[11px] font-medium border transition-colors ${
                  codeViewMode === 'edit'
                    ? 'bg-white text-black border-white'
                    : 'border-white/15 text-zinc-300 hover:text-white'
                }`}
              >
                {codeViewMode === 'edit' ? 'View' : 'Edit'}
              </button>
              {typeof fileData.previousContent === 'string' && (
                <button
                  type="button"
                  onClick={() => setCodeViewMode(codeViewMode === 'diff' ? 'view' : 'diff')}
                  className={`min-h-[28px] px-2 rounded-lg text-[11px] font-medium border transition-colors ${
                    codeViewMode === 'diff'
                      ? 'bg-white text-black border-white'
                      : 'border-white/15 text-zinc-300 hover:text-white'
                  }`}
                >
                  Diff
                </button>
              )}
              {codeViewMode === 'edit' && (
                <button
                  type="button"
                  disabled={savingFile}
                  onClick={() => void handleSaveCurrentFile()}
                  className="min-h-[28px] px-2.5 rounded-lg bg-white text-black text-[11px] font-semibold hover:bg-zinc-200 disabled:opacity-50"
                >
                  {savingFile ? 'Saving...' : 'Save'}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(fileData.content);
                  setCopiedCode(true);
                  window.setTimeout(() => setCopiedCode(false), 1800);
                }}
                aria-label="Copy file content"
                className="w-7 h-7 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 flex items-center justify-center"
              >
                {copiedCode ? <Check className="w-3.5 h-3.5 text-white" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => setDeleteFileConfirmOpen(true)}
                aria-label="Delete file"
                title="Delete file"
                className="w-7 h-7 rounded-lg text-zinc-400 hover:text-red-300 hover:bg-white/10 flex items-center justify-center"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setFullScreenTab(fullScreenTab === 'files' ? null : 'files')}
            aria-label={fullScreenTab === 'files' ? 'Exit full screen files' : 'Expand files full screen'}
            className="w-7 h-7 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 flex items-center justify-center"
          >
            {fullScreenTab === 'files' ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Code Content Area */}
      <div className="flex-1 min-h-0 overflow-auto bg-[#060608]">
        {fileLoading ? (
          <div className="h-full flex items-center justify-center gap-2 text-xs text-zinc-400">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Loading file...</span>
          </div>
        ) : fileError ? (
          <div className="p-4 text-xs text-red-300">{fileError}</div>
        ) : !fileData ? (
          <div className="h-full flex items-center justify-center p-4 text-xs text-zinc-500">
            Select any project file to inspect or edit source code.
          </div>
        ) : codeViewMode === 'edit' ? (
          <textarea
            value={codeDraft}
            onChange={(e) => setCodeDraft(e.target.value)}
            spellCheck={false}
            className="w-full h-full min-h-[240px] bg-[#060608] text-zinc-100 font-mono text-xs leading-[1.6] p-3 focus:outline-none resize-none"
          />
        ) : codeViewMode === 'diff' && typeof fileData.previousContent === 'string' ? (
          <div className="p-3 font-mono text-[11px] space-y-1">
            <p className="text-zinc-400 mb-2">Previous vs Current ({fileData.path})</p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              <div className="rounded-xl border border-red-500/25 bg-red-950/15 p-2.5 overflow-x-auto">
                <p className="text-[10px] text-red-300 mb-1">Before</p>
                <pre className="whitespace-pre text-zinc-300">{fileData.previousContent}</pre>
              </div>
              <div className="rounded-xl border border-emerald-500/25 bg-emerald-950/15 p-2.5 overflow-x-auto">
                <p className="text-[10px] text-emerald-300 mb-1">After</p>
                <pre className="whitespace-pre text-zinc-100">{fileData.content}</pre>
              </div>
            </div>
          </div>
        ) : (
          <div className="py-2">
            <CodeSyntaxView code={fileData.content} language={fileData.language} />
          </div>
        )}
      </div>
    </div>
  );

  const renderFilesPanel = (splitMode: boolean, paneMode: 'tree' | 'code', setPaneMode: (m: 'tree' | 'code') => void) => (
    <div className="flex flex-col h-full min-h-0 bg-[#09090C] border border-white/10 rounded-2xl overflow-hidden">
      {splitMode ? (
        <div className="grid grid-cols-[240px_1fr] flex-1 min-h-0 divide-x divide-white/10">
          <FileTreePanel
            tree={tree}
            selectedPath={selectedFilePath}
            onSelectFile={(p) => void openFile(p, false)}
            onRefreshTree={() => void refreshTreeOnly()}
            onCreateNewFile={() => setNewFileModalOpen(true)}
            isFullScreen={fullScreenTab === 'files'}
            onToggleFullScreen={() => setFullScreenTab(fullScreenTab === 'files' ? null : 'files')}
          />
          {renderCodeViewer()}
        </div>
      ) : paneMode === 'tree' ? (
        <div className="flex flex-col h-full min-h-0">
          <div className="flex-1 min-h-0">
            <FileTreePanel
              tree={tree}
              selectedPath={selectedFilePath}
              onSelectFile={(p) => void openFile(p, true)}
              onRefreshTree={() => void refreshTreeOnly()}
              onCreateNewFile={() => setNewFileModalOpen(true)}
              isFullScreen={fullScreenTab === 'files'}
              onToggleFullScreen={() => setFullScreenTab(fullScreenTab === 'files' ? null : 'files')}
            />
          </div>
          {selectedFilePath && (
            <button
              type="button"
              onClick={() => setPaneMode('code')}
              className="shrink-0 px-3 py-2 border-t border-white/10 bg-[#0E0E13] hover:bg-white/[0.06] flex items-center justify-between gap-2 text-xs text-white"
            >
              <span className="truncate font-mono">{selectedFilePath}</span>
              <span className="text-[11px] text-zinc-300 shrink-0">View Code →</span>
            </button>
          )}
        </div>
      ) : (
        renderCodeViewer(() => setPaneMode('tree'))
      )}
    </div>
  );

  const renderWorkingFeedbackBody = () => (
    <div className="space-y-2.5">
      {/* Status Headline Card */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2.5 min-w-0">
          {workingState.status === 'running' ? (
            <Loader2 className="w-5 h-5 text-white animate-spin shrink-0 mt-0.5" />
          ) : workingState.status === 'failed' ? (
            <AlertCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
          ) : (
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
          )}
          <div className="min-w-0">
            <p className="text-xs font-semibold text-white truncate">
              {workingState.status === 'running'
                ? workingState.taskTitle
                : workingState.status === 'failed'
                ? 'Operation Failed'
                : workingState.lastBuildStatus === 'success'
                ? 'Build successful!'
                : 'Workspace Ready'}
            </p>
            <p className="text-[11px] text-zinc-400 leading-snug mt-0.5">
              {workingState.resultSummary || workingState.currentOperation}
            </p>
          </div>
        </div>
        {workingState.lastBuildAt && (
          <span className="text-[10px] font-mono text-zinc-500 shrink-0">
            {new Date(workingState.lastBuildAt).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            })}
          </span>
        )}
      </div>

      {/* Real Progress Bar */}
      {(workingState.active || workingState.steps.length > 0) && (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[10px] font-mono text-zinc-400">
            <span>Progress</span>
            <span className="tabular-nums">{workingState.progress}%</span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
            <div
              className={`h-full rounded-full transition-[width] duration-300 ${
                workingState.status === 'failed' ? 'bg-red-400' : 'bg-white'
              }`}
              style={{ width: `${Math.max(4, Math.min(100, workingState.progress))}%` }}
            />
          </div>
        </div>
      )}

      {/* Summary Lines */}
      <div className="space-y-1 text-[11px] text-zinc-300 pt-0.5">
        <div className="flex items-center gap-2">
          <FolderGit2 className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
          <span>
            {activeChanges.length} file{activeChanges.length === 1 ? '' : 's'} modified
          </span>
        </div>
        {workingState.inspectedFiles.length > 0 && (
          <div className="flex items-center gap-2">
            <History className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
            <span className="truncate">
              Inspected: {workingState.inspectedFiles.slice(0, 3).join(', ')}
            </span>
          </div>
        )}
        <div className="flex items-center gap-2">
          <CheckCircle2 className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
          <span>
            {workingState.lastBuildStatus === 'failed'
              ? 'Build errors detected'
              : workingState.lastBuildStatus === 'success'
              ? 'No errors found'
              : 'Run build check to verify'}
          </span>
        </div>
      </div>

      {/* Steps List */}
      {workingState.steps.length > 0 && (
        <div className="pt-1 border-t border-white/10 space-y-1">
          {workingState.steps.map((st) => (
            <div key={st.id} className="flex items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-2 min-w-0">
                {st.status === 'completed' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-white shrink-0" />
                ) : st.status === 'failed' ? (
                  <AlertCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
                ) : st.status === 'running' ? (
                  <Loader2 className="w-3.5 h-3.5 text-white animate-spin shrink-0" />
                ) : (
                  <span className="w-3 h-3 rounded-full border border-white/25 inline-block shrink-0" />
                )}
                <span className="text-zinc-200 truncate">{st.label}</span>
              </div>
              {st.detail && (
                <span className="text-[10px] font-mono text-zinc-500 truncate max-w-[140px]">
                  {st.detail}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );

  const renderWorkingFeedbackPanel = () => (
    <div className="flex flex-col h-full min-h-0 bg-[#09090C] border border-white/10 rounded-2xl overflow-hidden">
      <div className="px-3 py-2 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <History className="w-4 h-4 text-zinc-300 shrink-0" />
          <span className="text-xs font-semibold text-white truncate">Working Feedback</span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            disabled={workingState.lastBuildStatus === 'running'}
            onClick={() => void handleRunBuild()}
            title="Run TypeScript & Vite build check"
            className="min-h-[26px] px-2 rounded-lg border border-white/15 hover:border-white/30 text-[10px] font-medium text-zinc-200 inline-flex items-center gap-1 disabled:opacity-40"
          >
            <Play className="w-2.5 h-2.5" />
            <span>Build</span>
          </button>
          <button
            type="button"
            onClick={() => setFullScreenTab(fullScreenTab === 'feedback' ? null : 'feedback')}
            aria-label={fullScreenTab === 'feedback' ? 'Exit full screen feedback' : 'Expand working feedback'}
            className="w-7 h-7 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 flex items-center justify-center"
          >
            {fullScreenTab === 'feedback' ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-3">{renderWorkingFeedbackBody()}</div>
    </div>
  );

  const renderConsolePanel = () => (
    <div className="flex flex-col h-full min-h-0 bg-[#09090C] border border-white/10 rounded-2xl overflow-hidden">
      <div className="px-3 py-2 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Terminal className="w-4 h-4 text-zinc-300 shrink-0" />
          <span className="text-xs font-semibold text-white truncate">Console</span>
          {consoleErrorCount > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-red-500/15 border border-red-500/35 text-[10px] font-mono text-red-300 shrink-0">
              {consoleErrorCount} err
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void handleClearConsole()}
            className="min-h-[26px] px-2.5 rounded-lg bg-[#141418] border border-white/12 hover:border-white/30 text-[11px] text-zinc-300 hover:text-white"
          >
            Clear
          </button>
          <button
            type="button"
            onClick={() => setFullScreenTab(fullScreenTab === 'console' ? null : 'console')}
            aria-label={fullScreenTab === 'console' ? 'Exit full screen console' : 'Expand console full screen'}
            className="w-7 h-7 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 flex items-center justify-center"
          >
            {fullScreenTab === 'console' ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      <div
        ref={consoleScrollRef}
        className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-1 font-mono text-[11px]"
      >
        {consoleLogs.length === 0 ? (
          <p className="text-zinc-500 p-2">Console empty.</p>
        ) : (
          consoleLogs.map((log) => (
            <div key={log.id} className="flex items-start gap-2 leading-snug">
              <span
                className={`w-1.5 h-1.5 rounded-full mt-1.5 shrink-0 ${
                  log.level === 'error'
                    ? 'bg-red-400'
                    : log.level === 'warn'
                    ? 'bg-amber-300'
                    : log.level === 'success'
                    ? 'bg-emerald-400'
                    : 'bg-zinc-400'
                }`}
              />
              <span className="text-zinc-500 tabular-nums shrink-0">{log.timestamp}</span>
              <span
                className={`break-words ${
                  log.level === 'error'
                    ? 'text-red-300'
                    : log.level === 'warn'
                    ? 'text-amber-200'
                    : log.level === 'success'
                    ? 'text-white'
                    : 'text-zinc-300'
                }`}
              >
                {log.message}
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  );

  // ===========================================================================
  // RENDER FULL-SCREEN WORKSPACE OVERLAY
  // ===========================================================================
  return (
    <div
      className="fixed inset-0 z-50 bg-[#050507] text-white flex flex-col h-[100dvh] w-screen overflow-hidden"
      role="region"
      aria-label="Editor President AI Workspace"
    >
      {/* Top Header Bar (Adapts cleanly to Mobile Portrait & Landscape) */}
      <header className="shrink-0 border-b border-white/10 bg-[#070709] px-2.5 sm:px-4 py-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
          <button
            type="button"
            onClick={handleDoneEditClick}
            aria-label="Return to Settings"
            className="min-h-[38px] min-w-[38px] rounded-full bg-[#111116] border border-white/15 hover:border-white/30 flex items-center justify-center text-white shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <BrandBrainMark className="w-7 h-7 sm:w-8 sm:h-8 text-white shrink-0" />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-sm sm:text-base font-semibold tracking-tight text-white truncate">
                Editor President AI
              </h1>
              {lastSavedAt && (
                <span className="hidden md:inline text-[10px] font-mono text-zinc-500 shrink-0">
                  Saved {new Date(lastSavedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              )}
            </div>
            <p className="text-[11px] text-zinc-400 truncate hidden sm:block">
              Edit, preview, and improve your app with AI assistance.
            </p>
          </div>
        </div>

        {/* Top-Right Controls: Preview Mode, Save Project, Done Edit */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 relative">
          {/* Preview Mode Control */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setPreviewMenuOpen((p) => !p)}
              className="min-h-[36px] px-2.5 sm:px-3 rounded-full bg-[#111116] border border-white/15 hover:border-white/30 text-xs font-medium text-white inline-flex items-center gap-1.5 shrink-0"
            >
              {previewDevice === 'mobile' ? (
                <Smartphone className="w-3.5 h-3.5" />
              ) : (
                <Monitor className="w-3.5 h-3.5" />
              )}
              <span className="hidden md:inline">Preview Mode</span>
              <ChevronDown className="w-3 h-3 text-zinc-400 hidden sm:inline" />
            </button>

            {previewMenuOpen && (
              <div className="absolute right-0 top-11 w-48 rounded-2xl bg-[#101015] border border-white/15 shadow-2xl p-1.5 z-50 space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    setPreviewDevice('mobile');
                    if (!isLandscape) setPortraitTab('preview');
                    setPreviewMenuOpen(false);
                  }}
                  className="w-full px-3 py-2 rounded-xl text-left text-xs text-white hover:bg-white/10 flex items-center justify-between"
                >
                  <span>Mobile Preview</span>
                  {previewDevice === 'mobile' && <Check className="w-3.5 h-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPreviewDevice('desktop');
                    if (!isLandscape) setPortraitTab('preview');
                    setPreviewMenuOpen(false);
                  }}
                  className="w-full px-3 py-2 rounded-xl text-left text-xs text-white hover:bg-white/10 flex items-center justify-between"
                >
                  <span>Desktop Preview</span>
                  {previewDevice === 'desktop' && <Check className="w-3.5 h-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPreviewMenuOpen(false);
                    void handleRunBuild();
                  }}
                  className="w-full px-3 py-2 rounded-xl text-left text-xs text-zinc-300 hover:text-white hover:bg-white/10 border-t border-white/10 pt-2"
                >
                  Build &amp; Refresh Preview
                </button>
              </div>
            )}
          </div>

          {/* Save Project Button */}
          <button
            type="button"
            disabled={savingProject}
            onClick={() => void handleSaveProject()}
            className="min-h-[36px] px-2.5 sm:px-3 rounded-full bg-[#111116] border border-white/15 hover:border-white/30 text-xs font-medium text-white inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50"
          >
            {savingProject ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Save className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">Save Project</span>
            {hasUnsavedCodeDraft && <span className="w-1.5 h-1.5 rounded-full bg-amber-300" />}
          </button>

          {/* Done Edit Primary White Button */}
          <button
            type="button"
            onClick={handleDoneEditClick}
            className="min-h-[36px] px-3 sm:px-4 rounded-full bg-white text-black hover:bg-zinc-200 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
          >
            <Check className="w-3.5 h-3.5 stroke-[2.5]" />
            <span>Done Edit</span>
          </button>
        </div>
      </header>

      {/* Transient Notice Toast */}
      {noticeBanner && (
        <div className="shrink-0 px-3 py-1.5 bg-[#121218] border-b border-white/15 text-xs text-white flex items-center justify-between gap-2">
          <span className="truncate">{noticeBanner}</span>
          <button type="button" onClick={() => setNoticeBanner('')} className="text-zinc-400 hover:text-white">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Portrait Workspace Tabs (hidden when Landscape or when in Full-Screen Mode) */}
      {!isLandscape && !fullScreenTab && (
        <div className="shrink-0 px-2.5 py-2 border-b border-white/10 bg-[#060608] flex items-center gap-1.5 overflow-x-auto">
          {(
            [
              { id: 'chat', label: 'Chat', icon: Sparkles },
              {
                id: 'files',
                label: `Files${activeChanges.length > 0 ? ` (${activeChanges.length})` : ''}`,
                icon: FileCode2,
              },
              { id: 'preview', label: 'Preview', icon: Smartphone },
              { id: 'feedback', label: 'Feedback', icon: History },
              {
                id: 'console',
                label: `Console${consoleErrorCount > 0 ? ` (${consoleErrorCount})` : ''}`,
                icon: Terminal,
              },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = portraitTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setPortraitTab(tab.id)}
                className={`min-h-[38px] px-3 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-[#17171D] border-white/40 text-white shadow-[0_0_14px_rgba(255,255,255,0.08)]'
                    : 'bg-[#0B0B0F] border-white/10 text-zinc-400 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Main Workspace Area */}
      <div className="flex-1 min-h-0 p-2 sm:p-2.5 flex flex-col overflow-hidden">
        {loading ? (
          <div className="flex-1 flex items-center justify-center gap-2 text-xs text-zinc-400">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Loading Editor President AI workspace...</span>
          </div>
        ) : fullScreenTab ? (
          /* FULL-SCREEN MODE FOR ANY TAB */
          <div className="flex-1 min-h-0 flex flex-col">
            {fullScreenTab === 'chat' && renderChatPanel(false)}
            {fullScreenTab === 'files' &&
              renderFilesPanel(isLandscape, portraitFilesPane, setPortraitFilesPane)}
            {fullScreenTab === 'preview' && (
              <div className="flex-1 min-h-0 border border-white/10 rounded-2xl overflow-hidden">
                <AppPreviewPanel
                  previewDevice={previewDevice}
                  onChangeDevice={setPreviewDevice}
                  workingState={workingState}
                  onTriggerBuildRefresh={() => void handleRunBuild()}
                  isFullScreen
                  onToggleFullScreen={() => setFullScreenTab(null)}
                />
              </div>
            )}
            {fullScreenTab === 'feedback' && renderWorkingFeedbackPanel()}
            {fullScreenTab === 'console' && renderConsolePanel()}
          </div>
        ) : isLandscape ? (
          /* LANDSCAPE MOBILE & DESKTOP MULTI-PANEL WORKSPACE (Matches First Reference Image) */
          <div className="flex-1 min-h-0 grid grid-cols-[minmax(220px,1.08fr)_minmax(210px,1fr)_minmax(230px,1.05fr)] gap-2 overflow-hidden">
            {/* Left Column: Ryuichi AI Chat / Tasks / Changes */}
            <div className="min-h-0 flex flex-col overflow-hidden">{renderChatPanel(true)}</div>

            {/* Middle Column: Project Files / Code Viewer (Top) + Working Feedback (Bottom) */}
            <div className="min-h-0 flex flex-col gap-2 overflow-hidden">
              <div className="flex-[1.55] min-h-0 flex flex-col overflow-hidden">
                {renderFilesPanel(false, landscapeFilesPane, setLandscapeFilesPane)}
              </div>
              <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                {renderWorkingFeedbackPanel()}
              </div>
            </div>

            {/* Right Column: Live App Preview (Top) + Console (Bottom) */}
            <div className="min-h-0 flex flex-col gap-2 overflow-hidden">
              <div className="flex-[1.9] min-h-0 border border-white/10 rounded-2xl overflow-hidden flex flex-col">
                <AppPreviewPanel
                  previewDevice={previewDevice}
                  onChangeDevice={setPreviewDevice}
                  workingState={workingState}
                  onTriggerBuildRefresh={() => void handleRunBuild()}
                  isFullScreen={false}
                  onToggleFullScreen={() => setFullScreenTab('preview')}
                />
              </div>
              <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                {renderConsolePanel()}
              </div>
            </div>
          </div>
        ) : (
          /* PORTRAIT MOBILE OPTIMIZED WORKSPACE (Matches Second Reference Image Hierarchy) */
          <div className="flex-1 min-h-0 flex flex-col gap-2 overflow-hidden">
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              {portraitTab === 'chat' && renderChatPanel(false)}
              {portraitTab === 'files' &&
                renderFilesPanel(false, portraitFilesPane, setPortraitFilesPane)}
              {portraitTab === 'preview' && (
                <div className="flex-1 min-h-0 border border-white/10 rounded-2xl overflow-hidden">
                  <AppPreviewPanel
                    previewDevice={previewDevice}
                    onChangeDevice={setPreviewDevice}
                    workingState={workingState}
                    onTriggerBuildRefresh={() => void handleRunBuild()}
                    isFullScreen={false}
                    onToggleFullScreen={() => setFullScreenTab('preview')}
                  />
                </div>
              )}
              {portraitTab === 'feedback' && renderWorkingFeedbackPanel()}
              {portraitTab === 'console' && renderConsolePanel()}
            </div>

            {/* Compact Live Feedback & Console Strip in Portrait Chat (Tap to switch cleanly) */}
            {portraitTab === 'chat' && (
              <div className="shrink-0 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setPortraitTab('feedback')}
                  className="px-3 py-2 rounded-xl bg-[#0B0B0F] border border-white/10 hover:border-white/25 text-left flex items-center justify-between gap-2 min-w-0"
                >
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold text-white truncate">Working Feedback</p>
                    <p className="text-[10px] text-zinc-400 truncate">
                      {workingState.active
                        ? `${workingState.progress}% · ${workingState.currentOperation}`
                        : workingState.lastBuildStatus === 'success'
                        ? 'Build ready'
                        : `${activeChanges.length} modified`}
                    </p>
                  </div>
                  {workingState.status === 'failed' ? (
                    <AlertCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5 text-zinc-300 shrink-0" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setPortraitTab('console')}
                  className="px-3 py-2 rounded-xl bg-[#0B0B0F] border border-white/10 hover:border-white/25 text-left flex items-center justify-between gap-2 min-w-0"
                >
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold text-white truncate">Console</p>
                    <p className="text-[10px] text-zinc-400 truncate">
                      {consoleLogs[consoleLogs.length - 1]?.message || 'Ready'}
                    </p>
                  </div>
                  <Terminal className="w-3.5 h-3.5 text-zinc-300 shrink-0" />
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Reference Library Picker Modal */}
      <StudioModal
        open={refPickerOpen}
        onClose={() => setRefPickerOpen(false)}
        title="Use Reference in Editor"
        subtitle="Attach stored research or architecture notes for Ryuichi"
        maxWidth="max-w-md"
      >
        <div className="space-y-3">
          <input
            type="text"
            value={refSearchQuery}
            onChange={(e) => setRefSearchQuery(e.target.value)}
            placeholder="Filter Reference Library..."
            className="w-full min-h-[40px] bg-[#060608] border border-white/15 rounded-xl px-3 text-xs text-white focus:outline-none"
          />
          <div className="max-h-64 overflow-y-auto space-y-1.5">
            {availableRefs.length === 0 ? (
              <p className="text-xs text-zinc-500 py-4 text-center">No matching references.</p>
            ) : (
              availableRefs.map((ref) => {
                const selected = selectedRefIds.includes(ref.id);
                return (
                  <button
                    key={ref.id}
                    type="button"
                    onClick={() =>
                      setSelectedRefIds((prev) =>
                        selected ? prev.filter((x) => x !== ref.id) : [...prev, ref.id]
                      )
                    }
                    className={`w-full p-2.5 rounded-xl border text-left flex items-center justify-between gap-2 ${
                      selected
                        ? 'bg-white/10 border-white/40 text-white'
                        : 'bg-[#09090D] border-white/10 text-zinc-300 hover:border-white/25'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-medium truncate">{ref.title}</p>
                      <p className="text-[10px] text-zinc-400 truncate">{ref.category}</p>
                    </div>
                    {selected && <Check className="w-4 h-4 text-white shrink-0" />}
                  </button>
                );
              })
            )}
          </div>
          <button
            type="button"
            onClick={() => setRefPickerOpen(false)}
            className="w-full min-h-[40px] rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200"
          >
            Done
          </button>
        </div>
      </StudioModal>

      {/* New File Modal */}
      <StudioModal
        open={newFileModalOpen}
        onClose={() => {
          setNewFileModalOpen(false);
          setNewFileError('');
        }}
        title="Create Workspace File"
        subtitle="Creates a real file inside the project workspace"
        maxWidth="max-w-sm"
      >
        <form onSubmit={(e) => void handleCreateFile(e)} className="space-y-3">
          <div>
            <label className="block text-xs text-zinc-400 mb-1">Relative File Path</label>
            <input
              type="text"
              value={newFilePathInput}
              onChange={(e) => setNewFilePathInput(e.target.value)}
              placeholder="src/components/features/Example.tsx"
              autoFocus
              className="w-full min-h-[42px] bg-[#060608] border border-white/15 rounded-xl px-3 text-xs font-mono text-white focus:outline-none"
            />
          </div>
          {newFileError && <p className="text-xs text-red-300">{newFileError}</p>}
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setNewFileModalOpen(false)}
              className="min-h-[38px] px-4 rounded-full border border-white/15 text-xs text-zinc-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="min-h-[38px] px-4 rounded-full bg-white text-black text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              <span>Create File</span>
            </button>
          </div>
        </form>
      </StudioModal>

      {/* Delete File Confirmation */}
      <ConfirmDialog
        open={deleteFileConfirmOpen}
        title="Delete Workspace File"
        message={`Delete "${fileData?.path}" from the project? A rollback snapshot will still be kept in Changes history.`}
        confirmLabel="Delete File"
        destructive
        onConfirm={() => {
          setDeleteFileConfirmOpen(false);
          void handleDeleteCurrentFile();
        }}
        onCancel={() => setDeleteFileConfirmOpen(false)}
      />

      {/* Done Edit Unsaved Changes Guard */}
      <StudioModal
        open={unsavedExitConfirmOpen}
        onClose={() => setUnsavedExitConfirmOpen(false)}
        title="Unsaved Editor Changes"
        subtitle="Protect your work before returning to Settings"
        maxWidth="max-w-sm"
      >
        <div className="space-y-4">
          <p className="text-xs text-zinc-300 leading-relaxed">
            {hasUnsavedCodeDraft
              ? `You have unsaved edits in ${fileData?.path}. Save before closing Editor President AI?`
              : 'An operation is currently active. Returning to Settings preserves completed project files, but you may wait or save first.'}
          </p>
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={async () => {
                const ok = await handleSaveProject();
                if (ok) {
                  setUnsavedExitConfirmOpen(false);
                  onClose();
                }
              }}
              className="w-full min-h-[42px] rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200"
            >
              Save Changes &amp; Return to Settings
            </button>
            <button
              type="button"
              onClick={() => {
                setUnsavedExitConfirmOpen(false);
                onClose();
              }}
              className="w-full min-h-[40px] rounded-full border border-red-500/40 text-xs text-red-300 hover:bg-red-950/30"
            >
              Discard Unsaved Draft &amp; Exit
            </button>
            <button
              type="button"
              onClick={() => setUnsavedExitConfirmOpen(false)}
              className="w-full min-h-[40px] rounded-full border border-white/15 text-xs text-zinc-300 hover:text-white"
            >
              Keep Editing
            </button>
          </div>
        </div>
      </StudioModal>
    </div>
  );
};
