import { type Context, Service } from '@deepseek-ai/cordis';
import '@deepseek-ai/dsh-agent';
import type { UserMessage } from '@deepseek-ai/dsh-llm';
import { extractTextContent } from '@deepseek-ai/dsh-llm/message';
import type { Session, SessionEvent, SessionId, SessionSeq } from '@deepseek-ai/dsh-session';
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection';
import { appendPluginRecord, pluginRecordOf } from '@deepseek-ai/dsh-session-store';
import '@deepseek-ai/dsh-system-prompt';
import {
  DomainError,
  isPlainObject,
  isVirtualismInternalUserSourceKind,
  type JsonObject,
  jsonObjectSchema,
  PLUGIN_RECORD_TYPES,
  reconcileWorldStateForScenarioUpdate,
  type ScenarioLockPayload,
} from '@virtualism/shared';
import { buildEphemeralContextXml, type TurnTextSlice } from './lore-engine.ts';
import {
  type LoreProjectionState,
  parseScenarioLockPayload,
  type ScenarioProjectionState,
  type StudioSessionProjectionState,
  type TailTrackerProjectionState,
  virtualismLoreProjection,
  virtualismScenarioProjection,
  virtualismStudioSessionProjection,
  virtualismTailTrackerProjection,
} from './projections.ts';
import {
  createEphemeralTailMessage,
  elideTrackedEphemeralTailsInOpenStep,
} from './tail-elision.ts';
import {
  type CompileLayerStackLockInput,
  type CompileScenarioLockResult,
  compileLayerStackLock,
} from './tier0-compiler.ts';
import { VirtualismTriggersService } from './trigger-engine.ts';

export { AhoCorasickAutomaton, normalizeForLoreMatch } from './lore-engine/aho-corasick.ts';
export {
  buildEphemeralContextXml,
  DEFAULT_LORE_SCAN_WINDOW_TURNS,
  type EphemeralContextEntry,
  type EphemeralContextInput,
  type TurnTextSlice,
} from './lore-engine.ts';
export {
  type LoreProjectionState,
  parseLoreTickPayload,
  parseScenarioLockPayload,
  parseStudioSessionLockPayload,
  type ScenarioProjectionState,
  type StudioSessionProjectionState,
  studioSessionLockPayloadSchema,
  type TailTrackerProjectionState,
  virtualismLoreProjection,
  virtualismScenarioProjection,
  virtualismStudioSessionProjection,
  virtualismTailTrackerProjection,
} from './projections.ts';
export {
  createElisionSystemMessage,
  createEphemeralTailMessage,
  type ElideEphemeralTailsOptions,
  elideTrackedEphemeralTailsInOpenStep,
  type TrackedEphemeralTail,
} from './tail-elision.ts';
export {
  type CompileLayerStackLockInput,
  type CompileScenarioLockResult,
  compileLayerStackLock,
  DYNAMIC_MACRO_PATTERN,
  findDynamicMacroMatch,
  type MissingOpeningError,
  type Tier0CompileError,
  type Tier0MacroError,
} from './tier0-compiler.ts';
export {
  Bm25TriggerScorer,
  BUILTIN_BM25_SCORER_ID,
  DEFAULT_MAX_TRIGGER_TOKENS,
  DEFAULT_RRF_K,
  DEFAULT_TRIGGER_ENTER_THRESHOLD,
  DEFAULT_TRIGGER_KEEP_THRESHOLD,
  DEFAULT_TRIGGER_SCORER_TIMEOUT_MS,
  type EvaluateTriggersInput,
  type EvaluateTriggersOutcome,
  estimateTokenCount,
  MAX_TRIGGER_RECURSION_DEPTH,
  type ProbeTriggersInput,
  type ProbeTriggersOutcome,
  type TriggerScorer,
  type TriggerScorerCandidate,
  type TriggerScorerHit,
  type TriggerScorerInput,
  VirtualismTriggersService,
} from './trigger-engine.ts';

export const PACKAGE_NAME = '@virtualism/prompt-composer' as const;

export interface AuthoritativeWorldStateSnapshot {
  readonly worldState: JsonObject;
  readonly pendingSummaries: readonly string[];
}

