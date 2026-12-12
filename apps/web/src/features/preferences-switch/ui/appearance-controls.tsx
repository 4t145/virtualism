import { useLocalization } from '@fluent/react';
import { Check, Globe, Monitor, Moon, Palette, Sun } from 'lucide-react';
import type { CSSProperties } from 'react';
import { formatFluentMessage, type SupportedLocale } from '../../../shared/i18n.ts';
import {
  BUILT_IN_THEME_IDS,
  type ColorSchemePreference,
  OBSIDIAN_THEME_ID,
  PARCHMENT_THEME_ID,
  type ResolvedColorScheme,
  THEME_SEMANTIC_TOKEN_ENTRIES,
  type ThemePresetDefinition,
} from '../../../shared/theme.ts';
import {
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  cn,
  useTavernI18nState,
  useTavernThemeState,
} from '../../../shared/ui.ts';

export interface AppearanceControlsProps {
  readonly className?: string;
}

interface DynamicThemePreviewStyle extends CSSProperties {
  [key: `--vt-${string}`]: string | undefined;
}

function buildDynamicPresetPreviewStyle(
  preset: ThemePresetDefinition | undefined,
  scheme: ResolvedColorScheme,
): DynamicThemePreviewStyle | undefined {
  if (preset === undefined || BUILT_IN_THEME_IDS.has(preset.id)) {
    return undefined;
  }
  const tokens = preset.schemes[scheme];
  const vars: DynamicThemePreviewStyle = {
    '--vt-radius-base': preset.radiusBase,
  };
  for (const [tokenKey, cssVar] of THEME_SEMANTIC_TOKEN_ENTRIES) {
    vars[cssVar] = tokens[tokenKey];
  }
  return vars;
}

function resolveThemeDescriptionId(preset: ThemePresetDefinition): string {
  if (preset.id === OBSIDIAN_THEME_ID) {
    return 'prefs-theme-desc-obsidian';
  }
  if (preset.id === PARCHMENT_THEME_ID) {
    return 'prefs-theme-desc-parchment';
  }
  return 'prefs-theme-desc-custom';
}

function resolveLocaleDisplayName(locale: string): string {
  try {
    const formatter = new Intl.DisplayNames([locale], { type: 'language' });
    return formatter.of(locale) ?? locale;
  } catch {
    return locale;
  }
}

interface SelectionIndicatorProps {
  readonly active: boolean;
}

function SelectionIndicator({ active }: SelectionIndicatorProps) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors',
        active
          ? 'border-accent-primary bg-accent-primary text-accent-foreground'
          : 'border-border-strong bg-surface-canvas text-transparent',
      )}
    >
      <Check className="h-3 w-3 stroke-[2.5]" />
    </span>
  );
}

interface ThemeMiniPreviewProps {
  readonly preset: ThemePresetDefinition;
  readonly scheme: ResolvedColorScheme;
}

function ThemeMiniPreview({ preset, scheme }: ThemeMiniPreviewProps) {
  return (
    <div
      data-vt-theme={preset.id}
      data-vt-scheme={scheme}
      style={buildDynamicPresetPreviewStyle(preset, scheme)}
      aria-hidden="true"
      className="overflow-hidden rounded-lg border border-border-subtle bg-surface-canvas p-2.5 shadow-inner"
    >
      <div className="flex items-center justify-between rounded-md border border-border-subtle bg-surface-panel px-2 py-1">
        <div className="flex items-center gap-1">
          <span className="h-2 w-2 rounded-full bg-accent-primary" />
          <span className="h-2 w-2 rounded-full bg-lane-ledger" />
          <span className="h-2 w-2 rounded-full bg-lane-ephemeral" />
        </div>
        <span className="h-1.5 w-8 rounded-full bg-fg-muted/45" />
      </div>

      <div className="mt-2 space-y-1.5">
        <div className="rounded bg-narration px-2 py-1">
          <div className="h-1.5 w-3/4 rounded-full bg-narration-fg/45" />
        </div>
        <div className="w-4/5 rounded-md border border-border-subtle bg-bubble-actor px-2 py-1.5">
          <div className="h-1.5 w-2/3 rounded-full bg-bubble-actor-fg/70" />
          <div className="mt-1 h-1.5 w-1/2 rounded-full bg-fg-muted/45" />
        </div>
        <div className="ml-auto w-3/5 rounded-md bg-bubble-user px-2 py-1.5">
          <div className="h-1.5 w-4/5 rounded-full bg-bubble-user-fg/85" />
        </div>
      </div>
    </div>
  );
}

interface SchemeMiniPreviewProps {
  readonly themeId: string;
  readonly activePreset: ThemePresetDefinition | undefined;
  readonly mode: ColorSchemePreference;
}

