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
  return (
    <View class="flex-row items-center justify-between border-b border-border bg-surface-panel px-5 py-3.5">
      <View class="flex-row items-center gap-3">
        <View class="overflow-hidden rounded-lg border border-border bg-surface-elevated p-0.5">
          <Image
            testID="brand-icon"
            src={appIcon}
            class="size-9 rounded-md object-contain"
          />
        </View>
        <View class="gap-0.5">
          <Text testID="app-title" class="text-base font-semibold text-foreground">
            {t('app.title')}
          </Text>
          <Text class="text-xs text-muted-foreground">{t('app.subtitle')}</Text>
        </View>
      </View>

      <View class="flex-row items-center gap-2.5">
        <StatusBadge state={props.store.serviceState()} />
        <Button
          testID="locale-toggle"
          onPress={() => {
            void props.store.toggleLocale();
          }}
          class="rounded-md border border-border-strong bg-surface-elevated px-2.5 py-1.5 hover:bg-accent active:bg-accent"
        >
          <Text class="text-xs font-medium text-foreground">{t('app.localeToggle')}</Text>
        </Button>
      </View>
    </View>
  );
}
