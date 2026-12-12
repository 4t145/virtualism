import { type ReactLocalization, useLocalization } from '@fluent/react';
import { Check, Globe, Monitor, Moon, Palette, Search, Sun } from 'lucide-react';
import { type CSSProperties, useState } from 'react';
import {
  formatFluentAttribute,
  formatFluentMessage,
  type SupportedLocale,
} from '../../../shared/i18n.ts';
import {
  BUILT_IN_THEME_IDS,
  type ColorSchemePreference,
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
  Input,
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

function resolveThemePresetLabel(l10n: ReactLocalization, preset: ThemePresetDefinition): string {
  const bundle = l10n.getBundle(preset.labelMessageId);
  const message = bundle?.getMessage(preset.labelMessageId);
  if (bundle === null || message?.value === null || message?.value === undefined) {
    return preset.id;
  }
  return l10n.getString(preset.labelMessageId, undefined, preset.id);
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
        'inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors',
        active
          ? 'border-accent-primary bg-accent-primary text-accent-foreground'
          : 'border-border-strong bg-surface-canvas text-transparent',
      )}
    >
      <Check className="h-2.5 w-2.5 stroke-[2.5]" />
    </span>
  );
}

interface ThemeLivePreviewStripProps {
  readonly activeThemeId: string;
  readonly activePreset: ThemePresetDefinition | undefined;
  readonly activeThemeLabel: string;
  readonly scheme: ResolvedColorScheme;
  readonly schemeLabel: string;
}

function ThemeLivePreviewStrip({
  activeThemeId,
  activePreset,
  activeThemeLabel,
  scheme,
  schemeLabel,
}: ThemeLivePreviewStripProps) {
  const previewThemeId = activePreset?.id ?? activeThemeId;
  return (
    <div
      data-theme-live-preview="true"
      data-vt-theme={previewThemeId}
      data-vt-scheme={scheme}
      style={buildDynamicPresetPreviewStyle(activePreset, scheme)}
      className="flex flex-wrap items-center justify-between gap-2.5 overflow-hidden rounded-lg border border-border-subtle bg-surface-canvas p-2.5"
    >
      <div className="flex min-w-0 items-center gap-2 rounded-md border border-border-subtle bg-surface-panel px-2.5 py-1.5">
        <div className="flex shrink-0 items-center gap-1" aria-hidden="true">
          <span className="h-2 w-2 rounded-full bg-accent-primary" />
          <span className="h-2 w-2 rounded-full bg-lane-ledger" />
          <span className="h-2 w-2 rounded-full bg-lane-ephemeral" />
        </div>
        <span className="truncate text-xs font-medium text-fg-primary">{activeThemeLabel}</span>
        <span className="shrink-0 font-mono text-[10px] text-fg-muted">{schemeLabel}</span>
      </div>

      <div aria-hidden="true" className="flex min-w-[12rem] flex-1 items-center gap-1.5">
        <div className="flex h-7 flex-1 items-center rounded border border-border-subtle bg-narration px-2">
          <span className="h-1.5 w-3/4 rounded-full bg-narration-fg/60" />
        </div>
        <div className="flex h-7 flex-1 flex-col justify-center gap-1 rounded-md border border-border-subtle bg-bubble-actor px-2">
          <span className="h-1.5 w-3/4 rounded-full bg-bubble-actor-fg/75" />
          <span className="h-1 w-1/2 rounded-full bg-fg-muted/45" />
        </div>
        <div className="flex h-7 flex-1 items-center justify-end rounded-md bg-bubble-user px-2">
          <span className="h-1.5 w-3/4 rounded-full bg-bubble-user-fg/85" />
        </div>
        <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-accent-primary">
          <span className="h-2 w-2 rounded-full bg-accent-foreground" />
        </span>
      </div>
    </div>
  );
}

interface ThemeSwatchChipProps {
  readonly preset: ThemePresetDefinition;
  readonly scheme: ResolvedColorScheme;
}

function ThemeSwatchChip({ preset, scheme }: ThemeSwatchChipProps) {
  return (
    <div
      data-vt-theme={preset.id}
      data-vt-scheme={scheme}
      style={buildDynamicPresetPreviewStyle(preset, scheme)}
      aria-hidden="true"
      className="flex h-8 w-11 shrink-0 flex-col justify-between overflow-hidden rounded-md border border-border-strong bg-surface-canvas p-1"
    >
      <div className="flex items-center rounded-[3px] bg-surface-panel px-1 py-0.5">
        <span className="h-1.5 w-full rounded-full bg-fg-primary/80" />
      </div>
      <div className="grid grid-cols-2 gap-1">
        <span className="h-2 rounded-[2px] bg-accent-primary" />
        <span className="h-2 rounded-[2px] bg-bubble-user" />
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
        'flex flex-1 flex-col justify-between bg-surface-canvas p-1.5',
        compact && 'min-w-0',
      )}
    >
      <div className="flex items-center gap-1">
        <span className="h-1.5 w-1.5 rounded-full bg-accent-primary" />
        <span className="h-1 flex-1 rounded-full bg-surface-panel" />
      </div>
      <div className="flex items-center justify-between gap-1.5 rounded border border-border-subtle bg-surface-panel px-1.5 py-1">
        <span className="h-1.5 w-2/3 rounded-full bg-fg-primary/75" />
        <span className="h-2 w-3 rounded-sm bg-accent-primary" />
      </div>
    </div>
  );

  if (mode === 'system') {
    return (
      <div
        aria-hidden="true"
        className="flex h-11 overflow-hidden rounded-md border border-border-subtle"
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
      className="flex h-11 overflow-hidden rounded-md border border-border-subtle"
    >
      {renderHalf(mode, false)}
    </div>
  );
}

