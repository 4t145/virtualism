import type {
  CredentialInfo,
  LlmConfigurableProvider,
  LlmDiscoveredModel,
  LlmProviderInfo,
  SettingsDescribeValue,
  SettingsPathOpView,
} from '@deepseek-ai/dsh-api-remotes/client';
import { useLocalization } from '@fluent/react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Cpu,
  ExternalLink,
  Globe,
  KeyRound,
  LogIn,
  LogOut,
  Palette,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppearanceControls } from '../features/preferences-switch.ts';
import { formatFluentAttribute, formatFluentMessage } from '../shared/i18n.ts';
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
  useTavernShell,
} from '../shared/ui.ts';
import {
  assembleProviderDirectory,
  buildDisableProviderMutation,
  buildEnableProviderMutation,
  type CustomWireProtocol,
  chunkCredentialRefs,
  deriveDefaultCredentialRef,
  GOOGLE_AI_STUDIO_CREDENTIAL_REF,
  GOOGLE_AI_STUDIO_DEFAULT_BASE_URL,
  GOOGLE_AI_STUDIO_KEY_CONSOLE_URL,
  GOOGLE_AI_STUDIO_PROVIDER_ID,
  isCustomWireProtocol,
  isValidCredentialRef,
  isValidCustomRouteId,
  PI_AI_SETTINGS_NS,
  type ProviderDirectoryRow,
  parseModelIdList,
  SUPPORTED_CUSTOM_PROTOCOLS,
} from './settings/model/provider-directory.ts';

const COMMON_CREDENTIAL_REFS = [
  GOOGLE_AI_STUDIO_CREDENTIAL_REF,
  'DEEPSEEK_API_KEY',
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'OPENROUTER_API_KEY',
  'GROQ_API_KEY',
  'XAI_API_KEY',
] as const;

const FEATURED_VISIBLE_FLOOR = 12;

interface ModelCatalogView {
  readonly defaultProvider: string;
  readonly defaultModel: string;
  readonly routableProviders: readonly string[];
  readonly groups: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly models: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  }>;
  readonly failures: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly message: string;
  }>;
}

interface AccountStatusView {
  readonly status: 'signed-out' | 'credential-stored';
  readonly usageUrl: string;
  readonly authorizeUrl?: string;
}

