import type {
  Project,
  Script,
  ScriptAuthorshipType,
  ScriptCorrectionFeedback,
  ScriptStyleObservation,
  ScriptStyleProfile,
} from '../src/types/studio.ts';

export interface SelectedScriptPayload {
  id: string;
  title: string;
  projectId?: string;
  projectTitle?: string;
  videoType?: string;
  topic?: string;
  authorshipType?: ScriptAuthorshipType;
  styleCategory?: string;
  styleNotes?: string;
  content: string;
  originalContentSnapshot?: string;
  styleObservation?: ScriptStyleObservation;
}

const AUTHORSHIP_LABELS: Record<ScriptAuthorshipType, string> = {
  user_written: 'Personally Written Original (high style authority)',
  user_approved: 'Creator-Approved Final Script (high style authority)',
  user_edited: 'Creator-Edited / Corrected Script (high refinement authority)',
  ai_draft: 'Unapproved AI Draft (low style authority — do not treat as preferred voice)',
  temporary_reference:
    'Temporary Reference Only (use for context/inspiration on THIS task only; do NOT treat as default preferred style)',
};

export function isStyleLearningEligible(authorship?: ScriptAuthorshipType): boolean {
  return (
    authorship === 'user_written' ||
    authorship === 'user_approved' ||
    authorship === 'user_edited'
  );
}

export function createEmptyScriptStyleProfile(ownerId?: string): ScriptStyleProfile {
  return {
    ownerId,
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
    customCreatorRules: '',
    recentFeedback: [],
  };
}

function dedupeCapped(items: string[], maxItems = 10): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const cleaned = String(raw || '').trim().replace(/\s+/g, ' ');
    if (!cleaned || cleaned.length < 4) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned.slice(0, 260));
    if (out.length >= maxItems) break;
  }
  return out;
}

export function mergeObservationIntoStyleProfile(
  existing: ScriptStyleProfile | undefined,
  observation: ScriptStyleObservation,
  meta: {
    scriptId: string;
    authorshipType: ScriptAuthorshipType;
    ownerId?: string;
    synthesizedOverview?: string;
  }
): ScriptStyleProfile {
  const base = existing ? { ...existing } : createEmptyScriptStyleProfile(meta.ownerId);

  // Never pollute the permanent personal style profile with temporary references or unapproved AI drafts
  if (!isStyleLearningEligible(meta.authorshipType)) {
    return base;
  }

  const prevIds = Array.isArray(base.analyzedScriptIds) ? base.analyzedScriptIds : [];
  const isNewScript = !prevIds.includes(meta.scriptId);
  const nextIds = isNewScript ? [...prevIds, meta.scriptId].slice(-80) : prevIds;

  return {
    ...base,
    ownerId: meta.ownerId || base.ownerId,
    enabled: base.enabled !== false,
    updatedAt: new Date().toISOString(),
    analyzedScriptIds: nextIds,
    analyzedScriptCount: nextIds.length,
    approvedScriptCount:
      meta.authorshipType === 'user_approved' && isNewScript
        ? (base.approvedScriptCount || 0) + 1
        : base.approvedScriptCount || 0,
    overviewSummary:
      (meta.synthesizedOverview && meta.synthesizedOverview.trim()) ||
      observation.summary ||
      base.overviewSummary,
    languagePatterns: dedupeCapped(
      [observation.languagePatterns, ...(base.languagePatterns || [])],
      8
    ),
    storytellingPatterns: dedupeCapped(
      [observation.storytellingStructure, ...(base.storytellingPatterns || [])],
      8
    ),
    openingHookPatterns: dedupeCapped(
      [observation.openingHooks, ...(base.openingHookPatterns || [])],
      8
    ),
    sentenceAndTonePatterns: dedupeCapped(
      [observation.sentenceAndTone, ...(base.sentenceAndTonePatterns || [])],
      8
    ),
    transitionPatterns: dedupeCapped(
      [observation.transitions, ...(base.transitionPatterns || [])],
      8
    ),
    conceptSimplificationPatterns: dedupeCapped(
      [observation.conceptSimplification, ...(base.conceptSimplificationPatterns || [])],
      8
    ),
    emotionalPacingPatterns: dedupeCapped(
      [observation.emotionalPacing, ...(base.emotionalPacingPatterns || [])],
      8
    ),
    endingPatterns: dedupeCapped(
      [observation.endingsAndConclusions, ...(base.endingPatterns || [])],
      8
    ),
    avoidPatterns: dedupeCapped(
      [...(observation.avoidances || []), ...(base.avoidPatterns || [])],
      10
    ),
    recentFeedback: Array.isArray(base.recentFeedback) ? base.recentFeedback.slice(0, 20) : [],
  };
}

