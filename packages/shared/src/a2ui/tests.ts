import { describe, expect, it } from 'vitest';
import {
  type A2UIComponentNode,
  type A2UIProtocolMessage,
  a2uiProtocolMessageSchema,
  a2uiUserActionSchema,
  applyA2UIMessages,
  MAX_A2UI_COMPONENTS_PER_SURFACE,
  MAX_A2UI_TREE_DEPTH,
  MAX_ACTIVE_A2UI_SURFACES,
  readSafeJsonPointer,
  resolveA2UIBinding,
} from '../a2ui.ts';

describe('a2ui protocol kernel', () => {
  it('folds createSurface, updateComponents, updateDataModel, and deleteSurface purely', () => {
    const step1 = applyA2UIMessages({}, [
      { type: 'createSurface', surfaceId: 'clue-board', slot: 'inline', anchorTurn: 2 },
      {
        type: 'updateComponents',
        surfaceId: 'clue-board',
        rootId: 'root',
        components: [
          { id: 'root', component: 'Column', children: ['title'] },
          { id: 'title', component: 'Text', props: { text: { $bind: '/heading' } } },
        ],
      },
      {
        type: 'updateDataModel',
        surfaceId: 'clue-board',
        mergeData: { heading: 'Midnight Clues', count: { $delta: 1 } },
      },
    ]);

    expect(step1.reconciledNotes).toEqual([]);
    const board = step1.surfaces['clue-board'];
    expect(board).toBeDefined();
    expect(board?.slot).toBe('inline');
    expect(board?.anchorTurn).toBe(2);
    expect(board?.rootId).toBe('root');
    expect(board?.dataModel).toEqual({ heading: 'Midnight Clues', count: 1 });

    const step2 = applyA2UIMessages(step1.surfaces, [
      { type: 'deleteSurface', surfaceId: 'clue-board' },
    ]);
    expect(step2.surfaces).toEqual({});
    // step1 snapshot remains intact
    expect(step1.surfaces['clue-board']).toBeDefined();
  });

  it('rejects cycles and preserves the previous valid surface snapshot', () => {
    const initial = applyA2UIMessages({}, [
      { type: 'createSurface', surfaceId: 's1', slot: 'hud' },
      {
        type: 'updateComponents',
        surfaceId: 's1',
        rootId: 'r',
        components: [{ id: 'r', component: 'Text', props: { text: 'ok' } }],
      },
    ]);

    const cyclic = applyA2UIMessages(initial.surfaces, [
      {
        type: 'updateComponents',
        surfaceId: 's1',
        rootId: 'a',
        components: [
          { id: 'a', component: 'Column', children: ['b'] },
          { id: 'b', component: 'Column', children: ['a'] },
        ],
      },
    ]);

    expect(cyclic.reconciledNotes).toContain('a2ui_cycle_detected:s1');
    expect(cyclic.surfaces['s1']).toEqual(initial.surfaces['s1']);
  });

  it('enforces max active surfaces, max components, and max tree depth limits', () => {
    const createMany: A2UIProtocolMessage[] = [];
    for (let i = 0; i <= MAX_ACTIVE_A2UI_SURFACES; i += 1) {
      createMany.push({ type: 'createSurface', surfaceId: `surf-${i}`, slot: 'hud' });
    }
    const maxSurfacesRes = applyA2UIMessages({}, createMany);
    expect(Object.keys(maxSurfacesRes.surfaces)).toHaveLength(MAX_ACTIVE_A2UI_SURFACES);
    expect(maxSurfacesRes.reconciledNotes).toContain(
      `a2ui_max_surfaces_exceeded:surf-${MAX_ACTIVE_A2UI_SURFACES}`,
    );

    const tooManyComponents: A2UIComponentNode[] = [];
    for (let i = 0; i <= MAX_A2UI_COMPONENTS_PER_SURFACE; i += 1) {
      tooManyComponents.push({ id: `n-${i}`, component: 'Text' });
    }
    const maxCompRes = applyA2UIMessages(
      { s: { surfaceId: 's', slot: 'hud', components: {}, dataModel: {} } },
      [{ type: 'updateComponents', surfaceId: 's', rootId: 'n-0', components: tooManyComponents }],
    );
    expect(maxCompRes.reconciledNotes).toContain('a2ui_max_components_exceeded:s');

    const deepChain: A2UIComponentNode[] = [];
    for (let i = 0; i <= MAX_A2UI_TREE_DEPTH; i += 1) {
      deepChain.push({
        id: `d-${i}`,
        component: 'Column',
        ...(i < MAX_A2UI_TREE_DEPTH ? { children: [`d-${i + 1}`] } : {}),
      });
    }
    const maxDepthRes = applyA2UIMessages(
      { s: { surfaceId: 's', slot: 'hud', components: {}, dataModel: {} } },
      [{ type: 'updateComponents', surfaceId: 's', rootId: 'd-0', components: deepChain }],
    );
    expect(maxDepthRes.reconciledNotes).toContain('a2ui_max_depth_exceeded:s');
  });

  it('safely reads RFC 6901 JSON pointers and blocks prototype pollution and malformed escapes', () => {
    const doc = {
      nested: { 'a/b': { 'c~d': 42 } },
      items: ['zero', 'one'],
    };

    expect(readSafeJsonPointer(doc, '')).toEqual(doc);
    expect(readSafeJsonPointer(doc, '/nested/a~1b/c~0d')).toBe(42);
    expect(readSafeJsonPointer(doc, '/items/1')).toBe('one');
    expect(readSafeJsonPointer(doc, '/items/01')).toBeUndefined();
    expect(readSafeJsonPointer(doc, 'missing-leading-slash')).toBeUndefined();
    expect(readSafeJsonPointer(doc, '/nested/bad~2escape')).toBeUndefined();
    expect(readSafeJsonPointer(doc, '/nested/dangling~')).toBeUndefined();
    expect(readSafeJsonPointer(doc, '/__proto__')).toBeUndefined();
    expect(readSafeJsonPointer(doc, '/nested/constructor')).toBeUndefined();
    expect(readSafeJsonPointer(doc, '/prototype')).toBeUndefined();

    expect(resolveA2UIBinding({ $bind: '/nested/a~1b/c~0d' }, doc, { hp: 10 })).toBe(42);
    expect(resolveA2UIBinding({ $state: '/hp' }, doc, { hp: 10 })).toBe(10);
    expect(resolveA2UIBinding('literal', doc, { hp: 10 })).toBe('literal');
  });

  it('validates A2UI messages and dual-mode user actions with Zod schemas', () => {
    const parsedMsg = a2uiProtocolMessageSchema.parse({
      type: 'createSurface',
      surfaceId: 'modal-1',
      slot: 'modal',
    });
    expect(parsedMsg).toEqual({ type: 'createSurface', surfaceId: 'modal-1', slot: 'modal' });

    const localAction = a2uiUserActionSchema.parse({
      mode: 'local',
      surfaceId: 'hud-1',
      actionId: 'equip-lantern',
      stateMerge: { equipped: 'lantern' },
      summaryForNextTurn: 'Player equipped Brass Lantern.',
    });
    expect(localAction.mode).toBe('local');

    const turnAction = a2uiUserActionSchema.parse({
      mode: 'turn',
      surfaceId: 'inline-1',
      actionId: 'unlock-door',
      playerPrompt: 'I turn the key.',
      payload: { code: 1234 },
    });
    expect(turnAction.mode).toBe('turn');
  });
});
