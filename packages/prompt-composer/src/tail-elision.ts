import {
  createMessage,
  createUserMessage,
  type SystemMessage,
  type UserMessage,
} from '@deepseek-ai/dsh-llm';
import type { Session, SessionSeq } from '@deepseek-ai/dsh-session';
import '@virtualism/shared';

export interface TrackedEphemeralTail {
  readonly seq: SessionSeq;
  readonly turn: number;
}

export interface ElideEphemeralTailsOptions {
  /** Elides every active tail whose `tail.turn < beforeTurnExclusive`. */
  readonly beforeTurnExclusive: number;
  /** Currently open turn inside which the V4 `system/message` replacement is logged. */
  readonly openTurn: number;
  /** Currently open step inside which the V4 `system/message` replacement is logged. */
  readonly openStep: number;
}

/**
 * Constructs a tagged Tier 2 ephemeral tail `UserMessage` appended after the
 * player's prompt in `agent/pre-step` (`step === 1`).
 */
export function createEphemeralTailMessage(turn: number, xmlContent: string): UserMessage {
  return createUserMessage({
    content: [{ type: 'text', text: xmlContent }],
    source: {
      kind: 'virtualism:ephemeral-tail',
      turn,
    },
  });
}

/**
 * Constructs an empty-content `system/message` carrying `source.sections: []` (with
 * `reset` omitted). This simultaneously guarantees:
 * 1. `session.deriveEventMessage()` returns `null` (completely removed from model messages);
 * 2. `dsh-system-prompt`'s `sectionAdmissionsDefinition` hits its no-op branch so
 *    `needsRebuild` stays `false` and node 0 (Tier 0) is never rewritten.
 */
export function createElisionSystemMessage(): SystemMessage {
  return createMessage({
    role: 'system',
    content: [],
    source: {
      kind: 'system-prompt',
      sections: [],
    },
  });
}

/**
 * Replaces tracked ephemeral tail `user/message` surface nodes with empty no-op
 * `system/message` replacements inside an already-opened V4 step (`step/start` emitted).
 *
 * Returns the sequence numbers of the replacement events appended.
 */
export function elideTrackedEphemeralTailsInOpenStep(
  session: Session,
  activeTails: readonly TrackedEphemeralTail[],
  options: Readonly<ElideEphemeralTailsOptions>,
): readonly SessionSeq[] {
  const surfaceNodeSet = new Set(session.surface.nodes);
  const replacementSeqs: SessionSeq[] = [];

  for (const tail of activeTails) {
    if (tail.turn >= options.beforeTurnExclusive) {
      continue;
    }
    if (!surfaceNodeSet.has(tail.seq)) {
      continue;
    }
    const appended = session.append(
      'system/message',
      {
        turn: options.openTurn,
        step: options.openStep,
        message: createElisionSystemMessage(),
      },
      {
        surfaceOp: { op: 'replace', startSeq: tail.seq, endSeq: tail.seq },
        sourceEventSeqs: [tail.seq],
      },
    );
    replacementSeqs.push(appended.seq);
  }

  return replacementSeqs;
}
