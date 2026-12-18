import {
  type AssetUri,
  BUILTIN_CAPABILITY_IDS,
  CAS_ASSET_URI_PREFIX,
  type CasAssetUri,
  type CharacterDef,
  createNarrativeStreamParser,
  type ImageAspectRatio,
  imageAspectRatioSchema,
  isAssetUri,
  isCasAssetUri,
  isPlainObject,
  type JsonObject,
  type LayerId,
  MAX_IMAGE_GEN_ACTORS,
  MAX_IMAGE_GEN_REFERENCE_ASSETS,
  type NarrativeSegment,
  type NarrativeStreamParser,
  PLUGIN_RECORD_TYPES,
  parseAssetUri,
  parseCasAssetUri,
  type RoomTranscriptEntry,
  type RoomTurnPayload,
  type SandboxUiSurfaceDef,
  type ScenarioId,
  type ScenarioLockPayload,
  type SessionId,
  sandboxUiSurfaceDefSchema,
  storyImageRegenPayloadSchema,
  type VirtualismCoreToolName,
} from '@virtualism/shared';
import { createObservableStore, type ObservableSnapshot } from '../../../shared/store.ts';
import type {
  NarrativeTimelineSnapshot,
  NarrativeTurn,
  NarrativeTurnStatus,
  NarrativeTurnStopReason,
  NarrativeTurnTruncationNotice,
  SelectedModelRoute,
  StoryGeneratedImageEntry,
  TurnReasoningEntry,
  TurnToolInvocation,
} from '../../../shared/story-ui.ts';

export type {
  NarrativeTimelineSnapshot,
  NarrativeTurn,
  NarrativeTurnStatus,
  NarrativeTurnStopReason,
  NarrativeTurnTruncationNotice,
  SelectedModelRoute,
  StoryGeneratedImageEntry,
  TurnReasoningEntry,
  TurnToolInvocation,
};

/**
 * Narrow structural representation of durable & transient session events consumed
 * by the React-free timeline folder, matching `@deepseek-ai/dsh-session` + live chunks.
 */
export interface TimelineEventLike {
  readonly type: string;
  readonly seq?: number;
  readonly time?: number;
  readonly data: unknown;
}

export interface TurnStreamStore extends ObservableSnapshot<NarrativeTimelineSnapshot> {
  reset(): void;
  applyEvent(event: Readonly<TimelineEventLike>): void;
  applyEvents(events: readonly TimelineEventLike[]): void;
  /**
   * Atomically replaces all folded timeline state with `events` in a single store
   * publication so subscribers never observe an intermediate empty snapshot.
   */
  replaceEvents(events: readonly TimelineEventLike[]): void;
}

interface MutableTurnState {
  readonly turn: number;
  status: NarrativeTurnStatus;
  stopReason?: NarrativeTurnStopReason;
  truncationNotice?: NarrativeTurnTruncationNotice;
  openingTitle?: string;
  userText?: string;
  userTimeMs?: number;
  /** Committed segments per completed step, keyed by step number. */
  committedStepSegments: Map<number, readonly NarrativeSegment[]>;
  /** Active live streaming parser per step (replaced once `assistant/message` settles). */
  liveStepParsers: Map<number, NarrativeStreamParser>;
  liveStepSegments: Map<number, readonly NarrativeSegment[]>;
  /** Reasoning entries keyed by `${step}:${blockIndex}`. */
  reasoningMap: Map<string, TurnReasoningEntry>;
  /** Ordered tool calls keyed by callId. */
  toolCallOrder: string[];
  toolCallsMap: Map<string, TurnToolInvocation>;
  /** Multi-agent room transcript entries for this turn keyed by roomSeq. */
  roomEntriesMap: Map<number, RoomTranscriptEntry>;
  errorMessage?: string;
}

function hasVisibleNarrativeSegments(turnState: MutableTurnState): boolean {
  for (const stepSegments of turnState.committedStepSegments.values()) {
    for (const seg of stepSegments) {
      if (seg.markdown.trim().length > 0) {
        return true;
      }
    }
  }
  return false;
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
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function isScenarioLockPayload(value: unknown): value is ScenarioLockPayload {
  if (!isPlainObject(value)) {
    return false;
  }
  return (
    value['schemaVersion'] === 1 &&
    typeof value['scenarioId'] === 'string' &&
    isPlainObject(value['characterSnapshots'])
  );
}

function isRoomTurnPayload(value: unknown): value is RoomTurnPayload {
  if (!isPlainObject(value)) {
    return false;
  }
  return (
    typeof value['roomTurn'] === 'number' &&
    Array.isArray(value['entriesAdded']) &&
    isPlainObject(value['actorChildSessions'])
  );
}

const CANONICAL_CAS_URI_REPLACE_PATTERN = /cas:\/\/sha256\/[0-9a-f]{64}(?![0-9a-fA-F])/g;
const IMAGE_GENERATED_XML_TAG_PATTERN = /<image_generated\b([^>]*?)\/?>/i;
const XML_STATUS_ATTR_PATTERN = /\bstatus="([^"]+)"/i;
const XML_URI_ATTR_PATTERN = /\buri="(cas:\/\/sha256\/[0-9a-f]{64})"/i;
const XML_ASPECT_RATIO_ATTR_PATTERN = /\baspect_ratio="([^"]+)"/i;

