import {
  overlayPatchDefSchema,
  parseOverlayId,
  parseWorldId,
  type WorldDef,
} from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import { createPromptLanesBoardStore, validateTier0Eligibility } from './model/board-store.ts';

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
