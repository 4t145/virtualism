import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Context } from '@deepseek-ai/cordis';
import {
  type AgentOptions,
  type AgentRegistry,
  installModelSelection,
} from '@deepseek-ai/dsh-agent';
import type AgentDefaultModelConfig from '@deepseek-ai/dsh-agent-default-model';
import { dshHomePath } from '@deepseek-ai/dsh-home-paths';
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
import '@deepseek-ai/dsh-session-query-sqlite';
import { appendPluginRecord, pluginRecordOf } from '@deepseek-ai/dsh-session-store';
import {
  estimateTokenCount,
  parseLoreTickPayload,
  parseScenarioLockPayload,
  type VirtualismPromptsService,
} from '@virtualism/prompt-composer';
import {
  type BranchSiblingInfo,
  type CacheMissAttribution,
  characterIdSchema,
  DomainError,
  foldLayerStack,
  isPlainObject,
  isVirtualismInternalUserSourceKind,
  type LayerId,
  linearizeLayerIncludes,
  mergeWorldState,
  PLUGIN_RECORD_TYPES,
  type PromptLayerDef,
  parseLayerId,
  parseScenarioId,
  projectPublicStateView,
  type ResolvedLayerTrigger,
  type RoomVisibility,
  type SessionCatalogMeta,
  sessionIdSchema,
  sessionSeqSchema,
  type TriggerHitTelemetry,
  type TurnCacheDiagnostic,
  type VirtualismAssetsServiceFace,
  type VirtualismDbServiceFace,
  type VirtualismRpcRequest,
  type VirtualismRpcResponse,
} from '@virtualism/shared';
import { z } from 'zod';
import type { WorldStateProjectionState } from './projection.ts';

export const BRANCH_MIGRATION_MODULE_ID = 'virtualism-state-mechanics' as const;
export const BRANCH_MIGRATION_VERSION = 1 as const;
export const SESSION_CATALOG_META_MIGRATION_VERSION = 2 as const;

export const BRANCH_NODES_MIGRATION_SQL = `
CREATE TABLE IF NOT EXISTS branch_nodes (
  session_id TEXT PRIMARY KEY,
  lineage_root_id TEXT NOT NULL,
  parent_session_id TEXT,
  fork_turn INTEGER NOT NULL,
  fork_anchor_seq INTEGER NOT NULL,
  created_at_ms INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_branch_siblings
  ON branch_nodes(lineage_root_id, fork_turn, fork_anchor_seq);

CREATE TABLE IF NOT EXISTS branch_fork_anchors (
  lineage_root_id TEXT NOT NULL,
  fork_turn INTEGER NOT NULL,
  fork_anchor_seq INTEGER NOT NULL,
  session_id TEXT NOT NULL,
  created_at_ms INTEGER NOT NULL,
  PRIMARY KEY (lineage_root_id, fork_turn, fork_anchor_seq, session_id)
);
`;

export const SESSION_CATALOG_META_MIGRATION_SQL = `
CREATE TABLE IF NOT EXISTS session_catalog_meta (
  session_id TEXT PRIMARY KEY,
  pinned INTEGER NOT NULL DEFAULT 0,
  bookmarked INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  deleted INTEGER NOT NULL DEFAULT 0,
  custom_title TEXT,
  cluster_label TEXT,
  scenario_id TEXT,
  updated_at_ms INTEGER NOT NULL
);
`;

export interface MultiActorRoomForkContext {
  readonly sourceRoomSessionId: SessionId;
  readonly forkedRoomSession: Session;
  readonly forkTurn: number;
  readonly prompt: string;
  readonly visibility?: RoomVisibility;
  /** True when the room session records `plugin:virtualism/room-turn` turns and dispatches via `rooms/sendTurn`. */
  readonly isRoomTurnDispatch: boolean;
  readonly signal: AbortSignal;
}

export type MultiActorRoomForkHook = (
  context: Readonly<MultiActorRoomForkContext>,
) => Promise<void> | void;

export interface BranchOrchestratorDeps {
  readonly db: VirtualismDbServiceFace;
  readonly assets: VirtualismAssetsServiceFace;
  readonly agents: AgentRegistry;
  readonly sessions: SessionStore;
  readonly sessionQuery: Context['sessionQuery'];
  readonly agentDefaultModel?: AgentDefaultModelConfig;
  readonly getAgentDefaultModel?: () => AgentDefaultModelConfig | undefined;
  readonly validateModelSelection?: (selection: {
    readonly provider: string;
    readonly model: string;
  }) => Promise<void>;
  readonly prompts: VirtualismPromptsService;
  readonly worldStateHandle: ProjectionHandle<WorldStateProjectionState>;
  /** Override `<sessionsRoot>` holding `.segments/sessions.sqlite`; defaults to `dshHomePath('sessions')`. */
  readonly sessionsRoot?: string;
  /** Canonical working directory recorded on ordinary narrative `SessionHeader.cwd` (required by `dsh-api-session-controller` `session/follow`). */
  readonly sessionCwd?: string;
}

const branchNodeRowSchema = z.object({
  session_id: sessionIdSchema,
  lineage_root_id: sessionIdSchema,
  parent_session_id: sessionIdSchema.nullable(),
  fork_turn: z.number().int().nonnegative(),
  fork_anchor_seq: sessionSeqSchema,
  created_at_ms: z.number().int().nonnegative(),
});

type BranchNodeRow = z.infer<typeof branchNodeRowSchema>;

const branchAnchorRowSchema = z.object({
  session_id: sessionIdSchema,
  parent_session_id: sessionIdSchema.nullable(),
  fork_turn: z.number().int().nonnegative(),
  fork_anchor_seq: sessionSeqSchema,
  created_at_ms: z.number().int().nonnegative(),
});

const anchorSeqOnlyRowSchema = z.object({
  fork_anchor_seq: sessionSeqSchema,
});

const sessionSummaryRowSchema = z.object({
  inherited_count: z.number().int().nonnegative(),
});

const llmCallRowSchema = z.object({
  seq: z.number().int().nonnegative(),
  turn: z.number().int().nonnegative(),
  step: z.number().int().nonnegative(),
  provider: z.string(),
  model: z.string(),
  input_tokens: z.number().int().nonnegative(),
  cache_read_tokens: z.number().int().nonnegative(),
  cache_write_tokens: z.number().int().nonnegative(),
  output_tokens: z.number().int().nonnegative(),
  reasoning_tokens: z.number().int().nonnegative(),
});

type LlmCallRow = z.infer<typeof llmCallRowSchema>;

const compactionSeqRowSchema = z.object({
  seq: z.number().int().nonnegative(),
});

const sessionCatalogMetaRowSchema = z.object({
  session_id: sessionIdSchema,
  pinned: z.number().int(),
  bookmarked: z.number().int(),
  archived: z.number().int(),
  deleted: z.number().int(),
  custom_title: z.string().nullable(),
  cluster_label: z.string().nullable(),
  scenario_id: z.string().nullable(),
  updated_at_ms: z.number().int().nonnegative(),
});

type SessionCatalogMetaRow = z.infer<typeof sessionCatalogMetaRowSchema>;

