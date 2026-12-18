import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import type { Context } from '@deepseek-ai/cordis';
import {
  type AgentOptions,
  type AgentRegistry,
  installModelSelection,
} from '@deepseek-ai/dsh-agent';
import type AgentDefaultModelConfig from '@deepseek-ai/dsh-agent-default-model';
import { dshHomePath } from '@deepseek-ai/dsh-home-paths';
import {
  type ContentBlock,
  createUserMessage,
  type ImageBlock,
  type UserMessage,
} from '@deepseek-ai/dsh-llm';
import { extractTextContent } from '@deepseek-ai/dsh-llm/message';
import { type Session, SessionId, type SessionStore } from '@deepseek-ai/dsh-session';
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store';
import type { ToolRegistry } from '@deepseek-ai/dsh-tools';
import type {
  StudioAgentLifecycleHooks,
  StudioAgentPreStepInput,
  StudioAgentTurnFinishedInput,
  VirtualismPromptsService,
} from '@virtualism/prompt-composer';
import {
  AUTO_IMAGE_ROUTE_ID,
  assertNever,
  type CapabilityConfigValue,
  type CasSha256,
  type CastActorProfile,
  DomainError,
  extractStudioAssetMentions,
  type FoldedLayerComposition,
  foldLayerStack,
  formatCasAssetUri,
  formatWorkspaceAssetUri,
  type ImageGenConfigSnapshot,
  inferSectionSlotFromLegacyOrder,
  inspectLayerPrimitives,
  isBinaryMediaPath,
  isTopLevelProject,
  type JsonObject,
  type JsonValue,
  type LayerId,
  type LayerOpeningDef,
  type LayerTriggerPatch,
  linearizeLayerIncludes,
  type MediaAssetSummary,
  type ParsedStudioElementMention,
  type ParsedStudioFileMention,
  PLUGIN_RECORD_TYPES,
  type PromptLayerDef,
  type ResolvedLayerSection,
  readCastCapability,
  readOpeningsCapability,
  type SandboxMechanicScriptDef,
  type StateFieldSchema,
  type StudioSessionLockPayload,
  type VirtualismAssetsServiceFace,
  type VirtualismImageGenFace,
  type VirtualismRpcRequest,
  type VirtualismRpcResponse,
  type WorkspaceEntryNode,
  type WorkspaceScope,
} from '@virtualism/shared';
import type { SandboxScriptRunner } from './sandbox.ts';
import { buildStudioArchitectSystemPrompt } from './studio-agent/prompt.ts';
import {
  createStudioTools,
  type StudioBeforeWorkspaceMutationInput,
  type StudioToolsBundle,
  summarizeFoldedComposition,
} from './studio-agent/tools.ts';

export { buildStudioArchitectSystemPrompt } from './studio-agent/prompt.ts';
export {
  createStudioTools,
  type FoldedCompositionSummary,
  STUDIO_CREATE_PROJECT_TOOL_NAME,
  STUDIO_DELETE_FILE_TOOL_NAME,
  STUDIO_EDIT_FILE_TOOL_NAME,
  STUDIO_GENERATE_IMAGE_TOOL_NAME,
  STUDIO_GREP_FILES_TOOL_NAME,
  STUDIO_LIST_FILES_TOOL_NAME,
  STUDIO_MOVE_FILE_TOOL_NAME,
  STUDIO_READ_FILE_TOOL_NAME,
  STUDIO_TEST_MECHANIC_TOOL_NAME,
  STUDIO_TOOL_NAMES,
  STUDIO_VALIDATE_PROJECT_TOOL_NAME,
  STUDIO_WRITE_FILE_TOOL_NAME,
  type StudioBeforeWorkspaceMutationInput,
  type StudioFileDiffHunk,
  type StudioToolName,
  type StudioToolsBundle,
  type StudioToolsDeps,
  summarizeFoldedComposition,
} from './studio-agent/tools.ts';

const MAX_HYDRATED_FILE_CHARS = 32_768;
const MAX_WORKSPACE_FOCUS_FILES = 64;
const MAX_STUDIO_GIT_COMMIT_SUMMARY_CHARS = 72;
const STUDIO_GIT_FINALIZE_TIMEOUT_MS = 10_000;

interface StudioTurnTouchedUnit {
  readonly scope: WorkspaceScope;
  readonly ownerId: LayerId;
  readonly preTurnBaseSha: string | null;
}

interface StudioActiveTurnGitState {
  readonly turn: number;
  promptSummary?: string;
  readonly units: Map<string, StudioTurnTouchedUnit>;
  readonly pendingGuards: Map<string, Promise<void>>;
}

function summarizeUserPromptForCommit(textChunks: readonly string[]): string | undefined {
  const collapsed = textChunks.join(' ').replace(/\s+/g, ' ').trim();
  if (collapsed.length === 0) {
    return undefined;
  }
  if (collapsed.length <= MAX_STUDIO_GIT_COMMIT_SUMMARY_CHARS) {
    return collapsed;
  }
  return collapsed.slice(0, MAX_STUDIO_GIT_COMMIT_SUMMARY_CHARS).trimEnd();
}

function collectFlatFilePaths(nodes: readonly WorkspaceEntryNode[]): readonly string[] {
  const out: string[] = [];
  const visit = (entries: readonly WorkspaceEntryNode[]) => {
    for (const entry of entries) {
      if (entry.kind === 'file') {
        out.push(entry.relPath);
      } else {
        visit(entry.children);
      }
    }
  };
  visit(nodes);
  return out;
}

export const MAX_HYDRATED_LAYERS_PER_TURN = 8;
export const MAX_HYDRATED_ELEMENTS_PER_TURN = 16;
export const MAX_HYDRATED_CAS_ASSETS_PER_TURN = 6;
export const MAX_INLINE_SVG_BYTES = 8192;
export const MAX_HYDRATED_PROMPT_GUIDE_CHARS = 160_000 as const;

type StudioImageMediaType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';

export interface StudioAttachmentsFace {
  saveImages(
    inputs: readonly {
      readonly data: Uint8Array;
      readonly mediaType: StudioImageMediaType;
      readonly name?: string;
    }[],
  ): Promise<readonly ImageBlock['attachment'][]>;
}

interface SessionTitleFace {
  rename(session: Session, title: string): unknown;
}

export interface StudioAgentDeps {
  readonly assets: VirtualismAssetsServiceFace;
  readonly prompts: VirtualismPromptsService;
  readonly sessions: SessionStore;
  readonly agents: AgentRegistry;
  readonly sandboxRunner: SandboxScriptRunner;
  readonly imageGen?: VirtualismImageGenFace;
  readonly getImageGen?: () => VirtualismImageGenFace | undefined;
  readonly agentDefaultModel?: AgentDefaultModelConfig;
  readonly getAgentDefaultModel?: () => AgentDefaultModelConfig | undefined;
  readonly getAttachments?: () => unknown;
  readonly getSessionTitle?: () => unknown;
  readonly validateModelSelection?: (selection: {
    readonly provider: string;
    readonly model: string;
  }) => Promise<void>;
  readonly sessionCwd?: string;
}

function escapeXmlAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function escapeXmlText(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function isRasterImageMediaType(mimeType: string): mimeType is StudioImageMediaType {
  return (
    mimeType === 'image/png' ||
    mimeType === 'image/jpeg' ||
    mimeType === 'image/webp' ||
    mimeType === 'image/gif'
  );
}

function resolveAttachmentsFace(raw: unknown): StudioAttachmentsFace | undefined {
  if (typeof raw !== 'object' || raw === null) {
    return undefined;
  }
  const saveImagesFn: unknown = Reflect.get(raw, 'saveImages');
  if (typeof saveImagesFn !== 'function') {
    return undefined;
  }
  return {
    async saveImages(inputs) {
      const result: unknown = await Reflect.apply(saveImagesFn, raw, [inputs]);
      if (!Array.isArray(result)) {
        return [];
      }
      const refs: ImageBlock['attachment'][] = [];
      for (const item of result) {
        if (
          typeof item === 'object' &&
          item !== null &&
          typeof Reflect.get(item, 'attachmentId') === 'string' &&
          typeof Reflect.get(item, 'mediaType') === 'string'
        ) {
          refs.push(item as ImageBlock['attachment']);
        }
      }
      return refs;
    },
  };
}

function resolveSessionTitleFace(raw: unknown): SessionTitleFace | undefined {
  if (typeof raw !== 'object' || raw === null) {
    return undefined;
  }
  const renameFn: unknown = Reflect.get(raw, 'rename');
  if (typeof renameFn !== 'function') {
    return undefined;
  }
  return {
    rename(session, title) {
      return Reflect.apply(renameFn, raw, [session, title]);
    },
  };
}

function maybeInstallModelSelection(agentCtx: Context): void {
  if (
    typeof agentCtx === 'object' &&
    agentCtx !== null &&
    typeof Reflect.get(agentCtx, 'on') === 'function'
  ) {
    installModelSelection(agentCtx);
  }
}

function formatFocusedLayerSummaryXml(layer: Readonly<PromptLayerDef>): string {
  const inspection = inspectLayerPrimitives(layer);
  const kind = layer.kind ?? (isTopLevelProject(layer) ? 'vrecipe' : 'vlayer');
  const attrs = [
    `id="${escapeXmlAttr(layer.id)}"`,
    `title="${escapeXmlAttr(layer.title)}"`,
    `kind="${escapeXmlAttr(kind)}"`,
    ...(layer.ownerProjectId !== undefined
      ? [`ownerProjectId="${escapeXmlAttr(layer.ownerProjectId)}"`]
      : []),
  ];

  const detailObj = {
    version: layer.version,
    ...(layer.includes !== undefined && layer.includes.length > 0
      ? { includes: [...layer.includes] }
      : {}),
    sections: layer.sections !== undefined ? Object.keys(layer.sections) : [],
    triggers: layer.triggers !== undefined ? Object.keys(layer.triggers) : [],
    stateFields: layer.state?.fieldsPatch !== undefined ? Object.keys(layer.state.fieldsPatch) : [],
    capabilities: layer.capabilities !== undefined ? Object.keys(layer.capabilities) : [],
    tables: layer.tables !== undefined ? Object.keys(layer.tables) : [],
    scripts: layer.scripts !== undefined ? Object.keys(layer.scripts) : [],
    hasSandboxUi: inspection.hasSandboxUi,
  };

  return `  <focused_layer ${attrs.join(' ')}>${escapeXmlText(JSON.stringify(detailObj))}</focused_layer>`;
}

interface ElementHydrationScope {
  readonly assets: VirtualismAssetsServiceFace;
  readonly activeFolded?: FoldedLayerComposition;
  readonly focusedLayer?: PromptLayerDef;
  readonly focusedFolded?: FoldedLayerComposition;
  readonly resolveFoldedForLayer: (layerId: LayerId) => FoldedLayerComposition | undefined;
  readonly listAllLayers: () => readonly PromptLayerDef[];
}

function inferTriggerChannel(patch: Readonly<LayerTriggerPatch>): 'lore' | 'rule' {
  return (
    patch.channel ??
    ((patch.anchors?.length ?? 0) === 0 && patch.cue === undefined && patch.guard !== undefined
      ? 'rule'
      : 'lore')
  );
}

function resolveStateFieldSchemaAtPath(
  fields: Readonly<Record<string, StateFieldSchema>> | undefined,
  segments: readonly string[],
): StateFieldSchema | undefined {
  const first = segments[0];
  if (fields === undefined || first === undefined || !Object.hasOwn(fields, first)) {
    return undefined;
  }
  let current: StateFieldSchema | undefined = fields[first];
  for (let i = 1; i < segments.length; i += 1) {
    const seg = segments[i];
    if (current === undefined || seg === undefined) {
      return undefined;
    }
    if (current.kind === 'object') {
      current = Object.hasOwn(current.properties, seg) ? current.properties[seg] : undefined;
    } else if (current.kind === 'collection') {
      if (Object.hasOwn(current.itemFields, seg)) {
        current = current.itemFields[seg];
      } else {
        const nextSeg = segments[i + 1];
        if (nextSeg !== undefined && Object.hasOwn(current.itemFields, nextSeg)) {
          current = current.itemFields[nextSeg];
          i += 1;
        } else {
          return undefined;
        }
      }
    } else {
      return undefined;
    }
  }
  return current;
}

function isJsonObjectValue(value: JsonValue | undefined): value is Readonly<JsonObject> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function resolveInitialStateAtPath(
  root: Readonly<JsonObject>,
  segments: readonly string[],
): JsonValue | undefined {
  let current: JsonValue | undefined = root;
  for (const seg of segments) {
    if (!isJsonObjectValue(current) || !Object.hasOwn(current, seg)) {
      return undefined;
    }
    current = current[seg];
  }
  return current;
}

function findSectionInFolded(
  folded: Readonly<FoldedLayerComposition> | undefined,
  targetId: string,
): { readonly section: ResolvedLayerSection; readonly sourceLayerId?: LayerId } | undefined {
  if (folded === undefined) {
    return undefined;
  }
  const section = folded.sections.find((s) => s.id === targetId);
  if (section === undefined) {
    return undefined;
  }
  const sourceLayerId =
    folded.provenance.sections[section.id]?.winningLayerId ??
    folded.layerOrder[folded.layerOrder.length - 1];
  return {
    section,
    ...(sourceLayerId !== undefined ? { sourceLayerId } : {}),
  };
}

function formatReferencedSectionXml(
  section: Readonly<
    Pick<ResolvedLayerSection, 'id' | 'slot' | 'title' | 'before' | 'after' | 'actor' | 'content'>
  >,
  sourceLayerId?: LayerId,
): string {
  const attrs = [
    `id="${escapeXmlAttr(section.id)}"`,
    `slot="${escapeXmlAttr(section.slot)}"`,
    ...(sourceLayerId !== undefined ? [`sourceLayerId="${escapeXmlAttr(sourceLayerId)}"`] : []),
    ...(section.title !== undefined ? [`title="${escapeXmlAttr(section.title)}"`] : []),
  ];
  const payload = {
    slot: section.slot,
    ...(section.before !== undefined ? { before: section.before } : {}),
    ...(section.after !== undefined ? { after: section.after } : {}),
    ...(section.actor !== undefined ? { actor: section.actor } : {}),
    content: section.content,
  };
  return `  <referenced_section ${attrs.join(' ')}>${escapeXmlText(JSON.stringify(payload))}</referenced_section>`;
}

function hydrateSectionMention(
  scope: Readonly<ElementHydrationScope>,
  mention: Extract<ParsedStudioElementMention, { readonly kind: 'section' }>,
): string {
  if (mention.layerId !== undefined) {
    const explicitLayer = scope.assets.getLayer(mention.layerId);
    const hasOwnSection =
      explicitLayer?.sections !== undefined &&
      Object.hasOwn(explicitLayer.sections, mention.targetId);
    const explicitPatch = hasOwnSection ? explicitLayer.sections?.[mention.targetId] : undefined;
    if (explicitPatch === null) {
      return `  <missing_section id="${escapeXmlAttr(mention.targetId)}" layerId="${escapeXmlAttr(mention.layerId)}" />`;
    }
    const foldedHit = findSectionInFolded(
      scope.resolveFoldedForLayer(mention.layerId),
      mention.targetId,
    );
    if (foldedHit !== undefined) {
      return formatReferencedSectionXml(foldedHit.section, foldedHit.sourceLayerId);
    }
    if (explicitLayer !== undefined && explicitPatch !== undefined) {
      const slot = explicitPatch.slot ?? inferSectionSlotFromLegacyOrder(explicitPatch.order);
      return formatReferencedSectionXml(
        {
          id: mention.targetId,
          slot,
          ...(explicitPatch.title !== undefined ? { title: explicitPatch.title } : {}),
          ...(explicitPatch.before !== undefined && explicitPatch.before !== null
            ? { before: explicitPatch.before }
            : {}),
          ...(explicitPatch.after !== undefined && explicitPatch.after !== null
            ? { after: explicitPatch.after }
            : {}),
          ...(explicitPatch.actor !== undefined ? { actor: explicitPatch.actor } : {}),
          content: explicitPatch.content,
        },
        explicitLayer.id,
      );
    }
    return `  <missing_section id="${escapeXmlAttr(mention.targetId)}" layerId="${escapeXmlAttr(mention.layerId)}" />`;
  }

  const activeHit = findSectionInFolded(scope.activeFolded, mention.targetId);
  if (activeHit !== undefined) {
    return formatReferencedSectionXml(activeHit.section, activeHit.sourceLayerId);
  }
  const focusedHit = findSectionInFolded(scope.focusedFolded, mention.targetId);
  if (focusedHit !== undefined) {
    return formatReferencedSectionXml(focusedHit.section, focusedHit.sourceLayerId);
  }

  for (const layer of scope.listAllLayers()) {
    if (layer.sections === undefined || !Object.hasOwn(layer.sections, mention.targetId)) {
      continue;
    }
    const patch = layer.sections[mention.targetId];
    if (patch === undefined || patch === null) {
      continue;
    }
    const foldedHit = findSectionInFolded(scope.resolveFoldedForLayer(layer.id), mention.targetId);
    if (foldedHit !== undefined) {
      return formatReferencedSectionXml(foldedHit.section, foldedHit.sourceLayerId);
    }
    const slot = patch.slot ?? inferSectionSlotFromLegacyOrder(patch.order);
    return formatReferencedSectionXml(
      {
        id: mention.targetId,
        slot,
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.before !== undefined && patch.before !== null ? { before: patch.before } : {}),
        ...(patch.after !== undefined && patch.after !== null ? { after: patch.after } : {}),
        ...(patch.actor !== undefined ? { actor: patch.actor } : {}),
        content: patch.content,
      },
      layer.id,
    );
  }

  return `  <missing_section id="${escapeXmlAttr(mention.targetId)}" />`;
}

