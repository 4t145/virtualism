import type { Agent } from '@deepseek-ai/dsh-agent';
import { defineTool, type ToolDefinition, type ToolRegistry } from '@deepseek-ai/dsh-tools';
import { findDynamicMacroMatch, type VirtualismPromptsService } from '@virtualism/prompt-composer';
import {
  BUILTIN_CAPABILITY_IDS,
  type CasAssetUri,
  type CasSha256,
  DomainError,
  type FoldedLayerComposition,
  foldLayerStack,
  formatCasAssetUri,
  hasStageNarrativeBridge,
  IMAGE_ASPECT_RATIOS,
  type ImageAspectRatio,
  imageAspectRatioSchema,
  inspectLayerPrimitives,
  isPlainObject,
  isProjectLocalLayer,
  isSharedLibraryLayer,
  isTopLevelProject,
  type JsonObject,
  type JsonValue,
  jsonObjectSchema,
  type LayerId,
  type LayerKind,
  type LayerSectionPatch,
  type LayerTriggerPatch,
  layerSectionPatchSchema,
  layerTriggerPatchSchema,
  linearizeLayerIncludes,
  MAX_IMAGE_GEN_REFERENCE_ASSETS,
  mergeWorldState,
  type PromptLayerDef,
  parseCasAssetUri,
  parseCasSha256,
  parseLayerId,
  parsePromptLayerDef,
  promptLayerDefSchema,
  readCastCapability,
  readOpeningsCapability,
  type SandboxMechanicScriptDef,
  type SandboxPermissionsDef,
  type SandboxUiLayoutMode,
  type SandboxUiSurfaceDef,
  type StateContractPatchDef,
  sandboxMechanicScriptDefSchema,
  sandboxPermissionsDefSchema,
  stateContractPatchDefSchema,
  type VirtualismAssetsServiceFace,
  type VirtualismImageGenFace,
} from '@virtualism/shared';
import {
  extractSandboxStatePatch,
  type SandboxActorSnapshot,
  type SandboxScriptRunner,
  STUDIO_TEST_PREVIEW_NAMESPACE,
  STUDIO_TEST_PREVIEW_SEED,
} from '../sandbox.ts';

export const STUDIO_INSPECT_WORKSPACE_TOOL_NAME = 'studio_inspect_workspace' as const;
export const STUDIO_READ_LAYER_TOOL_NAME = 'studio_read_layer' as const;
export const STUDIO_UPSERT_LAYER_TOOL_NAME = 'studio_upsert_layer' as const;
export const STUDIO_DESIGN_FRONTEND_TOOL_NAME = 'studio_design_frontend' as const;
export const STUDIO_TEST_MECHANIC_TOOL_NAME = 'studio_test_mechanic' as const;
export const STUDIO_DELETE_LAYER_TOOL_NAME = 'studio_delete_layer' as const;
export const STUDIO_GENERATE_IMAGE_TOOL_NAME = 'studio_generate_image' as const;

export const STUDIO_TOOL_NAMES = [
  STUDIO_INSPECT_WORKSPACE_TOOL_NAME,
  STUDIO_READ_LAYER_TOOL_NAME,
  STUDIO_UPSERT_LAYER_TOOL_NAME,
  STUDIO_DESIGN_FRONTEND_TOOL_NAME,
  STUDIO_TEST_MECHANIC_TOOL_NAME,
  STUDIO_DELETE_LAYER_TOOL_NAME,
  STUDIO_GENERATE_IMAGE_TOOL_NAME,
] as const;

export type StudioToolName = (typeof STUDIO_TOOL_NAMES)[number];

const MIN_HUD_HEIGHT_PX = 120;
const MAX_HUD_HEIGHT_PX = 720;
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(['__proto__', 'prototype', 'constructor']);
const CAS_URI_SCAN_PATTERN = /cas:\/\/sha256\/([A-Za-z0-9_-]+)/gi;
const HEX_SHA256_PATTERN = /^[0-9a-f]{64}$/i;

export interface StudioToolsDeps {
  readonly assets: VirtualismAssetsServiceFace;
  readonly prompts: VirtualismPromptsService;
  readonly sandboxRunner: SandboxScriptRunner;
  readonly imageGen?: VirtualismImageGenFace;
  readonly getImageGen?: () => VirtualismImageGenFace | undefined;
}

export interface StudioToolsBundle {
  readonly inspectWorkspaceTool: ToolDefinition;
  readonly readLayerTool: ToolDefinition;
  readonly upsertLayerTool: ToolDefinition;
  readonly designFrontendTool: ToolDefinition;
  readonly testMechanicTool: ToolDefinition;
  readonly deleteLayerTool: ToolDefinition;
  readonly generateImageTool: ToolDefinition;
  readonly toolRegistry: Pick<ToolRegistry, 'get' | 'getAll'>;
}

type ToolViewerScope = Parameters<ToolRegistry['get']>[1];

type MutableJsonValue =
  | null
  | boolean
  | number
  | string
  | MutableJsonValue[]
  | { [key: string]: MutableJsonValue };

type MutableJsonObject = { [key: string]: MutableJsonValue };

function toMutableJsonValue(value: unknown): MutableJsonValue {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (Array.isArray(value)) {
    const out: MutableJsonValue[] = [];
    for (const item of value) {
      if (item !== undefined) {
        out.push(toMutableJsonValue(item));
      }
    }
    return out;
  }
  if (typeof value === 'object') {
    const out: MutableJsonObject = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined && !FORBIDDEN_KEYS.has(k) && Object.hasOwn(value, k)) {
        out[k] = toMutableJsonValue(v);
      }
    }
    return out;
  }
  return null;
}

function toMutableJsonObject(obj: Readonly<Record<string, unknown>>): MutableJsonObject {
  const out: MutableJsonObject = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined && !FORBIDDEN_KEYS.has(k) && Object.hasOwn(obj, k)) {
      out[k] = toMutableJsonValue(v);
    }
  }
  return out;
}

function isAgentScope(scope: ToolViewerScope): scope is Pick<Agent, 'session'> {
  if (typeof scope !== 'object' || scope === null || !('session' in scope)) {
    return false;
  }
  const candidate: unknown = Reflect.get(scope, 'session');
  return typeof candidate === 'object' && candidate !== null && 'id' in candidate;
}

function isStudioScopeAllowed(deps: Readonly<StudioToolsDeps>, scope: ToolViewerScope): boolean {
  // Unscoped lookup (e.g. dsh-system-prompt known tool inspection) exposes all studio tools.
  if (!isAgentScope(scope)) {
    return true;
  }
  return deps.prompts.isStudioSession(scope.session);
}

function mergeJsonObjectRfc7396(
  base: Readonly<JsonObject>,
  patch: Readonly<JsonObject>,
): JsonObject {
  const next: Record<string, JsonValue> = {};
  for (const [k, v] of Object.entries(base)) {
    if (!FORBIDDEN_KEYS.has(k) && Object.hasOwn(base, k)) {
      next[k] = v;
    }
  }
  for (const [k, v] of Object.entries(patch)) {
    if (FORBIDDEN_KEYS.has(k) || !Object.hasOwn(patch, k)) {
      continue;
    }
    if (v === null) {
      delete next[k];
      continue;
    }
    if (isPlainObject(v)) {
      const prev = next[k];
      const baseChild: JsonObject = isPlainObject(prev) ? prev : {};
      next[k] = mergeJsonObjectRfc7396(baseChild, v);
    } else {
      next[k] = v;
    }
  }
  return next;
}

/**
 * Merges an incremental `initialStateMerge` patch while preserving explicit `null` tombstones
 * (which remain load-bearing in `LayerMonoid` state folding to remove inherited keys).
 */
function mergeStateDefaultsPreservingNulls(
  base: Readonly<JsonObject>,
  patch: Readonly<JsonObject>,
): JsonObject {
  const next: Record<string, JsonValue> = {};
  for (const [k, v] of Object.entries(base)) {
    if (!FORBIDDEN_KEYS.has(k) && Object.hasOwn(base, k)) {
      next[k] = v;
    }
  }
  for (const [k, v] of Object.entries(patch)) {
    if (FORBIDDEN_KEYS.has(k) || !Object.hasOwn(patch, k)) {
      continue;
    }
    if (isPlainObject(v)) {
      const prev = next[k];
      if (isPlainObject(prev)) {
        next[k] = mergeStateDefaultsPreservingNulls(prev, v);
      } else {
        next[k] = v;
      }
    } else {
      next[k] = v;
    }
  }
  return next;
}

function formatErrorResponse(
  errorCode: string,
  error: string,
  extra?: Readonly<Record<string, unknown>>,
): MutableJsonObject & { ok: false } {
  return {
    ...(extra !== undefined ? toMutableJsonObject(extra) : {}),
    ok: false,
    errorCode,
    error,
  };
}

function handleCaughtError(err: unknown, fallbackCode: string): MutableJsonObject & { ok: false } {
  if (err instanceof DomainError) {
    return formatErrorResponse(err.code, err.message);
  }
  if (err instanceof Error) {
    return formatErrorResponse(fallbackCode, err.message);
  }
  return formatErrorResponse(fallbackCode, String(err));
}

