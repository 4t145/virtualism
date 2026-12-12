import { useLocalization } from '@fluent/react';
import {
  assertNever,
  type LayerId,
  normalizeFolderPath,
  normalizeLayerTags,
  type PromptLayerDef,
  parseLayerId,
} from '@virtualism/shared';
import { Folder, PackagePlus, Plus, X } from 'lucide-react';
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
import { deriveLayerSlugId } from '../model/layer-algebra-store.ts';
import {
  canExtractProjectSelf,
  countOwnModulePatchEntries,
  type SaveModuleMetadata,
  type SaveModuleRequest,
  type SaveModuleTarget,
} from '../model/save-module.ts';

export interface SaveModuleDialogProps {
  readonly target: SaveModuleTarget | null;
  readonly existingLayerIds: readonly LayerId[];
  readonly existingFolders: readonly string[];
  readonly saving: boolean;
  readonly errorMessage: string | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onSubmit: (request: SaveModuleRequest) => Promise<void>;
}

function getSourceLayer(target: Readonly<SaveModuleTarget>): PromptLayerDef {
  switch (target.kind) {
    case 'local-layer':
      return target.layer;
    case 'project-self':
      return target.project;
    case 'layer-copy':
      return target.sourceLayer;
    default:
      return assertNever(target);
  }
}

/**
 * First-class Save Layer as Module dialog supporting:
 * - Promoting/saving a Project-Local Layer into Shared Library (with optional link-and-replace)
 * - Extracting a Project's `★ Self Layer` own patches into an atomic module (with optional mount)
 * - Copying any base layer or project into Shared Library (with optional dependency flattening)
 */
