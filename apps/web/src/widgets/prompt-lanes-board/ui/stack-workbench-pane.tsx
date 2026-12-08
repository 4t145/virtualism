import { useLocalization } from '@fluent/react';
import type { LayerId, PromptLayerDef } from '@virtualism/shared';
import {
  ArrowDown,
  ArrowUp,
  BookMarked,
  Check,
  CircleSlash,
  Layers,
  PackagePlus,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { Badge, Button, cn } from '../../../shared/ui.ts';
import {
  archetypeLabelId,
  CATALOG_FILTER_OPTIONS,
  type CatalogFilterKey,
  matchesCatalogFilter,
} from '../model/archetypes.ts';
import { DRAFT_TWEAK_LAYER_ID, type EditingRecipeMeta } from '../model/layer-algebra-store.ts';

export interface StackWorkbenchPaneProps {
  readonly catalog: readonly PromptLayerDef[];
  readonly entryLayerIds: readonly LayerId[];
  readonly includedBy: Readonly<Record<LayerId, readonly LayerId[]>>;
  readonly linearizedLayers: readonly PromptLayerDef[];
  readonly hasDraftChanges: boolean;
  readonly editingRecipe?: EditingRecipeMeta;
  readonly isEditingRecipeDirty: boolean;
  readonly deletingLayerId: LayerId | null;
  readonly onLoadRecipe: (recipeId: LayerId) => void;
  readonly onDeleteRecipe: (recipe: PromptLayerDef) => Promise<void>;
  readonly onPushLayer: (layerId: LayerId) => void;
  readonly onRemoveLayer: (layerId: LayerId) => void;
  readonly onMoveLayer: (layerId: LayerId, direction: 'up' | 'down') => void;
  readonly onClearStack: () => void;
  readonly onResetDraftTweaks: () => void;
}

export function StackWorkbenchPane({
  catalog,
  entryLayerIds,
  includedBy,
  linearizedLayers,
  hasDraftChanges,
  editingRecipe,
  isEditingRecipeDirty,
  deletingLayerId,
  onLoadRecipe,
  onDeleteRecipe,
  onPushLayer,
  onRemoveLayer,
  onMoveLayer,
  onClearStack,
  onResetDraftTweaks,
}: StackWorkbenchPaneProps) {
  const { l10n } = useLocalization();
  const [catalogFilter, setCatalogFilter] = useState<CatalogFilterKey>('all');

  const savedRecipes = useMemo(
    () => catalog.filter((layer) => layer.archetype === 'recipe'),
    [catalog],
  );

  const catalogLayers = useMemo(
    () => catalog.filter((layer) => matchesCatalogFilter(layer, catalogFilter)),
    [catalog, catalogFilter],
  );

  // Display top-to-bottom so highest precedence (Last-Write-Wins) sits visually on top
  // while `includes`-expanded dependencies sit subordinated beneath their parents.
  const visualRows = useMemo(
    () =>
      [...linearizedLayers]
        .map((layer, index) => ({
          layer,
          loadOrder: index + 1,
          isExplicit: entryLayerIds.includes(layer.id),
          parents: includedBy[layer.id] ?? [],
        }))
        .reverse(),
    [linearizedLayers, entryLayerIds, includedBy],
  );

  const totalEffectiveCount = linearizedLayers.length + (hasDraftChanges ? 1 : 0);

  return (
    <aside data-stack-workbench-pane="true" className="flex min-h-0 flex-col gap-3.5">
      {/* 1. Saved Recipes Quick Bar */}
      {savedRecipes.length > 0 && (
        <section
          data-saved-recipes-section="true"
          className="flex flex-col gap-2.5 rounded-xl border border-border-subtle bg-surface-panel p-3.5"
        >
          <div className="flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
              <BookMarked className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-recipes-heading')}</span>
            </div>
            <Badge variant="muted">
              {formatFluentMessage(l10n, 'lanes-recipes-count', { count: savedRecipes.length })}
            </Badge>
          </div>

          <ul className="space-y-1.5">
            {savedRecipes.map((recipe) => {
              const isEditing = editingRecipe?.id === recipe.id;
              const depCount = (recipe.includes ?? []).length;
              return (
                <li
                  key={recipe.id}
                  data-saved-recipe-id={recipe.id}
                  className={cn(
                    'flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs transition-colors',
                    isEditing
                      ? 'border-accent-primary/60 bg-accent-primary/10'
                      : 'border-border-subtle bg-surface-canvas hover:border-border-strong',
                  )}
                >
                  <button
                    type="button"
                    aria-label={formatFluentAttribute(
                      l10n,
                      'lanes-recipes-load-aria',
                      'aria-label',
                      {
                        title: recipe.title,
                      },
                    )}
                    onClick={() => onLoadRecipe(recipe.id)}
                    className="flex min-w-0 flex-1 flex-col items-start gap-0.5 text-left cursor-pointer"
                  >
                    <div className="flex w-full items-center gap-1.5">
                      <span className="truncate font-medium text-fg-primary">{recipe.title}</span>
                      {isEditing && (
                        <Badge variant="accent" className="shrink-0 text-[10px]">
                          {formatFluentMessage(l10n, 'lanes-recipes-editing-tag')}
                        </Badge>
                      )}
                      <Badge variant="muted" className="ml-auto shrink-0 font-mono text-[10px]">
                        {formatFluentMessage(l10n, 'lanes-recipes-deps-badge', {
                          count: depCount,
                        })}
                      </Badge>
                    </div>
                    {recipe.summary !== undefined && recipe.summary.length > 0 && (
                      <span className="line-clamp-1 text-[11px] text-fg-muted">
                        {recipe.summary}
                      </span>
                    )}
                  </button>

                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6 shrink-0"
                    disabled={deletingLayerId === recipe.id}
                    aria-label={formatFluentAttribute(
                      l10n,
                      'lanes-recipes-delete-aria',
                      'aria-label',
                      { title: recipe.title },
                    )}
                    onClick={() => {
                      void onDeleteRecipe(recipe);
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-status-danger" aria-hidden="true" />
                  </Button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* 2. Active Effective Layer Stack (Top-to-Bottom = Last-Write-Wins) */}
      <section
        data-active-stack-section="true"
        className="flex flex-col gap-2.5 rounded-xl border border-border-subtle bg-surface-panel p-3.5"
      >
        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
              <Layers className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
              <span>
                {formatFluentMessage(l10n, 'lanes-stack-heading', {
                  count: totalEffectiveCount,
                })}
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-fg-muted">
              {formatFluentMessage(l10n, 'lanes-stack-lww-hint')}
            </p>
          </div>

          {(entryLayerIds.length > 0 || hasDraftChanges) && (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 shrink-0 px-2 text-xs"
              onClick={onClearStack}
            >
              <CircleSlash className="h-3 w-3" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-stack-clear-identity')}</span>
            </Button>
          )}
        </div>

        {totalEffectiveCount === 0 ? (
          <div
            data-stack-identity="true"
            className="space-y-1.5 rounded-lg border border-dashed border-border-strong bg-surface-canvas/70 p-3 text-xs"
          >
            <div className="flex items-center gap-1.5">
              <Badge variant="success" className="font-mono">
                {formatFluentMessage(l10n, 'lanes-stack-identity-badge')}
              </Badge>
              <span className="font-medium text-fg-primary">
                {formatFluentMessage(l10n, 'lanes-stack-identity-title')}
              </span>
            </div>
            <p className="text-[11px] leading-relaxed text-fg-muted">
              {formatFluentMessage(l10n, 'lanes-stack-identity-desc')}
            </p>
          </div>
        ) : (
          <ul className="space-y-1.5" data-layer-stack-list="true">
            {hasDraftChanges && (
              <li
                data-stack-layer-id={DRAFT_TWEAK_LAYER_ID}
                data-stack-layer-role="draft"
                className="flex items-center justify-between gap-2 rounded-lg border border-accent-primary/50 bg-accent-primary/10 px-2.5 py-2 text-xs"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <Badge variant="accent" className="font-mono text-[10px]">
                    #{linearizedLayers.length + 1}
                  </Badge>
                  <span className="truncate font-semibold text-fg-primary">
                    {formatFluentMessage(l10n, 'lanes-stack-draft-label')}
                  </span>
                  <Badge
                    variant={
                      editingRecipe !== undefined && !isEditingRecipeDirty ? 'accent' : 'warning'
                    }
                    className="text-[10px]"
                  >
                    {formatFluentMessage(
                      l10n,
                      editingRecipe !== undefined && !isEditingRecipeDirty
                        ? 'lanes-stack-draft-recipe-tag'
                        : 'lanes-stack-draft-unsaved-tag',
                    )}
                  </Badge>
                </div>

                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 shrink-0 px-1.5 text-[11px]"
                  onClick={onResetDraftTweaks}
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  <span>{formatFluentMessage(l10n, 'lanes-stack-reset-draft')}</span>
                </Button>
              </li>
            )}

            {visualRows.map((row, visualIdx) => {
              const explicitIdx = entryLayerIds.indexOf(row.layer.id);
              const canMoveUp = row.isExplicit && explicitIdx < entryLayerIds.length - 1;
              const canMoveDown = row.isExplicit && explicitIdx > 0;
              const isTopEffective = visualIdx === 0 && !hasDraftChanges;
              const role = row.isExplicit ? 'explicit' : 'included';

              return (
                <li
                  key={row.layer.id}
                  data-stack-layer-id={row.layer.id}
                  data-stack-layer-role={role}
                  className={cn(
                    'flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs',
                    row.isExplicit
                      ? 'border-border-subtle bg-surface-canvas text-fg-primary'
                      : 'ml-3.5 border-border-subtle/70 border-l-2 border-l-border-strong bg-surface-canvas/55 text-fg-secondary',
                  )}
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-1.5">
                      <Badge variant="muted" className="shrink-0 font-mono text-[10px]">
                        #{row.loadOrder}
                      </Badge>
                      <span className="truncate font-medium">{row.layer.title}</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1">
                      {row.layer.archetype !== undefined && (
                        <Badge variant="muted" className="text-[10px]">
                          {formatFluentMessage(l10n, archetypeLabelId(row.layer.archetype))}
                        </Badge>
                      )}
                      {!row.isExplicit && (
                        <Badge variant="muted" className="text-[10px]">
                          {row.parents.length > 0
                            ? formatFluentMessage(l10n, 'lanes-stack-role-included-by', {
                                parents: row.parents.join(', '),
                              })
                            : formatFluentMessage(l10n, 'lanes-stack-role-included')}
                        </Badge>
                      )}
                      {isTopEffective && (
                        <Badge variant="success" className="text-[10px]">
                          {formatFluentMessage(l10n, 'lanes-stack-top-wins')}
                        </Badge>
                      )}
                    </div>
                  </div>

                  {row.isExplicit && (
                    <div className="flex shrink-0 items-center gap-0.5">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-6 w-6"
                        disabled={!canMoveUp}
                        aria-label={formatFluentAttribute(
                          l10n,
                          'lanes-stack-move-higher',
                          'aria-label',
                        )}
                        title={formatFluentAttribute(l10n, 'lanes-stack-move-higher', 'title')}
                        onClick={() => onMoveLayer(row.layer.id, 'up')}
                      >
                        <ArrowUp className="h-3 w-3" aria-hidden="true" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-6 w-6"
                        disabled={!canMoveDown}
                        aria-label={formatFluentAttribute(
                          l10n,
                          'lanes-stack-move-lower',
                          'aria-label',
                        )}
                        title={formatFluentAttribute(l10n, 'lanes-stack-move-lower', 'title')}
                        onClick={() => onMoveLayer(row.layer.id, 'down')}
                      >
                        <ArrowDown className="h-3 w-3" aria-hidden="true" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-6 w-6"
                        aria-label={formatFluentAttribute(
                          l10n,
                          'lanes-stack-remove-layer',
                          'aria-label',
                        )}
                        onClick={() => onRemoveLayer(row.layer.id)}
                      >
                        <X className="h-3 w-3 text-status-danger" aria-hidden="true" />
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* 3. Filterable Layer Catalog */}
      <section
        data-layer-catalog-section="true"
        className="flex min-h-0 flex-col gap-2.5 rounded-xl border border-border-subtle bg-surface-panel p-3.5"
      >
        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5 font-semibold text-fg-primary">
            <PackagePlus className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-catalog-heading')}</span>
          </div>
          <Badge variant="muted" className="font-mono">
            {catalogLayers.length}
          </Badge>
        </div>

        <fieldset
          className="flex flex-wrap gap-1 border-0 p-0"
          aria-label={formatFluentMessage(l10n, 'lanes-catalog-heading')}
        >
          {CATALOG_FILTER_OPTIONS.map((opt) => {
            const active = catalogFilter === opt.key;
            return (
              <Button
                key={opt.key}
                variant={active ? 'default' : 'ghost'}
                size="sm"
                className="h-6 px-2 text-[11px]"
                aria-pressed={active}
                onClick={() => setCatalogFilter(opt.key)}
              >
                {formatFluentMessage(l10n, opt.labelId)}
              </Button>
            );
          })}
        </fieldset>

        {catalogLayers.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border-subtle bg-surface-canvas/50 p-3 text-center text-xs text-fg-muted">
            {formatFluentMessage(l10n, 'lanes-catalog-empty')}
          </p>
        ) : (
          <ul className="max-h-80 space-y-1.5 overflow-y-auto pr-0.5">
            {catalogLayers.map((layer) => {
              const inStack = entryLayerIds.includes(layer.id);
              const sectionCount = Object.keys(layer.sections ?? {}).length;
              const triggerCount = Object.keys(layer.triggers ?? {}).length;
              return (
                <li
                  key={layer.id}
                  data-catalog-layer-id={layer.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-canvas px-2.5 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate font-medium text-fg-primary">{layer.title}</span>
                      {layer.archetype !== undefined && (
                        <Badge variant="muted" className="shrink-0 text-[10px]">
                          {formatFluentMessage(l10n, archetypeLabelId(layer.archetype))}
                        </Badge>
                      )}
                    </div>
                    <div className="flex items-center gap-2 text-[11px] text-fg-muted">
                      <span>
                        {formatFluentMessage(l10n, 'lanes-catalog-item-meta', {
                          sections: sectionCount,
                          triggers: triggerCount,
                        })}
                      </span>
                    </div>
                  </div>

                  {inStack ? (
                    <Badge variant="muted" className="shrink-0 gap-1 text-[10px]">
                      <Check className="h-3 w-3 text-status-success" aria-hidden="true" />
                      <span>{formatFluentMessage(l10n, 'lanes-catalog-in-stack')}</span>
                    </Badge>
                  ) : (
                    <Button
                      variant="secondary"
                      size="sm"
                      className="h-6 shrink-0 px-2 text-[11px]"
                      onClick={() => onPushLayer(layer.id)}
                    >
                      <Plus className="h-3 w-3" aria-hidden="true" />
                      <span>{formatFluentMessage(l10n, 'lanes-catalog-add-btn')}</span>
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </aside>
  );
}
