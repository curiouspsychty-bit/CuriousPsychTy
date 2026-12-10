import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useStudio } from '../../context/StudioContext.tsx';
import type {
  Project,
  Script,
  ScriptAuthorshipType,
  ScriptStyleCategory,
  ScriptStyleObservation,
  ScriptStyleProfile,
  ScriptVideoType,
} from '../../types/studio.ts';
import { StudioModal } from '../ui/StudioPrimitives.tsx';

export const AUTHORSHIP_OPTIONS: Array<{
  value: ScriptAuthorshipType;
  label: string;
  shortLabel: string;
  feedsProfile: boolean;
}> = [
  {
    value: 'user_written',
    label: 'Personally Written',
    shortLabel: 'Written by you',
    feedsProfile: true,
  },
  {
    value: 'user_approved',
    label: 'Approved Style Example',
    shortLabel: 'Approved',
    feedsProfile: true,
  },
  {
    value: 'user_edited',
    label: 'Edited / Corrected by You',
    shortLabel: 'Edited',
    feedsProfile: true,
  },
  {
    value: 'temporary_reference',
    label: 'Temporary Reference Only',
    shortLabel: 'Temp Ref',
    feedsProfile: false,
  },
  {
    value: 'ai_draft',
    label: 'Unapproved AI Draft',
    shortLabel: 'AI Draft',
    feedsProfile: false,
  },
];

export const STYLE_CATEGORIES: ScriptStyleCategory[] = [
  'Storytelling',
  'Deep Dive',
  'Hook Example',
  'Published Video',
  'Short-Form',
  'General',
];

export function getAuthorshipShortLabel(type?: ScriptAuthorshipType): string {
  const found = AUTHORSHIP_OPTIONS.find((o) => o.value === type);
  return found ? found.shortLabel : 'Written by you';
}

export function buildSelectedScriptsPayload(
  scripts: Script[],
  projects: Project[],
  selectedIds: string[],
  excludeScriptId?: string
) {
  const projectMap = new Map(projects.map((p) => [p.id, p.title]));
  const idSet = new Set(selectedIds);
  return scripts
    .filter((s) => !s.archivedAt && idSet.has(s.id) && s.id !== excludeScriptId)
    .slice(0, 8)
    .map((s) => ({
      id: s.id,
      title: s.title,
      projectId: s.projectId,
      projectTitle: s.projectId ? projectMap.get(s.projectId) : undefined,
      videoType: s.videoType,
      topic: s.topic,
      authorshipType: s.authorshipType || 'user_written',
      styleCategory: s.styleCategory,
      styleNotes: s.styleNotes,
      content: s.content,
      originalContentSnapshot: s.originalContentSnapshot,
      styleObservation: s.styleObservation,
    }));
}

type DrawerTab = 'task_refs' | 'library' | 'voice';

interface ScriptLearningDrawerProps {
  open: boolean;
  onClose: () => void;
  initialTab?: DrawerTab;
  selectedScriptIds: string[];
  onChangeSelectedScriptIds: (nextIds: string[]) => void;
  activeScript?: Script | null;
  activeScriptDraftContent?: string;
  activeScriptTitle?: string;
  defaultProjectFilterId?: string;
  taskLabel?: string;
}

