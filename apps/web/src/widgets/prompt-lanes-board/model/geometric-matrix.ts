import {
  BUILTIN_CAPABILITY_IDS,
  type FoldedLayerComposition,
  isPlainObject,
  type LayerId,
  type LayerProvenanceAction,
  type LayerProvenanceEntry,
  type PromptLayerDef,
} from '@virtualism/shared';
import type {
  CapabilityDiffEntry,
  TreeDiffNode,
  TreeDiffResult,
  TriggerDiffEntry,
} from './tree-diff.ts';

export type StudioPrimitiveKey = 'sections' | 'triggers' | 'state' | 'cast' | 'advanced';

export function resolveCapabilityPrimitiveTab(capabilityKey: string): 'cast' | 'advanced' {
  return capabilityKey === BUILTIN_CAPABILITY_IDS.cast ||
    capabilityKey === BUILTIN_CAPABILITY_IDS.openings
    ? 'cast'
    : 'advanced';
}

/**
 * The 4 algebraic sheet operators applied by any layer on a primitive plane:
 * - `transparent` (`·`): untouched
 * - `opaque` (`●`): insert / replace
 * - `blend` (`◐`): append / prepend / recursive RFC-7396 merge patch
 * - `cutout` (`✕`): explicit `null` / `false` removal mask
 */
export type GeometricOperator = 'transparent' | 'opaque' | 'blend' | 'cutout';

export interface FourDotOccupancy {
  readonly sections: GeometricOperator;
  readonly triggers: GeometricOperator;
  readonly state: GeometricOperator;
  readonly capabilities: GeometricOperator;
}

export interface OverrideDiffSummary {
  readonly added: number;
  readonly replaced: number;
  readonly removed: number;
  readonly samplePaths: readonly string[];
  readonly totalPaths: number;
}

export interface CrossLayerOverrideItem {
  readonly primitive: StudioPrimitiveKey;
  readonly key: string;
  readonly itemTitle?: string;
  readonly originLayerId: LayerId;
  readonly originLayerTitle: string;
  readonly winningLayerId: LayerId;
  readonly winningLayerTitle: string;
  readonly action: LayerProvenanceAction;
  readonly active: boolean;
  readonly stepCount: number;
  readonly isSelfWinner: boolean;
  readonly diffSummary?: OverrideDiffSummary;
}

export interface StackTreeNode {
  readonly treeKey: string;
  readonly layerId: LayerId;
  readonly title: string;
  readonly layer?: PromptLayerDef;
  readonly loadOrder: number | null;
  readonly depth: number;
  readonly isExplicit: boolean;
  readonly isCyclicRef: boolean;
  readonly occupancy: FourDotOccupancy;
  readonly children: readonly StackTreeNode[];
}

function summarizeOperator(
  opaqueCount: number,
  blendCount: number,
  cutoutCount: number,
): GeometricOperator {
  const totalTouches = opaqueCount + blendCount + cutoutCount;
  if (totalTouches === 0) {
    return 'transparent';
  }
  if (cutoutCount > 0 && opaqueCount === 0 && blendCount === 0) {
    return 'cutout';
  }
  if (blendCount > 0 && opaqueCount === 0) {
    return 'blend';
  }
  return 'opaque';
}

/**
 * Computes standalone 4-dot primitive occupancy for a single `PromptLayerDef`
 * (used for stack tree rows and catalog chips).
 */
