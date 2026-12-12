import { useLocalization } from '@fluent/react';
import { Check, Globe, Monitor, Moon, Palette, Sun } from 'lucide-react';
import { formatFluentMessage, type SupportedLocale } from '../../../shared/i18n.ts';
import type {
  ColorSchemePreference,
  ResolvedColorScheme,
  ThemePresetDefinition,
} from '../../../shared/theme.ts';
import {
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  cn,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  useTavernI18nState,
  useTavernThemeState,
} from '../../../shared/ui.ts';
import { buildDynamicPresetPreviewStyle, ThemePresetCombobox } from './theme-preset-combobox.tsx';

export interface AppearanceControlsProps {
  readonly className?: string;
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

interface SchemeMiniPreviewProps {
  readonly themeId: string;
  readonly activePreset: ThemePresetDefinition | undefined;
  readonly mode: ColorSchemePreference;
}

function SchemeMiniPreview({ themeId, activePreset, mode }: SchemeMiniPreviewProps) {
  const renderHalf = (scheme: ResolvedColorScheme, compact: boolean) => {
    const previewStyle = buildDynamicPresetPreviewStyle(activePreset, scheme);
    return (
      <div
        data-vt-theme={themeId}
        data-vt-scheme={scheme}
        {...(previewStyle !== undefined ? { style: previewStyle } : {})}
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
  };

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

  const activeLocaleCode =
    allLocales.find((loc) => isLocaleActive(loc)) ?? allLocales[0] ?? 'zh-CN';

  return (
    <div className={cn('min-w-0 space-y-4', className)}>
      {/* 1. Color Theme (Unbounded plugin-extensible collection -> O(1) horizontal combobox) */}
      <Card data-theme-preset-picker="true">
        <div className="flex min-w-0 flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Palette className="h-4 w-4 shrink-0 text-accent-primary" aria-hidden="true" />
              <CardTitle>{formatFluentMessage(l10n, 'prefs-theme-label')}</CardTitle>
              <Badge variant="muted" className="font-mono">
                {themeSnap.presets.length}
              </Badge>
            </div>
            <CardDescription>{formatFluentMessage(l10n, 'prefs-theme-subtitle')}</CardDescription>
          </div>
          <div className="w-full shrink-0 sm:w-72">
            <ThemePresetCombobox
              presets={themeSnap.presets}
              activeThemeId={themeSnap.activeThemeId}
              resolvedScheme={themeSnap.resolvedScheme}
              onSelectTheme={(themeId) => themeService.setTheme(themeId)}
            />
          </div>
        </div>
      </Card>

      {/* 2. Appearance Mode (Bounded 3-element closed enum -> fixed 3-column inline radiogroup) */}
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

      {/* 3. Interface Language (Unbounded extension language packs -> O(1) horizontal select) */}
      <Card data-locale-picker="true">
        <div className="flex min-w-0 flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Globe className="h-4 w-4 shrink-0 text-accent-primary" aria-hidden="true" />
              <CardTitle>{formatFluentMessage(l10n, 'prefs-locale-label')}</CardTitle>
            </div>
            <CardDescription>{formatFluentMessage(l10n, 'prefs-locale-subtitle')}</CardDescription>
          </div>
          <div className="w-full shrink-0 sm:w-72">
            <Select value={activeLocaleCode} onValueChange={(next) => i18nService.setLocale(next)}>
              <SelectTrigger
                data-locale-select-trigger="true"
                aria-label={formatFluentMessage(l10n, 'prefs-locale-label')}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {allLocales.map((localeCode) => {
                  const title =
                    localeCode === 'zh-CN'
                      ? formatFluentMessage(l10n, 'prefs-locale-zh-cn')
                      : localeCode === 'en-US'
                        ? formatFluentMessage(l10n, 'prefs-locale-en-us')
                        : resolveLocaleDisplayName(localeCode);
                  return (
                    <SelectItem key={localeCode} value={localeCode}>
                      {`${title} (${localeCode})`}
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          </div>
        </div>
      </Card>
    </div>
  );
}
