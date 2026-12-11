import { useLocalization } from '@fluent/react';
import { BookOpen, LayoutTemplate, Maximize2, Minimize2 } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { formatFluentMessage } from '../shared/i18n.ts';
import {
  DEFAULT_STORY_RENDERER_ID,
  type StoryRenderActions,
  type StoryRenderData,
  type StoryStageParts,
} from '../shared/story-ui.ts';
import { Badge, Button, cn, useTavernShell, useTavernStoryUIState } from '../shared/ui.ts';
import { DefaultStoryRenderer } from './story-stage/ui/default-story-renderer.tsx';

export {
  DefaultStoryRenderer,
  type DefaultStoryRendererProps,
} from './story-stage/ui/default-story-renderer.tsx';

export interface StoryStageWidgetProps {
  readonly data: Readonly<StoryRenderData>;
  readonly actions: Readonly<StoryRenderActions>;
  readonly parts: Readonly<Omit<StoryStageParts, 'extensionsSlot'>>;
  readonly activeToolCount?: number;
  /** Host workspace controls (model badge, Sessions sidebar toggle, Debug Observability toggle). */
  readonly shellControls?: ReactNode;
  readonly className?: string;
}

type StageViewModeOverride = 'auto' | 'plugin' | 'classic';

/**
 * Unified Diegetic Story Stage Host (`<section data-story-stage="true">`).
 * Owns the thin 48px workspace header (so session navigation, custom-stage view switching,
 * and the independent Debug Observability toggle remain reachable regardless of which
 * Story Renderer is mounted) and prioritizes project-authored `data.sandboxUi` surfaces
 * over plugin renderers while keeping 1-click view switching in the header.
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

  const pluginResolved = storyUI.resolveRenderer(data);
  const hasProjectSandboxUi = data.sandboxUi !== undefined;
  const sandboxUiMode = data.sandboxUi?.mode;
  const isStageSandboxUi = hasProjectSandboxUi && sandboxUiMode === 'stage';
  const isSidebarSandboxUi = hasProjectSandboxUi && sandboxUiMode === 'sidebar';

  const [viewModeOverride, setViewModeOverride] = useState<StageViewModeOverride>('auto');
  const [immersiveStage, setImmersiveStage] = useState(false);

  useEffect(() => {
    setViewModeOverride('auto');
  }, [data.sessionId, sandboxUiMode]);

  useEffect(() => {
    setImmersiveStage(false);
  }, [data.sessionId, sandboxUiMode, viewModeOverride]);

  // Project-authored `sandboxUi` always takes priority in `'auto'` mode so plugin renderers
  // cannot silently shadow an Agent- or user-authored custom interface.
  const usePluginRenderer =
    pluginResolved.isCustomOverride && (!hasProjectSandboxUi || viewModeOverride === 'plugin');
  const isImmersiveStageActive =
    immersiveStage && isStageSandboxUi && viewModeOverride === 'auto' && !usePluginRenderer;
  const activeRendererId = usePluginRenderer ? pluginResolved.id : DEFAULT_STORY_RENDERER_ID;
  const PluginRenderer = pluginResolved.component;
  const pluginLabel = pluginResolved.label ?? pluginResolved.id;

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
      data-story-renderer-id={activeRendererId}
      data-story-immersive={isImmersiveStageActive ? 'true' : 'false'}
      className={cn(
        'relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface-canvas',
        className,
      )}
    >
      {isImmersiveStageActive ? (
        <div
          data-immersive-floating-bar="true"
          className="absolute top-2.5 right-3 z-20 flex items-center gap-1.5 rounded-full border border-border-subtle bg-surface-panel/85 px-2.5 py-1 shadow-sm backdrop-blur-xs"
        >
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 rounded-full px-2 text-[11px]"
            data-exit-immersive-stage="true"
            onClick={() => setImmersiveStage(false)}
          >
            <Minimize2 className="h-3 w-3" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'story-stage-immersive-exit-btn')}</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-6 rounded-full px-2 text-[11px]"
            data-toggle-stage-classic="true"
            onClick={() => {
              setViewModeOverride('classic');
              setImmersiveStage(false);
            }}
          >
            <BookOpen className="h-3 w-3" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'story-stage-switch-classic-btn')}</span>
          </Button>
        </div>
      ) : (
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
            {usePluginRenderer && (
              <Badge variant="accent" data-story-custom-renderer-badge="true">
                {pluginLabel}
              </Badge>
            )}
            {!usePluginRenderer &&
              hasProjectSandboxUi &&
              viewModeOverride === 'auto' &&
              (isStageSandboxUi || isSidebarSandboxUi) && (
                <Badge variant="accent" data-story-custom-ui-badge="true">
                  {data.sandboxUi?.title !== undefined && data.sandboxUi.title.trim().length > 0
                    ? data.sandboxUi.title.trim()
                    : formatFluentMessage(
                        l10n,
                        isStageSandboxUi
                          ? 'story-stage-custom-stage-badge'
                          : 'story-stage-custom-sidebar-badge',
                      )}
                </Badge>
              )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {hasProjectSandboxUi && viewModeOverride !== 'auto' && (
              <Button
                variant="secondary"
                size="sm"
                className="h-7 px-2 text-xs"
                data-return-custom-stage="true"
                onClick={() => setViewModeOverride('auto')}
              >
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {formatFluentMessage(
                    l10n,
                    isStageSandboxUi
                      ? 'story-stage-return-stage-btn'
                      : 'story-stage-return-custom-ui-btn',
                  )}
                </span>
              </Button>
            )}
            {isStageSandboxUi && viewModeOverride === 'auto' && !usePluginRenderer && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2 text-xs"
                data-toggle-immersive-stage="true"
                onClick={() => setImmersiveStage(true)}
              >
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'story-stage-immersive-enter-btn')}</span>
              </Button>
            )}
            {isStageSandboxUi && viewModeOverride !== 'classic' && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2 text-xs"
                data-toggle-stage-classic="true"
                onClick={() => setViewModeOverride('classic')}
              >
                <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'story-stage-switch-classic-btn')}</span>
              </Button>
            )}
            {hasProjectSandboxUi &&
              pluginResolved.isCustomOverride &&
              viewModeOverride !== 'plugin' && (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  data-toggle-plugin-renderer="true"
                  onClick={() => setViewModeOverride('plugin')}
                >
                  <LayoutTemplate className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {formatFluentMessage(l10n, 'story-stage-switch-plugin-btn', {
                      label: pluginLabel,
                    })}
                  </span>
                </Button>
              )}
            {data.sessionId !== undefined && renderSlot('tavern.chat.header', {})}
            {shellControls}
          </div>
        </header>
      )}

      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {usePluginRenderer ? (
          <PluginRenderer data={data} actions={actions} parts={fullParts} />
        ) : (
          <DefaultStoryRenderer
            data={data}
            actions={actions}
            parts={fullParts}
            stageClassicOverride={viewModeOverride === 'classic'}
            hideStageChrome={true}
            onToggleStageClassic={() => {
              setViewModeOverride((prev) => (prev === 'classic' ? 'auto' : 'classic'));
            }}
          />
        )}
      </div>
    </section>
  );
}
