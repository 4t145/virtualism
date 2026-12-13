import type {
  ClientRemote,
  SessionRequestId,
  SessionSummary,
} from '@deepseek-ai/dsh-api-remotes/client';
import {
  extractStudioAssetMentions,
  formatCasMention,
  type ImageGenConfigSnapshot,
  isPlainObject,
  type LayerId,
  layerIdSchema,
  type MediaAssetSummary,
  type PromptLayerDef,
  promptLayerDefSchema,
  type SandboxUiLayoutMode,
  type SessionId,
  type StudioAssetMentions,
} from '@virtualism/shared';
import type { TavernRpcClient } from '../../../shared/rpc-client.ts';
import { createObservableStore, type ObservableSnapshot } from '../../../shared/store.ts';
import type { SelectedModelRoute } from '../../../shared/story-ui.ts';

export const VIRTUALISM_STUDIO_SESSION_PROJECTION_KEY = 'virtualismStudioSession' as const;
export const STUDIO_SESSION_ID_PREFIX = 'vt-studio-' as const;

const STUDIO_CONTEXT_SOURCE_KINDS: ReadonlySet<string> = new Set([
  'virtualism:studio-context',
  'virtualism:ephemeral-tail',
]);

/**
 * Pure session-partitioning predicate separating Virtualism Studio Agent copilot sessions
 * from playable Story sessions returned by `remote.session.list({})`.
 */
export function isStudioAgentSessionSummary(
  item: Pick<SessionSummary, 'sessionId' | 'projections'>,
): boolean {
  const rawValues: unknown = item.projections?.values;
  const studioProjection: unknown = isPlainObject(rawValues)
    ? rawValues[VIRTUALISM_STUDIO_SESSION_PROJECTION_KEY]
    : undefined;
  if (studioProjection !== null && studioProjection !== undefined) {
    return true;
  }
  return String(item.sessionId).startsWith(STUDIO_SESSION_ID_PREFIX);
}

export type StudioAgentTurnStatus = 'streaming' | 'completed' | 'aborted' | 'error' | 'interrupted';

export interface StudioReasoningEntry {
  readonly id: string;
  readonly step: number;
  readonly text: string;
  readonly streaming: boolean;
}

export interface StudioToolCallView {
  readonly callId: string;
  readonly step: number;
  readonly name: string;
  readonly argumentsRaw: string;
  readonly status: 'running' | 'success' | 'error';
  readonly ok?: boolean;
  readonly errorCode?: string;
  readonly errorMessage?: string;
  readonly mutatedLayerIds: readonly LayerId[];
  readonly deletedLayerIds: readonly LayerId[];
  readonly designedFrontendMode?: SandboxUiLayoutMode | null;
  readonly targetLayerId?: LayerId;
}

export interface StudioAgentTurn {
  readonly turn: number;
  readonly status: StudioAgentTurnStatus;
  readonly userText?: string;
  readonly mentions: StudioAssetMentions;
  readonly reasoning: readonly StudioReasoningEntry[];
  readonly markdownText: string;
  readonly toolCalls: readonly StudioToolCallView[];
  readonly errorMessage?: string;
}

export interface StudioWorkspaceFocus {
  readonly activeProjectId?: LayerId;
  readonly focusedLayerId?: LayerId;
}

export interface StudioModelCatalog {
  readonly defaultProvider: string;
  readonly defaultModel: string;
  readonly groups: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly models: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  }>;
}

export interface StudioAgentSnapshot {
  readonly sessions: readonly SessionSummary[];
  readonly sessionTitles: Readonly<Record<string, string>>;
  readonly activeSessionId?: SessionId;
  readonly turns: readonly StudioAgentTurn[];
  readonly isStreaming: boolean;
  readonly creatingSession: boolean;
  readonly uploadingMedia: boolean;
  readonly mediaAssets: readonly MediaAssetSummary[];
  readonly imageGenConfig?: ImageGenConfigSnapshot;
  readonly selectedModel?: SelectedModelRoute;
  readonly modelCatalog?: StudioModelCatalog;
  readonly workspaceFocus: StudioWorkspaceFocus;
  readonly lastError: string | null;
  readonly revision: number;
}

export type StudioAgentActionOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: string; readonly message: string };

export type StudioMediaUploadOutcome =
  | {
      readonly ok: true;
      readonly asset: MediaAssetSummary;
      readonly deduplicated: boolean;
      readonly mention: string;
    }
  | { readonly ok: false; readonly code: string; readonly message: string };

export interface StudioUploadMediaInput {
  readonly fileName: string;
  readonly mimeType?: string;
  readonly bytesBase64: string;
  readonly label?: string;
  readonly tags?: readonly string[];
  readonly signal?: AbortSignal;
}

export interface StudioAgentRemoteFace {
  readonly session?: Partial<
    Pick<ClientRemote['session'], 'list' | 'follow' | 'prompt' | 'cancel' | 'selectModel'>
  >;
  readonly models?: Partial<Pick<ClientRemote['models'], 'catalog'>>;
}

export interface StudioAgentControllerDeps {
  readonly rpc: Pick<TavernRpcClient, 'call'>;
  readonly remote: StudioAgentRemoteFace;
  readonly onLayersMutated?: (layers: readonly PromptLayerDef[]) => void;
  readonly onLayersDeleted?: (layerIds: readonly LayerId[]) => void;
  readonly onSessionChange?: (sessionId: SessionId | undefined) => void;
  readonly initialSessionId?: SessionId;
  readonly initialWorkspaceFocus?: Readonly<StudioWorkspaceFocus>;
}

export interface StudioAgentStore extends ObservableSnapshot<StudioAgentSnapshot> {
  bootstrap(signal?: AbortSignal): Promise<void>;
  refreshSessions(signal?: AbortSignal): Promise<void>;
  refreshMediaAssets(signal?: AbortSignal): Promise<void>;
  refreshImageGenConfig(signal?: AbortSignal): Promise<void>;
  selectSession(sessionId: SessionId | undefined): void;
  startNewConversation(): void;
  createNewSession(
    options?: Readonly<{ readonly title?: string; readonly signal?: AbortSignal }>,
  ): Promise<SessionId | undefined>;
  sendPrompt(text: string, signal?: AbortSignal): Promise<StudioAgentActionOutcome>;
  cancelTurn(): Promise<StudioAgentActionOutcome>;
  selectModel(
    selection: Readonly<{ readonly provider: string; readonly model: string }>,
  ): Promise<StudioAgentActionOutcome>;
  syncWorkspaceContext(focus: Readonly<StudioWorkspaceFocus>, signal?: AbortSignal): Promise<void>;
  uploadMediaFile(input: Readonly<StudioUploadMediaInput>): Promise<StudioMediaUploadOutcome>;
  clearError(): void;
  dispose(): void;
}

interface StudioEventLike {
  readonly type: string;
  readonly time?: number;
  readonly data: unknown;
}

interface MutableTurnState {
  readonly turn: number;
  status: StudioAgentTurnStatus;
  userText?: string;
  mentions: StudioAssetMentions;
  committedStepText: Map<number, string>;
  liveStepText: Map<number, string>;
  reasoningMap: Map<string, StudioReasoningEntry>;
  toolCallOrder: string[];
  toolCallsMap: Map<string, StudioToolCallView>;
  errorMessage?: string;
}