export function computeLayerOccupancy(layer: Readonly<PromptLayerDef>): FourDotOccupancy {
  let secOpaque = 0;
  let secBlend = 0;
  let secCutout = 0;
  if (layer.sections !== undefined) {
    for (const [key, patch] of Object.entries(layer.sections)) {
      if (!Object.hasOwn(layer.sections, key)) {
        continue;
      }
      if (patch === null) {
        secCutout += 1;
      } else if (patch.mode === 'append' || patch.mode === 'prepend') {
        secBlend += 1;
      } else {
        secOpaque += 1;
      }
    }
  }

  let trigOpaque = 0;
  let trigBlend = 0;
  let trigCutout = 0;
  if (layer.triggers !== undefined) {
    for (const [key, patch] of Object.entries(layer.triggers)) {
      if (!Object.hasOwn(layer.triggers, key)) {
        continue;
      }
      if (patch === null) {
        trigCutout += 1;
      } else if (patch.content === undefined) {
        trigBlend += 1;
      } else {
        trigOpaque += 1;
      }
    }
  }

  let stateOpaque = 0;
  let stateBlend = 0;
  let stateCutout = 0;
  if (layer.state?.fieldsPatch !== undefined) {
    for (const [key, fieldVal] of Object.entries(layer.state.fieldsPatch)) {
      if (!Object.hasOwn(layer.state.fieldsPatch, key)) {
        continue;
      }
      if (fieldVal === null) {
        stateCutout += 1;
      } else {
        stateOpaque += 1;
      }
    }
  }
  if (layer.state?.initialStateMerge !== undefined) {
    for (const key of Object.keys(layer.state.initialStateMerge)) {
      if (
        Object.hasOwn(layer.state.initialStateMerge, key) &&
        !(layer.state.fieldsPatch !== undefined && Object.hasOwn(layer.state.fieldsPatch, key))
      ) {
        stateBlend += 1;
      }
    }
  }

  let capOpaque = 0;
  let capBlend = 0;
  let capCutout = 0;
  if (layer.capabilities !== undefined) {
    for (const [key, capVal] of Object.entries(layer.capabilities)) {
      if (!Object.hasOwn(layer.capabilities, key)) {
        continue;
      }
      if (capVal === false || capVal === null) {
        capCutout += 1;
      } else if (isPlainObject(capVal)) {
        capBlend += 1;
      } else {
        capOpaque += 1;
      }
    }
  }
  if (layer.scripts !== undefined) {
    for (const [key, scriptVal] of Object.entries(layer.scripts)) {
      if (!Object.hasOwn(layer.scripts, key)) {
        continue;
      }
      if (scriptVal === null) {
        capCutout += 1;
      } else {
        capOpaque += 1;
      }
    }
  }
  if (layer.tables !== undefined) {
    for (const [key, tableVal] of Object.entries(layer.tables)) {
      if (!Object.hasOwn(layer.tables, key)) {
        continue;
      }
      if (tableVal === null) {
        capCutout += 1;
      } else {
        capBlend += 1;
      }
    }
  }
  if (layer.sandboxUi !== undefined) {
    if (layer.sandboxUi === null) {
      capCutout += 1;
    } else {
      capOpaque += 1;
    }
  }

  return {
    sections: summarizeOperator(secOpaque, secBlend, secCutout),
    triggers: summarizeOperator(trigOpaque, trigBlend, trigCutout),
    state: summarizeOperator(stateOpaque, stateBlend, stateCutout),
    capabilities: summarizeOperator(capOpaque, capBlend, capCutout),
  };
}

function resolveSectionItemTitle(
  key: string,
  entry: Readonly<LayerProvenanceEntry>,
  activeSectionTitles: ReadonlyMap<string, string>,
  layerById: ReadonlyMap<LayerId, PromptLayerDef>,
): string | undefined {
  const activeTitle = activeSectionTitles.get(key);
  if (activeTitle !== undefined && activeTitle.trim().length > 0) {
    return activeTitle.trim();
  }
  for (let i = entry.steps.length - 1; i >= 0; i -= 1) {
    const step = entry.steps[i];
    if (step === undefined) {
      continue;
    }
    const patch = layerById.get(step.layerId)?.sections?.[key];
    if (patch !== undefined && patch !== null && patch.title !== undefined) {
      const trimmed = patch.title.trim();
      if (trimmed.length > 0) {
        return trimmed;
      }
    }
  }
  return undefined;
}

const MAX_SAMPLE_DIFF_PATHS = 3;

function collectChangedRelativePaths(
  node: Readonly<TreeDiffNode>,
  prefixSegments: readonly string[],
  out: string[],
): void {
  if (node.status === 'added' || node.status === 'replaced' || node.status === 'removed') {
    const rel = prefixSegments.length > 0 ? [...prefixSegments, node.key].join('.') : node.key;
    out.push(rel);
    return;
  }
  if (node.status === 'modified-branch') {
    const nextPrefix = [...prefixSegments, node.key];
    for (const child of node.children) {
      collectChangedRelativePaths(child, nextPrefix, out);
    }
  }
}

function summarizeTreeRoot(rootNode: Readonly<TreeDiffNode>): OverrideDiffSummary | undefined {
  if (rootNode.counts.totalChanges === 0) {
    return undefined;
  }
  const paths: string[] = [];
  if (rootNode.status === 'modified-branch') {
    for (const child of rootNode.children) {
      collectChangedRelativePaths(child, [], paths);
    }
  } else {
    paths.push(rootNode.key);
  }
  return {
    added: rootNode.counts.added,
    replaced: rootNode.counts.replaced,
    removed: rootNode.counts.removed,
    samplePaths: paths.slice(0, MAX_SAMPLE_DIFF_PATHS),
    totalPaths: paths.length,
  };
}

function summarizeTreeResult(diff: Readonly<TreeDiffResult>): OverrideDiffSummary | undefined {
  if (diff.counts.totalChanges === 0) {
    return undefined;
  }
  const paths: string[] = [];
  for (const root of diff.roots) {
    collectChangedRelativePaths(root, [], paths);
  }
  return {
    added: diff.counts.added,
    replaced: diff.counts.replaced,
    removed: diff.counts.removed,
    samplePaths: paths.slice(0, MAX_SAMPLE_DIFF_PATHS),
    totalPaths: paths.length,
  };
}

