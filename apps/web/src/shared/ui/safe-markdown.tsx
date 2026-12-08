import { assertNever } from '@virtualism/shared';
import type { ReactNode } from 'react';
import { cn } from './cn.ts';

type InlineToken =
  | { readonly kind: 'text'; readonly value: string }
  | { readonly kind: 'code'; readonly value: string }
  | { readonly kind: 'strong'; readonly value: string }
  | { readonly kind: 'em'; readonly value: string }
  | { readonly kind: 'link'; readonly label: string; readonly href: string };

type BlockToken =
  | { readonly kind: 'heading'; readonly level: 1 | 2 | 3; readonly text: string }
  | { readonly kind: 'code-block'; readonly language: string; readonly code: string }
  | { readonly kind: 'blockquote'; readonly lines: readonly string[] }
  | { readonly kind: 'list'; readonly ordered: boolean; readonly items: readonly string[] }
  | { readonly kind: 'hr' }
  | { readonly kind: 'paragraph'; readonly text: string };

function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function tokenizeInline(input: string): readonly InlineToken[] {
  const tokens: InlineToken[] = [];
  const pattern = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*|\[([^\]\n]+)\]\(([^)\s]+)\))/g;
  let lastIndex = 0;

  for (const match of input.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > lastIndex) {
      tokens.push({ kind: 'text', value: input.slice(lastIndex, index) });
    }
    const raw = match[0];
    if (raw.startsWith('`') && raw.endsWith('`')) {
      tokens.push({ kind: 'code', value: raw.slice(1, -1) });
    } else if (raw.startsWith('**') && raw.endsWith('**')) {
      tokens.push({ kind: 'strong', value: raw.slice(2, -2) });
    } else if (raw.startsWith('*') && raw.endsWith('*')) {
      tokens.push({ kind: 'em', value: raw.slice(1, -1) });
    } else if (match[2] !== undefined && match[3] !== undefined) {
      if (isSafeHttpUrl(match[3])) {
        tokens.push({ kind: 'link', label: match[2], href: match[3] });
      } else {
        tokens.push({ kind: 'text', value: match[2] });
      }
    } else {
      tokens.push({ kind: 'text', value: raw });
    }
    lastIndex = index + raw.length;
  }

  if (lastIndex < input.length) {
    tokens.push({ kind: 'text', value: input.slice(lastIndex) });
  }
  return tokens;
}

function renderInline(text: string, keyPrefix: string): ReactNode {
  const tokens = tokenizeInline(text);
  return tokens.map((token, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (token.kind) {
      case 'text':
        return <span key={key}>{token.value}</span>;
      case 'code':
        return (
          <code
            key={key}
            className="rounded bg-surface-elevated px-1 py-0.5 font-mono text-xs text-fg-primary"
          >
            {token.value}
          </code>
        );
      case 'strong':
        return (
          <strong key={key} className="font-semibold">
            {token.value}
          </strong>
        );
      case 'em':
        return (
          <em key={key} className="italic">
            {token.value}
          </em>
        );
      case 'link':
        return (
          <a
            key={key}
            href={token.href}
            target="_blank"
            rel="noopener noreferrer"
            className="underline decoration-accent-primary underline-offset-2 hover:text-accent-primary"
          >
            {token.label}
          </a>
        );
      default:
        return assertNever(token);
    }
  });
}

