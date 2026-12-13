import { createHash } from 'crypto';
import { signal } from 'nsh';
import {
  assertNever,
  isWindowsPlatform,
  LauncherDomainError,
  type LauncherHostAdapter,
  type ProcessExitEvent,
} from './host-adapter';
import {
  type NetworkProbeState,
  NODE_MIRRORS,
  type NodeMirror,
  type NodeMirrorPreference,
  type ProxyMode,
  parseProxyUrl,
  resolveOrderedNodeMirrors,
  runNetworkProbe,
} from './network-probe';
import type { NodeMode } from './settings';

export const MIN_NODE_MAJOR = 24;
const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;
const EXTRACT_TIMEOUT_MS = 5 * 60 * 1000;
const PROBE_TIMEOUT_MS = 10 * 1000;
const MAX_NPM_SYMLINK_HOPS = 8;
const CURRENT_MANIFEST_FILENAME = 'current.json';
const WINDOWS_NODE_WRITE_PROBE_FILENAME = '.vt-node-write-probe';
export const WINDOWS_NODE_PROBE_ARGS = [
  '-e',
  'process.stdout.write(process.version + "\\n" + process.execPath)',
] as const;
/** Hosts curl reaches directly under a custom proxy so domestic mirrors keep full local speed. */
export const CURL_CUSTOM_PROXY_NO_PROXY =
  '127.0.0.1,localhost,*.cn,npmmirror.com,*.npmmirror.com,mirrors.tuna.tsinghua.edu.cn';

/**
 * Failures attributable to the mirror itself (unreachable, lagging, or serving inconsistent
 * bytes). These trigger failover to the next ranked mirror; every other failure (local tools,
 * extraction, binary verification) aborts the install immediately.
 */
const MIRROR_SCOPED_FAILURE_CODES: ReadonlySet<string> = new Set([
  'METADATA_FETCH_FAILED',
  'METADATA_INVALID',
  'NO_NODE24_RELEASE',
  'SHASUMS_FETCH_FAILED',
  'SHA256_ENTRY_MISSING',
  'DOWNLOAD_FAILED',
  'SHA256_MISMATCH',
]);

export interface NodeSemver {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly raw: string;
}

export interface NpmCommandSpec {
  readonly command: string;
  readonly prefixArgs: readonly string[];
}

export type NodeArchiveExt = 'tar.gz' | 'zip';

export interface NodeDistTarget {
  readonly distPlatform: 'linux' | 'darwin' | 'win';
  readonly distArch: 'x64' | 'arm64';
  readonly targetSlug: string;
  readonly indexFileKey: string;
  readonly archiveExt: NodeArchiveExt;
  readonly binaryRelativePath: 'bin/node' | 'node.exe';
}

export interface NodeDistRelease {
  readonly version: string;
  readonly semver: NodeSemver;
  readonly lts: string | false;
}

export type ProvisionPhase =
  | 'fetching-metadata'
  | 'downloading'
  | 'verifying'
  | 'extracting'
  | 'verifying-binary';

export type NodeRuntimeSource = 'managed' | 'system';

export type NodeRuntimeState =
  | { readonly kind: 'probing' }
  | {
      readonly kind: 'ready';
      readonly source: NodeRuntimeSource;
      readonly binaryPath: string;
      readonly version: NodeSemver;
    }
  | {
      readonly kind: 'missing';
      readonly reason: 'not-found' | 'outdated';
      readonly foundVersion?: string;
    }
  | {
      readonly kind: 'installing';
      readonly phase: ProvisionPhase;
      readonly version?: string;
    }
  | { readonly kind: 'error'; readonly code: string; readonly message: string };

export interface ManagedRuntimeManifest {
  readonly version: string;
  readonly dirName: string;
  readonly binaryPath: string;
  readonly npmCliPath?: string;
  readonly launcherBinaryPath?: string;
}

export function parseNodeSemver(rawVersionOutput: string): NodeSemver | null {
  const firstLine = rawVersionOutput.trim().split(/\r?\n/)[0]?.trim() ?? '';
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+][0-9A-Za-z.-]+)?$/.exec(firstLine);
  if (match === null) {
    return null;
  }
  const majorStr = match[1];
  const minorStr = match[2];
  const patchStr = match[3];
  if (majorStr === undefined || minorStr === undefined || patchStr === undefined) {
    return null;
  }
  const major = Number.parseInt(majorStr, 10);
  const minor = Number.parseInt(minorStr, 10);
  const patch = Number.parseInt(patchStr, 10);
  if (!Number.isInteger(major) || !Number.isInteger(minor) || !Number.isInteger(patch)) {
    return null;
  }
  const raw = firstLine.startsWith('v') ? firstLine : `v${firstLine}`;
  return { major, minor, patch, raw };
}

export function isSupportedNodeVersion(semver: Readonly<NodeSemver>): boolean {
  return semver.major >= MIN_NODE_MAJOR;
}