function formatReferencedTriggerXml(
  id: string,
  channel: 'lore' | 'rule',
  payload: unknown,
  sourceLayerId?: LayerId,
): string {
  const attrs = [
    `id="${escapeXmlAttr(id)}"`,
    `channel="${escapeXmlAttr(channel)}"`,
    ...(sourceLayerId !== undefined ? [`sourceLayerId="${escapeXmlAttr(sourceLayerId)}"`] : []),
  ];
  return `  <referenced_trigger ${attrs.join(' ')}>${escapeXmlText(JSON.stringify(payload))}</referenced_trigger>`;
}

function hydrateTriggerMention(
  scope: Readonly<ElementHydrationScope>,
  mention: Extract<ParsedStudioElementMention, { readonly kind: 'trigger' }>,
): string {
  if (mention.layerId !== undefined) {
    const explicitLayer = scope.assets.getLayer(mention.layerId);
    const hasOwnTrigger =
      explicitLayer?.triggers !== undefined &&
      Object.hasOwn(explicitLayer.triggers, mention.targetId);
    const explicitPatch = hasOwnTrigger ? explicitLayer.triggers?.[mention.targetId] : undefined;
    if (explicitPatch === null) {
      return `  <missing_trigger id="${escapeXmlAttr(mention.targetId)}" layerId="${escapeXmlAttr(mention.layerId)}" />`;
    }
    const folded = scope.resolveFoldedForLayer(mention.layerId);
    const resolved = folded?.triggers.find((t) => t.id === mention.targetId);
    if (resolved !== undefined) {
      const sourceLayerId =
        folded?.provenance.triggers[resolved.id]?.winningLayerId ?? mention.layerId;
      return formatReferencedTriggerXml(resolved.id, resolved.channel, resolved, sourceLayerId);
    }
    if (explicitLayer !== undefined && explicitPatch !== undefined) {
      return formatReferencedTriggerXml(
        mention.targetId,
        inferTriggerChannel(explicitPatch),
        explicitPatch,
        explicitLayer.id,
      );
    }
    return `  <missing_trigger id="${escapeXmlAttr(mention.targetId)}" layerId="${escapeXmlAttr(mention.layerId)}" />`;
  }

  for (const folded of [scope.activeFolded, scope.focusedFolded]) {
    if (folded === undefined) {
      continue;
    }
    const resolved = folded.triggers.find((t) => t.id === mention.targetId);
    if (resolved !== undefined) {
      const sourceLayerId =
        folded.provenance.triggers[resolved.id]?.winningLayerId ??
        folded.layerOrder[folded.layerOrder.length - 1];
      return formatReferencedTriggerXml(resolved.id, resolved.channel, resolved, sourceLayerId);
    }
  }

  if (
    scope.focusedLayer?.triggers !== undefined &&
    Object.hasOwn(scope.focusedLayer.triggers, mention.targetId)
  ) {
    const patch = scope.focusedLayer.triggers[mention.targetId];
    if (patch !== undefined && patch !== null) {
      return formatReferencedTriggerXml(
        mention.targetId,
        inferTriggerChannel(patch),
        patch,
        scope.focusedLayer.id,
      );
    }
  }

  for (const layer of scope.listAllLayers()) {
    if (layer.triggers === undefined || !Object.hasOwn(layer.triggers, mention.targetId)) {
      continue;
    }
    const patch = layer.triggers[mention.targetId];
    if (patch === undefined || patch === null) {
      continue;
    }
    const folded = scope.resolveFoldedForLayer(layer.id);
    const resolved = folded?.triggers.find((t) => t.id === mention.targetId);
    if (resolved !== undefined) {
      const sourceLayerId = folded?.provenance.triggers[resolved.id]?.winningLayerId ?? layer.id;
      return formatReferencedTriggerXml(resolved.id, resolved.channel, resolved, sourceLayerId);
    }
    return formatReferencedTriggerXml(
      mention.targetId,
      inferTriggerChannel(patch),
      patch,
      layer.id,
    );
  }

  return `  <missing_trigger id="${escapeXmlAttr(mention.targetId)}" />`;
}

function resolveStateFieldInFolded(
  folded: Readonly<FoldedLayerComposition> | undefined,
  segments: readonly string[],
):
  | {
      readonly schema?: StateFieldSchema;
      readonly initialValue?: JsonValue;
      readonly winningLayerId?: LayerId;
    }
  | undefined {
  if (folded === undefined) {
    return undefined;
  }
  const schema = resolveStateFieldSchemaAtPath(folded.stateContract?.fields, segments);
  const initialValue = resolveInitialStateAtPath(folded.initialWorldState, segments);
  if (schema === undefined && initialValue === undefined) {
    return undefined;
  }
  const topKey = segments[0];
  const winningLayerId =
    topKey !== undefined ? folded.provenance.stateFields[topKey]?.winningLayerId : undefined;
  return {
    ...(schema !== undefined ? { schema } : {}),
    ...(initialValue !== undefined ? { initialValue } : {}),
    ...(winningLayerId !== undefined ? { winningLayerId } : {}),
  };
}

function hydrateStateFieldMention(
  scope: Readonly<ElementHydrationScope>,
  mention: Extract<ParsedStudioElementMention, { readonly kind: 'state' }>,
): string {
  const segments = mention.fieldPath.split('.');
  const topKey = segments[0];

  if (mention.layerId !== undefined) {
    const hit = resolveStateFieldInFolded(scope.resolveFoldedForLayer(mention.layerId), segments);
    if (hit === undefined) {
      return `  <missing_state_field path="${escapeXmlAttr(mention.fieldPath)}" layerId="${escapeXmlAttr(mention.layerId)}" />`;
    }
    return `  <referenced_state_field path="${escapeXmlAttr(mention.fieldPath)}">${escapeXmlText(JSON.stringify(hit))}</referenced_state_field>`;
  }

  for (const folded of [scope.activeFolded, scope.focusedFolded]) {
    const hit = resolveStateFieldInFolded(folded, segments);
    if (hit !== undefined) {
      return `  <referenced_state_field path="${escapeXmlAttr(mention.fieldPath)}">${escapeXmlText(JSON.stringify(hit))}</referenced_state_field>`;
    }
  }

  if (topKey !== undefined) {
    for (const layer of scope.listAllLayers()) {
      const touchesField =
        (layer.state?.fieldsPatch !== undefined &&
          Object.hasOwn(layer.state.fieldsPatch, topKey) &&
          layer.state.fieldsPatch[topKey] !== null) ||
        (layer.state?.initialStateMerge !== undefined &&
          Object.hasOwn(layer.state.initialStateMerge, topKey) &&
          layer.state.initialStateMerge[topKey] !== null);
      if (!touchesField) {
        continue;
      }
      const hit = resolveStateFieldInFolded(scope.resolveFoldedForLayer(layer.id), segments);
      if (hit !== undefined) {
        return `  <referenced_state_field path="${escapeXmlAttr(mention.fieldPath)}">${escapeXmlText(JSON.stringify(hit))}</referenced_state_field>`;
      }
    }
  }

  return `  <missing_state_field path="${escapeXmlAttr(mention.fieldPath)}" />`;
}

function findTableInFolded(
  folded: Readonly<FoldedLayerComposition> | undefined,
  tableKey: string,
): { readonly table: JsonObject; readonly sourceLayerId?: LayerId } | undefined {
  if (folded === undefined || !Object.hasOwn(folded.tables, tableKey)) {
    return undefined;
  }
  const table = folded.tables[tableKey];
  if (table === undefined) {
    return undefined;
  }
  const sourceLayerId =
    folded.provenance.tables?.[tableKey]?.winningLayerId ??
    folded.layerOrder[folded.layerOrder.length - 1];
  return {
    table,
    ...(sourceLayerId !== undefined ? { sourceLayerId } : {}),
  };
}

function formatReferencedTableXml(
  tableKey: string,
  table: Readonly<JsonObject>,
  sourceLayerId?: LayerId,
): string {
  const attrs = [
    `key="${escapeXmlAttr(tableKey)}"`,
    ...(sourceLayerId !== undefined ? [`sourceLayerId="${escapeXmlAttr(sourceLayerId)}"`] : []),
  ];
  return `  <referenced_table ${attrs.join(' ')}>${escapeXmlText(JSON.stringify(table))}</referenced_table>`;
}

