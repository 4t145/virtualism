import { useLocalization } from '@fluent/react';
import { type LayerId, parseLayerId } from '@virtualism/shared';
import { Save } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import {
  Badge,
  Button,
  CollapsiblePanel,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Textarea,
} from '../../../shared/ui.ts';
import {
  type DraftTweakState,
  deriveLayerSlugId,
  type EditingRecipeMeta,
} from '../model/layer-algebra-store.ts';

export type RecipeSaveMode = 'update-recipe' | 'create-recipe' | 'create-tweak';

export type RecipeSaveRequest =
  | {
      readonly mode: 'update-recipe';
      readonly id: LayerId;
      readonly title: string;
      readonly summary?: string;
    }
  | {
      readonly mode: 'create-recipe';
      readonly id: LayerId;
      readonly title: string;
      readonly summary?: string;
    }
  | {
      readonly mode: 'create-tweak';
      readonly id: LayerId;
      readonly title: string;
      readonly summary?: string;
    };

export interface RecipeSaveDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly editingRecipe?: EditingRecipeMeta;
  readonly entryLayerIds: readonly LayerId[];
  readonly draftTweak: DraftTweakState;
  readonly hasDraftChanges: boolean;
  readonly existingLayerIds: readonly LayerId[];
  readonly saving: boolean;
  readonly errorMessage: string | null;
  readonly onSubmit: (request: RecipeSaveRequest) => Promise<void>;
}

