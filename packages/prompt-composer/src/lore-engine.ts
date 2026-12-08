import {
  compareUtf16,
  evaluateWhen,
  type JsonObject,
  type LoreEntryDef,
  type LoreTickPayload,
  projectPublicStateCanonical,
  type RuleBlockDef,
  type ScenarioLockPayload,
  type StateContractDef,
  type StickyEntryTimer,
} from '@virtualism/shared';
import { AhoCorasickAutomaton, normalizeForLoreMatch } from './lore-engine/aho-corasick.ts';

export const DEFAULT_LORE_SCAN_WINDOW_TURNS = 2;
export const MAX_LORE_RECURSION_DEPTH = 2;

export interface TurnTextSlice {
  /** Turn 0 represents `selectedOpening` prose; turns `1..T` represent conversation turns. */
  readonly turn: number;
  readonly text: string;
}

export interface EvaluateLoreInput {
  readonly turn: number;
  readonly loreEntries: readonly LoreEntryDef[];
  readonly ruleBlocks: readonly RuleBlockDef[];
  readonly fullWorldState: Readonly<JsonObject>;
  readonly turnTexts: readonly TurnTextSlice[];
  readonly previousTimers: Readonly<Record<string, StickyEntryTimer>>;
}

export interface EvaluateLoreOutcome {
  readonly activeLoreEntries: readonly LoreEntryDef[];
  readonly activeRules: readonly RuleBlockDef[];
  readonly tickPayload: LoreTickPayload;
}

export interface EphemeralContextEntry {
  readonly id: string;
  readonly content: string;
}

export interface EphemeralContextInput {
  readonly turn: number;
  readonly activeLoreEntries: readonly EphemeralContextEntry[];
  readonly activeRules: readonly EphemeralContextEntry[];
  readonly pendingSummaries: readonly string[];
  readonly fullWorldState: Readonly<JsonObject>;
  readonly stateContract?: Readonly<StateContractDef>;
  /** Set `false` for zero-state Companion sessions to omit `<current_state>`. Defaults to `true`. */
  readonly includeCurrentState?: boolean;
}

function escapeXmlAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function compareOrderedBlock(
  a: Readonly<{ id: string; order: number }>,
  b: Readonly<{ id: string; order: number }>,
): number {
  if (a.order !== b.order) {
    return a.order - b.order;
  }
  return compareUtf16(a.id, b.id);
}

function collectAllNormalizedKeywords(entries: readonly LoreEntryDef[]): readonly string[] {
  const keywords: string[] = [];
  for (const entry of entries) {
    if (entry.trigger.keywords !== undefined) {
      for (const kw of entry.trigger.keywords) {
        const normalized = normalizeForLoreMatch(kw);
        if (normalized.length > 0) {
          keywords.push(normalized);
        }
      }
    }
    if (entry.trigger.secondary !== undefined) {
      for (const kw of entry.trigger.secondary.keywords) {
        const normalized = normalizeForLoreMatch(kw);
        if (normalized.length > 0) {
          keywords.push(normalized);
        }
      }
    }
  }
  return keywords;
}

function collectWindowText(
  turnTexts: readonly TurnTextSlice[],
  currentTurn: number,
  scanWindowTurns: number,
): string {
  const clampedWindow = Math.max(1, Math.floor(scanWindowTurns));
  const minTurn = currentTurn - (clampedWindow - 1);
  const slices: string[] = [];
  for (const slice of turnTexts) {
    if (slice.text.length === 0) {
      continue;
    }
    const includeOpeningOnTurn1 = currentTurn === 1 && slice.turn === 0;
    if (includeOpeningOnTurn1 || (slice.turn >= minTurn && slice.turn <= currentTurn)) {
      slices.push(slice.text);
    }
  }
  return slices.join('\n');
}

function matchesLexicalTrigger(
  entry: Readonly<LoreEntryDef>,
  matchedPatterns: ReadonlySet<string>,
): boolean {
  const primary = (entry.trigger.keywords ?? [])
    .map(normalizeForLoreMatch)
    .filter((k) => k.length > 0);
  if (primary.length === 0) {
    return false;
  }
  const hasPrimaryHit = primary.some((kw) => matchedPatterns.has(kw));
  if (!hasPrimaryHit) {
    return false;
  }

  const secondary = entry.trigger.secondary;
  if (secondary === undefined) {
    return true;
  }
  const secondaryKeys = secondary.keywords.map(normalizeForLoreMatch).filter((k) => k.length > 0);
  if (secondaryKeys.length === 0) {
    return true;
  }
  if (secondary.mode === 'all') {
    return secondaryKeys.every((kw) => matchedPatterns.has(kw));
  }
  return secondaryKeys.every((kw) => !matchedPatterns.has(kw));
}

