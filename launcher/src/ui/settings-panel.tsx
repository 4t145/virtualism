import { Scroll, Text, token, View } from 'nsh';
import { Button, Collapsible, Input, Switch } from 'nsh/base';
import { t } from 'nsh/i18n';
import { assertNever } from '../model/host-adapter';
import type { FeedbackNotice, LauncherStore } from '../model/launcher-store';
import type { NodeRuntimeState, ProvisionPhase } from '../model/node-runtime';
import { type LogStream, MAX_LOG_LINES } from '../model/service-supervisor';
import type { SettingsValidationErrorCode } from '../model/settings';

export interface SettingsPanelProps {
  readonly store: LauncherStore;
}

function formatProvisionPhase(phase: ProvisionPhase, version?: string): string {
  switch (phase) {
    case 'fetching-metadata':
      return t('provision.fetchingMetadata');
    case 'downloading':
      return t('provision.downloading', { version: version ?? '24.x' });
    case 'verifying':
      return t('provision.verifying');
    case 'extracting':
      return t('provision.extracting');
    case 'verifying-binary':
      return t('provision.verifyingBinary');
    default:
      return assertNever(phase);
  }
}

function formatValidationError(code: SettingsValidationErrorCode): string {
  switch (code) {
    case 'INVALID_HOST':
      return t('settings.errorHostRequired');
    case 'INVALID_PORT':
      return t('settings.errorPortInvalid');
    case 'INVALID_PUBLIC_URL':
      return t('settings.errorPublicUrlInvalid');
    default:
      return assertNever(code);
  }
}

function settingsNoticeText(notice: FeedbackNotice): string | null {
  switch (notice.kind) {
    case 'settings-saved':
      return t('settings.savedNotice');
    case 'settings-reset':
      return t('settings.resetNotice');
    default:
      return null;
  }
}

function logsNoticeText(notice: FeedbackNotice): string | null {
  switch (notice.kind) {
    case 'copied-logs':
      return t('logs.copied');
    case 'copy-failed':
      return t('home.copyFailed');
    default:
      return null;
  }
}

function runtimeBadgeInfo(state: NodeRuntimeState): {
  readonly label: string;
  readonly bg: string;
  readonly fg: string;
} {
  switch (state.kind) {
    case 'probing':
      return {
        label: t('settings.runtimeSourceProbing'),
        bg: token('secondary'),
        fg: token('secondary-foreground'),
      };
    case 'ready':
      return {
        label:
          state.source === 'managed'
            ? t('settings.runtimeSourceManaged')
            : t('settings.runtimeSourceSystem'),
        bg: token('status-success-soft'),
        fg: token('status-success'),
      };
    case 'missing':
      return {
        label: t('settings.runtimeSourceMissing'),
        bg: token('status-warning-soft'),
        fg: token('status-warning'),
      };
    case 'installing':
      return {
        label: t('settings.runtimeSourceInstalling'),
        bg: token('status-warning-soft'),
        fg: token('status-warning'),
      };
    case 'error':
      return {
        label: t('settings.runtimeSourceError'),
        bg: token('status-danger-soft'),
        fg: token('status-danger'),
      };
    default:
      return assertNever(state);
  }
}

function runtimeDetailText(state: NodeRuntimeState): string {
  switch (state.kind) {
    case 'probing':
      return t('settings.runtimeSourceProbing');
    case 'ready':
      return t('settings.runtimeReadySummary', {
        version: state.version.raw,
        source:
          state.source === 'managed'
            ? t('settings.runtimeSourceManaged')
            : t('settings.runtimeSourceSystem'),
      });
    case 'missing':
      return state.reason === 'outdated' && state.foundVersion !== undefined
        ? t('settings.runtimeOutdatedSummary', { version: state.foundVersion })
        : t('settings.runtimeMissingSummary');
    case 'installing':
      return formatProvisionPhase(state.phase, state.version);
    case 'error':
      return `[${state.code}] ${state.message}`;
    default:
      return assertNever(state);
  }
}

function logStreamColor(stream: LogStream): string {
  switch (stream) {
    case 'stderr':
      return token('status-danger');
    case 'system':
      return token('status-warning');
    case 'stdout':
      return token('terminal-fg');
    default:
      return assertNever(stream);
  }
}

