import { useLocalization } from '@fluent/react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { CharacterDef, SessionId } from '@virtualism/shared';
import { useEffect, useMemo, useRef } from 'react';
import type { NarrativeTurn } from '../../../entities/narrative-turn.ts';
import type { BranchNavigationStore } from '../../../features/branch-navigation.ts';
import { formatFluentAttribute } from '../../../shared/i18n.ts';
import type {
  RegenerateStoryImageInput,
  StoryGeneratedImageEntry,
} from '../../../shared/story-ui.ts';
import { buildVirtualTurnItems } from '../model/virtual-items.ts';
import { TurnRow } from './turn-row.tsx';

const VIRTUALIZATION_TURN_THRESHOLD = 40;

export interface VirtualTurnListProps {
  readonly sessionId?: SessionId;
  readonly turns: readonly NarrativeTurn[];
  readonly characters: Readonly<Record<string, CharacterDef>>;
  readonly dramaXmlEnabled?: boolean;
  readonly branchStore?: BranchNavigationStore;
  readonly isStreaming?: boolean;
  readonly generatedImages?: Readonly<Record<string, StoryGeneratedImageEntry>>;
  readonly onRegenerateImage?: (
    input: Readonly<RegenerateStoryImageInput>,
  ) => Promise<StoryGeneratedImageEntry | undefined>;
}

export function VirtualTurnList({
  sessionId,
  turns,
  characters,
  dramaXmlEnabled = true,
  branchStore,
  isStreaming = false,
  generatedImages,
  onRegenerateImage,
}: VirtualTurnListProps) {
  const { l10n } = useLocalization();
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const items = useMemo(() => buildVirtualTurnItems(turns), [turns]);

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollContainerRef.current,
    getItemKey: (index) => items[index]?.key ?? `row-${index}`,
    estimateSize: (index) => items[index]?.estimatedHeightPx ?? 160,
    initialRect: { width: 800, height: 640 },
    overscan: 4,
  });

  const virtualRows = virtualizer.getVirtualItems();
  const useWindowedVirtualization =
    items.length > VIRTUALIZATION_TURN_THRESHOLD && virtualRows.length > 0;

  // Follow the latest turn when streaming or appending new turns.
  const latestTurn = items[items.length - 1]?.turn;
  const latestSegmentCount = latestTurn?.segments.length ?? 0;
  useEffect(() => {
    if (items.length === 0 || (!isStreaming && latestSegmentCount === 0)) {
      return;
    }
    if (useWindowedVirtualization) {
      virtualizer.scrollToIndex(items.length - 1, { align: 'end' });
      return;
    }
    const el = scrollContainerRef.current;
    if (el !== null) {
      el.scrollTop = el.scrollHeight;
    }
  }, [items.length, latestSegmentCount, isStreaming, useWindowedVirtualization, virtualizer]);

  return (
    <div
      ref={scrollContainerRef}
      role="log"
      aria-label={formatFluentAttribute(l10n, 'chat-thread-list-aria', 'aria-label')}
      className="min-h-0 flex-1 overflow-y-auto bg-surface-canvas"
    >
      {useWindowedVirtualization ? (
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
                  dramaXmlEnabled={dramaXmlEnabled}
                  {...(branchStore !== undefined ? { branchStore } : {})}
                  isStreamingSession={isStreaming}
                  {...(generatedImages !== undefined ? { generatedImages } : {})}
                  {...(onRegenerateImage !== undefined ? { onRegenerateImage } : {})}
                />
              </div>
            );
          })}
        </div>
      ) : (
        <div className="flex w-full flex-col py-2">
          {items.map((item) => (
            <div key={item.key}>
              <TurnRow
                {...(sessionId !== undefined ? { sessionId } : {})}
                turn={item.turn}
                characters={characters}
                dramaXmlEnabled={dramaXmlEnabled}
                {...(branchStore !== undefined ? { branchStore } : {})}
                isStreamingSession={isStreaming}
                {...(generatedImages !== undefined ? { generatedImages } : {})}
                {...(onRegenerateImage !== undefined ? { onRegenerateImage } : {})}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
