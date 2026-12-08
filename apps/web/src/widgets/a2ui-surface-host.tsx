import { useLocalization } from '@fluent/react';
import type { A2UISlot, A2UISurfaceSnapshot, A2UIUserAction } from '@virtualism/shared';
import { A2UISurfaceRenderer, formatA2UITurnActionPrompt } from '../entities/a2ui-surface.ts';
import { formatFluentMessage } from '../shared/i18n.ts';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  useTavernLiveSessionState,
  useTavernShell,
} from '../shared/ui.ts';

export interface A2UISurfaceHostProps {
  readonly slot: A2UISlot;
  readonly turn?: number;
}

function selectSurfacesForSlot(
  surfaces: Readonly<Record<string, A2UISurfaceSnapshot>>,
  slot: A2UISlot,
  turn?: number,
): readonly A2UISurfaceSnapshot[] {
  const matched: A2UISurfaceSnapshot[] = [];
  for (const surface of Object.values(surfaces)) {
    if (surface.slot !== slot) {
      continue;
    }
    if (slot === 'inline' && turn !== undefined && surface.anchorTurn !== turn) {
      continue;
    }
    matched.push(surface);
  }
  return matched;
}

/**
 * Slot-hosted A2UI runtime bridge mounting surfaces into:
 * - `tavern.message.inline` (`slot === 'inline'`, matching `anchorTurn`)
 * - `tavern.sidebar.right` (`slot === 'hud'`)
 * - `tavern.overlay.modal` (`slot === 'modal'`)
 */
export function A2UISurfaceHost({ slot, turn }: A2UISurfaceHostProps) {
  const { l10n } = useLocalization();
  const { a2ui, rpc } = useTavernShell();
  const { snapshot: liveSnap, bridge } = useTavernLiveSessionState();

  const matchingSurfaces = selectSurfacesForSlot(liveSnap.a2uiSurfaces, slot, turn);
  if (matchingSurfaces.length === 0) {
    return null;
  }

  const handleAction = (action: A2UIUserAction): void => {
    if (action.mode === 'local') {
      const sessionId = liveSnap.sessionId;
      if (sessionId === undefined) {
        return;
      }
      void rpc
        .call('sessions/submitLocalAction', {
          sessionId,
          surfaceId: action.surfaceId,
          actionId: action.actionId,
          ...(action.stateMerge !== undefined ? { stateMerge: action.stateMerge } : {}),
          summaryForNextTurn: action.summaryForNextTurn,
        })
        .then((res) => {
          if (res.ok) {
            bridge.syncSession(sessionId, res.value.publicWorldState, liveSnap.a2uiSurfaces);
          }
        });
      return;
    }

    const promptText = formatA2UITurnActionPrompt(action);
    void bridge.submitTurnPrompt(promptText);
  };

  if (slot === 'modal') {
    const activeModal = matchingSurfaces[0];
    if (activeModal === undefined) {
      return null;
    }
    return (
      <Dialog open>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{formatFluentMessage(l10n, 'a2ui-modal-title')}</DialogTitle>
          </DialogHeader>
          <A2UISurfaceRenderer
            surface={activeModal}
            publicWorldState={liveSnap.publicWorldState}
            catalog={a2ui}
            onDataModelChange={(surfaceId, nextModel) => {
              bridge.updateSurfaceDataModel(surfaceId, nextModel);
            }}
            onAction={handleAction}
          />
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <div className="space-y-3" data-a2ui-host-slot={slot}>
      {matchingSurfaces.map((surface) => (
        <A2UISurfaceRenderer
          key={surface.surfaceId}
          surface={surface}
          publicWorldState={liveSnap.publicWorldState}
          catalog={a2ui}
          onDataModelChange={(surfaceId, nextModel) => {
            bridge.updateSurfaceDataModel(surfaceId, nextModel);
          }}
          onAction={handleAction}
        />
      ))}
    </div>
  );
}
