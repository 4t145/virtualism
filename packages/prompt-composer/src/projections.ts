import type { SessionEvent, SessionSeq } from '@deepseek-ai/dsh-session';
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection';
import '@deepseek-ai/dsh-session-projection/types';
import { pluginRecordOf } from '@deepseek-ai/dsh-session-store';
import {
  type CharacterDef,
  type CharacterId,
  characterDefSchema,
  characterIdSchema,
  invariant,
  isPlainObject,
  type JsonObject,
  jsonObjectSchema,
  jsonValueSchema,
  type LayerId,
  type LoreTickPayload,
  layerIdSchema,
  type NarrativeSegment,
  PLUGIN_RECORD_TYPES,
  type ResolvedLayerTrigger,
  resolvedLayerTriggerSchema,
  type SandboxMechanicScriptDef,
  type SandboxPermissionsDef,
  type SandboxUiSurfaceDef,
  type ScenarioLockPayload,
  type StickyEntryTimer,
  type StudioSessionLockPayload,
  sandboxMechanicScriptDefSchema,
  sandboxPermissionsDefSchema,
  sandboxUiSurfaceDefSchema,
  scenarioIdSchema,
  sessionIdSchema,
  sessionSeqSchema,
  stateContractDefSchema,
  type TriggerHitTelemetry,
  triggerHitTelemetrySchema,
  VIRTUALISM_CORE_TOOL_NAMES,
  type VirtualismCoreToolName,
} from '@virtualism/shared';
import { z } from 'zod';
import type { TrackedEphemeralTail } from './tail-elision.ts';

export type ScenarioProjectionState = ScenarioLockPayload | null;

export type StudioSessionProjectionState = StudioSessionLockPayload | null;

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    virtualismStudioSession: StudioSessionProjectionState;
  }
}

export const studioSessionLockPayloadSchema: z.ZodType<StudioSessionLockPayload> = z
  .object({
    schemaVersion: z.literal(1),
    activeProjectId: layerIdSchema.optional(),
    focusedLayerId: layerIdSchema.optional(),
    createdAtMs: z.number().int().nonnegative(),
  })
  .transform(
    (raw): StudioSessionLockPayload => ({
      schemaVersion: 1,
      ...(raw.activeProjectId !== undefined ? { activeProjectId: raw.activeProjectId } : {}),
      ...(raw.focusedLayerId !== undefined ? { focusedLayerId: raw.focusedLayerId } : {}),
      createdAtMs: raw.createdAtMs,
    }),
  );

const studioSessionProjectionStateSchema: z.ZodType<StudioSessionProjectionState> =
  studioSessionLockPayloadSchema.nullable();

export interface LoreProjectionState {
  readonly lastTickTurn: number;
  readonly activeLoreIds: readonly string[];
  readonly activeRuleIds: readonly string[];
  readonly stickyTimers: Readonly<Record<string, StickyEntryTimer>>;
}

export interface TailTrackerProjectionState {
  readonly openTurn: number | null;
  readonly openStep: number | null;
  readonly activeTails: readonly TrackedEphemeralTail[];
}

const INITIAL_LORE_PROJECTION_STATE: LoreProjectionState = {
  lastTickTurn: 0,
  activeLoreIds: [],
  activeRuleIds: [],
  stickyTimers: {},
};

const INITIAL_TAIL_TRACKER_STATE: TailTrackerProjectionState = {
  openTurn: null,
  openStep: null,
  activeTails: [],
};

