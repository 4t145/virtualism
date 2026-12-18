import type { SessionId } from '@virtualism/shared';

export interface StageContinuityState {
  readonly sessionId: SessionId | undefined;
  readonly continuityKey?: string;
  readonly isBranchContinuation: boolean;
  readonly epoch: number;
}

export interface PendingBranchContinuation {
  readonly fromSessionId: SessionId;
  readonly toSessionId: SessionId;
}

export function createInitialStageContinuity(
  sessionId: SessionId | undefined,
): StageContinuityState {
  return {
    sessionId,
    ...(sessionId !== undefined ? { continuityKey: `stage:0:${sessionId}` } : {}),
    isBranchContinuation: false,
    epoch: 0,
  };
}

/**
 * Resolves the next stage continuity state synchronously during render so in-tree branch
 * transitions (`regenerateTurn`, `editAndForkTurn`, `switchBranch`) preserve a stable
 * `continuityKey` and remain idempotent under React StrictMode double-invocations.
 * Unrelated session switches always increment `epoch` and rotate `continuityKey`.
 */
export function resolveNextStageContinuity(
  current: Readonly<StageContinuityState>,
  nextSessionId: SessionId | undefined,
  pendingBranch: Readonly<PendingBranchContinuation> | null,
): StageContinuityState {
  if (current.sessionId === nextSessionId) {
    return current;
  }

  if (nextSessionId === undefined) {
    return {
      sessionId: undefined,
      isBranchContinuation: false,
      epoch: current.epoch + 1,
    };
  }

  const matchesPendingBranch =
    pendingBranch !== null &&
    current.sessionId !== undefined &&
    current.continuityKey !== undefined &&
    pendingBranch.fromSessionId === current.sessionId &&
    pendingBranch.toSessionId === nextSessionId;

  if (matchesPendingBranch) {
    return {
      sessionId: nextSessionId,
      continuityKey: current.continuityKey,
      isBranchContinuation: true,
      epoch: current.epoch,
    };
  }

  const nextEpoch = current.epoch + 1;
  return {
    sessionId: nextSessionId,
    continuityKey: `stage:${nextEpoch}:${nextSessionId}`,
    isBranchContinuation: false,
    epoch: nextEpoch,
  };
}
