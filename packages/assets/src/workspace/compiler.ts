import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import {
  type AssetUri,
  BUILTIN_CAPABILITY_IDS,
  type CapabilityConfigValue,
  type CharacterId,
  type CharacterPresentationDef,
  type CharacterVoiceDef,
  classifyWorkspaceFileRole,
  compareUtf16,
  formatWorkspaceAssetUri,
  inferWorkspaceMimeType,
  isAssetUri,
  isBinaryMediaPath,
  isMediaAssetPath,
  isPlainObject,
  type JsonObject,
  type LayerFileSourceMap,
  type LayerId,
  type LayerKind,
  type LayerOpeningDef,
  type LayerSectionMode,
  type LayerSectionPatch,
  type LayerSectionSlot,
  type LayerTriggerPatch,
  type NarrativeSegment,
  narrativeSegmentSchema,
  normalizeFolderPath,
  normalizeLayerTags,
  normalizeSectionAnchors,
  type PromptLayerDef,
  parseAssetUri,
  parseCharacterId,
  parseLayerId,
  parsePromptLayerDef,
  parseWorkspaceRelPath,
  type RemoteLayerInputLock,
  remoteLayerInputLockSchema,
  type SandboxMechanicScriptDef,
  type SandboxPermissionsDef,
  type SandboxUiLayoutMode,
  SLUG_ID_PATTERN,
  type StateContractPatchDef,
  sandboxPermissionsDefSchema,
  stateContractDefSchema,
  stateContractPatchDefSchema,
  tryParseWorkspaceRelPath,
  type WorkspaceDiagnostic,
  type WorkspaceEntryNode,
  type WorkspaceRelPath,
  type WorkspaceScope,
} from '@virtualism/shared';
import { isJsonObject, parseSafeStructuredText } from '../classifier/yaml-loader.ts';
import { parseMarkdownWithFrontmatter } from './frontmatter.ts';
import {
  compileWorkspaceUiDirectory,
  resolveRelativeToUnitFile,
  type WorkspaceUiManifestConfig,
} from './ui-bundler.ts';

const IGNORED_ENTRY_NAMES: ReadonlySet<string> = new Set([
  '.DS_Store',
  'Thumbs.db',
  '.git',
  '.svn',
  'node_modules',
]);

export interface CompileWorkspaceUnitResult {
  readonly tree: readonly WorkspaceEntryNode[];
  readonly compiledLayers: readonly PromptLayerDef[];
  readonly sourceMap: LayerFileSourceMap;
  readonly diagnostics: readonly WorkspaceDiagnostic[];
}

interface ScannedDirectory {
  readonly tree: readonly WorkspaceEntryNode[];
  readonly allFiles: ReadonlySet<WorkspaceRelPath>;
  readonly subLayerIds: readonly LayerId[];
}

function shouldIgnoreFsEntry(name: string): boolean {
  return IGNORED_ENTRY_NAMES.has(name) || name.startsWith('.vt-tmp-') || name.endsWith('.tmp');
}

function scanUnitDirectory(
  unitDir: string,
  scope: WorkspaceScope,
  ownerId: LayerId,
): ScannedDirectory {
  const allFiles = new Set<WorkspaceRelPath>();
  const subLayerIdSet = new Set<LayerId>();

  const walk = (absDir: string, relPrefix: string): WorkspaceEntryNode[] => {
    if (!existsSync(absDir)) {
      return [];
    }
    const rawEntries = readdirSync(absDir, { withFileTypes: true });
    const dirs: WorkspaceEntryNode[] = [];
    const files: WorkspaceEntryNode[] = [];

    for (const entry of rawEntries) {
      if (shouldIgnoreFsEntry(entry.name)) {
        continue;
      }
      // Reject symlinks from authoring tree scanning to prevent symlink escapes.
      if (entry.isSymbolicLink()) {
        continue;
      }
      const rawRel = relPrefix.length > 0 ? `${relPrefix}/${entry.name}` : entry.name;
      const relPath = tryParseWorkspaceRelPath(rawRel);
      if (relPath === undefined) {
        continue;
      }
      const fullPath = join(absDir, entry.name);

      if (entry.isDirectory()) {
        if (relPrefix === 'layers' && SLUG_ID_PATTERN.test(entry.name)) {
          subLayerIdSet.add(parseLayerId(entry.name));
        }
        const children = walk(fullPath, relPath);
        dirs.push({
          kind: 'directory',
          name: entry.name,
          relPath,
          children,
        });
      } else if (entry.isFile()) {
        const st = statSync(fullPath);
        allFiles.add(relPath);
        const role = classifyWorkspaceFileRole(relPath);
        const isBinary = isBinaryMediaPath(relPath);
        const isMedia = isMediaAssetPath(relPath);
        const mimeType = inferWorkspaceMimeType(relPath);
        files.push({
          kind: 'file',
          name: entry.name,
          relPath,
          role,
          sizeBytes: st.size,
          updatedAtMs: Math.trunc(st.mtimeMs),
          isBinary,
          mimeType,
          ...(isMedia ? { assetUri: formatWorkspaceAssetUri(scope, ownerId, relPath) } : {}),
        });
      }
    }

    dirs.sort((a, b) => compareUtf16(a.name, b.name));
    files.sort((a, b) => compareUtf16(a.name, b.name));
    return [...dirs, ...files];
  };

  const tree = walk(unitDir, '');
  const subLayerIds = [...subLayerIdSet].sort(compareUtf16);
  return { tree, allFiles, subLayerIds };
}

function stripExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot <= 0 ? fileName : fileName.slice(0, dot);
}

function readOptionalString(
  obj: Readonly<Record<string, unknown>>,
  key: string,
): string | undefined {
  const val = obj[key];
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : undefined;
}

function readOptionalStringArray(
  obj: Readonly<Record<string, unknown>>,
  key: string,
): readonly string[] | undefined {
  const val = obj[key];
  if (!Array.isArray(val)) {
    return undefined;
  }
  const out: string[] = [];
  for (const item of val) {
    if (typeof item === 'string' && item.trim().length > 0) {
      out.push(item.trim());
    }
  }
  return out;
}

