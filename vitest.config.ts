import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

const webRequire = createRequire(path.resolve(import.meta.dirname, 'apps/web/package.json'));
const realDshPrimitivesDir = path.dirname(
  fs.realpathSync(webRequire.resolve('@deepseek-ai/dsh-client-ui-primitives/package.json')),
);
const realDshPrimitivesBundlePath = path.join(realDshPrimitivesDir, 'lib', 'client.js');

const DSH_PRIMITIVES_VIRTUAL_ID = path.resolve(
  import.meta.dirname,
  'apps/web/src/__virtual_dsh_ui_primitives__.js',
);

/**
 * Discovers the exact runtime export names of `@deepseek-ai/dsh-client-ui-primitives/lib/client.js`
 * once at Vitest config load so Vite can emit genuine static ESM named exports backed by the
 * real pre-bundled DSH React primitives (`MarkdownText`, `DiffBlock`, `JsonTree`, `CodeBlock`).
 */
function discoverDshPrimitivesExportNames(bundleCode: string): readonly string[] {
  const chunks = new Map<string, Record<string, unknown>>();
  const noopStore = {
    createSnapshotStore: () => ({
      getSnapshot: () => undefined,
      subscribe: () => () => undefined,
      set: () => undefined,
      update: () => undefined,
    }),
    shallowEqual: Object.is,
    notifySubscribers: () => undefined,
    defineStore: () => ({}),
  };
  const baseDeps: Readonly<Record<string, unknown>> = {
    react: webRequire('react'),
    'react/jsx-runtime': webRequire('react/jsx-runtime'),
    'react-dom': webRequire('react-dom'),
    '@deepseek-ai/dsh-client-store': noopStore,
  };
  const fakeWin = {
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    matchMedia: () => ({
      matches: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }),
    __ModuleLoader__: {
      load(manifest: {
        readonly id: string;
        readonly chunk?: string;
        readonly factory: (req: (spec: string) => unknown) => Record<string, unknown>;
      }) {
        const key = manifest.chunk !== undefined ? `./${manifest.chunk}` : manifest.id;
        const exportsObj = manifest.factory((spec) => {
          const chunkMod = chunks.get(spec);
          if (chunkMod !== undefined) {
            return chunkMod;
          }
          if (Object.hasOwn(baseDeps, spec)) {
            return baseDeps[spec];
          }
          throw new Error(`Unexpected external require in dsh-client-ui-primitives: ${spec}`);
        });
        chunks.set(key, exportsObj);
      },
    },
  };
  const fakeDoc = {
    compatMode: 'CSS1Compat',
    createElement: () => ({}),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  new Function('window', 'document', bundleCode)(fakeWin, fakeDoc);
  const mainExports = chunks.get('@deepseek-ai/dsh-client-ui-primitives') ?? {};
  return Object.keys(mainExports).filter((name) => /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name));
}

const dshPrimitivesBundleCode = fs.readFileSync(realDshPrimitivesBundlePath, 'utf8');
const dshPrimitivesExportNames = discoverDshPrimitivesExportNames(dshPrimitivesBundleCode);

export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^@virtualism\/web\/client$/,
        replacement: path.resolve(import.meta.dirname, 'apps/web/src/client.ts'),
      },
      {
        find: /^@virtualism\/demo-dnd5e\/client$/,
        replacement: path.resolve(import.meta.dirname, 'demos/dnd5e/src/client.ts'),
      },
    ],
  },
  plugins: [
    {
      name: 'virtualism-dsh-ui-primitives-loader',
      enforce: 'pre',
      resolveId(id) {
        if (
          id === '@deepseek-ai/dsh-client-ui-primitives' ||
          id === '@deepseek-ai/dsh-client-ui-primitives/client'
        ) {
          return DSH_PRIMITIVES_VIRTUAL_ID;
        }
        return undefined;
      },
      load(id) {
        if (id !== DSH_PRIMITIVES_VIRTUAL_ID) {
          return undefined;
        }
        const namedExports = dshPrimitivesExportNames
          .map((name) => `export const ${name} = __dshMain[${JSON.stringify(name)}];`)
          .join('\n');
        return [
          "import * as __React from 'react';",
          "import * as __ReactJsxRuntime from 'react/jsx-runtime';",
          "import * as __ReactDom from 'react-dom';",
          "import fs from 'node:fs';",
          `const __bundleCode = fs.readFileSync(${JSON.stringify(realDshPrimitivesBundlePath)}, 'utf8');`,
          'const __chunks = new Map();',
          'const __storeShim = {',
          '  createSnapshotStore(init) {',
          '    let state = init;',
          '    const listeners = new Set();',
          '    return {',
          '      getSnapshot: () => state,',
          '      subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },',
          '      set: (next) => { state = next; for (const fn of [...listeners]) fn(); },',
          '      update: (mutator) => {',
          '        const next = structuredClone(state);',
          '        mutator(next);',
          '        state = next;',
          '        for (const fn of [...listeners]) fn();',
          '      },',
          '    };',
          '  },',
          '  shallowEqual: Object.is,',
          '  notifySubscribers: (listeners, _label, ...args) => { for (const fn of [...listeners]) fn(...args); },',
          '  defineStore: () => ({}),',
          '};',
          'const __deps = {',
          '  react: __React,',
          "  'react/jsx-runtime': __ReactJsxRuntime,",
          "  'react-dom': __ReactDom,",
          "  '@deepseek-ai/dsh-client-store': __storeShim,",
          '};',
          'const __baseWin = typeof window !== "undefined" ? window : {',
          '  addEventListener: () => undefined,',
          '  removeEventListener: () => undefined,',
          '  matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }),',
          '};',
          'const __baseDoc = typeof document !== "undefined" ? document : {',
          "  compatMode: 'CSS1Compat',",
          '  createElement: () => ({}),',
          '  addEventListener: () => undefined,',
          '  removeEventListener: () => undefined,',
          '};',
          'const __loaderWin = Object.create(__baseWin);',
          '__loaderWin.__ModuleLoader__ = {',
          '  load(manifest) {',
          '    const key = manifest.chunk !== undefined ? "./" + manifest.chunk : manifest.id;',
          '    const mod = manifest.factory((spec) => {',
          '      if (__chunks.has(spec)) return __chunks.get(spec);',
          '      if (Object.hasOwn(__deps, spec)) return __deps[spec];',
          '      throw new Error("dsh-client-ui-primitives unresolved dependency: " + spec);',
          '    });',
          '    __chunks.set(key, mod);',
          '  },',
          '};',
          'new Function("window", "document", __bundleCode)(__loaderWin, __baseDoc);',
          'const __dshMain = __chunks.get("@deepseek-ai/dsh-client-ui-primitives") ?? {};',
          namedExports,
          'export default __dshMain;',
        ].join('\n');
      },
    },
    {
      name: 'virtualism-ftl-raw-text',
      transform(code, id) {
        const cleanId = id.split('?')[0] ?? id;
        if (cleanId.endsWith('.ftl')) {
          return {
            code: `export default ${JSON.stringify(code)};`,
            map: null,
          };
        }
        return undefined;
      },
    },
  ],
  test: {
    include: [
      'packages/*/src/**/tests.ts',
      'apps/*/src/**/tests.{ts,tsx}',
      'demos/*/src/**/tests.{ts,tsx}',
      'tests/**/*.test.ts',
    ],
    environment: 'node',
    passWithNoTests: false,
  },
});
