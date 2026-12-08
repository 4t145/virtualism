import { z } from 'zod';
import type { A2UISurfaceSnapshot } from './a2ui.ts';
import {
  casSha256Schema,
  characterIdSchema,
  jsonObjectSchema,
  layerIdSchema,
  overlayIdSchema,
  scenarioIdSchema,
  sessionIdSchema,
  sessionSeqSchema,
} from './ids/schemas.ts';
import type {
  CasSha256,
  CharacterId,
  JsonObject,
  LayerId,
  OverlayId,
  ScenarioId,
  SessionId,
  SessionSeq,
  WorldId,
} from './ids.ts';
import {
  foldedLayerCompositionSchema,
  promptLayerDefSchema,
  resolvedLayerTriggerSchema,
} from './layer/schemas.ts';
import type { PromptLayerDef, ResolvedLayerTrigger, VirtualismCoreToolName } from './layer.ts';
import {
  characterDefSchema,
  overlayPatchDefSchema,
  scenarioDefSchema,
  worldDefSchema,
} from './manifest/schemas.ts';
import type {
  CharacterDef,
  OverlayPatchDef,
  ScenarioDef,
  StateContractDef,
  WorldDef,
} from './manifest.ts';
import type { NarrativeSegment } from './narrative-xml.ts';

export const VIRTUALISM_RPC_CHANNEL = '/virtualism' as const;
export const VIRTUALISM_FETCH_CAS_PATH = '/api/virtualism/cas' as const;
export const VIRTUALISM_FETCH_UPLOAD_PATH = '/api/virtualism/bundles/upload' as const;

export const PLUGIN_RECORD_TYPES = {
  scenarioLock: 'plugin:virtualism/scenario-lock',
  loreTick: 'plugin:virtualism/lore-tick',
  turnEffects: 'plugin:virtualism/turn-effects',
  localAction: 'plugin:virtualism/local-action',
  roomTurn: 'plugin:virtualism/room-turn',
} as const;

export interface ScenarioLockPayload {
  readonly schemaVersion: 1;
  readonly scenarioId: ScenarioId;
  readonly compiledTier0: string;
  readonly worldSnapshot?: WorldDef;
  readonly characterSnapshots: Readonly<Record<CharacterId, CharacterDef>>;
  readonly mergedStateContract?: StateContractDef;
  readonly initialWorldState: JsonObject;
  /**
   * V4 forbids bare `assistant/message` before `turn/start { turn: 1 }`.
   * Opening greetings are locked here (and in Tier 0 `<opening_scene>`) and rendered as Turn 0.
   */
  readonly selectedOpening?: {
    readonly id: string;
    readonly title: string;
    readonly segments: readonly NarrativeSegment[];
  };
  /** Phase 4 multi-agent child sessions link to their parent room session for shared public state. */
  readonly roomParentSessionId?: SessionId;
  /** True when generative A2UI surfaces (`<a2ui_catalog>` and `commit_turn_effects.a2ui`) are enabled for this scenario. */
  readonly enableGenerativeA2UI?: boolean;
  /** Phase 5 linearized bottom-to-top Layer Stack order locked at session creation. */
  readonly layerOrder?: readonly LayerId[];
  /** Phase 5 folded active Cordis capabilities for this session scope. */
  readonly capabilities?: Readonly<Record<string, true | JsonObject>>;
  /** Phase 5 flag indicating whether folded layers declared non-empty state tracking. */
  readonly hasStateTracking?: boolean;
  /** Phase 5 unified ephemeral triggers locked for this session. */
  readonly triggersSnapshot?: readonly ResolvedLayerTrigger[];
  /** Phase 5 core tools emerging from active capabilities and state contract (`[]` for pure companion chat). */
  readonly activeToolNames?: readonly VirtualismCoreToolName[];
  readonly mode: 'dm' | 'multi-agent';
  readonly tailPlacement: 'after-user';
}

export interface StickyEntryTimer {
  readonly remainingSticky: number;
  readonly cooldownUntilTurn: number;
}

export interface TriggerHitTelemetry {
  readonly id: string;
  readonly channel: 'lore' | 'rule';
  readonly pinned: boolean;
  readonly score: number;
  readonly matchedBy: readonly string[];
  readonly estimatedTokens: number;
}

