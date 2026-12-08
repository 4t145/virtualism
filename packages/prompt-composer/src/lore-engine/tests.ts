import type { LoreEntryDef, RuleBlockDef, StateContractDef } from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import { AhoCorasickAutomaton, normalizeForLoreMatch } from '../lore-engine/aho-corasick.ts';
import { buildEphemeralContextXml, evaluateLoreAndRules } from '../lore-engine.ts';

describe('aho-corasick', () => {
  it('matches Latin phrases, full-width NFKC forms, and CJK substrings without whitespace', () => {
    const ac = AhoCorasickAutomaton.compile(['Rusty Key', '锈蚀钥匙', 'ＡＢＣ']);
    const hits = ac.matchNormalizedSet('我在抽屉里找到了锈蚀钥匙，上面刻着abc和RUSTY KEY字样。');
    expect(hits.has(normalizeForLoreMatch('Rusty Key'))).toBe(true);
    expect(hits.has(normalizeForLoreMatch('锈蚀钥匙'))).toBe(true);
    expect(hits.has(normalizeForLoreMatch('ＡＢＣ'))).toBe(true);
  });

  it('finds overlapping dictionary suffix patterns', () => {
    const ac = AhoCorasickAutomaton.compile(['he', 'she', 'hers', 'his']);
    const hits = ac.matchNormalizedSet('ushers');
    expect([...hits].sort()).toEqual(['he', 'hers', 'she']);
  });
});

