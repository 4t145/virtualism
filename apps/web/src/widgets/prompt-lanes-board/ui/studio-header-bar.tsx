import { useLocalization } from '@fluent/react';
import type { LayerOpeningDef } from '@virtualism/shared';
import { BookMarked, FileCode2, Layers, Pencil, Play, Save, Unlink } from 'lucide-react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import {
  Badge,
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../shared/ui.ts';
import type {
  ActiveLayerEditorState,
  EditingRecipeMeta,
  StudioFocusMode,
} from '../model/layer-algebra-store.ts';

export interface StudioHeaderBarProps {
  readonly focus: StudioFocusMode;
  readonly activeLayerEditor?: ActiveLayerEditorState;
  readonly editingRecipe?: EditingRecipeMeta;
  readonly isEditingRecipeDirty: boolean;
  readonly effectiveLayerCount: number;
  readonly estimatedPrefixTokens: number;
  readonly activeToolCount: number;
  readonly hasDraftChanges: boolean;
  readonly canSaveRecipe: boolean;
  readonly savingLayer: boolean;
  readonly launchingSession: boolean;
  readonly availableOpenings: readonly LayerOpeningDef[];
  readonly selectedOpeningId: string;
  readonly onSelectOpeningId: (openingId: string) => void;
  readonly onOpenCompilePreview: () => void;
  readonly onSaveActiveLayer: () => Promise<void>;
  readonly onDetachRecipe: () => void;
  readonly onOpenSaveDialog: () => void;
  readonly onStartSession: () => Promise<void>;
}

