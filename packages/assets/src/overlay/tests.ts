import {
  type CharacterDef,
  type OverlayPatchDef,
  parseCasAssetUri,
  parseCharacterId,
  parseOverlayId,
  parseWorldId,
  type WorldDef,
} from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import { registerAssetsSchema, VirtualismDatabase } from '../db.ts';
import { OverlayStore } from '../overlay.ts';

function makeDbWithOverlayStore(): {
  readonly db: VirtualismDatabase;
  readonly store: OverlayStore;
} {
  const db = new VirtualismDatabase({ dbPath: ':memory:' });
  registerAssetsSchema(db);
  return { db, store: new OverlayStore(db) };
}

describe('OverlayStore', () => {
  it('supports CRUD operations ordered by (priority ASC, id ASC) and resolves deterministically', () => {
    const { db, store } = makeDbWithOverlayStore();
    try {
      const worldId = parseWorldId('mist-harbor');
      const elenaId = parseCharacterId('elena');
      const ovLateId = parseOverlayId('z-later');
      const ovEarlyId = parseOverlayId('a-earlier');

      const baseWorld: WorldDef = {
        id: worldId,
        version: '1.0.0',
        title: 'Mist Harbor',
        tier0Blocks: [{ id: 'axiom-1', order: 1, content: 'Fog never lifts.' }],
        loreEntries: [],
        ruleBlocks: [],
      };

      const baseChar: CharacterDef = {
        id: elenaId,
        version: '1.0.0',
        name: 'Elena',
        persona: { coreIdentity: 'Lighthouse keeper' },
        presentation: {
          avatar: parseCasAssetUri(`cas://sha256/${'a'.repeat(64)}`),
        },
      };

      const lateOverlay: OverlayPatchDef = {
        id: ovLateId,
        version: '1.0.0',
        title: 'High priority override',
        priority: 20,
        patches: [
          {
            targetKind: 'world',
            targetId: worldId,
            title: 'Crimson Harbor',
          },
        ],
      };

      const earlyOverlay: OverlayPatchDef = {
        id: ovEarlyId,
        version: '1.0.0',
        title: 'Early override',
        priority: 10,
        patches: [
          {
            targetKind: 'world',
            targetId: worldId,
            title: 'Foggy Harbor',
            tier0Blocks: {
              upsert: [{ id: 'axiom-2', order: 2, content: 'Bells chime at midnight.' }],
            },
          },
          {
            targetKind: 'character',
            targetId: elenaId,
            name: 'Captain Elena',
          },
        ],
      };

      store.save(lateOverlay);
      store.save(earlyOverlay);

      const listed = store.list();
      expect(listed.map((o) => o.id)).toEqual([ovEarlyId, ovLateId]);
      expect(store.get(ovEarlyId)?.title).toBe('Early override');

      const resolved = store.resolveBundle(
        {
          worlds: { [worldId]: baseWorld },
          characters: { [elenaId]: baseChar },
          scenarios: {},
        },
        // Pass in reversed order; store must fold strictly by (priority ASC, id ASC)
        [ovLateId, ovEarlyId],
      );

      expect(resolved.worlds[worldId]?.title).toBe('Crimson Harbor');
      expect(resolved.worlds[worldId]?.tier0Blocks).toHaveLength(2);
      expect(resolved.characters[elenaId]?.name).toBe('Captain Elena');

      // Update existing overlay
      store.save({ ...lateOverlay, title: 'Updated Override', priority: 5 });
      expect(store.list().map((o) => o.id)).toEqual([ovLateId, ovEarlyId]);

      // Delete overlay
      expect(store.delete(ovLateId)).toBe(true);
      expect(store.delete(ovLateId)).toBe(false);
      expect(store.get(ovLateId)).toBeUndefined();

      expect(() =>
        store.resolveBundle({ worlds: {}, characters: {}, scenarios: {} }, [ovLateId]),
      ).toThrow(/does not exist/);
    } finally {
      db.close();
    }
  });
});
