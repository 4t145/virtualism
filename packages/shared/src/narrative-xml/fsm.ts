import type { NarrativeSegment, NarrativeStreamParser } from '../narrative-xml.ts';

const FORBIDDEN_ATTR_KEYS: ReadonlySet<string> = new Set(['__proto__', 'prototype', 'constructor']);

const STRUCTURAL_PREFIXES: readonly string[] = ['<narration', '<speech', '</narration', '</speech'];

const MAX_OPEN_TAG_BUFFER_LEN = 4096;
const MAX_ENTITY_BUFFER_LEN = 8;

const XML_ENTITY_MAP: Readonly<Record<string, string>> = {
  '&lt;': '<',
  '&gt;': '>',
  '&amp;': '&',
  '&quot;': '"',
  '&apos;': "'",
};

function isWhitespace(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f';
}

function isLowerAscii(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return code >= 97 && code <= 122;
}

function decodeXmlEntitiesComplete(text: string): string {
  return text.replace(/&(lt|gt|amp|quot|apos);/g, (match) => XML_ENTITY_MAP[match] ?? match);
}

function parseSpeechAttributes(rawAttrSlice: string): {
  readonly characterId: string;
  readonly attributes: Readonly<Record<string, string>>;
} {
  const attributes: Record<string, string> = {};
  let characterId = 'unknown';

  let i = 0;
  const len = rawAttrSlice.length;
  while (i < len) {
    while (i < len && isWhitespace(rawAttrSlice.charAt(i))) {
      i += 1;
    }
    if (i >= len || rawAttrSlice.charAt(i) === '/') {
      break;
    }

    const nameStart = i;
    while (i < len) {
      const ch = rawAttrSlice.charAt(i);
      if (isWhitespace(ch) || ch === '=' || ch === '/' || ch === '>') {
        break;
      }
      i += 1;
    }
    const rawName = rawAttrSlice.slice(nameStart, i);
    if (rawName.length === 0) {
      i += 1;
      continue;
    }

    while (i < len && isWhitespace(rawAttrSlice.charAt(i))) {
      i += 1;
    }

    let rawValue = '';
    if (i < len && rawAttrSlice.charAt(i) === '=') {
      i += 1;
      while (i < len && isWhitespace(rawAttrSlice.charAt(i))) {
        i += 1;
      }
      if (i < len) {
        const quote = rawAttrSlice.charAt(i);
        if (quote === '"' || quote === "'") {
          i += 1;
          const valStart = i;
          while (i < len && rawAttrSlice.charAt(i) !== quote) {
            i += 1;
          }
          rawValue = rawAttrSlice.slice(valStart, i);
          if (i < len && rawAttrSlice.charAt(i) === quote) {
            i += 1;
          }
        } else {
          const valStart = i;
          while (i < len) {
            const ch = rawAttrSlice.charAt(i);
            if (isWhitespace(ch) || ch === '/' || ch === '>') {
              break;
            }
            i += 1;
          }
          rawValue = rawAttrSlice.slice(valStart, i);
        }
      }
    }

    const decoded = decodeXmlEntitiesComplete(rawValue);
    if (rawName === 'char') {
      const trimmedChar = decoded.trim();
      characterId = trimmedChar.length > 0 ? trimmedChar : 'unknown';
    } else if ((rawName === 'by' || rawName === 'speaker') && characterId === 'unknown') {
      const trimmedAlias = decoded.trim();
      if (trimmedAlias.length > 0) {
        characterId = trimmedAlias;
      }
    } else if (!FORBIDDEN_ATTR_KEYS.has(rawName)) {
      attributes[rawName] = decoded;
    }
  }

  return { characterId, attributes };
}

type TagMatchMode =
  | { readonly kind: 'none' }
  | { readonly kind: 'prefix'; readonly buf: string }
  | {
      readonly kind: 'opening-attrs';
      readonly tag: 'narration' | 'speech';
      readonly buf: string;
      readonly quote: '' | '"' | "'";
    }
  | {
      readonly kind: 'closing-tail';
      readonly tag: 'narration' | 'speech';
      readonly buf: string;
    };

interface MutableActiveSegment {
  readonly kind: 'narration' | 'speech';
  readonly id: string;
  readonly tagged: boolean;
  readonly characterId?: string;
  readonly attributes?: Readonly<Record<string, string>>;
  markdown: string;
  entityBuf: string;
  cachedSnapshot: NarrativeSegment | null;
}

function freezeActiveSegment(seg: MutableActiveSegment, closed: boolean): NarrativeSegment {
  if (seg.kind === 'speech') {
    return {
      kind: 'speech',
      id: seg.id,
      characterId: seg.characterId ?? 'unknown',
      attributes: seg.attributes ?? {},
      markdown: seg.markdown,
      closed,
    };
  }
  return {
    kind: 'narration',
    id: seg.id,
    markdown: seg.markdown,
    closed,
  };
}

