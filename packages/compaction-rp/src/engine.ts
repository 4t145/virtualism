import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { type Context, Service } from '@deepseek-ai/cordis';
import {
  type CompactionAgentContext,
  CompactionEngine,
  CompactionId,
  type CompactionResult,
  type CompactionTrigger,
  compactCheckpointSource,
  type ManualCompactAgentContext,
  ManualCompactionError,
} from '@deepseek-ai/dsh-compaction';
import {
  BlockAssembler,
  CONTEXT_WINDOW_EXCEEDED_CODE,
  type ContentBlock,
  contentHasImage,
  createUserMessage,
  errorChain,
  type FinishReason,
  type GenerateOptions,
  LlmError,
  type RequestMessage,
  type TextBlock,
  type TokenUsage,
  type ToolSchema,
} from '@deepseek-ai/dsh-llm';
import { extractTextContent } from '@deepseek-ai/dsh-llm/message';
import type { Session, SessionEvent, SessionSeq } from '@deepseek-ai/dsh-session';
import type { TokenMeasurement, TokenSurfaceNode } from '@deepseek-ai/dsh-token-meter';
import z from '@deepseek-ai/schemastery';
import { assertNever, DomainError } from '@virtualism/shared';
import '@virtualism/state-mechanics';
import {
  archiveCompactedRange,
  createRecallMemoryMechanic,
  migrateNarrativeArchiveSchema,
  RECALL_MEMORY_MECHANIC_ID,
} from './archive-fts.ts';
import {
  frameLiteraryCheckpoint,
  LITERARY_COMPACTION_INSTRUCTION,
  normalizeLiterarySummaryText,
} from './engine/literary-prompt.ts';
import {
  DEFAULT_KEEP_RECENT_TURNS,
  inspectSessionCompactionState,
  isProtectedSystemHead,
  type SelectedCompactionRange,
  selectLiteraryCompactionRange,
  validateLiteraryCompactionRegion,
} from './engine/range-selector.ts';

declare module '@deepseek-ai/dsh-llm' {
  interface LlmRequestPurposeMap {
    compaction: true;
  }
}

export const DEFAULT_THRESHOLD_RATIO = 0.78;
export const DEFAULT_HEADROOM_TOKENS = 4096;
export const DEFAULT_SUMMARY_MAX_TOKENS = 2048;

export type CompactionCommandId = CompactionResult['sourceCommandId'];

export interface LiteraryCompactionConfig {
  /** Number of most recent closed turns retained verbatim (default: 6). */
  readonly keepRecentTurns?: number;
  /** Fraction of contextWindow triggering automatic pressure compaction (default: 0.78). */
  readonly thresholdRatio?: number;
  /** Safety headroom tokens reserved below model contextWindow (default: 4096). */
  readonly headroomTokens?: number;
  /** Optional explicit token threshold overriding model-window pressure calculation. */
  readonly thresholdTokens?: number;
  /** Optional explicit provider route for summarization calls. */
  readonly summarizationProvider?: string;
  /** Optional explicit model route for summarization calls. */
  readonly summarizationModel?: string;
  /** Output token cap for the 5-part literary summary generation (default: 2048). */
  readonly maxTokens?: number;
  /** Hook `agent/pre-step` and `agent/request-error` for automatic compaction (default: true). */
  readonly auto?: boolean;
  /** When true, reject summaries whose framed token estimate is not smaller than shadowed tokens. */
  readonly requireShrink?: boolean;
}

export interface ResolvedLiteraryCompactionConfig {
  readonly keepRecentTurns: number;
  readonly thresholdRatio: number;
  readonly headroomTokens: number;
  readonly thresholdTokens?: number;
  readonly summarizationProvider: string;
  readonly summarizationModel: string;
  readonly maxTokens: number;
  readonly auto: boolean;
  readonly requireShrink: boolean;
}

export interface LiterarySummarizationInput {
  readonly messages: readonly RequestMessage[];
  readonly tools?: readonly ToolSchema[];
}