function mapSessionCatalogMetaRow(row: Readonly<SessionCatalogMetaRow>): SessionCatalogMeta {
  const customTitle = row.custom_title?.trim();
  const clusterLabel = row.cluster_label?.trim();
  const scenarioId = row.scenario_id?.trim();
  return {
    sessionId: row.session_id,
    pinned: row.pinned !== 0,
    bookmarked: row.bookmarked !== 0,
    archived: row.archived !== 0,
    deleted: row.deleted !== 0,
    ...(customTitle !== undefined && customTitle.length > 0 ? { customTitle } : {}),
    ...(clusterLabel !== undefined && clusterLabel.length > 0 ? { clusterLabel } : {}),
    ...(scenarioId !== undefined && scenarioId.length > 0 ? { scenarioId } : {}),
    updatedAtMs: row.updated_at_ms,
  };
}

function findLatestScenarioId(events: readonly SessionEvent[]): string | undefined {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const evt = events[i];
    if (evt === undefined) {
      continue;
    }
    const record = pluginRecordOf(evt);
    if (record === undefined || record.type !== PLUGIN_RECORD_TYPES.scenarioLock) {
      continue;
    }
    const parsed = parseScenarioLockPayload(record.data);
    if (parsed !== undefined) {
      return String(parsed.scenarioId);
    }
  }
  return undefined;
}

const roomVisibilityFieldSchema: z.ZodType<RoomVisibility> = z.union([
  z.literal('public'),
  z.object({ whisperTo: characterIdSchema }),
]);

const roomTurnEntrySummarySchema = z.object({
  speakerKind: z.enum(['player', 'actor', 'narrator']),
  markdown: z.string(),
  visibility: roomVisibilityFieldSchema,
});

interface CanonicalRoomTurnRecord {
  readonly seq: SessionSeq;
  readonly roomTurn: number;
  readonly playerMarkdown: string;
  readonly playerVisibility: RoomVisibility;
}

function findLatestScenarioMode(events: readonly SessionEvent[]): 'dm' | 'multi-agent' | undefined {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const evt = events[i];
    if (evt === undefined) {
      continue;
    }
    const record = pluginRecordOf(evt);
    if (record === undefined || record.type !== PLUGIN_RECORD_TYPES.scenarioLock) {
      continue;
    }
    const parsed = parseScenarioLockPayload(record.data);
    if (parsed !== undefined) {
      return parsed.mode;
    }
  }
  return undefined;
}

function parseCanonicalRoomTurnEvent(event: SessionEvent): CanonicalRoomTurnRecord | undefined {
  const record = pluginRecordOf(event);
  if (record === undefined || record.type !== PLUGIN_RECORD_TYPES.roomTurn) {
    return undefined;
  }
  if (!isPlainObject(record.data)) {
    return undefined;
  }
  const roomTurn = record.data['roomTurn'];
  const rawEntries = record.data['entriesAdded'];
  if (
    typeof roomTurn !== 'number' ||
    !Number.isSafeInteger(roomTurn) ||
    roomTurn < 1 ||
    !Array.isArray(rawEntries) ||
    rawEntries.length === 0
  ) {
    return undefined;
  }
  for (const rawEntry of rawEntries) {
    const parsed = roomTurnEntrySummarySchema.safeParse(rawEntry);
    if (parsed.success && parsed.data.speakerKind === 'player') {
      return {
        seq: event.seq,
        roomTurn,
        playerMarkdown: parsed.data.markdown,
        playerVisibility: parsed.data.visibility,
      };
    }
  }
  return undefined;
}

function findCanonicalRoomTurnRecord(
  events: readonly SessionEvent[],
  targetRoomTurn: number,
): CanonicalRoomTurnRecord | undefined {
  for (const event of events) {
    const parsed = parseCanonicalRoomTurnEvent(event);
    if (parsed !== undefined && parsed.roomTurn === targetRoomTurn) {
      return parsed;
    }
  }
  return undefined;
}

function resolveRoomTurnForkAnchorSeq(
  events: readonly SessionEvent[],
  targetRoomTurn: number,
): SessionSeq | undefined {
  const target = findCanonicalRoomTurnRecord(events, targetRoomTurn);
  if (target === undefined) {
    return undefined;
  }
  if (targetRoomTurn <= 1) {
    return SessionSeq(0);
  }
  // Anchor on the canonical non-empty `room-turn` record for `targetRoomTurn - 1` so nested
  // room swipes resolve the exact same prefix anchor and roll back turn T's `turn-effects`.
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const evt = events[i];
    if (evt === undefined || evt.seq >= target.seq) {
      continue;
    }
    const parsed = parseCanonicalRoomTurnEvent(evt);
    if (parsed !== undefined && parsed.roomTurn === targetRoomTurn - 1) {
      return parsed.seq;
    }
  }
  return SessionSeq(0);
}

function mintSessionId(): SessionId {
  return SessionId(`vt-${randomUUID()}`);
}

function findTurnStartSeq(events: readonly SessionEvent[], turn: number): SessionSeq | undefined {
  for (const event of events) {
    if (event.type === 'turn/start' && event.data.turn === turn) {
      return event.seq;
    }
  }
  return undefined;
}

/**
 * Walks backwards past any synthetic `session/end-seed` boundary markers and unclaimed
 * `agent/inbox/spliced` enqueue events directly preceding `turn/start { turn }` so:
 * 1. A forked branch never inherits the parent's unclaimed pre-turn inbox item (which
 *    `dsh-agent-loop`'s `restoreInterrupted()` would otherwise replay alongside the edited/swiped prompt);
 * 2. Nested swipes and edit-forks resolve the exact same canonical content anchor (`forkAnchorSeq`).
 */
function resolveCanonicalForkAnchorSeq(
  events: readonly SessionEvent[],
  turnStartSeq: SessionSeq,
): SessionSeq {
  let cursor = turnStartSeq - 1;
  while (cursor > 0) {
    const evtType: string | undefined = events[cursor]?.type;
    if (evtType === 'session/end-seed' || evtType === 'agent/inbox/spliced') {
      cursor -= 1;
      continue;
    }
    break;
  }
  return SessionSeq(cursor);
}

function findTurnOriginalUserEvent(
  events: readonly SessionEvent[],
  turn: number,
): Extract<SessionEvent, { type: 'user/message' }> | undefined {
  let inTargetTurn = false;
  for (const event of events) {
    if (event.type === 'turn/start') {
      if (event.data.turn === turn) {
        inTargetTurn = true;
        continue;
      }
      if (inTargetTurn) {
        break;
      }
      continue;
    }
    if (!inTargetTurn) {
      continue;
    }
    if (event.type === 'turn/end' && event.data.turn === turn) {
      break;
    }
    if (
      event.type === 'user/message' &&
      !isVirtualismInternalUserSourceKind(event.data.source.kind)
    ) {
      return event;
    }
  }
  return undefined;
}

interface LoreTickDiagnosticEntry {
  readonly activeLoreIds: readonly string[];
  readonly activeRuleIds: readonly string[];
  readonly triggerHits?: readonly TriggerHitTelemetry[];
  readonly budgetUsedTokens?: number;
  readonly budgetLimitTokens?: number;
  readonly droppedByBudgetIds?: readonly string[];
}

