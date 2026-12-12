import { Scroll, Text, token, View } from 'nsh';
import { Button, Input, Switch } from 'nsh/base';
import { t } from 'nsh/i18n';
import { assertNever } from '../model/host-adapter';
import type { FeedbackNotice, LauncherStore } from '../model/launcher-store';
import type { SettingsValidationErrorCode } from '../model/settings';

export interface ConfigurationPanelProps {
  readonly store: LauncherStore;
}

function formatValidationError(code: SettingsValidationErrorCode): string {
  switch (code) {
    case 'INVALID_HOST':
      return t('config.errorHostRequired');
    case 'INVALID_PORT':
      return t('config.errorPortInvalid');
    case 'INVALID_PUBLIC_URL':
      return t('config.errorPublicUrlInvalid');
    default:
      return assertNever(code);
  }
}

function configNoticeText(notice: FeedbackNotice): string | null {
  switch (notice.kind) {
    case 'settings-saved':
      return t('config.savedNotice');
    case 'settings-reset':
      return t('config.resetNotice');
    default:
      return null;
  }
}

export function ConfigurationPanel(props: ConfigurationPanelProps) {
  return (
    <Scroll class="flex-1">
      <View class="gap-4 p-5">
        {/* Network & Access */}
        <View class="gap-4 rounded-xl border border-border bg-card p-5">
          <Text class="text-sm font-semibold text-card-foreground">
            {t('config.sectionNetwork')}
          </Text>

          <View class="flex-row gap-3">
            <View class="flex-1 gap-1.5">
              <Text class="text-xs font-medium text-fg-secondary">{t('config.hostLabel')}</Text>
              <Input
                testID="input-host"
                value={props.store.draft().host}
                placeholder={t('config.hostPlaceholder')}
                onChange={({ value }) => props.store.updateDraft({ host: value })}
                class="rounded-lg border border-input bg-surface-elevated px-3 py-2 text-sm text-foreground"
              />
            </View>

            <View class="w-36 gap-1.5">
              <Text class="text-xs font-medium text-fg-secondary">{t('config.portLabel')}</Text>
              <Input
                testID="input-port"
                keyboardType="number-pad"
                value={props.store.draft().portText}
                placeholder={t('config.portPlaceholder')}
                onChange={({ value }) => props.store.updateDraft({ portText: value })}
                class="rounded-lg border border-input bg-surface-elevated px-3 py-2 text-sm text-foreground"
              />
            </View>
          </View>

          <View class="flex-row items-center justify-between gap-4 rounded-lg border border-border bg-surface-panel px-3.5 py-2.5">
            <View class="flex-1 gap-0.5">
              <Text class="text-sm font-medium text-foreground">{t('config.autoOpenLabel')}</Text>
              <Text class="text-xs text-muted-foreground">{t('config.autoOpenHint')}</Text>
            </View>
            <Switch
              testID="switch-auto-open"
              checked={props.store.draft().autoOpenBrowser}
              onChange={({ checked }) => props.store.updateDraft({ autoOpenBrowser: checked })}
              accessibilityLabel={t('config.autoOpenLabel')}
              trackClass="h-6 w-11 rounded-full bg-border-strong p-0.5 checked:bg-primary"
              thumbClass="size-5 rounded-full bg-surface-elevated checked:translate-x-5"
            />
          </View>

          <View class="gap-1.5">
            <Text class="text-xs font-medium text-fg-secondary">{t('config.publicUrlLabel')}</Text>
            <Input
              testID="input-public-url"
              value={props.store.draft().publicUrl}
              placeholder={t('config.publicUrlPlaceholder')}
              onChange={({ value }) => props.store.updateDraft({ publicUrl: value })}
              class="rounded-lg border border-input bg-surface-elevated px-3 py-2 text-sm text-foreground"
            />
            <Text class="text-xs text-muted-foreground">{t('config.publicUrlHint')}</Text>
          </View>
        </View>

        {/* Runtime & Application Directory */}
        <View class="gap-4 rounded-xl border border-border bg-card p-5">
          <Text class="text-sm font-semibold text-card-foreground">
            {t('config.sectionRuntime')}
          </Text>

          <View class="gap-2">
            <Text class="text-xs font-medium text-fg-secondary">{t('config.nodeModeLabel')}</Text>
            <View class="flex-row gap-2">
              <Button
                testID="mode-auto"
                selected={props.store.draft().nodeMode === 'auto'}
                onPress={() => props.store.updateDraft({ nodeMode: 'auto' })}
                class={
                  props.store.draft().nodeMode === 'auto'
                    ? 'flex-1 items-center rounded-lg border border-primary bg-primary px-3 py-2'
                    : 'flex-1 items-center rounded-lg border border-border-strong bg-surface-panel px-3 py-2 hover:bg-accent'
                }
              >
                <Text
                  class={
                    props.store.draft().nodeMode === 'auto'
                      ? 'text-xs font-semibold text-primary-foreground'
                      : 'text-xs font-medium text-foreground'
                  }
                >
                  {t('config.nodeModeAuto')}
                </Text>
              </Button>

              <Button
                testID="mode-managed"
                selected={props.store.draft().nodeMode === 'managed'}
                onPress={() => props.store.updateDraft({ nodeMode: 'managed' })}
                class={
                  props.store.draft().nodeMode === 'managed'
                    ? 'flex-1 items-center rounded-lg border border-primary bg-primary px-3 py-2'
                    : 'flex-1 items-center rounded-lg border border-border-strong bg-surface-panel px-3 py-2 hover:bg-accent'
                }
              >
                <Text
                  class={
                    props.store.draft().nodeMode === 'managed'
                      ? 'text-xs font-semibold text-primary-foreground'
                      : 'text-xs font-medium text-foreground'
                  }
                >
                  {t('config.nodeModeManaged')}
                </Text>
              </Button>
            </View>
          </View>

          <View class="gap-1.5">
            <Text class="text-xs font-medium text-fg-secondary">{t('config.appRootLabel')}</Text>
            <Input
              testID="input-app-root"
              value={props.store.draft().appRootDir}
              placeholder={t('config.appRootPlaceholder')}
              onChange={({ value }) => props.store.updateDraft({ appRootDir: value })}
              class="rounded-lg border border-input bg-surface-elevated px-3 py-2 font-mono text-xs text-foreground"
            />
            <Text class="text-xs text-muted-foreground">{t('config.appRootHint')}</Text>
          </View>
        </View>

        {/* Validation & Feedback */}
        <If when={props.store.draftError()}>
          {(errorCode) => (
            <View
              testID="config-error-banner"
              class="rounded-lg border px-3.5 py-2.5"
              style={{
                backgroundColor: token('status-danger-soft'),
                borderColor: token('status-danger'),
              }}
            >
              <Text class="text-xs font-medium" style={{ color: token('status-danger') }}>
                {formatValidationError(errorCode())}
              </Text>
            </View>
          )}
        </If>

        <If when={configNoticeText(props.store.notice())}>
          {(noticeText) => (
            <View
              testID="config-notice-banner"
              class="rounded-lg border px-3.5 py-2.5"
              style={{
                backgroundColor: token('status-success-soft'),
                borderColor: token('status-success'),
              }}
            >
              <Text class="text-xs font-medium" style={{ color: token('status-success') }}>
                {noticeText()}
              </Text>
            </View>
          )}
        </If>

        {/* Save / Reset Controls */}
        <View class="flex-row items-center gap-2.5">
          <Button
            testID="btn-save-settings"
            onPress={() => {
              void props.store.saveDraft();
            }}
            class="rounded-lg bg-primary px-4 py-2.5 active:bg-primary/90"
          >
            <Text class="text-sm font-semibold text-primary-foreground">{t('config.save')}</Text>
          </Button>

          <Button
            testID="btn-reset-settings"
            onPress={() => {
              void props.store.resetSettings();
            }}
            class="rounded-lg border border-border-strong bg-surface-elevated px-4 py-2.5 hover:bg-accent"
          >
            <Text class="text-sm font-medium text-foreground">{t('config.reset')}</Text>
          </Button>
        </View>
      </View>
    </Scroll>
  );
}
