import { VIRTUALISM_RPC_SCHEMAS, type VirtualismRpcRegistryFace } from '@virtualism/shared';
import type { VirtualismBranchOrchestrator } from './branches.ts';

/**
 * Reversibly registers all Phase 2 session, branch, and diagnostics endpoints
 * onto `ctx.virtualismRpc` (`/virtualism` authenticated RPC channel).
 */
export function registerStateMechanicsRpcHandlers(
  rpc: VirtualismRpcRegistryFace,
  orchestrator: VirtualismBranchOrchestrator,
): () => void {
  const disposers: Array<() => void> = [
    rpc.register(
      'layers/previewStack',
      VIRTUALISM_RPC_SCHEMAS['layers/previewStack'].request,
      VIRTUALISM_RPC_SCHEMAS['layers/previewStack'].response,
      (req, signal) => orchestrator.previewLayerStack(req, signal),
    ),
    rpc.register(
      'triggers/probe',
      VIRTUALISM_RPC_SCHEMAS['triggers/probe'].request,
      VIRTUALISM_RPC_SCHEMAS['triggers/probe'].response,
      (req, signal) => orchestrator.probeTriggers(req, signal),
    ),
    rpc.register(
      'sessions/createFromLayers',
      VIRTUALISM_RPC_SCHEMAS['sessions/createFromLayers'].request,
      VIRTUALISM_RPC_SCHEMAS['sessions/createFromLayers'].response,
      (req, signal) => orchestrator.createFromLayers(req, signal),
    ),
    rpc.register(
      'sessions/createFromScenario',
      VIRTUALISM_RPC_SCHEMAS['sessions/createFromScenario'].request,
      VIRTUALISM_RPC_SCHEMAS['sessions/createFromScenario'].response,
      (req, signal) => orchestrator.createFromScenario(req, signal),
    ),
    rpc.register(
      'sessions/submitLocalAction',
      VIRTUALISM_RPC_SCHEMAS['sessions/submitLocalAction'].request,
      VIRTUALISM_RPC_SCHEMAS['sessions/submitLocalAction'].response,
      (req, signal) => orchestrator.submitLocalAction(req, signal),
    ),
    rpc.register(
      'branches/swipeTurn',
      VIRTUALISM_RPC_SCHEMAS['branches/swipeTurn'].request,
      VIRTUALISM_RPC_SCHEMAS['branches/swipeTurn'].response,
      (req, signal) => orchestrator.swipeTurn(req, signal),
    ),
    rpc.register(
      'branches/editAndForkTurn',
      VIRTUALISM_RPC_SCHEMAS['branches/editAndForkTurn'].request,
      VIRTUALISM_RPC_SCHEMAS['branches/editAndForkTurn'].response,
      (req, signal) => orchestrator.editAndForkTurn(req, signal),
    ),
    rpc.register(
      'branches/listSiblings',
      VIRTUALISM_RPC_SCHEMAS['branches/listSiblings'].request,
      VIRTUALISM_RPC_SCHEMAS['branches/listSiblings'].response,
      (req, signal) => orchestrator.listSiblings(req, signal),
    ),
    rpc.register(
      'diagnostics/turnCache',
      VIRTUALISM_RPC_SCHEMAS['diagnostics/turnCache'].request,
      VIRTUALISM_RPC_SCHEMAS['diagnostics/turnCache'].response,
      (req, signal) => orchestrator.diagnosticsTurnCache(req, signal),
    ),
    rpc.register(
      'models/setDefault',
      VIRTUALISM_RPC_SCHEMAS['models/setDefault'].request,
      VIRTUALISM_RPC_SCHEMAS['models/setDefault'].response,
      (req, signal) => orchestrator.setDefaultModel(req, signal),
    ),
  ];

  return () => {
    for (let i = disposers.length - 1; i >= 0; i -= 1) {
      disposers[i]?.();
    }
  };
}