function buildProjectionStateSchema<S>(
  parser: (raw: unknown) => S | undefined,
  label: string,
): ProjectionDefinition<string, S>['stateSchema'] {
  return jsonValueSchema
    .refine((raw) => parser(raw) !== undefined, `Invalid ${label} projection state`)
    .transform((raw) => {
      const parsed = parser(raw);
      invariant(parsed !== undefined, `Invalid ${label} projection state`);
      return parsed;
    });
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function parseNarrativeSegment(raw: unknown): NarrativeSegment | undefined {
  if (!isPlainObject(raw)) {
    return undefined;
  }
  const kind = raw['kind'];
  const id = raw['id'];
  const markdown = raw['markdown'];
  const closed = raw['closed'];
  if (typeof id !== 'string' || typeof markdown !== 'string' || typeof closed !== 'boolean') {
    return undefined;
  }
  if (kind === 'narration') {
    return { kind: 'narration', id, markdown, closed };
  }
  if (kind === 'speech') {
    const characterId = raw['characterId'];
    const rawAttrs = raw['attributes'];
    if (typeof characterId !== 'string' || !isPlainObject(rawAttrs)) {
      return undefined;
    }
    const attributes: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawAttrs)) {
      if (typeof v !== 'string') {
        return undefined;
      }
      attributes[k] = v;
    }
    return { kind: 'speech', id, characterId, attributes, markdown, closed };
  }
  return undefined;
}

