import crypto from 'crypto';
import { Type, type FunctionDeclaration } from '@google/genai';
import type {
  AiAgentRole,
  ApprovalRequest,
  AuditLogEntry,
  NavSection,
  Project,
  ProjectCategory,
  ProjectStatus,
  QuickNote,
  StudioStore,
} from '../src/types/studio.ts';
import { executeTextWithSearchFallback, resolveThinkingLevelForModel } from './aiService.ts';
import {
  findDuplicateTextReference,
  normalizeReferenceTags,
} from './referenceProcessor.ts';
import {
  findProjectByQuery,
  retrieveAgentConversations,
  retrieveProjectIntelligence,
  searchWorkspaceIntelligence,
} from './retrievalService.ts';
import {
  appendAuditLog,
  commitStoreUpdate,
  readStudioStore,
  shouldEmitStudioNotification,
} from './studioDb.ts';
import { ThinkingLevel } from '@google/genai';

export interface ToolExecutionContext {
  runId: string;
  conversationId?: string;
  projectId?: string;
  selectedReferenceIds?: string[];
  bearerToken?: string;
  reqHeaders?: Record<string, string | string[] | undefined>;
}

export interface ToolExecutionResult {
  ok: boolean;
  summary: string;
  data?: Record<string, unknown>;
  error?: string;
  approvalRequired?: boolean;
  approvalRequest?: ApprovalRequest;
  assignedAi?: AiAgentRole;
  targetModule?: NavSection;
  targetId?: string;
  projectId?: string;
}

export interface RegisteredTool {
  name: string;
  assignedAi: AiAgentRole;
  permissionTier: 'auto' | 'approval_required';
  description: string;
  declaration: FunctionDeclaration;
  execute: (
    args: Record<string, unknown>,
    ctx: ToolExecutionContext
  ) => Promise<ToolExecutionResult>;
}

function strArg(args: Record<string, unknown>, key: string, fallback = ''): string {
  const val = args[key];
  return typeof val === 'string' ? val.trim() : fallback;
}

function boolArg(args: Record<string, unknown>, key: string, fallback = false): boolean {
  const val = args[key];
  return typeof val === 'boolean' ? val : fallback;
}

function numArg(args: Record<string, unknown>, key: string, fallback: number): number {
  const val = args[key];
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

function recordToolAudit(
  actorAi: AiAgentRole | 'ceo',
  toolName: string,
  entityType: string,
  summary: string,
  status: AuditLogEntry['status'],
  options?: { entityId?: string; projectId?: string; reversible?: boolean; metadata?: Record<string, unknown> }
) {
  commitStoreUpdate(
    (curr) => {
      if (curr.settings?.privacyPrefs?.auditLoggingEnabled === false) {
        return curr;
      }
      return {
        ...curr,
        auditLogs: appendAuditLog(curr, {
          actorAi,
          action: toolName,
          toolName,
          entityType,
          entityId: options?.entityId,
          projectId: options?.projectId,
          summary,
          status,
          reversible: options?.reversible ?? true,
          metadata: options?.metadata,
        }),
      };
    },
    { broadcast: false }
  );
}

export function createApprovalGateRequest(params: {
  runId?: string;
  conversationId?: string;
  requestedByAi: AiAgentRole;
  actionType: ApprovalRequest['actionType'];
  toolName: string;
  title: string;
  summary: string;
  targetEntityType: ApprovalRequest['targetEntityType'];
  targetEntityId: string;
  projectId?: string;
  payload: Record<string, unknown>;
}): ApprovalRequest {
  const approval: ApprovalRequest = {
    id: `apr_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    runId: params.runId,
    conversationId: params.conversationId,
    requestedByAi: params.requestedByAi,
    actionType: params.actionType,
    toolName: params.toolName,
    title: params.title,
    summary: params.summary,
    targetEntityType: params.targetEntityType,
    targetEntityId: params.targetEntityId,
    projectId: params.projectId,
    payload: params.payload,
    status: 'pending',
    createdAt: new Date().toISOString(),
  };

  commitStoreUpdate((curr) => ({
    ...curr,
    approvalRequests: [approval, ...(curr.approvalRequests ?? []).filter((a) => a.id !== approval.id)].slice(0, 80),
    auditLogs:
      curr.settings?.privacyPrefs?.auditLoggingEnabled === false
        ? curr.auditLogs
        : appendAuditLog(curr, {
            actorAi: params.requestedByAi,
            action: params.toolName,
            toolName: params.toolName,
            entityType: params.targetEntityType,
            entityId: params.targetEntityId,
            projectId: params.projectId,
            summary: `Awaiting CEO approval: ${params.summary}`,
            status: 'pending_approval',
            reversible: true,
            metadata: { approvalId: approval.id },
          }),
    notifications: shouldEmitStudioNotification(curr, 'pendingApprovals')
      ? [
          {
            id: `notif_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
            title: 'Approval Required',
            detail: params.title,
            section: 'assistant',
            createdAt: new Date().toISOString(),
            read: false,
          },
          ...curr.notifications.slice(0, 14),
        ]
      : curr.notifications,
  }));

  return approval;
}