export function mergeCorrectionFeedbackIntoProfile(
  existing: ScriptStyleProfile | undefined,
  feedback: ScriptCorrectionFeedback,
  extraAvoidances: string[],
  ownerId?: string
): ScriptStyleProfile {
  const base = existing ? { ...existing } : createEmptyScriptStyleProfile(ownerId);
  const nextFeedback = [feedback, ...(base.recentFeedback || [])].slice(0, 20);

  return {
    ...base,
    ownerId: ownerId || base.ownerId,
    enabled: base.enabled !== false,
    updatedAt: new Date().toISOString(),
    correctionCount: (base.correctionCount || 0) + 1,
    sentenceAndTonePatterns: dedupeCapped(
      [...feedback.learnedAdjustments.slice(0, 3), ...(base.sentenceAndTonePatterns || [])],
      8
    ),
    avoidPatterns: dedupeCapped([...extraAvoidances, ...(base.avoidPatterns || [])], 10),
    recentFeedback: nextFeedback,
  };
}

/**
 * STRICT MANUAL SELECTION: Only formats the exact scripts the creator explicitly selected
 * for this task or conversation. Never auto-includes unselected scripts or the whole library.
 */
export function buildSelectedScriptReferencesBlock(params: {
  selectedScriptIds?: string[];
  selectedScriptsPayload?: SelectedScriptPayload[];
  storeScripts?: Script[];
  projects?: Project[];
  excludeScriptId?: string;
}): { blockText: string; usedScriptIds: string[] } {
  const requestedIds = Array.isArray(params.selectedScriptIds)
    ? Array.from(new Set(params.selectedScriptIds.map((id) => String(id || '').trim()).filter(Boolean)))
    : [];

  if (requestedIds.length === 0 && (!params.selectedScriptsPayload || params.selectedScriptsPayload.length === 0)) {
    return { blockText: '', usedScriptIds: [] };
  }

  const projectTitleMap = new Map<string, string>();
  for (const p of params.projects || []) {
    projectTitleMap.set(p.id, p.title);
  }

  const payloadMap = new Map<string, SelectedScriptPayload>();
  for (const s of params.selectedScriptsPayload || []) {
    if (s && s.id) payloadMap.set(s.id, s);
  }

  const storeMap = new Map<string, Script>();
  for (const s of params.storeScripts || []) {
    if (s && s.id && !s.archivedAt) storeMap.set(s.id, s);
  }

  const orderedIds =
    requestedIds.length > 0
      ? requestedIds
      : Array.from(payloadMap.keys());

  const chosen: SelectedScriptPayload[] = [];
  for (const id of orderedIds) {
    if (params.excludeScriptId && id === params.excludeScriptId) continue;
    const fromPayload = payloadMap.get(id);
    if (fromPayload) {
      chosen.push(fromPayload);
      continue;
    }
    const fromStore = storeMap.get(id);
    if (fromStore) {
      chosen.push({
        id: fromStore.id,
        title: fromStore.title,
        projectId: fromStore.projectId,
        projectTitle: fromStore.projectId ? projectTitleMap.get(fromStore.projectId) : undefined,
        videoType: fromStore.videoType,
        topic: fromStore.topic,
        authorshipType: fromStore.authorshipType,
        styleCategory: fromStore.styleCategory,
        styleNotes: fromStore.styleNotes,
        content: fromStore.content,
        originalContentSnapshot: fromStore.originalContentSnapshot,
        styleObservation: fromStore.styleObservation,
      });
    }
  }

  if (chosen.length === 0) {
    return { blockText: '', usedScriptIds: [] };
  }

  // Budget characters evenly across selected scripts (max 8 scripts per task)
  const limited = chosen.slice(0, 8);
  const perScriptCharBudget = Math.max(1800, Math.floor(16000 / limited.length));

  const sections = limited.map((s, idx) => {
    const authType: ScriptAuthorshipType = s.authorshipType || 'user_written';
    const rawText = (s.originalContentSnapshot || s.content || '').trim();
    const excerpt =
      rawText.length > perScriptCharBudget
        ? `${rawText.slice(0, perScriptCharBudget)}\n[...truncated for prompt budget...]`
        : rawText;

    const metaParts = [
      `Provenance: ${AUTHORSHIP_LABELS[authType]}`,
      s.projectTitle ? `Project: ${s.projectTitle}` : '',
      s.styleCategory ? `Category: ${s.styleCategory}` : '',
      s.videoType ? `Format: ${s.videoType}` : '',
    ].filter(Boolean);

    const obsLine = s.styleObservation?.summary
      ? `\nObserved Style Note: ${s.styleObservation.summary}`
      : '';
    const creatorNote = s.styleNotes?.trim() ? `\nCreator Note: ${s.styleNotes.trim()}` : '';

    return `--- SELECTED SCRIPT REFERENCE ${idx + 1}: "${s.title}" ---\n${metaParts.join(' | ')}${creatorNote}${obsLine}\n\n${excerpt || '(Empty script text)'}`;
  });

  const header = [
    '=== CREATOR-SELECTED SCRIPT REFERENCES (USE ONLY THESE) ===',
    'Study the underlying Filipino/Tagalog storytelling flow, tone, transitions, hook style, and psychology explanation rhythm in these manually selected scripts.',
    'Do NOT imitate or copy any script word-for-word, and do NOT force a single fixed template if the scripts vary in structure.',
    'Respect provenance: prioritize Personally Written, Approved, and Edited scripts for voice; treat Temporary References strictly as situational context for this task.',
  ].join('\n');

  return {
    blockText: `${header}\n\n${sections.join('\n\n')}`,
    usedScriptIds: limited.map((s) => s.id),
  };
}

