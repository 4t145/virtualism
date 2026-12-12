import type { LlmDiscoveredModel } from '@deepseek-ai/dsh-api-remotes/client';
import { useLocalization } from '@fluent/react';
import { ArrowLeft, ChevronRight, Plus, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../../../shared/ui.ts';
import {
  type CustomWireProtocol,
  defaultProtocolForProvider,
  deriveDefaultCredentialRef,
  isCustomWireProtocol,
  isValidCustomRouteId,
  matchesProviderSearch,
  type ProviderDirectoryRow,
  parseModelIdList,
  SUPPORTED_CUSTOM_PROTOCOLS,
} from '../model/provider-directory.ts';
import type { CustomGatewayDraft, ProviderEditorDraft } from '../model/settings-types.ts';

type AddProviderTab = 'builtin' | 'custom';

function isAddProviderTab(value: string): value is AddProviderTab {
  return value === 'builtin' || value === 'custom';
}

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

export function createProviderEditorDraft(row: ProviderDirectoryRow): ProviderEditorDraft {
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

export interface ProviderRouteEditorFieldsProps {
  readonly row: ProviderDirectoryRow;
  readonly draft: Readonly<ProviderEditorDraft>;
  readonly discovered: readonly LlmDiscoveredModel[];
  readonly onUpdateDraft: (patch: Partial<ProviderEditorDraft>) => void;
}

/**
 * Balanced 2-column configuration fields shared between expanded enabled providers
 * and the Add Provider modal's built-in provider activation step.
 */
export function ProviderRouteEditorFields({
  row,
  draft,
  discovered,
  onUpdateDraft,
}: ProviderRouteEditorFieldsProps) {
  const { l10n } = useLocalization();

  return (
    <>
      {row.error !== undefined && (
        <Badge variant="danger" className="max-w-full whitespace-normal break-words">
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
            onChange={(event) => onUpdateDraft({ credentialRef: event.target.value })}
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
            onChange={(event) => onUpdateDraft({ secretValue: event.target.value })}
            placeholder={formatFluentAttribute(
              l10n,
              'settings-provider-secret-input',
              'placeholder',
            )}
            aria-label={formatFluentAttribute(l10n, 'settings-provider-secret-input', 'aria-label')}
          />
        </div>

        <div className="flex min-w-0 flex-col justify-end gap-1.5">
          <div className="text-xs font-medium text-fg-secondary">
            {formatFluentMessage(l10n, 'settings-provider-baseurl-label')}
          </div>
          <Input
            value={draft.baseURL}
            onChange={(event) => onUpdateDraft({ baseURL: event.target.value })}
            placeholder={
              row.defaultBaseURL ??
              formatFluentAttribute(l10n, 'settings-provider-baseurl-input', 'placeholder')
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
            onChange={(event) => onUpdateDraft({ modelIdsText: event.target.value })}
            placeholder={formatFluentAttribute(
              l10n,
              'settings-provider-models-input',
              'placeholder',
            )}
            aria-label={formatFluentAttribute(l10n, 'settings-provider-models-input', 'aria-label')}
          />
        </div>
      </div>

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
                onUpdateDraft({
                  modelIdsText: discovered.map((m) => m.id).join(', '),
                })
              }
            >
              {formatFluentMessage(l10n, 'settings-provider-apply-all-discovered')}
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
                    onUpdateDraft({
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
    </>
  );
}

export interface AddProviderDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly busy: boolean;
  readonly settingsReadOnly: boolean;
  readonly dormantRows: readonly ProviderDirectoryRow[];
  readonly onSaveProviderRoute: (
    row: ProviderDirectoryRow,
    draft: Readonly<ProviderEditorDraft>,
  ) => Promise<boolean>;
  readonly onDiscoverProviderModels: (
    row: ProviderDirectoryRow,
    draft: Readonly<ProviderEditorDraft>,
  ) => Promise<readonly LlmDiscoveredModel[] | null>;
  readonly onDiscoverCustomGateway: (
    protocol: CustomWireProtocol,
    baseURL: string,
    secretValue: string,
  ) => Promise<readonly LlmDiscoveredModel[] | null>;
  readonly onAddCustomGateway: (draft: Readonly<CustomGatewayDraft>) => Promise<boolean>;
}

export function AddProviderDialog({
  open,
  onOpenChange,
  busy,
  settingsReadOnly,
  dormantRows,
  onSaveProviderRoute,
  onDiscoverProviderModels,
  onDiscoverCustomGateway,
  onAddCustomGateway,
}: AddProviderDialogProps) {
  const { l10n } = useLocalization();

  const [activeTab, setActiveTab] = useState<AddProviderTab>('builtin');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDormantId, setSelectedDormantId] = useState<string | null>(null);
  const [dormantDrafts, setDormantDrafts] = useState<Readonly<Record<string, ProviderEditorDraft>>>(
    {},
  );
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

  const filteredDormantRows = useMemo(
    () => dormantRows.filter((row) => matchesProviderSearch(row, searchQuery)),
    [dormantRows, searchQuery],
  );

  const selectedDormantRow = useMemo(
    () =>
      selectedDormantId !== null
        ? dormantRows.find((row) => row.provider === selectedDormantId)
        : undefined,
    [dormantRows, selectedDormantId],
  );

  const resetModalNavigation = (): void => {
    setSelectedDormantId(null);
    setSearchQuery('');
    setActiveTab('builtin');
  };

  const handleOpenChange = (nextOpen: boolean): void => {
    if (!nextOpen) {
      resetModalNavigation();
    }
    onOpenChange(nextOpen);
  };

  const selectDormantProvider = (row: ProviderDirectoryRow): void => {
    setSelectedDormantId(row.provider);
    setDormantDrafts((prev) => ({
      ...prev,
      [row.provider]: prev[row.provider] ?? createProviderEditorDraft(row),
    }));
  };

  const updateDormantDraft = (
    row: ProviderDirectoryRow,
    patch: Partial<ProviderEditorDraft>,
  ): void => {
    setDormantDrafts((prev) => {
      const current = prev[row.provider] ?? createProviderEditorDraft(row);
      return {
        ...prev,
        [row.provider]: {
          ...current,
          ...patch,
        },
      };
    });
  };

  const handleSaveDormantProvider = async (row: ProviderDirectoryRow): Promise<void> => {
    const draft = dormantDrafts[row.provider] ?? createProviderEditorDraft(row);
    const saved = await onSaveProviderRoute(row, draft);
    if (saved) {
      setDormantDrafts((prev) => {
        const next = { ...prev };
        delete next[row.provider];
        return next;
      });
      setDiscoveredByProvider((prev) => {
        const next = { ...prev };
        delete next[row.provider];
        return next;
      });
      handleOpenChange(false);
    }
  };

  const handleDiscoverDormantProvider = async (row: ProviderDirectoryRow): Promise<void> => {
    const draft = dormantDrafts[row.provider] ?? createProviderEditorDraft(row);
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
      handleOpenChange(false);
    }
  };

  const selectedDraft =
    selectedDormantRow !== undefined
      ? (dormantDrafts[selectedDormantRow.provider] ??
        createProviderEditorDraft(selectedDormantRow))
      : null;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        data-add-provider-dialog="true"
        className="max-h-[85vh] max-w-2xl overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle>
            {formatFluentMessage(l10n, 'settings-add-provider-dialog-title')}
          </DialogTitle>
          <DialogDescription>
            {formatFluentMessage(l10n, 'settings-add-provider-dialog-desc')}
          </DialogDescription>
        </DialogHeader>

        <Tabs
          value={activeTab}
          onValueChange={(value) => {
            if (isAddProviderTab(value)) {
              setActiveTab(value);
            }
          }}
        >
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="builtin" data-add-provider-tab="builtin">
              {formatFluentMessage(l10n, 'settings-add-provider-tab-builtin', {
                count: dormantRows.length,
              })}
            </TabsTrigger>
            <TabsTrigger value="custom" data-add-provider-tab="custom">
              {formatFluentMessage(l10n, 'settings-add-provider-tab-custom')}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="builtin" className="space-y-3.5">
            {selectedDormantRow !== undefined && selectedDraft !== null ? (
              <div className="space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-3">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    data-add-provider-back="true"
                    className="shrink-0 whitespace-nowrap"
                    onClick={() => setSelectedDormantId(null)}
                  >
                    <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{formatFluentMessage(l10n, 'settings-add-provider-back')}</span>
                  </Button>

                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-semibold text-fg-primary">
                      {selectedDormantRow.displayName}
                    </span>
                    <span className="truncate font-mono text-xs text-fg-muted">
                      {selectedDormantRow.provider}
                    </span>
                    <Badge
                      variant={
                        selectedDormantRow.credentialInfo?.configured === true ? 'accent' : 'muted'
                      }
                    >
                      {selectedDormantRow.credentialRef}
                    </Badge>
                  </div>
                </div>

                <ProviderRouteEditorFields
                  row={selectedDormantRow}
                  draft={selectedDraft}
                  discovered={discoveredByProvider[selectedDormantRow.provider] ?? []}
                  onUpdateDraft={(patch) => updateDormantDraft(selectedDormantRow, patch)}
                />

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button
                    variant="default"
                    size="sm"
                    className="shrink-0 whitespace-nowrap"
                    disabled={busy || settingsReadOnly}
                    onClick={() => {
                      void handleSaveDormantProvider(selectedDormantRow);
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
                      void handleDiscoverDormantProvider(selectedDormantRow);
                    }}
                  >
                    <Search className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{formatFluentMessage(l10n, 'settings-provider-discover')}</span>
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <Input
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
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

                {dormantRows.length === 0 ? (
                  <p className="rounded-lg border border-border-subtle bg-surface-canvas px-4 py-5 text-center text-xs text-fg-muted">
                    {formatFluentMessage(l10n, 'settings-add-provider-all-enabled')}
                  </p>
                ) : filteredDormantRows.length === 0 ? (
                  <p className="rounded-lg border border-border-subtle bg-surface-canvas px-4 py-5 text-center text-xs text-fg-muted">
                    {formatFluentMessage(l10n, 'settings-providers-empty-search')}
                  </p>
                ) : (
                  <div className="max-h-[46vh] space-y-2 overflow-y-auto pr-1">
                    {filteredDormantRows.map((row) => {
                      const credConfigured = row.credentialInfo?.configured === true;
                      return (
                        <button
                          key={row.provider}
                          type="button"
                          data-select-dormant-provider={row.provider}
                          onClick={() => selectDormantProvider(row)}
                          className="flex w-full items-center justify-between gap-3 rounded-lg border border-border-subtle bg-surface-canvas px-3.5 py-2.5 text-left transition-colors hover:border-accent-primary/60 hover:bg-surface-panel/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
                        >
                          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                            <span className="truncate text-sm font-medium text-fg-primary">
                              {row.displayName}
                            </span>
                            <span className="truncate font-mono text-xs text-fg-muted">
                              {row.provider}
                            </span>
                            <Badge variant={credConfigured ? 'accent' : 'muted'}>
                              {row.credentialRef}
                            </Badge>
                          </div>

                          <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium whitespace-nowrap text-accent-primary">
                            <span>{formatFluentMessage(l10n, 'settings-add-provider-select')}</span>
                            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </TabsContent>

          <TabsContent value="custom" className="space-y-3.5">
            <p className="text-xs leading-relaxed text-fg-secondary">
              {formatFluentMessage(l10n, 'settings-custom-subtitle')}
            </p>

            <div className="grid gap-3.5 sm:grid-cols-2">
              <div className="flex min-w-0 flex-col justify-end gap-1.5">
                <div className="text-xs font-medium text-fg-secondary">
                  {formatFluentMessage(l10n, 'settings-custom-id-label')}
                </div>
                <Input
                  value={customRouteId}
                  onChange={(event) => setCustomRouteId(event.target.value)}
                  placeholder={formatFluentAttribute(
                    l10n,
                    'settings-custom-id-input',
                    'placeholder',
                  )}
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
                  aria-label={formatFluentAttribute(
                    l10n,
                    'settings-custom-name-input',
                    'aria-label',
                  )}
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
                      : formatFluentAttribute(
                          l10n,
                          'settings-provider-cred-ref-input',
                          'placeholder',
                        )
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
                aria-label={formatFluentAttribute(
                  l10n,
                  'settings-custom-models-input',
                  'aria-label',
                )}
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

            <div className="flex flex-wrap items-center gap-2 pt-1">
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
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