const dynamicToolExtensions: RegisteredTool[] = [];

export function registerAdditionalTools(tools: RegisteredTool[]): void {
  for (const tool of tools) {
    const idx = dynamicToolExtensions.findIndex((t) => t.name === tool.name);
    if (idx !== -1) {
      dynamicToolExtensions[idx] = tool;
    } else {
      dynamicToolExtensions.push(tool);
    }
  }
}

const CORE_PHASE2_TOOLS: RegisteredTool[] = [
  {
    name: 'findProject',
    assignedAi: 'main',
    permissionTier: 'auto',
    description:
      'Find projects in the centralized studio workspace by title/keyword query or filter by status (including unfinished projects).',
    declaration: {
      name: 'findProject',
      description:
        'Find projects in the centralized CuriousPsychTy Studio database by title, keyword, or status.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          query: { type: Type.STRING, description: 'Project title or keyword to search (leave empty to list projects).' },
          onlyUnfinished: { type: Type.BOOLEAN, description: 'If true, exclude Published and Archived projects.' },
          includeArchived: { type: Type.BOOLEAN, description: 'Include archived projects if true.' },
        },
      },
    },
    execute: async (args) => {
      const store = readStudioStore();
      const query = strArg(args, 'query').toLowerCase();
      const onlyUnfinished = boolArg(args, 'onlyUnfinished', false);
      const includeArchived = boolArg(args, 'includeArchived', false);

      const matches = store.projects
        .filter((p) => {
          if (!includeArchived && p.archivedAt) return false;
          if (onlyUnfinished && (p.status === 'Published' || p.status === 'Archived')) return false;
          if (!query) return true;
          return (
            p.title.toLowerCase().includes(query) ||
            p.description.toLowerCase().includes(query) ||
            p.category.toLowerCase().includes(query)
          );
        })
        .map((p) => ({
          id: p.id,
          title: p.title,
          category: p.category,
          status: p.status,
          description: p.description,
          youtubeVideoId: p.youtubeVideoId,
          updatedAt: p.updatedAt,
        }));

      return {
        ok: true,
        assignedAi: 'main',
        targetModule: 'projects',
        summary: `Found ${matches.length} matching project(s).`,
        data: { projects: matches },
      };
    },
  },
  {
    name: 'getProjectDetails',
    assignedAi: 'main',
    permissionTier: 'auto',
    description:
      'Retrieve comprehensive metadata, linked scripts, storyboard scenes, thumbnails, notes, references, and file assets for a specific project.',
    declaration: {
      name: 'getProjectDetails',
      description:
        'Get detailed workspace records and linked assets for a project by projectId or project title.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          projectId: { type: Type.STRING, description: 'Exact project ID if known.' },
          projectQuery: { type: Type.STRING, description: 'Project title or partial name (e.g. "Good Listener").' },
        },
      },
    },
    execute: async (args, ctx) => {
      const store = readStudioStore();
      const intel = retrieveProjectIntelligence(store, {
        projectId: strArg(args, 'projectId') || ctx.projectId,
        projectQuery: strArg(args, 'projectQuery'),
      });
      if (!intel.project) {
        return {
          ok: false,
          assignedAi: 'main',
          summary: 'No matching project found.',
          error: 'Could not locate a project matching the provided ID or query.',
        };
      }
      return {
        ok: true,
        assignedAi: 'main',
        targetModule: 'projects',
        targetId: intel.project.id,
        projectId: intel.project.id,
        summary: `Loaded project "${intel.project.title}" (${intel.scripts.length} scripts, ${intel.storyboardScenes.length} scenes, ${intel.thumbnailConcepts.length} thumbnails, ${intel.references.length} references, ${intel.notes.length} notes).`,
        data: {
          project: intel.project,
          scripts: intel.scripts.map((s) => ({
            id: s.id,
            title: s.title,
            status: s.status,
            videoType: s.videoType,
            topic: s.topic,
            wordCount: s.content.trim().split(/\s+/).filter(Boolean).length,
            excerpt: s.content.slice(0, 1200),
            updatedAt: s.updatedAt,
          })),
          storyboardSceneCount: intel.storyboardScenes.length,
          storyboardScenes: intel.storyboardScenes.map((sc) => ({
            id: sc.id,
            sceneNumber: sc.sceneNumber,
            visualDescription: sc.visualDescription,
            generatedImageUrl: sc.generatedImageUrl,
          })),
          thumbnails: intel.thumbnailConcepts.map((t) => ({
            id: t.id,
            title: t.title,
            textOverlay: t.textOverlay,
            generatedImageUrl: t.generatedImageUrl,
            updatedAt: t.updatedAt,
          })),
          references: intel.references.map((r) => ({
            id: r.id,
            title: r.title,
            category: r.category,
            fileName: r.fileName,
            fileUrl: r.fileUrl || r.imageUrl,
          })),
          notes: intel.notes.map((n) => ({
            id: n.id,
            title: n.title,
            content: n.content.slice(0, 400),
          })),
          fileAssets: intel.fileAssets,
        },
      };
    },
  },
  {
    name: 'createProject',
    assignedAi: 'main',
    permissionTier: 'auto',
    description: 'Create a new project workspace in CuriousPsychTy Studio.',
    declaration: {
      name: 'createProject',
      description: 'Create a new project workspace with title, description, category, and initial status.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING, description: 'Project title (required).' },
          description: { type: Type.STRING, description: 'Project description or creative brief.' },
          category: {
            type: Type.STRING,
            description: 'Category: Long-form Video | Short-form Video | Research | Experimental Project | Other',
          },
          status: {
            type: Type.STRING,
            description: 'Status: Planning | Researching | Scripting | Storyboarding | Production | Published',
          },
          youtubeVideoId: { type: Type.STRING, description: 'Optional linked YouTube video ID.' },
        },
        required: ['title'],
      },
    },
    execute: async (args) => {
      const title = strArg(args, 'title');
      if (!title) {
        return { ok: false, summary: 'Project title is required.', error: 'Missing title' };
      }
      const validCats: ProjectCategory[] = [
        'Long-form Video',
        'Short-form Video',
        'Research',
        'Experimental Project',
        'Other',
      ];
      const validStatuses: ProjectStatus[] = [
        'Planning',
        'Researching',
        'Scripting',
        'Storyboarding',
        'Production',
        'Published',
        'Archived',
      ];
      const catArg = strArg(args, 'category', 'Long-form Video') as ProjectCategory;
      const statusArg = strArg(args, 'status', 'Planning') as ProjectStatus;

      const now = new Date().toISOString();
      const project: Project = {
        id: `proj_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
        title,
        description: strArg(args, 'description'),
        category: validCats.includes(catArg) ? catArg : 'Long-form Video',
        status: validStatuses.includes(statusArg) ? statusArg : 'Planning',
        youtubeVideoId: strArg(args, 'youtubeVideoId') || undefined,
        createdAt: now,
        updatedAt: now,
      };

      commitStoreUpdate((curr) => ({
        ...curr,
        projects: [project, ...curr.projects],
        auditLogs:
          curr.settings?.privacyPrefs?.auditLoggingEnabled === false
            ? curr.auditLogs
            : appendAuditLog(curr, {
                actorAi: 'main',
                action: 'createProject',
                toolName: 'createProject',
                entityType: 'project',
                entityId: project.id,
                projectId: project.id,
                summary: `Created project "${project.title}"`,
                status: 'executed',
                reversible: true,
              }),
        notifications: shouldEmitStudioNotification(curr, 'aiActivity')
          ? [
              {
                id: `notif_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
                title: 'Project created by Ryuichi',
                detail: project.title,
                section: 'projects',
                createdAt: now,
                read: false,
              },
              ...curr.notifications.slice(0, 14),
            ]
          : curr.notifications,
      }));

      return {
        ok: true,
        assignedAi: 'main',
        targetModule: 'projects',
        targetId: project.id,
        projectId: project.id,
        summary: `Created new project "${project.title}" [${project.id}].`,
        data: { project },
      };
    },
  },
  {
    name: 'retrieveProjectContext',
    assignedAi: 'main',
    permissionTier: 'auto',
    description:
      'Retrieve relevant scripts, notes, storyboards, thumbnails, and references for a specific project or topic using contextual retrieval (RAG).',
    declaration: {
      name: 'retrieveProjectContext',
      description:
        'Retrieve focused project context (scripts, references, notes, storyboards, thumbnails) without loading unrelated records.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          projectId: { type: Type.STRING, description: 'Target project ID.' },
          projectQuery: { type: Type.STRING, description: 'Project title or keyword if ID is unknown.' },
          query: { type: Type.STRING, description: 'Topic/focus query for ranking relevant items.' },
        },
      },
    },
    execute: async (args, ctx) => {
      const store = readStudioStore();
      const intel = retrieveProjectIntelligence(store, {
        projectId: strArg(args, 'projectId') || ctx.projectId,
        projectQuery: strArg(args, 'projectQuery'),
        query: strArg(args, 'query'),
      });

      return {
        ok: true,
        assignedAi: 'main',
        projectId: intel.project?.id,
        summary: intel.project
          ? `Retrieved contextual intelligence for "${intel.project.title}".`
          : `Retrieved ${intel.references.length} reference(s) and ${intel.scripts.length} script(s) matching query.`,
        data: {
          projectId: intel.project?.id,
          projectTitle: intel.project?.title,
          contextText: intel.contextText || 'No matching records found.',
        },
      };
    },
  },
  {
    name: 'searchReferences',
    assignedAi: 'reference',
    permissionTier: 'auto',
    description:
      'Delegate to Reference AI to search the centralized Reference Library across titles, transcripts, notes, tags, and extracted PDF/doc/media content.',
    declaration: {
      name: 'searchReferences',
      description:
        'Search the Reference Library for relevant source materials, uploaded documents, transcripts, and visual references.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          query: { type: Type.STRING, description: 'Search topic, author, psychological concept, or filename.' },
          projectId: { type: Type.STRING, description: 'Optional project ID filter.' },
          limit: { type: Type.NUMBER, description: 'Maximum results to return (default 8).' },
        },
        required: ['query'],
      },
    },
    execute: async (args, ctx) => {
      const store = readStudioStore();
      const query = strArg(args, 'query');
      const projectId = strArg(args, 'projectId') || undefined;
      const limit = Math.min(20, Math.max(1, numArg(args, 'limit', 8)));

      const hits = searchWorkspaceIntelligence(store, {
        query,
        projectId,
        entityTypes: ['reference'],
        limit,
      });

      const selectedSet = new Set(ctx.selectedReferenceIds ?? []);
      const prioritizeSelected = store.settings?.referencePriority !== false;

      const sortedHits = [...hits].sort((a, b) => {
        const aBoost = prioritizeSelected && selectedSet.has(a.id) ? 12 : 0;
        const bBoost = prioritizeSelected && selectedSet.has(b.id) ? 12 : 0;
        return b.score + bBoost - (a.score + aBoost);
      });

      const detailed = sortedHits.map((h) => {
        const ref = store.references.find((r) => r.id === h.id);
        return {
          id: h.id,
          title: h.title,
          category: ref?.category || 'Research Documents',
          folderLabel: ref?.folderLabel,
          creator: ref?.creator,
          description: ref?.description,
          tags: ref?.tags ?? [],
          projectId: h.projectId,
          fileName: ref?.fileName,
          fileUrl: h.fileUrl,
          previewKind: ref?.previewKind,
          selectedForAi: Boolean(ref?.selectedForAi),
          snippet: h.snippet,
          aiAnalysisExcerpt: ref?.aiAnalysis?.slice(0, 400),
          extractedExcerpt: (ref?.extractedContent || ref?.transcript || '').slice(0, 1200),
        };
      });

      return {
        ok: true,
        assignedAi: 'reference',
        targetModule: 'references',
        summary: `Reference AI found ${detailed.length} reference(s) for "${query}".`,
        data: { references: detailed },
      };
    },
  },
  {
    name: 'proposeCreateReference',
    assignedAi: 'main',
    permissionTier: 'approval_required',
    description:
      'Prepare a confirmation-gated proposal to save user-provided text/notes into the centralized Reference Library. Does NOT save immediately—creates a preview requiring explicit CEO [Confirm Save].',
    declaration: {
      name: 'proposeCreateReference',
      description:
        'Propose saving a new text reference into the Reference Library. Requires explicit CEO confirmation before saving. Do NOT call if title is unknown—ask user for title first.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING, description: 'Clear descriptive title for the reference (required).' },
          content: { type: Type.STRING, description: 'Full text content, notes, excerpts, or research body (required).' },
          description: { type: Type.STRING, description: 'Optional short summary or description.' },
          category: {
            type: Type.STRING,
            description:
              'Optional category: Research Documents | Articles | Transcripts | Code & Web | Other References',
          },
          folderLabel: { type: Type.STRING, description: 'Optional short label/folder badge (e.g. "Note", "Article", "Psychology").' },
          tags: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Optional topic tags or labels.',
          },
          projectId: { type: Type.STRING, description: 'Optional target project ID.' },
          projectQuery: { type: Type.STRING, description: 'Optional target project name if projectId unknown.' },
          linkToCurrentProject: { type: Type.BOOLEAN, description: 'Set true if user asked to save into current linked project.' },
        },
        required: ['title', 'content'],
      },
    },
    execute: async (args, ctx) => {
      const title = strArg(args, 'title');
      const content = strArg(args, 'content');
      if (!title || /^(untitled|reference|note|new reference)$/i.test(title)) {
        return {
          ok: false,
          assignedAi: 'main',
          summary: 'Reference title is required before creating a save preview.',
          error: 'Could not determine a clear title. Ask the user for a title first.',
        };
      }
      if (!content) {
        return {
          ok: false,
          assignedAi: 'main',
          summary: 'Reference text content is empty.',
          error: 'No reference text content was provided.',
        };
      }

      const store = readStudioStore();
      const dupCheck = findDuplicateTextReference(store.references, title, content);
      if (dupCheck.duplicate) {
        return {
          ok: false,
          assignedAi: 'reference',
          targetModule: 'references',
          targetId: dupCheck.duplicate.id,
          summary:
            dupCheck.reason === 'content'
              ? `Identical content already exists in Reference Library as "${dupCheck.duplicate.title}".`
              : `A reference titled "${dupCheck.duplicate.title}" already exists in your Reference Library.`,
          error: 'Duplicate reference detected in Reference Library.',
          data: {
            duplicateExisting: {
              id: dupCheck.duplicate.id,
              title: dupCheck.duplicate.title,
              category: dupCheck.duplicate.category,
              folderLabel: dupCheck.duplicate.folderLabel,
            },
          },
        };
      }

      const projectQuery = strArg(args, 'projectQuery');
      const explicitProjectId = strArg(args, 'projectId');
      const useCurrentProj = boolArg(args, 'linkToCurrentProject', Boolean(explicitProjectId || projectQuery));
      let resolvedProject =
        explicitProjectId || projectQuery
          ? findProjectByQuery(store, { projectId: explicitProjectId, projectQuery })
          : useCurrentProj && ctx.projectId
          ? findProjectByQuery(store, { projectId: ctx.projectId })
          : null;
      if (!resolvedProject && explicitProjectId) {
        return {
          ok: false,
          assignedAi: 'main',
          summary: `Target project [${explicitProjectId}] not found.`,
          error: 'Target project not found.',
        };
      }

      const category = strArg(args, 'category', 'Research Documents') || 'Research Documents';
      const folderLabel = strArg(args, 'folderLabel', 'Note') || 'Note';
      const description = strArg(args, 'description') || content.slice(0, 200).replace(/\s+/g, ' ');
      const tags = normalizeReferenceTags(
        Array.isArray(args.tags)
          ? (args.tags.filter((t): t is string => typeof t === 'string'))
          : typeof args.tags === 'string'
          ? args.tags
          : undefined
      );

      const approval = createApprovalGateRequest({
        runId: ctx.runId,
        conversationId: ctx.conversationId,
        requestedByAi: 'main',
        actionType: 'create_reference',
        toolName: 'proposeCreateReference',
        title: `Save Reference: ${title}`,
        summary: `Save "${title}" (${folderLabel} · ${category}${resolvedProject ? ` · Project: ${resolvedProject.title}` : ''}) into your Reference Library.`,
        targetEntityType: 'reference',
        targetEntityId: 'new_text_reference',
        projectId: resolvedProject?.id,
        payload: {
          title,
          content,
          description,
          category,
          folderLabel,
          tags,
          projectId: resolvedProject?.id,
          projectTitle: resolvedProject?.title,
          creator: 'Ryuichi',
          selectedForAi: true,
        },
      });

      return {
        ok: true,
        approvalRequired: true,
        approvalRequest: approval,
        assignedAi: 'main',
        targetModule: 'references',
        projectId: resolvedProject?.id,
        summary: `Prepared confirmation preview to save "${title}" to your Reference Library.`,
        data: {
          approvalId: approval.id,
          preview: {
            title,
            category,
            folderLabel,
            description,
            contentPreview: content.slice(0, 280),
            tags,
            projectId: resolvedProject?.id,
            projectTitle: resolvedProject?.title,
          },
        },
      };
    },
  },
  {
    name: 'useReferenceInChat',
    assignedAi: 'reference',
    permissionTier: 'auto',
    description:
      'Retrieve the full stored content of a specific reference by ID or title/topic query, honor Reference Priority, and attach it to the active Ryuichi conversation (optionally linking it to a project).',
    declaration: {
      name: 'useReferenceInChat',
      description:
        'Load and apply an existing Reference Library item in the active conversation so Ryuichi can read its full content accurately.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          referenceId: { type: Type.STRING, description: 'Exact reference ID if known.' },
          query: { type: Type.STRING, description: 'Reference title or topic keyword (e.g. "Carl Rogers").' },
          attachToConversation: { type: Type.BOOLEAN, description: 'Attach to active chat reference context (default true).' },
          linkToProjectId: { type: Type.STRING, description: 'Optional project ID if user asked to link this reference to a project.' },
        },
      },
    },
    execute: async (args, ctx) => {
      const store = readStudioStore();
      const referenceId = strArg(args, 'referenceId');
      const query = strArg(args, 'query');
      const attach = args.attachToConversation !== false;
      const linkToProjectId = strArg(args, 'linkToProjectId');

      const activeRefs = store.references.filter((r) => !r.archivedAt);
      let target = referenceId ? activeRefs.find((r) => r.id === referenceId) : undefined;

      if (!target && query) {
        const lowerQ = query.toLowerCase();
        target =
          activeRefs.find((r) => r.title.toLowerCase() === lowerQ) ||
          activeRefs.find((r) => r.title.toLowerCase().includes(lowerQ));
        if (!target) {
          const hits = searchWorkspaceIntelligence(store, {
            query,
            entityTypes: ['reference'],
            limit: 5,
          });
          if (hits[0]) {
            target = activeRefs.find((r) => r.id === hits[0].id);
          }
        }
      }

      if (!target) {
        const fallbackQuery = query.split(/\s+/).slice(0, 2).join(' ');
        const related = fallbackQuery
          ? searchWorkspaceIntelligence(store, {
              query: fallbackQuery,
              entityTypes: ['reference'],
              limit: 4,
            }).map((h) => ({ id: h.id, title: h.title, subtitle: h.subtitle }))
          : activeRefs.slice(0, 4).map((r) => ({ id: r.id, title: r.title, subtitle: r.folderLabel || r.category }));
        return {
          ok: false,
          assignedAi: 'reference',
          targetModule: 'references',
          summary: `No reference matching "${query || referenceId}" was found in your Reference Library.`,
          error: `Reference "${query || referenceId}" does not exist in Reference Library.`,
          data: { suggestions: related },
        };
      }

      let validTargetProjectTitle: string | undefined;
      if (linkToProjectId) {
        const proj = store.projects.find((p) => p.id === linkToProjectId && !p.archivedAt);
        if (!proj) {
          return {
            ok: false,
            assignedAi: 'reference',
            summary: `Target project [${linkToProjectId}] not found.`,
            error: 'Target project not found.',
          };
        }
        validTargetProjectTitle = proj.title;
      }

      const nowIso = new Date().toISOString();
      if ((attach && ctx.conversationId) || linkToProjectId) {
        commitStoreUpdate((curr) => ({
          ...curr,
          references: linkToProjectId
            ? curr.references.map((r) =>
                r.id === target!.id ? { ...r, projectId: linkToProjectId, updatedAt: nowIso } : r
              )
            : curr.references,
          conversations:
            attach && ctx.conversationId
              ? curr.conversations.map((c) => {
                  if (c.id !== ctx.conversationId) return c;
                  const existingIds = c.selectedReferenceIds ?? [];
                  if (existingIds.includes(target!.id)) return c;
                  return {
                    ...c,
                    selectedReferenceIds: [...existingIds, target!.id],
                    updatedAt: nowIso,
                  };
                })
              : curr.conversations,
        }));
      }

      const fullContent = [
        target.description ? `Summary: ${target.description}` : '',
        target.extractedContent ? `Content:\n${target.extractedContent}` : '',
        target.transcript && target.transcript !== target.extractedContent
          ? `Transcript:\n${target.transcript}`
          : '',
        target.notes ? `Notes: ${target.notes}` : '',
        target.aiAnalysis ? `AI Analysis: ${target.aiAnalysis}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      return {
        ok: true,
        assignedAi: 'reference',
        targetModule: 'references',
        targetId: target.id,
        projectId: linkToProjectId || target.projectId,
        summary: `Retrieved "${target.title}" from Reference Library${validTargetProjectTitle ? ` and linked to "${validTargetProjectTitle}"` : ''}.`,
        data: {
          reference: {
            id: target.id,
            title: target.title,
            category: target.category,
            folderLabel: target.folderLabel,
            projectId: linkToProjectId || target.projectId,
            selectedForAi: Boolean(target.selectedForAi),
            priorityEnabled: store.settings?.referencePriority !== false,
            tags: target.tags,
            snippet: (target.description || target.extractedContent || target.transcript || target.notes).slice(0, 180),
            content: fullContent.slice(0, 14000) || '(No text content extracted for this reference yet.)',
          },
        },
      };
    },
  },
  {
    name: 'createNote',
    assignedAi: 'main',
    permissionTier: 'auto',
    description: 'Create a research note or briefing note inside the shared workspace (optionally linked to a project or YouTube video).',
    declaration: {
      name: 'createNote',
      description: 'Save a structured note or research summary to the centralized Notes store.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING, description: 'Note title.' },
          content: { type: Type.STRING, description: 'Note body text.' },
          projectId: { type: Type.STRING, description: 'Optional project ID.' },
          youtubeVideoId: { type: Type.STRING, description: 'Optional YouTube video ID.' },
          pinned: { type: Type.BOOLEAN, description: 'Pin note to top.' },
        },
        required: ['title', 'content'],
      },
    },
    execute: async (args, ctx) => {
      const title = strArg(args, 'title');
      const content = strArg(args, 'content');
      if (!title || !content) {
        return { ok: false, summary: 'Both title and content are required to create a note.', error: 'Missing fields' };
      }
      const projectId = strArg(args, 'projectId') || ctx.projectId || undefined;
      const now = new Date().toISOString();
      const note: QuickNote = {
        id: `note_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
        projectId,
        youtubeVideoId: strArg(args, 'youtubeVideoId') || undefined,
        title,
        content,
        pinned: boolArg(args, 'pinned', false),
        createdAt: now,
        updatedAt: now,
      };

      commitStoreUpdate((curr) => ({
        ...curr,
        notes: [note, ...curr.notes],
        auditLogs: appendAuditLog(curr, {
          actorAi: 'main',
          action: 'createNote',
          toolName: 'createNote',
          entityType: 'note',
          entityId: note.id,
          projectId,
          summary: `Created note "${note.title}"`,
          status: 'executed',
          reversible: true,
        }),
      }));

      return {
        ok: true,
        assignedAi: 'main',
        targetModule: 'home',
        targetId: note.id,
        projectId,
        summary: `Saved note "${note.title}" [${note.id}].`,
        data: { note },
      };
    },
  },
  {
    name: 'retrieveConversationHistory',
    assignedAi: 'main',
    permissionTier: 'auto',
    description:
      'Retrieve summaries of independent past conversations for a specialized AI (main, script, thumbnail, storyboard, reference, analytics) without mixing chat threads.',
    declaration: {
      name: 'retrieveConversationHistory',
      description: 'List and summarize past conversations belonging to a specific AI assistant role.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          agentRole: {
            type: Type.STRING,
            description: 'Assistant role: main | script | thumbnail | storyboard | reference | analytics',
          },
          projectId: { type: Type.STRING, description: 'Optional project ID filter.' },
          limit: { type: Type.NUMBER, description: 'Max conversations to return.' },
        },
      },
    },
    execute: async (args) => {
      const store = readStudioStore();
      const roleArg = strArg(args, 'agentRole') as AiAgentRole | '';
      const validRoles: AiAgentRole[] = ['main', 'script', 'thumbnail', 'storyboard', 'reference', 'analytics'];
      const convs = retrieveAgentConversations(store, {
        agentRole: validRoles.includes(roleArg as AiAgentRole) ? (roleArg as AiAgentRole) : undefined,
        projectId: strArg(args, 'projectId') || undefined,
        limit: Math.min(20, Math.max(1, numArg(args, 'limit', 10))),
      });
      return {
        ok: true,
        assignedAi: 'main',
        summary: `Retrieved ${convs.length} conversation record(s).`,
        data: {
          conversations: convs.map((c) => ({
            id: c.id,
            title: c.title,
            agentRole: c.agentRole || 'main',
            projectId: c.projectId,
            messageCount: c.messages.length,
            lastMessage: c.messages[c.messages.length - 1]?.content.slice(0, 240),
            updatedAt: c.updatedAt,
          })),
        },
      };
    },
  },
  {
    name: 'searchWebGrounding',
    assignedAi: 'reference',
    permissionTier: 'auto',
    description:
      'Perform a live Google Search-grounded research lookup for up-to-date psychological studies, references, or facts.',
    declaration: {
      name: 'searchWebGrounding',
      description: 'Search the live web using Google Search grounding and return cited findings.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          query: { type: Type.STRING, description: 'Search query or research question.' },
        },
        required: ['query'],
      },
    },
    execute: async (args) => {
      const query = strArg(args, 'query');
      if (!query) {
        return { ok: false, summary: 'Query is required.', error: 'Missing query' };
      }
      const { result: response, usedSearchGrounding } = await executeTextWithSearchFallback(
        'assistant',
        true,
        (ai, model, useSearch) =>
          ai.models.generateContent({
            model,
            contents: `Provide concise, factual, well-cited findings for: ${query}`,
            config: {
              thinkingConfig: { thinkingLevel: resolveThinkingLevelForModel(model, ThinkingLevel.LOW) },
              tools: useSearch ? [{ googleSearch: {} }] : undefined,
            },
          })
      );
      return {
        ok: true,
        assignedAi: 'reference',
        summary: usedSearchGrounding
          ? `Completed live web search for "${query}".`
          : `Completed research lookup (web search quota unavailable; used model knowledge) for "${query}".`,
        data: {
          answer: response.text ?? '',
          usedSearchGrounding,
        },
      };
    },
  },
  {
    name: 'requestApprovalForDestructiveAction',
    assignedAi: 'main',
    permissionTier: 'approval_required',
    description:
      'Queue a pending CEO approval request before deleting files, permanently removing assets, overwriting an existing script/concept, or publishing.',
    declaration: {
      name: 'requestApprovalForDestructiveAction',
      description:
        'Create a CEO Approval Request before executing a destructive, irreversible, or overwrite action.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          actionType: {
            type: Type.STRING,
            description: 'delete | overwrite | archive | publish | destructive_move',
          },
          targetEntityType: {
            type: Type.STRING,
            description: 'project | script | reference | thumbnail | storyboard | note | file_asset | conversation',
          },
          targetEntityId: { type: Type.STRING, description: 'ID of the item affected.' },
          title: { type: Type.STRING, description: 'Short approval title.' },
          summary: { type: Type.STRING, description: 'Clear human-readable summary of what will happen.' },
          projectId: { type: Type.STRING, description: 'Optional project ID.' },
        },
        required: ['actionType', 'targetEntityType', 'targetEntityId', 'title', 'summary'],
      },
    },
    execute: async (args, ctx) => {
      const validActions: ApprovalRequest['actionType'][] = [
        'delete',
        'overwrite',
        'archive',
        'publish',
        'destructive_move',
      ];
      const validEntities: ApprovalRequest['targetEntityType'][] = [
        'project',
        'script',
        'reference',
        'thumbnail',
        'storyboard',
        'note',
        'file_asset',
        'conversation',
      ];
      const rawAction = strArg(args, 'actionType', 'delete') as ApprovalRequest['actionType'];
      const rawEntity = strArg(args, 'targetEntityType', 'file_asset') as ApprovalRequest['targetEntityType'];

      const approval = createApprovalGateRequest({
        runId: ctx.runId,
        conversationId: ctx.conversationId,
        requestedByAi: 'main',
        actionType: validActions.includes(rawAction) ? rawAction : 'delete',
        toolName: 'requestApprovalForDestructiveAction',
        title: strArg(args, 'title', 'Confirm Studio Action'),
        summary: strArg(args, 'summary', 'CEO confirmation required before modifying studio data.'),
        targetEntityType: validEntities.includes(rawEntity) ? rawEntity : 'file_asset',
        targetEntityId: strArg(args, 'targetEntityId'),
        projectId: strArg(args, 'projectId') || ctx.projectId,
        payload: args,
      });

      return {
        ok: true,
        approvalRequired: true,
        approvalRequest: approval,
        assignedAi: 'main',
        summary: `Queued CEO approval request [${approval.id}]: ${approval.title}`,
        data: { approval },
      };
    },
  },
];

