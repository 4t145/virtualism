import type {
  BundleInfo,
  MarketIndexSummary,
  MarketListingEntry,
} from '@deepseek-ai/dsh-api-remotes/client';
import { useLocalization } from '@fluent/react';
import { Download, Globe, Package, Plus, RefreshCw, Search, Store, Trash2, X } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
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
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  useTavernShell,
} from '../../../shared/ui.ts';
import {
  type DownloadedBundlePayload,
  fetchRemoteBundleAsImportInput,
  fetchStaticMarketFeed,
  loadStoredStaticFeedUrls,
  parseHttpFeedUrl,
  type StaticMarketBundleItem,
  type StaticMarketFeed,
  saveStoredStaticFeedUrls,
} from '../model/static-feed.ts';

export type PluginMarketTabId = 'installed' | 'discover' | 'feeds';

export interface PluginMarketWorkspaceProps {
  readonly defaultTab?: PluginMarketTabId;
  readonly refreshVersion?: number;
  readonly showRefreshButton?: boolean;
  readonly importFeedback?: ReactNode;
  readonly onImportDownloadedBundle: (
    payload: Readonly<DownloadedBundlePayload>,
    itemName: string,
  ) => Promise<void>;
  readonly className?: string;
}

function resolveLocalizedValue(
  text: string | Readonly<Record<string, string>> | undefined,
  locale: string,
): string | undefined {
  if (text === undefined) {
    return undefined;
  }
  if (typeof text === 'string') {
    return text;
  }
  const shortCode = locale.toLowerCase().startsWith('zh') ? 'zh' : 'en';
  return text[shortCode] ?? text['en'] ?? Object.values(text)[0];
}

const MARKET_UNAVAILABLE_CODES: ReadonlySet<string> = new Set([
  'gateway/invocation-unavailable',
  'gateway/method-unavailable',
  'gateway/service-unavailable',
  'gateway/definition-unavailable',
  'gateway/lookup-not-found',
  'gateway/lookup-unavailable',
  'gateway/context-not-found',
  'gateway/context-unavailable',
  'gateway/not-found',
  'http/404',
  'NOT_FOUND',
]);

const MARKET_UNAVAILABLE_MESSAGE_PATTERN =
  /\b404\b|not\s+found|no\s+active\s+remote\s+method|unmounted|unavailable/i;

function isUnavailableMarketFailure(error: unknown, bundlesSucceeded: boolean): boolean {
  if (typeof error === 'object' && error !== null) {
    const code = Reflect.get(error, 'code');
    if (typeof code === 'string' && MARKET_UNAVAILABLE_CODES.has(code)) {
      return true;
    }
    const status = Reflect.get(error, 'status');
    const statusCode = Reflect.get(error, 'statusCode');
    if (status === 404 || statusCode === 404) {
      return true;
    }
    const message = Reflect.get(error, 'message');
    if (
      typeof message === 'string' &&
      (MARKET_UNAVAILABLE_MESSAGE_PATTERN.test(message) ||
        (bundlesSucceeded && code === 'gateway/internal'))
    ) {
      return true;
    }
  }
  const text = error instanceof Error ? error.message : String(error);
  return MARKET_UNAVAILABLE_MESSAGE_PATTERN.test(text);
}

function isPluginMarketTabId(value: string): value is PluginMarketTabId {
  return value === 'installed' || value === 'discover' || value === 'feeds';
}

function staticKindLabelKey(kind: StaticMarketBundleItem['kind']): string {
  switch (kind) {
    case 'code-plugin':
      return 'market-static-kind-code-plugin';
    case 'poster':
      return 'market-static-kind-poster';
    default:
      return 'market-static-kind-data-pack';
  }
}

