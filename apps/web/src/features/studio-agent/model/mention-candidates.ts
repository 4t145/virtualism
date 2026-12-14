import {
  type AssetUri,
  AUTO_IMAGE_ROUTE_ID,
  assertNever,
  BUILTIN_CAPABILITY_IDS,
  type CapabilityConfigValue,
  type CastActorProfile,
  type FoldedLayerComposition,
  formatActorMention,
  formatCasMention,
  formatFileMention,
  formatImageModelMention,
  formatLayerMention,
  formatOpeningMention,
  formatProjectMention,
  formatScriptMention,
  formatSectionMention,
  formatStateFieldMention,
  formatTableMention,
  formatTriggerMention,
  formatUiMention,
  type ImageGenConfigSnapshot,
  type ImageProviderProtocol,
  inferSectionSlotFromLegacyOrder,
  isBinaryMediaPath,
  isPlainObject,
  isTopLevelProject,
  type JsonObject,
  type JsonValue,
  type LayerId,
  type LayerOpeningDef,
  type LayerSectionSlot,
  type LayerTriggerPatch,
  type MediaAssetSummary,
  type ParsedStudioElementMention,
  type PromptLayerDef,
  readCastCapability,
  readOpeningsCapability,
  type SandboxUiLayoutMode,
  type SandboxUiSurfaceDef,
  type StateFieldSchema,
  type StudioMentionCategory,
  type WorkspaceEntryNode,
  type WorkspaceFileRole,
  type WorkspaceRelPath,
} from '@virtualism/shared';

export type MentionLayerCategory = 'project' | 'local' | 'shared';
export type StudioMentionFilterCategory = 'all' | StudioMentionCategory;
export type MentionStateValueKind = StateFieldSchema['kind'] | 'value';

/**
 * Canonical display order for the 8 Studio IDE asset reference categories so active
 * domain authoring primitives surface ahead of catalog layers, media blobs, and image models.
 */
export const STUDIO_MENTION_CATEGORY_ORDER: readonly StudioMentionCategory[] = [
  'files',
  'sections',
  'triggers',
  'state',
  'scripts',
  'capabilities',
  'layers',
  'media',
  'image-models',
] as const;

const MAX_STATE_FIELD_CANDIDATES = 40;
const CONTENT_SNIPPET_MAX_CHARS = 84;

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(['__proto__', 'prototype', 'constructor']);
const STATE_SEGMENT_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9_-]*$/;

export interface StudioMentionWorkspaceContext {
  readonly catalog: readonly PromptLayerDef[];
  readonly mediaAssets: readonly MediaAssetSummary[];
  /** Folded composition of the currently open project / layer stack in the Studio IDE. */
  readonly activeFolded?: FoldedLayerComposition;
  /** Currently edited root draft (`activeWork.draft`) so even unsaved draft elements are immediately @-referenceable! */
  readonly activeRootDraft?: PromptLayerDef;
  /** Currently focused local/base layer if distinct from root. */
  readonly focusedLayer?: PromptLayerDef;
  /** Display title lookup map for layer provenance badges. */
  readonly layerTitles?: ReadonlyMap<LayerId, string>;
  /** Configured image generation routes for `@image-model:<routeId>` autocomplete & chip labels. */
  readonly imageGenConfig?: ImageGenConfigSnapshot;
  /** Optional on-disk directory tree of the active workspace unit for `@file:<relPath>` autocomplete. */
  readonly workspaceTree?: readonly WorkspaceEntryNode[];
}

export interface AssetMentionCandidateFile {
  readonly kind: 'file';
  readonly category: 'files';
  readonly key: string;
  readonly relPath: WorkspaceRelPath;
  readonly role: WorkspaceFileRole;
  readonly sizeBytes: number;
  readonly insertText: string;
}

export interface AssetMentionCandidateSection {
  readonly kind: 'section';
  readonly category: 'sections';
  readonly key: string;
  readonly sectionId: string;
  readonly title?: string;
  readonly slot: LayerSectionSlot;
  readonly contentSnippet: string;
  readonly sourceLayerId?: LayerId;
  readonly sourceLayerTitle?: string;
  readonly insertText: string;
}

export interface AssetMentionCandidateTrigger {
  readonly kind: 'trigger';
  readonly category: 'triggers';
  readonly key: string;
  readonly triggerId: string;
  readonly channel: 'lore' | 'rule';
  readonly anchors: readonly string[];
  readonly cue?: string;
  readonly guard?: string;
  readonly sourceLayerId?: LayerId;
  readonly sourceLayerTitle?: string;
  readonly insertText: string;
}

export interface AssetMentionCandidateState {
  readonly kind: 'state';
  readonly category: 'state';
  readonly key: string;
  readonly fieldPath: string;
  readonly valueKind: MentionStateValueKind;
  readonly visibility?: 'public' | 'secret';
  readonly description?: string;
  readonly sourceLayerId?: LayerId;
  readonly sourceLayerTitle?: string;
  readonly insertText: string;
}

export interface AssetMentionCandidateTable {
  readonly kind: 'table';
  readonly category: 'state';
  readonly key: string;
  readonly tableKey: string;
  readonly entryCount: number;
  readonly sourceLayerId?: LayerId;
  readonly sourceLayerTitle?: string;
  readonly insertText: string;
}

export interface AssetMentionCandidateUi {
  readonly kind: 'ui';
  readonly category: 'scripts';
  readonly key: string;
  readonly layerId: LayerId;
  readonly layerTitle: string;
  readonly surfaceTitle?: string;
  readonly mode: SandboxUiLayoutMode;
  readonly insertText: string;
}

export interface AssetMentionCandidateScript {
  readonly kind: 'script';
  readonly category: 'scripts';
  readonly key: string;
  readonly scriptId: string;
  readonly description?: string;
  readonly sourceLayerId?: LayerId;
  readonly sourceLayerTitle?: string;
  readonly insertText: string;
}

export interface AssetMentionCandidateActor {
  readonly kind: 'actor';
  readonly category: 'capabilities';
  readonly key: string;
  readonly actor: CastActorProfile;
  readonly roleSubtitle?: string;
  readonly sourceLayerId?: LayerId;
  readonly sourceLayerTitle?: string;
  readonly insertText: string;
}

export interface AssetMentionCandidateOpening {
  readonly kind: 'opening';
  readonly category: 'capabilities';
  readonly key: string;
  readonly opening: LayerOpeningDef;
  readonly sourceLayerId?: LayerId;
  readonly sourceLayerTitle?: string;
  readonly insertText: string;
}

export interface AssetMentionCandidateProject {
  readonly kind: 'project';
  readonly category: 'layers';
  readonly key: string;
  readonly layer: PromptLayerDef;
  readonly layerCategory: 'project';
  readonly insertText: string;
}

export interface AssetMentionCandidateLayer {
  readonly kind: 'layer';
  readonly category: 'layers';
  readonly key: string;
  readonly layer: PromptLayerDef;
  readonly layerCategory: 'local' | 'shared';
  readonly insertText: string;
}

export interface AssetMentionCandidateMedia {
  readonly kind: 'media';
  readonly category: 'media';
  readonly key: string;
  readonly asset: MediaAssetSummary;
  readonly insertText: string;
}

