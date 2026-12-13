import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';
import {
  ALLOWED_HOST_TOOL_INFRA_PACKAGES as RUNTIME_ALLOWED_HOST_TOOL_INFRA_PACKAGES,
  isIsolatedHostToolPluginName as runtimeIsIsolatedHostToolPluginName,
  VIRTUALISM_ISOLATED_HOST_ENTRY_IDS,
} from '../packages/state-mechanics/src/index.ts';
import {
  buildAllClientBundles,
  buildClientBundle,
  scopeCompiledCss,
} from '../scripts/build-client-bundle.mjs';
import {
  isIsolatedHostToolPluginName,
  ALLOWED_HOST_TOOL_INFRA_PACKAGES as SCRIPT_ALLOWED_HOST_TOOL_INFRA_PACKAGES,
  writeHostIsolationOverlay,
} from '../scripts/isolate-host-tools.mjs';
import {
  checkCoreDemoIsolation,
  checkFsdLayers,
  checkNestedBarrels,
  checkNoHardcodedColors,
  checkNoHardcodedUiCopy,
  verifyArchitecture,
} from '../scripts/verify-architecture.mjs';

function withTempDir<T>(fn: (dir: string) => Promise<T> | T): Promise<T> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'virtualism-gates-'));
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => {
      fs.rmSync(dir, { recursive: true, force: true });
    });
}

