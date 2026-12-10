import React from 'react';
import {
  AlertCircle,
  Ban,
  BarChart2,
  BookOpen,
  Check,
  Circle,
  FileText,
  Film,
  Image as ImageIcon,
  Loader2,
  RotateCcw,
  X,
} from 'lucide-react';
import type {
  StudioTask,
  StudioTaskArtifact,
  StudioTaskMode,
  StudioTaskStep,
} from '../../types/studio.ts';

interface AiLiveProgressProps {
  task?: StudioTask | null;
  isLoading?: boolean;
  defaultMode?: StudioTaskMode;
  agentName?: string;
  fallbackLabel?: string;
  fallbackSteps?: string[];
  compact?: boolean;
  cancelling?: boolean;
  onCancel?: () => void;
  onDismiss?: () => void;
  onRetry?: () => void;
  onOpenArtifact?: (artifact: StudioTaskArtifact) => void;
  className?: string;
}

function renderArtifactIcon(kind: StudioTaskArtifact['kind']) {
  switch (kind) {
    case 'script':
      return <FileText className="w-3 h-3 shrink-0 text-zinc-300" />;
    case 'storyboard':
      return <Film className="w-3 h-3 shrink-0 text-zinc-300" />;
    case 'thumbnail':
      return <ImageIcon className="w-3 h-3 shrink-0 text-zinc-300" />;
    case 'reference':
      return <BookOpen className="w-3 h-3 shrink-0 text-zinc-300" />;
    case 'analytics':
    case 'analysis':
      return <BarChart2 className="w-3 h-3 shrink-0 text-zinc-300" />;
    default:
      return <FileText className="w-3 h-3 shrink-0 text-zinc-300" />;
  }
}

