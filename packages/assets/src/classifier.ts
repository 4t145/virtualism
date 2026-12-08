import {
  type CasAssetUri,
  type CasSha256,
  type CharacterDef,
  compareUtf16,
  DomainError,
  isPlainObject,
  type OverlayPatchDef,
  type PromptLayerDef,
  parseOverlayPatchDef,
  parseRawCharacterDef,
  parseRawPromptLayerDef,
  parseScenarioDef,
  parseVirtualismPackageExt,
  parseWorldDef,
  type ScenarioDef,
  type VirtualismPackageExt,
  type WorldDef,
} from '@virtualism/shared';
import { type CasStore, computeSha256, extensionToMimeType } from './cas.ts';
import { sanitizeSvgBytes } from './classifier/svg-sanitizer.ts';
import {
  parseSafeStructuredText,
  resolveArchiveRelativePath,
  rewriteCharacterPresentationMedia,
  rewriteLayerActorsMedia,
} from './classifier/yaml-loader.ts';
import {
  extractZipEntry,
  getLowercaseExtension,
  INFLATION_RATIO_THRESHOLD_BYTES,
  inspectZipStructure,
  isCodeTriggerExtension,
  MAX_ARCHIVE_UNCOMPRESSED_BYTES,
  MAX_ENTRY_UNCOMPRESSED_BYTES,
  MAX_INFLATION_RATIO,
  unpackSafeZip,
  type ZipGuardOptions,
} from './classifier/zip-guard.ts';

const EXECUTABLE_MANIFEST_FIELDS = [
  'main',
  'module',
  'browser',
  'bin',
  'scripts',
  'exports',
  'imports',
] as const;

export interface PreparingPhase {
  readonly rawArchive: Uint8Array;
  readonly sourceUrl?: string;
  readonly zipGuardOptions?: ZipGuardOptions;
}

export interface FastDataClassifiedPhase {
  readonly archiveSha256: CasSha256;
  readonly packageName: string;
  readonly version: string;
  readonly manifest: VirtualismPackageExt;
  readonly rawPackageJson: Readonly<Record<string, unknown>>;
  readonly entries: ReadonlyMap<string, Uint8Array>;
  readonly sourceUrl?: string;
}

export interface AwaitingTrustPhase {
  readonly archiveSha256: CasSha256;
  readonly packageName: string;
  readonly version: string;
  readonly codeEntries: readonly string[];
  readonly externalCodeDeps: readonly string[];
  readonly rawPackageJson: Readonly<Record<string, unknown>>;
  readonly rawArchive: Uint8Array;
  readonly sourceUrl?: string;
}

export interface SecurityViolation {
  readonly code: string;
  readonly message: string;
}

export type ClassifyTransition =
  | { readonly kind: 'admitted-fast'; readonly flow: BundleImportFlow<FastDataClassifiedPhase> }
  | { readonly kind: 'requires-code-trust'; readonly flow: BundleImportFlow<AwaitingTrustPhase> }
  | { readonly kind: 'rejected'; readonly reason: SecurityViolation };

export interface IngestedFastDataBundle {
  readonly archiveSha256: CasSha256;
  readonly packageName: string;
  readonly version: string;
  readonly manifest: VirtualismPackageExt;
  readonly rawPackageJson: Readonly<Record<string, unknown>>;
  readonly layers: readonly PromptLayerDef[];
  readonly worlds: readonly WorldDef[];
  readonly characters: readonly CharacterDef[];
  readonly scenarios: readonly ScenarioDef[];
  readonly overlays: readonly OverlayPatchDef[];
  readonly ingestedMediaUris: readonly CasAssetUri[];
  readonly sourceUrl?: string;
}

function isNonEmptyManifestValue(value: unknown): boolean {
  if (value === undefined || value === null) {
    return false;
  }
  if (typeof value === 'string') {
    return value.trim().length > 0;
  }
  if (Array.isArray(value)) {
    return value.length > 0;
  }
  if (isPlainObject(value)) {
    return Object.keys(value).length > 0;
  }
  return true;
}

