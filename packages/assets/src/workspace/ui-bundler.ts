import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import {
  type AssetUri,
  formatWorkspaceAssetUri,
  hasStageNarrativeBridge,
  isAssetUri,
  isMediaAssetPath,
  type LayerId,
  parseAssetUri,
  parseWorkspaceRelPath,
  type SandboxUiLayoutMode,
  type SandboxUiSurfaceDef,
  tryParseWorkspaceRelPath,
  type WorkspaceDiagnostic,
  type WorkspaceRelPath,
  type WorkspaceScope,
} from '@virtualism/shared';

export interface WorkspaceUiManifestConfig {
  readonly entry?: string;
  readonly title?: string;
  readonly mode?: SandboxUiLayoutMode;
  readonly heightPx?: number;
}

export interface CompileWorkspaceUiInput {
  readonly unitDir: string;
  readonly scope: WorkspaceScope;
  readonly ownerId: LayerId;
  readonly allFiles: ReadonlySet<WorkspaceRelPath>;
  readonly uiConfig?: Readonly<WorkspaceUiManifestConfig>;
}

export interface CompileWorkspaceUiResult {
  readonly surface?: SandboxUiSurfaceDef;
  readonly entryPath?: WorkspaceRelPath;
  readonly uiFiles: readonly WorkspaceRelPath[];
  readonly diagnostics: readonly WorkspaceDiagnostic[];
}

const EXTERNAL_SCHEME_PATTERN = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i;
const LINK_TAG_PATTERN = /<link\b([^>]*?)\/?>/gi;
const SCRIPT_EXTERNAL_TAG_PATTERN =
  /<script\b([^>]*?)\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)')([^>]*)>\s*<\/script>/gi;
