import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store';
import type { ThemeSnapshot, ThemeTokenOverrides } from '@deepseek-ai/dsh-client-ui-theme/client';
import { DomainError, type ThemeId } from '@virtualism/shared';
import { createObservableStore } from './store.ts';
import {
  BUILT_IN_THEME_IDS,
  type ColorSchemePreference,
  DEFAULT_THEME_ID,
  DEFAULT_THEME_PRESETS,
  DSW_ALIAS_TOKEN_BRIDGE,
  type ResolvedColorScheme,
  THEME_SEMANTIC_TOKEN_CSS_VARS,
  THEME_SEMANTIC_TOKEN_ENTRIES,
  type ThemePresetDefinition,
} from './theme/registry.ts';

export {
  BUILT_IN_THEME_IDS,
  type ColorSchemePreference,
  DEFAULT_THEME_ID,
  DEFAULT_THEME_PRESETS,
  DSW_ALIAS_TOKEN_BRIDGE,
  OBSIDIAN_PRESET,
  OBSIDIAN_THEME_ID,
  OSCILLOSCOPE_PRESET,
  OSCILLOSCOPE_THEME_ID,
  PARCHMENT_PRESET,
  PARCHMENT_THEME_ID,
  type ResolvedColorScheme,
  THEME_SEMANTIC_TOKEN_CSS_VARS,
  THEME_SEMANTIC_TOKEN_ENTRIES,
  type ThemePresetDefinition,
  type ThemeSemanticTokens,
} from './theme/registry.ts';

export const VIRTUALISM_THEME_OVERRIDE_SOURCE = 'virtualism-theme' as const;
const THEME_STORAGE_KEY = 'virtualism.theme.preset.v2';
const SCHEME_STORAGE_KEY = 'virtualism.theme.scheme';

export interface TavernThemeSnapshot {
  readonly activeThemeId: ThemeId;
  readonly preference: ColorSchemePreference;
  readonly resolvedScheme: ResolvedColorScheme;
  readonly presets: ReadonlyArray<ThemePresetDefinition>;
}

export interface TavernThemeService extends ObservableSnapshot<TavernThemeSnapshot> {
  setTheme(id: ThemeId): void;
  setColorSchemePreference(pref: ColorSchemePreference): void;
  registerThemePreset(preset: Readonly<ThemePresetDefinition>): () => void;
}

export interface DshThemeBridge {
  getTheme(): Pick<ThemeSnapshot, 'preference' | 'active'>;
  setTheme(id: string): void;
  overrideTokens(source: string, tokens: ThemeTokenOverrides): () => void;
  subscribe?(
    listener: (snapshot: Pick<ThemeSnapshot, 'preference' | 'active'>) => void,
  ): () => void;
}

export interface CreateTavernThemeOptions {
  readonly initialThemeId?: ThemeId;
  readonly initialPreference?: ColorSchemePreference;
  readonly dshTheme?: DshThemeBridge;
  readonly targetDocument?: Document;
  readonly matchMedia?: (query: string) => MediaQueryList;
  readonly storage?: Pick<Storage, 'getItem' | 'setItem'>;
}

export interface TavernThemeController {
  readonly service: TavernThemeService;
  dispose(): void;
}

function normalizeColorSchemePreference(raw: string | null | undefined): ColorSchemePreference {
  if (raw === 'light' || raw === 'dark' || raw === 'system') {
    return raw;
  }
  return 'system';
}

function buildDshAliasOverrides(preset: ThemePresetDefinition): ThemeTokenOverrides {
  const overrides: ThemeTokenOverrides = {};
  for (const [dswVar, tokenKey] of Object.entries(DSW_ALIAS_TOKEN_BRIDGE)) {
    overrides[dswVar] = {
      light: preset.schemes.light[tokenKey],
      dark: preset.schemes.dark[tokenKey],
    };
  }
  return overrides;
}

/**
 * Two-dimensional orthogonal theme & light/dark color-scheme state machine.
 * Syncs `data-vt-theme` / `data-vt-scheme` DOM attributes, bridges `ctx.theme`,
 * and supports reversible runtime theme plugin registration.
 */