export function resolveNodeDistTarget(platform: string, arch: string): NodeDistTarget | null {
  const normalizedPlatform = platform.trim().toLowerCase();
  const normalizedArch = arch.trim().toLowerCase();

  let distArch: 'x64' | 'arm64' | null = null;
  if (normalizedArch === 'x86_64' || normalizedArch === 'x64') {
    distArch = 'x64';
  } else if (normalizedArch === 'aarch64' || normalizedArch === 'arm64') {
    distArch = 'arm64';
  }
  if (distArch === null) {
    return null;
  }

  if (normalizedPlatform === 'linux') {
    return {
      distPlatform: 'linux',
      distArch,
      targetSlug: `linux-${distArch}`,
      indexFileKey: `linux-${distArch}`,
      archiveExt: 'tar.gz',
      binaryRelativePath: 'bin/node',
    };
  }

  if (normalizedPlatform === 'macos' || normalizedPlatform === 'darwin') {
    return {
      distPlatform: 'darwin',
      distArch,
      targetSlug: `darwin-${distArch}`,
      indexFileKey: `osx-${distArch}-tar`,
      archiveExt: 'tar.gz',
      binaryRelativePath: 'bin/node',
    };
  }

  if (normalizedPlatform === 'windows' || normalizedPlatform === 'win32') {
    return {
      distPlatform: 'win',
      distArch,
      targetSlug: `win-${distArch}`,
      indexFileKey: `win-${distArch}-zip`,
      archiveExt: 'zip',
      binaryRelativePath: 'node.exe',
    };
  }

  return null;
}

export function formatNodeArchiveFilename(
  versionRaw: string,
  target: Readonly<NodeDistTarget>,
): string {
  const tag = versionRaw.startsWith('v') ? versionRaw : `v${versionRaw}`;
  return `node-${tag}-${target.targetSlug}.${target.archiveExt}`;
}

export function formatNodeExtractedDirName(
  versionRaw: string,
  target: Readonly<NodeDistTarget>,
): string {
  const tag = versionRaw.startsWith('v') ? versionRaw : `v${versionRaw}`;
  return `node-${tag}-${target.targetSlug}`;
}

function compareSemverDesc(a: Readonly<NodeSemver>, b: Readonly<NodeSemver>): number {
  if (a.major !== b.major) return b.major - a.major;
  if (a.minor !== b.minor) return b.minor - a.minor;
  return b.patch - a.patch;
}

export function selectLatestNode24Release(
  indexJson: unknown,
  requiredFileKey?: string,
): NodeDistRelease | null {
  if (!Array.isArray(indexJson)) {
    return null;
  }

  const candidates: NodeDistRelease[] = [];
  for (const item of indexJson) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      continue;
    }
    const record = item as Record<string, unknown>;
    const rawVersion = record['version'];
    if (typeof rawVersion !== 'string') {
      continue;
    }
    const semver = parseNodeSemver(rawVersion);
    if (semver === null || semver.major !== MIN_NODE_MAJOR) {
      continue;
    }
    if (requiredFileKey !== undefined) {
      const files = record['files'];
      if (Array.isArray(files) && files.length > 0 && !files.includes(requiredFileKey)) {
        continue;
      }
    }
    const rawLts = record['lts'];
    const lts: string | false = typeof rawLts === 'string' && rawLts.length > 0 ? rawLts : false;
    candidates.push({
      version: semver.raw,
      semver,
      lts,
    });
  }

  if (candidates.length === 0) {
    return null;
  }
  candidates.sort((left, right) => compareSemverDesc(left.semver, right.semver));
  return candidates[0] ?? null;
}

export function extractExpectedSha256(shasumsText: string, archiveFilename: string): string | null {
  const targetName = archiveFilename.trim();
  if (targetName.length === 0) {
    return null;
  }
  const lines = shasumsText.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.length === 0) {
      continue;
    }
    const match = /^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(line);
    if (match === null) {
      continue;
    }
    const hash = match[1];
    const file = match[2]?.trim();
    if (hash !== undefined && file === targetName) {
      return hash.toLowerCase();
    }
  }
  return null;
}

/** Computes a lowercase hexadecimal SHA-256 digest in-process via LLRT native `crypto`. */
export function computeSha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex').toLowerCase();
}

function parseManifest(raw: string): ManagedRuntimeManifest | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    console.warn('Invalid managed Node manifest JSON', error);
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const obj = parsed as Record<string, unknown>;
  const version = obj['version'];
  const dirName = obj['dirName'];
  const binaryPath = obj['binaryPath'];
  if (
    typeof version !== 'string' ||
    typeof dirName !== 'string' ||
    typeof binaryPath !== 'string'
  ) {
    return null;
  }
  const rawNpmCliPath = obj['npmCliPath'];
  const npmCliPath =
    typeof rawNpmCliPath === 'string' && rawNpmCliPath.trim().length > 0
      ? rawNpmCliPath.trim()
      : undefined;
  const rawLauncherBinaryPath = obj['launcherBinaryPath'];
  const launcherBinaryPath =
    typeof rawLauncherBinaryPath === 'string' && rawLauncherBinaryPath.trim().length > 0
      ? rawLauncherBinaryPath.trim()
      : undefined;

  return {
    version,
    dirName,
    binaryPath,
    ...(npmCliPath !== undefined ? { npmCliPath } : {}),
    ...(launcherBinaryPath !== undefined ? { launcherBinaryPath } : {}),
  };
}

async function readManagedManifest(
  hostAdapter: Pick<LauncherHostAdapter, 'dataDir' | 'pathJoin' | 'fileExists' | 'readTextFile'>,
): Promise<ManagedRuntimeManifest | null> {
  const dataDir = hostAdapter.dataDir();
  if (dataDir === null) {
    return null;
  }
  const manifestPath = hostAdapter.pathJoin(dataDir, 'runtime', CURRENT_MANIFEST_FILENAME);
  if (!(await hostAdapter.fileExists(manifestPath))) {
    return null;
  }
  try {
    const manifestRaw = await hostAdapter.readTextFile(manifestPath);
    return parseManifest(manifestRaw);
  } catch (error) {
    console.debug(`Could not read managed Node manifest ${manifestPath}`, error);
    return null;
  }
}

