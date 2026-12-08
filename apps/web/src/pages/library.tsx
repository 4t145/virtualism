import { useLocalization } from '@fluent/react';
import type { AssetCatalogSnapshot, OverlayId, ScenarioDef } from '@virtualism/shared';
import {
  BookOpen,
  Download,
  Image as ImageIcon,
  Layers,
  Play,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Users,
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

export function LibraryPage() {
  const { l10n } = useLocalization();
  const { rpc, setActiveSessionId, setActivePanel } = useTavernShell();

  const [catalog, setCatalog] = useState<AssetCatalogSnapshot>(EMPTY_CATALOG);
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
        const res = await rpc.call('assets/list', {}, signal);
        if (res.ok) {
          setCatalog(res.value);
        } else {
          setErrorMessage(res.error.message);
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
    targetKind: 'world' | 'character' | 'scenario',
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

        <Tabs defaultValue="scenarios">
          <TabsList>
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
