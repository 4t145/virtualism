import { locale as deviceLocale, signal } from 'nsh';
import { setLocale } from 'nsh/i18n';
import { type AppUpdateState, type CheckForUpdatesOptions, createAppUpdater } from './app-updater';
import type { LauncherHostAdapter } from './host-adapter';
import { createNetworkProber, type NetworkProbeState } from './network-probe';
import { createNodeRuntimeManager, type NodeRuntimeState } from './node-runtime';
import {
  type BundleMeta,
  createServiceSupervisor,
  type LogEntry,
  resolveLaunchScript,
  type ServiceState,
} from './service-supervisor';
import {
  createDefaultSettings,
  type LauncherLocale,
  type LauncherSettings,
  loadSettings,
  type NodeMode,
  resolveInitialLocale,
  type SettingsDraft,
  type SettingsValidationErrorCode,
  saveSettings,
  settingsToDraft,
  validateSettingsDraft,
} from './settings';

export type LauncherView = 'home' | 'settings' | 'logs';

export type FeedbackNotice =
  | { readonly kind: 'none' }
  | { readonly kind: 'copied-url' }
  | { readonly kind: 'copy-failed' }
  | { readonly kind: 'open-failed' }
  | { readonly kind: 'copied-logs' }
  | { readonly kind: 'settings-saved' }
  | { readonly kind: 'settings-reset' };

export interface LauncherStore {
  readonly activeView: () => LauncherView;
  readonly openSettings: () => void;
  readonly openLogs: () => void;
  readonly goHome: () => void;
  readonly activeLocale: () => LauncherLocale;
  readonly toggleLocale: () => Promise<void>;
  readonly settings: () => LauncherSettings;
  readonly draft: () => SettingsDraft;
  readonly updateDraft: (patch: Partial<SettingsDraft>) => void;
  readonly draftError: () => SettingsValidationErrorCode | null;
  readonly saveDraft: () => Promise<boolean>;
  readonly resetSettings: () => Promise<void>;
  readonly runtimeState: () => NodeRuntimeState;
  readonly networkProbeState: () => NetworkProbeState;
  readonly probeNetwork: () => Promise<void>;
  readonly serviceState: () => ServiceState;
  readonly updateState: () => AppUpdateState;
  readonly localBundleMeta: () => BundleMeta | null;
  readonly checkForUpdates: (options?: Readonly<CheckForUpdatesOptions>) => Promise<void>;
  readonly applyUpdate: () => Promise<void>;
  readonly logs: () => readonly LogEntry[];
  readonly lastScriptPath: () => string | null;
  readonly notice: () => FeedbackNotice;
  readonly refreshRuntime: () => Promise<void>;
  readonly installManagedNode: () => Promise<void>;
  readonly startService: () => Promise<void>;
  readonly stopService: () => void;
  readonly openWorkspace: () => Promise<void>;
  readonly copyEntryUrl: () => Promise<void>;
  readonly clearLogs: () => void;
  readonly copyLogs: () => Promise<void>;
  readonly initialize: () => Promise<void>;
  readonly dispose: () => void;
}

