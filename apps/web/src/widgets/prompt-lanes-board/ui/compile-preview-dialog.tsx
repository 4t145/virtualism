import { useLocalization } from '@fluent/react';
import type { FoldedLayerComposition } from '@virtualism/shared';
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
import { RuntimeProjectionPane } from './runtime-projection-pane.tsx';

export interface CompilePreviewDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly folded: FoldedLayerComposition;
  readonly totalLayerCount: number;
  readonly estimatedPrefixTokens: number;
  readonly hostCompiledTier0?: string;
  readonly targetLabel: string;
}

export function CompilePreviewDialog({
  open,
  onOpenChange,
  folded,
  totalLayerCount,
  estimatedPrefixTokens,
  hostCompiledTier0,
  targetLabel,
}: CompilePreviewDialogProps) {
  const { l10n } = useLocalization();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-compile-preview-dialog="true"
        className="flex max-h-[85vh] max-w-3xl flex-col gap-3.5 overflow-hidden"
      >
        <DialogHeader>
          <div className="flex flex-wrap items-center gap-2 pr-8">
            <DialogTitle>{formatFluentMessage(l10n, 'lanes-compile-dialog-title')}</DialogTitle>
            <Badge variant="muted" className="max-w-[240px] truncate text-[11px]">
              {targetLabel}
            </Badge>
            <Badge variant="muted" className="font-mono text-[10px]">
              {formatFluentMessage(l10n, 'lanes-studio-telemetry-layers', {
                count: totalLayerCount,
              })}
            </Badge>
            <Badge variant="accent" className="font-mono text-[10px]">
              {formatFluentMessage(l10n, 'lanes-studio-telemetry-tokens', {
                tokens: estimatedPrefixTokens,
              })}
            </Badge>
            <Badge
              variant={folded.activeToolNames.length === 0 ? 'success' : 'muted'}
              className="font-mono text-[10px]"
            >
              {formatFluentMessage(l10n, 'lanes-studio-telemetry-tools', {
                count: folded.activeToolNames.length,
              })}
            </Badge>
          </div>
          <DialogDescription>
            {formatFluentMessage(l10n, 'lanes-compile-dialog-desc')}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
          <RuntimeProjectionPane
            folded={folded}
            estimatedPrefixTokens={estimatedPrefixTokens}
            {...(hostCompiledTier0 !== undefined ? { hostCompiledTier0 } : {})}
            targetLabel={targetLabel}
            embedded={true}
          />
        </div>

        <DialogFooter>
          <Button variant="secondary" size="sm" onClick={() => onOpenChange(false)}>
            {formatFluentMessage(l10n, 'common-action-close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