function resolveOverrideDiffSummary(
  primitive: StudioPrimitiveKey,
  key: string,
  options?: Readonly<{
    readonly stateTreeDiff?: TreeDiffResult;
    readonly capabilityDiffs?: readonly CapabilityDiffEntry[];
    readonly triggerDiffs?: Readonly<Record<string, TriggerDiffEntry>>;
  }>,
): OverrideDiffSummary | undefined {
  if (options === undefined) {
    return undefined;
  }
  if (primitive === 'state' && options.stateTreeDiff !== undefined) {
    const rootNode = options.stateTreeDiff.roots.find((node) => node.key === key);
    return rootNode !== undefined ? summarizeTreeRoot(rootNode) : undefined;
  }
  if ((primitive === 'cast' || primitive === 'advanced') && options.capabilityDiffs !== undefined) {
    const capDiff = options.capabilityDiffs.find((entry) => entry.capabilityId === key);
    if (capDiff?.configTreeDiff !== undefined && capDiff.active) {
      return summarizeTreeResult(capDiff.configTreeDiff);
    }
    return undefined;
  }
  if (primitive === 'triggers' && options.triggerDiffs !== undefined) {
    const trigDiff = options.triggerDiffs[key];
    if (trigDiff !== undefined && trigDiff.status === 'modified') {
      const changedNames: string[] = [
        ...trigDiff.fieldDiffs.map((d) => d.field),
        ...(trigDiff.contentChanged ? ['content'] : []),
      ];
      if (changedNames.length > 0) {
        return {
          added: 0,
          replaced: changedNames.length,
          removed: 0,
          samplePaths: changedNames.slice(0, MAX_SAMPLE_DIFF_PATHS),
          totalPaths: changedNames.length,
        };
      }
    }
    return undefined;
  }
  return undefined;
}

/**
 * Extracts concrete cross-layer interactions (overrides, appends, prepends, patches,
 * and suppressions/removals) from `folded.provenance` across all 4 primitives.
 * Disjoint single-layer insertions (`steps.length === 1 && active`) are omitted so
 * the studio surfaces only actionable cross-layer collisions and overrides.
 */
export function extractCrossLayerOverrides(
  folded: Readonly<FoldedLayerComposition>,
  catalog: readonly PromptLayerDef[],
  options?: Readonly<{
    readonly selfLayerId?: LayerId;
    readonly stateTreeDiff?: TreeDiffResult;
    readonly capabilityDiffs?: readonly CapabilityDiffEntry[];
    readonly triggerDiffs?: Readonly<Record<string, TriggerDiffEntry>>;
  }>,
): readonly CrossLayerOverrideItem[] {
  const layerById = new Map<LayerId, PromptLayerDef>();
  for (const layer of catalog) {
    layerById.set(layer.id, layer);
  }

  const activeSectionTitles = new Map<string, string>();
  for (const section of folded.sections) {
    if (section.title !== undefined && section.title.trim().length > 0) {
      activeSectionTitles.set(section.id, section.title.trim());
    }
  }

  const results: CrossLayerOverrideItem[] = [];

  const collect = (
    primitiveResolver: StudioPrimitiveKey | ((key: string) => StudioPrimitiveKey),
    entries: Readonly<Record<string, LayerProvenanceEntry>>,
  ): void => {
    for (const [key, entry] of Object.entries(entries)) {
      if (!Object.hasOwn(entries, key)) {
        continue;
      }
      if (entry.steps.length <= 1 && entry.active) {
        continue;
      }
      const primitive =
        typeof primitiveResolver === 'function' ? primitiveResolver(key) : primitiveResolver;
      const lastStep = entry.steps[entry.steps.length - 1];
      const action: LayerProvenanceAction =
        lastStep?.action ?? (entry.active ? 'insert' : 'remove');
      const itemTitle =
        primitive === 'sections'
          ? resolveSectionItemTitle(key, entry, activeSectionTitles, layerById)
          : undefined;
      const isSelfWinner =
        options?.selfLayerId !== undefined && entry.winningLayerId === options.selfLayerId;
      const diffSummary = resolveOverrideDiffSummary(primitive, key, options);

      results.push({
        primitive,
        key,
        ...(itemTitle !== undefined ? { itemTitle } : {}),
        originLayerId: entry.originLayerId,
        originLayerTitle: layerById.get(entry.originLayerId)?.title ?? entry.originLayerId,
        winningLayerId: entry.winningLayerId,
        winningLayerTitle: layerById.get(entry.winningLayerId)?.title ?? entry.winningLayerId,
        action,
        active: entry.active,
        stepCount: entry.steps.length,
        isSelfWinner,
        ...(diffSummary !== undefined ? { diffSummary } : {}),
      });
    }
  };

  collect('sections', folded.provenance.sections);
  collect('triggers', folded.provenance.triggers);
  collect('state', folded.provenance.stateFields);
  collect(resolveCapabilityPrimitiveTab, folded.provenance.capabilities);

  return results;
}

