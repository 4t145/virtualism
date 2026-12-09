import { describe, expect, it } from 'vitest';
import {
  BUILTIN_CAPABILITY_IDS,
  createIdentityLayer,
  DomainError,
  foldLayerStack,
  inspectLayerPrimitives,
  isPlayableLayer,
  linearizeLayerIncludes,
  type PromptLayerDef,
  parseCasAssetUri,
  parseCharacterId,
  parseLayerId,
  parsePromptLayerDef,
  readCastCapability,
  readOpeningsCapability,
  SessionId,
  VIRTUALISM_RPC_SCHEMAS,
} from '../index.ts';

const SAMPLE_AVATAR = parseCasAssetUri(
  'cas://sha256/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
);

describe('Pure 4-Primitive PromptLayerDef Monoid & Universal RFC-7396 Capability Folding', () => {
  it('satisfies identity and zero-tool emergence laws for pure 1v1 companion layers using cast & openings capabilities', () => {
    const idFold = foldLayerStack([createIdentityLayer()]);
    expect(idFold.sections).toEqual([]);
    expect(idFold.triggers).toEqual([]);
    expect(idFold.stateContract).toBeUndefined();
    expect(idFold.hasStateTracking).toBe(false);
    expect(idFold.capabilities).toEqual({});
    expect(idFold.activeToolNames).toEqual([]);

    const companionLayer = parsePromptLayerDef({
      id: 'lin-wan',
      version: '1.0.0',
      title: '林晚',
      archetype: 'persona',
      playable: true,
      sections: {
        'persona:lin-wan': {
          order: 300,
          content: '林晚是住在街角旧书店楼上的插画师，说话温和自然。',
        },
      },
      triggers: {
        'memory:rainy-bus': {
          order: 10,
          cue: '聊到下雨、停电、等末班车或第一次见面时',
          content: '两年前暴雨停电的夜晚，你们在末班公交站分喝了一罐热咖啡。',
          lifecycle: { stickyTurns: 2 },
        },
      },
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.cast]: {
          actors: {
            'lin-wan': {
              id: 'lin-wan',
              name: '林晚',
              aliases: ['晚晚'],
              presentation: { avatar: SAMPLE_AVATAR, accentHue: 24 },
            },
          },
        },
        [BUILTIN_CAPABILITY_IDS.openings]: {
          items: {
            default: {
              id: 'default',
              title: '深夜热可可',
              segments: [
                {
                  kind: 'narration',
                  id: 'open-1',
                  markdown: '这么晚还没睡？刚煮了热可可，过来坐会儿吧。',
                  closed: true,
                },
              ],
            },
          },
        },
      },
    });

    const companionFold = foldLayerStack([companionLayer]);
    expect(companionFold.hasStateTracking).toBe(false);
    expect(companionFold.stateContract).toBeUndefined();
    expect(companionFold.activeToolNames).toEqual([]);
    expect(companionFold.sections).toHaveLength(1);
    expect(companionFold.triggers[0]?.cue).toContain('末班车');

    const cast = readCastCapability(companionFold.capabilities);
    expect(cast.actors[parseCharacterId('lin-wan')]?.name).toBe('林晚');
    const openings = readOpeningsCapability(companionFold.capabilities);
    expect(openings).toHaveLength(1);
    expect(openings[0]?.id).toBe('default');
    expect(isPlayableLayer(companionLayer, companionFold.capabilities)).toBe(true);
  });

  it('linearizes diamond DAG includes via Post-Order DFS and rejects cycles', () => {
    const base = parsePromptLayerDef({
      id: 'base-world',
      version: '1.0.0',
      title: 'Base World',
    });
    const left = parsePromptLayerDef({
      id: 'char-a',
      version: '1.0.0',
      title: 'Char A',
      includes: ['base-world'],
    });
    const right = parsePromptLayerDef({
      id: 'char-b',
      version: '1.0.0',
      title: 'Char B',
      includes: ['base-world'],
    });
    const story = parsePromptLayerDef({
      id: 'story-pack',
      version: '1.0.0',
      title: 'Story Pack',
      includes: ['char-a', 'char-b'],
    });

    const map = new Map<string, PromptLayerDef>([base, left, right, story].map((l) => [l.id, l]));
    const linearized = linearizeLayerIncludes([story.id], (id) => map.get(id));
    expect(linearized.map((l) => l.id)).toEqual(['base-world', 'char-a', 'char-b', 'story-pack']);

    const cycA = parsePromptLayerDef({
      id: 'cyc-a',
      version: '1.0.0',
      title: 'Cyc A',
      includes: ['cyc-b'],
    });
    const cycB = parsePromptLayerDef({
      id: 'cyc-b',
      version: '1.0.0',
      title: 'Cyc B',
      includes: ['cyc-a'],
    });
    const cycMap = new Map<string, PromptLayerDef>([
      [cycA.id, cycA],
      [cycB.id, cycB],
    ]);
    expect(() => linearizeLayerIncludes([cycA.id], (id) => cycMap.get(id))).toThrowError(
      DomainError,
    );
  });

  it('folds capabilities universally with RFC-7396 recursive merge, null/false removal, and provenance', () => {
    const l1 = parsePromptLayerDef({
      id: 'layer-base',
      version: '1.0.0',
      title: 'Base',
      sections: {
        'protocol:expression': { order: 100, content: 'Base XML protocol' },
        'persona:hero': { order: 300, content: 'Brave detective.' },
        'legacy:bloat': { order: 900, content: 'Remove me.' },
      },
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.dramaXml]: true,
        [BUILTIN_CAPABILITY_IDS.mechanics]: true,
        [BUILTIN_CAPABILITY_IDS.multiActor]: { maxActorsPerTurn: 2 },
        [BUILTIN_CAPABILITY_IDS.cast]: {
          actors: {
            elena: {
              id: 'elena',
              name: 'Elena',
              aliases: ['Boss'],
              presentation: { avatar: SAMPLE_AVATAR, accentHue: 35 },
            },
            kester: {
              id: 'kester',
              name: 'Kester',
              presentation: { accentHue: 205 },
            },
          },
          playerPersona: { name: 'Investigator', description: 'Carries a brass compass.' },
        },
        [BUILTIN_CAPABILITY_IDS.openings]: {
          items: {
            'open-b': {
              id: 'open-b',
              order: 20,
              title: 'Second',
              segments: [{ kind: 'narration', id: 's2', markdown: 'Second.', closed: true }],
            },
            'open-a': {
              id: 'open-a',
              order: 10,
              title: 'First',
              segments: [{ kind: 'narration', id: 's1', markdown: 'First.', closed: true }],
            },
          },
        },
      },
    });

    const l2 = parsePromptLayerDef({
      id: 'layer-user-tweak',
      version: '1.0.0',
      title: 'User Tweak',
      sections: {
        'protocol:expression': { content: 'Natural conversational Markdown' },
        'persona:hero': { mode: 'append', content: 'Walks with a slight limp.' },
        'legacy:bloat': null,
      },
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.mechanics]: false,
        // `true` over existing JsonObject preserves the existing object config
        [BUILTIN_CAPABILITY_IDS.multiActor]: true,
        [BUILTIN_CAPABILITY_IDS.cast]: {
          actors: {
            elena: {
              name: 'Captain Elena',
              presentation: { accentHue: 42 },
            },
            kester: null,
          },
          playerPersona: { description: 'Holds the raven-sealed letter.' },
        },
        [BUILTIN_CAPABILITY_IDS.openings]: {
          items: {
            'open-b': null,
            'open-c': {
              id: 'open-c',
              order: 5,
              title: 'Prologue',
              segments: [{ kind: 'narration', id: 's0', markdown: 'Prologue.', closed: true }],
            },
          },
        },
      },
    });

    const l3 = parsePromptLayerDef({
      id: 'layer-null-cap',
      version: '1.0.0',
      title: 'Disable Drama XML via null',
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.dramaXml]: null,
      },
    });

    const folded = foldLayerStack([l1, l2, l3]);
    expect(folded.sections.map((s) => ({ id: s.id, order: s.order, content: s.content }))).toEqual([
      { id: 'protocol:expression', order: 100, content: 'Natural conversational Markdown' },
      {
        id: 'persona:hero',
        order: 300,
        content: 'Brave detective.\nWalks with a slight limp.',
      },
    ]);
    expect(folded.activeToolNames).toEqual([]);
    expect(folded.capabilities[BUILTIN_CAPABILITY_IDS.multiActor]).toEqual({
      maxActorsPerTurn: 2,
    });
    expect(folded.capabilities[BUILTIN_CAPABILITY_IDS.dramaXml]).toBeUndefined();
    expect(folded.capabilities[BUILTIN_CAPABILITY_IDS.mechanics]).toBeUndefined();

    const cast = readCastCapability(folded.capabilities);
    expect(Object.keys(cast.actors)).toEqual(['elena']);
    expect(cast.actors[parseCharacterId('elena')]).toEqual({
      id: parseCharacterId('elena'),
      name: 'Captain Elena',
      aliases: ['Boss'],
      presentation: { avatar: SAMPLE_AVATAR, accentHue: 42 },
    });
    expect(cast.playerPersona).toEqual({
      name: 'Investigator',
      description: 'Holds the raven-sealed letter.',
    });

    const openings = readOpeningsCapability(folded.capabilities);
    expect(openings.map((o) => o.id)).toEqual(['open-c', 'open-a']);

    expect(folded.provenance.capabilities[BUILTIN_CAPABILITY_IDS.multiActor]?.steps).toEqual([
      { layerId: 'layer-base', action: 'insert' },
      { layerId: 'layer-user-tweak', action: 'replace' },
    ]);
    expect(folded.provenance.capabilities[BUILTIN_CAPABILITY_IDS.cast]?.steps).toEqual([
      { layerId: 'layer-base', action: 'insert' },
      { layerId: 'layer-user-tweak', action: 'patch' },
    ]);
    expect(folded.provenance.capabilities[BUILTIN_CAPABILITY_IDS.dramaXml]?.active).toBe(false);
    expect(folded.provenance.capabilities[BUILTIN_CAPABILITY_IDS.mechanics]?.active).toBe(false);
  });

  it('tracks state provenance across both fieldsPatch and initialStateMerge patches', () => {
    const rules = parsePromptLayerDef({
      id: 'dnd-rules',
      version: '1.0.0',
      title: 'D&D Rules',
      state: {
        fieldsPatch: {
          pc: {
            kind: 'object',
            properties: {
              name: { kind: 'string' },
              hp: { kind: 'integer', min: 0 },
            },
          },
          combat: {
            kind: 'object',
            properties: { active: { kind: 'boolean' } },
          },
        },
        initialStateMerge: {
          pc: { name: 'Adventurer', hp: 12 },
          combat: { active: false },
        },
      },
    });
    const paladin = parsePromptLayerDef({
      id: 'valen-paladin',
      version: '1.0.0',
      title: 'Valen Paladin',
      state: {
        initialStateMerge: {
          pc: { name: 'Valen', hp: 28 },
        },
      },
    });

    const folded = foldLayerStack([rules, paladin]);
    expect(folded.provenance.stateFields['pc']).toEqual({
      key: 'pc',
      originLayerId: parseLayerId('dnd-rules'),
      winningLayerId: parseLayerId('valen-paladin'),
      active: true,
      steps: [
        { layerId: parseLayerId('dnd-rules'), action: 'insert' },
        { layerId: parseLayerId('valen-paladin'), action: 'patch' },
      ],
    });
    expect(folded.provenance.stateFields['combat']?.steps).toEqual([
      { layerId: parseLayerId('dnd-rules'), action: 'insert' },
    ]);
  });

  it('computes isPlayableLayer and inspectLayerPrimitives accurately and validates RPC schemas', () => {
    const brickLayer = parsePromptLayerDef({
      id: 'world-brick',
      version: '1.0.0',
      title: 'World Brick',
      archetype: 'lore',
      playable: false,
      includes: ['dep-a'],
      sections: { 'world:premise': { content: 'Foggy harbor.' }, 'old:block': null },
      triggers: { 'lore:amber': { content: 'Amber.', anchors: ['amber'] }, 'old:lore': null },
      state: {
        fieldsPatch: { sanity: { kind: 'integer', min: 0, max: 100 } },
        initialStateMerge: { sanity: 80 },
      },
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.dramaXml]: true,
        [BUILTIN_CAPABILITY_IDS.mechanics]: false,
        [BUILTIN_CAPABILITY_IDS.a2ui]: null,
      },
    });

    expect(isPlayableLayer(brickLayer)).toBe(false);
    expect(inspectLayerPrimitives(brickLayer)).toEqual({
      hasSections: true,
      hasTriggers: true,
      hasState: true,
      hasCapabilities: true,
      hasIncludes: true,
      counts: {
        sectionsUpsert: 1,
        sectionsRemove: 1,
        triggersUpsert: 1,
        triggersRemove: 1,
        stateFields: 1,
        capabilitiesEnable: 1,
        capabilitiesDisable: 2,
        includes: 1,
      },
    });

    const recipeLayer = parsePromptLayerDef({
      id: 'my-recipe',
      version: '1.0.0',
      title: 'My Recipe',
      archetype: 'recipe',
    });
    expect(isPlayableLayer(recipeLayer)).toBe(true);

    const suppressedRecipe = parsePromptLayerDef({
      id: 'hidden-recipe',
      version: '1.0.0',
      title: 'Hidden Recipe',
      archetype: 'recipe',
      playable: false,
    });
    expect(isPlayableLayer(suppressedRecipe)).toBe(false);

    const folded = foldLayerStack([brickLayer]);
    const parsedCreate = VIRTUALISM_RPC_SCHEMAS['sessions/createFromLayers'].response.parse({
      sessionId: SessionId('vt-layer-1'),
      primaryLayerId: 'world-brick',
      layerOrder: folded.layerOrder,
      mode: 'dm',
      activeToolNames: folded.activeToolNames,
    });
    expect(parsedCreate.activeToolNames).toEqual(['commit_turn_effects']);

    const parsedPreview = VIRTUALISM_RPC_SCHEMAS['layers/previewStack'].response.parse({
      linearizedLayers: [brickLayer],
      folded,
      compiledTier0: 'Tier 0 preview',
      estimatedPrefixTokens: 128,
    });
    expect(parsedPreview.folded.initialWorldState).toEqual({ sanity: 80 });
    expect(parseLayerId('my-recipe')).toBe('my-recipe');
  });
});