interface ProviderEditorDraft {
  readonly credentialRef: string;
  readonly secretValue: string;
  readonly baseURL: string;
  readonly modelIdsText: string;
  readonly api: CustomWireProtocol;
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

function pickPreferredGoogleModel(
  models: ReadonlyArray<{ readonly id: string; readonly name: string }>,
): string | undefined {
  const preferredOrder = [
    'gemini-2.5-pro',
    'gemini-2.5-flash',
    'gemini-2.0-flash',
    'gemini-1.5-pro',
  ];
  for (const candidate of preferredOrder) {
    if (models.some((m) => m.id === candidate)) {
      return candidate;
    }
  }
  return models[0]?.id;
}

function createDraftFromRow(row: ProviderDirectoryRow): ProviderEditorDraft {
  const existingApi = row.profile.api;
  const api: CustomWireProtocol =
    existingApi !== undefined && isCustomWireProtocol(existingApi)
      ? existingApi
      : row.provider === GOOGLE_AI_STUDIO_PROVIDER_ID
        ? 'google-generative-ai'
        : 'openai-completions';
  return {
    credentialRef: row.credentialRef,
    secretValue: '',
    baseURL: row.profile.baseURL ?? '',
    modelIdsText: row.profile.modelIds.join(', '),
    api,
  };
}

export function SettingsPage() {
  const { l10n } = useLocalization();
  const { remote, rpc, i18n, activeSessionId } = useTavernShell();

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

  // Google AI Studio dedicated quick-connect state
  const [googleSecretInput, setGoogleSecretInput] = useState('');
  const [googleBaseUrlInput, setGoogleBaseUrlInput] = useState('');
  const [googleModelsInput, setGoogleModelsInput] = useState('');
  const [googleInitializedFromSettings, setGoogleInitializedFromSettings] = useState(false);
  const [googleDiscovered, setGoogleDiscovered] = useState<readonly LlmDiscoveredModel[]>([]);

  // DSH Provider Ecosystem Directory state
  const [providerSearch, setProviderSearch] = useState('');
  const [showAllProviders, setShowAllProviders] = useState(false);
  const [expandedProviderId, setExpandedProviderId] = useState<string | null>(null);
  const [providerDrafts, setProviderDrafts] = useState<
    Readonly<Record<string, ProviderEditorDraft>>
  >({});
  const [discoveredByProvider, setDiscoveredByProvider] = useState<
    Readonly<Record<string, readonly LlmDiscoveredModel[]>>
  >({});

  // Custom Gateway registration state
  const [customRouteId, setCustomRouteId] = useState('');
  const [customDisplayName, setCustomDisplayName] = useState('');
  const [customProtocol, setCustomProtocol] = useState<CustomWireProtocol>('google-generative-ai');
  const [customBaseUrl, setCustomBaseUrl] = useState('');
  const [customCredRef, setCustomCredRef] = useState('');
  const [customSecret, setCustomSecret] = useState('');
  const [customModelsText, setCustomModelsText] = useState('');
  const [customDiscovered, setCustomDiscovered] = useState<readonly LlmDiscoveredModel[]>([]);

  // Generic Credential Vault state
  const [credRefInput, setCredRefInput] = useState(GOOGLE_AI_STUDIO_CREDENTIAL_REF);
  const [credValInput, setCredValInput] = useState('');

  const loadSettingsState = useCallback(async (): Promise<ModelCatalogView | null> => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const [modelsRes, accountRes, settingsRes, activeProvRes, configProvRes] = await Promise.all([
        remote.models.catalog(),
        remote.account.getState(),
        remote.settings.describe(),
        remote.llm.listProviders(),
        remote.llm.listConfigurableProviders(),
      ]);

      let latestCatalog: ModelCatalogView | null = null;
      if (modelsRes.ok) {
        latestCatalog = {
          defaultProvider: modelsRes.value.default.provider,
          defaultModel: modelsRes.value.default.model,
          routableProviders: [...modelsRes.value.routableProviders],
          groups: modelsRes.value.groups.map((g) => ({
            id: g.id,
            name: g.name,
            models: g.models.map((m) => ({ id: m.id, name: m.name })),
          })),
          failures: modelsRes.value.failures.map((f) => ({
            id: f.id,
            name: f.name,
            message: f.message,
          })),
        };
        setModelCatalog(latestCatalog);
      }

      const nextActiveProviders = activeProvRes.ok ? activeProvRes.value : [];
      const nextConfigurableProviders = configProvRes.ok ? configProvRes.value : [];
      setActiveProviders(nextActiveProviders);
      setConfigurableProviders(nextConfigurableProviders);

      if (accountRes.ok) {
        setAccountState({
          status: accountRes.value.status,
          usageUrl: accountRes.value.links.usageUrl,
          ...(accountRes.value.attempt?.authorizeUrl !== undefined
            ? { authorizeUrl: accountRes.value.attempt.authorizeUrl }
            : {}),
        });
      }

      const nextSettings = settingsRes.ok ? settingsRes.value : null;
      if (nextSettings !== null) {
        setSettingsDesc(nextSettings);
      }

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
        }
      }
      setCredentials(mergedCreds);

      return latestCatalog;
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

  const googleRow = useMemo(
    () => directoryRows.find((row) => row.provider === GOOGLE_AI_STUDIO_PROVIDER_ID),
    [directoryRows],
  );

  useEffect(() => {
    if (!googleInitializedFromSettings && googleRow !== undefined && settingsDesc !== null) {
      setGoogleBaseUrlInput(googleRow.profile.baseURL ?? '');
      setGoogleModelsInput(googleRow.profile.modelIds.join(', '));
      setGoogleInitializedFromSettings(true);
    }
  }, [googleInitializedFromSettings, googleRow, settingsDesc]);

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