function isStrictPrefixOfAnyStructural(candidate: string): boolean {
  for (const prefix of STRUCTURAL_PREFIXES) {
    if (prefix.startsWith(candidate)) {
      return true;
    }
  }
  return false;
}

export class NarrativeXmlFsm implements NarrativeStreamParser {
  private nextSegIndex = 0;
  private readonly closedSegments: NarrativeSegment[] = [];
  private active: MutableActiveSegment | null = null;
  private tagMode: TagMatchMode = { kind: 'none' };
  private finished = false;

  push(chunk: string): readonly NarrativeSegment[] {
    if (this.finished || chunk.length === 0) {
      return this.snapshot();
    }
    for (let i = 0; i < chunk.length; i += 1) {
      const ch = chunk.charAt(i);
      this.consumeChar(ch);
    }
    return this.snapshot();
  }

  finish(): readonly NarrativeSegment[] {
    if (this.finished) {
      return this.snapshot();
    }
    this.finished = true;

    if (this.tagMode.kind !== 'none') {
      const leftover = this.tagMode.buf;
      this.tagMode = { kind: 'none' };
      this.emitLiteralText(leftover);
    }

    if (this.active !== null) {
      this.closeActiveSegment();
    }

    return this.snapshot();
  }

  private snapshot(): readonly NarrativeSegment[] {
    if (this.active === null) {
      return [...this.closedSegments];
    }
    if (this.active.cachedSnapshot === null) {
      this.active.cachedSnapshot = freezeActiveSegment(this.active, false);
    }
    return [...this.closedSegments, this.active.cachedSnapshot];
  }

  private allocateId(): string {
    const id = `seg-${this.nextSegIndex}`;
    this.nextSegIndex += 1;
    return id;
  }

  private openNarration(tagged: boolean): void {
    if (this.active !== null) {
      this.closeActiveSegment();
    }
    this.active = {
      kind: 'narration',
      id: this.allocateId(),
      tagged,
      markdown: '',
      entityBuf: '',
      cachedSnapshot: null,
    };
  }

  private openSpeech(rawAttrSlice: string): void {
    if (this.active !== null) {
      this.closeActiveSegment();
    }
    const parsed = parseSpeechAttributes(rawAttrSlice);
    this.active = {
      kind: 'speech',
      id: this.allocateId(),
      tagged: true,
      characterId: parsed.characterId,
      attributes: parsed.attributes,
      markdown: '',
      entityBuf: '',
      cachedSnapshot: null,
    };
  }

  private closeActiveSegment(): void {
    if (this.active === null) {
      return;
    }
    if (this.active.entityBuf.length > 0) {
      this.active.markdown += this.active.entityBuf;
      this.active.entityBuf = '';
    }
    this.closedSegments.push(freezeActiveSegment(this.active, true));
    this.active = null;
  }

  private appendTextChar(ch: string): void {
    if (this.active === null) {
      if (isWhitespace(ch)) {
        return;
      }
      this.openNarration(false);
    }
    const seg = this.active;
    if (seg === null) {
      return;
    }
    seg.cachedSnapshot = null;

    if (seg.entityBuf.length === 0) {
      if (ch === '&') {
        seg.entityBuf = '&';
      } else {
        seg.markdown += ch;
      }
      return;
    }

    if (ch === '&') {
      seg.markdown += seg.entityBuf;
      seg.entityBuf = '&';
      return;
    }

    if (ch === ';') {
      const candidate = `${seg.entityBuf};`;
      const decoded = XML_ENTITY_MAP[candidate];
      seg.markdown += decoded ?? candidate;
      seg.entityBuf = '';
      return;
    }

    // Standard XML named entities (&lt;, &gt;, &amp;, &quot;, &apos;) are lowercase ASCII <= 6 chars.
    if (isLowerAscii(ch) && seg.entityBuf.length + 1 < MAX_ENTITY_BUFFER_LEN) {
      seg.entityBuf += ch;
      return;
    }

    seg.markdown += seg.entityBuf + ch;
    seg.entityBuf = '';
  }

  private emitLiteralText(text: string): void {
    for (let i = 0; i < text.length; i += 1) {
      this.appendTextChar(text.charAt(i));
    }
  }

  private handleCompleteOpeningTag(tag: 'narration' | 'speech', fullTag: string): void {
    const isSelfClosing = fullTag.endsWith('/>');
    const prefixLen = tag === 'narration' ? '<narration'.length : '<speech'.length;
    const rawAttrSlice = fullTag.slice(
      prefixLen,
      isSelfClosing ? fullTag.length - 2 : fullTag.length - 1,
    );

    if (tag === 'narration') {
      this.openNarration(true);
    } else {
      this.openSpeech(rawAttrSlice);
    }

    if (isSelfClosing) {
      this.closeActiveSegment();
    }
  }

