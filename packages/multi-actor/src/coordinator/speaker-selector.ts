import {
  type CharacterDef,
  type CharacterId,
  DomainError,
  type RoomVisibility,
} from '@virtualism/shared';

export const MIN_ACTORS_PER_TURN = 1;
export const MAX_ACTORS_PER_TURN = 6;

export interface SelectRoomSpeakersInput {
  /** Ordered character roster in scenario declaration order. */
  readonly characterIds: readonly CharacterId[];
  /** Optional character definitions providing display names and aliases for `@mention` resolution. */
  readonly characters?: Readonly<Record<CharacterId, CharacterDef>>;
  /** Player prompt text for the current room turn. */
  readonly prompt: string;
  /** Visibility of the player's turn ('public' or { whisperTo }). */
  readonly visibility: RoomVisibility;
  /** Optional `capabilities['multi-actor'].maxActorsPerTurn` cap (clamped to 1..6). */
  readonly maxActorsPerPlayerTurn?: number;
  /** 1-based room turn number used to advance deterministic round-robin offset. */
  readonly roomTurn?: number;
  /** Explicit round-robin starting index override when provided. */
  readonly roundRobinOffset?: number;
}

export interface SelectedSpeakersResult {
  readonly speakers: readonly CharacterId[];
  readonly reason: 'whisper' | 'mention' | 'round-robin';
  readonly replyVisibility: RoomVisibility;
}

interface MentionCandidate {
  readonly lowered: string;
  readonly charId: CharacterId;
  readonly isAsciiWordTail: boolean;
}

const ASCII_SLUG_CHAR_REGEX = /[a-z0-9._-]/i;

/**
 * Clamps the configured per-turn actor limit to `[1, 6]` and bounds it by available roster size.
 */
export function clampMaxActorsPerTurn(
  configured: number | undefined,
  availableCount: number,
): number {
  if (availableCount <= 0) {
    return 0;
  }
  const requested = configured ?? availableCount;
  const clamped = Math.max(
    MIN_ACTORS_PER_TURN,
    Math.min(MAX_ACTORS_PER_TURN, Math.trunc(requested)),
  );
  return Math.min(clamped, availableCount);
}

function buildMentionCandidates(
  characterIds: readonly CharacterId[],
  characters: Readonly<Record<CharacterId, CharacterDef>> | undefined,
): readonly MentionCandidate[] {
  const candidates: MentionCandidate[] = [];
  const seenKeys = new Set<string>();

  function pushAlias(raw: string, charId: CharacterId): void {
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      return;
    }
    const lowered = trimmed.toLowerCase();
    const dedupeKey = `${charId}\u0000${lowered}`;
    if (seenKeys.has(dedupeKey)) {
      return;
    }
    seenKeys.add(dedupeKey);
    const lastChar = lowered.charAt(lowered.length - 1);
    candidates.push({
      lowered,
      charId,
      isAsciiWordTail: ASCII_SLUG_CHAR_REGEX.test(lastChar),
    });
  }

  for (const charId of characterIds) {
    pushAlias(charId, charId);
    const def = characters?.[charId];
    if (def !== undefined) {
      pushAlias(def.name, charId);
      if (def.aliases !== undefined) {
        for (const alias of def.aliases) {
          pushAlias(alias, charId);
        }
      }
    }
  }

  // Sort longest alias first so multi-word names and longer slugs match before shorter prefixes.
  candidates.sort((a, b) => b.lowered.length - a.lowered.length);
  return candidates;
}

function extractMentionedActors(
  prompt: string,
  candidates: readonly MentionCandidate[],
  maxActors: number,
): readonly CharacterId[] {
  if (candidates.length === 0 || maxActors <= 0 || !prompt.includes('@')) {
    return [];
  }

  const loweredPrompt = prompt.toLowerCase();
  const matched: CharacterId[] = [];
  const seen = new Set<CharacterId>();

  for (let i = 0; i < loweredPrompt.length; i += 1) {
    if (loweredPrompt.charCodeAt(i) !== 64 /* '@' */) {
      continue;
    }
    // Reject mid-token `@` occurrences such as email addresses (`alice@example.com`).
    if (i > 0) {
      const prevChar = loweredPrompt.charAt(i - 1);
      if (ASCII_SLUG_CHAR_REGEX.test(prevChar)) {
        continue;
      }
    }

    const tailStart = i + 1;
    if (tailStart >= loweredPrompt.length) {
      continue;
    }

    for (const candidate of candidates) {
      if (!loweredPrompt.startsWith(candidate.lowered, tailStart)) {
        continue;
      }
      const afterIdx = tailStart + candidate.lowered.length;
      if (candidate.isAsciiWordTail && afterIdx < loweredPrompt.length) {
        const nextChar = loweredPrompt.charAt(afterIdx);
        if (ASCII_SLUG_CHAR_REGEX.test(nextChar)) {
          continue;
        }
      }
      if (!seen.has(candidate.charId)) {
        seen.add(candidate.charId);
        matched.push(candidate.charId);
        if (matched.length >= maxActors) {
          return matched;
        }
      }
      break;
    }
  }

  return matched;
}

/**
 * Deterministically selects which characters respond to a player turn in a multi-actor room:
 * 1. Whisper (`{ whisperTo }`) strictly selects `[whisperTo]` with matching whisper reply visibility.
 * 2. Public prompts with explicit `@charId` / `@name` / `@alias` mentions select mentioned actors in mention order.
 * 3. Otherwise selects actors in declaration/round-robin order capped to `clamp(maxActorsPerPlayerTurn, 1..6)`.
 *
 * @throws {DomainError} `WHISPER_TARGET_NOT_IN_ROOM` when whisper targets an actor outside `characterIds`.
 */
export function selectRoomSpeakers(
  input: Readonly<SelectRoomSpeakersInput>,
): SelectedSpeakersResult {
  if (input.visibility !== 'public') {
    const targetId = input.visibility.whisperTo;
    if (!input.characterIds.includes(targetId)) {
      throw new DomainError(
        'WHISPER_TARGET_NOT_IN_ROOM',
        `Whisper target character "${targetId}" is not in this room's scenario roster`,
      );
    }
    return {
      speakers: [targetId],
      reason: 'whisper',
      replyVisibility: { whisperTo: targetId },
    };
  }

  if (input.characterIds.length === 0) {
    return {
      speakers: [],
      reason: 'round-robin',
      replyVisibility: 'public',
    };
  }

  const maxActors = clampMaxActorsPerTurn(input.maxActorsPerPlayerTurn, input.characterIds.length);
  const candidates = buildMentionCandidates(input.characterIds, input.characters);
  const mentioned = extractMentionedActors(input.prompt, candidates, maxActors);
  if (mentioned.length > 0) {
    return {
      speakers: mentioned,
      reason: 'mention',
      replyVisibility: 'public',
    };
  }

  const rosterLength = input.characterIds.length;
  const turnIndex = Math.max(1, Math.trunc(input.roomTurn ?? 1)) - 1;
  const rawOffset =
    input.roundRobinOffset !== undefined
      ? Math.trunc(input.roundRobinOffset)
      : turnIndex * maxActors;
  const startIndex = ((rawOffset % rosterLength) + rosterLength) % rosterLength;

  const selected: CharacterId[] = [];
  for (let i = 0; i < maxActors; i += 1) {
    const charId = input.characterIds[(startIndex + i) % rosterLength];
    if (charId !== undefined) {
      selected.push(charId);
    }
  }

  return {
    speakers: selected,
    reason: 'round-robin',
    replyVisibility: 'public',
  };
}
