import { z } from 'zod';
import {
  casAssetUriSchema,
  characterIdSchema,
  jsonObjectSchema,
  overlayIdSchema,
  scenarioIdSchema,
  worldIdSchema,
} from '../ids/schemas.ts';
import { DomainError } from '../ids.ts';
import type {
  CharacterDef,
  CharacterPersonaDef,
  CharacterPresentationDef,
  CharacterVoiceDef,
  KeyedListPatch,
  LoreEntryDef,
  OverlayPatchDef,
  OverlayTargetPatch,
  RawCharacterDef,
  RawCharacterPresentationDef,
  RuleBlockDef,
  ScenarioDef,
  ScenarioOpeningDef,
  ScenarioOptionsDef,
  StateContractDef,
  StateContractPatchDef,
  StateFieldSchema,
  Tier0BlockDef,
  VirtualismPackageExt,
  WorldDef,
} from '../manifest.ts';
import type { NarrativeSegment } from '../narrative-xml.ts';

const visibilitySchema = z.enum(['public', 'secret']);

export const stateFieldSchema: z.ZodType<StateFieldSchema> = z.lazy(() =>
  z.discriminatedUnion('kind', [
    z
      .object({
        kind: z.enum(['number', 'integer']),
        visibility: visibilitySchema.optional(),
        min: z.number().finite().optional(),
        max: z.number().finite().optional(),
        maxRef: z.string().min(1).optional(),
        description: z.string().optional(),
      })
      .transform(
        (raw): StateFieldSchema => ({
          kind: raw.kind,
          ...(raw.visibility !== undefined ? { visibility: raw.visibility } : {}),
          ...(raw.min !== undefined ? { min: raw.min } : {}),
          ...(raw.max !== undefined ? { max: raw.max } : {}),
          ...(raw.maxRef !== undefined ? { maxRef: raw.maxRef } : {}),
          ...(raw.description !== undefined ? { description: raw.description } : {}),
        }),
      ),
    z
      .object({
        kind: z.enum(['string', 'boolean']),
        visibility: visibilitySchema.optional(),
        enumValues: z.array(z.string()).optional(),
        description: z.string().optional(),
      })
      .transform(
        (raw): StateFieldSchema => ({
          kind: raw.kind,
          ...(raw.visibility !== undefined ? { visibility: raw.visibility } : {}),
          ...(raw.enumValues !== undefined ? { enumValues: raw.enumValues } : {}),
          ...(raw.description !== undefined ? { description: raw.description } : {}),
        }),
      ),
    z
      .object({
        kind: z.literal('collection'),
        visibility: visibilitySchema.optional(),
        itemFields: z.record(z.string(), stateFieldSchema),
        description: z.string().optional(),
      })
      .transform(
        (raw): StateFieldSchema => ({
          kind: 'collection',
          ...(raw.visibility !== undefined ? { visibility: raw.visibility } : {}),
          itemFields: raw.itemFields,
          ...(raw.description !== undefined ? { description: raw.description } : {}),
        }),
      ),
    z
      .object({
        kind: z.literal('object'),
        visibility: visibilitySchema.optional(),
        properties: z.record(z.string(), stateFieldSchema),
      })
      .transform(
        (raw): StateFieldSchema => ({
          kind: 'object',
          ...(raw.visibility !== undefined ? { visibility: raw.visibility } : {}),
          properties: raw.properties,
        }),
      ),
  ]),
);

export const stateContractDefSchema: z.ZodType<StateContractDef> = z.object({
  fields: z.record(z.string(), stateFieldSchema),
  initialState: jsonObjectSchema,
});

export const tier0BlockDefSchema: z.ZodType<Tier0BlockDef> = z
  .object({
    id: z.string().min(1),
    order: z.number().finite(),
    title: z.string().optional(),
    content: z.string(),
  })
  .transform(
    (raw): Tier0BlockDef => ({
      id: raw.id,
      order: raw.order,
      ...(raw.title !== undefined ? { title: raw.title } : {}),
      content: raw.content,
    }),
  );

