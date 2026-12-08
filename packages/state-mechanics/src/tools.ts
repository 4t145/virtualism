import type { ToolCallBlock } from '@deepseek-ai/dsh-llm';
import { extractTextContent } from '@deepseek-ai/dsh-llm/message';
import type { Session, SessionStore } from '@deepseek-ai/dsh-session';
import type { ProjectionHandle } from '@deepseek-ai/dsh-session-projection';
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store';
import {
  defineTool,
  ToolContextUnavailableError,
  type ToolDefinition,
} from '@deepseek-ai/dsh-tools';
import type { VirtualismPromptsService } from '@virtualism/prompt-composer';
import {
  type A2UIProtocolMessage,
  type A2UISurfaceSnapshot,
  a2uiProtocolMessageSchema,
  applyA2UIMessages,
  type JsonObject,
  type JsonValue,
  jsonObjectSchema,
  mergeWorldState,
  PLUGIN_RECORD_TYPES,
} from '@virtualism/shared';
import type { VirtualismMechanicsRegistry } from './mechanics.ts';
import type { WorldStateProjectionState } from './projection.ts';

export const MAX_EMPTY_PROSE_CONTINUATIONS = 1;

export const COMMIT_TURN_EFFECTS_TOOL_NAME = 'commit_turn_effects' as const;
export const RESOLVE_MECHANIC_TOOL_NAME = 'resolve_mechanic' as const;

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
}

export interface VirtualismToolsBundle {
  readonly commitTurnEffectsTool: ToolDefinition;
  readonly resolveMechanicTool: ToolDefinition;
}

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

  const hasSiblingNonCommitTools = toolCalls.some(
    (call) => call.name !== COMMIT_TURN_EFFECTS_TOOL_NAME,
  );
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

/**
 * Creates the dual-mode `commit_turn_effects` (Yield/Continuation) and `resolve_mechanic`
 * (Loop) tools bound to an isolated per-service dependency set.
 */
export function createVirtualismTools(deps: Readonly<VirtualismToolsDeps>): VirtualismToolsBundle {
  const emptyProseContinuations = new WeakMap<Session, { turn: number; count: number }>();

  const commitTurnEffectsTool = defineTool({
    name: COMMIT_TURN_EFFECTS_TOOL_NAME,
    description:
      'Merge partial public state updates or optional A2UI surface messages at the END of your narrative response. Always emit your narrative <narration>/<speech> content first before calling this tool in the same response. Omit this tool if no state or UI changed.',
    parameters: {
      stateMerge: {
        type: 'object',
        additionalProperties: true,
        description:
          'Partial state tree homomorphic to <current_state>: objects and keyed collections merge recursively, `null` deletes a key, and `{"$delta": N}` adds/subtracts numbers with automatic clamping.',
      },
      a2ui: {
        type: 'array',
        description: 'Optional A2UI surface protocol messages when custom dynamic UI is required.',
        items: { type: 'json' },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          notes: { type: 'array', items: { type: 'string' } },
          awaitingNarrative: { type: 'boolean' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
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
      if (args.a2ui !== undefined && args.a2ui.length > 0) {
        const validMessages: A2UIProtocolMessage[] = [];
        for (let idx = 0; idx < args.a2ui.length; idx += 1) {
          const parsedMsg = a2uiProtocolMessageSchema.safeParse(args.a2ui[idx]);
          if (parsedMsg.success) {
            validMessages.push(parsedMsg.data);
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
        ...(notes.length > 0 ? { notes } : {}),
        awaitingNarrative: true,
      };
    },
  });

  const resolveMechanicTool = defineTool({
    name: RESOLVE_MECHANIC_TOOL_NAME,
    description:
      'Execute a deterministic rule check, seeded dice roll, secret clue verification, or long-term memory recall BEFORE writing the outcome narrative.',
    parameters: {
      mechanicId: {
        type: 'string',
        required: true,
        description:
          'Registered mechanic identifier (e.g. "dice_check", "reveal_secret", "recall_memory").',
      },
      params: {
        type: 'object',
        additionalProperties: true,
        required: true,
        description: 'Mechanic-specific arguments.',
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
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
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

  return {
    commitTurnEffectsTool,
    resolveMechanicTool,
  };
}