export function PluginMarketWorkspace({
  defaultTab = 'installed',
  refreshVersion = 0,
  showRefreshButton = true,
  importFeedback,
  onImportDownloadedBundle,
  className,
}: PluginMarketWorkspaceProps) {
  const { l10n } = useLocalization();
  const { remote, i18n } = useTavernShell();
  const activeLocale = i18n.getSnapshot().locale;

  const [activeTab, setActiveTab] = useState<PluginMarketTabId>(defaultTab);
  const [marketAvailable, setMarketAvailable] = useState(true);
  const [indexes, setIndexes] = useState<readonly MarketIndexSummary[]>([]);
  const [selectedIndexUrl, setSelectedIndexUrl] = useState<string>('');
  const [newIndexUrl, setNewIndexUrl] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [entries, setEntries] = useState<readonly MarketListingEntry[]>([]);
  const [bundles, setBundles] = useState<readonly BundleInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [staticFeedUrls, setStaticFeedUrls] = useState<readonly string[]>(() =>
    loadStoredStaticFeedUrls(),
  );
  const [selectedStaticFeedUrl, setSelectedStaticFeedUrl] = useState<string>(
    () => loadStoredStaticFeedUrls()[0] ?? '',
  );
  const [newStaticFeedUrl, setNewStaticFeedUrl] = useState('');
  const [activeStaticFeed, setActiveStaticFeed] = useState<StaticMarketFeed | null>(null);
  const [staticFeedLoading, setStaticFeedLoading] = useState(false);

  const loadStaticFeed = useCallback(async (url: string, signal?: AbortSignal): Promise<void> => {
    if (url.length === 0) {
      setActiveStaticFeed(null);
      return;
    }
    setStaticFeedLoading(true);
    setErrorMessage(null);
    try {
      const res = await fetchStaticMarketFeed(url, globalThis.fetch, signal);
      if (res.ok) {
        setActiveStaticFeed(res.value);
      } else {
        setActiveStaticFeed(null);
        setErrorMessage(res.error.message);
      }
    } finally {
      setStaticFeedLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedStaticFeedUrl.length === 0) {
      setActiveStaticFeed(null);
      return;
    }
    const controller = new AbortController();
    void loadStaticFeed(selectedStaticFeedUrl, controller.signal);
    return () => {
      controller.abort();
    };
  }, [selectedStaticFeedUrl, loadStaticFeed]);

  const loadAll = useCallback(async (): Promise<void> => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const pmNs: unknown = Reflect.get(remote, 'pluginManager');
      const marketNs: unknown = Reflect.get(remote, 'pluginMarket');
      const hasListBundles =
        typeof pmNs === 'object' &&
        pmNs !== null &&
        typeof Reflect.get(pmNs, 'listBundles') === 'function';
      const hasListIndexes =
        typeof marketNs === 'object' &&
        marketNs !== null &&
        typeof Reflect.get(marketNs, 'listIndexes') === 'function';

      const [bundlesRes, indexesOutcome] = await Promise.all([
        hasListBundles ? remote.pluginManager.listBundles() : Promise.resolve(null),
        hasListIndexes
          ? Promise.resolve()
              .then(() => remote.pluginMarket.listIndexes())
              .then(
                (res) => ({ kind: 'result' as const, res }),
                (err: unknown) => ({ kind: 'thrown' as const, err }),
              )
          : Promise.resolve(null),
      ]);

      let nextError: string | null = null;
      const bundlesSucceeded = bundlesRes?.ok === true;
      if (bundlesRes !== null) {
        if (bundlesRes.ok) {
          setBundles(bundlesRes.value);
        } else {
          nextError = bundlesRes.error.message;
        }
      }

      if (!hasListIndexes || indexesOutcome === null) {
        setMarketAvailable(false);
        setIndexes([]);
        setSelectedIndexUrl('');
      } else if (indexesOutcome.kind === 'thrown') {
        if (bundlesSucceeded || isUnavailableMarketFailure(indexesOutcome.err, bundlesSucceeded)) {
          setMarketAvailable(false);
          setIndexes([]);
          setSelectedIndexUrl('');
        } else {
          nextError ??=
            indexesOutcome.err instanceof Error
              ? indexesOutcome.err.message
              : String(indexesOutcome.err);
        }
      } else {
        const indexesRes = indexesOutcome.res;
        if (indexesRes.ok) {
          setMarketAvailable(true);
          setIndexes(indexesRes.value);
          const firstUrl = indexesRes.value[0]?.url;
          if (firstUrl !== undefined) {
            setSelectedIndexUrl((prev) => (prev.length === 0 ? firstUrl : prev));
          }
        } else if (isUnavailableMarketFailure(indexesRes.error, bundlesSucceeded)) {
          setMarketAvailable(false);
          setIndexes([]);
          setSelectedIndexUrl('');
        } else {
          setMarketAvailable(true);
          nextError ??= indexesRes.error.message;
        }
      }

      if (nextError !== null) {
        setErrorMessage(nextError);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [remote]);

  const runSearch = useCallback(
    async (url: string, queryText: string): Promise<void> => {
      if (url.length === 0) {
        setEntries([]);
        return;
      }
      setLoading(true);
      setErrorMessage(null);
      try {
        const res = await remote.pluginMarket.search(url, {
          ...(queryText.trim().length > 0 ? { text: queryText.trim() } : {}),
          sort: queryText.trim().length > 0 ? { kind: 'relevance' } : { kind: 'index' },
          offset: 0,
          limit: 30,
        });
        if (res.ok) {
          setEntries(res.value.entries);
        } else {
          setErrorMessage(res.error.message);
        }
      } finally {
        setLoading(false);
      }
    },
    [remote],
  );

  useEffect(() => {
    void refreshVersion;
    void loadAll();
  }, [loadAll, refreshVersion]);

  useEffect(() => {
    if (selectedIndexUrl.length > 0) {
      void runSearch(selectedIndexUrl, '');
    }
  }, [selectedIndexUrl, runSearch]);

  const handleAddStaticFeed = async (): Promise<void> => {
    const safeUrl = parseHttpFeedUrl(newStaticFeedUrl);
    if (safeUrl === undefined) {
      setErrorMessage('INVALID_FEED_URL');
      return;
    }
    const nextUrls = [...new Set([...staticFeedUrls, safeUrl])];
    setStaticFeedUrls(nextUrls);
    saveStoredStaticFeedUrls(nextUrls);
    setNewStaticFeedUrl('');
    setSelectedStaticFeedUrl(safeUrl);
    await loadStaticFeed(safeUrl);
  };

  const handleRemoveStaticFeed = (url: string): void => {
    const nextUrls = staticFeedUrls.filter((entry) => entry !== url);
    setStaticFeedUrls(nextUrls);
    saveStoredStaticFeedUrls(nextUrls);
    if (selectedStaticFeedUrl === url) {
      setSelectedStaticFeedUrl(nextUrls[0] ?? '');
    }
  };

  const handleImportStaticBundle = async (item: StaticMarketBundleItem): Promise<void> => {
    setBusyKey(item.id);
    setErrorMessage(null);
    try {
      const downloaded = await fetchRemoteBundleAsImportInput(item);
      if (!downloaded.ok) {
        setErrorMessage(downloaded.error.message);
        return;
      }
      await onImportDownloadedBundle(downloaded.value, item.name);
    } finally {
      setBusyKey(null);
    }
  };

  const handleAddIndex = async (): Promise<void> => {
    const trimmed = newIndexUrl.trim();
    if (trimmed.length === 0) {
      return;
    }
    setBusyKey('add-index');
    setErrorMessage(null);
    try {
      const nextUrls = [...new Set([...indexes.map((idx) => idx.url), trimmed])];
      const res = await remote.pluginMarket.setIndexes(nextUrls);
      if (res.ok) {
        setNewIndexUrl('');
        setSelectedIndexUrl(trimmed);
        await loadAll();
      } else {
        setErrorMessage(res.error.message);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleInstallEntry = async (entry: MarketListingEntry): Promise<void> => {
    const targetVersion =
      entry.versions.find((v) => v.version === entry.defaultVersion) ?? entry.versions[0];
    if (targetVersion === undefined) {
      return;
    }
    setBusyKey(entry.name);
    setErrorMessage(null);
    try {
      const res = await remote.pluginManager.installBundle(targetVersion.install.spec);
      if (res.ok) {
        await loadAll();
        if (selectedIndexUrl.length > 0) {
          await runSearch(selectedIndexUrl, searchQuery);
        }
      } else {
        setErrorMessage(res.error.message);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleBundle = async (bundle: BundleInfo, enabled: boolean): Promise<void> => {
    setBusyKey(bundle.name);
    setErrorMessage(null);
    try {
      const res = await remote.pluginManager.setBundleEnabled(bundle.name, enabled);
      if (res.ok) {
        await loadAll();
      } else {
        setErrorMessage(res.error.message);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleRemoveBundle = async (bundle: BundleInfo): Promise<void> => {
    setBusyKey(bundle.name);
    setErrorMessage(null);
    try {
      const res = await remote.pluginManager.removeBundle(bundle.name);
      if (res.ok) {
        await loadAll();
      } else {
        setErrorMessage(res.error.message);
      }
    } finally {
      setBusyKey(null);
    }
  };

  const effectiveTab: PluginMarketTabId =
    !marketAvailable && activeTab === 'discover' ? 'installed' : activeTab;

  return (
    <div className={cn('min-w-0 space-y-4', className)}>
      {errorMessage !== null && (
        <div className="rounded-lg border border-status-danger/40 bg-status-danger/10 px-3.5 py-2.5 text-xs font-medium break-words text-status-danger">
          {formatFluentMessage(l10n, 'market-error-banner', { message: errorMessage })}
        </div>
      )}

      {importFeedback}

      <Tabs
        value={effectiveTab}
        onValueChange={(value) => {
          if (isPluginMarketTabId(value)) {
            setActiveTab(value);
          }
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <TabsList>
            <TabsTrigger value="installed">
              <Package className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {formatFluentMessage(l10n, 'market-tab-installed', { count: bundles.length })}
              </span>
            </TabsTrigger>
            {marketAvailable && (
              <TabsTrigger value="discover">
                <Store className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'market-tab-discover')}</span>
              </TabsTrigger>
            )}
            <TabsTrigger value="feeds">
              <Globe className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'market-tab-feeds')}</span>
            </TabsTrigger>
          </TabsList>

          {showRefreshButton && (
            <Button
              variant="secondary"
              size="sm"
              className="shrink-0 whitespace-nowrap"
              disabled={loading}
              onClick={() => {
                void loadAll();
              }}
            >
              <RefreshCw
                className={loading ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'}
                aria-hidden="true"
              />
              <span>{formatFluentMessage(l10n, 'common-action-refresh')}</span>
            </Button>
          )}
        </div>

        <TabsContent value="installed">
          {bundles.length === 0 ? (
            <p className="rounded-xl border border-border-subtle bg-surface-panel p-6 text-center text-sm text-fg-muted">
              {formatFluentMessage(l10n, 'market-bundles-empty')}
            </p>
          ) : (
            <div className="space-y-3">
              {bundles.map((bundle) => (
                <Card key={bundle.name}>
                  <CardHeader className="flex-row items-center justify-between gap-4">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <CardTitle className="truncate">{bundle.name}</CardTitle>
                        {bundle.version !== undefined && (
                          <Badge variant="muted">{bundle.version}</Badge>
                        )}
                        {bundle.official && (
                          <Badge variant="accent">
                            {formatFluentMessage(l10n, 'market-bundle-official')}
                          </Badge>
                        )}
                        <Badge variant={bundle.enabled ? 'success' : 'muted'}>
                          {formatFluentMessage(
                            l10n,
                            bundle.enabled ? 'market-bundle-enabled' : 'market-bundle-disabled',
                          )}
                        </Badge>
                      </div>
                      {bundle.description !== undefined && (
                        <CardDescription>{bundle.description}</CardDescription>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-3">
                      <Switch
                        checked={bundle.enabled}
                        disabled={busyKey !== null || bundle.readOnlyReason !== undefined}
                        aria-label={bundle.name}
                        onCheckedChange={(checked) => {
                          void handleToggleBundle(bundle, checked);
                        }}
                      />
                      {bundle.removable && (
                        <Button
                          variant="ghost"
                          size="icon"
                          disabled={busyKey !== null}
                          aria-label={formatFluentMessage(l10n, 'common-action-remove')}
                          onClick={() => {
                            void handleRemoveBundle(bundle);
                          }}
                        >
                          <Trash2 className="h-4 w-4 text-status-danger" aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  </CardHeader>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        {marketAvailable && (
          <TabsContent value="discover" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>{formatFluentMessage(l10n, 'market-sources-heading')}</CardTitle>
                <CardDescription>
                  {formatFluentMessage(l10n, 'market-sources-description')}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex min-w-0 items-center gap-2">
                  <Input
                    className="min-w-0 flex-1"
                    value={newIndexUrl}
                    onChange={(event) => setNewIndexUrl(event.target.value)}
                    placeholder={formatFluentAttribute(l10n, 'market-source-input', 'placeholder')}
                    aria-label={formatFluentAttribute(l10n, 'market-source-input', 'aria-label')}
                  />
                  <Button
                    variant="secondary"
                    className="h-9 shrink-0 whitespace-nowrap"
                    disabled={busyKey !== null || newIndexUrl.trim().length === 0}
                    onClick={() => {
                      void handleAddIndex();
                    }}
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>{formatFluentMessage(l10n, 'market-source-add')}</span>
                  </Button>
                </div>

                {indexes.length === 0 ? (
                  <p className="text-xs text-fg-muted">
                    {formatFluentMessage(l10n, 'market-sources-empty')}
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {indexes.map((idx) => {
                      const label = resolveLocalizedValue(idx.title, activeLocale) ?? idx.url;
                      return (
                        <Button
                          key={idx.url}
                          variant={selectedIndexUrl === idx.url ? 'default' : 'outline'}
                          size="sm"
                          title={idx.url}
                          className="max-w-[20rem] truncate sm:max-w-[28rem]"
                          onClick={() => setSelectedIndexUrl(idx.url)}
                        >
                          <span className="min-w-0 truncate">{label}</span>
                        </Button>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>

            {selectedIndexUrl.length > 0 && (
              <div className="flex min-w-0 items-center gap-2">
                <Input
                  className="min-w-0 flex-1"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder={formatFluentAttribute(l10n, 'market-search-input', 'placeholder')}
                  aria-label={formatFluentAttribute(l10n, 'market-search-input', 'aria-label')}
                />
                <Button
                  variant="default"
                  className="h-9 shrink-0 whitespace-nowrap"
                  disabled={loading}
                  onClick={() => {
                    void runSearch(selectedIndexUrl, searchQuery);
                  }}
                >
                  <Search className="h-4 w-4" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'market-search-action')}</span>
                </Button>
              </div>
            )}

            {entries.length === 0 ? (
              <p className="rounded-xl border border-border-subtle bg-surface-panel p-6 text-center text-sm text-fg-muted">
                {formatFluentMessage(l10n, 'market-results-empty')}
              </p>
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {entries.map((entry) => {
                  const title = resolveLocalizedValue(entry.title, activeLocale) ?? entry.name;
                  const description = resolveLocalizedValue(entry.description, activeLocale);
                  const status = entry.installation.status;
                  return (
                    <Card key={entry.name} className="flex min-w-0 flex-col justify-between">
                      <CardHeader>
                        <div className="flex items-start justify-between gap-2">
                          <CardTitle className="min-w-0 truncate">{title}</CardTitle>
                          {status === 'installed' && (
                            <Badge variant="success">
                              {formatFluentMessage(l10n, 'market-status-installed')}
                            </Badge>
                          )}
                          {status === 'provided' && (
                            <Badge variant="muted">
                              {formatFluentMessage(l10n, 'market-status-provided')}
                            </Badge>
                          )}
                          {status === 'update-available' && (
                            <Badge variant="accent">
                              {formatFluentMessage(l10n, 'market-status-update')}
                            </Badge>
                          )}
                        </div>
                        <CardDescription className="truncate">
                          {entry.name}
                          {entry.defaultVersion !== undefined ? ` · v${entry.defaultVersion}` : ''}
                        </CardDescription>
                      </CardHeader>
                      {description !== undefined && (
                        <CardContent>
                          <p className="text-xs text-fg-secondary">{description}</p>
                        </CardContent>
                      )}
                      <CardFooter>
                        <Button
                          variant="default"
                          size="sm"
                          className="shrink-0 whitespace-nowrap"
                          disabled={
                            busyKey !== null || status === 'installed' || status === 'provided'
                          }
                          onClick={() => {
                            void handleInstallEntry(entry);
                          }}
                        >
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{formatFluentMessage(l10n, 'common-action-install')}</span>
                        </Button>
                      </CardFooter>
                    </Card>
                  );
                })}
              </div>
            )}
          </TabsContent>
        )}

        <TabsContent value="feeds" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>{formatFluentMessage(l10n, 'market-static-heading')}</CardTitle>
              <CardDescription>
                {formatFluentMessage(l10n, 'market-static-description')}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex min-w-0 items-center gap-2">
                <Input
                  className="min-w-0 flex-1"
                  value={newStaticFeedUrl}
                  onChange={(event) => setNewStaticFeedUrl(event.target.value)}
                  placeholder={formatFluentAttribute(l10n, 'market-static-input', 'placeholder')}
                  aria-label={formatFluentAttribute(l10n, 'market-static-input', 'aria-label')}
                />
                <Button
                  variant="secondary"
                  className="h-9 shrink-0 whitespace-nowrap"
                  disabled={staticFeedLoading || newStaticFeedUrl.trim().length === 0}
                  onClick={() => {
                    void handleAddStaticFeed();
                  }}
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'market-static-add')}</span>
                </Button>
              </div>

              {staticFeedUrls.length === 0 ? (
                <p className="text-xs text-fg-muted">
                  {formatFluentMessage(l10n, 'market-static-empty')}
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {staticFeedUrls.map((url) => (
                    <div key={url} className="inline-flex min-w-0 max-w-full items-center gap-1">
                      <Button
                        variant={selectedStaticFeedUrl === url ? 'default' : 'outline'}
                        size="sm"
                        title={url}
                        className="max-w-[20rem] truncate sm:max-w-[28rem]"
                        onClick={() => setSelectedStaticFeedUrl(url)}
                      >
                        <span className="min-w-0 truncate">{url}</span>
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="shrink-0"
                        aria-label={formatFluentAttribute(
                          l10n,
                          'market-static-remove-feed',
                          'aria-label',
                          { url },
                        )}
                        onClick={() => handleRemoveStaticFeed(url)}
                      >
                        <X className="h-3.5 w-3.5 text-fg-muted" aria-hidden="true" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {staticFeedLoading && (
            <p className="text-xs text-fg-muted">
              {formatFluentMessage(l10n, 'common-action-loading')}
            </p>
          )}

          {activeStaticFeed !== null && (
            <div className="space-y-3">
              <div className="space-y-0.5">
                <h3 className="text-sm font-semibold text-fg-primary">{activeStaticFeed.title}</h3>
                {activeStaticFeed.description !== undefined && (
                  <p className="text-xs text-fg-secondary">{activeStaticFeed.description}</p>
                )}
              </div>

              {activeStaticFeed.bundles.length === 0 ? (
                <p className="rounded-xl border border-border-subtle bg-surface-panel p-6 text-center text-sm text-fg-muted">
                  {formatFluentMessage(l10n, 'market-static-bundles-empty')}
                </p>
              ) : (
                <div className="grid gap-4 md:grid-cols-2">
                  {activeStaticFeed.bundles.map((item) => {
                    const isImportingThis = busyKey === item.id;
                    return (
                      <Card key={item.id} className="flex min-w-0 flex-col justify-between">
                        <CardHeader>
                          <div className="flex items-start justify-between gap-2">
                            <CardTitle className="min-w-0 truncate">{item.name}</CardTitle>
                            <Badge variant={item.kind === 'code-plugin' ? 'warning' : 'accent'}>
                              {formatFluentMessage(l10n, staticKindLabelKey(item.kind))}
                            </Badge>
                          </div>
                          <CardDescription className="truncate">
                            {item.version}
                            {item.author !== undefined
                              ? ` · ${formatFluentMessage(l10n, 'market-static-author', { author: item.author })}`
                              : ''}
                          </CardDescription>
                        </CardHeader>
                        {item.description !== undefined && (
                          <CardContent>
                            <p className="text-xs text-fg-secondary">{item.description}</p>
                          </CardContent>
                        )}
                        <CardFooter>
                          <Button
                            variant="default"
                            size="sm"
                            className="shrink-0 whitespace-nowrap"
                            disabled={busyKey !== null}
                            onClick={() => {
                              void handleImportStaticBundle(item);
                            }}
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              {formatFluentMessage(
                                l10n,
                                isImportingThis
                                  ? 'market-static-importing'
                                  : 'market-static-import-action',
                              )}
                            </span>
                          </Button>
                        </CardFooter>
                      </Card>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