function rewriteReplacedCasUris(
  markdown: string,
  uriAliasMap: ReadonlyMap<string, CasAssetUri>,
): string {
  if (uriAliasMap.size === 0 || !markdown.includes(CAS_ASSET_URI_PREFIX)) {
    return markdown;
  }
  return markdown.replace(CANONICAL_CAS_URI_REPLACE_PATTERN, (match) => {
    const mapped = uriAliasMap.get(match);
    return mapped ?? match;
  });
}

function areOptionalStringListsEqual(
  left: readonly string[] | undefined,
  right: readonly string[] | undefined,
): boolean {
  if (left === right) {
    return true;
  }
  if (left === undefined || right === undefined || left.length !== right.length) {
    return false;
  }
  for (let idx = 0; idx < left.length; idx += 1) {
    if (left[idx] !== right[idx]) {
      return false;
    }
  }
  return true;
}

function extractActorsFromToolArgs(raw: unknown): readonly string[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const seen = new Set<string>();
  const actors: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') {
      continue;
    }
    const trimmed = item.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    actors.push(trimmed);
    if (actors.length >= MAX_IMAGE_GEN_ACTORS) {
      break;
    }
  }
  return actors.length > 0 ? actors : undefined;
}

function extractReferenceAssetsFromToolArgs(raw: unknown): readonly AssetUri[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const seen = new Set<AssetUri>();
  const uris: AssetUri[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' || !isAssetUri(item)) {
      continue;
    }
    const parsed = parseAssetUri(item);
    if (seen.has(parsed)) {
      continue;
    }
    seen.add(parsed);
    uris.push(parsed);
    if (uris.length >= MAX_IMAGE_GEN_REFERENCE_ASSETS) {
      break;
    }
  }
  return uris.length > 0 ? uris : undefined;
}

function extractGeneratedImageFromToolCall(
  turn: number,
  call: Readonly<TurnToolInvocation>,
): StoryGeneratedImageEntry | undefined {
  if (call.name !== 'generate_image' || call.status !== 'success') {
    return undefined;
  }

  let uri: CasAssetUri | undefined;
  let outputAspectRatio: ImageAspectRatio | undefined;
  let outputLabel: string | undefined;
  let routeId: string | undefined;
  let model: string | undefined;

  if (isPlainObject(call.resultJson)) {
    const status = call.resultJson['status'];
    if (call.resultJson['ok'] === false || status === 'error' || status === 'quota_exceeded') {
      return undefined;
    }
    const rawUri = call.resultJson['uri'];
    if (typeof rawUri === 'string' && isCasAssetUri(rawUri)) {
      uri = parseCasAssetUri(rawUri);
    }
    const parsedRatio = imageAspectRatioSchema.safeParse(call.resultJson['aspectRatio']);
    if (parsedRatio.success) {
      outputAspectRatio = parsedRatio.data;
    }
    if (
      typeof call.resultJson['label'] === 'string' &&
      call.resultJson['label'].trim().length > 0
    ) {
      outputLabel = call.resultJson['label'].trim();
    }
    if (typeof call.resultJson['routeId'] === 'string' && call.resultJson['routeId'].length > 0) {
      routeId = call.resultJson['routeId'];
    }
    if (typeof call.resultJson['model'] === 'string') {
      model = call.resultJson['model'];
    }
  }

  if (uri === undefined && typeof call.resultText === 'string') {
    const tagMatch = IMAGE_GENERATED_XML_TAG_PATTERN.exec(call.resultText);
    const attrs = tagMatch?.[1];
    if (attrs !== undefined) {
      const statusMatch = XML_STATUS_ATTR_PATTERN.exec(attrs);
      if (statusMatch?.[1] === 'error' || statusMatch?.[1] === 'quota_exceeded') {
        return undefined;
      }
      const uriMatch = XML_URI_ATTR_PATTERN.exec(attrs);
      if (uriMatch?.[1] !== undefined && isCasAssetUri(uriMatch[1])) {
        uri = parseCasAssetUri(uriMatch[1]);
      }
      if (outputAspectRatio === undefined) {
        const ratioMatch = XML_ASPECT_RATIO_ATTR_PATTERN.exec(attrs);
        const parsedRatio = imageAspectRatioSchema.safeParse(ratioMatch?.[1]);
        if (parsedRatio.success) {
          outputAspectRatio = parsedRatio.data;
        }
      }
    }
  }

  if (uri === undefined) {
    return undefined;
  }

  const parsedArgs = tryParseJson(call.argumentsRaw);
  const argsObj = isPlainObject(parsedArgs) ? parsedArgs : undefined;
  const prompt = typeof argsObj?.['prompt'] === 'string' ? argsObj['prompt'].trim() : '';
  const negativePrompt =
    typeof argsObj?.['negativePrompt'] === 'string' && argsObj['negativePrompt'].trim().length > 0
      ? argsObj['negativePrompt'].trim()
      : undefined;
  const argRatioRes = imageAspectRatioSchema.safeParse(argsObj?.['aspectRatio']);
  const aspectRatio = outputAspectRatio ?? (argRatioRes.success ? argRatioRes.data : undefined);
  const argLabel =
    typeof argsObj?.['label'] === 'string' && argsObj['label'].trim().length > 0
      ? argsObj['label'].trim()
      : undefined;
  const label = argLabel ?? outputLabel;
  const actors = extractActorsFromToolArgs(argsObj?.['actors']);
  const referenceAssets = extractReferenceAssetsFromToolArgs(argsObj?.['referenceAssets']);

  return {
    rootUri: uri,
    uri,
    turn,
    prompt,
    ...(negativePrompt !== undefined ? { negativePrompt } : {}),
    ...(aspectRatio !== undefined ? { aspectRatio } : {}),
    ...(label !== undefined ? { label } : {}),
    ...(actors !== undefined ? { actors } : {}),
    ...(referenceAssets !== undefined ? { referenceAssets } : {}),
    ...(routeId !== undefined ? { routeId } : {}),
    ...(model !== undefined ? { model } : {}),
    regenCount: 0,
  };
}

