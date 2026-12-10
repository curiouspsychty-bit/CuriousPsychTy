import React, { useEffect, useMemo, useState } from 'react';
import { Bot, Clapperboard, Loader2, Send, Sparkles, Trash2 } from 'lucide-react';
import { useStudio } from '../../context/StudioContext.tsx';
import type { ChatMessage } from '../../types/studio.ts';
import { createId, formatRelativeDate } from '../../utils/studioUtils.ts';
import { AiLiveProgress } from '../ui/AiLiveProgress.tsx';
import { StudioModal } from '../ui/StudioPrimitives.tsx';

interface StoryboardAiSheetProps {
  open: boolean;
  initialMode: 'generate_script' | 'chat';
  activeProjectId: string | null;
  styleDirection: string;
  onStyleDirectionChange: (val: string) => void;
  onScenesGenerated: (scriptId: string) => void;
  onClose: () => void;
}

export const StoryboardAiSheet: React.FC<StoryboardAiSheetProps> = ({
  open,
  initialMode,
  activeProjectId,
  styleDirection,
  onStyleDirectionChange,
  onScenesGenerated,
  onClose,
}) => {
  const {
    store,
    appendGeneratedScenes,
    createConversation,
    appendConversationMessages,
    clearConversationMessages,
    syncLatestStoreFromServer,
    getTaskById,
    cancelTask,
    cancellingTaskIds,
    registerTaskAbortController,
    unregisterTaskAbortController,
  } = useStudio();

  const [mode, setMode] = useState<'generate_script' | 'chat'>(initialMode);

  const availableScripts = useMemo(
    () =>
      store.scripts.filter(
        (s) => !s.archivedAt && (!activeProjectId || !s.projectId || s.projectId === activeProjectId)
      ),
    [store.scripts, activeProjectId]
  );

  const [genScriptId, setGenScriptId] = useState<string>('');
  const [genLoading, setGenLoading] = useState(false);
  const [genError, setGenError] = useState('');
  const [genTaskId, setGenTaskId] = useState<string | null>(null);
  const [dismissedGenTaskId, setDismissedGenTaskId] = useState<string | null>(null);

  // Dedicated Storyboard AI conversation isolated by agentRole === 'storyboard' + activeProjectId
  const storyboardConversation = useMemo(() => {
    const candidates = store.conversations.filter(
      (c) => (c.agentRole || (c.contextType === 'Storyboard Context' ? 'storyboard' : undefined)) === 'storyboard'
    );
    if (activeProjectId) {
      return candidates.find((c) => c.projectId === activeProjectId) || null;
    }
    return candidates.find((c) => !c.projectId) || candidates[0] || null;
  }, [store.conversations, activeProjectId]);

  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState('');
  const [chatTaskId, setChatTaskId] = useState<string | null>(null);
  const [dismissedChatTaskId, setDismissedChatTaskId] = useState<string | null>(null);

  const genTask = genTaskId ? getTaskById(genTaskId) : undefined;
  const chatTask = chatTaskId ? getTaskById(chatTaskId) : undefined;

  useEffect(() => {
    if (open) {
      setMode(initialMode);
      setGenError('');
      setChatError('');
      if (!genScriptId || !availableScripts.some((s) => s.id === genScriptId)) {
        setGenScriptId(availableScripts[0]?.id || '');
      }
    }
  }, [open, initialMode, availableScripts, genScriptId]);

  const handleGenerateFromScript = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetScript = store.scripts.find((s) => s.id === genScriptId);
    if (!targetScript) return;
    const taskId = createId('tsk');
    const controller = new AbortController();
    registerTaskAbortController(taskId, controller);
    setGenTaskId(taskId);
    setDismissedGenTaskId(null);
    setGenLoading(true);
    setGenError('');

    try {
      const res = await fetch('/api/gemini/storyboard-generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          taskId,
          scriptId: targetScript.id,
          scriptTitle: targetScript.title,
          scriptContent: targetScript.content,
          visualStyleNotes: styleDirection,
          projectId: activeProjectId || targetScript.projectId,
          persistOnServer: true,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        scenes?: Array<{
          title?: string;
          durationSec?: number;
          narration: string;
          visualDescription: string;
          characterOrObject: string;
          cameraAngle?: string;
          cameraMovement: string;
          composition?: string;
          lighting?: string;
          animationDirection: string;
          transition: string;
          productionNotes: string;
        }>;
        savedScenes?: Array<unknown>;
        cancelled?: boolean;
        error?: string;
      };

      if (res.status === 499 || data.cancelled) {
        return;
      }

      if (!res.ok || data.error) {
        setGenError(data.error || `Generation failed (${res.status})`);
      } else if (data.savedScenes && data.savedScenes.length > 0) {
        await syncLatestStoreFromServer();
        onScenesGenerated(targetScript.id);
        onClose();
      } else if (data.scenes && data.scenes.length > 0) {
        appendGeneratedScenes(
          data.scenes,
          activeProjectId || targetScript.projectId,
          targetScript.id
        );
        onScenesGenerated(targetScript.id);
        onClose();
      } else {
        setGenError('No scenes were returned.');
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setGenError((err as Error).message || 'Storyboard generation error.');
      }
    } finally {
      unregisterTaskAbortController(taskId);
      setGenLoading(false);
    }
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    const prompt = chatInput.trim();
    if (!prompt || chatLoading) return;

    const conv =
      storyboardConversation ||
      createConversation({
        title: activeProjectId ? 'Project Storyboard AI' : 'Storyboard AI Assistant',
        agentRole: 'storyboard',
        contextType: 'Storyboard Context',
        projectId: activeProjectId || undefined,
        skipSelect: true,
      });

    const userMsg: ChatMessage = {
      id: createId('msg'),
      role: 'user',
      content: prompt,
      createdAt: new Date().toISOString(),
    };
    const asstId = createId('msg');
    const taskId = createId('tsk');
    const controller = new AbortController();
    registerTaskAbortController(taskId, controller);

    appendConversationMessages(conv.id, [userMsg]);
    setChatInput('');
    setChatTaskId(taskId);
    setDismissedChatTaskId(null);
    setChatLoading(true);
    setChatError('');

    try {
      const historyPayload = [...conv.messages, userMsg].map((m) => ({
        role: m.role,
        content: m.content,
      }));
      const res = await fetch('/api/gemini/storyboard-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          taskId,
          conversationId: conv.id,
          projectId: activeProjectId || undefined,
          messages: historyPayload,
          userMessageText: prompt,
          clientUserMsgId: userMsg.id,
          assistantMsgId: asstId,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        text?: string;
        usage?: ChatMessage['usage'];
        cancelled?: boolean;
        error?: string;
      };
      if (res.status === 499 || data.cancelled) {
        return;
      }
      if (!res.ok || !data.text) {
        setChatError(data.error || `Storyboard AI failed (${res.status}).`);
      } else {
        appendConversationMessages(conv.id, [
          {
            id: asstId,
            role: 'assistant',
            content: data.text,
            usage: data.usage,
            createdAt: new Date().toISOString(),
          },
        ]);
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setChatError((err as Error).message || 'Could not reach Storyboard AI.');
      }
    } finally {
      unregisterTaskAbortController(taskId);
      setChatLoading(false);
    }
  };

  return (
    <StudioModal
      open={open}
      onClose={onClose}
      title="Storyboard AI Director"
      subtitle="Optional AI scene generation and dedicated Storyboard AI conversation"
      maxWidth="max-w-lg"
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#070709] border border-white/10">
          <button
            type="button"
            onClick={() => setMode('generate_script')}
            className={`min-h-[40px] px-3 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors ${
              mode === 'generate_script' ? 'bg-white text-black' : 'text-zinc-400 hover:text-white'
            }`}
          >
            <Clapperboard className="w-3.5 h-3.5" />
            <span>Generate from Script</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('chat')}
            className={`min-h-[40px] px-3 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors ${
              mode === 'chat' ? 'bg-white text-black' : 'text-zinc-400 hover:text-white'
            }`}
          >
            <Bot className="w-3.5 h-3.5" />
            <span>Storyboard AI Chat</span>
          </button>
        </div>

        {mode === 'generate_script' ? (
          <form onSubmit={handleGenerateFromScript} className="space-y-3.5">
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">Source Script</label>
              {availableScripts.length === 0 ? (
                <p className="text-xs text-amber-200 bg-amber-950/30 border border-amber-500/30 rounded-xl p-3">
                  No active scripts found. Create a script in Script Lab first, or add storyboard scenes manually without AI.
                </p>
              ) : (
                <select
                  value={genScriptId}
                  onChange={(e) => setGenScriptId(e.target.value)}
                  className="w-full min-h-[44px] bg-[#050505] border border-white/15 rounded-xl px-3.5 text-sm text-white"
                >
                  {availableScripts.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Visual & Pacing Direction
              </label>
              <textarea
                rows={3}
                value={styleDirection}
                onChange={(e) => onStyleDirectionChange(e.target.value)}
                placeholder="Minimalist monochrome silhouettes, high-contrast rim light..."
                className="w-full bg-[#050505] border border-white/15 rounded-xl p-3 text-sm text-white"
              />
            </div>

            <p className="text-[11px] text-zinc-500 leading-relaxed">
              New AI scenes are appended safely without overwriting your manual scenes or uploaded images.
            </p>

            {(genLoading ||
              (genTask &&
                (genTask.status === 'failed' || genTask.status === 'cancelled') &&
                genTask.id !== dismissedGenTaskId)) && (
              <AiLiveProgress
                task={genTask}
                isLoading={genLoading}
                defaultMode="task"
                agentName="Storyboard AI"
                fallbackLabel="Analyzing script for scenes..."
                fallbackSteps={[
                  'Reading script and visual notes',
                  'Generating shot breakdown',
                  'Saving new storyboard scenes',
                ]}
                compact
                cancelling={Boolean(genTaskId && cancellingTaskIds[genTaskId])}
                onCancel={genTaskId ? () => void cancelTask(genTaskId) : undefined}
                onDismiss={() => setDismissedGenTaskId(genTaskId)}
              />
            )}

            {genError && <p className="text-xs text-red-300">{genError}</p>}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-4 rounded-xl border border-white/15 text-xs text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={genLoading || !genScriptId}
                className="min-h-[44px] px-5 rounded-xl bg-white text-black text-xs font-semibold hover:bg-zinc-200 disabled:opacity-40 inline-flex items-center gap-2"
              >
                {genLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                <span>{genLoading ? 'Generating Scenes...' : 'Generate Scenes'}</span>
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-[11px] text-zinc-400">
              <span>Dedicated Storyboard AI · Shares active project scripts & references</span>
              {storyboardConversation && storyboardConversation.messages.length > 0 && (
                <button
                  type="button"
                  onClick={() => clearConversationMessages(storyboardConversation.id)}
                  className="text-zinc-400 hover:text-red-300 inline-flex items-center gap-1"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Clear</span>
                </button>
              )}
            </div>

            <div className="h-64 overflow-y-auto rounded-xl border border-white/12 bg-[#060608] p-3 space-y-2.5">
              {!storyboardConversation || storyboardConversation.messages.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center px-4 space-y-2">
                  <Bot className="w-5 h-5 text-zinc-500" />
                  <p className="text-xs text-zinc-400">
                    Ask Storyboard AI to suggest visual metaphors, camera angles, pacing, or scene transitions for your project.
                  </p>
                </div>
              ) : (
                storyboardConversation.messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`rounded-xl px-3 py-2 text-xs leading-relaxed ${
                      msg.role === 'user'
                        ? 'bg-white text-black ml-6 font-medium'
                        : 'bg-[#121216] border border-white/10 text-zinc-200 mr-4 whitespace-pre-wrap'
                    }`}
                  >
                    <p>{msg.content}</p>
                    <span
                      className={`block text-[10px] mt-1 ${
                        msg.role === 'user' ? 'text-zinc-600' : 'text-zinc-500'
                      }`}
                    >
                      {formatRelativeDate(msg.createdAt)}
                    </span>
                  </div>
                ))
              )}
            </div>

            {(chatLoading ||
              (chatTask &&
                (chatTask.status === 'failed' || chatTask.status === 'cancelled') &&
                chatTask.id !== dismissedChatTaskId)) && (
              <AiLiveProgress
                task={chatTask}
                isLoading={chatLoading}
                defaultMode="chat"
                agentName="Storyboard AI"
                fallbackLabel="Storyboard AI is responding..."
                compact
                cancelling={Boolean(chatTaskId && cancellingTaskIds[chatTaskId])}
                onCancel={chatTaskId ? () => void cancelTask(chatTaskId) : undefined}
                onDismiss={() => setDismissedChatTaskId(chatTaskId)}
              />
            )}

            {chatError && <p className="text-xs text-red-300">{chatError}</p>}

            <form onSubmit={handleSendChat} className="flex items-center gap-2">
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Ask Storyboard AI about framing, lighting, or pacing..."
                className="flex-1 min-h-[44px] bg-[#050505] border border-white/15 rounded-xl px-3.5 text-xs text-white placeholder:text-zinc-500"
              />
              <button
                type="submit"
                disabled={chatLoading || !chatInput.trim()}
                aria-label="Send message to Storyboard AI"
                className="min-h-[44px] min-w-[44px] rounded-xl bg-white text-black flex items-center justify-center hover:bg-zinc-200 disabled:opacity-40"
              >
                {chatLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              </button>
            </form>
          </div>
        )}
      </div>
    </StudioModal>
  );
};
