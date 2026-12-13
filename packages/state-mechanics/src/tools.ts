import type { Agent } from '@deepseek-ai/dsh-agent';
import type { ToolCallBlock } from '@deepseek-ai/dsh-llm';
import { extractTextContent } from '@deepseek-ai/dsh-llm/message';
import type { Session, SessionStore } from '@deepseek-ai/dsh-session';
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection';
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store';
import {
  defineTool,
  ToolContextUnavailableError,
  type ToolDefinition,
  type ToolRegistry,
} from '@deepseek-ai/dsh-tools';
import type { VirtualismPromptsService } from '@virtualism/prompt-composer';
import {
  type A2UIProtocolMessage,
  type A2UISurfaceSnapshot,
  a2uiProtocolMessageSchema,
  applyA2UIMessages,
  BUILTIN_CAPABILITY_IDS,
  type CasAssetUri,
  DEFAULT_IMAGE_GEN_MAX_PER_TURN,
  DomainError,
  formatCompactPublicStateSchemaSummary,
  IMAGE_ASPECT_RATIOS,
  type ImageAspectRatio,
  imageAspectRatioSchema,
  type JsonObject,
  type JsonValue,
  jsonObjectSchema,
  layerIdSchema,
  MAX_IMAGE_GEN_REFERENCE_ASSETS,
  mergeWorldState,
  PLUGIN_RECORD_TYPES,
  parseCasAssetUri,
  parseLayerId,
  readImageGenCapability,
  type SandboxMechanicScriptDef,
  type SandboxPermissionsDef,
  type VirtualismImageGenFace,
} from '@virtualism/shared';
import type { VirtualismMechanicsRegistry } from './mechanics.ts';
import type { WorldStateProjectionState } from './projection.ts';
import {
  extractSandboxActors,
  extractSandboxMemoryEntries,
  extractSandboxStatePatch,
  type SandboxPermissionsReader,
  SandboxScriptRunner,
} from './sandbox.ts';
import {
  type CommitToolOutputValue,
  type GenerateImageToolOutputValue,
  renderA2UIToolXml,
  renderCommitTurnEffectsXml,
  renderGenerateImageToolXml,
  renderResolveMechanicXml,
} from './tools/xml-output.ts';

export const MAX_EMPTY_PROSE_CONTINUATIONS = 1;

export const COMMIT_TURN_EFFECTS_TOOL_NAME = 'commit_turn_effects' as const;
export const RENDER_A2UI_TOOL_NAME = 'render_a2ui' as const;
export const RESOLVE_MECHANIC_TOOL_NAME = 'resolve_mechanic' as const;
export const GENERATE_IMAGE_TOOL_NAME = 'generate_image' as const;

const TERMINAL_YIELD_TOOLS: ReadonlySet<string> = new Set([
  COMMIT_TURN_EFFECTS_TOOL_NAME,
  RENDER_A2UI_TOOL_NAME,
]);

type MutableJsonValue =
  | null
  | boolean
  | number
  | string
  | MutableJsonValue[]
  | { [key: string]: MutableJsonValue };

function toMutableJsonValue(value: JsonValue): MutableJsonValue {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => toMutableJsonValue(item));
  }
  const out: { [key: string]: MutableJsonValue } = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = toMutableJsonValue(v);
  }
  return out;
}

function toMutableJsonObject(obj: Readonly<JsonObject>): Record<string, MutableJsonValue> {
  const out: Record<string, MutableJsonValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    out[k] = toMutableJsonValue(v);
  }
  return out;
}

export interface VirtualismToolsDeps {
  readonly sessions: SessionStore;
  readonly prompts: VirtualismPromptsService;
  readonly mechanics: VirtualismMechanicsRegistry;
  readonly worldStateHandle: ProjectionHandle<WorldStateProjectionState>;
  readonly sandboxRunner?: SandboxScriptRunner;
  readonly sandboxPermissions?: SandboxPermissionsReader;
  readonly imageGen?: VirtualismImageGenFace;
  readonly getImageGen?: () => VirtualismImageGenFace | undefined;
}

export interface VirtualismToolsBundle {
  readonly commitTurnEffectsTool: ToolDefinition;
  readonly renderA2UITool: ToolDefinition;
  readonly resolveMechanicTool: ToolDefinition;
  readonly generateImageTool: ToolDefinition;
  readonly toolRegistry: Pick<ToolRegistry, 'get' | 'getAll'>;
}

type ToolViewerScope = Parameters<ToolRegistry['get']>[1];

interface StepAssistantInspection {
  readonly hasSiblingNonCommitTools: boolean;
  readonly hasVisibleProse: boolean;
  readonly toolCalls: readonly ToolCallBlock[];
}