interface ObservedDiagnosticsSupplement {
  readonly inheritedCount: number;
  readonly loreTicksByTurn: ReadonlyMap<number, LoreTickDiagnosticEntry>;
  readonly compactionSeqs: readonly number[];
  readonly fallbackCalls: readonly LlmCallRow[];
}

function collectDiagnosticsSupplement(
  events: readonly SessionEvent[],
  inheritedCount: number,
): ObservedDiagnosticsSupplement {
  const loreTicksByTurn = new Map<number, LoreTickDiagnosticEntry>();
  const compactionSeqs: number[] = [];
  const fallbackCalls: LlmCallRow[] = [];

  for (const event of events) {
    const eventType: string = event.type;
    if (eventType === 'compaction/summary' || eventType === 'compaction/prune') {
      compactionSeqs.push(event.seq);
    }

    if (event.type === 'assistant/message' && event.data.usage !== undefined) {
      const usage = event.data.usage;
      fallbackCalls.push({
        seq: event.seq,
        turn: event.data.turn,
        step: event.data.step,
        provider: event.data.message.source.provider,
        model: event.data.message.source.model,
        input_tokens: usage.inputTokens,
        cache_read_tokens: usage.cacheReadTokens ?? 0,
        cache_write_tokens: usage.cacheWriteTokens ?? 0,
        output_tokens: usage.outputTokens,
        reasoning_tokens: usage.reasoningTokens ?? 0,
      });
    }

    const record = pluginRecordOf(event);
    if (record !== undefined && record.type === PLUGIN_RECORD_TYPES.loreTick) {
      const parsed = parseLoreTickPayload(record.data);
      if (parsed !== undefined) {
        loreTicksByTurn.set(parsed.turn, {
          activeLoreIds: parsed.activeLoreIds,
          activeRuleIds: parsed.activeRuleIds,
          ...(parsed.triggerHits !== undefined ? { triggerHits: parsed.triggerHits } : {}),
          ...(parsed.budgetUsedTokens !== undefined
            ? { budgetUsedTokens: parsed.budgetUsedTokens }
            : {}),
          ...(parsed.budgetLimitTokens !== undefined
            ? { budgetLimitTokens: parsed.budgetLimitTokens }
            : {}),
          ...(parsed.droppedByBudgetIds !== undefined
            ? { droppedByBudgetIds: parsed.droppedByBudgetIds }
            : {}),
        });
      }
    }
  }

  return {
    inheritedCount,
    loreTicksByTurn,
    compactionSeqs,
    fallbackCalls,
  };
}

/**
 * Deterministic `missAttribution` priority per `phase-4-canvas-and-advanced.md` §1.3:
 * 1. `cold-start`: `inherited_count === 0` and first call (`turn === 1 && step === 1`)
 * 2. `branch-fork`: `inherited_count > 0` and first call owned by this forked session (`seq >= inherited_count`)
 * 3. `compaction-rebaseline`: a `compaction/*` event lies strictly between previous call seq and current call seq
 * 4. `normal-incremental`: all other incremental turns or multi-step tool continuations
 */
export function computeTurnCacheDiagnostics(
  calls: readonly LlmCallRow[],
  inheritedCount: number,
  compactionSeqs: readonly number[],
  loreTicksByTurn: ReadonlyMap<number, LoreTickDiagnosticEntry>,
): readonly TurnCacheDiagnostic[] {
  const sortedCalls = [...calls].sort((a, b) => a.seq - b.seq);
  const firstOwnCallSeq =
    inheritedCount > 0 ? sortedCalls.find((call) => call.seq >= inheritedCount)?.seq : undefined;

  const diagnostics: TurnCacheDiagnostic[] = [];
  for (let i = 0; i < sortedCalls.length; i += 1) {
    const call = sortedCalls[i];
    if (call === undefined) {
      continue;
    }
    const prevSeq = i > 0 ? (sortedCalls[i - 1]?.seq ?? -1) : -1;

    let missAttribution: CacheMissAttribution;
    if (inheritedCount === 0 && i === 0 && call.turn === 1 && call.step === 1) {
      missAttribution = 'cold-start';
    } else if (
      inheritedCount > 0 &&
      firstOwnCallSeq !== undefined &&
      call.seq === firstOwnCallSeq
    ) {
      missAttribution = 'branch-fork';
    } else if (
      prevSeq >= 0 &&
      compactionSeqs.some((compSeq) => compSeq > prevSeq && compSeq < call.seq)
    ) {
      missAttribution = 'compaction-rebaseline';
    } else {
      missAttribution = 'normal-incremental';
    }

    const loreTick = loreTicksByTurn.get(call.turn);
    diagnostics.push({
      turn: call.turn,
      step: call.step,
      provider: call.provider,
      model: call.model,
      inputTokens: call.input_tokens,
      cacheReadTokens: call.cache_read_tokens,
      cacheWriteTokens: call.cache_write_tokens,
      outputTokens: call.output_tokens,
      reasoningTokens: call.reasoning_tokens,
      missAttribution,
      activatedLoreIds: loreTick?.activeLoreIds ?? [],
      activatedRuleIds: loreTick?.activeRuleIds ?? [],
      ...(loreTick?.triggerHits !== undefined ? { triggerHits: loreTick.triggerHits } : {}),
      ...(loreTick?.budgetUsedTokens !== undefined
        ? { budgetUsedTokens: loreTick.budgetUsedTokens }
        : {}),
      ...(loreTick?.budgetLimitTokens !== undefined
        ? { budgetLimitTokens: loreTick.budgetLimitTokens }
        : {}),
      ...(loreTick?.droppedByBudgetIds !== undefined
        ? { droppedByBudgetIds: loreTick.droppedByBudgetIds }
        : {}),
    });
  }

  return diagnostics;
}

/**
 * Orchestrates scenario session creation, local A2UI actions, zero-copy segmented
 * branching (`branch_nodes` + `branch_fork_anchors`), and read-only SQLite KV-cache diagnostics.
 */
export class VirtualismBranchOrchestrator {
  private readonly deps: Readonly<BranchOrchestratorDeps>;
  private multiActorRoomForkHook: MultiActorRoomForkHook | undefined;
  private defaultModelOverride: ReturnType<AgentDefaultModelConfig['currentSelection']> | undefined;

  constructor(deps: Readonly<BranchOrchestratorDeps>) {
    this.deps = deps;
    this.deps.db.migrate(
      BRANCH_MIGRATION_MODULE_ID,
      BRANCH_MIGRATION_VERSION,
      BRANCH_NODES_MIGRATION_SQL,
    );
    this.deps.db.migrate(
      BRANCH_MIGRATION_MODULE_ID,
      SESSION_CATALOG_META_MIGRATION_VERSION,
      SESSION_CATALOG_META_MIGRATION_SQL,
    );
  }

  /**
   * Reversible seam allowing `@virtualism/multi-actor` to fork actor child sessions and
   * dispatch room turns whenever `swipeTurn` or `editAndForkTurn` forks a `multi-agent` room.
   */
  registerMultiActorRoomForkHook(hook: MultiActorRoomForkHook): () => void {
    this.multiActorRoomForkHook = hook;
    return () => {
      if (this.multiActorRoomForkHook === hook) {
        this.multiActorRoomForkHook = undefined;
      }
    };
  }

