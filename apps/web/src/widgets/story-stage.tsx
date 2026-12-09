import { useLocalization } from '@fluent/react';
import type { ReactNode } from 'react';
import { formatFluentMessage } from '../shared/i18n.ts';
import type { StoryRenderActions, StoryRenderData, StoryStageParts } from '../shared/story-ui.ts';
import { Badge, cn, useTavernShell, useTavernStoryUIState } from '../shared/ui.ts';
import { DefaultStoryRenderer } from './story-stage/ui/default-story-renderer.tsx';

export { DefaultStoryRenderer } from './story-stage/ui/default-story-renderer.tsx';

export interface StoryStageWidgetProps {
  readonly data: Readonly<StoryRenderData>;
  readonly actions: Readonly<StoryRenderActions>;
  readonly parts: Readonly<Omit<StoryStageParts, 'extensionsSlot'>>;
  readonly activeToolCount?: number;
  /** Host workspace controls (model badge, Sessions sidebar toggle, Debug Observability toggle). */
  readonly shellControls?: ReactNode;
  readonly className?: string;
}

/**
 * Unified Diegetic Story Stage Host (`<section data-story-stage="true">`).
 * Owns the thin 48px workspace header (so session navigation and the independent Debug
 * Observability toggle remain reachable regardless of which Story Renderer is mounted)
 * and delegates the ENTIRE in-story stage canvas — combining World State, Cast, HUD
 * Extensions, Conversation Turn Stream, and Player Turn Composer — as ONE cohesive whole
 * to `ctx.tavernStoryUI.resolveRenderer(data)`.
 */
export function StoryStageWidget({
  data,
  actions,
  parts,
  activeToolCount,
  shellControls,
  className,
}: StoryStageWidgetProps) {
  const { l10n } = useLocalization();
  const { renderSlot } = useTavernShell();
  const { service: storyUI } = useTavernStoryUIState(DefaultStoryRenderer);

  const resolved = storyUI.resolveRenderer(data);
  const ActiveRenderer = resolved.component;

  const gameplayTurns = data.conversation.turns.filter((turn) => turn.turn > 0).length;
  const stageTitle =
    data.worldTitle !== undefined && data.worldTitle.trim().length > 0
      ? data.worldTitle
      : formatFluentMessage(l10n, 'story-stage-default-title');

  const extensionsSlot =
    data.sessionId !== undefined ? renderSlot('tavern.sidebar.right', {}) : undefined;

  const fullParts: StoryStageParts = {
    conversationStream: parts.conversationStream,
    composer: parts.composer,
    ...(extensionsSlot !== undefined ? { extensionsSlot } : {}),
  };

  return (
    <section
      data-story-stage="true"
      data-story-renderer-id={resolved.id}
      className={cn(
        'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface-canvas',
        className,
      )}
    >
      <header className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-surface-panel px-4 py-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="truncate text-sm font-semibold text-fg-primary">{stageTitle}</h2>
          <Badge variant="muted">
            {formatFluentMessage(
              l10n,
              data.mode === 'multi-agent'
                ? 'story-stage-mode-multi-agent'
                : !data.conversation.dramaXmlEnabled
                  ? 'story-stage-mode-companion'
                  : 'story-stage-mode-dm',
            )}
          </Badge>
          {activeToolCount === 0 && (
            <Badge variant="success">{formatFluentMessage(l10n, 'story-stage-zero-tools')}</Badge>
          )}
          {gameplayTurns > 0 && (
            <Badge variant="default">
              {formatFluentMessage(l10n, 'story-stage-turn-count', { count: gameplayTurns })}
            </Badge>
          )}
          {resolved.isCustomOverride && (
            <Badge variant="accent" data-story-custom-renderer-badge="true">
              {resolved.label ?? resolved.id}
            </Badge>
          )}
        </div>

        <div className="flex items-center gap-2">
          {data.sessionId !== undefined && renderSlot('tavern.chat.header', {})}
          {shellControls}
        </div>
      </header>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <ActiveRenderer data={data} actions={actions} parts={fullParts} />
      </div>
    </section>
  );
}
