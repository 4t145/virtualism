import type { SessionId, VirtualismRpcResponse } from '@virtualism/shared';
import type { TavernRpcClient, VirtualismRpcCallResult } from '../../../shared/rpc-client.ts';

export type BranchSiblingsResponse = VirtualismRpcResponse<'branches/listSiblings'>;
export type BranchForkResponse = VirtualismRpcResponse<'branches/swipeTurn'>;

export interface BranchRpcAdapter {
  listSiblings(
    sessionId: SessionId,
    turn: number,
    signal?: AbortSignal,
  ): Promise<VirtualismRpcCallResult<BranchSiblingsResponse>>;
  swipeTurn(
    sessionId: SessionId,
    turn: number,
    signal?: AbortSignal,
  ): Promise<VirtualismRpcCallResult<BranchForkResponse>>;
  editAndForkTurn(
    sessionId: SessionId,
    turn: number,
    editedPrompt: string,
    signal?: AbortSignal,
  ): Promise<VirtualismRpcCallResult<BranchForkResponse>>;
}

export function createBranchRpcAdapter(rpc: TavernRpcClient): BranchRpcAdapter {
  return {
    listSiblings(sessionId, turn, signal) {
      return rpc.call('branches/listSiblings', { sessionId, turn }, signal);
    },
    swipeTurn(sessionId, turn, signal) {
      return rpc.call('branches/swipeTurn', { sessionId, turn }, signal);
    },
    editAndForkTurn(sessionId, turn, editedPrompt, signal) {
      return rpc.call('branches/editAndForkTurn', { sessionId, turn, editedPrompt }, signal);
    },
  };
}
