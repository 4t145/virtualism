import { useLocalization } from '@fluent/react';
import { ArrowLeft, Cpu, KeyRound, Palette, Puzzle } from 'lucide-react';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import type { TavernSettingsSectionId } from '../../../shared/slots.ts';
import { Badge, BrandMark, Button, cn, Separator } from '../../../shared/ui.ts';

export interface SettingsSidebarItem {
  readonly id: TavernSettingsSectionId;
  readonly labelId: string;
  readonly descId: string;
  readonly icon: typeof Palette;
}

export const SETTINGS_SECTIONS: readonly SettingsSidebarItem[] = [
  {
    id: 'appearance',
    labelId: 'settings-nav-appearance',
    descId: 'settings-nav-appearance-desc',
    icon: Palette,
  },
  {
    id: 'models',
    labelId: 'settings-nav-models',
    descId: 'settings-nav-models-desc',
    icon: Cpu,
  },
  {
    id: 'plugins',
    labelId: 'settings-nav-plugins',
    descId: 'settings-nav-plugins-desc',
    icon: Puzzle,
  },
  {
    id: 'credentials',
    labelId: 'settings-nav-credentials',
    descId: 'settings-nav-credentials-desc',
    icon: KeyRound,
  },
];

export interface SettingsSidebarProps {
  readonly activeSection: TavernSettingsSectionId;
  readonly activeProviderCount: number;
  readonly onSelectSection: (section: TavernSettingsSectionId) => void;
  readonly onExitSettings: () => void;
}

export function SettingsSidebar({
  activeSection,
  activeProviderCount,
  onSelectSection,
  onExitSettings,
}: SettingsSidebarProps) {
  const { l10n } = useLocalization();
  const backLabel = formatFluentMessage(l10n, 'settings-back-workspace');
  const backTitle = formatFluentAttribute(l10n, 'settings-back-workspace-hint', 'title');

  return (
    <aside className="flex shrink-0 flex-col border-b border-border-subtle bg-surface-panel md:h-full md:w-64 md:border-r md:border-b-0">
      <div className="flex items-center justify-between gap-2 px-3 py-3 md:flex-col md:items-stretch md:gap-3 md:px-4 md:py-4">
        <Button
          variant="ghost"
          size="sm"
          title={backTitle}
          onClick={onExitSettings}
          className="h-9 justify-start gap-2 rounded-lg px-2.5 text-sm font-medium text-fg-primary hover:bg-surface-elevated"
        >
          <ArrowLeft className="h-4 w-4 shrink-0 text-accent-primary" aria-hidden="true" />
          <span className="truncate">{backLabel}</span>
        </Button>

        <div className="hidden items-center gap-2.5 px-2.5 md:flex">
          <BrandMark className="h-8 w-8" />
          <div className="min-w-0 space-y-0.5">
            <div className="truncate text-base font-semibold tracking-tight text-fg-primary">
              {formatFluentMessage(l10n, 'settings-title')}
            </div>
            <p className="truncate text-xs text-fg-muted">
              {formatFluentMessage(l10n, 'app-brand-name')}
            </p>
          </div>
        </div>
      </div>

      <Separator className="hidden md:block" />

      <nav
        aria-label={formatFluentAttribute(l10n, 'settings-nav-aria', 'aria-label')}
        className="flex gap-1 overflow-x-auto px-3 pb-3 md:flex-1 md:flex-col md:overflow-x-visible md:overflow-y-auto md:px-3 md:py-3"
      >
        {SETTINGS_SECTIONS.map((section) => {
          const Icon = section.icon;
          const active = activeSection === section.id;
          return (
            <button
              key={section.id}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => onSelectSection(section.id)}
              className={cn(
                'flex shrink-0 items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:w-full',
                active
                  ? 'border-accent-primary/35 bg-accent-primary/10 text-accent-primary'
                  : 'border-transparent text-fg-secondary hover:bg-surface-elevated hover:text-fg-primary',
              )}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{formatFluentMessage(l10n, section.labelId)}</span>
              </span>
              {section.id === 'models' && activeProviderCount > 0 && (
                <Badge variant={active ? 'accent' : 'muted'} className="shrink-0">
                  {activeProviderCount}
                </Badge>
              )}
            </button>
          );
        })}
      </nav>
    </aside>
  );
}
