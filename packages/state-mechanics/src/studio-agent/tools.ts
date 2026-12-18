import type { Agent } from '@deepseek-ai/dsh-agent';
import type { ContentBlock, ImageBlock } from '@deepseek-ai/dsh-llm';
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store';
import { defineTool, type ToolDefinition, type ToolRegistry } from '@deepseek-ai/dsh-tools';
import { findDynamicMacroMatch, type VirtualismPromptsService } from '@virtualism/prompt-composer';
import {
  type AssetUri,
  classifyWorkspaceFileRole,
  DomainError,
  type FoldedLayerComposition,
  foldLayerStack,
  formatWorkspaceAssetUri,
  hasStageNarrativeBridge,
  IMAGE_ASPECT_RATIOS,
  type ImageAspectRatio,
  imageAspectRatioSchema,
  inferWorkspaceMimeType,
  isBinaryMediaPath,
  isPlainObject,
  isTopLevelProject,
  type JsonObject,
  jsonObjectSchema,
  type LayerId,
  linearizeLayerIncludes,
  MAX_IMAGE_GEN_REFERENCE_ASSETS,
  mergeWorldState,
  PLUGIN_RECORD_TYPES,
  type PromptLayerDef,
  parseAssetUri,
  parseLayerId,
  parseWorkspaceRelPath,
  readCastCapability,
  readOpeningsCapability,
  type SandboxUiLayoutMode,
  type StudioSessionLockPayload,
  type VirtualismAssetsServiceFace,
  type VirtualismImageGenFace,
  type WorkspaceDiagnostic,
  type WorkspaceEntryNode,
  type WorkspaceRelPath,
  type WorkspaceScope,
  type WorkspaceUnitSnapshot,
} from '@virtualism/shared';
import {
  extractSandboxStatePatch,
  type SandboxActorSnapshot,
  type SandboxScriptRunner,
  STUDIO_TEST_PREVIEW_NAMESPACE,
  STUDIO_TEST_PREVIEW_SEED,
} from '../sandbox.ts';

export const STUDIO_LIST_FILES_TOOL_NAME = 'studio_list_files' as const;
export const STUDIO_READ_FILE_TOOL_NAME = 'studio_read_file' as const;
export const STUDIO_WRITE_FILE_TOOL_NAME = 'studio_write_file' as const;
export const STUDIO_EDIT_FILE_TOOL_NAME = 'studio_edit_file' as const;
export const STUDIO_MOVE_FILE_TOOL_NAME = 'studio_move_file' as const;
export const STUDIO_DELETE_FILE_TOOL_NAME = 'studio_delete_file' as const;
export const STUDIO_GREP_FILES_TOOL_NAME = 'studio_grep_files' as const;
export const STUDIO_CREATE_PROJECT_TOOL_NAME = 'studio_create_project' as const;
export const STUDIO_VALIDATE_PROJECT_TOOL_NAME = 'studio_validate_project' as const;
export const STUDIO_TEST_MECHANIC_TOOL_NAME = 'studio_test_mechanic' as const;
export const STUDIO_GENERATE_IMAGE_TOOL_NAME = 'studio_generate_image' as const;

export const STUDIO_TOOL_NAMES = [
  STUDIO_LIST_FILES_TOOL_NAME,
  STUDIO_READ_FILE_TOOL_NAME,
  STUDIO_WRITE_FILE_TOOL_NAME,
  STUDIO_EDIT_FILE_TOOL_NAME,
  STUDIO_MOVE_FILE_TOOL_NAME,
  STUDIO_DELETE_FILE_TOOL_NAME,
  STUDIO_GREP_FILES_TOOL_NAME,
  STUDIO_CREATE_PROJECT_TOOL_NAME,
  STUDIO_VALIDATE_PROJECT_TOOL_NAME,
  STUDIO_TEST_MECHANIC_TOOL_NAME,
  STUDIO_GENERATE_IMAGE_TOOL_NAME,
] as const;

export type StudioToolName = (typeof STUDIO_TOOL_NAMES)[number];

export interface StudioFileDiffHunk {
  readonly path: string;
  readonly oldText: string | null;
  readonly newText: string;
}

type StudioImageMediaType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(['__proto__', 'prototype', 'constructor']);
const READONLY_BUILTIN_MODULE_IDS: ReadonlySet<string> = new Set(['frame-narrative-immunity']);
const DEFAULT_READ_MAX_LINES = 400;
const HARD_READ_MAX_LINES = 800;
const MAX_DIFF_PREVIEW_CHARS = 4_000;
const MAX_GREP_MATCHES = 100;

export interface StudioBeforeWorkspaceMutationInput {
  readonly agent?: Agent;
  readonly scope: WorkspaceScope;
  readonly ownerId: LayerId;
  readonly toolName: StudioToolName;
  readonly signal: AbortSignal;
}

export interface StudioToolsDeps {
  readonly assets: VirtualismAssetsServiceFace;
  readonly prompts: VirtualismPromptsService;
  readonly sandboxRunner: SandboxScriptRunner;
  readonly imageGen?: VirtualismImageGenFace;
  readonly getImageGen?: () => VirtualismImageGenFace | undefined;
  readonly getAttachments?: () => unknown;
  readonly onBeforeWorkspaceMutation?: (
    input: Readonly<StudioBeforeWorkspaceMutationInput>,
  ) => Promise<void>;
}

export interface StudioToolsBundle {
  readonly listFilesTool: ToolDefinition;
  readonly readFileTool: ToolDefinition;
  readonly writeFileTool: ToolDefinition;
  readonly editFileTool: ToolDefinition;
  readonly moveFileTool: ToolDefinition;
  readonly deleteFileTool: ToolDefinition;
  readonly grepFilesTool: ToolDefinition;
  readonly createProjectTool: ToolDefinition;
  readonly validateProjectTool: ToolDefinition;
  readonly testMechanicTool: ToolDefinition;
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
  if (!isAgentScope(scope)) {
    return true;
  }
  return deps.prompts.isStudioSession(scope.session);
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

function isRasterImageMediaType(mimeType: string): mimeType is StudioImageMediaType {
  return (
    mimeType === 'image/png' ||
    mimeType === 'image/jpeg' ||
    mimeType === 'image/webp' ||
    mimeType === 'image/gif'
  );
}

function isImageAttachmentRef(value: unknown): value is ImageBlock['attachment'] {
  return (
    isPlainObject(value) &&
    typeof value['attachmentId'] === 'string' &&
    typeof value['mediaType'] === 'string'
  );
}

async function saveRasterImageAttachment(
  rawAttachments: unknown,
  bytes: Uint8Array,
  mimeType: StudioImageMediaType,
  name: string,
): Promise<ImageBlock['attachment'] | undefined> {
  if (typeof rawAttachments !== 'object' || rawAttachments === null) {
    return undefined;
  }
  const saveImagesFn: unknown = Reflect.get(rawAttachments, 'saveImages');
  if (typeof saveImagesFn !== 'function') {
    return undefined;
  }
  const result: unknown = await Reflect.apply(saveImagesFn, rawAttachments, [
    [{ data: bytes, mediaType: mimeType, name }],
  ]);
  if (!Array.isArray(result)) {
    return undefined;
  }
  const first: unknown = result[0];
  return isImageAttachmentRef(first) ? first : undefined;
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
        readonly entryPath?: string;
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
            ...(folded.sandboxUi.entryPath !== undefined
              ? { entryPath: folded.sandboxUi.entryPath }
              : {}),
            htmlBytes: Buffer.byteLength(folded.sandboxUi.html, 'utf8'),
          }
        : { present: false },
    activeToolNames: [...folded.activeToolNames],
  };
}

interface ResolvedWorkspaceUnitTarget {
  readonly scope: WorkspaceScope;
  readonly ownerId: LayerId;
}

interface ResolvedWorkspacePathTarget extends ResolvedWorkspaceUnitTarget {
  readonly relPath?: WorkspaceRelPath;
  readonly displayPath: string;
}

function inferUnitScopeForLayer(
  assets: VirtualismAssetsServiceFace,
  layerId: LayerId,
): ResolvedWorkspaceUnitTarget | undefined {
  if (assets.getWorkspaceSnapshot !== undefined) {
    const projectSnap = assets.getWorkspaceSnapshot('project', layerId);
    if (projectSnap !== undefined) {
      return { scope: 'project', ownerId: layerId };
    }
    const moduleSnap = assets.getWorkspaceSnapshot('module', layerId);
    if (moduleSnap !== undefined) {
      return { scope: 'module', ownerId: layerId };
    }
    return undefined;
  }
  const layer = assets.getLayer(layerId);
  if (layer === undefined) {
    return undefined;
  }
  return {
    scope: isTopLevelProject(layer) ? 'project' : 'module',
    ownerId: layer.id,
  };
}