function matchesWhenPredicate(
  whenExpr: string | undefined,
  fullWorldState: Readonly<JsonObject>,
  turn: number,
): boolean {
  if (whenExpr === undefined || whenExpr.trim().length === 0) {
    return false;
  }
  const result = evaluateWhen(whenExpr, { state: fullWorldState, turn });
  return result.ok && result.matched;
}

function matchesEntryTrigger(
  entry: Readonly<LoreEntryDef>,
  matchedPatterns: ReadonlySet<string>,
  fullWorldState: Readonly<JsonObject>,
  turn: number,
): boolean {
  const hasKeywords = (entry.trigger.keywords ?? []).some(
    (k) => normalizeForLoreMatch(k).length > 0,
  );
  const hasWhen = entry.trigger.when !== undefined && entry.trigger.when.trim().length > 0;

  if (!hasKeywords && !hasWhen) {
    return false;
  }
  if (hasKeywords && hasWhen) {
    return (
      matchesLexicalTrigger(entry, matchedPatterns) &&
      matchesWhenPredicate(entry.trigger.when, fullWorldState, turn)
    );
  }
  if (hasKeywords) {
    return matchesLexicalTrigger(entry, matchedPatterns);
  }
  return matchesWhenPredicate(entry.trigger.when, fullWorldState, turn);
}

function resolveInclusionGroups(candidates: readonly LoreEntryDef[]): readonly LoreEntryDef[] {
  const winners: LoreEntryDef[] = [];
  const grouped = new Map<string, LoreEntryDef[]>();

  for (const entry of candidates) {
    const groupInfo = entry.lifecycle?.inclusionGroup;
    if (groupInfo === undefined) {
      winners.push(entry);
      continue;
    }
    const bucket = grouped.get(groupInfo.group);
    if (bucket !== undefined) {
      bucket.push(entry);
    } else {
      grouped.set(groupInfo.group, [entry]);
    }
  }

  for (const bucket of grouped.values()) {
    bucket.sort((a, b) => {
      const prioA = a.lifecycle?.inclusionGroup?.priority ?? 0;
      const prioB = b.lifecycle?.inclusionGroup?.priority ?? 0;
      if (prioA !== prioB) {
        return prioB - prioA;
      }
      return compareOrderedBlock(a, b);
    });
    const winner = bucket[0];
    if (winner !== undefined) {
      winners.push(winner);
    }
  }

  return winners.sort(compareOrderedBlock);
}

/**
 * Evaluates Tier 2 lore entries (NFKC Aho-Corasick, `secondary`, `when`, bounded depth-2
 * recursion, sticky, cooldown, inclusion groups) and dynamic rule blocks against full
 * authoritative `worldState` (including `secret` fields).
 */
