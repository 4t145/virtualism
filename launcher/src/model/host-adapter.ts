import fs from 'fs/promises';
import { Clipboard, host, openUrl, Storage } from 'nsh';
import os from 'os';
import path from 'path';
import process from 'process';
import { fileURLToPath } from 'url';

export function assertNever(value: never): never {
  throw new Error(`Unhandled discriminated union member: ${JSON.stringify(value)}`);
}

export class LauncherDomainError extends Error {
  readonly code: string;

  constructor(code: string, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'LauncherDomainError';
    this.code = code;
  }
}

/**
 * Per-child environment overrides. NSH `process.run` / `process.spawn` take no `env`, so these are
 * applied by the invocation wrapper (`env` on POSIX, `-EncodedCommand` `powershell.exe` on
 * Windows); see {@link resolveGrantedCommandInvocation}.
 */
export interface ChildEnvOverrides {
  readonly env?: Readonly<Record<string, string>>;
  readonly unsetEnv?: readonly string[];
}

export interface CommandRunOptions extends ChildEnvOverrides {
  readonly cwd?: string;
  readonly timeoutMs?: number;
}

export interface CommandRunOutput {
  readonly code: number | null;
  readonly signal: string | null;
  readonly stdout: string;
  readonly stderr: string;
}

export interface ProcessSpawnOptions extends ChildEnvOverrides {
  readonly cwd?: string;
  readonly timeoutMs?: number;
}

export interface ProcessExitEvent {
  readonly code: number | null;
  readonly signal: string | null;
  readonly error?: string;
  readonly errorCode?: string;
}

export interface ProcessHandle {
  readonly pid: number;
  onStdout(handler: (line: string) => void): void;
  onStderr(handler: (line: string) => void): void;
  onExit(handler: (result: ProcessExitEvent) => void): void;
  kill(): void;
}

export interface HttpTextResponse {
  readonly ok: boolean;
  readonly status: number;
  readonly text: string;
}

/** Outcome of an HTTP HEAD probe; network failures and timeouts report `status: 0`. */
export interface HttpProbeResult {
  readonly ok: boolean;
  readonly status: number;
  readonly latencyMs: number;
}

export const DEFAULT_HTTP_PROBE_TIMEOUT_MS = 4000;

export interface LauncherHostAdapter {
  platform(): string;
  arch(): string;
  dataDir(): string | null;
  homeDir(): string | null;
  env(name: string): string | undefined;
  defaultAppRootDir(): string;
  discoverAppRootDir(): Promise<string>;
  pathJoin(...segments: readonly string[]): string;
  pathDirname(filePath: string): string;
  fileExists(filePath: string): Promise<boolean>;
  readSymlink(filePath: string): Promise<string | null>;
  isDirectory(filePath: string): Promise<boolean>;
  mkdir(dirPath: string): Promise<void>;
  unlink(filePath: string): Promise<void>;
  readTextFile(filePath: string): Promise<string>;
  writeTextFile(filePath: string, content: string): Promise<void>;
  readBytesFile(filePath: string): Promise<Uint8Array>;
  writeBytesFile(filePath: string, data: Uint8Array): Promise<void>;
  readdir(dirPath: string): Promise<readonly string[]>;
  fetchText(url: string): Promise<HttpTextResponse>;
  /** Never rejects: unreachable endpoints and timeouts resolve with `ok: false, status: 0`. */
  probeUrlHead(url: string, timeoutMs?: number): Promise<HttpProbeResult>;
  runCommand(
    command: string,
    args: readonly string[],
    options?: Readonly<CommandRunOptions>,
  ): Promise<CommandRunOutput>;
  spawnProcess(
    command: string,
    args: readonly string[],
    options?: Readonly<ProcessSpawnOptions>,
  ): ProcessHandle;
  openExternalUrl(url: string): Promise<boolean>;
  copyToClipboard(text: string): Promise<boolean>;
  storageGet(key: string): Promise<string | null>;
  storageSet(key: string, value: string): Promise<void>;
  storageRemove(key: string): Promise<void>;
}

export type AppRootDiscoveryHost = Pick<
  LauncherHostAdapter,
  'fileExists' | 'pathJoin' | 'pathDirname'
>;

const MAX_APP_ROOT_SEARCH_STEPS = 12;

const VIRTUALISM_ENTRY_RELATIVE_PATHS = [
  ['packages', 'bundle', 'bin', 'virtualism.mjs'],
  ['scripts', 'start-web.mjs'],
] as const;

export interface GrantedCommandInvocation {
  readonly command: string;
  readonly args: readonly string[];
}

const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/**
 * Encodes a JS string as UTF-16LE Base64, matching PowerShell `-EncodedCommand` and
 * `[System.Text.Encoding]::Unicode.GetString([System.Convert]::FromBase64String(...))`.
 */
