import type { SessionSummary } from '@deepseek-ai/dsh-api-remotes/client';
import { useLocalization } from '@fluent/react';
import {
  type A2UISurfaceSnapshot,
  a2uiSurfaceSnapshotSchema,
  assertNever,
  type CastActorProfile,
  type FoldedLayerComposition,
  foldLayerStack,
  isPlainObject,
  isTopLevelProject,
  type LayerId,
  type LayerOpeningDef,
  type LlmGenerationParams,
  type LlmGenerationParamsSnapshot,
  type LocalActionPayload,
  layerIdSchema,
  linearizeLayerIncludes,
  PLUGIN_RECORD_TYPES,
  type PromptLayerDef,
  readCastCapability,
  readOpeningsCapability,
  type SandboxUiSurfaceDef,
  type ScenarioLockPayload,
  type SessionCatalogMeta,
  type SessionId,
  type StoryImageRegenPayload,
  type TurnEffectsPayload,
} from '@virtualism/shared';
import {
  Bug,
  LayoutTemplate,
  Loader2,
  MessageSquareText,
  PanelLeft,
  Play,
  Sparkles,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { z } from 'zod';
import { CharacterAvatarBadge } from '../entities/character-card.ts';
import { createTurnStreamStore } from '../entities/narrative-turn.ts';
import { createWorldStateDiffStore } from '../entities/world-state.ts';
import {
  createBranchNavigationStore,
  createBranchRpcAdapter,
} from '../features/branch-navigation.ts';
import { hasActiveGenerationParams } from '../features/request-params.ts';
import { createSendTurnController } from '../features/send-turn.ts';
import { isStudioAgentSessionSummary } from '../features/studio-agent.ts';
import { formatFluentAttribute, formatFluentMessage } from '../shared/i18n.ts';
import type {
  RegenerateStoryImageInput,
  SelectedModelRoute,
  StoryActionOutcome,
  StoryGeneratedImageEntry,
  StoryLocalActionInput,
  StoryRenderActions,
  StoryRenderData,
  StorySendTurnOptions,
} from '../shared/story-ui.ts';
import {
  Button,
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
  cn,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  useTavernShell,
} from '../shared/ui.ts';
import { DebugObservabilityPanel } from '../widgets/cache-diagnostics.tsx';
import { ChatComposerWidget } from '../widgets/chat-composer.tsx';
import { ChatConversationStream } from '../widgets/chat-thread.tsx';
import { collectCatalogTags } from '../widgets/prompt-lanes-board.tsx';
import { StoryStageWidget } from '../widgets/story-stage.tsx';
import {
  applyOptimisticCatalogMetaPatch,
  buildCatalogMetaMap,
  commitCatalogMetaAcrossLineage,
  markSessionsDeletedInMetaMap,
  resolveInitialActiveSessionId,
  resolveLineageArchivedState,
  resolveLineageMemberIds,
  resolveNextActiveSessionIdAfterDelete,
  type SessionCatalogMetaPatch,
} from './chat/model/session-catalog.ts';
import {
  classifyChatPageShortcut,
  isKeyboardEventInEditableContext,
  isModalDialogOpen,
} from './chat/model/session-shortcuts.ts';
import {
  createInitialStageContinuity,
  type PendingBranchContinuation,
  resolveNextStageContinuity,
  type StageContinuityState,
} from './chat/model/stage-continuity.ts';
import {
  type ChatModelCatalogSnapshot,
  ChatModelToolbar,
  findCatalogModel,
  resolveActiveModelSelection,
  resolveEffortForModel,
} from './chat/ui/chat-model-toolbar.tsx';
import {
  ChatSessionsSidebar,
  type SidebarRenameRequest,
} from './chat/ui/chat-sessions-sidebar.tsx';
import {
  PromptSyncButton,
  type ScenarioSyncStatusSnapshot,
} from './chat/ui/prompt-sync-button.tsx';

interface PlayableStoryCardEntry {
  readonly layer: PromptLayerDef;
  readonly actors: readonly CastActorProfile[];
  readonly openings: readonly LayerOpeningDef[];
  readonly summaryProse?: string;
  readonly tags: readonly string[];
}

function previewStoryFold(
  layer: PromptLayerDef,
  layerById: ReadonlyMap<LayerId, PromptLayerDef>,
): FoldedLayerComposition {
  try {
    const ordered = linearizeLayerIncludes([layer.id], (id) => layerById.get(id));
    return foldLayerStack(ordered);
  } catch {
    return foldLayerStack([layer]);
  }
}

function buildPlayableStoryCards(
  availableLayers: readonly PromptLayerDef[],
): readonly PlayableStoryCardEntry[] {
  const layerById = new Map<LayerId, PromptLayerDef>();
  for (const layer of availableLayers) {
    layerById.set(layer.id, layer);
  }

  return availableLayers
    .filter((layer) => isTopLevelProject(layer))
    .map((layer) => {
      const folded = previewStoryFold(layer, layerById);
      const actors = Object.values(readCastCapability(folded.capabilities).actors);
      const openings = readOpeningsCapability(folded.capabilities);
      const rawSummary = layer.summary?.trim();
      const fallbackSnippet = folded.sections[0]?.content.trim().slice(0, 140);
      const summaryProse =
        rawSummary !== undefined && rawSummary.length > 0
          ? rawSummary
          : fallbackSnippet !== undefined && fallbackSnippet.length > 0
            ? fallbackSnippet
            : undefined;
      return {
        layer,
        actors,
        openings,
        ...(summaryProse !== undefined ? { summaryProse } : {}),
        tags: layer.tags ?? [],
      };
    });
}

const a2uiSurfacesMapSchema = z.record(z.string(), a2uiSurfaceSnapshotSchema);

const LAUNCHER_MODEL_TARGET_KEY = '__launcher__' as const;
const PROMPT_SYNC_FEEDBACK_MS = 2500;

function parseA2UISurfaces(raw: unknown): Readonly<Record<string, A2UISurfaceSnapshot>> {
  const parsed = a2uiSurfacesMapSchema.safeParse(raw);
  return parsed.success ? parsed.data : {};
}

function isScenarioLockData(value: unknown): value is ScenarioLockPayload {
  return (
    isPlainObject(value) &&
    value['schemaVersion'] === 1 &&
    typeof value['scenarioId'] === 'string' &&
    isPlainObject(value['initialWorldState'])
  );
}

function isTurnEffectsData(value: unknown): value is TurnEffectsPayload {
  return (
    isPlainObject(value) &&
    typeof value['turn'] === 'number' &&
    typeof value['step'] === 'number' &&
    isPlainObject(value['worldState']) &&
    Array.isArray(value['pendingSummaries'])
  );
}

function isLocalActionData(value: unknown): value is LocalActionPayload {
  return (
    isPlainObject(value) &&
    typeof value['actionId'] === 'string' &&
    isPlainObject(value['worldState']) &&
    Array.isArray(value['pendingSummaries'])
  );
}

export function ChatPage() {
  const { l10n } = useLocalization();
  const {
    rpc,
    remote,
    liveSession,
    activeSessionId,
    activeSessionScopeTarget,
    setActiveSessionId,
    setActivePanel,
    openCanvasNewBlankCard,
    openCanvasTemplatePicker,
    openSettings,
    SessionProvider,
  } = useTavernShell();

  const [sessions, setSessions] = useState<readonly SessionSummary[]>([]);
  const [catalogMetaById, setCatalogMetaById] = useState<
    Readonly<Record<string, SessionCatalogMeta>>
  >({});
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [launchingId, setLaunchingId] = useState<string | null>(null);
  const [availableLayers, setAvailableLayers] = useState<readonly PromptLayerDef[]>([]);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [selectedOpenings, setSelectedOpenings] = useState<Readonly<Record<string, string>>>({});
  const [modelCatalog, setModelCatalog] = useState<ChatModelCatalogSnapshot | null>(null);
  const [optimisticModels, setOptimisticModels] = useState<
    Readonly<Record<string, SelectedModelRoute>>
  >({});
  const [switchingModel, setSwitchingModel] = useState(false);
  const [generationParams, setGenerationParams] = useState<LlmGenerationParamsSnapshot>({
    globalDefaults: {},
    effective: {},
  });
  const [savingGenerationParams, setSavingGenerationParams] = useState(false);
  const [generationParamsError, setGenerationParamsError] = useState<string | null>(null);
  const [turnEndNonce, setTurnEndNonce] = useState(0);
  const [scenarioSyncStatus, setScenarioSyncStatus] = useState<ScenarioSyncStatusSnapshot | null>(
    null,
  );
  const [syncingPrompt, setSyncingPrompt] = useState(false);
  const [justSyncedPrompt, setJustSyncedPrompt] = useState(false);
  const [scenarioSyncNonce, setScenarioSyncNonce] = useState(0);
  const [showSessions, setShowSessions] = useState(true);
  const [focusSearchNonce, setFocusSearchNonce] = useState(0);
  const [renameRequest, setRenameRequest] = useState<SidebarRenameRequest | undefined>(undefined);
  const [loadingSessionSnapshot, setLoadingSessionSnapshot] = useState(false);
  const [showDebugObservability, setShowDebugObservability] = useState(false);
  const [isImmersiveStage, setIsImmersiveStage] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [a2uiSurfaces, setA2UISurfaces] = useState<Readonly<Record<string, A2UISurfaceSnapshot>>>(
    {},
  );

  const activeSessionIdRef = useRef(activeSessionId);
  activeSessionIdRef.current = activeSessionId;
  const isImmersiveStageRef = useRef(isImmersiveStage);
  isImmersiveStageRef.current = isImmersiveStage;
  const setActiveSessionIdRef = useRef(setActiveSessionId);
  setActiveSessionIdRef.current = setActiveSessionId;
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const catalogMetaByIdRef = useRef(catalogMetaById);
  catalogMetaByIdRef.current = catalogMetaById;
  const optimisticModelsRef = useRef(optimisticModels);
  optimisticModelsRef.current = optimisticModels;
  const modelCatalogRef = useRef(modelCatalog);
  modelCatalogRef.current = modelCatalog;
  const userChoseLauncherRef = useRef(false);
  const pendingBranchContinuationRef = useRef<PendingBranchContinuation | null>(null);
  const lastAutoCollapsedSessionKeyRef = useRef<string | null>(null);
  const justSyncedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevTimelineModelRef = useRef<{
    readonly sessionId: SessionId | undefined;
    readonly route: SelectedModelRoute | undefined;
  }>({ sessionId: undefined, route: undefined });

  const [stageContinuity, setStageContinuity] = useState<StageContinuityState>(() =>
    createInitialStageContinuity(activeSessionId),
  );
  // Synchronously align stage continuity with `activeSessionId` during render so in-tree
  // branch transitions preserve `continuityKey` and remain StrictMode-idempotent.
  const resolvedStageContinuity = resolveNextStageContinuity(
    stageContinuity,
    activeSessionId,
    pendingBranchContinuationRef.current,
  );
  if (resolvedStageContinuity !== stageContinuity) {
    setStageContinuity(resolvedStageContinuity);
  }
  const stageContinuityKey = resolvedStageContinuity.continuityKey;
  const isBranchContinuation = resolvedStageContinuity.isBranchContinuation;

  const turnStore = useMemo(() => createTurnStreamStore(), []);
  const worldStateStore = useMemo(() => createWorldStateDiffStore(), []);
  const sendController = useMemo(
    () =>
      createSendTurnController(
        {
          prompt: (...args) => remote.session.prompt(...args),
          cancel: (...args) => remote.session.cancel(...args),
        },
        rpc,
      ),
    [remote, rpc],
  );
  const branchStore = useMemo(
    () =>
      createBranchNavigationStore({
        api: createBranchRpcAdapter(rpc),
        onSwitchSession: (nextSessionId, sourceSessionId) => {
          userChoseLauncherRef.current = false;
          const currentSessionId = activeSessionIdRef.current;
          const isSameSource =
            sourceSessionId === undefined || sourceSessionId === currentSessionId;
          if (
            currentSessionId !== undefined &&
            currentSessionId !== nextSessionId &&
            isSameSource
          ) {
            pendingBranchContinuationRef.current = {
              fromSessionId: currentSessionId,
              toSessionId: nextSessionId,
            };
            setActiveSessionIdRef.current(nextSessionId, { preserveImmersive: true });
          } else {
            pendingBranchContinuationRef.current = null;
            setActiveSessionIdRef.current(nextSessionId);
          }
        },
      }),
    [rpc],
  );

  const timeline = useSyncExternalStore(
    turnStore.subscribe,
    turnStore.getSnapshot,
    turnStore.getSnapshot,
  );
  const worldState = useSyncExternalStore(
    worldStateStore.subscribe,
    worldStateStore.getSnapshot,
    worldStateStore.getSnapshot,
  );

  const settledTurnCount = useMemo(
    () =>
      timeline.turns.filter(
        (turn) =>
          turn.turn > 0 &&
          (turn.status === 'completed' ||
            turn.status === 'error' ||
            turn.status === 'aborted' ||
            turn.status === 'interrupted'),
      ).length,
    [timeline.turns],
  );
  const diagnosticsRefreshKey = `${settledTurnCount}:${turnEndNonce}`;

  const playableStories = useMemo(
    () => buildPlayableStoryCards(availableLayers),
    [availableLayers],
  );

  const storyTags = useMemo(
    () => collectCatalogTags(playableStories.map((entry) => entry.layer)),
    [playableStories],
  );

  const visibleStories = useMemo(() => {
    if (selectedTag === null) {
      return playableStories;
    }
    return playableStories.filter((entry) => entry.tags.includes(selectedTag));
  }, [playableStories, selectedTag]);

  const refreshSessions = useCallback(
    async (signal?: AbortSignal): Promise<void> => {
      if (signal?.aborted) {
        return;
      }
      setLoadingSessions(true);
      try {
        const res = await remote.session.list({}, signal);
        if (signal?.aborted) {
          return;
        }
        if (res.ok) {
          const storySessions = res.value.items.filter(
            (item) => !isStudioAgentSessionSummary(item),
          );
          const sessionIds = storySessions.map((item) => item.sessionId);
          const metaPayload =
            sessionIds.length > 0 && sessionIds.length <= 500 ? { sessionIds } : {};
          const metaRes = await rpc.call('sessions/listCatalogMeta', metaPayload, signal);
          if (signal?.aborted) {
            return;
          }
          const nextMetaMap = metaRes.ok
            ? buildCatalogMetaMap(metaRes.value.items)
            : catalogMetaByIdRef.current;

          if (metaRes.ok) {
            setCatalogMetaById(nextMetaMap);
          }
          setSessions(storySessions);

          const firstActiveSessionId = resolveInitialActiveSessionId(storySessions, nextMetaMap);

          if (
            !userChoseLauncherRef.current &&
            activeSessionIdRef.current === undefined &&
            firstActiveSessionId !== undefined
          ) {
            pendingBranchContinuationRef.current = null;
            setActiveSessionId(firstActiveSessionId);
          } else if (
            activeSessionIdRef.current !== undefined &&
            nextMetaMap[activeSessionIdRef.current]?.deleted === true
          ) {
            const fallbackId = resolveNextActiveSessionIdAfterDelete(
              activeSessionIdRef.current,
              [activeSessionIdRef.current],
              storySessions,
              nextMetaMap,
            );
            if (fallbackId === undefined) {
              userChoseLauncherRef.current = true;
            }
            pendingBranchContinuationRef.current = null;
            setActiveSessionId(fallbackId);
          }
        }
      } catch (err: unknown) {
        if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
          return;
        }
        throw err;
      } finally {
        if (!signal?.aborted) {
          setLoadingSessions(false);
        }
      }
    },
    [remote, rpc, setActiveSessionId],
  );

  const handleUpdateCatalogMeta = useCallback(
    async (sessionId: SessionId, patch: SessionCatalogMetaPatch): Promise<void> => {
      const affectedIds = resolveLineageMemberIds(catalogMetaByIdRef.current, sessionId);
      const previousById = new Map<SessionId, SessionCatalogMeta | undefined>();
      for (const id of affectedIds) {
        previousById.set(id, catalogMetaByIdRef.current[id]);
      }

      setCatalogMetaById((prev) =>
        applyOptimisticCatalogMetaPatch(prev, sessionId, patch, Date.now()),
      );

      const res = await rpc.call('sessions/updateCatalogMeta', {
        sessionId,
        ...patch,
      });

      if (res.ok) {
        setCatalogMetaById((prev) => commitCatalogMetaAcrossLineage(prev, res.value.meta));
      } else {
        setCatalogMetaById((prev) => {
          const next = { ...prev };
          for (const [id, previousMeta] of previousById.entries()) {
            if (previousMeta !== undefined) {
              next[id] = previousMeta;
            } else {
              delete next[id];
            }
          }
          return next;
        });
      }
    },
    [rpc],
  );

  const handleRenameSession = useCallback(
    async (sessionId: SessionId, customTitle: string | null): Promise<void> => {
      const normalizedTitle =
        customTitle === null || customTitle.trim().length === 0 ? null : customTitle.trim();

      if (normalizedTitle !== null) {
        const sessionNs: unknown = Reflect.get(remote, 'session');
        const hasRename =
          typeof sessionNs === 'object' &&
          sessionNs !== null &&
          typeof Reflect.get(sessionNs, 'rename') === 'function';
        if (hasRename) {
          try {
            await remote.session.rename({ sessionId, title: normalizedTitle });
          } catch {
            // Catalog customTitle remains authoritative even when remote rename is unavailable.
          }
        }
      }

      await handleUpdateCatalogMeta(sessionId, { customTitle: normalizedTitle });
    },
    [remote, handleUpdateCatalogMeta],
  );

  const handleDeleteSessions = useCallback(
    async (sessionIds: readonly SessionId[]): Promise<void> => {
      if (sessionIds.length === 0) {
        return;
      }
      const res = await rpc.call('sessions/delete', { sessionIds: [...sessionIds] });
      if (!res.ok) {
        return;
      }

      const deletedIds = res.value.deletedIds;
      const deletedSet = new Set<SessionId>(deletedIds);
      const nextMetaMap = markSessionsDeletedInMetaMap(
        catalogMetaByIdRef.current,
        deletedIds,
        Date.now(),
      );
      const currentActiveId = activeSessionIdRef.current;
      const nextActiveId = resolveNextActiveSessionIdAfterDelete(
        currentActiveId,
        deletedIds,
        sessionsRef.current,
        nextMetaMap,
      );

      setCatalogMetaById(nextMetaMap);
      setSessions((prev) => prev.filter((item) => !deletedSet.has(item.sessionId)));

      if (currentActiveId !== undefined && deletedSet.has(currentActiveId)) {
        if (nextActiveId === undefined) {
          userChoseLauncherRef.current = true;
        } else {
          userChoseLauncherRef.current = false;
        }
        pendingBranchContinuationRef.current = null;
        setActiveSessionId(nextActiveId);
      }
    },
    [rpc, setActiveSessionId],
  );

  const refreshAuxiliaryCatalogs = useCallback(
    async (signal?: AbortSignal): Promise<void> => {
      const modelsNs: unknown = Reflect.get(remote, 'models');
      const hasCatalog =
        typeof modelsNs === 'object' &&
        modelsNs !== null &&
        typeof Reflect.get(modelsNs, 'catalog') === 'function';

      const [modelsRes, layersRes, assetsRes] = await Promise.all([
        hasCatalog ? remote.models.catalog() : Promise.resolve(null),
        rpc.call('layers/list', {}, signal),
        rpc.call('assets/list', {}, signal),
      ]);

      if (modelsRes?.ok) {
        const defaultEffort = modelsRes.value.default.reasoningEffort;
        setModelCatalog({
          defaultProvider: modelsRes.value.default.provider,
          defaultModel: modelsRes.value.default.model,
          ...(defaultEffort !== undefined && defaultEffort.length > 0
            ? { defaultReasoningEffort: defaultEffort }
            : {}),
          groups: modelsRes.value.groups.map((g) => ({
            id: g.id,
            name: g.name,
            models: g.models.map((m) => ({
              id: m.id,
              name: m.name,
              ...(m.reasoning !== undefined
                ? {
                    reasoning: {
                      efforts: m.reasoning.efforts.map((effort) => ({
                        id: effort.id,
                        name: effort.name,
                        ...(effort.description !== undefined
                          ? { description: effort.description }
                          : {}),
                      })),
                      ...(m.reasoning.defaultEffort !== undefined
                        ? { defaultEffort: m.reasoning.defaultEffort }
                        : {}),
                    },
                  }
                : {}),
            })),
          })),
        });
      }

      const loadedLayers =
        layersRes.ok && layersRes.value.layers.length > 0
          ? layersRes.value.layers
          : assetsRes.ok
            ? assetsRes.value.layers
            : [];

      setAvailableLayers(loadedLayers);
    },
    [remote, rpc],
  );

  useEffect(() => {
    const controller = new AbortController();
    void refreshSessions(controller.signal);
    void refreshAuxiliaryCatalogs(controller.signal);
    return () => {
      controller.abort();
    };
  }, [refreshSessions, refreshAuxiliaryCatalogs]);

  useEffect(() => {
    const controller = new AbortController();
    setGenerationParamsError(null);
    const loadParams = async (): Promise<void> => {
      const res = await rpc.call(
        'models/getGenerationParams',
        activeSessionId !== undefined ? { sessionId: activeSessionId } : {},
        controller.signal,
      );
      if (controller.signal.aborted) {
        return;
      }
      if (res.ok) {
        setGenerationParams(res.value);
      }
    };
    void loadParams();
    return () => {
      controller.abort();
    };
  }, [activeSessionId, rpc]);

  // Clear prompt sync badge & transient checkmark when switching to an unrelated session lineage
  // or unmounting, while keeping the button steady across in-tree branch continuations.
  useEffect(() => {
    setScenarioSyncStatus(null);
    setJustSyncedPrompt(false);
    if (justSyncedTimerRef.current !== null) {
      clearTimeout(justSyncedTimerRef.current);
      justSyncedTimerRef.current = null;
    }
    return () => {
      if (justSyncedTimerRef.current !== null) {
        clearTimeout(justSyncedTimerRef.current);
        justSyncedTimerRef.current = null;
      }
    };
  }, [stageContinuityKey]);

  // Auto-detect prompt/scenario drift whenever active session, workspace layers, or live scenario-lock changes.
  useEffect(() => {
    if (activeSessionId === undefined) {
      return;
    }
    const controller = new AbortController();
    const loadSyncStatus = async (): Promise<void> => {
      try {
        const res = await rpc.call(
          'sessions/getScenarioSyncStatus',
          { sessionId: activeSessionId },
          controller.signal,
        );
        if (controller.signal.aborted || activeSessionIdRef.current !== activeSessionId) {
          return;
        }
        if (res.ok) {
          setScenarioSyncStatus(res.value);
        } else {
          setScenarioSyncStatus(null);
        }
      } catch (err: unknown) {
        if (
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === 'AbortError')
        ) {
          return;
        }
      }
    };
    void loadSyncStatus();
    return () => {
      controller.abort();
    };
  }, [activeSessionId, availableLayers, scenarioSyncNonce, rpc]);

  const handleSyncScenarioPrompt = useCallback(async (): Promise<void> => {
    const targetSessionId = activeSessionIdRef.current;
    if (targetSessionId === undefined || syncingPrompt) {
      return;
    }
    setSyncingPrompt(true);
    setStreamError(null);
    try {
      const res = await rpc.call('sessions/syncScenarioPrompt', { sessionId: targetSessionId });
      if (activeSessionIdRef.current !== targetSessionId) {
        return;
      }
      if (!res.ok) {
        setStreamError(res.error.message || res.error.code);
        return;
      }
      setScenarioSyncStatus({
        sessionId: res.value.sessionId,
        canSync: true,
        isOutdated: false,
        scenarioId: res.value.scenarioId,
        layerOrder: res.value.layerOrder,
        lockedFingerprint: res.value.fingerprint,
        latestFingerprint: res.value.fingerprint,
      });
      setJustSyncedPrompt(true);
      if (justSyncedTimerRef.current !== null) {
        clearTimeout(justSyncedTimerRef.current);
      }
      justSyncedTimerRef.current = setTimeout(() => {
        justSyncedTimerRef.current = null;
        setJustSyncedPrompt(false);
      }, PROMPT_SYNC_FEEDBACK_MS);
      void refreshAuxiliaryCatalogs();
    } finally {
      setSyncingPrompt(false);
    }
  }, [rpc, syncingPrompt, refreshAuxiliaryCatalogs]);

  const handleSaveGenerationParams = useCallback(
    async (scope: 'global' | 'session', params: LlmGenerationParams | null): Promise<boolean> => {
      const targetSessionId = activeSessionIdRef.current;
      if (scope === 'session' && targetSessionId === undefined) {
        return false;
      }
      setSavingGenerationParams(true);
      setGenerationParamsError(null);
      try {
        const res = await rpc.call('models/setGenerationParams', {
          scope,
          ...(targetSessionId !== undefined ? { sessionId: targetSessionId } : {}),
          params,
        });
        if (!res.ok) {
          setGenerationParamsError(res.error.message || res.error.code);
          return false;
        }
        setGenerationParams(res.value);
        return true;
      } finally {
        setSavingGenerationParams(false);
      }
    },
    [rpc],
  );

  const handlePromoteGenerationParamsToGlobal = useCallback(
    async (params: LlmGenerationParams): Promise<boolean> => {
      const targetSessionId = activeSessionIdRef.current;
      setSavingGenerationParams(true);
      setGenerationParamsError(null);
      try {
        const globalRes = await rpc.call('models/setGenerationParams', {
          scope: 'global',
          ...(targetSessionId !== undefined ? { sessionId: targetSessionId } : {}),
          params: hasActiveGenerationParams(params) ? params : null,
        });
        if (!globalRes.ok) {
          setGenerationParamsError(globalRes.error.message || globalRes.error.code);
          return false;
        }
        if (targetSessionId !== undefined) {
          const clearSessionRes = await rpc.call('models/setGenerationParams', {
            scope: 'session',
            sessionId: targetSessionId,
            params: null,
          });
          if (clearSessionRes.ok) {
            setGenerationParams(clearSessionRes.value);
            return true;
          }
        }
        setGenerationParams(globalRes.value);
        return true;
      } finally {
        setSavingGenerationParams(false);
      }
    },
    [rpc],
  );

  // Sync live session world state & A2UI surfaces into the shared slot bridge.
  useEffect(() => {
    liveSession.syncSession(activeSessionId, worldState.publicState, a2uiSurfaces);
  }, [activeSessionId, worldState.publicState, a2uiSurfaces, liveSession]);

  const sendStoryTurn = useCallback(
    async (
      prompt: string,
      options?: Readonly<StorySendTurnOptions>,
    ): Promise<StoryActionOutcome> => {
      if (activeSessionId === undefined) {
        return { ok: false, code: 'NO_ACTIVE_SESSION', message: 'No active session selected' };
      }
      if (timeline.mode === 'multi-agent') {
        return sendController.sendRoomTurn(activeSessionId, prompt, {
          visibility: options?.visibility ?? 'public',
          ...(options?.signal !== undefined ? { signal: options.signal } : {}),
        });
      }
      return sendController.send(
        activeSessionId,
        prompt,
        options?.signal !== undefined ? { signal: options.signal } : undefined,
      );
    },
    [activeSessionId, sendController, timeline.mode],
  );

  // Register turn submission handler for A2UI `mode: 'turn'` actions.
  useEffect(() => {
    if (activeSessionId === undefined) {
      liveSession.setPromptSubmitter(undefined);
      return;
    }
    liveSession.setPromptSubmitter(async (prompt: string) => {
      await sendStoryTurn(prompt);
    });
    return () => {
      liveSession.setPromptSubmitter(undefined);
    };
  }, [activeSessionId, liveSession, sendStoryTurn]);

  const hudSurfaces = useMemo(
    () => Object.values(a2uiSurfaces).filter((surface) => surface.slot === 'hud'),
    [a2uiSurfaces],
  );

  const availableLayerById = useMemo(() => {
    const map = new Map<LayerId, PromptLayerDef>();
    for (const layer of availableLayers) {
      map.set(layer.id, layer);
    }
    return map;
  }, [availableLayers]);

  const layerTitleById = useMemo(() => {
    const map = new Map<string, string>();
    for (const layer of availableLayers) {
      const trimmed = layer.title.trim();
      if (trimmed.length > 0) {
        map.set(layer.id, trimmed);
      }
    }
    return map;
  }, [availableLayers]);

  const fallbackScenarioId =
    timeline.scenarioId ??
    (activeSessionId !== undefined ? catalogMetaById[activeSessionId]?.scenarioId : undefined);

  // Live hot-sync of `sandboxUi` from current workspace layers so Studio frontend edits take effect
  // immediately on existing sessions without touching `compiledTier0` or Prefix KV Cache stability.
  const effectiveSandboxUi = useMemo<SandboxUiSurfaceDef | undefined>(() => {
    if (availableLayerById.size === 0) {
      return timeline.sandboxUi;
    }
    if (timeline.layerOrder !== undefined && timeline.layerOrder.length > 0) {
      const orderedLayers: PromptLayerDef[] = [];
      for (const layerId of timeline.layerOrder) {
        const layer = availableLayerById.get(layerId);
        if (layer === undefined) {
          return timeline.sandboxUi;
        }
        orderedLayers.push(layer);
      }
      return foldLayerStack(orderedLayers).sandboxUi;
    }
    if (fallbackScenarioId !== undefined) {
      const parsedScenarioLayerId = layerIdSchema.safeParse(fallbackScenarioId);
      if (parsedScenarioLayerId.success) {
        const scenarioLayer = availableLayerById.get(parsedScenarioLayerId.data);
        if (scenarioLayer !== undefined) {
          return previewStoryFold(scenarioLayer, availableLayerById).sandboxUi;
        }
      }
    }
    return timeline.sandboxUi;
  }, [availableLayerById, timeline.layerOrder, fallbackScenarioId, timeline.sandboxUi]);

  // Auto-collapse the 256px left Sessions drawer once per `(continuityScope, mode)` transition when
  // entering `stage` or `sidebar` sessions so the custom interface & main dialogue stay spacious.
  const activeSandboxUiMode = effectiveSandboxUi?.mode;
  useEffect(() => {
    if (activeSessionId === undefined) {
      lastAutoCollapsedSessionKeyRef.current = null;
      return;
    }
    if (activeSandboxUiMode === 'stage' || activeSandboxUiMode === 'sidebar') {
      const continuityScope = stageContinuityKey ?? activeSessionId;
      const transitionKey = `${continuityScope}:${activeSandboxUiMode}`;
      if (lastAutoCollapsedSessionKeyRef.current !== transitionKey) {
        lastAutoCollapsedSessionKeyRef.current = transitionKey;
        setShowSessions(false);
      }
    }
  }, [activeSessionId, stageContinuityKey, activeSandboxUiMode]);

  const effectiveWorldTitle = useMemo<string | undefined>(() => {
    if (fallbackScenarioId !== undefined) {
      const parsedScenarioLayerId = layerIdSchema.safeParse(fallbackScenarioId);
      if (parsedScenarioLayerId.success) {
        const scenarioLayer = availableLayerById.get(parsedScenarioLayerId.data);
        const trimmedTitle = scenarioLayer?.title.trim();
        if (trimmedTitle !== undefined && trimmedTitle.length > 0) {
          return trimmedTitle;
        }
      }
    }
    return timeline.worldTitle;
  }, [availableLayerById, fallbackScenarioId, timeline.worldTitle]);

  const storyData = useMemo<StoryRenderData>(
    () => ({
      ...(activeSessionId !== undefined ? { sessionId: activeSessionId } : {}),
      ...(stageContinuityKey !== undefined ? { continuityKey: stageContinuityKey } : {}),
      mode: timeline.mode,
      ...(effectiveWorldTitle !== undefined ? { worldTitle: effectiveWorldTitle } : {}),
      ...(timeline.scenarioId !== undefined ? { scenarioId: timeline.scenarioId } : {}),
      ...(timeline.layerOrder !== undefined ? { layerOrder: timeline.layerOrder } : {}),
      hasStateTracking: timeline.hasStateTracking ?? Object.keys(worldState.publicState).length > 0,
      ...(timeline.activeToolNames !== undefined
        ? { activeToolNames: timeline.activeToolNames }
        : {}),
      ...(timeline.capabilities !== undefined ? { capabilities: timeline.capabilities } : {}),
      conversation: {
        turns: timeline.turns,
        isStreaming,
        streamError,
        dramaXmlEnabled: timeline.dramaXmlEnabled,
        generatedImages: timeline.generatedImages,
      },
      characters: timeline.characters,
      worldState,
      hudSurfaces,
      a2uiSurfaces,
      ...(effectiveSandboxUi !== undefined ? { sandboxUi: effectiveSandboxUi } : {}),
    }),
    [
      activeSessionId,
      stageContinuityKey,
      timeline.mode,
      effectiveWorldTitle,
      timeline.scenarioId,
      timeline.layerOrder,
      timeline.hasStateTracking,
      timeline.activeToolNames,
      timeline.capabilities,
      timeline.turns,
      timeline.dramaXmlEnabled,
      timeline.generatedImages,
      timeline.characters,
      effectiveSandboxUi,
      isStreaming,
      streamError,
      worldState,
      hudSurfaces,
      a2uiSurfaces,
    ],
  );

  const storyActions = useMemo<StoryRenderActions>(
    () => ({
      sendTurn: sendStoryTurn,
      cancelTurn: async (): Promise<StoryActionOutcome> => {
        if (activeSessionId === undefined) {
          return { ok: false, code: 'NO_ACTIVE_SESSION', message: 'No active session selected' };
        }
        return sendController.cancel(activeSessionId);
      },
      clearHighlights: () => {
        worldStateStore.clearHighlights();
      },
      submitLocalAction: async (input: Readonly<StoryLocalActionInput>): Promise<void> => {
        if (activeSessionId === undefined) {
          return;
        }
        const res = await rpc.call('sessions/submitLocalAction', {
          sessionId: activeSessionId,
          surfaceId: input.surfaceId,
          actionId: input.actionId,
          ...(input.stateMerge !== undefined ? { stateMerge: input.stateMerge } : {}),
          summaryForNextTurn: input.summaryForNextTurn,
        });
        if (res.ok) {
          worldStateStore.applyLocalAction({
            actionId: input.actionId,
            summaryForNextTurn: input.summaryForNextTurn,
            worldState: res.value.publicWorldState,
            a2uiSurfaces,
            pendingSummaries: [...res.value.pendingSummaries],
          });
          liveSession.syncSession(activeSessionId, res.value.publicWorldState, a2uiSurfaces);
        }
      },
      regenerateTurn: async (turn: number): Promise<SessionId | undefined> => {
        if (activeSessionId === undefined) {
          return undefined;
        }
        return branchStore.swipeTurn(activeSessionId, turn);
      },
      editAndForkTurn: async (
        turn: number,
        editedPrompt: string,
      ): Promise<SessionId | undefined> => {
        if (activeSessionId === undefined) {
          return undefined;
        }
        return branchStore.editAndForkTurn(activeSessionId, turn, editedPrompt);
      },
      switchBranch: (turn: number, delta: -1 | 1): SessionId | undefined =>
        branchStore.switchSibling(turn, delta),
      regenerateStoryImage: async (
        input: Readonly<RegenerateStoryImageInput>,
      ): Promise<StoryGeneratedImageEntry | undefined> => {
        const targetSessionId = activeSessionIdRef.current;
        if (targetSessionId === undefined) {
          return undefined;
        }
        const res = await rpc.call('sessions/regenerateStoryImage', {
          sessionId: targetSessionId,
          ...(input.turn !== undefined ? { turn: input.turn } : {}),
          targetUri: input.targetUri,
          prompt: input.prompt,
          ...(input.negativePrompt !== undefined ? { negativePrompt: input.negativePrompt } : {}),
          ...(input.aspectRatio !== undefined ? { aspectRatio: input.aspectRatio } : {}),
          ...(input.label !== undefined ? { label: input.label } : {}),
          ...(input.actors !== undefined ? { actors: [...input.actors] } : {}),
          ...(input.referenceAssets !== undefined
            ? { referenceAssets: [...input.referenceAssets] }
            : {}),
        });
        if (!res.ok) {
          throw new Error(res.error.message || res.error.code);
        }
        const createdAtMs = Date.now();
        const payloadActors =
          res.value.actors !== undefined
            ? res.value.actors
            : input.actors !== undefined
              ? []
              : undefined;
        const payloadReferenceAssets =
          res.value.referenceAssets !== undefined
            ? res.value.referenceAssets
            : input.referenceAssets !== undefined
              ? []
              : undefined;
        const payload: StoryImageRegenPayload = {
          schemaVersion: 1,
          rootUri: res.value.rootUri,
          previousUri: res.value.previousUri,
          uri: res.value.uri,
          prompt: res.value.prompt,
          ...(res.value.negativePrompt !== undefined
            ? { negativePrompt: res.value.negativePrompt }
            : {}),
          aspectRatio: res.value.aspectRatio,
          ...(res.value.label !== undefined ? { label: res.value.label } : {}),
          ...(payloadActors !== undefined ? { actors: payloadActors } : {}),
          ...(payloadReferenceAssets !== undefined
            ? { referenceAssets: payloadReferenceAssets }
            : {}),
          routeId: res.value.routeId,
          model: res.value.model,
          ...(input.turn !== undefined ? { turn: input.turn } : {}),
          createdAtMs,
        };
        if (activeSessionIdRef.current === targetSessionId) {
          turnStore.applyEvent({
            type: PLUGIN_RECORD_TYPES.imageRegen,
            time: createdAtMs,
            data: payload,
          });
          const folded = turnStore.getSnapshot().generatedImages[res.value.uri];
          if (folded !== undefined) {
            return folded;
          }
        }
        return {
          rootUri: res.value.rootUri,
          uri: res.value.uri,
          turn: input.turn ?? 0,
          prompt: res.value.prompt,
          ...(res.value.negativePrompt !== undefined
            ? { negativePrompt: res.value.negativePrompt }
            : {}),
          aspectRatio: res.value.aspectRatio,
          ...(res.value.label !== undefined ? { label: res.value.label } : {}),
          ...(res.value.actors !== undefined && res.value.actors.length > 0
            ? { actors: res.value.actors }
            : {}),
          ...(res.value.referenceAssets !== undefined && res.value.referenceAssets.length > 0
            ? { referenceAssets: res.value.referenceAssets }
            : {}),
          routeId: res.value.routeId,
          model: res.value.model,
          regenCount: 1,
        };
      },
    }),
    [
      activeSessionId,
      a2uiSurfaces,
      branchStore,
      liveSession,
      rpc,
      sendController,
      sendStoryTurn,
      turnStore,
      worldStateStore,
    ],
  );

  // Follow the active session stream (durable events + live assistant chunks).
  // For in-tree branch continuations (`regenerateTurn` / `editAndForkTurn` / `switchBranch`),
  // retain the current timeline & world state across the async pre-snapshot gap so custom
  // `sandboxUi` iframes stay mounted and swap state atomically when `snapshot` arrives.
  useEffect(() => {
    if (pendingBranchContinuationRef.current?.toSessionId === activeSessionId) {
      pendingBranchContinuationRef.current = null;
    }

    if (!isBranchContinuation) {
      turnStore.reset();
      worldStateStore.reset();
      branchStore.reset();
      setA2UISurfaces({});
      setIsStreaming(false);
    }
    setStreamError(null);
    setTurnEndNonce(0);

    if (activeSessionId === undefined) {
      setLoadingSessionSnapshot(false);
      liveSession.reset();
      return;
    }

    if (!isBranchContinuation) {
      setLoadingSessionSnapshot(true);
    }

    const abortController = new AbortController();
    const attemptTurnStep = new Map<string, { readonly turn: number; readonly step: number }>();
    let streamingStateEpoch = 0;

    const foldWorldStateEvent = (
      event: { readonly type: string; readonly data: unknown },
      commitSurfaces: (next: Readonly<Record<string, A2UISurfaceSnapshot>>) => void,
    ): void => {
      if (event.type === PLUGIN_RECORD_TYPES.scenarioLock && isScenarioLockData(event.data)) {
        if (event.data.preserveWorldState === true) {
          worldStateStore.reconcileScenarioUpdate(
            event.data.initialWorldState,
            event.data.mergedStateContract,
          );
        } else {
          worldStateStore.initialize(event.data.initialWorldState, event.data.mergedStateContract);
          commitSurfaces({});
        }
      } else if (event.type === PLUGIN_RECORD_TYPES.turnEffects && isTurnEffectsData(event.data)) {
        worldStateStore.applyTurnEffects(event.data);
        commitSurfaces(parseA2UISurfaces(event.data.a2uiSurfaces));
      } else if (event.type === PLUGIN_RECORD_TYPES.localAction && isLocalActionData(event.data)) {
        worldStateStore.applyLocalAction(event.data);
        commitSurfaces(parseA2UISurfaces(event.data.a2uiSurfaces));
      }
    };

    const runFollow = async (): Promise<void> => {
      try {
        const stream = remote.session.follow(
          {
            address: { kind: 'session', sessionId: activeSessionId },
            activate: true,
            assistantStream: true,
            maxMessages: 5000,
          },
          abortController.signal,
        );

        for await (const frame of stream) {
          if (abortController.signal.aborted) {
            break;
          }

          if (frame.type === 'snapshot') {
            setLoadingSessionSnapshot(false);
            const durableEvents = frame.records.map((rec) => rec.event);
            turnStore.replaceEvents(durableEvents);
            worldStateStore.reset();
            let snapshotSurfaces: Readonly<Record<string, A2UISurfaceSnapshot>> = {};
            for (const ev of durableEvents) {
              foldWorldStateEvent(ev, (next) => {
                snapshotSurfaces = next;
              });
            }
            setA2UISurfaces(snapshotSurfaces);
            const activeAttempt = frame.assistantStream?.activeAttempt;
            streamingStateEpoch += 1;
            const snapshotEpoch = streamingStateEpoch;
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
                  turnStore.applyEvent({
                    type: 'assistant/live-chunk',
                    time: time0,
                    data: {
                      attemptId: activeAttempt.attemptId,
                      turn: activeAttempt.turn,
                      step: activeAttempt.step,
                      chunk: {
                        type: 'text-delta',
                        index,
                        text: texts.join(''),
                      },
                    },
                  });
                } else if (recType === 'reasoning-chunks' && texts.length > 0) {
                  turnStore.applyEvent({
                    type: 'assistant/live-chunk',
                    time: time0,
                    data: {
                      attemptId: activeAttempt.attemptId,
                      turn: activeAttempt.turn,
                      step: activeAttempt.step,
                      chunk: {
                        type: 'reasoning-delta',
                        index,
                        text: texts.join(''),
                      },
                    },
                  });
                }
              }
              setIsStreaming(true);
            } else {
              const foldedTurns = turnStore.getSnapshot().turns;
              const lastTurn = foldedTurns[foldedTurns.length - 1];
              const sessionNs: unknown = Reflect.get(remote, 'session');
              const hasStateFn =
                typeof sessionNs === 'object' &&
                sessionNs !== null &&
                typeof Reflect.get(sessionNs, 'state') === 'function';
              if (lastTurn?.status !== 'streaming' || !hasStateFn) {
                setIsStreaming(false);
              } else {
                void Promise.resolve(
                  remote.session.state({ sessionId: activeSessionId }, abortController.signal),
                )
                  .then((stateRes) => {
                    if (abortController.signal.aborted || streamingStateEpoch !== snapshotEpoch) {
                      return;
                    }
                    setIsStreaming(stateRes.ok ? stateRes.value.running : false);
                  })
                  .catch(() => {
                    if (abortController.signal.aborted || streamingStateEpoch !== snapshotEpoch) {
                      return;
                    }
                    setIsStreaming(false);
                  });
              }
            }
          } else if (frame.type === 'event') {
            turnStore.applyEvent(frame.event);
            foldWorldStateEvent(frame.event, (next) => {
              setA2UISurfaces(next);
            });
            if (frame.event.type === PLUGIN_RECORD_TYPES.scenarioLock) {
              setScenarioSyncNonce((prev) => prev + 1);
            } else if (frame.event.type === 'turn/start') {
              streamingStateEpoch += 1;
              setIsStreaming(true);
            } else if (frame.event.type === 'turn/end') {
              streamingStateEpoch += 1;
              setIsStreaming(false);
              setTurnEndNonce((prev) => prev + 1);
            }
          } else if (frame.type === 'assistant-stream') {
            const inner = frame.frame;
            if (inner.type === 'start') {
              attemptTurnStep.set(inner.attemptId, { turn: inner.turn, step: inner.step });
              streamingStateEpoch += 1;
              setIsStreaming(true);
            } else if (inner.type === 'chunk') {
              const meta = attemptTurnStep.get(inner.attemptId);
              if (meta !== undefined) {
                turnStore.applyEvent({
                  type: 'assistant/live-chunk',
                  time: inner.time,
                  data: {
                    attemptId: inner.attemptId,
                    turn: meta.turn,
                    step: meta.step,
                    chunk: inner.chunk,
                  },
                });
              }
            } else if (inner.type === 'end') {
              attemptTurnStep.delete(inner.attemptId);
            }
          }
        }
      } catch (err) {
        if (
          abortController.signal.aborted ||
          (err instanceof DOMException && err.name === 'AbortError')
        ) {
          return;
        }
        setIsStreaming(false);
        const message = err instanceof Error ? err.message : String(err);
        setStreamError(message);
      } finally {
        if (!abortController.signal.aborted) {
          setLoadingSessionSnapshot(false);
        }
      }
    };

    void runFollow();
    return () => {
      abortController.abort();
    };
  }, [
    activeSessionId,
    isBranchContinuation,
    remote,
    turnStore,
    worldStateStore,
    branchStore,
    liveSession,
  ]);

  // Clear any per-session optimistic override once a newer authoritative `model/selection`
  // or `request/header` route settles for the same active session.
  useEffect(() => {
    const prev = prevTimelineModelRef.current;
    if (
      activeSessionId !== undefined &&
      prev.sessionId === activeSessionId &&
      timeline.selectedModel !== undefined &&
      timeline.selectedModel !== prev.route
    ) {
      setOptimisticModels((current) => {
        if (!Object.hasOwn(current, activeSessionId)) {
          return current;
        }
        const next = { ...current };
        delete next[activeSessionId];
        return next;
      });
    }
    prevTimelineModelRef.current = {
      sessionId: activeSessionId,
      route: timeline.selectedModel,
    };
  }, [activeSessionId, timeline.selectedModel]);

  const selectionTargetKey = activeSessionId ?? LAUNCHER_MODEL_TARGET_KEY;
  const optimisticModelForTarget = optimisticModels[selectionTargetKey];
  const sessionModelForTarget = activeSessionId !== undefined ? timeline.selectedModel : undefined;

  const activeModelSelection = useMemo<SelectedModelRoute | null>(() => {
    if (modelCatalog === null) {
      return null;
    }
    return resolveActiveModelSelection(
      modelCatalog,
      optimisticModelForTarget,
      sessionModelForTarget,
    );
  }, [modelCatalog, optimisticModelForTarget, sessionModelForTarget]);

  const activeModelLabel = useMemo(() => {
    if (modelCatalog === null || activeModelSelection === null) {
      return null;
    }
    return (
      findCatalogModel(modelCatalog, activeModelSelection.provider, activeModelSelection.model)
        ?.model.name ?? null
    );
  }, [modelCatalog, activeModelSelection]);

  const commitModelSelection = useCallback(
    async (nextSelection: Readonly<SelectedModelRoute>): Promise<void> => {
      const targetSessionId = activeSessionIdRef.current;
      const targetKey = targetSessionId ?? LAUNCHER_MODEL_TARGET_KEY;
      const prevOptimistic = optimisticModelsRef.current[targetKey];
      const prevCatalog = modelCatalogRef.current;

      setOptimisticModels((prev) => ({ ...prev, [targetKey]: nextSelection }));
      setModelCatalog((prev) => {
        if (prev === null) {
          return null;
        }
        const { defaultReasoningEffort: _prevEffort, ...rest } = prev;
        return {
          ...rest,
          defaultProvider: nextSelection.provider,
          defaultModel: nextSelection.model,
          ...(nextSelection.reasoningEffort !== undefined
            ? { defaultReasoningEffort: nextSelection.reasoningEffort }
            : {}),
        };
      });

      const revertOptimistic = (): void => {
        setOptimisticModels((prev) => {
          const next = { ...prev };
          if (prevOptimistic !== undefined) {
            next[targetKey] = prevOptimistic;
          } else {
            delete next[targetKey];
          }
          return next;
        });
        if (prevCatalog !== null) {
          setModelCatalog((current) => {
            if (current === null) {
              return null;
            }
            const { defaultReasoningEffort: _currEffort, ...rest } = current;
            return {
              ...rest,
              defaultProvider: prevCatalog.defaultProvider,
              defaultModel: prevCatalog.defaultModel,
              ...(prevCatalog.defaultReasoningEffort !== undefined
                ? { defaultReasoningEffort: prevCatalog.defaultReasoningEffort }
                : {}),
            };
          });
        }
      };

      setSwitchingModel(true);
      try {
        if (targetSessionId !== undefined) {
          const sessionNs: unknown = Reflect.get(remote, 'session');
          const hasSelectModel =
            typeof sessionNs === 'object' &&
            sessionNs !== null &&
            typeof Reflect.get(sessionNs, 'selectModel') === 'function';

          const result = hasSelectModel
            ? await remote.session.selectModel({
                sessionId: targetSessionId,
                provider: nextSelection.provider,
                model: nextSelection.model,
                ...(nextSelection.reasoningEffort !== undefined
                  ? { reasoningEffort: nextSelection.reasoningEffort }
                  : {}),
              })
            : await rpc.call('models/setDefault', {
                provider: nextSelection.provider,
                model: nextSelection.model,
                ...(nextSelection.reasoningEffort !== undefined
                  ? { reasoningEffort: nextSelection.reasoningEffort }
                  : {}),
              });

          if (!result.ok) {
            revertOptimistic();
          }
        } else {
          const result = await rpc.call('models/setDefault', {
            provider: nextSelection.provider,
            model: nextSelection.model,
            ...(nextSelection.reasoningEffort !== undefined
              ? { reasoningEffort: nextSelection.reasoningEffort }
              : {}),
          });
          if (!result.ok) {
            revertOptimistic();
          }
        }
      } catch {
        revertOptimistic();
      } finally {
        setSwitchingModel(false);
      }
    },
    [remote, rpc],
  );

  const handleSelectModel = useCallback(
    (provider: string, model: string): void => {
      if (modelCatalog === null) {
        return;
      }
      const targetModel = findCatalogModel(modelCatalog, provider, model)?.model;
      const nextEffort = resolveEffortForModel(targetModel, activeModelSelection?.reasoningEffort);
      void commitModelSelection({
        provider,
        model,
        ...(nextEffort !== undefined ? { reasoningEffort: nextEffort } : {}),
      });
    },
    [modelCatalog, activeModelSelection?.reasoningEffort, commitModelSelection],
  );

  const handleSelectThinkingEffort = useCallback(
    (effortId: string): void => {
      if (modelCatalog === null || activeModelSelection === null) {
        return;
      }
      const targetModel = findCatalogModel(
        modelCatalog,
        activeModelSelection.provider,
        activeModelSelection.model,
      )?.model;
      const nextEffort = resolveEffortForModel(targetModel, effortId);
      void commitModelSelection({
        provider: activeModelSelection.provider,
        model: activeModelSelection.model,
        ...(nextEffort !== undefined ? { reasoningEffort: nextEffort } : {}),
      });
    },
    [modelCatalog, activeModelSelection, commitModelSelection],
  );

  // Preserve `showSessions` and `showDebugObservability` across immersive transitions:
  // rendering already gates both sidebars with `!isImmersiveStage`, so exiting immersive
  // fullscreen losslessly restores the workspace layout.
  const handleImmersiveChange = useCallback((immersive: boolean): void => {
    setIsImmersiveStage(immersive);
  }, []);

  const handleNewStory = useCallback((): void => {
    userChoseLauncherRef.current = true;
    pendingBranchContinuationRef.current = null;
    setActiveSessionId(undefined);
  }, [setActiveSessionId]);

  // Global ChatPage workspace shortcuts (`/`, `Mod+K`, `Mod+B`, `Alt+N`, `F2`, `Alt+Shift+A`).
  useEffect(() => {
    const handleWindowKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || isModalDialogOpen()) {
        return;
      }
      const isEditable = isKeyboardEventInEditableContext(event.target);
      const action = classifyChatPageShortcut(event, { isEditable });
      if (action === null) {
        return;
      }

      switch (action.kind) {
        case 'focus-search':
          if (isImmersiveStageRef.current) {
            return;
          }
          event.preventDefault();
          setShowSessions(true);
          setFocusSearchNonce((prev) => prev + 1);
          break;
        case 'toggle-sidebar':
          if (isImmersiveStageRef.current) {
            return;
          }
          event.preventDefault();
          setShowSessions((prev) => !prev);
          break;
        case 'new-story':
          event.preventDefault();
          handleNewStory();
          break;
        case 'rename-active': {
          const targetSessionId = activeSessionIdRef.current;
          if (targetSessionId === undefined || isImmersiveStageRef.current) {
            return;
          }
          event.preventDefault();
          setShowSessions(true);
          setRenameRequest((prev) => ({
            nonce: (prev?.nonce ?? 0) + 1,
            sessionId: targetSessionId,
          }));
          break;
        }
        case 'toggle-archive-active': {
          const targetSessionId = activeSessionIdRef.current;
          if (targetSessionId === undefined) {
            return;
          }
          event.preventDefault();
          const currentMetaMap = catalogMetaByIdRef.current;
          const nextArchived = !resolveLineageArchivedState(currentMetaMap, targetSessionId);
          if (nextArchived) {
            const affectedIds = resolveLineageMemberIds(currentMetaMap, targetSessionId);
            const nextActiveId = resolveNextActiveSessionIdAfterDelete(
              targetSessionId,
              affectedIds,
              sessionsRef.current,
              currentMetaMap,
            );
            const nextIsArchived =
              nextActiveId !== undefined &&
              resolveLineageArchivedState(currentMetaMap, nextActiveId);
            if (nextActiveId !== undefined && !nextIsArchived) {
              userChoseLauncherRef.current = false;
              pendingBranchContinuationRef.current = null;
              setActiveSessionIdRef.current(nextActiveId);
            } else {
              handleNewStory();
            }
          }
          void handleUpdateCatalogMeta(targetSessionId, { archived: nextArchived });
          break;
        }
        default:
          assertNever(action);
      }
    };

    window.addEventListener('keydown', handleWindowKeyDown);
    return () => {
      window.removeEventListener('keydown', handleWindowKeyDown);
    };
  }, [handleNewStory, handleUpdateCatalogMeta]);

  const handleLaunchStory = async (
    entry: Readonly<PlayableStoryCardEntry>,
    openingId?: string,
  ): Promise<void> => {
    setLaunchingId(entry.layer.id);
    try {
      const resolvedOpening = openingId ?? entry.openings[0]?.id;
      const res = await rpc.call('sessions/createFromLayers', {
        entryLayerIds: [entry.layer.id],
        ...(resolvedOpening !== undefined && resolvedOpening.length > 0
          ? { openingId: resolvedOpening }
          : {}),
      });
      if (res.ok) {
        userChoseLauncherRef.current = false;
        pendingBranchContinuationRef.current = null;
        setActiveSessionId(res.value.sessionId);
        await refreshSessions();
      }
    } finally {
      setLaunchingId(null);
    }
  };

  const handleLaunchPureChat = async (): Promise<void> => {
    setLaunchingId('pure-chat');
    try {
      const res = await rpc.call('sessions/createFromLayers', {
        entryLayerIds: [],
      });
      if (res.ok) {
        userChoseLauncherRef.current = false;
        pendingBranchContinuationRef.current = null;
        setActiveSessionId(res.value.sessionId);
        await refreshSessions();
      }
    } finally {
      setLaunchingId(null);
    }
  };

  const modelToolbar = (
    <ChatModelToolbar
      catalog={modelCatalog}
      activeSelection={activeModelSelection}
      disabled={switchingModel}
      onSelectModel={handleSelectModel}
      onSelectEffort={handleSelectThinkingEffort}
      onOpenModelSettings={() => openSettings('models')}
      requestParams={{
        scope: activeSessionId !== undefined ? 'session' : 'global',
        globalDefaults: generationParams.globalDefaults,
        ...(generationParams.sessionOverrides !== undefined
          ? { sessionOverrides: generationParams.sessionOverrides }
          : {}),
        effective: generationParams.effective,
        saving: savingGenerationParams,
        errorMessage: generationParamsError,
        onSaveParams: handleSaveGenerationParams,
        ...(activeSessionId !== undefined
          ? { onPromoteToGlobal: handlePromoteGenerationParamsToGlobal }
          : {}),
      }}
    />
  );

  const sessionLoadingIndicator = (
    <div
      data-chat-session-loading="true"
      role="status"
      aria-live="polite"
      className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 py-12 text-center text-fg-secondary"
    >
      <Loader2 className="h-6 w-6 animate-spin text-accent-primary" aria-hidden="true" />
      <p className="text-sm text-fg-secondary">
        {formatFluentMessage(l10n, 'chat-page-session-loading')}
      </p>
    </div>
  );

  const showInitialBootLoading =
    !userChoseLauncherRef.current &&
    loadingSessions &&
    sessions.length === 0 &&
    activeSessionId === undefined &&
    playableStories.length === 0;

  const showSessionSnapshotLoading =
    activeSessionId !== undefined &&
    loadingSessionSnapshot &&
    timeline.turns.length === 0 &&
    effectiveSandboxUi === undefined;

  const storyLauncherContent = (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-surface-canvas">
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-3">
        <div className="flex items-center gap-2">
          <Button
            variant={showSessions ? 'secondary' : 'ghost'}
            size="icon"
            className="h-8 w-8"
            data-toggle-chat-sessions="true"
            aria-pressed={showSessions}
            aria-label={formatFluentAttribute(l10n, 'chat-page-toggle-sessions', 'aria-label')}
            title={formatFluentAttribute(l10n, 'chat-page-toggle-sessions', 'title')}
            onClick={() => setShowSessions((prev) => !prev)}
          >
            <PanelLeft className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>

        <div className="flex items-center gap-2">{modelToolbar}</div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {showInitialBootLoading ? (
          sessionLoadingIndicator
        ) : (
          <div
            data-theater-story-launcher="true"
            className="mx-auto w-full max-w-4xl space-y-6 p-6"
          >
            {/* Prominent New-User Onboarding Hero Card */}
            <section
              data-theater-create-card-hero="true"
              className="rounded-2xl border border-accent-primary/45 bg-surface-panel p-5 shadow-xs"
            >
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent-primary/15 text-accent-primary ring-1 ring-inset ring-accent-primary/25">
                  <Sparkles className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1 space-y-3">
                  <div className="space-y-1">
                    <h1 className="text-lg font-semibold tracking-tight text-fg-primary">
                      {formatFluentMessage(l10n, 'chat-theater-create-card-title')}
                    </h1>
                    <p className="text-sm leading-relaxed text-fg-secondary">
                      {formatFluentMessage(l10n, 'chat-theater-create-card-desc')}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <Button
                      type="button"
                      variant="default"
                      size="default"
                      data-theater-create-story-card="true"
                      onClick={() => {
                        if (openCanvasNewBlankCard !== undefined) {
                          openCanvasNewBlankCard();
                        } else {
                          setActivePanel('canvas');
                        }
                      }}
                    >
                      <Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>{formatFluentMessage(l10n, 'chat-theater-create-card-cta')}</span>
                    </Button>

                    <Button
                      type="button"
                      variant="secondary"
                      size="default"
                      data-theater-open-templates="true"
                      onClick={() => {
                        if (openCanvasTemplatePicker !== undefined) {
                          openCanvasTemplatePicker();
                        } else {
                          setActivePanel('canvas');
                        }
                      }}
                    >
                      <LayoutTemplate className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>{formatFluentMessage(l10n, 'chat-theater-open-templates-cta')}</span>
                    </Button>

                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      data-theater-goto-studio="true"
                      className="text-fg-secondary hover:text-fg-primary"
                      onClick={() => setActivePanel('canvas')}
                    >
                      <span>{formatFluentMessage(l10n, 'chat-theater-goto-studio')}</span>
                    </Button>
                  </div>
                </div>
              </div>
            </section>

            <section className="space-y-4">
              <h2 className="text-sm font-semibold tracking-tight text-fg-primary">
                {formatFluentMessage(l10n, 'chat-theater-playable-heading')}
              </h2>

              {/* Optional Single-Row #Tag Filter Pills */}
              {storyTags.length > 0 && (
                <div data-theater-tag-bar="true" className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    data-theater-tag="all"
                    aria-pressed={selectedTag === null}
                    onClick={() => setSelectedTag(null)}
                    className={cn(
                      'rounded-full border px-3 py-1 text-xs transition-colors cursor-pointer',
                      selectedTag === null
                        ? 'border-accent-primary bg-accent-primary/15 font-medium text-accent-primary'
                        : 'border-border-subtle bg-surface-panel text-fg-secondary hover:border-border-strong hover:text-fg-primary',
                    )}
                  >
                    {formatFluentMessage(l10n, 'chat-theater-tag-all')}
                  </button>
                  {storyTags.map((entry) => {
                    const active = selectedTag === entry.tag;
                    return (
                      <button
                        key={entry.tag}
                        type="button"
                        data-theater-tag={entry.tag}
                        aria-pressed={active}
                        onClick={() =>
                          setSelectedTag((prev) => (prev === entry.tag ? null : entry.tag))
                        }
                        className={cn(
                          'rounded-full border px-3 py-1 text-xs transition-colors cursor-pointer',
                          active
                            ? 'border-accent-primary bg-accent-primary/15 font-medium text-accent-primary'
                            : 'border-border-subtle bg-surface-panel text-fg-secondary hover:border-border-strong hover:text-fg-primary',
                        )}
                      >
                        {formatFluentMessage(l10n, 'chat-theater-tag-item', { tag: entry.tag })}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Pure Playable Story Cards + Pure Native Chat */}
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {visibleStories.map((entry) => {
                  const { layer, actors, openings, summaryProse, tags } = entry;
                  const currentOpeningId = selectedOpenings[layer.id] ?? openings[0]?.id ?? '';
                  const isLaunching = launchingId === layer.id;

                  return (
                    <Card
                      key={layer.id}
                      data-theater-story-card={layer.id}
                      className="flex flex-col justify-between transition-colors hover:border-border-strong"
                    >
                      <CardHeader className="pb-2">
                        <div className="flex items-center gap-3">
                          {actors.length > 0 && (
                            <div className="flex shrink-0 -space-x-2">
                              {actors.slice(0, 3).map((actor) => (
                                <CharacterAvatarBadge
                                  key={actor.id}
                                  character={actor}
                                  alt={formatFluentMessage(l10n, 'narrative-avatar-alt', {
                                    name: actor.name,
                                  })}
                                  size="md"
                                />
                              ))}
                            </div>
                          )}
                          <CardTitle className="line-clamp-2 text-base leading-snug">
                            {layer.title}
                          </CardTitle>
                        </div>
                      </CardHeader>

                      <CardContent className="space-y-3">
                        {summaryProse !== undefined && (
                          <p className="line-clamp-2 text-xs leading-relaxed text-fg-secondary">
                            {summaryProse}
                          </p>
                        )}

                        {tags.length > 0 && (
                          <p className="truncate text-[11px] text-fg-muted">
                            {tags
                              .map((tag) =>
                                formatFluentMessage(l10n, 'chat-theater-tag-item', { tag }),
                              )
                              .join(' · ')}
                          </p>
                        )}

                        {openings.length > 1 && (
                          <Select
                            value={currentOpeningId}
                            onValueChange={(val) =>
                              setSelectedOpenings((prev) => ({ ...prev, [layer.id]: val }))
                            }
                          >
                            <SelectTrigger
                              aria-label={formatFluentMessage(l10n, 'chat-theater-opening-aria')}
                              className="h-8 text-xs"
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {openings.map((opening) => (
                                <SelectItem key={opening.id} value={opening.id}>
                                  {opening.title}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        )}
                      </CardContent>

                      <CardFooter className="pt-2">
                        <Button
                          variant="default"
                          size="sm"
                          className="w-full"
                          data-theater-start-story={layer.id}
                          disabled={launchingId !== null}
                          onClick={() => {
                            void handleLaunchStory(entry, currentOpeningId || undefined);
                          }}
                        >
                          <Play className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>
                            {isLaunching
                              ? formatFluentMessage(l10n, 'chat-page-launching-scenario')
                              : formatFluentMessage(l10n, 'chat-theater-start-story')}
                          </span>
                        </Button>
                      </CardFooter>
                    </Card>
                  );
                })}

                {/* Pure Native Chat Card */}
                <Card
                  data-theater-pure-chat-card="true"
                  className="flex flex-col justify-between border-dashed transition-colors hover:border-border-strong"
                >
                  <CardHeader className="pb-2">
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface-elevated text-fg-secondary">
                        <MessageSquareText className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <CardTitle className="text-base leading-snug">
                        {formatFluentMessage(l10n, 'chat-theater-pure-chat-title')}
                      </CardTitle>
                    </div>
                  </CardHeader>

                  <CardContent>
                    <p className="line-clamp-2 text-xs leading-relaxed text-fg-secondary">
                      {formatFluentMessage(l10n, 'chat-theater-pure-chat-desc')}
                    </p>
                  </CardContent>

                  <CardFooter className="pt-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      className="w-full"
                      data-theater-start-pure-chat="true"
                      disabled={launchingId !== null}
                      onClick={() => {
                        void handleLaunchPureChat();
                      }}
                    >
                      <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {launchingId === 'pure-chat'
                          ? formatFluentMessage(l10n, 'chat-page-launching-scenario')
                          : formatFluentMessage(l10n, 'chat-theater-start-pure-chat')}
                      </span>
                    </Button>
                  </CardFooter>
                </Card>
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );

  const stageContent = (
    <div className="flex min-h-0 flex-1 overflow-hidden">
      <StoryStageWidget
        data={storyData}
        actions={storyActions}
        onImmersiveChange={handleImmersiveChange}
        onOpenDebug={() => setShowDebugObservability(true)}
        {...(timeline.activeToolNames !== undefined
          ? { activeToolCount: timeline.activeToolNames.length }
          : {})}
        parts={{
          conversationStream: showSessionSnapshotLoading ? (
            sessionLoadingIndicator
          ) : (
            <ChatConversationStream
              {...(activeSessionId !== undefined ? { sessionId: activeSessionId } : {})}
              timeline={timeline}
              branchStore={branchStore}
              isStreaming={isStreaming}
              {...(storyActions.regenerateStoryImage !== undefined
                ? { onRegenerateImage: storyActions.regenerateStoryImage }
                : {})}
            />
          ),
          composer: (
            <ChatComposerWidget
              {...(activeSessionId !== undefined ? { sessionId: activeSessionId } : {})}
              controller={sendController}
              mode={timeline.mode}
              characters={timeline.characters}
              running={isStreaming}
            />
          ),
        }}
        leadingControls={
          <Button
            variant={showSessions ? 'secondary' : 'ghost'}
            size="icon"
            className="h-8 w-8 shrink-0"
            data-toggle-chat-sessions="true"
            aria-pressed={showSessions}
            aria-label={formatFluentAttribute(l10n, 'chat-page-toggle-sessions', 'aria-label')}
            title={formatFluentAttribute(l10n, 'chat-page-toggle-sessions', 'title')}
            onClick={() => setShowSessions((prev) => !prev)}
          >
            <PanelLeft className="h-4 w-4" aria-hidden="true" />
          </Button>
        }
        promptSyncControls={
          <PromptSyncButton
            status={scenarioSyncStatus}
            syncing={syncingPrompt}
            justSynced={justSyncedPrompt}
            disabled={false}
            isStreaming={isStreaming}
            onSync={() => {
              void handleSyncScenarioPrompt();
            }}
          />
        }
        immersivePromptSyncControls={
          <PromptSyncButton
            status={scenarioSyncStatus}
            syncing={syncingPrompt}
            justSynced={justSyncedPrompt}
            disabled={false}
            isStreaming={isStreaming}
            immersive={true}
            onSync={() => {
              void handleSyncScenarioPrompt();
            }}
          />
        }
        modelControls={modelToolbar}
        shellControls={
          <Button
            variant={showDebugObservability ? 'secondary' : 'ghost'}
            size="icon"
            className="h-8 w-8 shrink-0"
            data-toggle-debug-observability="true"
            aria-pressed={showDebugObservability}
            aria-label={formatFluentAttribute(
              l10n,
              'chat-page-toggle-debug-observability',
              'aria-label',
            )}
            title={formatFluentAttribute(l10n, 'chat-page-toggle-debug-observability', 'title')}
            onClick={() => setShowDebugObservability((prev) => !prev)}
          >
            <Bug className="h-4 w-4" aria-hidden="true" />
          </Button>
        }
      />

      {!isImmersiveStage && showDebugObservability && (
        <DebugObservabilityPanel
          {...(activeSessionId !== undefined ? { sessionId: activeSessionId } : {})}
          mode={timeline.mode}
          dramaXmlEnabled={timeline.dramaXmlEnabled}
          activeModelLabel={activeModelLabel}
          {...(timeline.activeToolNames !== undefined
            ? { activeToolNames: timeline.activeToolNames }
            : {})}
          {...(timeline.layerOrder !== undefined ? { layerOrder: timeline.layerOrder } : {})}
          refreshKey={diagnosticsRefreshKey}
          onClose={() => setShowDebugObservability(false)}
        />
      )}
    </div>
  );

  return (
    <div className="flex h-full min-h-0 w-full overflow-hidden bg-surface-canvas text-fg-primary">
      {!isImmersiveStage && showSessions && (
        <ChatSessionsSidebar
          sessions={sessions}
          catalogMetaById={catalogMetaById}
          layerTitleById={layerTitleById}
          {...(activeSessionId !== undefined ? { activeSessionId } : {})}
          loadingSessions={loadingSessions}
          focusSearchNonce={focusSearchNonce}
          {...(renameRequest !== undefined ? { renameRequest } : {})}
          onSelectSession={(sessionId) => {
            userChoseLauncherRef.current = false;
            pendingBranchContinuationRef.current = null;
            setActiveSessionId(sessionId);
          }}
          onNewStory={handleNewStory}
          onRefresh={() => {
            void refreshSessions();
            void refreshAuxiliaryCatalogs();
          }}
          onUpdateCatalogMeta={handleUpdateCatalogMeta}
          onRenameSession={handleRenameSession}
          onDeleteSessions={handleDeleteSessions}
        />
      )}

      {activeSessionId !== undefined ? (
        <SessionProvider
          {...(activeSessionScopeTarget !== undefined ? { session: activeSessionScopeTarget } : {})}
        >
          {stageContent}
        </SessionProvider>
      ) : (
        storyLauncherContent
      )}
    </div>
  );
}