async function inspectLatestStepAssistantMessage(
  session: Session,
  openTurn: number | null,
  openStep: number | null,
): Promise<StepAssistantInspection> {
  const events = await session.readEvents();

  let matchedMessageContent: readonly (typeof events)[number][] | undefined;
  let contentBlocks:
    | Extract<(typeof events)[number], { type: 'assistant/message' }>['data']['message']['content']
    | undefined;

  for (let i = events.length - 1; i >= 0; i -= 1) {
    const evt = events[i];
    if (evt === undefined || evt.type !== 'assistant/message') {
      continue;
    }
    if (
      openTurn !== null &&
      openStep !== null &&
      (evt.data.turn !== openTurn || evt.data.step !== openStep)
    ) {
      continue;
    }
    contentBlocks = evt.data.message.content;
    matchedMessageContent = [evt];
    break;
  }

  // Fallback to the latest assistant/message if openTurn/openStep didn't match (e.g. direct unit invocation).
  if (matchedMessageContent === undefined) {
    for (let i = events.length - 1; i >= 0; i -= 1) {
      const evt = events[i];
      if (evt !== undefined && evt.type === 'assistant/message') {
        contentBlocks = evt.data.message.content;
        break;
      }
    }
  }

  if (contentBlocks === undefined) {
    return {
      hasSiblingNonCommitTools: false,
      hasVisibleProse: false,
      toolCalls: [],
    };
  }

  const toolCalls: ToolCallBlock[] = [];
  for (const block of contentBlocks) {
    if (block.type === 'tool-call') {
      toolCalls.push(block);
    }
  }

  const hasSiblingNonCommitTools = toolCalls.some((call) => !TERMINAL_YIELD_TOOLS.has(call.name));
  // extractTextContent ignores ReasoningBlock and ToolCallBlock, reading only visible TextBlocks.
  const hasVisibleProse = extractTextContent(contentBlocks, { trim: true }).length > 0;

  return {
    hasSiblingNonCommitTools,
    hasVisibleProse,
    toolCalls,
  };
}

function resolveAuthoritativeStateSession(
  deps: Readonly<VirtualismToolsDeps>,
  session: Session,
): Session {
  const lock = deps.prompts.scenarioStateOf(session);
  const parentId = lock?.roomParentSessionId;
  if (parentId === undefined) {
    return session;
  }
  return deps.sessions.get(parentId) ?? session;
}

function isAgentScope(scope: ToolViewerScope): scope is Pick<Agent, 'session'> {
  if (typeof scope !== 'object' || scope === null || !('session' in scope)) {
    return false;
  }
  const candidate: unknown = Reflect.get(scope, 'session');
  return typeof candidate === 'object' && candidate !== null && 'id' in candidate;
}

function isGenerativeA2UIEnabledForScope(
  deps: Readonly<VirtualismToolsDeps>,
  scope: ToolViewerScope,
): boolean {
  if (!isAgentScope(scope)) {
    return false;
  }
  const stateSession = resolveAuthoritativeStateSession(deps, scope.session);
  const lock = deps.prompts.scenarioStateOf(stateSession);
  if (lock === null) {
    return false;
  }
  return (
    lock.enableGenerativeA2UI === true ||
    (lock.capabilities !== undefined &&
      Object.hasOwn(lock.capabilities, BUILTIN_CAPABILITY_IDS.a2ui))
  );
}

function resolveActiveToolSetForScope(
  deps: Readonly<VirtualismToolsDeps>,
  scope: ToolViewerScope,
): {
  readonly allowCommit: boolean;
  readonly allowRenderA2UI: boolean;
  readonly allowMechanic: boolean;
  readonly allowGenerateImage: boolean;
} {
  // Unscoped lookup (e.g. dsh-system-prompt validating toolOrder knownNames) exposes all four orthogonal tools.
  if (!isAgentScope(scope)) {
    return {
      allowCommit: true,
      allowRenderA2UI: true,
      allowMechanic: true,
      allowGenerateImage: true,
    };
  }
  if (deps.prompts.isStudioSession(scope.session)) {
    return {
      allowCommit: false,
      allowRenderA2UI: false,
      allowMechanic: false,
      allowGenerateImage: false,
    };
  }
  const stateSession = resolveAuthoritativeStateSession(deps, scope.session);
  const lock = deps.prompts.scenarioStateOf(stateSession);
  if (lock === null || lock.activeToolNames === undefined) {
    return {
      allowCommit: true,
      allowRenderA2UI: isGenerativeA2UIEnabledForScope(deps, scope),
      allowMechanic: true,
      allowGenerateImage: lock !== null && readImageGenCapability(lock.capabilities).enabled,
    };
  }
  return {
    allowCommit: lock.activeToolNames.includes(COMMIT_TURN_EFFECTS_TOOL_NAME),
    allowRenderA2UI: lock.activeToolNames.includes(RENDER_A2UI_TOOL_NAME),
    allowMechanic: lock.activeToolNames.includes(RESOLVE_MECHANIC_TOOL_NAME),
    allowGenerateImage: lock.activeToolNames.includes(GENERATE_IMAGE_TOOL_NAME),
  };
}

const COMMIT_TURN_EFFECTS_DESCRIPTION =
  'Synchronously update live UI & public world state by merging partial state changes into <current_state>. Whenever any public state field or collection entry debuts or changes on this turn, call this tool FIRST (before writing your narrative reply) so the player UI refreshes immediately, then write your narrative prose after the tool returns. Omit this tool ONLY if no public state changed.';

const AWAITING_NARRATIVE_INSTRUCTION =
  'Live UI & public world state updated synchronously. Now write your narrative reply for this turn (do NOT call commit_turn_effects again unless another state change occurs).';

