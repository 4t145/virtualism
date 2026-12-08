import { useLocalization } from '@fluent/react';
import { parseThemeId } from '@virtualism/shared';
import { Globe, Monitor, Moon, Palette, Sun } from 'lucide-react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import type { ColorSchemePreference } from '../../../shared/theme.ts';
import {
  Button,
  cn,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  useTavernI18nState,
  useTavernThemeState,
} from '../../../shared/ui.ts';

export interface AppearanceControlsProps {
  readonly layout?: 'compact' | 'full';
  readonly className?: string;
}

export function AppearanceControls({ layout = 'full', className }: AppearanceControlsProps) {
  const { l10n } = useLocalization();
  const { snapshot: themeSnap, service: themeService } = useTavernThemeState();
  const { snapshot: i18nSnap, service: i18nService } = useTavernI18nState();

  const toggleScheme = (): void => {
    const next: ColorSchemePreference = themeSnap.resolvedScheme === 'dark' ? 'light' : 'dark';
    themeService.setColorSchemePreference(next);
  };

  const toggleLocale = (): void => {
    const next = i18nSnap.locale.toLowerCase().startsWith('zh') ? 'en-US' : 'zh-CN';
    i18nService.setLocale(next);
  };

  if (layout === 'compact') {
    return (
      <div className={cn('flex flex-col items-center gap-1.5', className)}>
        <Button
          variant="ghost"
          size="icon"
          onClick={toggleScheme}
          aria-label={formatFluentAttribute(l10n, 'prefs-toggle-scheme-aria', 'aria-label')}
        >
          {themeSnap.resolvedScheme === 'dark' ? (
            <Sun className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Moon className="h-4 w-4" aria-hidden="true" />
          )}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          onClick={toggleLocale}
          aria-label={formatFluentAttribute(l10n, 'prefs-toggle-locale-aria', 'aria-label')}
        >
          <Globe className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    );
  }

  const schemeOptions: ReadonlyArray<{
    readonly value: ColorSchemePreference;
    readonly labelId: string;
    readonly icon: typeof Sun;
  }> = [
    { value: 'light', labelId: 'prefs-scheme-light', icon: Sun },
    { value: 'dark', labelId: 'prefs-scheme-dark', icon: Moon },
    { value: 'system', labelId: 'prefs-scheme-system', icon: Monitor },
  ];

  return (
    <div className={cn('grid gap-4 sm:grid-cols-3', className)}>
      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5 text-xs font-medium text-fg-secondary">
          <Palette className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'prefs-theme-label')}</span>
        </div>
        <Select
          value={themeSnap.activeThemeId}
          onValueChange={(value) => {
            themeService.setTheme(parseThemeId(value));
          }}
        >
          <SelectTrigger aria-label={formatFluentMessage(l10n, 'prefs-theme-label')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {themeSnap.presets.map((preset) => (
              <SelectItem key={preset.id} value={preset.id}>
                {formatFluentMessage(l10n, preset.labelMessageId)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5 text-xs font-medium text-fg-secondary">
          <Sun className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'prefs-scheme-label')}</span>
        </div>
        <div className="grid grid-cols-3 gap-1 rounded-lg border border-border-strong bg-surface-canvas p-1">
          {schemeOptions.map((opt) => {
            const Icon = opt.icon;
            const active = themeSnap.preference === opt.value;
            return (
              <Button
                key={opt.value}
                variant={active ? 'default' : 'ghost'}
                size="sm"
                className="h-7 px-1.5"
                onClick={() => themeService.setColorSchemePreference(opt.value)}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{formatFluentMessage(l10n, opt.labelId)}</span>
              </Button>
            );
          })}
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5 text-xs font-medium text-fg-secondary">
          <Globe className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
          <span>{formatFluentMessage(l10n, 'prefs-locale-label')}</span>
        </div>
        <Select
          value={i18nSnap.locale.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US'}
          onValueChange={(value) => i18nService.setLocale(value)}
        >
          <SelectTrigger aria-label={formatFluentMessage(l10n, 'prefs-locale-label')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="zh-CN">{formatFluentMessage(l10n, 'prefs-locale-zh-cn')}</SelectItem>
            <SelectItem value="en-US">{formatFluentMessage(l10n, 'prefs-locale-en-us')}</SelectItem>
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}