function parseBlocks(markdown: string): readonly BlockToken[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const blocks: BlockToken[] = [];
  let idx = 0;

  while (idx < lines.length) {
    const line = lines[idx] ?? '';
    const trimmed = line.trim();

    if (trimmed.length === 0) {
      idx += 1;
      continue;
    }

    if (trimmed.startsWith('```')) {
      const language = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      idx += 1;
      while (idx < lines.length && !(lines[idx] ?? '').trim().startsWith('```')) {
        codeLines.push(lines[idx] ?? '');
        idx += 1;
      }
      if (idx < lines.length) {
        idx += 1;
      }
      blocks.push({ kind: 'code-block', language, code: codeLines.join('\n') });
      continue;
    }

    if (/^(?:---+|\*\*\*+)$/.test(trimmed)) {
      blocks.push({ kind: 'hr' });
      idx += 1;
      continue;
    }

    const headingMatch = /^(#{1,3})\s+(.*)$/.exec(trimmed);
    if (headingMatch !== null && headingMatch[1] !== undefined && headingMatch[2] !== undefined) {
      const hashLen = headingMatch[1].length;
      const level = hashLen === 1 ? 1 : hashLen === 2 ? 2 : 3;
      blocks.push({ kind: 'heading', level, text: headingMatch[2] });
      idx += 1;
      continue;
    }

    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (idx < lines.length && (lines[idx] ?? '').trim().startsWith('>')) {
        quoteLines.push((lines[idx] ?? '').trim().replace(/^>\s?/, ''));
        idx += 1;
      }
      blocks.push({ kind: 'blockquote', lines: quoteLines });
      continue;
    }

    if (/^[-*+]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)) {
      const ordered = /^\d+\.\s+/.test(trimmed);
      const itemRegex = ordered ? /^\d+\.\s+(.*)$/ : /^[-*+]\s+(.*)$/;
      const items: string[] = [];
      while (idx < lines.length) {
        const currentTrimmed = (lines[idx] ?? '').trim();
        const match = itemRegex.exec(currentTrimmed);
        if (match === null || match[1] === undefined) {
          break;
        }
        items.push(match[1]);
        idx += 1;
      }
      blocks.push({ kind: 'list', ordered, items });
      continue;
    }

    const paraLines: string[] = [];
    while (idx < lines.length) {
      const candidate = lines[idx] ?? '';
      const candidateTrimmed = candidate.trim();
      if (
        candidateTrimmed.length === 0 ||
        candidateTrimmed.startsWith('```') ||
        candidateTrimmed.startsWith('>') ||
        /^(#{1,3})\s+/.test(candidateTrimmed) ||
        /^(?:---+|\*\*\*+)$/.test(candidateTrimmed) ||
        /^[-*+]\s+/.test(candidateTrimmed) ||
        /^\d+\.\s+/.test(candidateTrimmed)
      ) {
        break;
      }
      paraLines.push(candidate);
      idx += 1;
    }
    blocks.push({ kind: 'paragraph', text: paraLines.join('\n') });
  }

  return blocks;
}

export interface SafeMarkdownProps {
  readonly content: string;
  readonly className?: string;
}

/**
 * Pure React Markdown renderer with zero `dangerouslySetInnerHTML` and strict
 * URL protocol whitelisting (`http:` / `https:` only). Safe for live streaming text.
 */
export function SafeMarkdown({ content, className }: SafeMarkdownProps) {
  const blocks = parseBlocks(content);
  return (
    <div className={cn('space-y-2 break-words', className)}>
      {blocks.map((block, idx) => {
        const key = `md-b-${idx}`;
        switch (block.kind) {
          case 'heading': {
            if (block.level === 1) {
              return (
                <h4 key={key} className="text-base font-semibold tracking-tight">
                  {renderInline(block.text, key)}
                </h4>
              );
            }
            if (block.level === 2) {
              return (
                <h5 key={key} className="text-sm font-semibold tracking-tight">
                  {renderInline(block.text, key)}
                </h5>
              );
            }
            return (
              <h6 key={key} className="text-xs font-semibold uppercase tracking-wide">
                {renderInline(block.text, key)}
              </h6>
            );
          }
          case 'code-block':
            return (
              <pre
                key={key}
                className="overflow-x-auto rounded-lg border border-border-subtle bg-surface-canvas p-3 font-mono text-xs text-fg-primary"
              >
                <code>{block.code}</code>
              </pre>
            );
          case 'blockquote':
            return (
              <blockquote
                key={key}
                className="border-l-2 border-accent-primary pl-3 italic opacity-90"
              >
                {block.lines.map((line, lIdx) => (
                  <p key={`${key}-q-${lIdx}`}>{renderInline(line, `${key}-q-${lIdx}`)}</p>
                ))}
              </blockquote>
            );
          case 'list': {
            const ListTag = block.ordered ? 'ol' : 'ul';
            return (
              <ListTag
                key={key}
                className={cn('space-y-1 pl-5', block.ordered ? 'list-decimal' : 'list-disc')}
              >
                {block.items.map((item, iIdx) => (
                  <li key={`${key}-i-${iIdx}`}>{renderInline(item, `${key}-i-${iIdx}`)}</li>
                ))}
              </ListTag>
            );
          }
          case 'hr':
            return <hr key={key} className="border-border-subtle" />;
          case 'paragraph': {
            const lines = block.text.split('\n');
            return (
              <p key={key} className="leading-relaxed">
                {lines.map((line, lIdx) => (
                  <span key={`${key}-l-${lIdx}`}>
                    {lIdx > 0 && <br />}
                    {renderInline(line, `${key}-l-${lIdx}`)}
                  </span>
                ))}
              </p>
            );
          }
          default:
            return assertNever(block);
        }
      })}
    </div>
  );
}
