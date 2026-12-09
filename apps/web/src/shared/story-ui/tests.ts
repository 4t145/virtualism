import { DomainError, parseLayerId, SessionId } from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import {
  createTavernStoryUIService,
  DEFAULT_STORY_RENDERER_ID,
  type StoryRenderData,
  type StoryRendererComponent,
} from '../story-ui.ts';

function makeStoryData(overrides?: Partial<StoryRenderData>): StoryRenderData {
  return {
    sessionId: SessionId('sess-story-1'),
    mode: 'dm',
    hasStateTracking: true,
    characters: {},
    worldState: {
      publicState: { hp: 18 },
      recentChanges: {},
      latestTurn: 1,
      pendingSummaries: [],
      revision: 1,
    },
    hudSurfaces: [],
    a2uiSurfaces: {},
    ...overrides,
  };
}

describe('shared/story-ui (TavernStoryUIService)', () => {
  it('resolves built-in default renderer initially and supports LIFO + priority plugin overrides with reversible disposal', () => {
    const defaultRenderer: StoryRendererComponent = () => 'default-ui';
    const pluginA: StoryRendererComponent = () => 'plugin-a-ui';
    const pluginB: StoryRendererComponent = () => 'plugin-b-ui';
    const highPriorityPlugin: StoryRendererComponent = () => 'high-priority-ui';

    const service = createTavernStoryUIService(defaultRenderer);
    const sampleData = makeStoryData();

    expect(service.resolveRenderer(sampleData)).toEqual({
      id: DEFAULT_STORY_RENDERER_ID,
      isCustomOverride: false,
      component: defaultRenderer,
    });

    // Equal-priority registrations resolve LIFO (newest plugin overrides earlier one)
    const disposeA = service.registerRenderer({
      id: 'plugin:sheet-a',
      label: 'Sheet A',
      component: pluginA,
    });
    expect(service.resolveRenderer(sampleData)).toEqual({
      id: 'plugin:sheet-a',
      isCustomOverride: true,
      label: 'Sheet A',
      component: pluginA,
    });

    const disposeB = service.registerRenderer({
      id: 'plugin:sheet-b',
      label: () => 'Sheet B (Dynamic)',
      component: pluginB,
    });
    expect(service.resolveRenderer(sampleData)).toEqual({
      id: 'plugin:sheet-b',
      isCustomOverride: true,
      label: 'Sheet B (Dynamic)',
      component: pluginB,
    });

    // Higher explicit priority outranks newer lower-priority registrations
    const disposeHigh = service.registerRenderer({
      id: 'plugin:priority-top',
      priority: 50,
      component: highPriorityPlugin,
    });
    expect(service.listRendererIds()).toEqual([
      'plugin:priority-top',
      'plugin:sheet-b',
      'plugin:sheet-a',
    ]);
    expect(service.resolveRenderer(sampleData).component).toBe(highPriorityPlugin);

    // Reversible disposal cascades cleanly back down to B -> A -> default
    disposeHigh();
    expect(service.resolveRenderer(sampleData).component).toBe(pluginB);

    disposeB();
    expect(service.resolveRenderer(sampleData).component).toBe(pluginA);

    // Idempotent second call on disposeB does not disturb remaining stack
    disposeB();
    expect(service.resolveRenderer(sampleData).component).toBe(pluginA);

    disposeA();
    expect(service.listRendererIds()).toEqual([]);
    expect(service.resolveRenderer(sampleData)).toEqual({
      id: DEFAULT_STORY_RENDERER_ID,
      isCustomOverride: false,
      component: defaultRenderer,
    });
  });

  it('routes conditional match(data) renderers only for matching stories while falling back for others', () => {
    const defaultRenderer: StoryRendererComponent = () => 'default-ui';
    const dndRenderer: StoryRendererComponent = () => 'dnd5e-character-sheet';
    const dndLayer = parseLayerId('dnd-5e-srd-rules');
    const mistportLayer = parseLayerId('mistport-dm-chronicle');

    const service = createTavernStoryUIService(defaultRenderer);
    const disposeDnd = service.registerRenderer({
      id: 'community:dnd5e-sheet',
      label: 'D&D 5e Sheet',
      match: (data) => data.layerOrder?.includes(dndLayer) ?? false,
      component: dndRenderer,
    });

    const dndSession = makeStoryData({ layerOrder: [dndLayer] });
    const mistportSession = makeStoryData({ layerOrder: [mistportLayer] });

    expect(service.resolveRenderer(dndSession)).toEqual({
      id: 'community:dnd5e-sheet',
      isCustomOverride: true,
      label: 'D&D 5e Sheet',
      component: dndRenderer,
    });
    expect(service.resolveRenderer(mistportSession)).toEqual({
      id: DEFAULT_STORY_RENDERER_ID,
      isCustomOverride: false,
      component: defaultRenderer,
    });

    disposeDnd();
    expect(service.resolveRenderer(dndSession).component).toBe(defaultRenderer);
  });

  it('rejects blank or reserved builtin:default renderer ids with structured DomainError', () => {
    const service = createTavernStoryUIService(() => null);

    expect(() =>
      service.registerRenderer({
        id: '   ',
        component: () => null,
      }),
    ).toThrow(DomainError);

    expect(() =>
      service.registerRenderer({
        id: DEFAULT_STORY_RENDERER_ID,
        component: () => null,
      }),
    ).toThrow(DomainError);
  });
});
