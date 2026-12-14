import { z } from 'zod';
import {
  assetUriSchema,
  casSha256Schema,
  characterIdSchema,
  jsonObjectSchema,
  layerIdSchema,
  workspaceRelPathSchema,
} from '../ids/schemas.ts';
import { DomainError, type JsonObject, type LayerId, parseLayerId } from '../ids.ts';
import {
  type CapabilityConfigValue,
  type CastActorProfile,
  type FoldedLayerComposition,
  inferSectionSlotFromLegacyOrder,
  type LayerArchetype,
  type LayerKind,
  type LayerOpeningDef,
  type LayerProvenanceEntry,
  type LayerProvenanceReport,
  type LayerSectionPatch,
  type LayerSectionSlot,
  type LayerTriggerPatch,
  normalizeFolderPath,
  normalizeLayerTags,
  normalizeSectionAnchors,
  type PlayerPersonaDef,
  type PromptLayerDef,
  type RemoteLayerInputLock,
  type ResolvedLayerSection,
  type ResolvedLayerTrigger,
  readOpeningsCapability,
  type SandboxMechanicScriptDef,
  type SandboxPermissionsDef,
  type SandboxUiLayoutMode,
  type SandboxUiSurfaceDef,
  type SecondaryAnchorsDef,
  type TriggerLifecycleDef,
  VIRTUALISM_CORE_TOOL_NAMES,
} from '../layer.ts';
import {
  characterPresentationSchema,
  narrativeSegmentSchema,
  stateContractDefSchema,
  stateContractPatchDefSchema,
} from '../manifest/schemas.ts';

export const layerKindSchema: z.ZodType<LayerKind> = z.enum(['vlayer', 'vrecipe']);

export const layerSectionSlotSchema: z.ZodType<LayerSectionSlot> = z.enum([
  'preamble',
  'body',
  'postamble',
]);

/** @deprecated Transitional Wave 1 shim — use `layerKindSchema`, `folder`, and `tags`. */
export const layerArchetypeSchema: z.ZodType<LayerArchetype> = z.enum([
  'persona',
  'lore',
  'rules',
  'preset',
  'story',
  'tweak',
  'recipe',
]);

const FORBIDDEN_RECORD_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'prototype',
  'constructor',
]);

export const layerFolderSchema: z.ZodType<string | undefined, string> = z
  .string()
  .superRefine((raw, ctx) => {
    try {
      normalizeFolderPath(raw);
    } catch (error) {
      ctx.addIssue({
        code: 'custom',
        message: error instanceof Error ? error.message : 'Invalid folder path',
      });
    }
  })
  .transform((raw) => normalizeFolderPath(raw));

function isHttpOrHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export const remoteLayerInputLockSchema: z.ZodType<RemoteLayerInputLock> = z
  .object({
    url: z.string().url().refine(isHttpOrHttpsUrl, 'Remote input URL must use http:// or https://'),
    sha256: casSha256Schema.optional(),
  })
  .transform(
    (raw): RemoteLayerInputLock => ({
      url: raw.url,
      ...(raw.sha256 !== undefined ? { sha256: raw.sha256 } : {}),
    }),
  );

export const sandboxMechanicScriptDefSchema: z.ZodType<SandboxMechanicScriptDef> = z
  .object({
    id: z.string().min(1),
    description: z.string().optional(),
    code: z.string(),
  })
  .transform(
    (raw): SandboxMechanicScriptDef => ({
      id: raw.id,
      ...(raw.description !== undefined ? { description: raw.description } : {}),
      code: raw.code,
    }),
  );

export const sandboxUiLayoutModeSchema: z.ZodType<SandboxUiLayoutMode> = z.enum([
  'hud',
  'sidebar',
  'stage',
]);

export const sandboxUiSurfaceDefSchema: z.ZodType<SandboxUiSurfaceDef> = z
  .object({
    title: z.string().min(1).optional(),
    html: z.string(),
    heightPx: z.number().int().positive().optional(),
    mode: sandboxUiLayoutModeSchema.optional(),
    entryPath: workspaceRelPathSchema.optional(),
    assetAliases: z.record(z.string().min(1), assetUriSchema).optional(),
  })
  .transform(
    (raw): SandboxUiSurfaceDef => ({
      ...(raw.title !== undefined ? { title: raw.title } : {}),
      html: raw.html,
      ...(raw.heightPx !== undefined ? { heightPx: raw.heightPx } : {}),
      ...(raw.mode !== undefined ? { mode: raw.mode } : {}),
      ...(raw.entryPath !== undefined ? { entryPath: raw.entryPath } : {}),
      ...(raw.assetAliases !== undefined ? { assetAliases: raw.assetAliases } : {}),
    }),
  );