function findTurnReferencingCasUri(
  turnsByNumber: ReadonlyMap<number, MutableTurnState>,
  rootUri: CasAssetUri,
  previousUri: CasAssetUri,
): number | undefined {
  for (const [turnNumber, turnState] of turnsByNumber.entries()) {
    for (const segs of turnState.committedStepSegments.values()) {
      if (
        segs.some((seg) => seg.markdown.includes(rootUri) || seg.markdown.includes(previousUri))
      ) {
        return turnNumber;
      }
    }
    for (const segs of turnState.liveStepSegments.values()) {
      if (
        segs.some((seg) => seg.markdown.includes(rootUri) || seg.markdown.includes(previousUri))
      ) {
        return turnNumber;
      }
    }
    for (const entry of turnState.roomEntriesMap.values()) {
      if (entry.markdown.includes(rootUri) || entry.markdown.includes(previousUri)) {
        return turnNumber;
      }
    }
  }
  return undefined;
}

function buildCombinedSegments(
  turnState: MutableTurnState,
  uriAliasMap: ReadonlyMap<string, CasAssetUri>,
): readonly NarrativeSegment[] {
  const stepNumbers = new Set<number>([
    ...turnState.committedStepSegments.keys(),
    ...turnState.liveStepSegments.keys(),
  ]);
  const sortedSteps = [...stepNumbers].sort((a, b) => a - b);
  const combined: NarrativeSegment[] = [];
  let seqIdx = 0;

  for (const step of sortedSteps) {
    const committed = turnState.committedStepSegments.get(step);
    const stepSegments = committed ?? turnState.liveStepSegments.get(step) ?? [];
    for (const seg of stepSegments) {
      // Ensure globally unique segment IDs across multi-step turns while remaining deterministic.
      const uniqueId =
        sortedSteps.length <= 1 && step === 0 ? seg.id : `t${turnState.turn}-s${step}-${seqIdx}`;
      seqIdx += 1;
      const rewrittenMarkdown = rewriteReplacedCasUris(seg.markdown, uriAliasMap);
      if (seg.kind === 'narration') {
        combined.push({
          kind: 'narration',
          id: uniqueId,
          markdown: rewrittenMarkdown,
          closed: seg.closed,
        });
      } else {
        combined.push({
          kind: 'speech',
          id: uniqueId,
          characterId: seg.characterId,
          attributes: seg.attributes,
          markdown: rewrittenMarkdown,
          closed: seg.closed,
        });
      }
    }
  }

  return combined;
}

