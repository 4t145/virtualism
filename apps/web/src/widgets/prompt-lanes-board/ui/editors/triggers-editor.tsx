import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine';
import {
  draggable,
  dropTargetForElements,
} from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { useLocalization } from '@fluent/react';
import {
  formatTriggerMention,
  type LayerId,
  type LayerTriggerPatch,
  type PromptLayerDef,
  type ResolvedLayerTrigger,
} from '@virtualism/shared';
import {
  ArrowDown,
  ArrowUp,
  Ban,
  GripVertical,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../../shared/i18n.ts';
import { Badge, Button, cn, Input } from '../../../../shared/ui.ts';
import { computeListDropTargetIndex, type ListDropEdge } from '../../model/layer-algebra-store.ts';
import { resolveLayerDisplayTitle, type TriggerDiffEntry } from '../../model/tree-diff.ts';
import { AiReferenceButton } from '../ai-reference-button.tsx';
import { ExpandablePromptBody } from '../expandable-prompt-body.tsx';
import { TriggerInlineDiff } from '../text-diff-block.tsx';
import { TriggerEditDialog, type TriggerEditInitialValue } from './trigger-edit-dialog.tsx';

const DRAFT_TRIGGER_DRAG_KIND = 'virtualism-draft-trigger' as const;

interface DraftTriggerDragData {
  readonly kind: typeof DRAFT_TRIGGER_DRAG_KIND;
  readonly triggerId: string;
}

function isDraftTriggerDragData(
  data: Readonly<Record<string | symbol, unknown>>,
): data is Readonly<Record<string | symbol, unknown>> & DraftTriggerDragData {
  return data['kind'] === DRAFT_TRIGGER_DRAG_KIND && typeof data['triggerId'] === 'string';
}

function readDropEdge(data: Readonly<Record<string | symbol, unknown>>): ListDropEdge | null {
  const edge = data['edge'];
  return edge === 'top' || edge === 'bottom' ? edge : null;
}

interface DraftTriggerRowProps {
  readonly layerId: LayerId;
  readonly trigId: string;
  readonly patch: LayerTriggerPatch | null;
  readonly allIds: readonly string[];
  readonly index: number;
  readonly trigDiff?: TriggerDiffEntry;
  readonly layerTitles?: ReadonlyMap<LayerId, string>;
  readonly onEdit: (trigId: string, patch: LayerTriggerPatch) => void;
  readonly onRemoveKey: (trigId: string) => void;
  readonly onMoveTrigger?: (triggerId: string, direction: 'up' | 'down') => void;
  readonly onReorderTrigger?: (sourceId: string, targetIndex: number) => void;
  readonly onReferenceInAiChat?: (mention: string) => void;
}

function DraftTriggerRow({
  layerId,
  trigId,
  patch,
  allIds,
  index,
  trigDiff,
  layerTitles,
  onEdit,
  onRemoveKey,
  onMoveTrigger,
  onReorderTrigger,
  onReferenceInAiChat,
}: DraftTriggerRowProps) {
  const { l10n } = useLocalization();
  const rowRef = useRef<HTMLLIElement | null>(null);
  const dragHandleRef = useRef<HTMLButtonElement | null>(null);
  const allIdsRef = useRef<readonly string[]>(allIds);
  const onReorderRef = useRef(onReorderTrigger);
  allIdsRef.current = allIds;
  onReorderRef.current = onReorderTrigger;

  const [isDragging, setIsDragging] = useState(false);
  const [dropEdge, setDropEdge] = useState<ListDropEdge | null>(null);

  const canDragReorder = allIds.length > 1 && onReorderTrigger !== undefined;
  const canMoveControls = allIds.length > 1 && onMoveTrigger !== undefined;
  const canMoveUp = canMoveControls && index > 0;
  const canMoveDown = canMoveControls && index < allIds.length - 1;

  useEffect(() => {
    if (!canDragReorder) {
      setIsDragging(false);
      setDropEdge(null);
      return undefined;
    }
    const element = rowRef.current;
    if (element === null) {
      return undefined;
    }
    const dragHandle = dragHandleRef.current ?? undefined;

    return combine(
      draggable({
        element,
        ...(dragHandle !== undefined ? { dragHandle } : {}),
        getInitialData: () => ({
          kind: DRAFT_TRIGGER_DRAG_KIND,
          triggerId: trigId,
        }),
        onDragStart: () => {
          setIsDragging(true);
        },
        onDrop: () => {
          setIsDragging(false);
        },
      }),
      dropTargetForElements({
        element,
        canDrop: ({ source }) =>
          isDraftTriggerDragData(source.data) && source.data.triggerId !== trigId,
        getData: ({ input, element: targetEl }) => {
          const rect = targetEl.getBoundingClientRect();
          const edge: ListDropEdge = input.clientY < rect.top + rect.height / 2 ? 'top' : 'bottom';
          return {
            kind: DRAFT_TRIGGER_DRAG_KIND,
            triggerId: trigId,
            edge,
          };
        },
        onDragEnter: ({ self }) => {
          setDropEdge(readDropEdge(self.data));
        },
        onDrag: ({ self }) => {
          setDropEdge(readDropEdge(self.data));
        },
        onDragLeave: () => {
          setDropEdge(null);
        },
        onDrop: ({ source, self }) => {
          setDropEdge(null);
          if (!isDraftTriggerDragData(source.data)) {
            return;
          }
          const edge = readDropEdge(self.data) ?? 'bottom';
          const targetIdx = computeListDropTargetIndex(
            allIdsRef.current,
            source.data.triggerId,
            trigId,
            edge,
          );
          if (targetIdx !== null) {
            onReorderRef.current?.(source.data.triggerId, targetIdx);
          }
        },
      }),
    );
  }, [canDragReorder, trigId]);

  const dragHandleButton = canDragReorder ? (
    <button
      ref={dragHandleRef}
      type="button"
      data-trigger-drag-handle={trigId}
      aria-label={formatFluentAttribute(l10n, 'lanes-trigger-drag-handle', 'aria-label', {
        title: trigId,
      })}
      title={formatFluentAttribute(l10n, 'lanes-trigger-drag-handle', 'title', {
        title: trigId,
      })}
      className="flex h-5 w-4 shrink-0 cursor-grab items-center justify-center rounded text-fg-muted transition-colors hover:bg-surface-elevated hover:text-fg-primary active:cursor-grabbing"
    >
      <GripVertical className="h-3.5 w-3.5" aria-hidden="true" />
    </button>
  ) : null;

  const moveButtons = canMoveControls ? (
    <>
      <Button
        variant="ghost"
        size="icon"
        className="h-6 w-6"
        disabled={!canMoveUp}
        data-move-trigger-up={trigId}
        aria-label={formatFluentAttribute(l10n, 'lanes-card-move-up', 'aria-label')}
        title={formatFluentAttribute(l10n, 'lanes-card-move-up', 'title')}
        onClick={() => onMoveTrigger(trigId, 'up')}
      >
        <ArrowUp className="h-3 w-3" aria-hidden="true" />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="h-6 w-6"
        disabled={!canMoveDown}
        data-move-trigger-down={trigId}
        aria-label={formatFluentAttribute(l10n, 'lanes-card-move-down', 'aria-label')}
        title={formatFluentAttribute(l10n, 'lanes-card-move-down', 'title')}
        onClick={() => onMoveTrigger(trigId, 'down')}
      >
        <ArrowDown className="h-3 w-3" aria-hidden="true" />
      </Button>
    </>
  ) : null;

  if (patch === null) {
    return (
      <li
        ref={rowRef}
        data-draft-trigger={trigId}
        data-draft-trigger-op="cutout"
        data-trigger-drop-edge={dropEdge ?? undefined}
        className={cn(
          'space-y-1.5 rounded-lg border border-status-danger/40 bg-status-danger/10 px-3 py-2 transition-colors',
          isDragging && 'opacity-50',
          dropEdge === 'top' && 'border-t-2 border-t-accent-primary',
          dropEdge === 'bottom' && 'border-b-2 border-b-accent-primary',
        )}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            {dragHandleButton}
            <Badge variant="danger" className="font-mono">
              ✕
            </Badge>
            <span className="truncate font-mono text-fg-primary line-through">{trigId}</span>
            <span className="text-[11px] text-status-danger">
              {formatFluentMessage(l10n, 'lanes-editor-cutout-trigger-badge')}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            {moveButtons}
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2"
              onClick={() => onRemoveKey(trigId)}
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-action-restore')}</span>
            </Button>
          </div>
        </div>
        {trigDiff?.previous?.content !== undefined && (
          <ExpandablePromptBody
            content={trigDiff.previous.content}
            tone="deleted"
            allowMarkdownToggle={false}
          />
        )}
      </li>
    );
  }

  const channel = patch.channel ?? 'lore';
  return (
    <li
      ref={rowRef}
      data-draft-trigger={trigId}
      data-trigger-drop-edge={dropEdge ?? undefined}
      className={cn(
        'space-y-1.5 rounded-lg border border-border-subtle bg-surface-canvas p-3 transition-colors',
        isDragging && 'opacity-50',
        dropEdge === 'top' && 'border-t-2 border-t-accent-primary',
        dropEdge === 'bottom' && 'border-b-2 border-b-accent-primary',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-1.5">
          {dragHandleButton}
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="truncate font-mono font-semibold text-fg-primary">{trigId}</span>
            <Badge variant={channel === 'rule' ? 'warning' : 'accent'}>
              {formatFluentMessage(
                l10n,
                channel === 'rule' ? 'lanes-trigger-channel-rule' : 'lanes-trigger-channel-lore',
              )}
            </Badge>
            {patch.actor !== undefined && (
              <Badge variant="muted" className="font-mono text-[10px]">
                {patch.actor}
              </Badge>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {onReferenceInAiChat !== undefined && (
            <AiReferenceButton
              mention={formatTriggerMention(trigId, layerId)}
              onReference={onReferenceInAiChat}
            />
          )}
          {moveButtons}
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            aria-label={formatFluentMessage(l10n, 'common-action-edit')}
            onClick={() => onEdit(trigId, patch)}
          >
            <Pencil className="h-3 w-3" aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            aria-label={formatFluentMessage(l10n, 'common-action-remove')}
            onClick={() => onRemoveKey(trigId)}
          >
            <Trash2 className="h-3 w-3 text-status-danger" aria-hidden="true" />
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-1">
        {patch.guard !== undefined && patch.guard !== null && (
          <Badge variant="warning" className="font-mono text-[11px]">
            {formatFluentMessage(l10n, 'lanes-tier2-when-badge', { when: patch.guard })}
          </Badge>
        )}
        {patch.anchors !== undefined && patch.anchors.length > 0 && (
          <Badge variant="muted">
            {formatFluentMessage(l10n, 'lanes-tier2-keywords-badge', {
              keywords: patch.anchors.join(', '),
            })}
          </Badge>
        )}
        {patch.lifecycle?.stickyTurns !== undefined && (
          <Badge variant="accent">
            {formatFluentMessage(l10n, 'lanes-tier2-sticky-badge', {
              sticky: patch.lifecycle.stickyTurns,
            })}
          </Badge>
        )}
        {patch.lifecycle?.cooldownTurns !== undefined && (
          <Badge variant="muted">
            {formatFluentMessage(l10n, 'lanes-tier2-cooldown-badge', {
              cooldown: patch.lifecycle.cooldownTurns,
            })}
          </Badge>
        )}
      </div>

      {trigDiff !== undefined && trigDiff.status === 'modified' && (
        <TriggerInlineDiff
          diff={trigDiff}
          {...(layerTitles !== undefined ? { layerTitles } : {})}
        />
      )}

      {patch.cue !== undefined && patch.cue !== null && (
        <p className="rounded bg-surface-panel/70 px-2 py-1 text-[11px] italic text-fg-muted">
          {formatFluentMessage(l10n, 'lanes-trigger-cue-preview', { cue: patch.cue })}
        </p>
      )}

      {patch.content !== undefined && <ExpandablePromptBody content={patch.content} />}
    </li>
  );
}

export interface TriggersEditorProps {
  readonly draft: PromptLayerDef;
  readonly inheritedTriggers: readonly ResolvedLayerTrigger[];
  readonly triggerDiffs?: Readonly<Record<string, TriggerDiffEntry>>;
  readonly layerTitles?: ReadonlyMap<LayerId, string>;
  readonly allowActorScoping?: boolean;
  readonly onUpsertTrigger: (triggerId: string, patch: Readonly<LayerTriggerPatch>) => void;
  readonly onMaskTrigger: (triggerId: string) => void;
  readonly onRemoveTriggerKey: (triggerId: string) => void;
  readonly onMoveTrigger?: (triggerId: string, direction: 'up' | 'down') => void;
  readonly onReorderTrigger?: (sourceId: string, targetIndex: number) => void;
  readonly onReferenceInAiChat?: (mention: string) => void;
}

export function TriggersEditor({
  draft,
  inheritedTriggers,
  triggerDiffs,
  layerTitles,
  allowActorScoping = false,
  onUpsertTrigger,
  onMaskTrigger,
  onRemoveTriggerKey,
  onMoveTrigger,
  onReorderTrigger,
  onReferenceInAiChat,
}: TriggersEditorProps) {
  const { l10n } = useLocalization();
  const [dialogInitial, setDialogInitial] = useState<TriggerEditInitialValue | null>(null);
  const [maskTargetId, setMaskTargetId] = useState('');

  const triggerEntries = Object.entries(draft.triggers ?? {});
  const triggerIds = useMemo(() => triggerEntries.map(([trigId]) => trigId), [triggerEntries]);

  const inheritedById = useMemo(() => {
    const map = new Map<string, ResolvedLayerTrigger>();
    for (const trig of inheritedTriggers) {
      map.set(trig.id, trig);
    }
    return map;
  }, [inheritedTriggers]);

  const maskableInherited = inheritedTriggers.filter(
    (trig) => !(draft.triggers !== undefined && Object.hasOwn(draft.triggers, trig.id)),
  );

  const openNewDialog = (): void => {
    setDialogInitial({
      id: '',
      isNew: true,
      channel: 'lore',
      anchors: '',
      guard: '',
      cue: '',
      stickyTurns: '',
      cooldownTurns: '',
      actor: '',
      content: '',
    });
  };

  const openEditDialog = (trigId: string, patch: LayerTriggerPatch): void => {
    const inherited = inheritedById.get(trigId);
    const diff = triggerDiffs?.[trigId];
    const baseContent = diff?.previous?.content ?? inherited?.content;
    const baseLabel =
      diff?.previousLayerId !== undefined
        ? resolveLayerDisplayTitle(diff.previousLayerId, layerTitles, diff.previousLayerTitle)
        : undefined;

    setDialogInitial({
      id: trigId,
      isNew: false,
      channel: patch.channel ?? 'lore',
      anchors: (patch.anchors ?? []).join(', '),
      guard: patch.guard ?? '',
      cue: patch.cue ?? '',
      stickyTurns:
        patch.lifecycle?.stickyTurns !== undefined ? String(patch.lifecycle.stickyTurns) : '',
      cooldownTurns:
        patch.lifecycle?.cooldownTurns !== undefined ? String(patch.lifecycle.cooldownTurns) : '',
      actor: patch.actor ?? '',
      content: patch.content ?? '',
      ...(baseContent !== undefined ? { baseContent } : {}),
      ...(baseLabel !== undefined ? { baseLabel } : {}),
    });
  };

  return (
    <div data-editor-panel="triggers" className="space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-fg-secondary">
          {formatFluentMessage(l10n, 'lanes-editor-triggers-hint')}
        </p>
        <Button variant="secondary" size="sm" onClick={openNewDialog}>
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'lanes-triggers-add')}</span>
        </Button>
      </div>

      <TriggerEditDialog
        open={dialogInitial !== null}
        scope="layer"
        initial={dialogInitial}
        allowActorScoping={allowActorScoping}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setDialogInitial(null);
          }
        }}
        onSubmit={onUpsertTrigger}
      />

      {triggerEntries.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border-strong bg-surface-canvas/50 p-4 text-center text-fg-muted">
          {formatFluentMessage(l10n, 'lanes-editor-triggers-empty')}
        </p>
      ) : (
        <ul className="space-y-2">
          {triggerEntries.map(([trigId, patch], index) => {
            const trigDiff = triggerDiffs?.[trigId];
            return (
              <DraftTriggerRow
                key={trigId}
                layerId={draft.id}
                trigId={trigId}
                patch={patch}
                allIds={triggerIds}
                index={index}
                {...(trigDiff !== undefined ? { trigDiff } : {})}
                {...(layerTitles !== undefined ? { layerTitles } : {})}
                onEdit={openEditDialog}
                onRemoveKey={onRemoveTriggerKey}
                {...(onMoveTrigger !== undefined ? { onMoveTrigger } : {})}
                {...(onReorderTrigger !== undefined ? { onReorderTrigger } : {})}
                {...(onReferenceInAiChat !== undefined ? { onReferenceInAiChat } : {})}
              />
            );
          })}
        </ul>
      )}

      {/* Inherited Trigger Cutout Mask */}
      <div className="space-y-2 rounded-lg border border-border-subtle bg-surface-canvas/60 p-3">
        <div className="flex items-center gap-1.5 font-medium text-fg-secondary">
          <Ban className="h-3.5 w-3.5 text-status-danger" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'lanes-editor-mask-trigger-heading')}</span>
        </div>

        {maskableInherited.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {maskableInherited.map((trig) => (
              <Button
                key={trig.id}
                variant="outline"
                size="sm"
                className="h-7 px-2 font-mono text-[11px]"
                onClick={() => onMaskTrigger(trig.id)}
              >
                <span>✕</span>
                <span>{trig.id}</span>
              </Button>
            ))}
          </div>
        )}

        <div className="flex items-center gap-2">
          <Input
            value={maskTargetId}
            onChange={(event) => setMaskTargetId(event.target.value)}
            placeholder={formatFluentAttribute(
              l10n,
              'lanes-editor-mask-trigger-input',
              'placeholder',
            )}
            aria-label={formatFluentAttribute(
              l10n,
              'lanes-editor-mask-trigger-input',
              'aria-label',
            )}
            className="h-8 font-mono text-xs"
          />
          <Button
            variant="outline"
            size="sm"
            disabled={maskTargetId.trim().length === 0}
            onClick={() => {
              onMaskTrigger(maskTargetId.trim());
              setMaskTargetId('');
            }}
          >
            <span>{formatFluentMessage(l10n, 'lanes-editor-mask-btn')}</span>
          </Button>
        </div>
      </div>
    </div>
  );
}
