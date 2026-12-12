import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const BUNDLE_PACKAGE_NAME = '@virtualism/bundle';
export const DEFAULT_PROFILE_NAME = 'virtualism';
export const DEFAULT_BASE_BUNDLES: readonly string[] = [
  '@deepseek-ai/dsh-base',
  '@deepseek-ai/dsh-web-app',
];
export const DEFAULT_PROFILE_BUNDLES: readonly string[] = [
  ...DEFAULT_BASE_BUNDLES,
  BUNDLE_PACKAGE_NAME,
];

export interface ResolvedProfileLayer {
  readonly packageName: string;
  readonly packageDir: string;
  readonly patchPaths: readonly string[];
  readonly patches: readonly Record<string, unknown>[];
}

export interface ResolvedDshProfile {
  readonly name: string;
  readonly dir: string;
  readonly layers: readonly ResolvedProfileLayer[];
  readonly patchPath: string;
  readonly patches: readonly Record<string, unknown>[];
  readonly skippedBundles: readonly {
    readonly packageName: string;
    readonly reason: string;
  }[];
}

export interface DshRunProfileOptions {
  readonly environment: unknown;
  readonly profile: string;
  readonly resolvedProfile?: Readonly<{
    readonly profile: ResolvedDshProfile;
    readonly installAnchor: string;
  }>;
  readonly patchFiles: readonly string[];
  readonly args: readonly string[];
}

export interface DshRuntimeBridge {
  readonly installAnchor: string;
  readonly StartupError: new (...args: never[]) => Error;
  readonly composeEntries: (
    layers: readonly (readonly unknown[])[],
  ) => readonly Record<string, unknown>[];
  readonly getDshRuntimeVersion: () => string;
  readonly loadLayeredEnv: (binName: string, cwd?: string) => unknown;
  readonly loadOptionalPatches: (
    binName: string,
    filePath: string,
  ) => readonly Record<string, unknown>[] | undefined;
  readonly loadProfile: (
    binName: string,
    name: string,
    installAnchor: string,
    home?: string,
    options?: Readonly<{ readonly userLayer?: boolean }>,
  ) => ResolvedDshProfile;
  readonly loadProfileDirectory: (
    binName: string,
    dir: string,
    installAnchor: string,
    options?: Readonly<{ readonly userLayer?: boolean }>,
  ) => ResolvedDshProfile;
  readonly resolveDshHome: (
    configured?: string,
    env?: Readonly<Record<string, string | undefined>>,
  ) => string;
  readonly runProfile: (options: DshRunProfileOptions) => Promise<unknown>;
}

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const BUNDLE_PACKAGE_DIR = path.resolve(THIS_DIR, '..');
const BUNDLE_PACKAGE_JSON_PATH = path.join(BUNDLE_PACKAGE_DIR, 'package.json');
const BUNDLE_PATCH_PATH = path.join(BUNDLE_PACKAGE_DIR, 'cordis.patch.yml');

/** Absolute directory of the installed `@virtualism/bundle` package. */
export function resolveBundlePackageDir(): string {
  return BUNDLE_PACKAGE_DIR;
}

/** Absolute path of `@virtualism/bundle`'s `cordis.patch.yml`. */
export function resolveBundlePatchPath(): string {
  return BUNDLE_PATCH_PATH;
}

/** Reads `@virtualism/bundle`'s package version from `package.json`. */
export function readBundlePackageVersion(): string {
  const raw = JSON.parse(fs.readFileSync(BUNDLE_PACKAGE_JSON_PATH, 'utf8')) as Record<
    string,
    unknown
  >;
  const version = raw['version'];
  return typeof version === 'string' && version.trim().length > 0 ? version.trim() : '0.0.0';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readFunctionProperty<T extends (...args: never[]) => unknown>(
  record: Record<string, unknown>,
  key: string,
  moduleLabel: string,
): T {
  const value = record[key];
  if (typeof value !== 'function') {
    throw new Error(`Expected ${moduleLabel} to export function "${key}"`);
  }
  return value as T;
}

function readConstructorProperty<T extends new (...args: never[]) => unknown>(
  record: Record<string, unknown>,
  key: string,
  moduleLabel: string,
): T {
  const value = record[key];
  if (typeof value !== 'function') {
    throw new Error(`Expected ${moduleLabel} to export constructor "${key}"`);
  }
  return value as T;
}

function readStringProperty(
  record: Record<string, unknown>,
  key: string,
  moduleLabel: string,
): string {
  const value = record[key];
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`Expected ${moduleLabel} to export non-empty string "${key}"`);
  }
  return value;
}

let cachedSyncRuntime:
  | Readonly<{
      readonly installAnchor: string;
      readonly getDshRuntimeVersion: () => string;
      readonly resolveDshHome: (
        configured?: string,
        env?: Readonly<Record<string, string | undefined>>,
      ) => string;
    }>
  | undefined;

/**
 * Synchronously resolves lightweight DSH runtime helpers (`getDshRuntimeVersion`,
 * `resolveDshHome`) through `@virtualism/bundle`'s `@deepseek-ai/dsh` dependency.
 */