export const sandboxPermissionsDefSchema: z.ZodType<SandboxPermissionsDef> = z
  .object({
    storage: z.boolean().optional(),
    net: z.array(z.string().min(1)).optional(),
    llm: z.boolean().optional(),
  })
  .transform((raw): SandboxPermissionsDef => {
    let normalizedNet: readonly string[] | undefined;
    if (raw.net !== undefined) {
      const seen = new Set<string>();
      const hosts: string[] = [];
      for (const item of raw.net) {
        const host = item.trim().toLowerCase();
        if (host.length === 0 || seen.has(host)) {
          continue;
        }
        seen.add(host);
        hosts.push(host);
      }
      normalizedNet = hosts;
    }
    return {
      ...(raw.storage !== undefined ? { storage: raw.storage } : {}),
      ...(normalizedNet !== undefined ? { net: normalizedNet } : {}),
      ...(raw.llm !== undefined ? { llm: raw.llm } : {}),
    };
  });

const remoteInputsRecordSchema: z.ZodType<Readonly<Record<LayerId, RemoteLayerInputLock>>> = z
  .record(z.string(), remoteLayerInputLockSchema)
  .superRefine((raw, ctx) => {
    for (const key of Object.keys(raw)) {
      if (FORBIDDEN_RECORD_KEYS.has(key) || !layerIdSchema.safeParse(key).success) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `Invalid remoteInputs LayerId key "${key}"`,
        });
      }
    }
  })
  .transform((raw): Readonly<Record<LayerId, RemoteLayerInputLock>> => {
    const out: Record<LayerId, RemoteLayerInputLock> = {};
    for (const [key, value] of Object.entries(raw)) {
      if (!FORBIDDEN_RECORD_KEYS.has(key) && Object.hasOwn(raw, key)) {
        out[parseLayerId(key)] = value;
      }
    }
    return out;
  });

export const layerSectionPatchSchema: z.ZodType<LayerSectionPatch> = z
  .object({
    slot: layerSectionSlotSchema.optional(),
    before: z.array(z.string().min(1)).nullable().optional(),
    after: z.array(z.string().min(1)).nullable().optional(),
    order: z.number().finite().optional(),
    title: z.string().min(1).optional(),
    mode: z.enum(['replace', 'append', 'prepend']).optional(),
    content: z.string(),
    actor: characterIdSchema.optional(),
  })
  .transform((raw): LayerSectionPatch => {
    const normalizedBefore = raw.before === null ? null : normalizeSectionAnchors(raw.before);
    const normalizedAfter = raw.after === null ? null : normalizeSectionAnchors(raw.after);
    return {
      ...(raw.slot !== undefined ? { slot: raw.slot } : {}),
      ...(normalizedBefore !== undefined ? { before: normalizedBefore } : {}),
      ...(normalizedAfter !== undefined ? { after: normalizedAfter } : {}),
      ...(raw.order !== undefined ? { order: raw.order } : {}),
      ...(raw.title !== undefined ? { title: raw.title } : {}),
      ...(raw.mode !== undefined ? { mode: raw.mode } : {}),
      content: raw.content,
      ...(raw.actor !== undefined ? { actor: raw.actor } : {}),
    };
  });

const secondaryAnchorsSchema: z.ZodType<SecondaryAnchorsDef> = z.object({
  mode: z.enum(['all', 'none']),
  keywords: z.array(z.string().min(1)),
});

const triggerLifecycleSchema: z.ZodType<TriggerLifecycleDef> = z
  .object({
    stickyTurns: z.number().int().nonnegative().optional(),
    cooldownTurns: z.number().int().nonnegative().optional(),
    inclusionGroup: z
      .object({
        group: z.string().min(1),
        priority: z.number().finite(),
      })
      .optional(),
  })
  .transform(
    (raw): TriggerLifecycleDef => ({
      ...(raw.stickyTurns !== undefined ? { stickyTurns: raw.stickyTurns } : {}),
      ...(raw.cooldownTurns !== undefined ? { cooldownTurns: raw.cooldownTurns } : {}),
      ...(raw.inclusionGroup !== undefined ? { inclusionGroup: raw.inclusionGroup } : {}),
    }),
  );

