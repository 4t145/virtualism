import type { StateContractDef } from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import { createWorldStateDiffStore } from './model/state-diff-store.ts';

describe('entities/world-state state-diff-store', () => {
  const contract: StateContractDef = {
    fields: {
      actors: {
        kind: 'object',
        properties: {
          elena: {
            kind: 'object',
            properties: {
              hp: { kind: 'integer', min: 0, maxRef: 'maxHp' },
              maxHp: { kind: 'integer', min: 1 },
              hiddenAgenda: { kind: 'string', visibility: 'secret' },
            },
          },
        },
      },
      inventory: {
        kind: 'collection',
        itemFields: {
          qty: { kind: 'integer', min: 0 },
        },
      },
    },
    initialState: {
      actors: { elena: { hp: 20, maxHp: 20, hiddenAgenda: 'double-agent' } },
      inventory: { lantern: { qty: 1 } },
    },
  };

  it('strips secret fields, computes numeric deltas & collection changes, and keeps Object.is stability on secret-only mutations', () => {
    const store = createWorldStateDiffStore();
    store.initialize(contract.initialState, contract);

    const initialSnap = store.getSnapshot();
    expect(initialSnap.publicState).toEqual({
      actors: { elena: { hp: 20, maxHp: 20 } },
      inventory: { lantern: { qty: 1 } },
    });

    // Secret-only change must NOT publish a new snapshot reference.
    store.applyTurnEffects({
      turn: 1,
      step: 1,
      worldState: {
        actors: { elena: { hp: 20, maxHp: 20, hiddenAgenda: 'revealed-later' } },
        inventory: { lantern: { qty: 1 } },
      },
      a2uiSurfaces: {},
      pendingSummaries: [],
    });
    expect(Object.is(store.getSnapshot(), initialSnap)).toBe(true);

    // Public numeric delta + collection addition + removal produce structured change highlights.
    store.applyTurnEffects({
      turn: 2,
      step: 1,
      worldState: {
        actors: { elena: { hp: 14, maxHp: 20, hiddenAgenda: 'revealed-later' } },
        inventory: { rusty_key: { qty: 1 } },
      },
      a2uiSurfaces: {},
      pendingSummaries: [],
    });

    const nextSnap = store.getSnapshot();
    expect(nextSnap.recentChanges['actors.elena.hp']).toEqual({
      path: 'actors.elena.hp',
      kind: 'changed',
      previousValue: 20,
      nextValue: 14,
      numericDelta: -6,
      changedAtTurn: 2,
    });
    expect(nextSnap.recentChanges['inventory.rusty_key.qty']?.kind).toBe('added');
    expect(nextSnap.recentChanges['inventory.lantern']?.kind).toBe('removed');

    store.clearHighlights();
    expect(store.getSnapshot().recentChanges).toEqual({});
  });
});
