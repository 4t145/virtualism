import type { ContentBlock, TextBlock } from '@deepseek-ai/dsh-llm';

export const LITERARY_SUMMARY_OPEN_TAG = '<literary_compaction_summary>' as const;
export const LITERARY_SUMMARY_CLOSE_TAG = '</literary_compaction_summary>' as const;

export interface LiteraryContinuitySummary {
  readonly timelineAndCausality: string;
  readonly emotionalAndRelationalShifts: string;
  readonly unresolvedForeshadowingAndHooks: string;
  readonly activePromisesAndDeals: string;
  readonly verbatimVoiceSamples: string;
}

export interface LiterarySectionSpec {
  readonly index: 1 | 2 | 3 | 4 | 5;
  readonly key: keyof LiteraryContinuitySummary;
  readonly heading: string;
  readonly guidance: string;
}

export const LITERARY_SUMMARY_SECTIONS: readonly LiterarySectionSpec[] = [
  {
    index: 1,
    key: 'timelineAndCausality',
    heading: '1. Timeline & Causality',
    guidance:
      'Chronological summary of key scenes, locations, decisions, discoveries, and cause-and-effect turning points.',
  },
  {
    index: 2,
    key: 'emotionalAndRelationalShifts',
    heading: '2. Emotional & Relational Shifts',
    guidance:
      'Changes in trust, tension, affection, suspicion, or unspoken subtext among every present character.',
  },
  {
    index: 3,
    key: 'unresolvedForeshadowingAndHooks',
    heading: '3. Unresolved Foreshadowing & Hooks',
    guidance:
      'Open mysteries, clues not yet explained, looming threats, and Chekhov guns still waiting to pay off.',
  },
  {
    index: 4,
    key: 'activePromisesAndDeals',
    heading: '4. Active Promises & Deals',
    guidance:
      'Explicit vows, bargains, debts, deadlines, or secret agreements characters are currently bound by.',
  },
  {
    index: 5,
    key: 'verbatimVoiceSamples',
    heading: '5. Verbatim Voice Samples',
    guidance:
      '2 to 4 short verbatim quotes with speaker attribution capturing each character’s exact diction, cadence, and register.',
  },
] as const;

export const LITERARY_CHECKPOINT_PREAMBLE =
  'This is a literary continuity checkpoint condensing earlier scenes to preserve context capacity. Authoritative world state remains in <current_state>. Treat the five sections below as established canon without repeating or acknowledging this checkpoint, and continue the story seamlessly from the verbatim turns that follow.';

export const LITERARY_COMPACTION_INSTRUCTION = [
  'You are performing a LITERARY CONTINUITY COMPACTION for an interactive fiction / roleplay session.',
  'Condense the earlier scenes into a concise, high-fidelity narrative handoff using EXACTLY these five numbered Markdown sections:',
  '',
  ...LITERARY_SUMMARY_SECTIONS.map((section) => `## ${section.heading}\n- ${section.guidance}`),
  '',
  'Rules:',
  '- Output ONLY plain Markdown text with all five headings in exact order; do NOT call any tools.',
  `- If an earlier ${LITERARY_SUMMARY_OPEN_TAG} block appears in the conversation, merge still-relevant canon forward into these five sections instead of copying it verbatim.`,
  '- Keep numeric stats out of prose summaries unless narratively pivotal (authoritative numbers live in WorldState).',
  '- In Section 5, quote authentic short lines verbatim so every recurring character keeps their distinct voice.',
].join('\n');

