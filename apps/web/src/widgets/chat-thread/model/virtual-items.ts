import type { NarrativeTurn } from '../../../entities/narrative-turn.ts';
import { partitionNarrativeToolCalls } from './tool-call-groups.ts';

export interface VirtualTurnItem {
  readonly key: string;
  readonly turn: NarrativeTurn;
  readonly estimatedHeightPx: number;
}

const BASE_TURN_HEIGHT_PX = 96;
const USER_PROMPT_HEIGHT_PX = 76;
const SEGMENT_HEIGHT_PX = 104;
const REASONING_HEIGHT_PX = 48;
const TOOL_CARD_HEIGHT_PX = 72;
const TOOL_GROUP_HEADER_HEIGHT_PX = 44;

/**
 * Pure React-free projection mapping folded narrative turns into virtualizer items
 * with deterministic keys and content-proportional height estimates.
 */
export function buildVirtualTurnItems(turns: readonly NarrativeTurn[]): readonly VirtualTurnItem[] {
  return turns.map((turn) => {
    let estimate = BASE_TURN_HEIGHT_PX;
    if (turn.userText !== undefined && turn.userText.length > 0) {
      estimate += USER_PROMPT_HEIGHT_PX;
    }
    estimate += turn.reasoning.length * REASONING_HEIGHT_PX;
    for (const toolSegment of partitionNarrativeToolCalls(turn.turn, turn.toolCalls)) {
      if (toolSegment.kind === 'standalone') {
        estimate += TOOL_CARD_HEIGHT_PX;
      } else {
        estimate += TOOL_GROUP_HEADER_HEIGHT_PX;
        estimate += toolSegment.runningCalls.length * TOOL_CARD_HEIGHT_PX;
      }
    }
    for (const seg of turn.segments) {
      const lineFactor = Math.max(1, Math.ceil(seg.markdown.length / 120));
      estimate += SEGMENT_HEIGHT_PX + (lineFactor - 1) * 24;
    }
    for (const entry of turn.roomEntries) {
      const lineFactor = Math.max(1, Math.ceil(entry.markdown.length / 120));
      estimate += SEGMENT_HEIGHT_PX + (lineFactor - 1) * 24;
    }
    return {
      key: `turn-${turn.turn}`,
      turn,
      estimatedHeightPx: estimate,
    };
  });
}