function collectDependencySpecs(field: unknown): string[] {
  if (!isPlainObject(field)) {
    return [];
  }
  const deps: string[] = [];
  for (const [depName, spec] of Object.entries(field)) {
    deps.push(typeof spec === 'string' ? `${depName}@${spec}` : depName);
  }
  return deps;
}

function inspectCodeTriggers(
  pkgJson: Readonly<Record<string, unknown>>,
  fileNames: readonly string[],
): { readonly codeEntries: readonly string[]; readonly externalCodeDeps: readonly string[] } {
  const codeEntries: string[] = [];

  for (const fileName of fileNames) {
    if (isCodeTriggerExtension(fileName)) {
      codeEntries.push(fileName);
    }
  }

  for (const field of EXECUTABLE_MANIFEST_FIELDS) {
    if (isNonEmptyManifestValue(pkgJson[field])) {
      codeEntries.push(`package.json#${field}`);
    }
  }

  const dshField = pkgJson['dsh'];
  if (isPlainObject(dshField)) {
    if (isNonEmptyManifestValue(dshField['client'])) {
      codeEntries.push('package.json#dsh.client');
    }
    if (isNonEmptyManifestValue(dshField['bundle'])) {
      codeEntries.push('package.json#dsh.bundle');
    }
  }

  const externalCodeDeps = [
    ...collectDependencySpecs(pkgJson['dependencies']),
    ...collectDependencySpecs(pkgJson['optionalDependencies']),
  ].sort(compareUtf16);

  return {
    codeEntries: codeEntries.sort(compareUtf16),
    externalCodeDeps,
  };
}

function toSecurityViolation(error: unknown): SecurityViolation {
  if (error instanceof DomainError) {
    return { code: error.code, message: error.message };
  }
  return {
    code: 'ARCHIVE_REJECTED',
    message: error instanceof Error ? error.message : String(error),
  };
}

/**
 * Typestate state-machine enforcing the dual-track admission gate (`fast-data` vs
 * `requires-code-trust`) and safe ingestion of Virtualism asset bundles.
 */
export class BundleImportFlow<S> {
  constructor(readonly state: S) {}

  static prepare(input: Readonly<PreparingPhase>): BundleImportFlow<PreparingPhase> {
    return new BundleImportFlow(input);
  }