export interface FoldedCompositionSummary {
  readonly layerOrder: readonly LayerId[];
  readonly sections: readonly {
    readonly id: string;
    readonly slot: string;
    readonly title?: string;
    readonly winningLayerId?: LayerId;
  }[];
  readonly triggers: readonly {
    readonly id: string;
    readonly channel: 'lore' | 'rule';
    readonly anchors: readonly string[];
    readonly guard?: string;
  }[];
  readonly stateFields: readonly string[];
  readonly hasStateTracking: boolean;
  readonly initialWorldState: JsonObject;
  readonly capabilities: readonly string[];
  readonly castActors: readonly {
    readonly id: string;
    readonly name: string;
    readonly avatar?: string;
    readonly spriteKeys: readonly string[];
  }[];
  readonly openings: readonly {
    readonly id: string;
    readonly title: string;
  }[];
  readonly tables: readonly string[];
  readonly scripts: readonly {
    readonly key: string;
    readonly id: string;
    readonly description?: string;
  }[];
  readonly sandboxUi:
    | {
        readonly present: true;
        readonly mode: SandboxUiLayoutMode;
        readonly title?: string;
        readonly heightPx?: number;
        readonly htmlBytes: number;
      }
    | { readonly present: false };
  readonly activeToolNames: readonly string[];
}

export function summarizeFoldedComposition(
  folded: Readonly<FoldedLayerComposition>,
): FoldedCompositionSummary {
  const cast = readCastCapability(folded.capabilities);
  const castActors = Object.values(cast.actors).map((actor) => ({
    id: actor.id,
    name: actor.name,
    ...(actor.presentation.avatar !== undefined ? { avatar: actor.presentation.avatar } : {}),
    spriteKeys:
      actor.presentation.sprites !== undefined ? Object.keys(actor.presentation.sprites) : [],
  }));
  const openings = readOpeningsCapability(folded.capabilities).map((item) => ({
    id: item.id,
    title: item.title,
  }));

  return {
    layerOrder: [...folded.layerOrder],
    sections: folded.sections.map((section) => {
      const prov = folded.provenance.sections[section.id];
      return {
        id: section.id,
        slot: section.slot,
        ...(section.title !== undefined ? { title: section.title } : {}),
        ...(prov !== undefined ? { winningLayerId: prov.winningLayerId } : {}),
      };
    }),
    triggers: folded.triggers.map((trigger) => ({
      id: trigger.id,
      channel: trigger.channel,
      anchors: [...trigger.anchors],
      ...(trigger.guard !== undefined ? { guard: trigger.guard } : {}),
    })),
    stateFields: Object.keys(folded.stateContract?.fields ?? {}),
    hasStateTracking: folded.hasStateTracking,
    initialWorldState: folded.initialWorldState,
    capabilities: Object.keys(folded.capabilities),
    castActors,
    openings,
    tables: Object.keys(folded.tables),
    scripts: Object.entries(folded.scripts).map(([key, script]) => ({
      key,
      id: script.id,
      ...(script.description !== undefined ? { description: script.description } : {}),
    })),
    sandboxUi:
      folded.sandboxUi !== undefined
        ? {
            present: true,
            mode: folded.sandboxUi.mode ?? 'hud',
            ...(folded.sandboxUi.title !== undefined ? { title: folded.sandboxUi.title } : {}),
            ...(folded.sandboxUi.heightPx !== undefined
              ? { heightPx: folded.sandboxUi.heightPx }
              : {}),
            htmlBytes: Buffer.byteLength(folded.sandboxUi.html, 'utf8'),
          }
        : { present: false },
    activeToolNames: [...folded.activeToolNames],
  };
}

function summarizeLayerListEntry(layer: Readonly<PromptLayerDef>): MutableJsonObject {
  const inspection = inspectLayerPrimitives(layer);
  const sandboxUi = layer.sandboxUi;
  return toMutableJsonObject({
    id: layer.id,
    title: layer.title,
    version: layer.version,
    kind: layer.kind ?? (isTopLevelProject(layer) ? 'vrecipe' : 'vlayer'),
    ...(layer.ownerProjectId !== undefined ? { ownerProjectId: layer.ownerProjectId } : {}),
    ...(layer.summary !== undefined ? { summary: layer.summary } : {}),
    ...(layer.folder !== undefined ? { folder: layer.folder } : {}),
    ...(layer.tags !== undefined ? { tags: [...layer.tags] } : {}),
    ...(layer.includes !== undefined && layer.includes.length > 0
      ? { includes: [...layer.includes] }
      : {}),
    hasSandboxUi: inspection.hasSandboxUi,
    ...(sandboxUi !== undefined && sandboxUi !== null
      ? { sandboxUiMode: sandboxUi.mode ?? 'hud' }
      : {}),
    primitiveCounts: inspection.counts,
  });
}

function normalizeSectionPatchInput(raw: unknown): unknown {
  if (raw === null || !isPlainObject(raw)) {
    return raw;
  }
  const normalized: Record<string, unknown> = { ...raw };
  if (normalized['content'] === undefined && typeof normalized['body'] === 'string') {
    normalized['content'] = normalized['body'];
    delete normalized['body'];
  }
  return normalized;
}

function normalizeTriggerPatchInput(raw: unknown): unknown {
  if (raw === null || !isPlainObject(raw)) {
    return raw;
  }
  const normalized: Record<string, unknown> = { ...raw };
  if (normalized['anchors'] === undefined && Array.isArray(normalized['keywords'])) {
    normalized['anchors'] = normalized['keywords'];
    delete normalized['keywords'];
  }
  if (normalized['channel'] === undefined && typeof normalized['injectionKind'] === 'string') {
    normalized['channel'] = normalized['injectionKind'];
    delete normalized['injectionKind'];
  }
  if (normalized['cue'] === undefined && typeof normalized['semanticQuery'] === 'string') {
    normalized['cue'] = normalized['semanticQuery'];
    delete normalized['semanticQuery'];
  }
  if (
    normalized['lifecycle'] === undefined &&
    (normalized['stickyTurns'] !== undefined || normalized['cooldownTurns'] !== undefined)
  ) {
    const lifecycle: Record<string, unknown> = {};
    if (normalized['stickyTurns'] !== undefined) {
      lifecycle['stickyTurns'] = normalized['stickyTurns'];
      delete normalized['stickyTurns'];
    }
    if (normalized['cooldownTurns'] !== undefined) {
      lifecycle['cooldownTurns'] = normalized['cooldownTurns'];
      delete normalized['cooldownTurns'];
    }
    normalized['lifecycle'] = lifecycle;
  }
  return normalized;
}

function normalizeStatePatchInput(raw: unknown): unknown {
  if (!isPlainObject(raw)) {
    return raw;
  }
  const normalized: Record<string, unknown> = { ...raw };
  if (normalized['fieldsPatch'] === undefined && isPlainObject(normalized['fields'])) {
    normalized['fieldsPatch'] = normalized['fields'];
    delete normalized['fields'];
  }
  if (normalized['initialStateMerge'] === undefined && isPlainObject(normalized['defaults'])) {
    normalized['initialStateMerge'] = normalized['defaults'];
    delete normalized['defaults'];
  }
  return normalized;
}

function normalizeScriptPatchInput(scriptKey: string, raw: unknown): unknown {
  if (raw === null || !isPlainObject(raw)) {
    return raw;
  }
  if (raw['id'] === undefined) {
    return { ...raw, id: scriptKey };
  }
  return raw;
}

function parseLayerIdList(raw: readonly string[], fieldName: string): readonly LayerId[] {
  const seen = new Set<LayerId>();
  const out: LayerId[] = [];
  for (const entry of raw) {
    let parsed: LayerId;
    try {
      parsed = parseLayerId(entry);
    } catch (err: unknown) {
      throw new DomainError('INVALID_LAYER_ID', `Invalid layerId "${entry}" in ${fieldName}`, {
        cause: err,
      });
    }
    if (!seen.has(parsed)) {
      seen.add(parsed);
      out.push(parsed);
    }
  }
  return out;
}

function findMacroInLayerSections(
  sections: Readonly<Record<string, LayerSectionPatch | null>> | undefined,
): { readonly sectionId: string; readonly match: string } | undefined {
  if (sections === undefined) {
    return undefined;
  }
  for (const [sectionId, patch] of Object.entries(sections)) {
    if (patch === null || !Object.hasOwn(sections, sectionId)) {
      continue;
    }
    const contentMatch = findDynamicMacroMatch(patch.content);
    if (contentMatch !== undefined) {
      return { sectionId, match: contentMatch };
    }
    if (patch.title !== undefined) {
      const titleMatch = findDynamicMacroMatch(patch.title);
      if (titleMatch !== undefined) {
        return { sectionId, match: titleMatch };
      }
    }
  }
  return undefined;
}

function findMacroInFoldedSections(
  folded: Readonly<FoldedLayerComposition>,
): { readonly sectionId: string; readonly match: string } | undefined {
  for (const section of folded.sections) {
    const contentMatch = findDynamicMacroMatch(section.content);
    if (contentMatch !== undefined) {
      return { sectionId: section.id, match: contentMatch };
    }
    if (section.title !== undefined) {
      const titleMatch = findDynamicMacroMatch(section.title);
      if (titleMatch !== undefined) {
        return { sectionId: section.id, match: titleMatch };
      }
    }
  }
  return undefined;
}

