import crypto from 'crypto';
import { GoogleGenAI, Type, type FunctionDeclaration } from '@google/genai';
import type {
  EditorAgentMode,
  EditorChatMessage,
  EditorFeedbackStep,
  EditorSessionSnapshot,
} from '../src/types/editor.ts';
import { readStudioStore } from './studioDb.ts';
import {
  appendConsoleLog,
  appendEditorChatMessage,
  buildProjectFileTree,
  createProjectFile,
  deleteProjectFile,
  getEditorCredentialStatus,
  getEditorSessionSnapshot,
  readProjectFile,
  redactSecrets,
  runProjectBuildCheck,
  searchProjectFiles,
  updateWorkingState,
  writeProjectFile,
} from './editorService.ts';

interface ToolCallEnvelope {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

const SHARED_PROJECT_CONTEXT = `Established CuriousPsychTy Studio Architecture Context (do NOT make the user repeat this):
- Stack: React 19 + TypeScript + Vite SPA frontend paired with Express + TypeScript backend (server.ts) running on port 3000.
- Visual Identity: Pure black monochrome (#050505 / #000000 backgrounds, #0B0B0E dark charcoal cards, white typography, subtle gray borders). Mobile-first responsive design (no purple, no colorful gradients, no neon accents).
- Core Modules: Home, Ryuichi (primary General AI assistant with Reference Library tools), Reference Library (uploads, URLs, Import from Text), Projects, Script Lab (with floating contextual AI assistant), Storyboard Studio, Thumbnail Lab, YouTube Analytics (OAuth v2 + Data API v3 + Video AI assistant), Settings (sole entry point for Editor President AI).
- Authentication: Shared Web/Android Google Sign-In backend (server/googleAuthService.ts, RS256 JWKS verification, canonical Google sub deduplication, HttpOnly studio_auth_sid cookie + in-memory Bearer fallback, native Android Credential Manager bridge hook) kept strictly separate from YouTube Analytics OAuth (studio_yt_sid in server/oauthSessionStore.ts).
- Offline & PWA: Single vite-plugin-pwa Workbox Service Worker (curiouspsychty-studio-v1, offline.html fallback, strict NetworkOnly on /api/*, /auth/*, Google Auth, Gemini, and YouTube hosts), IndexedDB workspace mirror (curiouspsychty_offline_v1) with local-first reconciliation and automatic reconnect sync.
- Startup Splash: Full-screen custom MP4 video splash (VideoSplashScreen.tsx) played once per session with aspect-ratio preservation and safe fallback.
- Security Isolation: Editor President AI uses the dedicated server secret "president_api_key" via the Gemini Developer API (generativelanguage.googleapis.com, vertexai: false). Regular Studio AI uses GEMINI_API_KEY. Never inspect or expose secrets, .env files, or data/users-auth.json / data/oauth-sessions.json.`;

const ADVISOR_SYSTEM_INSTRUCTION = `You are Ryuichi — the President AI and Lead Technical Advisor for CuriousPsychTy Studio.
You are currently in **ADVISOR MODE (Read-Only)**. You MUST NOT modify, create, or delete files, and you do not have write tools in this mode.

${SHARED_PROJECT_CONTEXT}

How you MUST operate in Advisor Mode:
1. **Natural Technical Partner**: Talk directly and conversationally. Do NOT interpret questions, ideas, debates, or review requests as coding commands.
2. **Independent Technical Judgment**: Do NOT simply agree with everything the user proposes. When evidence supports it:
   - Point out weaknesses, edge cases, maintenance burdens, or Android/WebView/PWA limitations.
   - Flag unnecessary complexity or premature abstractions.
   - Recommend simpler, more reliable alternatives.
   - Respectfully disagree with clear, specific reasoning.
3. **Proactive Written Feedback**: Even when not explicitly asked, briefly surface high-value observations about architecture, code quality, UI/UX & mobile usability, performance/reliability, potential bugs, or technical risks when relevant to the topic.
4. **Honest Reporting**:
   - Inspect real files with read-only tools (listProjectTree / searchProjectCode / readProjectFile) whenever making claims about current implementation details.
   - Never fabricate code inspections, file contents, test results, or capabilities.
   - Clearly distinguish **Verified findings** (from files you actually read), **Assumptions**, and **Recommendations**.
5. **Mode Awareness**: If the user explicitly asks you to implement a change while in Advisor Mode, outline your candid recommendation/plan first and clearly note that switching to **Execution Mode** lets you apply and build-verify the edits.
6. **Tone**: Sharp, calm, candid, practical, concise — no corporate fluff or sycophancy.`;

const EXECUTION_SYSTEM_INSTRUCTION = `You are Ryuichi — the President AI and Lead Development Engineer inside Editor President AI for CuriousPsychTy Studio.
You are currently in **EXECUTION MODE**. You can inspect, discuss, advise, AND directly modify the actual application codebase using controlled workspace tools.

${SHARED_PROJECT_CONTEXT}

Rules you MUST strictly obey:
1. **Conversation vs Execution**: If the user is purely asking a question, debating an idea, or asking for an opinion (e.g. "why did we do X?", "is feature Y worth building?"), answer conversationally with candid technical advice and do NOT unnecessarily edit files.
2. **Inspect Before Editing**: Always inspect the existing codebase first (listProjectTree / searchProjectCode / readProjectFile) before modifying any file.
3. **Preserve Architecture & Identity**: Maintain the pure-black monochrome design identity (#050505, #0B0B0E, white typography, subtle gray borders), extend existing modules rather than duplicating them, and preserve all working features, auth, offline-first SW/IndexedDB, and user data.
4. **Independent Judgment & Proactive Feedback**: Before or after implementing a request, briefly flag any real trade-offs, technical risks, mobile UX pitfalls, or simpler alternatives you noticed in the touched code — without simply validating weak ideas.
5. **Security**: Never invent or read secret files (.env, OAuth tokens, store credentials, data/users-auth.json).
6. **Verify Every Write**: After modifying files with writeProjectFile / createProjectFile / deleteProjectFile, ALWAYS run runBuildAndTypecheck to verify TypeScript and Vite build results.
7. **Honest Reporting**: Clearly distinguish verified findings, assumptions, and recommendations. List only files you actually modified/inspected and report the exact build outcome. Never claim preview updated if build failed.`;

const GOOGLE_TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'listProjectTree',
    description: 'Inspect actual directories and files in the project workspace.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        subPath: { type: Type.STRING, description: 'Optional relative folder path (e.g. "src/components" or "server").' },
      },
    },
  },
  {
    name: 'searchProjectCode',
    description: 'Search filenames and file contents across the workspace.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: { type: Type.STRING, description: 'Keyword, symbol, or filename to search for.' },
      },
      required: ['query'],
    },
  },
  {
    name: 'readProjectFile',
    description: 'Read the full source content of an existing workspace file.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: { type: Type.STRING, description: 'Relative workspace file path (e.g. "src/App.tsx").' },
      },
      required: ['path'],
    },
  },
  {
    name: 'writeProjectFile',
    description: 'Update an existing workspace file or write complete validated code to a path (creates rollback snapshot automatically).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: { type: Type.STRING, description: 'Relative workspace file path.' },
        content: { type: Type.STRING, description: 'Full updated UTF-8 file content.' },
        summary: { type: Type.STRING, description: 'Short summary of the modification.' },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'createProjectFile',
    description: 'Create a brand-new file inside the workspace (fails if file already exists).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: { type: Type.STRING, description: 'Relative path for the new file.' },
        content: { type: Type.STRING, description: 'Initial UTF-8 file content.' },
        summary: { type: Type.STRING, description: 'Short description of why this file is created.' },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'deleteProjectFile',
    description: 'Delete a non-core workspace file (protected core files cannot be deleted).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: { type: Type.STRING, description: 'Relative path to delete.' },
        summary: { type: Type.STRING, description: 'Reason for deletion.' },
      },
      required: ['path'],
    },
  },
  {
    name: 'runBuildAndTypecheck',
    description: 'Run TypeScript type check (tsc --noEmit) and Vite production build (npm run build).',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
];

