import React from 'react';
import { Code2 } from 'lucide-react';

interface CodeViewerProps {
  code: string;
  language?: string | null;
}

const KEYWORD_SETS: Record<string, Set<string>> = {
  c: new Set([
    'include', 'int', 'char', 'void', 'double', 'float', 'long', 'unsigned', 'static',
    'const', 'for', 'while', 'if', 'else', 'switch', 'case', 'default', 'break',
    'return', 'sizeof', 'size_t', 'NULL', 'printf', 'malloc',
  ]),
  cpp: new Set([
    'include', 'int', 'char', 'void', 'double', 'bool', 'static', 'const',
    'for', 'while', 'if', 'else', 'return', 'nullptr', 'true', 'false',
  ]),
  python: new Set([
    'def', 'return', 'if', 'elif', 'else', 'for', 'in', 'range', 'while',
    'try', 'except', 'finally', 'yield', 'print', 'len', 'sorted', 'next',
    'list', 'True', 'False', 'None', 'not', 'and', 'or', 'ZeroDivisionError',
  ]),
  javascript: new Set([
    'const', 'let', 'var', 'function', 'async', 'await', 'return', 'if', 'else',
    'for', 'of', 'in', 'throw', 'new', 'typeof', 'true', 'false', 'null',
    'undefined', 'console', 'Promise', 'Error', 'jwt', 'path', 'db', 'await',
  ]),
  java: new Set([
    'boolean', 'String', 'int', 'void', 'new', 'return', 'if', 'else',
    'public', 'private', 'static', 'final', 'true', 'false', 'null',
  ]),
  sql: new Set([
    'SELECT', 'FROM', 'WHERE', 'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET',
    'DELETE', 'AND', 'OR', 'IS', 'NULL', 'NOT', 'JOIN', 'ON', 'ORDER', 'BY',
    'DISTINCT', 'select', 'from', 'where', 'and', 'or', 'is', 'null', 'not',
  ]),
};

type TokenKind = 'comment' | 'string' | 'number' | 'keyword' | 'operator' | 'plain';

function getTokenColor(kind: TokenKind): string {
  switch (kind) {
    case 'comment':
      return 'text-slate-500 italic';
    case 'string':
      return 'text-emerald-300';
    case 'number':
      return 'text-amber-300';
    case 'keyword':
      return 'text-sky-300 font-semibold';
    case 'operator':
      return 'text-cyan-400';
    default:
      return 'text-cyan-100';
  }
}

function tokenizeLine(line: string, lang: string): Array<{ text: string; kind: TokenKind }> {
  const keywords = KEYWORD_SETS[lang] ?? KEYWORD_SETS.javascript;
  const isPythonOrSql = lang === 'python' || lang === 'sql';
  const commentPattern =
    lang === 'sql'
      ? '--[^\\n]*'
      : isPythonOrSql
        ? '#[^\\n]*'
        : '//[^\\n]*|/\\*.*?\\*/';

  const tokenRegex = new RegExp(
    `(${commentPattern}|"(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*'|\`(?:\\\\.|[^\`\\\\])*\`|\\b0x[0-9a-fA-F]+\\b|\\b\\d+(?:\\.\\d+)?\\b|\\b[A-Za-z_][A-Za-z0-9_]*\\b|[=<>!+\\-*/%&|^~]+)`,
    'g'
  );

  const tokens: Array<{ text: string; kind: TokenKind }> = [];
  let lastIndex = 0;

  for (const match of line.matchAll(tokenRegex)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      tokens.push({ text: line.slice(lastIndex, idx), kind: 'plain' });
    }
    const val = match[0];
    let kind: TokenKind = 'plain';
    if (
      val.startsWith('//') ||
      val.startsWith('/*') ||
      (lang === 'python' && val.startsWith('#')) ||
      (lang === 'sql' && val.startsWith('--'))
    ) {
      kind = 'comment';
    } else if (val.startsWith('"') || val.startsWith("'") || val.startsWith('`')) {
      kind = 'string';
    } else if (/^(0x[0-9a-fA-F]+|\d+(\.\d+)?)$/.test(val)) {
      kind = 'number';
    } else if (keywords.has(val)) {
      kind = 'keyword';
    } else if (/^[=<>!+\-*/%&|^~]+$/.test(val)) {
      kind = 'operator';
    }
    tokens.push({ text: val, kind });
    lastIndex = idx + val.length;
  }

  if (lastIndex < line.length) {
    tokens.push({ text: line.slice(lastIndex), kind: 'plain' });
  }

  return tokens;
}

/**
 * Renders syntax-highlighted source code line-by-line in original snippet order.
 */
export function CodeViewer({ code, language }: CodeViewerProps) {
  const normalizedLang = (language ?? 'javascript').toLowerCase().trim();
  const lines = code.split(/\r\n|\r|\n/);

  return (
    <div className="rounded-xl overflow-hidden border border-slate-800 bg-[#03060d]">
      <div className="px-4 py-2 bg-[#070d1d] border-b border-slate-800 flex items-center justify-between text-xs font-mono text-slate-400">
        <span className="inline-flex items-center gap-1.5">
          <Code2 className="w-3.5 h-3.5 text-cyan-400" />
          {normalizedLang || 'source'}
        </span>
        <span>Inspect carefully • {lines.length} lines</span>
      </div>
      <div className="overflow-x-auto p-3.5 font-mono text-xs sm:text-sm leading-relaxed">
        <table className="w-full border-collapse">
          <tbody>
            {lines.map((line, lineIdx) => {
              const tokens = tokenizeLine(line, normalizedLang);
              return (
                <tr key={lineIdx} className="hover:bg-cyan-500/5">
                  <td className="select-none pr-4 text-right text-slate-600 w-9 align-top">
                    {lineIdx + 1}
                  </td>
                  <td className="whitespace-pre text-cyan-100">
                    {tokens.length === 0 ? (
                      ' '
                    ) : (
                      <React.Fragment>
                        {tokens.map((tok, tIdx) => (
                          <span key={tIdx} className={getTokenColor(tok.kind)}>
                            {tok.text}
                          </span>
                        ))}
                      </React.Fragment>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