export interface AssetMentionCandidateImageModel {
  readonly kind: 'image-model';
  readonly category: 'image-models';
  readonly key: string;
  readonly routeId: string;
  readonly label: string;
  readonly protocol?: ImageProviderProtocol;
  readonly model?: string;
  readonly ready: boolean;
  readonly isDefault: boolean;
  readonly insertText: string;
}

export type AssetMentionCandidate =
  | AssetMentionCandidateFile
  | AssetMentionCandidateSection
  | AssetMentionCandidateTrigger
  | AssetMentionCandidateState
  | AssetMentionCandidateTable
  | AssetMentionCandidateUi
  | AssetMentionCandidateScript
  | AssetMentionCandidateActor
  | AssetMentionCandidateOpening
  | AssetMentionCandidateProject
  | AssetMentionCandidateLayer
  | AssetMentionCandidateMedia
  | AssetMentionCandidateImageModel;

export interface BuildAssetMentionOptions {
  readonly category?: StudioMentionFilterCategory;
}

export interface StudioMentionCategorySummary {
  readonly totalCount: number;
  readonly counts: Readonly<Record<StudioMentionCategory, number>>;
  readonly nonEmptyCategories: readonly StudioMentionCategory[];
}

export interface ParsedMentionQueryPrefix {
  readonly hasExplicitPrefix: boolean;
  readonly matchedKinds?: ReadonlySet<AssetMentionCandidate['kind']>;
  readonly matchedCategory?: StudioMentionCategory;
  readonly needle: string;
}

export interface ResolvedMentionChipMeta {
  readonly kind: ParsedStudioElementMention['kind'];
  readonly category: StudioMentionCategory;
  readonly label: string;
  readonly canonical: string;
  readonly imageUri?: AssetUri;
  readonly interactive: boolean;
}

interface PrefixRoute {
  readonly kinds: ReadonlySet<AssetMentionCandidate['kind']>;
  readonly category: StudioMentionCategory;
}

const EXPLICIT_PREFIX_ROUTES: Readonly<Record<string, PrefixRoute>> = {
  file: { kinds: new Set(['file', 'media']), category: 'files' },
  path: { kinds: new Set(['file', 'media']), category: 'files' },
  section: { kinds: new Set(['section']), category: 'sections' },
  sec: { kinds: new Set(['section']), category: 'sections' },
  prompt: { kinds: new Set(['section']), category: 'sections' },
  trigger: { kinds: new Set(['trigger']), category: 'triggers' },
  trig: { kinds: new Set(['trigger']), category: 'triggers' },
  lore: { kinds: new Set(['trigger']), category: 'triggers' },
  state: { kinds: new Set(['state']), category: 'state' },
  field: { kinds: new Set(['state']), category: 'state' },
  table: { kinds: new Set(['table']), category: 'state' },
  tbl: { kinds: new Set(['table']), category: 'state' },
  script: { kinds: new Set(['script']), category: 'scripts' },
  mech: { kinds: new Set(['script']), category: 'scripts' },
  ui: { kinds: new Set(['ui']), category: 'scripts' },
  html: { kinds: new Set(['ui']), category: 'scripts' },
  stage: { kinds: new Set(['ui']), category: 'scripts' },
  sidebar: { kinds: new Set(['ui']), category: 'scripts' },
  actor: { kinds: new Set(['actor']), category: 'capabilities' },
  char: { kinds: new Set(['actor']), category: 'capabilities' },
  npc: { kinds: new Set(['actor']), category: 'capabilities' },
  opening: { kinds: new Set(['opening']), category: 'capabilities' },
  open: { kinds: new Set(['opening']), category: 'capabilities' },
  project: { kinds: new Set(['project']), category: 'layers' },
  proj: { kinds: new Set(['project']), category: 'layers' },
  layer: { kinds: new Set(['layer']), category: 'layers' },
  cas: { kinds: new Set(['media']), category: 'media' },
  media: { kinds: new Set(['media']), category: 'media' },
  'image-model': { kinds: new Set(['image-model']), category: 'image-models' },
  imgmodel: { kinds: new Set(['image-model']), category: 'image-models' },
  imagen: { kinds: new Set(['image-model']), category: 'image-models' },
};

function truncateSingleLine(raw: string, maxChars: number): string {
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= maxChars) {
    return collapsed;
  }
  return `${collapsed.slice(0, Math.max(0, maxChars - 1))}…`;
}

function inferTriggerChannel(patch: Readonly<LayerTriggerPatch>): 'lore' | 'rule' {
  if (patch.channel !== undefined) {
    return patch.channel;
  }
  return (patch.anchors?.length ?? 0) === 0 &&
    (patch.cue === undefined || patch.cue === null) &&
    patch.guard !== undefined &&
    patch.guard !== null
    ? 'rule'
    : 'lore';
}

function inferJsonValueKind(value: JsonValue): MentionStateValueKind {
  if (typeof value === 'number') {
    return Number.isInteger(value) ? 'integer' : 'number';
  }
  if (typeof value === 'boolean') {
    return 'boolean';
  }
  if (typeof value === 'string') {
    return 'string';
  }
  if (isPlainObject(value)) {
    return 'object';
  }
  return 'value';
}

function getSchemaDescription(schema: StateFieldSchema): string | undefined {
  if (schema.kind === 'object') {
    return undefined;
  }
  return schema.description;
}

function extractActorRoleHint(
  capabilities: Readonly<Record<string, CapabilityConfigValue | null>> | undefined,
  actorId: string,
): string | undefined {
  const rawCast = capabilities?.[BUILTIN_CAPABILITY_IDS.cast];
  if (!isPlainObject(rawCast)) {
    return undefined;
  }
  const rawActors = rawCast['actors'];
  if (!isPlainObject(rawActors) || !Object.hasOwn(rawActors, actorId)) {
    return undefined;
  }
  const rawActor = rawActors[actorId];
  if (!isPlainObject(rawActor)) {
    return undefined;
  }
  const rawPersona = rawActor['persona'];
  if (
    isPlainObject(rawPersona) &&
    typeof rawPersona['role'] === 'string' &&
    rawPersona['role'].trim().length > 0
  ) {
    return rawPersona['role'].trim();
  }
  if (typeof rawActor['role'] === 'string' && rawActor['role'].trim().length > 0) {
    return rawActor['role'].trim();
  }
  return undefined;
}

function buildLayerLookup(
  context: Readonly<StudioMentionWorkspaceContext>,
): ReadonlyMap<LayerId, PromptLayerDef> {
  const map = new Map<LayerId, PromptLayerDef>();
  for (const layer of context.catalog) {
    map.set(layer.id, layer);
  }
  if (context.activeRootDraft !== undefined) {
    map.set(context.activeRootDraft.id, context.activeRootDraft);
  }
  if (context.focusedLayer !== undefined) {
    map.set(context.focusedLayer.id, context.focusedLayer);
  }
  return map;
}