function materializeTurn(
  state: MutableTurnState,
  uriAliasMap: ReadonlyMap<string, CasAssetUri>,
  turnGeneratedImages: readonly StoryGeneratedImageEntry[],
): NarrativeTurn {
  const toolCalls: TurnToolInvocation[] = [];
  for (const callId of state.toolCallOrder) {
    const entry = state.toolCallsMap.get(callId);
    if (entry !== undefined) {
      toolCalls.push(entry);
    }
  }

  const roomEntries = [...state.roomEntriesMap.values()]
    .sort((a, b) => a.roomSeq - b.roomSeq)
    .map((entry) => {
      const rewrittenMarkdown = rewriteReplacedCasUris(entry.markdown, uriAliasMap);
      return rewrittenMarkdown === entry.markdown
        ? entry
        : { ...entry, markdown: rewrittenMarkdown };
    });

  return {
    turn: state.turn,
    status: state.status,
    ...(state.stopReason !== undefined ? { stopReason: state.stopReason } : {}),
    ...(state.truncationNotice !== undefined ? { truncationNotice: state.truncationNotice } : {}),
    ...(state.openingTitle !== undefined ? { openingTitle: state.openingTitle } : {}),
    ...(state.userText !== undefined ? { userText: state.userText } : {}),
    ...(state.userTimeMs !== undefined ? { userTimeMs: state.userTimeMs } : {}),
    reasoning: [...state.reasoningMap.values()],
    segments: buildCombinedSegments(state, uriAliasMap),
    roomEntries,
    toolCalls,
    ...(turnGeneratedImages.length > 0 ? { generatedImages: turnGeneratedImages } : {}),
    ...(state.errorMessage !== undefined ? { errorMessage: state.errorMessage } : {}),
  };
}

/**
 * React-free store folding durable DSH session events, `plugin:virtualism/scenario-lock`
 * Turn-0 openings, `plugin:virtualism/room-turn` multi-actor transcripts, and transient
 * `assistant/live-chunk` deltas through `@virtualism/shared` `createNarrativeStreamParser()`.
 */