export interface LiterarySummaryResult {
  readonly summary: readonly TextBlock[];
  readonly rawOutput: readonly ContentBlock[];
  readonly llmStreamCall: true;
  readonly provider: string;
  readonly model: string;
  readonly maxTokens: number;
  readonly usage?: TokenUsage;
}

interface RouteTarget {
  readonly provider: string;
  readonly model: string;
}

interface PreparedCompaction {
  readonly selection: SelectedCompactionRange;
  readonly measurement: TokenMeasurement;
  readonly selectedNodes: readonly TokenSurfaceNode[];
  readonly shadowedTokenCount: number;
  readonly shadowedRouteTokenCount: number;
  readonly input: LiterarySummarizationInput;
}

class SurfaceChangedError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'SurfaceChangedError';
  }
}

function resolveConfig(
  raw: Readonly<LiteraryCompactionConfig> = {},
): ResolvedLiteraryCompactionConfig {
  const keepRecentTurns = Math.max(0, Math.trunc(raw.keepRecentTurns ?? DEFAULT_KEEP_RECENT_TURNS));
  const thresholdRatio =
    raw.thresholdRatio !== undefined &&
    Number.isFinite(raw.thresholdRatio) &&
    raw.thresholdRatio > 0 &&
    raw.thresholdRatio <= 1
      ? raw.thresholdRatio
      : DEFAULT_THRESHOLD_RATIO;
  const headroomTokens = Math.max(0, Math.trunc(raw.headroomTokens ?? DEFAULT_HEADROOM_TOKENS));
  const maxTokens = Math.max(1, Math.trunc(raw.maxTokens ?? DEFAULT_SUMMARY_MAX_TOKENS));

  return {
    keepRecentTurns,
    thresholdRatio,
    headroomTokens,
    ...(raw.thresholdTokens !== undefined && raw.thresholdTokens > 0
      ? { thresholdTokens: Math.trunc(raw.thresholdTokens) }
      : {}),
    summarizationProvider: raw.summarizationProvider?.trim() ?? '',
    summarizationModel: raw.summarizationModel?.trim() ?? '',
    maxTokens,
    auto: raw.auto ?? true,
    requireShrink: raw.requireShrink ?? false,
  };
}

function completeRoute(
  route: Readonly<{ provider?: string; model?: string }> | undefined,
): RouteTarget | undefined {
  if (
    route?.provider === undefined ||
    route.provider.length === 0 ||
    route.model === undefined ||
    route.model.length === 0
  ) {
    return undefined;
  }
  return { provider: route.provider, model: route.model };
}

function findLatestAnsweredRoute(events: readonly SessionEvent[]): RouteTarget | undefined {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const evt = events[i];
    if (evt !== undefined && evt.type === 'assistant/message') {
      const route = completeRoute(evt.data.message.source);
      if (route !== undefined) {
        return route;
      }
    }
  }
  return undefined;
}

function finishError(finish: FinishReason | undefined): Error | undefined {
  if (finish === undefined) {
    return new Error('summarization stream ended without a terminal finish chunk');
  }
  switch (finish.kind) {
    case 'error':
    case 'aborted':
      return LlmError.fromFailure(finish.failure);
    case 'max-tokens':
      return new DomainError(
        'MAX_TOKENS',
        'literary summarization truncated at the token cap (incomplete checkpoint)',
      );
    default:
      return undefined;
  }
}

function assertCompactionInactive(
  unmatchedCompactionStart: Extract<SessionEvent, { type: 'compaction/start' }> | undefined,
  latestEndSeedSeq: SessionSeq | undefined,
  stage: string,
): void {
  if (
    unmatchedCompactionStart === undefined ||
    (latestEndSeedSeq !== undefined && latestEndSeedSeq > unmatchedCompactionStart.seq)
  ) {
    return;
  }
  throw new ManualCompactionError(
    'busy',
    `${stage}: compaction already in progress; the session compaction lock is already active`,
  );
}