function parseLeadingJsDocDescription(code: string): string | undefined {
  const match = /^\s*\/\*\*([\s\S]*?)\*\//.exec(code);
  if (match?.[1] === undefined) {
    return undefined;
  }
  const docBody = match[1];
  const tagMatch = /@description\s+([^\n*]+)/.exec(docBody);
  if (tagMatch?.[1] !== undefined && tagMatch[1].trim().length > 0) {
    return tagMatch[1].trim();
  }
  const lines = docBody
    .split('\n')
    .map((line) => line.replace(/^\s*\*\s?/, '').trim())
    .filter((line) => line.length > 0 && !line.startsWith('@'));
  return lines.length > 0 ? lines.join(' ') : undefined;
}

function parseStateObject(raw: unknown): StateContractPatchDef | undefined {
  if (!isPlainObject(raw)) {
    return undefined;
  }
  if (Object.hasOwn(raw, 'fields') || Object.hasOwn(raw, 'initialState')) {
    const fullParsed = stateContractDefSchema.safeParse({
      fields: isPlainObject(raw['fields']) ? raw['fields'] : {},
      initialState: isPlainObject(raw['initialState']) ? raw['initialState'] : {},
    });
    if (fullParsed.success) {
      return {
        ...(Object.keys(fullParsed.data.fields).length > 0
          ? { fieldsPatch: fullParsed.data.fields }
          : {}),
        ...(Object.keys(fullParsed.data.initialState).length > 0
          ? { initialStateMerge: fullParsed.data.initialState }
          : {}),
      };
    }
  }
  const patchParsed = stateContractPatchDefSchema.safeParse(raw);
  return patchParsed.success ? patchParsed.data : undefined;
}

interface CompileSingleLayerDirInput {
  readonly unitRootDir: string;
  readonly layerDir: string;
  readonly relDirPrefix: string;
  readonly scope: WorkspaceScope;
  readonly assetOwnerId: LayerId;
  readonly layerId: LayerId;
  readonly expectedKind: LayerKind;
  readonly ownerProjectId?: LayerId;
  readonly unitAllFiles: ReadonlySet<WorkspaceRelPath>;
  readonly layerRelFiles: ReadonlySet<WorkspaceRelPath>;
}

interface CompileSingleLayerDirOutput {
  readonly layer: PromptLayerDef;
  readonly sourceMap: LayerFileSourceMap;
  readonly diagnostics: readonly WorkspaceDiagnostic[];
}

function prefixRel(prefix: string, inner: WorkspaceRelPath): WorkspaceRelPath {
  return prefix.length > 0 ? parseWorkspaceRelPath(`${prefix}/${inner}`) : inner;
}

