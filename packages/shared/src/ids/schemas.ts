import { z } from 'zod';
import {
  CAS_ASSET_URI_PREFIX,
  CAS_SHA256_PATTERN,
  type CasAssetUri,
  type CasSha256,
  type CharacterId,
  type JsonObject,
  type JsonValue,
  type LayerId,
  type OverlayId,
  parseCasAssetUri,
  parseCasSha256,
  parseCharacterId,
  parseLayerId,
  parseOverlayId,
  parseScenarioId,
  parseThemeId,
  parseWorldId,
  type ScenarioId,
  SessionId,
  SessionSeq,
  SLUG_ID_PATTERN,
  type ThemeId,
  type WorldId,
} from '../ids.ts';

export const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number().refine((n) => Number.isFinite(n), 'Expected a finite JSON number'),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ]),
);

export const jsonObjectSchema: z.ZodType<JsonObject> = z.record(z.string(), jsonValueSchema);

export const worldIdSchema: z.ZodType<WorldId> = z
  .string()
  .refine((raw) => SLUG_ID_PATTERN.test(raw.trim()), 'Invalid WorldId')
  .transform((raw) => parseWorldId(raw));

export const characterIdSchema: z.ZodType<CharacterId> = z
  .string()
  .refine((raw) => SLUG_ID_PATTERN.test(raw.trim()), 'Invalid CharacterId')
  .transform((raw) => parseCharacterId(raw));

export const scenarioIdSchema: z.ZodType<ScenarioId> = z
  .string()
  .refine((raw) => SLUG_ID_PATTERN.test(raw.trim()), 'Invalid ScenarioId')
  .transform((raw) => parseScenarioId(raw));

export const overlayIdSchema: z.ZodType<OverlayId> = z
  .string()
  .refine((raw) => SLUG_ID_PATTERN.test(raw.trim()), 'Invalid OverlayId')
  .transform((raw) => parseOverlayId(raw));

export const layerIdSchema: z.ZodType<LayerId> = z
  .string()
  .refine((raw) => SLUG_ID_PATTERN.test(raw.trim()), 'Invalid LayerId')
  .transform((raw) => parseLayerId(raw));

export const themeIdSchema: z.ZodType<ThemeId> = z
  .string()
  .refine((raw) => SLUG_ID_PATTERN.test(raw.trim()), 'Invalid ThemeId')
  .transform((raw) => parseThemeId(raw));

export const casSha256Schema: z.ZodType<CasSha256> = z
  .string()
  .refine((raw) => CAS_SHA256_PATTERN.test(raw.trim().toLowerCase()), 'Invalid CasSha256')
  .transform((raw) => parseCasSha256(raw));

export const casAssetUriSchema: z.ZodType<CasAssetUri> = z
  .string()
  .refine((raw) => {
    const trimmed = raw.trim();
    return (
      trimmed.startsWith(CAS_ASSET_URI_PREFIX) &&
      CAS_SHA256_PATTERN.test(trimmed.slice(CAS_ASSET_URI_PREFIX.length))
    );
  }, 'Invalid CasAssetUri')
  .transform((raw) => parseCasAssetUri(raw));

export const sessionIdSchema: z.ZodType<SessionId> = z
  .string()
  .min(1, 'SessionId must be non-empty')
  .transform((raw) => SessionId(raw));

export const sessionSeqSchema: z.ZodType<SessionSeq> = z
  .number()
  .int()
  .nonnegative()
  .transform((raw) => SessionSeq(raw));