export function loadDshRuntimeSync(): Readonly<{
  readonly installAnchor: string;
  readonly getDshRuntimeVersion: () => string;
  readonly resolveDshHome: (
    configured?: string,
    env?: Readonly<Record<string, string | undefined>>,
  ) => string;
}> {
  if (cachedSyncRuntime !== undefined) {
    return cachedSyncRuntime;
  }

  const bundleRequire = createRequire(BUNDLE_PACKAGE_JSON_PATH);
  const installAnchor = bundleRequire.resolve('@deepseek-ai/dsh/package.json');
  const dshRequire = createRequire(installAnchor);
  const appBootRaw: unknown = dshRequire('@deepseek-ai/dsh-app-boot');
  const homePathsRaw: unknown = dshRequire('@deepseek-ai/dsh-home-paths');

  if (!isRecord(appBootRaw) || !isRecord(homePathsRaw)) {
    throw new Error('Failed to load @deepseek-ai/dsh-app-boot or @deepseek-ai/dsh-home-paths');
  }

  cachedSyncRuntime = {
    installAnchor,
    getDshRuntimeVersion: readFunctionProperty<() => string>(
      appBootRaw,
      'getDshRuntimeVersion',
      '@deepseek-ai/dsh-app-boot',
    ),
    resolveDshHome: readFunctionProperty<
      (configured?: string, env?: Readonly<Record<string, string | undefined>>) => string
    >(homePathsRaw, 'resolveDshHome', '@deepseek-ai/dsh-home-paths'),
  };
  return cachedSyncRuntime;
}

/**
 * Loads the full async DSH profile-boot runtime (`@deepseek-ai/dsh/profile-boot`,
 * `@deepseek-ai/dsh-app-boot`, and `@deepseek-ai/dsh-home-paths`).
 */
export async function loadDshRuntime(): Promise<DshRuntimeBridge> {
  const bundleRequire = createRequire(BUNDLE_PACKAGE_JSON_PATH);
  const profileBootPath = bundleRequire.resolve('@deepseek-ai/dsh/profile-boot');
  const profileBootRaw: unknown = await import(pathToFileURL(profileBootPath).href);
  if (!isRecord(profileBootRaw)) {
    throw new Error('Failed to import @deepseek-ai/dsh/profile-boot');
  }

  const installAnchor = readStringProperty(
    profileBootRaw,
    'INSTALL_ANCHOR',
    '@deepseek-ai/dsh/profile-boot',
  );
  const runProfile = readFunctionProperty<(options: DshRunProfileOptions) => Promise<unknown>>(
    profileBootRaw,
    'runProfile',
    '@deepseek-ai/dsh/profile-boot',
  );

  const dshRequire = createRequire(installAnchor);
  const appBootRaw: unknown = await import(
    pathToFileURL(dshRequire.resolve('@deepseek-ai/dsh-app-boot')).href
  );
  const homePathsRaw: unknown = await import(
    pathToFileURL(dshRequire.resolve('@deepseek-ai/dsh-home-paths')).href
  );

  if (!isRecord(appBootRaw) || !isRecord(homePathsRaw)) {
    throw new Error('Failed to import @deepseek-ai/dsh-app-boot or @deepseek-ai/dsh-home-paths');
  }

  const StartupError = readConstructorProperty<new (...args: never[]) => Error>(
    appBootRaw,
    'StartupError',
    '@deepseek-ai/dsh-app-boot',
  );

  return {
    installAnchor,
    StartupError,
    composeEntries: readFunctionProperty<DshRuntimeBridge['composeEntries']>(
      appBootRaw,
      'composeEntries',
      '@deepseek-ai/dsh-app-boot',
    ),
    getDshRuntimeVersion: readFunctionProperty<DshRuntimeBridge['getDshRuntimeVersion']>(
      appBootRaw,
      'getDshRuntimeVersion',
      '@deepseek-ai/dsh-app-boot',
    ),
    loadLayeredEnv: readFunctionProperty<DshRuntimeBridge['loadLayeredEnv']>(
      appBootRaw,
      'loadLayeredEnv',
      '@deepseek-ai/dsh-app-boot',
    ),
    loadOptionalPatches: readFunctionProperty<DshRuntimeBridge['loadOptionalPatches']>(
      appBootRaw,
      'loadOptionalPatches',
      '@deepseek-ai/dsh-app-boot',
    ),
    loadProfile: readFunctionProperty<DshRuntimeBridge['loadProfile']>(
      appBootRaw,
      'loadProfile',
      '@deepseek-ai/dsh-app-boot',
    ),
    loadProfileDirectory: readFunctionProperty<DshRuntimeBridge['loadProfileDirectory']>(
      appBootRaw,
      'loadProfileDirectory',
      '@deepseek-ai/dsh-app-boot',
    ),
    resolveDshHome: readFunctionProperty<DshRuntimeBridge['resolveDshHome']>(
      homePathsRaw,
      'resolveDshHome',
      '@deepseek-ai/dsh-home-paths',
    ),
    runProfile,
  };
}
