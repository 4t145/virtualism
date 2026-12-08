import { useLocalization } from '@fluent/react';
import {
  assertNever,
  type LayerArchetype,
  type LayerId,
  type PromptLayerDef,
  parseLayerId,
} from '@virtualism/shared';
import {
  ArrowDown,
  ArrowUp,
  CircleSlash,
  Layers,
  Play,
  Plus,
  RotateCcw,
  Save,
  X,
} from 'lucide-react';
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
  readonly entryLayerIds: readonly LayerId[];
  readonly includedBy: Readonly<Record<LayerId, readonly LayerId[]>>;
  readonly linearizedLayers: readonly PromptLayerDef[];
  readonly hasDraftChanges: boolean;
  readonly savingTweak: boolean;
  readonly launchingSession: boolean;
  readonly onPushLayer: (layerId: LayerId) => void;
  readonly onRemoveLayer: (layerId: LayerId) => void;
  readonly onMoveLayer: (layerId: LayerId, direction: 'up' | 'down') => void;
  readonly onClearStack: () => void;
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
  entryLayerIds,
  includedBy,
  linearizedLayers,
  hasDraftChanges,
  savingTweak,
  launchingSession,
  onPushLayer,
  onRemoveLayer,
  onMoveLayer,
  onClearStack,
  onSaveTweakLayer,
  onResetDraftTweaks,
  onStartSession,
}: LayerStackBarProps) {
  const { l10n } = useLocalization();
  const [candidateLayerId, setCandidateLayerId] = useState<string>('');
  const [tweakIdInput, setTweakIdInput] = useState('canvas-tweak');
  const [tweakTitleInput, setTweakTitleInput] = useState('');

  const availableToPush = catalog.filter((layer) => !entryLayerIds.includes(layer.id));

  // Display top-to-bottom so highest precedence (Last-Write-Wins) sits visually on top
  // while `includes` dependencies expand below their dependents from bottom to top.
  const visualRows = [...linearizedLayers]
    .map((layer, index) => ({
      layer,
      loadOrder: index + 1,
      isExplicit: entryLayerIds.includes(layer.id),
      parents: includedBy[layer.id] ?? [],
    }))
    .reverse();

  const totalEffectiveCount = linearizedLayers.length + (hasDraftChanges ? 1 : 0);

  return (
    <section className="flex flex-col gap-3.5 rounded-xl border border-border-subtle bg-surface-panel p-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-60 space-y-1">
            <span className="block text-xs font-medium text-fg-secondary">
              {formatFluentMessage(l10n, 'lanes-stack-push-label')}
            </span>
            <Select value={candidateLayerId} onValueChange={setCandidateLayerId}>
              <SelectTrigger aria-label={formatFluentMessage(l10n, 'lanes-stack-push-label')}>
                <SelectValue
                  placeholder={formatFluentMessage(l10n, 'lanes-stack-push-placeholder')}
                />
              </SelectTrigger>
              <SelectContent>
                {availableToPush.map((layer) => (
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
            disabled={candidateLayerId.length === 0}
            onClick={() => {
              try {
                onPushLayer(parseLayerId(candidateLayerId));
                setCandidateLayerId('');
              } catch {
                // Ignore malformed layer id
              }
            }}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-stack-push-btn')}</span>
          </Button>

          {(entryLayerIds.length > 0 || hasDraftChanges) && (
            <Button variant="ghost" size="sm" onClick={onClearStack}>
              <CircleSlash className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-stack-clear-identity')}</span>
            </Button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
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
                : entryLayerIds.length === 0 && !hasDraftChanges
                  ? formatFluentMessage(l10n, 'lanes-stack-start-identity')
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
                count: totalEffectiveCount,
              })}
            </span>
          </div>
          <span className="text-fg-muted">{formatFluentMessage(l10n, 'lanes-stack-lww-hint')}</span>
        </div>

        {totalEffectiveCount === 0 ? (
          <div
            data-stack-identity="true"
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-dashed border-border-strong bg-surface-panel/60 px-3 py-2.5 text-xs text-fg-secondary"
          >
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="success" className="font-mono">
                {formatFluentMessage(l10n, 'lanes-stack-identity-badge')}
              </Badge>
              <span className="font-medium text-fg-primary">
                {formatFluentMessage(l10n, 'lanes-stack-identity-title')}
              </span>
              <span className="text-fg-muted">
                {formatFluentMessage(l10n, 'lanes-stack-identity-desc')}
              </span>
            </div>
          </div>
        ) : (
          <ul className="space-y-1.5" data-layer-stack-list="true">
            {hasDraftChanges && (
              <li
                data-stack-layer-id={DRAFT_TWEAK_LAYER_ID}
                data-stack-layer-role="draft"
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-accent-primary/50 bg-accent-primary/10 px-2.5 py-1.5 text-xs"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="accent" className="font-mono">
                    #{linearizedLayers.length + 1}
                  </Badge>
                  <span className="font-semibold text-fg-primary">
                    {formatFluentMessage(l10n, 'lanes-stack-draft-label')}
                  </span>
                  <Badge variant="warning">
                    {formatFluentMessage(l10n, 'lanes-stack-top-wins')}
                  </Badge>
                </div>
                <Button variant="ghost" size="sm" className="h-6 px-2" onClick={onResetDraftTweaks}>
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
                    'flex flex-wrap items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs',
                    !row.isExplicit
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
                    <Badge variant={row.isExplicit ? 'accent' : 'muted'}>
                      {row.isExplicit
                        ? formatFluentMessage(l10n, 'lanes-stack-role-explicit')
                        : row.parents.length > 0
                          ? formatFluentMessage(l10n, 'lanes-stack-role-included-by', {
                              parents: row.parents.join(', '),
                            })
                          : formatFluentMessage(l10n, 'lanes-stack-role-included')}
                    </Badge>
                    {isTopEffective && (
                      <Badge variant="success">
                        {formatFluentMessage(l10n, 'lanes-stack-top-wins')}
                      </Badge>
                    )}
                  </div>

                  {row.isExplicit && (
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