function resolveLayerTitle(
  layerId: LayerId | undefined,
  context: Readonly<StudioMentionWorkspaceContext>,
  layerLookup: ReadonlyMap<LayerId, PromptLayerDef>,
): string | undefined {
  if (layerId === undefined) {
    return undefined;
  }
  const mappedTitle = context.layerTitles?.get(layerId);
  if (mappedTitle !== undefined && mappedTitle.trim().length > 0) {
    return mappedTitle.trim();
  }
  const layer = layerLookup.get(layerId);
  if (layer !== undefined && layer.title.trim().length > 0) {
    return layer.title.trim();
  }
  return layerId;
}

function collectDraftFallbackLayers(
  context: Readonly<StudioMentionWorkspaceContext>,
): readonly PromptLayerDef[] {
  const layers: PromptLayerDef[] = [];
  if (context.focusedLayer !== undefined) {
    layers.push(context.focusedLayer);
  }
  if (
    context.activeRootDraft !== undefined &&
    context.activeRootDraft.id !== context.focusedLayer?.id
  ) {
    layers.push(context.activeRootDraft);
  }
  return layers;
}

function harvestSectionCandidates(
  context: Readonly<StudioMentionWorkspaceContext>,
  layerLookup: ReadonlyMap<LayerId, PromptLayerDef>,
): readonly AssetMentionCandidateSection[] {
  const out: AssetMentionCandidateSection[] = [];
  const seen = new Set<string>();
  const folded = context.activeFolded;

  if (folded !== undefined) {
    const fallbackWinningLayer = folded.layerOrder[folded.layerOrder.length - 1];
    for (const sec of folded.sections) {
      if (FORBIDDEN_KEYS.has(sec.id) || seen.has(sec.id)) {
        continue;
      }
      seen.add(sec.id);
      const sourceLayerId =
        folded.provenance.sections[sec.id]?.winningLayerId ?? fallbackWinningLayer;
      const sourceLayerTitle = resolveLayerTitle(sourceLayerId, context, layerLookup);
      out.push({
        kind: 'section',
        category: 'sections',
        key: `section:${sec.id}`,
        sectionId: sec.id,
        ...(sec.title !== undefined && sec.title.trim().length > 0
          ? { title: sec.title.trim() }
          : {}),
        slot: sec.slot,
        contentSnippet: truncateSingleLine(sec.content, CONTENT_SNIPPET_MAX_CHARS),
        ...(sourceLayerId !== undefined ? { sourceLayerId } : {}),
        ...(sourceLayerTitle !== undefined ? { sourceLayerTitle } : {}),
        insertText: `${formatSectionMention(sec.id)} `,
      });
    }
  }

  for (const layer of collectDraftFallbackLayers(context)) {
    if (layer.sections === undefined) {
      continue;
    }
    const sourceLayerTitle = resolveLayerTitle(layer.id, context, layerLookup);
    for (const [secId, patch] of Object.entries(layer.sections)) {
      if (
        FORBIDDEN_KEYS.has(secId) ||
        !Object.hasOwn(layer.sections, secId) ||
        patch === null ||
        patch === undefined ||
        seen.has(secId)
      ) {
        continue;
      }
      seen.add(secId);
      const slot = patch.slot ?? inferSectionSlotFromLegacyOrder(patch.order);
      out.push({
        kind: 'section',
        category: 'sections',
        key: `section:${secId}`,
        sectionId: secId,
        ...(patch.title !== undefined && patch.title.trim().length > 0
          ? { title: patch.title.trim() }
          : {}),
        slot,
        contentSnippet: truncateSingleLine(patch.content, CONTENT_SNIPPET_MAX_CHARS),
        sourceLayerId: layer.id,
        ...(sourceLayerTitle !== undefined ? { sourceLayerTitle } : {}),
        insertText: `${formatSectionMention(secId)} `,
      });
    }
  }

  return out;
}

function harvestTriggerCandidates(
  context: Readonly<StudioMentionWorkspaceContext>,
  layerLookup: ReadonlyMap<LayerId, PromptLayerDef>,
): readonly AssetMentionCandidateTrigger[] {
  const out: AssetMentionCandidateTrigger[] = [];
  const seen = new Set<string>();
  const folded = context.activeFolded;

  if (folded !== undefined) {
    const fallbackWinningLayer = folded.layerOrder[folded.layerOrder.length - 1];
    for (const trig of folded.triggers) {
      if (FORBIDDEN_KEYS.has(trig.id) || seen.has(trig.id)) {
        continue;
      }
      seen.add(trig.id);
      const sourceLayerId =
        folded.provenance.triggers[trig.id]?.winningLayerId ?? fallbackWinningLayer;
      const sourceLayerTitle = resolveLayerTitle(sourceLayerId, context, layerLookup);
      out.push({
        kind: 'trigger',
        category: 'triggers',
        key: `trigger:${trig.id}`,
        triggerId: trig.id,
        channel: trig.channel,
        anchors: trig.anchors,
        ...(trig.cue !== undefined && trig.cue.trim().length > 0
          ? { cue: truncateSingleLine(trig.cue, CONTENT_SNIPPET_MAX_CHARS) }
          : {}),
        ...(trig.guard !== undefined && trig.guard.trim().length > 0
          ? { guard: trig.guard.trim() }
          : {}),
        ...(sourceLayerId !== undefined ? { sourceLayerId } : {}),
        ...(sourceLayerTitle !== undefined ? { sourceLayerTitle } : {}),
        insertText: `${formatTriggerMention(trig.id)} `,
      });
    }
  }

  for (const layer of collectDraftFallbackLayers(context)) {
    if (layer.triggers === undefined) {
      continue;
    }
    const sourceLayerTitle = resolveLayerTitle(layer.id, context, layerLookup);
    for (const [trigId, patch] of Object.entries(layer.triggers)) {
      if (
        FORBIDDEN_KEYS.has(trigId) ||
        !Object.hasOwn(layer.triggers, trigId) ||
        patch === null ||
        patch === undefined ||
        seen.has(trigId)
      ) {
        continue;
      }
      seen.add(trigId);
      const channel = inferTriggerChannel(patch);
      out.push({
        kind: 'trigger',
        category: 'triggers',
        key: `trigger:${trigId}`,
        triggerId: trigId,
        channel,
        anchors: patch.anchors ?? [],
        ...(patch.cue !== undefined && patch.cue !== null && patch.cue.trim().length > 0
          ? { cue: truncateSingleLine(patch.cue, CONTENT_SNIPPET_MAX_CHARS) }
          : {}),
        ...(patch.guard !== undefined && patch.guard !== null && patch.guard.trim().length > 0
          ? { guard: patch.guard.trim() }
          : {}),
        sourceLayerId: layer.id,
        ...(sourceLayerTitle !== undefined ? { sourceLayerTitle } : {}),
        insertText: `${formatTriggerMention(trigId)} `,
      });
    }
  }

  return out;
}

