import {
  isCompactCheckpointSource,
  toolPairingBalancedAfter,
  toolPairingBalancedBefore,
} from '@deepseek-ai/dsh-compaction';
import type { Session, SessionEvent, SessionSeq } from '@deepseek-ai/dsh-session';
import '@virtualism/shared';

export const DEFAULT_KEEP_RECENT_TURNS = 6;

export interface SelectedCompactionRange {
  readonly start: SessionSeq;
  readonly end: SessionSeq;
  readonly startIdx: number;
  readonly endIdx: number;
  readonly shadowedSeqs: readonly SessionSeq[];
}

export interface SelectRangeOptions {
  /** Number of most recent closed conversation turns preserved verbatim (default: 6). */
  readonly keepRecentTurns?: number;
}

export interface SessionCompactionEntryState {
  readonly openTurn: number | null;
  readonly unmatchedCompactionStart:
    | Extract<SessionEvent, { type: 'compaction/start' }>
    | undefined;
  readonly latestEndSeedSeq: SessionSeq | undefined;
  readonly eventBySeq: ReadonlyMap<SessionSeq, SessionEvent>;
  readonly turnBySeq: ReadonlyMap<SessionSeq, number>;
}

/**
 * Tests whether an event is a Virtualism Tier 2 ephemeral tail message (`virtualism:ephemeral-tail`).
 */
export function isEphemeralTailEvent(event: SessionEvent | undefined): boolean {
  return (
    event !== undefined &&
    event.type === 'user/message' &&
    event.data.source.kind === 'virtualism:ephemeral-tail'
  );
}

/**
 * Tests whether surface node 0 is the permanently protected system prompt (`virtualism:tier0`).
 */
export function isProtectedSystemHead(event: SessionEvent | undefined): boolean {
  return event !== undefined && event.type === 'system/message';
}

/**
 * Inspects a session's event log in a single pass to map every event to its turn, locate any
 * currently open turn, and check the durable `compaction/start` / `compaction/end` lock state.
 */
export function inspectSessionCompactionState(
  events: readonly SessionEvent[],
): SessionCompactionEntryState {
  const eventBySeq = new Map<SessionSeq, SessionEvent>();
  const turnBySeq = new Map<SessionSeq, number>();

  let currentTurn = 0;
  let openTurn: number | null = null;
  let unmatchedCompactionStart: Extract<SessionEvent, { type: 'compaction/start' }> | undefined;
  let latestEndSeedSeq: SessionSeq | undefined;

  for (const event of events) {
    eventBySeq.set(event.seq, event);

    if (event.type === 'session/end-seed') {
      latestEndSeedSeq = event.seq;
    } else if (event.type === 'compaction/start') {
      unmatchedCompactionStart = event;
    } else if (event.type === 'compaction/end') {
      unmatchedCompactionStart = undefined;
    } else if (event.type === 'turn/start') {
      currentTurn = event.data.turn;
      openTurn = event.data.turn;
      turnBySeq.set(event.seq, currentTurn);
    } else if (event.type === 'turn/end') {
      turnBySeq.set(event.seq, event.data.turn);
      openTurn = null;
    } else if (event.type === 'assistant/message') {
      turnBySeq.set(event.seq, event.data.turn);
    } else if (event.type === 'user/message') {
      if (event.data.source.kind === 'virtualism:ephemeral-tail') {
        turnBySeq.set(event.seq, event.data.source.turn);
      } else if (isCompactCheckpointSource(event.data.source)) {
        // Prior summary checkpoint sits before live turns and may be re-merged into newer summaries.
        turnBySeq.set(event.seq, 0);
      } else {
        turnBySeq.set(event.seq, currentTurn);
      }
    } else if (event.type === 'system/message') {
      if (
        event.surfaceOp !== 'append' &&
        event.surfaceOp.op === 'replace' &&
        event.data.message.content.length === 0
      ) {
        // Guard 2 replaces an earlier turn's ephemeral tail in place during the next turn;
        // preserve the replaced node's original turn so compaction never cuts mid-turn.
        turnBySeq.set(event.seq, turnBySeq.get(event.surfaceOp.startSeq) ?? 0);
      } else {
        turnBySeq.set(event.seq, currentTurn);
      }
    } else {
      turnBySeq.set(event.seq, currentTurn);
    }
  }

  return {
    openTurn,
    unmatchedCompactionStart,
    latestEndSeedSeq,
    eventBySeq,
    turnBySeq,
  };
}

