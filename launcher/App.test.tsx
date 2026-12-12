import { describe, expect, open, test } from 'nsh/test';
import {
  type CommandRunOutput,
  createFakeProcessHandle,
  type FakeProcessController,
  findVirtualismRootFromSeeds,
  type HttpTextResponse,
  LauncherDomainError,
  type LauncherHostAdapter,
  type ProcessHandle,
  resolveGrantedCommandInvocation,
} from './src/model/host-adapter';
import { createLauncherStore } from './src/model/launcher-store';
import {
  createNodeRuntimeManager,
  extractExpectedSha256,
  formatNodeArchiveFilename,
  isSupportedNodeVersion,
  parseComputedSha256Output,
  parseNodeSemver,
  resolveNodeDistTarget,
  selectLatestNode24Release,
} from './src/model/node-runtime';
import {
  buildLaunchArgs,
  createServiceSupervisor,
  extractAnnouncedEntryUrl,
  MAX_LOG_LINES,
} from './src/model/service-supervisor';
import {
  createDefaultSettings,
  parsePersistedSettings,
  SETTINGS_STORAGE_KEY,
  validateSettingsDraft,
} from './src/model/settings';

interface MemoryHostOptions {
  readonly platform?: string;
  readonly arch?: string;
  readonly dataDir?: string | null;
  readonly appRootDir?: string;
  readonly discoveredAppRootDir?: string;
  readonly initialFiles?: Readonly<Record<string, string>>;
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
  readonly unlinked: string[];
  readonly spawned: Array<{ readonly command: string; readonly args: readonly string[] }>;
  readonly openedUrls: string[];
  readonly copiedTexts: string[];
  readonly storage: Map<string, string>;
} {
  const platformName = options.platform ?? 'linux';
  const archName = options.arch ?? 'x86_64';
  const dataDirPath = options.dataDir !== undefined ? options.dataDir : '/mock/data';
  const appRootDir = options.appRootDir ?? '/mock/app';
  const discoveredAppRootDir = options.discoveredAppRootDir ?? appRootDir;

  const files = new Map<string, string>(Object.entries(options.initialFiles ?? {}));
  const dirs = new Set<string>();
  if (dataDirPath !== null && dataDirPath.length > 0) {
    dirs.add(dataDirPath);
  }
  if (appRootDir.length > 0) {
    dirs.add(appRootDir);
  }
  const unlinked: string[] = [];
  const spawned: Array<{ readonly command: string; readonly args: readonly string[] }> = [];
  const openedUrls: string[] = [];
  const copiedTexts: string[] = [];
  const storage = new Map<string, string>(Object.entries(options.initialStorage ?? {}));
  let nextPid = 9000;

  const joinPosix = (...segments: readonly string[]): string =>
    segments
      .filter((segment) => segment.length > 0)
      .join('/')
      .replace(/\/+/g, '/');

  const adapter: LauncherHostAdapter = {
    platform: () => platformName,
    arch: () => archName,
    dataDir: () => dataDirPath,
    homeDir: () => '/mock/home',
    env: () => undefined,
    defaultAppRootDir: () => appRootDir,
    discoverAppRootDir: async () => discoveredAppRootDir,
    pathJoin: (...segments) => joinPosix(...segments),
    pathDirname: (filePath) => {
      const idx = filePath.lastIndexOf('/');
      return idx <= 0 ? '/' : filePath.slice(0, idx);
    },
    fileExists: async (filePath) => files.has(filePath) || dirs.has(filePath),
    mkdir: async (dirPath) => {
      dirs.add(dirPath);
    },
    unlink: async (filePath) => {
      unlinked.push(filePath);
      files.delete(filePath);
    },
    readTextFile: async (filePath) => {
      const content = files.get(filePath);
      if (content === undefined) {
        throw new LauncherDomainError('ENOENT', `Not found: ${filePath}`);
      }
      return content;
    },
    writeTextFile: async (filePath, content) => {
      files.set(filePath, content);
    },
    readdir: async (dirPath) => {
      const prefix = dirPath.endsWith('/') ? dirPath : `${dirPath}/`;
      const names = new Set<string>();
      for (const filePath of files.keys()) {
        if (filePath.startsWith(prefix)) {
          const rest = filePath.slice(prefix.length);
          const first = rest.split('/')[0];
          if (first !== undefined && first.length > 0) {
            names.add(first);
          }
        }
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
    runCommand: async (command, args) => {
      if (options.onRunCommand !== undefined) {
        return await options.onRunCommand(command, args);
      }
      return { code: 1, signal: null, stdout: '', stderr: 'not stubbed' };
    },
    spawnProcess: (command, args, spawnOpts): ProcessHandle => {
      spawned.push({ command, args: [...args] });
      const pid = nextPid;
      nextPid += 1;
      const { handle, controller } = createFakeProcessHandle(
        pid,
        command,
        args,
        spawnOpts?.cwd,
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

  return { adapter, files, unlinked, spawned, openedUrls, copiedTexts, storage };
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
    expect(
      resolveGrantedCommandInvocation('windows', 'C:\\Program Files\\nodejs\\node.exe', [
        'script.mjs',
      ]),
    ).toEqual({
      command: 'cmd.exe',
      args: ['/d', '/c', 'C:\\Program Files\\nodejs\\node.exe', 'script.mjs'],
    });
    expect(resolveGrantedCommandInvocation('win32', 'cmd.exe', ['/c', 'echo'])).toEqual({
      command: 'cmd.exe',
      args: ['/c', 'echo'],
    });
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
    const invalidHost = validateSettingsDraft({
      host: 'bad host',
      portText: '3180',
      autoOpenBrowser: true,
      nodeMode: 'auto',
      publicUrl: '',
      appRootDir: '/app',
      locale: 'en-US',
    });
    expect(invalidHost).toEqual({ ok: false, errorCode: 'INVALID_HOST' });

    const invalidPort = validateSettingsDraft({
      host: '127.0.0.1',
      portText: '70000',
      autoOpenBrowser: true,
      nodeMode: 'auto',
      publicUrl: '',
      appRootDir: '/app',
      locale: 'en-US',
    });
    expect(invalidPort).toEqual({ ok: false, errorCode: 'INVALID_PORT' });

    const invalidUrl = validateSettingsDraft({
      host: '127.0.0.1',
      portText: '3180',
      autoOpenBrowser: true,
      nodeMode: 'auto',
      publicUrl: 'ftp://example.com',
      appRootDir: '/app',
      locale: 'en-US',
    });
    expect(invalidUrl).toEqual({ ok: false, errorCode: 'INVALID_PUBLIC_URL' });

    const defaults = createDefaultSettings('/default/app', 'zh-CN');
    expect(parsePersistedSettings('{not valid json', defaults)).toEqual(defaults);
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
      expect(result.code).toBe('SHA256_MISMATCH');
    }
    expect(env.unlinked).toContain(expectedArchivePath);
  });

  test('supervisor bounds logs at 300 lines and falls back to scripts/start-web.mjs', async () => {
    let spawnedProc: FakeProcessController | null = null;
    const env = createMemoryHostAdapter({
      initialFiles: {
        '/mock/app/scripts/start-web.mjs': '// fallback entry',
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
    const supervisor = createServiceSupervisor(env.adapter, runtimeManager);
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
    expect(homeTexts).not.toContain('复制地址');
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