/**
 * Literary continuity `CompactionEngine` (`ctx.compaction`) for Virtualism.
 *
 * - Protects surface node 0 (`virtualism:tier0`), recent `keepRecentTurns` turns, and un-elided
 *   ephemeral tails while guaranteeing tool-call/result pairing balance.
 * - Archives every compacted narrative turn into branch-isolated SQLite FTS5 (`narrative_archive_fts`)
 *   BEFORE shadowing them off the surface, and registers the `recall_memory` mechanic.
 * - Emits the canonical 4-event `dsh-compaction` bracket (`compaction/start` -> `compaction/summary`
 *   -> replacement `user/message` with `compactCheckpointSource` -> `compaction/end`), leaving
 *   the independent `virtualismWorldState` projection 100% lossless.
 */
export class LiteraryCompactionEngine extends CompactionEngine {
  static inject = ['virtualismDb', 'tokenMeter', 'llm', 'sessions'];

  static Config: z<LiteraryCompactionConfig> = z.object({
    keepRecentTurns: z.number().step(1).min(0).description('Recent closed turns kept verbatim'),
    thresholdRatio: z.number().min(0.1).max(1).description('Pressure ratio triggering compaction'),
    headroomTokens: z.number().step(1).min(0).description('Reserved safety headroom tokens'),
    thresholdTokens: z.number().step(1).min(1).description('Optional explicit token threshold'),
    summarizationProvider: z.string().description('Optional explicit summarization provider'),
    summarizationModel: z.string().description('Optional explicit summarization model'),
    maxTokens: z.number().step(1).min(1).description('Max output tokens for summary generation'),
    auto: z.boolean().description('Enable automatic pre-step and overflow compaction hooks'),
    requireShrink: z
      .boolean()
      .description('Require framed summary to be smaller than shadowed span'),
  });

  readonly config: ResolvedLiteraryCompactionConfig;
  private readonly overflowRetries = new WeakMap<object, number>();

  constructor(ctx: Context, config: Readonly<LiteraryCompactionConfig> = {}) {
    super(ctx);
    this.config = resolveConfig(config);
  }

  protected async [Service.init](): Promise<void> {
    migrateNarrativeArchiveSchema(this.ctx.virtualismDb);

    // Register `recall_memory` reversibly whenever `ctx.virtualismMechanics` is available.
    this.ctx.inject(['virtualismMechanics'], (innerCtx) => {
      innerCtx.effect(() =>
        innerCtx.virtualismMechanics.register(
          RECALL_MEMORY_MECHANIC_ID,
          createRecallMemoryMechanic(this.ctx.virtualismDb),
        ),
      );
    });

    if (this.config.auto) {
      this.registerAutomaticCompactionHooks();
    }
  }

  private registerAutomaticCompactionHooks(): void {
    this.ctx.on('agent/pre-step', async ({ agent, signal }, next) => {
      if (signal.aborted) {
        return next();
      }
      try {
        await this.compactIfNeeded(agent, 'pressure', signal);
      } catch (error: unknown) {
        if (signal.aborted) {
          throw error;
        }
        const message = error instanceof Error ? error.message : String(error);
        this.ctx.logger.warn(`virtualism compaction-rp pre-step skipped: ${message}`);
      }
      return next();
    });

    this.ctx.on('agent/status', ({ agent, status }) => {
      if (status === 'idle') {
        this.overflowRetries.delete(agent);
      }
    });

    this.ctx.on('agent/request-error', async ({ agent, failure, signal }, next) => {
      if (failure.code !== CONTEXT_WINDOW_EXCEEDED_CODE || signal.aborted) {
        return next();
      }
      const retries = this.overflowRetries.get(agent) ?? 0;
      if (retries >= 1) {
        return next();
      }
      const prevGeneration = agent.session.surface.replaceGeneration;
      try {
        const result = await this.compactIfNeeded(agent, 'context-overflow', signal);
        if (
          !signal.aborted &&
          result !== null &&
          agent.session.surface.replaceGeneration > prevGeneration
        ) {
          this.overflowRetries.set(agent, retries + 1);
          return { kind: 'retry' };
        }
      } catch (error: unknown) {
        if (!signal.aborted && agent.session.surface.replaceGeneration > prevGeneration) {
          this.overflowRetries.set(agent, retries + 1);
          return { kind: 'retry' };
        }
        const message = error instanceof Error ? error.message : String(error);
        this.ctx.logger.warn(`virtualism compaction-rp overflow recovery failed: ${message}`);
      }
      return next();
    });
  }