export function StudioHeaderBar({
  focus,
  activeLayerEditor,
  editingRecipe,
  isEditingRecipeDirty,
  effectiveLayerCount,
  estimatedPrefixTokens,
  activeToolCount,
  hasDraftChanges,
  canSaveRecipe,
  savingLayer,
  launchingSession,
  availableOpenings,
  selectedOpeningId,
  onSelectOpeningId,
  onOpenCompilePreview,
  onSaveActiveLayer,
  onDetachRecipe,
  onOpenSaveDialog,
  onStartSession,
}: StudioHeaderBarProps) {
  const { l10n } = useLocalization();
  const isLayerMode = focus.kind === 'layer' && activeLayerEditor !== undefined;
  const isIdentity = !isLayerMode && effectiveLayerCount === 0;
  const effectiveOpeningId =
    selectedOpeningId.length > 0 && availableOpenings.some((o) => o.id === selectedOpeningId)
      ? selectedOpeningId
      : (availableOpenings[0]?.id ?? '');

  const activeLayerDisplayTitle =
    activeLayerEditor !== undefined && activeLayerEditor.draft.title.trim().length > 0
      ? activeLayerEditor.draft.title.trim()
      : activeLayerEditor !== undefined
        ? activeLayerEditor.draft.id
        : '';

  return (
    <section
      data-studio-header-bar="true"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-subtle bg-surface-panel px-4 py-3 shadow-xs"
    >
      {/* Left: Active workspace focus identity & dirty state */}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {isLayerMode && activeLayerEditor !== undefined ? (
          <>
            <div className="flex min-w-0 items-center gap-1.5 rounded-lg border border-accent-primary/40 bg-accent-primary/10 px-2.5 py-1 text-xs">
              <Pencil className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
              <span className="truncate font-semibold text-fg-primary">
                {activeLayerEditor.isNew
                  ? formatFluentMessage(l10n, 'lanes-studio-focus-new-layer')
                  : formatFluentMessage(l10n, 'lanes-studio-focus-single-layer', {
                      title: activeLayerDisplayTitle,
                    })}
              </span>
            </div>
            <Badge variant={activeLayerEditor.isDirty ? 'warning' : 'success'}>
              {formatFluentMessage(
                l10n,
                activeLayerEditor.isDirty
                  ? 'lanes-studio-unsaved-badge'
                  : 'lanes-studio-saved-badge',
              )}
            </Badge>
          </>
        ) : editingRecipe !== undefined ? (
          <>
            <div className="flex min-w-0 items-center gap-1.5 rounded-lg border border-accent-primary/40 bg-accent-primary/10 px-2.5 py-1 text-xs">
              <BookMarked className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
              <span className="truncate font-semibold text-fg-primary">
                {formatFluentMessage(l10n, 'lanes-studio-editing-recipe', {
                  title: editingRecipe.title,
                })}
              </span>
            </div>
            <Badge variant={isEditingRecipeDirty ? 'warning' : 'success'}>
              {formatFluentMessage(
                l10n,
                isEditingRecipeDirty ? 'lanes-studio-unsaved-badge' : 'lanes-studio-saved-badge',
              )}
            </Badge>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              aria-label={formatFluentAttribute(
                l10n,
                'lanes-studio-detach-recipe-aria',
                'aria-label',
              )}
              title={formatFluentAttribute(l10n, 'lanes-studio-detach-recipe-aria', 'title')}
              onClick={onDetachRecipe}
            >
              <Unlink className="h-3 w-3" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-studio-detach-recipe')}</span>
            </Button>
          </>
        ) : isIdentity ? (
          <div className="flex items-center gap-2 text-xs">
            <Badge variant="success" className="font-mono">
              {formatFluentMessage(l10n, 'lanes-stack-identity-badge')}
            </Badge>
            <span className="font-medium text-fg-primary">
              {formatFluentMessage(l10n, 'lanes-studio-identity-title')}
            </span>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Layers className="h-4 w-4 shrink-0 text-accent-primary" aria-hidden="true" />
            <span className="font-semibold text-fg-primary">
              {formatFluentMessage(l10n, 'lanes-studio-focus-folded')}
            </span>
            {hasDraftChanges && (
              <Badge variant="warning">
                {formatFluentMessage(l10n, 'lanes-studio-draft-modified')}
              </Badge>
            )}
          </div>
        )}
      </div>

      {/* Right: Live telemetry + Compile Preview & Probe + Save + Test Run */}
      <div className="flex flex-wrap items-center gap-2">
        <div
          data-studio-telemetry="true"
          className="flex flex-wrap items-center gap-1.5 border-border-subtle pr-1 sm:border-r sm:pr-2.5"
        >
          <Badge variant="muted" className="font-mono">
            {formatFluentMessage(l10n, 'lanes-studio-telemetry-layers', {
              count: effectiveLayerCount,
            })}
          </Badge>
          <Badge variant="accent" className="font-mono">
            {formatFluentMessage(l10n, 'lanes-studio-telemetry-tokens', {
              tokens: estimatedPrefixTokens,
            })}
          </Badge>
          <Badge variant={activeToolCount === 0 ? 'success' : 'muted'} className="font-mono">
            {formatFluentMessage(l10n, 'lanes-studio-telemetry-tools', {
              count: activeToolCount,
            })}
          </Badge>
        </div>

        <Button
          variant="outline"
          size="sm"
          data-open-compile-preview="true"
          onClick={onOpenCompilePreview}
        >
          <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'lanes-studio-compile-preview-btn')}</span>
        </Button>

        {isLayerMode && activeLayerEditor !== undefined ? (
          <Button
            variant={activeLayerEditor.isDirty ? 'secondary' : 'outline'}
            size="sm"
            disabled={savingLayer || activeLayerEditor.draft.title.trim().length === 0}
            onClick={() => {
              void onSaveActiveLayer();
            }}
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {savingLayer
                ? formatFluentMessage(l10n, 'lanes-save-submitting')
                : formatFluentMessage(l10n, 'lanes-studio-save-layer-btn')}
            </span>
          </Button>
        ) : (
          <Button
            variant={isEditingRecipeDirty || hasDraftChanges ? 'secondary' : 'outline'}
            size="sm"
            disabled={!canSaveRecipe}
            onClick={onOpenSaveDialog}
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {formatFluentMessage(
                l10n,
                editingRecipe !== undefined
                  ? 'lanes-studio-update-recipe-btn'
                  : 'lanes-studio-save-recipe-btn',
              )}
            </span>
          </Button>
        )}

        {availableOpenings.length > 1 && (
          <div className="w-44">
            <Select value={effectiveOpeningId} onValueChange={onSelectOpeningId}>
              <SelectTrigger
                aria-label={formatFluentMessage(l10n, 'lanes-studio-opening-select-aria')}
                className="h-8 text-xs"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {availableOpenings.map((opening) => (
                  <SelectItem key={opening.id} value={opening.id}>
                    {opening.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        <Button
          variant="default"
          size="sm"
          disabled={launchingSession}
          onClick={() => {
            void onStartSession();
          }}
        >
          <Play className="h-3.5 w-3.5" aria-hidden="true" />
          <span>
            {launchingSession
              ? formatFluentMessage(l10n, 'lanes-stack-launching')
              : isIdentity
                ? formatFluentMessage(l10n, 'lanes-stack-start-identity')
                : formatFluentMessage(l10n, 'lanes-studio-try-run-btn')}
          </span>
        </Button>
      </div>
    </section>
  );
}
