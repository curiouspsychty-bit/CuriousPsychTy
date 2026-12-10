import React, { useMemo, useState, useEffect } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowUpRight,
  BarChart3,
  Bell,
  BookOpen,
  Check,
  ChevronDown,
  Clapperboard,
  FileText,
  FolderKanban,
  HelpCircle,
  Home,
  Image as ImageIcon,
  Info,
  Loader2,
  MoreHorizontal,
  Plus,
  RotateCcw,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  Upload,
  User,
  X,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext.tsx';
import type { AiAgentRole, NavSection } from '../../types/studio.ts';
import { BrandBrainMark, CreatorPortraitAvatar } from '../artwork/MonochromeHeroArt.tsx';
import { StudioModal } from '../ui/StudioPrimitives.tsx';
import { formatRelativeDate } from '../../utils/studioUtils.ts';
import { EditorPresidentWorkspace } from '../editor/EditorPresidentWorkspace.tsx';
import { PWAInstallButton } from '../ui/PWAInstallButton.tsx';

const FALLBACK_WEB_APP_URL =
  'https://ais-dev-f5qmwpkoh5mmmtg2x6fgxn-763701182866.asia-northeast1.run.app';

function getActiveWebAppUrl(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  return FALLBACK_WEB_APP_URL;
}

interface NavItem {
  id: NavSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

export const ALL_NAV_ITEMS: NavItem[] = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'assistant', label: 'Ryuichi', icon: Sparkles },
  { id: 'references', label: 'Reference Library', icon: BookOpen },
  { id: 'projects', label: 'Project Manager', icon: FolderKanban },
  { id: 'scripts', label: 'Script Lab', icon: FileText },
  { id: 'storyboards', label: 'Storyboard Studio', icon: Clapperboard },
  { id: 'thumbnails', label: 'Thumbnail Lab', icon: ImageIcon },
  { id: 'analytics', label: 'YouTube Analytics', icon: BarChart3 },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const AGENT_ROLE_LABEL: Record<AiAgentRole, string> = {
  main: 'Ryuichi',
  script: 'Script AI',
  thumbnail: 'Thumbnail AI',
  storyboard: 'Storyboard AI',
  reference: 'Reference AI',
  analytics: 'YouTube AI',
};

const TOOL_MODULE_MAP: Record<string, NavSection> = {
  generateThumbnail: 'thumbnails',
  refineThumbnail: 'thumbnails',
  critiqueThumbnail: 'thumbnails',
  createScript: 'scripts',
  improveScriptWithAi: 'scripts',
  updateScript: 'scripts',
  restoreVersion: 'scripts',
  createStoryboardFromScript: 'storyboards',
  renderStoryboardFrame: 'storyboards',
  analyzeYouTubeChannel: 'analytics',
  analyzeYouTubeVideo: 'analytics',
  searchReferences: 'references',
  summarizeOrAnalyzeReference: 'references',
  findDuplicates: 'references',
  findProject: 'projects',
  getProjectDetails: 'projects',
  createProject: 'projects',
  organizeProjectAssets: 'projects',
};