  private async resolveSummarizationRoute(
    agent: CompactionAgentContext,
    events: readonly SessionEvent[],
  ): Promise<RouteTarget> {
    const explicit = completeRoute({
      provider: this.config.summarizationProvider,
      model: this.config.summarizationModel,
    });
    if (explicit !== undefined) {
      return explicit;
    }

    const resolved =
      findLatestAnsweredRoute(events) ??
      completeRoute(agent.session.requestHeader()?.config) ??
      completeRoute(agent.options);

    if (resolved === undefined) {
      throw new Error(
        'compaction-rp: no provider/model route available for summarization; set summarizationProvider/summarizationModel or agent.options',
      );
    }
    return resolved;
  }

  private async resolvePressureThresholdTokens(
    agent: CompactionAgentContext,
    signal: AbortSignal,
  ): Promise<number | null> {
    if (this.config.thresholdTokens !== undefined) {
      return this.config.thresholdTokens;
    }

    const header = agent.session.requestHeader();
    const target = completeRoute(header?.config) ?? completeRoute(agent.options);
    if (target === undefined) {
      const pressure = this.ctx.tokenMeter.contextPressure(agent.session);
      if (pressure.contextWindow === undefined || pressure.contextWindow <= 0) {
        return null;
      }
      const budget = Math.max(1, pressure.contextWindow - this.config.headroomTokens);
      return Math.floor(Math.min(pressure.contextWindow * this.config.thresholdRatio, budget));
    }

    const modelInfo = await this.ctx.llm.resolveModelInfo(target.provider, target.model, signal);
    const contextWindow =
      modelInfo.context?.contextWindow ??
      this.ctx.tokenMeter.contextPressure(agent.session).contextWindow;
    if (contextWindow === undefined || contextWindow <= 0) {
      return null;
    }
    const reservedCompletion = header?.config.maxTokens ?? modelInfo.defaultMaxTokens ?? 0;
    const messageBudget = contextWindow - reservedCompletion;
    const pressureBudget = messageBudget - this.config.headroomTokens;
    if (pressureBudget <= 0) {
      return Math.max(1, Math.floor(contextWindow * this.config.thresholdRatio));
    }
    return Math.floor(Math.min(contextWindow * this.config.thresholdRatio, pressureBudget));
  }