describe('lore-engine', () => {
  it('enforces AND combinator for keywords + when, secondary all/none, and pure when triggers', () => {
    const entries: readonly LoreEntryDef[] = [
      {
        id: 'key-and-night',
        order: 1,
        content: 'The rusty key glows in moonlight.',
        trigger: {
          keywords: ['rusty key'],
          secondary: { mode: 'all', keywords: ['door', 'moon'] },
          when: 'state.timeOfDay == "night"',
        },
      },
      {
        id: 'tavern-no-fire',
        order: 2,
        content: 'The tavern is quiet.',
        trigger: {
          keywords: ['tavern'],
          secondary: { mode: 'none', keywords: ['fire'] },
        },
      },
      {
        id: 'secret-curse',
        order: 3,
        content: 'A hidden chill creeps down the spine.',
        trigger: {
          when: 'state.secretCurseLevel >= 3',
        },
      },
    ];

    // Night + all secondary keys present, plus tavern with fire (excluded by none) + secret state match
    const res1 = evaluateLoreAndRules({
      turn: 1,
      loreEntries: entries,
      ruleBlocks: [],
      fullWorldState: { timeOfDay: 'night', secretCurseLevel: 4 },
      turnTexts: [
        { turn: 0, text: 'You approach the moonlit tavern door.' },
        { turn: 1, text: 'I examine the rusty key while a fire crackles.' },
      ],
      previousTimers: {},
    });
    expect(res1.tickPayload.activeLoreIds).toEqual(['key-and-night', 'secret-curse']);

    // Day time fails the AND predicate even though keywords match
    const res2 = evaluateLoreAndRules({
      turn: 1,
      loreEntries: entries,
      ruleBlocks: [],
      fullWorldState: { timeOfDay: 'day', secretCurseLevel: 1 },
      turnTexts: [
        { turn: 0, text: 'You approach the moonlit tavern door.' },
        { turn: 1, text: 'I examine the rusty key.' },
      ],
      previousTimers: {},
    });
    expect(res2.tickPayload.activeLoreIds).toEqual(['tavern-no-fire']);
  });

  it('bounds recursive activation at depth 2 and respects allowRecursion', () => {
    const entries: readonly LoreEntryDef[] = [
      {
        id: 'd0',
        order: 1,
        content: 'Mentions alpha-sigil.',
        trigger: { keywords: ['start'] },
      },
      {
        id: 'd1',
        order: 2,
        content: 'Mentions beta-sigil.',
        trigger: { keywords: ['alpha-sigil'], allowRecursion: true },
      },
      {
        id: 'd2',
        order: 3,
        content: 'Mentions gamma-sigil.',
        trigger: { keywords: ['beta-sigil'], allowRecursion: true },
      },
      {
        id: 'd3-too-deep',
        order: 4,
        content: 'Depth 3 must not fire.',
        trigger: { keywords: ['gamma-sigil'], allowRecursion: true },
      },
      {
        id: 'd1-disallowed',
        order: 5,
        content: 'No recursion allowed.',
        trigger: { keywords: ['alpha-sigil'], allowRecursion: false },
      },
    ];

    const res = evaluateLoreAndRules({
      turn: 1,
      loreEntries: entries,
      ruleBlocks: [],
      fullWorldState: {},
      turnTexts: [{ turn: 1, text: 'Let us start.' }],
      previousTimers: {},
    });
    expect(res.tickPayload.activeLoreIds).toEqual(['d0', 'd1', 'd2']);
  });

  it('handles sticky duration, refresh on re-hit, cooldown after expiry, and inclusionGroup priority', () => {
    const entries: readonly LoreEntryDef[] = [
      {
        id: 'storm',
        order: 2,
        content: 'Lightning cracks.',
        trigger: { keywords: ['storm'], scanWindowTurns: 1 },
        lifecycle: { stickyTurns: 2, cooldownTurns: 2 },
      },
      {
        id: 'mood-low',
        order: 1,
        content: 'Calm mood.',
        trigger: { keywords: ['mood'] },
        lifecycle: { inclusionGroup: { group: 'mood', priority: 1 } },
      },
      {
        id: 'mood-high-b',
        order: 10,
        content: 'High mood B.',
        trigger: { keywords: ['mood'] },
        lifecycle: { inclusionGroup: { group: 'mood', priority: 5 } },
      },
      {
        id: 'mood-high-a',
        order: 5,
        content: 'High mood A wins tie on order.',
        trigger: { keywords: ['mood'] },
        lifecycle: { inclusionGroup: { group: 'mood', priority: 5 } },
      },
    ];

    // Turn 1: fresh hit on storm + inclusion group test
    const t1 = evaluateLoreAndRules({
      turn: 1,
      loreEntries: entries,
      ruleBlocks: [],
      fullWorldState: {},
      turnTexts: [{ turn: 1, text: 'A storm sets the mood.' }],
      previousTimers: {},
    });
    expect(t1.tickPayload.activeLoreIds).toEqual(['storm', 'mood-high-a']);
    expect(t1.tickPayload.stickyTimers['storm']).toEqual({
      remainingSticky: 2,
      cooldownUntilTurn: 0,
    });

    // Turn 2: no keyword -> sticky (1 of 2), remainingSticky -> 1
    const t2 = evaluateLoreAndRules({
      turn: 2,
      loreEntries: entries,
      ruleBlocks: [],
      fullWorldState: {},
      turnTexts: [{ turn: 2, text: 'Quiet turn.' }],
      previousTimers: t1.tickPayload.stickyTimers,
    });
    expect(t2.tickPayload.activeLoreIds).toEqual(['storm']);
    expect(t2.tickPayload.stickyTimers['storm']).toEqual({
      remainingSticky: 1,
      cooldownUntilTurn: 0,
    });

    // Turn 3: no keyword -> sticky (2 of 2), remainingSticky -> 0 -> enters 2-turn cooldown (turns 4, 5)
    const t3 = evaluateLoreAndRules({
      turn: 3,
      loreEntries: entries,
      ruleBlocks: [],
      fullWorldState: {},
      turnTexts: [{ turn: 3, text: 'Still quiet.' }],
      previousTimers: t2.tickPayload.stickyTimers,
    });
    expect(t3.tickPayload.activeLoreIds).toEqual(['storm']);
    expect(t3.tickPayload.stickyTimers['storm']).toEqual({
      remainingSticky: 0,
      cooldownUntilTurn: 6,
    });

    // Turn 4: in cooldown (4 < 6) even if keyword appears!
    const t4 = evaluateLoreAndRules({
      turn: 4,
      loreEntries: entries,
      ruleBlocks: [],
      fullWorldState: {},
      turnTexts: [{ turn: 4, text: 'Another storm!' }],
      previousTimers: t3.tickPayload.stickyTimers,
    });
    expect(t4.tickPayload.activeLoreIds).toEqual([]);

    // Turn 5: still in cooldown (5 < 6)
    const t5 = evaluateLoreAndRules({
      turn: 5,
      loreEntries: entries,
      ruleBlocks: [],
      fullWorldState: {},
      turnTexts: [{ turn: 5, text: 'Another storm!' }],
      previousTimers: t4.tickPayload.stickyTimers,
    });
    expect(t5.tickPayload.activeLoreIds).toEqual([]);

    // Turn 6: cooldown expired -> triggers again!
    const t6 = evaluateLoreAndRules({
      turn: 6,
      loreEntries: entries,
      ruleBlocks: [],
      fullWorldState: {},
      turnTexts: [{ turn: 6, text: 'Another storm!' }],
      previousTimers: t5.tickPayload.stickyTimers,
    });
    expect(t6.tickPayload.activeLoreIds).toEqual(['storm']);
    expect(t6.tickPayload.stickyTimers['storm']).toEqual({
      remainingSticky: 2,
      cooldownUntilTurn: 0,
    });
  });

  it('builds deterministic Tier 2 ephemeral XML stripping secret fields', () => {
    const contract: StateContractDef = {
      fields: {
        actors: {
          kind: 'collection',
          itemFields: {
            hp: { kind: 'integer' },
            secretGoal: { kind: 'string', visibility: 'secret' },
          },
        },
      },
      initialState: {},
    };
    const rules: readonly RuleBlockDef[] = [
      { id: 'low-hp', order: 1, when: 'state.actors.elena.hp < 10', content: 'Elena limps.' },
    ];
    const evalRes = evaluateLoreAndRules({
      turn: 3,
      loreEntries: [],
      ruleBlocks: rules,
      fullWorldState: { actors: { elena: { hp: 5, secretGoal: 'betrayal' } } },
      turnTexts: [{ turn: 3, text: 'Check Elena.' }],
      previousTimers: {},
    });

    const xml = buildEphemeralContextXml({
      turn: 3,
      activeLoreEntries: evalRes.activeLoreEntries,
      activeRules: evalRes.activeRules,
      pendingSummaries: ['Player equipped Brass Lantern.'],
      fullWorldState: { actors: { elena: { hp: 5, secretGoal: 'betrayal' } } },
      stateContract: contract,
    });

    expect(xml).toContain('<ephemeral_context turn="3">');
    expect(xml).toContain('<rule id="low-hp">Elena limps.</rule>');
    expect(xml).toContain('<action index="0">Player equipped Brass Lantern.</action>');
    expect(xml).toContain('<current_state>{"actors":{"elena":{"hp":5}}}</current_state>');
    expect(xml).not.toContain('betrayal');
    expect(xml).not.toContain('secretGoal');
  });
});