export type WorldStateSnapshotReader = (session: Session) => AuthoritativeWorldStateSnapshot;

export interface Guard1ElisionOptions {
  readonly beforeTurnExclusive: number;
  readonly openTurn?: number;
  readonly openStep?: number;
}

export interface StudioAgentPreStepInput {
  readonly session: Session;
  readonly turn: number;
  readonly step: number;
  readonly messages: readonly UserMessage[];
  readonly signal: AbortSignal;
}

export interface StudioAgentTurnFinishedInput {
  readonly session: Session;
  readonly turn: number;
}

export interface StudioAgentLifecycleHooks {
  readonly buildSystemPrompt: (session: Session) => string;
  readonly augmentPreStepMessages?: (
    input: Readonly<StudioAgentPreStepInput>,
  ) => Promise<readonly UserMessage[]>;
  readonly onTurnFinished?: (input: Readonly<StudioAgentTurnFinishedInput>) => Promise<void> | void;
}

export interface StoryPreStepVisualHydratorInput {
  readonly session: Session;
  readonly agentOptions?: Readonly<{
    readonly provider?: string;
    readonly model?: string;
  }>;
  readonly lock: Readonly<ScenarioLockPayload>;
  readonly turn: number;
  readonly committedEvents: readonly SessionEvent[];
  readonly messages: readonly UserMessage[];
  readonly signal: AbortSignal;
}

export type StoryPreStepVisualHydrator = (
  input: Readonly<StoryPreStepVisualHydratorInput>,
) => Promise<UserMessage | undefined>;

declare module '@deepseek-ai/cordis' {
  interface Context {
    virtualismPrompts: VirtualismPromptsService;
  }
}

function extractTurnTexts(
  lock: Readonly<ScenarioLockPayload>,
  committedEvents: readonly SessionEvent[],
  currentTurn: number,
  currentTurnMessages: readonly UserMessage[],
): readonly TurnTextSlice[] {
  const byTurn = new Map<number, string[]>();

  function pushText(turn: number, text: string): void {
    const trimmed = text.trim();
    if (trimmed.length === 0) {
      return;
    }
    const bucket = byTurn.get(turn);
    if (bucket !== undefined) {
      bucket.push(trimmed);
    } else {
      byTurn.set(turn, [trimmed]);
    }
  }

  if (lock.selectedOpening !== undefined) {
    const openingText = lock.selectedOpening.segments.map((seg) => seg.markdown).join('\n');
    pushText(0, openingText);
  }

  let activeTurn = 0;
  for (const event of committedEvents) {
    if (event.type === 'turn/start') {
      activeTurn = event.data.turn;
      continue;
    }
    if (event.type === 'user/message') {
      if (isVirtualismInternalUserSourceKind(event.data.source.kind)) {
        continue;
      }
      if (activeTurn > 0) {
        pushText(activeTurn, extractTextContent(event.data.content, { separator: '\n' }));
      }
      continue;
    }
    if (event.type === 'assistant/message') {
      pushText(
        event.data.turn,
        extractTextContent(event.data.message.content, { separator: '\n' }),
      );
    }
  }

  for (const message of currentTurnMessages) {
    if (isVirtualismInternalUserSourceKind(message.source.kind)) {
      continue;
    }
    pushText(currentTurn, extractTextContent(message.content, { separator: '\n' }));
  }

  const turns = [...byTurn.keys()].sort((a, b) => a - b);
  return turns.map((turn) => ({
    turn,
    text: (byTurn.get(turn) ?? []).join('\n'),
  }));
}