const STATE_MERGE_PARAMETER_SPEC = {
  type: 'object',
  additionalProperties: true,
  description:
    'Partial state tree homomorphic to <current_state>: objects and keyed collections merge recursively, `null` deletes a key, and `{"$delta": N}` adds/subtracts numbers with automatic clamping.',
} as const;

const A2UI_COMPONENT_NODE_SPEC = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: {
      type: 'string',
      required: true,
      description: 'Unique component node identifier within this surface.',
    },
    component: {
      type: 'string',
      required: true,
      description:
        'Catalog component name from <a2ui_catalog> (Card, Row, Column, Grid, Tabs, Collapsible, Separator, Text, Badge, StatBar, KeyValueList, Button, TextField, Slider, Select, Switch).',
    },
    props: {
      type: 'object',
      additionalProperties: true,
      description:
        'Component props object matching <a2ui_catalog> (e.g. Text {"content":"..."}, Button {"label":"...","action":{"mode":"turn","actionId":"...","playerPrompt":"..."}}).',
    },
    children: {
      type: 'array',
      description: 'Ordered child component node ids rendered inside layout containers.',
      items: { type: 'string' },
    },
  },
} as const;

const A2UI_MESSAGE_ITEM_SPEC = {
  type: 'object',
  additionalProperties: false,
  properties: {
    type: {
      type: 'string',
      required: true,
      enum: ['createSurface', 'updateComponents', 'updateDataModel', 'deleteSurface'],
      description: 'A2UI surface protocol message kind.',
    },
    surfaceId: {
      type: 'string',
      required: true,
      description: 'Stable surface identifier.',
    },
    slot: {
      type: 'string',
      enum: ['inline', 'hud', 'modal'],
      description:
        'Required when type is createSurface: "inline" (in current turn), "hud" (right sidebar), or "modal" (dialog).',
    },
    anchorTurn: {
      type: 'integer',
      description:
        'Optional turn number for createSurface (defaults automatically to the current turn when slot is "inline").',
    },
    rootId: {
      type: 'string',
      description: 'Required when type is updateComponents: id of the root node inside components.',
    },
    components: {
      type: 'array',
      description: 'Required when type is updateComponents: list of component DAG nodes.',
      items: A2UI_COMPONENT_NODE_SPEC,
    },
    mergeData: {
      type: 'object',
      additionalProperties: true,
      description:
        'Required when type is updateDataModel: partial JSON object merged into surface dataModel.',
    },
  },
} as const;

const COMMIT_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ok: { type: 'boolean', required: true },
    updatedKeys: { type: 'array', items: { type: 'string' } },
    notes: { type: 'array', items: { type: 'string' } },
    awaitingNarrative: { type: 'boolean' },
    instruction: { type: 'string' },
  },
} as const;

function toCommitPresentationMeta(
  value: Readonly<CommitToolOutputValue>,
): Record<string, MutableJsonValue> {
  return {
    ok: value.ok,
    ...(value.updatedKeys !== undefined ? { updatedKeys: [...value.updatedKeys] } : {}),
    ...(value.notes !== undefined ? { notes: [...value.notes] } : {}),
    ...(value.awaitingNarrative !== undefined
      ? { awaitingNarrative: value.awaitingNarrative }
      : {}),
    ...(value.instruction !== undefined ? { instruction: value.instruction } : {}),
  };
}

const COMMIT_STATE_OUTPUT_SPEC = {
  schema: COMMIT_OUTPUT_SCHEMA,
  presentationMeta: (_args: unknown, value: Readonly<CommitToolOutputValue>) =>
    toCommitPresentationMeta(value),
  render: (_args: unknown, value: Readonly<CommitToolOutputValue>) => [
    { type: 'text' as const, text: renderCommitTurnEffectsXml(value) },
  ],
} as const;

const RENDER_A2UI_OUTPUT_SPEC = {
  schema: COMMIT_OUTPUT_SCHEMA,
  presentationMeta: (_args: unknown, value: Readonly<CommitToolOutputValue>) =>
    toCommitPresentationMeta(value),
  render: (args: unknown, value: Readonly<CommitToolOutputValue>) => [
    { type: 'text' as const, text: renderA2UIToolXml(args, value) },
  ],
} as const;

/**
 * Creates the dual-mode `commit_turn_effects` (Yield/Continuation) and `resolve_mechanic`
 * (Loop) tools bound to an isolated per-service dependency set.
 *
 * `toolRegistry` enforces an all-or-nothing A2UI contract per session:
 * - Scenarios with `enableGenerativeA2UI === true` receive the full typed `a2ui` protocol schema.
 * - Scenarios without `enableGenerativeA2UI` receive the pure `stateMerge`-only schema with zero A2UI exposure.
 */