  /**
   * One-shot cache-reusing `ctx.llm.stream()` literary summarization call.
   * Replays node 0 (`virtualism:tier0`), header tools, and the selected surface span, then
   * appends the 5-part literary compaction instruction as the final user turn.
   */
  protected async summarize(
    input: Readonly<LiterarySummarizationInput>,
    agent: CompactionAgentContext,
    events: readonly SessionEvent[],
    signal?: AbortSignal,
  ): Promise<LiterarySummaryResult> {
    signal?.throwIfAborted();
    const target = await this.resolveSummarizationRoute(agent, events);
    const assembler = new BlockAssembler();

    const messages: RequestMessage[] = [
      ...input.messages,
      {
        role: 'user',
        content: [{ type: 'text', text: LITERARY_COMPACTION_INSTRUCTION }],
      },
    ];

    const options: GenerateOptions<'compaction'> = {
      provider: target.provider,
      model: target.model,
      messages,
      toolHistory: agent.session.toolHistory(),
      ...(input.tools !== undefined ? { tools: [...input.tools] } : {}),
      maxTokens: this.config.maxTokens,
      sessionId: agent.session.id,
      purpose: 'compaction',
      ...(signal !== undefined ? { signal } : {}),
    };

    for await (const chunk of this.ctx.llm.stream(options)) {
      assembler.push(chunk);
    }

    const err = finishError(assembler.finish);
    if (err !== undefined) {
      throw err;
    }

    const rawOutput = assembler.blocks();
    if (contentHasImage(rawOutput)) {
      throw new LlmError(
        'compaction-rp summary cannot contain image output',
        'UNSUPPORTED_CONTENT',
      );
    }

    const rawText = extractTextContent(rawOutput, { separator: '\n', trim: true });
    if (rawText.length === 0) {
      throw new Error('compaction-rp summarization produced no text summary content');
    }

    const canonicalFivePartText = normalizeLiterarySummaryText(rawText);
    const summary: readonly TextBlock[] = [{ type: 'text', text: canonicalFivePartText }];

    return {
      summary,
      rawOutput,
      llmStreamCall: true,
      provider: target.provider,
      model: target.model,
      maxTokens: this.config.maxTokens,
      ...(assembler.usage !== undefined ? { usage: assembler.usage } : {}),
    };
  }

  private async prepareCompaction(
    session: Session,
    selection: SelectedCompactionRange,
  ): Promise<PreparedCompaction> {
    const measurement = this.ctx.tokenMeter.measure(session);
    const selectedNodes = measurement.nodes.slice(selection.startIdx, selection.endIdx + 1);
    if (
      selectedNodes.length !== selection.shadowedSeqs.length ||
      selectedNodes.some((node, idx) => node.seq !== selection.shadowedSeqs[idx])
    ) {
      throw new SurfaceChangedError(
        'compaction-rp: selected surface changed before summarization began',
      );
    }

    const events = await session.readEvents();
    const eventBySeq = new Map<SessionSeq, SessionEvent>();
    for (const evt of events) {
      eventBySeq.set(evt.seq, evt);
    }

    const header = session.requestHeader();
    const headSeq = session.surface.nodes[0];
    const headEvent = headSeq !== undefined ? eventBySeq.get(headSeq) : undefined;
    const systemMsg =
      headEvent !== undefined && isProtectedSystemHead(headEvent)
        ? session.deriveEventMessage(headEvent)
        : null;

    const regionMessages: RequestMessage[] = [];
    for (const seq of selection.shadowedSeqs) {
      const evt = eventBySeq.get(seq);
      if (evt === undefined) {
        continue;
      }
      const msg = session.deriveEventMessage(evt);
      if (msg !== null) {
        regionMessages.push(msg);
      }
    }

    const shadowedTokenCount = selectedNodes.reduce((sum, node) => sum + node.heuristicTokens, 0);
    const shadowedRouteTokenCount = selectedNodes.reduce((sum, node) => sum + node.tokens, 0);

    return {
      selection,
      measurement,
      selectedNodes,
      shadowedTokenCount,
      shadowedRouteTokenCount,
      input: {
        ...(header?.tools !== undefined ? { tools: header.tools } : {}),
        messages: systemMsg !== null ? [systemMsg, ...regionMessages] : regionMessages,
      },
    };
  }

