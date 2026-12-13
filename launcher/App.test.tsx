import { describe, expect, open, test } from 'nsh/test';
import {
  type CommandRunOutput,
  createFakeProcessHandle,
  encodeUtf16LeBase64,
  type FakeProcessController,
  findVirtualismRootFromSeeds,
  type HttpProbeResult,
  type HttpTextResponse,
  LauncherDomainError,
  type LauncherHostAdapter,
  type ProcessHandle,
  resolveGrantedCommandInvocation,
} from './src/model/host-adapter';
import { createLauncherStore } from './src/model/launcher-store';
import {
  buildChildNetworkEnv,
  createNetworkProber,
  DEFAULT_NO_PROXY,
  type NetworkProbeState,
  NODE_MIRRORS,
  NPM_REGISTRIES,
  parseProxyUrl,
  resolveEffectiveNpmRegistryUrl,
  resolveOrderedNodeMirrors,
  runNetworkProbe,
} from './src/model/network-probe';
import {
  buildCurlProxyArgs,
  CURL_CUSTOM_PROXY_NO_PROXY,
  createNodeRuntimeManager,
  extractExpectedSha256,
  formatNodeArchiveFilename,
  isSupportedNodeVersion,
  parseComputedSha256Output,
  parseNodeSemver,
  resolveNodeDistTarget,
  resolveNpmCommand,
  selectLatestNode24Release,
} from './src/model/node-runtime';
import {
  buildLaunchArgs,
  createServiceSupervisor,
  extractAnnouncedEntryUrl,
  hasInstalledAppDependencies,
  MAX_LOG_LINES,
} from './src/model/service-supervisor';
import {
  createDefaultSettings,
  parsePersistedSettings,
  SETTINGS_STORAGE_KEY,
  type SettingsDraft,
  validateSettingsDraft,
} from './src/model/settings';

interface SpawnRecord {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd?: string;
  readonly env: Readonly<Record<string, string>>;
  readonly unsetEnv: readonly string[];
}

interface MemoryHostOptions {
  readonly platform?: string;
  readonly arch?: string;
  readonly dataDir?: string | null;
  readonly appRootDir?: string;
  readonly discoveredAppRootDir?: string;
  readonly appRootReadOnly?: boolean;
  readonly hostEnv?: Readonly<Record<string, string>>;
  /** Probe URL -> HEAD result; unlisted URLs are unreachable. */
  readonly probeResults?: Readonly<Record<string, HttpProbeResult>>;
  readonly initialFiles?: Readonly<Record<string, string>>;
  readonly symlinks?: Readonly<Record<string, string>>;
  readonly initialStorage?: Readonly<Record<string, string>>;
  readonly httpResponses?: Readonly<Record<string, HttpTextResponse>>;
  readonly onRunCommand?: (command: string, args: readonly string[]) => Promise<CommandRunOutput>;
  readonly onSpawnProcess?: (
    command: string,
    args: readonly string[],
    controller: FakeProcessController,
  ) => void;
}