function SchemeMiniPreview({ themeId, activePreset, mode }: SchemeMiniPreviewProps) {
  const renderHalf = (scheme: ResolvedColorScheme, compact: boolean) => (
    <div
      data-vt-theme={themeId}
      data-vt-scheme={scheme}
      style={buildDynamicPresetPreviewStyle(activePreset, scheme)}
      className={cn(
        'flex flex-1 flex-col justify-between bg-surface-canvas p-2',
        compact && 'min-w-0',
      )}
    >
      <div className="flex items-center gap-1">
        <span className="h-1.5 w-1.5 rounded-full bg-accent-primary" />
        <span className="h-1.5 flex-1 rounded-full bg-surface-panel" />
      </div>
      <div className="mt-2 space-y-1">
        <div className="rounded border border-border-subtle bg-surface-panel p-1.5">
          <div className="h-1.5 w-3/4 rounded-full bg-fg-primary/70" />
          <div className="mt-1 h-1 w-1/2 rounded-full bg-fg-muted/50" />
        </div>
        <div className="ml-auto h-2 w-2/5 rounded bg-accent-primary" />
      </div>
    </div>
  );

  if (mode === 'system') {
    return (
      <div
        aria-hidden="true"
        className="flex h-16 overflow-hidden rounded-lg border border-border-subtle"
      >
        {renderHalf('light', true)}
        <div className="w-px shrink-0 bg-border-strong" />
        {renderHalf('dark', true)}
      </div>
    );
  }

  return (
    <div
      aria-hidden="true"
      className="flex h-16 overflow-hidden rounded-lg border border-border-subtle"
    >
      {renderHalf(mode, false)}
    </div>
  );
}

