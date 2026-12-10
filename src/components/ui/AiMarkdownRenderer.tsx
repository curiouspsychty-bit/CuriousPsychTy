import React, { useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import rehypeHighlight from 'rehype-highlight';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import 'katex/dist/katex.min.css';
import { Check, Copy, ExternalLink, Star } from 'lucide-react';
import { isSafeHttpUrl, isSafeImageSrc } from '../../utils/studioUtils.ts';
import { copyAiText, copyRawToClipboard, type SmartCopyMode } from '../../utils/smartCopy.ts';

/**
 * Custom rehype-sanitize schema extending defaultSchema for KaTeX MathML/HTML output
 * while strictly blocking unsafe tags (<script>, <iframe>, <object>, etc.),
 * inline event handlers (on*), and unsafe URI schemes.
 */
const KATEX_SAFE_SCHEMA = {
  ...defaultSchema,
  tagNames: [
    ...(defaultSchema.tagNames || []),
    'math',
    'semantics',
    'mrow',
    'mi',
    'mo',
    'mn',
    'ms',
    'mtext',
    'mspace',
    'msup',
    'msub',
    'msubsup',
    'mfrac',
    'msqrt',
    'mroot',
    'mover',
    'munder',
    'munderover',
    'mtable',
    'mtr',
    'mtd',
    'mstyle',
    'merror',
    'mpadded',
    'mphantom',
    'menclose',
    'annotation',
    'annotation-xml',
    'svg',
    'path',
    'line',
    'rect',
    'g',
  ],
  attributes: {
    ...defaultSchema.attributes,
    '*': [...(defaultSchema.attributes?.['*'] || []), 'className', 'ariaHidden'],
    span: [...(defaultSchema.attributes?.span || []), 'style', 'ariaHidden', 'className'],
    div: [...(defaultSchema.attributes?.div || []), 'style', 'className'],
    math: ['xmlns', 'display'],
    annotation: ['encoding'],
    'annotation-xml': ['encoding'],
    svg: ['xmlns', 'width', 'height', 'viewBox', 'preserveAspectRatio'],
    path: ['d', 'fill', 'stroke', 'strokeWidth'],
    line: ['x1', 'y1', 'x2', 'y2', 'stroke', 'strokeWidth'],
    rect: ['x', 'y', 'width', 'height', 'fill'],
    input: ['type', 'checked', 'disabled'],
    code: ['className'],
    pre: ['className'],
    th: ['align'],
    td: ['align'],
  },
};

/**
 * Transforms raw stored Markdown (without mutating the stored message) so that:
 * 1. Fenced code blocks & inline code spans are untouched.
 * 2. Progressive streaming with unclosed code fences renders cleanly without breaking the rest of the UI.
 * 3. LaTeX delimiters \( ... \) and \[ ... \] are converted to $ ... $ and $$ ... $$ for remark-math + KaTeX.
 * 4. Ordinary currency tokens like "$50 and $100" are protected so they render as literal text, not math.
 */
export function preprocessMarkdownForDisplay(raw: string, streaming = false): string {
  if (!raw) return '';
  let text = raw.replace(/\r\n/g, '\n');

  // If actively streaming and a fenced code block (``` or ~~~) is currently unclosed,
  // close it temporarily for display without mutating stored chat history.
  if (streaming) {
    let openFenceChar: '`' | '~' | null = null;
    let openFenceLen = 0;
    const lines = text.split('\n');
    for (const line of lines) {
      const m = line.match(/^[ \t]{0,3}(`{3,}|~{3,})(.*)$/);
      if (!m) continue;
      const marker = m[1];
      const trailing = m[2] || '';
      const ch = marker[0] as '`' | '~';
      if (!openFenceChar) {
        // CommonMark: backtick info strings cannot contain backticks
        if (ch === '`' && trailing.includes('`')) continue;
        openFenceChar = ch;
        openFenceLen = marker.length;
      } else if (ch === openFenceChar && marker.length >= openFenceLen && trailing.trim() === '') {
        openFenceChar = null;
        openFenceLen = 0;
      }
    }
    if (openFenceChar) {
      text += `\n${openFenceChar.repeat(openFenceLen)}`;
    }
  }

  // Split out fenced code blocks (```...``` or ~~~...~~~) and inline backtick spans (`...`)
  const codePlaceholders: string[] = [];
  const protectCode = (match: string): string => {
    const idx = codePlaceholders.length;
    codePlaceholders.push(match);
    return `@@STUDIO_CODE_${idx}@@`;
  };

  // Protect fenced code blocks first
  text = text.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, protectCode);
  // Protect multi-backtick & single-backtick inline code spans
  text = text.replace(/(`+)([^\n`]|[^`\n][\s\S]*?[^`\n])\1/g, protectCode);
  // Also protect trivial 1-char inline code spans like `a`
  text = text.replace(/`[^`\n]+`/g, protectCode);

  // Protect standalone prose currency amounts (e.g. "$50 and $100", "$50–$100", "$50, $100") before LaTeX delimiter conversion
  text = text.replace(/(?<!\\)\$([^$\n]{1,120})(?<!\\)\$/g, (full, inner: string) => {
    const looksLikeCurrencyPair =
      /^\d/.test(inner) &&
      /[\s,–\-(]$/.test(inner) &&
      !/[=^_\\{}<>]/.test(inner);
    if (looksLikeCurrencyPair) {
      return `\\$${inner}\\$`;
    }
    return full;
  });

  // Convert display LaTeX \[ ... \] -> $$ ... $$
  text = text.replace(/(?<!\\)\\\[([\s\S]*?)(?<!\\)\\\]/g, (_m, inner: string) => {
    const trimmed = inner.trim();
    if (!trimmed) return _m;
    return `\n$$\n${trimmed}\n$$\n`;
  });

  // Convert inline LaTeX \( ... \) -> $ ... $
  text = text.replace(/(?<!\\)\\\(([^\n]*?)(?<!\\)\\\)/g, (_m, inner: string) => {
    const trimmed = inner.trim();
    if (!trimmed) return _m;
    return `$${trimmed}$`;
  });

  // Restore protected code blocks & inline code spans verbatim
  text = text.replace(/@@STUDIO_CODE_(\d+)@@/g, (_m, idxStr: string) => {
    return codePlaceholders[Number(idxStr)] ?? '';
  });

  return text;
}

/**
 * Recursively extracts plain text from React nodes so Copy Code works cleanly
 * even when rehype-highlight wraps code tokens in nested <span> elements.
 */
function extractTextFromReactNode(node: React.ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractTextFromReactNode).join('');
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractTextFromReactNode(node.props.children);
  }
  return '';
}

/**
 * Strict URL transform for react-markdown: rejects javascript:, vbscript:, data: (non-image), etc.
 */
export function safeMarkdownUrlTransform(url: string, key?: string): string {
  const trimmed = String(url || '').trim();
  if (!trimmed) return '';
  if (key === 'src') {
    return isSafeImageSrc(trimmed) ? trimmed : '';
  }
  return isSafeHttpUrl(trimmed) ? trimmed : '';
}

interface CopyCodeButtonProps {
  codeText: string;
}

const CopyCodeButton: React.FC<CopyCodeButtonProps> = ({ codeText }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const ok = await copyRawToClipboard(codeText);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      className="px-2 py-1 rounded-md border border-white/15 bg-[#121216] hover:bg-white hover:text-black text-[11px] font-mono text-zinc-300 inline-flex items-center gap-1 transition-colors"
      aria-label="Copy code block"
    >
      {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
      <span>{copied ? 'Copied' : 'Copy Code'}</span>
    </button>
  );
};

export interface AiMarkdownRendererProps {
  content: string;
  streaming?: boolean;
  compact?: boolean;
  showCopyButton?: boolean;
  copyRawMarkdown?: boolean;
  copyMode?: SmartCopyMode;
  variant?: 'default' | 'assistant' | 'script';
  className?: string;
}

export const AiMarkdownRenderer: React.FC<AiMarkdownRendererProps> = ({
  content,
  streaming = false,
  compact = false,
  showCopyButton = false,
  copyRawMarkdown = false,
  copyMode = 'general',
  variant = 'default',
  className = '',
}) => {
  const [copiedAll, setCopiedAll] = useState(false);

  const processed = useMemo(
    () => preprocessMarkdownForDisplay(content, streaming),
    [content, streaming]
  );

  const handleCopyResponse = async () => {
    const ok = copyRawMarkdown
      ? await copyRawToClipboard(content)
      : await copyAiText(content, { mode: copyMode });
    if (ok) {
      setCopiedAll(true);
      window.setTimeout(() => setCopiedAll(false), 1800);
    }
  };

  return (
    <div className={`ai-markdown-wrapper relative min-w-0 max-w-full ${className}`}>
      {showCopyButton && content.trim().length > 0 && (
        <div className="flex justify-end mb-2">
          <button
            type="button"
            onClick={handleCopyResponse}
            className="px-2 py-1 rounded-md border border-white/12 bg-[#0B0B0E] hover:bg-white hover:text-black text-[11px] font-mono text-zinc-300 inline-flex items-center gap-1 transition-colors"
            aria-label="Copy markdown response"
          >
            {copiedAll ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
            <span>{copiedAll ? 'Copied' : 'Copy Response'}</span>
          </button>
        </div>
      )}

      <div
        className={`ai-markdown-body min-w-0 max-w-full break-words ${
          compact ? 'text-xs sm:text-[13px] leading-relaxed' : 'text-sm leading-relaxed'
        } text-zinc-100`}
      >
        <ReactMarkdown
          urlTransform={safeMarkdownUrlTransform}
          remarkPlugins={[[remarkGfm, { singleTilde: false }], remarkMath]}
          rehypePlugins={[
            [rehypeKatex, { strict: false, throwOnError: false, trust: false }],
            [rehypeHighlight, { detect: false, ignoreMissing: true }],
            [rehypeSanitize, KATEX_SAFE_SCHEMA],
          ]}
          components={{
            h1: ({ children }) => (
              <h1
                className={`${
                  compact ? 'text-base sm:text-lg' : 'text-lg sm:text-xl'
                } font-bold text-white tracking-tight mt-4 first:mt-0 mb-2 pb-1 border-b border-white/12`}
              >
                {children}
              </h1>
            ),
            h2: ({ children }) => (
              <h2
                className={`${
                  compact ? 'text-sm sm:text-base' : 'text-base sm:text-lg'
                } font-bold text-white tracking-tight mt-3.5 first:mt-0 mb-1.5`}
              >
                {children}
              </h2>
            ),
            h3: ({ children }) => (
              <h3
                className={`${
                  compact ? 'text-[13px] sm:text-sm' : 'text-sm sm:text-base'
                } font-semibold text-white mt-3 first:mt-0 mb-1`}
              >
                {children}
              </h3>
            ),
            h4: ({ children }) => (
              <h4 className="text-xs sm:text-[13px] font-semibold uppercase tracking-wide text-zinc-200 mt-3 first:mt-0 mb-1">
                {children}
              </h4>
            ),
            h5: ({ children }) => (
              <h5 className="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-zinc-300 mt-2.5 first:mt-0 mb-1">
                {children}
              </h5>
            ),
            h6: ({ children }) => (
              <h6 className="text-[11px] font-mono uppercase tracking-wider text-zinc-400 mt-2 first:mt-0 mb-0.5">
                {children}
              </h6>
            ),
            p: ({ children }) => (
              <p className="my-2 first:mt-0 last:mb-0 text-zinc-200 leading-relaxed break-words">
                {children}
              </p>
            ),
            strong: ({ children }) => (
              <strong
                className={
                  variant === 'script' ? 'font-medium text-white' : 'font-semibold text-white'
                }
              >
                {children}
              </strong>
            ),
            em: ({ children }) => <em className="italic text-zinc-100">{children}</em>,
            del: ({ children }) => <del className="line-through text-zinc-400">{children}</del>,
            blockquote: ({ children }) =>
              variant === 'assistant' ? (
                <blockquote className="my-3 rounded-xl border border-white/12 bg-[#0B0B0E] px-3.5 py-3 flex items-start gap-2.5 text-[13px] text-zinc-200 leading-relaxed">
                  <Star className="w-4 h-4 text-white fill-white shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1">{children}</div>
                </blockquote>
              ) : (
                <blockquote className="my-2.5 border-l-2 border-white/35 pl-3.5 py-0.5 text-zinc-300 bg-white/[0.03] rounded-r-lg">
                  {children}
                </blockquote>
              ),
            hr: () => <hr className="my-3.5 border-white/12" />,
            ul: ({ children, className: ulClass }) => {
              const isTaskList = ulClass?.includes('contains-task-list');
              return (
                <ul
                  className={`my-2 space-y-1.5 [&_ul]:my-1 [&_ol]:my-1 [&_ul]:list-[circle] [&_ul_ul]:list-[square] ${
                    isTaskList ? 'list-none pl-1' : 'list-disc pl-5 marker:text-zinc-400'
                  }`}
                >
                  {children}
                </ul>
              );
            },
            ol: ({ children }) =>
              variant === 'assistant' ? (
                <ol className="my-3 space-y-3 ai-ol-badges [&_ul]:my-1.5 [&_ol]:my-1.5">{children}</ol>
              ) : (
                <ol className="my-2 space-y-1 list-decimal pl-5 marker:text-zinc-400 marker:font-mono [&_ul]:my-1 [&_ol]:my-1">
                  {children}
                </ol>
              ),
            li: ({ children, className: liClass }) => {
              const isTaskItem = liClass?.includes('task-list-item');
              return (
                <li
                  className={`text-zinc-200 leading-relaxed ${
                    isTaskItem ? 'flex items-start gap-2 list-none' : ''
                  }`}
                >
                  {children}
                </li>
              );
            },
            input: ({ type, checked }) => {
              if (type === 'checkbox') {
                return (
                  <input
                    type="checkbox"
                    checked={Boolean(checked)}
                    readOnly
                    disabled
                    aria-label={checked ? 'Completed task' : 'Pending task'}
                    className="mt-1 w-3.5 h-3.5 rounded accent-white shrink-0 pointer-events-none"
                  />
                );
              }
              return null;
            },
            a: ({ href, children }) => {
              if (!href || !isSafeHttpUrl(href)) {
                return (
                  <span className="text-zinc-300 underline decoration-zinc-600 break-words">
                    {children}
                  </span>
                );
              }
              return (
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className="text-white underline decoration-white/40 hover:decoration-white inline-flex items-center gap-0.5 break-all"
                >
                  <span>{children}</span>
                  <ExternalLink className="w-3 h-3 inline shrink-0 opacity-75" />
                </a>
              );
            },
            img: ({ src, alt }) => {
              if (!src || !isSafeImageSrc(src)) {
                return (
                  <span className="inline-block px-2 py-1 rounded bg-white/5 border border-white/10 text-[11px] font-mono text-zinc-400">
                    [Image omitted: {alt || 'unsafe source'}]
                  </span>
                );
              }
              return (
                <span className="block my-3 overflow-hidden rounded-xl border border-white/15 bg-[#050505]">
                  <img
                    src={src}
                    alt={alt || 'AI Markdown image'}
                    referrerPolicy="no-referrer"
                    className="max-w-full max-h-80 object-contain mx-auto"
                  />
                </span>
              );
            },
            table: ({ children }) => (
              <div className="my-3 w-full max-w-full overflow-x-auto overscroll-x-contain rounded-xl border border-white/15 bg-[#070709]">
                <table className="w-full min-w-0 border-collapse text-left text-[11px] sm:text-xs">
                  {children}
                </table>
              </div>
            ),
            thead: ({ children }) => (
              <thead className="bg-white/[0.06] border-b border-white/15 text-white font-semibold">
                {children}
              </thead>
            ),
            tbody: ({ children }) => (
              <tbody className="divide-y divide-white/10">{children}</tbody>
            ),
            tr: ({ children }) => (
              <tr className="hover:bg-white/[0.03] transition-colors">{children}</tr>
            ),
            th: ({ children }) => (
              <th className="px-2.5 sm:px-3 py-2 font-semibold text-white whitespace-nowrap">
                {children}
              </th>
            ),
            td: ({ children }) => (
              <td className="px-2.5 sm:px-3 py-2 text-zinc-200 align-top break-words min-w-[72px]">
                {children}
              </td>
            ),
            pre: ({ children }) => {
              // Recursively extract raw plain code text & language label even with rehype-highlight spans
              let codeText = '';
              let lang = '';
              React.Children.forEach(children, (child) => {
                if (React.isValidElement<{ className?: string; children?: React.ReactNode }>(child)) {
                  const cls = child.props.className || '';
                  const m = cls.match(/language-([a-zA-Z0-9_+#.-]+)/);
                  if (m) lang = m[1];
                  codeText += extractTextFromReactNode(child.props.children);
                } else {
                  codeText += extractTextFromReactNode(child);
                }
              });
              const cleanCode = codeText.replace(/\n$/, '');

              return (
                <div className="my-3 rounded-xl border border-white/15 bg-[#050507] overflow-hidden max-w-full">
                  <div className="px-3 py-1.5 bg-white/[0.05] border-b border-white/10 flex items-center justify-between gap-2">
                    <span className="text-[10px] sm:text-[11px] font-mono uppercase tracking-wider text-zinc-400 truncate">
                      {lang || 'text'}
                    </span>
                    <CopyCodeButton codeText={cleanCode} />
                  </div>
                  <pre className="p-3 sm:p-3.5 overflow-x-auto overscroll-x-contain text-[11px] sm:text-xs font-mono text-zinc-100 leading-relaxed">
                    {children}
                  </pre>
                </div>
              );
            },
            code: ({ className: codeClass, children }) => {
              const isBlock = Boolean(codeClass && /(?:^|\s)(?:language-|hljs)/.test(codeClass));
              if (isBlock) {
                return <code className={`${codeClass} font-mono`}>{children}</code>;
              }
              return (
                <code className="px-1.5 py-0.5 rounded bg-white/10 border border-white/10 font-mono text-[0.9em] text-white break-words">
                  {children}
                </code>
              );
            },
          }}
        >
          {processed}
        </ReactMarkdown>
      </div>
    </div>
  );
};
