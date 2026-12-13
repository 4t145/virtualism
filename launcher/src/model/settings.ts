import type { LauncherHostAdapter } from './host-adapter';
import {
  isNodeMirrorPreference,
  isNpmRegistryPreference,
  isProxyMode,
  type NodeMirrorPreference,
  type NpmRegistryPreference,
  type ProxyMode,
  parseProxyUrl,
} from './network-probe';

export const SETTINGS_STORAGE_KEY = 'virtualism.launcher.settings.v1';
export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_PORT = 3180;
export const MIN_PORT = 1;
export const MAX_PORT = 65535;

export type NodeMode = 'auto' | 'managed';
export type LauncherLocale = 'zh-CN' | 'en-US';

export interface LauncherSettings {
  readonly host: string;
  readonly port: number;
  readonly autoOpenBrowser: boolean;
  readonly nodeMode: NodeMode;
  readonly publicUrl: string;
  readonly appRootDir: string;
  readonly locale: LauncherLocale;
  readonly proxyMode: ProxyMode;
  readonly proxyUrl: string;
  readonly nodeMirror: NodeMirrorPreference;
  readonly npmRegistry: NpmRegistryPreference;
  readonly updateManifestUrl: string;
}

export interface SettingsDraft {
  readonly host: string;
  readonly portText: string;
  readonly autoOpenBrowser: boolean;
  readonly nodeMode: NodeMode;
  readonly publicUrl: string;
  readonly appRootDir: string;
  readonly locale: LauncherLocale;
  readonly proxyMode: ProxyMode;
  readonly proxyUrl: string;
  readonly nodeMirror: NodeMirrorPreference;
  readonly npmRegistry: NpmRegistryPreference;
  readonly updateManifestUrl: string;
}

export type SettingsValidationErrorCode =
  | 'INVALID_HOST'
  | 'INVALID_PORT'
  | 'INVALID_PUBLIC_URL'
  | 'INVALID_PROXY_URL'
  | 'INVALID_UPDATE_MANIFEST_URL';

export type SettingsValidationResult =
  | { readonly ok: true; readonly settings: LauncherSettings }
  | { readonly ok: false; readonly errorCode: SettingsValidationErrorCode };

export function resolveInitialLocale(rawLocale: string): LauncherLocale {
  return rawLocale.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US';
}

export function createDefaultSettings(
  defaultAppRootDir: string,
  initialLocale: LauncherLocale,
): LauncherSettings {
  return {
    host: DEFAULT_HOST,
    port: DEFAULT_PORT,
    autoOpenBrowser: true,
    nodeMode: 'auto',
    publicUrl: '',
    appRootDir: defaultAppRootDir,
    locale: initialLocale,
    proxyMode: 'system',
    proxyUrl: '',
    nodeMirror: 'auto',
    npmRegistry: 'auto',
    updateManifestUrl: '',
  };
}

export function settingsToDraft(settings: Readonly<LauncherSettings>): SettingsDraft {
  return {
    host: settings.host,
    portText: String(settings.port),
    autoOpenBrowser: settings.autoOpenBrowser,
    nodeMode: settings.nodeMode,
    publicUrl: settings.publicUrl,
    appRootDir: settings.appRootDir,
    locale: settings.locale,
    proxyMode: settings.proxyMode,
    proxyUrl: settings.proxyUrl,
    nodeMirror: settings.nodeMirror,
    npmRegistry: settings.npmRegistry,
    updateManifestUrl: settings.updateManifestUrl,
  };
}

export function parsePublicUrl(rawUrl: string): URL | null {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const parsed = URL.parse(trimmed);
  if (parsed === null) {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }
  if (parsed.hostname.length === 0) {
    return null;
  }
  return parsed;
}