async function readFallbackWorldState(
  session: Session,
  lock: Readonly<ScenarioLockPayload> | null,
): Promise<AuthoritativeWorldStateSnapshot> {
  let worldState: JsonObject = lock?.initialWorldState ?? {};
  let pendingSummaries: readonly string[] = [];

  const events = await session.readEvents();
  for (const event of events) {
    if (event.type === 'turn/end') {
      if (event.data.reason.kind === 'completed' && pendingSummaries.length > 0) {
        pendingSummaries = [];
      }
      continue;
    }
    const record = pluginRecordOf(event);
    if (record === undefined) {
      continue;
    }
    if (record.type === PLUGIN_RECORD_TYPES.scenarioLock) {
      const parsedLock = parseScenarioLockPayload(record.data);
      if (parsedLock !== undefined) {
        if (parsedLock.preserveWorldState === true) {
          worldState = reconcileWorldStateForScenarioUpdate(
            worldState,
            parsedLock.initialWorldState,
            parsedLock.mergedStateContract,
          );
        } else {
          worldState = parsedLock.initialWorldState;
          pendingSummaries = [];
        }
      }
      continue;
    }
    if (
      (record.type === PLUGIN_RECORD_TYPES.turnEffects ||
        record.type === PLUGIN_RECORD_TYPES.localAction) &&
      isPlainObject(record.data)
    ) {
      const wsRes = jsonObjectSchema.safeParse(record.data['worldState']);
      if (wsRes.success) {
        worldState = wsRes.data;
      }
      const rawPending = record.data['pendingSummaries'];
      if (Array.isArray(rawPending) && rawPending.every((item) => typeof item === 'string')) {
        pendingSummaries = rawPending;
      }
    }
  }

  return { worldState, pendingSummaries };
}

/**
 * Cordis host service (`ctx.virtualismPrompts`) owning the Tier 0 static prefix
 * lifecycle, Tier 2 lore/rules compilation, pending multi-actor child pre-binding,
 * and Dual-Guard V4 ephemeral tail elision.
 */
export class VirtualismPromptsService extends Service {
  static inject = ['sessionProjections', 'sessions'];

  private scenarioHandle: ProjectionHandle<ScenarioProjectionState> | undefined;
  private studioSessionHandle: ProjectionHandle<StudioSessionProjectionState> | undefined;
  private loreHandle: ProjectionHandle<LoreProjectionState> | undefined;
  private tailTrackerHandle: ProjectionHandle<TailTrackerProjectionState> | undefined;
  private triggersService: VirtualismTriggersService | undefined;

  private readonly pendingChildLocks = new Map<SessionId, ScenarioLockPayload>();
  private worldStateReader: WorldStateSnapshotReader | undefined;
  private studioAgentHooks: Readonly<StudioAgentLifecycleHooks> | undefined;
  private storyVisualHydrator: StoryPreStepVisualHydrator | undefined;

  constructor(ctx: Context) {
    super(ctx, 'virtualismPrompts');
  }

