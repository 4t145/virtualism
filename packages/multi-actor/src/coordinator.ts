import { randomUUID } from 'node:crypto';
import type { Context } from '@deepseek-ai/cordis';
import { type Agent, type AgentRegistry, installModelSelection } from '@deepseek-ai/dsh-agent';
import type AgentDefaultModelConfig from '@deepseek-ai/dsh-agent-default-model';
import { createUserMessage } from '@deepseek-ai/dsh-llm';
import { extractTextContent } from '@deepseek-ai/dsh-llm/message';
import {
  type Session,
  type SessionEvent,
  SessionId,
  SessionSeq,
  type SessionStore,
} from '@deepseek-ai/dsh-session';
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection';
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store';
import type {
  SubagentActivation,
  SubagentResult,
  SubagentRuntime,
} from '@deepseek-ai/dsh-subagent';
import type { VirtualismPromptsService } from '@virtualism/prompt-composer';
import {
  assertNever,
  BUILTIN_CAPABILITY_IDS,
  type CharacterDef,
  type CharacterId,
  DomainError,
  type FoldedLayerComposition,
  foldLayerStack,
  isPlainObject,
  type JsonObject,
  type NarrativeSegment,
  PLUGIN_RECORD_TYPES,
  type PromptLayerDef,
  parseCharacterId,
  parseLayerId,
  type RoomTranscriptEntry,
  type RoomTurnPayload,
  type RoomVisibility,
  type ScenarioLockPayload,
  type VirtualismAssetsServiceFace,
  type VirtualismRpcRequest,
  type VirtualismRpcResponse,
} from '@virtualism/shared';
import { selectRoomSpeakers } from './coordinator/speaker-selector.ts';
import type { RoomProjectionState } from './room-projection.ts';

export {
  clampMaxActorsPerTurn,
  MAX_ACTORS_PER_TURN,
  MIN_ACTORS_PER_TURN,
  type SelectedSpeakersResult,
  type SelectRoomSpeakersInput,
  selectRoomSpeakers,
} from './coordinator/speaker-selector.ts';

const SUBAGENT_NAME_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
const MAX_SUBAGENT_NAME_LENGTH = 32;

export interface RoomCoordinatorDeps {
  readonly sessions: SessionStore;
  readonly agents: AgentRegistry;
  readonly subagents: SubagentRuntime;
  readonly sessionQuery: Context['sessionQuery'];
  readonly prompts: VirtualismPromptsService;
  readonly roomHandle: ProjectionHandle<RoomProjectionState>;
  readonly assets?: VirtualismAssetsServiceFace;
  readonly getAssets?: () => VirtualismAssetsServiceFace | undefined;
  readonly agentDefaultModel?: AgentDefaultModelConfig;
  readonly getAgentDefaultModel?: () => AgentDefaultModelConfig | undefined;
}

export interface RoomTurnRequest {
  readonly prompt: string;
  readonly visibility?: RoomVisibility;
}

export interface BuildSingleActorLockInput {
  readonly parentLock: Readonly<ScenarioLockPayload>;
  readonly parentRoomSessionId: SessionId;
  readonly character: Readonly<CharacterDef>;
  /** Folded layer composition resolved from `parentLock.layerOrder` for layer-composed rooms. */
  readonly foldedLayer?: Readonly<FoldedLayerComposition>;
  readonly prompts: VirtualismPromptsService;
}

function escapeXmlAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

/**
 * Determines whether a room transcript entry is visible to `actorId`.
 * Public messages are visible to all actors; whispers are visible exclusively to `whisperTo`.
 */
export function isVisibleToActor(visibility: RoomVisibility, actorId: CharacterId): boolean {
  return visibility === 'public' || visibility.whisperTo === actorId;
}

/**
 * Filters room transcript entries strictly to those newer than `afterRoomSeq` and visible to `actorId`.
 */
export function filterTranscriptForActor(
  entries: readonly RoomTranscriptEntry[],
  actorId: CharacterId,
  afterRoomSeq: number,
): readonly RoomTranscriptEntry[] {
  return entries.filter(
    (entry) => entry.roomSeq > afterRoomSeq && isVisibleToActor(entry.visibility, actorId),
  );
}

