import { Scroll, signal, Text, token, View } from 'nsh';
import { Button, Collapsible } from 'nsh/base';
import { t } from 'nsh/i18n';
import { assertNever } from '../model/host-adapter';
import type { FeedbackNotice, LauncherStore } from '../model/launcher-store';
import type { NodeRuntimeState, ProvisionPhase } from '../model/node-runtime';
import type { ServiceState } from '../model/service-supervisor';

export interface OverviewPanelProps {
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

function describeServiceState(state: ServiceState): string {
  switch (state.kind) {
    case 'idle':
      return t('overview.serviceDescriptionIdle');
    case 'provisioning-node':
      return t('overview.serviceDescriptionProvisioning', {
        detail: formatProvisionPhase(state.phase, state.detail),
      });
    case 'starting':
      return t('overview.serviceDescriptionStarting', { pid: state.pid });
    case 'running':
      return t('overview.serviceDescriptionRunning', { pid: state.pid });
    case 'stopping':
      return t('overview.serviceDescriptionStopping', { pid: state.pid });
    case 'error':
      return state.message;
    default:
      return assertNever(state);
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
        label: t('overview.runtimeSourceProbing'),
        bg: token('secondary'),
        fg: token('secondary-foreground'),
      };
    case 'ready':
      return {
        label:
          state.source === 'managed'
            ? t('overview.runtimeSourceManaged')
            : t('overview.runtimeSourceSystem'),
        bg: token('status-success-soft'),
        fg: token('status-success'),
      };
    case 'missing':
      return {
        label: t('overview.runtimeSourceMissing'),
        bg: token('status-warning-soft'),
        fg: token('status-warning'),
      };
    case 'installing':
      return {
        label: t('overview.runtimeSourceInstalling'),
        bg: token('status-warning-soft'),
        fg: token('status-warning'),
      };
    case 'error':
      return {
        label: t('overview.runtimeSourceError'),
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
      return t('overview.runtimeSourceProbing');
    case 'ready':
      return t('overview.runtimeReadySummary', {
        version: state.version.raw,
        source:
          state.source === 'managed'
            ? t('overview.runtimeSourceManaged')
            : t('overview.runtimeSourceSystem'),
      });
    case 'missing':
      return state.reason === 'outdated' && state.foundVersion !== undefined
        ? t('overview.runtimeOutdatedSummary', { version: state.foundVersion })
        : t('overview.runtimeMissingSummary');
    case 'installing':
      return formatProvisionPhase(state.phase, state.version);
    case 'error':
      return `[${state.code}] ${state.message}`;
    default:
      return assertNever(state);
  }
}

function overviewNoticeText(notice: FeedbackNotice): string | null {
  switch (notice.kind) {
    case 'copied-url':
      return t('overview.copiedUrl');
    case 'copy-failed':
      return t('overview.copyFailed');
    case 'open-failed':
      return t('overview.openFailed');
    default:
      return null;
  }
}

export function OverviewPanel(props: OverviewPanelProps) {
  const detailsOpen = signal(false);

  const serviceState = () => props.store.serviceState();
  const runtimeState = () => props.store.runtimeState();
  const isRunning = () => serviceState().kind === 'running';
  const isActive = () => {
    const kind = serviceState().kind;
    return kind === 'starting' || kind === 'running';
  };
  const isTransitioning = () => {
    const kind = serviceState().kind;
    return kind === 'provisioning-node' || kind === 'stopping';
  };
  const isInstallingNode = () => runtimeState().kind === 'installing';
  const isProbingNode = () => runtimeState().kind === 'probing';

  const endpointText = () => {
    const state = serviceState();
    if (state.kind === 'running') {
      return state.entryUrl;
    }
    return t('overview.endpointConfiguredPreview', { url: props.store.endpointPreview() });
  };

  const handleToggleService = () => {
    if (isActive()) {
      props.store.stopService();
      return;
    }
    void props.store.startService();
  };

  return (
    <Scroll class="flex-1">
      <View class="gap-4 p-5">
        {/* Primary Service Control Deck */}
        <View class="gap-4 rounded-xl border border-border bg-card p-5">
          <View class="gap-1">
            <Text class="text-base font-semibold text-card-foreground">
              {t('overview.serviceTitle')}
            </Text>
            <Text testID="service-description" class="text-sm text-fg-secondary">
              {describeServiceState(serviceState())}
            </Text>
          </View>

          <View
            selectable
            class="gap-1 rounded-lg border border-border bg-surface-panel px-3.5 py-2.5"
          >
            <Text class="text-xs font-medium text-muted-foreground">
              {t('overview.endpointLabel')}
            </Text>
            <Text testID="endpoint-url" class="font-mono text-sm text-foreground">
              {endpointText()}
            </Text>
          </View>

          <If when={serviceState().kind === 'error'}>
            {() => {
              const state = serviceState();
              const message = state.kind === 'error' ? `[${state.code}] ${state.message}` : '';
              return (
                <View
                  testID="service-error-banner"
                  class="rounded-lg border px-3 py-2"
                  style={{
                    backgroundColor: token('status-danger-soft'),
                    borderColor: token('status-danger'),
                  }}
                >
                  <Text class="text-xs" style={{ color: token('status-danger') }}>
                    {message}
                  </Text>
                </View>
              );
            }}
          </If>

          <If when={overviewNoticeText(props.store.notice())}>
            {(message) => (
              <View
                testID="overview-notice-banner"
                class="rounded-lg border border-border bg-surface-panel px-3 py-2"
              >
                <Text class="text-xs text-foreground">{message()}</Text>
              </View>
            )}
          </If>

          <View class="flex-row flex-wrap items-center gap-2.5">
            <Button
              testID="btn-toggle-service"
              disabled={isTransitioning()}
              onPress={handleToggleService}
              class={
                isActive()
                  ? 'rounded-lg border border-destructive bg-destructive px-4 py-2.5 disabled:opacity-50'
                  : 'rounded-lg bg-primary px-4 py-2.5 active:bg-primary/90 disabled:opacity-50'
              }
            >
              <Text class="text-sm font-semibold text-primary-foreground">
                {isActive() ? t('overview.stopService') : t('overview.startService')}
              </Text>
            </Button>

            <Button
              testID="btn-open-workspace"
              disabled={!isRunning()}
              onPress={() => {
                void props.store.openWorkspace();
              }}
              class="rounded-lg border border-border-strong bg-surface-elevated px-3.5 py-2.5 hover:bg-accent disabled:opacity-45"
            >
              <Text class="text-sm font-medium text-foreground">{t('overview.openWorkspace')}</Text>
            </Button>

            <Button
              testID="btn-copy-url"
              disabled={!isRunning()}
              onPress={() => {
                void props.store.copyEntryUrl();
              }}
              class="rounded-lg border border-border-strong bg-surface-elevated px-3.5 py-2.5 hover:bg-accent disabled:opacity-45"
            >
              <Text class="text-sm font-medium text-foreground">{t('overview.copyUrl')}</Text>
            </Button>
          </View>
        </View>

        {/* Node.js 24 Runtime Readiness Card */}
        <View class="gap-3.5 rounded-xl border border-border bg-card p-5">
          <View class="flex-row items-center justify-between gap-2">
            <Text class="text-base font-semibold text-card-foreground">
              {t('overview.runtimeTitle')}
            </Text>
            <View
              testID="runtime-source-badge"
              class="rounded-full px-2.5 py-1"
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

          <View class="gap-1">
            <Text testID="runtime-summary" class="text-sm text-foreground">
              {runtimeDetailText(runtimeState())}
            </Text>
            <If when={runtimeState().kind === 'ready'}>
              {() => {
                const state = runtimeState();
                const path = state.kind === 'ready' ? state.binaryPath : '';
                return (
                  <Text class="font-mono text-xs text-muted-foreground">
                    {t('overview.runtimeBinaryPath', { path })}
                  </Text>
                );
              }}
            </If>
            <Text class="text-xs text-muted-foreground">
              {props.store.settings().nodeMode === 'managed'
                ? t('overview.runtimePolicyManaged')
                : t('overview.runtimePolicyAuto')}
            </Text>
          </View>

          <View class="flex-row flex-wrap items-center gap-2.5">
            <Button
              testID="btn-install-node"
              disabled={isInstallingNode() || isActive() || isTransitioning()}
              onPress={() => {
                void props.store.installManagedNode();
              }}
              class="rounded-lg border border-border-strong bg-surface-elevated px-3.5 py-2 hover:bg-accent disabled:opacity-45"
            >
              <Text class="text-xs font-semibold text-foreground">
                {runtimeState().kind === 'ready' &&
                (() => {
                  const state = runtimeState();
                  return state.kind === 'ready' && state.source === 'managed';
                })()
                  ? t('overview.repairManagedNode')
                  : t('overview.installManagedNode')}
              </Text>
            </Button>

            <Button
              testID="btn-probe-node"
              disabled={isInstallingNode() || isProbingNode()}
              onPress={() => {
                void props.store.refreshRuntime();
              }}
              class="rounded-lg border border-border bg-surface-panel px-3 py-2 hover:bg-accent disabled:opacity-45"
            >
              <Text class="text-xs font-medium text-fg-secondary">
                {t('overview.refreshRuntime')}
              </Text>
            </Button>
          </View>
        </View>

        {/* Collapsible Launch Details */}
        <Collapsible
          open={detailsOpen()}
          reveal
          class="rounded-xl border border-border bg-card px-4 py-3"
          content={
            <View class="mt-2.5 gap-1.5 border-t border-border pt-2.5">
              <Text class="font-mono text-xs text-fg-secondary">
                {t('overview.detailsAppRoot', {
                  path:
                    props.store.settings().appRootDir.length > 0
                      ? props.store.settings().appRootDir
                      : t('overview.detailsAppRootUnset'),
                })}
              </Text>
              <If when={props.store.lastScriptPath()}>
                {(scriptPath) => (
                  <Text class="font-mono text-xs text-muted-foreground">
                    {t('overview.detailsScript', { path: scriptPath() })}
                  </Text>
                )}
              </If>
            </View>
          }
        >
          <Button
            testID="btn-launch-details"
            expanded={detailsOpen()}
            onPress={() => detailsOpen.update((open) => !open)}
            class="flex-row items-center justify-between"
          >
            <Text class="text-xs font-semibold text-fg-secondary">
              {t('overview.detailsTrigger')}
            </Text>
            <Text class="text-xs text-muted-foreground">{detailsOpen() ? '−' : '+'}</Text>
          </Button>
        </Collapsible>
      </View>
    </Scroll>
  );
}
