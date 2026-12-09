import { isPlainObject, type LayerId, type PromptLayerDef } from '@virtualism/shared';

export type StudioPrimitiveKey = 'sections' | 'triggers' | 'state' | 'capabilities';

/**
 * The 4 algebraic sheet operators applied by any layer on a primitive plane:
 * - `transparent` (`·`): untouched
 * - `opaque` (`●`): insert / replace
 * - `blend` (`◐`): append / prepend / recursive RFC-7396 merge patch
 * - `cutout` (`✕`): explicit `null` / `false` removal mask
 */
export type GeometricOperator = 'transparent' | 'opaque' | 'blend' | 'cutout';

export interface MatrixCellSummary {
  readonly primaryOperator: GeometricOperator;
  readonly opaqueCount: number;
  readonly blendCount: number;
  readonly cutoutCount: number;
  readonly totalTouches: number;
}

export interface FourDotOccupancy {
  readonly sections: GeometricOperator;
  readonly triggers: GeometricOperator;
  readonly state: GeometricOperator;
  readonly capabilities: GeometricOperator;
}

export interface FilmMatrixRow {
  readonly layerId: LayerId;
  readonly title: string;
  readonly loadOrder: number;
  readonly isDraftOverlay: boolean;
  readonly isExplicit: boolean;
  readonly cells: Readonly<Record<StudioPrimitiveKey, MatrixCellSummary>>;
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

function summarizeCell(
  opaqueCount: number,
  blendCount: number,
  cutoutCount: number,
): MatrixCellSummary {
  const totalTouches = opaqueCount + blendCount + cutoutCount;
  let primaryOperator: GeometricOperator;
  if (totalTouches === 0) {
    primaryOperator = 'transparent';
  } else if (cutoutCount > 0 && opaqueCount === 0 && blendCount === 0) {
    primaryOperator = 'cutout';
  } else if (blendCount > 0 && opaqueCount === 0) {
    primaryOperator = 'blend';
  } else {
    primaryOperator = 'opaque';
  }
  return {
    primaryOperator,
    opaqueCount,
    blendCount,
    cutoutCount,
    totalTouches,
  };
}

/**
 * Computes standalone 4-dot primitive occupancy for a single `PromptLayerDef`
 * (used for Z-axis tree rows and catalog chips).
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

  return {
    sections: summarizeCell(secOpaque, secBlend, secCutout).primaryOperator,
    triggers: summarizeCell(trigOpaque, trigBlend, trigCutout).primaryOperator,
    state: summarizeCell(stateOpaque, stateBlend, stateCutout).primaryOperator,
    capabilities: summarizeCell(capOpaque, capBlend, capCutout).primaryOperator,
  };
}

/**
 * Evaluates the exact bottom-to-top algebraic sheet operators across a linearized layer stack,
 * returning rows ordered Top (highest precedence / wins) down to Bottom (base) for the 2D
 * `(Layer × 4-Primitive)` Geometric Film Matrix.
 */
export function buildFilmMatrixRows(
  orderedLayers: readonly PromptLayerDef[],
  options?: Readonly<{
    readonly explicitIds?: ReadonlySet<LayerId>;
    readonly draftOverlayLayerId?: LayerId;
  }>,
): readonly FilmMatrixRow[] {
  const seenSections = new Set<string>();
  const seenTriggers = new Set<string>();
  const seenStateKeys = new Set<string>();
  const seenCapabilities = new Set<string>();

  const rowsBottomToTop: FilmMatrixRow[] = [];

  for (let i = 0; i < orderedLayers.length; i += 1) {
    const layer = orderedLayers[i];
    if (layer === undefined) {
      continue;
    }

    // 1. Sections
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
          seenSections.delete(key);
        } else {
          const existed = seenSections.has(key);
          if (existed && (patch.mode === 'append' || patch.mode === 'prepend')) {
            secBlend += 1;
          } else {
            secOpaque += 1;
          }
          seenSections.add(key);
        }
      }
    }

    // 2. Triggers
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
          seenTriggers.delete(key);
        } else {
          const existed = seenTriggers.has(key);
          if (existed) {
            trigBlend += 1;
          } else {
            trigOpaque += 1;
          }
          seenTriggers.add(key);
        }
      }
    }

    // 3. State Contract
    let stateOpaque = 0;
    let stateBlend = 0;
    let stateCutout = 0;
    const touchedStateInLayer = new Set<string>();
    if (layer.state?.fieldsPatch !== undefined) {
      for (const [key, fieldVal] of Object.entries(layer.state.fieldsPatch)) {
        if (!Object.hasOwn(layer.state.fieldsPatch, key)) {
          continue;
        }
        touchedStateInLayer.add(key);
        if (fieldVal === null) {
          stateCutout += 1;
          seenStateKeys.delete(key);
        } else {
          stateOpaque += 1;
          seenStateKeys.add(key);
        }
      }
    }
    if (layer.state?.initialStateMerge !== undefined) {
      for (const key of Object.keys(layer.state.initialStateMerge)) {
        if (!Object.hasOwn(layer.state.initialStateMerge, key) || touchedStateInLayer.has(key)) {
          continue;
        }
        if (seenStateKeys.has(key)) {
          stateBlend += 1;
        } else {
          stateOpaque += 1;
          seenStateKeys.add(key);
        }
      }
    }

    // 4. Capabilities (RFC-7396 homomorphic merge)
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
          seenCapabilities.delete(key);
        } else if (isPlainObject(capVal) && seenCapabilities.has(key)) {
          capBlend += 1;
          seenCapabilities.add(key);
        } else {
          capOpaque += 1;
          seenCapabilities.add(key);
        }
      }
    }

    const isDraftOverlay = options?.draftOverlayLayerId === layer.id;
    rowsBottomToTop.push({
      layerId: layer.id,
      title: layer.title,
      loadOrder: i + 1,
      isDraftOverlay,
      isExplicit: !isDraftOverlay && (options?.explicitIds?.has(layer.id) ?? true),
      cells: {
        sections: summarizeCell(secOpaque, secBlend, secCutout),
        triggers: summarizeCell(trigOpaque, trigBlend, trigCutout),
        state: summarizeCell(stateOpaque, stateBlend, stateCutout),
        capabilities: summarizeCell(capOpaque, capBlend, capCutout),
      },
    });
  }

  return rowsBottomToTop.reverse();
}

/**
 * Checks whether adding `candidateDepId` to `targetLayerId.includes` would introduce
 * a direct or transitive cycle in the `includes` DAG.
 */
export function wouldCreateIncludeCycle(
  targetLayerId: LayerId,
  candidateDepId: LayerId,
  byId: ReadonlyMap<LayerId, PromptLayerDef>,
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
  return false;
}

const TRANSPARENT_OCCUPANCY: FourDotOccupancy = {
  sections: 'transparent',
  triggers: 'transparent',
  state: 'transparent',
  capabilities: 'transparent',
};

/**
 * Builds the collapsible Z-axis `includes` DAG tree for the active stack, ordered from
 * Top (highest precedence / wins) down to Bottom (base).
 */
export function buildCollapsibleStackTree(
  entryLayerIds: readonly LayerId[],
  byId: ReadonlyMap<LayerId, PromptLayerDef>,
  linearizedLayers: readonly PromptLayerDef[],
): readonly StackTreeNode[] {
  const loadOrderMap = new Map<LayerId, number>();
  for (let i = 0; i < linearizedLayers.length; i += 1) {
    const item = linearizedLayers[i];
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
