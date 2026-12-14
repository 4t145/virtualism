import type {
  CredentialInfo,
  LlmConfigurableProvider,
  LlmDiscoveredModel,
  LlmProviderInfo,
  SettingsDescribeValue,
  SettingsPathOpView,
} from '@deepseek-ai/dsh-api-remotes/client';
import { useLocalization } from '@fluent/react';
import { assertNever } from '@virtualism/shared';
import { RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { formatFluentMessage } from '../shared/i18n.ts';
import type { TavernSettingsSectionId } from '../shared/slots.ts';
import { Button, useTavernShell } from '../shared/ui.ts';
import {
  assembleProviderDirectory,
  buildDisableProviderMutation,
  buildEnableProviderMutation,
  COMMON_CREDENTIAL_REFS,
  type CustomWireProtocol,
  chunkCredentialRefs,
  deriveDefaultCredentialRef,
  isValidCredentialRef,
  isValidCustomRouteId,
  PI_AI_SETTINGS_NS,
  type ProviderDirectoryRow,
  parseModelIdList,
} from './settings/model/provider-directory.ts';
import type {
  AccountStatusView,
  CustomGatewayDraft,
  ModelCatalogView,
  ProviderEditorDraft,
} from './settings/model/settings-types.ts';
import { AppearanceSection } from './settings/ui/appearance-section.tsx';
import { CredentialsSection } from './settings/ui/credentials-section.tsx';
import { ModelsSection } from './settings/ui/models-section.tsx';
import { PluginsSection } from './settings/ui/plugins-section.tsx';
import { SETTINGS_SECTIONS, SettingsSidebar } from './settings/ui/settings-sidebar.tsx';

type FallibleRemoteResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: { readonly message: string } };

function hasRemoteMethod(remoteObj: unknown, namespace: string, method: string): boolean {
  if (typeof remoteObj !== 'object' || remoteObj === null) {
    return false;
  }
  const ns: unknown = Reflect.get(remoteObj, namespace);
  return typeof ns === 'object' && ns !== null && typeof Reflect.get(ns, method) === 'function';
}

function isInteractiveInputTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable ||
    target.getAttribute('role') === 'combobox'
  );
}

function hasOpenOverlayElement(): boolean {
  if (typeof document === 'undefined') {
    return false;
  }
  return (
    document.querySelector(
      '[role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"]',
    ) !== null
  );
}

