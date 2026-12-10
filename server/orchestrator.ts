import crypto from 'crypto';
import { ThinkingLevel } from '@google/genai';
import type {
  AiAgentRole,
  AiUsageMetadata,
  ApprovalRequest,
  ChatReferenceCard,
  OrchestrationRun,
  OrchestrationRunStatus,
  OrchestrationStep,
  ReferenceItem,
  StudioTaskArtifact,
} from '../src/types/studio.ts';
import {
  FREE_TIER_TEXT_MODELS,
  buildSettingsInstructionSuffix,
  executeWithGeminiFailover,
  extractAndRecordUsage,
  isAbortError,
  resolveImageInputToInlineData,
  resolveThinkingLevelForModel,
} from './aiService.ts';
import { createTextReferenceItem } from './referenceProcessor.ts';
import { retrieveProjectIntelligence } from './retrievalService.ts';
import {
  appendAuditLog,
  commitStoreUpdate,
  readStudioStore,
  shouldEmitStudioNotification,
  upsertOrchestrationRun,
} from './studioDb.ts';
import { AGENT_DISPLAY_NAMES, taskManager } from './taskManager.ts';
import {
  executeRegisteredTool,
  getFunctionDeclarationsForOrchestrator,
  getRegisteredToolByName,
  type ToolExecutionContext,
} from './toolRegistry.ts';

function formatToolStepLabel(
  toolName: string,
  assignedAi: AiAgentRole,
  args: Record<string, unknown>
): string {
  const titleArg = typeof args.title === 'string' && args.title.trim() ? `"${args.title.trim()}"` : '';
  const queryArg =
    typeof args.query === 'string' && args.query.trim()
      ? `"${args.query.trim()}"`
      : typeof args.projectQuery === 'string' && args.projectQuery.trim()
      ? `"${args.projectQuery.trim()}"`
      : '';
  const agent = AGENT_DISPLAY_NAMES[assignedAi] || 'Studio AI';

  switch (toolName) {
    case 'findProject':
      return queryArg ? `Searching projects for ${queryArg}` : 'Listing studio projects';
    case 'getProjectDetails':
      return queryArg ? `Inspecting project ${queryArg}` : 'Reading project workspace details';
    case 'createProject':
      return `Creating project ${titleArg || 'workspace'}`;
    case 'retrieveProjectContext':
      return 'Retrieving project scripts & visual context';
    case 'searchReferences':
      return `Reference AI searching library${queryArg ? ` for ${queryArg}` : ''}`;
    case 'proposeCreateReference':
      return `Preparing save preview for ${titleArg || 'reference'}`;
    case 'useReferenceInChat':
      return `Loading reference ${queryArg || 'from Library'}`;
    case 'summarizeOrAnalyzeReference':
      return 'Reference AI analyzing reference file';
    case 'searchWebGrounding':
      return `Reference AI researching web${queryArg ? ` for ${queryArg}` : ''}`;
    case 'createScript':
      return `Script AI drafting ${titleArg || 'script'}`;
    case 'improveScriptWithAi':
      return `Script AI improving ${titleArg || 'script draft'}`;
    case 'updateScript':
      return 'Script AI preparing script update';
    case 'createStoryboardFromScript':
      return 'Storyboard AI breaking down scenes from script';
    case 'renderStoryboardFrame':
      return 'Storyboard AI rendering frame artwork';
    case 'generateThumbnail':
      return `Thumbnail AI generating artwork${titleArg ? ` for ${titleArg}` : ''}`;
    case 'refineThumbnail':
      return 'Thumbnail AI refining thumbnail artwork';
    case 'critiqueThumbnail':
      return 'Thumbnail AI evaluating thumbnail readability';
    case 'analyzeYouTubeChannel':
      return 'YouTube Analytics AI inspecting channel metrics';
    case 'analyzeYouTubeVideo':
      return 'YouTube Analytics AI analyzing video retention & performance';
    case 'createNote':
      return `Saving workspace note ${titleArg}`;
    case 'requestApprovalForDestructiveAction':
      return 'Preparing CEO approval request';
    default:
      return `${agent}: executing ${toolName}`;
  }
}

