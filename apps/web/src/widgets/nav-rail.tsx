import { useLocalization } from '@fluent/react';
import { Flame, LayoutGrid, Library, MessageSquareText, Settings } from 'lucide-react';
import { formatFluentAttribute, formatFluentMessage } from '../shared/i18n.ts';
import type { TavernMainPanelId } from '../shared/slots.ts';
import { Button, cn, Separator, useTavernShell } from '../shared/ui.ts';

interface NavDestination {
  readonly id: TavernMainPanelId;
  readonly labelId: string;
  readonly icon: typeof MessageSquareText;
}

const WORKSPACE_NAV_ITEMS: readonly NavDestination[] = [
  { id: 'chat', labelId: 'nav-item-chat', icon: MessageSquareText },
  { id: 'library', labelId: 'nav-item-library', icon: Library },
  { id: 'canvas', labelId: 'nav-item-canvas', icon: LayoutGrid },
];

export interface NavRailProps {
  readonly className?: string;
}

export function NavRail({ className }: NavRailProps) {
  const { l10n } = useLocalization();
  const { activePanel, setActivePanel, openSettings, renderSlot } = useTavernShell();
  const settingsLabel = formatFluentMessage(l10n, 'nav-item-settings');

  return (
    <nav
      aria-label={formatFluentAttribute(l10n, 'nav-rail-aria', 'aria-label')}
      className={cn(
        'flex h-full w-16 shrink-0 flex-col items-center justify-between border-r border-border-subtle bg-surface-panel py-3',
        className,
      )}
    >
      <div className="flex flex-col items-center gap-2">
        <div
          title={formatFluentMessage(l10n, 'app-brand-name')}
          className="mb-1 flex h-10 w-10 items-center justify-center rounded-xl bg-accent-primary text-accent-foreground shadow-sm"
        >
          <Flame className="h-5 w-5" aria-hidden="true" />
        </div>

        <Separator className="my-1 w-8" />

        <div className="flex flex-col items-center gap-1.5">
          {WORKSPACE_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activePanel === item.id;
            const label = formatFluentMessage(l10n, item.labelId);
            return (
              <Button
                key={item.id}
                variant={active ? 'default' : 'ghost'}
                size="icon"
                aria-label={label}
                aria-current={active ? 'page' : undefined}
                title={label}
                onClick={() => setActivePanel(item.id)}
                className="h-10 w-10 rounded-xl"
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
              </Button>
            );
          })}
        </div>

        <div className="mt-2 flex flex-col items-center gap-1.5">
          {renderSlot('tavern.nav.rail', {})}
        </div>
      </div>

      <div className="flex flex-col items-center gap-2">
        <Separator className="w-8" />
        <Button
          variant={activePanel === 'settings' ? 'default' : 'ghost'}
          size="icon"
          aria-label={settingsLabel}
          aria-current={activePanel === 'settings' ? 'page' : undefined}
          title={settingsLabel}
          onClick={() => openSettings()}
          className="h-10 w-10 rounded-xl"
        >
          <Settings className="h-5 w-5" aria-hidden="true" />
        </Button>
      </div>
    </nav>
  );
}
