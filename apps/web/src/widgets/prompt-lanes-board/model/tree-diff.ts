import {
  type CapabilityConfigValue,
  canonicalJsonStringify,
  DEFAULT_LAYER_SECTION_SLOT,
  inferSectionSlotFromLegacyOrder,
  isPlainObject,
  type JsonObject,
  type JsonValue,
  type LayerId,
  type LayerProvenanceAction,
  type LayerSectionMode,
  type LayerSectionSlot,
  normalizeSectionAnchors,
  type PromptLayerDef,
  type ResolvedLayerSection,
  type ResolvedLayerTrigger,
  type StateContractDef,
  type StateFieldSchema,
} from '@virtualism/shared';

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(['__proto__', 'prototype', 'constructor']);
const MAX_TREE_DIFF_DEPTH = 16;
const MAX_LCS_CELLS = 40_000;

export type TreeDiffStatus = 'unchanged' | 'added' | 'replaced' | 'removed' | 'modified-branch';

export interface NamedJsonPatchStep {
  readonly layerId: LayerId;
  readonly layerTitle: string;
  readonly patch: Readonly<JsonObject>;
}

export interface TreeDiffStepRecord {
  readonly layerId: LayerId;
  readonly layerTitle: string;
  readonly kind: 'define' | 'add' | 'replace' | 'remove';
  readonly value?: JsonValue;
}

export interface TreeDiffCounts {
  readonly added: number;
  readonly replaced: number;
  readonly removed: number;
  readonly unchanged: number;
  readonly totalChanges: number;
}

export interface TreeDiffNode {
  readonly key: string;
  readonly path: string;
  readonly segments: readonly string[];
  readonly status: TreeDiffStatus;
  readonly fieldSchema?: StateFieldSchema;
  readonly isSecret: boolean;
  readonly originLayerId: LayerId;
  readonly originLayerTitle: string;
  readonly previousValue?: JsonValue;
  readonly previousLayerId?: LayerId;
  readonly previousLayerTitle?: string;
  readonly currentValue?: JsonValue;
  readonly winningLayerId: LayerId;
  readonly winningLayerTitle: string;
  readonly removedByLayerId?: LayerId;
  readonly removedByLayerTitle?: string;
  readonly history: readonly TreeDiffStepRecord[];
  readonly children: readonly TreeDiffNode[];
  readonly counts: TreeDiffCounts;
}

export interface TreeDiffResult {
  readonly roots: readonly TreeDiffNode[];
  readonly counts: TreeDiffCounts;
  readonly changedPaths: readonly string[];
}

export interface TreeDiffOptions {
  readonly stateContract?: Readonly<StateContractDef>;
  readonly supportDeltaOperator?: boolean;
  /**
   * When true, root keys introduced in steps after step 0 are marked `'added'`
   * (appropriate for structured capability configs such as `cast` where the parent
   * capability container already exists from the first defining layer).
   */
  readonly treatNewKeysAfterFirstStepAsAdded?: boolean;
}

export interface TextDiffLine {
  readonly kind: 'context' | 'removed' | 'added';
  readonly text: string;
}

export interface SectionMetaDiff {
  readonly field: 'title' | 'slot' | 'before' | 'after' | 'actor';
  readonly before?: string;
  readonly after?: string;
}

export interface SectionDiffStep {
  readonly layerId: LayerId;
  readonly layerTitle: string;
  readonly action: LayerProvenanceAction;
}

export interface SectionDiffEntry {
  readonly id: string;
  readonly status: 'unchanged' | 'added' | 'modified' | 'removed';
  readonly lastAction: LayerProvenanceAction;
  readonly originLayerId: LayerId;
  readonly originLayerTitle: string;
  readonly winningLayerId: LayerId;
  readonly winningLayerTitle: string;
  readonly previous?: ResolvedLayerSection;
  readonly previousLayerId?: LayerId;
  readonly previousLayerTitle?: string;
  readonly current?: ResolvedLayerSection;
  readonly removedByLayerId?: LayerId;
  readonly removedByLayerTitle?: string;
  readonly addedSnippet?: string;
  readonly changedMetaFields: readonly SectionMetaDiff[];
  readonly lineDiff: readonly TextDiffLine[];
  readonly steps: readonly SectionDiffStep[];
}

export interface TriggerFieldDiff {
  readonly field: 'channel' | 'guard' | 'anchors' | 'cue' | 'lifecycle' | 'actor';
  readonly before?: string;
  readonly after?: string;
}

export interface TriggerDiffEntry {
  readonly id: string;
  readonly status: 'unchanged' | 'added' | 'modified' | 'removed';
  readonly lastAction: LayerProvenanceAction;
  readonly originLayerId: LayerId;
  readonly originLayerTitle: string;
  readonly winningLayerId: LayerId;
  readonly winningLayerTitle: string;
  readonly previous?: ResolvedLayerTrigger;
  readonly previousLayerId?: LayerId;
  readonly previousLayerTitle?: string;
  readonly current?: ResolvedLayerTrigger;
  readonly removedByLayerId?: LayerId;
  readonly removedByLayerTitle?: string;
  readonly fieldDiffs: readonly TriggerFieldDiff[];
  readonly contentChanged: boolean;
  readonly contentLineDiff: readonly TextDiffLine[];
  readonly steps: readonly SectionDiffStep[];
}

export interface CapabilityDiffEntry {
  readonly capabilityId: string;
  readonly status: TreeDiffStatus;
  readonly active: boolean;
  readonly originLayerId: LayerId;
  readonly originLayerTitle: string;
  readonly winningLayerId: LayerId;
  readonly winningLayerTitle: string;
  readonly previousValue?: true | JsonObject;
  readonly previousLayerId?: LayerId;
  readonly previousLayerTitle?: string;
  readonly currentValue?: true | JsonObject;
  readonly removedByLayerId?: LayerId;
  readonly removedByLayerTitle?: string;
  readonly configTreeDiff?: TreeDiffResult;
  readonly stepCount: number;
}

export const EMPTY_TREE_DIFF_COUNTS: TreeDiffCounts = {
  added: 0,
  replaced: 0,
  removed: 0,
  unchanged: 0,
  totalChanges: 0,
};

export const EMPTY_TREE_DIFF: TreeDiffResult = {
  roots: [],
  counts: EMPTY_TREE_DIFF_COUNTS,
  changedPaths: [],
};

/**
 * Builds a `LayerId -> Human Title` lookup map for provenance and tree-diff UI badges.
 */
export function buildLayerTitleMap(
  catalog: readonly PromptLayerDef[],
  extra?: Readonly<{
    readonly draftOverlay?: Readonly<{ readonly layerId: LayerId; readonly title: string }>;
    readonly extraLayers?: readonly PromptLayerDef[];
  }>,
): ReadonlyMap<LayerId, string> {
  const map = new Map<LayerId, string>();
  for (const layer of catalog) {
    const clean = layer.title.trim();
    map.set(layer.id, clean.length > 0 ? clean : layer.id);
  }
  if (extra?.extraLayers !== undefined) {
    for (const layer of extra.extraLayers) {
      const clean = layer.title.trim();
      map.set(layer.id, clean.length > 0 ? clean : layer.id);
    }
  }
  if (extra?.draftOverlay !== undefined) {
    map.set(extra.draftOverlay.layerId, extra.draftOverlay.title);
  }
  return map;
}

export function resolveLayerDisplayTitle(
  layerId: LayerId,
  layerTitles?: ReadonlyMap<LayerId, string>,
  fallbackTitle?: string,
): string {
  const mapped = layerTitles?.get(layerId);
  if (mapped !== undefined && mapped.trim().length > 0) {
    return mapped.trim();
  }
  if (fallbackTitle !== undefined && fallbackTitle.trim().length > 0) {
    return fallbackTitle.trim();
  }
  return layerId;
}

function isJsonObjectValue(value: JsonValue | undefined): value is JsonObject {
  return (
    value !== undefined && typeof value === 'object' && value !== null && !Array.isArray(value)
  );
}

interface DeltaOperator {
  readonly $delta: number;
}

function isDeltaOperator(value: JsonValue): value is JsonObject & DeltaOperator {
  if (!isJsonObjectValue(value)) {
    return false;
  }
  const keys = Object.keys(value);
  if (keys.length !== 1 || keys[0] !== '$delta') {
    return false;
  }
  const deltaVal = value['$delta'];
  return typeof deltaVal === 'number' && Number.isFinite(deltaVal);
}

function jsonValuesEqual(a: JsonValue, b: JsonValue): boolean {
  return canonicalJsonStringify(a) === canonicalJsonStringify(b);
}

function addCounts(a: TreeDiffCounts, b: TreeDiffCounts): TreeDiffCounts {
  return {
    added: a.added + b.added,
    replaced: a.replaced + b.replaced,
    removed: a.removed + b.removed,
    unchanged: a.unchanged + b.unchanged,
    totalChanges: a.totalChanges + b.totalChanges,
  };
}

type SchemaContainer =
  | { readonly kind: 'fields'; readonly fields: Readonly<Record<string, StateFieldSchema>> }
  | { readonly kind: 'collection'; readonly itemFields: Readonly<Record<string, StateFieldSchema>> }
  | undefined;

function lookupChildSchema(container: SchemaContainer, key: string): StateFieldSchema | undefined {
  if (container === undefined) {
    return undefined;
  }
  if (container.kind === 'fields') {
    return Object.hasOwn(container.fields, key) ? container.fields[key] : undefined;
  }
  return {
    kind: 'object',
    properties: container.itemFields,
  };
}

