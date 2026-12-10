import { ThinkingLevel, Type } from '@google/genai';
import type { RyuichiProcessingMode, TaskComplexityLevel } from '../src/types/studio.ts';
import {
  executeWithGeminiFailover,
  isAbortError,
  resolveThinkingLevelForModel,
} from './aiService.ts';

export interface IntentMessageTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface IntentClassificationInput {
  prompt: string;
  history?: IntentMessageTurn[];
  selectedReferenceCount?: number;
  messageReferenceCount?: number;
  hasAttachment?: boolean;
  hasLinkedProject?: boolean;
  enableSearchGrounding?: boolean;
  abortSignal?: AbortSignal;
}

export interface IntentClassificationResult {
  mode: RyuichiProcessingMode;
  complexity?: TaskComplexityLevel;
  confidence: 'high' | 'medium' | 'low';
  reason: string;
  needsTools: boolean;
  needsProjectIntel: boolean;
  needsWebGrounding: boolean;
  thinkingDepth: 'LOW' | 'HIGH' | 'XHIGH';
  historyWindow: number;
  maxRefCharsPerDoc: number;
  judgedBy?: 'ai' | 'fast-path' | 'fallback';
  cacheHit: boolean;
}

// Fast-first free-tier model order for near-instant intent judgment
const ROUTER_TEXT_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
  'gemini-3.1-flash-lite',
] as const;

const ROUTER_TIMEOUT_MS = 4500;

// Lightweight LRU cache so repeated/identical intent checks take ~0ms
const MAX_CACHE_ENTRIES = 64;
const classificationCache = new Map<string, Omit<IntentClassificationResult, 'cacheHit'>>();

// Unambiguous pure greetings / acknowledgements / tiny chat reactions (0ms fast-path)
const CASUAL_ONLY_RE =
  /^(hi|hello|hey|yo|sup|kumusta|kamusta|good\s+(morning|afternoon|evening|night)|thanks?|thank\s+you|salamat|ty|ok(ay)?|got\s+it|makes\s+sense|nice|cool|awesome|great|sure|alright|noted|lol|haha|bye|see\s+you|yep|yeah|yes|no|nope|oo|hindi|sige)[\s!.,?]*$/i;

const SHORT_FOLLOWUP_RE =
  /^(why\??|how\??|really\??|what\s+do\s+you\s+mean\??|meaning\??|in\s+taglish\??|in\s+english\??|shorter\??|simpler\??|paano\s+yun\??|bakit\s+ganun\??)$/i;

// Heuristic safety-net patterns (used when AI judge is unavailable/times out, and for cache context)
const WORKSPACE_TOOL_ACTION_RE =
  /\b((generate|create|make|render|refine|critique)\s+(a\s+|an\s+|the\s+|my\s+|new\s+)?(thumbnail|storyboard|frame|scene\s+image|script\s+in\s+script\s+lab|project|reference|note)|save\s+(this|that|it|the\s+above|our\s+notes?)?\s*(as\s+a\s+|to\s+(my\s+)?)?(reference|note|script|project)|add\s+(this|that|it)?\s*to\s+(my\s+)?(reference\s+library|project|script\s+lab)|search\s+(my\s+)?(references?|reference\s+library|assets?|files?|projects?)|find\s+duplicates?|archive\s+(the\s+|this\s+|my\s+)?(asset|file|reference|script|project)|delete\s+(the\s+|this\s+|my\s+)?(asset|file|reference|script|project)|rename\s+(the\s+|this\s+|my\s+)?(asset|file|reference|script)|organize\s+(my\s+)?(project|assets?|files?)|analyze\s+(my\s+)?youtube\s+(channel|video|analytics|retention)|check\s+(my\s+)?youtube\s+(stats|analytics|channel)|use\s+my\s+.+\s+reference|update\s+(my\s+|the\s+)?(saved\s+)?script|restore\s+(script\s+)?version)\b/i;