/**
 * Serializes incremental visible room transcript entries as canonical `<room_transcript>` XML.
 */
export function formatRoomTranscriptXml(
  roomTurn: number,
  entries: readonly RoomTranscriptEntry[],
): string {
  const lines = entries.map((entry) => {
    const visibilityAttrs =
      entry.visibility === 'public'
        ? 'visibility="public"'
        : `visibility="whisper" whisper_to="${escapeXmlAttr(entry.visibility.whisperTo)}"`;
    return `  <entry seq="${entry.roomSeq}" turn="${entry.roomTurn}" speaker="${escapeXmlAttr(entry.speakerId)}" kind="${entry.speakerKind}" ${visibilityAttrs}>\n${entry.markdown}\n  </entry>`;
  });
  return `<room_transcript room_turn="${roomTurn}">\n${lines.join('\n')}\n</room_transcript>`;
}

/**
 * Normalizes a `CharacterId` into a valid `dsh-subagent` child name (`[a-z][a-z0-9-]{0,31}`, not `lead`).
 */
export function sanitizeSubagentActorName(charId: CharacterId): string {
  if (charId !== 'lead' && SUBAGENT_NAME_PATTERN.test(charId)) {
    return charId;
  }
  const normalized = charId
    .toLowerCase()
    .replaceAll(/[^a-z0-9-]/g, '-')
    .replaceAll(/-+/g, '-')
    .replace(/^-+/, '');
  const prefixed = /^[a-z]/.test(normalized) ? normalized : `actor-${normalized || 'member'}`;
  const safe = prefixed === 'lead' ? 'actor-lead' : prefixed;
  return safe.slice(0, MAX_SUBAGENT_NAME_LENGTH);
}

function serializeNarrativeSegment(segment: NarrativeSegment): JsonObject {
  switch (segment.kind) {
    case 'narration':
      return {
        kind: segment.kind,
        id: segment.id,
        markdown: segment.markdown,
        closed: segment.closed,
      };
    case 'speech':
      return {
        kind: segment.kind,
        id: segment.id,
        characterId: segment.characterId,
        attributes: { ...segment.attributes },
        markdown: segment.markdown,
        closed: segment.closed,
      };
    default:
      return assertNever(segment);
  }
}

function buildCastCapabilityForActor(character: Readonly<CharacterDef>): JsonObject {
  const presentation: Record<string, string | number | JsonObject> = {};
  if (character.presentation.avatar !== undefined) {
    presentation['avatar'] = character.presentation.avatar;
  }
  if (character.presentation.sprites !== undefined) {
    presentation['sprites'] = { ...character.presentation.sprites };
  }
  if (character.presentation.accentHue !== undefined) {
    presentation['accentHue'] = character.presentation.accentHue;
  }
  if (character.presentation.voice !== undefined) {
    const voice: Record<string, string> = {};
    if (character.presentation.voice.providerId !== undefined) {
      voice['providerId'] = character.presentation.voice.providerId;
    }
    if (character.presentation.voice.voiceId !== undefined) {
      voice['voiceId'] = character.presentation.voice.voiceId;
    }
    presentation['voice'] = voice;
  }

  const actorProfile: Record<string, string | readonly string[] | JsonObject> = {
    id: character.id,
    name: character.name,
    presentation,
  };
  if (character.aliases !== undefined) {
    actorProfile['aliases'] = [...character.aliases];
  }
  return { actors: { [character.id]: actorProfile } };
}

/**
 * Builds an actor-exclusive single-character `ScenarioLockPayload` for Tier 0 pre-binding.
 * Only world axioms and `character`'s persona are compiled into `compiledTier0`; the parent
 * room's `mergedStateContract` and `roomParentSessionId` are preserved so shared public state
 * reads/writes target the parent room while keeping all secret fields scrubbed across actors.
 *
 * @throws {DomainError} When Tier 0 compilation fails (e.g. forbidden dynamic macro).
 */