function nextSchemaContainer(schema: StateFieldSchema | undefined): SchemaContainer {
  if (schema === undefined) {
    return undefined;
  }
  if (schema.kind === 'object') {
    return { kind: 'fields', fields: schema.properties };
  }
  if (schema.kind === 'collection') {
    return { kind: 'collection', itemFields: schema.itemFields };
  }
  return undefined;
}

interface MutableDiffNode {
  readonly key: string;
  alive: boolean;
  isObject: boolean;
  leafValue: JsonValue | undefined;
  readonly children: Map<string, MutableDiffNode>;
  createdAtStep: number;
  addedOntoExistingParent: boolean;
  wasReplaced: boolean;
  originLayerId: LayerId;
  originLayerTitle: string;
  winningLayerId: LayerId;
  winningLayerTitle: string;
  previousValue: JsonValue | undefined;
  previousLayerId: LayerId | undefined;
  previousLayerTitle: string | undefined;
  removedByLayerId: LayerId | undefined;
  removedByLayerTitle: string | undefined;
  readonly history: TreeDiffStepRecord[];
}

function materializeLiveValue(node: MutableDiffNode): JsonValue {
  if (!node.isObject) {
    return node.leafValue ?? null;
  }
  const out: Record<string, JsonValue> = {};
  for (const [k, child] of node.children.entries()) {
    if (child.alive) {
      out[k] = materializeLiveValue(child);
    }
  }
  return out;
}

function createSubtreeFromValue(
  key: string,
  value: JsonValue,
  step: NamedJsonPatchStep,
  stepIdx: number,
  addedOntoExistingParent: boolean,
  supportDelta: boolean,
  depth: number,
): MutableDiffNode {
  const effectiveVal: JsonValue =
    supportDelta && isDeltaOperator(value) ? (value.$delta === 0 ? 0 : value.$delta) : value;

  if (isJsonObjectValue(effectiveVal) && depth < MAX_TREE_DIFF_DEPTH) {
    const node: MutableDiffNode = {
      key,
      alive: true,
      isObject: true,
      leafValue: undefined,
      children: new Map<string, MutableDiffNode>(),
      createdAtStep: stepIdx,
      addedOntoExistingParent,
      wasReplaced: false,
      originLayerId: step.layerId,
      originLayerTitle: step.layerTitle,
      winningLayerId: step.layerId,
      winningLayerTitle: step.layerTitle,
      previousValue: undefined,
      previousLayerId: undefined,
      previousLayerTitle: undefined,
      removedByLayerId: undefined,
      removedByLayerTitle: undefined,
      history: [
        {
          layerId: step.layerId,
          layerTitle: step.layerTitle,
          kind: addedOntoExistingParent ? 'add' : 'define',
          value: effectiveVal,
        },
      ],
    };
    for (const [childKey, childVal] of Object.entries(effectiveVal)) {
      if (FORBIDDEN_KEYS.has(childKey) || !Object.hasOwn(effectiveVal, childKey)) {
        continue;
      }
      if (childVal === null) {
        continue;
      }
      node.children.set(
        childKey,
        createSubtreeFromValue(childKey, childVal, step, stepIdx, false, supportDelta, depth + 1),
      );
    }
    return node;
  }

  return {
    key,
    alive: true,
    isObject: false,
    leafValue: effectiveVal,
    children: new Map<string, MutableDiffNode>(),
    createdAtStep: stepIdx,
    addedOntoExistingParent,
    wasReplaced: false,
    originLayerId: step.layerId,
    originLayerTitle: step.layerTitle,
    winningLayerId: step.layerId,
    winningLayerTitle: step.layerTitle,
    previousValue: undefined,
    previousLayerId: undefined,
    previousLayerTitle: undefined,
    removedByLayerId: undefined,
    removedByLayerTitle: undefined,
    history: [
      {
        layerId: step.layerId,
        layerTitle: step.layerTitle,
        kind: addedOntoExistingParent ? 'add' : 'define',
        value: effectiveVal,
      },
    ],
  };
}

function markSubtreeRemoved(node: MutableDiffNode, step: NamedJsonPatchStep): void {
  if (!node.alive) {
    return;
  }
  const snapshot = materializeLiveValue(node);
  const prevLayerId = node.winningLayerId;
  const prevLayerTitle = node.winningLayerTitle;

  for (const child of node.children.values()) {
    if (child.alive) {
      markSubtreeRemoved(child, step);
    }
  }

  node.alive = false;
  node.previousValue = snapshot;
  node.previousLayerId = prevLayerId;
  node.previousLayerTitle = prevLayerTitle;
  node.removedByLayerId = step.layerId;
  node.removedByLayerTitle = step.layerTitle;
  node.winningLayerId = step.layerId;
  node.winningLayerTitle = step.layerTitle;
  node.history.push({
    layerId: step.layerId,
    layerTitle: step.layerTitle,
    kind: 'remove',
  });
}

function applyPatchToMap(
  targetMap: Map<string, MutableDiffNode>,
  patch: Readonly<JsonObject>,
  step: NamedJsonPatchStep,
  stepIdx: number,
  parentCreatedAtStep: number,
  treatNewKeysAsAdded: boolean,
  supportDelta: boolean,
  depth: number,
): boolean {
  let mutatedAny = false;

  for (const [key, rawPatchVal] of Object.entries(patch)) {
    if (FORBIDDEN_KEYS.has(key) || !Object.hasOwn(patch, key)) {
      continue;
    }

    const existing = targetMap.get(key);

    // 1. Explicit null deletion (RFC 7396)
    if (rawPatchVal === null) {
      if (existing?.alive) {
        markSubtreeRemoved(existing, step);
        mutatedAny = true;
      }
      continue;
    }

    // 2. Plain object recursive merge (non-$delta)
    if (
      isJsonObjectValue(rawPatchVal) &&
      !(supportDelta && isDeltaOperator(rawPatchVal)) &&
      depth < MAX_TREE_DIFF_DEPTH
    ) {
      if (existing === undefined) {
        const isAddition =
          treatNewKeysAsAdded || (parentCreatedAtStep >= 0 && stepIdx > parentCreatedAtStep);
        targetMap.set(
          key,
          createSubtreeFromValue(key, rawPatchVal, step, stepIdx, isAddition, supportDelta, depth),
        );
        mutatedAny = true;
        continue;
      }

      if (!existing.alive) {
        // Re-added after earlier layer removed it
        const prevSnapshot = existing.previousValue;
        const prevLayerId = existing.previousLayerId;
        const prevLayerTitle = existing.previousLayerTitle;
        const rebuilt = createSubtreeFromValue(
          key,
          rawPatchVal,
          step,
          stepIdx,
          true,
          supportDelta,
          depth,
        );
        const rebuiltVal = materializeLiveValue(rebuilt);
        rebuilt.originLayerId = existing.originLayerId;
        rebuilt.originLayerTitle = existing.originLayerTitle;
        if (prevSnapshot !== undefined && !jsonValuesEqual(prevSnapshot, rebuiltVal)) {
          rebuilt.wasReplaced = true;
          rebuilt.addedOntoExistingParent = false;
          rebuilt.previousValue = prevSnapshot;
          rebuilt.previousLayerId = prevLayerId;
          rebuilt.previousLayerTitle = prevLayerTitle;
        }
        rebuilt.history.splice(0, rebuilt.history.length, ...existing.history, {
          layerId: step.layerId,
          layerTitle: step.layerTitle,
          kind: rebuilt.wasReplaced ? 'replace' : 'add',
          value: rebuiltVal,
        });
        targetMap.set(key, rebuilt);
        mutatedAny = true;
        continue;
      }

      if (existing.isObject) {
        const childChanged = applyPatchToMap(
          existing.children,
          rawPatchVal,
          step,
          stepIdx,
          existing.createdAtStep,
          treatNewKeysAsAdded,
          supportDelta,
          depth + 1,
        );
        if (childChanged) {
          existing.winningLayerId = step.layerId;
          existing.winningLayerTitle = step.layerTitle;
          mutatedAny = true;
        }
        continue;
      }

      // Primitive/array replaced by object
      const prevVal = materializeLiveValue(existing);
      const prevLayerId = existing.winningLayerId;
      const prevLayerTitle = existing.winningLayerTitle;
      const rebuilt = createSubtreeFromValue(
        key,
        rawPatchVal,
        step,
        stepIdx,
        false,
        supportDelta,
        depth,
      );
      const nextVal = materializeLiveValue(rebuilt);
      rebuilt.originLayerId = existing.originLayerId;
      rebuilt.originLayerTitle = existing.originLayerTitle;
      rebuilt.wasReplaced = true;
      rebuilt.previousValue = prevVal;
      rebuilt.previousLayerId = prevLayerId;
      rebuilt.previousLayerTitle = prevLayerTitle;
      rebuilt.history.splice(0, rebuilt.history.length, ...existing.history, {
        layerId: step.layerId,
        layerTitle: step.layerTitle,
        kind: 'replace',
        value: nextVal,
      });
      targetMap.set(key, rebuilt);
      mutatedAny = true;
      continue;
    }

    // 3. Leaf value (primitive, array, or $delta)
    let resolvedVal: JsonValue = rawPatchVal;
    if (supportDelta && isDeltaOperator(rawPatchVal)) {
      const baseNum =
        existing?.alive &&
        !existing.isObject &&
        typeof existing.leafValue === 'number' &&
        Number.isFinite(existing.leafValue)
          ? existing.leafValue
          : 0;
      const sum = baseNum + rawPatchVal.$delta;
      resolvedVal = sum === 0 ? 0 : sum;
    }

    if (existing === undefined) {
      const isAddition =
        treatNewKeysAsAdded || (parentCreatedAtStep >= 0 && stepIdx > parentCreatedAtStep);
      targetMap.set(
        key,
        createSubtreeFromValue(key, resolvedVal, step, stepIdx, isAddition, false, depth),
      );
      mutatedAny = true;
      continue;
    }

    if (!existing.alive) {
      const prevSnapshot = existing.previousValue;
      existing.alive = true;
      existing.isObject = false;
      existing.children.clear();
      existing.leafValue = resolvedVal;
      existing.removedByLayerId = undefined;
      existing.removedByLayerTitle = undefined;
      existing.winningLayerId = step.layerId;
      existing.winningLayerTitle = step.layerTitle;
      if (prevSnapshot !== undefined && !jsonValuesEqual(prevSnapshot, resolvedVal)) {
        existing.wasReplaced = true;
        existing.addedOntoExistingParent = false;
      } else {
        existing.addedOntoExistingParent = true;
      }
      existing.history.push({
        layerId: step.layerId,
        layerTitle: step.layerTitle,
        kind: existing.wasReplaced ? 'replace' : 'add',
        value: resolvedVal,
      });
      mutatedAny = true;
      continue;
    }

    const prevVal = materializeLiveValue(existing);
    if (jsonValuesEqual(prevVal, resolvedVal)) {
      // Identical value written by higher layer -> unchanged no-op
      continue;
    }

    existing.previousValue = prevVal;
    existing.previousLayerId = existing.winningLayerId;
    existing.previousLayerTitle = existing.winningLayerTitle;
    existing.isObject = false;
    existing.children.clear();
    existing.leafValue = resolvedVal;
    existing.winningLayerId = step.layerId;
    existing.winningLayerTitle = step.layerTitle;
    existing.wasReplaced = true;
    existing.addedOntoExistingParent = false;
    existing.history.push({
      layerId: step.layerId,
      layerTitle: step.layerTitle,
      kind: 'replace',
      value: resolvedVal,
    });
    mutatedAny = true;
  }

  return mutatedAny;
}