export interface TriggerProbeItemResult {
  readonly id: string;
  readonly channel: 'lore' | 'rule';
  readonly guardPassed: boolean;
  readonly inCooldown: boolean;
  readonly pinned: boolean;
  readonly score: number;
  readonly matchedBy: readonly string[];
  readonly estimatedTokens: number;
  readonly selected: boolean;
  readonly droppedByBudget: boolean;
  readonly contentPreview: string;
}

export interface LoreTickPayload {
  readonly turn: number;
  readonly activeLoreIds: readonly string[];
  readonly activeRuleIds: readonly string[];
  readonly stickyTimers: Readonly<Record<string, StickyEntryTimer>>;
  readonly triggerHits?: readonly TriggerHitTelemetry[];
  readonly budgetUsedTokens?: number;
  readonly budgetLimitTokens?: number;
  readonly droppedByBudgetIds?: readonly string[];
}

export interface TurnEffectsPayload {
  readonly turn: number;
  readonly step: number;
  readonly callId?: string;
  readonly deltaApplied?: JsonObject;
  readonly reconciledNotes?: readonly string[];
  /** Full authoritative world state snapshot (public + secret) for O(1) projection restore. */
  readonly worldState: JsonObject;
  /** Full snapshot of active A2UI surfaces. */
  readonly a2uiSurfaces: Readonly<Record<string, A2UISurfaceSnapshot>>;
  /** Pending local UI interaction summaries remaining after this commit. */
  readonly pendingSummaries: readonly string[];
}

export interface LocalActionPayload {
  readonly actionId: string;
  readonly summaryForNextTurn: string;
  readonly worldState: JsonObject;
  readonly a2uiSurfaces: Readonly<Record<string, A2UISurfaceSnapshot>>;
  readonly pendingSummaries: readonly string[];
}

export type RoomVisibility = 'public' | { readonly whisperTo: CharacterId };

export interface RoomTranscriptEntry {
  readonly roomSeq: number;
  readonly roomTurn: number;
  readonly speakerKind: 'player' | 'actor' | 'narrator';
  readonly speakerId: string;
  readonly markdown: string;
  readonly visibility: RoomVisibility;
}

export interface RoomTurnPayload {
  readonly roomTurn: number;
  readonly entriesAdded: readonly RoomTranscriptEntry[];
  readonly actorChildSessions: Readonly<Record<CharacterId, SessionId>>;
  readonly lastDeliveredRoomSeq: Readonly<Record<CharacterId, number>>;
  /** Latest child session event seq per actor for atomic multi-actor branch forking. */
  readonly actorCheckpointSeqs: Readonly<Record<CharacterId, SessionSeq>>;
}

export type CacheMissAttribution =
  | 'cold-start'
  | 'branch-fork'
  | 'compaction-rebaseline'
  | 'normal-incremental';

export interface TurnCacheDiagnostic {
  readonly turn: number;
  readonly step: number;
  readonly provider: string;
  readonly model: string;
  readonly inputTokens: number;
  /** SQLite NULL cache counters are coalesced to 0 at the host query boundary. */
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly outputTokens: number;
  readonly reasoningTokens: number;
  readonly missAttribution: CacheMissAttribution;
  readonly activatedLoreIds: readonly string[];
  readonly activatedRuleIds: readonly string[];
  readonly triggerHits?: readonly TriggerHitTelemetry[];
  readonly budgetUsedTokens?: number;
  readonly budgetLimitTokens?: number;
  readonly droppedByBudgetIds?: readonly string[];
}

export interface PendingCodeTrustSummary {
  readonly stagingId: string;
  readonly packageName: string;
  readonly version: string;
  readonly codeEntries: readonly string[];
  readonly externalCodeDeps: readonly string[];
  readonly createdAtMs: number;
}

export interface BranchSiblingInfo {
  readonly sessionId: SessionId;
  readonly parentSessionId: SessionId | null;
  readonly forkTurn: number;
  readonly forkAnchorSeq: SessionSeq;
  readonly createdAtMs: number;
}