function compileSingleLayerDir(
  input: Readonly<CompileSingleLayerDirInput>,
): CompileSingleLayerDirOutput {
  const diagnostics: WorkspaceDiagnostic[] = [];
  const manifestCandidates =
    input.expectedKind === 'vrecipe'
      ? (['project.yaml', 'project.yml', 'layer.yaml', 'layer.yml'] as const)
      : (['layer.yaml', 'layer.yml', 'project.yaml', 'project.yml'] as const);

  let manifestInnerPath: WorkspaceRelPath = parseWorkspaceRelPath(
    input.expectedKind === 'vrecipe' ? 'project.yaml' : 'layer.yaml',
  );
  for (const candidate of manifestCandidates) {
    const parsedCand = parseWorkspaceRelPath(candidate);
    if (input.layerRelFiles.has(parsedCand)) {
      manifestInnerPath = parsedCand;
      break;
    }
  }

  const manifestUnitPath = prefixRel(input.relDirPrefix, manifestInnerPath);
  let rawManifest: JsonObject = {};
  if (input.layerRelFiles.has(manifestInnerPath)) {
    try {
      const text = readFileSync(join(input.layerDir, manifestInnerPath), 'utf8');
      const parsed = parseSafeStructuredText(manifestUnitPath, text);
      if (isJsonObject(parsed)) {
        rawManifest = parsed;
      } else if (parsed !== null) {
        diagnostics.push({
          severity: 'error',
          code: 'INVALID_MANIFEST',
          message: `"${manifestUnitPath}" must contain a YAML/JSON object`,
          scope: input.scope,
          ownerId: input.assetOwnerId,
          relPath: manifestUnitPath,
        });
      }
    } catch (error) {
      diagnostics.push({
        severity: 'error',
        code: 'MANIFEST_PARSE_ERROR',
        message: error instanceof Error ? error.message : String(error),
        scope: input.scope,
        ownerId: input.assetOwnerId,
        relPath: manifestUnitPath,
      });
    }
  }

  const version = readOptionalString(rawManifest, 'version') ?? '1.0.0';
  const title = readOptionalString(rawManifest, 'title') ?? input.layerId;
  const summary = readOptionalString(rawManifest, 'summary');
  const rawKind = readOptionalString(rawManifest, 'kind');
  const kind: LayerKind =
    rawKind === 'vrecipe' || rawKind === 'vlayer' ? rawKind : input.expectedKind;

  let folder: string | undefined;
  const rawFolder = readOptionalString(rawManifest, 'folder');
  if (rawFolder !== undefined) {
    try {
      folder = normalizeFolderPath(rawFolder);
    } catch (error) {
      diagnostics.push({
        severity: 'warning',
        code: 'INVALID_FOLDER',
        message: error instanceof Error ? error.message : String(error),
        scope: input.scope,
        ownerId: input.assetOwnerId,
        relPath: manifestUnitPath,
      });
    }
  }

  const tags = normalizeLayerTags(readOptionalStringArray(rawManifest, 'tags'));

  const includes: LayerId[] = [];
  const rawIncludes = readOptionalStringArray(rawManifest, 'includes');
  if (rawIncludes !== undefined) {
    const seenIncludes = new Set<LayerId>();
    for (const rawInc of rawIncludes) {
      if (!SLUG_ID_PATTERN.test(rawInc)) {
        diagnostics.push({
          severity: 'warning',
          code: 'INVALID_INCLUDE_ID',
          message: `Invalid included layer ID "${rawInc}"`,
          scope: input.scope,
          ownerId: input.assetOwnerId,
          relPath: manifestUnitPath,
        });
        continue;
      }
      const incId = parseLayerId(rawInc);
      if (incId !== input.layerId && !seenIncludes.has(incId)) {
        seenIncludes.add(incId);
        includes.push(incId);
      }
    }
  }

  let remoteInputs: Record<LayerId, RemoteLayerInputLock> | undefined;
  if (isPlainObject(rawManifest['remoteInputs'])) {
    const acc: Record<LayerId, RemoteLayerInputLock> = {};
    for (const [k, v] of Object.entries(rawManifest['remoteInputs'])) {
      if (!SLUG_ID_PATTERN.test(k)) continue;
      const parsedLock = remoteLayerInputLockSchema.safeParse(v);
      if (parsedLock.success) {
        acc[parseLayerId(k)] = parsedLock.data;
      }
    }
    if (Object.keys(acc).length > 0) {
      remoteInputs = acc;
    }
  }

  const sectionOrderRaw = rawManifest['sectionOrder'];
  const sectionOrder: readonly string[] | null | undefined =
    sectionOrderRaw === null
      ? null
      : Array.isArray(sectionOrderRaw)
        ? normalizeSectionAnchors(sectionOrderRaw.filter((x): x is string => typeof x === 'string'))
        : undefined;

  let permissions: SandboxPermissionsDef | null | undefined;
  if (rawManifest['permissions'] === null) {
    permissions = null;
  } else if (isPlainObject(rawManifest['permissions'])) {
    const parsedPerm = sandboxPermissionsDefSchema.safeParse(rawManifest['permissions']);
    if (parsedPerm.success) {
      permissions = parsedPerm.data;
    }
  }

  // State contract: inline `manifest.state` merged/overridden by dedicated `state.yaml` / `state.yml` / `state.json`
  let statePatch = parseStateObject(rawManifest['state']);
  let statePath: WorkspaceRelPath | undefined;
  for (const cand of ['state.yaml', 'state.yml', 'state.json'] as const) {
    const parsedCand = parseWorkspaceRelPath(cand);
    if (input.layerRelFiles.has(parsedCand)) {
      const unitRel = prefixRel(input.relDirPrefix, parsedCand);
      statePath = unitRel;
      try {
        const rawText = readFileSync(join(input.layerDir, parsedCand), 'utf8');
        const parsedObj = parseSafeStructuredText(unitRel, rawText);
        const fileState = parseStateObject(parsedObj);
        if (fileState !== undefined) {
          statePatch = {
            ...(statePatch?.fieldsPatch !== undefined || fileState.fieldsPatch !== undefined
              ? {
                  fieldsPatch: {
                    ...(statePatch?.fieldsPatch ?? {}),
                    ...(fileState.fieldsPatch ?? {}),
                  },
                }
              : {}),
            ...(statePatch?.initialStateMerge !== undefined ||
            fileState.initialStateMerge !== undefined
              ? {
                  initialStateMerge: {
                    ...(statePatch?.initialStateMerge ?? {}),
                    ...(fileState.initialStateMerge ?? {}),
                  },
                }
              : {}),
          };
        } else {
          diagnostics.push({
            severity: 'error',
            code: 'INVALID_STATE_CONTRACT',
            message: `"${unitRel}" does not match StateContract schema`,
            scope: input.scope,
            ownerId: input.assetOwnerId,
            relPath: unitRel,
          });
        }
      } catch (error) {
        diagnostics.push({
          severity: 'error',
          code: 'STATE_PARSE_ERROR',
          message: error instanceof Error ? error.message : String(error),
          scope: input.scope,
          ownerId: input.assetOwnerId,
          relPath: unitRel,
        });
      }
      break;
    }
  }

  const sections: Record<string, LayerSectionPatch | null> = {};
  const sectionPaths: Record<string, WorkspaceRelPath> = {};

  // Parse `prompts/*.md`
  const promptFiles = [...input.layerRelFiles]
    .filter((p) => p.startsWith('prompts/') && p.toLowerCase().endsWith('.md'))
    .sort(compareUtf16);

  for (const promptInner of promptFiles) {
    const unitRel = prefixRel(input.relDirPrefix, promptInner);
    try {
      const rawMd = readFileSync(join(input.layerDir, promptInner), 'utf8');
      const { frontmatter, body } = parseMarkdownWithFrontmatter(rawMd, unitRel);
      const baseSlug = stripExtension(posix.basename(promptInner));
      const sectionId = readOptionalString(frontmatter, 'id') ?? baseSlug;
      const rawSlot = readOptionalString(frontmatter, 'slot');
      const slot: LayerSectionSlot | undefined =
        rawSlot === 'preamble' || rawSlot === 'body' || rawSlot === 'postamble'
          ? rawSlot
          : undefined;
      const rawMode = readOptionalString(frontmatter, 'mode');
      const mode: LayerSectionMode | undefined =
        rawMode === 'replace' || rawMode === 'append' || rawMode === 'prepend'
          ? rawMode
          : undefined;
      const secTitle = readOptionalString(frontmatter, 'title');
      const rawActor = readOptionalString(frontmatter, 'actor');
      let actor: CharacterId | undefined;
      if (rawActor !== undefined && SLUG_ID_PATTERN.test(rawActor)) {
        actor = parseCharacterId(rawActor);
      }
      const before =
        frontmatter['before'] === null
          ? null
          : normalizeSectionAnchors(readOptionalStringArray(frontmatter, 'before'), sectionId);
      const after =
        frontmatter['after'] === null
          ? null
          : normalizeSectionAnchors(readOptionalStringArray(frontmatter, 'after'), sectionId);

      sections[sectionId] = {
        ...(slot !== undefined ? { slot } : {}),
        ...(before !== undefined ? { before } : {}),
        ...(after !== undefined ? { after } : {}),
        ...(secTitle !== undefined ? { title: secTitle } : {}),
        ...(mode !== undefined ? { mode } : {}),
        content: body,
        ...(actor !== undefined ? { actor } : {}),
      };
      sectionPaths[sectionId] = unitRel;
    } catch (error) {
      diagnostics.push({
        severity: 'error',
        code: 'PROMPT_PARSE_ERROR',
        message: error instanceof Error ? error.message : String(error),
        scope: input.scope,
        ownerId: input.assetOwnerId,
        relPath: unitRel,
      });
    }
  }

  // Parse `lore/*.md` and `triggers/*.md`
  const triggers: Record<string, LayerTriggerPatch | null> = {};
  const triggerPaths: Record<string, WorkspaceRelPath> = {};
  const triggerFiles = [...input.layerRelFiles]
    .filter(
      (p) =>
        (p.startsWith('lore/') || p.startsWith('triggers/')) && p.toLowerCase().endsWith('.md'),
    )
    .sort(compareUtf16);

  for (const trigInner of triggerFiles) {
    const unitRel = prefixRel(input.relDirPrefix, trigInner);
    try {
      const rawMd = readFileSync(join(input.layerDir, trigInner), 'utf8');
      const { frontmatter, body } = parseMarkdownWithFrontmatter(rawMd, unitRel);
      const baseSlug = stripExtension(posix.basename(trigInner));
      const triggerId = readOptionalString(frontmatter, 'id') ?? baseSlug;
      const defaultChannel = trigInner.startsWith('triggers/') ? 'rule' : 'lore';
      const rawChannel = readOptionalString(frontmatter, 'channel');
      const channel: 'lore' | 'rule' =
        rawChannel === 'lore' || rawChannel === 'rule' ? rawChannel : defaultChannel;
      const anchors = readOptionalStringArray(frontmatter, 'anchors');
      const guard = frontmatter['guard'] === null ? null : readOptionalString(frontmatter, 'guard');
      const cue = frontmatter['cue'] === null ? null : readOptionalString(frontmatter, 'cue');
      const scanWindowTurns =
        typeof frontmatter['scanWindowTurns'] === 'number' &&
        Number.isInteger(frontmatter['scanWindowTurns']) &&
        frontmatter['scanWindowTurns'] > 0
          ? frontmatter['scanWindowTurns']
          : undefined;
      const allowRecursion =
        typeof frontmatter['allowRecursion'] === 'boolean'
          ? frontmatter['allowRecursion']
          : undefined;
      const rawActor = readOptionalString(frontmatter, 'actor');
      let actor: CharacterId | undefined;
      if (rawActor !== undefined && SLUG_ID_PATTERN.test(rawActor)) {
        actor = parseCharacterId(rawActor);
      }

      let secondaryAnchors: LayerTriggerPatch['secondaryAnchors'];
      if (frontmatter['secondaryAnchors'] === null) {
        secondaryAnchors = null;
      } else if (isPlainObject(frontmatter['secondaryAnchors'])) {
        const sa = frontmatter['secondaryAnchors'];
        const saMode = sa['mode'] === 'none' ? 'none' : sa['mode'] === 'all' ? 'all' : undefined;
        const saKeywords = readOptionalStringArray(sa, 'keywords');
        if (saMode !== undefined && saKeywords !== undefined) {
          secondaryAnchors = { mode: saMode, keywords: saKeywords };
        }
      }

      let lifecycle: LayerTriggerPatch['lifecycle'];
      if (frontmatter['lifecycle'] === null) {
        lifecycle = null;
      } else if (isPlainObject(frontmatter['lifecycle'])) {
        const lc = frontmatter['lifecycle'];
        const stickyTurns =
          typeof lc['stickyTurns'] === 'number' && Number.isInteger(lc['stickyTurns'])
            ? lc['stickyTurns']
            : undefined;
        const cooldownTurns =
          typeof lc['cooldownTurns'] === 'number' && Number.isInteger(lc['cooldownTurns'])
            ? lc['cooldownTurns']
            : undefined;
        let inclusionGroup: { readonly group: string; readonly priority: number } | undefined;
        if (isPlainObject(lc['inclusionGroup'])) {
          const ig = lc['inclusionGroup'];
          const grp = readOptionalString(ig, 'group');
          const prio = typeof ig['priority'] === 'number' ? ig['priority'] : undefined;
          if (grp !== undefined && prio !== undefined) {
            inclusionGroup = { group: grp, priority: prio };
          }
        }
        lifecycle = {
          ...(stickyTurns !== undefined ? { stickyTurns } : {}),
          ...(cooldownTurns !== undefined ? { cooldownTurns } : {}),
          ...(inclusionGroup !== undefined ? { inclusionGroup } : {}),
        };
      }

      triggers[triggerId] = {
        content: body,
        channel,
        ...(anchors !== undefined ? { anchors } : {}),
        ...(secondaryAnchors !== undefined ? { secondaryAnchors } : {}),
        ...(guard !== undefined ? { guard } : {}),
        ...(cue !== undefined ? { cue } : {}),
        ...(scanWindowTurns !== undefined ? { scanWindowTurns } : {}),
        ...(allowRecursion !== undefined ? { allowRecursion } : {}),
        ...(lifecycle !== undefined ? { lifecycle } : {}),
        ...(actor !== undefined ? { actor } : {}),
      };
      triggerPaths[triggerId] = unitRel;
    } catch (error) {
      diagnostics.push({
        severity: 'error',
        code: 'LORE_PARSE_ERROR',
        message: error instanceof Error ? error.message : String(error),
        scope: input.scope,
        ownerId: input.assetOwnerId,
        relPath: unitRel,
      });
    }
  }

  // Helper to resolve relative portrait/sprite paths from a config file to `AssetUri`
  const resolveAssetPathFromFile = (
    fromUnitRel: WorkspaceRelPath,
    rawRef: string,
  ): AssetUri | undefined => {
    const trimmed = rawRef.trim();
    if (isAssetUri(trimmed)) {
      return parseAssetUri(trimmed);
    }
    // Accept both relative-to-file (`../assets/...`) and relative-to-unit-root (`./assets/...` or `assets/...`)
    const rootDirect = tryParseWorkspaceRelPath(trimmed);
    const fromFile = resolveRelativeToUnitFile(fromUnitRel, trimmed);
    const candidate =
      fromFile !== undefined && input.unitAllFiles.has(fromFile)
        ? fromFile
        : rootDirect !== undefined && input.unitAllFiles.has(rootDirect)
          ? rootDirect
          : (fromFile ?? rootDirect);

    if (candidate === undefined) {
      diagnostics.push({
        severity: 'warning',
        code: 'INVALID_ASSET_PATH',
        message: `Invalid media path "${trimmed}"`,
        scope: input.scope,
        ownerId: input.assetOwnerId,
        relPath: fromUnitRel,
      });
      return undefined;
    }
    if (!input.unitAllFiles.has(candidate)) {
      diagnostics.push({
        severity: 'warning',
        code: 'MISSING_CAST_ASSET',
        message: `Referenced portrait/media "${trimmed}" (resolved to "${candidate}") does not exist on disk`,
        scope: input.scope,
        ownerId: input.assetOwnerId,
        relPath: fromUnitRel,
      });
    }
    return formatWorkspaceAssetUri(input.scope, input.assetOwnerId, candidate);
  };

  // Parse `cast/*.yaml` / `cast/*.yml` / `cast/*.json`
  const castActors: Record<string, JsonObject> = {};
  const actorPaths: Record<string, WorkspaceRelPath> = {};
  let playerPersona: JsonObject | undefined;
  let playerPersonaPath: WorkspaceRelPath | undefined;

  const castFiles = [...input.layerRelFiles]
    .filter(
      (p) =>
        p.startsWith('cast/') && (p.endsWith('.yaml') || p.endsWith('.yml') || p.endsWith('.json')),
    )
    .sort(compareUtf16);

  for (const castInner of castFiles) {
    const unitRel = prefixRel(input.relDirPrefix, castInner);
    const baseName = stripExtension(posix.basename(castInner));
    try {
      const rawText = readFileSync(join(input.layerDir, castInner), 'utf8');
      const parsed = parseSafeStructuredText(unitRel, rawText);
      if (!isPlainObject(parsed)) {
        continue;
      }

      if (baseName === '_player') {
        const pName = readOptionalString(parsed, 'name');
        if (pName !== undefined) {
          const pDesc = readOptionalString(parsed, 'description');
          playerPersona = {
            name: pName,
            ...(pDesc !== undefined ? { description: pDesc } : {}),
          };
          playerPersonaPath = unitRel;
        }
        continue;
      }

      const rawId = readOptionalString(parsed, 'id') ?? baseName;
      if (!SLUG_ID_PATTERN.test(rawId)) {
        diagnostics.push({
          severity: 'error',
          code: 'INVALID_CHARACTER_ID',
          message: `Invalid character ID "${rawId}" in "${unitRel}"`,
          scope: input.scope,
          ownerId: input.assetOwnerId,
          relPath: unitRel,
        });
        continue;
      }
      const actorId = parseCharacterId(rawId);
      const actorName = readOptionalString(parsed, 'name') ?? actorId;
      const aliases = readOptionalStringArray(parsed, 'aliases');

      const rawPres = isPlainObject(parsed['presentation']) ? parsed['presentation'] : {};
      const rawAvatar =
        readOptionalString(rawPres, 'avatar') ??
        readOptionalString(parsed, 'avatar') ??
        readOptionalString(parsed, 'portrait');
      const resolvedAvatar =
        rawAvatar !== undefined ? resolveAssetPathFromFile(unitRel, rawAvatar) : undefined;

      const rawSpritesSource = isPlainObject(rawPres['sprites'])
        ? rawPres['sprites']
        : isPlainObject(parsed['sprites'])
          ? parsed['sprites']
          : undefined;
      let resolvedSprites: Record<string, AssetUri> | undefined;
      if (rawSpritesSource !== undefined) {
        const spMap: Record<string, AssetUri> = {};
        for (const [spKey, spVal] of Object.entries(rawSpritesSource)) {
          if (typeof spVal === 'string' && spVal.trim().length > 0) {
            const spUri = resolveAssetPathFromFile(unitRel, spVal);
            if (spUri !== undefined) {
              spMap[spKey] = spUri;
            }
          }
        }
        if (Object.keys(spMap).length > 0) {
          resolvedSprites = spMap;
        }
      }

      const rawHue =
        typeof rawPres['accentHue'] === 'number'
          ? rawPres['accentHue']
          : typeof parsed['accentHue'] === 'number'
            ? parsed['accentHue']
            : undefined;
      const accentHue =
        rawHue !== undefined && Number.isFinite(rawHue) && rawHue >= 0 && rawHue <= 360
          ? rawHue
          : undefined;

      let voice: CharacterVoiceDef | undefined;
      const rawVoice = isPlainObject(rawPres['voice']) ? rawPres['voice'] : undefined;
      if (rawVoice !== undefined) {
        const providerId = readOptionalString(rawVoice, 'providerId');
        const voiceId = readOptionalString(rawVoice, 'voiceId');
        if (providerId !== undefined || voiceId !== undefined) {
          voice = {
            ...(providerId !== undefined ? { providerId } : {}),
            ...(voiceId !== undefined ? { voiceId } : {}),
          };
        }
      }

      const presentation: CharacterPresentationDef = {
        ...(resolvedAvatar !== undefined ? { avatar: resolvedAvatar } : {}),
        ...(resolvedSprites !== undefined ? { sprites: resolvedSprites } : {}),
        ...(accentHue !== undefined ? { accentHue } : {}),
        ...(voice !== undefined ? { voice } : {}),
      };

      castActors[actorId] = {
        id: actorId,
        name: actorName,
        ...(aliases !== undefined && aliases.length > 0 ? { aliases: [...aliases] } : {}),
        presentation: presentation as unknown as JsonObject,
      };
      actorPaths[actorId] = unitRel;

      // Ergonomic sugar: if the AI or author wrote `persona: | ...` directly inside `cast/<id>.yaml`
      // and no explicit `prompts/persona:<id>` section was already defined, synthesize `persona:<id>`!
      const inlinePersona = readOptionalString(parsed, 'persona');
      const personaSecId = `persona:${actorId}`;
      if (inlinePersona !== undefined && sections[personaSecId] === undefined) {
        sections[personaSecId] = {
          title: readOptionalString(parsed, 'personaTitle') ?? `人物志 · ${actorName}`,
          actor: actorId,
          content: inlinePersona,
        };
      }
    } catch (error) {
      diagnostics.push({
        severity: 'error',
        code: 'CAST_PARSE_ERROR',
        message: error instanceof Error ? error.message : String(error),
        scope: input.scope,
        ownerId: input.assetOwnerId,
        relPath: unitRel,
      });
    }
  }

  // Parse `openings/*.yaml` / `*.yml` / `*.json` / `*.md`
  const openingsItems: Record<string, LayerOpeningDef | null> = {};
  const openingPaths: Record<string, WorkspaceRelPath> = {};
  const openingFiles = [...input.layerRelFiles]
    .filter(
      (p) =>
        p.startsWith('openings/') &&
        (p.endsWith('.yaml') || p.endsWith('.yml') || p.endsWith('.json') || p.endsWith('.md')),
    )
    .sort(compareUtf16);

  for (const openInner of openingFiles) {
    const unitRel = prefixRel(input.relDirPrefix, openInner);
    const baseSlug = stripExtension(posix.basename(openInner));
    try {
      const rawText = readFileSync(join(input.layerDir, openInner), 'utf8');
      if (openInner.endsWith('.md')) {
        const { frontmatter, body } = parseMarkdownWithFrontmatter(rawText, unitRel);
        const openId = readOptionalString(frontmatter, 'id') ?? baseSlug;
        const openTitle = readOptionalString(frontmatter, 'title') ?? openId;
        const order =
          typeof frontmatter['order'] === 'number' && Number.isFinite(frontmatter['order'])
            ? frontmatter['order']
            : undefined;
        const stateOverrides =
          frontmatter['stateOverrides'] !== undefined && isJsonObject(frontmatter['stateOverrides'])
            ? frontmatter['stateOverrides']
            : undefined;
        let segments: NarrativeSegment[] = [];
        if (Array.isArray(frontmatter['segments'])) {
          for (const seg of frontmatter['segments']) {
            const parsedSeg = narrativeSegmentSchema.safeParse(seg);
            if (parsedSeg.success) {
              segments.push(parsedSeg.data);
            }
          }
        }
        if (segments.length === 0 && body.length > 0) {
          segments = [
            {
              kind: 'narration',
              id: `${openId}-0`,
              markdown: body,
              closed: true,
            },
          ];
        }
        openingsItems[openId] = {
          id: openId,
          ...(order !== undefined ? { order } : {}),
          title: openTitle,
          segments,
          ...(stateOverrides !== undefined ? { stateOverrides } : {}),
        };
        openingPaths[openId] = unitRel;
      } else {
        const parsed = parseSafeStructuredText(unitRel, rawText);
        if (!isJsonObject(parsed)) continue;
        const openId = readOptionalString(parsed, 'id') ?? baseSlug;
        const openTitle = readOptionalString(parsed, 'title') ?? openId;
        const order =
          typeof parsed['order'] === 'number' && Number.isFinite(parsed['order'])
            ? parsed['order']
            : undefined;
        const stateOverrides =
          parsed['stateOverrides'] !== undefined && isJsonObject(parsed['stateOverrides'])
            ? parsed['stateOverrides']
            : undefined;
        const segments: NarrativeSegment[] = [];
        if (Array.isArray(parsed['segments'])) {
          for (const seg of parsed['segments']) {
            const parsedSeg = narrativeSegmentSchema.safeParse(seg);
            if (parsedSeg.success) {
              segments.push(parsedSeg.data);
            }
          }
        }
        openingsItems[openId] = {
          id: openId,
          ...(order !== undefined ? { order } : {}),
          title: openTitle,
          segments,
          ...(stateOverrides !== undefined ? { stateOverrides } : {}),
        };
        openingPaths[openId] = unitRel;
      }
    } catch (error) {
      diagnostics.push({
        severity: 'error',
        code: 'OPENING_PARSE_ERROR',
        message: error instanceof Error ? error.message : String(error),
        scope: input.scope,
        ownerId: input.assetOwnerId,
        relPath: unitRel,
      });
    }
  }

  // Parse `tables/*.yaml` / `*.yml` / `*.json`
  const tables: Record<string, JsonObject | null> = {};
  const tablePaths: Record<string, WorkspaceRelPath> = {};
  const tableFiles = [...input.layerRelFiles]
    .filter(
      (p) =>
        p.startsWith('tables/') &&
        (p.endsWith('.yaml') || p.endsWith('.yml') || p.endsWith('.json')),
    )
    .sort(compareUtf16);

  for (const tableInner of tableFiles) {
    const unitRel = prefixRel(input.relDirPrefix, tableInner);
    const tableId = stripExtension(posix.basename(tableInner));
    try {
      const rawText = readFileSync(join(input.layerDir, tableInner), 'utf8');
      const parsed = parseSafeStructuredText(unitRel, rawText);
      if (isJsonObject(parsed)) {
        tables[tableId] = parsed;
        tablePaths[tableId] = unitRel;
      } else {
        diagnostics.push({
          severity: 'error',
          code: 'INVALID_TABLE_OBJECT',
          message: `Table "${unitRel}" must be a YAML/JSON key-value object`,
          scope: input.scope,
          ownerId: input.assetOwnerId,
          relPath: unitRel,
        });
      }
    } catch (error) {
      diagnostics.push({
        severity: 'error',
        code: 'TABLE_PARSE_ERROR',
        message: error instanceof Error ? error.message : String(error),
        scope: input.scope,
        ownerId: input.assetOwnerId,
        relPath: unitRel,
      });
    }
  }

  // Parse `scripts/*.js`
  const scripts: Record<string, SandboxMechanicScriptDef | null> = {};
  const scriptPaths: Record<string, WorkspaceRelPath> = {};
  const scriptsMeta = isPlainObject(rawManifest['scriptsMeta']) ? rawManifest['scriptsMeta'] : {};
  const scriptFiles = [...input.layerRelFiles]
    .filter((p) => p.startsWith('scripts/') && p.endsWith('.js'))
    .sort(compareUtf16);

  for (const scriptInner of scriptFiles) {
    const unitRel = prefixRel(input.relDirPrefix, scriptInner);
    const scriptId = stripExtension(posix.basename(scriptInner));
    try {
      const code = readFileSync(join(input.layerDir, scriptInner), 'utf8');
      const metaObj = isPlainObject(scriptsMeta[scriptId]) ? scriptsMeta[scriptId] : undefined;
      const description =
        (metaObj !== undefined ? readOptionalString(metaObj, 'description') : undefined) ??
        parseLeadingJsDocDescription(code);
      scripts[scriptId] = {
        id: scriptId,
        ...(description !== undefined ? { description } : {}),
        code,
      };
      scriptPaths[scriptId] = unitRel;
    } catch (error) {
      diagnostics.push({
        severity: 'error',
        code: 'SCRIPT_READ_ERROR',
        message: error instanceof Error ? error.message : String(error),
        scope: input.scope,
        ownerId: input.assetOwnerId,
        relPath: unitRel,
      });
    }
  }

  // Capabilities: start from `manifest.capabilities`, merge `cast/` and `openings/`
  const capabilities: Record<string, CapabilityConfigValue | null> = {};
  let hasExplicitCapabilitiesKey = false;
  if (isPlainObject(rawManifest['capabilities'])) {
    hasExplicitCapabilitiesKey = true;
    for (const [capKey, capVal] of Object.entries(rawManifest['capabilities'])) {
      if (capVal === null || typeof capVal === 'boolean' || isPlainObject(capVal)) {
        capabilities[capKey] = capVal;
      }
    }
  }

  if (Object.keys(castActors).length > 0 || playerPersona !== undefined) {
    const existingCast = isPlainObject(capabilities[BUILTIN_CAPABILITY_IDS.cast])
      ? (capabilities[BUILTIN_CAPABILITY_IDS.cast] as JsonObject)
      : {};
    const existingActors = isPlainObject(existingCast['actors']) ? existingCast['actors'] : {};
    capabilities[BUILTIN_CAPABILITY_IDS.cast] = {
      ...existingCast,
      actors: {
        ...existingActors,
        ...castActors,
      },
      ...(playerPersona !== undefined ? { playerPersona } : {}),
    };
  }

  if (Object.keys(openingsItems).length > 0) {
    const existingOpenings = isPlainObject(capabilities[BUILTIN_CAPABILITY_IDS.openings])
      ? (capabilities[BUILTIN_CAPABILITY_IDS.openings] as JsonObject)
      : {};
    const existingItems = isPlainObject(existingOpenings['items']) ? existingOpenings['items'] : {};
    capabilities[BUILTIN_CAPABILITY_IDS.openings] = {
      ...existingOpenings,
      items: {
        ...existingItems,
        ...(openingsItems as unknown as JsonObject),
      },
    };
  }

  // Apply explicit patch tombstones (`null` overrides over inherited layers)
  if (isPlainObject(rawManifest['tombstones'])) {
    const tombs = rawManifest['tombstones'];
    for (const secId of readOptionalStringArray(tombs, 'sections') ?? []) {
      if (sections[secId] === undefined) sections[secId] = null;
    }
    for (const trigId of readOptionalStringArray(tombs, 'triggers') ?? []) {
      if (triggers[trigId] === undefined) triggers[trigId] = null;
    }
    for (const tblId of readOptionalStringArray(tombs, 'tables') ?? []) {
      if (tables[tblId] === undefined) tables[tblId] = null;
    }
    for (const scrId of readOptionalStringArray(tombs, 'scripts') ?? []) {
      if (scripts[scrId] === undefined) scripts[scrId] = null;
    }
  }

  // Multi-file `ui/` compilation
  let sandboxUi: PromptLayerDef['sandboxUi'];
  let uiFiles: readonly WorkspaceRelPath[] = [];
  let uiEntryPath: WorkspaceRelPath | undefined;

  if (rawManifest['ui'] === null || rawManifest['sandboxUi'] === null) {
    sandboxUi = null;
  } else {
    let uiConfig: WorkspaceUiManifestConfig | undefined;
    if (isPlainObject(rawManifest['ui'])) {
      const u = rawManifest['ui'];
      const entry = readOptionalString(u, 'entry');
      const uiTitle = readOptionalString(u, 'title');
      const rawMode = readOptionalString(u, 'mode');
      const mode: SandboxUiLayoutMode | undefined =
        rawMode === 'hud' || rawMode === 'sidebar' || rawMode === 'stage' ? rawMode : undefined;
      const heightPx =
        typeof u['heightPx'] === 'number' && Number.isInteger(u['heightPx']) && u['heightPx'] > 0
          ? u['heightPx']
          : undefined;
      uiConfig = {
        ...(entry !== undefined ? { entry } : {}),
        ...(uiTitle !== undefined ? { title: uiTitle } : {}),
        ...(mode !== undefined ? { mode } : {}),
        ...(heightPx !== undefined ? { heightPx } : {}),
      };
    }

    // Build combined file view so sub-layers or primary layer resolve unit-wide `assets/**`
    const uiRes = compileWorkspaceUiDirectory({
      unitDir: input.layerDir,
      scope: input.scope,
      ownerId: input.assetOwnerId,
      allFiles: input.layerRelFiles,
      ...(uiConfig !== undefined ? { uiConfig } : {}),
    });
    uiFiles = uiRes.uiFiles.map((f) => prefixRel(input.relDirPrefix, f));
    if (uiRes.entryPath !== undefined) {
      uiEntryPath = prefixRel(input.relDirPrefix, uiRes.entryPath);
    }
    for (const d of uiRes.diagnostics) {
      diagnostics.push({
        ...d,
        ...(d.relPath !== undefined ? { relPath: prefixRel(input.relDirPrefix, d.relPath) } : {}),
      });
    }
    if (uiRes.surface !== undefined) {
      sandboxUi = {
        ...uiRes.surface,
        ...(uiEntryPath !== undefined ? { entryPath: uiEntryPath } : {}),
      };
    }
  }

  const candidateLayer: PromptLayerDef = {
    id: input.layerId,
    version,
    title,
    ...(summary !== undefined ? { summary } : {}),
    kind,
    ...(input.ownerProjectId !== undefined ? { ownerProjectId: input.ownerProjectId } : {}),
    ...(folder !== undefined ? { folder } : {}),
    ...(tags !== undefined ? { tags } : {}),
    ...(includes.length > 0 ? { includes } : {}),
    ...(remoteInputs !== undefined ? { remoteInputs } : {}),
    ...(sectionOrder !== undefined ? { sectionOrder } : {}),
    ...(Object.keys(sections).length > 0 ? { sections } : {}),
    ...(Object.keys(triggers).length > 0 ? { triggers } : {}),
    ...(statePatch !== undefined ? { state: statePatch } : {}),
    ...(hasExplicitCapabilitiesKey || Object.keys(capabilities).length > 0 ? { capabilities } : {}),
    ...(Object.keys(tables).length > 0 ? { tables } : {}),
    ...(Object.keys(scripts).length > 0 ? { scripts } : {}),
    ...(sandboxUi !== undefined ? { sandboxUi } : {}),
    ...(permissions !== undefined ? { permissions } : {}),
  };

  let validatedLayer: PromptLayerDef;
  try {
    validatedLayer = parsePromptLayerDef(candidateLayer);
  } catch (error) {
    diagnostics.push({
      severity: 'error',
      code: 'LAYER_VALIDATION_FAILED',
      message: error instanceof Error ? error.message : String(error),
      scope: input.scope,
      ownerId: input.assetOwnerId,
      relPath: manifestUnitPath,
    });
    validatedLayer = {
      id: input.layerId,
      version: '1.0.0',
      title,
      kind,
      ...(input.ownerProjectId !== undefined ? { ownerProjectId: input.ownerProjectId } : {}),
    };
  }

  const sourceMap: LayerFileSourceMap = {
    scope: input.scope,
    ownerId: input.assetOwnerId,
    manifestPath: manifestUnitPath,
    ...(statePath !== undefined ? { statePath } : {}),
    sections: sectionPaths,
    triggers: triggerPaths,
    actors: actorPaths,
    ...(playerPersonaPath !== undefined ? { playerPersonaPath } : {}),
    openings: openingPaths,
    tables: tablePaths,
    scripts: scriptPaths,
    uiFiles,
    ...(uiEntryPath !== undefined ? { uiEntryPath } : {}),
  };

  return {
    layer: validatedLayer,
    sourceMap,
    diagnostics,
  };
}

