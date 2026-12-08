import { Context } from '@deepseek-ai/cordis';
import { createUserMessage } from '@deepseek-ai/dsh-llm';
import {
  SESSION_FORMAT_VERSION,
  type SessionEvent,
  type SessionHeader,
  SessionId,
  SessionLogOffset,
  SessionSeq,
} from '@deepseek-ai/dsh-session';
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection';
import SessionStore, { appendPluginRecord, Session } from '@deepseek-ai/dsh-session-store';
import { PLUGIN_RECORD_TYPES, parseCharacterId, type RoomTurnPayload } from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import {
  createVirtualismRoomProjection,
  foldRoomProjectionEvents,
  INITIAL_ROOM_PROJECTION_STATE,
  parseRoomTurnPayload,
} from '../room-projection.ts';

function makeInMemorySession(id: SessionId): Session {
  const header: SessionHeader = Object.freeze({
    version: SESSION_FORMAT_VERSION,
    id,
    createdAt: 0,
    isSeeded: false,
  });
  const log: SessionEvent[] = [];
  const readonlyView = {
    header,
    inheritedEventCount: SessionLogOffset(0),
    get seq(): SessionLogOffset {
      return SessionLogOffset(log.length);
    },
    get isEmpty(): boolean {
      return log.length === 0;
    },
    async readEvents(): Promise<readonly SessionEvent[]> {
      return Object.freeze([...log]);
    },
    eventAt(seq: SessionSeq): SessionEvent | undefined {
      return log[seq];
    },
    snapshotEvents(): readonly SessionEvent[] {
      return Object.freeze([...log]);
    },
    evaluateState<S>(def: {
      readonly init: (h: SessionHeader, inherited: SessionLogOffset) => S;
      readonly apply: (s: S, e: SessionEvent) => S;
    }): S {
      let current = def.init(header, SessionLogOffset(0));
      for (const evt of log) {
        current = def.apply(current, evt);
      }
      return current;
    },
    async fork(): Promise<never> {
      throw new Error('unsupported');
    },
  };
  return Session.fromData(
    {
      header,
      inheritedEventCount: SessionLogOffset(0),
      get seq(): SessionLogOffset {
        return SessionLogOffset(log.length);
      },
      get isEmpty(): boolean {
        return log.length === 0;
      },
      readEvents: readonlyView.readEvents,
      eventAt: readonlyView.eventAt,
      snapshotEvents: readonlyView.snapshotEvents,
      evaluateState: readonlyView.evaluateState,
      fork: readonlyView.fork,
      append(events: readonly SessionEvent[]): void {
        log.push(...events);
      },
      async flush(): Promise<void> {
        // no-op
      },
      async close(): Promise<void> {
        // no-op
      },
      readonlyView() {
        return readonlyView;
      },
    },
    { mode: 'create' },
  );
}

