import {
  a2uiProtocolMessageSchema,
  BUILTIN_CAPABILITY_IDS,
  type CharacterDef,
  foldLayerStack,
  type OverlayPatchDef,
  type PromptLayerDef,
  parseCasAssetUri,
  parseCharacterId,
  parseLayerId,
  parseOverlayId,
  parseScenarioId,
  parseWorldId,
  type ScenarioDef,
  SessionId,
  type WorldDef,
} from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import { parseLoreTickPayload, parseScenarioLockPayload } from '../projections.ts';
import {
  compileLayerStackLock,
  compileScenarioLock,
  compileTier0Xml,
  findDynamicMacroMatch,
} from '../tier0-compiler.ts';

const AVATAR_URI = parseCasAssetUri(
  'cas://sha256/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
);

function makeWorld(overrides?: Partial<WorldDef>): WorldDef {
  return {
    id: parseWorldId('clockwork-city'),
    version: '1.0.0',
    title: 'Clockwork City',
    tier0Blocks: [
      { id: 'z-physics', order: 10, title: 'Brass Laws', content: 'Steam powers everything.' },
      { id: 'a-geography', order: 10, content: 'Built atop floating gears.' },
      { id: 'prime-axiom', order: 1, content: 'Never break the chronometer.' },
    ],
    loreEntries: [],
    ruleBlocks: [],
    stateContract: {
      fields: {
        weather: { kind: 'string' },
        secretPlot: { kind: 'string', visibility: 'secret' },
      },
      initialState: {
        weather: 'foggy',
        secretPlot: 'guild-conspiracy',
      },
    },
    ...overrides,
  };
}

function makeCharacter(id: string, name: string, coreIdentity: string): CharacterDef {
  return {
    id: parseCharacterId(id),
    version: '1.0.0',
    name,
    persona: {
      coreIdentity,
      speechStyle: 'Crisp and observant',
      dialogueExamples: [
        [
          { speaker: 'player', text: 'What is that sound?' },
          { speaker: id, text: 'The mainspring slipping.' },
        ],
      ],
    },
    stateExtension: {
      fields: {
        actors: {
          kind: 'collection',
          itemFields: {
            hp: { kind: 'integer', min: 0, maxRef: 'maxHp' },
            maxHp: { kind: 'integer', min: 1 },
            hiddenLoyalty: { kind: 'integer', visibility: 'secret', min: 0, max: 100 },
          },
        },
      },
      initialState: {
        actors: {
          [id]: { hp: 18, maxHp: 20, hiddenLoyalty: 60 },
        },
      },
    },
    presentation: {
      avatar: AVATAR_URI,
      accentHue: 210,
    },
  };
}

