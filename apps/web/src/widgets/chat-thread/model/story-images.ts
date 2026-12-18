import { CAS_ASSET_URI_PREFIX, type CasAssetUri, parseCasAssetUri } from '@virtualism/shared';

export type StoryMarkdownBlock =
  | { readonly kind: 'markdown'; readonly content: string }
  | {
      readonly kind: 'cas-image';
      readonly uri: CasAssetUri;
      readonly alt: string;
    };

const FENCE_OPEN_PATTERN = /^[ ]{0,3}(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE_PATTERN = /^[ ]{0,3}(`{3,}|~{3,})[ \t]*$/;
const CAS_MARKDOWN_IMAGE_PATTERN =
  /!\[([^\]\r\n]*)\]\(\s*<?(cas:\/\/sha256\/[0-9a-f]{64})>?(?:\s+(?:"[^"\r\n]*"|'[^'\r\n]*'))?\s*\)/g;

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

function appendPlainChunk(
  text: string,
  blocks: StoryMarkdownBlock[],
  appendToBuffer: (value: string) => void,
  flushBuffer: () => void,
): void {
  if (!text.includes(CAS_ASSET_URI_PREFIX)) {
    appendToBuffer(text);
    return;
  }
  CAS_MARKDOWN_IMAGE_PATTERN.lastIndex = 0;
  let lastIndex = 0;
  let match: RegExpExecArray | null = CAS_MARKDOWN_IMAGE_PATTERN.exec(text);
  while (match !== null) {
    if (match.index > lastIndex) {
      appendToBuffer(text.slice(lastIndex, match.index));
    }
    const rawAlt = match[1] ?? '';
    const rawUri = match[2];
    if (rawUri !== undefined) {
      flushBuffer();
      blocks.push({
        kind: 'cas-image',
        uri: parseCasAssetUri(rawUri),
        alt: rawAlt.trim(),
      });
    } else {
      appendToBuffer(match[0]);
    }
    lastIndex = match.index + match[0].length;
    match = CAS_MARKDOWN_IMAGE_PATTERN.exec(text);
  }
  if (lastIndex < text.length) {
    appendToBuffer(text.slice(lastIndex));
  }
}

function processLineOutsideFence(
  line: string,
  blocks: StoryMarkdownBlock[],
  appendToBuffer: (value: string) => void,
  flushBuffer: () => void,
): void {
  if (!line.includes(CAS_ASSET_URI_PREFIX)) {
    appendToBuffer(line);
    return;
  }
  if (!line.includes('`')) {
    appendPlainChunk(line, blocks, appendToBuffer, flushBuffer);
    return;
  }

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
      appendPlainChunk(line.slice(plainStart, cursor), blocks, appendToBuffer, flushBuffer);
    }
    const spanEnd = closeIdx + tickLength;
    appendToBuffer(line.slice(cursor, spanEnd));
    cursor = spanEnd;
    plainStart = spanEnd;
  }
  if (plainStart < line.length) {
    appendPlainChunk(line.slice(plainStart), blocks, appendToBuffer, flushBuffer);
  }
}

/**
 * Splits narrative Markdown around canonical `![caption](cas://sha256/<64-hex>)` embeds outside
 * fenced and inline code spans so each generated story image can render inside an interactive
 * figure card with in-place regeneration controls attached directly below it.
 */
export function splitMarkdownWithCasImages(markdown: string): readonly StoryMarkdownBlock[] {
  if (!markdown.includes(CAS_ASSET_URI_PREFIX)) {
    return [{ kind: 'markdown', content: markdown }];
  }

  const parts = markdown.split(/(\r?\n)/);
  const blocks: StoryMarkdownBlock[] = [];
  let buffer = '';
  let activeFenceChar: '`' | '~' | null = null;
  let activeFenceLength = 0;

  const appendToBuffer = (value: string): void => {
    buffer += value;
  };
  const flushBuffer = (): void => {
    if (buffer.length > 0) {
      blocks.push({ kind: 'markdown', content: buffer });
      buffer = '';
    }
  };

  for (let idx = 0; idx < parts.length; idx += 1) {
    const part = parts[idx] ?? '';
    if (idx % 2 === 1) {
      // Line separator
      appendToBuffer(part);
      continue;
    }

    if (activeFenceChar !== null) {
      appendToBuffer(part);
      const closeMatch = FENCE_CLOSE_PATTERN.exec(part);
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

    const openMatch = FENCE_OPEN_PATTERN.exec(part);
    const openSeq = openMatch?.[1];
    const openRest = openMatch?.[2] ?? '';
    if (openSeq !== undefined) {
      const fenceChar = openSeq[0] === '~' ? '~' : '`';
      if (fenceChar === '~' || !openRest.includes('`')) {
        activeFenceChar = fenceChar;
        activeFenceLength = openSeq.length;
        appendToBuffer(part);
        continue;
      }
    }

    processLineOutsideFence(part, blocks, appendToBuffer, flushBuffer);
  }

  flushBuffer();
  return blocks;
}

/**
 * Extracts all distinct canonical `cas://sha256/<64-hex>` image URIs embedded in Markdown
 * outside fenced and inline code spans.
 */
export function extractEmbeddedCasImageUris(markdown: string): readonly CasAssetUri[] {
  if (!markdown.includes(CAS_ASSET_URI_PREFIX)) {
    return [];
  }
  const seen = new Set<CasAssetUri>();
  for (const block of splitMarkdownWithCasImages(markdown)) {
    if (block.kind === 'cas-image') {
      seen.add(block.uri);
    }
  }
  return [...seen];
}