function extractActorsFromFolded(
  folded: Readonly<FoldedLayerComposition> | undefined,
): Readonly<Record<string, SandboxActorSnapshot>> {
  if (folded === undefined) {
    return {};
  }
  const cast = readCastCapability(folded.capabilities);
  const out: Record<string, SandboxActorSnapshot> = {};
  for (const [id, actor] of Object.entries(cast.actors)) {
    out[id] = {
      id: actor.id,
      name: actor.name,
      aliases: actor.aliases !== undefined ? [...actor.aliases] : [],
    };
  }
  return out;
}

function hasInheritedSandboxUi(
  layer: Readonly<PromptLayerDef>,
  assets: VirtualismAssetsServiceFace,
): boolean {
  const includes = layer.includes;
  if (includes === undefined || includes.length === 0) {
    return false;
  }
  try {
    const baseLinearized = linearizeLayerIncludes(includes, (id) => assets.getLayer(id));
    return foldLayerStack(baseLinearized).sandboxUi !== undefined;
  } catch {
    return false;
  }
}

const STUDIO_OUTPUT_SPEC = {
  schema: {
    type: 'object',
    additionalProperties: true,
    properties: {
      ok: { type: 'boolean', required: true },
    },
  },
  render: (_args: unknown, value: unknown) => [
    { type: 'text' as const, text: JSON.stringify(value) },
  ],
} as const;

/**
 * Creates the 6 scoped Studio Architect tools and their scope-gated `ToolRegistry`.
 * Story Play sessions never observe any `studio_*` tools; Studio Agent sessions observe all 6.
 */