function finalizeNode(
  node: MutableDiffNode,
  parentSegments: readonly string[],
  schemaContainer: SchemaContainer,
  parentSecret: boolean,
  insideAddedSubtree: boolean,
  changedPathsOut: string[],
): TreeDiffNode {
  const segments = [...parentSegments, node.key];
  const path = segments.join('.');
  const fieldSchema = lookupChildSchema(schemaContainer, node.key);
  const isSecret = parentSecret || fieldSchema?.visibility === 'secret';
  const childContainer = nextSchemaContainer(fieldSchema);

  // Case A: Deleted ghost node (subtree or leaf)
  if (!node.alive) {
    const ghostChildren: TreeDiffNode[] = [];
    for (const child of node.children.values()) {
      // Ghost children inherit removed state without pushing duplicate changedPaths
      ghostChildren.push(finalizeNode(child, segments, childContainer, isSecret, false, []));
    }
    changedPathsOut.push(path);
    return {
      key: node.key,
      path,
      segments,
      status: 'removed',
      ...(fieldSchema !== undefined ? { fieldSchema } : {}),
      isSecret,
      originLayerId: node.originLayerId,
      originLayerTitle: node.originLayerTitle,
      ...(node.previousValue !== undefined ? { previousValue: node.previousValue } : {}),
      ...(node.previousLayerId !== undefined ? { previousLayerId: node.previousLayerId } : {}),
      ...(node.previousLayerTitle !== undefined
        ? { previousLayerTitle: node.previousLayerTitle }
        : {}),
      winningLayerId: node.winningLayerId,
      winningLayerTitle: node.winningLayerTitle,
      ...(node.removedByLayerId !== undefined ? { removedByLayerId: node.removedByLayerId } : {}),
      ...(node.removedByLayerTitle !== undefined
        ? { removedByLayerTitle: node.removedByLayerTitle }
        : {}),
      history: [...node.history],
      children: ghostChildren,
      counts: {
        added: 0,
        replaced: 0,
        removed: 1,
        unchanged: 0,
        totalChanges: 1,
      },
    };
  }

  // Case B: Replaced node (leaf or primitive-to-object replacement)
  if (node.wasReplaced) {
    const currentValue = materializeLiveValue(node);
    const childNodes: TreeDiffNode[] = [];
    if (node.isObject) {
      for (const child of node.children.values()) {
        childNodes.push(finalizeNode(child, segments, childContainer, isSecret, false, []));
      }
    }
    changedPathsOut.push(path);
    return {
      key: node.key,
      path,
      segments,
      status: 'replaced',
      ...(fieldSchema !== undefined ? { fieldSchema } : {}),
      isSecret,
      originLayerId: node.originLayerId,
      originLayerTitle: node.originLayerTitle,
      ...(node.previousValue !== undefined ? { previousValue: node.previousValue } : {}),
      ...(node.previousLayerId !== undefined ? { previousLayerId: node.previousLayerId } : {}),
      ...(node.previousLayerTitle !== undefined
        ? { previousLayerTitle: node.previousLayerTitle }
        : {}),
      currentValue,
      winningLayerId: node.winningLayerId,
      winningLayerTitle: node.winningLayerTitle,
      history: [...node.history],
      children: childNodes,
      counts: {
        added: 0,
        replaced: 1,
        removed: 0,
        unchanged: 0,
        totalChanges: 1,
      },
    };
  }

  // Case C: Plain object branch
  if (node.isObject) {
    const currentValue = materializeLiveValue(node);
    const isAddedBranchRoot = node.addedOntoExistingParent && !insideAddedSubtree;
    const childPaths: string[] = [];
    const childNodes: TreeDiffNode[] = [];
    let aggCounts: TreeDiffCounts = EMPTY_TREE_DIFF_COUNTS;

    for (const child of node.children.values()) {
      const finalizedChild = finalizeNode(
        child,
        segments,
        childContainer,
        isSecret,
        insideAddedSubtree || node.addedOntoExistingParent,
        childPaths,
      );
      childNodes.push(finalizedChild);
      aggCounts = addCounts(aggCounts, finalizedChild.counts);
    }

    // If this whole object subtree was added by a higher layer and never mutated afterwards
    if (isAddedBranchRoot && aggCounts.replaced === 0 && aggCounts.removed === 0) {
      changedPathsOut.push(path);
      return {
        key: node.key,
        path,
        segments,
        status: 'added',
        ...(fieldSchema !== undefined ? { fieldSchema } : {}),
        isSecret,
        originLayerId: node.originLayerId,
        originLayerTitle: node.originLayerTitle,
        currentValue,
        winningLayerId: node.winningLayerId,
        winningLayerTitle: node.winningLayerTitle,
        history: [...node.history],
        children: childNodes,
        counts: {
          added: 1,
          replaced: 0,
          removed: 0,
          unchanged: 0,
          totalChanges: 1,
        },
      };
    }

    if (aggCounts.totalChanges > 0) {
      changedPathsOut.push(...childPaths);
      return {
        key: node.key,
        path,
        segments,
        status: 'modified-branch',
        ...(fieldSchema !== undefined ? { fieldSchema } : {}),
        isSecret,
        originLayerId: node.originLayerId,
        originLayerTitle: node.originLayerTitle,
        currentValue,
        winningLayerId: node.winningLayerId,
        winningLayerTitle: node.winningLayerTitle,
        history: [...node.history],
        children: childNodes,
        counts: aggCounts,
      };
    }

    return {
      key: node.key,
      path,
      segments,
      status: insideAddedSubtree ? 'added' : 'unchanged',
      ...(fieldSchema !== undefined ? { fieldSchema } : {}),
      isSecret,
      originLayerId: node.originLayerId,
      originLayerTitle: node.originLayerTitle,
      currentValue,
      winningLayerId: node.winningLayerId,
      winningLayerTitle: node.winningLayerTitle,
      history: [...node.history],
      children: childNodes,
      counts:
        childNodes.length === 0
          ? {
              added: insideAddedSubtree ? 1 : 0,
              replaced: 0,
              removed: 0,
              unchanged: insideAddedSubtree ? 0 : 1,
              totalChanges: insideAddedSubtree ? 1 : 0,
            }
          : aggCounts,
    };
  }

  // Case D: Unchanged or newly added leaf
  const currentValue = node.leafValue ?? null;
  if (node.addedOntoExistingParent || insideAddedSubtree) {
    if (!insideAddedSubtree) {
      changedPathsOut.push(path);
    }
    return {
      key: node.key,
      path,
      segments,
      status: 'added',
      ...(fieldSchema !== undefined ? { fieldSchema } : {}),
      isSecret,
      originLayerId: node.originLayerId,
      originLayerTitle: node.originLayerTitle,
      currentValue,
      winningLayerId: node.winningLayerId,
      winningLayerTitle: node.winningLayerTitle,
      history: [...node.history],
      children: [],
      counts: {
        added: 1,
        replaced: 0,
        removed: 0,
        unchanged: 0,
        totalChanges: 1,
      },
    };
  }

  return {
    key: node.key,
    path,
    segments,
    status: 'unchanged',
    ...(fieldSchema !== undefined ? { fieldSchema } : {}),
    isSecret,
    originLayerId: node.originLayerId,
    originLayerTitle: node.originLayerTitle,
    currentValue,
    winningLayerId: node.winningLayerId,
    winningLayerTitle: node.winningLayerTitle,
    history: [...node.history],
    children: [],
    counts: {
      added: 0,
      replaced: 0,
      removed: 0,
      unchanged: 1,
      totalChanges: 0,
    },
  };
}

