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
export const WORKSPACE_ASSET_URI_PREFIX = 'vt-asset://';
export const MAX_WORKSPACE_REL_PATH_LENGTH = 256;

const WINDOWS_RESERVED_DEVICE_PATTERN = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;
const FORBIDDEN_PATH_CHAR_PATTERN = /[<>:"|?*]/;

export type WorkspaceScope = 'project' | 'module';

declare const CharacterIdBrand: unique symbol;
declare const ScenarioIdBrand: unique symbol;
declare const LayerIdBrand: unique symbol;
declare const ThemeIdBrand: unique symbol;
declare const CasSha256Brand: unique symbol;
declare const WorkspaceRelPathBrand: unique symbol;

export type CharacterId = string & { readonly [CharacterIdBrand]: true };
export type ScenarioId = string & { readonly [ScenarioIdBrand]: true };
export type LayerId = string & { readonly [LayerIdBrand]: true };
export type ThemeId = string & { readonly [ThemeIdBrand]: true };
export type CasSha256 = string & { readonly [CasSha256Brand]: true };
export type WorkspaceRelPath = string & { readonly [WorkspaceRelPathBrand]: true };
export type CasAssetUri = `cas://sha256/${CasSha256}`;
export type WorkspaceAssetUri = `vt-asset://${WorkspaceScope}/${LayerId}/${WorkspaceRelPath}`;
export type AssetUri = WorkspaceAssetUri | CasAssetUri;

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

function hasPathControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

/**
 * Parses and normalizes a POSIX relative file/folder path strictly inside a workspace unit root.
 * Strips an optional leading `./`, rejects absolute paths (`/` or drive letters), `.` / `..`
 * traversal segments, control characters, Windows-unsafe characters, and reserved device names.
 *
 * @throws {DomainError} `INVALID_WORKSPACE_REL_PATH`
 */
export function parseWorkspaceRelPath(raw: string): WorkspaceRelPath {
  if (hasPathControlChar(raw)) {
    throw new DomainError(
      'INVALID_WORKSPACE_REL_PATH',
      'Workspace relative path must not contain control characters',
    );
  }
  const unified = raw.trim().replaceAll('\\', '/');
  if (unified.length === 0) {
    throw new DomainError(
      'INVALID_WORKSPACE_REL_PATH',
      'Workspace relative path must be non-empty',
    );
  }
  if (unified.startsWith('/') || /^[A-Za-z]:/.test(unified)) {
    throw new DomainError(
      'INVALID_WORKSPACE_REL_PATH',
      `Workspace path "${raw}" must be relative, not absolute`,
    );
  }

  const stripped = unified.startsWith('./') ? unified.slice(2) : unified;
  const trimmedTrailing = stripped.replace(/\/+$/, '');
  if (trimmedTrailing.length === 0) {
    throw new DomainError('INVALID_WORKSPACE_REL_PATH', `Invalid workspace relative path "${raw}"`);
  }

  const rawSegments = trimmedTrailing.split('/');
  const segments: string[] = [];
  for (const segment of rawSegments) {
    if (segment.length === 0 || segment === '.' || segment === '..') {
      throw new DomainError(
        'INVALID_WORKSPACE_REL_PATH',
        `Workspace path "${raw}" contains disallowed segment "${segment}"`,
      );
    }
    if (segment.trim() !== segment || segment.endsWith('.')) {
      throw new DomainError(
        'INVALID_WORKSPACE_REL_PATH',
        `Workspace path segment "${segment}" has leading/trailing spaces or trailing dot`,
      );
    }
    if (
      FORBIDDEN_PATH_CHAR_PATTERN.test(segment) ||
      WINDOWS_RESERVED_DEVICE_PATTERN.test(segment)
    ) {
      throw new DomainError(
        'INVALID_WORKSPACE_REL_PATH',
        `Workspace path segment "${segment}" contains reserved or unsafe characters`,
      );
    }
    segments.push(segment);
  }

  const normalized = segments.join('/');
  if (normalized.length > MAX_WORKSPACE_REL_PATH_LENGTH) {
    throw new DomainError(
      'INVALID_WORKSPACE_REL_PATH',
      `Workspace path exceeds ${MAX_WORKSPACE_REL_PATH_LENGTH} characters`,
    );
  }
  return normalized as WorkspaceRelPath;
}

export function tryParseWorkspaceRelPath(raw: string): WorkspaceRelPath | undefined {
  try {
    return parseWorkspaceRelPath(raw);
  } catch {
    return undefined;
  }
}

export interface WorkspaceAssetLocation {
  readonly scope: WorkspaceScope;
  readonly ownerId: LayerId;
  readonly relPath: WorkspaceRelPath;
}

export function formatWorkspaceAssetUri(
  scope: WorkspaceScope,
  ownerId: LayerId,
  relPath: WorkspaceRelPath,
): WorkspaceAssetUri {
  return `${WORKSPACE_ASSET_URI_PREFIX}${scope}/${ownerId}/${relPath}`;
}

/**
 * Strictly parses a `vt-asset://<project|module>/<ownerId>/<relPath>` URI.
 * @throws {DomainError} `INVALID_WORKSPACE_ASSET_URI`
 */
export function parseWorkspaceAssetUri(raw: string): WorkspaceAssetUri {
  const trimmed = raw.trim();
  if (!trimmed.startsWith(WORKSPACE_ASSET_URI_PREFIX)) {
    throw new DomainError('INVALID_WORKSPACE_ASSET_URI', `Invalid workspace asset URI "${raw}"`);
  }
  const rest = trimmed.slice(WORKSPACE_ASSET_URI_PREFIX.length);
  const firstSlash = rest.indexOf('/');
  if (firstSlash === -1) {
    throw new DomainError(
      'INVALID_WORKSPACE_ASSET_URI',
      `Missing ownerId in workspace asset URI "${raw}"`,
    );
  }
  const rawScope = rest.slice(0, firstSlash);
  if (rawScope !== 'project' && rawScope !== 'module') {
    throw new DomainError(
      'INVALID_WORKSPACE_ASSET_URI',
      `Invalid workspace scope "${rawScope}" in "${raw}"`,
    );
  }
  const afterScope = rest.slice(firstSlash + 1);
  const secondSlash = afterScope.indexOf('/');
  if (secondSlash === -1) {
    throw new DomainError(
      'INVALID_WORKSPACE_ASSET_URI',
      `Missing relative file path in workspace asset URI "${raw}"`,
    );
  }
  const rawOwner = afterScope.slice(0, secondSlash);
  const rawRelPath = afterScope.slice(secondSlash + 1);
  try {
    const ownerId = parseLayerId(rawOwner);
    const relPath = parseWorkspaceRelPath(rawRelPath);
    return formatWorkspaceAssetUri(rawScope, ownerId, relPath);
  } catch (cause) {
    throw new DomainError('INVALID_WORKSPACE_ASSET_URI', `Malformed workspace asset URI "${raw}"`, {
      cause,
    });
  }
}

export function extractWorkspaceAssetLocation(uri: WorkspaceAssetUri): WorkspaceAssetLocation {
  const normalized = parseWorkspaceAssetUri(uri);
  const rest = normalized.slice(WORKSPACE_ASSET_URI_PREFIX.length);
  const firstSlash = rest.indexOf('/');
  const scope = rest.slice(0, firstSlash) as WorkspaceScope;
  const afterScope = rest.slice(firstSlash + 1);
  const secondSlash = afterScope.indexOf('/');
  const ownerId = parseLayerId(afterScope.slice(0, secondSlash));
  const relPath = parseWorkspaceRelPath(afterScope.slice(secondSlash + 1));
  return { scope, ownerId, relPath };
}

export function isCasAssetUri(raw: string): raw is CasAssetUri {
  const trimmed = raw.trim();
  return (
    trimmed.startsWith(CAS_ASSET_URI_PREFIX) &&
    CAS_SHA256_PATTERN.test(trimmed.slice(CAS_ASSET_URI_PREFIX.length))
  );
}

export function isWorkspaceAssetUri(raw: string): raw is WorkspaceAssetUri {
  if (!raw.trim().startsWith(WORKSPACE_ASSET_URI_PREFIX)) {
    return false;
  }
  try {
    parseWorkspaceAssetUri(raw);
    return true;
  } catch {
    return false;
  }
}

export function isAssetUri(raw: string): raw is AssetUri {
  return isWorkspaceAssetUri(raw) || isCasAssetUri(raw);
}

/**
 * Parses either a `vt-asset://<scope>/<ownerId>/<relPath>` workspace URI or a
 * `cas://sha256/<64-hex>` content-addressed URI.
 *
 * @throws {DomainError} `INVALID_ASSET_URI`
 */
export function parseAssetUri(raw: string): AssetUri {
  const trimmed = raw.trim();
  if (trimmed.startsWith(WORKSPACE_ASSET_URI_PREFIX)) {
    return parseWorkspaceAssetUri(trimmed);
  }
  if (trimmed.startsWith(CAS_ASSET_URI_PREFIX)) {
    return parseCasAssetUri(trimmed);
  }
  throw new DomainError('INVALID_ASSET_URI', `Invalid asset URI "${raw}"`);
}
