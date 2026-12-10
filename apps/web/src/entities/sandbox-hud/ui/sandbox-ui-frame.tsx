import { useLocalization } from '@fluent/react';
import {
  assertNever,
  type CharacterDef,
  type JsonObject,
  type SandboxUiSurfaceDef,
} from '@virtualism/shared';
import { ChevronDown, ChevronUp, Lock } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import type { StoryLocalActionInput } from '../../../shared/story-ui.ts';
import { Badge, Button, cn } from '../../../shared/ui.ts';
import {
  clampSandboxHeightPx,
  composeSandboxSrcDoc,
  parseSandboxInboundMessage,
  SANDBOX_HUD_SURFACE_ID,
  type SandboxStateHostMessage,
} from '../model/bridge-protocol.ts';

export interface SandboxUiFrameProps {
  readonly surface: SandboxUiSurfaceDef;
  readonly publicWorldState: JsonObject;
  readonly turn: number;
  readonly actors: Readonly<Record<string, CharacterDef>>;
  readonly onLocalAction: (input: Readonly<StoryLocalActionInput>) => Promise<void> | void;
  readonly onSendPrompt: (prompt: string) => Promise<void> | void;
  readonly defaultOpen?: boolean;
  readonly className?: string;
}

/**
 * Cross-origin-isolated Tier-1 Story UI sandbox (`<iframe sandbox="allow-scripts">`).
 * Strictly omits `allow-same-origin` so untrusted HTML/CSS/JS has an opaque `null` origin
 * and communicates exclusively through Zod-validated `postMessage` frames.
 */
export function SandboxUiFrame({
  surface,
  publicWorldState,
  turn,
  actors,
  onLocalAction,
  onSendPrompt,
  defaultOpen = true,
  className,
}: SandboxUiFrameProps) {
  const { l10n } = useLocalization();
  const [expanded, setExpanded] = useState(defaultOpen);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  const onLocalActionRef = useRef(onLocalAction);
  onLocalActionRef.current = onLocalAction;
  const onSendPromptRef = useRef(onSendPrompt);
  onSendPromptRef.current = onSendPrompt;

  const statePayloadRef = useRef<SandboxStateHostMessage>({
    type: 'virtualism:state',
    publicWorldState,
    turn,
    actors,
  });
  statePayloadRef.current = {
    type: 'virtualism:state',
    publicWorldState,
    turn,
    actors,
  };

  const composedSrcDoc = useMemo(() => composeSandboxSrcDoc(surface.html), [surface.html]);
  const heightPx = clampSandboxHeightPx(surface.heightPx);
  const resolvedTitle =
    surface.title !== undefined && surface.title.trim().length > 0
      ? surface.title.trim()
      : formatFluentMessage(l10n, 'sandbox-hud-default-title');

  const postCurrentState = useCallback((): void => {
    const targetWindow = iframeRef.current?.contentWindow;
    if (targetWindow === null || targetWindow === undefined) {
      return;
    }
    targetWindow.postMessage(statePayloadRef.current, '*');
  }, []);

  // Sync updated host state into the sandbox whenever public state, turn, or actors change.
  useEffect(() => {
    if (!expanded) {
      return;
    }
    postCurrentState();
  }, [expanded, publicWorldState, turn, actors, postCurrentState]);

  // Listen to inbound iframe bridge messages with strict source verification and Zod parsing.
  useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }
    const handleMessage = (event: MessageEvent): void => {
      const iframeWindow = iframeRef.current?.contentWindow;
      if (iframeWindow === null || iframeWindow === undefined || event.source !== iframeWindow) {
        return;
      }
      const parsed = parseSandboxInboundMessage(event.data);
      if (parsed === undefined) {
        return;
      }
      switch (parsed.type) {
        case 'virtualism:local-action':
          void onLocalActionRef.current({
            surfaceId: SANDBOX_HUD_SURFACE_ID,
            actionId: parsed.actionId,
            ...(parsed.stateMerge !== undefined ? { stateMerge: parsed.stateMerge } : {}),
            summaryForNextTurn: parsed.summaryForNextTurn,
          });
          return;
        case 'virtualism:prompt':
          void onSendPromptRef.current(parsed.prompt);
          return;
        default:
          assertNever(parsed);
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
    };
  }, []);

  return (
    <section
      data-sandbox-ui-frame="true"
      className={cn(
        'overflow-hidden rounded-xl border border-border-subtle bg-surface-panel shadow-xs',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2 border-b border-border-subtle bg-surface-elevated/60 px-3 py-1.5 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-semibold text-fg-primary">{resolvedTitle}</span>
          <Badge variant="muted" data-sandbox-isolated-badge="true" className="gap-1 text-[10px]">
            <Lock className="h-2.5 w-2.5 text-accent-primary" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'sandbox-hud-isolated-badge')}</span>
          </Badge>
        </div>

        <Button
          variant="ghost"
          size="icon"
          className="h-6 w-6 shrink-0"
          data-sandbox-ui-toggle="true"
          aria-expanded={expanded}
          aria-label={formatFluentAttribute(
            l10n,
            expanded ? 'sandbox-hud-collapse' : 'sandbox-hud-expand',
            'aria-label',
          )}
          title={formatFluentAttribute(
            l10n,
            expanded ? 'sandbox-hud-collapse' : 'sandbox-hud-expand',
            'title',
          )}
          onClick={() => setExpanded((prev) => !prev)}
        >
          {expanded ? (
            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </Button>
      </div>

      {expanded && (
        <iframe
          ref={iframeRef}
          title={resolvedTitle}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          srcDoc={composedSrcDoc}
          onLoad={postCurrentState}
          style={{ height: `${heightPx}px` }}
          className="block w-full border-0 bg-surface-canvas"
        />
      )}
    </section>
  );
}
