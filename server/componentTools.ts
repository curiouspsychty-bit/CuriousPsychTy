import crypto from 'crypto';
import { Type } from '@google/genai';
import type {
  GeneratedMediaTurn,
  Script,
  ScriptStatus,
  ScriptVersion,
  ScriptVideoType,
  StoryboardScene,
  ThumbnailConcept,
  ThumbnailVersion,
} from '../src/types/studio.ts';
import {
  buildReferenceContextBlock,
  runAnalysisAgent,
  runCreativeScriptAgent,
  runCreativeStoryboardBreakdown,
  runImageGenerationAgent,
  runVideoAnalyticsAssistant,
  type ScriptContextualAction,
} from './aiService.ts';
import { retrieveProjectIntelligence } from './retrievalService.ts';
import {
  appendYouTubeSnapshot,
  commitStoreUpdate,
  readStudioStore,
} from './studioDb.ts';
import {
  createApprovalGateRequest,
  registerAdditionalTools,
  type RegisteredTool,
} from './toolRegistry.ts';
import {
  fetchYouTubeAnalyticsReportData,
  fetchYouTubeChannelOverviewData,
} from './youtubeHelper.ts';

function str(args: Record<string, unknown>, key: string, fallback = ''): string {
  const v = args[key];
  return typeof v === 'string' ? v.trim() : fallback;
}

function bool(args: Record<string, unknown>, key: string, fallback = false): boolean {
  const v = args[key];
  return typeof v === 'boolean' ? v : fallback;
}

