import type { LayerId, PendingCodeTrustSummary, PromptLayerDef } from '@virtualism/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTavernShell } from '../shared/ui.ts';
import { PromptLanesBoardWidget } from '../widgets/prompt-lanes-board.tsx';

/**
 * Unified Full-Height IDE Studio workspace: flush container hosting the 48px IDE bar,
 * collapsible Two-Section Resource Explorer, Project Layer Stack, and Spacious Content Canvas.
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
  const [catalogLoaded, setCatalogLoaded] = useState(false);
  // Preserves layers created/persisted while an initial `loadLayers` RPC is still in flight
  // (e.g. 1-click blank card creation triggered immediately on Studio mount).
  const persistedDuringLoadRef = useRef<Map<LayerId, PromptLayerDef>>(new Map());

  const loadLayers = useCallback(
    async (signal?: AbortSignal): Promise<void> => {
      setLoading(true);
      persistedDuringLoadRef.current.clear();
      try {
        const [layersRes, assetsRes] = await Promise.all([
          rpc.call('layers/list', {}, signal),
          rpc.call('assets/list', {}, signal),
        ]);

        if (signal?.aborted) {
          return;
        }

        if (assetsRes.ok) {
          setPendingCodeTrust(assetsRes.value.pendingCodeTrust);
        }

        const mergeInFlightPersisted = (
          loaded: readonly PromptLayerDef[],
        ): readonly PromptLayerDef[] => {
          if (persistedDuringLoadRef.current.size === 0) {
            return loaded;
          }
          const nextMap = new Map<LayerId, PromptLayerDef>();
          for (const layer of loaded) {
            nextMap.set(layer.id, layer);
          }
          for (const persisted of persistedDuringLoadRef.current.values()) {
            nextMap.set(persisted.id, persisted);
          }
          return [...nextMap.values()];
        };

        if (layersRes.ok && layersRes.value.layers.length > 0) {
          setLayers(mergeInFlightPersisted(layersRes.value.layers));
          return;
        }

        if (assetsRes.ok) {
          setLayers(mergeInFlightPersisted(assetsRes.value.layers));
        }
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
          setCatalogLoaded(true);
        }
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

  const handleLayersPersisted = useCallback((persisted: readonly PromptLayerDef[]): void => {
    for (const saved of persisted) {
      persistedDuringLoadRef.current.set(saved.id, saved);
    }
    setLayers((prev) => {
      const nextMap = new Map<LayerId, PromptLayerDef>();
      for (const layer of prev) {
        nextMap.set(layer.id, layer);
      }
      for (const saved of persisted) {
        nextMap.set(saved.id, saved);
      }
      return [...nextMap.values()];
    });
  }, []);

  const handleDeletedLayers = useCallback((deletedIds: readonly LayerId[]): void => {
    const removed = new Set<LayerId>(deletedIds);
    for (const id of deletedIds) {
      persistedDuringLoadRef.current.delete(id);
    }
    setLayers((prev) => prev.filter((layer) => !removed.has(layer.id)));
  }, []);

  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-surface-canvas text-fg-primary">
      <PromptLanesBoardWidget
        layers={layers}
        pendingCodeTrust={pendingCodeTrust}
        loadingCatalog={loading}
        catalogLoaded={catalogLoaded}
        onRefreshCatalog={() => {
          void loadLayers();
        }}
        {...(canvasIntent !== undefined ? { navigationIntent: canvasIntent } : {})}
        {...(canvasLayerStack !== undefined ? { initialEntryStack: canvasLayerStack } : {})}
        {...(canvasRecipeId !== undefined ? { initialRecipeId: canvasRecipeId } : {})}
        onLayersPersisted={handleLayersPersisted}
        onDeletedLayers={handleDeletedLayers}
        onLaunchSession={(sessionId) => {
          setActiveSessionId(sessionId);
          setActivePanel('chat');
        }}
      />
    </div>
  );
}
