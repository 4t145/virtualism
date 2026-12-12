import { parseThemeId, type ThemeId } from '@virtualism/shared';

export type ColorSchemePreference = 'light' | 'dark' | 'system';
export type ResolvedColorScheme = 'light' | 'dark';

export interface ThemeSemanticTokens {
  readonly surfaceCanvas: string;
  readonly surfacePanel: string;
  readonly surfaceElevated: string;
  readonly fgPrimary: string;
  readonly fgSecondary: string;
  readonly fgMuted: string;
  readonly borderSubtle: string;
  readonly borderStrong: string;
  readonly accentPrimary: string;
  readonly accentForeground: string;
  readonly bubbleUserBg: string;
  readonly bubbleUserFg: string;
  readonly bubbleActorBg: string;
  readonly bubbleActorFg: string;
  readonly narrationBg: string;
  readonly narrationFg: string;
  readonly lanePinnedAccent: string;
  readonly laneLedgerAccent: string;
  readonly laneEphemeralAccent: string;
  readonly statusSuccess: string;
  readonly statusWarning: string;
  readonly statusDanger: string;
}

/**
 * Every registered theme preset must explicitly declare both `light` and `dark`
 * semantic token sets so no theme breaks contrast when the user switches scheme.
 */
export interface ThemePresetDefinition {
  readonly id: ThemeId;
  readonly labelMessageId: string;
  readonly radiusBase: string;
  readonly schemes: {
    readonly light: Readonly<ThemeSemanticTokens>;
    readonly dark: Readonly<ThemeSemanticTokens>;
  };
}

export const OSCILLOSCOPE_THEME_ID: ThemeId = parseThemeId('oscilloscope');
export const OBSIDIAN_THEME_ID: ThemeId = parseThemeId('obsidian');
export const PARCHMENT_THEME_ID: ThemeId = parseThemeId('parchment');
export const DEFAULT_THEME_ID: ThemeId = OSCILLOSCOPE_THEME_ID;

export const BUILT_IN_THEME_IDS: ReadonlySet<ThemeId> = new Set([
  OSCILLOSCOPE_THEME_ID,
  OBSIDIAN_THEME_ID,
  PARCHMENT_THEME_ID,
]);

export const THEME_SEMANTIC_TOKEN_ENTRIES: ReadonlyArray<
  readonly [keyof ThemeSemanticTokens, `--vt-${string}`]
> = [
  ['surfaceCanvas', '--vt-surface-canvas'],
  ['surfacePanel', '--vt-surface-panel'],
  ['surfaceElevated', '--vt-surface-elevated'],
  ['fgPrimary', '--vt-fg-primary'],
  ['fgSecondary', '--vt-fg-secondary'],
  ['fgMuted', '--vt-fg-muted'],
  ['borderSubtle', '--vt-border-subtle'],
  ['borderStrong', '--vt-border-strong'],
  ['accentPrimary', '--vt-accent-primary'],
  ['accentForeground', '--vt-accent-foreground'],
  ['bubbleUserBg', '--vt-bubble-user-bg'],
  ['bubbleUserFg', '--vt-bubble-user-fg'],
  ['bubbleActorBg', '--vt-bubble-actor-bg'],
  ['bubbleActorFg', '--vt-bubble-actor-fg'],
  ['narrationBg', '--vt-narration-bg'],
  ['narrationFg', '--vt-narration-fg'],
  ['lanePinnedAccent', '--vt-lane-pinned-accent'],
  ['laneLedgerAccent', '--vt-lane-ledger-accent'],
  ['laneEphemeralAccent', '--vt-lane-ephemeral-accent'],
  ['statusSuccess', '--vt-status-success'],
  ['statusWarning', '--vt-status-warning'],
  ['statusDanger', '--vt-status-danger'],
];

export const THEME_SEMANTIC_TOKEN_CSS_VARS: Readonly<Record<keyof ThemeSemanticTokens, string>> =
  Object.fromEntries(THEME_SEMANTIC_TOKEN_ENTRIES) as Readonly<
    Record<keyof ThemeSemanticTokens, string>
  >;