function createMemoryHostAdapter(options: MemoryHostOptions = {}): {
  readonly adapter: LauncherHostAdapter;
  readonly files: Map<string, string>;
  readonly binaryFiles: Map<string, Uint8Array>;
  readonly unlinked: string[];
  readonly spawned: SpawnRecord[];
  readonly probedUrls: string[];
  readonly openedUrls: string[];
  readonly copiedTexts: string[];
  readonly storage: Map<string, string>;
} {
  const platformName = options.platform ?? 'linux';
  const archName = options.arch ?? 'x86_64';
  const isWindows =
    platformName.trim().toLowerCase() === 'windows' ||
    platformName.trim().toLowerCase() === 'win32';
  const pathSep = isWindows ? '\\' : '/';
  const dataDirPath = options.dataDir !== undefined ? options.dataDir : '/mock/data';
  const appRootDir = options.appRootDir ?? '/mock/app';
  const discoveredAppRootDir = options.discoveredAppRootDir ?? appRootDir;
  const appRootReadOnly = options.appRootReadOnly === true;

  const files = new Map<string, string>(Object.entries(options.initialFiles ?? {}));
  const binaryFiles = new Map<string, Uint8Array>();
  const symlinks = new Map<string, string>(Object.entries(options.symlinks ?? {}));
  const dirs = new Set<string>();
  const textEncoder = new TextEncoder();
  const textDecoder = new TextDecoder();
  if (dataDirPath !== null && dataDirPath.length > 0) {
    dirs.add(dataDirPath);
  }
  if (appRootDir.length > 0) {
    dirs.add(appRootDir);
  }
  const unlinked: string[] = [];
  const spawned: SpawnRecord[] = [];
  const probedUrls: string[] = [];
  const openedUrls: string[] = [];
  const copiedTexts: string[] = [];
  const storage = new Map<string, string>(Object.entries(options.initialStorage ?? {}));
  let nextPid = 9000;

  const joinPaths = (...segments: readonly string[]): string => {
    const nonEmpty = segments.filter((segment) => segment.length > 0);
    if (isWindows) {
      return nonEmpty
        .map((segment, index) =>
          index === 0 ? segment.replace(/[\\/]+$/, '') : segment.replace(/^[\\/]+|[\\/]+$/g, ''),
        )
        .join('\\');
    }
    return nonEmpty.join('/').replace(/\/+/g, '/');
  };

  const dirnameOf = (filePath: string): string => {
    if (isWindows) {
      if (/^[A-Za-z]:[\\/]?$/.test(filePath)) {
        return filePath;
      }
      const idx = Math.max(filePath.lastIndexOf('\\'), filePath.lastIndexOf('/'));
      if (idx < 0) {
        return '.';
      }
      const parent = filePath.slice(0, idx);
      return /^[A-Za-z]:$/.test(parent) ? `${parent}\\` : parent;
    }
    const idx = filePath.lastIndexOf('/');
    return idx <= 0 ? '/' : filePath.slice(0, idx);
  };

  const assertWritable = (targetPath: string): void => {
    if (!appRootReadOnly || appRootDir.length === 0) {
      return;
    }
    const prefix = appRootDir.endsWith(pathSep) ? appRootDir : `${appRootDir}${pathSep}`;
    if (targetPath === appRootDir || targetPath.startsWith(prefix)) {
      throw new LauncherDomainError('EROFS', 'Read-only file system');
    }
  };

  const adapter: LauncherHostAdapter = {
    platform: () => platformName,
    arch: () => archName,
    dataDir: () => dataDirPath,
    homeDir: () => '/mock/home',
    env: (name) => options.hostEnv?.[name],
    defaultAppRootDir: () => appRootDir,
    discoverAppRootDir: async () => discoveredAppRootDir,
    pathJoin: (...segments) => joinPaths(...segments),
    pathDirname: (filePath) => dirnameOf(filePath),
    fileExists: async (filePath) =>
      files.has(filePath) || binaryFiles.has(filePath) || dirs.has(filePath),
    readSymlink: async (filePath) => symlinks.get(filePath) ?? null,
    isDirectory: async (filePath) => {
      if (dirs.has(filePath)) {
        return true;
      }
      const prefix = filePath.endsWith(pathSep) ? filePath : `${filePath}${pathSep}`;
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
    mkdir: async (dirPath) => {
      assertWritable(dirPath);
      dirs.add(dirPath);
    },
    unlink: async (filePath) => {
      assertWritable(filePath);
      unlinked.push(filePath);
      files.delete(filePath);
      binaryFiles.delete(filePath);
    },
    readTextFile: async (filePath) => {
      const content = files.get(filePath);
      if (content !== undefined) {
        return content;
      }
      const raw = binaryFiles.get(filePath);
      if (raw !== undefined) {
        return textDecoder.decode(raw);
      }
      throw new LauncherDomainError('ENOENT', `Not found: ${filePath}`);
    },
    writeTextFile: async (filePath, content) => {
      assertWritable(filePath);
      binaryFiles.delete(filePath);
      files.set(filePath, content);
    },
    readBytesFile: async (filePath) => {
      const raw = binaryFiles.get(filePath);
      if (raw !== undefined) {
        return new Uint8Array(raw);
      }
      const content = files.get(filePath);
      if (content !== undefined) {
        return textEncoder.encode(content);
      }
      throw new LauncherDomainError('ENOENT', `Not found: ${filePath}`);
    },
    writeBytesFile: async (filePath, data) => {
      assertWritable(filePath);
      const copy = new Uint8Array(data);
      binaryFiles.set(filePath, copy);
      files.set(filePath, textDecoder.decode(copy));
    },
    readdir: async (dirPath) => {
      const prefix = dirPath.endsWith(pathSep) ? dirPath : `${dirPath}${pathSep}`;
      const names = new Set<string>();
      const collect = (candidatePath: string): void => {
        if (!candidatePath.startsWith(prefix)) {
          return;
        }
        const rest = candidatePath.slice(prefix.length);
        const first = rest.split(pathSep)[0];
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
    fetchText: async (url) => {
      const response = options.httpResponses?.[url];
      if (response === undefined) {
        return { ok: false, status: 404, text: 'not found' };
      }
      return response;
    },
    probeUrlHead: async (url) => {
      probedUrls.push(url);
      return options.probeResults?.[url] ?? { ok: false, status: 0, latencyMs: 4000 };
    },
    runCommand: async (command, args) => {
      if (options.onRunCommand !== undefined) {
        return await options.onRunCommand(command, args);
      }
      return { code: 1, signal: null, stdout: '', stderr: 'not stubbed' };
    },
    spawnProcess: (command, args, spawnOpts): ProcessHandle => {
      spawned.push({
        command,
        args: [...args],
        ...(spawnOpts?.cwd !== undefined ? { cwd: spawnOpts.cwd } : {}),
        env: { ...spawnOpts?.env },
        unsetEnv: [...(spawnOpts?.unsetEnv ?? [])],
      });
      const pid = nextPid;
      nextPid += 1;
      const { handle, controller } = createFakeProcessHandle(
        {
          pid,
          command,
          args,
          ...(spawnOpts?.cwd !== undefined ? { cwd: spawnOpts.cwd } : {}),
          ...(spawnOpts?.env !== undefined ? { env: spawnOpts.env } : {}),
          ...(spawnOpts?.unsetEnv !== undefined ? { unsetEnv: spawnOpts.unsetEnv } : {}),
        },
        (proc) => {
          proc.emitExit({ code: 0, signal: 'SIGTERM' });
        },
      );
      if (options.onSpawnProcess !== undefined) {
        options.onSpawnProcess(command, args, controller);
      }
      return handle;
    },
    openExternalUrl: async (url) => {
      openedUrls.push(url);
      return true;
    },
    copyToClipboard: async (text) => {
      copiedTexts.push(text);
      return true;
    },
    storageGet: async (key) => storage.get(key) ?? null,
    storageSet: async (key, value) => {
      storage.set(key, value);
    },
    storageRemove: async (key) => {
      storage.delete(key);
    },
  };

  return {
    adapter,
    files,
    binaryFiles,
    unlinked,
    spawned,
    probedUrls,
    openedUrls,
    copiedTexts,
    storage,
  };
}

describe('node-runtime pure helpers', () => {
  test('parseNodeSemver parses valid Node versions and checks >= 24', () => {
    const v24 = parseNodeSemver('v24.12.0\n');
    expect(v24).toEqual({ major: 24, minor: 12, patch: 0, raw: 'v24.12.0' });
    expect(v24 !== null && isSupportedNodeVersion(v24)).toBe(true);

    const plain = parseNodeSemver('24.0.1');
    expect(plain).toEqual({ major: 24, minor: 0, patch: 1, raw: 'v24.0.1' });

    const v22 = parseNodeSemver('v22.14.3');
    expect(v22).toEqual({ major: 22, minor: 14, patch: 3, raw: 'v22.14.3' });
    expect(v22 !== null && isSupportedNodeVersion(v22)).toBe(false);

    const nightly = parseNodeSemver('v25.1.0-nightly20260101');
    expect(nightly?.major).toBe(25);
    expect(nightly !== null && isSupportedNodeVersion(nightly)).toBe(true);

    expect(parseNodeSemver('')).toBeNull();
    expect(parseNodeSemver('node: command not found')).toBeNull();
    expect(parseNodeSemver('v24.x')).toBeNull();
  });

  test('resolveNodeDistTarget maps all supported desktop OS x arch combinations', () => {
    expect(resolveNodeDistTarget('linux', 'x86_64')).toEqual({
      distPlatform: 'linux',
      distArch: 'x64',
      targetSlug: 'linux-x64',
      indexFileKey: 'linux-x64',
      archiveExt: 'tar.gz',
      binaryRelativePath: 'bin/node',
      sha256Tool: 'sha256sum',
    });
    expect(resolveNodeDistTarget('linux', 'aarch64')).toMatchObject({
      targetSlug: 'linux-arm64',
      archiveExt: 'tar.gz',
      binaryRelativePath: 'bin/node',
    });
    expect(resolveNodeDistTarget('macos', 'aarch64')).toMatchObject({
      targetSlug: 'darwin-arm64',
      indexFileKey: 'osx-arm64-tar',
      archiveExt: 'tar.gz',
      binaryRelativePath: 'bin/node',
      sha256Tool: 'shasum',
    });
    expect(resolveNodeDistTarget('macos', 'x86_64')).toMatchObject({
      targetSlug: 'darwin-x64',
      indexFileKey: 'osx-x64-tar',
      archiveExt: 'tar.gz',
      binaryRelativePath: 'bin/node',
    });
    expect(resolveNodeDistTarget('windows', 'x86_64')).toMatchObject({
      targetSlug: 'win-x64',
      indexFileKey: 'win-x64-zip',
      archiveExt: 'zip',
      binaryRelativePath: 'node.exe',
      sha256Tool: 'certutil',
    });
    expect(resolveNodeDistTarget('windows', 'aarch64')).toMatchObject({
      targetSlug: 'win-arm64',
      indexFileKey: 'win-arm64-zip',
      archiveExt: 'zip',
      binaryRelativePath: 'node.exe',
    });
    expect(resolveNodeDistTarget('freebsd', 'x86_64')).toBeNull();
    expect(resolveNodeDistTarget('linux', 'riscv64')).toBeNull();
  });

  test('selectLatestNode24Release picks highest matching v24.x release', () => {
    const index = [
      { version: 'v25.2.0', lts: false, files: ['linux-x64'] },
      { version: 'v24.2.1', lts: 'Krypton', files: ['linux-x64', 'win-x64-zip'] },
      { version: 'v24.12.4', lts: 'Krypton', files: ['linux-x64', 'osx-arm64-tar'] },
      { version: 'v24.12.9', lts: 'Krypton', files: ['win-x64-zip'] },
      { version: 'v22.18.0', lts: 'Jod', files: ['linux-x64'] },
    ];

    const linuxRelease = selectLatestNode24Release(index, 'linux-x64');
    expect(linuxRelease?.version).toBe('v24.12.4');
    expect(linuxRelease?.lts).toBe('Krypton');

    const winRelease = selectLatestNode24Release(index, 'win-x64-zip');
    expect(winRelease?.version).toBe('v24.12.9');

    expect(selectLatestNode24Release({ invalid: true })).toBeNull();
    expect(selectLatestNode24Release([{ version: 'v22.14.0' }])).toBeNull();
  });

  test('extractExpectedSha256 and parseComputedSha256Output parse checksums accurately', () => {
    const expectedHash = 'a1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef0';
    const otherHash = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const shasums = [
      `${otherHash}  node-v24.12.4-darwin-arm64.tar.gz`,
      `${expectedHash.toUpperCase()}  node-v24.12.4-linux-x64.tar.gz`,
      `${otherHash} *node-v24.12.4-win-x64.zip`,
    ].join('\r\n');

    expect(extractExpectedSha256(shasums, 'node-v24.12.4-linux-x64.tar.gz')).toBe(expectedHash);
    expect(extractExpectedSha256(shasums, 'node-v24.12.4-win-x64.zip')).toBe(otherHash);
    expect(extractExpectedSha256(shasums, 'node-v24.12.4-linux-arm64.tar.gz')).toBeNull();

    expect(parseComputedSha256Output('sha256sum', `${expectedHash}  /tmp/node.tar.gz\n`)).toBe(
      expectedHash,
    );
    expect(
      parseComputedSha256Output('shasum', `${expectedHash.toUpperCase()}  /tmp/node.tar.gz\n`),
    ).toBe(expectedHash);
    expect(
      parseComputedSha256Output(
        'certutil',
        `SHA256 hash of node.zip:\r\n${expectedHash}\r\nCertUtil: -hashfile command completed successfully.\r\n`,
      ),
    ).toBe(expectedHash);
  });
});

function decodeUtf16LeBase64(encoded: string): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const bytes: number[] = [];
  for (let i = 0; i < encoded.length; i += 4) {
    const c0 = alphabet.indexOf(encoded[i] ?? '');
    const c1 = alphabet.indexOf(encoded[i + 1] ?? '');
    const c2Char = encoded[i + 2] ?? '=';
    const c3Char = encoded[i + 3] ?? '=';
    const c2 = c2Char === '=' ? 0 : alphabet.indexOf(c2Char);
    const c3 = c3Char === '=' ? 0 : alphabet.indexOf(c3Char);
    const triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    bytes.push((triple >> 16) & 0xff);
    if (c2Char !== '=') {
      bytes.push((triple >> 8) & 0xff);
    }
    if (c3Char !== '=') {
      bytes.push(triple & 0xff);
    }
  }
  let out = '';
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    out += String.fromCharCode((bytes[i] ?? 0) | ((bytes[i + 1] ?? 0) << 8));
  }
  return out;
}

describe('service-supervisor, settings, and host-adapter pure helpers', () => {
  test('resolveGrantedCommandInvocation preserves bare commands and wraps path-qualified binaries', () => {
    expect(resolveGrantedCommandInvocation('linux', 'node', ['--version'])).toEqual({
      command: 'node',
      args: ['--version'],
    });
    expect(
      resolveGrantedCommandInvocation('linux', '/nix/store/abc/bin/node', ['script.mjs']),
    ).toEqual({
      command: 'env',
      args: ['/nix/store/abc/bin/node', 'script.mjs'],
    });
    expect(
      resolveGrantedCommandInvocation('macos', '/opt/homebrew/bin/node', ['--version']),
    ).toEqual({
      command: 'env',
      args: ['/opt/homebrew/bin/node', '--version'],
    });
    expect(resolveGrantedCommandInvocation('win32', 'powershell.exe', ['-NoLogo'])).toEqual({
      command: 'powershell.exe',
      args: ['-NoLogo'],
    });
    expect(resolveGrantedCommandInvocation('win32', 'cmd.exe', ['/c', 'echo'])).toEqual({
      command: 'cmd.exe',
      args: ['/c', 'echo'],
    });

    const winNodePath = 'C:\\Program Files\\nodejs\\node.exe';
    const winScriptPath = 'D:\\Users\\Alice Smith\\测试目录\\Virtualism\\app\\script.mjs';
    const winWrapped = resolveGrantedCommandInvocation('windows', winNodePath, [winScriptPath]);
    expect(winWrapped.command).toBe('powershell.exe');
    expect(winWrapped.args.slice(0, 8)).toEqual([
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-WindowStyle',
      'Hidden',
      '-EncodedCommand',
    ]);
    expect(winWrapped.args).toHaveLength(9);
    const decodedScript = decodeUtf16LeBase64(winWrapped.args[8] ?? '');
    expect(decodedScript).toContain(
      `$__exe = $__u.GetString([System.Convert]::FromBase64String('${encodeUtf16LeBase64(winNodePath)}'))`,
    );
    expect(decodedScript).toContain(
      `$__args = @($__u.GetString([System.Convert]::FromBase64String('${encodeUtf16LeBase64(winScriptPath)}')))`,
    );
    expect(decodedScript).toContain('& $__exe @__args; exit [int]$LASTEXITCODE');
    // Encoded command carries zero unescaped whitespace or shell metacharacters.
    expect(/^[A-Za-z0-9+/=]+$/.test(winWrapped.args[8] ?? '')).toBe(true);
  });

  test('resolveGrantedCommandInvocation injects and unsets child env safely on POSIX and Windows', () => {
    const envOptions = {
      env: { NPM_CONFIG_REGISTRY: 'https://registry.npmmirror.com', NODE_USE_ENV_PROXY: '1' },
      unsetEnv: ['HTTP_PROXY', 'https_proxy'],
    };
    expect(resolveGrantedCommandInvocation('linux', 'node', ['app.mjs'], envOptions)).toEqual({
      command: 'env',
      args: [
        '-u',
        'HTTP_PROXY',
        '-u',
        'https_proxy',
        'NPM_CONFIG_REGISTRY=https://registry.npmmirror.com',
        'NODE_USE_ENV_PROXY=1',
        'node',
        'app.mjs',
      ],
    });
    expect(
      resolveGrantedCommandInvocation('macos', '/opt/homebrew/bin/node', ['--version'], {
        env: {},
        unsetEnv: [],
      }),
    ).toEqual({ command: 'env', args: ['/opt/homebrew/bin/node', '--version'] });

    const trickyEnvValue = 'a"&calc %TEMP% $env:PATH (1) 中文\r\nline2';
    const winEnvInvocation = resolveGrantedCommandInvocation(
      'windows',
      'C:\\Users\\Alice Smith\\node (24)\\node.exe',
      [],
      {
        env: {
          ...envOptions.env,
          TRICKY_VAL: trickyEnvValue,
        },
        unsetEnv: envOptions.unsetEnv,
      },
    );
    expect(winEnvInvocation.command).toBe('powershell.exe');
    expect(winEnvInvocation.args).toHaveLength(9);
    const decodedEnvScript = decodeUtf16LeBase64(winEnvInvocation.args[8] ?? '');
    const unsetIdx = decodedEnvScript.indexOf(
      "[System.Environment]::SetEnvironmentVariable('HTTP_PROXY', $null)",
    );
    const setIdx = decodedEnvScript.indexOf(
      "[System.Environment]::SetEnvironmentVariable('NPM_CONFIG_REGISTRY',",
    );
    expect(unsetIdx).toBeGreaterThan(-1);
    expect(setIdx).toBeGreaterThan(unsetIdx);
    expect(decodedEnvScript).toContain(
      "[System.Environment]::SetEnvironmentVariable('https_proxy', $null)",
    );
    expect(decodedEnvScript).toContain(
      `[System.Environment]::SetEnvironmentVariable('TRICKY_VAL', $__u.GetString([System.Convert]::FromBase64String('${encodeUtf16LeBase64(trickyEnvValue)}')))`,
    );
    expect(decodedEnvScript).toContain('& $__exe; exit [int]$LASTEXITCODE');
    // Raw untrusted env value must never be interpolated directly into PowerShell syntax.
    expect(decodedEnvScript).not.toContain('calc');

    expect(() =>
      resolveGrantedCommandInvocation('linux', 'node', [], { env: { 'BAD-KEY': 'x' } }),
    ).toThrow('Invalid environment variable name');
    expect(() =>
      resolveGrantedCommandInvocation('linux', 'node', [], { unsetEnv: ['A=B'] }),
    ).toThrow('Invalid environment variable name');
    expect(() =>
      resolveGrantedCommandInvocation('windows', 'node', [], { env: { 'BAD-KEY': 'x' } }),
    ).toThrow('Invalid environment variable name');
  });

  test('extractAnnouncedEntryUrl parses DSH WebApp URLs and ignores unrelated lines', () => {
    expect(extractAnnouncedEntryUrl('http://127.0.0.1:3180/?token=abc123', '127.0.0.1', 3180)).toBe(
      'http://127.0.0.1:3180/?token=abc123',
    );

    expect(
      extractAnnouncedEntryUrl(
        '\u001b[32mWebApp listening at http://127.0.0.1:3180/?token=tok-99\u001b[0m',
        '127.0.0.1',
        3180,
      ),
    ).toBe('http://127.0.0.1:3180/?token=tok-99');

    expect(
      extractAnnouncedEntryUrl('label: https://vt.4t145.com/?token=secret', '127.0.0.1', 3180),
    ).toBe('https://vt.4t145.com/?token=secret');

    expect(extractAnnouncedEntryUrl('Public: https://studio.example.com/', '127.0.0.1', 3180)).toBe(
      'https://studio.example.com/',
    );

    expect(extractAnnouncedEntryUrl('http://0.0.0.0:3180/?token=wild', '0.0.0.0', 3180)).toBe(
      'http://127.0.0.1:3180/?token=wild',
    );

    expect(extractAnnouncedEntryUrl('Booting Cordis runtime...', '127.0.0.1', 3180)).toBeNull();
    expect(
      extractAnnouncedEntryUrl(
        'Error: failed to fetch https://nodejs.org/dist/index.json',
        '127.0.0.1',
        3180,
      ),
    ).toBeNull();
    expect(
      extractAnnouncedEntryUrl(
        'Documentation available at https://docs.example.com/guide',
        '127.0.0.1',
        3180,
      ),
    ).toBeNull();
  });

  test('buildLaunchArgs builds flags with optional --public-url and --trusted-host', () => {
    const base = createDefaultSettings('/opt/virtualism', 'en-US');
    expect(buildLaunchArgs('/opt/virtualism/packages/bundle/bin/virtualism.mjs', base)).toEqual([
      '/opt/virtualism/packages/bundle/bin/virtualism.mjs',
      '--host',
      '127.0.0.1',
      '--port',
      '3180',
      '--no-open',
    ]);

    const tunneled = {
      ...base,
      host: '0.0.0.0',
      port: 4000,
      publicUrl: 'https://vt.4t145.com/',
    };
    expect(buildLaunchArgs('/opt/virtualism/scripts/start-web.mjs', tunneled)).toEqual([
      '/opt/virtualism/scripts/start-web.mjs',
      '--host',
      '0.0.0.0',
      '--port',
      '4000',
      '--no-open',
      '--public-url',
      'https://vt.4t145.com/',
      '--trusted-host',
      'vt.4t145.com',
    ]);
  });

  test('validateSettingsDraft and parsePersistedSettings enforce bounds', () => {
    const baseDraft: SettingsDraft = {
      host: '127.0.0.1',
      portText: '3180',
      autoOpenBrowser: true,
      nodeMode: 'auto',
      publicUrl: '',
      appRootDir: '/app',
      locale: 'en-US',
      proxyMode: 'system',
      proxyUrl: '',
      nodeMirror: 'auto',
      npmRegistry: 'auto',
    };
    const invalidHost = validateSettingsDraft({ ...baseDraft, host: 'bad host' });
    expect(invalidHost).toEqual({ ok: false, errorCode: 'INVALID_HOST' });

    const invalidPort = validateSettingsDraft({ ...baseDraft, portText: '70000' });
    expect(invalidPort).toEqual({ ok: false, errorCode: 'INVALID_PORT' });

    const invalidUrl = validateSettingsDraft({ ...baseDraft, publicUrl: 'ftp://example.com' });
    expect(invalidUrl).toEqual({ ok: false, errorCode: 'INVALID_PUBLIC_URL' });

    expect(validateSettingsDraft({ ...baseDraft, proxyMode: 'custom', proxyUrl: '' })).toEqual({
      ok: false,
      errorCode: 'INVALID_PROXY_URL',
    });
    expect(
      validateSettingsDraft({ ...baseDraft, proxyMode: 'custom', proxyUrl: 'ftp://proxy:21' }),
    ).toEqual({ ok: false, errorCode: 'INVALID_PROXY_URL' });
    const validProxy = validateSettingsDraft({
      ...baseDraft,
      proxyMode: 'custom',
      proxyUrl: '  http://127.0.0.1:7890  ',
      nodeMirror: 'tuna',
      npmRegistry: 'npmmirror',
    });
    expect(validProxy.ok && validProxy.settings).toMatchObject({
      proxyMode: 'custom',
      proxyUrl: 'http://127.0.0.1:7890',
      nodeMirror: 'tuna',
      npmRegistry: 'npmmirror',
    });
    // Non-custom modes keep whatever was typed without validating it.
    expect(validateSettingsDraft({ ...baseDraft, proxyUrl: 'not a url' }).ok).toBe(true);

    const defaults = createDefaultSettings('/default/app', 'zh-CN');
    expect(parsePersistedSettings('{not valid json', defaults)).toEqual(defaults);

    // Settings persisted before network options existed load with network defaults.
    const legacy = parsePersistedSettings(
      JSON.stringify({ host: '0.0.0.0', port: 4000, appRootDir: '/legacy' }),
      defaults,
    );
    expect(legacy).toMatchObject({
      host: '0.0.0.0',
      port: 4000,
      proxyMode: 'system',
      proxyUrl: '',
      nodeMirror: 'auto',
      npmRegistry: 'auto',
    });
    expect(
      parsePersistedSettings(
        JSON.stringify({ proxyMode: 'custom', proxyUrl: 'garbage', nodeMirror: 'bogus' }),
        defaults,
      ),
    ).toMatchObject({ proxyMode: 'system', nodeMirror: 'auto' });
    expect(
      parsePersistedSettings(
        JSON.stringify({
          proxyMode: 'custom',
          proxyUrl: 'socks5://127.0.0.1:1080',
          nodeMirror: 'official',
          npmRegistry: 'official',
        }),
        defaults,
      ),
    ).toMatchObject({
      proxyMode: 'custom',
      proxyUrl: 'socks5://127.0.0.1:1080',
      nodeMirror: 'official',
      npmRegistry: 'official',
    });
  });
});

describe('managed Node 24 installer and supervisor workflows', () => {
  test('installManagedNode24 streams via curl, checks SHA-256, extracts, verifies, and cleans up', async () => {
    const target = resolveNodeDistTarget('linux', 'x86_64');
    expect(target).not.toBeNull();
    if (target === null) {
      return;
    }

    const version = 'v24.12.4';
    const archiveFilename = formatNodeArchiveFilename(version, target);
    const expectedHash = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';
    const expectedBinPath = `/mock/data/runtime/node-${version}-linux-x64/bin/node`;
    const expectedArchivePath = `/mock/data/downloads/${archiveFilename}`;

    const env = createMemoryHostAdapter({
      httpResponses: {
        'https://nodejs.org/dist/index.json': {
          ok: true,
          status: 200,
          text: JSON.stringify([{ version, lts: 'Krypton', files: ['linux-x64'] }]),
        },
        [`https://nodejs.org/dist/${version}/SHASUMS256.txt`]: {
          ok: true,
          status: 200,
          text: `${expectedHash}  ${archiveFilename}\n`,
        },
      },
      onRunCommand: async (command, args) => {
        if (command === 'sha256sum' && args[0] === expectedArchivePath) {
          return {
            code: 0,
            signal: null,
            stdout: `${expectedHash}  ${expectedArchivePath}\n`,
            stderr: '',
          };
        }
        if (command === expectedBinPath && args[0] === '--version') {
          return { code: 0, signal: null, stdout: `${version}\n`, stderr: '' };
        }
        return { code: 1, signal: null, stdout: '', stderr: 'unexpected' };
      },
      onSpawnProcess: (command, _args, controller) => {
        if (command === 'curl') {
          env.files.set(expectedArchivePath, 'tarball-bytes');
          queueMicrotask(() => controller.emitExit({ code: 0, signal: null }));
        } else if (command === 'tar') {
          env.files.set(expectedBinPath, 'elf-node-binary');
          queueMicrotask(() => controller.emitExit({ code: 0, signal: null }));
        }
      },
    });

    const manager = createNodeRuntimeManager(env.adapter);
    const result = await manager.installManagedNode24();

    expect(result).toEqual({
      kind: 'ready',
      source: 'managed',
      binaryPath: expectedBinPath,
      version: { major: 24, minor: 12, patch: 4, raw: version },
    });
    expect(env.spawned.map((entry) => entry.command)).toEqual(['curl', 'tar']);
    expect(env.unlinked).toContain(expectedArchivePath);
    expect(env.files.has('/mock/data/runtime/current.json')).toBe(true);
  });

  test('installManagedNode24 rejects SHA-256 mismatch and removes downloaded archive', async () => {
    const version = 'v24.12.4';
    const archiveFilename = 'node-v24.12.4-linux-x64.tar.gz';
    const expectedHash = '1111111111111111111111111111111111111111111111111111111111111111';
    const wrongHash = '2222222222222222222222222222222222222222222222222222222222222222';
    const expectedArchivePath = `/mock/data/downloads/${archiveFilename}`;

    const env = createMemoryHostAdapter({
      httpResponses: {
        'https://nodejs.org/dist/index.json': {
          ok: true,
          status: 200,
          text: JSON.stringify([{ version, lts: 'Krypton', files: ['linux-x64'] }]),
        },
        [`https://nodejs.org/dist/${version}/SHASUMS256.txt`]: {
          ok: true,
          status: 200,
          text: `${expectedHash}  ${archiveFilename}\n`,
        },
      },
      onRunCommand: async (command) => {
        if (command === 'sha256sum') {
          return {
            code: 0,
            signal: null,
            stdout: `${wrongHash}  ${expectedArchivePath}\n`,
            stderr: '',
          };
        }
        return { code: 1, signal: null, stdout: '', stderr: '' };
      },
      onSpawnProcess: (command, _args, controller) => {
        if (command === 'curl') {
          env.files.set(expectedArchivePath, 'corrupted-bytes');
          queueMicrotask(() => controller.emitExit({ code: 0, signal: null }));
        }
      },
    });

    const manager = createNodeRuntimeManager(env.adapter);
    const result = await manager.installManagedNode24();

    expect(result.kind).toBe('error');
    if (result.kind === 'error') {
      // Every mirror is attempted; the official mirror's checksum mismatch is reported.
      expect(result.code).toBe('ALL_MIRRORS_FAILED');
      expect(result.message).toContain('official: [SHA256_MISMATCH]');
    }
    expect(env.unlinked).toContain(expectedArchivePath);
  });

  test('supervisor bounds logs at 300 lines and falls back to scripts/start-web.mjs', async () => {
    let spawnedProc: FakeProcessController | null = null;
    const env = createMemoryHostAdapter({
      initialFiles: {
        '/mock/app/scripts/start-web.mjs': '// fallback entry',
        '/mock/app/node_modules/@deepseek-ai/dsh/package.json': '{}',
      },
      onRunCommand: async (command, args) => {
        if (command === 'node' && args[0] === '--version') {
          return { code: 0, signal: null, stdout: 'v24.12.0\n', stderr: '' };
        }
        if (command === 'which') {
          return { code: 0, signal: null, stdout: '/usr/bin/node\n', stderr: '' };
        }
        return { code: 1, signal: null, stdout: '', stderr: '' };
      },
      onSpawnProcess: (_command, _args, controller) => {
        spawnedProc = controller;
      },
    });

    const runtimeManager = createNodeRuntimeManager(env.adapter);
    const supervisor = createServiceSupervisor(
      env.adapter,
      runtimeManager,
      createNetworkProber(env.adapter),
    );
    const settings = {
      ...createDefaultSettings('/mock/app', 'en-US'),
      autoOpenBrowser: false,
    };

    await supervisor.start(settings);
    expect(supervisor.state().kind).toBe('starting');
    expect(env.spawned[0]?.args[0]).toBe('/mock/app/scripts/start-web.mjs');

    for (let i = 1; i <= MAX_LOG_LINES + 25; i += 1) {
      supervisor.appendLog('stdout', `line-${i}`);
    }
    expect(supervisor.logs()).toHaveLength(MAX_LOG_LINES);
    expect(supervisor.logs()[0]?.text).toBe('line-26');
    expect(supervisor.logs()[MAX_LOG_LINES - 1]?.text).toBe(`line-${MAX_LOG_LINES + 25}`);

    expect(spawnedProc).not.toBeNull();
    supervisor.stop();
    expect(supervisor.state()).toEqual({ kind: 'idle' });
  });
});

const FAST_DOMESTIC_PROBES: Readonly<Record<string, HttpProbeResult>> = {
  [NODE_MIRRORS.npmmirror.probeUrl]: { ok: true, status: 200, latencyMs: 46 },
  [NODE_MIRRORS.tuna.probeUrl]: { ok: true, status: 200, latencyMs: 72 },
  [NODE_MIRRORS.official.probeUrl]: { ok: true, status: 200, latencyMs: 240 },
  [NPM_REGISTRIES.npmmirror.probeUrl]: { ok: true, status: 200, latencyMs: 52 },
  [NPM_REGISTRIES.official.probeUrl]: { ok: true, status: 200, latencyMs: 310 },
};

function readyProbe(
  overrides: Partial<Extract<NetworkProbeState, { kind: 'ready' }>> = {},
): NetworkProbeState {
  return {
    kind: 'ready',
    nodeMirrors: {
      npmmirror: { ok: true, latencyMs: 46 },
      tuna: { ok: true, latencyMs: 72 },
      official: { ok: true, latencyMs: 240 },
    },
    npmRegistries: {
      npmmirror: { ok: true, latencyMs: 52 },
      official: { ok: true, latencyMs: 310 },
    },
    fastestNodeMirror: 'npmmirror',
    fastestNpmRegistry: 'npmmirror',
    detectedSystemProxy: null,
    ...overrides,
  };
}

describe('network probe, proxy routing, and registry selection', () => {
  test('runNetworkProbe probes all endpoints concurrently and ranks reachable ones by RTT', async () => {
    const env = createMemoryHostAdapter({
      hostEnv: { https_proxy: 'http://10.0.0.2:3128' },
      probeResults: {
        ...FAST_DOMESTIC_PROBES,
        [NODE_MIRRORS.npmmirror.probeUrl]: { ok: false, status: 0, latencyMs: 4000 },
        [NPM_REGISTRIES.npmmirror.probeUrl]: { ok: false, status: 503, latencyMs: 20 },
      },
    });

    const pending: Array<() => void> = [];
    const gatedAdapter: LauncherHostAdapter = {
      ...env.adapter,
      probeUrlHead: (url, timeoutMs) =>
        new Promise((resolve) => {
          pending.push(() => {
            void env.adapter.probeUrlHead(url, timeoutMs).then(resolve);
          });
        }),
    };
    const probePromise = runNetworkProbe(gatedAdapter, 1500);
    await Promise.resolve();
    // All five HEAD requests are in flight before any of them settles.
    expect(pending).toHaveLength(5);
    for (const release of pending) {
      release();
    }
    const ready = await probePromise;

    expect(ready).toEqual({
      kind: 'ready',
      nodeMirrors: {
        npmmirror: { ok: false, latencyMs: null },
        tuna: { ok: true, latencyMs: 72 },
        official: { ok: true, latencyMs: 240 },
      },
      npmRegistries: {
        npmmirror: { ok: false, latencyMs: null },
        official: { ok: true, latencyMs: 310 },
      },
      fastestNodeMirror: 'tuna',
      fastestNpmRegistry: 'official',
      detectedSystemProxy: 'http://10.0.0.2:3128',
    });
    expect([...env.probedUrls].sort()).toEqual(
      [
        NODE_MIRRORS.npmmirror.probeUrl,
        NODE_MIRRORS.tuna.probeUrl,
        NODE_MIRRORS.official.probeUrl,
        NPM_REGISTRIES.npmmirror.probeUrl,
        NPM_REGISTRIES.official.probeUrl,
      ].sort(),
    );
  });

  test('resolveOrderedNodeMirrors and resolveEffectiveNpmRegistryUrl honor preference, RTT, and failover', () => {
    const degraded = readyProbe({
      nodeMirrors: {
        npmmirror: { ok: false, latencyMs: null },
        tuna: { ok: true, latencyMs: 300 },
        official: { ok: true, latencyMs: 120 },
      },
      fastestNodeMirror: 'official',
      fastestNpmRegistry: null,
    });

    expect(resolveOrderedNodeMirrors('auto', readyProbe())).toEqual([
      'npmmirror',
      'tuna',
      'official',
    ]);
    expect(resolveOrderedNodeMirrors('auto', degraded)).toEqual(['official', 'tuna', 'npmmirror']);
    expect(resolveOrderedNodeMirrors('auto', { kind: 'idle' })).toEqual([
      'npmmirror',
      'tuna',
      'official',
    ]);
    expect(resolveOrderedNodeMirrors('tuna', degraded)).toEqual(['tuna', 'npmmirror', 'official']);
    expect(resolveOrderedNodeMirrors('official', readyProbe())).toEqual([
      'official',
      'npmmirror',
      'tuna',
    ]);

    expect(resolveEffectiveNpmRegistryUrl('auto', readyProbe())).toBe(
      'https://registry.npmmirror.com',
    );
    expect(resolveEffectiveNpmRegistryUrl('auto', degraded)).toBe('https://registry.npmjs.org');
    expect(resolveEffectiveNpmRegistryUrl('auto', { kind: 'probing' })).toBe(
      'https://registry.npmjs.org',
    );
    expect(resolveEffectiveNpmRegistryUrl('npmmirror', { kind: 'idle' })).toBe(
      'https://registry.npmmirror.com',
    );
    expect(resolveEffectiveNpmRegistryUrl('official', readyProbe())).toBe(
      'https://registry.npmjs.org',
    );
  });

  test('parseProxyUrl accepts http/https/socks5/socks5h proxies with a host only', () => {
    expect(parseProxyUrl('http://127.0.0.1:7890')?.hostname).toBe('127.0.0.1');
    expect(parseProxyUrl('  https://user:pass@proxy.corp:8443  ')?.hostname).toBe('proxy.corp');
    expect(parseProxyUrl('socks5://127.0.0.1:1080')?.port).toBe('1080');
    expect(parseProxyUrl('socks5h://gateway.lan:1080')?.hostname).toBe('gateway.lan');
    expect(parseProxyUrl('')).toBeNull();
    expect(parseProxyUrl('127.0.0.1:7890')).toBeNull();
    expect(parseProxyUrl('ftp://127.0.0.1:21')).toBeNull();
    expect(parseProxyUrl('http://127.0.0.1 :7890')).toBeNull();
    expect(parseProxyUrl('http://')).toBeNull();
  });

  test('buildChildNetworkEnv routes system, custom, and direct proxy modes', () => {
    const noProxyHost = createMemoryHostAdapter().adapter;
    expect(
      buildChildNetworkEnv(
        { proxyMode: 'system', proxyUrl: '', npmRegistry: 'auto' },
        readyProbe(),
        noProxyHost,
      ),
    ).toEqual({ env: { NPM_CONFIG_REGISTRY: 'https://registry.npmmirror.com' }, unsetEnv: [] });

    const systemProxyHost = createMemoryHostAdapter({
      hostEnv: { HTTPS_PROXY: 'http://10.0.0.2:3128', NO_PROXY: 'corp.internal, localhost' },
    }).adapter;
    expect(
      buildChildNetworkEnv(
        { proxyMode: 'system', proxyUrl: '', npmRegistry: 'official' },
        readyProbe(),
        systemProxyHost,
      ),
    ).toEqual({
      env: {
        NPM_CONFIG_REGISTRY: 'https://registry.npmjs.org',
        NODE_USE_ENV_PROXY: '1',
        NO_PROXY: 'corp.internal,localhost,127.0.0.1,::1',
      },
      unsetEnv: [],
    });

    const lowercaseAllProxyHost = createMemoryHostAdapter({
      hostEnv: { all_proxy: 'socks5://127.0.0.1:1080' },
    }).adapter;
    expect(
      buildChildNetworkEnv(
        { proxyMode: 'system', proxyUrl: '', npmRegistry: 'auto' },
        { kind: 'idle' },
        lowercaseAllProxyHost,
      ).env,
    ).toEqual({
      NPM_CONFIG_REGISTRY: 'https://registry.npmjs.org',
      NODE_USE_ENV_PROXY: '1',
      NO_PROXY: '127.0.0.1,localhost,::1',
    });

    expect(
      buildChildNetworkEnv(
        { proxyMode: 'custom', proxyUrl: ' http://127.0.0.1:7890 ', npmRegistry: 'auto' },
        readyProbe(),
        systemProxyHost,
      ),
    ).toEqual({
      env: {
        NPM_CONFIG_REGISTRY: 'https://registry.npmmirror.com',
        HTTP_PROXY: 'http://127.0.0.1:7890',
        HTTPS_PROXY: 'http://127.0.0.1:7890',
        NODE_USE_ENV_PROXY: '1',
        // Existing entries come first; duplicates (`localhost`) are merged away.
        NO_PROXY:
          'corp.internal,localhost,127.0.0.1,::1,*.local,*.cn,api.deepseek.com,npmmirror.com,.npmmirror.com,mirrors.tuna.tsinghua.edu.cn',
      },
      unsetEnv: ['http_proxy', 'https_proxy', 'all_proxy', 'ALL_PROXY', 'no_proxy'],
    });
    expect(DEFAULT_NO_PROXY.split(',')).toEqual([
      '127.0.0.1',
      'localhost',
      '::1',
      '*.local',
      '*.cn',
      'api.deepseek.com',
      'npmmirror.com',
      '.npmmirror.com',
      'mirrors.tuna.tsinghua.edu.cn',
    ]);

    expect(
      buildChildNetworkEnv(
        { proxyMode: 'direct', proxyUrl: 'http://127.0.0.1:7890', npmRegistry: 'npmmirror' },
        { kind: 'idle' },
        systemProxyHost,
      ),
    ).toEqual({
      env: { NPM_CONFIG_REGISTRY: 'https://registry.npmmirror.com' },
      unsetEnv: [
        'HTTP_PROXY',
        'HTTPS_PROXY',
        'ALL_PROXY',
        'http_proxy',
        'https_proxy',
        'all_proxy',
        'NODE_USE_ENV_PROXY',
      ],
    });
  });

  test('buildCurlProxyArgs bypasses proxies for direct and keeps domestic mirrors direct for custom', () => {
    expect(buildCurlProxyArgs('system', '')).toEqual([]);
    expect(buildCurlProxyArgs('direct', 'http://127.0.0.1:7890')).toEqual(['--noproxy', '*']);
    expect(buildCurlProxyArgs('custom', 'http://127.0.0.1:7890')).toEqual([
      '--proxy',
      'http://127.0.0.1:7890',
      '--noproxy',
      CURL_CUSTOM_PROXY_NO_PROXY,
    ]);
    expect(CURL_CUSTOM_PROXY_NO_PROXY).toBe(
      '127.0.0.1,localhost,*.cn,npmmirror.com,*.npmmirror.com,mirrors.tuna.tsinghua.edu.cn',
    );
  });

  test('createNetworkProber dedupes in-flight probes and caches the ready state', async () => {
    const env = createMemoryHostAdapter({ probeResults: FAST_DOMESTIC_PROBES });
    const prober = createNetworkProber(env.adapter);
    expect(prober.state()).toEqual({ kind: 'idle' });

    const first = prober.probe();
    const second = prober.ensureReady();
    expect(prober.state()).toEqual({ kind: 'probing' });
    expect(second).toBe(first);
    const ready = await first;
    expect(ready.fastestNodeMirror).toBe('npmmirror');
    expect(prober.state()).toEqual(ready);
    expect(env.probedUrls).toHaveLength(5);

    expect(await prober.ensureReady()).toBe(ready);
    expect(env.probedUrls).toHaveLength(5);
    await prober.probe();
    expect(env.probedUrls).toHaveLength(10);
  });
});

describe('managed Node 24 mirror ranking and failover', () => {
  const version = 'v24.12.4';
  const archiveFilename = 'node-v24.12.4-linux-x64.tar.gz';
  const expectedHash = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';
  const expectedBinPath = `/mock/data/runtime/node-${version}-linux-x64/bin/node`;
  const expectedArchivePath = `/mock/data/downloads/${archiveFilename}`;

  function mirrorResponses(baseUrls: readonly string[]): Record<string, HttpTextResponse> {
    const responses: Record<string, HttpTextResponse> = {};
    for (const baseUrl of baseUrls) {
      responses[`${baseUrl}/index.json`] = {
        ok: true,
        status: 200,
        text: JSON.stringify([{ version, lts: 'Krypton', files: ['linux-x64'] }]),
      };
      responses[`${baseUrl}/${version}/SHASUMS256.txt`] = {
        ok: true,
        status: 200,
        text: `${expectedHash}  ${archiveFilename}\n`,
      };
    }
    return responses;
  }

  function createInstallerHost(
    options: Readonly<{
      probeResults?: Readonly<Record<string, HttpProbeResult>>;
      failingArchiveHosts: readonly string[];
    }>,
  ) {
    const env = createMemoryHostAdapter({
      ...(options.probeResults !== undefined ? { probeResults: options.probeResults } : {}),
      httpResponses: mirrorResponses([
        NODE_MIRRORS.npmmirror.baseUrl,
        NODE_MIRRORS.tuna.baseUrl,
        NODE_MIRRORS.official.baseUrl,
      ]),
      onRunCommand: async (command, args) => {
        if (command === 'sha256sum' && args[0] === expectedArchivePath) {
          return { code: 0, signal: null, stdout: `${expectedHash}  ${args[0]}\n`, stderr: '' };
        }
        if (command === expectedBinPath && args[0] === '--version') {
          return { code: 0, signal: null, stdout: `${version}\n`, stderr: '' };
        }
        return { code: 1, signal: null, stdout: '', stderr: 'unexpected' };
      },
      onSpawnProcess: (command, args, controller) => {
        if (command === 'curl') {
          const archiveUrl = args[args.length - 1] ?? '';
          if (options.failingArchiveHosts.some((host) => archiveUrl.includes(host))) {
            queueMicrotask(() => controller.emitExit({ code: 22, signal: null }));
            return;
          }
          env.files.set(expectedArchivePath, 'tarball-bytes');
          queueMicrotask(() => controller.emitExit({ code: 0, signal: null }));
        } else if (command === 'tar') {
          env.files.set(expectedBinPath, 'elf-node-binary');
          queueMicrotask(() => controller.emitExit({ code: 0, signal: null }));
        }
      },
    });
    return env;
  }

  test('auto mode probes, downloads from fastest mirror, and fails over when its download fails', async () => {
    const env = createInstallerHost({
      probeResults: {
        ...FAST_DOMESTIC_PROBES,
        [NODE_MIRRORS.tuna.probeUrl]: { ok: false, status: 0, latencyMs: 4000 },
      },
      failingArchiveHosts: ['npmmirror.com'],
    });
    const logs: string[] = [];
    const manager = createNodeRuntimeManager(env.adapter);
    const result = await manager.installManagedNode24({
      nodeMirror: 'auto',
      proxyMode: 'custom',
      proxyUrl: 'http://127.0.0.1:7890',
      onLog: (line) => logs.push(line),
    });

    expect(result).toMatchObject({ kind: 'ready', source: 'managed', binaryPath: expectedBinPath });
    expect(env.probedUrls).toHaveLength(5);
    expect(logs).toContain(
      'Node.js mirror order (auto, proxy custom): npmmirror -> official -> tuna',
    );
    expect(logs.some((line) => line.startsWith('Mirror npmmirror failed [DOWNLOAD_FAILED]'))).toBe(
      true,
    );

    const curlCalls = env.spawned.filter((entry) => entry.command === 'curl');
    expect(curlCalls.map((entry) => entry.args[entry.args.length - 1])).toEqual([
      `${NODE_MIRRORS.npmmirror.baseUrl}/${version}/${archiveFilename}`,
      `${NODE_MIRRORS.official.baseUrl}/${version}/${archiveFilename}`,
    ]);
    expect(curlCalls[0]?.args).toEqual([
      '-fSL',
      '--retry',
      '3',
      '--connect-timeout',
      '20',
      '--proxy',
      'http://127.0.0.1:7890',
      '--noproxy',
      CURL_CUSTOM_PROXY_NO_PROXY,
      '-o',
      expectedArchivePath,
      `${NODE_MIRRORS.npmmirror.baseUrl}/${version}/${archiveFilename}`,
    ]);
    expect(env.spawned.map((entry) => entry.command)).toEqual(['curl', 'curl', 'tar']);
    expect(env.unlinked).toContain(expectedArchivePath);
  });

  test('explicit mirror skips probing, goes first, and direct mode disables curl proxies', async () => {
    const env = createInstallerHost({ failingArchiveHosts: [] });
    const manager = createNodeRuntimeManager(env.adapter);
    const result = await manager.installManagedNode24({
      nodeMirror: 'tuna',
      proxyMode: 'direct',
    });

    expect(result.kind).toBe('ready');
    expect(env.probedUrls).toEqual([]);
    const curlCall = env.spawned.find((entry) => entry.command === 'curl');
    expect(curlCall?.args).toContain('--noproxy');
    expect(curlCall?.args).toContain('*');
    expect(curlCall?.args[curlCall.args.length - 1]).toBe(
      `${NODE_MIRRORS.tuna.baseUrl}/${version}/${archiveFilename}`,
    );
  });

  test('reports ALL_MIRRORS_FAILED with every mirror failure when no mirror can serve Node 24', async () => {
    const env = createInstallerHost({
      failingArchiveHosts: ['npmmirror.com', 'tsinghua.edu.cn', 'nodejs.org'],
    });
    const manager = createNodeRuntimeManager(env.adapter);
    const result = await manager.installManagedNode24({
      nodeMirror: 'official',
      probeState: readyProbe(),
    });

    expect(result.kind).toBe('error');
    if (result.kind === 'error') {
      expect(result.code).toBe('ALL_MIRRORS_FAILED');
      expect(result.message).toContain('official: [DOWNLOAD_FAILED]');
      expect(result.message).toContain('npmmirror: [DOWNLOAD_FAILED]');
      expect(result.message).toContain('tuna: [DOWNLOAD_FAILED]');
    }
    expect(env.spawned.map((entry) => entry.command)).toEqual(['curl', 'curl', 'curl']);
    expect(env.probedUrls).toEqual([]);
  });
});

describe('service start network environment injection', () => {
  const workspaceRoot = '/mock/app';
  const entryScript = `${workspaceRoot}/packages/bundle/bin/virtualism.mjs`;

  function createStartHost(
    options: Readonly<{
      hostEnv?: Readonly<Record<string, string>>;
      storedSettings?: Readonly<Record<string, unknown>>;
    }>,
  ) {
    return createMemoryHostAdapter({
      probeResults: FAST_DOMESTIC_PROBES,
      ...(options.hostEnv !== undefined ? { hostEnv: options.hostEnv } : {}),
      initialFiles: {
        [entryScript]: '#!/usr/bin/env node',
        [`${workspaceRoot}/node_modules/@deepseek-ai/dsh/package.json`]: '{}',
      },
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: JSON.stringify({
          ...createDefaultSettings(workspaceRoot, 'en-US'),
          autoOpenBrowser: false,
          ...options.storedSettings,
        }),
      },
      onRunCommand: async (command, args) => {
        if (command === 'node' && args[0] === '--version') {
          return { code: 0, signal: null, stdout: 'v24.12.0\n', stderr: '' };
        }
        if (command === 'which') {
          return { code: 0, signal: null, stdout: '/usr/bin/node\n', stderr: '' };
        }
        return { code: 1, signal: null, stdout: '', stderr: '' };
      },
    });
  }

  test('custom proxy injects NODE_USE_ENV_PROXY, NO_PROXY bypass, and probed npm registry', async () => {
    const env = createStartHost({
      hostEnv: { http_proxy: 'http://stale:1' },
      storedSettings: { proxyMode: 'custom', proxyUrl: 'http://127.0.0.1:7890' },
    });
    const store = createLauncherStore(env.adapter);
    await store.initialize();
    await store.startService();

    expect(store.serviceState().kind).toBe('starting');
    expect(store.networkProbeState().kind).toBe('ready');
    expect(env.spawned[0]?.command).toBe('/usr/bin/node');
    expect(env.spawned[0]?.env).toEqual({
      NPM_CONFIG_REGISTRY: 'https://registry.npmmirror.com',
      HTTP_PROXY: 'http://127.0.0.1:7890',
      HTTPS_PROXY: 'http://127.0.0.1:7890',
      NODE_USE_ENV_PROXY: '1',
      NO_PROXY: DEFAULT_NO_PROXY,
    });
    expect(env.spawned[0]?.unsetEnv).toEqual([
      'http_proxy',
      'https_proxy',
      'all_proxy',
      'ALL_PROXY',
      'no_proxy',
    ]);
    expect(
      store
        .logs()
        .some(
          (entry) =>
            entry.text ===
            'Network: proxy mode custom, NODE_USE_ENV_PROXY=1, NPM_CONFIG_REGISTRY=https://registry.npmmirror.com',
        ),
    ).toBe(true);
    store.stopService();
    store.dispose();
  });

  test('direct mode unsets inherited proxies and explicit registry needs no probe', async () => {
    const env = createStartHost({
      hostEnv: { HTTPS_PROXY: 'http://10.0.0.2:3128' },
      storedSettings: { proxyMode: 'direct', npmRegistry: 'official' },
    });
    const store = createLauncherStore(env.adapter);
    await store.initialize();
    await store.startService();

    expect(env.spawned[0]?.env).toEqual({ NPM_CONFIG_REGISTRY: 'https://registry.npmjs.org' });
    expect(env.spawned[0]?.unsetEnv).toEqual([
      'HTTP_PROXY',
      'HTTPS_PROXY',
      'ALL_PROXY',
      'http_proxy',
      'https_proxy',
      'all_proxy',
      'NODE_USE_ENV_PROXY',
    ]);
    store.stopService();
    store.dispose();
  });

  test('system mode with a detected proxy enables Node env proxy while keeping loopback direct', async () => {
    const env = createStartHost({ hostEnv: { HTTP_PROXY: 'http://10.0.0.2:3128' } });
    const store = createLauncherStore(env.adapter);
    await store.initialize();
    await store.startService();

    expect(env.spawned[0]?.env).toEqual({
      NPM_CONFIG_REGISTRY: 'https://registry.npmmirror.com',
      NODE_USE_ENV_PROXY: '1',
      NO_PROXY: '127.0.0.1,localhost,::1',
    });
    expect(env.spawned[0]?.unsetEnv).toEqual([]);
    const probe = store.networkProbeState();
    expect(probe.kind === 'ready' && probe.detectedSystemProxy).toBe('http://10.0.0.2:3128');
    store.stopService();
    store.dispose();
  });
});

