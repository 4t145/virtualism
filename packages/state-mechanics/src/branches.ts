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
  type AssetUri,
  assertNever,
  type BranchSiblingInfo,
  type CacheMissAttribution,
  type CasAssetUri,
  type CharacterId,
  characterIdSchema,
  compareUtf16,
  computeScenarioSyncFingerprint,
  DomainError,
  type FoldedLayerComposition,
  foldLayerStack,
  type ImageAspectRatio,
  isCasAssetUri,
  isPlainObject,
  isTopLevelProject,
  isVirtualismInternalUserSourceKind,
  type JsonObject,
  jsonObjectSchema,
  type LayerId,
  layerIdSchema,
  linearizeLayerIncludes,
  mergeWorldState,
  PLUGIN_RECORD_TYPES,
  type PromptLayerDef,
  parseCasAssetUri,
  parseLayerId,
  parseScenarioId,
  projectPublicStateView,
  type ResolvedLayerTrigger,
  type RoomVisibility,
  readImageGenCapability,
  type ScenarioLockPayload,
  type SessionCatalogMeta,
  type StoryImageRegenPayload,
  sessionIdSchema,
  sessionSeqSchema,
  storyImageRegenPayloadSchema,
  type TriggerHitTelemetry,
  type TurnCacheDiagnostic,
  type TurnOutcomeKind,
  turnOutcomeKindSchema,
  type VirtualismAssetsServiceFace,
  type VirtualismDbServiceFace,
  type VirtualismImageGenFace,
  type VirtualismRpcRequest,
  type VirtualismRpcResponse,
} from '@virtualism/shared';
import { z } from 'zod';
import type { WorldStateProjectionState } from './projection.ts';
import { LlmGenerationParamsStore } from './request-params.ts';
import {
  extractImageToolCallRefs,
  normalizeImageActorQueries,
  normalizeImageReferenceAssets,
  resolveImageReferenceAssets,
} from './tools/image-refs.ts';
import { GENERATE_IMAGE_TOOL_NAME } from './tools.ts';

const IMAGE_GENERATED_XML_TAG_PATTERN = /<image_generated\b([^>]*?)\/?>/i;
const XML_STATUS_ATTR_PATTERN = /\bstatus="([^"]+)"/i;
const XML_URI_ATTR_PATTERN = /\buri="(cas:\/\/sha256\/[0-9a-f]{64})"/i;

function extractGeneratedImageUriFromToolResult(
  event: SessionEvent<'tool/result'>,
): CasAssetUri | undefined {
  if (event.data.message.isError === true || event.data.error !== undefined) {
    return undefined;
  }
  const meta = event.data.meta;
  if (isPlainObject(meta)) {
    const status = meta['status'];
    if (meta['ok'] === false || status === 'error' || status === 'quota_exceeded') {
      return undefined;
    }
    const rawUri = meta['uri'];
    if (typeof rawUri === 'string' && isCasAssetUri(rawUri)) {
      return parseCasAssetUri(rawUri);
    }
  }

  const text = extractTextContent(event.data.message.content);
  if (text.length === 0) {
    return undefined;
  }
  const tagMatch = IMAGE_GENERATED_XML_TAG_PATTERN.exec(text);
  const attrs = tagMatch?.[1];
  if (attrs !== undefined) {
    const statusMatch = XML_STATUS_ATTR_PATTERN.exec(attrs);
    if (statusMatch?.[1] === 'error' || statusMatch?.[1] === 'quota_exceeded') {
      return undefined;
    }
    const uriMatch = XML_URI_ATTR_PATTERN.exec(attrs);
    if (uriMatch?.[1] !== undefined && isCasAssetUri(uriMatch[1])) {
      return parseCasAssetUri(uriMatch[1]);
    }
  }
  return undefined;
}

interface StoryImageRegenLineage {
  readonly rootUri: CasAssetUri;
  readonly inheritedActors?: readonly string[];
  readonly inheritedReferenceAssets?: readonly AssetUri[];
}

function resolveStoryImageRegenLineage(
  committedEvents: readonly SessionEvent[],
  targetUri: CasAssetUri,
): StoryImageRegenLineage {
  const regenByUri = new Map<CasAssetUri, StoryImageRegenPayload>();
  const generateImageArgsByCallId = new Map<string, string>();
  const generatedUriToCallId = new Map<CasAssetUri, string>();

  for (const evt of committedEvents) {
    if (evt.type === 'assistant/message') {
      for (const block of evt.data.message.content) {
        if (
          block.type === 'tool-call' &&
          block.name === GENERATE_IMAGE_TOOL_NAME &&
          !generateImageArgsByCallId.has(block.id)
        ) {
          generateImageArgsByCallId.set(block.id, block.arguments);
        }
      }
      continue;
    }

    if (evt.type === 'tool/call') {
      if (evt.data.name === GENERATE_IMAGE_TOOL_NAME) {
        generateImageArgsByCallId.set(evt.data.callId, evt.data.arguments);
      }
      continue;
    }

    if (evt.type === 'tool/result') {
      if (!generateImageArgsByCallId.has(evt.data.message.toolCallId)) {
        continue;
      }
      const producedUri = extractGeneratedImageUriFromToolResult(evt);
      if (producedUri !== undefined) {
        generatedUriToCallId.set(producedUri, evt.data.message.toolCallId);
      }
      continue;
    }

    const record = pluginRecordOf(evt);
    if (record === undefined || record.type !== PLUGIN_RECORD_TYPES.imageRegen) {
      continue;
    }
    const parsed = storyImageRegenPayloadSchema.safeParse(record.data);
    if (parsed.success) {
      regenByUri.set(parsed.data.uri, parsed.data);
    }
  }

  let rootUri: CasAssetUri = targetUri;
  const regenChain: StoryImageRegenPayload[] = [];
  const visited = new Set<CasAssetUri>();
  let cursor: CasAssetUri = targetUri;
  while (!visited.has(cursor)) {
    visited.add(cursor);
    const rec = regenByUri.get(cursor);
    if (rec === undefined) {
      break;
    }
    regenChain.push(rec);
    rootUri = rec.rootUri;
    if (rec.previousUri === cursor) {
      break;
    }
    cursor = rec.previousUri;
  }
  regenChain.reverse();

  let inheritedActors: readonly string[] | undefined;
  let inheritedReferenceAssets: readonly AssetUri[] | undefined;

  const originalCallId = generatedUriToCallId.get(rootUri);
  const originalArgsRaw =
    originalCallId !== undefined ? generateImageArgsByCallId.get(originalCallId) : undefined;
  if (originalArgsRaw !== undefined) {
    const extracted = extractImageToolCallRefs(originalArgsRaw);
    inheritedActors = extracted.actors;
    inheritedReferenceAssets = extracted.referenceAssets;
  }

  for (const step of regenChain) {
    if (step.actors !== undefined) {
      inheritedActors = step.actors;
    }
    if (step.referenceAssets !== undefined) {
      inheritedReferenceAssets = step.referenceAssets;
    }
  }

  return {
    rootUri,
    ...(inheritedActors !== undefined ? { inheritedActors } : {}),
    ...(inheritedReferenceAssets !== undefined ? { inheritedReferenceAssets } : {}),
  };
}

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
  readonly imageGen?: VirtualismImageGenFace;
  readonly getImageGen?: () => VirtualismImageGenFace | undefined;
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

const branchLineageRowSchema = z.object({
  session_id: sessionIdSchema,
  lineage_root_id: sessionIdSchema,
  parent_session_id: sessionIdSchema.nullable(),
});

type BranchLineageRow = z.infer<typeof branchLineageRowSchema>;

const lineageScenarioRowSchema = z.object({
  lineage_root_id: sessionIdSchema,
  scenario_id: z.string().min(1),
});

