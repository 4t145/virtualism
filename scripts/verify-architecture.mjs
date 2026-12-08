import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const FSD_LAYER_WEIGHTS = new Map([
  ['app', 6],
  ['pages', 5],
  ['widgets', 4],
  ['features', 3],
  ['entities', 2],
  ['shared', 1],
]);

const FSD_SLICED_LAYERS = new Set(['pages', 'widgets', 'features', 'entities']);

const TAILWIND_PALETTE_REGEX =
  /(?:^|[\s"'`])(?:(?:[a-z0-9-]+:)*)(?:bg|text|border|ring|fill|stroke|from|via|to|outline|decoration|divide|shadow|accent|caret)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/;

const COLOR_FUNCTION_REGEX = /\b(?:rgba?|hsla?|oklch|oklab|lch|lab|hwb)\s*\(/i;

const HEX_COLOR_REGEX =
  /(?:^|[\s:,([])#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?=$|[\s;,)\]!])/;

const NATURAL_LANGUAGE_REGEX =
  /[A-Za-z\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

const UI_COPY_ATTRIBUTES = new Set(['placeholder', 'title', 'aria-label', 'alt']);

/**
 * Recursively walks a directory, yielding POSIX-normalized absolute file paths.
 */
function walkFiles(rootDir) {
  if (!fs.existsSync(rootDir)) {
    return [];
  }
  const results = [];
  const stack = [rootDir];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) continue;
    const entries = fs.readdirSync(current, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === 'lib' || entry.name === 'dist') {
        continue;
      }
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile()) {
        results.push(fullPath);
      }
    }
  }
  results.sort();
  return results;
}

function toPosix(filePath) {
  return filePath.split(path.sep).join('/');
}

function isTestFile(filePath) {
  const base = path.basename(filePath);
  return (
    base === 'tests.ts' ||
    base === 'tests.tsx' ||
    base.endsWith('.test.ts') ||
    base.endsWith('.test.tsx')
  );
}

function getLineCol(sourceFile, pos) {
  const { line, character } = sourceFile.getLineAndCharacterOfPosition(pos);
  return `${line + 1}:${character + 1}`;
}

/**
 * Rule 1: Ban nested `index.ts` / `index.tsx` anywhere under `packages/*\/src/**` and `apps/*\/src/**`
 * except top-level `src/index.ts`.
 */
export function checkNestedBarrels(repoRoot) {
  const violations = [];
  for (const group of ['packages', 'apps']) {
    const groupDir = path.join(repoRoot, group);
    if (!fs.existsSync(groupDir)) continue;
    for (const entry of fs.readdirSync(groupDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const pkgDir = path.join(groupDir, entry.name);
      const srcDir = path.join(pkgDir, 'src');
      if (!fs.existsSync(srcDir)) continue;
      for (const file of walkFiles(srcDir)) {
        const base = path.basename(file);
        if (base !== 'index.ts' && base !== 'index.tsx') continue;
        const relToPkg = toPosix(path.relative(pkgDir, file));
        if (relToPkg !== 'src/index.ts') {
          violations.push({
            rule: 'no-nested-barrel',
            file: toPosix(path.relative(repoRoot, file)),
            message: `Nested or disallowed barrel "${relToPkg}" is forbidden; only top-level "src/index.ts" is permitted.`,
          });
        }
      }
    }
  }
  return violations;
}

function parseFsdLocation(webSrcDir, filePath) {
  const rel = toPosix(path.relative(webSrcDir, filePath));
  if (rel.startsWith('..')) return null;
  const parts = rel.split('/');
  if (parts.length === 1) {
    // Top-level src/index.ts or src/client.ts
    return { layer: '__entry__', weight: 7, slice: null, rel };
  }
  const layer = parts[0];
  if (!layer || !FSD_LAYER_WEIGHTS.has(layer)) return null;
  const weight = FSD_LAYER_WEIGHTS.get(layer);
  const second = parts[1];
  const slice = second ? second.replace(/\.(?:[cm]?tsx?|css|ftl|json)$/, '') : null;
  return { layer, weight, slice, rel };
}

function isEntityCrossRefPath(targetRel, targetSlice) {
  // entities/<targetSlice>/@x/<something>.ts
  return (
    targetRel.startsWith(`entities/${targetSlice}/@x/`) &&
    (targetRel.endsWith('.ts') || targetRel.endsWith('.tsx'))
  );
}

function isImportDeclarationTypeOnly(node) {
  if (!node.importClause) return false;
  if (node.importClause.isTypeOnly) return true;
  if (node.importClause.name) return false;
  const bindings = node.importClause.namedBindings;
  if (!bindings || !ts.isNamedImports(bindings)) return false;
  return bindings.elements.length > 0 && bindings.elements.every((el) => el.isTypeOnly);
}

function isExportDeclarationTypeOnly(node) {
  if (node.isTypeOnly) return true;
  const clause = node.exportClause;
  if (clause && ts.isNamedExports(clause)) {
    return clause.elements.length > 0 && clause.elements.every((el) => el.isTypeOnly);
  }
  return false;
}

function collectRelativeImports(sourceFile) {
  const imports = [];

  function visit(node) {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      imports.push({
        specifier: node.moduleSpecifier.text,
        isTypeOnly: isImportDeclarationTypeOnly(node),
        pos: node.moduleSpecifier.getStart(sourceFile),
      });
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      imports.push({
        specifier: node.moduleSpecifier.text,
        isTypeOnly: isExportDeclarationTypeOnly(node),
        pos: node.moduleSpecifier.getStart(sourceFile),
      });
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      imports.push({
        specifier: node.argument.literal.text,
        isTypeOnly: true,
        pos: node.argument.literal.getStart(sourceFile),
      });
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length >= 1 &&
      node.arguments[0] &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      imports.push({
        specifier: node.arguments[0].text,
        isTypeOnly: false,
        pos: node.arguments[0].getStart(sourceFile),
      });
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return imports;
}

/**
 * Rule 2: FSD unidirectional layer check and same-layer cross-slice isolation under `apps/web/src`.
 */
export function checkFsdLayers(repoRoot) {
  const violations = [];
  const webSrcDir = path.join(repoRoot, 'apps', 'web', 'src');
  if (!fs.existsSync(webSrcDir)) return violations;

  for (const file of walkFiles(webSrcDir)) {
    if (!file.endsWith('.ts') && !file.endsWith('.tsx')) continue;
    const sourceLoc = parseFsdLocation(webSrcDir, file);
    if (!sourceLoc) continue;

    const code = fs.readFileSync(file, 'utf8');
    const scriptKind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    const sourceFile = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, scriptKind);
    const imports = collectRelativeImports(sourceFile);

    for (const imp of imports) {
      if (!imp.specifier.startsWith('.')) continue;
      // Strip Vite query suffix like ?raw
      const cleanSpecifier = imp.specifier.split('?')[0] ?? imp.specifier;
      const resolvedPath = path.resolve(path.dirname(file), cleanSpecifier);
      const targetLoc = parseFsdLocation(webSrcDir, resolvedPath);
      if (!targetLoc) continue;

      if (targetLoc.weight > sourceLoc.weight) {
        violations.push({
          rule: 'fsd-layer-direction',
          file: `${toPosix(path.relative(repoRoot, file))}:${getLineCol(sourceFile, imp.pos)}`,
          message: `Layer "${sourceLoc.layer}" (${sourceLoc.weight}) cannot import higher layer "${targetLoc.layer}" (${targetLoc.weight}) via "${imp.specifier}".`,
        });
        continue;
      }

      if (
        targetLoc.weight === sourceLoc.weight &&
        FSD_SLICED_LAYERS.has(sourceLoc.layer) &&
        sourceLoc.slice !== null &&
        targetLoc.slice !== null &&
        sourceLoc.slice !== targetLoc.slice
      ) {
        const allowedEntityCrossRef =
          sourceLoc.layer === 'entities' &&
          imp.isTypeOnly &&
          isEntityCrossRefPath(targetLoc.rel, targetLoc.slice);

        if (!allowedEntityCrossRef) {
          violations.push({
            rule: 'fsd-cross-slice',
            file: `${toPosix(path.relative(repoRoot, file))}:${getLineCol(sourceFile, imp.pos)}`,
            message: `Same-layer cross-slice import from "${sourceLoc.layer}/${sourceLoc.slice}" to "${targetLoc.layer}/${targetLoc.slice}" via "${imp.specifier}" is forbidden (only entities/<slice>/@x/*.ts type-only imports are allowed).`,
          });
        }
      }
    }
  }
  return violations;
}

function stripCssComments(cssText) {
  return cssText.replace(/\/\*[\s\S]*?\*\//g, '');
}

function findColorViolationInText(text) {
  const twMatch = text.match(TAILWIND_PALETTE_REGEX);
  if (twMatch) {
    return `Hardcoded Tailwind palette class "${twMatch[0].trim()}"`;
  }
  const fnMatch = text.match(COLOR_FUNCTION_REGEX);
  if (fnMatch) {
    return `Hardcoded CSS color function "${fnMatch[0].trim()}"`;
  }
  const hexMatch = text.match(HEX_COLOR_REGEX);
  if (hexMatch) {
    return `Hardcoded hex color "${hexMatch[0].trim()}"`;
  }
  return null;
}

/**
 * Rule 3: Ban hardcoded hex/rgb/hsl/oklch color literals and raw Tailwind palette utilities
 * under `apps/web/src/**\/*.{ts,tsx,css}` outside `apps/web/src/app/styles/themes/*.css` and tests.
 */
export function checkNoHardcodedColors(repoRoot) {
  const violations = [];
  const webSrcDir = path.join(repoRoot, 'apps', 'web', 'src');
  if (!fs.existsSync(webSrcDir)) return violations;

  for (const file of walkFiles(webSrcDir)) {
    if (isTestFile(file)) continue;
    const relFromWebSrc = toPosix(path.relative(webSrcDir, file));

    if (file.endsWith('.css')) {
      if (/^app\/styles\/themes\/[^/]+\.css$/.test(relFromWebSrc)) {
        continue;
      }
      const rawCss = fs.readFileSync(file, 'utf8');
      const stripped = stripCssComments(rawCss);
      const lines = stripped.split('\n');
      for (let idx = 0; idx < lines.length; idx++) {
        const line = lines[idx] ?? '';
        const found = findColorViolationInText(line);
        if (found) {
          violations.push({
            rule: 'no-hardcoded-color',
            file: `${toPosix(path.relative(repoRoot, file))}:${idx + 1}:1`,
            message: `${found} is forbidden outside app/styles/themes/*.css; use semantic --vt-* tokens.`,
          });
        }
      }
      continue;
    }

    if (!file.endsWith('.ts') && !file.endsWith('.tsx')) continue;
    const code = fs.readFileSync(file, 'utf8');
    const scriptKind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    const sourceFile = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, scriptKind);

    function visit(node) {
      if (
        ts.isStringLiteral(node) ||
        ts.isNoSubstitutionTemplateLiteral(node) ||
        ts.isTemplateHead(node) ||
        ts.isTemplateMiddle(node) ||
        ts.isTemplateTail(node)
      ) {
        // Ignore module specifiers in import/export statements
        const parent = node.parent;
        if (
          (ts.isImportDeclaration(parent) && parent.moduleSpecifier === node) ||
          (ts.isExportDeclaration(parent) && parent.moduleSpecifier === node)
        ) {
          return;
        }
        const found = findColorViolationInText(node.text);
        if (found) {
          violations.push({
            rule: 'no-hardcoded-color',
            file: `${toPosix(path.relative(repoRoot, file))}:${getLineCol(sourceFile, node.getStart(sourceFile))}`,
            message: `${found} is forbidden in web source; reference semantic --vt-* tokens instead.`,
          });
        }
      }
      ts.forEachChild(node, visit);
    }

    visit(sourceFile);
  }
  return violations;
}

function getJsxAttributeName(nameNode) {
  if (ts.isIdentifier(nameNode)) return nameNode.text;
  if (ts.isJsxNamespacedName(nameNode)) {
    return `${nameNode.namespace.text}:${nameNode.name.text}`;
  }
  return '';
}

function extractStaticStringLiteral(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  return null;
}

/**
 * Rule 4: Ban hardcoded natural-language JSX text and UI copy attributes in `apps/web/src/**\/*.tsx`
 * outside test files.
 */
export function checkNoHardcodedUiCopy(repoRoot) {
  const violations = [];
  const webSrcDir = path.join(repoRoot, 'apps', 'web', 'src');
  if (!fs.existsSync(webSrcDir)) return violations;

  for (const file of walkFiles(webSrcDir)) {
    if (!file.endsWith('.tsx') || isTestFile(file)) continue;
    const code = fs.readFileSync(file, 'utf8');
    const sourceFile = ts.createSourceFile(
      file,
      code,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );

    function visit(node) {
      if (ts.isJsxText(node)) {
        const trimmed = node.text.trim();
        if (trimmed.length > 0 && NATURAL_LANGUAGE_REGEX.test(trimmed)) {
          violations.push({
            rule: 'no-hardcoded-ui-copy',
            file: `${toPosix(path.relative(repoRoot, file))}:${getLineCol(sourceFile, node.getStart(sourceFile))}`,
            message: `Hardcoded natural-language JsxText "${trimmed.slice(0, 60)}" is forbidden; author copy in Mozilla Fluent (.ftl) resources.`,
          });
        }
      } else if (ts.isJsxAttribute(node)) {
        const attrName = getJsxAttributeName(node.name);
        if (UI_COPY_ATTRIBUTES.has(attrName) && node.initializer) {
          let staticText = null;
          if (ts.isStringLiteral(node.initializer)) {
            staticText = node.initializer.text;
          } else if (ts.isJsxExpression(node.initializer) && node.initializer.expression) {
            staticText = extractStaticStringLiteral(node.initializer.expression);
          }
          if (staticText !== null && NATURAL_LANGUAGE_REGEX.test(staticText)) {
            violations.push({
              rule: 'no-hardcoded-ui-copy',
              file: `${toPosix(path.relative(repoRoot, file))}:${getLineCol(sourceFile, node.getStart(sourceFile))}`,
              message: `Hardcoded natural-language JSX attribute ${attrName}="${staticText.slice(0, 60)}" is forbidden; localize via Mozilla Fluent (.ftl).`,
            });
          }
        }
      }
      ts.forEachChild(node, visit);
    }

    visit(sourceFile);
  }
  return violations;
}

export function verifyArchitecture(repoRoot) {
  return [
    ...checkNestedBarrels(repoRoot),
    ...checkFsdLayers(repoRoot),
    ...checkNoHardcodedColors(repoRoot),
    ...checkNoHardcodedUiCopy(repoRoot),
  ];
}

const isDirectExecution =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const violations = verifyArchitecture(repoRoot);
  if (violations.length > 0) {
    console.error(`Architecture gate failed with ${violations.length} violation(s):`);
    for (const v of violations) {
      console.error(`  [${v.rule}] ${v.file}: ${v.message}`);
    }
    process.exit(1);
  }
  console.log('Architecture gate passed: 0 violations.');
}