describe('packaged app-root discovery and self-healing', () => {
  test('findVirtualismRootFromSeeds walks upward from dist/linux/Virtualism/nsh to workspace root', async () => {
    const bundleEnv = createMemoryHostAdapter({
      appRootDir: '',
      initialFiles: {
        '/workspace/virtualism/packages/bundle/bin/virtualism.mjs': '#!/usr/bin/env node',
      },
    });
    expect(
      await findVirtualismRootFromSeeds(bundleEnv.adapter, [
        '/workspace/virtualism/dist/linux/Virtualism/nsh',
      ]),
    ).toBe('/workspace/virtualism');

    const startWebEnv = createMemoryHostAdapter({
      appRootDir: '',
      initialFiles: {
        '/opt/virtualism-src/scripts/start-web.mjs': '// start-web',
      },
    });
    expect(
      await findVirtualismRootFromSeeds(startWebEnv.adapter, [
        '/opt/virtualism-src/dist/linux/Virtualism/',
      ]),
    ).toBe('/opt/virtualism-src');

    const tooDeepEnv = createMemoryHostAdapter({
      appRootDir: '',
      initialFiles: {
        '/root/packages/bundle/bin/virtualism.mjs': '#!/usr/bin/env node',
      },
    });
    expect(
      await findVirtualismRootFromSeeds(tooDeepEnv.adapter, ['/root/a/b/c/d/e/f/g/h/i/j/k/l/m']),
    ).toBe('');
  });

  test('findVirtualismRootFromSeeds checks co-bundled app and resources/app before ancestor root', async () => {
    const coBundledEnv = createMemoryHostAdapter({
      appRootDir: '',
      initialFiles: {
        '/workspace/virtualism/packages/bundle/bin/virtualism.mjs': '#!/usr/bin/env node',
        '/workspace/virtualism/dist/linux/Virtualism/app/packages/bundle/bin/virtualism.mjs':
          '#!/usr/bin/env node',
      },
    });
    expect(
      await findVirtualismRootFromSeeds(coBundledEnv.adapter, [
        '   ',
        '/workspace/virtualism/dist/linux/Virtualism/',
        '/workspace/virtualism/dist/linux/Virtualism',
      ]),
    ).toBe('/workspace/virtualism/dist/linux/Virtualism/app');

    const resourcesAppEnv = createMemoryHostAdapter({
      appRootDir: '',
      initialFiles: {
        '/workspace/virtualism/packages/bundle/bin/virtualism.mjs': '#!/usr/bin/env node',
        '/workspace/virtualism/dist/linux/Virtualism/resources/app/scripts/start-web.mjs':
          '// bundled start-web',
      },
    });
    expect(
      await findVirtualismRootFromSeeds(resourcesAppEnv.adapter, [
        '/workspace/virtualism/dist/linux/Virtualism',
      ]),
    ).toBe('/workspace/virtualism/dist/linux/Virtualism/resources/app');
  });

  test('findVirtualismRootFromSeeds walks Windows drive backslash paths cleanly and stops at drive root', async () => {
    const winFiles = new Set<string>([
      'C:\\Users\\Alice Smith\\Desktop\\Virtualism\\app\\packages\\bundle\\bin\\virtualism.mjs',
    ]);
    const checkedPaths: string[] = [];
    const winDiscoveryHost = {
      pathJoin: (...segments: readonly string[]): string =>
        segments
          .filter((segment) => segment.length > 0)
          .map((segment, index) =>
            index === 0 ? segment.replace(/[\\/]+$/, '') : segment.replace(/^[\\/]+|[\\/]+$/g, ''),
          )
          .join('\\'),
      // Intentionally POSIX-only pathDirname to verify Windows backslash walking on Linux hosts.
      pathDirname: (filePath: string): string => {
        const idx = filePath.lastIndexOf('/');
        return idx <= 0 ? '/' : filePath.slice(0, idx);
      },
      fileExists: async (filePath: string): Promise<boolean> => {
        checkedPaths.push(filePath);
        return winFiles.has(filePath);
      },
    };

    expect(
      await findVirtualismRootFromSeeds(winDiscoveryHost, [
        'C:\\Users\\Alice Smith\\Desktop\\Virtualism\\nsh\\',
      ]),
    ).toBe('C:\\Users\\Alice Smith\\Desktop\\Virtualism\\app');

    // Missing app root terminates cleanly at C:\ without looping or falling back to POSIX '/'.
    checkedPaths.length = 0;
    expect(await findVirtualismRootFromSeeds(winDiscoveryHost, ['D:\\Empty\\Subdir'])).toBe('');
    expect(checkedPaths.some((p) => p.startsWith('D:\\app\\'))).toBe(true);
    expect(checkedPaths.some((p) => p.startsWith('/'))).toBe(false);
  });

  test('createLauncherStore heals stale invalid appRootDir persisted in Storage and launches cleanly', async () => {
    const staleBrokenDir = '/home/atlas/Github/4t145/virtualism/dist/linux/Virtualism';
    const realWorkspaceRoot = '/home/atlas/Github/4t145/virtualism';
    const expectedScript = `${realWorkspaceRoot}/packages/bundle/bin/virtualism.mjs`;

    const staleSettings = createDefaultSettings(staleBrokenDir, 'zh-CN');
    const env = createMemoryHostAdapter({
      appRootDir: '',
      discoveredAppRootDir: realWorkspaceRoot,
      initialFiles: {
        [expectedScript]: '#!/usr/bin/env node',
        [`${realWorkspaceRoot}/packages/bundle/node_modules/@deepseek-ai/dsh/package.json`]: '{}',
      },
      initialStorage: {
        [SETTINGS_STORAGE_KEY]: JSON.stringify(staleSettings),
      },
      onRunCommand: async (command, args) => {
        if (command === 'node' && args[0] === '--version') {
          return { code: 0, signal: null, stdout: 'v24.12.0\n', stderr: '' };
        }
        if (command === 'which' && args[0] === 'node') {
          return { code: 0, signal: null, stdout: '/usr/bin/node\n', stderr: '' };
        }
        return { code: 1, signal: null, stdout: '', stderr: '' };
      },
    });

    const store = createLauncherStore(env.adapter);
    await store.initialize();

    expect(store.settings().appRootDir).toBe(realWorkspaceRoot);
    expect(store.draft().appRootDir).toBe(realWorkspaceRoot);
    expect(JSON.parse(env.storage.get(SETTINGS_STORAGE_KEY) ?? '{}')).toMatchObject({
      appRootDir: realWorkspaceRoot,
    });

    await store.startService();
    expect(store.serviceState().kind).toBe('starting');
    expect(env.spawned[0]?.args[0]).toBe(expectedScript);

    store.stopService();

    // Even if appRootDir is manually corrupted before startService(), startService() self-heals once.
    store.updateDraft({ appRootDir: staleBrokenDir });
    expect(await store.saveDraft()).toBe(true);
    expect(store.settings().appRootDir).toBe(staleBrokenDir);

    await store.startService();
    expect(store.serviceState().kind).toBe('starting');
    expect(store.settings().appRootDir).toBe(realWorkspaceRoot);
    expect(env.spawned[1]?.args[0]).toBe(expectedScript);

    store.stopService();
    await store.resetSettings();
    expect(store.settings().appRootDir).toBe(realWorkspaceRoot);
    expect(store.draft().appRootDir).toBe(realWorkspaceRoot);

    store.dispose();
  });
});

