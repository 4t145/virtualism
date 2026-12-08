import { type Context, Service } from '@deepseek-ai/cordis';
import {
  compareUtf16,
  DomainError,
  evaluateWhen,
  type JsonObject,
  type LoreTickPayload,
  type ResolvedLayerTrigger,
  type StickyEntryTimer,
  type TriggerHitTelemetry,
  type TriggerProbeItemResult,
} from '@virtualism/shared';
import { AhoCorasickAutomaton, normalizeForLoreMatch } from './lore-engine/aho-corasick.ts';
import { DEFAULT_LORE_SCAN_WINDOW_TURNS, type TurnTextSlice } from './lore-engine.ts';

export const BUILTIN_BM25_SCORER_ID = 'builtin:bm25' as const;
export const DEFAULT_TRIGGER_SCORER_TIMEOUT_MS = 800;
export const DEFAULT_MAX_TRIGGER_TOKENS = 1600;
export const DEFAULT_RRF_K = 60;
export const DEFAULT_TRIGGER_ENTER_THRESHOLD = 0.3;
export const DEFAULT_TRIGGER_KEEP_THRESHOLD = 0.15;
export const MAX_TRIGGER_RECURSION_DEPTH = 3;

const BM25_K1 = 1.2;
const BM25_B = 0.75;
const CONTENT_PREVIEW_MAX_CHARS = 160;

export interface TriggerScorerCandidate {
  readonly id: string;
  readonly cueText: string;
  readonly content: string;
}

export interface TriggerScorerHit {
  readonly triggerId: string;
  readonly score: number;
}

export interface TriggerScorerInput {
  readonly queryText: string;
  readonly turnTexts: readonly TurnTextSlice[];
  readonly candidates: readonly TriggerScorerCandidate[];
}

export interface TriggerScorer {
  readonly id: string;
  score(
    input: Readonly<TriggerScorerInput>,
    signal: AbortSignal,
  ): Promise<readonly TriggerScorerHit[]> | readonly TriggerScorerHit[];
}

export interface EvaluateTriggersInput {
  readonly turn: number;
  readonly triggers: readonly ResolvedLayerTrigger[];
  readonly fullWorldState: Readonly<JsonObject>;
  readonly turnTexts: readonly TurnTextSlice[];
  readonly previousTimers: Readonly<Record<string, StickyEntryTimer>>;
  readonly previousActiveIds?: readonly string[];
  /** Optional explicit query text override (used by `probe()`). */
  readonly queryTextOverride?: string;
  readonly maxTriggerTokens?: number;
  readonly enterThreshold?: number;
  readonly keepThreshold?: number;
  readonly scorerTimeoutMs?: number;
  readonly signal: AbortSignal;
}

export interface EvaluateTriggersOutcome {
  readonly activeLoreTriggers: readonly ResolvedLayerTrigger[];
  readonly activeRuleTriggers: readonly ResolvedLayerTrigger[];
  readonly tickPayload: LoreTickPayload;
  readonly activeScorerIds: readonly string[];
  readonly probeItems: readonly TriggerProbeItemResult[];
}

export interface ProbeTriggersInput {
  readonly triggers: readonly ResolvedLayerTrigger[];
  readonly queryText: string;
  readonly fullWorldState?: Readonly<JsonObject>;
  readonly turn?: number;
  readonly previousTimers?: Readonly<Record<string, StickyEntryTimer>>;
  readonly previousActiveIds?: readonly string[];
  readonly maxTriggerTokens?: number;
  readonly enterThreshold?: number;
  readonly keepThreshold?: number;
  readonly scorerTimeoutMs?: number;
  readonly signal: AbortSignal;
}

export interface ProbeTriggersOutcome {
  readonly activeScorerIds: readonly string[];
  readonly budgetUsedTokens: number;
  readonly budgetLimitTokens: number;
  readonly items: readonly TriggerProbeItemResult[];
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    virtualismTriggers: VirtualismTriggersService;
  }
}

const LATIN_STOPWORDS: ReadonlySet<string> = new Set([
  'the',
  'and',
  'for',
  'are',
  'but',
  'not',
  'you',
  'all',
  'can',
  'had',
  'her',
  'was',
  'one',
  'our',
  'out',
  'with',
  'this',
  'that',
  'from',
  'have',
  'they',
  'will',
  'what',
  'when',
  'your',
  'about',
  'just',
  'like',
  'into',
  'more',
  'some',
  'very',
  'been',
  'were',
  'then',
  'than',
  'also',
  'only',
  'even',
  'here',
  'there',
  'hello',
  'good',
  'how',
  'today',
  'doing',
  'hey',
  'hi',
]);