function inferArtifactKind(toolName: string, module?: string): StudioTaskArtifact['kind'] {
  if (toolName.includes('Script') || module === 'scripts') return 'script';
  if (toolName.includes('Storyboard') || module === 'storyboards') return 'storyboard';
  if (toolName.includes('Thumbnail') || module === 'thumbnails') return 'thumbnail';
  if (toolName.includes('Reference') || module === 'references') return 'reference';
  if (toolName.includes('Note')) return 'note';
  if (toolName.includes('YouTube') || module === 'analytics') return 'analysis';
  return 'file';
}

export interface MainOrchestratorInput {
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  conversationId?: string;
  projectId?: string;
  contextType?: string;
  contextSummary?: string;
  referenceContextText?: string;
  selectedReferenceIds?: string[];
  enableSearchGrounding?: boolean;
  thinkingDepth?: 'LOW' | 'HIGH' | 'XHIGH';
  attachment?: {
    name: string;
    mimeType: string;
    dataBase64?: string;
    textContent?: string;
  };
  inlineImageUrls?: string[];
  bearerToken?: string;
  taskId?: string;
  abortSignal?: AbortSignal;
  historyWindow?: number;
  includeProjectIntel?: boolean;
}

export interface MainOrchestratorOutput {
  text: string;
  usage: AiUsageMetadata;
  run: OrchestrationRun;
  approvalsCreated: ApprovalRequest[];
  referenceCards: ChatReferenceCard[];
}