/**
 * Checks whether adding `candidateDepId` to `targetLayerId.includes` would introduce
 * a direct or transitive cycle in the `includes` DAG.
 */
export function wouldCreateIncludeCycle(
  targetLayerId: LayerId,
  candidateDepId: LayerId,
  byId: ReadonlyMap<LayerId, PromptLayerDef>,
  pendingTargetIncludes?: readonly LayerId[],
): boolean {
  if (targetLayerId === candidateDepId) {
    return true;
  }
  const visited = new Set<LayerId>();
  const queue: LayerId[] = [candidateDepId];
  while (queue.length > 0) {
    const current = queue.pop();
    if (current === undefined || visited.has(current)) {
      continue;
    }
    if (current === targetLayerId) {
      return true;
    }
    visited.add(current);
    const layer = byId.get(current);
    if (layer?.includes !== undefined) {
      for (const depId of layer.includes) {
        if (!visited.has(depId)) {
          queue.push(depId);
        }
      }
    }
  }
  if (pendingTargetIncludes?.includes(targetLayerId)) {
    return true;
  }
  return false;
}

const TRANSPARENT_OCCUPANCY: FourDotOccupancy = {
  sections: 'transparent',
  triggers: 'transparent',
  state: 'transparent',
  capabilities: 'transparent',
};

/**
 * Builds the collapsible `includes` DAG tree for the active stack, ordered from
 * Top (highest precedence / wins) down to Bottom (base).
 */
export function buildCollapsibleStackTree(
  entryLayerIds: readonly LayerId[],
  byId: ReadonlyMap<LayerId, PromptLayerDef>,
  linearizedLayers?: readonly PromptLayerDef[],
): readonly StackTreeNode[] {
  const effectiveLinearized =
    linearizedLayers ??
    entryLayerIds
      .map((id) => byId.get(id))
      .filter((item): item is PromptLayerDef => item !== undefined);
  const loadOrderMap = new Map<LayerId, number>();
  for (let i = 0; i < effectiveLinearized.length; i += 1) {
    const item = effectiveLinearized[i];
    if (item !== undefined) {
      loadOrderMap.set(item.id, i + 1);
    }
  }

  function buildNode(
    layerId: LayerId,
    depth: number,
    isExplicit: boolean,
    parentPath: string,
    ancestors: ReadonlySet<LayerId>,
  ): StackTreeNode {
    const treeKey = `${parentPath}/${layerId}`;
    const layer = byId.get(layerId);
    const isCyclicRef = ancestors.has(layerId);
    const occupancy = layer !== undefined ? computeLayerOccupancy(layer) : TRANSPARENT_OCCUPANCY;

    let children: StackTreeNode[] = [];
    if (!isCyclicRef && layer?.includes !== undefined && layer.includes.length > 0) {
      const nextAncestors = new Set<LayerId>(ancestors);
      nextAncestors.add(layerId);
      // Display included dependencies top-to-bottom in precedence order (later include overrides earlier)
      const reversedIncludes = [...layer.includes].reverse();
      children = reversedIncludes.map((depId, idx) =>
        buildNode(depId, depth + 1, false, `${treeKey}[${idx}]`, nextAncestors),
      );
    }

    return {
      treeKey,
      layerId,
      title: layer?.title ?? layerId,
      ...(layer !== undefined ? { layer } : {}),
      loadOrder: loadOrderMap.get(layerId) ?? null,
      depth,
      isExplicit,
      isCyclicRef,
      occupancy,
      children,
    };
  }

  // Top explicit entry sits at top (highest precedence / wins)
  return [...entryLayerIds]
    .reverse()
    .map((layerId, idx) => buildNode(layerId, 0, true, `root[${idx}]`, new Set<LayerId>()));
}

/**
 * Counts distinct non-cyclic descendant layers enclosed inside a `StackTreeNode`
 * (driving the `vrecipe` black-box dependency badge count).
 */
export function countDistinctDescendantLayers(node: Readonly<StackTreeNode>): number {
  const seen = new Set<LayerId>();
  const visit = (children: readonly StackTreeNode[]): void => {
    for (const child of children) {
      if (!child.isCyclicRef) {
        seen.add(child.layerId);
        visit(child.children);
      }
    }
  };
  visit(node.children);
  return seen.size;
}
