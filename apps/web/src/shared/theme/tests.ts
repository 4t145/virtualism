import { parseThemeId } from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import {
  createTavernThemeService,
  type DshThemeBridge,
  OBSIDIAN_THEME_ID,
  PARCHMENT_THEME_ID,
  type ThemePresetDefinition,
  type ThemeSemanticTokens,
  VIRTUALISM_THEME_OVERRIDE_SOURCE,
} from '../theme.ts';

function createFakeTokens(prefix: string): ThemeSemanticTokens {
  return {
    surfaceCanvas: `var(--test-${prefix}-canvas)`,
    surfacePanel: `var(--test-${prefix}-panel)`,
    surfaceElevated: `var(--test-${prefix}-elevated)`,
    fgPrimary: `var(--test-${prefix}-fg1)`,
    fgSecondary: `var(--test-${prefix}-fg2)`,
    fgMuted: `var(--test-${prefix}-fg3)`,
    borderSubtle: `var(--test-${prefix}-b1)`,
    borderStrong: `var(--test-${prefix}-b2)`,
    accentPrimary: `var(--test-${prefix}-acc)`,
    accentForeground: `var(--test-${prefix}-accfg)`,
    bubbleUserBg: `var(--test-${prefix}-ubg)`,
    bubbleUserFg: `var(--test-${prefix}-ufg)`,
    bubbleActorBg: `var(--test-${prefix}-abg)`,
    bubbleActorFg: `var(--test-${prefix}-afg)`,
    narrationBg: `var(--test-${prefix}-nbg)`,
    narrationFg: `var(--test-${prefix}-nfg)`,
    lanePinnedAccent: `var(--test-${prefix}-lp)`,
    laneLedgerAccent: `var(--test-${prefix}-ll)`,
    laneEphemeralAccent: `var(--test-${prefix}-le)`,
    statusSuccess: `var(--test-${prefix}-ok)`,
    statusWarning: `var(--test-${prefix}-warn)`,
    statusDanger: `var(--test-${prefix}-err)`,
  };
}

function createFakeDshTheme(initialPref: 'light' | 'dark' | 'system' = 'dark') {
  let preference: 'light' | 'dark' | 'system' = initialPref;
  let colorScheme: 'light' | 'dark' = initialPref === 'light' ? 'light' : 'dark';
  const listeners = new Set<
    (snapshot: {
      preference: 'light' | 'dark' | 'system';
      active: { id: string; colorScheme: 'light' | 'dark'; tokens: Record<string, string> };
    }) => void
  >();
  const setThemeCalls: string[] = [];
  const overrideCalls: Array<{
    source: string;
    tokens: Record<string, { light: string; dark: string }>;
  }> = [];
  let overrideDisposedCount = 0;

  const getTheme = () => ({
    preference,
    active: { id: colorScheme, colorScheme, tokens: {} },
  });

  const emit = () => {
    const snap = getTheme();
    for (const fn of listeners) {
      fn(snap);
    }
  };

  const bridge: DshThemeBridge = {
    getTheme,
    setTheme(id: string) {
      setThemeCalls.push(id);
      if (id === 'light' || id === 'dark' || id === 'system') {
        preference = id;
        if (id !== 'system') {
          colorScheme = id;
        }
        emit();
      }
    },
    overrideTokens(source, tokens) {
      overrideCalls.push({ source, tokens });
      return () => {
        overrideDisposedCount += 1;
      };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };

  return {
    bridge,
    setThemeCalls,
    overrideCalls,
    getOverrideDisposedCount: () => overrideDisposedCount,
    triggerExternalScheme(nextPref: 'light' | 'dark' | 'system', nextScheme: 'light' | 'dark') {
      preference = nextPref;
      colorScheme = nextScheme;
      emit();
    },
  };
}

describe('shared/theme', () => {
  it('switches themes and light/dark preferences orthogonally while syncing ctx.theme', () => {
    const fakeDsh = createFakeDshTheme('dark');
    const controller = createTavernThemeService({
      initialThemeId: OBSIDIAN_THEME_ID,
      dshTheme: fakeDsh.bridge,
    });

    expect(controller.service.getSnapshot().activeThemeId).toBe(OBSIDIAN_THEME_ID);
    expect(controller.service.getSnapshot().preference).toBe('dark');
    expect(controller.service.getSnapshot().resolvedScheme).toBe('dark');
    expect(fakeDsh.overrideCalls).toHaveLength(1);
    expect(fakeDsh.overrideCalls[0]?.source).toBe(VIRTUALISM_THEME_OVERRIDE_SOURCE);

    controller.service.setTheme(PARCHMENT_THEME_ID);
    expect(controller.service.getSnapshot().activeThemeId).toBe(PARCHMENT_THEME_ID);
    expect(fakeDsh.overrideCalls).toHaveLength(2);
    expect(fakeDsh.overrideCalls[1]?.tokens['--dsw-alias-bg-base']).toEqual({
      light: 'var(--vt-parchment-light-surface-canvas)',
      dark: 'var(--vt-parchment-dark-surface-canvas)',
    });

    controller.service.setColorSchemePreference('light');
    expect(controller.service.getSnapshot().resolvedScheme).toBe('light');
    expect(fakeDsh.setThemeCalls).toEqual(['light']);

    // External DSH theme change syncs back without reentrant ping-pong.
    fakeDsh.triggerExternalScheme('system', 'dark');
    expect(controller.service.getSnapshot().preference).toBe('system');
    expect(controller.service.getSnapshot().resolvedScheme).toBe('dark');
    expect(fakeDsh.setThemeCalls).toEqual(['light']);

    controller.dispose();
    expect(fakeDsh.getOverrideDisposedCount()).toBeGreaterThanOrEqual(2);
  });

  it('registers dynamic plugin theme presets and safely resets active theme on disposal', () => {
    const controller = createTavernThemeService({
      initialThemeId: OBSIDIAN_THEME_ID,
      initialPreference: 'light',
    });

    const cyberId = parseThemeId('cyber-neon');
    const cyberPreset: ThemePresetDefinition = {
      id: cyberId,
      labelMessageId: 'theme-preset-cyber-neon',
      radiusBase: '0.25rem',
      schemes: {
        light: createFakeTokens('cyber-light'),
        dark: createFakeTokens('cyber-dark'),
      },
    };

    const disposePreset = controller.service.registerThemePreset(cyberPreset);
    expect(controller.service.getSnapshot().presets.map((p) => p.id)).toContain(cyberId);

    // Duplicate registration is rejected.
    expect(() => controller.service.registerThemePreset(cyberPreset)).toThrow(/already registered/);

    controller.service.setTheme(cyberId);
    expect(controller.service.getSnapshot().activeThemeId).toBe(cyberId);

    // Unmounting the theme plugin falls back to obsidian cleanly.
    disposePreset();
    expect(controller.service.getSnapshot().activeThemeId).toBe(OBSIDIAN_THEME_ID);
    expect(controller.service.getSnapshot().presets.map((p) => p.id)).not.toContain(cyberId);

    controller.dispose();
  });
});
