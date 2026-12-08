import { useLocalization } from '@fluent/react';
import {
  type AssetCatalogSnapshot,
  assertNever,
  BUILTIN_CAPABILITY_IDS,
  characterToLayer,
  type FoldedLayerComposition,
  foldLayerStack,
  type LayerArchetype,
  type LayerId,
  linearizeLayerIncludes,
  type OverlayId,
  overlayToLayer,
  type PromptLayerDef,
  type ScenarioDef,
  scenarioToLayer,
  worldToLayer,
} from '@virtualism/shared';
import {
  BookOpen,
  Download,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  MessageCircle,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CharacterAvatarBadge } from '../entities/character-card.ts';
import {
  BundleDropzone,
  CodeTrustDialog,
  createBundleImportApi,
  createBundleImportFlowStore,
} from '../features/bundle-import.ts';
import { formatFluentMessage } from '../shared/i18n.ts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  useTavernShell,
} from '../shared/ui.ts';

function triggerBase64Download(fileName: string, mimeType: string, bytesBase64: string): void {
  if (typeof document === 'undefined' || typeof atob !== 'function') {
    return;
  }
  const binary = atob(bytesBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

const EMPTY_CATALOG: AssetCatalogSnapshot = {
  worlds: [],
  characters: [],
  scenarios: [],
  overlays: [],
  pendingCodeTrust: [],
};

type LayerFilterKey = 'all' | 'persona' | 'story' | 'lore-rules' | 'tweak';

function matchesLayerFilter(layer: Readonly<PromptLayerDef>, filter: LayerFilterKey): boolean {
  if (filter === 'all') {
    return true;
  }
  if (filter === 'persona') {
    return layer.archetype === 'persona';
  }
  if (filter === 'story') {
    return layer.archetype === 'story';
  }
  if (filter === 'lore-rules') {
    return (
      layer.archetype === 'lore' || layer.archetype === 'rules' || layer.archetype === 'preset'
    );
  }
  return layer.archetype === 'tweak';
}

function archetypeMessageId(archetype: LayerArchetype): string {
  switch (archetype) {
    case 'persona':
      return 'library-archetype-persona';
    case 'lore':
      return 'library-archetype-lore';
    case 'rules':
      return 'library-archetype-rules';
    case 'preset':
      return 'library-archetype-preset';
    case 'story':
      return 'library-archetype-story';
    case 'tweak':
      return 'library-archetype-tweak';
    default:
      return assertNever(archetype);
  }
}

function liftLegacyAssetsToLayers(
  catalog: Readonly<AssetCatalogSnapshot>,
): readonly PromptLayerDef[] {
  const byId = new Map<LayerId, PromptLayerDef>();
  const add = (layer: PromptLayerDef): void => {
    if (!byId.has(layer.id)) {
      byId.set(layer.id, layer);
    }
  };
  for (const world of catalog.worlds) {
    add(worldToLayer(world));
  }
  for (const char of catalog.characters) {
    add(characterToLayer(char));
  }
  for (const scenario of catalog.scenarios) {
    add(scenarioToLayer(scenario));
  }
  for (const overlay of catalog.overlays) {
    add(overlayToLayer(overlay));
  }
  return [...byId.values()];
}

function previewLayerFold(
  layer: Readonly<PromptLayerDef>,
  byId: ReadonlyMap<LayerId, PromptLayerDef>,
): FoldedLayerComposition {
  try {
    const ordered = linearizeLayerIncludes([layer.id], (id) => byId.get(id));
    return foldLayerStack(ordered);
  } catch {
    return foldLayerStack([layer]);
  }
}

export function LibraryPage() {
  const { l10n } = useLocalization();
  const { rpc, setActiveSessionId, setActivePanel } = useTavernShell();

  const [catalog, setCatalog] = useState<AssetCatalogSnapshot>(EMPTY_CATALOG);
  const [layers, setLayers] = useState<readonly PromptLayerDef[]>([]);
  const [layerFilter, setLayerFilter] = useState<LayerFilterKey>('all');
  const [stackedExtraLayerIds, setStackedExtraLayerIds] = useState<readonly LayerId[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [selectedOpenings, setSelectedOpenings] = useState<Readonly<Record<string, string>>>({});
  const [selectedOverlayIds, setSelectedOverlayIds] = useState<readonly OverlayId[]>([]);

  const loadCatalog = useCallback(
    async (signal?: AbortSignal): Promise<void> => {
      setLoading(true);
      setErrorMessage(null);
      try {
        const [layersRes, assetsRes] = await Promise.all([
          rpc.call('layers/list', {}, signal),
          rpc.call('assets/list', {}, signal),
        ]);

        if (assetsRes.ok) {
          setCatalog(assetsRes.value);
        } else if (!layersRes.ok) {
          setErrorMessage(assetsRes.error.message);
        }

        if (layersRes.ok && layersRes.value.layers.length > 0) {
          setLayers(layersRes.value.layers);
        } else if (assetsRes.ok) {
          if (assetsRes.value.layers !== undefined && assetsRes.value.layers.length > 0) {
            setLayers(assetsRes.value.layers);
          } else {
            setLayers(liftLegacyAssetsToLayers(assetsRes.value));
          }
        }
      } finally {
        setLoading(false);
      }
    },
    [rpc],
  );

  const importStore = useMemo(
    () =>
      createBundleImportFlowStore({
        api: createBundleImportApi(rpc),
        onImported: () => {
          void loadCatalog();
        },
      }),
    [rpc, loadCatalog],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadCatalog(controller.signal);
    return () => {
      controller.abort();
    };
  }, [loadCatalog]);

  const layerById = useMemo(() => {
    const map = new Map<LayerId, PromptLayerDef>();
    for (const layer of layers) {
      map.set(layer.id, layer);
    }
    return map;
  }, [layers]);

  const filteredLayers = useMemo(
    () => layers.filter((layer) => matchesLayerFilter(layer, layerFilter)),
    [layers, layerFilter],
  );

  const handleStartFromLayer = async (
    layer: PromptLayerDef,
    folded: FoldedLayerComposition,
  ): Promise<void> => {
    setBusyId(layer.id);
    setErrorMessage(null);
    try {
      const entryLayerIds: LayerId[] = [
        layer.id,
        ...stackedExtraLayerIds.filter((id) => id !== layer.id),
      ];
      const openingId = selectedOpenings[layer.id] ?? folded.openings[0]?.id;
      const res = await rpc.call('sessions/createFromLayers', {
        entryLayerIds,
        ...(openingId !== undefined ? { openingId } : {}),
      });
      if (res.ok) {
        setActiveSessionId(res.value.sessionId);
        setActivePanel('chat');
      } else {
        setErrorMessage(res.error.message);
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteLayer = async (layerId: LayerId): Promise<void> => {
    setBusyId(`del:${layerId}`);
    setErrorMessage(null);
    try {
      const res = await rpc.call('layers/delete', { layerId });
      if (res.ok) {
        setStackedExtraLayerIds((prev) => prev.filter((id) => id !== layerId));
        await loadCatalog();
      } else {
        setErrorMessage(res.error.message);
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleStartSession = async (scenario: ScenarioDef): Promise<void> => {
    setBusyId(scenario.id);
    setErrorMessage(null);
    try {
      const openingId = selectedOpenings[scenario.id] ?? scenario.openings[0]?.id;
      const res = await rpc.call('sessions/createFromScenario', {
        scenarioId: scenario.id,
        ...(openingId !== undefined ? { openingId } : {}),
        ...(selectedOverlayIds.length > 0 ? { overlayIds: [...selectedOverlayIds] } : {}),
      });
      if (res.ok) {
        setActiveSessionId(res.value.sessionId);
        setActivePanel('chat');
      } else {
        setErrorMessage(res.error.message);
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleExport = async (
    targetKind: 'layer' | 'world' | 'character' | 'scenario',
    targetId: string,
    format: 'vtavern' | 'polyglot-poster',
  ): Promise<void> => {
    setBusyId(`${targetId}:${format}`);
    setErrorMessage(null);
    try {
      const res = await rpc.call('assets/exportBundle', { format, targetKind, targetId });
      if (res.ok) {
        triggerBase64Download(res.value.fileName, res.value.mimeType, res.value.bytesBase64);
      } else {
        setErrorMessage(res.error.message);
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteOverlay = async (overlayId: OverlayId): Promise<void> => {
    setBusyId(overlayId);
    setErrorMessage(null);
    try {
      const res = await rpc.call('overlays/delete', { overlayId });
      if (res.ok) {
        setSelectedOverlayIds((prev) => prev.filter((id) => id !== overlayId));
        await loadCatalog();
      } else {
        setErrorMessage(res.error.message);
      }
    } finally {
      setBusyId(null);
    }
  };

  const filterOptions: readonly { readonly key: LayerFilterKey; readonly labelId: string }[] = [
    { key: 'all', labelId: 'library-filter-all' },
    { key: 'persona', labelId: 'library-filter-persona' },
    { key: 'story', labelId: 'library-filter-story' },
    { key: 'lore-rules', labelId: 'library-filter-lore-rules' },
    { key: 'tweak', labelId: 'library-filter-tweak' },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-surface-canvas p-6 text-fg-primary">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-border-subtle pb-4">
          <div className="space-y-1">
            <h1 className="text-xl font-semibold tracking-tight text-fg-primary">
              {formatFluentMessage(l10n, 'library-title')}
            </h1>
            <p className="text-sm text-fg-secondary">
              {formatFluentMessage(l10n, 'library-subtitle')}
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            disabled={loading}
            onClick={() => {
              void loadCatalog();
            }}
          >
            <RefreshCw
              className={loading ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'}
              aria-hidden="true"
            />
            <span>{formatFluentMessage(l10n, 'common-action-refresh')}</span>
          </Button>
        </header>

        {errorMessage !== null && (
          <Badge variant="danger">
            {formatFluentMessage(l10n, 'library-error-banner', { message: errorMessage })}
          </Badge>
        )}

        <BundleDropzone store={importStore} />
        <CodeTrustDialog store={importStore} />

        {catalog.pendingCodeTrust.length > 0 && (
          <Card className="border-status-warning/50">
            <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="flex items-center gap-2 text-sm text-status-warning">
                <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {formatFluentMessage(l10n, 'library-pending-trust-banner', {
                    count: catalog.pendingCodeTrust.length,
                  })}
                </span>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const first = catalog.pendingCodeTrust[0];
                  if (first !== undefined) {
                    importStore.presentPendingTrust(first);
                  }
                }}
              >
                {formatFluentMessage(l10n, 'library-pending-trust-review')}
              </Button>
            </CardContent>
          </Card>
        )}

        <Tabs defaultValue="layers">
          <TabsList className="flex-wrap">
            <TabsTrigger value="layers">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {formatFluentMessage(l10n, 'library-tab-layers', {
                  count: layers.length,
                })}
              </span>
            </TabsTrigger>
            <TabsTrigger value="scenarios">
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {formatFluentMessage(l10n, 'library-tab-scenarios', {
                  count: catalog.scenarios.length,
                })}
              </span>
            </TabsTrigger>
            <TabsTrigger value="characters">
              <Users className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {formatFluentMessage(l10n, 'library-tab-characters', {
                  count: catalog.characters.length,
                })}
              </span>
            </TabsTrigger>
            <TabsTrigger value="worlds">
              <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {formatFluentMessage(l10n, 'library-tab-worlds', {
                  count: catalog.worlds.length,
                })}
              </span>
            </TabsTrigger>
            <TabsTrigger value="overlays">
              <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {formatFluentMessage(l10n, 'library-tab-overlays', {
                  count: catalog.overlays.length,
                })}
              </span>
            </TabsTrigger>
          </TabsList>

          <TabsContent value="layers" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {filterOptions.map((opt) => {
                  const count = layers.filter((layer) => matchesLayerFilter(layer, opt.key)).length;
                  const active = layerFilter === opt.key;
                  return (
                    <Button
                      key={opt.key}
                      variant={active ? 'default' : 'secondary'}
                      size="sm"
                      aria-pressed={active}
                      onClick={() => setLayerFilter(opt.key)}
                    >
                      <span>{formatFluentMessage(l10n, opt.labelId, { count })}</span>
                    </Button>
                  );
                })}
              </div>

              <Button variant="outline" size="sm" onClick={() => setActivePanel('canvas')}>
                <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'library-open-canvas')}</span>
              </Button>
            </div>

            {stackedExtraLayerIds.length > 0 && (
              <div
                data-library-extra-stack="true"
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-accent-primary/40 bg-accent-primary/10 px-3.5 py-2.5 text-xs"
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium text-fg-primary">
                    {formatFluentMessage(l10n, 'library-extra-stack-label', {
                      count: stackedExtraLayerIds.length,
                    })}
                  </span>
                  {stackedExtraLayerIds.map((id) => (
                    <Badge key={id} variant="accent" className="gap-1 font-mono">
                      <span>{layerById.get(id)?.title ?? id}</span>
                      <button
                        type="button"
                        aria-label={formatFluentMessage(l10n, 'common-action-remove')}
                        onClick={() =>
                          setStackedExtraLayerIds((prev) => prev.filter((item) => item !== id))
                        }
                        className="cursor-pointer"
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </Badge>
                  ))}
                </div>
                <Button variant="ghost" size="sm" onClick={() => setStackedExtraLayerIds([])}>
                  {formatFluentMessage(l10n, 'library-extra-stack-clear')}
                </Button>
              </div>
            )}

            {filteredLayers.length === 0 ? (
              <p className="rounded-xl border border-border-subtle bg-surface-panel p-6 text-center text-sm text-fg-muted">
                {formatFluentMessage(l10n, 'library-empty-layers')}
              </p>
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {filteredLayers.map((layer) => {
                  const folded = previewLayerFold(layer, layerById);
                  const isDramaXml = Object.hasOwn(
                    folded.capabilities,
                    BUILTIN_CAPABILITY_IDS.dramaXml,
                  );
                  const isPureZeroTool = !isDramaXml && folded.activeToolNames.length === 0;
                  const isStacked = stackedExtraLayerIds.includes(layer.id);
                  const currentOpeningId =
                    selectedOpenings[layer.id] ?? folded.openings[0]?.id ?? '';

                  return (
                    <Card
                      key={layer.id}
                      data-layer-card={layer.id}
                      className="flex flex-col justify-between"
                    >
                      <CardHeader className="pb-2">
                        <div className="flex items-start justify-between gap-2">
                          <CardTitle className="leading-snug">{layer.title}</CardTitle>
                          <div className="flex shrink-0 flex-wrap items-center gap-1">
                            {layer.archetype !== undefined && (
                              <Badge variant={layer.archetype === 'persona' ? 'accent' : 'muted'}>
                                {formatFluentMessage(l10n, archetypeMessageId(layer.archetype))}
                              </Badge>
                            )}
                          </div>
                        </div>
                        <CardDescription>
                          {formatFluentMessage(l10n, 'library-item-version', {
                            id: layer.id,
                            version: layer.version,
                          })}
                        </CardDescription>
                      </CardHeader>

                      <CardContent className="space-y-3">
                        {layer.summary !== undefined && (
                          <p className="text-xs leading-relaxed text-fg-secondary">
                            {layer.summary}
                          </p>
                        )}

                        <div className="flex flex-wrap gap-1.5">
                          <Badge variant={isPureZeroTool ? 'success' : 'accent'}>
                            {isPureZeroTool
                              ? formatFluentMessage(l10n, 'library-layer-pure-chat')
                              : isDramaXml
                                ? formatFluentMessage(l10n, 'library-layer-drama-tools', {
                                    tools: folded.activeToolNames.length,
                                  })
                                : formatFluentMessage(l10n, 'library-layer-markdown-tools', {
                                    tools: folded.activeToolNames.length,
                                  })}
                          </Badge>
                          <Badge variant="muted">
                            {formatFluentMessage(l10n, 'library-layer-stats', {
                              sections: folded.sections.length,
                              triggers: folded.triggers.length,
                              includes: (layer.includes ?? []).length,
                            })}
                          </Badge>
                        </div>

                        {folded.openings.length > 1 && (
                          <div className="space-y-1">
                            <div className="text-xs text-fg-secondary">
                              {formatFluentMessage(l10n, 'library-opening-select-label')}
                            </div>
                            <Select
                              value={currentOpeningId}
                              onValueChange={(val) =>
                                setSelectedOpenings((prev) => ({ ...prev, [layer.id]: val }))
                              }
                            >
                              <SelectTrigger
                                aria-label={formatFluentMessage(
                                  l10n,
                                  'library-opening-select-label',
                                )}
                              >
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {folded.openings.map((opening) => (
                                  <SelectItem key={opening.id} value={opening.id}>
                                    {opening.title}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        )}
                      </CardContent>

                      <CardFooter className="flex-wrap justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1">
                          <Button
                            variant={isStacked ? 'secondary' : 'outline'}
                            size="sm"
                            onClick={() => {
                              setStackedExtraLayerIds((prev) =>
                                prev.includes(layer.id)
                                  ? prev.filter((id) => id !== layer.id)
                                  : [...prev, layer.id],
                              );
                            }}
                          >
                            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              {formatFluentMessage(
                                l10n,
                                isStacked ? 'library-layer-unstack' : 'library-layer-stack',
                              )}
                            </span>
                          </Button>

                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={busyId !== null}
                            onClick={() => {
                              void handleExport('layer', layer.id, 'vtavern');
                            }}
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{formatFluentMessage(l10n, 'library-export-vtavern')}</span>
                          </Button>

                          {layer.archetype === 'tweak' && (
                            <Button
                              variant="ghost"
                              size="icon"
                              disabled={busyId !== null}
                              aria-label={formatFluentMessage(l10n, 'common-action-delete')}
                              onClick={() => {
                                void handleDeleteLayer(layer.id);
                              }}
                            >
                              <Trash2
                                className="h-3.5 w-3.5 text-status-danger"
                                aria-hidden="true"
                              />
                            </Button>
                          )}
                        </div>

                        <Button
                          variant="default"
                          size="sm"
                          disabled={busyId !== null}
                          onClick={() => {
                            void handleStartFromLayer(layer, folded);
                          }}
                        >
                          <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{formatFluentMessage(l10n, 'library-layer-start-chat')}</span>
                        </Button>
                      </CardFooter>
                    </Card>
                  );
                })}
              </div>
            )}
          </TabsContent>

          <TabsContent value="scenarios">
            {catalog.scenarios.length === 0 ? (
              <p className="rounded-xl border border-border-subtle bg-surface-panel p-6 text-center text-sm text-fg-muted">
                {formatFluentMessage(l10n, 'library-empty-scenarios')}
              </p>
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {catalog.scenarios.map((scenario) => {
                  const currentOpeningId =
                    selectedOpenings[scenario.id] ?? scenario.openings[0]?.id ?? '';
                  return (
                    <Card key={scenario.id} className="flex flex-col justify-between">
                      <CardHeader>
                        <div className="flex items-start justify-between gap-2">
                          <CardTitle>{scenario.title}</CardTitle>
                          <Badge variant="muted">{scenario.mode}</Badge>
                        </div>
                        <CardDescription>
                          {formatFluentMessage(l10n, 'library-item-version', {
                            id: scenario.id,
                            version: scenario.version,
                          })}
                        </CardDescription>
                      </CardHeader>
                      <CardContent className="space-y-3">
                        {scenario.openings.length > 0 && (
                          <div className="space-y-1">
                            <div className="text-xs text-fg-secondary">
                              {formatFluentMessage(l10n, 'library-opening-select-label')}
                            </div>
                            <Select
                              value={currentOpeningId}
                              onValueChange={(val) =>
                                setSelectedOpenings((prev) => ({ ...prev, [scenario.id]: val }))
                              }
                            >
                              <SelectTrigger
                                aria-label={formatFluentMessage(
                                  l10n,
                                  'library-opening-select-label',
                                )}
                              >
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {scenario.openings.map((opening) => (
                                  <SelectItem key={opening.id} value={opening.id}>
                                    {opening.title}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        )}
                      </CardContent>
                      <CardFooter className="flex-wrap justify-between">
                        <div className="flex items-center gap-1.5">
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={busyId !== null}
                            onClick={() => {
                              void handleExport('scenario', scenario.id, 'vtavern');
                            }}
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{formatFluentMessage(l10n, 'library-export-vtavern')}</span>
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={busyId !== null}
                            onClick={() => {
                              void handleExport('scenario', scenario.id, 'polyglot-poster');
                            }}
                          >
                            <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{formatFluentMessage(l10n, 'library-export-poster')}</span>
                          </Button>
                        </div>
                        <Button
                          variant="default"
                          size="sm"
                          disabled={busyId !== null}
                          onClick={() => {
                            void handleStartSession(scenario);
                          }}
                        >
                          <Play className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{formatFluentMessage(l10n, 'library-start-session')}</span>
                        </Button>
                      </CardFooter>
                    </Card>
                  );
                })}
              </div>
            )}
          </TabsContent>

          <TabsContent value="characters">
            {catalog.characters.length === 0 ? (
              <p className="rounded-xl border border-border-subtle bg-surface-panel p-6 text-center text-sm text-fg-muted">
                {formatFluentMessage(l10n, 'library-empty-characters')}
              </p>
            ) : (
              <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                {catalog.characters.map((character) => {
                  const spriteCount = Object.keys(character.presentation.sprites ?? {}).length;
                  return (
                    <Card key={character.id} className="flex flex-col justify-between">
                      <CardHeader>
                        <div className="flex items-center gap-3">
                          <CharacterAvatarBadge
                            character={character}
                            alt={formatFluentMessage(l10n, 'narrative-avatar-alt', {
                              name: character.name,
                            })}
                            size="lg"
                          />
                          <div className="min-w-0">
                            <CardTitle className="truncate">{character.name}</CardTitle>
                            <CardDescription className="truncate">
                              {formatFluentMessage(l10n, 'library-item-version', {
                                id: character.id,
                                version: character.version,
                              })}
                            </CardDescription>
                          </div>
                        </div>
                      </CardHeader>
                      <CardContent className="space-y-2">
                        <p className="line-clamp-3 text-xs text-fg-secondary">
                          {character.persona.coreIdentity}
                        </p>
                        <Badge variant="muted">
                          {formatFluentMessage(l10n, 'library-character-sprites', {
                            count: spriteCount,
                          })}
                        </Badge>
                      </CardContent>
                      <CardFooter className="justify-start">
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busyId !== null}
                          onClick={() => {
                            void handleExport('character', character.id, 'vtavern');
                          }}
                        >
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{formatFluentMessage(l10n, 'library-export-vtavern')}</span>
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busyId !== null}
                          onClick={() => {
                            void handleExport('character', character.id, 'polyglot-poster');
                          }}
                        >
                          <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{formatFluentMessage(l10n, 'library-export-poster')}</span>
                        </Button>
                      </CardFooter>
                    </Card>
                  );
                })}
              </div>
            )}
          </TabsContent>

          <TabsContent value="worlds">
            {catalog.worlds.length === 0 ? (
              <p className="rounded-xl border border-border-subtle bg-surface-panel p-6 text-center text-sm text-fg-muted">
                {formatFluentMessage(l10n, 'library-empty-worlds')}
              </p>
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {catalog.worlds.map((world) => (
                  <Card key={world.id} className="flex flex-col justify-between">
                    <CardHeader>
                      <CardTitle>{world.title}</CardTitle>
                      <CardDescription>
                        {formatFluentMessage(l10n, 'library-item-version', {
                          id: world.id,
                          version: world.version,
                        })}
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-2">
                      {world.summary !== undefined && (
                        <p className="text-xs text-fg-secondary">{world.summary}</p>
                      )}
                      <Badge variant="muted">
                        {formatFluentMessage(l10n, 'library-world-stats', {
                          tier0: world.tier0Blocks.length,
                          lore: world.loreEntries.length,
                          rules: world.ruleBlocks.length,
                        })}
                      </Badge>
                    </CardContent>
                    <CardFooter className="justify-start">
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busyId !== null}
                        onClick={() => {
                          void handleExport('world', world.id, 'vtavern');
                        }}
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{formatFluentMessage(l10n, 'library-export-vtavern')}</span>
                      </Button>
                    </CardFooter>
                  </Card>
                ))}
              </div>
            )}
          </TabsContent>

          <TabsContent value="overlays">
            {catalog.overlays.length === 0 ? (
              <p className="rounded-xl border border-border-subtle bg-surface-panel p-6 text-center text-sm text-fg-muted">
                {formatFluentMessage(l10n, 'library-empty-overlays')}
              </p>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {catalog.overlays.map((overlay) => {
                  const selected = selectedOverlayIds.includes(overlay.id);
                  return (
                    <Card key={overlay.id}>
                      <CardHeader>
                        <div className="flex items-center justify-between gap-2">
                          <CardTitle>{overlay.title}</CardTitle>
                          <Button
                            variant={selected ? 'default' : 'outline'}
                            size="sm"
                            onClick={() => {
                              setSelectedOverlayIds((prev) =>
                                prev.includes(overlay.id)
                                  ? prev.filter((id) => id !== overlay.id)
                                  : [...prev, overlay.id],
                              );
                            }}
                          >
                            {formatFluentMessage(
                              l10n,
                              selected ? 'common-action-disable' : 'common-action-enable',
                            )}
                          </Button>
                        </div>
                        <CardDescription>
                          {formatFluentMessage(l10n, 'library-overlay-meta', {
                            priority: overlay.priority,
                            patches: overlay.patches.length,
                          })}
                        </CardDescription>
                      </CardHeader>
                      <CardFooter>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busyId !== null}
                          onClick={() => {
                            void handleDeleteOverlay(overlay.id);
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-status-danger" aria-hidden="true" />
                          <span>{formatFluentMessage(l10n, 'common-action-delete')}</span>
                        </Button>
                      </CardFooter>
                    </Card>
                  );
                })}
              </div>
            )}
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