export function encodeUtf16LeBase64(text: string): string {
  const bytes = new Uint8Array(text.length * 2);
  for (let i = 0; i < text.length; i += 1) {
    const codeUnit = text.charCodeAt(i);
    bytes[i * 2] = codeUnit & 0xff;
    bytes[i * 2 + 1] = (codeUnit >> 8) & 0xff;
  }

  let encoded = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const hasB1 = i + 1 < bytes.length;
    const hasB2 = i + 2 < bytes.length;
    const b1 = hasB1 ? (bytes[i + 1] ?? 0) : 0;
    const b2 = hasB2 ? (bytes[i + 2] ?? 0) : 0;

    const triple = (b0 << 16) | (b1 << 8) | b2;
    encoded += BASE64_ALPHABET[(triple >> 18) & 0x3f];
    encoded += BASE64_ALPHABET[(triple >> 12) & 0x3f];
    encoded += hasB1 ? BASE64_ALPHABET[(triple >> 6) & 0x3f] : '=';
    encoded += hasB2 ? BASE64_ALPHABET[triple & 0x3f] : '=';
  }
  return encoded;
}

function psDecodedStringExpr(value: string): string {
  return `$__u.GetString([System.Convert]::FromBase64String('${encodeUtf16LeBase64(value)}'))`;
}

// Writes the parent launcher executable directory as raw UTF-8 to stdout so non-ASCII Windows
// folder paths survive even when the GUI launcher has no attached console (where setting
// `[Console]::OutputEncoding` throws IOException).
const WINDOWS_PARENT_EXE_DIR_SCRIPT = [
  '$ppid = (Get-CimInstance Win32_Process -Filter "ProcessId=$PID").ParentProcessId',
  '$p = Get-Process -Id $ppid -ErrorAction SilentlyContinue',
  'if ($p -and $p.Path) {',
  '  $dir = [System.IO.Path]::GetDirectoryName($p.Path)',
  '  $bytes = [System.Text.Encoding]::UTF8.GetBytes($dir + "`n")',
  '  $out = [System.Console]::OpenStandardOutput()',
  '  $out.Write($bytes, 0, $bytes.Length)',
  '  $out.Flush()',
  '}',
].join('; ');

function assertValidEnvKey(key: string): void {
  if (!ENV_KEY_RE.test(key)) {
    throw new LauncherDomainError('INVALID_ENV_KEY', `Invalid environment variable name "${key}"`);
  }
}

/**
 * Maps path-qualified binary invocations (such as managed `${dataDir}/runtime/.../bin/node` or
 * Nix/Homebrew system `node` paths) and per-child environment overrides onto exact commands granted
 * by `nsh.json#capabilities.process.execute`.
 * On POSIX, `env [-u KEY]... [KEY=VALUE]... command` execvp-replaces itself in-place with identical
 * PID and argument vector and no shell parsing. On Windows, `powershell.exe -EncodedCommand`
 * decodes every env value, executable path, and argument from UTF-16LE Base64 so spaces, quotes,
 * `%`, `$`, newlines, and Unicode paths pass with zero shell interpolation or `CommandLineToArgvW`
 * corruption.
 * @throws {LauncherDomainError} `INVALID_ENV_KEY` for names outside `[A-Za-z_][A-Za-z0-9_]*`.
 */
export function resolveGrantedCommandInvocation(
  platformName: string,
  command: string,
  args: readonly string[],
  envOptions?: Readonly<ChildEnvOverrides>,
): GrantedCommandInvocation {
  const envEntries = Object.entries(envOptions?.env ?? {});
  const unsetKeys = envOptions?.unsetEnv ?? [];
  for (const key of [...unsetKeys, ...envEntries.map(([key]) => key)]) {
    assertValidEnvKey(key);
  }
  const hasEnvOverrides = envEntries.length > 0 || unsetKeys.length > 0;
  const hasPathSeparator = command.includes('/') || command.includes('\\');
  if (!hasPathSeparator && !hasEnvOverrides) {
    return { command, args };
  }

  const normalizedPlatform = platformName.trim().toLowerCase();
  if (normalizedPlatform === 'windows' || normalizedPlatform === 'win32') {
    const scriptParts: string[] = [
      '$__u = [System.Text.Encoding]::Unicode',
      '$__utf8 = New-Object System.Text.UTF8Encoding $false',
      '$OutputEncoding = $__utf8',
      'try { [System.Console]::OutputEncoding = $__utf8 } catch {}',
    ];
    // Unset before setting so case-insensitive Windows keys (e.g. unset `http_proxy` + set
    // `HTTP_PROXY`) never clobber the newly assigned value.
    for (const key of unsetKeys) {
      scriptParts.push(`[System.Environment]::SetEnvironmentVariable('${key}', $null)`);
    }
    for (const [key, value] of envEntries) {
      scriptParts.push(
        `[System.Environment]::SetEnvironmentVariable('${key}', ${psDecodedStringExpr(value)})`,
      );
    }
    scriptParts.push(`$__exe = ${psDecodedStringExpr(command)}`);
    if (args.length > 0) {
      const decodedArgs = args.map((arg) => psDecodedStringExpr(arg)).join(', ');
      scriptParts.push(`$__args = @(${decodedArgs})`);
      scriptParts.push('& $__exe @__args');
    } else {
      scriptParts.push('& $__exe');
    }
    scriptParts.push('exit [int]$LASTEXITCODE');

    return {
      command: 'powershell.exe',
      args: [
        '-NoLogo',
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-WindowStyle',
        'Hidden',
        '-EncodedCommand',
        encodeUtf16LeBase64(scriptParts.join('; ')),
      ],
    };
  }

  const envArgs: string[] = [];
  for (const key of unsetKeys) {
    envArgs.push('-u', key);
  }
  for (const [key, value] of envEntries) {
    envArgs.push(`${key}=${value}`);
  }
  return {
    command: 'env',
    args: [...envArgs, command, ...args],
  };
}

function getErrorCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { readonly code?: unknown }).code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

function normalizeSeedDir(rawDir: string): string {
  const trimmed = rawDir.trim();
  if (trimmed.length <= 1) {
    return trimmed;
  }
  const stripped = trimmed.replace(/[\\/]+$/, '');
  if (stripped.length === 0) {
    return trimmed[0] ?? '/';
  }
  if (/^[A-Za-z]:$/.test(stripped)) {
    return `${stripped}${trimmed[stripped.length] ?? '\\'}`;
  }
  return stripped;
}

function parentDirOf(hostAdapter: AppRootDiscoveryHost, normalizedDir: string): string {
  if (/^[A-Za-z]:/.test(normalizedDir) || normalizedDir.includes('\\')) {
    if (/^[A-Za-z]:[\\/]?$/.test(normalizedDir)) {
      return normalizedDir;
    }
    const lastSep = Math.max(normalizedDir.lastIndexOf('\\'), normalizedDir.lastIndexOf('/'));
    if (lastSep < 0) {
      return normalizedDir;
    }
    const rawParent = normalizedDir.slice(0, lastSep);
    if (/^[A-Za-z]:$/.test(rawParent)) {
      return `${rawParent}${normalizedDir[lastSep] ?? '\\'}`;
    }
    return normalizeSeedDir(rawParent);
  }
  return normalizeSeedDir(hostAdapter.pathDirname(normalizedDir));
}

async function hasVirtualismLaunchEntry(
  hostAdapter: AppRootDiscoveryHost,
  candidateRoot: string,
): Promise<boolean> {
  for (const segments of VIRTUALISM_ENTRY_RELATIVE_PATHS) {
    if (await hostAdapter.fileExists(hostAdapter.pathJoin(candidateRoot, ...segments))) {
      return true;
    }
  }
  return false;
}

/**
 * Searches upward from ordered seed directories to locate the Virtualism workspace or co-bundled
 * app root containing `packages/bundle/bin/virtualism.mjs` or `scripts/start-web.mjs`.
 * At each ancestor directory, co-bundled `app` and `resources/app` subdirectories take precedence
 * over the ancestor directory itself.
 */
export async function findVirtualismRootFromSeeds(
  hostAdapter: AppRootDiscoveryHost,
  seedDirs: readonly string[],
): Promise<string> {
  const seenSeeds = new Set<string>();
  const checkedCandidates = new Set<string>();

  for (const rawSeed of seedDirs) {
    const seed = normalizeSeedDir(rawSeed);
    if (seed.length === 0 || seenSeeds.has(seed)) {
      continue;
    }
    seenSeeds.add(seed);

    let cur = seed;
    for (let step = 0; step < MAX_APP_ROOT_SEARCH_STEPS; step += 1) {
      const candidates = [
        hostAdapter.pathJoin(cur, 'app'),
        hostAdapter.pathJoin(cur, 'resources', 'app'),
        cur,
      ];
      for (const candidate of candidates) {
        if (checkedCandidates.has(candidate)) {
          continue;
        }
        checkedCandidates.add(candidate);
        if (await hasVirtualismLaunchEntry(hostAdapter, candidate)) {
          return candidate;
        }
      }

      const parent = parentDirOf(hostAdapter, cur);
      if (parent.length === 0 || parent === cur) {
        break;
      }
      cur = parent;
    }
  }

  return '';
}

async function readSymlinkSafely(linkPath: string): Promise<string | null> {
  try {
    const target = await fs.readlink(linkPath);
    const trimmed = target.trim();
    return trimmed.length > 0 ? trimmed : null;
  } catch (error) {
    const code = getErrorCode(error);
    if (
      code === 'ENOENT' ||
      code === 'ENOTDIR' ||
      code === 'EINVAL' ||
      code === 'EACCES' ||
      code === 'ERR_ACCESS_DENIED' ||
      code === 'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM'
    ) {
      return null;
    }
    console.debug(`Could not read symlink ${linkPath}`, error);
    return null;
  }
}

function detectModuleDirFromUrl(): string {
  try {
    if (!import.meta.url.startsWith('file:')) {
      return '';
    }
    return path.dirname(fileURLToPath(import.meta.url));
  } catch (error) {
    console.debug('Could not infer module directory from module URL', error);
    return '';
  }
}

function detectRepoAppRootFromModuleUrl(): string {
  const moduleDir = detectModuleDirFromUrl();
  if (moduleDir.length === 0) {
    return '';
  }
  // launcher/src/model/host-adapter.ts -> repo root is 3 parent levels above moduleDir
  return path.resolve(moduleDir, '..', '..', '..');
}

