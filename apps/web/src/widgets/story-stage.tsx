import { useLocalization } from '@fluent/react';
import { assertNever } from '@virtualism/shared';
import { BookOpen, LayoutTemplate, Maximize2, Minimize2, Move } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../shared/i18n.ts';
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
  /** Far-left header controls rendered immediately before the stage title (e.g. Sessions drawer toggle). */
  readonly leadingControls?: ReactNode;
  /** Top-bar model & thinking effort controls rendered immediately ahead of view switching buttons. */
  readonly modelControls?: ReactNode;
  /** Far-right host workspace controls (e.g. Debug Observability toggle). */
  readonly shellControls?: ReactNode;
  /** Invoked whenever immersive fullscreen stage state changes (and reset to `false` on unmount). */
  readonly onImmersiveChange?: (immersive: boolean) => void;
  readonly className?: string;
}

type StageViewModeOverride = 'auto' | 'plugin' | 'classic';
type ImmersiveCorner = 'top-right' | 'bottom-right' | 'bottom-left' | 'top-left';

function nextImmersiveCorner(corner: ImmersiveCorner): ImmersiveCorner {
  switch (corner) {
    case 'top-right':
      return 'bottom-right';
    case 'bottom-right':
      return 'bottom-left';
    case 'bottom-left':
      return 'top-left';
    case 'top-left':
      return 'top-right';
    default:
      return assertNever(corner);
  }
}