// ---------------------------------------------------------------------------
// Narrow Structural Host Service Faces (Decouples Wave 2+ Parallel Packages)
// ---------------------------------------------------------------------------

export type SqliteParamValue = null | number | bigint | string | Uint8Array;

export interface SqliteRunResult {
  readonly changes: number | bigint;
  readonly lastInsertRowid: number | bigint;
}

export interface SqliteStatementFace {
  run(...params: SqliteParamValue[]): SqliteRunResult;
  run(
    namedParameters: Record<string, SqliteParamValue>,
    ...params: SqliteParamValue[]
  ): SqliteRunResult;
  get(...params: SqliteParamValue[]): Record<string, unknown> | undefined;
  get(
    namedParameters: Record<string, SqliteParamValue>,
    ...params: SqliteParamValue[]
  ): Record<string, unknown> | undefined;
  all(...params: SqliteParamValue[]): Record<string, unknown>[];
  all(
    namedParameters: Record<string, SqliteParamValue>,
    ...params: SqliteParamValue[]
  ): Record<string, unknown>[];
}

export interface SqliteDatabaseFace {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatementFace;
}

export interface VirtualismDbServiceFace {
  readonly dbPath: string;
  readonly db: SqliteDatabaseFace;
  /** Runs an idempotent versioned DDL migration tracked in `schema_migrations`. */
  migrate(moduleId: string, version: number, sql: string): void;
  /** Executes `fn` synchronously inside an immediate SQLite transaction. */
  withTransaction<T>(fn: (db: SqliteDatabaseFace) => T): T;
}

export type VirtualismRpcHandler<Req, Res> = (
  request: Req,
  signal: AbortSignal,
) => Promise<Res> | Res;

export interface VirtualismRpcRegistryFace {
  /** Registers an endpoint on `/virtualism` and returns a reversible disposer. */
  register<Req, Res>(
    endpoint: string,
    reqSchema: z.ZodType<Req>,
    resSchema: z.ZodType<Res>,
    handler: VirtualismRpcHandler<Req, Res>,
  ): () => void;
  dispatch(endpoint: string, payload: unknown, signal: AbortSignal): Promise<unknown>;
  listEndpoints(): readonly string[];
}

export interface AssetCatalogSnapshot {
  readonly layers?: readonly PromptLayerDef[];
  readonly worlds: readonly WorldDef[];
  readonly characters: readonly CharacterDef[];
  readonly scenarios: readonly ScenarioDef[];
  readonly overlays: readonly OverlayPatchDef[];
  readonly pendingCodeTrust: readonly PendingCodeTrustSummary[];
}

export interface ExportBundleRequest {
  readonly format: 'vtavern' | 'polyglot-poster';
  readonly targetKind: 'layer' | 'world' | 'character' | 'scenario';
  readonly targetId: string;
  readonly coverPngBase64?: string;
  readonly sourceUrl?: string;
}

export interface ExportBundleResponse {
  readonly fileName: string;
  readonly mimeType: string;
  readonly bytesBase64: string;
  readonly sha256: CasSha256;
}

export interface VirtualismAssetsServiceFace {
  listAssets(): AssetCatalogSnapshot;
  getLayer?(id: LayerId): PromptLayerDef | undefined;
  listLayers?(): readonly PromptLayerDef[];
  saveLayer?(layer: Readonly<PromptLayerDef>): PromptLayerDef;
  deleteLayer?(id: LayerId): boolean;
  getWorld(id: WorldId): WorldDef | undefined;
  getCharacter(id: CharacterId): CharacterDef | undefined;
  getScenario(id: ScenarioId): ScenarioDef | undefined;
  getOverlay(id: OverlayId): OverlayPatchDef | undefined;
  listOverlays(): readonly OverlayPatchDef[];
  saveOverlay(overlay: Readonly<OverlayPatchDef>): OverlayPatchDef;
  deleteOverlay(id: OverlayId): boolean;
  readCasAsset(
    sha256: CasSha256,
  ): Promise<{ readonly bytes: Uint8Array; readonly mimeType: string } | undefined>;
  approveCodeTrust(
    stagingId: string,
    approved: boolean,
    signal: AbortSignal,
  ): Promise<{
    readonly stagingId: string;
    readonly status: 'installed' | 'rejected';
    readonly packageName?: string;
  }>;
  exportBundle(
    request: Readonly<ExportBundleRequest>,
    signal: AbortSignal,
  ): Promise<ExportBundleResponse>;
}

