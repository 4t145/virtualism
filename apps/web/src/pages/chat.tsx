import type { SessionSummary } from '@deepseek-ai/dsh-api-remotes/client';
import { useLocalization } from '@fluent/react';
import {
  type A2UISurfaceSnapshot,
  a2uiSurfaceSnapshotSchema,
  BUILTIN_CAPABILITY_IDS,
  isPlainObject,
  isPlayableLayer,
  type LocalActionPayload,
  PLUGIN_RECORD_TYPES,
  type PromptLayerDef,
  readOpeningsCapability,
  type ScenarioLockPayload,
  type SessionId,
  type TurnEffectsPayload,
} from '@virtualism/shared';
import {
  Bug,
  CircleSlash,
  Cpu,
  Folder,
  PanelLeft,
  Play,
  Plus,
  RefreshCw,
  Swords,
  Users,
} from 'lucide-react';
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { z } from 'zod';
import { createTurnStreamStore } from '../entities/narrative-turn.ts';
import { createWorldStateDiffStore } from '../entities/world-state.ts';
import {
  createBranchNavigationStore,
  createBranchRpcAdapter,
} from '../features/branch-navigation.ts';
import { createSendTurnController } from '../features/send-turn.ts';
import { formatFluentAttribute, formatFluentMessage } from '../shared/i18n.ts';
import type {
  StoryActionOutcome,
  StoryLocalActionInput,
  StoryRenderActions,
  StoryRenderData,
  StorySendTurnOptions,
} from '../shared/story-ui.ts';
import { Badge, Button, cn, useTavernShell } from '../shared/ui.ts';
import { DebugObservabilityPanel } from '../widgets/cache-diagnostics.tsx';
import { ChatComposerWidget } from '../widgets/chat-composer.tsx';
import { ChatConversationStream } from '../widgets/chat-thread.tsx';
import { StoryStageWidget } from '../widgets/story-stage.tsx';

const MAX_QUICK_START_LAYERS = 4;

interface QuickStartLayerEntry {
  readonly layer: PromptLayerDef;
  readonly hasMechanicsCapability: boolean;
  readonly hasMultiActorCapability: boolean;
}

function layerHasCapability(
  layer: PromptLayerDef,
  capabilityId: string,
  layerById: ReadonlyMap<string, PromptLayerDef>,
  visited: Set<string> = new Set(),
): boolean {
  if (visited.has(layer.id)) {
    return false;
  }
  visited.add(layer.id);
  const capVal = layer.capabilities?.[capabilityId];
  if (capVal !== undefined && capVal !== false && capVal !== null) {
    return true;
  }
  for (const incId of layer.includes ?? []) {
    const child = layerById.get(incId);
    if (child !== undefined && layerHasCapability(child, capabilityId, layerById, visited)) {
      return true;
    }
  }
  return false;
}

function selectQuickStartLayers(
  availableLayers: readonly PromptLayerDef[],
): readonly QuickStartLayerEntry[] {
  const layerById = new Map<string, PromptLayerDef>();
  const includedIds = new Set<string>();
  for (const layer of availableLayers) {
    layerById.set(layer.id, layer);
    for (const incId of layer.includes ?? []) {
      includedIds.add(incId);
    }
  }

  const launchable = availableLayers.filter(
    (layer) => layer.kind === 'vrecipe' || (layer.kind === undefined && isPlayableLayer(layer)),
  );

  const primary: PromptLayerDef[] = [];
  const secondary: PromptLayerDef[] = [];
  for (const layer of launchable) {
    const hasOpenings = readOpeningsCapability(layer.capabilities).length > 0;
    if (hasOpenings || !includedIds.has(layer.id)) {
      primary.push(layer);
    } else {
      secondary.push(layer);
    }
  }

  return [...primary, ...secondary].slice(0, MAX_QUICK_START_LAYERS).map((layer) => ({
    layer,
    hasMechanicsCapability:
      layerHasCapability(layer, BUILTIN_CAPABILITY_IDS.mechanics, layerById) ||
      (layer.scripts !== undefined && Object.keys(layer.scripts).length > 0),
    hasMultiActorCapability: layerHasCapability(
      layer,
      BUILTIN_CAPABILITY_IDS.multiActor,
      layerById,
    ),
  }));
}

