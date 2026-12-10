import { useLocalization } from '@fluent/react';
import {
  type LayerId,
  type LayerKind,
  normalizeFolderPath,
  normalizeLayerTags,
  type PromptLayerDef,
  parseLayerId,
} from '@virtualism/shared';
import { Package, Play, Plus, Save, X } from 'lucide-react';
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
import { resolveLayerKind } from '../model/folder-tags.ts';
import { deriveLayerSlugId } from '../model/layer-algebra-store.ts';

export type WorkSaveMode = 'save-untitled' | 'save-copy';

export interface WorkSaveRequest {
  readonly mode: WorkSaveMode;
  readonly id: LayerId;
  readonly title: string;
  readonly summary?: string;
  readonly kind: LayerKind;
  readonly folder?: string;
  readonly tags?: readonly string[];
  readonly hasCustomId: boolean;
}

export interface WorkSaveDialogProps {
  readonly open: boolean;
  readonly mode: WorkSaveMode;
  readonly draft: PromptLayerDef;
  readonly hasCustomId: boolean;
  readonly baseLayerCount: number;
  readonly existingLayerIds: readonly LayerId[];
  readonly existingFolders: readonly string[];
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
    Object.keys(draft.capabilities ?? {}).length +
    Object.keys(draft.scripts ?? {}).length +
    Object.keys(draft.tables ?? {}).length +
    (draft.sandboxUi !== undefined && draft.sandboxUi !== null ? 1 : 0)
  );
}

/**
 * Unified save modal for naming an untitled draft work or forking a saved work
 * via "Save As Copy…" with explicit `vlayer` vs `vrecipe` kind, folder, and `#tags`.
 */
