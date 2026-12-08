import { useLocalization } from '@fluent/react';
import { ShieldAlert } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../shared/ui.ts';
import type { BundleImportFlowStore } from '../model/import-flow-store.ts';

export interface CodeTrustDialogProps {
  readonly store: BundleImportFlowStore;
}

export function CodeTrustDialog({ store }: CodeTrustDialogProps) {
  const { l10n } = useLocalization();
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);

  if (state.kind !== 'awaiting-code-trust') {
    return null;
  }

  const { pending, submitting } = state;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !submitting) {
          store.reset();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <div className="flex items-center gap-2 text-status-warning">
            <ShieldAlert className="h-5 w-5 shrink-0" aria-hidden="true" />
            <DialogTitle>{formatFluentMessage(l10n, 'bundle-trust-dialog-title')}</DialogTitle>
          </div>
          <DialogDescription>
            {formatFluentMessage(l10n, 'bundle-trust-dialog-desc', {
              pkgName: `${pending.packageName}@${pending.version}`,
              entryCount: pending.codeEntries.length,
            })}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 text-xs">
          <div className="space-y-1.5">
            <div className="font-semibold text-fg-primary">
              {formatFluentMessage(l10n, 'bundle-trust-entries-heading')}
            </div>
            <ul className="max-h-32 space-y-1 overflow-y-auto rounded-lg border border-border-subtle bg-surface-canvas p-2.5 font-mono text-fg-secondary">
              {pending.codeEntries.map((entry) => (
                <li key={entry} className="truncate">
                  {entry}
                </li>
              ))}
            </ul>
          </div>

          <div className="space-y-1.5">
            <div className="font-semibold text-fg-primary">
              {formatFluentMessage(l10n, 'bundle-trust-deps-heading')}
            </div>
            {pending.externalCodeDeps.length === 0 ? (
              <p className="text-fg-muted">
                {formatFluentMessage(l10n, 'bundle-trust-deps-empty')}
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {pending.externalCodeDeps.map((dep) => (
                  <Badge key={dep} variant="warning">
                    {dep}
                  </Badge>
                ))}
              </div>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            disabled={submitting}
            onClick={() => {
              void store.resolveCodeTrust(false);
            }}
          >
            {formatFluentMessage(l10n, 'bundle-trust-reject')}
          </Button>
          <Button
            variant="destructive"
            disabled={submitting}
            onClick={() => {
              void store.resolveCodeTrust(true);
            }}
          >
            {formatFluentMessage(l10n, 'bundle-trust-approve')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