export function createTurnStreamStore(): TurnStreamStore {
  const initialSnapshot: NarrativeTimelineSnapshot = {
    turns: [],
    characters: {},
    actorChildSessions: {},
    generatedImages: {},
    mode: 'dm',
    dramaXmlEnabled: true,
    revision: 0,
  };

  const store = createObservableStore<NarrativeTimelineSnapshot>(initialSnapshot);

  let turnsByNumber = new Map<number, MutableTurnState>();
  let currentTurnNumber = 0;
  let characters: Record<string, CharacterDef> = {};
  let actorChildSessions: Record<string, SessionId> = {};
  let generatedImagesByRoot = new Map<CasAssetUri, StoryGeneratedImageEntry>();
  let uriToRootMap = new Map<string, CasAssetUri>();
  let uriAliasMap = new Map<string, CasAssetUri>();
  let scenarioId: ScenarioId | undefined;
  let worldTitle: string | undefined;
  let selectedModel: SelectedModelRoute | undefined;
  let mode: 'dm' | 'multi-agent' = 'dm';
  let dramaXmlEnabled = true;
  let hasStateTracking: boolean | undefined;
  let activeToolNames: readonly VirtualismCoreToolName[] | undefined;
  let capabilities: Readonly<Record<string, true | JsonObject>> | undefined;
  let layerOrder: readonly LayerId[] | undefined;
  let sandboxUi: SandboxUiSurfaceDef | undefined;
  let revision = 0;

  const registerGeneratedImageFromToolCall = (
    turn: number,
    call: Readonly<TurnToolInvocation>,
  ): void => {
    const extracted = extractGeneratedImageFromToolCall(turn, call);
    if (extracted === undefined) {
      return;
    }
    const rootUri = uriToRootMap.get(extracted.rootUri) ?? extracted.rootUri;
    const existing = generatedImagesByRoot.get(rootUri);
    if (existing !== undefined && existing.regenCount > 0) {
      return;
    }
    generatedImagesByRoot.set(rootUri, {
      ...extracted,
      rootUri,
    });
    uriToRootMap.set(rootUri, rootUri);
    uriToRootMap.set(extracted.uri, rootUri);
  };

  const ensureTurn = (turn: number): MutableTurnState => {
    const existing = turnsByNumber.get(turn);
    if (existing !== undefined) {
      return existing;
    }
    const created: MutableTurnState = {
      turn,
      status: turn === 0 ? 'completed' : 'streaming',
      committedStepSegments: new Map(),
      liveStepParsers: new Map(),
      liveStepSegments: new Map(),
      reasoningMap: new Map(),
      toolCallOrder: [],
      toolCallsMap: new Map(),
      roomEntriesMap: new Map(),
    };
    turnsByNumber.set(turn, created);
    return created;
  };

  const publish = (): void => {
    revision += 1;
    const generatedImagesIndex: Record<string, StoryGeneratedImageEntry> = {};
    const generatedImagesByTurn = new Map<number, StoryGeneratedImageEntry[]>();
    for (const entry of generatedImagesByRoot.values()) {
      generatedImagesIndex[entry.rootUri] = entry;
      generatedImagesIndex[entry.uri] = entry;
      const list = generatedImagesByTurn.get(entry.turn);
      if (list !== undefined) {
        list.push(entry);
      } else {
        generatedImagesByTurn.set(entry.turn, [entry]);
      }
    }

    const orderedTurns = [...turnsByNumber.keys()]
      .sort((a, b) => a - b)
      .map((turnNum) => {
        const state = turnsByNumber.get(turnNum);
        return state !== undefined
          ? materializeTurn(state, uriAliasMap, generatedImagesByTurn.get(turnNum) ?? [])
          : null;
      })
      .filter((item): item is NarrativeTurn => item !== null);

    store.set({
      turns: orderedTurns,
      characters: { ...characters },
      actorChildSessions: { ...actorChildSessions },
      generatedImages: generatedImagesIndex,
      ...(scenarioId !== undefined ? { scenarioId } : {}),
      ...(worldTitle !== undefined ? { worldTitle } : {}),
      ...(selectedModel !== undefined ? { selectedModel } : {}),
      mode,
      dramaXmlEnabled,
      ...(hasStateTracking !== undefined ? { hasStateTracking } : {}),
      ...(activeToolNames !== undefined ? { activeToolNames } : {}),
      ...(capabilities !== undefined ? { capabilities } : {}),
      ...(layerOrder !== undefined ? { layerOrder } : {}),
      ...(sandboxUi !== undefined ? { sandboxUi } : {}),
      revision,
    });
  };

  const foldSingleEvent = (event: Readonly<TimelineEventLike>): boolean => {
    if (event.type === PLUGIN_RECORD_TYPES.scenarioLock) {
      if (!isScenarioLockPayload(event.data)) {
        return false;
      }
      scenarioId = event.data.scenarioId;
      mode = event.data.mode;
      characters = { ...event.data.characterSnapshots };
      const characterList = Object.values(characters);
      worldTitle = characterList.length === 1 ? characterList[0]?.name : undefined;
      dramaXmlEnabled =
        event.data.capabilities === undefined
          ? true
          : Object.hasOwn(event.data.capabilities, BUILTIN_CAPABILITY_IDS.dramaXml);
      hasStateTracking =
        event.data.hasStateTracking ??
        (event.data.mergedStateContract !== undefined ||
          Object.keys(event.data.initialWorldState).length > 0);
      activeToolNames =
        event.data.activeToolNames !== undefined ? [...event.data.activeToolNames] : undefined;
      capabilities =
        event.data.capabilities !== undefined ? { ...event.data.capabilities } : undefined;
      layerOrder = event.data.layerOrder !== undefined ? [...event.data.layerOrder] : undefined;
      const parsedSandboxUi =
        event.data.sandboxUiSnapshot !== undefined
          ? sandboxUiSurfaceDefSchema.safeParse(event.data.sandboxUiSnapshot)
          : undefined;
      sandboxUi = parsedSandboxUi?.success ? parsedSandboxUi.data : undefined;

      const preserveExistingTimeline =
        event.data.preserveWorldState === true || (turnsByNumber.has(0) && currentTurnNumber > 0);
      if (!preserveExistingTimeline && event.data.selectedOpening !== undefined) {
        const turn0 = ensureTurn(0);
        turn0.status = 'completed';
        turn0.openingTitle = event.data.selectedOpening.title;
        turn0.committedStepSegments.set(0, [...event.data.selectedOpening.segments]);
      }
      return true;
    }

    if (event.type === PLUGIN_RECORD_TYPES.roomTurn) {
      if (!isRoomTurnPayload(event.data)) {
        return false;
      }
      mode = 'multi-agent';
      actorChildSessions = { ...actorChildSessions, ...event.data.actorChildSessions };
      const turnState = ensureTurn(event.data.roomTurn);
      turnState.status = 'completed';
      currentTurnNumber = Math.max(currentTurnNumber, event.data.roomTurn);
      for (const entry of event.data.entriesAdded) {
        turnState.roomEntriesMap.set(entry.roomSeq, entry);
      }
      return true;
    }

    if (event.type === PLUGIN_RECORD_TYPES.imageRegen) {
      const parsed = storyImageRegenPayloadSchema.safeParse(event.data);
      if (!parsed.success) {
        return false;
      }
      const payload = parsed.data;
      const rootUri =
        uriToRootMap.get(payload.rootUri) ??
        uriToRootMap.get(payload.previousUri) ??
        payload.rootUri;
      const prev = generatedImagesByRoot.get(rootUri);
      const resolvedActors: readonly string[] | undefined =
        payload.actors !== undefined
          ? payload.actors.length > 0
            ? payload.actors
            : undefined
          : prev?.actors;
      const resolvedReferenceAssets: readonly AssetUri[] | undefined =
        payload.referenceAssets !== undefined
          ? payload.referenceAssets.length > 0
            ? payload.referenceAssets
            : undefined
          : prev?.referenceAssets;
      // Idempotently ignore an identical live follow echo of an already-applied regeneration.
      if (
        prev !== undefined &&
        prev.uri === payload.uri &&
        payload.previousUri !== payload.uri &&
        prev.prompt === payload.prompt &&
        prev.negativePrompt === payload.negativePrompt &&
        prev.aspectRatio === payload.aspectRatio &&
        (payload.label === undefined || prev.label === payload.label) &&
        areOptionalStringListsEqual(prev.actors, resolvedActors) &&
        areOptionalStringListsEqual(prev.referenceAssets, resolvedReferenceAssets)
      ) {
        return false;
      }
      const resolvedTurn =
        payload.turn ??
        prev?.turn ??
        findTurnReferencingCasUri(turnsByNumber, rootUri, payload.previousUri) ??
        currentTurnNumber;
      const resolvedLabel = payload.label ?? prev?.label;

      const updatedEntry: StoryGeneratedImageEntry = {
        rootUri,
        uri: payload.uri,
        turn: resolvedTurn,
        prompt: payload.prompt,
        ...(payload.negativePrompt !== undefined ? { negativePrompt: payload.negativePrompt } : {}),
        aspectRatio: payload.aspectRatio,
        ...(resolvedLabel !== undefined ? { label: resolvedLabel } : {}),
        ...(resolvedActors !== undefined ? { actors: resolvedActors } : {}),
        ...(resolvedReferenceAssets !== undefined
          ? { referenceAssets: resolvedReferenceAssets }
          : {}),
        routeId: payload.routeId,
        model: payload.model,
        regenCount: (prev?.regenCount ?? 0) + 1,
      };

      generatedImagesByRoot.set(rootUri, updatedEntry);
      uriToRootMap.set(rootUri, rootUri);
      uriToRootMap.set(payload.previousUri, rootUri);
      uriToRootMap.set(payload.uri, rootUri);

      for (const [knownUri, mappedRoot] of uriToRootMap.entries()) {
        if (mappedRoot !== rootUri) {
          continue;
        }
        if (knownUri === payload.uri) {
          uriAliasMap.delete(knownUri);
        } else {
          uriAliasMap.set(knownUri, payload.uri);
        }
      }
      return true;
    }

    const data = isPlainObject(event.data) ? event.data : undefined;
    if (data === undefined) {
      return false;
    }

    switch (event.type) {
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
          return false;
        }
        selectedModel = {
          provider,
          model,
          ...(typeof effort === 'string' && effort.length > 0 ? { reasoningEffort: effort } : {}),
        };
        return true;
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
          return false;
        }
        selectedModel = {
          provider,
          model,
          ...(typeof effort === 'string' && effort.length > 0 ? { reasoningEffort: effort } : {}),
        };
        return true;
      }

      case 'turn/start': {
        const turn = data['turn'];
        if (typeof turn !== 'number' || !Number.isInteger(turn) || turn < 0) {
          return false;
        }
        currentTurnNumber = turn;
        const turnState = ensureTurn(turn);
        turnState.status = 'streaming';
        delete turnState.stopReason;
        delete turnState.truncationNotice;
        delete turnState.errorMessage;
        return true;
      }

      case 'user/message': {
        const source = isPlainObject(data['source']) ? data['source'] : undefined;
        const sourceKind = source?.['kind'];
        // Skip Virtualism ephemeral tail frames and non-user synthetic system injections.
        if (sourceKind === 'virtualism:ephemeral-tail') {
          return false;
        }
        if (typeof sourceKind === 'string' && sourceKind !== 'user') {
          return false;
        }

        const text = extractTextFromContentBlocks(data['content']);
        if (text.trim().length === 0) {
          return false;
        }
        const targetTurn = currentTurnNumber > 0 ? currentTurnNumber : 1;
        currentTurnNumber = targetTurn;
        const turnState = ensureTurn(targetTurn);
        turnState.userText =
          turnState.userText !== undefined && turnState.userText.length > 0
            ? `${turnState.userText}\n${text}`
            : text;
        if (typeof event.time === 'number') {
          turnState.userTimeMs = event.time;
        }
        return true;
      }

      case 'assistant/live-chunk': {
        const turn = data['turn'];
        const step = data['step'];
        const chunk = isPlainObject(data['chunk']) ? data['chunk'] : undefined;
        if (typeof turn !== 'number' || typeof step !== 'number' || chunk === undefined) {
          return false;
        }
        currentTurnNumber = Math.max(currentTurnNumber, turn);
        const turnState = ensureTurn(turn);
        turnState.status = 'streaming';

        const chunkType = chunk['type'];
        if (chunkType === 'text-delta' && typeof chunk['text'] === 'string') {
          let parser = turnState.liveStepParsers.get(step);
          if (parser === undefined) {
            parser = createNarrativeStreamParser();
            turnState.liveStepParsers.set(step, parser);
          }
          const updatedSegments = parser.push(chunk['text']);
          turnState.liveStepSegments.set(step, updatedSegments);
          return true;
        }

        if (chunkType === 'reasoning-delta' && typeof chunk['text'] === 'string') {
          const index = typeof chunk['index'] === 'number' ? chunk['index'] : 0;
          const rKey = `${step}:${index}`;
          const prev = turnState.reasoningMap.get(rKey);
          turnState.reasoningMap.set(rKey, {
            id: `r-${turn}-${step}-${index}`,
            step,
            text: `${prev?.text ?? ''}${chunk['text']}`,
            streaming: true,
          });
          return true;
        }

        if (chunkType === 'tool-call-delta' && typeof chunk['id'] === 'string') {
          const callId = chunk['id'];
          const prev = turnState.toolCallsMap.get(callId);
          const name = typeof chunk['name'] === 'string' ? chunk['name'] : (prev?.name ?? '');
          const delta = typeof chunk['argumentsDelta'] === 'string' ? chunk['argumentsDelta'] : '';
          if (prev === undefined) {
            turnState.toolCallOrder.push(callId);
          }
          turnState.toolCallsMap.set(callId, {
            callId,
            step,
            name,
            argumentsRaw: `${prev?.argumentsRaw ?? ''}${delta}`,
            status: prev?.status ?? 'running',
            ...(prev?.resultText !== undefined ? { resultText: prev.resultText } : {}),
            ...(prev?.resultJson !== undefined ? { resultJson: prev.resultJson } : {}),
            ...(prev?.errorReason !== undefined ? { errorReason: prev.errorReason } : {}),
          });
          return true;
        }

        return false;
      }

      case 'assistant/message': {
        const turn = data['turn'];
        const step = data['step'];
        const message = isPlainObject(data['message']) ? data['message'] : undefined;
        if (typeof turn !== 'number' || typeof step !== 'number' || message === undefined) {
          return false;
        }
        currentTurnNumber = Math.max(currentTurnNumber, turn);
        const turnState = ensureTurn(turn);

        // Settle authoritative narrative segments for this step, superseding live chunk buffer.
        const rawText = extractTextFromContentBlocks(message['content']);
        const parser = createNarrativeStreamParser();
        parser.push(rawText);
        const finalSegments = parser.finish();
        turnState.liveStepParsers.delete(step);
        turnState.liveStepSegments.delete(step);
        if (finalSegments.length > 0) {
          turnState.committedStepSegments.set(step, finalSegments);
        }

        // Settle reasoning blocks for this step.
        const reasoningTexts = extractReasoningFromContentBlocks(message['content']);
        for (const [rKey, entry] of turnState.reasoningMap.entries()) {
          if (entry.step === step) {
            turnState.reasoningMap.delete(rKey);
          }
        }
        reasoningTexts.forEach((text, idx) => {
          turnState.reasoningMap.set(`${step}:${idx}`, {
            id: `r-${turn}-${step}-${idx}`,
            step,
            text,
            streaming: false,
          });
        });

        // Capture any tool-call blocks present inside assistant content.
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
              if (prev === undefined) {
                turnState.toolCallOrder.push(callId);
              }
              const updatedCall: TurnToolInvocation = {
                callId,
                step,
                name: block['name'],
                argumentsRaw:
                  typeof block['arguments'] === 'string'
                    ? block['arguments']
                    : (prev?.argumentsRaw ?? ''),
                status: prev?.status ?? 'running',
                ...(prev?.resultText !== undefined ? { resultText: prev.resultText } : {}),
                ...(prev?.resultJson !== undefined ? { resultJson: prev.resultJson } : {}),
                ...(prev?.errorReason !== undefined ? { errorReason: prev.errorReason } : {}),
              };
              turnState.toolCallsMap.set(callId, updatedCall);
              registerGeneratedImageFromToolCall(turn, updatedCall);
            }
          }
        }

        if (data['interrupted'] === true) {
          turnState.status = 'interrupted';
        }
        return true;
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
          return false;
        }
        const turnState = ensureTurn(turn);
        const prev = turnState.toolCallsMap.get(callId);
        if (prev === undefined) {
          turnState.toolCallOrder.push(callId);
        }
        const updatedCall: TurnToolInvocation = {
          callId,
          step,
          name,
          argumentsRaw: typeof args === 'string' ? args : (prev?.argumentsRaw ?? ''),
          status: prev?.status ?? 'running',
          ...(prev?.resultText !== undefined ? { resultText: prev.resultText } : {}),
          ...(prev?.resultJson !== undefined ? { resultJson: prev.resultJson } : {}),
          ...(prev?.errorReason !== undefined ? { errorReason: prev.errorReason } : {}),
        };
        turnState.toolCallsMap.set(callId, updatedCall);
        registerGeneratedImageFromToolCall(turn, updatedCall);
        return true;
      }

      case 'tool/result': {
        const turn = data['turn'];
        const step = data['step'];
        const message = isPlainObject(data['message']) ? data['message'] : undefined;
        if (typeof turn !== 'number' || typeof step !== 'number' || message === undefined) {
          return false;
        }
        const source = isPlainObject(message['source']) ? message['source'] : undefined;
        const callId =
          typeof source?.['callId'] === 'string'
            ? source['callId']
            : typeof message['callId'] === 'string'
              ? message['callId']
              : undefined;
        if (callId === undefined) {
          return false;
        }
        const turnState = ensureTurn(turn);
        const prev = turnState.toolCallsMap.get(callId);
        if (prev === undefined) {
          turnState.toolCallOrder.push(callId);
        }
        const resultText = extractTextFromContentBlocks(message['content']);
        const metaValue = data['meta'] !== undefined ? data['meta'] : message['meta'];
        const resultJson = metaValue !== undefined ? metaValue : tryParseJson(resultText);
        const isError = message['isError'] === true || isPlainObject(data['error']);
        const errObj = isPlainObject(data['error']) ? data['error'] : undefined;
        const errorReason =
          typeof errObj?.['reason'] === 'string'
            ? errObj['reason']
            : typeof errObj?.['code'] === 'string'
              ? errObj['code']
              : undefined;

        const updatedCall: TurnToolInvocation = {
          callId,
          step,
          name: prev?.name ?? 'tool',
          argumentsRaw: prev?.argumentsRaw ?? '',
          status: isError ? 'error' : 'success',
          resultText,
          ...(resultJson !== undefined ? { resultJson } : {}),
          ...(errorReason !== undefined ? { errorReason } : {}),
        };
        turnState.toolCallsMap.set(callId, updatedCall);
        registerGeneratedImageFromToolCall(turn, updatedCall);
        return true;
      }

      case 'turn/end': {
        const turn = data['turn'];
        const reason = isPlainObject(data['reason']) ? data['reason'] : undefined;
        if (typeof turn !== 'number' || reason === undefined) {
          return false;
        }
        const turnState = ensureTurn(turn);

        // Finalize any live parsers still open when turn ends.
        for (const [step, parser] of turnState.liveStepParsers.entries()) {
          const flushed = parser.finish();
          if (flushed.length > 0 && !turnState.committedStepSegments.has(step)) {
            turnState.committedStepSegments.set(step, flushed);
          }
        }
        turnState.liveStepParsers.clear();
        turnState.liveStepSegments.clear();

        // Mark all reasoning blocks as non-streaming.
        for (const [rKey, entry] of turnState.reasoningMap.entries()) {
          if (entry.streaming) {
            turnState.reasoningMap.set(rKey, { ...entry, streaming: false });
          }
        }

        const kind = reason['kind'];
        if (kind === 'max-tokens') {
          turnState.stopReason = 'max-tokens';
          if (hasVisibleNarrativeSegments(turnState)) {
            turnState.status = 'completed';
            turnState.truncationNotice = 'max-tokens-partial';
          } else {
            turnState.status = 'error';
            turnState.truncationNotice = 'max-tokens-empty';
          }
        } else if (kind === 'completed' || kind === 'forked') {
          turnState.stopReason = kind;
          turnState.status = 'completed';
        } else if (kind === 'aborted' || kind === 'blocked') {
          turnState.stopReason = kind;
          turnState.status = 'aborted';
        } else if (kind === 'interrupted') {
          turnState.stopReason = 'interrupted';
          turnState.status = 'interrupted';
        } else if (kind === 'error') {
          turnState.stopReason = 'error';
          turnState.status = 'error';
          const errPayload = isPlainObject(reason['error']) ? reason['error'] : undefined;
          if (typeof errPayload?.['message'] === 'string') {
            turnState.errorMessage = errPayload['message'];
          }
        }
        return true;
      }

      default:
        return false;
    }
  };

  const clearInternalState = (): void => {
    turnsByNumber = new Map();
    currentTurnNumber = 0;
    characters = {};
    actorChildSessions = {};
    generatedImagesByRoot = new Map();
    uriToRootMap = new Map();
    uriAliasMap = new Map();
    scenarioId = undefined;
    worldTitle = undefined;
    selectedModel = undefined;
    mode = 'dm';
    dramaXmlEnabled = true;
    hasStateTracking = undefined;
    activeToolNames = undefined;
    capabilities = undefined;
    layerOrder = undefined;
    sandboxUi = undefined;
    revision = 0;
  };

  return {
    getSnapshot(): NarrativeTimelineSnapshot {
      return store.getSnapshot();
    },

    subscribe(listener: () => void): () => void {
      return store.subscribe(listener);
    },

    reset(): void {
      clearInternalState();
      store.set(initialSnapshot);
    },

    applyEvent(event: Readonly<TimelineEventLike>): void {
      if (foldSingleEvent(event)) {
        publish();
      }
    },

    applyEvents(events: readonly TimelineEventLike[]): void {
      let mutated = false;
      for (const event of events) {
        if (foldSingleEvent(event)) {
          mutated = true;
        }
      }
      if (mutated) {
        publish();
      }
    },

    replaceEvents(events: readonly TimelineEventLike[]): void {
      clearInternalState();
      let mutated = false;
      for (const event of events) {
        if (foldSingleEvent(event)) {
          mutated = true;
        }
      }
      if (mutated) {
        publish();
      } else {
        store.set(initialSnapshot);
      }
    },
  };
}