// ---------------------------------------------------------------------------
// Complete `/virtualism` RPC Zod Schema Registry
// ---------------------------------------------------------------------------

const pendingCodeTrustSummarySchema: z.ZodType<PendingCodeTrustSummary> = z.object({
  stagingId: z.string().min(1),
  packageName: z.string().min(1),
  version: z.string().min(1),
  codeEntries: z.array(z.string()),
  externalCodeDeps: z.array(z.string()),
  createdAtMs: z.number().int().nonnegative(),
});

const roomVisibilitySchema: z.ZodType<RoomVisibility> = z.union([
  z.literal('public'),
  z.object({ whisperTo: characterIdSchema }),
]);

const roomTranscriptEntrySchema: z.ZodType<RoomTranscriptEntry> = z.object({
  roomSeq: z.number().int().nonnegative(),
  roomTurn: z.number().int().nonnegative(),
  speakerKind: z.enum(['player', 'actor', 'narrator']),
  speakerId: z.string().min(1),
  markdown: z.string(),
  visibility: roomVisibilitySchema,
});

const cacheMissAttributionSchema: z.ZodType<CacheMissAttribution> = z.enum([
  'cold-start',
  'branch-fork',
  'compaction-rebaseline',
  'normal-incremental',
]);

export const triggerHitTelemetrySchema: z.ZodType<TriggerHitTelemetry> = z.object({
  id: z.string().min(1),
  channel: z.enum(['lore', 'rule']),
  pinned: z.boolean(),
  score: z.number().finite(),
  matchedBy: z.array(z.string()),
  estimatedTokens: z.number().int().nonnegative(),
});

export const triggerProbeItemResultSchema: z.ZodType<TriggerProbeItemResult> = z.object({
  id: z.string().min(1),
  channel: z.enum(['lore', 'rule']),
  guardPassed: z.boolean(),
  inCooldown: z.boolean(),
  pinned: z.boolean(),
  score: z.number().finite(),
  matchedBy: z.array(z.string()),
  estimatedTokens: z.number().int().nonnegative(),
  selected: z.boolean(),
  droppedByBudget: z.boolean(),
  contentPreview: z.string(),
});

export const turnCacheDiagnosticSchema: z.ZodType<TurnCacheDiagnostic> = z
  .object({
    turn: z.number().int().nonnegative(),
    step: z.number().int().nonnegative(),
    provider: z.string(),
    model: z.string(),
    inputTokens: z.number().int().nonnegative(),
    cacheReadTokens: z.number().int().nonnegative(),
    cacheWriteTokens: z.number().int().nonnegative(),
    outputTokens: z.number().int().nonnegative(),
    reasoningTokens: z.number().int().nonnegative(),
    missAttribution: cacheMissAttributionSchema,
    activatedLoreIds: z.array(z.string()),
    activatedRuleIds: z.array(z.string()),
    triggerHits: z.array(triggerHitTelemetrySchema).optional(),
    budgetUsedTokens: z.number().int().nonnegative().optional(),
    budgetLimitTokens: z.number().int().nonnegative().optional(),
    droppedByBudgetIds: z.array(z.string()).optional(),
  })
  .transform(
    (raw): TurnCacheDiagnostic => ({
      turn: raw.turn,
      step: raw.step,
      provider: raw.provider,
      model: raw.model,
      inputTokens: raw.inputTokens,
      cacheReadTokens: raw.cacheReadTokens,
      cacheWriteTokens: raw.cacheWriteTokens,
      outputTokens: raw.outputTokens,
      reasoningTokens: raw.reasoningTokens,
      missAttribution: raw.missAttribution,
      activatedLoreIds: raw.activatedLoreIds,
      activatedRuleIds: raw.activatedRuleIds,
      ...(raw.triggerHits !== undefined ? { triggerHits: raw.triggerHits } : {}),
      ...(raw.budgetUsedTokens !== undefined ? { budgetUsedTokens: raw.budgetUsedTokens } : {}),
      ...(raw.budgetLimitTokens !== undefined ? { budgetLimitTokens: raw.budgetLimitTokens } : {}),
      ...(raw.droppedByBudgetIds !== undefined
        ? { droppedByBudgetIds: raw.droppedByBudgetIds }
        : {}),
    }),
  );