export const loreEntryDefSchema: z.ZodType<LoreEntryDef> = z
  .object({
    id: z.string().min(1),
    order: z.number().finite(),
    content: z.string(),
    trigger: z.object({
      keywords: z.array(z.string().min(1)).optional(),
      secondary: z
        .object({
          mode: z.enum(['all', 'none']),
          keywords: z.array(z.string().min(1)),
        })
        .optional(),
      when: z.string().min(1).optional(),
      scanWindowTurns: z.number().int().positive().optional(),
      allowRecursion: z.boolean().optional(),
    }),
    lifecycle: z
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
      .optional(),
  })
  .transform((raw): LoreEntryDef => {
    const trigger: LoreEntryDef['trigger'] = {
      ...(raw.trigger.keywords !== undefined ? { keywords: raw.trigger.keywords } : {}),
      ...(raw.trigger.secondary !== undefined ? { secondary: raw.trigger.secondary } : {}),
      ...(raw.trigger.when !== undefined ? { when: raw.trigger.when } : {}),
      ...(raw.trigger.scanWindowTurns !== undefined
        ? { scanWindowTurns: raw.trigger.scanWindowTurns }
        : {}),
      ...(raw.trigger.allowRecursion !== undefined
        ? { allowRecursion: raw.trigger.allowRecursion }
        : {}),
    };

    const lifecycle: LoreEntryDef['lifecycle'] =
      raw.lifecycle !== undefined
        ? {
            ...(raw.lifecycle.stickyTurns !== undefined
              ? { stickyTurns: raw.lifecycle.stickyTurns }
              : {}),
            ...(raw.lifecycle.cooldownTurns !== undefined
              ? { cooldownTurns: raw.lifecycle.cooldownTurns }
              : {}),
            ...(raw.lifecycle.inclusionGroup !== undefined
              ? { inclusionGroup: raw.lifecycle.inclusionGroup }
              : {}),
          }
        : undefined;

    return {
      id: raw.id,
      order: raw.order,
      content: raw.content,
      trigger,
      ...(lifecycle !== undefined ? { lifecycle } : {}),
    };
  });

export const ruleBlockDefSchema: z.ZodType<RuleBlockDef> = z.object({
  id: z.string().min(1),
  order: z.number().finite(),
  when: z.string().min(1),
  content: z.string(),
});

export const worldDefSchema: z.ZodType<WorldDef> = z
  .object({
    id: worldIdSchema,
    version: z.string().min(1),
    title: z.string().min(1),
    summary: z.string().optional(),
    tier0Blocks: z.array(tier0BlockDefSchema),
    loreEntries: z.array(loreEntryDefSchema),
    ruleBlocks: z.array(ruleBlockDefSchema),
    stateContract: stateContractDefSchema.optional(),
  })
  .transform(
    (raw): WorldDef => ({
      id: raw.id,
      version: raw.version,
      title: raw.title,
      ...(raw.summary !== undefined ? { summary: raw.summary } : {}),
      tier0Blocks: raw.tier0Blocks,
      loreEntries: raw.loreEntries,
      ruleBlocks: raw.ruleBlocks,
      ...(raw.stateContract !== undefined ? { stateContract: raw.stateContract } : {}),
    }),
  );

const characterPersonaSchema: z.ZodType<CharacterPersonaDef> = z
  .object({
    coreIdentity: z.string().min(1),
    speechStyle: z.string().optional(),
    dialogueExamples: z
      .array(z.array(z.object({ speaker: z.string().min(1), text: z.string() })))
      .optional(),
  })
  .transform(
    (raw): CharacterPersonaDef => ({
      coreIdentity: raw.coreIdentity,
      ...(raw.speechStyle !== undefined ? { speechStyle: raw.speechStyle } : {}),
      ...(raw.dialogueExamples !== undefined ? { dialogueExamples: raw.dialogueExamples } : {}),
    }),
  );

