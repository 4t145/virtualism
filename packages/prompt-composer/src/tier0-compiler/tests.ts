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
        'z-physics': {
          after: ['a-geography'],
          title: 'Brass Laws',
          content: 'Steam powers everything.',
        },
        'a-geography': { content: 'Built atop floating gears.' },
        'prime-axiom': { slot: 'preamble', content: 'Never break the chronometer.' },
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
        'overlay-axiom': {
          slot: 'preamble',
          after: ['prime-axiom'],
          content: 'Gears hum at dusk.',
        },
        'persona:elena': { actor: elenaId, content: 'Clockmaker detective.' },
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
    const contractIdx = xml.indexOf('<world_state_contract>');
    const a2uiIdx = xml.indexOf('<a2ui_catalog>');
    const playerIdx = xml.indexOf('<player_persona');
    const openingIdx = xml.indexOf('<opening_scene');

    expect(protocolIdx).toBeGreaterThanOrEqual(0);
    expect(primeIdx).toBeGreaterThan(protocolIdx);
    expect(overlayIdx).toBeGreaterThan(primeIdx);
    expect(geoIdx).toBeGreaterThan(overlayIdx);
    expect(physIdx).toBeGreaterThan(geoIdx);
    expect(contractIdx).toBeGreaterThan(physIdx);
    expect(a2uiIdx).toBeGreaterThan(contractIdx);
    expect(playerIdx).toBeGreaterThan(a2uiIdx);
    expect(openingIdx).toBeGreaterThan(playerIdx);

    // Narrative protocol uses Tool-First commit_turn_effects ordering
    expect(xml).toContain(
      'call commit_turn_effects FIRST (before writing <narration>/<speech> prose)',
    );
    // <world_state_contract> exposes public fields while hiding secretPlot
    expect(xml).toContain(
      'actors: collection&lt;entryId, { hp: integer [0..maxRef:maxHp], maxHp: integer [min:1] }&gt;',
    );
    expect(xml).not.toContain('secretPlot');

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
    expect(lock.compiledTier0).not.toContain('<world_state_contract>');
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

  it('emits deterministic <sandbox_mechanics> XML without JS code or tables and locks Tier-1 sandbox snapshots', () => {
    const sandboxLayer: PromptLayerDef = {
      id: parseLayerId('sandbox-arena'),
      version: '1.0.0',
      title: 'Sandbox Arena',
      kind: 'vrecipe',
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.dramaXml]: true,
      },
      sections: {
        'arena:rules': { order: 100, content: 'Fight honorably in the bronze ring.' },
      },
      tables: {
        loot_table: {
          secret_gold_formula: 'DO_NOT_LEAK_TABLE_TO_TIER0',
          dropRate: 0.25,
        },
      },
      scripts: {
        z_calc: {
          id: 'z_calc',
          description: 'Compute damage with armor < 10 & shield "bonus"',
          code: 'const SECRET_JS_CODE_SENTINEL = 42; return { data: { dmg: 7 } };',
        },
        a_init: {
          id: 'a_init',
          code: 'return { data: { init: 15 } };',
        },
      },
      sandboxUi: {
        title: 'Arena HUD',
        html: '<section>Arena</section>',
        heightPx: 240,
      },
      permissions: {
        storage: true,
        net: ['api.example.com'],
      },
    };

    const folded = foldLayerStack([sandboxLayer]);
    expect(folded.activeToolNames).toEqual(['resolve_mechanic']);

    const compiled = compileLayerStackLock({
      folded,
      primaryScenarioId: parseScenarioId('sandbox-arena'),
    });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;

    const { payload } = compiled;
    expect(payload.compiledTier0).toContain('resolve_mechanic');
    expect(payload.compiledTier0).toContain('<sandbox_mechanics>');
    expect(payload.compiledTier0).toContain('<mechanic id="a_init" />');
    expect(payload.compiledTier0).toContain(
      '<mechanic id="z_calc">Compute damage with armor &lt; 10 &amp; shield "bonus"</mechanic>',
    );
    // Deterministic sorting: a_init precedes z_calc
    expect(payload.compiledTier0.indexOf('id="a_init"')).toBeLessThan(
      payload.compiledTier0.indexOf('id="z_calc"'),
    );
    // Never leak JS code or tables into Tier 0 prompt
    expect(payload.compiledTier0).not.toContain('SECRET_JS_CODE_SENTINEL');
    expect(payload.compiledTier0).not.toContain('DO_NOT_LEAK_TABLE_TO_TIER0');

    expect(payload.tablesSnapshot).toEqual(folded.tables);
    expect(payload.scriptsSnapshot).toEqual(folded.scripts);
    expect(payload.sandboxUiSnapshot).toEqual(folded.sandboxUi);
    expect(payload.permissionsSnapshot).toEqual(folded.permissions);

    // Round-trip through JSON & ScenarioLockPayload projection parser
    const roundTripped = parseScenarioLockPayload(JSON.parse(JSON.stringify(payload)));
    expect(roundTripped).toEqual(payload);

    // Dynamic macro inside script description is rejected at Tier 0 gate
    const macroScriptLayer: PromptLayerDef = {
      id: parseLayerId('bad-script-desc'),
      version: '1.0.0',
      title: 'Bad Script',
      scripts: {
        clock_check: {
          id: 'clock_check',
          description: 'Runs at {{ time }}',
          code: 'return { data: {} };',
        },
      },
    };
    const macroRes = compileLayerStackLock({
      folded: foldLayerStack([macroScriptLayer]),
      primaryScenarioId: parseScenarioId('bad-script-desc'),
    });
    expect(macroRes.ok).toBe(false);
    if (!macroRes.ok) {
      expect(macroRes.error.code).toBe('DYNAMIC_MACRO_IN_TIER0');
    }
  });

  it('emits <world_state_contract> for non-drama-xml stateful stacks with empty collection schemas, active sandboxUi binding, XML escaping, and protocol:state-sync override', () => {
    const statefulMarkdownLayer: PromptLayerDef = {
      id: parseLayerId('live-ui-sim'),
      version: '1.0.0',
      title: 'Live UI Sim',
      kind: 'vrecipe',
      sections: {
        'core:premise': { content: 'Interactive simulation with a live custom UI.' },
      },
      state: {
        fieldsPatch: {
          phase: {
            kind: 'string',
            enumValues: ['onboarding', 'playing'],
            description: 'Phase (< 2 stages & deterministic)',
          },
          dossiers: {
            kind: 'collection',
            description: 'Active character profiles rendered in sidebar',
            itemFields: {
              name: { kind: 'string', description: 'Display name' },
              depth: { kind: 'integer', min: 0, max: 100, description: 'Sync level' },
              secretGoal: { kind: 'string', visibility: 'secret', description: 'HIDDEN_SECRET' },
            },
          },
        },
        initialStateMerge: {
          phase: 'onboarding',
          dossiers: {},
        },
      },
      sandboxUi: {
        title: 'Monitor <HUD> & Deck',
        mode: 'stage',
        html: '<div id="raw-html-must-not-leak">RAW_HTML_SENTINEL</div>',
      },
    };

    const compiled = compileLayerStackLock({
      folded: foldLayerStack([statefulMarkdownLayer]),
      primaryScenarioId: parseScenarioId('live-ui-sim'),
    });
    expect(compiled.ok).toBe(true);
    if (!compiled.ok) return;

    const xml = compiled.payload.compiledTier0;
    // Natural Markdown stack omits <narrative_protocol> while still emitting <world_state_contract>
    expect(xml).not.toContain('<narrative_protocol>');
    expect(xml).toContain('<world_state_contract>');
    expect(xml).toContain('active custom UI "Monitor &lt;HUD&gt; &amp; Deck"');
    expect(xml).not.toContain('RAW_HTML_SENTINEL');
    expect(xml).toContain(
      'dossiers: collection&lt;entryId, { depth: integer [0..100], name: string }&gt; — Active character profiles rendered in sidebar',
    );
    expect(xml).toContain('&lt;entryId&gt;.depth: integer [0..100] — Sync level');
    expect(xml).toContain('Phase (&lt; 2 stages &amp; deterministic)');
    expect(xml).toContain('Step 1 (Sync UI State First)');
    expect(xml).toContain(
      'Immediately after commit_turn_effects returns &lt;state_synced status="ok" ... awaiting_narrative="true"&gt;',
    );
    expect(xml).not.toContain('{"ok":true,"awaitingNarrative":true}');
    expect(xml).not.toContain('secretGoal');
    expect(xml).not.toContain('HIDDEN_SECRET');

    // Creator section `protocol:state-sync` overrides auto-generated <world_state_contract>
    const overrideLayer: PromptLayerDef = {
      ...statefulMarkdownLayer,
      id: parseLayerId('live-ui-override'),
      sections: {
        ...statefulMarkdownLayer.sections,
        'protocol:state-sync': { content: 'Custom creator state sync rules.' },
      },
    };
    const overridden = compileLayerStackLock({
      folded: foldLayerStack([overrideLayer]),
      primaryScenarioId: parseScenarioId('live-ui-override'),
    });
    expect(overridden.ok).toBe(true);
    if (overridden.ok) {
      expect(overridden.payload.compiledTier0).not.toContain('<world_state_contract>');
      expect(overridden.payload.compiledTier0).toContain('Custom creator state sync rules.');
    }

    // Dynamic macro inside public state field description is rejected by Tier 0 macro gate
    const badStateMacroLayer: PromptLayerDef = {
      id: parseLayerId('bad-state-macro'),
      version: '1.0.0',
      title: 'Bad State Macro',
      state: {
        fieldsPatch: {
          clock: { kind: 'string', description: 'Synced to {{ time }}' },
        },
        initialStateMerge: { clock: 'noon' },
      },
    };
    const badMacroRes = compileLayerStackLock({
      folded: foldLayerStack([badStateMacroLayer]),
      primaryScenarioId: parseScenarioId('bad-state-macro'),
    });
    expect(badMacroRes.ok).toBe(false);
    if (!badMacroRes.ok) {
      expect(badMacroRes.error.code).toBe('DYNAMIC_MACRO_IN_TIER0');
      if (badMacroRes.error.code === 'DYNAMIC_MACRO_IN_TIER0') {
        expect(badMacroRes.error.blockId).toBe('state_contract:clock:description');
      }
    }
  });

  it('injects generate_image discipline in <narrative_protocol> ONLY when image-gen capability is active and round-trips activeToolNames', () => {
    const baseDramaLayer: PromptLayerDef = {
      id: parseLayerId('base-drama'),
      version: '1.0.0',
      title: 'Base Drama',
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.dramaXml]: true,
      },
      sections: {
        premise: { content: 'A moonlit pavilion.' },
      },
    };

    const withoutImg = compileLayerStackLock({
      folded: foldLayerStack([baseDramaLayer]),
      primaryScenarioId: parseScenarioId('base-drama'),
    });
    expect(withoutImg.ok).toBe(true);
    if (!withoutImg.ok) return;
    expect(withoutImg.payload.activeToolNames).toEqual([]);
    expect(withoutImg.payload.compiledTier0).not.toContain('generate_image');

    const withImgLayer: PromptLayerDef = {
      ...baseDramaLayer,
      id: parseLayerId('illustrated-drama'),
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.dramaXml]: true,
        [BUILTIN_CAPABILITY_IDS.imageGen]: {
          stylePrompt: 'ink wash painting',
          defaultAspectRatio: '16:9',
        },
      },
    };
    const withImg = compileLayerStackLock({
      folded: foldLayerStack([withImgLayer]),
      primaryScenarioId: parseScenarioId('illustrated-drama'),
    });
    expect(withImg.ok).toBe(true);
    if (!withImg.ok) return;
    expect(withImg.payload.activeToolNames).toEqual(['generate_image']);
    expect(withImg.payload.compiledTier0).toContain('call generate_image BEFORE writing prose');
    expect(withImg.payload.compiledTier0).toContain('![caption](cas://sha256/...)');

    const roundTripped = parseScenarioLockPayload(JSON.parse(JSON.stringify(withImg.payload)));
    expect(roundTripped).toEqual(withImg.payload);

    // When cast actors carry presentation.avatar / sprites and image-gen is active,
    // <visual_reference_roster> is compiled deterministically into Tier 0.
    const avatarA = `cas://sha256/${'a'.repeat(64)}` as const;
    const spriteCombat = `cas://sha256/${'b'.repeat(64)}` as const;
    const withCastPortraitsLayer: PromptLayerDef = {
      ...withImgLayer,
      id: parseLayerId('illustrated-cast-drama'),
      capabilities: {
        ...withImgLayer.capabilities,
        [BUILTIN_CAPABILITY_IDS.cast]: {
          actors: {
            'pei-zhao': {
              id: 'pei-zhao',
              name: '裴昭',
              presentation: {
                avatar: avatarA,
                sprites: { combat: spriteCombat },
              },
            },
          },
        },
      },
    };
    const withRoster = compileLayerStackLock({
      folded: foldLayerStack([withCastPortraitsLayer]),
      primaryScenarioId: parseScenarioId('illustrated-cast-drama'),
    });
    expect(withRoster.ok).toBe(true);
    if (!withRoster.ok) return;
    expect(withRoster.payload.compiledTier0).toContain('<visual_reference_roster>');
    expect(withRoster.payload.compiledTier0).toContain(
      `<actor id="pei-zhao" name="裴昭" avatar="${avatarA}">`,
    );
    expect(withRoster.payload.compiledTier0).toContain(
      `<sprite key="combat" uri="${spriteCombat}" />`,
    );
  });
});