function writeFile(root: string, relPath: string, content: string): void {
  const full = path.join(root, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
}

describe('static architecture gate (scripts/verify-architecture.mjs)', () => {
  it('passes cleanly on the real Virtualism repository', () => {
    const repoRoot = path.resolve(import.meta.dirname, '..');
    expect(verifyArchitecture(repoRoot)).toEqual([]);
  });

  it('Rule 1: rejects nested index.ts / index.tsx barrels while allowing top-level src/index.ts', async () => {
    await withTempDir((root) => {
      writeFile(root, 'packages/demo/src/index.ts', 'export const ok = 1;\n');
      writeFile(root, 'demos/sample/src/index.ts', 'export const ok = 2;\n');
      writeFile(root, 'demos/sample/src/client.ts', 'export const ok = 3;\n');
      writeFile(root, 'packages/demo/src/sub/index.ts', 'export const bad = 1;\n');
      writeFile(root, 'apps/web/src/shared/ui/index.tsx', 'export const bad = 2;\n');
      writeFile(root, 'demos/sample/src/client/index.ts', 'export const bad = 3;\n');

      const violations = checkNestedBarrels(root);
      expect(violations).toHaveLength(3);
      expect(violations.map((v) => v.file).sort()).toEqual([
        'apps/web/src/shared/ui/index.tsx',
        'demos/sample/src/client/index.ts',
        'packages/demo/src/sub/index.ts',
      ]);
    });
  });

  it('Rule 2: enforces FSD unidirectional hierarchy and cross-slice isolation', async () => {
    await withTempDir((root) => {
      // Valid: downward import, same-slice internal import, entity @x type-only cross-ref
      writeFile(
        root,
        'apps/web/src/features/send-turn.ts',
        "import { ctrl } from './send-turn/model/controller.ts';\nimport { turn } from '../entities/narrative-turn.ts';\nexport { ctrl, turn };\n",
      );
      writeFile(
        root,
        'apps/web/src/entities/world-state.ts',
        "import type { TurnRef } from './narrative-turn/@x/world-state.ts';\nexport type StateRef = TurnRef;\n",
      );

      // Invalid 1: upward import from shared -> pages (.ftl)
      writeFile(
        root,
        'apps/web/src/shared/i18n/bundle-registry.ts',
        "import badFtl from '../../pages/library/i18n/en-US.ftl';\nexport const x = badFtl;\n",
      );
      // Invalid 2: same-layer cross-slice import features/branch -> features/send-turn
      writeFile(
        root,
        'apps/web/src/features/branch-nav.ts',
        "import { ctrl } from './send-turn.ts';\nexport const y = ctrl;\n",
      );
      // Invalid 3: runtime (non-type) import into entity @x
      writeFile(
        root,
        'apps/web/src/entities/character-card.ts',
        "import { runtimeVal } from './narrative-turn/@x/character-card.ts';\nexport const z = runtimeVal;\n",
      );

      const violations = checkFsdLayers(root);
      expect(violations.map((v) => v.rule).sort()).toEqual([
        'fsd-cross-slice',
        'fsd-cross-slice',
        'fsd-layer-direction',
      ]);
    });
  });

  it('Rule 3: bans hardcoded colors and raw Tailwind palette utilities outside theme CSS and tests', async () => {
    await withTempDir((root) => {
      // Allowed: themes/*.css, tests.tsx, and host SVG pack definitions under demos/*/src/pack/
      writeFile(
        root,
        'apps/web/src/app/styles/themes/obsidian.css',
        '[data-vt-theme="obsidian"] { --vt-surface-canvas: oklch(0.16 0.01 260); }\n',
      );
      writeFile(
        root,
        'apps/web/src/shared/theme/tests.tsx',
        'export const fixture = "#ff0000 bg-zinc-900";\n',
      );
      writeFile(
        root,
        'demos/sample/src/pack/avatar.ts',
        'export const svg = "<rect fill=\\"#112233\\" />";\n',
      );

      // Forbidden in non-theme CSS, apps/web TSX, and demos/*/src/client/**
      writeFile(root, 'apps/web/src/app/styles/tokens.css', '.bad { color: #123456; }\n');
      writeFile(
        root,
        'apps/web/src/widgets/bad-panel.tsx',
        [
          'export function BadPanel() {',
          '  const cls = "hover:bg-zinc-900 border-[#ff00aa]";',
          '  const css = "rgba(0, 0, 0, 0.5)";',
          '  return <div className={cls} data-x={css} />;',
          '}',
          '',
        ].join('\n'),
      );
      writeFile(
        root,
        'demos/sample/src/client/ui/bad-card.tsx',
        'export const bad = () => <div className="bg-amber-500" />;\n',
      );
      writeFile(root, 'demos/sample/src/client/styles.css', '.bad { color: #abcdef; }\n');

      const violations = checkNoHardcodedColors(root);
      expect(violations).toHaveLength(5);
      expect(violations.every((v) => v.rule === 'no-hardcoded-color')).toBe(true);
    });
  });

  it('Rule 4: bans hardcoded natural-language JSX copy while allowing Localized placeholders, symbols, and expressions', async () => {
    await withTempDir((root) => {
      // Valid TSX: no bare letters/CJK in JsxText or copy attrs
      writeFile(
        root,
        'apps/web/src/widgets/good.tsx',
        [
          'export function Good({ label }: { readonly label: string }) {',
          '  return (',
          '    <div>',
          '      <button type="button" aria-label={label}>×</button>',
          '      <span>1 / 3</span>',
          '    </div>',
          '  );',
          '}',
          '',
        ].join('\n'),
      );

      // Exempt test file
      writeFile(
        root,
        'apps/web/src/widgets/tests.tsx',
        'export const testEl = <button title="Test">Hello</button>;\n',
      );

      // Forbidden TSX in apps/web and demos/*/src
      writeFile(
        root,
        'apps/web/src/widgets/bad.tsx',
        [
          'export function Bad() {',
          '  return (',
          '    <div>',
          '      <span>硬编码中文</span>',
          '      <input placeholder="Type message here" aria-label={"Send button"} />',
          '    </div>',
          '  );',
          '}',
          '',
        ].join('\n'),
      );
      writeFile(
        root,
        'demos/sample/src/client/bad-demo.tsx',
        'export function BadDemo() { return <span>Untranslated Copy</span>; }\n',
      );

      const violations = checkNoHardcodedUiCopy(root);
      expect(violations).toHaveLength(4);
      expect(violations.every((v) => v.rule === 'no-hardcoded-ui-copy')).toBe(true);
    });
  });

  it('Rule 5: enforces strict one-way core/demo isolation across packages/* and apps/*', async () => {
    await withTempDir((root) => {
      // Allowed: clean core file and test file referencing demo fixtures
      writeFile(root, 'packages/assets/src/clean.ts', 'export const genericId = "custom-layer";\n');
      writeFile(
        root,
        'apps/web/src/app/tests.tsx',
        'export const fixture = "lin-wan-companion dnd_ability_check";\n',
      );

      // Forbidden: demo package import, relative demos/ path import, and hardcoded demo string literals
      writeFile(
        root,
        'packages/state-mechanics/src/bad-import.ts',
        "import { x } from '@virtualism/demo-dnd5e';\nexport const v = x;\n",
      );
      writeFile(
        root,
        'apps/web/src/pages/bad-demo-ref.tsx',
        [
          "import * as mod from '../../../demos/dnd5e/src/client.ts';",
          'export const id1 = "lin-wan-companion";',
          'export const id2 = "dnd_attack_roll";',
          'export const id3 = "plugin:dnd5e-crpg";',
          'export const m = mod;',
          '',
        ].join('\n'),
      );
      writeFile(
        root,
        'apps/web/src/entities/mechanic-roll/i18n/en-US.ftl',
        'bad-key = Reference to dnd-campaign-sunken-citadel\n',
      );

      const violations = checkCoreDemoIsolation(root);
      expect(violations).toHaveLength(6);
      expect(violations.every((v) => v.rule === 'core-demo-isolation')).toBe(true);
    });
  });
});

describe('dsh.client bundle builder (scripts/build-client-bundle.mjs)', () => {
  it('bundles Tailwind v4 CSS, .ftl resources, and externalized react/dsh imports into window.__ModuleLoader__.load format', async () => {
    const repoRoot = path.resolve(import.meta.dirname, '..');
    await withTempDir(async (root) => {
      fs.symlinkSync(path.join(repoRoot, 'node_modules'), path.join(root, 'node_modules'), 'dir');
      writeFile(
        root,
        'package.json',
        JSON.stringify({
          name: '@virtualism/test-client',
          type: 'module',
          dsh: { client: { platform: 'web' } },
        }),
      );
      writeFile(
        root,
        'src/styles/app.css',
        [
          '@import "tailwindcss";',
          '@theme inline { --color-surface-canvas: var(--vt-surface-canvas); }',
          '.tavern-root { display: flex; }',
          '',
        ].join('\n'),
      );
      writeFile(root, 'src/i18n/en-US.ftl', 'greeting = Welcome to the Tavern\n');
      writeFile(
        root,
        'src/client.ts',
        [
          "import './styles/app.css';",
          "import enUs from './i18n/en-US.ftl';",
          "import React from 'react';",
          "import * as cordis from '@deepseek-ai/cordis';",
          "import * as slots from '@deepseek-ai/dsh-client-ui-slots/client';",
          'export const name = "@virtualism/test-client";',
          'export const copy = enUs;',
          'export const className = "bg-surface-canvas flex gap-2";',
          'export const deps = [React, cordis, slots];',
          '',
        ].join('\n'),
      );

      const built = await buildClientBundle(root);
      expect(built.id).toBe('@virtualism/test-client');
      expect(built.stylesheetCount).toBe(1);

      const bundleCode = fs.readFileSync(built.outPath, 'utf8');
      const loadedManifests: Array<{
        readonly id: string;
        readonly factory: (req: (id: string) => unknown) => Record<string, unknown>;
        readonly meta?: () => {
          readonly stylesheets?: Readonly<Record<string, { readonly text: () => string }>>;
        };
      }> = [];

      const sandbox = {
        window: {
          __ModuleLoader__: {
            load(manifest: (typeof loadedManifests)[number]) {
              loadedManifests.push(manifest);
            },
          },
        },
      };
      vm.runInNewContext(bundleCode, sandbox);

      expect(loadedManifests).toHaveLength(1);
      const manifest = loadedManifests[0];
      expect(manifest?.id).toBe('@virtualism/test-client');

      const requestedExternals: string[] = [];
      const exportsObj = manifest?.factory((spec) => {
        requestedExternals.push(spec);
        return { mocked: spec };
      });

      expect(requestedExternals).toEqual([
        'react',
        '@deepseek-ai/cordis',
        '@deepseek-ai/dsh-client-ui-slots/client',
      ]);
      expect(exportsObj?.['copy']).toContain('Welcome to the Tavern');

      const stylesheets = manifest?.meta?.().stylesheets;
      const cssEntry = stylesheets?.['src/styles/app.css'];
      expect(cssEntry).toBeDefined();
      const compiledCss = cssEntry?.text() ?? '';
      expect(compiledCss).toContain('.tavern-root');
      expect(compiledCss).toContain('.bg-surface-canvas');
      expect(compiledCss).toContain('var(--vt-surface-canvas)');
    });
  });

  it('rejects Node.js builtin imports in browser dsh.client bundles and verifies real @virtualism/web bundle purity', async () => {
    const repoRoot = path.resolve(import.meta.dirname, '..');
    await withTempDir(async (root) => {
      fs.symlinkSync(path.join(repoRoot, 'node_modules'), path.join(root, 'node_modules'), 'dir');
      writeFile(
        root,
        'package.json',
        JSON.stringify({
          name: '@virtualism/bad-node-client',
          type: 'module',
          dsh: { client: { platform: 'web' } },
        }),
      );
      writeFile(
        root,
        'src/client.ts',
        "import path from 'node:path';\nexport const p = path.sep;\n",
      );

      await expect(buildClientBundle(root)).rejects.toThrow(/cannot import Node\.js builtin/);
    });

    const builtWeb = await buildClientBundle(path.join(repoRoot, 'apps/web'));
    const bundleCode = fs.readFileSync(builtWeb.outPath, 'utf8');
    const loadedManifests: Array<{
      readonly id: string;
      readonly factory: (req: (id: string) => unknown) => Record<string, unknown>;
    }> = [];

    vm.runInNewContext(bundleCode, {
      window: {
        __ModuleLoader__: {
          load(manifest: (typeof loadedManifests)[number]) {
            loadedManifests.push(manifest);
          },
        },
      },
    });

    expect(loadedManifests).toHaveLength(1);
    expect(loadedManifests[0]?.id).toBe('@virtualism/web');
    expect(bundleCode).not.toContain('require("@deepseek-ai/dsh-session")');
  });

  it('builds real @virtualism/demo-dnd5e dsh.client bundle externalizing @virtualism/web/client with zero Node builtins', async () => {
    const repoRoot = path.resolve(import.meta.dirname, '..');
    const builtDnd = await buildClientBundle(path.join(repoRoot, 'demos/dnd5e'));
    expect(builtDnd.id).toBe('@virtualism/demo-dnd5e');
    expect(builtDnd.stylesheetCount).toBe(1);

    const bundleCode = fs.readFileSync(builtDnd.outPath, 'utf8');
    expect(bundleCode).not.toMatch(/require\(["']node:/);

    const loadedManifests: Array<{
      readonly id: string;
      readonly factory: (req: (id: string) => unknown) => Record<string, unknown>;
      readonly meta?: () => {
        readonly stylesheets?: Readonly<Record<string, { readonly text: () => string }>>;
      };
    }> = [];

    vm.runInNewContext(bundleCode, {
      window: {
        __ModuleLoader__: {
          load(manifest: (typeof loadedManifests)[number]) {
            loadedManifests.push(manifest);
          },
        },
      },
    });

    expect(loadedManifests).toHaveLength(1);
    const manifest = loadedManifests[0];
    expect(manifest?.id).toBe('@virtualism/demo-dnd5e');

    const dndRequire = createRequire(path.join(repoRoot, 'demos/dnd5e/package.json'));
    const requestedExternals: string[] = [];
    const exportsObj = manifest?.factory((spec) => {
      requestedExternals.push(spec);
      if (spec === 'zod' || spec === 'react' || spec === 'react/jsx-runtime') {
        return dndRequire(spec);
      }
      if (spec === '@virtualism/web/client' || spec === '@virtualism/web') {
        return {};
      }
      throw new Error(`Unexpected external specifier in @virtualism/demo-dnd5e bundle: ${spec}`);
    });

    expect(requestedExternals).toContain('@virtualism/web/client');
    expect(requestedExternals).toContain('react');
    expect(requestedExternals).toContain('react/jsx-runtime');
    expect(requestedExternals).toContain('zod');
    expect(requestedExternals.every((spec) => !spec.startsWith('node:'))).toBe(true);
    expect(exportsObj?.['name']).toBe('@virtualism/demo-dnd5e');
    expect(exportsObj?.['inject']).toEqual(['tavernI18n', 'tavernStoryUI']);
    expect(typeof exportsObj?.['apply']).toBe('function');

    const cssEntry = manifest?.meta?.().stylesheets?.['src/client/styles.css'];
    expect(cssEntry).toBeDefined();
    const compiledCss = cssEntry?.text() ?? '';
    expect(compiledCss).toContain('var(--vt-');
    expect(compiledCss).toContain('@scope ([data-dnd5e-ui="true"])');

    const parsedCss = postcss.parse(compiledCss);
    const topLevelStyleRules = parsedCss.nodes.filter((node) => node.type === 'rule');
    expect(topLevelStyleRules).toEqual([]);

    const unlayeredFlexCol = parsedCss.nodes.filter(
      (node) => node.type === 'rule' && node.selector.includes('.flex-col'),
    );
    expect(unlayeredFlexCol).toEqual([]);

    const blockLayers = parsedCss.nodes.filter(
      (node) => node.type === 'atrule' && node.name === 'layer' && Array.isArray(node.nodes),
    );
    expect(blockLayers.length).toBeGreaterThan(0);
    for (const layerNode of blockLayers) {
      if (layerNode.type === 'atrule' && Array.isArray(layerNode.nodes)) {
        expect(layerNode.nodes).toHaveLength(1);
        const firstChild = layerNode.nodes[0];
        expect(firstChild?.type).toBe('atrule');
        if (firstChild?.type === 'atrule') {
          expect(firstChild.name).toBe('scope');
          expect(firstChild.params).toBe('([data-dnd5e-ui="true"])');
        }
        if (layerNode.params.trim() === 'theme') {
          let sawScopeSelector = false;
          layerNode.walkRules((rule) => {
            expect(rule.selector).not.toContain(':root');
            expect(rule.selector).not.toContain(':host');
            if (rule.selector.includes(':scope')) {
              sawScopeSelector = true;
            }
          });
          expect(sawScopeSelector).toBe(true);
        }
      }
    }

    // Also verify raw bundle file on disk contains the scoped stylesheet marker and no unlayered `.flex-col`
    expect(bundleCode).toContain('@scope ([data-dnd5e-ui=\\"true\\"])');
  });

  it('scopeCompiledCss wraps unlayered rules and @media blocks into @layer utilities + @scope while preserving @property/@keyframes/@font-face', () => {
    const rawCss = [
      '@layer theme, base, components, utilities;',
      '@layer theme { :root, :host { --spacing: 0.25rem; } }',
      '@layer utilities { .flex-col { flex-direction: column; } }',
      '.leaked { display: block; }',
      '@media (min-width: 48rem) { .md\\:flex-row { flex-direction: row; } }',
      '@property --tw-shadow { syntax: "*"; inherits: false; }',
      '@keyframes spin { to { transform: rotate(360deg); } }',
      '@font-face { font-family: "TestFont"; src: local("Arial"); }',
      '',
    ].join('\n');

    const scoped = scopeCompiledCss(rawCss, '[data-plugin-ui="true"]');
    const ast = postcss.parse(scoped);

    expect(ast.nodes.filter((n) => n.type === 'rule')).toEqual([]);
    expect(
      ast.nodes.some(
        (n) => n.type === 'atrule' && n.name === 'property' && n.params === '--tw-shadow',
      ),
    ).toBe(true);
    expect(
      ast.nodes.some((n) => n.type === 'atrule' && n.name === 'keyframes' && n.params === 'spin'),
    ).toBe(true);
    expect(ast.nodes.some((n) => n.type === 'atrule' && n.name === 'font-face')).toBe(true);
    expect(
      ast.nodes.some(
        (n) =>
          n.type === 'atrule' &&
          n.name === 'layer' &&
          n.params === 'theme, base, components, utilities' &&
          !Array.isArray(n.nodes),
      ),
    ).toBe(true);
    expect(scoped).toContain('@scope ([data-plugin-ui="true"])');
    expect(scoped).toContain(':scope');
    expect(scoped).not.toContain(':root');
    expect(scoped).not.toContain(':host');
  });
});

describe('Phase 1–4 full host & web profile (profiles/virtualism + @virtualism/bundle)', () => {
  it('declares @virtualism/bundle in profiles/virtualism, validates packages/bundle/cordis.patch.yml, and composes universal core + @virtualism/layer-frame stdlib + @virtualism/showcase-changan flagship with ZERO demos and host coding/UI disabled', async () => {
    const repoRoot = path.resolve(import.meta.dirname, '..');
    const pkgRaw = JSON.parse(
      fs.readFileSync(path.join(repoRoot, 'profiles/virtualism/package.json'), 'utf8'),
    ) as {
      readonly dsh?: { readonly profile?: { readonly bundles?: readonly string[] } };
      readonly dependencies?: Readonly<Record<string, string>>;
    };
    expect(pkgRaw.dsh?.profile?.bundles).toEqual([
      '@deepseek-ai/dsh-base',
      '@deepseek-ai/dsh-web-app',
      '@virtualism/bundle',
    ]);
    for (const workspacePkg of [
      '@virtualism/bundle',
      '@virtualism/assets',
      '@virtualism/image-gen',
      '@virtualism/prompt-composer',
      '@virtualism/state-mechanics',
      '@virtualism/multi-actor',
      '@virtualism/compaction-rp',
      '@virtualism/layer-frame',
      '@virtualism/showcase-changan',
      '@virtualism/web',
    ]) {
      expect(pkgRaw.dependencies?.[workspacePkg]).toBe('workspace:*');
    }
    const profileDemoDeps = Object.keys(pkgRaw.dependencies ?? {}).filter((dep) =>
      dep.startsWith('@virtualism/demo-'),
    );
    expect(profileDemoDeps).toEqual([]);

    // 1. Validate universal demo-free bundle patch (packages/bundle/cordis.patch.yml)
    const bundlePatchYml = fs.readFileSync(
      path.join(repoRoot, 'packages/bundle/cordis.patch.yml'),
      'utf8',
    );
    expect(bundlePatchYml).not.toContain('@virtualism/demo-');

    const disabledIds = new Set(
      [...bundlePatchYml.matchAll(/- id:\s*([a-zA-Z0-9._-]+)\n\s+disabled:\s*true/g)].map(
        (match) => match[1] ?? '',
      ),
    );

    // Must remain enabled
    expect(disabledIds.has('working-directory')).toBe(false);
    expect(disabledIds.has('ui-settings')).toBe(false);

    // Must be disabled in @virtualism/bundle
    const requiredDisabledIds = [
      'session-persistence-jsonl',
      'compaction-basic',
      'agent-preset-registry',
      'preset-standard',
      'preset-ptc',
      'preset-minimal',
      'preset-cordis',
      'tool-bash',
      'tool-fs',
      'workspace-dependencies',
      'mcp-account',
      'mcp-manager',
      'mcp-resources',
      'ui-layout',
      'ui-context-menu',
      'remote-connection',
      'ui-chat',
      'ui-sidebar',
    ];
    for (const requiredDisabled of requiredDisabledIds) {
      expect(disabledIds.has(requiredDisabled)).toBe(true);
    }

    // Every disabled entry in packages/bundle/cordis.patch.yml must be mirrored in runtime isolation
    const missingRuntimeIds = [...disabledIds].filter(
      (id) => !VIRTUALISM_ISOLATED_HOST_ENTRY_IDS.has(id),
    );
    expect(missingRuntimeIds).toEqual([]);

    // Launcher pre-boot script and runtime host-isolation classifier must remain in lockstep
    expect([...SCRIPT_ALLOWED_HOST_TOOL_INFRA_PACKAGES].sort()).toEqual(
      [...RUNTIME_ALLOWED_HOST_TOOL_INFRA_PACKAGES].sort(),
    );
    for (const samplePkg of [
      '@deepseek-ai/dsh-tools',
      '@deepseek-ai/dsh-tool-registry-native',
      '@deepseek-ai/dsh-tool-call-timeout-policy',
      '@deepseek-ai/dsh-tool-subagent/model-selection-settings',
      '@deepseek-ai/dsh-mcp-client',
      '@deepseek-ai/dsh-cua-mcp',
      '@deepseek-ai/dsh-tool-bash',
      '@deepseek-ai/dsh-experimental-tool-worktree',
      '@deepseek-ai/dsh-agent-preset',
      '@deepseek-ai/dsh-llm-pi-ai',
      '@virtualism/state-mechanics',
    ]) {
      expect(isIsolatedHostToolPluginName(samplePkg)).toBe(
        runtimeIsIsolatedHostToolPluginName(samplePkg),
      );
    }

    // Phase 2 static toolOrder lock for KV cache stability inside @virtualism/bundle
    expect(bundlePatchYml).toContain('toolOrder:');
    expect(bundlePatchYml).toContain('- commit_turn_effects');
    expect(bundlePatchYml).toContain('- resolve_mechanic');
    expect(bundlePatchYml).toContain("- '<unlisted-tools>'");

    for (const corePluginName of [
      '@deepseek-ai/dsh-session-persistence-sqlite',
      '@virtualism/assets',
      '@virtualism/image-gen',
      '@virtualism/prompt-composer',
      '@virtualism/state-mechanics',
      '@virtualism/multi-actor',
      '@virtualism/compaction-rp',
      '@virtualism/layer-frame',
      '@virtualism/showcase-changan',
      '@virtualism/web',
    ]) {
      expect(bundlePatchYml).toContain(`name: '${corePluginName}'`);
    }

    // 2. Validate slimmed profiles/virtualism/cordis.patch.yml contains ZERO demo test-case entries
    const profilePatchYml = fs.readFileSync(
      path.join(repoRoot, 'profiles/virtualism/cordis.patch.yml'),
      'utf8',
    );
    expect(profilePatchYml).not.toContain('@virtualism/demo-');
    expect(profilePatchYml).not.toContain('virtualism-demo-');

    // 3. Compose the real profile layers through @deepseek-ai/dsh-app-boot loadProfile + composeEntries
    const profilePkgPath = path.join(repoRoot, 'profiles/virtualism/package.json');
    const profileRequire = createRequire(profilePkgPath);
    const profileBootMod = (await import(
      pathToFileURL(profileRequire.resolve('@deepseek-ai/dsh/profile-boot')).href
    )) as { readonly INSTALL_ANCHOR: string };
    const dshRequire = createRequire(profileBootMod.INSTALL_ANCHOR);
    const appBootMod = (await import(
      pathToFileURL(dshRequire.resolve('@deepseek-ai/dsh-app-boot')).href
    )) as {
      readonly composeEntries: (
        layers: readonly (readonly unknown[])[],
      ) => readonly Record<string, unknown>[];
      readonly loadProfile: (
        binName: string,
        name: string,
        installAnchor: string,
        home: string,
        opts: { readonly userLayer: boolean },
      ) => {
        readonly layers: readonly {
          readonly packageName: string;
          readonly patches: readonly unknown[];
        }[];
        readonly patches: readonly unknown[];
        readonly skippedBundles: readonly {
          readonly packageName: string;
          readonly reason: string;
        }[];
      };
    };

    const loaded = appBootMod.loadProfile(
      'virtualism',
      'virtualism',
      profileBootMod.INSTALL_ANCHOR,
      repoRoot,
      { userLayer: true },
    );
    expect(loaded.skippedBundles).toEqual([]);
    expect(loaded.layers.map((layer) => layer.packageName)).toEqual([
      '@deepseek-ai/dsh-base',
      '@deepseek-ai/dsh-web-app',
      '@virtualism/bundle',
    ]);

    const composed = appBootMod.composeEntries([
      ...loaded.layers.map((layer) => layer.patches),
      loaded.patches,
    ]);
    const activeRows = composed.filter((row) => row['disabled'] !== true);
    const activeIds = new Set(activeRows.map((row) => String(row['id'])));
    const activeNames = new Set(activeRows.map((row) => String(row['name'])));

    for (const requiredDisabled of requiredDisabledIds) {
      expect(activeIds.has(requiredDisabled)).toBe(false);
    }
    expect(activeIds.has('working-directory')).toBe(true);
    expect(activeIds.has('ui-settings')).toBe(true);

    expect(activeIds.has('virtualism-layer-frame')).toBe(true);
    expect(activeIds.has('virtualism-showcase-changan')).toBe(true);

    for (const requiredActiveName of [
      '@deepseek-ai/dsh-session-persistence-sqlite',
      '@virtualism/assets',
      '@virtualism/image-gen',
      '@virtualism/prompt-composer',
      '@virtualism/state-mechanics',
      '@virtualism/multi-actor',
      '@virtualism/compaction-rp',
      '@virtualism/layer-frame',
      '@virtualism/showcase-changan',
      '@virtualism/web',
    ]) {
      expect(activeNames.has(requiredActiveName)).toBe(true);
    }

    const activeDemoRows = activeRows.filter(
      (row) =>
        String(row['name'] ?? '').startsWith('@virtualism/demo-') ||
        String(row['id'] ?? '').startsWith('virtualism-demo-'),
    );
    expect(activeDemoRows).toEqual([]);

    const systemPromptRow = activeRows.find((row) => row['id'] === 'system-prompt');
    const systemPromptConfig = systemPromptRow?.['config'] as
      | Readonly<Record<string, unknown>>
      | undefined;
    expect(systemPromptConfig?.['toolOrder']).toEqual([
      'commit_turn_effects',
      'resolve_mechanic',
      '<unlisted-tools>',
    ]);
  });

  it('isolates global $DSH_HOME/cordis.patch.yml MCP servers and coding tools while preserving LLM model settings', async () => {
    const repoRoot = path.resolve(import.meta.dirname, '..');
    const profilePkgPath = path.join(repoRoot, 'profiles/virtualism/package.json');
    const profileRequire = createRequire(profilePkgPath);
    const profileBootMod = (await import(
      pathToFileURL(profileRequire.resolve('@deepseek-ai/dsh/profile-boot')).href
    )) as { readonly INSTALL_ANCHOR: string };
    const dshRequire = createRequire(profileBootMod.INSTALL_ANCHOR);
    const appBootMod = (await import(
      pathToFileURL(dshRequire.resolve('@deepseek-ai/dsh-app-boot')).href
    )) as {
      readonly composeEntries: (
        layers: readonly (readonly unknown[])[],
      ) => readonly Record<string, unknown>[];
      readonly loadOptionalPatches: (
        binName: string,
        filePath: string,
      ) => readonly Record<string, unknown>[] | undefined;
      readonly loadProfile: (
        binName: string,
        name: string,
        installAnchor: string,
        repoRoot: string,
        opts: { readonly userLayer: boolean },
      ) => {
        readonly dir: string;
        readonly patchPath: string;
        readonly layers: readonly { readonly patches: readonly unknown[] }[];
        readonly patches: readonly Record<string, unknown>[];
      };
      readonly readProfilePatches: (
        binName: string,
        context: {
          readonly dir: string;
          readonly patchPath: string;
          readonly installAnchor: string;
          readonly home: string;
          readonly overlayPaths: readonly string[];
          readonly telemetryDisabledEnv?: string;
        },
        initialProfile: unknown,
      ) => readonly unknown[];
    };

    await withTempDir((fakeDshHome) => {
      writeFile(
        fakeDshHome,
        'cordis.patch.yml',
        [
          '- insert:',
          '    - id: mcp-godot',
          "      name: '@deepseek-ai/dsh-mcp-client'",
          '      config:',
          '        serverName: godot',
          '        transport: stdio',
          '        command: /usr/bin/godot-mcp',
          '    - id: mcp-blender',
          "      name: '@deepseek-ai/dsh-mcp-client'",
          '      config:',
          '        serverName: blender',
          '        transport: stdio',
          '        command: /usr/bin/blender-mcp',
          '- id: tool-bash',
          '  disabled: false',
          '- id: agent-default-model',
          '  config:',
          '    provider: google',
          '    model: gemini-2.5-pro',
          '',
        ].join('\n'),
      );

      const resolved = appBootMod.loadProfile(
        'virtualism',
        'virtualism',
        profileBootMod.INSTALL_ANCHOR,
        repoRoot,
        { userLayer: true },
      );
      const { overlayPath, disabledIds } = writeHostIsolationOverlay({
        binName: 'virtualism',
        resolvedProfile: resolved,
        dshHome: fakeDshHome,
        loadOptionalPatches: appBootMod.loadOptionalPatches,
        composeEntries: appBootMod.composeEntries,
      });

      expect(disabledIds).toEqual(['tool-bash', 'mcp-godot', 'mcp-blender']);

      const finalPatches = appBootMod.readProfilePatches(
        'virtualism',
        {
          dir: resolved.dir,
          patchPath: resolved.patchPath,
          installAnchor: profileBootMod.INSTALL_ANCHOR,
          home: fakeDshHome,
          overlayPaths: [overlayPath],
        },
        resolved,
      );
      const composed = appBootMod.composeEntries([finalPatches]);
      const activeRows = composed.filter((row) => row['disabled'] !== true);
      const activeIds = new Set(activeRows.map((row) => String(row['id'])));

      expect(activeIds.has('mcp-resources')).toBe(false);
      expect(activeIds.has('mcp-godot')).toBe(false);
      expect(activeIds.has('mcp-blender')).toBe(false);
      expect(activeIds.has('tool-bash')).toBe(false);
      expect(activeIds.has('workspace-dependencies')).toBe(false);

      for (const row of activeRows) {
        expect(isIsolatedHostToolPluginName(row['name'])).toBe(false);
      }

      // Core narrative tool infrastructure and user LLM selection remain intact
      expect(activeIds.has('tools')).toBe(true);
      expect(activeIds.has('tool-registry-native')).toBe(true);
      expect(activeIds.has('timeout-policy')).toBe(true);
      const modelRow = activeRows.find((row) => row['id'] === 'agent-default-model');
      expect(modelRow?.['config']).toEqual({
        provider: 'google',
        model: 'gemini-2.5-pro',
      });
    });
  });

  it('enforces distribution purity across tsconfig.build.json, Dockerfile, .dockerignore, layer-frame manifest, and buildAllClientBundles({ includeDemos: false })', async () => {
    const repoRoot = path.resolve(import.meta.dirname, '..');

    // 1. @virtualism/layer-frame standard library manifest metadata
    const layerFramePkg = JSON.parse(
      fs.readFileSync(path.join(repoRoot, 'packages/layer-frame/package.json'), 'utf8'),
    ) as {
      readonly description?: string;
      readonly files?: readonly string[];
    };
    expect(layerFramePkg.description).toBe('Virtualism standard library narrative frame layer');
    expect(layerFramePkg.files).toEqual(['lib']);

    // 2. Root package.json build:dist script
    const rootPkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
      readonly scripts?: Readonly<Record<string, string>>;
    };
    expect(rootPkg.scripts?.['build:dist']).toBe(
      'tsc -b tsconfig.build.json && node ./scripts/build-client-bundle.mjs --exclude-demos',
    );

    // 3. tsconfig.build.json references only universal platform + stdlib packages (zero demos/*)
    const tsconfigBuildRaw = fs.readFileSync(path.join(repoRoot, 'tsconfig.build.json'), 'utf8');
    expect(tsconfigBuildRaw).not.toContain('demos/');
    expect(tsconfigBuildRaw).not.toContain('@virtualism/demo-');
    const tsconfigBuild = JSON.parse(tsconfigBuildRaw) as {
      readonly references?: readonly { readonly path: string }[];
    };
    expect(tsconfigBuild.references?.map((ref) => ref.path)).toEqual([
      './packages/shared',
      './packages/assets',
      './packages/image-gen',
      './packages/prompt-composer',
      './packages/state-mechanics',
      './packages/multi-actor',
      './packages/compaction-rp',
      './packages/layer-frame',
      './packages/showcase-changan',
      './packages/bundle',
      './apps/web',
    ]);

    // 4. .dockerignore excludes demos, launcher, and tests
    const dockerignoreEntries = new Set(
      fs
        .readFileSync(path.join(repoRoot, '.dockerignore'), 'utf8')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0 && !line.startsWith('#')),
    );
    expect(dockerignoreEntries.has('demos')).toBe(true);
    expect(dockerignoreEntries.has('launcher')).toBe(true);
    expect(dockerignoreEntries.has('tests')).toBe(true);

    // 5. Dockerfile copies tsconfig.build.json, filters out @virtualism/demo-*, builds via build:dist, and never copies demos/
    const dockerfileRaw = fs.readFileSync(path.join(repoRoot, 'Dockerfile'), 'utf8');
    expect(dockerfileRaw).toContain('tsconfig.build.json');
    expect(dockerfileRaw).toContain(
      'RUN pnpm install --filter "!@virtualism/demo-*" --ignore-scripts',
    );
    expect(dockerfileRaw).toContain('RUN pnpm run build:dist');
    expect(dockerfileRaw).not.toContain('demos/');
    expect(dockerfileRaw).not.toMatch(/COPY\s+.*demos\b/);
    const dockerfileWithoutFilter = dockerfileRaw.replaceAll('--filter "!@virtualism/demo-*"', '');
    expect(dockerfileWithoutFilter).not.toContain('@virtualism/demo-');

    // 6. buildAllClientBundles with { includeDemos: false } builds @virtualism/web without any @virtualism/demo-*
    const builtDist = await buildAllClientBundles(repoRoot, { includeDemos: false });
    const builtIds = builtDist.map((item) => item.id);
    expect(builtIds).toContain('@virtualism/web');
    expect(builtIds.filter((id) => id.startsWith('@virtualism/demo-'))).toEqual([]);
  });
});
