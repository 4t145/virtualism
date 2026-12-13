import { Scroll, Text, token, View } from 'nsh';
import { Button, Input, Switch } from 'nsh/base';
import { t } from 'nsh/i18n';
import { type AppUpdateState, LAUNCHER_VERSION, type UpdateApplyPhase } from '../model/app-updater';
import { assertNever } from '../model/host-adapter';
import type { FeedbackNotice, LauncherStore } from '../model/launcher-store';
import type {
  ConcreteNodeMirrorId,
  ConcreteNpmRegistryId,
  EndpointProbeSample,
  NetworkProbeState,
  NodeMirrorPreference,
  NpmRegistryPreference,
  ProxyMode,
} from '../model/network-probe';
import type { NodeRuntimeState, ProvisionPhase } from '../model/node-runtime';
import type { BundleMeta } from '../model/service-supervisor';
import type { SettingsValidationErrorCode } from '../model/settings';

export interface SettingsPanelProps {
  readonly store: LauncherStore;
}

const PROXY_MODE_OPTIONS: readonly ProxyMode[] = ['system', 'custom', 'direct'];
const NODE_MIRROR_OPTIONS: readonly NodeMirrorPreference[] = [
  'auto',
  'npmmirror',
  'tuna',
  'official',
];
const NPM_REGISTRY_OPTIONS: readonly NpmRegistryPreference[] = ['auto', 'npmmirror', 'official'];

function proxyModeLabel(mode: ProxyMode): string {
  switch (mode) {
    case 'system':
      return t('settings.proxySystem');
    case 'custom':
      return t('settings.proxyCustom');
    case 'direct':
      return t('settings.proxyDirect');
    default:
      return assertNever(mode);
  }
}

function mirrorName(id: ConcreteNodeMirrorId | ConcreteNpmRegistryId): string {
  switch (id) {
    case 'npmmirror':
      return t('settings.mirrorNpmmirror');
    case 'tuna':
      return t('settings.mirrorTuna');
    case 'official':
      return t('settings.mirrorOfficial');
    default:
      return assertNever(id);
  }
}

function mirrorOptionLabel(name: string, sample: EndpointProbeSample | null): string {
  if (sample === null) {
    return name;
  }
  return sample.ok && sample.latencyMs !== null
    ? t('settings.mirrorLatency', { name, latency: String(sample.latencyMs) })
    : t('settings.mirrorUnreachable', { name });
}

function nodeMirrorOptionLabel(option: NodeMirrorPreference, probe: NetworkProbeState): string {
  if (option === 'auto') {
    return t('settings.mirrorAuto');
  }
  return mirrorOptionLabel(
    mirrorName(option),
    probe.kind === 'ready' ? probe.nodeMirrors[option] : null,
  );
}

function npmRegistryOptionLabel(option: NpmRegistryPreference, probe: NetworkProbeState): string {
  if (option === 'auto') {
    return t('settings.mirrorAuto');
  }
  return mirrorOptionLabel(
    mirrorName(option),
    probe.kind === 'ready' ? probe.npmRegistries[option] : null,
  );
}

function probeSummaryText(probe: NetworkProbeState): string {
  switch (probe.kind) {
    case 'idle':
      return t('settings.probeSummaryIdle');
    case 'probing':
      return t('settings.probeSummaryProbing');
    case 'ready': {
      const proxy =
        probe.detectedSystemProxy !== null
          ? t('settings.systemProxyDetected')
          : t('settings.systemProxyNone');
      const fastest = probe.fastestNodeMirror;
      const latency = fastest !== null ? probe.nodeMirrors[fastest].latencyMs : null;
      if (fastest === null || latency === null) {
        return t('settings.probeSummaryNoMirror', { proxy });
      }
      return t('settings.probeSummaryReady', {
        mirror: mirrorName(fastest),
        latency: String(latency),
        proxy,
      });
    }
    default:
      return assertNever(probe);
  }
}

interface OptionPillProps {
  readonly testID: string;
  readonly selected: boolean;
  readonly label: string;
  readonly onPress: () => void;
}

