import {
  a2uiProtocolMessageSchema,
  BUILTIN_CAPABILITY_IDS,
  foldLayerStack,
  type PromptLayerDef,
  parseCasAssetUri,
  parseCharacterId,
  parseLayerId,
  parseScenarioId,
  SessionId,
} from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import { parseLoreTickPayload, parseScenarioLockPayload } from '../projections.ts';
import { compileLayerStackLock, findDynamicMacroMatch } from '../tier0-compiler.ts';

const AVATAR_URI = parseCasAssetUri(
  'cas://sha256/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
);

describe('tier0-compiler (compileLayerStackLock)', () => {
  it('detects dynamic macros case-insensitively and ignores static prose', () => {
    expect(findDynamicMacroMatch('Current time: {{ time }}')).toBe('{{ time }}');
    expect(findDynamicMacroMatch('Roll {{DICE:1d20}} now')).toBe('{{DICE:1d20}}');
    expect(findDynamicMacroMatch('HP={{state.hp}}')).toBe('{{state.hp}}');
    expect(findDynamicMacroMatch('{{date}}')).toBe('{{date}}');
    expect(findDynamicMacroMatch('{{random_choice}}')).toBe('{{random_choice}}');
    expect(findDynamicMacroMatch('{{roll 2d6}}')).toBe('{{roll 2d6}}');
    expect(findDynamicMacroMatch('Ordinary {{statement}} prose')).toBeUndefined();
    expect(findDynamicMacroMatch('Plain static lore text')).toBeUndefined();
  });

  it('rejects dynamic macros in folded sections, cast.playerPersona, and openings segments', () => {
    const scenarioId = parseScenarioId('fog-case');

    const badSectionLayer: PromptLayerDef = {
      id: parseLayerId('bad-sec'),
      version: '1.0.0',
      title: 'Bad Section',
      sections: { 'bad-clock': { order: 1, content: 'Now is {{ time }}.' } },
    };
    const res1 = compileLayerStackLock({
      folded: foldLayerStack([badSectionLayer]),
      primaryScenarioId: scenarioId,
    });
    expect(res1.ok).toBe(false);
    if (!res1.ok) {
      expect(res1.error.code).toBe('DYNAMIC_MACRO_IN_TIER0');
      if (res1.error.code === 'DYNAMIC_MACRO_IN_TIER0') {
        expect(res1.error.blockId).toBe('bad-clock');
      }
    }

    const badPlayerLayer: PromptLayerDef = {
      id: parseLayerId('bad-player'),
      version: '1.0.0',
      title: 'Bad Player',
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.cast]: {
          playerPersona: { name: 'Traveler', description: 'Born on {{ date }}' },
        },
      },
    };
    const res2 = compileLayerStackLock({
      folded: foldLayerStack([badPlayerLayer]),
      primaryScenarioId: scenarioId,
    });
    expect(res2.ok).toBe(false);
    if (!res2.ok) {
      expect(res2.error.code).toBe('DYNAMIC_MACRO_IN_TIER0');
      if (res2.error.code === 'DYNAMIC_MACRO_IN_TIER0') {
        expect(res2.error.blockId).toBe('player_persona:description');
      }
    }

    const badOpeningLayer: PromptLayerDef = {
      id: parseLayerId('bad-open'),
      version: '1.0.0',
      title: 'Bad Opening',
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.openings]: {
          items: {
            'intro-1': {
              id: 'intro-1',
              title: 'Intro',
              segments: [
                { kind: 'narration', id: 'seg-0', markdown: 'Luck {{ random }}', closed: true },
              ],
            },
          },
        },
      },
    };
    const res3 = compileLayerStackLock({
      folded: foldLayerStack([badOpeningLayer]),
      primaryScenarioId: scenarioId,
    });
    expect(res3.ok).toBe(false);
    if (!res3.ok) {
      expect(res3.error.code).toBe('DYNAMIC_MACRO_IN_TIER0');
      if (res3.error.code === 'DYNAMIC_MACRO_IN_TIER0') {
        expect(res3.error.blockId).toBe('opening:intro-1:seg-0');
      }
    }
  });

  it('assembles Tier 0 XML deterministically with capabilities.cast, capabilities.openings, and A2UI catalog', () => {
    const elenaId = parseCharacterId('elena');
    const worldLayer: PromptLayerDef = {
      id: parseLayerId('clockwork-city'),
      version: '1.0.0',
      title: 'Clockwork City',
      sections: {
        'z-physics': { order: 10, title: 'Brass Laws', content: 'Steam powers everything.' },
        'a-geography': { order: 10, content: 'Built atop floating gears.' },
        'prime-axiom': { order: 1, content: 'Never break the chronometer.' },
      },
      state: {
        fieldsPatch: {
          weather: { kind: 'string' },
          secretPlot: { kind: 'string', visibility: 'secret' },
          actors: {
            kind: 'collection',
            itemFields: {
              hp: { kind: 'integer', min: 0, maxRef: 'maxHp' },
              maxHp: { kind: 'integer', min: 1 },
            },
          },
        },
        initialStateMerge: {
          weather: 'foggy',
          secretPlot: 'guild-conspiracy',
          actors: { elena: { hp: 18, maxHp: 20 } },
        },
      },
    };
    const recipeLayer: PromptLayerDef = {
      id: parseLayerId('fog-case'),
      version: '1.0.0',
      title: 'Fog Case',
      sections: {
        'overlay-axiom': { order: 5, content: 'Gears hum at dusk.' },
        'persona:elena': { order: 300, actor: elenaId, content: 'Clockmaker detective.' },
      },
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.dramaXml]: true,
        [BUILTIN_CAPABILITY_IDS.mechanics]: true,
        [BUILTIN_CAPABILITY_IDS.a2ui]: true,
        [BUILTIN_CAPABILITY_IDS.cast]: {
          actors: {
            [elenaId]: {
              id: elenaId,
              name: 'Elena',
              presentation: { avatar: AVATAR_URI, accentHue: 210 },
            },
          },
          playerPersona: { name: 'Investigator', description: 'Carries a brass compass.' },
        },
        [BUILTIN_CAPABILITY_IDS.openings]: {
          items: {
            midnight: {
              id: 'midnight',
              order: 10,
              title: 'Midnight Toll',
              segments: [
                { kind: 'narration', id: 's1', markdown: 'Rain patters on copper.', closed: true },
                {
                  kind: 'speech',
                  id: 's2',
                  characterId: 'elena',
                  attributes: { tone: 'low', emotion: 'alert' },
                  markdown: 'Did you hear that?',
                  closed: true,
                },
              ],
              stateOverrides: {
                secretPlot: 'clocktower-sabotage',
                actors: { elena: { hp: { $delta: -5 } } },
              },
            },
          },
        },
      },
    };

    const roomParent = SessionId('room-parent-1');
    const folded = foldLayerStack([worldLayer, recipeLayer]);
    const resultA = compileLayerStackLock({
      folded,
      primaryScenarioId: parseScenarioId('fog-case'),
      openingId: 'midnight',
      roomParentSessionId: roomParent,
    });
    const resultB = compileLayerStackLock({
      folded,
      primaryScenarioId: parseScenarioId('fog-case'),
      openingId: 'midnight',
      roomParentSessionId: roomParent,
    });

    expect(resultA.ok).toBe(true);
    expect(resultB.ok).toBe(true);
    if (!resultA.ok || !resultB.ok) return;

    expect(resultA.payload.compiledTier0).toBe(resultB.payload.compiledTier0);
    expect(resultA.payload.roomParentSessionId).toBe(roomParent);
    expect(resultA.payload.enableGenerativeA2UI).toBe(true);

    const xml = resultA.payload.compiledTier0;
    const protocolIdx = xml.indexOf('<narrative_protocol>');
    const primeIdx = xml.indexOf('id="prime-axiom"');
    const overlayIdx = xml.indexOf('id="overlay-axiom"');
    const geoIdx = xml.indexOf('id="a-geography"');
    const physIdx = xml.indexOf('id="z-physics"');
    const a2uiIdx = xml.indexOf('<a2ui_catalog>');
    const playerIdx = xml.indexOf('<player_persona');
    const openingIdx = xml.indexOf('<opening_scene');

    expect(protocolIdx).toBeGreaterThanOrEqual(0);
    expect(primeIdx).toBeGreaterThan(protocolIdx);
    expect(overlayIdx).toBeGreaterThan(primeIdx);
    expect(geoIdx).toBeGreaterThan(overlayIdx);
    expect(physIdx).toBeGreaterThan(geoIdx);
    expect(a2uiIdx).toBeGreaterThan(physIdx);
    expect(playerIdx).toBeGreaterThan(a2uiIdx);
    expect(openingIdx).toBeGreaterThan(playerIdx);

    // Speech attributes sorted deterministically (emotion before tone)
    expect(xml).toContain(
      '<speech char="elena" emotion="alert" tone="low">Did you hear that?</speech>',
    );

    // Opening stateOverrides permitted to write secret fields + apply $delta
    expect(resultA.payload.initialWorldState).toMatchObject({
      secretPlot: 'clocktower-sabotage',
      actors: { elena: { hp: 13 } },
    });

    // Validate embedded A2UI catalog JSON example against schema
    const exampleStart = xml.indexOf('4. Minimal Valid Inline Choice Card Example:\n');
    const catalogEnd = xml.indexOf('\n</a2ui_catalog>');
    expect(exampleStart).toBeGreaterThan(0);
    expect(catalogEnd).toBeGreaterThan(exampleStart);
    const exampleJson = xml
      .slice(exampleStart + '4. Minimal Valid Inline Choice Card Example:\n'.length, catalogEnd)
      .trim();
    const parsedArray: unknown = JSON.parse(exampleJson);
    expect(Array.isArray(parsedArray)).toBe(true);
    if (!Array.isArray(parsedArray)) return;
    for (const msg of parsedArray) {
      expect(a2uiProtocolMessageSchema.safeParse(msg).success).toBe(true);
    }
  });

  it('compiles a pure 1v1 companion layer stack with 0 <narrative_protocol> XML ceremony, 0 tools, and clean projection round-trip', () => {
    const linWanId = parseCharacterId('lin-wan');
    const companionLayer: PromptLayerDef = {
      id: parseLayerId('lin-wan-companion'),
      version: '1.0.0',
      title: 'Lin Wan Companion',
      archetype: 'persona',
      playable: true,
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.cast]: {
          actors: {
            [linWanId]: {
              id: linWanId,
              name: '林晚',
              presentation: { avatar: AVATAR_URI, accentHue: 24 },
            },
          },
        },
        [BUILTIN_CAPABILITY_IDS.openings]: {
          items: {
            'open-1': {
              id: 'open-1',
              title: 'Evening',
              segments: [
                {
                  kind: 'speech',
                  id: 's1',
                  characterId: linWanId,
                  attributes: { emotion: 'warm' },
                  markdown: 'Grab a warm mug and sit down.',
                  closed: true,
                },
              ],
            },
          },
        },
      },
      sections: {
        'persona:lin-wan': {
          order: 300,
          title: '林晚',
          actor: linWanId,
          content: 'Warm late-night companion.',
        },
      },
      triggers: {
        'memory:rainy-bus-stop': {
          order: 100,
          cue: 'rainy late-night bus stop',
          content: 'Shared umbrella under the awning.',
          channel: 'lore',
        },
      },
    };

    const folded = foldLayerStack([companionLayer]);
    const compiled = compileLayerStackLock({
      folded,
      primaryScenarioId: parseScenarioId('lin-wan-companion'),
    });

    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;

    const lock = compiled.payload;
    expect(lock.compiledTier0).not.toContain('<narrative_protocol>');
    expect(lock.compiledTier0).not.toContain('<speech ');
    expect(lock.compiledTier0).not.toContain('<a2ui_catalog>');
    expect(lock.compiledTier0).toContain('Warm late-night companion.');
    expect(lock.compiledTier0).toContain('Grab a warm mug and sit down.');
    expect(lock.activeToolNames).toEqual([]);
    expect(lock.hasStateTracking).toBe(false);
    expect(lock.layerOrder).toEqual([parseLayerId('lin-wan-companion')]);
    expect(lock.triggersSnapshot).toHaveLength(1);
    expect(lock.characterSnapshots[linWanId]?.name).toBe('林晚');

    const parsedLock = parseScenarioLockPayload(JSON.parse(JSON.stringify(lock)));
    expect(parsedLock).toEqual(lock);

    const tick = parseLoreTickPayload({
      turn: 2,
      activeLoreIds: ['memory:rainy-bus-stop'],
      activeRuleIds: [],
      stickyTimers: { 'memory:rainy-bus-stop': { remainingSticky: 2, cooldownUntilTurn: 0 } },
      triggerHits: [
        {
          id: 'memory:rainy-bus-stop',
          channel: 'lore',
          pinned: false,
          score: 1,
          matchedBy: ['builtin:bm25'],
          estimatedTokens: 18,
        },
      ],
      budgetUsedTokens: 18,
      budgetLimitTokens: 1600,
      droppedByBudgetIds: [],
    });
    expect(tick?.triggerHits).toHaveLength(1);
    expect(tick?.budgetUsedTokens).toBe(18);
  });

  it('injects <narrative_protocol> when drama-xml is active and filters sections/triggers/actors by actorFilter', () => {
    const elenaId = parseCharacterId('elena');
    const kesterId = parseCharacterId('kester');
    const roomLayer: PromptLayerDef = {
      id: parseLayerId('drama-room'),
      version: '1.0.0',
      title: 'Drama Room',
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.dramaXml]: true,
        [BUILTIN_CAPABILITY_IDS.multiActor]: true,
        [BUILTIN_CAPABILITY_IDS.cast]: {
          actors: {
            [elenaId]: { id: elenaId, name: 'Elena', presentation: { accentHue: 35 } },
            [kesterId]: { id: kesterId, name: 'Kester', presentation: { accentHue: 205 } },
          },
        },
      },
      sections: {
        'world:shared': { order: 100, content: 'Shared harbor fog.' },
        'persona:elena': { order: 300, actor: elenaId, content: 'Elena secret identity.' },
        'persona:kester': { order: 301, actor: kesterId, content: 'Kester secret identity.' },
      },
      triggers: {
        'trig:shared': { order: 10, cue: 'fog', content: 'Shared fog clue.', channel: 'lore' },
        'trig:elena': {
          order: 20,
          actor: elenaId,
          cue: 'watch',
          content: 'Elena watch memory.',
          channel: 'lore',
        },
        'trig:kester': {
          order: 30,
          actor: kesterId,
          cue: 'gear',
          content: 'Kester gear memory.',
          channel: 'lore',
        },
      },
    };

    const folded = foldLayerStack([roomLayer]);
    const elenaCompiled = compileLayerStackLock({
      folded,
      primaryScenarioId: parseScenarioId('drama-room'),
      actorFilter: elenaId,
    });
    expect(elenaCompiled.ok).toBe(true);
    if (!elenaCompiled.ok) return;

    expect(elenaCompiled.payload.compiledTier0).toContain('<narrative_protocol>');
    expect(elenaCompiled.payload.compiledTier0).toContain('Shared harbor fog.');
    expect(elenaCompiled.payload.compiledTier0).toContain('Elena secret identity.');
    expect(elenaCompiled.payload.compiledTier0).not.toContain('Kester secret identity.');
    expect(elenaCompiled.payload.triggersSnapshot?.map((t) => t.id)).toEqual([
      'trig:shared',
      'trig:elena',
    ]);
    expect(Object.keys(elenaCompiled.payload.characterSnapshots)).toEqual([elenaId]);
    expect(elenaCompiled.payload.mode).toBe('multi-agent');
  });
});