  /**
   * Inspects archive structure, enforces ZIP safety bounds, reads `package.json`, and routes the
   * bundle deterministically into `admitted-fast`, `requires-code-trust`, or `rejected`.
   */
  classify(this: BundleImportFlow<PreparingPhase>): ClassifyTransition {
    const { rawArchive, sourceUrl, zipGuardOptions } = this.state;

    try {
      const archiveSha256 = computeSha256(rawArchive);
      const structure = inspectZipStructure(rawArchive, {
        ...zipGuardOptions,
        extensionPolicy: 'allow-code-extensions',
      });

      const fileEntries = structure.entries.filter((entry) => !entry.isDirectory);
      const pkgEntry = fileEntries.find((entry) => entry.normalizedName === 'package.json');
      if (pkgEntry === undefined) {
        return {
          kind: 'rejected',
          reason: {
            code: 'MISSING_PACKAGE_JSON',
            message: 'Archive is missing required root package.json',
          },
        };
      }

      const pkgBytes = extractZipEntry(rawArchive, pkgEntry, {
        maxEntryBytes: zipGuardOptions?.maxEntryUncompressedBytes ?? MAX_ENTRY_UNCOMPRESSED_BYTES,
        remainingArchiveBytes:
          zipGuardOptions?.maxUncompressedBytes ?? MAX_ARCHIVE_UNCOMPRESSED_BYTES,
        ratioThreshold:
          zipGuardOptions?.inflationRatioThresholdBytes ?? INFLATION_RATIO_THRESHOLD_BYTES,
        maxRatio: zipGuardOptions?.maxInflationRatio ?? MAX_INFLATION_RATIO,
      });

      const pkgText = new TextDecoder('utf-8', { fatal: true }).decode(pkgBytes);
      const parsedPkg = parseSafeStructuredText('package.json', pkgText);
      if (!isPlainObject(parsedPkg)) {
        return {
          kind: 'rejected',
          reason: {
            code: 'INVALID_PACKAGE_JSON',
            message: 'package.json root must be a JSON object',
          },
        };
      }

      const rawName = parsedPkg['name'];
      const rawVersion = parsedPkg['version'];
      if (typeof rawName !== 'string' || rawName.trim().length === 0) {
        return {
          kind: 'rejected',
          reason: {
            code: 'INVALID_PACKAGE_JSON',
            message: 'package.json must declare a non-empty string "name"',
          },
        };
      }
      if (typeof rawVersion !== 'string' || rawVersion.trim().length === 0) {
        return {
          kind: 'rejected',
          reason: {
            code: 'INVALID_PACKAGE_JSON',
            message: 'package.json must declare a non-empty string "version"',
          },
        };
      }

      const fileNames = fileEntries.map((entry) => entry.normalizedName);
      const { codeEntries, externalCodeDeps } = inspectCodeTriggers(parsedPkg, fileNames);

      if (codeEntries.length > 0 || externalCodeDeps.length > 0) {
        return {
          kind: 'requires-code-trust',
          flow: new BundleImportFlow<AwaitingTrustPhase>({
            archiveSha256,
            packageName: rawName.trim(),
            version: rawVersion.trim(),
            codeEntries,
            externalCodeDeps,
            rawPackageJson: parsedPkg,
            rawArchive,
            ...(sourceUrl !== undefined ? { sourceUrl } : {}),
          }),
        };
      }

      const rawVirtualism = parsedPkg['virtualism'];
      if (rawVirtualism === undefined) {
        return {
          kind: 'rejected',
          reason: {
            code: 'MISSING_VIRTUALISM_MANIFEST',
            message: 'Fast-data package.json must declare a "virtualism" manifest section',
          },
        };
      }
      const manifest = parseVirtualismPackageExt(rawVirtualism);

      // Re-validate and unpack strictly under the 13-extension pure-data whitelist
      const entries = unpackSafeZip(rawArchive, {
        ...zipGuardOptions,
        extensionPolicy: 'fast-data',
      });

      return {
        kind: 'admitted-fast',
        flow: new BundleImportFlow<FastDataClassifiedPhase>({
          archiveSha256,
          packageName: rawName.trim(),
          version: rawVersion.trim(),
          manifest,
          rawPackageJson: parsedPkg,
          entries,
          ...(sourceUrl !== undefined ? { sourceUrl } : {}),
        }),
      };
    } catch (error) {
      return {
        kind: 'rejected',
        reason: toSecurityViolation(error),
      };
    }
  }

