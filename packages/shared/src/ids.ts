export { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types';

export class DomainError extends Error {
  readonly code: string;

  constructor(code: string, message: string, options?: Readonly<{ cause?: unknown }>) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'DomainError';
    this.code = code;
  }
}

export function assertNever(value: never): never {
  throw new DomainError(
    'UNHANDLED_VARIANT',
    `Unhandled discriminated union member: ${JSON.stringify(value)}`,
  );
}

export function invariant(
  condition: unknown,
  message: string,
  code = 'INVARIANT_VIOLATION',
): asserts condition {
  if (!condition) {
    throw new DomainError(code, message);
  }
}

export const SLUG_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
export const CAS_SHA256_PATTERN = /^[0-9a-f]{64}$/;
export const CAS_ASSET_URI_PREFIX = 'cas://sha256/';

declare const WorldIdBrand: unique symbol;
declare const CharacterIdBrand: unique symbol;
declare const ScenarioIdBrand: unique symbol;
declare const OverlayIdBrand: unique symbol;
declare const LayerIdBrand: unique symbol;
declare const ThemeIdBrand: unique symbol;
declare const CasSha256Brand: unique symbol;

export type WorldId = string & { readonly [WorldIdBrand]: true };
export type CharacterId = string & { readonly [CharacterIdBrand]: true };
export type ScenarioId = string & { readonly [ScenarioIdBrand]: true };
export type OverlayId = string & { readonly [OverlayIdBrand]: true };
export type LayerId = string & { readonly [LayerIdBrand]: true };
export type ThemeId = string & { readonly [ThemeIdBrand]: true };
export type CasSha256 = string & { readonly [CasSha256Brand]: true };
export type CasAssetUri = `cas://sha256/${CasSha256}`;

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue =
  | JsonPrimitive
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };
export type JsonObject = { readonly [key: string]: JsonValue };

export function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function compareUtf16(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function parseSlug(raw: string, errorCode: string, kindLabel: string): string {
  const trimmed = raw.trim();
  if (!SLUG_ID_PATTERN.test(trimmed)) {
    throw new DomainError(errorCode, `Invalid ${kindLabel} id "${raw}"`);
  }
  return trimmed;
}

/**
 * Parses and brands a `WorldId` matching `SLUG_ID_PATTERN`.
 * @throws {DomainError} `INVALID_WORLD_ID`
 */
export function parseWorldId(raw: string): WorldId {
  return parseSlug(raw, 'INVALID_WORLD_ID', 'world') as WorldId;
}

/**
 * Parses and brands a `CharacterId` matching `SLUG_ID_PATTERN`.
 * @throws {DomainError} `INVALID_CHARACTER_ID`
 */
export function parseCharacterId(raw: string): CharacterId {
  return parseSlug(raw, 'INVALID_CHARACTER_ID', 'character') as CharacterId;
}

/**
 * Parses and brands a `ScenarioId` matching `SLUG_ID_PATTERN`.
 * @throws {DomainError} `INVALID_SCENARIO_ID`
 */
export function parseScenarioId(raw: string): ScenarioId {
  return parseSlug(raw, 'INVALID_SCENARIO_ID', 'scenario') as ScenarioId;
}

/**
 * Parses and brands an `OverlayId` matching `SLUG_ID_PATTERN`.
 * @throws {DomainError} `INVALID_OVERLAY_ID`
 */
export function parseOverlayId(raw: string): OverlayId {
  return parseSlug(raw, 'INVALID_OVERLAY_ID', 'overlay') as OverlayId;
}

/**
 * Parses and brands a `LayerId` matching `SLUG_ID_PATTERN`.
 * @throws {DomainError} `INVALID_LAYER_ID`
 */
export function parseLayerId(raw: string): LayerId {
  return parseSlug(raw, 'INVALID_LAYER_ID', 'layer') as LayerId;
}

/**
 * Parses and brands a `ThemeId` matching `SLUG_ID_PATTERN`.
 * @throws {DomainError} `INVALID_THEME_ID`
 */
export function parseThemeId(raw: string): ThemeId {
  return parseSlug(raw, 'INVALID_THEME_ID', 'theme') as ThemeId;
}

/**
 * Normalizes and brands a 64-character lowercase SHA-256 hex digest.
 * @throws {DomainError} `INVALID_CAS_SHA256`
 */
export function parseCasSha256(raw: string): CasSha256 {
  const normalized = raw.trim().toLowerCase();
  if (!CAS_SHA256_PATTERN.test(normalized)) {
    throw new DomainError('INVALID_CAS_SHA256', `Invalid CAS SHA-256 digest "${raw}"`);
  }
  return normalized as CasSha256;
}

/**
 * Strictly parses a `cas://sha256/<64-lowercase-hex>` URI.
 * @throws {DomainError} `INVALID_CAS_ASSET_URI`
 */
export function parseCasAssetUri(raw: string): CasAssetUri {
  const trimmed = raw.trim();
  if (!trimmed.startsWith(CAS_ASSET_URI_PREFIX)) {
    throw new DomainError('INVALID_CAS_ASSET_URI', `Invalid CAS asset URI "${raw}"`);
  }
  const digest = trimmed.slice(CAS_ASSET_URI_PREFIX.length);
  if (!CAS_SHA256_PATTERN.test(digest)) {
    throw new DomainError('INVALID_CAS_ASSET_URI', `Invalid CAS asset URI digest "${raw}"`);
  }
  return `${CAS_ASSET_URI_PREFIX}${digest as CasSha256}`;
}

export function formatCasAssetUri(sha256: CasSha256): CasAssetUri {
  return `${CAS_ASSET_URI_PREFIX}${sha256}`;
}

export function extractCasSha256(uri: CasAssetUri): CasSha256 {
  return parseCasSha256(uri.slice(CAS_ASSET_URI_PREFIX.length));
}
