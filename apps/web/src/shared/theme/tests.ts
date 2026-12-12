import { parseThemeId } from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import {
  createTavernThemeService,
  DEFAULT_THEME_ID,
  type DshThemeBridge,
  OBSIDIAN_THEME_ID,
  OSCILLOSCOPE_THEME_ID,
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
  it('defaults to parchment, lists all built-in themes in order, and switches themes and light/dark preferences orthogonally while syncing ctx.theme', () => {
    const fakeDsh = createFakeDshTheme('dark');
    const storageMap = new Map<string, string>([
      ['virtualism.theme.preset', 'obsidian'],
      ['virtualism.theme.preset.v2', 'oscilloscope'],
    ]);
    const storage: Pick<Storage, 'getItem' | 'setItem'> = {
      getItem: (key) => storageMap.get(key) ?? null,
      setItem: (key, value) => {
        storageMap.set(key, value);
      },
    };
    const controller = createTavernThemeService({
      dshTheme: fakeDsh.bridge,
      storage,
    });

    expect(DEFAULT_THEME_ID).toBe(PARCHMENT_THEME_ID);
    expect(controller.service.getSnapshot().activeThemeId).toBe(PARCHMENT_THEME_ID);
    expect(controller.service.getSnapshot().presets.map((p) => p.id)).toEqual([
      PARCHMENT_THEME_ID,
      OBSIDIAN_THEME_ID,
      OSCILLOSCOPE_THEME_ID,
    ]);
    expect(controller.service.getSnapshot().preference).toBe('dark');
    expect(controller.service.getSnapshot().resolvedScheme).toBe('dark');
    expect(fakeDsh.overrideCalls).toHaveLength(1);
    expect(fakeDsh.overrideCalls[0]?.source).toBe(VIRTUALISM_THEME_OVERRIDE_SOURCE);
    expect(fakeDsh.overrideCalls[0]?.tokens['--dsw-alias-bg-base']).toEqual({
      light: 'var(--vt-parchment-light-surface-canvas)',
      dark: 'var(--vt-parchment-dark-surface-canvas)',
    });

    controller.service.setTheme(OBSIDIAN_THEME_ID);
    expect(controller.service.getSnapshot().activeThemeId).toBe(OBSIDIAN_THEME_ID);
    expect(fakeDsh.overrideCalls).toHaveLength(2);
    expect(fakeDsh.overrideCalls[1]?.tokens['--dsw-alias-bg-base']).toEqual({
      light: 'var(--vt-obsidian-light-surface-canvas)',
      dark: 'var(--vt-obsidian-dark-surface-canvas)',
    });

    controller.service.setTheme(OSCILLOSCOPE_THEME_ID);
    expect(controller.service.getSnapshot().activeThemeId).toBe(OSCILLOSCOPE_THEME_ID);
    expect(fakeDsh.overrideCalls).toHaveLength(3);
    expect(fakeDsh.overrideCalls[2]?.tokens['--dsw-alias-bg-base']).toEqual({
      light: 'var(--vt-oscilloscope-light-surface-canvas)',
      dark: 'var(--vt-oscilloscope-dark-surface-canvas)',
    });

    controller.service.setTheme(PARCHMENT_THEME_ID);
    expect(controller.service.getSnapshot().activeThemeId).toBe(PARCHMENT_THEME_ID);
    expect(fakeDsh.overrideCalls).toHaveLength(4);
    expect(fakeDsh.overrideCalls[3]?.tokens['--dsw-alias-bg-base']).toEqual({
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
    expect(fakeDsh.getOverrideDisposedCount()).toBeGreaterThanOrEqual(4);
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

    // Unmounting the theme plugin falls back to DEFAULT_THEME_ID (parchment) cleanly.
    disposePreset();
    expect(controller.service.getSnapshot().activeThemeId).toBe(DEFAULT_THEME_ID);
    expect(controller.service.getSnapshot().activeThemeId).toBe(PARCHMENT_THEME_ID);
    expect(controller.service.getSnapshot().presets.map((p) => p.id)).not.toContain(cyberId);

    controller.dispose();
  });

  it('prevents re-entrant theme/change rollback and resolves system scheme accurately with synchronous DSH ThemeRuntime notifications', () => {
    const osColorScheme: 'light' | 'dark' = 'light';
    let preference: 'light' | 'dark' | 'system' = 'system';
    let activeColorScheme: 'light' | 'dark' = osColorScheme;
    const listeners = new Set<
      (snapshot: {
        preference: 'light' | 'dark' | 'system';
        active: { id: string; colorScheme: 'light' | 'dark'; tokens: Record<string, string> };
      }) => void
    >();
    const setThemeCalls: string[] = [];
    const overrideCalls: string[] = [];
    let overrideDisposedCount = 0;

    const getTheme = () => ({
      preference,
      active: { id: activeColorScheme, colorScheme: activeColorScheme, tokens: {} },
    });

    const emit = () => {
      const snap = getTheme();
      for (const listener of listeners) {
        listener(snap);
      }
    };

    // Mirrors real @deepseek-ai/dsh-client-ui-theme ThemeRuntime:
    // setTheme(), overrideTokens(), and the override disposer all synchronously publish theme/change.
    const realisticDshBridge: DshThemeBridge = {
      getTheme,
      setTheme(id: string) {
        setThemeCalls.push(id);
        if (id === 'light' || id === 'dark' || id === 'system') {
          preference = id;
          activeColorScheme = id === 'system' ? osColorScheme : id;
          emit();
        }
      },
      overrideTokens(source) {
        overrideCalls.push(source);
        emit();
        let disposed = false;
        return () => {
          if (disposed) {
            return;
          }
          disposed = true;
          overrideDisposedCount += 1;
          emit();
        };
      },
      subscribe(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    };

    const controller = createTavernThemeService({
      initialThemeId: OBSIDIAN_THEME_ID,
      dshTheme: realisticDshBridge,
    });

    expect(controller.service.getSnapshot().activeThemeId).toBe(OBSIDIAN_THEME_ID);
    expect(controller.service.getSnapshot().preference).toBe('system');
    expect(controller.service.getSnapshot().resolvedScheme).toBe('light');
    expect(overrideCalls).toHaveLength(1);

    // system (OS light) -> light
    controller.service.setColorSchemePreference('light');
    expect(controller.service.getSnapshot().preference).toBe('light');
    expect(controller.service.getSnapshot().resolvedScheme).toBe('light');
    expect(realisticDshBridge.getTheme().preference).toBe('light');
    expect(realisticDshBridge.getTheme().active.colorScheme).toBe('light');
    expect(overrideCalls).toHaveLength(1);

    // light -> dark (must NOT roll back to light via synchronous theme/change)
    controller.service.setColorSchemePreference('dark');
    expect(controller.service.getSnapshot().preference).toBe('dark');
    expect(controller.service.getSnapshot().resolvedScheme).toBe('dark');
    expect(realisticDshBridge.getTheme().preference).toBe('dark');
    expect(realisticDshBridge.getTheme().active.colorScheme).toBe('dark');
    expect(overrideCalls).toHaveLength(1);

    // dark -> system (must call dshTheme.setTheme('system') FIRST so OS light resolves back to light!)
    controller.service.setColorSchemePreference('system');
    expect(controller.service.getSnapshot().preference).toBe('system');
    expect(controller.service.getSnapshot().resolvedScheme).toBe('light');
    expect(realisticDshBridge.getTheme().preference).toBe('system');
    expect(realisticDshBridge.getTheme().active.colorScheme).toBe('light');
    expect(overrideCalls).toHaveLength(1);

    // Switching theme preset re-applies overrideTokens once while staying guarded against rollback.
    controller.service.setTheme(PARCHMENT_THEME_ID);
    expect(controller.service.getSnapshot().activeThemeId).toBe(PARCHMENT_THEME_ID);
    expect(controller.service.getSnapshot().preference).toBe('system');
    expect(controller.service.getSnapshot().resolvedScheme).toBe('light');
    expect(overrideCalls).toHaveLength(2);
    expect(overrideDisposedCount).toBe(1);
    expect(setThemeCalls).toEqual(['light', 'dark', 'system']);

    controller.dispose();
    expect(overrideDisposedCount).toBe(2);
  });
});