export function SettingsPanel(props: SettingsPanelProps) {
  const runtimeState = () => props.store.runtimeState();
  const serviceState = () => props.store.serviceState();
  const isInstallingNode = () => runtimeState().kind === 'installing';
  const isProbingNode = () => runtimeState().kind === 'probing';
  const isServiceBusy = () => {
    const kind = serviceState().kind;
    return (
      kind === 'starting' ||
      kind === 'running' ||
      kind === 'stopping' ||
      kind === 'provisioning-node'
    );
  };
  const isManagedReady = () => {
    const state = runtimeState();
    return state.kind === 'ready' && state.source === 'managed';
  };
  const readyBinaryPath = (): string | null => {
    const state = runtimeState();
    return state.kind === 'ready' ? state.binaryPath : null;
  };
  const isChinese = () => props.store.activeLocale() === 'zh-CN';

  return (
    <View class="flex-1">
      <Scroll class="flex-1">
        <View class="gap-3.5 p-4">
          {/* Section 1: Server Listen & Interface Preferences */}
          <View class="gap-3.5 rounded-xl border border-border bg-card p-4">
            <Text class="text-xs font-semibold text-muted-foreground">
              {t('settings.sectionNetwork')}
            </Text>

            <View class="flex-row gap-2.5">
              <View class="flex-1 gap-1">
                <Text class="text-xs font-medium text-fg-secondary">{t('settings.hostLabel')}</Text>
                <Input
                  testID="input-host"
                  value={props.store.draft().host}
                  placeholder={t('settings.hostPlaceholder')}
                  onChange={({ value }) => props.store.updateDraft({ host: value })}
                  class="rounded-lg border border-input bg-surface-elevated px-3 py-1.5 text-sm text-foreground"
                />
              </View>

              <View class="w-28 gap-1">
                <Text class="text-xs font-medium text-fg-secondary">{t('settings.portLabel')}</Text>
                <Input
                  testID="input-port"
                  keyboardType="number-pad"
                  value={props.store.draft().portText}
                  placeholder={t('settings.portPlaceholder')}
                  onChange={({ value }) => props.store.updateDraft({ portText: value })}
                  class="rounded-lg border border-input bg-surface-elevated px-3 py-1.5 text-sm text-foreground"
                />
              </View>
            </View>

            <View class="flex-row items-center justify-between gap-3 rounded-lg border border-border bg-surface-panel px-3 py-2">
              <View class="flex-1 gap-0.5">
                <Text class="text-xs font-medium text-foreground">
                  {t('settings.autoOpenLabel')}
                </Text>
                <Text class="text-xs text-muted-foreground">{t('settings.autoOpenHint')}</Text>
              </View>
              <Switch
                testID="switch-auto-open"
                checked={props.store.draft().autoOpenBrowser}
                onChange={({ checked }) => props.store.updateDraft({ autoOpenBrowser: checked })}
                accessibilityLabel={t('settings.autoOpenLabel')}
                trackClass="h-6 w-11 rounded-full bg-border-strong p-0.5 checked:bg-primary"
                thumbClass="size-5 rounded-full bg-surface-elevated checked:translate-x-5"
              />
            </View>

            <View class="gap-1">
              <Text class="text-xs font-medium text-fg-secondary">
                {t('settings.publicUrlLabel')}
              </Text>
              <Input
                testID="input-public-url"
                value={props.store.draft().publicUrl}
                placeholder={t('settings.publicUrlPlaceholder')}
                onChange={({ value }) => props.store.updateDraft({ publicUrl: value })}
                class="rounded-lg border border-input bg-surface-elevated px-3 py-1.5 text-sm text-foreground"
              />
              <Text class="text-xs text-muted-foreground">{t('settings.publicUrlHint')}</Text>
            </View>

            <View class="flex-row items-center justify-between gap-3 border-t border-border pt-3">
              <Text class="text-xs font-medium text-fg-secondary">
                {t('settings.languageLabel')}
              </Text>
              <Button
                testID="locale-toggle"
                onPress={() => {
                  void props.store.toggleLocale();
                }}
                class="flex-row items-center gap-0.5 rounded-lg border border-border bg-surface-panel p-0.5 hover:bg-accent"
              >
                <View
                  class={
                    isChinese() ? 'rounded-md bg-primary px-2.5 py-1' : 'rounded-md px-2.5 py-1'
                  }
                >
                  <Text
                    class={
                      isChinese()
                        ? 'text-xs font-semibold text-primary-foreground'
                        : 'text-xs font-medium text-muted-foreground'
                    }
                  >
                    {t('settings.languageZh')}
                  </Text>
                </View>
                <View
                  class={
                    !isChinese() ? 'rounded-md bg-primary px-2.5 py-1' : 'rounded-md px-2.5 py-1'
                  }
                >
                  <Text
                    class={
                      !isChinese()
                        ? 'text-xs font-semibold text-primary-foreground'
                        : 'text-xs font-medium text-muted-foreground'
                    }
                  >
                    {t('settings.languageEn')}
                  </Text>
                </View>
              </Button>
            </View>
          </View>

          {/* Section 2: Node.js 24 Runtime & Application Directory (Unified Scope) */}
          <View class="gap-3.5 rounded-xl border border-border bg-card p-4">
            <View class="flex-row items-center justify-between gap-2">
              <Text class="text-xs font-semibold text-muted-foreground">
                {t('settings.sectionRuntime')}
              </Text>
              <View
                testID="runtime-source-badge"
                class="rounded-full px-2.5 py-0.5"
                style={{ backgroundColor: runtimeBadgeInfo(runtimeState()).bg }}
              >
                <Text
                  class="text-xs font-semibold"
                  style={{ color: runtimeBadgeInfo(runtimeState()).fg }}
                >
                  {runtimeBadgeInfo(runtimeState()).label}
                </Text>
              </View>
            </View>

            <View class="gap-1 rounded-lg border border-border bg-surface-panel px-3 py-2.5">
              <Text class="text-xs font-semibold text-foreground">
                {t('settings.runtimeTitle')}
              </Text>
              <Text testID="runtime-summary" class="text-xs text-fg-secondary">
                {runtimeDetailText(runtimeState())}
              </Text>
              <If when={readyBinaryPath()}>
                {(binaryPath) => (
                  <Text class="truncate font-mono text-xs text-muted-foreground">
                    {t('settings.runtimeBinaryPath', { path: binaryPath() })}
                  </Text>
                )}
              </If>
            </View>

            <View class="gap-1.5">
              <Text class="text-xs font-medium text-fg-secondary">
                {t('settings.nodeModeLabel')}
              </Text>
              <View class="flex-row gap-2">
                <Button
                  testID="mode-auto"
                  selected={props.store.draft().nodeMode === 'auto'}
                  onPress={() => props.store.updateDraft({ nodeMode: 'auto' })}
                  class={
                    props.store.draft().nodeMode === 'auto'
                      ? 'flex-1 items-center rounded-lg border border-primary bg-primary px-3 py-1.5'
                      : 'flex-1 items-center rounded-lg border border-border-strong bg-surface-panel px-3 py-1.5 hover:bg-accent'
                  }
                >
                  <Text
                    class={
                      props.store.draft().nodeMode === 'auto'
                        ? 'text-xs font-semibold text-primary-foreground'
                        : 'text-xs font-medium text-foreground'
                    }
                  >
                    {t('settings.nodeModeAuto')}
                  </Text>
                </Button>

                <Button
                  testID="mode-managed"
                  selected={props.store.draft().nodeMode === 'managed'}
                  onPress={() => props.store.updateDraft({ nodeMode: 'managed' })}
                  class={
                    props.store.draft().nodeMode === 'managed'
                      ? 'flex-1 items-center rounded-lg border border-primary bg-primary px-3 py-1.5'
                      : 'flex-1 items-center rounded-lg border border-border-strong bg-surface-panel px-3 py-1.5 hover:bg-accent'
                  }
                >
                  <Text
                    class={
                      props.store.draft().nodeMode === 'managed'
                        ? 'text-xs font-semibold text-primary-foreground'
                        : 'text-xs font-medium text-foreground'
                    }
                  >
                    {t('settings.nodeModeManaged')}
                  </Text>
                </Button>
              </View>
            </View>

            <View class="flex-row flex-wrap items-center gap-2">
              <Button
                testID="btn-install-node"
                disabled={isInstallingNode() || isServiceBusy()}
                onPress={() => {
                  void props.store.installManagedNode();
                }}
                class="rounded-lg border border-border-strong bg-surface-elevated px-3 py-1.5 hover:bg-accent disabled:opacity-45"
              >
                <Text class="text-xs font-medium text-foreground">
                  {isManagedReady()
                    ? t('settings.repairManagedNode')
                    : t('settings.installManagedNode')}
                </Text>
              </Button>

              <Button
                testID="btn-probe-node"
                disabled={isInstallingNode() || isProbingNode()}
                onPress={() => {
                  void props.store.refreshRuntime();
                }}
                class="rounded-lg border border-border bg-surface-panel px-3 py-1.5 hover:bg-accent disabled:opacity-45"
              >
                <Text class="text-xs font-medium text-fg-secondary">
                  {t('settings.refreshRuntime')}
                </Text>
              </Button>
            </View>

            <View class="gap-1 border-t border-border pt-3">
              <Text class="text-xs font-medium text-fg-secondary">
                {t('settings.appRootLabel')}
              </Text>
              <Input
                testID="input-app-root"
                value={props.store.draft().appRootDir}
                placeholder={t('settings.appRootPlaceholder')}
                onChange={({ value }) => props.store.updateDraft({ appRootDir: value })}
                class="rounded-lg border border-input bg-surface-elevated px-3 py-1.5 font-mono text-xs text-foreground"
              />
              <Text class="text-xs text-muted-foreground">{t('settings.appRootHint')}</Text>
            </View>
          </View>

          {/* Section 3: Collapsible Diagnostics Logs (collapsed by default) */}
          <Collapsible
            open={props.store.diagnosticsOpen()}
            reveal
            class="rounded-xl border border-border bg-card px-4 py-3"
            content={
              <View class="mt-3 gap-2.5 border-t border-border pt-3">
                <View class="flex-row items-center justify-between gap-2">
                  <Text testID="logs-count" class="text-xs text-muted-foreground">
                    {t('logs.count', {
                      count: props.store.logs().length,
                      max: MAX_LOG_LINES,
                    })}
                  </Text>

                  <View class="flex-row items-center gap-1.5">
                    <Button
                      testID="btn-copy-logs"
                      disabled={props.store.logs().length === 0}
                      onPress={() => {
                        void props.store.copyLogs();
                      }}
                      class="rounded-md border border-border-strong bg-surface-elevated px-2.5 py-1 hover:bg-accent disabled:opacity-45"
                    >
                      <Text class="text-xs font-medium text-foreground">{t('logs.copy')}</Text>
                    </Button>

                    <Button
                      testID="btn-clear-logs"
                      disabled={props.store.logs().length === 0}
                      onPress={() => props.store.clearLogs()}
                      class="rounded-md border border-border bg-surface-panel px-2.5 py-1 hover:bg-accent disabled:opacity-45"
                    >
                      <Text class="text-xs font-medium text-fg-secondary">{t('logs.clear')}</Text>
                    </Button>
                  </View>
                </View>

                <If when={props.store.lastScriptPath()}>
                  {(scriptPath) => (
                    <Text class="truncate font-mono text-xs text-muted-foreground">
                      {t('logs.scriptPath', { path: scriptPath() })}
                    </Text>
                  )}
                </If>

                <If when={logsNoticeText(props.store.notice())}>
                  {(noticeText) => <Text class="text-xs text-fg-secondary">{noticeText()}</Text>}
                </If>

                <View
                  class="h-40 overflow-hidden rounded-lg border border-border"
                  style={{ backgroundColor: token('terminal-bg') }}
                >
                  <Scroll testID="logs-scroll" class="flex-1">
                    <View class="gap-1 p-3">
                      <If
                        when={props.store.logs().length > 0}
                        else={
                          <Text
                            testID="logs-empty"
                            class="font-mono text-xs"
                            style={{ color: token('terminal-muted') }}
                          >
                            {t('logs.empty')}
                          </Text>
                        }
                      >
                        <View selectable class="gap-1">
                          <Each of={props.store.logs()} key={(entry) => entry.id}>
                            {(entry) => (
                              <Text
                                class="font-mono text-xs leading-5"
                                style={{ color: logStreamColor(entry().stream) }}
                              >
                                {`[${entry().timestamp}] [${entry().stream}] ${entry().text}`}
                              </Text>
                            )}
                          </Each>
                        </View>
                      </If>
                    </View>
                  </Scroll>
                </View>
              </View>
            }
          >
            <Button
              testID="btn-toggle-diagnostics"
              expanded={props.store.diagnosticsOpen()}
              onPress={() => props.store.setDiagnosticsOpen(!props.store.diagnosticsOpen())}
              class="flex-row items-center justify-between"
            >
              <Text class="text-xs font-semibold text-fg-secondary">
                {`${t('logs.title')}${props.store.logs().length > 0 ? ` (${props.store.logs().length})` : ''}`}
              </Text>
              <Text class="text-xs text-muted-foreground">
                {props.store.diagnosticsOpen() ? '−' : '+'}
              </Text>
            </Button>
          </Collapsible>
        </View>
      </Scroll>

      {/* Pinned Save / Reset Footer with Validation & Saved Feedback */}
      <View class="gap-2 border-t border-border bg-surface-panel px-4 py-2.5">
        <If when={props.store.draftError()}>
          {(errorCode) => (
            <View
              testID="config-error-banner"
              class="rounded-lg border px-3 py-1.5"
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

        <If when={settingsNoticeText(props.store.notice())}>
          {(noticeText) => (
            <View
              testID="config-notice-banner"
              class="rounded-lg border px-3 py-1.5"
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

        <View class="flex-row items-center justify-between gap-2">
          <Button
            testID="btn-reset-settings"
            onPress={() => {
              void props.store.resetSettings();
            }}
            class="rounded-lg border border-border-strong bg-surface-elevated px-3.5 py-2 hover:bg-accent"
          >
            <Text class="text-xs font-medium text-fg-secondary">{t('settings.reset')}</Text>
          </Button>

          <Button
            testID="btn-save-settings"
            onPress={() => {
              void props.store.saveDraft();
            }}
            class="rounded-lg bg-primary px-5 py-2 active:bg-primary/90"
          >
            <Text class="text-xs font-semibold text-primary-foreground">{t('settings.save')}</Text>
          </Button>
        </View>
      </View>
    </View>
  );
}