const branchSiblingInfoSchema: z.ZodType<BranchSiblingInfo> = z.object({
  sessionId: sessionIdSchema,
  parentSessionId: sessionIdSchema.nullable(),
  forkTurn: z.number().int().nonnegative(),
  forkAnchorSeq: sessionSeqSchema,
  createdAtMs: z.number().int().nonnegative(),
});

const branchForkResponseSchema = z.object({
  sessionId: sessionIdSchema,
  parentSessionId: sessionIdSchema,
  lineageRootId: sessionIdSchema,
  forkTurn: z.number().int().positive(),
  forkAnchorSeq: sessionSeqSchema,
});

const emptyRequestSchema = z.object({}).default({});

export const VIRTUALISM_RPC_SCHEMAS = {
  'assets/list': {
    request: emptyRequestSchema,
    response: z
      .object({
        layers: z.array(promptLayerDefSchema).optional(),
        worlds: z.array(worldDefSchema),
        characters: z.array(characterDefSchema),
        scenarios: z.array(scenarioDefSchema),
        overlays: z.array(overlayPatchDefSchema),
        pendingCodeTrust: z.array(pendingCodeTrustSummarySchema),
      })
      .transform(
        (raw): AssetCatalogSnapshot => ({
          ...(raw.layers !== undefined ? { layers: raw.layers } : {}),
          worlds: raw.worlds,
          characters: raw.characters,
          scenarios: raw.scenarios,
          overlays: raw.overlays,
          pendingCodeTrust: raw.pendingCodeTrust,
        }),
      ),
  },
  'assets/approveCodeTrust': {
    request: z.object({
      stagingId: z.string().min(1),
      approved: z.boolean(),
    }),
    response: z
      .object({
        stagingId: z.string().min(1),
        status: z.enum(['installed', 'rejected']),
        packageName: z.string().min(1).optional(),
      })
      .transform((raw) => ({
        stagingId: raw.stagingId,
        status: raw.status,
        ...(raw.packageName !== undefined ? { packageName: raw.packageName } : {}),
      })),
  },
  'assets/exportBundle': {
    request: z
      .object({
        format: z.enum(['vtavern', 'polyglot-poster']),
        targetKind: z.enum(['layer', 'world', 'character', 'scenario']),
        targetId: z.string().min(1),
        coverPngBase64: z.string().min(1).optional(),
        sourceUrl: z.string().url().optional(),
      })
      .transform(
        (raw): ExportBundleRequest => ({
          format: raw.format,
          targetKind: raw.targetKind,
          targetId: raw.targetId,
          ...(raw.coverPngBase64 !== undefined ? { coverPngBase64: raw.coverPngBase64 } : {}),
          ...(raw.sourceUrl !== undefined ? { sourceUrl: raw.sourceUrl } : {}),
        }),
      ),
    response: z.object({
      fileName: z.string().min(1),
      mimeType: z.string().min(1),
      bytesBase64: z.string(),
      sha256: casSha256Schema,
    }),
  },
  'overlays/list': {
    request: emptyRequestSchema,
    response: z.object({
      overlays: z.array(overlayPatchDefSchema),
    }),
  },
  'overlays/save': {
    request: z.object({
      overlay: overlayPatchDefSchema,
    }),
    response: z.object({
      overlay: overlayPatchDefSchema,
    }),
  },
  'overlays/delete': {
    request: z.object({
      overlayId: overlayIdSchema,
    }),
    response: z.object({
      deleted: z.boolean(),
      overlayId: overlayIdSchema,
    }),
  },
  'layers/list': {
    request: emptyRequestSchema,
    response: z.object({
      layers: z.array(promptLayerDefSchema),
    }),
  },
  'layers/save': {
    request: z.object({
      layer: promptLayerDefSchema,
    }),
    response: z.object({
      layer: promptLayerDefSchema,
    }),
  },
  'layers/delete': {
    request: z.object({
      layerId: layerIdSchema,
    }),
    response: z.object({
      deleted: z.boolean(),
      layerId: layerIdSchema,
    }),
  },
  'layers/previewStack': {
    request: z
      .object({
        entryLayerIds: z.array(layerIdSchema),
        draftTopLayer: promptLayerDefSchema.optional(),
      })
      .transform((raw) => ({
        entryLayerIds: raw.entryLayerIds,
        ...(raw.draftTopLayer !== undefined ? { draftTopLayer: raw.draftTopLayer } : {}),
      })),
    response: z.object({
      linearizedLayers: z.array(promptLayerDefSchema),
      folded: foldedLayerCompositionSchema,
      compiledTier0: z.string(),
      estimatedPrefixTokens: z.number().int().nonnegative(),
    }),
  },
  'triggers/probe': {
    request: z
      .object({
        entryLayerIds: z.array(layerIdSchema).optional(),
        triggers: z.array(resolvedLayerTriggerSchema).optional(),
        queryText: z.string(),
        worldState: jsonObjectSchema.optional(),
        turn: z.number().int().positive().optional(),
        maxTriggerTokens: z.number().int().positive().optional(),
      })
      .transform((raw) => ({
        ...(raw.entryLayerIds !== undefined ? { entryLayerIds: raw.entryLayerIds } : {}),
        ...(raw.triggers !== undefined ? { triggers: raw.triggers } : {}),
        queryText: raw.queryText,
        ...(raw.worldState !== undefined ? { worldState: raw.worldState } : {}),
        ...(raw.turn !== undefined ? { turn: raw.turn } : {}),
        ...(raw.maxTriggerTokens !== undefined ? { maxTriggerTokens: raw.maxTriggerTokens } : {}),
      })),
    response: z.object({
      activeScorerIds: z.array(z.string()),
      budgetUsedTokens: z.number().int().nonnegative(),
      budgetLimitTokens: z.number().int().positive(),
      items: z.array(triggerProbeItemResultSchema),
    }),
  },
  'sessions/createFromLayers': {
    request: z
      .object({
        entryLayerIds: z.array(layerIdSchema),
        draftTopLayer: promptLayerDefSchema.optional(),
        openingId: z.string().min(1).optional(),
      })
      .transform((raw) => ({
        entryLayerIds: raw.entryLayerIds,
        ...(raw.draftTopLayer !== undefined ? { draftTopLayer: raw.draftTopLayer } : {}),
        ...(raw.openingId !== undefined ? { openingId: raw.openingId } : {}),
      })),
    response: z.object({
      sessionId: sessionIdSchema,
      primaryLayerId: layerIdSchema,
      layerOrder: z.array(layerIdSchema),
      mode: z.enum(['dm', 'multi-agent']),
      activeToolNames: z.array(z.enum(['commit_turn_effects', 'render_a2ui', 'resolve_mechanic'])),
    }),
  },
  'sessions/createFromScenario': {
    request: z
      .object({
        scenarioId: scenarioIdSchema,
        openingId: z.string().min(1).optional(),
        overlayIds: z.array(overlayIdSchema).optional(),
      })
      .transform((raw) => ({
        scenarioId: raw.scenarioId,
        ...(raw.openingId !== undefined ? { openingId: raw.openingId } : {}),
        ...(raw.overlayIds !== undefined ? { overlayIds: raw.overlayIds } : {}),
      })),
    response: z.object({
      sessionId: sessionIdSchema,
      scenarioId: scenarioIdSchema,
      mode: z.enum(['dm', 'multi-agent']),
    }),
  },
  'sessions/submitLocalAction': {
    request: z
      .object({
        sessionId: sessionIdSchema,
        surfaceId: z.string().min(1),
        actionId: z.string().min(1),
        stateMerge: jsonObjectSchema.optional(),
        summaryForNextTurn: z.string().min(1),
      })
      .transform((raw) => ({
        sessionId: raw.sessionId,
        surfaceId: raw.surfaceId,
        actionId: raw.actionId,
        ...(raw.stateMerge !== undefined ? { stateMerge: raw.stateMerge } : {}),
        summaryForNextTurn: raw.summaryForNextTurn,
      })),
    response: z.object({
      ok: z.literal(true),
      publicWorldState: jsonObjectSchema,
      reconciledNotes: z.array(z.string()),
      pendingSummaries: z.array(z.string()),
    }),
  },
  'branches/swipeTurn': {
    request: z.object({
      sessionId: sessionIdSchema,
      turn: z.number().int().positive(),
    }),
    response: branchForkResponseSchema,
  },
  'branches/editAndForkTurn': {
    request: z.object({
      sessionId: sessionIdSchema,
      turn: z.number().int().positive(),
      editedPrompt: z.string().min(1),
    }),
    response: branchForkResponseSchema,
  },
  'branches/listSiblings': {
    request: z.object({
      sessionId: sessionIdSchema,
      turn: z.number().int().positive(),
    }),
    response: z.object({
      lineageRootId: sessionIdSchema,
      turn: z.number().int().positive(),
      activeIndex: z.number().int().min(-1),
      siblings: z.array(branchSiblingInfoSchema),
    }),
  },
  'diagnostics/turnCache': {
    request: z.object({
      sessionId: sessionIdSchema,
    }),
    response: z.object({
      sessionId: sessionIdSchema,
      diagnostics: z.array(turnCacheDiagnosticSchema),
    }),
  },
  'rooms/sendTurn': {
    request: z
      .object({
        sessionId: sessionIdSchema,
        prompt: z.string().min(1),
        visibility: roomVisibilitySchema.optional(),
      })
      .transform((raw) => ({
        sessionId: raw.sessionId,
        prompt: raw.prompt,
        ...(raw.visibility !== undefined ? { visibility: raw.visibility } : {}),
      })),
    response: z.object({
      roomTurn: z.number().int().positive(),
      entriesAdded: z.array(roomTranscriptEntrySchema),
      actorChildSessions: z.record(z.string(), sessionIdSchema),
    }),
  },
  'models/setDefault': {
    request: z
      .object({
        provider: z.string().min(1),
        model: z.string().min(1),
        reasoningEffort: z.string().min(1).optional(),
      })
      .transform((raw) => ({
        provider: raw.provider,
        model: raw.model,
        ...(raw.reasoningEffort !== undefined ? { reasoningEffort: raw.reasoningEffort } : {}),
      })),
    response: z.object({
      provider: z.string().min(1),
      model: z.string().min(1),
      reasoningEffort: z.string().min(1).optional(),
    }),
  },
} as const;