export function parseScenarioLockPayload(raw: unknown): ScenarioLockPayload | undefined {
  if (!isPlainObject(raw)) {
    return undefined;
  }
  if (raw['schemaVersion'] !== 1) {
    return undefined;
  }
  const scenarioIdRes = scenarioIdSchema.safeParse(raw['scenarioId']);
  if (!scenarioIdRes.success) {
    return undefined;
  }
  const compiledTier0 = raw['compiledTier0'];
  if (typeof compiledTier0 !== 'string') {
    return undefined;
  }
  const mode = raw['mode'];
  if (mode !== 'dm' && mode !== 'multi-agent') {
    return undefined;
  }
  if (raw['tailPlacement'] !== 'after-user') {
    return undefined;
  }

  const rawChars = raw['characterSnapshots'];
  if (!isPlainObject(rawChars)) {
    return undefined;
  }
  const characterSnapshots: Record<CharacterId, CharacterDef> = {};
  for (const [rawKey, rawVal] of Object.entries(rawChars)) {
    const keyRes = characterIdSchema.safeParse(rawKey);
    const valRes = characterDefSchema.safeParse(rawVal);
    if (!keyRes.success || !valRes.success) {
      return undefined;
    }
    characterSnapshots[keyRes.data] = valRes.data;
  }

  let mergedStateContract: ScenarioLockPayload['mergedStateContract'];
  if (raw['mergedStateContract'] !== undefined) {
    const contractRes = stateContractDefSchema.safeParse(raw['mergedStateContract']);
    if (!contractRes.success) {
      return undefined;
    }
    mergedStateContract = contractRes.data;
  }

  const initialWorldStateRes = jsonObjectSchema.safeParse(raw['initialWorldState']);
  if (!initialWorldStateRes.success) {
    return undefined;
  }

  let selectedOpening: ScenarioLockPayload['selectedOpening'];
  if (raw['selectedOpening'] !== undefined) {
    const rawOpening = raw['selectedOpening'];
    if (!isPlainObject(rawOpening)) {
      return undefined;
    }
    const openingId = rawOpening['id'];
    const openingTitle = rawOpening['title'];
    const rawSegments = rawOpening['segments'];
    if (
      typeof openingId !== 'string' ||
      typeof openingTitle !== 'string' ||
      !Array.isArray(rawSegments)
    ) {
      return undefined;
    }
    const segments: NarrativeSegment[] = [];
    for (const rawSeg of rawSegments) {
      const seg = parseNarrativeSegment(rawSeg);
      if (seg === undefined) {
        return undefined;
      }
      segments.push(seg);
    }
    selectedOpening = { id: openingId, title: openingTitle, segments };
  }

  let roomParentSessionId: ScenarioLockPayload['roomParentSessionId'];
  if (raw['roomParentSessionId'] !== undefined) {
    const parentRes = sessionIdSchema.safeParse(raw['roomParentSessionId']);
    if (!parentRes.success) {
      return undefined;
    }
    roomParentSessionId = parentRes.data;
  }

  let enableGenerativeA2UI: boolean | undefined;
  if (raw['enableGenerativeA2UI'] !== undefined) {
    if (typeof raw['enableGenerativeA2UI'] !== 'boolean') {
      return undefined;
    }
    enableGenerativeA2UI = raw['enableGenerativeA2UI'];
  } else if (compiledTier0.includes('<a2ui_catalog>')) {
    enableGenerativeA2UI = true;
  }

  let layerOrder: readonly LayerId[] | undefined;
  if (raw['layerOrder'] !== undefined) {
    if (!Array.isArray(raw['layerOrder'])) {
      return undefined;
    }
    const parsedLayers: LayerId[] = [];
    for (const item of raw['layerOrder']) {
      const idRes = layerIdSchema.safeParse(item);
      if (!idRes.success) {
        return undefined;
      }
      parsedLayers.push(idRes.data);
    }
    layerOrder = parsedLayers;
  }

  let capabilities: Readonly<Record<string, true | JsonObject>> | undefined;
  if (raw['capabilities'] !== undefined) {
    if (!isPlainObject(raw['capabilities'])) {
      return undefined;
    }
    const parsedCaps: Record<string, true | JsonObject> = {};
    for (const [capKey, capVal] of Object.entries(raw['capabilities'])) {
      if (capVal === true) {
        parsedCaps[capKey] = true;
      } else {
        const objRes = jsonObjectSchema.safeParse(capVal);
        if (!objRes.success) {
          return undefined;
        }
        parsedCaps[capKey] = objRes.data;
      }
    }
    capabilities = parsedCaps;
  }

  let hasStateTracking: boolean | undefined;
  if (raw['hasStateTracking'] !== undefined) {
    if (typeof raw['hasStateTracking'] !== 'boolean') {
      return undefined;
    }
    hasStateTracking = raw['hasStateTracking'];
  }

  let triggersSnapshot: readonly ResolvedLayerTrigger[] | undefined;
  if (raw['triggersSnapshot'] !== undefined) {
    if (!Array.isArray(raw['triggersSnapshot'])) {
      return undefined;
    }
    const parsedTriggers: ResolvedLayerTrigger[] = [];
    for (const rawTrig of raw['triggersSnapshot']) {
      const trigRes = resolvedLayerTriggerSchema.safeParse(rawTrig);
      if (!trigRes.success) {
        return undefined;
      }
      parsedTriggers.push(trigRes.data);
    }
    triggersSnapshot = parsedTriggers;
  }

  let tablesSnapshot: Readonly<Record<string, JsonObject>> | undefined;
  if (raw['tablesSnapshot'] !== undefined) {
    if (!isPlainObject(raw['tablesSnapshot'])) {
      return undefined;
    }
    const parsedTables: Record<string, JsonObject> = {};
    for (const [tableKey, tableVal] of Object.entries(raw['tablesSnapshot'])) {
      const tableRes = jsonObjectSchema.safeParse(tableVal);
      if (!tableRes.success) {
        return undefined;
      }
      parsedTables[tableKey] = tableRes.data;
    }
    tablesSnapshot = parsedTables;
  }

  let scriptsSnapshot: Readonly<Record<string, SandboxMechanicScriptDef>> | undefined;
  if (raw['scriptsSnapshot'] !== undefined) {
    if (!isPlainObject(raw['scriptsSnapshot'])) {
      return undefined;
    }
    const parsedScripts: Record<string, SandboxMechanicScriptDef> = {};
    for (const [scriptKey, scriptVal] of Object.entries(raw['scriptsSnapshot'])) {
      const scriptRes = sandboxMechanicScriptDefSchema.safeParse(scriptVal);
      if (!scriptRes.success) {
        return undefined;
      }
      parsedScripts[scriptKey] = scriptRes.data;
    }
    scriptsSnapshot = parsedScripts;
  }

  let sandboxUiSnapshot: SandboxUiSurfaceDef | undefined;
  if (raw['sandboxUiSnapshot'] !== undefined) {
    const uiRes = sandboxUiSurfaceDefSchema.safeParse(raw['sandboxUiSnapshot']);
    if (!uiRes.success) {
      return undefined;
    }
    sandboxUiSnapshot = uiRes.data;
  }

  let permissionsSnapshot: SandboxPermissionsDef | undefined;
  if (raw['permissionsSnapshot'] !== undefined) {
    const permRes = sandboxPermissionsDefSchema.safeParse(raw['permissionsSnapshot']);
    if (!permRes.success) {
      return undefined;
    }
    permissionsSnapshot = permRes.data;
  }

  let activeToolNames: readonly VirtualismCoreToolName[] | undefined;
  if (raw['activeToolNames'] !== undefined) {
    if (!Array.isArray(raw['activeToolNames'])) {
      return undefined;
    }
    const parsedTools: VirtualismCoreToolName[] = [];
    for (const toolName of raw['activeToolNames']) {
      const matched = VIRTUALISM_CORE_TOOL_NAMES.find((candidate) => candidate === toolName);
      if (matched === undefined) {
        return undefined;
      }
      parsedTools.push(matched);
    }
    activeToolNames = parsedTools;
  }

  let preserveWorldState: boolean | undefined;
  if (raw['preserveWorldState'] !== undefined) {
    if (typeof raw['preserveWorldState'] !== 'boolean') {
      return undefined;
    }
    preserveWorldState = raw['preserveWorldState'];
  }

  return {
    schemaVersion: 1,
    scenarioId: scenarioIdRes.data,
    compiledTier0,
    characterSnapshots,
    ...(mergedStateContract !== undefined ? { mergedStateContract } : {}),
    initialWorldState: initialWorldStateRes.data,
    ...(selectedOpening !== undefined ? { selectedOpening } : {}),
    ...(roomParentSessionId !== undefined ? { roomParentSessionId } : {}),
    ...(enableGenerativeA2UI !== undefined ? { enableGenerativeA2UI } : {}),
    ...(layerOrder !== undefined ? { layerOrder } : {}),
    ...(capabilities !== undefined ? { capabilities } : {}),
    ...(hasStateTracking !== undefined ? { hasStateTracking } : {}),
    ...(triggersSnapshot !== undefined ? { triggersSnapshot } : {}),
    ...(tablesSnapshot !== undefined ? { tablesSnapshot } : {}),
    ...(scriptsSnapshot !== undefined ? { scriptsSnapshot } : {}),
    ...(sandboxUiSnapshot !== undefined ? { sandboxUiSnapshot } : {}),
    ...(permissionsSnapshot !== undefined ? { permissionsSnapshot } : {}),
    ...(activeToolNames !== undefined ? { activeToolNames } : {}),
    ...(preserveWorldState !== undefined ? { preserveWorldState } : {}),
    mode,
    tailPlacement: 'after-user',
  };
}