describe('Launcher minimal Home, Settings, and dedicated Logs UI flows', () => {
  test('renders distraction-free Home when idle and navigates to pure write-time Settings without logs', async () => {
    const app = await open('./App.tsx', {
      width: 520,
      height: 420,
      platform: 'linux',
      locale: 'zh-CN',
      host: {
        params: {
          testHarness: 'stub',
          nodeSource: 'system',
          nodeVersion: 'v24.12.0',
          appRootDir: '/virtualism-test-app',
        },
      },
    });

    await app.waitFor('text:启动服务');
    const homeTexts = app.texts();
    expect(homeTexts).toContain('Virtualism');
    expect(homeTexts).toContain('服务未启动');
    expect(homeTexts).toContain('启动服务');
    expect(homeTexts).toContain('设置');

    // Fresh idle Home strictly hides endpoint preview, workspace actions, Node runtime details, and any log entry.
    expect(homeTexts.some((text) => text.includes('http://127.0.0.1:3180'))).toBe(false);
    expect(homeTexts.some((text) => text.includes('日志'))).toBe(false);
    expect(homeTexts).not.toContain('打开工作台');
    expect(homeTexts).not.toContain('复制');
    expect(homeTexts.some((text) => text.includes('Node.js 24'))).toBe(false);
    expect(homeTexts).not.toContain('控制台');
    expect(homeTexts).not.toContain('启动配置');
    expect(app.shows('id:running-endpoint-card')).toBe(false);
    expect(app.shows('id:btn-open-workspace')).toBe(false);
    expect(app.shows('id:btn-copy-url')).toBe(false);
    expect(app.shows('id:btn-open-logs')).toBe(false);

    // Navigate to Secondary Settings page (pure config + runtime; ZERO logs embedded).
    await app.press('id:btn-open-settings');
    await app.waitFor('text:监听与偏好');
    const zhSettingsTexts = app.texts();
    expect(zhSettingsTexts).toContain('运行环境');
    expect(zhSettingsTexts).toContain('系统运行时');
    expect(zhSettingsTexts).toContain('保存设置');
    expect(zhSettingsTexts.some((text) => text.includes('日志'))).toBe(false);
    expect(app.shows('id:logs-scroll')).toBe(false);
    expect(app.shows('id:logs-panel')).toBe(false);

    // Toggle locale inside Settings and verify persistence + dark mode + zero English Logs text + back navigation.
    await app.press('id:locale-toggle');
    await app.waitFor('text:Server & Preferences');
    const enSettingsTexts = app.texts();
    expect(enSettingsTexts).toContain('Runtime Environment');
    expect(enSettingsTexts).toContain('System');
    expect(enSettingsTexts.some((text) => /\blogs?\b|diagnostics/i.test(text))).toBe(false);

    const storedAfterEnglish = app.storage()[SETTINGS_STORAGE_KEY];
    expect(storedAfterEnglish).toBeDefined();
    expect(JSON.parse(storedAfterEnglish ?? '{}')).toMatchObject({ locale: 'en-US' });

    await app.setColorScheme('dark');
    expect(app.shows('text:Server & Preferences')).toBe(true);

    await app.press('id:btn-back-home');
    await app.waitFor('text:Start Service');
    expect(app.texts()).toContain('Service stopped');
    expect(app.texts()).toContain('Settings');
    expect(app.shows('id:btn-open-logs')).toBe(false);
  });

  test('reveals address while running, opens dedicated Logs view on demand, and hides address after stop', async () => {
    const app = await open('./App.tsx', {
      width: 520,
      height: 420,
      platform: 'linux',
      locale: 'zh-CN',
      host: {
        params: {
          testHarness: 'stub',
          nodeSource: 'system',
          nodeVersion: 'v24.12.0',
          appRootDir: '/virtualism-test-app',
          entryScript: 'bundle',
        },
      },
    });

    await app.waitFor('text:启动服务');
    expect(app.shows('id:running-endpoint-card')).toBe(false);
    expect(app.shows('id:btn-open-workspace')).toBe(false);
    expect(app.shows('id:btn-copy-url')).toBe(false);
    expect(app.shows('id:btn-open-logs')).toBe(false);

    await app.press('id:btn-toggle-service');
    await app.waitFor('text:正在启动服务...');
    expect(app.shows('id:running-endpoint-card')).toBe(false);
    expect(app.shows('id:btn-open-logs')).toBe(true);

    const announcedUrl = 'http://127.0.0.1:3180/?token=live-token-99';
    await app.host.send('test.process.stdout', `WebApp listening at ${announcedUrl}`);
    await app.waitFor('text:服务运行中');
    await app.waitFor('id:running-endpoint-card');
    await app.waitFor(`text:${announcedUrl}`);

    expect(app.shows('id:btn-open-workspace')).toBe(true);
    expect(app.shows('id:btn-copy-url')).toBe(true);
    expect(app.shows('id:btn-open-logs')).toBe(true);
    expect(app.texts()).toContain('查看日志');
    expect(app.openedUrls()).toEqual([announcedUrl]);

    await app.press('id:btn-copy-url');
    await app.waitFor('id:home-notice-banner');
    expect(app.clipboard()).toBe(announcedUrl);

    await app.press('id:btn-open-workspace');
    expect(app.openedUrls()).toEqual([announcedUrl, announcedUrl]);

    // Open dedicated read-only Logs view directly from Home footer link.
    await app.press('id:btn-open-logs');
    await app.waitFor('id:logs-panel');
    await app.waitFor('id:logs-scroll');
    const logsTexts = app.texts();
    expect(logsTexts).toContain('运行日志');
    expect(logsTexts).toContain('复制日志');
    expect(logsTexts).toContain('清空');
    expect(logsTexts).not.toContain('保存设置');
    expect(app.shows('id:btn-save-settings')).toBe(false);
    expect(app.shows('id:logs-count')).toBe(true);
    expect(logsTexts.some((line) => line.includes(announcedUrl))).toBe(true);

    // Copy logs shows inline copied feedback & populates clipboard.
    await app.press('id:btn-copy-logs');
    await app.waitFor('id:logs-notice-banner');
    expect(app.clipboard()).toContain(announcedUrl);
    expect(app.texts()).toContain('已复制');

    // Clear logs transitions to centered empty state and hides count pill.
    await app.press('id:btn-clear-logs');
    await app.waitFor('id:logs-empty');
    expect(app.texts()).toContain('暂无运行日志');
    expect(app.shows('id:logs-count')).toBe(false);

    // Return to Home and stop service; stopping logs remain accessible via subtle footer link until cleared.
    await app.press('id:btn-back-home');
    await app.waitFor('text:停止服务');
    await app.press('id:btn-toggle-service');
    await app.waitFor('text:服务未启动');
    expect(app.shows('id:running-endpoint-card')).toBe(false);
    expect(app.shows('id:btn-open-workspace')).toBe(false);
    expect(app.shows('id:btn-copy-url')).toBe(false);
    expect(app.texts().some((text) => text.includes(announcedUrl))).toBe(false);
    expect(app.shows('id:btn-open-logs')).toBe(true);

    // Clearing logs while idle returns Home to pristine zero-log state.
    await app.press('id:btn-open-logs');
    await app.waitFor('id:logs-panel');
    await app.press('id:btn-clear-logs');
    await app.waitFor('id:logs-empty');
    await app.press('id:btn-back-home');
    await app.waitFor('text:启动服务');
    expect(app.shows('id:btn-open-logs')).toBe(false);
    expect(app.texts().some((text) => text.includes('日志'))).toBe(false);
  });

  test('edits and persists host, port, publicUrl, autoOpen, and nodeMode in unified Settings', async () => {
    const app = await open('./App.tsx', {
      width: 520,
      height: 420,
      platform: 'linux',
      locale: 'en-US',
      host: {
        params: {
          testHarness: 'stub',
          nodeSource: 'system',
          nodeVersion: 'v24.12.0',
          appRootDir: '/virtualism-test-app',
        },
      },
    });

    await app.waitFor('id:btn-open-settings');
    await app.press('id:btn-open-settings');
    await app.waitFor('id:input-port');

    // Invalid port shows validation error and does not persist.
    await app.clear('id:input-port');
    await app.type('id:input-port', '99999');
    await app.press('id:btn-save-settings');
    await app.waitFor('id:config-error-banner');
    expect(app.storage()[SETTINGS_STORAGE_KEY]).toBeUndefined();

    // Valid values save cleanly to Storage.
    await app.clear('id:input-host');
    await app.type('id:input-host', '0.0.0.0');
    await app.clear('id:input-port');
    await app.type('id:input-port', '4242');
    await app.type('id:input-public-url', 'https://vt.example.com/');
    await app.press('id:switch-auto-open');
    await app.press('id:mode-managed');
    await app.press('id:btn-save-settings');

    await app.waitFor('id:config-notice-banner');
    const savedRaw = app.storage()[SETTINGS_STORAGE_KEY];
    expect(savedRaw).toBeDefined();
    expect(JSON.parse(savedRaw ?? '{}')).toMatchObject({
      host: '0.0.0.0',
      port: 4242,
      publicUrl: 'https://vt.example.com/',
      autoOpenBrowser: false,
      nodeMode: 'managed',
    });
  });

  test('jumps from Home error banner straight into dedicated Logs view (not Settings)', async () => {
    const app = await open('./App.tsx', {
      width: 520,
      height: 420,
      platform: 'linux',
      locale: 'zh-CN',
      host: {
        params: {
          testHarness: 'stub',
          nodeSource: 'system',
          nodeVersion: 'v24.12.0',
          appRootDir: '/broken/no-script',
          discoveredAppRoot: '',
          entryScript: 'none',
        },
      },
    });

    await app.waitFor('text:启动服务');
    await app.press('id:btn-toggle-service');
    await app.waitFor('id:service-error-banner');
    expect(app.shows('id:btn-error-logs')).toBe(true);
    // Avoid duplicate "查看日志" links when the error banner already provides direct access.
    expect(app.shows('id:btn-open-logs')).toBe(false);

    await app.press('id:btn-error-logs');
    await app.waitFor('id:logs-panel');
    await app.waitFor('id:logs-scroll');
    expect(app.texts()).toContain('运行日志');
    expect(app.texts()).not.toContain('监听与偏好');
    expect(app.texts()).not.toContain('保存设置');
    expect(app.shows('id:btn-save-settings')).toBe(false);
    expect(app.shows('id:logs-count')).toBe(true);
    expect(app.texts().some((line) => line.includes('/broken/no-script'))).toBe(true);

    await app.press('id:btn-back-home');
    await app.waitFor('id:service-error-banner');
  });

  test('auto-heals stale broken appRootDir in Storage on packaged binary startup and launches cleanly', async () => {
    const staleDistDir = '/home/atlas/Github/4t145/virtualism/dist/linux/Virtualism';
    const realRoot = '/home/atlas/Github/4t145/virtualism';

    const app = await open('./App.tsx', {
      width: 520,
      height: 420,
      platform: 'linux',
      locale: 'zh-CN',
      storage: {
        [SETTINGS_STORAGE_KEY]: JSON.stringify(createDefaultSettings(staleDistDir, 'zh-CN')),
      },
      host: {
        params: {
          testHarness: 'stub',
          nodeSource: 'system',
          nodeVersion: 'v24.12.0',
          appRootDir: '',
          discoveredAppRoot: realRoot,
          entryScript: 'bundle',
        },
      },
    });

    await app.waitFor('text:启动服务');
    const healedRaw = app.storage()[SETTINGS_STORAGE_KEY];
    expect(healedRaw).toBeDefined();
    expect(JSON.parse(healedRaw ?? '{}')).toMatchObject({
      appRootDir: realRoot,
    });

    await app.press('id:btn-toggle-service');
    await app.waitFor('text:正在启动服务...');

    const announcedUrl = 'http://127.0.0.1:3180/?token=pkg-healed-token';
    await app.host.send('test.process.stdout', `WebApp listening at ${announcedUrl}`);
    await app.waitFor('text:服务运行中');
    await app.waitFor(`text:${announcedUrl}`);

    await app.press('id:btn-toggle-service');
    await app.waitFor('text:服务未启动');
    expect(app.shows('id:running-endpoint-card')).toBe(false);
  });

  test('hides main window to system tray on close button press while keeping running service alive', async () => {
    const app = await open('./App.tsx', {
      width: 520,
      height: 420,
      platform: 'linux',
      locale: 'zh-CN',
      host: {
        params: {
          testHarness: 'stub',
          nodeSource: 'system',
          nodeVersion: 'v24.12.0',
          appRootDir: '/virtualism-test-app',
        },
      },
    });

    await app.waitFor('text:启动服务');
    await app.press('id:btn-toggle-service');
    const announcedUrl = 'http://127.0.0.1:3180/?token=tray-alive-token';
    await app.host.send('test.process.stdout', `WebApp listening at ${announcedUrl}`);
    await app.waitFor('text:服务运行中');

    const mainWin = app.window('main');
    expect(mainWin.state()?.visible).toBe(true);

    // Pressing the window's close button hides to tray instead of quitting or killing the server.
    await mainWin.pressClose();
    expect(app.quit()).toBe(false);
    expect(mainWin.state()).not.toBeNull();
    expect(mainWin.state()?.visible).toBe(false);

    // Reopening from tray / dock restores the window with the running service intact.
    await app.reopen();
    expect(mainWin.state()?.visible).toBe(true);
    expect(app.texts()).toContain('服务运行中');
    expect(app.texts()).toContain(announcedUrl);
  });
});