  /**
   * Parses all declared worlds, characters, scenarios, and overlays in a classified fast-data
   * bundle, sanitizes SVG assets, ingests referenced media into CAS, and rewrites character
   * presentation paths into canonical `cas://sha256/<hash>` URIs.
   */
  async ingestFastData(
    this: BundleImportFlow<FastDataClassifiedPhase>,
    deps: Readonly<{ cas: CasStore; signal: AbortSignal }>,
  ): Promise<IngestedFastDataBundle> {
    const { cas, signal } = deps;
    signal.throwIfAborted();

    const { archiveSha256, packageName, version, manifest, rawPackageJson, entries, sourceUrl } =
      this.state;

    const ingestedMediaByPath = new Map<string, CasAssetUri>();
    const ingestedMediaUris: CasAssetUri[] = [];
    const utf8 = new TextDecoder('utf-8', { fatal: true });

    const readStructuredEntry = (declaredPath: string): { path: string; data: unknown } => {
      const normalizedPath = resolveArchiveRelativePath('package.json', declaredPath);
      const rawBytes = entries.get(normalizedPath);
      if (rawBytes === undefined) {
        throw new DomainError(
          'MISSING_MANIFEST_ENTRY',
          `Manifest references missing archive file "${declaredPath}"`,
        );
      }
      const text = utf8.decode(rawBytes);
      return {
        path: normalizedPath,
        data: parseSafeStructuredText(normalizedPath, text),
      };
    };

    const ingestMediaEntry = async (
      archivePath: string,
      innerSignal?: AbortSignal,
    ): Promise<CasAssetUri> => {
      innerSignal?.throwIfAborted();
      const cached = ingestedMediaByPath.get(archivePath);
      if (cached !== undefined) {
        return cached;
      }

      const rawBytes = entries.get(archivePath);
      if (rawBytes === undefined) {
        throw new DomainError(
          'MISSING_MEDIA_ENTRY',
          `Character presentation references missing media file "${archivePath}"`,
        );
      }

      const ext = getLowercaseExtension(archivePath);
      const expectedMimeType = extensionToMimeType(ext);
      if (expectedMimeType === undefined) {
        throw new DomainError(
          'UNSUPPORTED_MEDIA_TYPE',
          `Unsupported media file extension "${ext}" for "${archivePath}"`,
        );
      }

      let bytesToStore = rawBytes;
      if (expectedMimeType === 'image/svg+xml') {
        bytesToStore = sanitizeSvgBytes(rawBytes).bytes;
      }

      const stored = await cas.putAsset(bytesToStore, {
        expectedMimeType,
        ...(innerSignal !== undefined ? { signal: innerSignal } : {}),
      });
      ingestedMediaByPath.set(archivePath, stored.uri);
      ingestedMediaUris.push(stored.uri);
      return stored.uri;
    };

    // Proactively sanitize every SVG file inside the archive even if not referenced by a character
    for (const [entryPath, rawBytes] of entries.entries()) {
      signal.throwIfAborted();
      if (getLowercaseExtension(entryPath) === '.svg') {
        sanitizeSvgBytes(rawBytes);
      }
    }

    const layers: PromptLayerDef[] = [];
    for (const layerPath of manifest.layers ?? []) {
      signal.throwIfAborted();
      const { path: normalizedPath, data } = readStructuredEntry(layerPath);
      const rawLayer = parseRawPromptLayerDef(data);
      const rewritten = await rewriteLayerActorsMedia(
        rawLayer,
        normalizedPath,
        ingestMediaEntry,
        signal,
      );
      layers.push(rewritten);
    }

    const worlds: WorldDef[] = [];
    for (const worldPath of manifest.worlds ?? []) {
      signal.throwIfAborted();
      const { data } = readStructuredEntry(worldPath);
      worlds.push(parseWorldDef(data));
    }

    const characters: CharacterDef[] = [];
    for (const charPath of manifest.characters ?? []) {
      signal.throwIfAborted();
      const { path: normalizedPath, data } = readStructuredEntry(charPath);
      const rawChar = parseRawCharacterDef(data);
      const rewritten = await rewriteCharacterPresentationMedia(
        rawChar,
        normalizedPath,
        ingestMediaEntry,
        signal,
      );
      characters.push(rewritten);
    }

    const scenarios: ScenarioDef[] = [];
    for (const scenarioPath of manifest.scenarios ?? []) {
      signal.throwIfAborted();
      const { data } = readStructuredEntry(scenarioPath);
      scenarios.push(parseScenarioDef(data));
    }

    const overlays: OverlayPatchDef[] = [];
    for (const overlayPath of manifest.overlays ?? []) {
      signal.throwIfAborted();
      const { data } = readStructuredEntry(overlayPath);
      overlays.push(parseOverlayPatchDef(data));
    }

    return {
      archiveSha256,
      packageName,
      version,
      manifest,
      rawPackageJson,
      layers,
      worlds,
      characters,
      scenarios,
      overlays,
      ingestedMediaUris,
      ...(sourceUrl !== undefined ? { sourceUrl } : {}),
    };
  }
}