function parseScenarioProjectionState(raw: unknown): ScenarioProjectionState | undefined {
  if (raw === null) {
    return null;
  }
  return parseScenarioLockPayload(raw);
}

function parseStringArray(raw: unknown): readonly string[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') {
      return undefined;
    }
    out.push(item);
  }
  return out;
}

function parseStickyTimers(raw: unknown): Readonly<Record<string, StickyEntryTimer>> | undefined {
  if (!isPlainObject(raw)) {
    return undefined;
  }
  const out: Record<string, StickyEntryTimer> = {};
  for (const [key, val] of Object.entries(raw)) {
    if (!isPlainObject(val)) {
      return undefined;
    }
    const remainingSticky = val['remainingSticky'];
    const cooldownUntilTurn = val['cooldownUntilTurn'];
    if (!isNonNegativeInt(remainingSticky) || !isNonNegativeInt(cooldownUntilTurn)) {
      return undefined;
    }
    out[key] = { remainingSticky, cooldownUntilTurn };
  }
  return out;
}

export function parseLoreTickPayload(raw: unknown): LoreTickPayload | undefined {
  if (!isPlainObject(raw)) {
    return undefined;
  }
  const turn = raw['turn'];
  if (!isNonNegativeInt(turn)) {
    return undefined;
  }
  const activeLoreIds = parseStringArray(raw['activeLoreIds']);
  const activeRuleIds = parseStringArray(raw['activeRuleIds']);
  const stickyTimers = parseStickyTimers(raw['stickyTimers']);
  if (activeLoreIds === undefined || activeRuleIds === undefined || stickyTimers === undefined) {
    return undefined;
  }

  let triggerHits: readonly TriggerHitTelemetry[] | undefined;
  if (raw['triggerHits'] !== undefined) {
    if (!Array.isArray(raw['triggerHits'])) {
      return undefined;
    }
    const parsedHits: TriggerHitTelemetry[] = [];
    for (const item of raw['triggerHits']) {
      const hitRes = triggerHitTelemetrySchema.safeParse(item);
      if (!hitRes.success) {
        return undefined;
      }
      parsedHits.push(hitRes.data);
    }
    triggerHits = parsedHits;
  }

  let budgetUsedTokens: number | undefined;
  if (raw['budgetUsedTokens'] !== undefined) {
    if (!isNonNegativeInt(raw['budgetUsedTokens'])) {
      return undefined;
    }
    budgetUsedTokens = raw['budgetUsedTokens'];
  }

  let budgetLimitTokens: number | undefined;
  if (raw['budgetLimitTokens'] !== undefined) {
    if (!isNonNegativeInt(raw['budgetLimitTokens'])) {
      return undefined;
    }
    budgetLimitTokens = raw['budgetLimitTokens'];
  }

  let droppedByBudgetIds: readonly string[] | undefined;
  if (raw['droppedByBudgetIds'] !== undefined) {
    droppedByBudgetIds = parseStringArray(raw['droppedByBudgetIds']);
    if (droppedByBudgetIds === undefined) {
      return undefined;
    }
  }

  return {
    turn,
    activeLoreIds,
    activeRuleIds,
    stickyTimers,
    ...(triggerHits !== undefined ? { triggerHits } : {}),
    ...(budgetUsedTokens !== undefined ? { budgetUsedTokens } : {}),
    ...(budgetLimitTokens !== undefined ? { budgetLimitTokens } : {}),
    ...(droppedByBudgetIds !== undefined ? { droppedByBudgetIds } : {}),
  };
}

