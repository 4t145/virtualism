import { describe, expect, it } from 'vitest';
import type { JsonObject } from '../ids.ts';
import type { StateContractDef } from '../manifest.ts';
import {
  canonicalJsonStringify,
  composeStateDeltas,
  mergeWorldState,
  projectPublicStateCanonical,
  projectPublicStateView,
} from '../state-merge.ts';

const RPG_CONTRACT: StateContractDef = {
  fields: {
    stats: {
      kind: 'object',
      properties: {
        globalCap: { kind: 'integer', min: 1, max: 500 },
      },
    },
    actors: {
      kind: 'collection',
      itemFields: {
        hp: { kind: 'integer', min: 0, maxRef: 'maxHp' },
        maxHp: { kind: 'integer', min: 1, maxRef: 'stats.globalCap' },
        affection: { kind: 'integer', min: -100, max: 100 },
        hiddenMotive: { kind: 'string', visibility: 'secret' },
      },
    },
    inventory: {
      kind: 'collection',
      itemFields: {
        qty: { kind: 'integer', min: 0, max: 99 },
      },
    },
    secretPlot: {
      kind: 'object',
      visibility: 'secret',
      properties: {
        culprit: { kind: 'string' },
        suspicion: { kind: 'integer', min: 0, max: 10 },
      },
    },
  },
  initialState: {
    stats: { globalCap: 100 },
    actors: {
      elena: { hp: 20, maxHp: 20, affection: 10, hiddenMotive: 'spy' },
    },
    inventory: {},
    secretPlot: { culprit: 'butler', suspicion: 2 },
  },
};

