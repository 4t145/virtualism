import type { PendingCodeTrustSummary, PromptLayerDef } from '@virtualism/shared';
import { useCallback, useEffect, useState } from 'react';
import { useTavernShell } from '../shared/ui.ts';
import { PromptLanesBoardWidget } from '../widgets/prompt-lanes-board.tsx';

/**
 * Unified Full-Height IDE Studio workspace: flush container hosting the 48px IDE bar,
 * collapsible Left Resource Explorer, Compact Layer Structure Stack, and Spacious Content Canvas.
 */
export function CanvasPage() {
  const {
    rpc,
    setActiveSessionId,
    setActivePanel,
    canvasIntent,
    canvasLayerStack,
    canvasRecipeId,
  } = useTavernShell();
  const [layers, setLayers] = useState<readonly PromptLayerDef[]>([]);
  const [pendingCodeTrust, setPendingCodeTrust] = useState<readonly PendingCodeTrustSummary[]>([]);
  const [loading, setLoading] = useState(false);

  const loadLayers = useCallback(
    async (signal?: AbortSignal): Promise<void> => {
      setLoading(true);
      try {
        const [layersRes, assetsRes] = await Promise.all([
          rpc.call('layers/list', {}, signal),
          rpc.call('assets/list', {}, signal),
        ]);

        if (assetsRes.ok) {
          setPendingCodeTrust(assetsRes.value.pendingCodeTrust);
        }

        if (layersRes.ok && layersRes.value.layers.length > 0) {
          setLayers(layersRes.value.layers);
          return;
        }

        if (assetsRes.ok) {
          setLayers(assetsRes.value.layers);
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
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-surface-canvas text-fg-primary">
      <PromptLanesBoardWidget
        layers={layers}
        pendingCodeTrust={pendingCodeTrust}
        loadingCatalog={loading}
        onRefreshCatalog={() => {
          void loadLayers();
        }}
        {...(canvasIntent !== undefined ? { navigationIntent: canvasIntent } : {})}
        {...(canvasLayerStack !== undefined ? { initialEntryStack: canvasLayerStack } : {})}
        {...(canvasRecipeId !== undefined ? { initialRecipeId: canvasRecipeId } : {})}
        onSavedLayer={() => {
          void loadLayers();
        }}
        onDeletedLayer={() => {
          void loadLayers();
        }}
        onLaunchSession={(sessionId) => {
          setActiveSessionId(sessionId);
          setActivePanel('chat');
        }}
      />
    </div>
  );
}