const FILE_MANAGER_TOOL_NAMES = new Set([
  'searchAssets',
  'readAsset',
  'renameAsset',
  'moveAsset',
  'linkAssetToProject',
  'organizeProjectAssets',
  'findDuplicates',
  'restoreVersion',
  'archiveAssetToTrash',
  'requestPermanentDelete',
  'restoreFromArchive',
]);

export function isToolAllowedBySettings(
  tool: RegisteredTool,
  store: StudioStore
): { allowed: boolean; reason?: string } {
  const settings = store.settings;
  const perms = settings?.aiToolPermissions;
  const privacy = settings?.privacyPrefs;

  if (tool.name === 'searchWebGrounding' && (privacy?.allowWebGrounding === false || settings?.enableSearchGrounding === false)) {
    return { allowed: false, reason: 'Live web search grounding is disabled in Settings > Privacy & Security.' };
  }

  if (
    (tool.name === 'searchReferences' ||
      tool.name === 'summarizeOrAnalyzeReference' ||
      tool.name === 'useReferenceInChat') &&
    privacy?.allowReferenceSharingAcrossAssistants === false
  ) {
    return {
      allowed: false,
      reason: 'Reference sharing across AI assistants is disabled in Settings > Privacy & Security.',
    };
  }

  if (FILE_MANAGER_TOOL_NAMES.has(tool.name)) {
    if (perms?.fileManager === false) {
      return { allowed: false, reason: 'Workspace File Manager tools are disabled in Settings > AI System Management.' };
    }
    return { allowed: true };
  }

  if (perms) {
    if (tool.assignedAi === 'script' && perms.script === false) {
      return { allowed: false, reason: 'Script AI tools are disabled in Settings > AI System Management.' };
    }
    if (tool.assignedAi === 'storyboard' && perms.storyboard === false) {
      return { allowed: false, reason: 'Storyboard AI tools are disabled in Settings > AI System Management.' };
    }
    if (tool.assignedAi === 'thumbnail' && perms.thumbnail === false) {
      return { allowed: false, reason: 'Thumbnail AI tools are disabled in Settings > AI System Management.' };
    }
    if (tool.assignedAi === 'reference' && perms.reference === false) {
      return { allowed: false, reason: 'Reference AI tools are disabled in Settings > AI System Management.' };
    }
    if (tool.assignedAi === 'analytics' && perms.analytics === false) {
      return { allowed: false, reason: 'YouTube Analyzer AI tools are disabled in Settings > AI System Management.' };
    }
  }

  return { allowed: true };
}

