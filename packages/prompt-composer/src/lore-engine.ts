import {
  type JsonObject,
  projectPublicStateCanonical,
  type StateContractDef,
} from '@virtualism/shared';

export const DEFAULT_LORE_SCAN_WINDOW_TURNS = 2;

export interface TurnTextSlice {
  /** Turn 0 represents `selectedOpening` prose; turns `1..T` represent conversation turns. */
  readonly turn: number;
  readonly text: string;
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
  /**
   * When `true` (and `includeCurrentState !== false`), appends a high-recency `<state_sync_directive>`
   * after `<current_state>` reminding the model to call `commit_turn_effects` FIRST before prose.
   * Defaults to `false`.
   */
  readonly includeStateSyncDirective?: boolean;
}

const STATE_SYNC_DIRECTIVE_LINE =
  '  <state_sync_directive>Live UI reads &lt;current_state&gt; directly (prose alone never updates UI). If any public state field or collection entry debuts or changes this turn, call commit_turn_effects FIRST before writing narrative prose, then write your reply after the tool returns.</state_sync_directive>';

function escapeXmlAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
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
    if (input.includeStateSyncDirective === true) {
      sections.push(STATE_SYNC_DIRECTIVE_LINE);
    }
  }

  if (sections.length === 0) {
    return '';
  }

  return `<ephemeral_context turn="${input.turn}">\n${sections.join('\n')}\n</ephemeral_context>`;
}
