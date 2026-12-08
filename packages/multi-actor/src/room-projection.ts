import type { SessionEvent, SessionId, SessionSeq } from '@deepseek-ai/dsh-session';
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection';
import '@deepseek-ai/dsh-session-projection/types';
import { pluginRecordOf } from '@deepseek-ai/dsh-session-store';
import {
  type CharacterId,
  canonicalJsonStringify,
  characterIdSchema,
  compareUtf16,
  isPlainObject,
  type JsonObject,
  type JsonValue,
  PLUGIN_RECORD_TYPES,
  type RoomTranscriptEntry,
  type RoomTurnPayload,
  type RoomVisibility,
  sessionIdSchema,
  sessionSeqSchema,
} from '@virtualism/shared';
import { z } from 'zod';

export interface RoomProjectionState {
  readonly roomTurn: number;
  readonly transcript: readonly RoomTranscriptEntry[];
  readonly actorChildSessions: Readonly<Record<CharacterId, SessionId>>;
  readonly lastDeliveredRoomSeq: Readonly<Record<CharacterId, number>>;
  readonly actorCheckpointSeqs: Readonly<Record<CharacterId, SessionSeq>>;
}

export interface RoomProjectionWireView {
  readonly roomTurn: number;
  readonly transcript: readonly RoomTranscriptEntry[];
  readonly actorChildSessions: Readonly<Record<CharacterId, SessionId>>;
}

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    virtualismRoom: RoomProjectionWireView;
  }
}

const MAX_VIEW_CACHE_ENTRIES = 128;

export const INITIAL_ROOM_PROJECTION_STATE: RoomProjectionState = Object.freeze({
  roomTurn: 0,
  transcript: Object.freeze([]),
  actorChildSessions: Object.freeze({}),
  lastDeliveredRoomSeq: Object.freeze({}),
  actorCheckpointSeqs: Object.freeze({}),
});

export const roomVisibilitySchema: z.ZodType<RoomVisibility> = z.union([
  z.literal('public'),
  z.object({ whisperTo: characterIdSchema }),
]);

export const roomTranscriptEntrySchema: z.ZodType<RoomTranscriptEntry> = z.object({
  roomSeq: z.number().int().nonnegative(),
  roomTurn: z.number().int().nonnegative(),
  speakerKind: z.enum(['player', 'actor', 'narrator']),
  speakerId: z.string().min(1),
  markdown: z.string(),
  visibility: roomVisibilitySchema,
});

function createCharacterRecordSchema<V>(
  valueSchema: z.ZodType<V>,
): z.ZodType<Readonly<Record<CharacterId, V>>> {
  return z
    .record(z.string(), valueSchema)
    .refine(
      (raw) => Object.keys(raw).every((key) => characterIdSchema.safeParse(key).success),
      'Record keys must be valid CharacterIds',
    )
    .transform((raw) => {
      const out: Record<CharacterId, V> = {};
      for (const [key, value] of Object.entries(raw)) {
        const parsedKey = characterIdSchema.parse(key);
        out[parsedKey] = value;
      }
      return out;
    });
}

const actorChildSessionsSchema = createCharacterRecordSchema(sessionIdSchema);
const lastDeliveredRoomSeqSchema = createCharacterRecordSchema(z.number().int().nonnegative());
const actorCheckpointSeqsSchema = createCharacterRecordSchema(sessionSeqSchema);

export const roomTurnPayloadSchema: z.ZodType<RoomTurnPayload> = z.object({
  roomTurn: z.number().int().nonnegative(),
  entriesAdded: z.array(roomTranscriptEntrySchema),
  actorChildSessions: actorChildSessionsSchema,
  lastDeliveredRoomSeq: lastDeliveredRoomSeqSchema,
  actorCheckpointSeqs: actorCheckpointSeqsSchema,
});

const roomProjectionStateSchema: z.ZodType<RoomProjectionState> = z.object({
  roomTurn: z.number().int().nonnegative(),
  transcript: z.array(roomTranscriptEntrySchema),
  actorChildSessions: actorChildSessionsSchema,
  lastDeliveredRoomSeq: lastDeliveredRoomSeqSchema,
  actorCheckpointSeqs: actorCheckpointSeqsSchema,
});

const roomProjectionWireViewSchema: z.ZodType<RoomProjectionWireView> = z.object({
  roomTurn: z.number().int().nonnegative(),
  transcript: z.array(roomTranscriptEntrySchema),
  actorChildSessions: actorChildSessionsSchema,
});

export function parseRoomTurnPayload(raw: unknown): RoomTurnPayload | undefined {
  if (!isPlainObject(raw)) {
    return undefined;
  }
  const parsed = roomTurnPayloadSchema.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}

function recordShallowEqual<K extends string, V>(
  a: Readonly<Record<K, V>>,
  b: Readonly<Record<K, V>>,
): boolean {
  const entriesA = Object.entries(a);
  const entriesB = Object.entries(b);
  if (entriesA.length !== entriesB.length) {
    return false;
  }
  const mapB = new Map<string, unknown>(entriesB);
  for (const [key, value] of entriesA) {
    if (!mapB.has(key) || mapB.get(key) !== value) {
      return false;
    }
  }
  return true;
}

