import { characterIdSchema, jsonObjectSchema } from './ids/schemas.ts';
import {
  type AssetUri,
  type CasSha256,
  type CharacterId,
  compareUtf16,
  DomainError,
  isPlainObject,
  type JsonObject,
  type JsonValue,
  type LayerId,
  parseLayerId,
  type WorkspaceRelPath,
} from './ids.ts';
import { type ImageAspectRatio, imageAspectRatioSchema } from './image-gen.ts';
import {
  type CharacterPresentationDef,
  characterPresentationSchema,
  mergeStateContract,
  narrativeSegmentSchema,
  type StateContractDef,
  type StateContractPatchDef,
} from './manifest.ts';
import type { NarrativeSegment } from './narrative-xml.ts';

/** @deprecated Transitional shim — section ordering now uses 3-tier slot & topological ranks. */
export const DEFAULT_LAYER_SECTION_ORDER = 500;
/** @deprecated Transitional shim — trigger ordering now follows natural stack × card order. */
export const DEFAULT_LAYER_TRIGGER_ORDER = 500;
export const DEFAULT_LAYER_OPENING_ORDER = 500;
export const MAX_LAYER_FOLDER_PATH_LENGTH = 128;
export const MAX_LAYER_TAGS_COUNT = 16;
export const MAX_LAYER_TAG_LENGTH = 32;

export type LayerSectionSlot = 'preamble' | 'body' | 'postamble';
export const DEFAULT_LAYER_SECTION_SLOT: LayerSectionSlot = 'body';

const LEGACY_PREAMBLE_ORDER_MAX = 250;
const LEGACY_POSTAMBLE_ORDER_MIN = 750;
const SECTION_SLOT_SEQUENCE: readonly LayerSectionSlot[] = ['preamble', 'body', 'postamble'];

/**
 * Infers a coarse `LayerSectionSlot` from a deprecated numeric `order` weight:
 * `<= 250` -> `'preamble'`, `>= 750` -> `'postamble'`, otherwise `'body'`.
 */
export function inferSectionSlotFromLegacyOrder(order?: number): LayerSectionSlot {
  if (order !== undefined && Number.isFinite(order)) {
    if (order <= LEGACY_PREAMBLE_ORDER_MAX) {
      return 'preamble';
    }
    if (order >= LEGACY_POSTAMBLE_ORDER_MIN) {
      return 'postamble';
    }
  }
  return DEFAULT_LAYER_SECTION_SLOT;
}

/**
 * Normalizes section anchor or layout-pinning ID lists: trims whitespace, drops empties and
 * optional `selfId`, deduplicates preserving insertion order, and returns `undefined` when empty
 * or `null`/`undefined`.
 */