function finalizeRootMap(
  rootMap: Map<string, MutableDiffNode>,
  stateContract?: Readonly<StateContractDef>,
): TreeDiffResult {
  const rootSchema: SchemaContainer =
    stateContract !== undefined ? { kind: 'fields', fields: stateContract.fields } : undefined;
  const roots: TreeDiffNode[] = [];
  const changedPaths: string[] = [];
  let counts: TreeDiffCounts = EMPTY_TREE_DIFF_COUNTS;

  for (const node of rootMap.values()) {
    const finalized = finalizeNode(node, [], rootSchema, false, false, changedPaths);
    roots.push(finalized);
    counts = addCounts(counts, finalized.counts);
  }

  return {
    roots,
    counts,
    changedPaths,
  };
}

/**
 * Pure recursive RFC-7396 tree diff engine stepping through an ordered sequence of named
 * layer patches `[L_1, ..., L_n]` for **Full-Stack Merged View**.
 */
export function computeStackTreeDiff(
  steps: readonly NamedJsonPatchStep[],
  options?: Readonly<TreeDiffOptions>,
): TreeDiffResult {
  if (steps.length === 0) {
    return EMPTY_TREE_DIFF;
  }

  const supportDelta = options?.supportDeltaOperator ?? true;
  const treatLaterRootsAsAdded = options?.treatNewKeysAfterFirstStepAsAdded === true;
  const rootMap = new Map<string, MutableDiffNode>();

  for (let idx = 0; idx < steps.length; idx += 1) {
    const step = steps[idx];
    if (step === undefined) {
      continue;
    }
    const parentCreated = treatLaterRootsAsAdded ? 0 : -1;
    applyPatchToMap(rootMap, step.patch, step, idx, parentCreated, false, supportDelta, 0);
  }

  return finalizeRootMap(rootMap, options?.stateContract);
}

/**
 * Computes a **Single-Layer Diff View** comparing the inherited baseline (`baseSteps`)
 * against the currently edited layer (`targetStep`).
 *
 * Every key in `baseSteps` not modified by `targetStep` starts `'unchanged'` (tagged with
 * its winning baseline layer); keys introduced by `targetStep` become `'added'`; keys changed
 * by `targetStep` become `'replaced'` (`- old -> + new`); keys nulled by `targetStep` become
 * `'removed'` ghost subtrees.
 */
export function computeSingleLayerTreeDiff(
  baseSteps: readonly NamedJsonPatchStep[],
  targetStep: NamedJsonPatchStep | undefined,
  options?: Readonly<TreeDiffOptions>,
): TreeDiffResult {
  const supportDelta = options?.supportDeltaOperator ?? true;
  const rootMap = new Map<string, MutableDiffNode>();

  // Step 1: Fold inherited baseline and reset diff flags so baseline acts as clean base
  for (let idx = 0; idx < baseSteps.length; idx += 1) {
    const step = baseSteps[idx];
    if (step === undefined) {
      continue;
    }
    applyPatchToMap(rootMap, step.patch, step, idx, -1, false, supportDelta, 0);
  }

  const resetBaseline = (map: Map<string, MutableDiffNode>): void => {
    for (const [k, node] of map.entries()) {
      if (!node.alive) {
        map.delete(k);
        continue;
      }
      node.createdAtStep = 0;
      node.addedOntoExistingParent = false;
      node.wasReplaced = false;
      node.previousValue = undefined;
      node.previousLayerId = undefined;
      node.previousLayerTitle = undefined;
      node.removedByLayerId = undefined;
      node.removedByLayerTitle = undefined;
      node.originLayerId = node.winningLayerId;
      node.originLayerTitle = node.winningLayerTitle;
      resetBaseline(node.children);
    }
  };
  resetBaseline(rootMap);

  // Step 2: Apply active edited layer on top, marking any brand-new keys as `'added'`
  if (targetStep !== undefined) {
    applyPatchToMap(rootMap, targetStep.patch, targetStep, 1, 0, true, supportDelta, 0);
  }

  return finalizeRootMap(rootMap, options?.stateContract);
}

interface SchemaFieldTracker {
  schema: StateFieldSchema;
  alive: boolean;
  originLayerId: LayerId;
  originLayerTitle: string;
  winningLayerId: LayerId;
  winningLayerTitle: string;
  removedByLayerId?: LayerId;
  removedByLayerTitle?: string;
}

function mergeSchemaOnlyNodes(
  diff: TreeDiffResult,
  orderedLayers: readonly PromptLayerDef[],
  mode: 'stack' | 'single-layer',
  targetLayerId?: LayerId,
): TreeDiffResult {
  const schemaMap = new Map<string, SchemaFieldTracker>();
  for (const layer of orderedLayers) {
    const fieldsPatch = layer.state?.fieldsPatch;
    if (fieldsPatch === undefined) {
      continue;
    }
    const title = layer.title.trim() || layer.id;
    for (const [key, patchSchema] of Object.entries(fieldsPatch)) {
      if (FORBIDDEN_KEYS.has(key) || !Object.hasOwn(fieldsPatch, key)) {
        continue;
      }
      const existing = schemaMap.get(key);
      if (patchSchema === null) {
        if (existing?.alive) {
          existing.alive = false;
          existing.removedByLayerId = layer.id;
          existing.removedByLayerTitle = title;
          existing.winningLayerId = layer.id;
          existing.winningLayerTitle = title;
        }
      } else if (existing === undefined) {
        schemaMap.set(key, {
          schema: patchSchema,
          alive: true,
          originLayerId: layer.id,
          originLayerTitle: title,
          winningLayerId: layer.id,
          winningLayerTitle: title,
        });
      } else {
        existing.schema = patchSchema;
        existing.alive = true;
        existing.winningLayerId = layer.id;
        existing.winningLayerTitle = title;
        delete existing.removedByLayerId;
        delete existing.removedByLayerTitle;
      }
    }
  }

  const existingRootKeys = new Set<string>(diff.roots.map((n) => n.key));
  const extraRoots: TreeDiffNode[] = [];
  const extraPaths: string[] = [];
  let extraCounts: TreeDiffCounts = EMPTY_TREE_DIFF_COUNTS;

  for (const [key, tracker] of schemaMap.entries()) {
    if (existingRootKeys.has(key)) {
      continue;
    }
    const isSecret = tracker.schema.visibility === 'secret';
    if (!tracker.alive) {
      // Only show schema-only removal if relevant in stack mode or removed by target layer
      if (mode === 'single-layer' && tracker.removedByLayerId !== targetLayerId) {
        continue;
      }
      const removedNode: TreeDiffNode = {
        key,
        path: key,
        segments: [key],
        status: 'removed',
        fieldSchema: tracker.schema,
        isSecret,
        originLayerId: tracker.originLayerId,
        originLayerTitle: tracker.originLayerTitle,
        previousLayerId: tracker.originLayerId,
        previousLayerTitle: tracker.originLayerTitle,
        winningLayerId: tracker.winningLayerId,
        winningLayerTitle: tracker.winningLayerTitle,
        ...(tracker.removedByLayerId !== undefined
          ? { removedByLayerId: tracker.removedByLayerId }
          : {}),
        ...(tracker.removedByLayerTitle !== undefined
          ? { removedByLayerTitle: tracker.removedByLayerTitle }
          : {}),
        history: [
          {
            layerId: tracker.originLayerId,
            layerTitle: tracker.originLayerTitle,
            kind: 'define',
          },
          {
            layerId: tracker.winningLayerId,
            layerTitle: tracker.winningLayerTitle,
            kind: 'remove',
          },
        ],
        children: [],
        counts: { added: 0, replaced: 0, removed: 1, unchanged: 0, totalChanges: 1 },
      };
      extraRoots.push(removedNode);
      extraPaths.push(key);
      extraCounts = addCounts(extraCounts, removedNode.counts);
      continue;
    }

    const isAddedInSingleLayer =
      mode === 'single-layer' &&
      targetLayerId !== undefined &&
      tracker.originLayerId === targetLayerId;
    const schemaNode: TreeDiffNode = {
      key,
      path: key,
      segments: [key],
      status: isAddedInSingleLayer ? 'added' : 'unchanged',
      fieldSchema: tracker.schema,
      isSecret,
      originLayerId: tracker.originLayerId,
      originLayerTitle: tracker.originLayerTitle,
      winningLayerId: tracker.winningLayerId,
      winningLayerTitle: tracker.winningLayerTitle,
      history: [
        {
          layerId: tracker.originLayerId,
          layerTitle: tracker.originLayerTitle,
          kind: isAddedInSingleLayer ? 'add' : 'define',
        },
      ],
      children: [],
      counts: isAddedInSingleLayer
        ? { added: 1, replaced: 0, removed: 0, unchanged: 0, totalChanges: 1 }
        : { added: 0, replaced: 0, removed: 0, unchanged: 1, totalChanges: 0 },
    };
    extraRoots.push(schemaNode);
    if (isAddedInSingleLayer) {
      extraPaths.push(key);
    }
    extraCounts = addCounts(extraCounts, schemaNode.counts);
  }

  if (extraRoots.length === 0) {
    return diff;
  }

  return {
    roots: [...diff.roots, ...extraRoots],
    counts: addCounts(diff.counts, extraCounts),
    changedPaths: [...diff.changedPaths, ...extraPaths],
  };
}