/**
 * Compiles a workspace unit directory (`projects/<id>/` or `modules/<id>/`, plus any
 * project-local `layers/<subId>/` directories) into canonical `PromptLayerDef[]`, a complete
 * `WorkspaceEntryNode[]` file tree, `LayerFileSourceMap`, and non-fatal `WorkspaceDiagnostic[]`.
 */
export function compileWorkspaceUnitDirectory(
  unitDir: string,
  scope: WorkspaceScope,
  ownerId: LayerId,
): CompileWorkspaceUnitResult {
  const scanned = scanUnitDirectory(unitDir, scope, ownerId);

  // Filter out `layers/<subId>/**` from the primary layer's own domain files so sub-layer files don't double-compile.
  const primaryRelFiles = new Set<WorkspaceRelPath>();
  for (const rel of scanned.allFiles) {
    if (!rel.startsWith('layers/')) {
      primaryRelFiles.add(rel);
    }
  }

  const primaryRes = compileSingleLayerDir({
    unitRootDir: unitDir,
    layerDir: unitDir,
    relDirPrefix: '',
    scope,
    assetOwnerId: ownerId,
    layerId: ownerId,
    expectedKind: scope === 'project' ? 'vrecipe' : 'vlayer',
    unitAllFiles: scanned.allFiles,
    layerRelFiles: primaryRelFiles,
  });

  const compiledLayers: PromptLayerDef[] = [primaryRes.layer];
  const diagnostics: WorkspaceDiagnostic[] = [...primaryRes.diagnostics];

  if (scope === 'project') {
    for (const subId of scanned.subLayerIds) {
      const subPrefix = `layers/${subId}`;
      const subFiles = new Set<WorkspaceRelPath>();
      for (const rel of scanned.allFiles) {
        if (rel.startsWith(`${subPrefix}/`)) {
          const inner = tryParseWorkspaceRelPath(rel.slice(subPrefix.length + 1));
          if (inner !== undefined) {
            subFiles.add(inner);
          }
        }
      }
      // Also expose parent `assets/**` to sub-layers if needed
      const subRes = compileSingleLayerDir({
        unitRootDir: unitDir,
        layerDir: join(unitDir, 'layers', subId),
        relDirPrefix: subPrefix,
        scope: 'project',
        assetOwnerId: ownerId,
        layerId: subId,
        expectedKind: 'vlayer',
        ownerProjectId: ownerId,
        unitAllFiles: scanned.allFiles,
        layerRelFiles: subFiles,
      });
      compiledLayers.push(subRes.layer);
      diagnostics.push(...subRes.diagnostics);
    }
  }

  return {
    tree: scanned.tree,
    compiledLayers,
    sourceMap: primaryRes.sourceMap,
    diagnostics,
  };
}
