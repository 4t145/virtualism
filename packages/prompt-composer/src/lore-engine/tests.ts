import type { StateContractDef } from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import { AhoCorasickAutomaton, normalizeForLoreMatch } from '../lore-engine/aho-corasick.ts';
import { buildEphemeralContextXml } from '../lore-engine.ts';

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

describe('ephemeral-context XML builder', () => {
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

    const xml = buildEphemeralContextXml({
      turn: 3,
      activeLoreEntries: [{ id: 'lore-key', content: 'The rusty key glows in moonlight.' }],
      activeRules: [{ id: 'low-hp', content: 'Elena limps.' }],
      pendingSummaries: ['Player equipped Brass Lantern.'],
      fullWorldState: { actors: { elena: { hp: 5, secretGoal: 'betrayal' } } },
      stateContract: contract,
    });

    expect(xml).toContain('<ephemeral_context turn="3">');
    expect(xml).toContain('<entry id="lore-key">The rusty key glows in moonlight.</entry>');
    expect(xml).toContain('<rule id="low-hp">Elena limps.</rule>');
    expect(xml).toContain('<action index="0">Player equipped Brass Lantern.</action>');
    expect(xml).toContain('<current_state>{"actors":{"elena":{"hp":5}}}</current_state>');
    expect(xml).not.toContain('<state_sync_directive>');
    expect(xml).not.toContain('betrayal');
    expect(xml).not.toContain('secretGoal');
  });

  it('appends <state_sync_directive> immediately after <current_state> only when includeStateSyncDirective is true', () => {
    const withDirective = buildEphemeralContextXml({
      turn: 2,
      activeLoreEntries: [],
      activeRules: [],
      pendingSummaries: [],
      fullWorldState: { dossiers: {}, phase: 'onboarding' },
      includeCurrentState: true,
      includeStateSyncDirective: true,
    });

    const stateIdx = withDirective.indexOf(
      '  <current_state>{"dossiers":{},"phase":"onboarding"}</current_state>',
    );
    const directiveIdx = withDirective.indexOf(
      '  <state_sync_directive>Live UI reads &lt;current_state&gt; directly (prose alone never updates UI). If any public state field or collection entry debuts or changes this turn, call commit_turn_effects FIRST before writing narrative prose, then write your reply after the tool returns.</state_sync_directive>',
    );
    expect(stateIdx).toBeGreaterThan(0);
    expect(directiveIdx).toBeGreaterThan(stateIdx);

    const suppressedWhenStateless = buildEphemeralContextXml({
      turn: 2,
      activeLoreEntries: [],
      activeRules: [],
      pendingSummaries: [],
      fullWorldState: {},
      includeCurrentState: false,
      includeStateSyncDirective: true,
    });
    expect(suppressedWhenStateless).toBe('');
  });

  it('omits <current_state> and returns empty string for zero-state turns with no active triggers', () => {
    const xml = buildEphemeralContextXml({
      turn: 1,
      activeLoreEntries: [],
      activeRules: [],
      pendingSummaries: [],
      fullWorldState: {},
      includeCurrentState: false,
    });
    expect(xml).toBe('');
  });
});