export function createDesktopHostAdapter(): LauncherHostAdapter {
  const moduleDir = detectModuleDirFromUrl();
  const inferredRoot = detectRepoAppRootFromModuleUrl();

  const adapter: LauncherHostAdapter = {
    platform(): string {
      return os.platform();
    },
    arch(): string {
      return os.arch();
    },
    dataDir(): string | null {
      return process.dataDir;
    },
    homeDir(): string | null {
      try {
        return os.homedir();
      } catch (error) {
        const code = getErrorCode(error);
        if (code === 'ERR_FEATURE_UNAVAILABLE_ON_PLATFORM' || code === 'ERR_ACCESS_DENIED') {
          return null;
        }
        return null;
      }
    },
    env(name: string): string | undefined {
      return process.env[name];
    },
    defaultAppRootDir(): string {
      const fromEnv = process.env['VIRTUALISM_APP_ROOT'];
      if (typeof fromEnv === 'string' && fromEnv.trim().length > 0) {
        return fromEnv.trim();
      }
      return '';
    },
    async discoverAppRootDir(): Promise<string> {
      const fromEnv = process.env['VIRTUALISM_APP_ROOT'];
      if (typeof fromEnv === 'string' && fromEnv.trim().length > 0) {
        return fromEnv.trim();
      }

      const seeds: string[] = [];
      const normalizedPlatform = os.platform().trim().toLowerCase();
      const isWindows = normalizedPlatform === 'windows' || normalizedPlatform === 'win32';

      if (isWindows) {
        try {
          const exeDirOut = await adapter.runCommand(
            'powershell.exe',
            [
              '-NoLogo',
              '-NoProfile',
              '-NonInteractive',
              '-WindowStyle',
              'Hidden',
              '-EncodedCommand',
              encodeUtf16LeBase64(WINDOWS_PARENT_EXE_DIR_SCRIPT),
            ],
            { timeoutMs: 3000 },
          );
          if (exeDirOut.code === 0) {
            const exeDir = exeDirOut.stdout.trim().split(/\r?\n/)[0]?.trim() ?? '';
            if (exeDir.length > 0) {
              seeds.push(exeDir);
            }
          }
        } catch (error) {
          console.debug('Could not determine Windows launcher executable directory', error);
        }
      }

      const appImage = process.env['APPIMAGE'];
      if (typeof appImage === 'string' && appImage.trim().length > 0) {
        seeds.push(path.dirname(appImage.trim()));
      }

      if (!isWindows) {
        const exePath = await readSymlinkSafely('/proc/self/exe');
        if (exePath !== null) {
          seeds.push(path.dirname(exePath));
        }
      }

      const owd = process.env['OWD'];
      if (typeof owd === 'string' && owd.trim().length > 0) {
        seeds.push(owd.trim());
      }

      if (!isWindows) {
        const procCwd = await readSymlinkSafely('/proc/self/cwd');
        if (procCwd !== null) {
          seeds.push(procCwd);
        }
      }

      if (moduleDir.length > 0) {
        seeds.push(moduleDir);
      }

      if (inferredRoot.length > 0) {
        seeds.push(inferredRoot);
      }

      if (isWindows) {
        const localAppData = process.env['LOCALAPPDATA'];
        if (typeof localAppData === 'string' && localAppData.trim().length > 0) {
          seeds.push(path.join(localAppData.trim(), 'Programs', 'Virtualism'));
        }
      }

      const home = adapter.homeDir();
      if (home !== null && home.trim().length > 0) {
        seeds.push(path.join(home, 'Github', '4t145', 'virtualism'));
        seeds.push(path.join(home, 'virtualism'));
      }

      return await findVirtualismRootFromSeeds(adapter, seeds);
    },
    pathJoin(...segments: readonly string[]): string {
      return path.join(...segments);
    },
    pathDirname(filePath: string): string {
      return path.dirname(filePath);
    },
    async fileExists(filePath: string): Promise<boolean> {
      try {
        return await fs.exists(filePath);
      } catch (error) {
        const code = getErrorCode(error);
        if (
          code === 'ENOENT' ||
          code === 'ENOTDIR' ||
          code === 'EACCES' ||
          code === 'ERR_ACCESS_DENIED'
        ) {
          return false;
        }
        throw error;
      }
    },
    async readSymlink(filePath: string): Promise<string | null> {
      return await readSymlinkSafely(filePath);
    },
    async isDirectory(filePath: string): Promise<boolean> {
      try {
        const stats = await fs.stat(filePath);
        return stats.isDirectory();
      } catch (error) {
        const code = getErrorCode(error);
        if (
          code === 'ENOENT' ||
          code === 'ENOTDIR' ||
          code === 'EACCES' ||
          code === 'ERR_ACCESS_DENIED'
        ) {
          return false;
        }
        throw error;
      }
    },
    async mkdir(dirPath: string): Promise<void> {
      await fs.mkdir(dirPath, { recursive: true });
    },
    async unlink(filePath: string): Promise<void> {
      try {
        await fs.unlink(filePath);
      } catch (error) {
        if (getErrorCode(error) === 'ENOENT') {
          return;
        }
        throw error;
      }
    },
    async readTextFile(filePath: string): Promise<string> {
      return await fs.readFile(filePath, 'utf8');
    },
    async writeTextFile(filePath: string, content: string): Promise<void> {
      await fs.writeFile(filePath, content);
    },
    async readBytesFile(filePath: string): Promise<Uint8Array> {
      return await fs.readFile(filePath);
    },
    async writeBytesFile(filePath: string, data: Uint8Array): Promise<void> {
      await fs.writeFile(filePath, data);
    },
    async readdir(dirPath: string): Promise<readonly string[]> {
      try {
        return await fs.readdir(dirPath);
      } catch (error) {
        if (getErrorCode(error) === 'ENOENT') {
          return [];
        }
        throw error;
      }
    },
    async fetchText(url: string): Promise<HttpTextResponse> {
      const response = await fetch(url);
      const text = await response.text();
      return {
        ok: response.ok,
        status: response.status,
        text,
      };
    },
    async probeUrlHead(url: string, timeoutMs?: number): Promise<HttpProbeResult> {
      const start = Date.now();
      const controller = new AbortController();
      const timer = setTimeout(() => {
        controller.abort();
      }, timeoutMs ?? DEFAULT_HTTP_PROBE_TIMEOUT_MS);
      try {
        const response = await fetch(url, { method: 'HEAD', signal: controller.signal });
        return {
          ok: response.ok,
          status: response.status,
          latencyMs: Math.max(1, Date.now() - start),
        };
      } catch (error) {
        console.debug(`HEAD probe failed for ${url}`, error);
        return { ok: false, status: 0, latencyMs: Math.max(1, Date.now() - start) };
      } finally {
        clearTimeout(timer);
      }
    },
    async runCommand(
      command: string,
      args: readonly string[],
      options?: Readonly<CommandRunOptions>,
    ): Promise<CommandRunOutput> {
      const runOpts: { cwd?: string; timeoutMs?: number } = {};
      if (options?.cwd !== undefined) {
        runOpts.cwd = options.cwd;
      }
      if (options?.timeoutMs !== undefined) {
        runOpts.timeoutMs = options.timeoutMs;
      }
      const invocation = resolveGrantedCommandInvocation(os.platform(), command, args, options);
      const result = await process.run(invocation.command, [...invocation.args], runOpts);
      return {
        code: result.code ?? null,
        signal: result.signal ?? null,
        stdout: result.stdout,
        stderr: result.stderr,
      };
    },
    spawnProcess(
      command: string,
      args: readonly string[],
      options?: Readonly<ProcessSpawnOptions>,
    ): ProcessHandle {
      const spawnOpts: { cwd?: string; timeoutMs?: number; lines: boolean } = {
        lines: true,
      };
      if (options?.cwd !== undefined) {
        spawnOpts.cwd = options.cwd;
      }
      if (options?.timeoutMs !== undefined) {
        spawnOpts.timeoutMs = options.timeoutMs;
      }
      const invocation = resolveGrantedCommandInvocation(os.platform(), command, args, options);
      const child = process.spawn(invocation.command, [...invocation.args], spawnOpts);
      return {
        pid: child.pid,
        onStdout(handler: (line: string) => void): void {
          child.on('stdout', handler);
        },
        onStderr(handler: (line: string) => void): void {
          child.on('stderr', handler);
        },
        onExit(handler: (result: ProcessExitEvent) => void): void {
          child.on('exit', (raw) => {
            const event: ProcessExitEvent = {
              code: raw.code ?? null,
              signal: raw.signal ?? null,
              ...(raw.error ? { error: raw.error } : {}),
              ...(raw.errorCode ? { errorCode: raw.errorCode } : {}),
            };
            handler(event);
          });
        },
        kill(): void {
          child.kill();
        },
      };
    },
    async openExternalUrl(url: string): Promise<boolean> {
      const result = await openUrl(url);
      return result.opened;
    },
    async copyToClipboard(text: string): Promise<boolean> {
      const status = await Clipboard.writeText(text);
      return status !== 'failed';
    },
    async storageGet(key: string): Promise<string | null> {
      return await Storage.getItem(key);
    },
    async storageSet(key: string, value: string): Promise<void> {
      await Storage.setItem(key, value);
    },
    async storageRemove(key: string): Promise<void> {
      await Storage.removeItem(key);
    },
  };

  return adapter;
}

