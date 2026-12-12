import {
  assertNever,
  type CapabilityConfigValue,
  type FoldedLayerComposition,
  foldLayerStack,
  type JsonObject,
  type LayerId,
  type LayerSectionPatch,
  type LayerTriggerPatch,
  linearizeLayerIncludes,
  type PromptLayerDef,
  type SandboxMechanicScriptDef,
  type StateContractPatchDef,
} from '@virtualism/shared';
import {
  hasOwnLayerPatches,
  normalizePromptLayer,
  type StudioStackFocus,
} from './layer-algebra-store.ts';

export type SaveModuleTarget =
  | {
      readonly kind: 'local-layer';
      readonly projectId: LayerId;
      readonly layer: PromptLayerDef;
    }
  | {
      readonly kind: 'project-self';
      readonly project: PromptLayerDef;
    }
  | {
      readonly kind: 'layer-copy';
      readonly sourceLayer: PromptLayerDef;
    };

export interface SaveModuleMetadata {
  readonly id: LayerId;
  readonly title: string;
  readonly summary?: string;
  readonly folder?: string;
  readonly tags?: readonly string[];
}

export type SaveModuleRequest =
  | {
      readonly kind: 'local-layer';
      readonly projectId: LayerId;
      readonly layer: PromptLayerDef;
      readonly meta: SaveModuleMetadata;
      readonly linkToCurrentProject: boolean;
    }
  | {
      readonly kind: 'project-self';
      readonly project: PromptLayerDef;
      readonly meta: SaveModuleMetadata;
      readonly extractAndMount: boolean;
    }
  | {
      readonly kind: 'layer-copy';
      readonly sourceLayer: PromptLayerDef;
      readonly meta: SaveModuleMetadata;
      readonly mergeDependencies: boolean;
    };

export interface SaveModulePlan {
  readonly newModule: PromptLayerDef;
  readonly layersToSave: readonly PromptLayerDef[];
  readonly layerIdToDelete?: LayerId;
  /** Optional focus transition to apply when the active workspace root matches `affectedRootId`. */
  readonly affectedRootId?: LayerId;
  readonly nextFocusIfActive?: StudioStackFocus;
}

/**
 * Counts how many authored primitive entries a layer defines directly (excluding `includes` and metadata).
 */
export function countOwnModulePatchEntries(layer: Readonly<PromptLayerDef>): number {
  return (
    Object.keys(layer.sections ?? {}).length +
    Object.keys(layer.triggers ?? {}).length +
    Object.keys(layer.state?.fieldsPatch ?? {}).length +
    Object.keys(layer.state?.initialStateMerge ?? {}).length +
    Object.keys(layer.capabilities ?? {}).length +
    Object.keys(layer.scripts ?? {}).length +
    Object.keys(layer.tables ?? {}).length +
    (layer.sandboxUi !== undefined ? 1 : 0) +
    (layer.permissions !== undefined ? 1 : 0)
  );
}

/**
 * Extracts only the reusable authored layer patch fields from `source`, stripping
 * `includes`, `ownerProjectId`, and document metadata so the resulting brick is atomic.
 */
function pickAtomicPatchFields(
  source: Readonly<PromptLayerDef>,
): Pick<
  PromptLayerDef,
  | 'sections'
  | 'triggers'
  | 'state'
  | 'scripts'
  | 'tables'
  | 'sandboxUi'
  | 'permissions'
  | 'capabilities'
> {
  const cloned = structuredClone(source);
  return {
    ...(cloned.sections !== undefined ? { sections: cloned.sections } : {}),
    ...(cloned.triggers !== undefined ? { triggers: cloned.triggers } : {}),
    ...(cloned.state !== undefined ? { state: cloned.state } : {}),
    ...(cloned.scripts !== undefined ? { scripts: cloned.scripts } : {}),
    ...(cloned.tables !== undefined ? { tables: cloned.tables } : {}),
    ...(cloned.sandboxUi !== undefined ? { sandboxUi: cloned.sandboxUi } : {}),
    ...(cloned.permissions !== undefined ? { permissions: cloned.permissions } : {}),
    ...(cloned.capabilities !== undefined ? { capabilities: cloned.capabilities } : {}),
  };
}

/**
 * Removes extracted own patch fields from `project` while keeping its identity, metadata,
 * `kind: 'vrecipe'`, `includes`, `remoteInputs`, and `sectionOrder` intact.
 */
function stripExtractedPatchFields(project: Readonly<PromptLayerDef>): PromptLayerDef {
  const {
    sections: _sections,
    triggers: _triggers,
    state: _state,
    scripts: _scripts,
    tables: _tables,
    sandboxUi: _sandboxUi,
    permissions: _permissions,
    capabilities: _capabilities,
    ...rest
  } = structuredClone(project);
  return normalizePromptLayer(rest);
}