export type VirtualismRpcEndpoint = keyof typeof VIRTUALISM_RPC_SCHEMAS;

export type VirtualismRpcRequestInput<E extends VirtualismRpcEndpoint> = z.input<
  (typeof VIRTUALISM_RPC_SCHEMAS)[E]['request']
>;

export type VirtualismRpcRequest<E extends VirtualismRpcEndpoint> = z.output<
  (typeof VIRTUALISM_RPC_SCHEMAS)[E]['request']
>;

export type VirtualismRpcResponse<E extends VirtualismRpcEndpoint> = z.output<
  (typeof VIRTUALISM_RPC_SCHEMAS)[E]['response']
>;

// ---------------------------------------------------------------------------
// Authoritative Cross-Package Module Augmentations
// ---------------------------------------------------------------------------

declare module '@deepseek-ai/cordis' {
  interface Context {
    virtualismDb: VirtualismDbServiceFace;
    virtualismRpc: VirtualismRpcRegistryFace;
    virtualismAssets: VirtualismAssetsServiceFace;
  }
}

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'virtualism:ephemeral-tail': {
      readonly kind: 'virtualism:ephemeral-tail';
      readonly turn: number;
    };
  }
}

declare module '@deepseek-ai/dsh-session/types' {
  interface PluginRecordMap {
    'plugin:virtualism/scenario-lock': ScenarioLockPayload;
    'plugin:virtualism/lore-tick': LoreTickPayload;
    'plugin:virtualism/turn-effects': TurnEffectsPayload;
    'plugin:virtualism/local-action': LocalActionPayload;
    'plugin:virtualism/room-turn': RoomTurnPayload;
  }
}