const CJK_BOUNDARY_STOPCHARS: ReadonlySet<string> = new Set([
  '的',
  '了',
  '着',
  '过',
  '是',
  '在',
  '和',
  '与',
  '或',
  '吗',
  '呢',
  '吧',
  '啊',
  '呀',
  '哦',
  '嗯',
  '很',
  '也',
  '都',
  '就',
  '这',
  '那',
  '我',
  '你',
  '他',
  '她',
  '它',
  '们',
]);

const CJK_UNIGRAM_STOPCHARS: ReadonlySet<string> = new Set([
  ...CJK_BOUNDARY_STOPCHARS,
  '有',
  '还',
  '会',
  '要',
  '不',
  '没',
  '么',
  '什',
  '怎',
  '样',
  '个',
  '一',
  '人',
  '事',
  '时',
  '候',
  '说',
  '想',
  '看',
  '做',
  '来',
  '去',
  '到',
  '上',
  '下',
  '里',
  '中',
  '好',
  '今',
  '天',
  '明',
  '昨',
  '晚',
  '早',
  '现',
  '给',
  '把',
  '被',
  '让',
  '对',
  '从',
  '为',
  '用',
  '能',
  '可',
  '以',
  '得',
  '地',
  '自',
  '己',
  '只',
  '才',
  '又',
  '再',
  '挺',
  '真',
  '太',
  '多',
  '少',
  '大',
  '小',
  '边',
  '点',
  '起',
  '前',
  '后',
]);

const CJK_FILLER_BIGRAMS: ReadonlySet<string> = new Set([
  '时候',
  '什么',
  '怎么',
  '可以',
  '没有',
  '不是',
  '一个',
  '今天',
  '现在',
  '觉得',
  '知道',
  '一样',
  '一下',
  '自己',
  '已经',
  '因为',
  '所以',
  '如果',
  '但是',
  '不过',
  '还是',
  '然后',
  '晚上',
  '早上',
  '最近',
  '以前',
  '后来',
  '突然',
  '忽然',
]);

function isCjkCodePoint(code: number): boolean {
  return (code >= 0x3400 && code <= 0x9fff) || (code >= 0xf900 && code <= 0xfaff);
}

/**
 * Deterministic token estimator for mixed CJK and Latin text used by both trigger budget
 * packing and Layer Stack prefix telemetry.
 */
export function estimateTokenCount(text: string): number {
  if (text.length === 0) {
    return 0;
  }
  let cjkCount = 0;
  let otherCount = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (isCjkCodePoint(code)) {
      cjkCount += 1;
    } else {
      otherCount += 1;
    }
  }
  return Math.max(1, Math.ceil(cjkCount * 1.2 + otherCount / 4));
}

interface TokenizedBag {
  readonly latin: readonly string[];
  readonly cjkBigrams: readonly string[];
  readonly cjkUnigrams: readonly string[];
  readonly allTerms: readonly string[];
}

function tokenizeForBm25(rawText: string): TokenizedBag {
  const normalized = normalizeForLoreMatch(rawText);
  const latin: string[] = [];
  const cjkBigrams: string[] = [];
  const cjkUnigrams: string[] = [];

  for (const match of normalized.matchAll(/[a-z0-9]{2,}/g)) {
    const word = match[0];
    if (!LATIN_STOPWORDS.has(word)) {
      latin.push(`l:${word}`);
    }
  }

  for (const match of normalized.matchAll(/[\u3400-\u9fff\uf900-\ufaff]+/g)) {
    const run = match[0];
    for (let i = 0; i < run.length; i += 1) {
      const ch = run[i];
      if (ch !== undefined && !CJK_UNIGRAM_STOPCHARS.has(ch)) {
        cjkUnigrams.push(`u:${ch}`);
      }
      if (i + 1 < run.length) {
        const nextCh = run[i + 1];
        if (
          ch !== undefined &&
          nextCh !== undefined &&
          !CJK_BOUNDARY_STOPCHARS.has(ch) &&
          !CJK_BOUNDARY_STOPCHARS.has(nextCh)
        ) {
          const bigram = `${ch}${nextCh}`;
          if (!CJK_FILLER_BIGRAMS.has(bigram)) {
            cjkBigrams.push(`b:${bigram}`);
          }
        }
      }
    }
  }

  return {
    latin,
    cjkBigrams,
    cjkUnigrams,
    allTerms: [...latin, ...cjkBigrams, ...cjkUnigrams],
  };
}

/**
 * Built-in zero-config Okapi BM25 scorer (`builtin:bm25`) supporting mixed Latin/digit words
 * plus CJK character bigrams & unigrams with minimum overlap gating to keep small talk silent.
 */
