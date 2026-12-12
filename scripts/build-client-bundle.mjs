import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/postcss';
import * as esbuild from 'esbuild';
import postcss from 'postcss';

/**
 * Exact browser module-table baseline seeded by `@deepseek-ai/dsh-client-web` (`PLATFORM_MODULES`).
 * Only these baseline modules plus packages explicitly declared in `package.json`
 * `dsh.client.inject` / `dsh.client.external` exist in the browser `ClientModuleSystem`.
 * Pure isomorphic helper packages (such as `@deepseek-ai/dsh-session`) are NOT boot-graph rows
 * and must be bundled into `lib/client.js` rather than left as external `require(...)` calls.
 */
const PLATFORM_MODULES = new Set([
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  '@deepseek-ai/cordis',
  'zod',
  '@tanstack/react-virtual',
  '@deepseek-ai/dsh-client-store',
  '@deepseek-ai/dsh-client-ui-slots',
  '@deepseek-ai/dsh-client-ui-primitives',
  '@deepseek-ai/dsh-client-ui-dockkit',
]);

function toPosix(p) {
  return p.split(path.sep).join('/');
}

function stripClientSuffix(specifier) {
  return specifier.endsWith('/client') ? specifier.slice(0, -'/client'.length) : specifier;
}

function collectAllowedExternals(pkgJson) {
  const clientMeta =
    pkgJson.dsh && typeof pkgJson.dsh === 'object' && typeof pkgJson.dsh.client === 'object'
      ? pkgJson.dsh.client
      : null;
  const declared = new Set();
  if (clientMeta !== null) {
    for (const field of ['inject', 'external']) {
      const list = clientMeta[field];
      if (Array.isArray(list)) {
        for (const item of list) {
          if (typeof item === 'string' && item.length > 0) {
            declared.add(item);
            declared.add(stripClientSuffix(item));
          }
        }
      }
    }
  }
  return declared;
}

function isExternalSpecifier(specifier, declaredExternals) {
  const normalized = stripClientSuffix(specifier);
  return (
    PLATFORM_MODULES.has(specifier) ||
    PLATFORM_MODULES.has(normalized) ||
    declaredExternals.has(specifier) ||
    declaredExternals.has(normalized)
  );
}

const ROOT_LEVEL_PRESERVED_ATRULES = new Set([
  'property',
  'keyframes',
  'font-face',
  'charset',
  'namespace',
]);

