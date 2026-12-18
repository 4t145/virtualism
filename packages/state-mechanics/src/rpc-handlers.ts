import { VIRTUALISM_RPC_SCHEMAS, type VirtualismRpcRegistryFace } from '@virtualism/shared';
import type { VirtualismBranchOrchestrator } from './branches.ts';
import type { SandboxRuntime } from './sandbox.ts';
import type { VirtualismStudioAgent } from './studio-agent.ts';

/**
 * Reversibly registers Studio Agent session & workspace context endpoints
 * (`studio/createSession`, `studio/setWorkspaceContext`) onto `ctx.virtualismRpc`.
 */
export function registerStudioRpcHandlers(
  rpc: VirtualismRpcRegistryFace,
  studioAgent: VirtualismStudioAgent,
): () => void {
  const disposers: Array<() => void> = [
    rpc.register(
      'studio/createSession',
      VIRTUALISM_RPC_SCHEMAS['studio/createSession'].request,
      VIRTUALISM_RPC_SCHEMAS['studio/createSession'].response,
      (req, signal) => studioAgent.createSession(req, signal),
    ),
    rpc.register(
      'studio/setWorkspaceContext',
      VIRTUALISM_RPC_SCHEMAS['studio/setWorkspaceContext'].request,
      VIRTUALISM_RPC_SCHEMAS['studio/setWorkspaceContext'].response,
      (req, signal) => studioAgent.setWorkspaceContext(req, signal),
    ),
  ];

  return () => {
    for (let i = disposers.length - 1; i >= 0; i -= 1) {
      disposers[i]?.();
    }
  };
}

/**
 * Reversibly registers Tier-1 sandbox permissions and script test endpoints
 * (`sandbox/getPermissions`, `sandbox/setPermissions`, `sandbox/testScript`)
 * onto `ctx.virtualismRpc`.
 */
export function registerSandboxRpcHandlers(
  rpc: VirtualismRpcRegistryFace,
  sandbox: SandboxRuntime,
): () => void {
  const disposers: Array<() => void> = [
    rpc.register(
      'sandbox/getPermissions',
      VIRTUALISM_RPC_SCHEMAS['sandbox/getPermissions'].request,
      VIRTUALISM_RPC_SCHEMAS['sandbox/getPermissions'].response,
      (req, signal) => sandbox.handleGetPermissions(req, signal),
    ),
    rpc.register(
      'sandbox/setPermissions',
      VIRTUALISM_RPC_SCHEMAS['sandbox/setPermissions'].request,
      VIRTUALISM_RPC_SCHEMAS['sandbox/setPermissions'].response,
      (req, signal) => sandbox.handleSetPermissions(req, signal),
    ),
    rpc.register(
      'sandbox/testScript',
      VIRTUALISM_RPC_SCHEMAS['sandbox/testScript'].request,
      VIRTUALISM_RPC_SCHEMAS['sandbox/testScript'].response,
      (req, signal) => sandbox.handleTestScript(req, signal),
    ),
  ];

  return () => {
    for (let i = disposers.length - 1; i >= 0; i -= 1) {
      disposers[i]?.();
    }
  };
}

/**
 * Reversibly registers all Phase 2 session, branch, diagnostics, optional
 * Tier-1 sandbox, and Studio Agent endpoints onto `ctx.virtualismRpc`
 * (`/virtualism` authenticated RPC channel).
 */
export function registerStateMechanicsRpcHandlers(
  rpc: VirtualismRpcRegistryFace,
  orchestrator: VirtualismBranchOrchestrator,
  sandbox?: SandboxRuntime,
  studioAgent?: VirtualismStudioAgent,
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
      'sessions/getScenarioSyncStatus',
      VIRTUALISM_RPC_SCHEMAS['sessions/getScenarioSyncStatus'].request,
      VIRTUALISM_RPC_SCHEMAS['sessions/getScenarioSyncStatus'].response,
      (req, signal) => orchestrator.getScenarioSyncStatus(req, signal),
    ),
    rpc.register(
      'sessions/syncScenarioPrompt',
      VIRTUALISM_RPC_SCHEMAS['sessions/syncScenarioPrompt'].request,
      VIRTUALISM_RPC_SCHEMAS['sessions/syncScenarioPrompt'].response,
      (req, signal) => orchestrator.syncScenarioPrompt(req, signal),
    ),
    rpc.register(
      'sessions/regenerateStoryImage',
      VIRTUALISM_RPC_SCHEMAS['sessions/regenerateStoryImage'].request,
      VIRTUALISM_RPC_SCHEMAS['sessions/regenerateStoryImage'].response,
      (req, signal) => orchestrator.regenerateStoryImage(req, signal),
    ),
    rpc.register(
      'sessions/submitLocalAction',
      VIRTUALISM_RPC_SCHEMAS['sessions/submitLocalAction'].request,
      VIRTUALISM_RPC_SCHEMAS['sessions/submitLocalAction'].response,
      (req, signal) => orchestrator.submitLocalAction(req, signal),
    ),
    rpc.register(
      'sessions/listCatalogMeta',
      VIRTUALISM_RPC_SCHEMAS['sessions/listCatalogMeta'].request,
      VIRTUALISM_RPC_SCHEMAS['sessions/listCatalogMeta'].response,
      (req, signal) => orchestrator.listSessionCatalogMeta(req, signal),
    ),
    rpc.register(
      'sessions/updateCatalogMeta',
      VIRTUALISM_RPC_SCHEMAS['sessions/updateCatalogMeta'].request,
      VIRTUALISM_RPC_SCHEMAS['sessions/updateCatalogMeta'].response,
      (req, signal) => orchestrator.updateSessionCatalogMeta(req, signal),
    ),
    rpc.register(
      'sessions/delete',
      VIRTUALISM_RPC_SCHEMAS['sessions/delete'].request,
      VIRTUALISM_RPC_SCHEMAS['sessions/delete'].response,
      (req, signal) => orchestrator.deleteSessions(req, signal),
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
    rpc.register(
      'models/getGenerationParams',
      VIRTUALISM_RPC_SCHEMAS['models/getGenerationParams'].request,
      VIRTUALISM_RPC_SCHEMAS['models/getGenerationParams'].response,
      (req, signal) => orchestrator.getGenerationParams(req, signal),
    ),
    rpc.register(
      'models/setGenerationParams',
      VIRTUALISM_RPC_SCHEMAS['models/setGenerationParams'].request,
      VIRTUALISM_RPC_SCHEMAS['models/setGenerationParams'].response,
      (req, signal) => orchestrator.setGenerationParams(req, signal),
    ),
  ];

  if (sandbox !== undefined) {
    disposers.push(registerSandboxRpcHandlers(rpc, sandbox));
  }
  if (studioAgent !== undefined) {
    disposers.push(registerStudioRpcHandlers(rpc, studioAgent));
  }

  return () => {
    for (let i = disposers.length - 1; i >= 0; i -= 1) {
      disposers[i]?.();
    }
  };
}