export class Bm25TriggerScorer implements TriggerScorer {
  readonly id = BUILTIN_BM25_SCORER_ID;

  score(input: Readonly<TriggerScorerInput>, signal: AbortSignal): readonly TriggerScorerHit[] {
    signal.throwIfAborted();
    if (input.candidates.length === 0 || input.queryText.trim().length === 0) {
      return [];
    }

    const queryBag = tokenizeForBm25(input.queryText);
    if (queryBag.allTerms.length === 0) {
      return [];
    }

    const queryLatinSet = new Set(queryBag.latin);
    const queryBigramSet = new Set(queryBag.cjkBigrams);
    const queryUnigramSet = new Set(queryBag.cjkUnigrams);
    const uniqueQueryTerms = new Set(queryBag.allTerms);

    interface IndexedDoc {
      readonly id: string;
      readonly termFreqs: ReadonlyMap<string, number>;
      readonly docLength: number;
    }

    const docs: IndexedDoc[] = [];
    const docFreq = new Map<string, number>();
    let totalDocLength = 0;

    for (const candidate of input.candidates) {
      const combined =
        candidate.cueText === candidate.content || candidate.cueText.trim().length === 0
          ? candidate.content
          : `${candidate.cueText}\n${candidate.content}`;
      const bag = tokenizeForBm25(combined);
      const tf = new Map<string, number>();
      for (const term of bag.allTerms) {
        tf.set(term, (tf.get(term) ?? 0) + 1);
      }
      for (const term of tf.keys()) {
        docFreq.set(term, (docFreq.get(term) ?? 0) + 1);
      }
      totalDocLength += bag.allTerms.length;
      docs.push({
        id: candidate.id,
        termFreqs: tf,
        docLength: bag.allTerms.length,
      });
    }

    const numDocs = docs.length;
    const avgDocLength = Math.max(1, totalDocLength / numDocs);
    const hits: TriggerScorerHit[] = [];

    for (const doc of docs) {
      if (doc.docLength === 0) {
        continue;
      }

      let matchedLatin = 0;
      for (const term of queryLatinSet) {
        if (doc.termFreqs.has(term)) {
          matchedLatin += 1;
        }
      }
      let matchedBigrams = 0;
      for (const term of queryBigramSet) {
        if (doc.termFreqs.has(term)) {
          matchedBigrams += 1;
        }
      }
      let matchedDistinctUnigrams = 0;
      for (const term of queryUnigramSet) {
        if (doc.termFreqs.has(term)) {
          matchedDistinctUnigrams += 1;
        }
      }

      // Gate out spurious 1-character coincidental overlaps on unrelated small talk.
      if (matchedLatin < 1 && matchedBigrams < 1 && matchedDistinctUnigrams < 2) {
        continue;
      }

      let score = 0;
      for (const term of uniqueQueryTerms) {
        const freq = doc.termFreqs.get(term);
        if (freq === undefined || freq <= 0) {
          continue;
        }
        const df = docFreq.get(term) ?? 0;
        // Lucene-smoothed IDF remains strictly positive even for 1–2 document corpora.
        const idf = Math.log(1 + (numDocs - df + 0.5) / (df + 0.5));
        const termWeight = term.startsWith('u:') ? 0.6 : 1.0;
        const numerator = freq * (BM25_K1 + 1);
        const denominator = freq + BM25_K1 * (1 - BM25_B + BM25_B * (doc.docLength / avgDocLength));
        score += termWeight * idf * (numerator / denominator);
      }

      if (score > 0 && Number.isFinite(score)) {
        hits.push({ triggerId: doc.id, score });
      }
    }

    return hits.sort((a, b) =>
      b.score !== a.score ? b.score - a.score : compareUtf16(a.triggerId, b.triggerId),
    );
  }
}

function compareTriggerOrder(
  a: Readonly<{ order: number; id: string }>,
  b: Readonly<{ order: number; id: string }>,
): number {
  return a.order !== b.order ? a.order - b.order : compareUtf16(a.id, b.id);
}