const sessionIdOnlyRowSchema = z.object({
  session_id: sessionIdSchema,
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

function mapSessionCatalogMetaRow(
  row: Readonly<SessionCatalogMetaRow>,
  lineage?: Readonly<BranchLineageRow>,
): SessionCatalogMeta {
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
    ...(lineage !== undefined ? { lineageRootId: lineage.lineage_root_id } : {}),
    ...(lineage !== undefined && lineage.parent_session_id !== null
      ? { parentSessionId: lineage.parent_session_id }
      : {}),
    updatedAtMs: row.updated_at_ms,
  };
}

function synthesizeCatalogMetaFromBranchLineage(
  lineage: Readonly<BranchLineageRow>,
): SessionCatalogMeta {
  return {
    sessionId: lineage.session_id,
    pinned: false,
    bookmarked: false,
    archived: false,
    deleted: false,
    lineageRootId: lineage.lineage_root_id,
    ...(lineage.parent_session_id !== null ? { parentSessionId: lineage.parent_session_id } : {}),
    updatedAtMs: 0,
  };
}

function findLatestScenarioLock(events: readonly SessionEvent[]): ScenarioLockPayload | undefined {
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
      return parsed;
    }
  }
  return undefined;
}

function findLatestScenarioId(events: readonly SessionEvent[]): string | undefined {
  const latest = findLatestScenarioLock(events);
  return latest !== undefined ? String(latest.scenarioId) : undefined;
}

function collectActorChildSessionsFromEvents(
  events: readonly SessionEvent[],
): ReadonlyMap<CharacterId, SessionId> {
  const actorMap = new Map<CharacterId, SessionId>();
  for (const evt of events) {
    const record = pluginRecordOf(evt);
    if (record === undefined || record.type !== PLUGIN_RECORD_TYPES.roomTurn) {
      continue;
    }
    if (!isPlainObject(record.data)) {
      continue;
    }
    const rawChildren = record.data['actorChildSessions'];
    if (!isPlainObject(rawChildren)) {
      continue;
    }
    for (const [rawActorId, rawChildId] of Object.entries(rawChildren)) {
      const actorRes = characterIdSchema.safeParse(rawActorId);
      const childRes = sessionIdSchema.safeParse(rawChildId);
      if (actorRes.success && childRes.success) {
        actorMap.set(actorRes.data, childRes.data);
      }
    }
  }
  return actorMap;
}

function isPureNativeChatLock(lock: Readonly<ScenarioLockPayload>): boolean {
  return (
    String(lock.scenarioId) === 'identity' &&
    (lock.layerOrder === undefined || lock.layerOrder.length === 0)
  );
}

function collectMissingTransitiveLayerIds(
  entryIds: readonly LayerId[],
  lookup: (id: LayerId) => PromptLayerDef | undefined,
): readonly LayerId[] {
  const visited = new Set<LayerId>();
  const missingSet = new Set<LayerId>();
  const missing: LayerId[] = [];

  const visit = (id: LayerId): void => {
    if (visited.has(id)) {
      return;
    }
    visited.add(id);
    const layer = lookup(id);
    if (layer === undefined) {
      if (!missingSet.has(id)) {
        missingSet.add(id);
        missing.push(id);
      }
      return;
    }
    for (const depId of layer.includes ?? []) {
      visit(depId);
    }
  };

  for (const id of entryIds) {
    visit(id);
  }
  return missing;
}

function deriveRootEntryLayerIdsFromOrder(
  layerOrder: readonly LayerId[],
  lookup: (id: LayerId) => PromptLayerDef | undefined,
): readonly LayerId[] {
  const includedByPeer = new Set<LayerId>();
  for (const id of layerOrder) {
    const layer = lookup(id);
    if (layer === undefined) {
      continue;
    }
    for (const depId of layer.includes ?? []) {
      includedByPeer.add(depId);
    }
  }
  const roots = layerOrder.filter((id) => !includedByPeer.has(id));
  return roots.length > 0 ? roots : [...layerOrder];
}

type ScenarioSyncPlan =
  | { readonly kind: 'unsupported'; readonly reason: 'pure-chat' | 'no-backing-layers' }
  | { readonly kind: 'missing-layers'; readonly missingLayerIds: readonly LayerId[] }
  | { readonly kind: 'compile-error'; readonly code: string; readonly message: string }
  | {
      readonly kind: 'ready';
      readonly folded: FoldedLayerComposition;
      readonly payload: ScenarioLockPayload;
      readonly lockedFingerprint: string;
      readonly latestFingerprint: string;
      readonly isOutdated: boolean;
    };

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

interface TrailingLocalActionMerge {
  readonly actionId: string;
  readonly summaryForNextTurn: string;
  readonly stateMerge: JsonObject;
}

interface ForkCarryForwardRecords {
  readonly carriedScenarioLock?: ScenarioLockPayload;
  readonly carriedImageRegens: readonly StoryImageRegenPayload[];
  readonly trailingLocalActionMerges: readonly TrailingLocalActionMerge[];
}

/**
 * Scans post-anchor source events (`seq > forkAnchorSeq`) sliced off by `data.fork({ at })`
 * to preserve orthogonal session-level updates across branch regeneration:
 * 1. The latest synced `scenario-lock` (so regenerating a turn never reverts an in-place prompt sync).
 * 2. Any single-image `image-regen` records belonging to earlier turns (`< forkTurn`).
 * 3. Trailing post-turn `local-action` `stateMerge` toggles recorded after the latest turn ended.
 */
function collectForkCarryForwardRecords(
  input: Readonly<{
    readonly events: readonly SessionEvent[];
    readonly forkAnchorSeq: SessionSeq;
    readonly forkTurn: number;
    readonly isRoomTurnDispatch: boolean;
  }>,
): ForkCarryForwardRecords {
  const { events, forkAnchorSeq, forkTurn, isRoomTurnDispatch } = input;

  let carriedScenarioLock: ScenarioLockPayload | undefined;
  const carriedImageRegens: StoryImageRegenPayload[] = [];
  let maxTurnInSource = 0;
  let targetTurnEndSeq: SessionSeq | undefined;

  for (const evt of events) {
    if (isRoomTurnDispatch) {
      const roomTurnRec = parseCanonicalRoomTurnEvent(evt);
      if (roomTurnRec !== undefined) {
        if (roomTurnRec.roomTurn > maxTurnInSource) {
          maxTurnInSource = roomTurnRec.roomTurn;
        }
        if (roomTurnRec.roomTurn === forkTurn) {
          targetTurnEndSeq = roomTurnRec.seq;
        }
      }
    } else if (evt.type === 'turn/start') {
      if (evt.data.turn > maxTurnInSource) {
        maxTurnInSource = evt.data.turn;
      }
    } else if (evt.type === 'turn/end' && evt.data.turn === forkTurn) {
      targetTurnEndSeq = evt.seq;
    }

    if (evt.seq <= forkAnchorSeq) {
      continue;
    }

    const record = pluginRecordOf(evt);
    if (record === undefined) {
      continue;
    }

    if (record.type === PLUGIN_RECORD_TYPES.scenarioLock) {
      const parsed = parseScenarioLockPayload(record.data);
      if (parsed !== undefined) {
        carriedScenarioLock = parsed;
      }
    } else if (record.type === PLUGIN_RECORD_TYPES.imageRegen) {
      const parsed = storyImageRegenPayloadSchema.safeParse(record.data);
      if (parsed.success && parsed.data.turn !== undefined && parsed.data.turn < forkTurn) {
        carriedImageRegens.push(parsed.data);
      }
    }
  }

  const trailingLocalActionMerges: TrailingLocalActionMerge[] = [];
  if (forkTurn === maxTurnInSource && targetTurnEndSeq !== undefined) {
    for (const evt of events) {
      if (evt.seq <= targetTurnEndSeq) {
        continue;
      }
      const record = pluginRecordOf(evt);
      if (record === undefined || record.type !== PLUGIN_RECORD_TYPES.localAction) {
        continue;
      }
      if (!isPlainObject(record.data)) {
        continue;
      }
      const actionId = record.data['actionId'];
      const summaryForNextTurn = record.data['summaryForNextTurn'];
      const rawStateMerge = record.data['stateMerge'];
      if (
        typeof actionId !== 'string' ||
        typeof summaryForNextTurn !== 'string' ||
        rawStateMerge === undefined
      ) {
        continue;
      }
      const mergeRes = jsonObjectSchema.safeParse(rawStateMerge);
      if (!mergeRes.success) {
        continue;
      }
      trailingLocalActionMerges.push({
        actionId,
        summaryForNextTurn,
        stateMerge: mergeRes.data,
      });
    }
  }

  return {
    ...(carriedScenarioLock !== undefined ? { carriedScenarioLock } : {}),
    carriedImageRegens,
    trailingLocalActionMerges,
  };
}