const COMPLEX_TASK_RE =
  /\b(implement\s+(the\s+|this\s+|a\s+|complete|full|all)?|build\s+(a\s+|the\s+|complete|full)|debug\s+(and\s+fix)?|refactor|migrate|architect|multi-?file|end-?to-?end|complete\s+implementation\s+plan|full\s+implementation\s+plan|comprehensive\s+(audit|analysis|report|plan|review|research)|inspect\s+(this|the|my)\s+(project|codebase|architecture|app|implementation)|identify\s+(its\s+|all\s+)?(architectural\s+problems?|bugs?|vulnerabilities|bottlenecks)|write\s+a\s+(full|complete|detailed|long-?form)\s+(script|video\s+essay|spec|report|document|proposal)|and\s+test\s+the\s+(app|application|build|code|system)|production-?grade|security\s+(audit|review|hardening)|system\s+design)\b/i;

const BROAD_WORK_TASK_RE =
  /\b(make|create|write|draft|build|generate|produce|prepare|plan|outline|design|compose|develop|research|analyze|analyse|audit|inspect|review|critique|compare|synthesi[sz]e|summarize|summarise|translate|rewrite|rephrase|paraphrase|proofread|polish|edit|fix|debug|refactor|organize|extract|convert|format|tighten|improve|condense|storyboard|thumbnail|script|iskrip|gumawa|gawan|gawin|isulat|sulat|magsulat|magdraft|planuhin|magplano|balangkas|suriin|pag-aralan|ikumpara|ibuod|isalin|ayusin|baguhin|i-edit|tulungan\s+mo\s+(akong?|kami)\s+(gumawa|magsulat|magplano|mag-edit|ayusin)|bigyan\s+mo\s+ako\s+ng)\b/i;