function harvestStateAndTableCandidates(
  context: Readonly<StudioMentionWorkspaceContext>,
  layerLookup: ReadonlyMap<LayerId, PromptLayerDef>,
): readonly (AssetMentionCandidateState | AssetMentionCandidateTable)[] {
  const stateOut: AssetMentionCandidateState[] = [];
  const seenPaths = new Set<string>();
  const folded = context.activeFolded;

  const pushStateCandidate = (
    fieldPath: string,
    valueKind: MentionStateValueKind,
    visibility: 'public' | 'secret' | undefined,
    description: string | undefined,
    sourceLayerId: LayerId | undefined,
  ): void => {
    if (stateOut.length >= MAX_STATE_FIELD_CANDIDATES || seenPaths.has(fieldPath)) {
      return;
    }
    seenPaths.add(fieldPath);
    const sourceLayerTitle = resolveLayerTitle(sourceLayerId, context, layerLookup);
    stateOut.push({
      kind: 'state',
      category: 'state',
      key: `state:${fieldPath}`,
      fieldPath,
      valueKind,
      ...(visibility !== undefined ? { visibility } : {}),
      ...(description !== undefined && description.trim().length > 0
        ? { description: truncateSingleLine(description, CONTENT_SNIPPET_MAX_CHARS) }
        : {}),
      ...(sourceLayerId !== undefined ? { sourceLayerId } : {}),
      ...(sourceLayerTitle !== undefined ? { sourceLayerTitle } : {}),
      insertText: `${formatStateFieldMention(fieldPath)} `,
    });
  };

  const harvestSchemaFields = (
    fields: Readonly<Record<string, StateFieldSchema | null>>,
    resolveSourceLayer: (topKey: string) => LayerId | undefined,
  ): void => {
    for (const [topKey, schema] of Object.entries(fields)) {
      if (stateOut.length >= MAX_STATE_FIELD_CANDIDATES) {
        break;
      }
      if (
        FORBIDDEN_KEYS.has(topKey) ||
        !Object.hasOwn(fields, topKey) ||
        !STATE_SEGMENT_PATTERN.test(topKey) ||
        schema === null ||
        schema === undefined
      ) {
        continue;
      }
      const sourceLayerId = resolveSourceLayer(topKey);
      pushStateCandidate(
        topKey,
        schema.kind,
        schema.visibility,
        getSchemaDescription(schema),
        sourceLayerId,
      );

      if (schema.kind === 'object') {
        for (const [childKey, childSchema] of Object.entries(schema.properties)) {
          if (stateOut.length >= MAX_STATE_FIELD_CANDIDATES) {
            break;
          }
          if (
            FORBIDDEN_KEYS.has(childKey) ||
            !Object.hasOwn(schema.properties, childKey) ||
            !STATE_SEGMENT_PATTERN.test(childKey)
          ) {
            continue;
          }
          pushStateCandidate(
            `${topKey}.${childKey}`,
            childSchema.kind,
            childSchema.visibility ?? schema.visibility,
            getSchemaDescription(childSchema),
            sourceLayerId,
          );
        }
      } else if (schema.kind === 'collection') {
        for (const [itemKey, itemSchema] of Object.entries(schema.itemFields)) {
          if (stateOut.length >= MAX_STATE_FIELD_CANDIDATES) {
            break;
          }
          if (
            FORBIDDEN_KEYS.has(itemKey) ||
            !Object.hasOwn(schema.itemFields, itemKey) ||
            !STATE_SEGMENT_PATTERN.test(itemKey)
          ) {
            continue;
          }
          pushStateCandidate(
            `${topKey}.${itemKey}`,
            itemSchema.kind,
            itemSchema.visibility ?? schema.visibility,
            getSchemaDescription(itemSchema),
            sourceLayerId,
          );
        }
      }
    }
  };

  const harvestInitialStateObject = (
    root: Readonly<JsonObject>,
    resolveSourceLayer: (topKey: string) => LayerId | undefined,
  ): void => {
    for (const [topKey, rawVal] of Object.entries(root)) {
      if (stateOut.length >= MAX_STATE_FIELD_CANDIDATES) {
        break;
      }
      if (
        FORBIDDEN_KEYS.has(topKey) ||
        !Object.hasOwn(root, topKey) ||
        !STATE_SEGMENT_PATTERN.test(topKey)
      ) {
        continue;
      }
      const sourceLayerId = resolveSourceLayer(topKey);
      if (!seenPaths.has(topKey)) {
        pushStateCandidate(topKey, inferJsonValueKind(rawVal), undefined, undefined, sourceLayerId);
      }
      if (isPlainObject(rawVal)) {
        for (const [childKey, childVal] of Object.entries(rawVal)) {
          if (stateOut.length >= MAX_STATE_FIELD_CANDIDATES) {
            break;
          }
          if (
            FORBIDDEN_KEYS.has(childKey) ||
            !Object.hasOwn(rawVal, childKey) ||
            !STATE_SEGMENT_PATTERN.test(childKey)
          ) {
            continue;
          }
          const childPath = `${topKey}.${childKey}`;
          if (!seenPaths.has(childPath)) {
            pushStateCandidate(
              childPath,
              inferJsonValueKind(childVal),
              undefined,
              undefined,
              sourceLayerId,
            );
          }
        }
      }
    }
  };

  if (folded !== undefined) {
    const fallbackLayer = folded.layerOrder[folded.layerOrder.length - 1];
    const resolveFoldedSource = (topKey: string): LayerId | undefined =>
      folded.provenance.stateFields[topKey]?.winningLayerId ?? fallbackLayer;

    if (folded.stateContract !== undefined) {
      harvestSchemaFields(folded.stateContract.fields, resolveFoldedSource);
    }
    harvestInitialStateObject(folded.initialWorldState, resolveFoldedSource);
  }

  for (const layer of collectDraftFallbackLayers(context)) {
    if (layer.state?.fieldsPatch !== undefined) {
      harvestSchemaFields(layer.state.fieldsPatch, () => layer.id);
    }
    if (layer.state?.initialStateMerge !== undefined) {
      harvestInitialStateObject(layer.state.initialStateMerge, () => layer.id);
    }
  }

  // Static lookup tables (`@table:<key>`)
  const tableOut: AssetMentionCandidateTable[] = [];
  const seenTables = new Set<string>();

  if (folded !== undefined) {
    const fallbackLayer = folded.layerOrder[folded.layerOrder.length - 1];
    for (const [tableKey, tableData] of Object.entries(folded.tables)) {
      if (
        FORBIDDEN_KEYS.has(tableKey) ||
        !Object.hasOwn(folded.tables, tableKey) ||
        seenTables.has(tableKey)
      ) {
        continue;
      }
      seenTables.add(tableKey);
      const sourceLayerId = folded.provenance.tables?.[tableKey]?.winningLayerId ?? fallbackLayer;
      const sourceLayerTitle = resolveLayerTitle(sourceLayerId, context, layerLookup);
      tableOut.push({
        kind: 'table',
        category: 'state',
        key: `table:${tableKey}`,
        tableKey,
        entryCount: Object.keys(tableData).length,
        ...(sourceLayerId !== undefined ? { sourceLayerId } : {}),
        ...(sourceLayerTitle !== undefined ? { sourceLayerTitle } : {}),
        insertText: `${formatTableMention(tableKey)} `,
      });
    }
  }

  for (const layer of collectDraftFallbackLayers(context)) {
    if (layer.tables === undefined) {
      continue;
    }
    const sourceLayerTitle = resolveLayerTitle(layer.id, context, layerLookup);
    for (const [tableKey, tableData] of Object.entries(layer.tables)) {
      if (
        FORBIDDEN_KEYS.has(tableKey) ||
        !Object.hasOwn(layer.tables, tableKey) ||
        tableData === null ||
        tableData === undefined ||
        seenTables.has(tableKey)
      ) {
        continue;
      }
      seenTables.add(tableKey);
      tableOut.push({
        kind: 'table',
        category: 'state',
        key: `table:${tableKey}`,
        tableKey,
        entryCount: Object.keys(tableData).length,
        sourceLayerId: layer.id,
        ...(sourceLayerTitle !== undefined ? { sourceLayerTitle } : {}),
        insertText: `${formatTableMention(tableKey)} `,
      });
    }
  }

  return [...stateOut, ...tableOut];
}