export const StudioLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    store,
    activeSection,
    navigateTo,
    markAllNotificationsRead,
    setSelectedProjectId,
    updateSettings,
    saveStatus,
    saveError,
    saveNow,
    tasks,
    activeTaskCount,
    clearFinishedTasks,
    cancelTask,
    cancellingTaskIds,
    decideApproval,
    restoreArchivedAsset,
    editorWorkspaceOpen,
    closeEditorWorkspace,
  } = useStudio();

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [tasksOpen, setTasksOpen] = useState(false);
  const [taskDrawerTab, setTaskDrawerTab] = useState<'runs' | 'approvals' | 'audit'>('runs');
  const [decidingApprovalId, setDecidingApprovalId] = useState<string | null>(null);
  const [approvalFeedback, setApprovalFeedback] = useState('');
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [mobileCreateOpen, setMobileCreateOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);

  const pendingApprovals = useMemo(
    () => (store.approvalRequests ?? []).filter((a) => a.status === 'pending'),
    [store.approvalRequests]
  );
  const recentRuns = useMemo(
    () => (store.orchestrationRuns ?? []).slice(0, 15),
    [store.orchestrationRuns]
  );
  const recentAudits = useMemo(
    () => (store.auditLogs ?? []).slice(0, 40),
    [store.auditLogs]
  );

  const unreadCount = store.notifications.filter((n) => !n.read).length;
  const activeNavLabel = ALL_NAV_ITEMS.find((i) => i.id === activeSection)?.label ?? 'Home';

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const results: Array<{
      id: string;
      type: string;
      title: string;
      subtitle: string;
      onSelect: () => void;
    }> = [];

    for (const p of store.projects) {
      if (p.archivedAt) continue;
      if (p.title.toLowerCase().includes(q) || p.description.toLowerCase().includes(q)) {
        results.push({
          id: p.id,
          type: 'Project',
          title: p.title,
          subtitle: `${p.category} · ${p.status}`,
          onSelect: () => navigateTo('projects', { projectId: p.id }),
        });
      }
    }
    for (const r of store.references) {
      if (r.archivedAt) continue;
      if (
        r.title.toLowerCase().includes(q) ||
        r.creator.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q) ||
        r.tags.some((t) => t.toLowerCase().includes(q))
      ) {
        results.push({
          id: r.id,
          type: 'Reference',
          title: r.title,
          subtitle: `${r.category} · ${r.creator}`,
          onSelect: () => navigateTo('references', { referenceId: r.id }),
        });
      }
    }
    for (const s of store.scripts) {
      if (s.archivedAt) continue;
      if (
        s.title.toLowerCase().includes(q) ||
        s.topic.toLowerCase().includes(q) ||
        s.content.toLowerCase().includes(q)
      ) {
        results.push({
          id: s.id,
          type: 'Script',
          title: s.title,
          subtitle: `${s.videoType} · ${s.status}`,
          onSelect: () => navigateTo('scripts', { scriptId: s.id }),
        });
      }
    }
    for (const th of store.thumbnailConcepts) {
      if (th.archivedAt) continue;
      if (th.title.toLowerCase().includes(q) || th.textOverlay.toLowerCase().includes(q)) {
        results.push({
          id: th.id,
          type: 'Thumbnail',
          title: th.title,
          subtitle: th.videoTopic,
          onSelect: () => navigateTo('thumbnails', { thumbnailId: th.id }),
        });
      }
    }
    for (const n of store.notes) {
      if (n.archivedAt) continue;
      if (n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q)) {
        results.push({
          id: n.id,
          type: 'Note',
          title: n.title,
          subtitle: n.content.slice(0, 64),
          onSelect: () => navigateTo('home'),
        });
      }
    }
    return results.slice(0, 14);
  }, [searchQuery, store, navigateTo]);

  const handleNavClick = (id: NavSection) => {
    if (id === 'projects') {
      setSelectedProjectId(null);
    }
    setMobileMoreOpen(false);
    navigateTo(id);
  };

  const isMoreSectionActive = ['assistant', 'references', 'scripts', 'storyboards', 'thumbnails'].includes(
    activeSection
  );

  const isAssistantFullScreen = activeSection === 'assistant';

  return (
    <div
      className={`bg-[#060607] text-white flex flex-col lg:flex-row ${
        isAssistantFullScreen ? 'h-[100dvh] overflow-hidden' : 'min-h-screen'
      }`}
    >
      {/* Desktop Persistent Left Sidebar — 9 First-Class Modules */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-white/[0.08] bg-[#070708] z-30">
        <div className="px-5 pt-6 pb-5 flex items-center gap-3 shrink-0">
          <BrandBrainMark className="w-8 h-8 text-white shrink-0" />
          <div className="leading-[1.12]">
            <p className="font-display text-[15px] font-bold tracking-tight text-white">Personal</p>
            <p className="font-display text-[15px] font-bold tracking-tight text-white">AI Studio</p>
          </div>
        </div>

        <nav className="flex-1 px-3 py-2 space-y-1 overflow-y-auto" aria-label="Primary navigation">
          {ALL_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`w-full min-h-[42px] px-3.5 py-2.5 rounded-xl flex items-center gap-3 text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#1D1D20] text-white border border-white/[0.08]'
                    : 'text-zinc-400 hover:text-white hover:bg-white/[0.04] border border-transparent'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-white' : 'text-zinc-400'}`} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}

          <div className="pt-4 mt-4 border-t border-white/[0.08] space-y-1">
            <a
              href={getActiveWebAppUrl()}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full min-h-[40px] px-3.5 py-2 rounded-xl flex items-center justify-between gap-2 text-sm font-medium text-zinc-400 hover:text-white hover:bg-white/[0.04] transition-colors"
            >
              <span className="flex items-center gap-3 min-w-0">
                <img
                  src="/pwa-192x192.png"
                  alt="CuriousPsychTy Studio icon"
                  className="w-5 h-5 rounded-md object-cover shrink-0 border border-white/15"
                />
                <span className="truncate">Personal Web App</span>
              </span>
              <ArrowUpRight className="w-3.5 h-3.5 shrink-0 text-zinc-500" />
            </a>
            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              className="w-full min-h-[40px] px-3.5 py-2 rounded-xl flex items-center gap-3 text-sm font-medium text-zinc-400 hover:text-white hover:bg-white/[0.04] transition-colors"
            >
              <HelpCircle className="w-4 h-4 shrink-0 text-zinc-400" />
              <span>Help & Support</span>
            </button>
            <button
              type="button"
              onClick={() => setAboutOpen(true)}
              className="w-full min-h-[40px] px-3.5 py-2 rounded-xl flex items-center gap-3 text-sm font-medium text-zinc-400 hover:text-white hover:bg-white/[0.04] transition-colors"
            >
              <Info className="w-4 h-4 shrink-0 text-zinc-400" />
              <span>About</span>
            </button>
          </div>
        </nav>

        <div className="p-3.5 border-t border-white/[0.08]">
          <button
            type="button"
            onClick={() => handleNavClick('settings')}
            className="w-full p-2 rounded-xl hover:bg-white/[0.04] transition-colors flex items-center gap-3 text-left"
          >
            <div className="w-9 h-9 rounded-full border border-white/25 bg-[#232327] flex items-center justify-center shrink-0">
              <User className="w-4 h-4 text-zinc-100" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1">
                <p className="text-sm font-semibold text-white truncate">{store.settings.creatorName}</p>
                <ChevronDown className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              </div>
              <p className="text-xs text-zinc-400 truncate">Creator • Researcher</p>
            </div>
          </button>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div
        className={`flex-1 lg:pl-64 flex flex-col min-w-0 ${
          isAssistantFullScreen ? 'h-full min-h-0 overflow-hidden' : 'min-h-screen'
        }`}
      >
        {/* Global Minimal Header (omitted in General AI for full-screen conversation focus) */}
        {!isAssistantFullScreen && (
          <header className="sticky top-0 z-30 h-14 sm:h-16 bg-[#060607]/95 backdrop-blur-md border-b border-white/[0.06] px-3 sm:px-6 lg:px-8 flex items-center justify-between gap-2 sm:gap-3 shrink-0">
          {/* Mobile Brand Mark + Vertical Hairline + Stacked Uppercase PERSONAL / AI STUDIO */}
          <button
            type="button"
            onClick={() => handleNavClick('home')}
            className="lg:hidden flex items-center gap-2.5 text-left min-w-0 shrink-0"
          >
            <BrandBrainMark className="w-8 h-8 text-white shrink-0" />
            <span className="w-px h-6 bg-white/25 shrink-0" aria-hidden="true" />
            <div className="leading-[1.12] min-w-0">
              <p className="font-display text-[11px] font-bold tracking-[0.06em] uppercase text-white">
                Personal
              </p>
              <p className="font-display text-[11px] font-bold tracking-[0.06em] uppercase text-white">
                AI Studio
              </p>
            </div>
          </button>

          {/* Desktop Active Module Title */}
          <div className="hidden lg:flex items-center gap-2 min-w-0">
            <span className="text-sm font-medium text-zinc-300 truncate">{activeNavLabel}</span>
          </div>

          {/* Right Zone */}
          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            {/* Global Auto-Save Status Indicator (always visible on desktop; surfaced on mobile when saving/unsaved/error) */}
            <button
              type="button"
              onClick={() => {
                void saveNow();
              }}
              title={
                saveStatus === 'error'
                  ? saveError || 'Sync failed (saved locally) — click to retry'
                  : saveStatus === 'local'
                  ? 'Saved locally on this device — will sync automatically when back online'
                  : saveStatus === 'syncing'
                  ? 'Syncing local offline changes to cloud'
                  : 'Workspace synced (click to save now)'
              }
              className={`min-h-[34px] px-2 sm:px-2.5 rounded-full border text-xs font-medium items-center gap-1.5 transition-colors shrink-0 ${
                saveStatus === 'saved' ? 'hidden lg:flex' : 'flex'
              } ${
                saveStatus === 'error'
                  ? 'border-red-500/40 bg-red-500/10 text-red-300 hover:bg-red-500/20'
                  : saveStatus === 'local'
                  ? 'border-white/25 bg-[#151519] text-zinc-200 hover:border-white/40'
                  : saveStatus === 'unsaved'
                  ? 'border-amber-400/35 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20'
                  : saveStatus === 'saving' || saveStatus === 'syncing'
                  ? 'border-white/20 bg-white/[0.06] text-zinc-200'
                  : 'border-white/10 bg-[#101013] text-zinc-400 hover:text-white hover:border-white/25'
              }`}
            >
              {saveStatus === 'saving' || saveStatus === 'syncing' ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-zinc-200" />
                  <span className="hidden sm:inline">
                    {saveStatus === 'syncing' ? 'Syncing...' : 'Saving...'}
                  </span>
                </>
              ) : saveStatus === 'local' ? (
                <>
                  <span className="w-1.5 h-1.5 rounded-full bg-white" />
                  <span className="hidden sm:inline">Saved locally</span>
                </>
              ) : saveStatus === 'error' ? (
                <>
                  <AlertCircle className="w-3.5 h-3.5 text-red-400" />
                  <span className="hidden sm:inline">Local · Retry sync</span>
                </>
              ) : saveStatus === 'unsaved' ? (
                <>
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                  <span className="hidden sm:inline">Unsaved changes</span>
                </>
              ) : (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="hidden sm:inline">Synced</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => updateSettings({ compactDensity: !store.settings.compactDensity })}
              aria-label="Toggle workspace density"
              title={store.settings.compactDensity ? 'Switch to comfortable spacing' : 'Switch to compact density'}
              className="hidden lg:flex min-h-[38px] min-w-[38px] items-center justify-center rounded-full text-zinc-300 hover:text-white hover:bg-white/[0.06] transition-colors"
            >
              <Sun className="w-4 h-4" />
            </button>

            <PWAInstallButton variant="button" />

            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label="Global search"
              className="min-h-[40px] min-w-[40px] lg:min-h-[38px] lg:w-56 xl:w-64 lg:px-3.5 rounded-full lg:border lg:border-white/[0.08] lg:bg-[#121215] hover:border-white/25 text-zinc-300 hover:text-white flex items-center justify-center lg:justify-start gap-2.5 text-xs sm:text-sm transition-colors shrink-0"
            >
              <Search className="w-4 h-4 shrink-0 text-zinc-400" />
              <span className="hidden lg:inline text-zinc-400">Search anything...</span>
            </button>

            {/* Global Task Manager, Orchestration Runs, CEO Approval Gate & Audit Log */}
            <div
              className={`relative ${
                activeTaskCount > 0 || pendingApprovals.length > 0 ? 'block' : 'hidden lg:block'
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  setTasksOpen((prev) => !prev);
                  setNotificationsOpen(false);
                  if (pendingApprovals.length > 0) {
                    setTaskDrawerTab('approvals');
                  }
                }}
                aria-label="Task Manager and Approvals"
                title="AI Task Manager, CEO Approvals & Audit Log"
                className={`relative min-h-[38px] px-2.5 rounded-full border flex items-center gap-1.5 text-xs font-medium transition-colors ${
                  activeTaskCount > 0 || pendingApprovals.length > 0
                    ? 'border-white/35 bg-white/10 text-white'
                    : 'border-white/10 bg-[#101013] text-zinc-300 hover:text-white hover:border-white/25'
                }`}
              >
                {activeTaskCount > 0 ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-white" />
                ) : pendingApprovals.length > 0 ? (
                  <ShieldCheck className="w-3.5 h-3.5 text-white" />
                ) : (
                  <Activity className="w-3.5 h-3.5 text-zinc-400" />
                )}
                <span className="hidden md:inline">Tasks</span>
                {(activeTaskCount > 0 || pendingApprovals.length > 0) && (
                  <span className="px-1.5 py-0.5 rounded bg-white text-black text-[10px] font-mono font-semibold leading-none">
                    {activeTaskCount + pendingApprovals.length}
                  </span>
                )}
              </button>

              {tasksOpen && (
                <div className="fixed sm:absolute right-3 sm:right-0 top-16 sm:top-12 w-[calc(100vw-24px)] sm:w-[420px] bg-[#101013] border border-white/15 rounded-2xl shadow-2xl z-50 overflow-hidden">
                  <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-white">Studio Operations Manager</p>
                      <p className="text-[11px] text-zinc-400">
                        {pendingApprovals.length > 0
                          ? `${pendingApprovals.length} CEO approval(s) waiting`
                          : activeTaskCount > 0
                          ? `${activeTaskCount} task(s) active`
                          : 'AI runs, CEO approvals & workspace audit'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2.5">
                      {taskDrawerTab === 'runs' &&
                        tasks.some((t) => t.status === 'completed' || t.status === 'failed') && (
                          <button
                            type="button"
                            onClick={clearFinishedTasks}
                            className="text-[11px] text-zinc-400 hover:text-white"
                          >
                            Clear finished
                          </button>
                        )}
                      <button
                        type="button"
                        onClick={() => setTasksOpen(false)}
                        aria-label="Close tasks"
                        className="text-zinc-400 hover:text-white p-1"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Drawer Tabs: Live & Runs | Approvals | Audit */}
                  <div className="grid grid-cols-3 gap-1 p-2 border-b border-white/10 bg-[#08080A]">
                    {(
                      [
                        { id: 'runs', label: `Tasks (${tasks.length + recentRuns.length})` },
                        { id: 'approvals', label: `Approvals (${pendingApprovals.length})` },
                        { id: 'audit', label: `Audit (${recentAudits.length})` },
                      ] as const
                    ).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setTaskDrawerTab(t.id)}
                        className={`min-h-[34px] px-2 rounded-lg text-[11px] font-medium transition-colors truncate ${
                          taskDrawerTab === t.id
                            ? 'bg-white text-black font-semibold'
                            : 'text-zinc-400 hover:text-white'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>

                  {approvalFeedback && (
                    <div className="px-3.5 py-2 border-b border-white/10 bg-white/10 text-[11px] text-white">
                      {approvalFeedback}
                    </div>
                  )}

                  <div className="max-h-[62vh] sm:max-h-96 overflow-y-auto divide-y divide-white/10">
                    {taskDrawerTab === 'runs' && (
                      <>
                        {tasks.length === 0 && recentRuns.length === 0 ? (
                          <div className="p-6 text-center text-xs text-zinc-500">
                            No active or recent AI runs or background tasks yet.
                          </div>
                        ) : (
                          <>
                            {tasks.map((task) => {
                              const modLabel =
                                ALL_NAV_ITEMS.find((i) => i.id === task.module)?.label || task.module;
                              const isRunningTask = task.status === 'running' || task.status === 'queued';
                              const totalSteps = task.steps?.length || 0;
                              const completedSteps =
                                task.steps?.filter((s) => s.status === 'completed').length || 0;
                              return (
                                <div key={task.id} className="p-3.5 space-y-2 hover:bg-white/[0.02]">
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0">
                                      <p className="text-xs font-medium text-white truncate">{task.title}</p>
                                      <p className="text-[11px] text-zinc-400 mt-0.5 truncate">
                                        {task.agentName || modLabel} · {formatRelativeDate(task.startedAt)}
                                        {totalSteps > 0 ? ` · ${completedSteps}/${totalSteps} steps` : ''}
                                      </p>
                                    </div>
                                    <span
                                      className={`text-[10px] font-mono px-2 py-0.5 rounded border shrink-0 ${
                                        task.status === 'completed'
                                          ? 'border-white/25 bg-white/10 text-zinc-200'
                                          : task.status === 'failed'
                                          ? 'border-red-500/35 bg-red-500/10 text-red-300'
                                          : task.status === 'cancelled'
                                          ? 'border-white/15 bg-white/[0.03] text-zinc-400'
                                          : 'border-white/30 bg-white/15 text-white'
                                      }`}
                                    >
                                      {task.status}
                                    </span>
                                  </div>
                                  <div className="flex items-center justify-between gap-2 text-[11px]">
                                    <span className="text-zinc-300 truncate">
                                      {task.activity || task.stage}
                                    </span>
                                    {typeof task.progress === 'number' && (
                                      <span className="font-mono text-zinc-400 tabular-nums shrink-0">
                                        {task.progress}%
                                      </span>
                                    )}
                                  </div>
                                  {(isRunningTask || typeof task.progress === 'number') && (
                                    <div className="h-1 w-full rounded-full bg-white/10 overflow-hidden">
                                      <div
                                        className={`h-full rounded-full transition-[width] duration-300 ease-out ${
                                          task.status === 'failed'
                                            ? 'bg-red-400'
                                            : task.status === 'cancelled'
                                            ? 'bg-zinc-500'
                                            : 'bg-white'
                                        }`}
                                        style={{
                                          width: `${Math.max(4, Math.min(100, task.progress ?? 8))}%`,
                                        }}
                                      />
                                    </div>
                                  )}
                                  {task.error && (
                                    <p className="text-[11px] text-red-300 break-words">{task.error}</p>
                                  )}
                                  <div className="flex items-center justify-between gap-2">
                                    {isRunningTask ? (
                                      <button
                                        type="button"
                                        disabled={Boolean(cancellingTaskIds[task.id])}
                                        onClick={() => void cancelTask(task.id)}
                                        className="min-h-[28px] px-2.5 rounded-lg border border-white/15 text-[11px] text-zinc-300 hover:text-white hover:border-white/35 disabled:opacity-40 inline-flex items-center gap-1"
                                      >
                                        <X className="w-3 h-3" />
                                        <span>
                                          {cancellingTaskIds[task.id] ? 'Cancelling...' : 'Cancel'}
                                        </span>
                                      </button>
                                    ) : (
                                      <span />
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => {
                                        navigateTo(task.module);
                                        setTasksOpen(false);
                                      }}
                                      className="text-[11px] text-zinc-400 hover:text-white inline-flex items-center gap-1"
                                    >
                                      <span>Open {modLabel}</span>
                                      <ArrowUpRight className="w-3 h-3" />
                                    </button>
                                  </div>
                                </div>
                              );
                            })}

                            {recentRuns.map((run) => {
                              const linkedProj = run.projectId
                                ? store.projects.find((p) => p.id === run.projectId)
                                : undefined;
                              return (
                                <div key={run.id} className="p-3.5 space-y-2.5 bg-[#0A0A0C]">
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0">
                                      <p className="text-xs font-medium text-white line-clamp-2">
                                        {run.userGoal || 'Orchestrated Studio Run'}
                                      </p>
                                      <p className="text-[11px] text-zinc-500 mt-0.5">
                                        {formatRelativeDate(run.updatedAt)}
                                        {linkedProj ? ` · ${linkedProj.title}` : ''}
                                      </p>
                                    </div>
                                    <span
                                      className={`text-[10px] font-mono px-2 py-0.5 rounded border shrink-0 ${
                                        run.status === 'Failed' || run.status === 'Cancelled'
                                          ? 'border-red-500/35 bg-red-500/10 text-red-300'
                                          : run.status === 'Awaiting Review'
                                          ? 'border-amber-400/35 bg-amber-500/10 text-amber-200'
                                          : 'border-white/20 bg-white/[0.06] text-zinc-200'
                                      }`}
                                    >
                                      {run.status}
                                    </span>
                                  </div>

                                  {run.steps.length > 0 && (
                                    <div className="space-y-1.5 pl-2 border-l border-white/10">
                                      {run.steps.map((step) => {
                                        const mod = TOOL_MODULE_MAP[step.toolName];
                                        return (
                                          <div
                                            key={step.id}
                                            className="text-[11px] flex items-start justify-between gap-2"
                                          >
                                            <div className="min-w-0">
                                              <span className="font-mono text-zinc-300">
                                                {AGENT_ROLE_LABEL[step.assignedAi]}
                                              </span>{' '}
                                              <span className="text-zinc-500">· {step.toolName}</span>
                                              {(step.resultSummary || step.error) && (
                                                <p className="text-zinc-400 line-clamp-2 mt-0.5">
                                                  {step.error || step.resultSummary}
                                                </p>
                                              )}
                                            </div>
                                            <div className="flex flex-col items-end gap-1 shrink-0">
                                              <span className="text-[10px] font-mono text-zinc-400">
                                                {step.status}
                                              </span>
                                              {mod && step.status === 'Completed' && (
                                                <button
                                                  type="button"
                                                  onClick={() => {
                                                    navigateTo(
                                                      mod,
                                                      mod === 'thumbnails' && step.targetId
                                                        ? { thumbnailId: step.targetId }
                                                        : mod === 'scripts' && step.targetId
                                                        ? { scriptId: step.targetId }
                                                        : mod === 'projects' && step.projectId
                                                        ? { projectId: step.projectId }
                                                        : undefined
                                                    );
                                                    setTasksOpen(false);
                                                  }}
                                                  className="text-[10px] text-white hover:underline inline-flex items-center gap-0.5"
                                                >
                                                  <span>Open</span>
                                                  <ArrowUpRight className="w-2.5 h-2.5" />
                                                </button>
                                              )}
                                            </div>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </>
                        )}
                      </>
                    )}

                    {taskDrawerTab === 'approvals' && (
                      <>
                        {(store.approvalRequests ?? []).length === 0 ? (
                          <div className="p-6 text-center text-xs text-zinc-500">
                            No CEO approval requests yet. Destructive, overwrite, or archive actions proposed by AI appear here for your confirmation.
                          </div>
                        ) : (
                          (store.approvalRequests ?? []).slice(0, 25).map((apr) => (
                            <div key={apr.id} className="p-3.5 space-y-2">
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <p className="text-xs font-semibold text-white">{apr.title}</p>
                                  <p className="text-[11px] font-mono text-zinc-500 mt-0.5">
                                    {AGENT_ROLE_LABEL[apr.requestedByAi]} · {apr.actionType} ·{' '}
                                    {formatRelativeDate(apr.createdAt)}
                                  </p>
                                </div>
                                <span
                                  className={`text-[10px] font-mono px-2 py-0.5 rounded border shrink-0 ${
                                    apr.status === 'pending'
                                      ? 'border-amber-400/40 bg-amber-500/10 text-amber-200'
                                      : apr.status === 'approved'
                                      ? 'border-white/25 bg-white/10 text-white'
                                      : 'border-red-500/35 bg-red-500/10 text-red-300'
                                  }`}
                                >
                                  {apr.status}
                                </span>
                              </div>
                              <p className="text-xs text-zinc-300 leading-relaxed">{apr.summary}</p>
                              {apr.status === 'pending' && (
                                <div className="flex items-center gap-2 pt-1">
                                  <button
                                    type="button"
                                    disabled={decidingApprovalId === apr.id}
                                    onClick={async () => {
                                      setDecidingApprovalId(apr.id);
                                      const out = await decideApproval(apr.id, 'approved');
                                      setDecidingApprovalId(null);
                                      setApprovalFeedback(
                                        out.ok
                                          ? out.resultSummary || 'Action approved and executed.'
                                          : out.error || 'Could not approve.'
                                      );
                                      window.setTimeout(() => setApprovalFeedback(''), 3200);
                                    }}
                                    className="min-h-[34px] px-3.5 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200 disabled:opacity-50"
                                  >
                                    Approve
                                  </button>
                                  <button
                                    type="button"
                                    disabled={decidingApprovalId === apr.id}
                                    onClick={async () => {
                                      setDecidingApprovalId(apr.id);
                                      const out = await decideApproval(apr.id, 'rejected');
                                      setDecidingApprovalId(null);
                                      setApprovalFeedback(
                                        out.ok ? 'Rejected — no changes made.' : out.error || 'Failed to reject.'
                                      );
                                      window.setTimeout(() => setApprovalFeedback(''), 3000);
                                    }}
                                    className="min-h-[34px] px-3.5 rounded-full border border-white/15 text-xs text-zinc-200 hover:border-white/35 disabled:opacity-50"
                                  >
                                    Reject
                                  </button>
                                </div>
                              )}
                            </div>
                          ))
                        )}
                      </>
                    )}

                    {taskDrawerTab === 'audit' && (
                      <>
                        {recentAudits.length === 0 ? (
                          <div className="p-6 text-center text-xs text-zinc-500">
                            No AI action logs recorded yet.
                          </div>
                        ) : (
                          recentAudits.map((entry) => (
                            <div key={entry.id} className="p-3.5 space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] font-mono text-zinc-300">
                                  {entry.actorAi === 'ceo'
                                    ? 'CEO'
                                    : AGENT_ROLE_LABEL[entry.actorAi]}{' '}
                                  · {entry.action}
                                </span>
                                <span className="text-[10px] font-mono text-zinc-500">
                                  {formatRelativeDate(entry.timestamp)}
                                </span>
                              </div>
                              <p className="text-xs text-zinc-300 leading-snug">{entry.summary}</p>
                              {entry.action === 'approval_approved' &&
                                entry.toolName === 'archiveAssetToTrash' &&
                                entry.entityId && (
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      const out = await restoreArchivedAsset(
                                        entry.entityType,
                                        entry.entityId!
                                      );
                                      setApprovalFeedback(
                                        out.ok ? 'Restored from Archive.' : out.error || 'Restore failed'
                                      );
                                      window.setTimeout(() => setApprovalFeedback(''), 2500);
                                    }}
                                    className="text-[11px] text-white hover:underline inline-flex items-center gap-1 pt-0.5"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    <span>Restore from Archive</span>
                                  </button>
                                )}
                            </div>
                          ))
                        )}
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotificationsOpen((prev) => !prev);
                  setTasksOpen(false);
                }}
                aria-label="Notifications"
                className="relative min-h-[42px] min-w-[42px] flex items-center justify-center rounded-full text-zinc-200 hover:text-white hover:bg-white/[0.06] transition-colors"
              >
                <Bell className="w-5 h-5" />
                {unreadCount > 0 && (
                  <span className="absolute top-2 right-2.5 w-2 h-2 rounded-full bg-red-500 ring-2 ring-[#060607]" />
                )}
              </button>

              {notificationsOpen && (
                <div className="fixed sm:absolute right-3 sm:right-0 top-16 sm:top-12 w-[calc(100vw-24px)] sm:w-80 bg-[#101013] border border-white/15 rounded-2xl shadow-2xl z-50 overflow-hidden">
                  <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
                    <span className="text-xs font-semibold text-white">Studio Activity</span>
                    <div className="flex items-center gap-3">
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={markAllNotificationsRead}
                          className="text-xs text-zinc-400 hover:text-white"
                        >
                          Mark read
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setNotificationsOpen(false)}
                        aria-label="Close notifications"
                        className="text-zinc-400 hover:text-white"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-white/10">
                    {store.notifications.length === 0 ? (
                      <p className="p-4 text-xs text-zinc-500 text-center">No recent activity.</p>
                    ) : (
                      store.notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => {
                            handleNavClick(n.section);
                            setNotificationsOpen(false);
                          }}
                          className="w-full text-left px-4 py-3 hover:bg-white/[0.04] transition-colors block"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className={`text-xs font-medium ${n.read ? 'text-zinc-400' : 'text-white'}`}>
                              {n.title}
                            </span>
                            <span className="text-[11px] font-mono text-zinc-500 shrink-0">
                              {formatRelativeDate(n.createdAt)}
                            </span>
                          </div>
                          <p className="text-xs text-zinc-400 mt-0.5 truncate">{n.detail}</p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => handleNavClick('settings')}
              aria-label="Profile and settings"
              className="lg:hidden rounded-full hover:opacity-90 transition-opacity shrink-0"
            >
              <CreatorPortraitAvatar className="w-9 h-9" />
            </button>
          </div>
        </header>
        )}

        {/* Full-Width, Full-Height Active Module Viewport */}
        <main
          className={`flex-1 w-full flex flex-col min-h-0 ${
            isAssistantFullScreen
              ? 'overflow-hidden px-0 sm:px-4 lg:px-6 pt-0 pb-[calc(62px+env(safe-area-inset-bottom))] lg:pb-0'
              : `px-2.5 sm:px-6 lg:px-8 pt-3 sm:pt-4 pb-[calc(4.75rem+env(safe-area-inset-bottom))] lg:pb-8 ${
                  store.settings.compactDensity ? 'lg:py-4' : ''
                }`
          }`}
        >
          {children}
        </main>
      </div>

      {/* Mobile Compact Bottom Navigation Bar (Home, Projects, + Create, Analytics, More) */}
      <nav
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 min-h-[62px] bg-[#08080A]/95 backdrop-blur-md border-t border-white/[0.08] grid grid-cols-5 items-center pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))]"
        aria-label="Mobile navigation"
      >
        {[
          { id: 'home' as NavSection, label: 'Home', icon: Home, active: activeSection === 'home' },
          { id: 'projects' as NavSection, label: 'Projects', icon: FolderKanban, active: activeSection === 'projects' },
        ].map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleNavClick(tab.id)}
              aria-current={tab.active ? 'page' : undefined}
              className={`h-full flex flex-col items-center justify-center gap-1 transition-colors ${
                tab.active ? 'text-white' : 'text-zinc-500 hover:text-zinc-300'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[11px] font-medium leading-none">{tab.label}</span>
              <span
                className={`w-10 h-[2px] rounded-full mt-0.5 transition-opacity ${
                  tab.active ? 'bg-white opacity-100' : 'opacity-0'
                }`}
              />
            </button>
          );
        })}

        {/* Center White Circular '+' Action Button */}
        <div className="h-full flex items-center justify-center">
          <button
            type="button"
            onClick={() => setMobileCreateOpen(true)}
            aria-label="Quick create in studio"
            className="w-12 h-12 -mt-3 rounded-full bg-white text-black hover:bg-zinc-200 flex items-center justify-center shadow-[0_0_24px_rgba(255,255,255,0.22)] ring-4 ring-[#060607] transition-transform active:scale-95"
          >
            <Plus className="w-6 h-6 stroke-[2.4]" />
          </button>
        </div>

        <button
          type="button"
          onClick={() => handleNavClick('analytics')}
          aria-current={activeSection === 'analytics' ? 'page' : undefined}
          className={`h-full flex flex-col items-center justify-center gap-1 transition-colors ${
            activeSection === 'analytics' ? 'text-white' : 'text-zinc-500 hover:text-zinc-300'
          }`}
        >
          <BarChart3 className="w-5 h-5" />
          <span className="text-[11px] font-medium leading-none">Analytics</span>
          <span
            className={`w-10 h-[2px] rounded-full mt-0.5 transition-opacity ${
              activeSection === 'analytics' ? 'bg-white opacity-100' : 'opacity-0'
            }`}
          />
        </button>

        <button
          type="button"
          onClick={() => setMobileMoreOpen(true)}
          className={`h-full flex flex-col items-center justify-center gap-1 transition-colors ${
            isMoreSectionActive || activeSection === 'settings' ? 'text-white' : 'text-zinc-500 hover:text-zinc-300'
          }`}
        >
          <MoreHorizontal className="w-5 h-5" />
          <span className="text-[11px] font-medium leading-none">More</span>
          <span
            className={`w-10 h-[2px] rounded-full mt-0.5 transition-opacity ${
              isMoreSectionActive || activeSection === 'settings' ? 'bg-white opacity-100' : 'opacity-0'
            }`}
          />
        </button>
      </nav>

      {/* Mobile Quick Create '+' Sheet */}
      <StudioModal
        open={mobileCreateOpen}
        onClose={() => setMobileCreateOpen(false)}
        title="Create in Studio"
        subtitle="Jump directly into a new creative task"
        maxWidth="max-w-sm"
      >
        <div className="space-y-2">
          {[
            { label: 'New Ryuichi Chat', icon: Sparkles, action: () => navigateTo('assistant') },
            { label: 'Upload Reference File', icon: Upload, action: () => navigateTo('references') },
            { label: 'New Video Project', icon: FolderKanban, action: () => navigateTo('projects', { openCreateModal: true }) },
            { label: 'Write in Script Lab', icon: FileText, action: () => navigateTo('scripts', { openCreateModal: true }) },
            { label: 'New Storyboard Scene', icon: Clapperboard, action: () => navigateTo('storyboards', { openCreateModal: true }) },
            { label: 'Design Thumbnail Concept', icon: ImageIcon, action: () => navigateTo('thumbnails', { openCreateModal: true }) },
          ].map((entry) => {
            const Icon = entry.icon;
            return (
              <button
                key={entry.label}
                type="button"
                onClick={() => {
                  setMobileCreateOpen(false);
                  entry.action();
                }}
                className="w-full min-h-[48px] px-3.5 py-2.5 rounded-xl border border-white/12 bg-[#070709] hover:bg-white hover:text-black text-left text-sm font-medium text-white flex items-center gap-3 transition-colors"
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{entry.label}</span>
              </button>
            );
          })}
        </div>
      </StudioModal>

      {/* Mobile Full Modules Sheet */}
      <StudioModal
        open={mobileMoreOpen}
        onClose={() => setMobileMoreOpen(false)}
        title="Studio Modules"
        subtitle="Open any full-page workspace module"
        maxWidth="max-w-md"
      >
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2.5">
            {ALL_NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeSection === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavClick(item.id)}
                  className={`min-h-[54px] p-3 rounded-xl border text-left flex items-center gap-2.5 transition-colors ${
                    active
                      ? 'bg-white text-black border-white'
                      : 'bg-[#070709] text-white border-white/12 hover:border-white/25'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-black' : 'text-zinc-300'}`} />
                  <span className="text-xs font-medium truncate">{item.label}</span>
                </button>
              );
            })}
          </div>

          <div className="pt-2.5 border-t border-white/10">
            <a
              href={getActiveWebAppUrl()}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setMobileMoreOpen(false)}
              className="w-full min-h-[52px] px-3.5 py-2.5 rounded-xl border border-white/12 bg-[#070709] hover:border-white/30 text-white flex items-center justify-between gap-3 transition-colors"
            >
              <div className="flex items-center gap-3 min-w-0">
                <img
                  src="/pwa-192x192.png"
                  alt="CuriousPsychTy Studio icon"
                  className="w-9 h-9 rounded-lg object-cover shrink-0 border border-white/15 bg-black"
                />
                <div className="min-w-0">
                  <p className="text-xs font-medium text-white truncate">Open Personal Web App</p>
                  <p className="text-[10px] text-zinc-400 truncate">
                    {getActiveWebAppUrl().replace(/^https?:\/\//, '')}
                  </p>
                </div>
              </div>
              <ArrowUpRight className="w-4 h-4 shrink-0 text-zinc-400" />
            </a>
          </div>
        </div>
      </StudioModal>

      {/* Global Search Modal */}
      <StudioModal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        title="Search Personal AI Studio"
        subtitle="Filter across projects, references, scripts, thumbnails, and notes"
        maxWidth="max-w-2xl"
      >
        <div className="space-y-4">
          <div className="relative">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search titles, psychology topics, Taglish scripts, tags..."
              className="w-full min-h-[44px] bg-[#050505] border border-white/15 rounded-xl pl-10 pr-4 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/40"
            />
          </div>

          {!searchQuery.trim() ? (
            <div className="py-6 text-center text-xs text-zinc-500">
              Type keywords such as "Hiya", "Rogers", or "Short-form" to jump straight to any record.
            </div>
          ) : searchResults.length === 0 ? (
            <div className="py-6 text-center text-xs text-zinc-500">
              No records matched "{searchQuery}".
            </div>
          ) : (
            <div className="divide-y divide-white/10 border border-white/10 rounded-xl overflow-hidden">
              {searchResults.map((item) => (
                <button
                  key={`${item.type}_${item.id}`}
                  type="button"
                  onClick={() => {
                    item.onSelect();
                    setSearchOpen(false);
                    setSearchQuery('');
                  }}
                  className="w-full px-4 py-3 text-left hover:bg-white/[0.05] transition-colors flex items-center justify-between gap-4"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-white truncate">{item.title}</p>
                    <p className="text-xs text-zinc-400 truncate mt-0.5">{item.subtitle}</p>
                  </div>
                  <span className="text-xs font-mono text-zinc-500 shrink-0">{item.type}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </StudioModal>

      {/* Help & Support Modal */}
      <StudioModal
        open={helpOpen}
        onClose={() => setHelpOpen(false)}
        title="Help & Studio Shortcuts"
        subtitle="Quick workflow guide for Personal AI Studio"
        maxWidth="max-w-md"
      >
        <div className="space-y-3 text-xs text-zinc-300 leading-relaxed">
          <div className="p-3 rounded-xl border border-white/10 bg-[#050505] space-y-1">
            <p className="font-semibold text-white">Global Search</p>
            <p className="text-zinc-400">Press Ctrl+K / Cmd+K anytime to search across projects, references, scripts, thumbnails, and notes.</p>
          </div>
          <div className="p-3 rounded-xl border border-white/10 bg-[#050505] space-y-1">
            <p className="font-semibold text-white">Full-Page Modules</p>
            <p className="text-zinc-400">Open Home, Ryuichi, Reference Library, Project Manager, Script Lab, Storyboard Studio, Thumbnail Lab, YouTube Analytics, or Settings directly from the sidebar.</p>
          </div>
          <div className="p-3 rounded-xl border border-white/10 bg-[#050505] space-y-1">
            <p className="font-semibold text-white">API & OAuth Secrets</p>
            <p className="text-zinc-400">Configure GEMINI_API_KEY, YOUTUBE_API_KEY, and GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET in AI Studio Secrets for full AI and YouTube Analytics support.</p>
          </div>
        </div>
      </StudioModal>

      {/* About Modal */}
      <StudioModal
        open={aboutOpen}
        onClose={() => setAboutOpen(false)}
        title="Personal AI Studio"
        subtitle="Private creative workspace for CuriousPsychty"
        maxWidth="max-w-md"
      >
        <div className="space-y-3 text-xs text-zinc-300 leading-relaxed">
          <p>
            Built exclusively for <span className="text-white font-medium">{store.settings.creatorName}</span> to research Filipino/Taglish psychology topics, draft scripts with version snapshots, design monochrome storyboards & thumbnails, and track real YouTube channel metrics.
          </p>
          <p className="italic text-zinc-400">“{store.settings.quote}” — {store.settings.creatorName}</p>
        </div>
      </StudioModal>

      {/* Settings-Only Editor President AI Workspace */}
      {editorWorkspaceOpen && (
        <EditorPresidentWorkspace onClose={closeEditorWorkspace} />
      )}
    </div>
  );
};