function hydrateTableMention(
  scope: Readonly<ElementHydrationScope>,
  mention: Extract<ParsedStudioElementMention, { readonly kind: 'table' }>,
): string {
  if (mention.layerId !== undefined) {
    const hit = findTableInFolded(scope.resolveFoldedForLayer(mention.layerId), mention.tableKey);
    if (hit === undefined) {
      return `  <missing_table key="${escapeXmlAttr(mention.tableKey)}" layerId="${escapeXmlAttr(mention.layerId)}" />`;
    }
    return formatReferencedTableXml(mention.tableKey, hit.table, hit.sourceLayerId);
  }

  for (const folded of [scope.activeFolded, scope.focusedFolded]) {
    const hit = findTableInFolded(folded, mention.tableKey);
    if (hit !== undefined) {
      return formatReferencedTableXml(mention.tableKey, hit.table, hit.sourceLayerId);
    }
  }

  for (const layer of scope.listAllLayers()) {
    if (
      layer.tables === undefined ||
      !Object.hasOwn(layer.tables, mention.tableKey) ||
      layer.tables[mention.tableKey] === null
    ) {
      continue;
    }
    const hit = findTableInFolded(scope.resolveFoldedForLayer(layer.id), mention.tableKey);
    if (hit !== undefined) {
      return formatReferencedTableXml(mention.tableKey, hit.table, hit.sourceLayerId);
    }
  }

  return `  <missing_table key="${escapeXmlAttr(mention.tableKey)}" />`;
}

function findScriptInFolded(
  folded: Readonly<FoldedLayerComposition> | undefined,
  scriptId: string,
): { readonly script: SandboxMechanicScriptDef; readonly sourceLayerId?: LayerId } | undefined {
  if (folded === undefined) {
    return undefined;
  }
  if (Object.hasOwn(folded.scripts, scriptId)) {
    const direct = folded.scripts[scriptId];
    if (direct !== undefined) {
      const sourceLayerId =
        folded.provenance.scripts?.[scriptId]?.winningLayerId ??
        folded.layerOrder[folded.layerOrder.length - 1];
      return {
        script: direct,
        ...(sourceLayerId !== undefined ? { sourceLayerId } : {}),
      };
    }
  }
  for (const [key, script] of Object.entries(folded.scripts)) {
    if (script.id === scriptId) {
      const sourceLayerId =
        folded.provenance.scripts?.[key]?.winningLayerId ??
        folded.layerOrder[folded.layerOrder.length - 1];
      return {
        script,
        ...(sourceLayerId !== undefined ? { sourceLayerId } : {}),
      };
    }
  }
  return undefined;
}

function formatReferencedScriptXml(
  script: Readonly<SandboxMechanicScriptDef>,
  sourceLayerId?: LayerId,
): string {
  const attrs = [
    `id="${escapeXmlAttr(script.id)}"`,
    ...(script.description !== undefined && script.description.length > 0
      ? [`description="${escapeXmlAttr(script.description)}"`]
      : []),
    ...(sourceLayerId !== undefined ? [`sourceLayerId="${escapeXmlAttr(sourceLayerId)}"`] : []),
  ];
  return `  <referenced_script ${attrs.join(' ')}>${escapeXmlText(script.code)}</referenced_script>`;
}

function hydrateScriptMention(
  scope: Readonly<ElementHydrationScope>,
  mention: Extract<ParsedStudioElementMention, { readonly kind: 'script' }>,
): string {
  if (mention.layerId !== undefined) {
    const hit = findScriptInFolded(scope.resolveFoldedForLayer(mention.layerId), mention.scriptId);
    if (hit === undefined) {
      return `  <missing_script id="${escapeXmlAttr(mention.scriptId)}" layerId="${escapeXmlAttr(mention.layerId)}" />`;
    }
    return formatReferencedScriptXml(hit.script, hit.sourceLayerId);
  }

  for (const folded of [scope.activeFolded, scope.focusedFolded]) {
    const hit = findScriptInFolded(folded, mention.scriptId);
    if (hit !== undefined) {
      return formatReferencedScriptXml(hit.script, hit.sourceLayerId);
    }
  }

  for (const layer of scope.listAllLayers()) {
    if (layer.scripts === undefined) {
      continue;
    }
    let hasCandidate = false;
    for (const [key, def] of Object.entries(layer.scripts)) {
      if (def !== null && (key === mention.scriptId || def.id === mention.scriptId)) {
        hasCandidate = true;
        break;
      }
    }
    if (!hasCandidate) {
      continue;
    }
    const hit = findScriptInFolded(scope.resolveFoldedForLayer(layer.id), mention.scriptId);
    if (hit !== undefined) {
      return formatReferencedScriptXml(hit.script, hit.sourceLayerId);
    }
  }

  return `  <missing_script id="${escapeXmlAttr(mention.scriptId)}" />`;
}

function hydrateFrontendUiMention(
  scope: Readonly<ElementHydrationScope>,
  mention: Extract<ParsedStudioElementMention, { readonly kind: 'ui' }>,
): string {
  const layer = scope.assets.getLayer(mention.layerId);
  const foldedForUi = scope.resolveFoldedForLayer(mention.layerId);
  const surface =
    layer?.sandboxUi !== undefined && layer.sandboxUi !== null
      ? layer.sandboxUi
      : foldedForUi?.sandboxUi;
  if (surface === undefined) {
    return `  <missing_frontend layerId="${escapeXmlAttr(mention.layerId)}" />`;
  }
  const attrs = [
    `layerId="${escapeXmlAttr(mention.layerId)}"`,
    `mode="${escapeXmlAttr(surface.mode ?? 'hud')}"`,
    ...(surface.title !== undefined ? [`title="${escapeXmlAttr(surface.title)}"`] : []),
    ...(surface.heightPx !== undefined ? [`heightPx="${surface.heightPx}"`] : []),
  ];
  return `  <referenced_frontend ${attrs.join(' ')}>${escapeXmlText(surface.html)}</referenced_frontend>`;
}

function findActorInCapabilities(
  capabilities: Readonly<Record<string, CapabilityConfigValue | null>> | undefined,
  characterId: string,
): CastActorProfile | undefined {
  const cast = readCastCapability(capabilities);
  for (const [id, profile] of Object.entries(cast.actors)) {
    if (id === characterId) {
      return profile;
    }
  }
  return undefined;
}

function findActorSourceLayer(
  scope: Readonly<ElementHydrationScope>,
  folded: Readonly<FoldedLayerComposition>,
  characterId: string,
): LayerId | undefined {
  for (let i = folded.layerOrder.length - 1; i >= 0; i -= 1) {
    const lid = folded.layerOrder[i];
    if (lid === undefined) {
      continue;
    }
    const layer = scope.assets.getLayer(lid);
    if (findActorInCapabilities(layer?.capabilities, characterId) !== undefined) {
      return lid;
    }
  }
  return folded.provenance.capabilities['cast']?.winningLayerId;
}

function formatReferencedActorXml(
  actor: Readonly<CastActorProfile>,
  sourceLayerId?: LayerId,
): string {
  const attrs = [
    `id="${escapeXmlAttr(actor.id)}"`,
    ...(sourceLayerId !== undefined ? [`sourceLayerId="${escapeXmlAttr(sourceLayerId)}"`] : []),
  ];
  return `  <referenced_actor ${attrs.join(' ')}>${escapeXmlText(JSON.stringify(actor))}</referenced_actor>`;
}

function hydrateActorMention(
  scope: Readonly<ElementHydrationScope>,
  mention: Extract<ParsedStudioElementMention, { readonly kind: 'actor' }>,
): string {
  if (mention.layerId !== undefined) {
    const folded = scope.resolveFoldedForLayer(mention.layerId);
    const actor = findActorInCapabilities(folded?.capabilities, mention.characterId);
    if (actor === undefined) {
      return `  <missing_actor id="${escapeXmlAttr(mention.characterId)}" layerId="${escapeXmlAttr(mention.layerId)}" />`;
    }
    const sourceLayerId =
      folded !== undefined
        ? (findActorSourceLayer(scope, folded, mention.characterId) ?? mention.layerId)
        : mention.layerId;
    return formatReferencedActorXml(actor, sourceLayerId);
  }

  for (const folded of [scope.activeFolded, scope.focusedFolded]) {
    if (folded === undefined) {
      continue;
    }
    const actor = findActorInCapabilities(folded.capabilities, mention.characterId);
    if (actor !== undefined) {
      return formatReferencedActorXml(
        actor,
        findActorSourceLayer(scope, folded, mention.characterId),
      );
    }
  }

  for (const layer of scope.listAllLayers()) {
    const actor = findActorInCapabilities(layer.capabilities, mention.characterId);
    if (actor !== undefined) {
      return formatReferencedActorXml(actor, layer.id);
    }
  }

  return `  <missing_actor id="${escapeXmlAttr(mention.characterId)}" />`;
}

function findOpeningInCapabilities(
  capabilities: Readonly<Record<string, CapabilityConfigValue | null>> | undefined,
  openingId: string,
): LayerOpeningDef | undefined {
  return readOpeningsCapability(capabilities).find((item) => item.id === openingId);
}

