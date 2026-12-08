import { useLocalization } from '@fluent/react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { CharacterDef, SessionId } from '@virtualism/shared';
import { useEffect, useMemo, useRef } from 'react';
import type { NarrativeTurn } from '../../../entities/narrative-turn.ts';
import type { BranchNavigationStore } from '../../../features/branch-navigation.ts';
import { formatFluentAttribute } from '../../../shared/i18n.ts';
import { buildVirtualTurnItems } from '../model/virtual-items.ts';
import { TurnRow } from './turn-row.tsx';

export interface VirtualTurnListProps {
  readonly sessionId?: SessionId;
  readonly turns: readonly NarrativeTurn[];
  readonly characters: Readonly<Record<string, CharacterDef>>;
  readonly branchStore?: BranchNavigationStore;
  readonly isStreaming?: boolean;
}

export function VirtualTurnList({
  sessionId,
  turns,
  characters,
  branchStore,
  isStreaming = false,
}: VirtualTurnListProps) {
  const { l10n } = useLocalization();
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const items = useMemo(() => buildVirtualTurnItems(turns), [turns]);

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollContainerRef.current,
    getItemKey: (index) => items[index]?.key ?? `row-${index}`,
    estimateSize: (index) => items[index]?.estimatedHeightPx ?? 160,
    overscan: 4,
  });

  // Follow the latest turn when streaming or appending new turns.
  const latestTurn = items[items.length - 1]?.turn;
  const latestSegmentCount = latestTurn?.segments.length ?? 0;
  useEffect(() => {
    if (items.length > 0 && (isStreaming || latestSegmentCount > 0)) {
      virtualizer.scrollToIndex(items.length - 1, { align: 'end' });
    }
  }, [items.length, latestSegmentCount, isStreaming, virtualizer]);

  const virtualRows = virtualizer.getVirtualItems();

  return (
    <div
      ref={scrollContainerRef}
      role="log"
      aria-label={formatFluentAttribute(l10n, 'chat-thread-list-aria', 'aria-label')}
      className="min-h-0 flex-1 overflow-y-auto bg-surface-canvas"
    >
      <div className="relative w-full" style={{ height: `${virtualizer.getTotalSize()}px` }}>
        {virtualRows.map((virtualRow) => {
          const item = items[virtualRow.index];
          if (item === undefined) {
            return null;
          }
          return (
            <div
              key={virtualRow.key}
              data-index={virtualRow.index}
              ref={virtualizer.measureElement}
              className="absolute top-0 left-0 w-full"
              style={{ transform: `translateY(${virtualRow.start}px)` }}
            >
              <TurnRow
                {...(sessionId !== undefined ? { sessionId } : {})}
                turn={item.turn}
                characters={characters}
                {...(branchStore !== undefined ? { branchStore } : {})}
                isStreamingSession={isStreaming}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