const EMPTY_MENTIONS: StudioAssetMentions = { layerIds: [], casSha256s: [], elements: [] };
const MAX_FALLBACK_SESSION_TITLE_CHARS = 48;

interface LocalSessionTitleEntry {
  readonly title: string;
  readonly source: 'event' | 'fallback';
}

function derivePromptTitleSnippet(rawText: string): string | undefined {
  const collapsed = rawText.replace(/\s+/g, ' ').trim();
  if (collapsed.length === 0) {
    return undefined;
  }
  return collapsed.length > MAX_FALLBACK_SESSION_TITLE_CHARS
    ? collapsed.slice(0, MAX_FALLBACK_SESSION_TITLE_CHARS)
    : collapsed;
}

function readSummaryTitle(
  item: Pick<SessionSummary, 'projections'> | undefined,
): string | undefined {
  const rawValues: unknown = item?.projections?.values;
  if (!isPlainObject(rawValues)) {
    return undefined;
  }
  const rawTitle = rawValues['title'];
  if (typeof rawTitle !== 'string') {
    return undefined;
  }
  const trimmed = rawTitle.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function withOverlayTitle(item: SessionSummary, resolvedTitle: string | undefined): SessionSummary {
  if (resolvedTitle === undefined || readSummaryTitle(item) === resolvedTitle) {
    return item;
  }
  const baseProjections = item.projections;
  return {
    ...item,
    projections: {
      kind: baseProjections?.kind ?? 'sequenced',
      asOfSeq: baseProjections?.asOfSeq ?? 0,
      values: {
        ...(baseProjections?.values ?? {}),
        title: resolvedTitle,
      },
    },
  };
}

function createSyntheticSessionSummary(
  sessionId: SessionId,
  updatedAt: number,
  explicitTitle?: string,
): SessionSummary {
  return {
    sessionId,
    updatedAt,
    agentAvailable: true,
    running: false,
    blank: true,
    projections: {
      kind: 'sequenced',
      asOfSeq: 0,
      values: {
        ...(explicitTitle !== undefined ? { title: explicitTitle } : {}),
      },
    },
  };
}

function mintRequestId(): SessionRequestId {
  const raw =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `vt-studio-req-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return raw as SessionRequestId;
}

function readClientTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

function extractTextFromContentBlocks(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }
  if (!Array.isArray(content)) {
    return '';
  }
  const parts: string[] = [];
  for (const block of content) {
    if (isPlainObject(block) && block['type'] === 'text' && typeof block['text'] === 'string') {
      parts.push(block['text']);
    }
  }
  return parts.join('');
}

function extractReasoningFromContentBlocks(content: unknown): readonly string[] {
  if (!Array.isArray(content)) {
    return [];
  }
  const parts: string[] = [];
  for (const block of content) {
    if (
      isPlainObject(block) &&
      block['type'] === 'reasoning' &&
      typeof block['text'] === 'string' &&
      block['text'].length > 0
    ) {
      parts.push(block['text']);
    }
  }
  return parts;
}

function tryParseJson(raw: string): unknown {
  if (raw.trim().length === 0) {
    return undefined;
  }
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function tryParseLayerIdFromArgs(argumentsRaw: string): LayerId | undefined {
  const parsed = tryParseJson(argumentsRaw);
  if (!isPlainObject(parsed)) {
    return undefined;
  }
  const rawId = parsed['layerId'] ?? parsed['id'];
  const res = layerIdSchema.safeParse(rawId);
  return res.success ? res.data : undefined;
}

function buildTurnMarkdownText(state: Readonly<MutableTurnState>): string {
  const steps = new Set<number>([...state.committedStepText.keys(), ...state.liveStepText.keys()]);
  const sortedSteps = [...steps].sort((a, b) => a - b);
  const parts: string[] = [];
  for (const step of sortedSteps) {
    const stepText = state.committedStepText.get(step) ?? state.liveStepText.get(step) ?? '';
    if (stepText.length > 0) {
      parts.push(stepText);
    }
  }
  return parts.join('\n\n');
}

function materializeTurn(state: Readonly<MutableTurnState>): StudioAgentTurn {
  const toolCalls: StudioToolCallView[] = [];
  for (const callId of state.toolCallOrder) {
    const entry = state.toolCallsMap.get(callId);
    if (entry !== undefined) {
      toolCalls.push(entry);
    }
  }
  return {
    turn: state.turn,
    status: state.status,
    ...(state.userText !== undefined ? { userText: state.userText } : {}),
    mentions: state.mentions,
    reasoning: [...state.reasoningMap.values()],
    markdownText: buildTurnMarkdownText(state),
    toolCalls,
    ...(state.errorMessage !== undefined ? { errorMessage: state.errorMessage } : {}),
  };
}

function parseToolResultMutations(resultJson: unknown): {
  readonly ok?: boolean;
  readonly errorCode?: string;
  readonly errorMessage?: string;
  readonly mutatedLayers: readonly PromptLayerDef[];
  readonly deletedLayerIds: readonly LayerId[];
  readonly designedFrontendMode?: SandboxUiLayoutMode | null;
  readonly targetLayerId?: LayerId;
} {
  if (!isPlainObject(resultJson)) {
    return { mutatedLayers: [], deletedLayerIds: [] };
  }

  const ok = typeof resultJson['ok'] === 'boolean' ? resultJson['ok'] : undefined;
  const errorCode =
    typeof resultJson['errorCode'] === 'string' ? resultJson['errorCode'] : undefined;
  const errorMessage =
    typeof resultJson['error'] === 'string'
      ? resultJson['error']
      : typeof resultJson['message'] === 'string'
        ? resultJson['message']
        : undefined;

  const mutatedLayers: PromptLayerDef[] = [];
  if (Array.isArray(resultJson['mutatedLayers'])) {
    for (const rawLayer of resultJson['mutatedLayers']) {
      const parsed = promptLayerDefSchema.safeParse(rawLayer);
      if (parsed.success) {
        mutatedLayers.push(parsed.data);
      }
    }
  }

  const deletedLayerIds: LayerId[] = [];
  if (Array.isArray(resultJson['deletedLayerIds'])) {
    for (const rawId of resultJson['deletedLayerIds']) {
      const parsed = layerIdSchema.safeParse(rawId);
      if (parsed.success) {
        deletedLayerIds.push(parsed.data);
      }
    }
  }

  let designedFrontendMode: SandboxUiLayoutMode | null | undefined;
  const rawMode = resultJson['mode'];
  if (rawMode === 'hud' || rawMode === 'sidebar' || rawMode === 'stage' || rawMode === null) {
    designedFrontendMode = rawMode;
  }

  let targetLayerId: LayerId | undefined;
  const rawTargetCandidates = [
    resultJson['targetLayerId'],
    resultJson['layerId'],
    mutatedLayers[0]?.id,
    deletedLayerIds[0],
  ];
  for (const candidate of rawTargetCandidates) {
    const parsed = layerIdSchema.safeParse(candidate);
    if (parsed.success) {
      targetLayerId = parsed.data;
      break;
    }
  }

  return {
    ...(ok !== undefined ? { ok } : {}),
    ...(errorCode !== undefined ? { errorCode } : {}),
    ...(errorMessage !== undefined ? { errorMessage } : {}),
    mutatedLayers,
    deletedLayerIds,
    ...(designedFrontendMode !== undefined ? { designedFrontendMode } : {}),
    ...(targetLayerId !== undefined ? { targetLayerId } : {}),
  };
}

function upsertMediaAsset(
  list: readonly MediaAssetSummary[],
  asset: MediaAssetSummary,
): readonly MediaAssetSummary[] {
  const rest = list.filter((item) => item.sha256 !== asset.sha256);
  return [asset, ...rest];
}

function workspaceFocusEquals(
  left: Readonly<StudioWorkspaceFocus>,
  right: Readonly<StudioWorkspaceFocus>,
): boolean {
  return (
    left.activeProjectId === right.activeProjectId && left.focusedLayerId === right.focusedLayerId
  );
}

/**
 * React-free observable store and DSH session stream folder powering the Studio AI Copilot dock.
 * Partitions Studio sessions, skips synthetic `virtualism:studio-context` pre-step messages,
 * folds plain Markdown + tool calls, and dispatches live layer mutations without re-firing on
 * historical snapshot catch-up.
 */
export function createStudioAgentStore(
  deps: Readonly<StudioAgentControllerDeps>,
): StudioAgentStore {
  let sessions: readonly SessionSummary[] = [];
  let sessionTitles: Readonly<Record<string, string>> = {};
  let activeSessionId: SessionId | undefined = deps.initialSessionId;
  let turnsByNumber = new Map<number, MutableTurnState>();
  let currentTurnNumber = 0;
  let isStreaming = false;
  let creatingSession = false;
  let uploadingMedia = false;
  let mediaAssets: readonly MediaAssetSummary[] = [];
  let imageGenConfig: ImageGenConfigSnapshot | undefined;
  let selectedModel: SelectedModelRoute | undefined;
  let modelCatalog: StudioModelCatalog | undefined;
  let workspaceFocus: StudioWorkspaceFocus = {
    ...(deps.initialWorkspaceFocus?.activeProjectId !== undefined
      ? { activeProjectId: deps.initialWorkspaceFocus.activeProjectId }
      : {}),
    ...(deps.initialWorkspaceFocus?.focusedLayerId !== undefined
      ? { focusedLayerId: deps.initialWorkspaceFocus.focusedLayerId }
      : {}),
  };
  let lastError: string | null = null;
  let revision = 0;
  let disposed = false;

  const knownSessionsById = new Map<SessionId, SessionSummary>();
  const locallyCreatedSessionIds = new Set<SessionId>();
  const sessionTitleEntries = new Map<SessionId, LocalSessionTitleEntry>();

  let followAbortController: AbortController | null = null;
  let followEpoch = 0;
  const seenAppliedToolCallIds = new Set<string>();

  const nextSessionUpdatedAt = (): number => {
    let maxUpdatedAt = 0;
    for (const item of knownSessionsById.values()) {
      if (item.updatedAt > maxUpdatedAt) {
        maxUpdatedAt = item.updatedAt;
      }
    }
    return Math.max(Date.now(), maxUpdatedAt + 1);
  };

  const resolveEffectiveTitle = (item: SessionSummary): string | undefined => {
    const localEntry = sessionTitleEntries.get(item.sessionId);
    if (localEntry?.source === 'event') {
      return localEntry.title;
    }
    return readSummaryTitle(item) ?? localEntry?.title;
  };

  const rebuildSessionsList = (): void => {
    const ordered = [...knownSessionsById.values()]
      .sort((left, right) => right.updatedAt - left.updatedAt)
      .map((item) => withOverlayTitle(item, resolveEffectiveTitle(item)));
    sessions = ordered;

    const nextTitles: Record<string, string> = {};
    for (const [sessionId, entry] of sessionTitleEntries.entries()) {
      nextTitles[sessionId] = entry.title;
    }
    for (const item of ordered) {
      const resolved = readSummaryTitle(item);
      if (resolved !== undefined) {
        nextTitles[item.sessionId] = resolved;
      }
    }
    sessionTitles = nextTitles;
  };

  const ensureKnownSession = (
    sessionId: SessionId,
    options?: Readonly<{ readonly blank?: boolean; readonly touchUpdatedAt?: boolean }>,
  ): void => {
    const existing = knownSessionsById.get(sessionId);
    const nextUpdatedAt =
      options?.touchUpdatedAt === true
        ? nextSessionUpdatedAt()
        : (existing?.updatedAt ?? nextSessionUpdatedAt());
    if (existing === undefined) {
      const base = createSyntheticSessionSummary(sessionId, nextUpdatedAt);
      knownSessionsById.set(
        sessionId,
        options?.blank !== undefined ? { ...base, blank: options.blank } : base,
      );
      return;
    }
    const nextBlank = options?.blank ?? existing.blank;
    if (nextUpdatedAt !== existing.updatedAt || nextBlank !== existing.blank) {
      knownSessionsById.set(sessionId, {
        ...existing,
        updatedAt: nextUpdatedAt,
        blank: nextBlank,
      });
    }
  };

  const retainActiveSessionBeforeSwitch = (): void => {
    if (activeSessionId === undefined) {
      return;
    }
    if (
      !sessionTitleEntries.has(activeSessionId) &&
      readSummaryTitle(knownSessionsById.get(activeSessionId)) === undefined
    ) {
      const firstTurn = turnsByNumber.get(1);
      const fallbackFromTurn =
        firstTurn?.userText !== undefined
          ? derivePromptTitleSnippet(firstTurn.userText)
          : undefined;
      if (fallbackFromTurn !== undefined) {
        sessionTitleEntries.set(activeSessionId, {
          title: fallbackFromTurn,
          source: 'fallback',
        });
      }
    }
    if (!knownSessionsById.has(activeSessionId)) {
      locallyCreatedSessionIds.add(activeSessionId);
    }
    ensureKnownSession(activeSessionId, {
      ...(turnsByNumber.size > 0 ? { blank: false } : {}),
    });
    rebuildSessionsList();
  };

  const buildSnapshot = (): StudioAgentSnapshot => {
    const orderedTurns = [...turnsByNumber.keys()]
      .sort((a, b) => a - b)
      .map((turnNum) => {
        const entry = turnsByNumber.get(turnNum);
        return entry !== undefined ? materializeTurn(entry) : null;
      })
      .filter((item): item is StudioAgentTurn => item !== null);

    return {
      sessions,
      sessionTitles,
      ...(activeSessionId !== undefined ? { activeSessionId } : {}),
      turns: orderedTurns,
      isStreaming,
      creatingSession,
      uploadingMedia,
      mediaAssets,
      ...(imageGenConfig !== undefined ? { imageGenConfig } : {}),
      ...(selectedModel !== undefined ? { selectedModel } : {}),
      ...(modelCatalog !== undefined ? { modelCatalog } : {}),
      workspaceFocus,
      lastError,
      revision,
    };
  };

  const store = createObservableStore<StudioAgentSnapshot>(buildSnapshot());

  const publish = (): void => {
    if (disposed) {
      return;
    }
    revision += 1;
    store.set(buildSnapshot());
  };

  const ensureTurn = (turn: number): MutableTurnState => {
    const existing = turnsByNumber.get(turn);
    if (existing !== undefined) {
      return existing;
    }
    const created: MutableTurnState = {
      turn,
      status: 'streaming',
      mentions: EMPTY_MENTIONS,
      committedStepText: new Map(),
      liveStepText: new Map(),
      reasoningMap: new Map(),
      toolCallOrder: [],
      toolCallsMap: new Map(),
    };
    turnsByNumber.set(turn, created);
    return created;
  };

  const foldEvent = (
    event: Readonly<StudioEventLike>,
    isLive: boolean,
    targetSessionId: SessionId,
  ): {
    readonly mutated: boolean;
    readonly mutatedLayers: readonly PromptLayerDef[];
    readonly deletedLayerIds: readonly LayerId[];
  } => {
    const data = isPlainObject(event.data) ? event.data : undefined;
    if (data === undefined) {
      return { mutated: false, mutatedLayers: [], deletedLayerIds: [] };
    }

    switch (event.type) {
      case 'session/title': {
        const rawTitle = data['title'];
        if (typeof rawTitle !== 'string') {
          return { mutated: false, mutatedLayers: [], deletedLayerIds: [] };
        }
        const trimmedTitle = rawTitle.trim();
        if (trimmedTitle.length === 0) {
          return { mutated: false, mutatedLayers: [], deletedLayerIds: [] };
        }
        sessionTitleEntries.set(targetSessionId, {
          title: trimmedTitle,
          source: 'event',
        });
        ensureKnownSession(targetSessionId);
        rebuildSessionsList();
        return { mutated: true, mutatedLayers: [], deletedLayerIds: [] };
      }

      case 'model/selection': {
        const provider = data['provider'];
        const model = data['model'];
        const effort = data['reasoningEffort'];
        if (
          typeof provider !== 'string' ||
          provider.length === 0 ||
          typeof model !== 'string' ||
          model.length === 0
        ) {
          return { mutated: false, mutatedLayers: [], deletedLayerIds: [] };
        }
        selectedModel = {
          provider,
          model,
          ...(typeof effort === 'string' && effort.length > 0 ? { reasoningEffort: effort } : {}),
        };
        return { mutated: true, mutatedLayers: [], deletedLayerIds: [] };
      }

      case 'request/header': {
        const header = isPlainObject(data['header']) ? data['header'] : undefined;
        const config =
          header !== undefined && isPlainObject(header['config']) ? header['config'] : undefined;
        const provider = config?.['provider'];
        const model = config?.['model'];
        const effort = config?.['reasoningEffort'];
        if (
          typeof provider !== 'string' ||
          provider.length === 0 ||
          typeof model !== 'string' ||
          model.length === 0
        ) {
          return { mutated: false, mutatedLayers: [], deletedLayerIds: [] };
        }
        selectedModel = {
          provider,
          model,
          ...(typeof effort === 'string' && effort.length > 0 ? { reasoningEffort: effort } : {}),
        };
        return { mutated: true, mutatedLayers: [], deletedLayerIds: [] };
      }

      case 'turn/start': {
        const turn = data['turn'];
        if (typeof turn !== 'number' || !Number.isInteger(turn) || turn < 0) {
          return { mutated: false, mutatedLayers: [], deletedLayerIds: [] };
        }
        currentTurnNumber = turn;
        const turnState = ensureTurn(turn);
        turnState.status = 'streaming';
        return { mutated: true, mutatedLayers: [], deletedLayerIds: [] };
      }

      case 'user/message': {
        const source = isPlainObject(data['source']) ? data['source'] : undefined;
        const sourceKind = source?.['kind'];
        if (typeof sourceKind === 'string') {
          if (STUDIO_CONTEXT_SOURCE_KINDS.has(sourceKind) || sourceKind !== 'user') {
            return { mutated: false, mutatedLayers: [], deletedLayerIds: [] };
          }
        }
        const text = extractTextFromContentBlocks(data['content']);
        if (text.trim().length === 0) {
          return { mutated: false, mutatedLayers: [], deletedLayerIds: [] };
        }
        const targetTurn = currentTurnNumber > 0 ? currentTurnNumber : 1;
        currentTurnNumber = targetTurn;
        const turnState = ensureTurn(targetTurn);
        const combined =
          turnState.userText !== undefined && turnState.userText.length > 0
            ? `${turnState.userText}\n${text}`
            : text;
        turnState.userText = combined;
        turnState.mentions = extractStudioAssetMentions(combined);
        if (
          targetTurn === 1 &&
          !sessionTitleEntries.has(targetSessionId) &&
          readSummaryTitle(knownSessionsById.get(targetSessionId)) === undefined
        ) {
          const snippet = derivePromptTitleSnippet(text);
          if (snippet !== undefined) {
            sessionTitleEntries.set(targetSessionId, {
              title: snippet,
              source: 'fallback',
            });
            ensureKnownSession(targetSessionId, { blank: false });
            rebuildSessionsList();
          }
        }
        return { mutated: true, mutatedLayers: [], deletedLayerIds: [] };
      }

      case 'assistant/live-chunk': {
        const turn = data['turn'];
        const step = data['step'];
        const chunk = isPlainObject(data['chunk']) ? data['chunk'] : undefined;
        if (typeof turn !== 'number' || typeof step !== 'number' || chunk === undefined) {
          return { mutated: false, mutatedLayers: [], deletedLayerIds: [] };
        }
        currentTurnNumber = Math.max(currentTurnNumber, turn);
        const turnState = ensureTurn(turn);
        turnState.status = 'streaming';

        const chunkType = chunk['type'];
        if (chunkType === 'text-delta' && typeof chunk['text'] === 'string') {
          const prevText = turnState.liveStepText.get(step) ?? '';
          turnState.liveStepText.set(step, `${prevText}${chunk['text']}`);
          return { mutated: true, mutatedLayers: [], deletedLayerIds: [] };
        }

        if (chunkType === 'reasoning-delta' && typeof chunk['text'] === 'string') {
          const index = typeof chunk['index'] === 'number' ? chunk['index'] : 0;
          const rKey = `${step}:${index}`;
          const prev = turnState.reasoningMap.get(rKey);
          turnState.reasoningMap.set(rKey, {
            id: `sr-${turn}-${step}-${index}`,
            step,
            text: `${prev?.text ?? ''}${chunk['text']}`,
            streaming: true,
          });
          return { mutated: true, mutatedLayers: [], deletedLayerIds: [] };
        }

        if (chunkType === 'tool-call-delta' && typeof chunk['id'] === 'string') {
          const callId = chunk['id'];
          const prev = turnState.toolCallsMap.get(callId);
          const name = typeof chunk['name'] === 'string' ? chunk['name'] : (prev?.name ?? '');
          const delta = typeof chunk['argumentsDelta'] === 'string' ? chunk['argumentsDelta'] : '';
          const nextArgs = `${prev?.argumentsRaw ?? ''}${delta}`;
          const parsedTarget = prev?.targetLayerId ?? tryParseLayerIdFromArgs(nextArgs);
          if (prev === undefined) {
            turnState.toolCallOrder.push(callId);
          }
          turnState.toolCallsMap.set(callId, {
            callId,
            step,
            name,
            argumentsRaw: nextArgs,
            status: prev?.status ?? 'running',
            ...(prev?.ok !== undefined ? { ok: prev.ok } : {}),
            ...(prev?.errorCode !== undefined ? { errorCode: prev.errorCode } : {}),
            ...(prev?.errorMessage !== undefined ? { errorMessage: prev.errorMessage } : {}),
            mutatedLayerIds: prev?.mutatedLayerIds ?? [],
            deletedLayerIds: prev?.deletedLayerIds ?? [],
            ...(prev?.designedFrontendMode !== undefined
              ? { designedFrontendMode: prev.designedFrontendMode }
              : {}),
            ...(parsedTarget !== undefined ? { targetLayerId: parsedTarget } : {}),
          });
          return { mutated: true, mutatedLayers: [], deletedLayerIds: [] };
        }

        return { mutated: false, mutatedLayers: [], deletedLayerIds: [] };
      }

      case 'assistant/message': {
        const turn = data['turn'];
        const step = data['step'];
        const message = isPlainObject(data['message']) ? data['message'] : undefined;
        if (typeof turn !== 'number' || typeof step !== 'number' || message === undefined) {
          return { mutated: false, mutatedLayers: [], deletedLayerIds: [] };
        }
        currentTurnNumber = Math.max(currentTurnNumber, turn);
        const turnState = ensureTurn(turn);

        const rawText = extractTextFromContentBlocks(message['content']);
        turnState.liveStepText.delete(step);
        if (rawText.length > 0) {
          turnState.committedStepText.set(step, rawText);
        }

        const reasoningTexts = extractReasoningFromContentBlocks(message['content']);
        for (const [rKey, entry] of turnState.reasoningMap.entries()) {
          if (entry.step === step) {
            turnState.reasoningMap.delete(rKey);
          }
        }
        reasoningTexts.forEach((text, idx) => {
          turnState.reasoningMap.set(`${step}:${idx}`, {
            id: `sr-${turn}-${step}-${idx}`,
            step,
            text,
            streaming: false,
          });
        });

        if (Array.isArray(message['content'])) {
          for (const block of message['content']) {
            if (
              isPlainObject(block) &&
              block['type'] === 'tool-call' &&
              typeof block['id'] === 'string' &&
              typeof block['name'] === 'string'
            ) {
              const callId = block['id'];
              const prev = turnState.toolCallsMap.get(callId);
              const argumentsRaw =
                typeof block['arguments'] === 'string'
                  ? block['arguments']
                  : (prev?.argumentsRaw ?? '');
              const parsedTarget = prev?.targetLayerId ?? tryParseLayerIdFromArgs(argumentsRaw);
              if (prev === undefined) {
                turnState.toolCallOrder.push(callId);
              }
              turnState.toolCallsMap.set(callId, {
                callId,
                step,
                name: block['name'],
                argumentsRaw,
                status: prev?.status ?? 'running',
                ...(prev?.ok !== undefined ? { ok: prev.ok } : {}),
                ...(prev?.errorCode !== undefined ? { errorCode: prev.errorCode } : {}),
                ...(prev?.errorMessage !== undefined ? { errorMessage: prev.errorMessage } : {}),
                mutatedLayerIds: prev?.mutatedLayerIds ?? [],
                deletedLayerIds: prev?.deletedLayerIds ?? [],
                ...(prev?.designedFrontendMode !== undefined
                  ? { designedFrontendMode: prev.designedFrontendMode }
                  : {}),
                ...(parsedTarget !== undefined ? { targetLayerId: parsedTarget } : {}),
              });
            }
          }
        }

        if (data['interrupted'] === true) {
          turnState.status = 'interrupted';
        }
        return { mutated: true, mutatedLayers: [], deletedLayerIds: [] };
      }

      case 'tool/call': {
        const turn = data['turn'];
        const step = data['step'];
        const callId = data['callId'];
        const name = data['name'];
        const args = data['arguments'];
        if (
          typeof turn !== 'number' ||
          typeof step !== 'number' ||
          typeof callId !== 'string' ||
          typeof name !== 'string'
        ) {
          return { mutated: false, mutatedLayers: [], deletedLayerIds: [] };
        }
        const turnState = ensureTurn(turn);
        const prev = turnState.toolCallsMap.get(callId);
        const argumentsRaw = typeof args === 'string' ? args : (prev?.argumentsRaw ?? '');
        const parsedTarget = prev?.targetLayerId ?? tryParseLayerIdFromArgs(argumentsRaw);
        if (prev === undefined) {
          turnState.toolCallOrder.push(callId);
        }
        turnState.toolCallsMap.set(callId, {
          callId,
          step,
          name,
          argumentsRaw,
          status: prev?.status ?? 'running',
          ...(prev?.ok !== undefined ? { ok: prev.ok } : {}),
          ...(prev?.errorCode !== undefined ? { errorCode: prev.errorCode } : {}),
          ...(prev?.errorMessage !== undefined ? { errorMessage: prev.errorMessage } : {}),
          mutatedLayerIds: prev?.mutatedLayerIds ?? [],
          deletedLayerIds: prev?.deletedLayerIds ?? [],
          ...(prev?.designedFrontendMode !== undefined
            ? { designedFrontendMode: prev.designedFrontendMode }
            : {}),
          ...(parsedTarget !== undefined ? { targetLayerId: parsedTarget } : {}),
        });
        return { mutated: true, mutatedLayers: [], deletedLayerIds: [] };
      }

      case 'tool/result': {
        const turn = data['turn'];
        const step = data['step'];
        const message = isPlainObject(data['message']) ? data['message'] : undefined;
        if (typeof turn !== 'number' || typeof step !== 'number' || message === undefined) {
          return { mutated: false, mutatedLayers: [], deletedLayerIds: [] };
        }
        const source = isPlainObject(message['source']) ? message['source'] : undefined;
        const callId =
          typeof source?.['callId'] === 'string'
            ? source['callId']
            : typeof message['callId'] === 'string'
              ? message['callId']
              : typeof data['callId'] === 'string'
                ? data['callId']
                : undefined;
        if (callId === undefined) {
          return { mutated: false, mutatedLayers: [], deletedLayerIds: [] };
        }

        const turnState = ensureTurn(turn);
        const prev = turnState.toolCallsMap.get(callId);
        if (prev === undefined) {
          turnState.toolCallOrder.push(callId);
        }

        const resultText = extractTextFromContentBlocks(message['content']);
        const resultJson = tryParseJson(resultText);
        const parsed = parseToolResultMutations(resultJson);

        const errObj = isPlainObject(data['error']) ? data['error'] : undefined;
        const transportIsError = message['isError'] === true || errObj !== undefined;
        const effectiveOk =
          parsed.ok !== undefined ? parsed.ok && !transportIsError : !transportIsError;
        const errorCode =
          parsed.errorCode ??
          (typeof errObj?.['code'] === 'string'
            ? errObj['code']
            : typeof errObj?.['reason'] === 'string'
              ? errObj['reason']
              : undefined);
        const errorMessage =
          parsed.errorMessage ??
          (typeof errObj?.['message'] === 'string'
            ? errObj['message']
            : !effectiveOk && resultText.trim().length > 0
              ? resultText.trim()
              : undefined);

        const resolvedName =
          prev?.name ??
          (typeof source?.['toolName'] === 'string'
            ? source['toolName']
            : typeof data['name'] === 'string'
              ? data['name']
              : 'tool');

        const targetLayerId =
          parsed.targetLayerId ??
          prev?.targetLayerId ??
          tryParseLayerIdFromArgs(prev?.argumentsRaw ?? '');

        turnState.toolCallsMap.set(callId, {
          callId,
          step,
          name: resolvedName,
          argumentsRaw: prev?.argumentsRaw ?? '',
          status: effectiveOk ? 'success' : 'error',
          ok: effectiveOk,
          ...(errorCode !== undefined ? { errorCode } : {}),
          ...(errorMessage !== undefined ? { errorMessage } : {}),
          mutatedLayerIds: parsed.mutatedLayers.map((layer) => layer.id),
          deletedLayerIds: parsed.deletedLayerIds,
          ...(parsed.designedFrontendMode !== undefined
            ? { designedFrontendMode: parsed.designedFrontendMode }
            : {}),
          ...(targetLayerId !== undefined ? { targetLayerId } : {}),
        });

        let liveMutatedLayers: readonly PromptLayerDef[] = [];
        let liveDeletedLayerIds: readonly LayerId[] = [];
        if (!isLive) {
          // Record historical call IDs so reconnects never replay stale tool mutations over live edits.
          seenAppliedToolCallIds.add(callId);
        } else if (!seenAppliedToolCallIds.has(callId)) {
          seenAppliedToolCallIds.add(callId);
          if (effectiveOk) {
            liveMutatedLayers = parsed.mutatedLayers;
            liveDeletedLayerIds = parsed.deletedLayerIds;
          }
        }

        return {
          mutated: true,
          mutatedLayers: liveMutatedLayers,
          deletedLayerIds: liveDeletedLayerIds,
        };
      }

      case 'turn/end': {
        const turn = data['turn'];
        const reason = isPlainObject(data['reason']) ? data['reason'] : undefined;
        if (typeof turn !== 'number' || reason === undefined) {
          return { mutated: false, mutatedLayers: [], deletedLayerIds: [] };
        }
        const turnState = ensureTurn(turn);

        for (const [step, liveText] of turnState.liveStepText.entries()) {
          if (liveText.length > 0 && !turnState.committedStepText.has(step)) {
            turnState.committedStepText.set(step, liveText);
          }
        }
        turnState.liveStepText.clear();

        for (const [rKey, entry] of turnState.reasoningMap.entries()) {
          if (entry.streaming) {
            turnState.reasoningMap.set(rKey, { ...entry, streaming: false });
          }
        }

        const kind = reason['kind'];
        if (kind === 'completed' || kind === 'max-tokens' || kind === 'forked') {
          turnState.status = 'completed';
        } else if (kind === 'aborted' || kind === 'blocked') {
          turnState.status = 'aborted';
        } else if (kind === 'interrupted') {
          turnState.status = 'interrupted';
        } else if (kind === 'error') {
          turnState.status = 'error';
          const errPayload = isPlainObject(reason['error']) ? reason['error'] : undefined;
          if (typeof errPayload?.['message'] === 'string') {
            turnState.errorMessage = errPayload['message'];
          }
        }
        return { mutated: true, mutatedLayers: [], deletedLayerIds: [] };
      }

      default:
        return { mutated: false, mutatedLayers: [], deletedLayerIds: [] };
    }
  };

  const stopFollow = (): void => {
    followEpoch += 1;
    if (followAbortController !== null) {
      followAbortController.abort();
      followAbortController = null;
    }
  };

  const attachFollow = (sessionId: SessionId): void => {
    stopFollow();
    const followFn = deps.remote.session?.follow;
    if (typeof followFn !== 'function' || disposed) {
      return;
    }

    const myEpoch = followEpoch;
    const abortController = new AbortController();
    followAbortController = abortController;
    const attemptTurnStep = new Map<string, { readonly turn: number; readonly step: number }>();

    const runFollow = async (): Promise<void> => {
      try {
        const stream = followFn(
          {
            address: { kind: 'session', sessionId },
            activate: true,
            assistantStream: true,
            maxMessages: 5000,
          },
          abortController.signal,
        );

        for await (const frame of stream) {
          if (disposed || abortController.signal.aborted || myEpoch !== followEpoch) {
            break;
          }

          if (frame.type === 'snapshot') {
            turnsByNumber = new Map();
            currentTurnNumber = 0;
            attemptTurnStep.clear();
            for (const rec of frame.records) {
              foldEvent(rec.event, false, sessionId);
            }

            const activeAttempt = frame.assistantStream?.activeAttempt;
            if (activeAttempt !== undefined) {
              attemptTurnStep.set(activeAttempt.attemptId, {
                turn: activeAttempt.turn,
                step: activeAttempt.step,
              });
              for (const rec of activeAttempt.stream) {
                if (!isPlainObject(rec)) {
                  continue;
                }
                const recType = rec['type'];
                const time0 = typeof rec['time0'] === 'number' ? rec['time0'] : Date.now();
                const index = typeof rec['index'] === 'number' ? rec['index'] : 0;
                const texts = Array.isArray(rec['texts'])
                  ? rec['texts'].filter((t): t is string => typeof t === 'string')
                  : [];

                if (recType === 'text-chunks' && texts.length > 0) {
                  foldEvent(
                    {
                      type: 'assistant/live-chunk',
                      time: time0,
                      data: {
                        attemptId: activeAttempt.attemptId,
                        turn: activeAttempt.turn,
                        step: activeAttempt.step,
                        chunk: { type: 'text-delta', index, text: texts.join('') },
                      },
                    },
                    false,
                    sessionId,
                  );
                } else if (recType === 'reasoning-chunks' && texts.length > 0) {
                  foldEvent(
                    {
                      type: 'assistant/live-chunk',
                      time: time0,
                      data: {
                        attemptId: activeAttempt.attemptId,
                        turn: activeAttempt.turn,
                        step: activeAttempt.step,
                        chunk: { type: 'reasoning-delta', index, text: texts.join('') },
                      },
                    },
                    false,
                    sessionId,
                  );
                }
              }
              isStreaming = true;
            } else {
              isStreaming = false;
            }
            publish();
          } else if (frame.type === 'event') {
            const outcome = foldEvent(frame.event, true, sessionId);
            let streamingChanged = false;
            if (frame.event.type === 'turn/start' && !isStreaming) {
              isStreaming = true;
              streamingChanged = true;
            } else if (frame.event.type === 'turn/end' && isStreaming) {
              isStreaming = false;
              streamingChanged = true;
            }
            if (outcome.mutated || streamingChanged) {
              publish();
            }
            if (outcome.mutatedLayers.length > 0) {
              deps.onLayersMutated?.(outcome.mutatedLayers);
            }
            if (outcome.deletedLayerIds.length > 0) {
              deps.onLayersDeleted?.(outcome.deletedLayerIds);
            }
            if (frame.event.type === 'turn/end') {
              void refreshSessions();
            }
          } else if (frame.type === 'assistant-stream') {
            const inner = frame.frame;
            if (inner.type === 'start') {
              attemptTurnStep.set(inner.attemptId, { turn: inner.turn, step: inner.step });
              if (!isStreaming) {
                isStreaming = true;
                publish();
              }
            } else if (inner.type === 'chunk') {
              const meta = attemptTurnStep.get(inner.attemptId);
              if (meta !== undefined) {
                const outcome = foldEvent(
                  {
                    type: 'assistant/live-chunk',
                    time: inner.time,
                    data: {
                      attemptId: inner.attemptId,
                      turn: meta.turn,
                      step: meta.step,
                      chunk: inner.chunk,
                    },
                  },
                  true,
                  sessionId,
                );
                if (outcome.mutated) {
                  publish();
                }
              }
            } else if (inner.type === 'end') {
              attemptTurnStep.delete(inner.attemptId);
            }
          }
        }
      } catch (err: unknown) {
        if (
          disposed ||
          abortController.signal.aborted ||
          myEpoch !== followEpoch ||
          (err instanceof DOMException && err.name === 'AbortError')
        ) {
          return;
        }
        isStreaming = false;
        lastError = err instanceof Error ? err.message : String(err);
        publish();
      }
    };

    void runFollow();
  };

  const pushWorkspaceContextToHost = async (
    sessionId: SessionId,
    focus: Readonly<StudioWorkspaceFocus>,
    signal?: AbortSignal,
  ): Promise<void> => {
    await deps.rpc.call(
      'studio/setWorkspaceContext',
      {
        sessionId,
        ...(focus.activeProjectId !== undefined ? { activeProjectId: focus.activeProjectId } : {}),
        ...(focus.focusedLayerId !== undefined ? { focusedLayerId: focus.focusedLayerId } : {}),
      },
      signal,
    );
  };

  const refreshSessions = async (signal?: AbortSignal): Promise<void> => {
    const listFn = deps.remote.session?.list;
    if (typeof listFn !== 'function') {
      return;
    }
    const res = await listFn({}, signal);
    if (disposed || signal?.aborted === true || !res.ok) {
      return;
    }
    const studioSessions = res.value.items.filter((item) => isStudioAgentSessionSummary(item));
    const serverIds = new Set<SessionId>();
    for (const item of studioSessions) {
      serverIds.add(item.sessionId);
      knownSessionsById.set(item.sessionId, item);
    }

    // Preserve locally created / currently active sessions that the host list hasn't indexed yet,
    // while pruning sessions that no longer exist on the host.
    for (const existingId of [...knownSessionsById.keys()]) {
      if (
        !serverIds.has(existingId) &&
        !locallyCreatedSessionIds.has(existingId) &&
        existingId !== activeSessionId
      ) {
        knownSessionsById.delete(existingId);
      }
    }

    if (
      activeSessionId !== undefined &&
      studioSessions.length > 0 &&
      !serverIds.has(activeSessionId) &&
      !locallyCreatedSessionIds.has(activeSessionId)
    ) {
      // Only drop stale persisted IDs when there are no local turns and follow hasn't started.
      if (turnsByNumber.size === 0 && followAbortController === null) {
        knownSessionsById.delete(activeSessionId);
        activeSessionId = studioSessions[0]?.sessionId;
        deps.onSessionChange?.(activeSessionId);
      }
    }

    rebuildSessionsList();
    publish();
  };

  const refreshMediaAssets = async (signal?: AbortSignal): Promise<void> => {
    try {
      const res = await deps.rpc.call('assets/listMedia', {}, signal);
      if (disposed || signal?.aborted === true || !res.ok) {
        return;
      }
      mediaAssets = res.value.media;
      publish();
    } catch {
      if (signal?.aborted === true) {
        return;
      }
    }
  };

  const refreshImageGenConfig = async (signal?: AbortSignal): Promise<void> => {
    try {
      const res = await deps.rpc.call('imageGen/getConfig', {}, signal);
      if (disposed || signal?.aborted === true || !res.ok) {
        return;
      }
      imageGenConfig = res.value;
      publish();
    } catch {
      if (signal?.aborted === true) {
        return;
      }
    }
  };

  const refreshModelCatalog = async (): Promise<void> => {
    const catalogFn = deps.remote.models?.catalog;
    if (typeof catalogFn !== 'function') {
      return;
    }
    const res = await catalogFn();
    if (disposed || !res.ok) {
      return;
    }
    modelCatalog = {
      defaultProvider: res.value.default.provider,
      defaultModel: res.value.default.model,
      groups: res.value.groups.map((g) => ({
        id: g.id,
        name: g.name,
        models: g.models.map((m) => ({ id: m.id, name: m.name })),
      })),
    };
    publish();
  };

  const createNewSession = async (
    options?: Readonly<{ readonly title?: string; readonly signal?: AbortSignal }>,
  ): Promise<SessionId | undefined> => {
    options?.signal?.throwIfAborted();
    creatingSession = true;
    lastError = null;
    publish();

    try {
      const res = await deps.rpc.call(
        'studio/createSession',
        {
          ...(workspaceFocus.activeProjectId !== undefined
            ? { activeProjectId: workspaceFocus.activeProjectId }
            : {}),
          ...(workspaceFocus.focusedLayerId !== undefined
            ? { focusedLayerId: workspaceFocus.focusedLayerId }
            : {}),
          ...(options?.title !== undefined && options.title.trim().length > 0
            ? { title: options.title.trim() }
            : {}),
          ...(selectedModel !== undefined
            ? { provider: selectedModel.provider, model: selectedModel.model }
            : {}),
        },
        options?.signal,
      );

      if (disposed || options?.signal?.aborted === true) {
        return undefined;
      }

      if (!res.ok) {
        lastError = res.error.message;
        publish();
        return undefined;
      }

      const nextSessionId = res.value.sessionId;
      const explicitTitle =
        options?.title !== undefined && options.title.trim().length > 0
          ? options.title.trim()
          : undefined;
      retainActiveSessionBeforeSwitch();
      if (explicitTitle !== undefined) {
        sessionTitleEntries.set(nextSessionId, { title: explicitTitle, source: 'event' });
      }
      locallyCreatedSessionIds.add(nextSessionId);
      knownSessionsById.set(
        nextSessionId,
        createSyntheticSessionSummary(nextSessionId, nextSessionUpdatedAt(), explicitTitle),
      );

      activeSessionId = nextSessionId;
      turnsByNumber = new Map();
      currentTurnNumber = 0;
      isStreaming = false;
      rebuildSessionsList();
      deps.onSessionChange?.(nextSessionId);
      publish();

      attachFollow(nextSessionId);
      void refreshSessions(options?.signal);
      return nextSessionId;
    } finally {
      if (!disposed) {
        creatingSession = false;
        publish();
      }
    }
  };

  const startNewConversation = (): void => {
    if (disposed || (activeSessionId === undefined && turnsByNumber.size === 0)) {
      return;
    }
    retainActiveSessionBeforeSwitch();
    stopFollow();
    activeSessionId = undefined;
    turnsByNumber = new Map();
    currentTurnNumber = 0;
    isStreaming = false;
    lastError = null;
    deps.onSessionChange?.(undefined);
    publish();
  };

  return {
    getSnapshot(): StudioAgentSnapshot {
      return store.getSnapshot();
    },

    subscribe(listener: () => void): () => void {
      return store.subscribe(listener);
    },

    async bootstrap(signal?: AbortSignal): Promise<void> {
      await Promise.all([
        refreshSessions(signal),
        refreshMediaAssets(signal),
        refreshImageGenConfig(signal),
        refreshModelCatalog(),
      ]);
      if (disposed || signal?.aborted === true) {
        return;
      }
      if (activeSessionId !== undefined && followAbortController === null) {
        attachFollow(activeSessionId);
      }
    },

    refreshSessions,
    refreshMediaAssets,
    refreshImageGenConfig,

    selectSession(sessionId: SessionId | undefined): void {
      if (sessionId === undefined) {
        startNewConversation();
        return;
      }
      if (activeSessionId === sessionId && followAbortController !== null) {
        return;
      }
      retainActiveSessionBeforeSwitch();
      stopFollow();
      activeSessionId = sessionId;
      turnsByNumber = new Map();
      currentTurnNumber = 0;
      isStreaming = false;
      lastError = null;
      deps.onSessionChange?.(sessionId);
      publish();

      attachFollow(sessionId);
      if (
        workspaceFocus.activeProjectId !== undefined ||
        workspaceFocus.focusedLayerId !== undefined
      ) {
        void pushWorkspaceContextToHost(sessionId, workspaceFocus);
      }
    },

    startNewConversation,

    createNewSession,

    async sendPrompt(text: string, signal?: AbortSignal): Promise<StudioAgentActionOutcome> {
      const trimmed = text.trim();
      if (trimmed.length === 0) {
        return { ok: false, code: 'EMPTY_PROMPT', message: 'Prompt cannot be empty' };
      }
      signal?.throwIfAborted();
      lastError = null;
      publish();

      let targetSessionId = activeSessionId;
      if (targetSessionId === undefined) {
        targetSessionId = await createNewSession(signal !== undefined ? { signal } : undefined);
        if (targetSessionId === undefined) {
          return {
            ok: false,
            code: 'CREATE_SESSION_FAILED',
            message: lastError ?? 'Failed to create Studio session',
          };
        }
      } else if (followAbortController === null) {
        attachFollow(targetSessionId);
      }

      if (
        !sessionTitleEntries.has(targetSessionId) &&
        readSummaryTitle(knownSessionsById.get(targetSessionId)) === undefined
      ) {
        const promptSnippet = derivePromptTitleSnippet(trimmed);
        if (promptSnippet !== undefined) {
          sessionTitleEntries.set(targetSessionId, {
            title: promptSnippet,
            source: 'fallback',
          });
        }
      }
      ensureKnownSession(targetSessionId, { blank: false, touchUpdatedAt: true });
      rebuildSessionsList();
      publish();

      const promptFn = deps.remote.session?.prompt;
      if (typeof promptFn !== 'function') {
        const message = 'Session prompt remote is unavailable';
        lastError = message;
        publish();
        return { ok: false, code: 'PROMPT_UNAVAILABLE', message };
      }

      const tz = readClientTimeZone();
      const res = await promptFn(
        {
          requestId: mintRequestId(),
          sessionId: targetSessionId,
          mode: 'queue',
          content: [{ type: 'text', text: trimmed }],
          ...(tz !== undefined ? { clientTimeZone: tz } : {}),
        },
        signal,
      );

      if (!res.ok) {
        lastError = res.error.message;
        publish();
        return { ok: false, code: res.error.code, message: res.error.message };
      }

      void refreshSessions(signal);
      return { ok: true };
    },

    async cancelTurn(): Promise<StudioAgentActionOutcome> {
      if (activeSessionId === undefined) {
        return { ok: false, code: 'NO_ACTIVE_SESSION', message: 'No active Studio session' };
      }
      const cancelFn = deps.remote.session?.cancel;
      if (typeof cancelFn !== 'function') {
        return { ok: false, code: 'CANCEL_UNAVAILABLE', message: 'Cancel remote is unavailable' };
      }
      const res = await cancelFn({ sessionId: activeSessionId });
      if (!res.ok) {
        lastError = res.error.message;
        publish();
        return { ok: false, code: res.error.code, message: res.error.message };
      }
      return { ok: true };
    },

    async selectModel(
      selection: Readonly<{ readonly provider: string; readonly model: string }>,
    ): Promise<StudioAgentActionOutcome> {
      selectedModel = {
        provider: selection.provider,
        model: selection.model,
      };
      lastError = null;
      publish();

      const selectModelFn = deps.remote.session?.selectModel;
      if (activeSessionId !== undefined && typeof selectModelFn === 'function') {
        const res = await selectModelFn({
          sessionId: activeSessionId,
          provider: selection.provider,
          model: selection.model,
        });
        if (!res.ok) {
          lastError = res.error.message;
          publish();
          return { ok: false, code: res.error.code, message: res.error.message };
        }
      }

      return { ok: true };
    },

    async syncWorkspaceContext(
      focus: Readonly<StudioWorkspaceFocus>,
      signal?: AbortSignal,
    ): Promise<void> {
      const normalized: StudioWorkspaceFocus = {
        ...(focus.activeProjectId !== undefined ? { activeProjectId: focus.activeProjectId } : {}),
        ...(focus.focusedLayerId !== undefined ? { focusedLayerId: focus.focusedLayerId } : {}),
      };
      if (workspaceFocusEquals(workspaceFocus, normalized)) {
        return;
      }
      workspaceFocus = normalized;
      publish();

      if (activeSessionId !== undefined) {
        await pushWorkspaceContextToHost(activeSessionId, normalized, signal);
      }
    },

    async uploadMediaFile(
      input: Readonly<StudioUploadMediaInput>,
    ): Promise<StudioMediaUploadOutcome> {
      input.signal?.throwIfAborted();
      uploadingMedia = true;
      lastError = null;
      publish();

      try {
        const rawLabel = (input.label ?? input.fileName).trim();
        const safeLabel = (rawLabel.length > 0 ? rawLabel : 'media-asset').slice(0, 160);
        const cleanMime = input.mimeType?.trim();
        const res = await deps.rpc.call(
          'assets/uploadMedia',
          {
            label: safeLabel,
            ...(cleanMime !== undefined && cleanMime.length > 0 ? { mimeType: cleanMime } : {}),
            bytesBase64: input.bytesBase64,
            ...(input.tags !== undefined && input.tags.length > 0 ? { tags: [...input.tags] } : {}),
          },
          input.signal,
        );

        if (disposed || input.signal?.aborted === true) {
          return { ok: false, code: 'UPLOAD_ABORTED', message: 'Upload aborted' };
        }

        if (!res.ok) {
          lastError = res.error.message;
          publish();
          return { ok: false, code: res.error.code, message: res.error.message };
        }

        mediaAssets = upsertMediaAsset(mediaAssets, res.value.asset);
        publish();
        return {
          ok: true,
          asset: res.value.asset,
          deduplicated: res.value.deduplicated,
          mention: formatCasMention(res.value.asset.sha256),
        };
      } finally {
        if (!disposed) {
          uploadingMedia = false;
          publish();
        }
      }
    },

    clearError(): void {
      if (lastError !== null) {
        lastError = null;
        publish();
      }
    },

    dispose(): void {
      disposed = true;
      stopFollow();
    },
  };
}