describe('Settings network & mirrors section', () => {
  test('shows probed mirror latencies, validates custom proxy, persists choices, and leaves Home untouched', async () => {
    const app = await open('./App.tsx', {
      width: 520,
      height: 420,
      platform: 'linux',
      locale: 'zh-CN',
      host: {
        params: {
          testHarness: 'stub',
          nodeSource: 'system',
          nodeVersion: 'v24.12.0',
          appRootDir: '/virtualism-test-app',
        },
      },
    });

    await app.waitFor('text:启动服务');
    const homeTextsBefore = app.texts();

    await app.press('id:btn-open-settings');
    await app.waitFor('text:网络与国内加速');
    await app.waitFor('text:npmmirror · 46ms');
    const settingsTexts = app.texts();
    expect(settingsTexts).toContain('清华 TUNA · 72ms');
    expect(settingsTexts).toContain('官方 · 240ms');
    expect(settingsTexts).toContain('npmmirror · 52ms');
    expect(settingsTexts).toContain('官方 · 310ms');
    expect(settingsTexts).toContain('自动优选');
    expect(settingsTexts).toContain('推荐源：npmmirror (46 ms) · 系统代理：未检测');
    expect(app.shows('id:input-proxy-url')).toBe(false);

    await app.press('id:btn-probe-network');
    await app.waitFor('text:推荐源：npmmirror (46 ms) · 系统代理：未检测');

    // Custom proxy requires a valid proxy URL before saving.
    await app.press('id:proxy-custom');
    await app.waitFor('id:input-proxy-url');
    expect(app.texts()).toContain('自动启用 Node 24 环境变量代理，并对本地地址与国内域名直连绕行');
    await app.press('id:btn-save-settings');
    await app.waitFor('id:config-error-banner');
    expect(app.texts()).toContain(
      '代理地址必须为有效的 http://、https://、socks5:// 或 socks5h:// 链接',
    );
    expect(app.storage()[SETTINGS_STORAGE_KEY]).toBeUndefined();

    await app.type('id:input-proxy-url', 'http://127.0.0.1:7890');
    await app.press('id:node-mirror-tuna');
    await app.press('id:npm-registry-official');
    await app.press('id:btn-save-settings');
    await app.waitFor('id:config-notice-banner');
    expect(JSON.parse(app.storage()[SETTINGS_STORAGE_KEY] ?? '{}')).toMatchObject({
      proxyMode: 'custom',
      proxyUrl: 'http://127.0.0.1:7890',
      nodeMirror: 'tuna',
      npmRegistry: 'official',
    });

    await app.press('id:proxy-direct');
    expect(app.shows('id:input-proxy-url')).toBe(false);

    // Home stays byte-for-byte the same distraction-free view.
    await app.press('id:btn-back-home');
    await app.waitFor('text:启动服务');
    expect(app.texts()).toEqual(homeTextsBefore);
    expect(app.texts().some((text) => /网络|代理|镜像|npmmirror|ms\b/.test(text))).toBe(false);
  });

  test('ranks around unreachable mirrors and injects the probed registry into the launched host', async () => {
    const app = await open('./App.tsx', {
      width: 520,
      height: 420,
      platform: 'linux',
      locale: 'en-US',
      host: {
        params: {
          testHarness: 'stub',
          nodeSource: 'system',
          nodeVersion: 'v24.12.0',
          appRootDir: '/virtualism-test-app',
          probeLatenciesJson: JSON.stringify({ npmmirror: null, 'npm-npmmirror': null }),
        },
      },
    });

    await app.waitFor('id:btn-open-settings');
    await app.press('id:btn-open-settings');
    await app.waitFor('text:Network & Mirrors');
    await app.waitFor('text:Fastest: TUNA (72 ms) · System proxy: none');
    expect(app.texts()).toContain('npmmirror · unreachable');
    expect(app.texts()).toContain('TUNA · 72ms');
    expect(app.texts()).toContain('Official · 310ms');

    await app.press('id:btn-back-home');
    await app.press('id:btn-toggle-service');
    await app.waitFor('id:btn-open-logs');
    await app.press('id:btn-open-logs');
    await app.waitFor('id:logs-panel');
    expect(
      app
        .texts()
        .some((line) =>
          line.includes(
            'Network: proxy mode system, NODE_USE_ENV_PROXY=unset, NPM_CONFIG_REGISTRY=https://registry.npmjs.org',
          ),
        ),
    ).toBe(true);
  });
});

