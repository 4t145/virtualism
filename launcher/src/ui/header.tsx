import { Image, Text, View } from 'nsh';
import { Button } from 'nsh/base';
import { t } from 'nsh/i18n';
import appIcon from '../../assets/icon.png';
import type { LauncherStore } from '../model/launcher-store';
import { StatusBadge } from './status-badge';

export interface LauncherHeaderProps {
  readonly store: LauncherStore;
}

export function LauncherHeader(props: LauncherHeaderProps) {
  const isSettingsView = () => props.store.activeView() === 'settings';
  const isServiceRunning = () => props.store.serviceState().kind === 'running';

  return (
    <If
      when={isSettingsView()}
      else={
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
      }
    >
      <View class="flex-row items-center justify-between border-b border-border bg-surface-panel px-4 py-2.5">
        <View class="flex-row items-center gap-2.5">
          <Button
            testID="btn-back-home"
            onPress={() => props.store.closeSettings()}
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
  );
}
