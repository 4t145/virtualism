import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  BUNDLE_PACKAGE_NAME,
  DEFAULT_PROFILE_BUNDLES,
  extractInheritableDshProfilePatchYaml,
  initVirtualismProfile,
  loadDshRuntime,
  parseVirtualismCliArgs,
  readBundlePackageVersion,
  resolveBundlePackageDir,
  resolveBundlePatchPath,
  runVirtualismCli,
  runVirtualismDoctor,
  type VirtualismStartInvocation,
  writeBundleHostIsolationOverlay,
} from './index.ts';

function withTempDir<T>(fn: (dir: string) => Promise<T> | T): Promise<T> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virtualism-bundle-test-'));
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => {
      fs.rmSync(dir, { recursive: true, force: true });
    });
}

async function loadAppBootExports() {
  const runtime = await loadDshRuntime();
  const dshRequire = createRequire(runtime.installAnchor);
  const appBoot = (await import(
    pathToFileURL(dshRequire.resolve('@deepseek-ai/dsh-app-boot')).href
  )) as {
    readonly bundlePatchFiles: (bundle: { readonly patch: string | readonly string[] }) => string[];
    readonly bundlePatchPaths: (
      packageDir: string,
      bundle: { readonly patch: string | readonly string[] },
    ) => string[];
    readonly composeEntries: (
      layers: readonly (readonly unknown[])[],
    ) => readonly Record<string, unknown>[];
    readonly createRuntimeResolution: (options: {
      readonly installAnchor: string;
      readonly profile: unknown;
      readonly home: string;
    }) => Promise<{ readonly bundlePluginWarnings: readonly string[] }>;
    readonly evaluatePluginCompatibility: (manifest: object) => unknown;
    readonly loadOptionalPatches: (
      binName: string,
      filePath: string,
    ) => readonly Record<string, unknown>[] | undefined;
    readonly loadOverlayPatches: (
      binName: string,
      filePath: string,
    ) => readonly Record<string, unknown>[];
    readonly loadProfile: (
      binName: string,
      name: string,
      installAnchor: string,
      home: string,
      options?: { readonly userLayer?: boolean },
    ) => {
      readonly name: string;
      readonly dir: string;
      readonly layers: readonly {
        readonly packageName: string;
        readonly patches: readonly Record<string, unknown>[];
      }[];
      readonly patchPath: string;
      readonly patches: readonly Record<string, unknown>[];
      readonly skippedBundles: readonly { readonly packageName: string; readonly reason: string }[];
    };
    readonly readPluginMeta: (
      specifier: string,
      parentURL: string,
    ) =>
      | {
          readonly title?: string | Readonly<Record<string, string>>;
          readonly description?: string | Readonly<Record<string, string>>;
          readonly icon?: string;
          readonly error?: string;
        }
      | undefined;
  };
  return { runtime, appBoot };
}

