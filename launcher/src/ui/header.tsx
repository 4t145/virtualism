import { Image, Text, token, View } from 'nsh';
import { Button } from 'nsh/base';
import { t } from 'nsh/i18n';
import appIcon from '../../assets/icon.png';
import type { LauncherStore } from '../model/launcher-store';
import { StatusBadge } from './status-badge';

export interface LauncherHeaderProps {
  readonly store: LauncherStore;
}

export function LauncherHeader(props: LauncherHeaderProps) {
  const activeView = () => props.store.activeView();
  const isServiceRunning = () => props.store.serviceState().kind === 'running';
  const logCount = () => props.store.logs().length;
  const isLogsCopied = () => props.store.notice().kind === 'copied-logs';

  return (
    <View>
      <If when={activeView() === 'home'}>
        <View class="flex-row items-center justify-between px-4 py-3">
          <View class="flex-row items-center gap-2">
            <Image testID="header-brand-icon" src={appIcon} class="size-5 rounded object-contain" />
            <Text class="text-xs font-medium text-muted-foreground">{t('app.title')}</Text>
          </View>

          <Button
            testID="btn-open-settings"
            onPress={() => props.store.openSettings()}
            class="rounded-lg border border-border bg-surface-panel px-3 py-1.5 hover:bg-accent active:bg-accent"
          >
            <Text class="text-xs font-medium text-fg-secondary">{t('nav.settings')}</Text>
          </Button>
        </View>
      </If>

      <If when={activeView() === 'settings'}>
        <View class="flex-row items-center justify-between border-b border-border bg-surface-panel px-4 py-2.5">
          <View class="flex-row items-center gap-2.5">
            <Button
              testID="btn-back-home"
              onPress={() => props.store.goHome()}
              class="rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5 hover:bg-accent active:bg-accent"
            >
              <Text class="text-xs font-medium text-foreground">{t('nav.back')}</Text>
            </Button>
            <Text testID="settings-title" class="text-sm font-semibold text-foreground">
              {t('nav.settings')}
            </Text>
          </View>

          <If when={isServiceRunning()}>
            <StatusBadge state={props.store.serviceState()} />
          </If>
        </View>
      </If>

      <If when={activeView() === 'logs'}>
        <View class="flex-row items-center justify-between border-b border-border bg-surface-panel px-4 py-2.5">
          <View class="flex-row items-center gap-2">
            <Button
              testID="btn-back-home"
              onPress={() => props.store.goHome()}
              class="rounded-lg border border-border bg-surface-elevated px-2.5 py-1.5 hover:bg-accent active:bg-accent"
            >
              <Text class="text-xs font-medium text-foreground">{t('nav.back')}</Text>
            </Button>
            <Text testID="logs-title" class="text-sm font-semibold text-foreground">
              {t('logs.title')}
            </Text>
            <If when={logCount() > 0}>
              <View
                testID="logs-count"
                class="rounded-full border border-border bg-surface-elevated px-2 py-0.5"
              >
                <Text class="font-mono text-xs text-muted-foreground">{String(logCount())}</Text>
              </View>
            </If>
          </View>

          <View class="flex-row items-center gap-1.5">
            <Button
              testID="btn-copy-logs"
              disabled={logCount() === 0}
              onPress={() => {
                void props.store.copyLogs();
              }}
              class="rounded-md border border-border-strong bg-surface-elevated px-2.5 py-1 hover:bg-accent disabled:opacity-45"
            >
              <Text
                class="text-xs font-medium"
                style={{
                  color: isLogsCopied() ? token('status-success') : token('foreground'),
                }}
              >
                {isLogsCopied() ? t('logs.copiedShort') : t('logs.copy')}
              </Text>
            </Button>

            <Button
              testID="btn-clear-logs"
              disabled={logCount() === 0}
              onPress={() => props.store.clearLogs()}
              class="rounded-md border border-border bg-surface-panel px-2.5 py-1 hover:bg-accent disabled:opacity-45"
            >
              <Text class="text-xs font-medium text-fg-secondary">{t('logs.clear')}</Text>
            </Button>
          </View>
        </View>
      </If>
    </View>
  );
}