/**
 * Maps authentic `dsh-client-ui-theme` `--dsw-alias-*` tokens to their corresponding
 * Virtualism semantic token key for `ctx.theme.overrideTokens('virtualism-theme', ...)`.
 */
export const DSW_ALIAS_TOKEN_BRIDGE: Readonly<Record<string, keyof ThemeSemanticTokens>> = {
  '--dsw-alias-bg-base': 'surfaceCanvas',
  '--dsw-alias-bg-layer-1': 'surfacePanel',
  '--dsw-alias-bg-layer-2': 'surfaceElevated',
  '--dsw-alias-bg-overlay': 'surfaceElevated',
  '--dsw-alias-label-primary': 'fgPrimary',
  '--dsw-alias-label-secondary': 'fgSecondary',
  '--dsw-alias-label-tertiary': 'fgMuted',
  '--dsw-alias-border-l1': 'borderSubtle',
  '--dsw-alias-border-l2': 'borderStrong',
  '--dsw-alias-brand-primary': 'accentPrimary',
};

function buildBuiltInTokens(
  themeKey: 'oscilloscope' | 'obsidian' | 'parchment',
  scheme: ResolvedColorScheme,
): ThemeSemanticTokens {
  const ref = (suffix: string): string => `var(--vt-${themeKey}-${scheme}-${suffix})`;
  return {
    surfaceCanvas: ref('surface-canvas'),
    surfacePanel: ref('surface-panel'),
    surfaceElevated: ref('surface-elevated'),
    fgPrimary: ref('fg-primary'),
    fgSecondary: ref('fg-secondary'),
    fgMuted: ref('fg-muted'),
    borderSubtle: ref('border-subtle'),
    borderStrong: ref('border-strong'),
    accentPrimary: ref('accent-primary'),
    accentForeground: ref('accent-foreground'),
    bubbleUserBg: ref('bubble-user-bg'),
    bubbleUserFg: ref('bubble-user-fg'),
    bubbleActorBg: ref('bubble-actor-bg'),
    bubbleActorFg: ref('bubble-actor-fg'),
    narrationBg: ref('narration-bg'),
    narrationFg: ref('narration-fg'),
    lanePinnedAccent: ref('lane-pinned-accent'),
    laneLedgerAccent: ref('lane-ledger-accent'),
    laneEphemeralAccent: ref('lane-ephemeral-accent'),
    statusSuccess: ref('status-success'),
    statusWarning: ref('status-warning'),
    statusDanger: ref('status-danger'),
  };
}

export const OSCILLOSCOPE_PRESET: ThemePresetDefinition = {
  id: OSCILLOSCOPE_THEME_ID,
  labelMessageId: 'theme-preset-oscilloscope',
  radiusBase: '0.5rem',
  schemes: {
    light: buildBuiltInTokens('oscilloscope', 'light'),
    dark: buildBuiltInTokens('oscilloscope', 'dark'),
  },
};

export const OBSIDIAN_PRESET: ThemePresetDefinition = {
  id: OBSIDIAN_THEME_ID,
  labelMessageId: 'theme-preset-obsidian',
  radiusBase: '0.625rem',
  schemes: {
    light: buildBuiltInTokens('obsidian', 'light'),
    dark: buildBuiltInTokens('obsidian', 'dark'),
  },
};

export const PARCHMENT_PRESET: ThemePresetDefinition = {
  id: PARCHMENT_THEME_ID,
  labelMessageId: 'theme-preset-parchment',
  radiusBase: '0.5rem',
  schemes: {
    light: buildBuiltInTokens('parchment', 'light'),
    dark: buildBuiltInTokens('parchment', 'dark'),
  },
};

export const DEFAULT_THEME_PRESETS: readonly ThemePresetDefinition[] = [
  OSCILLOSCOPE_PRESET,
  OBSIDIAN_PRESET,
  PARCHMENT_PRESET,
];
