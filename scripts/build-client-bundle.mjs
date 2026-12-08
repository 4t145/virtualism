import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/postcss';
import * as esbuild from 'esbuild';
import postcss from 'postcss';

const EXACT_EXTERNALS = new Set([
  'react',
  'react/jsx-runtime',
  'react/jsx-dev-runtime',
  'react-dom',
  'react-dom/client',
  '@tanstack/react-virtual',
  '@deepseek-ai/cordis',
]);

const DSH_EXTERNAL_PATTERN = /^@deepseek-ai\/dsh-[^/]+(?:\/.*)?$/;

function toPosix(p) {
  return p.split(path.sep).join('/');
}

function isExternalSpecifier(specifier) {
  return EXACT_EXTERNALS.has(specifier) || DSH_EXTERNAL_PATTERN.test(specifier);
}

/**
 * Bundles a workspace package's `src/client.ts(x)` into `lib/client.js` using the canonical
 * `@deepseek-ai/dsh-client-modules` lazy CJS factory format (`window.__ModuleLoader__.load`).
 */
export async function buildClientBundle(pkgDir) {
  const pkgJsonPath = path.join(pkgDir, 'package.json');
  const pkgJson = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
  const pkgId = pkgJson.name;
  if (typeof pkgId !== 'string' || pkgId.length === 0) {
    throw new Error(`Missing package name in ${pkgJsonPath}`);
  }

  const tsEntry = path.join(pkgDir, 'src', 'client.ts');
  const tsxEntry = path.join(pkgDir, 'src', 'client.tsx');
  const entryPoint = fs.existsSync(tsEntry) ? tsEntry : fs.existsSync(tsxEntry) ? tsxEntry : null;
  if (entryPoint === null) {
    throw new Error(`Package "${pkgId}" declares dsh.client but has no src/client.ts(x)`);
  }

  const collectedStylesheets = new Map();
  const cssProcessor = postcss([tailwindcss({ base: pkgDir, optimize: true })]);

  const virtualismClientPlugin = {
    name: 'virtualism-dsh-client',
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        if (isExternalSpecifier(args.path)) {
          return { path: args.path, external: true };
        }
        return null;
      });

      build.onLoad({ filter: /\.ftl$/ }, async (args) => {
        const contents = await fs.promises.readFile(args.path, 'utf8');
        return { contents, loader: 'text' };
      });

      build.onLoad({ filter: /\.css$/ }, async (args) => {
        const rawCss = await fs.promises.readFile(args.path, 'utf8');
        const processed = await cssProcessor.process(rawCss, {
          from: args.path,
        });
        const relKey = toPosix(path.relative(pkgDir, args.path));
        collectedStylesheets.set(relKey, processed.css);
        return { contents: '', loader: 'js' };
      });
    },
  };

  const result = await esbuild.build({
    entryPoints: [entryPoint],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'browser',
    target: ['es2022'],
    jsx: 'automatic',
    sourcemap: 'inline',
    logLevel: 'silent',
    plugins: [virtualismClientPlugin],
  });

  const outFile = result.outputFiles[0];
  if (outFile === undefined) {
    throw new Error(`esbuild produced no output for "${pkgId}"`);
  }

  const cjsBody = outFile.text;
  let metaProperty = '';
  if (collectedStylesheets.size > 0) {
    const sortedEntries = [...collectedStylesheets.entries()].sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    const sheetLiterals = sortedEntries
      .map(([relKey, cssText]) => `${JSON.stringify(relKey)}:{text:()=>${JSON.stringify(cssText)}}`)
      .join(',');
    metaProperty = `,meta:()=>({stylesheets:{${sheetLiterals}}})`;
  }

  const wrapped = [
    `window.__ModuleLoader__.load({id:${JSON.stringify(pkgId)},factory:(require)=>{`,
    'var module={exports:{}};',
    'var exports=module.exports;',
    cjsBody,
    'return module.exports;',
    `}${metaProperty}});`,
    '',
  ].join('\n');

  const outPath = path.join(pkgDir, 'lib', 'client.js');
  await fs.promises.mkdir(path.dirname(outPath), { recursive: true });
  await fs.promises.writeFile(outPath, wrapped, 'utf8');

  return {
    id: pkgId,
    outPath,
    stylesheetCount: collectedStylesheets.size,
  };
}

/**
 * Discovers all workspace packages under `packages/*` and `apps/*` declaring `dsh.client`
 * and builds each client bundle sequentially.
 */
export async function buildAllClientBundles(repoRoot) {
  const built = [];
  for (const group of ['packages', 'apps']) {
    const groupDir = path.join(repoRoot, group);
    if (!fs.existsSync(groupDir)) continue;
    const entries = fs
      .readdirSync(groupDir, { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const pkgDir = path.join(groupDir, entry.name);
      const pkgJsonPath = path.join(pkgDir, 'package.json');
      if (!fs.existsSync(pkgJsonPath)) continue;
      const pkgJson = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
      if (pkgJson.dsh && typeof pkgJson.dsh === 'object' && pkgJson.dsh.client !== undefined) {
        built.push(await buildClientBundle(pkgDir));
      }
    }
  }
  return built;
}

const isDirectExecution =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const results = await buildAllClientBundles(repoRoot);
  for (const item of results) {
    console.log(
      `Built dsh.client bundle ${item.id} -> ${toPosix(path.relative(repoRoot, item.outPath))} (${item.stylesheetCount} stylesheet(s))`,
    );
  }
}