const characterVoiceSchema: z.ZodType<CharacterVoiceDef> = z
  .object({
    providerId: z.string().min(1).optional(),
    voiceId: z.string().min(1).optional(),
  })
  .transform(
    (raw): CharacterVoiceDef => ({
      ...(raw.providerId !== undefined ? { providerId: raw.providerId } : {}),
      ...(raw.voiceId !== undefined ? { voiceId: raw.voiceId } : {}),
    }),
  );

const characterPresentationSchema: z.ZodType<CharacterPresentationDef> = z
  .object({
    avatar: casAssetUriSchema,
    sprites: z.record(z.string(), casAssetUriSchema).optional(),
    accentHue: z.number().finite().min(0).max(360).optional(),
    voice: characterVoiceSchema.optional(),
  })
  .transform(
    (raw): CharacterPresentationDef => ({
      avatar: raw.avatar,
      ...(raw.sprites !== undefined ? { sprites: raw.sprites } : {}),
      ...(raw.accentHue !== undefined ? { accentHue: raw.accentHue } : {}),
      ...(raw.voice !== undefined ? { voice: raw.voice } : {}),
    }),
  );

const rawCharacterPresentationSchema: z.ZodType<RawCharacterPresentationDef> = z
  .object({
    avatar: z.string().min(1),
    sprites: z.record(z.string(), z.string().min(1)).optional(),
    accentHue: z.number().finite().min(0).max(360).optional(),
    voice: characterVoiceSchema.optional(),
  })
  .transform(
    (raw): RawCharacterPresentationDef => ({
      avatar: raw.avatar,
      ...(raw.sprites !== undefined ? { sprites: raw.sprites } : {}),
      ...(raw.accentHue !== undefined ? { accentHue: raw.accentHue } : {}),
      ...(raw.voice !== undefined ? { voice: raw.voice } : {}),
    }),
  );

export const characterDefSchema: z.ZodType<CharacterDef> = z
  .object({
    id: characterIdSchema,
    version: z.string().min(1),
    name: z.string().min(1),
    aliases: z.array(z.string().min(1)).optional(),
    persona: characterPersonaSchema,
    dynamicTraits: z.array(ruleBlockDefSchema).optional(),
    stateExtension: stateContractDefSchema.optional(),
    presentation: characterPresentationSchema,
  })
  .transform(
    (raw): CharacterDef => ({
      id: raw.id,
      version: raw.version,
      name: raw.name,
      ...(raw.aliases !== undefined ? { aliases: raw.aliases } : {}),
      persona: raw.persona,
      ...(raw.dynamicTraits !== undefined ? { dynamicTraits: raw.dynamicTraits } : {}),
      ...(raw.stateExtension !== undefined ? { stateExtension: raw.stateExtension } : {}),
      presentation: raw.presentation,
    }),
  );

export const rawCharacterDefSchema: z.ZodType<RawCharacterDef> = z
  .object({
    id: characterIdSchema,
    version: z.string().min(1),
    name: z.string().min(1),
    aliases: z.array(z.string().min(1)).optional(),
    persona: characterPersonaSchema,
    dynamicTraits: z.array(ruleBlockDefSchema).optional(),
    stateExtension: stateContractDefSchema.optional(),
    presentation: rawCharacterPresentationSchema,
  })
  .transform(
    (raw): RawCharacterDef => ({
      id: raw.id,
      version: raw.version,
      name: raw.name,
      ...(raw.aliases !== undefined ? { aliases: raw.aliases } : {}),
      persona: raw.persona,
      ...(raw.dynamicTraits !== undefined ? { dynamicTraits: raw.dynamicTraits } : {}),
      ...(raw.stateExtension !== undefined ? { stateExtension: raw.stateExtension } : {}),
      presentation: raw.presentation,
    }),
  );

export const narrativeSegmentSchema: z.ZodType<NarrativeSegment> = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('narration'),
    id: z.string().min(1),
    markdown: z.string(),
    closed: z.boolean(),
  }),
  z.object({
    kind: z.literal('speech'),
    id: z.string().min(1),
    characterId: z.string().min(1),
    attributes: z.record(z.string(), z.string()),
    markdown: z.string(),
    closed: z.boolean(),
  }),
]);

