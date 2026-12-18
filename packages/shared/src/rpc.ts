import { z } from 'zod';
import type { A2UISurfaceSnapshot } from './a2ui.ts';
import {
  llmGenerationParamsSchema,
  llmGenerationParamsSnapshotSchema,
} from './generation-params.ts';
import {
  type FinalizeStudioTurnGitSnapshotInput,
  type FinalizeStudioTurnGitSnapshotOutput,
  type PrepareStudioTurnGitGuardInput,
  type PrepareStudioTurnGitGuardOutput,
  type WorkspaceGitCheckoutBranchInput,
  type WorkspaceGitCheckoutBranchOutput,
  type WorkspaceGitCommitInput,
  type WorkspaceGitCommitOutput,
  type WorkspaceGitDiffSnapshot,
  type WorkspaceGitDiscardChangesInput,
  type WorkspaceGitDiscardChangesOutput,
  type WorkspaceGitGetDiffInput,
  type WorkspaceGitGetStatusInput,
  type WorkspaceGitInitInput,
  type WorkspaceGitInitOutput,
  type WorkspaceGitPullInput,
  type WorkspaceGitPullOutput,
  type WorkspaceGitPushInput,
  type WorkspaceGitPushOutput,
  type WorkspaceGitRestoreInput,
  type WorkspaceGitRestoreOutput,
  type WorkspaceGitSetRemoteInput,
  type WorkspaceGitSetRemoteOutput,
  type WorkspaceGitStatusSnapshot,
  workspaceGitCheckoutBranchRequestSchema,
  workspaceGitCheckoutBranchResponseSchema,
  workspaceGitCommitRequestSchema,
  workspaceGitCommitResponseSchema,
  workspaceGitDiffSnapshotSchema,
  workspaceGitDiscardChangesRequestSchema,
  workspaceGitDiscardChangesResponseSchema,
  workspaceGitGetDiffRequestSchema,
  workspaceGitGetStatusRequestSchema,
  workspaceGitInitRequestSchema,
  workspaceGitInitResponseSchema,
  workspaceGitPullRequestSchema,
  workspaceGitPullResponseSchema,
  workspaceGitPushRequestSchema,
  workspaceGitPushResponseSchema,
  workspaceGitRestoreRequestSchema,
  workspaceGitRestoreResponseSchema,
  workspaceGitSetRemoteRequestSchema,
  workspaceGitSetRemoteResponseSchema,
  workspaceGitStatusSnapshotSchema,
} from './git.ts';
import {
  assetUriSchema,
  casAssetUriSchema,
  casSha256Schema,
  characterIdSchema,
  jsonObjectSchema,
  layerIdSchema,
  sessionIdSchema,
  sessionSeqSchema,
  workspaceRelPathSchema,
  workspaceScopeSchema,
} from './ids/schemas.ts';
import type {
  AssetUri,
  CasAssetUri,
  CasSha256,
  CharacterId,
  JsonObject,
  LayerId,
  ScenarioId,
  SessionId,
  SessionSeq,
  WorkspaceRelPath,
  WorkspaceScope,
} from './ids.ts';
import {
  type ImageAspectRatio,
  imageAspectRatioSchema,
  imageGenConfigSnapshotSchema,
  imageGenGenerateInputSchema,
  imageGenGenerateOutputSchema,
  imageGenRouteConfigSchema,
  MAX_IMAGE_GEN_ACTOR_QUERY_LENGTH,
  MAX_IMAGE_GEN_ACTORS,
  MAX_IMAGE_GEN_NEGATIVE_PROMPT_LENGTH,
  MAX_IMAGE_GEN_PROMPT_LENGTH,
  MAX_IMAGE_GEN_REFERENCE_ASSETS,
  type VirtualismImageGenFace,
} from './image-gen.ts';
import {
  foldedLayerCompositionSchema,
  promptLayerDefSchema,
  resolvedLayerTriggerSchema,
  sandboxPermissionsDefSchema,
} from './layer/schemas.ts';
import {
  type PromptLayerDef,
  type ResolvedLayerTrigger,
  type SandboxMechanicScriptDef,
  type SandboxPermissionsDef,
  type SandboxUiSurfaceDef,
  VIRTUALISM_CORE_TOOL_NAMES,
  type VirtualismCoreToolName,
} from './layer.ts';
import { type CharacterDef, type StateContractDef, stateContractDefSchema } from './manifest.ts';
import type { NarrativeSegment } from './narrative-xml.ts';
import { mediaAssetSummarySchema } from './studio-mentions/schemas.ts';
import type { MediaAssetSummary, UploadMediaAssetInput } from './studio-mentions.ts';
import {
  workspaceReadFileResultSchema,
  workspaceRevisionSnapshotSchema,
  workspaceUnitSnapshotSchema,
  workspaceUnitTemplateSchema,
} from './workspace/schemas.ts';
import type {
  CreateWorkspaceUnitInput,
  MoveWorkspaceEntryInput,
  UploadWorkspaceBinaryFileInput,
  UploadWorkspaceBinaryFileOutput,
  WorkspaceReadFileResult,
  WorkspaceRevisionSnapshot,
  WorkspaceUnitSnapshot,
  WriteWorkspaceTextFileInput,
  WriteWorkspaceTextFileOutput,
} from './workspace.ts';

export { mediaAssetSummarySchema };

export const VIRTUALISM_RPC_CHANNEL = '/virtualism' as const;
export const VIRTUALISM_FETCH_CAS_PATH = '/api/virtualism/cas' as const;
export const VIRTUALISM_FETCH_ASSET_PATH = '/api/virtualism/asset' as const;
export const VIRTUALISM_FETCH_UPLOAD_PATH = '/api/virtualism/bundles/upload' as const;

export const PLUGIN_RECORD_TYPES = {
  scenarioLock: 'plugin:virtualism/scenario-lock',
  loreTick: 'plugin:virtualism/lore-tick',
  turnEffects: 'plugin:virtualism/turn-effects',
  localAction: 'plugin:virtualism/local-action',
  roomTurn: 'plugin:virtualism/room-turn',
  studioSessionLock: 'plugin:virtualism/studio-session-lock',
  imageRegen: 'plugin:virtualism/image-regen',
} as const;

