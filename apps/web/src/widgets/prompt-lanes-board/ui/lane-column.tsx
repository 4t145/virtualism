import { dropTargetForElements } from '@atlaskit/pragmatic-drag-and-drop/element/adapter';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  cn,
} from '../../../shared/ui.ts';
import type { LaneDragKind } from './lane-card.tsx';

export interface DroppedBlockPayload {
  readonly blockKind: LaneDragKind;
  readonly blockId: string;
}

export interface LaneColumnProps {
  readonly laneKey: 'tier0' | 'tier1' | 'tier2';
  readonly title: string;
  readonly description: string;
  readonly icon: ReactNode;
  readonly accentClassName: string;
  readonly onDropBlock?: (payload: DroppedBlockPayload) => void;
  readonly children: ReactNode;
}

function parseDroppedPayload(data: Record<string, unknown>): DroppedBlockPayload | undefined {
  const kind = data['blockKind'];
  const id = data['blockId'];
  if ((kind === 'tier0' || kind === 'lore' || kind === 'rule') && typeof id === 'string') {
    return { blockKind: kind, blockId: id };
  }
  return undefined;
}

export function LaneColumn({
  laneKey,
  title,
  description,
  icon,
  accentClassName,
  onDropBlock,
  children,
}: LaneColumnProps) {
  const columnRef = useRef<HTMLDivElement | null>(null);
  const [dragOver, setDragOver] = useState(false);

  useEffect(() => {
    const el = columnRef.current;
    if (el === null || onDropBlock === undefined) {
      return;
    }
    return dropTargetForElements({
      element: el,
      getData: () => ({ targetLane: laneKey }),
      onDragEnter: () => setDragOver(true),
      onDragLeave: () => setDragOver(false),
      onDrop: ({ source }) => {
        setDragOver(false);
        const parsed = parseDroppedPayload(source.data);
        if (parsed !== undefined) {
          onDropBlock(parsed);
        }
      },
    });
  }, [laneKey, onDropBlock]);

  return (
    <Card
      ref={columnRef}
      data-lane-column={laneKey}
      className={cn(
        'flex min-h-0 flex-col border-t-4 transition-colors',
        accentClassName,
        dragOver && 'ring-2 ring-accent-primary',
      )}
    >
      <CardHeader className="pb-2">
        <div className="flex items-center gap-2">
          {icon}
          <CardTitle>{title}</CardTitle>
        </div>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-2.5 overflow-y-auto pt-1">
        {children}
      </CardContent>
    </Card>
  );
}
