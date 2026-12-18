import { useLocalization } from '@fluent/react';
import type { SessionId } from '@virtualism/shared';
import { MessageSquareDashed } from 'lucide-react';
import type { ReactNode } from 'react';
import type { NarrativeTimelineSnapshot } from '../entities/narrative-turn.ts';
import type { BranchNavigationStore } from '../features/branch-navigation.ts';
import { formatFluentMessage } from '../shared/i18n.ts';
import type { RegenerateStoryImageInput, StoryGeneratedImageEntry } from '../shared/story-ui.ts';
import { Badge, cn, useTavernShell } from '../shared/ui.ts';

export {
  StoryGeneratedImageCard,
  type StoryGeneratedImageCardProps,
  StorySegmentMarkdown,
  type StorySegmentMarkdownProps,
} from './chat-thread/ui/story-generated-image-controls.tsx';
export { TurnRow, type TurnRowProps } from './chat-thread/ui/turn-row.tsx';

import { VirtualTurnList } from './chat-thread/ui/virtual-list.tsx';

export interface ChatConversationStreamProps {
  readonly sessionId?: SessionId;
  readonly timeline: NarrativeTimelineSnapshot;
  readonly branchStore?: BranchNavigationStore;
  readonly isStreaming?: boolean;
  readonly onRegenerateImage?: (
    input: Readonly<RegenerateStoryImageInput>,
  ) => Promise<StoryGeneratedImageEntry | undefined>;
}

export function ChatConversationStream({
  sessionId,
  timeline,
  branchStore,
  isStreaming = false,
  onRegenerateImage,
}: ChatConversationStreamProps) {
  const { l10n } = useLocalization();

  if (timeline.turns.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-border-subtle bg-surface-panel text-accent-primary">
          <MessageSquareDashed className="h-6 w-6" aria-hidden="true" />
        </div>
        <h3 className="text-base font-semibold text-fg-primary">
          {formatFluentMessage(l10n, 'chat-thread-empty-title')}
        </h3>
        <p className="max-w-md text-sm text-fg-secondary">
          {formatFluentMessage(l10n, 'chat-thread-empty-desc')}
        </p>
      </div>
    );
  }

  return (
    <VirtualTurnList
      {...(sessionId !== undefined ? { sessionId } : {})}
      turns={timeline.turns}
      characters={timeline.characters}
      dramaXmlEnabled={timeline.dramaXmlEnabled}
      {...(branchStore !== undefined ? { branchStore } : {})}
      isStreaming={isStreaming}
      generatedImages={timeline.generatedImages}
      {...(onRegenerateImage !== undefined ? { onRegenerateImage } : {})}
    />
  );
}

export interface ChatThreadWidgetProps {
  readonly sessionId?: SessionId;
  readonly timeline: NarrativeTimelineSnapshot;
  readonly branchStore?: BranchNavigationStore;
  readonly isStreaming?: boolean;
  readonly onRegenerateImage?: (
    input: Readonly<RegenerateStoryImageInput>,
  ) => Promise<StoryGeneratedImageEntry | undefined>;
  readonly headerActions?: ReactNode;
  readonly className?: string;
}

export function ChatThreadWidget({
  sessionId,
  timeline,
  branchStore,
  isStreaming = false,
  onRegenerateImage,
  headerActions,
  className,
}: ChatThreadWidgetProps) {
  const { l10n } = useLocalization();
  const { renderSlot } = useTavernShell();
  const gameplayTurns = timeline.turns.filter((t) => t.turn > 0).length;

  return (
    <section className={cn('flex min-h-0 flex-1 flex-col bg-surface-canvas', className)}>
      <header className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-surface-panel px-4 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="truncate text-sm font-semibold text-fg-primary">
            {timeline.worldTitle ?? formatFluentMessage(l10n, 'app-brand-name')}
          </h2>
          {(timeline.mode === 'multi-agent' || timeline.dramaXmlEnabled) && (
            <Badge variant="muted">
              {formatFluentMessage(
                l10n,
                timeline.mode === 'multi-agent'
                  ? 'chat-thread-mode-multi-agent'
                  : 'chat-thread-mode-dm',
              )}
            </Badge>
          )}
          {gameplayTurns > 0 && (
            <Badge variant="default">
              {formatFluentMessage(l10n, 'chat-thread-turn-count', { count: gameplayTurns })}
            </Badge>
          )}
        </div>

        <div className="flex items-center gap-2">
          {sessionId !== undefined && renderSlot('tavern.chat.header', {})}
          {headerActions}
        </div>
      </header>

      <ChatConversationStream
        {...(sessionId !== undefined ? { sessionId } : {})}
        timeline={timeline}
        {...(branchStore !== undefined ? { branchStore } : {})}
        isStreaming={isStreaming}
        {...(onRegenerateImage !== undefined ? { onRegenerateImage } : {})}
      />
    </section>
  );
}