export function createLauncherStore(hostAdapter: LauncherHostAdapter): LauncherStore {
  const initialLocale = resolveInitialLocale(deviceLocale());
  const defaultSettings = createDefaultSettings(hostAdapter.defaultAppRootDir(), initialLocale);

  const activeView = signal<LauncherView>('home');
  const activeLocale = signal<LauncherLocale>(initialLocale);
  const currentSettings = signal<LauncherSettings>(defaultSettings);
  const draft = signal<SettingsDraft>(settingsToDraft(defaultSettings));
  const draftError = signal<SettingsValidationErrorCode | null>(null);
  const notice = signal<FeedbackNotice>({ kind: 'none' });

  const runtimeManager = createNodeRuntimeManager(hostAdapter);
  const networkProber = createNetworkProber(hostAdapter);
  const supervisor = createServiceSupervisor(hostAdapter, runtimeManager, networkProber);
  const appUpdater = createAppUpdater(hostAdapter, supervisor);

  setLocale(initialLocale);

  let noticeTimer: number | undefined;
  function flashNotice(next: FeedbackNotice): void {
    if (noticeTimer !== undefined) {
      clearTimeout(noticeTimer);
      noticeTimer = undefined;
    }
    notice.set(next);
    if (next.kind !== 'none') {
      noticeTimer = setTimeout(() => {
        notice.set({ kind: 'none' });
        noticeTimer = undefined;
      }, 3200);
    }
  }

  async function resolveVerifiedAppRoot(candidateRoot: string): Promise<{
    readonly appRootDir: string;
    readonly changed: boolean;
  }> {
    const trimmed = candidateRoot.trim();
    if (trimmed.length > 0 && (await resolveLaunchScript(hostAdapter, trimmed)) !== null) {
      return { appRootDir: trimmed, changed: false };
    }
    const discovered = (await hostAdapter.discoverAppRootDir()).trim();
    if (discovered.length > 0) {
      return { appRootDir: discovered, changed: discovered !== trimmed };
    }
    return { appRootDir: trimmed, changed: false };
  }

  function openSettings(): void {
    draftError.set(null);
    draft.set(settingsToDraft(currentSettings()));
    activeView.set('settings');
  }

  function openLogs(): void {
    activeView.set('logs');
  }

  function goHome(): void {
    draftError.set(null);
    draft.set(settingsToDraft(currentSettings()));
    activeView.set('home');
  }

  async function initialize(): Promise<void> {
    let loaded = await loadSettings(hostAdapter, defaultSettings);
    const resolved = await resolveVerifiedAppRoot(loaded.appRootDir);
    if (resolved.changed) {
      loaded = { ...loaded, appRootDir: resolved.appRootDir };
      try {
        await saveSettings(hostAdapter, loaded);
      } catch (error) {
        supervisor.appendLog(
          'stderr',
          `Failed to persist healed application directory: ${String(error)}`,
        );
      }
    }
    currentSettings.set(loaded);
    draft.set(settingsToDraft(loaded));
    activeLocale.set(loaded.locale);
    setLocale(loaded.locale);
    await runtimeManager.probe(loaded.nodeMode, { appRootDir: loaded.appRootDir });
    void probeNetwork();
    void appUpdater.checkForUpdates(loaded, { silent: true });
  }

  async function toggleLocale(): Promise<void> {
    const nextLocale: LauncherLocale = activeLocale() === 'zh-CN' ? 'en-US' : 'zh-CN';
    activeLocale.set(nextLocale);
    setLocale(nextLocale);

    const updated: LauncherSettings = {
      ...currentSettings(),
      locale: nextLocale,
    };
    currentSettings.set(updated);
    draft.update((prev) => ({ ...prev, locale: nextLocale }));
    try {
      await saveSettings(hostAdapter, updated);
    } catch (error) {
      supervisor.appendLog('stderr', `Failed to persist locale preference: ${String(error)}`);
    }
  }

  function updateDraft(patch: Partial<SettingsDraft>): void {
    draftError.set(null);
    draft.update((previous) => ({ ...previous, ...patch }));
  }

  async function saveDraft(): Promise<boolean> {
    const validation = validateSettingsDraft(draft());
    if (!validation.ok) {
      draftError.set(validation.errorCode);
      return false;
    }
    draftError.set(null);
    const previousSettings = currentSettings();
    const previousNodeMode: NodeMode = previousSettings.nodeMode;
    const previousAppRootDir = previousSettings.appRootDir;
    currentSettings.set(validation.settings);
    draft.set(settingsToDraft(validation.settings));
    await saveSettings(hostAdapter, validation.settings);
    flashNotice({ kind: 'settings-saved' });

    if (
      previousNodeMode !== validation.settings.nodeMode ||
      previousAppRootDir !== validation.settings.appRootDir
    ) {
      await runtimeManager.probe(validation.settings.nodeMode, {
        appRootDir: validation.settings.appRootDir,
      });
    }
    if (previousAppRootDir !== validation.settings.appRootDir) {
      await appUpdater.refreshLocalMeta(validation.settings.appRootDir);
    }
    return true;
  }

  async function resetSettings(): Promise<void> {
    const resolved = await resolveVerifiedAppRoot(hostAdapter.defaultAppRootDir());
    const resetValues = createDefaultSettings(resolved.appRootDir, activeLocale());
    draftError.set(null);
    currentSettings.set(resetValues);
    draft.set(settingsToDraft(resetValues));
    await saveSettings(hostAdapter, resetValues);
    flashNotice({ kind: 'settings-reset' });
    await runtimeManager.probe(resetValues.nodeMode, { appRootDir: resetValues.appRootDir });
    await appUpdater.refreshLocalMeta(resetValues.appRootDir);
  }

  async function refreshRuntime(): Promise<void> {
    const settings = currentSettings();
    await runtimeManager.probe(settings.nodeMode, { appRootDir: settings.appRootDir });
  }

  async function probeNetwork(): Promise<void> {
    await networkProber.probe();
  }

  async function checkForUpdates(options?: Readonly<CheckForUpdatesOptions>): Promise<void> {
    await appUpdater.checkForUpdates(currentSettings(), options);
  }

  async function applyUpdate(): Promise<void> {
    await appUpdater.applyUpdate(currentSettings());
  }

  async function installManagedNode(): Promise<void> {
    const settings = currentSettings();
    const probeState =
      settings.nodeMirror === 'auto' ? await networkProber.ensureReady() : networkProber.state();
    await runtimeManager.installManagedNode24({
      appRootDir: settings.appRootDir,
      nodeMirror: settings.nodeMirror,
      proxyMode: settings.proxyMode,
      proxyUrl: settings.proxyUrl,
      probeState,
      onLog: (line) => {
        supervisor.appendLog('system', line);
      },
    });
  }

  async function startService(): Promise<void> {
    let effectiveSettings = currentSettings();
    if ((await resolveLaunchScript(hostAdapter, effectiveSettings.appRootDir)) === null) {
      const discovered = (await hostAdapter.discoverAppRootDir()).trim();
      if (discovered.length > 0 && (await resolveLaunchScript(hostAdapter, discovered)) !== null) {
        effectiveSettings = { ...effectiveSettings, appRootDir: discovered };
        currentSettings.set(effectiveSettings);
        draft.update((previous) => ({ ...previous, appRootDir: discovered }));
        try {
          await saveSettings(hostAdapter, effectiveSettings);
        } catch (error) {
          supervisor.appendLog(
            'stderr',
            `Failed to persist healed application directory: ${String(error)}`,
          );
        }
      }
    }
    await supervisor.start(effectiveSettings);
  }

  function stopService(): void {
    supervisor.stop();
  }

  async function openWorkspace(): Promise<void> {
    const stateNow = supervisor.state();
    if (stateNow.kind !== 'running') {
      return;
    }
    try {
      const opened = await hostAdapter.openExternalUrl(stateNow.entryUrl);
      if (!opened) {
        flashNotice({ kind: 'open-failed' });
      }
    } catch (error) {
      supervisor.appendLog('stderr', `Could not open browser URL: ${String(error)}`);
      flashNotice({ kind: 'open-failed' });
    }
  }

  async function copyEntryUrl(): Promise<void> {
    const stateNow = supervisor.state();
    if (stateNow.kind !== 'running') {
      return;
    }
    try {
      const ok = await hostAdapter.copyToClipboard(stateNow.entryUrl);
      flashNotice(ok ? { kind: 'copied-url' } : { kind: 'copy-failed' });
    } catch (error) {
      supervisor.appendLog('stderr', `Could not copy URL: ${String(error)}`);
      flashNotice({ kind: 'copy-failed' });
    }
  }

  function clearLogs(): void {
    supervisor.clearLogs();
  }

  async function copyLogs(): Promise<void> {
    const payload = supervisor.formatLogsForClipboard();
    if (payload.length === 0) {
      return;
    }
    try {
      const ok = await hostAdapter.copyToClipboard(payload);
      flashNotice(ok ? { kind: 'copied-logs' } : { kind: 'copy-failed' });
    } catch (error) {
      supervisor.appendLog('stderr', `Could not copy logs: ${String(error)}`);
      flashNotice({ kind: 'copy-failed' });
    }
  }

  function dispose(): void {
    if (noticeTimer !== undefined) {
      clearTimeout(noticeTimer);
      noticeTimer = undefined;
    }
    supervisor.dispose();
  }

  return {
    activeView: () => activeView(),
    openSettings,
    openLogs,
    goHome,
    activeLocale: () => activeLocale(),
    toggleLocale,
    settings: () => currentSettings(),
    draft: () => draft(),
    updateDraft,
    draftError: () => draftError(),
    saveDraft,
    resetSettings,
    runtimeState: () => runtimeManager.state(),
    networkProbeState: () => networkProber.state(),
    probeNetwork,
    serviceState: () => supervisor.state(),
    updateState: () => appUpdater.state(),
    localBundleMeta: () => appUpdater.localMeta(),
    checkForUpdates,
    applyUpdate,
    logs: () => supervisor.logs(),
    lastScriptPath: () => supervisor.lastScriptPath(),
    notice: () => notice(),
    refreshRuntime,
    installManagedNode,
    startService,
    stopService,
    openWorkspace,
    copyEntryUrl,
    clearLogs,
    copyLogs,
    initialize,
    dispose,
  };
}