function renderQuickStartIcon(entry: QuickStartLayerEntry): ReactNode {
  if (entry.hasMechanicsCapability) {
    return <Swords className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
  }
  if (entry.hasMultiActorCapability) {
    return <Users className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
  }
  return <Play className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />;
}

const a2uiSurfacesMapSchema = z.record(z.string(), a2uiSurfaceSnapshotSchema);

interface ChatModelCatalogSnapshot {
  readonly defaultProvider: string;
  readonly defaultModel: string;
  readonly groups: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly models: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  }>;
}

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
    openSettings,
    SessionProvider,
  } = useTavernShell();

  const [sessions, setSessions] = useState<readonly SessionSummary[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [launchingId, setLaunchingId] = useState<string | null>(null);
  const [quickStartLayers, setQuickStartLayers] = useState<readonly QuickStartLayerEntry[]>([]);
  const [modelCatalog, setModelCatalog] = useState<ChatModelCatalogSnapshot | null>(null);
  const [showSessions, setShowSessions] = useState(true);
  const [showDebugObservability, setShowDebugObservability] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [a2uiSurfaces, setA2UISurfaces] = useState<Readonly<Record<string, A2UISurfaceSnapshot>>>(
    {},
  );

  const activeSessionIdRef = useRef(activeSessionId);
  activeSessionIdRef.current = activeSessionId;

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
        onSwitchSession: (nextSessionId) => {
          setActiveSessionId(nextSessionId);
        },
      }),
    [rpc, setActiveSessionId],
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

  const completedTurnCount = useMemo(
    () => timeline.turns.filter((turn) => turn.turn > 0 && turn.status === 'completed').length,
    [timeline.turns],
  );

  const refreshSessions = useCallback(
    async (signal?: AbortSignal): Promise<void> => {
      setLoadingSessions(true);
      try {
        const res = await remote.session.list({}, signal);
        if (res.ok) {
          setSessions(res.value.items);
          if (activeSessionIdRef.current === undefined && res.value.items[0] !== undefined) {
            setActiveSessionId(res.value.items[0].sessionId);
          }
        }
      } finally {
        setLoadingSessions(false);
      }
    },
    [remote, setActiveSessionId],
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
        setModelCatalog({
          defaultProvider: modelsRes.value.default.provider,
          defaultModel: modelsRes.value.default.model,
          groups: modelsRes.value.groups.map((g) => ({
            id: g.id,
            name: g.name,
            models: g.models.map((m) => ({ id: m.id, name: m.name })),
          })),
        });
      }

      const availableLayers =
        layersRes.ok && layersRes.value.layers.length > 0
          ? layersRes.value.layers
          : assetsRes.ok
            ? assetsRes.value.layers
            : [];

      setQuickStartLayers(selectQuickStartLayers(availableLayers));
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

  const storyData = useMemo<StoryRenderData>(
    () => ({
      ...(activeSessionId !== undefined ? { sessionId: activeSessionId } : {}),
      mode: timeline.mode,
      ...(timeline.worldTitle !== undefined ? { worldTitle: timeline.worldTitle } : {}),
      ...(timeline.scenarioId !== undefined ? { scenarioId: timeline.scenarioId } : {}),
      ...(timeline.layerOrder !== undefined ? { layerOrder: timeline.layerOrder } : {}),
      hasStateTracking: timeline.hasStateTracking ?? Object.keys(worldState.publicState).length > 0,
      conversation: {
        turns: timeline.turns,
        isStreaming,
        streamError,
        dramaXmlEnabled: timeline.dramaXmlEnabled,
      },
      characters: timeline.characters,
      worldState,
      hudSurfaces,
      a2uiSurfaces,
      ...(timeline.sandboxUi !== undefined ? { sandboxUi: timeline.sandboxUi } : {}),
    }),
    [
      activeSessionId,
      timeline.mode,
      timeline.worldTitle,
      timeline.scenarioId,
      timeline.layerOrder,
      timeline.hasStateTracking,
      timeline.turns,
      timeline.dramaXmlEnabled,
      timeline.characters,
      timeline.sandboxUi,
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
    }),
    [
      activeSessionId,
      a2uiSurfaces,
      branchStore,
      liveSession,
      rpc,
      sendController,
      sendStoryTurn,
      worldStateStore,
    ],
  );

  // Follow the active session stream (durable events + live assistant chunks).
  useEffect(() => {
    turnStore.reset();
    worldStateStore.reset();
    branchStore.reset();
    setA2UISurfaces({});
    setIsStreaming(false);
    setStreamError(null);

    if (activeSessionId === undefined) {
      liveSession.reset();
      return;
    }

    const abortController = new AbortController();
    const attemptTurnStep = new Map<string, { readonly turn: number; readonly step: number }>();

    const foldWorldStateEvent = (
      event: { readonly type: string; readonly data: unknown },
      commitSurfaces: (next: Readonly<Record<string, A2UISurfaceSnapshot>>) => void,
    ): void => {
      if (event.type === PLUGIN_RECORD_TYPES.scenarioLock && isScenarioLockData(event.data)) {
        worldStateStore.initialize(event.data.initialWorldState, event.data.mergedStateContract);
        commitSurfaces({});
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
            const durableEvents = frame.records.map((rec) => rec.event);
            turnStore.reset();
            worldStateStore.reset();
            turnStore.applyEvents(durableEvents);
            let snapshotSurfaces: Readonly<Record<string, A2UISurfaceSnapshot>> = {};
            for (const ev of durableEvents) {
              foldWorldStateEvent(ev, (next) => {
                snapshotSurfaces = next;
              });
            }
            setA2UISurfaces(snapshotSurfaces);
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
            }
          } else if (frame.type === 'event') {
            turnStore.applyEvent(frame.event);
            foldWorldStateEvent(frame.event, (next) => {
              setA2UISurfaces(next);
            });
            if (frame.event.type === 'turn/start') {
              setIsStreaming(true);
            } else if (frame.event.type === 'turn/end') {
              setIsStreaming(false);
            }
          } else if (frame.type === 'assistant-stream') {
            const inner = frame.frame;
            if (inner.type === 'start') {
              attemptTurnStep.set(inner.attemptId, { turn: inner.turn, step: inner.step });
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
      }
    };

    void runFollow();
    return () => {
      abortController.abort();
    };
  }, [activeSessionId, remote, turnStore, worldStateStore, branchStore, liveSession]);

  const hasRoutableModels = useMemo(() => {
    if (modelCatalog === null) {
      return false;
    }
    return modelCatalog.groups.some((group) => group.models.length > 0);
  }, [modelCatalog]);

  const activeModelLabel = useMemo(() => {
    if (modelCatalog === null) {
      return null;
    }
    const findLabel = (providerId: string, modelId: string): string | undefined => {
      const group = modelCatalog.groups.find((g) => g.id === providerId);
      const model = group?.models.find((m) => m.id === modelId);
      return model?.name;
    };
    if (timeline.selectedModel !== undefined) {
      const matched = findLabel(timeline.selectedModel.provider, timeline.selectedModel.model);
      if (matched !== undefined) {
        return matched;
      }
    }
    const defaultMatched = findLabel(modelCatalog.defaultProvider, modelCatalog.defaultModel);
    if (defaultMatched !== undefined) {
      return defaultMatched;
    }
    return modelCatalog.groups[0]?.models[0]?.name ?? null;
  }, [timeline.selectedModel, modelCatalog]);

  const handleQuickStartLayer = async (layer: PromptLayerDef): Promise<void> => {
    setLaunchingId(layer.id);
    try {
      const openingId = readOpeningsCapability(layer.capabilities)[0]?.id;
      const res = await rpc.call('sessions/createFromLayers', {
        entryLayerIds: [layer.id],
        ...(openingId !== undefined ? { openingId } : {}),
      });
      if (res.ok) {
        setActiveSessionId(res.value.sessionId);
        await refreshSessions();
      }
    } finally {
      setLaunchingId(null);
    }
  };

  const handleQuickStartIdentity = async (): Promise<void> => {
    setLaunchingId('identity');
    try {
      const res = await rpc.call('sessions/createFromLayers', {
        entryLayerIds: [],
      });
      if (res.ok) {
        setActiveSessionId(res.value.sessionId);
        await refreshSessions();
      }
    } finally {
      setLaunchingId(null);
    }
  };

  const stageContent = (
    <div className="flex min-h-0 flex-1 overflow-hidden">
      <StoryStageWidget
        data={storyData}
        actions={storyActions}
        {...(timeline.activeToolNames !== undefined
          ? { activeToolCount: timeline.activeToolNames.length }
          : {})}
        parts={{
          conversationStream: (
            <ChatConversationStream
              {...(activeSessionId !== undefined ? { sessionId: activeSessionId } : {})}
              timeline={timeline}
              branchStore={branchStore}
              isStreaming={isStreaming}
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
        shellControls={
          <div className="flex items-center gap-1.5">
            {hasRoutableModels && activeModelLabel !== null && (
              <Badge
                variant="muted"
                className="hidden max-w-44 truncate font-normal text-fg-muted sm:inline-flex"
              >
                {activeModelLabel}
              </Badge>
            )}
            {modelCatalog !== null && !hasRoutableModels && (
              <Button variant="outline" size="sm" onClick={() => openSettings('models')}>
                <Cpu className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'chat-page-configure-models')}</span>
              </Button>
            )}

            <Button
              variant={showSessions ? 'secondary' : 'ghost'}
              size="icon"
              aria-pressed={showSessions}
              aria-label={formatFluentAttribute(l10n, 'chat-page-toggle-sessions', 'aria-label')}
              title={formatFluentAttribute(l10n, 'chat-page-toggle-sessions', 'title')}
              onClick={() => setShowSessions((prev) => !prev)}
            >
              <PanelLeft className="h-4 w-4" aria-hidden="true" />
            </Button>
            <Button
              variant={showDebugObservability ? 'secondary' : 'ghost'}
              size="icon"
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
          </div>
        }
      />

      {showDebugObservability && (
        <DebugObservabilityPanel
          {...(activeSessionId !== undefined ? { sessionId: activeSessionId } : {})}
          mode={timeline.mode}
          dramaXmlEnabled={timeline.dramaXmlEnabled}
          activeModelLabel={activeModelLabel}
          {...(timeline.activeToolNames !== undefined
            ? { activeToolNames: timeline.activeToolNames }
            : {})}
          {...(timeline.layerOrder !== undefined ? { layerOrder: timeline.layerOrder } : {})}
          refreshKey={completedTurnCount}
          onClose={() => setShowDebugObservability(false)}
        />
      )}
    </div>
  );

  return (
    <div className="flex h-full min-h-0 w-full overflow-hidden bg-surface-canvas text-fg-primary">
      {showSessions && (
        <aside className="flex h-full w-64 shrink-0 flex-col border-r border-border-subtle bg-surface-panel">
          <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-3">
            <h2 className="text-sm font-semibold text-fg-primary">
              {formatFluentMessage(l10n, 'chat-page-sessions-title')}
            </h2>
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="icon"
                disabled={loadingSessions}
                aria-label={formatFluentMessage(l10n, 'common-action-refresh')}
                onClick={() => {
                  void refreshSessions();
                  void refreshAuxiliaryCatalogs();
                }}
              >
                <RefreshCw
                  className={cn('h-3.5 w-3.5', loadingSessions && 'animate-spin')}
                  aria-hidden="true"
                />
              </Button>
              <Button
                variant="secondary"
                size="icon"
                aria-label={formatFluentMessage(l10n, 'chat-page-new-from-library')}
                onClick={() => setActivePanel('library')}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {sessions.length === 0 ? (
              <div className="space-y-2.5 rounded-lg border border-border-subtle bg-surface-canvas p-4 text-center">
                <p className="text-xs text-fg-muted">
                  {formatFluentMessage(l10n, 'chat-page-sessions-empty')}
                </p>
                {quickStartLayers.map((entry, idx) => (
                  <div
                    key={entry.layer.id}
                    data-quick-start-layer={entry.layer.id}
                    className="space-y-1 text-left"
                  >
                    <Button
                      variant={idx === 0 ? 'default' : 'secondary'}
                      size="sm"
                      className="w-full justify-start"
                      disabled={launchingId !== null}
                      onClick={() => {
                        void handleQuickStartLayer(entry.layer);
                      }}
                    >
                      {renderQuickStartIcon(entry)}
                      <span className="truncate">
                        {launchingId === entry.layer.id
                          ? formatFluentMessage(l10n, 'chat-page-launching-scenario')
                          : formatFluentMessage(l10n, 'chat-page-launch-recipe', {
                              title: entry.layer.title,
                            })}
                      </span>
                    </Button>
                    {(entry.layer.folder !== undefined ||
                      (entry.layer.tags !== undefined && entry.layer.tags.length > 0)) && (
                      <div className="flex flex-wrap items-center gap-1 px-1 text-[10px] text-fg-muted">
                        {entry.layer.folder !== undefined && (
                          <span className="inline-flex items-center gap-0.5 font-mono">
                            <Folder
                              className="h-2.5 w-2.5 text-accent-primary"
                              aria-hidden="true"
                            />
                            <span>{entry.layer.folder}</span>
                          </span>
                        )}
                        {entry.layer.tags?.slice(0, 3).map((tag) => (
                          <span key={tag}>
                            {formatFluentMessage(l10n, 'chat-page-quick-start-tag', { tag })}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
                <Button
                  variant="secondary"
                  size="sm"
                  className="w-full"
                  disabled={launchingId !== null}
                  onClick={() => {
                    void handleQuickStartIdentity();
                  }}
                >
                  <CircleSlash className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">
                    {launchingId === 'identity'
                      ? formatFluentMessage(l10n, 'chat-page-launching-scenario')
                      : formatFluentMessage(l10n, 'chat-page-launch-identity')}
                  </span>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="w-full"
                  onClick={() => setActivePanel('library')}
                >
                  {formatFluentMessage(l10n, 'chat-page-new-from-library')}
                </Button>
              </div>
            ) : (
              <ul className="space-y-1">
                {sessions.map((item) => {
                  const selected = item.sessionId === activeSessionId;
                  const rawTitle = item.projections?.values?.['title'];
                  const title =
                    typeof rawTitle === 'string' && rawTitle.trim().length > 0
                      ? rawTitle
                      : formatFluentMessage(l10n, 'chat-page-session-untitled');
                  return (
                    <li key={item.sessionId}>
                      <button
                        type="button"
                        onClick={() => setActiveSessionId(item.sessionId)}
                        className={cn(
                          'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors cursor-pointer',
                          selected
                            ? 'bg-accent-primary/15 font-medium text-accent-primary'
                            : 'text-fg-secondary hover:bg-surface-elevated hover:text-fg-primary',
                        )}
                      >
                        <span className="truncate">{title}</span>
                        {item.running && (
                          <Badge variant="accent">
                            {formatFluentMessage(l10n, 'chat-page-session-running')}
                          </Badge>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </aside>
      )}

      {activeSessionId !== undefined ? (
        <SessionProvider
          {...(activeSessionScopeTarget !== undefined ? { session: activeSessionScopeTarget } : {})}
        >
          {stageContent}
        </SessionProvider>
      ) : (
        stageContent
      )}
    </div>
  );
}