  private currentModelSelection():
    | ReturnType<AgentDefaultModelConfig['currentSelection']>
    | undefined {
    const modelConfig = this.deps.getAgentDefaultModel?.() ?? this.deps.agentDefaultModel;
    return this.defaultModelOverride ?? modelConfig?.currentSelection();
  }

  private resolveDefaultSessionCwd(): string {
    return this.deps.sessionCwd ?? dshHomePath('virtualism', 'playbooks');
  }

  private buildLiveAgentOptions(): AgentOptions | undefined {
    const fallback = this.currentModelSelection();
    if (fallback === undefined) {
      return undefined;
    }
    const readCurrent = () => this.currentModelSelection() ?? fallback;
    return {
      get provider() {
        return readCurrent().provider;
      },
      get model() {
        return readCurrent().model;
      },
      get reasoningEffort() {
        return readCurrent().reasoningEffort;
      },
    };
  }

  private static maybeInstallModelSelection(agentCtx: Context): void {
    if (
      typeof agentCtx === 'object' &&
      agentCtx !== null &&
      typeof Reflect.get(agentCtx, 'on') === 'function'
    ) {
      installModelSelection(agentCtx);
    }
  }

  async setDefaultModel(
    request: VirtualismRpcRequest<'models/setDefault'>,
    signal: AbortSignal,
  ): Promise<VirtualismRpcResponse<'models/setDefault'>> {
    signal.throwIfAborted();
    if (this.deps.validateModelSelection !== undefined) {
      await this.deps.validateModelSelection({
        provider: request.provider,
        model: request.model,
      });
    }
    signal.throwIfAborted();

    const selection: ReturnType<AgentDefaultModelConfig['currentSelection']> = {
      provider: request.provider,
      model: request.model,
      ...(request.reasoningEffort !== undefined
        ? {
            reasoningEffort: request.reasoningEffort as NonNullable<
              ReturnType<AgentDefaultModelConfig['currentSelection']>['reasoningEffort']
            >,
          }
        : {}),
    };
    this.defaultModelOverride = selection;

    const modelConfig = this.deps.getAgentDefaultModel?.() ?? this.deps.agentDefaultModel;
    if (modelConfig !== undefined) {
      await modelConfig.saveSelection(selection);
      // Clear local override once durable configEditor/agentDefaultModel updates settle,
      // unless running in a profileless test harness where saveSelection is a no-op.
      const persisted = modelConfig.currentSelection();
      if (persisted.provider === selection.provider && persisted.model === selection.model) {
        this.defaultModelOverride = undefined;
      }
    }

    return {
      provider: request.provider,
      model: request.model,
      ...(request.reasoningEffort !== undefined
        ? { reasoningEffort: request.reasoningEffort }
        : {}),
    };
  }

  private getBranchNode(sessionId: SessionId): BranchNodeRow | undefined {
    const raw = this.deps.db.db
      .prepare(
        `SELECT session_id, lineage_root_id, parent_session_id, fork_turn, fork_anchor_seq, created_at_ms
         FROM branch_nodes
         WHERE session_id = ?`,
      )
      .get(sessionId);
    if (raw === undefined) {
      return undefined;
    }
    return branchNodeRowSchema.parse(raw);
  }

  private getSessionCatalogMetaRow(sessionId: SessionId): SessionCatalogMetaRow | undefined {
    const raw = this.deps.db.db
      .prepare(
        `SELECT session_id, pinned, bookmarked, archived, deleted, custom_title, cluster_label, scenario_id, updated_at_ms
         FROM session_catalog_meta
         WHERE session_id = ?`,
      )
      .get(sessionId);
    if (raw === undefined) {
      return undefined;
    }
    return sessionCatalogMetaRowSchema.parse(raw);
  }

  private resolveSessionsSqlitePath(): string {
    const root = this.deps.sessionsRoot ?? dshHomePath('sessions');
    return join(root, '.segments', 'sessions.sqlite');
  }

  private resolveAuthoritativeStateSession(session: Session): Session {
    const lock = this.deps.prompts.scenarioStateOf(session);
    const parentId = lock?.roomParentSessionId;
    if (parentId === undefined) {
      return session;
    }
    return this.deps.sessions.get(parentId) ?? session;
  }

  private resolveLayerById(id: LayerId): PromptLayerDef | undefined {
    return this.deps.assets.getLayer(id);
  }

  async previewLayerStack(
    request: VirtualismRpcRequest<'layers/previewStack'>,
    signal: AbortSignal,
  ): Promise<VirtualismRpcResponse<'layers/previewStack'>> {
    signal.throwIfAborted();

    const baseLinearized = linearizeLayerIncludes(request.entryLayerIds, (id) =>
      this.resolveLayerById(id),
    );
    const linearizedLayers: readonly PromptLayerDef[] =
      request.draftTopLayer !== undefined
        ? [...baseLinearized, request.draftTopLayer]
        : baseLinearized;

    const folded = foldLayerStack(linearizedLayers);
    const primaryIdRaw =
      request.entryLayerIds[0] ?? request.draftTopLayer?.id ?? 'layer-stack-preview';
    const compiled = this.deps.prompts.compileLayerStackLock({
      folded,
      primaryScenarioId: parseScenarioId(primaryIdRaw),
    });
    if (!compiled.ok) {
      throw new DomainError(compiled.error.code, compiled.error.message);
    }

    return {
      linearizedLayers: [...linearizedLayers],
      folded,
      compiledTier0: compiled.payload.compiledTier0,
      estimatedPrefixTokens: estimateTokenCount(compiled.payload.compiledTier0),
    };
  }

  async probeTriggers(
    request: VirtualismRpcRequest<'triggers/probe'>,
    signal: AbortSignal,
  ): Promise<VirtualismRpcResponse<'triggers/probe'>> {
    signal.throwIfAborted();

    let triggers: readonly ResolvedLayerTrigger[];
    if (request.triggers !== undefined) {
      triggers = request.triggers;
    } else if (request.entryLayerIds !== undefined && request.entryLayerIds.length > 0) {
      const linearized = linearizeLayerIncludes(request.entryLayerIds, (id) =>
        this.resolveLayerById(id),
      );
      triggers = foldLayerStack(linearized).triggers;
    } else {
      triggers = [];
    }

    const probed = await this.deps.prompts.triggers.probe({
      triggers,
      queryText: request.queryText,
      fullWorldState: request.worldState ?? {},
      ...(request.turn !== undefined ? { turn: request.turn } : {}),
      ...(request.maxTriggerTokens !== undefined
        ? { maxTriggerTokens: request.maxTriggerTokens }
        : {}),
      signal,
    });

    return {
      activeScorerIds: [...probed.activeScorerIds],
      budgetUsedTokens: probed.budgetUsedTokens,
      budgetLimitTokens: probed.budgetLimitTokens,
      items: [...probed.items],
    };
  }