export function SettingsPage() {
  const { l10n } = useLocalization();
  const {
    remote,
    rpc,
    i18n,
    activeSessionId,
    activeSettingsSection,
    setSettingsSection,
    exitSettings,
  } = useTavernShell();

  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const [modelCatalog, setModelCatalog] = useState<ModelCatalogView | null>(null);
  const [activeProviders, setActiveProviders] = useState<readonly LlmProviderInfo[]>([]);
  const [configurableProviders, setConfigurableProviders] = useState<
    readonly LlmConfigurableProvider[]
  >([]);
  const [credentials, setCredentials] = useState<Readonly<Record<string, CredentialInfo>>>({});
  const [accountState, setAccountState] = useState<AccountStatusView | null>(null);
  const [settingsDesc, setSettingsDesc] = useState<SettingsDescribeValue | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) {
        return;
      }
      if (isInteractiveInputTarget(event.target) || hasOpenOverlayElement()) {
        return;
      }
      exitSettings();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [exitSettings]);

  const loadSettingsState = useCallback(async (): Promise<void> => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const [modelsRes, accountRes, settingsRes, activeProvRes, configProvRes] = await Promise.all([
        hasRemoteMethod(remote, 'models', 'catalog')
          ? remote.models.catalog()
          : Promise.resolve(null),
        hasRemoteMethod(remote, 'account', 'getState')
          ? remote.account.getState()
          : Promise.resolve(null),
        hasRemoteMethod(remote, 'settings', 'describe')
          ? remote.settings.describe()
          : Promise.resolve(null),
        hasRemoteMethod(remote, 'llm', 'listProviders')
          ? remote.llm.listProviders()
          : Promise.resolve(null),
        hasRemoteMethod(remote, 'llm', 'listConfigurableProviders')
          ? remote.llm.listConfigurableProviders()
          : Promise.resolve(null),
      ]);

      let firstError: string | null = null;
      const recordError = (res: FallibleRemoteResult | null): void => {
        if (firstError === null && res !== null && !res.ok) {
          firstError = res.error.message;
        }
      };

      recordError(modelsRes);
      recordError(settingsRes);
      recordError(activeProvRes);
      recordError(configProvRes);

      if (modelsRes?.ok) {
        const defaultEffort = modelsRes.value.default.reasoningEffort;
        setModelCatalog({
          defaultProvider: modelsRes.value.default.provider,
          defaultModel: modelsRes.value.default.model,
          ...(defaultEffort !== undefined && defaultEffort.length > 0
            ? { defaultReasoningEffort: defaultEffort }
            : {}),
          routableProviders: [...modelsRes.value.routableProviders],
          groups: modelsRes.value.groups.map((g) => ({
            id: g.id,
            name: g.name,
            models: g.models.map((m) => ({
              id: m.id,
              name: m.name,
              ...(m.reasoning !== undefined
                ? {
                    reasoning: {
                      efforts: m.reasoning.efforts.map((effort) => ({
                        id: effort.id,
                        name: effort.name,
                        ...(effort.description !== undefined
                          ? { description: effort.description }
                          : {}),
                      })),
                      ...(m.reasoning.defaultEffort !== undefined
                        ? { defaultEffort: m.reasoning.defaultEffort }
                        : {}),
                    },
                  }
                : {}),
            })),
          })),
          failures: modelsRes.value.failures.map((f) => ({
            id: f.id,
            name: f.name,
            message: f.message,
          })),
        });
      }

      const nextActiveProviders = activeProvRes?.ok ? activeProvRes.value : [];
      const nextConfigurableProviders = configProvRes?.ok ? configProvRes.value : [];
      setActiveProviders(nextActiveProviders);
      setConfigurableProviders(nextConfigurableProviders);

      if (accountRes?.ok) {
        setAccountState({
          status: accountRes.value.status,
          usageUrl: accountRes.value.links.usageUrl,
          ...(accountRes.value.attempt?.authorizeUrl !== undefined
            ? { authorizeUrl: accountRes.value.attempt.authorizeUrl }
            : {}),
        });
      }

      const nextSettings = settingsRes?.ok ? settingsRes.value : null;
      if (nextSettings !== null) {
        setSettingsDesc(nextSettings);
      }

      if (hasRemoteMethod(remote, 'credentials', 'describe')) {
        const candidateRefs: string[] = [...COMMON_CREDENTIAL_REFS];
        for (const entry of nextConfigurableProviders) {
          candidateRefs.push(deriveDefaultCredentialRef(entry.provider, entry.nativeAuth));
          for (const envName of entry.nativeAuth?.env ?? []) {
            candidateRefs.push(envName);
          }
        }
        const preliminaryRows = assembleProviderDirectory({
          activeProviders: nextActiveProviders,
          configurableProviders: nextConfigurableProviders,
          settings: nextSettings,
          credentials: {},
        });
        for (const row of preliminaryRows) {
          candidateRefs.push(row.credentialRef);
        }

        const refBatches = chunkCredentialRefs(candidateRefs);
        const batchResults = await Promise.all(
          refBatches.map((batch) => remote.credentials.describe([...batch])),
        );
        const mergedCreds: Record<string, CredentialInfo> = {};
        for (const res of batchResults) {
          if (res.ok) {
            Object.assign(mergedCreds, res.value);
          } else {
            recordError(res);
          }
        }
        setCredentials(mergedCreds);
      }

      if (firstError !== null) {
        setErrorMessage(firstError);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [remote]);

  useEffect(() => {
    void loadSettingsState();
  }, [loadSettingsState]);

  const directoryRows = useMemo(
    () =>
      assembleProviderDirectory({
        activeProviders,
        configurableProviders,
        settings: settingsDesc,
        credentials,
      }),
    [activeProviders, configurableProviders, settingsDesc, credentials],
  );

  const activeProviderCount = useMemo(
    () => directoryRows.filter((row) => row.active).length,
    [directoryRows],
  );

  const mutateSettingsNamespace = async (
    ns: string,
    ops: SettingsPathOpView[],
    expectedRevision: number | undefined,
  ): Promise<boolean> => {
    const firstAttempt = await remote.settings.mutate(ns, ops, expectedRevision);
    if (firstAttempt.ok) {
      return true;
    }
    if (firstAttempt.error.code === 'settings/conflict') {
      const fresh = await remote.settings.describe();
      if (fresh.ok) {
        const freshRev = fresh.value.namespaces.find((entry) => entry.ns === ns)?.revision;
        const retry = await remote.settings.mutate(ns, ops, freshRev);
        if (retry.ok) {
          return true;
        }
        setErrorMessage(retry.error.message);
        return false;
      }
    }
    setErrorMessage(firstAttempt.error.message);
    return false;
  };

  const handleSelectDefaultModel = async (
    provider: string,
    model: string,
    reasoningEffort?: string,
  ): Promise<void> => {
    setBusy(true);
    setErrorMessage(null);
    setStatusNotice(null);
    try {
      const rpcRes = await rpc.call('models/setDefault', {
        provider,
        model,
        ...(reasoningEffort !== undefined ? { reasoningEffort } : {}),
      });
      if (!rpcRes.ok) {
        setErrorMessage(rpcRes.error.message);
        return;
      }
      if (activeSessionId !== undefined && hasRemoteMethod(remote, 'session', 'selectModel')) {
        await remote.session.selectModel({
          sessionId: activeSessionId,
          provider,
          model,
          ...(reasoningEffort !== undefined ? { reasoningEffort } : {}),
        });
      }
      await loadSettingsState();
      setStatusNotice(
        `${provider} / ${model}${reasoningEffort !== undefined ? ` (${reasoningEffort})` : ''}`,
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSaveProviderRoute = async (
    row: ProviderDirectoryRow,
    draft: Readonly<ProviderEditorDraft>,
  ): Promise<boolean> => {
    setBusy(true);
    setErrorMessage(null);
    setStatusNotice(null);
    try {
      const trimmedRef = draft.credentialRef.trim();
      const trimmedSecret = draft.secretValue.trim();
      if (trimmedSecret.length > 0 && isValidCredentialRef(trimmedRef)) {
        const credRes = await remote.credentials.set(trimmedRef, trimmedSecret);
        if (!credRes.ok) {
          setErrorMessage(credRes.error.message);
          return false;
        }
      }

      const plan = buildEnableProviderMutation({
        settingsNs: row.settingsNs,
        settingsPath: row.settingsPath,
        ...(row.namespaceRevision !== undefined ? { expectedRevision: row.namespaceRevision } : {}),
        declared: row.declared,
        ...(isValidCredentialRef(trimmedRef) ? { credentialRef: trimmedRef } : {}),
        ...(row.declared ? { displayName: row.displayName, api: draft.api } : {}),
        baseURL: draft.baseURL,
        modelIds: parseModelIdList(draft.modelIdsText),
      });

      const ok = await mutateSettingsNamespace(plan.settingsNs, plan.ops, plan.expectedRevision);
      if (ok) {
        await loadSettingsState();
        setStatusNotice(row.displayName);
      }
      return ok;
    } finally {
      setBusy(false);
    }
  };

  const handleDisableProviderRoute = async (row: ProviderDirectoryRow): Promise<void> => {
    setBusy(true);
    setErrorMessage(null);
    setStatusNotice(null);
    try {
      const plan = buildDisableProviderMutation({
        settingsNs: row.settingsNs,
        settingsPath: row.settingsPath,
        ...(row.namespaceRevision !== undefined ? { expectedRevision: row.namespaceRevision } : {}),
      });
      const ok = await mutateSettingsNamespace(plan.settingsNs, plan.ops, plan.expectedRevision);
      if (ok) {
        await loadSettingsState();
        setStatusNotice(row.displayName);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDiscoverProviderModels = async (
    row: ProviderDirectoryRow,
    draft: Readonly<ProviderEditorDraft>,
  ): Promise<readonly LlmDiscoveredModel[] | null> => {
    setBusy(true);
    setErrorMessage(null);
    try {
      const trimmedSecret = draft.secretValue.trim();
      const trimmedBaseUrl = draft.baseURL.trim();
      const request = row.declared
        ? {
            api: draft.api,
            ...(trimmedBaseUrl.length > 0 ? { baseURL: trimmedBaseUrl } : {}),
            ...(trimmedSecret.length > 0 ? { apiKey: trimmedSecret } : {}),
          }
        : {
            provider: row.provider,
            ...(trimmedBaseUrl.length > 0 ? { baseURL: trimmedBaseUrl } : {}),
            ...(trimmedSecret.length > 0 ? { apiKey: trimmedSecret } : {}),
          };
      const res = await remote.llm.discoverModels(row.settingsNs, request);
      if (res.ok) {
        return res.value;
      }
      setErrorMessage(res.error.message);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const handleDiscoverCustomGateway = async (
    protocol: CustomWireProtocol,
    baseURL: string,
    secretValue: string,
  ): Promise<readonly LlmDiscoveredModel[] | null> => {
    setBusy(true);
    setErrorMessage(null);
    try {
      const res = await remote.llm.discoverModels(PI_AI_SETTINGS_NS, {
        api: protocol,
        baseURL,
        ...(secretValue.length > 0 ? { apiKey: secretValue } : {}),
      });
      if (res.ok) {
        return res.value;
      }
      setErrorMessage(res.error.message);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const handleAddCustomGateway = async (draft: Readonly<CustomGatewayDraft>): Promise<boolean> => {
    const routeId = draft.routeId.trim();
    const baseURL = draft.baseUrl.trim();
    const modelIds = parseModelIdList(draft.modelsText);
    if (!isValidCustomRouteId(routeId) || baseURL.length === 0 || modelIds.length === 0) {
      return false;
    }
    setBusy(true);
    setErrorMessage(null);
    setStatusNotice(null);
    try {
      const effectiveRef = isValidCredentialRef(draft.credentialRef)
        ? draft.credentialRef.trim()
        : deriveDefaultCredentialRef(routeId);
      const trimmedSecret = draft.secretValue.trim();
      if (trimmedSecret.length > 0) {
        const credRes = await remote.credentials.set(effectiveRef, trimmedSecret);
        if (!credRes.ok) {
          setErrorMessage(credRes.error.message);
          return false;
        }
      }

      const piAiRev = settingsDesc?.namespaces.find((ns) => ns.ns === PI_AI_SETTINGS_NS)?.revision;
      const plan = buildEnableProviderMutation({
        settingsNs: PI_AI_SETTINGS_NS,
        settingsPath: ['providers', routeId],
        ...(piAiRev !== undefined ? { expectedRevision: piAiRev } : {}),
        declared: true,
        credentialRef: effectiveRef,
        ...(draft.displayName.trim().length > 0 ? { displayName: draft.displayName.trim() } : {}),
        api: draft.protocol,
        baseURL,
        modelIds,
      });

      const ok = await mutateSettingsNamespace(plan.settingsNs, plan.ops, plan.expectedRevision);
      if (ok) {
        await loadSettingsState();
        setStatusNotice(routeId);
      }
      return ok;
    } finally {
      setBusy(false);
    }
  };

  const buildAccountClientMeta = () => ({
    version: '0.0.5',
    locale: i18n.getSnapshot().locale,
    timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
  });

  const handleSignIn = async (): Promise<void> => {
    setBusy(true);
    setErrorMessage(null);
    try {
      const origin = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1';
      const res = await remote.account.startSignIn(buildAccountClientMeta(), origin, 'web');
      if (res.ok) {
        const authorizeUrl = res.value.attempt?.authorizeUrl;
        if (authorizeUrl !== undefined && typeof window !== 'undefined') {
          window.open(authorizeUrl, '_blank', 'noopener,noreferrer');
        }
        await loadSettingsState();
      } else {
        setErrorMessage(res.error.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSignOut = async (): Promise<void> => {
    setBusy(true);
    setErrorMessage(null);
    try {
      const res = await remote.account.signOut(buildAccountClientMeta());
      if (res.ok) {
        await loadSettingsState();
      } else {
        setErrorMessage(res.error.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCredential = async (refRaw: string, valRaw: string): Promise<boolean> => {
    const ref = refRaw.trim();
    const val = valRaw.trim();
    if (!isValidCredentialRef(ref) || val.length === 0) {
      return false;
    }
    setBusy(true);
    setErrorMessage(null);
    setStatusNotice(null);
    try {
      const res = await remote.credentials.set(ref, val);
      if (res.ok) {
        await loadSettingsState();
        setStatusNotice(ref);
        return true;
      }
      setErrorMessage(res.error.message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleUnsetCredential = async (ref: string): Promise<void> => {
    setBusy(true);
    setErrorMessage(null);
    setStatusNotice(null);
    try {
      const res = await remote.credentials.unset(ref);
      if (res.ok) {
        await loadSettingsState();
        setStatusNotice(ref);
      } else {
        setErrorMessage(res.error.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSelectSection = useCallback(
    (section: TavernSettingsSectionId): void => {
      if (section !== activeSettingsSection) {
        setErrorMessage(null);
        setStatusNotice(null);
      }
      setSettingsSection(section);
    },
    [activeSettingsSection, setSettingsSection],
  );

  const settingsReadOnly = settingsDesc !== null && !settingsDesc.writable;
  const activeMeta =
    SETTINGS_SECTIONS.find((item) => item.id === activeSettingsSection) ?? SETTINGS_SECTIONS[0];
  const showRefreshAction =
    activeSettingsSection === 'models' || activeSettingsSection === 'credentials';

  const renderActiveSection = (section: TavernSettingsSectionId) => {
    switch (section) {
      case 'appearance':
        return <AppearanceSection />;
      case 'models':
        return (
          <ModelsSection
            busy={busy}
            settingsReadOnly={settingsReadOnly}
            modelCatalog={modelCatalog}
            accountState={accountState}
            directoryRows={directoryRows}
            onSelectDefaultModel={handleSelectDefaultModel}
            onSignIn={handleSignIn}
            onSignOut={handleSignOut}
            onSaveProviderRoute={handleSaveProviderRoute}
            onDisableProviderRoute={handleDisableProviderRoute}
            onDiscoverProviderModels={handleDiscoverProviderModels}
            onDiscoverCustomGateway={handleDiscoverCustomGateway}
            onAddCustomGateway={handleAddCustomGateway}
            rpc={rpc}
            onSaveCredential={handleSaveCredential}
          />
        );
      case 'plugins':
        return <PluginsSection />;
      case 'credentials':
        return (
          <CredentialsSection
            busy={busy}
            credentials={credentials}
            directoryRows={directoryRows}
            settingsDesc={settingsDesc}
            onSaveCredential={handleSaveCredential}
            onUnsetCredential={handleUnsetCredential}
          />
        );
      default:
        return assertNever(section);
    }
  };

  return (
    <div className="flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden bg-surface-canvas text-fg-primary md:flex-row">
      <SettingsSidebar
        activeSection={activeSettingsSection}
        activeProviderCount={activeProviderCount}
        onSelectSection={handleSelectSection}
        onExitSettings={exitSettings}
      />

      <section className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-surface-canvas">
        <div className="mx-auto flex w-full min-w-0 max-w-4xl flex-col gap-6 px-6 py-6 md:px-8 md:py-8">
          <header className="flex items-start justify-between gap-4 border-b border-border-subtle pb-4">
            <div className="min-w-0 flex-1 space-y-1">
              <h1 className="text-xl font-semibold tracking-tight text-fg-primary">
                {formatFluentMessage(l10n, activeMeta?.labelId ?? 'settings-title')}
              </h1>
              <p className="text-sm text-fg-secondary">
                {formatFluentMessage(l10n, activeMeta?.descId ?? 'settings-subtitle')}
              </p>
            </div>

            {showRefreshAction && (
              <Button
                variant="secondary"
                size="sm"
                className="shrink-0 whitespace-nowrap"
                disabled={loading}
                onClick={() => {
                  void loadSettingsState();
                }}
              >
                <RefreshCw
                  className={loading ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'}
                  aria-hidden="true"
                />
                <span>{formatFluentMessage(l10n, 'common-action-refresh')}</span>
              </Button>
            )}
          </header>

          {errorMessage !== null && (
            <div className="rounded-lg border border-status-danger/40 bg-status-danger/10 px-3.5 py-2.5 text-xs font-medium break-words text-status-danger">
              {formatFluentMessage(l10n, 'settings-error-banner', { message: errorMessage })}
            </div>
          )}

          {statusNotice !== null && (
            <div className="rounded-lg border border-status-success/40 bg-status-success/10 px-3.5 py-2.5 text-xs font-medium break-words text-status-success">
              {formatFluentMessage(l10n, 'settings-notice-saved', { target: statusNotice })}
            </div>
          )}

          {renderActiveSection(activeSettingsSection)}
        </div>
      </section>
    </div>
  );
}