function harvestScriptsAndUiCandidates(
  context: Readonly<StudioMentionWorkspaceContext>,
  layerLookup: ReadonlyMap<LayerId, PromptLayerDef>,
): readonly (AssetMentionCandidateUi | AssetMentionCandidateScript)[] {
  const uiOut: AssetMentionCandidateUi[] = [];
  const seenUiLayers = new Set<LayerId>();

  const pushUiCandidate = (layer: Readonly<PromptLayerDef>, surface: SandboxUiSurfaceDef): void => {
    if (seenUiLayers.has(layer.id)) {
      return;
    }
    seenUiLayers.add(layer.id);
    const layerTitle = resolveLayerTitle(layer.id, context, layerLookup) ?? layer.id;
    uiOut.push({
      kind: 'ui',
      category: 'scripts',
      key: `ui:${layer.id}`,
      layerId: layer.id,
      layerTitle,
      ...(surface.title !== undefined && surface.title.trim().length > 0
        ? { surfaceTitle: surface.title.trim() }
        : {}),
      mode: surface.mode ?? 'hud',
      insertText: `${formatUiMention(layer.id)} `,
    });
  };

  if (context.activeRootDraft !== undefined) {
    const activeSurface =
      context.activeRootDraft.sandboxUi !== undefined && context.activeRootDraft.sandboxUi !== null
        ? context.activeRootDraft.sandboxUi
        : context.activeFolded?.sandboxUi;
    if (activeSurface !== undefined) {
      pushUiCandidate(context.activeRootDraft, activeSurface);
    }
  }

  if (
    context.focusedLayer !== undefined &&
    context.focusedLayer.sandboxUi !== undefined &&
    context.focusedLayer.sandboxUi !== null
  ) {
    pushUiCandidate(context.focusedLayer, context.focusedLayer.sandboxUi);
  }

  for (const layer of context.catalog) {
    if (layer.sandboxUi !== undefined && layer.sandboxUi !== null) {
      pushUiCandidate(layer, layer.sandboxUi);
    }
  }

  const scriptOut: AssetMentionCandidateScript[] = [];
  const seenScripts = new Set<string>();
  const folded = context.activeFolded;

  if (folded !== undefined) {
    const fallbackLayer = folded.layerOrder[folded.layerOrder.length - 1];
    for (const [scriptKey, script] of Object.entries(folded.scripts)) {
      if (
        FORBIDDEN_KEYS.has(scriptKey) ||
        !Object.hasOwn(folded.scripts, scriptKey) ||
        seenScripts.has(script.id)
      ) {
        continue;
      }
      seenScripts.add(script.id);
      const sourceLayerId = folded.provenance.scripts?.[script.id]?.winningLayerId ?? fallbackLayer;
      const sourceLayerTitle = resolveLayerTitle(sourceLayerId, context, layerLookup);
      scriptOut.push({
        kind: 'script',
        category: 'scripts',
        key: `script:${script.id}`,
        scriptId: script.id,
        ...(script.description !== undefined && script.description.trim().length > 0
          ? { description: truncateSingleLine(script.description, CONTENT_SNIPPET_MAX_CHARS) }
          : {}),
        ...(sourceLayerId !== undefined ? { sourceLayerId } : {}),
        ...(sourceLayerTitle !== undefined ? { sourceLayerTitle } : {}),
        insertText: `${formatScriptMention(script.id)} `,
      });
    }
  }

  for (const layer of collectDraftFallbackLayers(context)) {
    if (layer.scripts === undefined) {
      continue;
    }
    const sourceLayerTitle = resolveLayerTitle(layer.id, context, layerLookup);
    for (const [scriptKey, script] of Object.entries(layer.scripts)) {
      if (
        FORBIDDEN_KEYS.has(scriptKey) ||
        !Object.hasOwn(layer.scripts, scriptKey) ||
        script === null ||
        script === undefined ||
        seenScripts.has(script.id)
      ) {
        continue;
      }
      seenScripts.add(script.id);
      scriptOut.push({
        kind: 'script',
        category: 'scripts',
        key: `script:${script.id}`,
        scriptId: script.id,
        ...(script.description !== undefined && script.description.trim().length > 0
          ? { description: truncateSingleLine(script.description, CONTENT_SNIPPET_MAX_CHARS) }
          : {}),
        sourceLayerId: layer.id,
        ...(sourceLayerTitle !== undefined ? { sourceLayerTitle } : {}),
        insertText: `${formatScriptMention(script.id)} `,
      });
    }
  }

  return [...uiOut, ...scriptOut];
}

function harvestCapabilityCandidates(
  context: Readonly<StudioMentionWorkspaceContext>,
  layerLookup: ReadonlyMap<LayerId, PromptLayerDef>,
): readonly (AssetMentionCandidateActor | AssetMentionCandidateOpening)[] {
  const actorOut: AssetMentionCandidateActor[] = [];
  const seenActors = new Set<string>();
  const openingOut: AssetMentionCandidateOpening[] = [];
  const seenOpenings = new Set<string>();

  const collectFromCaps = (
    capabilities: Readonly<Record<string, CapabilityConfigValue | null>> | undefined,
    castSourceLayerId: LayerId | undefined,
    openingsSourceLayerId: LayerId | undefined,
  ): void => {
    if (capabilities === undefined) {
      return;
    }

    const castData = readCastCapability(capabilities);
    const castSourceTitle = resolveLayerTitle(castSourceLayerId, context, layerLookup);
    for (const actor of Object.values(castData.actors)) {
      if (seenActors.has(actor.id)) {
        continue;
      }
      seenActors.add(actor.id);
      const roleHint =
        extractActorRoleHint(capabilities, actor.id) ??
        (actor.aliases !== undefined && actor.aliases.length > 0
          ? actor.aliases.slice(0, 3).join(' / ')
          : undefined);
      actorOut.push({
        kind: 'actor',
        category: 'capabilities',
        key: `actor:${actor.id}`,
        actor,
        ...(roleHint !== undefined ? { roleSubtitle: roleHint } : {}),
        ...(castSourceLayerId !== undefined ? { sourceLayerId: castSourceLayerId } : {}),
        ...(castSourceTitle !== undefined ? { sourceLayerTitle: castSourceTitle } : {}),
        insertText: `${formatActorMention(actor.id)} `,
      });
    }

    const openings = readOpeningsCapability(capabilities);
    const openingsSourceTitle = resolveLayerTitle(openingsSourceLayerId, context, layerLookup);
    for (const opening of openings) {
      if (seenOpenings.has(opening.id)) {
        continue;
      }
      seenOpenings.add(opening.id);
      openingOut.push({
        kind: 'opening',
        category: 'capabilities',
        key: `opening:${opening.id}`,
        opening,
        ...(openingsSourceLayerId !== undefined ? { sourceLayerId: openingsSourceLayerId } : {}),
        ...(openingsSourceTitle !== undefined ? { sourceLayerTitle: openingsSourceTitle } : {}),
        insertText: `${formatOpeningMention(opening.id)} `,
      });
    }
  };

  if (context.activeFolded !== undefined) {
    const fallbackLayer =
      context.activeFolded.layerOrder[context.activeFolded.layerOrder.length - 1];
    const castWinner =
      context.activeFolded.provenance.capabilities[BUILTIN_CAPABILITY_IDS.cast]?.winningLayerId ??
      fallbackLayer;
    const openingsWinner =
      context.activeFolded.provenance.capabilities[BUILTIN_CAPABILITY_IDS.openings]
        ?.winningLayerId ?? fallbackLayer;
    collectFromCaps(context.activeFolded.capabilities, castWinner, openingsWinner);
  }

  for (const layer of collectDraftFallbackLayers(context)) {
    collectFromCaps(layer.capabilities, layer.id, layer.id);
  }

  return [...actorOut, ...openingOut];
}