const DISCUSSION_FRAMING_RE =
  /\b(let'?s\s+(discuss|talk|chat|think\s+about)|just\s+(asking|curious|wondering|checking|chatting|thinking)|before\s+we\s+(build|start|do|implement|write)|want\s+to\s+discuss|what\s+do\s+you\s+think|your\s+(opinion|thoughts|take)|which\s+one\s+do\s+you\s+(prefer|recommend|think)|do\s+you\s+think|is\s+it\s+worth|should\s+i\s+consider|pros\s+and\s+cons\s+briefly|talk\s+it\s+through)\b/i;

const SIMPLE_QUESTION_RE =
  /^(why|what|who|when|where|how|can\s+you\s+explain|explain|define|what'?s|bakit|ano|paano|sino|kailan|saan)\b/i;

const EXECUTION_FOLLOWUP_RE =
  /^(do\s+it|go\s+ahead(\s+and\s+(do|implement|write|create|build|apply|generate)\s+.*)?|yes,?\s*(please\s+)?(implement|build|create|write|generate|apply|proceed|start|make)|proceed(\s+with\s+.*)?|apply\s+(that|this|those|step\s+\d+|the\s+changes?)|start\s+(implementing|building|writing|making|step\s+\d+)|now\s+(implement|write|create|generate|build|apply|make|do)\b|sige\s+(gawin|gawa|ituloy)|gawin\s+mo(\s+na)?)/i;

const PRIOR_ASSISTANT_PROPOSED_TASK_RE =
  /\b(would\s+you\s+like\s+me\s+to\s+(implement|create|write|generate|build|apply|save|draft|make)|implementation\s+plan|step\s+1|option\s+[12a]|confirm|shall\s+i\s+(proceed|start|create|write|generate|make)|gusto\s+mo\s+bang\s+(gawin|gumawa|isulat))\b/i;

const REFERENCE_WORK_RE =
  /\b(reference|document|file|pdf|image|screenshot|attachment|attached|uploaded|transcript|above|this\s+doc|these\s+files?|summari[sz]e|analy[sz]e|extract|compare|based\s+on|using\s+the|according\s+to|cite|quote|review|check|read|what\s+does\s+(it|this|the\s+(file|doc|reference|pdf|image))\s+say)\b/i;

const LIVE_WEB_INFO_RE =
  /\b(latest|recent|today|current(ly)?|news|2025|2026|2027|right\s+now|trending|price\s+of|release\s+date|update\s+on|search\s+(the\s+)?web|look\s+up\s+online|verify\s+online|live\s+stats?|weather|who\s+won)\b/i;

function computeCacheKey(input: IntentClassificationInput): string {
  const lastAssistant = [...(input.history || [])]
    .reverse()
    .find((m) => m.role === 'assistant');
  const lastAssistantHint = lastAssistant
    ? lastAssistant.content.trim().slice(-140).toLowerCase()
    : '';
  return [
    input.prompt.trim().toLowerCase().slice(0, 260),
    lastAssistantHint,
    input.selectedReferenceCount ? Math.min(input.selectedReferenceCount, 9) : 0,
    input.messageReferenceCount ? Math.min(input.messageReferenceCount, 9) : 0,
    input.hasAttachment ? 1 : 0,
    input.hasLinkedProject ? 1 : 0,
    input.enableSearchGrounding ? 1 : 0,
  ].join('|');
}

function saveCache(key: string, value: Omit<IntentClassificationResult, 'cacheHit'>): void {
  if (classificationCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = classificationCache.keys().next().value;
    if (oldestKey !== undefined) {
      classificationCache.delete(oldestKey);
    }
  }
  classificationCache.set(key, value);
}

function deriveResourceAllocation(params: {
  mode: RyuichiProcessingMode;
  complexity?: TaskComplexityLevel;
  needsTools: boolean;
  needsProjectIntel: boolean;
  needsWebGrounding: boolean;
  thinkingDepth: 'LOW' | 'HIGH' | 'XHIGH';
  reason: string;
  confidence: 'high' | 'medium' | 'low';
  judgedBy: 'ai' | 'fast-path' | 'fallback';
}): Omit<IntentClassificationResult, 'cacheHit'> {
  if (params.mode === 'fast') {
    return {
      mode: 'fast',
      confidence: params.confidence,
      reason: params.reason,
      needsTools: false,
      needsProjectIntel: false,
      needsWebGrounding: params.needsWebGrounding,
      thinkingDepth: 'LOW',
      historyWindow: 8,
      maxRefCharsPerDoc: 3200,
      judgedBy: params.judgedBy,
    };
  }

  const complexity: TaskComplexityLevel = params.complexity || 'moderate';
  const historyWindow = complexity === 'complex' ? 14 : complexity === 'moderate' ? 12 : 10;
  const maxRefCharsPerDoc =
    complexity === 'complex' ? 8500 : complexity === 'moderate' ? 6000 : 4500;
  const thinkingDepth =
    params.thinkingDepth === 'XHIGH' && complexity === 'complex'
      ? 'XHIGH'
      : complexity === 'simple' && params.thinkingDepth === 'LOW'
      ? 'LOW'
      : 'HIGH';

  return {
    mode: 'task',
    complexity,
    confidence: params.confidence,
    reason: params.reason,
    needsTools: params.needsTools,
    needsProjectIntel: params.needsProjectIntel,
    needsWebGrounding: params.needsWebGrounding,
    thinkingDepth,
    historyWindow,
    maxRefCharsPerDoc,
    judgedBy: params.judgedBy,
  };
}

/**
 * Deterministic fallback classifier when Gemini judge is unavailable or times out.
 * Also handles instant fast-path checks for empty / pure-greeting turns.
 */
export function classifyRyuichiIntent(
  input: IntentClassificationInput
): IntentClassificationResult {
  const prompt = String(input.prompt || '').trim();
  const refCount = Math.max(0, Number(input.selectedReferenceCount || 0));
  const msgRefCount = Math.max(0, Number(input.messageReferenceCount || 0));
  const hasAttachment = Boolean(input.hasAttachment);
  const hasLinkedProject = Boolean(input.hasLinkedProject);
  const allowWeb = Boolean(input.enableSearchGrounding);
  const needsWebGrounding = allowWeb && LIVE_WEB_INFO_RE.test(prompt);

  const wordCount = prompt ? prompt.split(/\s+/).length : 0;
  const hasMultiStepStructure =
    /\n\s*(?:[-*]|\d+[.)])\s+/.test(prompt) ||
    /\b(first|second|third|then|after\s+that|finally|and\s+also|as\s+well\s+as|una|pangalawa|tapos)\b/i.test(
      prompt
    );
  const hasCodeFence = /```/.test(prompt);

  const lastAssistant = [...(input.history || [])]
    .reverse()
    .find((m) => m.role === 'assistant');
  const priorProposedTask = Boolean(
    lastAssistant && PRIOR_ASSISTANT_PROPOSED_TASK_RE.test(lastAssistant.content.slice(-600))
  );

  // Instant fast-path 1: empty or pure greeting / acknowledgement
  if (!hasAttachment && msgRefCount === 0 && (CASUAL_ONLY_RE.test(prompt) || wordCount === 0)) {
    return {
      ...deriveResourceAllocation({
        mode: 'fast',
        needsTools: false,
        needsProjectIntel: false,
        needsWebGrounding: false,
        thinkingDepth: 'LOW',
        reason: 'Casual greeting or acknowledgement',
        confidence: 'high',
        judgedBy: 'fast-path',
      }),
      cacheHit: false,
    };
  }

  // Instant fast-path 2: ultra-short conversational clarification
  if (!hasAttachment && msgRefCount === 0 && wordCount <= 5 && SHORT_FOLLOWUP_RE.test(prompt)) {
    return {
      ...deriveResourceAllocation({
        mode: 'fast',
        needsTools: false,
        needsProjectIntel: false,
        needsWebGrounding: false,
        thinkingDepth: 'LOW',
        reason: 'Short conversational clarification follow-up',
        confidence: 'high',
        judgedBy: 'fast-path',
      }),
      cacheHit: false,
    };
  }

  // Fallback 1: Explicit workspace tool operations -> Work Mode with orchestrator tools
  if (WORKSPACE_TOOL_ACTION_RE.test(prompt)) {
    const isComplex = COMPLEX_TASK_RE.test(prompt) || hasMultiStepStructure || wordCount > 45;
    return {
      ...deriveResourceAllocation({
        mode: 'task',
        complexity: isComplex ? 'complex' : 'moderate',
        needsTools: true,
        needsProjectIntel: hasLinkedProject,
        needsWebGrounding,
        thinkingDepth: 'HIGH',
        reason: 'Workspace tool or studio asset task requested',
        confidence: 'high',
        judgedBy: 'fallback',
      }),
      cacheHit: false,
    };
  }

  // Fallback 2: Execution follow-up confirming prior proposed task -> Work Mode
  if (priorProposedTask && EXECUTION_FOLLOWUP_RE.test(prompt)) {
    const mentionsTool = /\b(thumbnail|storyboard|script|reference|youtube|file|project|note)\b/i.test(
      `${prompt} ${lastAssistant?.content.slice(-300) || ''}`
    );
    return {
      ...deriveResourceAllocation({
        mode: 'task',
        complexity: 'moderate',
        needsTools: mentionsTool,
        needsProjectIntel: hasLinkedProject,
        needsWebGrounding,
        thinkingDepth: 'HIGH',
        reason: 'Execution follow-up confirming prior proposed task',
        confidence: 'high',
        judgedBy: 'fallback',
      }),
      cacheHit: false,
    };
  }

  // Fallback 3: Attached file or message-scoped reference -> Work Mode
  if (hasAttachment || msgRefCount > 0) {
    const isMultiDoc = refCount >= 2 || (hasAttachment && refCount >= 1);
    const isComplex = isMultiDoc || COMPLEX_TASK_RE.test(prompt) || hasMultiStepStructure;
    return {
      ...deriveResourceAllocation({
        mode: 'task',
        complexity: isComplex ? 'complex' : 'moderate',
        needsTools: false,
        needsProjectIntel: hasLinkedProject,
        needsWebGrounding,
        thinkingDepth: 'HIGH',
        reason: hasAttachment
          ? 'Attached file analysis/processing task'
          : 'Message-scoped reference work request',
        confidence: 'high',
        judgedBy: 'fallback',
      }),
      cacheHit: false,
    };
  }

  // Fallback 4: Complex multi-step tasks
  if (COMPLEX_TASK_RE.test(prompt)) {
    const mentionsWorkspace = /\b(script\s+lab|thumbnail|storyboard|reference\s+library|youtube\s+analytics|my\s+project|my\s+files)\b/i.test(
      prompt
    );
    return {
      ...deriveResourceAllocation({
        mode: 'task',
        complexity: 'complex',
        needsTools: mentionsWorkspace,
        needsProjectIntel: hasLinkedProject,
        needsWebGrounding,
        thinkingDepth: wordCount > 75 ? 'XHIGH' : 'HIGH',
        reason: 'Complex multi-step work request',
        confidence: 'high',
        judgedBy: 'fallback',
      }),
      cacheHit: false,
    };
  }

  // Fallback 5: General English / Tagalog / Taglish work & task verbs ("make a...", "gumawa ng...", etc.)
  if (BROAD_WORK_TASK_RE.test(prompt) || (hasCodeFence && wordCount >= 15)) {
    const mentionsWorkspaceEntity =
      /\b(script\s+lab|thumbnail|storyboard|reference\s+library|youtube\s+(channel|video|analytics|stats)|my\s+project|my\s+references?|save\s+to)\b/i.test(
        prompt
      );
    const isComplex = (hasMultiStepStructure && wordCount >= 40) || refCount >= 3 || wordCount >= 65;
    return {
      ...deriveResourceAllocation({
        mode: 'task',
        complexity: isComplex ? 'complex' : 'moderate',
        needsTools: mentionsWorkspaceEntity,
        needsProjectIntel: hasLinkedProject,
        needsWebGrounding,
        thinkingDepth: 'HIGH',
        reason: 'Actionable creation, writing, planning, or analysis task requested',
        confidence: 'high',
        judgedBy: 'fallback',
      }),
      cacheHit: false,
    };
  }

  // Fallback 6: Pinned conversation references actively queried
  if (refCount > 0 && REFERENCE_WORK_RE.test(prompt)) {
    const isMulti = refCount >= 2 || hasMultiStepStructure;
    return {
      ...deriveResourceAllocation({
        mode: 'task',
        complexity: isMulti ? 'moderate' : 'simple',
        needsTools: false,
        needsProjectIntel: hasLinkedProject,
        needsWebGrounding,
        thinkingDepth: isMulti ? 'HIGH' : 'LOW',
        reason: 'Task targeting attached conversation reference(s)',
        confidence: 'medium',
        judgedBy: 'fallback',
      }),
      cacheHit: false,
    };
  }

  // Fallback 7: Discussion framing (when no creation/work verb was triggered) -> Fast Mode
  if (DISCUSSION_FRAMING_RE.test(prompt)) {
    return {
      ...deriveResourceAllocation({
        mode: 'fast',
        needsTools: false,
        needsProjectIntel: false,
        needsWebGrounding,
        thinkingDepth: 'LOW',
        reason: 'Conversational discussion or opinion check',
        confidence: 'high',
        judgedBy: 'fallback',
      }),
      cacheHit: false,
    };
  }

  // Fallback 8: Pure informational question (only when no task/work verb matched above)
  if (SIMPLE_QUESTION_RE.test(prompt) && wordCount <= 35 && !hasMultiStepStructure) {
    return {
      ...deriveResourceAllocation({
        mode: 'fast',
        needsTools: false,
        needsProjectIntel: false,
        needsWebGrounding,
        thinkingDepth: 'LOW',
        reason: 'Direct conversational question or explanation',
        confidence: 'high',
        judgedBy: 'fallback',
      }),
      cacheHit: false,
    };
  }

  // Fallback 9: Multi-step long prompt -> Work Mode
  if (hasMultiStepStructure && wordCount >= 35) {
    return {
      ...deriveResourceAllocation({
        mode: 'task',
        complexity: 'moderate',
        needsTools: false,
        needsProjectIntel: hasLinkedProject,
        needsWebGrounding,
        thinkingDepth: 'HIGH',
        reason: 'Multi-part structured task prompt',
        confidence: 'medium',
        judgedBy: 'fallback',
      }),
      cacheHit: false,
    };
  }

  return {
    ...deriveResourceAllocation({
      mode: 'fast',
      needsTools: false,
      needsProjectIntel: false,
      needsWebGrounding,
      thinkingDepth: 'LOW',
      reason: 'General conversational message (Fast Mode)',
      confidence: wordCount <= 22 ? 'medium' : 'low',
      judgedBy: 'fallback',
    }),
    cacheHit: false,
  };
}

/**
 * Primary AI-Judged Intent Router for Ryuichi AI.
 * Uses Gemini to judge whether a user prompt belongs in Fast Mode (conversational/simple Q&A)
 * or Work Mode ('task' — making, writing, planning, analyzing, or executing studio tools),
 * with an instant fast-path for pure greetings and a resilient fallback if the router times out.
 */
export async function classifyRyuichiIntentWithAi(
  input: IntentClassificationInput
): Promise<IntentClassificationResult> {
  const prompt = String(input.prompt || '').trim();
  const cacheKey = computeCacheKey(input);
  const cached = classificationCache.get(cacheKey);
  if (cached) {
    return { ...cached, cacheHit: true };
  }

  const refCount = Math.max(0, Number(input.selectedReferenceCount || 0));
  const msgRefCount = Math.max(0, Number(input.messageReferenceCount || 0));
  const hasAttachment = Boolean(input.hasAttachment);
  const hasLinkedProject = Boolean(input.hasLinkedProject);
  const allowWeb = Boolean(input.enableSearchGrounding);
  const wordCount = prompt ? prompt.split(/\s+/).length : 0;

  // 0ms fast-path ONLY for empty prompts or unambiguous pure greetings/acknowledgements
  if (!hasAttachment && msgRefCount === 0 && (CASUAL_ONLY_RE.test(prompt) || wordCount === 0)) {
    const res = deriveResourceAllocation({
      mode: 'fast',
      needsTools: false,
      needsProjectIntel: false,
      needsWebGrounding: false,
      thinkingDepth: 'LOW',
      reason: 'Casual greeting or acknowledgement',
      confidence: 'high',
      judgedBy: 'fast-path',
    });
    saveCache(cacheKey, res);
    return { ...res, cacheHit: false };
  }

  if (!hasAttachment && msgRefCount === 0 && wordCount <= 5 && SHORT_FOLLOWUP_RE.test(prompt)) {
    const res = deriveResourceAllocation({
      mode: 'fast',
      needsTools: false,
      needsProjectIntel: false,
      needsWebGrounding: false,
      thinkingDepth: 'LOW',
      reason: 'Short conversational clarification follow-up',
      confidence: 'high',
      judgedBy: 'fast-path',
    });
    saveCache(cacheKey, res);
    return { ...res, cacheHit: false };
  }

  // Ask the AI Judge to evaluate Fast Mode vs Work Mode
  const recentHistory = (input.history || [])
    .slice(-4)
    .map((turn) => `${turn.role === 'user' ? 'User' : 'Ryuichi'}: ${turn.content.slice(0, 280)}`)
    .join('\n');

  const judgeSystemInstruction = [
    'You are the routing judge for Ryuichi AI inside CuriousPsychTy Studio (a Filipino/Taglish psychology & YouTube creative studio).',
    'Decide whether the user message should run in FAST MODE ("fast") or WORK MODE ("task").',
    '',
    'CRITICAL DISTINCTION:',
    '- "fast" (Fast Mode): ONLY for casual conversation, greetings, brief reactions, quick general Q&A ("what is X?", "why does Y happen?"), or pure casual opinion chatting where the user is NOT asking Ryuichi to produce a deliverable, perform an analysis, or run studio tasks.',
    '- "task" (Work Mode): ANY request where the user asks Ryuichi to do work, make/create/write/draft/build/generate/plan/outline/design/analyze/review/critique/summarize/translate/rewrite/edit/fix/compare/organize something, OR handle a file/reference/YouTube/studio action — in English, Filipino/Tagalog, or Taglish.',
    '  Examples of WORK MODE ("task"): "make me a script", "make a task", "gumawa ka ng script", "gawan mo ako ng hook", "help me plan my next video", "can you create an outline?", "summarize this", "generate thumbnail ideas", "check my YouTube analytics", "save this as a reference", "do it / sige gawin mo" (when confirming work).',
    '',
    'TOOL ROUTING (only relevant when mode === "task"):',
    '- Set needsTools = true if fulfilling the request should invoke Studio Workspace tools: creating/saving/updating a Script Lab script, generating/refining/critiquing a Thumbnail, creating a Storyboard, creating/inspecting a Project or Note, searching/saving/using Reference Library items, managing Workspace Assets, or analyzing YouTube Channel/Video analytics.',
    '- Set needsTools = false if the user just wants a direct written deliverable or analysis right in the chat (e.g., drafting/rewriting text in chat, translating, summarizing an attached file or already-attached reference) without creating/modifying/searching stored studio entities.',
    '- If hasAttachment is true or messageReferenceCount > 0, mode MUST be "task".',
    '- If enableSearchGrounding is false, needsWebGrounding MUST be false.',
  ].join('\n');

  const judgePrompt = [
    recentHistory ? `RECENT CONVERSATION:\n${recentHistory}\n` : '',
    `CURRENT USER MESSAGE:\n"${prompt}"`,
    '',
    `CONTEXT FLAGS: hasLinkedProject=${hasLinkedProject}, selectedReferenceCount=${refCount}, messageReferenceCount=${msgRefCount}, hasAttachment=${hasAttachment}, enableSearchGrounding=${allowWeb}`,
  ]
    .filter(Boolean)
    .join('\n');

  const timeoutController = new AbortController();
  let timedOut = false;
  const timeoutId = setTimeout(() => {
    timedOut = true;
    timeoutController.abort();
  }, ROUTER_TIMEOUT_MS);

  const onParentAbort = () => {
    timeoutController.abort();
  };
  if (input.abortSignal) {
    if (input.abortSignal.aborted) {
      clearTimeout(timeoutId);
      throw Object.assign(new Error('Task cancelled by user.'), { name: 'AbortError' });
    }
    input.abortSignal.addEventListener('abort', onParentAbort, { once: true });
  }

  try {
    const out = await executeWithGeminiFailover(
      'assistant',
      ROUTER_TEXT_MODELS,
      (ai, model) =>
        ai.models.generateContent({
          model,
          contents: judgePrompt,
          config: {
            systemInstruction: judgeSystemInstruction,
            thinkingConfig: {
              thinkingLevel: resolveThinkingLevelForModel(model, ThinkingLevel.MINIMAL),
            },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                mode: {
                  type: Type.STRING,
                  enum: ['fast', 'task'],
                  description: 'fast for casual chat/quick Q&A; task for Work Mode tasks and deliverables.',
                },
                complexity: {
                  type: Type.STRING,
                  enum: ['simple', 'moderate', 'complex'],
                  description: 'Effort level when mode is task.',
                },
                needsTools: {
                  type: Type.BOOLEAN,
                  description:
                    'True when Studio workspace tools (Script Lab, Thumbnail, Storyboard, References, Projects, Notes, YouTube Analytics) should be invoked.',
                },
                needsProjectIntel: {
                  type: Type.BOOLEAN,
                  description: 'True when linked project files/scripts should be inspected.',
                },
                needsWebGrounding: {
                  type: Type.BOOLEAN,
                  description: 'True only if up-to-date live web search facts are required.',
                },
                thinkingDepth: {
                  type: Type.STRING,
                  enum: ['LOW', 'HIGH', 'XHIGH'],
                  description: 'LOW for fast/simple, HIGH for normal work, XHIGH for deep complex planning.',
                },
                reason: {
                  type: Type.STRING,
                  description: 'Short plain-English explanation (under 15 words) for choosing this mode.',
                },
              },
              required: [
                'mode',
                'complexity',
                'needsTools',
                'needsProjectIntel',
                'needsWebGrounding',
                'thinkingDepth',
                'reason',
              ],
            },
          },
        }),
      timeoutController.signal
    );

    const rawText = (out.result.text ?? '{}').trim();
    const parsed = JSON.parse(rawText) as {
      mode?: string;
      complexity?: string;
      needsTools?: boolean;
      needsProjectIntel?: boolean;
      needsWebGrounding?: boolean;
      thinkingDepth?: string;
      reason?: string;
    };

    const rawMode: RyuichiProcessingMode = parsed.mode === 'task' ? 'task' : 'fast';
    const forceWorkByAttachment = hasAttachment || msgRefCount > 0;
    const finalMode: RyuichiProcessingMode = forceWorkByAttachment ? 'task' : rawMode;

    const finalComplexity: TaskComplexityLevel | undefined =
      finalMode === 'task'
        ? parsed.complexity === 'complex' || parsed.complexity === 'simple'
          ? parsed.complexity
          : 'moderate'
        : undefined;

    const finalDepth: 'LOW' | 'HIGH' | 'XHIGH' =
      finalMode === 'fast'
        ? 'LOW'
        : parsed.thinkingDepth === 'XHIGH' && finalComplexity === 'complex'
        ? 'XHIGH'
        : parsed.thinkingDepth === 'LOW' && finalComplexity === 'simple'
        ? 'LOW'
        : 'HIGH';

    const res = deriveResourceAllocation({
      mode: finalMode,
      complexity: finalComplexity,
      needsTools: finalMode === 'task' && Boolean(parsed.needsTools),
      needsProjectIntel: finalMode === 'task' && hasLinkedProject && Boolean(parsed.needsProjectIntel),
      needsWebGrounding: allowWeb && (Boolean(parsed.needsWebGrounding) || LIVE_WEB_INFO_RE.test(prompt)),
      thinkingDepth: finalDepth,
      reason:
        (typeof parsed.reason === 'string' && parsed.reason.trim()) ||
        (finalMode === 'task' ? 'AI judged as Work Mode task' : 'AI judged as Fast Mode chat'),
      confidence: 'high',
      judgedBy: 'ai',
    });

    saveCache(cacheKey, res);
    return { ...res, cacheHit: false };
  } catch (error) {
    if (input.abortSignal?.aborted && !timedOut && isAbortError(error)) {
      throw error;
    }
    const fallback = classifyRyuichiIntent(input);
    return fallback;
  } finally {
    clearTimeout(timeoutId);
    input.abortSignal?.removeEventListener('abort', onParentAbort);
  }
}

export function clearIntentRouterCache(): void {
  classificationCache.clear();
}