function findOpeningSourceLayer(
  scope: Readonly<ElementHydrationScope>,
  folded: Readonly<FoldedLayerComposition>,
  openingId: string,
): LayerId | undefined {
  for (let i = folded.layerOrder.length - 1; i >= 0; i -= 1) {
    const lid = folded.layerOrder[i];
    if (lid === undefined) {
      continue;
    }
    const layer = scope.assets.getLayer(lid);
    if (findOpeningInCapabilities(layer?.capabilities, openingId) !== undefined) {
      return lid;
    }
  }
  return folded.provenance.capabilities['openings']?.winningLayerId;
}

function formatReferencedOpeningXml(
  opening: Readonly<LayerOpeningDef>,
  sourceLayerId?: LayerId,
): string {
  const attrs = [
    `id="${escapeXmlAttr(opening.id)}"`,
    `title="${escapeXmlAttr(opening.title)}"`,
    ...(sourceLayerId !== undefined ? [`sourceLayerId="${escapeXmlAttr(sourceLayerId)}"`] : []),
  ];
  return `  <referenced_opening ${attrs.join(' ')}>${escapeXmlText(JSON.stringify(opening))}</referenced_opening>`;
}

function hydrateOpeningMention(
  scope: Readonly<ElementHydrationScope>,
  mention: Extract<ParsedStudioElementMention, { readonly kind: 'opening' }>,
): string {
  if (mention.layerId !== undefined) {
    const folded = scope.resolveFoldedForLayer(mention.layerId);
    const opening = findOpeningInCapabilities(folded?.capabilities, mention.openingId);
    if (opening === undefined) {
      return `  <missing_opening id="${escapeXmlAttr(mention.openingId)}" layerId="${escapeXmlAttr(mention.layerId)}" />`;
    }
    const sourceLayerId =
      folded !== undefined
        ? (findOpeningSourceLayer(scope, folded, mention.openingId) ?? mention.layerId)
        : mention.layerId;
    return formatReferencedOpeningXml(opening, sourceLayerId);
  }

  for (const folded of [scope.activeFolded, scope.focusedFolded]) {
    if (folded === undefined) {
      continue;
    }
    const opening = findOpeningInCapabilities(folded.capabilities, mention.openingId);
    if (opening !== undefined) {
      return formatReferencedOpeningXml(
        opening,
        findOpeningSourceLayer(scope, folded, mention.openingId),
      );
    }
  }

  for (const layer of scope.listAllLayers()) {
    const opening = findOpeningInCapabilities(layer.capabilities, mention.openingId);
    if (opening !== undefined) {
      return formatReferencedOpeningXml(opening, layer.id);
    }
  }

  return `  <missing_opening id="${escapeXmlAttr(mention.openingId)}" />`;
}

function hydrateLayerOrProjectMention(
  scope: Readonly<ElementHydrationScope>,
  layerId: LayerId,
): string {
  const layer = scope.assets.getLayer(layerId);
  if (layer === undefined) {
    return `  <missing_layer id="${escapeXmlAttr(layerId)}" />`;
  }
  const kind = layer.kind ?? (isTopLevelProject(layer) ? 'vrecipe' : 'vlayer');
  return `  <referenced_layer id="${escapeXmlAttr(layer.id)}" kind="${escapeXmlAttr(kind)}">${escapeXmlText(JSON.stringify(layer))}</referenced_layer>`;
}

function formatReferencedImageModelXml(
  attrs: readonly string[],
  promptGuide: string | undefined,
): string {
  const guide = promptGuide?.trim();
  if (guide === undefined || guide.length === 0) {
    return `  <referenced_image_model ${attrs.join(' ')} />`;
  }
  const truncated = guide.length > MAX_HYDRATED_PROMPT_GUIDE_CHARS;
  const slice = truncated ? guide.slice(0, MAX_HYDRATED_PROMPT_GUIDE_CHARS) : guide;
  return [
    `  <referenced_image_model ${attrs.join(' ')}>`,
    `    <prompt_guide charCount="${guide.length}" truncated="${String(truncated)}">${escapeXmlText(slice)}</prompt_guide>`,
    '  </referenced_image_model>',
  ].join('\n');
}

function hydrateImageModelMention(
  imageGenConfig: Readonly<ImageGenConfigSnapshot> | undefined,
  mention: Extract<ParsedStudioElementMention, { readonly kind: 'image-model' }>,
): string {
  if (mention.routeId === AUTO_IMAGE_ROUTE_ID) {
    if (imageGenConfig === undefined) {
      return `  <missing_image_model id="${AUTO_IMAGE_ROUTE_ID}" reason="service_unavailable" />`;
    }
    const effectiveRoute =
      imageGenConfig.effectiveRouteId !== undefined
        ? imageGenConfig.routes.find((r) => r.route.id === imageGenConfig.effectiveRouteId)
        : undefined;
    const attrs = [
      `id="${AUTO_IMAGE_ROUTE_ID}"`,
      `defaultRouteId="${escapeXmlAttr(imageGenConfig.defaultRouteId)}"`,
      ...(imageGenConfig.effectiveRouteId !== undefined
        ? [`effectiveRouteId="${escapeXmlAttr(imageGenConfig.effectiveRouteId)}"`]
        : []),
      `ready="${String(imageGenConfig.effectiveRouteId !== undefined)}"`,
    ];
    return formatReferencedImageModelXml(attrs, effectiveRoute?.route.promptGuide);
  }

  const status = imageGenConfig?.routes.find((r) => r.route.id === mention.routeId);
  if (status === undefined) {
    return `  <missing_image_model id="${escapeXmlAttr(mention.routeId)}" />`;
  }

  const attrs = [
    `id="${escapeXmlAttr(status.route.id)}"`,
    `label="${escapeXmlAttr(status.route.label)}"`,
    `protocol="${escapeXmlAttr(status.route.protocol)}"`,
    `model="${escapeXmlAttr(status.route.model)}"`,
    `enabled="${String(status.route.enabled)}"`,
    `credentialConfigured="${String(status.credentialConfigured)}"`,
    `ready="${String(status.ready)}"`,
    `isDefault="${String(imageGenConfig?.defaultRouteId === status.route.id)}"`,
  ];
  return formatReferencedImageModelXml(attrs, status.route.promptGuide);
}

/**
 * Orchestrates Virtualism Studio Agent sessions (`studio/createSession`,
 * `studio/setWorkspaceContext`), scoped Studio tools, and multimodal `@layer` / `@cas`
 * pre-step hydration for DSH agents.
 */
export class VirtualismStudioAgent {
  private readonly deps: Readonly<StudioAgentDeps>;
  private readonly activeTurnGitBySession = new Map<SessionId, StudioActiveTurnGitState>();
  readonly tools: StudioToolsBundle;
  readonly toolRegistry: Pick<ToolRegistry, 'get' | 'getAll'>;
  readonly lifecycleHooks: StudioAgentLifecycleHooks;

  constructor(deps: Readonly<StudioAgentDeps>) {
    this.deps = deps;
    this.tools = createStudioTools({
      assets: deps.assets,
      prompts: deps.prompts,
      sandboxRunner: deps.sandboxRunner,
      ...(deps.imageGen !== undefined ? { imageGen: deps.imageGen } : {}),
      ...(deps.getImageGen !== undefined ? { getImageGen: deps.getImageGen } : {}),
      ...(deps.getAttachments !== undefined ? { getAttachments: deps.getAttachments } : {}),
      onBeforeWorkspaceMutation: (input) => this.handleBeforeWorkspaceMutation(input),
    });
    this.toolRegistry = this.tools.toolRegistry;
    this.lifecycleHooks = {
      buildSystemPrompt: () => buildStudioArchitectSystemPrompt(),
      augmentPreStepMessages: (input) => this.augmentPreStepMessages(input),
      onTurnFinished: (input) => this.onTurnFinished(input),
    };
  }

  private recordActiveTurnStart(
    sessionId: SessionId,
    turn: number,
    promptSummary: string | undefined,
  ): void {
    const existing = this.activeTurnGitBySession.get(sessionId);
    if (existing !== undefined && existing.turn === turn) {
      if (promptSummary !== undefined) {
        existing.promptSummary = promptSummary;
      }
      return;
    }
    this.activeTurnGitBySession.set(sessionId, {
      turn,
      ...(promptSummary !== undefined ? { promptSummary } : {}),
      units: new Map(),
      pendingGuards: new Map(),
    });
  }

