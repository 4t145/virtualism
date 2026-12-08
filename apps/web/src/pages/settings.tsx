import type { CredentialInfo, SettingsDescribeValue } from '@deepseek-ai/dsh-api-remotes/client';
import { useLocalization } from '@fluent/react';
import {
  Cpu,
  ExternalLink,
  KeyRound,
  LogIn,
  LogOut,
  Palette,
  RefreshCw,
  SlidersHorizontal,
  UserCheck,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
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
  Input,
  useTavernShell,
} from '../shared/ui.ts';

const COMMON_CREDENTIAL_REFS = ['DEEPSEEK_API_KEY', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY'] as const;

interface ModelCatalogView {
  readonly defaultProvider: string;
  readonly defaultModel: string;
  readonly groups: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly models: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  }>;
}

interface AccountStatusView {
  readonly status: 'signed-out' | 'credential-stored';
  readonly usageUrl: string;
  readonly authorizeUrl?: string;
}

export function SettingsPage() {
  const { l10n } = useLocalization();
  const { remote, i18n } = useTavernShell();

  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [modelCatalog, setModelCatalog] = useState<ModelCatalogView | null>(null);
  const [credentials, setCredentials] = useState<Readonly<Record<string, CredentialInfo>>>({});
  const [credRefInput, setCredRefInput] = useState('DEEPSEEK_API_KEY');
  const [credValInput, setCredValInput] = useState('');
  const [accountState, setAccountState] = useState<AccountStatusView | null>(null);
  const [settingsDesc, setSettingsDesc] = useState<SettingsDescribeValue | null>(null);

  const loadSettingsState = useCallback(async (): Promise<void> => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const [modelsRes, credsRes, accountRes, settingsRes] = await Promise.all([
        remote.models.catalog(),
        remote.credentials.describe([...COMMON_CREDENTIAL_REFS]),
        remote.account.getState(),
        remote.settings.describe(),
      ]);

      if (modelsRes.ok) {
        setModelCatalog({
          defaultProvider: modelsRes.value.default.provider,
          defaultModel: modelsRes.value.default.model,
          groups: modelsRes.value.groups.map((g) => ({
            id: g.id,
            name: g.name,
            models: g.models.map((m) => ({ id: m.id, name: m.name })),
          })),
        });
      }

      if (credsRes.ok) {
        setCredentials(credsRes.value);
      }

      if (accountRes.ok) {
        setAccountState({
          status: accountRes.value.status,
          usageUrl: accountRes.value.links.usageUrl,
          ...(accountRes.value.attempt?.authorizeUrl !== undefined
            ? { authorizeUrl: accountRes.value.attempt.authorizeUrl }
            : {}),
        });
      }

      if (settingsRes.ok) {
        setSettingsDesc(settingsRes.value);
      }
    } finally {
      setLoading(false);
    }
  }, [remote.account, remote.credentials, remote.models, remote.settings]);

  useEffect(() => {
    void loadSettingsState();
  }, [loadSettingsState]);

  const buildAccountClientMeta = () => ({
    version: '0.1.0',
    locale: i18n.getSnapshot().locale,
    timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
  });

  const handleSaveCredential = async (): Promise<void> => {
    const ref = credRefInput.trim();
    const val = credValInput.trim();
    if (ref.length === 0 || val.length === 0) {
      return;
    }
    setBusy(true);
    setErrorMessage(null);
    try {
      const res = await remote.credentials.set(ref, val);
      if (res.ok) {
        setCredValInput('');
        await loadSettingsState();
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
    try {
      const res = await remote.credentials.unset(ref);
      if (res.ok) {
        await loadSettingsState();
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

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Cpu className="h-4 w-4 text-accent-primary" aria-hidden="true" />
                <CardTitle>{formatFluentMessage(l10n, 'settings-section-models')}</CardTitle>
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
                    <div className="mb-2 text-xs font-semibold text-fg-primary">{group.name}</div>
                    <div className="flex flex-wrap gap-1.5">
                      {group.models.map((model) => (
                        <Badge key={`${group.id}:${model.id}`} variant="muted">
                          {model.name}
                        </Badge>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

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
                  busy || credRefInput.trim().length === 0 || credValInput.trim().length === 0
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