export function buildSingleActorScenarioLock(
  input: Readonly<BuildSingleActorLockInput>,
): ScenarioLockPayload {
  const { parentLock, parentRoomSessionId, character, foldedLayer, prompts } = input;

  const filteredTriggersSnapshot =
    parentLock.triggersSnapshot !== undefined
      ? parentLock.triggersSnapshot.filter(
          (trigger) => trigger.actor === undefined || trigger.actor === character.id,
        )
      : undefined;

  const openingsCap: JsonObject | undefined =
    parentLock.selectedOpening !== undefined
      ? {
          items: {
            [parentLock.selectedOpening.id]: {
              id: parentLock.selectedOpening.id,
              title: parentLock.selectedOpening.title,
              segments: parentLock.selectedOpening.segments.map(serializeNarrativeSegment),
            },
          },
        }
      : undefined;

  const effectiveFolded: Readonly<FoldedLayerComposition> =
    foldedLayer ??
    foldLayerStack([
      {
        id: parseLayerId(parentLock.scenarioId),
        version: '1.0.0',
        title: character.name,
        ...(character.persona.coreIdentity.length > 0
          ? {
              sections: {
                [`persona:${character.id}`]: {
                  actor: character.id,
                  content: character.persona.coreIdentity,
                },
              },
            }
          : {}),
        capabilities: {
          ...(parentLock.capabilities ?? {}),
          [BUILTIN_CAPABILITY_IDS.multiActor]:
            parentLock.capabilities?.[BUILTIN_CAPABILITY_IDS.multiActor] ?? true,
          [BUILTIN_CAPABILITY_IDS.cast]: buildCastCapabilityForActor(character),
          ...(openingsCap !== undefined ? { [BUILTIN_CAPABILITY_IDS.openings]: openingsCap } : {}),
        },
      },
    ]);

  const compiledFromLayers = prompts.compileLayerStackLock({
    folded: effectiveFolded,
    primaryScenarioId: parentLock.scenarioId,
    actorFilter: character.id,
    roomParentSessionId: parentRoomSessionId,
    ...(parentLock.selectedOpening !== undefined
      ? { openingId: parentLock.selectedOpening.id }
      : {}),
  });
  if (!compiledFromLayers.ok) {
    throw new DomainError(compiledFromLayers.error.code, compiledFromLayers.error.message);
  }
  return {
    ...compiledFromLayers.payload,
    ...(parentLock.mergedStateContract !== undefined
      ? { mergedStateContract: parentLock.mergedStateContract }
      : {}),
    initialWorldState: parentLock.initialWorldState,
    roomParentSessionId: parentRoomSessionId,
    ...(filteredTriggersSnapshot !== undefined
      ? { triggersSnapshot: filteredTriggersSnapshot }
      : {}),
    ...(parentLock.capabilities !== undefined ? { capabilities: parentLock.capabilities } : {}),
    ...(parentLock.hasStateTracking !== undefined
      ? { hasStateTracking: parentLock.hasStateTracking }
      : {}),
    ...(parentLock.activeToolNames !== undefined
      ? { activeToolNames: parentLock.activeToolNames }
      : {}),
    ...(parentLock.layerOrder !== undefined ? { layerOrder: parentLock.layerOrder } : {}),
    ...(parentLock.enableGenerativeA2UI !== undefined
      ? { enableGenerativeA2UI: parentLock.enableGenerativeA2UI }
      : {}),
  };
}

function extractFinalVisibleAssistantText(events: readonly SessionEvent[]): string {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const evt = events[i];
    if (evt === undefined || evt.type !== 'assistant/message') {
      continue;
    }
    // `extractTextContent` reads ONLY visible TextBlocks, stripping ReasoningBlocks and ToolCallBlocks.
    const visible = extractTextContent(evt.data.message.content, { separator: '\n', trim: true });
    if (visible.length > 0) {
      return visible;
    }
  }
  return '';
}

async function waitForAgentIdleWithSignal(agent: Agent, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    agent.cancel({ kind: 'user' });
    await agent.whenIdle();
    signal.throwIfAborted();
  }

  const onAbort = (): void => {
    agent.cancel({ kind: 'user' });
  };
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    await agent.whenIdle();
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
  signal.throwIfAborted();
}

