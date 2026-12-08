import {
  BUILTIN_CAPABILITY_IDS,
  overlayPatchDefSchema,
  type PromptLayerDef,
  parseLayerId,
  parseOverlayId,
  parseWorldId,
  promptLayerDefSchema,
  type WorldDef,
} from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import { createPromptLanesBoardStore, validateTier0Eligibility } from './model/board-store.ts';
import {
  createLayerAlgebraStore,
  synthesizeLayersFromLegacyAssets,
} from './model/layer-algebra-store.ts';

describe('widgets/prompt-lanes-board board-store', () => {
  const sampleWorld: WorldDef = {
    id: parseWorldId('lantern-coast'),
    version: '1.0.0',
    title: 'Lantern Coast',
    tier0Blocks: [
      {
        id: 'axiom-1',
        order: 10,
        title: 'Setting',
        content: 'Fog clings to the brass lighthouse.',
      },
      { id: 'axiom-2', order: 20, title: 'Tone', content: 'Atmospheric coastal mystery.' },
    ],
    loreEntries: [
      {
        id: 'lore-static',
        order: 10,
        content: 'The lighthouse keeper never leaves the tower.',
        trigger: { keywords: ['lighthouse'] },
      },
      {
        id: 'lore-dynamic-macro',
        order: 20,
        content: 'Current clock is {{time}} and hp is {{state.hp}}.',
        trigger: { keywords: ['clock'] },
      },
      {
        id: 'lore-predicate',
        order: 30,
        content: 'Elena reveals her secret cellar.',
        trigger: { keywords: ['cellar'], when: 'state.trust >= 50' },
      },
    ],
    ruleBlocks: [
      {
        id: 'rule-sanity',
        order: 10,
        when: 'state.sanity < 30',
        content: 'Describe flickering shadows in peripheral vision.',
      },
    ],
  };

  it('blocks moving dynamic-macro and when-predicate blocks into Tier 0 and blocks dynamic macro edits', () => {
    expect(validateTier0Eligibility('x', 'Static prose').ok).toBe(true);
    expect(validateTier0Eligibility('x', 'Roll {{dice 1d20}}').ok).toBe(false);
    expect(validateTier0Eligibility('x', 'Static', 'state.hp < 5').ok).toBe(false);

    const store = createPromptLanesBoardStore();
    store.loadWorld(sampleWorld);

    // Rule with `when` is blocked
    expect(store.moveBlockToTier0('rule', 'rule-sanity')).toBe(false);
    expect(store.getSnapshot().gateRejection).toEqual({
      kind: 'has-when-predicate',
      blockId: 'rule-sanity',
      when: 'state.sanity < 30',
    });
    expect(store.getSnapshot().ruleBlocks).toHaveLength(1);
    expect(store.getSnapshot().tier0Blocks).toHaveLength(2);

    // Lore with `{{time}}` dynamic macro is blocked
    expect(store.moveBlockToTier0('lore', 'lore-dynamic-macro')).toBe(false);
    expect(store.getSnapshot().gateRejection?.kind).toBe('has-dynamic-macro');

    // Lore with `when` predicate is blocked
    expect(store.moveBlockToTier0('lore', 'lore-predicate')).toBe(false);
    expect(store.getSnapshot().gateRejection?.kind).toBe('has-when-predicate');

    // Editing an existing Tier 0 block to contain {{random}} is blocked
    expect(store.updateTier0Block('axiom-1', { content: 'Pick {{random}}' })).toBe(false);
    expect(store.getSnapshot().gateRejection?.kind).toBe('has-dynamic-macro');
    expect(store.getSnapshot().tier0Blocks[0]?.content).toBe('Fog clings to the brass lighthouse.');
  });

  it('promotes static lore to Tier 0, reorders blocks, and serializes a schema-valid OverlayPatchDef', () => {
    const store = createPromptLanesBoardStore();
    store.loadWorld(sampleWorld);

    // Static lore without when/macros promotes cleanly to Tier 0
    expect(store.moveBlockToTier0('lore', 'lore-static')).toBe(true);
    expect(store.getSnapshot().gateRejection).toBeUndefined();
    expect(store.getSnapshot().tier0Blocks.map((b) => b.id)).toEqual([
      'axiom-1',
      'axiom-2',
      'lore-static',
    ]);
    expect(store.getSnapshot().removedLoreIds).toContain('lore-static');

    // Reorder Tier 0 and demote axiom-2 to Tier 2 rule
    store.reorderTier0Block('lore-static', 0);
    expect(store.getSnapshot().tier0Blocks.map((b) => b.id)).toEqual([
      'lore-static',
      'axiom-1',
      'axiom-2',
    ]);
    expect(store.moveTier0BlockToTier2('axiom-2', 'rule', { when: 'turn >= 2' })).toBe(true);

    const overlay = store.buildOverlayPatchDef({
      id: parseOverlayId('coastal-tweaks'),
      title: 'Coastal Tweaks',
      priority: 50,
    });
    expect(overlay).toBeDefined();
    const validated = overlayPatchDefSchema.safeParse(overlay);
    expect(validated.success).toBe(true);
    if (overlay !== undefined) {
      const worldPatch = overlay.patches[0];
      expect(worldPatch?.targetKind).toBe('world');
      if (worldPatch?.targetKind === 'world') {
        expect(worldPatch.tier0Blocks?.removeIds).toContain('axiom-2');
        expect(worldPatch.loreEntries?.removeIds).toContain('lore-static');
        expect(worldPatch.ruleBlocks?.upsert?.map((r) => r.id)).toContain('axiom-2');
      }
    }
  });
});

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

  it('expands includes bottom-to-top, reorders extra layers under Last-Write-Wins, and tracks provenance', () => {
    const store = createLayerAlgebraStore();
    store.loadCatalog([loreLayer, storyLayer, tweakA, tweakB, companionLayer], storyLayer.id);

    // Base story auto-expands `mistport-lore` below it
    expect(store.getSnapshot().linearizedLayers.map((l) => l.id)).toEqual([
      loreLayer.id,
      storyLayer.id,
    ]);
    expect(store.getSnapshot().folded.sections.map((s) => s.id)).toEqual([
      'world:tone',
      'story:premise',
    ]);
    expect(store.getSnapshot().folded.provenance.sections['world:tone']?.winningLayerId).toBe(
      loreLayer.id,
    );

    // Stack tweakA then tweakB -> tweakB wins
    store.addExtraLayer(tweakA.id);
    store.addExtraLayer(tweakB.id);
    expect(store.getSnapshot().extraLayerIds).toEqual([tweakA.id, tweakB.id]);
    expect(store.getSnapshot().folded.sections[0]?.content).toBe('Hardboiled midnight noir.');
    expect(store.getSnapshot().folded.provenance.sections['world:tone']).toMatchObject({
      originLayerId: loreLayer.id,
      winningLayerId: tweakB.id,
      active: true,
    });

    // Move tweakA up (higher precedence than tweakB) -> tweakA now wins!
    store.moveExtraLayer(tweakA.id, 'up');
    expect(store.getSnapshot().extraLayerIds).toEqual([tweakB.id, tweakA.id]);
    expect(store.getSnapshot().folded.sections[0]?.content).toBe('Warm nostalgic harbor dusk.');
    expect(store.getSnapshot().folded.provenance.sections['world:tone']?.winningLayerId).toBe(
      tweakA.id,
    );
  });

  it('computes emergent 0-tool contract, enforces Tier 0 macro gate, supports suppression/restore, and serializes schema-valid tweak layers', () => {
    const store = createLayerAlgebraStore();
    store.loadCatalog([companionLayer], companionLayer.id);

    // Pure companion starts with 0 tools and natural Markdown (no drama-xml)
    expect(store.getSnapshot().folded.activeToolNames).toEqual([]);
    expect(Object.hasOwn(store.getSnapshot().folded.capabilities, 'drama-xml')).toBe(false);

    // Toggle mechanics & a2ui capabilities live -> tools emerge immediately
    store.toggleCapability(BUILTIN_CAPABILITY_IDS.mechanics, true);
    expect(store.getSnapshot().folded.activeToolNames).toEqual(['resolve_mechanic']);
    store.toggleCapability(BUILTIN_CAPABILITY_IDS.a2ui, true);
    expect(store.getSnapshot().folded.activeToolNames).toEqual([
      'commit_turn_effects',
      'resolve_mechanic',
    ]);

    // Dynamic macro blocked by Tier 0 gate
    expect(
      store.upsertSectionPatch('persona:core', {
        mode: 'append',
        content: 'Current time is {{time}}',
      }),
    ).toBe(false);
    expect(store.getSnapshot().gateRejection?.kind).toBe('has-dynamic-macro');

    // Valid append patch succeeds
    expect(
      store.upsertSectionPatch('persona:core', {
        mode: 'append',
        content: 'Always offers warm cocoa on rainy nights.',
      }),
    ).toBe(true);
    expect(store.getSnapshot().folded.sections[0]?.content).toContain('warm cocoa');

    // Suppress and restore section
    store.suppressSection('persona:core');
    expect(store.getSnapshot().folded.sections).toHaveLength(0);
    expect(store.getSnapshot().removedSections.map((r) => r.key)).toEqual(['persona:core']);
    store.restoreSection('persona:core');
    expect(store.getSnapshot().folded.sections).toHaveLength(1);

    // Build schema-valid tweak layer
    const tweakDef = store.buildTweakLayerDef({
      id: parseLayerId('my-companion-tweak'),
      title: 'My Companion Tweak',
    });
    expect(tweakDef).toBeDefined();
    expect(tweakDef?.archetype).toBe('tweak');
    expect(promptLayerDefSchema.safeParse(tweakDef).success).toBe(true);

    // Synthesize legacy WorldDef lifts cleanly
    const lifted = synthesizeLayersFromLegacyAssets({
      worlds: [
        {
          id: parseWorldId('legacy-world'),
          version: '1.0.0',
          title: 'Legacy World',
          tier0Blocks: [{ id: 'intro', order: 1, content: 'Ancient stone arches.' }],
          loreEntries: [],
          ruleBlocks: [],
        },
      ],
    });
    expect(lifted).toHaveLength(1);
    expect(lifted[0]?.id).toBe('legacy-world');
  });
});
