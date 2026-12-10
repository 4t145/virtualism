import { useLocalization } from '@fluent/react';
import { type LayerId, normalizeFolderPath } from '@virtualism/shared';
import { FolderInput, Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
} from '../../../shared/ui.ts';

export type FolderMoveTarget =
  | {
      readonly kind: 'layer';
      readonly layerId: LayerId;
      readonly layerTitle: string;
      readonly currentFolder?: string;
    }
  | {
      readonly kind: 'rename-folder';
      readonly currentFolder: string;
      readonly itemCount: number;
    };

export interface MoveFolderDialogProps {
  readonly target: FolderMoveTarget | null;
  readonly existingFolders: readonly string[];
  readonly busy: boolean;
  readonly errorMessage: string | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onConfirm: (target: FolderMoveTarget, nextFolder: string) => Promise<void>;
}

export function MoveFolderDialog({
  target,
  existingFolders,
  busy,
  errorMessage,
  onOpenChange,
  onConfirm,
}: MoveFolderDialogProps) {
  const { l10n } = useLocalization();
  const [folderInput, setFolderInput] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (target === null) {
      return;
    }
    setFolderInput(target.currentFolder ?? '');
    setValidationError(null);
  }, [target]);

  const handleConfirm = async (): Promise<void> => {
    if (target === null) {
      return;
    }
    setValidationError(null);
    const trimmed = folderInput.trim();
    let normalized = '';
    if (trimmed.length > 0) {
      try {
        normalized = normalizeFolderPath(trimmed) ?? '';
      } catch {
        setValidationError(formatFluentMessage(l10n, 'library-folder-invalid-error'));
        return;
      }
    }
    if (target.kind === 'rename-folder' && normalized === target.currentFolder) {
      onOpenChange(false);
      return;
    }
    await onConfirm(target, normalized);
  };

  const isRename = target?.kind === 'rename-folder';

  return (
    <Dialog open={target !== null} onOpenChange={onOpenChange}>
      <DialogContent data-move-folder-dialog="true" className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {isRename
              ? formatFluentMessage(l10n, 'library-rename-folder-title', {
                  folder: target.currentFolder,
                })
              : formatFluentMessage(l10n, 'library-move-folder-title', {
                  title: target?.layerTitle ?? '',
                })}
          </DialogTitle>
          <DialogDescription>
            {isRename
              ? formatFluentMessage(l10n, 'library-rename-folder-desc', {
                  count: target.itemCount,
                })
              : formatFluentMessage(l10n, 'library-move-folder-desc')}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 text-xs">
          <div className="space-y-1">
            <label
              htmlFor="library-move-folder-input"
              className="block font-medium text-fg-primary"
            >
              {formatFluentMessage(l10n, 'library-move-folder-input-label')}
            </label>
            <Input
              id="library-move-folder-input"
              data-move-folder-input="true"
              list="library-move-folder-suggestions"
              value={folderInput}
              onChange={(event) => {
                setFolderInput(event.target.value);
                setValidationError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void handleConfirm();
                }
              }}
              placeholder={formatFluentAttribute(l10n, 'library-move-folder-input', 'placeholder')}
              aria-label={formatFluentAttribute(l10n, 'library-move-folder-input', 'aria-label')}
              className="text-xs"
            />
            <datalist id="library-move-folder-suggestions">
              {existingFolders.map((folder) => (
                <option key={folder} value={folder} />
              ))}
            </datalist>
            <p className="text-[11px] text-fg-muted">
              {formatFluentMessage(l10n, 'library-move-folder-hint')}
            </p>
          </div>

          {(validationError !== null || errorMessage !== null) && (
            <Badge variant="danger">{validationError ?? errorMessage}</Badge>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
            {formatFluentMessage(l10n, 'common-action-cancel')}
          </Button>
          <Button
            variant="default"
            size="sm"
            data-move-folder-confirm="true"
            disabled={busy}
            onClick={() => {
              void handleConfirm();
            }}
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <FolderInput className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{formatFluentMessage(l10n, 'library-move-folder-confirm')}</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
