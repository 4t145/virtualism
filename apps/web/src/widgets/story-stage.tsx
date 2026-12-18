import { useLocalization } from '@fluent/react';
import {
  type AssetUri,
  assertNever,
  readImageGenCapability,
  type SandboxUiLayoutMode,
} from '@virtualism/shared';
import { BookOpen, LayoutTemplate, Maximize2, Minimize2 } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SandboxGenerateImageInput } from '../entities/sandbox-hud.ts';
import { formatFluentAttribute, formatFluentMessage } from '../shared/i18n.ts';
import {
  DEFAULT_STORY_RENDERER_ID,
  type StoryRenderActions,
  type StoryRenderData,
  type StoryStageParts,
} from '../shared/story-ui.ts';
import { Badge, Button, cn, useTavernShell, useTavernStoryUIState } from '../shared/ui.ts';
import {
  buildStageScopeKey,
  createInitialStageViewState,
  type ResolvedStageSurface,
  reduceStageViewState,
  resolveStageView,
  type StageSurfaceCapabilities,
  type StageViewEvent,
  type StageViewState,
} from './story-stage/model/stage-view-state.ts';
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
  /** Optional top-bar prompt version sync control (visible across Classic and Custom Stage headers). */
  readonly promptSyncControls?: ReactNode;
  /** Optional prompt version sync control rendered inside the immersive fullscreen floating bar. */
  readonly immersivePromptSyncControls?: ReactNode;
  /** Far-right host workspace controls (e.g. Debug Observability toggle). */
  readonly shellControls?: ReactNode;
  /** Optional callback opening the Debug Observability drawer from stage alert quick actions. */
  readonly onOpenDebug?: () => void;
  /** Invoked whenever immersive fullscreen stage state changes (and reset to `false` on unmount). */
  readonly onImmersiveChange?: (immersive: boolean) => void;
  readonly className?: string;
}

interface ActiveSurfaceBadgeOptions {
  readonly pluginLabel: string;
  readonly sandboxUiTitle?: string;
  readonly stageBadgeFallback: string;
  readonly sidebarBadgeFallback: string;
}

function renderActiveSurfaceBadge(
  activeSurface: Readonly<ResolvedStageSurface>,
  options: Readonly<ActiveSurfaceBadgeOptions>,
): ReactNode {
  switch (activeSurface.kind) {
    case 'plugin':
      return (
        <Badge variant="accent" data-story-custom-renderer-badge="true">
          {options.pluginLabel}
        </Badge>
      );
    case 'project-stage':
      return (
        <Badge variant="accent" data-story-custom-ui-badge="true">
          {options.sandboxUiTitle ?? options.stageBadgeFallback}
        </Badge>
      );
    case 'project-companion':
      if (activeSurface.mode === 'sidebar') {
        return (
          <Badge variant="accent" data-story-custom-ui-badge="true">
            {options.sandboxUiTitle ?? options.sidebarBadgeFallback}
          </Badge>
        );
      }
      return null;
    case 'classic':
      return null;
    default:
      return assertNever(activeSurface);
  }
}

/**
 * Unified Diegetic Story Stage Host (`<section data-story-stage="true">`).
 * Owns the thin 48px workspace header and drives surface selection + chrome presentation
 * through the pure orthogonal `stage-view-state` machine so entering or exiting immersive
 * fullscreen strictly preserves the active custom or native surface.
 */