  private async assertStability(
    session: Session,
    prepared: PreparedCompaction,
    mode: 'whole-surface' | 'selected-span',
  ): Promise<void> {
    if (mode === 'whole-surface') {
      const currentNodes = this.ctx.tokenMeter.measure(session).nodes;
      if (!isDeepStrictEqual(currentNodes, prepared.measurement.nodes)) {
        throw new SurfaceChangedError(
          'compaction-rp: session surface changed during summarization',
        );
      }
      return;
    }

    let currentSelection: SelectedCompactionRange;
    try {
      currentSelection = await validateLiteraryCompactionRegion(
        session,
        prepared.selection.start,
        prepared.selection.end,
      );
    } catch (error: unknown) {
      throw new SurfaceChangedError(
        'compaction-rp: selected span is no longer a valid replacement target',
        { cause: error },
      );
    }

    if (
      !isDeepStrictEqual([...currentSelection.shadowedSeqs], [...prepared.selection.shadowedSeqs])
    ) {
      throw new SurfaceChangedError('compaction-rp: selected span changed during summarization');
    }

    const currentSlice = this.ctx.tokenMeter
      .measure(session)
      .nodes.slice(currentSelection.startIdx, currentSelection.endIdx + 1);
    if (!isDeepStrictEqual(currentSlice, prepared.selectedNodes)) {
      throw new SurfaceChangedError(
        'compaction-rp: selected span was rewritten during summarization',
      );
    }
  }

