import { type ReactLocalization, useLocalization } from '@fluent/react';
import {
  assertNever,
  BUILTIN_CAPABILITY_IDS,
  type FoldedLayerComposition,
  foldLayerStack,
  inspectLayerPrimitives,
  isPlayableLayer,
  type LayerArchetype,
  type LayerId,
  type LayerPrimitiveInspection,
  linearizeLayerIncludes,
  type PendingCodeTrustSummary,
  type PromptLayerDef,
  readCastCapability,
  readOpeningsCapability,
} from '@virtualism/shared';
import {
  Blocks,
  CircleSlash,
  Download,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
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
  cn,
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

type LayerFilterKey = 'all' | 'playable' | 'bricks' | 'persona' | 'world-rules' | 'tweak-recipe';

interface IndexedLibraryLayer {
  readonly layer: PromptLayerDef;
  readonly folded: FoldedLayerComposition;
  readonly playable: boolean;
  readonly primitives: LayerPrimitiveInspection;
}

function matchesLayerFilter(item: Readonly<IndexedLibraryLayer>, filter: LayerFilterKey): boolean {
  const { layer, playable } = item;
  switch (filter) {
    case 'all':
      return true;
    case 'playable':
      return playable;
    case 'bricks':
      return !playable;
    case 'persona':
      return layer.archetype === 'persona';
    case 'world-rules':
      return (
        layer.archetype === 'lore' ||
        layer.archetype === 'rules' ||
        layer.archetype === 'preset' ||
        layer.archetype === 'story' ||
        layer.archetype === undefined
      );
    case 'tweak-recipe':
      return layer.archetype === 'tweak' || layer.archetype === 'recipe';
    default:
      return assertNever(filter);
  }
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

function previewLayerFold(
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

function formatPrimitivePillText(
  l10n: ReactLocalization,
  labelId: string,
  addCount: number,
  removeCount: number,
): { readonly text: string; readonly tone: 'transparent' | 'active' | 'cutout' } {
  const label = formatFluentMessage(l10n, labelId);
  if (addCount === 0 && removeCount === 0) {
    return {
      text: formatFluentMessage(l10n, 'library-prim-transparent', { label }),
      tone: 'transparent',
    };
  }
  if (addCount === 0 && removeCount > 0) {
    return {
      text: formatFluentMessage(l10n, 'library-prim-count-cutout', { label, remove: removeCount }),
      tone: 'cutout',
    };
  }
  if (removeCount > 0) {
    return {
      text: formatFluentMessage(l10n, 'library-prim-count-mixed', {
        label,
        add: addCount,
        remove: removeCount,
      }),
      tone: 'active',
    };
  }
  return {
    text: formatFluentMessage(l10n, 'library-prim-count-active', { label, count: addCount }),
    tone: 'active',
  };
}

interface LayerCardViewProps {
  readonly item: IndexedLibraryLayer;
  readonly busyId: string | null;
  readonly selectedOpeningId: string;
  readonly onSelectOpening: (layerId: LayerId, openingId: string) => void;
  readonly onStartExperience: (layerId: LayerId, openingId?: string) => Promise<void>;
  readonly onEditLayer: (layerId: LayerId) => void;
  readonly onPushToStack: (layerId: LayerId) => void;
  readonly onExportLayer: (
    layerId: LayerId,
    format: 'vtavern' | 'polyglot-poster',
  ) => Promise<void>;
  readonly onDeleteLayer: (layerId: LayerId) => Promise<void>;
}

function LibraryLayerCard({
  item,
  busyId,
  selectedOpeningId,
  onSelectOpening,
  onStartExperience,
  onEditLayer,
  onPushToStack,
  onExportLayer,
  onDeleteLayer,
}: LayerCardViewProps) {
  const { l10n } = useLocalization();
  const { layer, folded, playable, primitives } = item;

  const isDramaXml = Object.hasOwn(folded.capabilities, BUILTIN_CAPABILITY_IDS.dramaXml);
  const isMultiActor = Object.hasOwn(folded.capabilities, BUILTIN_CAPABILITY_IDS.multiActor);
  const isPureZeroTool = !isDramaXml && folded.activeToolNames.length === 0;
  const foldedOpenings = readOpeningsCapability(folded.capabilities);
  const currentOpeningId =
    selectedOpeningId.length > 0 ? selectedOpeningId : (foldedOpenings[0]?.id ?? '');
  const actors = Object.values(readCastCapability(folded.capabilities).actors);
  const previewProse =
    layer.summary ??
    (folded.sections[0]?.content !== undefined
      ? folded.sections[0].content.slice(0, 140)
      : undefined);

  const primitivePills = [
    {
      key: 'sections',
      ...formatPrimitivePillText(
        l10n,
        'library-prim-sections',
        primitives.counts.sectionsUpsert,
        primitives.counts.sectionsRemove,
      ),
    },
    {
      key: 'triggers',
      ...formatPrimitivePillText(
        l10n,
        'library-prim-triggers',
        primitives.counts.triggersUpsert,
        primitives.counts.triggersRemove,
      ),
    },
    {
      key: 'state',
      ...formatPrimitivePillText(l10n, 'library-prim-state', primitives.counts.stateFields, 0),
    },
    {
      key: 'capabilities',
      ...formatPrimitivePillText(
        l10n,
        'library-prim-capabilities',
        primitives.counts.capabilitiesEnable,
        primitives.counts.capabilitiesDisable,
      ),
    },
  ] as const;

  return (
    <Card
      data-layer-card={layer.id}
      data-layer-playable={playable ? 'true' : 'false'}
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
            <Badge variant={playable ? 'success' : 'muted'}>
              {formatFluentMessage(
                l10n,
                playable ? 'library-badge-playable' : 'library-badge-brick',
              )}
            </Badge>
            {layer.archetype !== undefined && (
              <Badge
                variant={
                  layer.archetype === 'persona' || layer.archetype === 'recipe' ? 'accent' : 'muted'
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
          <p className="line-clamp-3 text-xs leading-relaxed text-fg-secondary">{previewProse}</p>
        )}

        {/* 4-Primitive Geometric Signature Strip */}
        <div data-primitive-strip={layer.id} className="flex flex-wrap items-center gap-1.5">
          {primitivePills.map((pill) => (
            <span
              key={pill.key}
              data-primitive-pill={pill.key}
              data-primitive-tone={pill.tone}
              className={cn(
                'inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium',
                pill.tone === 'active'
                  ? 'border-accent-primary/40 bg-accent-primary/10 text-fg-primary'
                  : pill.tone === 'cutout'
                    ? 'border-status-danger/40 bg-status-danger/10 text-status-danger'
                    : 'border-border-subtle bg-surface-canvas/50 text-fg-muted',
              )}
            >
              {pill.text}
            </span>
          ))}
          {primitives.hasIncludes && (
            <Badge variant="muted" className="font-mono text-[11px]">
              {formatFluentMessage(l10n, 'library-prim-includes', {
                count: primitives.counts.includes,
              })}
            </Badge>
          )}
        </div>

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
            <Badge variant="accent">{formatFluentMessage(l10n, 'library-layer-multi-actor')}</Badge>
          )}
        </div>

        {layer.includes !== undefined && layer.includes.length > 0 && (
          <p className="font-mono text-[11px] text-fg-muted">
            {formatFluentMessage(l10n, 'library-layer-includes-list', {
              deps: layer.includes.join(' · '),
            })}
          </p>
        )}

        {playable && foldedOpenings.length > 1 && (
          <div className="space-y-1">
            <div className="text-xs text-fg-secondary">
              {formatFluentMessage(l10n, 'library-opening-select-label')}
            </div>
            <Select
              value={currentOpeningId}
              onValueChange={(val) => onSelectOpening(layer.id, val)}
            >
              <SelectTrigger aria-label={formatFluentMessage(l10n, 'library-opening-select-label')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {foldedOpenings.map((opening) => (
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
            variant={playable ? 'secondary' : 'default'}
            size="sm"
            onClick={() => onEditLayer(layer.id)}
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {formatFluentMessage(
                l10n,
                playable ? 'library-action-edit-in-studio' : 'library-action-edit-layer',
              )}
            </span>
          </Button>

          <Button variant="outline" size="sm" onClick={() => onPushToStack(layer.id)}>
            <Layers className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'library-action-push-to-stack')}</span>
          </Button>

          <Button
            variant="ghost"
            size="sm"
            disabled={busyId !== null}
            onClick={() => {
              void onExportLayer(layer.id, 'vtavern');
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
              void onExportLayer(layer.id, 'polyglot-poster');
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
                void onDeleteLayer(layer.id);
              }}
            >
              <Trash2 className="h-3.5 w-3.5 text-status-danger" aria-hidden="true" />
            </Button>
          )}
        </div>

        {playable && (
          <Button
            variant="default"
            size="sm"
            disabled={busyId !== null}
            onClick={() => {
              void onStartExperience(layer.id, currentOpeningId || undefined);
            }}
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'library-action-start-experience')}</span>
          </Button>
        )}
      </CardFooter>
    </Card>
  );
}

export function LibraryPage() {
  const { l10n } = useLocalization();
  const {
    rpc,
    setActiveSessionId,
    setActivePanel,
    openCanvasNewLayer,
    openCanvasEditLayer,
    openCanvasPushLayer,
    openCanvasWithStack,
  } = useTavernShell();

  const [layers, setLayers] = useState<readonly PromptLayerDef[]>([]);
  const [pendingCodeTrust, setPendingCodeTrust] = useState<readonly PendingCodeTrustSummary[]>([]);
  const [layerFilter, setLayerFilter] = useState<LayerFilterKey>('all');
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
          setLayers(assetsRes.value.layers);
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

  const indexedLayers = useMemo<readonly IndexedLibraryLayer[]>(() => {
    const byId = new Map<LayerId, PromptLayerDef>();
    for (const layer of layers) {
      byId.set(layer.id, layer);
    }
    return layers.map((layer) => {
      const folded = previewLayerFold([layer.id], byId);
      return {
        layer,
        folded,
        playable: isPlayableLayer(layer, folded.capabilities),
        primitives: inspectLayerPrimitives(layer),
      };
    });
  }, [layers]);

  const filteredItems = useMemo(
    () => indexedLayers.filter((item) => matchesLayerFilter(item, layerFilter)),
    [indexedLayers, layerFilter],
  );

  const playableItems = useMemo(
    () => filteredItems.filter((item) => item.playable),
    [filteredItems],
  );

  const brickItems = useMemo(() => filteredItems.filter((item) => !item.playable), [filteredItems]);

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

  const handleCreateNewLayer = (): void => {
    if (openCanvasNewLayer !== undefined) {
      openCanvasNewLayer();
    } else {
      setActivePanel('canvas');
    }
  };

  const handleEditLayer = (layerId: LayerId): void => {
    if (openCanvasEditLayer !== undefined) {
      openCanvasEditLayer(layerId);
    } else if (openCanvasWithStack !== undefined) {
      openCanvasWithStack([layerId]);
    } else {
      setActivePanel('canvas');
    }
  };

  const handlePushToStack = (layerId: LayerId): void => {
    if (openCanvasPushLayer !== undefined) {
      openCanvasPushLayer(layerId);
    } else if (openCanvasWithStack !== undefined) {
      openCanvasWithStack([layerId]);
    } else {
      setActivePanel('canvas');
    }
  };

  const handleDeleteLayer = async (layerId: LayerId): Promise<void> => {
    setBusyId(`del:${layerId}`);
    setErrorMessage(null);
    try {
      const res = await rpc.call('layers/delete', { layerId });
      if (res.ok) {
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
    { key: 'playable', labelId: 'library-filter-playable' },
    { key: 'bricks', labelId: 'library-filter-bricks' },
    { key: 'persona', labelId: 'library-filter-persona' },
    { key: 'world-rules', labelId: 'library-filter-world-rules' },
    { key: 'tweak-recipe', labelId: 'library-filter-tweak-recipe' },
  ];

  const renderCard = (item: IndexedLibraryLayer) => (
    <LibraryLayerCard
      key={item.layer.id}
      item={item}
      busyId={busyId}
      selectedOpeningId={selectedOpenings[item.layer.id] ?? ''}
      onSelectOpening={(layerId, openingId) =>
        setSelectedOpenings((prev) => ({ ...prev, [layerId]: openingId }))
      }
      onStartExperience={async (layerId, openingId) => {
        await launchLayersSession([layerId], layerId, openingId);
      }}
      onEditLayer={handleEditLayer}
      onPushToStack={handlePushToStack}
      onExportLayer={handleExportLayer}
      onDeleteLayer={handleDeleteLayer}
    />
  );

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
            <Button variant="default" size="sm" onClick={handleCreateNewLayer}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'library-action-new-layer')}</span>
            </Button>

            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setActivePanel('canvas');
              }}
            >
              <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'library-open-canvas')}</span>
            </Button>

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

        <div className="flex flex-wrap items-center gap-1.5">
          {filterOptions.map((opt) => {
            const count = indexedLayers.filter((item) => matchesLayerFilter(item, opt.key)).length;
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

        {filteredItems.length === 0 ? (
          <p className="rounded-xl border border-border-subtle bg-surface-panel p-6 text-center text-sm text-fg-muted">
            {formatFluentMessage(l10n, 'library-empty-layers')}
          </p>
        ) : layerFilter === 'all' ? (
          <div className="flex flex-col gap-6">
            {playableItems.length > 0 && (
              <section data-library-section="playable" className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-2">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <Sparkles className="h-4 w-4 text-accent-primary" aria-hidden="true" />
                      <h2 className="text-base font-semibold text-fg-primary">
                        {formatFluentMessage(l10n, 'library-section-playable-title')}
                      </h2>
                      <Badge variant="accent">
                        {formatFluentMessage(l10n, 'library-section-count', {
                          count: playableItems.length,
                        })}
                      </Badge>
                    </div>
                    <p className="text-xs text-fg-secondary">
                      {formatFluentMessage(l10n, 'library-section-playable-desc')}
                    </p>
                  </div>
                </div>
                <div className="grid gap-4 md:grid-cols-2">{playableItems.map(renderCard)}</div>
              </section>
            )}

            {brickItems.length > 0 && (
              <section data-library-section="bricks" className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-2">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <Blocks className="h-4 w-4 text-fg-secondary" aria-hidden="true" />
                      <h2 className="text-base font-semibold text-fg-primary">
                        {formatFluentMessage(l10n, 'library-section-bricks-title')}
                      </h2>
                      <Badge variant="muted">
                        {formatFluentMessage(l10n, 'library-section-count', {
                          count: brickItems.length,
                        })}
                      </Badge>
                    </div>
                    <p className="text-xs text-fg-secondary">
                      {formatFluentMessage(l10n, 'library-section-bricks-desc')}
                    </p>
                  </div>
                </div>
                <div className="grid gap-4 md:grid-cols-2">{brickItems.map(renderCard)}</div>
              </section>
            )}
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">{filteredItems.map(renderCard)}</div>
        )}
      </div>
    </div>
  );
}