export function SaveModuleDialog({
  target,
  existingLayerIds,
  existingFolders,
  saving,
  errorMessage,
  onOpenChange,
  onSubmit,
}: SaveModuleDialogProps) {
  const { l10n } = useLocalization();
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [folder, setFolder] = useState('');
  const [tags, setTags] = useState<readonly string[]>([]);
  const [tagDraft, setTagDraft] = useState('');
  const [customId, setCustomId] = useState('');
  const [linkToCurrentProject, setLinkToCurrentProject] = useState(true);
  const [extractAndMount, setExtractAndMount] = useState(true);
  const [mergeDependencies, setMergeDependencies] = useState(true);
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (target === null) {
      return;
    }
    const source = getSourceLayer(target);
    setTitle(source.title);
    setSummary(source.summary ?? '');
    setFolder(source.folder ?? '');
    setTags(source.tags ?? []);
    setTagDraft('');
    setCustomId('');
    setValidationError(null);
    setLinkToCurrentProject(true);
    setExtractAndMount(
      target.kind === 'project-self' ? canExtractProjectSelf(target.project) : false,
    );
    setMergeDependencies(
      target.kind === 'layer-copy' && (target.sourceLayer.includes?.length ?? 0) > 0,
    );
  }, [target]);

  const autoDerivedId = useMemo(
    () => deriveLayerSlugId(title, 'layer', existingLayerIds),
    [title, existingLayerIds],
  );

  const sourceLayer = target !== null ? getSourceLayer(target) : null;
  const ownPatchCount = useMemo(
    () => (sourceLayer !== null ? countOwnModulePatchEntries(sourceLayer) : 0),
    [sourceLayer],
  );
  const includeCount = sourceLayer?.includes?.length ?? 0;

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
    if (target === null) {
      return;
    }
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
      } catch {
        setValidationError(formatFluentMessage(l10n, 'lanes-editor-invalid-folder'));
        return;
      }
    }

    const pendingTagPieces = tagDraft.trim().length > 0 ? [tagDraft.trim()] : [];
    const normalizedTags = normalizeLayerTags([...tags, ...pendingTagPieces]);

    let targetId: LayerId;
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

    const meta: SaveModuleMetadata = {
      id: targetId,
      title: trimmedTitle,
      ...(trimmedSummary.length > 0 ? { summary: trimmedSummary } : {}),
      ...(normalizedFolder !== undefined ? { folder: normalizedFolder } : {}),
      ...(normalizedTags !== undefined ? { tags: normalizedTags } : {}),
    };

    switch (target.kind) {
      case 'local-layer':
        await onSubmit({
          kind: 'local-layer',
          projectId: target.projectId,
          layer: target.layer,
          meta,
          linkToCurrentProject,
        });
        return;
      case 'project-self':
        await onSubmit({
          kind: 'project-self',
          project: target.project,
          meta,
          extractAndMount,
        });
        return;
      case 'layer-copy':
        await onSubmit({
          kind: 'layer-copy',
          sourceLayer: target.sourceLayer,
          meta,
          mergeDependencies: includeCount > 0 && mergeDependencies,
        });
        return;
      default:
        assertNever(target);
    }
  };

  const dialogTitleKey =
    target?.kind === 'local-layer'
      ? 'lanes-save-module-title-local'
      : target?.kind === 'project-self'
        ? 'lanes-save-module-title-self'
        : 'lanes-save-module-title-copy';

  const dialogDescKey =
    target?.kind === 'local-layer'
      ? 'lanes-save-module-desc-local'
      : target?.kind === 'project-self'
        ? 'lanes-save-module-desc-self'
        : 'lanes-save-module-desc-copy';

  return (
    <Dialog open={target !== null} onOpenChange={onOpenChange}>
      <DialogContent
        data-save-module-dialog="true"
        data-save-module-kind={target?.kind ?? ''}
        className="max-w-lg"
      >
        <DialogHeader>
          <DialogTitle>{formatFluentMessage(l10n, dialogTitleKey)}</DialogTitle>
          <DialogDescription>{formatFluentMessage(l10n, dialogDescKey)}</DialogDescription>
        </DialogHeader>

        <div className="space-y-3.5 text-xs">
          {/* Module Title */}
          <div className="space-y-1.5">
            <label
              htmlFor="save-module-title-input"
              className="block text-xs font-medium text-fg-primary"
            >
              {formatFluentMessage(l10n, 'lanes-save-module-field-title-label')}
            </label>
            <Input
              id="save-module-title-input"
              data-save-module-title-input="true"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={formatFluentAttribute(
                l10n,
                'lanes-save-module-field-title-input',
                'placeholder',
              )}
              aria-label={formatFluentAttribute(
                l10n,
                'lanes-save-module-field-title-input',
                'aria-label',
              )}
            />
          </div>

          {/* Target Folder & Tags */}
          <div className="grid gap-2.5 sm:grid-cols-2">
            <div className="space-y-1">
              <label
                htmlFor="save-module-folder-input"
                className="block text-xs font-medium text-fg-secondary"
              >
                {formatFluentMessage(l10n, 'lanes-editor-folder-label')}
              </label>
              <Input
                id="save-module-folder-input"
                data-save-module-folder-input="true"
                list="save-module-folder-suggestions"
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
              <datalist id="save-module-folder-suggestions">
                {existingFolders.map((path) => (
                  <option key={path} value={path} />
                ))}
              </datalist>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="save-module-tag-input"
                className="block text-xs font-medium text-fg-secondary"
              >
                {formatFluentMessage(l10n, 'lanes-editor-tags-label')}
              </label>
              <div className="flex items-center gap-1">
                <Input
                  id="save-module-tag-input"
                  data-save-module-tag-input="true"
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
                  data-save-module-tag-add="true"
                  aria-label={formatFluentMessage(l10n, 'lanes-editor-tags-add-aria')}
                  onClick={() => handleAddTag(tagDraft)}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              </div>
            </div>
          </div>

          {/* Quick-Pick Folder Pills */}
          {existingFolders.length > 0 && (
            <div className="space-y-1">
              <span className="block text-[11px] text-fg-muted">
                {formatFluentMessage(l10n, 'lanes-save-module-folder-pills-label')}
              </span>
              <div className="flex flex-wrap gap-1">
                {existingFolders.map((path) => {
                  const isActive = folder.trim() === path;
                  return (
                    <button
                      key={path}
                      type="button"
                      data-save-module-folder-pill={path}
                      aria-pressed={isActive}
                      onClick={() => {
                        setFolder((prev) => (prev.trim() === path ? '' : path));
                        setValidationError(null);
                      }}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] transition-colors cursor-pointer',
                        isActive
                          ? 'border-accent-primary bg-accent-primary/15 text-fg-primary'
                          : 'border-border-subtle bg-surface-canvas text-fg-secondary hover:border-border-strong hover:text-fg-primary',
                      )}
                    >
                      <Folder
                        className="h-2.5 w-2.5 shrink-0 text-accent-primary"
                        aria-hidden="true"
                      />
                      <span>{path}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Active Tag Pills */}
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

          {/* Summary */}
          <div className="space-y-1.5">
            <label
              htmlFor="save-module-summary-input"
              className="block text-xs font-medium text-fg-secondary"
            >
              {formatFluentMessage(l10n, 'lanes-work-save-field-summary-label')}
            </label>
            <Textarea
              id="save-module-summary-input"
              data-save-module-summary-input="true"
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

          {/* Mode-Specific Composition Option */}
          {target?.kind === 'local-layer' && (
            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border-subtle bg-surface-canvas px-3 py-2.5 transition-colors hover:border-border-strong">
              <input
                type="checkbox"
                data-save-module-link-checkbox="true"
                checked={linkToCurrentProject}
                onChange={(event) => setLinkToCurrentProject(event.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-accent-primary cursor-pointer"
              />
              <span className="space-y-0.5">
                <span className="block font-medium text-fg-primary">
                  {formatFluentMessage(l10n, 'lanes-save-module-link-local-label')}
                </span>
                <span className="block text-[11px] text-fg-muted">
                  {formatFluentMessage(l10n, 'lanes-save-module-link-local-hint')}
                </span>
              </span>
            </label>
          )}

          {target?.kind === 'project-self' && (
            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border-subtle bg-surface-canvas px-3 py-2.5 transition-colors hover:border-border-strong">
              <input
                type="checkbox"
                data-save-module-extract-checkbox="true"
                checked={extractAndMount}
                onChange={(event) => setExtractAndMount(event.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-accent-primary cursor-pointer"
              />
              <span className="space-y-0.5">
                <span className="block font-medium text-fg-primary">
                  {formatFluentMessage(l10n, 'lanes-save-module-extract-mount-label')}
                </span>
                <span className="block text-[11px] text-fg-muted">
                  {formatFluentMessage(l10n, 'lanes-save-module-extract-mount-hint')}
                </span>
              </span>
            </label>
          )}

          {target?.kind === 'layer-copy' && includeCount > 0 && (
            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border-subtle bg-surface-canvas px-3 py-2.5 transition-colors hover:border-border-strong">
              <input
                type="checkbox"
                data-save-module-merge-deps-checkbox="true"
                checked={mergeDependencies}
                onChange={(event) => setMergeDependencies(event.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-accent-primary cursor-pointer"
              />
              <span className="space-y-0.5">
                <span className="block font-medium text-fg-primary">
                  {formatFluentMessage(l10n, 'lanes-save-module-merge-deps-label')}
                </span>
                <span className="block text-[11px] text-fg-muted">
                  {formatFluentMessage(l10n, 'lanes-save-module-merge-deps-hint', {
                    count: includeCount,
                  })}
                </span>
              </span>
            </label>
          )}

          {/* Optional Advanced ID Override */}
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
                  { previewId: autoDerivedId },
                )}
                aria-label={formatFluentAttribute(l10n, 'lanes-save-field-id-input', 'aria-label')}
                className="font-mono text-xs"
              />
              <p className="text-[11px] text-fg-muted">
                {formatFluentMessage(l10n, 'lanes-save-field-id-hint')}
              </p>
            </div>
          </CollapsiblePanel>

          {/* Payload Summary */}
          <div className="rounded-lg border border-border-subtle bg-surface-canvas px-3 py-2 text-xs text-fg-secondary">
            {target?.kind === 'layer-copy' && includeCount > 0 && mergeDependencies
              ? formatFluentMessage(l10n, 'lanes-save-module-payload-summary-merged', {
                  deps: includeCount,
                  patches: ownPatchCount,
                })
              : formatFluentMessage(l10n, 'lanes-save-module-payload-summary', {
                  patches: ownPatchCount,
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
            data-save-module-submit="true"
            disabled={saving || title.trim().length === 0}
            onClick={() => {
              void handleConfirm();
            }}
          >
            <PackagePlus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {saving
                ? formatFluentMessage(l10n, 'lanes-save-submitting')
                : formatFluentMessage(l10n, 'lanes-save-module-submit-btn')}
            </span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