export interface FakeProcessSpec extends ChildEnvOverrides {
  readonly pid: number;
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd?: string;
}

export interface FakeProcessController {
  readonly pid: number;
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd?: string;
  readonly env: Readonly<Record<string, string>>;
  readonly unsetEnv: readonly string[];
  killed: boolean;
  emitStdout(line: string): void;
  emitStderr(line: string): void;
  emitExit(result: ProcessExitEvent): void;
}

export function createFakeProcessHandle(
  spec: Readonly<FakeProcessSpec>,
  onKill?: (controller: FakeProcessController) => void,
): { readonly handle: ProcessHandle; readonly controller: FakeProcessController } {
  const { pid } = spec;
  const stdoutListeners: Array<(line: string) => void> = [];
  const stderrListeners: Array<(line: string) => void> = [];
  const exitListeners: Array<(result: ProcessExitEvent) => void> = [];
  let exited: ProcessExitEvent | null = null;

  const controller: FakeProcessController = {
    pid,
    command: spec.command,
    args: [...spec.args],
    ...(spec.cwd !== undefined ? { cwd: spec.cwd } : {}),
    env: { ...spec.env },
    unsetEnv: [...(spec.unsetEnv ?? [])],
    killed: false,
    emitStdout(line: string): void {
      for (const listener of stdoutListeners) {
        listener(line);
      }
    },
    emitStderr(line: string): void {
      for (const listener of stderrListeners) {
        listener(line);
      }
    },
    emitExit(result: ProcessExitEvent): void {
      if (exited !== null) {
        return;
      }
      exited = result;
      for (const listener of exitListeners) {
        listener(result);
      }
    },
  };

  const handle: ProcessHandle = {
    pid,
    onStdout(handler: (line: string) => void): void {
      stdoutListeners.push(handler);
    },
    onStderr(handler: (line: string) => void): void {
      stderrListeners.push(handler);
    },
    onExit(handler: (result: ProcessExitEvent) => void): void {
      if (exited !== null) {
        handler(exited);
        return;
      }
      exitListeners.push(handler);
    },
    kill(): void {
      controller.killed = true;
      if (onKill !== undefined) {
        onKill(controller);
      }
    },
  };

  return { handle, controller };
}

