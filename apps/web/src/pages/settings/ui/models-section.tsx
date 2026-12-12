import type { LlmDiscoveredModel } from '@deepseek-ai/dsh-api-remotes/client';
import { useLocalization } from '@fluent/react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Cpu,
  ExternalLink,
  Globe,
  LogIn,
  LogOut,
  Plus,
  Search,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  cn,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../shared/ui.ts';
import {
  type CustomWireProtocol,
  defaultProtocolForProvider,
  deriveDefaultCredentialRef,
  isCustomWireProtocol,
  isValidCustomRouteId,
  type ProviderDirectoryRow,
  parseModelIdList,
  SUPPORTED_CUSTOM_PROTOCOLS,
} from '../model/provider-directory.ts';
import type { ProviderEditorDraft, SettingsModelsProps } from '../model/settings-types.ts';

const FEATURED_VISIBLE_FLOOR = 12;

function protocolLabelMessageId(protocol: CustomWireProtocol): string {
  switch (protocol) {
    case 'google-generative-ai':
      return 'settings-custom-protocol-google';
    case 'openai-completions':
      return 'settings-custom-protocol-openai-completions';
    case 'openai-responses':
      return 'settings-custom-protocol-openai-responses';
    case 'anthropic-messages':
      return 'settings-custom-protocol-anthropic';
  }
}

function createDraftFromRow(row: ProviderDirectoryRow): ProviderEditorDraft {
  const existingApi = row.profile.api;
  const api: CustomWireProtocol =
    existingApi !== undefined && isCustomWireProtocol(existingApi)
      ? existingApi
      : defaultProtocolForProvider(row.provider);
  return {
    credentialRef: row.credentialRef,
    secretValue: '',
    baseURL: row.profile.baseURL ?? '',
    modelIdsText: row.profile.modelIds.join(', '),
    api,
  };
}