export const scenarioOpeningDefSchema: z.ZodType<ScenarioOpeningDef> = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    segments: z.array(narrativeSegmentSchema),
    stateOverrides: jsonObjectSchema.optional(),
  })
  .transform(
    (raw): ScenarioOpeningDef => ({
      id: raw.id,
      title: raw.title,
      segments: raw.segments,
      ...(raw.stateOverrides !== undefined ? { stateOverrides: raw.stateOverrides } : {}),
    }),
  );

const scenarioOptionsSchema: z.ZodType<ScenarioOptionsDef> = z
  .object({
    tailPlacement: z.literal('after-user').optional(),
    enableGenerativeA2UI: z.boolean().optional(),
    maxActorsPerPlayerTurn: z.number().int().min(1).max(6).optional(),
  })
  .transform(
    (raw): ScenarioOptionsDef => ({
      ...(raw.tailPlacement !== undefined ? { tailPlacement: raw.tailPlacement } : {}),
      ...(raw.enableGenerativeA2UI !== undefined
        ? { enableGenerativeA2UI: raw.enableGenerativeA2UI }
        : {}),
      ...(raw.maxActorsPerPlayerTurn !== undefined
        ? { maxActorsPerPlayerTurn: raw.maxActorsPerPlayerTurn }
        : {}),
    }),
  );

const playerPersonaSchema = z
  .object({
    name: z.string().min(1),
    description: z.string().optional(),
  })
  .transform((raw) => ({
    name: raw.name,
    ...(raw.description !== undefined ? { description: raw.description } : {}),
  }));

export const scenarioDefSchema: z.ZodType<ScenarioDef> = z
  .object({
    id: scenarioIdSchema,
    version: z.string().min(1),
    title: z.string().min(1),
    mode: z.enum(['dm', 'multi-agent']),
    worldId: worldIdSchema.optional(),
    characterIds: z.array(characterIdSchema),
    playerPersona: playerPersonaSchema.optional(),
    openings: z.array(scenarioOpeningDefSchema),
    options: scenarioOptionsSchema.optional(),
  })
  .transform(
    (raw): ScenarioDef => ({
      id: raw.id,
      version: raw.version,
      title: raw.title,
      mode: raw.mode,
      ...(raw.worldId !== undefined ? { worldId: raw.worldId } : {}),
      characterIds: raw.characterIds,
      ...(raw.playerPersona !== undefined ? { playerPersona: raw.playerPersona } : {}),
      openings: raw.openings,
      ...(raw.options !== undefined ? { options: raw.options } : {}),
    }),
  );

function createKeyedListPatchSchema<T extends { readonly id: string }>(
  itemSchema: z.ZodType<T>,
): z.ZodType<KeyedListPatch<T>> {
  return z
    .object({
      upsert: z.array(itemSchema).optional(),
      removeIds: z.array(z.string().min(1)).optional(),
    })
    .transform(
      (raw): KeyedListPatch<T> => ({
        ...(raw.upsert !== undefined ? { upsert: raw.upsert } : {}),
        ...(raw.removeIds !== undefined ? { removeIds: raw.removeIds } : {}),
      }),
    );
}

export const stateContractPatchDefSchema: z.ZodType<StateContractPatchDef> = z
  .object({
    fieldsPatch: z.record(z.string(), z.union([stateFieldSchema, z.null()])).optional(),
    initialStateMerge: jsonObjectSchema.optional(),
  })
  .transform(
    (raw): StateContractPatchDef => ({
      ...(raw.fieldsPatch !== undefined ? { fieldsPatch: raw.fieldsPatch } : {}),
      ...(raw.initialStateMerge !== undefined ? { initialStateMerge: raw.initialStateMerge } : {}),
    }),
  );

const personaPatchSchema: z.ZodType<Partial<CharacterPersonaDef>> = z
  .object({
    coreIdentity: z.string().min(1).optional(),
    speechStyle: z.string().optional(),
    dialogueExamples: z
      .array(z.array(z.object({ speaker: z.string().min(1), text: z.string() })))
      .optional(),
  })
  .transform(
    (raw): Partial<CharacterPersonaDef> => ({
      ...(raw.coreIdentity !== undefined ? { coreIdentity: raw.coreIdentity } : {}),
      ...(raw.speechStyle !== undefined ? { speechStyle: raw.speechStyle } : {}),
      ...(raw.dialogueExamples !== undefined ? { dialogueExamples: raw.dialogueExamples } : {}),
    }),
  );

