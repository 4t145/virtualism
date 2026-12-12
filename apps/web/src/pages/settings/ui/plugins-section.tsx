import { useLocalization } from '@fluent/react';
import type { PendingCodeTrustSummary } from '@virtualism/shared';
import { ShieldAlert, Upload } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  BundleDropzone,
  CodeTrustDialog,
  createBundleImportApi,
  createBundleImportFlowStore,
} from '../../../features/bundle-import.ts';
import {
  type DownloadedBundlePayload,
  PluginMarketWorkspace,
} from '../../../features/plugin-market.ts';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  useTavernShell,
} from '../../../shared/ui.ts';

export function PluginsSection() {
  const { l10n } = useLocalization();
  const { rpc } = useTavernShell();

  const [pendingTrusts, setPendingTrusts] = useState<readonly PendingCodeTrustSummary[]>([]);
  const [lastImportedItemName, setLastImportedItemName] = useState<string | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);

  const loadPendingTrusts = useCallback(
    async (signal?: AbortSignal): Promise<void> => {
      const res = await rpc.call('assets/list', {}, signal);
      if (res.ok) {
        setPendingTrusts(res.value.pendingCodeTrust);
      }
    },
    [rpc],
  );

  const importStore = useMemo(
    () =>
      createBundleImportFlowStore({
        api: createBundleImportApi(rpc),
        onImported: () => {
          setRefreshVersion((prev) => prev + 1);
          void loadPendingTrusts();
        },
      }),
    [rpc, loadPendingTrusts],
  );

  const importState = useSyncExternalStore(
    importStore.subscribe,
    importStore.getSnapshot,
    importStore.getSnapshot,
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadPendingTrusts(controller.signal);
    return () => {
      controller.abort();
    };
  }, [loadPendingTrusts]);

  const handleImportDownloadedBundle = async (
    payload: Readonly<DownloadedBundlePayload>,
    itemName: string,
  ): Promise<void> => {
    setLastImportedItemName(itemName);
    await importStore.importFile(payload);
  };

  const importFeedback =
    importState.kind === 'rejected' ? (
      <Badge variant="danger" className="max-w-full whitespace-normal break-words">
        {formatFluentMessage(l10n, 'market-error-banner', { message: importState.message })}
      </Badge>
    ) : importState.kind === 'imported' && lastImportedItemName !== null ? (
      <Badge variant="success" className="max-w-full whitespace-normal break-words">
        {(importState.layerCount !== undefined && importState.layerCount > 0) ||
        importState.counts.worlds + importState.counts.characters + importState.counts.scenarios ===
          0
          ? formatFluentMessage(l10n, 'market-static-import-layers-success', {
              name: lastImportedItemName,
              layers: importState.layerCount ?? 0,
            })
          : formatFluentMessage(l10n, 'market-static-import-success', {
              name: lastImportedItemName,
              worlds: importState.counts.worlds,
              characters: importState.counts.characters,
              scenarios: importState.counts.scenarios,
            })}
      </Badge>
    ) : null;

  return (
    <div className="min-w-0 space-y-5">
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Upload className="h-4 w-4 shrink-0 text-accent-primary" aria-hidden="true" />
            <CardTitle>{formatFluentMessage(l10n, 'settings-plugins-upload-title')}</CardTitle>
          </div>
          <CardDescription>
            {formatFluentMessage(l10n, 'settings-plugins-upload-desc')}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <BundleDropzone store={importStore} />

          {pendingTrusts.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-status-warning/40 bg-surface-canvas px-3.5 py-2.5">
              <div className="flex min-w-0 flex-1 items-center gap-2 text-xs text-status-warning">
                <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {formatFluentMessage(l10n, 'settings-plugins-pending-trust-banner', {
                    count: pendingTrusts.length,
                  })}
                </span>
              </div>
              <Button
                variant="outline"
                size="sm"
                className="shrink-0 whitespace-nowrap"
                onClick={() => {
                  const first = pendingTrusts[0];
                  if (first !== undefined) {
                    importStore.presentPendingTrust(first);
                  }
                }}
              >
                {formatFluentMessage(l10n, 'settings-plugins-pending-trust-review')}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      <PluginMarketWorkspace
        defaultTab="installed"
        refreshVersion={refreshVersion}
        importFeedback={importFeedback}
        onImportDownloadedBundle={handleImportDownloadedBundle}
      />

      <CodeTrustDialog store={importStore} />
    </div>
  );
}