function resolveDefaultUnitTarget(
  deps: Readonly<StudioToolsDeps>,
  agent: Agent | undefined,
): ResolvedWorkspaceUnitTarget | undefined {
  const sessionState =
    agent !== undefined ? deps.prompts.studioSessionStateOf(agent.session) : null;
  if (sessionState?.activeProjectId !== undefined) {
    const activeTarget = inferUnitScopeForLayer(deps.assets, sessionState.activeProjectId);
    if (activeTarget !== undefined) {
      // Allow editing a shared module directly when the creator explicitly focused a module without activeProjectId match.
      if (
        sessionState.focusedLayerId !== undefined &&
        sessionState.focusedLayerId !== sessionState.activeProjectId
      ) {
        const focusedTarget = inferUnitScopeForLayer(deps.assets, sessionState.focusedLayerId);
        if (focusedTarget?.scope === 'module') {
          // Default unprefixed paths still target activeProjectId so project authoring never accidentally mutates shared modules;
          // shared modules are addressed unambiguously via `@modules/<id>/...` (or when no activeProjectId is set).
          return activeTarget;
        }
      }
      return activeTarget;
    }
  }
  if (sessionState?.focusedLayerId !== undefined) {
    const focusedTarget = inferUnitScopeForLayer(deps.assets, sessionState.focusedLayerId);
    if (focusedTarget !== undefined) {
      return focusedTarget;
    }
  }
  return undefined;
}

function stripLeadingDotSlash(raw: string): string {
  let trimmed = raw.trim();
  while (trimmed.startsWith('./')) {
    trimmed = trimmed.slice(2);
  }
  if (trimmed === '.') {
    return '';
  }
  return trimmed.replace(/\/+$/, '');
}

function formatWorkspaceDisplayPath(
  defaultUnit: ResolvedWorkspaceUnitTarget | undefined,
  target: Readonly<{ scope: WorkspaceScope; ownerId: LayerId; relPath?: WorkspaceRelPath }>,
): string {
  const isDefault =
    defaultUnit !== undefined &&
    defaultUnit.scope === target.scope &&
    defaultUnit.ownerId === target.ownerId;
  const prefix = isDefault
    ? ''
    : target.scope === 'module'
      ? `@modules/${target.ownerId}`
      : `@projects/${target.ownerId}`;
  if (target.relPath === undefined) {
    return prefix.length > 0 ? prefix : '.';
  }
  return prefix.length > 0 ? `${prefix}/${target.relPath}` : target.relPath;
}

/**
 * Resolves a tool-facing path string into `(scope, ownerId, relPath?)`:
 * - `""` / `"."` -> root of active workspace unit
 * - `"ui/style.css"` -> `<activeUnit>/ui/style.css`
 * - `"@modules/<moduleId>"` or `"@modules/<moduleId>/<relPath>"` -> `modules/<moduleId>/...`
 * - `"@projects/<projectId>"` or `"@projects/<projectId>/<relPath>"` -> `projects/<projectId>/...`
 */
function resolveWorkspacePath(
  deps: Readonly<StudioToolsDeps>,
  agent: Agent | undefined,
  rawPath: string | undefined,
  options?: Readonly<{ requireRelPath?: boolean }>,
): ResolvedWorkspacePathTarget {
  const defaultUnit = resolveDefaultUnitTarget(deps, agent);
  const cleaned = stripLeadingDotSlash(rawPath ?? '');

  if (cleaned.startsWith('@modules/') || cleaned.startsWith('@projects/')) {
    const isMod = cleaned.startsWith('@modules/');
    const scope: WorkspaceScope = isMod ? 'module' : 'project';
    const rest = cleaned.slice(isMod ? '@modules/'.length : '@projects/'.length);
    const slashIdx = rest.indexOf('/');
    const rawOwner = (slashIdx >= 0 ? rest.slice(0, slashIdx) : rest).trim();
    const rawRel = slashIdx >= 0 ? stripLeadingDotSlash(rest.slice(slashIdx + 1)) : '';
    const ownerId = parseLayerId(rawOwner);
    if (rawRel.length === 0) {
      if (options?.requireRelPath === true) {
        throw new DomainError(
          'MISSING_FILE_PATH',
          `Expected a file path inside @${scope}s/${ownerId}/<path>`,
        );
      }
      return {
        scope,
        ownerId,
        displayPath: formatWorkspaceDisplayPath(defaultUnit, { scope, ownerId }),
      };
    }
    const relPath = parseWorkspaceRelPath(rawRel);
    return {
      scope,
      ownerId,
      relPath,
      displayPath: formatWorkspaceDisplayPath(defaultUnit, { scope, ownerId, relPath }),
    };
  }

  if (cleaned.startsWith('@')) {
    throw new DomainError(
      'INVALID_WORKSPACE_PREFIX',
      `Unsupported workspace prefix in "${cleaned}". Use relative paths (e.g. "ui/index.html"), "@modules/<id>/<path>", or "@projects/<id>/<path>".`,
    );
  }

  if (defaultUnit === undefined) {
    throw new DomainError(
      'NO_ACTIVE_PROJECT',
      'No active project is focused in this Studio session. Call studio_create_project first, or specify an explicit "@projects/<id>/<path>" or "@modules/<id>/<path>" target.',
    );
  }

  if (cleaned.length === 0) {
    if (options?.requireRelPath === true) {
      throw new DomainError(
        'MISSING_FILE_PATH',
        'A non-empty workspace relative file path is required',
      );
    }
    return {
      ...defaultUnit,
      displayPath: '.',
    };
  }

  const relPath = parseWorkspaceRelPath(cleaned);
  return {
    ...defaultUnit,
    relPath,
    displayPath: relPath,
  };
}

function assertWritableWorkspaceUnit(target: ResolvedWorkspaceUnitTarget): void {
  if (target.scope === 'module' && READONLY_BUILTIN_MODULE_IDS.has(target.ownerId)) {
    throw new DomainError(
      'READONLY_BUILTIN_MODULE',
      `Built-in standard library module "${target.ownerId}" is read-only. Override its sections or triggers inside your project instead.`,
    );
  }
}

async function notifyBeforeWorkspaceMutation(
  deps: Readonly<StudioToolsDeps>,
  exec: Readonly<{ readonly agent?: Agent; readonly signal: AbortSignal }>,
  target: Readonly<ResolvedWorkspaceUnitTarget>,
  toolName: StudioToolName,
): Promise<void> {
  if (deps.onBeforeWorkspaceMutation === undefined) {
    return;
  }
  await deps.onBeforeWorkspaceMutation({
    ...(exec.agent !== undefined ? { agent: exec.agent } : {}),
    scope: target.scope,
    ownerId: target.ownerId,
    toolName,
    signal: exec.signal,
  });
  exec.signal.throwIfAborted();
}

function assertWorkspaceApiSupported(
  assets: VirtualismAssetsServiceFace,
): asserts assets is VirtualismAssetsServiceFace &
  Required<
    Pick<
      VirtualismAssetsServiceFace,
      | 'getWorkspaceSnapshot'
      | 'readWorkspaceFile'
      | 'writeWorkspaceTextFile'
      | 'createWorkspaceDirectory'
      | 'moveWorkspaceEntry'
      | 'deleteWorkspaceEntry'
      | 'createWorkspaceUnit'
    >
  > {
  if (
    assets.getWorkspaceSnapshot === undefined ||
    assets.readWorkspaceFile === undefined ||
    assets.writeWorkspaceTextFile === undefined ||
    assets.createWorkspaceDirectory === undefined ||
    assets.moveWorkspaceEntry === undefined ||
    assets.deleteWorkspaceEntry === undefined ||
    assets.createWorkspaceUnit === undefined
  ) {
    throw new DomainError(
      'WORKSPACE_API_UNAVAILABLE',
      'Assets service does not expose file-first workspace primitives',
    );
  }
}

function flattenTreeEntries(
  nodes: readonly WorkspaceEntryNode[],
  subPrefix?: WorkspaceRelPath,
): readonly {
  readonly relPath: WorkspaceRelPath;
  readonly kind: 'file' | 'directory';
  readonly role?: string;
  readonly sizeBytes?: number;
}[] {
  const out: Array<{
    readonly relPath: WorkspaceRelPath;
    readonly kind: 'file' | 'directory';
    readonly role?: string;
    readonly sizeBytes?: number;
  }> = [];

  const visit = (list: readonly WorkspaceEntryNode[]) => {
    for (const node of list) {
      const matchesPrefix =
        subPrefix === undefined ||
        node.relPath === subPrefix ||
        node.relPath.startsWith(`${subPrefix}/`);
      if (matchesPrefix) {
        out.push({
          relPath: node.relPath,
          kind: node.kind,
          ...(node.kind === 'file' ? { role: node.role, sizeBytes: node.sizeBytes } : {}),
        });
      }
      if (node.kind === 'directory') {
        visit(node.children);
      }
    }
  };
  visit(nodes);
  return out;
}