function readStringParam(
  params: Readonly<Record<string, unknown>>,
  key: string,
  fallback: string,
): string {
  const value = params[key];
  return typeof value === 'string' ? value : fallback;
}

/** Probe endpoint keys accepted by `host.params['probeLatenciesJson']`; `null` marks unreachable. */
type TestProbeKey = 'npmmirror' | 'tuna' | 'official' | 'npm-npmmirror' | 'npm-official';

const DEFAULT_TEST_PROBE_LATENCIES: Readonly<Record<TestProbeKey, number | null>> = {
  npmmirror: 46,
  tuna: 72,
  official: 240,
  'npm-npmmirror': 52,
  'npm-official': 310,
};

function parseTestProbeLatencies(raw: unknown): Readonly<Record<TestProbeKey, number | null>> {
  if (typeof raw !== 'string') {
    return DEFAULT_TEST_PROBE_LATENCIES;
  }
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new LauncherDomainError('INVALID_TEST_PARAM', 'probeLatenciesJson must be a JSON object');
  }
  const overrides = parsed as Record<string, unknown>;
  const result = { ...DEFAULT_TEST_PROBE_LATENCIES };
  for (const key of Object.keys(result) as TestProbeKey[]) {
    const value = overrides[key];
    if (value === null || typeof value === 'number') {
      result[key] = value;
    }
  }
  return result;
}

function testProbeKeyForUrl(url: string): TestProbeKey | null {
  const hostname = URL.parse(url)?.hostname ?? '';
  if (hostname === 'registry.npmmirror.com') return 'npm-npmmirror';
  if (hostname === 'registry.npmjs.org') return 'npm-official';
  if (hostname === 'npmmirror.com' || hostname.endsWith('.npmmirror.com')) return 'npmmirror';
  if (hostname.endsWith('tsinghua.edu.cn')) return 'tuna';
  if (hostname === 'nodejs.org' || hostname.endsWith('.nodejs.org')) return 'official';
  return null;
}

/**
 * Deterministic stub adapter wired to NSH's real Storage, Clipboard, and openUrl,
 * while driving child processes and filesystem probes from test `host.params` and `host.on`.
 * Used exclusively during development headless `nsh test` runs.
 */