export function AppearanceControls({ className }: AppearanceControlsProps) {
  const { l10n } = useLocalization();
  const { snapshot: themeSnap, service: themeService } = useTavernThemeState();
  const { snapshot: i18nSnap, service: i18nService } = useTavernI18nState();
  const [searchQuery, setSearchQuery] = useState('');

  const activePreset = themeSnap.presets.find((preset) => preset.id === themeSnap.activeThemeId);
  const activeThemeLabel =
    activePreset !== undefined
      ? resolveThemePresetLabel(l10n, activePreset)
      : themeSnap.activeThemeId;
  const resolvedSchemeLabel = formatFluentMessage(
    l10n,
    themeSnap.resolvedScheme === 'dark' ? 'prefs-scheme-dark' : 'prefs-scheme-light',
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const presetItems = themeSnap.presets.map((preset) => ({
    preset,
    label: resolveThemePresetLabel(l10n, preset),
  }));
  const filteredPresets =
    normalizedQuery.length === 0
      ? presetItems
      : presetItems.filter(
          ({ preset, label }) =>
            label.toLowerCase().includes(normalizedQuery) ||
            preset.id.toLowerCase().includes(normalizedQuery),
        );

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
    <div className={cn('min-w-0 space-y-4', className)}>
      {/* 1. Scalable Color Theme Picker */}
      <Card data-theme-preset-picker="true">
        <CardHeader className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Palette className="h-4 w-4 shrink-0 text-accent-primary" aria-hidden="true" />
              <CardTitle>{formatFluentMessage(l10n, 'prefs-theme-label')}</CardTitle>
              <Badge variant="muted" className="font-mono">
                {themeSnap.presets.length}
              </Badge>
              <Badge variant="accent">{activeThemeLabel}</Badge>
            </div>
            <div className="relative shrink-0">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted"
                aria-hidden="true"
              />
              <Input
                data-theme-search="true"
                type="search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder={formatFluentAttribute(l10n, 'prefs-theme-search', 'placeholder')}
                aria-label={formatFluentAttribute(l10n, 'prefs-theme-search', 'aria-label')}
                className="h-8 w-44 pl-8 text-xs sm:w-56"
              />
            </div>
          </div>
          <CardDescription>{formatFluentMessage(l10n, 'prefs-theme-subtitle')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <ThemeLivePreviewStrip
            activeThemeId={themeSnap.activeThemeId}
            activePreset={activePreset}
            activeThemeLabel={activeThemeLabel}
            scheme={themeSnap.resolvedScheme}
            schemeLabel={resolvedSchemeLabel}
          />

          {filteredPresets.length === 0 ? (
            <div
              data-theme-search-empty="true"
              className="rounded-lg border border-dashed border-border-subtle bg-surface-canvas px-4 py-6 text-center text-xs text-fg-muted"
            >
              {formatFluentMessage(l10n, 'prefs-theme-search-empty', {
                query: searchQuery.trim(),
              })}
            </div>
          ) : (
            <div className="max-h-72 overflow-y-auto p-0.5">
              <div
                role="radiogroup"
                aria-label={formatFluentMessage(l10n, 'prefs-theme-label')}
                className="grid grid-cols-2 items-stretch gap-2.5 sm:grid-cols-3 lg:grid-cols-4"
              >
                {filteredPresets.map(({ preset, label }) => {
                  const active = themeSnap.activeThemeId === preset.id;
                  return (
                    <label
                      key={preset.id}
                      data-theme-tile={preset.id}
                      className={cn(
                        'group relative flex h-full min-w-0 cursor-pointer items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-all has-[:focus-visible]:outline-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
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
                      <ThemeSwatchChip preset={preset} scheme={themeSnap.resolvedScheme} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-semibold text-fg-primary">
                          {label}
                        </div>
                        <div className="truncate font-mono text-[10px] text-fg-muted">
                          {preset.id}
                        </div>
                      </div>
                      <SelectionIndicator active={active} />
                    </label>
                  );
                })}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 2. Appearance Mode Selection */}
      <Card>
        <CardHeader className="space-y-1">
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
            className="grid items-stretch gap-2.5 sm:grid-cols-3"
          >
            {schemeOptions.map((option) => {
              const Icon = option.icon;
              const active = themeSnap.preference === option.value;
              return (
                <label
                  key={option.value}
                  className={cn(
                    'relative flex h-full min-w-0 cursor-pointer flex-col gap-2 rounded-lg border p-2.5 text-left transition-all has-[:focus-visible]:outline-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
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
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-fg-primary">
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
                      <p className="truncate text-[11px] text-fg-secondary">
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

      {/* 3. Interface Language Selection */}
      <Card>
        <CardHeader className="space-y-1">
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
            className="grid grid-cols-2 items-stretch gap-2.5 sm:grid-cols-3"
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
                    'relative flex h-full min-w-0 cursor-pointer items-center justify-between gap-2.5 rounded-lg border px-3 py-2.5 text-left transition-all has-[:focus-visible]:outline-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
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
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-fg-primary">
                        {title}
                      </span>
                      <Badge variant={active ? 'accent' : 'muted'} className="font-mono">
                        {localeCode}
                      </Badge>
                    </div>
                    <p className="truncate text-[11px] text-fg-secondary">{description}</p>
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