const presentationPatchSchema: z.ZodType<Partial<CharacterPresentationDef>> = z
  .object({
    avatar: casAssetUriSchema.optional(),
    sprites: z.record(z.string(), casAssetUriSchema).optional(),
    accentHue: z.number().finite().min(0).max(360).optional(),
    voice: characterVoiceSchema.optional(),
  })
  .transform(
    (raw): Partial<CharacterPresentationDef> => ({
      ...(raw.avatar !== undefined ? { avatar: raw.avatar } : {}),
      ...(raw.sprites !== undefined ? { sprites: raw.sprites } : {}),
      ...(raw.accentHue !== undefined ? { accentHue: raw.accentHue } : {}),
      ...(raw.voice !== undefined ? { voice: raw.voice } : {}),
    }),
  );

export const overlayTargetPatchSchema: z.ZodType<OverlayTargetPatch> = z.discriminatedUnion(
  'targetKind',
  [
    z
      .object({
        targetKind: z.literal('world'),
        targetId: worldIdSchema,
        title: z.string().min(1).optional(),
        summary: z.string().optional(),
        tier0Blocks: createKeyedListPatchSchema(tier0BlockDefSchema).optional(),
        loreEntries: createKeyedListPatchSchema(loreEntryDefSchema).optional(),
        ruleBlocks: createKeyedListPatchSchema(ruleBlockDefSchema).optional(),
        stateContract: stateContractPatchDefSchema.optional(),
      })
      .transform(
        (raw): OverlayTargetPatch => ({
          targetKind: 'world',
          targetId: raw.targetId,
          ...(raw.title !== undefined ? { title: raw.title } : {}),
          ...(raw.summary !== undefined ? { summary: raw.summary } : {}),
          ...(raw.tier0Blocks !== undefined ? { tier0Blocks: raw.tier0Blocks } : {}),
          ...(raw.loreEntries !== undefined ? { loreEntries: raw.loreEntries } : {}),
          ...(raw.ruleBlocks !== undefined ? { ruleBlocks: raw.ruleBlocks } : {}),
          ...(raw.stateContract !== undefined ? { stateContract: raw.stateContract } : {}),
        }),
      ),
    z
      .object({
        targetKind: z.literal('character'),
        targetId: characterIdSchema,
        name: z.string().min(1).optional(),
        personaPatch: personaPatchSchema.optional(),
        dynamicTraits: createKeyedListPatchSchema(ruleBlockDefSchema).optional(),
        stateExtension: stateContractPatchDefSchema.optional(),
        presentationPatch: presentationPatchSchema.optional(),
      })
      .transform(
        (raw): OverlayTargetPatch => ({
          targetKind: 'character',
          targetId: raw.targetId,
          ...(raw.name !== undefined ? { name: raw.name } : {}),
          ...(raw.personaPatch !== undefined ? { personaPatch: raw.personaPatch } : {}),
          ...(raw.dynamicTraits !== undefined ? { dynamicTraits: raw.dynamicTraits } : {}),
          ...(raw.stateExtension !== undefined ? { stateExtension: raw.stateExtension } : {}),
          ...(raw.presentationPatch !== undefined
            ? { presentationPatch: raw.presentationPatch }
            : {}),
        }),
      ),
    z
      .object({
        targetKind: z.literal('scenario'),
        targetId: scenarioIdSchema,
        title: z.string().min(1).optional(),
        characterIds: z.array(characterIdSchema).optional(),
        playerPersona: playerPersonaSchema.optional(),
        openings: createKeyedListPatchSchema(scenarioOpeningDefSchema).optional(),
        optionsPatch: scenarioOptionsSchema.optional(),
      })
      .transform(
        (raw): OverlayTargetPatch => ({
          targetKind: 'scenario',
          targetId: raw.targetId,
          ...(raw.title !== undefined ? { title: raw.title } : {}),
          ...(raw.characterIds !== undefined ? { characterIds: raw.characterIds } : {}),
          ...(raw.playerPersona !== undefined ? { playerPersona: raw.playerPersona } : {}),
          ...(raw.openings !== undefined ? { openings: raw.openings } : {}),
          ...(raw.optionsPatch !== undefined ? { optionsPatch: raw.optionsPatch } : {}),
        }),
      ),
  ],
);