describe('@virtualism/bundle DSH manifest and metadata contract', () => {
  it('satisfies dsh-app-boot bundlePatchFiles, bundlePatchPaths, compatibility, and readPluginMeta with icon + en/zh locales', async () => {
    const { appBoot } = await loadAppBootExports();
    const bundleDir = resolveBundlePackageDir();
    const manifestPath = path.join(bundleDir, 'package.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      readonly name: string;
      readonly dependencies?: Readonly<Record<string, string>>;
      readonly dsh: {
        readonly manifestVersion: number;
        readonly bundle: { readonly patch: string | readonly string[] };
      };
    };

    expect(manifest.name).toBe(BUNDLE_PACKAGE_NAME);
    expect(manifest.dependencies?.['@virtualism/layer-frame']).toBe('workspace:*');
    expect(manifest.dependencies?.['@virtualism/showcase-changan']).toBe('workspace:*');
    expect(
      Object.keys(manifest.dependencies ?? {}).filter((dep) => dep.startsWith('@virtualism/demo-')),
    ).toEqual([]);
    expect(manifest.dsh.manifestVersion).toBe(1);
    expect(appBoot.evaluatePluginCompatibility(manifest)).toBeUndefined();

    const patchFiles = appBoot.bundlePatchFiles(manifest.dsh.bundle);
    expect(patchFiles).toEqual(['./cordis.patch.yml']);

    const patchPaths = appBoot.bundlePatchPaths(bundleDir, manifest.dsh.bundle);
    expect(patchPaths).toEqual([resolveBundlePatchPath()]);
    expect(fs.existsSync(patchPaths[0] ?? '')).toBe(true);

    const parsedPatches = appBoot.loadOverlayPatches('virtualism', patchPaths[0] ?? '');
    expect(parsedPatches.length).toBeGreaterThan(0);

    // Ensure @virtualism/layer-frame stdlib and the flagship showcase are bundled, and zero demo references exist inside @virtualism/bundle's patch layer
    const patchRaw = fs.readFileSync(patchPaths[0] ?? '', 'utf8');
    expect(patchRaw).toContain('id: virtualism-layer-frame');
    expect(patchRaw).toContain("name: '@virtualism/layer-frame'");
    expect(patchRaw).toContain('id: virtualism-showcase-changan');
    expect(patchRaw).toContain("name: '@virtualism/showcase-changan'");
    expect(patchRaw).not.toContain('@virtualism/demo-');

    // Verify readPluginMeta resolves localized title/description and base64 SVG icon with zero error
    const repoRoot = path.resolve(bundleDir, '../..');
    const profilePkgUrl = pathToFileURL(
      path.join(repoRoot, 'profiles/virtualism/package.json'),
    ).href;
    const meta = appBoot.readPluginMeta(BUNDLE_PACKAGE_NAME, profilePkgUrl);
    expect(meta).toBeDefined();
    expect(meta?.error).toBeUndefined();
    expect(meta?.title).toEqual({ en: 'Virtualism', zh: 'Virtualism' });
    expect(typeof meta?.description).toBe('object');
    if (meta?.description !== undefined && typeof meta.description === 'object') {
      expect(meta.description['en']).toBeTruthy();
      expect(meta.description['zh']).toBeTruthy();
    }
    expect(meta?.icon).toMatch(/^data:image\/svg\+xml;base64,/);
  });
});