  private handleCompleteClosingTag(tag: 'narration' | 'speech', fullTag: string): void {
    if (this.active?.tagged && this.active.kind === tag) {
      this.closeActiveSegment();
      return;
    }
    // Mismatched closing tag inside an open block is preserved as literal markdown;
    // stray closing tag at top-level is also treated as literal prose fallback.
    this.emitLiteralText(fullTag);
  }

  private consumeChar(ch: string): void {
    const mode = this.tagMode;

    if (mode.kind === 'none') {
      if (ch === '<') {
        this.tagMode = { kind: 'prefix', buf: '<' };
      } else {
        this.appendTextChar(ch);
      }
      return;
    }

    if (mode.kind === 'prefix') {
      // Check exact structural tag boundary transitions first.
      if (mode.buf === '<narration' || mode.buf === '<speech') {
        const tag = mode.buf === '<narration' ? 'narration' : 'speech';
        if (ch === '>') {
          const fullTag = `${mode.buf}>`;
          this.tagMode = { kind: 'none' };
          this.handleCompleteOpeningTag(tag, fullTag);
          return;
        }
        if (isWhitespace(ch) || ch === '/') {
          this.tagMode = {
            kind: 'opening-attrs',
            tag,
            buf: mode.buf + ch,
            quote: '',
          };
          return;
        }
      } else if (mode.buf === '</narration' || mode.buf === '</speech') {
        const tag = mode.buf === '</narration' ? 'narration' : 'speech';
        if (ch === '>') {
          const fullTag = `${mode.buf}>`;
          this.tagMode = { kind: 'none' };
          this.handleCompleteClosingTag(tag, fullTag);
          return;
        }
        if (isWhitespace(ch)) {
          this.tagMode = {
            kind: 'closing-tail',
            tag,
            buf: mode.buf + ch,
          };
          return;
        }
      }

      const nextBuf = mode.buf + ch;
      if (isStrictPrefixOfAnyStructural(nextBuf)) {
        this.tagMode = { kind: 'prefix', buf: nextBuf };
        return;
      }

      // Not a structural tag prefix: flush buffered characters literally.
      this.tagMode = { kind: 'none' };
      this.emitLiteralText(mode.buf);
      if (ch === '<') {
        this.tagMode = { kind: 'prefix', buf: '<' };
      } else {
        this.appendTextChar(ch);
      }
      return;
    }

    if (mode.kind === 'closing-tail') {
      if (ch === '>') {
        const fullTag = `${mode.buf}>`;
        this.tagMode = { kind: 'none' };
        this.handleCompleteClosingTag(mode.tag, fullTag);
        return;
      }
      if (isWhitespace(ch) && mode.buf.length < 64) {
        this.tagMode = { kind: 'closing-tail', tag: mode.tag, buf: mode.buf + ch };
        return;
      }
      this.tagMode = { kind: 'none' };
      this.emitLiteralText(mode.buf);
      if (ch === '<') {
        this.tagMode = { kind: 'prefix', buf: '<' };
      } else {
        this.appendTextChar(ch);
      }
      return;
    }

    // mode.kind === 'opening-attrs'
    if (mode.quote !== '') {
      const nextBuf = mode.buf + ch;
      if (nextBuf.length >= MAX_OPEN_TAG_BUFFER_LEN) {
        this.tagMode = { kind: 'none' };
        this.emitLiteralText(nextBuf);
        return;
      }
      this.tagMode = {
        kind: 'opening-attrs',
        tag: mode.tag,
        buf: nextBuf,
        quote: ch === mode.quote ? '' : mode.quote,
      };
      return;
    }

    if (ch === '>') {
      const fullTag = `${mode.buf}>`;
      this.tagMode = { kind: 'none' };
      this.handleCompleteOpeningTag(mode.tag, fullTag);
      return;
    }

    if (ch === '<') {
      // Unclosed malformed opening tag followed by another `<`: preserve prior buffer literally.
      this.tagMode = { kind: 'none' };
      this.emitLiteralText(mode.buf);
      this.tagMode = { kind: 'prefix', buf: '<' };
      return;
    }

    const nextBuf = mode.buf + ch;
    if (nextBuf.length >= MAX_OPEN_TAG_BUFFER_LEN) {
      this.tagMode = { kind: 'none' };
      this.emitLiteralText(nextBuf);
      return;
    }
    this.tagMode = {
      kind: 'opening-attrs',
      tag: mode.tag,
      buf: nextBuf,
      quote: ch === '"' || ch === "'" ? ch : '',
    };
  }
}