/**
 * Materializes a `FoldedLayerComposition` into a self-contained single-layer `vlayer` module
 * with zero external `includes`, preserving sections, triggers, state contract & initial state,
 * capabilities, tables, scripts, custom HTML UI, permissions, and pinned `sectionOrder`.
 */
export function materializeFoldedToModule(
  folded: Readonly<FoldedLayerComposition>,
  meta: Readonly<SaveModuleMetadata>,
  version = '1.0.0',
): PromptLayerDef {
  const sections: Record<string, LayerSectionPatch> = {};
  for (const sec of folded.sections) {
    sections[sec.id] = {
      slot: sec.slot,
      ...(sec.before !== undefined && sec.before.length > 0 ? { before: [...sec.before] } : {}),
      ...(sec.after !== undefined && sec.after.length > 0 ? { after: [...sec.after] } : {}),
      ...(sec.title !== undefined ? { title: sec.title } : {}),
      mode: 'replace',
      content: sec.content,
      ...(sec.actor !== undefined ? { actor: sec.actor } : {}),
    };
  }

  const triggers: Record<string, LayerTriggerPatch> = {};
  for (const trig of folded.triggers) {
    triggers[trig.id] = {
      content: trig.content,
      channel: trig.channel,
      ...(trig.guard !== undefined ? { guard: trig.guard } : {}),
      ...(trig.anchors.length > 0 ? { anchors: [...trig.anchors] } : {}),
      ...(trig.secondaryAnchors !== undefined
        ? { secondaryAnchors: structuredClone(trig.secondaryAnchors) }
        : {}),
      ...(trig.cue !== undefined ? { cue: trig.cue } : {}),
      ...(trig.scanWindowTurns !== undefined ? { scanWindowTurns: trig.scanWindowTurns } : {}),
      ...(trig.allowRecursion !== undefined ? { allowRecursion: trig.allowRecursion } : {}),
      ...(trig.lifecycle !== undefined ? { lifecycle: structuredClone(trig.lifecycle) } : {}),
      ...(trig.actor !== undefined ? { actor: trig.actor } : {}),
    };
  }

  let statePatch: StateContractPatchDef | undefined;
  const hasFields =
    folded.stateContract !== undefined && Object.keys(folded.stateContract.fields).length > 0;
  const hasInitial = Object.keys(folded.initialWorldState).length > 0;
  if (hasFields || hasInitial) {
    statePatch = {
      ...(hasFields && folded.stateContract !== undefined
        ? { fieldsPatch: structuredClone(folded.stateContract.fields) }
        : {}),
      ...(hasInitial ? { initialStateMerge: structuredClone(folded.initialWorldState) } : {}),
    };
  }

  const capabilities: Record<string, CapabilityConfigValue> = {};
  for (const [capId, capVal] of Object.entries(folded.capabilities)) {
    capabilities[capId] = structuredClone(capVal);
  }

  const tables: Record<string, JsonObject> = {};
  for (const [tableKey, tableVal] of Object.entries(folded.tables)) {
    tables[tableKey] = structuredClone(tableVal);
  }

  const scripts: Record<string, SandboxMechanicScriptDef> = {};
  for (const [scriptId, scriptDef] of Object.entries(folded.scripts)) {
    scripts[scriptId] = structuredClone(scriptDef);
  }

  return normalizePromptLayer({
    id: meta.id,
    version,
    title: meta.title,
    kind: 'vlayer',
    ...(meta.summary !== undefined ? { summary: meta.summary } : {}),
    ...(meta.folder !== undefined ? { folder: meta.folder } : {}),
    ...(meta.tags !== undefined ? { tags: meta.tags } : {}),
    ...(folded.sectionOrder !== undefined && folded.sectionOrder.length > 0
      ? { sectionOrder: [...folded.sectionOrder] }
      : {}),
    ...(Object.keys(sections).length > 0 ? { sections } : {}),
    ...(Object.keys(triggers).length > 0 ? { triggers } : {}),
    ...(statePatch !== undefined ? { state: statePatch } : {}),
    ...(Object.keys(capabilities).length > 0 ? { capabilities } : {}),
    ...(Object.keys(tables).length > 0 ? { tables } : {}),
    ...(Object.keys(scripts).length > 0 ? { scripts } : {}),
    ...(folded.sandboxUi !== undefined ? { sandboxUi: structuredClone(folded.sandboxUi) } : {}),
    ...(folded.permissions !== undefined
      ? { permissions: structuredClone(folded.permissions) }
      : {}),
  });
}

function buildMetaFields(meta: Readonly<SaveModuleMetadata>): {
  readonly id: LayerId;
  readonly title: string;
  readonly summary?: string;
  readonly folder?: string;
  readonly tags?: readonly string[];
} {
  return {
    id: meta.id,
    title: meta.title,
    ...(meta.summary !== undefined ? { summary: meta.summary } : {}),
    ...(meta.folder !== undefined ? { folder: meta.folder } : {}),
    ...(meta.tags !== undefined ? { tags: meta.tags } : {}),
  };
}

