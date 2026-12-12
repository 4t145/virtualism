import { cleanup, colorScheme, ErrorBoundary, effect, Text, View } from 'nsh';
import { Tab, Tabs } from 'nsh/base';
import { Application, isAvailable, Tray, Window } from 'nsh/desktop';
import { t } from 'nsh/i18n';
import appIcon from '../../assets/icon.png';
import { assertNever, type LauncherHostAdapter } from '../model/host-adapter';
import { createLauncherStore } from '../model/launcher-store';
import type { ServiceState } from '../model/service-supervisor';
import { ConfigurationPanel } from './configuration-panel';
import { LauncherHeader } from './header';
import { LogsPanel } from './logs-panel';
import { OverviewPanel } from './overview-panel';

export interface LauncherAppProps {
  readonly adapter: LauncherHostAdapter;
}

function statusLabelForTray(state: ServiceState): string {
  switch (state.kind) {
    case 'idle':
      return t('status.idle');
    case 'provisioning-node':
      return t('status.provisioningNode');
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
    const stopQuitListener = Application.on('quit', () => {
      store.dispose();
    });
    const stopReopenListener = Application.on('reopen', () => {
      Window.get('main')?.focus();
    });

    effect(() => {
      // Read reactive locale, colorScheme, and serviceState so the tray menu stays current.
      void colorScheme();
      const state = store.serviceState();
      const isActive = state.kind === 'starting' || state.kind === 'running';
      const isRunning = state.kind === 'running';

      Tray.set({
        icon: appIcon,
        tooltip: t('tray.tooltip', { status: statusLabelForTray(state) }),
        onClick: () => {
          Window.get('main')?.focus();
        },
        menu: [
          {
            label: t('tray.openWorkspace'),
            disabled: !isRunning,
            onSelect: () => {
              void store.openWorkspace();
            },
          },
          {
            label: isActive ? t('tray.stopService') : t('tray.startService'),
            disabled: state.kind === 'provisioning-node' || state.kind === 'stopping',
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
              Window.get('main')?.focus();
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
          <View
            role="button"
            onPress={reset}
            class="rounded-lg bg-primary px-4 py-2"
          >
            <Text class="text-xs font-semibold text-primary-foreground">
              {t('overview.refreshRuntime')}
            </Text>
          </View>
        </View>
      )}
    >
      <View class="flex-1 bg-background">
        <LauncherHeader store={store} />

        {/* Navigation Tabs */}
        <View class="border-b border-border bg-surface-panel px-5 py-2">
          <Tabs
            orientation="horizontal"
            accessibilityLabel={t('app.title')}
            class="flex-row gap-1 rounded-lg bg-muted p-1"
            indicatorClass="inset-y-1 rounded-md border border-border bg-surface-elevated"
          >
            <Tab
              testID="tab-overview"
              selected={store.activeTab() === 'overview'}
              onPress={() => store.setActiveTab('overview')}
              class="flex-1 items-center justify-center rounded-md px-3 py-1.5"
            >
              <Text
                class={
                  store.activeTab() === 'overview'
                    ? 'text-xs font-semibold text-foreground'
                    : 'text-xs font-medium text-muted-foreground'
                }
              >
                {t('tabs.overview')}
              </Text>
            </Tab>

            <Tab
              testID="tab-configuration"
              selected={store.activeTab() === 'configuration'}
              onPress={() => store.setActiveTab('configuration')}
              class="flex-1 items-center justify-center rounded-md px-3 py-1.5"
            >
              <Text
                class={
                  store.activeTab() === 'configuration'
                    ? 'text-xs font-semibold text-foreground'
                    : 'text-xs font-medium text-muted-foreground'
                }
              >
                {t('tabs.configuration')}
              </Text>
            </Tab>

            <Tab
              testID="tab-logs"
              selected={store.activeTab() === 'logs'}
              onPress={() => store.setActiveTab('logs')}
              class="flex-1 items-center justify-center rounded-md px-3 py-1.5"
            >
              <Text
                class={
                  store.activeTab() === 'logs'
                    ? 'text-xs font-semibold text-foreground'
                    : 'text-xs font-medium text-muted-foreground'
                }
              >
                {`${t('tabs.logs')}${store.logs().length > 0 ? ` (${store.logs().length})` : ''}`}
              </Text>
            </Tab>
          </Tabs>
        </View>

        {/* Active View */}
        <View class="flex-1">
          <If when={store.activeTab() === 'overview'}>
            <OverviewPanel store={store} />
          </If>
          <If when={store.activeTab() === 'configuration'}>
            <ConfigurationPanel store={store} />
          </If>
          <If when={store.activeTab() === 'logs'}>
            <LogsPanel store={store} />
          </If>
        </View>
      </View>
    </ErrorBoundary>
  );
}