export function evaluateLoreAndRules(input: Readonly<EvaluateLoreInput>): EvaluateLoreOutcome {
  const { turn, loreEntries, ruleBlocks, fullWorldState, turnTexts, previousTimers } = input;

  const automaton = AhoCorasickAutomaton.compile(collectAllNormalizedKeywords(loreEntries));
  const matchedByWindow = new Map<number, ReadonlySet<string>>();

  function getWindowMatches(windowSize: number): ReadonlySet<string> {
    const normalizedWindow = Math.max(1, Math.floor(windowSize));
    const cached = matchedByWindow.get(normalizedWindow);
    if (cached !== undefined) {
      return cached;
    }
    const text = collectWindowText(turnTexts, turn, normalizedWindow);
    const hits = automaton.matchNormalizedSet(text);
    matchedByWindow.set(normalizedWindow, hits);
    return hits;
  }

  const entryById = new Map<string, LoreEntryDef>();
  for (const entry of loreEntries) {
    entryById.set(entry.id, entry);
  }

  const freshlyTriggeredIds = new Set<string>();
  const stickyCarryIds = new Set<string>();
  const activatedIds = new Set<string>();
  let currentWave: LoreEntryDef[] = [];

  // Depth 0: scan dialogue window + evaluate sticky timers and cooldown guards.
  for (const entry of loreEntries) {
    const prevTimer = Object.hasOwn(previousTimers, entry.id)
      ? previousTimers[entry.id]
      : undefined;
    const inCooldown = prevTimer !== undefined && turn < prevTimer.cooldownUntilTurn;

    if (!inCooldown) {
      const windowSize = entry.trigger.scanWindowTurns ?? DEFAULT_LORE_SCAN_WINDOW_TURNS;
      const windowMatches = getWindowMatches(windowSize);
      if (matchesEntryTrigger(entry, windowMatches, fullWorldState, turn)) {
        freshlyTriggeredIds.add(entry.id);
        activatedIds.add(entry.id);
        currentWave.push(entry);
        continue;
      }
    }

    if (prevTimer !== undefined && prevTimer.remainingSticky > 0) {
      stickyCarryIds.add(entry.id);
      activatedIds.add(entry.id);
    }
  }

  // Depth 1..MAX_LORE_RECURSION_DEPTH: scan newly activated entries' content against
  // unactivated candidates explicitly flagged `trigger.allowRecursion === true`.
  for (let depth = 1; depth <= MAX_LORE_RECURSION_DEPTH && currentWave.length > 0; depth += 1) {
    const recursionText = currentWave.map((entry) => entry.content).join('\n');
    const recursionMatches = automaton.matchNormalizedSet(recursionText);
    const nextWave: LoreEntryDef[] = [];

    for (const entry of loreEntries) {
      if (activatedIds.has(entry.id) || entry.trigger.allowRecursion !== true) {
        continue;
      }
      const prevTimer = Object.hasOwn(previousTimers, entry.id)
        ? previousTimers[entry.id]
        : undefined;
      if (prevTimer !== undefined && turn < prevTimer.cooldownUntilTurn) {
        continue;
      }
      // Recursive activation requires lexical keywords on the candidate (pure `when` entries already ran at depth 0).
      const hasKeywords = (entry.trigger.keywords ?? []).some(
        (k) => normalizeForLoreMatch(k).length > 0,
      );
      if (!hasKeywords) {
        continue;
      }
      if (matchesEntryTrigger(entry, recursionMatches, fullWorldState, turn)) {
        freshlyTriggeredIds.add(entry.id);
        activatedIds.add(entry.id);
        nextWave.push(entry);
      }
    }

    currentWave = nextWave;
  }

  const candidateEntries: LoreEntryDef[] = [];
  for (const id of activatedIds) {
    const entry = entryById.get(id);
    if (entry !== undefined) {
      candidateEntries.push(entry);
    }
  }

  const activeLoreEntries = resolveInclusionGroups(candidateEntries);
  const winningIds = new Set(activeLoreEntries.map((entry) => entry.id));

  // Advance sticky/cooldown timers deterministically in sorted key order.
  const sortedEntries = [...loreEntries].sort((a, b) => compareUtf16(a.id, b.id));
  const nextStickyTimers: Record<string, StickyEntryTimer> = {};

  for (const entry of sortedEntries) {
    const prevTimer = Object.hasOwn(previousTimers, entry.id)
      ? previousTimers[entry.id]
      : undefined;
    const stickyTurns = Math.max(0, Math.floor(entry.lifecycle?.stickyTurns ?? 0));
    const cooldownTurns = Math.max(0, Math.floor(entry.lifecycle?.cooldownTurns ?? 0));

    if (winningIds.has(entry.id)) {
      if (freshlyTriggeredIds.has(entry.id)) {
        if (stickyTurns > 0) {
          nextStickyTimers[entry.id] = { remainingSticky: stickyTurns, cooldownUntilTurn: 0 };
        } else if (cooldownTurns > 0) {
          // Active this turn with no sticky hold: cooldown spans turns (turn + 1 .. turn + cooldownTurns).
          nextStickyTimers[entry.id] = {
            remainingSticky: 0,
            cooldownUntilTurn: turn + 1 + cooldownTurns,
          };
        }
      } else if (stickyCarryIds.has(entry.id) && prevTimer !== undefined) {
        const remaining = prevTimer.remainingSticky - 1;
        if (remaining > 0) {
          nextStickyTimers[entry.id] = { remainingSticky: remaining, cooldownUntilTurn: 0 };
        } else if (cooldownTurns > 0) {
          // Sticky naturally reaches 0 on this turn; cooldown starts on the next turn (turn + 1).
          nextStickyTimers[entry.id] = {
            remainingSticky: 0,
            cooldownUntilTurn: turn + 1 + cooldownTurns,
          };
        }
      }
      continue;
    }

    // Preserve active cooldowns and decay suppressed sticky timers.
    if (prevTimer !== undefined) {
      if (turn < prevTimer.cooldownUntilTurn) {
        nextStickyTimers[entry.id] = {
          remainingSticky: 0,
          cooldownUntilTurn: prevTimer.cooldownUntilTurn,
        };
      } else if (prevTimer.remainingSticky > 0) {
        const remaining = prevTimer.remainingSticky - 1;
        if (remaining > 0) {
          nextStickyTimers[entry.id] = { remainingSticky: remaining, cooldownUntilTurn: 0 };
        } else if (cooldownTurns > 0) {
          nextStickyTimers[entry.id] = {
            remainingSticky: 0,
            cooldownUntilTurn: turn + 1 + cooldownTurns,
          };
        }
      }
    }
  }

  const activeRules = ruleBlocks
    .filter((rule) => matchesWhenPredicate(rule.when, fullWorldState, turn))
    .sort(compareOrderedBlock);

  const tickPayload: LoreTickPayload = {
    turn,
    activeLoreIds: activeLoreEntries.map((entry) => entry.id),
    activeRuleIds: activeRules.map((rule) => rule.id),
    stickyTimers: nextStickyTimers,
  };

  return {
    activeLoreEntries,
    activeRules,
    tickPayload,
  };
}