export function validateSettingsDraft(draft: Readonly<SettingsDraft>): SettingsValidationResult {
  const host = draft.host.trim();
  if (host.length === 0 || /\s/.test(host)) {
    return { ok: false, errorCode: 'INVALID_HOST' };
  }

  const trimmedPort = draft.portText.trim();
  if (!/^\d{1,5}$/.test(trimmedPort)) {
    return { ok: false, errorCode: 'INVALID_PORT' };
  }
  const port = Number.parseInt(trimmedPort, 10);
  if (!Number.isInteger(port) || port < MIN_PORT || port > MAX_PORT) {
    return { ok: false, errorCode: 'INVALID_PORT' };
  }

  const publicUrl = draft.publicUrl.trim();
  if (publicUrl.length > 0 && parsePublicUrl(publicUrl) === null) {
    return { ok: false, errorCode: 'INVALID_PUBLIC_URL' };
  }

  const proxyUrl = draft.proxyUrl.trim();
  if (draft.proxyMode === 'custom' && parseProxyUrl(proxyUrl) === null) {
    return { ok: false, errorCode: 'INVALID_PROXY_URL' };
  }

  const updateManifestUrl = draft.updateManifestUrl.trim();
  if (updateManifestUrl.length > 0 && parsePublicUrl(updateManifestUrl) === null) {
    return { ok: false, errorCode: 'INVALID_UPDATE_MANIFEST_URL' };
  }

  return {
    ok: true,
    settings: {
      host,
      port,
      autoOpenBrowser: draft.autoOpenBrowser,
      nodeMode: draft.nodeMode,
      publicUrl,
      appRootDir: draft.appRootDir.trim(),
      locale: draft.locale,
      proxyMode: draft.proxyMode,
      proxyUrl,
      nodeMirror: draft.nodeMirror,
      npmRegistry: draft.npmRegistry,
      updateManifestUrl,
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parsePersistedSettings(
  rawJson: string | null,
  defaults: Readonly<LauncherSettings>,
): LauncherSettings {
  if (rawJson === null || rawJson.trim().length === 0) {
    return defaults;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (error) {
    console.warn('Ignoring corrupted launcher settings JSON', error);
    return defaults;
  }
  if (!isRecord(parsed)) {
    return defaults;
  }

  const rawHost = typeof parsed['host'] === 'string' ? parsed['host'].trim() : defaults.host;
  const host = rawHost.length > 0 && !/\s/.test(rawHost) ? rawHost : defaults.host;

  const rawPort = parsed['port'];
  const port =
    typeof rawPort === 'number' &&
    Number.isInteger(rawPort) &&
    rawPort >= MIN_PORT &&
    rawPort <= MAX_PORT
      ? rawPort
      : defaults.port;

  const autoOpenBrowser =
    typeof parsed['autoOpenBrowser'] === 'boolean'
      ? parsed['autoOpenBrowser']
      : defaults.autoOpenBrowser;

  const nodeMode: NodeMode =
    parsed['nodeMode'] === 'managed' || parsed['nodeMode'] === 'auto'
      ? parsed['nodeMode']
      : defaults.nodeMode;

  const rawPublicUrl =
    typeof parsed['publicUrl'] === 'string' ? parsed['publicUrl'].trim() : defaults.publicUrl;
  const publicUrl =
    rawPublicUrl.length === 0 || parsePublicUrl(rawPublicUrl) !== null
      ? rawPublicUrl
      : defaults.publicUrl;

  const rawAppRootDir = typeof parsed['appRootDir'] === 'string' ? parsed['appRootDir'].trim() : '';
  const appRootDir = rawAppRootDir.length > 0 ? rawAppRootDir : defaults.appRootDir;

  const locale: LauncherLocale =
    parsed['locale'] === 'zh-CN' || parsed['locale'] === 'en-US'
      ? parsed['locale']
      : defaults.locale;

  const proxyUrl = typeof parsed['proxyUrl'] === 'string' ? parsed['proxyUrl'].trim() : '';
  const rawProxyMode = isProxyMode(parsed['proxyMode']) ? parsed['proxyMode'] : defaults.proxyMode;
  // A persisted custom proxy without a usable URL would silently route nowhere; fall back.
  const proxyMode: ProxyMode =
    rawProxyMode === 'custom' && parseProxyUrl(proxyUrl) === null
      ? defaults.proxyMode
      : rawProxyMode;

  const nodeMirror = isNodeMirrorPreference(parsed['nodeMirror'])
    ? parsed['nodeMirror']
    : defaults.nodeMirror;
  const npmRegistry = isNpmRegistryPreference(parsed['npmRegistry'])
    ? parsed['npmRegistry']
    : defaults.npmRegistry;

  const rawUpdateManifestUrl =
    typeof parsed['updateManifestUrl'] === 'string'
      ? parsed['updateManifestUrl'].trim()
      : defaults.updateManifestUrl;
  const updateManifestUrl =
    rawUpdateManifestUrl.length === 0 || parsePublicUrl(rawUpdateManifestUrl) !== null
      ? rawUpdateManifestUrl
      : defaults.updateManifestUrl;

  return {
    host,
    port,
    autoOpenBrowser,
    nodeMode,
    publicUrl,
    appRootDir,
    locale,
    proxyMode,
    proxyUrl,
    nodeMirror,
    npmRegistry,
    updateManifestUrl,
  };
}

export async function loadSettings(
  hostAdapter: LauncherHostAdapter,
  defaults: Readonly<LauncherSettings>,
): Promise<LauncherSettings> {
  const raw = await hostAdapter.storageGet(SETTINGS_STORAGE_KEY);
  return parsePersistedSettings(raw, defaults);
}

export async function saveSettings(
  hostAdapter: LauncherHostAdapter,
  settings: Readonly<LauncherSettings>,
): Promise<void> {
  await hostAdapter.storageSet(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
}
