import {
  BUILTIN_CAPABILITY_IDS,
  type CharacterDef,
  createNarrativeStreamParser,
  isPlainObject,
  type LayerId,
  type NarrativeSegment,
  type NarrativeStreamParser,
  PLUGIN_RECORD_TYPES,
  type RoomTranscriptEntry,
  type RoomTurnPayload,
  type ScenarioId,
  type ScenarioLockPayload,
  type SessionId,
  type VirtualismCoreToolName,
} from '@virtualism/shared';
import { createObservableStore, type ObservableSnapshot } from '../../../shared/store.ts';

export type NarrativeTurnStatus = 'streaming' | 'completed' | 'aborted' | 'error' | 'interrupted';

export interface TurnReasoningEntry {
  readonly id: string;
  readonly step: number;
  readonly text: string;
  readonly streaming: boolean;
}

export interface TurnToolInvocation {
  readonly callId: string;
  readonly step: number;
  readonly name: string;
  readonly argumentsRaw: string;
  readonly status: 'running' | 'success' | 'error';
  readonly resultText?: string;
  readonly resultJson?: unknown;
  readonly errorReason?: string;
}

export interface NarrativeTurn {
  readonly turn: number;
  readonly status: NarrativeTurnStatus;
  readonly openingTitle?: string;
  readonly userText?: string;
  readonly userTimeMs?: number;
  readonly reasoning: readonly TurnReasoningEntry[];
  readonly segments: readonly NarrativeSegment[];
  readonly roomEntries: readonly RoomTranscriptEntry[];
  readonly toolCalls: readonly TurnToolInvocation[];
  readonly errorMessage?: string;
}

export interface SelectedModelRoute {
  readonly provider: string;
  readonly model: string;
  readonly reasoningEffort?: string;
}

export interface NarrativeTimelineSnapshot {
  readonly turns: readonly NarrativeTurn[];
  readonly characters: Readonly<Record<string, CharacterDef>>;
  readonly actorChildSessions: Readonly<Record<string, SessionId>>;
  readonly scenarioId?: ScenarioId;
  readonly worldTitle?: string;
  readonly selectedModel?: SelectedModelRoute;
  readonly mode: 'dm' | 'multi-agent';
  /** False when the session runs without `drama-xml` (pure natural Markdown companion chat). */
  readonly dramaXmlEnabled: boolean;
  readonly hasStateTracking?: boolean;
  readonly activeToolNames?: readonly VirtualismCoreToolName[];
  readonly layerOrder?: readonly LayerId[];
  readonly revision: number;
}

/**
 * Narrow structural representation of durable & transient session events consumed
 * by the React-free timeline folder, matching `@deepseek-ai/dsh-session` + live chunks.
 */
export interface TimelineEventLike {
  readonly type: string;
  readonly seq?: number;
  readonly time?: number;
  readonly data: unknown;
}

export interface TurnStreamStore extends ObservableSnapshot<NarrativeTimelineSnapshot> {
  reset(): void;
  applyEvent(event: Readonly<TimelineEventLike>): void;
  applyEvents(events: readonly TimelineEventLike[]): void;
}

interface MutableTurnState {
  readonly turn: number;
  status: NarrativeTurnStatus;
  openingTitle?: string;
  userText?: string;
  userTimeMs?: number;
  /** Committed segments per completed step, keyed by step number. */
  committedStepSegments: Map<number, readonly NarrativeSegment[]>;
  /** Active live streaming parser per step (replaced once `assistant/message` settles). */
  liveStepParsers: Map<number, NarrativeStreamParser>;
  liveStepSegments: Map<number, readonly NarrativeSegment[]>;
  /** Reasoning entries keyed by `${step}:${blockIndex}`. */
  reasoningMap: Map<string, TurnReasoningEntry>;
  /** Ordered tool calls keyed by callId. */
  toolCallOrder: string[];
  toolCallsMap: Map<string, TurnToolInvocation>;
  /** Multi-agent room transcript entries for this turn keyed by roomSeq. */
  roomEntriesMap: Map<number, RoomTranscriptEntry>;
  errorMessage?: string;
}