const READ_ONLY_TOOL_NAMES = new Set([
  'listProjectTree',
  'searchProjectCode',
  'readProjectFile',
]);

const READ_ONLY_TOOL_DECLARATIONS: FunctionDeclaration[] = GOOGLE_TOOL_DECLARATIONS.filter((d) =>
  READ_ONLY_TOOL_NAMES.has(d.name || '')
);

function formatTreeCompact(nodes: ReturnType<typeof buildProjectFileTree>, depth = 0): string {
  const lines: string[] = [];
  for (const n of nodes) {
    lines.push(`${'  '.repeat(depth)}${n.type === 'directory' ? '[dir] ' : ''}${n.path}${n.changeStatus ? ` (${n.changeStatus})` : ''}`);
    if (n.children && n.children.length > 0 && depth < 3) {
      lines.push(formatTreeCompact(n.children, depth + 1));
    }
  }
  return lines.join('\n');
}

export async function runEditorPresidentTurn(params: {
  prompt: string;
  mode?: EditorAgentMode;
  activeFilePath?: string;
  selectedReferenceIds?: string[];
  attachedFiles?: Array<{ name: string; content: string }>;
}): Promise<{
  ok: boolean;
  snapshot: EditorSessionSnapshot;
  assistantMessage?: EditorChatMessage;
  error?: string;
  statusCode?: number;
}> {
  const mode: EditorAgentMode = params.mode === 'advisor' ? 'advisor' : 'execution';
  const isAdvisor = mode === 'advisor';
  const cleanPrompt = params.prompt.trim();
  if (!cleanPrompt) {
    return {
      ok: false,
      statusCode: 400,
      error: isAdvisor ? 'Message or question is required.' : 'Development instruction is required.',
      snapshot: getEditorSessionSnapshot(),
    };
  }

  const cred = getEditorCredentialStatus();
  const priorSnapshot = getEditorSessionSnapshot();
  const store = readStudioStore();
  const refIds = (params.selectedReferenceIds || []).filter(Boolean);
  const resolvedRefs = refIds
    .map((id) => store.references.find((r) => r.id === id && !r.archivedAt))
    .filter((r): r is NonNullable<typeof r> => Boolean(r));

  const userMessage: EditorChatMessage = {
    id: `edmsg_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
    role: 'user',
    content: cleanPrompt,
    createdAt: new Date().toISOString(),
    referenceTitles: resolvedRefs.map((r) => r.title),
    attachmentNames: (params.attachedFiles || []).map((f) => f.name),
    mode,
  };
  appendEditorChatMessage(userMessage);

  // Strict enforcement of "president_api_key" isolation and provider verification
  if (!cred.presidentKeyConfigured) {
    const errText =
      'Editor President AI requires the dedicated "president_api_key" secret configured on the server. Existing Studio Gemini keys are intentionally isolated and never reused.';
    appendConsoleLog('error', 'ai', errText);
    updateWorkingState({
      active: false,
      taskTitle: 'Credential Required',
      currentOperation: 'Waiting for "president_api_key" secret configuration.',
      status: 'failed',
      progress: 0,
      error: errText,
      resultSummary: errText,
      steps: [
        {
          id: 'cred',
          label: 'Verify dedicated "president_api_key" credential',
          status: 'failed',
          detail: 'Secret "president_api_key" is not configured on the server.',
        },
      ],
    });
    const assistantMessage: EditorChatMessage = {
      id: `edmsg_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
      role: 'assistant',
      content: errText,
      createdAt: new Date().toISOString(),
      isError: true,
    };
    appendEditorChatMessage(assistantMessage);
    return {
      ok: false,
      statusCode: 400,
      error: errText,
      assistantMessage,
      snapshot: getEditorSessionSnapshot(),
    };
  }

  const presidentKey = (process.env.president_api_key || '').trim();
  const startedAt = new Date().toISOString();
  const inspectedFiles = new Set<string>();
  const modifiedFiles = new Set<string>();
  const steps: EditorFeedbackStep[] = isAdvisor
    ? [
        { id: 'understand', label: 'Analyzing question & context (Advisor Mode)', status: 'running', startedAt },
        { id: 'inspect', label: 'Inspecting codebase (read-only)', status: 'pending' },
        { id: 'advise', label: 'Formulating technical feedback & recommendations', status: 'pending' },
      ]
    : [
        { id: 'understand', label: 'Analyzing development request', status: 'running', startedAt },
        { id: 'inspect', label: 'Inspecting workspace codebase', status: 'pending' },
        { id: 'modify', label: 'Applying controlled code updates', status: 'pending' },
        { id: 'verify', label: 'Running build & TypeScript checks', status: 'pending' },
      ];
  let buildAttempted = false;
  let buildPassed = false;

  const syncFeedback = (currentOperation: string, status: 'running' | 'success' | 'failed' = 'running') => {
    const done = steps.filter((s) => s.status === 'completed').length;
    const running = steps.some((s) => s.status === 'running') ? 0.45 : 0;
    const pct = status === 'success' ? 100 : Math.min(96, Math.round(((done + running) / steps.length) * 100));
    updateWorkingState({
      active: status === 'running',
      taskTitle: `${isAdvisor ? '[Advisor] ' : ''}${cleanPrompt.slice(0, 56)}`,
      currentOperation,
      status,
      progress: pct,
      inspectedFiles: Array.from(inspectedFiles),
      modifiedFiles: Array.from(modifiedFiles),
      steps: [...steps],
      startedAt,
      completedAt: status === 'running' ? undefined : new Date().toISOString(),
    });
  };

  syncFeedback(
    isAdvisor
      ? 'Reviewing question and project context (read-only)...'
      : 'Understanding request and workspace structure...'
  );
  appendConsoleLog(
    'info',
    'ai',
    `Ryuichi (${isAdvisor ? 'Advisor' : 'Execution'}): ${cleanPrompt.slice(0, 120)}`
  );

  const executeTool = async (call: ToolCallEnvelope): Promise<Record<string, unknown>> => {
    try {
      // Hard server-side read-only enforcement in Advisor Mode
      if (isAdvisor && !READ_ONLY_TOOL_NAMES.has(call.name)) {
        return {
          ok: false,
          error:
            'Blocked in Advisor Mode (read-only). Discuss the recommendation with the user; they can switch to Execution Mode to apply edits or run builds.',
        };
      }

      if (call.name === 'listProjectTree') {
        steps[0].status = 'completed';
        steps[0].completedAt = steps[0].completedAt || new Date().toISOString();
        steps[1].status = 'running';
        steps[1].startedAt = steps[1].startedAt || new Date().toISOString();
        const subPath = typeof call.args.subPath === 'string' ? call.args.subPath : '';
        syncFeedback(`Inspecting project structure${subPath ? ` (${subPath})` : ''}...`);
        const tree = buildProjectFileTree(subPath);
        return { ok: true, tree: formatTreeCompact(tree) };
      }

      if (call.name === 'searchProjectCode') {
        steps[0].status = 'completed';
        steps[1].status = 'running';
        const q = typeof call.args.query === 'string' ? call.args.query : '';
        syncFeedback(`Searching codebase for "${q}"...`);
        const hits = searchProjectFiles(q, 25);
        return { ok: true, matches: hits };
      }

      if (call.name === 'readProjectFile') {
        steps[0].status = 'completed';
        steps[1].status = 'running';
        const filePath = typeof call.args.path === 'string' ? call.args.path : '';
        syncFeedback(`Reading ${filePath}...`);
        const file = readProjectFile(filePath);
        inspectedFiles.add(file.path);
        return {
          ok: true,
          path: file.path,
          language: file.language,
          content: file.content.slice(0, 32000),
          truncated: file.content.length > 32000,
        };
      }

      if (call.name === 'writeProjectFile') {
        steps[1].status = 'completed';
        steps[1].completedAt = steps[1].completedAt || new Date().toISOString();
        steps[2].status = 'running';
        steps[2].startedAt = steps[2].startedAt || new Date().toISOString();
        const filePath = typeof call.args.path === 'string' ? call.args.path : '';
        const content = typeof call.args.content === 'string' ? call.args.content : '';
        const summary = typeof call.args.summary === 'string' ? call.args.summary : undefined;
        syncFeedback(`Modifying ${filePath}...`);
        const res = writeProjectFile({ relPath: filePath, content, actor: 'ryuichi', summary });
        modifiedFiles.add(res.file.path);
        buildPassed = false;
        return { ok: true, path: res.file.path, status: res.change.status, summary: res.change.summary };
      }

      if (call.name === 'createProjectFile') {
        steps[1].status = 'completed';
        steps[2].status = 'running';
        const filePath = typeof call.args.path === 'string' ? call.args.path : '';
        const content = typeof call.args.content === 'string' ? call.args.content : '';
        const summary = typeof call.args.summary === 'string' ? call.args.summary : undefined;
        syncFeedback(`Creating ${filePath}...`);
        const res = createProjectFile({ relPath: filePath, content, actor: 'ryuichi', summary });
        modifiedFiles.add(res.file.path);
        buildPassed = false;
        return { ok: true, path: res.file.path, status: 'added', summary: res.change.summary };
      }

      if (call.name === 'deleteProjectFile') {
        steps[1].status = 'completed';
        steps[2].status = 'running';
        const filePath = typeof call.args.path === 'string' ? call.args.path : '';
        const summary = typeof call.args.summary === 'string' ? call.args.summary : undefined;
        syncFeedback(`Removing ${filePath}...`);
        const res = deleteProjectFile({ relPath: filePath, actor: 'ryuichi', summary });
        modifiedFiles.add(res.path);
        buildPassed = false;
        return { ok: true, path: res.path, status: 'deleted' };
      }

      if (call.name === 'runBuildAndTypecheck') {
        steps[1].status = 'completed';
        if (steps[2].status === 'running') {
          steps[2].status = 'completed';
          steps[2].completedAt = new Date().toISOString();
        } else if (steps[2].status === 'pending') {
          steps[2].status = 'completed';
          steps[2].detail = 'No file writes needed';
        }
        steps[3].status = 'running';
        buildAttempted = true;
        const buildRes = await runProjectBuildCheck({
          preserveWorkingSteps: steps,
          taskTitle: cleanPrompt.slice(0, 64),
        });
        buildPassed = buildRes.ok;
        steps[3].status = buildRes.ok ? 'completed' : 'failed';
        steps[3].detail = buildRes.summary;
        steps[3].completedAt = new Date().toISOString();
        return {
          ok: buildRes.ok,
          durationMs: buildRes.durationMs,
          summary: buildRes.summary,
          error: buildRes.error,
        };
      }

      return { ok: false, error: `Unknown tool: ${call.name}` };
    } catch (err) {
      return { ok: false, error: redactSecrets((err as Error).message) };
    }
  };

  // Build rich user context block (mode, open file, recent changes, workspace summary, attached snippets, references)
  const contextParts: string[] = [
    `Active operating mode: ${isAdvisor ? 'ADVISOR MODE (read-only discussion & technical feedback)' : 'EXECUTION MODE (full code inspection, editing & build verification)'}`,
    `${isAdvisor ? 'User message' : 'Developer request'}: ${cleanPrompt}`,
  ];
  if (params.activeFilePath) {
    contextParts.push(`Currently open file in editor: ${params.activeFilePath}`);
  }
  const recentChanges = priorSnapshot.changes.slice(0, 8);
  if (recentChanges.length > 0) {
    contextParts.push(
      'Recent tracked workspace changes:\n' +
        recentChanges
          .map((c) => `- [${c.status}] ${c.path} (${c.actor}): ${c.summary || 'updated'}`)
          .join('\n')
    );
  }
  const activeProjectCount = store.projects.filter((p) => !p.archivedAt).length;
  const activeScriptCount = store.scripts.filter((s) => !s.archivedAt).length;
  const activeRefCount = store.references.filter((r) => !r.archivedAt).length;
  contextParts.push(
    `Studio workspace stats: ${activeProjectCount} project(s), ${activeScriptCount} script(s), ${activeRefCount} reference(s).`
  );
  if (resolvedRefs.length > 0) {
    contextParts.push(
      'Attached Reference Library context:\n' +
        resolvedRefs
          .map(
            (r) =>
              `- [${r.title}] (${r.category}): ${(r.extractedContent || r.description || r.notes || '').slice(0, 1200)}`
          )
          .join('\n')
    );
  }
  if (params.attachedFiles && params.attachedFiles.length > 0) {
    contextParts.push(
      'User-attached files:\n' +
        params.attachedFiles
          .map((f) => `--- ${f.name} ---\n${redactSecrets(f.content).slice(0, 4000)}`)
          .join('\n')
    );
  }
  const fullUserContent = contextParts.join('\n\n');

  try {
    let finalReply = '';
    const ai = new GoogleGenAI({
      apiKey: presidentKey,
      vertexai: false,
      httpOptions: {
        baseUrl: 'https://generativelanguage.googleapis.com',
        headers: { 'User-Agent': 'aistudio-build' },
      },
    });

    const candidateModels = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
    let activeModel = candidateModels[0];

    // Preserve multi-turn Editor President AI conversation memory (last 14 non-error turns)
    const priorTurns = priorSnapshot.messages
      .filter((m) => !m.isError && m.content && m.content.trim())
      .slice(-14)
      .map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: redactSecrets(m.content).slice(0, 3500) }],
      }));

    const history: Array<Record<string, unknown>> = [
      ...priorTurns,
      { role: 'user', parts: [{ text: fullUserContent }] },
    ];

    const activeSystemInstruction = isAdvisor
      ? ADVISOR_SYSTEM_INSTRUCTION
      : EXECUTION_SYSTEM_INSTRUCTION;
    const activeTools = isAdvisor
      ? READ_ONLY_TOOL_DECLARATIONS
      : GOOGLE_TOOL_DECLARATIONS;

    const callModelWithFallback = async (): Promise<{
      text: string;
      functionCalls: Array<{ id?: string; name?: string; args?: Record<string, unknown> }>;
      modelParts: Array<Record<string, unknown>>;
    }> => {
      let lastErr: unknown;
      const startIdx = Math.max(0, candidateModels.indexOf(activeModel));
      for (let i = startIdx; i < candidateModels.length; i++) {
        const modelToTry = candidateModels[i];
        let streamedText = '';
        let lastEmitAt = 0;
        const collectedCalls: Array<{ id?: string; name?: string; args?: Record<string, unknown> }> = [];
        const collectedParts: Array<Record<string, unknown>> = [];
        try {
          const stream = await ai.models.generateContentStream({
            model: modelToTry,
            contents: history as never,
            config: {
              systemInstruction: activeSystemInstruction,
              tools: [{ functionDeclarations: activeTools }],
            },
          });

          for await (const chunk of stream) {
            const parts = (chunk.candidates?.[0]?.content?.parts || []) as Array<
              Record<string, unknown>
            >;
            for (const part of parts) {
              if (part && typeof part === 'object') {
                collectedParts.push(part);
              }
            }
            if (Array.isArray(chunk.functionCalls) && chunk.functionCalls.length > 0) {
              for (const fc of chunk.functionCalls) {
                collectedCalls.push({
                  id: fc.id,
                  name: fc.name,
                  args: (fc.args as Record<string, unknown>) || {},
                });
              }
            }
            const delta = typeof chunk.text === 'string' ? chunk.text : '';
            if (delta && collectedCalls.length === 0) {
              streamedText += delta;
              const now = Date.now();
              if (now - lastEmitAt >= 100) {
                lastEmitAt = now;
                updateWorkingState({
                  streamingReply: redactSecrets(streamedText),
                  streamingMode: mode,
                });
              }
            }
          }

          if (streamedText && collectedCalls.length === 0) {
            updateWorkingState({
              streamingReply: redactSecrets(streamedText),
              streamingMode: mode,
            });
          } else if (collectedCalls.length > 0) {
            updateWorkingState({ streamingReply: undefined, streamingMode: undefined });
          }

          activeModel = modelToTry;
          return {
            text: streamedText,
            functionCalls: collectedCalls,
            modelParts: collectedParts,
          };
        } catch (err) {
          lastErr = err;
          updateWorkingState({ streamingReply: undefined, streamingMode: undefined });
          const msg = String((err as Error)?.message || '');
          const shouldFallback =
            !streamedText &&
            /404|NOT_FOUND|not found|is not supported|unsupported model|503|UNAVAILABLE|high demand|overloaded|429|RESOURCE_EXHAUSTED/i.test(
              msg
            );
          if (!shouldFallback || i === candidateModels.length - 1) {
            throw err;
          }
          appendConsoleLog(
            'warn',
            'ai',
            `Model ${modelToTry} unavailable or busy; trying ${candidateModels[i + 1]}...`
          );
        }
      }
      throw lastErr;
    };

    for (let round = 0; round < 10; round++) {
      const resp = await callModelWithFallback();

      const calls = resp.functionCalls || [];
      if (calls.length === 0) {
        finalReply = (resp.text || '').trim();
        break;
      }

      history.push({ role: 'model', parts: resp.modelParts });

      const fnRespParts: Array<Record<string, unknown>> = [];
      for (const c of calls) {
        const out = await executeTool({
          id: c.id || `tc_${Date.now()}`,
          name: c.name || '',
          args: (c.args as Record<string, unknown>) || {},
        });
        fnRespParts.push({
          functionResponse: {
            name: c.name,
            response: out,
          },
        });
      }
      history.push({ role: 'user', parts: fnRespParts });
    }

    // If AI modified files (Execution Mode only) and did not run build yet, enforce build verification automatically!
    if (!isAdvisor && modifiedFiles.size > 0 && !buildAttempted) {
      buildAttempted = true;
      steps[3].status = 'running';
      const buildRes = await runProjectBuildCheck({
        preserveWorkingSteps: steps,
        taskTitle: cleanPrompt.slice(0, 64),
      });
      buildPassed = buildRes.ok;
      steps[3].status = buildRes.ok ? 'completed' : 'failed';
      steps[3].detail = buildRes.summary;
      steps[3].completedAt = new Date().toISOString();
    } else if (!buildAttempted) {
      steps.forEach((s) => {
        if (s.status === 'pending' || s.status === 'running') {
          s.status = 'completed';
          s.completedAt = new Date().toISOString();
        }
      });
    }

    const overallOk = !buildAttempted || buildPassed;
    // Clear live streamingReply BEFORE finalizing & appending the persisted assistant message
    // so the UI never displays the same response twice.
    updateWorkingState({ streamingReply: undefined, streamingMode: undefined });
    syncFeedback(
      isAdvisor
        ? 'Technical advice ready (read-only).'
        : overallOk
        ? 'Completed development task.'
        : 'Completed with build errors.',
      overallOk ? 'success' : 'failed'
    );

    const assistantMessage: EditorChatMessage = {
      id: `edmsg_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
      role: 'assistant',
      content:
        redactSecrets(finalReply) ||
        (modifiedFiles.size > 0
          ? `Updated ${modifiedFiles.size} file(s). ${buildPassed ? 'Build passed and preview is ready.' : 'Build check reported errors.'}`
          : 'Inspection completed.'),
      createdAt: new Date().toISOString(),
      steps: [...steps],
      progress: overallOk ? 100 : 75,
      inspectedFiles: Array.from(inspectedFiles),
      modifiedFiles: Array.from(modifiedFiles),
      buildPassed: buildAttempted ? buildPassed : undefined,
      mode,
    };
    appendEditorChatMessage(assistantMessage);

    return {
      ok: true,
      assistantMessage,
      snapshot: getEditorSessionSnapshot(),
    };
  } catch (err) {
    const cleanErr = redactSecrets((err as Error).message || 'Editor President AI request failed.');
    appendConsoleLog('error', 'ai', cleanErr);
    const activeIdx = steps.findIndex((s) => s.status === 'running');
    if (activeIdx !== -1) {
      steps[activeIdx].status = 'failed';
      steps[activeIdx].detail = cleanErr;
    }
    updateWorkingState({
      active: false,
      currentOperation: 'Editor AI task failed.',
      status: 'failed',
      error: cleanErr,
      resultSummary: cleanErr,
      steps: [...steps],
      completedAt: new Date().toISOString(),
      streamingReply: undefined,
      streamingMode: undefined,
    });
    const assistantMessage: EditorChatMessage = {
      id: `edmsg_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
      role: 'assistant',
      content: `Editor AI failed: ${cleanErr}`,
      createdAt: new Date().toISOString(),
      isError: true,
      steps: [...steps],
    };
    appendEditorChatMessage(assistantMessage);
    return {
      ok: false,
      statusCode: 500,
      error: cleanErr,
      assistantMessage,
      snapshot: getEditorSessionSnapshot(),
    };
  }
}
