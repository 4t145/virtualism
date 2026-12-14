import { useLocalization } from '@fluent/react';
import {
  normalizeFolderPath,
  normalizeLayerTags,
  type PromptLayerDef,
  parseLayerId,
} from '@virtualism/shared';
import { CopyPlus, Package, Play, Plus, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import {
  Badge,
  Button,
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
import type { DraftLayerMetaPatch } from '../model/layer-algebra-store.ts';

export interface DocPropertiesDrawerProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly layer: PromptLayerDef;
  readonly isNew: boolean;
  readonly isProjectLocal: boolean;
  readonly existingFolders: readonly string[];
  readonly saving: boolean;
  readonly onUpdateMeta: (patch: Readonly<DraftLayerMetaPatch>) => void;
  readonly onSaveWorkAsCopy?: () => void;
}

/**
 * Zero-drift modal dialog for Document / Layer Properties (`属性与标签`), always accessible
 * from the top bar regardless of which stack layer is currently focused.
 */
export function DocPropertiesDrawer({
  open,
  onOpenChange,
  layer,
  isNew,
  isProjectLocal,
  existingFolders,
  saving,
  onUpdateMeta,
  onSaveWorkAsCopy,
}: DocPropertiesDrawerProps) {
  const { l10n } = useLocalization();

  const [idInputText, setIdInputText] = useState<string>(layer.id);
  const [idInputError, setIdInputError] = useState<string | null>(null);
  const [folderInputText, setFolderInputText] = useState<string>(layer.folder ?? '');
  const [folderInputError, setFolderInputError] = useState<string | null>(null);
  const [tagDraft, setTagDraft] = useState<string>('');

  useEffect(() => {
    setIdInputText(layer.id);
    setIdInputError(null);
  }, [layer.id, open]);

  useEffect(() => {
    setFolderInputText(layer.folder ?? '');
    setFolderInputError(null);
  }, [layer.id, layer.folder, open]);

  useEffect(() => {
    if (open) {
      setTagDraft('');
    }
  }, [open, layer.id]);

  const handleIdChange = (raw: string): void => {
    setIdInputText(raw);
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      setIdInputError(formatFluentMessage(l10n, 'lanes-editor-invalid-layer-id'));
      return;
    }
    try {
      const parsed = parseLayerId(trimmed);
      setIdInputError(null);
      onUpdateMeta({ id: parsed, markCustomId: true });
    } catch {
      setIdInputError(formatFluentMessage(l10n, 'lanes-editor-invalid-layer-id'));
    }
  };

  const handleFolderChange = (raw: string): void => {
    setFolderInputText(raw);
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      setFolderInputError(null);
      onUpdateMeta({ folder: '' });
      return;
    }
    try {
      const normalized = normalizeFolderPath(trimmed);
      setFolderInputError(null);
      onUpdateMeta({ folder: normalized ?? '' });
    } catch {
      setFolderInputError(formatFluentMessage(l10n, 'lanes-editor-invalid-folder'));
    }
  };

  const handleAddTags = (raw: string): void => {
    const pieces = raw
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
    if (pieces.length === 0) {
      return;
    }
    const next = normalizeLayerTags([...(layer.tags ?? []), ...pieces]) ?? [];
    onUpdateMeta({ tags: next });
    setTagDraft('');
  };

  const handleRemoveTag = (tagToRemove: string): void => {
    const next = (layer.tags ?? []).filter((tag) => tag !== tagToRemove);
    onUpdateMeta({ tags: next });
  };

  const layerKind = resolveLayerKind(layer);
  const displayTitle =
    layer.title.trim().length > 0
      ? layer.title.trim()
      : formatFluentMessage(l10n, 'lanes-studio-untitled-layer');
  const titleKey = isProjectLocal
    ? 'lanes-doc-props-title-local'
    : layerKind === 'vrecipe'
      ? 'lanes-doc-props-title-project'
      : 'lanes-doc-props-title-module';
  const descKey = isProjectLocal ? 'lanes-doc-props-desc-local' : 'lanes-doc-props-desc-root';
  const canSaveAsCopy = !isNew && !isProjectLocal && onSaveWorkAsCopy !== undefined;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{formatFluentMessage(l10n, titleKey)}</DialogTitle>
          <DialogDescription>
            {formatFluentMessage(l10n, descKey, { title: displayTitle })}
          </DialogDescription>
        </DialogHeader>

        <div data-doc-properties-drawer="true" className="space-y-3 text-xs">
          {!isProjectLocal && (
            <div className="space-y-1">
              <span className="block text-[11px] text-fg-secondary">
                {formatFluentMessage(l10n, 'lanes-editor-kind-label')}
              </span>
              <fieldset
                data-layer-kind-toggle="true"
                aria-label={formatFluentMessage(l10n, 'lanes-editor-kind-label')}
                className="m-0 grid grid-cols-2 gap-1.5 rounded-lg border border-border-subtle bg-surface-canvas p-1"
              >
                <button
                  type="button"
                  data-kind-option="vrecipe"
                  aria-pressed={layerKind === 'vrecipe'}
                  onClick={() => onUpdateMeta({ kind: 'vrecipe' })}
                  className={cn(
                    'flex h-8 items-center justify-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors cursor-pointer',
                    layerKind === 'vrecipe'
                      ? 'bg-surface-elevated text-fg-primary shadow-2xs ring-1 ring-inset ring-border-strong'
                      : 'text-fg-secondary hover:text-fg-primary',
                  )}
                >
                  <Play
                    className={cn(
                      'h-3.5 w-3.5 shrink-0',
                      layerKind === 'vrecipe' ? 'text-status-success' : 'text-fg-muted',
                    )}
                    aria-hidden="true"
                  />
                  <span>{formatFluentMessage(l10n, 'lanes-studio-badge-vrecipe')}</span>
                </button>
                <button
                  type="button"
                  data-kind-option="vlayer"
                  aria-pressed={layerKind === 'vlayer'}
                  onClick={() => onUpdateMeta({ kind: 'vlayer' })}
                  className={cn(
                    'flex h-8 items-center justify-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors cursor-pointer',
                    layerKind === 'vlayer'
                      ? 'bg-surface-elevated text-fg-primary shadow-2xs ring-1 ring-inset ring-border-strong'
                      : 'text-fg-secondary hover:text-fg-primary',
                  )}
                >
                  <Package
                    className={cn(
                      'h-3.5 w-3.5 shrink-0',
                      layerKind === 'vlayer' ? 'text-accent-primary' : 'text-fg-muted',
                    )}
                    aria-hidden="true"
                  />
                  <span>{formatFluentMessage(l10n, 'lanes-studio-badge-vlayer')}</span>
                </button>
              </fieldset>
            </div>
          )}

          <div
            className={
              isProjectLocal ? 'grid gap-2.5 sm:grid-cols-2' : 'grid gap-2.5 sm:grid-cols-3'
            }
          >
            <div className="space-y-1">
              <label htmlFor="studio-layer-id" className="block text-[11px] text-fg-secondary">
                {formatFluentMessage(l10n, 'lanes-editor-id-label')}
              </label>
              {isNew && !isProjectLocal ? (
                <Input
                  id="studio-layer-id"
                  value={idInputText}
                  onChange={(event) => handleIdChange(event.target.value)}
                  aria-label={formatFluentAttribute(l10n, 'lanes-editor-id-input', 'aria-label')}
                  className="h-8 font-mono text-xs"
                />
              ) : (
                <div
                  id="studio-layer-id"
                  className="flex h-8 items-center rounded-md border border-border-subtle bg-surface-canvas px-2.5 font-mono text-xs text-fg-muted"
                >
                  <span className="truncate">{layer.id}</span>
                </div>
              )}
            </div>

            <div className="space-y-1">
              <label htmlFor="studio-layer-version" className="block text-[11px] text-fg-secondary">
                {formatFluentMessage(l10n, 'lanes-editor-version-label')}
              </label>
              <Input
                id="studio-layer-version"
                value={layer.version}
                onChange={(event) => onUpdateMeta({ version: event.target.value })}
                aria-label={formatFluentAttribute(l10n, 'lanes-editor-version-input', 'aria-label')}
                className="h-8 font-mono text-xs"
              />
            </div>

            {!isProjectLocal && (
              <div className="space-y-1">
                <label
                  htmlFor="studio-layer-folder"
                  className="block text-[11px] text-fg-secondary"
                >
                  {formatFluentMessage(l10n, 'lanes-editor-folder-label')}
                </label>
                <Input
                  id="studio-layer-folder"
                  data-layer-folder-input="true"
                  list="studio-folder-suggestions"
                  value={folderInputText}
                  onChange={(event) => handleFolderChange(event.target.value)}
                  placeholder={formatFluentAttribute(
                    l10n,
                    'lanes-editor-folder-input',
                    'placeholder',
                  )}
                  aria-label={formatFluentAttribute(
                    l10n,
                    'lanes-editor-folder-input',
                    'aria-label',
                  )}
                  className="h-8 text-xs"
                />
                <datalist id="studio-folder-suggestions">
                  {existingFolders.map((path) => (
                    <option key={path} value={path} />
                  ))}
                </datalist>
              </div>
            )}
          </div>

          {(idInputError !== null || folderInputError !== null) && (
            <div className="flex flex-wrap gap-1.5">
              {idInputError !== null && <Badge variant="danger">{idInputError}</Badge>}
              {folderInputError !== null && <Badge variant="danger">{folderInputError}</Badge>}
            </div>
          )}

          {/* Interactive #Tags Chip Editor */}
          <div data-layer-tags-editor="true" className="space-y-1">
            <label htmlFor="studio-layer-tags" className="block text-[11px] text-fg-secondary">
              {formatFluentMessage(l10n, 'lanes-editor-tags-label')}
            </label>
            <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-border-subtle bg-surface-canvas px-2 py-1">
              {layer.tags?.map((tag) => (
                <Badge
                  key={tag}
                  variant="muted"
                  data-draft-tag-chip={tag}
                  className="gap-1 pr-1 text-[11px]"
                >
                  <span>{formatFluentMessage(l10n, 'lanes-editor-tag-pill', { tag })}</span>
                  <button
                    type="button"
                    data-remove-tag={tag}
                    aria-label={formatFluentAttribute(
                      l10n,
                      'lanes-editor-tag-remove-aria',
                      'aria-label',
                      { tag },
                    )}
                    onClick={() => handleRemoveTag(tag)}
                    className="rounded p-0.5 hover:bg-surface-elevated cursor-pointer"
                  >
                    <X className="h-2.5 w-2.5" aria-hidden="true" />
                  </button>
                </Badge>
              ))}
              <div className="flex min-w-[160px] flex-1 items-center gap-1">
                <Input
                  id="studio-layer-tags"
                  data-tag-draft-input="true"
                  value={tagDraft}
                  onChange={(event) => setTagDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ',') {
                      event.preventDefault();
                      handleAddTags(tagDraft);
                    }
                  }}
                  placeholder={formatFluentAttribute(
                    l10n,
                    'lanes-editor-tags-input',
                    'placeholder',
                  )}
                  aria-label={formatFluentAttribute(l10n, 'lanes-editor-tags-input', 'aria-label')}
                  className="h-7 border-0 bg-transparent px-1 text-xs shadow-none focus-visible:ring-0"
                />
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6 shrink-0"
                  data-add-tag-btn="true"
                  aria-label={formatFluentMessage(l10n, 'lanes-editor-tags-add-aria')}
                  disabled={tagDraft.trim().length === 0}
                  onClick={() => handleAddTags(tagDraft)}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>
            </div>
          </div>

          {/* One-line Summary */}
          <Textarea
            value={layer.summary ?? ''}
            onChange={(event) => onUpdateMeta({ summary: event.target.value })}
            placeholder={formatFluentAttribute(l10n, 'lanes-editor-summary-input', 'placeholder')}
            aria-label={formatFluentAttribute(l10n, 'lanes-editor-summary-input', 'aria-label')}
            rows={2}
            className="text-xs"
          />
        </div>

        <DialogFooter className={canSaveAsCopy ? 'items-center sm:justify-between' : undefined}>
          {canSaveAsCopy && (
            <Button
              variant="outline"
              size="sm"
              disabled={saving}
              data-studio-save-copy-btn="true"
              onClick={() => {
                onOpenChange(false);
                onSaveWorkAsCopy();
              }}
            >
              <CopyPlus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-studio-save-copy-btn')}</span>
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            data-doc-properties-close="true"
            onClick={() => onOpenChange(false)}
          >
            {formatFluentMessage(l10n, 'common-action-close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