export function createStudioTools(deps: Readonly<StudioToolsDeps>): StudioToolsBundle {
  const inspectWorkspaceTool = defineTool({
    name: STUDIO_INSPECT_WORKSPACE_TOOL_NAME,
    description:
      'Inspect the current Virtualism Studio workspace: lists playable projects (vrecipe), project-local layers, shared library layers, indexed CAS media assets, and (when an active project is present) its folded composition summary.',
    parameters: {
      includeMedia: {
        type: 'boolean',
        description:
          'Include indexed CAS media assets with their exact cas://sha256/<64-hex> URIs (default: true).',
      },
      activeProjectId: {
        type: 'string',
        description:
          'Optional project or layer ID to fold and summarize; defaults to the Studio session activeProjectId.',
      },
    },
    output: STUDIO_OUTPUT_SPEC,
    async execute(args, exec) {
      exec.signal.throwIfAborted();
      try {
        const sessionState =
          exec.agent !== undefined ? deps.prompts.studioSessionStateOf(exec.agent.session) : null;
        const allLayers = deps.assets.listLayers();

        const projects: MutableJsonObject[] = [];
        const projectLocalLayers: MutableJsonObject[] = [];
        const libraryLayers: MutableJsonObject[] = [];

        for (const layer of allLayers) {
          if (isProjectLocalLayer(layer)) {
            projectLocalLayers.push(summarizeLayerListEntry(layer));
          } else if (isTopLevelProject(layer)) {
            projects.push(summarizeLayerListEntry(layer));
          } else if (isSharedLibraryLayer(layer)) {
            libraryLayers.push(summarizeLayerListEntry(layer));
          } else {
            libraryLayers.push(summarizeLayerListEntry(layer));
          }
        }

        const mediaAssets =
          args.includeMedia !== false && deps.assets.listMediaAssets !== undefined
            ? await deps.assets.listMediaAssets(exec.signal)
            : [];
        exec.signal.throwIfAborted();

        const targetProjectId: LayerId | undefined =
          args.activeProjectId !== undefined
            ? parseLayerId(args.activeProjectId)
            : sessionState?.activeProjectId;

        let activeProjectFolded: FoldedCompositionSummary | undefined;
        let activeProjectError: string | undefined;
        if (targetProjectId !== undefined && deps.assets.getLayer(targetProjectId) !== undefined) {
          try {
            const linearized = linearizeLayerIncludes([targetProjectId], (id) =>
              deps.assets.getLayer(id),
            );
            activeProjectFolded = summarizeFoldedComposition(foldLayerStack(linearized));
          } catch (err: unknown) {
            activeProjectError = err instanceof Error ? err.message : String(err);
          }
        }

        return {
          ok: true,
          workspaceContext: toMutableJsonObject({
            ...(sessionState?.activeProjectId !== undefined
              ? { activeProjectId: sessionState.activeProjectId }
              : {}),
            ...(sessionState?.focusedLayerId !== undefined
              ? { focusedLayerId: sessionState.focusedLayerId }
              : {}),
          }),
          projects,
          projectLocalLayers,
          libraryLayers,
          ...(args.includeMedia !== false
            ? {
                mediaAssets: mediaAssets.map((asset) =>
                  toMutableJsonObject({
                    sha256: asset.sha256,
                    uri: asset.uri,
                    mimeType: asset.mimeType,
                    sizeBytes: asset.sizeBytes,
                    label: asset.label,
                    tags: [...asset.tags],
                  }),
                ),
              }
            : {}),
          ...(activeProjectFolded !== undefined
            ? {
                activeProjectFolded: toMutableJsonObject({
                  projectId: targetProjectId,
                  ...activeProjectFolded,
                }),
              }
            : {}),
          ...(activeProjectError !== undefined ? { activeProjectError } : {}),
        };
      } catch (err: unknown) {
        return handleCaughtError(err, 'INSPECT_WORKSPACE_FAILED');
      }
    },
  });

  const readLayerTool = defineTool({
    name: STUDIO_READ_LAYER_TOOL_NAME,
    description:
      'Read the complete PromptLayerDef JSON for a specific project (vrecipe) or layer (vlayer), along with its linearized & folded composition summary.',
    parameters: {
      layerId: {
        type: 'string',
        required: true,
        description: 'Target layer or project slug ID (e.g. "fantasy-tavern").',
      },
      includeFolded: {
        type: 'boolean',
        description: 'Also linearize includes and return foldedSummary (default: true).',
      },
    },
    output: STUDIO_OUTPUT_SPEC,
    async execute(args, exec) {
      exec.signal.throwIfAborted();
      try {
        const layerId = parseLayerId(args.layerId);
        const layer = deps.assets.getLayer(layerId);
        if (layer === undefined) {
          return formatErrorResponse('LAYER_NOT_FOUND', `Layer "${layerId}" was not found`);
        }

        let foldedSummary: FoldedCompositionSummary | undefined;
        let foldedError: string | undefined;
        if (args.includeFolded !== false) {
          try {
            const linearized = linearizeLayerIncludes([layerId], (id) => deps.assets.getLayer(id));
            foldedSummary = summarizeFoldedComposition(foldLayerStack(linearized));
          } catch (err: unknown) {
            foldedError = err instanceof Error ? err.message : String(err);
          }
        }

        return {
          ok: true,
          layer: toMutableJsonValue(layer),
          ...(foldedSummary !== undefined
            ? { foldedSummary: toMutableJsonValue(foldedSummary) }
            : {}),
          ...(foldedError !== undefined ? { foldedError } : {}),
        };
      } catch (err: unknown) {
        return handleCaughtError(err, 'READ_LAYER_FAILED');
      }
    },
  });

  const upsertLayerTool = defineTool({
    name: STUDIO_UPSERT_LAYER_TOOL_NAME,
    description:
      'Create a new Virtualism project (vrecipe) or layer (vlayer), or incrementally patch an existing one. Validates schema, forbids Tier 0 dynamic macros, rejects dependency cycles, and atomically attaches project-local layers to their ownerProjectId.',
    parameters: {
      layerId: {
        type: 'string',
        required: true,
        description: 'Target layer or project slug ID matching /^[a-z0-9][a-z0-9._-]{0,63}$/.',
      },
      kind: {
        type: 'string',
        enum: ['vlayer', 'vrecipe'],
        description: 'Artifact kind: "vrecipe" (playable project) or "vlayer" (modular layer).',
      },
      artifactKind: {
        type: 'string',
        enum: ['vlayer', 'vrecipe'],
        description: 'Optional alias for kind ("vlayer" | "vrecipe").',
      },
      ownerProjectId: {
        oneOf: [{ type: 'string' }, { type: 'null' }],
        description:
          'Bind this vlayer as project-local to an existing vrecipe project ID, or pass null to promote to the shared library.',
      },
      attachToProject: {
        type: 'boolean',
        description:
          'When ownerProjectId is set, automatically append layerId to that project includes if absent (default: true).',
      },
      title: {
        type: 'string',
        description: 'Human-readable title.',
      },
      summary: {
        oneOf: [{ type: 'string' }, { type: 'null' }],
        description: 'Short description (null clears summary).',
      },
      version: {
        type: 'string',
        description: 'Semver string (defaults to existing version or "1.0.0").',
      },
      folder: {
        oneOf: [{ type: 'string' }, { type: 'null' }],
        description: 'Slash-delimited virtual folder path (null moves to root).',
      },
      tags: {
        oneOf: [{ type: 'array', items: { type: 'string' } }, { type: 'null' }],
        description: 'Tag list (null clears tags).',
      },
      includes: {
        type: 'array',
        items: { type: 'string' },
        description: 'Replaces the ordered bottom-to-top includes array of LayerIds.',
      },
      addIncludes: {
        type: 'array',
        items: { type: 'string' },
        description: 'Appends LayerIds to existing includes (used when includes is omitted).',
      },
      removeIncludes: {
        type: 'array',
        items: { type: 'string' },
        description: 'Removes LayerIds from existing includes (used when includes is omitted).',
      },
      sectionOrder: {
        oneOf: [{ type: 'array', items: { type: 'string' } }, { type: 'null' }],
        description: 'Optional Tier-3 section ID pinning list (null clears inherited pinning).',
      },
      sectionsPatch: {
        type: 'object',
        additionalProperties: true,
        description:
          'Map of sectionId -> { content, title?, slot?: "preamble"|"body"|"postamble", before?, after?, mode?, actor? } | null (null tombstones an inherited section).',
      },
      unsetSections: {
        type: 'array',
        items: { type: 'string' },
        description: 'Section keys to remove completely from this layer own sections map.',
      },
      triggersPatch: {
        type: 'object',
        additionalProperties: true,
        description:
          'Map of triggerId -> { content?, channel?: "lore"|"rule", anchors?, secondaryAnchors?, cue?, guard?, scanWindowTurns?, allowRecursion?, lifecycle?, actor? } | null.',
      },
      unsetTriggers: {
        type: 'array',
        items: { type: 'string' },
        description: 'Trigger keys to remove completely from this layer own triggers map.',
      },
      statePatch: {
        type: 'object',
        additionalProperties: true,
        description:
          'State contract patch: { fieldsPatch?: Record<string, StateFieldSchema | null>, initialStateMerge?: JsonObject }.',
      },
      replaceState: {
        type: 'boolean',
        description:
          'When true, replaces this layer own state patch completely instead of merging.',
      },
      capabilitiesPatch: {
        type: 'object',
        additionalProperties: true,
        description:
          'Map of capabilityId -> true | false | JsonObject | null (e.g. drama-xml, cast, openings, a2ui, mechanics, multi-actor).',
      },
      unsetCapabilities: {
        type: 'array',
        items: { type: 'string' },
        description: 'Capability keys to remove from this layer own capabilities map.',
      },
      tablesPatch: {
        type: 'object',
        additionalProperties: true,
        description: 'Map of tableId -> JsonObject | null (lookup tables excluded from Tier 0).',
      },
      unsetTables: {
        type: 'array',
        items: { type: 'string' },
        description: 'Table keys to remove from this layer own tables map.',
      },
      scriptsPatch: {
        type: 'object',
        additionalProperties: true,
        description: 'Map of scriptKey -> { id?, description?, code } | null.',
      },
      unsetScripts: {
        type: 'array',
        items: { type: 'string' },
        description: 'Script keys to remove from this layer own scripts map.',
      },
      permissions: {
        oneOf: [{ type: 'object', additionalProperties: true }, { type: 'null' }],
        description: 'Tier-1 sandbox permissions { storage?, net?, llm? } or null to clear.',
      },
    },
    output: STUDIO_OUTPUT_SPEC,
    async execute(args, exec) {
      exec.signal.throwIfAborted();
      try {
        const layerId = parseLayerId(args.layerId);
        const existing = deps.assets.getLayer(layerId);

        const requestedKind: LayerKind | undefined = args.kind ?? args.artifactKind;
        const resolvedKind: LayerKind =
          requestedKind ??
          existing?.kind ??
          (args.ownerProjectId !== undefined && args.ownerProjectId !== null ? 'vlayer' : 'vlayer');

        let resolvedOwnerProjectId: LayerId | undefined = existing?.ownerProjectId;
        if (args.ownerProjectId === null) {
          resolvedOwnerProjectId = undefined;
        } else if (args.ownerProjectId !== undefined) {
          resolvedOwnerProjectId = parseLayerId(args.ownerProjectId);
        }

        if (resolvedOwnerProjectId !== undefined) {
          if (resolvedOwnerProjectId === layerId) {
            return formatErrorResponse(
              'INVALID_OWNER_PROJECT',
              `Layer "${layerId}" cannot set ownerProjectId to itself`,
            );
          }
          if (resolvedKind === 'vrecipe') {
            return formatErrorResponse(
              'INVALID_OWNER_PROJECT',
              'Playable project ("vrecipe") cannot be project-local; set kind: "vlayer" or clear ownerProjectId.',
            );
          }
          if (deps.assets.getLayer(resolvedOwnerProjectId) === undefined) {
            return formatErrorResponse(
              'OWNER_PROJECT_NOT_FOUND',
              `Owner project "${resolvedOwnerProjectId}" does not exist. Create the project first before attaching local layers.`,
            );
          }
        }

        const resolvedTitle =
          args.title !== undefined && args.title.trim().length > 0
            ? args.title.trim()
            : (existing?.title ?? layerId);
        const resolvedVersion =
          args.version !== undefined && args.version.trim().length > 0
            ? args.version.trim()
            : (existing?.version ?? '1.0.0');
        const resolvedSummary =
          args.summary === null
            ? undefined
            : args.summary !== undefined
              ? args.summary
              : existing?.summary;
        const resolvedFolder =
          args.folder === null
            ? undefined
            : args.folder !== undefined
              ? args.folder
              : existing?.folder;
        const resolvedTags =
          args.tags === null ? undefined : args.tags !== undefined ? args.tags : existing?.tags;

        // Includes
        let resolvedIncludes: readonly LayerId[] | undefined;
        if (args.includes !== undefined) {
          resolvedIncludes = parseLayerIdList(args.includes, 'includes');
        } else {
          const baseIncludes = [...(existing?.includes ?? [])];
          const toRemove = new Set<LayerId>(
            args.removeIncludes !== undefined
              ? parseLayerIdList(args.removeIncludes, 'removeIncludes')
              : [],
          );
          const filtered = baseIncludes.filter((id) => !toRemove.has(id));
          if (args.addIncludes !== undefined) {
            for (const addId of parseLayerIdList(args.addIncludes, 'addIncludes')) {
              if (!filtered.includes(addId)) {
                filtered.push(addId);
              }
            }
          }
          resolvedIncludes =
            filtered.length > 0
              ? filtered
              : existing?.includes !== undefined &&
                  (args.removeIncludes !== undefined || args.addIncludes !== undefined)
                ? undefined
                : existing?.includes;
        }

        const resolvedSectionOrder =
          args.sectionOrder !== undefined ? args.sectionOrder : existing?.sectionOrder;

        // Sections
        let resolvedSections: Record<string, LayerSectionPatch | null> | undefined =
          existing?.sections !== undefined ? { ...existing.sections } : undefined;
        if (args.sectionsPatch !== undefined) {
          if (resolvedSections === undefined) {
            resolvedSections = {};
          }
          for (const [secId, rawPatch] of Object.entries(args.sectionsPatch)) {
            if (FORBIDDEN_KEYS.has(secId) || !Object.hasOwn(args.sectionsPatch, secId)) {
              continue;
            }
            if (rawPatch === null) {
              resolvedSections[secId] = null;
              continue;
            }
            const parsedPatch = layerSectionPatchSchema.safeParse(
              normalizeSectionPatchInput(rawPatch),
            );
            if (!parsedPatch.success) {
              return formatErrorResponse(
                'INVALID_SECTION_PATCH',
                `Invalid section patch "${secId}": ${parsedPatch.error.message}`,
              );
            }
            resolvedSections[secId] = parsedPatch.data;
          }
        }
        if (args.unsetSections !== undefined && resolvedSections !== undefined) {
          for (const secId of args.unsetSections) {
            delete resolvedSections[secId];
          }
        }
        if (resolvedSections !== undefined && Object.keys(resolvedSections).length === 0) {
          resolvedSections = undefined;
        }

        // Triggers
        let resolvedTriggers: Record<string, LayerTriggerPatch | null> | undefined =
          existing?.triggers !== undefined ? { ...existing.triggers } : undefined;
        if (args.triggersPatch !== undefined) {
          if (resolvedTriggers === undefined) {
            resolvedTriggers = {};
          }
          for (const [trigId, rawPatch] of Object.entries(args.triggersPatch)) {
            if (FORBIDDEN_KEYS.has(trigId) || !Object.hasOwn(args.triggersPatch, trigId)) {
              continue;
            }
            if (rawPatch === null) {
              resolvedTriggers[trigId] = null;
              continue;
            }
            const parsedPatch = layerTriggerPatchSchema.safeParse(
              normalizeTriggerPatchInput(rawPatch),
            );
            if (!parsedPatch.success) {
              return formatErrorResponse(
                'INVALID_TRIGGER_PATCH',
                `Invalid trigger patch "${trigId}": ${parsedPatch.error.message}`,
              );
            }
            resolvedTriggers[trigId] = parsedPatch.data;
          }
        }
        if (args.unsetTriggers !== undefined && resolvedTriggers !== undefined) {
          for (const trigId of args.unsetTriggers) {
            delete resolvedTriggers[trigId];
          }
        }
        if (resolvedTriggers !== undefined && Object.keys(resolvedTriggers).length === 0) {
          resolvedTriggers = undefined;
        }

        // State contract patch
        let resolvedState: StateContractPatchDef | undefined =
          args.replaceState === true ? undefined : existing?.state;
        if (args.statePatch !== undefined) {
          const parsedState = stateContractPatchDefSchema.safeParse(
            normalizeStatePatchInput(args.statePatch),
          );
          if (!parsedState.success) {
            return formatErrorResponse(
              'INVALID_STATE_PATCH',
              `Invalid statePatch: ${parsedState.error.message}`,
            );
          }
          if (args.replaceState === true || resolvedState === undefined) {
            resolvedState = parsedState.data;
          } else {
            const nextFieldsPatch =
              parsedState.data.fieldsPatch !== undefined
                ? { ...(resolvedState.fieldsPatch ?? {}), ...parsedState.data.fieldsPatch }
                : resolvedState.fieldsPatch;
            const nextInitialMerge =
              parsedState.data.initialStateMerge !== undefined
                ? mergeStateDefaultsPreservingNulls(
                    resolvedState.initialStateMerge ?? {},
                    parsedState.data.initialStateMerge,
                  )
                : resolvedState.initialStateMerge;
            resolvedState = {
              ...(nextFieldsPatch !== undefined ? { fieldsPatch: nextFieldsPatch } : {}),
              ...(nextInitialMerge !== undefined ? { initialStateMerge: nextInitialMerge } : {}),
            };
          }
        }

        // Capabilities
        let resolvedCapabilities: Record<string, boolean | JsonObject | null> | undefined =
          existing?.capabilities !== undefined ? { ...existing.capabilities } : undefined;
        if (args.capabilitiesPatch !== undefined) {
          if (resolvedCapabilities === undefined) {
            resolvedCapabilities = {};
          }
          for (const [capId, rawVal] of Object.entries(args.capabilitiesPatch)) {
            if (FORBIDDEN_KEYS.has(capId) || !Object.hasOwn(args.capabilitiesPatch, capId)) {
              continue;
            }
            if (rawVal === null || typeof rawVal === 'boolean') {
              resolvedCapabilities[capId] = rawVal;
              continue;
            }
            const parsedObj = jsonObjectSchema.safeParse(rawVal);
            if (!parsedObj.success) {
              return formatErrorResponse(
                'INVALID_CAPABILITY_PATCH',
                `Capability "${capId}" must be boolean, JSON object, or null`,
              );
            }
            const prevVal = resolvedCapabilities[capId];
            resolvedCapabilities[capId] = isPlainObject(prevVal)
              ? mergeJsonObjectRfc7396(prevVal, parsedObj.data)
              : parsedObj.data;
          }
        }
        if (args.unsetCapabilities !== undefined && resolvedCapabilities !== undefined) {
          for (const capId of args.unsetCapabilities) {
            delete resolvedCapabilities[capId];
          }
        }
        if (resolvedCapabilities !== undefined && Object.keys(resolvedCapabilities).length === 0) {
          resolvedCapabilities = undefined;
        }

        // Tables
        let resolvedTables: Record<string, JsonObject | null> | undefined =
          existing?.tables !== undefined ? { ...existing.tables } : undefined;
        if (args.tablesPatch !== undefined) {
          if (resolvedTables === undefined) {
            resolvedTables = {};
          }
          for (const [tableId, rawVal] of Object.entries(args.tablesPatch)) {
            if (FORBIDDEN_KEYS.has(tableId) || !Object.hasOwn(args.tablesPatch, tableId)) {
              continue;
            }
            if (rawVal === null) {
              resolvedTables[tableId] = null;
              continue;
            }
            const parsedObj = jsonObjectSchema.safeParse(rawVal);
            if (!parsedObj.success) {
              return formatErrorResponse(
                'INVALID_TABLE_PATCH',
                `Table "${tableId}" must be a JSON object or null`,
              );
            }
            const prevVal = resolvedTables[tableId];
            resolvedTables[tableId] = isPlainObject(prevVal)
              ? mergeJsonObjectRfc7396(prevVal, parsedObj.data)
              : parsedObj.data;
          }
        }
        if (args.unsetTables !== undefined && resolvedTables !== undefined) {
          for (const tableId of args.unsetTables) {
            delete resolvedTables[tableId];
          }
        }
        if (resolvedTables !== undefined && Object.keys(resolvedTables).length === 0) {
          resolvedTables = undefined;
        }

        // Scripts
        let resolvedScripts: Record<string, SandboxMechanicScriptDef | null> | undefined =
          existing?.scripts !== undefined ? { ...existing.scripts } : undefined;
        if (args.scriptsPatch !== undefined) {
          if (resolvedScripts === undefined) {
            resolvedScripts = {};
          }
          for (const [scriptKey, rawVal] of Object.entries(args.scriptsPatch)) {
            if (FORBIDDEN_KEYS.has(scriptKey) || !Object.hasOwn(args.scriptsPatch, scriptKey)) {
              continue;
            }
            if (rawVal === null) {
              resolvedScripts[scriptKey] = null;
              continue;
            }
            const parsedScript = sandboxMechanicScriptDefSchema.safeParse(
              normalizeScriptPatchInput(scriptKey, rawVal),
            );
            if (!parsedScript.success) {
              return formatErrorResponse(
                'INVALID_SCRIPT_PATCH',
                `Invalid script "${scriptKey}": ${parsedScript.error.message}`,
              );
            }
            resolvedScripts[scriptKey] = parsedScript.data;
          }
        }
        if (args.unsetScripts !== undefined && resolvedScripts !== undefined) {
          for (const scriptKey of args.unsetScripts) {
            delete resolvedScripts[scriptKey];
          }
        }
        if (resolvedScripts !== undefined && Object.keys(resolvedScripts).length === 0) {
          resolvedScripts = undefined;
        }

        // Permissions
        let resolvedPermissions: SandboxPermissionsDef | null | undefined = existing?.permissions;
        if (args.permissions === null) {
          resolvedPermissions = null;
        } else if (args.permissions !== undefined) {
          const parsedPerm = sandboxPermissionsDefSchema.safeParse(args.permissions);
          if (!parsedPerm.success) {
            return formatErrorResponse(
              'INVALID_PERMISSIONS',
              `Invalid permissions: ${parsedPerm.error.message}`,
            );
          }
          resolvedPermissions = parsedPerm.data;
        }

        const candidateLayer: Record<string, unknown> = {
          id: layerId,
          version: resolvedVersion,
          title: resolvedTitle,
          kind: resolvedKind,
          ...(resolvedSummary !== undefined ? { summary: resolvedSummary } : {}),
          ...(resolvedOwnerProjectId !== undefined
            ? { ownerProjectId: resolvedOwnerProjectId }
            : {}),
          ...(resolvedFolder !== undefined ? { folder: resolvedFolder } : {}),
          ...(resolvedTags !== undefined ? { tags: [...resolvedTags] } : {}),
          ...(resolvedIncludes !== undefined && resolvedIncludes.length > 0
            ? { includes: [...resolvedIncludes] }
            : {}),
          ...(existing?.remoteInputs !== undefined ? { remoteInputs: existing.remoteInputs } : {}),
          ...(resolvedSectionOrder !== undefined ? { sectionOrder: resolvedSectionOrder } : {}),
          ...(resolvedSections !== undefined ? { sections: resolvedSections } : {}),
          ...(resolvedTriggers !== undefined ? { triggers: resolvedTriggers } : {}),
          ...(resolvedState !== undefined ? { state: resolvedState } : {}),
          ...(resolvedCapabilities !== undefined ? { capabilities: resolvedCapabilities } : {}),
          ...(resolvedTables !== undefined ? { tables: resolvedTables } : {}),
          ...(resolvedScripts !== undefined ? { scripts: resolvedScripts } : {}),
          ...(existing?.sandboxUi !== undefined ? { sandboxUi: existing.sandboxUi } : {}),
          ...(resolvedPermissions !== undefined ? { permissions: resolvedPermissions } : {}),
        };

        const parsedLayerRes = promptLayerDefSchema.safeParse(candidateLayer);
        if (!parsedLayerRes.success) {
          return formatErrorResponse(
            'INVALID_LAYER_DEF',
            `Layer "${layerId}" failed validation: ${parsedLayerRes.error.message}`,
          );
        }
        const nextLayer = parsedLayerRes.data;

        // Tier 0 dynamic macro check on the layer's own sections
        const ownMacroViolation = findMacroInLayerSections(nextLayer.sections);
        if (ownMacroViolation !== undefined) {
          return formatErrorResponse(
            'TIER0_DYNAMIC_MACRO_FORBIDDEN',
            `Forbidden dynamic macro "${ownMacroViolation.match}" in static Tier 0 section "${ownMacroViolation.sectionId}". Move dynamic runtime state to state contracts or dynamic triggers so Prefix KV Cache stays byte-stable.`,
            {
              sectionId: ownMacroViolation.sectionId,
              match: ownMacroViolation.match,
            },
          );
        }

        // Attach to owning project if requested (default: true when ownerProjectId is set)
        let updatedOwnerProject: PromptLayerDef | undefined;
        if (nextLayer.ownerProjectId !== undefined && args.attachToProject !== false) {
          const owner = deps.assets.getLayer(nextLayer.ownerProjectId);
          if (owner !== undefined && !(owner.includes ?? []).includes(nextLayer.id)) {
            updatedOwnerProject = parsePromptLayerDef({
              ...owner,
              includes: [...(owner.includes ?? []), nextLayer.id],
            });
          }
        }

        // Pre-save DAG linearization, cycle detection, and fold verification on an in-memory overlay
        const overlay = new Map<LayerId, PromptLayerDef>();
        overlay.set(nextLayer.id, nextLayer);
        if (updatedOwnerProject !== undefined) {
          overlay.set(updatedOwnerProject.id, updatedOwnerProject);
        }
        const overlayLookup = (id: LayerId): PromptLayerDef | undefined =>
          overlay.get(id) ?? deps.assets.getLayer(id);

        let foldedSummary: FoldedCompositionSummary;
        try {
          const linearizedTarget = linearizeLayerIncludes([nextLayer.id], overlayLookup);
          const foldedTarget = foldLayerStack(linearizedTarget);
          const foldedMacro = findMacroInFoldedSections(foldedTarget);
          if (foldedMacro !== undefined) {
            return formatErrorResponse(
              'TIER0_DYNAMIC_MACRO_FORBIDDEN',
              `Forbidden dynamic macro "${foldedMacro.match}" in folded Tier 0 section "${foldedMacro.sectionId}". Move dynamic runtime values into state or triggers.`,
              {
                sectionId: foldedMacro.sectionId,
                match: foldedMacro.match,
              },
            );
          }

          if (updatedOwnerProject !== undefined) {
            const linearizedOwner = linearizeLayerIncludes([updatedOwnerProject.id], overlayLookup);
            const foldedOwner = foldLayerStack(linearizedOwner);
            const ownerMacro = findMacroInFoldedSections(foldedOwner);
            if (ownerMacro !== undefined) {
              return formatErrorResponse(
                'TIER0_DYNAMIC_MACRO_FORBIDDEN',
                `Forbidden dynamic macro "${ownerMacro.match}" in owning project folded Tier 0 section "${ownerMacro.sectionId}".`,
                {
                  sectionId: ownerMacro.sectionId,
                  match: ownerMacro.match,
                },
              );
            }
          }

          // Also check existing layers that already include `nextLayer.id` to prevent cycles
          for (const stored of deps.assets.listLayers()) {
            if (
              stored.id !== nextLayer.id &&
              stored.id !== updatedOwnerProject?.id &&
              (stored.includes ?? []).includes(nextLayer.id)
            ) {
              linearizeLayerIncludes([stored.id], overlayLookup);
            }
          }

          foldedSummary = summarizeFoldedComposition(foldedTarget);
        } catch (err: unknown) {
          if (err instanceof DomainError) {
            if (err.code === 'LAYER_INCLUDE_CYCLE') {
              return formatErrorResponse('LAYER_CYCLE_DETECTED', err.message);
            }
            if (err.code === 'LAYER_NOT_FOUND') {
              return formatErrorResponse('MISSING_INCLUDED_LAYER', err.message);
            }
          }
          throw err;
        }

        const layersToSave: readonly PromptLayerDef[] =
          updatedOwnerProject !== undefined ? [nextLayer, updatedOwnerProject] : [nextLayer];
        const savedLayers: readonly PromptLayerDef[] =
          deps.assets.saveLayersBatch !== undefined
            ? deps.assets.saveLayersBatch(layersToSave)
            : layersToSave.map((item) => deps.assets.saveLayer(item));

        return {
          ok: true,
          targetLayerId: nextLayer.id,
          mutatedLayers: toMutableJsonValue(savedLayers),
          foldedSummary: toMutableJsonValue(foldedSummary),
        };
      } catch (err: unknown) {
        return handleCaughtError(err, 'UPSERT_LAYER_FAILED');
      }
    },
  });

  const designFrontendTool = defineTool({
    name: STUDIO_DESIGN_FRONTEND_TOOL_NAME,
    description:
      'Author, update, or clear a custom sandbox HTML/CSS/JS frontend (sandboxUi) in "stage" (DEFAULT — 100% full-viewport custom interface replacing built-in chat & composer), "sidebar" (left side-docked split panel beside native chat), or "hud" (compact top strip pinned above chat ONLY), validating all referenced cas://sha256/<64-hex> media URIs against the local CAS store.',
    parameters: {
      layerId: {
        type: 'string',
        description:
          'Target project or layer ID; defaults to the Studio session activeProjectId or focusedLayerId.',
      },
      mode: {
        type: 'string',
        enum: ['stage', 'sidebar', 'hud'],
        description:
          'Layout mode: "stage" (DEFAULT — 100% full-viewport custom interface; HTML MUST render snap.turns and provide player input calling window.Virtualism.sendPrompt), "sidebar" (full-height left companion panel beside native chat column), or "hud" (compact top strip pinned above chat ONLY; 120..260px heightPx).',
      },
      title: {
        type: 'string',
        description: 'Optional display title for the custom frontend surface.',
      },
      heightPx: {
        type: 'integer',
        description:
          'Fixed panel height in pixels (120..720); used ONLY in "hud" mode (prefer 120..260 for compact top strips). Ignored in "stage" and "sidebar" modes.',
      },
      html: {
        type: 'string',
        description:
          'Complete self-contained HTML/CSS/JS document or body fragment using window.Virtualism. Isolated from host theme by default: define a self-contained :root palette, explicit color-scheme, and explicit button/input/textarea/select styles (host tokens are exposed non-invasively as --vt-host-*; add data-vt-theme-sync="host" on <html> ONLY to opt into live --vt-* & color-scheme inheritance).',
      },
      clear: {
        type: 'boolean',
        description: 'When true, removes/masks sandboxUi on the target layer.',
      },
      enableGenerativeA2UI: {
        type: 'boolean',
        description:
          'Optional toggle: true enables capabilities.a2ui for generative cards; false disables/removes it.',
      },
    },
    output: STUDIO_OUTPUT_SPEC,
    async execute(args, exec) {
      exec.signal.throwIfAborted();
      try {
        const sessionState =
          exec.agent !== undefined ? deps.prompts.studioSessionStateOf(exec.agent.session) : null;
        const rawTargetId =
          args.layerId ?? sessionState?.activeProjectId ?? sessionState?.focusedLayerId;
        if (rawTargetId === undefined) {
          return formatErrorResponse(
            'NO_TARGET_LAYER',
            'Specify layerId or focus a project/layer in Studio before designing a frontend.',
          );
        }

        const targetLayerId = parseLayerId(rawTargetId);
        const existing = deps.assets.getLayer(targetLayerId);
        if (existing === undefined) {
          return formatErrorResponse('LAYER_NOT_FOUND', `Layer "${targetLayerId}" was not found`);
        }

        const referencedCasUris: string[] = [];
        let nextSandboxUi: SandboxUiSurfaceDef | null | undefined;
        let stagePlayabilityWarning: string | undefined;

        if (args.clear === true) {
          nextSandboxUi = hasInheritedSandboxUi(existing, deps.assets) ? null : undefined;
        } else {
          const existingUi =
            existing.sandboxUi !== undefined && existing.sandboxUi !== null
              ? existing.sandboxUi
              : undefined;
          const nextHtml = args.html ?? existingUi?.html;
          if (nextHtml === undefined || nextHtml.trim().length === 0) {
            return formatErrorResponse(
              'MISSING_HTML',
              'Provide non-empty html for sandboxUi or pass clear: true.',
            );
          }

          if (
            args.heightPx !== undefined &&
            (!Number.isInteger(args.heightPx) ||
              args.heightPx < MIN_HUD_HEIGHT_PX ||
              args.heightPx > MAX_HUD_HEIGHT_PX)
          ) {
            return formatErrorResponse(
              'INVALID_HEIGHT_PX',
              `heightPx must be an integer between ${MIN_HUD_HEIGHT_PX} and ${MAX_HUD_HEIGHT_PX}`,
            );
          }

          // Verify all cas://sha256/... references against local CAS storage
          const missingCasUris: string[] = [];
          const seenValidSha = new Set<CasSha256>();
          const seenMissing = new Set<string>();

          for (const match of nextHtml.matchAll(CAS_URI_SCAN_PATTERN)) {
            const rawHash = match[1];
            if (rawHash === undefined) {
              continue;
            }
            if (!HEX_SHA256_PATTERN.test(rawHash)) {
              const malformedUri = `cas://sha256/${rawHash}`;
              if (!seenMissing.has(malformedUri)) {
                seenMissing.add(malformedUri);
                missingCasUris.push(malformedUri);
              }
              continue;
            }
            const sha256 = parseCasSha256(rawHash.toLowerCase());
            if (seenValidSha.has(sha256)) {
              continue;
            }
            seenValidSha.add(sha256);
            const canonicalUri = formatCasAssetUri(sha256);
            const found = await deps.assets.readCasAsset(sha256);
            exec.signal.throwIfAborted();
            if (found === undefined) {
              if (!seenMissing.has(canonicalUri)) {
                seenMissing.add(canonicalUri);
                missingCasUris.push(canonicalUri);
              }
            } else {
              referencedCasUris.push(canonicalUri);
            }
          }

          if (missingCasUris.length > 0) {
            return formatErrorResponse(
              'MISSING_CAS_ASSET',
              `Referenced CAS asset URI(s) not found in local media store: ${missingCasUris.join(', ')}. Use only exact cas://sha256/<64-hex> URIs from <referenced_assets> or studio_inspect_workspace.`,
              { missingCasUris },
            );
          }

          const nextMode: SandboxUiLayoutMode =
            args.mode ?? (args.html !== undefined ? 'stage' : (existingUi?.mode ?? 'stage'));
          const nextTitle =
            args.title !== undefined && args.title.trim().length > 0
              ? args.title.trim()
              : existingUi?.title;
          const nextHeightPx = args.heightPx ?? existingUi?.heightPx;

          if (nextMode === 'stage' && !hasStageNarrativeBridge(nextHtml)) {
            const missing: string[] = [];
            if (!/\bturns\b/.test(nextHtml)) {
              missing.push('snap.turns rendering');
            }
            if (!/\bsendPrompt\b/.test(nextHtml)) {
              missing.push('window.Virtualism.sendPrompt(...)');
            }
            if (missing.length > 0) {
              stagePlayabilityWarning =
                `WARNING: mode='stage' hides Virtualism's built-in chat stream and bottom input box. ` +
                `Your HTML is missing ${missing.join(' and ')}. ` +
                `Unless intentional, update the HTML to render snap.turns from window.Virtualism.onState(...) ` +
                `and provide a player input calling window.Virtualism.sendPrompt(...), ` +
                `OR use mode='sidebar' to dock your panel beside Virtualism's native chat column.`;
            }
          }

          nextSandboxUi = {
            ...(nextTitle !== undefined ? { title: nextTitle } : {}),
            html: nextHtml,
            ...(nextHeightPx !== undefined ? { heightPx: nextHeightPx } : {}),
            mode: nextMode,
          };
        }

        let nextCapabilities =
          existing.capabilities !== undefined ? { ...existing.capabilities } : undefined;
        if (args.enableGenerativeA2UI === true) {
          if (nextCapabilities === undefined) {
            nextCapabilities = {};
          }
          nextCapabilities[BUILTIN_CAPABILITY_IDS.a2ui] = true;
        } else if (args.enableGenerativeA2UI === false) {
          if (nextCapabilities === undefined) {
            nextCapabilities = {};
          }
          nextCapabilities[BUILTIN_CAPABILITY_IDS.a2ui] = null;
        }

        const { sandboxUi: _prevUi, capabilities: _prevCaps, ...baseLayer } = existing;
        const candidateLayer: Record<string, unknown> = {
          ...baseLayer,
          ...(nextSandboxUi !== undefined ? { sandboxUi: nextSandboxUi } : {}),
          ...(nextCapabilities !== undefined && Object.keys(nextCapabilities).length > 0
            ? { capabilities: nextCapabilities }
            : {}),
        };

        const parsedRes = promptLayerDefSchema.safeParse(candidateLayer);
        if (!parsedRes.success) {
          return formatErrorResponse(
            'INVALID_LAYER_DEF',
            `Failed to validate updated layer "${targetLayerId}": ${parsedRes.error.message}`,
          );
        }

        const saved = deps.assets.saveLayer(parsedRes.data);
        const savedMode: SandboxUiLayoutMode | null =
          saved.sandboxUi !== undefined && saved.sandboxUi !== null
            ? (saved.sandboxUi.mode ?? 'hud')
            : null;

        return {
          ok: true,
          layerId: saved.id,
          mode: savedMode,
          mutatedLayers: toMutableJsonValue([saved]),
          referencedCasUris,
          ...(stagePlayabilityWarning !== undefined ? { stagePlayabilityWarning } : {}),
        };
      } catch (err: unknown) {
        return handleCaughtError(err, 'DESIGN_FRONTEND_FAILED');
      }
    },
  });

  const testMechanicTool = defineTool({
    name: STUDIO_TEST_MECHANIC_TOOL_NAME,
    description:
      'Execute a Tier-1 Worker-Thread rule mechanic script (either by scriptId from a project/layer or via inline code) against folded tables and state contract using a deterministic preview seed.',
    parameters: {
      layerId: {
        type: 'string',
        description:
          'Optional project or layer ID supplying folded scripts, tables, and stateContract (defaults to activeProjectId or focusedLayerId).',
      },
      scriptId: {
        type: 'string',
        description: 'Key or script id inside folded layer scripts (used when code is omitted).',
      },
      code: {
        type: 'string',
        description: 'Optional inline JS script source to run directly in the sandbox worker.',
      },
      args: {
        type: 'object',
        additionalProperties: true,
        description: 'JSON arguments object passed as `args` to the mechanic script.',
      },
      worldStateOverride: {
        type: 'object',
        additionalProperties: true,
        description:
          'Optional world state JSON object overriding the folded layer initialWorldState.',
      },
    },
    output: STUDIO_OUTPUT_SPEC,
    async execute(args, exec) {
      exec.signal.throwIfAborted();
      try {
        const sessionState =
          exec.agent !== undefined ? deps.prompts.studioSessionStateOf(exec.agent.session) : null;
        const rawLayerId =
          args.layerId ?? sessionState?.activeProjectId ?? sessionState?.focusedLayerId;

        let folded: FoldedLayerComposition | undefined;
        if (rawLayerId !== undefined) {
          const parsedId = parseLayerId(rawLayerId);
          if (deps.assets.getLayer(parsedId) !== undefined) {
            const linearized = linearizeLayerIncludes([parsedId], (id) => deps.assets.getLayer(id));
            folded = foldLayerStack(linearized);
          } else if (args.layerId !== undefined) {
            return formatErrorResponse('LAYER_NOT_FOUND', `Layer "${parsedId}" was not found`);
          }
        }

        let scriptCode: string | undefined;
        if (args.code !== undefined && args.code.trim().length > 0) {
          scriptCode = args.code;
        } else if (args.scriptId !== undefined && args.scriptId.trim().length > 0) {
          const scripts = folded?.scripts;
          if (scripts !== undefined) {
            const direct = Object.hasOwn(scripts, args.scriptId)
              ? scripts[args.scriptId]
              : Object.values(scripts).find((entry) => entry.id === args.scriptId);
            scriptCode = direct?.code;
          }
          if (scriptCode === undefined) {
            return formatErrorResponse(
              'SCRIPT_NOT_FOUND',
              `Mechanic script "${args.scriptId}" was not found in target layer stack.`,
            );
          }
        } else {
          return formatErrorResponse(
            'MISSING_SCRIPT_INPUT',
            'Provide either scriptId (from layer scripts) or inline code to test.',
          );
        }

        let parsedArgs: JsonObject = {};
        if (args.args !== undefined) {
          const argsRes = jsonObjectSchema.safeParse(args.args);
          if (!argsRes.success) {
            return formatErrorResponse('INVALID_ARGS', 'Script args must be a valid JSON object.');
          }
          parsedArgs = argsRes.data;
        }

        let baseWorldState: JsonObject = folded?.initialWorldState ?? {};
        if (args.worldStateOverride !== undefined) {
          const wsRes = jsonObjectSchema.safeParse(args.worldStateOverride);
          if (!wsRes.success) {
            return formatErrorResponse(
              'INVALID_WORLD_STATE',
              'worldStateOverride must be a valid JSON object.',
            );
          }
          baseWorldState = wsRes.data;
        }

        const runOutcome = await deps.sandboxRunner.run({
          code: scriptCode,
          args: parsedArgs,
          worldState: baseWorldState,
          ...(folded?.stateContract !== undefined ? { stateContract: folded.stateContract } : {}),
          tables: folded?.tables ?? {},
          seed: STUDIO_TEST_PREVIEW_SEED,
          ...(folded?.permissions !== undefined ? { declaredPermissions: folded.permissions } : {}),
          grantedPermissions: { storage: true },
          storageNamespace: STUDIO_TEST_PREVIEW_NAMESPACE,
          turn: { turn: 1, step: 1, callId: exec.callId },
          actors: extractActorsFromFolded(folded),
          memoryEntries: [],
          signal: exec.signal,
        });
        exec.signal.throwIfAborted();

        if (!runOutcome.ok) {
          return {
            ok: true,
            outcome: {
              ok: false,
              code: runOutcome.code,
              message: runOutcome.message,
              durationMs: runOutcome.durationMs,
            },
          };
        }

        const statePatch = extractSandboxStatePatch(runOutcome.data);
        let nextWorldState: JsonObject = baseWorldState;
        if (statePatch !== undefined) {
          const merged = mergeWorldState(baseWorldState, statePatch, folded?.stateContract, {
            allowSecretWrites: true,
          });
          nextWorldState = merged.nextState;
        }

        return {
          ok: true,
          outcome: toMutableJsonObject({
            ok: true,
            data: runOutcome.data,
            ...(statePatch !== undefined ? { statePatch } : {}),
            nextWorldState,
            durationMs: runOutcome.durationMs,
          }),
        };
      } catch (err: unknown) {
        return handleCaughtError(err, 'TEST_MECHANIC_FAILED');
      }
    },
  });

  const deleteLayerTool = defineTool({
    name: STUDIO_DELETE_LAYER_TOOL_NAME,
    description:
      'Delete a Virtualism project or layer by ID, automatically detaching project-local layers from their owning project includes and cascading deletion of owned local layers when deleting a project.',
    parameters: {
      layerId: {
        type: 'string',
        required: true,
        description: 'Target layer or project slug ID to delete.',
      },
    },
    output: STUDIO_OUTPUT_SPEC,
    async execute(args, exec) {
      exec.signal.throwIfAborted();
      try {
        const layerId = parseLayerId(args.layerId);
        const target = deps.assets.getLayer(layerId);
        if (target === undefined) {
          return formatErrorResponse('LAYER_NOT_FOUND', `Layer "${layerId}" was not found`);
        }

        const mutatedLayers: PromptLayerDef[] = [];
        if (target.ownerProjectId !== undefined) {
          const owner = deps.assets.getLayer(target.ownerProjectId);
          if (owner !== undefined && (owner.includes ?? []).includes(layerId)) {
            const nextIncludes = (owner.includes ?? []).filter((id) => id !== layerId);
            const { includes: _prevIncludes, ...ownerWithoutIncludes } = owner;
            const updatedOwner = deps.assets.saveLayer(
              parsePromptLayerDef({
                ...ownerWithoutIncludes,
                ...(nextIncludes.length > 0 ? { includes: nextIncludes } : {}),
              }),
            );
            mutatedLayers.push(updatedOwner);
          }
        }

        let deletedLayerIds: LayerId[];
        if (deps.assets.deleteLayerWithOptions !== undefined) {
          const res = deps.assets.deleteLayerWithOptions(layerId, { cascadeProjectLocal: true });
          deletedLayerIds = res.deleted
            ? [layerId, ...res.deletedLocalLayerIds]
            : [...res.deletedLocalLayerIds];
        } else {
          const deleted = deps.assets.deleteLayer(layerId);
          deletedLayerIds = deleted ? [layerId] : [];
        }

        return {
          ok: true,
          deletedLayerIds,
          mutatedLayers: toMutableJsonValue(mutatedLayers),
        };
      } catch (err: unknown) {
        return handleCaughtError(err, 'DELETE_LAYER_FAILED');
      }
    },
  });

  const generateImageTool = defineTool({
    name: STUDIO_GENERATE_IMAGE_TOOL_NAME,
    description:
      'Generate visual artwork (character avatars, emotion sprites, scene backgrounds, UI concept art, or ornamental textures) directly into Virtualism CAS and return its exact cas://sha256/<64-hex> URI for binding into cast presentations or Stage HTML.',
    parameters: {
      prompt: {
        type: 'string',
        required: true,
        description:
          'Detailed art-direction prompt including subject, composition, and visual style.',
      },
      negativePrompt: {
        type: 'string',
        description: 'Optional artifacts or visual elements to avoid.',
      },
      aspectRatio: {
        type: 'string',
        enum: [...IMAGE_ASPECT_RATIOS],
        description:
          'Target aspect ratio ("1:1" for avatars, "3:4" for portraits/sprites, "16:9" for backgrounds/CGs, "4:3", "9:16").',
      },
      referenceAssets: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Optional list of up to 4 existing cas://sha256/<64-hex> URIs to maintain character or style consistency.',
      },
      label: {
        type: 'string',
        description: 'Human-readable asset label stored in the CAS media index.',
      },
      tags: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional media tags (e.g. ["avatar", "elena"] or ["stage-bg"]).',
      },
      routeId: {
        type: 'string',
        description:
          'Optional explicit image generation route ID override (defaults to configured route).',
      },
    },
    output: STUDIO_OUTPUT_SPEC,
    async execute(args, exec) {
      exec.signal.throwIfAborted();
      const imageGen = deps.getImageGen?.() ?? deps.imageGen;
      if (imageGen === undefined) {
        const message = 'Image generation service is not available or not configured.';
        return {
          ok: false,
          code: 'IMAGE_GEN_UNAVAILABLE',
          message,
          errorCode: 'IMAGE_GEN_UNAVAILABLE',
          error: message,
        };
      }

      try {
        const prompt = args.prompt.trim();
        if (prompt.length === 0) {
          throw new DomainError('INVALID_IMAGE_PROMPT', 'Prompt must be non-empty');
        }

        let aspectRatio: ImageAspectRatio | undefined;
        if (args.aspectRatio !== undefined) {
          const parsedRatio = imageAspectRatioSchema.safeParse(args.aspectRatio);
          if (!parsedRatio.success) {
            throw new DomainError(
              'INVALID_ASPECT_RATIO',
              `Unsupported aspect ratio "${args.aspectRatio}"`,
            );
          }
          aspectRatio = parsedRatio.data;
        }

        let referenceAssets: readonly CasAssetUri[] | undefined;
        if (args.referenceAssets !== undefined && args.referenceAssets.length > 0) {
          if (args.referenceAssets.length > MAX_IMAGE_GEN_REFERENCE_ASSETS) {
            throw new DomainError(
              'TOO_MANY_REFERENCE_ASSETS',
              `At most ${MAX_IMAGE_GEN_REFERENCE_ASSETS} reference assets may be passed`,
            );
          }
          referenceAssets = args.referenceAssets.map((uri) => parseCasAssetUri(uri));
        }

        const negativePrompt =
          args.negativePrompt !== undefined && args.negativePrompt.trim().length > 0
            ? args.negativePrompt.trim()
            : undefined;
        const label =
          args.label !== undefined && args.label.trim().length > 0 ? args.label.trim() : undefined;
        const routeId =
          args.routeId !== undefined && args.routeId.trim().length > 0
            ? args.routeId.trim()
            : undefined;

        const studioLock =
          exec.agent !== undefined ? deps.prompts.studioSessionStateOf(exec.agent.session) : null;
        const ownerProjectId = studioLock?.activeProjectId ?? studioLock?.focusedLayerId;

        const result = await imageGen.generate(
          {
            prompt,
            ...(negativePrompt !== undefined ? { negativePrompt } : {}),
            ...(aspectRatio !== undefined ? { aspectRatio } : {}),
            ...(referenceAssets !== undefined ? { referenceAssets } : {}),
            ...(label !== undefined ? { label } : {}),
            ...(args.tags !== undefined ? { tags: args.tags } : {}),
            ...(routeId !== undefined ? { routeId } : {}),
            ...(ownerProjectId !== undefined ? { projectId: ownerProjectId } : {}),
          },
          exec.signal,
        );
        exec.signal.throwIfAborted();

        return {
          ok: true,
          uri: result.asset.uri,
          sha256: result.asset.sha256,
          mimeType: result.asset.mimeType,
          byteLength: result.asset.sizeBytes,
          aspectRatio: result.aspectRatio,
          routeId: result.routeId,
          model: result.model,
          ...(result.revisedPrompt !== undefined ? { revisedPrompt: result.revisedPrompt } : {}),
        };
      } catch (err: unknown) {
        if (exec.signal.aborted) {
          throw err;
        }
        const code = err instanceof DomainError ? err.code : 'STUDIO_GENERATE_IMAGE_FAILED';
        const message = err instanceof Error ? err.message : String(err);
        return {
          ok: false,
          code,
          message,
          errorCode: code,
          error: message,
        };
      }
    },
  });

  const toolByName = new Map<string, ToolDefinition>([
    [STUDIO_INSPECT_WORKSPACE_TOOL_NAME, inspectWorkspaceTool],
    [STUDIO_READ_LAYER_TOOL_NAME, readLayerTool],
    [STUDIO_UPSERT_LAYER_TOOL_NAME, upsertLayerTool],
    [STUDIO_DESIGN_FRONTEND_TOOL_NAME, designFrontendTool],
    [STUDIO_TEST_MECHANIC_TOOL_NAME, testMechanicTool],
    [STUDIO_DELETE_LAYER_TOOL_NAME, deleteLayerTool],
    [STUDIO_GENERATE_IMAGE_TOOL_NAME, generateImageTool],
  ]);

  const allStudioTools: readonly ToolDefinition[] = [
    inspectWorkspaceTool,
    readLayerTool,
    upsertLayerTool,
    designFrontendTool,
    testMechanicTool,
    deleteLayerTool,
    generateImageTool,
  ];

  const toolRegistry: Pick<ToolRegistry, 'get' | 'getAll'> = {
    get(name, scope) {
      if (!isStudioScopeAllowed(deps, scope)) {
        return undefined;
      }
      return toolByName.get(name);
    },
    getAll(scope) {
      if (!isStudioScopeAllowed(deps, scope)) {
        return [];
      }
      return [...allStudioTools];
    },
  };

  return {
    inspectWorkspaceTool,
    readLayerTool,
    upsertLayerTool,
    designFrontendTool,
    testMechanicTool,
    deleteLayerTool,
    generateImageTool,
    toolRegistry,
  };
}