export function AppearanceControls({ className }: AppearanceControlsProps) {
  const { l10n } = useLocalization();
  const { snapshot: themeSnap, service: themeService } = useTavernThemeState();
  const { snapshot: i18nSnap, service: i18nService } = useTavernI18nState();

  const activePreset = themeSnap.presets.find((preset) => preset.id === themeSnap.activeThemeId);

  const schemeOptions: ReadonlyArray<{
    readonly value: ColorSchemePreference;
    readonly labelId: string;
    readonly descId: string;
    readonly icon: typeof Sun;
  }> = [
    {
      value: 'light',
      labelId: 'prefs-scheme-light',
      descId: 'prefs-scheme-light-desc',
      icon: Sun,
    },
    {
      value: 'dark',
      labelId: 'prefs-scheme-dark',
      descId: 'prefs-scheme-dark-desc',
      icon: Moon,
    },
    {
      value: 'system',
      labelId: 'prefs-scheme-system',
      descId: 'prefs-scheme-system-desc',
      icon: Monitor,
    },
  ];

  const baseLocales: readonly SupportedLocale[] = ['zh-CN', 'en-US'];
  const allLocales: readonly SupportedLocale[] = [
    ...baseLocales,
    ...i18nSnap.availableLocales.filter((loc) => !baseLocales.includes(loc)),
  ];

  const activeLocaleNormalized = i18nSnap.locale.toLowerCase();
  const isLocaleActive = (candidate: string): boolean => {
    const normalizedCandidate = candidate.toLowerCase();
    if (activeLocaleNormalized === normalizedCandidate) {
      return true;
    }
    if (normalizedCandidate === 'zh-cn' && activeLocaleNormalized.startsWith('zh')) {
      return !allLocales.some(
        (loc) => loc.toLowerCase() === activeLocaleNormalized && loc.toLowerCase() !== 'zh-cn',
      );
    }
    if (normalizedCandidate === 'en-us' && activeLocaleNormalized.startsWith('en')) {
      return !allLocales.some(
        (loc) => loc.toLowerCase() === activeLocaleNormalized && loc.toLowerCase() !== 'en-us',
      );
    }
    return false;
  };

  return (
    <div className={cn('min-w-0 space-y-5', className)}>
      {/* 1. Theme Presets Selection Cards */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Palette className="h-4 w-4 shrink-0 text-accent-primary" aria-hidden="true" />
            <CardTitle>{formatFluentMessage(l10n, 'prefs-theme-label')}</CardTitle>
          </div>
          <CardDescription>{formatFluentMessage(l10n, 'prefs-theme-subtitle')}</CardDescription>
        </CardHeader>
        <CardContent>
          <div
            role="radiogroup"
            aria-label={formatFluentMessage(l10n, 'prefs-theme-label')}
            className="grid items-stretch gap-3.5 sm:grid-cols-2"
          >
            {themeSnap.presets.map((preset) => {
              const active = themeSnap.activeThemeId === preset.id;
              return (
                <label
                  key={preset.id}
                  className={cn(
                    'group relative flex h-full min-w-0 flex-col gap-3 rounded-xl border p-3 text-left transition-all cursor-pointer has-[:focus-visible]:outline-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
                    active
                      ? 'border-accent-primary bg-accent-primary/10 ring-1 ring-accent-primary/35 shadow-sm'
                      : 'border-border-subtle bg-surface-canvas hover:border-border-strong hover:bg-surface-elevated/60',
                  )}
                >
                  <input
                    type="radio"
                    name="vt-theme-preset"
                    value={preset.id}
                    checked={active}
                    onChange={() => themeService.setTheme(preset.id)}
                    className="sr-only"
                  />
                  <ThemeMiniPreview preset={preset} scheme={themeSnap.resolvedScheme} />
                  <div className="flex min-w-0 flex-1 items-start justify-between gap-2 px-0.5">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="truncate text-sm font-semibold text-fg-primary">
                        {formatFluentMessage(l10n, preset.labelMessageId)}
                      </div>
                      <p className="text-xs leading-relaxed text-fg-secondary">
                        {formatFluentMessage(l10n, resolveThemeDescriptionId(preset))}
                      </p>
                    </div>
                    <SelectionIndicator active={active} />
                  </div>
                </label>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* 2. Day / Night Color Scheme Selection Cards */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Sun className="h-4 w-4 shrink-0 text-accent-primary" aria-hidden="true" />
            <CardTitle>{formatFluentMessage(l10n, 'prefs-scheme-label')}</CardTitle>
          </div>
          <CardDescription>{formatFluentMessage(l10n, 'prefs-scheme-subtitle')}</CardDescription>
        </CardHeader>
        <CardContent>
          <div
            role="radiogroup"
            aria-label={formatFluentMessage(l10n, 'prefs-scheme-label')}
            className="grid items-stretch gap-3 sm:grid-cols-3"
          >
            {schemeOptions.map((option) => {
              const Icon = option.icon;
              const active = themeSnap.preference === option.value;
              return (
                <label
                  key={option.value}
                  className={cn(
                    'relative flex h-full min-w-0 flex-col gap-3 rounded-xl border p-3 text-left transition-all cursor-pointer has-[:focus-visible]:outline-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
                    active
                      ? 'border-accent-primary bg-accent-primary/10 ring-1 ring-accent-primary/35 shadow-sm'
                      : 'border-border-subtle bg-surface-canvas hover:border-border-strong hover:bg-surface-elevated/60',
                  )}
                >
                  <input
                    type="radio"
                    name="vt-color-scheme"
                    value={option.value}
                    checked={active}
                    onChange={() => themeService.setColorSchemePreference(option.value)}
                    className="sr-only"
                  />
                  <SchemeMiniPreview
                    themeId={themeSnap.activeThemeId}
                    activePreset={activePreset}
                    mode={option.value}
                  />
                  <div className="flex min-w-0 flex-1 items-start justify-between gap-2 px-0.5">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-1.5 text-sm font-semibold text-fg-primary">
                        <Icon
                          className={cn(
                            'h-3.5 w-3.5 shrink-0',
                            active ? 'text-accent-primary' : 'text-fg-secondary',
                          )}
                          aria-hidden="true"
                        />
                        <span className="truncate">
                          {formatFluentMessage(l10n, option.labelId)}
                        </span>
                      </div>
                      <p className="text-xs leading-relaxed text-fg-secondary">
                        {formatFluentMessage(l10n, option.descId)}
                      </p>
                    </div>
                    <SelectionIndicator active={active} />
                  </div>
                </label>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* 3. Interface Language Selection Cards */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Globe className="h-4 w-4 shrink-0 text-accent-primary" aria-hidden="true" />
            <CardTitle>{formatFluentMessage(l10n, 'prefs-locale-label')}</CardTitle>
          </div>
          <CardDescription>{formatFluentMessage(l10n, 'prefs-locale-subtitle')}</CardDescription>
        </CardHeader>
        <CardContent>
          <div
            role="radiogroup"
            aria-label={formatFluentMessage(l10n, 'prefs-locale-label')}
            className="grid items-stretch gap-3 sm:grid-cols-2"
          >
            {allLocales.map((localeCode) => {
              const active = isLocaleActive(localeCode);
              const title =
                localeCode === 'zh-CN'
                  ? formatFluentMessage(l10n, 'prefs-locale-zh-cn')
                  : localeCode === 'en-US'
                    ? formatFluentMessage(l10n, 'prefs-locale-en-us')
                    : resolveLocaleDisplayName(localeCode);
              const description =
                localeCode === 'zh-CN'
                  ? formatFluentMessage(l10n, 'prefs-locale-zh-cn-desc')
                  : localeCode === 'en-US'
                    ? formatFluentMessage(l10n, 'prefs-locale-en-us-desc')
                    : formatFluentMessage(l10n, 'prefs-locale-custom-desc');

              return (
                <label
                  key={localeCode}
                  className={cn(
                    'relative flex h-full min-w-0 items-start justify-between gap-3 rounded-xl border p-3.5 text-left transition-all cursor-pointer has-[:focus-visible]:outline-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
                    active
                      ? 'border-accent-primary bg-accent-primary/10 ring-1 ring-accent-primary/35 shadow-sm'
                      : 'border-border-subtle bg-surface-canvas hover:border-border-strong hover:bg-surface-elevated/60',
                  )}
                >
                  <input
                    type="radio"
                    name="vt-interface-locale"
                    value={localeCode}
                    checked={active}
                    onChange={() => i18nService.setLocale(localeCode)}
                    className="sr-only"
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-fg-primary">{title}</span>
                      <Badge variant={active ? 'accent' : 'muted'} className="font-mono">
                        {localeCode}
                      </Badge>
                    </div>
                    <p className="text-xs leading-relaxed text-fg-secondary">{description}</p>
                  </div>
                  <SelectionIndicator active={active} />
                </label>
              );
            })}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