export const layerTriggerPatchSchema: z.ZodType<LayerTriggerPatch> = z
  .object({
    order: z.number().finite().optional(),
    content: z.string().optional(),
    guard: z.string().min(1).nullable().optional(),
    anchors: z.array(z.string().min(1)).optional(),
    secondaryAnchors: secondaryAnchorsSchema.nullable().optional(),
    cue: z.string().min(1).nullable().optional(),
    scanWindowTurns: z.number().int().positive().optional(),
    allowRecursion: z.boolean().optional(),
    lifecycle: triggerLifecycleSchema.nullable().optional(),
    channel: z.enum(['lore', 'rule']).optional(),
    actor: characterIdSchema.optional(),
  })
  .transform(
    (raw): LayerTriggerPatch => ({
      ...(raw.order !== undefined ? { order: raw.order } : {}),
      ...(raw.content !== undefined ? { content: raw.content } : {}),
      ...(raw.guard !== undefined ? { guard: raw.guard } : {}),
      ...(raw.anchors !== undefined ? { anchors: raw.anchors } : {}),
      ...(raw.secondaryAnchors !== undefined ? { secondaryAnchors: raw.secondaryAnchors } : {}),
      ...(raw.cue !== undefined ? { cue: raw.cue } : {}),
      ...(raw.scanWindowTurns !== undefined ? { scanWindowTurns: raw.scanWindowTurns } : {}),
      ...(raw.allowRecursion !== undefined ? { allowRecursion: raw.allowRecursion } : {}),
      ...(raw.lifecycle !== undefined ? { lifecycle: raw.lifecycle } : {}),
      ...(raw.channel !== undefined ? { channel: raw.channel } : {}),
      ...(raw.actor !== undefined ? { actor: raw.actor } : {}),
    }),
  );

const capabilityConfigValueSchema: z.ZodType<CapabilityConfigValue> = z.union([
  z.boolean(),
  jsonObjectSchema,
]);

const activeCapabilityValueSchema: z.ZodType<true | JsonObject> = z.union([
  z.literal(true),
  jsonObjectSchema,
]);

export const castActorProfileSchema: z.ZodType<CastActorProfile> = z
  .object({
    id: characterIdSchema,
    name: z.string().min(1),
    aliases: z.array(z.string().min(1)).optional(),
    presentation: characterPresentationSchema,
  })
  .transform(
    (raw): CastActorProfile => ({
      id: raw.id,
      name: raw.name,
      ...(raw.aliases !== undefined ? { aliases: raw.aliases } : {}),
      presentation: raw.presentation,
    }),
  );

export const playerPersonaSchema: z.ZodType<PlayerPersonaDef> = z
  .object({
    name: z.string().min(1),
    description: z.string().optional(),
  })
  .transform(
    (raw): PlayerPersonaDef => ({
      name: raw.name,
      ...(raw.description !== undefined ? { description: raw.description } : {}),
    }),
  );

export const layerOpeningDefSchema: z.ZodType<LayerOpeningDef> = z
  .object({
    id: z.string().min(1),
    order: z.number().finite().optional(),
    title: z.string().min(1),
    segments: z.array(narrativeSegmentSchema),
    stateOverrides: jsonObjectSchema.optional(),
  })
  .transform(
    (raw): LayerOpeningDef => ({
      id: raw.id,
      ...(raw.order !== undefined ? { order: raw.order } : {}),
      title: raw.title,
      segments: raw.segments,
      ...(raw.stateOverrides !== undefined ? { stateOverrides: raw.stateOverrides } : {}),
    }),
  );