export interface StoryImageRegenPayload {
  readonly schemaVersion: 1;
  readonly rootUri: CasAssetUri;
  readonly previousUri: CasAssetUri;
  readonly uri: CasAssetUri;
  readonly prompt: string;
  readonly negativePrompt?: string;
  readonly aspectRatio: ImageAspectRatio;
  readonly label?: string;
  /**
   * Logical actor queries bound to this image.
   * - `undefined`: inherit from prior regen record or original `generate_image` tool call (legacy v1 compatible).
   * - `[]`: explicitly cleared to zero actors so subsequent regenerations stay unbound.
   * - non-empty: resolved dynamically against the session's active `scenarioLock.characterSnapshots`.
   */
  readonly actors?: readonly string[];
  /**
   * Explicit non-actor reference asset URIs bound to this image.
   * - `undefined`: inherit from prior regen record or original `generate_image` tool call.
   * - `[]`: explicitly cleared to zero explicit reference assets.
   */
  readonly referenceAssets?: readonly AssetUri[];
  readonly routeId: string;
  readonly model: string;
  readonly turn?: number;
  readonly createdAtMs: number;
}

export interface StudioSessionLockPayload {
  readonly schemaVersion: 1;
  readonly activeProjectId?: LayerId;
  readonly focusedLayerId?: LayerId;
  readonly createdAtMs: number;
}

export interface ScenarioLockPayload {
  readonly schemaVersion: 1;
  readonly scenarioId: ScenarioId;
  readonly compiledTier0: string;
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
  /** Multi-agent child sessions link to their parent room session for shared public state. */
  readonly roomParentSessionId?: SessionId;
  /** True when generative A2UI surfaces (`<a2ui_catalog>` and `render_a2ui`) are enabled for this session. */
  readonly enableGenerativeA2UI?: boolean;
  /** Linearized bottom-to-top Layer Stack order locked at session creation. */
  readonly layerOrder?: readonly LayerId[];
  /** Folded active Cordis capabilities for this session scope. */
  readonly capabilities?: Readonly<Record<string, true | JsonObject>>;
  /** Flag indicating whether folded layers declared non-empty state tracking. */
  readonly hasStateTracking?: boolean;
  /** Unified ephemeral triggers locked for this session. */
  readonly triggersSnapshot?: readonly ResolvedLayerTrigger[];
  /** Folded Tier-1 structured tables locked for sandbox mechanics (excluded from Tier 0 prompt). */
  readonly tablesSnapshot?: Readonly<Record<string, JsonObject>>;
  /** Folded Tier-1 sandbox mechanic scripts locked for this session. */
  readonly scriptsSnapshot?: Readonly<Record<string, SandboxMechanicScriptDef>>;
  /** Folded Tier-1 sandbox HTML UI surface locked for this session. */
  readonly sandboxUiSnapshot?: SandboxUiSurfaceDef;
  /** Folded Tier-1 sandbox permission declarations locked for this session. */
  readonly permissionsSnapshot?: SandboxPermissionsDef;
  /** Core tools emerging from active capabilities, state contract, and sandbox scripts. */
  readonly activeToolNames?: readonly VirtualismCoreToolName[];
  /**
   * When `true`, this `scenario-lock` updates an existing session's prompt/layer snapshot
   * in place so Host and Client projections preserve ongoing `worldState` (backfilling only
   * newly added schema defaults), `a2uiSurfaces`, `pendingSummaries`, and Turn-0 history.
   */
  readonly preserveWorldState?: boolean;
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
  readonly stateMerge?: JsonObject;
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

export type TurnOutcomeKind =
  | 'completed'
  | 'max-tokens'
  | 'forked'
  | 'aborted'
  | 'blocked'
  | 'interrupted'
  | 'error';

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
  readonly turnOutcome?: TurnOutcomeKind;
  readonly errorMessage?: string;
  readonly emptyVisibleOutput?: boolean;
  readonly toolCallCount?: number;
  readonly temperature?: number;
  readonly maxTokens?: number;
  readonly reasoningEffort?: string;
}

export interface InstalledPackageSummary {
  readonly packageId: string;
  readonly packageName: string;
  readonly version: string;
  readonly track: 'fast-data' | 'full-cordis';
  readonly archiveSha256: CasSha256;
  readonly sourceUrl?: string;
  readonly installedAtMs: number;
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

export interface SessionCatalogMeta {
  readonly sessionId: SessionId;
  readonly pinned: boolean;
  readonly bookmarked: boolean;
  readonly archived: boolean;
  readonly deleted: boolean;
  readonly customTitle?: string;
  readonly clusterLabel?: string;
  readonly scenarioId?: string;
  readonly lineageRootId?: SessionId;
  readonly parentSessionId?: SessionId;
  readonly updatedAtMs: number;
}

// ---------------------------------------------------------------------------
// Narrow Structural Host Service Faces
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
  readonly packages: readonly InstalledPackageSummary[];
  readonly layers: readonly PromptLayerDef[];
  readonly pendingCodeTrust: readonly PendingCodeTrustSummary[];
  readonly media?: readonly MediaAssetSummary[];
}

export type ExportBundleFormat = 'vlayer' | 'vrecipe' | 'vtavern' | 'polyglot-poster';

export interface ExportBundleRequest {
  readonly format: ExportBundleFormat;
  readonly targetId: LayerId;
  readonly coverPngBase64?: string;
  readonly sourceUrl?: string;
}

export interface ExportBundleResponse {
  readonly fileName: string;
  readonly mimeType: string;
  readonly bytesBase64: string;
  readonly sha256: CasSha256;
}

export interface ImportFromUrlRequest {
  readonly url: string;
  readonly expectedSha256?: CasSha256;
  readonly targetFolder?: string;
}

export type ImportFromUrlOutcome =
  | {
      readonly kind: 'imported-fast';
      readonly packageId: string;
      readonly packageName: string;
      readonly version: string;
      readonly archiveSha256: CasSha256;
      readonly layerIds: readonly LayerId[];
      readonly ingestedMediaCount: number;
      readonly resolvedRemoteInputsCount: number;
    }
  | {
      readonly kind: 'requires-code-trust';
      readonly pending: PendingCodeTrustSummary;
    }
  | {
      readonly kind: 'rejected';
      readonly reason: {
        readonly code: string;
        readonly message: string;
      };
    };

export interface MoveLayersFolderResponse {
  readonly updatedCount: number;
  readonly folder?: string;
}