function parseLoreProjectionState(raw: unknown): LoreProjectionState | undefined {
  if (!isPlainObject(raw)) {
    return undefined;
  }
  const lastTickTurn = raw['lastTickTurn'];
  if (!isNonNegativeInt(lastTickTurn)) {
    return undefined;
  }
  const activeLoreIds = parseStringArray(raw['activeLoreIds']);
  const activeRuleIds = parseStringArray(raw['activeRuleIds']);
  const stickyTimers = parseStickyTimers(raw['stickyTimers']);
  if (activeLoreIds === undefined || activeRuleIds === undefined || stickyTimers === undefined) {
    return undefined;
  }
  return { lastTickTurn, activeLoreIds, activeRuleIds, stickyTimers };
}

function parseTailTrackerState(raw: unknown): TailTrackerProjectionState | undefined {
  if (!isPlainObject(raw)) {
    return undefined;
  }
  const rawOpenTurn = raw['openTurn'];
  const rawOpenStep = raw['openStep'];
  if (rawOpenTurn !== null && !isNonNegativeInt(rawOpenTurn)) {
    return undefined;
  }
  if (rawOpenStep !== null && !isNonNegativeInt(rawOpenStep)) {
    return undefined;
  }
  const rawTails = raw['activeTails'];
  if (!Array.isArray(rawTails)) {
    return undefined;
  }
  const activeTails: TrackedEphemeralTail[] = [];
  for (const item of rawTails) {
    if (!isPlainObject(item)) {
      return undefined;
    }
    const seqRes = sessionSeqSchema.safeParse(item['seq']);
    const turn = item['turn'];
    if (!seqRes.success || !isNonNegativeInt(turn)) {
      return undefined;
    }
    activeTails.push({ seq: seqRes.data, turn });
  }
  return {
    openTurn: rawOpenTurn,
    openStep: rawOpenStep,
    activeTails,
  };
}