/**
 * Pure domain planner computing the exact layer mutations (`newModule`, optional `updatedProject`,
 * optional `layerIdToDelete`, and focus transition) for all 3 Save-as-Module workflows.
 */
export function buildSaveModulePlan(
  request: Readonly<SaveModuleRequest>,
  catalog: readonly PromptLayerDef[],
): SaveModulePlan {
  const catalogById = new Map<LayerId, PromptLayerDef>();
  for (const item of catalog) {
    catalogById.set(item.id, item);
  }

  switch (request.kind) {
    case 'local-layer': {
      const freshLocal = catalogById.get(request.layer.id) ?? request.layer;
      const {
        ownerProjectId: _owner,
        summary: _prevSummary,
        folder: _prevFolder,
        tags: _prevTags,
        playable: _playable,
        archetype: _archetype,
        ...restLocal
      } = structuredClone(freshLocal);
      const newModule = normalizePromptLayer({
        ...restLocal,
        ...buildMetaFields(request.meta),
        kind: 'vlayer',
      });

      if (!request.linkToCurrentProject) {
        return {
          newModule,
          layersToSave: [newModule],
        };
      }

      const ownerProject = catalogById.get(request.projectId);
      if (ownerProject === undefined) {
        return {
          newModule,
          layersToSave: [newModule],
        };
      }

      const prevIncludes = ownerProject.includes ?? [];
      const nextIncludes = prevIncludes.includes(freshLocal.id)
        ? prevIncludes.map((depId) => (depId === freshLocal.id ? newModule.id : depId))
        : [...prevIncludes, newModule.id];
      const updatedProject = normalizePromptLayer({
        ...structuredClone(ownerProject),
        includes: nextIncludes,
      });

      return {
        newModule,
        layersToSave: [newModule, updatedProject],
        layerIdToDelete: freshLocal.id,
        affectedRootId: ownerProject.id,
        nextFocusIfActive: { kind: 'base', layerId: newModule.id },
      };
    }

    case 'project-self': {
      const freshProject = catalogById.get(request.project.id) ?? request.project;
      const patchFields = pickAtomicPatchFields(freshProject);
      const newModule = normalizePromptLayer({
        version: freshProject.version || '1.0.0',
        ...buildMetaFields(request.meta),
        kind: 'vlayer',
        ...patchFields,
      });

      if (!request.extractAndMount) {
        return {
          newModule,
          layersToSave: [newModule],
        };
      }

      const strippedProject = stripExtractedPatchFields(freshProject);
      const updatedProject = normalizePromptLayer({
        ...strippedProject,
        kind: 'vrecipe',
        includes: [...(freshProject.includes ?? []), newModule.id],
      });

      return {
        newModule,
        layersToSave: [newModule, updatedProject],
        affectedRootId: freshProject.id,
        nextFocusIfActive: { kind: 'self' },
      };
    }

    case 'layer-copy': {
      const freshSource = catalogById.get(request.sourceLayer.id) ?? request.sourceLayer;
      const sourceIncludes = freshSource.includes ?? [];

      if (request.mergeDependencies && sourceIncludes.length > 0) {
        const lookup = (id: LayerId): PromptLayerDef | undefined =>
          id === freshSource.id ? freshSource : catalogById.get(id);
        let linearizedBases: readonly PromptLayerDef[];
        try {
          linearizedBases = linearizeLayerIncludes(sourceIncludes, lookup);
        } catch {
          linearizedBases = sourceIncludes
            .map((id) => catalogById.get(id))
            .filter((item): item is PromptLayerDef => item !== undefined);
        }
        const folded = foldLayerStack([...linearizedBases, freshSource]);
        const newModule = materializeFoldedToModule(
          folded,
          request.meta,
          freshSource.version || '1.0.0',
        );
        return {
          newModule,
          layersToSave: [newModule],
        };
      }

      const patchFields = pickAtomicPatchFields(freshSource);
      const newModule = normalizePromptLayer({
        version: freshSource.version || '1.0.0',
        ...buildMetaFields(request.meta),
        kind: 'vlayer',
        ...(freshSource.sectionOrder !== undefined
          ? {
              sectionOrder:
                freshSource.sectionOrder === null ? null : [...freshSource.sectionOrder],
            }
          : {}),
        ...patchFields,
      });
      return {
        newModule,
        layersToSave: [newModule],
      };
    }

    default:
      return assertNever(request);
  }
}

export function canExtractProjectSelf(project: Readonly<PromptLayerDef>): boolean {
  return hasOwnLayerPatches(project);
}