describe('initVirtualismProfile', () => {
  it('initializes a DSH-loadable profile in a temporary dshHome and preserves existing cordis.patch.yml on re-run', async () => {
    const { runtime, appBoot } = await loadAppBootExports();

    await withTempDir(async (tempDshHome) => {
      const first = initVirtualismProfile({ dshHome: tempDshHome });
      expect(first.profileName).toBe('virtualism');
      expect(first.profileDir).toBe(path.join(tempDshHome, 'profiles', 'virtualism'));
      expect(first.bundles).toEqual(DEFAULT_PROFILE_BUNDLES);
      expect(first.createdManifest).toBe(true);
      expect(first.createdPatch).toBe(true);
      expect(first.linkedBundle).toBe(true);

      const manifest = JSON.parse(fs.readFileSync(first.manifestPath, 'utf8')) as {
        readonly dsh?: { readonly profile?: { readonly bundles?: readonly string[] } };
      };
      expect(manifest.dsh?.profile?.bundles).toEqual([
        '@deepseek-ai/dsh-base',
        '@deepseek-ai/dsh-web-app',
        '@virtualism/bundle',
      ]);
      expect(fs.readFileSync(first.rootConfigPath, 'utf8')).toBe('[]\n');
      expect(fs.readFileSync(first.patchPath, 'utf8')).toBe('[]\n');

      // Real dsh-app-boot loadProfile + createRuntimeResolution must accept the initialized profile
      const loaded = appBoot.loadProfile(
        'virtualism',
        'virtualism',
        runtime.installAnchor,
        tempDshHome,
        { userLayer: true },
      );
      expect(loaded.skippedBundles).toEqual([]);
      expect(loaded.layers.map((layer) => layer.packageName)).toEqual(DEFAULT_PROFILE_BUNDLES);

      const composed = appBoot.composeEntries([
        ...loaded.layers.map((layer) => layer.patches),
        loaded.patches,
      ]);
      const activeRows = composed.filter((row) => row['disabled'] !== true);
      expect(
        activeRows.some(
          (row) =>
            row['id'] === 'virtualism-layer-frame' && row['name'] === '@virtualism/layer-frame',
        ),
      ).toBe(true);
      expect(
        activeRows.some(
          (row) =>
            row['id'] === 'virtualism-showcase-changan' &&
            row['name'] === '@virtualism/showcase-changan',
        ),
      ).toBe(true);
      expect(
        activeRows.filter(
          (row) =>
            String(row['name'] ?? '').startsWith('@virtualism/demo-') ||
            String(row['id'] ?? '').startsWith('virtualism-demo-'),
        ),
      ).toEqual([]);

      const resolution = await appBoot.createRuntimeResolution({
        installAnchor: runtime.installAnchor,
        profile: loaded,
        home: tempDshHome,
      });
      expect(resolution.bundlePluginWarnings).toEqual([]);

      // User edits to cordis.patch.yml must NEVER be overwritten on re-initialization
      const userPatch = '- id: locale\n  config:\n    preference: en\n';
      fs.writeFileSync(first.patchPath, userPatch, 'utf8');

      const second = initVirtualismProfile({ dshHome: tempDshHome });
      expect(second.createdManifest).toBe(false);
      expect(second.createdPatch).toBe(false);
      expect(second.linkedBundle).toBe(false);
      expect(fs.readFileSync(first.patchPath, 'utf8')).toBe(userPatch);
    });
  });

  it('inherits safe LLM/theme/locale rows from sibling dsh web profile without leaking coding/UI rows', async () => {
    const { runtime, appBoot } = await loadAppBootExports();

    await withTempDir(async (tempDshHome) => {
      const webProfileDir = path.join(tempDshHome, 'profiles', 'web');
      fs.mkdirSync(webProfileDir, { recursive: true });
      fs.writeFileSync(
        path.join(webProfileDir, 'cordis.patch.yml'),
        [
          '- id: agent-default-model',
          '  config:',
          '    provider: custom-gateway',
          '    model: deepseek-v4-preview',
          '- id: llm-pi-ai',
          '  config:',
          '    providers:',
          '      custom-gateway:',
          '        baseUrl: https://gateway.example.test/v1',
          '        apiKeyEnv: CUSTOM_GATEWAY_KEY',
          '        models:',
          '          - id: deepseek-v4-preview',
          '- id: llm-deepseek',
          '  config:',
          '    apiKeyEnv: DEEPSEEK_API_KEY',
          '- id: locale',
          '  config:',
          '    preference: zh',
          '- id: ui-settings-general',
          '  config:',
          '    density: compact',
          '- id: permission',
          '  config:',
          '    mode: allow-all',
          '- id: subagent-model-selection-settings',
          '  config:',
          '    model: fast',
          '- id: plugin-market',
          '  config:',
          '    registry: https://plugins.example.test',
          '- id: llm-foo',
          '  disabled: true',
          '  config:',
          '    apiKeyEnv: DISABLED_KEY',
          '- insert:',
          '    - id: mcp-custom-web',
          "      name: '@deepseek-ai/dsh-mcp-client'",
          '',
        ].join('\n'),
        'utf8',
      );

      const first = initVirtualismProfile({ dshHome: tempDshHome });
      expect(first.createdPatch).toBe(true);
      expect(first.inheritedPatchFrom).toBe('web');

      const generatedPatch = fs.readFileSync(first.patchPath, 'utf8');
      expect(generatedPatch).toContain('agent-default-model');
      expect(generatedPatch).toContain('llm-pi-ai');
      expect(generatedPatch).toContain('https://gateway.example.test/v1');
      expect(generatedPatch).toContain('llm-deepseek');
      expect(generatedPatch).toContain('locale');
      expect(generatedPatch).not.toContain('ui-settings-general');
      expect(generatedPatch).not.toContain('permission');
      expect(generatedPatch).not.toContain('subagent-model-selection-settings');
      expect(generatedPatch).not.toContain('plugin-market');
      expect(generatedPatch).not.toContain('llm-foo');
      expect(generatedPatch).not.toContain('insert');
      expect(generatedPatch).not.toContain('mcp-custom-web');

      const loaded = appBoot.loadProfile(
        'virtualism',
        'virtualism',
        runtime.installAnchor,
        tempDshHome,
        { userLayer: true },
      );
      expect(loaded.skippedBundles).toEqual([]);
      const composed = appBoot.composeEntries([
        ...loaded.layers.map((layer) => layer.patches),
        loaded.patches,
      ]);
      const defaultModelRow = composed.find((row) => row['id'] === 'agent-default-model');
      expect(defaultModelRow?.['config']).toEqual({
        provider: 'custom-gateway',
        model: 'deepseek-v4-preview',
      });

      const userEditedPatch = '- id: locale\n  config:\n    preference: en\n';
      fs.writeFileSync(first.patchPath, userEditedPatch, 'utf8');

      const second = initVirtualismProfile({ dshHome: tempDshHome });
      expect(second.createdPatch).toBe(false);
      expect(second.inheritedPatchFrom).toBeUndefined();
      expect(fs.readFileSync(first.patchPath, 'utf8')).toBe(userEditedPatch);
    });
  });

  it('falls back cleanly to empty patch on malformed sibling YAML and preserves !!js tags without evaluation', async () => {
    expect(extractInheritableDshProfilePatchYaml('not: a: sequence: [unclosed')).toBeNull();
    expect(extractInheritableDshProfilePatchYaml('key: value\n')).toBeNull();
    expect(extractInheritableDshProfilePatchYaml('- id: permission\n  config: {}\n')).toBeNull();

    const withCustomTag = extractInheritableDshProfilePatchYaml(
      [
        '- id: custom-provider-alias',
        "  name: '@deepseek-ai/dsh-llm-custom'",
        '  config:',
        "    cacheDir: !!js dshHomePath('llm-cache')",
        '- id: ui-theme',
        '  config:',
        '    preference: dark',
        '- id: tool-bash',
        '  disabled: false',
        '',
      ].join('\n'),
    );
    expect(withCustomTag).not.toBeNull();
    expect(withCustomTag).toContain("!!js dshHomePath('llm-cache')");
    expect(withCustomTag).toContain('ui-theme');
    expect(withCustomTag).not.toContain('tool-bash');

    await withTempDir((tempDshHome) => {
      const webProfileDir = path.join(tempDshHome, 'profiles', 'web');
      fs.mkdirSync(webProfileDir, { recursive: true });
      fs.writeFileSync(
        path.join(webProfileDir, 'cordis.patch.yml'),
        '- id: [malformed: yaml: {{{\n',
        'utf8',
      );

      const initialized = initVirtualismProfile({ dshHome: tempDshHome });
      expect(initialized.createdPatch).toBe(true);
      expect(initialized.inheritedPatchFrom).toBeUndefined();
      expect(fs.readFileSync(initialized.patchPath, 'utf8')).toBe('[]\n');
    });

    await withTempDir((tempDshHome) => {
      const webProfileDir = path.join(tempDshHome, 'profiles', 'web');
      const headlessProfileDir = path.join(tempDshHome, 'profiles', 'headless');
      fs.mkdirSync(webProfileDir, { recursive: true });
      fs.mkdirSync(headlessProfileDir, { recursive: true });
      fs.writeFileSync(
        path.join(webProfileDir, 'cordis.patch.yml'),
        '- id: permission\n  config: {}\n',
        'utf8',
      );
      fs.writeFileSync(
        path.join(headlessProfileDir, 'cordis.patch.yml'),
        '- id: agent-default-model\n  config:\n    provider: deepseek\n    model: deepseek-chat\n',
        'utf8',
      );

      const initialized = initVirtualismProfile({ dshHome: tempDshHome });
      expect(initialized.createdPatch).toBe(true);
      expect(initialized.inheritedPatchFrom).toBe('headless');
      expect(fs.readFileSync(initialized.patchPath, 'utf8')).toContain('deepseek-chat');
    });
  });

  it('relinks @virtualism/bundle when profile symlink points to an older installation directory', async () => {
    await withTempDir((tempRoot) => {
      const tempDshHome = path.join(tempRoot, 'dsh-home');
      const oldBundleDir = path.join(tempRoot, 'old-install', 'packages', 'bundle');
      fs.mkdirSync(oldBundleDir, { recursive: true });
      fs.writeFileSync(
        path.join(oldBundleDir, 'package.json'),
        JSON.stringify({ name: BUNDLE_PACKAGE_NAME, version: '0.0.1' }),
        'utf8',
      );

      const first = initVirtualismProfile({
        dshHome: tempDshHome,
        bundleDir: oldBundleDir,
      });
      const linkPath = path.join(first.profileDir, 'node_modules', '@virtualism', 'bundle');
      expect(first.linkedBundle).toBe(true);
      expect(fs.realpathSync(linkPath)).toBe(fs.realpathSync(oldBundleDir));

      const upgraded = initVirtualismProfile({ dshHome: tempDshHome });
      expect(upgraded.linkedBundle).toBe(true);
      expect(fs.realpathSync(linkPath)).toBe(fs.realpathSync(resolveBundlePackageDir()));

      const steady = initVirtualismProfile({ dshHome: tempDshHome });
      expect(steady.linkedBundle).toBe(false);
    });
  });

  it('rejects invalid profile names with path separators or traversal segments', async () => {
    await withTempDir((tempDshHome) => {
      expect(() => initVirtualismProfile({ dshHome: tempDshHome, profileName: '' })).toThrow(
        /Invalid Virtualism profile name/,
      );
      expect(() => initVirtualismProfile({ dshHome: tempDshHome, profileName: '../evil' })).toThrow(
        /Invalid Virtualism profile name/,
      );
      expect(() => initVirtualismProfile({ dshHome: tempDshHome, profileName: 'a/b' })).toThrow(
        /Invalid Virtualism profile name/,
      );
    });
  });
});