  protected async [Service.init](): Promise<void> {
    this.triggersService = new VirtualismTriggersService(this.ctx);
    this.scenarioHandle = await this.ctx.sessionProjections.register(virtualismScenarioProjection);
    this.studioSessionHandle = await this.ctx.sessionProjections.register(
      virtualismStudioSessionProjection,
    );
    this.loreHandle = await this.ctx.sessionProjections.register(virtualismLoreProjection);
    this.tailTrackerHandle = await this.ctx.sessionProjections.register(
      virtualismTailTrackerProjection,
    );

    this.ctx.on('agent/created', ({ agent }) => {
      // 0. Studio Agent sessions use their own dedicated architect system prompt & multimodal
      //    pre-step hydration — never mount virtualism:tier0 or story ephemeral tail pipelines.
      if (this.isStudioSession(agent.session)) {
        let activeTurn: number | undefined;

        agent.ctx.systemPrompt.section({
          name: 'virtualism:studio-architect',
          order: 0,
          complete: true,
          interpolate: false,
          text: () => this.studioAgentHooks?.buildSystemPrompt(agent.session) ?? '',
        });

        agent.ctx.on('agent/inbox/claimed', ({ turn }) => {
          activeTurn = turn;
        });

        agent.ctx.on('agent/pre-step', async ({ turn, step, signal }, next) => {
          activeTurn = turn;
          const downstream = await next();
          signal.throwIfAborted();
          if (step !== 1 || downstream.kind !== 'enter' || downstream.messages.length === 0) {
            return downstream;
          }
          if (this.studioAgentHooks?.augmentPreStepMessages === undefined) {
            return downstream;
          }
          const augmented = await this.studioAgentHooks.augmentPreStepMessages({
            session: agent.session,
            turn,
            step,
            messages: downstream.messages,
            signal,
          });
          signal.throwIfAborted();
          return augmented === downstream.messages
            ? downstream
            : { ...downstream, messages: [...augmented] };
        });

        agent.ctx.on('agent/turn-stopping', async ({ turn }) => {
          activeTurn = turn;
          await this.studioAgentHooks?.onTurnFinished?.({
            session: agent.session,
            turn,
          });
          if (activeTurn === turn) {
            activeTurn = undefined;
          }
        });

        const flushTurnOnTermination = (): void => {
          if (activeTurn === undefined) {
            return;
          }
          const finishedTurn = activeTurn;
          activeTurn = undefined;
          void Promise.resolve(
            this.studioAgentHooks?.onTurnFinished?.({
              session: agent.session,
              turn: finishedTurn,
            }),
          ).catch(() => {
            // Post-turn snapshot finalization must never crash status or disposal events.
          });
        };

        agent.ctx.on('agent/status', ({ status }) => {
          if (status === 'idle') {
            flushTurnOnTermination();
          }
        });

        agent.ctx.on('agent/disposed', () => {
          flushTurnOnTermination();
        });

        return undefined;
      }

      // 1. Pre-bind seq 0 scenario lock for Phase 4 multi-agent child sessions if staged.
      this.consumePendingChildScenarioLock(agent.session);

      // 2. Mount the sole complete Tier 0 system prompt section (node 0, order 0, literal).
      agent.ctx.systemPrompt.section({
        name: 'virtualism:tier0',
        order: 0,
        complete: true,
        interpolate: false,
        text: () => this.scenarioStateOf(agent.session)?.compiledTier0 ?? '',
      });

      // 3. Inject Tier 2 <ephemeral_context> after user messages on step === 1.
      agent.ctx.on('agent/pre-step', async ({ turn, step, signal }, next) => {
        const downstream = await next();
        signal.throwIfAborted();

        if (step !== 1 || downstream.kind !== 'enter' || downstream.messages.length === 0) {
          return downstream;
        }

        const lock = this.scenarioStateOf(agent.session);
        if (lock === null) {
          return downstream;
        }

        const stateSession = this.resolveStateSession(agent.session, lock);
        const authoritative = await this.readAuthoritativeWorldState(stateSession);
        signal.throwIfAborted();

        const committedEvents = await agent.session.readEvents();
        signal.throwIfAborted();

        const turnTexts = extractTurnTexts(lock, committedEvents, turn, downstream.messages);
        const loreState = this.loreStateOf(agent.session);
        const previousTimers = loreState.stickyTimers;
        const includeCurrentState = lock.hasStateTracking !== false;

        const triggerOutcome = await this.triggers.evaluate({
          turn,
          triggers: lock.triggersSnapshot ?? [],
          fullWorldState: authoritative.worldState,
          turnTexts,
          previousTimers,
          previousActiveIds: [...loreState.activeLoreIds, ...loreState.activeRuleIds],
          signal,
        });
        signal.throwIfAborted();

        appendPluginRecord(agent.session, PLUGIN_RECORD_TYPES.loreTick, triggerOutcome.tickPayload);

        let castVisualMessage: UserMessage | undefined;
        if (this.storyVisualHydrator !== undefined) {
          castVisualMessage = await this.storyVisualHydrator({
            session: agent.session,
            agentOptions: {
              ...(typeof agent.options.provider === 'string'
                ? { provider: agent.options.provider }
                : {}),
              ...(typeof agent.options.model === 'string' ? { model: agent.options.model } : {}),
            },
            lock,
            turn,
            committedEvents,
            messages: downstream.messages,
            signal,
          });
          signal.throwIfAborted();
        }

        // Zero-State Clean Tail: pure conversation sessions without state tracking emit zero
        // <ephemeral_context> noise on turns where no triggers or UI summaries fired.
        if (
          !includeCurrentState &&
          triggerOutcome.activeLoreTriggers.length === 0 &&
          triggerOutcome.activeRuleTriggers.length === 0 &&
          authoritative.pendingSummaries.length === 0
        ) {
          return castVisualMessage === undefined
            ? downstream
            : {
                ...downstream,
                messages: [castVisualMessage, ...downstream.messages],
              };
        }

        const includeStateSyncDirective =
          includeCurrentState &&
          (lock.activeToolNames === undefined ||
            lock.activeToolNames.includes('commit_turn_effects'));

        const xml = buildEphemeralContextXml({
          turn,
          activeLoreEntries: triggerOutcome.activeLoreTriggers,
          activeRules: triggerOutcome.activeRuleTriggers,
          pendingSummaries: authoritative.pendingSummaries,
          fullWorldState: authoritative.worldState,
          includeCurrentState,
          includeStateSyncDirective,
          ...(lock.mergedStateContract !== undefined
            ? { stateContract: lock.mergedStateContract }
            : {}),
        });

        if (xml.length === 0) {
          return castVisualMessage === undefined
            ? downstream
            : {
                ...downstream,
                messages: [castVisualMessage, ...downstream.messages],
              };
        }

        const ephemeralTailMessage = createEphemeralTailMessage(turn, xml);
        const prefixMessages =
          castVisualMessage !== undefined
            ? [castVisualMessage, ...downstream.messages]
            : downstream.messages;
        return {
          ...downstream,
          messages: [...prefixMessages, ephemeralTailMessage],
        };
      });

      // 4. Guard 2: self-healing elision of any prior-turn tails inside the already-opened step.
      agent.ctx.on('agent/request', async ({ turn, step, signal }, next) => {
        signal.throwIfAborted();
        if (step === 1) {
          const tracker = this.tailTrackerStateOf(agent.session);
          if (tracker.activeTails.length > 0) {
            elideTrackedEphemeralTailsInOpenStep(agent.session, tracker.activeTails, {
              beforeTurnExclusive: turn,
              openTurn: turn,
              openStep: step,
            });
          }
        }
        return next();
      });
      return undefined;
    });
  }