function harvestLayerCandidates(
  context: Readonly<StudioMentionWorkspaceContext>,
): readonly (AssetMentionCandidateProject | AssetMentionCandidateLayer)[] {
  const out: Array<AssetMentionCandidateProject | AssetMentionCandidateLayer> = [];
  for (const rawLayer of context.catalog) {
    const layer =
      context.activeRootDraft !== undefined && context.activeRootDraft.id === rawLayer.id
        ? context.activeRootDraft
        : context.focusedLayer !== undefined && context.focusedLayer.id === rawLayer.id
          ? context.focusedLayer
          : rawLayer;

    if (isTopLevelProject(layer)) {
      out.push({
        kind: 'project',
        category: 'layers',
        key: `project:${layer.id}`,
        layer,
        layerCategory: 'project',
        insertText: `${formatProjectMention(layer.id)} `,
      });
    } else {
      const layerCategory: 'local' | 'shared' =
        layer.ownerProjectId !== undefined ? 'local' : 'shared';
      out.push({
        kind: 'layer',
        category: 'layers',
        key: `layer:${layer.id}`,
        layer,
        layerCategory,
        insertText: `${formatLayerMention(layer.id)} `,
      });
    }
  }
  return out;
}

function harvestFileCandidates(
  context: Readonly<StudioMentionWorkspaceContext>,
): readonly AssetMentionCandidateFile[] {
  if (context.workspaceTree === undefined || context.workspaceTree.length === 0) {
    return [];
  }
  const out: AssetMentionCandidateFile[] = [];
  const visit = (nodes: readonly WorkspaceEntryNode[]) => {
    for (const node of nodes) {
      if (node.kind === 'directory') {
        visit(node.children);
        continue;
      }
      if (isBinaryMediaPath(node.relPath)) {
        continue;
      }
      out.push({
        kind: 'file',
        category: 'files',
        key: `file:${node.relPath}`,
        relPath: node.relPath,
        role: node.role,
        sizeBytes: node.sizeBytes,
        insertText: `${formatFileMention(node.relPath)} `,
      });
    }
  };
  visit(context.workspaceTree);
  return out;
}

function harvestMediaCandidates(
  context: Readonly<StudioMentionWorkspaceContext>,
): readonly AssetMentionCandidateMedia[] {
  return context.mediaAssets.map((asset) => ({
    kind: 'media',
    category: 'media',
    key: asset.relPath !== undefined ? `media:${asset.relPath}` : `cas:${asset.sha256}`,
    asset,
    insertText:
      asset.relPath !== undefined
        ? `${formatFileMention(asset.relPath)} `
        : `${formatCasMention(asset.sha256)} `,
  }));
}

function harvestImageModelCandidates(
  context: Readonly<StudioMentionWorkspaceContext>,
): readonly AssetMentionCandidateImageModel[] {
  const config = context.imageGenConfig;
  if (config === undefined || config.routes.length === 0) {
    return [];
  }

  const orderedRoutes = [...config.routes].sort((left, right) => {
    const leftDefault =
      left.route.id === config.defaultRouteId || left.route.id === config.effectiveRouteId;
    const rightDefault =
      right.route.id === config.defaultRouteId || right.route.id === config.effectiveRouteId;
    const leftScore = (left.ready ? 2 : 0) + (leftDefault ? 1 : 0);
    const rightScore = (right.ready ? 2 : 0) + (rightDefault ? 1 : 0);
    return rightScore - leftScore;
  });

  const configuredCandidates: AssetMentionCandidateImageModel[] = orderedRoutes.map((status) => {
    const cleanModel = status.route.model.trim();
    return {
      kind: 'image-model',
      category: 'image-models',
      key: `image-model:${status.route.id}`,
      routeId: status.route.id,
      label: status.route.label,
      protocol: status.route.protocol,
      ...(cleanModel.length > 0 ? { model: cleanModel } : {}),
      ready: status.ready,
      isDefault:
        status.route.id === config.defaultRouteId || status.route.id === config.effectiveRouteId,
      insertText: `${formatImageModelMention(status.route.id)} `,
    };
  });

  const autoCandidate: AssetMentionCandidateImageModel = {
    kind: 'image-model',
    category: 'image-models',
    key: `image-model:${AUTO_IMAGE_ROUTE_ID}`,
    routeId: AUTO_IMAGE_ROUTE_ID,
    label: AUTO_IMAGE_ROUTE_ID,
    ready: config.effectiveRouteId !== undefined,
    isDefault: config.defaultRouteId === AUTO_IMAGE_ROUTE_ID,
    insertText: `${formatImageModelMention(AUTO_IMAGE_ROUTE_ID)} `,
  };

  return [...configuredCandidates, autoCandidate];
}

/**
 * Parses an active `@` query to recognize explicit kind prefixes such as `section:`, `sec:`,
 * `state:`, `table:`, `script:`, `ui:`, `actor:`, `opening:`, `project:`, `layer:`, `cas:`.
 * Unknown colon-containing queries (e.g. `world:seed`) fall back cleanly to general search.
 */
export function parseMentionQueryPrefix(rawQuery: string): ParsedMentionQueryPrefix {
  const normalized = rawQuery.trim().toLowerCase();
  if (normalized.length === 0) {
    return { hasExplicitPrefix: false, needle: '' };
  }
  const colonIndex = normalized.indexOf(':');
  if (colonIndex > 0) {
    const prefix = normalized.slice(0, colonIndex);
    const route = Object.hasOwn(EXPLICIT_PREFIX_ROUTES, prefix)
      ? EXPLICIT_PREFIX_ROUTES[prefix]
      : undefined;
    if (route !== undefined) {
      return {
        hasExplicitPrefix: true,
        matchedKinds: route.kinds,
        matchedCategory: route.category,
        needle: normalized.slice(colonIndex + 1).trim(),
      };
    }
  }
  return {
    hasExplicitPrefix: false,
    needle: normalized,
  };
}

function matchesAnyField(needle: string, fields: readonly (string | undefined)[]): boolean {
  for (const field of fields) {
    if (field?.toLowerCase().includes(needle)) {
      return true;
    }
  }
  return false;
}