describe('tier0-compiler', () => {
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

  it('rejects dynamic macros in world Tier 0 blocks, character persona, player persona, and opening segments', () => {
    const elena = makeCharacter('elena', 'Elena', 'Clockmaker detective.');
    const scenario: ScenarioDef = {
      id: parseScenarioId('fog-case'),
      version: '1.0.0',
      title: 'Fog Case',
      mode: 'dm',
      worldId: parseWorldId('clockwork-city'),
      characterIds: [elena.id],
      openings: [],
    };

    const badWorld = makeWorld({
      tier0Blocks: [{ id: 'bad-clock', order: 1, content: 'Now is {{ time }}.' }],
    });
    const res1 = compileTier0Xml({ scenario, world: badWorld, characters: [elena] });
    expect(res1.ok).toBe(false);
    if (!res1.ok) {
      expect(res1.error.code).toBe('DYNAMIC_MACRO_IN_TIER0');
      expect(res1.error.blockId).toBe('bad-clock');
    }

    const badChar: CharacterDef = {
      ...elena,
      persona: {
        ...elena.persona,
        dialogueExamples: [[{ speaker: 'elena', text: 'HP is {{ state.actors.elena.hp }}' }]],
      },
    };
    const res2 = compileTier0Xml({ scenario, world: makeWorld(), characters: [badChar] });
    expect(res2.ok).toBe(false);
    if (!res2.ok) {
      expect(res2.error.blockId).toBe('character:elena:dialogueExample:0:0');
    }

    const badPlayerScenario: ScenarioDef = {
      ...scenario,
      playerPersona: { name: 'Traveler', description: 'Born on {{ date }}' },
    };
    const res3 = compileTier0Xml({
      scenario: badPlayerScenario,
      world: makeWorld(),
      characters: [elena],
    });
    expect(res3.ok).toBe(false);
    if (!res3.ok) {
      expect(res3.error.blockId).toBe('player_persona:description');
    }

    const res4 = compileTier0Xml({
      scenario,
      world: makeWorld(),
      characters: [elena],
      selectedOpening: {
        id: 'intro-1',
        title: 'Intro',
        segments: [{ kind: 'narration', id: 'seg-0', markdown: 'Luck {{ random }}', closed: true }],
      },
    });
    expect(res4.ok).toBe(false);
    if (!res4.ok) {
      expect(res4.error.blockId).toBe('opening:intro-1:seg-0');
    }
  });

  it('assembles Tier 0 XML deterministically in exact section and block order', () => {
    const elena = makeCharacter('elena', 'Elena', 'Clockmaker detective.');
    const marcus = makeCharacter('marcus', 'Marcus', 'Airship captain.');
    const world = makeWorld();
    const scenario: ScenarioDef = {
      id: parseScenarioId('fog-case'),
      version: '1.0.0',
      title: 'Fog Case',
      mode: 'dm',
      worldId: world.id,
      characterIds: [marcus.id, elena.id],
      playerPersona: { name: 'Investigator', description: 'Carries a brass compass.' },
      openings: [
        {
          id: 'midnight',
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
      ],
      options: { enableGenerativeA2UI: true },
    };

    const overlay: OverlayPatchDef = {
      id: parseOverlayId('headcanon-a'),
      version: '1.0.0',
      title: 'Headcanon',
      priority: 1,
      patches: [
        {
          targetKind: 'world',
          targetId: world.id,
          tier0Blocks: {
            upsert: [{ id: 'overlay-axiom', order: 5, content: 'Gears hum at dusk.' }],
          },
        },
      ],
    };

    const roomParent = SessionId('room-parent-1');
    const resultA = compileScenarioLock({
      scenario,
      world,
      characters: { [elena.id]: elena, [marcus.id]: marcus },
      overlays: [overlay],
      openingId: 'midnight',
      roomParentSessionId: roomParent,
    });
    const resultB = compileScenarioLock({
      scenario,
      world,
      characters: { [marcus.id]: marcus, [elena.id]: elena },
      overlays: [overlay],
      openingId: 'midnight',
      roomParentSessionId: roomParent,
    });

    expect(resultA.ok).toBe(true);
    expect(resultB.ok).toBe(true);
    if (!resultA.ok || !resultB.ok) return;

    // Byte-for-byte deterministic compilation
    expect(resultA.payload.compiledTier0).toBe(resultB.payload.compiledTier0);
    expect(resultA.payload.roomParentSessionId).toBe(roomParent);

    const xml = resultA.payload.compiledTier0;
    const protocolIdx = xml.indexOf('<narrative_protocol>');
    const axiomsIdx = xml.indexOf('<world_axioms>');
    const charsIdx = xml.indexOf('<characters>');
    const a2uiIdx = xml.indexOf('<a2ui_catalog>');
    const playerIdx = xml.indexOf('<player_persona');
    const openingIdx = xml.indexOf('<opening_scene');

    expect(protocolIdx).toBeGreaterThanOrEqual(0);
    expect(axiomsIdx).toBeGreaterThan(protocolIdx);
    expect(charsIdx).toBeGreaterThan(axiomsIdx);
    expect(a2uiIdx).toBeGreaterThan(charsIdx);
    expect(playerIdx).toBeGreaterThan(a2uiIdx);
    expect(openingIdx).toBeGreaterThan(playerIdx);

    // Axioms sorted by (order ASC, id ASC)
    const primeIdx = xml.indexOf('id="prime-axiom"');
    const overlayIdx = xml.indexOf('id="overlay-axiom"');
    const geoIdx = xml.indexOf('id="a-geography"');
    const physIdx = xml.indexOf('id="z-physics"');
    expect(primeIdx).toBeLessThan(overlayIdx);
    expect(overlayIdx).toBeLessThan(geoIdx);
    expect(geoIdx).toBeLessThan(physIdx);

    // Characters strictly in ScenarioDef.characterIds order (marcus before elena)
    expect(xml.indexOf('id="marcus"')).toBeLessThan(xml.indexOf('id="elena"'));

    // Speech attributes sorted deterministically (emotion before tone)
    expect(xml).toContain(
      '<speech char="elena" emotion="alert" tone="low">Did you hear that?</speech>',
    );

    // Opening stateOverrides permitted to write secret fields + apply $delta
    expect(resultA.payload.initialWorldState).toMatchObject({
      secretPlot: 'clocktower-sabotage',
      actors: { elena: { hp: 13 } },
    });
  });

  it('omits optional sections when disabled or absent', () => {
    const elena = makeCharacter('elena', 'Elena', 'Clockmaker.');
    const scenario: ScenarioDef = {
      id: parseScenarioId('minimal'),
      version: '1.0.0',
      title: 'Minimal',
      mode: 'dm',
      characterIds: [elena.id],
      openings: [],
    };
    const res = compileScenarioLock({
      scenario,
      characters: { [elena.id]: elena },
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.payload.compiledTier0).not.toContain('<world_axioms>');
    expect(res.payload.compiledTier0).not.toContain('<a2ui_catalog>');
    expect(res.payload.compiledTier0.toLowerCase()).not.toContain('a2ui');
    expect(res.payload.enableGenerativeA2UI).toBeUndefined();
    expect(res.payload.compiledTier0).not.toContain('<player_persona');
    expect(res.payload.compiledTier0).not.toContain('<opening_scene');
  });

  it('includes a complete, schema-validated <a2ui_catalog> example when enableGenerativeA2UI is true', () => {
    const elena = makeCharacter('elena', 'Elena', 'Clockmaker.');
    const scenario: ScenarioDef = {
      id: parseScenarioId('a2ui-full'),
      version: '1.0.0',
      title: 'A2UI Full',
      mode: 'dm',
      characterIds: [elena.id],
      openings: [],
      options: { enableGenerativeA2UI: true },
    };
    const res = compileScenarioLock({
      scenario,
      characters: { [elena.id]: elena },
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.payload.enableGenerativeA2UI).toBe(true);
    const xml = res.payload.compiledTier0;
    for (const componentName of [
      'Card',
      'Row',
      'Column',
      'Grid',
      'Tabs',
      'Collapsible',
      'Separator',
      'Text',
      'Badge',
      'StatBar',
      'KeyValueList',
      'Button',
      'TextField',
      'Slider',
      'Select',
      'Switch',
    ]) {
      expect(xml).toContain(`- ${componentName}:`);
    }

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
    expect(parsedArray.length).toBeGreaterThanOrEqual(2);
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
      capabilities: {},
      actors: {
        [linWanId]: {
          id: linWanId,
          name: '林晚',
          presentation: { avatar: AVATAR_URI, accentHue: 24 },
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
      openings: {
        upsert: [
          {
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
        ],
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
    expect(lock.capabilities).toEqual({});
    expect(lock.layerOrder).toEqual([parseLayerId('lin-wan-companion')]);
    expect(lock.triggersSnapshot).toHaveLength(1);
    expect(lock.characterSnapshots[linWanId]?.name).toBe('林晚');

    // Round-trip through parseScenarioLockPayload & parseLoreTickPayload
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
    expect(tick?.budgetLimitTokens).toBe(1600);
    expect(tick?.droppedByBudgetIds).toEqual([]);
  });

  it('injects <narrative_protocol> when drama-xml is active and filters sections/triggers by actorFilter', () => {
    const elenaId = parseCharacterId('elena');
    const kesterId = parseCharacterId('kester');
    const roomLayer: PromptLayerDef = {
      id: parseLayerId('drama-room'),
      version: '1.0.0',
      title: 'Drama Room',
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.dramaXml]: true,
        [BUILTIN_CAPABILITY_IDS.multiActor]: true,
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
    expect(elenaCompiled.payload.mode).toBe('multi-agent');
  });
});
