import {
  formatCasAssetUri,
  type NarrativeSegment,
  PLUGIN_RECORD_TYPES,
  parseAssetUri,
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

  it('flags turn/end max-tokens with zero visible prose as status=error + truncationNotice=max-tokens-empty without hardcoded copy', () => {
    const store = createTurnStreamStore();

    store.applyEvents([
      { type: 'turn/start', seq: 1, data: { turn: 1 } },
      {
        type: 'assistant/message',
        seq: 2,
        data: {
          turn: 1,
          step: 1,
          message: {
            role: 'assistant',
            content: [{ type: 'reasoning', text: 'Exhausted 65543 tokens thinking...' }],
          },
          stream: [],
        },
      },
      { type: 'turn/end', seq: 3, data: { turn: 1, reason: { kind: 'max-tokens' } } },
    ]);

    const turn = store.getSnapshot().turns[0];
    expect(turn?.status).toBe('error');
    expect(turn?.stopReason).toBe('max-tokens');
    expect(turn?.truncationNotice).toBe('max-tokens-empty');
    expect(turn?.segments).toHaveLength(0);
    expect(turn?.errorMessage).toBeUndefined();
  });

  it('keeps status=completed and sets truncationNotice=max-tokens-partial when max-tokens occurs after partial visible prose', () => {
    const store = createTurnStreamStore();

    store.applyEvents([
      { type: 'turn/start', seq: 1, data: { turn: 1 } },
      {
        type: 'assistant/live-chunk',
        data: {
          turn: 1,
          step: 1,
          attemptId: 'att-partial',
          chunk: { type: 'text-delta', index: 0, text: '<narration>The lantern flickers as the' },
        },
      },
      { type: 'turn/end', seq: 2, data: { turn: 1, reason: { kind: 'max-tokens' } } },
    ]);

    const turn = store.getSnapshot().turns[0];
    expect(turn?.status).toBe('completed');
    expect(turn?.stopReason).toBe('max-tokens');
    expect(turn?.truncationNotice).toBe('max-tokens-partial');
    expect(turn?.segments).toHaveLength(1);
    expect(turn?.segments[0]?.markdown).toBe('The lantern flickers as the');
  });

  it('updates scenario metadata in place on preserveWorldState scenario-lock without clobbering Turn 0 or existing turns', () => {
    const store = createTurnStreamStore();
    const elenaId = parseCharacterId('elena');

    const lockV1: ScenarioLockPayload = {
      schemaVersion: 1,
      scenarioId: parseScenarioId('lantern-inn'),
      compiledTier0: 'v1',
      characterSnapshots: {
        [elenaId]: {
          id: elenaId,
          version: '1.0.0',
          name: 'Elena v1',
          persona: { coreIdentity: 'Innkeeper v1' },
          presentation: { avatar: formatCasAssetUri(SAMPLE_SHA) },
        },
      },
      initialWorldState: { hp: 20 },
      selectedOpening: {
        id: 'open-v1',
        title: 'Original Rainy Night',
        segments: [
          { kind: 'narration', id: 'seg-0', markdown: 'Original Turn 0 opening.', closed: true },
        ],
      },
      capabilities: { 'drama-xml': true },
      hasStateTracking: true,
      activeToolNames: ['commit_turn_effects'],
      sandboxUiSnapshot: { title: 'HUD V1', mode: 'hud', html: '<main>v1</main>' },
      mode: 'dm',
      tailPlacement: 'after-user',
    };

    store.applyEvents([
      { type: PLUGIN_RECORD_TYPES.scenarioLock, seq: 0, time: 1000, data: lockV1 },
      { type: 'turn/start', seq: 1, time: 1100, data: { turn: 1 } },
      {
        type: 'user/message',
        seq: 2,
        time: 1101,
        data: {
          role: 'user',
          content: [{ type: 'text', text: 'I step inside.' }],
          source: { kind: 'user' },
        },
      },
      {
        type: 'assistant/message',
        seq: 3,
        time: 1102,
        data: {
          turn: 1,
          step: 1,
          message: {
            role: 'assistant',
            content: [{ type: 'text', text: '<narration>Warm firelight greets you.</narration>' }],
          },
          stream: [],
        },
      },
      { type: 'turn/end', seq: 4, time: 1103, data: { turn: 1, reason: { kind: 'completed' } } },
    ]);

    const lockV2: ScenarioLockPayload = {
      ...lockV1,
      compiledTier0: 'v2',
      characterSnapshots: {
        [elenaId]: {
          id: elenaId,
          version: '2.0.0',
          name: 'Elena v2',
          persona: { coreIdentity: 'Innkeeper v2' },
          presentation: { avatar: formatCasAssetUri(SAMPLE_SHA) },
        },
      },
      selectedOpening: {
        id: 'open-v2',
        title: 'Rewritten Opening V2',
        segments: [
          { kind: 'narration', id: 'seg-0', markdown: 'MUST NOT OVERWRITE TURN 0.', closed: true },
        ],
      },
      activeToolNames: ['commit_turn_effects', 'resolve_mechanic'],
      sandboxUiSnapshot: { title: 'Stage V2', mode: 'stage', html: '<main>v2</main>' },
      preserveWorldState: true,
    };

    store.applyEvent({ type: PLUGIN_RECORD_TYPES.scenarioLock, seq: 5, time: 2000, data: lockV2 });

    const snap = store.getSnapshot();
    // Metadata upgraded in place
    expect(snap.characters[elenaId]?.name).toBe('Elena v2');
    expect(snap.activeToolNames).toEqual(['commit_turn_effects', 'resolve_mechanic']);
    expect(snap.sandboxUi?.title).toBe('Stage V2');
    // Existing Turn 0 and Turn 1 preserved untouched!
    expect(snap.turns).toHaveLength(2);
    expect(snap.turns[0]?.openingTitle).toBe('Original Rainy Night');
    expect(snap.turns[0]?.segments[0]?.markdown).toBe('Original Turn 0 opening.');
    expect(snap.turns[1]?.userText).toBe('I step inside.');
    expect(snap.turns[1]?.segments[0]?.markdown).toBe('Warm firelight greets you.');
  });

  it('atomically replaces timeline events in a single publication via replaceEvents without exposing an intermediate empty sandboxUi snapshot', () => {
    const store = createTurnStreamStore();
    const lockPayload: ScenarioLockPayload = {
      schemaVersion: 1,
      scenarioId: parseScenarioId('atomic-stage'),
      compiledTier0: 'sys',
      characterSnapshots: {},
      initialWorldState: {},
      sandboxUiSnapshot: { title: 'Stage', mode: 'stage', html: '<main>stage</main>' },
      mode: 'dm',
      tailPlacement: 'after-user',
    };

    store.applyEvents([
      { type: PLUGIN_RECORD_TYPES.scenarioLock, seq: 0, time: 1000, data: lockPayload },
      { type: 'turn/start', seq: 1, time: 1001, data: { turn: 1 } },
      {
        type: 'assistant/message',
        seq: 2,
        time: 1002,
        data: {
          turn: 1,
          step: 0,
          message: { role: 'assistant', content: [{ type: 'text', text: 'Branch A' }] },
        },
      },
      { type: 'turn/end', seq: 3, time: 1003, data: { turn: 1, reason: { kind: 'completed' } } },
    ]);

    const observedSandboxModes: Array<string | undefined> = [];
    const unsubscribe = store.subscribe(() => {
      observedSandboxModes.push(store.getSnapshot().sandboxUi?.mode);
    });

    store.replaceEvents([
      { type: PLUGIN_RECORD_TYPES.scenarioLock, seq: 0, time: 2000, data: lockPayload },
      { type: 'turn/start', seq: 1, time: 2001, data: { turn: 1 } },
      {
        type: 'assistant/message',
        seq: 2,
        time: 2002,
        data: {
          turn: 1,
          step: 0,
          message: { role: 'assistant', content: [{ type: 'text', text: 'Branch B' }] },
        },
      },
      { type: 'turn/end', seq: 3, time: 2003, data: { turn: 1, reason: { kind: 'completed' } } },
    ]);
    unsubscribe();

    expect(observedSandboxModes).toEqual(['stage']);
    expect(store.getSnapshot().turns[0]?.segments[0]?.markdown).toBe('Branch B');
  });

  it('tracks generate_image metadata, folds chained plugin:virtualism/image-regen records across segments and roomEntries, indexes rootUri & latest uri, deduplicates live echoes, and survives F5 replay', () => {
    const store = createTurnStreamStore();
    const u0 = formatCasAssetUri(parseCasSha256('1'.repeat(64)));
    const u1 = formatCasAssetUri(parseCasSha256('2'.repeat(64)));
    const u2 = formatCasAssetUri(parseCasSha256('3'.repeat(64)));
    const xmlOnlyUri = formatCasAssetUri(parseCasSha256('4'.repeat(64)));
    const elenaId = parseCharacterId('elena');

    const baseEvents = [
      { type: 'turn/start', seq: 1, data: { turn: 1 } },
      {
        type: 'tool/call',
        seq: 2,
        data: {
          turn: 1,
          step: 1,
          callId: 'call-img-1',
          name: 'generate_image',
          arguments: JSON.stringify({
            prompt: 'Lantern lit harbor at dusk',
            negativePrompt: 'blurry',
            aspectRatio: '16:9',
            label: 'Harbor Pier',
          }),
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
            source: { kind: 'tool', callId: 'call-img-1' },
            content: [
              {
                type: 'text',
                text: `<image_generated status="ok" uri="${u0}" aspect_ratio="16:9" embed_markdown="![Harbor Pier](${u0})" />`,
              },
            ],
          },
          meta: {
            ok: true,
            status: 'ok',
            uri: u0,
            aspectRatio: '16:9',
            label: 'Harbor Pier',
            routeId: 'local-comfyui',
            model: 'flux-dev',
          },
        },
      },
      {
        type: 'tool/call',
        seq: 4,
        data: {
          turn: 1,
          step: 1,
          callId: 'call-img-xml-only',
          name: 'generate_image',
          arguments: JSON.stringify({
            prompt: 'Foggy clocktower bell',
            label: 'Clocktower',
          }),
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
            source: { kind: 'tool', callId: 'call-img-xml-only' },
            content: [
              {
                type: 'text',
                text: `<image_generated status="ok" uri="${xmlOnlyUri}" aspect_ratio="4:3" />`,
              },
            ],
          },
        },
      },
      {
        type: 'assistant/message',
        seq: 6,
        data: {
          turn: 1,
          step: 2,
          message: {
            role: 'assistant',
            content: [
              {
                type: 'text',
                text: `<narration>Mist curls over the pier.\n![Harbor Pier](${u0})</narration>`,
              },
            ],
          },
          stream: [],
        },
      },
      {
        type: PLUGIN_RECORD_TYPES.roomTurn,
        seq: 7,
        data: {
          roomTurn: 1,
          entriesAdded: [
            {
              roomSeq: 1,
              roomTurn: 1,
              speakerKind: 'narrator',
              speakerId: 'narrator',
              markdown: `Room gallery: ![Harbor Pier](${u0})`,
              visibility: 'public',
            },
          ],
          actorChildSessions: { [elenaId]: SessionId('child-elena-img') },
          lastDeliveredRoomSeq: { [elenaId]: 1 },
          actorCheckpointSeqs: { [elenaId]: SessionSeq(1) },
        } satisfies RoomTurnPayload,
      },
      { type: 'turn/end', seq: 8, data: { turn: 1, reason: { kind: 'completed' } } },
    ];

    store.applyEvents(baseEvents);

    const initialSnap = store.getSnapshot();
    expect(initialSnap.generatedImages[u0]).toEqual({
      rootUri: u0,
      uri: u0,
      turn: 1,
      prompt: 'Lantern lit harbor at dusk',
      negativePrompt: 'blurry',
      aspectRatio: '16:9',
      label: 'Harbor Pier',
      routeId: 'local-comfyui',
      model: 'flux-dev',
      regenCount: 0,
    });
    expect(initialSnap.generatedImages[xmlOnlyUri]).toEqual({
      rootUri: xmlOnlyUri,
      uri: xmlOnlyUri,
      turn: 1,
      prompt: 'Foggy clocktower bell',
      aspectRatio: '4:3',
      label: 'Clocktower',
      regenCount: 0,
    });
    expect(initialSnap.turns[0]?.generatedImages).toHaveLength(2);

    // 1st regen: u0 -> u1 (plus duplicate live echo ignored cleanly)
    const regen1Event = {
      type: PLUGIN_RECORD_TYPES.imageRegen,
      seq: 9,
      data: {
        schemaVersion: 1,
        rootUri: u0,
        previousUri: u0,
        uri: u1,
        prompt: 'Lantern lit harbor at dusk',
        negativePrompt: 'blurry',
        aspectRatio: '16:9',
        routeId: 'local-comfyui',
        model: 'flux-dev',
        turn: 1,
        createdAtMs: 1700000001000,
      },
    };
    store.applyEvent(regen1Event);
    store.applyEvent(regen1Event);

    const afterRegen1 = store.getSnapshot();
    expect(afterRegen1.generatedImages[u0]?.uri).toBe(u1);
    expect(afterRegen1.generatedImages[u1]?.rootUri).toBe(u0);
    expect(afterRegen1.generatedImages[u1]?.regenCount).toBe(1);
    expect(afterRegen1.generatedImages[u1]?.label).toBe('Harbor Pier');
    expect(afterRegen1.turns[0]?.segments[0]?.markdown).toContain(`![Harbor Pier](${u1})`);
    expect(afterRegen1.turns[0]?.segments[0]?.markdown).not.toContain(u0);
    expect(afterRegen1.turns[0]?.roomEntries[0]?.markdown).toContain(`![Harbor Pier](${u1})`);

    // 2nd chained regen: u1 -> u2 with edited prompt & aspectRatio (transitively rewrites u0 and u1 -> u2!)
    const regen2Event = {
      type: PLUGIN_RECORD_TYPES.imageRegen,
      seq: 10,
      data: {
        schemaVersion: 1,
        rootUri: u0,
        previousUri: u1,
        uri: u2,
        prompt: 'Stormy harbor pier with golden lightning',
        negativePrompt: 'lowres, watermark',
        aspectRatio: '3:4',
        routeId: 'google-gemini',
        model: 'gemini-2.5-flash-image',
        turn: 1,
        createdAtMs: 1700000002000,
      },
    };
    store.applyEvent(regen2Event);

    const afterRegen2 = store.getSnapshot();
    expect(afterRegen2.generatedImages[u0]).toEqual({
      rootUri: u0,
      uri: u2,
      turn: 1,
      prompt: 'Stormy harbor pier with golden lightning',
      negativePrompt: 'lowres, watermark',
      aspectRatio: '3:4',
      label: 'Harbor Pier',
      routeId: 'google-gemini',
      model: 'gemini-2.5-flash-image',
      regenCount: 2,
    });
    expect(afterRegen2.generatedImages[u2]).toEqual(afterRegen2.generatedImages[u0]);
    expect(afterRegen2.turns[0]?.segments[0]?.markdown).toContain(`![Harbor Pier](${u2})`);
    expect(afterRegen2.turns[0]?.roomEntries[0]?.markdown).toContain(`![Harbor Pier](${u2})`);

    // Simulate full F5 reload via replaceEvents -> identical state and rewritten markdown
    store.replaceEvents([...baseEvents, regen1Event, regen2Event]);
    const reloaded = store.getSnapshot();
    expect(reloaded.generatedImages[u2]).toEqual(afterRegen2.generatedImages[u2]);
    expect(reloaded.turns[0]?.segments[0]?.markdown).toBe(
      afterRegen2.turns[0]?.segments[0]?.markdown,
    );
  });

  it('extracts actors and referenceAssets from generate_image tool calls and updates, preserves, or clears them across image-regen folds', () => {
    const store = createTurnStreamStore();
    const u0 = formatCasAssetUri(parseCasSha256('a'.repeat(64)));
    const u1 = formatCasAssetUri(parseCasSha256('b'.repeat(64)));
    const u2 = formatCasAssetUri(parseCasSha256('c'.repeat(64)));
    const u3 = formatCasAssetUri(parseCasSha256('d'.repeat(64)));
    const manualRef = parseAssetUri('vt-asset://project/campus/assets/refs/courtyard.png');

    const baseEvents = [
      { type: 'turn/start', seq: 1, data: { turn: 1 } },
      {
        type: 'tool/call',
        seq: 2,
        data: {
          turn: 1,
          step: 1,
          callId: 'call-ref-1',
          name: 'generate_image',
          arguments: JSON.stringify({
            prompt: 'Elena standing in the courtyard',
            actors: [' elena ', 'elena', ''],
            referenceAssets: [manualRef, 'not-a-valid-uri'],
            aspectRatio: '16:9',
            label: 'Courtyard CG',
          }),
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
            source: { kind: 'tool', callId: 'call-ref-1' },
            content: [{ type: 'text', text: `<image_generated status="ok" uri="${u0}" />` }],
          },
          meta: {
            ok: true,
            status: 'ok',
            uri: u0,
            aspectRatio: '16:9',
            label: 'Courtyard CG',
            routeId: 'comfyui-qwen-21',
            model: 'qwen-image-2.1',
          },
        },
      },
      { type: 'turn/end', seq: 4, data: { turn: 1, reason: { kind: 'completed' } } },
    ];

    store.applyEvents(baseEvents);
    expect(store.getSnapshot().generatedImages[u0]).toMatchObject({
      rootUri: u0,
      uri: u0,
      actors: ['elena'],
      referenceAssets: [manualRef],
      regenCount: 0,
    });

    // Legacy/partial imageRegen omitting actors/referenceAssets preserves existing bindings
    const regenPreserve = {
      type: PLUGIN_RECORD_TYPES.imageRegen,
      seq: 5,
      data: {
        schemaVersion: 1,
        rootUri: u0,
        previousUri: u0,
        uri: u1,
        prompt: 'Elena smiling in the courtyard',
        aspectRatio: '16:9',
        routeId: 'comfyui-qwen-21',
        model: 'qwen-image-2.1',
        turn: 1,
        createdAtMs: 1700000001000,
      },
    };
    store.applyEvent(regenPreserve);
    expect(store.getSnapshot().generatedImages[u1]?.actors).toEqual(['elena']);
    expect(store.getSnapshot().generatedImages[u1]?.referenceAssets).toEqual([manualRef]);

    // Override actors to ['elena', 'marcus']
    const regenOverride = {
      type: PLUGIN_RECORD_TYPES.imageRegen,
      seq: 6,
      data: {
        schemaVersion: 1,
        rootUri: u0,
        previousUri: u1,
        uri: u2,
        prompt: 'Elena and Marcus in the courtyard',
        aspectRatio: '16:9',
        actors: ['elena', 'marcus'],
        referenceAssets: [manualRef],
        routeId: 'comfyui-qwen-21',
        model: 'qwen-image-2.1',
        turn: 1,
        createdAtMs: 1700000002000,
      },
    };
    store.applyEvent(regenOverride);
    store.applyEvent(regenOverride); // Idempotent duplicate echo ignored
    expect(store.getSnapshot().generatedImages[u2]?.actors).toEqual(['elena', 'marcus']);
    expect(store.getSnapshot().generatedImages[u2]?.referenceAssets).toEqual([manualRef]);
    expect(store.getSnapshot().generatedImages[u2]?.regenCount).toBe(2);

    // Explicit clear with actors: [] and referenceAssets: [] omits both fields on StoryGeneratedImageEntry
    const regenClear = {
      type: PLUGIN_RECORD_TYPES.imageRegen,
      seq: 7,
      data: {
        schemaVersion: 1,
        rootUri: u0,
        previousUri: u2,
        uri: u3,
        prompt: 'Empty courtyard at sunset',
        aspectRatio: '16:9',
        actors: [],
        referenceAssets: [],
        routeId: 'comfyui-qwen-21',
        model: 'qwen-image-2.1',
        turn: 1,
        createdAtMs: 1700000003000,
      },
    };
    store.applyEvent(regenClear);
    const clearedEntry = store.getSnapshot().generatedImages[u3];
    expect(clearedEntry?.uri).toBe(u3);
    expect(clearedEntry?.regenCount).toBe(3);
    expect(Object.hasOwn(clearedEntry ?? {}, 'actors')).toBe(false);
    expect(Object.hasOwn(clearedEntry ?? {}, 'referenceAssets')).toBe(false);

    // Full reload matches live folded state
    store.replaceEvents([...baseEvents, regenPreserve, regenOverride, regenClear]);
    expect(store.getSnapshot().generatedImages[u3]).toEqual(clearedEntry);
  });
});
