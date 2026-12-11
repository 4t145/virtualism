import { useLocalization } from '@fluent/react';
import { useMemo, useState, useSyncExternalStore } from 'react';
import {
  CodeTrustDialog,
  createBundleImportApi,
  createBundleImportFlowStore,
} from '../features/bundle-import.ts';
import { type DownloadedBundlePayload, PluginMarketWorkspace } from '../features/plugin-market.ts';
import { formatFluentMessage } from '../shared/i18n.ts';
import { Badge, useTavernShell } from '../shared/ui.ts';

export function MarketPage() {
  const { l10n } = useLocalization();
  const { rpc } = useTavernShell();

  const [lastImportedItemName, setLastImportedItemName] = useState<string | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);

  const importStore = useMemo(
    () =>
      createBundleImportFlowStore({
        api: createBundleImportApi(rpc),
        onImported: () => {
          setRefreshVersion((prev) => prev + 1);
        },
      }),
    [rpc],
  );
  const importState = useSyncExternalStore(
    importStore.subscribe,
    importStore.getSnapshot,
    importStore.getSnapshot,
  );

  const handleImportDownloadedBundle = async (
    payload: Readonly<DownloadedBundlePayload>,
    itemName: string,
  ): Promise<void> => {
    setLastImportedItemName(itemName);
    await importStore.importFile(payload);
  };

  const importFeedback =
    importState.kind === 'rejected' ? (
      <Badge variant="danger">
        {formatFluentMessage(l10n, 'market-error-banner', { message: importState.message })}
      </Badge>
    ) : importState.kind === 'imported' && lastImportedItemName !== null ? (
      <Badge variant="success">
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
    <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-surface-canvas p-6 text-fg-primary">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-border-subtle pb-4">
          <div className="space-y-1">
            <h1 className="text-xl font-semibold tracking-tight text-fg-primary">
              {formatFluentMessage(l10n, 'market-title')}
            </h1>
            <p className="text-sm text-fg-secondary">
              {formatFluentMessage(l10n, 'market-subtitle')}
            </p>
          </div>
        </header>

        <PluginMarketWorkspace
          defaultTab="feeds"
          refreshVersion={refreshVersion}
          importFeedback={importFeedback}
          onImportDownloadedBundle={handleImportDownloadedBundle}
        />
      </div>

      <CodeTrustDialog store={importStore} />
    </div>
  );
}