describe('first-run npm dependency bootstrap and read-only fallback', () => {
  test('resolveNpmCommand resolves Windows managed Node, NixOS multi-hop symlinks, and PATH fallbacks', async () => {
    const winNodeDir =
      'C:\\Users\\alice\\AppData\\Local\\com.virtualism.launcher\\runtime\\node-v24.12.0-win-x64';
    const winNodeExe = `${winNodeDir}\\node.exe`;
    const winNpmCli = `${winNodeDir}\\node_modules\\npm\\bin\\npm-cli.js`;
    const winEnv = createMemoryHostAdapter({
      platform: 'windows',
      initialFiles: {
        [winNodeExe]: 'pe-binary',
        [winNpmCli]: '// npm-cli',
      },
    });
    expect(await resolveNpmCommand(winEnv.adapter, winNodeExe)).toEqual({
      command: winNodeExe,
      prefixArgs: [winNpmCli],
    });

    const nixProfileNode = '/home/alice/.nix-profile/bin/node';
    const nixIntermediate = '/etc/profiles/per-user/alice/bin/node';
    const nixStoreNode = '/nix/store/abc123-nodejs-24.22.2/bin/node';
    const nixNpmCli = '/nix/store/abc123-nodejs-24.22.2/lib/node_modules/npm/bin/npm-cli.js';
    const nixEnv = createMemoryHostAdapter({
      platform: 'linux',
      initialFiles: {
        [nixStoreNode]: 'elf-binary',
        [nixNpmCli]: '// npm-cli',
      },
      symlinks: {
        [nixProfileNode]: nixIntermediate,
        [nixIntermediate]: '../../../../../nix/store/abc123-nodejs-24.22.2/bin/node',
      },
    });
    expect(await resolveNpmCommand(nixEnv.adapter, nixProfileNode)).toEqual({
      command: nixProfileNode,
      prefixArgs: [nixNpmCli],
    });

    const missingWinEnv = createMemoryHostAdapter({ platform: 'windows' });
    expect(await resolveNpmCommand(missingWinEnv.adapter, 'C:\\nodejs\\node.exe')).toEqual({
      command: 'npm.cmd',
      prefixArgs: [],
    });
    expect(await resolveNpmCommand(missingWinEnv.adapter, 'node')).toEqual({
      command: 'npm.cmd',
      prefixArgs: [],
    });

    const missingLinuxEnv = createMemoryHostAdapter({ platform: 'linux' });
    expect(await resolveNpmCommand(missingLinuxEnv.adapter, '/usr/bin/node')).toEqual({
      command: 'npm',
      prefixArgs: [],
    });
  });

  test('hasInstalledAppDependencies recognizes hoisted npm, pnpm isolated, and fresh slim skeleton layouts', async () => {
    const hoistedEnv = createMemoryHostAdapter({
      initialFiles: {
        '/app/node_modules/@deepseek-ai/dsh/package.json': '{}',
      },
    });
    expect(await hasInstalledAppDependencies(hoistedEnv.adapter, '/app')).toBe(true);

    const pnpmEnv = createMemoryHostAdapter({
      initialFiles: {
        '/repo/packages/bundle/node_modules/@deepseek-ai/dsh/package.json': '{}',
      },
    });
    expect(await hasInstalledAppDependencies(pnpmEnv.adapter, '/repo')).toBe(true);

    const slimEnv = createMemoryHostAdapter({
      initialFiles: {
        '/slim/package.json': '{}',
        '/slim/packages/bundle/bin/virtualism.mjs': '#!/usr/bin/env node',
      },
    });
    expect(await hasInstalledAppDependencies(slimEnv.adapter, '/slim')).toBe(false);
    expect(await hasInstalledAppDependencies(slimEnv.adapter, '   ')).toBe(false);
  });

  test('supervisor installs dependencies on first run without --legacy-peer-deps, skips on second run, and supports cancellation', async () => {
    const appRoot = '/mock/app';
    const nodeBin = '/usr/local/bin/node';
    const npmCli = '/usr/local/lib/node_modules/npm/bin/npm-cli.js';
    const entryScript = `${appRoot}/packages/bundle/bin/virtualism.mjs`;
    const npmProcs: FakeProcessController[] = [];
    const hostProcs: FakeProcessController[] = [];
    let onNextNpmSpawn: ((proc: FakeProcessController) => void) | null = null;
    const waitForNpmSpawn = (): Promise<FakeProcessController> =>
      new Promise((resolve) => {
        onNextNpmSpawn = resolve;
      });

    const env = createMemoryHostAdapter({
      appRootDir: appRoot,
      probeResults: FAST_DOMESTIC_PROBES,
      initialFiles: {
        [entryScript]: '#!/usr/bin/env node',
        [`${appRoot}/package.json`]: '{}',
        [npmCli]: '// npm cli',
      },
      onRunCommand: async (command, args) => {
        if (command === 'node' && args[0] === '--version') {
          return { code: 0, signal: null, stdout: 'v24.12.0\n', stderr: '' };
        }
        if (command === 'which' && args[0] === 'node') {
          return { code: 0, signal: null, stdout: `${nodeBin}\n`, stderr: '' };
        }
        return { code: 1, signal: null, stdout: '', stderr: '' };
      },
      onSpawnProcess: (_command, args, controller) => {
        if (args.includes('install')) {
          npmProcs.push(controller);
          const notify = onNextNpmSpawn;
          onNextNpmSpawn = null;
          notify?.(controller);
        } else {
          hostProcs.push(controller);
        }
      },
    });

    const runtimeManager = createNodeRuntimeManager(env.adapter);
    const prober = createNetworkProber(env.adapter);
    const supervisor = createServiceSupervisor(env.adapter, runtimeManager, prober);
    const settings = {
      ...createDefaultSettings(appRoot, 'zh-CN'),
      autoOpenBrowser: false,
    };

    // First attempt: cancel while in bootstrapping-deps and ensure npm child is killed cleanly.
    const firstNpmReady = waitForNpmSpawn();
    const cancelledStart = supervisor.start(settings);
    const cancelledNpmProc = await firstNpmReady;
    expect(supervisor.state()).toEqual({
      kind: 'bootstrapping-deps',
      registryUrl: 'https://registry.npmmirror.com',
    });
    supervisor.stop();
    await cancelledStart;
    expect(cancelledNpmProc.killed).toBe(true);
    expect(supervisor.state()).toEqual({ kind: 'idle' });
    expect(env.spawned).toHaveLength(1);

    // Second attempt: complete npm install and verify automatic launch into running.
    const secondNpmReady = waitForNpmSpawn();
    const firstInstallStart = supervisor.start(settings);
    const activeNpmProc = await secondNpmReady;
    const npmSpawn = env.spawned[1];
    expect(npmSpawn).toBeDefined();
    expect(npmSpawn?.command).toBe(nodeBin);
    expect(npmSpawn?.cwd).toBe(appRoot);
    expect(npmSpawn?.args).toEqual([
      npmCli,
      'install',
      '--omit=dev',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--registry',
      'https://registry.npmmirror.com',
    ]);
    expect(npmSpawn?.args).not.toContain('--legacy-peer-deps');

    env.files.set(`${appRoot}/node_modules/@deepseek-ai/dsh/package.json`, '{}');
    activeNpmProc.emitStdout('added 84 packages in 3s');
    activeNpmProc.emitExit({ code: 0, signal: null });
    await firstInstallStart;

    expect(supervisor.state().kind).toBe('starting');
    expect(env.spawned).toHaveLength(3);
    expect(env.spawned[2]?.command).toBe(nodeBin);
    expect(env.spawned[2]?.cwd).toBe(appRoot);
    expect(env.spawned[2]?.args[0]).toBe(entryScript);

    hostProcs[0]?.emitStdout('WebApp listening at http://127.0.0.1:3180/?token=boot-ok');
    expect(supervisor.state()).toMatchObject({
      kind: 'running',
      entryUrl: 'http://127.0.0.1:3180/?token=boot-ok',
    });
    expect(npmProcs).toHaveLength(2);

    // Stop and restart: dependencies exist, so npm install must be skipped completely.
    supervisor.stop();
    expect(supervisor.state()).toEqual({ kind: 'idle' });

    await supervisor.start(settings);
    expect(env.spawned).toHaveLength(4);
    expect(env.spawned[3]?.args[0]).toBe(entryScript);
    expect(env.spawned[3]?.args).not.toContain('install');
    supervisor.dispose();
  });

  test('read-only appRoot mirrors slim skeleton to dataDir/app-runtime, installs there, and reuses mirror on next start', async () => {
    const readOnlyRoot = '/readonly/app';
    const dataDir = '/mock/data';
    const mirroredRoot = `${dataDir}/app-runtime`;
    const nodeBin = '/usr/local/bin/node';
    const npmCli = '/usr/local/lib/node_modules/npm/bin/npm-cli.js';
    let resolveNpmSpawn: ((proc: FakeProcessController) => void) | null = null;
    const npmSpawned = new Promise<FakeProcessController>((resolve) => {
      resolveNpmSpawn = resolve;
    });

    const env = createMemoryHostAdapter({
      appRootDir: readOnlyRoot,
      dataDir,
      appRootReadOnly: true,
      probeResults: FAST_DOMESTIC_PROBES,
      initialFiles: {
        [`${readOnlyRoot}/package.json`]: '{"name":"virtualism-standalone-runtime"}',
        [`${readOnlyRoot}/stubs/empty/package.json`]: '{"name":"@deepseek-ai/libreoffice-kit"}',
        [`${readOnlyRoot}/packages/bundle/bin/virtualism.mjs`]: '#!/usr/bin/env node',
        [`${readOnlyRoot}/packages/bundle/cordis.patch.yml`]: 'plugins: {}',
        [npmCli]: '// npm cli',
      },
      onRunCommand: async (command, args) => {
        if (command === 'node' && args[0] === '--version') {
          return { code: 0, signal: null, stdout: 'v24.12.0\n', stderr: '' };
        }
        if (command === 'which' && args[0] === 'node') {
          return { code: 0, signal: null, stdout: `${nodeBin}\n`, stderr: '' };
        }
        return { code: 1, signal: null, stdout: '', stderr: '' };
      },
      onSpawnProcess: (_command, args, controller) => {
        if (args.includes('install')) {
          resolveNpmSpawn?.(controller);
          resolveNpmSpawn = null;
        }
      },
    });

    const supervisor = createServiceSupervisor(
      env.adapter,
      createNodeRuntimeManager(env.adapter),
      createNetworkProber(env.adapter),
    );
    const settings = {
      ...createDefaultSettings(readOnlyRoot, 'en-US'),
      autoOpenBrowser: false,
    };

    const startPromise = supervisor.start(settings);
    const npmProc = await npmSpawned;
    expect(env.files.has(`${mirroredRoot}/package.json`)).toBe(true);
    expect(env.files.has(`${mirroredRoot}/stubs/empty/package.json`)).toBe(true);
    expect(env.files.has(`${mirroredRoot}/packages/bundle/bin/virtualism.mjs`)).toBe(true);
    expect(env.files.has(`${mirroredRoot}/packages/bundle/cordis.patch.yml`)).toBe(true);
    expect(env.spawned[0]?.cwd).toBe(mirroredRoot);
    expect(env.spawned[0]?.args).toEqual([
      npmCli,
      'install',
      '--omit=dev',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--registry',
      'https://registry.npmmirror.com',
    ]);

    env.files.set(`${mirroredRoot}/node_modules/@deepseek-ai/dsh/package.json`, '{}');
    npmProc.emitExit({ code: 0, signal: null });
    await startPromise;

    expect(supervisor.state().kind).toBe('starting');
    expect(env.spawned).toHaveLength(2);
    expect(env.spawned[1]?.cwd).toBe(mirroredRoot);
    expect(env.spawned[1]?.args[0]).toBe(`${mirroredRoot}/packages/bundle/bin/virtualism.mjs`);
    expect(supervisor.lastScriptPath()).toBe(`${mirroredRoot}/packages/bundle/bin/virtualism.mjs`);

    // Second launch on read-only appRoot reuses the installed mirror directly (no npm install).
    supervisor.stop();
    await supervisor.start(settings);
    expect(env.spawned).toHaveLength(3);
    expect(env.spawned[2]?.cwd).toBe(mirroredRoot);
    expect(env.spawned[2]?.args[0]).toBe(`${mirroredRoot}/packages/bundle/bin/virtualism.mjs`);
    supervisor.dispose();
  });

  test('UI shows bootstrapping-deps status with Cancel action, transitions to running, and skips install on second start', async () => {
    const app = await open('./App.tsx', {
      width: 520,
      height: 420,
      platform: 'linux',
      locale: 'zh-CN',
      host: {
        params: {
          testHarness: 'stub',
          nodeSource: 'system',
          nodeVersion: 'v24.12.0',
          appRootDir: '/virtualism-test-app',
          depsInstalled: 'false',
        },
      },
    });

    await app.waitFor('text:启动服务');
    await app.press('id:btn-toggle-service');
    await app.waitFor('text:正在安装服务依赖（首次启动）...');
    expect(app.texts()).toContain('取消');
    expect(app.shows('id:btn-open-logs')).toBe(true);

    // Cancel mid-bootstrap returns cleanly to idle.
    await app.press('id:btn-toggle-service');
    await app.waitFor('text:服务未启动');
    expect(app.texts()).toContain('启动服务');

    // Start again and let npm install succeed.
    await app.press('id:btn-toggle-service');
    await app.waitFor('text:正在安装服务依赖（首次启动）...');
    await app.host.send('test.process.exit', { code: 0 });
    await app.waitFor('text:正在启动服务...');

    const announcedUrl = 'http://127.0.0.1:3180/?token=slim-ui-ready';
    await app.host.send('test.process.stdout', `WebApp listening at ${announcedUrl}`);
    await app.waitFor('text:服务运行中');
    await app.waitFor(`text:${announcedUrl}`);

    // Stopping and starting again takes the instant already-installed path.
    await app.press('id:btn-toggle-service');
    await app.waitFor('text:服务未启动');
    await app.press('id:btn-toggle-service');
    await app.waitFor('text:正在启动服务...');
  });

  test('UI handles read-only appRoot by mirroring into dataDir/app-runtime and installing dependencies there', async () => {
    const app = await open('./App.tsx', {
      width: 520,
      height: 420,
      platform: 'linux',
      locale: 'en-US',
      host: {
        params: {
          testHarness: 'stub',
          nodeSource: 'system',
          nodeVersion: 'v24.12.0',
          dataDir: '/virtualism-test-data',
          appRootDir: '/virtualism-readonly-app',
          depsInstalled: 'false',
          appRootReadOnly: 'true',
        },
      },
    });

    await app.waitFor('text:Start Service');
    await app.press('id:btn-toggle-service');
    await app.waitFor('text:Installing service dependencies (first run)...');
    expect(app.texts()).toContain('Cancel');

    await app.host.send('test.process.exit', { code: 0 });
    await app.waitFor('text:Starting service...');

    const announcedUrl = 'http://127.0.0.1:3180/?token=ro-mirror-ok';
    await app.host.send('test.process.stdout', `WebApp listening at ${announcedUrl}`);
    await app.waitFor('text:Service running');

    await app.press('id:btn-open-logs');
    await app.waitFor('id:logs-panel');
    expect(
      app
        .texts()
        .some((line) =>
          line.includes('/virtualism-test-data/app-runtime/packages/bundle/bin/virtualism.mjs'),
        ),
    ).toBe(true);
  });
});