function extractStatePatchSteps(
  layers: readonly PromptLayerDef[],
  layerTitles?: ReadonlyMap<LayerId, string>,
): readonly NamedJsonPatchStep[] {
  const steps: NamedJsonPatchStep[] = [];
  for (const layer of layers) {
    const merge = layer.state?.initialStateMerge;
    if (merge !== undefined && Object.keys(merge).length > 0) {
      steps.push({
        layerId: layer.id,
        layerTitle: resolveLayerDisplayTitle(layer.id, layerTitles, layer.title),
        patch: merge,
      });
    }
  }
  return steps;
}

/**
 * Computes the full-stack World State recursive tree diff across `[L_1, ..., L_n]`.
 */
export function computeStateTreeDiff(
  orderedLayers: readonly PromptLayerDef[],
  stateContract?: Readonly<StateContractDef>,
  layerTitles?: ReadonlyMap<LayerId, string>,
): TreeDiffResult {
  const steps = extractStatePatchSteps(orderedLayers, layerTitles);
  const diff = computeStackTreeDiff(steps, {
    ...(stateContract !== undefined ? { stateContract } : {}),
    supportDeltaOperator: true,
  });
  return mergeSchemaOnlyNodes(diff, orderedLayers, 'stack');
}

/**
 * Computes the single-layer World State tree diff comparing `baseLayers` against `targetLayer`.
 */
export function computeSingleLayerStateTreeDiff(
  baseLayers: readonly PromptLayerDef[],
  targetLayer: Readonly<PromptLayerDef>,
  effectiveStateContract?: Readonly<StateContractDef>,
  layerTitles?: ReadonlyMap<LayerId, string>,
): TreeDiffResult {
  const baseSteps = extractStatePatchSteps(baseLayers, layerTitles);
  const targetMerge = targetLayer.state?.initialStateMerge;
  const targetStep: NamedJsonPatchStep | undefined =
    targetMerge !== undefined && Object.keys(targetMerge).length > 0
      ? {
          layerId: targetLayer.id,
          layerTitle: resolveLayerDisplayTitle(targetLayer.id, layerTitles, targetLayer.title),
          patch: targetMerge,
        }
      : undefined;

  const diff = computeSingleLayerTreeDiff(baseSteps, targetStep, {
    ...(effectiveStateContract !== undefined ? { stateContract: effectiveStateContract } : {}),
    supportDeltaOperator: true,
  });
  return mergeSchemaOnlyNodes(diff, [...baseLayers, targetLayer], 'single-layer', targetLayer.id);
}

// ---------------------------------------------------------------------------
// Capability Config Tree Diffs (Tab 4)
// ---------------------------------------------------------------------------

interface CapTrackState {
  readonly capabilityId: string;
  active: boolean;
  originLayerId: LayerId;
  originLayerTitle: string;
  winningLayerId: LayerId;
  winningLayerTitle: string;
  previousValue: true | JsonObject | undefined;
  previousLayerId: LayerId | undefined;
  previousLayerTitle: string | undefined;
  currentValue: true | JsonObject | undefined;
  removedByLayerId: LayerId | undefined;
  removedByLayerTitle: string | undefined;
  readonly objectSteps: NamedJsonPatchStep[];
  readonly removedObjectSteps: NamedJsonPatchStep[];
  stepCount: number;
  wasChanged: boolean;
}