function pruneReplacedTails(
  activeTails: readonly TrackedEphemeralTail[],
  startSeq: SessionSeq,
  endSeq: SessionSeq,
  sourceEventSeqs: readonly SessionSeq[] | undefined,
): readonly TrackedEphemeralTail[] {
  if (activeTails.length === 0) {
    return activeTails;
  }
  const cited = sourceEventSeqs !== undefined ? new Set<SessionSeq>(sourceEventSeqs) : undefined;
  const remaining = activeTails.filter((tail) => {
    if (cited?.has(tail.seq)) {
      return false;
    }
    return tail.seq < startSeq || tail.seq > endSeq;
  });
  return remaining.length === activeTails.length ? activeTails : remaining;
}

function studioSessionLockEqual(
  left: StudioSessionProjectionState,
  right: StudioSessionProjectionState,
): boolean {
  if (left === right) {
    return true;
  }
  if (left === null || right === null) {
    return false;
  }
  return (
    left.schemaVersion === right.schemaVersion &&
    left.activeProjectId === right.activeProjectId &&
    left.focusedLayerId === right.focusedLayerId &&
    left.createdAtMs === right.createdAtMs
  );
}

export function parseStudioSessionLockPayload(raw: unknown): StudioSessionLockPayload | undefined {
  const parsed = studioSessionLockPayloadSchema.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}

/**
 * Wire-exposed projection folding `plugin:virtualism/studio-session-lock` so both host
 * lifecycle routing and `remote.session.list()` summaries cleanly distinguish Studio Agent
 * sessions from narrative Story Play sessions.
 */
export const virtualismStudioSessionProjection: ProjectionDefinition<
  'virtualismStudioSession',
  StudioSessionProjectionState
> & {
  wire: NonNullable<
    ProjectionDefinition<'virtualismStudioSession', StudioSessionProjectionState>['wire']
  >;
} = {
  key: 'virtualismStudioSession',
  stateVersion: 1,
  stateSchema: studioSessionProjectionStateSchema,
  init: () => null,
  apply(state: StudioSessionProjectionState, event: SessionEvent): StudioSessionProjectionState {
    const record = pluginRecordOf(event);
    if (record === undefined || record.type !== PLUGIN_RECORD_TYPES.studioSessionLock) {
      return state;
    }
    const parsed = parseStudioSessionLockPayload(record.data);
    if (parsed === undefined || studioSessionLockEqual(state, parsed)) {
      return state;
    }
    return parsed;
  },
  wire: {
    viewSchema: studioSessionProjectionStateSchema,
    view: (state) => state,
  },
};

/**
 * Host-only projection folding `plugin:virtualism/scenario-lock` at seq 0 and on in-place
 * mid-session prompt updates. Pure synchronous fold preserving `Object.is` on irrelevant events.
 */
export const virtualismScenarioProjection: ProjectionDefinition<
  'virtualismScenario',
  ScenarioProjectionState
