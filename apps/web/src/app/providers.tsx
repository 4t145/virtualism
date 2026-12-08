import type { ClientRemote } from '@deepseek-ai/dsh-api-remotes/client';
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client';
import type { SessionProviderComponent } from '@deepseek-ai/dsh-client-ui-slots/client';
import { LocalizationProvider } from '@fluent/react';
import type { SessionId } from '@virtualism/shared';
import { useMemo, useState, useSyncExternalStore } from 'react';
import type { TavernA2UIService } from '../shared/a2ui.ts';
import type { TavernI18nService } from '../shared/i18n.ts';
import type { TavernLiveSessionBridge } from '../shared/live-session.ts';
import type { TavernRpcClient } from '../shared/rpc-client.ts';
import type { TavernMainPanelId } from '../shared/slots.ts';
import type { TavernThemeService } from '../shared/theme.ts';
import {
  type TavernRenderSlotFn,
  type TavernShellContextValue,
  TavernShellProvider,
} from '../shared/ui.ts';
import { NavRail } from '../widgets/nav-rail.tsx';

export interface TavernRootProvidersProps {
  readonly theme: TavernThemeService;
  readonly i18n: TavernI18nService;
  readonly a2ui: TavernA2UIService;
  readonly liveSession: TavernLiveSessionBridge;
  readonly rpc: TavernRpcClient;
  readonly remote: ClientRemote;
  readonly localeRuntime?: LocaleRuntime;
  readonly renderSlot: TavernRenderSlotFn;
  readonly SessionProvider: SessionProviderComponent;
  readonly initialPanel?: TavernMainPanelId;
}

export function TavernRootProviders({
  theme,
  i18n,
  a2ui,
  liveSession,
  rpc,
  remote,
  localeRuntime,
  renderSlot,
  SessionProvider,
  initialPanel = 'chat',
}: TavernRootProvidersProps) {
  const i18nSnap = useSyncExternalStore(i18n.subscribe, i18n.getSnapshot, i18n.getSnapshot);
  const themeSnap = useSyncExternalStore(theme.subscribe, theme.getSnapshot, theme.getSnapshot);
  const [activePanel, setActivePanel] = useState<TavernMainPanelId>(initialPanel);
  const [activeSessionId, setActiveSessionId] = useState<SessionId | undefined>(undefined);

  const shellValue = useMemo<TavernShellContextValue>(
    () => ({
      theme,
      i18n,
      a2ui,
      liveSession,
      rpc,
      remote,
      ...(localeRuntime !== undefined ? { localeRuntime } : {}),
      activePanel,
      setActivePanel,
      activeSessionId,
      setActiveSessionId,
      renderSlot,
      SessionProvider,
    }),
    [
      theme,
      i18n,
      a2ui,
      liveSession,
      rpc,
      remote,
      localeRuntime,
      activePanel,
      activeSessionId,
      renderSlot,
      SessionProvider,
    ],
  );

  return (
    <LocalizationProvider l10n={i18nSnap.l10n}>
      <TavernShellProvider value={shellValue}>
        <div
          data-vt-theme={themeSnap.activeThemeId}
          data-vt-scheme={themeSnap.resolvedScheme}
          className="relative flex h-screen w-screen overflow-hidden bg-surface-canvas text-fg-primary antialiased"
        >
          <NavRail />
          <main className="min-h-0 min-w-0 flex-1 overflow-hidden">
            {renderSlot('tavern.main.panel', {}, { entryKey: activePanel })}
          </main>
          <div className="pointer-events-none fixed inset-0 z-40 [&>*]:pointer-events-auto">
            {renderSlot('tavern.overlay.modal', {})}
          </div>
        </div>
      </TavernShellProvider>
    </LocalizationProvider>
  );
}