export const promptLayerDefSchema: z.ZodType<PromptLayerDef> = z
  .object({
    id: layerIdSchema,
    version: z.string().min(1),
    title: z.string().min(1),
    summary: z.string().optional(),
    kind: layerKindSchema.optional(),
    ownerProjectId: layerIdSchema.optional(),
    folder: layerFolderSchema.optional(),
    tags: z.array(z.string()).optional(),
    archetype: layerArchetypeSchema.optional(),
    playable: z.boolean().optional(),
    includes: z.array(layerIdSchema).optional(),
    remoteInputs: remoteInputsRecordSchema.optional(),
    sectionOrder: z.array(z.string().min(1)).nullable().optional(),
    sections: z.record(z.string().min(1), layerSectionPatchSchema.nullable()).optional(),
    triggers: z.record(z.string().min(1), layerTriggerPatchSchema.nullable()).optional(),
    state: stateContractPatchDefSchema.optional(),
    capabilities: z.record(z.string().min(1), capabilityConfigValueSchema.nullable()).optional(),
    tables: z.record(z.string().min(1), jsonObjectSchema.nullable()).optional(),
    scripts: z.record(z.string().min(1), sandboxMechanicScriptDefSchema.nullable()).optional(),
    sandboxUi: sandboxUiSurfaceDefSchema.nullable().optional(),
    permissions: sandboxPermissionsDefSchema.nullable().optional(),
  })
  .transform((raw): PromptLayerDef => {
    const resolvedKind: LayerKind =
      raw.kind ??
      (raw.playable === false
        ? 'vlayer'
        : raw.playable === true ||
            raw.archetype === 'recipe' ||
            raw.archetype === 'story' ||
            readOpeningsCapability(raw.capabilities).length > 0
          ? 'vrecipe'
          : 'vlayer');
    const resolvedOwnerProjectId =
      raw.ownerProjectId !== undefined && raw.ownerProjectId !== raw.id
        ? raw.ownerProjectId
        : undefined;
    const normalizedTags = normalizeLayerTags(raw.tags);
    const normalizedSectionOrder =
      raw.sectionOrder === null ? null : normalizeSectionAnchors(raw.sectionOrder);

    return {
      id: raw.id,
      version: raw.version,
      title: raw.title,
      ...(raw.summary !== undefined ? { summary: raw.summary } : {}),
      kind: resolvedKind,
      ...(resolvedOwnerProjectId !== undefined ? { ownerProjectId: resolvedOwnerProjectId } : {}),
      ...(raw.folder !== undefined ? { folder: raw.folder } : {}),
      ...(normalizedTags !== undefined ? { tags: normalizedTags } : {}),
      ...(raw.archetype !== undefined ? { archetype: raw.archetype } : {}),
      ...(raw.playable !== undefined ? { playable: raw.playable } : {}),
      ...(raw.includes !== undefined ? { includes: raw.includes } : {}),
      ...(raw.remoteInputs !== undefined ? { remoteInputs: raw.remoteInputs } : {}),
      ...(normalizedSectionOrder !== undefined ? { sectionOrder: normalizedSectionOrder } : {}),
      ...(raw.sections !== undefined ? { sections: raw.sections } : {}),
      ...(raw.triggers !== undefined ? { triggers: raw.triggers } : {}),
      ...(raw.state !== undefined ? { state: raw.state } : {}),
      ...(raw.capabilities !== undefined ? { capabilities: raw.capabilities } : {}),
      ...(raw.tables !== undefined ? { tables: raw.tables } : {}),
      ...(raw.scripts !== undefined ? { scripts: raw.scripts } : {}),
      ...(raw.sandboxUi !== undefined ? { sandboxUi: raw.sandboxUi } : {}),
      ...(raw.permissions !== undefined ? { permissions: raw.permissions } : {}),
    };
  });

export const resolvedLayerSectionSchema: z.ZodType<ResolvedLayerSection> = z
  .object({
    id: z.string().min(1),
    slot: layerSectionSlotSchema.optional(),
    before: z.array(z.string().min(1)).optional(),
    after: z.array(z.string().min(1)).optional(),
    order: z.number().finite(),
    title: z.string().min(1).optional(),
    content: z.string(),
    actor: characterIdSchema.optional(),
  })
  .transform((raw): ResolvedLayerSection => {
    const normalizedBefore = normalizeSectionAnchors(raw.before, raw.id);
    const normalizedAfter = normalizeSectionAnchors(raw.after, raw.id);
    return {
      id: raw.id,
      slot: raw.slot ?? inferSectionSlotFromLegacyOrder(raw.order),
      ...(normalizedBefore !== undefined ? { before: normalizedBefore } : {}),
      ...(normalizedAfter !== undefined ? { after: normalizedAfter } : {}),
      order: raw.order,
      ...(raw.title !== undefined ? { title: raw.title } : {}),
      content: raw.content,
      ...(raw.actor !== undefined ? { actor: raw.actor } : {}),
    };
  });

