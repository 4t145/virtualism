import { describe, expect, open, test } from 'nsh/test';
import {
  createAppUpdater,
  DEFAULT_GITHUB_UPDATE_MANIFEST_URL,
  evaluateUpdateAvailability,
  LAUNCHER_VERSION,
  parseUpdateManifest,
  resolveEffectiveUpdateManifestUrl,
  type UpdateManifest,
} from './src/model/app-updater';
import {
  type CommandRunOutput,
  collectAppRootDiscoverySeeds,
  createFakeProcessHandle,
  type DirectNodeLaunchSpec,
  type FakeProcessController,
  findVirtualismRootFromSeeds,
  type HttpProbeResult,
  type HttpTextResponse,
  LauncherDomainError,
  type LauncherHostAdapter,
  NODE_BOOTSTRAP_FILENAME,
  NODE_BOOTSTRAP_SCRIPT,
  type ProcessHandle,
  prepareDirectNodeInvocation,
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
  computeSha256Hex,
  createNodeRuntimeManager,
  extractExpectedSha256,
  formatNodeArchiveFilename,
  isSupportedNodeVersion,
  parseNodeSemver,
  resolveNodeDistTarget,
  resolveNpmCommand,
  resolveWindowsLauncherDir,
  selectLatestNode24Release,
  WINDOWS_NODE_PROBE_ARGS,
} from './src/model/node-runtime';
import {
  APP_RUNTIME_SUBDIR,
  BUNDLE_META_FILENAME,
  type BundleMeta,
  buildLaunchArgs,
  compareSemver,
  createServiceSupervisor,
  extractAnnouncedEntryUrl,
  hasInstalledAppDependencies,
  INSTALLED_DEPS_HASH_FILENAME,
  isHotUpdatedRuntimePreferred,
  MAX_LOG_LINES,
  parseBundleMeta,
  parseSemver,
  readEffectiveLocalBundleMeta,
  resolveRuntimeRootDecision,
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

interface RunCommandRecord {
  readonly command: string;
  readonly args: readonly string[];
}

interface MemoryHostOptions {
  readonly platform?: string;
  readonly arch?: string;
  readonly dataDir?: string | null;
  readonly appRootDir?: string;
  readonly discoveredAppRootDir?: string;
  readonly appRootReadOnly?: boolean;
  readonly readOnlyPaths?: readonly string[];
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
  readonly ranCommands: RunCommandRecord[];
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
  const ranCommands: RunCommandRecord[] = [];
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
    const blockedRoots: string[] = [...(options.readOnlyPaths ?? [])];
    if (appRootReadOnly && appRootDir.length > 0) {
      blockedRoots.push(appRootDir);
    }
    for (const root of blockedRoots) {
      const prefix = root.endsWith(pathSep) ? root : `${root}${pathSep}`;
      if (targetPath === root || targetPath.startsWith(prefix)) {
        throw new LauncherDomainError('EROFS', 'Read-only file system');
      }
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
    rmdir: async (dirPath) => {
      assertWritable(dirPath);
      dirs.delete(dirPath);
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
      ranCommands.push({ command, args: [...args] });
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
    ranCommands,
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

  test('extractExpectedSha256 and in-process computeSha256Hex match NIST test vectors', () => {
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

    const encoder = new TextEncoder();
    // Official FIPS 180-4 / NIST SHA-256 vectors.
    expect(computeSha256Hex(new Uint8Array(0))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(computeSha256Hex(encoder.encode('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(
      computeSha256Hex(encoder.encode('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')),
    ).toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
  });
});

function parseTestLaunchSpec(raw: string | undefined): DirectNodeLaunchSpec {
  const parsed: unknown = JSON.parse(raw ?? '{}');
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Expected DirectNodeLaunchSpec JSON object');
  }
  const obj = Object.fromEntries(Object.entries(parsed));
  const scriptPath = obj['scriptPath'];
  const rawArgs = obj['args'];
  const rawEnv = obj['env'];
  const rawUnsetEnv = obj['unsetEnv'];
  const respawnForEnvProxy = obj['respawnForEnvProxy'];
  const cwd = obj['cwd'];
  if (
    typeof scriptPath !== 'string' ||
    !Array.isArray(rawArgs) ||
    !rawArgs.every((item) => typeof item === 'string') ||
    typeof rawEnv !== 'object' ||
    rawEnv === null ||
    Array.isArray(rawEnv) ||
    !Array.isArray(rawUnsetEnv) ||
    !rawUnsetEnv.every((item) => typeof item === 'string') ||
    typeof respawnForEnvProxy !== 'boolean'
  ) {
    throw new Error(`Invalid DirectNodeLaunchSpec JSON: ${raw ?? ''}`);
  }
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(rawEnv)) {
    if (typeof value !== 'string') {
      throw new Error(`Expected string env value for ${key}`);
    }
    env[key] = value;
  }
  return {
    ...(typeof cwd === 'string' ? { cwd } : {}),
    scriptPath,
    args: rawArgs,
    env,
    unsetEnv: rawUnsetEnv,
    respawnForEnvProxy,
  };
}

describe('service-supervisor, settings, and host-adapter pure helpers', () => {
  test('resolveGrantedCommandInvocation wraps POSIX paths via env and maps Windows node directly without shells', () => {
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

    // Windows maps node and path-qualified node.exe straight to bare granted 'node.exe'.
    const winScriptPath = 'D:\\Users\\Alice Smith\\测试目录\\Virtualism\\app\\script.mjs';
    expect(resolveGrantedCommandInvocation('windows', 'node', ['--version'])).toEqual({
      command: 'node.exe',
      args: ['--version'],
    });
    expect(resolveGrantedCommandInvocation('win32', 'node.exe', [winScriptPath])).toEqual({
      command: 'node.exe',
      args: [winScriptPath],
    });
    expect(
      resolveGrantedCommandInvocation('windows', 'C:\\Program Files\\nodejs\\node.exe', [
        winScriptPath,
      ]),
    ).toEqual({
      command: 'node.exe',
      args: [winScriptPath],
    });
    expect(resolveGrantedCommandInvocation('windows', 'D:/AI/Virtualism/node.exe', [])).toEqual({
      command: 'node.exe',
      args: [],
    });
    expect(resolveGrantedCommandInvocation('windows', 'curl.exe', ['-fSL', 'https://x'])).toEqual({
      command: 'curl.exe',
      args: ['-fSL', 'https://x'],
    });
    expect(resolveGrantedCommandInvocation('windows', 'tar.exe', ['-xf', 'a.zip'])).toEqual({
      command: 'tar.exe',
      args: ['-xf', 'a.zip'],
    });

    // Arbitrary non-node Windows executable paths are rejected rather than shell-wrapped.
    let thrownError: unknown = null;
    try {
      resolveGrantedCommandInvocation('windows', 'C:\\Tools\\custom.exe', []);
    } catch (error) {
      thrownError = error;
    }
    expect(thrownError instanceof LauncherDomainError).toBe(true);
    if (thrownError instanceof LauncherDomainError) {
      expect(thrownError.code).toBe('UNGRANTED_WINDOWS_PATH');
    }
  });

  test('resolveGrantedCommandInvocation injects POSIX env and validates env keys on all platforms', () => {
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

    expect(
      resolveGrantedCommandInvocation(
        'windows',
        'C:\\Users\\Alice Smith\\node (24)\\node.exe',
        ['bootstrap.mjs', 'spec.json'],
        envOptions,
      ),
    ).toEqual({
      command: 'node.exe',
      args: ['bootstrap.mjs', 'spec.json'],
    });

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

  test('prepareDirectNodeInvocation writes shell-free node-bootstrap.mjs and JSON launch spec on Windows', async () => {
    const dataDir = 'C:\\Users\\Alice\\AppData\\Local\\com.virtualism.launcher';
    const appDir = 'D:\\AI\\Virtualism\\app';
    const scriptPath = `${appDir}\\packages\\bundle\\bin\\virtualism.mjs`;
    const env = createMemoryHostAdapter({
      platform: 'windows',
      dataDir,
      appRootDir: appDir,
    });

    // System mode without NODE_USE_ENV_PROXY runs in-process (respawnForEnvProxy: false).
    const directPrepared = await prepareDirectNodeInvocation(
      env.adapter,
      'C:\\Program Files\\nodejs\\node.exe',
      [scriptPath, '--host', '127.0.0.1', '--port', '3180', '--no-open'],
      {
        cwd: appDir,
        env: { NPM_CONFIG_REGISTRY: 'https://registry.npmmirror.com' },
        unsetEnv: ['HTTP_PROXY', 'NODE_USE_ENV_PROXY'],
      },
    );
    expect(directPrepared.command).toBe('node.exe');
    expect(directPrepared.args).toHaveLength(2);
    expect(directPrepared.args[0]).toBe(`${dataDir}\\${NODE_BOOTSTRAP_FILENAME}`);
    expect(directPrepared.specPath).toBe(directPrepared.args[1]);
    expect(directPrepared.options).toEqual({ cwd: appDir });
    expect(env.files.get(`${dataDir}\\${NODE_BOOTSTRAP_FILENAME}`)).toBe(NODE_BOOTSTRAP_SCRIPT);

    const directSpec = parseTestLaunchSpec(env.files.get(directPrepared.specPath ?? ''));
    expect(directSpec).toEqual({
      cwd: appDir,
      scriptPath,
      args: ['--host', '127.0.0.1', '--port', '3180', '--no-open'],
      env: { NPM_CONFIG_REGISTRY: 'https://registry.npmmirror.com' },
      unsetEnv: ['HTTP_PROXY', 'NODE_USE_ENV_PROXY'],
      respawnForEnvProxy: false,
    });

    // Custom proxy mode sets NODE_USE_ENV_PROXY=1 so bootstrapper respawns node.exe cleanly.
    const proxyPrepared = await prepareDirectNodeInvocation(
      env.adapter,
      'node.exe',
      [scriptPath, '--no-open'],
      {
        cwd: appDir,
        env: {
          NPM_CONFIG_REGISTRY: 'https://registry.npmmirror.com',
          HTTP_PROXY: 'http://127.0.0.1:7890',
          HTTPS_PROXY: 'http://127.0.0.1:7890',
          NODE_USE_ENV_PROXY: '1',
          NO_PROXY: DEFAULT_NO_PROXY,
        },
        unsetEnv: ['http_proxy', 'https_proxy'],
      },
    );
    expect(proxyPrepared.command).toBe('node.exe');
    const proxySpec = parseTestLaunchSpec(env.files.get(proxyPrepared.specPath ?? ''));
    expect(proxySpec.respawnForEnvProxy).toBe(true);
    expect(proxySpec.env['NODE_USE_ENV_PROXY']).toBe('1');
    expect(proxySpec.unsetEnv).toEqual(['http_proxy', 'https_proxy']);

    // Direct mode also respawns if the parent host already had NODE_USE_ENV_PROXY set.
    const hostWithEnvProxy = createMemoryHostAdapter({
      platform: 'windows',
      dataDir,
      appRootDir: appDir,
      hostEnv: { NODE_USE_ENV_PROXY: '1' },
    });
    const unsetProxyPrepared = await prepareDirectNodeInvocation(
      hostWithEnvProxy.adapter,
      'node.exe',
      [scriptPath],
      {
        cwd: appDir,
        env: { NPM_CONFIG_REGISTRY: 'https://registry.npmjs.org' },
        unsetEnv: ['HTTP_PROXY', 'NODE_USE_ENV_PROXY'],
      },
    );
    const unsetProxySpec = parseTestLaunchSpec(
      hostWithEnvProxy.files.get(unsetProxyPrepared.specPath ?? ''),
    );
    expect(unsetProxySpec.respawnForEnvProxy).toBe(true);

    // POSIX passes through unchanged without writing bootstrap files.
    const posixEnv = createMemoryHostAdapter({ platform: 'linux', dataDir: '/mock/data' });
    const posixPrepared = await prepareDirectNodeInvocation(
      posixEnv.adapter,
      '/usr/bin/node',
      ['/app/virtualism.mjs'],
      { cwd: '/app', env: { NODE_USE_ENV_PROXY: '1' }, unsetEnv: ['http_proxy'] },
    );
    expect(posixPrepared).toEqual({
      command: '/usr/bin/node',
      args: ['/app/virtualism.mjs'],
      options: { cwd: '/app', env: { NODE_USE_ENV_PROXY: '1' }, unsetEnv: ['http_proxy'] },
    });
    expect(posixEnv.files.size).toBe(0);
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
      updateManifestUrl: '',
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
    expect(
      validateSettingsDraft({ ...baseDraft, updateManifestUrl: 'ftp://invalid.example/m.json' }),
    ).toEqual({ ok: false, errorCode: 'INVALID_UPDATE_MANIFEST_URL' });
    const validUpdateUrl = validateSettingsDraft({
      ...baseDraft,
      updateManifestUrl: '  https://mirror.example.com/virtualism-update-manifest.json  ',
    });
    expect(validUpdateUrl.ok && validUpdateUrl.settings.updateManifestUrl).toBe(
      'https://mirror.example.com/virtualism-update-manifest.json',
    );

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
  test('installManagedNode24 streams via curl, checks SHA-256 in-process, extracts, verifies, and cleans up', async () => {
    const target = resolveNodeDistTarget('linux', 'x86_64');
    expect(target).not.toBeNull();
    if (target === null) {
      return;
    }

    const version = 'v24.12.4';
    const archiveFilename = formatNodeArchiveFilename(version, target);
    const archiveContent = 'tarball-bytes';
    const expectedHash = computeSha256Hex(new TextEncoder().encode(archiveContent));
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
        if (command === expectedBinPath && args[0] === '--version') {
          return { code: 0, signal: null, stdout: `${version}\n`, stderr: '' };
        }
        return { code: 1, signal: null, stdout: '', stderr: 'unexpected' };
      },
      onSpawnProcess: (command, _args, controller) => {
        if (command === 'curl') {
          env.files.set(expectedArchivePath, archiveContent);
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
    // Zero external checksum tools (sha256sum / shasum / certutil) are spawned.
    expect(env.ranCommands.map((entry) => entry.command)).toEqual([expectedBinPath]);
    expect(env.unlinked).toContain(expectedArchivePath);
    expect(env.files.has('/mock/data/runtime/current.json')).toBe(true);
  });

  test('installManagedNode24 rejects in-process SHA-256 mismatch and removes downloaded archive without spawning hash tools', async () => {
    const version = 'v24.12.4';
    const archiveFilename = 'node-v24.12.4-linux-x64.tar.gz';
    const expectedHash = '1111111111111111111111111111111111111111111111111111111111111111';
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
    expect(env.ranCommands).toEqual([]);
    expect(env.unlinked).toContain(expectedArchivePath);
  });

  test('Windows installManagedNode24 places node.exe beside Virtualism.exe, verifies in-process SHA-256, and resolves npm-cli.js from manifest', async () => {
    const version = 'v24.12.4';
    const dirName = `node-${version}-win-x64`;
    const archiveFilename = `${dirName}.zip`;
    const archiveContent = 'windows-zip-archive-bytes';
    const expectedHash = computeSha256Hex(new TextEncoder().encode(archiveContent));
    const dataDir = 'C:\\Users\\Alice\\AppData\\Local\\com.virtualism.launcher';
    const launcherDir = 'D:\\AI\\Virtualism';
    const appRootDir = `${launcherDir}\\app`;
    const runtimeDir = `${dataDir}\\runtime`;
    const expectedArchivePath = `${dataDir}\\downloads\\${archiveFilename}`;
    const expectedNpmCliPath = `${runtimeDir}\\${dirName}\\node_modules\\npm\\bin\\npm-cli.js`;
    const expectedLauncherNodeExe = `${launcherDir}\\node.exe`;

    expect(
      resolveWindowsLauncherDir(
        createMemoryHostAdapter({ platform: 'windows' }).adapter,
        appRootDir,
      ),
    ).toBe(launcherDir);
    expect(
      resolveWindowsLauncherDir(
        createMemoryHostAdapter({ platform: 'windows' }).adapter,
        launcherDir,
      ),
    ).toBeNull();

    let nodeExePlaced = false;
    const env = createMemoryHostAdapter({
      platform: 'windows',
      arch: 'x86_64',
      dataDir,
      appRootDir,
      httpResponses: {
        [`${NODE_MIRRORS.npmmirror.baseUrl}/index.json`]: {
          ok: true,
          status: 200,
          text: JSON.stringify([{ version, lts: 'Krypton', files: ['win-x64-zip'] }]),
        },
        [`${NODE_MIRRORS.npmmirror.baseUrl}/${version}/SHASUMS256.txt`]: {
          ok: true,
          status: 200,
          text: `${expectedHash}  ${archiveFilename}\n`,
        },
      },
      onRunCommand: async (command, args) => {
        if (command === 'node.exe' && args[0] === WINDOWS_NODE_PROBE_ARGS[0]) {
          if (!nodeExePlaced) {
            throw new LauncherDomainError('ENOENT', 'node.exe not found');
          }
          return {
            code: 0,
            signal: null,
            stdout: `${version}\n${expectedLauncherNodeExe}\n`,
            stderr: '',
          };
        }
        return { code: 1, signal: null, stdout: '', stderr: 'unexpected' };
      },
      onSpawnProcess: (command, args, controller) => {
        if (command === 'curl.exe') {
          env.files.set(expectedArchivePath, archiveContent);
          queueMicrotask(() => controller.emitExit({ code: 0, signal: null }));
        } else if (command === 'tar.exe') {
          if (args.includes('--strip-components=1')) {
            nodeExePlaced = true;
            env.files.set(expectedLauncherNodeExe, 'pe-node-binary');
          } else {
            env.files.set(expectedNpmCliPath, '// npm-cli');
          }
          queueMicrotask(() => controller.emitExit({ code: 0, signal: null }));
        }
      },
    });

    const manager = createNodeRuntimeManager(env.adapter);
    // Before install, probe reports missing without spawning any shell.
    expect(await manager.probe('auto', { appRootDir })).toEqual({
      kind: 'missing',
      reason: 'not-found',
    });

    const installResult = await manager.installManagedNode24({
      appRootDir,
      nodeMirror: 'npmmirror',
    });
    expect(installResult).toEqual({
      kind: 'ready',
      source: 'managed',
      binaryPath: 'node.exe',
      version: { major: 24, minor: 12, patch: 4, raw: version },
    });

    // Verified process list: curl.exe + full tar.exe + strip-components tar.exe (zero shells or hash tools).
    expect(env.spawned.map((entry) => entry.command)).toEqual(['curl.exe', 'tar.exe', 'tar.exe']);
    expect(env.spawned[2]?.args).toEqual([
      '-xf',
      expectedArchivePath,
      '--strip-components=1',
      '-C',
      launcherDir,
      `${dirName}/node.exe`,
    ]);
    expect(env.ranCommands.every((entry) => entry.command === 'node.exe')).toBe(true);
    expect(env.unlinked).toContain(`${launcherDir}\\.vt-node-write-probe`);
    expect(env.unlinked).toContain(expectedArchivePath);

    const manifest = JSON.parse(env.files.get(`${runtimeDir}\\current.json`) ?? '{}');
    expect(manifest).toEqual({
      version,
      dirName,
      binaryPath: 'node.exe',
      npmCliPath: expectedNpmCliPath,
      launcherBinaryPath: expectedLauncherNodeExe,
    });

    // Subsequent probe classifies co-located node.exe as managed and resolveNpmCommand reads current.json.
    expect(await manager.probe('auto', { appRootDir })).toEqual({
      kind: 'ready',
      source: 'managed',
      binaryPath: 'node.exe',
      version: { major: 24, minor: 12, patch: 4, raw: version },
    });
    expect(await resolveNpmCommand(env.adapter, 'node.exe')).toEqual({
      command: 'node.exe',
      prefixArgs: [expectedNpmCliPath],
    });
  });

  test('Windows read-only launcherDir fails managed install cleanly when no system Node 24 is on PATH', async () => {
    const version = 'v24.12.4';
    const dirName = `node-${version}-win-x64`;
    const archiveFilename = `${dirName}.zip`;
    const archiveContent = 'windows-zip-readonly-bytes';
    const expectedHash = computeSha256Hex(new TextEncoder().encode(archiveContent));
    const dataDir = 'C:\\Users\\Alice\\AppData\\Local\\com.virtualism.launcher';
    const launcherDir = 'C:\\Program Files\\Virtualism';
    const appRootDir = `${launcherDir}\\app`;
    const expectedArchivePath = `${dataDir}\\downloads\\${archiveFilename}`;

    const env = createMemoryHostAdapter({
      platform: 'windows',
      arch: 'x86_64',
      dataDir,
      appRootDir,
      readOnlyPaths: [launcherDir],
      httpResponses: {
        [`${NODE_MIRRORS.npmmirror.baseUrl}/index.json`]: {
          ok: true,
          status: 200,
          text: JSON.stringify([{ version, lts: 'Krypton', files: ['win-x64-zip'] }]),
        },
        [`${NODE_MIRRORS.npmmirror.baseUrl}/${version}/SHASUMS256.txt`]: {
          ok: true,
          status: 200,
          text: `${expectedHash}  ${archiveFilename}\n`,
        },
      },
      onRunCommand: async () => {
        throw new LauncherDomainError('ENOENT', 'node.exe not found');
      },
      onSpawnProcess: (command, _args, controller) => {
        if (command === 'curl.exe') {
          env.files.set(expectedArchivePath, archiveContent);
        }
        queueMicrotask(() => controller.emitExit({ code: 0, signal: null }));
      },
    });

    const manager = createNodeRuntimeManager(env.adapter);
    const result = await manager.installManagedNode24({
      appRootDir,
      nodeMirror: 'npmmirror',
    });
    expect(result.kind).toBe('error');
    if (result.kind === 'error') {
      expect(result.code).toBe('BINARY_VERIFY_FAILED');
      expect(result.message).toContain('read-only');
    }
    // Only full archive extract ran; strip-components extract into read-only launcherDir was skipped.
    expect(env.spawned.map((entry) => entry.command)).toEqual(['curl.exe', 'tar.exe']);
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
  const archiveContent = 'tarball-bytes';
  const expectedHash = computeSha256Hex(new TextEncoder().encode(archiveContent));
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
          env.files.set(expectedArchivePath, archiveContent);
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

  test('collectAppRootDiscoverySeeds builds zero-subprocess Windows seeds starting with cwd and discovers packaged app', async () => {
    const winEnv = createMemoryHostAdapter({
      platform: 'windows',
      appRootDir: '',
      initialFiles: {
        'D:\\AI\\Virtualism\\app\\packages\\bundle\\bin\\virtualism.mjs': '#!/usr/bin/env node',
        'C:\\Users\\Alice\\Desktop\\Virtualism\\app\\packages\\bundle\\bin\\virtualism.mjs':
          '#!/usr/bin/env node',
      },
    });

    const seeds = collectAppRootDiscoverySeeds(winEnv.adapter, {
      platform: 'windows',
      cwd: 'D:\\AI\\Virtualism',
      procSelfExe: '/proc/should-be-ignored-on-windows',
      procSelfCwd: '/proc/should-be-ignored-on-windows',
      localAppData: 'C:\\Users\\Alice\\AppData\\Local',
      homeDir: 'C:\\Users\\Alice',
    });
    expect(seeds).toEqual([
      'D:\\AI\\Virtualism',
      'C:\\Users\\Alice\\AppData\\Local\\Programs\\Virtualism',
      'C:\\Users\\Alice\\Desktop\\Virtualism',
      'C:\\Users\\Alice\\Downloads\\Virtualism',
      'C:\\Users\\Alice\\Virtualism',
      'C:\\Users\\Alice\\Github\\4t145\\virtualism',
    ]);
    expect(await findVirtualismRootFromSeeds(winEnv.adapter, seeds)).toBe(
      'D:\\AI\\Virtualism\\app',
    );

    // When Explorer/shortcut cwd is elsewhere, fallback seeds still find Desktop\Virtualism\app.
    const fallbackSeeds = collectAppRootDiscoverySeeds(winEnv.adapter, {
      platform: 'windows',
      cwd: 'C:\\Windows\\System32',
      localAppData: 'C:\\Users\\Alice\\AppData\\Local',
      homeDir: 'C:\\Users\\Alice',
    });
    expect(await findVirtualismRootFromSeeds(winEnv.adapter, fallbackSeeds)).toBe(
      'C:\\Users\\Alice\\Desktop\\Virtualism\\app',
    );
    expect(winEnv.ranCommands).toEqual([]);
    expect(winEnv.spawned).toEqual([]);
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
      command: 'node.exe',
      prefixArgs: [winNpmCli],
    });

    // Windows system bare 'node.exe' resolves execPath via -e probe and finds co-located npm-cli.js.
    const sysWinNodeExe = 'C:\\Program Files\\nodejs\\node.exe';
    const sysWinNpmCli = 'C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js';
    const sysWinEnv = createMemoryHostAdapter({
      platform: 'windows',
      initialFiles: {
        [sysWinNpmCli]: '// system npm-cli',
      },
      onRunCommand: async (command, args) => {
        if (command === 'node.exe' && args[0] === WINDOWS_NODE_PROBE_ARGS[0]) {
          return {
            code: 0,
            signal: null,
            stdout: `v24.12.0\n${sysWinNodeExe}\n`,
            stderr: '',
          };
        }
        return { code: 1, signal: null, stdout: '', stderr: '' };
      },
    });
    expect(await resolveNpmCommand(sysWinEnv.adapter, 'node.exe')).toEqual({
      command: 'node.exe',
      prefixArgs: [sysWinNpmCli],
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

  test('Windows supervisor runs first-run npm-cli.js install and virtualism.mjs via direct node.exe bootstrap with zero shell spawns', async () => {
    const dataDir = 'C:\\Users\\Alice\\AppData\\Local\\com.virtualism.launcher';
    const appRoot = 'D:\\AI\\Virtualism\\app';
    const entryScript = `${appRoot}\\packages\\bundle\\bin\\virtualism.mjs`;
    const systemNodeExe = 'C:\\Program Files\\nodejs\\node.exe';
    const systemNpmCli = 'C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js';
    const bootstrapPath = `${dataDir}\\${NODE_BOOTSTRAP_FILENAME}`;
    const capturedSpecs: DirectNodeLaunchSpec[] = [];

    const env = createMemoryHostAdapter({
      platform: 'windows',
      arch: 'x86_64',
      dataDir,
      appRootDir: appRoot,
      probeResults: FAST_DOMESTIC_PROBES,
      initialFiles: {
        [`${appRoot}\\package.json`]: '{}',
        [entryScript]: '#!/usr/bin/env node',
        [systemNpmCli]: '// system npm-cli',
      },
      onRunCommand: async (command, args) => {
        if (command === 'node.exe' && args[0] === WINDOWS_NODE_PROBE_ARGS[0]) {
          return {
            code: 0,
            signal: null,
            stdout: `v24.12.0\n${systemNodeExe}\n`,
            stderr: '',
          };
        }
        return { code: 1, signal: null, stdout: '', stderr: '' };
      },
      onSpawnProcess: (_command, args, controller) => {
        const specPath = args[1] ?? '';
        const spec = parseTestLaunchSpec(env.files.get(specPath));
        capturedSpecs.push(spec);
        if (spec.scriptPath === systemNpmCli) {
          env.files.set(`${appRoot}\\node_modules\\@deepseek-ai\\dsh\\package.json`, '{}');
          queueMicrotask(() => controller.emitExit({ code: 0, signal: null }));
        }
      },
    });

    const supervisor = createServiceSupervisor(
      env.adapter,
      createNodeRuntimeManager(env.adapter),
      createNetworkProber(env.adapter),
    );
    const settings = {
      ...createDefaultSettings(appRoot, 'zh-CN'),
      autoOpenBrowser: false,
      proxyMode: 'custom' as const,
      proxyUrl: 'http://127.0.0.1:7890',
    };

    await supervisor.start(settings);
    expect(supervisor.state().kind).toBe('starting');
    expect(env.spawned).toHaveLength(2);

    // Both npm bootstrap and virtualism.mjs run directly via bare 'node.exe' + node-bootstrap.mjs.
    expect(env.spawned.map((entry) => entry.command)).toEqual(['node.exe', 'node.exe']);
    expect(env.spawned.every((entry) => entry.args[0] === bootstrapPath)).toBe(true);
    expect(env.spawned.every((entry) => Object.keys(entry.env).length === 0)).toBe(true);
    expect(env.ranCommands.every((entry) => entry.command === 'node.exe')).toBe(true);

    expect(capturedSpecs[0]).toMatchObject({
      cwd: appRoot,
      scriptPath: systemNpmCli,
      args: [
        'install',
        '--omit=dev',
        '--ignore-scripts',
        '--no-audit',
        '--no-fund',
        '--registry',
        'https://registry.npmmirror.com',
      ],
      respawnForEnvProxy: true,
    });
    expect(capturedSpecs[0]?.env['HTTP_PROXY']).toBe('http://127.0.0.1:7890');
    expect(capturedSpecs[0]?.env['NODE_USE_ENV_PROXY']).toBe('1');

    expect(capturedSpecs[1]).toMatchObject({
      cwd: appRoot,
      scriptPath: entryScript,
      args: ['--host', '127.0.0.1', '--port', '3180', '--no-open'],
      respawnForEnvProxy: true,
    });
    expect(capturedSpecs[1]?.env['HTTPS_PROXY']).toBe('http://127.0.0.1:7890');
    expect(capturedSpecs[1]?.unsetEnv).toContain('http_proxy');

    supervisor.stop();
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

function makeManifestJson(
  overrides: Partial<UpdateManifest> & { readonly bundleSha256: string },
): string {
  const manifest: UpdateManifest = {
    schemaVersion: 1,
    version: '0.2.0',
    buildId: '2222222222222222',
    depsHash: 'dddddddddddddddd',
    minLauncherVersion: LAUNCHER_VERSION,
    bundleFileName: 'virtualism-app-bundle.tar.gz',
    bundleUrl:
      'https://github.com/4t145/virtualism/releases/latest/download/virtualism-app-bundle.tar.gz',
    releasePageUrl: 'https://github.com/4t145/virtualism/releases/latest',
    publishedAt: '2026-12-13T12:00:00.000Z',
    ...overrides,
  };
  return JSON.stringify(manifest);
}

describe('bundle metadata, smart runtime selection, and GitHub Releases hot-updater', () => {
  test('semver, bundle metadata, manifest parser, and availability helpers handle versions and hotfixes', () => {
    expect(parseSemver('0.1.0')).toEqual({ major: 0, minor: 1, patch: 0, prerelease: null });
    expect(parseSemver('v1.2.3-beta.1')).toEqual({
      major: 1,
      minor: 2,
      patch: 3,
      prerelease: 'beta.1',
    });
    expect(parseSemver('not-a-semver')).toBeNull();

    expect(compareSemver('0.2.0', '0.1.0')).toBe(1);
    expect(compareSemver('0.1.0', '0.2.0')).toBe(-1);
    expect(compareSemver('0.1.0', '0.1.0')).toBe(0);
    expect(compareSemver('0.2.0', '0.2.0-rc.1')).toBe(1);

    const parsedMeta = parseBundleMeta(
      JSON.stringify({
        schemaVersion: 1,
        version: '0.1.0',
        buildId: 'aaaa1111bbbb2222',
        depsHash: 'dddd3333eeee4444',
        hotUpdated: true,
      }),
    );
    expect(parsedMeta).toEqual({
      schemaVersion: 1,
      version: '0.1.0',
      buildId: 'aaaa1111bbbb2222',
      depsHash: 'dddd3333eeee4444',
      hotUpdated: true,
    });
    expect(parseBundleMeta('{"schemaVersion":2}')).toBeNull();
    expect(parseBundleMeta('{broken')).toBeNull();

    expect(resolveEffectiveUpdateManifestUrl('')).toBe(DEFAULT_GITHUB_UPDATE_MANIFEST_URL);
    expect(resolveEffectiveUpdateManifestUrl('https://custom.example/manifest.json')).toBe(
      'https://custom.example/manifest.json',
    );
    expect(resolveEffectiveUpdateManifestUrl('ftp://invalid')).toBe(
      DEFAULT_GITHUB_UPDATE_MANIFEST_URL,
    );

    const validHash = 'a'.repeat(64);
    const parsedManifest = parseUpdateManifest(makeManifestJson({ bundleSha256: validHash }));
    expect(parsedManifest?.bundleSha256).toBe(validHash);
    expect(parseUpdateManifest(makeManifestJson({ bundleSha256: 'short' }))).toBeNull();
    expect(
      parseUpdateManifest(
        makeManifestJson({ bundleSha256: validHash, bundleUrl: 'ftp://bad.example/a.tar.gz' }),
      ),
    ).toBeNull();

    expect(parsedManifest).not.toBeNull();
    if (parsedManifest !== null) {
      // Higher semver is always available.
      expect(evaluateUpdateAvailability(parsedMeta, parsedManifest, '0.1.0')).toEqual({
        available: true,
        requiresLauncherUpgrade: false,
      });

      // Same semver with a distinct buildId qualifies as a hotfix when localMeta exists.
      const sameVersionHotfix: UpdateManifest = {
        ...parsedManifest,
        version: '0.1.0',
        buildId: 'ffff9999eeee8888',
      };
      expect(evaluateUpdateAvailability(parsedMeta, sameVersionHotfix, '0.1.0')).toEqual({
        available: true,
        requiresLauncherUpgrade: false,
      });
      // Dev checkout without virtualism-bundle.json does not nag for same-version hotfixes.
      expect(evaluateUpdateAvailability(null, sameVersionHotfix, '0.1.0')).toEqual({
        available: false,
        requiresLauncherUpgrade: false,
      });
      // Identical version + buildId is up-to-date.
      expect(
        evaluateUpdateAvailability(
          parsedMeta,
          { ...sameVersionHotfix, buildId: 'aaaa1111bbbb2222' },
          '0.1.0',
        ),
      ).toEqual({
        available: false,
        requiresLauncherUpgrade: false,
      });

      // Higher minLauncherVersion flags requiresLauncherUpgrade.
      expect(
        evaluateUpdateAvailability(
          parsedMeta,
          { ...parsedManifest, minLauncherVersion: '0.2.0' },
          '0.1.0',
        ),
      ).toEqual({
        available: true,
        requiresLauncherUpgrade: true,
      });
    }
  });

  test('resolveRuntimeRootDecision and hasInstalledAppDependencies enforce BundleMeta precedence and depsHash invalidation', async () => {
    const v1Root: BundleMeta = {
      schemaVersion: 1,
      version: '0.1.0',
      buildId: '1111111111111111',
      depsHash: 'dddd111111111111',
    };
    const v2Hot: BundleMeta = {
      schemaVersion: 1,
      version: '0.2.0',
      buildId: '2222222222222222',
      depsHash: 'dddd111111111111',
      hotUpdated: true,
    };
    const v1Hotfix: BundleMeta = {
      schemaVersion: 1,
      version: '0.1.0',
      buildId: '1111222233334444',
      depsHash: 'dddd111111111111',
      hotUpdated: true,
    };
    const v3Full: BundleMeta = {
      schemaVersion: 1,
      version: '0.3.0',
      buildId: '3333333333333333',
      depsHash: 'dddd111111111111',
    };

    expect(isHotUpdatedRuntimePreferred(v1Root, v2Hot)).toBe(true);
    expect(isHotUpdatedRuntimePreferred(v1Root, v1Hotfix)).toBe(true);
    expect(isHotUpdatedRuntimePreferred(v3Full, v2Hot)).toBe(false);
    expect(isHotUpdatedRuntimePreferred(v1Root, { ...v1Hotfix, hotUpdated: false })).toBe(false);

    // Case A: hot-updated app-runtime supersedes even a writable appRoot with deps.
    expect(
      resolveRuntimeRootDecision({
        hasAppRuntimeDir: true,
        appRootMeta: v1Root,
        appRuntimeMeta: v2Hot,
        appRuntimeHasLaunchScript: true,
        appRuntimeHasDeps: true,
        appRootHasDeps: true,
        appRootWritable: true,
      }),
    ).toEqual({ kind: 'use-app-runtime', reason: 'hot-updated' });

    // Case B1: newer manual full release in appRoot re-syncs over older app-runtime.
    expect(
      resolveRuntimeRootDecision({
        hasAppRuntimeDir: true,
        appRootMeta: v3Full,
        appRuntimeMeta: v2Hot,
        appRuntimeHasLaunchScript: true,
        appRuntimeHasDeps: true,
        appRootHasDeps: false,
        appRootWritable: true,
      }),
    ).toEqual({ kind: 'sync-app-root-to-runtime', reason: 'upgraded-release' });

    // Case B2: read-only appRoot with a changed buildId re-syncs stale non-hotUpdated mirror.
    expect(
      resolveRuntimeRootDecision({
        hasAppRuntimeDir: true,
        appRootMeta: { ...v1Root, buildId: '9999999999999999' },
        appRuntimeMeta: v1Root,
        appRuntimeHasLaunchScript: true,
        appRuntimeHasDeps: true,
        appRootHasDeps: false,
        appRootWritable: false,
      }),
    ).toEqual({ kind: 'sync-app-root-to-runtime', reason: 'readonly-mirror-stale' });

    // .vt-installed-deps-hash validation when virtualism-bundle.json is present.
    const depsEnv = createMemoryHostAdapter({
      initialFiles: {
        [`/app/${BUNDLE_META_FILENAME}`]: JSON.stringify(v1Root),
        '/app/node_modules/@deepseek-ai/dsh/package.json': '{}',
      },
    });
    expect(await hasInstalledAppDependencies(depsEnv.adapter, '/app')).toBe(false);
    depsEnv.files.set(`/app/${INSTALLED_DEPS_HASH_FILENAME}`, 'stale-hash');
    expect(await hasInstalledAppDependencies(depsEnv.adapter, '/app')).toBe(false);
    depsEnv.files.set(`/app/${INSTALLED_DEPS_HASH_FILENAME}`, v1Root.depsHash);
    expect(await hasInstalledAppDependencies(depsEnv.adapter, '/app')).toBe(true);
  });

  test('supervisor prefers hot-updated app-runtime and re-syncs newer full release while preserving node_modules', async () => {
    const appRoot = '/mock/app';
    const dataDir = '/mock/data';
    const appRuntime = `${dataDir}/${APP_RUNTIME_SUBDIR}`;
    const nodeBin = '/usr/local/bin/node';
    const npmCli = '/usr/local/lib/node_modules/npm/bin/npm-cli.js';
    const v1Meta: BundleMeta = {
      schemaVersion: 1,
      version: '0.1.0',
      buildId: '1111111111111111',
      depsHash: 'dddd111111111111',
    };
    const v2HotMeta: BundleMeta = {
      schemaVersion: 1,
      version: '0.2.0',
      buildId: '2222222222222222',
      depsHash: 'dddd111111111111',
      hotUpdated: true,
    };

    const env = createMemoryHostAdapter({
      appRootDir: appRoot,
      dataDir,
      probeResults: FAST_DOMESTIC_PROBES,
      initialFiles: {
        [`${appRoot}/package.json`]: '{"version":"0.1.0"}',
        [`${appRoot}/${BUNDLE_META_FILENAME}`]: JSON.stringify(v1Meta),
        [`${appRoot}/packages/bundle/bin/virtualism.mjs`]: '// v1',
        [`${appRoot}/node_modules/@deepseek-ai/dsh/package.json`]: '{}',
        [`${appRoot}/${INSTALLED_DEPS_HASH_FILENAME}`]: v1Meta.depsHash,
        [`${appRuntime}/package.json`]: '{"version":"0.2.0"}',
        [`${appRuntime}/${BUNDLE_META_FILENAME}`]: JSON.stringify(v2HotMeta),
        [`${appRuntime}/packages/bundle/bin/virtualism.mjs`]: '// v2 hot',
        [`${appRuntime}/packages/old-module/stale.js`]: '// should be pruned on resync',
        [`${appRuntime}/node_modules/@deepseek-ai/dsh/package.json`]: '{}',
        [`${appRuntime}/node_modules/keep-me/index.js`]: '// preserved',
        [`${appRuntime}/${INSTALLED_DEPS_HASH_FILENAME}`]: v2HotMeta.depsHash,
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
          env.files.set(`${appRuntime}/node_modules/@deepseek-ai/dsh/package.json`, '{}');
          queueMicrotask(() => controller.emitExit({ code: 0, signal: null }));
        }
      },
    });

    const supervisor = createServiceSupervisor(
      env.adapter,
      createNodeRuntimeManager(env.adapter),
      createNetworkProber(env.adapter),
    );
    const settings = { ...createDefaultSettings(appRoot, 'en-US'), autoOpenBrowser: false };

    // Case A: hot-updated v0.2.0 in app-runtime wins over writable appRoot v0.1.0 with 0 npm installs.
    expect((await readEffectiveLocalBundleMeta(env.adapter, appRoot))?.version).toBe('0.2.0');
    await supervisor.start(settings);
    expect(env.spawned).toHaveLength(1);
    expect(env.spawned[0]?.cwd).toBe(appRuntime);
    expect(env.spawned[0]?.args[0]).toBe(`${appRuntime}/packages/bundle/bin/virtualism.mjs`);
    supervisor.stop();

    // Case B (same depsHash): user extracts full v0.3.0 into appRoot -> re-syncs over app-runtime,
    // removes stale packages/old-module/stale.js, preserves node_modules, and skips npm install!
    const v3SameDeps: BundleMeta = {
      schemaVersion: 1,
      version: '0.3.0',
      buildId: '3333333333333333',
      depsHash: v1Meta.depsHash,
    };
    env.files.set(`${appRoot}/${BUNDLE_META_FILENAME}`, JSON.stringify(v3SameDeps));
    env.files.set(`${appRoot}/packages/bundle/bin/virtualism.mjs`, '// v3');
    env.files.delete(`${appRoot}/node_modules/@deepseek-ai/dsh/package.json`);
    env.files.delete(`${appRoot}/${INSTALLED_DEPS_HASH_FILENAME}`);

    await supervisor.start(settings);
    expect(env.spawned).toHaveLength(2);
    expect(env.spawned[1]?.cwd).toBe(appRuntime);
    expect(env.spawned[1]?.args).not.toContain('install');
    expect(env.files.get(`${appRuntime}/packages/bundle/bin/virtualism.mjs`)).toBe('// v3');
    expect(env.files.has(`${appRuntime}/packages/old-module/stale.js`)).toBe(false);
    expect(env.files.has(`${appRuntime}/node_modules/keep-me/index.js`)).toBe(true);
    supervisor.stop();

    // Case B (new depsHash): v0.4.0 adds a dependency -> re-syncs and triggers npm install automatically.
    const v4NewDeps: BundleMeta = {
      schemaVersion: 1,
      version: '0.4.0',
      buildId: '4444444444444444',
      depsHash: 'eeeeeeeeeeeeeeee',
    };
    env.files.set(`${appRoot}/${BUNDLE_META_FILENAME}`, JSON.stringify(v4NewDeps));
    env.files.set(`${appRoot}/packages/bundle/bin/virtualism.mjs`, '// v4');

    await supervisor.start(settings);
    expect(env.spawned).toHaveLength(4); // index 2 = npm install, index 3 = virtualism.mjs
    expect(env.spawned[2]?.cwd).toBe(appRuntime);
    expect(env.spawned[2]?.args).toContain('install');
    expect(env.spawned[3]?.cwd).toBe(appRuntime);
    expect(env.spawned[3]?.args[0]).toBe(`${appRuntime}/packages/bundle/bin/virtualism.mjs`);
    expect(env.files.get(`${appRuntime}/${INSTALLED_DEPS_HASH_FILENAME}`)).toBe(v4NewDeps.depsHash);
    expect(env.files.has(`${appRuntime}/node_modules/keep-me/index.js`)).toBe(true);
    supervisor.dispose();
  });

  test('app-updater silent check stays quiet on 404/offline while explicit check reports errors', async () => {
    const appRoot = '/mock/app';
    const localMeta: BundleMeta = {
      schemaVersion: 1,
      version: '0.1.0',
      buildId: '1111111111111111',
      depsHash: 'dddd111111111111',
    };
    const env = createMemoryHostAdapter({
      appRootDir: appRoot,
      initialFiles: {
        [`${appRoot}/${BUNDLE_META_FILENAME}`]: JSON.stringify(localMeta),
        [`${appRoot}/packages/bundle/bin/virtualism.mjs`]: '#!/usr/bin/env node',
      },
      onRunCommand: async (command) => {
        if (command === 'curl') {
          return {
            code: 22,
            signal: null,
            stdout: '',
            stderr: 'curl: (22) The requested URL returned error: 404',
          };
        }
        return { code: 1, signal: null, stdout: '', stderr: 'not stubbed' };
      },
    });
    const supervisor = createServiceSupervisor(
      env.adapter,
      createNodeRuntimeManager(env.adapter),
      createNetworkProber(env.adapter),
    );
    const updater = createAppUpdater(env.adapter, supervisor);
    const settings = createDefaultSettings(appRoot, 'zh-CN');

    const silentResult = await updater.checkForUpdates(settings, { silent: true });
    expect(silentResult).toEqual({ kind: 'idle', localMeta });
    expect(supervisor.logs()).toHaveLength(0);

    const explicitResult = await updater.checkForUpdates(settings, { silent: false });
    expect(explicitResult.kind).toBe('error');
    if (explicitResult.kind === 'error') {
      expect(explicitResult.code).toBe('UPDATE_MANIFEST_FETCH_FAILED');
    }
    expect(supervisor.logs().length).toBeGreaterThan(0);
    supervisor.dispose();
  });

  test('app-updater downloads with proxy, verifies SHA-256 in-process, syncs preserving node_modules, and restarts service', async () => {
    const appRoot = '/mock/app';
    const dataDir = '/mock/data';
    const appRuntime = `${dataDir}/${APP_RUNTIME_SUBDIR}`;
    const nodeBin = '/usr/local/bin/node';
    const localMeta: BundleMeta = {
      schemaVersion: 1,
      version: '0.1.0',
      buildId: '1111111111111111',
      depsHash: 'dddd111111111111',
    };
    const bundlePayload = new TextEncoder().encode('verified-tar-gz-bundle-v0.2.0');
    const bundleSha256 = computeSha256Hex(bundlePayload);
    const manifestJson = makeManifestJson({
      version: '0.2.0',
      buildId: '2222222222222222',
      depsHash: localMeta.depsHash,
      bundleSha256,
    });

    const hostProcs: FakeProcessController[] = [];
    const env = createMemoryHostAdapter({
      appRootDir: appRoot,
      dataDir,
      probeResults: FAST_DOMESTIC_PROBES,
      initialFiles: {
        [`${appRoot}/package.json`]: '{}',
        [`${appRoot}/${BUNDLE_META_FILENAME}`]: JSON.stringify(localMeta),
        [`${appRoot}/packages/bundle/bin/virtualism.mjs`]: '// v1',
        [`${appRoot}/node_modules/@deepseek-ai/dsh/package.json`]: '{}',
        [`${appRoot}/${INSTALLED_DEPS_HASH_FILENAME}`]: localMeta.depsHash,
        [`${appRuntime}/packages/obsolete/old.js`]: '// stale file to prune',
        [`${appRuntime}/node_modules/@deepseek-ai/dsh/package.json`]: '{}',
        [`${appRuntime}/node_modules/preserved-dep/index.js`]: '// kept intact',
        [`${appRuntime}/${INSTALLED_DEPS_HASH_FILENAME}`]: localMeta.depsHash,
      },
      onRunCommand: async (command, args) => {
        if (command === 'curl') {
          return { code: 0, signal: null, stdout: manifestJson, stderr: '' };
        }
        if (command === 'node' && args[0] === '--version') {
          return { code: 0, signal: null, stdout: 'v24.12.0\n', stderr: '' };
        }
        if (command === 'which' && args[0] === 'node') {
          return { code: 0, signal: null, stdout: `${nodeBin}\n`, stderr: '' };
        }
        return { code: 1, signal: null, stdout: '', stderr: '' };
      },
      onSpawnProcess: (command, args, controller) => {
        if (command === 'curl') {
          const outIdx = args.indexOf('-o');
          const outPath = outIdx >= 0 ? args[outIdx + 1] : undefined;
          if (outPath !== undefined) {
            env.binaryFiles.set(outPath, bundlePayload);
          }
          queueMicrotask(() => controller.emitExit({ code: 0, signal: null }));
          return;
        }
        if (command === 'tar') {
          const destIdx = args.indexOf('-C');
          const destDir = destIdx >= 0 ? args[destIdx + 1] : undefined;
          if (destDir !== undefined) {
            env.files.set(`${destDir}/package.json`, '{"version":"0.2.0"}');
            env.files.set(`${destDir}/packages/bundle/bin/virtualism.mjs`, '// v2 bundle');
            env.files.set(
              `${destDir}/${BUNDLE_META_FILENAME}`,
              JSON.stringify({
                schemaVersion: 1,
                version: '0.2.0',
                buildId: '2222222222222222',
                depsHash: localMeta.depsHash,
              }),
            );
          }
          queueMicrotask(() => controller.emitExit({ code: 0, signal: null }));
          return;
        }
        hostProcs.push(controller);
      },
    });

    const supervisor = createServiceSupervisor(
      env.adapter,
      createNodeRuntimeManager(env.adapter),
      createNetworkProber(env.adapter),
    );
    const updater = createAppUpdater(env.adapter, supervisor);
    const settings = {
      ...createDefaultSettings(appRoot, 'zh-CN'),
      autoOpenBrowser: false,
      proxyMode: 'custom' as const,
      proxyUrl: 'http://127.0.0.1:7890',
    };

    // Start service on v0.1.0 first.
    await supervisor.start(settings);
    hostProcs[0]?.emitStdout('WebApp listening at http://127.0.0.1:3180/?token=pre-update');
    expect(supervisor.state().kind).toBe('running');

    // Check for updates via curl with custom proxy args.
    const checked = await updater.checkForUpdates(settings, { silent: false });
    expect(checked.kind).toBe('available');
    const curlCheck = env.ranCommands.find((entry) => entry.command === 'curl');
    expect(curlCheck?.args).toContain('--proxy');
    expect(curlCheck?.args).toContain('http://127.0.0.1:7890');

    // Apply hot-update: stops v0.1.0 host, downloads, verifies, extracts, syncs, restarts from app-runtime.
    const applied = await updater.applyUpdate(settings);
    expect(applied).toEqual({
      kind: 'updated',
      version: '0.2.0',
      buildId: '2222222222222222',
    });
    expect(hostProcs[0]?.killed).toBe(true);
    expect(hostProcs).toHaveLength(2);
    expect(hostProcs[1]?.cwd).toBe(appRuntime);
    expect(hostProcs[1]?.args[0]).toBe(`${appRuntime}/packages/bundle/bin/virtualism.mjs`);

    // Verify stale files pruned, node_modules preserved, hotUpdated stamped, and temp archive cleaned up.
    expect(env.files.has(`${appRuntime}/packages/obsolete/old.js`)).toBe(false);
    expect(env.files.has(`${appRuntime}/node_modules/preserved-dep/index.js`)).toBe(true);
    const updatedMeta = parseBundleMeta(
      env.files.get(`${appRuntime}/${BUNDLE_META_FILENAME}`) ?? '',
    );
    expect(updatedMeta).toMatchObject({
      version: '0.2.0',
      buildId: '2222222222222222',
      hotUpdated: true,
    });
    expect(env.unlinked.some((p) => p.endsWith('virtualism-app-2222222222222222.tar.gz'))).toBe(
      true,
    );

    // Subsequent update check sees v0.2.0 as active local meta and reports up-to-date!
    const recheck = await updater.checkForUpdates(settings, { silent: false });
    expect(recheck.kind).toBe('up-to-date');
    supervisor.dispose();
  });

  test('app-updater applies same-semver hotfix with changed depsHash and triggers npm install on restart', async () => {
    const appRoot = '/mock/app';
    const dataDir = '/mock/data';
    const appRuntime = `${dataDir}/${APP_RUNTIME_SUBDIR}`;
    const nodeBin = '/usr/local/bin/node';
    const npmCli = '/usr/local/lib/node_modules/npm/bin/npm-cli.js';
    const localMeta: BundleMeta = {
      schemaVersion: 1,
      version: '0.1.0',
      buildId: '1111111111111111',
      depsHash: 'dddd111111111111',
    };
    const newDepsHash = 'eeee222222222222';
    const bundlePayload = new TextEncoder().encode('same-semver-hotfix-payload');
    const manifestJson = makeManifestJson({
      version: '0.1.0',
      buildId: '1111999988887777',
      depsHash: newDepsHash,
      bundleSha256: computeSha256Hex(bundlePayload),
    });

    const hostProcs: FakeProcessController[] = [];
    const env = createMemoryHostAdapter({
      appRootDir: appRoot,
      dataDir,
      probeResults: FAST_DOMESTIC_PROBES,
      initialFiles: {
        [`${appRoot}/package.json`]: '{}',
        [`${appRoot}/${BUNDLE_META_FILENAME}`]: JSON.stringify(localMeta),
        [`${appRoot}/packages/bundle/bin/virtualism.mjs`]: '// v1',
        [`${appRoot}/node_modules/@deepseek-ai/dsh/package.json`]: '{}',
        [`${appRoot}/${INSTALLED_DEPS_HASH_FILENAME}`]: localMeta.depsHash,
        [`${appRuntime}/${BUNDLE_META_FILENAME}`]: JSON.stringify(localMeta),
        [`${appRuntime}/packages/bundle/bin/virtualism.mjs`]: '// v1',
        [`${appRuntime}/node_modules/@deepseek-ai/dsh/package.json`]: '{}',
        [`${appRuntime}/${INSTALLED_DEPS_HASH_FILENAME}`]: localMeta.depsHash,
        [npmCli]: '// npm cli',
      },
      httpResponses: {
        [DEFAULT_GITHUB_UPDATE_MANIFEST_URL]: { ok: true, status: 200, text: manifestJson },
      },
      onRunCommand: async (command, args) => {
        if (command === 'node' && args[0] === '--version') {
          return { code: 0, signal: null, stdout: 'v24.12.0\n', stderr: '' };
        }
        if (command === 'which' && args[0] === 'node') {
          return { code: 0, signal: null, stdout: `${nodeBin}\n`, stderr: '' };
        }
        return { code: 1, signal: null, stdout: '', stderr: 'not stubbed' };
      },
      onSpawnProcess: (command, args, controller) => {
        if (command === 'curl') {
          const outIdx = args.indexOf('-o');
          const outPath = outIdx >= 0 ? args[outIdx + 1] : undefined;
          if (outPath !== undefined) {
            env.binaryFiles.set(outPath, bundlePayload);
          }
          queueMicrotask(() => controller.emitExit({ code: 0, signal: null }));
          return;
        }
        if (command === 'tar') {
          const destIdx = args.indexOf('-C');
          const destDir = destIdx >= 0 ? args[destIdx + 1] : undefined;
          if (destDir !== undefined) {
            env.files.set(`${destDir}/package.json`, '{"version":"0.1.0"}');
            env.files.set(`${destDir}/packages/bundle/bin/virtualism.mjs`, '// v1 hotfix');
          }
          queueMicrotask(() => controller.emitExit({ code: 0, signal: null }));
          return;
        }
        if (args.includes('install')) {
          env.files.set(`${appRuntime}/node_modules/@deepseek-ai/dsh/package.json`, '{}');
          queueMicrotask(() => controller.emitExit({ code: 0, signal: null }));
          return;
        }
        hostProcs.push(controller);
      },
    });

    const supervisor = createServiceSupervisor(
      env.adapter,
      createNodeRuntimeManager(env.adapter),
      createNetworkProber(env.adapter),
    );
    const updater = createAppUpdater(env.adapter, supervisor);
    const settings = {
      ...createDefaultSettings(appRoot, 'en-US'),
      autoOpenBrowser: false,
      proxyMode: 'direct' as const,
    };

    await supervisor.start(settings);
    hostProcs[0]?.emitStdout('WebApp listening at http://127.0.0.1:3180/?token=hotfix-before');
    expect(supervisor.state().kind).toBe('running');

    const checked = await updater.checkForUpdates(settings, { silent: false });
    expect(checked).toMatchObject({
      kind: 'available',
      requiresLauncherUpgrade: false,
    });

    const applied = await updater.applyUpdate(settings);
    expect(applied).toEqual({
      kind: 'updated',
      version: '0.1.0',
      buildId: '1111999988887777',
    });

    // Changed depsHash invalidated .vt-installed-deps-hash, ran npm install, and wrote the new hash!
    expect(
      env.spawned.some((entry) => entry.args.includes('install') && entry.cwd === appRuntime),
    ).toBe(true);
    expect(env.files.get(`${appRuntime}/${INSTALLED_DEPS_HASH_FILENAME}`)).toBe(newDepsHash);
    expect(hostProcs).toHaveLength(2);
    expect(hostProcs[1]?.cwd).toBe(appRuntime);

    const afterCheck = await updater.checkForUpdates(settings, { silent: false });
    expect(afterCheck.kind).toBe('up-to-date');
    supervisor.dispose();
  });

  test('app-updater rejects corrupted archive on SHA-256 mismatch and opens release page on launcher upgrade', async () => {
    const appRoot = '/mock/app';
    const dataDir = '/mock/data';
    const expectedSha = computeSha256Hex(new TextEncoder().encode('legitimate-bundle'));
    const badManifestJson = makeManifestJson({
      version: '0.2.0',
      buildId: 'bad00000bad00000',
      bundleSha256: expectedSha,
    });

    const env = createMemoryHostAdapter({
      appRootDir: appRoot,
      dataDir,
      initialFiles: {
        [`${appRoot}/${BUNDLE_META_FILENAME}`]: JSON.stringify({
          schemaVersion: 1,
          version: '0.1.0',
          buildId: '1111111111111111',
          depsHash: 'dddd111111111111',
        }),
        [`${appRoot}/packages/bundle/bin/virtualism.mjs`]: '// v1',
      },
      httpResponses: {
        [DEFAULT_GITHUB_UPDATE_MANIFEST_URL]: { ok: true, status: 200, text: badManifestJson },
      },
      onSpawnProcess: (command, args, controller) => {
        if (command === 'curl') {
          const outIdx = args.indexOf('-o');
          const outPath = outIdx >= 0 ? args[outIdx + 1] : undefined;
          if (outPath !== undefined) {
            env.binaryFiles.set(outPath, new TextEncoder().encode('tampered-corrupted-bytes'));
          }
          queueMicrotask(() => controller.emitExit({ code: 0, signal: null }));
        }
      },
    });
    const supervisor = createServiceSupervisor(
      env.adapter,
      createNodeRuntimeManager(env.adapter),
      createNetworkProber(env.adapter),
    );
    const updater = createAppUpdater(env.adapter, supervisor);
    const directSettings = {
      ...createDefaultSettings(appRoot, 'en-US'),
      proxyMode: 'direct' as const,
    };

    const checked = await updater.checkForUpdates(directSettings, { silent: false });
    expect(checked.kind).toBe('available');
    const failed = await updater.applyUpdate(directSettings);
    expect(failed.kind).toBe('error');
    if (failed.kind === 'error') {
      expect(failed.code).toBe('UPDATE_SHA256_MISMATCH');
    }
    expect(env.unlinked.some((p) => p.endsWith('virtualism-app-bad00000bad00000.tar.gz'))).toBe(
      true,
    );
    expect(env.files.has(`${dataDir}/${APP_RUNTIME_SUBDIR}/${BUNDLE_META_FILENAME}`)).toBe(false);

    // minLauncherVersion > LAUNCHER_VERSION opens external release page without downloading.
    const upgradeManifestJson = makeManifestJson({
      version: '0.3.0',
      minLauncherVersion: '0.3.0',
      bundleSha256: expectedSha,
      releasePageUrl: 'https://github.com/4t145/virtualism/releases/tag/v0.3.0',
    });
    const upgradeEnv = createMemoryHostAdapter({
      appRootDir: appRoot,
      dataDir,
      httpResponses: {
        [DEFAULT_GITHUB_UPDATE_MANIFEST_URL]: {
          ok: true,
          status: 200,
          text: upgradeManifestJson,
        },
      },
    });
    const upgradeSupervisor = createServiceSupervisor(
      upgradeEnv.adapter,
      createNodeRuntimeManager(upgradeEnv.adapter),
      createNetworkProber(upgradeEnv.adapter),
    );
    const upgradeUpdater = createAppUpdater(upgradeEnv.adapter, upgradeSupervisor);
    const upgradeChecked = await upgradeUpdater.checkForUpdates(directSettings, { silent: false });
    expect(upgradeChecked).toMatchObject({
      kind: 'available',
      requiresLauncherUpgrade: true,
    });
    await upgradeUpdater.applyUpdate(directSettings);
    expect(upgradeEnv.openedUrls).toEqual([
      'https://github.com/4t145/virtualism/releases/tag/v0.3.0',
    ]);
    expect(upgradeEnv.spawned).toHaveLength(0);

    supervisor.dispose();
    upgradeSupervisor.dispose();
  });

  test('UI keeps Home uncluttered on silent 404, renders sleek Home pill on update, and applies 1-click hot-update', async () => {
    const bundleContent = 'virtualism-ui-update-bundle-v0.2.0';
    const bundleSha256 = computeSha256Hex(new TextEncoder().encode(bundleContent));
    const localMetaJson = JSON.stringify({
      schemaVersion: 1,
      version: '0.1.0',
      buildId: '1111111111111111',
      depsHash: 'dddd111111111111',
    });
    const manifestJson = makeManifestJson({
      version: '0.2.0',
      buildId: '2222222222222222',
      depsHash: 'dddd111111111111',
      bundleSha256,
    });

    // Offline / 404 startup renders ZERO update elements on Home, while manual check in Settings reports error.
    const quietApp = await open('./App.tsx', {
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
          localBundleMetaJson: localMetaJson,
        },
      },
    });
    await quietApp.waitFor('text:启动服务');
    expect(quietApp.shows('id:home-update-available-bar')).toBe(false);
    expect(quietApp.shows('id:home-update-error-pill')).toBe(false);
    expect(quietApp.shows('id:btn-open-logs')).toBe(false);

    await quietApp.press('id:btn-open-settings');
    await quietApp.waitFor('id:btn-check-updates');
    await quietApp.press('id:btn-check-updates');
    await quietApp.waitFor('id:update-status-text');
    expect(quietApp.texts().some((line) => line.includes('UPDATE_MANIFEST_FETCH_FAILED'))).toBe(
      true,
    );

    // Available hot-update displays compact Home pill and applies cleanly on 1-click.
    const updateApp = await open('./App.tsx', {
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
          localBundleMetaJson: localMetaJson,
          updateManifestJson: manifestJson,
          updateBundleContent: bundleContent,
        },
      },
    });
    await updateApp.waitFor('id:home-update-available-bar');
    expect(updateApp.texts()).toContain('发现新版本 v0.2.0');
    expect(updateApp.texts()).toContain('一键更新');

    // Check Settings section displays version/build + update manifest URL validation & save.
    await updateApp.press('id:btn-open-settings');
    await updateApp.waitFor('text:版本与自动更新');
    expect(updateApp.texts()).toContain('启动器 v0.1.0 · 应用包 v0.1.0（1111111111111111）');
    await updateApp.type('id:input-update-manifest-url', 'ftp://bad-manifest');
    await updateApp.press('id:btn-save-settings');
    await updateApp.waitFor('id:config-error-banner');
    expect(updateApp.texts()).toContain('更新清单地址必须为有效的 http:// 或 https:// 链接');

    await updateApp.clear('id:input-update-manifest-url');
    await updateApp.type(
      'id:input-update-manifest-url',
      'https://mirror.example.com/virtualism-update-manifest.json',
    );
    await updateApp.press('id:btn-save-settings');
    await updateApp.waitFor('id:config-notice-banner');
    expect(JSON.parse(updateApp.storage()[SETTINGS_STORAGE_KEY] ?? '{}')).toMatchObject({
      updateManifestUrl: 'https://mirror.example.com/virtualism-update-manifest.json',
    });

    // Return to Home, click 一键更新, and verify green confirmation notice appears.
    await updateApp.press('id:btn-back-home');
    await updateApp.waitFor('id:btn-apply-update');
    await updateApp.press('id:btn-apply-update');
    await updateApp.waitFor('id:home-update-done-pill');
    expect(updateApp.texts()).toContain('已更新至 v0.2.0');

    // Launcher upgrade required shows 下载新版启动器 and opens release page.
    const launcherUpgradeManifestJson = makeManifestJson({
      version: '0.3.0',
      minLauncherVersion: '0.3.0',
      bundleSha256,
      releasePageUrl: 'https://github.com/4t145/virtualism/releases/tag/v0.3.0',
    });
    const upgradeApp = await open('./App.tsx', {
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
          localBundleMetaJson: localMetaJson,
          updateManifestJson: launcherUpgradeManifestJson,
        },
      },
    });
    await upgradeApp.waitFor('id:home-update-available-bar');
    expect(upgradeApp.texts()).toContain('发现新版本 v0.3.0');
    expect(upgradeApp.texts()).toContain('下载新版启动器');
    await upgradeApp.press('id:btn-apply-update');
    expect(upgradeApp.openedUrls()).toEqual([
      'https://github.com/4t145/virtualism/releases/tag/v0.3.0',
    ]);
  });
});
