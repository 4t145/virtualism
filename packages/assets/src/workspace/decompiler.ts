import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, posix } from 'node:path';
import {
  BUILTIN_CAPABILITY_IDS,
  compareUtf16,
  extractWorkspaceAssetLocation,
  isWorkspaceAssetUri,
  type JsonObject,
  type JsonValue,
  type LayerFileSourceMap,
  type LayerId,
  type PromptLayerDef,
  parsePromptLayerDef,
  parseWorkspaceAssetUri,
  parseWorkspaceRelPath,
  readCastCapability,
  readOpeningsCapability,
  type WorkspaceRelPath,
  type WorkspaceScope,
} from '@virtualism/shared';
import { compileWorkspaceUnitDirectory } from './compiler.ts';
import { serializeCleanYaml, serializeMarkdownWithFrontmatter } from './frontmatter.ts';

function toSafeFileStem(rawKey: string, indexFallback: number): string {
  const sanitized = rawKey
    .trim()
    .replace(/[:/\\]+/g, '-')
    .replace(/[^A-Za-z0-9._-\u4e00-\u9fff]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return sanitized.length > 0 ? sanitized : `item-${indexFallback}`;
}

function writeTextFileAtomicIfChanged(absPath: string, nextContent: string): void {
  if (existsSync(absPath)) {
    try {
      const existing = readFileSync(absPath, 'utf8');
      if (existing === nextContent) {
        return;
      }
    } catch {
      // Proceed to overwrite when unreadable
    }
  }
  mkdirSync(dirname(absPath), { recursive: true });
  const tmpPath = `${absPath}.vt-tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmpPath, nextContent, 'utf8');
  renameSync(tmpPath, absPath);
}

function unlinkIfExists(absPath: string): void {
  try {
    unlinkSync(absPath);
  } catch {
    // Ignore ENOENT
  }
}

/**
 * Converts a canonical `vt-asset://<scope>/<ownerId>/<relPath>` URI back into a clean,
 * human-readable relative path (`./assets/...` or `../assets/...`) when it belongs to the
 * same workspace unit, keeping on-disk YAML & HTML files 100% hash-free and portable.
 */
export function rewriteAssetUriForDisk(
  rawUri: string,
  scope: WorkspaceScope,
  ownerId: LayerId,
  fromSubdir: 'root' | 'nested',
): string {
  if (!isWorkspaceAssetUri(rawUri)) {
    return rawUri;
  }
  const loc = extractWorkspaceAssetLocation(parseWorkspaceAssetUri(rawUri));
  if (loc.scope !== scope || loc.ownerId !== ownerId) {
    return rawUri;
  }
  return fromSubdir === 'nested' ? `../${loc.relPath}` : `./${loc.relPath}`;
}

export interface DecompileLayerOptions {
  readonly unitRootDir: string;
  readonly layerDir: string;
  readonly relDirPrefix?: string;
  readonly scope: WorkspaceScope;
  readonly assetOwnerId: LayerId;
  readonly existingSourceMap?: LayerFileSourceMap;
}

function stripPrefix(relPath: WorkspaceRelPath, prefix: string): string {
  if (prefix.length === 0) {
    return relPath;
  }
  return relPath.startsWith(`${prefix}/`) ? relPath.slice(prefix.length + 1) : relPath;
}

/**
 * Non-destructively materializes a `PromptLayerDef` onto a workspace directory:
 * - Updates only changed `.yaml`, `.md`, and `.js` files atomically.
 * - Preserves existing filenames via `existingSourceMap` so form edits never rename user files.
 * - Preserves multi-file `ui/` (`index.html`, `style.css`, `stage.js`) untouched whenever
 *   `layer.sandboxUi.html` matches the currently compiled multi-file `ui/` output!
 * - Never touches or deletes user media files inside `assets/**`.
 */
export function decompileLayerToDirectory(
  rawLayer: Readonly<PromptLayerDef>,
  options: Readonly<DecompileLayerOptions>,
): void {
  const layer = parsePromptLayerDef(rawLayer);
  const relPrefix = options.relDirPrefix ?? '';
  mkdirSync(options.layerDir, { recursive: true });

  const prevMap = options.existingSourceMap;
  const usedPaths = new Set<string>();

  const allocateFilePath = (
    subdir: string,
    key: string,
    ext: string,
    prevLookup: Readonly<Record<string, WorkspaceRelPath>> | undefined,
    idx: number,
  ): string => {
    const prevUnitRel = prevLookup?.[key];
    if (prevUnitRel !== undefined) {
      const inner = stripPrefix(prevUnitRel, relPrefix);
      if (!usedPaths.has(inner)) {
        usedPaths.add(inner);
        return inner;
      }
    }
    const baseStem = toSafeFileStem(key, idx);
    let candidate = `${subdir}/${baseStem}${ext}`;
    let suffix = 2;
    while (usedPaths.has(candidate)) {
      candidate = `${subdir}/${baseStem}-${suffix}${ext}`;
      suffix += 1;
    }
    usedPaths.add(candidate);
    return candidate;
  };

  const tombstones: {
    sections?: string[];
    triggers?: string[];
    tables?: string[];
    scripts?: string[];
  } = {};

  // 1. Sections -> `prompts/*.md`
  const activeSectionFiles = new Set<string>();
  const sectionEntries = Object.entries(layer.sections ?? {}).sort(([a], [b]) =>
    compareUtf16(a, b),
  );
  let secIdx = 0;
  for (const [sectionId, patch] of sectionEntries) {
    if (patch === null) {
      tombstones.sections ??= [];
      tombstones.sections.push(sectionId);
      continue;
    }
    secIdx += 1;
    const relInner = allocateFilePath('prompts', sectionId, '.md', prevMap?.sections, secIdx);
    activeSectionFiles.add(relInner);
    const fm: Record<string, JsonValue> = {
      id: sectionId,
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.slot !== undefined && patch.slot !== 'body' ? { slot: patch.slot } : {}),
      ...(patch.mode !== undefined && patch.mode !== 'replace' ? { mode: patch.mode } : {}),
      ...(patch.before !== undefined
        ? { before: patch.before === null ? null : [...patch.before] }
        : {}),
      ...(patch.after !== undefined
        ? { after: patch.after === null ? null : [...patch.after] }
        : {}),
      ...(patch.actor !== undefined ? { actor: patch.actor } : {}),
    };
    const mdText = serializeMarkdownWithFrontmatter(fm, patch.content);
    writeTextFileAtomicIfChanged(join(options.layerDir, relInner), mdText);
  }
  if (prevMap !== undefined) {
    for (const oldRel of Object.values(prevMap.sections)) {
      const inner = stripPrefix(oldRel, relPrefix);
      if (!activeSectionFiles.has(inner)) {
        unlinkIfExists(join(options.layerDir, inner));
      }
    }
  }

  // 2. Triggers -> `lore/*.md`
  const activeTriggerFiles = new Set<string>();
  const triggerEntries = Object.entries(layer.triggers ?? {}).sort(([a], [b]) =>
    compareUtf16(a, b),
  );
  let trigIdx = 0;
  for (const [triggerId, patch] of triggerEntries) {
    if (patch === null) {
      tombstones.triggers ??= [];
      tombstones.triggers.push(triggerId);
      continue;
    }
    trigIdx += 1;
    const defaultDir = patch.channel === 'rule' ? 'triggers' : 'lore';
    const relInner = allocateFilePath(defaultDir, triggerId, '.md', prevMap?.triggers, trigIdx);
    activeTriggerFiles.add(relInner);
    const fm: Record<string, JsonValue> = {
      id: triggerId,
      ...(patch.channel !== undefined ? { channel: patch.channel } : {}),
      ...(patch.anchors !== undefined ? { anchors: [...patch.anchors] } : {}),
      ...(patch.secondaryAnchors !== undefined
        ? {
            secondaryAnchors:
              patch.secondaryAnchors === null
                ? null
                : {
                    mode: patch.secondaryAnchors.mode,
                    keywords: [...patch.secondaryAnchors.keywords],
                  },
          }
        : {}),
      ...(patch.guard !== undefined ? { guard: patch.guard } : {}),
      ...(patch.cue !== undefined ? { cue: patch.cue } : {}),
      ...(patch.scanWindowTurns !== undefined ? { scanWindowTurns: patch.scanWindowTurns } : {}),
      ...(patch.allowRecursion !== undefined ? { allowRecursion: patch.allowRecursion } : {}),
      ...(patch.lifecycle !== undefined
        ? {
            lifecycle: patch.lifecycle === null ? null : (patch.lifecycle as unknown as JsonObject),
          }
        : {}),
      ...(patch.actor !== undefined ? { actor: patch.actor } : {}),
    };
    const mdText = serializeMarkdownWithFrontmatter(fm, patch.content ?? '');
    writeTextFileAtomicIfChanged(join(options.layerDir, relInner), mdText);
  }
  if (prevMap !== undefined) {
    for (const oldRel of Object.values(prevMap.triggers)) {
      const inner = stripPrefix(oldRel, relPrefix);
      if (!activeTriggerFiles.has(inner)) {
        unlinkIfExists(join(options.layerDir, inner));
      }
    }
  }

  // 3. Cast -> `cast/*.yaml`
  const activeCastFiles = new Set<string>();
  const castData = readCastCapability(layer.capabilities);
  let castIdx = 0;
  for (const actor of Object.values(castData.actors).sort((a, b) => compareUtf16(a.id, b.id))) {
    castIdx += 1;
    const relInner = allocateFilePath('cast', actor.id, '.yaml', prevMap?.actors, castIdx);
    activeCastFiles.add(relInner);

    const diskPresentation: Record<string, JsonValue> = {};
    if (actor.presentation.avatar !== undefined) {
      diskPresentation['avatar'] = rewriteAssetUriForDisk(
        actor.presentation.avatar,
        options.scope,
        options.assetOwnerId,
        'root',
      );
    }
    if (actor.presentation.sprites !== undefined) {
      const diskSprites: Record<string, JsonValue> = {};
      for (const [emotion, spUri] of Object.entries(actor.presentation.sprites)) {
        diskSprites[emotion] = rewriteAssetUriForDisk(
          spUri,
          options.scope,
          options.assetOwnerId,
          'root',
        );
      }
      diskPresentation['sprites'] = diskSprites;
    }
    if (actor.presentation.accentHue !== undefined) {
      diskPresentation['accentHue'] = actor.presentation.accentHue;
    }
    if (actor.presentation.voice !== undefined) {
      diskPresentation['voice'] = actor.presentation.voice as unknown as JsonObject;
    }

    const actorYamlObj: JsonObject = {
      id: actor.id,
      name: actor.name,
      ...(actor.aliases !== undefined && actor.aliases.length > 0
        ? { aliases: [...actor.aliases] }
        : {}),
      ...(Object.keys(diskPresentation).length > 0 ? { presentation: diskPresentation } : {}),
    };
    writeTextFileAtomicIfChanged(
      join(options.layerDir, relInner),
      serializeCleanYaml(actorYamlObj),
    );
  }

  if (castData.playerPersona !== undefined) {
    const playerRel = 'cast/_player.yaml';
    activeCastFiles.add(playerRel);
    writeTextFileAtomicIfChanged(
      join(options.layerDir, playerRel),
      serializeCleanYaml({
        name: castData.playerPersona.name,
        ...(castData.playerPersona.description !== undefined
          ? { description: castData.playerPersona.description }
          : {}),
      }),
    );
  }
  if (prevMap !== undefined) {
    for (const oldRel of Object.values(prevMap.actors)) {
      const inner = stripPrefix(oldRel, relPrefix);
      if (!activeCastFiles.has(inner)) {
        unlinkIfExists(join(options.layerDir, inner));
      }
    }
    if (prevMap.playerPersonaPath !== undefined) {
      const inner = stripPrefix(prevMap.playerPersonaPath, relPrefix);
      if (!activeCastFiles.has(inner)) {
        unlinkIfExists(join(options.layerDir, inner));
      }
    }
  }

  // 4. Openings -> `openings/*.yaml`
  const activeOpeningFiles = new Set<string>();
  const openings = readOpeningsCapability(layer.capabilities);
  let openIdx = 0;
  for (const opening of openings) {
    openIdx += 1;
    const relInner = allocateFilePath('openings', opening.id, '.yaml', prevMap?.openings, openIdx);
    activeOpeningFiles.add(relInner);
    const openObj: JsonObject = {
      id: opening.id,
      title: opening.title,
      ...(opening.order !== undefined ? { order: opening.order } : {}),
      segments: opening.segments as unknown as readonly JsonValue[],
      ...(opening.stateOverrides !== undefined ? { stateOverrides: opening.stateOverrides } : {}),
    };
    writeTextFileAtomicIfChanged(join(options.layerDir, relInner), serializeCleanYaml(openObj));
  }
  if (prevMap !== undefined) {
    for (const oldRel of Object.values(prevMap.openings)) {
      const inner = stripPrefix(oldRel, relPrefix);
      if (!activeOpeningFiles.has(inner)) {
        unlinkIfExists(join(options.layerDir, inner));
      }
    }
  }

  // 5. Tables -> `tables/*.yaml`
  const activeTableFiles = new Set<string>();
  let tblIdx = 0;
  for (const [tableId, tableVal] of Object.entries(layer.tables ?? {}).sort(([a], [b]) =>
    compareUtf16(a, b),
  )) {
    if (tableVal === null) {
      tombstones.tables ??= [];
      tombstones.tables.push(tableId);
      continue;
    }
    tblIdx += 1;
    const relInner = allocateFilePath('tables', tableId, '.yaml', prevMap?.tables, tblIdx);
    activeTableFiles.add(relInner);
    const ext = posix.extname(relInner).toLowerCase();
    const serialized =
      ext === '.json' ? `${JSON.stringify(tableVal, null, 2)}\n` : serializeCleanYaml(tableVal);
    writeTextFileAtomicIfChanged(join(options.layerDir, relInner), serialized);
  }
  if (prevMap !== undefined) {
    for (const oldRel of Object.values(prevMap.tables)) {
      const inner = stripPrefix(oldRel, relPrefix);
      if (!activeTableFiles.has(inner)) {
        unlinkIfExists(join(options.layerDir, inner));
      }
    }
  }

  // 6. Scripts -> `scripts/*.js`
  const activeScriptFiles = new Set<string>();
  const scriptsMeta: Record<string, JsonObject> = {};
  let scrIdx = 0;
  for (const [scriptId, scriptDef] of Object.entries(layer.scripts ?? {}).sort(([a], [b]) =>
    compareUtf16(a, b),
  )) {
    if (scriptDef === null) {
      tombstones.scripts ??= [];
      tombstones.scripts.push(scriptId);
      continue;
    }
    scrIdx += 1;
    const relInner = allocateFilePath('scripts', scriptId, '.js', prevMap?.scripts, scrIdx);
    activeScriptFiles.add(relInner);
    if (scriptDef.description !== undefined && scriptDef.description.trim().length > 0) {
      scriptsMeta[scriptId] = { description: scriptDef.description.trim() };
    }
    const cleanCode = scriptDef.code.endsWith('\n') ? scriptDef.code : `${scriptDef.code}\n`;
    writeTextFileAtomicIfChanged(join(options.layerDir, relInner), cleanCode);
  }
  if (prevMap !== undefined) {
    for (const oldRel of Object.values(prevMap.scripts)) {
      const inner = stripPrefix(oldRel, relPrefix);
      if (!activeScriptFiles.has(inner)) {
        unlinkIfExists(join(options.layerDir, inner));
      }
    }
  }

  // 7. State -> `state.yaml`
  const statePathInner =
    prevMap?.statePath !== undefined ? stripPrefix(prevMap.statePath, relPrefix) : 'state.yaml';
  const hasState =
    (layer.state?.fieldsPatch !== undefined && Object.keys(layer.state.fieldsPatch).length > 0) ||
    (layer.state?.initialStateMerge !== undefined &&
      Object.keys(layer.state.initialStateMerge).length > 0);
  if (hasState && layer.state !== undefined) {
    const stateObj: JsonObject = {
      ...(layer.state.fieldsPatch !== undefined
        ? { fieldsPatch: layer.state.fieldsPatch as unknown as JsonObject }
        : {}),
      ...(layer.state.initialStateMerge !== undefined
        ? { initialStateMerge: layer.state.initialStateMerge }
        : {}),
    };
    writeTextFileAtomicIfChanged(
      join(options.layerDir, statePathInner),
      serializeCleanYaml(stateObj),
    );
  } else if (prevMap?.statePath !== undefined) {
    unlinkIfExists(join(options.layerDir, statePathInner));
  }

  // 8. Non-destructive `ui/` handling
  let uiManifestField: JsonValue | undefined;
  if (layer.sandboxUi === null) {
    uiManifestField = null;
  } else if (layer.sandboxUi !== undefined) {
    const entryInner =
      layer.sandboxUi.entryPath !== undefined
        ? stripPrefix(layer.sandboxUi.entryPath, relPrefix)
        : prevMap?.uiEntryPath !== undefined
          ? stripPrefix(prevMap.uiEntryPath, relPrefix)
          : 'ui/index.html';

    // Check if an existing multi-file `ui/` directory already compiles to this exact `html`!
    let matchesCompiledMultiFileUi = false;
    if (existsSync(join(options.layerDir, entryInner))) {
      try {
        const currentCompiled = compileWorkspaceUnitDirectory(
          options.unitRootDir,
          options.scope,
          options.assetOwnerId,
        );
        const matchedLayer = currentCompiled.compiledLayers.find((l) => l.id === layer.id);
        if (matchedLayer?.sandboxUi?.html === layer.sandboxUi.html) {
          matchesCompiledMultiFileUi = true;
        }
      } catch {
        matchesCompiledMultiFileUi = false;
      }
    }

    if (!matchesCompiledMultiFileUi) {
      // Rewrite any `vt-asset://<scope>/<ownerId>/<rel>` back to `../<rel>` for clean on-disk HTML!
      const ownUriPrefix = `vt-asset://${options.scope}/${options.assetOwnerId}/`;
      const diskHtml = layer.sandboxUi.html.replaceAll(ownUriPrefix, '../');
      writeTextFileAtomicIfChanged(
        join(options.layerDir, entryInner),
        diskHtml.endsWith('\n') ? diskHtml : `${diskHtml}\n`,
      );
    }

    uiManifestField = {
      entry: entryInner,
      ...(layer.sandboxUi.title !== undefined ? { title: layer.sandboxUi.title } : {}),
      ...(layer.sandboxUi.mode !== undefined ? { mode: layer.sandboxUi.mode } : {}),
      ...(layer.sandboxUi.heightPx !== undefined ? { heightPx: layer.sandboxUi.heightPx } : {}),
    };
  }

  // 9. Root manifest (`project.yaml` or `layer.yaml`)
  const defaultManifestName =
    relPrefix.length === 0 && options.scope === 'project' ? 'project.yaml' : 'layer.yaml';
  const manifestInner =
    prevMap?.manifestPath !== undefined
      ? stripPrefix(prevMap.manifestPath, relPrefix)
      : defaultManifestName;

  // Keep non-file-backed capabilities (`drama-xml`, `mechanics`, `a2ui`, `multi-actor`, `image-gen`, custom)
  const manifestCapabilities: Record<string, JsonValue> = {};
  if (layer.capabilities !== undefined) {
    for (const [capKey, capVal] of Object.entries(layer.capabilities)) {
      if (
        (capKey === BUILTIN_CAPABILITY_IDS.cast && activeCastFiles.size > 0) ||
        (capKey === BUILTIN_CAPABILITY_IDS.openings && activeOpeningFiles.size > 0)
      ) {
        // Check if cast/openings had extra custom properties beyond `actors`/`playerPersona` or `items`;
        // otherwise omit from `project.yaml` because `cast/*.yaml` and `openings/*.yaml` are authoritative!
        continue;
      }
      if (capVal !== undefined) {
        manifestCapabilities[capKey] = capVal as JsonValue;
      }
    }
  }

  const hasExplicitEmptyCapabilities =
    layer.capabilities !== undefined &&
    Object.keys(layer.capabilities).length === 0 &&
    activeCastFiles.size === 0 &&
    activeOpeningFiles.size === 0;

  const hasTombstones =
    (tombstones.sections?.length ?? 0) > 0 ||
    (tombstones.triggers?.length ?? 0) > 0 ||
    (tombstones.tables?.length ?? 0) > 0 ||
    (tombstones.scripts?.length ?? 0) > 0;

  const manifestObj: JsonObject = {
    id: layer.id,
    version: layer.version,
    title: layer.title,
    ...(layer.summary !== undefined ? { summary: layer.summary } : {}),
    kind:
      layer.kind ?? (relPrefix.length === 0 && options.scope === 'project' ? 'vrecipe' : 'vlayer'),
    ...(layer.folder !== undefined ? { folder: layer.folder } : {}),
    ...(layer.tags !== undefined && layer.tags.length > 0 ? { tags: [...layer.tags] } : {}),
    ...(layer.includes !== undefined && layer.includes.length > 0
      ? { includes: [...layer.includes] }
      : {}),
    ...(layer.remoteInputs !== undefined
      ? { remoteInputs: layer.remoteInputs as unknown as JsonObject }
      : {}),
    ...(layer.sectionOrder !== undefined
      ? {
          sectionOrder: layer.sectionOrder === null ? null : [...layer.sectionOrder],
        }
      : {}),
    ...(hasExplicitEmptyCapabilities
      ? { capabilities: {} }
      : Object.keys(manifestCapabilities).length > 0
        ? { capabilities: manifestCapabilities }
        : {}),
    ...(uiManifestField !== undefined ? { ui: uiManifestField } : {}),
    ...(layer.permissions !== undefined
      ? {
          permissions:
            layer.permissions === null ? null : (layer.permissions as unknown as JsonObject),
        }
      : {}),
    ...(Object.keys(scriptsMeta).length > 0 ? { scriptsMeta } : {}),
    ...(hasTombstones ? { tombstones: tombstones as unknown as JsonObject } : {}),
  };

  writeTextFileAtomicIfChanged(
    join(options.layerDir, manifestInner),
    serializeCleanYaml(manifestObj),
  );
  void parseWorkspaceRelPath(manifestInner);
}
