import type {
  ClientRemote,
  SessionRequestId,
  SessionSummary,
} from '@deepseek-ai/dsh-api-remotes/client';
import {
  type AssetUri,
  assetUriSchema,
  extractStudioAssetMentions,
  formatCasMention,
  formatFileMention,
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

/**
 * Extracts the owning project `LayerId` from a Studio session summary's
 * `virtualismStudioSession` projection (`activeProjectId ?? focusedLayerId`).
 */
export function readSessionOwnerProjectId(
  item: Pick<SessionSummary, 'projections'> | undefined,
): LayerId | undefined {
  const rawValues: unknown = item?.projections?.values;
  if (!isPlainObject(rawValues)) {
    return undefined;
  }
  const rawStudio: unknown = rawValues[VIRTUALISM_STUDIO_SESSION_PROJECTION_KEY];
  if (!isPlainObject(rawStudio)) {
    return undefined;
  }
  const activeRes = layerIdSchema.safeParse(rawStudio['activeProjectId']);
  if (activeRes.success) {
    return activeRes.data;
  }
  const focusedRes = layerIdSchema.safeParse(rawStudio['focusedLayerId']);
  return focusedRes.success ? focusedRes.data : undefined;
}

export type StudioAgentTurnStatus = 'streaming' | 'completed' | 'aborted' | 'error' | 'interrupted';

export type StudioAgentLiveActivity =
  | { readonly kind: 'idle' }
  | { readonly kind: 'creating-session'; readonly startedAtMs: number }
  | { readonly kind: 'submitting'; readonly startedAtMs: number }
  | { readonly kind: 'waiting-model'; readonly startedAtMs: number; readonly step: number }
  | {
      readonly kind: 'reasoning';
      readonly startedAtMs: number;
      readonly step: number;
      readonly reasoningChars: number;
    }
  | {
      readonly kind: 'streaming-tool-args';
      readonly startedAtMs: number;
      readonly step: number;
      readonly toolName: string;
      readonly streamedChars: number;
      readonly targetLayerId?: LayerId;
    }
  | {
      readonly kind: 'executing-tool';
      readonly startedAtMs: number;
      readonly step: number;
      readonly toolName: string;
      readonly targetLayerId?: LayerId;
    }
  | {
      readonly kind: 'streaming-reply';
      readonly startedAtMs: number;
      readonly step: number;
      readonly replyChars: number;
    };

export interface StudioReasoningEntry {
  readonly id: string;
  readonly step: number;
  readonly text: string;
  readonly streaming: boolean;
}

export interface StudioToolDiffHunk {
  readonly path: string;
  readonly oldText: string | null;
  readonly newText: string;
}

export interface StudioWorkspaceMutationNotice {
  readonly toolName: string;
  readonly filePath?: string;
  readonly createdProjectId?: LayerId;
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
  readonly promptPreview?: string;
  readonly scriptId?: string;
  readonly generatedAssetUri?: AssetUri;
  readonly generatedImageModel?: string;
  readonly generatedAspectRatio?: string;
  readonly generatedImageRouteId?: string;
  readonly filePath?: string;
  readonly fromPath?: string;
  readonly addedLines?: number;
  readonly removedLines?: number;
  readonly createdFile?: boolean;
  readonly diffs?: readonly StudioToolDiffHunk[];
  readonly createdProjectId?: LayerId;
  readonly validationValid?: boolean;
  readonly validationErrorCount?: number;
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
  readonly sendingPrompt: boolean;
  readonly pendingPromptText: string | null;
  readonly liveActivity: StudioAgentLiveActivity;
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

/**
 * Unified busy predicate covering session initialization, prompt submission,
 * active turn streaming, and any non-idle live activity phase.
 */
export function isStudioAgentBusy(
  snapshot: Pick<
    StudioAgentSnapshot,
    'isStreaming' | 'sendingPrompt' | 'creatingSession' | 'liveActivity'
  >,
): boolean {
  return (
    snapshot.isStreaming ||
    snapshot.sendingPrompt ||
    snapshot.creatingSession ||
    snapshot.liveActivity.kind !== 'idle'
  );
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
  readonly onWorkspaceMutated?: (notice: Readonly<StudioWorkspaceMutationNotice>) => void;
  readonly onTurnSettled?: (sessionId: SessionId) => void;
  readonly onSessionChange?: (sessionId: SessionId | undefined) => void;
  readonly onProjectSessionsChange?: (byProject: Readonly<Record<string, SessionId>>) => void;
  readonly initialSessionId?: SessionId;
  readonly initialSessionsByProject?: Readonly<Record<string, SessionId>>;
  readonly autoSelectProjectSession?: boolean;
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

const EMPTY_MENTIONS: StudioAssetMentions = {
  layerIds: [],
  casSha256s: [],
  elements: [],
  fileMentions: [],
};
const MAX_FALLBACK_SESSION_TITLE_CHARS = 48;
const MAX_TOOL_PROMPT_PREVIEW_CHARS = 96;
const MAX_TOOL_SCRIPT_ID_CHARS = 64;
const MAX_PARTIAL_JSON_SCAN_CHARS = 1024;
const STUDIO_GENERATE_IMAGE_TOOL_NAME = 'studio_generate_image';
const STUDIO_TEST_MECHANIC_TOOL_NAME = 'studio_test_mechanic';
const WORKSPACE_MUTATING_TOOL_NAMES: ReadonlySet<string> = new Set([
  'studio_write_file',
  'studio_edit_file',
  'studio_move_file',
  'studio_delete_file',
  'studio_create_project',
  'studio_generate_image',
]);
const MAX_TOOL_FILE_PATH_CHARS = 180;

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
  ownerProjectId?: LayerId,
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
        ...(ownerProjectId !== undefined
          ? {
              [VIRTUALISM_STUDIO_SESSION_PROJECTION_KEY]: {
                schemaVersion: 1,
                activeProjectId: ownerProjectId,
                createdAtMs: updatedAt,
              },
            }
          : {}),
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

function extractJsonStringProperty(
  raw: string,
  fieldName: string,
  requireClosedQuote: boolean,
): string | undefined {
  if (raw.trim().length === 0) {
    return undefined;
  }
  const parsed = tryParseJson(raw);
  if (isPlainObject(parsed)) {
    const value = parsed[fieldName];
    return typeof value === 'string' ? value : undefined;
  }

  // Bounded fallback scan for incomplete streaming JSON payloads before the closing `}`.
  const keyToken = `"${fieldName}"`;
  let searchFrom = 0;
  while (searchFrom < raw.length) {
    const keyIdx = raw.indexOf(keyToken, searchFrom);
    if (keyIdx === -1) {
      return undefined;
    }

    let prevIdx = keyIdx - 1;
    while (prevIdx >= 0 && /\s/.test(raw[prevIdx] ?? '')) {
      prevIdx -= 1;
    }
    const prevChar = prevIdx >= 0 ? raw[prevIdx] : undefined;
    if (prevChar !== undefined && prevChar !== '{' && prevChar !== ',') {
      searchFrom = keyIdx + keyToken.length;
      continue;
    }

    let cursor = keyIdx + keyToken.length;
    while (cursor < raw.length && /\s/.test(raw[cursor] ?? '')) {
      cursor += 1;
    }
    if (raw[cursor] !== ':') {
      searchFrom = keyIdx + keyToken.length;
      continue;
    }
    cursor += 1;
    while (cursor < raw.length && /\s/.test(raw[cursor] ?? '')) {
      cursor += 1;
    }
    if (raw[cursor] !== '"') {
      searchFrom = keyIdx + keyToken.length;
      continue;
    }
    cursor += 1;

    let result = '';
    let closed = false;
    while (cursor < raw.length && result.length < MAX_PARTIAL_JSON_SCAN_CHARS) {
      const ch = raw[cursor];
      if (ch === undefined) {
        break;
      }
      if (ch === '"') {
        closed = true;
        break;
      }
      if (ch === '\\') {
        const next = raw[cursor + 1];
        if (next === undefined) {
          break;
        }
        switch (next) {
          case '"':
            result += '"';
            cursor += 2;
            break;
          case '\\':
            result += '\\';
            cursor += 2;
            break;
          case '/':
            result += '/';
            cursor += 2;
            break;
          case 'n':
            result += '\n';
            cursor += 2;
            break;
          case 'r':
            result += '\r';
            cursor += 2;
            break;
          case 't':
            result += '\t';
            cursor += 2;
            break;
          case 'u': {
            const hex = raw.slice(cursor + 2, cursor + 6);
            if (/^[0-9a-fA-F]{4}$/.test(hex)) {
              result += String.fromCharCode(Number.parseInt(hex, 16));
              cursor += 6;
            } else {
              return requireClosedQuote ? undefined : result;
            }
            break;
          }
          default:
            result += next;
            cursor += 2;
            break;
        }
      } else {
        result += ch;
        cursor += 1;
      }
    }

    if (requireClosedQuote && !closed) {
      return undefined;
    }
    return result;
  }

  return undefined;
}

function tryParseLayerIdFromArgs(argumentsRaw: string): LayerId | undefined {
  const rawId =
    extractJsonStringProperty(argumentsRaw, 'layerId', true) ??
    extractJsonStringProperty(argumentsRaw, 'id', true);
  if (rawId === undefined) {
    return undefined;
  }
  const res = layerIdSchema.safeParse(rawId);
  return res.success ? res.data : undefined;
}

function tryParsePromptPreviewFromArgs(argumentsRaw: string): string | undefined {
  const rawPrompt = extractJsonStringProperty(argumentsRaw, 'prompt', false);
  if (rawPrompt === undefined) {
    return undefined;
  }
  const collapsed = rawPrompt.replace(/\s+/g, ' ').trim();
  if (collapsed.length === 0) {
    return undefined;
  }
  return collapsed.length > MAX_TOOL_PROMPT_PREVIEW_CHARS
    ? `${collapsed.slice(0, MAX_TOOL_PROMPT_PREVIEW_CHARS - 1)}…`
    : collapsed;
}

function tryParseScriptIdFromArgs(argumentsRaw: string): string | undefined {
  const rawScriptId = extractJsonStringProperty(argumentsRaw, 'scriptId', true);
  if (rawScriptId === undefined) {
    return undefined;
  }
  const trimmed = rawScriptId.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  return trimmed.slice(0, MAX_TOOL_SCRIPT_ID_CHARS);
}

function tryParseFilePathFromArgs(argumentsRaw: string): {
  readonly filePath?: string;
  readonly fromPath?: string;
} {
  const rawPath =
    extractJsonStringProperty(argumentsRaw, 'path', true) ??
    extractJsonStringProperty(argumentsRaw, 'outputPath', true) ??
    extractJsonStringProperty(argumentsRaw, 'toPath', true) ??
    extractJsonStringProperty(argumentsRaw, 'scriptPath', true);
  const rawFrom = extractJsonStringProperty(argumentsRaw, 'fromPath', true);
  const filePath =
    rawPath !== undefined && rawPath.trim().length > 0
      ? rawPath.trim().slice(0, MAX_TOOL_FILE_PATH_CHARS)
      : undefined;
  const fromPath =
    rawFrom !== undefined && rawFrom.trim().length > 0
      ? rawFrom.trim().slice(0, MAX_TOOL_FILE_PATH_CHARS)
      : undefined;
  return {
    ...(filePath !== undefined ? { filePath } : {}),
    ...(fromPath !== undefined ? { fromPath } : {}),
  };
}

function extractToolArgMetadata(
  toolName: string,
  argumentsRaw: string,
  prev?: Readonly<StudioToolCallView>,
): {
  readonly targetLayerId?: LayerId;
  readonly promptPreview?: string;
  readonly scriptId?: string;
  readonly filePath?: string;
  readonly fromPath?: string;
} {
  const targetLayerId = prev?.targetLayerId ?? tryParseLayerIdFromArgs(argumentsRaw);
  const promptPreview =
    toolName === STUDIO_GENERATE_IMAGE_TOOL_NAME
      ? (tryParsePromptPreviewFromArgs(argumentsRaw) ?? prev?.promptPreview)
      : prev?.promptPreview;
  const parsedPaths = tryParseFilePathFromArgs(argumentsRaw);
  const filePath = prev?.filePath ?? parsedPaths.filePath;
  const fromPath = prev?.fromPath ?? parsedPaths.fromPath;
  const scriptId =
    toolName === STUDIO_TEST_MECHANIC_TOOL_NAME
      ? (prev?.scriptId ?? tryParseScriptIdFromArgs(argumentsRaw) ?? filePath)
      : prev?.scriptId;
  return {
    ...(targetLayerId !== undefined ? { targetLayerId } : {}),
    ...(promptPreview !== undefined ? { promptPreview } : {}),
    ...(scriptId !== undefined ? { scriptId } : {}),
    ...(filePath !== undefined ? { filePath } : {}),
    ...(fromPath !== undefined ? { fromPath } : {}),
  };
}

function findRunningToolCall(
  turnState: Readonly<MutableTurnState> | undefined,
): StudioToolCallView | undefined {
  if (turnState === undefined) {
    return undefined;
  }
  for (const callId of turnState.toolCallOrder) {
    const entry = turnState.toolCallsMap.get(callId);
    if (entry?.status === 'running') {
      return entry;
    }
  }
  return undefined;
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
  readonly generatedAssetUri?: AssetUri;
  readonly generatedImageModel?: string;
  readonly generatedAspectRatio?: string;
  readonly generatedImageRouteId?: string;
  readonly filePath?: string;
  readonly fromPath?: string;
  readonly addedLines?: number;
  readonly removedLines?: number;
  readonly createdFile?: boolean;
  readonly diffs?: readonly StudioToolDiffHunk[];
  readonly createdProjectId?: LayerId;
  readonly validationValid?: boolean;
  readonly validationErrorCount?: number;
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

  const parsedUri = assetUriSchema.safeParse(resultJson['uri']);
  const generatedAssetUri = parsedUri.success ? parsedUri.data : undefined;
  const rawModel = typeof resultJson['model'] === 'string' ? resultJson['model'].trim() : '';
  const generatedImageModel = rawModel.length > 0 ? rawModel : undefined;
  const rawAspectRatio =
    typeof resultJson['aspectRatio'] === 'string' ? resultJson['aspectRatio'].trim() : '';
  const generatedAspectRatio = rawAspectRatio.length > 0 ? rawAspectRatio : undefined;
  const rawRouteId = typeof resultJson['routeId'] === 'string' ? resultJson['routeId'].trim() : '';
  const generatedImageRouteId = rawRouteId.length > 0 ? rawRouteId : undefined;

  const rawFilePathCandidate =
    typeof resultJson['path'] === 'string'
      ? resultJson['path']
      : typeof resultJson['outputPath'] === 'string'
        ? resultJson['outputPath']
        : typeof resultJson['toPath'] === 'string'
          ? resultJson['toPath']
          : typeof resultJson['manifestPath'] === 'string'
            ? resultJson['manifestPath']
            : undefined;
  const filePath =
    rawFilePathCandidate !== undefined && rawFilePathCandidate.trim().length > 0
      ? rawFilePathCandidate.trim()
      : undefined;
  const fromPath =
    typeof resultJson['fromPath'] === 'string' && resultJson['fromPath'].trim().length > 0
      ? resultJson['fromPath'].trim()
      : undefined;

  const addedLines =
    typeof resultJson['addedLines'] === 'number' && Number.isFinite(resultJson['addedLines'])
      ? Math.max(0, Math.trunc(resultJson['addedLines']))
      : undefined;
  const removedLines =
    typeof resultJson['removedLines'] === 'number' && Number.isFinite(resultJson['removedLines'])
      ? Math.max(0, Math.trunc(resultJson['removedLines']))
      : undefined;
  const createdFile =
    typeof resultJson['created'] === 'boolean' ? resultJson['created'] : undefined;

  let diffs: readonly StudioToolDiffHunk[] | undefined;
  if (Array.isArray(resultJson['diffs'])) {
    const parsedDiffs: StudioToolDiffHunk[] = [];
    for (const item of resultJson['diffs']) {
      if (
        isPlainObject(item) &&
        typeof item['path'] === 'string' &&
        (typeof item['oldText'] === 'string' || item['oldText'] === null) &&
        typeof item['newText'] === 'string'
      ) {
        parsedDiffs.push({
          path: item['path'],
          oldText: item['oldText'],
          newText: item['newText'],
        });
      }
    }
    if (parsedDiffs.length > 0) {
      diffs = parsedDiffs;
    }
  }

  let createdProjectId: LayerId | undefined;
  if (resultJson['scope'] === 'project' && resultJson['focusedInSession'] === true) {
    const parsedProjId = layerIdSchema.safeParse(resultJson['id']);
    if (parsedProjId.success) {
      createdProjectId = parsedProjId.data;
    }
  }

  const validationValid =
    typeof resultJson['valid'] === 'boolean' ? resultJson['valid'] : undefined;
  const validationErrorCount = Array.isArray(resultJson['errors'])
    ? resultJson['errors'].length
    : undefined;

  return {
    ...(ok !== undefined ? { ok } : {}),
    ...(errorCode !== undefined ? { errorCode } : {}),
    ...(errorMessage !== undefined ? { errorMessage } : {}),
    mutatedLayers,
    deletedLayerIds,
    ...(designedFrontendMode !== undefined ? { designedFrontendMode } : {}),
    ...(targetLayerId !== undefined ? { targetLayerId } : {}),
    ...(generatedAssetUri !== undefined ? { generatedAssetUri } : {}),
    ...(generatedImageModel !== undefined ? { generatedImageModel } : {}),
    ...(generatedAspectRatio !== undefined ? { generatedAspectRatio } : {}),
    ...(generatedImageRouteId !== undefined ? { generatedImageRouteId } : {}),
    ...(filePath !== undefined ? { filePath } : {}),
    ...(fromPath !== undefined ? { fromPath } : {}),
    ...(addedLines !== undefined ? { addedLines } : {}),
    ...(removedLines !== undefined ? { removedLines } : {}),
    ...(createdFile !== undefined ? { createdFile } : {}),
    ...(diffs !== undefined ? { diffs } : {}),
    ...(createdProjectId !== undefined ? { createdProjectId } : {}),
    ...(validationValid !== undefined ? { validationValid } : {}),
    ...(validationErrorCount !== undefined ? { validationErrorCount } : {}),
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
  let sendingPrompt = false;
  let pendingPromptText: string | null = null;
  let liveActivity: StudioAgentLiveActivity = { kind: 'idle' };
  let activeTurnStartedAtMs: number | undefined;
  let preSendTurnCount = 0;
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

  const autoSelectProjectSession = deps.autoSelectProjectSession === true;
  const knownSessionsById = new Map<SessionId, SessionSummary>();
  const locallyCreatedSessionIds = new Set<SessionId>();
  const localSessionOwnerById = new Map<SessionId, LayerId>();
  const selectedSessionByProject = new Map<LayerId, SessionId>();
  const explicitDraftProjects = new Set<LayerId>();
  const sessionTitleEntries = new Map<SessionId, LocalSessionTitleEntry>();
  let hasFetchedSessionList = false;

  if (deps.initialSessionsByProject !== undefined) {
    for (const [rawProjectId, sid] of Object.entries(deps.initialSessionsByProject)) {
      if (!Object.hasOwn(deps.initialSessionsByProject, rawProjectId)) {
        continue;
      }
      const parsedProjectId = layerIdSchema.safeParse(rawProjectId);
      if (parsedProjectId.success) {
        selectedSessionByProject.set(parsedProjectId.data, sid);
      }
    }
  }

  if (workspaceFocus.activeProjectId !== undefined) {
    if (
      deps.initialSessionId !== undefined &&
      !selectedSessionByProject.has(workspaceFocus.activeProjectId)
    ) {
      selectedSessionByProject.set(workspaceFocus.activeProjectId, deps.initialSessionId);
    }
    if (activeSessionId === undefined) {
      activeSessionId = selectedSessionByProject.get(workspaceFocus.activeProjectId);
    }
  }

  let followAbortController: AbortController | null = null;
  let followEpoch = 0;
  const seenAppliedToolCallIds = new Set<string>();

  const emitProjectSessionsChange = (): void => {
    if (deps.onProjectSessionsChange === undefined) {
      return;
    }
    const nextRecord: Record<string, SessionId> = {};
    for (const [projectId, sessionId] of selectedSessionByProject.entries()) {
      nextRecord[projectId] = sessionId;
    }
    deps.onProjectSessionsChange(nextRecord);
  };

  const resolveSessionOwnerProjectId = (
    sessionId: SessionId,
    item?: SessionSummary,
  ): LayerId | undefined => {
    const summary = item ?? knownSessionsById.get(sessionId);
    const fromProjection = readSessionOwnerProjectId(summary);
    if (fromProjection !== undefined) {
      return fromProjection;
    }
    return localSessionOwnerById.get(sessionId);
  };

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
    const activeProjectId = workspaceFocus.activeProjectId;
    const ordered = [...knownSessionsById.values()]
      .filter((item) => {
        if (activeProjectId === undefined) {
          return true;
        }
        return resolveSessionOwnerProjectId(item.sessionId, item) === activeProjectId;
      })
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

  const resolveTargetSessionForProject = (
    projectId: LayerId | undefined,
  ): SessionId | undefined => {
    if (projectId === undefined || explicitDraftProjects.has(projectId)) {
      return undefined;
    }
    const remembered = selectedSessionByProject.get(projectId);
    if (remembered !== undefined) {
      const rememberedOwner = resolveSessionOwnerProjectId(remembered);
      const ownerMatches = rememberedOwner === undefined || rememberedOwner === projectId;
      const existsOnServerOrLocal =
        !hasFetchedSessionList ||
        knownSessionsById.size === 0 ||
        knownSessionsById.has(remembered) ||
        locallyCreatedSessionIds.has(remembered);
      if (ownerMatches && existsOnServerOrLocal) {
        return remembered;
      }
    }
    if (autoSelectProjectSession) {
      return sessions[0]?.sessionId;
    }
    return undefined;
  };

  const ensureKnownSession = (
    sessionId: SessionId,
    options?: Readonly<{
      readonly blank?: boolean;
      readonly touchUpdatedAt?: boolean;
      readonly ownerProjectId?: LayerId;
    }>,
  ): void => {
    const existing = knownSessionsById.get(sessionId);
    const nextUpdatedAt =
      options?.touchUpdatedAt === true
        ? nextSessionUpdatedAt()
        : (existing?.updatedAt ?? nextSessionUpdatedAt());
    const effectiveOwner =
      options?.ownerProjectId ?? resolveSessionOwnerProjectId(sessionId, existing);
    if (effectiveOwner !== undefined) {
      localSessionOwnerById.set(sessionId, effectiveOwner);
    }
    if (existing === undefined) {
      const base = createSyntheticSessionSummary(
        sessionId,
        nextUpdatedAt,
        undefined,
        effectiveOwner,
      );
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

  const retainActiveSessionBeforeSwitch = (ownerProjectId?: LayerId): void => {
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
    const resolvedOwner =
      resolveSessionOwnerProjectId(activeSessionId) ??
      ownerProjectId ??
      workspaceFocus.activeProjectId;
    ensureKnownSession(activeSessionId, {
      ...(turnsByNumber.size > 0 ? { blank: false } : {}),
      ...(resolvedOwner !== undefined ? { ownerProjectId: resolvedOwner } : {}),
    });
    rebuildSessionsList();
  };

  const ensureTurnStartedAtMs = (): number => {
    if (activeTurnStartedAtMs === undefined) {
      activeTurnStartedAtMs = Date.now();
    }
    return activeTurnStartedAtMs;
  };

  const resetLiveActivity = (): void => {
    liveActivity = { kind: 'idle' };
    sendingPrompt = false;
    pendingPromptText = null;
    activeTurnStartedAtMs = undefined;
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
      sendingPrompt,
      pendingPromptText,
      liveActivity,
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
    readonly shouldRefreshMediaAssets: boolean;
    readonly workspaceMutation?: StudioWorkspaceMutationNotice;
  } => {
    const NO_CHANGE = {
      mutated: false,
      mutatedLayers: [],
      deletedLayerIds: [],
      shouldRefreshMediaAssets: false,
    } as const;
    const MUTATED_ONLY = {
      mutated: true,
      mutatedLayers: [],
      deletedLayerIds: [],
      shouldRefreshMediaAssets: false,
    } as const;

    const data = isPlainObject(event.data) ? event.data : undefined;
    if (data === undefined) {
      return NO_CHANGE;
    }

    switch (event.type) {
      case 'session/title': {
        const rawTitle = data['title'];
        if (typeof rawTitle !== 'string') {
          return NO_CHANGE;
        }
        const trimmedTitle = rawTitle.trim();
        if (trimmedTitle.length === 0) {
          return NO_CHANGE;
        }
        sessionTitleEntries.set(targetSessionId, {
          title: trimmedTitle,
          source: 'event',
        });
        ensureKnownSession(targetSessionId);
        rebuildSessionsList();
        return MUTATED_ONLY;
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
          return NO_CHANGE;
        }
        selectedModel = {
          provider,
          model,
          ...(typeof effort === 'string' && effort.length > 0 ? { reasoningEffort: effort } : {}),
        };
        return MUTATED_ONLY;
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
          return NO_CHANGE;
        }
        selectedModel = {
          provider,
          model,
          ...(typeof effort === 'string' && effort.length > 0 ? { reasoningEffort: effort } : {}),
        };
        return MUTATED_ONLY;
      }

      case 'turn/start': {
        const turn = data['turn'];
        if (typeof turn !== 'number' || !Number.isInteger(turn) || turn < 0) {
          return NO_CHANGE;
        }
        currentTurnNumber = turn;
        const turnState = ensureTurn(turn);
        turnState.status = 'streaming';
        if (isLive) {
          liveActivity = {
            kind: 'waiting-model',
            startedAtMs: ensureTurnStartedAtMs(),
            step: 1,
          };
        }
        return MUTATED_ONLY;
      }

      case 'user/message': {
        const source = isPlainObject(data['source']) ? data['source'] : undefined;
        const sourceKind = source?.['kind'];
        if (typeof sourceKind === 'string') {
          if (STUDIO_CONTEXT_SOURCE_KINDS.has(sourceKind) || sourceKind !== 'user') {
            return NO_CHANGE;
          }
        }
        const text = extractTextFromContentBlocks(data['content']);
        if (text.trim().length === 0) {
          return NO_CHANGE;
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
        if (isLive) {
          pendingPromptText = null;
          if (
            liveActivity.kind === 'idle' ||
            liveActivity.kind === 'creating-session' ||
            liveActivity.kind === 'submitting'
          ) {
            liveActivity = {
              kind: 'waiting-model',
              startedAtMs: ensureTurnStartedAtMs(),
              step: 1,
            };
          }
        }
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
        return MUTATED_ONLY;
      }

      case 'assistant/live-chunk': {
        const turn = data['turn'];
        const step = data['step'];
        const chunk = isPlainObject(data['chunk']) ? data['chunk'] : undefined;
        if (typeof turn !== 'number' || typeof step !== 'number' || chunk === undefined) {
          return NO_CHANGE;
        }
        currentTurnNumber = Math.max(currentTurnNumber, turn);
        const turnState = ensureTurn(turn);
        turnState.status = 'streaming';

        const chunkType = chunk['type'];
        if (chunkType === 'text-delta' && typeof chunk['text'] === 'string') {
          const prevText = turnState.liveStepText.get(step) ?? '';
          const nextText = `${prevText}${chunk['text']}`;
          turnState.liveStepText.set(step, nextText);
          if (isLive) {
            liveActivity = {
              kind: 'streaming-reply',
              startedAtMs: ensureTurnStartedAtMs(),
              step,
              replyChars: nextText.length,
            };
          }
          return MUTATED_ONLY;
        }

        if (chunkType === 'reasoning-delta' && typeof chunk['text'] === 'string') {
          const index = typeof chunk['index'] === 'number' ? chunk['index'] : 0;
          const rKey = `${step}:${index}`;
          const prev = turnState.reasoningMap.get(rKey);
          const updatedEntry: StudioReasoningEntry = {
            id: `sr-${turn}-${step}-${index}`,
            step,
            text: `${prev?.text ?? ''}${chunk['text']}`,
            streaming: true,
          };
          turnState.reasoningMap.set(rKey, updatedEntry);
          if (isLive) {
            liveActivity = {
              kind: 'reasoning',
              startedAtMs: ensureTurnStartedAtMs(),
              step,
              reasoningChars: updatedEntry.text.length,
            };
          }
          return MUTATED_ONLY;
        }

        if (chunkType === 'tool-call-delta' && typeof chunk['id'] === 'string') {
          const callId = chunk['id'];
          const prev = turnState.toolCallsMap.get(callId);
          const name = typeof chunk['name'] === 'string' ? chunk['name'] : (prev?.name ?? '');
          const delta = typeof chunk['argumentsDelta'] === 'string' ? chunk['argumentsDelta'] : '';
          const nextArgs = `${prev?.argumentsRaw ?? ''}${delta}`;
          const argMeta = extractToolArgMetadata(name, nextArgs, prev);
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
            ...(argMeta.targetLayerId !== undefined
              ? { targetLayerId: argMeta.targetLayerId }
              : {}),
            ...(argMeta.promptPreview !== undefined
              ? { promptPreview: argMeta.promptPreview }
              : {}),
            ...(argMeta.scriptId !== undefined ? { scriptId: argMeta.scriptId } : {}),
            ...(argMeta.filePath !== undefined ? { filePath: argMeta.filePath } : {}),
            ...(argMeta.fromPath !== undefined ? { fromPath: argMeta.fromPath } : {}),
            ...(prev?.generatedAssetUri !== undefined
              ? { generatedAssetUri: prev.generatedAssetUri }
              : {}),
            ...(prev?.generatedImageModel !== undefined
              ? { generatedImageModel: prev.generatedImageModel }
              : {}),
            ...(prev?.generatedAspectRatio !== undefined
              ? { generatedAspectRatio: prev.generatedAspectRatio }
              : {}),
            ...(prev?.generatedImageRouteId !== undefined
              ? { generatedImageRouteId: prev.generatedImageRouteId }
              : {}),
          });
          if (isLive) {
            liveActivity = {
              kind: 'streaming-tool-args',
              startedAtMs: ensureTurnStartedAtMs(),
              step,
              toolName: name,
              streamedChars: nextArgs.length,
              ...(argMeta.targetLayerId !== undefined
                ? { targetLayerId: argMeta.targetLayerId }
                : {}),
            };
          }
          return MUTATED_ONLY;
        }

        return NO_CHANGE;
      }

      case 'assistant/message': {
        const turn = data['turn'];
        const step = data['step'];
        const message = isPlainObject(data['message']) ? data['message'] : undefined;
        if (typeof turn !== 'number' || typeof step !== 'number' || message === undefined) {
          return NO_CHANGE;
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

        let runningToolInMessage: StudioToolCallView | undefined;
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
              const argMeta = extractToolArgMetadata(block['name'], argumentsRaw, prev);
              if (prev === undefined) {
                turnState.toolCallOrder.push(callId);
              }
              const nextCall: StudioToolCallView = {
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
                ...(argMeta.targetLayerId !== undefined
                  ? { targetLayerId: argMeta.targetLayerId }
                  : {}),
                ...(argMeta.promptPreview !== undefined
                  ? { promptPreview: argMeta.promptPreview }
                  : {}),
                ...(argMeta.scriptId !== undefined ? { scriptId: argMeta.scriptId } : {}),
                ...(prev?.generatedAssetUri !== undefined
                  ? { generatedAssetUri: prev.generatedAssetUri }
                  : {}),
                ...(prev?.generatedImageModel !== undefined
                  ? { generatedImageModel: prev.generatedImageModel }
                  : {}),
                ...(prev?.generatedAspectRatio !== undefined
                  ? { generatedAspectRatio: prev.generatedAspectRatio }
                  : {}),
                ...(prev?.generatedImageRouteId !== undefined
                  ? { generatedImageRouteId: prev.generatedImageRouteId }
                  : {}),
              };
              turnState.toolCallsMap.set(callId, nextCall);
              if (nextCall.status === 'running') {
                runningToolInMessage = nextCall;
              }
            }
          }
        }

        if (data['interrupted'] === true) {
          turnState.status = 'interrupted';
        } else if (isLive && runningToolInMessage !== undefined) {
          liveActivity = {
            kind: 'executing-tool',
            startedAtMs: ensureTurnStartedAtMs(),
            step,
            toolName: runningToolInMessage.name,
            ...(runningToolInMessage.targetLayerId !== undefined
              ? { targetLayerId: runningToolInMessage.targetLayerId }
              : {}),
          };
        }
        return MUTATED_ONLY;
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
          return NO_CHANGE;
        }
        const turnState = ensureTurn(turn);
        const prev = turnState.toolCallsMap.get(callId);
        const argumentsRaw = typeof args === 'string' ? args : (prev?.argumentsRaw ?? '');
        const argMeta = extractToolArgMetadata(name, argumentsRaw, prev);
        if (prev === undefined) {
          turnState.toolCallOrder.push(callId);
        }
        const nextCall: StudioToolCallView = {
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
          ...(argMeta.targetLayerId !== undefined ? { targetLayerId: argMeta.targetLayerId } : {}),
          ...(argMeta.promptPreview !== undefined ? { promptPreview: argMeta.promptPreview } : {}),
          ...(argMeta.scriptId !== undefined ? { scriptId: argMeta.scriptId } : {}),
          ...(argMeta.filePath !== undefined ? { filePath: argMeta.filePath } : {}),
          ...(argMeta.fromPath !== undefined ? { fromPath: argMeta.fromPath } : {}),
          ...(prev?.generatedAssetUri !== undefined
            ? { generatedAssetUri: prev.generatedAssetUri }
            : {}),
          ...(prev?.generatedImageModel !== undefined
            ? { generatedImageModel: prev.generatedImageModel }
            : {}),
          ...(prev?.generatedAspectRatio !== undefined
            ? { generatedAspectRatio: prev.generatedAspectRatio }
            : {}),
          ...(prev?.generatedImageRouteId !== undefined
            ? { generatedImageRouteId: prev.generatedImageRouteId }
            : {}),
        };
        turnState.toolCallsMap.set(callId, nextCall);
        if (isLive && nextCall.status === 'running') {
          liveActivity = {
            kind: 'executing-tool',
            startedAtMs: ensureTurnStartedAtMs(),
            step,
            toolName: name,
            ...(argMeta.targetLayerId !== undefined
              ? { targetLayerId: argMeta.targetLayerId }
              : {}),
          };
        }
        return MUTATED_ONLY;
      }

      case 'tool/result': {
        const turn = data['turn'];
        const step = data['step'];
        const message = isPlainObject(data['message']) ? data['message'] : undefined;
        if (typeof turn !== 'number' || typeof step !== 'number' || message === undefined) {
          return NO_CHANGE;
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
          return NO_CHANGE;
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

        const argMeta = extractToolArgMetadata(resolvedName, prev?.argumentsRaw ?? '', prev);
        const targetLayerId = parsed.targetLayerId ?? argMeta.targetLayerId;
        const resolvedFilePath = parsed.filePath ?? argMeta.filePath;
        const resolvedFromPath = parsed.fromPath ?? argMeta.fromPath;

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
          ...(argMeta.promptPreview !== undefined ? { promptPreview: argMeta.promptPreview } : {}),
          ...(argMeta.scriptId !== undefined ? { scriptId: argMeta.scriptId } : {}),
          ...(parsed.generatedAssetUri !== undefined
            ? { generatedAssetUri: parsed.generatedAssetUri }
            : {}),
          ...(parsed.generatedImageModel !== undefined
            ? { generatedImageModel: parsed.generatedImageModel }
            : {}),
          ...(parsed.generatedAspectRatio !== undefined
            ? { generatedAspectRatio: parsed.generatedAspectRatio }
            : {}),
          ...(parsed.generatedImageRouteId !== undefined
            ? { generatedImageRouteId: parsed.generatedImageRouteId }
            : {}),
          ...(resolvedFilePath !== undefined ? { filePath: resolvedFilePath } : {}),
          ...(resolvedFromPath !== undefined ? { fromPath: resolvedFromPath } : {}),
          ...(parsed.addedLines !== undefined ? { addedLines: parsed.addedLines } : {}),
          ...(parsed.removedLines !== undefined ? { removedLines: parsed.removedLines } : {}),
          ...(parsed.createdFile !== undefined ? { createdFile: parsed.createdFile } : {}),
          ...(parsed.diffs !== undefined ? { diffs: parsed.diffs } : {}),
          ...(parsed.createdProjectId !== undefined
            ? { createdProjectId: parsed.createdProjectId }
            : {}),
          ...(parsed.validationValid !== undefined
            ? { validationValid: parsed.validationValid }
            : {}),
          ...(parsed.validationErrorCount !== undefined
            ? { validationErrorCount: parsed.validationErrorCount }
            : {}),
        });

        let liveMutatedLayers: readonly PromptLayerDef[] = [];
        let liveDeletedLayerIds: readonly LayerId[] = [];
        let shouldRefreshMediaAssets = false;
        let workspaceMutation: StudioWorkspaceMutationNotice | undefined;
        if (!isLive) {
          // Record historical call IDs so reconnects never replay stale tool mutations over live edits.
          seenAppliedToolCallIds.add(callId);
        } else if (!seenAppliedToolCallIds.has(callId)) {
          seenAppliedToolCallIds.add(callId);
          if (effectiveOk) {
            liveMutatedLayers = parsed.mutatedLayers;
            liveDeletedLayerIds = parsed.deletedLayerIds;
            if (
              resolvedName === STUDIO_GENERATE_IMAGE_TOOL_NAME ||
              resolvedName === 'studio_delete_file' ||
              resolvedName === 'studio_move_file'
            ) {
              shouldRefreshMediaAssets = true;
            }
            if (WORKSPACE_MUTATING_TOOL_NAMES.has(resolvedName)) {
              if (parsed.createdProjectId !== undefined) {
                localSessionOwnerById.set(targetSessionId, parsed.createdProjectId);
                selectedSessionByProject.set(parsed.createdProjectId, targetSessionId);
                workspaceFocus = {
                  activeProjectId: parsed.createdProjectId,
                  focusedLayerId: parsed.createdProjectId,
                };
              }
              workspaceMutation = {
                toolName: resolvedName,
                ...(resolvedFilePath !== undefined ? { filePath: resolvedFilePath } : {}),
                ...(parsed.createdProjectId !== undefined
                  ? { createdProjectId: parsed.createdProjectId }
                  : {}),
              };
            }
          }
        }

        if (isLive) {
          const remainingRunning = findRunningToolCall(turnState);
          if (remainingRunning !== undefined) {
            liveActivity = {
              kind: 'executing-tool',
              startedAtMs: ensureTurnStartedAtMs(),
              step: remainingRunning.step,
              toolName: remainingRunning.name,
              ...(remainingRunning.targetLayerId !== undefined
                ? { targetLayerId: remainingRunning.targetLayerId }
                : {}),
            };
          } else if (turnState.status === 'streaming') {
            liveActivity = {
              kind: 'waiting-model',
              startedAtMs: ensureTurnStartedAtMs(),
              step: step + 1,
            };
          }
        }

        return {
          mutated: true,
          mutatedLayers: liveMutatedLayers,
          deletedLayerIds: liveDeletedLayerIds,
          shouldRefreshMediaAssets,
          ...(workspaceMutation !== undefined ? { workspaceMutation } : {}),
        };
      }

      case 'turn/end': {
        const turn = data['turn'];
        const reason = isPlainObject(data['reason']) ? data['reason'] : undefined;
        if (typeof turn !== 'number' || reason === undefined) {
          return NO_CHANGE;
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
        if (isLive) {
          resetLiveActivity();
        }
        return MUTATED_ONLY;
      }

      default:
        return NO_CHANGE;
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
              let lastStreamKind: 'none' | 'reasoning' | 'text' = 'none';
              let earliestTime: number | undefined;
              for (const rec of activeAttempt.stream) {
                if (!isPlainObject(rec)) {
                  continue;
                }
                const recType = rec['type'];
                const time0 = typeof rec['time0'] === 'number' ? rec['time0'] : Date.now();
                if (earliestTime === undefined || time0 < earliestTime) {
                  earliestTime = time0;
                }
                const index = typeof rec['index'] === 'number' ? rec['index'] : 0;
                const texts = Array.isArray(rec['texts'])
                  ? rec['texts'].filter((t): t is string => typeof t === 'string')
                  : [];

                if (recType === 'text-chunks' && texts.length > 0) {
                  lastStreamKind = 'text';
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
                  if (lastStreamKind !== 'text') {
                    lastStreamKind = 'reasoning';
                  }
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
              if (turnsByNumber.size > preSendTurnCount) {
                pendingPromptText = null;
              }
              const startedAtMs = activeTurnStartedAtMs ?? earliestTime ?? Date.now();
              activeTurnStartedAtMs = startedAtMs;
              const activeTurn = turnsByNumber.get(activeAttempt.turn);
              if (lastStreamKind === 'text') {
                const replyChars = activeTurn?.liveStepText.get(activeAttempt.step)?.length ?? 0;
                liveActivity = {
                  kind: 'streaming-reply',
                  startedAtMs,
                  step: activeAttempt.step,
                  replyChars,
                };
              } else if (lastStreamKind === 'reasoning') {
                let reasoningChars = 0;
                if (activeTurn !== undefined) {
                  for (const entry of activeTurn.reasoningMap.values()) {
                    if (entry.step === activeAttempt.step) {
                      reasoningChars = entry.text.length;
                    }
                  }
                }
                liveActivity = {
                  kind: 'reasoning',
                  startedAtMs,
                  step: activeAttempt.step,
                  reasoningChars,
                };
              } else {
                const runningCall = findRunningToolCall(activeTurn);
                if (runningCall !== undefined) {
                  liveActivity = {
                    kind: 'executing-tool',
                    startedAtMs,
                    step: runningCall.step,
                    toolName: runningCall.name,
                    ...(runningCall.targetLayerId !== undefined
                      ? { targetLayerId: runningCall.targetLayerId }
                      : {}),
                  };
                } else {
                  liveActivity = {
                    kind: 'waiting-model',
                    startedAtMs,
                    step: activeAttempt.step,
                  };
                }
              }
            } else {
              isStreaming = false;
              const awaitingOptimisticTurn =
                sendingPrompt ||
                (pendingPromptText !== null && turnsByNumber.size <= preSendTurnCount);
              if (!awaitingOptimisticTurn) {
                resetLiveActivity();
              }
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
            if (outcome.workspaceMutation !== undefined) {
              deps.onWorkspaceMutated?.(outcome.workspaceMutation);
            }
            if (outcome.shouldRefreshMediaAssets) {
              void refreshMediaAssets();
            }
            if (frame.event.type === 'turn/end') {
              void refreshSessions();
              deps.onTurnSettled?.(sessionId);
            }
          } else if (frame.type === 'assistant-stream') {
            const inner = frame.frame;
            if (inner.type === 'start') {
              attemptTurnStep.set(inner.attemptId, { turn: inner.turn, step: inner.step });
              const alreadyStreamingThisStep =
                (liveActivity.kind === 'reasoning' ||
                  liveActivity.kind === 'streaming-tool-args' ||
                  liveActivity.kind === 'streaming-reply') &&
                liveActivity.step === inner.step;
              let changed = false;
              if (!isStreaming) {
                isStreaming = true;
                changed = true;
              }
              if (
                !alreadyStreamingThisStep &&
                (liveActivity.kind !== 'waiting-model' || liveActivity.step !== inner.step)
              ) {
                liveActivity = {
                  kind: 'waiting-model',
                  startedAtMs: ensureTurnStartedAtMs(),
                  step: inner.step,
                };
                changed = true;
              }
              if (changed) {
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
        resetLiveActivity();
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

  const resetConversationStreamState = (): void => {
    stopFollow();
    turnsByNumber = new Map();
    currentTurnNumber = 0;
    isStreaming = false;
    preSendTurnCount = 0;
    resetLiveActivity();
    lastError = null;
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
    hasFetchedSessionList = true;
    const studioSessions = res.value.items.filter((item) => isStudioAgentSessionSummary(item));
    const serverIds = new Set<SessionId>();
    for (const item of studioSessions) {
      serverIds.add(item.sessionId);
      knownSessionsById.set(item.sessionId, item);
      const serverOwner = readSessionOwnerProjectId(item);
      if (serverOwner !== undefined) {
        localSessionOwnerById.set(item.sessionId, serverOwner);
      }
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

    rebuildSessionsList();

    const activeProjectId = workspaceFocus.activeProjectId;
    let sessionChanged = false;
    let projectSessionsChanged = false;
    let shouldAttachFollow = false;

    if (activeProjectId !== undefined) {
      const remembered = selectedSessionByProject.get(activeProjectId);
      if (remembered !== undefined) {
        const rememberedOwner = resolveSessionOwnerProjectId(remembered);
        if (rememberedOwner !== undefined && rememberedOwner !== activeProjectId) {
          selectedSessionByProject.delete(activeProjectId);
          projectSessionsChanged = true;
        }
      }

      if (activeSessionId !== undefined) {
        const activeOwner = resolveSessionOwnerProjectId(activeSessionId);
        const belongsToOtherProject = activeOwner !== undefined && activeOwner !== activeProjectId;
        const isStaleMissingSession =
          studioSessions.length > 0 &&
          !serverIds.has(activeSessionId) &&
          !locallyCreatedSessionIds.has(activeSessionId) &&
          turnsByNumber.size === 0 &&
          followAbortController === null;

        if (belongsToOtherProject || isStaleMissingSession) {
          if (isStaleMissingSession) {
            knownSessionsById.delete(activeSessionId);
            rebuildSessionsList();
          }
          if (selectedSessionByProject.get(activeProjectId) === activeSessionId) {
            selectedSessionByProject.delete(activeProjectId);
            projectSessionsChanged = true;
          }
          resetConversationStreamState();
          const replacement = resolveTargetSessionForProject(activeProjectId);
          activeSessionId = replacement;
          sessionChanged = true;
          if (replacement !== undefined) {
            if (selectedSessionByProject.get(activeProjectId) !== replacement) {
              selectedSessionByProject.set(activeProjectId, replacement);
              projectSessionsChanged = true;
            }
            shouldAttachFollow = true;
          }
        }
      }

      if (
        activeSessionId === undefined &&
        autoSelectProjectSession &&
        !explicitDraftProjects.has(activeProjectId) &&
        turnsByNumber.size === 0 &&
        !sendingPrompt &&
        !creatingSession
      ) {
        const target = resolveTargetSessionForProject(activeProjectId);
        if (target !== undefined) {
          activeSessionId = target;
          if (selectedSessionByProject.get(activeProjectId) !== target) {
            selectedSessionByProject.set(activeProjectId, target);
            projectSessionsChanged = true;
          }
          sessionChanged = true;
          shouldAttachFollow = true;
        }
      }
    } else if (
      activeSessionId !== undefined &&
      studioSessions.length > 0 &&
      !serverIds.has(activeSessionId) &&
      !locallyCreatedSessionIds.has(activeSessionId)
    ) {
      // Only drop stale persisted IDs when there are no local turns and follow hasn't started.
      if (turnsByNumber.size === 0 && followAbortController === null) {
        knownSessionsById.delete(activeSessionId);
        rebuildSessionsList();
        activeSessionId = sessions[0]?.sessionId;
        sessionChanged = true;
      }
    }

    if (projectSessionsChanged) {
      emitProjectSessionsChange();
    }
    if (sessionChanged) {
      deps.onSessionChange?.(activeSessionId);
    }
    publish();
    if (shouldAttachFollow && activeSessionId !== undefined) {
      attachFollow(activeSessionId);
    }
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
    const targetProjectId = workspaceFocus.activeProjectId;
    const targetFocusedLayerId = workspaceFocus.focusedLayerId;
    creatingSession = true;
    lastError = null;
    publish();

    try {
      const res = await deps.rpc.call(
        'studio/createSession',
        {
          ...(targetProjectId !== undefined ? { activeProjectId: targetProjectId } : {}),
          ...(targetFocusedLayerId !== undefined ? { focusedLayerId: targetFocusedLayerId } : {}),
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
      if (explicitTitle !== undefined) {
        sessionTitleEntries.set(nextSessionId, { title: explicitTitle, source: 'event' });
      }
      locallyCreatedSessionIds.add(nextSessionId);
      if (targetProjectId !== undefined) {
        localSessionOwnerById.set(nextSessionId, targetProjectId);
      }
      knownSessionsById.set(
        nextSessionId,
        createSyntheticSessionSummary(
          nextSessionId,
          nextSessionUpdatedAt(),
          explicitTitle,
          targetProjectId,
        ),
      );

      // Guard against switching projects while `studio/createSession` was in flight:
      // preserve ownership under `targetProjectId` without hijacking the newly active project.
      if (workspaceFocus.activeProjectId !== targetProjectId) {
        if (targetProjectId !== undefined) {
          explicitDraftProjects.delete(targetProjectId);
          selectedSessionByProject.set(targetProjectId, nextSessionId);
          emitProjectSessionsChange();
        }
        rebuildSessionsList();
        publish();
        return undefined;
      }

      retainActiveSessionBeforeSwitch(targetProjectId);
      if (targetProjectId !== undefined) {
        explicitDraftProjects.delete(targetProjectId);
        selectedSessionByProject.set(targetProjectId, nextSessionId);
        emitProjectSessionsChange();
      }

      activeSessionId = nextSessionId;
      turnsByNumber = new Map();
      currentTurnNumber = 0;
      isStreaming = false;
      if (!sendingPrompt) {
        resetLiveActivity();
        preSendTurnCount = 0;
      }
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
    if (disposed) {
      return;
    }
    const activeProjectId = workspaceFocus.activeProjectId;
    if (
      activeSessionId === undefined &&
      turnsByNumber.size === 0 &&
      pendingPromptText === null &&
      liveActivity.kind === 'idle'
    ) {
      if (activeProjectId !== undefined) {
        explicitDraftProjects.add(activeProjectId);
        if (selectedSessionByProject.delete(activeProjectId)) {
          emitProjectSessionsChange();
        }
      }
      return;
    }
    retainActiveSessionBeforeSwitch(activeProjectId);
    resetConversationStreamState();
    activeSessionId = undefined;
    if (activeProjectId !== undefined) {
      explicitDraftProjects.add(activeProjectId);
      if (selectedSessionByProject.delete(activeProjectId)) {
        emitProjectSessionsChange();
      }
    }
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
      const activeProjectId = workspaceFocus.activeProjectId;
      retainActiveSessionBeforeSwitch(activeProjectId);
      resetConversationStreamState();
      activeSessionId = sessionId;
      if (activeProjectId !== undefined) {
        explicitDraftProjects.delete(activeProjectId);
        if (resolveSessionOwnerProjectId(sessionId) === undefined) {
          localSessionOwnerById.set(sessionId, activeProjectId);
        }
        if (selectedSessionByProject.get(activeProjectId) !== sessionId) {
          selectedSessionByProject.set(activeProjectId, sessionId);
          emitProjectSessionsChange();
        }
      }
      rebuildSessionsList();
      deps.onSessionChange?.(sessionId);
      publish();

      attachFollow(sessionId);
      const selectedOwner = resolveSessionOwnerProjectId(sessionId);
      if (
        (workspaceFocus.activeProjectId !== undefined ||
          workspaceFocus.focusedLayerId !== undefined) &&
        (workspaceFocus.activeProjectId === undefined ||
          selectedOwner === undefined ||
          selectedOwner === workspaceFocus.activeProjectId)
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

      const startedAtMs = Date.now();
      activeTurnStartedAtMs = startedAtMs;
      let targetSessionId = activeSessionId;
      preSendTurnCount = targetSessionId === undefined ? 0 : turnsByNumber.size;
      lastError = null;
      sendingPrompt = true;
      pendingPromptText = trimmed;
      liveActivity =
        targetSessionId === undefined
          ? { kind: 'creating-session', startedAtMs }
          : { kind: 'submitting', startedAtMs };
      publish();

      try {
        if (targetSessionId === undefined) {
          targetSessionId = await createNewSession(signal !== undefined ? { signal } : undefined);
          if (targetSessionId === undefined) {
            resetLiveActivity();
            publish();
            return {
              ok: false,
              code: 'CREATE_SESSION_FAILED',
              message: lastError ?? 'Failed to create Studio session',
            };
          }
          if (liveActivity.kind === 'creating-session') {
            liveActivity = { kind: 'submitting', startedAtMs };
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
          resetLiveActivity();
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
          resetLiveActivity();
          publish();
          return { ok: false, code: res.error.code, message: res.error.message };
        }

        sendingPrompt = false;
        if (liveActivity.kind === 'creating-session' || liveActivity.kind === 'submitting') {
          liveActivity = {
            kind: 'waiting-model',
            startedAtMs: ensureTurnStartedAtMs(),
            step: 1,
          };
        }
        publish();

        void refreshSessions(signal);
        return { ok: true };
      } catch (err: unknown) {
        if (sendingPrompt) {
          resetLiveActivity();
          publish();
        }
        throw err;
      }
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

      const prevProjectId = workspaceFocus.activeProjectId;
      const nextProjectId = normalized.activeProjectId;

      // Intra-project focus change (same activeProjectId): update focusedLayerId on the active session.
      if (prevProjectId === nextProjectId) {
        workspaceFocus = normalized;
        publish();
        if (activeSessionId !== undefined) {
          await pushWorkspaceContextToHost(activeSessionId, normalized, signal);
        }
        return;
      }

      // Hydrating from unscoped -> nextProjectId when the active session is unbound or already owned by nextProjectId.
      if (
        prevProjectId === undefined &&
        nextProjectId !== undefined &&
        activeSessionId !== undefined
      ) {
        const currentOwner = resolveSessionOwnerProjectId(activeSessionId);
        if (currentOwner === undefined || currentOwner === nextProjectId) {
          if (currentOwner === undefined) {
            localSessionOwnerById.set(activeSessionId, nextProjectId);
          }
          explicitDraftProjects.delete(nextProjectId);
          let projectSessionsChanged = false;
          if (selectedSessionByProject.get(nextProjectId) !== activeSessionId) {
            selectedSessionByProject.set(nextProjectId, activeSessionId);
            projectSessionsChanged = true;
          }
          workspaceFocus = normalized;
          rebuildSessionsList();
          if (projectSessionsChanged) {
            emitProjectSessionsChange();
          }
          publish();
          await pushWorkspaceContextToHost(activeSessionId, normalized, signal);
          return;
        }
      }

      // True Project Switch: NEVER overwrite the previous project's session ownership on the host!
      let projectSessionsChanged = false;
      if (activeSessionId !== undefined) {
        retainActiveSessionBeforeSwitch(prevProjectId);
        const ownerToSave = prevProjectId ?? resolveSessionOwnerProjectId(activeSessionId);
        if (
          ownerToSave !== undefined &&
          selectedSessionByProject.get(ownerToSave) !== activeSessionId
        ) {
          selectedSessionByProject.set(ownerToSave, activeSessionId);
          projectSessionsChanged = true;
        }
      }

      const previousSessionId = activeSessionId;
      resetConversationStreamState();

      workspaceFocus = normalized;
      rebuildSessionsList();

      const nextTargetSessionId = resolveTargetSessionForProject(nextProjectId);
      activeSessionId = nextTargetSessionId;

      if (
        nextProjectId !== undefined &&
        nextTargetSessionId !== undefined &&
        selectedSessionByProject.get(nextProjectId) !== nextTargetSessionId
      ) {
        selectedSessionByProject.set(nextProjectId, nextTargetSessionId);
        projectSessionsChanged = true;
      }

      if (projectSessionsChanged) {
        emitProjectSessionsChange();
      }
      if (activeSessionId !== previousSessionId) {
        deps.onSessionChange?.(activeSessionId);
      }
      publish();

      if (nextTargetSessionId !== undefined) {
        attachFollow(nextTargetSessionId);
        if (
          nextProjectId !== undefined &&
          normalized.focusedLayerId !== undefined &&
          resolveSessionOwnerProjectId(nextTargetSessionId) === nextProjectId
        ) {
          await pushWorkspaceContextToHost(nextTargetSessionId, normalized, signal);
        }
      }
    },

    async uploadMediaFile(
      input: Readonly<StudioUploadMediaInput>,
    ): Promise<StudioMediaUploadOutcome> {
      input.signal?.throwIfAborted();
      const targetProjectId = workspaceFocus.activeProjectId;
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
            ...(targetProjectId !== undefined ? { projectId: targetProjectId } : {}),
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
          mention:
            res.value.asset.relPath !== undefined
              ? formatFileMention(res.value.asset.relPath)
              : formatCasMention(res.value.asset.sha256),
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