  const applyDefaultModelSelection = async (provider: string, model: string): Promise<boolean> => {
    const rpcRes = await rpc.call('models/setDefault', { provider, model });
    if (!rpcRes.ok) {
      setErrorMessage(rpcRes.error.message);
      return false;
    }
    if (activeSessionId !== undefined) {
      await remote.session.selectModel({
        sessionId: activeSessionId,
        provider,
        model,
      });
    }
    return true;
  };

  const handleSelectDefaultModel = async (provider: string, model: string): Promise<void> => {
    setBusy(true);
    setErrorMessage(null);
    setStatusNotice(null);
    try {
      const ok = await applyDefaultModelSelection(provider, model);
      if (ok) {
        await loadSettingsState();
        setStatusNotice(`${provider} / ${model}`);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleConnectGoogleAiStudio = async (): Promise<void> => {
    if (googleRow === undefined) {
      return;
    }
    setBusy(true);
    setErrorMessage(null);
    setStatusNotice(null);
    try {
      const trimmedSecret = googleSecretInput.trim();
      if (trimmedSecret.length > 0) {
        const credRes = await remote.credentials.set(googleRow.credentialRef, trimmedSecret);
        if (!credRes.ok) {
          setErrorMessage(credRes.error.message);
          return;
        }
        setGoogleSecretInput('');
      }

      const plan = buildEnableProviderMutation({
        settingsNs: googleRow.settingsNs,
        settingsPath: googleRow.settingsPath,
        ...(googleRow.namespaceRevision !== undefined
          ? { expectedRevision: googleRow.namespaceRevision }
          : {}),
        declared: false,
        credentialRef: googleRow.credentialRef,
        baseURL: googleBaseUrlInput,
        modelIds: parseModelIdList(googleModelsInput),
      });

      const mutated = await mutateSettingsNamespace(
        plan.settingsNs,
        plan.ops,
        plan.expectedRevision,
      );
      if (!mutated) {
        return;
      }

      const refreshedCatalog = await loadSettingsState();
      if (refreshedCatalog !== null) {
        const googleGroup = refreshedCatalog.groups.find(
          (g) => g.id === GOOGLE_AI_STUDIO_PROVIDER_ID,
        );
        const currentDefaultRoutable = refreshedCatalog.routableProviders.includes(
          refreshedCatalog.defaultProvider,
        );
        if (
          googleGroup !== undefined &&
          (!currentDefaultRoutable ||
            refreshedCatalog.defaultProvider !== GOOGLE_AI_STUDIO_PROVIDER_ID)
        ) {
          const preferredModel = pickPreferredGoogleModel(googleGroup.models);
          if (preferredModel !== undefined) {
            const switched = await applyDefaultModelSelection(
              GOOGLE_AI_STUDIO_PROVIDER_ID,
              preferredModel,
            );
            if (switched) {
              await loadSettingsState();
              setStatusNotice(`${GOOGLE_AI_STUDIO_PROVIDER_ID} / ${preferredModel}`);
              return;
            }
          }
        }
      }
      setStatusNotice(googleRow.displayName);
    } finally {
      setBusy(false);
    }
  };

  const handleDiscoverGoogleModels = async (): Promise<void> => {
    if (googleRow === undefined) {
      return;
    }
    setBusy(true);
    setErrorMessage(null);
    try {
      const trimmedKey = googleSecretInput.trim();
      const trimmedBaseUrl = googleBaseUrlInput.trim();
      const request =
        trimmedKey.length > 0 || trimmedBaseUrl.length > 0
          ? {
              api: 'google-generative-ai',
              baseURL:
                trimmedBaseUrl.length > 0 ? trimmedBaseUrl : GOOGLE_AI_STUDIO_DEFAULT_BASE_URL,
              ...(trimmedKey.length > 0 ? { apiKey: trimmedKey } : {}),
            }
          : { provider: GOOGLE_AI_STUDIO_PROVIDER_ID };
      const res = await remote.llm.discoverModels(googleRow.settingsNs, request);
      if (res.ok) {
        setGoogleDiscovered(res.value);
      } else {
        setErrorMessage(res.error.message);
      }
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

  const handleDiscoverProviderModels = async (row: ProviderDirectoryRow): Promise<void> => {
    const draft = providerDrafts[row.provider] ?? createDraftFromRow(row);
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
        setDiscoveredByProvider((prev) => ({ ...prev, [row.provider]: res.value }));
      } else {
        setErrorMessage(res.error.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSaveProviderRoute = async (row: ProviderDirectoryRow): Promise<void> => {
    const draft = providerDrafts[row.provider] ?? createDraftFromRow(row);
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
          return;
        }
        updateProviderDraft(row.provider, row, { secretValue: '' });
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
    } finally {
      setBusy(false);
    }
  };

  const handleDiscoverCustomGateway = async (): Promise<void> => {
    const trimmedBaseUrl = customBaseUrl.trim();
    if (trimmedBaseUrl.length === 0) {
      return;
    }
    setBusy(true);
    setErrorMessage(null);
    try {
      const trimmedSecret = customSecret.trim();
      const res = await remote.llm.discoverModels(PI_AI_SETTINGS_NS, {
        api: customProtocol,
        baseURL: trimmedBaseUrl,
        ...(trimmedSecret.length > 0 ? { apiKey: trimmedSecret } : {}),
      });
      if (res.ok) {
        setCustomDiscovered(res.value);
        if (customModelsText.trim().length === 0 && res.value.length > 0) {
          setCustomModelsText(res.value.map((m) => m.id).join(', '));
        }
      } else {
        setErrorMessage(res.error.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleAddCustomGateway = async (): Promise<void> => {
    const routeId = customRouteId.trim();
    const baseURL = customBaseUrl.trim();
    const modelIds = parseModelIdList(customModelsText);
    if (!isValidCustomRouteId(routeId) || baseURL.length === 0 || modelIds.length === 0) {
      return;
    }
    setBusy(true);
    setErrorMessage(null);
    setStatusNotice(null);
    try {
      const effectiveRef = isValidCredentialRef(customCredRef)
        ? customCredRef.trim()
        : deriveDefaultCredentialRef(routeId);
      const trimmedSecret = customSecret.trim();
      if (trimmedSecret.length > 0) {
        const credRes = await remote.credentials.set(effectiveRef, trimmedSecret);
        if (!credRes.ok) {
          setErrorMessage(credRes.error.message);
          return;
        }
      }

      const piAiRev = settingsDesc?.namespaces.find((ns) => ns.ns === PI_AI_SETTINGS_NS)?.revision;
      const plan = buildEnableProviderMutation({
        settingsNs: PI_AI_SETTINGS_NS,
        settingsPath: ['providers', routeId],
        ...(piAiRev !== undefined ? { expectedRevision: piAiRev } : {}),
        declared: true,
        credentialRef: effectiveRef,
        ...(customDisplayName.trim().length > 0 ? { displayName: customDisplayName.trim() } : {}),
        api: customProtocol,
        baseURL,
        modelIds,
      });

      const ok = await mutateSettingsNamespace(plan.settingsNs, plan.ops, plan.expectedRevision);
      if (ok) {
        setCustomRouteId('');
        setCustomDisplayName('');
        setCustomBaseUrl('');
        setCustomCredRef('');
        setCustomSecret('');
        setCustomModelsText('');
        setCustomDiscovered([]);
        await loadSettingsState();
        setStatusNotice(routeId);
      }
    } finally {
      setBusy(false);
    }
  };

  const buildAccountClientMeta = () => ({
    version: '0.1.0',
    locale: i18n.getSnapshot().locale,
    timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
  });

  const handleSaveCredential = async (): Promise<void> => {
    const ref = credRefInput.trim();
    const val = credValInput.trim();
    if (!isValidCredentialRef(ref) || val.length === 0) {
      return;
    }
    setBusy(true);
    setErrorMessage(null);
    setStatusNotice(null);
    try {
      const res = await remote.credentials.set(ref, val);
      if (res.ok) {
        setCredValInput('');
        await loadSettingsState();
        setStatusNotice(ref);
      } else {
        setErrorMessage(res.error.message);
      }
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

  const settingsReadOnly = settingsDesc !== null && !settingsDesc.writable;
  const googleCredConfigured = googleRow?.credentialInfo?.configured === true;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-surface-canvas p-6 text-fg-primary">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-xl font-semibold tracking-tight text-fg-primary">
              {formatFluentMessage(l10n, 'settings-title')}
            </h1>
            <p className="text-sm text-fg-secondary">
              {formatFluentMessage(l10n, 'settings-subtitle')}
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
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
        </header>

        {errorMessage !== null && (
          <Badge variant="danger">
            {formatFluentMessage(l10n, 'settings-error-banner', { message: errorMessage })}
          </Badge>
        )}

        {statusNotice !== null && (
          <Badge variant="success">
            {formatFluentMessage(l10n, 'settings-notice-saved', { target: statusNotice })}
          </Badge>
        )}

        {/* 1. Google AI Studio (Gemini) Dedicated First-Class Quick-Connect Card */}
        {googleRow !== undefined && (
          <Card className="border-accent-primary/40">
            <CardHeader>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Sparkles className="h-4 w-4 text-accent-primary" aria-hidden="true" />
                    <CardTitle>{formatFluentMessage(l10n, 'settings-google-title')}</CardTitle>
                    <Badge variant={googleRow.active ? 'success' : 'muted'}>
                      {formatFluentMessage(
                        l10n,
                        googleRow.active
                          ? 'settings-google-status-active'
                          : 'settings-google-status-dormant',
                      )}
                    </Badge>
                    <Badge variant={googleCredConfigured ? 'accent' : 'muted'}>
                      {googleRow.credentialRef}
                      {' · '}
                      {formatFluentMessage(
                        l10n,
                        googleCredConfigured
                          ? 'settings-credential-configured'
                          : 'settings-credential-unconfigured',
                      )}
                    </Badge>
                  </div>
                  <CardDescription>
                    {formatFluentMessage(l10n, 'settings-google-subtitle')}
                  </CardDescription>
                </div>

                <Button variant="ghost" size="sm" asChild>
                  <a
                    href={GOOGLE_AI_STUDIO_KEY_CONSOLE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{formatFluentMessage(l10n, 'settings-google-get-key')}</span>
                  </a>
                </Button>
              </div>
            </CardHeader>

            <CardContent className="space-y-4">
              {googleRow.error !== undefined && <Badge variant="danger">{googleRow.error}</Badge>}

              <div className="grid gap-3 md:grid-cols-2">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-medium text-fg-secondary">
                    <span>
                      {formatFluentMessage(l10n, 'settings-google-key-label', {
                        credRef: googleRow.credentialRef,
                      })}
                    </span>
                    {googleRow.credentialInfo?.masked !== undefined && (
                      <span className="font-mono text-fg-muted">
                        {googleRow.credentialInfo.masked}
                      </span>
                    )}
                  </div>
                  <Input
                    type="password"
                    value={googleSecretInput}
                    onChange={(event) => setGoogleSecretInput(event.target.value)}
                    placeholder={formatFluentAttribute(
                      l10n,
                      'settings-google-key-input',
                      'placeholder',
                    )}
                    aria-label={formatFluentAttribute(
                      l10n,
                      'settings-google-key-input',
                      'aria-label',
                    )}
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-fg-secondary">
                    {formatFluentMessage(l10n, 'settings-google-baseurl-label', {
                      defaultUrl: googleRow.defaultBaseURL ?? GOOGLE_AI_STUDIO_DEFAULT_BASE_URL,
                    })}
                  </div>
                  <Input
                    value={googleBaseUrlInput}
                    onChange={(event) => setGoogleBaseUrlInput(event.target.value)}
                    placeholder={formatFluentAttribute(
                      l10n,
                      'settings-google-baseurl-input',
                      'placeholder',
                    )}
                    aria-label={formatFluentAttribute(
                      l10n,
                      'settings-google-baseurl-input',
                      'aria-label',
                    )}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-xs font-medium text-fg-secondary">
                  {formatFluentMessage(l10n, 'settings-google-models-label')}
                </div>
                <Input
                  value={googleModelsInput}
                  onChange={(event) => setGoogleModelsInput(event.target.value)}
                  placeholder={formatFluentAttribute(
                    l10n,
                    'settings-google-models-input',
                    'placeholder',
                  )}
                  aria-label={formatFluentAttribute(
                    l10n,
                    'settings-google-models-input',
                    'aria-label',
                  )}
                />
              </div>

              {googleDiscovered.length > 0 && (
                <div className="space-y-2 rounded-lg border border-border-subtle bg-surface-canvas p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-fg-secondary">
                      {formatFluentMessage(l10n, 'settings-provider-discovered-count', {
                        count: googleDiscovered.length,
                      })}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setGoogleModelsInput(googleDiscovered.map((m) => m.id).join(', '))
                      }
                    >
                      {formatFluentMessage(l10n, 'settings-provider-apply-all-discovered')}
                    </Button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {googleDiscovered.map((model) => (
                      <button
                        key={model.id}
                        type="button"
                        onClick={() => {
                          const existing = parseModelIdList(googleModelsInput);
                          if (!existing.includes(model.id)) {
                            setGoogleModelsInput([...existing, model.id].join(', '));
                          }
                        }}
                        className="rounded-md border border-border-subtle bg-surface-panel px-2 py-0.5 font-mono text-xs text-fg-secondary transition-colors hover:border-accent-primary hover:text-accent-primary cursor-pointer"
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
                    disabled={
                      busy ||
                      settingsReadOnly ||
                      (!googleCredConfigured && googleSecretInput.trim().length === 0)
                    }
                    onClick={() => {
                      void handleConnectGoogleAiStudio();
                    }}
                  >
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{formatFluentMessage(l10n, 'settings-google-connect')}</span>
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => {
                      void handleDiscoverGoogleModels();
                    }}
                  >
                    <Search className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{formatFluentMessage(l10n, 'settings-google-discover')}</span>
                  </Button>
                </div>

                {(googleRow.active || googleRow.configuredInSettings) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy || settingsReadOnly}
                    onClick={() => {
                      void handleDisableProviderRoute(googleRow);
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-status-danger" aria-hidden="true" />
                    <span>{formatFluentMessage(l10n, 'settings-google-disable')}</span>
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        )}

        {/* 2. Active Model Catalog & One-Click Global Default Route Switcher */}
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Cpu className="h-4 w-4 text-accent-primary" aria-hidden="true" />
                  <CardTitle>{formatFluentMessage(l10n, 'settings-section-models')}</CardTitle>
                </div>
                <CardDescription>
                  {formatFluentMessage(l10n, 'settings-models-desc')}
                </CardDescription>
              </div>
              {modelCatalog !== null && (
                <Badge variant="accent">
                  {formatFluentMessage(l10n, 'settings-default-model', {
                    provider: modelCatalog.defaultProvider,
                    model: modelCatalog.defaultModel,
                  })}
                </Badge>
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {modelCatalog === null || modelCatalog.groups.length === 0 ? (
              <p className="text-xs text-fg-muted">
                {formatFluentMessage(l10n, 'settings-models-empty')}
              </p>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {modelCatalog.groups.map((group) => (
                  <div
                    key={group.id}
                    className="rounded-lg border border-border-subtle bg-surface-canvas p-3"
                  >
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-fg-primary">{group.name}</span>
                      <span className="font-mono text-xs text-fg-muted">{group.id}</span>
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
                              void handleSelectDefaultModel(group.id, model.id);
                            }}
                            className={cn(
                              'inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs transition-colors cursor-pointer disabled:cursor-default',
                              isDefault
                                ? 'border-accent-primary bg-accent-primary/15 font-semibold text-accent-primary'
                                : 'border-border-subtle bg-surface-panel text-fg-secondary hover:border-accent-primary/60 hover:text-fg-primary',
                            )}
                          >
                            {isDefault && <Check className="h-3 w-3 shrink-0" aria-hidden="true" />}
                            <span>{model.name}</span>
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

        {/* 3. Full DSH Multi-Provider Ecosystem Directory (42+ Built-in & Declared Routes) */}
        <Card>
          <CardHeader>
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Globe className="h-4 w-4 text-accent-primary" aria-hidden="true" />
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

            <div className="space-y-2">
              {filteredProviderRows.map((row) => {
                const expanded = expandedProviderId === row.provider;
                const draft = providerDrafts[row.provider] ?? createDraftFromRow(row);
                const discovered = discoveredByProvider[row.provider] ?? [];
                const credConfigured = row.credentialInfo?.configured === true;

                return (
                  <div
                    key={row.provider}
                    className={cn(
                      'rounded-lg border bg-surface-canvas transition-colors',
                      row.active ? 'border-accent-primary/40' : 'border-border-subtle',
                    )}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-fg-primary">
                          {row.displayName}
                        </span>
                        <span className="font-mono text-xs text-fg-muted">{row.provider}</span>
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
                      <div className="space-y-3 border-t border-border-subtle bg-surface-panel/60 p-3.5">
                        {row.error !== undefined && <Badge variant="danger">{row.error}</Badge>}

                        <div className="grid gap-3 md:grid-cols-2">
                          <div className="space-y-1">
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

                          <div className="space-y-1">
                            <div className="flex items-center justify-between text-xs font-medium text-fg-secondary">
                              <span>
                                {formatFluentMessage(l10n, 'settings-provider-secret-label')}
                              </span>
                              {row.credentialInfo?.masked !== undefined && (
                                <span className="font-mono text-fg-muted">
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
                        </div>

                        <div className="grid gap-3 md:grid-cols-2">
                          <div className="space-y-1">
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

                          <div className="space-y-1">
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
                              disabled={busy || settingsReadOnly}
                              onClick={() => {
                                void handleSaveProviderRoute(row);
                              }}
                            >
                              {formatFluentMessage(l10n, 'settings-provider-save-enable')}
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={busy}
                              onClick={() => {
                                void handleDiscoverProviderModels(row);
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
                              disabled={busy || settingsReadOnly}
                              onClick={() => {
                                void handleDisableProviderRoute(row);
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

            {providerSearch.trim().length === 0 &&
              directoryRows.length > FEATURED_VISIBLE_FLOOR && (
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

        {/* 4. Add Custom Compatible Gateway (Google Generative AI / OpenAI / Anthropic) */}
        <Card>
          <CardHeader>
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Plus className="h-4 w-4 text-accent-primary" aria-hidden="true" />
                <CardTitle>{formatFluentMessage(l10n, 'settings-custom-title')}</CardTitle>
              </div>
              <CardDescription>
                {formatFluentMessage(l10n, 'settings-custom-subtitle')}
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid gap-3 md:grid-cols-3">
              <div className="space-y-1">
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

              <div className="space-y-1">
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

              <div className="space-y-1">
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
            </div>

            <div className="grid gap-3 md:grid-cols-3">
              <div className="space-y-1">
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

              <div className="space-y-1">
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

              <div className="space-y-1">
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

            <div className="space-y-1">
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

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="default"
                size="sm"
                disabled={
                  busy ||
                  settingsReadOnly ||
                  !isValidCustomRouteId(customRouteId) ||
                  customBaseUrl.trim().length === 0 ||
                  parseModelIdList(customModelsText).length === 0
                }
                onClick={() => {
                  void handleAddCustomGateway();
                }}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'settings-custom-add')}</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={busy || customBaseUrl.trim().length === 0}
                onClick={() => {
                  void handleDiscoverCustomGateway();
                }}
              >
                <Search className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'settings-provider-discover')}</span>
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* 5. Appearance & Localization */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Palette className="h-4 w-4 text-accent-primary" aria-hidden="true" />
              <CardTitle>{formatFluentMessage(l10n, 'settings-section-appearance')}</CardTitle>
            </div>
          </CardHeader>
          <CardContent>
            <AppearanceControls layout="full" />
          </CardContent>
        </Card>

        {/* 6. Generic Credential Vault */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-accent-primary" aria-hidden="true" />
              <CardTitle>{formatFluentMessage(l10n, 'settings-section-credentials')}</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap gap-2">
              {COMMON_CREDENTIAL_REFS.map((refName) => {
                const info = credentials[refName];
                const configured = info?.configured === true;
                return (
                  <div
                    key={refName}
                    className="flex items-center gap-2 rounded-lg border border-border-subtle bg-surface-canvas px-3 py-1.5 text-xs"
                  >
                    <span className="font-mono font-medium text-fg-primary">{refName}</span>
                    <Badge variant={configured ? 'success' : 'muted'}>
                      {formatFluentMessage(
                        l10n,
                        configured
                          ? 'settings-credential-configured'
                          : 'settings-credential-unconfigured',
                      )}
                    </Badge>
                    {info?.masked !== undefined && (
                      <span className="font-mono text-fg-muted">{info.masked}</span>
                    )}
                    {configured && info?.writable === true && (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        onClick={() => {
                          void handleUnsetCredential(refName);
                        }}
                      >
                        {formatFluentMessage(l10n, 'settings-credential-clear')}
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="grid gap-2 sm:grid-cols-[1fr_1.5fr_auto]">
              <Input
                value={credRefInput}
                onChange={(event) => setCredRefInput(event.target.value)}
                placeholder={formatFluentAttribute(
                  l10n,
                  'settings-credential-ref-input',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(
                  l10n,
                  'settings-credential-ref-input',
                  'aria-label',
                )}
              />
              <Input
                type="password"
                value={credValInput}
                onChange={(event) => setCredValInput(event.target.value)}
                placeholder={formatFluentAttribute(
                  l10n,
                  'settings-credential-value-input',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(
                  l10n,
                  'settings-credential-value-input',
                  'aria-label',
                )}
              />
              <Button
                variant="default"
                disabled={
                  busy || !isValidCredentialRef(credRefInput) || credValInput.trim().length === 0
                }
                onClick={() => {
                  void handleSaveCredential();
                }}
              >
                {formatFluentMessage(l10n, 'settings-credential-save')}
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* 7. DeepSeek Account OAuth Direct Connection */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <UserCheck className="h-4 w-4 text-accent-primary" aria-hidden="true" />
                <CardTitle>{formatFluentMessage(l10n, 'settings-section-account')}</CardTitle>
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
                disabled={busy}
                onClick={() => {
                  void handleSignOut();
                }}
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'settings-account-sign-out')}</span>
              </Button>
            ) : (
              <Button
                variant="default"
                size="sm"
                disabled={busy}
                onClick={() => {
                  void handleSignIn();
                }}
              >
                <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'settings-account-sign-in')}</span>
              </Button>
            )}

            {accountState?.usageUrl !== undefined && (
              <Button variant="ghost" size="sm" asChild>
                <a href={accountState.usageUrl} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'settings-account-usage')}</span>
                </a>
              </Button>
            )}
          </CardContent>
        </Card>

        {/* 8. Host Settings Namespaces Summary */}
        {settingsDesc !== null && (
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <SlidersHorizontal className="h-4 w-4 text-accent-primary" aria-hidden="true" />
                  <CardTitle>
                    {formatFluentMessage(l10n, 'settings-section-namespaces', {
                      count: settingsDesc.namespaces.length,
                    })}
                  </CardTitle>
                </div>
                <Badge variant={settingsDesc.writable ? 'success' : 'muted'}>
                  {formatFluentMessage(
                    l10n,
                    settingsDesc.writable
                      ? 'settings-namespaces-writable'
                      : 'settings-namespaces-readonly',
                  )}
                </Badge>
              </div>
              <CardDescription>
                {settingsDesc.namespaces.map((ns) => ns.ns).join(' · ')}
              </CardDescription>
            </CardHeader>
          </Card>
        )}
      </div>
    </div>
  );
}