  private requireScenarioHandle(): ProjectionHandle<ScenarioProjectionState> {
    if (this.scenarioHandle === undefined) {
      throw new DomainError(
        'PROMPTS_NOT_INITIALIZED',
        'VirtualismPromptsService scenario projection is not initialized',
      );
    }
    return this.scenarioHandle;
  }

  private requireStudioSessionHandle(): ProjectionHandle<StudioSessionProjectionState> {
    if (this.studioSessionHandle === undefined) {
      throw new DomainError(
        'PROMPTS_NOT_INITIALIZED',
        'VirtualismPromptsService studio session projection is not initialized',
      );
    }
    return this.studioSessionHandle;
  }

  private requireLoreHandle(): ProjectionHandle<LoreProjectionState> {
    if (this.loreHandle === undefined) {
      throw new DomainError(
        'PROMPTS_NOT_INITIALIZED',
        'VirtualismPromptsService lore projection is not initialized',
      );
    }
    return this.loreHandle;
  }

  private requireTailTrackerHandle(): ProjectionHandle<TailTrackerProjectionState> {
    if (this.tailTrackerHandle === undefined) {
      throw new DomainError(
        'PROMPTS_NOT_INITIALIZED',
        'VirtualismPromptsService tail tracker projection is not initialized',
      );
    }
    return this.tailTrackerHandle;
  }

  get triggers(): VirtualismTriggersService {
    if (this.triggersService === undefined) {
      throw new DomainError(
        'PROMPTS_NOT_INITIALIZED',
        'VirtualismPromptsService triggers service is not initialized',
      );
    }
    return this.triggersService;
  }

  scenarioStateOf(session: Session): ScenarioProjectionState {
    return this.requireScenarioHandle().stateOf(session);
  }

  studioSessionStateOf(session: Session): StudioSessionProjectionState {
    return this.requireStudioSessionHandle().stateOf(session);
  }

  isStudioSession(session: Session): boolean {
    return this.studioSessionStateOf(session) !== null;
  }

