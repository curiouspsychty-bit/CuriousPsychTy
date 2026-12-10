import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  Box,
  CheckCircle2,
  ChevronRight,
  Clapperboard,
  Clock,
  FileText,
  Folder,
  FolderKanban,
  History,
  Image as ImageIcon,
  LayoutGrid,
  Lightbulb,
  Pin,
  Play,
  Plus,
  Settings,
  Sparkles,
  StickyNote,
  Trash2,
  Zap,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext.tsx';
import { BrandBrainMark, MonochromeHeroArt } from '../artwork/MonochromeHeroArt.tsx';
import { StudioModal } from '../ui/StudioPrimitives.tsx';
import { formatRelativeDate } from '../../utils/studioUtils.ts';
import type { NavSection } from '../../types/studio.ts';

export const HomePage: React.FC = () => {
  const {
    store,
    apiStatus,
    navigateTo,
    createNote,
    updateNote,
    deleteNote,
    pendingCreateTrigger,
    clearPendingCreateTrigger,
  } = useStudio();

  const [noteModalOpen, setNoteModalOpen] = useState(false);
  const [activityModalOpen, setActivityModalOpen] = useState(false);
  const [moreToolsOpen, setMoreToolsOpen] = useState(false);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteContent, setNoteContent] = useState('');

  useEffect(() => {
    if (pendingCreateTrigger === 'home') {
      setNoteModalOpen(true);
      clearPendingCreateTrigger();
    }
  }, [pendingCreateTrigger, clearPendingCreateTrigger]);

  const recentProjects = useMemo(
    () =>
      store.projects
        .filter((p) => !p.archivedAt)
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
        .slice(0, 3),
    [store.projects]
  );

  const sortedNotes = useMemo(
    () =>
      store.notes
        .filter((n) => !n.archivedAt)
        .sort((a, b) => {
          if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
          return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
        }),
    [store.notes]
  );

  const latestActivity = useMemo(() => {
    if (store.notifications.length > 0) {
      const n = store.notifications[0];
      return {
        title: n.title,
        detail: n.detail,
        time: formatRelativeDate(n.createdAt),
        section: n.section,
      };
    }
    if (recentProjects.length > 0) {
      const p = recentProjects[0];
      return {
        title: 'Recent project:',
        detail: p.title,
        time: formatRelativeDate(p.updatedAt),
        section: 'projects' as NavSection,
      };
    }
    return {
      title: 'Workspace initialized',
      detail: 'Personal AI Studio',
      time: 'Now',
      section: 'home' as NavSection,
    };
  }, [store.notifications, recentProjects]);

  // Real 7-day workspace activity sparkline derived from store timestamps (never fabricated)
  const sparklineData = useMemo(() => {
    const labels: string[] = [];
    const counts: number[] = [];
    const allDates = [
      ...store.projects.map((p) => p.updatedAt),
      ...store.references.map((r) => r.createdAt),
      ...store.scripts.map((s) => s.updatedAt),
      ...store.notes.map((n) => n.updatedAt),
    ];

    for (let i = 6; i >= 0; i -= 1) {
      const day = new Date(Date.now() - i * 24 * 60 * 60 * 1000);
      const dayStr = day.toISOString().slice(0, 10);
      labels.push(day.toLocaleDateString('en-US', { weekday: 'short' }));
      const dayCount = allDates.filter((d) => typeof d === 'string' && d.slice(0, 10) === dayStr).length;
      counts.push(dayCount);
    }

    const maxVal = Math.max(2, ...counts);
    const width = 300;
    const height = 64;
    const padX = 10;
    const padY = 10;
    const coords = counts.map((val, idx) => {
      const x = padX + (idx / 6) * (width - padX * 2);
      const y = height - padY - (val / maxVal) * (height - padY * 2);
      return { x, y, val };
    });

    // Build smooth cubic path
    let pathD = `M ${coords[0].x} ${coords[0].y}`;
    for (let i = 0; i < coords.length - 1; i += 1) {
      const curr = coords[i];
      const next = coords[i + 1];
      const midX = (curr.x + next.x) / 2;
      pathD += ` C ${midX} ${curr.y}, ${midX} ${next.y}, ${next.x} ${next.y}`;
    }
    const areaD = `${pathD} L ${coords[coords.length - 1].x} ${height} L ${coords[0].x} ${height} Z`;

    return { labels, coords, pathD, areaD, width, height };
  }, [store.projects, store.references, store.scripts, store.notes]);

  const mobileModuleCards: Array<{
    id: NavSection;
    title: string;
    description: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    {
      id: 'assistant',
      title: 'Ryuichi',
      description: 'Chat & manage workspace tasks',
      icon: Sparkles,
    },
    {
      id: 'references',
      title: 'Reference Library',
      description: 'Explore and manage references',
      icon: BookOpen,
    },
    {
      id: 'projects',
      title: 'Project Manager',
      description: 'Organize your projects',
      icon: Folder,
    },
    {
      id: 'scripts',
      title: 'Script Lab',
      description: 'Write, version, and refine scripts',
      icon: FileText,
    },
    {
      id: 'analytics',
      title: 'Analytics',
      description: 'Track your progress and insights',
      icon: BarChart3,
    },
    {
      id: 'settings',
      title: 'Settings',
      description: 'Customize your experience',
      icon: Settings,
    },
  ];

  const desktopQuickActions: Array<{
    title: string;
    subtitle: string;
    icon: React.ComponentType<{ className?: string }>;
    onClick: () => void;
  }> = [
    {
      title: 'Open Ryuichi',
      subtitle: 'Chat & manage workspace tasks',
      icon: Sparkles,
      onClick: () => navigateTo('assistant'),
    },
    {
      title: 'Create New Project',
      subtitle: 'Start a new project',
      icon: Play,
      onClick: () => navigateTo('projects', { openCreateModal: true }),
    },
    {
      title: 'Browse References',
      subtitle: 'Explore your library',
      icon: BookOpen,
      onClick: () => navigateTo('references'),
    },
    {
      title: 'Open Script Lab',
      subtitle: 'Write and version scripts',
      icon: FileText,
      onClick: () => navigateTo('scripts'),
    },
    {
      title: 'View Analytics',
      subtitle: 'Check your progress',
      icon: BarChart3,
      onClick: () => navigateTo('analytics'),
    },
  ];

  const handleSaveNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteTitle.trim() && !noteContent.trim()) return;
    createNote({
      title: noteTitle.trim() || 'Untitled Note',
      content: noteContent.trim(),
      pinned: false,
    });
    setNoteTitle('');
    setNoteContent('');
  };

  return (
    <div className="w-full flex-1 flex flex-col space-y-4 lg:space-y-5">
      {/* Hero Banner (Exact mobile & desktop composition) */}
      <section className="relative overflow-hidden rounded-2xl bg-[#070709] lg:border lg:border-white/[0.06] min-h-[215px] sm:min-h-[235px] lg:min-h-[250px] flex items-center">
        {/* Background Artwork anchored right */}
        <div className="absolute inset-y-0 right-0 w-[68%] sm:w-[60%] lg:w-[52%] pointer-events-none select-none overflow-hidden">
          <MonochromeHeroArt className="w-full h-full object-cover object-right opacity-95" />
          {/* Left edge blend so typography remains effortless to read */}
          <div className="absolute inset-y-0 left-0 w-24 sm:w-32 bg-gradient-to-r from-[#070709] via-[#070709]/80 to-transparent" />
          <div className="absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-[#060607] to-transparent" />
        </div>

        {/* Left Typography Block */}
        <div className="relative z-10 py-4 pr-4 sm:p-6 lg:px-9 lg:py-8 max-w-[66%] sm:max-w-[62%] lg:max-w-[54%]">
          <h1 className="font-display text-[26px] sm:text-[34px] lg:text-[42px] font-bold tracking-tight leading-[1.08] text-white">
            Welcome back,
            <br />
            {store.settings.creatorName}!
          </h1>
          <p className="text-sm sm:text-base lg:text-[18px] text-zinc-200 font-normal mt-2.5">
            {store.settings.tagline}
          </p>
          <div className="w-10 h-[2px] bg-white/85 my-3.5" />
          <p className="text-xs sm:text-sm italic text-zinc-300 leading-relaxed">
            “{store.settings.quote}”
          </p>
          <p className="text-xs sm:text-sm text-zinc-400 mt-0.5">— {store.settings.creatorName}</p>
        </div>
      </section>

      {/* MOBILE: 2x3 Action Module Grid (matches mobile screenshot) */}
      <section className="lg:hidden grid grid-cols-2 gap-3" aria-label="Studio modules">
        {mobileModuleCards.map((card) => {
          const Icon = card.icon;
          return (
            <button
              key={card.title}
              type="button"
              onClick={() => navigateTo(card.id)}
              className="min-h-[86px] rounded-2xl bg-[#111114] border border-white/[0.08] hover:border-white/25 active:scale-[0.99] px-3 py-3 flex items-center gap-2.5 text-left transition-all"
            >
              <div className="w-8 h-8 flex items-center justify-center shrink-0 text-white">
                <Icon className="w-6 h-6" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-semibold text-white leading-tight">{card.title}</p>
                <p className="text-[11px] text-zinc-400 mt-1 leading-snug line-clamp-2">
                  {card.description}
                </p>
              </div>
              <ChevronRight className="w-4 h-4 text-zinc-400 shrink-0" />
            </button>
          );
        })}
      </section>

      {/* DESKTOP: 5-Column Quick Action Strip (matches desktop screenshot) */}
      <section className="hidden lg:grid lg:grid-cols-5 gap-3" aria-label="Quick actions">
        {desktopQuickActions.map((qa) => {
          const Icon = qa.icon;
          return (
            <button
              key={qa.title}
              type="button"
              onClick={qa.onClick}
              className="min-h-[72px] rounded-2xl bg-[#111114] border border-white/[0.08] hover:border-white/25 hover:bg-[#16161A] px-4 py-3 flex items-center gap-3.5 text-left transition-colors"
            >
              <div className="w-9 h-9 rounded-xl bg-[#1B1B1F] flex items-center justify-center shrink-0 text-white">
                <Icon className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-[13px] font-semibold text-white leading-snug truncate">{qa.title}</p>
                <p className="text-[11px] text-zinc-400 mt-0.5 truncate">{qa.subtitle}</p>
              </div>
            </button>
          );
        })}
      </section>

      {/* DESKTOP: 3-Column Middle Row (Your Projects, Quick Access, Stats Overview) */}
      <section className="hidden lg:grid lg:grid-cols-12 gap-4">
        {/* Your Projects */}
        <div className="lg:col-span-5 rounded-2xl bg-[#101012] border border-white/[0.08] p-5 flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <FolderKanban className="w-4 h-4 text-zinc-300" />
              <h2 className="text-[15px] font-semibold text-white">Your Projects</h2>
            </div>
            <button
              type="button"
              onClick={() => navigateTo('projects')}
              className="text-xs font-medium text-zinc-300 hover:text-white inline-flex items-center gap-1"
            >
              <span>View All</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="divide-y divide-white/[0.07] flex-1">
            {recentProjects.length === 0 ? (
              <p className="py-8 text-xs text-zinc-500">No projects yet. Create one to begin.</p>
            ) : (
              recentProjects.map((proj, idx) => (
                <button
                  key={proj.id}
                  type="button"
                  onClick={() => navigateTo('projects', { projectId: proj.id })}
                  className="w-full py-3 flex items-center justify-between gap-3 text-left hover:bg-white/[0.02] rounded-lg px-1 -mx-1 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-12 h-9 rounded-lg bg-[#1B1B1F] border border-white/[0.07] flex items-center justify-center shrink-0 text-zinc-200">
                      {idx === 0 ? (
                        <FolderKanban className="w-4 h-4" />
                      ) : idx === 1 ? (
                        <Play className="w-4 h-4" />
                      ) : (
                        <BrandBrainMark className="w-5 h-5" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-white truncate">{proj.title}</p>
                      <p className="text-[11px] text-zinc-400 truncate">
                        Last edited: {formatRelativeDate(proj.updatedAt)}
                      </p>
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-[#1A1A1E] border border-white/[0.09] text-[11px] font-medium text-zinc-200 shrink-0">
                    {proj.status}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>

        {/* Quick Access */}
        <div className="lg:col-span-3 rounded-2xl bg-[#101012] border border-white/[0.08] p-5 flex flex-col">
          <h2 className="text-[15px] font-semibold text-white mb-3">Quick Access</h2>
          <div className="divide-y divide-white/[0.07] flex-1 flex flex-col justify-between">
            {[
              { label: 'Reference Library', icon: Folder, action: () => navigateTo('references') },
              { label: 'Script Lab', icon: FileText, action: () => navigateTo('scripts') },
              { label: 'Storyboard Studio', icon: Clapperboard, action: () => navigateTo('storyboards') },
              { label: 'Thumbnail Lab', icon: ImageIcon, action: () => navigateTo('thumbnails') },
            ].map((row) => {
              const Icon = row.icon;
              return (
                <button
                  key={row.label}
                  type="button"
                  onClick={row.action}
                  className="w-full py-3 flex items-center justify-between gap-2 text-left text-zinc-200 hover:text-white transition-colors"
                >
                  <span className="flex items-center gap-3 text-sm font-medium">
                    <Icon className="w-4 h-4 text-zinc-300 shrink-0" />
                    <span>{row.label}</span>
                  </span>
                  <ChevronRight className="w-4 h-4 text-zinc-500" />
                </button>
              );
            })}
          </div>
        </div>

        {/* Stats Overview (Strictly real workspace counts + real 7-day activity curve) */}
        <div className="lg:col-span-4 rounded-2xl bg-[#101012] border border-white/[0.08] p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-[15px] font-semibold text-white">Stats Overview</h2>
              <button
                type="button"
                onClick={() => navigateTo('analytics')}
                className="text-xs font-medium text-zinc-300 hover:text-white inline-flex items-center gap-1"
              >
                <span>View Details</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-3 tabular-nums">
              <div>
                <Play className="w-4 h-4 text-zinc-300 mb-1.5" />
                <p className="text-xl font-bold text-white leading-none">{store.projects.length}</p>
                <p className="text-[11px] text-zinc-400 mt-1">Total Projects</p>
              </div>
              <div>
                <BarChart3 className="w-4 h-4 text-zinc-300 mb-1.5" />
                <p className="text-xl font-bold text-white leading-none">{store.scripts.length}</p>
                <p className="text-[11px] text-zinc-400 mt-1">Active Scripts</p>
              </div>
              <div>
                <Clock className="w-4 h-4 text-zinc-300 mb-1.5" />
                <p className="text-xl font-bold text-white leading-none">{store.references.length}</p>
                <p className="text-[11px] text-zinc-400 mt-1">References</p>
              </div>
            </div>
          </div>

          <div className="mt-4">
            <svg
              viewBox={`0 0 ${sparklineData.width} ${sparklineData.height}`}
              className="w-full h-14 overflow-visible"
              aria-hidden="true"
            >
              <defs>
                <linearGradient id="studioSparkFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="rgba(255,255,255,0.18)" />
                  <stop offset="100%" stopColor="rgba(255,255,255,0)" />
                </linearGradient>
              </defs>
              <path d={sparklineData.areaD} fill="url(#studioSparkFill)" />
              <path d={sparklineData.pathD} fill="none" stroke="rgba(255,255,255,0.8)" strokeWidth="1.8" />
              {sparklineData.coords.map((pt, idx) => (
                <circle key={idx} cx={pt.x} cy={pt.y} r="2.6" fill="#ffffff" />
              ))}
            </svg>
            <div className="flex items-center justify-between text-[10px] text-zinc-500 mt-1 px-1">
              {sparklineData.labels.map((day, idx) => (
                <span key={`${day}_${idx}`}>{day}</span>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Bottom Row: Recent Activity (Mobile + Desktop) & Quick Notes / Studio Status (Desktop) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Recent Activity Card (Exact mobile & desktop design) */}
        <div className="lg:col-span-8 rounded-2xl bg-[#111114] border border-white/[0.08] p-4 sm:p-5">
          <div className="flex items-center justify-between mb-3.5">
            <div className="flex items-center gap-2.5">
              <History className="w-5 h-5 text-white" />
              <h2 className="text-[17px] lg:text-[15px] font-semibold text-white">Recent Activity</h2>
            </div>
            <button
              type="button"
              onClick={() => setActivityModalOpen(true)}
              className="text-xs sm:text-sm font-medium text-zinc-200 hover:text-white inline-flex items-center gap-1"
            >
              <span>View All</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => navigateTo(latestActivity.section)}
            className="w-full flex items-center justify-between gap-3.5 text-left hover:bg-white/[0.02] rounded-xl p-1 -m-1 transition-colors"
          >
            <div className="w-16 h-11 lg:w-10 lg:h-10 rounded-xl bg-[#222226] border border-white/[0.06] flex items-center justify-center shrink-0 text-white">
              <Play className="w-4 h-4 fill-white" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs text-zinc-400 truncate">{latestActivity.title}</p>
              <p className="text-sm font-medium text-white truncate mt-0.5">
                “{latestActivity.detail}”
              </p>
            </div>
            <span className="text-xs text-zinc-400 shrink-0">{latestActivity.time}</span>
          </button>
        </div>

        {/* Desktop Quick Notes & Ready Card */}
        <div className="hidden lg:flex lg:col-span-4 rounded-2xl bg-[#111114] border border-white/[0.08] p-5 items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-full bg-[#1C1C20] border border-white/15 flex items-center justify-center shrink-0">
              {apiStatus.geminiConfigured ? (
                <CheckCircle2 className="w-5 h-5 text-white" />
              ) : (
                <StickyNote className="w-5 h-5 text-zinc-300" />
              )}
            </div>
            <div className="min-w-0">
              <p className="text-[11px] text-zinc-400">Studio Workspace</p>
              <p className="text-sm font-semibold text-white truncate">
                {sortedNotes[0] ? sortedNotes[0].title : 'All Studio Tools Ready'}
              </p>
              <p className="text-xs text-zinc-400 truncate mt-0.5">
                {sortedNotes[0]
                  ? sortedNotes[0].content
                  : `${store.notes.length} quick notes · ${apiStatus.activeModel}`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setNoteModalOpen(true)}
            className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#1C1C20] border border-white/15 hover:bg-white hover:text-black text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0"
          >
            Notes ({store.notes.length})
          </button>
        </div>
      </section>

      {/* MOBILE: Quick Access Bottom Card (matches mobile screenshot) */}
      <section className="lg:hidden rounded-2xl bg-[#111114] border border-white/[0.08] p-4" aria-label="Quick access">
        <div className="flex items-center gap-2 mb-3">
          <Zap className="w-4 h-4 text-white fill-white" />
          <h2 className="text-[17px] font-semibold text-white">Quick Access</h2>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <button
            type="button"
            onClick={() => navigateTo('scripts')}
            className="min-h-[44px] px-3 py-2 rounded-full bg-[#1A1A1D] border border-white/[0.08] hover:border-white/25 flex items-center justify-center gap-2 text-xs font-medium text-zinc-100"
          >
            <FileText className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Templates</span>
          </button>
          <button
            type="button"
            onClick={() => setNoteModalOpen(true)}
            className="min-h-[44px] px-3 py-2 rounded-full bg-[#1A1A1D] border border-white/[0.08] hover:border-white/25 flex items-center justify-center gap-2 text-xs font-medium text-zinc-100"
          >
            <Lightbulb className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Ideas</span>
          </button>
          <button
            type="button"
            onClick={() => navigateTo('references')}
            className="min-h-[44px] px-3 py-2 rounded-full bg-[#1A1A1D] border border-white/[0.08] hover:border-white/25 flex items-center justify-center gap-2 text-xs font-medium text-zinc-100"
          >
            <Box className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Knowledge Base</span>
          </button>
          <button
            type="button"
            onClick={() => setMoreToolsOpen(true)}
            className="min-h-[44px] px-3 py-2 rounded-full bg-[#1A1A1D] border border-white/[0.08] hover:border-white/25 flex items-center justify-center gap-2 text-xs font-medium text-zinc-100"
          >
            <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">More Tools</span>
          </button>
        </div>
      </section>

      {/* Quick Notes & Ideas Modal */}
      <StudioModal
        open={noteModalOpen}
        onClose={() => setNoteModalOpen(false)}
        title="Ideas & Quick Notes"
        subtitle="Capture video hooks, psychology insights, and reminders"
        maxWidth="max-w-lg"
      >
        <div className="space-y-5">
          <form onSubmit={handleSaveNote} className="space-y-3 pb-4 border-b border-white/10">
            <input
              type="text"
              value={noteTitle}
              onChange={(e) => setNoteTitle(e.target.value)}
              placeholder="Idea title (e.g. Opening Taglish hook)"
              className="w-full min-h-[42px] bg-[#050505] border border-white/15 rounded-xl px-3.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/40"
            />
            <textarea
              rows={3}
              value={noteContent}
              onChange={(e) => setNoteContent(e.target.value)}
              placeholder="Write your idea, metaphor, or reminder..."
              className="w-full bg-[#050505] border border-white/15 rounded-xl p-3 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/40"
            />
            <div className="flex justify-end">
              <button
                type="submit"
                className="min-h-[40px] px-4 py-2 rounded-xl bg-white text-black text-xs font-semibold hover:bg-zinc-200 inline-flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Note</span>
              </button>
            </div>
          </form>

          <div className="space-y-2.5 max-h-64 overflow-y-auto">
            {sortedNotes.length === 0 ? (
              <p className="text-xs text-zinc-500 text-center py-4">No quick notes saved yet.</p>
            ) : (
              sortedNotes.map((note) => (
                <div key={note.id} className="p-3 rounded-xl border border-white/10 bg-[#070709] space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs font-semibold text-white">{note.title}</p>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => updateNote(note.id, { pinned: !note.pinned })}
                        aria-label={note.pinned ? 'Unpin note' : 'Pin note'}
                        className={`p-1 rounded hover:bg-white/10 ${
                          note.pinned ? 'text-white' : 'text-zinc-500'
                        }`}
                      >
                        <Pin className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteNote(note.id)}
                        aria-label="Delete note"
                        className="p-1 rounded text-zinc-500 hover:text-red-400 hover:bg-white/10"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <p className="text-xs text-zinc-400 leading-relaxed">{note.content}</p>
                </div>
              ))
            )}
          </div>
        </div>
      </StudioModal>

      {/* Recent Activity Modal */}
      <StudioModal
        open={activityModalOpen}
        onClose={() => setActivityModalOpen(false)}
        title="Recent Studio Activity"
        subtitle="Jump directly to any recently updated item"
        maxWidth="max-w-md"
      >
        <div className="divide-y divide-white/10">
          {store.notifications.length === 0 ? (
            <p className="py-6 text-xs text-zinc-500 text-center">No recent activity logged.</p>
          ) : (
            store.notifications.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => {
                  setActivityModalOpen(false);
                  navigateTo(n.section);
                }}
                className="w-full py-3 text-left hover:bg-white/[0.04] px-2 -mx-2 rounded-lg transition-colors flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-xs font-medium text-white truncate">{n.title}</p>
                  <p className="text-xs text-zinc-400 truncate mt-0.5">{n.detail}</p>
                </div>
                <span className="text-[11px] font-mono text-zinc-500 shrink-0">
                  {formatRelativeDate(n.createdAt)}
                </span>
              </button>
            ))
          )}
        </div>
      </StudioModal>

      {/* More Tools Modal (Direct access to every Creative Studio module & action) */}
      <StudioModal
        open={moreToolsOpen}
        onClose={() => setMoreToolsOpen(false)}
        title="More Studio Tools"
        subtitle="Open any creative lab or start a new studio item"
        maxWidth="max-w-md"
      >
        <div className="grid grid-cols-2 gap-2.5">
          {[
            { label: 'Script Lab', icon: FileText, action: () => navigateTo('scripts') },
            { label: 'Storyboard Studio', icon: Clapperboard, action: () => navigateTo('storyboards') },
            { label: 'Thumbnail Lab', icon: ImageIcon, action: () => navigateTo('thumbnails') },
            { label: 'Ryuichi', icon: Sparkles, action: () => navigateTo('assistant') },
            { label: 'New Project', icon: Plus, action: () => navigateTo('projects', { openCreateModal: true }) },
            { label: 'Add Reference', icon: BookOpen, action: () => navigateTo('references', { openCreateModal: true }) },
          ].map((tool) => {
            const Icon = tool.icon;
            return (
              <button
                key={tool.label}
                type="button"
                onClick={() => {
                  setMoreToolsOpen(false);
                  tool.action();
                }}
                className="min-h-[54px] p-3 rounded-xl border border-white/10 bg-[#070709] hover:border-white/25 flex items-center gap-2.5 text-left transition-colors"
              >
                <Icon className="w-4 h-4 text-white shrink-0" />
                <span className="text-xs font-medium text-white truncate">{tool.label}</span>
              </button>
            );
          })}
        </div>
      </StudioModal>
    </div>
  );
};
