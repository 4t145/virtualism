import {
  BUILTIN_CAPABILITY_IDS,
  type PromptLayerDef,
  parseLayerId,
  parseOverlayId,
  parseWorldId,
  promptLayerDefSchema,
  type WorldDef,
} from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import {
  createLayerAlgebraStore,
  synthesizeLayersFromLegacyAssets,
  validateTier0Eligibility,
} from './model/layer-algebra-store.ts';

describe('widgets/prompt-lanes-board layer-algebra-store', () => {
  const loreLayer: PromptLayerDef = {
    id: parseLayerId('mistport-lore'),
    version: '1.0.0',
    title: 'Mistport Lore',
    archetype: 'lore',
    sections: {
      'world:tone': { order: 100, title: 'World Tone', content: 'Rain-soaked coastal intrigue.' },
    },
    triggers: {
      'mem-dock': {
        order: 10,
        anchors: ['dock'],
        cue: 'Foggy harbor bells at midnight',
        content: 'Dock 7 is sealed after curfew.',
      },
    },
  };

  const storyLayer: PromptLayerDef = {
    id: parseLayerId('mistport-story'),
    version: '1.0.0',
    title: 'Mistport Story',
    archetype: 'story',
    includes: [parseLayerId('mistport-lore')],
    capabilities: { [BUILTIN_CAPABILITY_IDS.dramaXml]: true },
    sections: {
      'story:premise': {
        order: 200,
        title: 'Premise',
        content: 'A lantern flickers in the storm.',
      },
    },
  };

  const tweakA: PromptLayerDef = {
    id: parseLayerId('tweak-warm'),
    version: '1.0.0',
    title: 'Warm Tone Tweak',
    archetype: 'tweak',
    sections: {
      'world:tone': { mode: 'replace', content: 'Warm nostalgic harbor dusk.' },
    },
  };

  const tweakB: PromptLayerDef = {
    id: parseLayerId('tweak-noir'),
    version: '1.0.0',
    title: 'Noir Tone Tweak',
    archetype: 'tweak',
    sections: {
      'world:tone': { mode: 'replace', content: 'Hardboiled midnight noir.' },
    },
  };

  const companionLayer: PromptLayerDef = {
    id: parseLayerId('lin-wan-companion'),
    version: '1.0.0',
    title: 'Lin Wan Companion',
    archetype: 'persona',
    sections: {
      'persona:core': { order: 100, title: 'Persona', content: 'Gentle late-night companion.' },
    },
  };

  it('treats all explicit layers homogeneously (zero base vs extra split), tracks includedBy, and reorders any layer under Last-Write-Wins', () => {
    expect(validateTier0Eligibility('x', 'Static prose').ok).toBe(true);
    expect(validateTier0Eligibility('x', 'Roll {{dice 1d20}}').ok).toBe(false);
    expect(validateTier0Eligibility('x', 'Static', 'state.hp < 5').ok).toBe(false);

    const store = createLayerAlgebraStore();
    store.loadCatalog([loreLayer, storyLayer, tweakA, tweakB, companionLayer], [storyLayer.id]);

    // `storyLayer` auto-expands `mistport-lore` below it and records `includedBy`
    expect(store.getSnapshot().entryLayerIds).toEqual([storyLayer.id]);
    expect(store.getSnapshot().includedBy[loreLayer.id]).toEqual([storyLayer.id]);
    expect(store.getSnapshot().linearizedLayers.map((l) => l.id)).toEqual([
      loreLayer.id,
      storyLayer.id,
    ]);
    expect(store.getSnapshot().folded.sections.map((s) => s.id)).toEqual([
      'world:tone',
      'story:premise',
    ]);

    // Push tweakA then tweakB -> tweakB sits on top and wins
    store.pushLayer(tweakA.id);
    store.pushLayer(tweakB.id);
    expect(store.getSnapshot().entryLayerIds).toEqual([storyLayer.id, tweakA.id, tweakB.id]);
    expect(store.getSnapshot().folded.sections[0]?.content).toBe('Hardboiled midnight noir.');
    expect(store.getSnapshot().folded.provenance.sections['world:tone']).toMatchObject({
      originLayerId: loreLayer.id,
      winningLayerId: tweakB.id,
      active: true,
    });

    // Move tweakA up -> tweakA now sits above tweakB and wins; even storyLayer can move freely!
    store.moveLayer(tweakA.id, 'up');
    expect(store.getSnapshot().entryLayerIds).toEqual([storyLayer.id, tweakB.id, tweakA.id]);
    expect(store.getSnapshot().folded.sections[0]?.content).toBe('Warm nostalgic harbor dusk.');

    // Move storyLayer itself up above tweakB (impossible under legacy "base vs overlay" split!)
    store.moveLayer(storyLayer.id, 'up');
    expect(store.getSnapshot().entryLayerIds).toEqual([tweakB.id, storyLayer.id, tweakA.id]);

    // Clear stack down to Monoid Identity `Id` (`entryLayerIds: []`) -> 0 sections, 0 tools
    store.clearStack();
    expect(store.getSnapshot().entryLayerIds).toEqual([]);
    expect(store.getSnapshot().linearizedLayers).toEqual([]);
    expect(store.getSnapshot().folded.sections).toEqual([]);
    expect(store.getSnapshot().folded.activeToolNames).toEqual([]);
  });

  it('supports authoring a brand-new layer from scratch on Identity [], enforces Tier 0 macro gate, and computes emergent 0-tool contract', () => {
    const store = createLayerAlgebraStore();
    store.loadCatalog([companionLayer], [companionLayer.id]);

    // Pure companion starts with 0 tools and natural Markdown (no drama-xml)
    expect(store.getSnapshot().folded.activeToolNames).toEqual([]);
    expect(Object.hasOwn(store.getSnapshot().folded.capabilities, 'drama-xml')).toBe(false);

    // Toggle mechanics & a2ui capabilities live -> orthogonal tools emerge (`render_a2ui` without `commit_turn_effects` since companion has 0 state!)
    store.toggleCapability(BUILTIN_CAPABILITY_IDS.mechanics, true);
    expect(store.getSnapshot().folded.activeToolNames).toEqual(['resolve_mechanic']);
    store.toggleCapability(BUILTIN_CAPABILITY_IDS.a2ui, true);
    expect(store.getSnapshot().folded.activeToolNames).toEqual(['render_a2ui', 'resolve_mechanic']);

    // Dynamic macro in Tier 0 section is rejected by the KV cache gate
    expect(
      store.upsertSectionPatch('persona:clock', {
        content: 'Current time is {{time}}',
      }),
    ).toBe(false);
    expect(store.getSnapshot().gateRejection?.kind).toBe('has-dynamic-macro');

    // Clear down to 0-layer Identity `Id` and author a brand-new standalone layer from scratch
    store.clearStack();
    expect(
      store.upsertSectionPatch('custom:voice', {
        title: 'Voice',
        mode: 'replace',
        content: 'Soft spoken radio host.',
      }),
    ).toBe(true);

    const built = store.buildTweakLayerDef({
      id: parseLayerId('midnight-radio'),
      title: 'Midnight Radio',
    });
    expect(built).toBeDefined();
    expect(promptLayerDefSchema.safeParse(built).success).toBe(true);
  });

  it('lifts legacy worlds and overlays deterministically via synthesizeLayersFromLegacyAssets', () => {
    const sampleWorld: WorldDef = {
      id: parseWorldId('lantern-coast'),
      version: '1.0.0',
      title: 'Lantern Coast',
      tier0Blocks: [{ id: 'axiom-1', order: 10, content: 'Fog clings to the brass lighthouse.' }],
      loreEntries: [],
      ruleBlocks: [],
    };
    const lifted = synthesizeLayersFromLegacyAssets({
      worlds: [sampleWorld],
      overlays: [
        {
          id: parseOverlayId('coastal-tweak'),
          version: '1.0.0',
          title: 'Coastal Tweak',
          priority: 10,
          patches: [],
        },
      ],
    });
    expect(lifted.map((l) => l.id)).toEqual([
      parseLayerId('lantern-coast'),
      parseLayerId('coastal-tweak'),
    ]);
  });
});
