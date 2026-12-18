import { DomainError, parseLayerId, SessionId } from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import {
  createTavernStoryUIService,
  DEFAULT_STORY_RENDERER_ID,
  type MechanicCardComponent,
  type StoryRenderData,
  type StoryRendererComponent,
} from '../story-ui.ts';

function makeStoryData(overrides?: Partial<StoryRenderData>): StoryRenderData {
  return {
    sessionId: SessionId('sess-story-1'),
    mode: 'dm',
    hasStateTracking: true,
    conversation: {
      turns: [],
      isStreaming: false,
      streamError: null,
      dramaXmlEnabled: true,
      generatedImages: {},
    },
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
      id: 'plugin:vn-stage-a',
      label: 'VN Stage A',
      component: pluginA,
    });
    expect(service.resolveRenderer(sampleData)).toEqual({
      id: 'plugin:vn-stage-a',
      isCustomOverride: true,
      label: 'VN Stage A',
      component: pluginA,
    });

    const disposeB = service.registerRenderer({
      id: 'plugin:vn-stage-b',
      label: () => 'VN Stage B (Dynamic)',
      component: pluginB,
    });
    expect(service.resolveRenderer(sampleData)).toEqual({
      id: 'plugin:vn-stage-b',
      isCustomOverride: true,
      label: 'VN Stage B (Dynamic)',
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
      'plugin:vn-stage-b',
      'plugin:vn-stage-a',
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

  it('routes conditional match(data) renderers over unified conversation + worldState data', () => {
    const defaultRenderer: StoryRendererComponent = () => 'default-ui';
    const tacticalRenderer: StoryRendererComponent = () => 'tactical-tabletop-stage';
    const rulesLayer = parseLayerId('tactical-rules-core');
    const chronicleLayer = parseLayerId('harbor-chronicle');

    const service = createTavernStoryUIService(defaultRenderer);
    const disposeTactical = service.registerRenderer({
      id: 'community:tactical-stage',
      label: 'Tactical Tabletop Stage',
      match: (data) => data.layerOrder?.includes(rulesLayer) ?? false,
      component: tacticalRenderer,
    });

    const tacticalSession = makeStoryData({ layerOrder: [rulesLayer] });
    const chronicleSession = makeStoryData({ layerOrder: [chronicleLayer] });

    expect(service.resolveRenderer(tacticalSession)).toEqual({
      id: 'community:tactical-stage',
      isCustomOverride: true,
      label: 'Tactical Tabletop Stage',
      component: tacticalRenderer,
    });
    expect(service.resolveRenderer(chronicleSession)).toEqual({
      id: DEFAULT_STORY_RENDERER_ID,
      isCustomOverride: false,
      component: defaultRenderer,
    });

    disposeTactical();
    expect(service.resolveRenderer(tacticalSession).component).toBe(defaultRenderer);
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

  it('supports reversible mechanic card registration, priority + LIFO resolution, snapshot revision bumps, and blank id rejection', () => {
    const service = createTavernStoryUIService(() => null);
    const cardA: MechanicCardComponent = () => 'card-a';
    const cardB: MechanicCardComponent = () => 'card-b';
    const cardHigh: MechanicCardComponent = () => 'card-high';
    const otherCard: MechanicCardComponent = () => 'card-other';

    expect(service.getSnapshot().mechanicCardIds).toEqual([]);
    expect(service.getSnapshot().revision).toBe(0);
    expect(service.resolveMechanicCard('fate_roll')).toBeUndefined();

    const disposeA = service.registerMechanicCard({
      mechanicId: 'fate_roll',
      component: cardA,
    });
    expect(service.getSnapshot().revision).toBe(1);
    expect(service.getSnapshot().mechanicCardIds).toEqual(['fate_roll']);
    expect(service.resolveMechanicCard('fate_roll')).toBe(cardA);

    // LIFO tie-breaker at equal priority
    const disposeB = service.registerMechanicCard({
      mechanicId: 'fate_roll',
      component: cardB,
    });
    expect(service.getSnapshot().revision).toBe(2);
    expect(service.resolveMechanicCard('fate_roll')).toBe(cardB);

    // Higher priority wins over newer lower-priority entry
    const disposeHigh = service.registerMechanicCard({
      mechanicId: 'fate_roll',
      priority: 10,
      component: cardHigh,
    });
    const disposeOther = service.registerMechanicCard({
      mechanicId: 'skill_test',
      component: otherCard,
    });
    expect(service.getSnapshot().revision).toBe(4);
    expect(service.getSnapshot().mechanicCardIds).toEqual(['fate_roll', 'skill_test']);
    expect(service.resolveMechanicCard('fate_roll')).toBe(cardHigh);
    expect(service.resolveMechanicCard('skill_test')).toBe(otherCard);

    // Reversible disposal cascades back to B -> A -> undefined and bumps revision
    disposeHigh();
    expect(service.getSnapshot().revision).toBe(5);
    expect(service.resolveMechanicCard('fate_roll')).toBe(cardB);

    disposeB();
    expect(service.resolveMechanicCard('fate_roll')).toBe(cardA);
    // Idempotent second disposal does not alter revision or remaining entries
    const revBeforeIdempotent = service.getSnapshot().revision;
    disposeB();
    expect(service.getSnapshot().revision).toBe(revBeforeIdempotent);
    expect(service.resolveMechanicCard('fate_roll')).toBe(cardA);

    disposeA();
    expect(service.resolveMechanicCard('fate_roll')).toBeUndefined();
    expect(service.getSnapshot().mechanicCardIds).toEqual(['skill_test']);

    disposeOther();
    expect(service.getSnapshot().mechanicCardIds).toEqual([]);

    expect(() =>
      service.registerMechanicCard({
        mechanicId: '   ',
        component: () => null,
      }),
    ).toThrow(DomainError);
  });
});