function splitLinesNormalized(text: string): readonly string[] {
  const normalized = text.replace(/\r\n/g, '\n');
  if (normalized.length === 0) {
    return [];
  }
  const lines = normalized.split('\n');
  if (lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

function countLineDelta(
  oldText: string | null,
  newText: string,
): { readonly addedLines: number; readonly removedLines: number } {
  const oldLines = oldText !== null ? splitLinesNormalized(oldText) : [];
  const newLines = splitLinesNormalized(newText);
  if (oldText === null) {
    return { addedLines: newLines.length, removedLines: 0 };
  }
  // Fast prefix + suffix trim for exact line delta accounting
  let start = 0;
  while (
    start < oldLines.length &&
    start < newLines.length &&
    oldLines[start] === newLines[start]
  ) {
    start += 1;
  }
  let oldEnd = oldLines.length - 1;
  let newEnd = newLines.length - 1;
  while (oldEnd >= start && newEnd >= start && oldLines[oldEnd] === newLines[newEnd]) {
    oldEnd -= 1;
    newEnd -= 1;
  }
  return {
    removedLines: Math.max(0, oldEnd - start + 1),
    addedLines: Math.max(0, newEnd - start + 1),
  };
}

function clampDiffPreviewText(text: string): string {
  if (text.length <= MAX_DIFF_PREVIEW_CHARS) {
    return text;
  }
  return `${text.slice(0, MAX_DIFF_PREVIEW_CHARS)}\n... [diff preview truncated]`;
}

function buildWindowedEditDiffHunk(
  displayPath: string,
  fullBefore: string,
  matchIndex: number,
  oldChunk: string,
  newChunk: string,
): StudioFileDiffHunk {
  const normalizedBefore = fullBefore.replace(/\r\n/g, '\n');
  const beforeLines = normalizedBefore.split('\n');
  const prefix = normalizedBefore.slice(0, matchIndex);
  const startLineIdx = prefix.split('\n').length - 1;
  const oldChunkLineCount = oldChunk.replace(/\r\n/g, '\n').split('\n').length;
  const ctxStart = Math.max(0, startLineIdx - 3);
  const ctxEnd = Math.min(beforeLines.length, startLineIdx + oldChunkLineCount + 3);
  const contextPre = beforeLines.slice(ctxStart, startLineIdx).join('\n');
  const contextPost = beforeLines.slice(startLineIdx + oldChunkLineCount, ctxEnd).join('\n');

  const joinParts = (mid: string): string => {
    const parts: string[] = [];
    if (contextPre.length > 0) {
      parts.push(contextPre);
    }
    parts.push(mid);
    if (contextPost.length > 0) {
      parts.push(contextPost);
    }
    return clampDiffPreviewText(parts.join('\n'));
  };

  return {
    path: displayPath,
    oldText: joinParts(oldChunk.replace(/\r\n/g, '\n')),
    newText: joinParts(newChunk.replace(/\r\n/g, '\n')),
  };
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

function findMacroInCompiledLayers(
  layers: readonly PromptLayerDef[],
): { readonly sectionId: string; readonly match: string } | undefined {
  for (const layer of layers) {
    if (layer.sections === undefined) {
      continue;
    }
    for (const [sectionId, patch] of Object.entries(layer.sections)) {
      if (patch === null || !Object.hasOwn(layer.sections, sectionId)) {
        continue;
      }
      const m1 = findDynamicMacroMatch(patch.content);
      if (m1 !== undefined) {
        return { sectionId, match: m1 };
      }
      if (patch.title !== undefined) {
        const m2 = findDynamicMacroMatch(patch.title);
        if (m2 !== undefined) {
          return { sectionId, match: m2 };
        }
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

function slugifyTitleToLayerId(title: string): LayerId {
  const ascii = title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const candidate =
    ascii.length > 0 && /^[a-z0-9]/.test(ascii)
      ? ascii
      : `project-${Date.now().toString(36).slice(-6)}`;
  return parseLayerId(candidate);
}

const STUDIO_OUTPUT_SPEC = {
  schema: {
    type: 'object',
    additionalProperties: true,
    properties: {
      ok: { type: 'boolean', required: true },
    },
  },
  render: (_args: unknown, value: unknown): ContentBlock[] => {
    if (isPlainObject(value)) {
      const attachmentCandidate = value['imageAttachment'];
      const llmCopy: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value)) {
        if (k === 'imageAttachment') {
          continue;
        }
        llmCopy[k] = v;
      }
      const blocks: ContentBlock[] = [{ type: 'text', text: JSON.stringify(llmCopy) }];
      if (isImageAttachmentRef(attachmentCandidate)) {
        blocks.push({ type: 'image', attachment: attachmentCandidate });
      }
      return blocks;
    }
    return [{ type: 'text', text: JSON.stringify(value) }];
  },
} as const;

/**
 * Creates the 11 workspace-jailed Studio Architect Coding-Agent tools and their scope-gated `ToolRegistry`.
 * Story Play sessions never observe any `studio_*` tools; Studio Agent sessions observe all 11.
 */
export function createStudioTools(deps: Readonly<StudioToolsDeps>): StudioToolsBundle {
  const listFilesTool = defineTool({
    name: STUDIO_LIST_FILES_TOOL_NAME,
    description:
      'List files and directories inside the active project workspace (e.g. ".", "ui", "assets"), inside a shared module ("@modules/<moduleId>"), or list all workspace projects ("@projects") / shared modules ("@modules").',
    parameters: {
      path: {
        type: 'string',
        description:
          'Optional relative directory path (default "."), "@modules" to list shared library modules, "@modules/<id>" to inspect a module file tree, or "@projects" to list all projects.',
      },
    },
    output: STUDIO_OUTPUT_SPEC,
    async execute(args, exec) {
      exec.signal.throwIfAborted();
      try {
        assertWorkspaceApiSupported(deps.assets);
        const raw = stripLeadingDotSlash(args.path ?? '');
        const sessionState =
          exec.agent !== undefined ? deps.prompts.studioSessionStateOf(exec.agent.session) : null;

        if (raw === '@modules' || raw === '@projects') {
          const wantProjects = raw === '@projects';
          const units = deps.assets
            .listLayers()
            .filter((layer) =>
              wantProjects ? isTopLevelProject(layer) : !isTopLevelProject(layer),
            )
            .map((layer) =>
              toMutableJsonObject({
                id: layer.id,
                title: layer.title,
                version: layer.version,
                scope: wantProjects ? 'project' : 'module',
                ...(layer.summary !== undefined ? { summary: layer.summary } : {}),
                ...(layer.includes !== undefined && layer.includes.length > 0
                  ? { includes: [...layer.includes] }
                  : {}),
              }),
            );
          return {
            ok: true,
            scope: wantProjects ? 'projects-catalog' : 'modules-catalog',
            units,
          };
        }

        const defaultUnit = resolveDefaultUnitTarget(deps, exec.agent);
        if (
          defaultUnit === undefined &&
          !raw.startsWith('@modules/') &&
          !raw.startsWith('@projects/')
        ) {
          const allLayers = deps.assets.listLayers();
          return {
            ok: true,
            activeProjectId: null,
            projects: allLayers
              .filter((l) => isTopLevelProject(l))
              .map((l) => toMutableJsonObject({ id: l.id, title: l.title, version: l.version })),
            modules: allLayers
              .filter((l) => !isTopLevelProject(l))
              .map((l) => toMutableJsonObject({ id: l.id, title: l.title, version: l.version })),
          };
        }

        const resolved = resolveWorkspacePath(deps, exec.agent, raw);
        const snapshot = deps.assets.getWorkspaceSnapshot(resolved.scope, resolved.ownerId);
        if (snapshot === undefined) {
          return formatErrorResponse(
            'WORKSPACE_UNIT_NOT_FOUND',
            `Workspace ${resolved.scope} "${resolved.ownerId}" was not found`,
          );
        }

        const entries = flattenTreeEntries(snapshot.tree, resolved.relPath);
        return {
          ok: true,
          scope: resolved.scope,
          ownerId: resolved.ownerId,
          ...(sessionState?.activeProjectId !== undefined
            ? { activeProjectId: sessionState.activeProjectId }
            : {}),
          path: resolved.displayPath,
          entries: toMutableJsonValue(entries),
          diagnosticsCount: snapshot.diagnostics.length,
          ...(snapshot.diagnostics.length > 0
            ? { diagnostics: toMutableJsonValue(snapshot.diagnostics) }
            : {}),
        };
      } catch (err: unknown) {
        return handleCaughtError(err, 'LIST_FILES_FAILED');
      }
    },
  });

  const readFileTool = defineTool({
    name: STUDIO_READ_FILE_TOOL_NAME,
    description:
      'Read a file from the active project workspace (e.g. "project.yaml", "ui/index.html", "ui/style.css", "ui/stage.js", "cast/hero.yaml", "assets/portraits/hero.webp") or a shared module ("@modules/<id>/..."). Returns 1-based numbered lines for text files, and attaches multimodal image vision blocks for raster images.',
    parameters: {
      path: {
        type: 'string',
        required: true,
        description:
          'Workspace-relative file path (e.g. "ui/stage.js" or "@modules/frame-narrative-immunity/layer.yaml").',
      },
      startLine: {
        type: 'integer',
        description: 'Optional 1-based start line (inclusive, default 1).',
      },
      endLine: {
        type: 'integer',
        description: `Optional 1-based end line (inclusive, max ${HARD_READ_MAX_LINES} lines per read).`,
      },
    },
    output: STUDIO_OUTPUT_SPEC,
    async execute(args, exec) {
      exec.signal.throwIfAborted();
      try {
        assertWorkspaceApiSupported(deps.assets);
        const target = resolveWorkspacePath(deps, exec.agent, args.path, { requireRelPath: true });
        if (target.relPath === undefined) {
          return formatErrorResponse('MISSING_FILE_PATH', 'File path is required');
        }

        if (isBinaryMediaPath(target.relPath)) {
          const assetUri = formatWorkspaceAssetUri(target.scope, target.ownerId, target.relPath);
          const blob =
            deps.assets.readAsset !== undefined
              ? await deps.assets.readAsset(assetUri, exec.signal)
              : undefined;
          exec.signal.throwIfAborted();
          if (blob === undefined) {
            return formatErrorResponse(
              'FILE_NOT_FOUND',
              `Media file "${target.displayPath}" was not found`,
            );
          }

          let imageAttachment: ImageBlock['attachment'] | undefined;
          if (isRasterImageMediaType(blob.mimeType)) {
            try {
              imageAttachment = await saveRasterImageAttachment(
                deps.getAttachments?.(),
                blob.bytes,
                blob.mimeType,
                target.relPath,
              );
              exec.signal.throwIfAborted();
            } catch (err: unknown) {
              if (exec.signal.aborted) {
                throw err;
              }
            }
          }

          return {
            ok: true,
            kind: 'binary',
            path: target.displayPath,
            scope: target.scope,
            ownerId: target.ownerId,
            relPath: target.relPath,
            uri: assetUri,
            mimeType: blob.mimeType,
            sizeBytes: blob.bytes.byteLength,
            attachedAsImage: imageAttachment !== undefined,
            ...(imageAttachment !== undefined
              ? { imageAttachment: toMutableJsonValue(imageAttachment) }
              : {}),
          };
        }

        const fileRes = await deps.assets.readWorkspaceFile(
          target.scope,
          target.ownerId,
          target.relPath,
          exec.signal,
        );
        exec.signal.throwIfAborted();

        if (fileRes.kind === 'binary') {
          return {
            ok: true,
            kind: 'binary',
            path: target.displayPath,
            scope: target.scope,
            ownerId: target.ownerId,
            relPath: target.relPath,
            uri: fileRes.assetUri,
            mimeType: fileRes.mimeType,
            sizeBytes: fileRes.sizeBytes,
          };
        }

        const allLines = fileRes.content.replace(/\r\n/g, '\n').split('\n');
        const totalLines = allLines.length;
        const startLine = Math.max(1, args.startLine ?? 1);
        const requestedEnd =
          args.endLine ?? Math.min(totalLines, startLine + DEFAULT_READ_MAX_LINES - 1);
        const endLine = Math.min(
          totalLines,
          Math.max(startLine, Math.min(requestedEnd, startLine + HARD_READ_MAX_LINES - 1)),
        );

        const slice =
          startLine <= totalLines ? allLines.slice(startLine - 1, endLine) : ([] as string[]);
        const numbered = slice.map((line, idx) => `${startLine + idx}: ${line}`).join('\n');

        return {
          ok: true,
          kind: 'text',
          path: target.displayPath,
          scope: target.scope,
          ownerId: target.ownerId,
          relPath: target.relPath,
          role: fileRes.role,
          mimeType: fileRes.mimeType,
          sizeBytes: fileRes.sizeBytes,
          totalLines,
          startLine,
          endLine,
          truncated: endLine < totalLines,
          content: numbered,
        };
      } catch (err: unknown) {
        return handleCaughtError(err, 'READ_FILE_FAILED');
      }
    },
  });

  const writeFileTool = defineTool({
    name: STUDIO_WRITE_FILE_TOOL_NAME,
    description:
      'Create a new text file or overwrite an existing text file in the project workspace (e.g. "project.yaml", "state.yaml", "prompts/10-core.md", "lore/entry.md", "cast/actor.yaml", "openings/01-intro.yaml", "tables/items.yaml", "scripts/check.js", "ui/index.html", "ui/style.css", "ui/stage.js", "assets/icon.svg"). Parent folders are created automatically and the live Studio preview hot-reloads immediately.',
    parameters: {
      path: {
        type: 'string',
        required: true,
        description:
          'Target workspace-relative text file path (for existing large files, prefer studio_edit_file for surgical edits).',
      },
      content: {
        type: 'string',
        required: true,
        description: 'Complete UTF-8 text content to write to the file.',
      },
      overwrite: {
        type: 'boolean',
        description:
          'Whether overwriting an existing file is permitted (default: true). Pass false to fail if the file already exists.',
      },
    },
    output: STUDIO_OUTPUT_SPEC,
    async execute(args, exec) {
      exec.signal.throwIfAborted();
      try {
        assertWorkspaceApiSupported(deps.assets);
        const target = resolveWorkspacePath(deps, exec.agent, args.path, { requireRelPath: true });
        if (target.relPath === undefined) {
          return formatErrorResponse('MISSING_FILE_PATH', 'File path is required');
        }
        assertWritableWorkspaceUnit(target);

        if (isBinaryMediaPath(target.relPath)) {
          return formatErrorResponse(
            'BINARY_PATH_FORBIDDEN',
            `Cannot write text to binary media path "${target.displayPath}". Use studio_generate_image to generate raster images into assets/.`,
          );
        }

        const role = classifyWorkspaceFileRole(target.relPath);
        if (role === 'prompt') {
          const macroHit = findDynamicMacroMatch(args.content);
          if (macroHit !== undefined) {
            return formatErrorResponse(
              'DYNAMIC_MACRO_FORBIDDEN',
              `Static Tier-0 prompt file "${target.displayPath}" cannot contain dynamic runtime macro "${macroHit}" (breaks Prefix KV Cache). Put mutable data in state.yaml and conditional rules in lore/*.md.`,
            );
          }
        }

        let priorText: string | null = null;
        try {
          const existing = await deps.assets.readWorkspaceFile(
            target.scope,
            target.ownerId,
            target.relPath,
            exec.signal,
          );
          if (existing.kind === 'text') {
            priorText = existing.content;
          }
        } catch {
          priorText = null;
        }
        exec.signal.throwIfAborted();

        if (priorText !== null && args.overwrite === false) {
          return formatErrorResponse(
            'FILE_ALREADY_EXISTS',
            `File "${target.displayPath}" already exists and overwrite=false was set.`,
          );
        }

        await notifyBeforeWorkspaceMutation(deps, exec, target, STUDIO_WRITE_FILE_TOOL_NAME);

        const writeRes = await deps.assets.writeWorkspaceTextFile(
          {
            scope: target.scope,
            ownerId: target.ownerId,
            relPath: target.relPath,
            content: args.content,
          },
          exec.signal,
        );
        exec.signal.throwIfAborted();

        const compiledMacroHit = findMacroInCompiledLayers(writeRes.snapshot.compiledLayers);
        if (compiledMacroHit !== undefined) {
          if (priorText !== null) {
            await deps.assets.writeWorkspaceTextFile(
              {
                scope: target.scope,
                ownerId: target.ownerId,
                relPath: target.relPath,
                content: priorText,
              },
              exec.signal,
            );
          } else {
            await deps.assets.deleteWorkspaceEntry(
              target.scope,
              target.ownerId,
              target.relPath,
              exec.signal,
            );
          }
          return formatErrorResponse(
            'DYNAMIC_MACRO_FORBIDDEN',
            `Static section "${compiledMacroHit.sectionId}" cannot contain dynamic macro "${compiledMacroHit.match}". Changes were rolled back.`,
          );
        }

        const { addedLines, removedLines } = countLineDelta(priorText, args.content);
        const diffs: readonly StudioFileDiffHunk[] = [
          {
            path: target.displayPath,
            oldText: priorText !== null ? clampDiffPreviewText(priorText) : null,
            newText: clampDiffPreviewText(args.content),
          },
        ];

        return {
          ok: true,
          path: target.displayPath,
          scope: target.scope,
          ownerId: target.ownerId,
          relPath: target.relPath,
          role,
          created: priorText === null,
          addedLines,
          removedLines,
          diffs: toMutableJsonValue(diffs),
          diagnostics: toMutableJsonValue(writeRes.snapshot.diagnostics),
        };
      } catch (err: unknown) {
        return handleCaughtError(err, 'WRITE_FILE_FAILED');
      }
    },
  });

  const editFileTool = defineTool({
    name: STUDIO_EDIT_FILE_TOOL_NAME,
    description:
      'Apply surgical search-and-replace edits to an existing text file in the project workspace without rewriting the entire file. Provide either (oldText, newText) for one edit or edits: [{ oldText, newText }] for multiple edits in one file.',
    parameters: {
      path: {
        type: 'string',
        required: true,
        description: 'Workspace-relative path of the existing text file to edit.',
      },
      oldText: {
        type: 'string',
        description:
          'Exact existing text snippet to replace (include 2-3 surrounding lines so it matches uniquely). Required unless edits is set.',
      },
      newText: {
        type: 'string',
        description: 'Replacement text for oldText. Required unless edits is set.',
      },
      replaceAll: {
        type: 'boolean',
        description: 'Replace every occurrence of oldText instead of requiring a unique match.',
      },
      edits: {
        type: 'array',
        description:
          'Optional batch of sequential { oldText, newText, replaceAll? } edits in the same file.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            oldText: { type: 'string', required: true },
            newText: { type: 'string', required: true },
            replaceAll: { type: 'boolean' },
          },
        },
      },
    },
    output: STUDIO_OUTPUT_SPEC,
    async execute(args, exec) {
      exec.signal.throwIfAborted();
      try {
        assertWorkspaceApiSupported(deps.assets);
        const target = resolveWorkspacePath(deps, exec.agent, args.path, { requireRelPath: true });
        if (target.relPath === undefined) {
          return formatErrorResponse('MISSING_FILE_PATH', 'File path is required');
        }
        assertWritableWorkspaceUnit(target);

        const editList: Array<{
          readonly oldText: string;
          readonly newText: string;
          readonly replaceAll: boolean;
        }> = [];

        if (Array.isArray(args.edits) && args.edits.length > 0) {
          for (const item of args.edits) {
            editList.push({
              oldText: item.oldText,
              newText: item.newText,
              replaceAll: item.replaceAll === true,
            });
          }
        } else if (typeof args.oldText === 'string' && typeof args.newText === 'string') {
          editList.push({
            oldText: args.oldText,
            newText: args.newText,
            replaceAll: args.replaceAll === true,
          });
        } else {
          return formatErrorResponse(
            'INVALID_EDIT_ARGS',
            'Provide either (oldText, newText) or a non-empty edits array.',
          );
        }

        const currentFile = await deps.assets.readWorkspaceFile(
          target.scope,
          target.ownerId,
          target.relPath,
          exec.signal,
        );
        exec.signal.throwIfAborted();

        if (currentFile.kind !== 'text') {
          return formatErrorResponse(
            'BINARY_FILE_NOT_EDITABLE',
            `File "${target.displayPath}" is a binary asset and cannot be edited as text.`,
          );
        }

        const originalContent = currentFile.content;
        let working = originalContent.replace(/\r\n/g, '\n');
        const hunks: StudioFileDiffHunk[] = [];

        for (let i = 0; i < editList.length; i += 1) {
          const step = editList[i];
          if (step === undefined) {
            continue;
          }
          const needle = step.oldText.replace(/\r\n/g, '\n');
          const replacement = step.newText.replace(/\r\n/g, '\n');
          if (needle.length === 0) {
            return formatErrorResponse(
              'EMPTY_EDIT_TARGET',
              `Edit #${i + 1}: oldText must be non-empty. Use studio_write_file to write an empty file.`,
            );
          }

          const firstIdx = working.indexOf(needle);
          if (firstIdx < 0) {
            const totalLines = working.split('\n').length;
            return formatErrorResponse(
              'EDIT_TARGET_NOT_FOUND',
              `Edit #${i + 1}: oldText was not found in "${target.displayPath}" (${totalLines} lines). Call studio_read_file to inspect exact current lines.`,
            );
          }

          if (step.replaceAll) {
            hunks.push(
              buildWindowedEditDiffHunk(target.displayPath, working, firstIdx, needle, replacement),
            );
            working = working.split(needle).join(replacement);
          } else {
            const secondIdx = working.indexOf(needle, firstIdx + needle.length);
            if (secondIdx >= 0) {
              return formatErrorResponse(
                'EDIT_TARGET_AMBIGUOUS',
                `Edit #${i + 1}: oldText matched multiple locations in "${target.displayPath}". Include more surrounding lines to make oldText unique, or set replaceAll: true.`,
              );
            }
            hunks.push(
              buildWindowedEditDiffHunk(target.displayPath, working, firstIdx, needle, replacement),
            );
            working = `${working.slice(0, firstIdx)}${replacement}${working.slice(firstIdx + needle.length)}`;
          }
        }

        const role = classifyWorkspaceFileRole(target.relPath);
        if (role === 'prompt') {
          const macroHit = findDynamicMacroMatch(working);
          if (macroHit !== undefined) {
            return formatErrorResponse(
              'DYNAMIC_MACRO_FORBIDDEN',
              `Static Tier-0 prompt file "${target.displayPath}" cannot contain dynamic runtime macro "${macroHit}".`,
            );
          }
        }

        await notifyBeforeWorkspaceMutation(deps, exec, target, STUDIO_EDIT_FILE_TOOL_NAME);

        const writeRes = await deps.assets.writeWorkspaceTextFile(
          {
            scope: target.scope,
            ownerId: target.ownerId,
            relPath: target.relPath,
            content: working,
          },
          exec.signal,
        );
        exec.signal.throwIfAborted();

        const compiledMacroHit = findMacroInCompiledLayers(writeRes.snapshot.compiledLayers);
        if (compiledMacroHit !== undefined) {
          await deps.assets.writeWorkspaceTextFile(
            {
              scope: target.scope,
              ownerId: target.ownerId,
              relPath: target.relPath,
              content: originalContent,
            },
            exec.signal,
          );
          return formatErrorResponse(
            'DYNAMIC_MACRO_FORBIDDEN',
            `Static section "${compiledMacroHit.sectionId}" cannot contain dynamic macro "${compiledMacroHit.match}". Edit was rolled back.`,
          );
        }

        const { addedLines, removedLines } = countLineDelta(originalContent, working);

        return {
          ok: true,
          path: target.displayPath,
          scope: target.scope,
          ownerId: target.ownerId,
          relPath: target.relPath,
          role,
          editsApplied: editList.length,
          addedLines,
          removedLines,
          diffs: toMutableJsonValue(hunks),
          diagnostics: toMutableJsonValue(writeRes.snapshot.diagnostics),
        };
      } catch (err: unknown) {
        return handleCaughtError(err, 'EDIT_FILE_FAILED');
      }
    },
  });

  const moveFileTool = defineTool({
    name: STUDIO_MOVE_FILE_TOOL_NAME,
    description:
      'Rename or move a file or folder within the same workspace project or module (e.g. fromPath: "assets/raw.webp", toPath: "assets/portraits/hero.webp").',
    parameters: {
      fromPath: {
        type: 'string',
        required: true,
        description: 'Existing workspace-relative file or directory path.',
      },
      toPath: {
        type: 'string',
        required: true,
        description: 'Destination workspace-relative file or directory path.',
      },
      overwrite: {
        type: 'boolean',
        description: 'Overwrite destination if it already exists (default: false).',
      },
    },
    output: STUDIO_OUTPUT_SPEC,
    async execute(args, exec) {
      exec.signal.throwIfAborted();
      try {
        assertWorkspaceApiSupported(deps.assets);
        const src = resolveWorkspacePath(deps, exec.agent, args.fromPath, { requireRelPath: true });
        const dst = resolveWorkspacePath(deps, exec.agent, args.toPath, { requireRelPath: true });
        if (src.relPath === undefined || dst.relPath === undefined) {
          return formatErrorResponse('MISSING_FILE_PATH', 'Both fromPath and toPath are required');
        }
        if (src.scope !== dst.scope || src.ownerId !== dst.ownerId) {
          return formatErrorResponse(
            'CROSS_UNIT_MOVE_UNSUPPORTED',
            'fromPath and toPath must belong to the same project or module.',
          );
        }
        assertWritableWorkspaceUnit(src);

        await notifyBeforeWorkspaceMutation(deps, exec, src, STUDIO_MOVE_FILE_TOOL_NAME);

        const res = await deps.assets.moveWorkspaceEntry(
          {
            scope: src.scope,
            ownerId: src.ownerId,
            fromPath: src.relPath,
            toPath: dst.relPath,
            ...(args.overwrite !== undefined ? { overwrite: args.overwrite } : {}),
          },
          exec.signal,
        );
        exec.signal.throwIfAborted();

        return {
          ok: true,
          scope: src.scope,
          ownerId: src.ownerId,
          fromPath: src.displayPath,
          toPath: dst.displayPath,
          diagnostics: toMutableJsonValue(res.snapshot.diagnostics),
        };
      } catch (err: unknown) {
        return handleCaughtError(err, 'MOVE_FILE_FAILED');
      }
    },
  });

  const deleteFileTool = defineTool({
    name: STUDIO_DELETE_FILE_TOOL_NAME,
    description:
      'Delete a file or directory inside a project or module workspace (cannot delete the root manifest project.yaml or layer.yaml).',
    parameters: {
      path: {
        type: 'string',
        required: true,
        description: 'Workspace-relative file or directory path to delete.',
      },
    },
    output: STUDIO_OUTPUT_SPEC,
    async execute(args, exec) {
      exec.signal.throwIfAborted();
      try {
        assertWorkspaceApiSupported(deps.assets);
        const target = resolveWorkspacePath(deps, exec.agent, args.path, { requireRelPath: true });
        if (target.relPath === undefined) {
          return formatErrorResponse('MISSING_FILE_PATH', 'File path is required');
        }
        assertWritableWorkspaceUnit(target);

        await notifyBeforeWorkspaceMutation(deps, exec, target, STUDIO_DELETE_FILE_TOOL_NAME);

        const res = await deps.assets.deleteWorkspaceEntry(
          target.scope,
          target.ownerId,
          target.relPath,
          exec.signal,
        );
        exec.signal.throwIfAborted();

        return {
          ok: true,
          path: target.displayPath,
          scope: target.scope,
          ownerId: target.ownerId,
          relPath: target.relPath,
          deleted: res.deleted,
          diagnostics: toMutableJsonValue(res.snapshot.diagnostics),
        };
      } catch (err: unknown) {
        return handleCaughtError(err, 'DELETE_FILE_FAILED');
      }
    },
  });

  const grepFilesTool = defineTool({
    name: STUDIO_GREP_FILES_TOOL_NAME,
    description:
      'Search text across files in the active project workspace (and optionally included shared modules) by substring or regular expression.',
    parameters: {
      query: {
        type: 'string',
        required: true,
        description: 'Search text or regular expression pattern.',
      },
      path: {
        type: 'string',
        description:
          'Optional directory or file path filter (e.g. "ui", "prompts", "@modules/changan-engine-shichen").',
      },
      isRegex: {
        type: 'boolean',
        description:
          'Treat query as a JavaScript RegExp pattern (default: false, case-insensitive substring).',
      },
      includeModules: {
        type: 'boolean',
        description:
          'Also search shared modules mounted in active project includes (default: false).',
      },
    },
    output: STUDIO_OUTPUT_SPEC,
    async execute(args, exec) {
      exec.signal.throwIfAborted();
      try {
        assertWorkspaceApiSupported(deps.assets);
        const needle = args.query.trim();
        if (needle.length === 0) {
          return formatErrorResponse('EMPTY_GREP_QUERY', 'Search query must be non-empty');
        }

        let regex: RegExp | undefined;
        if (args.isRegex === true) {
          try {
            regex = new RegExp(needle, 'i');
          } catch (err: unknown) {
            return formatErrorResponse(
              'INVALID_REGEX',
              err instanceof Error ? err.message : String(err),
            );
          }
        }
        const lowerNeedle = needle.toLowerCase();

        const defaultUnit = resolveDefaultUnitTarget(deps, exec.agent);
        const targets: Array<{
          readonly scope: WorkspaceScope;
          readonly ownerId: LayerId;
          readonly subPath?: WorkspaceRelPath;
        }> = [];

        if (args.path !== undefined && stripLeadingDotSlash(args.path).length > 0) {
          const resolved = resolveWorkspacePath(deps, exec.agent, args.path);
          targets.push({
            scope: resolved.scope,
            ownerId: resolved.ownerId,
            ...(resolved.relPath !== undefined ? { subPath: resolved.relPath } : {}),
          });
        } else if (defaultUnit !== undefined) {
          targets.push(defaultUnit);
          if (args.includeModules === true) {
            const rootLayer = deps.assets.getLayer(defaultUnit.ownerId);
            for (const incId of rootLayer?.includes ?? []) {
              const incTarget = inferUnitScopeForLayer(deps.assets, incId);
              if (incTarget !== undefined) {
                targets.push(incTarget);
              }
            }
          }
        } else {
          return formatErrorResponse(
            'NO_ACTIVE_PROJECT',
            'No active project is focused; pass an explicit path such as "@projects/<id>".',
          );
        }

        const matches: Array<{
          readonly path: string;
          readonly line: number;
          readonly text: string;
        }> = [];
        let truncated = false;

        for (const unit of targets) {
          if (truncated) {
            break;
          }
          const snap = deps.assets.getWorkspaceSnapshot(unit.scope, unit.ownerId);
          if (snap === undefined) {
            continue;
          }
          const files = flattenTreeEntries(snap.tree, unit.subPath).filter(
            (entry) => entry.kind === 'file' && !isBinaryMediaPath(entry.relPath),
          );
          for (const file of files) {
            exec.signal.throwIfAborted();
            if (matches.length >= MAX_GREP_MATCHES) {
              truncated = true;
              break;
            }
            const readRes = await deps.assets.readWorkspaceFile(
              unit.scope,
              unit.ownerId,
              file.relPath,
              exec.signal,
            );
            if (readRes.kind !== 'text') {
              continue;
            }
            const displayPath = formatWorkspaceDisplayPath(defaultUnit, {
              scope: unit.scope,
              ownerId: unit.ownerId,
              relPath: file.relPath,
            });
            const lines = readRes.content.replace(/\r\n/g, '\n').split('\n');
            for (let idx = 0; idx < lines.length; idx += 1) {
              const lineText = lines[idx] ?? '';
              const hit =
                regex !== undefined
                  ? regex.test(lineText)
                  : lineText.toLowerCase().includes(lowerNeedle);
              if (hit) {
                matches.push({
                  path: displayPath,
                  line: idx + 1,
                  text: lineText.slice(0, 240),
                });
                if (matches.length >= MAX_GREP_MATCHES) {
                  truncated = true;
                  break;
                }
              }
            }
          }
        }

        return {
          ok: true,
          query: needle,
          matchCount: matches.length,
          truncated,
          matches: toMutableJsonValue(matches),
        };
      } catch (err: unknown) {
        return handleCaughtError(err, 'GREP_FILES_FAILED');
      }
    },
  });

  const createProjectTool = defineTool({
    name: STUDIO_CREATE_PROJECT_TOOL_NAME,
    description:
      'Create a new directory-backed Virtualism project (workspace/projects/<id>/) or reusable module (workspace/modules/<id>/) and automatically focus the current Studio session onto it.',
    parameters: {
      title: {
        type: 'string',
        required: true,
        description: 'Human-readable project or module title.',
      },
      id: {
        type: 'string',
        description:
          'Optional slug ID matching /^[a-z0-9][a-z0-9._-]{0,63}$/ (auto-derived from title if omitted).',
      },
      scope: {
        type: 'string',
        enum: ['project', 'module'],
        description: 'Create a playable "project" (default) or reusable "module".',
      },
      summary: {
        type: 'string',
        description: 'Optional short summary written to project.yaml / layer.yaml.',
      },
      includes: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Ordered base module IDs to mount in includes (defaults to ["frame-narrative-immunity"] for new projects when available).',
      },
    },
    output: STUDIO_OUTPUT_SPEC,
    async execute(args, exec) {
      exec.signal.throwIfAborted();
      try {
        assertWorkspaceApiSupported(deps.assets);
        const scope: WorkspaceScope = args.scope === 'module' ? 'module' : 'project';
        const title = args.title.trim();
        if (title.length === 0) {
          return formatErrorResponse('INVALID_TITLE', 'Title must be non-empty');
        }
        const id = args.id !== undefined ? parseLayerId(args.id) : slugifyTitleToLayerId(title);

        let includes: readonly LayerId[] | undefined;
        if (args.includes !== undefined) {
          includes = args.includes.map((rawId) => parseLayerId(rawId));
        } else if (scope === 'project') {
          const builtinFrameId = parseLayerId('frame-narrative-immunity');
          if (deps.assets.getLayer(builtinFrameId) !== undefined) {
            includes = [builtinFrameId];
          }
        }

        const created = await deps.assets.createWorkspaceUnit(
          {
            scope,
            id,
            title,
            ...(args.summary !== undefined ? { summary: args.summary } : {}),
            ...(includes !== undefined ? { includes } : {}),
          },
          exec.signal,
        );
        exec.signal.throwIfAborted();

        // Focus the active Studio session onto the newly created project so subsequent file tools
        // in the same turn write directly into it and the Studio UI switches to it seamlessly.
        if (exec.agent !== undefined && deps.prompts.isStudioSession(exec.agent.session)) {
          const prev = deps.prompts.studioSessionStateOf(exec.agent.session);
          const nextLock: StudioSessionLockPayload =
            scope === 'project'
              ? {
                  schemaVersion: 1,
                  activeProjectId: created.layer.id,
                  focusedLayerId: created.layer.id,
                  createdAtMs: prev?.createdAtMs ?? Date.now(),
                }
              : {
                  schemaVersion: 1,
                  ...(prev?.activeProjectId !== undefined
                    ? { activeProjectId: prev.activeProjectId }
                    : {}),
                  focusedLayerId: created.layer.id,
                  createdAtMs: prev?.createdAtMs ?? Date.now(),
                };
          appendPluginRecord(exec.agent.session, PLUGIN_RECORD_TYPES.studioSessionLock, nextLock);
        }

        return {
          ok: true,
          scope,
          id: created.layer.id,
          title: created.layer.title,
          manifestPath:
            scope === 'project' ? 'project.yaml' : `@modules/${created.layer.id}/layer.yaml`,
          includes: [...(created.layer.includes ?? [])],
          focusedInSession: scope === 'project',
        };
      } catch (err: unknown) {
        return handleCaughtError(err, 'CREATE_PROJECT_FAILED');
      }
    },
  });

  const validateProjectTool = defineTool({
    name: STUDIO_VALIDATE_PROJECT_TOOL_NAME,
    description:
      'Compile and validate the active project (or a specified projectId/moduleId): checks YAML/Markdown/UI syntax diagnostics, verifies includes linearization, checks Tier-0 static prompt macro purity, verifies mode:"stage" playability hooks, and checks that all referenced local assets exist on disk.',
    parameters: {
      projectId: {
        type: 'string',
        description: 'Optional project or module ID to validate (defaults to active project).',
      },
    },
    output: STUDIO_OUTPUT_SPEC,
    async execute(args, exec) {
      exec.signal.throwIfAborted();
      try {
        assertWorkspaceApiSupported(deps.assets);
        const unit =
          args.projectId !== undefined
            ? inferUnitScopeForLayer(deps.assets, parseLayerId(args.projectId))
            : resolveDefaultUnitTarget(deps, exec.agent);
        if (unit === undefined) {
          return formatErrorResponse(
            'PROJECT_NOT_FOUND',
            args.projectId !== undefined
              ? `Project or module "${args.projectId}" was not found`
              : 'No active project is focused in this Studio session.',
          );
        }

        const snapshot: WorkspaceUnitSnapshot | undefined = deps.assets.getWorkspaceSnapshot(
          unit.scope,
          unit.ownerId,
        );
        if (snapshot === undefined) {
          return formatErrorResponse(
            'PROJECT_NOT_FOUND',
            `Workspace unit "${unit.ownerId}" was not found`,
          );
        }

        const diagnostics: WorkspaceDiagnostic[] = [...snapshot.diagnostics];
        const errors: string[] = diagnostics
          .filter((d) => d.severity === 'error')
          .map((d) => `${d.relPath}: [${d.code}] ${d.message}`);
        const warnings: string[] = diagnostics
          .filter((d) => d.severity === 'warning')
          .map((d) => `${d.relPath}: [${d.code}] ${d.message}`);

        let foldedSummary: FoldedCompositionSummary | undefined;
        const rootLayer =
          snapshot.compiledLayers.find((l) => l.id === unit.ownerId) ?? snapshot.compiledLayers[0];
        if (rootLayer !== undefined) {
          try {
            const linearized = linearizeLayerIncludes([rootLayer.id], (id) =>
              deps.assets.getLayer(id),
            );
            for (const depLayer of linearized) {
              if (depLayer.id === rootLayer.id) {
                continue;
              }
              const depUnit = inferUnitScopeForLayer(deps.assets, depLayer.id);
              const depSnap =
                depUnit !== undefined
                  ? deps.assets.getWorkspaceSnapshot(depUnit.scope, depUnit.ownerId)
                  : undefined;
              for (const d of depSnap?.diagnostics ?? []) {
                const msg = `@${depUnit?.scope ?? 'module'}s/${depLayer.id}/${d.relPath}: [${d.code}] ${d.message}`;
                if (d.severity === 'error') {
                  errors.push(msg);
                } else {
                  warnings.push(msg);
                }
              }
            }

            const folded = foldLayerStack(linearized);
            foldedSummary = summarizeFoldedComposition(folded);

            const macroHit = findMacroInFoldedSections(folded);
            if (macroHit !== undefined) {
              errors.push(
                `Section "${macroHit.sectionId}" contains forbidden dynamic macro "${macroHit.match}" in Tier-0 static prompt.`,
              );
            }

            if (folded.sandboxUi !== undefined && (folded.sandboxUi.mode ?? 'hud') === 'stage') {
              if (!hasStageNarrativeBridge(folded.sandboxUi.html)) {
                errors.push(
                  'Custom ui/ in mode:"stage" replaces Virtualism native chat and MUST integrate both window.Virtualism.onState(...) narrative stream rendering and window.Virtualism.sendPrompt(...) player input.',
                );
              }
            }

            // Verify referenced asset URIs in cast & bundled UI assetAliases exist on disk
            if (deps.assets.readAsset !== undefined) {
              const urisToCheck = new Map<AssetUri, string>();
              const cast = readCastCapability(folded.capabilities);
              for (const actor of Object.values(cast.actors)) {
                if (actor.presentation.avatar !== undefined) {
                  urisToCheck.set(actor.presentation.avatar, `cast/${actor.id} avatar`);
                }
                for (const [spKey, spUri] of Object.entries(actor.presentation.sprites ?? {})) {
                  urisToCheck.set(spUri, `cast/${actor.id} sprite "${spKey}"`);
                }
              }
              for (const [aliasKey, aliasUri] of Object.entries(
                folded.sandboxUi?.assetAliases ?? {},
              )) {
                urisToCheck.set(aliasUri, `ui asset "${aliasKey}"`);
              }

              for (const [uri, sourceDesc] of urisToCheck) {
                const blob = await deps.assets.readAsset(uri, exec.signal);
                exec.signal.throwIfAborted();
                if (blob === undefined) {
                  errors.push(`Missing media asset on disk for ${sourceDesc}: ${uri}`);
                }
              }
            }
          } catch (err: unknown) {
            errors.push(err instanceof Error ? err.message : String(err));
          }
        } else if (errors.length === 0) {
          errors.push(`Workspace unit "${unit.ownerId}" failed to compile a valid manifest.`);
        }

        return {
          ok: true,
          scope: unit.scope,
          id: unit.ownerId,
          valid: errors.length === 0,
          errors,
          warnings,
          diagnostics: toMutableJsonValue(diagnostics),
          ...(foldedSummary !== undefined
            ? { foldedSummary: toMutableJsonValue(foldedSummary) }
            : {}),
        };
      } catch (err: unknown) {
        return handleCaughtError(err, 'VALIDATE_PROJECT_FAILED');
      }
    },
  });

  const testMechanicTool = defineTool({
    name: STUDIO_TEST_MECHANIC_TOOL_NAME,
    description:
      'Execute a Tier-1 Worker-Thread rule mechanic script (by scriptPath like "scripts/check.js", by scriptId, or via inline code) against the project folded tables and state contract using a deterministic preview seed.',
    parameters: {
      scriptPath: {
        type: 'string',
        description: 'Workspace-relative JS mechanic file path (e.g. "scripts/shichen.js").',
      },
      scriptId: {
        type: 'string',
        description: 'Script ID inside folded project scripts (e.g. "shichen").',
      },
      code: {
        type: 'string',
        description: 'Optional inline JS script source to execute directly in the sandbox worker.',
      },
      layerId: {
        type: 'string',
        description:
          'Optional project or module ID supplying folded state & tables (defaults to active project).',
      },
      args: {
        type: 'object',
        additionalProperties: true,
        description: 'JSON arguments object passed as `args` to `(ctx, args)`.',
      },
      worldStateOverride: {
        type: 'object',
        additionalProperties: true,
        description: 'Optional world state JSON object overriding initialWorldState.',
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
            return formatErrorResponse(
              'LAYER_NOT_FOUND',
              `Project or module "${parsedId}" was not found`,
            );
          }
        }

        let scriptCode: string | undefined;
        if (args.code !== undefined && args.code.trim().length > 0) {
          scriptCode = args.code;
        } else if (args.scriptPath !== undefined && args.scriptPath.trim().length > 0) {
          assertWorkspaceApiSupported(deps.assets);
          const target = resolveWorkspacePath(deps, exec.agent, args.scriptPath, {
            requireRelPath: true,
          });
          if (target.relPath !== undefined) {
            const readRes = await deps.assets.readWorkspaceFile(
              target.scope,
              target.ownerId,
              target.relPath,
              exec.signal,
            );
            exec.signal.throwIfAborted();
            if (readRes.kind === 'text') {
              scriptCode = readRes.content;
            }
          }
          if (scriptCode === undefined) {
            return formatErrorResponse(
              'SCRIPT_NOT_FOUND',
              `Mechanic script file "${args.scriptPath}" could not be read as text.`,
            );
          }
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
              `Mechanic script "${args.scriptId}" was not found in target project stack.`,
            );
          }
        } else {
          return formatErrorResponse(
            'MISSING_SCRIPT_INPUT',
            'Provide scriptPath (e.g. "scripts/check.js"), scriptId, or inline code to test.',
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

  const generateImageTool = defineTool({
    name: STUDIO_GENERATE_IMAGE_TOOL_NAME,
    description:
      'Generate visual artwork (character portraits, expression sprites, stage backgrounds, maps, or UI textures) and save the image file directly to disk inside the active project workspace (e.g. outputPath: "assets/portraits/hero.png"). Reference generated files via clean relative paths ("./assets/..." in cast/*.yaml, "../assets/..." in ui/index.html & ui/style.css).',
    parameters: {
      prompt: {
        type: 'string',
        required: true,
        description:
          'Detailed art-direction prompt including subject, framing, lighting, and visual style.',
      },
      outputPath: {
        type: 'string',
        description:
          'Target relative path under assets/ on disk (e.g. "assets/portraits/hero.png" or "assets/stage/backdrop.webp").',
      },
      referencePaths: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Optional list of up to 4 workspace image paths (e.g. ["assets/portraits/hero.png", "@modules/cast/assets/hero.webp"]) to preserve character/style consistency.',
      },
      referenceAssets: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Optional list of up to 4 explicit asset URIs (vt-asset://... or cas://sha256/...).',
      },
      negativePrompt: {
        type: 'string',
        description: 'Optional visual artifacts or elements to avoid.',
      },
      aspectRatio: {
        type: 'string',
        enum: [...IMAGE_ASPECT_RATIOS],
        description:
          'Target aspect ratio ("1:1" for avatars, "3:4" for portraits/sprites, "16:9" for stage backdrops/CGs, "4:3", "9:16").',
      },
      label: {
        type: 'string',
        description: 'Optional human-readable asset label.',
      },
      tags: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional media tags.',
      },
      routeId: {
        type: 'string',
        description: 'Optional explicit image generation route ID override.',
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

        let targetUnit = resolveDefaultUnitTarget(deps, exec.agent);
        let outputPath: WorkspaceRelPath | undefined;
        if (args.outputPath !== undefined && args.outputPath.trim().length > 0) {
          const cleanedOut = stripLeadingDotSlash(args.outputPath);
          if (cleanedOut.startsWith('@modules/') || cleanedOut.startsWith('@projects/')) {
            const resolvedOut = resolveWorkspacePath(deps, exec.agent, cleanedOut, {
              requireRelPath: true,
            });
            assertWritableWorkspaceUnit(resolvedOut);
            targetUnit = { scope: resolvedOut.scope, ownerId: resolvedOut.ownerId };
            const rawRel = resolvedOut.relPath ?? parseWorkspaceRelPath('assets/generated.png');
            outputPath = rawRel.startsWith('assets/')
              ? rawRel
              : parseWorkspaceRelPath(`assets/${rawRel}`);
          } else {
            const normalizedRel = cleanedOut.startsWith('assets/')
              ? cleanedOut
              : `assets/${cleanedOut}`;
            outputPath = parseWorkspaceRelPath(normalizedRel);
          }
        }
        if (targetUnit !== undefined) {
          assertWritableWorkspaceUnit(targetUnit);
        }

        const resolvedRefUris: AssetUri[] = [];
        for (const rawRefPath of args.referencePaths ?? []) {
          const trimmed = stripLeadingDotSlash(rawRefPath);
          if (trimmed.length === 0) {
            continue;
          }
          if (trimmed.startsWith('vt-asset://') || trimmed.startsWith('cas://')) {
            resolvedRefUris.push(parseAssetUri(trimmed));
          } else {
            const refTarget = resolveWorkspacePath(deps, exec.agent, trimmed, {
              requireRelPath: true,
            });
            if (refTarget.relPath !== undefined) {
              resolvedRefUris.push(
                formatWorkspaceAssetUri(refTarget.scope, refTarget.ownerId, refTarget.relPath),
              );
            }
          }
        }
        for (const rawUri of args.referenceAssets ?? []) {
          const trimmed = rawUri.trim();
          if (trimmed.length === 0) {
            continue;
          }
          if (trimmed.startsWith('vt-asset://') || trimmed.startsWith('cas://')) {
            resolvedRefUris.push(parseAssetUri(trimmed));
          } else {
            const refTarget = resolveWorkspacePath(deps, exec.agent, trimmed, {
              requireRelPath: true,
            });
            if (refTarget.relPath !== undefined) {
              resolvedRefUris.push(
                formatWorkspaceAssetUri(refTarget.scope, refTarget.ownerId, refTarget.relPath),
              );
            }
          }
        }

        const dedupedRefs = [...new Set(resolvedRefUris)];
        if (dedupedRefs.length > MAX_IMAGE_GEN_REFERENCE_ASSETS) {
          throw new DomainError(
            'TOO_MANY_REFERENCE_ASSETS',
            `At most ${MAX_IMAGE_GEN_REFERENCE_ASSETS} reference images may be passed`,
          );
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

        if (targetUnit !== undefined) {
          await notifyBeforeWorkspaceMutation(
            deps,
            exec,
            targetUnit,
            STUDIO_GENERATE_IMAGE_TOOL_NAME,
          );
        }

        const result = await imageGen.generate(
          {
            prompt,
            ...(negativePrompt !== undefined ? { negativePrompt } : {}),
            ...(aspectRatio !== undefined ? { aspectRatio } : {}),
            ...(dedupedRefs.length > 0 ? { referenceAssets: dedupedRefs } : {}),
            ...(label !== undefined ? { label } : {}),
            ...(args.tags !== undefined ? { tags: args.tags } : {}),
            ...(routeId !== undefined ? { routeId } : {}),
            ...(targetUnit !== undefined ? { projectId: targetUnit.ownerId } : {}),
            ...(outputPath !== undefined ? { outputPath } : {}),
          },
          exec.signal,
        );
        exec.signal.throwIfAborted();

        const finalRelPath = result.asset.relPath ?? outputPath;
        return {
          ok: true,
          ...(finalRelPath !== undefined
            ? {
                outputPath: finalRelPath,
                relativeFromRoot: `./${finalRelPath}`,
                relativeFromUi: `../${finalRelPath}`,
              }
            : {}),
          uri: result.asset.uri,
          sha256: result.asset.sha256,
          mimeType:
            result.asset.mimeType ??
            (finalRelPath !== undefined ? inferWorkspaceMimeType(finalRelPath) : 'image/png'),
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
    [STUDIO_LIST_FILES_TOOL_NAME, listFilesTool],
    [STUDIO_READ_FILE_TOOL_NAME, readFileTool],
    [STUDIO_WRITE_FILE_TOOL_NAME, writeFileTool],
    [STUDIO_EDIT_FILE_TOOL_NAME, editFileTool],
    [STUDIO_MOVE_FILE_TOOL_NAME, moveFileTool],
    [STUDIO_DELETE_FILE_TOOL_NAME, deleteFileTool],
    [STUDIO_GREP_FILES_TOOL_NAME, grepFilesTool],
    [STUDIO_CREATE_PROJECT_TOOL_NAME, createProjectTool],
    [STUDIO_VALIDATE_PROJECT_TOOL_NAME, validateProjectTool],
    [STUDIO_TEST_MECHANIC_TOOL_NAME, testMechanicTool],
    [STUDIO_GENERATE_IMAGE_TOOL_NAME, generateImageTool],
  ]);

  const allStudioTools: readonly ToolDefinition[] = [
    listFilesTool,
    readFileTool,
    writeFileTool,
    editFileTool,
    moveFileTool,
    deleteFileTool,
    grepFilesTool,
    createProjectTool,
    validateProjectTool,
    testMechanicTool,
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
    listFilesTool,
    readFileTool,
    writeFileTool,
    editFileTool,
    moveFileTool,
    deleteFileTool,
    grepFilesTool,
    createProjectTool,
    validateProjectTool,
    testMechanicTool,
    generateImageTool,
    toolRegistry,
  };
}