export function createTavernThemeService(
  options?: Readonly<CreateTavernThemeOptions>,
): TavernThemeController {
  const doc = options?.targetDocument ?? (typeof document !== 'undefined' ? document : undefined);
  const storage =
    options?.storage ??
    (typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : undefined);
  const matchMediaFn =
    options?.matchMedia ??
    (typeof globalThis.matchMedia === 'function'
      ? globalThis.matchMedia.bind(globalThis)
      : undefined);

  const darkMediaQuery = matchMediaFn?.('(prefers-color-scheme: dark)');

  const resolveSystemScheme = (): ResolvedColorScheme => {
    if (options?.dshTheme !== undefined) {
      return options.dshTheme.getTheme().active.colorScheme;
    }
    return darkMediaQuery?.matches ? 'dark' : 'light';
  };

  const resolveScheme = (pref: ColorSchemePreference): ResolvedColorScheme => {
    if (pref === 'light' || pref === 'dark') {
      return pref;
    }
    return resolveSystemScheme();
  };

  const presets: ThemePresetDefinition[] = [...DEFAULT_THEME_PRESETS];

  const readStoredThemeId = (): ThemeId => {
    if (options?.initialThemeId !== undefined) {
      return options.initialThemeId;
    }
    try {
      const saved = storage?.getItem(THEME_STORAGE_KEY);
      if (saved !== null && saved !== undefined) {
        const matched = presets.find((p) => p.id === saved);
        if (matched !== undefined) {
          return matched.id;
        }
      }
    } catch {
      // Storage access can be blocked in restricted browser contexts; fall back to default preset.
    }
    return DEFAULT_THEME_ID;
  };

  const readInitialPreference = (): ColorSchemePreference => {
    if (options?.initialPreference !== undefined) {
      return options.initialPreference;
    }
    if (options?.dshTheme !== undefined) {
      const dshPref = options.dshTheme.getTheme().preference;
      if (dshPref === 'light' || dshPref === 'dark' || dshPref === 'system') {
        return dshPref;
      }
    }
    try {
      const saved = storage?.getItem(SCHEME_STORAGE_KEY);
      if (saved !== null && saved !== undefined) {
        return normalizeColorSchemePreference(saved);
      }
    } catch {
      // Storage access can be blocked in restricted browser contexts; fall back to system scheme.
    }
    return 'system';
  };

  const initialThemeId = readStoredThemeId();
  const initialPreference = readInitialPreference();

  const store = createObservableStore<TavernThemeSnapshot>({
    activeThemeId: initialThemeId,
    preference: initialPreference,
    resolvedScheme: resolveScheme(initialPreference),
    presets: [...presets],
  });

  let disposeDshOverride: (() => void) | undefined;
  let overriddenPreset: ThemePresetDefinition | undefined;
  let isSyncingDsh = false;
  let appliedDynamicVars = false;

  const findPreset = (id: ThemeId): ThemePresetDefinition | undefined =>
    presets.find((preset) => preset.id === id);

  const applyDomAttributes = (snapshot: TavernThemeSnapshot): void => {
    const activePreset = findPreset(snapshot.activeThemeId);
    if (doc !== undefined) {
      const targets = [doc.documentElement, doc.body].filter(
        (el): el is HTMLElement => el !== null && el !== undefined,
      );
      for (const el of targets) {
        el.setAttribute('data-vt-theme', snapshot.activeThemeId);
        el.setAttribute('data-vt-scheme', snapshot.resolvedScheme);
      }

      const rootStyle = doc.documentElement?.style;
      if (rootStyle !== undefined) {
        if (activePreset !== undefined && !BUILT_IN_THEME_IDS.has(activePreset.id)) {
          const tokens = activePreset.schemes[snapshot.resolvedScheme];
          rootStyle.setProperty('--vt-radius-base', activePreset.radiusBase);
          for (const [tokenKey, cssVar] of THEME_SEMANTIC_TOKEN_ENTRIES) {
            rootStyle.setProperty(cssVar, tokens[tokenKey]);
          }
          appliedDynamicVars = true;
        } else if (appliedDynamicVars) {
          rootStyle.removeProperty('--vt-radius-base');
          for (const cssVar of Object.values(THEME_SEMANTIC_TOKEN_CSS_VARS)) {
            rootStyle.removeProperty(cssVar);
          }
          appliedDynamicVars = false;
        }
      }
    }

    if (
      options?.dshTheme !== undefined &&
      activePreset !== undefined &&
      overriddenPreset !== activePreset
    ) {
      const prevSyncing = isSyncingDsh;
      isSyncingDsh = true;
      try {
        disposeDshOverride?.();
        disposeDshOverride = undefined;
        overriddenPreset = undefined;
        disposeDshOverride = options.dshTheme.overrideTokens(
          VIRTUALISM_THEME_OVERRIDE_SOURCE,
          buildDshAliasOverrides(activePreset),
        );
        overriddenPreset = activePreset;
      } finally {
        isSyncingDsh = prevSyncing;
      }
    }
  };

  const syncPreferenceToDsh = (pref: ColorSchemePreference): void => {
    if (options?.dshTheme === undefined || isSyncingDsh) {
      return;
    }
    const currentDshPref = options.dshTheme.getTheme().preference;
    if (currentDshPref === pref) {
      return;
    }
    const prevSyncing = isSyncingDsh;
    isSyncingDsh = true;
    try {
      options.dshTheme.setTheme(pref);
    } finally {
      isSyncingDsh = prevSyncing;
    }
  };

  const publish = (next: TavernThemeSnapshot): void => {
    const prev = store.getSnapshot();
    const presetsUnchanged =
      prev.presets.length === next.presets.length &&
      prev.presets.every((item, idx) => item === next.presets[idx]);
    if (
      prev.activeThemeId === next.activeThemeId &&
      prev.preference === next.preference &&
      prev.resolvedScheme === next.resolvedScheme &&
      presetsUnchanged
    ) {
      return;
    }
    store.set(next);
    applyDomAttributes(next);
  };

  // Apply initial DOM attributes & DSH token overrides immediately on construction.
  applyDomAttributes(store.getSnapshot());

  const handleMediaChange = (): void => {
    const current = store.getSnapshot();
    if (current.preference !== 'system') {
      return;
    }
    const nextResolved = resolveScheme('system');
    if (nextResolved !== current.resolvedScheme) {
      publish({ ...current, resolvedScheme: nextResolved });
    }
  };

  if (darkMediaQuery !== undefined && typeof darkMediaQuery.addEventListener === 'function') {
    darkMediaQuery.addEventListener('change', handleMediaChange);
  }

  const unsubscribeDsh = options?.dshTheme?.subscribe?.((dshSnapshot) => {
    if (isSyncingDsh) {
      return;
    }
    const current = store.getSnapshot();
    const nextPref = normalizeColorSchemePreference(dshSnapshot.preference);
    const nextResolved = dshSnapshot.active.colorScheme;
    if (nextPref !== current.preference || nextResolved !== current.resolvedScheme) {
      publish({
        ...current,
        preference: nextPref,
        resolvedScheme: nextResolved,
      });
    }
  });

  const service: TavernThemeService = {
    getSnapshot(): TavernThemeSnapshot {
      return store.getSnapshot();
    },

    subscribe(listener: () => void): () => void {
      return store.subscribe(listener);
    },

    setTheme(id: ThemeId): void {
      if (findPreset(id) === undefined) {
        throw new DomainError('UNKNOWN_THEME_PRESET', `Theme preset "${id}" is not registered`);
      }
      const current = store.getSnapshot();
      if (current.activeThemeId === id) {
        return;
      }
      try {
        storage?.setItem(THEME_STORAGE_KEY, id);
      } catch {
        // Ignore storage write errors in restricted browsing contexts.
      }
      publish({
        ...current,
        activeThemeId: id,
      });
    },

    setColorSchemePreference(pref: ColorSchemePreference): void {
      try {
        storage?.setItem(SCHEME_STORAGE_KEY, pref);
      } catch {
        // Ignore storage write errors in restricted browsing contexts.
      }
      syncPreferenceToDsh(pref);
      const current = store.getSnapshot();
      const nextResolved = resolveScheme(pref);
      publish({
        ...current,
        preference: pref,
        resolvedScheme: nextResolved,
      });
    },

    registerThemePreset(preset: Readonly<ThemePresetDefinition>): () => void {
      if (findPreset(preset.id) !== undefined) {
        throw new DomainError(
          'DUPLICATE_THEME_PRESET',
          `Theme preset "${preset.id}" is already registered`,
        );
      }
      const frozenPreset: ThemePresetDefinition = {
        id: preset.id,
        labelMessageId: preset.labelMessageId,
        radiusBase: preset.radiusBase,
        schemes: {
          light: { ...preset.schemes.light },
          dark: { ...preset.schemes.dark },
        },
      };
      presets.push(frozenPreset);
      const current = store.getSnapshot();
      publish({
        ...current,
        presets: [...presets],
      });

      let disposed = false;
      return () => {
        if (disposed) {
          return;
        }
        disposed = true;
        const idx = presets.findIndex((item) => item.id === frozenPreset.id);
        if (idx !== -1) {
          presets.splice(idx, 1);
        }
        const latest = store.getSnapshot();
        const nextActiveId =
          latest.activeThemeId === frozenPreset.id ? DEFAULT_THEME_ID : latest.activeThemeId;
        publish({
          ...latest,
          activeThemeId: nextActiveId,
          presets: [...presets],
        });
      };
    },
  };

  return {
    service,
    dispose(): void {
      unsubscribeDsh?.();
      disposeDshOverride?.();
      disposeDshOverride = undefined;
      overriddenPreset = undefined;
      if (
        darkMediaQuery !== undefined &&
        typeof darkMediaQuery.removeEventListener === 'function'
      ) {
        darkMediaQuery.removeEventListener('change', handleMediaChange);
      }
      if (appliedDynamicVars && doc?.documentElement?.style !== undefined) {
        doc.documentElement.style.removeProperty('--vt-radius-base');
        for (const cssVar of Object.values(THEME_SEMANTIC_TOKEN_CSS_VARS)) {
          doc.documentElement.style.removeProperty(cssVar);
        }
        appliedDynamicVars = false;
      }
    },
  };
}
