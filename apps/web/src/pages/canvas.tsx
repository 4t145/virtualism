import { useLocalization } from '@fluent/react';
import type { PromptLayerDef } from '@virtualism/shared';
import { RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { formatFluentMessage } from '../shared/i18n.ts';
import { Button, useTavernShell } from '../shared/ui.ts';
import {
  PromptLanesBoardWidget,
  synthesizeLayersFromLegacyAssets,
} from '../widgets/prompt-lanes-board.tsx';

/**
 * Prompt Observability workspace: exclusively owns the Three-Lane Layer Algebra Canvas
 * (homogeneous load-order stack, folded section/trigger provenance, emergent tool contract,
 * and live hybrid Trigger Probe). Conversation KV Cache observability lives exclusively
 * in `ChatPage`'s right inspector.
 */
export function CanvasPage() {
  const { l10n } = useLocalization();
  const { rpc, setActiveSessionId, setActivePanel, canvasLayerStack } = useTavernShell();
  const [layers, setLayers] = useState<readonly PromptLayerDef[]>([]);
  const [loading, setLoading] = useState(false);

  const loadLayers = useCallback(
    async (signal?: AbortSignal): Promise<void> => {
      setLoading(true);
      try {
        const layersRes = await rpc.call('layers/list', {}, signal);
        if (layersRes.ok && layersRes.value.layers.length > 0) {
          setLayers(layersRes.value.layers);
          return;
        }

        const assetsRes = await rpc.call('assets/list', {}, signal);
        if (assetsRes.ok) {
          if (assetsRes.value.layers !== undefined && assetsRes.value.layers.length > 0) {
            setLayers(assetsRes.value.layers);
          } else {
            setLayers(
              synthesizeLayersFromLegacyAssets({
                worlds: assetsRes.value.worlds,
                characters: assetsRes.value.characters,
                scenarios: assetsRes.value.scenarios,
                overlays: assetsRes.value.overlays,
              }),
            );
          }
        }
      } finally {
        setLoading(false);
      }
    },
    [rpc],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadLayers(controller.signal);
    return () => {
      controller.abort();
    };
  }, [loadLayers]);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-surface-canvas p-6 text-fg-primary">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-5">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-border-subtle pb-4">
          <div className="space-y-1">
            <h1 className="text-xl font-semibold tracking-tight text-fg-primary">
              {formatFluentMessage(l10n, 'canvas-title')}
            </h1>
            <p className="text-sm text-fg-secondary">
              {formatFluentMessage(l10n, 'canvas-subtitle')}
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            disabled={loading}
            onClick={() => {
              void loadLayers();
            }}
          >
            <RefreshCw
              className={loading ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'}
              aria-hidden="true"
            />
            <span>{formatFluentMessage(l10n, 'common-action-refresh')}</span>
          </Button>
        </header>

        <PromptLanesBoardWidget
          layers={layers}
          {...(canvasLayerStack !== undefined ? { initialEntryStack: canvasLayerStack } : {})}
          onSavedLayer={() => {
            void loadLayers();
          }}
          onLaunchSession={(sessionId) => {
            setActiveSessionId(sessionId);
            setActivePanel('chat');
          }}
        />
      </div>
    </div>
  );
}