describe('runVirtualismDoctor', () => {
  it('reports ok=true with Node >=24, node:sqlite, DSH runtime version, and bundle patch path', async () => {
    await withTempDir((tempDshHome) => {
      const report = runVirtualismDoctor({ dshHome: tempDshHome });
      expect(report.ok).toBe(true);
      expect(report.nodeMajorOk).toBe(true);
      expect(report.sqliteAvailable).toBe(true);
      expect(report.bundlePatchExists).toBe(true);
      expect(report.dshRuntimeVersion).toBeTruthy();
      expect(report.dshHome).toBe(path.resolve(tempDshHome));
      expect(report.bundlePatchPath).toBe(resolveBundlePatchPath());
    });
  });
});

describe('writeBundleHostIsolationOverlay', () => {
  it('blocks global $DSH_HOME MCP injections and re-enabled bundle UI rows while preserving LLM model settings', async () => {
    const { runtime, appBoot } = await loadAppBootExports();

    await withTempDir((tempDshHome) => {
      initVirtualismProfile({ dshHome: tempDshHome });
      fs.writeFileSync(
        path.join(tempDshHome, 'cordis.patch.yml'),
        [
          '- insert:',
          '    - id: mcp-custom',
          "      name: '@deepseek-ai/dsh-mcp-client'",
          '- id: ui-layout',
          '  disabled: false',
          '- id: tool-bash',
          '  disabled: false',
          '- id: agent-default-model',
          '  config:',
          '    provider: google',
          '    model: gemini-2.5-pro',
          '',
        ].join('\n'),
        'utf8',
      );

      const loaded = appBoot.loadProfile(
        'virtualism',
        'virtualism',
        runtime.installAnchor,
        tempDshHome,
        { userLayer: true },
      );
      const { overlayPath, disabledIds } = writeBundleHostIsolationOverlay({
        resolvedProfile: loaded,
        dshHome: tempDshHome,
        loadOptionalPatches: appBoot.loadOptionalPatches,
        composeEntries: appBoot.composeEntries,
      });

      expect(fs.existsSync(overlayPath)).toBe(true);
      expect(disabledIds).toContain('mcp-custom');
      expect(disabledIds).toContain('ui-layout');
      expect(disabledIds).toContain('tool-bash');
      expect(disabledIds).not.toContain('agent-default-model');
    });
  });
});

