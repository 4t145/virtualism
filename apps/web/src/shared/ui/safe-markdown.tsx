import { type MarkdownLabels, MarkdownText } from '@deepseek-ai/dsh-client-ui-primitives/client';
import { useLocalization } from '@fluent/react';
import {
  CAS_ASSET_URI_PREFIX,
  isWorkspaceAssetUri,
  WORKSPACE_ASSET_URI_PREFIX,
} from '@virtualism/shared';
import { useMemo } from 'react';
import { formatFluentMessage } from '../i18n.ts';
import { resolveCasAssetUrl } from '../rpc-client.ts';
import { cn } from './cn.ts';

const CANONICAL_CAS_URI_PATTERN = /cas:\/\/sha256\/([0-9a-f]{64})(?![0-9a-fA-F])/g;
const CANONICAL_VT_ASSET_URI_PATTERN =
  /vt-asset:\/\/(?:project|module)\/[a-z0-9][a-z0-9._-]{0,63}\/[A-Za-z0-9._/-]+/g;
const FENCE_OPEN_PATTERN = /^[ ]{0,3}(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE_PATTERN = /^[ ]{0,3}(`{3,}|~{3,})[ \t]*$/;

function hasRewritableAssetPrefix(text: string): boolean {
  return text.includes(CAS_ASSET_URI_PREFIX) || text.includes(WORKSPACE_ASSET_URI_PREFIX);
}

function replaceCasUrisInPlainSegment(
  segment: string,
  resolveUrl: (uri: string) => string,
): string {
  if (!hasRewritableAssetPrefix(segment)) {
    return segment;
  }
  let next = segment;
  if (next.includes(CAS_ASSET_URI_PREFIX)) {
    next = next.replace(CANONICAL_CAS_URI_PATTERN, (_match, sha: string) =>
      resolveUrl(`${CAS_ASSET_URI_PREFIX}${sha}`),
    );
  }
  if (next.includes(WORKSPACE_ASSET_URI_PREFIX)) {
    next = next.replace(CANONICAL_VT_ASSET_URI_PATTERN, (match) =>
      isWorkspaceAssetUri(match) ? resolveUrl(match) : match,
    );
  }
  return next;
}

function findMatchingBacktickClose(line: string, fromIndex: number, tickLength: number): number {
  let cursor = fromIndex;
  while (cursor < line.length) {
    if (line[cursor] !== '`') {
      cursor += 1;
      continue;
    }
    let runEnd = cursor;
    while (runEnd < line.length && line[runEnd] === '`') {
      runEnd += 1;
    }
    if (runEnd - cursor === tickLength) {
      return cursor;
    }
    cursor = runEnd;
  }
  return -1;
}

function rewriteCasUrisInLine(line: string, resolveUrl: (uri: string) => string): string {
  if (!hasRewritableAssetPrefix(line)) {
    return line;
  }
  if (!line.includes('`')) {
    return replaceCasUrisInPlainSegment(line, resolveUrl);
  }

  let result = '';
  let plainStart = 0;
  let cursor = 0;

  while (cursor < line.length) {
    if (line[cursor] !== '`') {
      cursor += 1;
      continue;
    }

    let runEnd = cursor;
    while (runEnd < line.length && line[runEnd] === '`') {
      runEnd += 1;
    }
    const tickLength = runEnd - cursor;
    const closeIdx = findMatchingBacktickClose(line, runEnd, tickLength);
    if (closeIdx === -1) {
      cursor = runEnd;
      continue;
    }

    if (cursor > plainStart) {
      result += replaceCasUrisInPlainSegment(line.slice(plainStart, cursor), resolveUrl);
    }
    const spanEnd = closeIdx + tickLength;
    result += line.slice(cursor, spanEnd);
    cursor = spanEnd;
    plainStart = spanEnd;
  }

  if (plainStart < line.length) {
    result += replaceCasUrisInPlainSegment(line.slice(plainStart), resolveUrl);
  }
  return result;
}