export function buildLearnedStyleProfileBlock(
  profile: ScriptStyleProfile | undefined,
  enabledOverride?: boolean
): string {
  if (!profile) return '';
  if (enabledOverride === false || profile.enabled === false) return '';

  const hasContent =
    Boolean(profile.overviewSummary?.trim()) ||
    Boolean(profile.customCreatorRules?.trim()) ||
    (profile.languagePatterns?.length ?? 0) > 0 ||
    (profile.storytellingPatterns?.length ?? 0) > 0 ||
    (profile.recentFeedback?.length ?? 0) > 0;

  if (!hasContent) return '';

  const lines: string[] = [
    '=== LEARNED PERSONAL FILIPINO / TAGALOG STORYTELLING PROFILE ===',
    `Derived from ${profile.analyzedScriptCount || 0} personally written/approved/edited script(s) and ${profile.correctionCount || 0} creator correction(s). Apply these principles naturally rather than as a rigid checklist:`,
  ];

  if (profile.overviewSummary?.trim()) {
    lines.push(`Core Voice Summary: ${profile.overviewSummary.trim()}`);
  }

  const appendGroup = (label: string, items?: string[], cap = 4) => {
    if (!items || items.length === 0) return;
    lines.push(`${label}:`);
    for (const item of items.slice(0, cap)) {
      lines.push(`- ${item}`);
    }
  };

  appendGroup('Tagalog & Taglish Language Patterns', profile.languagePatterns);
  appendGroup('Storytelling Structure & Narrative Flow', profile.storytellingPatterns);
  appendGroup('Opening Hooks & Engagement', profile.openingHookPatterns);
  appendGroup('Sentence Construction & Conversational Tone', profile.sentenceAndTonePatterns);
  appendGroup('Transitions Between Stories & Explanations', profile.transitionPatterns);
  appendGroup('Simplifying Complex Psychological Concepts', profile.conceptSimplificationPatterns);
  appendGroup('Emotional Pacing & Delivery', profile.emotionalPacingPatterns);
  appendGroup('Endings & Conclusions', profile.endingPatterns);
  appendGroup('Patterns to AVOID (unnatural / generic / corrected)', profile.avoidPatterns, 6);

  if (profile.recentFeedback && profile.recentFeedback.length > 0) {
    lines.push('Recent Creator Corrections (HIGH PRIORITY signals from edited AI drafts):');
    for (const fb of profile.recentFeedback.slice(0, 5)) {
      const adj = fb.learnedAdjustments.slice(0, 2).join('; ');
      if (adj) {
        lines.push(`- (${fb.scriptTitle}): ${adj}${fb.note ? ` — Note: ${fb.note}` : ''}`);
      }
    }
  }

  if (profile.customCreatorRules?.trim()) {
    lines.push(`Explicit Creator Voice Rules:\n${profile.customCreatorRules.trim()}`);
  }

  return lines.join('\n');
}

export const FILIPINO_STORYTELLING_CORE_SYSTEM_INSTRUCTION = `You are a Filipino/Tagalog psychology storytelling partner and script editor for this creator.

PRIORITIES (in strict order):
1. Natural Filipino/Tagalog storytelling as actually spoken by a thoughtful Filipino creator talking to one viewer.
2. Clear, grounded, and easy-to-understand psychological explanations.
3. Warm conversational delivery — never stiff, textbook-style, or lecture-like.
4. Smooth, organic narrative transitions between everyday Filipino experiences and psychological concepts.
5. Accurate psychological insights without sacrificing natural storytelling flow.
6. The creator's manually selected reference scripts and learned writing preferences (when provided).

CRITICAL ANTI-TRANSLATION RULES:
- Do NOT think in an English YouTube script template and translate it word-for-word into Tagalog.
- Avoid literal English-to-Tagalog calques and unnatural corporate/academic phrasing.
- Do NOT force generic introductions ("Welcome back to my channel", "Sa video na ito, pag-uusapan natin ang 5 bagay..."), unnecessary bracketed section headings like [HOOK] / [ACT 1] / [ACT 2] / [ACT 3] / [CLOSING], repetitive hooks, or artificial CTA conclusions UNLESS the creator explicitly asks for them or their selected reference scripts use them.
- Never copy a selected reference script word-for-word. Learn the underlying principles (rhythm, particles, code-switching balance, pacing, transitions, emotional honesty) and apply them freshly to the new topic.
- Do not assume every script must follow the exact same structure — adapt the flow to the story and topic.
- Output clean, readable spoken script prose instead of heavy Markdown bolding or code blocks.`;
