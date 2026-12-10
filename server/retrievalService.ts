import type {
  AiAgentRole,
  Project,
  QuickNote,
  ReferenceItem,
  Script,
  StoryboardScene,
  StudioStore,
  ThumbnailConcept,
  WorkspaceFileAsset,
} from '../src/types/studio.ts';

export interface ProjectIntelligenceResult {
  project: Project | null;
  scripts: Script[];
  notes: QuickNote[];
  storyboardScenes: StoryboardScene[];
  thumbnailConcepts: ThumbnailConcept[];
  references: ReferenceItem[];
  fileAssets: WorkspaceFileAsset[];
  contextText: string;
}

export interface WorkspaceSearchHit {
  entityType: 'project' | 'script' | 'reference' | 'thumbnail' | 'storyboard' | 'note' | 'file_asset';
  id: string;
  title: string;
  subtitle: string;
  projectId?: string;
  score: number;
  snippet: string;
  fileUrl?: string;
}

function tokenizeQuery(query?: string): string[] {
  if (!query) return [];
  return Array.from(
    new Set(
      query
        .toLowerCase()
        .replace(/[^a-z0-9\s_-]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 2)
    )
  ).slice(0, 16);
}

function scoreTextMatch(haystack: string, terms: string[]): number {
  if (!haystack || terms.length === 0) return 0;
  const lower = haystack.toLowerCase();
  let score = 0;
  for (const t of terms) {
    if (lower.includes(t)) {
      score += t.length >= 5 ? 8 : 5;
    }
  }
  return score;
}

/**
 * Resolves a project by exact ID or fuzzy/partial title match (e.g., "Good Listener").
 */