export function ModelsSection({
  busy,
  settingsReadOnly,
  modelCatalog,
  accountState,
  directoryRows,
  onSelectDefaultModel,
  onSignIn,
  onSignOut,
  onSaveProviderRoute,
  onDisableProviderRoute,
  onDiscoverProviderModels,
  onDiscoverCustomGateway,
  onAddCustomGateway,
}: SettingsModelsProps) {
  const { l10n } = useLocalization();

  const [providerSearch, setProviderSearch] = useState('');
  const [showAllProviders, setShowAllProviders] = useState(false);
  const [expandedProviderId, setExpandedProviderId] = useState<string | null>(null);
  const [providerDrafts, setProviderDrafts] = useState<
    Readonly<Record<string, ProviderEditorDraft>>
  >({});
  const [discoveredByProvider, setDiscoveredByProvider] = useState<
    Readonly<Record<string, readonly LlmDiscoveredModel[]>>
  >({});

  const [customRouteId, setCustomRouteId] = useState('');
  const [customDisplayName, setCustomDisplayName] = useState('');
  const [customProtocol, setCustomProtocol] = useState<CustomWireProtocol>('openai-completions');
  const [customBaseUrl, setCustomBaseUrl] = useState('');
  const [customCredRef, setCustomCredRef] = useState('');
  const [customSecret, setCustomSecret] = useState('');
  const [customModelsText, setCustomModelsText] = useState('');
  const [customDiscovered, setCustomDiscovered] = useState<readonly LlmDiscoveredModel[]>([]);

  const activeProviderCount = useMemo(
    () => directoryRows.filter((row) => row.active).length,
    [directoryRows],
  );

  const filteredProviderRows = useMemo(() => {
    const query = providerSearch.trim().toLowerCase();
    if (query.length > 0) {
      return directoryRows.filter(
        (row) =>
          row.provider.toLowerCase().includes(query) ||
          row.displayName.toLowerCase().includes(query) ||
          row.credentialRef.toLowerCase().includes(query) ||
          row.settingsNs.toLowerCase().includes(query),
      );
    }
    if (showAllProviders) {
      return directoryRows;
    }
    return directoryRows.filter(
      (row, idx) =>
        row.active ||
        row.configuredInSettings ||
        row.featuredRank < 999 ||
        idx < FEATURED_VISIBLE_FLOOR,
    );
  }, [directoryRows, providerSearch, showAllProviders]);

  const toggleExpandProvider = (row: ProviderDirectoryRow): void => {
    if (expandedProviderId === row.provider) {
      setExpandedProviderId(null);
      return;
    }
    setExpandedProviderId(row.provider);
    setProviderDrafts((prev) => ({
      ...prev,
      [row.provider]: prev[row.provider] ?? createDraftFromRow(row),
    }));
  };

  const updateProviderDraft = (
    providerId: string,
    fallbackRow: ProviderDirectoryRow,
    patch: Partial<ProviderEditorDraft>,
  ): void => {
    setProviderDrafts((prev) => {
      const current = prev[providerId] ?? createDraftFromRow(fallbackRow);
      return {
        ...prev,
        [providerId]: {
          ...current,
          ...patch,
        },
      };
    });
  };

  const handleSaveProvider = async (row: ProviderDirectoryRow): Promise<void> => {
    const draft = providerDrafts[row.provider] ?? createDraftFromRow(row);
    const saved = await onSaveProviderRoute(row, draft);
    if (saved && draft.secretValue.trim().length > 0) {
      updateProviderDraft(row.provider, row, { secretValue: '' });
    }
  };

  const handleDiscoverProvider = async (row: ProviderDirectoryRow): Promise<void> => {
    const draft = providerDrafts[row.provider] ?? createDraftFromRow(row);
    const models = await onDiscoverProviderModels(row, draft);
    if (models !== null) {
      setDiscoveredByProvider((prev) => ({ ...prev, [row.provider]: models }));
    }
  };

  const handleDiscoverCustom = async (): Promise<void> => {
    const trimmedBaseUrl = customBaseUrl.trim();
    if (trimmedBaseUrl.length === 0) {
      return;
    }
    const models = await onDiscoverCustomGateway(
      customProtocol,
      trimmedBaseUrl,
      customSecret.trim(),
    );
    if (models !== null) {
      setCustomDiscovered(models);
      if (customModelsText.trim().length === 0 && models.length > 0) {
        setCustomModelsText(models.map((m) => m.id).join(', '));
      }
    }
  };

  const handleAddCustom = async (): Promise<void> => {
    const saved = await onAddCustomGateway({
      routeId: customRouteId,
      displayName: customDisplayName,
      protocol: customProtocol,
      baseUrl: customBaseUrl,
      credentialRef: customCredRef,
      secretValue: customSecret,
      modelsText: customModelsText,
    });
    if (saved) {
      setCustomRouteId('');
      setCustomDisplayName('');
      setCustomBaseUrl('');
      setCustomCredRef('');
      setCustomSecret('');
      setCustomModelsText('');
      setCustomDiscovered([]);
    }
  };

  const defaultModelLabel =
    modelCatalog !== null
      ? formatFluentMessage(l10n, 'settings-default-model', {
          provider: modelCatalog.defaultProvider,
          model: modelCatalog.defaultModel,
        })
      : null;

  return (
    <div className="min-w-0 space-y-5">
      {/* 1. Active Model Catalog & Default Route Selector */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-2">
                <Cpu className="h-4 w-4 shrink-0 text-accent-primary" aria-hidden="true" />
                <CardTitle>{formatFluentMessage(l10n, 'settings-section-models')}</CardTitle>
              </div>
              <CardDescription>{formatFluentMessage(l10n, 'settings-models-desc')}</CardDescription>
            </div>
            {defaultModelLabel !== null && (
              <Badge variant="accent" className="max-w-full truncate" title={defaultModelLabel}>
                {defaultModelLabel}
              </Badge>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {modelCatalog === null || modelCatalog.groups.length === 0 ? (
            <p className="rounded-lg border border-border-subtle bg-surface-canvas px-4 py-3 text-xs text-fg-muted">
              {formatFluentMessage(l10n, 'settings-models-empty')}
            </p>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {modelCatalog.groups.map((group) => (
                <div
                  key={group.id}
                  className="min-w-0 rounded-lg border border-border-subtle bg-surface-canvas p-3"
                >
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate text-xs font-semibold text-fg-primary">
                      {group.name}
                    </span>
                    <span className="shrink-0 font-mono text-xs text-fg-muted">{group.id}</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {group.models.map((model) => {
                      const isDefault =
                        modelCatalog.defaultProvider === group.id &&
                        modelCatalog.defaultModel === model.id;
                      return (
                        <button
                          key={`${group.id}:${model.id}`}
                          type="button"
                          disabled={busy || isDefault}
                          title={formatFluentMessage(l10n, 'settings-model-set-default')}
                          onClick={() => {
                            void onSelectDefaultModel(group.id, model.id);
                          }}
                          className={cn(
                            'inline-flex max-w-full items-center gap-1 rounded-md border px-2.5 py-1 text-xs transition-colors cursor-pointer disabled:cursor-default',
                            isDefault
                              ? 'border-accent-primary bg-accent-primary/15 font-semibold text-accent-primary'
                              : 'border-border-subtle bg-surface-panel text-fg-secondary hover:border-accent-primary/60 hover:text-fg-primary',
                          )}
                        >
                          {isDefault && <Check className="h-3 w-3 shrink-0" aria-hidden="true" />}
                          <span className="truncate">{model.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}

          {modelCatalog !== null && modelCatalog.failures.length > 0 && (
            <div className="space-y-1.5 rounded-lg border border-status-warning/40 bg-surface-canvas p-3">
              <div className="text-xs font-semibold text-status-warning">
                {formatFluentMessage(l10n, 'settings-models-failures-heading')}
              </div>
              {modelCatalog.failures.map((failure) => (
                <div key={failure.id} className="text-xs text-fg-secondary">
                  <span className="font-mono font-medium text-fg-primary">{failure.id}</span>
                  {' · '}
                  <span>{failure.message}</span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 2. DeepSeek Account OAuth Connection */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-2">
                <UserCheck className="h-4 w-4 shrink-0 text-accent-primary" aria-hidden="true" />
                <CardTitle>{formatFluentMessage(l10n, 'settings-section-account')}</CardTitle>
              </div>
              <CardDescription>
                {formatFluentMessage(l10n, 'settings-account-desc')}
              </CardDescription>
            </div>
            {accountState !== null && (
              <Badge variant={accountState.status === 'credential-stored' ? 'success' : 'muted'}>
                {formatFluentMessage(
                  l10n,
                  accountState.status === 'credential-stored'
                    ? 'settings-account-signed-in'
                    : 'settings-account-signed-out',
                )}
              </Badge>
            )}
          </div>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-2">
          {accountState?.status === 'credential-stored' ? (
            <Button
              variant="outline"
              size="sm"
              className="shrink-0 whitespace-nowrap"
              disabled={busy}
              onClick={() => {
                void onSignOut();
              }}
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'settings-account-sign-out')}</span>
            </Button>
          ) : (
            <Button
              variant="default"
              size="sm"
              className="shrink-0 whitespace-nowrap"
              disabled={busy}
              onClick={() => {
                void onSignIn();
              }}
            >
              <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'settings-account-sign-in')}</span>
            </Button>
          )}

          {accountState?.usageUrl !== undefined && (
            <Button variant="ghost" size="sm" className="shrink-0 whitespace-nowrap" asChild>
              <a href={accountState.usageUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'settings-account-usage')}</span>
              </a>
            </Button>
          )}
        </CardContent>
      </Card>

      {/* 3. Unified DSH Multi-Provider Ecosystem Directory */}
      <Card>
        <CardHeader>
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Globe className="h-4 w-4 shrink-0 text-accent-primary" aria-hidden="true" />
              <CardTitle>
                {formatFluentMessage(l10n, 'settings-providers-title', {
                  activeCount: activeProviderCount,
                  totalCount: directoryRows.length,
                })}
              </CardTitle>
            </div>
            <CardDescription>
              {formatFluentMessage(l10n, 'settings-providers-subtitle')}
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <Input
            value={providerSearch}
            onChange={(event) => setProviderSearch(event.target.value)}
            placeholder={formatFluentAttribute(
              l10n,
              'settings-providers-search-input',
              'placeholder',
            )}
            aria-label={formatFluentAttribute(
              l10n,
              'settings-providers-search-input',
              'aria-label',
            )}
          />

          {filteredProviderRows.length === 0 ? (
            <p className="rounded-lg border border-border-subtle bg-surface-canvas px-4 py-5 text-center text-xs text-fg-muted">
              {formatFluentMessage(l10n, 'settings-providers-empty-search')}
            </p>
          ) : (
            <div className="space-y-2">
              {filteredProviderRows.map((row) => {
                const expanded = expandedProviderId === row.provider;
                const draft = providerDrafts[row.provider] ?? createDraftFromRow(row);
                const discovered = discoveredByProvider[row.provider] ?? [];
                const credConfigured = row.credentialInfo?.configured === true;
                const catalogGroup = modelCatalog?.groups.find((g) => g.id === row.provider);

                return (
                  <div
                    key={row.provider}
                    className={cn(
                      'rounded-lg border bg-surface-canvas transition-colors',
                      row.active ? 'border-accent-primary/40' : 'border-border-subtle',
                    )}
                  >
                    <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-medium text-fg-primary">
                          {row.displayName}
                        </span>
                        <span className="truncate font-mono text-xs text-fg-muted">
                          {row.provider}
                        </span>
                        <Badge variant={row.active ? 'success' : 'muted'}>
                          {formatFluentMessage(
                            l10n,
                            row.active
                              ? 'settings-provider-badge-active'
                              : row.configuredInSettings
                                ? 'settings-provider-badge-configured'
                                : 'settings-provider-badge-dormant',
                          )}
                        </Badge>
                        {row.declared && (
                          <Badge variant="accent">
                            {formatFluentMessage(l10n, 'settings-provider-badge-custom')}
                          </Badge>
                        )}
                        <Badge variant={credConfigured ? 'accent' : 'muted'}>
                          {row.credentialRef}
                        </Badge>
                      </div>

                      <Button
                        variant={expanded ? 'secondary' : 'outline'}
                        size="sm"
                        className="shrink-0 whitespace-nowrap"
                        onClick={() => toggleExpandProvider(row)}
                      >
                        {expanded ? (
                          <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>
                          {formatFluentMessage(
                            l10n,
                            expanded ? 'settings-provider-collapse' : 'settings-provider-configure',
                          )}
                        </span>
                      </Button>
                    </div>

                    {expanded && (
                      <div className="space-y-3.5 border-t border-border-subtle bg-surface-panel/60 p-3.5">
                        {row.error !== undefined && (
                          <Badge
                            variant="danger"
                            className="max-w-full whitespace-normal break-words"
                          >
                            {row.error}
                          </Badge>
                        )}

                        <div className="grid gap-3.5 sm:grid-cols-2">
                          <div className="flex min-w-0 flex-col justify-end gap-1.5">
                            <div className="text-xs font-medium text-fg-secondary">
                              {formatFluentMessage(l10n, 'settings-provider-cred-ref-label')}
                            </div>
                            <Input
                              value={draft.credentialRef}
                              onChange={(event) =>
                                updateProviderDraft(row.provider, row, {
                                  credentialRef: event.target.value,
                                })
                              }
                              placeholder={formatFluentAttribute(
                                l10n,
                                'settings-provider-cred-ref-input',
                                'placeholder',
                              )}
                              aria-label={formatFluentAttribute(
                                l10n,
                                'settings-provider-cred-ref-input',
                                'aria-label',
                              )}
                            />
                          </div>

                          <div className="flex min-w-0 flex-col justify-end gap-1.5">
                            <div className="flex min-w-0 items-center justify-between gap-2 text-xs font-medium text-fg-secondary">
                              <span className="truncate">
                                {formatFluentMessage(l10n, 'settings-provider-secret-label')}
                              </span>
                              {row.credentialInfo?.masked !== undefined && (
                                <span
                                  className="max-w-[9rem] shrink-0 truncate font-mono text-[11px] text-fg-muted"
                                  title={row.credentialInfo.masked}
                                >
                                  {row.credentialInfo.masked}
                                </span>
                              )}
                            </div>
                            <Input
                              type="password"
                              value={draft.secretValue}
                              onChange={(event) =>
                                updateProviderDraft(row.provider, row, {
                                  secretValue: event.target.value,
                                })
                              }
                              placeholder={formatFluentAttribute(
                                l10n,
                                'settings-provider-secret-input',
                                'placeholder',
                              )}
                              aria-label={formatFluentAttribute(
                                l10n,
                                'settings-provider-secret-input',
                                'aria-label',
                              )}
                            />
                          </div>

                          <div className="flex min-w-0 flex-col justify-end gap-1.5">
                            <div className="text-xs font-medium text-fg-secondary">
                              {formatFluentMessage(l10n, 'settings-provider-baseurl-label')}
                            </div>
                            <Input
                              value={draft.baseURL}
                              onChange={(event) =>
                                updateProviderDraft(row.provider, row, {
                                  baseURL: event.target.value,
                                })
                              }
                              placeholder={
                                row.defaultBaseURL ??
                                formatFluentAttribute(
                                  l10n,
                                  'settings-provider-baseurl-input',
                                  'placeholder',
                                )
                              }
                              aria-label={formatFluentAttribute(
                                l10n,
                                'settings-provider-baseurl-input',
                                'aria-label',
                              )}
                            />
                          </div>

                          <div className="flex min-w-0 flex-col justify-end gap-1.5">
                            <div className="text-xs font-medium text-fg-secondary">
                              {formatFluentMessage(l10n, 'settings-provider-models-label')}
                            </div>
                            <Input
                              value={draft.modelIdsText}
                              onChange={(event) =>
                                updateProviderDraft(row.provider, row, {
                                  modelIdsText: event.target.value,
                                })
                              }
                              placeholder={formatFluentAttribute(
                                l10n,
                                'settings-provider-models-input',
                                'placeholder',
                              )}
                              aria-label={formatFluentAttribute(
                                l10n,
                                'settings-provider-models-input',
                                'aria-label',
                              )}
                            />
                          </div>
                        </div>

                        {catalogGroup !== undefined && catalogGroup.models.length > 0 && (
                          <div className="space-y-1.5 rounded-lg border border-border-subtle bg-surface-canvas p-2.5">
                            <div className="text-xs font-medium text-fg-secondary">
                              {formatFluentMessage(l10n, 'settings-provider-active-models-label')}
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {catalogGroup.models.map((model) => {
                                const isDefault =
                                  modelCatalog?.defaultProvider === row.provider &&
                                  modelCatalog?.defaultModel === model.id;
                                return (
                                  <button
                                    key={model.id}
                                    type="button"
                                    disabled={busy || isDefault}
                                    onClick={() => {
                                      void onSelectDefaultModel(row.provider, model.id);
                                    }}
                                    className={cn(
                                      'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs transition-colors cursor-pointer disabled:cursor-default',
                                      isDefault
                                        ? 'border-accent-primary bg-accent-primary/15 font-semibold text-accent-primary'
                                        : 'border-border-subtle bg-surface-panel text-fg-secondary hover:border-accent-primary hover:text-fg-primary',
                                    )}
                                  >
                                    {isDefault && (
                                      <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
                                    )}
                                    <span>{model.name}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {discovered.length > 0 && (
                          <div className="space-y-2 rounded-lg border border-border-subtle bg-surface-canvas p-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-xs text-fg-secondary">
                                {formatFluentMessage(l10n, 'settings-provider-discovered-count', {
                                  count: discovered.length,
                                })}
                              </span>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="shrink-0 whitespace-nowrap"
                                onClick={() =>
                                  updateProviderDraft(row.provider, row, {
                                    modelIdsText: discovered.map((m) => m.id).join(', '),
                                  })
                                }
                              >
                                {formatFluentMessage(
                                  l10n,
                                  'settings-provider-apply-all-discovered',
                                )}
                              </Button>
                            </div>
                            <div className="flex flex-wrap gap-1">
                              {discovered.map((model) => (
                                <button
                                  key={model.id}
                                  type="button"
                                  onClick={() => {
                                    const currentIds = parseModelIdList(draft.modelIdsText);
                                    if (!currentIds.includes(model.id)) {
                                      updateProviderDraft(row.provider, row, {
                                        modelIdsText: [...currentIds, model.id].join(', '),
                                      });
                                    }
                                  }}
                                  className="rounded border border-border-subtle bg-surface-panel px-2 py-0.5 font-mono text-xs text-fg-secondary hover:border-accent-primary hover:text-accent-primary cursor-pointer"
                                >
                                  {model.id}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <Button
                              variant="default"
                              size="sm"
                              className="shrink-0 whitespace-nowrap"
                              disabled={busy || settingsReadOnly}
                              onClick={() => {
                                void handleSaveProvider(row);
                              }}
                            >
                              {formatFluentMessage(l10n, 'settings-provider-save-enable')}
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              className="shrink-0 whitespace-nowrap"
                              disabled={busy}
                              onClick={() => {
                                void handleDiscoverProvider(row);
                              }}
                            >
                              <Search className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>{formatFluentMessage(l10n, 'settings-provider-discover')}</span>
                            </Button>
                          </div>

                          {(row.active || row.configuredInSettings) && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="shrink-0 whitespace-nowrap"
                              disabled={busy || settingsReadOnly}
                              onClick={() => {
                                void onDisableProviderRoute(row);
                              }}
                            >
                              <Trash2
                                className="h-3.5 w-3.5 text-status-danger"
                                aria-hidden="true"
                              />
                              <span>
                                {formatFluentMessage(l10n, 'settings-provider-disable-route')}
                              </span>
                            </Button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {providerSearch.trim().length === 0 && directoryRows.length > FEATURED_VISIBLE_FLOOR && (
            <div className="flex justify-center">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowAllProviders((prev) => !prev)}
              >
                {formatFluentMessage(
                  l10n,
                  showAllProviders
                    ? 'settings-providers-show-featured'
                    : 'settings-providers-show-all',
                  { count: directoryRows.length },
                )}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 4. Add Custom Compatible Gateway */}
      <Card>
        <CardHeader>
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Plus className="h-4 w-4 shrink-0 text-accent-primary" aria-hidden="true" />
              <CardTitle>{formatFluentMessage(l10n, 'settings-custom-title')}</CardTitle>
            </div>
            <CardDescription>
              {formatFluentMessage(l10n, 'settings-custom-subtitle')}
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent className="space-y-3.5">
          <div className="grid gap-3.5 sm:grid-cols-2">
            <div className="flex min-w-0 flex-col justify-end gap-1.5">
              <div className="text-xs font-medium text-fg-secondary">
                {formatFluentMessage(l10n, 'settings-custom-id-label')}
              </div>
              <Input
                value={customRouteId}
                onChange={(event) => setCustomRouteId(event.target.value)}
                placeholder={formatFluentAttribute(l10n, 'settings-custom-id-input', 'placeholder')}
                aria-label={formatFluentAttribute(l10n, 'settings-custom-id-input', 'aria-label')}
              />
            </div>

            <div className="flex min-w-0 flex-col justify-end gap-1.5">
              <div className="text-xs font-medium text-fg-secondary">
                {formatFluentMessage(l10n, 'settings-custom-name-label')}
              </div>
              <Input
                value={customDisplayName}
                onChange={(event) => setCustomDisplayName(event.target.value)}
                placeholder={formatFluentAttribute(
                  l10n,
                  'settings-custom-name-input',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(l10n, 'settings-custom-name-input', 'aria-label')}
              />
            </div>

            <div className="flex min-w-0 flex-col justify-end gap-1.5">
              <div className="text-xs font-medium text-fg-secondary">
                {formatFluentMessage(l10n, 'settings-custom-protocol-label')}
              </div>
              <Select
                value={customProtocol}
                onValueChange={(val) => {
                  if (isCustomWireProtocol(val)) {
                    setCustomProtocol(val);
                  }
                }}
              >
                <SelectTrigger
                  aria-label={formatFluentMessage(l10n, 'settings-custom-protocol-label')}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SUPPORTED_CUSTOM_PROTOCOLS.map((proto) => (
                    <SelectItem key={proto} value={proto}>
                      {formatFluentMessage(l10n, protocolLabelMessageId(proto))}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex min-w-0 flex-col justify-end gap-1.5">
              <div className="text-xs font-medium text-fg-secondary">
                {formatFluentMessage(l10n, 'settings-custom-baseurl-label')}
              </div>
              <Input
                value={customBaseUrl}
                onChange={(event) => setCustomBaseUrl(event.target.value)}
                placeholder={formatFluentAttribute(
                  l10n,
                  'settings-custom-baseurl-input',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(
                  l10n,
                  'settings-custom-baseurl-input',
                  'aria-label',
                )}
              />
            </div>

            <div className="flex min-w-0 flex-col justify-end gap-1.5">
              <div className="text-xs font-medium text-fg-secondary">
                {formatFluentMessage(l10n, 'settings-provider-cred-ref-label')}
              </div>
              <Input
                value={customCredRef}
                onChange={(event) => setCustomCredRef(event.target.value)}
                placeholder={
                  customRouteId.trim().length > 0
                    ? deriveDefaultCredentialRef(customRouteId)
                    : formatFluentAttribute(l10n, 'settings-provider-cred-ref-input', 'placeholder')
                }
                aria-label={formatFluentAttribute(
                  l10n,
                  'settings-provider-cred-ref-input',
                  'aria-label',
                )}
              />
            </div>

            <div className="flex min-w-0 flex-col justify-end gap-1.5">
              <div className="text-xs font-medium text-fg-secondary">
                {formatFluentMessage(l10n, 'settings-provider-secret-label')}
              </div>
              <Input
                type="password"
                value={customSecret}
                onChange={(event) => setCustomSecret(event.target.value)}
                placeholder={formatFluentAttribute(
                  l10n,
                  'settings-provider-secret-input',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(
                  l10n,
                  'settings-provider-secret-input',
                  'aria-label',
                )}
              />
            </div>
          </div>

          <div className="flex min-w-0 flex-col gap-1.5">
            <div className="text-xs font-medium text-fg-secondary">
              {formatFluentMessage(l10n, 'settings-custom-models-label')}
            </div>
            <Input
              value={customModelsText}
              onChange={(event) => setCustomModelsText(event.target.value)}
              placeholder={formatFluentAttribute(
                l10n,
                'settings-custom-models-input',
                'placeholder',
              )}
              aria-label={formatFluentAttribute(l10n, 'settings-custom-models-input', 'aria-label')}
            />
          </div>

          {customDiscovered.length > 0 && (
            <div className="flex flex-wrap gap-1.5 rounded-lg border border-border-subtle bg-surface-canvas p-2.5">
              {customDiscovered.map((model) => (
                <button
                  key={model.id}
                  type="button"
                  onClick={() => {
                    const existing = parseModelIdList(customModelsText);
                    if (!existing.includes(model.id)) {
                      setCustomModelsText([...existing, model.id].join(', '));
                    }
                  }}
                  className="rounded border border-border-subtle bg-surface-panel px-2 py-0.5 font-mono text-xs text-fg-secondary hover:border-accent-primary hover:text-accent-primary cursor-pointer"
                >
                  {model.id}
                </button>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="default"
              size="sm"
              className="shrink-0 whitespace-nowrap"
              disabled={
                busy ||
                settingsReadOnly ||
                !isValidCustomRouteId(customRouteId) ||
                customBaseUrl.trim().length === 0 ||
                parseModelIdList(customModelsText).length === 0
              }
              onClick={() => {
                void handleAddCustom();
              }}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'settings-custom-add')}</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="shrink-0 whitespace-nowrap"
              disabled={busy || customBaseUrl.trim().length === 0}
              onClick={() => {
                void handleDiscoverCustom();
              }}
            >
              <Search className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'settings-provider-discover')}</span>
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