> = {
  key: 'virtualismScenario',
  stateVersion: 1,
  stateSchema: buildProjectionStateSchema(parseScenarioProjectionState, 'virtualismScenario'),
  init: () => null,
  apply(state: ScenarioProjectionState, event: SessionEvent): ScenarioProjectionState {
    const record = pluginRecordOf(event);
    if (record === undefined || record.type !== PLUGIN_RECORD_TYPES.scenarioLock) {
      return state;
    }
    const parsed = parseScenarioLockPayload(record.data);
    return parsed !== undefined ? parsed : state;
  },
};

/**
 * Host-only projection folding `plugin:virtualism/lore-tick` sticky/cooldown timers
 * and active lore/rule IDs per turn.
 */
export const virtualismLoreProjection: ProjectionDefinition<'virtualismLore', LoreProjectionState> =
  {
    key: 'virtualismLore',
    stateVersion: 1,
    stateSchema: buildProjectionStateSchema(parseLoreProjectionState, 'virtualismLore'),
    init: () => INITIAL_LORE_PROJECTION_STATE,
    apply(state: LoreProjectionState, event: SessionEvent): LoreProjectionState {
      const record = pluginRecordOf(event);
      if (record === undefined || record.type !== PLUGIN_RECORD_TYPES.loreTick) {
        return state;
      }
      const parsed = parseLoreTickPayload(record.data);
      if (parsed === undefined) {
        return state;
      }
      return {
        lastTickTurn: parsed.turn,
        activeLoreIds: parsed.activeLoreIds,
        activeRuleIds: parsed.activeRuleIds,
        stickyTimers: parsed.stickyTimers,
      };
    },
  };

/**
 * Host-only projection tracking the currently open V4 `(openTurn, openStep)` and
 * all un-elided `virtualism:ephemeral-tail` surface nodes.
 */
export const virtualismTailTrackerProjection: ProjectionDefinition<
  'virtualismTailTracker',
  TailTrackerProjectionState
> = {
  key: 'virtualismTailTracker',
  stateVersion: 1,
  stateSchema: buildProjectionStateSchema(parseTailTrackerState, 'virtualismTailTracker'),
  init: () => INITIAL_TAIL_TRACKER_STATE,
  apply(state: TailTrackerProjectionState, event: SessionEvent): TailTrackerProjectionState {
    switch (event.type) {
      case 'step/start': {
        if (state.openTurn === event.data.turn && state.openStep === event.data.step) {
          return state;
        }
        return {
          openTurn: event.data.turn,
          openStep: event.data.step,
          activeTails: state.activeTails,
        };
      }

      case 'step/end': {
        if (state.openTurn === null && state.openStep === null) {
          return state;
        }
        return {
          openTurn: null,
          openStep: null,
          activeTails: state.activeTails,
        };
      }

      case 'user/message': {
        let nextTails = state.activeTails;
        if (event.surfaceOp !== 'append' && event.surfaceOp.op === 'replace') {
          nextTails = pruneReplacedTails(
            nextTails,
            event.surfaceOp.startSeq,
            event.surfaceOp.endSeq,
            event.sourceEventSeqs,
          );
        }
        if (event.data.source.kind === 'virtualism:ephemeral-tail') {
          const alreadyTracked = nextTails.some((tail) => tail.seq === event.seq);
          if (!alreadyTracked) {
            nextTails = [...nextTails, { seq: event.seq, turn: event.data.source.turn }];
          }
        }
        if (nextTails === state.activeTails) {
          return state;
        }
        return {
          openTurn: state.openTurn,
          openStep: state.openStep,
          activeTails: nextTails,
        };
      }

      case 'system/message': {
        if (event.surfaceOp === 'append' || event.surfaceOp.op !== 'replace') {
          return state;
        }
        const nextTails = pruneReplacedTails(
          state.activeTails,
          event.surfaceOp.startSeq,
          event.surfaceOp.endSeq,
          event.sourceEventSeqs,
        );
        if (nextTails === state.activeTails) {
          return state;
        }
        return {
          openTurn: state.openTurn,
          openStep: state.openStep,
          activeTails: nextTails,
        };
      }

      default:
        return state;
    }
  },
};
