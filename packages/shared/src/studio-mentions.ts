import {
  CAS_SHA256_PATTERN,
  type CasAssetUri,
  type CasSha256,
  type LayerId,
  parseCasSha256,
  parseLayerId,
  SLUG_ID_PATTERN,
} from './ids.ts';

export const STUDIO_LAYER_MENTION_PREFIX = '@layer:' as const;
export const STUDIO_CAS_MENTION_PREFIX = '@cas:' as const;

export interface MediaAssetSummary {
  readonly sha256: CasSha256;
  readonly uri: CasAssetUri;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly label: string;
  readonly tags: readonly string[];
  readonly createdAtMs: number;
}

export interface UploadMediaAssetInput {
  readonly label: string;
  readonly bytes: Uint8Array;
  readonly expectedMimeType?: string;
  readonly tags?: readonly string[];
}

export interface StudioAssetMentions {
  readonly layerIds: readonly LayerId[];
  readonly casSha256s: readonly CasSha256[];
}

export interface ActiveStudioAtQuery {
  readonly startOffset: number;
  readonly endOffset: number;
  readonly query: string;
}

// Captures the full non-delimiter ASCII run after `@layer:` so invalid suffixes
// (uppercase letters, slashes, >64-char slugs) fail `SLUG_ID_PATTERN` cleanly
// instead of matching a truncated prefix, while stopping before CJK or punctuation.
const LAYER_MENTION_PATTERN = /(?<![A-Za-z0-9_])@layer:([#$%&+\-./0-9=@A-Z\\^_a-z|~]+)/g;

// Unified scan preserves appearance order across mixed `@cas:<sha256>` and `cas://sha256/<sha256>`
// references while rejecting overlong or non-hex trailing characters.
const CAS_REFERENCE_PATTERN = /(?<![A-Za-z0-9_])(?:@cas:|cas:\/\/sha256\/)([A-Za-z0-9_-]+)/g;

const WHITESPACE_CHAR_PATTERN = /\s/;

export function formatLayerMention(layerId: LayerId): string {
  return `${STUDIO_LAYER_MENTION_PREFIX}${layerId}`;
}

export function formatCasMention(sha256: CasSha256): string {
  return `${STUDIO_CAS_MENTION_PREFIX}${sha256}`;
}

/**
 * Extracts canonical `@layer:<layerId>`, `@cas:<sha256>`, and `cas://sha256/<sha256>`
 * references from a Studio prompt, deduplicated in appearance order while ignoring invalid IDs.
 */
export function extractStudioAssetMentions(text: string): StudioAssetMentions {
  const layerIds: LayerId[] = [];
  const seenLayers = new Set<LayerId>();

  for (const match of text.matchAll(LAYER_MENTION_PATTERN)) {
    const rawCandidate = match[1];
    if (rawCandidate === undefined) {
      continue;
    }
    // Strip sentence-ending periods (e.g. "Update @layer:elena.") while keeping internal dots (`v1.2`).
    const candidate = rawCandidate.replace(/\.+$/, '');
    if (!SLUG_ID_PATTERN.test(candidate)) {
      continue;
    }
    const layerId = parseLayerId(candidate);
    if (!seenLayers.has(layerId)) {
      seenLayers.add(layerId);
      layerIds.push(layerId);
    }
  }

  const casSha256s: CasSha256[] = [];
  const seenCas = new Set<CasSha256>();

  for (const match of text.matchAll(CAS_REFERENCE_PATTERN)) {
    const candidate = match[1];
    if (candidate === undefined || !CAS_SHA256_PATTERN.test(candidate)) {
      continue;
    }
    const sha256 = parseCasSha256(candidate);
    if (!seenCas.has(sha256)) {
      seenCas.add(sha256);
      casSha256s.push(sha256);
    }
  }

  return { layerIds, casSha256s };
}

/**
 * Detects whether the caret at `cursorOffset` is actively typing an `@` mention token
 * preceded by start-of-string or whitespace with no whitespace between `@` and `cursorOffset`.
 */
export function detectActiveStudioAtQuery(
  text: string,
  cursorOffset: number,
): ActiveStudioAtQuery | undefined {
  if (!Number.isInteger(cursorOffset) || cursorOffset <= 0 || cursorOffset > text.length) {
    return undefined;
  }

  for (let i = cursorOffset - 1; i >= 0; i -= 1) {
    const ch = text[i];
    if (ch === undefined || WHITESPACE_CHAR_PATTERN.test(ch)) {
      return undefined;
    }
    if (ch === '@') {
      if (i > 0) {
        const prev = text[i - 1];
        if (prev === undefined || !WHITESPACE_CHAR_PATTERN.test(prev)) {
          return undefined;
        }
      }
      return {
        startOffset: i,
        endOffset: cursorOffset,
        query: text.slice(i + 1, cursorOffset),
      };
    }
  }

  return undefined;
}