export const ScriptLearningDrawer: React.FC<ScriptLearningDrawerProps> = ({
  open,
  onClose,
  initialTab = 'task_refs',
  selectedScriptIds,
  onChangeSelectedScriptIds,
  activeScript,
  activeScriptDraftContent,
  activeScriptTitle,
  defaultProjectFilterId,
  taskLabel = 'this task',
}) => {
  const {
    store,
    cloudUser,
    createScript,
    saveScript,
    updateSettings,
  } = useStudio();

  const [tab, setTab] = useState<DrawerTab>(initialTab);
  const [projectFilter, setProjectFilter] = useState<string>(defaultProjectFilterId || 'all');
  const [libraryCategoryFilter, setLibraryCategoryFilter] = useState<string>('all');
  const [search, setSearch] = useState('');

  const [analyzingId, setAnalyzingId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [expandedObsId, setExpandedObsId] = useState<string | null>(null);
  const [viewingOriginalScript, setViewingOriginalScript] = useState<Script | null>(null);

  // Import past script inline form
  const [importOpen, setImportOpen] = useState(false);
  const [importTitle, setImportTitle] = useState('');
  const [importContent, setImportContent] = useState('');
  const [importProjectId, setImportProjectId] = useState(defaultProjectFilterId || '');
  const [importCategory, setImportCategory] = useState<ScriptStyleCategory>('Storytelling');
  const [importAuthorship, setImportAuthorship] = useState<ScriptAuthorshipType>('user_written');
  const [importVideoType, setImportVideoType] = useState<ScriptVideoType>('Long-form Video');
  const [importNotes, setImportNotes] = useState('');
  const [importAnalyzeAfter, setImportAnalyzeAfter] = useState(true);

  // Voice profile controls
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);

  const profile: ScriptStyleProfile | undefined = store.settings.scriptStyleProfile;
  const profileEnabled = profile?.enabled !== false;

  const projectMap = useMemo(
    () => new Map(store.projects.map((p) => [p.id, p.title])),
    [store.projects]
  );

  // Filter scripts scoped strictly to current signed-in user (when cloud auth is active)
  const userScripts = useMemo(() => {
    const uid = cloudUser?.uid;
    return store.scripts
      .filter((s) => !s.archivedAt && (!uid || !s.ownerId || s.ownerId === uid))
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }, [store.scripts, cloudUser?.uid]);

  const selectableScripts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return userScripts.filter((s) => {
      if (activeScript && s.id === activeScript.id) return false;
      if (projectFilter === 'saved_refs' && !s.isStyleReference) return false;
      if (projectFilter !== 'all' && projectFilter !== 'saved_refs' && s.projectId !== projectFilter) {
        return false;
      }
      if (q) {
        const hay = `${s.title} ${s.topic} ${s.styleCategory || ''} ${s.styleNotes || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [userScripts, activeScript, projectFilter, search]);

  const libraryScripts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return userScripts.filter((s) => {
      if (!s.isStyleReference) return false;
      if (libraryCategoryFilter !== 'all' && (s.styleCategory || 'General') !== libraryCategoryFilter) {
        return false;
      }
      if (q) {
        const hay = `${s.title} ${s.topic} ${s.styleNotes || ''} ${s.content.slice(0, 300)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [userScripts, libraryCategoryFilter, search]);

  const toggleSelectScript = (id: string) => {
    if (selectedScriptIds.includes(id)) {
      onChangeSelectedScriptIds(selectedScriptIds.filter((x) => x !== id));
    } else {
      if (selectedScriptIds.length >= 8) {
        setErrorMessage('You can attach up to 8 reference scripts per task to keep AI focus sharp.');
        window.setTimeout(() => setErrorMessage(''), 3000);
        return;
      }
      onChangeSelectedScriptIds([...selectedScriptIds, id]);
    }
  };

  const flashStatus = (msg: string) => {
    setErrorMessage('');
    setStatusMessage(msg);
    window.setTimeout(() => setStatusMessage(''), 4000);
  };

  const runAnalyzeScript = async (
    script: Script,
    overrideAuthorship?: ScriptAuthorshipType,
    overrideContent?: string
  ) => {
    const text = (overrideContent ?? script.originalContentSnapshot ?? script.content ?? '').trim();
    if (text.length < 40) {
      setErrorMessage('Script needs at least ~40 characters before AI can analyze its writing patterns.');
      return;
    }
    const authType = overrideAuthorship || script.authorshipType || 'user_written';
    setAnalyzingId(script.id);
    setErrorMessage('');
    try {
      const res = await fetch('/api/gemini/script-style/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scriptId: script.id,
          title: script.title,
          content: text,
          videoType: script.videoType,
          authorshipType: authType,
          styleNotes: script.styleNotes,
          existingProfile: profile,
          updateProfile: true,
          ownerId: cloudUser?.uid,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        observation?: ScriptStyleObservation;
        profileUpdated?: boolean;
        updatedProfile?: ScriptStyleProfile;
        error?: string;
      };
      if (!res.ok || !data.observation) {
        setErrorMessage(data.error || `Style analysis failed (${res.status}).`);
        return;
      }

      // Preserve original script content untouched — only attach observation metadata
      saveScript(script.id, {
        styleObservation: data.observation,
        originalContentSnapshot: script.originalContentSnapshot || text,
        authorshipType: authType,
        ownerId: script.ownerId || cloudUser?.uid,
      });

      if (data.profileUpdated && data.updatedProfile) {
        updateSettings({ scriptStyleProfile: data.updatedProfile });
        flashStatus(`Learned patterns from "${script.title}" and updated your Filipino voice profile.`);
      } else {
        flashStatus(
          `Analyzed "${script.title}" for inspection (kept out of permanent profile because it is marked ${getAuthorshipShortLabel(authType)}).`
        );
      }
      setExpandedObsId(script.id);
    } catch (err) {
      setErrorMessage((err as Error).message || 'Network error while analyzing script.');
    } finally {
      setAnalyzingId(null);
    }
  };

  const handleSaveCurrentAsReference = async () => {
    if (!activeScript) return;
    const body = (activeScriptDraftContent ?? activeScript.content ?? '').trim();
    if (!body) {
      setErrorMessage('Write or paste some script content first before saving it as a reference.');
      return;
    }
    const authType: ScriptAuthorshipType =
      activeScript.authorshipType && activeScript.authorshipType !== 'ai_draft'
        ? activeScript.authorshipType
        : 'user_written';

    saveScript(activeScript.id, {
      isStyleReference: true,
      authorshipType: authType,
      styleCategory: activeScript.styleCategory || 'Storytelling',
      originalContentSnapshot: activeScript.originalContentSnapshot || body,
      ownerId: activeScript.ownerId || cloudUser?.uid,
    });
    flashStatus(`Saved "${activeScriptTitle || activeScript.title}" to your Script Reference Library (original preserved).`);
  };

  const handleImportPastScript = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedTitle = importTitle.trim();
    const cleanedBody = importContent.trim();
    if (!cleanedTitle || cleanedBody.length < 20) {
      setErrorMessage('Enter a title and paste your script content to save it as a reference.');
      return;
    }

    const created = createScript({
      title: cleanedTitle,
      projectId: importProjectId || undefined,
      videoType: importVideoType,
      topic: importCategory,
      targetAudience: 'Filipino psychology viewers',
      status: importAuthorship === 'user_approved' ? 'Final' : 'Draft',
      content: cleanedBody,
      notes: importNotes.trim(),
      ownerId: cloudUser?.uid,
      authorshipType: importAuthorship,
      isStyleReference: true,
      styleCategory: importCategory,
      styleNotes: importNotes.trim() || undefined,
      originalContentSnapshot: cleanedBody,
    });

    setImportTitle('');
    setImportContent('');
    setImportNotes('');
    setImportOpen(false);

    if (importAnalyzeAfter && cleanedBody.length >= 40) {
      await runAnalyzeScript(created, importAuthorship, cleanedBody);
    } else {
      flashStatus(`Saved "${created.title}" to your Script Reference Library.`);
    }
  };

  const handleToggleProfileEnabled = () => {
    const next: ScriptStyleProfile = profile
      ? { ...profile, enabled: !profileEnabled, updatedAt: new Date().toISOString() }
      : {
          ownerId: cloudUser?.uid,
          enabled: !profileEnabled,
          updatedAt: new Date().toISOString(),
          analyzedScriptCount: 0,
          approvedScriptCount: 0,
          correctionCount: 0,
          analyzedScriptIds: [],
          overviewSummary: '',
          languagePatterns: [],
          storytellingPatterns: [],
          openingHookPatterns: [],
          sentenceAndTonePatterns: [],
          transitionPatterns: [],
          conceptSimplificationPatterns: [],
          emotionalPacingPatterns: [],
          endingPatterns: [],
          avoidPatterns: [],
          customCreatorRules: '',
          recentFeedback: [],
        };
    updateSettings({ scriptStyleProfile: next });
  };

  const handleUpdateCustomRules = (rulesText: string) => {
    const next: ScriptStyleProfile = profile
      ? { ...profile, customCreatorRules: rulesText, updatedAt: new Date().toISOString() }
      : {
          ownerId: cloudUser?.uid,
          enabled: true,
          updatedAt: new Date().toISOString(),
          analyzedScriptCount: 0,
          approvedScriptCount: 0,
          correctionCount: 0,
          analyzedScriptIds: [],
          overviewSummary: '',
          languagePatterns: [],
          storytellingPatterns: [],
          openingHookPatterns: [],
          sentenceAndTonePatterns: [],
          transitionPatterns: [],
          conceptSimplificationPatterns: [],
          emotionalPacingPatterns: [],
          endingPatterns: [],
          avoidPatterns: [],
          customCreatorRules: rulesText,
          recentFeedback: [],
        };
    updateSettings({ scriptStyleProfile: next });
  };

  const handleDeleteFeedbackItem = (fbId: string) => {
    if (!profile) return;
    updateSettings({
      scriptStyleProfile: {
        ...profile,
        recentFeedback: (profile.recentFeedback || []).filter((f) => f.id !== fbId),
        updatedAt: new Date().toISOString(),
      },
    });
  };

  const handleResetProfile = () => {
    updateSettings({
      scriptStyleProfile: {
        ownerId: cloudUser?.uid,
        enabled: true,
        updatedAt: new Date().toISOString(),
        analyzedScriptCount: 0,
        approvedScriptCount: 0,
        correctionCount: 0,
        analyzedScriptIds: [],
        overviewSummary: '',
        languagePatterns: [],
        storytellingPatterns: [],
        openingHookPatterns: [],
        sentenceAndTonePatterns: [],
        transitionPatterns: [],
        conceptSimplificationPatterns: [],
        emotionalPacingPatterns: [],
        endingPatterns: [],
        avoidPatterns: [],
        customCreatorRules: profile?.customCreatorRules || '',
        recentFeedback: [],
      },
    });
    setConfirmResetOpen(false);
    flashStatus('Learned style profile cleared. Your saved scripts were preserved untouched.');
  };

  const selectAllFromCurrentProject = () => {
    if (projectFilter === 'all' || projectFilter === 'saved_refs') return;
    const ids = selectableScripts.map((s) => s.id).slice(0, 8);
    onChangeSelectedScriptIds(Array.from(new Set([...selectedScriptIds, ...ids])).slice(0, 8));
  };

  return (
    <>
      <StudioModal
        open={open}
        onClose={onClose}
        title="Script Voice & References"
        subtitle="Personal Filipino/Tagalog storytelling adaptation and manual per-task script references."
        maxWidth="max-w-2xl"
      >
        <div className="space-y-3.5 text-xs text-zinc-200">
          {/* Segmented Tab Switcher */}
          <div className="flex items-center gap-1 p-1 rounded-xl bg-[#0e0e12] border border-white/10">
            {(
              [
                { id: 'task_refs', label: `Task References (${selectedScriptIds.length})` },
                { id: 'library', label: `Style Library (${libraryScripts.length})` },
                { id: 'voice', label: 'Learned Voice' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`flex-1 px-2.5 py-2 rounded-lg text-[11px] sm:text-xs font-medium transition-colors whitespace-nowrap ${
                  tab === t.id
                    ? 'bg-white text-black font-semibold'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {statusMessage && (
            <div className="px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-white text-[11px] leading-snug">
              {statusMessage}
            </div>
          )}
          {errorMessage && (
            <div className="px-3 py-2 rounded-xl bg-red-500/10 border border-red-400/25 text-red-300 text-[11px] leading-snug">
              {errorMessage}
            </div>
          )}

          {/* ==============================================================
           * TAB 1: TASK REFERENCES (Project-Based Manual Selection)
           * ============================================================ */}
          {tab === 'task_refs' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                <span>
                  Only the scripts you check below are used by the AI for {taskLabel}.
                </span>
                {selectedScriptIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onChangeSelectedScriptIds([])}
                    className="text-zinc-300 hover:text-white underline underline-offset-2 shrink-0"
                  >
                    Clear ({selectedScriptIds.length})
                  </button>
                )}
              </div>

              {/* Project filter + search */}
              <div className="flex flex-col sm:flex-row gap-2">
                <select
                  aria-label="Filter scripts by project"
                  value={projectFilter}
                  onChange={(e) => setProjectFilter(e.target.value)}
                  className="rounded-xl bg-[#0e0e12] border border-white/12 px-3 py-2 text-xs text-white focus:outline-none focus:border-white/35 sm:w-52"
                >
                  <option value="all">All Projects & Scripts</option>
                  <option value="saved_refs">Saved Style References</option>
                  {store.projects
                    .filter((p) => !p.archivedAt)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title}
                      </option>
                    ))}
                </select>
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search scripts by title or topic..."
                    className="w-full rounded-xl bg-[#0e0e12] border border-white/12 pl-8 pr-8 py-2 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/35"
                  />
                  {search && (
                    <button
                      type="button"
                      onClick={() => setSearch('')}
                      aria-label="Clear search"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-white"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {projectFilter !== 'all' &&
                projectFilter !== 'saved_refs' &&
                selectableScripts.length > 0 && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={selectAllFromCurrentProject}
                      className="text-[11px] text-zinc-300 hover:text-white underline underline-offset-2"
                    >
                      Select all in this project
                    </button>
                  </div>
                )}

              <div className="max-h-[46vh] overflow-y-auto space-y-2 pr-0.5">
                {selectableScripts.length === 0 ? (
                  <div className="py-8 text-center rounded-xl border border-white/10 bg-[#0b0b0e] px-4 space-y-2">
                    <p className="text-zinc-400">No matching scripts found.</p>
                    <button
                      type="button"
                      onClick={() => {
                        setTab('library');
                        setImportOpen(true);
                      }}
                      className="text-white font-medium underline underline-offset-2"
                    >
                      Import a past Tagalog script as reference
                    </button>
                  </div>
                ) : (
                  selectableScripts.map((s) => {
                    const checked = selectedScriptIds.includes(s.id);
                    const pTitle = s.projectId ? projectMap.get(s.projectId) : undefined;
                    const wordCnt = (s.originalContentSnapshot || s.content || '')
                      .trim()
                      .split(/\s+/)
                      .filter(Boolean).length;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => toggleSelectScript(s.id)}
                        className={`w-full text-left p-3 rounded-xl border transition-colors flex items-start gap-3 ${
                          checked
                            ? 'bg-white/[0.08] border-white/40'
                            : 'bg-[#0b0b0e] border-white/10 hover:border-white/25'
                        }`}
                      >
                        <div
                          className={`w-4 h-4 rounded flex items-center justify-center shrink-0 mt-0.5 border ${
                            checked
                              ? 'bg-white border-white text-black'
                              : 'border-white/30 bg-transparent'
                          }`}
                        >
                          {checked && <Check className="w-3 h-3 stroke-[3]" />}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <p className="font-semibold text-white truncate">{s.title}</p>
                            <span className="text-[10px] text-zinc-500 tabular-nums shrink-0">
                              {wordCnt} words
                            </span>
                          </div>
                          <p className="text-[11px] text-zinc-400 mt-0.5 truncate">
                            {getAuthorshipShortLabel(s.authorshipType)}
                            {pTitle ? ` · ${pTitle}` : ''}
                            {s.isStyleReference ? ' · In Style Library' : ''}
                            {s.styleObservation ? ' · Analyzed' : ''}
                          </p>
                          {(s.styleNotes || s.content) && (
                            <p className="text-[11px] text-zinc-500 mt-1 line-clamp-1">
                              {s.styleNotes || s.content.slice(0, 120)}
                            </p>
                          )}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* ==============================================================
           * TAB 2: STYLE LIBRARY (Personal Script Reference Library)
           * ============================================================ */}
          {tab === 'library' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {activeScript && !activeScript.isStyleReference && (
                    <button
                      type="button"
                      onClick={() => void handleSaveCurrentAsReference()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white text-black font-semibold text-[11px] hover:bg-zinc-200 transition-colors"
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      <span>Save Current Script</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setImportOpen((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/18 bg-[#121216] text-white font-medium text-[11px] hover:border-white/40 transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{importOpen ? 'Close Form' : 'Import Past Script'}</span>
                  </button>
                </div>

                <select
                  aria-label="Filter library category"
                  value={libraryCategoryFilter}
                  onChange={(e) => setLibraryCategoryFilter(e.target.value)}
                  className="rounded-lg bg-[#0e0e12] border border-white/12 px-2.5 py-1.5 text-[11px] text-white focus:outline-none"
                >
                  <option value="all">All Categories</option>
                  {STYLE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              {importOpen && (
                <form
                  onSubmit={handleImportPastScript}
                  className="p-3.5 rounded-xl bg-[#0d0d11] border border-white/18 space-y-2.5"
                >
                  <p className="font-semibold text-white text-xs">
                    Add Personal Script Reference (Original Preserved)
                  </p>
                  <input
                    type="text"
                    required
                    value={importTitle}
                    onChange={(e) => setImportTitle(e.target.value)}
                    placeholder="Script title (e.g. Bakit Ka Laging Pagod Kahit Wala Kang Ginagawa?)"
                    className="w-full rounded-lg bg-[#070709] border border-white/12 px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/35"
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <select
                      value={importAuthorship}
                      onChange={(e) => setImportAuthorship(e.target.value as ScriptAuthorshipType)}
                      className="rounded-lg bg-[#070709] border border-white/12 px-2.5 py-1.5 text-[11px] text-white"
                    >
                      {AUTHORSHIP_OPTIONS.filter((o) => o.value !== 'ai_draft').map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                    <select
                      value={importCategory}
                      onChange={(e) => setImportCategory(e.target.value as ScriptStyleCategory)}
                      className="rounded-lg bg-[#070709] border border-white/12 px-2.5 py-1.5 text-[11px] text-white"
                    >
                      {STYLE_CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                    <select
                      value={importProjectId}
                      onChange={(e) => setImportProjectId(e.target.value)}
                      className="rounded-lg bg-[#070709] border border-white/12 px-2.5 py-1.5 text-[11px] text-white"
                    >
                      <option value="">No Linked Project</option>
                      {store.projects
                        .filter((p) => !p.archivedAt)
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.title}
                          </option>
                        ))}
                    </select>
                  </div>
                  <textarea
                    required
                    rows={5}
                    value={importContent}
                    onChange={(e) => setImportContent(e.target.value)}
                    placeholder="Paste your Tagalog / Taglish script here..."
                    className="w-full rounded-lg bg-[#070709] border border-white/12 px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/35 resize-y"
                  />
                  <input
                    type="text"
                    value={importNotes}
                    onChange={(e) => setImportNotes(e.target.value)}
                    placeholder="Optional note (e.g. Gusto ko yung transition dito from kwento to psychology)"
                    className="w-full rounded-lg bg-[#070709] border border-white/12 px-3 py-1.5 text-[11px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/35"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <label className="inline-flex items-center gap-2 text-[11px] text-zinc-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={importAnalyzeAfter}
                        onChange={(e) => setImportAnalyzeAfter(e.target.checked)}
                        className="accent-white"
                      />
                      <span>
                        {importAuthorship === 'temporary_reference'
                          ? 'Analyze patterns (temp ref — will NOT alter voice profile)'
                          : 'Analyze writing patterns & update voice profile'}
                      </span>
                    </label>
                    <div className="flex items-center gap-2">
                      <select
                        value={importVideoType}
                        onChange={(e) => setImportVideoType(e.target.value as ScriptVideoType)}
                        className="rounded-lg bg-[#070709] border border-white/12 px-2 py-1.5 text-[11px] text-zinc-300"
                      >
                        <option value="Long-form Video">Long-form</option>
                        <option value="Short-form Video">Short-form</option>
                        <option value="Video Essay">Video Essay</option>
                        <option value="Experimental">Experimental</option>
                      </select>
                      <button
                        type="submit"
                        className="px-3.5 py-1.5 rounded-lg bg-white text-black font-semibold text-[11px] hover:bg-zinc-200 transition-colors"
                      >
                        Save Reference
                      </button>
                    </div>
                  </div>
                </form>
              )}

              <div className="max-h-[44vh] overflow-y-auto space-y-2.5 pr-0.5">
                {libraryScripts.length === 0 ? (
                  <div className="py-8 text-center rounded-xl border border-white/10 bg-[#0b0b0e] px-4 space-y-1.5">
                    <p className="text-zinc-300 font-medium">Your Script Reference Library is empty</p>
                    <p className="text-[11px] text-zinc-500">
                      Save personally written, edited, or published Filipino scripts here so the AI learns your authentic storytelling voice.
                    </p>
                  </div>
                ) : (
                  libraryScripts.map((s) => {
                    const isSelected = selectedScriptIds.includes(s.id);
                    const isExpanded = expandedObsId === s.id;
                    const isAnalyzing = analyzingId === s.id;
                    const obs = s.styleObservation;
                    return (
                      <div
                        key={s.id}
                        className="p-3 rounded-xl border border-white/10 bg-[#0b0b0e] space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-semibold text-white truncate">{s.title}</p>
                            <p className="text-[11px] text-zinc-400 mt-0.5">
                              {s.styleCategory || 'General'}
                              {s.projectId && projectMap.get(s.projectId)
                                ? ` · ${projectMap.get(s.projectId)}`
                                : ''}
                              {obs ? ' · Patterns learned' : ' · Not analyzed yet'}
                            </p>
                          </div>
                          <select
                            aria-label="Script authorship provenance"
                            value={s.authorshipType || 'user_written'}
                            onChange={(e) =>
                              saveScript(s.id, {
                                authorshipType: e.target.value as ScriptAuthorshipType,
                              })
                            }
                            className="rounded-lg bg-[#141418] border border-white/12 px-2 py-1 text-[10px] text-zinc-200 shrink-0"
                          >
                            {AUTHORSHIP_OPTIONS.map((o) => (
                              <option key={o.value} value={o.value}>
                                {o.shortLabel}
                              </option>
                            ))}
                          </select>
                        </div>

                        {s.styleNotes && (
                          <p className="text-[11px] text-zinc-400 italic">“{s.styleNotes}”</p>
                        )}

                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          <button
                            type="button"
                            disabled={isAnalyzing}
                            onClick={() => void runAnalyzeScript(s)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#15151a] border border-white/15 text-[11px] text-white hover:bg-white hover:text-black transition-colors disabled:opacity-50"
                          >
                            {isAnalyzing ? (
                              <RefreshCw className="w-3 h-3 animate-spin" />
                            ) : (
                              <Sparkles className="w-3 h-3" />
                            )}
                            <span>{isAnalyzing ? 'Analyzing...' : obs ? 'Re-Analyze' : 'Analyze Patterns'}</span>
                          </button>

                          {(!activeScript || activeScript.id !== s.id) && (
                            <button
                              type="button"
                              onClick={() => toggleSelectScript(s.id)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] transition-colors ${
                                isSelected
                                  ? 'bg-white text-black border-white font-semibold'
                                  : 'bg-[#121216] border-white/12 text-zinc-300 hover:text-white'
                              }`}
                            >
                              {isSelected && <Check className="w-3 h-3" />}
                              <span>{isSelected ? 'Selected for Task' : 'Use in Task'}</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => setViewingOriginalScript(s)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] text-zinc-400 hover:text-white"
                          >
                            <Eye className="w-3 h-3" />
                            <span>Original</span>
                          </button>

                          {obs && (
                            <button
                              type="button"
                              onClick={() => setExpandedObsId(isExpanded ? null : s.id)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] text-zinc-300 hover:text-white"
                            >
                              <span>Insights</span>
                              {isExpanded ? (
                                <ChevronUp className="w-3 h-3" />
                              ) : (
                                <ChevronDown className="w-3 h-3" />
                              )}
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => {
                              saveScript(s.id, { isStyleReference: false });
                              flashStatus(`Removed "${s.title}" from Style Library (script kept in workspace).`);
                            }}
                            title="Remove from Style Library (keeps script)"
                            className="ml-auto p-1 text-zinc-500 hover:text-red-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {obs && isExpanded && (
                          <div className="mt-2 pt-2 border-t border-white/10 space-y-1.5 text-[11px] text-zinc-300 leading-relaxed">
                            <p className="text-white font-medium">{obs.summary}</p>
                            <p><span className="text-zinc-500">Language:</span> {obs.languagePatterns}</p>
                            <p><span className="text-zinc-500">Flow:</span> {obs.storytellingStructure}</p>
                            <p><span className="text-zinc-500">Hooks:</span> {obs.openingHooks}</p>
                            <p><span className="text-zinc-500">Tone:</span> {obs.sentenceAndTone}</p>
                            <p><span className="text-zinc-500">Transitions:</span> {obs.transitions}</p>
                            <p><span className="text-zinc-500">Simplification:</span> {obs.conceptSimplification}</p>
                            <p><span className="text-zinc-500">Pacing:</span> {obs.emotionalPacing}</p>
                            <p><span className="text-zinc-500">Endings:</span> {obs.endingsAndConclusions}</p>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* ==============================================================
           * TAB 3: LEARNED VOICE PROFILE & CORRECTION FEEDBACK
           * ============================================================ */}
          {tab === 'voice' && (
            <div className="space-y-3.5 max-h-[54vh] overflow-y-auto pr-0.5">
              <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#0d0d11] border border-white/12">
                <div>
                  <p className="font-semibold text-white">Apply Learned Filipino Style Profile</p>
                  <p className="text-[11px] text-zinc-400 mt-0.5">
                    {profile?.analyzedScriptCount || 0} analyzed scripts · {profile?.approvedScriptCount || 0} approved · {profile?.correctionCount || 0} corrections
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleToggleProfileEnabled}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-colors shrink-0 ${
                    profileEnabled
                      ? 'bg-white text-black'
                      : 'bg-[#1a1a20] text-zinc-400 border border-white/12'
                  }`}
                >
                  {profileEnabled ? 'Active' : 'Paused'}
                </button>
              </div>

              {profile?.overviewSummary ? (
                <div className="p-3 rounded-xl bg-[#0b0b0e] border border-white/10 space-y-1">
                  <p className="text-[11px] font-semibold text-zinc-300">Core Voice Understanding</p>
                  <p className="text-xs text-zinc-100 leading-relaxed">{profile.overviewSummary}</p>
                </div>
              ) : (
                <div className="p-4 rounded-xl bg-[#0b0b0e] border border-white/10 text-center space-y-1">
                  <p className="text-zinc-300 font-medium">No writing patterns learned yet</p>
                  <p className="text-[11px] text-zinc-500">
                    Open the Style Library tab, save or import your personally written Tagalog scripts, and click Analyze Patterns. Temporary references never alter this profile.
                  </p>
                </div>
              )}

              {/* 8 Learned Dimensions */}
              {profile && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {(
                    [
                      ['Tagalog / Taglish Patterns', profile.languagePatterns],
                      ['Storytelling Flow', profile.storytellingPatterns],
                      ['Opening Hooks', profile.openingHookPatterns],
                      ['Sentence & Tone', profile.sentenceAndTonePatterns],
                      ['Transitions', profile.transitionPatterns],
                      ['Simplifying Psychology', profile.conceptSimplificationPatterns],
                      ['Emotional Pacing', profile.emotionalPacingPatterns],
                      ['Endings & Conclusions', profile.endingPatterns],
                      ['Patterns to Avoid', profile.avoidPatterns],
                    ] as Array<[string, string[] | undefined]>
                  )
                    .filter(([, arr]) => arr && arr.length > 0)
                    .map(([label, arr]) => (
                      <div
                        key={label}
                        className="p-2.5 rounded-xl bg-[#0b0b0e] border border-white/10 space-y-1"
                      >
                        <p className="text-[11px] font-semibold text-white">{label}</p>
                        <ul className="space-y-1 pl-3.5 list-disc text-[11px] text-zinc-300 leading-snug">
                          {(arr || []).slice(0, 3).map((item, i) => (
                            <li key={i}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    ))}
                </div>
              )}

              {/* Custom Creator Voice Rules */}
              <div className="space-y-1.5">
                <label className="block text-[11px] font-semibold text-zinc-300">
                  Personal Voice Rules (optional — always honored)
                </label>
                <textarea
                  rows={3}
                  value={profile?.customCreatorRules || ''}
                  onChange={(e) => handleUpdateCustomRules(e.target.value)}
                  placeholder="e.g. Huwag gumamit ng 'Welcome back to my channel'. Mas gusto ko yung parang kausap ko lang yung kaibigan ko sa gabi..."
                  className="w-full rounded-xl bg-[#0b0b0e] border border-white/12 px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/35 resize-y"
                />
              </div>

              {/* Correction Feedback History */}
              {profile?.recentFeedback && profile.recentFeedback.length > 0 && (
                <div className="space-y-2">
                  <p className="text-[11px] font-semibold text-zinc-300">
                    Learned From Your Corrections ({profile.recentFeedback.length})
                  </p>
                  {profile.recentFeedback.map((fb) => (
                    <div
                      key={fb.id}
                      className="p-2.5 rounded-xl bg-[#0b0b0e] border border-white/10 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-white truncate">
                          {fb.scriptTitle}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleDeleteFeedbackItem(fb.id)}
                          aria-label="Remove feedback signal"
                          className="text-zinc-500 hover:text-red-400 p-0.5"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                      <ul className="space-y-0.5 pl-3.5 list-disc text-[11px] text-zinc-300">
                        {fb.learnedAdjustments.map((adj, i) => (
                          <li key={i}>{adj}</li>
                        ))}
                      </ul>
                      {fb.note && (
                        <p className="text-[10px] text-zinc-500 italic">Note: {fb.note}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Reset Profile */}
              {(profile?.analyzedScriptCount || profile?.correctionCount) ? (
                <div className="pt-2 border-t border-white/10 flex items-center justify-between">
                  {confirmResetOpen ? (
                    <div className="flex items-center gap-2 text-[11px]">
                      <span className="text-zinc-300">Clear learned profile? Scripts stay safe.</span>
                      <button
                        type="button"
                        onClick={handleResetProfile}
                        className="px-2.5 py-1 rounded-lg bg-red-500/20 border border-red-400/40 text-red-200 font-medium"
                      >
                        Confirm Reset
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmResetOpen(false)}
                        className="text-zinc-400 hover:text-white"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmResetOpen(true)}
                      className="text-[11px] text-zinc-500 hover:text-red-400 underline underline-offset-2"
                    >
                      Reset learned style profile
                    </button>
                  )}
                </div>
              ) : null}
            </div>
          )}

          <div className="flex items-center justify-end pt-2 border-t border-white/10">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-white text-black font-semibold text-xs hover:bg-zinc-200 transition-colors"
            >
              Done
            </button>
          </div>
        </div>
      </StudioModal>

      {/* Untouched Original Script Preview Modal */}
      <StudioModal
        open={Boolean(viewingOriginalScript)}
        onClose={() => setViewingOriginalScript(null)}
        title={viewingOriginalScript?.title || 'Original Script'}
        subtitle="Preserved original snapshot (never overwritten by AI analysis)"
        maxWidth="max-w-xl"
      >
        <div className="max-h-[60vh] overflow-y-auto whitespace-pre-wrap text-xs text-zinc-200 leading-relaxed font-sans bg-[#08080a] border border-white/10 rounded-xl p-3.5">
          {viewingOriginalScript?.originalContentSnapshot || viewingOriginalScript?.content || ''}
        </div>
      </StudioModal>
    </>
  );
};