describe('state-merge', () => {
  it('handles $delta on present, missing, and non-numeric bases', () => {
    const base: JsonObject = {
      gold: 10,
      title: 'Knight',
    };
    const outcome = mergeWorldState(base, {
      gold: { $delta: -3 },
      xp: { $delta: 25 },
      title: { $delta: 5 },
      notDelta: { $delta: 1, extra: 'plain-object' },
    });

    expect(outcome.nextState).toEqual({
      gold: 7,
      xp: 25,
      title: 'Knight',
      notDelta: { $delta: 1, extra: 'plain-object' },
    });
    expect(outcome.reconciledNotes).toEqual(['type_mismatch:title']);
    // Original state must not be mutated
    expect(base['gold']).toBe(10);
  });

  it('coerces non-integer floats with Math.trunc and records reconciledNotes', () => {
    const outcome = mergeWorldState(
      RPG_CONTRACT.initialState,
      {
        actors: {
          elena: {
            hp: { $delta: -2.9 },
            affection: -12.7,
          },
        },
      },
      RPG_CONTRACT,
    );

    const actors = outcome.nextState['actors'] as JsonObject;
    const elena = actors['elena'] as JsonObject;
    expect(elena['hp']).toBe(17);
    expect(elena['affection']).toBe(-12);
    expect(outcome.reconciledNotes).toContain('coerced_integer:actors.elena.hp');
    expect(outcome.reconciledNotes).toContain('coerced_integer:actors.elena.affection');
  });

  it('performs two-phase Merge-then-Clamp with sibling and root-dotted maxRef', () => {
    // Raising maxHp and hp in the same delta allows hp to reach the new maxHp
    const raised = mergeWorldState(
      RPG_CONTRACT.initialState,
      {
        actors: {
          elena: {
            maxHp: 30,
            hp: { $delta: 15 },
          },
        },
      },
      RPG_CONTRACT,
    );
    const elenaRaised = (raised.nextState['actors'] as JsonObject)['elena'] as JsonObject;
    expect(elenaRaised['maxHp']).toBe(30);
    expect(elenaRaised['hp']).toBe(30);

    // Lowering maxHp below current hp clamps hp down deterministically
    const lowered = mergeWorldState(
      raised.nextState,
      {
        actors: {
          elena: {
            maxHp: 12,
          },
        },
      },
      RPG_CONTRACT,
    );
    const elenaLowered = (lowered.nextState['actors'] as JsonObject)['elena'] as JsonObject;
    expect(elenaLowered['maxHp']).toBe(12);
    expect(elenaLowered['hp']).toBe(12);

    // Root-dotted maxRef clamps maxHp against stats.globalCap
    const capped = mergeWorldState(
      RPG_CONTRACT.initialState,
      {
        stats: { globalCap: 50 },
        actors: { elena: { maxHp: 999 } },
      },
      RPG_CONTRACT,
    );
    const elenaCapped = (capped.nextState['actors'] as JsonObject)['elena'] as JsonObject;
    expect(elenaCapped['maxHp']).toBe(50);
  });

  it('blocks writes to secret leaves and subtrees unless allowSecretWrites is true', () => {
    const blocked = mergeWorldState(
      RPG_CONTRACT.initialState,
      {
        actors: {
          elena: {
            hp: 15,
            hiddenMotive: 'innocent',
          },
        },
        secretPlot: {
          culprit: 'nobody',
          suspicion: { $delta: 5 },
        },
      },
      RPG_CONTRACT,
    );

    expect(blocked.reconciledNotes).toContain('secret_field_protected:actors.elena.hiddenMotive');
    expect(blocked.reconciledNotes).toContain('secret_field_protected:secretPlot');
    const elena = (blocked.nextState['actors'] as JsonObject)['elena'] as JsonObject;
    expect(elena['hp']).toBe(15);
    expect(elena['hiddenMotive']).toBe('spy');
    expect(blocked.nextState['secretPlot']).toEqual({ culprit: 'butler', suspicion: 2 });

    const allowed = mergeWorldState(
      RPG_CONTRACT.initialState,
      {
        actors: { elena: { hiddenMotive: 'double-agent' } },
        secretPlot: { suspicion: { $delta: 3 } },
      },
      RPG_CONTRACT,
      { allowSecretWrites: true },
    );
    expect(allowed.reconciledNotes).toEqual([]);
    expect(
      ((allowed.nextState['actors'] as JsonObject)['elena'] as JsonObject)['hiddenMotive'],
    ).toBe('double-agent');
    expect((allowed.nextState['secretPlot'] as JsonObject)['suspicion']).toBe(5);
  });

  it('replaces arrays wholesale, deletes null keys, and strips prototype-pollution keys', () => {
    const poisoned = JSON.parse(
      '{"__proto__":{"polluted":true},"constructor":{"bad":1},"tags":["b","c"],"obsolete":null}',
    ) as JsonObject;
    const outcome = mergeWorldState({ tags: ['a', 'x', 'y'], obsolete: 1, kept: true }, poisoned);

    expect(outcome.nextState).toEqual({ tags: ['b', 'c'], kept: true });
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    expect(outcome.reconciledNotes).toContain('forbidden_key:__proto__');
    expect(outcome.reconciledNotes).toContain('forbidden_key:constructor');
  });

  it('enforces max recursion depth 16', () => {
    let deepDelta: JsonObject = { leaf: 1 };
    for (let i = 0; i < 20; i += 1) {
      deepDelta = { [`n${i}`]: deepDelta };
    }
    const outcome = mergeWorldState({}, deepDelta);
    expect(outcome.reconciledNotes.some((n) => n.startsWith('max_depth_exceeded:'))).toBe(true);
  });

  it('satisfies all three composeStateDeltas algebraic laws and associativity', () => {
    const base: JsonObject = {
      resetThenAdd: 10,
      setThenAdd: 100,
      twoDeltas: 7,
      nested: { a: 1, b: 2 },
      tags: ['old'],
    };

    const deltaA: JsonObject = {
      resetThenAdd: null,
      setThenAdd: 20,
      twoDeltas: { $delta: 3 },
      nested: { a: { $delta: 4 }, b: null },
      tags: ['mid'],
    };

    const deltaB: JsonObject = {
      resetThenAdd: { $delta: 5 },
      setThenAdd: { $delta: -6 },
      twoDeltas: { $delta: 8 },
      nested: { a: { $delta: 2 }, c: 'new' },
      tags: ['final'],
    };

    const composed = composeStateDeltas(deltaA, deltaB);
    expect(composed['resetThenAdd']).toBe(5);
    expect(composed['setThenAdd']).toBe(14);
    expect(composed['twoDeltas']).toEqual({ $delta: 11 });

    const sequential = mergeWorldState(mergeWorldState(base, deltaA).nextState, deltaB).nextState;
    const singleShot = mergeWorldState(base, composed).nextState;
    expect(singleShot).toEqual(sequential);
    expect(singleShot).toEqual({
      resetThenAdd: 5,
      setThenAdd: 14,
      twoDeltas: 18,
      nested: { a: 7, c: 'new' },
      tags: ['final'],
    });
  });

  it('projects public canonical JSON with secret stripping, retained empty containers, and UTF-16 sorting', () => {
    const view = projectPublicStateView(RPG_CONTRACT.initialState, RPG_CONTRACT);
    expect(view).toEqual({
      actors: {
        elena: { affection: 10, hp: 20, maxHp: 20 },
      },
      inventory: {},
      stats: { globalCap: 100 },
    });

    const canonical = projectPublicStateCanonical(RPG_CONTRACT.initialState, RPG_CONTRACT);
    expect(canonical).toBe(
      '{"actors":{"elena":{"affection":10,"hp":20,"maxHp":20}},"inventory":{},"stats":{"globalCap":100}}',
    );

    // UTF-16 ordering check ('B' < 'a')
    expect(canonicalJsonStringify({ a: 1, B: 2 })).toBe('{"B":2,"a":1}');
  });
});