function mergePlainJsonObject(base: Readonly<JsonObject>, patch: Readonly<JsonObject>): JsonObject {
  const out: Record<string, JsonValue> = {};
  for (const [k, v] of Object.entries(base)) {
    if (!FORBIDDEN_KEYS.has(k) && Object.hasOwn(base, k)) {
      out[k] = v;
    }
  }
  for (const [k, v] of Object.entries(patch)) {
    if (FORBIDDEN_KEYS.has(k) || !Object.hasOwn(patch, k)) {
      continue;
    }
    if (v === null) {
      delete out[k];
      continue;
    }
    if (isJsonObjectValue(v)) {
      const prev = out[k];
      out[k] = mergePlainJsonObject(isJsonObjectValue(prev) ? prev : {}, v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function foldCapabilityEntry(
  track: CapTrackState | undefined,
  capId: string,
  capVal: CapabilityConfigValue | null,
  layerId: LayerId,
  layerTitle: string,
): CapTrackState | undefined {
  if (capVal === false || capVal === null) {
    if (track === undefined) {
      return undefined;
    }
    if (!track.active) {
      return track;
    }
    const prevSteps = [...track.objectSteps];
    return {
      ...track,
      active: false,
      previousValue: track.currentValue,
      previousLayerId: track.winningLayerId,
      previousLayerTitle: track.winningLayerTitle,
      currentValue: undefined,
      removedByLayerId: layerId,
      removedByLayerTitle: layerTitle,
      winningLayerId: layerId,
      winningLayerTitle: layerTitle,
      objectSteps: [],
      removedObjectSteps: prevSteps,
      stepCount: track.stepCount + 1,
      wasChanged: true,
    };
  }

  if (capVal === true) {
    if (track === undefined) {
      return {
        capabilityId: capId,
        active: true,
        originLayerId: layerId,
        originLayerTitle: layerTitle,
        winningLayerId: layerId,
        winningLayerTitle: layerTitle,
        previousValue: undefined,
        previousLayerId: undefined,
        previousLayerTitle: undefined,
        currentValue: true,
        removedByLayerId: undefined,
        removedByLayerTitle: undefined,
        objectSteps: [],
        removedObjectSteps: [],
        stepCount: 1,
        wasChanged: false,
      };
    }
    if (track.active) {
      // Enabling an already active capability with `true` preserves existing object config
      return {
        ...track,
        stepCount: track.stepCount + 1,
      };
    }
    return {
      ...track,
      active: true,
      currentValue: true,
      removedByLayerId: undefined,
      removedByLayerTitle: undefined,
      winningLayerId: layerId,
      winningLayerTitle: layerTitle,
      stepCount: track.stepCount + 1,
      wasChanged: true,
    };
  }

  // Structured JsonObject config
  const nextStep: NamedJsonPatchStep = { layerId, layerTitle, patch: capVal };
  if (track === undefined) {
    return {
      capabilityId: capId,
      active: true,
      originLayerId: layerId,
      originLayerTitle: layerTitle,
      winningLayerId: layerId,
      winningLayerTitle: layerTitle,
      previousValue: undefined,
      previousLayerId: undefined,
      previousLayerTitle: undefined,
      currentValue: mergePlainJsonObject({}, capVal),
      removedByLayerId: undefined,
      removedByLayerTitle: undefined,
      objectSteps: [nextStep],
      removedObjectSteps: [],
      stepCount: 1,
      wasChanged: false,
    };
  }

  const baseObj =
    track.active && track.currentValue !== undefined && isPlainObject(track.currentValue)
      ? track.currentValue
      : {};
  const merged = mergePlainJsonObject(baseObj, capVal);
  const changed =
    !track.active ||
    track.currentValue === true ||
    track.currentValue === undefined ||
    !jsonValuesEqual(track.currentValue, merged);

  return {
    ...track,
    active: true,
    previousValue: track.currentValue,
    previousLayerId: track.winningLayerId,
    previousLayerTitle: track.winningLayerTitle,
    currentValue: merged,
    removedByLayerId: undefined,
    removedByLayerTitle: undefined,
    winningLayerId: changed ? layerId : track.winningLayerId,
    winningLayerTitle: changed ? layerTitle : track.winningLayerTitle,
    objectSteps: [...track.objectSteps, nextStep],
    stepCount: track.stepCount + 1,
    wasChanged: track.wasChanged || changed,
  };
}

/**
 * Computes structural capability diffs (including recursive config tree diffs for `cast`,
 * `openings`, `multi-actor`, or custom JSON capabilities, plus disabled ghost capabilities)
 * across `[L_1, ..., L_n]`.
 */
export function computeCapabilityDiffs(
  orderedLayers: readonly PromptLayerDef[],
  layerTitles?: ReadonlyMap<LayerId, string>,
): readonly CapabilityDiffEntry[] {
  const tracks = new Map<string, CapTrackState>();

  for (const layer of orderedLayers) {
    const caps = layer.capabilities;
    if (caps === undefined) {
      continue;
    }
    const title = resolveLayerDisplayTitle(layer.id, layerTitles, layer.title);
    for (const [capId, capVal] of Object.entries(caps)) {
      if (FORBIDDEN_KEYS.has(capId) || !Object.hasOwn(caps, capId)) {
        continue;
      }
      const next = foldCapabilityEntry(tracks.get(capId), capId, capVal, layer.id, title);
      if (next !== undefined) {
        tracks.set(capId, next);
      }
    }
  }

  const results: CapabilityDiffEntry[] = [];
  for (const track of tracks.values()) {
    if (!track.active) {
      const ghostDiff =
        track.removedObjectSteps.length > 0
          ? computeStackTreeDiff(track.removedObjectSteps, {
              supportDeltaOperator: false,
              treatNewKeysAfterFirstStepAsAdded: true,
            })
          : undefined;
      results.push({
        capabilityId: track.capabilityId,
        status: 'removed',
        active: false,
        originLayerId: track.originLayerId,
        originLayerTitle: track.originLayerTitle,
        winningLayerId: track.winningLayerId,
        winningLayerTitle: track.winningLayerTitle,
        ...(track.previousValue !== undefined ? { previousValue: track.previousValue } : {}),
        ...(track.previousLayerId !== undefined ? { previousLayerId: track.previousLayerId } : {}),
        ...(track.previousLayerTitle !== undefined
          ? { previousLayerTitle: track.previousLayerTitle }
          : {}),
        ...(track.removedByLayerId !== undefined
          ? { removedByLayerId: track.removedByLayerId }
          : {}),
        ...(track.removedByLayerTitle !== undefined
          ? { removedByLayerTitle: track.removedByLayerTitle }
          : {}),
        ...(ghostDiff !== undefined && ghostDiff.roots.length > 0
          ? { configTreeDiff: ghostDiff }
          : {}),
        stepCount: track.stepCount,
      });
      continue;
    }

    const configTreeDiff =
      track.objectSteps.length > 0
        ? computeStackTreeDiff(track.objectSteps, {
            supportDeltaOperator: false,
            treatNewKeysAfterFirstStepAsAdded: true,
          })
        : undefined;

    const status: TreeDiffStatus =
      configTreeDiff !== undefined && configTreeDiff.counts.totalChanges > 0
        ? 'modified-branch'
        : track.wasChanged
          ? 'replaced'
          : 'unchanged';

    results.push({
      capabilityId: track.capabilityId,
      status,
      active: true,
      originLayerId: track.originLayerId,
      originLayerTitle: track.originLayerTitle,
      winningLayerId: track.winningLayerId,
      winningLayerTitle: track.winningLayerTitle,
      ...(track.previousValue !== undefined ? { previousValue: track.previousValue } : {}),
      ...(track.previousLayerId !== undefined ? { previousLayerId: track.previousLayerId } : {}),
      ...(track.previousLayerTitle !== undefined
        ? { previousLayerTitle: track.previousLayerTitle }
        : {}),
      ...(track.currentValue !== undefined ? { currentValue: track.currentValue } : {}),
      ...(configTreeDiff !== undefined && configTreeDiff.roots.length > 0
        ? { configTreeDiff }
        : {}),
      stepCount: track.stepCount,
    });
  }

  return results;
}

/**
 * Computes single-layer capability diffs comparing `baseLayers` against `targetLayer`.
 */
export function computeSingleLayerCapabilityDiffs(
  baseLayers: readonly PromptLayerDef[],
  targetLayer: Readonly<PromptLayerDef>,
  layerTitles?: ReadonlyMap<LayerId, string>,
): readonly CapabilityDiffEntry[] {
  const baseDiffs = new Map<string, CapabilityDiffEntry>();
  for (const item of computeCapabilityDiffs(baseLayers, layerTitles)) {
    if (item.active) {
      baseDiffs.set(item.capabilityId, item);
    }
  }

  const targetTitle = resolveLayerDisplayTitle(targetLayer.id, layerTitles, targetLayer.title);
  const targetCaps = targetLayer.capabilities ?? {};
  const allCapIds = new Set<string>([...baseDiffs.keys(), ...Object.keys(targetCaps)]);
  const results: CapabilityDiffEntry[] = [];

  for (const capId of allCapIds) {
    if (FORBIDDEN_KEYS.has(capId)) {
      continue;
    }
    const baseEntry = baseDiffs.get(capId);
    const hasTarget = Object.hasOwn(targetCaps, capId);
    const targetVal = hasTarget ? targetCaps[capId] : undefined;

    if (!hasTarget || targetVal === undefined) {
      if (baseEntry !== undefined) {
        results.push({
          ...baseEntry,
          status: 'unchanged',
        });
      }
      continue;
    }

    if (targetVal === false || targetVal === null) {
      if (baseEntry !== undefined) {
        results.push({
          capabilityId: capId,
          status: 'removed',
          active: false,
          originLayerId: baseEntry.originLayerId,
          originLayerTitle: baseEntry.originLayerTitle,
          winningLayerId: targetLayer.id,
          winningLayerTitle: targetTitle,
          ...(baseEntry.currentValue !== undefined
            ? { previousValue: baseEntry.currentValue }
            : {}),
          previousLayerId: baseEntry.winningLayerId,
          previousLayerTitle: baseEntry.winningLayerTitle,
          removedByLayerId: targetLayer.id,
          removedByLayerTitle: targetTitle,
          ...(baseEntry.configTreeDiff !== undefined
            ? { configTreeDiff: baseEntry.configTreeDiff }
            : {}),
          stepCount: baseEntry.stepCount + 1,
        });
      }
      continue;
    }

    if (targetVal === true) {
      if (baseEntry === undefined) {
        results.push({
          capabilityId: capId,
          status: 'added',
          active: true,
          originLayerId: targetLayer.id,
          originLayerTitle: targetTitle,
          winningLayerId: targetLayer.id,
          winningLayerTitle: targetTitle,
          currentValue: true,
          stepCount: 1,
        });
      } else {
        results.push({
          ...baseEntry,
          status: 'unchanged',
        });
      }
      continue;
    }

    // targetVal is JsonObject
    const baseObjectSteps: NamedJsonPatchStep[] = [];
    for (const baseLayer of baseLayers) {
      const val = baseLayer.capabilities?.[capId];
      if (val === false || val === null) {
        baseObjectSteps.length = 0;
      } else if (val !== undefined && isPlainObject(val)) {
        baseObjectSteps.push({
          layerId: baseLayer.id,
          layerTitle: resolveLayerDisplayTitle(baseLayer.id, layerTitles, baseLayer.title),
          patch: val,
        });
      }
    }

    const configTreeDiff = computeSingleLayerTreeDiff(
      baseObjectSteps,
      { layerId: targetLayer.id, layerTitle: targetTitle, patch: targetVal },
      { supportDeltaOperator: false },
    );

    const baseObj =
      baseEntry?.currentValue !== undefined && isPlainObject(baseEntry.currentValue)
        ? baseEntry.currentValue
        : {};
    const mergedObj = mergePlainJsonObject(baseObj, targetVal);

    results.push({
      capabilityId: capId,
      status:
        baseEntry === undefined
          ? 'added'
          : configTreeDiff.counts.totalChanges > 0
            ? 'modified-branch'
            : 'unchanged',
      active: true,
      originLayerId: baseEntry?.originLayerId ?? targetLayer.id,
      originLayerTitle: baseEntry?.originLayerTitle ?? targetTitle,
      winningLayerId: targetLayer.id,
      winningLayerTitle: targetTitle,
      ...(baseEntry?.currentValue !== undefined ? { previousValue: baseEntry.currentValue } : {}),
      ...(baseEntry !== undefined
        ? {
            previousLayerId: baseEntry.winningLayerId,
            previousLayerTitle: baseEntry.winningLayerTitle,
          }
        : {}),
      currentValue: mergedObj,
      ...(configTreeDiff.roots.length > 0 ? { configTreeDiff } : {}),
      stepCount: (baseEntry?.stepCount ?? 0) + 1,
    });
  }

  return results;
}

// ---------------------------------------------------------------------------
// Line-Level Git Diff & Section / Trigger Step Diffs (Tabs 1 & 2)
// ---------------------------------------------------------------------------

/**
 * Pure LCS line diff for Git-style `- old` / `+ new` rendering on system prompts and triggers.
 */
export function computeLineDiff(beforeText: string, afterText: string): readonly TextDiffLine[] {
  if (beforeText === afterText) {
    return beforeText.length === 0
      ? []
      : beforeText.split('\n').map((text) => ({ kind: 'context' as const, text }));
  }

  const beforeLines = beforeText.length === 0 ? [] : beforeText.split('\n');
  const afterLines = afterText.length === 0 ? [] : afterText.split('\n');

  if (beforeLines.length === 0) {
    return afterLines.map((text) => ({ kind: 'added' as const, text }));
  }
  if (afterLines.length === 0) {
    return beforeLines.map((text) => ({ kind: 'removed' as const, text }));
  }

  const m = beforeLines.length;
  const n = afterLines.length;

  if (m * n > MAX_LCS_CELLS) {
    return [
      ...beforeLines.map((text) => ({ kind: 'removed' as const, text })),
      ...afterLines.map((text) => ({ kind: 'added' as const, text })),
    ];
  }

  const cols = n + 1;
  const dp = new Uint16Array((m + 1) * cols);

  for (let i = m - 1; i >= 0; i -= 1) {
    const a = beforeLines[i];
    for (let j = n - 1; j >= 0; j -= 1) {
      const b = afterLines[j];
      const idx = i * cols + j;
      if (a === b) {
        dp[idx] = (dp[(i + 1) * cols + (j + 1)] ?? 0) + 1;
      } else {
        const down = dp[(i + 1) * cols + j] ?? 0;
        const right = dp[i * cols + (j + 1)] ?? 0;
        dp[idx] = Math.max(down, right);
      }
    }
  }

  const result: TextDiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    const a = beforeLines[i];
    const b = afterLines[j];
    if (a === b && a !== undefined) {
      result.push({ kind: 'context', text: a });
      i += 1;
      j += 1;
    } else if ((dp[(i + 1) * cols + j] ?? 0) >= (dp[i * cols + (j + 1)] ?? 0)) {
      if (a !== undefined) {
        result.push({ kind: 'removed', text: a });
      }
      i += 1;
    } else {
      if (b !== undefined) {
        result.push({ kind: 'added', text: b });
      }
      j += 1;
    }
  }
  while (i < m) {
    const a = beforeLines[i];
    if (a !== undefined) {
      result.push({ kind: 'removed', text: a });
    }
    i += 1;
  }
  while (j < n) {
    const b = afterLines[j];
    if (b !== undefined) {
      result.push({ kind: 'added', text: b });
    }
    j += 1;
  }
  return result;
}

function diffSectionMeta(
  before: Readonly<ResolvedLayerSection>,
  after: Readonly<ResolvedLayerSection>,
): readonly SectionMetaDiff[] {
  const diffs: SectionMetaDiff[] = [];
  if (before.title !== after.title) {
    diffs.push({
      field: 'title',
      ...(before.title !== undefined ? { before: before.title } : {}),
      ...(after.title !== undefined ? { after: after.title } : {}),
    });
  }
  if (before.slot !== after.slot) {
    diffs.push({ field: 'slot', before: before.slot, after: after.slot });
  }
  const beforeBefore = (before.before ?? []).join(', ');
  const afterBefore = (after.before ?? []).join(', ');
  if (beforeBefore !== afterBefore) {
    diffs.push({
      field: 'before',
      ...(beforeBefore.length > 0 ? { before: beforeBefore } : {}),
      ...(afterBefore.length > 0 ? { after: afterBefore } : {}),
    });
  }
  const beforeAfter = (before.after ?? []).join(', ');
  const afterAfter = (after.after ?? []).join(', ');
  if (beforeAfter !== afterAfter) {
    diffs.push({
      field: 'after',
      ...(beforeAfter.length > 0 ? { before: beforeAfter } : {}),
      ...(afterAfter.length > 0 ? { after: afterAfter } : {}),
    });
  }
  if (before.actor !== after.actor) {
    diffs.push({
      field: 'actor',
      ...(before.actor !== undefined ? { before: before.actor } : {}),
      ...(after.actor !== undefined ? { after: after.actor } : {}),
    });
  }
  return diffs;
}

/**
 * Computes per-section cross-layer diff history across `[L_1, ..., L_n]` for Tab 1 (`sections`).
 */
export function computeSectionDiffs(
  orderedLayers: readonly PromptLayerDef[],
  layerTitles?: ReadonlyMap<LayerId, string>,
): Readonly<Record<string, SectionDiffEntry>> {
  interface MutableSectionTrack {
    originLayerId: LayerId;
    originLayerTitle: string;
    winningLayerId: LayerId;
    winningLayerTitle: string;
    lastAction: LayerProvenanceAction;
    previous?: ResolvedLayerSection;
    previousLayerId?: LayerId;
    previousLayerTitle?: string;
    current?: ResolvedLayerSection;
    removedByLayerId?: LayerId;
    removedByLayerTitle?: string;
    addedSnippet?: string;
    readonly steps: SectionDiffStep[];
  }

  const tracks = new Map<string, MutableSectionTrack>();

  for (const layer of orderedLayers) {
    const sections = layer.sections;
    if (sections === undefined) {
      continue;
    }
    const layerTitle = resolveLayerDisplayTitle(layer.id, layerTitles, layer.title);

    for (const [secId, patch] of Object.entries(sections)) {
      if (FORBIDDEN_KEYS.has(secId) || !Object.hasOwn(sections, secId)) {
        continue;
      }
      const track = tracks.get(secId);

      if (patch === null) {
        if (track === undefined) {
          tracks.set(secId, {
            originLayerId: layer.id,
            originLayerTitle: layerTitle,
            winningLayerId: layer.id,
            winningLayerTitle: layerTitle,
            lastAction: 'remove',
            removedByLayerId: layer.id,
            removedByLayerTitle: layerTitle,
            steps: [{ layerId: layer.id, layerTitle, action: 'remove' }],
          });
          continue;
        }
        if (track.current !== undefined) {
          track.previous = track.current;
          track.previousLayerId = track.winningLayerId;
          track.previousLayerTitle = track.winningLayerTitle;
        }
        delete track.current;
        delete track.addedSnippet;
        track.removedByLayerId = layer.id;
        track.removedByLayerTitle = layerTitle;
        track.winningLayerId = layer.id;
        track.winningLayerTitle = layerTitle;
        track.lastAction = 'remove';
        track.steps.push({ layerId: layer.id, layerTitle, action: 'remove' });
        continue;
      }

      const existing = track?.current;
      const mode: LayerSectionMode = patch.mode ?? 'replace';
      let nextContent = patch.content;
      let action: LayerProvenanceAction = existing === undefined ? 'insert' : 'replace';
      let addedSnippet: string | undefined;

      if (existing !== undefined) {
        if (mode === 'append') {
          nextContent =
            existing.content.length > 0 && patch.content.length > 0
              ? `${existing.content}\n${patch.content}`
              : `${existing.content}${patch.content}`;
          action = 'append';
          addedSnippet = patch.content;
        } else if (mode === 'prepend') {
          nextContent =
            patch.content.length > 0 && existing.content.length > 0
              ? `${patch.content}\n${existing.content}`
              : `${patch.content}${existing.content}`;
          action = 'prepend';
          addedSnippet = patch.content;
        }
      }

      const nextSlot: LayerSectionSlot =
        patch.slot ??
        (patch.order !== undefined
          ? inferSectionSlotFromLegacyOrder(patch.order)
          : (existing?.slot ?? DEFAULT_LAYER_SECTION_SLOT));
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
      const resolved: ResolvedLayerSection = {
        id: secId,
        slot: nextSlot,
        ...(nextBefore !== undefined ? { before: nextBefore } : {}),
        ...(nextAfter !== undefined ? { after: nextAfter } : {}),
        order: 0,
        ...(nextTitle !== undefined ? { title: nextTitle } : {}),
        content: nextContent,
        ...(nextActor !== undefined ? { actor: nextActor } : {}),
      };

      if (track === undefined) {
        tracks.set(secId, {
          originLayerId: layer.id,
          originLayerTitle: layerTitle,
          winningLayerId: layer.id,
          winningLayerTitle: layerTitle,
          lastAction: action,
          current: resolved,
          steps: [{ layerId: layer.id, layerTitle, action }],
        });
        continue;
      }

      if (existing !== undefined) {
        track.previous = existing;
        track.previousLayerId = track.winningLayerId;
        track.previousLayerTitle = track.winningLayerTitle;
      }
      track.current = resolved;
      delete track.removedByLayerId;
      delete track.removedByLayerTitle;
      if (addedSnippet !== undefined) {
        track.addedSnippet = addedSnippet;
      } else {
        delete track.addedSnippet;
      }
      track.winningLayerId = layer.id;
      track.winningLayerTitle = layerTitle;
      track.lastAction = action;
      track.steps.push({ layerId: layer.id, layerTitle, action });
    }
  }

  const out: Record<string, SectionDiffEntry> = {};
  for (const [secId, track] of tracks.entries()) {
    if (track.current === undefined) {
      out[secId] = {
        id: secId,
        status: 'removed',
        lastAction: 'remove',
        originLayerId: track.originLayerId,
        originLayerTitle: track.originLayerTitle,
        winningLayerId: track.winningLayerId,
        winningLayerTitle: track.winningLayerTitle,
        ...(track.previous !== undefined ? { previous: track.previous } : {}),
        ...(track.previousLayerId !== undefined ? { previousLayerId: track.previousLayerId } : {}),
        ...(track.previousLayerTitle !== undefined
          ? { previousLayerTitle: track.previousLayerTitle }
          : {}),
        ...(track.removedByLayerId !== undefined
          ? { removedByLayerId: track.removedByLayerId }
          : {}),
        ...(track.removedByLayerTitle !== undefined
          ? { removedByLayerTitle: track.removedByLayerTitle }
          : {}),
        changedMetaFields: [],
        lineDiff:
          track.previous !== undefined
            ? track.previous.content.split('\n').map((text) => ({ kind: 'removed' as const, text }))
            : [],
        steps: [...track.steps],
      };
      continue;
    }

    const isModified = track.steps.length > 1 && track.previous !== undefined;
    const changedMetaFields =
      isModified && track.previous !== undefined
        ? diffSectionMeta(track.previous, track.current)
        : [];
    const lineDiff =
      isModified && track.previous !== undefined
        ? computeLineDiff(track.previous.content, track.current.content)
        : [];

    out[secId] = {
      id: secId,
      status: isModified ? 'modified' : 'unchanged',
      lastAction: track.lastAction,
      originLayerId: track.originLayerId,
      originLayerTitle: track.originLayerTitle,
      winningLayerId: track.winningLayerId,
      winningLayerTitle: track.winningLayerTitle,
      ...(track.previous !== undefined ? { previous: track.previous } : {}),
      ...(track.previousLayerId !== undefined ? { previousLayerId: track.previousLayerId } : {}),
      ...(track.previousLayerTitle !== undefined
        ? { previousLayerTitle: track.previousLayerTitle }
        : {}),
      current: track.current,
      ...(track.addedSnippet !== undefined ? { addedSnippet: track.addedSnippet } : {}),
      changedMetaFields,
      lineDiff,
      steps: [...track.steps],
    };
  }

  return out;
}

export function computeSingleLayerSectionDiffs(
  baseLayers: readonly PromptLayerDef[],
  targetLayer: Readonly<PromptLayerDef>,
  layerTitles?: ReadonlyMap<LayerId, string>,
): Readonly<Record<string, SectionDiffEntry>> {
  const combined = computeSectionDiffs([...baseLayers, targetLayer], layerTitles);
  const out: Record<string, SectionDiffEntry> = {};
  for (const [secId, entry] of Object.entries(combined)) {
    if (!Object.hasOwn(combined, secId)) {
      continue;
    }
    if (
      targetLayer.sections !== undefined &&
      Object.hasOwn(targetLayer.sections, secId) &&
      entry.status === 'unchanged' &&
      entry.originLayerId === targetLayer.id
    ) {
      out[secId] = { ...entry, status: 'added' };
    } else {
      out[secId] = entry;
    }
  }
  return out;
}

function formatLifecycleSummary(trigger: Readonly<ResolvedLayerTrigger>): string | undefined {
  const parts: string[] = [];
  if (trigger.lifecycle?.stickyTurns !== undefined) {
    parts.push(`sticky=${trigger.lifecycle.stickyTurns}`);
  }
  if (trigger.lifecycle?.cooldownTurns !== undefined) {
    parts.push(`cooldown=${trigger.lifecycle.cooldownTurns}`);
  }
  if (trigger.lifecycle?.inclusionGroup !== undefined) {
    parts.push(
      `group=${trigger.lifecycle.inclusionGroup.group}#${trigger.lifecycle.inclusionGroup.priority}`,
    );
  }
  return parts.length > 0 ? parts.join(', ') : undefined;
}

function diffTriggerFields(
  before: Readonly<ResolvedLayerTrigger>,
  after: Readonly<ResolvedLayerTrigger>,
): readonly TriggerFieldDiff[] {
  const diffs: TriggerFieldDiff[] = [];
  if (before.channel !== after.channel) {
    diffs.push({ field: 'channel', before: before.channel, after: after.channel });
  }
  if (before.guard !== after.guard) {
    diffs.push({
      field: 'guard',
      ...(before.guard !== undefined ? { before: before.guard } : {}),
      ...(after.guard !== undefined ? { after: after.guard } : {}),
    });
  }
  const beforeAnchors = before.anchors.join(', ');
  const afterAnchors = after.anchors.join(', ');
  if (beforeAnchors !== afterAnchors) {
    diffs.push({
      field: 'anchors',
      ...(beforeAnchors.length > 0 ? { before: beforeAnchors } : {}),
      ...(afterAnchors.length > 0 ? { after: afterAnchors } : {}),
    });
  }
  if (before.cue !== after.cue) {
    diffs.push({
      field: 'cue',
      ...(before.cue !== undefined ? { before: before.cue } : {}),
      ...(after.cue !== undefined ? { after: after.cue } : {}),
    });
  }
  const beforeLife = formatLifecycleSummary(before);
  const afterLife = formatLifecycleSummary(after);
  if (beforeLife !== afterLife) {
    diffs.push({
      field: 'lifecycle',
      ...(beforeLife !== undefined ? { before: beforeLife } : {}),
      ...(afterLife !== undefined ? { after: afterLife } : {}),
    });
  }
  if (before.actor !== after.actor) {
    diffs.push({
      field: 'actor',
      ...(before.actor !== undefined ? { before: before.actor } : {}),
      ...(after.actor !== undefined ? { after: after.actor } : {}),
    });
  }
  return diffs;
}

/**
 * Computes per-trigger cross-layer field & text diff history across `[L_1, ..., L_n]` for Tab 2 (`triggers`).
 */
export function computeTriggerDiffs(
  orderedLayers: readonly PromptLayerDef[],
  layerTitles?: ReadonlyMap<LayerId, string>,
): Readonly<Record<string, TriggerDiffEntry>> {
  interface MutableTriggerTrack {
    originLayerId: LayerId;
    originLayerTitle: string;
    winningLayerId: LayerId;
    winningLayerTitle: string;
    lastAction: LayerProvenanceAction;
    previous?: ResolvedLayerTrigger;
    previousLayerId?: LayerId;
    previousLayerTitle?: string;
    current?: ResolvedLayerTrigger;
    removedByLayerId?: LayerId;
    removedByLayerTitle?: string;
    readonly steps: SectionDiffStep[];
  }

  const tracks = new Map<string, MutableTriggerTrack>();

  for (const layer of orderedLayers) {
    const triggers = layer.triggers;
    if (triggers === undefined) {
      continue;
    }
    const layerTitle = resolveLayerDisplayTitle(layer.id, layerTitles, layer.title);

    for (const [trigId, patch] of Object.entries(triggers)) {
      if (FORBIDDEN_KEYS.has(trigId) || !Object.hasOwn(triggers, trigId)) {
        continue;
      }
      const track = tracks.get(trigId);

      if (patch === null) {
        if (track === undefined) {
          tracks.set(trigId, {
            originLayerId: layer.id,
            originLayerTitle: layerTitle,
            winningLayerId: layer.id,
            winningLayerTitle: layerTitle,
            lastAction: 'remove',
            removedByLayerId: layer.id,
            removedByLayerTitle: layerTitle,
            steps: [{ layerId: layer.id, layerTitle, action: 'remove' }],
          });
          continue;
        }
        if (track.current !== undefined) {
          track.previous = track.current;
          track.previousLayerId = track.winningLayerId;
          track.previousLayerTitle = track.winningLayerTitle;
        }
        delete track.current;
        track.removedByLayerId = layer.id;
        track.removedByLayerTitle = layerTitle;
        track.winningLayerId = layer.id;
        track.winningLayerTitle = layerTitle;
        track.lastAction = 'remove';
        track.steps.push({ layerId: layer.id, layerTitle, action: 'remove' });
        continue;
      }

      const existing = track?.current;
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

      const resolved: ResolvedLayerTrigger = {
        id: trigId,
        order: 0,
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
      };

      const action: LayerProvenanceAction = existing === undefined ? 'insert' : 'patch';

      if (track === undefined) {
        tracks.set(trigId, {
          originLayerId: layer.id,
          originLayerTitle: layerTitle,
          winningLayerId: layer.id,
          winningLayerTitle: layerTitle,
          lastAction: action,
          current: resolved,
          steps: [{ layerId: layer.id, layerTitle, action }],
        });
        continue;
      }

      if (existing !== undefined) {
        track.previous = existing;
        track.previousLayerId = track.winningLayerId;
        track.previousLayerTitle = track.winningLayerTitle;
      }
      track.current = resolved;
      delete track.removedByLayerId;
      delete track.removedByLayerTitle;
      track.winningLayerId = layer.id;
      track.winningLayerTitle = layerTitle;
      track.lastAction = action;
      track.steps.push({ layerId: layer.id, layerTitle, action });
    }
  }

  const out: Record<string, TriggerDiffEntry> = {};
  for (const [trigId, track] of tracks.entries()) {
    if (track.current === undefined) {
      out[trigId] = {
        id: trigId,
        status: 'removed',
        lastAction: 'remove',
        originLayerId: track.originLayerId,
        originLayerTitle: track.originLayerTitle,
        winningLayerId: track.winningLayerId,
        winningLayerTitle: track.winningLayerTitle,
        ...(track.previous !== undefined ? { previous: track.previous } : {}),
        ...(track.previousLayerId !== undefined ? { previousLayerId: track.previousLayerId } : {}),
        ...(track.previousLayerTitle !== undefined
          ? { previousLayerTitle: track.previousLayerTitle }
          : {}),
        ...(track.removedByLayerId !== undefined
          ? { removedByLayerId: track.removedByLayerId }
          : {}),
        ...(track.removedByLayerTitle !== undefined
          ? { removedByLayerTitle: track.removedByLayerTitle }
          : {}),
        fieldDiffs: [],
        contentChanged: false,
        contentLineDiff:
          track.previous !== undefined
            ? track.previous.content.split('\n').map((text) => ({ kind: 'removed' as const, text }))
            : [],
        steps: [...track.steps],
      };
      continue;
    }

    const isModified = track.steps.length > 1 && track.previous !== undefined;
    const fieldDiffs =
      isModified && track.previous !== undefined
        ? diffTriggerFields(track.previous, track.current)
        : [];
    const contentChanged =
      isModified &&
      track.previous !== undefined &&
      track.previous.content !== track.current.content;
    const contentLineDiff =
      contentChanged && track.previous !== undefined
        ? computeLineDiff(track.previous.content, track.current.content)
        : [];

    out[trigId] = {
      id: trigId,
      status: isModified ? 'modified' : 'unchanged',
      lastAction: track.lastAction,
      originLayerId: track.originLayerId,
      originLayerTitle: track.originLayerTitle,
      winningLayerId: track.winningLayerId,
      winningLayerTitle: track.winningLayerTitle,
      ...(track.previous !== undefined ? { previous: track.previous } : {}),
      ...(track.previousLayerId !== undefined ? { previousLayerId: track.previousLayerId } : {}),
      ...(track.previousLayerTitle !== undefined
        ? { previousLayerTitle: track.previousLayerTitle }
        : {}),
      current: track.current,
      fieldDiffs,
      contentChanged,
      contentLineDiff,
      steps: [...track.steps],
    };
  }

  return out;
}

export function computeSingleLayerTriggerDiffs(
  baseLayers: readonly PromptLayerDef[],
  targetLayer: Readonly<PromptLayerDef>,
  layerTitles?: ReadonlyMap<LayerId, string>,
): Readonly<Record<string, TriggerDiffEntry>> {
  const combined = computeTriggerDiffs([...baseLayers, targetLayer], layerTitles);
  const out: Record<string, TriggerDiffEntry> = {};
  for (const [trigId, entry] of Object.entries(combined)) {
    if (!Object.hasOwn(combined, trigId)) {
      continue;
    }
    if (
      targetLayer.triggers !== undefined &&
      Object.hasOwn(targetLayer.triggers, trigId) &&
      entry.status === 'unchanged' &&
      entry.originLayerId === targetLayer.id
    ) {
      out[trigId] = { ...entry, status: 'added' };
    } else {
      out[trigId] = entry;
    }
  }
  return out;
}
