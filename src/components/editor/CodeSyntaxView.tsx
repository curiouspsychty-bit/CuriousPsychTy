import React, { useMemo } from 'react';

interface CodeSyntaxViewProps {
  code: string;
  language: string;
}

const KEYWORD_SET = new Set([
  'import',
  'export',
  'from',
  'default',
  'const',
  'let',
  'var',
  'function',
  'async',
  'await',
  'return',
  'if',
  'else',
  'for',
  'while',
  'switch',
  'case',
  'break',
  'continue',
  'try',
  'catch',
  'finally',
  'throw',
  'new',
  'class',
  'extends',
  'implements',
  'interface',
  'type',
  'enum',
  'true',
  'false',
  'null',
  'undefined',
  'typeof',
  'keyof',
  'as',
  'in',
  'of',
  'void',
  'boolean',
  'string',
  'number',
  'unknown',
]);

function renderHighlightedLine(line: string, language: string): React.ReactNode {
  if (!line) return ' ';
  const trimmed = line.trimStart();
  if (trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*') || trimmed.startsWith('#')) {
    return <span className="text-zinc-500 italic">{line}</span>;
  }

  if (language === 'json') {
    const tokens = line.split(/("(?:\\.|[^"])*")/g);
    return tokens.map((part, idx) => {
      if (!part) return null;
      if (part.startsWith('"') && part.endsWith('"')) {
        const after = tokens[idx + 1] || '';
        const isKey = /^\s*:/.test(after);
        return (
          <span key={idx} className={isKey ? 'text-zinc-100 font-medium' : 'text-zinc-300'}>
            {part}
          </span>
        );
      }
      return <span key={idx} className="text-zinc-400">{part}</span>;
    });
  }

  const tokenRegex = /('(?:\\.|[^'])*'|"(?:\\.|[^"])*"|`(?:\\.|[^`])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b|\/\/.*$)/g;
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = tokenRegex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      parts.push(
        <span key={`p_${keyIdx++}`} className="text-zinc-400">
          {line.slice(lastIndex, match.index)}
        </span>
      );
    }

    const tok = match[0];
    if (tok.startsWith('//')) {
      parts.push(
        <span key={`c_${keyIdx++}`} className="text-zinc-500 italic">
          {tok}
        </span>
      );
    } else if (tok.startsWith("'") || tok.startsWith('"') || tok.startsWith('`')) {
      parts.push(
        <span key={`s_${keyIdx++}`} className="text-zinc-300">
          {tok}
        </span>
      );
    } else if (/^\d/.test(tok)) {
      parts.push(
        <span key={`n_${keyIdx++}`} className="text-zinc-200">
          {tok}
        </span>
      );
    } else if (KEYWORD_SET.has(tok)) {
      parts.push(
        <span key={`k_${keyIdx++}`} className="text-white font-semibold">
          {tok}
        </span>
      );
    } else if (/^[A-Z][A-Za-z0-9_]*$/.test(tok)) {
      parts.push(
        <span key={`t_${keyIdx++}`} className="text-zinc-100">
          {tok}
        </span>
      );
    } else {
      parts.push(
        <span key={`i_${keyIdx++}`} className="text-zinc-200">
          {tok}
        </span>
      );
    }

    lastIndex = match.index + tok.length;
  }

  if (lastIndex < line.length) {
    parts.push(
      <span key={`tail_${keyIdx++}`} className="text-zinc-400">
        {line.slice(lastIndex)}
      </span>
    );
  }

  return parts;
}

export const CodeSyntaxView: React.FC<CodeSyntaxViewProps> = ({ code, language }) => {
  const lines = useMemo(() => code.split('\n'), [code]);

  return (
    <div className="font-mono text-[11px] sm:text-xs leading-[1.55] select-text">
      <table className="w-full border-collapse">
        <tbody>
          {lines.map((line, idx) => (
            <tr key={idx} className="hover:bg-white/[0.03]">
              <td className="w-10 px-2.5 py-0 text-right text-[10px] text-zinc-600 select-none align-top tabular-nums border-r border-white/[0.06]">
                {idx + 1}
              </td>
              <td className="pl-3 pr-4 py-0 whitespace-pre align-top">
                {renderHighlightedLine(line, language)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
