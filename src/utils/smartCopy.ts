export type SmartCopyMode = 'general' | 'script';

export interface SmartCopyOptions {
  mode?: SmartCopyMode;
  includeCodeBlocks?: boolean;
}

const CODE_LINE_PATTERNS: RegExp[] = [
  /^\s*(?:import|export)\s+.+(?:from\s+['"][^'"]+['"]|[{;=])\s*;?\s*$/,
  /^\s*(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*(?::\s*[^=]+)?=\s*.+;?\s*$/,
  /^\s*(?:async\s+)?function\s+[A-Za-z_$][\w$]*\s*\([^)]*\)\s*(?::\s*[^{]+)?\{\s*$/,
  /^\s*(?:interface|type)\s+[A-Za-z_$][\w$]*\s*(?:<[^>]+>)?\s*(?:=\s*\{|\{)\s*$/,
  /^\s*(?:app|router)\.(?:get|post|put|patch|delete|use)\s*\(/,
  /^\s*console\.(?:log|warn|error|info|debug)\s*\(/,
  /^\s*return\s+(?:await\s+)?[\w$.(<[{].*;\s*$/,
  /^\s*(?:def|class)\s+[A-Za-z_][\w]*\s*\([^)]*\)\s*:\s*$/,
  /^\s*<\/?[a-zA-Z][\w-]*(?:\s+[^>]*)?>\s*$/,
  /^\s*[}\]);]+\s*$/,
];

function isLikelyProgrammingLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  // Never misclassify script stage cues like [HOOK], [SCENE 1], HOST:, VO:
  if (/^\[[^\]]+\]$/.test(trimmed) || /^[A-Z][A-Z\s/]{1,20}:/.test(trimmed)) {
    return false;
  }
  return CODE_LINE_PATTERNS.some((re) => re.test(line));
}

function stripFencedCodeBlocks(text: string): string {
  // Remove complete fenced code blocks (```...``` or ~~~...~~~)
  let out = text.replace(/^[ \t]*(```|~~~)[^\n]*\n[\s\S]*?^[ \t]*\1[ \t]*$/gm, '\n');
  // Remove inline or unclosed fenced code blocks safely
  out = out.replace(/(```|~~~)[a-zA-Z0-9_-]*\n[\s\S]*?\1/g, '\n');
  // Remove trailing unclosed fence if present (e.g. during partial stream)
  out = out.replace(/^[ \t]*(```|~~~)[a-zA-Z0-9_-]*[\s\S]*$/m, '');
  return out;
}

function stripStandaloneCodeSnippets(text: string): string {
  const lines = text.split('\n');
  const result: string[] = [];
  let codeStreak: string[] = [];

  const flushStreak = () => {
    if (codeStreak.length === 0) return;
    // Only discard when there's a clear programming snippet (2+ code lines, or 1 unmistakable import/export/console/semicolon statement)
    const isUnmistakableSingle =
      codeStreak.length === 1 &&
      /^\s*(?:import\s+.+\s+from\s+['"]|export\s+(?:default|const|function|interface|type)\s+|console\.(?:log|error)\(|(?:const|let|var)\s+\w+\s*=\s*[^;]+;\s*$)/.test(
        codeStreak[0]
      );
    if (codeStreak.length < 2 && !isUnmistakableSingle) {
      result.push(...codeStreak);
    }
    codeStreak = [];
  };

  for (const line of lines) {
    if (isLikelyProgrammingLine(line)) {
      codeStreak.push(line);
    } else {
      flushStreak();
      result.push(line);
    }
  }
  flushStreak();
  return result.join('\n');
}

function isMarkdownTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  return /^\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?$/.test(trimmed);
}

function splitMarkdownTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function convertMarkdownTables(text: string): string {
  const lines = text.split('\n');
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const curr = lines[i];
    const next = lines[i + 1];
    if (
      curr &&
      next &&
      curr.includes('|') &&
      isMarkdownTableSeparator(next) &&
      splitMarkdownTableRow(curr).length >= 2
    ) {
      const headers = splitMarkdownTableRow(curr).map((h) => stripInlineMarkdown(h));
      i += 2; // Skip header + separator
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') {
        if (!isMarkdownTableSeparator(lines[i])) {
          rows.push(splitMarkdownTableRow(lines[i]).map((c) => stripInlineMarkdown(c)));
        }
        i += 1;
      }

      if (rows.length === 0) {
        out.push(headers.filter(Boolean).join(' — '));
      } else {
        for (const row of rows) {
          if (row.length === 2 && row[0] && row[1]) {
            out.push(`${row[0]}: ${row[1]}`);
          } else {
            const paired = row
              .map((cell, idx) => {
                if (!cell) return '';
                const hdr = headers[idx];
                return hdr ? `${hdr}: ${cell}` : cell;
              })
              .filter(Boolean);
            if (paired.length > 0) {
              out.push(paired.join(' | '));
            }
          }
        }
      }
      out.push('');
      continue;
    }

    out.push(curr);
    i += 1;
  }

  return out.join('\n');
}

function stripInlineMarkdown(line: string): string {
  let out = line;

  // Convert Markdown images: ![alt](url) -> alt
  out = out.replace(/!\[([^\]]*)\]\([^)]+\)/g, (_, alt: string) => alt.trim());

  // Convert Markdown links: [label](url) -> label (unless label is empty or raw url)
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label: string, url: string) => {
    const cleanLabel = label.trim();
    const cleanUrl = url.trim();
    if (!cleanLabel) return cleanUrl;
    return cleanLabel;
  });

  // Remove inline code backticks (`code` -> code)
  out = out.replace(/`([^`\n]+)`/g, '$1');

  // Remove bold/italic combinations and emphasis markers cleanly
  out = out.replace(/\*\*\*([^*\n]+)\*\*\*/g, '$1');
  out = out.replace(/___([^_\n]+)___/g, '$1');
  out = out.replace(/\*\*([^*\n]+)\*\*/g, '$1');
  out = out.replace(/__([^_\n]+)__/g, '$1');
  out = out.replace(/(^|[\s([{"'“‘])\*([^*\n]+?)\*(?=[\s.,!?;:)\]}"'”’]|$)/g, '$1$2');
  out = out.replace(/(^|[\s([{"'“‘])_([^_\n]+?)_(?=[\s.,!?;:)\]}"'”’]|$)/g, '$1$2');
  out = out.replace(/~~([^~\n]+)~~/g, '$1');

  // Remove stray unclosed ** markers if streaming
  out = out.replace(/\*\*/g, '');

  return out;
}

/**
 * Formats AI output into clean, paste-ready plain text without Markdown symbols,
 * code-block clutter, or UI metadata while keeping raw stored AI data unchanged.
 */
export function formatAiTextForCopy(raw: string, options?: SmartCopyOptions): string {
  if (!raw || typeof raw !== 'string') return '';

  const mode: SmartCopyMode = options?.mode ?? 'general';
  const includeCodeBlocks = Boolean(options?.includeCodeBlocks);

  let text = raw.replace(/\r\n?/g, '\n');

  if (!includeCodeBlocks) {
    text = stripFencedCodeBlocks(text);
    text = stripStandaloneCodeSnippets(text);
  }

  text = convertMarkdownTables(text);

  const lines = text.split('\n');
  const cleanedLines: string[] = [];

  for (let rawLine of lines) {
    // Strip trailing whitespace
    let line = rawLine.replace(/[ \t]+$/g, '');

    // Remove horizontal rules (---, ***, ___)
    if (/^\s*(?:[-*_]\s*){3,}$/.test(line)) {
      cleanedLines.push('');
      continue;
    }

    // Remove blockquote prefix '>' while preserving text
    line = line.replace(/^\s*(?:>\s*)+/, '');

    // Convert Markdown headings (# Title -> Title)
    const headingMatch = line.match(/^\s*#{1,6}\s+(.+?)\s*#*\s*$/);
    if (headingMatch) {
      const headingText = stripInlineMarkdown(headingMatch[1]).trim();
      if (headingText) {
        cleanedLines.push(headingText);
      }
      continue;
    }

    // Task checkboxes: - [x] item -> ✓ item / - [ ] item -> ○ item
    const taskMatch = line.match(/^(\s*)[-*+]\s+\[([ xX])\]\s+(.*)$/);
    if (taskMatch) {
      const indent = taskMatch[1].length >= 2 ? '  ' : '';
      const mark = taskMatch[2].toLowerCase() === 'x' ? '✓' : '○';
      cleanedLines.push(`${indent}${mark} ${stripInlineMarkdown(taskMatch[3]).trim()}`);
      continue;
    }

    // Unordered list items: "- item", "* item", "+ item" -> clean plain text bullet or prose
    const bulletMatch = line.match(/^(\s*)[-*+]\s+(.*)$/);
    if (bulletMatch) {
      const indent = bulletMatch[1].length >= 2 ? '  ' : '';
      const body = stripInlineMarkdown(bulletMatch[2]).trim();
      if (body) {
        cleanedLines.push(mode === 'script' ? `${indent}${body}` : `${indent}• ${body}`);
      }
      continue;
    }

    // Ordered list items: "1. item" -> keep clean number & text without nested bold clutter
    const orderedMatch = line.match(/^(\s*)(\d+)\.\s+(.*)$/);
    if (orderedMatch) {
      const indent = orderedMatch[1].length >= 2 ? '  ' : '';
      const body = stripInlineMarkdown(orderedMatch[3]).trim();
      if (body) {
        cleanedLines.push(`${indent}${orderedMatch[2]}. ${body}`);
      }
      continue;
    }

    cleanedLines.push(stripInlineMarkdown(line));
  }

  return cleanedLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Formats AI script output for clean script copying or Script Lab insertion:
 * strips Markdown syntax and code blocks while keeping dialogue, narration,
 * section cues like [HOOK] / [ACT 1], and paragraph structure intact.
 */
export function formatScriptForEditor(raw: string): string {
  return formatAiTextForCopy(raw, { mode: 'script', includeCodeBlocks: false });
}

export async function copyRawToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand below when clipboard API is blocked in iframe
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export async function copyAiText(raw: string, options?: SmartCopyOptions): Promise<boolean> {
  const formatted = formatAiTextForCopy(raw, options);
  return copyRawToClipboard(formatted || raw.trim());
}