interface LoreTickDiagnosticEntry {
  readonly activeLoreIds: readonly string[];
  readonly activeRuleIds: readonly string[];
  readonly triggerHits?: readonly TriggerHitTelemetry[];
  readonly budgetUsedTokens?: number;
  readonly budgetLimitTokens?: number;
  readonly droppedByBudgetIds?: readonly string[];
}

interface RequestHeaderDiagnosticSnapshot {
  readonly seq: number;
  readonly provider: string;
  readonly model: string;
  readonly temperature?: number;
  readonly maxTokens?: number;
  readonly reasoningEffort?: string;
}

interface ModelSelectionDiagnosticSnapshot {
  readonly seq: number;
  readonly provider: string;
  readonly model: string;
  readonly reasoningEffort?: string;
}

interface TurnEndDiagnosticEntry {
  readonly turn: number;
  readonly seq: number;
  readonly outcome: TurnOutcomeKind;
  readonly errorMessage?: string;
}

export interface TurnDiagnosticsExtra {
  readonly headerSnapshots: readonly RequestHeaderDiagnosticSnapshot[];
  readonly modelSelections: readonly ModelSelectionDiagnosticSnapshot[];
  readonly turnEndsByTurn: ReadonlyMap<number, TurnEndDiagnosticEntry>;
  readonly toolCallCountsByTurn: ReadonlyMap<number, number>;
  readonly assistantMessageTurns: ReadonlySet<number>;
  readonly visibleTextTurns: ReadonlySet<number>;
}

interface ObservedDiagnosticsSupplement extends TurnDiagnosticsExtra {
  readonly inheritedCount: number;
  readonly loreTicksByTurn: ReadonlyMap<number, LoreTickDiagnosticEntry>;
  readonly compactionSeqs: readonly number[];
  readonly fallbackCalls: readonly LlmCallRow[];
  readonly startedTurns: ReadonlySet<number>;
}

function findLatestAtOrBefore<T extends { readonly seq: number }>(
  items: readonly T[],
  seq: number,
): T | undefined {
  let matched: T | undefined;
  for (const item of items) {
    if (item.seq <= seq) {
      matched = item;
    } else {
      break;
    }
  }
  return matched;
}