export function createTestBridgeHostAdapter(): LauncherHostAdapter {
  const params = host.params;
  const platformName = readStringParam(params, 'platform', 'linux');
  const archName = readStringParam(params, 'arch', 'x86_64');
  const dataDirPath = readStringParam(params, 'dataDir', '/virtualism-test-data');
  const appRootPath = readStringParam(params, 'appRootDir', '/virtualism-test-app');
  const discoveredAppRootPath = readStringParam(params, 'discoveredAppRoot', appRootPath);
  const nodeVersion =
    typeof params['nodeVersion'] === 'string' ? params['nodeVersion'] : 'v24.12.0';
  const nodeSource = readStringParam(params, 'nodeSource', 'system');
  const entryScriptMode = readStringParam(params, 'entryScript', 'bundle');
  const depsInstalled = params['depsInstalled'] !== 'false';
  const appRootReadOnly = params['appRootReadOnly'] === 'true';
  const autoAnnounceUrl =
    typeof params['autoAnnounceUrl'] === 'string' ? params['autoAnnounceUrl'] : null;
  const probeLatencies = parseTestProbeLatencies(params['probeLatenciesJson']);

  const effectiveAppRoot = discoveredAppRootPath.length > 0 ? discoveredAppRootPath : appRootPath;
  const files = new Map<string, string>();
  const binaryFiles = new Map<string, Uint8Array>();
  const symlinks = new Map<string, string>();
  const dirs = new Set<string>(
    effectiveAppRoot.length > 0 ? [dataDirPath, effectiveAppRoot] : [dataDirPath],
  );
  const textEncoder = new TextEncoder();
  const textDecoder = new TextDecoder();

  const joinPosix = (...segments: readonly string[]): string => {
    const cleaned = segments
      .filter((segment) => segment.length > 0)
      .join('/')
      .replace(/\/+/g, '/');
    return cleaned.length > 0 ? cleaned : '/';
  };

  const assertWritablePath = (targetPath: string): void => {
    if (!appRootReadOnly || effectiveAppRoot.length === 0) {
      return;
    }
    const prefix = effectiveAppRoot.endsWith('/') ? effectiveAppRoot : `${effectiveAppRoot}/`;
    if (targetPath === effectiveAppRoot || targetPath.startsWith(prefix)) {
      throw new LauncherDomainError('EROFS', 'Read-only file system');
    }
  };

  const isNpmInstallCommand = (command: string, args: readonly string[]): boolean => {
    if (!args.includes('install')) {
      return false;
    }
    return (
      command === 'npm' || command === 'npm.cmd' || args.some((arg) => arg.endsWith('npm-cli.js'))
    );
  };

  if (effectiveAppRoot.length > 0) {
    files.set(
      joinPosix(effectiveAppRoot, 'package.json'),
      JSON.stringify({ name: 'virtualism-standalone-runtime', private: true }),
    );
    if (entryScriptMode === 'bundle') {
      files.set(
        joinPosix(effectiveAppRoot, 'packages', 'bundle', 'bin', 'virtualism.mjs'),
        '#!/usr/bin/env node',
      );
    } else if (entryScriptMode === 'start-web') {
      files.set(joinPosix(effectiveAppRoot, 'scripts', 'start-web.mjs'), '// start-web');
    }
    if (depsInstalled) {
      files.set(
        joinPosix(effectiveAppRoot, 'node_modules', '@deepseek-ai', 'dsh', 'package.json'),
        '{}',
      );
    }
  }

  if (nodeSource === 'system') {
    files.set('/usr/local/lib/node_modules/npm/bin/npm-cli.js', '// npm cli');
  }

  if (nodeSource === 'managed' && nodeVersion.length > 0) {
    const dirName = `node-${nodeVersion}-linux-x64`;
    const binPath = joinPosix(dataDirPath, 'runtime', dirName, 'bin', 'node');
    files.set(binPath, 'binary');
    files.set(
      joinPosix(dataDirPath, 'runtime', dirName, 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
      '// npm cli',
    );
    files.set(
      joinPosix(dataDirPath, 'runtime', 'current.json'),
      JSON.stringify({ version: nodeVersion, dirName, binaryPath: binPath }),
    );
  }

  let nextPid = 4100;
  let activeProcess: FakeProcessController | null = null;

  host.on('test.process.stdout', (payload) => {
    if (typeof payload === 'string' && activeProcess !== null) {
      activeProcess.emitStdout(payload);
    }
  });
  host.on('test.process.stderr', (payload) => {
    if (typeof payload === 'string' && activeProcess !== null) {
      activeProcess.emitStderr(payload);
    }
  });
  host.on('test.process.exit', (payload) => {
    if (activeProcess === null) {
      return;
    }
    const exiting = activeProcess;
    activeProcess = null;
    const obj =
      typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>) : {};
    const code = typeof obj['code'] === 'number' ? obj['code'] : null;
    const signal = typeof obj['signal'] === 'string' ? obj['signal'] : null;
    if (
      code === 0 &&
      obj['createDepsSentinel'] !== false &&
      isNpmInstallCommand(exiting.command, exiting.args)
    ) {
      const targetRoot = exiting.cwd ?? effectiveAppRoot;
      if (targetRoot.length > 0) {
        files.set(
          joinPosix(targetRoot, 'node_modules', '@deepseek-ai', 'dsh', 'package.json'),
          '{}',
        );
      }
    }
    exiting.emitExit({ code, signal });
  });

  return {
    platform(): string {
      return platformName;
    },
    arch(): string {
      return archName;
    },
    dataDir(): string | null {
      return dataDirPath;
    },
    homeDir(): string | null {
      return '/virtualism-test-home';
    },
    env(): string | undefined {
      return undefined;
    },
    defaultAppRootDir(): string {
      return appRootPath;
    },
    async discoverAppRootDir(): Promise<string> {
      return discoveredAppRootPath;
    },
    pathJoin(...segments: readonly string[]): string {
      return joinPosix(...segments);
    },
    pathDirname(filePath: string): string {
      const idx = filePath.lastIndexOf('/');
      return idx <= 0 ? '/' : filePath.slice(0, idx);
    },
    async fileExists(filePath: string): Promise<boolean> {
      return files.has(filePath) || binaryFiles.has(filePath) || dirs.has(filePath);
    },
    async readSymlink(filePath: string): Promise<string | null> {
      return symlinks.get(filePath) ?? null;
    },
    async isDirectory(filePath: string): Promise<boolean> {
      if (dirs.has(filePath)) {
        return true;
      }
      const prefix = filePath.endsWith('/') ? filePath : `${filePath}/`;
      for (const existing of files.keys()) {
        if (existing.startsWith(prefix)) {
          return true;
        }
      }
      for (const existing of binaryFiles.keys()) {
        if (existing.startsWith(prefix)) {
          return true;
        }
      }
      for (const existing of dirs) {
        if (existing.startsWith(prefix)) {
          return true;
        }
      }
      return false;
    },
    async mkdir(dirPath: string): Promise<void> {
      assertWritablePath(dirPath);
      dirs.add(dirPath);
    },
    async unlink(filePath: string): Promise<void> {
      assertWritablePath(filePath);
      files.delete(filePath);
      binaryFiles.delete(filePath);
    },
    async readTextFile(filePath: string): Promise<string> {
      const content = files.get(filePath);
      if (content !== undefined) {
        return content;
      }
      const raw = binaryFiles.get(filePath);
      if (raw !== undefined) {
        return textDecoder.decode(raw);
      }
      throw new LauncherDomainError('ENOENT', `File not found: ${filePath}`);
    },
    async writeTextFile(filePath: string, content: string): Promise<void> {
      assertWritablePath(filePath);
      binaryFiles.delete(filePath);
      files.set(filePath, content);
    },
    async readBytesFile(filePath: string): Promise<Uint8Array> {
      const raw = binaryFiles.get(filePath);
      if (raw !== undefined) {
        return new Uint8Array(raw);
      }
      const content = files.get(filePath);
      if (content !== undefined) {
        return textEncoder.encode(content);
      }
      throw new LauncherDomainError('ENOENT', `File not found: ${filePath}`);
    },
    async writeBytesFile(filePath: string, data: Uint8Array): Promise<void> {
      assertWritablePath(filePath);
      const copy = new Uint8Array(data);
      binaryFiles.set(filePath, copy);
      files.set(filePath, textDecoder.decode(copy));
    },
    async readdir(dirPath: string): Promise<readonly string[]> {
      const prefix = dirPath.endsWith('/') ? dirPath : `${dirPath}/`;
      const names = new Set<string>();
      const collect = (candidatePath: string): void => {
        if (!candidatePath.startsWith(prefix)) {
          return;
        }
        const rest = candidatePath.slice(prefix.length);
        const first = rest.split('/')[0];
        if (first !== undefined && first.length > 0) {
          names.add(first);
        }
      };
      for (const filePath of files.keys()) {
        collect(filePath);
      }
      for (const filePath of binaryFiles.keys()) {
        collect(filePath);
      }
      for (const subdirPath of dirs) {
        collect(subdirPath);
      }
      return [...names].sort();
    },
    async fetchText(url: string): Promise<HttpTextResponse> {
      const response = await fetch(url);
      const text = await response.text();
      return {
        ok: response.ok,
        status: response.status,
        text,
      };
    },
    async probeUrlHead(url: string): Promise<HttpProbeResult> {
      const key = testProbeKeyForUrl(url);
      const latencyMs = key !== null ? probeLatencies[key] : null;
      return latencyMs !== null
        ? { ok: true, status: 200, latencyMs }
        : { ok: false, status: 0, latencyMs: DEFAULT_HTTP_PROBE_TIMEOUT_MS };
    },
    async runCommand(command: string, args: readonly string[]): Promise<CommandRunOutput> {
      if (args[0] === '--version') {
        if (nodeSource === 'none') {
          throw new LauncherDomainError('ENOENT', `Command not found: ${command}`);
        }
        return { code: 0, signal: null, stdout: `${nodeVersion}\n`, stderr: '' };
      }
      if (command === 'which' && args[0] === 'node') {
        return { code: 0, signal: null, stdout: '/usr/local/bin/node\n', stderr: '' };
      }
      return { code: 0, signal: null, stdout: '', stderr: '' };
    },
    spawnProcess(
      command: string,
      args: readonly string[],
      options?: Readonly<ProcessSpawnOptions>,
    ): ProcessHandle {
      const pid = nextPid;
      nextPid += 1;
      const { handle, controller } = createFakeProcessHandle(
        {
          pid,
          command,
          args,
          ...(options?.cwd !== undefined ? { cwd: options.cwd } : {}),
          ...(options?.env !== undefined ? { env: options.env } : {}),
          ...(options?.unsetEnv !== undefined ? { unsetEnv: options.unsetEnv } : {}),
        },
        (proc) => {
          proc.emitExit({ code: 0, signal: 'SIGTERM' });
          if (activeProcess === proc) {
            activeProcess = null;
          }
        },
      );
      activeProcess = controller;
      if (autoAnnounceUrl !== null && !isNpmInstallCommand(command, args)) {
        queueMicrotask(() => {
          if (!controller.killed) {
            controller.emitStdout(`Virtualism WebApp ready at ${autoAnnounceUrl}`);
          }
        });
      }
      return handle;
    },
    async openExternalUrl(url: string): Promise<boolean> {
      const result = await openUrl(url);
      return result.opened;
    },
    async copyToClipboard(text: string): Promise<boolean> {
      const status = await Clipboard.writeText(text);
      return status !== 'failed';
    },
    async storageGet(key: string): Promise<string | null> {
      return await Storage.getItem(key);
    },
    async storageSet(key: string, value: string): Promise<void> {
      await Storage.setItem(key, value);
    },
    async storageRemove(key: string): Promise<void> {
      await Storage.removeItem(key);
    },
  };
}
