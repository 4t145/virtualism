import {
  formatCasAssetUri,
  type NarrativeSegment,
  PLUGIN_RECORD_TYPES,
  parseCasSha256,
  parseCharacterId,
  parseScenarioId,
  type RoomTurnPayload,
  type ScenarioLockPayload,
  SessionId,
  SessionSeq,
} from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import { createTurnStreamStore } from './model/turn-stream-store.ts';

const SAMPLE_SHA = parseCasSha256('a'.repeat(64));

describe('entities/narrative-turn turn-stream-store', () => {
  it('hydrates Turn 0 opening scene and skips virtualism:ephemeral-tail user messages', () => {
    const store = createTurnStreamStore();
    const elenaId = parseCharacterId('elena');
    const openingSegments: readonly NarrativeSegment[] = [
      { kind: 'narration', id: 'seg-0', markdown: 'Rain drums on the tavern eaves.', closed: true },
      {
        kind: 'speech',
        id: 'seg-1',
        characterId: elenaId,
        attributes: { emotion: 'warm' },
        markdown: 'Welcome back, traveler.',
        closed: true,
      },
    ];

    const lockPayload: ScenarioLockPayload = {
      schemaVersion: 1,
      scenarioId: parseScenarioId('lantern-inn'),
      compiledTier0: '<narrative_protocol/>',
      characterSnapshots: {
        [elenaId]: {
          id: elenaId,
          version: '1.0.0',
          name: 'Elena',
          persona: { coreIdentity: 'Innkeeper' },
          presentation: {
            avatar: formatCasAssetUri(SAMPLE_SHA),
            accentHue: 28,
          },
        },
      },
      initialWorldState: {},
      selectedOpening: {
        id: 'rainy-evening',
        title: 'Rainy Evening',
        segments: openingSegments,
      },
      mode: 'dm',
      tailPlacement: 'after-user',
    };

    store.applyEvents([
      { type: PLUGIN_RECORD_TYPES.scenarioLock, seq: 0, time: 1000, data: lockPayload },
      { type: 'turn/start', seq: 1, time: 1100, data: { turn: 1 } },
      {
        type: 'user/message',
        seq: 2,
        time: 1101,
        data: {
          role: 'user',
          content: [{ type: 'text', text: 'I shake off my cloak and order hot cider.' }],
          source: { kind: 'user' },
        },
      },
      {
        type: 'user/message',
        seq: 3,
        time: 1102,
        data: {
          role: 'user',
          content: [{ type: 'text', text: '<ephemeral_context turn="1">...</ephemeral_context>' }],
          source: { kind: 'virtualism:ephemeral-tail', turn: 1 },
        },
      },
    ]);

    const snap = store.getSnapshot();
    expect(snap.characters[elenaId]?.name).toBe('Elena');
    expect(snap.turns).toHaveLength(2);
    expect(snap.turns[0]?.turn).toBe(0);
    expect(snap.turns[0]?.openingTitle).toBe('Rainy Evening');
    expect(snap.turns[0]?.segments).toHaveLength(2);
    expect(snap.turns[1]?.turn).toBe(1);
    expect(snap.turns[1]?.userText).toBe('I shake off my cloak and order hot cider.');
  });

  it('folds live streaming XML chunks and settles cleanly on assistant/message without duplication', () => {
    const store = createTurnStreamStore();
    store.applyEvent({ type: 'turn/start', seq: 1, data: { turn: 1 } });

    // Stream reasoning and XML text across arbitrary chunk boundaries
    const liveChunks = [
      { type: 'reasoning-delta', index: 0, text: 'Check Elena mood.' },
      { type: 'text-delta', index: 1, text: '<narra' },
      { type: 'text-delta', index: 1, text: 'tion>Steam rises ' },
      {
        type: 'text-delta',
        index: 1,
        text: 'from the mug.</narration><speech char="elena" emotion="curious">Where ',
      },
      { type: 'text-delta', index: 1, text: 'did you find that brass key?</speech>' },
    ];

    for (const chunk of liveChunks) {
      store.applyEvent({
        type: 'assistant/live-chunk',
        data: { turn: 1, step: 1, attemptId: 'att-1', chunk },
      });
    }

    const streamingTurn = store.getSnapshot().turns[0];
    expect(streamingTurn?.status).toBe('streaming');
    expect(streamingTurn?.reasoning[0]?.text).toBe('Check Elena mood.');
    expect(streamingTurn?.reasoning[0]?.streaming).toBe(true);
    expect(streamingTurn?.segments).toHaveLength(2);
    expect(streamingTurn?.segments[0]?.kind).toBe('narration');
    expect(streamingTurn?.segments[1]?.kind).toBe('speech');

    // Settle durable assistant/message + tool/call + tool/result + turn/end
    store.applyEvents([
      {
        type: 'assistant/message',
        seq: 4,
        data: {
          turn: 1,
          step: 1,
          message: {
            role: 'assistant',
            content: [
              { type: 'reasoning', text: 'Check Elena mood.' },
              {
                type: 'text',
                text: '<narration>Steam rises from the mug.</narration><speech char="elena" emotion="curious">Where did you find that brass key?</speech>',
              },
              {
                type: 'tool-call',
                id: 'call-dice-1',
                name: 'resolve_mechanic',
                arguments: '{"mechanicId":"dice_check","params":{"dc":12}}',
              },
            ],
          },
          stream: [],
        },
      },
      {
        type: 'tool/result',
        seq: 5,
        data: {
          turn: 1,
          step: 1,
          message: {
            role: 'tool',
            source: { kind: 'tool', callId: 'call-dice-1' },
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  mechanicId: 'dice_check',
                  ok: true,
                  rolls: [16],
                  total: 18,
                  dc: 12,
                  outcome: 'success',
                }),
              },
            ],
          },
        },
      },
      { type: 'turn/end', seq: 6, data: { turn: 1, reason: { kind: 'completed' } } },
    ]);

    const finalTurn = store.getSnapshot().turns[0];
    expect(finalTurn?.status).toBe('completed');
    expect(finalTurn?.segments).toHaveLength(2);
    expect(finalTurn?.reasoning[0]?.streaming).toBe(false);
    expect(finalTurn?.toolCalls).toHaveLength(1);
    expect(finalTurn?.toolCalls[0]?.status).toBe('success');
  });

  it('folds plugin:virtualism/room-turn entries preserving public and private whisper visibility', () => {
    const store = createTurnStreamStore();
    const elenaId = parseCharacterId('elena');
    const elenaChildId = SessionId('sess-child-elena');

    const roomPayload: RoomTurnPayload = {
      roomTurn: 1,
      entriesAdded: [
        {
          roomSeq: 1,
          roomTurn: 1,
          speakerKind: 'player',
          speakerId: 'player',
          markdown: 'Keep the vault key hidden from Marcus.',
          visibility: { whisperTo: elenaId },
        },
        {
          roomSeq: 2,
          roomTurn: 1,
          speakerKind: 'actor',
          speakerId: elenaId,
          markdown: 'Understood. He suspects nothing.',
          visibility: { whisperTo: elenaId },
        },
      ],
      actorChildSessions: { [elenaId]: elenaChildId },
      lastDeliveredRoomSeq: { [elenaId]: 2 },
      actorCheckpointSeqs: { [elenaId]: SessionSeq(4) },
    };

    store.applyEvent({ type: PLUGIN_RECORD_TYPES.roomTurn, seq: 1, time: 2000, data: roomPayload });
    const snap = store.getSnapshot();
    expect(snap.mode).toBe('multi-agent');
    expect(snap.actorChildSessions[elenaId]).toBe(elenaChildId);
    expect(snap.turns[0]?.roomEntries).toHaveLength(2);
    expect(snap.turns[0]?.roomEntries[0]?.visibility).toEqual({ whisperTo: elenaId });
  });

  it('tracks Phase 5 natural Markdown companion metadata (dramaXmlEnabled=false, zero tools, single-actor title)', () => {
    const store = createTurnStreamStore();
    const linWanId = parseCharacterId('lin-wan');

    const lockPayload: ScenarioLockPayload = {
      schemaVersion: 1,
      scenarioId: parseScenarioId('lin-wan-companion'),
      compiledTier0: 'You are Lin Wan.',
      characterSnapshots: {
        [linWanId]: {
          id: linWanId,
          version: '1.0.0',
          name: 'Lin Wan',
          persona: { coreIdentity: 'Warm late-night friend' },
          presentation: { avatar: formatCasAssetUri(SAMPLE_SHA), accentHue: 24 },
        },
      },
      initialWorldState: {},
      capabilities: {},
      hasStateTracking: false,
      activeToolNames: [],
      mode: 'dm',
      tailPlacement: 'after-user',
    };

    store.applyEvent({
      type: PLUGIN_RECORD_TYPES.scenarioLock,
      seq: 0,
      time: 1000,
      data: lockPayload,
    });
    const snap = store.getSnapshot();
    expect(snap.dramaXmlEnabled).toBe(false);
    expect(snap.hasStateTracking).toBe(false);
    expect(snap.activeToolNames).toEqual([]);
    expect(snap.worldTitle).toBe('Lin Wan');
  });

  it('folds XML tool/result content with lossless structured data.meta while preserving message.meta and legacy JSON fallbacks', () => {
    const store = createTurnStreamStore();

    const diceMeta = {
      mechanicId: 'dice_check',
      ok: true,
      rolls: [17, 8],
      keptRolls: [17],
      total: 21,
      dc: 14,
      modifier: 4,
      outcome: 'success',
      mode: 'advantage',
    };
    const commitMeta = {
      ok: true,
      updatedKeys: ['phase', 'dossiers'],
      notes: ['clamped:depth'],
      awaitingNarrative: true,
      instruction: 'Live UI & public world state updated synchronously.',
    };
    const legacyMeta = {
      mechanicId: 'reveal_secret',
      ok: true,
      secretPath: 'secrets.vaultCode',
      unlocked: true,
      value: 'VAULT-9',
    };

    store.applyEvents([
      { type: 'turn/start', seq: 1, data: { turn: 1 } },
      {
        type: 'tool/call',
        seq: 2,
        data: {
          turn: 1,
          step: 1,
          callId: 'call-xml-dice',
          name: 'resolve_mechanic',
          arguments: '{"mechanicId":"dice_check","params":{"dc":14,"mode":"advantage"}}',
        },
      },
      {
        type: 'tool/result',
        seq: 3,
        data: {
          turn: 1,
          step: 1,
          message: {
            role: 'tool',
            source: { kind: 'tool', callId: 'call-xml-dice' },
            content: [
              {
                type: 'text',
                text: '<mechanic_result id="dice_check" status="ok" total="21" rolls="17, 8" modifier="4" dc="14" outcome="success" mode="advantage" />',
              },
            ],
          },
          meta: diceMeta,
        },
      },
      {
        type: 'tool/call',
        seq: 4,
        data: {
          turn: 1,
          step: 1,
          callId: 'call-xml-commit',
          name: 'commit_turn_effects',
          arguments: '{"stateMerge":{"phase":"active"}}',
        },
      },
      {
        type: 'tool/result',
        seq: 5,
        data: {
          turn: 1,
          step: 1,
          message: {
            role: 'tool',
            source: { kind: 'tool', callId: 'call-xml-commit' },
            content: [
              {
                type: 'text',
                text: '<state_synced status="ok" updated="phase, dossiers" awaiting_narrative="true">\n<reconciled_notes>clamped:depth</reconciled_notes>\nLive UI &amp; public world state updated synchronously.\n</state_synced>',
              },
            ],
            meta: commitMeta,
          },
        },
      },
      {
        type: 'tool/call',
        seq: 6,
        data: {
          turn: 1,
          step: 2,
          callId: 'call-legacy-json',
          name: 'resolve_mechanic',
          arguments: '{"mechanicId":"reveal_secret","params":{"secretPath":"secrets.vaultCode"}}',
        },
      },
      {
        type: 'tool/result',
        seq: 7,
        data: {
          turn: 1,
          step: 2,
          message: {
            role: 'tool',
            source: { kind: 'tool', callId: 'call-legacy-json' },
            content: [{ type: 'text', text: JSON.stringify(legacyMeta) }],
          },
        },
      },
      { type: 'turn/end', seq: 8, data: { turn: 1, reason: { kind: 'completed' } } },
    ]);

    const turn = store.getSnapshot().turns[0];
    expect(turn?.toolCalls).toHaveLength(3);

    const diceCall = turn?.toolCalls[0];
    expect(diceCall?.resultText).toContain('<mechanic_result id="dice_check" status="ok"');
    expect(diceCall?.resultJson).toEqual(diceMeta);

    const commitCall = turn?.toolCalls[1];
    expect(commitCall?.resultText).toContain('<state_synced status="ok"');
    expect(commitCall?.resultJson).toEqual(commitMeta);

    const legacyCall = turn?.toolCalls[2];
    expect(legacyCall?.resultJson).toEqual(legacyMeta);
  });
});