export interface VirtualismAssetsServiceFace {
  listAssets(): AssetCatalogSnapshot;
  getLayer(id: LayerId): PromptLayerDef | undefined;
  listLayers(): readonly PromptLayerDef[];
  saveLayer(layer: Readonly<PromptLayerDef>): PromptLayerDef;
  saveLayersBatch?(layers: readonly PromptLayerDef[]): readonly PromptLayerDef[];
  deleteLayer(id: LayerId): boolean;
  deleteLayerWithOptions?(
    id: LayerId,
    options?: Readonly<{ cascadeProjectLocal?: boolean }>,
  ): { readonly deleted: boolean; readonly deletedLocalLayerIds: readonly LayerId[] };
  moveFolder?(layerIds: readonly LayerId[], folder: string): MoveLayersFolderResponse;
  readCasAsset(
    sha256: CasSha256,
    signal?: AbortSignal,
  ): Promise<{ readonly bytes: Uint8Array; readonly mimeType: string } | undefined>;
  readAsset?(
    uri: AssetUri,
    signal?: AbortSignal,
  ): Promise<
    | {
        readonly bytes: Uint8Array;
        readonly mimeType: string;
        readonly etag?: string;
        readonly immutable?: boolean;
      }
    | undefined
  >;
  listMediaAssets?(
    signal?: AbortSignal,
    options?: Readonly<{ readonly projectId?: LayerId }>,
  ): Promise<readonly MediaAssetSummary[]>;
  uploadMediaAsset?(
    input: Readonly<UploadMediaAssetInput>,
    signal?: AbortSignal,
  ): Promise<{ readonly asset: MediaAssetSummary; readonly deduplicated: boolean }>;
  getWorkspaceRevision?(): WorkspaceRevisionSnapshot;
  getWorkspaceSnapshot?(scope: WorkspaceScope, ownerId: LayerId): WorkspaceUnitSnapshot | undefined;
  readWorkspaceFile?(
    scope: WorkspaceScope,
    ownerId: LayerId,
    relPath: WorkspaceRelPath,
    signal?: AbortSignal,
  ): Promise<WorkspaceReadFileResult>;
  writeWorkspaceTextFile?(
    input: Readonly<WriteWorkspaceTextFileInput>,
    signal?: AbortSignal,
  ): Promise<WriteWorkspaceTextFileOutput>;
  uploadWorkspaceBinaryFile?(
    input: Readonly<UploadWorkspaceBinaryFileInput>,
    signal?: AbortSignal,
  ): Promise<UploadWorkspaceBinaryFileOutput>;
  createWorkspaceDirectory?(
    scope: WorkspaceScope,
    ownerId: LayerId,
    relPath: WorkspaceRelPath,
    signal?: AbortSignal,
  ): Promise<{ readonly relPath: WorkspaceRelPath; readonly snapshot: WorkspaceUnitSnapshot }>;
  moveWorkspaceEntry?(
    input: Readonly<MoveWorkspaceEntryInput>,
    signal?: AbortSignal,
  ): Promise<{
    readonly fromPath: WorkspaceRelPath;
    readonly toPath: WorkspaceRelPath;
    readonly snapshot: WorkspaceUnitSnapshot;
  }>;
  deleteWorkspaceEntry?(
    scope: WorkspaceScope,
    ownerId: LayerId,
    relPath: WorkspaceRelPath,
    signal?: AbortSignal,
  ): Promise<{ readonly deleted: boolean; readonly snapshot: WorkspaceUnitSnapshot }>;
  createWorkspaceUnit?(
    input: Readonly<CreateWorkspaceUnitInput>,
    signal?: AbortSignal,
  ): Promise<{ readonly layer: PromptLayerDef; readonly snapshot: WorkspaceUnitSnapshot }>;
  getWorkspaceGitStatus?(
    input: Readonly<WorkspaceGitGetStatusInput>,
    signal?: AbortSignal,
  ): Promise<WorkspaceGitStatusSnapshot>;
  initWorkspaceGit?(
    input: Readonly<WorkspaceGitInitInput>,
    signal?: AbortSignal,
  ): Promise<WorkspaceGitInitOutput>;
  commitWorkspaceGit?(
    input: Readonly<WorkspaceGitCommitInput>,
    signal?: AbortSignal,
  ): Promise<WorkspaceGitCommitOutput>;
  getWorkspaceGitDiff?(
    input: Readonly<WorkspaceGitGetDiffInput>,
    signal?: AbortSignal,
  ): Promise<WorkspaceGitDiffSnapshot>;
  restoreWorkspaceGit?(
    input: Readonly<WorkspaceGitRestoreInput>,
    signal?: AbortSignal,
  ): Promise<WorkspaceGitRestoreOutput>;
  discardWorkspaceGitChanges?(
    input: Readonly<WorkspaceGitDiscardChangesInput>,
    signal?: AbortSignal,
  ): Promise<WorkspaceGitDiscardChangesOutput>;
  checkoutWorkspaceGitBranch?(
    input: Readonly<WorkspaceGitCheckoutBranchInput>,
    signal?: AbortSignal,
  ): Promise<WorkspaceGitCheckoutBranchOutput>;
  setWorkspaceGitRemote?(
    input: Readonly<WorkspaceGitSetRemoteInput>,
    signal?: AbortSignal,
  ): Promise<WorkspaceGitSetRemoteOutput>;
  pullWorkspaceGit?(
    input: Readonly<WorkspaceGitPullInput>,
    signal?: AbortSignal,
  ): Promise<WorkspaceGitPullOutput>;
  pushWorkspaceGit?(
    input: Readonly<WorkspaceGitPushInput>,
    signal?: AbortSignal,
  ): Promise<WorkspaceGitPushOutput>;
  prepareStudioTurnGitGuard?(
    input: Readonly<PrepareStudioTurnGitGuardInput>,
    signal?: AbortSignal,
  ): Promise<PrepareStudioTurnGitGuardOutput>;
  finalizeStudioTurnGitSnapshot?(
    input: Readonly<FinalizeStudioTurnGitSnapshotInput>,
    signal?: AbortSignal,
  ): Promise<FinalizeStudioTurnGitSnapshotOutput>;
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
  importFromUrl?(
    request: Readonly<ImportFromUrlRequest>,
    signal: AbortSignal,
  ): Promise<ImportFromUrlOutcome>;
}

