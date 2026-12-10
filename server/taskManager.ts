import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type express from 'express';
import type {
  AiAgentRole,
  NavSection,
  StudioTask,
  StudioTaskArtifact,
  StudioTaskEvent,
  StudioTaskMode,
  StudioTaskStatus,
  StudioTaskStep,
  StudioTaskType,
} from '../src/types/studio.ts';
import { DATA_DIR, ensureStorageDirs } from './aiService.ts';

const TASKS_PATH = path.resolve(DATA_DIR, 'tasks.json');
const MAX_STORED_TASKS = 50;
const MAX_STORED_EVENTS = 25;

export const AGENT_DISPLAY_NAMES: Record<AiAgentRole, string> = {
  main: 'Ryuichi',
  script: 'Script AI',
  thumbnail: 'Thumbnail AI',
  storyboard: 'Storyboard AI',
  reference: 'Reference AI',
  analytics: 'YouTube Analytics AI',
};

function ensureTasksPathSafe(targetPath: string): void {
  const resolved = path.resolve(targetPath);
  if (!resolved.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid tasks storage path');
  }
}

export function isTaskCancelledError(error: unknown): boolean {
  if (!error) return false;
  const err = error as { name?: string; code?: string; message?: string };
  return (
    err.name === 'AbortError' ||
    err.code === 'ABORT_ERR' ||
    /task cancelled|cancelled by user/i.test(err.message || '')
  );
}

function computeWeightedProgress(steps?: StudioTaskStep[]): number | null {
  if (!steps || steps.length === 0) return null;
  const weights = steps.map((s) => (typeof s.weight === 'number' && s.weight > 0 ? s.weight : 1));
  const totalWeight = weights.reduce((sum, w) => sum + w, 0);
  if (totalWeight <= 0) return null;

  let earned = 0;
  for (let i = 0; i < steps.length; i += 1) {
    const st = steps[i].status;
    const w = weights[i];
    if (st === 'completed' || st === 'failed' || st === 'cancelled') {
      earned += w;
    } else if (st === 'active') {
      earned += w * 0.42;
    }
  }
  const pct = Math.round((earned / totalWeight) * 100);
  const allDone = steps.every((s) => s.status === 'completed');
  return allDone ? 100 : Math.max(5, Math.min(96, pct));
}

function buildProgressEvent(task: StudioTask, outputRef?: string): StudioTaskEvent {
  return {
    taskId: task.id,
    agentId: task.agentId || `agent_${task.agentRole || 'main'}`,
    agentRole: task.agentRole || 'main',
    mode: task.mode || 'task',
    activity: task.activity || task.stage,
    status: task.status,
    progressPercentage: task.progress,
    timestamp: task.updatedAt,
    outputRef,
  };
}

class StudioTaskManager {
  private tasks: StudioTask[] = [];
  private subscribers = new Set<express.Response>();
  private abortControllers = new Map<string, AbortController>();
  private initialized = false;
  private persistTimer: NodeJS.Timeout | null = null;