async function awaitActivationResult(
  activation: SubagentActivation,
  signal: AbortSignal,
): Promise<SubagentResult> {
  if (signal.aborted) {
    await activation.dispose().catch(() => undefined);
    signal.throwIfAborted();
  }

  const onAbort = (): void => {
    void activation.dispose().catch(() => undefined);
  };
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    return await activation.result;
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

async function raceWithAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    signal.throwIfAborted();
  }
  const { promise: abortPromise, reject: rejectAbort } = Promise.withResolvers<never>();
  const onAbort = (): void => {
    rejectAbort(signal.reason);
  };
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    return await Promise.race([promise, abortPromise]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

function resolveRosterOrder(lock: Readonly<ScenarioLockPayload>): readonly CharacterId[] {
  const roster: CharacterId[] = [];
  for (const key of Object.keys(lock.characterSnapshots)) {
    roster.push(parseCharacterId(key));
  }
  return roster;
}

/**
 * Single-owner per-room serialized coordinator for `@virtualism/multi-actor`.
 * Owns deterministic speaker dispatch, exclusive per-actor Tier 0 pre-binding via
 * `ctx.subagents.startActivation`, whisper/reasoning cognitive isolation, and
 * atomic `plugin:virtualism/room-turn` commits.
 */
export class VirtualismRoomCoordinator {
  private readonly deps: Readonly<RoomCoordinatorDeps>;
  private readonly roomQueues = new Map<SessionId, Promise<void>>();

  constructor(deps: Readonly<RoomCoordinatorDeps>) {
    this.deps = deps;
  }

  private currentAssets(): VirtualismAssetsServiceFace | undefined {
    return this.deps.getAssets?.() ?? this.deps.assets;
  }

  private currentModelSelection():
    | ReturnType<AgentDefaultModelConfig['currentSelection']>
    | undefined {
    return (this.deps.getAgentDefaultModel?.() ?? this.deps.agentDefaultModel)?.currentSelection();
  }

  /**
   * Serializes room turns for `roomSessionId` through a single-owner async command queue
   * so concurrent callers can never interleave across `await` boundaries.
   */
  async enqueueRoomTurn(
    roomSessionId: SessionId,
    request: Readonly<RoomTurnRequest>,
    signal: AbortSignal,
  ): Promise<VirtualismRpcResponse<'rooms/sendTurn'>> {
    signal.throwIfAborted();

    const prev = this.roomQueues.get(roomSessionId) ?? Promise.resolve();
    const runPromise = prev.then(
      async () => {
        signal.throwIfAborted();
        return this.executeRoomTurn(roomSessionId, request, signal);
      },
      async () => {
        signal.throwIfAborted();
        return this.executeRoomTurn(roomSessionId, request, signal);
      },
    );

    const tail = runPromise.then(
      () => undefined,
      () => undefined,
    );
    this.roomQueues.set(roomSessionId, tail);
    void tail.finally(() => {
      if (this.roomQueues.get(roomSessionId) === tail) {
        this.roomQueues.delete(roomSessionId);
      }
    });

    // Attach silent handler on `runPromise` in case caller aborts while waiting behind `prev`.
    runPromise.catch(() => undefined);
    return raceWithAbort(runPromise, signal);
  }

  async sendRoomTurn(
    request: VirtualismRpcRequest<'rooms/sendTurn'>,
    signal: AbortSignal,
  ): Promise<VirtualismRpcResponse<'rooms/sendTurn'>> {
    return this.enqueueRoomTurn(
      request.sessionId,
      {
        prompt: request.prompt,
        ...(request.visibility !== undefined ? { visibility: request.visibility } : {}),
      },
      signal,
    );
  }

  private async resolveParentRoom(
    roomSessionId: SessionId,
    signal: AbortSignal,
  ): Promise<{ readonly agent: Agent; readonly session: Session }> {
    const existingAgent = this.deps.agents.get(roomSessionId);
    const existingSession = this.deps.sessions.get(roomSessionId);
    if (existingAgent !== undefined && existingSession !== undefined) {
      return { agent: existingAgent, session: existingSession };
    }

    const agentOptions = this.currentModelSelection();
    try {
      const resumed = await this.deps.agents.resume({
        resumeSessionId: roomSessionId,
        ...(agentOptions !== undefined ? { agentOptions } : {}),
        setup: (agentCtx) => {
          if (
            typeof agentCtx === 'object' &&
            agentCtx !== null &&
            typeof Reflect.get(agentCtx, 'on') === 'function'
          ) {
            installModelSelection(agentCtx);
          }
        },
        signal,
      });
      return { agent: resumed.agent, session: resumed.agent.session };
    } catch (error: unknown) {
      if (signal.aborted) {
        throw error;
      }
      throw new DomainError(
        'ROOM_SESSION_NOT_FOUND',
        `Multi-actor room session "${roomSessionId}" is not active and could not be resumed`,
        { cause: error },
      );
    }
  }

  private async captureActorCheckpointSeq(
    childId: SessionId,
    signal: AbortSignal,
  ): Promise<SessionSeq> {
    const live = this.deps.sessions.get(childId);
    if (live !== undefined) {
      return live.seq > 0 ? SessionSeq(live.seq - 1) : SessionSeq(0);
    }

    const observed = await this.deps.sessionQuery.observeSession(childId, { signal });
    try {
      return observed.events.length > 0 ? SessionSeq(observed.events.length - 1) : SessionSeq(0);
    } finally {
      observed[Symbol.dispose]();
    }
  }

  private async runFirstActorActivation(params: {
    readonly parentRoomAgent: Agent;
    readonly parentRoomSession: Session;
    readonly parentLock: Readonly<ScenarioLockPayload>;
    readonly character: Readonly<CharacterDef>;
    readonly transcriptXml: string;
    readonly signal: AbortSignal;
  }): Promise<{
    readonly childId: SessionId;
    readonly replyText: string;
    readonly checkpointSeq: SessionSeq;
  }> {
    const { parentRoomAgent, parentRoomSession, parentLock, character, transcriptXml, signal } =
      params;

    const childId = SessionId(`vt-actor-${character.id}-${randomUUID()}`);
    let foldedLayer: FoldedLayerComposition | undefined;
    if (parentLock.layerOrder !== undefined && parentLock.layerOrder.length > 0) {
      const assets = this.currentAssets();
      if (assets !== undefined) {
        const resolvedLayers: PromptLayerDef[] = [];
        for (const layerId of parentLock.layerOrder) {
          const found = assets.getLayer(layerId);
          if (found !== undefined) {
            resolvedLayers.push(found);
          }
        }
        if (resolvedLayers.length === parentLock.layerOrder.length) {
          foldedLayer = foldLayerStack(resolvedLayers);
        }
      }
    }

    const singleActorLock = buildSingleActorScenarioLock({
      parentLock,
      parentRoomSessionId: parentRoomSession.id,
      character,
      ...(foldedLayer !== undefined ? { foldedLayer } : {}),
      prompts: this.deps.prompts,
    });

    const disposePendingLock = this.deps.prompts.registerPendingChildScenarioLock(
      childId,
      singleActorLock,
    );

    try {
      const agentOptions = parentRoomAgent.model.current() ?? this.currentModelSelection();
      const activation = await this.deps.subagents.startActivation({
        provider: 'spawn',
        parent: parentRoomAgent,
        prompt: [{ type: 'text', text: transcriptXml }],
        label: character.name,
        name: sanitizeSubagentActorName(character.id),
        childId,
        delivery: 'caller',
        ...(agentOptions !== undefined ? { agentOptions } : {}),
        signal,
      });

      const result = await awaitActivationResult(activation, signal);
      if (result.stopReason === 'aborted') {
        signal.throwIfAborted();
        throw new DomainError('ACTOR_TURN_ABORTED', `Actor "${character.id}" turn was aborted`);
      }
      if (result.stopReason === 'error') {
        throw new DomainError(
          'ACTOR_TURN_FAILED',
          result.diagnostic ?? `Actor "${character.id}" failed to complete turn`,
        );
      }

      const replyText = extractTextContent(result.output, { separator: '\n', trim: true });
      const checkpointSeq = await this.captureActorCheckpointSeq(childId, signal);
      return { childId, replyText, checkpointSeq };
    } finally {
      disposePendingLock();
    }
  }

  private async runExistingActorTurn(params: {
    readonly parentRoomAgent: Agent;
    readonly childId: SessionId;
    readonly transcriptXml: string;
    readonly signal: AbortSignal;
  }): Promise<{ readonly replyText: string; readonly checkpointSeq: SessionSeq }> {
    const { parentRoomAgent, childId, transcriptXml, signal } = params;
    const desiredModel = parentRoomAgent.model.current() ?? this.currentModelSelection();
    const message = createUserMessage({
      content: [{ type: 'text', text: transcriptXml }],
      source: { kind: 'user' },
    });

    const liveAgent = this.deps.agents.get(childId);
    if (liveAgent !== undefined) {
      if (liveAgent.status !== 'idle') {
        await waitForAgentIdleWithSignal(liveAgent, signal);
      }
      if (desiredModel !== undefined) {
        liveAgent.model.select(desiredModel);
      }
      const prevSeq = liveAgent.session.seq;
      liveAgent.followup(message);
      await waitForAgentIdleWithSignal(liveAgent, signal);
      const newEvents = await liveAgent.session.readEvents(prevSeq);
      const replyText = extractFinalVisibleAssistantText(newEvents);
      const checkpointSeq =
        liveAgent.session.seq > 0 ? SessionSeq(liveAgent.session.seq - 1) : SessionSeq(0);
      return { replyText, checkpointSeq };
    }

    const agentOptions = desiredModel;
    const resumed = await this.deps.agents.resume({
      resumeSessionId: childId,
      ...(agentOptions !== undefined ? { agentOptions } : {}),
      signal,
    });
    try {
      if (desiredModel !== undefined) {
        resumed.agent.model.select(desiredModel);
      }
      const prevSeq = resumed.agent.session.seq;
      resumed.agent.followup(message);
      await waitForAgentIdleWithSignal(resumed.agent, signal);
      const newEvents = await resumed.agent.session.readEvents(prevSeq);
      const replyText = extractFinalVisibleAssistantText(newEvents);
      const checkpointSeq =
        resumed.agent.session.seq > 0 ? SessionSeq(resumed.agent.session.seq - 1) : SessionSeq(0);
      await this.deps.sessions.flush(resumed.agent.session);
      return { replyText, checkpointSeq };
    } finally {
      await resumed.dispose();
    }
  }

  private async executeRoomTurn(
    roomSessionId: SessionId,
    request: Readonly<RoomTurnRequest>,
    signal: AbortSignal,
  ): Promise<VirtualismRpcResponse<'rooms/sendTurn'>> {
    signal.throwIfAborted();

    const { agent: parentRoomAgent, session: parentRoomSession } = await this.resolveParentRoom(
      roomSessionId,
      signal,
    );
    signal.throwIfAborted();

    const lock = this.deps.prompts.scenarioStateOf(parentRoomSession);
    if (lock === null) {
      throw new DomainError(
        'ROOM_SCENARIO_NOT_LOCKED',
        `Room session "${roomSessionId}" does not have a locked scenario`,
      );
    }
    if (lock.mode !== 'multi-agent') {
      throw new DomainError(
        'ROOM_NOT_MULTI_AGENT',
        `Room session "${roomSessionId}" is in "${lock.mode}" mode, expected "multi-agent"`,
      );
    }

    const characterIds = resolveRosterOrder(lock);

    // Snapshot room state before any await inside the exclusive room queue.
    const roomState = this.deps.roomHandle.stateOf(parentRoomSession);
    const nextRoomTurn = roomState.roomTurn + 1;
    const visibility: RoomVisibility = request.visibility ?? 'public';

    const multiActorCap = lock.capabilities?.[BUILTIN_CAPABILITY_IDS.multiActor];
    const rawMaxActors = isPlainObject(multiActorCap)
      ? (multiActorCap['maxActorsPerTurn'] ?? multiActorCap['maxActorsPerPlayerTurn'])
      : undefined;
    const effectiveMaxActors = typeof rawMaxActors === 'number' ? rawMaxActors : undefined;

    const selected = selectRoomSpeakers({
      characterIds,
      characters: lock.characterSnapshots,
      prompt: request.prompt,
      visibility,
      ...(effectiveMaxActors !== undefined ? { maxActorsPerPlayerTurn: effectiveMaxActors } : {}),
      roomTurn: nextRoomTurn,
    });

    const lastRoomSeq =
      roomState.transcript.length > 0
        ? (roomState.transcript[roomState.transcript.length - 1]?.roomSeq ?? 0)
        : 0;

    let nextSeq = lastRoomSeq + 1;
    const playerEntry: RoomTranscriptEntry = {
      roomSeq: nextSeq,
      roomTurn: nextRoomTurn,
      speakerKind: 'player',
      speakerId: 'player',
      markdown: request.prompt,
      visibility,
    };

    const entriesAdded: RoomTranscriptEntry[] = [playerEntry];
    const transcriptSoFar: RoomTranscriptEntry[] = [...roomState.transcript, playerEntry];

    const actorChildSessions: Record<CharacterId, SessionId> = {
      ...roomState.actorChildSessions,
    };
    const lastDeliveredRoomSeq: Record<CharacterId, number> = {
      ...roomState.lastDeliveredRoomSeq,
    };
    const actorCheckpointSeqs: Record<CharacterId, SessionSeq> = {
      ...roomState.actorCheckpointSeqs,
    };

    for (const charId of selected.speakers) {
      signal.throwIfAborted();
      const character = lock.characterSnapshots[charId];
      if (character === undefined) {
        continue;
      }

      const prevDelivered = lastDeliveredRoomSeq[charId] ?? 0;
      const visibleDelta = filterTranscriptForActor(transcriptSoFar, charId, prevDelivered);
      const transcriptXml = formatRoomTranscriptXml(nextRoomTurn, visibleDelta);

      const maxDeliveredInDelta =
        visibleDelta.length > 0
          ? (visibleDelta[visibleDelta.length - 1]?.roomSeq ?? prevDelivered)
          : prevDelivered;

      const existingChildId = actorChildSessions[charId];
      let replyText: string;
      let checkpointSeq: SessionSeq;

      if (existingChildId === undefined) {
        const activated = await this.runFirstActorActivation({
          parentRoomAgent,
          parentRoomSession,
          parentLock: lock,
          character,
          transcriptXml,
          signal,
        });
        actorChildSessions[charId] = activated.childId;
        replyText = activated.replyText;
        checkpointSeq = activated.checkpointSeq;
      } else {
        const continued = await this.runExistingActorTurn({
          parentRoomAgent,
          childId: existingChildId,
          transcriptXml,
          signal,
        });
        replyText = continued.replyText;
        checkpointSeq = continued.checkpointSeq;
      }

      actorCheckpointSeqs[charId] = checkpointSeq;
      lastDeliveredRoomSeq[charId] = maxDeliveredInDelta;

      if (replyText.length > 0) {
        nextSeq += 1;
        const actorEntry: RoomTranscriptEntry = {
          roomSeq: nextSeq,
          roomTurn: nextRoomTurn,
          speakerKind: 'actor',
          speakerId: charId,
          markdown: replyText,
          visibility: selected.replyVisibility,
        };
        entriesAdded.push(actorEntry);
        transcriptSoFar.push(actorEntry);
        // Advance past this actor's own reply so it is never echoed back as user input on the next turn.
        lastDeliveredRoomSeq[charId] = actorEntry.roomSeq;
      }
    }

    const roomTurnPayload: RoomTurnPayload = {
      roomTurn: nextRoomTurn,
      entriesAdded,
      actorChildSessions,
      lastDeliveredRoomSeq,
      actorCheckpointSeqs,
    };

    appendPluginRecord(parentRoomSession, PLUGIN_RECORD_TYPES.roomTurn, roomTurnPayload);

    return {
      roomTurn: nextRoomTurn,
      entriesAdded,
      actorChildSessions,
    };
  }
}
