import { z } from 'zod';
import {
  casAssetUriSchema,
  characterIdSchema,
  jsonObjectSchema,
  layerIdSchema,
} from '../ids/schemas.ts';
import { type CharacterId, DomainError, type JsonObject } from '../ids.ts';
import type {
  CapabilityConfigValue,
  FoldedLayerComposition,
  LayerActorProfile,
  LayerArchetype,
  LayerProvenanceEntry,
  LayerProvenanceReport,
  LayerSectionPatch,
  LayerTriggerPatch,
  PlayerPersonaDef,
  PromptLayerDef,
  RawLayerActorProfile,
  RawPromptLayerDef,
  ResolvedLayerSection,
  ResolvedLayerTrigger,
  SecondaryAnchorsDef,
  TriggerLifecycleDef,
} from '../layer.ts';
import {
  scenarioOpeningDefSchema,
  stateContractDefSchema,
  stateContractPatchDefSchema,
} from '../manifest/schemas.ts';
import type { CharacterPresentationDef, RawCharacterPresentationDef } from '../manifest.ts';

export const layerArchetypeSchema: z.ZodType<LayerArchetype> = z.enum([
  'persona',
  'lore',
  'rules',
  'preset',
  'story',
  'tweak',
  'recipe',
]);

export const layerSectionPatchSchema: z.ZodType<LayerSectionPatch> = z
  .object({
    order: z.number().finite().optional(),
    title: z.string().min(1).optional(),
    mode: z.enum(['replace', 'append', 'prepend']).optional(),
    content: z.string(),
    actor: characterIdSchema.optional(),
  })
  .transform(
    (raw): LayerSectionPatch => ({
      ...(raw.order !== undefined ? { order: raw.order } : {}),
      ...(raw.title !== undefined ? { title: raw.title } : {}),
      ...(raw.mode !== undefined ? { mode: raw.mode } : {}),
      content: raw.content,
      ...(raw.actor !== undefined ? { actor: raw.actor } : {}),
    }),
  );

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

const voiceSchema = z
  .object({
    providerId: z.string().min(1).optional(),
    voiceId: z.string().min(1).optional(),
  })
  .transform((raw) => ({
    ...(raw.providerId !== undefined ? { providerId: raw.providerId } : {}),
    ...(raw.voiceId !== undefined ? { voiceId: raw.voiceId } : {}),
  }));

const casPresentationSchema: z.ZodType<CharacterPresentationDef> = z
  .object({
    avatar: casAssetUriSchema,
    sprites: z.record(z.string().min(1), casAssetUriSchema).optional(),
    accentHue: z.number().min(0).max(360).optional(),
    voice: voiceSchema.optional(),
  })
  .transform(
    (raw): CharacterPresentationDef => ({
      avatar: raw.avatar,
      ...(raw.sprites !== undefined ? { sprites: raw.sprites } : {}),
      ...(raw.accentHue !== undefined ? { accentHue: raw.accentHue } : {}),
      ...(raw.voice !== undefined ? { voice: raw.voice } : {}),
    }),
  );

const rawPresentationSchema: z.ZodType<RawCharacterPresentationDef> = z
  .object({
    avatar: z.string().min(1),
    sprites: z.record(z.string().min(1), z.string().min(1)).optional(),
    accentHue: z.number().min(0).max(360).optional(),
    voice: voiceSchema.optional(),
  })
  .transform(
    (raw): RawCharacterPresentationDef => ({
      avatar: raw.avatar,
      ...(raw.sprites !== undefined ? { sprites: raw.sprites } : {}),
      ...(raw.accentHue !== undefined ? { accentHue: raw.accentHue } : {}),
      ...(raw.voice !== undefined ? { voice: raw.voice } : {}),
    }),
  );

export const layerActorProfileSchema: z.ZodType<LayerActorProfile> = z
  .object({
    id: characterIdSchema,
    name: z.string().min(1),
    aliases: z.array(z.string().min(1)).optional(),
    presentation: casPresentationSchema,
  })
  .transform(
    (raw): LayerActorProfile => ({
      id: raw.id,
      name: raw.name,
      ...(raw.aliases !== undefined ? { aliases: raw.aliases } : {}),
      presentation: raw.presentation,
    }),
  );

