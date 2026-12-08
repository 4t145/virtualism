import { Context } from '@deepseek-ai/cordis';
import type { ResolvedLayerTrigger } from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import {
  BUILTIN_BM25_SCORER_ID,
  type TriggerScorer,
  VirtualismTriggersService,
} from '../trigger-engine.ts';

async function withTriggersService<T>(
  fn: (triggers: VirtualismTriggersService, ctx: Context) => Promise<T>,
): Promise<T> {
  const ctx = new Context();
  await ctx.plugin(VirtualismTriggersService).await();
  try {
    return await fn(ctx.virtualismTriggers, ctx);
  } finally {
    await ctx.fiber.dispose();
  }
}

describe('VirtualismTriggersService (Pluggable Hybrid Trigger Engine)', () => {
  it('recalls Chinese and English memories naturally via builtin:bm25 without anchors while staying silent on unrelated small talk', async () => {
    await withTriggersService(async (triggers) => {
      const signal = new AbortController().signal;
      const defs: readonly ResolvedLayerTrigger[] = [
        {
          id: 'memory:rainy-bus-stop',
          order: 100,
          cue: '下雨、暴雨、停电、末班公交车、等车、站台、雨伞、第一次相遇或怕黑的时候',
          content:
            '前年秋夜暴雨停电，你们在 204 路末班公交站台下合撑透明长柄伞等车，分享了一只放着老爵士的耳机。',
          anchors: [],
          lifecycle: { stickyTurns: 2 },
          channel: 'lore',
        },
        {
          id: 'memory:hot-cocoa',
          order: 110,
          cue: '熬夜加班、失眠、睡不着、热可可、热牛奶、肉桂、疲惫想放松的时候',
          content: '林晚喜欢在热牛奶里拌黑可可粉和半根肉桂棒，陪你发五分钟呆。',
          anchors: [],
          lifecycle: { stickyTurns: 2 },
          channel: 'lore',
        },
        {
          id: 'memory:english-observatory',
          order: 120,
          cue: 'stargazing telescope dome comet midnight observatory rooftop',
          content:
            'We watched the green comet through the brass observatory telescope at midnight.',
          anchors: [],
          channel: 'lore',
        },
      ];

      expect(triggers.listScorerIds()).toEqual([BUILTIN_BM25_SCORER_ID]);

      // Unrelated Chinese small talk -> 0 hits!
      const smallTalkZh = await triggers.probe({
        triggers: defs,
        queryText: '你好呀，今天过得怎么样？晚上在做什么呢？',
        signal,
      });
      expect(smallTalkZh.items.filter((i) => i.selected)).toEqual([]);

      // Unrelated English small talk -> 0 hits!
      const smallTalkEn = await triggers.probe({
        triggers: defs,
        queryText: 'Hello there, how are you doing today?',
        signal,
      });
      expect(smallTalkEn.items.filter((i) => i.selected)).toEqual([]);

      // Chinese rainy late-night bus stop query -> recalls memory:rainy-bus-stop cleanly!
      const rainyProbe = await triggers.probe({
        triggers: defs,
        queryText: '外头又下雨了，忽然想起以前在雨里等末班公交车的时候。',
        signal,
      });
      expect(rainyProbe.activeScorerIds).toEqual([BUILTIN_BM25_SCORER_ID]);
      const rainySelected = rainyProbe.items.filter((i) => i.selected);
      expect(rainySelected.map((i) => i.id)).toEqual(['memory:rainy-bus-stop']);
      expect(rainySelected[0]?.matchedBy).toEqual([BUILTIN_BM25_SCORER_ID]);
      expect(rainySelected[0]?.pinned).toBe(false);
      expect(rainySelected[0]?.score).toBe(1);

      // English semantic overlap -> recalls memory:english-observatory!
      const enProbe = await triggers.probe({
        triggers: defs,
        queryText: 'Remember watching that comet through the telescope?',
        signal,
      });
      expect(enProbe.items.filter((i) => i.selected).map((i) => i.id)).toEqual([
        'memory:english-observatory',
      ]);
    });
  });

  it('enforces Stage 1 hard guard veto before scoring, activates pure predicate rules, and supports depth-3 anchor recursion', async () => {
    await withTriggersService(async (triggers) => {
      const signal = new AbortController().signal;
      const defs: readonly ResolvedLayerTrigger[] = [
        {
          id: 'guarded-vault',
          order: 10,
          guard: 'state.trust.elena >= 30',
          anchors: ['cellar'],
          cue: 'secret cellar vault code',
          content: 'The cellar opens with a four-dial brass lock.',
          channel: 'lore',
        },
        {
          id: 'rule-low-sanity',
          order: 20,
          guard: 'state.sanity <= 40',
          anchors: [],
          content: 'Describe distant fog whispers softly.',
          channel: 'rule',
        },
        {
          id: 'rec-0',
          order: 30,
          anchors: ['start-token'],
          content: 'Points directly to alpha-chain.',
          channel: 'lore',
        },
        {
          id: 'rec-1',
          order: 31,
          anchors: ['alpha-chain'],
          allowRecursion: true,
          content: 'Points directly to beta-chain.',
          channel: 'lore',
        },
        {
          id: 'rec-2',
          order: 32,
          anchors: ['beta-chain'],
          allowRecursion: true,
          content: 'Points directly to gamma-chain.',
          channel: 'lore',
        },
        {
          id: 'rec-3',
          order: 33,
          anchors: ['gamma-chain'],
          allowRecursion: true,
          content: 'Points directly to delta-chain.',
          channel: 'lore',
        },
        {
          id: 'rec-4-too-deep',
          order: 34,
          anchors: ['delta-chain'],
          allowRecursion: true,
          content: 'Depth 4 must NOT activate.',
          channel: 'lore',
        },
      ];

      // Even if a vector plugin tries to score guarded-vault high, guard veto MUST block it!
      const disposeVec = triggers.registerScorer({
        id: 'plugin:vector-test',
        score: ({ candidates }) =>
          candidates.map((c) => ({ triggerId: c.id, score: c.id === 'guarded-vault' ? 0.99 : 0 })),
      });

      try {
        const vetoed = await triggers.evaluate({
          turn: 1,
          triggers: defs,
          fullWorldState: { trust: { elena: 10 }, sanity: 35 },
          turnTexts: [{ turn: 1, text: 'Let us check the cellar and start-token now.' }],
          previousTimers: {},
          signal,
        });

        // guarded-vault vetoed by guard!
        const vaultProbe = vetoed.probeItems.find((i) => i.id === 'guarded-vault');
        expect(vaultProbe?.guardPassed).toBe(false);
        expect(vaultProbe?.selected).toBe(false);
        expect(vaultProbe?.score).toBe(0);

        // Pure predicate rule activated deterministically!
        expect(vetoed.tickPayload.activeRuleIds).toEqual(['rule-low-sanity']);
        const ruleProbe = vetoed.probeItems.find((i) => i.id === 'rule-low-sanity');
        expect(ruleProbe?.pinned).toBe(true);
        expect(ruleProbe?.matchedBy).toContain('guard');

        // Bounded depth-3 recursion: rec-0 -> rec-1 -> rec-2 -> rec-3 active, rec-4 excluded!
        expect(vetoed.tickPayload.activeLoreIds).toEqual(['rec-0', 'rec-1', 'rec-2', 'rec-3']);
        expect(vetoed.probeItems.find((i) => i.id === 'rec-4-too-deep')?.selected).toBe(false);

        // Now raise trust.elena >= 30 -> guarded-vault passes guard and pins via anchor!
        const passed = await triggers.probe({
          triggers: defs,
          queryText: 'Open the cellar vault.',
          fullWorldState: { trust: { elena: 35 }, sanity: 90 },
          signal,
        });
        const vaultPassed = passed.items.find((i) => i.id === 'guarded-vault');
        expect(vaultPassed?.guardPassed).toBe(true);
        expect(vaultPassed?.pinned).toBe(true);
        expect(vaultPassed?.selected).toBe(true);
        expect(vaultPassed?.matchedBy).toContain('anchor');
        expect(passed.items.find((i) => i.id === 'rule-low-sanity')?.selected).toBe(false);
      } finally {
        disposeVec();
      }
    });
  });

  it('fuses external async TriggerScorer via RRF, unwinds cleanly on disposal, and degrades gracefully on timeout', async () => {
    await withTriggersService(async (triggers) => {
      const signal = new AbortController().signal;
      const defs: readonly ResolvedLayerTrigger[] = [
        {
          id: 'mem:jazz-vinyl',
          order: 10,
          cue: 'vintage turntable vinyl record lounge',
          content: 'She keeps a scratchy Bill Evans vinyl next to the sofa.',
          anchors: [],
          channel: 'lore',
        },
        {
          id: 'mem:rainy-bus',
          order: 20,
          cue: 'rainstorm bus stop umbrella',
          content: 'Shared a clear umbrella waiting for the last bus.',
          anchors: [],
          channel: 'lore',
        },
      ];

      // 1. Register a custom vector scorer that understands a zero-lexical-overlap paraphrase
      const vectorScorer: TriggerScorer = {
        id: 'plugin:vector-cosine',
        async score(input) {
          if (input.queryText.includes('nostalgic saxophone melody')) {
            return [{ triggerId: 'mem:jazz-vinyl', score: 0.91 }];
          }
          return [];
        },
      };
      const disposeVector = triggers.registerScorer(vectorScorer);
      expect(triggers.listScorerIds()).toEqual([BUILTIN_BM25_SCORER_ID, 'plugin:vector-cosine']);

      const fused = await triggers.probe({
        triggers: defs,
        queryText: 'I miss that nostalgic saxophone melody tonight.',
        signal,
      });
      expect(fused.activeScorerIds).toEqual([BUILTIN_BM25_SCORER_ID, 'plugin:vector-cosine']);
      const jazzItem = fused.items.find((i) => i.id === 'mem:jazz-vinyl');
      expect(jazzItem?.selected).toBe(true);
      expect(jazzItem?.matchedBy).toEqual(['plugin:vector-cosine']);
      // 1 of 2 active scorers ranked #1 => normalized RRF = 0.5
      expect(jazzItem?.score).toBe(0.5);

      // Disposing the scorer unwinds cleanly!
      disposeVector();
      expect(triggers.listScorerIds()).toEqual([BUILTIN_BM25_SCORER_ID]);
      const afterDispose = await triggers.probe({
        triggers: defs,
        queryText: 'I miss that nostalgic saxophone melody tonight.',
        signal,
      });
      expect(afterDispose.activeScorerIds).toEqual([BUILTIN_BM25_SCORER_ID]);
      expect(afterDispose.items.find((i) => i.id === 'mem:jazz-vinyl')?.selected).toBe(false);

      // 2. Slow/hung external scorer times out gracefully while builtin:bm25 still succeeds!
      const disposeSlow = triggers.registerScorer({
        id: 'plugin:slow-embedder',
        score(_input, scorerSignal) {
          return new Promise((_resolve, reject) => {
            scorerSignal.addEventListener(
              'abort',
              () => {
                reject(scorerSignal.reason);
              },
              { once: true },
            );
          });
        },
      });

      try {
        const degraded = await triggers.probe({
          triggers: defs,
          queryText: 'Standing under an umbrella at the bus stop during a rainstorm.',
          scorerTimeoutMs: 35,
          signal,
        });
        expect(degraded.activeScorerIds).toEqual([BUILTIN_BM25_SCORER_ID]);
        expect(degraded.items.find((i) => i.id === 'mem:rainy-bus')?.selected).toBe(true);
      } finally {
        disposeSlow();
      }
    });
  });

  it('enforces Schmitt hysteresis, cooldown veto, inclusion group mutex, and maxTriggerTokens budget valve', async () => {
    await withTriggersService(async (triggers) => {
      const signal = new AbortController().signal;

      // Register a second scorer so we can dial RRF score cleanly between keepThreshold (0.4) and enterThreshold (0.7)
      let secondScorerHits: readonly string[] = ['hyst-mem'];
      const disposeSecond = triggers.registerScorer({
        id: 'plugin:semantic-aux',
        score: () => secondScorerHits.map((id) => ({ triggerId: id, score: 0.9 })),
      });

      try {
        const hystDefs: readonly ResolvedLayerTrigger[] = [
          {
            id: 'hyst-mem',
            order: 10,
            cue: 'lighthouse foghorn harbor',
            content: 'The foghorn echoes across the harbor every dusk.',
            anchors: [],
            channel: 'lore',
          },
        ];

        // Cold entry with only 1 of 2 scorers (RRF = 0.5 < enterThreshold 0.7) -> does NOT enter!
        const coldBlocked = await triggers.evaluate({
          turn: 1,
          triggers: hystDefs,
          fullWorldState: {},
          turnTexts: [{ turn: 1, text: 'unrelated calm phrase' }],
          previousTimers: {},
          enterThreshold: 0.7,
          keepThreshold: 0.4,
          signal,
        });
        expect(coldBlocked.tickPayload.activeLoreIds).toEqual([]);

        // Both scorers hit (RRF = 1.0 >= 0.7) -> enters!
        const entered = await triggers.evaluate({
          turn: 1,
          triggers: hystDefs,
          fullWorldState: {},
          turnTexts: [{ turn: 1, text: 'Hearing the lighthouse foghorn at the harbor.' }],
          previousTimers: {},
          enterThreshold: 0.7,
          keepThreshold: 0.4,
          signal,
        });
        expect(entered.tickPayload.activeLoreIds).toEqual(['hyst-mem']);

        // Next turn: only semantic-aux matches (RRF = 0.5 >= keepThreshold 0.4) -> STAYS active via Schmitt hysteresis!
        const stayedWarm = await triggers.evaluate({
          turn: 2,
          triggers: hystDefs,
          fullWorldState: {},
          turnTexts: [{ turn: 2, text: 'unrelated calm phrase' }],
          previousTimers: entered.tickPayload.stickyTimers,
          previousActiveIds: entered.tickPayload.activeLoreIds,
          enterThreshold: 0.7,
          keepThreshold: 0.4,
          signal,
        });
        expect(stayedWarm.tickPayload.activeLoreIds).toEqual(['hyst-mem']);

        // Turn 3: neither scorer matches (RRF = 0 < 0.4) -> drops cleanly!
        secondScorerHits = [];
        const dropped = await triggers.evaluate({
          turn: 3,
          triggers: hystDefs,
          fullWorldState: {},
          turnTexts: [{ turn: 3, text: 'unrelated calm phrase' }],
          previousTimers: stayedWarm.tickPayload.stickyTimers,
          previousActiveIds: stayedWarm.tickPayload.activeLoreIds,
          enterThreshold: 0.7,
          keepThreshold: 0.4,
          signal,
        });
        expect(dropped.tickPayload.activeLoreIds).toEqual([]);
      } finally {
        disposeSecond();
      }

      // Inclusion group mutex + budget valve + cooldown veto
      const budgetDefs: readonly ResolvedLayerTrigger[] = [
        {
          id: 'pinned-small',
          order: 20,
          anchors: ['clock'],
          content: 'Short pinned clock fact.',
          lifecycle: { cooldownTurns: 2 },
          channel: 'lore',
        },
        {
          id: 'group-low',
          order: 1,
          anchors: ['clock'],
          content: 'Low priority group member.',
          lifecycle: { inclusionGroup: { group: 'tone', priority: 1 } },
          channel: 'lore',
        },
        {
          id: 'group-high',
          order: 5,
          anchors: ['clock'],
          content: 'High priority group winner.',
          lifecycle: { inclusionGroup: { group: 'tone', priority: 10 } },
          channel: 'lore',
        },
        {
          id: 'assoc-huge',
          order: 30,
          cue: 'clock pendulum',
          content: 'A'.repeat(400),
          anchors: [],
          channel: 'lore',
        },
      ];

      const packed = await triggers.evaluate({
        turn: 1,
        triggers: budgetDefs,
        fullWorldState: {},
        turnTexts: [{ turn: 1, text: 'Check the clock pendulum now.' }],
        previousTimers: {},
        maxTriggerTokens: 25,
        signal,
      });

      // group-high beat group-low; pinned-small & group-high packed within 25 tokens; assoc-huge dropped by budget!
      expect(packed.tickPayload.activeLoreIds).toEqual(['group-high', 'pinned-small']);
      expect(packed.tickPayload.droppedByBudgetIds).toEqual(['assoc-huge']);
      expect(packed.tickPayload.budgetUsedTokens).toBeLessThanOrEqual(25);
      expect(packed.tickPayload.budgetLimitTokens).toBe(25);
      expect(packed.probeItems.find((i) => i.id === 'assoc-huge')?.droppedByBudget).toBe(true);

      // Turn 2: pinned-small has cooldownTurns = 2 (cooldownUntilTurn = 4 > 2) -> vetoed!
      const cooldownTurn = await triggers.evaluate({
        turn: 2,
        triggers: budgetDefs,
        fullWorldState: {},
        turnTexts: [{ turn: 2, text: 'Check the clock again.' }],
        previousTimers: packed.tickPayload.stickyTimers,
        previousActiveIds: packed.tickPayload.activeLoreIds,
        maxTriggerTokens: 200,
        signal,
      });
      expect(cooldownTurn.probeItems.find((i) => i.id === 'pinned-small')?.inCooldown).toBe(true);
      expect(cooldownTurn.tickPayload.activeLoreIds).not.toContain('pinned-small');
    });
  });
});