export function WorkSaveDialog({
  open,
  mode,
  draft,
  hasCustomId,
  baseLayerCount,
  existingLayerIds,
  existingFolders,
  saving,
  errorMessage,
  onOpenChange,
  onSubmit,
}: WorkSaveDialogProps) {
  const { l10n } = useLocalization();
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [kind, setKind] = useState<LayerKind>('vlayer');
  const [folder, setFolder] = useState('');
  const [tags, setTags] = useState<readonly string[]>([]);
  const [tagDraft, setTagDraft] = useState('');
  const [customId, setCustomId] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    setValidationError(null);
    setTagDraft('');
    const draftKind = resolveLayerKind(draft);
    if (mode === 'save-copy') {
      const baseTitle = draft.title.trim();
      setTitle(
        baseTitle.length > 0
          ? formatFluentMessage(l10n, 'lanes-work-save-copy-default-title', { title: baseTitle })
          : '',
      );
      setSummary(draft.summary ?? '');
      setKind(draftKind);
      setFolder(draft.folder ?? '');
      setTags(draft.tags ?? []);
      setCustomId('');
    } else {
      setTitle(draft.title);
      setSummary(draft.summary ?? '');
      setKind(draftKind === 'vrecipe' || baseLayerCount > 0 ? 'vrecipe' : 'vlayer');
      setFolder(draft.folder ?? '');
      setTags(draft.tags ?? []);
      setCustomId(hasCustomId ? draft.id : '');
    }
  }, [open, mode, draft, hasCustomId, baseLayerCount, l10n]);

  const autoDerivedId = useMemo(() => {
    if (mode === 'save-untitled' && hasCustomId) {
      return draft.id;
    }
    const prefix = kind === 'vrecipe' ? 'recipe' : 'layer';
    return deriveLayerSlugId(title, prefix, existingLayerIds);
  }, [mode, hasCustomId, draft.id, kind, title, existingLayerIds]);

  const selfPatchCount = useMemo(() => countSelfLayerEntries(draft), [draft]);

  const handleAddTag = (raw: string): void => {
    const pieces = raw
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
    if (pieces.length === 0) {
      return;
    }
    const next = normalizeLayerTags([...tags, ...pieces]) ?? [];
    setTags(next);
    setTagDraft('');
  };

  const handleConfirm = async (): Promise<void> => {
    setValidationError(null);
    const trimmedTitle = title.trim();
    if (trimmedTitle.length === 0) {
      return;
    }
    const trimmedSummary = summary.trim();
    const trimmedCustomId = customId.trim();

    let normalizedFolder: string | undefined;
    const trimmedFolder = folder.trim();
    if (trimmedFolder.length > 0) {
      try {
        normalizedFolder = normalizeFolderPath(trimmedFolder);
      } catch (cause) {
        setValidationError(cause instanceof Error ? cause.message : String(cause));
        return;
      }
    }

    const pendingTagPieces = tagDraft.trim().length > 0 ? [tagDraft.trim()] : [];
    const normalizedTags = normalizeLayerTags([...tags, ...pendingTagPieces]);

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
      kind,
      ...(normalizedFolder !== undefined ? { folder: normalizedFolder } : {}),
      ...(normalizedTags !== undefined ? { tags: normalizedTags } : {}),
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

        <div className="space-y-3.5 text-xs">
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

          {/* 2-Button Kind Segmented Toggle (vlayer vs vrecipe) */}
          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-fg-primary">
              {formatFluentMessage(l10n, 'lanes-editor-kind-label')}
            </span>
            <fieldset
              data-work-save-kind-toggle="true"
              aria-label={formatFluentMessage(l10n, 'lanes-editor-kind-label')}
              className="m-0 grid grid-cols-2 gap-1.5 border-0 p-0"
            >
              <button
                type="button"
                data-save-kind-option="vlayer"
                aria-pressed={kind === 'vlayer'}
                onClick={() => setKind('vlayer')}
                className={cn(
                  'flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors cursor-pointer',
                  kind === 'vlayer'
                    ? 'border-accent-primary bg-accent-primary/15 text-fg-primary'
                    : 'border-border-subtle bg-surface-canvas text-fg-secondary hover:border-border-strong',
                )}
              >
                <Package className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-editor-kind-vlayer')}</span>
              </button>
              <button
                type="button"
                data-save-kind-option="vrecipe"
                aria-pressed={kind === 'vrecipe'}
                onClick={() => setKind('vrecipe')}
                className={cn(
                  'flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors cursor-pointer',
                  kind === 'vrecipe'
                    ? 'border-status-success bg-status-success/15 text-fg-primary'
                    : 'border-border-subtle bg-surface-canvas text-fg-secondary hover:border-border-strong',
                )}
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-editor-kind-vrecipe')}</span>
              </button>
            </fieldset>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            <div className="space-y-1">
              <label
                htmlFor="work-save-folder-input"
                className="block text-xs font-medium text-fg-secondary"
              >
                {formatFluentMessage(l10n, 'lanes-editor-folder-label')}
              </label>
              <Input
                id="work-save-folder-input"
                list="work-save-folder-suggestions"
                value={folder}
                onChange={(event) => {
                  setFolder(event.target.value);
                  setValidationError(null);
                }}
                placeholder={formatFluentAttribute(
                  l10n,
                  'lanes-editor-folder-input',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(l10n, 'lanes-editor-folder-input', 'aria-label')}
                className="h-8 text-xs"
              />
              <datalist id="work-save-folder-suggestions">
                {existingFolders.map((path) => (
                  <option key={path} value={path} />
                ))}
              </datalist>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="work-save-tag-input"
                className="block text-xs font-medium text-fg-secondary"
              >
                {formatFluentMessage(l10n, 'lanes-editor-tags-label')}
              </label>
              <div className="flex items-center gap-1">
                <Input
                  id="work-save-tag-input"
                  value={tagDraft}
                  onChange={(event) => setTagDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ',') {
                      event.preventDefault();
                      handleAddTag(tagDraft);
                    }
                  }}
                  placeholder={formatFluentAttribute(
                    l10n,
                    'lanes-editor-tags-input',
                    'placeholder',
                  )}
                  aria-label={formatFluentAttribute(l10n, 'lanes-editor-tags-input', 'aria-label')}
                  className="h-8 text-xs"
                />
                <Button
                  variant="secondary"
                  size="icon"
                  className="h-8 w-8 shrink-0"
                  aria-label={formatFluentMessage(l10n, 'lanes-editor-tags-add-aria')}
                  onClick={() => handleAddTag(tagDraft)}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>
            </div>
          </div>

          {tags.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {tags.map((tag) => (
                <Badge key={tag} variant="muted" className="gap-1 pr-1 text-[11px]">
                  <span>{formatFluentMessage(l10n, 'lanes-editor-tag-pill', { tag })}</span>
                  <button
                    type="button"
                    aria-label={formatFluentAttribute(
                      l10n,
                      'lanes-editor-tag-remove-aria',
                      'aria-label',
                      { tag },
                    )}
                    onClick={() => setTags((prev) => prev.filter((item) => item !== tag))}
                    className="rounded p-0.5 hover:bg-surface-elevated cursor-pointer"
                  >
                    <X className="h-2.5 w-2.5" aria-hidden="true" />
                  </button>
                </Badge>
              ))}
            </div>
          )}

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
