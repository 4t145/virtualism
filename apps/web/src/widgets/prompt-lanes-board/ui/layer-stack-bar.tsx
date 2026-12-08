import { useLocalization } from '@fluent/react';
import {
  assertNever,
  type LayerArchetype,
  type LayerId,
  type PromptLayerDef,
  parseLayerId,
} from '@virtualism/shared';
import { ArrowDown, ArrowUp, Layers, Play, Plus, RotateCcw, Save, X } from 'lucide-react';
import { useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import {
  Badge,
  Button,
  cn,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../shared/ui.ts';
import { DRAFT_TWEAK_LAYER_ID } from '../model/layer-algebra-store.ts';

export interface LayerStackBarProps {
  readonly catalog: readonly PromptLayerDef[];
  readonly baseLayerId?: LayerId;
  readonly extraLayerIds: readonly LayerId[];
  readonly linearizedLayers: readonly PromptLayerDef[];
  readonly hasDraftChanges: boolean;
  readonly savingTweak: boolean;
  readonly launchingSession: boolean;
  readonly onSelectBaseLayer: (layerId: LayerId) => void;
  readonly onAddExtraLayer: (layerId: LayerId) => void;
  readonly onRemoveExtraLayer: (layerId: LayerId) => void;
  readonly onMoveExtraLayer: (layerId: LayerId, direction: 'up' | 'down') => void;
  readonly onSaveTweakLayer: (id: string, title: string) => Promise<void>;
  readonly onResetDraftTweaks: () => void;
  readonly onStartSession: () => Promise<void>;
}

function archetypeLabelId(archetype: LayerArchetype): string {
  switch (archetype) {
    case 'persona':
      return 'lanes-archetype-persona';
    case 'lore':
      return 'lanes-archetype-lore';
    case 'rules':
      return 'lanes-archetype-rules';
    case 'preset':
      return 'lanes-archetype-preset';
    case 'story':
      return 'lanes-archetype-story';
    case 'tweak':
      return 'lanes-archetype-tweak';
    default:
      return assertNever(archetype);
  }
}

export function LayerStackBar({
  catalog,
  baseLayerId,
  extraLayerIds,
  linearizedLayers,
  hasDraftChanges,
  savingTweak,
  launchingSession,
  onSelectBaseLayer,
  onAddExtraLayer,
  onRemoveExtraLayer,
  onMoveExtraLayer,
  onSaveTweakLayer,
  onResetDraftTweaks,
  onStartSession,
}: LayerStackBarProps) {
  const { l10n } = useLocalization();
  const [candidateExtraId, setCandidateExtraId] = useState<string>('');
  const [tweakIdInput, setTweakIdInput] = useState('canvas-tweak');
  const [tweakTitleInput, setTweakTitleInput] = useState('');

  const availableExtras = catalog.filter(
    (layer) => layer.id !== baseLayerId && !extraLayerIds.includes(layer.id),
  );

  // Display top-to-bottom so highest precedence (Last-Write-Wins) sits visually on top
  // while `includes` dependencies expand below the base layer from bottom to top.
  const visualRows = [...linearizedLayers]
    .map((layer, index) => ({
      layer,
      loadOrder: index + 1,
      role:
        layer.id === baseLayerId
          ? ('base' as const)
          : extraLayerIds.includes(layer.id)
            ? ('extra' as const)
            : ('included' as const),
    }))
    .reverse();

  return (
    <section className="flex flex-col gap-3.5 rounded-xl border border-border-subtle bg-surface-panel p-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-56 space-y-1">
            <span className="block text-xs font-medium text-fg-secondary">
              {formatFluentMessage(l10n, 'lanes-stack-select-base')}
            </span>
            <Select
              value={baseLayerId ?? ''}
              onValueChange={(val) => {
                try {
                  onSelectBaseLayer(parseLayerId(val));
                } catch {
                  // Ignore malformed selection
                }
              }}
            >
              <SelectTrigger aria-label={formatFluentMessage(l10n, 'lanes-stack-select-base')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {catalog.map((layer) => (
                  <SelectItem key={layer.id} value={layer.id}>
                    {layer.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {availableExtras.length > 0 && (
            <div className="flex items-end gap-1.5">
              <div className="min-w-48 space-y-1">
                <span className="block text-xs font-medium text-fg-secondary">
                  {formatFluentMessage(l10n, 'lanes-stack-add-extra-label')}
                </span>
                <Select value={candidateExtraId} onValueChange={setCandidateExtraId}>
                  <SelectTrigger
                    aria-label={formatFluentMessage(l10n, 'lanes-stack-add-extra-label')}
                  >
                    <SelectValue
                      placeholder={formatFluentMessage(l10n, 'lanes-stack-add-extra-placeholder')}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {availableExtras.map((layer) => (
                      <SelectItem key={layer.id} value={layer.id}>
                        {layer.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button
                variant="secondary"
                size="sm"
                disabled={candidateExtraId.length === 0}
                onClick={() => {
                  try {
                    onAddExtraLayer(parseLayerId(candidateExtraId));
                    setCandidateExtraId('');
                  } catch {
                    // Ignore malformed layer id
                  }
                }}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-stack-add-extra-btn')}</span>
              </Button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="default"
            size="sm"
            disabled={launchingSession || linearizedLayers.length === 0}
            onClick={() => {
              void onStartSession();
            }}
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {launchingSession
                ? formatFluentMessage(l10n, 'lanes-stack-launching')
                : formatFluentMessage(l10n, 'lanes-stack-start-session')}
            </span>
          </Button>
        </div>
      </div>

      <div className="space-y-2 rounded-lg border border-border-subtle bg-surface-canvas p-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5 font-medium text-fg-primary">
            <Layers className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
            <span>
              {formatFluentMessage(l10n, 'lanes-stack-heading', {
                count: linearizedLayers.length + (hasDraftChanges ? 1 : 0),
              })}
            </span>
          </div>
          <span className="text-fg-muted">{formatFluentMessage(l10n, 'lanes-stack-lww-hint')}</span>
        </div>

        <ul className="space-y-1.5" data-layer-stack-list="true">
          {hasDraftChanges && (
            <li
              data-stack-layer-id={DRAFT_TWEAK_LAYER_ID}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-accent-primary/50 bg-accent-primary/10 px-2.5 py-1.5 text-xs"
            >
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="accent" className="font-mono">
                  #{linearizedLayers.length + 1}
                </Badge>
                <span className="font-semibold text-fg-primary">
                  {formatFluentMessage(l10n, 'lanes-stack-draft-label')}
                </span>
                <Badge variant="warning">{formatFluentMessage(l10n, 'lanes-stack-top-wins')}</Badge>
              </div>
              <Button variant="ghost" size="sm" className="h-6 px-2" onClick={onResetDraftTweaks}>
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'lanes-stack-reset-draft')}</span>
              </Button>
            </li>
          )}

          {visualRows.map((row, visualIdx) => {
            const extraIdx = extraLayerIds.indexOf(row.layer.id);
            const canMoveUp = row.role === 'extra' && extraIdx < extraLayerIds.length - 1;
            const canMoveDown = row.role === 'extra' && extraIdx > 0;
            const isTopEffective = visualIdx === 0 && !hasDraftChanges;

            return (
              <li
                key={row.layer.id}
                data-stack-layer-id={row.layer.id}
                data-stack-layer-role={row.role}
                className={cn(
                  'flex flex-wrap items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs',
                  row.role === 'included'
                    ? 'border-border-subtle/80 bg-surface-panel/50 text-fg-secondary'
                    : 'border-border-subtle bg-surface-panel text-fg-primary',
                )}
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <Badge variant="muted" className="font-mono">
                    #{row.loadOrder}
                  </Badge>
                  <span className="truncate font-medium">{row.layer.title}</span>
                  <span className="font-mono text-[11px] text-fg-muted">{row.layer.id}</span>
                  {row.layer.archetype !== undefined && (
                    <Badge variant="muted">
                      {formatFluentMessage(l10n, archetypeLabelId(row.layer.archetype))}
                    </Badge>
                  )}
                  <Badge variant={row.role === 'base' ? 'accent' : 'muted'}>
                    {formatFluentMessage(
                      l10n,
                      row.role === 'base'
                        ? 'lanes-stack-role-base'
                        : row.role === 'extra'
                          ? 'lanes-stack-role-extra'
                          : 'lanes-stack-role-included',
                    )}
                  </Badge>
                  {isTopEffective && (
                    <Badge variant="success">
                      {formatFluentMessage(l10n, 'lanes-stack-top-wins')}
                    </Badge>
                  )}
                </div>

                {row.role === 'extra' && (
                  <div className="flex shrink-0 items-center gap-1">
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
                      onClick={() => onMoveExtraLayer(row.layer.id, 'up')}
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
                      onClick={() => onMoveExtraLayer(row.layer.id, 'down')}
                    >
                      <ArrowDown className="h-3 w-3" aria-hidden="true" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6"
                      aria-label={formatFluentAttribute(
                        l10n,
                        'lanes-stack-remove-extra',
                        'aria-label',
                      )}
                      onClick={() => onRemoveExtraLayer(row.layer.id)}
                    >
                      <X className="h-3 w-3 text-status-danger" aria-hidden="true" />
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      {hasDraftChanges && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-canvas p-2.5">
          <div className="flex flex-1 flex-wrap items-center gap-2">
            <Input
              value={tweakIdInput}
              onChange={(event) => setTweakIdInput(event.target.value)}
              placeholder={formatFluentAttribute(l10n, 'lanes-tweak-id-input', 'placeholder')}
              aria-label={formatFluentAttribute(l10n, 'lanes-tweak-id-input', 'aria-label')}
              className="w-44"
            />
            <Input
              value={tweakTitleInput}
              onChange={(event) => setTweakTitleInput(event.target.value)}
              placeholder={formatFluentAttribute(l10n, 'lanes-tweak-title-input', 'placeholder')}
              aria-label={formatFluentAttribute(l10n, 'lanes-tweak-title-input', 'aria-label')}
              className="w-52"
            />
          </div>
          <Button
            variant="secondary"
            size="sm"
            disabled={savingTweak || tweakIdInput.trim().length === 0}
            onClick={() => {
              void onSaveTweakLayer(tweakIdInput, tweakTitleInput);
            }}
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-stack-save-tweak')}</span>
          </Button>
        </div>
      )}
    </section>
  );
}