function isSolePriorCheckpoint(
  surfaceNodes: readonly SessionSeq[],
  startIdx: number,
  endIdx: number,
  eventBySeq: ReadonlyMap<SessionSeq, SessionEvent>,
): boolean {
  if (startIdx !== endIdx) {
    return false;
  }
  const soleSeq = surfaceNodes[startIdx];
  if (soleSeq === undefined) {
    return false;
  }
  const event = eventBySeq.get(soleSeq);
  return (
    event !== undefined &&
    event.type === 'user/message' &&
    isCompactCheckpointSource(event.data.source)
  );
}

/**
 * Selects the oldest contiguous closed-turn surface span `[start, end]` eligible for literary
 * compaction while strictly enforcing Virtualism's four safety invariants:
 * 1. Permanently protects surface node `0` (`virtualism:tier0` / leading `system/message`).
 * 2. Skips any currently open turn and any trailing un-elided `virtualism:ephemeral-tail` nodes.
 * 3. Preserves the most recent `keepRecentTurns` closed turns verbatim (default `6`).
 * 4. Guarantees 100% balanced `tool/call` and `tool/result` pairing at both cuts.
 */
export async function selectLiteraryCompactionRange(
  session: Session,
  options?: Readonly<SelectRangeOptions>,
): Promise<SelectedCompactionRange | null> {
  const surfaceNodes = session.surface.nodes;
  if (surfaceNodes.length === 0) {
    return null;
  }

  const events = await session.readEvents();
  const state = inspectSessionCompactionState(events);

  const headSeq = surfaceNodes[0];
  const firstIdx =
    headSeq !== undefined && isProtectedSystemHead(state.eventBySeq.get(headSeq)) ? 1 : 0;
  if (firstIdx >= surfaceNodes.length) {
    return null;
  }

  // Exclude trailing nodes belonging to any currently open turn or un-elided ephemeral tail.
  let maxEndIdx = surfaceNodes.length - 1;
  while (maxEndIdx >= firstIdx) {
    const seq = surfaceNodes[maxEndIdx];
    if (seq === undefined) {
      maxEndIdx -= 1;
      continue;
    }
    const event = state.eventBySeq.get(seq);
    const turn = state.turnBySeq.get(seq) ?? 0;
    if (isEphemeralTailEvent(event) || (state.openTurn !== null && turn === state.openTurn)) {
      maxEndIdx -= 1;
      continue;
    }
    break;
  }

  if (maxEndIdx < firstIdx) {
    return null;
  }

  // Collect distinct positive closed turns within [firstIdx..maxEndIdx].
  const closedTurnSet = new Set<number>();
  for (let i = firstIdx; i <= maxEndIdx; i += 1) {
    const seq = surfaceNodes[i];
    if (seq === undefined) {
      continue;
    }
    const turn = state.turnBySeq.get(seq) ?? 0;
    if (turn > 0 && turn !== state.openTurn) {
      closedTurnSet.add(turn);
    }
  }
  const closedTurns = [...closedTurnSet].sort((a, b) => a - b);

  const keepRecentTurns = Math.max(
    0,
    Math.trunc(options?.keepRecentTurns ?? DEFAULT_KEEP_RECENT_TURNS),
  );

  let endIdx = maxEndIdx;
  if (keepRecentTurns > 0) {
    if (closedTurns.length <= keepRecentTurns) {
      return null;
    }
    const firstKeptTurn = closedTurns[closedTurns.length - keepRecentTurns];
    if (firstKeptTurn === undefined) {
      return null;
    }
    let keepFromIdx = maxEndIdx + 1;
    for (let i = firstIdx; i <= maxEndIdx; i += 1) {
      const seq = surfaceNodes[i];
      if (seq === undefined) {
        continue;
      }
      const turn = state.turnBySeq.get(seq) ?? 0;
      if (turn >= firstKeptTurn) {
        keepFromIdx = i;
        break;
      }
    }
    endIdx = keepFromIdx - 1;
  }

  if (endIdx < firstIdx) {
    return null;
  }

  // Ensure start cut is tool-pairing balanced (normally already balanced at firstIdx).
  let startIdx = firstIdx;
  while (startIdx <= endIdx) {
    const startSeq = surfaceNodes[startIdx];
    if (startSeq !== undefined && toolPairingBalancedBefore(session, startSeq)) {
      break;
    }
    startIdx += 1;
  }

  // Ensure end cut is tool-pairing balanced and skips any trailing un-elided ephemeral tail.
  while (endIdx >= startIdx) {
    const endSeq = surfaceNodes[endIdx];
    if (endSeq === undefined) {
      endIdx -= 1;
      continue;
    }
    if (isEphemeralTailEvent(state.eventBySeq.get(endSeq))) {
      endIdx -= 1;
      continue;
    }
    if (toolPairingBalancedAfter(session, endSeq)) {
      break;
    }
    endIdx -= 1;
  }

  if (endIdx < startIdx) {
    return null;
  }

  if (isSolePriorCheckpoint(surfaceNodes, startIdx, endIdx, state.eventBySeq)) {
    return null;
  }

  const start = surfaceNodes[startIdx];
  const end = surfaceNodes[endIdx];
  if (start === undefined || end === undefined) {
    return null;
  }

  return {
    start,
    end,
    startIdx,
    endIdx,
    shadowedSeqs: surfaceNodes.slice(startIdx, endIdx + 1),
  };
}

