import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  BookOpen,
  Clapperboard,
  Edit3,
  FileText,
  Folder,
  Image as ImageIcon,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext.tsx';
import type { Project, ProjectCategory, ProjectStatus } from '../../types/studio.ts';
import { formatRelativeDate, formatShortDate, isSafeImageSrc } from '../../utils/studioUtils.ts';
import { ConfirmDialog, StudioModal } from '../ui/StudioPrimitives.tsx';

const PROJECT_CATEGORIES: ProjectCategory[] = [
  'Long-form Video',
  'Short-form Video',
  'Research',
  'Experimental Project',
  'Other',
];

const PROJECT_STATUSES: ProjectStatus[] = [
  'Planning',
  'Researching',
  'Scripting',
  'Storyboarding',
  'Production',
  'Published',
  'Archived',
];

type WorkspaceTab =
  | 'scripts'
  | 'storyboards'
  | 'thumbnails'
  | 'references'
  | 'notes'
  | 'analytics'
  | 'conversations';

export const ProjectsPage: React.FC = () => {
  const {
    store,
    selectedProjectId,
    setSelectedProjectId,
    createProject,
    updateProject,
    deleteProject,
    createNote,
    deleteNote,
    createConversation,
    createScript,
    createThumbnailConcept,
    navigateTo,
    pendingCreateTrigger,
    clearPendingCreateTrigger,
  } = useStudio();

  const [categoryFilter, setCategoryFilter] = useState<'All' | ProjectCategory>('All');
  const [statusFilter, setStatusFilter] = useState<'All' | ProjectStatus>('All');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Project | null>(null);
  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>('scripts');
  const [quickNoteText, setQuickNoteText] = useState('');

  // Form fields
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<ProjectCategory>('Long-form Video');
  const [status, setStatus] = useState<ProjectStatus>('Planning');
  const [youtubeVideoId, setYoutubeVideoId] = useState('');

  useEffect(() => {
    if (pendingCreateTrigger === 'projects') {
      openCreateModal();
      clearPendingCreateTrigger();
    }
  }, [pendingCreateTrigger, clearPendingCreateTrigger]);

  const openCreateModal = () => {
    setEditingId(null);
    setTitle('');
    setDescription('');
    setCategory('Long-form Video');
    setStatus('Planning');
    setYoutubeVideoId('');
    setFormOpen(true);
  };

  const openEditModal = (proj: Project) => {
    setEditingId(proj.id);
    setTitle(proj.title);
    setDescription(proj.description);
    setCategory(proj.category);
    setStatus(proj.status);
    setYoutubeVideoId(proj.youtubeVideoId || '');
    setFormOpen(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const payload = {
      title: title.trim(),
      description: description.trim(),
      category,
      status,
      youtubeVideoId: youtubeVideoId.trim() || undefined,
    };
    if (editingId) {
      updateProject(editingId, payload);
    } else {
      const created = createProject(payload);
      setSelectedProjectId(created.id);
    }
    setFormOpen(false);
  };

  const activeProject = store.projects.find((p) => p.id === selectedProjectId) ?? null;

  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    return store.projects.filter((p) => {
      if (p.archivedAt) return false;
      if (categoryFilter !== 'All' && p.category !== categoryFilter) return false;
      if (statusFilter !== 'All' && p.status !== statusFilter) return false;
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.status.toLowerCase().includes(q)
      );
    });
  }, [store.projects, categoryFilter, statusFilter, search]);

  const hasActiveFilter = categoryFilter !== 'All' || statusFilter !== 'All';

  const projectModal = (
    <StudioModal
      open={formOpen}
      onClose={() => setFormOpen(false)}
      title={editingId ? 'Edit Project' : 'New Project'}
      subtitle={editingId ? 'Update project details and status.' : 'Organize scripts, storyboards, thumbnails, references, and AI chats in one workspace.'}
      maxWidth="max-w-lg"
    >
      <form onSubmit={handleSave} className="space-y-4">
        <div>
          <label className="block text-xs font-medium text-zinc-300 mb-1.5">Project Title *</label>
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Why People Please Even When Exhausted"
            className="w-full min-h-[44px] bg-[#050505] border border-white/15 rounded-xl px-3.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/40"
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">Category</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as ProjectCategory)}
              className="w-full min-h-[44px] bg-[#050505] border border-white/15 rounded-xl px-3.5 text-sm text-white focus:outline-none focus:border-white/40"
            >
              {PROJECT_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">Status</label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as ProjectStatus)}
              className="w-full min-h-[44px] bg-[#050505] border border-white/15 rounded-xl px-3.5 text-sm text-white focus:outline-none focus:border-white/40"
            >
              {PROJECT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div>
          <label className="block text-xs font-medium text-zinc-300 mb-1.5">Description</label>
          <textarea
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Core psychological angle, notes, or creative goals..."
            className="w-full bg-[#050505] border border-white/15 rounded-xl p-3 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/40"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-zinc-300 mb-1.5">
            YouTube Video ID (Optional)
          </label>
          <input
            type="text"
            value={youtubeVideoId}
            onChange={(e) => setYoutubeVideoId(e.target.value)}
            placeholder="Attach when published"
            className="w-full min-h-[44px] bg-[#050505] border border-white/15 rounded-xl px-3.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/40"
          />
        </div>
        <div className="flex justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={() => setFormOpen(false)}
            className="min-h-[44px] px-4 py-2 rounded-full border border-white/15 text-sm text-zinc-300 hover:text-white"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="min-h-[44px] px-5 py-2 rounded-full bg-white text-black text-sm font-semibold hover:bg-zinc-200"
          >
            {editingId ? 'Save Changes' : 'Create Project'}
          </button>
        </div>
      </form>
    </StudioModal>
  );

  // Project Workspace View
  if (activeProject) {
    const projScripts = store.scripts.filter((s) => s.projectId === activeProject.id && !s.archivedAt);
    const projScenes = store.storyboardScenes.filter((sc) => sc.projectId === activeProject.id);
    const projThumbnails = store.thumbnailConcepts.filter((t) => t.projectId === activeProject.id && !t.archivedAt);
    const projReferences = store.references.filter((r) => r.projectId === activeProject.id && !r.archivedAt);
    const projNotes = store.notes.filter((n) => n.projectId === activeProject.id && !n.archivedAt);
    const projConvs = store.conversations.filter((c) => c.projectId === activeProject.id);

    const tabs: Array<{
      id: WorkspaceTab;
      label: string;
      count: number;
      icon: React.ComponentType<{ className?: string }>;
    }> = [
      { id: 'scripts', label: 'Scripts', count: projScripts.length, icon: FileText },
      { id: 'storyboards', label: 'Storyboards', count: projScenes.length, icon: Clapperboard },
      { id: 'thumbnails', label: 'Thumbnails', count: projThumbnails.length, icon: ImageIcon },
      { id: 'references', label: 'References', count: projReferences.length, icon: BookOpen },
      { id: 'notes', label: 'Notes', count: projNotes.length, icon: StickyNote },
      { id: 'conversations', label: 'AI Chats', count: projConvs.length, icon: Sparkles },
      { id: 'analytics', label: 'Analytics', count: activeProject.youtubeVideoId ? 1 : 0, icon: BarChart3 },
    ];

    return (
      <div className="w-full flex-1 flex flex-col space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setSelectedProjectId(null)}
            className="min-h-[40px] px-3 py-1.5 rounded-full border border-white/15 bg-[#0B0B0D] text-xs font-medium text-zinc-200 hover:text-white inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Projects</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openEditModal(activeProject)}
              className="min-h-[40px] px-3 py-1.5 rounded-full border border-white/15 bg-[#0B0B0D] text-xs font-medium text-white hover:bg-white/10 inline-flex items-center gap-1.5"
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>Edit</span>
            </button>
            <button
              type="button"
              onClick={() => setDeleteTarget(activeProject)}
              aria-label="Delete project"
              className="min-h-[40px] min-w-[40px] rounded-full border border-white/15 bg-[#0B0B0D] text-zinc-400 hover:text-red-400 hover:border-red-400/40 inline-flex items-center justify-center"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                const conv = createConversation({
                  title: `${activeProject.title.slice(0, 32)} Chat`,
                  contextType: 'Project Context',
                  projectId: activeProject.id,
                });
                navigateTo('assistant', { conversationId: conv.id });
              }}
              className="min-h-[40px] px-3.5 py-1.5 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200 inline-flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>AI Chat</span>
            </button>
          </div>
        </div>

        {/* Project Summary Card */}
        <div className="border border-white/12 bg-[#0B0B0D] rounded-2xl p-4 sm:p-5 space-y-2.5">
          <p className="text-[11px] font-mono text-zinc-400">
            {activeProject.category} · {activeProject.status} · Created {formatShortDate(activeProject.createdAt)} · Updated{' '}
            {formatRelativeDate(activeProject.updatedAt)}
          </p>
          <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
            {activeProject.title}
          </h1>
          <p className="text-sm text-zinc-300 leading-relaxed max-w-3xl">
            {activeProject.description || 'No project description yet.'}
          </p>
          {activeProject.youtubeVideoId && (
            <p className="text-xs font-mono text-zinc-400">
              YouTube Video ID: {activeProject.youtubeVideoId}
            </p>
          )}
        </div>

        {/* Workspace Module Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = workspaceTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setWorkspaceTab(tab.id)}
                className={`min-h-[40px] px-3.5 py-2 rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-white text-black font-semibold'
                    : 'bg-[#0B0B0D] border border-white/12 text-zinc-300 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
                <span className="font-mono text-[11px] opacity-70 tabular-nums">{tab.count}</span>
              </button>
            );
          })}
        </div>

        {/* Tab Body */}
        <div className="border border-white/12 bg-[#0B0B0D] rounded-2xl p-4 sm:p-5">
          {workspaceTab === 'scripts' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">Scripts & Versions</h3>
                <button
                  type="button"
                  onClick={() => {
                    const created = createScript({
                      projectId: activeProject.id,
                      title: `${activeProject.title} Script`,
                      videoType:
                        activeProject.category === 'Short-form Video'
                          ? 'Short-form Video'
                          : 'Long-form Video',
                      topic: activeProject.title,
                      targetAudience: 'CuriousPsychty viewers',
                      status: 'Draft',
                      content: '',
                      notes: '',
                    });
                    navigateTo('scripts', { scriptId: created.id });
                  }}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200 inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>New Script</span>
                </button>
              </div>
              {projScripts.length === 0 ? (
                <p className="text-xs text-zinc-500 py-4">No scripts linked to this project yet.</p>
              ) : (
                <div className="divide-y divide-white/10">
                  {projScripts.map((s) => {
                    const verCount = store.scriptVersions.filter((v) => v.scriptId === s.id).length;
                    return (
                      <div key={s.id} className="py-3 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-white truncate">{s.title}</p>
                          <p className="text-xs text-zinc-400">
                            {s.videoType} · {s.status} · {verCount} version{verCount === 1 ? '' : 's'} ·{' '}
                            {formatRelativeDate(s.updatedAt)}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => navigateTo('scripts', { scriptId: s.id })}
                          className="min-h-[36px] px-3.5 py-1.5 rounded-full border border-white/15 text-xs text-white hover:bg-white hover:text-black shrink-0"
                        >
                          Open
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {workspaceTab === 'storyboards' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">Storyboards</h3>
                <button
                  type="button"
                  onClick={() => navigateTo('storyboards')}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200"
                >
                  Open Storyboard Studio
                </button>
              </div>
              {projScenes.length === 0 ? (
                <p className="text-xs text-zinc-500 py-4">No storyboard scenes linked to this project yet.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {projScenes.map((sc) => (
                    <div key={sc.id} className="border border-white/10 bg-[#050505] rounded-xl p-3.5 space-y-2">
                      {isSafeImageSrc(sc.generatedImageUrl) && (
                        <div className="aspect-video rounded-lg overflow-hidden border border-white/10 bg-black">
                          <img
                            src={sc.generatedImageUrl}
                            alt={`Scene ${sc.sceneNumber}`}
                            className="w-full h-full object-cover"
                          />
                        </div>
                      )}
                      <p className="text-xs font-mono text-zinc-400">
                        Scene {sc.sceneNumber} · {sc.cameraMovement}
                      </p>
                      <p className="text-sm font-medium text-white">{sc.visualDescription}</p>
                      {sc.narration && (
                        <p className="text-xs text-zinc-400 italic">“{sc.narration}”</p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {workspaceTab === 'thumbnails' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">Thumbnails & Concepts</h3>
                <button
                  type="button"
                  onClick={() => {
                    const created = createThumbnailConcept({
                      title: `${activeProject.title} Thumbnail`,
                      projectId: activeProject.id,
                      videoTopic: activeProject.title,
                      mainVisualConcept: activeProject.description || 'Minimalist high-contrast visual frame.',
                      textOverlay: '',
                      compositionNotes: '16:9 focal subject with clean negative space.',
                      colorAndLightingNotes: 'Monochrome rim lighting on dark obsidian ground.',
                      referenceImageUrls: [],
                    });
                    navigateTo('thumbnails', { thumbnailId: created.id });
                  }}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200 inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Generate Thumbnail</span>
                </button>
              </div>
              {projThumbnails.length === 0 ? (
                <p className="text-xs text-zinc-500 py-4">No thumbnails linked to this project yet.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  {projThumbnails.map((th) => (
                    <div
                      key={th.id}
                      className="rounded-xl border border-white/12 bg-[#050505] overflow-hidden flex flex-col"
                    >
                      {isSafeImageSrc(th.generatedImageUrl) ? (
                        <div className="aspect-video bg-black border-b border-white/10">
                          <img
                            src={th.generatedImageUrl}
                            alt={th.title}
                            className="w-full h-full object-cover"
                          />
                        </div>
                      ) : (
                        <div className="aspect-video bg-[#08080A] border-b border-white/10 flex items-center justify-center text-zinc-500">
                          <ImageIcon className="w-6 h-6" />
                        </div>
                      )}
                      <div className="p-3.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-white truncate">{th.title}</p>
                          <p className="text-xs text-zinc-400 truncate">
                            {th.textOverlay ? `Text: “${th.textOverlay}” · ` : ''}
                            {th.versions.length} version{th.versions.length === 1 ? '' : 's'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => navigateTo('thumbnails', { thumbnailId: th.id })}
                          className="min-h-[36px] px-3.5 py-1.5 rounded-full border border-white/15 text-xs text-white hover:bg-white hover:text-black shrink-0"
                        >
                          Open
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {workspaceTab === 'references' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">Research & References</h3>
                <button
                  type="button"
                  onClick={() => navigateTo('references', { openCreateModal: true })}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200"
                >
                  Open Library
                </button>
              </div>
              {projReferences.length === 0 ? (
                <p className="text-xs text-zinc-500 py-4">No references linked to this project yet.</p>
              ) : (
                <div className="divide-y divide-white/10">
                  {projReferences.map((r) => (
                    <div key={r.id} className="py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-white truncate">{r.title}</p>
                        <p className="text-xs text-zinc-400 truncate">
                          {r.category} {r.creator ? `· ${r.creator}` : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => navigateTo('references', { referenceId: r.id })}
                        className="min-h-[36px] px-3.5 py-1.5 rounded-full border border-white/15 text-xs text-white hover:bg-white hover:text-black shrink-0"
                      >
                        View
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {workspaceTab === 'notes' && (
            <div className="space-y-4">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!quickNoteText.trim()) return;
                  createNote({
                    projectId: activeProject.id,
                    title: activeProject.title.slice(0, 28) + ' Note',
                    content: quickNoteText.trim(),
                    pinned: false,
                  });
                  setQuickNoteText('');
                }}
                className="flex flex-col sm:flex-row gap-2"
              >
                <input
                  type="text"
                  value={quickNoteText}
                  onChange={(e) => setQuickNoteText(e.target.value)}
                  placeholder="Write a quick note for this project..."
                  className="flex-1 min-h-[44px] bg-[#050505] border border-white/15 rounded-xl px-3.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/40"
                />
                <button
                  type="submit"
                  className="min-h-[44px] px-4 py-2 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200 shrink-0"
                >
                  Add Note
                </button>
              </form>
              {projNotes.length === 0 ? (
                <p className="text-xs text-zinc-500 py-2">No project notes yet.</p>
              ) : (
                <div className="divide-y divide-white/10">
                  {projNotes.map((n) => (
                    <div key={n.id} className="py-3 flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm text-white whitespace-pre-wrap break-words">{n.content}</p>
                        <p className="text-xs text-zinc-500 mt-1">{formatRelativeDate(n.updatedAt)}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => deleteNote(n.id)}
                        aria-label="Delete project note"
                        className="min-h-[36px] min-w-[36px] flex items-center justify-center text-zinc-500 hover:text-red-400 shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {workspaceTab === 'conversations' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">Linked AI Conversations</h3>
                <button
                  type="button"
                  onClick={() => {
                    const conv = createConversation({
                      title: `${activeProject.title.slice(0, 30)}`,
                      contextType: 'Project Context',
                      projectId: activeProject.id,
                    });
                    navigateTo('assistant', { conversationId: conv.id });
                  }}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200 inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>New Chat</span>
                </button>
              </div>
              {projConvs.length === 0 ? (
                <p className="text-xs text-zinc-500 py-4">No AI conversations linked to this project yet.</p>
              ) : (
                <div className="divide-y divide-white/10">
                  {projConvs.map((c) => (
                    <div key={c.id} className="py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-white truncate">{c.title}</p>
                        <p className="text-xs text-zinc-400">
                          {c.messages.length} messages · {formatRelativeDate(c.updatedAt)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => navigateTo('assistant', { conversationId: c.id })}
                        className="min-h-[36px] px-3.5 py-1.5 rounded-full border border-white/15 text-xs text-white hover:bg-white hover:text-black shrink-0"
                      >
                        Resume
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {workspaceTab === 'analytics' && (
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-white">YouTube Video Connection</h3>
              <p className="text-sm text-zinc-400">
                {activeProject.youtubeVideoId
                  ? `Linked to YouTube Video ID: ${activeProject.youtubeVideoId}.`
                  : 'No YouTube Video ID linked yet. Edit this project to attach a published video ID.'}
              </p>
              <button
                type="button"
                onClick={() =>
                  navigateTo('analytics', {
                    analyticsVideoId: activeProject.youtubeVideoId || null,
                  })
                }
                className="min-h-[40px] px-4 py-2 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200"
              >
                Open YouTube Analytics
              </button>
            </div>
          )}
        </div>

        {projectModal}

        <ConfirmDialog
          open={Boolean(deleteTarget)}
          title="Delete Project"
          message={`Delete "${deleteTarget?.title}"? Linked scripts, references, thumbnails, and storyboards will remain safely in their libraries.`}
          confirmLabel="Delete Project"
          destructive
          onConfirm={() => {
            if (deleteTarget) deleteProject(deleteTarget.id);
          }}
          onCancel={() => setDeleteTarget(null)}
        />
      </div>
    );
  }

  return (
    <div className="w-full flex-1 flex flex-col space-y-5">
      {/* Header matching portrait reference specification */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[28px] sm:text-3xl font-bold tracking-tight text-white leading-tight">
            Projects
          </h1>
          <p className="text-[13px] sm:text-sm text-zinc-400 mt-1">
            Create, manage, and explore your projects.
          </p>
        </div>

        {store.projects.length > 0 && (
          <button
            type="button"
            onClick={openCreateModal}
            className="min-h-[42px] px-4 py-2 rounded-full bg-white text-black text-xs sm:text-sm font-semibold hover:bg-zinc-200 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4 stroke-[2.2]" />
            <span>New Project</span>
          </button>
        )}
      </div>

      {/* Search Bar + Filter Toggle Icon Button */}
      <div className="space-y-3">
        <div className="flex items-center gap-2.5">
          <div className="flex-1 min-h-[46px] bg-[#0B0B0D] border border-white/12 focus-within:border-white/35 rounded-xl px-3.5 flex items-center gap-2.5 transition-colors">
            <Search className="w-4 h-4 text-zinc-400 shrink-0" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search projects..."
              aria-label="Search projects"
              className="w-full bg-transparent text-sm text-white placeholder:text-zinc-500 focus:outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Clear search"
                className="text-zinc-500 hover:text-white p-1"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setFiltersOpen((prev) => !prev)}
            aria-label="Filter projects"
            aria-expanded={filtersOpen}
            className={`relative min-h-[46px] min-w-[46px] rounded-xl border flex items-center justify-center transition-colors shrink-0 ${
              filtersOpen || hasActiveFilter
                ? 'border-white/40 bg-white/10 text-white'
                : 'border-white/12 bg-[#0B0B0D] text-zinc-200 hover:border-white/30'
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" />
            {hasActiveFilter && (
              <span className="absolute top-2 right-2 w-1.5 h-1.5 rounded-full bg-white" />
            )}
          </button>
        </div>

        {/* Collapsible Monochrome Filter Panel */}
        {filtersOpen && (
          <div className="border border-white/12 bg-[#0B0B0D] rounded-2xl p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-zinc-300">Filter by Category & Status</span>
              {hasActiveFilter && (
                <button
                  type="button"
                  onClick={() => {
                    setCategoryFilter('All');
                    setStatusFilter('All');
                  }}
                  className="text-xs text-zinc-400 hover:text-white"
                >
                  Reset
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
              {(['All', ...PROJECT_CATEGORIES] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`min-h-[34px] px-3 py-1 rounded-full text-xs whitespace-nowrap shrink-0 transition-colors ${
                    categoryFilter === cat
                      ? 'bg-white text-black font-semibold'
                      : 'border border-white/12 bg-[#050505] text-zinc-400 hover:text-white'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
              {(['All', ...PROJECT_STATUSES] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`min-h-[34px] px-3 py-1 rounded-full text-xs whitespace-nowrap shrink-0 transition-colors ${
                    statusFilter === st
                      ? 'bg-white text-black font-semibold'
                      : 'border border-white/12 bg-[#050505] text-zinc-400 hover:text-white'
                  }`}
                >
                  {st === 'All' ? 'All Statuses' : st}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Empty State or Project Grid */}
      {filteredProjects.length === 0 ? (
        <div className="border border-white/12 bg-[#0B0B0D] rounded-2xl px-6 py-12 text-center flex flex-col items-center justify-center">
          <div className="mb-3.5 text-zinc-400">
            <Folder className="w-10 h-10 stroke-[1.5]" />
          </div>
          <h2 className="text-[17px] font-semibold text-white">No projects found</h2>
          <p className="text-xs sm:text-sm text-zinc-400 max-w-[270px] sm:max-w-sm mt-1.5 leading-relaxed">
            {store.projects.length === 0
              ? 'Create your first project to start editing, analyzing, and more.'
              : 'No projects match your current search or filters.'}
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
            {(search || hasActiveFilter) && store.projects.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setCategoryFilter('All');
                  setStatusFilter('All');
                }}
                className="min-h-[44px] px-5 py-2.5 rounded-full border border-white/15 text-sm font-medium text-zinc-200 hover:text-white"
              >
                Clear Filters
              </button>
            )}
            <button
              type="button"
              onClick={openCreateModal}
              className="min-h-[44px] px-6 py-2.5 rounded-full bg-white text-black text-sm font-semibold hover:bg-zinc-200 inline-flex items-center gap-2"
            >
              <Plus className="w-4 h-4 stroke-[2.2]" />
              <span>New Project</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {filteredProjects.map((proj) => {
            const scriptCount = store.scripts.filter((s) => s.projectId === proj.id).length;
            const refCount = store.references.filter((r) => r.projectId === proj.id).length;
            const sceneCount = store.storyboardScenes.filter((sc) => sc.projectId === proj.id).length;
            const thumbCount = store.thumbnailConcepts.filter((t) => t.projectId === proj.id).length;
            const noteCount = store.notes.filter((n) => n.projectId === proj.id).length;
            const chatCount = store.conversations.filter((c) => c.projectId === proj.id).length;

            return (
              <div
                key={proj.id}
                className="border border-white/12 bg-[#0B0B0D] hover:border-white/25 rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-4 transition-colors"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] font-mono text-zinc-400 truncate">
                      {proj.category} · {proj.status}
                    </p>
                    <span className="text-[11px] font-mono text-zinc-500 shrink-0">
                      {formatRelativeDate(proj.updatedAt)}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => setSelectedProjectId(proj.id)}
                    className="text-left w-full"
                  >
                    <h3 className="text-base font-semibold text-white leading-snug hover:underline underline-offset-4">
                      {proj.title}
                    </h3>
                  </button>

                  <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed line-clamp-2">
                    {proj.description || 'No description added.'}
                  </p>

                  <p className="text-[11px] font-mono text-zinc-500 pt-1 tabular-nums">
                    {scriptCount} scripts · {sceneCount} scenes · {thumbCount} thumbs · {refCount} refs · {noteCount} notes · {chatCount} chats
                  </p>
                </div>

                <div className="flex items-center justify-between gap-2 pt-3 border-t border-white/10">
                  <button
                    type="button"
                    onClick={() => setSelectedProjectId(proj.id)}
                    className="min-h-[38px] px-4 py-1.5 rounded-full bg-white text-black text-xs font-semibold hover:bg-zinc-200 whitespace-nowrap"
                  >
                    Open Project
                  </button>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openEditModal(proj)}
                      aria-label="Edit project"
                      className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-zinc-400 hover:text-white hover:bg-white/10"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(proj)}
                      aria-label="Delete project"
                      className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-zinc-400 hover:text-red-400 hover:bg-white/10"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {projectModal}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Project"
        message={`Delete "${deleteTarget?.title}"? Linked scripts, references, storyboards, thumbnails, and notes will remain safely in their libraries.`}
        confirmLabel="Delete Project"
        destructive
        onConfirm={() => {
          if (deleteTarget) deleteProject(deleteTarget.id);
        }}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