export const rawLayerActorProfileSchema: z.ZodType<RawLayerActorProfile> = z
  .object({
    id: characterIdSchema,
    name: z.string().min(1),
    aliases: z.array(z.string().min(1)).optional(),
    presentation: rawPresentationSchema,
  })
  .transform(
    (raw): RawLayerActorProfile => ({
      id: raw.id,
      name: raw.name,
      ...(raw.aliases !== undefined ? { aliases: raw.aliases } : {}),
      presentation: raw.presentation,
    }),
  );

const playerPersonaSchema: z.ZodType<PlayerPersonaDef> = z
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

const openingsPatchSchema = z
  .object({
    upsert: z.array(scenarioOpeningDefSchema).optional(),
    removeIds: z.array(z.string().min(1)).optional(),
  })
  .transform((raw) => ({
    ...(raw.upsert !== undefined ? { upsert: raw.upsert } : {}),
    ...(raw.removeIds !== undefined ? { removeIds: raw.removeIds } : {}),
  }));

function normalizeActorsRecord<T extends { readonly id: CharacterId }>(
  rawActors: Readonly<Record<string, T | null>>,
): Readonly<Record<CharacterId, T | null>> {
  const out: Record<CharacterId, T | null> = {};
  for (const [rawKey, val] of Object.entries(rawActors)) {
    const parsedKey = characterIdSchema.parse(rawKey);
    out[parsedKey] = val;
  }
  return out;
}

export const promptLayerDefSchema: z.ZodType<PromptLayerDef> = z
  .object({
    id: layerIdSchema,
    version: z.string().min(1),
    title: z.string().min(1),
    summary: z.string().optional(),
    archetype: layerArchetypeSchema.optional(),
    includes: z.array(layerIdSchema).optional(),
    sections: z.record(z.string().min(1), layerSectionPatchSchema.nullable()).optional(),
    triggers: z.record(z.string().min(1), layerTriggerPatchSchema.nullable()).optional(),
    state: stateContractPatchDefSchema.optional(),
    capabilities: z.record(z.string().min(1), capabilityConfigValueSchema).optional(),
    openings: openingsPatchSchema.optional(),
    actors: z.record(z.string().min(1), layerActorProfileSchema.nullable()).optional(),
    playerPersona: playerPersonaSchema.nullable().optional(),
  })
  .transform(
    (raw): PromptLayerDef => ({
      id: raw.id,
      version: raw.version,
      title: raw.title,
      ...(raw.summary !== undefined ? { summary: raw.summary } : {}),
      ...(raw.archetype !== undefined ? { archetype: raw.archetype } : {}),
      ...(raw.includes !== undefined ? { includes: raw.includes } : {}),
      ...(raw.sections !== undefined ? { sections: raw.sections } : {}),
      ...(raw.triggers !== undefined ? { triggers: raw.triggers } : {}),
      ...(raw.state !== undefined ? { state: raw.state } : {}),
      ...(raw.capabilities !== undefined ? { capabilities: raw.capabilities } : {}),
      ...(raw.openings !== undefined ? { openings: raw.openings } : {}),
      ...(raw.actors !== undefined ? { actors: normalizeActorsRecord(raw.actors) } : {}),
      ...(raw.playerPersona !== undefined ? { playerPersona: raw.playerPersona } : {}),
    }),
  );

