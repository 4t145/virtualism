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
  overlayToLayer,
  type PendingCodeTrustSummary,
  type PromptLayerDef,
  scenarioToLayer,
  worldToLayer,
} from '@virtualism/shared';
import {
  ArrowLeft,
  ArrowRight,
  CircleSlash,
  Download,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  MessageCircle,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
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
import { formatFluentAttribute, formatFluentMessage } from '../shared/i18n.ts';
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

type LayerFilterKey = 'all' | 'recipe' | 'persona' | 'story' | 'lore-rules' | 'tweak';

function matchesLayerFilter(layer: Readonly<PromptLayerDef>, filter: LayerFilterKey): boolean {
  if (filter === 'all') {
    return true;
  }
  if (filter === 'recipe') {
    return layer.archetype === 'recipe';
  }
  if (filter === 'persona') {
    return layer.archetype === 'persona';
  }
  if (filter === 'story') {
    return layer.archetype === 'story';
  }
  if (filter === 'lore-rules') {
    return (
      layer.archetype === 'lore' ||
      layer.archetype === 'rules' ||
      layer.archetype === 'preset' ||
      layer.archetype === undefined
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
    case 'recipe':
      return 'library-archetype-recipe';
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
  for (const scenario of catalog.scenarios) {
    add(scenarioToLayer(scenario));
  }
  for (const char of catalog.characters) {
    add(characterToLayer(char));
  }
  for (const world of catalog.worlds) {
    add(worldToLayer(world));
  }
  for (const overlay of catalog.overlays) {
    add(overlayToLayer(overlay));
  }
  return [...byId.values()];
}

function previewStackFold(
  entryIds: readonly LayerId[],
  byId: ReadonlyMap<LayerId, PromptLayerDef>,
): FoldedLayerComposition {
  try {
    const ordered = linearizeLayerIncludes(entryIds, (id) => byId.get(id));
    return foldLayerStack(ordered);
  } catch {
    const direct = entryIds
      .map((id) => byId.get(id))
      .filter((item): item is PromptLayerDef => item !== undefined);
    return foldLayerStack(direct);
  }
}

export function LibraryPage() {
  const { l10n } = useLocalization();
  const { rpc, setActiveSessionId, setActivePanel, openCanvasWithStack, openCanvasWithRecipe } =
    useTavernShell();

  const [layers, setLayers] = useState<readonly PromptLayerDef[]>([]);
  const [pendingCodeTrust, setPendingCodeTrust] = useState<readonly PendingCodeTrustSummary[]>([]);
  const [layerFilter, setLayerFilter] = useState<LayerFilterKey>('all');
  const [stackLayerIds, setStackLayerIds] = useState<readonly LayerId[]>([]);
  const [stackOpeningId, setStackOpeningId] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [selectedOpenings, setSelectedOpenings] = useState<Readonly<Record<string, string>>>({});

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
          setPendingCodeTrust(assetsRes.value.pendingCodeTrust);
        } else if (!layersRes.ok) {
          setErrorMessage(layersRes.error.message);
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

  const foldedStack = useMemo(
    () =>
      stackLayerIds.length > 0 ? previewStackFold(stackLayerIds, layerById) : foldLayerStack([]),
    [stackLayerIds, layerById],
  );

  const launchLayersSession = async (
    entryLayerIds: readonly LayerId[],
    busyKey: string,
    openingId?: string,
  ): Promise<void> => {
    setBusyId(busyKey);
    setErrorMessage(null);
    try {
      const res = await rpc.call('sessions/createFromLayers', {
        entryLayerIds: [...entryLayerIds],
        ...(openingId !== undefined && openingId.length > 0 ? { openingId } : {}),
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

  const handleMoveInStack = (layerId: LayerId, delta: -1 | 1): void => {
    setStackLayerIds((prev) => {
      const idx = prev.indexOf(layerId);
      const targetIdx = idx + delta;
      if (idx === -1 || targetIdx < 0 || targetIdx >= prev.length) {
        return prev;
      }
      const next = [...prev];
      const cur = next[idx];
      const other = next[targetIdx];
      if (cur === undefined || other === undefined) {
        return prev;
      }
      next[idx] = other;
      next[targetIdx] = cur;
      return next;
    });
  };

  const handleOpenInCanvas = (targetStack: readonly LayerId[]): void => {
    if (openCanvasWithStack !== undefined) {
      openCanvasWithStack(targetStack);
    } else {
      setActivePanel('canvas');
    }
  };

  const handleOpenRecipeInCanvas = (recipeId: LayerId): void => {
    if (openCanvasWithRecipe !== undefined) {
      openCanvasWithRecipe(recipeId);
    } else {
      handleOpenInCanvas([recipeId]);
    }
  };

  const handleDeleteLayer = async (layerId: LayerId): Promise<void> => {
    setBusyId(`del:${layerId}`);
    setErrorMessage(null);
    try {
      const res = await rpc.call('layers/delete', { layerId });
      if (res.ok) {
        setStackLayerIds((prev) => prev.filter((id) => id !== layerId));
        await loadCatalog();
      } else {
        setErrorMessage(res.error.message);
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleExportLayer = async (
    layerId: LayerId,
    format: 'vtavern' | 'polyglot-poster',
  ): Promise<void> => {
    setBusyId(`${layerId}:${format}`);
    setErrorMessage(null);
    try {
      const res = await rpc.call('assets/exportBundle', {
        format,
        targetKind: 'layer',
        targetId: layerId,
      });
      if (res.ok) {
        triggerBase64Download(res.value.fileName, res.value.mimeType, res.value.bytesBase64);
      } else {
        setErrorMessage(res.error.message);
      }
    } finally {
      setBusyId(null);
    }
  };

  const filterOptions: readonly { readonly key: LayerFilterKey; readonly labelId: string }[] = [
    { key: 'all', labelId: 'library-filter-all' },
    { key: 'recipe', labelId: 'library-filter-recipe' },
    { key: 'persona', labelId: 'library-filter-persona' },
    { key: 'story', labelId: 'library-filter-story' },
    { key: 'lore-rules', labelId: 'library-filter-lore-rules' },
    { key: 'tweak', labelId: 'library-filter-tweak' },
  ];

  const effectiveStackOpeningId =
    stackOpeningId.length > 0 && foldedStack.openings.some((o) => o.id === stackOpeningId)
      ? stackOpeningId
      : (foldedStack.openings[0]?.id ?? '');

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-surface-canvas p-6 text-fg-primary">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-border-subtle pb-4">
          <div className="space-y-1">
            <h1 className="text-xl font-semibold tracking-tight text-fg-primary">
              {formatFluentMessage(l10n, 'library-title')}
            </h1>
            <p className="text-sm text-fg-secondary">
              {formatFluentMessage(l10n, 'library-subtitle')}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={busyId !== null}
              onClick={() => {
                void launchLayersSession([], 'identity');
              }}
            >
              <CircleSlash className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'library-action-identity-chat')}</span>
            </Button>

            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                if (stackLayerIds.length > 0) {
                  handleOpenInCanvas(stackLayerIds);
                } else {
                  setActivePanel('canvas');
                }
              }}
            >
              <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'library-open-canvas')}</span>
            </Button>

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
          </div>
        </header>

        {errorMessage !== null && (
          <Badge variant="danger">
            {formatFluentMessage(l10n, 'library-error-banner', { message: errorMessage })}
          </Badge>
        )}

        <BundleDropzone store={importStore} />
        <CodeTrustDialog store={importStore} />

        {pendingCodeTrust.length > 0 && (
          <Card className="border-status-warning/50">
            <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="flex items-center gap-2 text-sm text-status-warning">
                <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {formatFluentMessage(l10n, 'library-pending-trust-banner', {
                    count: pendingCodeTrust.length,
                  })}
                </span>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const first = pendingCodeTrust[0];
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

        {stackLayerIds.length > 0 && (
          <section
            data-library-layer-stack="true"
            className="flex flex-col gap-3 rounded-xl border border-accent-primary/40 bg-accent-primary/10 p-4 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Layers className="h-4 w-4 text-accent-primary" aria-hidden="true" />
                <span className="font-semibold text-fg-primary">
                  {formatFluentMessage(l10n, 'library-stack-tray-title', {
                    count: stackLayerIds.length,
                  })}
                </span>
                <Badge variant="muted">
                  {formatFluentMessage(l10n, 'library-stack-tray-summary', {
                    sections: foldedStack.sections.length,
                    triggers: foldedStack.triggers.length,
                    tools: foldedStack.activeToolNames.length,
                  })}
                </Badge>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {foldedStack.openings.length > 1 && (
                  <div className="w-48">
                    <Select value={effectiveStackOpeningId} onValueChange={setStackOpeningId}>
                      <SelectTrigger
                        aria-label={formatFluentMessage(l10n, 'library-opening-select-label')}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {foldedStack.openings.map((opening) => (
                          <SelectItem key={opening.id} value={opening.id}>
                            {opening.title}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}

                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => handleOpenInCanvas(stackLayerIds)}
                >
                  <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'library-stack-open-canvas')}</span>
                </Button>

                <Button
                  variant="default"
                  size="sm"
                  disabled={busyId !== null}
                  onClick={() => {
                    void launchLayersSession(
                      stackLayerIds,
                      'stack',
                      effectiveStackOpeningId || undefined,
                    );
                  }}
                >
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'library-stack-launch-btn')}</span>
                </Button>

                <Button variant="ghost" size="sm" onClick={() => setStackLayerIds([])}>
                  {formatFluentMessage(l10n, 'library-stack-clear-btn')}
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {stackLayerIds.map((id, index) => (
                <div
                  key={id}
                  data-stacked-layer-chip={id}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-surface-panel px-2.5 py-1.5"
                >
                  <Badge variant="accent" className="font-mono">
                    #{index + 1}
                  </Badge>
                  <span className="font-medium text-fg-primary">
                    {layerById.get(id)?.title ?? id}
                  </span>
                  <button
                    type="button"
                    disabled={index === 0}
                    aria-label={formatFluentAttribute(
                      l10n,
                      'library-stack-move-earlier',
                      'aria-label',
                    )}
                    title={formatFluentAttribute(l10n, 'library-stack-move-earlier', 'title')}
                    onClick={() => handleMoveInStack(id, -1)}
                    className="rounded p-0.5 text-fg-muted hover:bg-surface-elevated hover:text-fg-primary disabled:opacity-30 cursor-pointer"
                  >
                    <ArrowLeft className="h-3 w-3" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    disabled={index === stackLayerIds.length - 1}
                    aria-label={formatFluentAttribute(
                      l10n,
                      'library-stack-move-later',
                      'aria-label',
                    )}
                    title={formatFluentAttribute(l10n, 'library-stack-move-later', 'title')}
                    onClick={() => handleMoveInStack(id, 1)}
                    className="rounded p-0.5 text-fg-muted hover:bg-surface-elevated hover:text-fg-primary disabled:opacity-30 cursor-pointer"
                  >
                    <ArrowRight className="h-3 w-3" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label={formatFluentMessage(l10n, 'common-action-remove')}
                    onClick={() => setStackLayerIds((prev) => prev.filter((item) => item !== id))}
                    className="rounded p-0.5 text-status-danger hover:bg-surface-elevated cursor-pointer"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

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

        {filteredLayers.length === 0 ? (
          <p className="rounded-xl border border-border-subtle bg-surface-panel p-6 text-center text-sm text-fg-muted">
            {formatFluentMessage(l10n, 'library-empty-layers')}
          </p>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {filteredLayers.map((layer) => {
              const folded = previewStackFold([layer.id], layerById);
              const isDramaXml = Object.hasOwn(
                folded.capabilities,
                BUILTIN_CAPABILITY_IDS.dramaXml,
              );
              const isMultiActor = Object.hasOwn(
                folded.capabilities,
                BUILTIN_CAPABILITY_IDS.multiActor,
              );
              const isPureZeroTool = !isDramaXml && folded.activeToolNames.length === 0;
              const stackPos = stackLayerIds.indexOf(layer.id);
              const isStacked = stackPos !== -1;
              const currentOpeningId = selectedOpenings[layer.id] ?? folded.openings[0]?.id ?? '';
              const actors = Object.values(folded.actors);
              const previewProse =
                layer.summary ??
                (folded.sections[0]?.content !== undefined
                  ? folded.sections[0].content.slice(0, 140)
                  : undefined);

              return (
                <Card
                  key={layer.id}
                  data-layer-card={layer.id}
                  className="flex flex-col justify-between"
                >
                  <CardHeader className="pb-2">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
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
                        <div className="min-w-0">
                          <CardTitle className="truncate leading-snug">{layer.title}</CardTitle>
                          <CardDescription className="truncate">
                            {formatFluentMessage(l10n, 'library-item-version', {
                              id: layer.id,
                              version: layer.version,
                            })}
                          </CardDescription>
                        </div>
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-1">
                        {isStacked && (
                          <Badge variant="accent" className="font-mono">
                            #{stackPos + 1}
                          </Badge>
                        )}
                        {layer.archetype !== undefined && (
                          <Badge
                            variant={
                              layer.archetype === 'persona' || layer.archetype === 'recipe'
                                ? 'accent'
                                : 'muted'
                            }
                          >
                            {formatFluentMessage(l10n, archetypeMessageId(layer.archetype))}
                          </Badge>
                        )}
                      </div>
                    </div>
                  </CardHeader>

                  <CardContent className="space-y-3">
                    {previewProse !== undefined && (
                      <p className="line-clamp-3 text-xs leading-relaxed text-fg-secondary">
                        {previewProse}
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
                      {isMultiActor && (
                        <Badge variant="accent">
                          {formatFluentMessage(l10n, 'library-layer-multi-actor')}
                        </Badge>
                      )}
                      <Badge variant="muted">
                        {formatFluentMessage(l10n, 'library-layer-stats', {
                          sections: folded.sections.length,
                          triggers: folded.triggers.length,
                          includes: (layer.includes ?? []).length,
                        })}
                      </Badge>
                    </div>

                    {layer.includes !== undefined && layer.includes.length > 0 && (
                      <p className="font-mono text-[11px] text-fg-muted">
                        {formatFluentMessage(l10n, 'library-layer-includes-list', {
                          deps: layer.includes.join(' · '),
                        })}
                      </p>
                    )}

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
                            aria-label={formatFluentMessage(l10n, 'library-opening-select-label')}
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
                          setStackLayerIds((prev) =>
                            prev.includes(layer.id)
                              ? prev.filter((id) => id !== layer.id)
                              : [...prev, layer.id],
                          );
                        }}
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {isStacked
                            ? formatFluentMessage(l10n, 'library-layer-stack-pos', {
                                order: stackPos + 1,
                              })
                            : formatFluentMessage(l10n, 'library-layer-stack-add')}
                        </span>
                      </Button>

                      {layer.archetype === 'recipe' ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleOpenRecipeInCanvas(layer.id)}
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{formatFluentMessage(l10n, 'library-layer-edit-recipe')}</span>
                        </Button>
                      ) : (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleOpenInCanvas([layer.id])}
                        >
                          <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{formatFluentMessage(l10n, 'library-layer-inspect-canvas')}</span>
                        </Button>
                      )}

                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busyId !== null}
                        onClick={() => {
                          void handleExportLayer(layer.id, 'vtavern');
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
                          void handleExportLayer(layer.id, 'polyglot-poster');
                        }}
                      >
                        <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{formatFluentMessage(l10n, 'library-export-poster')}</span>
                      </Button>

                      {(layer.archetype === 'tweak' || layer.archetype === 'recipe') && (
                        <Button
                          variant="ghost"
                          size="icon"
                          disabled={busyId !== null}
                          aria-label={formatFluentMessage(l10n, 'common-action-delete')}
                          onClick={() => {
                            void handleDeleteLayer(layer.id);
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-status-danger" aria-hidden="true" />
                        </Button>
                      )}
                    </div>

                    <Button
                      variant="default"
                      size="sm"
                      disabled={busyId !== null}
                      onClick={() => {
                        void launchLayersSession(
                          [layer.id],
                          layer.id,
                          currentOpeningId || undefined,
                        );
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
      </div>
    </div>
  );
}
