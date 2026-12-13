import { cleanup, colorScheme, ErrorBoundary, effect, Text, View } from 'nsh';
import { Application, isAvailable, Tray, Window } from 'nsh/desktop';
import { t } from 'nsh/i18n';
import appIcon from '../../assets/icon.png';
import { assertNever, type LauncherHostAdapter } from '../model/host-adapter';
import { createLauncherStore } from '../model/launcher-store';
import type { ServiceState } from '../model/service-supervisor';
import { LauncherHeader } from './header';
import { HomePanel } from './home-panel';
import { LogsPanel } from './logs-panel';
import { SettingsPanel } from './settings-panel';

export interface LauncherAppProps {
  readonly adapter: LauncherHostAdapter;
}

function statusLabelForTray(state: ServiceState): string {
  switch (state.kind) {
    case 'idle':
      return t('status.idle');
    case 'provisioning-node':
      return t('status.provisioningNode');
    case 'bootstrapping-deps':
      return t('status.bootstrappingDeps');
    case 'starting':
      return t('status.starting');
    case 'running':
      return t('status.running');
    case 'stopping':
      return t('status.stopping');
    case 'error':
      return t('status.error');
    default:
      return assertNever(state);
  }
}

export function LauncherApp(props: LauncherAppProps) {
  const store = createLauncherStore(props.adapter);

  void store.initialize();
  cleanup(() => {
    store.dispose();
  });

  if (isAvailable) {
    Application.setQuitMode('explicit');

    const showMainWindow = () => {
      const mainWin = Window.get('main');
      mainWin?.show();
      mainWin?.focus();
    };

    const stopQuitListener = Application.on('quit', () => {
      store.dispose();
    });
    const stopReopenListener = Application.on('reopen', () => {
      showMainWindow();
    });
    const stopSecondInstanceListener = Application.on('secondInstance', () => {
      showMainWindow();
    });

    effect(() => {
      // Read reactive locale, colorScheme, serviceState, and updateState so the tray menu stays current.
      void store.activeLocale();
      void colorScheme();
      const state = store.serviceState();
      const isUpdating = store.updateState().kind === 'updating';
      const isActive = state.kind === 'starting' || state.kind === 'running';
      const isRunning = state.kind === 'running';

      Tray.set({
        icon: appIcon,
        tooltip: t('tray.tooltip', { status: statusLabelForTray(state) }),
        onClick: () => {
          const mainWin = Window.get('main');
          const winState = mainWin?.state();
          if (winState?.visible && winState.focused) {
            mainWin?.hide();
          } else {
            showMainWindow();
          }
        },
        menu: [
          {
            label: t('tray.openWorkspace'),
            disabled: !isRunning || isUpdating,
            onSelect: () => {
              void store.openWorkspace();
            },
          },
          {
            label: isActive ? t('tray.stopService') : t('tray.startService'),
            disabled:
              isUpdating ||
              state.kind === 'provisioning-node' ||
              state.kind === 'bootstrapping-deps' ||
              state.kind === 'stopping',
            onSelect: () => {
              if (isActive) {
                store.stopService();
              } else {
                void store.startService();
              }
            },
          },
          { type: 'separator' },
          {
            label: t('tray.showWindow'),
            onSelect: () => {
              showMainWindow();
            },
          },
          {
            label: t('tray.quit'),
            onSelect: () => {
              store.dispose();
              Application.quit();
            },
          },
        ],
      });
    });

    cleanup(() => {
      stopQuitListener();
      stopReopenListener();
      stopSecondInstanceListener();
      Tray.set(null);
    });
  }

  return (
    <ErrorBoundary
      fallback={(error, reset) => (
        <View class="flex-1 items-center justify-center gap-3 bg-background p-6">
          <Text class="text-sm font-semibold text-destructive">
            {error instanceof Error ? error.message : String(error)}
          </Text>
          <View role="button" onPress={reset} class="rounded-lg bg-primary px-4 py-2">
            <Text class="text-xs font-semibold text-primary-foreground">{t('app.retry')}</Text>
          </View>
        </View>
      )}
    >
      <View class="flex-1 bg-background">
        <LauncherHeader store={store} />

        <View class="flex-1">
          <If when={store.activeView() === 'home'}>
            <HomePanel store={store} />
          </If>
          <If when={store.activeView() === 'settings'}>
            <SettingsPanel store={store} />
          </If>
          <If when={store.activeView() === 'logs'}>
            <LogsPanel store={store} />
          </If>
        </View>
      </View>
    </ErrorBoundary>
  );
}