function splitTopLevelSelectors(selectorText) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < selectorText.length; i += 1) {
    const ch = selectorText[i];
    if (ch === '(' || ch === '[') {
      depth += 1;
    } else if (ch === ')' || ch === ']') {
      depth = Math.max(0, depth - 1);
    } else if (ch === ',' && depth === 0) {
      parts.push(selectorText.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(selectorText.slice(start));
  return parts;
}

function rewriteRootSelectorsToScope(selectorText) {
  const rewritten = [];
  const seen = new Set();
  for (const part of splitTopLevelSelectors(selectorText)) {
    const next = part.trim().replace(/(^|[\s>+~(]):(?:root|host)(?=$|[\s>+~).#:[\]])/g, '$1:scope');
    if (next.length > 0 && !seen.has(next)) {
      seen.add(next);
      rewritten.push(next);
    }
  }
  return rewritten.join(',');
}

/**
 * Post-processes compiled CSS via PostCSS AST so plugin-injected stylesheets stay strictly
 * contained inside CSS Cascade Layers + `@scope (<styleScope>)`, preventing unlayered or
 * unscoped utility rules from overriding host shell layout rules.
 */
export function scopeCompiledCss(cssText, rawScope) {
  const styleScope = rawScope.trim();
  if (styleScope.length === 0) {
    return cssText;
  }

  const parsed = postcss.parse(cssText);
  const output = postcss.root();
  let pendingUnlayeredNodes = [];

  const flushUnlayeredNodes = () => {
    if (pendingUnlayeredNodes.length === 0) {
      return;
    }
    const scopeRule = postcss.atRule({ name: 'scope', params: `(${styleScope})` });
    for (const item of pendingUnlayeredNodes) {
      scopeRule.append(item);
    }
    const utilitiesLayer = postcss.atRule({ name: 'layer', params: 'utilities' });
    utilitiesLayer.append(scopeRule);
    output.append(utilitiesLayer);
    pendingUnlayeredNodes = [];
  };

  for (const node of parsed.nodes) {
    if (node.type === 'comment') {
      flushUnlayeredNodes();
      output.append(node.clone());
      continue;
    }

    if (node.type === 'atrule') {
      const name = node.name.toLowerCase();
      if (ROOT_LEVEL_PRESERVED_ATRULES.has(name)) {
        flushUnlayeredNodes();
        output.append(node.clone());
        continue;
      }

      if (name === 'layer') {
        flushUnlayeredNodes();
        if (!Array.isArray(node.nodes) || node.nodes.length === 0) {
          output.append(node.clone());
          continue;
        }

        const clonedLayer = node.clone();
        if (clonedLayer.params.trim() === 'theme') {
          clonedLayer.walkRules((rule) => {
            rule.selector = rewriteRootSelectorsToScope(rule.selector);
          });
        }

        const scopeRule = postcss.atRule({ name: 'scope', params: `(${styleScope})` });
        const children = clonedLayer.nodes.slice();
        clonedLayer.removeAll();
        for (const child of children) {
          scopeRule.append(child);
        }
        clonedLayer.append(scopeRule);
        output.append(clonedLayer);
        continue;
      }

      pendingUnlayeredNodes.push(node.clone());
      continue;
    }

    if (node.type === 'rule') {
      pendingUnlayeredNodes.push(node.clone());
      continue;
    }

    flushUnlayeredNodes();
    output.append(node.clone());
  }

  flushUnlayeredNodes();
  return output.toString();
}

function readDeclaredStyleScope(pkgJson) {
  const rawScope = pkgJson.dsh?.client?.styleScope;
  return typeof rawScope === 'string' && rawScope.trim().length > 0 ? rawScope.trim() : null;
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

  const declaredExternals = collectAllowedExternals(pkgJson);
  const declaredStyleScope = readDeclaredStyleScope(pkgJson);
  const collectedStylesheets = new Map();
  const cssProcessor = postcss([tailwindcss({ base: pkgDir, optimize: true })]);

  const virtualismClientPlugin = {
    name: 'virtualism-dsh-client',
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        if (args.path.startsWith('node:')) {
          return {
            errors: [
              {
                text: `Browser dsh.client bundle "${pkgId}" cannot import Node.js builtin "${args.path}" (imported from ${args.importer})`,
              },
            ],
          };
        }
        if (isExternalSpecifier(args.path, declaredExternals)) {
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
        const finalCss =
          declaredStyleScope !== null
            ? scopeCompiledCss(processed.css, declaredStyleScope)
            : processed.css;
        const relKey = toPosix(path.relative(pkgDir, args.path));
        collectedStylesheets.set(relKey, finalCss);
        return { contents: '', loader: 'js' };
      });
    },
  };

  const result = await esbuild.build({
    entryPoints: [entryPoint],
    bundle: true,
    write: false,
    metafile: true,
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

  for (const outputMeta of Object.values(result.metafile?.outputs ?? {})) {
    for (const imp of outputMeta.imports) {
      if (imp.external === true && !isExternalSpecifier(imp.path, declaredExternals)) {
        throw new Error(
          `Bundle purity violation in "${pkgId}": external require(${JSON.stringify(imp.path)}) is neither in PLATFORM_MODULES nor declared in dsh.client.{inject,external}`,
        );
      }
    }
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
 * Discovers workspace packages under `packages/*`, `apps/*`, and (unless `options.includeDemos === false`)
 * `demos/*` declaring `dsh.client` and builds each client bundle sequentially.
 */
export async function buildAllClientBundles(repoRoot, options = {}) {
  const groups =
    options.includeDemos === false ? ['packages', 'apps'] : ['packages', 'apps', 'demos'];
  const built = [];
  for (const group of groups) {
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
  const results = await buildAllClientBundles(repoRoot, {
    includeDemos: !process.argv.includes('--exclude-demos'),
  });
  for (const item of results) {
    console.log(
      `Built dsh.client bundle ${item.id} -> ${toPosix(path.relative(repoRoot, item.outPath))} (${item.stylesheetCount} stylesheet(s))`,
    );
  }
}