function getErrorCode(error: unknown): string | undefined {
  if (error instanceof LauncherDomainError) {
    return error.code;
  }
  if (typeof error === 'object' && error !== null) {
    const desc = Object.getOwnPropertyDescriptor(error, 'code');
    if (desc !== undefined && typeof desc.value === 'string') {
      return desc.value;
    }
  }
  return undefined;
}

function pathBasenameCrossPlatform(rawPath: string): string {
  const trimmed = rawPath.trim().replace(/[\\/]+$/, '');
  if (trimmed.length === 0) {
    return '';
  }
  const lastSep = Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/'));
  return lastSep < 0 ? trimmed : trimmed.slice(lastSep + 1);
}

/**
 * When `appRootDir` points to the co-bundled `<launcherDir>\\app` directory, returns `<launcherDir>`
 * (the directory containing `Virtualism.exe`, searched first by Win32 `CreateProcessW("node.exe")`).
 */
export function resolveWindowsLauncherDir(
  hostAdapter: Pick<LauncherHostAdapter, 'pathDirname'>,
  appRootDir: string | undefined,
): string | null {
  const trimmed = appRootDir?.trim().replace(/[\\/]+$/, '') ?? '';
  if (trimmed.length === 0) {
    return null;
  }
  if (pathBasenameCrossPlatform(trimmed).toLowerCase() !== 'app') {
    return null;
  }
  const parent = hostAdapter.pathDirname(trimmed);
  return parent.length > 0 && parent !== trimmed ? parent : null;
}

async function isDirectoryWritableForNode(
  hostAdapter: Pick<LauncherHostAdapter, 'pathJoin' | 'writeTextFile' | 'unlink'>,
  dirPath: string,
): Promise<boolean> {
  const probePath = hostAdapter.pathJoin(dirPath, WINDOWS_NODE_WRITE_PROBE_FILENAME);
  try {
    await hostAdapter.writeTextFile(probePath, '');
  } catch (error) {
    console.debug(`Launcher directory ${dirPath} is not writable for node.exe`, error);
    return false;
  }
  try {
    await hostAdapter.unlink(probePath);
  } catch (cleanupError) {
    console.debug(`Could not remove node write probe ${probePath}`, cleanupError);
  }
  return true;
}