function renderStepGlyph(status: StudioTaskStep['status']) {
  if (status === 'completed') {
    return (
      <span
        aria-hidden="true"
        className="w-4 h-4 rounded-full bg-white text-black flex items-center justify-center shrink-0 mt-0.5"
      >
        <Check className="w-2.5 h-2.5 stroke-[2.75]" />
      </span>
    );
  }
  if (status === 'active') {
    return (
      <span
        aria-hidden="true"
        className="w-4 h-4 rounded-full border border-white/40 bg-white/10 text-white flex items-center justify-center shrink-0 mt-0.5"
      >
        <Loader2 className="w-2.5 h-2.5 animate-spin" />
      </span>
    );
  }
  if (status === 'failed') {
    return (
      <span
        aria-hidden="true"
        className="w-4 h-4 rounded-full border border-red-400/50 bg-red-950/40 text-red-300 flex items-center justify-center shrink-0 mt-0.5"
      >
        <AlertCircle className="w-2.5 h-2.5" />
      </span>
    );
  }
  if (status === 'cancelled') {
    return (
      <span
        aria-hidden="true"
        className="w-4 h-4 rounded-full border border-white/15 bg-black/50 text-zinc-500 flex items-center justify-center shrink-0 mt-0.5"
      >
        <Ban className="w-2.5 h-2.5" />
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className="w-4 h-4 flex items-center justify-center shrink-0 mt-0.5 text-zinc-600"
    >
      <Circle className="w-2.5 h-2.5" />
    </span>
  );
}

export const AiLiveProgress: React.FC<AiLiveProgressProps> = ({
  task,
  isLoading = false,
  defaultMode = 'task',
  agentName,
  fallbackLabel,
  fallbackSteps,
  compact = false,
  cancelling = false,
  onCancel,
  onDismiss,
  onRetry,
  onOpenArtifact,
  className = '',
}) => {
  const status = task?.status ?? (isLoading ? 'running' : null);

  // Auto-hide once task completes cleanly and caller is no longer loading
  if (!status || (status === 'completed' && !isLoading)) {
    return null;
  }

  const mode: StudioTaskMode = task?.mode || defaultMode;
  const resolvedAgentName = task?.agentName || agentName || 'AI Assistant';
  const rawProgress =
    typeof task?.progress === 'number'
      ? Math.max(0, Math.min(100, Math.round(task.progress)))
      : isLoading
      ? 8
      : 0;
  const isActive = status === 'running' || status === 'queued' || isLoading;
  const isCancelled = status === 'cancelled';
  const isFailed = status === 'failed';

  const activityLine =
    task?.activity ||
    task?.stage ||
    fallbackLabel ||
    (mode === 'chat' ? `${resolvedAgentName} is responding...` : 'Working on your request...');

  const steps: StudioTaskStep[] =
    task?.steps && task.steps.length > 0
      ? task.steps
      : isActive && fallbackSteps && fallbackSteps.length > 0
      ? fallbackSteps.map((label, idx) => ({
          id: `fallback-${idx}`,
          label,
          status: idx === 0 ? 'active' : 'pending',
        }))
      : [];

  const artifacts = task?.artifacts || [];

  // CHAT MODE: Compact progress bar + percentage + cancel button (no timeline clutter)
  if (mode === 'chat') {
    if (isCancelled || isFailed) {
      return (
        <div
          role="status"
          aria-live="polite"
          className={`rounded-xl border ${
            isFailed ? 'border-red-500/35 bg-red-950/20' : 'border-white/15 bg-[#09090B]'
          } px-3 py-2.5 flex items-center justify-between gap-2.5 ${className}`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {isFailed ? (
              <AlertCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
            ) : (
              <Ban className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
            )}
            <p className={`text-xs truncate ${isFailed ? 'text-red-200' : 'text-zinc-300'}`}>
              {isCancelled
                ? `${resolvedAgentName} response cancelled.`
                : task?.error || `${resolvedAgentName} could not finish the response.`}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="min-h-[30px] px-2.5 rounded-lg border border-white/15 bg-[#121215] text-[11px] font-medium text-white hover:border-white/35 inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Retry</span>
              </button>
            )}
            {onDismiss && (
              <button
                type="button"
                onClick={onDismiss}
                aria-label="Dismiss status"
                className="min-h-[30px] w-7 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 inline-flex items-center justify-center"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      );
    }

    return (
      <div
        role="status"
        aria-live="polite"
        className={`rounded-xl border border-white/15 bg-[#09090B] ${
          compact ? 'px-3 py-2' : 'px-3.5 py-2.5'
        } space-y-2 ${className}`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Loader2 className="w-3.5 h-3.5 text-white animate-spin shrink-0" />
            <span className="text-xs font-medium text-zinc-100 truncate">
              {activityLine}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-[11px] font-mono text-zinc-300 tabular-nums">
              {rawProgress}%
            </span>
            {onCancel && isActive && (
              <button
                type="button"
                onClick={onCancel}
                disabled={cancelling}
                aria-label={`Cancel ${resolvedAgentName}`}
                className="min-h-[28px] px-2 rounded-lg border border-white/15 bg-[#111114] text-[11px] text-zinc-300 hover:text-white hover:border-white/35 disabled:opacity-40 inline-flex items-center gap-1 transition-colors"
              >
                <X className="w-3 h-3" />
                <span>{cancelling ? 'Stopping' : 'Cancel'}</span>
              </button>
            )}
          </div>
        </div>

        <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
          <div
            className="h-full rounded-full bg-white transition-[width] duration-300 ease-out"
            style={{ width: `${Math.max(4, rawProgress)}%` }}
          />
        </div>
      </div>
    );
  }

  // TASK MODE: Detailed Claude-style Live Activity Timeline
  const headerStateLabel = isCancelled
    ? 'Cancelled'
    : isFailed
    ? 'Failed'
    : 'Working';

  return (
    <div
      role="status"
      aria-live="polite"
      className={`rounded-2xl border ${
        isFailed ? 'border-red-500/35 bg-[#09090B]' : 'border-white/15 bg-[#09090B]'
      } ${compact ? 'p-3 space-y-2.5' : 'p-3.5 sm:p-4 space-y-3'} ${className}`}
    >
      {/* Header Row */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {isActive ? (
            <Loader2 className="w-4 h-4 text-white animate-spin shrink-0" />
          ) : isFailed ? (
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
          ) : (
            <Ban className="w-4 h-4 text-zinc-400 shrink-0" />
          )}
          <div className="min-w-0">
            <p className="text-xs font-semibold text-white truncate">
              {resolvedAgentName} — {headerStateLabel}
            </p>
            <p className="text-[11px] text-zinc-400 truncate mt-0.5">{activityLine}</p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="text-xs font-mono text-zinc-200 tabular-nums">
            {rawProgress}%
          </span>
          {onCancel && isActive && (
            <button
              type="button"
              onClick={onCancel}
              disabled={cancelling}
              aria-label={`Cancel ${resolvedAgentName} task`}
              className="min-h-[32px] px-2.5 rounded-lg border border-white/15 bg-[#121215] text-[11px] font-medium text-zinc-200 hover:text-white hover:border-white/40 disabled:opacity-40 inline-flex items-center gap-1 transition-colors"
            >
              <X className="w-3 h-3" />
              <span>{cancelling ? 'Stopping...' : 'Cancel'}</span>
            </button>
          )}
          {!isActive && onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="min-h-[32px] px-2.5 rounded-lg border border-white/20 bg-white text-black text-[11px] font-semibold hover:bg-zinc-200 inline-flex items-center gap-1"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Retry</span>
            </button>
          )}
          {!isActive && onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Dismiss activity log"
              className="min-h-[32px] w-8 rounded-lg border border-white/10 text-zinc-400 hover:text-white hover:bg-white/10 inline-flex items-center justify-center"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Animated Monochrome Progress Bar */}
      <div className="space-y-1">
        <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
          <div
            className={`h-full rounded-full transition-[width] duration-300 ease-out ${
              isFailed ? 'bg-red-400' : isCancelled ? 'bg-zinc-500' : 'bg-white'
            }`}
            style={{ width: `${Math.max(4, rawProgress)}%` }}
          />
        </div>
      </div>

      {/* Chronological Activity Steps */}
      {steps.length > 0 && (
        <ul className={`space-y-1.5 ${compact ? 'max-h-36 overflow-y-auto pr-1' : ''}`}>
          {steps.map((step) => {
            const labelTone =
              step.status === 'completed'
                ? 'text-zinc-300'
                : step.status === 'active'
                ? 'text-white font-medium'
                : step.status === 'failed'
                ? 'text-red-300'
                : step.status === 'cancelled'
                ? 'text-zinc-500 line-through'
                : 'text-zinc-500';
            return (
              <li key={step.id} className="flex items-start gap-2 text-xs leading-snug">
                {renderStepGlyph(step.status)}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-1.5">
                    <span className={labelTone}>{step.label}</span>
                    {step.agentName && step.agentName !== resolvedAgentName && (
                      <span className="text-[10px] font-mono text-zinc-500">
                        [{step.agentName}]
                      </span>
                    )}
                  </div>
                  {step.detail && (
                    <p className="text-[11px] text-zinc-500 truncate mt-0.5">{step.detail}</p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {/* Touched Files / Generated Artifacts */}
      {artifacts.length > 0 && (
        <div className="pt-2 border-t border-white/10 flex flex-wrap items-center gap-1.5">
          {artifacts.slice(-6).map((artifact, idx) => {
            const inner = (
              <>
                {renderArtifactIcon(artifact.kind)}
                <span className="truncate max-w-[160px] text-zinc-200">{artifact.label}</span>
                {artifact.action && (
                  <span className="text-[10px] font-mono text-zinc-500 uppercase">
                    {artifact.action}
                  </span>
                )}
              </>
            );
            if (onOpenArtifact) {
              return (
                <button
                  key={`${artifact.kind}-${artifact.id || artifact.label}-${idx}`}
                  type="button"
                  onClick={() => onOpenArtifact(artifact)}
                  className="min-h-[26px] px-2 py-0.5 rounded-lg border border-white/12 bg-[#050505] hover:border-white/35 text-[11px] inline-flex items-center gap-1.5 transition-colors"
                >
                  {inner}
                </button>
              );
            }
            return (
              <span
                key={`${artifact.kind}-${artifact.id || artifact.label}-${idx}`}
                className="min-h-[26px] px-2 py-0.5 rounded-lg border border-white/12 bg-[#050505] text-[11px] inline-flex items-center gap-1.5"
              >
                {inner}
              </span>
            );
          })}
        </div>
      )}

      {/* Terminal Error / Cancellation Message */}
      {(isFailed || isCancelled) && task?.error && (
        <div
          className={`rounded-xl px-3 py-2 text-[11px] leading-relaxed border ${
            isFailed
              ? 'border-red-500/30 bg-red-950/25 text-red-200'
              : 'border-white/12 bg-[#050505] text-zinc-300'
          }`}
        >
          {task.error}
        </div>
      )}
    </div>
  );
};