function matchesCandidateQuery(
  candidate: AssetMentionCandidate,
  parsed: Readonly<ParsedMentionQueryPrefix>,
): boolean {
  if (parsed.matchedKinds !== undefined && !parsed.matchedKinds.has(candidate.kind)) {
    return false;
  }
  const { needle } = parsed;
  if (needle.length === 0) {
    return true;
  }

  switch (candidate.kind) {
    case 'file':
      return matchesAnyField(needle, [candidate.relPath, candidate.role, candidate.insertText]);
    case 'section':
      return matchesAnyField(needle, [
        candidate.sectionId,
        candidate.title,
        candidate.slot,
        candidate.sourceLayerId,
        candidate.sourceLayerTitle,
        candidate.contentSnippet,
        candidate.insertText,
      ]);
    case 'trigger':
      return matchesAnyField(needle, [
        candidate.triggerId,
        candidate.channel,
        candidate.cue,
        candidate.guard,
        candidate.sourceLayerId,
        candidate.sourceLayerTitle,
        candidate.insertText,
        ...candidate.anchors,
      ]);
    case 'state':
      return matchesAnyField(needle, [
        candidate.fieldPath,
        candidate.valueKind,
        candidate.visibility,
        candidate.description,
        candidate.sourceLayerId,
        candidate.sourceLayerTitle,
        candidate.insertText,
      ]);
    case 'table':
      return matchesAnyField(needle, [
        candidate.tableKey,
        candidate.sourceLayerId,
        candidate.sourceLayerTitle,
        candidate.insertText,
      ]);
    case 'ui':
      return matchesAnyField(needle, [
        candidate.layerId,
        candidate.layerTitle,
        candidate.surfaceTitle,
        candidate.mode,
        candidate.insertText,
      ]);
    case 'script':
      return matchesAnyField(needle, [
        candidate.scriptId,
        candidate.description,
        candidate.sourceLayerId,
        candidate.sourceLayerTitle,
        candidate.insertText,
      ]);
    case 'actor':
      return matchesAnyField(needle, [
        candidate.actor.id,
        candidate.actor.name,
        candidate.roleSubtitle,
        candidate.sourceLayerId,
        candidate.sourceLayerTitle,
        candidate.insertText,
        ...(candidate.actor.aliases ?? []),
      ]);
    case 'opening':
      return matchesAnyField(needle, [
        candidate.opening.id,
        candidate.opening.title,
        candidate.sourceLayerId,
        candidate.sourceLayerTitle,
        candidate.insertText,
      ]);
    case 'project':
    case 'layer':
      return matchesAnyField(needle, [
        candidate.layer.id,
        candidate.layer.title,
        candidate.layer.summary,
        candidate.layer.folder,
        candidate.layerCategory,
        candidate.insertText,
        ...(candidate.layer.tags ?? []),
      ]);
    case 'media':
      return matchesAnyField(needle, [
        candidate.asset.label,
        candidate.asset.relPath,
        candidate.asset.sha256,
        candidate.asset.mimeType,
        candidate.insertText,
        ...candidate.asset.tags,
      ]);
    case 'image-model':
      return matchesAnyField(needle, [
        candidate.routeId,
        candidate.label,
        candidate.protocol,
        candidate.model,
        candidate.insertText,
      ]);
    default:
      return assertNever(candidate);
  }
}

/**
 * Pure deterministic candidate builder harvesting all 11 editable Studio IDE element kinds
 * across the 7 canonical categories (`sections`, `triggers`, `state`, `scripts`, `capabilities`,
 * `layers`, `media`), filtered by smart prefix/text query and optional category tab.
 */
export function buildAssetMentionCandidates(
  context: Readonly<StudioMentionWorkspaceContext>,
  query: string,
  options?: Readonly<BuildAssetMentionOptions>,
): readonly AssetMentionCandidate[] {
  const layerLookup = buildLayerLookup(context);
  const parsed = parseMentionQueryPrefix(query);
  const categoryFilter = options?.category ?? 'all';

  const allCandidates: AssetMentionCandidate[] = [
    ...harvestFileCandidates(context),
    ...harvestSectionCandidates(context, layerLookup),
    ...harvestTriggerCandidates(context, layerLookup),
    ...harvestStateAndTableCandidates(context, layerLookup),
    ...harvestScriptsAndUiCandidates(context, layerLookup),
    ...harvestCapabilityCandidates(context, layerLookup),
    ...harvestLayerCandidates(context),
    ...harvestMediaCandidates(context),
    ...harvestImageModelCandidates(context),
  ];

  return allCandidates.filter((candidate) => {
    if (categoryFilter !== 'all' && candidate.category !== categoryFilter) {
      return false;
    }
    return matchesCandidateQuery(candidate, parsed);
  });
}

/**
 * Summarizes per-category counts and non-empty category order from query-matched candidates
 * so the `AssetMentionPopover` pill bar always reflects live workspace & search counts.
 */
export function summarizeMentionCategories(
  candidates: readonly AssetMentionCandidate[],
): StudioMentionCategorySummary {
  const counts: Record<StudioMentionCategory, number> = {
    files: 0,
    sections: 0,
    triggers: 0,
    state: 0,
    scripts: 0,
    capabilities: 0,
    layers: 0,
    media: 0,
    'image-models': 0,
  };

  for (const candidate of candidates) {
    counts[candidate.category] += 1;
  }

  const nonEmptyCategories = STUDIO_MENTION_CATEGORY_ORDER.filter((cat) => counts[cat] > 0);
  return {
    totalCount: candidates.length,
    counts,
    nonEmptyCategories,
  };
}

function findActorInContext(
  context: Readonly<StudioMentionWorkspaceContext>,
  layerLookup: ReadonlyMap<LayerId, PromptLayerDef>,
  characterId: string,
  layerId?: LayerId,
): CastActorProfile | undefined {
  if (layerId !== undefined) {
    const explicit = layerLookup.get(layerId);
    const actors = readCastCapability(explicit?.capabilities).actors;
    for (const actor of Object.values(actors)) {
      if (actor.id === characterId) {
        return actor;
      }
    }
  }
  const activeActors = readCastCapability(context.activeFolded?.capabilities).actors;
  for (const actor of Object.values(activeActors)) {
    if (actor.id === characterId) {
      return actor;
    }
  }
  for (const layer of collectDraftFallbackLayers(context)) {
    const actors = readCastCapability(layer.capabilities).actors;
    for (const actor of Object.values(actors)) {
      if (actor.id === characterId) {
        return actor;
      }
    }
  }
  for (const layer of context.catalog) {
    const actors = readCastCapability(layer.capabilities).actors;
    for (const actor of Object.values(actors)) {
      if (actor.id === characterId) {
        return actor;
      }
    }
  }
  return undefined;
}