  private async executeCompactionTransaction(params: {
    readonly session: Session;
    readonly start: SessionSeq;
    readonly end: SessionSeq;
    readonly agent: CompactionAgentContext;
    readonly ownerMode: 'auto' | 'manual' | 'region';
    readonly stability: 'whole-surface' | 'selected-span';
    readonly sourceCommandId?: CompactionCommandId;
    readonly flush?: () => Promise<void>;
    readonly signal?: AbortSignal;
  }): Promise<CompactionResult> {
    const { session, start, end, agent, ownerMode, stability, sourceCommandId, flush, signal } =
      params;

    if (ownerMode === 'manual') {
      signal?.throwIfAborted();
    }

    const selection = await validateLiteraryCompactionRegion(session, start, end);
    const eventsBeforeStart = await session.readEvents();
    const entryState = inspectSessionCompactionState(eventsBeforeStart);

    assertCompactionInactive(
      entryState.unmatchedCompactionStart,
      entryState.latestEndSeedSeq,
      'compaction-rp',
    );

    let owner: number | null;
    if (ownerMode === 'manual') {
      if (entryState.openTurn !== null) {
        throw new ManualCompactionError(
          'busy',
          'manual compaction: the session already has an open turn',
        );
      }
      owner = null;
    } else if (ownerMode === 'auto') {
      owner = entryState.openTurn;
    } else {
      owner = entryState.openTurn;
    }

    const compactionId = CompactionId(randomUUID());
    const lifecycle = {
      compactionId,
      ...(sourceCommandId !== undefined ? { sourceCommandId } : {}),
      turn: owner,
    };

    const startEvent = session.append('compaction/start', lifecycle);

    let failure: { readonly error: unknown; readonly stage: 'summary' | 'commit' } | undefined;
    let flushFailure: unknown;
    let result: CompactionResult | undefined;
    let closed = false;
    let closing = false;
    let stage: 'summary' | 'commit' = 'summary';

    try {
      let prepared = await this.prepareCompaction(session, selection);
      let summaryResult: LiterarySummaryResult;

      for (;;) {
        signal?.throwIfAborted();
        try {
          const latestEvents = await session.readEvents();
          summaryResult = await this.summarize(prepared.input, agent, latestEvents, signal);
          break;
        } catch (error: unknown) {
          if (signal?.aborted === true) {
            throw error;
          }
          await this.assertStability(session, prepared, stability);
          const recovered = this.ctx.waterfall(
            'compaction/summary-error',
            {
              session,
              sourceEventSeqs: prepared.selection.shadowedSeqs,
              error,
              ...(signal !== undefined ? { signal } : {}),
            },
            () => false,
          );
          if (!recovered) {
            throw error;
          }
          const revalidated = await validateLiteraryCompactionRegion(
            session,
            prepared.selection.start,
            prepared.selection.end,
          );
          prepared = await this.prepareCompaction(session, revalidated);
        }
      }

      if (ownerMode === 'manual') {
        signal?.throwIfAborted();
      }
      await this.assertStability(session, prepared, stability);

      const checkpointMessage = createUserMessage({
        content: frameLiteraryCheckpoint(summaryResult.summary),
        source: compactCheckpointSource(compactionId, sourceCommandId),
      });

      if (this.config.requireShrink) {
        const framedTokens = this.ctx.tokenMeter.estimateMessage(checkpointMessage);
        if (framedTokens >= prepared.shadowedRouteTokenCount) {
          throw new Error(
            `compaction-rp summary is not smaller than shadowed content (${framedTokens} >= ${prepared.shadowedRouteTokenCount})`,
          );
        }
      }

      // Archive original verbatim turns into branch-isolated FTS5 BEFORE shadowing them off the surface!
      await archiveCompactedRange({
        db: this.ctx.virtualismDb,
        session,
        target: { kind: 'seqs', seqs: prepared.selection.shadowedSeqs },
      });

      if (ownerMode === 'manual') {
        signal?.throwIfAborted();
      }
      await this.assertStability(session, prepared, stability);

      // Commit the remaining 3 events synchronously with zero awaits between them.
      stage = 'commit';
      const summaryEvent = session.append('compaction/summary', {
        compactionId,
        ...(sourceCommandId !== undefined ? { sourceCommandId } : {}),
        summary: [...summaryResult.summary],
        rawOutput: [...summaryResult.rawOutput],
        llmStreamCall: true,
        shadowedRange: {
          start: prepared.selection.start,
          end: prepared.selection.end,
        },
        shadowedSeqs: [...prepared.selection.shadowedSeqs],
        shadowedTokenCount: prepared.shadowedTokenCount,
        provider: summaryResult.provider,
        model: summaryResult.model,
        maxTokens: summaryResult.maxTokens,
        ...(summaryResult.usage !== undefined ? { usage: summaryResult.usage } : {}),
      });

      session.append('user/message', checkpointMessage, {
        surfaceOp: {
          op: 'replace',
          startSeq: prepared.selection.start,
          endSeq: prepared.selection.end,
        },
        sourceEventSeqs: [startEvent.seq, summaryEvent.seq, ...prepared.selection.shadowedSeqs],
      });

      closing = true;
      const endEvent = session.append('compaction/end', lifecycle);
      closed = true;

      result = {
        compactionId,
        ...(sourceCommandId !== undefined ? { sourceCommandId } : {}),
        startSeq: startEvent.seq,
        summarySeq: summaryEvent.seq,
        endSeq: endEvent.seq,
        summary: [...summaryResult.summary],
        shadowedRange: {
          start: prepared.selection.start,
          end: prepared.selection.end,
        },
        shadowedSeqs: [...prepared.selection.shadowedSeqs],
        shadowedTokenCount: prepared.shadowedTokenCount,
      };
    } catch (error: unknown) {
      failure = {
        error,
        stage: closing ? 'commit' : stage,
      };
      if (!closing) {
        closing = true;
        try {
          session.append('compaction/end', {
            ...lifecycle,
            error: errorChain(error),
          });
          closed = true;
        } catch (closeError: unknown) {
          failure = {
            error: closeError,
            stage: 'commit',
          };
        }
      }
    }

    if (closed && flush !== undefined) {
      try {
        await flush();
      } catch (error: unknown) {
        flushFailure = error;
      }
    }

    if (ownerMode === 'manual') {
      signal?.throwIfAborted();
    }

    if (failure !== undefined) {
      if (ownerMode === 'manual') {
        if (failure.stage === 'commit') {
          throw new ManualCompactionError('commit', 'manual compaction did not commit cleanly', {
            cause: failure.error,
          });
        }
        if (failure.error instanceof SurfaceChangedError) {
          throw new ManualCompactionError(
            'changed',
            'the compacted history changed during manual compaction',
            { cause: failure.error },
          );
        }
        throw new ManualCompactionError(
          'summary',
          'manual literary compaction could not produce a valid summary',
          { cause: failure.error },
        );
      }
      throw failure.error;
    }

    if (flushFailure !== undefined) {
      throw new ManualCompactionError(
        'persistence',
        'manual compaction durability checkpoint failed',
        { cause: flushFailure },
      );
    }

    if (result === undefined) {
      throw new Error('compaction-rp committed without a result');
    }

    return result;
  }