export function StoryStageWidget({
  data,
  actions,
  parts,
  leadingControls,
  modelControls,
  promptSyncControls,
  immersivePromptSyncControls,
  shellControls,
  onOpenDebug,
  onImmersiveChange,
  className,
}: StoryStageWidgetProps) {
  const { l10n } = useLocalization();
  const { renderSlot, setImmersiveFullscreen, rpc } = useTavernShell();
  const { service: storyUI } = useTavernStoryUIState(DefaultStoryRenderer);

  const imageGenCap = useMemo(() => readImageGenCapability(data.capabilities), [data.capabilities]);
  const isImageGenEnabled =
    imageGenCap.enabled || (data.activeToolNames?.includes('generate_image') ?? false);

  const handleSandboxGenerateImage = useCallback(
    async (input: Readonly<SandboxGenerateImageInput>): Promise<{ readonly uri: AssetUri }> => {
      const mergedPrompt =
        imageGenCap.stylePrompt !== undefined && imageGenCap.stylePrompt.length > 0
          ? `${imageGenCap.stylePrompt}\n\n${input.prompt}`
          : input.prompt;
      const aspectRatio = input.aspectRatio ?? imageGenCap.defaultAspectRatio;
      // Intentionally omit `projectId` so runtime custom-stage renders stay in CAS rather than
      // polluting the authored project's `assets/` directory.
      const res = await rpc.call('imageGen/generate', {
        prompt: mergedPrompt,
        ...(input.negativePrompt !== undefined ? { negativePrompt: input.negativePrompt } : {}),
        ...(aspectRatio !== undefined ? { aspectRatio } : {}),
        ...(input.referenceAssets !== undefined
          ? { referenceAssets: [...input.referenceAssets] }
          : {}),
        ...(imageGenCap.routeId !== undefined ? { routeId: imageGenCap.routeId } : {}),
        ...(input.label !== undefined ? { label: input.label } : {}),
        tags: ['sandbox-stage'],
      });
      if (!res.ok) {
        throw new Error(res.error.message || res.error.code);
      }
      return { uri: res.value.asset.uri };
    },
    [rpc, imageGenCap.stylePrompt, imageGenCap.defaultAspectRatio, imageGenCap.routeId],
  );

  const pluginResolved = storyUI.resolveRenderer(data);
  const effectiveSandboxUiMode: SandboxUiLayoutMode | undefined =
    data.sandboxUi !== undefined ? (data.sandboxUi.mode ?? 'hud') : undefined;
  const hasPluginRenderer = pluginResolved.isCustomOverride;
  const stageScopeSession = data.continuityKey ?? data.sessionId;
  const scopeKey = buildStageScopeKey({
    ...(stageScopeSession !== undefined ? { sessionId: stageScopeSession } : {}),
    ...(effectiveSandboxUiMode !== undefined ? { sandboxUiMode: effectiveSandboxUiMode } : {}),
    ...(hasPluginRenderer ? { pluginRendererId: pluginResolved.id } : {}),
  });
  const capabilities: StageSurfaceCapabilities = {
    scopeKey,
    ...(effectiveSandboxUiMode !== undefined ? { sandboxUiMode: effectiveSandboxUiMode } : {}),
    hasPluginRenderer,
  };

  const [rawStageState, setRawStageState] = useState<StageViewState>(() =>
    createInitialStageViewState(scopeKey),
  );
  // Synchronously realign stored state to the active scope before commit so switching
  // scope A -> B -> A never resurrects stale overrides from A and avoids useEffect cascades.
  if (rawStageState.scopeKey !== capabilities.scopeKey) {
    setRawStageState(createInitialStageViewState(capabilities.scopeKey));
  }

  const resolvedView = resolveStageView(rawStageState, capabilities);
  const isImmersiveStageActive = resolvedView.chrome === 'immersive';
  const isPluginSurface = resolvedView.activeSurface.kind === 'plugin';

  const capabilitiesRef = useRef(capabilities);
  capabilitiesRef.current = capabilities;
  const onImmersiveChangeRef = useRef(onImmersiveChange);
  onImmersiveChangeRef.current = onImmersiveChange;
  const setImmersiveFullscreenRef = useRef(setImmersiveFullscreen);
  setImmersiveFullscreenRef.current = setImmersiveFullscreen;

  const dispatchStageEvent = useCallback((event: Readonly<StageViewEvent>): void => {
    setRawStageState((prev) => reduceStageViewState(prev, event, capabilitiesRef.current));
  }, []);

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
        dispatchStageEvent({ type: 'EXIT_IMMERSIVE' });
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isImmersiveStageActive, dispatchStageEvent]);

  const activeRendererId = isPluginSurface ? pluginResolved.id : DEFAULT_STORY_RENDERER_ID;
  const PluginRenderer = pluginResolved.component;
  const pluginLabel = pluginResolved.label ?? pluginResolved.id;

  const gameplayTurns = data.conversation.turns.filter((turn) => turn.turn > 0).length;
  const stageTitle =
    data.worldTitle !== undefined && data.worldTitle.trim().length > 0
      ? data.worldTitle
      : formatFluentMessage(l10n, 'story-stage-default-title');

  const trimmedSandboxTitle = data.sandboxUi?.title?.trim();
  const sandboxUiTitle =
    trimmedSandboxTitle !== undefined && trimmedSandboxTitle.length > 0
      ? trimmedSandboxTitle
      : undefined;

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
          className="absolute top-3 right-3 z-30 flex items-center gap-1.5"
        >
          {immersivePromptSyncControls}
          <button
            type="button"
            data-exit-immersive-stage="true"
            aria-label={formatFluentAttribute(l10n, 'story-stage-immersive-exit-btn', 'aria-label')}
            title={formatFluentAttribute(l10n, 'story-stage-immersive-exit-btn', 'title')}
            onClick={() => dispatchStageEvent({ type: 'EXIT_IMMERSIVE' })}
            className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-border-strong bg-surface-panel/90 px-2.5 text-[11px] font-medium whitespace-nowrap text-fg-primary opacity-55 shadow-md backdrop-blur-xs transition-opacity duration-150 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent-primary"
          >
            <Minimize2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'story-stage-immersive-exit-btn')}</span>
          </button>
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
            {renderActiveSurfaceBadge(resolvedView.activeSurface, {
              pluginLabel,
              ...(sandboxUiTitle !== undefined ? { sandboxUiTitle } : {}),
              stageBadgeFallback: formatFluentMessage(l10n, 'story-stage-custom-stage-badge'),
              sidebarBadgeFallback: formatFluentMessage(l10n, 'story-stage-custom-sidebar-badge'),
            })}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {promptSyncControls}
            {modelControls}
            {resolvedView.controls.showReturnToProject && (
              <Button
                variant="secondary"
                size="sm"
                className="h-8 px-2.5 text-xs"
                data-return-custom-stage="true"
                onClick={() => dispatchStageEvent({ type: 'SELECT_SURFACE', surface: 'project' })}
              >
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {formatFluentMessage(
                    l10n,
                    effectiveSandboxUiMode === 'stage'
                      ? 'story-stage-return-stage-btn'
                      : 'story-stage-return-custom-ui-btn',
                  )}
                </span>
              </Button>
            )}
            {resolvedView.controls.showEnterImmersive && (
              <Button
                variant="outline"
                size="sm"
                className="h-8 px-2.5 text-xs"
                data-toggle-immersive-stage="true"
                onClick={() => dispatchStageEvent({ type: 'ENTER_IMMERSIVE' })}
              >
                <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'story-stage-immersive-enter-btn')}</span>
              </Button>
            )}
            {resolvedView.controls.showSwitchToClassic && (
              <Button
                variant="outline"
                size="sm"
                className="h-8 px-2.5 text-xs"
                data-toggle-stage-classic="true"
                onClick={() => dispatchStageEvent({ type: 'SELECT_SURFACE', surface: 'classic' })}
              >
                <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{formatFluentMessage(l10n, 'story-stage-switch-classic-btn')}</span>
              </Button>
            )}
            {resolvedView.controls.showSwitchToPlugin && (
              <Button
                variant={resolvedView.controls.emphasizePluginReturn ? 'secondary' : 'outline'}
                size="sm"
                className="h-8 px-2.5 text-xs"
                data-toggle-plugin-renderer="true"
                onClick={() => dispatchStageEvent({ type: 'SELECT_SURFACE', surface: 'plugin' })}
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
        {isPluginSurface ? (
          <PluginRenderer data={data} actions={actions} parts={fullParts} />
        ) : (
          <DefaultStoryRenderer
            data={data}
            actions={actions}
            parts={fullParts}
            stageClassicOverride={resolvedView.activeSurface.kind === 'classic'}
            hideStageChrome={true}
            immersiveStage={isImmersiveStageActive}
            {...(isImageGenEnabled ? { onGenerateImage: handleSandboxGenerateImage } : {})}
            {...(actions.regenerateStoryImage !== undefined
              ? { onRegenerateImage: actions.regenerateStoryImage }
              : {})}
            {...(onOpenDebug !== undefined ? { onOpenDebug } : {})}
            onEscape={() => dispatchStageEvent({ type: 'EXIT_IMMERSIVE' })}
            onToggleStageClassic={() => {
              dispatchStageEvent({
                type: 'SELECT_SURFACE',
                surface: resolvedView.activeSurface.kind === 'classic' ? 'project' : 'classic',
              });
            }}
          />
        )}
      </div>
    </section>
  );
}
