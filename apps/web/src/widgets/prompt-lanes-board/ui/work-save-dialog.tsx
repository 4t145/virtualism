import { useLocalization } from '@fluent/react';
import { type LayerId, type PromptLayerDef, parseLayerId } from '@virtualism/shared';
import { Save } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import {
  Badge,
  Button,
  CollapsiblePanel,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Switch,
  Textarea,
} from '../../../shared/ui.ts';
import { deriveLayerSlugId } from '../model/layer-algebra-store.ts';

export type WorkSaveMode = 'save-untitled' | 'save-copy';

export interface WorkSaveRequest {
  readonly mode: WorkSaveMode;
  readonly id: LayerId;
  readonly title: string;
  readonly summary?: string;
  readonly playable: boolean;
  readonly hasCustomId: boolean;
}

export interface WorkSaveDialogProps {
  readonly open: boolean;
  readonly mode: WorkSaveMode;
  readonly draft: PromptLayerDef;
  readonly hasCustomId: boolean;
  readonly baseLayerCount: number;
  readonly existingLayerIds: readonly LayerId[];
  readonly saving: boolean;
  readonly errorMessage: string | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSubmit: (request: WorkSaveRequest) => Promise<void>;
}

function countSelfLayerEntries(draft: Readonly<PromptLayerDef>): number {
  return (
    Object.keys(draft.sections ?? {}).length +
    Object.keys(draft.triggers ?? {}).length +
    Object.keys(draft.state?.fieldsPatch ?? {}).length +
    Object.keys(draft.state?.initialStateMerge ?? {}).length +
    Object.keys(draft.capabilities ?? {}).length
  );
}

/**
 * Unified save modal for naming an untitled draft work or forking a saved work
 * via "Save As Copy…" without split-brain recipe vs. tweak save modes.
 */