/**
 * Rewrites canonical `cas://sha256/<64-lowercase-hex>` URIs outside fenced and inline code
 * spans into Host HTTP CAS fetch URLs so DSH's `MarkdownText` URL sanitizer renders inline
 * images (`![Scene CG](cas://sha256/...)`) cleanly while leaving code examples and invalid
 * digests untouched.
 */
export function rewriteCasUrisInMarkdown(
  markdown: string,
  resolveUrl: (uri: string) => string = resolveCasAssetUrl,
): string {
  if (!hasRewritableAssetPrefix(markdown)) {
    return markdown;
  }

  const parts = markdown.split(/(\r?\n)/);
  let activeFenceChar: '`' | '~' | null = null;
  let activeFenceLength = 0;

  for (let idx = 0; idx < parts.length; idx += 2) {
    const line = parts[idx] ?? '';
    if (activeFenceChar !== null) {
      const closeMatch = FENCE_CLOSE_PATTERN.exec(line);
      const closeSeq = closeMatch?.[1];
      if (
        closeSeq !== undefined &&
        closeSeq[0] === activeFenceChar &&
        closeSeq.length >= activeFenceLength
      ) {
        activeFenceChar = null;
        activeFenceLength = 0;
      }
      continue;
    }

    const openMatch = FENCE_OPEN_PATTERN.exec(line);
    const openSeq = openMatch?.[1];
    const openRest = openMatch?.[2] ?? '';
    if (openSeq !== undefined) {
      const fenceChar = openSeq[0] === '~' ? '~' : '`';
      if (fenceChar === '~' || !openRest.includes('`')) {
        activeFenceChar = fenceChar;
        activeFenceLength = openSeq.length;
        continue;
      }
    }

    parts[idx] = rewriteCasUrisInLine(line, resolveUrl);
  }

  return parts.join('');
}

const ABSOLUTE_HTTP_ORIGIN_PATTERN = /^https?:\/\//i;

function resolveCasUrlForMarkdownText(uri: string): string {
  const relativePath = resolveCasAssetUrl(uri);
  if (ABSOLUTE_HTTP_ORIGIN_PATTERN.test(relativePath)) {
    return relativePath;
  }
  // DSH's `MarkdownText` validates image URLs with `new URL(url)` (no base) and renders
  // absolute `http:`/`https:` image destinations immediately during both streaming and settled renders.
  const origin =
    typeof window !== 'undefined' &&
    typeof window.location?.origin === 'string' &&
    ABSOLUTE_HTTP_ORIGIN_PATTERN.test(window.location.origin)
      ? window.location.origin
      : 'http://localhost';
  return `${origin}${relativePath}`;
}

export interface SafeMarkdownProps {
  readonly content: string;
  readonly className?: string;
  readonly streaming?: boolean;
  readonly variant?: 'body' | 'compact';
}

/**
 * Localized Virtualism adapter over DSH's `MarkdownText` primitive (GFM, KaTeX,
 * incremental streaming, syntax-highlighted fences, and safe URL sanitization).
 */
export function SafeMarkdown({
  content,
  className,
  streaming = false,
  variant = 'body',
}: SafeMarkdownProps) {
  const { l10n } = useLocalization();
  const labels = useMemo<MarkdownLabels>(
    () => ({
      code: {
        copyLabel: formatFluentMessage(l10n, 'dsh-code-copy'),
        copiedLabel: formatFluentMessage(l10n, 'dsh-code-copied'),
        toolbarLabels: {
          codeLabel: formatFluentMessage(l10n, 'dsh-code-label'),
          wrapLabel: formatFluentMessage(l10n, 'dsh-code-wrap'),
          unwrapLabel: formatFluentMessage(l10n, 'dsh-code-unwrap'),
        },
      },
      footnotes: formatFluentMessage(l10n, 'dsh-markdown-footnotes'),
    }),
    [l10n],
  );

  const normalizedContent = useMemo(
    () => rewriteCasUrisInMarkdown(content, resolveCasUrlForMarkdownText),
    [content],
  );

  if (content.trim().length === 0) {
    return null;
  }

  return (
    <div className={cn('min-w-0 break-words', className)}>
      <MarkdownText
        text={normalizedContent}
        streaming={streaming}
        variant={variant}
        labels={labels}
      />
    </div>
  );
}