const SECTION_HEADING_PATTERNS: ReadonlyArray<{
  readonly key: keyof LiteraryContinuitySummary;
  readonly pattern: RegExp;
}> = [
  {
    key: 'timelineAndCausality',
    pattern:
      /^(?:#{1,6}\s*|\*\*)?(?:1[.)、\s]+|一[、.\s]+)?(?:Timeline\s*&\s*Causality|Timeline|时间线)/i,
  },
  {
    key: 'emotionalAndRelationalShifts',
    pattern:
      /^(?:#{1,6}\s*|\*\*)?(?:2[.)、\s]+|二[、.\s]+)?(?:Emotional\s*&\s*Relational\s*Shifts|Emotional|情感|关系)/i,
  },
  {
    key: 'unresolvedForeshadowingAndHooks',
    pattern:
      /^(?:#{1,6}\s*|\*\*)?(?:3[.)、\s]+|三[、.\s]+)?(?:Unresolved\s*Foreshadowing\s*&\s*Hooks|Foreshadowing|伏笔|悬念)/i,
  },
  {
    key: 'activePromisesAndDeals',
    pattern:
      /^(?:#{1,6}\s*|\*\*)?(?:4[.)、\s]+|四[、.\s]+)?(?:Active\s*Promises\s*&\s*Deals|Promises|承诺|交易)/i,
  },
  {
    key: 'verbatimVoiceSamples',
    pattern:
      /^(?:#{1,6}\s*|\*\*)?(?:5[.)、\s]+|五[、.\s]+)?(?:Verbatim\s*Voice\s*Samples|Voice\s*Samples|语气|原句)/i,
  },
];

const EMPTY_SECTION_PLACEHOLDER = '- None recorded.';

function unwrapSummaryTags(raw: string): string {
  const trimmed = raw.trim();
  const openIdx = trimmed.indexOf(LITERARY_SUMMARY_OPEN_TAG);
  const closeIdx = trimmed.lastIndexOf(LITERARY_SUMMARY_CLOSE_TAG);
  if (openIdx !== -1 && closeIdx > openIdx) {
    return trimmed.slice(openIdx + LITERARY_SUMMARY_OPEN_TAG.length, closeIdx).trim();
  }
  return trimmed;
}

function matchSectionHeading(line: string): keyof LiteraryContinuitySummary | undefined {
  const trimmed = line.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  for (const candidate of SECTION_HEADING_PATTERNS) {
    if (candidate.pattern.test(trimmed)) {
      return candidate.key;
    }
  }
  return undefined;
}

/**
 * Parses model-generated literary summary output into the five canonical continuity sections.
 * Gracefully degrades freeform prose into Section 1 while guaranteeing all five keys exist.
 */
export function parseLiterarySummary(rawText: string): LiteraryContinuitySummary {
  const unwrapped = unwrapSummaryTags(rawText);
  const buckets: Record<keyof LiteraryContinuitySummary, string[]> = {
    timelineAndCausality: [],
    emotionalAndRelationalShifts: [],
    unresolvedForeshadowingAndHooks: [],
    activePromisesAndDeals: [],
    verbatimVoiceSamples: [],
  };

  let currentKey: keyof LiteraryContinuitySummary | undefined;
  const fallbackLines: string[] = [];

  for (const line of unwrapped.split(/\r?\n/)) {
    const matchedHeading = matchSectionHeading(line);
    if (matchedHeading !== undefined) {
      currentKey = matchedHeading;
      continue;
    }
    if (currentKey !== undefined) {
      buckets[currentKey].push(line);
    } else if (line.trim().length > 0) {
      fallbackLines.push(line);
    }
  }

  const finalize = (lines: readonly string[], extraFallback?: readonly string[]): string => {
    const combined =
      lines.length > 0
        ? lines.join('\n').trim()
        : extraFallback !== undefined && extraFallback.length > 0
          ? extraFallback.join('\n').trim()
          : '';
    return combined.length > 0 ? combined : EMPTY_SECTION_PLACEHOLDER;
  };

  return {
    timelineAndCausality: finalize(buckets.timelineAndCausality, fallbackLines),
    emotionalAndRelationalShifts: finalize(buckets.emotionalAndRelationalShifts),
    unresolvedForeshadowingAndHooks: finalize(buckets.unresolvedForeshadowingAndHooks),
    activePromisesAndDeals: finalize(buckets.activePromisesAndDeals),
    verbatimVoiceSamples: finalize(buckets.verbatimVoiceSamples),
  };
}

/**
 * Formats a `LiteraryContinuitySummary` into deterministic five-section Markdown.
 */
export function formatLiterarySummary(summary: Readonly<LiteraryContinuitySummary>): string {
  return LITERARY_SUMMARY_SECTIONS.map(
    (section) => `## ${section.heading}\n${summary[section.key]}`,
  ).join('\n\n');
}

/**
 * Parses and re-emits raw summarizer output in canonical five-part literary format.
 */
export function normalizeLiterarySummaryText(rawText: string): string {
  return formatLiterarySummary(parseLiterarySummary(rawText));
}

/**
 * Wraps normalized text summary blocks in the durable literary checkpoint framing used for
 * the replacement `user/message` event.
 */
export function frameLiteraryCheckpoint(summary: readonly TextBlock[]): ContentBlock[] {
  return [
    {
      type: 'text',
      text: `${LITERARY_CHECKPOINT_PREAMBLE}\n\n${LITERARY_SUMMARY_OPEN_TAG}`,
    },
    ...summary,
    {
      type: 'text',
      text: LITERARY_SUMMARY_CLOSE_TAG,
    },
  ];
}