  async createFromLayers(
    request: VirtualismRpcRequest<'sessions/createFromLayers'>,
    signal: AbortSignal,
  ): Promise<VirtualismRpcResponse<'sessions/createFromLayers'>> {
    signal.throwIfAborted();

    // Empty `entryLayerIds: []` without a draft folds to the Layer Monoid unit `Id` (0 sections, 0 triggers, 0 tools, pure LLM chat).
    const primaryLayerId =
      request.entryLayerIds[0] ?? request.draftTopLayer?.id ?? parseLayerId('identity');

    const baseLinearized = linearizeLayerIncludes(request.entryLayerIds, (id) =>
      this.resolveLayerById(id),
    );
    const linearized: readonly PromptLayerDef[] =
      request.draftTopLayer !== undefined
        ? [...baseLinearized, request.draftTopLayer]
        : baseLinearized;
    const folded = foldLayerStack(linearized);

    const compiled = this.deps.prompts.compileLayerStackLock({
      folded,
      primaryScenarioId: parseScenarioId(primaryLayerId),
      ...(request.openingId !== undefined ? { openingId: request.openingId } : {}),
    });
    if (!compiled.ok) {
      throw new DomainError(compiled.error.code, compiled.error.message);
    }

    const sessionId = mintSessionId();
    const agentOptions = this.buildLiveAgentOptions();
    const sessionCwd = this.resolveDefaultSessionCwd();
    await mkdir(sessionCwd, { recursive: true });

    await this.deps.agents.create({
      sessionId,
      ...(agentOptions !== undefined ? { agentOptions } : {}),
      meta: { cwd: sessionCwd },
      signal,
      setup: (agentCtx, agent) => {
        VirtualismBranchOrchestrator.maybeInstallModelSelection(agentCtx);
        appendPluginRecord(agent.session, PLUGIN_RECORD_TYPES.scenarioLock, compiled.payload);
      },
    });

    const nowMs = Date.now();
    const scenarioId = String(compiled.payload.scenarioId);
    this.deps.db.withTransaction((db) => {
      db.prepare(
        `INSERT INTO branch_nodes (session_id, lineage_root_id, parent_session_id, fork_turn, fork_anchor_seq, created_at_ms)
         VALUES (?, ?, NULL, 0, 0, ?)`,
      ).run(sessionId, sessionId, nowMs);

      db.prepare(
        `INSERT INTO session_catalog_meta (session_id, scenario_id, updated_at_ms)
         VALUES (?, ?, ?)
         ON CONFLICT(session_id) DO UPDATE SET
           scenario_id = COALESCE(session_catalog_meta.scenario_id, excluded.scenario_id)`,
      ).run(sessionId, scenarioId, nowMs);
    });

    return {
      sessionId,
      primaryLayerId,
      layerOrder: [...folded.layerOrder],
      mode: compiled.payload.mode,
      activeToolNames: [...folded.activeToolNames],
    };
  }

  async submitLocalAction(
    request: VirtualismRpcRequest<'sessions/submitLocalAction'>,
    signal: AbortSignal,
  ): Promise<VirtualismRpcResponse<'sessions/submitLocalAction'>> {
    signal.throwIfAborted();

    let session = this.deps.sessions.get(request.sessionId);
    if (session === undefined) {
      const agentOptions = this.buildLiveAgentOptions();
      const resumed = await this.deps.agents.resume({
        resumeSessionId: request.sessionId,
        ...(agentOptions !== undefined ? { agentOptions } : {}),
        setup: (agentCtx) => {
          VirtualismBranchOrchestrator.maybeInstallModelSelection(agentCtx);
        },
        signal,
      });
      session = resumed.agent.session;
    }

    const stateSession = this.resolveAuthoritativeStateSession(session);
    const current = this.deps.worldStateHandle.stateOf(stateSession);
    const contract =
      current.contract ?? this.deps.prompts.scenarioStateOf(stateSession)?.mergedStateContract;

    let nextWorldState = current.worldState;
    let reconciledNotes: readonly string[] = [];
    if (request.stateMerge !== undefined) {
      const merged = mergeWorldState(current.worldState, request.stateMerge, contract, {
        allowSecretWrites: false,
      });
      nextWorldState = merged.nextState;
      reconciledNotes = merged.reconciledNotes;
    }

    const nextPendingSummaries = [...current.pendingSummaries, request.summaryForNextTurn];
    appendPluginRecord(stateSession, PLUGIN_RECORD_TYPES.localAction, {
      actionId: request.actionId,
      summaryForNextTurn: request.summaryForNextTurn,
      worldState: nextWorldState,
      a2uiSurfaces: current.a2uiSurfaces,
      pendingSummaries: nextPendingSummaries,
    });

    const publicWorldState = projectPublicStateView(nextWorldState, contract);
    return {
      ok: true,
      publicWorldState,
      reconciledNotes: [...reconciledNotes],
      pendingSummaries: nextPendingSummaries,
    };
  }