/**
 * Collects all scenario-level dynamic rule blocks (world `ruleBlocks` + all characters'
 * `dynamicTraits`) in deterministic `(order ASC, id ASC)` order.
 */
export function collectScenarioRuleBlocks(
  lock: Readonly<ScenarioLockPayload>,
): readonly RuleBlockDef[] {
  const combined: RuleBlockDef[] = [];
  if (lock.worldSnapshot !== undefined) {
    combined.push(...lock.worldSnapshot.ruleBlocks);
  }
  const charEntries = Object.entries(lock.characterSnapshots).sort(([a], [b]) =>
    compareUtf16(a, b),
  );
  for (const [, character] of charEntries) {
    if (character.dynamicTraits !== undefined) {
      combined.push(...character.dynamicTraits);
    }
  }
  return combined.sort(compareOrderedBlock);
}

/**
 * Builds the deterministic Tier 2 `<ephemeral_context turn="T">` XML tail frame.
 * Strips all `visibility: 'secret'` fields via `projectPublicStateCanonical`.
 */
export function buildEphemeralContextXml(input: Readonly<EphemeralContextInput>): string {
  const sections: string[] = [];

  if (input.activeLoreEntries.length > 0) {
    const entries = input.activeLoreEntries.map(
      (entry) => `    <entry id="${escapeXmlAttr(entry.id)}">${entry.content}</entry>`,
    );
    sections.push(`  <triggered_lore>\n${entries.join('\n')}\n  </triggered_lore>`);
  }

  if (input.activeRules.length > 0) {
    const rules = input.activeRules.map(
      (rule) => `    <rule id="${escapeXmlAttr(rule.id)}">${rule.content}</rule>`,
    );
    sections.push(`  <active_rules>\n${rules.join('\n')}\n  </active_rules>`);
  }

  if (input.pendingSummaries.length > 0) {
    const actions = input.pendingSummaries.map(
      (summary, index) => `    <action index="${index}">${summary}</action>`,
    );
    sections.push(`  <pending_ui_actions>\n${actions.join('\n')}\n  </pending_ui_actions>`);
  }

  if (input.includeCurrentState !== false) {
    const canonicalPublicState = projectPublicStateCanonical(
      input.fullWorldState,
      input.stateContract,
    );
    sections.push(`  <current_state>${canonicalPublicState}</current_state>`);
  }

  if (sections.length === 0) {
    return '';
  }

  return `<ephemeral_context turn="${input.turn}">\n${sections.join('\n')}\n</ephemeral_context>`;
}
