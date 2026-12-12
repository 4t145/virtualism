import { locale as deviceLocale, signal } from 'nsh';
import { setLocale } from 'nsh/i18n';
import type { LauncherHostAdapter } from './host-adapter';
import { createNodeRuntimeManager, type NodeRuntimeState } from './node-runtime';
import { createServiceSupervisor, type LogEntry, type ServiceState } from './service-supervisor';
import {
  createDefaultSettings,
  formatConfiguredEndpointPreview,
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

export type LauncherTab = 'overview' | 'configuration' | 'logs';

export type FeedbackNotice =
  | { readonly kind: 'none' }
  | { readonly kind: 'copied-url' }
  | { readonly kind: 'copy-failed' }
  | { readonly kind: 'open-failed' }
  | { readonly kind: 'copied-logs' }
  | { readonly kind: 'settings-saved' }
  | { readonly kind: 'settings-reset' };

export interface LauncherStore {
  readonly activeTab: () => LauncherTab;
  readonly setActiveTab: (tab: LauncherTab) => void;
  readonly activeLocale: () => LauncherLocale;
  readonly toggleLocale: () => Promise<void>;
  readonly settings: () => LauncherSettings;
  readonly draft: () => SettingsDraft;
  readonly updateDraft: (patch: Partial<SettingsDraft>) => void;
  readonly draftError: () => SettingsValidationErrorCode | null;
  readonly saveDraft: () => Promise<boolean>;
  readonly resetSettings: () => Promise<void>;
  readonly runtimeState: () => NodeRuntimeState;
  readonly serviceState: () => ServiceState;
  readonly logs: () => readonly LogEntry[];
  readonly lastScriptPath: () => string | null;
  readonly endpointPreview: () => string;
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

  const activeTab = signal<LauncherTab>('overview');
  const activeLocale = signal<LauncherLocale>(initialLocale);
  const currentSettings = signal<LauncherSettings>(defaultSettings);
  const draft = signal<SettingsDraft>(settingsToDraft(defaultSettings));
  const draftError = signal<SettingsValidationErrorCode | null>(null);
  const notice = signal<FeedbackNotice>({ kind: 'none' });

  const runtimeManager = createNodeRuntimeManager(hostAdapter);
  const supervisor = createServiceSupervisor(hostAdapter, runtimeManager);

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

  async function initialize(): Promise<void> {
    let loaded = await loadSettings(hostAdapter, defaultSettings);
    if (loaded.appRootDir.trim().length === 0) {
      const discovered = (await hostAdapter.discoverAppRootDir()).trim();
      if (discovered.length > 0) {
        loaded = { ...loaded, appRootDir: discovered };
      }
    }
    currentSettings.set(loaded);
    draft.set(settingsToDraft(loaded));
    activeLocale.set(loaded.locale);
    setLocale(loaded.locale);
    await runtimeManager.probe(loaded.nodeMode);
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
    const previousNodeMode: NodeMode = currentSettings().nodeMode;
    currentSettings.set(validation.settings);
    draft.set(settingsToDraft(validation.settings));
    await saveSettings(hostAdapter, validation.settings);
    flashNotice({ kind: 'settings-saved' });

    if (previousNodeMode !== validation.settings.nodeMode) {
      await runtimeManager.probe(validation.settings.nodeMode);
    }
    return true;
  }

  async function resetSettings(): Promise<void> {
    const defaultRoot = hostAdapter.defaultAppRootDir().trim();
    const resolvedRoot =
      defaultRoot.length > 0 ? defaultRoot : (await hostAdapter.discoverAppRootDir()).trim();
    const resetValues = createDefaultSettings(resolvedRoot, activeLocale());
    draftError.set(null);
    currentSettings.set(resetValues);
    draft.set(settingsToDraft(resetValues));
    await saveSettings(hostAdapter, resetValues);
    flashNotice({ kind: 'settings-reset' });
    await runtimeManager.probe(resetValues.nodeMode);
  }

  async function refreshRuntime(): Promise<void> {
    await runtimeManager.probe(currentSettings().nodeMode);
  }

  async function installManagedNode(): Promise<void> {
    await runtimeManager.installManagedNode24((line) => {
      supervisor.appendLog('system', line);
    });
  }

  async function startService(): Promise<void> {
    await supervisor.start(currentSettings());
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
    activeTab: () => activeTab(),
    setActiveTab: (tab) => activeTab.set(tab),
    activeLocale: () => activeLocale(),
    toggleLocale,
    settings: () => currentSettings(),
    draft: () => draft(),
    updateDraft,
    draftError: () => draftError(),
    saveDraft,
    resetSettings,
    runtimeState: () => runtimeManager.state(),
    serviceState: () => supervisor.state(),
    logs: () => supervisor.logs(),
    lastScriptPath: () => supervisor.lastScriptPath(),
    endpointPreview: () => formatConfiguredEndpointPreview(currentSettings()),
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