export function createVirtualismTools(deps: Readonly<VirtualismToolsDeps>): VirtualismToolsBundle {
  const emptyProseContinuations = new WeakMap<Session, { turn: number; count: number }>();
  const turnImageCounts = new WeakMap<Session, { turn: number; count: number }>();
  const scopedCommitToolCache = new WeakMap<object, ToolDefinition>();
  const sandboxRunner = deps.sandboxRunner ?? new SandboxScriptRunner();

  async function executeCommitTurnEffects(
    args: {
      readonly stateMerge?: Readonly<Record<string, unknown>>;
      readonly a2ui?: readonly unknown[];
    },
    exec: Parameters<ToolDefinition['execute']>[1],
    options: { readonly allowA2UI: boolean },
  ): Promise<{
    ok: boolean;
    updatedKeys?: string[];
    notes?: string[];
    awaitingNarrative?: boolean;
    instruction?: string;
  }> {
    exec.signal.throwIfAborted();
    if (exec.agent === undefined) {
      throw new ToolContextUnavailableError(
        `${COMMIT_TURN_EFFECTS_TOOL_NAME} requires an active agent`,
      );
    }

    const session = exec.agent.session;
    const stateSession = resolveAuthoritativeStateSession(deps, session);
    const tracker = deps.prompts.tailTrackerStateOf(session);
    const hasOpenStep = tracker.openTurn !== null && tracker.openStep !== null;
    const openTurn = tracker.openTurn ?? 1;
    const openStep = tracker.openStep ?? 1;

    const currentState = deps.worldStateHandle.stateOf(stateSession);
    const scenarioLock = deps.prompts.scenarioStateOf(stateSession);
    const contract = currentState.contract ?? scenarioLock?.mergedStateContract;

    const notes: string[] = [];
    let nextWorldState: JsonObject = currentState.worldState;
    let deltaApplied: JsonObject | undefined;

    if (args.stateMerge !== undefined) {
      const parsedDelta = jsonObjectSchema.safeParse(args.stateMerge);
      if (!parsedDelta.success) {
        notes.push('invalid_state_merge_payload');
      } else {
        deltaApplied = parsedDelta.data;
        const mergeOutcome = mergeWorldState(currentState.worldState, deltaApplied, contract, {
          allowSecretWrites: false,
        });
        nextWorldState = mergeOutcome.nextState;
        notes.push(...mergeOutcome.reconciledNotes);
      }
    }

    let nextSurfaces: Readonly<Record<string, A2UISurfaceSnapshot>> = currentState.a2uiSurfaces;
    if (options.allowA2UI && args.a2ui !== undefined && args.a2ui.length > 0) {
      const validMessages: A2UIProtocolMessage[] = [];
      for (let idx = 0; idx < args.a2ui.length; idx += 1) {
        const parsedMsg = a2uiProtocolMessageSchema.safeParse(args.a2ui[idx]);
        if (parsedMsg.success) {
          const msg = parsedMsg.data;
          const normalizedMsg: A2UIProtocolMessage =
            msg.type === 'createSurface' && msg.slot === 'inline' && msg.anchorTurn === undefined
              ? { ...msg, anchorTurn: openTurn }
              : msg;
          validMessages.push(normalizedMsg);
        } else {
          notes.push(`a2ui_invalid_message:${idx}`);
        }
      }
      if (validMessages.length > 0) {
        const a2uiOutcome = applyA2UIMessages(currentState.a2uiSurfaces, validMessages);
        nextSurfaces = a2uiOutcome.surfaces;
        notes.push(...a2uiOutcome.reconciledNotes);
      }
    }

    appendPluginRecord(stateSession, PLUGIN_RECORD_TYPES.turnEffects, {
      turn: openTurn,
      step: openStep,
      callId: exec.callId,
      ...(deltaApplied !== undefined ? { deltaApplied } : {}),
      ...(notes.length > 0 ? { reconciledNotes: notes } : {}),
      worldState: nextWorldState,
      a2uiSurfaces: nextSurfaces,
      pendingSummaries: [],
    });

    const inspection = await inspectLatestStepAssistantMessage(
      session,
      tracker.openTurn,
      tracker.openStep,
    );
    exec.signal.throwIfAborted();

    // 1. Sibling non-commit tools (e.g., resolve_mechanic) require a follow-up step.
    if (inspection.hasSiblingNonCommitTools) {
      return {
        ok: true,
        ...(notes.length > 0 ? { notes } : {}),
      };
    }

    const prevCont = emptyProseContinuations.get(session);
    const continuationCount = prevCont?.turn === openTurn ? prevCont.count : 0;

    // 2. Visible narrative prose present OR empty-prose continuation budget exhausted -> Yield!
    if (inspection.hasVisibleProse || continuationCount >= MAX_EMPTY_PROSE_CONTINUATIONS) {
      if (hasOpenStep && tracker.activeTails.length > 0) {
        deps.prompts.elideEphemeralTailsInOpenStep(session, {
          beforeTurnExclusive: openTurn + 1,
          openTurn,
          openStep,
        });
      }
      emptyProseContinuations.delete(session);
      exec.concludeTurn();
      return {
        ok: true,
        ...(notes.length > 0 ? { notes } : {}),
      };
    }

    // 3. First empty-prose commit in this turn: keep merged state and wake model to write prose.
    emptyProseContinuations.set(session, {
      turn: openTurn,
      count: continuationCount + 1,
    });
    return {
      ok: true,
      ...(deltaApplied !== undefined ? { updatedKeys: Object.keys(deltaApplied) } : {}),
      ...(notes.length > 0 ? { notes } : {}),
      awaitingNarrative: true,
      instruction: AWAITING_NARRATIVE_INSTRUCTION,
    };
  }

  function buildCommitTurnEffectsTool(stateMergeDescription: string): ToolDefinition {
    return defineTool({
      name: COMMIT_TURN_EFFECTS_TOOL_NAME,
      description: COMMIT_TURN_EFFECTS_DESCRIPTION,
      parameters: {
        stateMerge: {
          ...STATE_MERGE_PARAMETER_SPEC,
          description: stateMergeDescription,
          required: true,
        },
      },
      output: COMMIT_STATE_OUTPUT_SPEC,
      execute(args, exec) {
        return executeCommitTurnEffects({ stateMerge: args.stateMerge }, exec, {
          allowA2UI: false,
        });
      },
    });
  }

  const commitTurnEffectsTool = buildCommitTurnEffectsTool(STATE_MERGE_PARAMETER_SPEC.description);

  function resolveCommitToolForScope(scope: ToolViewerScope): ToolDefinition {
    if (!isAgentScope(scope)) {
      return commitTurnEffectsTool;
    }
    const stateSession = resolveAuthoritativeStateSession(deps, scope.session);
    const lock = deps.prompts.scenarioStateOf(stateSession);
    if (lock === null) {
      return commitTurnEffectsTool;
    }
    const cached = scopedCommitToolCache.get(lock);
    if (cached !== undefined) {
      return cached;
    }
    const schemaSummary = formatCompactPublicStateSchemaSummary(
      lock.mergedStateContract,
      lock.initialWorldState,
    );
    const scopedTool =
      schemaSummary.length === 0
        ? commitTurnEffectsTool
        : buildCommitTurnEffectsTool(
            `${STATE_MERGE_PARAMETER_SPEC.description}\nActive public state schema for this session: ${schemaSummary}`,
          );
    scopedCommitToolCache.set(lock, scopedTool);
    return scopedTool;
  }

  const renderA2UITool = defineTool({
    name: RENDER_A2UI_TOOL_NAME,
    description:
      'Render or update interactive A2UI surfaces (inline, hud, or modal) conforming strictly to <a2ui_catalog> at the END of your response. Always write your reply text first before calling this tool in the same response. Omit this tool when no interactive UI surface is needed.',
    parameters: {
      a2ui: {
        type: 'array',
        required: true,
        description:
          'A2UI surface protocol messages conforming strictly to <a2ui_catalog>. Emit createSurface before updateComponents or updateDataModel.',
        items: A2UI_MESSAGE_ITEM_SPEC,
      },
    },
    output: RENDER_A2UI_OUTPUT_SPEC,
    execute(args, exec) {
      return executeCommitTurnEffects({ a2ui: args.a2ui }, exec, { allowA2UI: true });
    },
  });

  const resolveMechanicTool = defineTool({
    name: RESOLVE_MECHANIC_TOOL_NAME,
    description:
      'Execute a registered deterministic rule mechanic—such as a seeded dice check, secret clue verification, long-term memory recall, or ruleset-specific check provided by active plugins—BEFORE writing the outcome narrative.',
    parameters: {
      mechanicId: {
        type: 'string',
        required: true,
        description:
          'Registered mechanic identifier (built-in: "dice_check", "reveal_secret", "recall_memory", or any domain mechanic registered by active ruleset plugins).',
      },
      params: {
        type: 'object',
        additionalProperties: true,
        required: true,
        description:
          'Mechanic-specific JSON arguments. For "dice_check": {sides?, count?, modifier?, statPath?, dc?, mode?:"normal"|"advantage"|"disadvantage"}. For "reveal_secret": {secretPath, conditionExpr?}. For "recall_memory": {query, speaker?, limit?}. For plugin-registered mechanics, pass parameters as specified in the active ruleset instructions.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        properties: {
          mechanicId: { type: 'string', required: true },
          ok: { type: 'boolean', required: true },
        },
      },
      presentationMeta: (_args, value) => value,
      render: (args, value) => [{ type: 'text', text: renderResolveMechanicXml(args, value) }],
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted();
      if (exec.agent === undefined) {
        throw new ToolContextUnavailableError(
          `${RESOLVE_MECHANIC_TOOL_NAME} requires an active agent`,
        );
      }

      const session = exec.agent.session;
      const stateSession = resolveAuthoritativeStateSession(deps, session);
      const tracker = deps.prompts.tailTrackerStateOf(session);
      const openTurn = tracker.openTurn ?? 1;
      const openStep = tracker.openStep ?? 1;

      const inspection = await inspectLatestStepAssistantMessage(
        session,
        tracker.openTurn,
        tracker.openStep,
      );
      exec.signal.throwIfAborted();

      const foundIndex = inspection.toolCalls.findIndex((call) => call.id === exec.callId);
      const callIndex = Math.max(foundIndex, 0);

      const parsedParams = jsonObjectSchema.safeParse(args.params);
      if (!parsedParams.success) {
        return {
          mechanicId: args.mechanicId,
          ok: false,
          errorCode: 'INVALID_MECHANIC_PARAMS',
          error: 'Mechanic params must be a JSON object',
        };
      }

      const worldStateState = deps.worldStateHandle.stateOf(stateSession);
      const scenarioLock = deps.prompts.scenarioStateOf(stateSession);
      const stateContract = worldStateState.contract ?? scenarioLock?.mergedStateContract;

      const scriptsSnapshot = scenarioLock?.scriptsSnapshot;
      let scriptDef: SandboxMechanicScriptDef | undefined;
      if (scriptsSnapshot !== undefined) {
        if (Object.hasOwn(scriptsSnapshot, args.mechanicId)) {
          scriptDef = scriptsSnapshot[args.mechanicId];
        } else {
          scriptDef = Object.values(scriptsSnapshot).find((entry) => entry.id === args.mechanicId);
        }
      }

      if (scriptDef !== undefined && scenarioLock !== null) {
        let grantedPermissions: SandboxPermissionsDef = {};
        if (deps.sandboxPermissions !== undefined) {
          try {
            grantedPermissions = deps.sandboxPermissions.getPermissions(
              parseLayerId(scenarioLock.scenarioId),
            );
          } catch {
            grantedPermissions = {};
          }
        }

        const stateEvents = await stateSession.readEvents();
        exec.signal.throwIfAborted();

        const seed = `${stateSession.id}:${openTurn}:${openStep}:${callIndex}:${args.mechanicId}`;
        const scriptOutcome = await sandboxRunner.run({
          code: scriptDef.code,
          args: parsedParams.data,
          worldState: worldStateState.worldState,
          ...(stateContract !== undefined ? { stateContract } : {}),
          tables: scenarioLock.tablesSnapshot ?? {},
          seed,
          turn: { turn: openTurn, step: openStep, callId: exec.callId },
          actors: extractSandboxActors(scenarioLock.characterSnapshots),
          memoryEntries: extractSandboxMemoryEntries(stateEvents),
          ...(scenarioLock.permissionsSnapshot !== undefined
            ? { declaredPermissions: scenarioLock.permissionsSnapshot }
            : {}),
          grantedPermissions,
          storageNamespace: scenarioLock.scenarioId,
          signal: exec.signal,
        });

        if (!scriptOutcome.ok) {
          exec.signal.throwIfAborted();
          return {
            ok: false,
            mechanicId: args.mechanicId,
            code: scriptOutcome.code,
            message: scriptOutcome.message,
            errorCode: scriptOutcome.code,
            error: scriptOutcome.message,
          };
        }

        exec.signal.throwIfAborted();
        const statePatch = extractSandboxStatePatch(scriptOutcome.data);
        if (statePatch !== undefined) {
          const latestState = deps.worldStateHandle.stateOf(stateSession);
          const mergeContract = latestState.contract ?? scenarioLock.mergedStateContract;
          const merged = mergeWorldState(latestState.worldState, statePatch, mergeContract, {
            allowSecretWrites: true,
          });
          appendPluginRecord(stateSession, PLUGIN_RECORD_TYPES.turnEffects, {
            turn: openTurn,
            step: openStep,
            callId: exec.callId,
            deltaApplied: statePatch,
            ...(merged.reconciledNotes.length > 0
              ? { reconciledNotes: [...merged.reconciledNotes] }
              : {}),
            worldState: merged.nextState,
            a2uiSurfaces: latestState.a2uiSurfaces,
            pendingSummaries: latestState.pendingSummaries,
          });
        }

        return {
          ok: true,
          mechanicId: args.mechanicId,
          data: toMutableJsonObject(scriptOutcome.data),
        };
      }

      const outcome = await deps.mechanics.invoke(args.mechanicId, parsedParams.data, {
        session,
        stateSession,
        turn: openTurn,
        step: openStep,
        callIndex,
        callId: exec.callId,
        worldState: worldStateState.worldState,
        ...(stateContract !== undefined ? { stateContract } : {}),
        signal: exec.signal,
      });

      if (!outcome.ok) {
        return {
          mechanicId: outcome.mechanicId,
          ok: false,
          errorCode: outcome.code,
          error: outcome.message,
        };
      }

      return {
        ...toMutableJsonObject(outcome.data),
        mechanicId: outcome.mechanicId,
        ok: true,
      };
    },
  });

  const generateImageTool = defineTool({
    name: GENERATE_IMAGE_TOOL_NAME,
    description:
      'Generate a scene illustration or dramatic CG image into CAS (cas://sha256/...) BEFORE writing narrative prose. Embed the returned URI using Markdown ![caption](cas://sha256/...) inside <narration> or commit it into public world state for custom stage UIs.',
    parameters: {
      prompt: {
        type: 'string',
        required: true,
        description:
          'Rich visual prompt describing the scene, subject, lighting, mood, and composition.',
      },
      negativePrompt: {
        type: 'string',
        description: 'Optional elements or artifacts to avoid in the generated image.',
      },
      aspectRatio: {
        type: 'string',
        enum: [...IMAGE_ASPECT_RATIOS],
        description: 'Optional aspect ratio ("1:1", "3:4", "4:3", "16:9", "9:16"; default "16:9").',
      },
      actors: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Optional cast character IDs (or "character_id:sprite_key" / names) appearing in this scene; their canonical portraits are automatically attached as reference images for visual consistency.',
      },
      referenceAssets: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Optional list of up to 4 existing cas://sha256/<64-hex> URIs to keep character or style visual consistency.',
      },
      label: {
        type: 'string',
        description: 'Optional concise caption/label for the generated image asset.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          status: { type: 'string', required: true, enum: ['ok', 'quota_exceeded', 'error'] },
          uri: { type: 'string' },
          sha256: { type: 'string' },
          aspectRatio: { type: 'string' },
          embedMarkdown: { type: 'string' },
          label: { type: 'string' },
          routeId: { type: 'string' },
          model: { type: 'string' },
          revisedPrompt: { type: 'string' },
          code: { type: 'string' },
          message: { type: 'string' },
          usedThisTurn: { type: 'integer' },
          maxPerTurn: { type: 'integer' },
        },
      },
      presentationMeta: (_args: unknown, value: Readonly<GenerateImageToolOutputValue>) => ({
        ok: value.ok,
        status: value.status,
        ...(value.uri !== undefined ? { uri: value.uri } : {}),
        ...(value.sha256 !== undefined ? { sha256: value.sha256 } : {}),
        ...(value.aspectRatio !== undefined ? { aspectRatio: value.aspectRatio } : {}),
        ...(value.embedMarkdown !== undefined ? { embedMarkdown: value.embedMarkdown } : {}),
        ...(value.label !== undefined ? { label: value.label } : {}),
        ...(value.routeId !== undefined ? { routeId: value.routeId } : {}),
        ...(value.model !== undefined ? { model: value.model } : {}),
        ...(value.code !== undefined ? { code: value.code } : {}),
        ...(value.message !== undefined ? { message: value.message } : {}),
      }),
      render: (_args: unknown, value: Readonly<GenerateImageToolOutputValue>) => [
        { type: 'text' as const, text: renderGenerateImageToolXml(value) },
      ],
    },
    async execute(args, exec): Promise<GenerateImageToolOutputValue> {
      exec.signal.throwIfAborted();
      if (exec.agent === undefined) {
        throw new ToolContextUnavailableError(
          `${GENERATE_IMAGE_TOOL_NAME} requires an active agent`,
        );
      }

      const session = exec.agent.session;
      const stateSession = resolveAuthoritativeStateSession(deps, session);
      const tracker = deps.prompts.tailTrackerStateOf(session);
      const openTurn = tracker.openTurn ?? 1;
      const scenarioLock = deps.prompts.scenarioStateOf(stateSession);
      const imageGenCap = readImageGenCapability(scenarioLock?.capabilities);
      const maxPerTurn = imageGenCap.enabled
        ? imageGenCap.maxImagesPerTurn
        : DEFAULT_IMAGE_GEN_MAX_PER_TURN;

      const prevCounter = turnImageCounts.get(stateSession);
      const usedThisTurn = prevCounter?.turn === openTurn ? prevCounter.count : 0;
      if (usedThisTurn >= maxPerTurn) {
        return {
          ok: false,
          status: 'quota_exceeded',
          usedThisTurn,
          maxPerTurn,
          message: `Turn image limit reached (${usedThisTurn}/${maxPerTurn}); continue writing prose without generating more images this turn.`,
        };
      }

      const imageGen = deps.getImageGen?.() ?? deps.imageGen;
      if (imageGen === undefined) {
        return {
          ok: false,
          status: 'error',
          code: 'IMAGE_GEN_UNAVAILABLE',
          message: 'Image generation service is not configured; continue writing narrative prose.',
        };
      }

      const rawPrompt = args.prompt.trim();
      if (rawPrompt.length === 0) {
        return {
          ok: false,
          status: 'error',
          code: 'INVALID_IMAGE_PROMPT',
          message: 'Image prompt must be non-empty.',
        };
      }

      let aspectRatio: ImageAspectRatio = imageGenCap.defaultAspectRatio ?? '16:9';
      if (args.aspectRatio !== undefined) {
        const parsedRatio = imageAspectRatioSchema.safeParse(args.aspectRatio);
        if (!parsedRatio.success) {
          return {
            ok: false,
            status: 'error',
            code: 'INVALID_ASPECT_RATIO',
            message: `Unsupported aspect ratio "${args.aspectRatio}".`,
          };
        }
        aspectRatio = parsedRatio.data;
      }

      const explicitRefs: CasAssetUri[] = [];
      if (args.referenceAssets !== undefined && args.referenceAssets.length > 0) {
        if (args.referenceAssets.length > MAX_IMAGE_GEN_REFERENCE_ASSETS) {
          return {
            ok: false,
            status: 'error',
            code: 'TOO_MANY_REFERENCE_ASSETS',
            message: `At most ${MAX_IMAGE_GEN_REFERENCE_ASSETS} reference assets may be supplied.`,
          };
        }
        for (const rawRef of args.referenceAssets) {
          try {
            explicitRefs.push(parseCasAssetUri(rawRef));
          } catch (err: unknown) {
            return {
              ok: false,
              status: 'error',
              code: 'INVALID_REFERENCE_ASSET',
              message: err instanceof Error ? err.message : String(err),
            };
          }
        }
      }

      const actorRefs: CasAssetUri[] = [];
      if (args.actors !== undefined && args.actors.length > 0 && scenarioLock !== null) {
        const rosterEntries = Object.values(scenarioLock.characterSnapshots);
        for (const rawActorQuery of args.actors) {
          const trimmed = rawActorQuery.trim();
          if (trimmed.length === 0) {
            continue;
          }
          const colonIdx = trimmed.indexOf(':');
          const actorNeedle = (colonIdx >= 0 ? trimmed.slice(0, colonIdx) : trimmed).trim();
          const spriteKey = colonIdx >= 0 ? trimmed.slice(colonIdx + 1).trim() : '';
          const lowerNeedle = actorNeedle.toLowerCase();

          const matched =
            rosterEntries.find((entry) => entry.id === actorNeedle) ??
            rosterEntries.find(
              (entry) =>
                entry.name.trim().toLowerCase() === lowerNeedle ||
                entry.aliases?.some((alias) => alias.trim().toLowerCase() === lowerNeedle) === true,
            );
          if (matched === undefined) {
            continue;
          }

          let candidateUri: CasAssetUri | undefined =
            spriteKey.length > 0 ? matched.presentation.sprites?.[spriteKey] : undefined;
          if (candidateUri === undefined) {
            candidateUri = matched.presentation.avatar;
          }
          if (candidateUri === undefined && matched.presentation.sprites !== undefined) {
            const firstSpriteKey = Object.keys(matched.presentation.sprites).sort()[0];
            if (firstSpriteKey !== undefined) {
              candidateUri = matched.presentation.sprites[firstSpriteKey];
            }
          }
          if (candidateUri !== undefined) {
            actorRefs.push(candidateUri);
          }
        }
      }

      const mergedRefSet = new Set<CasAssetUri>([...actorRefs, ...explicitRefs]);
      const combinedRefs = [...mergedRefSet].slice(0, MAX_IMAGE_GEN_REFERENCE_ASSETS);
      const parsedRefs: readonly CasAssetUri[] | undefined =
        combinedRefs.length > 0 ? combinedRefs : undefined;

      const finalPrompt =
        imageGenCap.stylePrompt !== undefined
          ? `${imageGenCap.stylePrompt}, ${rawPrompt}`
          : rawPrompt;
      const cleanNegative =
        args.negativePrompt !== undefined && args.negativePrompt.trim().length > 0
          ? args.negativePrompt.trim()
          : undefined;
      const cleanLabel =
        args.label !== undefined && args.label.trim().length > 0 ? args.label.trim() : undefined;

      const parsedProjectId =
        scenarioLock !== null ? layerIdSchema.safeParse(scenarioLock.scenarioId) : undefined;

      try {
        const output = await imageGen.generate(
          {
            prompt: finalPrompt,
            ...(cleanNegative !== undefined ? { negativePrompt: cleanNegative } : {}),
            aspectRatio,
            ...(parsedRefs !== undefined ? { referenceAssets: parsedRefs } : {}),
            ...(imageGenCap.routeId !== undefined ? { routeId: imageGenCap.routeId } : {}),
            ...(cleanLabel !== undefined ? { label: cleanLabel } : {}),
            tags: ['story-cg'],
            ...(parsedProjectId?.success === true ? { projectId: parsedProjectId.data } : {}),
          },
          exec.signal,
        );
        exec.signal.throwIfAborted();

        turnImageCounts.set(stateSession, {
          turn: openTurn,
          count: usedThisTurn + 1,
        });

        const caption = (cleanLabel ?? 'Scene').replaceAll('[', '(').replaceAll(']', ')');
        const embedMarkdown = `![${caption}](${output.asset.uri})`;

        return {
          ok: true,
          status: 'ok',
          uri: output.asset.uri,
          sha256: output.asset.sha256,
          aspectRatio: output.aspectRatio,
          embedMarkdown,
          label: output.asset.label,
          routeId: output.routeId,
          model: output.model,
          ...(output.revisedPrompt !== undefined ? { revisedPrompt: output.revisedPrompt } : {}),
        };
      } catch (err: unknown) {
        if (exec.signal.aborted) {
          throw err;
        }
        const code = err instanceof DomainError ? err.code : 'IMAGE_GEN_FAILED';
        const message = err instanceof Error ? err.message : String(err);
        return {
          ok: false,
          status: 'error',
          code,
          message,
        };
      }
    },
  });

  const toolRegistry: Pick<ToolRegistry, 'get' | 'getAll'> = {
    get(name, scope) {
      const allowed = resolveActiveToolSetForScope(deps, scope);
      if (name === COMMIT_TURN_EFFECTS_TOOL_NAME) {
        return allowed.allowCommit ? resolveCommitToolForScope(scope) : undefined;
      }
      if (name === RENDER_A2UI_TOOL_NAME) {
        return allowed.allowRenderA2UI ? renderA2UITool : undefined;
      }
      if (name === RESOLVE_MECHANIC_TOOL_NAME) {
        return allowed.allowMechanic ? resolveMechanicTool : undefined;
      }
      if (name === GENERATE_IMAGE_TOOL_NAME) {
        return allowed.allowGenerateImage ? generateImageTool : undefined;
      }
      return undefined;
    },
    getAll(scope) {
      const allowed = resolveActiveToolSetForScope(deps, scope);
      const tools: ToolDefinition[] = [];
      if (allowed.allowCommit) {
        tools.push(resolveCommitToolForScope(scope));
      }
      if (allowed.allowRenderA2UI) {
        tools.push(renderA2UITool);
      }
      if (allowed.allowMechanic) {
        tools.push(resolveMechanicTool);
      }
      if (allowed.allowGenerateImage) {
        tools.push(generateImageTool);
      }
      return tools;
    },
  };

  return {
    commitTurnEffectsTool,
    renderA2UITool,
    resolveMechanicTool,
    generateImageTool,
    toolRegistry,
  };
}