export function getAllRegisteredTools(): RegisteredTool[] {
  return [...CORE_PHASE2_TOOLS, ...dynamicToolExtensions];
}

export function getFunctionDeclarationsForOrchestrator(store?: StudioStore): FunctionDeclaration[] {
  const activeStore = store ?? readStudioStore();
  return getAllRegisteredTools()
    .filter((t) => isToolAllowedBySettings(t, activeStore).allowed)
    .map((t) => t.declaration);
}

export function getRegisteredToolByName(name: string): RegisteredTool | undefined {
  return getAllRegisteredTools().find((t) => t.name === name);
}

export async function executeRegisteredTool(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolExecutionContext
): Promise<ToolExecutionResult> {
  const tool = getRegisteredToolByName(name);
  if (!tool) {
    return {
      ok: false,
      summary: `Unknown tool "${name}".`,
      error: `Tool "${name}" is not registered in CuriousPsychTy Studio Tool Registry.`,
    };
  }
  const currentStore = readStudioStore();
  const permCheck = isToolAllowedBySettings(tool, currentStore);
  if (!permCheck.allowed) {
    recordToolAudit(tool.assignedAi, name, 'settings_permission', permCheck.reason || 'Tool disabled by CEO settings', 'failed', {
      projectId: ctx.projectId,
      reversible: true,
    });
    return {
      ok: false,
      assignedAi: tool.assignedAi,
      summary: permCheck.reason || `Tool "${name}" is disabled in Studio Settings.`,
      error: permCheck.reason || `Tool "${name}" disabled by user settings.`,
    };
  }

  try {
    const result = await tool.execute(args, ctx);
    recordToolAudit(
      result.assignedAi || tool.assignedAi,
      name,
      result.targetModule || 'studio',
      result.summary,
      result.approvalRequired ? 'pending_approval' : result.ok ? 'executed' : 'failed',
      {
        entityId: result.targetId,
        projectId: result.projectId || ctx.projectId,
        reversible: tool.permissionTier === 'auto',
      }
    );
    return result;
  } catch (err) {
    const message = (err as Error).message || `Tool "${name}" failed.`;
    recordToolAudit(tool.assignedAi, name, 'studio', message, 'failed', {
      projectId: ctx.projectId,
      reversible: true,
    });
    return {
      ok: false,
      assignedAi: tool.assignedAi,
      summary: `${name} failed: ${message}`,
      error: message,
    };
  }
}

export function getToolRegistryManifest() {
  const store = readStudioStore();
  return getAllRegisteredTools().map((t) => {
    const check = isToolAllowedBySettings(t, store);
    return {
      name: t.name,
      assignedAi: t.assignedAi,
      permissionTier: t.permissionTier,
      description: t.description,
      enabledBySettings: check.allowed,
    };
  });
}