  private async handleBeforeWorkspaceMutation(
    input: Readonly<StudioBeforeWorkspaceMutationInput>,
  ): Promise<void> {
    if (input.agent === undefined || this.deps.assets.prepareStudioTurnGitGuard === undefined) {
      return;
    }

    const sessionId = input.agent.session.id;
    let turnState = this.activeTurnGitBySession.get(sessionId);
    if (turnState === undefined) {
      turnState = {
        turn: 1,
        units: new Map(),
        pendingGuards: new Map(),
      };
      this.activeTurnGitBySession.set(sessionId, turnState);
    }

    const key = `${input.scope}:${input.ownerId}`;
    if (turnState.units.has(key)) {
      return;
    }

    const inFlight = turnState.pendingGuards.get(key);
    if (inFlight !== undefined) {
      await inFlight;
      return;
    }

    const prepareGuard = this.deps.assets.prepareStudioTurnGitGuard.bind(this.deps.assets);
    const activeTurnState = turnState;
    const guardPromise = (async () => {
      try {
        const res = await prepareGuard(
          {
            scope: input.scope,
            ownerId: input.ownerId,
            sessionId,
            turn: activeTurnState.turn,
          },
          input.signal,
        );
        if (res.tracked) {
          activeTurnState.units.set(key, {
            scope: input.scope,
            ownerId: input.ownerId,
            preTurnBaseSha: res.preTurnBaseSha,
          });
        }
      } catch (err: unknown) {
        if (input.signal.aborted) {
          throw err;
        }
        // Git unavailability or transient guard errors must never block Studio authoring tools.
      } finally {
        activeTurnState.pendingGuards.delete(key);
      }
    })();

    activeTurnState.pendingGuards.set(key, guardPromise);
    await guardPromise;
  }

  /**
   * Post-turn snapshot sealer invoked idempotently on `agent/turn-stopping`, `agent/status: idle`,
   * or `agent/disposed`. Seals all workspace units touched during the turn with an independent
   * timeout signal so LLM cancellation never aborts committing partial disk mutations.
   */
  async onTurnFinished(input: Readonly<StudioAgentTurnFinishedInput>): Promise<void> {
    const turnState = this.activeTurnGitBySession.get(input.session.id);
    if (turnState === undefined) {
      return;
    }
    // Atomically pop before awaiting so duplicate lifecycle callbacks are strict no-ops.
    this.activeTurnGitBySession.delete(input.session.id);

    if (turnState.pendingGuards.size > 0) {
      await Promise.allSettled([...turnState.pendingGuards.values()]);
    }

    const finalizeSnapshot = this.deps.assets.finalizeStudioTurnGitSnapshot;
    if (finalizeSnapshot === undefined || turnState.units.size === 0) {
      return;
    }

    const cleanupSignal = AbortSignal.timeout(STUDIO_GIT_FINALIZE_TIMEOUT_MS);
    const effectiveTurn = turnState.turn;

    for (const unit of turnState.units.values()) {
      try {
        await finalizeSnapshot.call(
          this.deps.assets,
          {
            scope: unit.scope,
            ownerId: unit.ownerId,
            sessionId: input.session.id,
            turn: effectiveTurn,
            ...(turnState.promptSummary !== undefined
              ? { promptSummary: turnState.promptSummary }
              : {}),
            preTurnBaseSha: unit.preTurnBaseSha,
          },
          cleanupSignal,
        );
      } catch {
        // Post-turn Git snapshot failures must never abort turn settlement.
      }
    }
  }

  private currentModelSelection():
    | ReturnType<AgentDefaultModelConfig['currentSelection']>
    | undefined {
    const modelConfig = this.deps.getAgentDefaultModel?.() ?? this.deps.agentDefaultModel;
    return modelConfig?.currentSelection();
  }

  private buildLiveAgentOptions(): AgentOptions | undefined {
    const fallback = this.currentModelSelection();
    if (fallback === undefined) {
      return undefined;
    }
    const readCurrent = () => this.currentModelSelection() ?? fallback;
    return {
      get provider() {
        return readCurrent().provider;
      },
      get model() {
        return readCurrent().model;
      },
      get reasoningEffort() {
        return readCurrent().reasoningEffort;
      },
    };
  }

  private resolveDefaultSessionCwd(): string {
    return this.deps.sessionCwd ?? dshHomePath('virtualism', 'studio');
  }

  private resolveInitialSessionTitle(
    request: VirtualismRpcRequest<'studio/createSession'>,
  ): string {
    if (request.title !== undefined && request.title.trim().length > 0) {
      return request.title.trim();
    }
    if (request.activeProjectId !== undefined) {
      const project = this.deps.assets.getLayer(request.activeProjectId);
      return project !== undefined
        ? `Studio: ${project.title}`
        : `Studio: ${request.activeProjectId}`;
    }
    if (request.focusedLayerId !== undefined) {
      const focused = this.deps.assets.getLayer(request.focusedLayerId);
      return focused !== undefined
        ? `Studio: ${focused.title}`
        : `Studio: ${request.focusedLayerId}`;
    }
    return 'Studio Workspace';
  }

  /**
   * Creates a dedicated Studio Agent session tagged with `plugin:virtualism/studio-session-lock`
   * so the host mounts `virtualism:studio-architect`, isolates story tools, and partitions
   * Studio sessions cleanly from Story Play sessions in `remote.session.list()`.
   *
   * @throws {DomainError} `INVALID_MODEL_SELECTION`
   */
  async createSession(
    request: VirtualismRpcRequest<'studio/createSession'>,
    signal: AbortSignal,
  ): Promise<VirtualismRpcResponse<'studio/createSession'>> {
    signal.throwIfAborted();

    const hasProvider = request.provider !== undefined;
    const hasModel = request.model !== undefined;
    if (hasProvider !== hasModel) {
      throw new DomainError(
        'INVALID_MODEL_SELECTION',
        'Both provider and model must be specified together when overriding the Studio model',
      );
    }
    if (
      request.provider !== undefined &&
      request.model !== undefined &&
      this.deps.validateModelSelection !== undefined
    ) {
      await this.deps.validateModelSelection({
        provider: request.provider,
        model: request.model,
      });
      signal.throwIfAborted();
    }

    const sessionId = SessionId(`vt-studio-${randomUUID()}`);
    const explicitTitle =
      request.title !== undefined && request.title.trim().length > 0
        ? request.title.trim()
        : undefined;
    const title = explicitTitle ?? this.resolveInitialSessionTitle(request);
    const sessionCwd = this.resolveDefaultSessionCwd();
    await mkdir(sessionCwd, { recursive: true });
    signal.throwIfAborted();

    const lockPayload: StudioSessionLockPayload = {
      schemaVersion: 1,
      ...(request.activeProjectId !== undefined
        ? { activeProjectId: request.activeProjectId }
        : {}),
      ...(request.focusedLayerId !== undefined ? { focusedLayerId: request.focusedLayerId } : {}),
      createdAtMs: Date.now(),
    };

    const agentOptions = this.buildLiveAgentOptions();
    const handle = await this.deps.agents.create({
      sessionId,
      ...(agentOptions !== undefined ? { agentOptions } : {}),
      meta: { cwd: sessionCwd },
      signal,
      setup: (agentCtx, agent) => {
        maybeInstallModelSelection(agentCtx);
        appendPluginRecord(agent.session, PLUGIN_RECORD_TYPES.studioSessionLock, lockPayload);
        if (request.provider !== undefined && request.model !== undefined) {
          agent.model.select({
            provider: request.provider,
            model: request.model,
          });
        }
      },
    });

    // Only pin the title via rename() when the caller explicitly requested a custom title;
    // leaving new sessions untitled lets @deepseek-ai/dsh-session-title derive a distinct
    // title automatically from the user's first prompt instead of pinning every session
    // on the same project to an identical "Studio: <project>" label.
    if (explicitTitle !== undefined) {
      const sessionTitleService = resolveSessionTitleFace(this.deps.getSessionTitle?.());
      if (sessionTitleService !== undefined) {
        try {
          sessionTitleService.rename(handle.agent.session, explicitTitle);
        } catch {
          // Optional title persistence must never break Studio session creation.
        }
      }
    }

    return {
      sessionId,
      title,
    };
  }

  /**
   * Updates the active project and/or focused layer recorded on an existing Studio session.
   *
   * @throws {DomainError} `SESSION_NOT_FOUND` | `NOT_STUDIO_SESSION`
   */
  async setWorkspaceContext(
    request: VirtualismRpcRequest<'studio/setWorkspaceContext'>,
    signal: AbortSignal,
  ): Promise<VirtualismRpcResponse<'studio/setWorkspaceContext'>> {
    signal.throwIfAborted();

    let session = this.deps.sessions.get(request.sessionId);
    if (session === undefined) {
      const agentOptions = this.buildLiveAgentOptions();
      try {
        const resumed = await this.deps.agents.resume({
          resumeSessionId: request.sessionId,
          ...(agentOptions !== undefined ? { agentOptions } : {}),
          setup: (agentCtx) => {
            maybeInstallModelSelection(agentCtx);
          },
          signal,
        });
        session = resumed.agent.session;
      } catch (err: unknown) {
        if (signal.aborted) {
          throw err;
        }
        throw new DomainError(
          'SESSION_NOT_FOUND',
          `Studio session "${request.sessionId}" was not found`,
          { cause: err },
        );
      }
    }

    if (!this.deps.prompts.isStudioSession(session)) {
      throw new DomainError(
        'NOT_STUDIO_SESSION',
        `Session "${request.sessionId}" is not a Studio Agent session`,
      );
    }

    const prev = this.deps.prompts.studioSessionStateOf(session);
    const nextPayload: StudioSessionLockPayload = {
      schemaVersion: 1,
      ...(request.activeProjectId !== undefined
        ? { activeProjectId: request.activeProjectId }
        : {}),
      ...(request.focusedLayerId !== undefined ? { focusedLayerId: request.focusedLayerId } : {}),
      createdAtMs: prev?.createdAtMs ?? Date.now(),
    };

    appendPluginRecord(session, PLUGIN_RECORD_TYPES.studioSessionLock, nextPayload);

    return { updated: true };
  }

