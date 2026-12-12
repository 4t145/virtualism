import { useLocalization } from '@fluent/react';
import { KeyRound, SlidersHorizontal } from 'lucide-react';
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
  Input,
} from '../../../shared/ui.ts';
import { COMMON_CREDENTIAL_REFS, isValidCredentialRef } from '../model/provider-directory.ts';
import type { SettingsCredentialsProps } from '../model/settings-types.ts';

export function CredentialsSection({
  busy,
  credentials,
  directoryRows,
  settingsDesc,
  onSaveCredential,
  onUnsetCredential,
}: SettingsCredentialsProps) {
  const { l10n } = useLocalization();
  const [credRefInput, setCredRefInput] = useState<string>(COMMON_CREDENTIAL_REFS[0]);
  const [credValInput, setCredValInput] = useState('');

  const displayedRefs = useMemo(() => {
    const ordered: string[] = [...COMMON_CREDENTIAL_REFS];
    const seen = new Set<string>(ordered);
    for (const row of directoryRows) {
      if ((row.active || row.configuredInSettings) && !seen.has(row.credentialRef)) {
        seen.add(row.credentialRef);
        ordered.push(row.credentialRef);
      }
    }
    for (const [refName, info] of Object.entries(credentials)) {
      if (info.configured && !seen.has(refName)) {
        seen.add(refName);
        ordered.push(refName);
      }
    }
    return ordered;
  }, [credentials, directoryRows]);

  const handleSave = async (): Promise<void> => {
    const saved = await onSaveCredential(credRefInput, credValInput);
    if (saved) {
      setCredValInput('');
    }
  };

  return (
    <div className="min-w-0 space-y-5">
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 shrink-0 text-accent-primary" aria-hidden="true" />
            <CardTitle>{formatFluentMessage(l10n, 'settings-section-credentials')}</CardTitle>
          </div>
          <CardDescription>
            {formatFluentMessage(l10n, 'settings-credentials-desc')}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="overflow-x-auto rounded-lg border border-border-subtle bg-surface-canvas">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-border-subtle bg-surface-panel/70 text-fg-secondary">
                  <th className="whitespace-nowrap px-3.5 py-2.5 font-medium">
                    {formatFluentMessage(l10n, 'settings-credentials-col-ref')}
                  </th>
                  <th className="w-24 whitespace-nowrap px-3 py-2.5 font-medium">
                    {formatFluentMessage(l10n, 'settings-credentials-col-status')}
                  </th>
                  <th className="whitespace-nowrap px-3.5 py-2.5 font-medium">
                    {formatFluentMessage(l10n, 'settings-credentials-col-preview')}
                  </th>
                  <th className="whitespace-nowrap px-3.5 py-2.5 text-right font-medium">
                    {formatFluentMessage(l10n, 'settings-credentials-col-actions')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {displayedRefs.map((refName) => {
                  const info = credentials[refName];
                  const configured = info?.configured === true;
                  return (
                    <tr key={refName} className="transition-colors hover:bg-surface-panel/40">
                      <td className="whitespace-nowrap px-3.5 py-2.5 font-mono text-xs font-medium text-fg-primary">
                        {refName}
                      </td>
                      <td className="w-24 whitespace-nowrap px-3 py-2.5">
                        <Badge variant={configured ? 'success' : 'muted'}>
                          {formatFluentMessage(
                            l10n,
                            configured
                              ? 'settings-credential-configured'
                              : 'settings-credential-unconfigured',
                          )}
                        </Badge>
                      </td>
                      <td
                        className="max-w-[9rem] truncate px-3.5 py-2.5 font-mono text-xs text-fg-muted sm:max-w-[14rem] md:max-w-[18rem]"
                        {...(info?.masked !== undefined ? { title: info.masked } : {})}
                      >
                        {info?.masked ?? '—'}
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-2.5 text-right">
                        <div className="inline-flex shrink-0 items-center justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 shrink-0 px-2.5 text-xs whitespace-nowrap"
                            onClick={() => setCredRefInput(refName)}
                          >
                            {formatFluentMessage(l10n, 'settings-credentials-fill-action')}
                          </Button>
                          {configured && info?.writable === true && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 shrink-0 px-2.5 text-xs whitespace-nowrap"
                              disabled={busy}
                              onClick={() => {
                                void onUnsetCredential(refName);
                              }}
                            >
                              {formatFluentMessage(l10n, 'settings-credential-clear')}
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="space-y-2.5 rounded-lg border border-border-subtle bg-surface-canvas p-3.5">
            <div className="text-xs font-semibold text-fg-primary">
              {formatFluentMessage(l10n, 'settings-credentials-write-title')}
            </div>
            <div className="grid items-center gap-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_auto]">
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
                className="h-9 shrink-0 whitespace-nowrap"
                disabled={
                  busy || !isValidCredentialRef(credRefInput) || credValInput.trim().length === 0
                }
                onClick={() => {
                  void handleSave();
                }}
              >
                {formatFluentMessage(l10n, 'settings-credential-save')}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {settingsDesc !== null && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <SlidersHorizontal
                  className="h-4 w-4 shrink-0 text-accent-primary"
                  aria-hidden="true"
                />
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
          </CardHeader>
          <CardContent className="pt-0">
            <div className="flex flex-wrap gap-1.5">
              {settingsDesc.namespaces.map((ns) => (
                <span
                  key={ns.ns}
                  className="inline-flex items-center rounded-md border border-border-subtle bg-surface-canvas px-2 py-0.5 font-mono text-[11px] text-fg-secondary"
                >
                  {ns.ns}
                </span>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