  /**
   * Reversible seam allowing `@virtualism/state-mechanics` to supply the Studio Agent
   * architect system prompt and multimodal pre-step message hydration without duplicating
   * `@deepseek-ai/dsh-system-prompt` dependencies across packages.
   */
  registerStudioAgentHooks(hooks: Readonly<StudioAgentLifecycleHooks>): () => void {
    this.studioAgentHooks = hooks;
    return () => {
      if (this.studioAgentHooks === hooks) {
        this.studioAgentHooks = undefined;
      }
    };
  }

  /**
   * Reversible seam allowing `@virtualism/state-mechanics` to prepend a once-per-session
   * multimodal `virtualism:cast-visual-roster` message when the active narrative LLM supports
   * vision (`image` input modality) and the scenario defines cast portraits.
   */
  registerStoryVisualHydrator(hydrator: StoryPreStepVisualHydrator): () => void {
    this.storyVisualHydrator = hydrator;
    return () => {
      if (this.storyVisualHydrator === hydrator) {
        this.storyVisualHydrator = undefined;
      }
    };
  }

  loreStateOf(session: Session): LoreProjectionState {
    return this.requireLoreHandle().stateOf(session);
  }

  tailTrackerStateOf(session: Session): TailTrackerProjectionState {
    return this.requireTailTrackerHandle().stateOf(session);
  }

  compileLayerStackLock(input: Readonly<CompileLayerStackLockInput>): CompileScenarioLockResult {
    return compileLayerStackLock(input);
  }

  /**
   * Stages a `ScenarioLockPayload` for an upcoming child session (e.g. Phase 4
   * multi-agent actor) so `agent/created` locks it at seq 0 before first assembly.
   */
  registerPendingChildScenarioLock(
    childId: SessionId,
    payload: Readonly<ScenarioLockPayload>,
  ): () => void {
    this.pendingChildLocks.set(childId, payload);
    return () => {
      if (this.pendingChildLocks.get(childId) === payload) {
        this.pendingChildLocks.delete(childId);
      }
    };
  }

  /**
   * Consumes and commits a staged child `ScenarioLockPayload` if present for `session.id`.
   */
  consumePendingChildScenarioLock(session: Session): boolean {
    const pending = this.pendingChildLocks.get(session.id);
    if (pending === undefined) {
      return false;
    }
    this.pendingChildLocks.delete(session.id);
    appendPluginRecord(session, PLUGIN_RECORD_TYPES.scenarioLock, pending);
    return true;
  }

  /**
   * Guard 1 helper: elides tracked ephemeral tails inside an already-opened step
   * (typically invoked by `commit_turn_effects` immediately before `exec.concludeTurn()`).
   */
  elideEphemeralTailsInOpenStep(
    session: Session,
    options: Readonly<Guard1ElisionOptions>,
  ): readonly SessionSeq[] {
    const tracker = this.tailTrackerStateOf(session);
    const openTurn = options.openTurn ?? tracker.openTurn;
    const openStep = options.openStep ?? tracker.openStep;
    if (openTurn === null || openStep === null) {
      return [];
    }
    return elideTrackedEphemeralTailsInOpenStep(session, tracker.activeTails, {
      beforeTurnExclusive: options.beforeTurnExclusive,
      openTurn,
      openStep,
    });
  }

  /**
   * Reversible seam allowing `@virtualism/state-mechanics` to supply O(1) projected
   * authoritative `worldState` + `pendingSummaries` without a circular package dependency.
   */
  registerWorldStateReader(reader: WorldStateSnapshotReader): () => void {
    this.worldStateReader = reader;
    return () => {
      if (this.worldStateReader === reader) {
        this.worldStateReader = undefined;
      }
    };
  }

  resolveStateSession(session: Session, lock?: ScenarioProjectionState): Session {
    const effectiveLock = lock !== undefined ? lock : this.scenarioStateOf(session);
    const parentId = effectiveLock?.roomParentSessionId;
    if (parentId === undefined) {
      return session;
    }
    return this.ctx.sessions.get(parentId) ?? session;
  }

  async readAuthoritativeWorldState(session: Session): Promise<AuthoritativeWorldStateSnapshot> {
    if (this.worldStateReader !== undefined) {
      return this.worldStateReader(session);
    }
    const lock = this.scenarioStateOf(session);
    return readFallbackWorldState(session, lock);
  }
}

export default VirtualismPromptsService;
