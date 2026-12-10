import { useLocalization } from '@fluent/react';
import { normalizeFolderPath, normalizeLayerTags, parseLayerId } from '@virtualism/shared';
import { CopyPlus, Plus, RotateCcw, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { Badge, Button, Input, Textarea } from '../../../shared/ui.ts';
import type { ActiveLayerEditorState, DraftLayerMetaPatch } from '../model/layer-algebra-store.ts';

export interface DocPropertiesDrawerProps {
  readonly activeWork: ActiveLayerEditorState;
  readonly existingFolders: readonly string[];
  readonly saving: boolean;
  readonly onUpdateMeta: (patch: Readonly<DraftLayerMetaPatch>) => void;
  readonly onResetDraft: () => void;
  readonly onSaveWorkAsCopy: () => void;
}

/**
 * Collapsible Document Properties drawer (`属性与标签 ▾`), hidden by default so the content canvas
 * opens immediately onto prompts and domain editors with zero metadata noise.
 */
export function DocPropertiesDrawer({
  activeWork,
  existingFolders,
  saving,
  onUpdateMeta,
  onResetDraft,
  onSaveWorkAsCopy,
}: DocPropertiesDrawerProps) {
  const { l10n } = useLocalization();
  const { draft, isNew, isDirty } = activeWork;

  const [idInputText, setIdInputText] = useState<string>(draft.id);
  const [idInputError, setIdInputError] = useState<string | null>(null);
  const [folderInputText, setFolderInputText] = useState<string>(draft.folder ?? '');
  const [folderInputError, setFolderInputError] = useState<string | null>(null);
  const [tagDraft, setTagDraft] = useState<string>('');

  useEffect(() => {
    setIdInputText(draft.id);
    setIdInputError(null);
  }, [draft.id]);

  useEffect(() => {
    setFolderInputText(draft.folder ?? '');
    setFolderInputError(null);
  }, [draft.id, draft.folder]);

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
    const next = normalizeLayerTags([...(draft.tags ?? []), ...pieces]) ?? [];
    onUpdateMeta({ tags: next });
    setTagDraft('');
  };

  const handleRemoveTag = (tagToRemove: string): void => {
    const next = (draft.tags ?? []).filter((tag) => tag !== tagToRemove);
    onUpdateMeta({ tags: next });
  };

  return (
    <section
      data-doc-properties-drawer="true"
      className="space-y-3 rounded-xl border border-border-subtle bg-surface-panel p-3.5 text-xs"
    >
      <div className="grid gap-2.5 sm:grid-cols-3">
        <div className="space-y-1">
          <label htmlFor="studio-layer-id" className="block text-[11px] text-fg-secondary">
            {formatFluentMessage(l10n, 'lanes-editor-id-label')}
          </label>
          {isNew ? (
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
              <span className="truncate">{draft.id}</span>
            </div>
          )}
        </div>

        <div className="space-y-1">
          <label htmlFor="studio-layer-version" className="block text-[11px] text-fg-secondary">
            {formatFluentMessage(l10n, 'lanes-editor-version-label')}
          </label>
          <Input
            id="studio-layer-version"
            value={draft.version}
            onChange={(event) => onUpdateMeta({ version: event.target.value })}
            aria-label={formatFluentAttribute(l10n, 'lanes-editor-version-input', 'aria-label')}
            className="h-8 font-mono text-xs"
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="studio-layer-folder" className="block text-[11px] text-fg-secondary">
            {formatFluentMessage(l10n, 'lanes-editor-folder-label')}
          </label>
          <Input
            id="studio-layer-folder"
            data-layer-folder-input="true"
            list="studio-folder-suggestions"
            value={folderInputText}
            onChange={(event) => handleFolderChange(event.target.value)}
            placeholder={formatFluentAttribute(l10n, 'lanes-editor-folder-input', 'placeholder')}
            aria-label={formatFluentAttribute(l10n, 'lanes-editor-folder-input', 'aria-label')}
            className="h-8 text-xs"
          />
          <datalist id="studio-folder-suggestions">
            {existingFolders.map((path) => (
              <option key={path} value={path} />
            ))}
          </datalist>
        </div>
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
          {draft.tags?.map((tag) => (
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
              placeholder={formatFluentAttribute(l10n, 'lanes-editor-tags-input', 'placeholder')}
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
        value={draft.summary ?? ''}
        onChange={(event) => onUpdateMeta({ summary: event.target.value })}
        placeholder={formatFluentAttribute(l10n, 'lanes-editor-summary-input', 'placeholder')}
        aria-label={formatFluentAttribute(l10n, 'lanes-editor-summary-input', 'aria-label')}
        rows={2}
        className="text-xs"
      />

      {/* Footer Actions: Reset + Save As Copy */}
      <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-border-subtle pt-2.5">
        <Button variant="ghost" size="sm" disabled={!isDirty} onClick={onResetDraft}>
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'lanes-editor-reset-btn')}</span>
        </Button>

        {!isNew && (
          <Button
            variant="outline"
            size="sm"
            disabled={saving}
            data-studio-save-copy-btn="true"
            onClick={onSaveWorkAsCopy}
          >
            <CopyPlus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-studio-save-copy-btn')}</span>
          </Button>
        )}
      </div>
    </section>
  );
}
