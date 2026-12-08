import { useLocalization } from '@fluent/react';
import { type CharacterDef, parseOverlayId, type WorldDef } from '@virtualism/shared';
import { Anchor, History, Plus, Save, ShieldAlert, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../shared/i18n.ts';
import {
  Badge,
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Separator,
  Textarea,
  useTavernShell,
} from '../shared/ui.ts';
import {
  createPromptLanesBoardStore,
  type LedgerPreviewSummary,
  type PromptLanesBoardStore,
} from './prompt-lanes-board/model/board-store.ts';
import { LaneBlockCard } from './prompt-lanes-board/ui/lane-card.tsx';
import { LaneColumn } from './prompt-lanes-board/ui/lane-column.tsx';

export {
  createPromptLanesBoardStore,
  type LedgerPreviewSummary,
  type PromptLanesBoardState,
  type PromptLanesBoardStore,
  TIER0_DYNAMIC_MACRO_REGEX,
  type Tier0GateResult,
  type Tier0GateViolation,
  validateTier0Eligibility,
} from './prompt-lanes-board/model/board-store.ts';

export interface PromptLanesBoardWidgetProps {
  readonly worlds: readonly WorldDef[];
  readonly characters?: readonly CharacterDef[];
  readonly ledger?: Readonly<LedgerPreviewSummary>;
  readonly store?: PromptLanesBoardStore;
  readonly onSavedOverlay?: () => void;
}

export function PromptLanesBoardWidget({
  worlds,
  characters = [],
  ledger = { turnCount: 0, checkpointSummaries: [] },
  store: externalStore,
  onSavedOverlay,
}: PromptLanesBoardWidgetProps) {
  const { l10n } = useLocalization();
  const { rpc } = useTavernShell();
  const store = useMemo(() => externalStore ?? createPromptLanesBoardStore(), [externalStore]);
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);

  const [selectedWorldId, setSelectedWorldId] = useState<string>(worlds[0]?.id ?? '');
  const [overlayIdInput, setOverlayIdInput] = useState('canvas-overlay');
  const [overlayTitleInput, setOverlayTitleInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedTitle, setSavedTitle] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [addingTier0, setAddingTier0] = useState(false);
  const [newTier0Id, setNewTier0Id] = useState('');
  const [newTier0Content, setNewTier0Content] = useState('');

  useEffect(() => {
    const targetId = selectedWorldId.length > 0 ? selectedWorldId : (worlds[0]?.id ?? '');
    if (targetId.length === 0) {
      return;
    }
    if (targetId !== selectedWorldId) {
      setSelectedWorldId(targetId);
    }
    const world = worlds.find((w) => w.id === targetId);
    if (world !== undefined && state.worldId !== world.id) {
      store.loadWorld(world, characters, ledger);
    }
  }, [worlds, selectedWorldId, characters, ledger, store, state.worldId]);

  const handleSaveOverlay = async (): Promise<void> => {
    setSaveError(null);
    setSavedTitle(null);
    let parsedId: ReturnType<typeof parseOverlayId>;
    try {
      parsedId = parseOverlayId(overlayIdInput);
    } catch (cause) {
      setSaveError(cause instanceof Error ? cause.message : String(cause));
      return;
    }

    const title = overlayTitleInput.trim() || parsedId;
    const overlay = store.buildOverlayPatchDef({
      id: parsedId,
      title,
      priority: 100,
    });
    if (overlay === undefined) {
      return;
    }

    setSaving(true);
    try {
      const res = await rpc.call('overlays/save', { overlay });
      if (res.ok) {
        setSavedTitle(res.value.overlay.title);
        onSavedOverlay?.();
      } else {
        setSaveError(res.error.message);
      }
    } finally {
      setSaving(false);
    }
  };

  if (worlds.length === 0) {
    return (
      <div className="rounded-xl border border-border-subtle bg-surface-panel p-6 text-center text-sm text-fg-muted">
        {formatFluentMessage(l10n, 'lanes-board-no-world')}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border border-border-subtle bg-surface-panel p-3.5">
        <div className="min-w-48 space-y-1">
          <span className="block text-xs font-medium text-fg-secondary">
            {formatFluentMessage(l10n, 'lanes-board-select-world')}
          </span>
          <Select
            value={selectedWorldId}
            onValueChange={(nextId) => {
              setSelectedWorldId(nextId);
              const target = worlds.find((w) => w.id === nextId);
              if (target !== undefined) {
                store.loadWorld(target, characters, ledger);
              }
            }}
          >
            <SelectTrigger aria-label={formatFluentMessage(l10n, 'lanes-board-select-world')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {worlds.map((world) => (
                <SelectItem key={world.id} value={world.id}>
                  {world.title}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
          <Input
            value={overlayIdInput}
            onChange={(event) => setOverlayIdInput(event.target.value)}
            placeholder={formatFluentAttribute(l10n, 'lanes-board-overlay-id-input', 'placeholder')}
            aria-label={formatFluentAttribute(l10n, 'lanes-board-overlay-id-input', 'aria-label')}
            className="w-44"
          />
          <Input
            value={overlayTitleInput}
            onChange={(event) => setOverlayTitleInput(event.target.value)}
            placeholder={formatFluentAttribute(
              l10n,
              'lanes-board-overlay-title-input',
              'placeholder',
            )}
            aria-label={formatFluentAttribute(
              l10n,
              'lanes-board-overlay-title-input',
              'aria-label',
            )}
            className="w-48"
          />
          <Button
            variant="default"
            size="sm"
            disabled={saving || state.worldId === undefined}
            onClick={() => {
              void handleSaveOverlay();
            }}
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-board-save-overlay')}</span>
          </Button>
        </div>
      </div>

      {state.gateRejection !== undefined && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-status-warning/50 bg-status-warning/10 px-4 py-3 text-xs text-status-warning"
        >
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {state.gateRejection.kind === 'has-when-predicate'
                ? formatFluentMessage(l10n, 'lanes-gate-when-blocked', {
                    blockId: state.gateRejection.blockId,
                    when: state.gateRejection.when,
                  })
                : formatFluentMessage(l10n, 'lanes-gate-macro-blocked', {
                    blockId: state.gateRejection.blockId,
                    macro: state.gateRejection.matchedMacro,
                  })}
            </span>
          </div>
          <Button variant="ghost" size="sm" onClick={() => store.clearGateRejection()}>
            {formatFluentMessage(l10n, 'common-action-close')}
          </Button>
        </div>
      )}

      {savedTitle !== null && (
        <Badge variant="success">
          {formatFluentMessage(l10n, 'lanes-board-saved-overlay', { title: savedTitle })}
        </Badge>
      )}
      {saveError !== null && (
        <Badge variant="danger">
          {formatFluentMessage(l10n, 'lanes-board-save-error', { message: saveError })}
        </Badge>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <LaneColumn
          laneKey="tier0"
          title={formatFluentMessage(l10n, 'lanes-tier0-heading')}
          description={formatFluentMessage(l10n, 'lanes-tier0-hint')}
          icon={<Anchor className="h-4 w-4 text-lane-pinned" aria-hidden="true" />}
          accentClassName="border-t-lane-pinned"
          onDropBlock={({ blockKind, blockId }) => {
            if (blockKind === 'lore' || blockKind === 'rule') {
              store.moveBlockToTier0(blockKind, blockId);
            }
          }}
        >
          {state.tier0Blocks.map((block, idx) => (
            <LaneBlockCard
              key={block.id}
              kind="tier0"
              id={block.id}
              title={block.title ?? block.id}
              content={block.content}
              canMoveUp={idx > 0}
              canMoveDown={idx < state.tier0Blocks.length - 1}
              onMoveUp={() => store.reorderTier0Block(block.id, idx - 1)}
              onMoveDown={() => store.reorderTier0Block(block.id, idx + 1)}
              onDemoteToTier2={() => store.moveTier0BlockToTier2(block.id, 'lore')}
              onSaveContent={(nextContent) =>
                store.updateTier0Block(block.id, {
                  ...(block.title !== undefined ? { title: block.title } : {}),
                  content: nextContent,
                })
              }
              onDelete={() => store.removeTier0Block(block.id)}
            />
          ))}

          {addingTier0 ? (
            <div className="space-y-2 rounded-lg border border-border-strong bg-surface-canvas p-3">
              <Input
                value={newTier0Id}
                onChange={(event) => setNewTier0Id(event.target.value)}
                placeholder={formatFluentAttribute(l10n, 'lanes-tier0-block-id', 'placeholder')}
                aria-label={formatFluentAttribute(l10n, 'lanes-tier0-block-id', 'aria-label')}
              />
              <Textarea
                value={newTier0Content}
                onChange={(event) => setNewTier0Content(event.target.value)}
                placeholder={formatFluentAttribute(
                  l10n,
                  'lanes-tier0-block-content',
                  'placeholder',
                )}
                aria-label={formatFluentAttribute(l10n, 'lanes-tier0-block-content', 'aria-label')}
                rows={3}
              />
              <div className="flex justify-end gap-1.5">
                <Button variant="ghost" size="sm" onClick={() => setAddingTier0(false)}>
                  {formatFluentMessage(l10n, 'common-action-cancel')}
                </Button>
                <Button
                  variant="default"
                  size="sm"
                  disabled={newTier0Id.trim().length === 0 || newTier0Content.trim().length === 0}
                  onClick={() => {
                    const ok = store.addTier0Block({
                      id: newTier0Id.trim(),
                      title: newTier0Id.trim(),
                      content: newTier0Content,
                    });
                    if (ok) {
                      setNewTier0Id('');
                      setNewTier0Content('');
                      setAddingTier0(false);
                    }
                  }}
                >
                  {formatFluentMessage(l10n, 'common-action-save')}
                </Button>
              </div>
            </div>
          ) : (
            <Button variant="secondary" size="sm" onClick={() => setAddingTier0(true)}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-tier0-add-block')}</span>
            </Button>
          )}

          {state.characters.length > 0 && (
            <div className="mt-2 space-y-1.5 border-t border-border-subtle pt-2.5">
              <div className="text-xs font-medium text-fg-secondary">
                {formatFluentMessage(l10n, 'lanes-tier0-characters-heading', {
                  count: state.characters.length,
                })}
              </div>
              {state.characters.map((char) => (
                <div
                  key={char.id}
                  className="rounded-md border border-border-subtle bg-surface-canvas px-2.5 py-2 text-xs"
                >
                  <div className="font-semibold text-fg-primary">{char.name}</div>
                  <p className="line-clamp-2 text-fg-muted">{char.persona.coreIdentity}</p>
                </div>
              ))}
            </div>
          )}
        </LaneColumn>

        <LaneColumn
          laneKey="tier1"
          title={formatFluentMessage(l10n, 'lanes-tier1-heading')}
          description={formatFluentMessage(l10n, 'lanes-tier1-hint')}
          icon={<History className="h-4 w-4 text-lane-ledger" aria-hidden="true" />}
          accentClassName="border-t-lane-ledger"
        >
          <Badge variant="muted">
            {formatFluentMessage(l10n, 'lanes-tier1-turns', { count: state.ledger.turnCount })}
          </Badge>
          {state.ledger.checkpointSummaries.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border-strong bg-surface-canvas/60 p-4 text-center text-xs text-fg-muted">
              {formatFluentMessage(l10n, 'lanes-tier1-checkpoints-empty')}
            </p>
          ) : (
            state.ledger.checkpointSummaries.map((summary, idx) => (
              <div
                key={`cp-${idx}`}
                className="rounded-lg border border-border-subtle bg-surface-canvas p-3 text-xs text-fg-secondary"
              >
                {summary}
              </div>
            ))
          )}
        </LaneColumn>

        <LaneColumn
          laneKey="tier2"
          title={formatFluentMessage(l10n, 'lanes-tier2-heading')}
          description={formatFluentMessage(l10n, 'lanes-tier2-hint')}
          icon={<Sparkles className="h-4 w-4 text-lane-ephemeral" aria-hidden="true" />}
          accentClassName="border-t-lane-ephemeral"
          onDropBlock={({ blockKind, blockId }) => {
            if (blockKind === 'tier0') {
              store.moveTier0BlockToTier2(blockId, 'lore');
            }
          }}
        >
          <div className="text-xs font-semibold text-fg-secondary">
            {formatFluentMessage(l10n, 'lanes-tier2-lore-section', {
              count: state.loreEntries.length,
            })}
          </div>
          {state.loreEntries.map((entry) => (
            <LaneBlockCard
              key={entry.id}
              kind="lore"
              id={entry.id}
              title={entry.id}
              content={entry.content}
              badges={
                <>
                  {entry.trigger.keywords !== undefined && entry.trigger.keywords.length > 0 && (
                    <Badge variant="muted">
                      {formatFluentMessage(l10n, 'lanes-tier2-keywords-badge', {
                        keywords: entry.trigger.keywords.join(', '),
                      })}
                    </Badge>
                  )}
                  {entry.trigger.when !== undefined && (
                    <Badge variant="warning">
                      {formatFluentMessage(l10n, 'lanes-tier2-when-badge', {
                        when: entry.trigger.when,
                      })}
                    </Badge>
                  )}
                  {entry.lifecycle?.stickyTurns !== undefined && (
                    <Badge variant="accent">
                      {formatFluentMessage(l10n, 'lanes-tier2-sticky-badge', {
                        sticky: entry.lifecycle.stickyTurns,
                      })}
                    </Badge>
                  )}
                  {entry.lifecycle?.cooldownTurns !== undefined && (
                    <Badge variant="muted">
                      {formatFluentMessage(l10n, 'lanes-tier2-cooldown-badge', {
                        cooldown: entry.lifecycle.cooldownTurns,
                      })}
                    </Badge>
                  )}
                </>
              }
              onPromoteToTier0={() => {
                store.moveBlockToTier0('lore', entry.id);
              }}
              onSaveContent={(nextContent) => {
                store.updateLoreEntry(entry.id, { content: nextContent });
                return true;
              }}
              onDelete={() => store.removeLoreEntry(entry.id)}
            />
          ))}

          <Separator className="my-1" />

          <div className="text-xs font-semibold text-fg-secondary">
            {formatFluentMessage(l10n, 'lanes-tier2-rules-section', {
              count: state.ruleBlocks.length,
            })}
          </div>
          {state.ruleBlocks.map((rule) => (
            <LaneBlockCard
              key={rule.id}
              kind="rule"
              id={rule.id}
              title={rule.id}
              content={rule.content}
              badges={
                <Badge variant="warning">
                  {formatFluentMessage(l10n, 'lanes-tier2-when-badge', { when: rule.when })}
                </Badge>
              }
              onPromoteToTier0={() => {
                store.moveBlockToTier0('rule', rule.id);
              }}
              onSaveContent={(nextContent) => {
                store.updateRuleBlock(rule.id, { when: rule.when, content: nextContent });
                return true;
              }}
              onDelete={() => store.removeRuleBlock(rule.id)}
            />
          ))}
        </LaneColumn>
      </div>
    </div>
  );
}