function findOpeningInContext(
  context: Readonly<StudioMentionWorkspaceContext>,
  layerLookup: ReadonlyMap<LayerId, PromptLayerDef>,
  openingId: string,
  layerId?: LayerId,
): LayerOpeningDef | undefined {
  if (layerId !== undefined) {
    const explicit = layerLookup.get(layerId);
    const hit = readOpeningsCapability(explicit?.capabilities).find((o) => o.id === openingId);
    if (hit !== undefined) {
      return hit;
    }
  }
  const activeHit = readOpeningsCapability(context.activeFolded?.capabilities).find(
    (o) => o.id === openingId,
  );
  if (activeHit !== undefined) {
    return activeHit;
  }
  for (const layer of collectDraftFallbackLayers(context)) {
    const hit = readOpeningsCapability(layer.capabilities).find((o) => o.id === openingId);
    if (hit !== undefined) {
      return hit;
    }
  }
  for (const layer of context.catalog) {
    const hit = readOpeningsCapability(layer.capabilities).find((o) => o.id === openingId);
    if (hit !== undefined) {
      return hit;
    }
  }
  return undefined;
}

function findSectionTitleInContext(
  context: Readonly<StudioMentionWorkspaceContext>,
  layerLookup: ReadonlyMap<LayerId, PromptLayerDef>,
  targetId: string,
  layerId?: LayerId,
): string | undefined {
  if (layerId !== undefined) {
    const explicit = layerLookup.get(layerId);
    const patch =
      explicit?.sections !== undefined && Object.hasOwn(explicit.sections, targetId)
        ? explicit.sections[targetId]
        : undefined;
    const explicitTitle = patch?.title?.trim();
    if (explicitTitle) {
      return explicitTitle;
    }
  }
  const foldedHit = context.activeFolded?.sections.find((s) => s.id === targetId);
  const foldedTitle = foldedHit?.title?.trim();
  if (foldedTitle) {
    return foldedTitle;
  }
  for (const layer of collectDraftFallbackLayers(context)) {
    const patch =
      layer.sections !== undefined && Object.hasOwn(layer.sections, targetId)
        ? layer.sections[targetId]
        : undefined;
    const draftTitle = patch?.title?.trim();
    if (draftTitle) {
      return draftTitle;
    }
  }
  for (const layer of context.catalog) {
    const patch =
      layer.sections !== undefined && Object.hasOwn(layer.sections, targetId)
        ? layer.sections[targetId]
        : undefined;
    const catalogTitle = patch?.title?.trim();
    if (catalogTitle) {
      return catalogTitle;
    }
  }
  return undefined;
}

/**
 * Resolves human-friendly display label, optional CAS image/avatar URI, and interactivity
 * metadata for any parsed Studio element mention rendered as a semantic chip in chat messages.
 */
export function resolveMentionChipMeta(
  mention: ParsedStudioElementMention,
  context: Readonly<StudioMentionWorkspaceContext>,
): ResolvedMentionChipMeta {
  const layerLookup = buildLayerLookup(context);

  switch (mention.kind) {
    case 'file': {
      const displayPath =
        mention.moduleId !== undefined
          ? `@modules/${mention.moduleId}/${mention.relPath}`
          : mention.relPath;
      const matchedMedia =
        mention.category === 'media'
          ? context.mediaAssets.find((item) => item.relPath === mention.relPath)
          : undefined;
      const isImage = matchedMedia?.mimeType.startsWith('image/') ?? false;
      return {
        kind: 'file',
        category: mention.category,
        label: displayPath,
        canonical: mention.canonical,
        ...(isImage && matchedMedia !== undefined ? { imageUri: matchedMedia.uri } : {}),
        interactive: true,
      };
    }

    case 'project':
    case 'layer': {
      const title = resolveLayerTitle(mention.layerId, context, layerLookup);
      return {
        kind: mention.kind,
        category: mention.category,
        label: title ?? mention.layerId,
        canonical: mention.canonical,
        interactive: true,
      };
    }

    case 'section': {
      const title = findSectionTitleInContext(
        context,
        layerLookup,
        mention.targetId,
        mention.layerId,
      );
      return {
        kind: 'section',
        category: 'sections',
        label: title ?? mention.targetId,
        canonical: mention.canonical,
        interactive: true,
      };
    }

    case 'trigger':
      return {
        kind: 'trigger',
        category: 'triggers',
        label: mention.targetId,
        canonical: mention.canonical,
        interactive: true,
      };

    case 'state':
      return {
        kind: 'state',
        category: 'state',
        label: mention.fieldPath,
        canonical: mention.canonical,
        interactive: true,
      };

    case 'table':
      return {
        kind: 'table',
        category: 'state',
        label: mention.tableKey,
        canonical: mention.canonical,
        interactive: true,
      };

    case 'script':
      return {
        kind: 'script',
        category: 'scripts',
        label: mention.scriptId,
        canonical: mention.canonical,
        interactive: true,
      };

    case 'ui': {
      const layer = layerLookup.get(mention.layerId);
      const surface =
        layer?.sandboxUi !== undefined && layer.sandboxUi !== null
          ? layer.sandboxUi
          : mention.layerId === context.activeRootDraft?.id
            ? context.activeFolded?.sandboxUi
            : undefined;
      const layerTitle = resolveLayerTitle(mention.layerId, context, layerLookup);
      const label =
        surface?.title !== undefined && surface.title.trim().length > 0
          ? surface.title.trim()
          : (layerTitle ?? mention.layerId);
      return {
        kind: 'ui',
        category: 'scripts',
        label,
        canonical: mention.canonical,
        interactive: true,
      };
    }

    case 'actor': {
      const actor = findActorInContext(context, layerLookup, mention.characterId, mention.layerId);
      return {
        kind: 'actor',
        category: 'capabilities',
        label: actor?.name ?? mention.characterId,
        canonical: mention.canonical,
        ...(actor?.presentation.avatar !== undefined
          ? { imageUri: actor.presentation.avatar }
          : {}),
        interactive: true,
      };
    }

    case 'opening': {
      const opening = findOpeningInContext(
        context,
        layerLookup,
        mention.openingId,
        mention.layerId,
      );
      return {
        kind: 'opening',
        category: 'capabilities',
        label: opening?.title ?? mention.openingId,
        canonical: mention.canonical,
        interactive: true,
      };
    }

    case 'cas': {
      const media = context.mediaAssets.find((item) => item.sha256 === mention.sha256);
      const isImage = media?.mimeType.startsWith('image/') ?? false;
      return {
        kind: 'cas',
        category: 'media',
        label: media?.label ?? mention.sha256.slice(0, 10),
        canonical: mention.canonical,
        ...(isImage && media !== undefined ? { imageUri: media.uri } : {}),
        interactive: false,
      };
    }

    case 'image-model': {
      const matched = context.imageGenConfig?.routes.find(
        (entry) => entry.route.id === mention.routeId,
      );
      const effectiveLabel =
        mention.routeId === AUTO_IMAGE_ROUTE_ID &&
        context.imageGenConfig?.effectiveRouteId !== undefined
          ? context.imageGenConfig.routes.find(
              (entry) => entry.route.id === context.imageGenConfig?.effectiveRouteId,
            )?.route.label
          : undefined;
      return {
        kind: 'image-model',
        category: 'image-models',
        label:
          matched?.route.label ??
          (effectiveLabel !== undefined
            ? `${AUTO_IMAGE_ROUTE_ID} (${effectiveLabel})`
            : mention.routeId),
        canonical: mention.canonical,
        interactive: true,
      };
    }

    default:
      return assertNever(mention);
  }
}