// ---------------------------------------------------------------------------
// Complete `/virtualism` RPC Zod Schema Registry
// ---------------------------------------------------------------------------

const installedPackageSummarySchema: z.ZodType<InstalledPackageSummary> = z
  .object({
    packageId: z.string().min(1),
    packageName: z.string().min(1),
    version: z.string().min(1),
    track: z.enum(['fast-data', 'full-cordis']),
    archiveSha256: casSha256Schema,
    sourceUrl: z.string().min(1).optional(),
    installedAtMs: z.number().int().nonnegative(),
  })
  .transform(
    (raw): InstalledPackageSummary => ({
      packageId: raw.packageId,
      packageName: raw.packageName,
      version: raw.version,
      track: raw.track,
      archiveSha256: raw.archiveSha256,
      ...(raw.sourceUrl !== undefined ? { sourceUrl: raw.sourceUrl } : {}),
      installedAtMs: raw.installedAtMs,
    }),
  );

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

export const turnOutcomeKindSchema: z.ZodType<TurnOutcomeKind> = z.enum([
  'completed',
  'max-tokens',
  'forked',
  'aborted',
  'blocked',
  'interrupted',
  'error',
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
    turnOutcome: turnOutcomeKindSchema.optional(),
    errorMessage: z.string().optional(),
    emptyVisibleOutput: z.boolean().optional(),
    toolCallCount: z.number().int().nonnegative().optional(),
    temperature: z.number().finite().optional(),
    maxTokens: z.number().int().positive().optional(),
    reasoningEffort: z.string().min(1).optional(),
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
      ...(raw.turnOutcome !== undefined ? { turnOutcome: raw.turnOutcome } : {}),
      ...(raw.errorMessage !== undefined ? { errorMessage: raw.errorMessage } : {}),
      ...(raw.emptyVisibleOutput !== undefined
        ? { emptyVisibleOutput: raw.emptyVisibleOutput }
        : {}),
      ...(raw.toolCallCount !== undefined ? { toolCallCount: raw.toolCallCount } : {}),
      ...(raw.temperature !== undefined ? { temperature: raw.temperature } : {}),
      ...(raw.maxTokens !== undefined ? { maxTokens: raw.maxTokens } : {}),
      ...(raw.reasoningEffort !== undefined ? { reasoningEffort: raw.reasoningEffort } : {}),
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

export const sessionCatalogMetaSchema: z.ZodType<SessionCatalogMeta> = z
  .object({
    sessionId: sessionIdSchema,
    pinned: z.boolean(),
    bookmarked: z.boolean(),
    archived: z.boolean(),
    deleted: z.boolean(),
    customTitle: z.string().min(1).optional(),
    clusterLabel: z.string().min(1).optional(),
    scenarioId: z.string().min(1).optional(),
    lineageRootId: sessionIdSchema.optional(),
    parentSessionId: sessionIdSchema.optional(),
    updatedAtMs: z.number().int().nonnegative(),
  })
  .transform(
    (raw): SessionCatalogMeta => ({
      sessionId: raw.sessionId,
      pinned: raw.pinned,
      bookmarked: raw.bookmarked,
      archived: raw.archived,
      deleted: raw.deleted,
      ...(raw.customTitle !== undefined ? { customTitle: raw.customTitle } : {}),
      ...(raw.clusterLabel !== undefined ? { clusterLabel: raw.clusterLabel } : {}),
      ...(raw.scenarioId !== undefined ? { scenarioId: raw.scenarioId } : {}),
      ...(raw.lineageRootId !== undefined ? { lineageRootId: raw.lineageRootId } : {}),
      ...(raw.parentSessionId !== undefined ? { parentSessionId: raw.parentSessionId } : {}),
      updatedAtMs: raw.updatedAtMs,
    }),
  );

export const storyImageRegenPayloadSchema: z.ZodType<StoryImageRegenPayload> = z
  .object({
    schemaVersion: z.literal(1),
    rootUri: casAssetUriSchema,
    previousUri: casAssetUriSchema,
    uri: casAssetUriSchema,
    prompt: z.string().trim().min(1).max(MAX_IMAGE_GEN_PROMPT_LENGTH),
    negativePrompt: z.string().trim().max(MAX_IMAGE_GEN_NEGATIVE_PROMPT_LENGTH).optional(),
    aspectRatio: imageAspectRatioSchema,
    label: z.string().trim().min(1).max(240).optional(),
    actors: z
      .array(z.string().trim().min(1).max(MAX_IMAGE_GEN_ACTOR_QUERY_LENGTH))
      .max(MAX_IMAGE_GEN_ACTORS)
      .optional(),
    referenceAssets: z.array(assetUriSchema).max(MAX_IMAGE_GEN_REFERENCE_ASSETS).optional(),
    routeId: z.string(),
    model: z.string(),
    turn: z.number().int().min(0).optional(),
    createdAtMs: z.number().int().nonnegative(),
  })
  .transform((raw): StoryImageRegenPayload => {
    const negativePrompt =
      raw.negativePrompt !== undefined && raw.negativePrompt.length > 0
        ? raw.negativePrompt
        : undefined;
    return {
      schemaVersion: raw.schemaVersion,
      rootUri: raw.rootUri,
      previousUri: raw.previousUri,
      uri: raw.uri,
      prompt: raw.prompt,
      ...(negativePrompt !== undefined ? { negativePrompt } : {}),
      aspectRatio: raw.aspectRatio,
      ...(raw.label !== undefined ? { label: raw.label } : {}),
      ...(raw.actors !== undefined ? { actors: raw.actors } : {}),
      ...(raw.referenceAssets !== undefined ? { referenceAssets: raw.referenceAssets } : {}),
      routeId: raw.routeId,
      model: raw.model,
      ...(raw.turn !== undefined ? { turn: raw.turn } : {}),
      createdAtMs: raw.createdAtMs,
    };
  });

const emptyRequestSchema = z.object({}).default({});

export const VIRTUALISM_RPC_SCHEMAS = {
  'assets/list': {
    request: emptyRequestSchema,
    response: z
      .object({
        packages: z.array(installedPackageSummarySchema),
        layers: z.array(promptLayerDefSchema),
        pendingCodeTrust: z.array(pendingCodeTrustSummarySchema),
        media: z.array(mediaAssetSummarySchema).optional(),
      })
      .transform(
        (raw): AssetCatalogSnapshot => ({
          packages: raw.packages,
          layers: raw.layers,
          pendingCodeTrust: raw.pendingCodeTrust,
          ...(raw.media !== undefined ? { media: raw.media } : {}),
        }),
      ),
  },
  'assets/listMedia': {
    request: z
      .object({
        projectId: layerIdSchema.optional(),
      })
      .default({})
      .transform((raw) => ({
        ...(raw.projectId !== undefined ? { projectId: raw.projectId } : {}),
      })),
    response: z.object({
      media: z.array(mediaAssetSummarySchema),
    }),
  },
  'assets/uploadMedia': {
    request: z
      .object({
        label: z.string().trim().min(1).max(160),
        mimeType: z.string().trim().min(1).optional(),
        bytesBase64: z.string().min(1),
        tags: z.array(z.string().trim().min(1).max(32)).max(16).optional(),
        projectId: layerIdSchema.optional(),
        relPath: workspaceRelPathSchema.optional(),
        ownerScope: workspaceScopeSchema.optional(),
      })
      .transform((raw) => ({
        label: raw.label,
        ...(raw.mimeType !== undefined ? { mimeType: raw.mimeType } : {}),
        bytesBase64: raw.bytesBase64,
        ...(raw.tags !== undefined ? { tags: raw.tags } : {}),
        ...(raw.projectId !== undefined ? { projectId: raw.projectId } : {}),
        ...(raw.relPath !== undefined ? { relPath: raw.relPath } : {}),
        ...(raw.ownerScope !== undefined ? { ownerScope: raw.ownerScope } : {}),
      })),
    response: z.object({
      asset: mediaAssetSummarySchema,
      deduplicated: z.boolean(),
    }),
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
        format: z.enum(['vlayer', 'vrecipe', 'vtavern', 'polyglot-poster']),
        targetId: layerIdSchema,
        coverPngBase64: z.string().min(1).optional(),
        sourceUrl: z.string().url().optional(),
      })
      .transform(
        (raw): ExportBundleRequest => ({
          format: raw.format,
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
  'assets/importFromUrl': {
    request: z
      .object({
        url: z.string().url(),
        expectedSha256: casSha256Schema.optional(),
        targetFolder: z.string().optional(),
      })
      .transform(
        (raw): ImportFromUrlRequest => ({
          url: raw.url,
          ...(raw.expectedSha256 !== undefined ? { expectedSha256: raw.expectedSha256 } : {}),
          ...(raw.targetFolder !== undefined ? { targetFolder: raw.targetFolder } : {}),
        }),
      ),
    response: z.discriminatedUnion('kind', [
      z.object({
        kind: z.literal('imported-fast'),
        packageId: z.string().min(1),
        packageName: z.string().min(1),
        version: z.string().min(1),
        archiveSha256: casSha256Schema,
        layerIds: z.array(layerIdSchema),
        ingestedMediaCount: z.number().int().nonnegative(),
        resolvedRemoteInputsCount: z.number().int().nonnegative(),
      }),
      z.object({
        kind: z.literal('requires-code-trust'),
        pending: pendingCodeTrustSummarySchema,
      }),
      z.object({
        kind: z.literal('rejected'),
        reason: z.object({
          code: z.string().min(1),
          message: z.string().min(1),
        }),
      }),
    ]),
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
  'layers/saveBatch': {
    request: z.object({
      layers: z.array(promptLayerDefSchema).min(1).max(64),
    }),
    response: z.object({
      layers: z.array(promptLayerDefSchema),
    }),
  },
  'layers/delete': {
    request: z
      .object({
        layerId: layerIdSchema,
        cascadeProjectLocal: z.boolean().optional(),
      })
      .transform((raw) => ({
        layerId: raw.layerId,
        ...(raw.cascadeProjectLocal !== undefined
          ? { cascadeProjectLocal: raw.cascadeProjectLocal }
          : {}),
      })),
    response: z
      .object({
        deleted: z.boolean(),
        layerId: layerIdSchema,
        deletedLocalLayerIds: z.array(layerIdSchema).optional(),
      })
      .transform((raw) => ({
        deleted: raw.deleted,
        layerId: raw.layerId,
        ...(raw.deletedLocalLayerIds !== undefined
          ? { deletedLocalLayerIds: raw.deletedLocalLayerIds }
          : {}),
      })),
  },
  'layers/moveFolder': {
    request: z.object({
      layerIds: z.array(layerIdSchema).min(1),
      folder: z.string(),
    }),
    response: z
      .object({
        updatedCount: z.number().int().nonnegative(),
        folder: z.string().optional(),
      })
      .transform(
        (raw): MoveLayersFolderResponse => ({
          updatedCount: raw.updatedCount,
          ...(raw.folder !== undefined ? { folder: raw.folder } : {}),
        }),
      ),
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
      activeToolNames: z.array(z.enum(VIRTUALISM_CORE_TOOL_NAMES)),
    }),
  },
  'sessions/getScenarioSyncStatus': {
    request: z.object({
      sessionId: sessionIdSchema,
    }),
    response: z
      .object({
        sessionId: sessionIdSchema,
        canSync: z.boolean(),
        isOutdated: z.boolean(),
        scenarioId: z.string().min(1).optional(),
        layerOrder: z.array(layerIdSchema).optional(),
        lockedFingerprint: z.string().min(1).optional(),
        latestFingerprint: z.string().min(1).optional(),
        missingLayerIds: z.array(layerIdSchema).optional(),
      })
      .transform((raw) => ({
        sessionId: raw.sessionId,
        canSync: raw.canSync,
        isOutdated: raw.isOutdated,
        ...(raw.scenarioId !== undefined ? { scenarioId: raw.scenarioId } : {}),
        ...(raw.layerOrder !== undefined ? { layerOrder: raw.layerOrder } : {}),
        ...(raw.lockedFingerprint !== undefined
          ? { lockedFingerprint: raw.lockedFingerprint }
          : {}),
        ...(raw.latestFingerprint !== undefined
          ? { latestFingerprint: raw.latestFingerprint }
          : {}),
        ...(raw.missingLayerIds !== undefined ? { missingLayerIds: raw.missingLayerIds } : {}),
      })),
  },
  'sessions/syncScenarioPrompt': {
    request: z.object({
      sessionId: sessionIdSchema,
    }),
    response: z.object({
      sessionId: sessionIdSchema,
      updated: z.boolean(),
      scenarioId: z.string().min(1),
      layerOrder: z.array(layerIdSchema),
      activeToolNames: z.array(z.enum(VIRTUALISM_CORE_TOOL_NAMES)),
      fingerprint: z.string().min(1),
    }),
  },
  'sessions/regenerateStoryImage': {
    request: z
      .object({
        sessionId: sessionIdSchema,
        turn: z.number().int().min(0).optional(),
        targetUri: casAssetUriSchema,
        prompt: z.string().trim().min(1).max(MAX_IMAGE_GEN_PROMPT_LENGTH),
        negativePrompt: z.string().trim().max(MAX_IMAGE_GEN_NEGATIVE_PROMPT_LENGTH).optional(),
        aspectRatio: imageAspectRatioSchema.optional(),
        label: z.string().trim().min(1).max(240).optional(),
        actors: z
          .array(z.string().trim().min(1).max(MAX_IMAGE_GEN_ACTOR_QUERY_LENGTH))
          .max(MAX_IMAGE_GEN_ACTORS)
          .optional(),
        referenceAssets: z.array(assetUriSchema).max(MAX_IMAGE_GEN_REFERENCE_ASSETS).optional(),
      })
      .transform((raw) => {
        const negativePrompt =
          raw.negativePrompt !== undefined && raw.negativePrompt.length > 0
            ? raw.negativePrompt
            : undefined;
        return {
          sessionId: raw.sessionId,
          ...(raw.turn !== undefined ? { turn: raw.turn } : {}),
          targetUri: raw.targetUri,
          prompt: raw.prompt,
          ...(negativePrompt !== undefined ? { negativePrompt } : {}),
          ...(raw.aspectRatio !== undefined ? { aspectRatio: raw.aspectRatio } : {}),
          ...(raw.label !== undefined ? { label: raw.label } : {}),
          ...(raw.actors !== undefined ? { actors: raw.actors } : {}),
          ...(raw.referenceAssets !== undefined ? { referenceAssets: raw.referenceAssets } : {}),
        };
      }),
    response: z
      .object({
        sessionId: sessionIdSchema,
        rootUri: casAssetUriSchema,
        previousUri: casAssetUriSchema,
        uri: casAssetUriSchema,
        prompt: z.string(),
        negativePrompt: z.string().optional(),
        aspectRatio: imageAspectRatioSchema,
        label: z.string().optional(),
        actors: z
          .array(z.string().trim().min(1).max(MAX_IMAGE_GEN_ACTOR_QUERY_LENGTH))
          .max(MAX_IMAGE_GEN_ACTORS)
          .optional(),
        referenceAssets: z.array(assetUriSchema).max(MAX_IMAGE_GEN_REFERENCE_ASSETS).optional(),
        routeId: z.string(),
        model: z.string(),
      })
      .transform((raw) => ({
        sessionId: raw.sessionId,
        rootUri: raw.rootUri,
        previousUri: raw.previousUri,
        uri: raw.uri,
        prompt: raw.prompt,
        ...(raw.negativePrompt !== undefined ? { negativePrompt: raw.negativePrompt } : {}),
        aspectRatio: raw.aspectRatio,
        ...(raw.label !== undefined ? { label: raw.label } : {}),
        ...(raw.actors !== undefined && raw.actors.length > 0 ? { actors: raw.actors } : {}),
        ...(raw.referenceAssets !== undefined && raw.referenceAssets.length > 0
          ? { referenceAssets: raw.referenceAssets }
          : {}),
        routeId: raw.routeId,
        model: raw.model,
      })),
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
  'sessions/listCatalogMeta': {
    request: z
      .object({
        sessionIds: z.array(sessionIdSchema).max(500).optional(),
      })
      .transform((raw) => ({
        ...(raw.sessionIds !== undefined ? { sessionIds: raw.sessionIds } : {}),
      })),
    response: z.object({
      items: z.array(sessionCatalogMetaSchema),
    }),
  },
  'sessions/updateCatalogMeta': {
    request: z
      .object({
        sessionId: sessionIdSchema,
        pinned: z.boolean().optional(),
        bookmarked: z.boolean().optional(),
        archived: z.boolean().optional(),
        customTitle: z.string().trim().max(160).nullable().optional(),
        clusterLabel: z.string().trim().max(80).nullable().optional(),
      })
      .transform((raw) => {
        const normalizedCustomTitle =
          raw.customTitle === undefined
            ? undefined
            : raw.customTitle === null || raw.customTitle.length === 0
              ? null
              : raw.customTitle;
        const normalizedClusterLabel =
          raw.clusterLabel === undefined
            ? undefined
            : raw.clusterLabel === null || raw.clusterLabel.length === 0
              ? null
              : raw.clusterLabel;
        return {
          sessionId: raw.sessionId,
          ...(raw.pinned !== undefined ? { pinned: raw.pinned } : {}),
          ...(raw.bookmarked !== undefined ? { bookmarked: raw.bookmarked } : {}),
          ...(raw.archived !== undefined ? { archived: raw.archived } : {}),
          ...(normalizedCustomTitle !== undefined ? { customTitle: normalizedCustomTitle } : {}),
          ...(normalizedClusterLabel !== undefined ? { clusterLabel: normalizedClusterLabel } : {}),
        };
      }),
    response: z.object({
      meta: sessionCatalogMetaSchema,
    }),
  },
  'sessions/delete': {
    request: z.object({
      sessionIds: z.array(sessionIdSchema).min(1).max(200),
    }),
    response: z.object({
      deletedIds: z.array(sessionIdSchema),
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
  'models/getGenerationParams': {
    request: z
      .object({
        sessionId: sessionIdSchema.optional(),
      })
      .default({})
      .transform((raw) => ({
        ...(raw.sessionId !== undefined ? { sessionId: raw.sessionId } : {}),
      })),
    response: llmGenerationParamsSnapshotSchema,
  },
  'models/setGenerationParams': {
    request: z
      .object({
        scope: z.enum(['global', 'session']),
        sessionId: sessionIdSchema.optional(),
        params: llmGenerationParamsSchema.nullable(),
      })
      .superRefine((raw, ctx) => {
        if (raw.scope === 'session' && raw.sessionId === undefined) {
          ctx.addIssue({
            code: 'custom',
            path: ['sessionId'],
            message: 'sessionId is required when scope is "session"',
          });
        }
      })
      .transform((raw) => ({
        scope: raw.scope,
        ...(raw.sessionId !== undefined ? { sessionId: raw.sessionId } : {}),
        params: raw.params,
      })),
    response: llmGenerationParamsSnapshotSchema,
  },
  'sandbox/testScript': {
    request: z
      .object({
        code: z.string().min(1),
        args: jsonObjectSchema.optional(),
        worldState: jsonObjectSchema.optional(),
        stateContract: stateContractDefSchema.optional(),
        tables: z.record(z.string(), jsonObjectSchema).optional(),
        seed: z.string().optional(),
        permissions: sandboxPermissionsDefSchema.optional(),
        grantedPermissions: sandboxPermissionsDefSchema.optional(),
      })
      .transform((raw) => ({
        code: raw.code,
        ...(raw.args !== undefined ? { args: raw.args } : {}),
        ...(raw.worldState !== undefined ? { worldState: raw.worldState } : {}),
        ...(raw.stateContract !== undefined ? { stateContract: raw.stateContract } : {}),
        ...(raw.tables !== undefined ? { tables: raw.tables } : {}),
        ...(raw.seed !== undefined ? { seed: raw.seed } : {}),
        ...(raw.permissions !== undefined ? { permissions: raw.permissions } : {}),
        ...(raw.grantedPermissions !== undefined
          ? { grantedPermissions: raw.grantedPermissions }
          : {}),
      })),
    response: z.discriminatedUnion('ok', [
      z.object({
        ok: z.literal(true),
        data: jsonObjectSchema,
        nextWorldState: jsonObjectSchema,
        durationMs: z.number().nonnegative(),
      }),
      z.object({
        ok: z.literal(false),
        code: z.string().min(1),
        message: z.string(),
        durationMs: z.number().nonnegative(),
      }),
    ]),
  },
  'sandbox/getPermissions': {
    request: z.object({
      targetId: layerIdSchema,
    }),
    response: z.object({
      targetId: layerIdSchema,
      granted: sandboxPermissionsDefSchema,
    }),
  },
  'sandbox/setPermissions': {
    request: z.object({
      targetId: layerIdSchema,
      granted: sandboxPermissionsDefSchema,
    }),
    response: z.object({
      targetId: layerIdSchema,
      granted: sandboxPermissionsDefSchema,
    }),
  },
  'studio/createSession': {
    request: z
      .object({
        activeProjectId: layerIdSchema.optional(),
        focusedLayerId: layerIdSchema.optional(),
        title: z.string().trim().min(1).max(160).optional(),
        provider: z.string().trim().min(1).optional(),
        model: z.string().trim().min(1).optional(),
      })
      .transform((raw) => ({
        ...(raw.activeProjectId !== undefined ? { activeProjectId: raw.activeProjectId } : {}),
        ...(raw.focusedLayerId !== undefined ? { focusedLayerId: raw.focusedLayerId } : {}),
        ...(raw.title !== undefined ? { title: raw.title } : {}),
        ...(raw.provider !== undefined ? { provider: raw.provider } : {}),
        ...(raw.model !== undefined ? { model: raw.model } : {}),
      })),
    response: z.object({
      sessionId: sessionIdSchema,
      title: z.string().min(1),
    }),
  },
  'studio/setWorkspaceContext': {
    request: z
      .object({
        sessionId: sessionIdSchema,
        activeProjectId: layerIdSchema.optional(),
        focusedLayerId: layerIdSchema.optional(),
      })
      .transform((raw) => ({
        sessionId: raw.sessionId,
        ...(raw.activeProjectId !== undefined ? { activeProjectId: raw.activeProjectId } : {}),
        ...(raw.focusedLayerId !== undefined ? { focusedLayerId: raw.focusedLayerId } : {}),
      })),
    response: z.object({
      updated: z.literal(true),
    }),
  },
  'imageGen/getConfig': {
    request: z.object({}).strict(),
    response: imageGenConfigSnapshotSchema,
  },
  'imageGen/saveRoute': {
    request: z
      .object({
        route: imageGenRouteConfigSchema,
        setAsDefault: z.boolean().optional(),
      })
      .strict()
      .transform((raw) => ({
        route: raw.route,
        ...(raw.setAsDefault !== undefined ? { setAsDefault: raw.setAsDefault } : {}),
      })),
    response: imageGenConfigSnapshotSchema,
  },
  'imageGen/deleteRoute': {
    request: z
      .object({
        routeId: z.string().trim().min(1).max(64),
      })
      .strict(),
    response: imageGenConfigSnapshotSchema,
  },
  'imageGen/setDefaultRoute': {
    request: z
      .object({
        defaultRouteId: z.string().trim().min(1).max(64),
      })
      .strict(),
    response: imageGenConfigSnapshotSchema,
  },
  'imageGen/generate': {
    request: imageGenGenerateInputSchema,
    response: imageGenGenerateOutputSchema,
  },
  'workspace/getRevision': {
    request: emptyRequestSchema,
    response: workspaceRevisionSnapshotSchema,
  },
  'workspace/getSnapshot': {
    request: z.object({
      scope: workspaceScopeSchema,
      ownerId: layerIdSchema,
    }),
    response: z.object({
      snapshot: workspaceUnitSnapshotSchema,
      workspaceRevision: z.number().int().nonnegative(),
    }),
  },
  'workspace/readFile': {
    request: z.object({
      scope: workspaceScopeSchema,
      ownerId: layerIdSchema,
      relPath: workspaceRelPathSchema,
    }),
    response: workspaceReadFileResultSchema,
  },
  'workspace/writeFile': {
    request: z
      .object({
        scope: workspaceScopeSchema,
        ownerId: layerIdSchema,
        relPath: workspaceRelPathSchema,
        content: z.string(),
        overwrite: z.boolean().optional(),
      })
      .transform((raw) => ({
        scope: raw.scope,
        ownerId: raw.ownerId,
        relPath: raw.relPath,
        content: raw.content,
        ...(raw.overwrite !== undefined ? { overwrite: raw.overwrite } : {}),
      })),
    response: z.object({
      relPath: workspaceRelPathSchema,
      sizeBytes: z.number().int().nonnegative(),
      updatedAtMs: z.number().nonnegative(),
      snapshot: workspaceUnitSnapshotSchema,
    }),
  },
  'workspace/uploadBinary': {
    request: z
      .object({
        scope: workspaceScopeSchema,
        ownerId: layerIdSchema,
        relPath: workspaceRelPathSchema,
        bytesBase64: z.string().min(1),
        mimeType: z.string().trim().min(1).optional(),
        overwrite: z.boolean().optional(),
      })
      .transform((raw) => ({
        scope: raw.scope,
        ownerId: raw.ownerId,
        relPath: raw.relPath,
        bytesBase64: raw.bytesBase64,
        ...(raw.mimeType !== undefined ? { mimeType: raw.mimeType } : {}),
        ...(raw.overwrite !== undefined ? { overwrite: raw.overwrite } : {}),
      })),
    response: z.object({
      relPath: workspaceRelPathSchema,
      asset: mediaAssetSummarySchema,
      snapshot: workspaceUnitSnapshotSchema,
    }),
  },
  'workspace/createDirectory': {
    request: z.object({
      scope: workspaceScopeSchema,
      ownerId: layerIdSchema,
      relPath: workspaceRelPathSchema,
    }),
    response: z.object({
      relPath: workspaceRelPathSchema,
      snapshot: workspaceUnitSnapshotSchema,
    }),
  },
  'workspace/moveEntry': {
    request: z
      .object({
        scope: workspaceScopeSchema,
        ownerId: layerIdSchema,
        fromPath: workspaceRelPathSchema,
        toPath: workspaceRelPathSchema,
        overwrite: z.boolean().optional(),
      })
      .transform((raw) => ({
        scope: raw.scope,
        ownerId: raw.ownerId,
        fromPath: raw.fromPath,
        toPath: raw.toPath,
        ...(raw.overwrite !== undefined ? { overwrite: raw.overwrite } : {}),
      })),
    response: z.object({
      fromPath: workspaceRelPathSchema,
      toPath: workspaceRelPathSchema,
      snapshot: workspaceUnitSnapshotSchema,
    }),
  },
  'workspace/deleteEntry': {
    request: z.object({
      scope: workspaceScopeSchema,
      ownerId: layerIdSchema,
      relPath: workspaceRelPathSchema,
    }),
    response: z.object({
      deleted: z.boolean(),
      snapshot: workspaceUnitSnapshotSchema,
    }),
  },
  'workspace/createUnit': {
    request: z
      .object({
        scope: workspaceScopeSchema,
        id: layerIdSchema.optional(),
        title: z.string().trim().min(1).max(160),
        summary: z.string().trim().max(2000).optional(),
        folder: z.string().max(128).optional(),
        tags: z.array(z.string().trim().min(1).max(32)).max(16).optional(),
        includes: z.array(layerIdSchema).max(64).optional(),
        template: workspaceUnitTemplateSchema.optional(),
      })
      .transform(
        (raw): CreateWorkspaceUnitInput => ({
          scope: raw.scope,
          ...(raw.id !== undefined ? { id: raw.id } : {}),
          title: raw.title,
          ...(raw.summary !== undefined && raw.summary.length > 0 ? { summary: raw.summary } : {}),
          ...(raw.folder !== undefined && raw.folder.trim().length > 0
            ? { folder: raw.folder }
            : {}),
          ...(raw.tags !== undefined ? { tags: raw.tags } : {}),
          ...(raw.includes !== undefined ? { includes: raw.includes } : {}),
          ...(raw.template !== undefined ? { template: raw.template } : {}),
        }),
      ),
    response: z.object({
      layer: promptLayerDefSchema,
      snapshot: workspaceUnitSnapshotSchema,
    }),
  },
  'workspaceGit/getStatus': {
    request: workspaceGitGetStatusRequestSchema,
    response: workspaceGitStatusSnapshotSchema,
  },
  'workspaceGit/init': {
    request: workspaceGitInitRequestSchema,
    response: workspaceGitInitResponseSchema,
  },
  'workspaceGit/commit': {
    request: workspaceGitCommitRequestSchema,
    response: workspaceGitCommitResponseSchema,
  },
  'workspaceGit/getDiff': {
    request: workspaceGitGetDiffRequestSchema,
    response: workspaceGitDiffSnapshotSchema,
  },
  'workspaceGit/restore': {
    request: workspaceGitRestoreRequestSchema,
    response: workspaceGitRestoreResponseSchema,
  },
  'workspaceGit/discardChanges': {
    request: workspaceGitDiscardChangesRequestSchema,
    response: workspaceGitDiscardChangesResponseSchema,
  },
  'workspaceGit/checkoutBranch': {
    request: workspaceGitCheckoutBranchRequestSchema,
    response: workspaceGitCheckoutBranchResponseSchema,
  },
  'workspaceGit/setRemote': {
    request: workspaceGitSetRemoteRequestSchema,
    response: workspaceGitSetRemoteResponseSchema,
  },
  'workspaceGit/pull': {
    request: workspaceGitPullRequestSchema,
    response: workspaceGitPullResponseSchema,
  },
  'workspaceGit/push': {
    request: workspaceGitPushRequestSchema,
    response: workspaceGitPushResponseSchema,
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
    virtualismImageGen: VirtualismImageGenFace;
  }
}

export const VIRTUALISM_INTERNAL_USER_SOURCE_KINDS = Object.freeze([
  'virtualism:ephemeral-tail',
  'virtualism:studio-context',
  'virtualism:cast-visual-roster',
] as const);

export function isVirtualismInternalUserSourceKind(kind: unknown): boolean {
  return (
    kind === 'virtualism:ephemeral-tail' ||
    kind === 'virtualism:studio-context' ||
    kind === 'virtualism:cast-visual-roster'
  );
}

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'virtualism:ephemeral-tail': {
      readonly kind: 'virtualism:ephemeral-tail';
      readonly turn: number;
    };
    'virtualism:studio-context': {
      readonly kind: 'virtualism:studio-context';
      readonly turn: number;
    };
    'virtualism:cast-visual-roster': {
      readonly kind: 'virtualism:cast-visual-roster';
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
    'plugin:virtualism/studio-session-lock': StudioSessionLockPayload;
    'plugin:virtualism/image-regen': StoryImageRegenPayload;
  }
}