export const resolvedLayerTriggerSchema: z.ZodType<ResolvedLayerTrigger> = z
  .object({
    id: z.string().min(1),
    order: z.number().finite(),
    content: z.string(),
    guard: z.string().min(1).optional(),
    anchors: z.array(z.string().min(1)),
    secondaryAnchors: secondaryAnchorsSchema.optional(),
    cue: z.string().min(1).optional(),
    scanWindowTurns: z.number().int().positive().optional(),
    allowRecursion: z.boolean().optional(),
    lifecycle: triggerLifecycleSchema.optional(),
    channel: z.enum(['lore', 'rule']),
    actor: characterIdSchema.optional(),
  })
  .transform(
    (raw): ResolvedLayerTrigger => ({
      id: raw.id,
      order: raw.order,
      content: raw.content,
      ...(raw.guard !== undefined ? { guard: raw.guard } : {}),
      anchors: raw.anchors,
      ...(raw.secondaryAnchors !== undefined ? { secondaryAnchors: raw.secondaryAnchors } : {}),
      ...(raw.cue !== undefined ? { cue: raw.cue } : {}),
      ...(raw.scanWindowTurns !== undefined ? { scanWindowTurns: raw.scanWindowTurns } : {}),
      ...(raw.allowRecursion !== undefined ? { allowRecursion: raw.allowRecursion } : {}),
      ...(raw.lifecycle !== undefined ? { lifecycle: raw.lifecycle } : {}),
      channel: raw.channel,
      ...(raw.actor !== undefined ? { actor: raw.actor } : {}),
    }),
  );

const provenanceEntrySchema: z.ZodType<LayerProvenanceEntry> = z.object({
  key: z.string().min(1),
  originLayerId: layerIdSchema,
  winningLayerId: layerIdSchema,
  active: z.boolean(),
  steps: z.array(
    z.object({
      layerId: layerIdSchema,
      action: z.enum(['insert', 'replace', 'append', 'prepend', 'patch', 'remove']),
    }),
  ),
});

export const layerProvenanceReportSchema: z.ZodType<LayerProvenanceReport> = z
  .object({
    sections: z.record(z.string(), provenanceEntrySchema),
    triggers: z.record(z.string(), provenanceEntrySchema),
    stateFields: z.record(z.string(), provenanceEntrySchema),
    capabilities: z.record(z.string(), provenanceEntrySchema),
    tables: z.record(z.string(), provenanceEntrySchema).optional(),
    scripts: z.record(z.string(), provenanceEntrySchema).optional(),
  })
  .transform(
    (raw): LayerProvenanceReport => ({
      sections: raw.sections,
      triggers: raw.triggers,
      stateFields: raw.stateFields,
      capabilities: raw.capabilities,
      ...(raw.tables !== undefined ? { tables: raw.tables } : {}),
      ...(raw.scripts !== undefined ? { scripts: raw.scripts } : {}),
    }),
  );

export const foldedLayerCompositionSchema: z.ZodType<FoldedLayerComposition> = z
  .object({
    layerOrder: z.array(layerIdSchema),
    sectionOrder: z.array(z.string().min(1)).optional(),
    sections: z.array(resolvedLayerSectionSchema),
    triggers: z.array(resolvedLayerTriggerSchema),
    stateContract: stateContractDefSchema.optional(),
    initialWorldState: jsonObjectSchema,
    hasStateTracking: z.boolean(),
    capabilities: z.record(z.string().min(1), activeCapabilityValueSchema),
    tables: z.record(z.string().min(1), jsonObjectSchema),
    scripts: z.record(z.string().min(1), sandboxMechanicScriptDefSchema),
    sandboxUi: sandboxUiSurfaceDefSchema.optional(),
    permissions: sandboxPermissionsDefSchema.optional(),
    activeToolNames: z.array(z.enum(VIRTUALISM_CORE_TOOL_NAMES)),
    provenance: layerProvenanceReportSchema,
  })
  .transform((raw): FoldedLayerComposition => {
    const normalizedSectionOrder = normalizeSectionAnchors(raw.sectionOrder);
    return {
      layerOrder: raw.layerOrder,
      ...(normalizedSectionOrder !== undefined ? { sectionOrder: normalizedSectionOrder } : {}),
      sections: raw.sections,
      triggers: raw.triggers,
      ...(raw.stateContract !== undefined ? { stateContract: raw.stateContract } : {}),
      initialWorldState: raw.initialWorldState,
      hasStateTracking: raw.hasStateTracking,
      capabilities: raw.capabilities,
      tables: raw.tables,
      scripts: raw.scripts,
      ...(raw.sandboxUi !== undefined ? { sandboxUi: raw.sandboxUi } : {}),
      ...(raw.permissions !== undefined ? { permissions: raw.permissions } : {}),
      activeToolNames: raw.activeToolNames,
      provenance: raw.provenance,
    };
  });

/** @throws {DomainError} `INVALID_LAYER_DEF` */
export function parsePromptLayerDef(raw: unknown): PromptLayerDef {
  const result = promptLayerDefSchema.safeParse(raw);
  if (!result.success) {
    throw new DomainError('INVALID_LAYER_DEF', result.error.message, { cause: result.error });
  }
  return result.data;
}
