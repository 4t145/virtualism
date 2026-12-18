import type { LlmDiscoveredModel } from '@deepseek-ai/dsh-api-remotes/client';
import { useLocalization } from '@fluent/react';
import {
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
import { ImageGenSettingsCard } from '../../../entities/image-gen.ts';
import { RequestParamsSettingsCard } from '../../../features/request-params.ts';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  cn,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../shared/ui.ts';
import {
  isEnabledProviderRow,
  type ProviderDirectoryRow,
  resolveEffortForModel,
} from '../model/provider-directory.ts';
import type { ProviderEditorDraft, SettingsModelsProps } from '../model/settings-types.ts';
import {
  AddProviderDialog,
  createProviderEditorDraft,
  ProviderRouteEditorFields,
} from './add-provider-dialog.tsx';

const NO_EFFORT_SENTINEL = '__none__';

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
  rpc,
  onSaveCredential,
}: SettingsModelsProps) {
  const { l10n } = useLocalization();

  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [expandedProviderId, setExpandedProviderId] = useState<string | null>(null);
  const [providerDrafts, setProviderDrafts] = useState<
    Readonly<Record<string, ProviderEditorDraft>>
  >({});
  const [discoveredByProvider, setDiscoveredByProvider] = useState<
    Readonly<Record<string, readonly LlmDiscoveredModel[]>>
  >({});

  const enabledRows = useMemo(
    () => directoryRows.filter((row) => isEnabledProviderRow(row)),
    [directoryRows],
  );
  const dormantRows = useMemo(
    () => directoryRows.filter((row) => !isEnabledProviderRow(row)),
    [directoryRows],
  );

  const routableGroups = useMemo(
    () => (modelCatalog?.groups ?? []).filter((group) => group.models.length > 0),
    [modelCatalog],
  );

  const selectedGroup = useMemo(() => {
    if (routableGroups.length === 0) {
      return undefined;
    }
    return (
      routableGroups.find((group) => group.id === modelCatalog?.defaultProvider) ??
      routableGroups[0]
    );
  }, [routableGroups, modelCatalog?.defaultProvider]);

  const selectedModel = useMemo(() => {
    if (selectedGroup === undefined) {
      return undefined;
    }
    return (
      selectedGroup.models.find((model) => model.id === modelCatalog?.defaultModel) ??
      selectedGroup.models[0]
    );
  }, [selectedGroup, modelCatalog?.defaultModel]);

  const resolvedEffort = resolveEffortForModel(
    selectedModel?.reasoning,
    modelCatalog?.defaultReasoningEffort,
  );
  const activeEffortOption =
    resolvedEffort !== undefined
      ? selectedModel?.reasoning?.efforts.find((effort) => effort.id === resolvedEffort)
      : undefined;

  const defaultModelLabel = useMemo(() => {
    if (
      modelCatalog === null ||
      modelCatalog.defaultProvider.length === 0 ||
      modelCatalog.defaultModel.length === 0
    ) {
      return null;
    }
    const exactGroup = modelCatalog.groups.find(
      (group) => group.id === modelCatalog.defaultProvider,
    );
    const exactModel = exactGroup?.models.find((model) => model.id === modelCatalog.defaultModel);
    const badgeEffortId =
      exactModel !== undefined
        ? resolveEffortForModel(exactModel.reasoning, modelCatalog.defaultReasoningEffort)
        : modelCatalog.defaultReasoningEffort;
    const badgeEffortLabel =
      badgeEffortId !== undefined
        ? (exactModel?.reasoning?.efforts.find((effort) => effort.id === badgeEffortId)?.name ??
          badgeEffortId)
        : undefined;

    if (badgeEffortLabel !== undefined) {
      return formatFluentMessage(l10n, 'settings-default-model-with-effort', {
        provider: modelCatalog.defaultProvider,
        model: modelCatalog.defaultModel,
        effort: badgeEffortLabel,
      });
    }
    return formatFluentMessage(l10n, 'settings-default-model', {
      provider: modelCatalog.defaultProvider,
      model: modelCatalog.defaultModel,
    });
  }, [l10n, modelCatalog]);

  const handleProviderChange = (nextProviderId: string): void => {
    const targetGroup = routableGroups.find((group) => group.id === nextProviderId);
    const firstModel = targetGroup?.models[0];
    if (targetGroup === undefined || firstModel === undefined) {
      return;
    }
    const nextEffort = resolveEffortForModel(firstModel.reasoning, resolvedEffort);
    void onSelectDefaultModel(targetGroup.id, firstModel.id, nextEffort);
  };

  const handleModelChange = (nextModelId: string): void => {
    if (selectedGroup === undefined) {
      return;
    }
    const targetModel = selectedGroup.models.find((model) => model.id === nextModelId);
    if (targetModel === undefined) {
      return;
    }
    const nextEffort = resolveEffortForModel(targetModel.reasoning, resolvedEffort);
    void onSelectDefaultModel(selectedGroup.id, targetModel.id, nextEffort);
  };

  const handleEffortChange = (nextEffortId: string): void => {
    if (selectedGroup === undefined || selectedModel === undefined) {
      return;
    }
    void onSelectDefaultModel(selectedGroup.id, selectedModel.id, nextEffortId);
  };

  const toggleExpandProvider = (row: ProviderDirectoryRow): void => {
    if (expandedProviderId === row.provider) {
      setExpandedProviderId(null);
      return;
    }
    setExpandedProviderId(row.provider);
    setProviderDrafts((prev) => ({
      ...prev,
      [row.provider]: prev[row.provider] ?? createProviderEditorDraft(row),
    }));
  };

  const updateProviderDraft = (
    providerId: string,
    fallbackRow: ProviderDirectoryRow,
    patch: Partial<ProviderEditorDraft>,
  ): void => {
    setProviderDrafts((prev) => {
      const current = prev[providerId] ?? createProviderEditorDraft(fallbackRow);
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
    const draft = providerDrafts[row.provider] ?? createProviderEditorDraft(row);
    const saved = await onSaveProviderRoute(row, draft);
    if (saved && draft.secretValue.trim().length > 0) {
      updateProviderDraft(row.provider, row, { secretValue: '' });
    }
  };

  const handleDiscoverProvider = async (row: ProviderDirectoryRow): Promise<void> => {
    const draft = providerDrafts[row.provider] ?? createProviderEditorDraft(row);
    const models = await onDiscoverProviderModels(row, draft);
    if (models !== null) {
      setDiscoveredByProvider((prev) => ({ ...prev, [row.provider]: models }));
    }
  };

  const modelEfforts = selectedModel?.reasoning?.efforts ?? [];
  const hasConfigurableEfforts = modelEfforts.length > 0 && resolvedEffort !== undefined;

  return (
    <div className="min-w-0 space-y-5">
      {/* 1. Default Model Route 3-Tier Cascade (Provider / Model / Effort) */}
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
          {selectedGroup === undefined || selectedModel === undefined ? (
            <p className="rounded-lg border border-border-subtle bg-surface-canvas px-4 py-3 text-xs text-fg-muted">
              {formatFluentMessage(l10n, 'settings-models-empty')}
            </p>
          ) : (
            <div data-default-model-cascade="true" className="grid gap-3.5 sm:grid-cols-3">
              {/* Tier 1: Provider */}
              <div className="flex min-w-0 flex-col justify-end gap-1.5">
                <div className="text-xs font-medium text-fg-secondary">
                  {formatFluentMessage(l10n, 'settings-default-route-provider-label')}
                </div>
                <Select
                  value={selectedGroup.id}
                  disabled={busy}
                  onValueChange={handleProviderChange}
                >
                  <SelectTrigger
                    data-default-route-provider="true"
                    aria-label={formatFluentMessage(l10n, 'settings-default-route-provider-label')}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {routableGroups.map((group) => {
                      const label =
                        group.name !== group.id ? `${group.name} (${group.id})` : group.name;
                      return (
                        <SelectItem key={group.id} value={group.id}>
                          {label}
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              </div>

              {/* Tier 2: Model */}
              <div className="flex min-w-0 flex-col justify-end gap-1.5">
                <div className="text-xs font-medium text-fg-secondary">
                  {formatFluentMessage(l10n, 'settings-default-route-model-label')}
                </div>
                <Select value={selectedModel.id} disabled={busy} onValueChange={handleModelChange}>
                  <SelectTrigger
                    data-default-route-model="true"
                    aria-label={formatFluentMessage(l10n, 'settings-default-route-model-label')}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {selectedGroup.models.map((model) => (
                      <SelectItem
                        key={model.id}
                        value={model.id}
                        title={model.name !== model.id ? `${model.name} (${model.id})` : model.name}
                      >
                        {model.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Tier 3: Effort */}
              <div className="flex min-w-0 flex-col justify-end gap-1.5">
                <div className="text-xs font-medium text-fg-secondary">
                  {formatFluentMessage(l10n, 'settings-default-route-effort-label')}
                </div>
                {hasConfigurableEfforts ? (
                  <Select value={resolvedEffort} disabled={busy} onValueChange={handleEffortChange}>
                    <SelectTrigger
                      data-default-route-effort="true"
                      data-effort-configurable="true"
                      aria-label={formatFluentMessage(l10n, 'settings-default-route-effort-label')}
                      {...(activeEffortOption?.description !== undefined
                        ? { title: activeEffortOption.description }
                        : {})}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {modelEfforts.map((effort) => (
                        <SelectItem
                          key={effort.id}
                          value={effort.id}
                          {...(effort.description !== undefined
                            ? { title: effort.description }
                            : {})}
                        >
                          {effort.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Select disabled value={NO_EFFORT_SENTINEL}>
                    <SelectTrigger
                      data-default-route-effort="true"
                      data-effort-configurable="false"
                      aria-label={formatFluentMessage(l10n, 'settings-default-route-effort-label')}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NO_EFFORT_SENTINEL}>
                        {formatFluentMessage(l10n, 'settings-default-route-effort-none')}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                )}
              </div>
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

      {/* 1b. Global Default LLM Request Parameters */}
      {rpc !== undefined && <RequestParamsSettingsCard rpc={rpc} busy={busy} />}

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

      {/* 3. Enabled Providers Only (Dormant providers & Custom Gateways live inside AddProviderDialog) */}
      <Card data-enabled-providers-card="true">
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-2">
                <Globe className="h-4 w-4 shrink-0 text-accent-primary" aria-hidden="true" />
                <CardTitle>
                  {formatFluentMessage(l10n, 'settings-enabled-providers-title', {
                    count: enabledRows.length,
                  })}
                </CardTitle>
              </div>
              <CardDescription>
                {formatFluentMessage(l10n, 'settings-enabled-providers-subtitle')}
              </CardDescription>
            </div>

            <Button
              variant="default"
              size="sm"
              data-open-add-provider="true"
              className="shrink-0 whitespace-nowrap"
              onClick={() => setAddDialogOpen(true)}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'settings-add-provider-action')}</span>
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {enabledRows.length === 0 ? (
            <div className="flex flex-col items-center gap-3 rounded-lg border border-border-subtle bg-surface-canvas px-4 py-6 text-center">
              <p className="max-w-md text-xs text-fg-muted">
                {formatFluentMessage(l10n, 'settings-enabled-providers-empty')}
              </p>
              <Button
                variant="outline"
                size="sm"
                className="shrink-0 whitespace-nowrap"
                onClick={() => setAddDialogOpen(true)}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'settings-add-provider-action')}</span>
              </Button>
            </div>
          ) : (
            <div className="space-y-2">
              {enabledRows.map((row) => {
                const expanded = expandedProviderId === row.provider;
                const draft = providerDrafts[row.provider] ?? createProviderEditorDraft(row);
                const discovered = discoveredByProvider[row.provider] ?? [];
                const credConfigured = row.credentialInfo?.configured === true;

                return (
                  <div
                    key={row.provider}
                    data-enabled-provider-row={row.provider}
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
                              : 'settings-provider-badge-configured',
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
                        <ProviderRouteEditorFields
                          row={row}
                          draft={draft}
                          discovered={discovered}
                          onUpdateDraft={(patch) => updateProviderDraft(row.provider, row, patch)}
                        />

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

                          <Button
                            variant="ghost"
                            size="sm"
                            className="shrink-0 whitespace-nowrap"
                            disabled={busy || settingsReadOnly}
                            onClick={() => {
                              void onDisableProviderRoute(row);
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-status-danger" aria-hidden="true" />
                            <span>
                              {formatFluentMessage(l10n, 'settings-provider-disable-route')}
                            </span>
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 4. Universal Image Generation Services */}
      {rpc !== undefined && (
        <ImageGenSettingsCard
          rpc={rpc}
          busy={busy}
          {...(onSaveCredential !== undefined ? { onSaveCredential } : {})}
        />
      )}

      <AddProviderDialog
        open={addDialogOpen}
        onOpenChange={setAddDialogOpen}
        busy={busy}
        settingsReadOnly={settingsReadOnly}
        dormantRows={dormantRows}
        onSaveProviderRoute={onSaveProviderRoute}
        onDiscoverProviderModels={onDiscoverProviderModels}
        onDiscoverCustomGateway={onDiscoverCustomGateway}
        onAddCustomGateway={onAddCustomGateway}
      />
    </div>
  );
}