export function findProjectByQuery(
  store: StudioStore,
  params: { projectId?: string; projectQuery?: string; includeArchived?: boolean }
): Project | null {
  const candidates = store.projects.filter((p) => (params.includeArchived ? true : !p.archivedAt));
  if (params.projectId) {
    const exact = candidates.find((p) => p.id === params.projectId);
    if (exact) return exact;
  }
  const q = params.projectQuery?.trim().toLowerCase();
  if (!q) return null;

  const exactTitle = candidates.find((p) => p.title.toLowerCase() === q);
  if (exactTitle) return exactTitle;

  const startsWithTitle = candidates.find((p) => p.title.toLowerCase().startsWith(q));
  if (startsWithTitle) return startsWithTitle;

  const includesTitle = candidates.find(
    (p) => p.title.toLowerCase().includes(q) || p.description.toLowerCase().includes(q)
  );
  if (includesTitle) return includesTitle;

  const terms = tokenizeQuery(q);
  if (terms.length === 0) return null;

  const scored = candidates
    .map((p) => ({
      project: p,
      score: scoreTextMatch(`${p.title} ${p.description} ${p.category}`, terms),
    }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);

  return scored[0]?.project ?? null;
}

/**
 * Shared Project Intelligence retrieval:
 * Pulls relevant records ONLY for the authorized/target project or matching query without dumping the entire DB.
 */
export function retrieveProjectIntelligence(
  store: StudioStore,
  options: {
    projectId?: string;
    projectQuery?: string;
    query?: string;
    includeScripts?: boolean;
    includeNotes?: boolean;
    includeStoryboards?: boolean;
    includeThumbnails?: boolean;
    includeReferences?: boolean;
    includeSnapshots?: boolean;
    maxCharsPerScript?: number;
    maxRefs?: number;
  }
): ProjectIntelligenceResult {
  const project = findProjectByQuery(store, {
    projectId: options.projectId,
    projectQuery: options.projectQuery,
  });
  const terms = tokenizeQuery(options.query);
  const pid = project?.id;

  const scripts = (options.includeScripts ?? true)
    ? store.scripts
        .filter((s) => !s.archivedAt && (pid ? s.projectId === pid : terms.length > 0))
        .map((s) => ({
          s,
          score: (pid && s.projectId === pid ? 30 : 0) + scoreTextMatch(`${s.title} ${s.topic} ${s.content}`, terms),
        }))
        .filter((x) => (pid ? true : x.score > 0))
        .sort((a, b) => b.score - a.score || b.s.updatedAt.localeCompare(a.s.updatedAt))
        .slice(0, 4)
        .map((x) => x.s)
    : [];

  const notes = (options.includeNotes ?? true)
    ? store.notes
        .filter((n) => !n.archivedAt && (pid ? n.projectId === pid : terms.length > 0))
        .map((n) => ({
          n,
          score: (pid && n.projectId === pid ? 20 : 0) + scoreTextMatch(`${n.title} ${n.content}`, terms),
        }))
        .filter((x) => (pid ? true : x.score > 0))
        .sort((a, b) => b.score - a.score)
        .slice(0, 6)
        .map((x) => x.n)
    : [];

  const storyboardScenes = (options.includeStoryboards ?? true)
    ? store.storyboardScenes
        .filter((sc) => (pid ? sc.projectId === pid : terms.length > 0))
        .filter((sc) => (pid ? true : scoreTextMatch(`${sc.narration} ${sc.visualDescription}`, terms) > 0))
        .sort((a, b) => a.sceneNumber - b.sceneNumber)
        .slice(0, 10)
    : [];

  const thumbnailConcepts = (options.includeThumbnails ?? true)
    ? store.thumbnailConcepts
        .filter((t) => !t.archivedAt && (pid ? t.projectId === pid : terms.length > 0))
        .filter((t) =>
          pid ? true : scoreTextMatch(`${t.title} ${t.videoTopic} ${t.textOverlay} ${t.mainVisualConcept}`, terms) > 0
        )
        .slice(0, 5)
    : [];

  const references = (options.includeReferences ?? true)
    ? store.references
        .filter((r) => !r.archivedAt && (pid ? r.projectId === pid : terms.length > 0))
        .map((r) => ({
          r,
          score:
            (pid && r.projectId === pid ? 30 : 0) +
            scoreTextMatch(
              `${r.title} ${r.description} ${r.notes} ${r.extractedContent || ''} ${r.transcript} ${r.tags.join(' ')}`,
              terms
            ),
        }))
        .filter((x) => (pid ? true : x.score > 0))
        .sort((a, b) => b.score - a.score)
        .slice(0, options.maxRefs ?? 5)
        .map((x) => x.r)
    : [];

  const fileAssets = (store.fileAssets ?? []).filter(
    (a) => !a.archivedAt && (pid ? a.projectId === pid : false)
  );

  const maxChars = options.maxCharsPerScript ?? 2400;
  const sections: string[] = [];

  if (project) {
    sections.push(
      `PROJECT RECORD [${project.id}]: "${project.title}"\nCategory: ${project.category} | Status: ${project.status}${
        project.youtubeVideoId ? ` | Linked YouTube Video ID: ${project.youtubeVideoId}` : ''
      }\nDescription: ${project.description || 'None'}`
    );
  }

  if (scripts.length > 0) {
    sections.push(
      'PROJECT SCRIPTS:\n' +
        scripts
          .map(
            (s) =>
              `• [${s.id}] "${s.title}" (${s.status} · ${s.videoType})\nTopic: ${s.topic}\nContent:\n${s.content.slice(0, maxChars)}`
          )
          .join('\n\n')
    );
  }

  if (references.length > 0) {
    sections.push(
      'PROJECT REFERENCES:\n' +
        references
          .map(
            (r) =>
              `• [${r.id}] "${r.title}" (${r.category}${r.fileUrl ? ` · media:${r.fileUrl}` : ''})\nSummary: ${
                r.description || r.notes || (r.extractedContent || r.transcript || '').slice(0, 600)
              }`
          )
          .join('\n')
    );
  }

  if (notes.length > 0) {
    sections.push(
      'PROJECT NOTES:\n' +
        notes.map((n) => `• [${n.id}] "${n.title}": ${n.content.slice(0, 500)}`).join('\n')
    );
  }

  if (storyboardScenes.length > 0) {
    sections.push(
      'PROJECT STORYBOARD SCENES:\n' +
        storyboardScenes
          .map(
            (sc) =>
              `• Scene ${sc.sceneNumber} [${sc.id}]: ${sc.visualDescription}${
                sc.narration ? ` (VO: "${sc.narration.slice(0, 140)}")` : ''
              }${sc.generatedImageUrl ? ` [frame:${sc.generatedImageUrl}]` : ''}`
          )
          .join('\n')
    );
  }

  if (thumbnailConcepts.length > 0) {
    sections.push(
      'PROJECT THUMBNAIL CONCEPTS:\n' +
        thumbnailConcepts
          .map(
            (t) =>
              `• [${t.id}] "${t.title}" | Text Overlay: "${t.textOverlay}" | Visual: ${t.mainVisualConcept.slice(0, 200)}${
                t.generatedImageUrl ? ` | Image: ${t.generatedImageUrl}` : ''
              }`
          )
          .join('\n')
    );
  }

  if ((options.includeSnapshots ?? true) && pid) {
    const snaps = (store.youtubeSnapshots ?? []).filter((sn) => sn.projectId === pid).slice(0, 2);
    if (snaps.length > 0) {
      sections.push(
        'SAVED YOUTUBE ANALYTICS SNAPSHOTS:\n' +
          snaps.map((sn) => `• [${sn.capturedAt}] ${sn.summary.slice(0, 500)}`).join('\n')
      );
    }
  }

  return {
    project,
    scripts,
    notes,
    storyboardScenes,
    thumbnailConcepts,
    references,
    fileAssets,
    contextText: sections.join('\n\n'),
  };
}

/**
 * Searches across authorized workspace records using relevance scoring.
 */
export function searchWorkspaceIntelligence(
  store: StudioStore,
  params: {
    query: string;
    projectId?: string;
    entityTypes?: Array<WorkspaceSearchHit['entityType']>;
    includeArchived?: boolean;
    limit?: number;
  }
): WorkspaceSearchHit[] {
  const terms = tokenizeQuery(params.query);
  const allowedTypes = params.entityTypes ? new Set(params.entityTypes) : null;
  const includeArchived = Boolean(params.includeArchived);
  const hits: WorkspaceSearchHit[] = [];

  const allow = (t: WorkspaceSearchHit['entityType']) => !allowedTypes || allowedTypes.has(t);

  if (allow('project')) {
    for (const p of store.projects) {
      if (!includeArchived && p.archivedAt) continue;
      if (params.projectId && p.id !== params.projectId) continue;
      const score = terms.length === 0 ? 1 : scoreTextMatch(`${p.title} ${p.description} ${p.category} ${p.status}`, terms);
      if (score > 0) {
        hits.push({
          entityType: 'project',
          id: p.id,
          title: p.title,
          subtitle: `${p.category} · ${p.status}`,
          projectId: p.id,
          score,
          snippet: p.description.slice(0, 160),
        });
      }
    }
  }

  if (allow('script')) {
    for (const s of store.scripts) {
      if (!includeArchived && s.archivedAt) continue;
      if (params.projectId && s.projectId !== params.projectId) continue;
      const score = terms.length === 0 ? 1 : scoreTextMatch(`${s.title} ${s.topic} ${s.content} ${s.notes}`, terms);
      if (score > 0) {
        hits.push({
          entityType: 'script',
          id: s.id,
          title: s.title,
          subtitle: `${s.videoType} · ${s.status}`,
          projectId: s.projectId,
          score,
          snippet: s.content.slice(0, 160),
        });
      }
    }
  }

  if (allow('reference')) {
    const prioritizeSelected = store.settings?.referencePriority !== false;
    for (const r of store.references) {
      if (!includeArchived && r.archivedAt) continue;
      if (params.projectId && r.projectId !== params.projectId) continue;
      const baseScore =
        terms.length === 0
          ? 1
          : scoreTextMatch(
              `${r.title} ${r.folderLabel || ''} ${r.creator || ''} ${r.fileName || ''} ${r.category} ${r.description} ${r.notes} ${r.extractedContent || ''} ${r.transcript} ${r.tags.join(' ')}`,
              terms
            );
      if (baseScore > 0) {
        const priorityBoost = prioritizeSelected && r.selectedForAi ? 6 : 0;
        hits.push({
          entityType: 'reference',
          id: r.id,
          title: r.title,
          subtitle: `${r.folderLabel || r.category}${r.fileName ? ` · ${r.fileName}` : ''}`,
          projectId: r.projectId,
          score: baseScore + priorityBoost,
          snippet: (r.description || r.extractedContent || r.transcript || r.notes).slice(0, 180),
          fileUrl: r.fileUrl || r.imageUrl,
        });
      }
    }
  }

  if (allow('thumbnail')) {
    for (const th of store.thumbnailConcepts) {
      if (!includeArchived && th.archivedAt) continue;
      if (params.projectId && th.projectId !== params.projectId) continue;
      const score =
        terms.length === 0
          ? 1
          : scoreTextMatch(`${th.title} ${th.videoTopic} ${th.textOverlay} ${th.mainVisualConcept}`, terms);
      if (score > 0) {
        hits.push({
          entityType: 'thumbnail',
          id: th.id,
          title: th.title,
          subtitle: `Thumbnail${th.textOverlay ? ` · "${th.textOverlay}"` : ''}`,
          projectId: th.projectId,
          score,
          snippet: th.mainVisualConcept.slice(0, 160),
          fileUrl: th.generatedImageUrl,
        });
      }
    }
  }

  if (allow('storyboard')) {
    for (const sc of store.storyboardScenes) {
      if (params.projectId && sc.projectId !== params.projectId) continue;
      const score =
        terms.length === 0
          ? 1
          : scoreTextMatch(`${sc.narration} ${sc.visualDescription} ${sc.characterOrObject}`, terms);
      if (score > 0) {
        hits.push({
          entityType: 'storyboard',
          id: sc.id,
          title: `Scene ${sc.sceneNumber}: ${sc.visualDescription.slice(0, 50)}`,
          subtitle: `Storyboard · ${sc.cameraAngle || sc.cameraMovement}`,
          projectId: sc.projectId,
          score,
          snippet: sc.narration.slice(0, 160),
          fileUrl: sc.generatedImageUrl,
        });
      }
    }
  }

  if (allow('note')) {
    for (const n of store.notes) {
      if (!includeArchived && n.archivedAt) continue;
      if (params.projectId && n.projectId !== params.projectId) continue;
      const score = terms.length === 0 ? 1 : scoreTextMatch(`${n.title} ${n.content}`, terms);
      if (score > 0) {
        hits.push({
          entityType: 'note',
          id: n.id,
          title: n.title,
          subtitle: 'Project Note',
          projectId: n.projectId,
          score,
          snippet: n.content.slice(0, 160),
        });
      }
    }
  }

  if (allow('file_asset')) {
    for (const fa of store.fileAssets ?? []) {
      if (!includeArchived && fa.archivedAt) continue;
      if (params.projectId && fa.projectId !== params.projectId) continue;
      const score =
        terms.length === 0
          ? 1
          : scoreTextMatch(`${fa.title} ${fa.fileName} ${fa.kind} ${fa.sectionTag || ''}`, terms);
      if (score > 0) {
        hits.push({
          entityType: 'file_asset',
          id: fa.id,
          title: fa.title,
          subtitle: `${fa.kind} · ${fa.fileName}`,
          projectId: fa.projectId,
          score,
          snippet: fa.fileUrl || '',
          fileUrl: fa.fileUrl,
        });
      }
    }
  }

  return hits.sort((a, b) => b.score - a.score).slice(0, params.limit ?? 15);
}

/**
 * Independent AI Conversation History retrieval:
 * Respects agent isolation so specialized AI histories are never mixed unintentionally.
 */
export function retrieveAgentConversations(
  store: StudioStore,
  options: {
    agentRole?: AiAgentRole;
    projectId?: string;
    scriptId?: string;
    youtubeVideoId?: string;
    limit?: number;
  }
) {
  return store.conversations
    .filter((c) => {
      if (options.agentRole && (c.agentRole || 'main') !== options.agentRole) return false;
      if (options.projectId && c.projectId !== options.projectId) return false;
      if (options.scriptId && c.scriptId !== options.scriptId) return false;
      if (options.youtubeVideoId && c.youtubeVideoId !== options.youtubeVideoId) return false;
      return true;
    })
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
    .slice(0, options.limit ?? 20);
}
