import { useLocalization } from '@fluent/react';
import { BookMarked, Layers, Play, Save, Unlink } from 'lucide-react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { Badge, Button } from '../../../shared/ui.ts';
import type { EditingRecipeMeta } from '../model/layer-algebra-store.ts';

export interface StudioHeaderBarProps {
  readonly editingRecipe?: EditingRecipeMeta;
  readonly isEditingRecipeDirty: boolean;
  readonly effectiveLayerCount: number;
  readonly estimatedPrefixTokens: number;
  readonly activeToolCount: number;
  readonly hasDraftChanges: boolean;
  readonly canSaveRecipe: boolean;
  readonly launchingSession: boolean;
  readonly onDetachRecipe: () => void;
  readonly onOpenSaveDialog: () => void;
  readonly onStartSession: () => Promise<void>;
}

export function StudioHeaderBar({
  editingRecipe,
  isEditingRecipeDirty,
  effectiveLayerCount,
  estimatedPrefixTokens,
  activeToolCount,
  hasDraftChanges,
  canSaveRecipe,
  launchingSession,
  onDetachRecipe,
  onOpenSaveDialog,
  onStartSession,
}: StudioHeaderBarProps) {
  const { l10n } = useLocalization();
  const isIdentity = effectiveLayerCount === 0;

  return (
    <section
      data-studio-header-bar="true"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-subtle bg-surface-panel px-4 py-3 shadow-xs"
    >
      {/* Left: Active composition or editing recipe identity */}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {editingRecipe !== undefined ? (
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
              {formatFluentMessage(l10n, 'lanes-studio-draft-title')}
            </span>
            {hasDraftChanges && (
              <Badge variant="warning">
                {formatFluentMessage(l10n, 'lanes-studio-draft-modified')}
              </Badge>
            )}
          </div>
        )}
      </div>

      {/* Right: Live telemetry pills + primary actions */}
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
                : formatFluentMessage(l10n, 'lanes-stack-start-session')}
          </span>
        </Button>
      </div>
    </section>
  );
}