  private async forkAndDispatchTurn(
    sessionId: SessionId,
    turn: number,
    editedPrompt: string | undefined,
    signal: AbortSignal,
  ): Promise<VirtualismRpcResponse<'branches/swipeTurn'>> {
    signal.throwIfAborted();

    // Runtime safety barrier: gracefully cancel active run before forking.
    const activeAgent = this.deps.agents.get(sessionId);
    if (activeAgent !== undefined && activeAgent.status !== 'idle') {
      activeAgent.cancel({ kind: 'user' });
      await activeAgent.whenIdle();
    }
    signal.throwIfAborted();

    // Ensure any buffered live events are persisted before zero-copy SQLite segment fork.
    const liveSourceSession = this.deps.sessions.get(sessionId);
    if (liveSourceSession !== undefined) {
      await this.deps.sessions.flush(liveSourceSession);
    }
    signal.throwIfAborted();

    const observed = await this.deps.sessionQuery.observeSession(sessionId, { signal });
    let childSessionId: SessionId;
    let forkAnchorSeq: SessionSeq;
    let promptMessage: ReturnType<typeof createUserMessage> | undefined;
    let childData: Awaited<ReturnType<typeof observed.data.fork>>;
    let scenarioMode: 'dm' | 'multi-agent' | undefined;
    let sourceScenarioId: string | undefined;
    let isRoomTurnDispatch = false;
    let roomPromptText = '';
    let roomVisibility: RoomVisibility | undefined;

    try {
      signal.throwIfAborted();
      scenarioMode = findLatestScenarioMode(observed.events);
      sourceScenarioId = findLatestScenarioId(observed.events);
      const turnStartSeq = findTurnStartSeq(observed.events, turn);
      const roomTurnRecord =
        turnStartSeq === undefined ? findCanonicalRoomTurnRecord(observed.events, turn) : undefined;

      if (turnStartSeq === undefined && roomTurnRecord !== undefined) {
        if (this.multiActorRoomForkHook === undefined) {
          throw new DomainError(
            'MULTI_ACTOR_FORK_HOOK_MISSING',
            `Cannot fork multi-agent room session "${sessionId}" without @virtualism/multi-actor hook registered`,
          );
        }
        const roomAnchor = resolveRoomTurnForkAnchorSeq(observed.events, turn);
        if (roomAnchor === undefined) {
          throw new DomainError(
            'TURN_NOT_FOUND',
            `Room turn ${turn} does not exist in session "${sessionId}"`,
          );
        }
        forkAnchorSeq = roomAnchor;
        isRoomTurnDispatch = true;
        roomPromptText = editedPrompt ?? roomTurnRecord.playerMarkdown;
        roomVisibility = roomTurnRecord.playerVisibility;
      } else {
        if (turnStartSeq === undefined) {
          throw new DomainError(
            'TURN_NOT_FOUND',
            `Turn ${turn} does not exist in session "${sessionId}"`,
          );
        }
        if (turnStartSeq < 1) {
          throw new DomainError(
            'INVALID_FORK_ANCHOR',
            `Cannot fork turn ${turn} at seq ${turnStartSeq}; scenario lock must occupy seq 0`,
          );
        }
        forkAnchorSeq = resolveCanonicalForkAnchorSeq(observed.events, turnStartSeq);

        if (editedPrompt !== undefined) {
          promptMessage = createUserMessage({
            content: [{ type: 'text', text: editedPrompt }],
            source: { kind: 'user' },
          });
          roomPromptText = editedPrompt;
        } else {
          const originalUser = findTurnOriginalUserEvent(observed.events, turn);
          if (originalUser === undefined) {
            throw new DomainError(
              'TURN_PROMPT_NOT_FOUND',
              `No user prompt found for turn ${turn} in session "${sessionId}"`,
            );
          }
          promptMessage = createUserMessage({
            content: [...originalUser.data.content],
            source: { kind: 'user' },
          });
          roomPromptText = extractTextContent(originalUser.data.content, { separator: '\n' });
        }
      }

      const forkedCwd = observed.header?.cwd ?? this.resolveDefaultSessionCwd();
      await mkdir(forkedCwd, { recursive: true });
      childSessionId = mintSessionId();
      childData = await observed.data.fork(childSessionId, {
        at: forkAnchorSeq,
        meta: { parentSession: sessionId, cwd: forkedCwd },
      });
    } finally {
      observed[Symbol.dispose]();
    }

    if (signal.aborted) {
      await childData.close();
      signal.throwIfAborted();
    }

    const agentOptions = this.buildLiveAgentOptions();
    const childHandle = await this.deps.agents.createFromData(childData, {
      mode: 'create',
      ...(agentOptions !== undefined ? { agentOptions } : {}),
      setup: (agentCtx) => {
        VirtualismBranchOrchestrator.maybeInstallModelSelection(agentCtx);
      },
      signal,
    });

    const nowMs = Date.now();
    const lineageRootId = this.deps.db.withTransaction((db) => {
      const existingSource = this.getBranchNode(sessionId);
      const sourceCreatedAt = existingSource?.created_at_ms ?? Math.max(0, nowMs - 1);
      const rootId = existingSource?.lineage_root_id ?? sessionId;

      if (existingSource === undefined) {
        db.prepare(
          `INSERT INTO branch_nodes (session_id, lineage_root_id, parent_session_id, fork_turn, fork_anchor_seq, created_at_ms)
           VALUES (?, ?, NULL, 0, 0, ?)`,
        ).run(sessionId, rootId, sourceCreatedAt);
      }

      db.prepare(
        `INSERT INTO branch_nodes (session_id, lineage_root_id, parent_session_id, fork_turn, fork_anchor_seq, created_at_ms)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(childSessionId, rootId, sessionId, turn, forkAnchorSeq, nowMs);

      db.prepare(
        `INSERT OR IGNORE INTO branch_fork_anchors (lineage_root_id, fork_turn, fork_anchor_seq, session_id, created_at_ms)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(rootId, turn, forkAnchorSeq, sessionId, sourceCreatedAt);

      db.prepare(
        `INSERT OR IGNORE INTO branch_fork_anchors (lineage_root_id, fork_turn, fork_anchor_seq, session_id, created_at_ms)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(rootId, turn, forkAnchorSeq, childSessionId, nowMs);

      const parentMeta = this.getSessionCatalogMetaRow(sessionId);
      const inheritedScenarioId = parentMeta?.scenario_id ?? sourceScenarioId ?? null;
      const inheritedClusterLabel = parentMeta?.cluster_label ?? null;
      if (inheritedScenarioId !== null || inheritedClusterLabel !== null) {
        db.prepare(
          `INSERT INTO session_catalog_meta (session_id, scenario_id, cluster_label, updated_at_ms)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(session_id) DO UPDATE SET
             scenario_id = COALESCE(session_catalog_meta.scenario_id, excluded.scenario_id),
             cluster_label = COALESCE(session_catalog_meta.cluster_label, excluded.cluster_label)`,
        ).run(childSessionId, inheritedScenarioId, inheritedClusterLabel, nowMs);
      }

      return rootId;
    });

    if (isRoomTurnDispatch) {
      if (this.multiActorRoomForkHook !== undefined) {
        await this.multiActorRoomForkHook({
          sourceRoomSessionId: sessionId,
          forkedRoomSession: childHandle.agent.session,
          forkTurn: turn,
          prompt: roomPromptText,
          ...(roomVisibility !== undefined ? { visibility: roomVisibility } : {}),
          isRoomTurnDispatch: true,
          signal,
        });
      }
    } else {
      if (scenarioMode === 'multi-agent' && this.multiActorRoomForkHook !== undefined) {
        await this.multiActorRoomForkHook({
          sourceRoomSessionId: sessionId,
          forkedRoomSession: childHandle.agent.session,
          forkTurn: turn,
          prompt: roomPromptText,
          isRoomTurnDispatch: false,
          signal,
        });
      }
      if (promptMessage !== undefined) {
        childHandle.agent.followup(promptMessage);
      }
    }

    return {
      sessionId: childSessionId,
      parentSessionId: sessionId,
      lineageRootId,
      forkTurn: turn,
      forkAnchorSeq,
    };
  }

  async swipeTurn(
    request: VirtualismRpcRequest<'branches/swipeTurn'>,
    signal: AbortSignal,
  ): Promise<VirtualismRpcResponse<'branches/swipeTurn'>> {
    return this.forkAndDispatchTurn(request.sessionId, request.turn, undefined, signal);
  }

  async editAndForkTurn(
    request: VirtualismRpcRequest<'branches/editAndForkTurn'>,
    signal: AbortSignal,
  ): Promise<VirtualismRpcResponse<'branches/editAndForkTurn'>> {
    return this.forkAndDispatchTurn(request.sessionId, request.turn, request.editedPrompt, signal);
  }

  async listSiblings(
    request: VirtualismRpcRequest<'branches/listSiblings'>,
    signal: AbortSignal,
  ): Promise<VirtualismRpcResponse<'branches/listSiblings'>> {
    signal.throwIfAborted();

    const node = this.getBranchNode(request.sessionId);
    const lineageRootId = node?.lineage_root_id ?? request.sessionId;

    let forkAnchorSeq: SessionSeq | undefined;
    if (node !== undefined && node.fork_turn === request.turn) {
      forkAnchorSeq = node.fork_anchor_seq;
    }

    if (forkAnchorSeq === undefined) {
      const anchorRaw = this.deps.db.db
        .prepare(
          `SELECT fork_anchor_seq
           FROM branch_fork_anchors
           WHERE lineage_root_id = ? AND fork_turn = ? AND session_id = ?
           LIMIT 1`,
        )
        .get(lineageRootId, request.turn, request.sessionId);
      if (anchorRaw !== undefined) {
        forkAnchorSeq = anchorSeqOnlyRowSchema.parse(anchorRaw).fork_anchor_seq;
      }
    }

    if (forkAnchorSeq === undefined) {
      const observed = await this.deps.sessionQuery.observeSession(request.sessionId, { signal });
      try {
        const turnStartSeq = findTurnStartSeq(observed.events, request.turn);
        if (turnStartSeq !== undefined && turnStartSeq >= 1) {
          forkAnchorSeq = resolveCanonicalForkAnchorSeq(observed.events, turnStartSeq);
        } else {
          forkAnchorSeq = resolveRoomTurnForkAnchorSeq(observed.events, request.turn);
        }
      } finally {
        observed[Symbol.dispose]();
      }
    }

    if (forkAnchorSeq === undefined) {
      return {
        lineageRootId,
        turn: request.turn,
        activeIndex: -1,
        siblings: [],
      };
    }

    const rawRows = this.deps.db.db
      .prepare(
        `SELECT
           a.session_id,
           n.parent_session_id,
           a.fork_turn,
           a.fork_anchor_seq,
           a.created_at_ms
         FROM branch_fork_anchors a
         LEFT JOIN branch_nodes n ON n.session_id = a.session_id
         WHERE a.lineage_root_id = ? AND a.fork_turn = ? AND a.fork_anchor_seq = ?
         ORDER BY a.created_at_ms ASC, a.session_id ASC`,
      )
      .all(lineageRootId, request.turn, forkAnchorSeq);

    const siblings: BranchSiblingInfo[] = rawRows.map((raw) => {
      const row = branchAnchorRowSchema.parse(raw);
      return {
        sessionId: row.session_id,
        parentSessionId: row.parent_session_id,
        forkTurn: row.fork_turn,
        forkAnchorSeq: row.fork_anchor_seq,
        createdAtMs: row.created_at_ms,
      };
    });

    if (siblings.length === 0) {
      const selfSibling: BranchSiblingInfo = {
        sessionId: request.sessionId,
        parentSessionId: node?.parent_session_id ?? null,
        forkTurn: request.turn,
        forkAnchorSeq,
        createdAtMs: node?.created_at_ms ?? 0,
      };
      return {
        lineageRootId,
        turn: request.turn,
        activeIndex: 0,
        siblings: [selfSibling],
      };
    }

    // Walk up the lineage chain from `request.sessionId` so descendants forked at a later
    // turn still highlight their corresponding ancestor branch at earlier turns.
    const indexBySessionId = new Map<SessionId, number>();
    for (let i = 0; i < siblings.length; i += 1) {
      const sib = siblings[i];
      if (sib !== undefined) {
        indexBySessionId.set(sib.sessionId, i);
      }
    }

    let activeIndex = -1;
    let cursorId: SessionId | null = request.sessionId;
    const visited = new Set<SessionId>();
    while (cursorId !== null && !visited.has(cursorId)) {
      visited.add(cursorId);
      const found = indexBySessionId.get(cursorId);
      if (found !== undefined) {
        activeIndex = found;
        break;
      }
      const cursorNode = this.getBranchNode(cursorId);
      cursorId = cursorNode?.parent_session_id ?? null;
    }

    return {
      lineageRootId,
      turn: request.turn,
      activeIndex,
      siblings,
    };
  }

  async diagnosticsTurnCache(
    request: VirtualismRpcRequest<'diagnostics/turnCache'>,
    signal: AbortSignal,
  ): Promise<VirtualismRpcResponse<'diagnostics/turnCache'>> {
    signal.throwIfAborted();

    let supplement: ObservedDiagnosticsSupplement = {
      inheritedCount: 0,
      loreTicksByTurn: new Map(),
      compactionSeqs: [],
      fallbackCalls: [],
    };

    try {
      const observed = await this.deps.sessionQuery.observeSession(request.sessionId, { signal });
      try {
        supplement = collectDiagnosticsSupplement(observed.events, observed.inheritedEventCount);
      } finally {
        observed[Symbol.dispose]();
      }
    } catch (err: unknown) {
      if (signal.aborted) {
        throw err;
      }
      // If session is absent from live/query store, still attempt read-only SQLite lookup below.
    }

    signal.throwIfAborted();

    let inheritedCount = supplement.inheritedCount;
    let calls: readonly LlmCallRow[] = supplement.fallbackCalls;
    const compactionSeqSet = new Set<number>(supplement.compactionSeqs);

    const sqlitePath = this.resolveSessionsSqlitePath();
    if (existsSync(sqlitePath)) {
      const sqlite = new DatabaseSync(sqlitePath, { readOnly: true });
      try {
        const summaryRaw = sqlite
          .prepare('SELECT inherited_count FROM session_summary WHERE session_id = ?')
          .get(request.sessionId);

        if (summaryRaw !== undefined) {
          inheritedCount = sessionSummaryRowSchema.parse(summaryRaw).inherited_count;

          const callRowsRaw = sqlite
            .prepare(
              `SELECT
                 seq,
                 turn,
                 step,
                 provider,
                 model,
                 COALESCE(input_tokens, 0) AS input_tokens,
                 COALESCE(cache_read_tokens, 0) AS cache_read_tokens,
                 COALESCE(cache_write_tokens, 0) AS cache_write_tokens,
                 COALESCE(output_tokens, 0) AS output_tokens,
                 COALESCE(reasoning_tokens, 0) AS reasoning_tokens
               FROM session_llm_calls
               WHERE session_id = ? AND turn IS NOT NULL AND step IS NOT NULL
               ORDER BY seq ASC`,
            )
            .all(request.sessionId);

          calls = callRowsRaw.map((raw) => llmCallRowSchema.parse(raw));

          // Read optional session_compactions view if present in this database.
          const hasCompactionsView = sqlite
            .prepare(
              "SELECT 1 AS ok FROM sqlite_master WHERE type IN ('view', 'table') AND name = 'session_compactions'",
            )
            .get();
          if (hasCompactionsView !== undefined) {
            const compRowsRaw = sqlite
              .prepare('SELECT seq FROM session_compactions WHERE session_id = ? ORDER BY seq ASC')
              .all(request.sessionId);
            for (const raw of compRowsRaw) {
              compactionSeqSet.add(compactionSeqRowSchema.parse(raw).seq);
            }
          }
        }
      } finally {
        sqlite.close();
      }
    }

    const diagnostics = computeTurnCacheDiagnostics(
      calls,
      inheritedCount,
      [...compactionSeqSet].sort((a, b) => a - b),
      supplement.loreTicksByTurn,
    );

    return {
      sessionId: request.sessionId,
      diagnostics: [...diagnostics],
    };
  }

  async listSessionCatalogMeta(
    request: VirtualismRpcRequest<'sessions/listCatalogMeta'>,
    signal: AbortSignal,
  ): Promise<VirtualismRpcResponse<'sessions/listCatalogMeta'>> {
    signal.throwIfAborted();

    if (request.sessionIds === undefined) {
      const rawRows = this.deps.db.db
        .prepare(
          `SELECT session_id, pinned, bookmarked, archived, deleted, custom_title, cluster_label, scenario_id, updated_at_ms
           FROM session_catalog_meta
           ORDER BY updated_at_ms DESC, session_id ASC`,
        )
        .all();
      return {
        items: rawRows.map((raw) =>
          mapSessionCatalogMetaRow(sessionCatalogMetaRowSchema.parse(raw)),
        ),
      };
    }

    const uniqueIds = [...new Set(request.sessionIds)];
    if (uniqueIds.length === 0) {
      return { items: [] };
    }

    const placeholders = uniqueIds.map(() => '?').join(', ');
    const querySql = `SELECT session_id, pinned, bookmarked, archived, deleted, custom_title, cluster_label, scenario_id, updated_at_ms
       FROM session_catalog_meta
       WHERE session_id IN (${placeholders})
       ORDER BY updated_at_ms DESC, session_id ASC`;

    const existingRows = this.deps.db.db
      .prepare(querySql)
      .all(...uniqueIds)
      .map((raw) => sessionCatalogMetaRowSchema.parse(raw));
    const existingById = new Map<SessionId, SessionCatalogMetaRow>();
    for (const row of existingRows) {
      existingById.set(row.session_id, row);
    }

    let needsRequery = false;
    for (const sessionId of uniqueIds) {
      signal.throwIfAborted();
      const existing = existingById.get(sessionId);
      if (existing !== undefined && (existing.scenario_id !== null || existing.deleted !== 0)) {
        continue;
      }

      const liveSession = this.deps.sessions.get(sessionId);
      let discoveredScenarioId: string | undefined =
        liveSession !== undefined
          ? this.deps.prompts.scenarioStateOf(liveSession)?.scenarioId
          : undefined;

      if (discoveredScenarioId === undefined) {
        needsRequery = true;
        try {
          const observed = await this.deps.sessionQuery.observeSession(sessionId, { signal });
          try {
            discoveredScenarioId = findLatestScenarioId(observed.events);
          } finally {
            observed[Symbol.dispose]();
          }
        } catch (err: unknown) {
          if (signal.aborted) {
            throw err;
          }
          // Missing or external sessions must never fail catalog metadata listing.
        }
      }

      if (discoveredScenarioId !== undefined) {
        const nowMs = Date.now();
        this.deps.db.withTransaction((db) => {
          db.prepare(
            `INSERT INTO session_catalog_meta (session_id, scenario_id, updated_at_ms)
             VALUES (?, ?, ?)
             ON CONFLICT(session_id) DO UPDATE SET
               scenario_id = COALESCE(session_catalog_meta.scenario_id, excluded.scenario_id)`,
          ).run(sessionId, discoveredScenarioId, nowMs);
        });
        needsRequery = true;
      }
    }

    signal.throwIfAborted();
    const finalRows = needsRequery
      ? this.deps.db.db
          .prepare(querySql)
          .all(...uniqueIds)
          .map((raw) => sessionCatalogMetaRowSchema.parse(raw))
      : existingRows;

    return {
      items: finalRows.map((row) => mapSessionCatalogMetaRow(row)),
    };
  }

  async updateSessionCatalogMeta(
    request: VirtualismRpcRequest<'sessions/updateCatalogMeta'>,
    signal: AbortSignal,
  ): Promise<VirtualismRpcResponse<'sessions/updateCatalogMeta'>> {
    signal.throwIfAborted();

    const nowMs = Date.now();
    const liveSession = this.deps.sessions.get(request.sessionId);
    const liveScenarioId =
      liveSession !== undefined
        ? this.deps.prompts.scenarioStateOf(liveSession)?.scenarioId
        : undefined;

    const updatedRow = this.deps.db.withTransaction((db) => {
      const existing = this.getSessionCatalogMetaRow(request.sessionId);
      const nextPinned =
        request.pinned !== undefined ? (request.pinned ? 1 : 0) : (existing?.pinned ?? 0);
      const nextBookmarked =
        request.bookmarked !== undefined
          ? request.bookmarked
            ? 1
            : 0
          : (existing?.bookmarked ?? 0);
      const nextArchived =
        request.archived !== undefined ? (request.archived ? 1 : 0) : (existing?.archived ?? 0);
      const nextDeleted = existing?.deleted ?? 0;

      const nextCustomTitle =
        request.customTitle === undefined
          ? (existing?.custom_title ?? null)
          : request.customTitle === null || request.customTitle.trim().length === 0
            ? null
            : request.customTitle.trim();

      const nextClusterLabel =
        request.clusterLabel === undefined
          ? (existing?.cluster_label ?? null)
          : request.clusterLabel === null || request.clusterLabel.trim().length === 0
            ? null
            : request.clusterLabel.trim();

      const nextScenarioId = existing?.scenario_id ?? liveScenarioId ?? null;

      db.prepare(
        `INSERT INTO session_catalog_meta (
           session_id,
           pinned,
           bookmarked,
           archived,
           deleted,
           custom_title,
           cluster_label,
           scenario_id,
           updated_at_ms
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id) DO UPDATE SET
           pinned = excluded.pinned,
           bookmarked = excluded.bookmarked,
           archived = excluded.archived,
           custom_title = excluded.custom_title,
           cluster_label = excluded.cluster_label,
           scenario_id = COALESCE(session_catalog_meta.scenario_id, excluded.scenario_id),
           updated_at_ms = excluded.updated_at_ms`,
      ).run(
        request.sessionId,
        nextPinned,
        nextBookmarked,
        nextArchived,
        nextDeleted,
        nextCustomTitle,
        nextClusterLabel,
        nextScenarioId,
        nowMs,
      );

      const persisted = this.getSessionCatalogMetaRow(request.sessionId);
      if (persisted === undefined) {
        throw new DomainError(
          'SESSION_CATALOG_WRITE_FAILED',
          `Failed to persist catalog metadata for session "${request.sessionId}"`,
        );
      }
      return persisted;
    });

    return {
      meta: mapSessionCatalogMetaRow(updatedRow),
    };
  }

  async deleteSessions(
    request: VirtualismRpcRequest<'sessions/delete'>,
    signal: AbortSignal,
  ): Promise<VirtualismRpcResponse<'sessions/delete'>> {
    signal.throwIfAborted();

    const uniqueIds = [...new Set(request.sessionIds)];
    for (const sessionId of uniqueIds) {
      signal.throwIfAborted();
      const activeAgent = this.deps.agents.get(sessionId);
      if (activeAgent !== undefined && activeAgent.status !== 'idle') {
        activeAgent.cancel({ kind: 'user' });
        await activeAgent.whenIdle();
      }
    }

    signal.throwIfAborted();
    const nowMs = Date.now();
    this.deps.db.withTransaction((db) => {
      const markDeletedStmt = db.prepare(
        `INSERT INTO session_catalog_meta (session_id, deleted, updated_at_ms)
         VALUES (?, 1, ?)
         ON CONFLICT(session_id) DO UPDATE SET
           deleted = 1,
           updated_at_ms = excluded.updated_at_ms`,
      );
      const deleteAnchorsStmt = db.prepare('DELETE FROM branch_fork_anchors WHERE session_id = ?');
      const deleteNodesStmt = db.prepare('DELETE FROM branch_nodes WHERE session_id = ?');

      for (const sessionId of uniqueIds) {
        markDeletedStmt.run(sessionId, nowMs);
        deleteAnchorsStmt.run(sessionId);
        deleteNodesStmt.run(sessionId);
      }
    });

    return {
      deletedIds: uniqueIds,
    };
  }
}