export function normalizeSectionAnchors(
  raw?: readonly string[] | null,
  selfId?: string,
): readonly string[] | undefined {
  if (raw === undefined || raw === null || raw.length === 0) {
    return undefined;
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const trimmed = item.trim();
    if (trimmed.length === 0 || (selfId !== undefined && trimmed === selfId) || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out.length > 0 ? out : undefined;
}

function hasControlCharacter(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

export const BUILTIN_CAPABILITY_IDS = {
  dramaXml: 'drama-xml',
  mechanics: 'mechanics',
  a2ui: 'a2ui',
  multiActor: 'multi-actor',
  cast: 'cast',
  openings: 'openings',
  imageGen: 'image-gen',
} as const;

export type BuiltinCapabilityId =
  (typeof BUILTIN_CAPABILITY_IDS)[keyof typeof BUILTIN_CAPABILITY_IDS];

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(['__proto__', 'prototype', 'constructor']);

export type LayerKind = 'vlayer' | 'vrecipe';

/** @deprecated Transitional Wave 1 shim — use `LayerKind`, `folder`, and `tags`. */
export type LayerArchetype = 'persona' | 'lore' | 'rules' | 'preset' | 'story' | 'tweak' | 'recipe';

export interface RemoteLayerInputLock {
  readonly url: string;
  readonly sha256?: CasSha256;
}

export interface SandboxMechanicScriptDef {
  readonly id: string;
  readonly description?: string;
  readonly code: string;
}

export type SandboxUiLayoutMode = 'hud' | 'sidebar' | 'stage';

const STAGE_TURNS_REF_PATTERN = /\bturns\b/;
const STAGE_SEND_PROMPT_PATTERN = /\bsendPrompt\b/;

/**
 * Returns `true` iff a custom HTML surface references both narrative turn snapshots (`snap.turns`)
 * and turn submission (`window.Virtualism.sendPrompt`), indicating it embeds its own main dialogue
 * box and can take over 100% of the Story Stage without needing Virtualism's fallback chat column.
 */
export function hasStageNarrativeBridge(html: string): boolean {
  return STAGE_TURNS_REF_PATTERN.test(html) && STAGE_SEND_PROMPT_PATTERN.test(html);
}

export interface SandboxUiSurfaceDef {
  readonly title?: string;
  readonly html: string;
  readonly heightPx?: number;
  /**
   * Presentation mode:
   * - `'stage'`: full-viewport custom interface replacing Virtualism's built-in chat stream & composer
   * - `'sidebar'`: full-height side-docked split panel alongside Virtualism's native chat stream
   * - `'hud'`: compact collapsible top strip pinned above the narrative stream (legacy default when omitted)
   */
  readonly mode?: SandboxUiLayoutMode;
  /** Workspace relative HTML entry file (e.g. `'ui/index.html'`) when compiled from a multi-file `ui/` directory. */
  readonly entryPath?: WorkspaceRelPath;
  /** Maps relative asset paths authored in `ui/` (`../assets/...`, `./assets/...`, `assets/...`) to canonical `AssetUri`s. */
  readonly assetAliases?: Readonly<Record<string, AssetUri>>;
}

export interface SandboxPermissionsDef {
  readonly storage?: boolean;
  readonly net?: readonly string[];
  readonly llm?: boolean;
}

/**
 * Normalizes a slash-delimited virtual folder path (`""` / `"/"` -> `undefined` root).
 * Rejects control characters, `.` / `..` traversal segments, and paths exceeding 128 chars.
 *
 * @throws {DomainError} `INVALID_FOLDER_PATH`
 */
export function normalizeFolderPath(raw?: string): string | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (hasControlCharacter(raw)) {
    throw new DomainError('INVALID_FOLDER_PATH', 'Folder path must not contain control characters');
  }
  const unified = raw.replaceAll('\\', '/').trim();
  if (unified.length === 0) {
    return undefined;
  }

  const rawSegments = unified.split('/');
  const segments: string[] = [];
  for (const seg of rawSegments) {
    const trimmed = seg.trim();
    if (trimmed.length === 0) {
      continue;
    }
    if (trimmed === '.' || trimmed === '..') {
      throw new DomainError(
        'INVALID_FOLDER_PATH',
        `Folder path "${raw}" must not contain "." or ".." segments`,
      );
    }
    segments.push(trimmed);
  }

  if (segments.length === 0) {
    return undefined;
  }

  const normalized = segments.join('/');
  if (normalized.length > MAX_LAYER_FOLDER_PATH_LENGTH) {
    throw new DomainError(
      'INVALID_FOLDER_PATH',
      `Folder path length ${normalized.length} exceeds maximum of ${MAX_LAYER_FOLDER_PATH_LENGTH} characters`,
    );
  }
  return normalized;
}

/**
 * Normalizes layer tags: trims whitespace, strips leading `#`, drops empties,
 * deduplicates preserving insertion order, clamps each tag to 32 chars and at most 16 tags.
 * Returns `undefined` when empty.
 */
export function normalizeLayerTags(raw?: readonly string[]): readonly string[] | undefined {
  if (raw === undefined || raw.length === 0) {
    return undefined;
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of raw) {
    const cleaned = entry.trim().replace(/^#+/, '').trim().slice(0, MAX_LAYER_TAG_LENGTH).trim();
    if (cleaned.length === 0 || seen.has(cleaned)) {
      continue;
    }
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= MAX_LAYER_TAGS_COUNT) {
      break;
    }
  }
  return out.length > 0 ? out : undefined;
}

export type LayerSectionMode = 'replace' | 'append' | 'prepend';

export interface LayerSectionPatch {
  readonly slot?: LayerSectionSlot;
  /** Place this section before the referenced section IDs within the same slot (`null` clears inherited `before`). */
  readonly before?: readonly string[] | null;
  /** Place this section after the referenced section IDs within the same slot (`null` clears inherited `after`). */
  readonly after?: readonly string[] | null;
  /** @deprecated Transitional legacy numeric weight (`<= 250` -> `'preamble'`, `>= 750` -> `'postamble'` when `slot` is omitted). */
  readonly order?: number;
  readonly title?: string;
  readonly mode?: LayerSectionMode;
  readonly content: string;
  /** Optional actor isolation tag: in multi-actor mode, mounted exclusively into that actor's child session. */
  readonly actor?: CharacterId;
}

export interface SecondaryAnchorsDef {
  readonly mode: 'all' | 'none';
  readonly keywords: readonly string[];
}

export interface TriggerLifecycleDef {
  readonly stickyTurns?: number;
  readonly cooldownTurns?: number;
  readonly inclusionGroup?: { readonly group: string; readonly priority: number };
}

export interface LayerTriggerPatch {
  /** @deprecated Transitional legacy numeric weight — triggers now follow natural stack × card order. */
  readonly order?: number;
  readonly content?: string;
  /** Hard boolean state predicate. Vetoed before scoring when false; `null` clears inherited guard. */
  readonly guard?: string | null;
  /** Exact proper-noun / phrase anchors matched deterministically via Aho-Corasick. */
  readonly anchors?: readonly string[];
  readonly secondaryAnchors?: SecondaryAnchorsDef | null;
  /** Natural-language semantic & BM25 trigger cue (`null` clears inherited cue; falls back to `content` when absent). */
  readonly cue?: string | null;
  readonly scanWindowTurns?: number;
  readonly allowRecursion?: boolean;
  readonly lifecycle?: TriggerLifecycleDef | null;
  /** Distinguishes associative lore/memory blocks from pure condition/directive rules in tail XML tags. */
  readonly channel?: 'lore' | 'rule';
  readonly actor?: CharacterId;
}

export interface ResolvedLayerSection {
  readonly id: string;
  readonly slot: LayerSectionSlot;
  readonly before?: readonly string[];
  readonly after?: readonly string[];
  /** Deterministic 0-based compiled rank (`0, 1, 2, ...`) emitted by `foldLayerStack`. */
  readonly order: number;
  readonly title?: string;
  readonly content: string;
  readonly actor?: CharacterId;
}

export interface ResolvedLayerTrigger {
  readonly id: string;
  readonly order: number;
  readonly content: string;
  readonly guard?: string;
  readonly anchors: readonly string[];
  readonly secondaryAnchors?: SecondaryAnchorsDef;
  readonly cue?: string;
  readonly scanWindowTurns?: number;
  readonly allowRecursion?: boolean;
  readonly lifecycle?: TriggerLifecycleDef;
  readonly channel: 'lore' | 'rule';
  readonly actor?: CharacterId;
}

export type CapabilityConfigValue = boolean | JsonObject;

export interface CastActorProfile {
  readonly id: CharacterId;
  readonly name: string;
  readonly aliases?: readonly string[];
  readonly presentation: CharacterPresentationDef;
}

export interface PlayerPersonaDef {
  readonly name: string;
  readonly description?: string;
}

export interface CastCapabilityData {
  readonly actors: Readonly<Record<CharacterId, CastActorProfile>>;
  readonly playerPersona?: PlayerPersonaDef;
}

export interface LayerOpeningDef {
  readonly id: string;
  readonly order?: number;
  readonly title: string;
  readonly segments: readonly NarrativeSegment[];
  readonly stateOverrides?: JsonObject;
}

export interface OpeningsCapabilityConfig {
  readonly items?: Readonly<Record<string, LayerOpeningDef | null>>;
}

export interface PromptLayerDef {
  readonly id: LayerId;
  readonly version: string;
  readonly title: string;
  readonly summary?: string;
  readonly kind?: LayerKind;
  /**
   * Optional owning project (`vrecipe`) ID. When omitted, the layer is a top-level workspace
   * entity (either a playable Project or a Shared Public Library module). When set, the layer
   * is a Project-Local Layer scoped to that owning project.
   */
  readonly ownerProjectId?: LayerId;
  readonly folder?: string;
  readonly tags?: readonly string[];
  /** @deprecated Transitional Wave 1 shim — use `kind`, `folder`, and `tags`. */
  readonly archetype?: LayerArchetype;
  /** @deprecated Transitional Wave 1 shim — use `kind: 'vrecipe' | 'vlayer'`. */
  readonly playable?: boolean;
  readonly includes?: readonly LayerId[];
  readonly remoteInputs?: Readonly<Record<LayerId, RemoteLayerInputLock>>;
  /** Optional Tier-3 project-level section layout pinning (`null` clears inherited `sectionOrder`). */
  readonly sectionOrder?: readonly string[] | null;
  readonly sections?: Readonly<Record<string, LayerSectionPatch | null>>;
  readonly triggers?: Readonly<Record<string, LayerTriggerPatch | null>>;
  readonly state?: StateContractPatchDef;
  readonly capabilities?: Readonly<Record<string, CapabilityConfigValue | null>>;
  readonly tables?: Readonly<Record<string, JsonObject | null>>;
  readonly scripts?: Readonly<Record<string, SandboxMechanicScriptDef | null>>;
  readonly sandboxUi?: SandboxUiSurfaceDef | null;
  readonly permissions?: SandboxPermissionsDef | null;
}

export type LayerProvenanceAction =
  | 'insert'
  | 'replace'
  | 'append'
  | 'prepend'
  | 'patch'
  | 'remove';

export interface LayerProvenanceStep {
  readonly layerId: LayerId;
  readonly action: LayerProvenanceAction;
}

export interface LayerProvenanceEntry {
  readonly key: string;
  readonly originLayerId: LayerId;
  readonly winningLayerId: LayerId;
  readonly active: boolean;
  readonly steps: readonly LayerProvenanceStep[];
}

export interface LayerProvenanceReport {
  readonly sections: Readonly<Record<string, LayerProvenanceEntry>>;
  readonly triggers: Readonly<Record<string, LayerProvenanceEntry>>;
  readonly stateFields: Readonly<Record<string, LayerProvenanceEntry>>;
  readonly capabilities: Readonly<Record<string, LayerProvenanceEntry>>;
  readonly tables?: Readonly<Record<string, LayerProvenanceEntry>>;
  readonly scripts?: Readonly<Record<string, LayerProvenanceEntry>>;
}

export const VIRTUALISM_CORE_TOOL_NAMES = [
  'commit_turn_effects',
  'render_a2ui',
  'resolve_mechanic',
  'generate_image',
] as const;

export type VirtualismCoreToolName = (typeof VIRTUALISM_CORE_TOOL_NAMES)[number];

export const DEFAULT_IMAGE_GEN_MAX_PER_TURN = 2;
export const MIN_IMAGE_GEN_MAX_PER_TURN = 1;
export const MAX_IMAGE_GEN_MAX_PER_TURN = 8;

export interface ImageGenCapabilityConfig {
  readonly enabled: boolean;
  readonly stylePrompt?: string;
  readonly defaultAspectRatio?: ImageAspectRatio;
  readonly maxImagesPerTurn: number;
  readonly routeId?: string;
}

export interface ComputeEmergentCoreToolsOptions {
  readonly hasStateTracking: boolean;
  readonly capabilities?: Readonly<Record<string, CapabilityConfigValue | null>>;
  readonly hasScripts?: boolean;
}

export interface FoldedLayerComposition {
  readonly layerOrder: readonly LayerId[];
  /** Active Tier-3 project-level section pinning order (omitted when unset or empty). */
  readonly sectionOrder?: readonly string[];
  readonly sections: readonly ResolvedLayerSection[];
  readonly triggers: readonly ResolvedLayerTrigger[];
  /** Undefined when no layer contributes any active state fields or non-empty initial values. */
  readonly stateContract?: StateContractDef;
  readonly initialWorldState: JsonObject;
  readonly hasStateTracking: boolean;
  readonly capabilities: Readonly<Record<string, true | JsonObject>>;
  /** Homomorphically folded Tier-1 structured lookup tables (excluded from Tier 0 prompt). */
  readonly tables: Readonly<Record<string, JsonObject>>;
  /** Dictionary-folded Tier-1 sandbox mechanic scripts callable via `resolve_mechanic`. */
  readonly scripts: Readonly<Record<string, SandboxMechanicScriptDef>>;
  /** Last-Write-Wins sandbox HTML UI surface (`null` masks inherited surface). */
  readonly sandboxUi?: SandboxUiSurfaceDef;
  /** Folded sandbox capability declarations (`storage`, `net`, `llm`). */
  readonly permissions?: SandboxPermissionsDef;
  /** Core tools emerging strictly from active capabilities, state contract, and sandbox scripts. */
  readonly activeToolNames: readonly VirtualismCoreToolName[];
  readonly provenance: LayerProvenanceReport;
}

export interface LayerPrimitiveCounts {
  readonly sectionsUpsert: number;
  readonly sectionsRemove: number;
  readonly triggersUpsert: number;
  readonly triggersRemove: number;
  readonly stateFields: number;
  readonly capabilitiesEnable: number;
  readonly capabilitiesDisable: number;
  readonly includes: number;
  readonly tablesUpsert: number;
  readonly tablesRemove: number;
  readonly scriptsUpsert: number;
  readonly scriptsRemove: number;
}

export interface LayerPrimitiveInspection {
  readonly hasSections: boolean;
  readonly hasTriggers: boolean;
  readonly hasState: boolean;
  readonly hasCapabilities: boolean;
  readonly hasIncludes: boolean;
  readonly hasTables: boolean;
  readonly hasScripts: boolean;
  readonly hasSandboxUi: boolean;
  readonly counts: LayerPrimitiveCounts;
}

/**
 * Returns the unit element `Id` of the Layer Monoid `(PromptLayerDef, ∘, Id)`:
 * 0 sections, 0 triggers, 0 state fields, 0 capabilities -> pure natural LLM chat.
 */
export function createIdentityLayer(id: LayerId = parseLayerId('identity')): PromptLayerDef {
  return {
    id,
    version: '1.0.0',
    title: 'Identity Layer',
  };
}

/**
 * Expands `entryIds` across `includes` edges via deterministic Post-Order DFS with
 * first-visit deduplication. Dependencies always precede dependents, while sibling
 * order follows explicit list position (zero cross-package magic priority numbers).
 *
 * @throws {DomainError} `LAYER_NOT_FOUND` when any referenced layer is missing.
 * @throws {DomainError} `LAYER_INCLUDE_CYCLE` when an `includes` cycle is detected.
 */
export function linearizeLayerIncludes(
  entryIds: readonly LayerId[],
  lookup: (id: LayerId) => PromptLayerDef | undefined,
): readonly PromptLayerDef[] {
  const visited = new Set<LayerId>();
  const visiting = new Set<LayerId>();
  const stackTrace: LayerId[] = [];
  const ordered: PromptLayerDef[] = [];

  function visit(id: LayerId): void {
    if (visited.has(id)) {
      return;
    }
    if (visiting.has(id)) {
      const cycleStart = stackTrace.indexOf(id);
      const chain = [...stackTrace.slice(Math.max(0, cycleStart)), id].join(' -> ');
      throw new DomainError('LAYER_INCLUDE_CYCLE', `Layer includes cycle detected: ${chain}`);
    }

    const layer = lookup(id);
    if (layer === undefined) {
      throw new DomainError('LAYER_NOT_FOUND', `Referenced layer "${id}" was not found`);
    }

    visiting.add(id);
    stackTrace.push(id);
    for (const depId of layer.includes ?? []) {
      visit(depId);
    }
    stackTrace.pop();
    visiting.delete(id);

    visited.add(id);
    ordered.push(layer);
  }

  for (const rootId of entryIds) {
    visit(rootId);
  }

  return ordered;
}

function recordProvenance(
  table: Record<string, LayerProvenanceEntry>,
  key: string,
  layerId: LayerId,
  action: LayerProvenanceAction,
  active: boolean,
): void {
  const prev = table[key];
  if (prev === undefined) {
    table[key] = {
      key,
      originLayerId: layerId,
      winningLayerId: layerId,
      active,
      steps: [{ layerId, action }],
    };
    return;
  }
  table[key] = {
    key,
    originLayerId: prev.originLayerId,
    winningLayerId: layerId,
    active,
    steps: [...prev.steps, { layerId, action }],
  };
}

/**
 * Pure RFC 7396 recursive JSON Merge Patch for domain-agnostic capability config folding:
 * `null` property values delete nested keys; plain objects merge recursively; arrays and
 * primitives replace atomically.
 */
function mergeJsonMergePatch(
  target: Readonly<JsonObject>,
  patch: Readonly<JsonObject>,
): JsonObject {
  const next: Record<string, JsonValue> = {};
  for (const [k, v] of Object.entries(target)) {
    if (!FORBIDDEN_KEYS.has(k) && Object.hasOwn(target, k)) {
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
      const prevVal = next[k];
      const baseObj: JsonObject = isPlainObject(prevVal) ? (prevVal as JsonObject) : {};
      next[k] = mergeJsonMergePatch(baseObj, v as JsonObject);
    } else {
      next[k] = v;
    }
  }
  return next;
}

function normalizePermissionHost(raw: string): string | undefined {
  const normalized = raw.trim().toLowerCase();
  return normalized.length > 0 ? normalized : undefined;
}

interface AccumulatedSection {
  readonly id: string;
  readonly slot: LayerSectionSlot;
  readonly before?: readonly string[];
  readonly after?: readonly string[];
  readonly title?: string;
  readonly content: string;
  readonly actor?: CharacterId;
  readonly naturalIndex: number;
}

interface AccumulatedTrigger {
  readonly id: string;
  readonly content: string;
  readonly guard?: string;
  readonly anchors: readonly string[];
  readonly secondaryAnchors?: SecondaryAnchorsDef;
  readonly cue?: string;
  readonly scanWindowTurns?: number;
  readonly allowRecursion?: boolean;
  readonly lifecycle?: TriggerLifecycleDef;
  readonly channel: 'lore' | 'rule';
  readonly actor?: CharacterId;
  readonly naturalIndex: number;
}

/**
 * Deterministic within-slot topological sort (Kahn's algorithm) ordered by `naturalIndex`
 * among ready nodes, with total cycle breaking by smallest `naturalIndex`.
 */
function toposortSlotSections(
  entries: readonly AccumulatedSection[],
): readonly AccumulatedSection[] {
  if (entries.length <= 1) {
    return entries;
  }

  const byId = new Map<string, AccumulatedSection>();
  const adj = new Map<string, Set<string>>();
  const inDegree = new Map<string, number>();

  for (const entry of entries) {
    byId.set(entry.id, entry);
    adj.set(entry.id, new Set());
    inDegree.set(entry.id, 0);
  }

  const addEdge = (fromId: string, toId: string): void => {
    if (fromId === toId || !byId.has(fromId) || !byId.has(toId)) {
      return;
    }
    const neighbors = adj.get(fromId);
    if (neighbors === undefined || neighbors.has(toId)) {
      return;
    }
    neighbors.add(toId);
    inDegree.set(toId, (inDegree.get(toId) ?? 0) + 1);
  };

  for (const section of entries) {
    if (section.before !== undefined) {
      for (const targetId of section.before) {
        addEdge(section.id, targetId);
      }
    }
    if (section.after !== undefined) {
      for (const predecessorId of section.after) {
        addEdge(predecessorId, section.id);
      }
    }
  }

  const remaining = new Set<string>(byId.keys());
  const sorted: AccumulatedSection[] = [];

  while (remaining.size > 0) {
    let bestZero: AccumulatedSection | undefined;
    let bestFallback: AccumulatedSection | undefined;

    for (const id of remaining) {
      const entry = byId.get(id);
      if (entry === undefined) {
        continue;
      }
      if (bestFallback === undefined || entry.naturalIndex < bestFallback.naturalIndex) {
        bestFallback = entry;
      }
      if (
        (inDegree.get(id) ?? 0) === 0 &&
        (bestZero === undefined || entry.naturalIndex < bestZero.naturalIndex)
      ) {
        bestZero = entry;
      }
    }

    const chosen = bestZero ?? bestFallback;
    if (chosen === undefined) {
      break;
    }

    sorted.push(chosen);
    remaining.delete(chosen.id);

    const neighbors = adj.get(chosen.id);
    if (neighbors !== undefined) {
      for (const neighborId of neighbors) {
        if (remaining.has(neighborId)) {
          inDegree.set(neighborId, Math.max(0, (inDegree.get(neighborId) ?? 0) - 1));
        }
      }
    }
  }

  return sorted;
}

function compileOrderedSections(
  sections: Iterable<AccumulatedSection>,
  activeSectionOrder: readonly string[] | undefined,
): readonly ResolvedLayerSection[] {
  const buckets: Record<LayerSectionSlot, AccumulatedSection[]> = {
    preamble: [],
    body: [],
    postamble: [],
  };
  for (const sec of sections) {
    buckets[sec.slot].push(sec);
  }

  const tier2Ordered: AccumulatedSection[] = [];
  for (const slot of SECTION_SLOT_SEQUENCE) {
    const slotEntries = buckets[slot];
    slotEntries.sort((a, b) => a.naturalIndex - b.naturalIndex);
    tier2Ordered.push(...toposortSlotSections(slotEntries));
  }

  let finalOrdered: readonly AccumulatedSection[] = tier2Ordered;
  if (activeSectionOrder !== undefined && activeSectionOrder.length > 0) {
    const byId = new Map<string, AccumulatedSection>();
    for (const sec of tier2Ordered) {
      byId.set(sec.id, sec);
    }
    const emitted = new Set<string>();
    const pinnedFirst: AccumulatedSection[] = [];

    for (const pinnedId of activeSectionOrder) {
      const sec = byId.get(pinnedId);
      if (sec !== undefined && !emitted.has(pinnedId)) {
        emitted.add(pinnedId);
        pinnedFirst.push(sec);
      }
    }
    for (const sec of tier2Ordered) {
      if (!emitted.has(sec.id)) {
        pinnedFirst.push(sec);
      }
    }
    finalOrdered = pinnedFirst;
  }

  return finalOrdered.map((sec, index) => ({
    id: sec.id,
    slot: sec.slot,
    ...(sec.before !== undefined ? { before: sec.before } : {}),
    ...(sec.after !== undefined ? { after: sec.after } : {}),
    order: index,
    ...(sec.title !== undefined ? { title: sec.title } : {}),
    content: sec.content,
    ...(sec.actor !== undefined ? { actor: sec.actor } : {}),
  }));
}

/**
 * Folds an ordered bottom-to-top stack `[L_1, ..., L_n]` under the Layer Monoid algebra
 * (`sections`, `triggers`, `state`, `capabilities`, plus Tier-1 sandbox primitives `tables`,
 * `scripts`, `sandboxUi`, and `permissions`), tracking per-item provenance lineage and deriving
 * emergent tool requirements.
 */
export function foldLayerStack(orderedLayers: readonly PromptLayerDef[]): FoldedLayerComposition {
  const sectionMap = new Map<string, AccumulatedSection>();
  const triggerMap = new Map<string, AccumulatedTrigger>();
  const activeCaps: Record<string, true | JsonObject> = {};
  const activeTables: Record<string, JsonObject> = {};
  const activeScripts: Record<string, SandboxMechanicScriptDef> = {};

  let nextSectionNaturalIndex = 0;
  let nextTriggerNaturalIndex = 0;
  let activeSectionOrder: readonly string[] | undefined;

  let stateAcc: StateContractDef | undefined;
  let activeSandboxUi: SandboxUiSurfaceDef | undefined;
  let permStorage: boolean | undefined;
  let permLlm: boolean | undefined;
  let permNetSet: Set<string> | undefined;

  const sectionProv: Record<string, LayerProvenanceEntry> = {};
  const triggerProv: Record<string, LayerProvenanceEntry> = {};
  const stateFieldProv: Record<string, LayerProvenanceEntry> = {};
  const capProv: Record<string, LayerProvenanceEntry> = {};
  const tableProv: Record<string, LayerProvenanceEntry> = {};
  const scriptProv: Record<string, LayerProvenanceEntry> = {};

  for (const layer of orderedLayers) {
    // 0. Fold Tier-3 project-level section layout pinning (`null` clears inherited pinning)
    if (layer.sectionOrder !== undefined) {
      activeSectionOrder =
        layer.sectionOrder === null ? undefined : normalizeSectionAnchors(layer.sectionOrder);
    }

    // 1. Fold static prefix sections (preserving naturalIndex on in-place overrides)
    if (layer.sections !== undefined) {
      for (const [secId, patch] of Object.entries(layer.sections)) {
        if (FORBIDDEN_KEYS.has(secId) || !Object.hasOwn(layer.sections, secId)) {
          continue;
        }
        if (patch === null) {
          sectionMap.delete(secId);
          recordProvenance(sectionProv, secId, layer.id, 'remove', false);
          continue;
        }
        const existing = sectionMap.get(secId);
        const mode: LayerSectionMode = patch.mode ?? 'replace';
        let nextContent = patch.content;
        let provAction: LayerProvenanceAction = existing === undefined ? 'insert' : 'replace';

        if (existing !== undefined) {
          if (mode === 'append') {
            nextContent =
              existing.content.length > 0 && patch.content.length > 0
                ? `${existing.content}\n${patch.content}`
                : `${existing.content}${patch.content}`;
            provAction = 'append';
          } else if (mode === 'prepend') {
            nextContent =
              patch.content.length > 0 && existing.content.length > 0
                ? `${patch.content}\n${existing.content}`
                : `${patch.content}${existing.content}`;
            provAction = 'prepend';
          }
        }

        const naturalIndex =
          existing !== undefined ? existing.naturalIndex : nextSectionNaturalIndex++;
        const nextSlot: LayerSectionSlot =
          patch.slot !== undefined
            ? patch.slot
            : patch.order !== undefined
              ? inferSectionSlotFromLegacyOrder(patch.order)
              : existing !== undefined
                ? existing.slot
                : DEFAULT_LAYER_SECTION_SLOT;
        const nextBefore =
          patch.before === null
            ? undefined
            : patch.before !== undefined
              ? normalizeSectionAnchors(patch.before, secId)
              : existing?.before;
        const nextAfter =
          patch.after === null
            ? undefined
            : patch.after !== undefined
              ? normalizeSectionAnchors(patch.after, secId)
              : existing?.after;
        const nextTitle = patch.title ?? existing?.title;
        const nextActor = patch.actor ?? existing?.actor;

        sectionMap.set(secId, {
          id: secId,
          slot: nextSlot,
          ...(nextBefore !== undefined ? { before: nextBefore } : {}),
          ...(nextAfter !== undefined ? { after: nextAfter } : {}),
          ...(nextTitle !== undefined ? { title: nextTitle } : {}),
          content: nextContent,
          ...(nextActor !== undefined ? { actor: nextActor } : {}),
          naturalIndex,
        });
        recordProvenance(sectionProv, secId, layer.id, provAction, true);
      }
    }

    // 2. Fold ephemeral triggers (associative lore/memories + predicate rules/traits)
    if (layer.triggers !== undefined) {
      for (const [trigId, patch] of Object.entries(layer.triggers)) {
        if (FORBIDDEN_KEYS.has(trigId) || !Object.hasOwn(layer.triggers, trigId)) {
          continue;
        }
        if (patch === null) {
          triggerMap.delete(trigId);
          recordProvenance(triggerProv, trigId, layer.id, 'remove', false);
          continue;
        }
        const existing = triggerMap.get(trigId);
        const naturalIndex =
          existing !== undefined ? existing.naturalIndex : nextTriggerNaturalIndex++;
        const nextContent = patch.content ?? existing?.content ?? '';
        const nextGuard = patch.guard === null ? undefined : (patch.guard ?? existing?.guard);
        const nextAnchors = patch.anchors ?? existing?.anchors ?? [];
        const nextSecondary =
          patch.secondaryAnchors === null
            ? undefined
            : (patch.secondaryAnchors ?? existing?.secondaryAnchors);
        const nextCue = patch.cue === null ? undefined : (patch.cue ?? existing?.cue);
        const nextScanWindow = patch.scanWindowTurns ?? existing?.scanWindowTurns;
        const nextRecursion = patch.allowRecursion ?? existing?.allowRecursion;
        const nextLifecycle =
          patch.lifecycle === null ? undefined : (patch.lifecycle ?? existing?.lifecycle);
        const nextActor = patch.actor ?? existing?.actor;
        const inferredChannel: 'lore' | 'rule' =
          patch.channel ??
          existing?.channel ??
          (nextAnchors.length === 0 && nextCue === undefined && nextGuard !== undefined
            ? 'rule'
            : 'lore');

        triggerMap.set(trigId, {
          id: trigId,
          content: nextContent,
          ...(nextGuard !== undefined ? { guard: nextGuard } : {}),
          anchors: nextAnchors,
          ...(nextSecondary !== undefined ? { secondaryAnchors: nextSecondary } : {}),
          ...(nextCue !== undefined ? { cue: nextCue } : {}),
          ...(nextScanWindow !== undefined ? { scanWindowTurns: nextScanWindow } : {}),
          ...(nextRecursion !== undefined ? { allowRecursion: nextRecursion } : {}),
          ...(nextLifecycle !== undefined ? { lifecycle: nextLifecycle } : {}),
          channel: inferredChannel,
          ...(nextActor !== undefined ? { actor: nextActor } : {}),
          naturalIndex,
        });
        recordProvenance(
          triggerProv,
          trigId,
          layer.id,
          existing === undefined ? 'insert' : 'patch',
          true,
        );
      }
    }

    // 3. Fold homomorphic state contract & initial state
    if (layer.state !== undefined) {
      const touchedStateKeys = new Set<string>();
      if (layer.state.fieldsPatch !== undefined) {
        for (const [fieldKey, fieldVal] of Object.entries(layer.state.fieldsPatch)) {
          if (FORBIDDEN_KEYS.has(fieldKey) || !Object.hasOwn(layer.state.fieldsPatch, fieldKey)) {
            continue;
          }
          touchedStateKeys.add(fieldKey);
          if (fieldVal === null) {
            recordProvenance(stateFieldProv, fieldKey, layer.id, 'remove', false);
          } else {
            const existed =
              stateAcc !== undefined &&
              (Object.hasOwn(stateAcc.fields, fieldKey) ||
                Object.hasOwn(stateAcc.initialState, fieldKey));
            recordProvenance(
              stateFieldProv,
              fieldKey,
              layer.id,
              existed ? 'replace' : 'insert',
              true,
            );
          }
        }
      }
      if (layer.state.initialStateMerge !== undefined) {
        for (const [stateKey, stateVal] of Object.entries(layer.state.initialStateMerge)) {
          if (
            FORBIDDEN_KEYS.has(stateKey) ||
            !Object.hasOwn(layer.state.initialStateMerge, stateKey) ||
            touchedStateKeys.has(stateKey)
          ) {
            continue;
          }
          const hasSchema = stateAcc !== undefined && Object.hasOwn(stateAcc.fields, stateKey);
          const hasInitial =
            stateAcc !== undefined && Object.hasOwn(stateAcc.initialState, stateKey);
          if (stateVal === null) {
            recordProvenance(
              stateFieldProv,
              stateKey,
              layer.id,
              hasSchema ? 'patch' : 'remove',
              hasSchema,
            );
          } else {
            recordProvenance(
              stateFieldProv,
              stateKey,
              layer.id,
              hasSchema || hasInitial ? 'patch' : 'insert',
              true,
            );
          }
        }
      }
      stateAcc = mergeStateContract(stateAcc, layer.state);
    }

    // 4. Universal homomorphic RFC-7396 capability folding
    if (layer.capabilities !== undefined) {
      for (const [capId, capVal] of Object.entries(layer.capabilities)) {
        if (FORBIDDEN_KEYS.has(capId) || !Object.hasOwn(layer.capabilities, capId)) {
          continue;
        }
        if (capVal === false || capVal === null) {
          delete activeCaps[capId];
          recordProvenance(capProv, capId, layer.id, 'remove', false);
          continue;
        }
        const prev = activeCaps[capId];
        if (capVal === true) {
          activeCaps[capId] = isPlainObject(prev) ? prev : true;
          recordProvenance(
            capProv,
            capId,
            layer.id,
            prev === undefined ? 'insert' : 'replace',
            true,
          );
        } else if (isPlainObject(capVal)) {
          const baseObj: JsonObject = isPlainObject(prev) ? prev : {};
          activeCaps[capId] = mergeJsonMergePatch(baseObj, capVal);
          recordProvenance(capProv, capId, layer.id, prev === undefined ? 'insert' : 'patch', true);
        }
      }
    }

    // 5. Fold Tier-1 structured tables (RFC 7396 recursive merge + null tombstone)
    if (layer.tables !== undefined) {
      for (const [tableId, tableVal] of Object.entries(layer.tables)) {
        if (FORBIDDEN_KEYS.has(tableId) || !Object.hasOwn(layer.tables, tableId)) {
          continue;
        }
        if (tableVal === null) {
          delete activeTables[tableId];
          recordProvenance(tableProv, tableId, layer.id, 'remove', false);
          continue;
        }
        if (isPlainObject(tableVal)) {
          const prev = activeTables[tableId];
          activeTables[tableId] = mergeJsonMergePatch(prev ?? {}, tableVal);
          recordProvenance(
            tableProv,
            tableId,
            layer.id,
            prev === undefined ? 'insert' : 'patch',
            true,
          );
        }
      }
    }

    // 6. Fold Tier-1 sandbox mechanic scripts (dictionary upsert / null delete)
    if (layer.scripts !== undefined) {
      for (const [scriptKey, scriptDef] of Object.entries(layer.scripts)) {
        if (FORBIDDEN_KEYS.has(scriptKey) || !Object.hasOwn(layer.scripts, scriptKey)) {
          continue;
        }
        if (scriptDef === null) {
          delete activeScripts[scriptKey];
          recordProvenance(scriptProv, scriptKey, layer.id, 'remove', false);
          continue;
        }
        const existed = Object.hasOwn(activeScripts, scriptKey);
        activeScripts[scriptKey] = scriptDef;
        recordProvenance(scriptProv, scriptKey, layer.id, existed ? 'replace' : 'insert', true);
      }
    }

    // 7. Fold Tier-1 sandbox UI surface (Last-Write-Wins; null masks inherited UI)
    if (layer.sandboxUi !== undefined) {
      activeSandboxUi = layer.sandboxUi === null ? undefined : layer.sandboxUi;
    }

    // 8. Fold Tier-1 sandbox permissions (null clears inherited; flags override; net unions)
    if (layer.permissions !== undefined) {
      if (layer.permissions === null) {
        permStorage = undefined;
        permLlm = undefined;
        permNetSet = undefined;
      } else {
        if (typeof layer.permissions.storage === 'boolean') {
          permStorage = layer.permissions.storage;
        }
        if (typeof layer.permissions.llm === 'boolean') {
          permLlm = layer.permissions.llm;
        }
        if (layer.permissions.net !== undefined) {
          if (permNetSet === undefined) {
            permNetSet = new Set<string>();
          }
          for (const rawHost of layer.permissions.net) {
            const host = normalizePermissionHost(rawHost);
            if (host !== undefined) {
              permNetSet.add(host);
            }
          }
        }
      }
    }
  }

  const sortedSections = compileOrderedSections(sectionMap.values(), activeSectionOrder);

  const sortedTriggers: readonly ResolvedLayerTrigger[] = [...triggerMap.values()]
    .filter((t) => t.content.length > 0)
    .sort((a, b) => a.naturalIndex - b.naturalIndex)
    .map((t, index) => ({
      id: t.id,
      order: index,
      content: t.content,
      ...(t.guard !== undefined ? { guard: t.guard } : {}),
      anchors: t.anchors,
      ...(t.secondaryAnchors !== undefined ? { secondaryAnchors: t.secondaryAnchors } : {}),
      ...(t.cue !== undefined ? { cue: t.cue } : {}),
      ...(t.scanWindowTurns !== undefined ? { scanWindowTurns: t.scanWindowTurns } : {}),
      ...(t.allowRecursion !== undefined ? { allowRecursion: t.allowRecursion } : {}),
      ...(t.lifecycle !== undefined ? { lifecycle: t.lifecycle } : {}),
      channel: t.channel,
      ...(t.actor !== undefined ? { actor: t.actor } : {}),
    }));

  const hasNonEmptyState =
    stateAcc !== undefined &&
    (Object.keys(stateAcc.fields).length > 0 || Object.keys(stateAcc.initialState).length > 0);
  const resolvedStateContract = hasNonEmptyState ? stateAcc : undefined;
  const initialWorldState: JsonObject = resolvedStateContract?.initialState ?? {};

  const resolvedPermissions: SandboxPermissionsDef | undefined =
    permStorage !== undefined || permLlm !== undefined || permNetSet !== undefined
      ? {
          ...(permStorage !== undefined ? { storage: permStorage } : {}),
          ...(permNetSet !== undefined ? { net: [...permNetSet] } : {}),
          ...(permLlm !== undefined ? { llm: permLlm } : {}),
        }
      : undefined;

  // Emergent orthogonal tool scoping:
  // - `commit_turn_effects` emerges strictly from non-empty world state tracking
  // - `render_a2ui` emerges strictly from `a2ui` capability
  // - `resolve_mechanic` emerges from `mechanics` capability OR any active Tier-1 sandbox script
  // - `generate_image` emerges strictly from `image-gen` capability
  // (`cast` and `openings` capabilities never inject LLM tools.)
  const activeToolNames = computeEmergentCoreTools({
    hasStateTracking: hasNonEmptyState,
    capabilities: activeCaps,
    hasScripts: Object.keys(activeScripts).length > 0,
  });

  return {
    layerOrder: orderedLayers.map((l) => l.id),
    ...(activeSectionOrder !== undefined ? { sectionOrder: activeSectionOrder } : {}),
    sections: sortedSections,
    triggers: sortedTriggers,
    ...(resolvedStateContract !== undefined ? { stateContract: resolvedStateContract } : {}),
    initialWorldState,
    hasStateTracking: hasNonEmptyState,
    capabilities: activeCaps,
    tables: activeTables,
    scripts: activeScripts,
    ...(activeSandboxUi !== undefined ? { sandboxUi: activeSandboxUi } : {}),
    ...(resolvedPermissions !== undefined ? { permissions: resolvedPermissions } : {}),
    activeToolNames,
    provenance: {
      sections: sectionProv,
      triggers: triggerProv,
      stateFields: stateFieldProv,
      capabilities: capProv,
      ...(Object.keys(tableProv).length > 0 ? { tables: tableProv } : {}),
      ...(Object.keys(scriptProv).length > 0 ? { scripts: scriptProv } : {}),
    },
  };
}

// ---------------------------------------------------------------------------
// Typed Capability Readers & Geometric Primitive Inspection Helpers
// ---------------------------------------------------------------------------

/**
 * Extracts validated `actors` and optional `playerPersona` from `capabilities['cast']`.
 * Tolerates partial/unfolded patch objects by ignoring incomplete entries safely.
 */
export function readCastCapability(
  capabilities?: Readonly<Record<string, CapabilityConfigValue | null>>,
): CastCapabilityData {
  const rawCast = capabilities?.[BUILTIN_CAPABILITY_IDS.cast];
  if (!isPlainObject(rawCast)) {
    return { actors: {} };
  }

  const actors: Record<CharacterId, CastActorProfile> = {};
  const rawActors = rawCast['actors'];
  if (isPlainObject(rawActors)) {
    for (const [rawKey, rawVal] of Object.entries(rawActors)) {
      if (
        FORBIDDEN_KEYS.has(rawKey) ||
        !Object.hasOwn(rawActors, rawKey) ||
        !isPlainObject(rawVal)
      ) {
        continue;
      }
      const rawId = rawVal['id'] !== undefined ? rawVal['id'] : rawKey;
      const idRes = characterIdSchema.safeParse(rawId);
      const nameVal = rawVal['name'];
      if (!idRes.success || typeof nameVal !== 'string' || nameVal.trim().length === 0) {
        continue;
      }

      let aliases: readonly string[] | undefined;
      if (Array.isArray(rawVal['aliases'])) {
        const filtered = rawVal['aliases'].filter(
          (item): item is string => typeof item === 'string' && item.length > 0,
        );
        aliases = filtered;
      }

      const rawPres = rawVal['presentation'];
      const presRes =
        rawPres === undefined
          ? { success: true as const, data: {} as CharacterPresentationDef }
          : characterPresentationSchema.safeParse(rawPres);
      if (!presRes.success) {
        continue;
      }

      actors[idRes.data] = {
        id: idRes.data,
        name: nameVal,
        ...(aliases !== undefined ? { aliases } : {}),
        presentation: presRes.data,
      };
    }
  }

  let playerPersona: PlayerPersonaDef | undefined;
  const rawPersona = rawCast['playerPersona'];
  if (isPlainObject(rawPersona)) {
    const nameVal = rawPersona['name'];
    if (typeof nameVal === 'string' && nameVal.trim().length > 0) {
      const descVal = rawPersona['description'];
      playerPersona = {
        name: nameVal,
        ...(typeof descVal === 'string' ? { description: descVal } : {}),
      };
    }
  }

  return {
    actors,
    ...(playerPersona !== undefined ? { playerPersona } : {}),
  };
}

/**
 * Extracts validated `LayerOpeningDef[]` from `capabilities['openings'].items`,
 * deterministically ordered by `(order ?? 500) ASC, compareUtf16(a.id, b.id) ASC`.
 */
export function readOpeningsCapability(
  capabilities?: Readonly<Record<string, CapabilityConfigValue | null>>,
): readonly LayerOpeningDef[] {
  const rawOpenings = capabilities?.[BUILTIN_CAPABILITY_IDS.openings];
  if (!isPlainObject(rawOpenings)) {
    return [];
  }
  const rawItems = rawOpenings['items'];
  if (!isPlainObject(rawItems)) {
    return [];
  }

  const parsed: LayerOpeningDef[] = [];
  for (const [rawKey, rawVal] of Object.entries(rawItems)) {
    if (FORBIDDEN_KEYS.has(rawKey) || !Object.hasOwn(rawItems, rawKey) || !isPlainObject(rawVal)) {
      continue;
    }
    const rawId = rawVal['id'] !== undefined ? rawVal['id'] : rawKey;
    const rawTitle = rawVal['title'];
    const rawSegments = rawVal['segments'];
    if (
      typeof rawId !== 'string' ||
      rawId.trim().length === 0 ||
      typeof rawTitle !== 'string' ||
      rawTitle.trim().length === 0 ||
      !Array.isArray(rawSegments)
    ) {
      continue;
    }

    const segments: NarrativeSegment[] = [];
    let validSegments = true;
    for (const seg of rawSegments) {
      const segRes = narrativeSegmentSchema.safeParse(seg);
      if (!segRes.success) {
        validSegments = false;
        break;
      }
      segments.push(segRes.data);
    }
    if (!validSegments) {
      continue;
    }

    const rawOrder = rawVal['order'];
    const order = typeof rawOrder === 'number' && Number.isFinite(rawOrder) ? rawOrder : undefined;

    let stateOverrides: JsonObject | undefined;
    if (rawVal['stateOverrides'] !== undefined) {
      const stateRes = jsonObjectSchema.safeParse(rawVal['stateOverrides']);
      if (!stateRes.success) {
        continue;
      }
      stateOverrides = stateRes.data;
    }

    parsed.push({
      id: rawId,
      ...(order !== undefined ? { order } : {}),
      title: rawTitle,
      segments,
      ...(stateOverrides !== undefined ? { stateOverrides } : {}),
    });
  }

  return parsed.sort((a, b) => {
    const orderA = a.order ?? DEFAULT_LAYER_OPENING_ORDER;
    const orderB = b.order ?? DEFAULT_LAYER_OPENING_ORDER;
    return orderA !== orderB ? orderA - orderB : compareUtf16(a.id, b.id);
  });
}

/**
 * Extracts normalized `image-gen` capability settings from a folded or raw capabilities map:
 * - `true` -> `{ enabled: true, maxImagesPerTurn: 2 }`
 * - plain object -> `{ enabled: true, stylePrompt?, defaultAspectRatio?, maxImagesPerTurn (clamped 1..8), routeId? }`
 * - `false` / `null` / `undefined` (or `{ enabled: false }`) -> `{ enabled: false, maxImagesPerTurn: 0 }`
 */
export function readImageGenCapability(
  capabilities?: Readonly<Record<string, CapabilityConfigValue | null>>,
): ImageGenCapabilityConfig {
  const raw = capabilities?.[BUILTIN_CAPABILITY_IDS.imageGen];
  if (raw === false || raw === null || raw === undefined) {
    return { enabled: false, maxImagesPerTurn: 0 };
  }
  if (raw === true) {
    return { enabled: true, maxImagesPerTurn: DEFAULT_IMAGE_GEN_MAX_PER_TURN };
  }
  if (!isPlainObject(raw) || raw['enabled'] === false) {
    return { enabled: false, maxImagesPerTurn: 0 };
  }

  const rawStylePrompt = raw['stylePrompt'];
  const stylePrompt =
    typeof rawStylePrompt === 'string' && rawStylePrompt.trim().length > 0
      ? rawStylePrompt.trim()
      : undefined;

  const aspectRes = imageAspectRatioSchema.safeParse(raw['defaultAspectRatio']);
  const defaultAspectRatio = aspectRes.success ? aspectRes.data : undefined;

  const rawMax = raw['maxImagesPerTurn'];
  const maxImagesPerTurn =
    typeof rawMax === 'number' && Number.isFinite(rawMax)
      ? Math.min(
          MAX_IMAGE_GEN_MAX_PER_TURN,
          Math.max(MIN_IMAGE_GEN_MAX_PER_TURN, Math.trunc(rawMax)),
        )
      : DEFAULT_IMAGE_GEN_MAX_PER_TURN;

  const rawRouteId = raw['routeId'];
  const routeId =
    typeof rawRouteId === 'string' && rawRouteId.trim().length > 0 ? rawRouteId.trim() : undefined;

  return {
    enabled: true,
    ...(stylePrompt !== undefined ? { stylePrompt } : {}),
    ...(defaultAspectRatio !== undefined ? { defaultAspectRatio } : {}),
    maxImagesPerTurn,
    ...(routeId !== undefined ? { routeId } : {}),
  };
}

/**
 * Computes emergent core LLM tool names from folded state tracking, capabilities, and sandbox scripts.
 */
export function computeEmergentCoreTools(
  options: Readonly<ComputeEmergentCoreToolsOptions>,
): readonly VirtualismCoreToolName[] {
  const activeToolNames: VirtualismCoreToolName[] = [];
  if (options.hasStateTracking) {
    activeToolNames.push('commit_turn_effects');
  }
  const a2uiRaw = options.capabilities?.[BUILTIN_CAPABILITY_IDS.a2ui];
  if (a2uiRaw === true || isPlainObject(a2uiRaw)) {
    activeToolNames.push('render_a2ui');
  }
  const mechRaw = options.capabilities?.[BUILTIN_CAPABILITY_IDS.mechanics];
  if (mechRaw === true || isPlainObject(mechRaw) || options.hasScripts === true) {
    activeToolNames.push('resolve_mechanic');
  }
  if (readImageGenCapability(options.capabilities).enabled) {
    activeToolNames.push('generate_image');
  }
  return activeToolNames;
}

/**
 * Determines whether a layer is directly launchable as a standalone playable experience (`vrecipe`).
 * Respects `layer.kind` first; falls back to deprecated `playable` / `archetype` / `openings`
 * for unparsed raw object literals without `kind`.
 */
export function isPlayableLayer(
  layer: Readonly<PromptLayerDef>,
  foldedCapabilities?: Readonly<Record<string, CapabilityConfigValue | null>>,
): boolean {
  if (layer.kind !== undefined) {
    return layer.kind === 'vrecipe';
  }
  if (typeof layer.playable === 'boolean') {
    return layer.playable;
  }
  if (layer.archetype === 'recipe' || layer.archetype === 'story') {
    return true;
  }
  return readOpeningsCapability(foldedCapabilities ?? layer.capabilities).length > 0;
}

/**
 * Returns `true` when `layer` is a Project-Local Layer owned by a project (and when `projectId`
 * is specified, strictly owned by that project).
 */
export function isProjectLocalLayer(layer: Readonly<PromptLayerDef>, projectId?: LayerId): boolean {
  return (
    layer.ownerProjectId !== undefined &&
    (projectId === undefined || layer.ownerProjectId === projectId)
  );
}

/**
 * Returns `true` when `layer` is an unowned Shared Public Library module (`vlayer`).
 */
export function isSharedLibraryLayer(layer: Readonly<PromptLayerDef>): boolean {
  return layer.ownerProjectId === undefined && !isPlayableLayer(layer);
}

/**
 * Returns `true` when `layer` is a top-level playable Project (`vrecipe`) without an owner project.
 */
export function isTopLevelProject(layer: Readonly<PromptLayerDef>): boolean {
  return layer.ownerProjectId === undefined && isPlayableLayer(layer);
}

/**
 * Computes geometric primitive occupancy & mutation counts for a `PromptLayerDef`
 * (driving uniform 4-primitive badges in Library & Prompt Studio UI).
 */
export function inspectLayerPrimitives(layer: Readonly<PromptLayerDef>): LayerPrimitiveInspection {
  let sectionsUpsert = 0;
  let sectionsRemove = 0;
  if (layer.sections !== undefined) {
    for (const [k, v] of Object.entries(layer.sections)) {
      if (FORBIDDEN_KEYS.has(k) || !Object.hasOwn(layer.sections, k)) {
        continue;
      }
      if (v === null) {
        sectionsRemove += 1;
      } else {
        sectionsUpsert += 1;
      }
    }
  }

  let triggersUpsert = 0;
  let triggersRemove = 0;
  if (layer.triggers !== undefined) {
    for (const [k, v] of Object.entries(layer.triggers)) {
      if (FORBIDDEN_KEYS.has(k) || !Object.hasOwn(layer.triggers, k)) {
        continue;
      }
      if (v === null) {
        triggersRemove += 1;
      } else {
        triggersUpsert += 1;
      }
    }
  }

  const stateFieldKeys = new Set<string>();
  if (layer.state?.fieldsPatch !== undefined) {
    for (const k of Object.keys(layer.state.fieldsPatch)) {
      if (!FORBIDDEN_KEYS.has(k) && Object.hasOwn(layer.state.fieldsPatch, k)) {
        stateFieldKeys.add(k);
      }
    }
  }
  if (layer.state?.initialStateMerge !== undefined) {
    for (const k of Object.keys(layer.state.initialStateMerge)) {
      if (!FORBIDDEN_KEYS.has(k) && Object.hasOwn(layer.state.initialStateMerge, k)) {
        stateFieldKeys.add(k);
      }
    }
  }
  const stateFields = stateFieldKeys.size;

  let capabilitiesEnable = 0;
  let capabilitiesDisable = 0;
  if (layer.capabilities !== undefined) {
    for (const [k, v] of Object.entries(layer.capabilities)) {
      if (FORBIDDEN_KEYS.has(k) || !Object.hasOwn(layer.capabilities, k)) {
        continue;
      }
      if (v === false || v === null) {
        capabilitiesDisable += 1;
      } else {
        capabilitiesEnable += 1;
      }
    }
  }

  let tablesUpsert = 0;
  let tablesRemove = 0;
  if (layer.tables !== undefined) {
    for (const [k, v] of Object.entries(layer.tables)) {
      if (FORBIDDEN_KEYS.has(k) || !Object.hasOwn(layer.tables, k)) {
        continue;
      }
      if (v === null) {
        tablesRemove += 1;
      } else {
        tablesUpsert += 1;
      }
    }
  }

  let scriptsUpsert = 0;
  let scriptsRemove = 0;
  if (layer.scripts !== undefined) {
    for (const [k, v] of Object.entries(layer.scripts)) {
      if (FORBIDDEN_KEYS.has(k) || !Object.hasOwn(layer.scripts, k)) {
        continue;
      }
      if (v === null) {
        scriptsRemove += 1;
      } else {
        scriptsUpsert += 1;
      }
    }
  }

  const includes = layer.includes?.length ?? 0;

  return {
    hasSections: sectionsUpsert + sectionsRemove > 0,
    hasTriggers: triggersUpsert + triggersRemove > 0,
    hasState: stateFields > 0,
    hasCapabilities: capabilitiesEnable + capabilitiesDisable > 0,
    hasIncludes: includes > 0,
    hasTables: tablesUpsert + tablesRemove > 0,
    hasScripts: scriptsUpsert + scriptsRemove > 0,
    hasSandboxUi: layer.sandboxUi !== undefined && layer.sandboxUi !== null,
    counts: {
      sectionsUpsert,
      sectionsRemove,
      triggersUpsert,
      triggersRemove,
      stateFields,
      capabilitiesEnable,
      capabilitiesDisable,
      includes,
      tablesUpsert,
      tablesRemove,
      scriptsUpsert,
      scriptsRemove,
    },
  };
}
