import { useLocalization } from '@fluent/react';
import {
  assertNever,
  type FoldedLayerComposition,
  type LayerId,
  type SandboxUiLayoutMode,
  type SandboxUiSurfaceDef,
} from '@virtualism/shared';
import { LayoutPanelTop, Pencil } from 'lucide-react';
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
import { SandboxPreviewWorkbench } from './sandbox-preview-workbench.tsx';

export interface FrontendPreviewDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly surface?: SandboxUiSurfaceDef;
  readonly folded: FoldedLayerComposition;
  readonly projectId?: LayerId;
  readonly targetLabel: string;
  readonly onJumpToEditor?: () => void;
}

function resolveDialogModeTitleKey(mode: SandboxUiLayoutMode): string {
  switch (mode) {
    case 'stage':
      return 'lanes-sandbox-ui-mode-stage-title';
    case 'sidebar':
      return 'lanes-sandbox-ui-mode-sidebar-title';
    case 'hud':
      return 'lanes-sandbox-ui-mode-hud-title';
    default:
      return assertNever(mode);
  }
}

/**
 * Spacious full-window modal hosting `<SandboxPreviewWorkbench fullModal={true} />`
 * so authors can interact with Full-Screen Stage, Side-by-Side Split, or Top HUD
 * HTML surfaces from anywhere in the Studio IDE.
 */
export function FrontendPreviewDialog({
  open,
  onOpenChange,
  surface,
  folded,
  projectId,
  targetLabel,
  onJumpToEditor,
}: FrontendPreviewDialogProps) {
  const { l10n } = useLocalization();

  return (
    <Dialog open={open && surface !== undefined} onOpenChange={onOpenChange}>
      <DialogContent
        data-frontend-preview-dialog="true"
        className="flex h-[88vh] max-h-[90vh] max-w-6xl flex-col gap-3 overflow-hidden"
      >
        <DialogHeader className="shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2 pr-8">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <LayoutPanelTop className="h-4 w-4 shrink-0 text-accent-primary" aria-hidden="true" />
              <DialogTitle>
                {formatFluentMessage(l10n, 'lanes-frontend-preview-dialog-title')}
              </DialogTitle>
              <Badge variant="muted" className="max-w-[240px] truncate text-[11px]">
                {targetLabel}
              </Badge>
              {surface !== undefined && (
                <Badge variant="accent" className="text-[10px]">
                  {formatFluentMessage(l10n, resolveDialogModeTitleKey(surface.mode ?? 'hud'))}
                </Badge>
              )}
            </div>

            {onJumpToEditor !== undefined && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="h-7 shrink-0 px-2.5 text-xs"
                data-frontend-preview-jump-editor="true"
                onClick={() => {
                  onOpenChange(false);
                  onJumpToEditor();
                }}
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-frontend-preview-jump-editor-btn')}</span>
              </Button>
            )}
          </div>
          <DialogDescription>
            {formatFluentMessage(l10n, 'lanes-frontend-preview-dialog-desc')}
          </DialogDescription>
        </DialogHeader>

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {surface !== undefined && (
            <SandboxPreviewWorkbench
              surface={surface}
              folded={folded}
              {...(projectId !== undefined ? { projectId } : {})}
              worldTitle={targetLabel}
              fullModal={true}
            />
          )}
        </div>

        <DialogFooter className="shrink-0">
          <Button
            variant="secondary"
            size="sm"
            data-frontend-preview-close="true"
            onClick={() => onOpenChange(false)}
          >
            {formatFluentMessage(l10n, 'common-action-close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
