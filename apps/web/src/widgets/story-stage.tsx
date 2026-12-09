import { useLocalization } from '@fluent/react';
import { BookOpen } from 'lucide-react';
import { formatFluentMessage } from '../shared/i18n.ts';
import type { StoryRenderActions, StoryRenderData } from '../shared/story-ui.ts';
import { Badge, cn, useTavernShell, useTavernStoryUIState } from '../shared/ui.ts';
import { DefaultStoryRenderer } from './story-stage/ui/default-story-renderer.tsx';

export { DefaultStoryRenderer } from './story-stage/ui/default-story-renderer.tsx';

export interface StoryStageWidgetProps {
  readonly data: Readonly<StoryRenderData>;
  readonly actions: Readonly<StoryRenderActions>;
  readonly className?: string;
}

/**
 * Diegetic Story Stage Panel (`<aside data-story-stage="true">`).
 * Delegates rendering of all in-story data (`StoryRenderData` + `StoryRenderActions`
 * + additive `tavern.sidebar.right` extensions) to `ctx.tavernStoryUI.resolveRenderer(data)`,
 * defaulting to `DefaultStoryRenderer` and seamlessly switching whenever a plugin registers
 * or disposes a custom Story UI Renderer.
 */
export function StoryStageWidget({ data, actions, className }: StoryStageWidgetProps) {
  const { l10n } = useLocalization();
  const { renderSlot } = useTavernShell();
  const { service: storyUI } = useTavernStoryUIState(DefaultStoryRenderer);

  const resolved = storyUI.resolveRenderer(data);
  const ActiveRenderer = resolved.component;

  const changeCount = Object.keys(data.worldState.recentChanges).length;
  const hasState = Object.keys(data.worldState.publicState).length > 0;
  const isFreeformSession = !hasState && changeCount === 0 && !data.hasStateTracking;
  const panelTitle =
    data.worldTitle !== undefined && data.worldTitle.trim().length > 0
      ? data.worldTitle
      : formatFluentMessage(l10n, 'story-stage-title');

  const extensionsSlot =
    data.sessionId !== undefined ? renderSlot('tavern.sidebar.right', {}) : undefined;

  return (
    <aside
      data-story-stage="true"
      data-story-renderer-id={resolved.id}
      className={cn(
        'flex h-full w-84 shrink-0 flex-col border-l border-border-subtle bg-surface-panel',
        className,
      )}
    >
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-4">
        <div className="flex min-w-0 items-center gap-2">
          <BookOpen className="h-4 w-4 shrink-0 text-accent-primary" aria-hidden="true" />
          <h2 className="truncate text-sm font-semibold text-fg-primary">{panelTitle}</h2>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {resolved.isCustomOverride && (
            <Badge variant="muted" data-story-custom-renderer-badge="true">
              {resolved.label ?? resolved.id}
            </Badge>
          )}
          {changeCount > 0 ? (
            <Badge variant="accent">
              {formatFluentMessage(l10n, 'story-stage-changes-badge', { count: changeCount })}
            </Badge>
          ) : (
            isFreeformSession &&
            data.sessionId !== undefined && (
              <Badge variant="muted">
                {formatFluentMessage(l10n, 'story-stage-freeform-chip')}
              </Badge>
            )
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        <ActiveRenderer
          data={data}
          actions={actions}
          {...(extensionsSlot !== undefined ? { extensionsSlot } : {})}
        />
      </div>
    </aside>
  );
}
