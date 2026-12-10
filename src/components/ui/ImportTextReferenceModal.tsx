import React, { useEffect, useState } from 'react';
import { ArrowUpRight, FileText, Loader2 } from 'lucide-react';
import { useStudio } from '../../context/StudioContext.tsx';
import type { ReferenceCategory, ReferenceItem } from '../../types/studio.ts';
import { StudioModal } from './StudioPrimitives.tsx';

const TEXT_IMPORT_CATEGORIES: ReferenceCategory[] = [
  'Research Documents',
  'Articles',
  'Transcripts',
  'Code & Web',
  'Other References',
];

interface ImportTextReferenceModalProps {
  open: boolean;
  onClose: () => void;
  defaultProjectId?: string;
  initialTitle?: string;
  initialContent?: string;
  initialDescription?: string;
  onSaved?: (item: ReferenceItem) => void;
  onOpenExisting?: (referenceId: string) => void;
}

export const ImportTextReferenceModal: React.FC<ImportTextReferenceModalProps> = ({
  open,
  onClose,
  defaultProjectId,
  initialTitle = '',
  initialContent = '',
  initialDescription = '',
  onSaved,
  onOpenExisting,
}) => {
  const { store, importTextReference } = useStudio();

  const [title, setTitle] = useState(initialTitle);
  const [content, setContent] = useState(initialContent);
  const [description, setDescription] = useState(initialDescription);
  const [category, setCategory] = useState<ReferenceCategory>('Research Documents');
  const [tagsInput, setTagsInput] = useState('');
  const [projectId, setProjectId] = useState(defaultProjectId || '');
  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState('');
  const [duplicateItem, setDuplicateItem] = useState<{ id: string; title: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    setTitle(initialTitle);
    setContent(initialContent);
    setDescription(initialDescription);
    setCategory('Research Documents');
    setTagsInput('');
    setProjectId(defaultProjectId || '');
    setErrorText('');
    setDuplicateItem(null);
    setSubmitting(false);
  }, [open, defaultProjectId, initialTitle, initialContent, initialDescription]);

  const activeProjects = store.projects.filter((p) => !p.archivedAt);

  const handleSubmit = async (allowDuplicate = false) => {
    const cleanTitle = title.trim();
    const cleanContent = content.trim();
    if (!cleanTitle) {
      setErrorText('Please enter a reference title.');
      return;
    }
    if (!cleanContent) {
      setErrorText('Please paste or type text content to save.');
      return;
    }

    setSubmitting(true);
    setErrorText('');
    setDuplicateItem(null);

    const parsedTags = tagsInput
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    const outcome = await importTextReference({
      title: cleanTitle,
      content: cleanContent,
      description: description.trim() || undefined,
      category,
      folderLabel: parsedTags[0] || 'Note',
      tags: parsedTags,
      projectId: projectId || undefined,
      creator: 'CEO / Text Import',
      allowDuplicate,
    });

    setSubmitting(false);

    if (!outcome.ok || !outcome.item) {
      if (outcome.existingId) {
        setDuplicateItem({
          id: outcome.existingId,
          title: outcome.existingItem?.title || cleanTitle,
        });
      }
      setErrorText(outcome.error || 'Failed to save reference.');
      return;
    }

    onSaved?.(outcome.item);
    onClose();
  };

  return (
    <StudioModal
      open={open}
      onClose={onClose}
      title="Import from Text"
      subtitle="Save pasted notes, research, definitions, or excerpts directly into the centralized Reference Library."
      maxWidth="max-w-lg"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSubmit(false);
        }}
        className="space-y-3.5"
      >
        <div>
          <label className="block text-xs text-zinc-400 mb-1">
            Reference Title <span className="text-zinc-500">*</span>
          </label>
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Carl Rogers — Person-Centered Therapy"
            className="w-full min-h-[42px] bg-[#050507] border border-white/15 rounded-xl px-3 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/40"
          />
        </div>

        <div>
          <label className="block text-xs text-zinc-400 mb-1">
            Text Content <span className="text-zinc-500">*</span>
          </label>
          <textarea
            required
            rows={6}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="Paste notes, research, definitions, excerpts, or other reference material..."
            className="w-full bg-[#050507] border border-white/15 rounded-xl p-3 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/40 resize-y min-h-[130px]"
          />
        </div>

        <div>
          <label className="block text-xs text-zinc-400 mb-1">Description (Optional)</label>
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Short summary for search and quick previews"
            className="w-full min-h-[40px] bg-[#050507] border border-white/15 rounded-xl px-3 text-xs sm:text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/40"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-zinc-400 mb-1">Category (Optional)</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as ReferenceCategory)}
              className="w-full min-h-[42px] bg-[#050507] border border-white/15 rounded-xl px-2.5 text-xs sm:text-sm text-white"
            >
              {TEXT_IMPORT_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1">Labels / Tags (Optional)</label>
            <input
              type="text"
              value={tagsInput}
              onChange={(e) => setTagsInput(e.target.value)}
              placeholder="e.g. Psychology, Carl Rogers"
              className="w-full min-h-[42px] bg-[#050507] border border-white/15 rounded-xl px-3 text-xs sm:text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/40"
            />
          </div>
        </div>

        {activeProjects.length > 0 && (
          <div>
            <label className="block text-xs text-zinc-400 mb-1">Linked Project (Optional)</label>
            <select
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="w-full min-h-[40px] bg-[#050507] border border-white/15 rounded-xl px-2.5 text-xs sm:text-sm text-white"
            >
              <option value="">Global Library (All projects)</option>
              {activeProjects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </div>
        )}

        {errorText && (
          <div className="rounded-xl border border-amber-400/35 bg-amber-950/25 px-3 py-2.5 text-xs text-amber-200 space-y-2">
            <p>{errorText}</p>
            {duplicateItem && (
              <div className="flex flex-wrap items-center gap-2">
                {onOpenExisting && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenExisting(duplicateItem.id);
                    }}
                    className="px-3 py-1 rounded-full bg-white text-black font-semibold inline-flex items-center gap-1"
                  >
                    <span>Open Existing</span>
                    <ArrowUpRight className="w-3 h-3" />
                  </button>
                )}
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleSubmit(true)}
                  className="px-3 py-1 rounded-full border border-white/25 text-white hover:bg-white/10"
                >
                  Save Copy Anyway
                </button>
              </div>
            )}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/10">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] px-4 rounded-xl border border-white/15 text-xs text-zinc-300 hover:text-white"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || !title.trim() || !content.trim()}
            className="min-h-[42px] px-5 rounded-xl bg-white text-black text-xs font-semibold hover:bg-zinc-200 disabled:opacity-40 inline-flex items-center gap-2"
          >
            {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
            <span>{submitting ? 'Saving...' : 'Save to Library'}</span>
          </button>
        </div>
      </form>
    </StudioModal>
  );
};