/**
 * Validates an explicit surface-position span `[start, end]` for `compactRegion`, rejecting
 * missing, reversed, node-0-including, or tool-pairing-unbalanced ranges.
 */
export async function validateLiteraryCompactionRegion(
  session: Session,
  start: SessionSeq,
  end: SessionSeq,
): Promise<SelectedCompactionRange> {
  const nodes = session.surface.nodes;
  const startIdx = nodes.indexOf(start);
  const endIdx = nodes.indexOf(end);
  if (startIdx === -1) {
    throw new Error(`compactRegion: start seq ${start} not found in surface`);
  }
  if (endIdx === -1) {
    throw new Error(`compactRegion: end seq ${end} not found in surface`);
  }
  if (startIdx > endIdx) {
    throw new Error(
      `compactRegion: start seq ${start} (position ${startIdx}) is after end seq ${end} (position ${endIdx}) on the surface`,
    );
  }

  const events = await session.readEvents();
  const state = inspectSessionCompactionState(events);
  const headSeq = nodes[0];
  if (
    startIdx === 0 &&
    headSeq !== undefined &&
    isProtectedSystemHead(state.eventBySeq.get(headSeq))
  ) {
    throw new Error(
      'compactRegion: the selected range includes the protected initial system message (virtualism:tier0)',
    );
  }
  if (!toolPairingBalancedBefore(session, start)) {
    throw new Error(
      `compactRegion: start seq ${start} is not a balanced boundary (would split a step's tool-call/result pair)`,
    );
  }
  if (!toolPairingBalancedAfter(session, end)) {
    throw new Error(
      `compactRegion: end seq ${end} is not a balanced boundary (would split a step, or the step is still open)`,
    );
  }

  return {
    start,
    end,
    startIdx,
    endIdx,
    shadowedSeqs: nodes.slice(startIdx, endIdx + 1),
  };
}