export const rawPromptLayerDefSchema: z.ZodType<RawPromptLayerDef> = z
  .object({
    id: layerIdSchema,
    version: z.string().min(1),
    title: z.string().min(1),
    summary: z.string().optional(),
    archetype: layerArchetypeSchema.optional(),
    includes: z.array(layerIdSchema).optional(),
    sections: z.record(z.string().min(1), layerSectionPatchSchema.nullable()).optional(),
    triggers: z.record(z.string().min(1), layerTriggerPatchSchema.nullable()).optional(),
    state: stateContractPatchDefSchema.optional(),
    capabilities: z.record(z.string().min(1), capabilityConfigValueSchema).optional(),
    openings: openingsPatchSchema.optional(),
    actors: z.record(z.string().min(1), rawLayerActorProfileSchema.nullable()).optional(),
    playerPersona: playerPersonaSchema.nullable().optional(),
  })
  .transform(
    (raw): RawPromptLayerDef => ({
      id: raw.id,
      version: raw.version,
      title: raw.title,
      ...(raw.summary !== undefined ? { summary: raw.summary } : {}),
      ...(raw.archetype !== undefined ? { archetype: raw.archetype } : {}),
      ...(raw.includes !== undefined ? { includes: raw.includes } : {}),
      ...(raw.sections !== undefined ? { sections: raw.sections } : {}),
      ...(raw.triggers !== undefined ? { triggers: raw.triggers } : {}),
      ...(raw.state !== undefined ? { state: raw.state } : {}),
      ...(raw.capabilities !== undefined ? { capabilities: raw.capabilities } : {}),
      ...(raw.openings !== undefined ? { openings: raw.openings } : {}),
      ...(raw.actors !== undefined ? { actors: normalizeActorsRecord(raw.actors) } : {}),
      ...(raw.playerPersona !== undefined ? { playerPersona: raw.playerPersona } : {}),
    }),
  );

export const resolvedLayerSectionSchema: z.ZodType<ResolvedLayerSection> = z
  .object({
    id: z.string().min(1),
    order: z.number().finite(),
    title: z.string().min(1).optional(),
    content: z.string(),
    actor: characterIdSchema.optional(),
  })
  .transform(
    (raw): ResolvedLayerSection => ({
      id: raw.id,
      order: raw.order,
      ...(raw.title !== undefined ? { title: raw.title } : {}),
      content: raw.content,
      ...(raw.actor !== undefined ? { actor: raw.actor } : {}),
    }),
  );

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

export const layerProvenanceReportSchema: z.ZodType<LayerProvenanceReport> = z.object({
  sections: z.record(z.string(), provenanceEntrySchema),
  triggers: z.record(z.string(), provenanceEntrySchema),
  stateFields: z.record(z.string(), provenanceEntrySchema),
  capabilities: z.record(z.string(), provenanceEntrySchema),
});

export const foldedLayerCompositionSchema: z.ZodType<FoldedLayerComposition> = z
  .object({
    layerOrder: z.array(layerIdSchema),
    sections: z.array(resolvedLayerSectionSchema),
    triggers: z.array(resolvedLayerTriggerSchema),
    stateContract: stateContractDefSchema.optional(),
    initialWorldState: jsonObjectSchema,
    hasStateTracking: z.boolean(),
    capabilities: z.record(z.string().min(1), activeCapabilityValueSchema),
    activeToolNames: z.array(z.enum(['commit_turn_effects', 'render_a2ui', 'resolve_mechanic'])),
    openings: z.array(scenarioOpeningDefSchema),
    actors: z.record(z.string().min(1), layerActorProfileSchema),
    playerPersona: playerPersonaSchema.optional(),
    provenance: layerProvenanceReportSchema,
  })
  .transform((raw): FoldedLayerComposition => {
    const typedActors: Record<CharacterId, LayerActorProfile> = {};
    for (const [k, v] of Object.entries(raw.actors)) {
      typedActors[characterIdSchema.parse(k)] = v;
    }
    return {
      layerOrder: raw.layerOrder,
      sections: raw.sections,
      triggers: raw.triggers,
      ...(raw.stateContract !== undefined ? { stateContract: raw.stateContract } : {}),
      initialWorldState: raw.initialWorldState,
      hasStateTracking: raw.hasStateTracking,
      capabilities: raw.capabilities,
      activeToolNames: raw.activeToolNames,
      openings: raw.openings,
      actors: typedActors,
      ...(raw.playerPersona !== undefined ? { playerPersona: raw.playerPersona } : {}),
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

/** @throws {DomainError} `INVALID_LAYER_DEF` */
export function parseRawPromptLayerDef(raw: unknown): RawPromptLayerDef {
  const result = rawPromptLayerDefSchema.safeParse(raw);
  if (!result.success) {
    throw new DomainError('INVALID_LAYER_DEF', result.error.message, { cause: result.error });
  }
  return result.data;
}
