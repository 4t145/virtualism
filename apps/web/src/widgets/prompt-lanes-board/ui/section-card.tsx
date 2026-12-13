import { combine } from '@atlaskit/pragmatic-drag-and-drop/combine';
import {
  draggable,
  dropTargetForElements,
} from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { useLocalization } from '@fluent/react';
import {
  formatSectionMention,
  type LayerId,
  type LayerProvenanceEntry,
  type ResolvedLayerSection,
} from '@virtualism/shared';
import { ArrowDown, ArrowUp, GripVertical, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { Badge, Button, cn } from '../../../shared/ui.ts';
import { computeListDropTargetIndex, type ListDropEdge } from '../model/layer-algebra-store.ts';
import type { SectionDiffEntry } from '../model/tree-diff.ts';
import { AiReferenceButton } from './ai-reference-button.tsx';
import { ExpandablePromptBody } from './expandable-prompt-body.tsx';
import { ProvenanceBadge } from './provenance-badge.tsx';
import { SectionPositionBadges } from './section-position-badges.tsx';
import { SectionInlineDiff } from './text-diff-block.tsx';

const MERGED_SECTION_DRAG_KIND = 'virtualism-merged-section' as const;

interface MergedSectionDragData {
  readonly kind: typeof MERGED_SECTION_DRAG_KIND;
  readonly sectionId: string;
}

function isMergedSectionDragData(
  data: Readonly<Record<string | symbol, unknown>>,
): data is Readonly<Record<string | symbol, unknown>> & MergedSectionDragData {
  return data['kind'] === MERGED_SECTION_DRAG_KIND && typeof data['sectionId'] === 'string';
}

function readDropEdge(data: Readonly<Record<string | symbol, unknown>>): ListDropEdge | null {
  const edge = data['edge'];
  return edge === 'top' || edge === 'bottom' ? edge : null;
}

export interface SectionCardReorderConfig {
  readonly allIds: readonly string[];
  readonly index: number;
  readonly onMove: (sectionId: string, direction: 'up' | 'down') => void;
  readonly onReorder: (sourceId: string, targetIndex: number) => void;
}

export interface SectionCardProps {
  readonly section: ResolvedLayerSection;
  readonly layerId?: LayerId;
  readonly provenance?: LayerProvenanceEntry;
  readonly sectionDiff?: SectionDiffEntry;
  readonly layerTitles?: ReadonlyMap<LayerId, string>;
  readonly canRevertSelf?: boolean;
  readonly reorder?: SectionCardReorderConfig;
  readonly onEdit: (section: ResolvedLayerSection) => void;
  readonly onSuppress: (sectionId: string) => void;
  readonly onRevertSelf?: (sectionId: string) => void;
  readonly onReferenceInAiChat?: (mention: string) => void;
}

export function SectionCard({
  section,
  layerId,
  provenance,
  sectionDiff,
  layerTitles,
  canRevertSelf = false,
  reorder,
  onEdit,
  onSuppress,
  onRevertSelf,
  onReferenceInAiChat,
}: SectionCardProps) {
  const { l10n } = useLocalization();
  const cardRef = useRef<HTMLDivElement | null>(null);
  const dragHandleRef = useRef<HTMLButtonElement | null>(null);
  const allIdsRef = useRef<readonly string[]>(reorder?.allIds ?? []);
  const onReorderRef = useRef(reorder?.onReorder);
  allIdsRef.current = reorder?.allIds ?? [];
  onReorderRef.current = reorder?.onReorder;

  const [isDragging, setIsDragging] = useState(false);
  const [dropEdge, setDropEdge] = useState<ListDropEdge | null>(null);

  const canReorder = reorder !== undefined && reorder.allIds.length > 1;
  const canMoveUp = canReorder && reorder.index > 0;
  const canMoveDown = canReorder && reorder.index < reorder.allIds.length - 1;
  const displayTitle = section.title ?? section.id;

  useEffect(() => {
    if (!canReorder) {
      setIsDragging(false);
      setDropEdge(null);
      return undefined;
    }
    const element = cardRef.current;
    if (element === null) {
      return undefined;
    }
    const dragHandle = dragHandleRef.current ?? undefined;

    return combine(
      draggable({
        element,
        ...(dragHandle !== undefined ? { dragHandle } : {}),
        getInitialData: () => ({
          kind: MERGED_SECTION_DRAG_KIND,
          sectionId: section.id,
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
          isMergedSectionDragData(source.data) && source.data.sectionId !== section.id,
        getData: ({ input, element: targetEl }) => {
          const rect = targetEl.getBoundingClientRect();
          const edge: ListDropEdge = input.clientY < rect.top + rect.height / 2 ? 'top' : 'bottom';
          return {
            kind: MERGED_SECTION_DRAG_KIND,
            sectionId: section.id,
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
          if (!isMergedSectionDragData(source.data)) {
            return;
          }
          const edge = readDropEdge(self.data) ?? 'bottom';
          const targetIdx = computeListDropTargetIndex(
            allIdsRef.current,
            source.data.sectionId,
            section.id,
            edge,
          );
          if (targetIdx !== null) {
            onReorderRef.current?.(source.data.sectionId, targetIdx);
          }
        },
      }),
    );
  }, [canReorder, section.id]);

  return (
    <div
      ref={cardRef}
      data-section-card={section.id}
      data-merged-section-drop-edge={dropEdge ?? undefined}
      className={cn(
        'flex flex-col gap-2 rounded-lg border border-border-subtle bg-surface-canvas p-3 text-xs shadow-xs transition-colors',
        isDragging && 'opacity-50',
        dropEdge === 'top' && 'border-t-2 border-t-accent-primary',
        dropEdge === 'bottom' && 'border-b-2 border-b-accent-primary',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-1.5">
          {canReorder && (
            <button
              ref={dragHandleRef}
              type="button"
              data-merged-section-drag-handle={section.id}
              aria-label={formatFluentAttribute(l10n, 'lanes-section-drag-handle', 'aria-label', {
                title: displayTitle,
              })}
              title={formatFluentAttribute(l10n, 'lanes-section-drag-handle', 'title', {
                title: displayTitle,
              })}
              className="mt-0.5 flex h-5 w-4 shrink-0 cursor-grab items-center justify-center rounded text-fg-muted transition-colors hover:bg-surface-elevated hover:text-fg-primary active:cursor-grabbing"
            >
              <GripVertical className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}

          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="truncate font-mono font-semibold text-fg-primary">
                {displayTitle}
              </span>
              <SectionPositionBadges
                slot={section.slot}
                {...(section.before !== undefined ? { before: section.before } : {})}
                {...(section.after !== undefined ? { after: section.after } : {})}
              />
              {section.actor !== undefined && (
                <Badge variant="accent" className="font-mono text-[10px]">
                  {section.actor}
                </Badge>
              )}
            </div>
            {section.title !== undefined && section.title !== section.id && (
              <div className="truncate font-mono text-[11px] text-fg-muted">{section.id}</div>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {onReferenceInAiChat !== undefined && (
            <AiReferenceButton
              mention={formatSectionMention(section.id, provenance?.winningLayerId ?? layerId)}
              onReference={onReferenceInAiChat}
            />
          )}
          {canReorder && (
            <>
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6"
                disabled={!canMoveUp}
                data-move-merged-section-up={section.id}
                aria-label={formatFluentAttribute(l10n, 'lanes-card-move-up', 'aria-label')}
                title={formatFluentAttribute(l10n, 'lanes-card-move-up', 'title')}
                onClick={() => reorder.onMove(section.id, 'up')}
              >
                <ArrowUp className="h-3 w-3" aria-hidden="true" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6"
                disabled={!canMoveDown}
                data-move-merged-section-down={section.id}
                aria-label={formatFluentAttribute(l10n, 'lanes-card-move-down', 'aria-label')}
                title={formatFluentAttribute(l10n, 'lanes-card-move-down', 'title')}
                onClick={() => reorder.onMove(section.id, 'down')}
              >
                <ArrowDown className="h-3 w-3" aria-hidden="true" />
              </Button>
            </>
          )}
          {canRevertSelf && onRevertSelf !== undefined && (
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6"
              data-revert-section={section.id}
              aria-label={formatFluentAttribute(l10n, 'lanes-section-revert-self', 'aria-label')}
              title={formatFluentAttribute(l10n, 'lanes-section-revert-self', 'title')}
              onClick={() => onRevertSelf(section.id)}
            >
              <RotateCcw className="h-3 w-3 text-accent-primary" aria-hidden="true" />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            aria-label={formatFluentMessage(l10n, 'common-action-edit')}
            onClick={() => onEdit(section)}
          >
            <Pencil className="h-3 w-3" aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            aria-label={formatFluentAttribute(l10n, 'lanes-section-suppress', 'aria-label')}
            title={formatFluentAttribute(l10n, 'lanes-section-suppress', 'title')}
            onClick={() => onSuppress(section.id)}
          >
            <Trash2 className="h-3 w-3 text-status-danger" aria-hidden="true" />
          </Button>
        </div>
      </div>

      <ProvenanceBadge entry={provenance} {...(layerTitles !== undefined ? { layerTitles } : {})} />

      {sectionDiff !== undefined && sectionDiff.status === 'modified' && (
        <SectionInlineDiff
          diff={sectionDiff}
          {...(layerTitles !== undefined ? { layerTitles } : {})}
        />
      )}

      <ExpandablePromptBody content={section.content} />
    </div>
  );
}
