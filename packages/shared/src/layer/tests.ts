import { describe, expect, it } from 'vitest';
import {
  BUILTIN_CAPABILITY_IDS,
  characterToLayer,
  createIdentityLayer,
  DomainError,
  foldLayerStack,
  linearizeLayerIncludes,
  overlayToLayer,
  type PromptLayerDef,
  parseCasAssetUri,
  parseCharacterId,
  parseLayerId,
  parseOverlayId,
  parsePromptLayerDef,
  parseScenarioId,
  parseWorldId,
  SessionId,
  scenarioToLayer,
  VIRTUALISM_RPC_SCHEMAS,
  worldToLayer,
} from '../index.ts';

const SAMPLE_AVATAR = parseCasAssetUri(
  'cas://sha256/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
);

describe('PromptLayerDef Monoid, DAG topological linearization & canonical lifting', () => {
  it('satisfies identity and zero-tool emergence laws for pure 1v1 companion layers', () => {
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
      openings: {
        upsert: [
          {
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
        ],
      },
    });

    const companionFold = foldLayerStack([companionLayer]);
    expect(companionFold.hasStateTracking).toBe(false);
    expect(companionFold.stateContract).toBeUndefined();
    expect(companionFold.activeToolNames).toEqual([]);
    expect(companionFold.sections).toHaveLength(1);
    expect(companionFold.triggers[0]?.cue).toContain('末班车');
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

  it('decouples Override Order (stack position) from Layout Order (section.order) and tracks provenance', () => {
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
      },
    });

    const l2 = parsePromptLayerDef({
      id: 'layer-user-tweak',
      version: '1.0.0',
      title: 'User Tweak',
      sections: {
        // Override content without specifying order -> must stay at order 100!
        'protocol:expression': { content: 'Natural conversational Markdown' },
        // Append without replacing upstream persona
        'persona:hero': { mode: 'append', content: 'Walks with a slight limp.' },
        // Suppress bloated section
        'legacy:bloat': null,
      },
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.mechanics]: false,
      },
    });

    const folded = foldLayerStack([l1, l2]);
    expect(folded.sections.map((s) => ({ id: s.id, order: s.order, content: s.content }))).toEqual([
      { id: 'protocol:expression', order: 100, content: 'Natural conversational Markdown' },
      {
        id: 'persona:hero',
        order: 300,
        content: 'Brave detective.\nWalks with a slight limp.',
      },
    ]);
    expect(folded.activeToolNames).toEqual([]);
    expect(folded.provenance.sections['persona:hero']).toMatchObject({
      originLayerId: 'layer-base',
      winningLayerId: 'layer-user-tweak',
      active: true,
      steps: [
        { layerId: 'layer-base', action: 'insert' },
        { layerId: 'layer-user-tweak', action: 'append' },
      ],
    });
    expect(folded.provenance.sections['legacy:bloat']?.active).toBe(false);
    expect(folded.provenance.capabilities[BUILTIN_CAPABILITY_IDS.mechanics]?.active).toBe(false);
  });

  it('canonically lifts legacy World / Character / Scenario / Overlay manifests and validates Phase 5 RPC schemas', () => {
    const worldId = parseWorldId('mistport');
    const charId = parseCharacterId('elena');
    const scenarioId = parseScenarioId('rainy-night');
    const overlayId = parseOverlayId('user-mod');

    const worldLayer = worldToLayer({
      id: worldId,
      version: '1.0.0',
      title: 'Mistport',
      tier0Blocks: [{ id: 'premise', order: 10, content: 'Foggy harbor.' }],
      loreEntries: [
        {
          id: 'amber',
          order: 10,
          content: 'Glowing shard.',
          trigger: { keywords: ['amber'] },
        },
      ],
      ruleBlocks: [{ id: 'low-sanity', order: 20, when: 'sanity < 40', content: 'Whispers.' }],
      stateContract: {
        fields: { sanity: { kind: 'integer', min: 0, max: 100 } },
        initialState: { sanity: 80 },
      },
    });

    const charLayer = characterToLayer({
      id: charId,
      version: '1.0.0',
      name: 'Elena',
      persona: { coreIdentity: 'Tavern keeper.' },
      presentation: { avatar: SAMPLE_AVATAR },
    });

    const scenarioLayer = scenarioToLayer({
      id: scenarioId,
      version: '1.0.0',
      title: 'Rainy Night',
      mode: 'dm',
      worldId,
      characterIds: [charId],
      openings: [],
      options: { enableGenerativeA2UI: true },
    });

    const tweakLayer = overlayToLayer({
      id: overlayId,
      version: '1.0.0',
      title: 'User Mod',
      priority: 10,
      patches: [
        {
          targetKind: 'world',
          targetId: worldId,
          stateContract: { initialStateMerge: { sanity: 65 } },
        },
      ],
    });

    const lookup = new Map<string, PromptLayerDef>(
      [worldLayer, charLayer, scenarioLayer, tweakLayer].map((l) => [l.id, l]),
    );
    const stack = linearizeLayerIncludes(
      [parseLayerId('rainy-night'), parseLayerId('user-mod')],
      (id) => lookup.get(id),
    );
    const folded = foldLayerStack(stack);

    expect(folded.layerOrder).toEqual(['mistport', 'elena', 'rainy-night', 'user-mod']);
    expect(folded.hasStateTracking).toBe(true);
    expect(folded.initialWorldState).toEqual({ sanity: 65 });
    expect(folded.activeToolNames).toEqual([
      'commit_turn_effects',
      'render_a2ui',
      'resolve_mechanic',
    ]);

    // Validate new RPC schemas round-trip cleanly
    const parsedCreate = VIRTUALISM_RPC_SCHEMAS['sessions/createFromLayers'].response.parse({
      sessionId: SessionId('vt-layer-1'),
      primaryLayerId: 'rainy-night',
      layerOrder: folded.layerOrder,
      mode: 'dm',
      activeToolNames: folded.activeToolNames,
    });
    expect(parsedCreate.activeToolNames).toEqual([
      'commit_turn_effects',
      'render_a2ui',
      'resolve_mechanic',
    ]);

    const parsedPreview = VIRTUALISM_RPC_SCHEMAS['layers/previewStack'].response.parse({
      linearizedLayers: stack,
      folded,
      compiledTier0: 'Tier 0 preview',
      estimatedPrefixTokens: 128,
    });
    expect(parsedPreview.folded.initialWorldState).toEqual({ sanity: 65 });

    // First-class user Recipe archetype + sessions/createFromLayers draftTopLayer request schema
    const userRecipe = parsePromptLayerDef({
      id: 'my-midnight-recipe',
      version: '1.0.0',
      title: 'Midnight Noir Mix',
      summary: 'Elena + Rainy Night with gentle mood override.',
      archetype: 'recipe',
      includes: ['rainy-night', 'user-mod'],
      sections: {
        'custom:mood': { order: 450, content: 'Keep dialogue warm and unhurried.' },
      },
    });
    expect(userRecipe.archetype).toBe('recipe');

    const parsedCreateReq = VIRTUALISM_RPC_SCHEMAS['sessions/createFromLayers'].request.parse({
      entryLayerIds: ['rainy-night'],
      draftTopLayer: userRecipe,
    });
    expect(parsedCreateReq.draftTopLayer?.id).toBe(parseLayerId('my-midnight-recipe'));
  });
});