  /**
   * Pre-step hydration hook appending `<studio_workspace_focus>` plus fine-grained hydrated
   * editable-element references (`@project`, `@layer`, `@section`, `@trigger`, `@state`, `@table`,
   * `@script`, `@ui`, `@actor`, `@opening`, `@image-model`) and `@cas:<sha256>` / `cas://sha256/<sha256>`
   * media metadata + raster `ImageBlock`s.
   */
  async augmentPreStepMessages(
    input: Readonly<StudioAgentPreStepInput>,
  ): Promise<readonly UserMessage[]> {
    input.signal.throwIfAborted();

    const studioLock = this.deps.prompts.studioSessionStateOf(input.session);
    const focusLines: string[] = [];
    const foldedCache = new Map<LayerId, FoldedLayerComposition | null>();

    const resolveFoldedForLayer = (layerId: LayerId): FoldedLayerComposition | undefined => {
      const cached = foldedCache.get(layerId);
      if (cached !== undefined) {
        return cached ?? undefined;
      }
      const target = this.deps.assets.getLayer(layerId);
      if (target === undefined) {
        foldedCache.set(layerId, null);
        return undefined;
      }
      try {
        const linearized = linearizeLayerIncludes([target.id], (id) =>
          this.deps.assets.getLayer(id),
        );
        const folded = foldLayerStack(linearized);
        foldedCache.set(layerId, folded);
        return folded;
      } catch {
        const singleFolded = foldLayerStack([target]);
        foldedCache.set(layerId, singleFolded);
        return singleFolded;
      }
    };

    if (studioLock?.activeProjectId !== undefined) {
      const project = this.deps.assets.getLayer(studioLock.activeProjectId);
      if (project !== undefined) {
        try {
          const linearized = linearizeLayerIncludes([project.id], (id) =>
            this.deps.assets.getLayer(id),
          );
          const foldedProject = foldLayerStack(linearized);
          foldedCache.set(project.id, foldedProject);
          const foldedSummary = summarizeFoldedComposition(foldedProject);
          const projectSnap = this.deps.assets.getWorkspaceSnapshot?.('project', project.id);
          const allProjectFiles =
            projectSnap !== undefined ? collectFlatFilePaths(projectSnap.tree) : undefined;
          focusLines.push(
            `  <active_project id="${escapeXmlAttr(project.id)}" title="${escapeXmlAttr(project.title)}">${escapeXmlText(
              JSON.stringify({
                version: project.version,
                includes: [...(project.includes ?? [])],
                ...(allProjectFiles !== undefined
                  ? {
                      files: allProjectFiles.slice(0, MAX_WORKSPACE_FOCUS_FILES),
                      totalFileCount: allProjectFiles.length,
                      diagnosticsCount: projectSnap?.diagnostics.length ?? 0,
                    }
                  : {}),
                ...foldedSummary,
              }),
            )}</active_project>`,
          );
        } catch (err: unknown) {
          const errMessage = err instanceof Error ? err.message : String(err);
          focusLines.push(
            `  <active_project id="${escapeXmlAttr(project.id)}" title="${escapeXmlAttr(project.title)}" foldError="${escapeXmlAttr(errMessage)}" />`,
          );
        }
      } else {
        focusLines.push(
          `  <missing_active_project id="${escapeXmlAttr(studioLock.activeProjectId)}" />`,
        );
      }
    }

    const focusedLayer =
      studioLock?.focusedLayerId !== undefined
        ? this.deps.assets.getLayer(studioLock.focusedLayerId)
        : undefined;

    if (
      studioLock?.focusedLayerId !== undefined &&
      studioLock.focusedLayerId !== studioLock.activeProjectId
    ) {
      if (focusedLayer !== undefined) {
        focusLines.push(formatFocusedLayerSummaryXml(focusedLayer));
      } else {
        focusLines.push(
          `  <missing_focused_layer id="${escapeXmlAttr(studioLock.focusedLayerId)}" />`,
        );
      }
    }

    const focusXml =
      focusLines.length > 0
        ? `<studio_workspace_focus>\n${focusLines.join('\n')}\n</studio_workspace_focus>`
        : '<studio_workspace_focus empty="true" />';

    // Collect user prompt text from current turn messages to hydrate all @-element & @cas mentions
    const textChunks: string[] = [];
    for (const msg of input.messages) {
      if (msg.source.kind === 'virtualism:studio-context') {
        continue;
      }
      const chunk = extractTextContent(msg.content, { separator: '\n' }).trim();
      if (chunk.length > 0) {
        textChunks.push(chunk);
      }
    }

    this.recordActiveTurnStart(
      input.session.id,
      input.turn,
      summarizeUserPromptForCommit(textChunks),
    );

    const mentions = extractStudioAssetMentions(textChunks.join('\n'));
    const assetLines: string[] = [];
    const imageBlocks: ImageBlock[] = [];

    const hasNonCasMentions = mentions.elements.some((m) => m.kind !== 'cas');
    if (hasNonCasMentions) {
      let imageGenConfig: ImageGenConfigSnapshot | undefined;
      if (mentions.elements.some((m) => m.kind === 'image-model')) {
        const imageGen = this.deps.getImageGen?.() ?? this.deps.imageGen;
        if (imageGen !== undefined) {
          try {
            imageGenConfig = await imageGen.getConfig(input.signal);
          } catch (err: unknown) {
            if (input.signal.aborted) {
              throw err;
            }
            // Fall back to missing_image_model tags when image-gen config lookup fails.
          }
          input.signal.throwIfAborted();
        }
      }

      const activeFolded =
        studioLock?.activeProjectId !== undefined
          ? resolveFoldedForLayer(studioLock.activeProjectId)
          : studioLock?.focusedLayerId !== undefined
            ? resolveFoldedForLayer(studioLock.focusedLayerId)
            : undefined;
      const focusedFolded =
        studioLock?.focusedLayerId !== undefined &&
        studioLock.focusedLayerId !== studioLock.activeProjectId
          ? resolveFoldedForLayer(studioLock.focusedLayerId)
          : undefined;
      let cachedCatalog: readonly PromptLayerDef[] | undefined;
      const scope: ElementHydrationScope = {
        assets: this.deps.assets,
        ...(activeFolded !== undefined ? { activeFolded } : {}),
        ...(focusedLayer !== undefined ? { focusedLayer } : {}),
        ...(focusedFolded !== undefined ? { focusedFolded } : {}),
        resolveFoldedForLayer,
        listAllLayers: () => {
          cachedCatalog ??= this.deps.assets.listLayers();
          return cachedCatalog;
        },
      };

      const hydrateFileMention = async (mention: ParsedStudioFileMention): Promise<string> => {
        let targetScope: WorkspaceScope | undefined;
        let targetOwnerId: LayerId | undefined;
        let displayPath: string;

        if (mention.moduleId !== undefined) {
          targetScope = 'module';
          targetOwnerId = mention.moduleId;
          displayPath = `@modules/${mention.moduleId}/${mention.relPath}`;
        } else {
          const fallbackOwnerId = studioLock?.activeProjectId ?? studioLock?.focusedLayerId;
          if (fallbackOwnerId !== undefined) {
            if (this.deps.assets.getWorkspaceSnapshot?.('project', fallbackOwnerId) !== undefined) {
              targetScope = 'project';
              targetOwnerId = fallbackOwnerId;
            } else if (
              this.deps.assets.getWorkspaceSnapshot?.('module', fallbackOwnerId) !== undefined
            ) {
              targetScope = 'module';
              targetOwnerId = fallbackOwnerId;
            } else {
              const layer = this.deps.assets.getLayer(fallbackOwnerId);
              if (layer !== undefined) {
                targetScope = isTopLevelProject(layer) ? 'project' : 'module';
                targetOwnerId = fallbackOwnerId;
              }
            }
          }
          displayPath = mention.relPath;
        }

        if (targetScope === undefined || targetOwnerId === undefined) {
          return `  <missing_file path="${escapeXmlAttr(displayPath)}" reason="no_active_project" />`;
        }

        if (isBinaryMediaPath(mention.relPath)) {
          const uri = formatWorkspaceAssetUri(targetScope, targetOwnerId, mention.relPath);
          const blob =
            this.deps.assets.readAsset !== undefined
              ? await this.deps.assets.readAsset(uri, input.signal)
              : undefined;
          input.signal.throwIfAborted();
          if (blob === undefined) {
            return `  <missing_file path="${escapeXmlAttr(displayPath)}" />`;
          }
          let attachedAsImage = false;
          const attachments = resolveAttachmentsFace(this.deps.getAttachments?.());
          if (
            isRasterImageMediaType(blob.mimeType) &&
            attachments !== undefined &&
            imageBlocks.length < MAX_HYDRATED_CAS_ASSETS_PER_TURN
          ) {
            try {
              const saved = await attachments.saveImages([
                {
                  data: blob.bytes,
                  mediaType: blob.mimeType,
                  name: mention.relPath,
                },
              ]);
              input.signal.throwIfAborted();
              const first = saved[0];
              if (first !== undefined) {
                imageBlocks.push({ type: 'image', attachment: first });
                attachedAsImage = true;
              }
            } catch (err: unknown) {
              if (input.signal.aborted) {
                throw err;
              }
            }
          }
          const attrs = [
            `path="${escapeXmlAttr(displayPath)}"`,
            `uri="${escapeXmlAttr(uri)}"`,
            `mimeType="${escapeXmlAttr(blob.mimeType)}"`,
            `byteSize="${blob.bytes.byteLength}"`,
            ...(attachedAsImage ? ['attachedAsImage="true"'] : []),
          ];
          return `  <referenced_file ${attrs.join(' ')} />`;
        }

        if (this.deps.assets.readWorkspaceFile === undefined) {
          return `  <missing_file path="${escapeXmlAttr(displayPath)}" reason="workspace_unavailable" />`;
        }

        try {
          const readRes = await this.deps.assets.readWorkspaceFile(
            targetScope,
            targetOwnerId,
            mention.relPath,
            input.signal,
          );
          input.signal.throwIfAborted();
          if (readRes.kind === 'binary') {
            return `  <referenced_file path="${escapeXmlAttr(displayPath)}" mimeType="${escapeXmlAttr(readRes.mimeType)}" byteSize="${readRes.sizeBytes}" />`;
          }
          const truncated = readRes.content.length > MAX_HYDRATED_FILE_CHARS;
          const slice = truncated
            ? readRes.content.slice(0, MAX_HYDRATED_FILE_CHARS)
            : readRes.content;
          const attrs = [
            `path="${escapeXmlAttr(displayPath)}"`,
            `role="${escapeXmlAttr(readRes.role)}"`,
            `byteSize="${readRes.sizeBytes}"`,
            ...(truncated ? ['truncated="true"'] : []),
          ];
          return `  <referenced_file ${attrs.join(' ')}>\n${escapeXmlText(slice)}\n  </referenced_file>`;
        } catch (err: unknown) {
          if (input.signal.aborted) {
            throw err;
          }
          return `  <missing_file path="${escapeXmlAttr(displayPath)}" />`;
        }
      };

      const emittedLayerIds = new Set<LayerId>();
      const emittedFileKeys = new Set<string>();
      let hydratedElements = 0;
      let omittedElements = 0;

      for (const mention of mentions.elements) {
        if (mention.kind === 'cas') {
          continue;
        }
        if (mention.kind === 'file') {
          const fileKey = `${mention.moduleId ?? ''}:${mention.relPath}`;
          if (emittedFileKeys.has(fileKey)) {
            continue;
          }
          if (hydratedElements >= MAX_HYDRATED_ELEMENTS_PER_TURN) {
            omittedElements += 1;
            continue;
          }
          emittedFileKeys.add(fileKey);
          assetLines.push(await hydrateFileMention(mention));
          hydratedElements += 1;
          continue;
        }
        if (
          (mention.kind === 'project' || mention.kind === 'layer') &&
          emittedLayerIds.has(mention.layerId)
        ) {
          continue;
        }
        if (hydratedElements >= MAX_HYDRATED_ELEMENTS_PER_TURN) {
          omittedElements += 1;
          continue;
        }

        switch (mention.kind) {
          case 'project':
          case 'layer': {
            emittedLayerIds.add(mention.layerId);
            assetLines.push(hydrateLayerOrProjectMention(scope, mention.layerId));
            break;
          }
          case 'section': {
            assetLines.push(hydrateSectionMention(scope, mention));
            break;
          }
          case 'trigger': {
            assetLines.push(hydrateTriggerMention(scope, mention));
            break;
          }
          case 'state': {
            assetLines.push(hydrateStateFieldMention(scope, mention));
            break;
          }
          case 'table': {
            assetLines.push(hydrateTableMention(scope, mention));
            break;
          }
          case 'script': {
            assetLines.push(hydrateScriptMention(scope, mention));
            break;
          }
          case 'ui': {
            assetLines.push(hydrateFrontendUiMention(scope, mention));
            break;
          }
          case 'actor': {
            assetLines.push(hydrateActorMention(scope, mention));
            break;
          }
          case 'opening': {
            assetLines.push(hydrateOpeningMention(scope, mention));
            break;
          }
          case 'image-model': {
            assetLines.push(hydrateImageModelMention(imageGenConfig, mention));
            break;
          }
          default:
            assertNever(mention);
        }

        hydratedElements += 1;
      }

      if (omittedElements > 0) {
        assetLines.push(`  <truncated_elements omittedCount="${omittedElements}" />`);
      }
    }

    const hydratedCasShas = mentions.casSha256s.slice(0, MAX_HYDRATED_CAS_ASSETS_PER_TURN);
    if (hydratedCasShas.length > 0) {
      const mediaBySha = new Map<CasSha256, MediaAssetSummary>();
      if (this.deps.assets.listMediaAssets !== undefined) {
        try {
          const list = await this.deps.assets.listMediaAssets(input.signal);
          for (const item of list) {
            mediaBySha.set(item.sha256, item);
          }
        } catch (err: unknown) {
          if (input.signal.aborted) {
            throw err;
          }
          // Fall back to raw CAS mime/size metadata if index lookup fails.
        }
      }
      input.signal.throwIfAborted();

      const attachments = resolveAttachmentsFace(this.deps.getAttachments?.());
      const decoder = new TextDecoder('utf-8');

      for (const sha256 of hydratedCasShas) {
        const uri = formatCasAssetUri(sha256);
        const blob = await this.deps.assets.readCasAsset(sha256);
        input.signal.throwIfAborted();

        if (blob === undefined) {
          assetLines.push(`  <missing_cas_asset uri="${escapeXmlAttr(uri)}" />`);
          continue;
        }

        const meta = mediaBySha.get(sha256);
        const mimeType = meta?.mimeType ?? blob.mimeType;
        const byteSize = blob.bytes.byteLength;
        const label = meta?.label ?? '';
        let attachedAsImage = false;

        if (isRasterImageMediaType(mimeType) && attachments !== undefined) {
          try {
            const savedRefs = await attachments.saveImages([
              {
                data: blob.bytes,
                mediaType: mimeType,
                name: label.length > 0 ? label : sha256.slice(0, 12),
              },
            ]);
            input.signal.throwIfAborted();
            const firstRef = savedRefs[0];
            if (firstRef !== undefined) {
              imageBlocks.push({
                type: 'image',
                attachment: firstRef,
              });
              attachedAsImage = true;
            }
          } catch (err: unknown) {
            if (input.signal.aborted) {
              throw err;
            }
            // Degrade gracefully to text metadata when attachment admission rejects bytes or is unavailable.
          }
        }

        const attrs = [
          `uri="${escapeXmlAttr(uri)}"`,
          `mimeType="${escapeXmlAttr(mimeType)}"`,
          `byteSize="${byteSize}"`,
          `label="${escapeXmlAttr(label)}"`,
          ...(attachedAsImage ? ['attachedAsImage="true"'] : []),
        ].join(' ');

        if (mimeType === 'image/svg+xml' && byteSize <= MAX_INLINE_SVG_BYTES) {
          const svgSource = decoder.decode(blob.bytes);
          assetLines.push(
            `  <referenced_cas_asset ${attrs}>\n    <svg_source>${escapeXmlText(svgSource)}</svg_source>\n  </referenced_cas_asset>`,
          );
        } else {
          assetLines.push(`  <referenced_cas_asset ${attrs} />`);
        }
      }
    }
    if (mentions.casSha256s.length > MAX_HYDRATED_CAS_ASSETS_PER_TURN) {
      assetLines.push(
        `  <truncated_cas_assets omittedCount="${mentions.casSha256s.length - MAX_HYDRATED_CAS_ASSETS_PER_TURN}" />`,
      );
    }

    const xmlParts = [focusXml];
    if (assetLines.length > 0) {
      xmlParts.push(`<referenced_assets>\n${assetLines.join('\n')}\n</referenced_assets>`);
    }
    const contextXml = `<studio_context>\n${xmlParts.join('\n')}\n</studio_context>`;

    const content: ContentBlock[] = [{ type: 'text', text: contextXml }, ...imageBlocks];
    const contextMessage = createUserMessage({
      content,
      source: {
        kind: 'virtualism:studio-context',
        turn: input.turn,
      },
    });

    return [...input.messages, contextMessage];
  }
}
