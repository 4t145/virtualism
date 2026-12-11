import { z } from 'zod';
import { casAssetUriSchema, characterIdSchema, jsonObjectSchema } from '../ids/schemas.ts';
import { DomainError } from '../ids.ts';
import type {
  CharacterDef,
  CharacterPersonaDef,
  CharacterPresentationDef,
  CharacterVoiceDef,
  RawCharacterPresentationDef,
  StateContractDef,
  StateContractPatchDef,
  StateFieldSchema,
  VirtualismPackageExt,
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
        description: z.string().optional(),
      })
      .transform(
        (raw): StateFieldSchema => ({
          kind: 'object',
          ...(raw.visibility !== undefined ? { visibility: raw.visibility } : {}),
          properties: raw.properties,
          ...(raw.description !== undefined ? { description: raw.description } : {}),
        }),
      ),
  ]),
);

export const stateContractDefSchema: z.ZodType<StateContractDef> = z.object({
  fields: z.record(z.string(), stateFieldSchema),
  initialState: jsonObjectSchema,
});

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

export const characterPresentationSchema: z.ZodType<CharacterPresentationDef> = z
  .object({
    avatar: casAssetUriSchema.optional(),
    sprites: z.record(z.string().min(1), casAssetUriSchema).optional(),
    accentHue: z.number().finite().min(0).max(360).optional(),
    voice: characterVoiceSchema.optional(),
  })
  .transform(
    (raw): CharacterPresentationDef => ({
      ...(raw.avatar !== undefined ? { avatar: raw.avatar } : {}),
      ...(raw.sprites !== undefined ? { sprites: raw.sprites } : {}),
      ...(raw.accentHue !== undefined ? { accentHue: raw.accentHue } : {}),
      ...(raw.voice !== undefined ? { voice: raw.voice } : {}),
    }),
  );

export const rawCharacterPresentationSchema: z.ZodType<RawCharacterPresentationDef> = z
  .object({
    avatar: z.string().min(1).optional(),
    sprites: z.record(z.string().min(1), z.string().min(1)).optional(),
    accentHue: z.number().finite().min(0).max(360).optional(),
    voice: characterVoiceSchema.optional(),
  })
  .transform(
    (raw): RawCharacterPresentationDef => ({
      ...(raw.avatar !== undefined ? { avatar: raw.avatar } : {}),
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

export const virtualismPackageExtSchema: z.ZodType<VirtualismPackageExt> = z
  .object({
    schemaVersion: z.literal(1),
    layers: z.array(z.string().min(1)).optional(),
    contentDependencies: z.record(z.string(), z.string().min(1)).optional(),
    sourceUrl: z.string().url().optional(),
  })
  .transform(
    (raw): VirtualismPackageExt => ({
      schemaVersion: 1,
      ...(raw.layers !== undefined ? { layers: raw.layers } : {}),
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

/** @throws {DomainError} `INVALID_CHARACTER_DEF` */
export function parseCharacterDef(raw: unknown): CharacterDef {
  return parseWithDomainError(characterDefSchema, raw, 'INVALID_CHARACTER_DEF');
}

/** @throws {DomainError} `INVALID_PACKAGE_MANIFEST` */
export function parseVirtualismPackageExt(raw: unknown): VirtualismPackageExt {
  return parseWithDomainError(virtualismPackageExtSchema, raw, 'INVALID_PACKAGE_MANIFEST');
}