function normalizeWinPathForComparison(rawPath: string): string {
  return rawPath.trim().replace(/\//g, '\\').toLowerCase();
}

function spawnCommandAndWait(
  hostAdapter: LauncherHostAdapter,
  command: string,
  args: readonly string[],
  options: Readonly<{ cwd?: string; timeoutMs?: number; onLog?: (line: string) => void }>,
): Promise<ProcessExitEvent> {
  return new Promise((resolve, reject) => {
    let handle: ReturnType<LauncherHostAdapter['spawnProcess']>;
    try {
      const spawnOpts: { cwd?: string; timeoutMs?: number } = {};
      if (options.cwd !== undefined) {
        spawnOpts.cwd = options.cwd;
      }
      if (options.timeoutMs !== undefined) {
        spawnOpts.timeoutMs = options.timeoutMs;
      }
      handle = hostAdapter.spawnProcess(command, args, spawnOpts);
    } catch (error) {
      reject(error);
      return;
    }

    handle.onStdout((line) => {
      if (options.onLog !== undefined && line.trim().length > 0) {
        options.onLog(line);
      }
    });
    handle.onStderr((line) => {
      if (options.onLog !== undefined && line.trim().length > 0) {
        options.onLog(line);
      }
    });
    handle.onExit((exitEvent) => {
      resolve(exitEvent);
    });
  });
}

async function probeNodeBinary(
  hostAdapter: Pick<LauncherHostAdapter, 'runCommand'>,
  binaryPath: string,
): Promise<NodeSemver | null> {
  try {
    const out = await hostAdapter.runCommand(binaryPath, ['--version'], {
      timeoutMs: PROBE_TIMEOUT_MS,
    });
    if (out.code !== 0) {
      return null;
    }
    return parseNodeSemver(out.stdout);
  } catch (error) {
    console.debug(`Node binary probe failed for ${binaryPath}`, error);
    return null;
  }
}

interface ProbedWindowsNode {
  readonly version: NodeSemver;
  readonly execPath: string | null;
}

async function probeWindowsNode(
  hostAdapter: Pick<LauncherHostAdapter, 'runCommand'>,
): Promise<ProbedWindowsNode | null> {
  try {
    const out = await hostAdapter.runCommand('node.exe', WINDOWS_NODE_PROBE_ARGS, {
      timeoutMs: PROBE_TIMEOUT_MS,
    });
    if (out.code === 0) {
      const lines = out.stdout
        .trim()
        .split(/\r?\n/)
        .map((line) => line.trim());
      const version = parseNodeSemver(lines[0] ?? '');
      if (version !== null) {
        const rawExecPath = lines[1] ?? '';
        return {
          version,
          execPath: rawExecPath.length > 0 ? rawExecPath : null,
        };
      }
    }
  } catch (error) {
    if (getErrorCode(error) === 'ENOENT') {
      return null;
    }
    console.debug('Windows node.exe version+execPath probe failed; trying --version', error);
  }

  const fallbackVersion = await probeNodeBinary(hostAdapter, 'node.exe');
  if (fallbackVersion === null) {
    return null;
  }
  return { version: fallbackVersion, execPath: null };
}

function normalizePathSegments(rawPath: string, separator: '/' | '\\'): string {
  let root = '';
  let remainder = rawPath;
  if (/^[A-Za-z]:[\\/]/.test(remainder)) {
    root = `${remainder.slice(0, 2)}${separator}`;
    remainder = remainder.slice(3);
  } else if (remainder.startsWith('\\\\')) {
    root = '\\\\';
    remainder = remainder.slice(2);
  } else if (remainder.startsWith('/') || remainder.startsWith('\\')) {
    root = separator;
    remainder = remainder.slice(1);
  }

  const resolved: string[] = [];
  for (const segment of remainder.split(/[\\/]+/)) {
    if (segment.length === 0 || segment === '.') {
      continue;
    }
    if (segment === '..') {
      if (resolved.length > 0 && resolved[resolved.length - 1] !== '..') {
        resolved.pop();
      } else if (root.length === 0) {
        resolved.push('..');
      }
      continue;
    }
    resolved.push(segment);
  }

  if (root.length > 0) {
    return `${root}${resolved.join(separator)}`;
  }
  return resolved.length > 0 ? resolved.join(separator) : '.';
}

function resolveSymlinkTarget(
  hostAdapter: Pick<LauncherHostAdapter, 'pathDirname'>,
  linkPath: string,
  rawTarget: string,
): string {
  const target = rawTarget.trim();
  const isWinPath =
    /^[A-Za-z]:[\\/]/.test(target) ||
    /^[A-Za-z]:[\\/]/.test(linkPath) ||
    target.includes('\\') ||
    linkPath.includes('\\');
  const sep: '/' | '\\' = isWinPath ? '\\' : '/';
  const isAbsoluteTarget =
    target.startsWith('/') || /^[A-Za-z]:[\\/]/.test(target) || target.startsWith('\\\\');
  if (isAbsoluteTarget) {
    return normalizePathSegments(target, sep);
  }
  const baseDir = hostAdapter.pathDirname(linkPath);
  const combined =
    baseDir.endsWith('/') || baseDir.endsWith('\\')
      ? `${baseDir}${target}`
      : `${baseDir}${sep}${target}`;
  return normalizePathSegments(combined, sep);
}

async function findCoLocatedNpmCli(
  hostAdapter: LauncherHostAdapter,
  binaryPath: string,
): Promise<string | null> {
  const chain: string[] = [binaryPath];
  const visited = new Set<string>([binaryPath]);
  let current = binaryPath;

  for (let hop = 0; hop < MAX_NPM_SYMLINK_HOPS; hop += 1) {
    const target = await hostAdapter.readSymlink(current);
    if (target === null) {
      break;
    }
    const next = resolveSymlinkTarget(hostAdapter, current, target);
    if (visited.has(next)) {
      break;
    }
    visited.add(next);
    chain.push(next);
    current = next;
  }

  const candidates = [...chain].reverse();
  for (const candidate of candidates) {
    if (!candidate.includes('/') && !candidate.includes('\\')) {
      continue;
    }
    const nodeDir = hostAdapter.pathDirname(candidate);
    const windowsNpmCli = hostAdapter.pathJoin(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js');
    if (await hostAdapter.fileExists(windowsNpmCli)) {
      return windowsNpmCli;
    }
    const posixNpmCli = hostAdapter.pathJoin(
      hostAdapter.pathDirname(nodeDir),
      'lib',
      'node_modules',
      'npm',
      'bin',
      'npm-cli.js',
    );
    if (await hostAdapter.fileExists(posixNpmCli)) {
      return posixNpmCli;
    }
  }
  return null;
}

/**
 * Resolves the `npm` CLI invocation paired with a verified Node 24 binary. Prefers invoking the
 * co-located `npm-cli.js` directly through `node` / `node.exe` (following symlinks up to 8 hops on
 * POSIX and consulting `${dataDir}/runtime/current.json` on Windows) so first-run dependency
 * bootstrap needs neither `.cmd` wrappers nor `node`/`npm` on system `PATH`.
 */
export async function resolveNpmCommand(
  hostAdapter: LauncherHostAdapter,
  nodeBinaryPath: string,
): Promise<NpmCommandSpec> {
  const trimmedPath = nodeBinaryPath.trim();
  const isWindows = isWindowsPlatform(hostAdapter.platform());
  const effectiveNodeCommand = isWindows ? 'node.exe' : trimmedPath;

  if (trimmedPath.includes('/') || trimmedPath.includes('\\')) {
    const coLocated = await findCoLocatedNpmCli(hostAdapter, trimmedPath);
    if (coLocated !== null) {
      return { command: effectiveNodeCommand, prefixArgs: [coLocated] };
    }
  }

  if (isWindows) {
    const manifest = await readManagedManifest(hostAdapter);
    if (manifest !== null) {
      if (
        manifest.npmCliPath !== undefined &&
        (await hostAdapter.fileExists(manifest.npmCliPath))
      ) {
        return { command: 'node.exe', prefixArgs: [manifest.npmCliPath] };
      }
      const dataDir = hostAdapter.dataDir();
      if (dataDir !== null) {
        const manifestDirNpmCli = hostAdapter.pathJoin(
          dataDir,
          'runtime',
          manifest.dirName,
          'node_modules',
          'npm',
          'bin',
          'npm-cli.js',
        );
        if (await hostAdapter.fileExists(manifestDirNpmCli)) {
          return { command: 'node.exe', prefixArgs: [manifestDirNpmCli] };
        }
      }
    }

    if (!trimmedPath.includes('/') && !trimmedPath.includes('\\')) {
      const probed = await probeWindowsNode(hostAdapter);
      if (probed !== null && probed.execPath !== null) {
        const systemNpmCli = await findCoLocatedNpmCli(hostAdapter, probed.execPath);
        if (systemNpmCli !== null) {
          return { command: 'node.exe', prefixArgs: [systemNpmCli] };
        }
      }
    }
  }

  return {
    command: isWindows ? 'npm.cmd' : 'npm',
    prefixArgs: [],
  };
}

async function resolveSystemNodePath(hostAdapter: LauncherHostAdapter): Promise<string> {
  const lookupCommand = hostAdapter.platform() === 'windows' ? 'where' : 'which';
  try {
    const out = await hostAdapter.runCommand(lookupCommand, ['node'], {
      timeoutMs: PROBE_TIMEOUT_MS,
    });
    if (out.code === 0) {
      const firstLine = out.stdout.trim().split(/\r?\n/)[0]?.trim();
      if (firstLine !== undefined && firstLine.length > 0) {
        return firstLine;
      }
    }
  } catch (error) {
    console.debug('Could not resolve absolute path of system node', error);
  }
  return 'node';
}

export interface NodeProbeOptions {
  readonly appRootDir?: string;
}

export interface NodeInstallOptions {
  readonly appRootDir?: string;
  readonly onLog?: (line: string) => void;
  readonly nodeMirror?: NodeMirrorPreference;
  readonly proxyMode?: ProxyMode;
  readonly proxyUrl?: string;
  /** Reused when `ready`; with `nodeMirror: 'auto'` any other state triggers a fresh probe. */
  readonly probeState?: NetworkProbeState;
}

/**
 * curl reads `http(s)_proxy` from its environment on its own (the `system` mode), so only the
 * explicit modes need flags: `direct` bypasses every proxy, `custom` proxies all hosts except
 * loopback and domestic mirrors.
 */
export function buildCurlProxyArgs(proxyMode: ProxyMode, proxyUrl: string): readonly string[] {
  switch (proxyMode) {
    case 'system':
      return [];
    case 'direct':
      return ['--noproxy', '*'];
    case 'custom': {
      const trimmed = proxyUrl.trim();
      return parseProxyUrl(trimmed) === null
        ? []
        : ['--proxy', trimmed, '--noproxy', CURL_CUSTOM_PROXY_NO_PROXY];
    }
    default:
      return assertNever(proxyMode);
  }
}

function isMirrorScopedFailure(error: unknown): error is LauncherDomainError {
  return error instanceof LauncherDomainError && MIRROR_SCOPED_FAILURE_CODES.has(error.code);
}

interface DownloadContext {
  readonly target: NodeDistTarget;
  readonly downloadsDir: string;
  readonly curlProxyArgs: readonly string[];
  /** Every archive path written, so the installer can remove partial downloads from any mirror. */
  readonly downloadedArchives: Set<string>;
  readonly log: (line: string) => void;
}

interface VerifiedArchive {
  readonly release: NodeDistRelease;
  readonly archiveFilename: string;
  readonly archivePath: string;
}

export interface NodeRuntimeManager {
  readonly state: () => NodeRuntimeState;
  probe(nodeMode: NodeMode, options?: Readonly<NodeProbeOptions>): Promise<NodeRuntimeState>;
  installManagedNode24(options?: Readonly<NodeInstallOptions>): Promise<NodeRuntimeState>;
}

export function createNodeRuntimeManager(hostAdapter: LauncherHostAdapter): NodeRuntimeManager {
  const runtimeState = signal<NodeRuntimeState>({ kind: 'probing' });

  async function findManagedNode(): Promise<{
    readonly binaryPath: string;
    readonly version: NodeSemver;
  } | null> {
    const dataDir = hostAdapter.dataDir();
    if (dataDir === null) {
      return null;
    }
    const target = resolveNodeDistTarget(hostAdapter.platform(), hostAdapter.arch());
    if (target === null) {
      return null;
    }

    const runtimeDir = hostAdapter.pathJoin(dataDir, 'runtime');
    const manifestPath = hostAdapter.pathJoin(runtimeDir, CURRENT_MANIFEST_FILENAME);
    if (await hostAdapter.fileExists(manifestPath)) {
      const manifestRaw = await hostAdapter.readTextFile(manifestPath);
      const manifest = parseManifest(manifestRaw);
      if (manifest !== null && (await hostAdapter.fileExists(manifest.binaryPath))) {
        const version = await probeNodeBinary(hostAdapter, manifest.binaryPath);
        if (version !== null && isSupportedNodeVersion(version)) {
          return { binaryPath: manifest.binaryPath, version };
        }
      }
    }

    const entries = await hostAdapter.readdir(runtimeDir);
    const matchingDirs = entries
      .filter((name) => name.startsWith('node-v24.') && name.endsWith(`-${target.targetSlug}`))
      .sort()
      .reverse();

    for (const dirName of matchingDirs) {
      const binaryPath = hostAdapter.pathJoin(
        runtimeDir,
        dirName,
        ...target.binaryRelativePath.split('/'),
      );
      if (await hostAdapter.fileExists(binaryPath)) {
        const version = await probeNodeBinary(hostAdapter, binaryPath);
        if (version !== null && isSupportedNodeVersion(version)) {
          return { binaryPath, version };
        }
      }
    }
    return null;
  }

  async function probeWindows(
    nodeMode: NodeMode,
    options?: Readonly<NodeProbeOptions>,
  ): Promise<NodeRuntimeState> {
    const manifest = await readManagedManifest(hostAdapter);
    const probed = await probeWindowsNode(hostAdapter);
    if (probed === null) {
      return { kind: 'missing', reason: 'not-found' };
    }

    const launcherDir = resolveWindowsLauncherDir(hostAdapter, options?.appRootDir);
    const matchesManifestLauncher =
      probed.execPath !== null &&
      manifest?.launcherBinaryPath !== undefined &&
      normalizeWinPathForComparison(probed.execPath) ===
        normalizeWinPathForComparison(manifest.launcherBinaryPath);
    const matchesCurrentLauncherDir =
      probed.execPath !== null &&
      launcherDir !== null &&
      normalizeWinPathForComparison(probed.execPath) ===
        normalizeWinPathForComparison(hostAdapter.pathJoin(launcherDir, 'node.exe'));
    const matchesManifestVersion = manifest !== null && probed.version.raw === manifest.version;

    const isManaged =
      manifest !== null &&
      (matchesManifestLauncher || matchesCurrentLauncherDir || matchesManifestVersion);

    if (isManaged && isSupportedNodeVersion(probed.version)) {
      return {
        kind: 'ready',
        source: 'managed',
        binaryPath: 'node.exe',
        version: probed.version,
      };
    }

    if (nodeMode === 'managed') {
      return { kind: 'missing', reason: 'not-found' };
    }

    if (isSupportedNodeVersion(probed.version)) {
      return {
        kind: 'ready',
        source: 'system',
        binaryPath: probed.execPath ?? 'node.exe',
        version: probed.version,
      };
    }

    return {
      kind: 'missing',
      reason: 'outdated',
      foundVersion: probed.version.raw,
    };
  }

  async function probe(
    nodeMode: NodeMode,
    options?: Readonly<NodeProbeOptions>,
  ): Promise<NodeRuntimeState> {
    runtimeState.set({ kind: 'probing' });

    if (isWindowsPlatform(hostAdapter.platform())) {
      const next = await probeWindows(nodeMode, options);
      runtimeState.set(next);
      return next;
    }

    const managed = await findManagedNode();
    if (managed !== null) {
      const next: NodeRuntimeState = {
        kind: 'ready',
        source: 'managed',
        binaryPath: managed.binaryPath,
        version: managed.version,
      };
      runtimeState.set(next);
      return next;
    }

    if (nodeMode === 'managed') {
      const missing: NodeRuntimeState = { kind: 'missing', reason: 'not-found' };
      runtimeState.set(missing);
      return missing;
    }

    const systemVersion = await probeNodeBinary(hostAdapter, 'node');
    if (systemVersion !== null) {
      if (isSupportedNodeVersion(systemVersion)) {
        const binaryPath = await resolveSystemNodePath(hostAdapter);
        const ready: NodeRuntimeState = {
          kind: 'ready',
          source: 'system',
          binaryPath,
          version: systemVersion,
        };
        runtimeState.set(ready);
        return ready;
      }
      const outdated: NodeRuntimeState = {
        kind: 'missing',
        reason: 'outdated',
        foundVersion: systemVersion.raw,
      };
      runtimeState.set(outdated);
      return outdated;
    }

    const notFound: NodeRuntimeState = { kind: 'missing', reason: 'not-found' };
    runtimeState.set(notFound);
    return notFound;
  }

  async function verifyArchiveChecksum(archivePath: string, expectedSha256: string): Promise<void> {
    let bytes: Uint8Array;
    try {
      bytes = await hostAdapter.readBytesFile(archivePath);
    } catch (error) {
      throw new LauncherDomainError(
        'ARCHIVE_READ_FAILED',
        `Failed to read downloaded archive for SHA-256 verification: ${String(error)}`,
        { cause: error },
      );
    }
    const actualSha256 = computeSha256Hex(bytes);
    if (actualSha256 !== expectedSha256) {
      throw new LauncherDomainError(
        'SHA256_MISMATCH',
        `SHA-256 verification failed: expected ${expectedSha256}, got ${actualSha256}`,
      );
    }
  }

  async function fetchMirrorText(url: string, failureCode: string, label: string): Promise<string> {
    let response: Awaited<ReturnType<LauncherHostAdapter['fetchText']>>;
    try {
      response = await hostAdapter.fetchText(url);
    } catch (error) {
      throw new LauncherDomainError(failureCode, `Failed to fetch ${label}: ${String(error)}`, {
        cause: error,
      });
    }
    if (!response.ok) {
      throw new LauncherDomainError(
        failureCode,
        `Failed to fetch ${label} (HTTP ${response.status})`,
      );
    }
    return response.text;
  }

  /**
   * Resolves the latest Node 24 release on one mirror, streams its archive to disk, and verifies it
   * against that mirror's SHASUMS256.txt.
   * @throws {LauncherDomainError} a mirror-scoped code (see `MIRROR_SCOPED_FAILURE_CODES`) when the
   *   mirror is unusable, or a local code (`SHA256_TOOL_FAILED`, spawn errors) otherwise.
   */
  async function downloadVerifiedArchive(
    mirror: Readonly<NodeMirror>,
    ctx: Readonly<DownloadContext>,
  ): Promise<VerifiedArchive> {
    const { target, log } = ctx;
    runtimeState.set({ kind: 'installing', phase: 'fetching-metadata' });
    const indexUrl = `${mirror.baseUrl}/index.json`;
    log(`Fetching ${indexUrl}`);
    const indexText = await fetchMirrorText(
      indexUrl,
      'METADATA_FETCH_FAILED',
      'Node.js index.json',
    );

    let indexJson: unknown;
    try {
      indexJson = JSON.parse(indexText);
    } catch (error) {
      throw new LauncherDomainError('METADATA_INVALID', `Invalid index.json from ${indexUrl}`, {
        cause: error,
      });
    }
    const release = selectLatestNode24Release(indexJson, target.indexFileKey);
    if (release === null) {
      throw new LauncherDomainError(
        'NO_NODE24_RELEASE',
        `No Node.js 24 release found for ${target.targetSlug} on ${mirror.id}`,
      );
    }

    const archiveFilename = formatNodeArchiveFilename(release.version, target);
    const shasumsUrl = `${mirror.baseUrl}/${release.version}/SHASUMS256.txt`;
    log(`Fetching ${shasumsUrl}`);
    const shasumsText = await fetchMirrorText(shasumsUrl, 'SHASUMS_FETCH_FAILED', 'SHASUMS256.txt');
    const expectedSha256 = extractExpectedSha256(shasumsText, archiveFilename);
    if (expectedSha256 === null) {
      throw new LauncherDomainError(
        'SHA256_ENTRY_MISSING',
        `SHASUMS256.txt did not contain an entry for ${archiveFilename}`,
      );
    }

    const archivePath = hostAdapter.pathJoin(ctx.downloadsDir, archiveFilename);
    const archiveUrl = `${mirror.baseUrl}/${release.version}/${archiveFilename}`;
    ctx.downloadedArchives.add(archivePath);

    runtimeState.set({ kind: 'installing', phase: 'downloading', version: release.version });
    log(`Downloading ${archiveUrl}`);
    // Stream archive directly to disk via OS curl to avoid NSH's 8 MiB fs.writeFile cap.
    const curlCommand = isWindowsPlatform(hostAdapter.platform()) ? 'curl.exe' : 'curl';
    const downloadExit = await spawnCommandAndWait(
      hostAdapter,
      curlCommand,
      [
        '-fSL',
        '--retry',
        '3',
        '--connect-timeout',
        '20',
        ...ctx.curlProxyArgs,
        '-o',
        archivePath,
        archiveUrl,
      ],
      { cwd: ctx.downloadsDir, timeoutMs: DOWNLOAD_TIMEOUT_MS, onLog: log },
    );
    if (downloadExit.code !== 0) {
      throw new LauncherDomainError(
        'DOWNLOAD_FAILED',
        `Download exited with ${downloadExit.code ?? downloadExit.signal ?? 'error'}${downloadExit.error ? `: ${downloadExit.error}` : ''}`,
      );
    }

    runtimeState.set({ kind: 'installing', phase: 'verifying', version: release.version });
    log(`Verifying SHA-256 for ${archiveFilename}`);
    await verifyArchiveChecksum(archivePath, expectedSha256);
    return { release, archiveFilename, archivePath };
  }

  async function installManagedNode24(
    options: Readonly<NodeInstallOptions> = {},
  ): Promise<NodeRuntimeState> {
    const log = (message: string): void => {
      options.onLog?.(message);
    };

    const dataDir = hostAdapter.dataDir();
    if (dataDir === null) {
      const err: NodeRuntimeState = {
        kind: 'error',
        code: 'NO_DATA_DIR',
        message: 'App data directory is unavailable on this platform.',
      };
      runtimeState.set(err);
      return err;
    }

    const platformName = hostAdapter.platform();
    const archName = hostAdapter.arch();
    const target = resolveNodeDistTarget(platformName, archName);
    if (target === null) {
      const err: NodeRuntimeState = {
        kind: 'error',
        code: 'UNSUPPORTED_PLATFORM',
        message: `Unsupported platform or architecture: ${platformName}/${archName}`,
      };
      runtimeState.set(err);
      return err;
    }

    const downloadsDir = hostAdapter.pathJoin(dataDir, 'downloads');
    const runtimeDir = hostAdapter.pathJoin(dataDir, 'runtime');
    const downloadedArchives = new Set<string>();
    const nodeMirror = options.nodeMirror ?? 'auto';
    const proxyMode = options.proxyMode ?? 'system';

    try {
      await hostAdapter.mkdir(downloadsDir);
      await hostAdapter.mkdir(runtimeDir);
      runtimeState.set({ kind: 'installing', phase: 'fetching-metadata' });

      let probeState: NetworkProbeState = options.probeState ?? { kind: 'idle' };
      if (nodeMirror === 'auto' && probeState.kind !== 'ready') {
        log('Probing Node.js mirror latency...');
        probeState = await runNetworkProbe(hostAdapter);
      }
      const mirrorOrder = resolveOrderedNodeMirrors(nodeMirror, probeState);
      log(`Node.js mirror order (${nodeMirror}, proxy ${proxyMode}): ${mirrorOrder.join(' -> ')}`);

      const ctx: DownloadContext = {
        target,
        downloadsDir,
        curlProxyArgs: buildCurlProxyArgs(proxyMode, options.proxyUrl ?? ''),
        downloadedArchives,
        log,
      };
      const mirrorFailures: string[] = [];
      let verified: VerifiedArchive | null = null;
      for (const mirrorId of mirrorOrder) {
        try {
          verified = await downloadVerifiedArchive(NODE_MIRRORS[mirrorId], ctx);
          break;
        } catch (error) {
          if (!isMirrorScopedFailure(error)) {
            throw error;
          }
          mirrorFailures.push(`${mirrorId}: [${error.code}] ${error.message}`);
          log(`Mirror ${mirrorId} failed [${error.code}]: ${error.message}; failing over`);
        }
      }
      if (verified === null) {
        throw new LauncherDomainError(
          'ALL_MIRRORS_FAILED',
          `All Node.js mirrors failed: ${mirrorFailures.join('; ')}`,
        );
      }
      const { release, archiveFilename, archivePath } = verified;

      runtimeState.set({ kind: 'installing', phase: 'extracting', version: release.version });
      log(`Extracting ${archiveFilename} into ${runtimeDir}`);
      const isWindows = isWindowsPlatform(platformName);
      const tarCommand = isWindows ? 'tar.exe' : 'tar';
      const tarArgs =
        target.archiveExt === 'zip'
          ? ['-xf', archivePath, '-C', runtimeDir]
          : ['-xzf', archivePath, '-C', runtimeDir];
      const extractExit = await spawnCommandAndWait(hostAdapter, tarCommand, tarArgs, {
        cwd: runtimeDir,
        timeoutMs: EXTRACT_TIMEOUT_MS,
        onLog: log,
      });
      if (extractExit.code !== 0) {
        throw new LauncherDomainError(
          'EXTRACT_FAILED',
          `Archive extraction exited with ${extractExit.code ?? extractExit.signal ?? 'error'}`,
        );
      }

      const extractedDirName = formatNodeExtractedDirName(release.version, target);

      if (isWindows) {
        const npmCliPath = hostAdapter.pathJoin(
          runtimeDir,
          extractedDirName,
          'node_modules',
          'npm',
          'bin',
          'npm-cli.js',
        );
        const launcherDir = resolveWindowsLauncherDir(hostAdapter, options.appRootDir);
        let launcherBinaryPath: string | undefined;

        if (launcherDir !== null && (await isDirectoryWritableForNode(hostAdapter, launcherDir))) {
          log(`Placing node.exe into launcher directory ${launcherDir}`);
          // Use tar.exe --strip-components=1 so the ~75 MiB node.exe streams straight to disk
          // without hitting NSH's 8 MiB fs.writeFile cap.
          const placeExit = await spawnCommandAndWait(
            hostAdapter,
            'tar.exe',
            [
              '-xf',
              archivePath,
              '--strip-components=1',
              '-C',
              launcherDir,
              `${extractedDirName}/node.exe`,
            ],
            {
              cwd: launcherDir,
              timeoutMs: EXTRACT_TIMEOUT_MS,
              onLog: log,
            },
          );
          if (placeExit.code !== 0) {
            throw new LauncherDomainError(
              'EXTRACT_FAILED',
              `Failed to place node.exe into ${launcherDir} (exit ${placeExit.code ?? placeExit.signal ?? 'error'})`,
            );
          }
          launcherBinaryPath = hostAdapter.pathJoin(launcherDir, 'node.exe');
        }

        runtimeState.set({
          kind: 'installing',
          phase: 'verifying-binary',
          version: release.version,
        });
        const probed = await probeWindowsNode(hostAdapter);
        if (probed === null || !isSupportedNodeVersion(probed.version)) {
          const detail =
            launcherBinaryPath !== undefined
              ? `Extracted Node binary at ${launcherBinaryPath} failed version check`
              : 'Could not place node.exe beside Virtualism.exe (read-only folder) and no Node.js 24 was found on PATH';
          throw new LauncherDomainError('BINARY_VERIFY_FAILED', detail);
        }

        const manifest: ManagedRuntimeManifest = {
          version: probed.version.raw,
          dirName: extractedDirName,
          binaryPath: 'node.exe',
          npmCliPath,
          ...(launcherBinaryPath !== undefined ? { launcherBinaryPath } : {}),
        };
        await hostAdapter.writeTextFile(
          hostAdapter.pathJoin(runtimeDir, CURRENT_MANIFEST_FILENAME),
          JSON.stringify(manifest, null, 2),
        );

        log(
          `Managed Node.js ${probed.version.raw} ready at ${probed.execPath ?? launcherBinaryPath ?? 'node.exe'}`,
        );
        const ready: NodeRuntimeState = {
          kind: 'ready',
          source: 'managed',
          binaryPath: 'node.exe',
          version: probed.version,
        };
        runtimeState.set(ready);
        return ready;
      }

      runtimeState.set({
        kind: 'installing',
        phase: 'verifying-binary',
        version: release.version,
      });
      const binaryPath = hostAdapter.pathJoin(
        runtimeDir,
        extractedDirName,
        ...target.binaryRelativePath.split('/'),
      );
      const npmCliPath = hostAdapter.pathJoin(
        runtimeDir,
        extractedDirName,
        'lib',
        'node_modules',
        'npm',
        'bin',
        'npm-cli.js',
      );
      const verifiedVersion = await probeNodeBinary(hostAdapter, binaryPath);
      if (verifiedVersion === null || !isSupportedNodeVersion(verifiedVersion)) {
        throw new LauncherDomainError(
          'BINARY_VERIFY_FAILED',
          `Extracted Node binary at ${binaryPath} failed version check`,
        );
      }

      const manifest: ManagedRuntimeManifest = {
        version: verifiedVersion.raw,
        dirName: extractedDirName,
        binaryPath,
        npmCliPath,
      };
      await hostAdapter.writeTextFile(
        hostAdapter.pathJoin(runtimeDir, CURRENT_MANIFEST_FILENAME),
        JSON.stringify(manifest, null, 2),
      );

      log(`Managed Node.js ${verifiedVersion.raw} ready at ${binaryPath}`);
      const ready: NodeRuntimeState = {
        kind: 'ready',
        source: 'managed',
        binaryPath,
        version: verifiedVersion,
      };
      runtimeState.set(ready);
      return ready;
    } catch (error) {
      const code = error instanceof LauncherDomainError ? error.code : 'NODE_INSTALL_FAILED';
      const message = error instanceof Error ? error.message : String(error);
      log(`Node.js 24 install error [${code}]: ${message}`);
      const failed: NodeRuntimeState = { kind: 'error', code, message };
      runtimeState.set(failed);
      return failed;
    } finally {
      for (const archivePath of downloadedArchives) {
        try {
          await hostAdapter.unlink(archivePath);
        } catch (cleanupError) {
          log(`Could not remove temporary archive ${archivePath}: ${String(cleanupError)}`);
        }
      }
    }
  }

  return {
    state: () => runtimeState(),
    probe,
    installManagedNode24,
  };
}