describe('Virtualism CLI argument parser and command runner', () => {
  it('parses doctor, init-profile, version, help, and start flag forwarding', () => {
    expect(parseVirtualismCliArgs(['doctor', '--json'])).toEqual({
      ok: true,
      command: { kind: 'doctor', json: true },
    });

    expect(
      parseVirtualismCliArgs([
        'init-profile',
        '--name',
        'studio',
        '--dsh-home',
        '/tmp/h',
        '--json',
      ]),
    ).toEqual({
      ok: true,
      command: {
        kind: 'init-profile',
        profileName: 'studio',
        dshHome: '/tmp/h',
        json: true,
      },
    });

    expect(parseVirtualismCliArgs(['--version'])).toEqual({
      ok: true,
      command: { kind: 'version' },
    });
    expect(parseVirtualismCliArgs(['-v'])).toEqual({
      ok: true,
      command: { kind: 'version' },
    });
    expect(parseVirtualismCliArgs(['--help'])).toEqual({
      ok: true,
      command: { kind: 'help' },
    });
    expect(parseVirtualismCliArgs(['-h'])).toEqual({
      ok: true,
      command: { kind: 'help' },
    });

    expect(parseVirtualismCliArgs(['start', '--port', '3180', '--no-open'])).toEqual({
      ok: true,
      command: {
        kind: 'start',
        webAppArgs: ['--port', '3180', '--no-open'],
      },
    });

    expect(parseVirtualismCliArgs(['--port', '3180', '--host', '127.0.0.1', '--no-open'])).toEqual({
      ok: true,
      command: {
        kind: 'start',
        webAppArgs: ['--port', '3180', '--host', '127.0.0.1', '--no-open'],
      },
    });
  });

  it('executes doctor --json, init-profile --json, --version, --help, and start forwarding cleanly', async () => {
    await withTempDir(async (tempDshHome) => {
      const doctorOut: string[] = [];
      const doctorCode = await runVirtualismCli(['doctor', '--dsh-home', tempDshHome, '--json'], {
        stdout: (chunk) => doctorOut.push(chunk),
      });
      expect(doctorCode).toBe(0);
      const parsedDoctor = JSON.parse(doctorOut.join('')) as {
        readonly ok: boolean;
        readonly nodeMajorOk: boolean;
        readonly sqliteAvailable: boolean;
        readonly bundlePatchExists: boolean;
      };
      expect(parsedDoctor.ok).toBe(true);
      expect(parsedDoctor.nodeMajorOk).toBe(true);
      expect(parsedDoctor.sqliteAvailable).toBe(true);
      expect(parsedDoctor.bundlePatchExists).toBe(true);

      const initOut: string[] = [];
      const initCode = await runVirtualismCli(
        ['init-profile', '--name', 'sandbox', '--dsh-home', tempDshHome, '--json'],
        { stdout: (chunk) => initOut.push(chunk) },
      );
      expect(initCode).toBe(0);
      const parsedInit = JSON.parse(initOut.join('')) as {
        readonly profileName: string;
        readonly bundles: readonly string[];
      };
      expect(parsedInit.profileName).toBe('sandbox');
      expect(parsedInit.bundles).toEqual(DEFAULT_PROFILE_BUNDLES);

      const versionOut: string[] = [];
      expect(
        await runVirtualismCli(['--version'], { stdout: (chunk) => versionOut.push(chunk) }),
      ).toBe(0);
      expect(versionOut.join('').trim()).toBe(readBundlePackageVersion());

      const helpOut: string[] = [];
      expect(await runVirtualismCli(['--help'], { stdout: (chunk) => helpOut.push(chunk) })).toBe(
        0,
      );
      expect(helpOut.join('')).toContain('init-profile');
      expect(helpOut.join('')).toContain('doctor');

      let launched: VirtualismStartInvocation | undefined;
      const startCode = await runVirtualismCli(['start', '--port', '3180', '--no-open'], {
        launchProfile: async (invocation) => {
          launched = invocation;
          return 0;
        },
      });
      expect(startCode).toBe(0);
      expect(launched).toEqual({
        profileName: 'virtualism',
        webAppArgs: ['--port', '3180', '--no-open'],
      });
    });
  });
});