function collectAnchorWindowText(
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

function collectAssociativeQueryText(
  turnTexts: readonly TurnTextSlice[],
  currentTurn: number,
): string {
  // Exclude Turn 0 opening prose from associative scoring so static opening flavor text
  // does not fire associative memories on an unrelated Turn 1 greeting.
  const currentSlices = turnTexts
    .filter((slice) => slice.turn === currentTurn && slice.text.trim().length > 0)
    .map((slice) => slice.text.trim());
  if (currentSlices.length > 0) {
    return currentSlices.join('\n');
  }
  return turnTexts
    .filter(
      (slice) =>
        slice.turn >= Math.max(1, currentTurn - 1) &&
        slice.turn <= currentTurn &&
        slice.text.trim().length > 0,
    )
    .map((slice) => slice.text.trim())
    .join('\n');
}

function isPurePredicateRule(trigger: Readonly<ResolvedLayerTrigger>): boolean {
  const hasGuard = trigger.guard !== undefined && trigger.guard.trim().length > 0;
  if (!hasGuard) {
    return false;
  }
  const hasAnchors = trigger.anchors.some((kw) => normalizeForLoreMatch(kw).length > 0);
  const hasCue = trigger.cue !== undefined && trigger.cue.trim().length > 0;
  return trigger.channel === 'rule' || (!hasAnchors && !hasCue);
}

function matchesAnchorTrigger(
  trigger: Readonly<ResolvedLayerTrigger>,
  matchedPatterns: ReadonlySet<string>,
): boolean {
  const primary = trigger.anchors.map(normalizeForLoreMatch).filter((k) => k.length > 0);
  if (primary.length === 0) {
    return false;
  }
  if (!primary.some((kw) => matchedPatterns.has(kw))) {
    return false;
  }

  const secondary = trigger.secondaryAnchors;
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

function makeContentPreview(content: string): string {
  const trimmed = content.trim();
  if (trimmed.length <= CONTENT_PREVIEW_MAX_CHARS) {
    return trimmed;
  }
  return `${trimmed.slice(0, CONTENT_PREVIEW_MAX_CHARS - 1)}…`;
}

/**
 * Cordis pluggable hybrid trigger engine (`ctx.virtualismTriggers`) combining:
 * 1. Hard state-predicate guard & cooldown veto;
 * 2. Aho-Corasick exact anchors (with bounded depth-3 recursion) + built-in CJK/Latin BM25
 *    + concurrent async plugin scorers fused via Reciprocal Rank Fusion (RRF);
 * 3. Schmitt hysteresis (`enterThreshold` / `keepThreshold`), sticky timers,
 *    `inclusionGroup` mutex, and `maxTriggerTokens` budget packing.
 */
export class VirtualismTriggersService extends Service {
  private readonly builtinBm25 = new Bm25TriggerScorer();
  private readonly externalScorers = new Map<string, TriggerScorer>();

  constructor(ctx: Context) {
    super(ctx, 'virtualismTriggers');
  }

  /**
   * Registers an external associative `TriggerScorer` (e.g. vector/embeddings plugin)
   * and returns a reversible disposer suitable for `ctx.effect()`.
   * @throws {DomainError} `INVALID_SCORER_ID` | `DUPLICATE_SCORER`
   */
  registerScorer(scorer: TriggerScorer): () => void {
    const id = scorer.id.trim();
    if (id.length === 0) {
      throw new DomainError('INVALID_SCORER_ID', 'Trigger scorer id must be a non-empty string');
    }
    if (id === BUILTIN_BM25_SCORER_ID || this.externalScorers.has(id)) {
      throw new DomainError('DUPLICATE_SCORER', `Trigger scorer "${id}" is already registered`);
    }
    this.externalScorers.set(id, scorer);
    return () => {
      if (this.externalScorers.get(id) === scorer) {
        this.externalScorers.delete(id);
      }
    };
  }

  listScorerIds(): readonly string[] {
    return [BUILTIN_BM25_SCORER_ID, ...this.externalScorers.keys()];
  }

  async evaluate(input: Readonly<EvaluateTriggersInput>): Promise<EvaluateTriggersOutcome> {
    const { turn, triggers, fullWorldState, turnTexts, previousTimers, signal } = input;
    signal.throwIfAborted();

    const maxTriggerTokens = Math.max(
      1,
      Math.floor(input.maxTriggerTokens ?? DEFAULT_MAX_TRIGGER_TOKENS),
    );
    const enterThreshold = input.enterThreshold ?? DEFAULT_TRIGGER_ENTER_THRESHOLD;
    const keepThreshold = input.keepThreshold ?? DEFAULT_TRIGGER_KEEP_THRESHOLD;
    const scorerTimeoutMs = Math.max(
      1,
      Math.floor(input.scorerTimeoutMs ?? DEFAULT_TRIGGER_SCORER_TIMEOUT_MS),
    );
    const previousActiveSet = new Set(input.previousActiveIds ?? []);

    const sortedTriggers = [...triggers].sort(compareTriggerOrder);
    const estimatedTokensById = new Map<string, number>();
    const guardPassedById = new Map<string, boolean>();
    const inCooldownById = new Map<string, boolean>();
    const pureRuleById = new Map<string, boolean>();
    const eligibleTriggers: ResolvedLayerTrigger[] = [];

    // -------------------------------------------------------------------------
    // Stage 1: Hard Guard & Cooldown Veto
    // -------------------------------------------------------------------------
    for (const trigger of sortedTriggers) {
      estimatedTokensById.set(trigger.id, estimateTokenCount(trigger.content));

      let guardPassed = true;
      if (trigger.guard !== undefined && trigger.guard.trim().length > 0) {
        const res = evaluateWhen(trigger.guard, { state: fullWorldState, turn });
        guardPassed = res.ok && res.matched;
      }
      guardPassedById.set(trigger.id, guardPassed);

      const prevTimer = Object.hasOwn(previousTimers, trigger.id)
        ? previousTimers[trigger.id]
        : undefined;
      const inCooldown = prevTimer !== undefined && prevTimer.cooldownUntilTurn > turn;
      inCooldownById.set(trigger.id, inCooldown);

      const pureRule = isPurePredicateRule(trigger);
      pureRuleById.set(trigger.id, pureRule);

      if (guardPassed && !inCooldown) {
        eligibleTriggers.push(trigger);
      }
    }

    // -------------------------------------------------------------------------
    // Stage 2A: Exact Anchors (Aho-Corasick + Secondary + Bounded Depth-3 Recursion)
    // -------------------------------------------------------------------------
    const allAnchorPatterns: string[] = [];
    for (const trigger of eligibleTriggers) {
      for (const kw of trigger.anchors) {
        const normalized = normalizeForLoreMatch(kw);
        if (normalized.length > 0) {
          allAnchorPatterns.push(normalized);
        }
      }
      if (trigger.secondaryAnchors !== undefined) {
        for (const kw of trigger.secondaryAnchors.keywords) {
          const normalized = normalizeForLoreMatch(kw);
          if (normalized.length > 0) {
            allAnchorPatterns.push(normalized);
          }
        }
      }
    }

    const automaton = AhoCorasickAutomaton.compile(allAnchorPatterns);
    const windowCache = new Map<number, ReadonlySet<string>>();
    const getWindowMatches = (windowSize: number): ReadonlySet<string> => {
      const normalizedWindow = Math.max(1, Math.floor(windowSize));
      const cached = windowCache.get(normalizedWindow);
      if (cached !== undefined) {
        return cached;
      }
      const text =
        input.queryTextOverride !== undefined
          ? input.queryTextOverride
          : collectAnchorWindowText(turnTexts, turn, normalizedWindow);
      const hits = automaton.matchNormalizedSet(text);
      windowCache.set(normalizedWindow, hits);
      return hits;
    };

    const anchorMatchedIds = new Set<string>();
    let currentWave: ResolvedLayerTrigger[] = [];

    for (const trigger of eligibleTriggers) {
      if (pureRuleById.get(trigger.id) === true) {
        continue;
      }
      if (trigger.anchors.length === 0) {
        continue;
      }
      const windowMatches = getWindowMatches(
        trigger.scanWindowTurns ?? DEFAULT_LORE_SCAN_WINDOW_TURNS,
      );
      if (matchesAnchorTrigger(trigger, windowMatches)) {
        anchorMatchedIds.add(trigger.id);
        currentWave.push(trigger);
      }
    }

    for (
      let depth = 1;
      depth <= MAX_TRIGGER_RECURSION_DEPTH && currentWave.length > 0;
      depth += 1
    ) {
      const waveText = currentWave.map((t) => t.content).join('\n');
      const waveMatches = automaton.matchNormalizedSet(waveText);
      const nextWave: ResolvedLayerTrigger[] = [];

      for (const trigger of eligibleTriggers) {
        if (
          anchorMatchedIds.has(trigger.id) ||
          trigger.allowRecursion !== true ||
          trigger.anchors.length === 0
        ) {
          continue;
        }
        if (matchesAnchorTrigger(trigger, waveMatches)) {
          anchorMatchedIds.add(trigger.id);
          nextWave.push(trigger);
        }
      }
      currentWave = nextWave;
    }

    // -------------------------------------------------------------------------
    // Stage 2B: Associative Scoring (Built-in BM25 + Async External Scorers + RRF)
    // -------------------------------------------------------------------------
    const associativeCandidates: TriggerScorerCandidate[] = eligibleTriggers
      .filter((t) => pureRuleById.get(t.id) !== true)
      .map((t) => ({
        id: t.id,
        cueText: t.cue ?? t.content,
        content: t.content,
      }));
    const candidateIdSet = new Set(associativeCandidates.map((c) => c.id));

    const queryText =
      input.queryTextOverride !== undefined
        ? input.queryTextOverride
        : collectAssociativeQueryText(turnTexts, turn);

    const scorerInput: TriggerScorerInput = {
      queryText,
      turnTexts,
      candidates: associativeCandidates,
    };

    const allScorers: readonly TriggerScorer[] = [
      this.builtinBm25,
      ...this.externalScorers.values(),
    ];

    interface CompletedScorerRun {
      readonly id: string;
      readonly hits: readonly TriggerScorerHit[];
    }

    const scorerRuns = await Promise.all(
      allScorers.map(async (scorer): Promise<CompletedScorerRun | undefined> => {
        signal.throwIfAborted();
        if (scorer.id === BUILTIN_BM25_SCORER_ID) {
          const hits = await scorer.score(scorerInput, signal);
          return { id: scorer.id, hits };
        }
        const boundedSignal = AbortSignal.any([signal, AbortSignal.timeout(scorerTimeoutMs)]);
        try {
          const hits = await scorer.score(scorerInput, boundedSignal);
          if (signal.aborted) {
            signal.throwIfAborted();
          }
          return { id: scorer.id, hits };
        } catch (error: unknown) {
          if (signal.aborted) {
            throw error;
          }
          // Non-fatal graceful degradation when an external plugin scorer times out or fails.
          return undefined;
        }
      }),
    );
    signal.throwIfAborted();

    const completedScorers = scorerRuns.filter(
      (run): run is CompletedScorerRun => run !== undefined,
    );
    const activeScorerIds = completedScorers.map((run) => run.id);

    const rrfAccumulator = new Map<string, number>();
    const scorerMatchedBy = new Map<string, string[]>();

    for (const run of completedScorers) {
      const bestById = new Map<string, number>();
      for (const hit of run.hits) {
        if (!candidateIdSet.has(hit.triggerId) || !Number.isFinite(hit.score) || hit.score <= 0) {
          continue;
        }
        const prev = bestById.get(hit.triggerId);
        if (prev === undefined || hit.score > prev) {
          bestById.set(hit.triggerId, hit.score);
        }
      }

      const ranked = [...bestById.entries()].sort((a, b) =>
        b[1] !== a[1] ? b[1] - a[1] : compareUtf16(a[0], b[0]),
      );

      for (let i = 0; i < ranked.length; i += 1) {
        const entry = ranked[i];
        if (entry === undefined) {
          continue;
        }
        const [triggerId] = entry;
        const rank = i + 1;
        const contribution = (DEFAULT_RRF_K + 1) / (DEFAULT_RRF_K + rank);
        rrfAccumulator.set(triggerId, (rrfAccumulator.get(triggerId) ?? 0) + contribution);

        const list = scorerMatchedBy.get(triggerId);
        if (list !== undefined) {
          list.push(run.id);
        } else {
          scorerMatchedBy.set(triggerId, [run.id]);
        }
      }
    }

    const rrfScores = new Map<string, number>();
    if (completedScorers.length > 0) {
      for (const [triggerId, sum] of rrfAccumulator.entries()) {
        rrfScores.set(triggerId, sum / completedScorers.length);
      }
    }

    // -------------------------------------------------------------------------
    // Stage 3: Schmitt Hysteresis, Inclusion Group Mutex & Token Budget Packing
    // -------------------------------------------------------------------------
    interface EvaluatedCandidate {
      readonly trigger: ResolvedLayerTrigger;
      readonly pinned: boolean;
      readonly score: number;
      readonly matchedBy: readonly string[];
      readonly estimatedTokens: number;
      readonly freshlyTriggered: boolean;
      readonly stickyCarry: boolean;
    }

    const freshlyTriggeredIds = new Set<string>();
    const stickyCarryIds = new Set<string>();
    const activatedCandidates: EvaluatedCandidate[] = [];
    const evalSummaryById = new Map<
      string,
      { readonly pinned: boolean; readonly score: number; readonly matchedBy: readonly string[] }
    >();

    for (const trigger of eligibleTriggers) {
      const isPureRule = pureRuleById.get(trigger.id) === true;
      const isAnchor = anchorMatchedIds.has(trigger.id);
      const pinned = isPureRule || isAnchor;
      const rrfScore = rrfScores.get(trigger.id) ?? 0;
      const effectiveScore = pinned ? Math.max(1, rrfScore) : rrfScore;

      const prevTimer = Object.hasOwn(previousTimers, trigger.id)
        ? previousTimers[trigger.id]
        : undefined;
      const remainingSticky = prevTimer?.remainingSticky ?? 0;
      const wasPreviouslyActive = previousActiveSet.has(trigger.id) || remainingSticky > 0;

      const freshlyTriggered = pinned || rrfScore >= enterThreshold;
      const keptByHysteresis =
        !freshlyTriggered && wasPreviouslyActive && rrfScore >= keepThreshold;
      const stickyCarry = !freshlyTriggered && !keptByHysteresis && remainingSticky > 0;

      const matchedBy: string[] = [];
      if (isPureRule) {
        matchedBy.push('guard');
      }
      if (isAnchor) {
        matchedBy.push('anchor');
      }
      const scorerIds = scorerMatchedBy.get(trigger.id);
      if (scorerIds !== undefined) {
        matchedBy.push(...scorerIds);
      }
      if (stickyCarry) {
        matchedBy.push('sticky');
      }

      evalSummaryById.set(trigger.id, {
        pinned,
        score: effectiveScore,
        matchedBy,
      });

      if (freshlyTriggered || keptByHysteresis || stickyCarry) {
        if (freshlyTriggered) {
          freshlyTriggeredIds.add(trigger.id);
        } else if (stickyCarry || remainingSticky > 0) {
          stickyCarryIds.add(trigger.id);
        }
        activatedCandidates.push({
          trigger,
          pinned,
          score: effectiveScore,
          matchedBy,
          estimatedTokens: estimatedTokensById.get(trigger.id) ?? 0,
          freshlyTriggered,
          stickyCarry,
        });
      }
    }

    // Inclusion group mutex
    const postMutex: EvaluatedCandidate[] = [];
    const grouped = new Map<string, EvaluatedCandidate[]>();

    for (const cand of activatedCandidates) {
      const groupInfo = cand.trigger.lifecycle?.inclusionGroup;
      if (groupInfo === undefined) {
        postMutex.push(cand);
        continue;
      }
      const bucket = grouped.get(groupInfo.group);
      if (bucket !== undefined) {
        bucket.push(cand);
      } else {
        grouped.set(groupInfo.group, [cand]);
      }
    }

    for (const bucket of grouped.values()) {
      bucket.sort((a, b) => {
        const prioA = a.trigger.lifecycle?.inclusionGroup?.priority ?? 0;
        const prioB = b.trigger.lifecycle?.inclusionGroup?.priority ?? 0;
        if (prioA !== prioB) {
          return prioB - prioA;
        }
        if (a.pinned !== b.pinned) {
          return a.pinned ? -1 : 1;
        }
        if (b.score !== a.score) {
          return b.score - a.score;
        }
        return compareTriggerOrder(a.trigger, b.trigger);
      });
      const winner = bucket[0];
      if (winner !== undefined) {
        postMutex.push(winner);
      }
    }

    // Budget packing: pinned triggers first, then highest score, then deterministic (order, id)
    const rankedForBudget = [...postMutex].sort((a, b) => {
      if (a.pinned !== b.pinned) {
        return a.pinned ? -1 : 1;
      }
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      return compareTriggerOrder(a.trigger, b.trigger);
    });

    let budgetUsedTokens = 0;
    const selectedCandidates: EvaluatedCandidate[] = [];
    const selectedIdSet = new Set<string>();
    const droppedByBudgetIds: string[] = [];
    const droppedByBudgetSet = new Set<string>();

    for (const cand of rankedForBudget) {
      if (budgetUsedTokens + cand.estimatedTokens <= maxTriggerTokens) {
        budgetUsedTokens += cand.estimatedTokens;
        selectedCandidates.push(cand);
        selectedIdSet.add(cand.trigger.id);
      } else {
        droppedByBudgetIds.push(cand.trigger.id);
        droppedByBudgetSet.add(cand.trigger.id);
      }
    }

    selectedCandidates.sort((a, b) => compareTriggerOrder(a.trigger, b.trigger));

    const activeLoreTriggers = selectedCandidates
      .filter((c) => c.trigger.channel === 'lore')
      .map((c) => c.trigger);
    const activeRuleTriggers = selectedCandidates
      .filter((c) => c.trigger.channel === 'rule')
      .map((c) => c.trigger);

    const triggerHits: TriggerHitTelemetry[] = selectedCandidates.map((c) => ({
      id: c.trigger.id,
      channel: c.trigger.channel,
      pinned: c.pinned,
      score: Math.round(c.score * 10000) / 10000,
      matchedBy: c.matchedBy,
      estimatedTokens: c.estimatedTokens,
    }));

    // Advance sticky / cooldown timers deterministically in sorted trigger ID order
    const idSortedTriggers = [...triggers].sort((a, b) => compareUtf16(a.id, b.id));
    const nextStickyTimers: Record<string, StickyEntryTimer> = {};

    for (const trigger of idSortedTriggers) {
      const prevTimer = Object.hasOwn(previousTimers, trigger.id)
        ? previousTimers[trigger.id]
        : undefined;
      const stickyTurns = Math.max(0, Math.floor(trigger.lifecycle?.stickyTurns ?? 0));
      const cooldownTurns = Math.max(0, Math.floor(trigger.lifecycle?.cooldownTurns ?? 0));

      if (selectedIdSet.has(trigger.id)) {
        if (freshlyTriggeredIds.has(trigger.id)) {
          if (stickyTurns > 0) {
            nextStickyTimers[trigger.id] = { remainingSticky: stickyTurns, cooldownUntilTurn: 0 };
          } else if (cooldownTurns > 0) {
            nextStickyTimers[trigger.id] = {
              remainingSticky: 0,
              cooldownUntilTurn: turn + 1 + cooldownTurns,
            };
          }
        } else if (stickyCarryIds.has(trigger.id) && prevTimer !== undefined) {
          const remaining = prevTimer.remainingSticky - 1;
          if (remaining > 0) {
            nextStickyTimers[trigger.id] = { remainingSticky: remaining, cooldownUntilTurn: 0 };
          } else if (cooldownTurns > 0) {
            nextStickyTimers[trigger.id] = {
              remainingSticky: 0,
              cooldownUntilTurn: turn + 1 + cooldownTurns,
            };
          }
        }
        continue;
      }

      if (prevTimer !== undefined) {
        if (prevTimer.cooldownUntilTurn > turn) {
          nextStickyTimers[trigger.id] = {
            remainingSticky: 0,
            cooldownUntilTurn: prevTimer.cooldownUntilTurn,
          };
        } else if (prevTimer.remainingSticky > 0) {
          const remaining = prevTimer.remainingSticky - 1;
          if (remaining > 0) {
            nextStickyTimers[trigger.id] = { remainingSticky: remaining, cooldownUntilTurn: 0 };
          } else if (cooldownTurns > 0) {
            nextStickyTimers[trigger.id] = {
              remainingSticky: 0,
              cooldownUntilTurn: turn + 1 + cooldownTurns,
            };
          }
        }
      }
    }

    const tickPayload: LoreTickPayload = {
      turn,
      activeLoreIds: activeLoreTriggers.map((t) => t.id),
      activeRuleIds: activeRuleTriggers.map((t) => t.id),
      stickyTimers: nextStickyTimers,
      triggerHits,
      budgetUsedTokens,
      budgetLimitTokens: maxTriggerTokens,
      droppedByBudgetIds,
    };

    const probeItems: TriggerProbeItemResult[] = sortedTriggers.map((trigger) => {
      const summary = evalSummaryById.get(trigger.id);
      return {
        id: trigger.id,
        channel: trigger.channel,
        guardPassed: guardPassedById.get(trigger.id) ?? false,
        inCooldown: inCooldownById.get(trigger.id) ?? false,
        pinned: summary?.pinned ?? false,
        score: Math.round((summary?.score ?? 0) * 10000) / 10000,
        matchedBy: summary?.matchedBy ?? [],
        estimatedTokens: estimatedTokensById.get(trigger.id) ?? 0,
        selected: selectedIdSet.has(trigger.id),
        droppedByBudget: droppedByBudgetSet.has(trigger.id),
        contentPreview: makeContentPreview(trigger.content),
      };
    });

    return {
      activeLoreTriggers,
      activeRuleTriggers,
      tickPayload,
      activeScorerIds,
      probeItems,
    };
  }

  async probe(input: Readonly<ProbeTriggersInput>): Promise<ProbeTriggersOutcome> {
    const turn = input.turn ?? 1;
    const outcome = await this.evaluate({
      turn,
      triggers: input.triggers,
      fullWorldState: input.fullWorldState ?? {},
      turnTexts: [{ turn, text: input.queryText }],
      previousTimers: input.previousTimers ?? {},
      ...(input.previousActiveIds !== undefined
        ? { previousActiveIds: input.previousActiveIds }
        : {}),
      queryTextOverride: input.queryText,
      ...(input.maxTriggerTokens !== undefined ? { maxTriggerTokens: input.maxTriggerTokens } : {}),
      ...(input.enterThreshold !== undefined ? { enterThreshold: input.enterThreshold } : {}),
      ...(input.keepThreshold !== undefined ? { keepThreshold: input.keepThreshold } : {}),
      ...(input.scorerTimeoutMs !== undefined ? { scorerTimeoutMs: input.scorerTimeoutMs } : {}),
      signal: input.signal,
    });

    return {
      activeScorerIds: outcome.activeScorerIds,
      budgetUsedTokens: outcome.tickPayload.budgetUsedTokens ?? 0,
      budgetLimitTokens: outcome.tickPayload.budgetLimitTokens ?? DEFAULT_MAX_TRIGGER_TOKENS,
      items: outcome.probeItems,
    };
  }
}
