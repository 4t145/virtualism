import { type ReactLocalization, useLocalization } from '@fluent/react';
import {
  BUILTIN_CAPABILITY_IDS,
  type ExportBundleFormat,
  type FoldedLayerComposition,
  foldLayerStack,
  inspectLayerPrimitives,
  type LayerId,
  type LayerKind,
  type LayerPrimitiveInspection,
  linearizeLayerIncludes,
  type PendingCodeTrustSummary,
  type PromptLayerDef,
  readCastCapability,
  readOpeningsCapability,
} from '@virtualism/shared';
import {
  ChevronRight,
  CircleSlash,
  CloudDownload,
  Download,
  Folder,
  FolderInput,
  FolderPen,
  Hash,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  Package,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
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
  cn,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  useTavernShell,
} from '../shared/ui.ts';
import {
  buildFolderTree,
  collectCatalogTags,
  type LibraryFolderSelection,
  type LibraryKindFilter,
  matchesKindAndFolderAndTags,
  planFolderSubtreeRename,
  resolveLayerKind,
} from '../widgets/prompt-lanes-board/model/folder-tags.ts';
import { FolderTreeSidebar } from './library/ui/folder-tree-sidebar.tsx';
import { type FolderMoveTarget, MoveFolderDialog } from './library/ui/move-folder-dialog.tsx';
import { UrlImportDialog, type UrlImportSuccessInfo } from './library/ui/url-import-dialog.tsx';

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

interface IndexedLibraryLayer {
  readonly layer: PromptLayerDef;
  readonly kind: LayerKind;
  readonly folded: FoldedLayerComposition;
  readonly primitives: LayerPrimitiveInspection;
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
  readonly activeTags: readonly string[];
  readonly onToggleTag: (tag: string) => void;
  readonly onSelectFolder: (folderPath: string) => void;
  readonly onSelectOpening: (layerId: LayerId, openingId: string) => void;
  readonly onStartExperience: (layerId: LayerId, openingId?: string) => Promise<void>;
  readonly onEditLayer: (layerId: LayerId) => void;
  readonly onPushToStack: (layerId: LayerId) => void;
  readonly onRequestMoveFolder: (layer: PromptLayerDef) => void;
  readonly onExportLayer: (layerId: LayerId, format: ExportBundleFormat) => Promise<void>;
  readonly onDeleteLayer: (layerId: LayerId) => Promise<void>;
}