describe('virtualismRoom projection', () => {
  it('folds plugin:virtualism/room-turn records and preserves Object.is on unrelated events', async () => {
    const ctx = new Context();
    await ctx.plugin(SessionStore).await();
    await ctx.plugin(SessionProjectionRegistry).await();

    const def = createVirtualismRoomProjection();
    const handle = await ctx.sessionProjections.register(def);

    const session = makeInMemorySession(SessionId('room-proj-1'));
    const detach = ctx.sessions.enter(session);
    ctx.sessions.announce(session);

    try {
      const initial = handle.stateOf(session);
      expect(Object.is(initial, INITIAL_ROOM_PROJECTION_STATE)).toBe(true);

      session.append('turn/start', { turn: 1 });
      session.append(
        'user/message',
        createUserMessage({
          content: [{ type: 'text', text: 'unrelated' }],
          source: { kind: 'user' },
        }),
        { surfaceOp: 'append' },
      );
      expect(Object.is(handle.stateOf(session), initial)).toBe(true);

      const elenaId = parseCharacterId('elena');
      const marcusId = parseCharacterId('marcus');
      const elenaSessionId = SessionId('actor-elena-1');
      const marcusSessionId = SessionId('actor-marcus-1');

      const turn1: RoomTurnPayload = {
        roomTurn: 1,
        entriesAdded: [
          {
            roomSeq: 1,
            roomTurn: 1,
            speakerKind: 'player',
            speakerId: 'player',
            markdown: 'Good evening, everyone.',
            visibility: 'public',
          },
          {
            roomSeq: 2,
            roomTurn: 1,
            speakerKind: 'actor',
            speakerId: elenaId,
            markdown: '<speech char="elena">Welcome to the clocktower.</speech>',
            visibility: 'public',
          },
        ],
        actorChildSessions: { [elenaId]: elenaSessionId },
        lastDeliveredRoomSeq: { [elenaId]: 2 },
        actorCheckpointSeqs: { [elenaId]: SessionSeq(4) },
      };

      appendPluginRecord(session, PLUGIN_RECORD_TYPES.roomTurn, turn1);
      const afterTurn1 = handle.stateOf(session);
      expect(afterTurn1.roomTurn).toBe(1);
      expect(afterTurn1.transcript).toHaveLength(2);
      expect(afterTurn1.actorChildSessions[elenaId]).toBe(elenaSessionId);
      expect(afterTurn1.lastDeliveredRoomSeq[elenaId]).toBe(2);
      expect(afterTurn1.actorCheckpointSeqs[elenaId]).toBe(SessionSeq(4));

      // Identical no-op update preserves Object.is reference.
      const wire1 = def.wire.view(afterTurn1);
      expect(wire1.roomTurn).toBe(1);
      expect(wire1.transcript).toHaveLength(2);
      expect(wire1.actorChildSessions).toEqual({ [elenaId]: elenaSessionId });

      // Host-only bookkeeping update (checkpoint seq bump, zero transcript change) preserves wire view Object.is.
      const bookkeepingOnly: RoomTurnPayload = {
        roomTurn: 1,
        entriesAdded: [],
        actorChildSessions: { [elenaId]: elenaSessionId },
        lastDeliveredRoomSeq: { [elenaId]: 2 },
        actorCheckpointSeqs: { [elenaId]: SessionSeq(6) },
      };
      appendPluginRecord(session, PLUGIN_RECORD_TYPES.roomTurn, bookkeepingOnly);
      const afterBookkeeping = handle.stateOf(session);
      expect(afterBookkeeping.actorCheckpointSeqs[elenaId]).toBe(SessionSeq(6));
      const wireAfterBookkeeping = def.wire.view(afterBookkeeping);
      expect(Object.is(wireAfterBookkeeping, wire1)).toBe(true);

      // Turn 2 with whisper preserves player's view of their own whisper cleanly.
      const turn2: RoomTurnPayload = {
        roomTurn: 2,
        entriesAdded: [
          {
            roomSeq: 3,
            roomTurn: 2,
            speakerKind: 'player',
            speakerId: 'player',
            markdown: 'Quietly check the lock.',
            visibility: { whisperTo: marcusId },
          },
          {
            roomSeq: 4,
            roomTurn: 2,
            speakerKind: 'actor',
            speakerId: marcusId,
            markdown: '<speech char="marcus">Understood, keeping it between us.</speech>',
            visibility: { whisperTo: marcusId },
          },
        ],
        actorChildSessions: { [elenaId]: elenaSessionId, [marcusId]: marcusSessionId },
        lastDeliveredRoomSeq: { [elenaId]: 2, [marcusId]: 4 },
        actorCheckpointSeqs: { [elenaId]: SessionSeq(6), [marcusId]: SessionSeq(5) },
      };
      appendPluginRecord(session, PLUGIN_RECORD_TYPES.roomTurn, turn2);

      const afterTurn2 = handle.stateOf(session);
      expect(afterTurn2.roomTurn).toBe(2);
      expect(afterTurn2.transcript).toHaveLength(4);
      expect(afterTurn2.transcript[2]?.visibility).toEqual({ whisperTo: marcusId });

      const wire2 = def.wire.view(afterTurn2);
      expect(Object.is(wire2, wire1)).toBe(false);
      expect(wire2.transcript).toHaveLength(4);
      expect(wire2.actorChildSessions[marcusId]).toBe(marcusSessionId);

      // foldRoomProjectionEvents honors maxRoomTurn cutoff for branch checkpoints.
      const events = await session.readEvents();
      const atTurn1 = foldRoomProjectionEvents(events, { maxRoomTurn: 1 });
      expect(atTurn1.roomTurn).toBe(1);
      expect(atTurn1.transcript).toHaveLength(2);
      expect(atTurn1.actorChildSessions[marcusId]).toBeUndefined();
      expect(atTurn1.actorCheckpointSeqs[elenaId]).toBe(SessionSeq(6));

      const atTurn0 = foldRoomProjectionEvents(events, { maxRoomTurn: 0 });
      expect(atTurn0.roomTurn).toBe(0);
      expect(atTurn0.transcript).toHaveLength(0);
      expect(atTurn0.actorChildSessions).toEqual({});
    } finally {
      detach();
    }
  });

  it('rejects malformed payloads safely without mutating projection state', () => {
    expect(parseRoomTurnPayload(null)).toBeUndefined();
    expect(parseRoomTurnPayload({ roomTurn: -1 })).toBeUndefined();
    expect(
      parseRoomTurnPayload({
        roomTurn: 1,
        entriesAdded: [],
        actorChildSessions: { 'INVALID ID!': 'sess-1' },
        lastDeliveredRoomSeq: {},
        actorCheckpointSeqs: {},
      }),
    ).toBeUndefined();
  });
});