const COMPONENT_TOOLS: RegisteredTool[] = [
  // =========================================================================
  // 1. THUMBNAIL AI — Real Thumbnail Generator Integration
  // =========================================================================
  {
    name: 'generateThumbnail',
    assignedAi: 'thumbnail',
    permissionTier: 'auto',
    description:
      'Generate a real 16:9 YouTube thumbnail image using the Thumbnail Generator Gemini image service, using project script/references for context, and save it into the Thumbnail Generator & target Project.',
    declaration: {
      name: 'generateThumbnail',
      description:
        'Invoke the real Thumbnail Generator component to generate a 16:9 thumbnail image, save it into Thumbnail Lab and the linked project, and return its preview path and ID.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING, description: 'Video or thumbnail title.' },
          textOverlay: { type: Type.STRING, description: 'Short punchy text idea on the thumbnail (optional, max 50 chars).' },
          visualConcept: { type: Type.STRING, description: 'Visual composition/style prompt instructions.' },
          projectId: { type: Type.STRING, description: 'Project ID to link and draw script/style context from.' },
          projectQuery: { type: Type.STRING, description: 'Project title search if projectId unknown (e.g., "Good Listener").' },
          referenceImageUrls: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Optional local /api/media/... URLs for visual style inspiration.',
          },
          thumbnailConceptId: {
            type: Type.STRING,
            description: 'Optional existing ThumbnailConcept ID to generate a new version on (non-destructive).',
          },
        },
        required: ['title'],
      },
    },
    execute: async (args, ctx) => {
      const store = readStudioStore();
      const intel = retrieveProjectIntelligence(store, {
        projectId: str(args, 'projectId') || ctx.projectId,
        projectQuery: str(args, 'projectQuery') || str(args, 'title'),
      });
      const resolvedProjectId = intel.project?.id || str(args, 'projectId') || ctx.projectId || undefined;
      const title = str(args, 'title') || intel.project?.title || 'Untitled Thumbnail';
      const textOverlay = str(args, 'textOverlay').slice(0, 50);
      const userVisual = str(args, 'visualConcept');

      // Gather project script excerpt & visual references for real style grounding
      const primaryScript = intel.scripts[0];
      const scriptSummary = primaryScript
        ? `Project script context ("${primaryScript.title}"): ${primaryScript.topic || ''} — ${primaryScript.content.slice(0, 900)}`
        : '';

      const explicitRefs = Array.isArray(args.referenceImageUrls)
        ? args.referenceImageUrls.filter((u): u is string => typeof u === 'string')
        : [];
      const projectImageRefs = intel.references
        .filter((r) => (r.previewKind === 'image' && (r.fileUrl || r.imageUrl)) || r.imageUrl?.startsWith('/api/media/'))
        .map((r) => r.fileUrl || r.imageUrl!)
        .slice(0, 2);
      const refImageUrls = (explicitRefs.length > 0 ? explicitRefs : projectImageRefs).slice(0, 2);

      const prompt = [
        `Design a high-CTR 16:9 YouTube thumbnail (1280x720 composition) for the CuriousPsychty video "${title}".`,
        textOverlay
          ? `Feature crisp, unmistakable headline text: "${textOverlay}" with clean negative space.`
          : 'Leave clean negative space for strong mobile YouTube readability.',
        userVisual ? `Visual direction: ${userVisual}` : '',
        scriptSummary,
      ]
        .filter(Boolean)
        .join('\n\n');

      const out = await runImageGenerationAgent({
        prompt,
        mode: 'generate',
        model: 'gemini-3.1-flash-lite-image',
        aspectRatio: '16:9',
        referenceImageUrls: refImageUrls,
        brandIdentityMode: true,
      });

      const now = new Date().toISOString();
      const existingConceptId = str(args, 'thumbnailConceptId');
      const existingConcept = existingConceptId
        ? store.thumbnailConcepts.find((t) => t.id === existingConceptId)
        : undefined;

      const turn: GeneratedMediaTurn = {
        id: `turn_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
        prompt,
        imageUrl: out.imageUrl,
        model: out.model,
        note: out.note,
        createdAt: now,
      };

      let savedConceptId = '';
      if (existingConcept) {
        savedConceptId = existingConcept.id;
        const ver: ThumbnailVersion = {
          id: `tver_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
          versionNumber: existingConcept.versions.length + 1,
          label: `Main AI Generation v${existingConcept.versions.length + 1}`,
          mainVisualConcept: prompt,
          textOverlay: textOverlay || existingConcept.textOverlay,
          compositionNotes: existingConcept.compositionNotes,
          colorAndLightingNotes: existingConcept.colorAndLightingNotes,
          generatedImageUrl: out.imageUrl,
          createdAt: now,
        };
        commitStoreUpdate((curr) => ({
          ...curr,
          uiState: { ...(curr.uiState || {}), selectedThumbnailId: savedConceptId },
          thumbnailConcepts: curr.thumbnailConcepts.map((c) =>
            c.id === savedConceptId
              ? {
                  ...c,
                  projectId: resolvedProjectId ?? c.projectId,
                  generatedImageUrl: out.imageUrl,
                  refinementHistory: [...(c.refinementHistory || []), turn],
                  versions: [ver, ...c.versions],
                  updatedAt: now,
                }
              : c
          ),
        }));
      } else {
        savedConceptId = `thumb_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
        const ver: ThumbnailVersion = {
          id: `tver_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
          versionNumber: 1,
          label: 'Initial AI Generation',
          mainVisualConcept: prompt,
          textOverlay,
          compositionNotes: '16:9 (1280x720) YouTube thumbnail generated via Thumbnail AI.',
          colorAndLightingNotes: 'High-contrast CuriousPsychty lighting.',
          generatedImageUrl: out.imageUrl,
          createdAt: now,
        };
        const concept: ThumbnailConcept = {
          id: savedConceptId,
          projectId: resolvedProjectId,
          title,
          videoTopic: title,
          mainVisualConcept: prompt,
          textOverlay,
          compositionNotes: ver.compositionNotes,
          colorAndLightingNotes: ver.colorAndLightingNotes,
          referenceImageUrls: refImageUrls,
          generatedImageUrl: out.imageUrl,
          refinementHistory: [turn],
          versions: [ver],
          updatedAt: now,
        };
        commitStoreUpdate((curr) => ({
          ...curr,
          uiState: { ...(curr.uiState || {}), selectedThumbnailId: savedConceptId },
          thumbnailConcepts: [concept, ...curr.thumbnailConcepts],
          notifications: [
            {
              id: `notif_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
              title: 'Thumbnail generated',
              detail: `${title}${intel.project ? ` · Linked to ${intel.project.title}` : ''}`,
              section: 'thumbnails',
              createdAt: now,
              read: false,
            },
            ...curr.notifications.slice(0, 14),
          ],
        }));
      }

      return {
        ok: true,
        assignedAi: 'thumbnail',
        targetModule: 'thumbnails',
        targetId: savedConceptId,
        projectId: resolvedProjectId,
        summary: `Generated 16:9 thumbnail "${title}" [${out.imageUrl}] and saved it in Thumbnail Generator${
          intel.project ? ` under project "${intel.project.title}"` : ''
        }.`,
        data: {
          thumbnailConceptId: savedConceptId,
          imageUrl: out.imageUrl,
          model: out.model,
          projectId: resolvedProjectId,
          projectTitle: intel.project?.title,
          usedReferenceImages: refImageUrls,
        },
      };
    },
  },
  {
    name: 'refineThumbnail',
    assignedAi: 'thumbnail',
    permissionTier: 'auto',
    description:
      'Refine an existing generated thumbnail image inside Thumbnail Generator using targeted visual edit instructions.',
    declaration: {
      name: 'refineThumbnail',
      description: 'Edit/refine an existing thumbnail artwork inside Thumbnail Lab and save as a new version.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          thumbnailConceptId: { type: Type.STRING, description: 'ThumbnailConcept ID to refine.' },
          projectId: { type: Type.STRING, description: 'Optional project ID to locate its latest thumbnail.' },
          instruction: { type: Type.STRING, description: 'Visual edit instruction (e.g., "Make headline bolder, boost rim contrast").' },
        },
        required: ['instruction'],
      },
    },
    execute: async (args, ctx) => {
      const store = readStudioStore();
      const targetId = str(args, 'thumbnailConceptId');
      const pid = str(args, 'projectId') || ctx.projectId;
      const concept =
        (targetId ? store.thumbnailConcepts.find((t) => t.id === targetId) : undefined) ||
        (pid
          ? store.thumbnailConcepts.find((t) => t.projectId === pid && Boolean(t.generatedImageUrl))
          : store.thumbnailConcepts.find((t) => Boolean(t.generatedImageUrl)));

      if (!concept || !concept.generatedImageUrl) {
        return {
          ok: false,
          assignedAi: 'thumbnail',
          summary: 'No generated thumbnail found to refine.',
          error: 'Locate or generate a thumbnail first before refining it.',
        };
      }

      const instruction = str(args, 'instruction');
      const out = await runImageGenerationAgent({
        prompt: instruction,
        mode: 'edit',
        model: 'gemini-3.1-flash-lite-image',
        aspectRatio: '16:9',
        sourceImageUrl: concept.generatedImageUrl,
        referenceImageUrls: concept.referenceImageUrls,
        brandIdentityMode: true,
      });

      const now = new Date().toISOString();
      const turn: GeneratedMediaTurn = {
        id: `turn_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
        prompt: instruction,
        imageUrl: out.imageUrl,
        model: out.model,
        note: out.note,
        createdAt: now,
      };
      const ver: ThumbnailVersion = {
        id: `tver_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
        versionNumber: concept.versions.length + 1,
        label: `Refined: ${instruction.slice(0, 32)}`,
        mainVisualConcept: instruction,
        textOverlay: concept.textOverlay,
        compositionNotes: concept.compositionNotes,
        colorAndLightingNotes: concept.colorAndLightingNotes,
        generatedImageUrl: out.imageUrl,
        createdAt: now,
      };

      commitStoreUpdate((curr) => ({
        ...curr,
        uiState: { ...(curr.uiState || {}), selectedThumbnailId: concept.id },
        thumbnailConcepts: curr.thumbnailConcepts.map((t) =>
          t.id === concept.id
            ? {
                ...t,
                generatedImageUrl: out.imageUrl,
                refinementHistory: [...(t.refinementHistory || []), turn],
                versions: [ver, ...t.versions],
                updatedAt: now,
              }
            : t
        ),
      }));

      return {
        ok: true,
        assignedAi: 'thumbnail',
        targetModule: 'thumbnails',
        targetId: concept.id,
        projectId: concept.projectId,
        summary: `Refined thumbnail "${concept.title}" [${out.imageUrl}] and saved new version in Thumbnail Generator.`,
        data: {
          thumbnailConceptId: concept.id,
          imageUrl: out.imageUrl,
          model: out.model,
        },
      };
    },
  },
  {
    name: 'critiqueThumbnail',
    assignedAi: 'thumbnail',
    permissionTier: 'auto',
    description:
      'Analyze an existing thumbnail concept and image for mobile readability, curiosity gap, and visual hierarchy.',
    declaration: {
      name: 'critiqueThumbnail',
      description: 'Critique a thumbnail concept (and its generated artwork if present) using Thumbnail AI.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          thumbnailConceptId: { type: Type.STRING, description: 'ThumbnailConcept ID.' },
          projectId: { type: Type.STRING, description: 'Optional project ID to find its thumbnail.' },
        },
      },
    },
    execute: async (args, ctx) => {
      const store = readStudioStore();
      const targetId = str(args, 'thumbnailConceptId');
      const pid = str(args, 'projectId') || ctx.projectId;
      const concept =
        (targetId ? store.thumbnailConcepts.find((t) => t.id === targetId) : undefined) ||
        (pid ? store.thumbnailConcepts.find((t) => t.projectId === pid) : store.thumbnailConcepts[0]);

      if (!concept) {
        return { ok: false, assignedAi: 'thumbnail', summary: 'No thumbnail concept found.', error: 'Not found' };
      }

      const out = await runAnalysisAgent({
        task: 'thumbnail-critique',
        prompt: `Critique this CuriousPsychty YouTube thumbnail concept${
          concept.generatedImageUrl ? ' (inspecting the attached rendered artwork)' : ''
        } for mobile readability, curiosity gap, emotional clarity, and visual hierarchy.\n\nTitle: ${concept.title}\nOverlay: ${concept.textOverlay}\nVisual Concept: ${concept.mainVisualConcept}`,
        systemInstruction:
          'You are a minimalist YouTube creative director specializing in high-contrast psychological video essay thumbnails.',
        imageUrls: concept.generatedImageUrl ? [concept.generatedImageUrl] : undefined,
      });

      commitStoreUpdate((curr) => ({
        ...curr,
        thumbnailConcepts: curr.thumbnailConcepts.map((c) =>
          c.id === concept.id ? { ...c, aiCritique: out.text, updatedAt: new Date().toISOString() } : c
        ),
      }));

      return {
        ok: true,
        assignedAi: 'thumbnail',
        targetModule: 'thumbnails',
        targetId: concept.id,
        projectId: concept.projectId,
        summary: `Completed critique for thumbnail "${concept.title}".`,
        data: { critique: out.text, thumbnailConceptId: concept.id },
      };
    },
  },

  // =========================================================================
  // 2. SCRIPT LAB AI — Real Script Creation, Contextual Assistance & Approval-Safe Edits
  // =========================================================================
  {
    name: 'createScript',
    assignedAi: 'script',
    permissionTier: 'auto',
    description:
      'Create a new script in Script Lab (optionally drafting full content with Script Lab AI grounded in project references). Never overwrites existing scripts.',
    declaration: {
      name: 'createScript',
      description: 'Create a new script document inside Script Lab and optionally generate its first draft via Script Lab AI.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING, description: 'Script title.' },
          topic: { type: Type.STRING, description: 'Core topic / psychological focus.' },
          videoType: {
            type: Type.STRING,
            description: 'Long-form Video | Short-form Video | Video Essay | Experimental',
          },
          targetAudience: { type: Type.STRING, description: 'Target audience.' },
          content: { type: Type.STRING, description: 'Optional initial script text.' },
          generateDraft: { type: Type.BOOLEAN, description: 'If true and content is empty, invoke Script Lab AI to write the draft.' },
          projectId: { type: Type.STRING, description: 'Project ID to link to.' },
          projectQuery: { type: Type.STRING, description: 'Project name query if projectId unknown.' },
          instruction: { type: Type.STRING, description: 'Extra creative direction for AI draft.' },
        },
        required: ['title'],
      },
    },
    execute: async (args, ctx) => {
      const store = readStudioStore();
      const intel = retrieveProjectIntelligence(store, {
        projectId: str(args, 'projectId') || ctx.projectId,
        projectQuery: str(args, 'projectQuery'),
      });
      const resolvedProjId = intel.project?.id || str(args, 'projectId') || ctx.projectId || undefined;
      const title = str(args, 'title');
      const topic = str(args, 'topic') || intel.project?.description || title;
      const validTypes: ScriptVideoType[] = [
        'Long-form Video',
        'Short-form Video',
        'Video Essay',
        'Experimental',
      ];
      const rawType = str(args, 'videoType', 'Long-form Video') as ScriptVideoType;
      const videoType = validTypes.includes(rawType) ? rawType : 'Long-form Video';
      const targetAudience = str(args, 'targetAudience', 'CuriousPsychty viewers');
      let content = str(args, 'content');

      if (!content && bool(args, 'generateDraft', true)) {
        const { contextText } = buildReferenceContextBlock(store.references, {
          projectId: resolvedProjId,
          selectedReferenceIds: ctx.selectedReferenceIds,
          query: `${title} ${topic}`,
          maxRefs: 5,
        });
        const aiOut = await runCreativeScriptAgent({
          action: 'generate',
          title,
          topic,
          videoType,
          targetAudience,
          content: '',
          customInstruction: str(args, 'instruction'),
          referenceContextText: contextText || intel.contextText,
          defaultLanguage: store.settings.defaultLanguage,
          enableSearchGrounding: store.settings.enableSearchGrounding,
        });
        content = aiOut.result;
      }

      const now = new Date().toISOString();
      const scriptId = `scr_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
      const verId = `ver_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;

      const script: Script = {
        id: scriptId,
        projectId: resolvedProjId,
        title,
        videoType,
        topic,
        targetAudience,
        status: 'Draft',
        content,
        notes: '',
        currentVersionId: verId,
        createdAt: now,
        updatedAt: now,
      };
      const ver: ScriptVersion = {
        id: verId,
        scriptId,
        versionNumber: 1,
        label: 'Initial Script Draft',
        content,
        summary: 'Created via Script Lab AI',
        createdAt: now,
      };

      commitStoreUpdate((curr) => ({
        ...curr,
        scripts: [script, ...curr.scripts],
        scriptVersions: [ver, ...curr.scriptVersions],
        notifications: [
          {
            id: `notif_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
            title: 'Script drafted',
            detail: script.title,
            section: 'scripts',
            createdAt: now,
            read: false,
          },
          ...curr.notifications.slice(0, 14),
        ],
      }));

      return {
        ok: true,
        assignedAi: 'script',
        targetModule: 'scripts',
        targetId: script.id,
        projectId: resolvedProjId,
        summary: `Created script "${script.title}" [${script.id}] in Script Lab (${content.split(/\s+/).filter(Boolean).length} words).`,
        data: { scriptId: script.id, title: script.title, excerpt: content.slice(0, 600) },
      };
    },
  },
  {
    name: 'improveScriptWithAi',
    assignedAi: 'script',
    permissionTier: 'auto',
    description:
      'Delegate to Script Lab AI to analyze, find weaknesses, suggest ideas/hooks, or propose an improved version of an existing script without overwriting the user draft.',
    declaration: {
      name: 'improveScriptWithAi',
      description:
        'Run Script Lab AI (analyze_storytelling, explain_weaknesses, suggest_ideas, suggest_hooks, or improve) on a script. Proposals to overwrite the script queue a CEO approval request.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          scriptId: { type: Type.STRING, description: 'Target script ID.' },
          projectId: { type: Type.STRING, description: 'Optional project ID if scriptId is unknown.' },
          action: {
            type: Type.STRING,
            description: 'analyze_storytelling | explain_weaknesses | suggest_ideas | suggest_hooks | improve',
          },
          instruction: { type: Type.STRING, description: 'Custom instruction or focus area.' },
          proposeOverwriteApproval: {
            type: Type.BOOLEAN,
            description: 'When action is "improve", set true to queue CEO approval so the user can apply the improved draft in one click.',
          },
        },
        required: ['action'],
      },
    },
    execute: async (args, ctx) => {
      const store = readStudioStore();
      const sid = str(args, 'scriptId');
      const pid = str(args, 'projectId') || ctx.projectId;
      const script =
        (sid ? store.scripts.find((s) => s.id === sid && !s.archivedAt) : undefined) ||
        (pid ? store.scripts.find((s) => s.projectId === pid && !s.archivedAt) : store.scripts.find((s) => !s.archivedAt));

      if (!script) {
        return {
          ok: false,
          assignedAi: 'script',
          summary: 'No matching script found in Script Lab.',
          error: 'Create or specify a script first.',
        };
      }

      const rawAction = str(args, 'action', 'analyze_storytelling') as ScriptContextualAction;
      const allowed: ScriptContextualAction[] = [
        'analyze_storytelling',
        'explain_weaknesses',
        'suggest_ideas',
        'suggest_hooks',
        'improve',
        'outline',
      ];
      const action: ScriptContextualAction = allowed.includes(rawAction) ? rawAction : 'analyze_storytelling';

      const { contextText } = buildReferenceContextBlock(store.references, {
        projectId: script.projectId || pid,
        selectedReferenceIds: ctx.selectedReferenceIds,
        query: `${script.title} ${script.topic}`,
        maxRefs: 5,
      });

      const out = await runCreativeScriptAgent({
        action,
        title: script.title,
        topic: script.topic,
        videoType: script.videoType,
        targetAudience: script.targetAudience,
        content: script.content,
        notes: script.notes,
        customInstruction: str(args, 'instruction'),
        referenceContextText: contextText,
        defaultLanguage: store.settings.defaultLanguage,
        enableSearchGrounding: store.settings.enableSearchGrounding,
      });

      if (action === 'improve' && bool(args, 'proposeOverwriteApproval', true)) {
        const approval = createApprovalGateRequest({
          runId: ctx.runId,
          conversationId: ctx.conversationId,
          requestedByAi: 'script',
          actionType: 'overwrite',
          toolName: 'updateScript',
          title: `Apply AI Improvements to "${script.title}"`,
          summary: `Script Lab AI prepared an improved draft (${out.result.split(/\s+/).filter(Boolean).length} words). Approving will save it as a new version snapshot and update the script.`,
          targetEntityType: 'script',
          targetEntityId: script.id,
          projectId: script.projectId,
          payload: { newContent: out.result },
        });
        return {
          ok: true,
          approvalRequired: true,
          approvalRequest: approval,
          assignedAi: 'script',
          targetModule: 'scripts',
          targetId: script.id,
          projectId: script.projectId,
          summary: `Script Lab AI prepared improvements for "${script.title}" and queued CEO approval [${approval.id}] before updating the active draft.`,
          data: {
            scriptId: script.id,
            proposalPreview: out.result.slice(0, 1200),
            approvalId: approval.id,
          },
        };
      }

      return {
        ok: true,
        assignedAi: 'script',
        targetModule: 'scripts',
        targetId: script.id,
        projectId: script.projectId,
        summary: `Script Lab AI completed ${action} for "${script.title}".`,
        data: {
          scriptId: script.id,
          action,
          result: out.result,
        },
      };
    },
  },
  {
    name: 'updateScript',
    assignedAi: 'script',
    permissionTier: 'approval_required',
    description:
      'Update metadata (status/project link) or request CEO approval to overwrite an existing script body.',
    declaration: {
      name: 'updateScript',
      description: 'Update script metadata or queue CEO approval to overwrite script content.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          scriptId: { type: Type.STRING, description: 'Script ID to update.' },
          status: { type: Type.STRING, description: 'Outline | Draft | Review | Final' },
          projectId: { type: Type.STRING, description: 'Link script to a project ID.' },
          newContent: { type: Type.STRING, description: 'Replacement script text (requires CEO approval).' },
          newTitle: { type: Type.STRING, description: 'Optional new script title.' },
        },
        required: ['scriptId'],
      },
    },
    execute: async (args, ctx) => {
      const store = readStudioStore();
      const sid = str(args, 'scriptId');
      const script = store.scripts.find((s) => s.id === sid);
      if (!script) {
        return { ok: false, assignedAi: 'script', summary: 'Script not found.', error: 'Invalid scriptId' };
      }

      const newContent = str(args, 'newContent');
      if (newContent) {
        const approval = createApprovalGateRequest({
          runId: ctx.runId,
          conversationId: ctx.conversationId,
          requestedByAi: 'script',
          actionType: 'overwrite',
          toolName: 'updateScript',
          title: `Overwrite Script "${script.title}"`,
          summary: `Replace content of "${script.title}" (${newContent.split(/\s+/).filter(Boolean).length} words). A version snapshot will be saved upon CEO approval.`,
          targetEntityType: 'script',
          targetEntityId: script.id,
          projectId: script.projectId,
          payload: { newContent, newTitle: str(args, 'newTitle') || undefined },
        });
        return {
          ok: true,
          approvalRequired: true,
          approvalRequest: approval,
          assignedAi: 'script',
          targetModule: 'scripts',
          targetId: script.id,
          summary: `Queued CEO approval [${approval.id}] to overwrite "${script.title}".`,
        };
      }

      const validStatuses: ScriptStatus[] = ['Outline', 'Draft', 'Review', 'Final'];
      const st = str(args, 'status') as ScriptStatus;
      const nextProj = str(args, 'projectId');
      const nextTitle = str(args, 'newTitle');

      commitStoreUpdate((curr) => ({
        ...curr,
        scripts: curr.scripts.map((s) =>
          s.id === script.id
            ? {
                ...s,
                status: validStatuses.includes(st) ? st : s.status,
                projectId: nextProj || s.projectId,
                title: nextTitle || s.title,
                updatedAt: new Date().toISOString(),
              }
            : s
        ),
      }));

      return {
        ok: true,
        assignedAi: 'script',
        targetModule: 'scripts',
        targetId: script.id,
        projectId: nextProj || script.projectId,
        summary: `Updated script metadata for "${nextTitle || script.title}".`,
      };
    },
  },

  // =========================================================================
  // 3. STORYBOARD AI — Real Storyboard Breakdown & Frame Rendering
  // =========================================================================
  {
    name: 'createStoryboardFromScript',
    assignedAi: 'storyboard',
    permissionTier: 'auto',
    description:
      'Delegate to Storyboard AI to break down an existing script into visual monochrome storyboard scenes and save them into Storyboard Studio.',
    declaration: {
      name: 'createStoryboardFromScript',
      description:
        'Generate visual storyboard scenes from a script or concept and save them in Storyboard Studio.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          scriptId: { type: Type.STRING, description: 'Source script ID.' },
          projectId: { type: Type.STRING, description: 'Project ID to link scenes to.' },
          visualStyleNotes: { type: Type.STRING, description: 'Visual style direction.' },
        },
      },
    },
    execute: async (args, ctx) => {
      const store = readStudioStore();
      const sid = str(args, 'scriptId');
      const pid = str(args, 'projectId') || ctx.projectId;
      const script =
        (sid ? store.scripts.find((s) => s.id === sid && !s.archivedAt) : undefined) ||
        (pid ? store.scripts.find((s) => s.projectId === pid && !s.archivedAt) : undefined);

      if (!script || !script.content.trim()) {
        return {
          ok: false,
          assignedAi: 'storyboard',
          summary: 'No prepared script with content found for storyboard breakdown.',
          error: 'Prepare or select a script with content before creating a storyboard.',
        };
      }

      const { contextText } = buildReferenceContextBlock(store.references, {
        projectId: script.projectId || pid,
        selectedReferenceIds: ctx.selectedReferenceIds,
        query: script.title,
        maxRefs: 4,
      });

      const out = await runCreativeStoryboardBreakdown({
        scriptTitle: script.title,
        scriptContent: script.content,
        visualStyleNotes: str(args, 'visualStyleNotes'),
        referenceContextText: contextText,
      });

      if (!out.scenes || out.scenes.length === 0) {
        return {
          ok: false,
          assignedAi: 'storyboard',
          summary: 'Storyboard breakdown returned 0 scenes.',
          error: 'Empty scene breakdown',
        };
      }

      const now = Date.now();
      const existingCount = store.storyboardScenes.length;
      const createdScenes: StoryboardScene[] = out.scenes.map((scene, idx) => ({
        id: `sb_${now}_${idx}_${crypto.randomBytes(2).toString('hex')}`,
        projectId: script.projectId || pid,
        scriptId: script.id,
        sceneNumber: existingCount + idx + 1,
        title: scene.title || `Scene ${existingCount + idx + 1}`,
        durationSec: typeof scene.durationSec === 'number' && scene.durationSec > 0 ? Math.round(scene.durationSec) : 5,
        narration: scene.narration || '',
        visualDescription: scene.visualDescription || '',
        characterOrObject: scene.characterOrObject || '',
        cameraAngle: scene.cameraAngle || '',
        cameraMovement: scene.cameraMovement || '',
        composition: scene.composition || '',
        lighting: scene.lighting || '',
        animationDirection: scene.animationDirection || '',
        transition: scene.transition || '',
        productionNotes: scene.productionNotes || '',
        updatedAt: new Date(now).toISOString(),
      }));

      commitStoreUpdate((curr) => ({
        ...curr,
        storyboardScenes: [...curr.storyboardScenes, ...createdScenes],
      }));

      return {
        ok: true,
        assignedAi: 'storyboard',
        targetModule: 'storyboards',
        targetId: createdScenes[0]?.id,
        projectId: script.projectId || pid,
        summary: `Storyboard AI created ${createdScenes.length} scene(s) from "${script.title}" in Storyboard Studio.`,
        data: {
          sceneCount: createdScenes.length,
          scenes: createdScenes.map((s) => ({
            id: s.id,
            sceneNumber: s.sceneNumber,
            visualDescription: s.visualDescription,
          })),
        },
      };
    },
  },
  {
    name: 'renderStoryboardFrame',
    assignedAi: 'storyboard',
    permissionTier: 'auto',
    description: 'Render a real monochrome storyboard illustration frame for a StoryboardScene.',
    declaration: {
      name: 'renderStoryboardFrame',
      description: 'Generate and attach a visual illustration frame to an existing StoryboardScene.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          sceneId: { type: Type.STRING, description: 'StoryboardScene ID.' },
          aspectRatio: { type: Type.STRING, description: '16:9 or 9:16 (default 16:9).' },
        },
        required: ['sceneId'],
      },
    },
    execute: async (args) => {
      const store = readStudioStore();
      const sceneId = str(args, 'sceneId');
      const scene = store.storyboardScenes.find((s) => s.id === sceneId);
      if (!scene) {
        return { ok: false, assignedAi: 'storyboard', summary: 'Storyboard scene not found.', error: 'Not found' };
      }

      const ar = str(args, 'aspectRatio', '16:9') === '9:16' ? '9:16' : '16:9';
      const prompt = [
        'Create a single cinematic storyboard frame illustration for a CuriousPsychty psychology video.',
        `Visual scene: ${scene.visualDescription}`,
        scene.characterOrObject ? `Subject: ${scene.characterOrObject}` : '',
        scene.cameraAngle ? `Camera angle: ${scene.cameraAngle}` : '',
        scene.lighting ? `Lighting: ${scene.lighting}` : '',
        'Do not include text captions or UI borders.',
      ]
        .filter(Boolean)
        .join('\n');

      const out = await runImageGenerationAgent({
        prompt,
        mode: 'generate',
        aspectRatio: ar,
        brandIdentityMode: true,
      });

      const turn: GeneratedMediaTurn = {
        id: `turn_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
        prompt,
        imageUrl: out.imageUrl,
        model: out.model,
        createdAt: new Date().toISOString(),
      };

      commitStoreUpdate((curr) => ({
        ...curr,
        storyboardScenes: curr.storyboardScenes.map((s) =>
          s.id === scene.id
            ? {
                ...s,
                generatedImageUrl: out.imageUrl,
                imageSource: 'ai_generated',
                imageHistory: [...(s.imageHistory || []), turn],
                updatedAt: new Date().toISOString(),
              }
            : s
        ),
      }));

      return {
        ok: true,
        assignedAi: 'storyboard',
        targetModule: 'storyboards',
        targetId: scene.id,
        projectId: scene.projectId,
        summary: `Rendered frame [${out.imageUrl}] for Scene ${scene.sceneNumber}.`,
        data: { sceneId: scene.id, imageUrl: out.imageUrl },
      };
    },
  },

  // =========================================================================
  // 4. YOUTUBE ANALYZER AI — Real Data API v3 & Analytics API v2
  // =========================================================================
  {
    name: 'analyzeYouTubeChannel',
    assignedAi: 'analytics',
    permissionTier: 'auto',
    description:
      'Delegate to YouTube Analyzer AI to fetch real channel & recent video metrics from YouTube Data API v3 (and OAuth Analytics API v2 if signed in) and produce grounded insights.',
    declaration: {
      name: 'analyzeYouTubeChannel',
      description: 'Fetch real YouTube channel overview, recent videos, and analytics insights.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          handle: { type: Type.STRING, description: 'Optional channel handle (defaults to studio settings handle).' },
          days: { type: Type.NUMBER, description: 'Lookback days for Analytics API v2 (default 28).' },
        },
      },
    },
    execute: async (args, ctx) => {
      const store = readStudioStore();
      const handle = str(args, 'handle') || store.settings.youtubeChannelHandle || '@CuriousPsychty';
      const days = typeof args.days === 'number' ? args.days : 28;

      const [overview, analytics] = await Promise.all([
        fetchYouTubeChannelOverviewData({
          handle,
          channelId: store.settings.youtubeChannelId || undefined,
          bearerToken: ctx.bearerToken,
          maxResults: 15,
        }),
        fetchYouTubeAnalyticsReportData({
          bearerToken: ctx.bearerToken,
          days,
        }),
      ]);

      if (!overview.connected && !analytics.connected) {
        return {
          ok: false,
          assignedAi: 'analytics',
          targetModule: 'analytics',
          summary: overview.unavailableReason || 'YouTube APIs are currently unavailable.',
          error: overview.unavailableReason || analytics.unavailableReason,
        };
      }

      const out = await runAnalysisAgent({
        task: 'analytics-insight',
        prompt: `Analyze ONLY these real YouTube channel metrics for CuriousPsychty. Clearly report any missing/unavailable metrics (such as OAuth Analytics v2 if disconnected).\n\nData:\n${JSON.stringify({ overview, analytics }).slice(0, 12000)}`,
        systemInstruction:
          'You are a strictly factual YouTube channel strategist. Never hallucinate unavailable metrics.',
      });

      appendYouTubeSnapshot({
        channelId: overview.channelId,
        dateRange: days <= 7 ? '7d' : days <= 28 ? '28d' : days <= 90 ? '90d' : '365d',
        summary: out.text.slice(0, 1200),
        totals: { overviewViews: overview.viewCount, subscriberCount: overview.subscriberCount, analyticsTotals: analytics.totals },
      });

      return {
        ok: true,
        assignedAi: 'analytics',
        targetModule: 'analytics',
        summary: `YouTube Analyzer inspected ${overview.videos.length} video(s) for ${overview.title || handle}${
          analytics.connected ? ' (with OAuth Analytics API v2)' : ' (public Data API v3 only — OAuth Analytics unavailable)'
        }.`,
        data: {
          channelTitle: overview.title,
          subscriberCount: overview.subscriberCount,
          recentVideos: overview.videos.slice(0, 8).map((v) => ({
            id: v.id,
            title: v.title,
            viewCount: v.viewCount,
            likeCount: v.likeCount,
            commentCount: v.commentCount,
            publishedAt: v.publishedAt,
          })),
          analyticsConnected: analytics.connected,
          analyticsUnavailableReason: analytics.unavailableReason,
          insight: out.text,
        },
      };
    },
  },
  {
    name: 'analyzeYouTubeVideo',
    assignedAi: 'analytics',
    permissionTier: 'auto',
    description:
      'Delegate to YouTube Analyzer AI to inspect a specific YouTube video (or the latest uploaded video) using real metrics and retention when available.',
    declaration: {
      name: 'analyzeYouTubeVideo',
      description: 'Analyze a specific YouTube video (or latest uploaded video if videoId omitted).',
      parameters: {
        type: Type.OBJECT,
        properties: {
          videoId: { type: Type.STRING, description: 'YouTube video ID (leave blank for latest video).' },
          question: { type: Type.STRING, description: 'Specific question to answer about this video.' },
          projectId: { type: Type.STRING, description: 'Optional linked project ID.' },
        },
      },
    },
    execute: async (args, ctx) => {
      const store = readStudioStore();
      const overview = await fetchYouTubeChannelOverviewData({
        handle: store.settings.youtubeChannelHandle || '@CuriousPsychty',
        channelId: store.settings.youtubeChannelId || undefined,
        bearerToken: ctx.bearerToken,
        maxResults: 15,
      });

      if (!overview.connected || overview.videos.length === 0) {
        return {
          ok: false,
          assignedAi: 'analytics',
          targetModule: 'analytics',
          summary: overview.unavailableReason || 'Unable to load channel videos from YouTube Data API v3.',
          error: overview.unavailableReason || 'No videos found',
        };
      }

      const reqVidId = str(args, 'videoId');
      const video =
        (reqVidId ? overview.videos.find((v) => v.id === reqVidId) : undefined) || overview.videos[0];

      const videoAnalytics = await fetchYouTubeAnalyticsReportData({
        bearerToken: ctx.bearerToken,
        videoId: video.id,
        days: 90,
      });

      const intel = retrieveProjectIntelligence(store, {
        projectId: str(args, 'projectId') || ctx.projectId,
        query: video.title,
      });

      const out = await runVideoAnalyticsAssistant({
        messages: [
          {
            role: 'user',
            content:
              str(args, 'question') ||
              'Analyze this video’s real performance, engagement, retention (if available), and next content recommendations.',
          },
        ],
        video: video as unknown as Record<string, unknown>,
        videoAnalytics: videoAnalytics.connected ? videoAnalytics : undefined,
        channelOverview: {
          title: overview.title,
          subscriberCount: overview.subscriberCount,
          recentSample: overview.videos.slice(0, 6).map((v) => ({
            id: v.id,
            title: v.title,
            viewCount: v.viewCount,
          })),
        },
        savedNotes: intel.notes.map((n) => ({
          title: n.title,
          content: n.content,
          createdAt: n.createdAt,
        })),
        referenceContextText: intel.contextText,
      });

      appendYouTubeSnapshot({
        channelId: overview.channelId,
        videoId: video.id,
        projectId: intel.project?.id,
        dateRange: '90d',
        summary: out.text.slice(0, 1200),
      });

      return {
        ok: true,
        assignedAi: 'analytics',
        targetModule: 'analytics',
        targetId: video.id,
        projectId: intel.project?.id,
        summary: `Analyzed "${video.title}" (${video.viewCount ?? 'N/A'} views)${
          videoAnalytics.connected ? ' with OAuth Analytics v2.' : ' (public Data API stats; OAuth Analytics disconnected).'
        }`,
        data: {
          videoId: video.id,
          videoTitle: video.title,
          viewCount: video.viewCount,
          analyticsConnected: videoAnalytics.connected,
          analysis: out.text,
        },
      };
    },
  },

  // =========================================================================
  // 5. REFERENCE AI — Real Reference Analysis
  // =========================================================================
  {
    name: 'summarizeOrAnalyzeReference',
    assignedAi: 'reference',
    permissionTier: 'auto',
    description:
      'Delegate to Reference AI to summarize a stored Reference Library document/transcript or visually analyze an uploaded reference image.',
    declaration: {
      name: 'summarizeOrAnalyzeReference',
      description: 'Run Reference AI synthesis or visual analysis on a ReferenceItem and save aiAnalysis.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          referenceId: { type: Type.STRING, description: 'ReferenceItem ID.' },
          mode: { type: Type.STRING, description: 'insights | visual_style' },
        },
        required: ['referenceId'],
      },
    },
    execute: async (args) => {
      const store = readStudioStore();
      const refId = str(args, 'referenceId');
      const ref = store.references.find((r) => r.id === refId && !r.archivedAt);
      if (!ref) {
        return { ok: false, assignedAi: 'reference', summary: 'Reference not found.', error: 'Invalid referenceId' };
      }
      const mode = str(args, 'mode', 'insights') === 'visual_style' ? 'visual_style' : 'insights';
      const imageTargets = [ref.imageUrl, ref.fileUrl].filter(
        (u): u is string => Boolean(u && (u.startsWith('/api/media/') || u.startsWith('data:image/')))
      );
      const body = (ref.extractedContent || ref.transcript || ref.description || '').slice(0, 14000);
      const prompt =
        mode === 'visual_style' && imageTargets.length > 0
          ? `Analyze visual composition, lighting, mood, and storytelling takeaways of "${ref.title}". Notes: ${ref.notes || 'None'}`
          : `Summarize this psychology research reference for CuriousPsychty:\nTitle: ${ref.title}\nCategory: ${ref.category}\nNotes: ${ref.notes}\nContent:\n${body}`;

      const out = await runAnalysisAgent({
        task: mode === 'visual_style' ? 'reference-visual-analyze' : 'reference-summarize',
        prompt,
        systemInstruction: 'You are a multimodal research and visual synthesis analyst for CuriousPsychty.',
        imageUrls: imageTargets,
        enableSearchGrounding: false,
      });

      commitStoreUpdate((curr) => ({
        ...curr,
        references: curr.references.map((r) => (r.id === ref.id ? { ...r, aiAnalysis: out.text } : r)),
      }));

      return {
        ok: true,
        assignedAi: 'reference',
        targetModule: 'references',
        targetId: ref.id,
        projectId: ref.projectId,
        summary: `Reference AI analyzed "${ref.title}" and saved findings.`,
        data: { referenceId: ref.id, analysis: out.text },
      };
    },
  },
];

let registered = false;
export function registerPhase3ComponentTools(): void {
  if (registered) return;
  registered = true;
  registerAdditionalTools(COMPONENT_TOOLS);
}
