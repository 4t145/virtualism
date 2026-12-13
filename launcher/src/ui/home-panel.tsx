import { Image, Text, token, View } from 'nsh';
import { Button } from 'nsh/base';
import { t } from 'nsh/i18n';
import appIcon from '../../assets/icon.png';
import type { UpdateApplyPhase } from '../model/app-updater';
import { assertNever } from '../model/host-adapter';
import type { FeedbackNotice, LauncherStore } from '../model/launcher-store';
import type { ProvisionPhase } from '../model/node-runtime';
import type { ServiceState } from '../model/service-supervisor';

export interface HomePanelProps {
  readonly store: LauncherStore;
}

interface HomeStatusVisual {
  readonly label: string;
  readonly dotColor: string;
  readonly bgColor: string;
  readonly textColor: string;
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

function resolveStatusVisual(state: ServiceState): HomeStatusVisual {
  switch (state.kind) {
    case 'idle':
      return {
        label: t('status.idle'),
        dotColor: token('muted-foreground'),
        bgColor: token('surface-panel'),
        textColor: token('fg-secondary'),
      };
    case 'provisioning-node':
      return {
        label: t('home.provisioningStatus', {
          detail: formatProvisionPhase(state.phase, state.detail),
        }),
        dotColor: token('status-warning'),
        bgColor: token('status-warning-soft'),
        textColor: token('status-warning'),
      };
    case 'bootstrapping-deps':
      return {
        label: t('status.bootstrappingDeps'),
        dotColor: token('status-warning'),
        bgColor: token('status-warning-soft'),
        textColor: token('status-warning'),
      };
    case 'starting':
      return {
        label: t('status.starting'),
        dotColor: token('status-warning'),
        bgColor: token('status-warning-soft'),
        textColor: token('status-warning'),
      };
    case 'running':
      return {
        label: t('status.running'),
        dotColor: token('status-success'),
        bgColor: token('status-success-soft'),
        textColor: token('status-success'),
      };
    case 'stopping':
      return {
        label: t('status.stopping'),
        dotColor: token('muted-foreground'),
        bgColor: token('surface-panel'),
        textColor: token('fg-secondary'),
      };
    case 'error':
      return {
        label: t('status.error'),
        dotColor: token('status-danger'),
        bgColor: token('status-danger-soft'),
        textColor: token('status-danger'),
      };
    default:
      return assertNever(state);
  }
}

function resolveInlineNotice(notice: FeedbackNotice): {
  readonly text: string;
  readonly color: string;
} | null {
  switch (notice.kind) {
    case 'copied-url':
      return { text: t('home.copiedUrl'), color: token('status-success') };
    case 'copy-failed':
      return { text: t('home.copyFailed'), color: token('status-danger') };
    case 'open-failed':
      return { text: t('home.openFailed'), color: token('status-danger') };
    default:
      return null;
  }
}

function formatUpdatePhase(phase: UpdateApplyPhase): string {
  switch (phase) {
    case 'stopping-service':
      return t('update.phaseStopping');
    case 'downloading':
      return t('update.phaseDownloading');
    case 'verifying':
      return t('update.phaseVerifying');
    case 'extracting':
      return t('update.phaseExtracting');
    case 'syncing':
      return t('update.phaseSyncing');
    case 'restarting':
      return t('update.phaseRestarting');
    default:
      return assertNever(phase);
  }
}

export function HomePanel(props: HomePanelProps) {
  const serviceState = () => props.store.serviceState();
  const runtimeState = () => props.store.runtimeState();
  const updateState = () => props.store.updateState();
  const statusVisual = () => resolveStatusVisual(serviceState());

  const isRunning = () => serviceState().kind === 'running';
  const isCancellableSetup = () =>
    serviceState().kind === 'provisioning-node' || serviceState().kind === 'bootstrapping-deps';
  const isStarting = () => serviceState().kind === 'starting';
  const isStopping = () => serviceState().kind === 'stopping';
  const isError = () => serviceState().kind === 'error';
  const isUpdating = () => updateState().kind === 'updating';
  const availableUpdate = () => {
    const state = updateState();
    return state.kind === 'available' ? state : null;
  };
  const updatingInfo = () => {
    const state = updateState();
    return state.kind === 'updating' ? state : null;
  };
  const updatedInfo = () => {
    const state = updateState();
    return state.kind === 'updated' ? state : null;
  };
  const updateErrorInfo = () => {
    const state = updateState();
    return state.kind === 'error' ? state : null;
  };
  const needsAutoNodeInstall = () =>
    serviceState().kind === 'idle' && runtimeState().kind === 'missing';
  const showSubtleLogsEntry = (): boolean => {
    const kind = serviceState().kind;
    return (
      kind === 'provisioning-node' ||
      kind === 'bootstrapping-deps' ||
      kind === 'starting' ||
      kind === 'running' ||
      (kind === 'idle' && props.store.logs().length > 0)
    );
  };

  const nonRunningButtonLabel = (): string => {
    const state = serviceState();
    switch (state.kind) {
      case 'idle':
      case 'error':
        return t('home.startService');
      case 'provisioning-node':
      case 'bootstrapping-deps':
        return t('home.cancelProvision');
      case 'starting':
        return t('home.startingService');
      case 'stopping':
        return t('home.stoppingService');
      case 'running':
        return t('home.stopService');
      default:
        return assertNever(state);
    }
  };

  const errorMessage = (): string => {
    const state = serviceState();
    return state.kind === 'error' ? `[${state.code}] ${state.message}` : '';
  };

  const runningEntryUrl = (): string => {
    const state = serviceState();
    return state.kind === 'running' ? state.entryUrl : '';
  };

  const handleNonRunningButtonPress = (): void => {
    if (isUpdating()) {
      return;
    }
    if (isCancellableSetup()) {
      props.store.stopService();
      return;
    }
    if (!isStarting() && !isStopping()) {
      void props.store.startService();
    }
  };

  return (
    <View class="flex-1 px-8 pb-3 pt-1">
      <View
        class={
          isRunning()
            ? 'flex-1 items-center justify-center gap-2.5'
            : 'flex-1 items-center justify-center gap-4'
        }
      >
        {/* Brand & Status Centerpiece */}
        <View class={isRunning() ? 'items-center gap-1.5' : 'items-center gap-2.5'}>
          <View
            class={
              isRunning()
                ? 'overflow-hidden rounded-xl border border-border bg-surface-elevated p-1'
                : 'overflow-hidden rounded-2xl border border-border bg-surface-elevated p-1.5'
            }
          >
            <Image
              testID="home-brand-icon"
              src={appIcon}
              class={
                isRunning()
                  ? 'size-10 rounded-lg object-contain'
                  : 'size-14 rounded-xl object-contain'
              }
            />
          </View>

          <Text
            testID="app-title"
            class={
              isRunning()
                ? 'text-lg font-semibold text-foreground'
                : 'text-xl font-semibold text-foreground'
            }
          >
            {t('app.title')}
          </Text>

          <View
            testID="service-status-line"
            class="flex-row items-center gap-2 rounded-full border border-border px-3 py-1"
            style={{ backgroundColor: statusVisual().bgColor }}
          >
            <View
              class="size-2 rounded-full"
              style={{ backgroundColor: statusVisual().dotColor }}
            />
            <Text
              testID="service-status-label"
              class="text-xs font-medium"
              style={{ color: statusVisual().textColor }}
            >
              {statusVisual().label}
            </Text>
          </View>

          <If when={needsAutoNodeInstall()}>
            <Text testID="home-runtime-hint" class="text-center text-xs text-muted-foreground">
              {t('home.autoInstallNodeHint')}
            </Text>
          </If>
        </View>

        {/* Inline Error Banner (only on launch failure) */}
        <If when={isError()}>
          <View
            testID="service-error-banner"
            class="w-full max-w-md gap-2 rounded-xl border px-3.5 py-2.5"
            style={{
              backgroundColor: token('status-danger-soft'),
              borderColor: token('status-danger'),
            }}
          >
            <Text class="text-xs" style={{ color: token('status-danger') }}>
              {errorMessage()}
            </Text>
            <Button
              testID="btn-error-logs"
              onPress={() => props.store.openLogs()}
              class="self-start rounded-md border border-border bg-surface-elevated px-2.5 py-1 hover:bg-accent"
            >
              <Text class="text-xs font-medium text-foreground">{t('home.viewLogs')}</Text>
            </Button>
          </View>
        </If>

        {/* Running State: Live Endpoint Card + Primary Open Action + Secondary Stop */}
        <If
          when={isRunning()}
          else={
            <Button
              testID="btn-toggle-service"
              disabled={isStarting() || isStopping() || isUpdating()}
              onPress={handleNonRunningButtonPress}
              class={
                isCancellableSetup()
                  ? 'mt-1 min-w-40 items-center justify-center rounded-xl border border-border-strong bg-surface-elevated px-6 py-2.5 hover:bg-accent disabled:opacity-55'
                  : 'mt-1 min-w-44 items-center justify-center rounded-xl bg-primary px-8 py-3 active:bg-primary/90 disabled:opacity-55'
              }
            >
              <Text
                class={
                  isCancellableSetup()
                    ? 'text-sm font-medium text-foreground'
                    : 'text-sm font-semibold text-primary-foreground'
                }
              >
                {nonRunningButtonLabel()}
              </Text>
            </Button>
          }
        >
          <View
            testID="running-endpoint-card"
            class="w-full max-w-md gap-3 rounded-xl border border-border bg-card p-4"
          >
            <View class="flex-row items-center justify-between gap-2">
              <Text class="text-xs font-medium text-muted-foreground">
                {t('home.endpointLabel')}
              </Text>
              <If when={resolveInlineNotice(props.store.notice())}>
                {(feedback) => (
                  <Text
                    testID="home-notice-banner"
                    class="text-xs font-medium"
                    style={{ color: feedback().color }}
                  >
                    {feedback().text}
                  </Text>
                )}
              </If>
            </View>

            <View class="flex-row items-center gap-2 rounded-lg border border-border bg-surface-panel py-1 pl-3 pr-1">
              <View selectable class="flex-1 overflow-hidden">
                <Text testID="endpoint-url" class="truncate font-mono text-xs text-foreground">
                  {runningEntryUrl()}
                </Text>
              </View>

              <Button
                testID="btn-copy-url"
                onPress={() => {
                  void props.store.copyEntryUrl();
                }}
                class="items-center justify-center rounded-md border border-border bg-surface-elevated px-2.5 py-1 hover:bg-accent"
              >
                <Text class="text-xs font-medium text-foreground">{t('home.copyUrl')}</Text>
              </Button>
            </View>

            <View class="flex-row items-center gap-2.5">
              <Button
                testID="btn-open-workspace"
                disabled={isUpdating()}
                onPress={() => {
                  void props.store.openWorkspace();
                }}
                class="flex-1 items-center justify-center rounded-lg bg-primary px-4 py-2.5 active:bg-primary/90 disabled:opacity-55"
              >
                <Text class="text-sm font-semibold text-primary-foreground">
                  {t('home.openWorkspace')}
                </Text>
              </Button>

              <Button
                testID="btn-toggle-service"
                disabled={isUpdating()}
                onPress={() => props.store.stopService()}
                class="items-center justify-center rounded-lg border border-border-strong bg-surface-elevated px-4 py-2.5 hover:bg-accent disabled:opacity-55"
              >
                <Text class="text-sm font-medium text-foreground">{t('home.stopService')}</Text>
              </Button>
            </View>
          </View>
        </If>

        {/* Minimalist Update Notification Pill (zero DOM rendered when idle/checking/up-to-date) */}
        <If when={availableUpdate()}>
          {(info) => (
            <View
              testID="home-update-available-bar"
              class="flex-row items-center gap-2.5 rounded-full border border-border bg-surface-panel py-1 pl-3.5 pr-1.5"
            >
              <Text class="text-xs font-medium text-fg-secondary">
                {t('update.availableTitle', { version: info().manifest.version })}
              </Text>
              <Button
                testID="btn-apply-update"
                onPress={() => {
                  void props.store.applyUpdate();
                }}
                class="rounded-full bg-primary px-3 py-1 active:bg-primary/90"
              >
                <Text class="text-xs font-semibold text-primary-foreground">
                  {info().requiresLauncherUpgrade
                    ? t('update.downloadLauncherAction')
                    : t('update.applyAction')}
                </Text>
              </Button>
            </View>
          )}
        </If>

        <If when={updatingInfo()}>
          {(info) => (
            <View
              testID="home-update-progress-pill"
              class="flex-row items-center gap-2 rounded-full border border-border px-3.5 py-1"
              style={{ backgroundColor: token('status-warning-soft') }}
            >
              <View
                class="size-2 rounded-full"
                style={{ backgroundColor: token('status-warning') }}
              />
              <Text class="text-xs font-medium" style={{ color: token('status-warning') }}>
                {formatUpdatePhase(info().phase)}
              </Text>
            </View>
          )}
        </If>

        <If when={updatedInfo()}>
          {(info) => (
            <View
              testID="home-update-done-pill"
              class="flex-row items-center gap-2 rounded-full border border-border px-3.5 py-1"
              style={{ backgroundColor: token('status-success-soft') }}
            >
              <View
                class="size-2 rounded-full"
                style={{ backgroundColor: token('status-success') }}
              />
              <Text class="text-xs font-medium" style={{ color: token('status-success') }}>
                {t('update.updatedNotice', { version: info().version })}
              </Text>
            </View>
          )}
        </If>

        <If when={updateErrorInfo()}>
          {(info) => (
            <View
              testID="home-update-error-pill"
              class="w-full max-w-md rounded-xl border px-3.5 py-2"
              style={{
                backgroundColor: token('status-danger-soft'),
                borderColor: token('status-danger'),
              }}
            >
              <Text class="text-xs font-medium" style={{ color: token('status-danger') }}>
                {t('update.statusError', { code: info().code, message: info().message })}
              </Text>
            </View>
          )}
        </If>
      </View>

      <If when={showSubtleLogsEntry()}>
        <View class="items-center pt-1">
          <Button
            testID="btn-open-logs"
            onPress={() => props.store.openLogs()}
            class="rounded-md px-2.5 py-0.5"
          >
            <Text class="text-xs text-muted-foreground hover:text-foreground">
              {t('home.viewLogs')}
            </Text>
          </Button>
        </View>
      </If>
    </View>
  );
}