function extractTextFromContentBlocks(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }
  if (!Array.isArray(content)) {
    return '';
  }
  const parts: string[] = [];
  for (const block of content) {
    if (isPlainObject(block) && block['type'] === 'text' && typeof block['text'] === 'string') {
      parts.push(block['text']);
    }
  }
  return parts.join('');
}

function extractReasoningFromContentBlocks(content: unknown): readonly string[] {
  if (!Array.isArray(content)) {
    return [];
  }
  const parts: string[] = [];
  for (const block of content) {
    if (
      isPlainObject(block) &&
      block['type'] === 'reasoning' &&
      typeof block['text'] === 'string' &&
      block['text'].length > 0
    ) {
      parts.push(block['text']);
    }
  }
  return parts;
}

function tryParseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function isScenarioLockPayload(value: unknown): value is ScenarioLockPayload {
  if (!isPlainObject(value)) {
    return false;
  }
  return (
    value['schemaVersion'] === 1 &&
    typeof value['scenarioId'] === 'string' &&
    isPlainObject(value['characterSnapshots'])
  );
}

function isRoomTurnPayload(value: unknown): value is RoomTurnPayload {
  if (!isPlainObject(value)) {
    return false;
  }
  return (
    typeof value['roomTurn'] === 'number' &&
    Array.isArray(value['entriesAdded']) &&
    isPlainObject(value['actorChildSessions'])
  );
}

function buildCombinedSegments(turnState: MutableTurnState): readonly NarrativeSegment[] {
  const stepNumbers = new Set<number>([
    ...turnState.committedStepSegments.keys(),
    ...turnState.liveStepSegments.keys(),
  ]);
  const sortedSteps = [...stepNumbers].sort((a, b) => a - b);
  const combined: NarrativeSegment[] = [];
  let seqIdx = 0;

  for (const step of sortedSteps) {
    const committed = turnState.committedStepSegments.get(step);
    const stepSegments = committed ?? turnState.liveStepSegments.get(step) ?? [];
    for (const seg of stepSegments) {
      // Ensure globally unique segment IDs across multi-step turns while remaining deterministic.
      const uniqueId =
        sortedSteps.length <= 1 && step === 0 ? seg.id : `t${turnState.turn}-s${step}-${seqIdx}`;
      seqIdx += 1;
      if (seg.kind === 'narration') {
        combined.push({
          kind: 'narration',
          id: uniqueId,
          markdown: seg.markdown,
          closed: seg.closed,
        });
      } else {
        combined.push({
          kind: 'speech',
          id: uniqueId,
          characterId: seg.characterId,
          attributes: seg.attributes,
          markdown: seg.markdown,
          closed: seg.closed,
        });
      }
    }
  }

  return combined;
}

function materializeTurn(state: MutableTurnState): NarrativeTurn {
  const toolCalls: TurnToolInvocation[] = [];
  for (const callId of state.toolCallOrder) {
    const entry = state.toolCallsMap.get(callId);
    if (entry !== undefined) {
      toolCalls.push(entry);
    }
  }

  const roomEntries = [...state.roomEntriesMap.values()].sort((a, b) => a.roomSeq - b.roomSeq);

  return {
    turn: state.turn,
    status: state.status,
    ...(state.openingTitle !== undefined ? { openingTitle: state.openingTitle } : {}),
    ...(state.userText !== undefined ? { userText: state.userText } : {}),
    ...(state.userTimeMs !== undefined ? { userTimeMs: state.userTimeMs } : {}),
    reasoning: [...state.reasoningMap.values()],
    segments: buildCombinedSegments(state),
    roomEntries,
    toolCalls,
    ...(state.errorMessage !== undefined ? { errorMessage: state.errorMessage } : {}),
  };
}

/**
 * React-free store folding durable DSH session events, `plugin:virtualism/scenario-lock`
 * Turn-0 openings, `plugin:virtualism/room-turn` multi-actor transcripts, and transient
 * `assistant/live-chunk` deltas through `@virtualism/shared` `createNarrativeStreamParser()`.
 */
