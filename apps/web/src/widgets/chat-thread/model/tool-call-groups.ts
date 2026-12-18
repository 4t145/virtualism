import type { TurnToolInvocation } from '../../../entities/narrative-turn.ts';

export interface NarrativeToolCallStandaloneSegment {
  readonly kind: 'standalone';
  readonly call: Readonly<TurnToolInvocation>;
}

export interface NarrativeToolCallGroupSegment {
  readonly kind: 'group';
  readonly groupId: string;
  readonly calls: readonly Readonly<TurnToolInvocation>[];
  readonly runningCalls: readonly Readonly<TurnToolInvocation>[];
  readonly completedCount: number;
  readonly totalCount: number;
  readonly hasRunning: boolean;
}

export type NarrativeToolCallSegment =
  | NarrativeToolCallStandaloneSegment
  | NarrativeToolCallGroupSegment;

/**
 * Error tool invocations remain directly visible outside collapsed turn tool trays.
 */
export function isStandaloneNarrativeToolCall(call: Readonly<TurnToolInvocation>): boolean {
  return call.status === 'error';
}

/**
 * Pure React-free partitioner splitting a narrative turn's tool invocations into standalone items
 * (singletons and errors) and contiguous collapsible batches (`>= 2` non-error calls).
 */
export function partitionNarrativeToolCalls(
  turnNumber: number,
  toolCalls: readonly Readonly<TurnToolInvocation>[],
): readonly NarrativeToolCallSegment[] {
  const segments: NarrativeToolCallSegment[] = [];
  let pendingBatch: Readonly<TurnToolInvocation>[] = [];

  const flushBatch = (): void => {
    if (pendingBatch.length === 0) {
      return;
    }
    const firstCall = pendingBatch[0];
    if (firstCall === undefined) {
      pendingBatch = [];
      return;
    }
    if (pendingBatch.length === 1) {
      segments.push({ kind: 'standalone', call: firstCall });
    } else {
      const calls = pendingBatch;
      const runningCalls = calls.filter((call) => call.status === 'running');
      segments.push({
        kind: 'group',
        groupId: `turn-${turnNumber}:${firstCall.callId}`,
        calls,
        runningCalls,
        completedCount: calls.length - runningCalls.length,
        totalCount: calls.length,
        hasRunning: runningCalls.length > 0,
      });
    }
    pendingBatch = [];
  };

  for (const call of toolCalls) {
    if (isStandaloneNarrativeToolCall(call)) {
      flushBatch();
      segments.push({ kind: 'standalone', call });
    } else {
      pendingBatch.push(call);
    }
  }
  flushBatch();

  return segments;
}