export async function runMainOrchestrator(
  params: MainOrchestratorInput
): Promise<MainOrchestratorOutput> {
  const studio = readStudioStore();
  const lastUserPrompt =
    [...params.messages].reverse().find((m) => m.role === 'user')?.content || '';

  const runId = `run_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const nowIso = new Date().toISOString();

  const run: OrchestrationRun = {
    id: runId,
    conversationId: params.conversationId,
    projectId: params.projectId,
    userGoal: lastUserPrompt.slice(0, 300),
    status: 'In Progress',
    steps: [],
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  upsertOrchestrationRun(run);

  const projectIntel =
    params.includeProjectIntel !== false &&
    params.projectId &&
    studio.settings.sharedProjectIntelligence !== false
      ? retrieveProjectIntelligence(studio, {
          projectId: params.projectId,
          query: lastUserPrompt,
        })
      : null;

  const allowWebGrounding =
    studio.settings.privacyPrefs?.allowWebGrounding !== false &&
    studio.settings.enableSearchGrounding !== false &&
    Boolean(params.enableSearchGrounding);

  const settingsSuffix = buildSettingsInstructionSuffix(studio.settings);

  const systemInstruction = [
    'You are Ryuichi — the Primary General AI Assistant & Operations Manager of CuriousPsychTy Studio ("Maging ikaw kung sino ka." — Filipino/Taglish psychology & self-understanding creative studio).',
    'ORGANIZATIONAL STRUCTURE:',
    '- CEO (Human User): Final decision-maker. Ask for clarification when goals are ambiguous, and NEVER perform destructive deletes, permanent removals, overwrites of existing creative work, publishing, or saving new conversational references without explicit CEO confirmation.',
    '- MANAGER (You — Ryuichi): Coordinate work, inspect centralized project records, delegate tasks to specialized AI employees via your tools, collect results, track failures honestly, and deliver clear consolidated reports.',
    '- EMPLOYEES (Specialized AIs invoked via tools):',
    '  1. Thumbnail AI (generateThumbnail, refineThumbnail, critiqueThumbnail)',
    '  2. Script Lab AI (createScript, updateScript, improveScriptWithAi)',
    '  3. Storyboard AI (createStoryboardFromScript, renderStoryboardFrame)',
    '  4. YouTube Analyzer AI (analyzeYouTubeVideo, analyzeYouTubeChannel)',
    '  5. Reference AI (searchReferences, useReferenceInChat, summarizeOrAnalyzeReference, searchWebGrounding)',
    '  6. Workspace File Manager (searchAssets, readAsset, renameAsset, moveAsset, organizeProjectAssets, findDuplicates, linkAssetToProject, archiveAssetToTrash, requestPermanentDelete)',
    '',
    'REFERENCE LIBRARY MANAGEMENT RULES:',
    '- Adding a reference from conversation (e.g. "save this as a reference", "add this information to my Reference Library"): extract title and text content. If you cannot reasonably determine a clear title, ask the user ONLY for the title and do NOT call proposeCreateReference yet. Once title and content are available, call proposeCreateReference—never claim it is already saved before the user clicks Confirm Save.',
    '- Finding references: call searchReferences with the topic/keywords. Report only actual stored matches returned by the tool; never invent or fabricate references.',
    '- Using a reference (e.g. "Use my Carl Rogers reference when writing this script", "Add this reference to my current project"): call useReferenceInChat to attach and read the actual stored content (honoring Reference Priority & privacy settings). Clearly name the reference(s) actually used. If retrieval fails or the reference does not exist, state that honestly and offer related results or a search instead.',
    '',
    'CRITICAL OPERATING RULES:',
    '1. Operate REAL application components through tools—never pretend you generated a thumbnail, updated a script, created a storyboard, saved a reference, or analyzed YouTube data unless the corresponding backend tool succeeded.',
    '2. Respect dependencies: e.g., retrieve or create a script before creating a storyboard from it; locate the target project before saving assets into it.',
    '3. If a tool returns an error or missing permission/OAuth session, report the exact failure truthfully and continue any independent safe steps if helpful.',
    '4. When a user asks to delete, permanently remove, overwrite an existing script/asset, or save conversational info as a reference, invoke the approval-gated tool and explain the confirmation preview clearly.',
    `Preferred language style: ${studio.settings.defaultLanguage || 'Taglish (Filipino + English)'}.`,
    `Live Web Search Grounding preference: ${allowWebGrounding ? 'Enabled (use searchWebGrounding tool when live web verification is needed)' : 'Disabled by Studio Settings'}.`,
    settingsSuffix,
    projectIntel?.contextText ? `LINKED PROJECT INTELLIGENCE:\n${projectIntel.contextText}` : '',
    !projectIntel?.contextText && params.contextSummary
      ? `ACTIVE CONTEXT SUMMARY:\n${params.contextSummary}`
      : '',
    params.referenceContextText || '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const windowSize = Math.max(6, Math.min(params.historyWindow ?? 10, 16));
  const recentHistory = params.messages.slice(-windowSize);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const contents: Array<Record<string, any>> = recentHistory.map((msg, idx) => {
    const isLastUser = idx === recentHistory.length - 1 && msg.role === 'user';
    const parts: Array<Record<string, unknown>> = [{ text: msg.content }];
    if (isLastUser) {
      if (params.inlineImageUrls && params.inlineImageUrls.length > 0) {
        for (const imgUrl of params.inlineImageUrls.slice(0, 3)) {
          const inline = resolveImageInputToInlineData(imgUrl);
          if (inline) parts.push({ inlineData: inline });
        }
      }
      if (params.attachment) {
        if (params.attachment.textContent) {
          parts.push({
            text: `\n[Attached file: ${params.attachment.name}]\n${params.attachment.textContent.slice(0, 18000)}`,
          });
        } else if (params.attachment.dataBase64 && params.attachment.mimeType) {
          parts.push({
            inlineData: {
              mimeType: params.attachment.mimeType,
              data: params.attachment.dataBase64,
            },
          });
        }
      }
    }
    return {
      role: msg.role === 'assistant' ? 'model' : 'user',
      parts,
    };
  });

  const functionDeclarations = getFunctionDeclarationsForOrchestrator(studio);
  const resolvedThinking =
    params.thinkingDepth === 'LOW'
      ? ThinkingLevel.LOW
      : params.thinkingDepth === 'XHIGH'
      ? ThinkingLevel.XHIGH
      : ThinkingLevel.HIGH;

  const toolCtx: ToolExecutionContext = {
    runId,
    conversationId: params.conversationId,
    projectId: params.projectId,
    selectedReferenceIds: params.selectedReferenceIds,
    bearerToken: params.bearerToken,
  };

  const approvalsCreated: ApprovalRequest[] = [];
  const collectedRefCards = new Map<string, ChatReferenceCard>();
  let finalText = '';
  let lastUsage: AiUsageMetadata = { role: 'assistant' };
  const maxIterations = 8;

  const ensureNotAborted = () => {
    if (params.abortSignal?.aborted || (params.taskId && taskManager.isCancelled(params.taskId))) {
      throw Object.assign(new Error('Task cancelled by user.'), { name: 'AbortError' });
    }
  };

  try {
    for (let iter = 0; iter < maxIterations; iter += 1) {
      ensureNotAborted();

      if (params.taskId) {
        const currentTask = taskManager.getTask(params.taskId);
        if (currentTask?.mode === 'task') {
          if (iter === 0) {
            taskManager.advanceStep(params.taskId, 'search_refs', 'plan', {
              stage: 'Planning response & tool actions',
              progressCap: 35,
            });
          } else {
            taskManager.upsertSubStep(
              params.taskId,
              {
                id: `synth_${iter}`,
                label: 'Consolidating agent results & preparing response',
                status: 'active',
                weight: 1.4,
                agentRole: 'main',
                agentName: 'Ryuichi',
              },
              { stage: 'Consolidating agent results' }
            );
          }
        } else {
          taskManager.recordStreamProgress(params.taskId, iter + 1, {
            base: 24,
            ceiling: 86,
            stage: iter === 0 ? 'Ryuichi is responding...' : 'Finalizing response...',
            estimated: true,
          });
        }
      }

      // Bounded live progress heartbeat while waiting on Gemini inference latency
      let pulseTick = iter === 0 ? 1 : 4;
      const pulseTimer =
        params.taskId
          ? setInterval(() => {
              if (params.abortSignal?.aborted || taskManager.isCancelled(params.taskId!)) return;
              const t = taskManager.getTask(params.taskId!);
              if (!t || t.status !== 'running') return;
              pulseTick += 1;
              taskManager.recordStreamProgress(params.taskId!, pulseTick, {
                base: t.progress ?? (t.mode === 'chat' ? 22 : 34),
                ceiling: t.mode === 'chat' ? 90 : run.steps.length > 0 ? 94 : 68,
                estimated: true,
              });
            }, 650)
          : null;

      let response: Awaited<ReturnType<typeof executeWithGeminiFailover>>['result'] extends infer R
        ? R
        : never;
      let usedModel = '';
      try {
        const out = await executeWithGeminiFailover(
          'assistant',
          FREE_TIER_TEXT_MODELS,
          (ai, activeModel) =>
            ai.models.generateContent({
              model: activeModel,
              contents,
              config: {
                systemInstruction,
                thinkingConfig: {
                  thinkingLevel: resolveThinkingLevelForModel(activeModel, resolvedThinking),
                },
                tools: functionDeclarations.length > 0 ? [{ functionDeclarations }] : undefined,
              },
            }),
          params.abortSignal
        );
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        response = out.result as any;
        usedModel = out.model;
      } finally {
        if (pulseTimer) clearInterval(pulseTimer);
      }

      ensureNotAborted();

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const typedResp = response as any;
      lastUsage = extractAndRecordUsage(typedResp, usedModel, 'assistant');

      const candidateContent = typedResp.candidates?.[0]?.content;
      const calls: Array<{ name?: string; args?: Record<string, unknown> }> = typedResp.functionCalls ?? [];

      if (!calls || calls.length === 0) {
        finalText = (typedResp.text ?? '').trim();
        if (params.taskId) {
          const t = taskManager.getTask(params.taskId);
          if (t?.mode === 'task') {
            if (iter > 0) {
              taskManager.upsertSubStep(params.taskId, {
                id: `synth_${iter}`,
                label: 'Consolidating agent results & preparing response',
                status: 'completed',
                weight: 1.4,
                agentRole: 'main',
                agentName: 'Ryuichi',
              });
            }
            taskManager.advanceStep(params.taskId, 'plan', 'finalize', {
              stage: 'Preparing the final result',
              progressCap: 96,
            });
          }
        }
        break;
      }

      // If this started in compact Chat Mode, seamlessly promote to Detailed Task Mode now that real tools run!
      if (params.taskId) {
        const currentTask = taskManager.getTask(params.taskId);
        if (currentTask?.mode === 'chat') {
          taskManager.promoteToTaskMode(params.taskId, 'Coordinating specialized AI agents', [
            {
              id: 'understand',
              label: 'Analyzing your request',
              status: 'completed',
              weight: 1,
              agentRole: 'main',
              agentName: 'Ryuichi',
            },
            {
              id: 'plan',
              label: 'Selecting specialized AI agents & tools',
              status: 'completed',
              weight: 1,
              agentRole: 'main',
              agentName: 'Ryuichi',
            },
            {
              id: 'finalize',
              label: 'Preparing the final result',
              status: 'pending',
              weight: 1,
              agentRole: 'main',
              agentName: 'Ryuichi',
            },
          ]);
        } else {
          if (iter === 0) {
            taskManager.advanceStep(params.taskId, 'plan', undefined, {
              stage: `Delegating ${calls.length} task${calls.length > 1 ? 's' : ''}`,
              progressCap: 50,
            });
          } else {
            taskManager.upsertSubStep(params.taskId, {
              id: `synth_${iter}`,
              label: 'Coordinating next actions',
              status: 'completed',
              weight: 1,
              agentRole: 'main',
              agentName: 'Ryuichi',
            });
          }
        }
      }

      // Preserve exact model turn (including thoughtSignature parts) before appending function responses
      if (candidateContent) {
        contents.push(candidateContent as Record<string, unknown>);
      }

      // Pre-register all tool steps so concurrent calls appear actively in parallel in the live timeline
      const plannedCalls = calls.map((call, callIdx) => {
        const toolName = call.name || '';
        const toolArgs = (call.args && typeof call.args === 'object' ? call.args : {}) as Record<
          string,
          unknown
        >;
        const toolDef = getRegisteredToolByName(toolName);
        const assignedAi = (toolDef?.assignedAi || 'main') as AiAgentRole;
        const stepId = `stp_${Date.now().toString(36)}_${callIdx}_${crypto.randomBytes(2).toString('hex')}`;
        const label = formatToolStepLabel(toolName, assignedAi, toolArgs);

        const step: OrchestrationStep = {
          id: stepId,
          title: `${assignedAi.toUpperCase()} AI → ${toolName}`,
          assignedAi,
          toolName,
          status: 'In Progress',
          projectId: (typeof toolArgs.projectId === 'string' && toolArgs.projectId) || params.projectId,
          inputSummary: JSON.stringify(toolArgs).slice(0, 220),
          startedAt: new Date().toISOString(),
        };

        return { call, toolName, toolArgs, assignedAi, stepId, label, step };
      });

      run.steps = [...run.steps, ...plannedCalls.map((c) => c.step)];
      run.updatedAt = new Date().toISOString();
      upsertOrchestrationRun({ ...run });

      if (params.taskId) {
        for (const planned of plannedCalls) {
          taskManager.upsertSubStep(params.taskId, {
            id: planned.stepId,
            label: planned.label,
            status: 'active',
            weight: 2.5,
            agentRole: planned.assignedAi,
            agentName: AGENT_DISPLAY_NAMES[planned.assignedAi] || 'Studio AI',
            toolName: planned.toolName,
          });
        }
      }

      const executePlannedCall = async (planned: (typeof plannedCalls)[number]) => {
        ensureNotAborted();
        const execResult = await executeRegisteredTool(planned.toolName, planned.toolArgs, toolCtx);

        let stepStatus: OrchestrationRunStatus = execResult.ok ? 'Completed' : 'Failed';
        if (execResult.approvalRequired) {
          stepStatus = 'Awaiting Review';
          if (execResult.approvalRequest) {
            approvalsCreated.push(execResult.approvalRequest);
          }
        }

        if (execResult.ok && planned.toolName === 'searchReferences') {
          const foundRefs = (execResult.data?.references as Array<Record<string, unknown>> | undefined) ?? [];
          for (const rf of foundRefs.slice(0, 6)) {
            const id = typeof rf.id === 'string' ? rf.id : '';
            const title = typeof rf.title === 'string' ? rf.title : '';
            if (!id || !title) continue;
            if (!collectedRefCards.has(id)) {
              collectedRefCards.set(id, {
                id,
                title,
                category: typeof rf.category === 'string' ? rf.category : 'Research Documents',
                folderLabel: typeof rf.folderLabel === 'string' ? rf.folderLabel : undefined,
                snippet: typeof rf.snippet === 'string' ? rf.snippet : undefined,
                projectId: typeof rf.projectId === 'string' ? rf.projectId : undefined,
                relation: 'found',
              });
            }
          }
        } else if (execResult.ok && planned.toolName === 'useReferenceInChat') {
          const rf = execResult.data?.reference as Record<string, unknown> | undefined;
          const id = rf && typeof rf.id === 'string' ? rf.id : '';
          const title = rf && typeof rf.title === 'string' ? rf.title : '';
          if (id && title) {
            collectedRefCards.set(id, {
              id,
              title,
              category: typeof rf?.category === 'string' ? rf.category : 'Research Documents',
              folderLabel: typeof rf?.folderLabel === 'string' ? rf.folderLabel : undefined,
              snippet: typeof rf?.snippet === 'string' ? rf.snippet : undefined,
              projectId: typeof rf?.projectId === 'string' ? rf.projectId : undefined,
              relation: 'used',
            });
          }
        }

        const artifact: StudioTaskArtifact | undefined =
          execResult.ok && (execResult.targetId || execResult.targetModule)
            ? {
                id: `${planned.toolName}_${execResult.targetId || planned.stepId}`,
                label:
                  typeof planned.toolArgs.title === 'string' && planned.toolArgs.title.trim()
                    ? planned.toolArgs.title.trim()
                    : planned.label,
                kind: inferArtifactKind(planned.toolName, execResult.targetModule),
                module: execResult.targetModule,
                targetId: execResult.targetId,
              }
            : undefined;

        run.steps = run.steps.map((s) =>
          s.id === planned.stepId
            ? {
                ...s,
                status: stepStatus,
                targetId: execResult.targetId ?? s.targetId,
                projectId: execResult.projectId ?? s.projectId,
                resultSummary: execResult.summary,
                error: execResult.error,
                completedAt: new Date().toISOString(),
              }
            : s
        );
        run.updatedAt = new Date().toISOString();
        upsertOrchestrationRun({ ...run });

        if (params.taskId) {
          taskManager.upsertSubStep(
            params.taskId,
            {
              id: planned.stepId,
              label: planned.label,
              status: execResult.ok ? 'completed' : 'failed',
              weight: 2.5,
              agentRole: planned.assignedAi,
              agentName: AGENT_DISPLAY_NAMES[planned.assignedAi] || 'Studio AI',
              toolName: planned.toolName,
              detail: execResult.error || execResult.summary,
              artifact,
            },
            { artifact }
          );
        }

        return {
          functionResponse: {
            name: planned.toolName,
            response: {
              ok: execResult.ok,
              summary: execResult.summary,
              approvalRequired: Boolean(execResult.approvalRequired),
              approvalId: execResult.approvalRequest?.id,
              error: execResult.error,
              data: execResult.data ?? {},
            },
          },
        };
      };

      // Execute independent batch calls concurrently (Promise.all) when multiple tools are invoked together
      const responseParts: Array<Record<string, unknown>> =
        plannedCalls.length > 1
          ? await Promise.all(plannedCalls.map((p) => executePlannedCall(p)))
          : [await executePlannedCall(plannedCalls[0])];

      contents.push({
        role: 'user',
        parts: responseParts,
      });
    }

    ensureNotAborted();

    if (!finalText) {
      finalText =
        run.steps.length > 0
          ? run.steps
              .map((s) => `• **${s.title}** (${s.status}): ${s.resultSummary || s.error || ''}`)
              .join('\n')
          : 'Task processing finished with no text response.';
    }

    const hasPendingApproval = run.steps.some((s) => s.status === 'Awaiting Review');
    const allFailed = run.steps.length > 0 && run.steps.every((s) => s.status === 'Failed');
    run.status = hasPendingApproval ? 'Awaiting Review' : allFailed ? 'Failed' : 'Completed';
    run.finalReport = finalText.slice(0, 1500);
    run.updatedAt = new Date().toISOString();
    run.completedAt = hasPendingApproval ? undefined : new Date().toISOString();
    upsertOrchestrationRun({ ...run });

    return {
      text: finalText,
      usage: lastUsage,
      run,
      approvalsCreated,
      referenceCards: Array.from(collectedRefCards.values()),
    };
  } catch (err) {
    const cancelled = isAbortError(err) || params.abortSignal?.aborted;
    const nowDone = new Date().toISOString();
    run.status = cancelled ? 'Cancelled' : 'Failed';
    run.error = cancelled ? 'Cancelled by user.' : (err as Error).message || 'Main orchestrator failed.';
    run.steps = run.steps.map((s) =>
      s.status === 'In Progress'
        ? { ...s, status: cancelled ? 'Cancelled' : 'Failed', completedAt: nowDone }
        : s
    );
    run.updatedAt = nowDone;
    run.completedAt = nowDone;
    upsertOrchestrationRun({ ...run });
    throw err;
  }
}

/**
 * Resolves a pending CEO ApprovalRequest (approve -> execute approved action cleanly, reject -> mark cancelled/rejected).
 */
export async function resolveApprovalDecision(params: {
  approvalId: string;
  decision: 'approved' | 'rejected';
  decisionNote?: string;
}): Promise<{
  ok: boolean;
  approval?: ApprovalRequest;
  resultSummary?: string;
  createdItem?: ReferenceItem;
  error?: string;
}> {
  const store = readStudioStore();
  const target = (store.approvalRequests ?? []).find((a) => a.id === params.approvalId);
  if (!target) {
    return { ok: false, error: 'Approval request not found.' };
  }
  if (target.status !== 'pending') {
    return { ok: false, error: `Approval request was already ${target.status}.` };
  }

  const nowIso = new Date().toISOString();
  let execSummary =
    params.decision === 'rejected'
      ? 'Rejected by CEO — no changes applied.'
      : 'Approved by CEO.';
  let createdEntityId = target.createdEntityId;
  let createdItem: ReferenceItem | undefined;

  if (params.decision === 'approved') {
    // Execute the pre-registered approved payload safely
    const action = target.toolName;
    const p = target.payload || {};

    if (action === 'proposeCreateReference' || target.actionType === 'create_reference') {
      const outcome = createTextReferenceItem({
        title: typeof p.title === 'string' ? p.title : '',
        content: typeof p.content === 'string' ? p.content : '',
        description: typeof p.description === 'string' ? p.description : undefined,
        category: typeof p.category === 'string' ? p.category : undefined,
        folderLabel: typeof p.folderLabel === 'string' ? p.folderLabel : undefined,
        tags: Array.isArray(p.tags)
          ? p.tags.filter((t): t is string => typeof t === 'string')
          : typeof p.tags === 'string'
          ? p.tags
          : undefined,
        projectId: typeof p.projectId === 'string' ? p.projectId : undefined,
        creator: typeof p.creator === 'string' ? p.creator : 'Ryuichi',
        selectedForAi: p.selectedForAi !== false,
        existingReferences: store.references,
      });

      if (!outcome.ok) {
        return {
          ok: false,
          error: outcome.error || 'Failed to save reference into Reference Library.',
        };
      }

      createdItem = outcome.item;
      createdEntityId = outcome.item.id;
      commitStoreUpdate((curr) => ({
        ...curr,
        references: [outcome.item, ...curr.references],
        notifications: shouldEmitStudioNotification(curr, 'fileUploads')
          ? [
              {
                id: `notif_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
                title: `Reference saved by Ryuichi: ${outcome.item.title}`,
                detail: outcome.item.folderLabel || outcome.item.category,
                section: 'references',
                createdAt: nowIso,
                read: false,
              },
              ...curr.notifications.slice(0, 14),
            ]
          : curr.notifications,
      }));
      execSummary = 'Reference successfully added to your Library.';
    } else if (action === 'archiveAssetToTrash' || target.actionType === 'archive') {
      commitStoreUpdate((curr) => ({
        ...curr,
        projects:
          target.targetEntityType === 'project'
            ? curr.projects.map((x) =>
                x.id === target.targetEntityId ? { ...x, archivedAt: nowIso, status: 'Archived' } : x
              )
            : curr.projects,
        scripts:
          target.targetEntityType === 'script'
            ? curr.scripts.map((x) => (x.id === target.targetEntityId ? { ...x, archivedAt: nowIso } : x))
            : curr.scripts,
        references:
          target.targetEntityType === 'reference'
            ? curr.references.map((x) => (x.id === target.targetEntityId ? { ...x, archivedAt: nowIso } : x))
            : curr.references,
        thumbnailConcepts:
          target.targetEntityType === 'thumbnail'
            ? curr.thumbnailConcepts.map((x) =>
                x.id === target.targetEntityId ? { ...x, archivedAt: nowIso } : x
              )
            : curr.thumbnailConcepts,
        notes:
          target.targetEntityType === 'note'
            ? curr.notes.map((x) => (x.id === target.targetEntityId ? { ...x, archivedAt: nowIso } : x))
            : curr.notes,
      }));
      execSummary = `Moved ${target.targetEntityType} [${target.targetEntityId}] to Archive/Trash (reversible).`;
    } else if (action === 'requestPermanentDelete' || target.actionType === 'delete') {
      commitStoreUpdate((curr) => ({
        ...curr,
        projects:
          target.targetEntityType === 'project'
            ? curr.projects.filter((x) => x.id !== target.targetEntityId)
            : curr.projects,
        scripts:
          target.targetEntityType === 'script'
            ? curr.scripts.filter((x) => x.id !== target.targetEntityId)
            : curr.scripts,
        references:
          target.targetEntityType === 'reference'
            ? curr.references.filter((x) => x.id !== target.targetEntityId)
            : curr.references,
        thumbnailConcepts:
          target.targetEntityType === 'thumbnail'
            ? curr.thumbnailConcepts.filter((x) => x.id !== target.targetEntityId)
            : curr.thumbnailConcepts,
        storyboardScenes:
          target.targetEntityType === 'storyboard'
            ? curr.storyboardScenes.filter((x) => x.id !== target.targetEntityId)
            : curr.storyboardScenes,
        notes:
          target.targetEntityType === 'note'
            ? curr.notes.filter((x) => x.id !== target.targetEntityId)
            : curr.notes,
        conversations:
          target.targetEntityType === 'conversation'
            ? curr.conversations.filter((x) => x.id !== target.targetEntityId)
            : curr.conversations,
      }));
      execSummary = `Deleted ${target.targetEntityType} [${target.targetEntityId}] after CEO confirmation.`;
    } else if (target.actionType === 'overwrite' && target.targetEntityType === 'script') {
      const nextContent = typeof p.newContent === 'string' ? p.newContent : '';
      const nextTitle = typeof p.newTitle === 'string' ? p.newTitle : undefined;
      if (nextContent) {
        commitStoreUpdate((curr) => {
          const existing = curr.scripts.find((s) => s.id === target.targetEntityId);
          if (!existing) return curr;
          const nextVerNum =
            curr.scriptVersions.filter((v) => v.scriptId === existing.id).length + 1;
          const verId = `ver_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
          return {
            ...curr,
            scripts: curr.scripts.map((s) =>
              s.id === existing.id
                ? {
                    ...s,
                    title: nextTitle || s.title,
                    content: nextContent,
                    currentVersionId: verId,
                    updatedAt: nowIso,
                  }
                : s
            ),
            scriptVersions: [
              {
                id: verId,
                scriptId: existing.id,
                versionNumber: nextVerNum,
                label: 'CEO-Approved AI Update',
                content: nextContent,
                summary: target.summary,
                createdAt: nowIso,
              },
              ...curr.scriptVersions,
            ],
          };
        });
        execSummary = `Updated script [${target.targetEntityId}] with a preserved version snapshot.`;
      }
    }
  } else if (target.actionType === 'create_reference') {
    execSummary = 'Save cancelled — no reference was created.';
  }

  const decidedApproval: ApprovalRequest = {
    ...target,
    targetEntityId: createdEntityId || target.targetEntityId,
    createdEntityId,
    status: params.decision,
    decidedAt: nowIso,
    decisionNote: params.decisionNote,
  };

  commitStoreUpdate((curr) => ({
    ...curr,
    approvalRequests: (curr.approvalRequests ?? []).map((a) =>
      a.id === decidedApproval.id ? decidedApproval : a
    ),
    orchestrationRuns: (curr.orchestrationRuns ?? []).map((r) =>
      r.id === target.runId
        ? {
            ...r,
            status: params.decision === 'approved' ? 'Completed' : 'Cancelled',
            steps: r.steps.map((s) =>
              s.status === 'Awaiting Review'
                ? {
                    ...s,
                    status: params.decision === 'approved' ? 'Completed' : 'Cancelled',
                    targetId: createdEntityId || s.targetId,
                    resultSummary: execSummary,
                    completedAt: nowIso,
                  }
                : s
            ),
            updatedAt: nowIso,
            completedAt: nowIso,
          }
        : r
    ),
    auditLogs: appendAuditLog(curr, {
      actorAi: 'ceo',
      action: `approval_${params.decision}`,
      toolName: target.toolName,
      entityType: target.targetEntityType,
      entityId: createdEntityId || target.targetEntityId,
      projectId: target.projectId,
      summary: execSummary,
      status: params.decision,
      reversible: target.actionType !== 'delete',
      metadata: { approvalId: target.id, note: params.decisionNote },
    }),
  }));

  return { ok: true, approval: decidedApproval, createdItem, resultSummary: execSummary };
}