export function RecipeSaveDialog({
  open,
  onOpenChange,
  editingRecipe,
  entryLayerIds,
  draftTweak,
  hasDraftChanges,
  existingLayerIds,
  saving,
  errorMessage,
  onSubmit,
}: RecipeSaveDialogProps) {
  const { l10n } = useLocalization();
  const [mode, setMode] = useState<RecipeSaveMode>(
    editingRecipe !== undefined ? 'update-recipe' : 'create-recipe',
  );
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [customId, setCustomId] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    setValidationError(null);
    setCustomId('');
    if (editingRecipe !== undefined) {
      setMode('update-recipe');
      setTitle(editingRecipe.title);
      setSummary(editingRecipe.summary ?? '');
    } else {
      setMode('create-recipe');
      setTitle('');
      setSummary('');
    }
  }, [open, editingRecipe]);

  const overrideCount =
    Object.keys(draftTweak.sections).length +
    Object.keys(draftTweak.triggers).length +
    Object.keys(draftTweak.capabilities).length;

  const autoDerivedId = useMemo(
    () => deriveLayerSlugId(title, mode === 'create-tweak' ? 'tweak' : 'recipe', existingLayerIds),
    [title, mode, existingLayerIds],
  );

  const effectiveMode: RecipeSaveMode =
    mode === 'update-recipe' && editingRecipe === undefined
      ? 'create-recipe'
      : mode === 'create-tweak' && !hasDraftChanges
        ? editingRecipe !== undefined
          ? 'update-recipe'
          : 'create-recipe'
        : mode;

  const handleModeSelect = (nextMode: RecipeSaveMode): void => {
    setMode(nextMode);
    setValidationError(null);
    if (nextMode === 'update-recipe' && editingRecipe !== undefined) {
      setTitle(editingRecipe.title);
      setSummary(editingRecipe.summary ?? '');
      setCustomId('');
    } else if (nextMode !== 'update-recipe') {
      setCustomId('');
    }
  };

  const handleConfirm = async (): Promise<void> => {
    setValidationError(null);
    const trimmedTitle = title.trim();
    if (trimmedTitle.length === 0) {
      return;
    }
    const trimmedSummary = summary.trim();

    if (effectiveMode === 'update-recipe' && editingRecipe !== undefined) {
      await onSubmit({
        mode: 'update-recipe',
        id: editingRecipe.id,
        title: trimmedTitle,
        ...(trimmedSummary.length > 0 ? { summary: trimmedSummary } : {}),
      });
      return;
    }

    let targetId: LayerId;
    const trimmedCustomId = customId.trim();
    if (trimmedCustomId.length > 0) {
      try {
        targetId = parseLayerId(trimmedCustomId);
      } catch (cause) {
        setValidationError(cause instanceof Error ? cause.message : String(cause));
        return;
      }
    } else {
      targetId = autoDerivedId;
    }

    await onSubmit({
      mode: effectiveMode === 'create-tweak' ? 'create-tweak' : 'create-recipe',
      id: targetId,
      title: trimmedTitle,
      ...(trimmedSummary.length > 0 ? { summary: trimmedSummary } : {}),
    });
  };

  const modeChoices: readonly {
    readonly key: RecipeSaveMode;
    readonly title: string;
    readonly desc: string;
  }[] = [
    ...(editingRecipe !== undefined
      ? [
          {
            key: 'update-recipe' as const,
            title: formatFluentMessage(l10n, 'lanes-save-mode-update'),
            desc: formatFluentMessage(l10n, 'lanes-save-mode-update-desc', {
              title: editingRecipe.title,
            }),
          },
        ]
      : []),
    {
      key: 'create-recipe',
      title: formatFluentMessage(
        l10n,
        editingRecipe !== undefined ? 'lanes-save-mode-create' : 'lanes-save-mode-create-fresh',
      ),
      desc: formatFluentMessage(l10n, 'lanes-save-mode-create-desc'),
    },
    ...(hasDraftChanges
      ? [
          {
            key: 'create-tweak' as const,
            title: formatFluentMessage(l10n, 'lanes-save-mode-tweak'),
            desc: formatFluentMessage(l10n, 'lanes-save-mode-tweak-desc'),
          },
        ]
      : []),
  ];

  const submitLabelKey =
    effectiveMode === 'update-recipe'
      ? 'lanes-save-submit-update'
      : effectiveMode === 'create-tweak'
        ? 'lanes-save-submit-tweak'
        : 'lanes-save-submit-create';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-recipe-save-dialog="true" className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {formatFluentMessage(
              l10n,
              editingRecipe !== undefined
                ? 'lanes-save-dialog-title-update'
                : 'lanes-save-dialog-title-create',
            )}
          </DialogTitle>
          <DialogDescription>
            {formatFluentMessage(l10n, 'lanes-save-dialog-desc')}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {modeChoices.length > 1 && (
            <div className="space-y-1.5">
              <div className="text-xs font-medium text-fg-secondary">
                {formatFluentMessage(l10n, 'lanes-save-mode-label')}
              </div>
              <div className="grid gap-2">
                {modeChoices.map((choice) => {
                  const selected = effectiveMode === choice.key;
                  return (
                    <button
                      key={choice.key}
                      type="button"
                      data-save-mode={choice.key}
                      aria-pressed={selected}
                      onClick={() => handleModeSelect(choice.key)}
                      className={cn(
                        'flex flex-col gap-0.5 rounded-lg border px-3 py-2 text-left transition-colors cursor-pointer',
                        selected
                          ? 'border-accent-primary bg-accent-primary/10 text-fg-primary'
                          : 'border-border-subtle bg-surface-canvas text-fg-secondary hover:bg-surface-panel',
                      )}
                    >
                      <span className="text-xs font-semibold text-fg-primary">{choice.title}</span>
                      <span className="text-[11px] text-fg-muted">{choice.desc}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <label
              htmlFor="recipe-save-title-input"
              className="block text-xs font-medium text-fg-primary"
            >
              {formatFluentMessage(
                l10n,
                effectiveMode === 'create-tweak'
                  ? 'lanes-save-field-title-tweak-label'
                  : 'lanes-save-field-title-label',
              )}
            </label>
            <Input
              id="recipe-save-title-input"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={formatFluentAttribute(
                l10n,
                'lanes-save-field-title-input',
                'placeholder',
              )}
              aria-label={formatFluentAttribute(l10n, 'lanes-save-field-title-input', 'aria-label')}
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="recipe-save-summary-input"
              className="block text-xs font-medium text-fg-secondary"
            >
              {formatFluentMessage(l10n, 'lanes-save-field-summary-label')}
            </label>
            <Textarea
              id="recipe-save-summary-input"
              value={summary}
              onChange={(event) => setSummary(event.target.value)}
              placeholder={formatFluentAttribute(
                l10n,
                'lanes-save-field-summary-input',
                'placeholder',
              )}
              aria-label={formatFluentAttribute(
                l10n,
                'lanes-save-field-summary-input',
                'aria-label',
              )}
              rows={2}
            />
          </div>

          {effectiveMode === 'update-recipe' && editingRecipe !== undefined ? (
            <div className="rounded-lg border border-border-subtle bg-surface-canvas px-3 py-2 font-mono text-[11px] text-fg-muted">
              {formatFluentMessage(l10n, 'lanes-save-field-id-locked', {
                id: editingRecipe.id,
              })}
            </div>
          ) : (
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
                  aria-label={formatFluentAttribute(
                    l10n,
                    'lanes-save-field-id-input',
                    'aria-label',
                  )}
                  className="font-mono text-xs"
                />
                <p className="text-[11px] text-fg-muted">
                  {formatFluentMessage(l10n, 'lanes-save-field-id-hint')}
                </p>
              </div>
            </CollapsiblePanel>
          )}

          <div className="flex items-center justify-between rounded-lg border border-border-subtle bg-surface-canvas px-3 py-2 text-xs text-fg-secondary">
            <span>
              {effectiveMode === 'create-tweak'
                ? formatFluentMessage(l10n, 'lanes-save-payload-tweak-summary', {
                    overrides: overrideCount,
                  })
                : formatFluentMessage(l10n, 'lanes-save-payload-recipe-summary', {
                    layers: entryLayerIds.length,
                    overrides: overrideCount,
                  })}
            </span>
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
            disabled={saving || title.trim().length === 0}
            onClick={() => {
              void handleConfirm();
            }}
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {saving
                ? formatFluentMessage(l10n, 'lanes-save-submitting')
                : formatFluentMessage(l10n, submitLabelKey)}
            </span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
