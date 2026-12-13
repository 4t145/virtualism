import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine';
import {
  draggable,
  dropTargetForElements,
} from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { useLocalization } from '@fluent/react';
import {
  DEFAULT_LAYER_SECTION_SLOT,
  formatSectionMention,
  inferSectionSlotFromLegacyOrder,
  type LayerId,
  type LayerSectionPatch,
  normalizeSectionAnchors,
  type PromptLayerDef,
  type ResolvedLayerSection,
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
import { resolveLayerDisplayTitle, type SectionDiffEntry } from '../../model/tree-diff.ts';
import { AiReferenceButton } from '../ai-reference-button.tsx';
import { ExpandablePromptBody } from '../expandable-prompt-body.tsx';
import { SectionPositionBadges } from '../section-position-badges.tsx';
import { SectionInlineDiff } from '../text-diff-block.tsx';
import {
  type SectionAnchorOption,
  SectionEditDialog,
  type SectionEditInitialValue,
} from './section-edit-dialog.tsx';

const DRAFT_SECTION_DRAG_KIND = 'virtualism-draft-section' as const;

interface DraftSectionDragData {
  readonly kind: typeof DRAFT_SECTION_DRAG_KIND;
  readonly sectionId: string;
}

function isDraftSectionDragData(
  data: Readonly<Record<string | symbol, unknown>>,
): data is Readonly<Record<string | symbol, unknown>> & DraftSectionDragData {
  return data['kind'] === DRAFT_SECTION_DRAG_KIND && typeof data['sectionId'] === 'string';
}

function readDropEdge(data: Readonly<Record<string | symbol, unknown>>): ListDropEdge | null {
  const edge = data['edge'];
  return edge === 'top' || edge === 'bottom' ? edge : null;
}

interface DraftSectionRowProps {
  readonly layerId: LayerId;
  readonly secId: string;
  readonly patch: LayerSectionPatch | null;
  readonly allIds: readonly string[];
  readonly index: number;
  readonly secDiff?: SectionDiffEntry;
  readonly layerTitles?: ReadonlyMap<LayerId, string>;
  readonly onEdit: (secId: string, patch: LayerSectionPatch) => void;
  readonly onRemoveKey: (secId: string) => void;
  readonly onMoveSection?: (sectionId: string, direction: 'up' | 'down') => void;
  readonly onReorderSection?: (sourceId: string, targetIndex: number) => void;
  readonly onReferenceInAiChat?: (mention: string) => void;
}

function DraftSectionRow({
  layerId,
  secId,
  patch,
  allIds,
  index,
  secDiff,
  layerTitles,
  onEdit,
  onRemoveKey,
  onMoveSection,
  onReorderSection,
  onReferenceInAiChat,
}: DraftSectionRowProps) {
  const { l10n } = useLocalization();
  const rowRef = useRef<HTMLLIElement | null>(null);
  const dragHandleRef = useRef<HTMLButtonElement | null>(null);
  const allIdsRef = useRef<readonly string[]>(allIds);
  const onReorderRef = useRef(onReorderSection);
  allIdsRef.current = allIds;
  onReorderRef.current = onReorderSection;

  const [isDragging, setIsDragging] = useState(false);
  const [dropEdge, setDropEdge] = useState<ListDropEdge | null>(null);

  const canDragReorder = allIds.length > 1 && onReorderSection !== undefined;
  const canMoveControls = allIds.length > 1 && onMoveSection !== undefined;
  const canMoveUp = canMoveControls && index > 0;
  const canMoveDown = canMoveControls && index < allIds.length - 1;
  const displayTitle = patch?.title ?? secId;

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
          kind: DRAFT_SECTION_DRAG_KIND,
          sectionId: secId,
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
          isDraftSectionDragData(source.data) && source.data.sectionId !== secId,
        getData: ({ input, element: targetEl }) => {
          const rect = targetEl.getBoundingClientRect();
          const edge: ListDropEdge = input.clientY < rect.top + rect.height / 2 ? 'top' : 'bottom';
          return {
            kind: DRAFT_SECTION_DRAG_KIND,
            sectionId: secId,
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
          if (!isDraftSectionDragData(source.data)) {
            return;
          }
          const edge = readDropEdge(self.data) ?? 'bottom';
          const targetIdx = computeListDropTargetIndex(
            allIdsRef.current,
            source.data.sectionId,
            secId,
            edge,
          );
          if (targetIdx !== null) {
            onReorderRef.current?.(source.data.sectionId, targetIdx);
          }
        },
      }),
    );
  }, [canDragReorder, secId]);

  const dragHandleButton = canDragReorder ? (
    <button
      ref={dragHandleRef}
      type="button"
      data-section-drag-handle={secId}
      aria-label={formatFluentAttribute(l10n, 'lanes-section-drag-handle', 'aria-label', {
        title: displayTitle,
      })}
      title={formatFluentAttribute(l10n, 'lanes-section-drag-handle', 'title', {
        title: displayTitle,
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
        data-move-section-up={secId}
        aria-label={formatFluentAttribute(l10n, 'lanes-card-move-up', 'aria-label')}
        title={formatFluentAttribute(l10n, 'lanes-card-move-up', 'title')}
        onClick={() => onMoveSection(secId, 'up')}
      >
        <ArrowUp className="h-3 w-3" aria-hidden="true" />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="h-6 w-6"
        disabled={!canMoveDown}
        data-move-section-down={secId}
        aria-label={formatFluentAttribute(l10n, 'lanes-card-move-down', 'aria-label')}
        title={formatFluentAttribute(l10n, 'lanes-card-move-down', 'title')}
        onClick={() => onMoveSection(secId, 'down')}
      >
        <ArrowDown className="h-3 w-3" aria-hidden="true" />
      </Button>
    </>
  ) : null;

  if (patch === null) {
    return (
      <li
        ref={rowRef}
        data-draft-section={secId}
        data-draft-section-op="cutout"
        data-section-drop-edge={dropEdge ?? undefined}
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
            <span className="truncate font-mono text-fg-primary line-through">{secId}</span>
            <span className="text-[11px] text-status-danger">
              {formatFluentMessage(l10n, 'lanes-editor-cutout-section-badge')}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            {moveButtons}
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2"
              onClick={() => onRemoveKey(secId)}
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-action-restore')}</span>
            </Button>
          </div>
        </div>
        {secDiff?.previous?.content !== undefined && (
          <ExpandablePromptBody
            content={secDiff.previous.content}
            tone="deleted"
            allowMarkdownToggle={false}
          />
        )}
      </li>
    );
  }

  const mode = patch.mode ?? 'replace';
  return (
    <li
      ref={rowRef}
      data-draft-section={secId}
      data-draft-section-op={mode === 'replace' ? 'opaque' : 'blend'}
      data-section-drop-edge={dropEdge ?? undefined}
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
            <span className="truncate font-mono font-semibold text-fg-primary">{displayTitle}</span>
            <SectionPositionBadges
              {...(patch.slot !== undefined ? { slot: patch.slot } : {})}
              {...(patch.order !== undefined ? { legacyOrder: patch.order } : {})}
              {...(patch.before !== undefined ? { before: patch.before } : {})}
              {...(patch.after !== undefined ? { after: patch.after } : {})}
            />
            <Badge variant={mode === 'replace' ? 'accent' : 'warning'} className="text-[10px]">
              {formatFluentMessage(
                l10n,
                mode === 'append'
                  ? 'lanes-prov-action-append'
                  : mode === 'prepend'
                    ? 'lanes-prov-action-prepend'
                    : 'lanes-prov-action-replace',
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
              mention={formatSectionMention(secId, layerId)}
              onReference={onReferenceInAiChat}
            />
          )}
          {moveButtons}
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            aria-label={formatFluentMessage(l10n, 'common-action-edit')}
            onClick={() => onEdit(secId, patch)}
          >
            <Pencil className="h-3 w-3" aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            aria-label={formatFluentMessage(l10n, 'common-action-remove')}
            onClick={() => onRemoveKey(secId)}
          >
            <Trash2 className="h-3 w-3 text-status-danger" aria-hidden="true" />
          </Button>
        </div>
      </div>
      {patch.title !== undefined && patch.title !== secId && (
        <div className="font-mono text-[11px] text-fg-muted">{secId}</div>
      )}
      {secDiff !== undefined && secDiff.status === 'modified' && (
        <SectionInlineDiff diff={secDiff} {...(layerTitles !== undefined ? { layerTitles } : {})} />
      )}
      <ExpandablePromptBody content={patch.content} />
    </li>
  );
}

export interface SectionsEditorProps {
  readonly draft: PromptLayerDef;
  readonly inheritedSections: readonly ResolvedLayerSection[];
  readonly sectionDiffs?: Readonly<Record<string, SectionDiffEntry>>;
  readonly layerTitles?: ReadonlyMap<LayerId, string>;
  readonly allowActorScoping?: boolean;
  readonly onUpsertSection: (sectionId: string, patch: Readonly<LayerSectionPatch>) => boolean;
  readonly onMaskSection: (sectionId: string) => void;
  readonly onRemoveSectionKey: (sectionId: string) => void;
  readonly onMoveSection?: (sectionId: string, direction: 'up' | 'down') => void;
  readonly onReorderSection?: (sourceId: string, targetIndex: number) => void;
  readonly onReferenceInAiChat?: (mention: string) => void;
}

export function SectionsEditor({
  draft,
  inheritedSections,
  sectionDiffs,
  layerTitles,
  allowActorScoping = false,
  onUpsertSection,
  onMaskSection,
  onRemoveSectionKey,
  onMoveSection,
  onReorderSection,
  onReferenceInAiChat,
}: SectionsEditorProps) {
  const { l10n } = useLocalization();
  const [dialogInitial, setDialogInitial] = useState<SectionEditInitialValue | null>(null);
  const [maskTargetId, setMaskTargetId] = useState('');

  const sectionEntries = Object.entries(draft.sections ?? {});
  const sectionIds = useMemo(() => sectionEntries.map(([secId]) => secId), [sectionEntries]);

  const inheritedById = useMemo(() => {
    const map = new Map<string, ResolvedLayerSection>();
    for (const sec of inheritedSections) {
      map.set(sec.id, sec);
    }
    return map;
  }, [inheritedSections]);

  const availableSections = useMemo<readonly SectionAnchorOption[]>(() => {
    const map = new Map<string, SectionAnchorOption>();
    for (const sec of inheritedSections) {
      map.set(sec.id, {
        id: sec.id,
        ...(sec.title !== undefined ? { title: sec.title } : {}),
      });
    }
    for (const [secId, patch] of sectionEntries) {
      if (patch === null) {
        map.delete(secId);
        continue;
      }
      const existingTitle = map.get(secId)?.title;
      const title = patch.title ?? existingTitle;
      map.set(secId, {
        id: secId,
        ...(title !== undefined ? { title } : {}),
      });
    }
    return [...map.values()];
  }, [inheritedSections, sectionEntries]);

  const maskableInherited = inheritedSections.filter(
    (sec) => !(draft.sections !== undefined && Object.hasOwn(draft.sections, sec.id)),
  );

  const openNewDialog = (): void => {
    setDialogInitial({
      id: '',
      isNew: true,
      title: '',
      slot: DEFAULT_LAYER_SECTION_SLOT,
      before: [],
      after: [],
      mode: 'replace',
      actor: '',
      content: '',
    });
  };

  const openEditDialog = (secId: string, patch: LayerSectionPatch): void => {
    const inherited = inheritedById.get(secId);
    const diff = sectionDiffs?.[secId];
    const baseContent = diff?.previous?.content ?? inherited?.content;
    const baseLabel =
      diff?.previousLayerId !== undefined
        ? resolveLayerDisplayTitle(diff.previousLayerId, layerTitles, diff.previousLayerTitle)
        : undefined;
    const resolvedSlot =
      patch.slot ??
      (patch.order !== undefined
        ? inferSectionSlotFromLegacyOrder(patch.order)
        : (inherited?.slot ?? DEFAULT_LAYER_SECTION_SLOT));
    const resolvedBefore =
      patch.before === null
        ? []
        : patch.before !== undefined
          ? [...(normalizeSectionAnchors(patch.before, secId) ?? [])]
          : [...(inherited?.before ?? [])];
    const resolvedAfter =
      patch.after === null
        ? []
        : patch.after !== undefined
          ? [...(normalizeSectionAnchors(patch.after, secId) ?? [])]
          : [...(inherited?.after ?? [])];

    setDialogInitial({
      id: secId,
      isNew: false,
      title: patch.title ?? '',
      slot: resolvedSlot,
      before: resolvedBefore,
      after: resolvedAfter,
      inheritedHasBefore: (inherited?.before?.length ?? 0) > 0,
      inheritedHasAfter: (inherited?.after?.length ?? 0) > 0,
      mode: patch.mode ?? 'replace',
      actor: patch.actor ?? '',
      content: patch.content,
      ...(baseContent !== undefined ? { baseContent } : {}),
      ...(baseLabel !== undefined ? { baseLabel } : {}),
    });
  };

  return (
    <div data-editor-panel="sections" className="space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-fg-secondary">
          {formatFluentMessage(l10n, 'lanes-editor-sections-hint')}
        </p>
        <Button variant="secondary" size="sm" onClick={openNewDialog}>
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'lanes-tier0-add-block')}</span>
        </Button>
      </div>

      <SectionEditDialog
        open={dialogInitial !== null}
        scope="layer"
        initial={dialogInitial}
        availableSections={availableSections}
        allowActorScoping={allowActorScoping}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setDialogInitial(null);
          }
        }}
        onSubmit={onUpsertSection}
      />

      {sectionEntries.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border-strong bg-surface-canvas/50 p-4 text-center text-fg-muted">
          {formatFluentMessage(l10n, 'lanes-editor-sections-empty')}
        </p>
      ) : (
        <ul className="space-y-2">
          {sectionEntries.map(([secId, patch], index) => {
            const secDiff = sectionDiffs?.[secId];
            return (
              <DraftSectionRow
                key={secId}
                layerId={draft.id}
                secId={secId}
                patch={patch}
                allIds={sectionIds}
                index={index}
                {...(secDiff !== undefined ? { secDiff } : {})}
                {...(layerTitles !== undefined ? { layerTitles } : {})}
                onEdit={openEditDialog}
                onRemoveKey={onRemoveSectionKey}
                {...(onMoveSection !== undefined ? { onMoveSection } : {})}
                {...(onReorderSection !== undefined ? { onReorderSection } : {})}
                {...(onReferenceInAiChat !== undefined ? { onReferenceInAiChat } : {})}
              />
            );
          })}
        </ul>
      )}

      {/* Inherited Section Cutout Mask (`null` removal) */}
      <div className="space-y-2 rounded-lg border border-border-subtle bg-surface-canvas/60 p-3">
        <div className="flex items-center gap-1.5 font-medium text-fg-secondary">
          <Ban className="h-3.5 w-3.5 text-status-danger" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'lanes-editor-mask-section-heading')}</span>
        </div>

        {maskableInherited.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {maskableInherited.map((sec) => (
              <Button
                key={sec.id}
                variant="outline"
                size="sm"
                className="h-7 px-2 font-mono text-[11px]"
                onClick={() => onMaskSection(sec.id)}
              >
                <span>✕</span>
                <span>{sec.id}</span>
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
              'lanes-editor-mask-section-input',
              'placeholder',
            )}
            aria-label={formatFluentAttribute(
              l10n,
              'lanes-editor-mask-section-input',
              'aria-label',
            )}
            className="h-8 font-mono text-xs"
          />
          <Button
            variant="outline"
            size="sm"
            disabled={maskTargetId.trim().length === 0}
            onClick={() => {
              onMaskSection(maskTargetId.trim());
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