function immersiveCornerClass(corner: ImmersiveCorner): string {
  switch (corner) {
    case 'top-right':
      return 'top-2.5 right-2.5';
    case 'bottom-right':
      return 'right-2.5 bottom-2.5';
    case 'bottom-left':
      return 'bottom-2.5 left-2.5';
    case 'top-left':
      return 'top-2.5 left-2.5';
    default:
      return assertNever(corner);
  }
}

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
  leadingControls,
  modelControls,
  shellControls,
  onImmersiveChange,
  className,
}: StoryStageWidgetProps) {
  const { l10n } = useLocalization();
  const { renderSlot, setImmersiveFullscreen } = useTavernShell();
  const { service: storyUI } = useTavernStoryUIState(DefaultStoryRenderer);

  const pluginResolved = storyUI.resolveRenderer(data);
  const hasProjectSandboxUi = data.sandboxUi !== undefined;
  const sandboxUiMode = data.sandboxUi?.mode;
  const isStageSandboxUi = hasProjectSandboxUi && sandboxUiMode === 'stage';
  const isSidebarSandboxUi = hasProjectSandboxUi && sandboxUiMode === 'sidebar';

  const [viewModeOverride, setViewModeOverride] = useState<StageViewModeOverride>('auto');
  const [immersiveStage, setImmersiveStage] = useState(false);
  const [immersiveCorner, setImmersiveCorner] = useState<ImmersiveCorner>('top-right');

  const onImmersiveChangeRef = useRef(onImmersiveChange);
  onImmersiveChangeRef.current = onImmersiveChange;
  const setImmersiveFullscreenRef = useRef(setImmersiveFullscreen);
  setImmersiveFullscreenRef.current = setImmersiveFullscreen;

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
  const canEnterImmersive =
    usePluginRenderer || (isStageSandboxUi && viewModeOverride === 'auto' && !usePluginRenderer);
  const isImmersiveStageActive = immersiveStage && canEnterImmersive;

  useEffect(() => {
    onImmersiveChangeRef.current?.(isImmersiveStageActive);
    setImmersiveFullscreenRef.current?.(isImmersiveStageActive);
  }, [isImmersiveStageActive]);

  useEffect(() => {
    return () => {
      onImmersiveChangeRef.current?.(false);
      setImmersiveFullscreenRef.current?.(false);
    };
  }, []);

  useEffect(() => {
    if (!isImmersiveStageActive) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        setImmersiveStage(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isImmersiveStageActive]);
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
          data-immersive-corner={immersiveCorner}
          className={cn(
            'group absolute z-30 flex h-7 items-center rounded-full border border-border-strong bg-surface-panel/90 text-fg-primary opacity-65 shadow-md backdrop-blur-xs transition-all duration-150 hover:opacity-100 focus-within:opacity-100',
            immersiveCornerClass(immersiveCorner),
          )}
        >
          <button
            type="button"
            data-exit-immersive-stage="true"
            aria-label={formatFluentAttribute(l10n, 'story-stage-immersive-exit-btn', 'aria-label')}
            title={formatFluentAttribute(l10n, 'story-stage-immersive-exit-btn', 'title')}
            onClick={() => setImmersiveStage(false)}
            className="inline-flex h-7 min-w-7 items-center justify-center rounded-full px-1.5 text-[11px] font-medium text-fg-primary transition-all duration-150 hover:bg-surface-elevated group-hover:gap-1.5 group-hover:px-2.5 group-focus-within:gap-1.5 group-focus-within:px-2.5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent-primary cursor-pointer"
          >
            <Minimize2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="max-w-0 overflow-hidden whitespace-nowrap opacity-0 transition-all duration-150 group-hover:max-w-40 group-hover:opacity-100 group-focus-within:max-w-40 group-focus-within:opacity-100">
              {formatFluentMessage(l10n, 'story-stage-immersive-exit-btn')}
            </span>
          </button>

          <div className="flex max-w-0 items-center overflow-hidden opacity-0 transition-all duration-150 group-hover:max-w-72 group-hover:gap-1 group-hover:pr-1 group-focus-within:max-w-72 group-focus-within:gap-1 group-focus-within:pr-1">
            {isStageSandboxUi && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-5 rounded-full px-2 text-[11px] whitespace-nowrap"
                data-toggle-stage-classic="true"
                onClick={() => {
                  setViewModeOverride('classic');
                  setImmersiveStage(false);
                }}
              >
                <BookOpen className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'story-stage-switch-classic-btn')}</span>
              </Button>
            )}
            <button
              type="button"
              data-immersive-move-corner="true"
              aria-label={formatFluentAttribute(
                l10n,
                'story-stage-immersive-move-corner',
                'aria-label',
              )}
              title={formatFluentAttribute(l10n, 'story-stage-immersive-move-corner', 'title')}
              onClick={() => setImmersiveCorner((prev) => nextImmersiveCorner(prev))}
              className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-fg-secondary transition-colors hover:bg-surface-elevated hover:text-fg-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent-primary cursor-pointer"
            >
              <Move className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : (
        <header className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-surface-panel px-3 py-1.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {leadingControls}
            <h2 className="truncate text-sm font-semibold text-fg-primary">{stageTitle}</h2>
            {(data.mode === 'multi-agent' || data.conversation.dramaXmlEnabled) && (
              <Badge variant="muted">
                {formatFluentMessage(
                  l10n,
                  data.mode === 'multi-agent'
                    ? 'story-stage-mode-multi-agent'
                    : 'story-stage-mode-dm',
                )}
              </Badge>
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

          <div className="flex flex-wrap items-center gap-1.5">
            {modelControls}
            {hasProjectSandboxUi && viewModeOverride !== 'auto' && (
              <Button
                variant="secondary"
                size="sm"
                className="h-8 px-2.5 text-xs"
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
            {canEnterImmersive && (
              <Button
                variant="outline"
                size="sm"
                className="h-8 px-2.5 text-xs"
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
                className="h-8 px-2.5 text-xs"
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
                  className="h-8 px-2.5 text-xs"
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
            immersiveStage={isImmersiveStageActive}
            onEscape={() => setImmersiveStage(false)}
            onToggleStageClassic={() => {
              setViewModeOverride((prev) => (prev === 'classic' ? 'auto' : 'classic'));
            }}
          />
        )}
      </div>
    </section>
  );
}