export function WorkSaveDialog({
  open,
  mode,
  draft,
  hasCustomId,
  baseLayerCount,
  existingLayerIds,
  saving,
  errorMessage,
  onOpenChange,
  onSubmit,
}: WorkSaveDialogProps) {
  const { l10n } = useLocalization();
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [playable, setPlayable] = useState(false);
  const [customId, setCustomId] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    setValidationError(null);
    if (mode === 'save-copy') {
      const baseTitle = draft.title.trim();
      setTitle(
        baseTitle.length > 0
          ? formatFluentMessage(l10n, 'lanes-work-save-copy-default-title', { title: baseTitle })
          : '',
      );
      setSummary(draft.summary ?? '');
      setPlayable(draft.playable === true);
      setCustomId('');
    } else {
      setTitle(draft.title);
      setSummary(draft.summary ?? '');
      // Default Playable to ON when underneath base layers exist
      setPlayable(draft.playable === true || baseLayerCount > 0);
      setCustomId(hasCustomId ? draft.id : '');
    }
  }, [open, mode, draft, hasCustomId, baseLayerCount, l10n]);

  const autoDerivedId = useMemo(() => {
    if (mode === 'save-untitled' && hasCustomId) {
      return draft.id;
    }
    const prefix = playable ? 'recipe' : 'layer';
    return deriveLayerSlugId(title, prefix, existingLayerIds);
  }, [mode, hasCustomId, draft.id, playable, title, existingLayerIds]);

  const selfPatchCount = useMemo(() => countSelfLayerEntries(draft), [draft]);

  const handleConfirm = async (): Promise<void> => {
    setValidationError(null);
    const trimmedTitle = title.trim();
    if (trimmedTitle.length === 0) {
      return;
    }
    const trimmedSummary = summary.trim();
    const trimmedCustomId = customId.trim();

    let targetId: LayerId;
    let nextHasCustomId = mode === 'save-untitled' ? hasCustomId : false;

    if (trimmedCustomId.length > 0) {
      try {
        targetId = parseLayerId(trimmedCustomId);
        nextHasCustomId = true;
      } catch (cause) {
        setValidationError(cause instanceof Error ? cause.message : String(cause));
        return;
      }
    } else {
      targetId = autoDerivedId;
    }

    await onSubmit({
      mode,
      id: targetId,
      title: trimmedTitle,
      ...(trimmedSummary.length > 0 ? { summary: trimmedSummary } : {}),
      playable,
      hasCustomId: nextHasCustomId,
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-work-save-dialog="true" data-work-save-mode={mode} className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {formatFluentMessage(
              l10n,
              mode === 'save-copy' ? 'lanes-work-save-title-copy' : 'lanes-work-save-title-new',
            )}
          </DialogTitle>
          <DialogDescription>
            {formatFluentMessage(
              l10n,
              mode === 'save-copy' ? 'lanes-work-save-desc-copy' : 'lanes-work-save-desc-new',
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="work-save-title-input"
              className="block text-xs font-medium text-fg-primary"
            >
              {formatFluentMessage(l10n, 'lanes-work-save-field-title-label')}
            </label>
            <Input
              id="work-save-title-input"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={formatFluentAttribute(
                l10n,
                'lanes-work-save-field-title-input',
                'placeholder',
              )}
              aria-label={formatFluentAttribute(
                l10n,
                'lanes-work-save-field-title-input',
                'aria-label',
              )}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="work-save-summary-input"
              className="block text-xs font-medium text-fg-secondary"
            >
              {formatFluentMessage(l10n, 'lanes-work-save-field-summary-label')}
            </label>
            <Textarea
              id="work-save-summary-input"
              value={summary}
              onChange={(event) => setSummary(event.target.value)}
              placeholder={formatFluentAttribute(
                l10n,
                'lanes-work-save-field-summary-input',
                'placeholder',
              )}
              aria-label={formatFluentAttribute(
                l10n,
                'lanes-work-save-field-summary-input',
                'aria-label',
              )}
              rows={2}
            />
          </div>

          <div className="flex items-center justify-between gap-3 rounded-lg border border-border-subtle bg-surface-canvas px-3 py-2.5 text-xs">
            <div className="min-w-0 space-y-0.5">
              <div className="font-medium text-fg-primary">
                {formatFluentMessage(l10n, 'lanes-work-save-field-playable-label')}
              </div>
              <p className="text-[11px] text-fg-muted">
                {formatFluentMessage(l10n, 'lanes-work-save-field-playable-desc')}
              </p>
            </div>
            <Switch
              checked={playable}
              aria-label={formatFluentMessage(l10n, 'lanes-work-save-field-playable-label')}
              onCheckedChange={setPlayable}
            />
          </div>

          <CollapsiblePanel
            title={formatFluentMessage(l10n, 'lanes-save-advanced-id-toggle', {
              previewId: autoDerivedId,
            })}
            defaultOpen={false}
          >
            <div className="space-y-1.5">
              <Input
                value={customId}
                onChange={(event) => setCustomId(event.target.value)}
                placeholder={formatFluentAttribute(
                  l10n,
                  'lanes-save-field-id-input',
                  'placeholder',
                  {
                    previewId: autoDerivedId,
                  },
                )}
                aria-label={formatFluentAttribute(l10n, 'lanes-save-field-id-input', 'aria-label')}
                className="font-mono text-xs"
              />
              <p className="text-[11px] text-fg-muted">
                {formatFluentMessage(l10n, 'lanes-save-field-id-hint')}
              </p>
            </div>
          </CollapsiblePanel>

          <div className="rounded-lg border border-border-subtle bg-surface-canvas px-3 py-2 text-xs text-fg-secondary">
            {formatFluentMessage(l10n, 'lanes-work-save-payload-summary', {
              bases: baseLayerCount,
              patches: selfPatchCount,
            })}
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
            data-work-save-submit="true"
            disabled={saving || title.trim().length === 0}
            onClick={() => {
              void handleConfirm();
            }}
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {saving
                ? formatFluentMessage(l10n, 'lanes-save-submitting')
                : formatFluentMessage(
                    l10n,
                    mode === 'save-copy'
                      ? 'lanes-work-save-submit-copy'
                      : 'lanes-work-save-submit-new',
                  )}
            </span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