  private ensureInit(): void {
    if (this.initialized) return;
    this.initialized = true;
    ensureStorageDirs();
    ensureTasksPathSafe(TASKS_PATH);

    if (fs.existsSync(TASKS_PATH)) {
      try {
        const raw = fs.readFileSync(TASKS_PATH, 'utf-8');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const now = new Date().toISOString();
          // Any interrupted in-flight tasks from prior server shutdown become cleanly marked failed/retryable
          this.tasks = (parsed as StudioTask[]).slice(0, MAX_STORED_TASKS).map((t) =>
            t.status === 'running' || t.status === 'queued'
              ? {
                  ...t,
                  status: 'failed',
                  stage: 'Interrupted by server restart',
                  activity: 'Interrupted by server restart',
                  indeterminate: false,
                  cancellable: false,
                  error: 'Server restarted while task was in progress.',
                  steps: t.steps?.map((s) =>
                    s.status === 'active' || s.status === 'pending'
                      ? { ...s, status: s.status === 'active' ? 'failed' : 'cancelled', completedAt: now }
                      : s
                  ),
                  updatedAt: now,
                  completedAt: now,
                }
              : t
          );
          this.flushToDisk();
        }
      } catch {
        this.tasks = [];
      }
    }
  }

  private flushToDisk(): void {
    ensureTasksPathSafe(TASKS_PATH);
    ensureStorageDirs();
    const tmp = path.resolve(DATA_DIR, `tasks.${Date.now()}.tmp`);
    ensureTasksPathSafe(tmp);
    fs.writeFileSync(tmp, JSON.stringify(this.tasks.slice(0, MAX_STORED_TASKS), null, 2), 'utf-8');
    fs.renameSync(tmp, TASKS_PATH);
  }

  private schedulePersist(): void {
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(() => {
      try {
        this.flushToDisk();
      } catch {
        // Ignore transient write errors
      }
    }, 120);
  }

  private broadcast(event: string, payload: unknown): void {
    const serialized = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of this.subscribers) {
      try {
        res.write(serialized);
      } catch {
        this.subscribers.delete(res);
      }
    }
  }

  private emitTaskUpdate(task: StudioTask, outputRef?: string): void {
    const progressEvt = buildProgressEvent(task, outputRef);
    this.broadcast('task', task);
    this.broadcast('progress', progressEvt);
  }

  broadcastEvent(event: string, payload: unknown): void {
    this.ensureInit();
    this.broadcast(event, payload);
  }

  listTasks(): StudioTask[] {
    this.ensureInit();
    return [...this.tasks];
  }

  getTask(id: string): StudioTask | undefined {
    this.ensureInit();
    return this.tasks.find((t) => t.id === id);
  }

  getAbortSignal(id: string): AbortSignal | undefined {
    return this.abortControllers.get(id)?.signal;
  }

  isCancelled(id: string): boolean {
    const ctrl = this.abortControllers.get(id);
    if (ctrl?.signal.aborted) return true;
    const t = this.getTask(id);
    return t?.status === 'cancelled';
  }

  throwIfCancelled(id?: string): void {
    if (!id) return;
    if (this.isCancelled(id)) {
      throw Object.assign(new Error('Task cancelled by user.'), { name: 'AbortError' });
    }
  }

  createTask(params: {
    id?: string;
    type: StudioTaskType;
    title: string;
    module: NavSection;
    stage: string;
    mode?: StudioTaskMode;
    agentRole?: AiAgentRole;
    agentId?: string;
    agentName?: string;
    activity?: string;
    progress?: number | null;
    indeterminate?: boolean;
    progressEstimated?: boolean;
    cancellable?: boolean;
    steps?: Array<Omit<StudioTaskStep, 'startedAt' | 'completedAt'> & { startedAt?: string }>;
    artifacts?: StudioTaskArtifact[];
    targetId?: string;
    meta?: Record<string, unknown>;
  }): StudioTask {
    this.ensureInit();
    const now = new Date().toISOString();
    const taskId =
      params.id?.trim() || `tsk_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const role: AiAgentRole = params.agentRole || 'main';
    const agentName = params.agentName || AGENT_DISPLAY_NAMES[role];
    const mode: StudioTaskMode = params.mode || 'task';

    const steps: StudioTaskStep[] | undefined = params.steps?.map((s) => ({
      ...s,
      startedAt: s.startedAt ?? (s.status === 'active' ? now : undefined),
    }));

    const computedFromSteps = computeWeightedProgress(steps);
    const initialProgress =
      params.progress !== undefined
        ? params.progress
        : computedFromSteps !== null
        ? computedFromSteps
        : mode === 'chat'
        ? 8
        : null;

    const controller = new AbortController();
    this.abortControllers.set(taskId, controller);

    const task: StudioTask = {
      id: taskId,
      type: params.type,
      title: params.title,
      module: params.module,
      status: 'running',
      mode,
      agentId: params.agentId || `agent_${role}`,
      agentRole: role,
      agentName,
      activity: params.activity || params.stage,
      stage: params.stage,
      progress: initialProgress,
      indeterminate:
        params.indeterminate ?? (initialProgress === null || initialProgress === undefined),
      progressEstimated: params.progressEstimated ?? mode === 'chat',
      cancellable: params.cancellable ?? true,
      steps,
      artifacts: params.artifacts ?? [],
      events: [],
      startedAt: now,
      updatedAt: now,
      targetId: params.targetId,
      meta: params.meta,
    };

    task.events = [buildProgressEvent(task)];

    this.tasks = [task, ...this.tasks.filter((t) => t.id !== task.id)].slice(0, MAX_STORED_TASKS);
    this.flushToDisk();
    this.emitTaskUpdate(task);
    return task;
  }

  updateTask(
    id: string,
    patch: Partial<StudioTask>,
    options?: { allowDecrease?: boolean; outputRef?: string }
  ): StudioTask | null {
    this.ensureInit();
    const idx = this.tasks.findIndex((t) => t.id === id);
    if (idx === -1) return null;
    const current = this.tasks[idx];

    // Never resurrect a cancelled task back into running
    if (current.status === 'cancelled' && patch.status !== 'cancelled') {
      return current;
    }

    const now = new Date().toISOString();
    let nextProgress = patch.progress !== undefined ? patch.progress : current.progress;
    if (
      !options?.allowDecrease &&
      typeof current.progress === 'number' &&
      typeof nextProgress === 'number' &&
      patch.status !== 'failed' &&
      patch.status !== 'cancelled' &&
      nextProgress < current.progress
    ) {
      nextProgress = current.progress;
    }

    const updated: StudioTask = {
      ...current,
      ...patch,
      progress: nextProgress,
      activity: patch.activity ?? patch.stage ?? current.activity,
      updatedAt: now,
    };

    const evt = buildProgressEvent(updated, options?.outputRef);
    updated.events = [...(current.events ?? []), evt].slice(-MAX_STORED_EVENTS);

    this.tasks[idx] = updated;
    this.schedulePersist();
    this.emitTaskUpdate(updated, options?.outputRef);
    return updated;
  }

  promoteToTaskMode(
    id: string,
    stage: string,
    steps: StudioTaskStep[]
  ): StudioTask | null {
    const existing = this.getTask(id);
    if (!existing || existing.status !== 'running') return existing ?? null;
    const now = new Date().toISOString();
    const normalized = steps.map((s) => ({
      ...s,
      startedAt: s.startedAt ?? (s.status === 'active' ? now : undefined),
    }));
    const weighted = computeWeightedProgress(normalized);
    return this.updateTask(id, {
      mode: 'task',
      stage,
      activity: stage,
      steps: normalized,
      progress: weighted ?? existing.progress ?? 20,
      indeterminate: false,
      progressEstimated: false,
    });
  }

  advanceStep(
    id: string,
    completeStepId?: string | null,
    nextActiveStepId?: string | null,
    options?: {
      stage?: string;
      detail?: string;
      artifact?: StudioTaskArtifact;
      progressCap?: number;
    }
  ): StudioTask | null {
    const existing = this.getTask(id);
    if (!existing || existing.status !== 'running') return existing ?? null;

    const now = new Date().toISOString();
    const currentSteps = [...(existing.steps ?? [])];
    const nextSteps = currentSteps.map((step) => {
      if (completeStepId && step.id === completeStepId && step.status !== 'failed') {
        return {
          ...step,
          status: 'completed' as const,
          detail: options?.detail ?? step.detail,
          artifact: options?.artifact ?? step.artifact,
          completedAt: step.completedAt || now,
        };
      }
      if (nextActiveStepId && step.id === nextActiveStepId) {
        return {
          ...step,
          status: 'active' as const,
          startedAt: step.startedAt || now,
        };
      }
      return step;
    });

    const activeStep =
      nextSteps.find((s) => s.id === nextActiveStepId) || nextSteps.find((s) => s.status === 'active');
    const stageText = options?.stage || activeStep?.label || existing.stage;

    const artifacts = options?.artifact
      ? [
          ...(existing.artifacts ?? []).filter((a) => a.id !== options.artifact!.id),
          options.artifact,
        ]
      : existing.artifacts;

    let pct = computeWeightedProgress(nextSteps);
    if (typeof options?.progressCap === 'number' && pct !== null) {
      pct = Math.min(options.progressCap, pct);
    }

    return this.updateTask(
      id,
      {
        stage: stageText,
        activity: stageText,
        steps: nextSteps,
        artifacts,
        progress: pct ?? existing.progress,
        indeterminate: pct === null,
      },
      { outputRef: options?.artifact?.targetId || options?.artifact?.id }
    );
  }

  upsertSubStep(
    id: string,
    step: StudioTaskStep,
    options?: { stage?: string; artifact?: StudioTaskArtifact }
  ): StudioTask | null {
    const existing = this.getTask(id);
    if (!existing || existing.status !== 'running') return existing ?? null;
    const now = new Date().toISOString();
    const existingSteps = [...(existing.steps ?? [])];
    const idx = existingSteps.findIndex((s) => s.id === step.id);

    const normalized: StudioTaskStep = {
      ...step,
      startedAt: step.startedAt || (step.status === 'active' ? now : undefined),
      completedAt:
        step.completedAt ||
        (step.status === 'completed' || step.status === 'failed' || step.status === 'cancelled'
          ? now
          : undefined),
    };

    if (idx >= 0) {
      existingSteps[idx] = { ...existingSteps[idx], ...normalized };
    } else {
      // Insert delegated substeps before a pending 'final_report' / 'preparing_final' step if present
      const finalIdx = existingSteps.findIndex(
        (s) => (s.id === 'final_report' || s.id === 'finalize') && s.status === 'pending'
      );
      if (finalIdx !== -1) {
        existingSteps.splice(finalIdx, 0, normalized);
      } else {
        existingSteps.push(normalized);
      }
    }

    const artifacts = options?.artifact
      ? [
          ...(existing.artifacts ?? []).filter((a) => a.id !== options.artifact!.id),
          options.artifact,
        ]
      : existing.artifacts;

    const activeLabels = existingSteps.filter((s) => s.status === 'active').map((s) => s.label);
    const stageText =
      options?.stage ||
      (activeLabels.length > 1
        ? `${activeLabels.length} AI tasks running in parallel`
        : activeLabels[0]) ||
      existing.stage;

    const pct = computeWeightedProgress(existingSteps);

    return this.updateTask(
      id,
      {
        mode: 'task',
        stage: stageText,
        activity: stageText,
        steps: existingSteps,
        artifacts,
        progress: pct ?? existing.progress,
        indeterminate: false,
        progressEstimated: false,
      },
      { outputRef: options?.artifact?.targetId || options?.artifact?.id }
    );
  }

  addArtifact(id: string, artifact: StudioTaskArtifact): StudioTask | null {
    const existing = this.getTask(id);
    if (!existing) return null;
    const next = [
      ...(existing.artifacts ?? []).filter((a) => a.id !== artifact.id),
      artifact,
    ];
    return this.updateTask(id, { artifacts: next }, { outputRef: artifact.targetId || artifact.id });
  }

  /**
   * Monotonically bumps progress while waiting on active LLM streaming chunks or inference latency.
   * Asymptotically approaches `ceiling` (default 92%) and never falsely hits 100% until completeTask.
   */
  recordStreamProgress(
    id: string,
    chunkCount: number,
    options?: { base?: number; ceiling?: number; stage?: string; estimated?: boolean }
  ): StudioTask | null {
    const existing = this.getTask(id);
    if (!existing || existing.status !== 'running') return null;
    const base = options?.base ?? (existing.mode === 'chat' ? 14 : 30);
    const ceiling = options?.ceiling ?? 92;
    const current = typeof existing.progress === 'number' ? existing.progress : base;
    // Bounded asymptotic curve: fast initial response, gradual approach to ceiling
    const nextEstimate = Math.min(
      ceiling,
      Math.round(base + (ceiling - base) * (1 - Math.exp(-chunkCount / 14)))
    );
    const nextProgress = Math.max(current, nextEstimate);
    if (nextProgress === current && !options?.stage) {
      return existing;
    }
    return this.updateTask(id, {
      progress: nextProgress,
      indeterminate: false,
      progressEstimated: options?.estimated ?? true,
      stage: options?.stage ?? existing.stage,
    });
  }

  completeTask(
    id: string,
    options?: {
      stage?: string;
      resultSummary?: string;
      targetId?: string;
      artifacts?: StudioTaskArtifact[];
      meta?: Record<string, unknown>;
    }
  ): StudioTask | null {
    this.abortControllers.delete(id);
    const now = new Date().toISOString();
    const existing = this.getTask(id);
    if (!existing) return null;
    if (existing.status === 'cancelled') return existing;

    const finalSteps = existing.steps?.map((s) =>
      s.status === 'active' || s.status === 'pending'
        ? { ...s, status: 'completed' as const, completedAt: s.completedAt || now }
        : s
    );

    const mergedArtifacts = options?.artifacts
      ? Array.from(
          new Map(
            [...(existing.artifacts ?? []), ...options.artifacts].map((a) => [a.id, a])
          ).values()
        )
      : existing.artifacts;

    const updated = this.updateTask(id, {
      status: 'completed',
      stage: options?.stage || 'Completed',
      activity: options?.stage || 'Completed',
      progress: 100,
      indeterminate: false,
      progressEstimated: false,
      cancellable: false,
      steps: finalSteps,
      artifacts: mergedArtifacts,
      completedAt: now,
      resultSummary: options?.resultSummary,
      targetId: options?.targetId ?? existing.targetId,
      meta: options?.meta ? { ...(existing.meta || {}), ...options.meta } : existing.meta,
    });
    try {
      this.flushToDisk();
    } catch {
      // Ignore
    }
    return updated;
  }

  cancelTask(id: string, reason = 'Cancelled by user'): StudioTask | null {
    this.ensureInit();
    const ctrl = this.abortControllers.get(id);
    if (ctrl && !ctrl.signal.aborted) {
      ctrl.abort(new Error(reason));
    }
    this.abortControllers.delete(id);

    const existing = this.getTask(id);
    if (!existing) return null;
    if (existing.status === 'completed' || existing.status === 'failed' || existing.status === 'cancelled') {
      return existing;
    }

    const now = new Date().toISOString();
    const updatedSteps = existing.steps?.map((s) =>
      s.status === 'active' || s.status === 'pending'
        ? { ...s, status: 'cancelled' as const, completedAt: now }
        : s
    );

    const idx = this.tasks.findIndex((t) => t.id === id);
    if (idx === -1) return null;

    const updated: StudioTask = {
      ...existing,
      status: 'cancelled',
      stage: reason,
      activity: reason,
      indeterminate: false,
      progressEstimated: false,
      cancellable: false,
      steps: updatedSteps,
      updatedAt: now,
      completedAt: now,
    };
    updated.events = [...(existing.events ?? []), buildProgressEvent(updated)].slice(-MAX_STORED_EVENTS);
    this.tasks[idx] = updated;
    try {
      this.flushToDisk();
    } catch {
      // Ignore
    }
    this.emitTaskUpdate(updated);
    return updated;
  }

  failTask(id: string, error: string, stage = 'Failed'): StudioTask | null {
    this.abortControllers.delete(id);
    const existing = this.getTask(id);
    if (!existing) return null;
    if (existing.status === 'cancelled') return existing;

    const now = new Date().toISOString();
    const updatedSteps = existing.steps?.map((s) => {
      if (s.status === 'active') return { ...s, status: 'failed' as const, detail: error, completedAt: now };
      if (s.status === 'pending') return { ...s, status: 'cancelled' as const, completedAt: now };
      return s;
    });

    const updated = this.updateTask(
      id,
      {
        status: 'failed',
        stage,
        activity: stage,
        indeterminate: false,
        progressEstimated: false,
        cancellable: false,
        steps: updatedSteps,
        error,
        completedAt: now,
      },
      { allowDecrease: false }
    );
    try {
      this.flushToDisk();
    } catch {
      // Ignore
    }
    return updated;
  }

  clearFinished(): StudioTask[] {
    this.ensureInit();
    this.tasks = this.tasks.filter((t) => t.status === 'running' || t.status === 'queued');
    this.flushToDisk();
    this.broadcast('init', this.tasks);
    return [...this.tasks];
  }

  subscribeStream(req: express.Request, res: express.Response): void {
    this.ensureInit();
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    this.subscribers.add(res);
    res.write(`event: init\ndata: ${JSON.stringify(this.tasks)}\n\n`);

    const keepAlive = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(keepAlive);
        this.subscribers.delete(res);
      }
    }, 20_000);

    req.on('close', () => {
      clearInterval(keepAlive);
      this.subscribers.delete(res);
    });
  }
}

export const taskManager = new StudioTaskManager();