function OptionPill(props: OptionPillProps) {
  return (
    <Button
      testID={props.testID}
      selected={props.selected}
      onPress={props.onPress}
      class={
        props.selected
          ? 'items-center rounded-lg border border-primary bg-primary px-2.5 py-1'
          : 'items-center rounded-lg border border-border-strong bg-surface-panel px-2.5 py-1 hover:bg-accent'
      }
    >
      <Text
        class={
          props.selected
            ? 'text-xs font-semibold text-primary-foreground'
            : 'text-xs font-medium text-foreground'
        }
      >
        {props.label}
      </Text>
    </Button>
  );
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
    case 'INVALID_PROXY_URL':
      return t('settings.errorProxyUrlInvalid');
    case 'INVALID_UPDATE_MANIFEST_URL':
      return t('settings.errorUpdateManifestUrlInvalid');
    default:
      return assertNever(code);
  }
}

function formatUpdatePhaseForSettings(phase: UpdateApplyPhase): string {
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

function formatBundleVersionLine(localMeta: BundleMeta | null): string {
  if (localMeta !== null) {
    return t('update.versionWithBuild', {
      launcherVersion: LAUNCHER_VERSION,
      bundleVersion: localMeta.version,
      buildId: localMeta.buildId,
    });
  }
  return t('update.versionDevOnly', { launcherVersion: LAUNCHER_VERSION });
}

function formatUpdateStatusLine(state: AppUpdateState): {
  readonly text: string;
  readonly color: string;
} {
  switch (state.kind) {
    case 'idle':
      return { text: t('update.statusIdle'), color: token('muted-foreground') };
    case 'checking':
      return { text: t('update.statusChecking'), color: token('fg-secondary') };
    case 'up-to-date':
      return { text: t('update.statusUpToDate'), color: token('status-success') };
    case 'available':
      return {
        text: state.requiresLauncherUpgrade
          ? t('update.statusLauncherUpgradeRequired', {
              version: state.manifest.version,
              minLauncher: state.manifest.minLauncherVersion,
            })
          : t('update.statusAvailable', {
              version: state.manifest.version,
              buildId: state.manifest.buildId,
            }),
        color: token('primary'),
      };
    case 'updating':
      return {
        text: formatUpdatePhaseForSettings(state.phase),
        color: token('status-warning'),
      };
    case 'updated':
      return {
        text: t('update.updatedNotice', { version: state.version }),
        color: token('status-success'),
      };
    case 'error':
      return {
        text: t('update.statusError', { code: state.code, message: state.message }),
        color: token('status-danger'),
      };
    default:
      return assertNever(state);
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
      kind === 'provisioning-node' ||
      kind === 'bootstrapping-deps'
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
  const networkProbe = () => props.store.networkProbeState();
  const updateState = () => props.store.updateState();
  const updateStatus = () => formatUpdateStatusLine(updateState());
  const isUpdateBusy = () => {
    const kind = updateState().kind;
    return kind === 'checking' || kind === 'updating';
  };
  const availableUpdate = () => {
    const state = updateState();
    return state.kind === 'available' ? state : null;
  };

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

          {/* Section 2: Network Proxy & Domestic Mirrors */}
          <View class="gap-3.5 rounded-xl border border-border bg-card p-4">
            <View class="gap-1">
              <View class="flex-row items-center justify-between gap-2">
                <Text class="text-xs font-semibold text-muted-foreground">
                  {t('settings.sectionMirrors')}
                </Text>
                <Button
                  testID="btn-probe-network"
                  disabled={networkProbe().kind === 'probing'}
                  onPress={() => {
                    void props.store.probeNetwork();
                  }}
                  class="rounded-md border border-border bg-surface-panel px-2.5 py-1 hover:bg-accent disabled:opacity-45"
                >
                  <Text class="text-xs font-medium text-fg-secondary">
                    {t('settings.probeNetwork')}
                  </Text>
                </Button>
              </View>
              <Text testID="network-probe-summary" class="text-xs text-muted-foreground">
                {probeSummaryText(networkProbe())}
              </Text>
            </View>

            <View class="gap-1.5">
              <Text class="text-xs font-medium text-fg-secondary">
                {t('settings.proxyModeLabel')}
              </Text>
              <View class="flex-row flex-wrap gap-2">
                <Each of={PROXY_MODE_OPTIONS} key={(mode) => mode}>
                  {(mode) => (
                    <OptionPill
                      testID={`proxy-${mode()}`}
                      selected={props.store.draft().proxyMode === mode()}
                      label={proxyModeLabel(mode())}
                      onPress={() => props.store.updateDraft({ proxyMode: mode() })}
                    />
                  )}
                </Each>
              </View>
              <If when={props.store.draft().proxyMode === 'custom'}>
                <View class="gap-1">
                  <Input
                    testID="input-proxy-url"
                    value={props.store.draft().proxyUrl}
                    placeholder={t('settings.proxyUrlPlaceholder')}
                    onChange={({ value }) => props.store.updateDraft({ proxyUrl: value })}
                    class="rounded-lg border border-input bg-surface-elevated px-3 py-1.5 font-mono text-xs text-foreground"
                  />
                  <Text class="text-xs text-muted-foreground">{t('settings.proxyCustomHint')}</Text>
                </View>
              </If>
            </View>

            <View class="gap-1.5">
              <Text class="text-xs font-medium text-fg-secondary">
                {t('settings.nodeMirrorLabel')}
              </Text>
              <View class="flex-row flex-wrap gap-2">
                <Each of={NODE_MIRROR_OPTIONS} key={(option) => option}>
                  {(option) => (
                    <OptionPill
                      testID={`node-mirror-${option()}`}
                      selected={props.store.draft().nodeMirror === option()}
                      label={nodeMirrorOptionLabel(option(), networkProbe())}
                      onPress={() => props.store.updateDraft({ nodeMirror: option() })}
                    />
                  )}
                </Each>
              </View>
            </View>

            <View class="gap-1.5">
              <Text class="text-xs font-medium text-fg-secondary">
                {t('settings.npmRegistryLabel')}
              </Text>
              <View class="flex-row flex-wrap gap-2">
                <Each of={NPM_REGISTRY_OPTIONS} key={(option) => option}>
                  {(option) => (
                    <OptionPill
                      testID={`npm-registry-${option()}`}
                      selected={props.store.draft().npmRegistry === option()}
                      label={npmRegistryOptionLabel(option(), networkProbe())}
                      onPress={() => props.store.updateDraft({ npmRegistry: option() })}
                    />
                  )}
                </Each>
              </View>
            </View>
          </View>

          {/* Section 3: Node.js 24 Runtime & Application Directory (Unified Scope) */}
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

          {/* Section 4: Version & Automatic Updates */}
          <View class="gap-3.5 rounded-xl border border-border bg-card p-4">
            <Text class="text-xs font-semibold text-muted-foreground">
              {t('settings.sectionUpdates')}
            </Text>

            <View class="gap-1 rounded-lg border border-border bg-surface-panel px-3 py-2.5">
              <Text testID="bundle-version-summary" class="text-xs font-semibold text-foreground">
                {formatBundleVersionLine(props.store.localBundleMeta())}
              </Text>
              <Text
                testID="update-status-text"
                class="text-xs font-medium"
                style={{ color: updateStatus().color }}
              >
                {updateStatus().text}
              </Text>
            </View>

            <View class="flex-row flex-wrap items-center gap-2">
              <Button
                testID="btn-check-updates"
                disabled={isUpdateBusy()}
                onPress={() => {
                  void props.store.checkForUpdates({ silent: false });
                }}
                class="rounded-lg border border-border-strong bg-surface-elevated px-3 py-1.5 hover:bg-accent disabled:opacity-45"
              >
                <Text class="text-xs font-medium text-foreground">
                  {updateState().kind === 'checking'
                    ? t('settings.checkingUpdates')
                    : t('settings.checkUpdates')}
                </Text>
              </Button>

              <If when={availableUpdate()}>
                {(info) => (
                  <Button
                    testID="btn-settings-apply-update"
                    onPress={() => {
                      void props.store.applyUpdate();
                    }}
                    class="rounded-lg bg-primary px-3 py-1.5 active:bg-primary/90"
                  >
                    <Text class="text-xs font-semibold text-primary-foreground">
                      {info().requiresLauncherUpgrade
                        ? t('update.downloadLauncherAction')
                        : t('update.applyAction')}
                    </Text>
                  </Button>
                )}
              </If>
            </View>

            <View class="gap-1 border-t border-border pt-3">
              <Text class="text-xs font-medium text-fg-secondary">
                {t('settings.updateManifestUrlLabel')}
              </Text>
              <Input
                testID="input-update-manifest-url"
                value={props.store.draft().updateManifestUrl}
                placeholder={t('settings.updateManifestUrlPlaceholder')}
                onChange={({ value }) => props.store.updateDraft({ updateManifestUrl: value })}
                class="rounded-lg border border-input bg-surface-elevated px-3 py-1.5 font-mono text-xs text-foreground"
              />
              <Text class="text-xs text-muted-foreground">
                {t('settings.updateManifestUrlHint')}
              </Text>
            </View>
          </View>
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