  override async compactIfNeeded(
    agent: CompactionAgentContext,
    trigger: CompactionTrigger,
    signal: AbortSignal,
  ): Promise<CompactionResult | null> {
    signal.throwIfAborted();

    switch (trigger) {
      case 'pressure': {
        const thresholdTokens = await this.resolvePressureThresholdTokens(agent, signal);
        signal.throwIfAborted();
        if (thresholdTokens === null) {
          return null;
        }
        const measurement = this.ctx.tokenMeter.measure(agent.session);
        if (measurement.totalTokens < thresholdTokens) {
          return null;
        }
        const range = await selectLiteraryCompactionRange(agent.session, {
          keepRecentTurns: this.config.keepRecentTurns,
        });
        if (range === null) {
          return null;
        }
        return this.executeCompactionTransaction({
          session: agent.session,
          start: range.start,
          end: range.end,
          agent,
          ownerMode: 'auto',
          stability: 'whole-surface',
          signal,
        });
      }

      case 'context-overflow': {
        const candidateKeeps = [Math.min(this.config.keepRecentTurns, 2), 1, 0];
        let range: SelectedCompactionRange | null = null;
        for (const keep of candidateKeeps) {
          range = await selectLiteraryCompactionRange(agent.session, { keepRecentTurns: keep });
          if (range !== null) {
            break;
          }
        }
        if (range === null) {
          return null;
        }
        return this.executeCompactionTransaction({
          session: agent.session,
          start: range.start,
          end: range.end,
          agent,
          ownerMode: 'auto',
          stability: 'whole-surface',
          signal,
        });
      }

      default:
        assertNever(trigger);
    }
  }

  override compactNow(
    agent: ManualCompactAgentContext,
    signal: AbortSignal,
    sourceCommandId?: CompactionCommandId,
  ): Promise<CompactionResult | null> {
    signal.throwIfAborted();
    try {
      return agent.runMaintenance(async (agentSignal) => {
        const operationSignal = AbortSignal.any([agentSignal, signal]);
        try {
          operationSignal.throwIfAborted();
          const range = await selectLiteraryCompactionRange(agent.session, {
            keepRecentTurns: this.config.keepRecentTurns,
          });
          if (range === null) {
            return null;
          }
          return await this.executeCompactionTransaction({
            session: agent.session,
            start: range.start,
            end: range.end,
            agent,
            ownerMode: 'manual',
            stability: 'selected-span',
            ...(sourceCommandId !== undefined ? { sourceCommandId } : {}),
            flush: async () => {
              await this.ctx.sessions.flush(agent.session);
            },
            signal: operationSignal,
          });
        } catch (error: unknown) {
          if (agentSignal.aborted && operationSignal.reason === agentSignal.reason) {
            throw new ManualCompactionError('cancelled', 'manual compaction was cancelled', {
              cause: error,
            });
          }
          operationSignal.throwIfAborted();
          throw error;
        }
      });
    } catch (error: unknown) {
      throw new ManualCompactionError(
        'busy',
        'manual compaction requires an idle agent with no waking queued work',
        { cause: error },
      );
    }
  }

  override async compactRegion(
    start: SessionSeq,
    end: SessionSeq,
    agent: CompactionAgentContext,
    signal?: AbortSignal,
  ): Promise<CompactionResult> {
    signal?.throwIfAborted();
    return this.executeCompactionTransaction({
      session: agent.session,
      start,
      end,
      agent,
      ownerMode: 'region',
      stability: 'whole-surface',
      ...(signal !== undefined ? { signal } : {}),
    });
  }
}

export default LiteraryCompactionEngine;