export function createTurnStreamStore(): TurnStreamStore {
  const initialSnapshot: NarrativeTimelineSnapshot = {
    turns: [],
    characters: {},
    actorChildSessions: {},
    mode: 'dm',
    dramaXmlEnabled: true,
    revision: 0,
  };

  const store = createObservableStore<NarrativeTimelineSnapshot>(initialSnapshot);

  let turnsByNumber = new Map<number, MutableTurnState>();
  let currentTurnNumber = 0;
  let characters: Record<string, CharacterDef> = {};
  let actorChildSessions: Record<string, SessionId> = {};
  let scenarioId: ScenarioId | undefined;
  let worldTitle: string | undefined;
  let selectedModel: SelectedModelRoute | undefined;
  let mode: 'dm' | 'multi-agent' = 'dm';
  let dramaXmlEnabled = true;
  let hasStateTracking: boolean | undefined;
  let activeToolNames: readonly VirtualismCoreToolName[] | undefined;
  let layerOrder: readonly LayerId[] | undefined;
  let revision = 0;

  const ensureTurn = (turn: number): MutableTurnState => {
    const existing = turnsByNumber.get(turn);
    if (existing !== undefined) {
      return existing;
    }
    const created: MutableTurnState = {
      turn,
      status: turn === 0 ? 'completed' : 'streaming',
      committedStepSegments: new Map(),
      liveStepParsers: new Map(),
      liveStepSegments: new Map(),
      reasoningMap: new Map(),
      toolCallOrder: [],
      toolCallsMap: new Map(),
      roomEntriesMap: new Map(),
    };
    turnsByNumber.set(turn, created);
    return created;
  };

  const publish = (): void => {
    revision += 1;
    const orderedTurns = [...turnsByNumber.keys()]
      .sort((a, b) => a - b)
      .map((turnNum) => {
        const state = turnsByNumber.get(turnNum);
        return state !== undefined ? materializeTurn(state) : null;
      })
      .filter((item): item is NarrativeTurn => item !== null);

    store.set({
      turns: orderedTurns,
      characters: { ...characters },
      actorChildSessions: { ...actorChildSessions },
      ...(scenarioId !== undefined ? { scenarioId } : {}),
      ...(worldTitle !== undefined ? { worldTitle } : {}),
      ...(selectedModel !== undefined ? { selectedModel } : {}),
      mode,
      dramaXmlEnabled,
      ...(hasStateTracking !== undefined ? { hasStateTracking } : {}),
      ...(activeToolNames !== undefined ? { activeToolNames } : {}),
      ...(layerOrder !== undefined ? { layerOrder } : {}),
      revision,
    });
  };

  const foldSingleEvent = (event: Readonly<TimelineEventLike>): boolean => {
    if (event.type === PLUGIN_RECORD_TYPES.scenarioLock) {
      if (!isScenarioLockPayload(event.data)) {
        return false;
      }
      scenarioId = event.data.scenarioId;
      mode = event.data.mode;
      characters = { ...event.data.characterSnapshots };
      const characterList = Object.values(characters);
      worldTitle =
        event.data.worldSnapshot?.title ??
        (characterList.length === 1 ? characterList[0]?.name : undefined);
      dramaXmlEnabled =
        event.data.capabilities === undefined
          ? true
          : Object.hasOwn(event.data.capabilities, BUILTIN_CAPABILITY_IDS.dramaXml);
      hasStateTracking =
        event.data.hasStateTracking ??
        (event.data.mergedStateContract !== undefined ||
          Object.keys(event.data.initialWorldState).length > 0);
      activeToolNames =
        event.data.activeToolNames !== undefined ? [...event.data.activeToolNames] : undefined;
      layerOrder = event.data.layerOrder !== undefined ? [...event.data.layerOrder] : undefined;

      if (event.data.selectedOpening !== undefined) {
        const turn0 = ensureTurn(0);
        turn0.status = 'completed';
        turn0.openingTitle = event.data.selectedOpening.title;
        turn0.committedStepSegments.set(0, [...event.data.selectedOpening.segments]);
      }
      return true;
    }

    if (event.type === PLUGIN_RECORD_TYPES.roomTurn) {
      if (!isRoomTurnPayload(event.data)) {
        return false;
      }
      mode = 'multi-agent';
      actorChildSessions = { ...actorChildSessions, ...event.data.actorChildSessions };
      const turnState = ensureTurn(event.data.roomTurn);
      turnState.status = 'completed';
      currentTurnNumber = Math.max(currentTurnNumber, event.data.roomTurn);
      for (const entry of event.data.entriesAdded) {
        turnState.roomEntriesMap.set(entry.roomSeq, entry);
      }
      return true;
    }

    const data = isPlainObject(event.data) ? event.data : undefined;
    if (data === undefined) {
      return false;
    }

    switch (event.type) {
      case 'model/selection': {
        const provider = data['provider'];
        const model = data['model'];
        const effort = data['reasoningEffort'];
        if (
          typeof provider !== 'string' ||
          provider.length === 0 ||
          typeof model !== 'string' ||
          model.length === 0
        ) {
          return false;
        }
        selectedModel = {
          provider,
          model,
          ...(typeof effort === 'string' && effort.length > 0 ? { reasoningEffort: effort } : {}),
        };
        return true;
      }

      case 'request/header': {
        const header = isPlainObject(data['header']) ? data['header'] : undefined;
        const config =
          header !== undefined && isPlainObject(header['config']) ? header['config'] : undefined;
        const provider = config?.['provider'];
        const model = config?.['model'];
        const effort = config?.['reasoningEffort'];
        if (
          typeof provider !== 'string' ||
          provider.length === 0 ||
          typeof model !== 'string' ||
          model.length === 0
        ) {
          return false;
        }
        selectedModel = {
          provider,
          model,
          ...(typeof effort === 'string' && effort.length > 0 ? { reasoningEffort: effort } : {}),
        };
        return true;
      }

      case 'turn/start': {
        const turn = data['turn'];
        if (typeof turn !== 'number' || !Number.isInteger(turn) || turn < 0) {
          return false;
        }
        currentTurnNumber = turn;
        const turnState = ensureTurn(turn);
        turnState.status = 'streaming';
        return true;
      }

      case 'user/message': {
        const source = isPlainObject(data['source']) ? data['source'] : undefined;
        const sourceKind = source?.['kind'];
        // Skip Virtualism ephemeral tail frames and non-user synthetic system injections.
        if (sourceKind === 'virtualism:ephemeral-tail') {
          return false;
        }
        if (typeof sourceKind === 'string' && sourceKind !== 'user') {
          return false;
        }

        const text = extractTextFromContentBlocks(data['content']);
        if (text.trim().length === 0) {
          return false;
        }
        const targetTurn = currentTurnNumber > 0 ? currentTurnNumber : 1;
        currentTurnNumber = targetTurn;
        const turnState = ensureTurn(targetTurn);
        turnState.userText =
          turnState.userText !== undefined && turnState.userText.length > 0
            ? `${turnState.userText}\n${text}`
            : text;
        if (typeof event.time === 'number') {
          turnState.userTimeMs = event.time;
        }
        return true;
      }

      case 'assistant/live-chunk': {
        const turn = data['turn'];
        const step = data['step'];
        const chunk = isPlainObject(data['chunk']) ? data['chunk'] : undefined;
        if (typeof turn !== 'number' || typeof step !== 'number' || chunk === undefined) {
          return false;
        }
        currentTurnNumber = Math.max(currentTurnNumber, turn);
        const turnState = ensureTurn(turn);
        turnState.status = 'streaming';

        const chunkType = chunk['type'];
        if (chunkType === 'text-delta' && typeof chunk['text'] === 'string') {
          let parser = turnState.liveStepParsers.get(step);
          if (parser === undefined) {
            parser = createNarrativeStreamParser();
            turnState.liveStepParsers.set(step, parser);
          }
          const updatedSegments = parser.push(chunk['text']);
          turnState.liveStepSegments.set(step, updatedSegments);
          return true;
        }

        if (chunkType === 'reasoning-delta' && typeof chunk['text'] === 'string') {
          const index = typeof chunk['index'] === 'number' ? chunk['index'] : 0;
          const rKey = `${step}:${index}`;
          const prev = turnState.reasoningMap.get(rKey);
          turnState.reasoningMap.set(rKey, {
            id: `r-${turn}-${step}-${index}`,
            step,
            text: `${prev?.text ?? ''}${chunk['text']}`,
            streaming: true,
          });
          return true;
        }

        if (chunkType === 'tool-call-delta' && typeof chunk['id'] === 'string') {
          const callId = chunk['id'];
          const prev = turnState.toolCallsMap.get(callId);
          const name = typeof chunk['name'] === 'string' ? chunk['name'] : (prev?.name ?? '');
          const delta = typeof chunk['argumentsDelta'] === 'string' ? chunk['argumentsDelta'] : '';
          if (prev === undefined) {
            turnState.toolCallOrder.push(callId);
          }
          turnState.toolCallsMap.set(callId, {
            callId,
            step,
            name,
            argumentsRaw: `${prev?.argumentsRaw ?? ''}${delta}`,
            status: prev?.status ?? 'running',
            ...(prev?.resultText !== undefined ? { resultText: prev.resultText } : {}),
            ...(prev?.resultJson !== undefined ? { resultJson: prev.resultJson } : {}),
            ...(prev?.errorReason !== undefined ? { errorReason: prev.errorReason } : {}),
          });
          return true;
        }

        return false;
      }

      case 'assistant/message': {
        const turn = data['turn'];
        const step = data['step'];
        const message = isPlainObject(data['message']) ? data['message'] : undefined;
        if (typeof turn !== 'number' || typeof step !== 'number' || message === undefined) {
          return false;
        }
        currentTurnNumber = Math.max(currentTurnNumber, turn);
        const turnState = ensureTurn(turn);

        // Settle authoritative narrative segments for this step, superseding live chunk buffer.
        const rawText = extractTextFromContentBlocks(message['content']);
        const parser = createNarrativeStreamParser();
        parser.push(rawText);
        const finalSegments = parser.finish();
        turnState.liveStepParsers.delete(step);
        turnState.liveStepSegments.delete(step);
        if (finalSegments.length > 0) {
          turnState.committedStepSegments.set(step, finalSegments);
        }

        // Settle reasoning blocks for this step.
        const reasoningTexts = extractReasoningFromContentBlocks(message['content']);
        for (const [rKey, entry] of turnState.reasoningMap.entries()) {
          if (entry.step === step) {
            turnState.reasoningMap.delete(rKey);
          }
        }
        reasoningTexts.forEach((text, idx) => {
          turnState.reasoningMap.set(`${step}:${idx}`, {
            id: `r-${turn}-${step}-${idx}`,
            step,
            text,
            streaming: false,
          });
        });

        // Capture any tool-call blocks present inside assistant content.
        if (Array.isArray(message['content'])) {
          for (const block of message['content']) {
            if (
              isPlainObject(block) &&
              block['type'] === 'tool-call' &&
              typeof block['id'] === 'string' &&
              typeof block['name'] === 'string'
            ) {
              const callId = block['id'];
              const prev = turnState.toolCallsMap.get(callId);
              if (prev === undefined) {
                turnState.toolCallOrder.push(callId);
              }
              turnState.toolCallsMap.set(callId, {
                callId,
                step,
                name: block['name'],
                argumentsRaw:
                  typeof block['arguments'] === 'string'
                    ? block['arguments']
                    : (prev?.argumentsRaw ?? ''),
                status: prev?.status ?? 'running',
                ...(prev?.resultText !== undefined ? { resultText: prev.resultText } : {}),
                ...(prev?.resultJson !== undefined ? { resultJson: prev.resultJson } : {}),
                ...(prev?.errorReason !== undefined ? { errorReason: prev.errorReason } : {}),
              });
            }
          }
        }

        if (data['interrupted'] === true) {
          turnState.status = 'interrupted';
        }
        return true;
      }

      case 'tool/call': {
        const turn = data['turn'];
        const step = data['step'];
        const callId = data['callId'];
        const name = data['name'];
        const args = data['arguments'];
        if (
          typeof turn !== 'number' ||
          typeof step !== 'number' ||
          typeof callId !== 'string' ||
          typeof name !== 'string'
        ) {
          return false;
        }
        const turnState = ensureTurn(turn);
        const prev = turnState.toolCallsMap.get(callId);
        if (prev === undefined) {
          turnState.toolCallOrder.push(callId);
        }
        turnState.toolCallsMap.set(callId, {
          callId,
          step,
          name,
          argumentsRaw: typeof args === 'string' ? args : (prev?.argumentsRaw ?? ''),
          status: prev?.status ?? 'running',
          ...(prev?.resultText !== undefined ? { resultText: prev.resultText } : {}),
          ...(prev?.resultJson !== undefined ? { resultJson: prev.resultJson } : {}),
          ...(prev?.errorReason !== undefined ? { errorReason: prev.errorReason } : {}),
        });
        return true;
      }

      case 'tool/result': {
        const turn = data['turn'];
        const step = data['step'];
        const message = isPlainObject(data['message']) ? data['message'] : undefined;
        if (typeof turn !== 'number' || typeof step !== 'number' || message === undefined) {
          return false;
        }
        const source = isPlainObject(message['source']) ? message['source'] : undefined;
        const callId =
          typeof source?.['callId'] === 'string'
            ? source['callId']
            : typeof message['callId'] === 'string'
              ? message['callId']
              : undefined;
        if (callId === undefined) {
          return false;
        }
        const turnState = ensureTurn(turn);
        const prev = turnState.toolCallsMap.get(callId);
        if (prev === undefined) {
          turnState.toolCallOrder.push(callId);
        }
        const resultText = extractTextFromContentBlocks(message['content']);
        const isError = message['isError'] === true || isPlainObject(data['error']);
        const errObj = isPlainObject(data['error']) ? data['error'] : undefined;
        const errorReason =
          typeof errObj?.['reason'] === 'string'
            ? errObj['reason']
            : typeof errObj?.['code'] === 'string'
              ? errObj['code']
              : undefined;

        turnState.toolCallsMap.set(callId, {
          callId,
          step,
          name: prev?.name ?? 'tool',
          argumentsRaw: prev?.argumentsRaw ?? '',
          status: isError ? 'error' : 'success',
          resultText,
          resultJson: tryParseJson(resultText),
          ...(errorReason !== undefined ? { errorReason } : {}),
        });
        return true;
      }

      case 'turn/end': {
        const turn = data['turn'];
        const reason = isPlainObject(data['reason']) ? data['reason'] : undefined;
        if (typeof turn !== 'number' || reason === undefined) {
          return false;
        }
        const turnState = ensureTurn(turn);

        // Finalize any live parsers still open when turn ends.
        for (const [step, parser] of turnState.liveStepParsers.entries()) {
          const flushed = parser.finish();
          if (flushed.length > 0 && !turnState.committedStepSegments.has(step)) {
            turnState.committedStepSegments.set(step, flushed);
          }
        }
        turnState.liveStepParsers.clear();
        turnState.liveStepSegments.clear();

        // Mark all reasoning blocks as non-streaming.
        for (const [rKey, entry] of turnState.reasoningMap.entries()) {
          if (entry.streaming) {
            turnState.reasoningMap.set(rKey, { ...entry, streaming: false });
          }
        }

        const kind = reason['kind'];
        if (kind === 'completed' || kind === 'max-tokens' || kind === 'forked') {
          turnState.status = 'completed';
        } else if (kind === 'aborted' || kind === 'blocked') {
          turnState.status = 'aborted';
        } else if (kind === 'interrupted') {
          turnState.status = 'interrupted';
        } else if (kind === 'error') {
          turnState.status = 'error';
          const errPayload = isPlainObject(reason['error']) ? reason['error'] : undefined;
          if (typeof errPayload?.['message'] === 'string') {
            turnState.errorMessage = errPayload['message'];
          }
        }
        return true;
      }

      default:
        return false;
    }
  };

  return {
    getSnapshot(): NarrativeTimelineSnapshot {
      return store.getSnapshot();
    },

    subscribe(listener: () => void): () => void {
      return store.subscribe(listener);
    },

    reset(): void {
      turnsByNumber = new Map();
      currentTurnNumber = 0;
      characters = {};
      actorChildSessions = {};
      scenarioId = undefined;
      worldTitle = undefined;
      selectedModel = undefined;
      mode = 'dm';
      dramaXmlEnabled = true;
      hasStateTracking = undefined;
      activeToolNames = undefined;
      layerOrder = undefined;
      revision = 0;
      store.set(initialSnapshot);
    },

    applyEvent(event: Readonly<TimelineEventLike>): void {
      if (foldSingleEvent(event)) {
        publish();
      }
    },

    applyEvents(events: readonly TimelineEventLike[]): void {
      let mutated = false;
      for (const event of events) {
        if (foldSingleEvent(event)) {
          mutated = true;
        }
      }
      if (mutated) {
        publish();
      }
    },
  };
}