const STYLE_BLOCK_PATTERN = /(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi;
const INLINE_STYLE_ATTR_PATTERN = /(\bstyle\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi;
const HTML_MEDIA_ATTR_PATTERN = /(\b(?:src|poster|data-vt-asset)\s*=\s*)(?:"([^"]+)"|'([^']+)')/gi;
const CSS_IMPORT_PATTERN =
  /@import\s+(?:url\(\s*)?(?:"([^"]+)"|'([^']+)'|([^"')\s;]+))(?:\s*\))?([^;]*);/gi;
const CSS_URL_PATTERN = /url\(\s*(?:"([^"]+)"|'([^']+)'|([^"')\s]+))\s*\)/gi;

function extractHtmlAttribute(attrsText: string, attrName: string): string | undefined {
  const regex = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const match = regex.exec(attrsText);
  if (match === null) {
    return undefined;
  }
  return match[1] ?? match[2] ?? match[3];
}

function stripQueryAndFragment(rawRef: string): {
  readonly cleanPath: string;
  readonly suffix: string;
} {
  const qIdx = rawRef.indexOf('?');
  const hIdx = rawRef.indexOf('#');
  let cutIdx = -1;
  if (qIdx !== -1 && hIdx !== -1) {
    cutIdx = Math.min(qIdx, hIdx);
  } else if (qIdx !== -1) {
    cutIdx = qIdx;
  } else if (hIdx !== -1) {
    cutIdx = hIdx;
  }
  if (cutIdx === -1) {
    return { cleanPath: rawRef, suffix: '' };
  }
  return {
    cleanPath: rawRef.slice(0, cutIdx),
    suffix: rawRef.slice(cutIdx),
  };
}

/**
 * Resolves an authored relative path (e.g. `./style.css` or `../assets/stage/map.webp`)
 * relative to `fromFileRelPath` inside the workspace unit root.
 * Returns `undefined` when the reference is an external URL or escapes above the unit root.
 */
export function resolveRelativeToUnitFile(
  fromFileRelPath: WorkspaceRelPath,
  authoredRef: string,
): WorkspaceRelPath | undefined {
  const trimmed = authoredRef.trim();
  if (trimmed.length === 0 || EXTERNAL_SCHEME_PATTERN.test(trimmed)) {
    return undefined;
  }
  const { cleanPath } = stripQueryAndFragment(trimmed);
  if (cleanPath.length === 0) {
    return undefined;
  }

  const unified = cleanPath.replaceAll('\\', '/');
  if (unified.startsWith('/')) {
    return tryParseWorkspaceRelPath(unified.slice(1));
  }

  const baseDir = posix.dirname(fromFileRelPath);
  const joined =
    baseDir === '.' ? posix.normalize(unified) : posix.normalize(posix.join(baseDir, unified));
  if (joined === '.' || joined === '..' || joined.startsWith('../')) {
    // Allow forgiving fallback if the author wrote `../assets/...` from a root-level file or `./assets/...`
    const strippedTraversal = unified.replace(/^(?:\.\.\/)+/, '');
    if (strippedTraversal.startsWith('assets/')) {
      return tryParseWorkspaceRelPath(strippedTraversal);
    }
    return undefined;
  }
  return tryParseWorkspaceRelPath(joined);
}

function escapeInlineScriptBody(code: string): string {
  return code.replace(/<\/script/gi, '<\\/script');
}

function registerAliasVariants(
  aliases: Map<string, AssetUri>,
  entryDir: string,
  targetRelPath: WorkspaceRelPath,
  uri: AssetUri,
): void {
  aliases.set(targetRelPath, uri);
  aliases.set(`./${targetRelPath}`, uri);
  aliases.set(`/${targetRelPath}`, uri);
  if (entryDir !== '.' && entryDir.length > 0) {
    const relFromEntry = posix.relative(entryDir, targetRelPath);
    if (!relFromEntry.startsWith('.')) {
      aliases.set(`./${relFromEntry}`, uri);
    }
    aliases.set(relFromEntry, uri);
  }
}

/**
 * Compiles a multi-file `ui/` directory (`ui/index.html`, local CSS stylesheets & `@import`s,
 * local JS scripts, and relative `../assets/...` media paths) into a self-contained
 * `SandboxUiSurfaceDef` with complete relative-path `assetAliases` for parent-frame hydration.
 */
export function compileWorkspaceUiDirectory(
  input: Readonly<CompileWorkspaceUiInput>,
): CompileWorkspaceUiResult {
  const diagnostics: WorkspaceDiagnostic[] = [];
  const uiFiles = [...input.allFiles]
    .filter((relPath) => relPath === 'ui' || relPath.startsWith('ui/'))
    .sort();

  const rawEntryCandidate = input.uiConfig?.entry?.trim() ?? 'ui/index.html';
  const parsedEntry = tryParseWorkspaceRelPath(rawEntryCandidate);
  if (parsedEntry === undefined) {
    if (input.uiConfig?.entry !== undefined) {
      diagnostics.push({
        severity: 'error',
        code: 'INVALID_UI_ENTRY_PATH',
        message: `Invalid UI entry path "${input.uiConfig.entry}"`,
        scope: input.scope,
        ownerId: input.ownerId,
      });
    }
    return { uiFiles, diagnostics };
  }

  if (!input.allFiles.has(parsedEntry)) {
    if (input.uiConfig?.entry !== undefined) {
      diagnostics.push({
        severity: 'error',
        code: 'MISSING_UI_ENTRY_FILE',
        message: `Configured UI entry "${parsedEntry}" does not exist on disk`,
        scope: input.scope,
        ownerId: input.ownerId,
        relPath: parsedEntry,
      });
    }
    return { uiFiles, diagnostics };
  }

  const entryDir = posix.dirname(parsedEntry);
  const aliases = new Map<string, AssetUri>();

  // Pre-populate aliases for every media asset inside the unit so dynamic JS constructions
  // (e.g. `../assets/portraits/${actorId}.webp`) also resolve synchronously inside the sandbox!
  for (const fileRelPath of input.allFiles) {
    if (isMediaAssetPath(fileRelPath)) {
      const uri = formatWorkspaceAssetUri(input.scope, input.ownerId, fileRelPath);
      registerAliasVariants(aliases, entryDir, fileRelPath, uri);
    }
  }

  const readText = (relPath: WorkspaceRelPath): string | undefined => {
    try {
      return readFileSync(join(input.unitDir, relPath), 'utf8');
    } catch (error) {
      diagnostics.push({
        severity: 'error',
        code: 'UI_FILE_READ_FAILED',
        message: error instanceof Error ? error.message : String(error),
        scope: input.scope,
        ownerId: input.ownerId,
        relPath,
      });
      return undefined;
    }
  };

  const resolveMediaRef = (sourceFile: WorkspaceRelPath, rawRef: string): AssetUri | undefined => {
    const trimmed = rawRef.trim();
    if (isAssetUri(trimmed)) {
      return parseAssetUri(trimmed);
    }
    if (EXTERNAL_SCHEME_PATTERN.test(trimmed)) {
      return undefined;
    }
    const targetRelPath = resolveRelativeToUnitFile(sourceFile, trimmed);
    if (targetRelPath === undefined || !isMediaAssetPath(targetRelPath)) {
      return undefined;
    }
    if (!input.allFiles.has(targetRelPath)) {
      diagnostics.push({
        severity: 'warning',
        code: 'MISSING_UI_ASSET',
        message: `Referenced media file "${trimmed}" (resolved to "${targetRelPath}") does not exist in workspace`,
        scope: input.scope,
        ownerId: input.ownerId,
        relPath: sourceFile,
      });
      return undefined;
    }
    const uri = formatWorkspaceAssetUri(input.scope, input.ownerId, targetRelPath);
    aliases.set(trimmed, uri);
    registerAliasVariants(aliases, entryDir, targetRelPath, uri);
    return uri;
  };

  const rewriteCssUrls = (cssText: string, cssFile: WorkspaceRelPath): string =>
    cssText.replace(CSS_URL_PATTERN, (fullMatch, dq?: string, sq?: string, bare?: string) => {
      const rawRef = dq ?? sq ?? bare ?? '';
      const resolvedUri = resolveMediaRef(cssFile, rawRef);
      if (resolvedUri === undefined) {
        return fullMatch;
      }
      return `url("${resolvedUri}")`;
    });

  const compileCssFile = (
    cssPath: WorkspaceRelPath,
    stack: ReadonlySet<WorkspaceRelPath>,
  ): string => {
    if (stack.has(cssPath)) {
      diagnostics.push({
        severity: 'warning',
        code: 'CSS_IMPORT_CYCLE',
        message: `Circular CSS @import detected involving "${cssPath}"`,
        scope: input.scope,
        ownerId: input.ownerId,
        relPath: cssPath,
      });
      return '';
    }
    const rawCss = readText(cssPath);
    if (rawCss === undefined) {
      return '';
    }
    const nextStack = new Set(stack);
    nextStack.add(cssPath);

    const expandedImports = rawCss.replace(
      CSS_IMPORT_PATTERN,
      (fullMatch, dq?: string, sq?: string, bare?: string, mediaQuery?: string) => {
        const importRef = (dq ?? sq ?? bare ?? '').trim();
        if (EXTERNAL_SCHEME_PATTERN.test(importRef)) {
          return fullMatch;
        }
        const targetCss = resolveRelativeToUnitFile(cssPath, importRef);
        if (targetCss === undefined || !input.allFiles.has(targetCss)) {
          diagnostics.push({
            severity: 'warning',
            code: 'MISSING_UI_STYLESHEET',
            message: `Imported stylesheet "${importRef}" not found from "${cssPath}"`,
            scope: input.scope,
            ownerId: input.ownerId,
            relPath: cssPath,
          });
          return fullMatch;
        }
        const childCss = compileCssFile(targetCss, nextStack);
        const trimmedMedia = mediaQuery?.trim() ?? '';
        if (trimmedMedia.length > 0) {
          return `@media ${trimmedMedia} {\n${childCss}\n}`;
        }
        return childCss;
      },
    );

    return rewriteCssUrls(expandedImports, cssPath);
  };

  // Recursive local ES module / script bundler for `ui/*.js` so authors and AI agents can freely split JS files.
  const bundleLocalJs = (entryJsPath: WorkspaceRelPath): string => {
    const rawEntryJs = readText(entryJsPath);
    if (rawEntryJs === undefined) {
      return '';
    }

    const LOCAL_IMPORT_DETECT =
      /(?:^|\n)\s*(?:import\s+[\s\S]*?\s+from\s+|import\s+|export\s+[\s\S]*?\s+from\s+)['"]\.\.?\//;
    const LOCAL_EXPORT_DETECT =
      /(?:^|\n)\s*export\s+(?:default|const|let|var|function|async\s+function|class|\{)/;
    if (!LOCAL_IMPORT_DETECT.test(rawEntryJs) && !LOCAL_EXPORT_DETECT.test(rawEntryJs)) {
      return rawEntryJs;
    }

    // Topological local module bundler supporting `import { a, b as c } from './x.js'`,
    // `import def from './x.js'`, `import * as ns from './x.js'`, `import './x.js'`,
    // and `export const/let/function/class/default/{ ... }`.
    const moduleOrder: WorkspaceRelPath[] = [];
    const transformedModules = new Map<WorkspaceRelPath, string>();
    const visiting = new Set<WorkspaceRelPath>();

    const visitModule = (modPath: WorkspaceRelPath): void => {
      if (transformedModules.has(modPath)) {
        return;
      }
      if (visiting.has(modPath)) {
        diagnostics.push({
          severity: 'warning',
          code: 'JS_IMPORT_CYCLE',
          message: `Circular JS import detected involving "${modPath}"`,
          scope: input.scope,
          ownerId: input.ownerId,
          relPath: modPath,
        });
        return;
      }
      const source = readText(modPath);
      if (source === undefined) {
        return;
      }
      visiting.add(modPath);

      const resolveDep = (spec: string): WorkspaceRelPath | undefined => {
        const direct = resolveRelativeToUnitFile(modPath, spec);
        if (direct !== undefined && input.allFiles.has(direct)) {
          return direct;
        }
        if (direct !== undefined && !direct.endsWith('.js')) {
          const withJs = tryParseWorkspaceRelPath(`${direct}.js`);
          if (withJs !== undefined && input.allFiles.has(withJs)) {
            return withJs;
          }
        }
        diagnostics.push({
          severity: 'error',
          code: 'MISSING_UI_SCRIPT',
          message: `Imported script "${spec}" not found from "${modPath}"`,
          scope: input.scope,
          ownerId: input.ownerId,
          relPath: modPath,
        });
        return undefined;
      };

      let body = source;

      // 1. `import ... from './...'`
      body = body.replace(
        /(^|\n)[ \t]*import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"]\s*;?/g,
        (full, lead: string, clause: string, spec: string) => {
          if (!spec.startsWith('./') && !spec.startsWith('../')) {
            return full;
          }
          const depPath = resolveDep(spec);
          if (depPath === undefined) {
            return `${lead}/* missing import ${spec} */`;
          }
          visitModule(depPath);
          const depExpr = `__vt_require(${JSON.stringify(depPath)})`;
          const trimmedClause = clause.trim();
          if (trimmedClause.startsWith('*')) {
            const nsMatch = /^\*\s+as\s+([A-Za-z_$][A-Za-z0-9_$]*)$/.exec(trimmedClause);
            const nsName = nsMatch?.[1] ?? '_ns';
            return `${lead}const ${nsName} = ${depExpr};`;
          }
          if (trimmedClause.startsWith('{')) {
            const destructured = trimmedClause.replace(/\bas\b/g, ':');
            return `${lead}const ${destructured} = ${depExpr};`;
          }
          if (trimmedClause.includes(',')) {
            const commaIdx = trimmedClause.indexOf(',');
            const defName = trimmedClause.slice(0, commaIdx).trim();
            const rest = trimmedClause
              .slice(commaIdx + 1)
              .trim()
              .replace(/\bas\b/g, ':');
            return `${lead}const { default: ${defName}, ...__vt_rest } = ${depExpr}; const ${rest} = __vt_rest;`;
          }
          return `${lead}const ${trimmedClause} = ${depExpr}.default;`;
        },
      );

      // 2. Side-effect `import './...'`
      body = body.replace(
        /(^|\n)[ \t]*import\s+['"]([^'"]+)['"]\s*;?/g,
        (full, lead: string, spec: string) => {
          if (!spec.startsWith('./') && !spec.startsWith('../')) {
            return full;
          }
          const depPath = resolveDep(spec);
          if (depPath === undefined) {
            return `${lead}/* missing import ${spec} */`;
          }
          visitModule(depPath);
          return `${lead}__vt_require(${JSON.stringify(depPath)});`;
        },
      );

      // 3. `export default ...`
      body = body.replace(/(^|\n)[ \t]*export\s+default\s+/g, '$1__vt_exports.default = ');

      // 4. `export async function name` / `export function name` / `export class name`
      body = body.replace(
        /(^|\n)[ \t]*export\s+(async\s+function|function|class)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g,
        '$1$2 $3',
      );
      for (const fnMatch of source.matchAll(
        /(?:^|\n)[ \t]*export\s+(?:async\s+function|function|class)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g,
      )) {
        const name = fnMatch[1];
        if (name !== undefined) {
          body += `\n__vt_exports.${name} = ${name};`;
        }
      }

      // 5. `export const/let/var name = ...`
      body = body.replace(
        /(^|\n)[ \t]*export\s+(const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g,
        '$1$2 $3',
      );
      for (const varMatch of source.matchAll(
        /(?:^|\n)[ \t]*export\s+(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g,
      )) {
        const name = varMatch[1];
        if (name !== undefined) {
          body += `\n__vt_exports.${name} = ${name};`;
        }
      }

      // 6. `export { a, b as c }`
      body = body.replace(
        /(^|\n)[ \t]*export\s*\{([^}]*)\}\s*;?/g,
        (_full, lead: string, list: string) => {
          const assignments: string[] = [];
          for (const item of list.split(',')) {
            const trimmedItem = item.trim();
            if (trimmedItem.length === 0) continue;
            const asParts = trimmedItem.split(/\s+as\s+/);
            const localName = asParts[0]?.trim();
            const exportedName = (asParts[1] ?? asParts[0])?.trim();
            if (localName !== undefined && exportedName !== undefined) {
              assignments.push(`__vt_exports.${exportedName} = ${localName};`);
            }
          }
          return `${lead}${assignments.join(' ')}`;
        },
      );

      visiting.delete(modPath);
      transformedModules.set(modPath, body);
      moduleOrder.push(modPath);
    };

    visitModule(entryJsPath);

    const defs = moduleOrder
      .map(
        (modId) =>
          `  ${JSON.stringify(modId)}(__vt_exports, __vt_require) {\n${transformedModules.get(modId) ?? ''}\n  }`,
      )
      .join(',\n');

    return [
      '(() => {',
      `  const __vt_factories = {\n${defs}\n  };`,
      '  const __vt_cache = Object.create(null);',
      '  function __vt_require(id) {',
      '    if (__vt_cache[id]) return __vt_cache[id];',
      '    const exportsObj = Object.create(null);',
      '    __vt_cache[id] = exportsObj;',
      '    __vt_factories[id](exportsObj, __vt_require);',
      '    return exportsObj;',
      '  }',
      `  __vt_require(${JSON.stringify(entryJsPath)});`,
      '})();',
    ].join('\n');
  };

  const entryHtmlRaw = readText(parsedEntry);
  if (entryHtmlRaw === undefined) {
    return { entryPath: parsedEntry, uiFiles, diagnostics };
  }

  // Step 1: Inline local `<link rel="stylesheet" href="./...">`
  let compiledHtml = entryHtmlRaw.replace(LINK_TAG_PATTERN, (fullTag, attrsText: string) => {
    const rel = extractHtmlAttribute(attrsText, 'rel');
    const href = extractHtmlAttribute(attrsText, 'href');
    if (
      rel === undefined ||
      href === undefined ||
      !rel.toLowerCase().split(/\s+/).includes('stylesheet')
    ) {
      return fullTag;
    }
    if (EXTERNAL_SCHEME_PATTERN.test(href.trim())) {
      return fullTag;
    }
    const targetCss = resolveRelativeToUnitFile(parsedEntry, href);
    if (targetCss === undefined || !input.allFiles.has(targetCss)) {
      diagnostics.push({
        severity: 'error',
        code: 'MISSING_UI_STYLESHEET',
        message: `Linked stylesheet "${href}" does not exist in workspace`,
        scope: input.scope,
        ownerId: input.ownerId,
        relPath: parsedEntry,
      });
      return fullTag;
    }
    const cssBody = compileCssFile(targetCss, new Set());
    return `<style data-vt-source="${targetCss}">\n${cssBody}\n</style>`;
  });

  // Step 2: Rewrite URLs inside existing inline `<style>...</style>` blocks & `style="..."` attrs
  compiledHtml = compiledHtml.replace(
    STYLE_BLOCK_PATTERN,
    (fullBlock, openTag: string, cssBody: string, closeTag: string) => {
      if (openTag.includes('data-vt-source=')) {
        return fullBlock;
      }
      return `${openTag}${rewriteCssUrls(cssBody, parsedEntry)}${closeTag}`;
    },
  );

  compiledHtml = compiledHtml.replace(
    INLINE_STYLE_ATTR_PATTERN,
    (_full, prefix: string, dqVal?: string, sqVal?: string) => {
      const rawCss = dqVal ?? sqVal ?? '';
      const quote = dqVal !== undefined ? '"' : "'";
      const rewritten = rewriteCssUrls(rawCss, parsedEntry);
      return `${prefix}${quote}${rewritten.replaceAll(quote, quote === '"' ? "'" : '"')}${quote}`;
    },
  );

  // Step 3: Inline local `<script src="./..."></script>`
  compiledHtml = compiledHtml.replace(
    SCRIPT_EXTERNAL_TAG_PATTERN,
    (fullTag, preAttrs: string, dqSrc?: string, sqSrc?: string, postAttrs?: string) => {
      const srcRef = (dqSrc ?? sqSrc ?? '').trim();
      if (EXTERNAL_SCHEME_PATTERN.test(srcRef)) {
        return fullTag;
      }
      const targetJs = resolveRelativeToUnitFile(parsedEntry, srcRef);
      if (targetJs === undefined || !input.allFiles.has(targetJs)) {
        diagnostics.push({
          severity: 'error',
          code: 'MISSING_UI_SCRIPT',
          message: `Referenced script "${srcRef}" does not exist in workspace`,
          scope: input.scope,
          ownerId: input.ownerId,
          relPath: parsedEntry,
        });
        return fullTag;
      }
      const bundledCode = bundleLocalJs(targetJs);
      const combinedAttrs = `${preAttrs ?? ''} ${postAttrs ?? ''}`;
      const typeAttr = extractHtmlAttribute(combinedAttrs, 'type');
      const keepModuleType =
        typeAttr?.toLowerCase() === 'module' && !bundledCode.startsWith('(() => {');
      const typePart = keepModuleType ? ' type="module"' : '';
      return `<script${typePart} data-vt-source="${targetJs}">\n${escapeInlineScriptBody(bundledCode)}\n</script>`;
    },
  );

  // Step 4: Rewrite static HTML `<img src="../assets/...">` / `poster` / `data-vt-asset`
  compiledHtml = compiledHtml.replace(
    HTML_MEDIA_ATTR_PATTERN,
    (fullAttr, attrPrefix: string, dqVal?: string, sqVal?: string) => {
      const rawVal = dqVal ?? sqVal ?? '';
      const resolvedUri = resolveMediaRef(parsedEntry, rawVal);
      if (resolvedUri === undefined) {
        return fullAttr;
      }
      const quote = dqVal !== undefined ? '"' : "'";
      return `${attrPrefix}${quote}${resolvedUri}${quote}`;
    },
  );

  const inferredMode: SandboxUiLayoutMode =
    input.uiConfig?.mode ?? (hasStageNarrativeBridge(compiledHtml) ? 'stage' : 'hud');

  const assetAliasesObj: Record<string, AssetUri> = {};
  for (const [aliasKey, uriVal] of [...aliases.entries()].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )) {
    assetAliasesObj[aliasKey] = uriVal;
  }

  const surface: SandboxUiSurfaceDef = {
    ...(input.uiConfig?.title !== undefined ? { title: input.uiConfig.title } : {}),
    html: compiledHtml,
    ...(input.uiConfig?.heightPx !== undefined ? { heightPx: input.uiConfig.heightPx } : {}),
    mode: inferredMode,
    entryPath: parsedEntry,
    ...(Object.keys(assetAliasesObj).length > 0 ? { assetAliases: assetAliasesObj } : {}),
  };

  return {
    surface: parseWorkspaceRelPath(parsedEntry) ? surface : surface,
    entryPath: parsedEntry,
    uiFiles,
    diagnostics,
  };
}