function collectDiagnosticsSupplement(
  events: readonly SessionEvent[],
  inheritedCount: number,
): ObservedDiagnosticsSupplement {
  const loreTicksByTurn = new Map<number, LoreTickDiagnosticEntry>();
  const compactionSeqs: number[] = [];
  const fallbackCalls: LlmCallRow[] = [];
  const headerSnapshots: RequestHeaderDiagnosticSnapshot[] = [];
  const modelSelections: ModelSelectionDiagnosticSnapshot[] = [];
  const startedTurns = new Set<number>();
  const turnEndsByTurn = new Map<number, TurnEndDiagnosticEntry>();
  const toolCallCountsByTurn = new Map<number, number>();
  const assistantMessageTurns = new Set<number>();
  const visibleTextTurns = new Set<number>();

  for (const event of events) {
    const eventType: string = event.type;
    if (eventType === 'compaction/summary' || eventType === 'compaction/prune') {
      compactionSeqs.push(event.seq);
    }

    if (event.type === 'request/header') {
      const cfg = event.data.header.config;
      headerSnapshots.push({
        seq: event.seq,
        provider: cfg.provider,
        model: cfg.model,
        ...(cfg.temperature !== undefined ? { temperature: cfg.temperature } : {}),
        ...(cfg.maxTokens !== undefined ? { maxTokens: cfg.maxTokens } : {}),
        ...(cfg.reasoningEffort !== undefined ? { reasoningEffort: cfg.reasoningEffort } : {}),
      });
    } else if (event.type === 'model/selection') {
      modelSelections.push({
        seq: event.seq,
        provider: event.data.provider,
        model: event.data.model,
        ...(event.data.reasoningEffort !== undefined
          ? { reasoningEffort: event.data.reasoningEffort }
          : {}),
      });
    } else if (event.type === 'turn/start') {
      startedTurns.add(event.data.turn);
    } else if (event.type === 'tool/call') {
      toolCallCountsByTurn.set(
        event.data.turn,
        (toolCallCountsByTurn.get(event.data.turn) ?? 0) + 1,
      );
    } else if (event.type === 'assistant/message') {
      assistantMessageTurns.add(event.data.turn);
      if (extractTextContent(event.data.message.content).trim().length > 0) {
        visibleTextTurns.add(event.data.turn);
      }
      const usage = event.data.usage;
      fallbackCalls.push({
        seq: event.seq,
        turn: event.data.turn,
        step: event.data.step,
        provider: event.data.message.source.provider,
        model: event.data.message.source.model,
        input_tokens: usage?.inputTokens ?? 0,
        cache_read_tokens: usage?.cacheReadTokens ?? 0,
        cache_write_tokens: usage?.cacheWriteTokens ?? 0,
        output_tokens: usage?.outputTokens ?? 0,
        reasoning_tokens: usage?.reasoningTokens ?? 0,
      });
    } else if (event.type === 'turn/end') {
      const parsedOutcome = turnOutcomeKindSchema.safeParse(event.data.reason.kind);
      if (parsedOutcome.success) {
        const errorMessage =
          event.data.reason.kind === 'error' &&
          typeof event.data.reason.error.message === 'string' &&
          event.data.reason.error.message.trim().length > 0
            ? event.data.reason.error.message
            : undefined;
        turnEndsByTurn.set(event.data.turn, {
          turn: event.data.turn,
          seq: event.seq,
          outcome: parsedOutcome.data,
          ...(errorMessage !== undefined ? { errorMessage } : {}),
        });
      }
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
    headerSnapshots,
    modelSelections,
    startedTurns,
    turnEndsByTurn,
    toolCallCountsByTurn,
    assistantMessageTurns,
    visibleTextTurns,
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
  extra?: Readonly<TurnDiagnosticsExtra>,
): readonly TurnCacheDiagnostic[] {
  const sortedCalls = [...calls].sort((a, b) => a.seq - b.seq);
  const firstOwnCallSeq =
    inheritedCount > 0 ? sortedCalls.find((call) => call.seq >= inheritedCount)?.seq : undefined;
  const lastCallSeqByTurn = new Map<number, number>();
  for (const call of sortedCalls) {
    lastCallSeqByTurn.set(call.turn, call.seq);
  }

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
    const isLastCallOfTurn = lastCallSeqByTurn.get(call.turn) === call.seq;
    const activeHeader =
      extra !== undefined ? findLatestAtOrBefore(extra.headerSnapshots, call.seq) : undefined;
    const activeSelection =
      extra !== undefined ? findLatestAtOrBefore(extra.modelSelections, call.seq) : undefined;
    const reasoningEffort =
      activeHeader !== undefined &&
      (activeSelection === undefined || activeHeader.seq >= activeSelection.seq)
        ? activeHeader.reasoningEffort
        : (activeSelection?.reasoningEffort ?? activeHeader?.reasoningEffort);

    const turnEnd = isLastCallOfTurn ? extra?.turnEndsByTurn.get(call.turn) : undefined;
    const toolCallCount = isLastCallOfTurn ? extra?.toolCallCountsByTurn.get(call.turn) : undefined;
    const emptyVisibleOutput =
      isLastCallOfTurn &&
      extra !== undefined &&
      (extra.assistantMessageTurns.has(call.turn) || turnEnd?.outcome === 'max-tokens') &&
      !extra.visibleTextTurns.has(call.turn);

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
      ...(turnEnd !== undefined ? { turnOutcome: turnEnd.outcome } : {}),
      ...(turnEnd?.errorMessage !== undefined ? { errorMessage: turnEnd.errorMessage } : {}),
      ...(emptyVisibleOutput ? { emptyVisibleOutput: true } : {}),
      ...(toolCallCount !== undefined && toolCallCount > 0 ? { toolCallCount } : {}),
      ...(activeHeader?.temperature !== undefined ? { temperature: activeHeader.temperature } : {}),
      ...(activeHeader?.maxTokens !== undefined ? { maxTokens: activeHeader.maxTokens } : {}),
      ...(reasoningEffort !== undefined ? { reasoningEffort } : {}),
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
  readonly generationParams: LlmGenerationParamsStore;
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
    this.generationParams = new LlmGenerationParamsStore(this.deps.db);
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

  getGenerationParams(
    request: VirtualismRpcRequest<'models/getGenerationParams'>,
    signal: AbortSignal,
  ): VirtualismRpcResponse<'models/getGenerationParams'> {
    signal.throwIfAborted();
    return this.generationParams.resolveForSession(request.sessionId);
  }

  setGenerationParams(
    request: VirtualismRpcRequest<'models/setGenerationParams'>,
    signal: AbortSignal,
  ): VirtualismRpcResponse<'models/setGenerationParams'> {
    signal.throwIfAborted();
    if (request.scope === 'session') {
      if (request.sessionId === undefined) {
        throw new DomainError(
          'INVALID_GENERATION_PARAMS_SCOPE',
          'sessionId is required when setting session-scoped generation parameters',
        );
      }
      return this.generationParams.setSessionOverrides(request.sessionId, request.params);
    }
    return this.generationParams.setGlobalDefaults(request.params, request.sessionId);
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

  /**
   * Resolves the canonical sibling `fork_anchor_seq` for `(sessionId, turn)` by walking
   * strictly along ancestors that did not diverge before `turn`. This keeps nested swipes
   * in the same sibling group even when carry-forward records sit between the inherited
   * prefix and `turn/start { turn }`.
   */
  private findInheritedForkAnchorSeq(
    sessionId: SessionId,
    lineageRootId: SessionId,
    turn: number,
  ): SessionSeq | undefined {
    let cursorId: SessionId | null = sessionId;
    const visited = new Set<SessionId>();
    while (cursorId !== null && !visited.has(cursorId)) {
      visited.add(cursorId);
      const cursorNode = this.getBranchNode(cursorId);
      if (cursorNode !== undefined && cursorNode.fork_turn === turn) {
        return cursorNode.fork_anchor_seq;
      }
      const anchorRaw = this.deps.db.db
        .prepare(
          `SELECT fork_anchor_seq
           FROM branch_fork_anchors
           WHERE lineage_root_id = ? AND fork_turn = ? AND session_id = ?
           LIMIT 1`,
        )
        .get(lineageRootId, turn, cursorId);
      if (anchorRaw !== undefined) {
        return anchorSeqOnlyRowSchema.parse(anchorRaw).fork_anchor_seq;
      }
      if (cursorNode === undefined || cursorNode.fork_turn < turn) {
        break;
      }
      cursorId = cursorNode.parent_session_id;
    }
    return undefined;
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

  private async readSessionScenarioLock(
    sessionId: SessionId,
    signal: AbortSignal,
  ): Promise<ScenarioLockPayload | undefined> {
    const liveSession = this.deps.sessions.get(sessionId);
    if (liveSession !== undefined) {
      return this.deps.prompts.scenarioStateOf(liveSession) ?? undefined;
    }
    try {
      const observed = await this.deps.sessionQuery.observeSession(sessionId, { signal });
      try {
        return findLatestScenarioLock(observed.events);
      } finally {
        observed[Symbol.dispose]();
      }
    } catch (err: unknown) {
      if (signal.aborted) {
        throw err;
      }
      return undefined;
    }
  }

  private resolveScenarioSyncPlan(lock: Readonly<ScenarioLockPayload>): ScenarioSyncPlan {
    if (isPureNativeChatLock(lock)) {
      return { kind: 'unsupported', reason: 'pure-chat' };
    }

    const lookup = (id: LayerId): PromptLayerDef | undefined => this.resolveLayerById(id);
    const scenarioLayerRes = layerIdSchema.safeParse(lock.scenarioId);
    const scenarioLayer = scenarioLayerRes.success ? lookup(scenarioLayerRes.data) : undefined;
    const lockOrder = lock.layerOrder;

    let entryLayerIds: readonly LayerId[];
    if (
      scenarioLayer !== undefined &&
      (isTopLevelProject(scenarioLayer) ||
        lockOrder === undefined ||
        lockOrder.length === 0 ||
        lockOrder[lockOrder.length - 1] === scenarioLayer.id)
    ) {
      // Single top-level project/entry layer: re-linearizing from it picks up added or removed `includes`.
      entryLayerIds = [scenarioLayer.id];
    } else if (lockOrder !== undefined && lockOrder.length > 0) {
      const missingInOrder: LayerId[] = [];
      for (const id of lockOrder) {
        if (lookup(id) === undefined) {
          missingInOrder.push(id);
        }
      }
      if (missingInOrder.length > 0) {
        return { kind: 'missing-layers', missingLayerIds: missingInOrder };
      }
      entryLayerIds = deriveRootEntryLayerIdsFromOrder(lockOrder, lookup);
    } else if (scenarioLayerRes.success) {
      return { kind: 'missing-layers', missingLayerIds: [scenarioLayerRes.data] };
    } else {
      return { kind: 'unsupported', reason: 'no-backing-layers' };
    }

    const missingTransitive = collectMissingTransitiveLayerIds(entryLayerIds, lookup);
    if (missingTransitive.length > 0) {
      return { kind: 'missing-layers', missingLayerIds: missingTransitive };
    }

    let linearized: readonly PromptLayerDef[];
    try {
      linearized = linearizeLayerIncludes(entryLayerIds, lookup);
    } catch (err: unknown) {
      const code = err instanceof DomainError ? err.code : 'LAYER_LINEARIZE_FAILED';
      const message = err instanceof Error ? err.message : String(err);
      return { kind: 'compile-error', code, message };
    }

    const folded = foldLayerStack(linearized);
    let compiled = this.deps.prompts.compileLayerStackLock({
      folded,
      primaryScenarioId: lock.scenarioId,
      ...(lock.selectedOpening !== undefined ? { openingId: lock.selectedOpening.id } : {}),
    });
    // Ongoing sessions already passed Turn 0; fall back gracefully if the original opening was renamed/removed.
    if (!compiled.ok && compiled.error.code === 'MISSING_OPENING') {
      compiled = this.deps.prompts.compileLayerStackLock({
        folded,
        primaryScenarioId: lock.scenarioId,
      });
    }
    if (!compiled.ok) {
      return {
        kind: 'compile-error',
        code: compiled.error.code,
        message: compiled.error.message,
      };
    }

    const lockedFingerprint = computeScenarioSyncFingerprint(lock);
    const latestFingerprint = computeScenarioSyncFingerprint(compiled.payload);

    return {
      kind: 'ready',
      folded,
      payload: compiled.payload,
      lockedFingerprint,
      latestFingerprint,
      isOutdated: lockedFingerprint !== latestFingerprint,
    };
  }

  async getScenarioSyncStatus(
    request: VirtualismRpcRequest<'sessions/getScenarioSyncStatus'>,
    signal: AbortSignal,
  ): Promise<VirtualismRpcResponse<'sessions/getScenarioSyncStatus'>> {
    signal.throwIfAborted();

    const currentLock = await this.readSessionScenarioLock(request.sessionId, signal);
    signal.throwIfAborted();
    if (currentLock === undefined) {
      return {
        sessionId: request.sessionId,
        canSync: false,
        isOutdated: false,
      };
    }

    const plan = this.resolveScenarioSyncPlan(currentLock);
    switch (plan.kind) {
      case 'unsupported':
        return {
          sessionId: request.sessionId,
          canSync: false,
          isOutdated: false,
        };
      case 'missing-layers':
        return {
          sessionId: request.sessionId,
          canSync: false,
          isOutdated: false,
          scenarioId: String(currentLock.scenarioId),
          ...(currentLock.layerOrder !== undefined
            ? { layerOrder: [...currentLock.layerOrder] }
            : {}),
          missingLayerIds: [...plan.missingLayerIds],
        };
      case 'compile-error':
        return {
          sessionId: request.sessionId,
          canSync: false,
          isOutdated: false,
          scenarioId: String(currentLock.scenarioId),
          ...(currentLock.layerOrder !== undefined
            ? { layerOrder: [...currentLock.layerOrder] }
            : {}),
        };
      case 'ready':
        return {
          sessionId: request.sessionId,
          canSync: true,
          isOutdated: plan.isOutdated,
          scenarioId: String(currentLock.scenarioId),
          layerOrder: [...plan.folded.layerOrder],
          lockedFingerprint: plan.lockedFingerprint,
          latestFingerprint: plan.latestFingerprint,
        };
      default:
        return assertNever(plan);
    }
  }

  async syncScenarioPrompt(
    request: VirtualismRpcRequest<'sessions/syncScenarioPrompt'>,
    signal: AbortSignal,
  ): Promise<VirtualismRpcResponse<'sessions/syncScenarioPrompt'>> {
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
    signal.throwIfAborted();

    const currentLock = this.deps.prompts.scenarioStateOf(session);
    if (currentLock === null) {
      throw new DomainError(
        'SCENARIO_LOCK_NOT_FOUND',
        `Session "${request.sessionId}" does not have a locked scenario to sync`,
      );
    }

    const plan = this.resolveScenarioSyncPlan(currentLock);
    switch (plan.kind) {
      case 'unsupported':
        throw new DomainError(
          'SCENARIO_SYNC_UNSUPPORTED',
          `Session "${request.sessionId}" is not backed by workspace prompt layers`,
        );
      case 'missing-layers':
        throw new DomainError(
          'LAYER_NOT_FOUND',
          `Cannot sync session "${request.sessionId}": missing layer(s) ${plan.missingLayerIds.join(', ')}`,
        );
      case 'compile-error':
        throw new DomainError(plan.code, plan.message);
      case 'ready':
        break;
      default:
        return assertNever(plan);
    }

    if (!plan.isOutdated) {
      return {
        sessionId: request.sessionId,
        updated: false,
        scenarioId: String(plan.payload.scenarioId),
        layerOrder: [...plan.folded.layerOrder],
        activeToolNames: [...plan.folded.activeToolNames],
        fingerprint: plan.latestFingerprint,
      };
    }

    const isMultiActor = currentLock.mode === 'multi-agent' || plan.payload.mode === 'multi-agent';
    let actorEntries: Array<readonly [CharacterId, SessionId]> = [];
    if (isMultiActor) {
      const committedEvents = await session.readEvents();
      signal.throwIfAborted();
      actorEntries = [...collectActorChildSessionsFromEvents(committedEvents).entries()].sort(
        ([actorA], [actorB]) => compareUtf16(actorA, actorB),
      );
    }

    // `plugin:virtualism/scenario-lock` is an ignorable non-surface record and can be
    // committed orthogonally without interrupting any active turn.
    const updatedParentLock: ScenarioLockPayload = {
      ...plan.payload,
      preserveWorldState: true,
    };
    appendPluginRecord(session, PLUGIN_RECORD_TYPES.scenarioLock, updatedParentLock);
    await this.deps.sessions.flush(session);
    signal.throwIfAborted();

    for (const [actorId, childSessionId] of actorEntries) {
      signal.throwIfAborted();
      let childCompiled = this.deps.prompts.compileLayerStackLock({
        folded: plan.folded,
        primaryScenarioId: currentLock.scenarioId,
        actorFilter: actorId,
        roomParentSessionId: request.sessionId,
        ...(updatedParentLock.selectedOpening !== undefined
          ? { openingId: updatedParentLock.selectedOpening.id }
          : {}),
      });
      if (!childCompiled.ok && childCompiled.error.code === 'MISSING_OPENING') {
        childCompiled = this.deps.prompts.compileLayerStackLock({
          folded: plan.folded,
          primaryScenarioId: currentLock.scenarioId,
          actorFilter: actorId,
          roomParentSessionId: request.sessionId,
        });
      }
      if (!childCompiled.ok) {
        throw new DomainError(childCompiled.error.code, childCompiled.error.message);
      }

      const childLock: ScenarioLockPayload = {
        ...childCompiled.payload,
        preserveWorldState: true,
      };

      const liveChildSession = this.deps.sessions.get(childSessionId);
      if (liveChildSession !== undefined) {
        appendPluginRecord(liveChildSession, PLUGIN_RECORD_TYPES.scenarioLock, childLock);
        await this.deps.sessions.flush(liveChildSession);
      } else {
        const agentOptions = this.buildLiveAgentOptions();
        const resumedChild = await this.deps.agents.resume({
          resumeSessionId: childSessionId,
          ...(agentOptions !== undefined ? { agentOptions } : {}),
          setup: (agentCtx) => {
            VirtualismBranchOrchestrator.maybeInstallModelSelection(agentCtx);
          },
          signal,
        });
        try {
          appendPluginRecord(
            resumedChild.agent.session,
            PLUGIN_RECORD_TYPES.scenarioLock,
            childLock,
          );
          await this.deps.sessions.flush(resumedChild.agent.session);
        } finally {
          await resumedChild.dispose();
        }
      }
    }

    return {
      sessionId: request.sessionId,
      updated: true,
      scenarioId: String(plan.payload.scenarioId),
      layerOrder: [...plan.folded.layerOrder],
      activeToolNames: [...plan.folded.activeToolNames],
      fingerprint: plan.latestFingerprint,
    };
  }

  async regenerateStoryImage(
    request: VirtualismRpcRequest<'sessions/regenerateStoryImage'>,
    signal: AbortSignal,
  ): Promise<VirtualismRpcResponse<'sessions/regenerateStoryImage'>> {
    signal.throwIfAborted();

    const imageGen = this.deps.getImageGen?.() ?? this.deps.imageGen;
    if (imageGen === undefined) {
      throw new DomainError('IMAGE_GEN_UNAVAILABLE', 'Image generation service is not available');
    }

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
    signal.throwIfAborted();

    const currentLock = this.deps.prompts.scenarioStateOf(session);
    const imageGenCap = readImageGenCapability(currentLock?.capabilities);

    const aspectRatio: ImageAspectRatio =
      request.aspectRatio ?? imageGenCap.defaultAspectRatio ?? '16:9';
    const cleanPrompt = request.prompt.trim();
    const cleanNegative =
      request.negativePrompt !== undefined && request.negativePrompt.trim().length > 0
        ? request.negativePrompt.trim()
        : undefined;
    const cleanLabel =
      request.label !== undefined && request.label.trim().length > 0
        ? request.label.trim()
        : undefined;

    const trimmedStyle = imageGenCap.stylePrompt?.trim();
    const finalPrompt =
      trimmedStyle !== undefined && trimmedStyle.length > 0 && !cleanPrompt.startsWith(trimmedStyle)
        ? `${trimmedStyle}, ${cleanPrompt}`
        : cleanPrompt;

    const committedEvents = await session.readEvents();
    signal.throwIfAborted();

    const lineage = resolveStoryImageRegenLineage(committedEvents, request.targetUri);
    const { rootUri } = lineage;

    const effectiveActors: readonly string[] | undefined =
      request.actors !== undefined
        ? normalizeImageActorQueries(request.actors)
        : lineage.inheritedActors !== undefined
          ? normalizeImageActorQueries(lineage.inheritedActors)
          : undefined;
    const effectiveReferenceAssets: readonly AssetUri[] | undefined =
      request.referenceAssets !== undefined
        ? normalizeImageReferenceAssets(request.referenceAssets)
        : lineage.inheritedReferenceAssets !== undefined
          ? normalizeImageReferenceAssets(lineage.inheritedReferenceAssets)
          : undefined;

    const resolvedRefs = resolveImageReferenceAssets({
      ...(effectiveActors !== undefined ? { actors: effectiveActors } : {}),
      ...(effectiveReferenceAssets !== undefined
        ? { referenceAssets: effectiveReferenceAssets }
        : {}),
      ...(currentLock?.characterSnapshots !== undefined
        ? { characterSnapshots: currentLock.characterSnapshots }
        : {}),
    });
    if (!resolvedRefs.ok) {
      throw new DomainError(resolvedRefs.code, resolvedRefs.message);
    }
    const parsedRefs = resolvedRefs.referenceAssets;

    // Intentionally omit `projectId` so regenerated story CGs remain in runtime CAS
    // (`cas://sha256/...`) and never pollute authored project `assets/`.
    const output = await imageGen.generate(
      {
        prompt: finalPrompt,
        ...(cleanNegative !== undefined ? { negativePrompt: cleanNegative } : {}),
        aspectRatio,
        ...(parsedRefs !== undefined ? { referenceAssets: parsedRefs } : {}),
        ...(imageGenCap.routeId !== undefined ? { routeId: imageGenCap.routeId } : {}),
        ...(cleanLabel !== undefined ? { label: cleanLabel } : {}),
        tags: ['story-cg', 'story-cg-regen'],
      },
      signal,
    );
    signal.throwIfAborted();

    const nextUri = parseCasAssetUri(output.asset.uri);
    const payload: StoryImageRegenPayload = {
      schemaVersion: 1,
      rootUri,
      previousUri: request.targetUri,
      uri: nextUri,
      prompt: cleanPrompt,
      ...(cleanNegative !== undefined ? { negativePrompt: cleanNegative } : {}),
      aspectRatio: output.aspectRatio,
      ...(cleanLabel !== undefined ? { label: cleanLabel } : {}),
      ...(effectiveActors !== undefined ? { actors: effectiveActors } : {}),
      ...(effectiveReferenceAssets !== undefined
        ? { referenceAssets: effectiveReferenceAssets }
        : {}),
      routeId: output.routeId,
      model: output.model,
      ...(request.turn !== undefined ? { turn: request.turn } : {}),
      createdAtMs: Date.now(),
    };

    appendPluginRecord(session, PLUGIN_RECORD_TYPES.imageRegen, payload);
    await this.deps.sessions.flush(session);
    signal.throwIfAborted();

    const responseActors =
      effectiveActors !== undefined && effectiveActors.length > 0
        ? [...effectiveActors]
        : undefined;
    const responseReferenceAssets =
      effectiveReferenceAssets !== undefined && effectiveReferenceAssets.length > 0
        ? [...effectiveReferenceAssets]
        : undefined;

    return {
      sessionId: request.sessionId,
      rootUri,
      previousUri: request.targetUri,
      uri: nextUri,
      prompt: cleanPrompt,
      ...(cleanNegative !== undefined ? { negativePrompt: cleanNegative } : {}),
      aspectRatio: output.aspectRatio,
      ...(cleanLabel !== undefined ? { label: cleanLabel } : {}),
      ...(responseActors !== undefined ? { actors: responseActors } : {}),
      ...(responseReferenceAssets !== undefined
        ? { referenceAssets: responseReferenceAssets }
        : {}),
      routeId: output.routeId,
      model: output.model,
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
      ...(request.stateMerge !== undefined ? { stateMerge: request.stateMerge } : {}),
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
    let carryForward: ForkCarryForwardRecords = {
      carriedImageRegens: [],
      trailingLocalActionMerges: [],
    };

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

      carryForward = collectForkCarryForwardRecords({
        events: observed.events,
        forkAnchorSeq,
        forkTurn: turn,
        isRoomTurnDispatch,
      });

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

    const childSession = childHandle.agent.session;
    let appendedCarryForward = false;

    if (carryForward.carriedScenarioLock !== undefined) {
      appendPluginRecord(childSession, PLUGIN_RECORD_TYPES.scenarioLock, {
        ...carryForward.carriedScenarioLock,
        preserveWorldState: true,
      });
      appendedCarryForward = true;
    }

    for (const imgRegen of carryForward.carriedImageRegens) {
      appendPluginRecord(childSession, PLUGIN_RECORD_TYPES.imageRegen, imgRegen);
      appendedCarryForward = true;
    }

    for (const trailing of carryForward.trailingLocalActionMerges) {
      const current = this.deps.worldStateHandle.stateOf(childSession);
      const lockForContract = this.deps.prompts.scenarioStateOf(childSession);
      const contract = lockForContract?.mergedStateContract ?? current.contract;
      const merged = mergeWorldState(current.worldState, trailing.stateMerge, contract, {
        allowSecretWrites: false,
      });
      const nextPendingSummaries = [...current.pendingSummaries, trailing.summaryForNextTurn];
      appendPluginRecord(childSession, PLUGIN_RECORD_TYPES.localAction, {
        actionId: trailing.actionId,
        summaryForNextTurn: trailing.summaryForNextTurn,
        stateMerge: trailing.stateMerge,
        worldState: merged.nextState,
        a2uiSurfaces: current.a2uiSurfaces,
        pendingSummaries: nextPendingSummaries,
      });
      appendedCarryForward = true;
    }

    if (appendedCarryForward) {
      await this.deps.sessions.flush(childSession);
      signal.throwIfAborted();
    }

    const nowMs = Date.now();
    const { lineageRootId, siblingAnchorSeq } = this.deps.db.withTransaction((db) => {
      const existingSource = this.getBranchNode(sessionId);
      const sourceCreatedAt = existingSource?.created_at_ms ?? Math.max(0, nowMs - 1);
      const rootId = existingSource?.lineage_root_id ?? sessionId;
      const resolvedSiblingAnchorSeq =
        this.findInheritedForkAnchorSeq(sessionId, rootId, turn) ?? forkAnchorSeq;

      if (existingSource === undefined) {
        db.prepare(
          `INSERT INTO branch_nodes (session_id, lineage_root_id, parent_session_id, fork_turn, fork_anchor_seq, created_at_ms)
           VALUES (?, ?, NULL, 0, 0, ?)`,
        ).run(sessionId, rootId, sourceCreatedAt);
      }

      db.prepare(
        `INSERT INTO branch_nodes (session_id, lineage_root_id, parent_session_id, fork_turn, fork_anchor_seq, created_at_ms)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(childSessionId, rootId, sessionId, turn, resolvedSiblingAnchorSeq, nowMs);

      db.prepare(
        `INSERT OR IGNORE INTO branch_fork_anchors (lineage_root_id, fork_turn, fork_anchor_seq, session_id, created_at_ms)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(rootId, turn, resolvedSiblingAnchorSeq, sessionId, sourceCreatedAt);

      db.prepare(
        `INSERT OR IGNORE INTO branch_fork_anchors (lineage_root_id, fork_turn, fork_anchor_seq, session_id, created_at_ms)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(rootId, turn, resolvedSiblingAnchorSeq, childSessionId, nowMs);

      const parentMeta =
        this.getSessionCatalogMetaRow(sessionId) ??
        (rootId !== sessionId ? this.getSessionCatalogMetaRow(rootId) : undefined);
      const inheritedScenarioId = parentMeta?.scenario_id ?? sourceScenarioId ?? null;
      const inheritedPinned = parentMeta?.pinned ?? 0;
      const inheritedBookmarked = parentMeta?.bookmarked ?? 0;
      const inheritedArchived = parentMeta?.archived ?? 0;
      const inheritedCustomTitle = parentMeta?.custom_title ?? null;
      const inheritedClusterLabel = parentMeta?.cluster_label ?? null;
      if (parentMeta !== undefined || inheritedScenarioId !== null) {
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
           VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?)
           ON CONFLICT(session_id) DO UPDATE SET
             pinned = excluded.pinned,
             bookmarked = excluded.bookmarked,
             archived = excluded.archived,
             custom_title = COALESCE(session_catalog_meta.custom_title, excluded.custom_title),
             cluster_label = COALESCE(session_catalog_meta.cluster_label, excluded.cluster_label),
             scenario_id = COALESCE(session_catalog_meta.scenario_id, excluded.scenario_id),
             updated_at_ms = excluded.updated_at_ms`,
        ).run(
          childSessionId,
          inheritedPinned,
          inheritedBookmarked,
          inheritedArchived,
          inheritedCustomTitle,
          inheritedClusterLabel,
          inheritedScenarioId,
          nowMs,
        );
      }

      // Inherit parent session's custom request parameters before dispatching the forked turn.
      this.generationParams.copySessionOverridesInTx(db, sessionId, childSessionId);

      return { lineageRootId: rootId, siblingAnchorSeq: resolvedSiblingAnchorSeq };
    });

    if (isRoomTurnDispatch) {
      if (this.multiActorRoomForkHook !== undefined) {
        await this.multiActorRoomForkHook({
          sourceRoomSessionId: sessionId,
          forkedRoomSession: childSession,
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
          forkedRoomSession: childSession,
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
      forkAnchorSeq: siblingAnchorSeq,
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

    let forkAnchorSeq: SessionSeq | undefined = this.findInheritedForkAnchorSeq(
      request.sessionId,
      lineageRootId,
      request.turn,
    );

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
      headerSnapshots: [],
      modelSelections: [],
      startedTurns: new Set(),
      turnEndsByTurn: new Map(),
      toolCallCountsByTurn: new Map(),
      assistantMessageTurns: new Set(),
      visibleTextTurns: new Set(),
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
    const mergedCallsBySeq = new Map<number, LlmCallRow>();
    for (const liveCall of supplement.fallbackCalls) {
      mergedCallsBySeq.set(liveCall.seq, liveCall);
    }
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

          // Union SQLite rows with live in-memory calls by `seq`, preferring SQLite when
          // persisted while preserving newer live steps not yet flushed asynchronously.
          for (const raw of callRowsRaw) {
            const sqliteCall = llmCallRowSchema.parse(raw);
            mergedCallsBySeq.set(sqliteCall.seq, sqliteCall);
          }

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

    // Synthesize a 0-token diagnostic row for any turn that started and ended without
    // committing any `llm_calls` row (e.g., pre-response network/API errors or early aborts)
    // so failed turns always surface in the Debug Observability panel.
    const turnsWithCalls = new Set<number>();
    for (const call of mergedCallsBySeq.values()) {
      turnsWithCalls.add(call.turn);
    }
    for (const [turn, turnEnd] of supplement.turnEndsByTurn.entries()) {
      if (!supplement.startedTurns.has(turn) || turnsWithCalls.has(turn)) {
        continue;
      }
      const latestHeader = findLatestAtOrBefore(supplement.headerSnapshots, turnEnd.seq);
      const latestSelection = findLatestAtOrBefore(supplement.modelSelections, turnEnd.seq);
      const route =
        latestHeader !== undefined &&
        (latestSelection === undefined || latestHeader.seq >= latestSelection.seq)
          ? latestHeader
          : latestSelection;
      mergedCallsBySeq.set(turnEnd.seq, {
        seq: turnEnd.seq,
        turn,
        step: 1,
        provider: route?.provider ?? 'unknown',
        model: route?.model ?? 'unknown',
        input_tokens: 0,
        cache_read_tokens: 0,
        cache_write_tokens: 0,
        output_tokens: 0,
        reasoning_tokens: 0,
      });
      turnsWithCalls.add(turn);
    }

    const calls = [...mergedCallsBySeq.values()].sort((a, b) => a.seq - b.seq);

    const diagnostics = computeTurnCacheDiagnostics(
      calls,
      inheritedCount,
      [...compactionSeqSet].sort((a, b) => a - b),
      supplement.loreTicksByTurn,
      supplement,
    );

    return {
      sessionId: request.sessionId,
      diagnostics: [...diagnostics],
    };
  }

  private queryBranchLineageMap(
    sessionIds?: readonly SessionId[],
  ): ReadonlyMap<SessionId, BranchLineageRow> {
    const map = new Map<SessionId, BranchLineageRow>();
    if (sessionIds === undefined) {
      const rows = this.deps.db.db
        .prepare(
          `SELECT session_id, lineage_root_id, parent_session_id
           FROM branch_nodes
           ORDER BY session_id ASC`,
        )
        .all();
      for (const raw of rows) {
        const parsed = branchLineageRowSchema.parse(raw);
        map.set(parsed.session_id, parsed);
      }
      return map;
    }

    if (sessionIds.length === 0) {
      return map;
    }

    const placeholders = sessionIds.map(() => '?').join(', ');
    const rows = this.deps.db.db
      .prepare(
        `SELECT session_id, lineage_root_id, parent_session_id
         FROM branch_nodes
         WHERE session_id IN (${placeholders})
         ORDER BY session_id ASC`,
      )
      .all(...sessionIds);
    for (const raw of rows) {
      const parsed = branchLineageRowSchema.parse(raw);
      map.set(parsed.session_id, parsed);
    }
    return map;
  }

  private resolveKnownScenariosByLineageRoot(
    lineageById: ReadonlyMap<SessionId, BranchLineageRow>,
    existingById: ReadonlyMap<SessionId, SessionCatalogMetaRow>,
  ): Map<SessionId, string> {
    const known = new Map<SessionId, string>();
    const missingRoots = new Set<SessionId>();

    for (const lineage of lineageById.values()) {
      const rootId = lineage.lineage_root_id;
      const existingScenario =
        existingById.get(lineage.session_id)?.scenario_id ??
        existingById.get(rootId)?.scenario_id ??
        null;
      if (existingScenario !== null && existingScenario.trim().length > 0) {
        known.set(rootId, existingScenario.trim());
      } else {
        missingRoots.add(rootId);
      }
    }

    const unresolvedRoots = [...missingRoots].filter((rootId) => !known.has(rootId));
    if (unresolvedRoots.length > 0) {
      const placeholders = unresolvedRoots.map(() => '?').join(', ');
      const joinedRows = this.deps.db.db
        .prepare(
          `SELECT n.lineage_root_id, m.scenario_id
           FROM branch_nodes n
           INNER JOIN session_catalog_meta m ON m.session_id = n.session_id
           WHERE n.lineage_root_id IN (${placeholders}) AND m.scenario_id IS NOT NULL
           ORDER BY m.updated_at_ms DESC, n.session_id ASC`,
        )
        .all(...unresolvedRoots);
      for (const raw of joinedRows) {
        const parsed = lineageScenarioRowSchema.safeParse(raw);
        if (parsed.success && !known.has(parsed.data.lineage_root_id)) {
          known.set(parsed.data.lineage_root_id, parsed.data.scenario_id.trim());
        }
      }

      const stillUnresolved = unresolvedRoots.filter((rootId) => !known.has(rootId));
      if (stillUnresolved.length > 0) {
        const rootPlaceholders = stillUnresolved.map(() => '?').join(', ');
        const rootRows = this.deps.db.db
          .prepare(
            `SELECT session_id AS lineage_root_id, scenario_id
             FROM session_catalog_meta
             WHERE session_id IN (${rootPlaceholders}) AND scenario_id IS NOT NULL`,
          )
          .all(...stillUnresolved);
        for (const raw of rootRows) {
          const parsed = lineageScenarioRowSchema.safeParse(raw);
          if (parsed.success && !known.has(parsed.data.lineage_root_id)) {
            known.set(parsed.data.lineage_root_id, parsed.data.scenario_id.trim());
          }
        }
      }
    }

    return known;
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
      const lineageById = this.queryBranchLineageMap();
      const items: SessionCatalogMeta[] = [];
      const seenIds = new Set<SessionId>();
      for (const raw of rawRows) {
        const row = sessionCatalogMetaRowSchema.parse(raw);
        seenIds.add(row.session_id);
        items.push(mapSessionCatalogMetaRow(row, lineageById.get(row.session_id)));
      }
      for (const lineage of lineageById.values()) {
        if (!seenIds.has(lineage.session_id)) {
          items.push(synthesizeCatalogMetaFromBranchLineage(lineage));
        }
      }
      return { items };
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

    const lineageById = this.queryBranchLineageMap(uniqueIds);
    const knownScenarioByLineageRoot = this.resolveKnownScenariosByLineageRoot(
      lineageById,
      existingById,
    );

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

      const lineage = lineageById.get(sessionId);
      if (discoveredScenarioId === undefined && lineage !== undefined) {
        discoveredScenarioId = knownScenarioByLineageRoot.get(lineage.lineage_root_id);
      }

      if (discoveredScenarioId === undefined) {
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
        if (lineage !== undefined && !knownScenarioByLineageRoot.has(lineage.lineage_root_id)) {
          knownScenarioByLineageRoot.set(lineage.lineage_root_id, discoveredScenarioId);
        }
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

    const items: SessionCatalogMeta[] = [];
    const seenIds = new Set<SessionId>();
    for (const row of finalRows) {
      seenIds.add(row.session_id);
      items.push(mapSessionCatalogMetaRow(row, lineageById.get(row.session_id)));
    }
    for (const sessionId of uniqueIds) {
      if (seenIds.has(sessionId)) {
        continue;
      }
      const lineage = lineageById.get(sessionId);
      if (lineage !== undefined) {
        items.push(synthesizeCatalogMetaFromBranchLineage(lineage));
      }
    }

    return { items };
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

    const { persisted, sourceLineage } = this.deps.db.withTransaction((db) => {
      const sourceNode = this.getBranchNode(request.sessionId);
      const lineageMembers = new Set<SessionId>([request.sessionId]);
      if (sourceNode !== undefined) {
        const memberRows = db
          .prepare(
            `SELECT n.session_id
             FROM branch_nodes n
             LEFT JOIN session_catalog_meta m ON m.session_id = n.session_id
             WHERE n.lineage_root_id = ? AND COALESCE(m.deleted, 0) = 0`,
          )
          .all(sourceNode.lineage_root_id);
        for (const raw of memberRows) {
          lineageMembers.add(sessionIdOnlyRowSchema.parse(raw).session_id);
        }
      }

      const targetIds = [...lineageMembers];
      const existing = this.getSessionCatalogMetaRow(request.sessionId);

      // Resolve lineage baseline from the most recently updated non-deleted member so updating
      // any branch heals pre-existing sibling drift without clobbering untouched lineage fields.
      let baselineMeta = existing;
      let fallbackScenarioId = existing?.scenario_id ?? null;
      if (targetIds.length > 1) {
        const placeholders = targetIds.map(() => '?').join(', ');
        const memberMetaRows = db
          .prepare(
            `SELECT session_id, pinned, bookmarked, archived, deleted, custom_title, cluster_label, scenario_id, updated_at_ms
             FROM session_catalog_meta
             WHERE session_id IN (${placeholders}) AND deleted = 0`,
          )
          .all(...targetIds)
          .map((raw) => sessionCatalogMetaRowSchema.parse(raw));
        for (const row of memberMetaRows) {
          if (fallbackScenarioId === null && row.scenario_id !== null) {
            fallbackScenarioId = row.scenario_id;
          }
          if (baselineMeta === undefined || row.updated_at_ms > baselineMeta.updated_at_ms) {
            baselineMeta = row;
          }
        }
      }

      const nextPinned =
        request.pinned !== undefined ? (request.pinned ? 1 : 0) : (baselineMeta?.pinned ?? 0);
      const nextBookmarked =
        request.bookmarked !== undefined
          ? request.bookmarked
            ? 1
            : 0
          : (baselineMeta?.bookmarked ?? 0);
      const nextArchived =
        request.archived !== undefined ? (request.archived ? 1 : 0) : (baselineMeta?.archived ?? 0);

      const nextCustomTitle =
        request.customTitle === undefined
          ? (baselineMeta?.custom_title ?? null)
          : request.customTitle === null || request.customTitle.trim().length === 0
            ? null
            : request.customTitle.trim();

      const nextClusterLabel =
        request.clusterLabel === undefined
          ? (baselineMeta?.cluster_label ?? null)
          : request.clusterLabel === null || request.clusterLabel.trim().length === 0
            ? null
            : request.clusterLabel.trim();

      const nextScenarioId =
        baselineMeta?.scenario_id ?? fallbackScenarioId ?? liveScenarioId ?? null;

      const upsertStmt = db.prepare(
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
      );

      for (const targetId of targetIds) {
        const targetDeleted = targetId === request.sessionId ? (existing?.deleted ?? 0) : 0;
        upsertStmt.run(
          targetId,
          nextPinned,
          nextBookmarked,
          nextArchived,
          targetDeleted,
          nextCustomTitle,
          nextClusterLabel,
          nextScenarioId,
          nowMs,
        );
      }

      const updated = this.getSessionCatalogMetaRow(request.sessionId);
      if (updated === undefined) {
        throw new DomainError(
          'SESSION_CATALOG_WRITE_FAILED',
          `Failed to persist catalog metadata for session "${request.sessionId}"`,
        );
      }
      return {
        persisted: updated,
        sourceLineage:
          sourceNode !== undefined
            ? {
                session_id: sourceNode.session_id,
                lineage_root_id: sourceNode.lineage_root_id,
                parent_session_id: sourceNode.parent_session_id,
              }
            : undefined,
      };
    });

    return {
      meta: mapSessionCatalogMetaRow(persisted, sourceLineage),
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
      this.generationParams.deleteSessionOverridesInTx(db, uniqueIds);
    });

    return {
      deletedIds: uniqueIds,
    };
  }
}