function LibraryLayerCard({
  item,
  busyId,
  selectedOpeningId,
  activeTags,
  onToggleTag,
  onSelectFolder,
  onSelectOpening,
  onStartExperience,
  onEditLayer,
  onPushToStack,
  onRequestMoveFolder,
  onExportLayer,
  onDeleteLayer,
}: LayerCardViewProps) {
  const { l10n } = useLocalization();
  const { layer, kind, folded, primitives } = item;
  const isRecipe = kind === 'vrecipe';
  const primaryExportFormat: ExportBundleFormat = isRecipe ? 'vrecipe' : 'vlayer';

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
      data-layer-kind={kind}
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
            <Badge
              variant={isRecipe ? 'success' : 'muted'}
              data-layer-kind-badge={kind}
              className="gap-1"
            >
              {isRecipe ? (
                <Play className="h-3 w-3" aria-hidden="true" />
              ) : (
                <Package className="h-3 w-3" aria-hidden="true" />
              )}
              <span>
                {formatFluentMessage(
                  l10n,
                  isRecipe ? 'library-badge-vrecipe' : 'library-badge-vlayer',
                )}
              </span>
            </Badge>
          </div>
        </div>

        {/* Folder & #Tag Metadata Strip */}
        {(layer.folder !== undefined || (layer.tags !== undefined && layer.tags.length > 0)) && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            {layer.folder !== undefined && (
              <button
                type="button"
                data-layer-folder={layer.folder}
                onClick={() => {
                  if (layer.folder !== undefined) {
                    onSelectFolder(layer.folder);
                  }
                }}
                className="inline-flex items-center gap-1 rounded-md border border-border-subtle bg-surface-canvas px-1.5 py-0.5 font-mono text-[11px] text-fg-secondary transition-colors hover:border-accent-primary/60 hover:text-fg-primary cursor-pointer"
              >
                <Folder className="h-3 w-3 text-accent-primary" aria-hidden="true" />
                <span>
                  {formatFluentMessage(l10n, 'library-folder-badge', { folder: layer.folder })}
                </span>
              </button>
            )}
            {layer.tags?.map((tag) => {
              const selected = activeTags.includes(tag);
              return (
                <button
                  key={tag}
                  type="button"
                  data-layer-tag={tag}
                  aria-pressed={selected}
                  onClick={() => onToggleTag(tag)}
                  className={cn(
                    'inline-flex items-center rounded-md border px-1.5 py-0.5 text-[11px] transition-colors cursor-pointer',
                    selected
                      ? 'border-accent-primary bg-accent-primary/15 font-medium text-accent-primary'
                      : 'border-border-subtle bg-surface-canvas text-fg-muted hover:border-border-strong hover:text-fg-primary',
                  )}
                >
                  {formatFluentMessage(l10n, 'library-tag-badge', { tag })}
                </button>
              );
            })}
          </div>
        )}
      </CardHeader>

      <CardContent className="space-y-3">
        {previewProse !== undefined && (
          <p className="line-clamp-3 text-xs leading-relaxed text-fg-secondary">{previewProse}</p>
        )}

        {/* 4-Primitive Geometric Signature Strip + Tier-1 Sandbox Badges */}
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
          {primitives.counts.scriptsUpsert > 0 && (
            <Badge variant="accent" className="font-mono text-[11px]">
              {formatFluentMessage(l10n, 'library-prim-scripts', {
                count: primitives.counts.scriptsUpsert,
              })}
            </Badge>
          )}
          {primitives.counts.tablesUpsert > 0 && (
            <Badge variant="muted" className="font-mono text-[11px]">
              {formatFluentMessage(l10n, 'library-prim-tables', {
                count: primitives.counts.tablesUpsert,
              })}
            </Badge>
          )}
          {primitives.hasSandboxUi && (
            <Badge variant="accent" className="text-[11px]">
              {formatFluentMessage(l10n, 'library-prim-sandbox-ui')}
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

        {isRecipe && foldedOpenings.length > 1 && (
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
            variant={isRecipe ? 'secondary' : 'default'}
            size="sm"
            onClick={() => onEditLayer(layer.id)}
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'library-action-edit-layer')}</span>
          </Button>

          <Button variant="outline" size="sm" onClick={() => onPushToStack(layer.id)}>
            <Layers className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'library-action-push-to-stack')}</span>
          </Button>

          <Button
            variant="ghost"
            size="sm"
            data-move-folder-btn={layer.id}
            disabled={busyId !== null}
            onClick={() => onRequestMoveFolder(layer)}
          >
            <FolderInput className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'library-action-move-folder')}</span>
          </Button>

          <Button
            variant="ghost"
            size="sm"
            data-export-primary={primaryExportFormat}
            disabled={busyId !== null}
            onClick={() => {
              void onExportLayer(layer.id, primaryExportFormat);
            }}
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {formatFluentMessage(
                l10n,
                isRecipe ? 'library-export-vrecipe' : 'library-export-vlayer',
              )}
            </span>
          </Button>

          <Button
            variant="ghost"
            size="sm"
            data-export-poster={layer.id}
            disabled={busyId !== null}
            onClick={() => {
              void onExportLayer(layer.id, 'polyglot-poster');
            }}
          >
            <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'library-export-poster')}</span>
          </Button>

          <Button
            variant="ghost"
            size="icon"
            data-delete-layer={layer.id}
            disabled={busyId !== null}
            aria-label={formatFluentMessage(l10n, 'common-action-delete')}
            onClick={() => {
              void onDeleteLayer(layer.id);
            }}
          >
            <Trash2 className="h-3.5 w-3.5 text-status-danger" aria-hidden="true" />
          </Button>
        </div>

        {isRecipe && (
          <Button
            variant="default"
            size="sm"
            data-launch-layer={layer.id}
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
  const [customFolders, setCustomFolders] = useState<readonly string[]>([]);
  const [folderSelection, setFolderSelection] = useState<LibraryFolderSelection>({ kind: 'all' });
  const [kindFilter, setKindFilter] = useState<LibraryKindFilter>('all');
  const [activeTags, setActiveTags] = useState<readonly string[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [urlImportOpen, setUrlImportOpen] = useState(false);
  const [moveTarget, setMoveTarget] = useState<FolderMoveTarget | null>(null);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [movingFolder, setMovingFolder] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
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
        kind: resolveLayerKind(layer),
        folded,
        primitives: inspectLayerPrimitives(layer),
      };
    });
  }, [layers]);

  const folderTree = useMemo(() => buildFolderTree(layers, customFolders), [layers, customFolders]);

  const catalogTags = useMemo(() => collectCatalogTags(layers), [layers]);

  const scopeMatchesWithoutKind = useMemo(
    () =>
      indexedLayers.filter((item) =>
        matchesKindAndFolderAndTags(item.layer, {
          folder: folderSelection,
          tags: activeTags,
          searchQuery,
        }),
      ),
    [indexedLayers, folderSelection, activeTags, searchQuery],
  );

  const kindCounts = useMemo(() => {
    let vrecipe = 0;
    let vlayer = 0;
    for (const item of scopeMatchesWithoutKind) {
      if (item.kind === 'vrecipe') {
        vrecipe += 1;
      } else {
        vlayer += 1;
      }
    }
    return { all: scopeMatchesWithoutKind.length, vrecipe, vlayer };
  }, [scopeMatchesWithoutKind]);

  const filteredItems = useMemo(
    () =>
      kindFilter === 'all'
        ? scopeMatchesWithoutKind
        : scopeMatchesWithoutKind.filter((item) => item.kind === kindFilter),
    [scopeMatchesWithoutKind, kindFilter],
  );

  const handleToggleTag = (tag: string): void => {
    setActiveTags((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag],
    );
  };

  const handleCreateCustomFolder = (folderPath: string): void => {
    setCustomFolders((prev) => (prev.includes(folderPath) ? prev : [...prev, folderPath]));
  };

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

  const handleExportLayer = async (layerId: LayerId, format: ExportBundleFormat): Promise<void> => {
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

  const handleConfirmMoveFolder = async (
    target: FolderMoveTarget,
    nextFolder: string,
  ): Promise<void> => {
    setMoveError(null);
    setMovingFolder(true);
    try {
      let totalMoved = 0;
      if (target.kind === 'layer') {
        const res = await rpc.call('layers/moveFolder', {
          layerIds: [target.layerId],
          folder: nextFolder,
        });
        if (!res.ok) {
          setMoveError(res.error.message);
          return;
        }
        totalMoved = res.value.updatedCount;
      } else {
        const plan = planFolderSubtreeRename(
          layers,
          target.currentFolder,
          nextFolder.length > 0 ? nextFolder : undefined,
        );
        for (const step of plan) {
          const res = await rpc.call('layers/moveFolder', {
            layerIds: [...step.layerIds],
            folder: step.targetFolder,
          });
          if (!res.ok) {
            setMoveError(res.error.message);
            return;
          }
          totalMoved += res.value.updatedCount;
        }

        // Update local custom empty folders & active selection cleanly
        const oldPrefix = `${target.currentFolder}/`;
        setCustomFolders((prev) => {
          const updated: string[] = [];
          for (const path of prev) {
            if (path === target.currentFolder) {
              if (nextFolder.length > 0 && !updated.includes(nextFolder)) {
                updated.push(nextFolder);
              }
            } else if (path.startsWith(oldPrefix)) {
              const suffix = path.slice(oldPrefix.length);
              const renamed = nextFolder.length > 0 ? `${nextFolder}/${suffix}` : suffix;
              if (!updated.includes(renamed)) {
                updated.push(renamed);
              }
            } else if (!updated.includes(path)) {
              updated.push(path);
            }
          }
          return updated;
        });

        setFolderSelection(
          nextFolder.length > 0 ? { kind: 'folder', path: nextFolder } : { kind: 'root' },
        );
      }

      if (nextFolder.length > 0) {
        handleCreateCustomFolder(nextFolder);
      }
      setMoveTarget(null);
      setStatusNotice(
        formatFluentMessage(l10n, 'library-folder-moved-notice', {
          count: totalMoved,
          folder:
            nextFolder.length > 0
              ? nextFolder
              : formatFluentMessage(l10n, 'library-folder-root-name'),
        }),
      );
      await loadCatalog();
    } finally {
      setMovingFolder(false);
    }
  };

  const handleUrlImported = (info: Readonly<UrlImportSuccessInfo>): void => {
    setStatusNotice(
      info.resolvedRemoteInputsCount > 0
        ? formatFluentMessage(l10n, 'library-url-import-success-with-deps', {
            pkgName: info.packageName,
            version: info.version,
            layers: info.layerCount,
            deps: info.resolvedRemoteInputsCount,
          })
        : formatFluentMessage(l10n, 'library-url-import-success', {
            pkgName: info.packageName,
            version: info.version,
            layers: info.layerCount,
          }),
    );
    void loadCatalog();
  };

  const activeFolderPath = folderSelection.kind === 'folder' ? folderSelection.path : undefined;
  const activeFolderSegments = activeFolderPath !== undefined ? activeFolderPath.split('/') : [];

  const kindOptions: readonly {
    readonly key: LibraryKindFilter;
    readonly labelId: string;
    readonly count: number;
  }[] = [
    { key: 'all', labelId: 'library-kind-filter-all', count: kindCounts.all },
    { key: 'vrecipe', labelId: 'library-kind-filter-vrecipe', count: kindCounts.vrecipe },
    { key: 'vlayer', labelId: 'library-kind-filter-vlayer', count: kindCounts.vlayer },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-surface-canvas p-6 text-fg-primary">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-5">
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
              data-open-url-import="true"
              onClick={() => setUrlImportOpen(true)}
            >
              <CloudDownload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'library-action-url-import')}</span>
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

        {statusNotice !== null && (
          <div
            data-library-status-notice="true"
            className="flex items-center justify-between gap-2 rounded-lg border border-status-success/40 bg-status-success/10 px-3 py-2 text-xs text-status-success"
          >
            <span>{statusNotice}</span>
            <Button
              variant="ghost"
              size="sm"
              className="h-6 px-2"
              onClick={() => setStatusNotice(null)}
            >
              {formatFluentMessage(l10n, 'common-action-close')}
            </Button>
          </div>
        )}

        {errorMessage !== null && (
          <Badge variant="danger">
            {formatFluentMessage(l10n, 'library-error-banner', { message: errorMessage })}
          </Badge>
        )}

        <BundleDropzone store={importStore} />
        <CodeTrustDialog store={importStore} />

        <UrlImportDialog
          open={urlImportOpen}
          onOpenChange={setUrlImportOpen}
          rpc={rpc}
          {...(activeFolderPath !== undefined ? { defaultTargetFolder: activeFolderPath } : {})}
          existingFolders={folderTree.allFolderPaths}
          onImported={handleUrlImported}
          onRequiresCodeTrust={(pending) => {
            importStore.presentPendingTrust(pending);
            void loadCatalog();
          }}
        />

        <MoveFolderDialog
          target={moveTarget}
          existingFolders={folderTree.allFolderPaths}
          busy={movingFolder}
          errorMessage={moveError}
          onOpenChange={(open) => {
            if (!open) {
              setMoveTarget(null);
              setMoveError(null);
            }
          }}
          onConfirm={handleConfirmMoveFolder}
        />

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

        {/* 2-Column IDE File Explorer Layout */}
        <div
          data-library-explorer-grid="true"
          className="grid items-start gap-5 lg:grid-cols-[240px_minmax(0,1fr)]"
        >
          <FolderTreeSidebar
            tree={folderTree}
            selection={folderSelection}
            onSelect={setFolderSelection}
            onCreateFolder={handleCreateCustomFolder}
          />

          <div className="flex min-w-0 flex-col gap-4">
            {/* Folder Breadcrumb + Rename Action */}
            {activeFolderPath !== undefined && (
              <div
                data-library-folder-breadcrumb="true"
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-panel px-3 py-2 text-xs"
              >
                <div className="flex flex-wrap items-center gap-1 text-fg-secondary">
                  <button
                    type="button"
                    onClick={() => setFolderSelection({ kind: 'all' })}
                    className="hover:text-fg-primary cursor-pointer"
                  >
                    {formatFluentMessage(l10n, 'library-folder-all')}
                  </button>
                  {activeFolderSegments.map((seg, idx) => {
                    const segPath = activeFolderSegments.slice(0, idx + 1).join('/');
                    const isLast = idx === activeFolderSegments.length - 1;
                    return (
                      <span key={segPath} className="inline-flex items-center gap-1">
                        <ChevronRight className="h-3 w-3 text-fg-muted" aria-hidden="true" />
                        <button
                          type="button"
                          onClick={() => setFolderSelection({ kind: 'folder', path: segPath })}
                          className={cn(
                            'cursor-pointer',
                            isLast
                              ? 'font-semibold text-fg-primary'
                              : 'text-fg-secondary hover:text-fg-primary',
                          )}
                        >
                          {seg}
                        </button>
                      </span>
                    );
                  })}
                </div>

                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 px-2.5 text-xs"
                  data-rename-folder-btn="true"
                  onClick={() => {
                    const subtreeCount = planFolderSubtreeRename(
                      layers,
                      activeFolderPath,
                      activeFolderPath,
                    ).reduce((sum, item) => sum + item.layerIds.length, 0);
                    setMoveError(null);
                    setMoveTarget({
                      kind: 'rename-folder',
                      currentFolder: activeFolderPath,
                      itemCount: subtreeCount,
                    });
                  }}
                >
                  <FolderPen className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'library-folder-rename-btn')}</span>
                </Button>
              </div>
            )}

            {/* Top Toolbar: Kind Segmented Filter + Search */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div data-library-kind-filter="true" className="flex flex-wrap items-center gap-1.5">
                {kindOptions.map((opt) => {
                  const active = kindFilter === opt.key;
                  return (
                    <Button
                      key={opt.key}
                      variant={active ? 'default' : 'secondary'}
                      size="sm"
                      data-library-kind-option={opt.key}
                      aria-pressed={active}
                      onClick={() => setKindFilter(opt.key)}
                    >
                      {opt.key === 'vrecipe' && <Play className="h-3.5 w-3.5" aria-hidden="true" />}
                      {opt.key === 'vlayer' && (
                        <Package className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>{formatFluentMessage(l10n, opt.labelId, { count: opt.count })}</span>
                    </Button>
                  );
                })}
              </div>

              <div className="relative w-full sm:w-64">
                <Search
                  className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-fg-muted"
                  aria-hidden="true"
                />
                <Input
                  value={searchQuery}
                  data-library-search-input="true"
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder={formatFluentAttribute(l10n, 'library-search-input', 'placeholder')}
                  aria-label={formatFluentAttribute(l10n, 'library-search-input', 'aria-label')}
                  className="h-9 pl-8 text-xs"
                />
              </div>
            </div>

            {/* Dynamic #Tag Multi-Filter Bar */}
            {catalogTags.length > 0 && (
              <div
                data-library-tag-bar="true"
                className="flex flex-wrap items-center gap-1.5 rounded-lg border border-border-subtle bg-surface-panel px-3 py-2 text-xs"
              >
                <span className="inline-flex items-center gap-1 pr-1 text-[11px] font-medium text-fg-muted">
                  <Hash className="h-3 w-3" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'library-tag-bar-heading')}</span>
                </span>
                {catalogTags.map((entry) => {
                  const active = activeTags.includes(entry.tag);
                  return (
                    <button
                      key={entry.tag}
                      type="button"
                      data-library-tag={entry.tag}
                      aria-pressed={active}
                      onClick={() => handleToggleTag(entry.tag)}
                      className={cn(
                        'inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] transition-colors cursor-pointer',
                        active
                          ? 'border-accent-primary bg-accent-primary text-accent-foreground font-medium'
                          : 'border-border-subtle bg-surface-canvas text-fg-secondary hover:border-border-strong hover:text-fg-primary',
                      )}
                    >
                      {formatFluentMessage(l10n, 'library-tag-chip', {
                        tag: entry.tag,
                        count: entry.count,
                      })}
                    </button>
                  );
                })}
                {activeTags.length > 0 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="ml-auto h-6 px-2 text-[11px]"
                    onClick={() => setActiveTags([])}
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                    <span>{formatFluentMessage(l10n, 'library-tag-clear-all')}</span>
                  </Button>
                )}
              </div>
            )}

            {/* Filtered Cards Grid */}
            {filteredItems.length === 0 ? (
              <p className="rounded-xl border border-border-subtle bg-surface-panel p-6 text-center text-sm text-fg-muted">
                {formatFluentMessage(l10n, 'library-empty-layers')}
              </p>
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {filteredItems.map((item) => (
                  <LibraryLayerCard
                    key={item.layer.id}
                    item={item}
                    busyId={busyId}
                    selectedOpeningId={selectedOpenings[item.layer.id] ?? ''}
                    activeTags={activeTags}
                    onToggleTag={handleToggleTag}
                    onSelectFolder={(folderPath) =>
                      setFolderSelection({ kind: 'folder', path: folderPath })
                    }
                    onSelectOpening={(layerId, openingId) =>
                      setSelectedOpenings((prev) => ({ ...prev, [layerId]: openingId }))
                    }
                    onStartExperience={async (layerId, openingId) => {
                      await launchLayersSession([layerId], layerId, openingId);
                    }}
                    onEditLayer={handleEditLayer}
                    onPushToStack={handlePushToStack}
                    onRequestMoveFolder={(layer) => {
                      setMoveError(null);
                      setMoveTarget({
                        kind: 'layer',
                        layerId: layer.id,
                        layerTitle: layer.title,
                        ...(layer.folder !== undefined ? { currentFolder: layer.folder } : {}),
                      });
                    }}
                    onExportLayer={handleExportLayer}
                    onDeleteLayer={handleDeleteLayer}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
