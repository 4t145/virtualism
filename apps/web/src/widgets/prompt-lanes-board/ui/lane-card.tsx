import { draggable } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { useLocalization } from '@fluent/react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, GripVertical, Trash2 } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { Button, cn, Textarea } from '../../../shared/ui.ts';

export type LaneDragKind = 'tier0' | 'lore' | 'rule';

export interface LaneBlockCardProps {
  readonly kind: LaneDragKind;
  readonly id: string;
  readonly title: string;
  readonly content: string;
  readonly badges?: ReactNode;
  readonly canMoveUp?: boolean;
  readonly canMoveDown?: boolean;
  readonly onMoveUp?: () => void;
  readonly onMoveDown?: () => void;
  readonly onPromoteToTier0?: () => void;
  readonly onDemoteToTier2?: () => void;
  readonly onSaveContent?: (nextContent: string) => boolean;
  readonly onDelete?: () => void;
}

export function LaneBlockCard({
  kind,
  id,
  title,
  content,
  badges,
  canMoveUp = false,
  canMoveDown = false,
  onMoveUp,
  onMoveDown,
  onPromoteToTier0,
  onDemoteToTier2,
  onSaveContent,
  onDelete,
}: LaneBlockCardProps) {
  const { l10n } = useLocalization();
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(content);

  useEffect(() => {
    setDraft(content);
  }, [content]);

  useEffect(() => {
    const el = cardRef.current;
    if (el === null) {
      return;
    }
    return draggable({
      element: el,
      getInitialData: () => ({ blockKind: kind, blockId: id }),
      onDragStart: () => setDragging(true),
      onDrop: () => setDragging(false),
    });
  }, [kind, id]);

  const handleSave = (): void => {
    if (onSaveContent === undefined) {
      setEditing(false);
      return;
    }
    const ok = onSaveContent(draft);
    if (ok) {
      setEditing(false);
    }
  };

  return (
    <div
      ref={cardRef}
      data-lane-card={`${kind}:${id}`}
      className={cn(
        'flex flex-col gap-2 rounded-lg border border-border-subtle bg-surface-canvas p-3 text-xs shadow-xs transition-opacity',
        dragging && 'opacity-50',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            title={formatFluentAttribute(l10n, 'lanes-action-drag-handle', 'aria-label')}
            className="cursor-grab text-fg-muted"
          >
            <GripVertical className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
          <span className="truncate font-mono font-semibold text-fg-primary">{title}</span>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {onMoveUp !== undefined && (
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6"
              disabled={!canMoveUp}
              aria-label={formatFluentAttribute(l10n, 'lanes-action-move-up', 'aria-label')}
              onClick={onMoveUp}
            >
              <ArrowUp className="h-3 w-3" aria-hidden="true" />
            </Button>
          )}
          {onMoveDown !== undefined && (
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6"
              disabled={!canMoveDown}
              aria-label={formatFluentAttribute(l10n, 'lanes-action-move-down', 'aria-label')}
              onClick={onMoveDown}
            >
              <ArrowDown className="h-3 w-3" aria-hidden="true" />
            </Button>
          )}
          {onDelete !== undefined && (
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6"
              aria-label={formatFluentMessage(l10n, 'common-action-delete')}
              onClick={onDelete}
            >
              <Trash2 className="h-3 w-3 text-status-danger" aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>

      {badges !== undefined && <div className="flex flex-wrap gap-1">{badges}</div>}

      {editing ? (
        <div className="space-y-2">
          <Textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            aria-label={title}
            rows={3}
          />
          <div className="flex justify-end gap-1.5">
            <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>
              {formatFluentMessage(l10n, 'common-action-cancel')}
            </Button>
            <Button variant="default" size="sm" onClick={handleSave}>
              {formatFluentMessage(l10n, 'common-action-save')}
            </Button>
          </div>
        </div>
      ) : (
        <p className="line-clamp-4 whitespace-pre-wrap text-fg-secondary">{content}</p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-border-subtle pt-2">
        {onSaveContent !== undefined && !editing && (
          <Button variant="ghost" size="sm" className="h-6 px-2" onClick={() => setEditing(true)}>
            {formatFluentMessage(l10n, 'common-action-edit')}
          </Button>
        )}

        <div className="ml-auto flex items-center gap-1">
          {onPromoteToTier0 !== undefined && (
            <Button variant="outline" size="sm" className="h-6 px-2" onClick={onPromoteToTier0}>
              <ArrowLeft className="h-3 w-3" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-action-promote-tier0')}</span>
            </Button>
          )}
          {onDemoteToTier2 !== undefined && (
            <Button variant="outline" size="sm" className="h-6 px-2" onClick={onDemoteToTier2}>
              <span>{formatFluentMessage(l10n, 'lanes-action-demote-tier2')}</span>
              <ArrowRight className="h-3 w-3" aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