export const overlayPatchDefSchema: z.ZodType<OverlayPatchDef> = z.object({
  id: overlayIdSchema,
  version: z.string().min(1),
  title: z.string().min(1),
  priority: z.number().finite(),
  patches: z.array(overlayTargetPatchSchema),
});

export const virtualismPackageExtSchema: z.ZodType<VirtualismPackageExt> = z
  .object({
    schemaVersion: z.literal(1),
    layers: z.array(z.string().min(1)).optional(),
    worlds: z.array(z.string().min(1)).optional(),
    characters: z.array(z.string().min(1)).optional(),
    scenarios: z.array(z.string().min(1)).optional(),
    overlays: z.array(z.string().min(1)).optional(),
    contentDependencies: z.record(z.string(), z.string().min(1)).optional(),
    sourceUrl: z.string().url().optional(),
  })
  .transform(
    (raw): VirtualismPackageExt => ({
      schemaVersion: 1,
      ...(raw.layers !== undefined ? { layers: raw.layers } : {}),
      ...(raw.worlds !== undefined ? { worlds: raw.worlds } : {}),
      ...(raw.characters !== undefined ? { characters: raw.characters } : {}),
      ...(raw.scenarios !== undefined ? { scenarios: raw.scenarios } : {}),
      ...(raw.overlays !== undefined ? { overlays: raw.overlays } : {}),
      ...(raw.contentDependencies !== undefined
        ? { contentDependencies: raw.contentDependencies }
        : {}),
      ...(raw.sourceUrl !== undefined ? { sourceUrl: raw.sourceUrl } : {}),
    }),
  );

function parseWithDomainError<T>(schema: z.ZodType<T>, raw: unknown, errorCode: string): T {
  const result = schema.safeParse(raw);
  if (!result.success) {
    throw new DomainError(errorCode, result.error.message, { cause: result.error });
  }
  return result.data;
}

/** @throws {DomainError} `INVALID_WORLD_DEF` */
export function parseWorldDef(raw: unknown): WorldDef {
  return parseWithDomainError(worldDefSchema, raw, 'INVALID_WORLD_DEF');
}

/** @throws {DomainError} `INVALID_CHARACTER_DEF` */
export function parseCharacterDef(raw: unknown): CharacterDef {
  return parseWithDomainError(characterDefSchema, raw, 'INVALID_CHARACTER_DEF');
}

/** @throws {DomainError} `INVALID_CHARACTER_DEF` */
export function parseRawCharacterDef(raw: unknown): RawCharacterDef {
  return parseWithDomainError(rawCharacterDefSchema, raw, 'INVALID_CHARACTER_DEF');
}

/** @throws {DomainError} `INVALID_SCENARIO_DEF` */
export function parseScenarioDef(raw: unknown): ScenarioDef {
  return parseWithDomainError(scenarioDefSchema, raw, 'INVALID_SCENARIO_DEF');
}

/** @throws {DomainError} `INVALID_OVERLAY_PATCH_DEF` */
export function parseOverlayPatchDef(raw: unknown): OverlayPatchDef {
  return parseWithDomainError(overlayPatchDefSchema, raw, 'INVALID_OVERLAY_PATCH_DEF');
}

/** @throws {DomainError} `INVALID_PACKAGE_MANIFEST` */
export function parseVirtualismPackageExt(raw: unknown): VirtualismPackageExt {
  return parseWithDomainError(virtualismPackageExtSchema, raw, 'INVALID_PACKAGE_MANIFEST');
}