function transcriptEntryToJson(entry: Readonly<RoomTranscriptEntry>): JsonObject {
  const visibility: JsonValue =
    entry.visibility === 'public' ? 'public' : { whisperTo: entry.visibility.whisperTo };
  return {
    roomSeq: entry.roomSeq,
    roomTurn: entry.roomTurn,
    speakerKind: entry.speakerKind,
    speakerId: entry.speakerId,
    markdown: entry.markdown,
    visibility,
  };
}

function wireViewFingerprint(state: Readonly<RoomProjectionState>): string {
  const sortedActors: Record<string, JsonValue> = {};
  const entries = Object.entries(state.actorChildSessions).sort(([a], [b]) => compareUtf16(a, b));
  for (const [key, val] of entries) {
    if (typeof val === 'string') {
      sortedActors[key] = val;
    }
  }
  return canonicalJsonStringify({
    roomTurn: state.roomTurn,
    transcript: state.transcript.map(transcriptEntryToJson),
    actorChildSessions: sortedActors,
  });
}

/**
 * Applies a single `SessionEvent` to a `RoomProjectionState`.
 * Pure synchronous fold preserving exact `Object.is` reference on irrelevant or no-op events.
 */
export function applyRoomProjectionEvent(
  state: RoomProjectionState,
  event: SessionEvent,
): RoomProjectionState {
  const record = pluginRecordOf(event);
  if (record === undefined || record.type !== PLUGIN_RECORD_TYPES.roomTurn) {
    return state;
  }
  const parsed = parseRoomTurnPayload(record.data);
  if (parsed === undefined) {
    return state;
  }

  const nextTranscript =
    parsed.entriesAdded.length === 0
      ? state.transcript
      : [...state.transcript, ...parsed.entriesAdded];

  if (
    parsed.roomTurn === state.roomTurn &&
    nextTranscript === state.transcript &&
    recordShallowEqual(parsed.actorChildSessions, state.actorChildSessions) &&
    recordShallowEqual(parsed.lastDeliveredRoomSeq, state.lastDeliveredRoomSeq) &&
    recordShallowEqual(parsed.actorCheckpointSeqs, state.actorCheckpointSeqs)
  ) {
    return state;
  }

  return {
    roomTurn: parsed.roomTurn,
    transcript: nextTranscript,
    actorChildSessions: parsed.actorChildSessions,
    lastDeliveredRoomSeq: parsed.lastDeliveredRoomSeq,
    actorCheckpointSeqs: parsed.actorCheckpointSeqs,
  };
}

/**
 * Pure helper folding an ordered event log into a `RoomProjectionState`, optionally
 * stopping before any room turn exceeding `maxRoomTurn`.
 */
export function foldRoomProjectionEvents(
  events: readonly SessionEvent[],
  options?: Readonly<{ readonly maxRoomTurn?: number }>,
): RoomProjectionState {
  let state = INITIAL_ROOM_PROJECTION_STATE;
  const maxRoomTurn = options?.maxRoomTurn;
  for (const event of events) {
    if (maxRoomTurn !== undefined) {
      const record = pluginRecordOf(event);
      if (record !== undefined && record.type === PLUGIN_RECORD_TYPES.roomTurn) {
        const parsed = parseRoomTurnPayload(record.data);
        if (parsed !== undefined && parsed.roomTurn > maxRoomTurn) {
          continue;
        }
      }
    }
    state = applyRoomProjectionEvent(state, event);
  }
  return state;
}

/**
 * Creates the `virtualismRoom` session projection folding `plugin:virtualism/room-turn`
 * events with a bounded canonical wire-view cache preserving `Object.is` identity whenever
 * client-visible transcript and actor bindings are unchanged.
 */
export function createVirtualismRoomProjection(): ProjectionDefinition<
  'virtualismRoom',
  RoomProjectionState
> & {
  wire: NonNullable<ProjectionDefinition<'virtualismRoom', RoomProjectionState>['wire']>;
} {
  const viewCache = new Map<string, RoomProjectionWireView>();

  return {
    key: 'virtualismRoom',
    stateVersion: 1,
    stateSchema: roomProjectionStateSchema,
    init: () => INITIAL_ROOM_PROJECTION_STATE,
    apply: applyRoomProjectionEvent,
    wire: {
      viewSchema: roomProjectionWireViewSchema,
      view(state: RoomProjectionState): RoomProjectionWireView {
        const fingerprint = wireViewFingerprint(state);
        const cached = viewCache.get(fingerprint);
        if (cached !== undefined) {
          viewCache.delete(fingerprint);
          viewCache.set(fingerprint, cached);
          return cached;
        }

        const view: RoomProjectionWireView = {
          roomTurn: state.roomTurn,
          transcript: state.transcript,
          actorChildSessions: state.actorChildSessions,
        };
        if (viewCache.size >= MAX_VIEW_CACHE_ENTRIES) {
          const oldestKey = viewCache.keys().next().value;
          if (oldestKey !== undefined) {
            viewCache.delete(oldestKey);
          }
        }
        viewCache.set(fingerprint, view);
        return view;
      },
    },
  };
}
