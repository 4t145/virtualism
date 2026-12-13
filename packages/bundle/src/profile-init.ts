import fs from 'node:fs';
import path from 'node:path';
import { isMap, isScalar, isSeq, parseDocument, type YAMLMap } from 'yaml';
import {
  BUNDLE_PACKAGE_NAME,
  DEFAULT_BASE_BUNDLES,
  DEFAULT_PROFILE_NAME,
  resolveBundlePackageDir,
} from './dsh-runtime.ts';

const PROFILE_ROOT_CONFIG = '[]\n';
const PROFILE_PATCH_TEMPLATE = '[]\n';
const DEFAULT_INHERIT_SOURCE_PROFILES: readonly string[] = ['web', 'headless'];
const PROFILE_PNPM_WORKSPACE = `packages:
  - .

nodeLinker: hoisted
autoInstallPeers: false
`;

export interface InitVirtualismProfileOptions {
  readonly dshHome: string;
  readonly profileName?: string;
  readonly includeBundle?: string;
  /** Override the local package directory symlinked into `node_modules/<includeBundle>`. */
  readonly bundleDir?: string;
  /**
   * Ordered sibling DSH profile names under `<dshHome>/profiles/<name>` to inspect
   * when seeding a brand-new `cordis.patch.yml`. Defaults to `['web', 'headless']`.
   */
  readonly inheritFromProfiles?: readonly string[];
}

export interface InitVirtualismProfileResult {
  readonly profileName: string;
  readonly profileDir: string;
  readonly manifestPath: string;
  readonly rootConfigPath: string;
  readonly patchPath: string;
  readonly bundles: readonly string[];
  readonly createdManifest: boolean;
  readonly createdPatch: boolean;
  readonly linkedBundle: boolean;
  /** Sibling profile name whose inheritable LLM/theme/locale rows seeded `cordis.patch.yml`, if any. */
  readonly inheritedPatchFrom?: string;
}

function isSafeProfileName(name: string): boolean {
  return (
    name.length > 0 &&
    !name.includes('/') &&
    !name.includes('\\') &&
    name !== '.' &&
    name !== '..' &&
    name !== 'node_modules'
  );
}

function assertValidProfileName(profileName: string): string {
  const trimmed = profileName.trim();
  if (!isSafeProfileName(trimmed)) {
    throw new Error(`Invalid Virtualism profile name: ${JSON.stringify(profileName)}`);
  }
  return trimmed;
}

function readScalarString(map: YAMLMap, key: string): string | undefined {
  const node: unknown = map.get(key, true);
  return isScalar(node) && typeof node.value === 'string' ? node.value : undefined;
}

function isInheritableProfilePatchEntry(id: string | undefined, name: string | undefined): boolean {
  if (id === 'agent-default-model' || name === '@deepseek-ai/dsh-agent-default-model') {
    return true;
  }
  if (
    id === 'llm-pi-ai' ||
    id?.startsWith('llm-') === true ||
    name?.startsWith('@deepseek-ai/dsh-llm-') === true
  ) {
    return true;
  }
  if (id === 'ui-theme' || name === '@deepseek-ai/dsh-client-ui-theme') {
    return true;
  }
  if (id === 'locale' || name === '@deepseek-ai/dsh-client-locale') {
    return true;
  }
  return false;
}

function shouldInheritPatchItem(item: unknown): boolean {
  if (!isMap(item)) {
    return false;
  }
  if (item.has('insert') || item.get('insert') !== undefined) {
    return false;
  }
  const disabledNode: unknown = item.get('disabled', true);
  if (isScalar(disabledNode) && disabledNode.value === true) {
    return false;
  }
  const id = readScalarString(item, 'id');
  const name = readScalarString(item, 'name');
  return isInheritableProfilePatchEntry(id, name);
}

/**
 * Extracts safe user-preference patch entries (LLM providers, default model,
 * UI theme, and locale) from a sibling DSH profile's `cordis.patch.yml` without
 * evaluating custom YAML tags (such as `!!js`) or leaking host coding/UI rows.
 *
 * Returns `null` when the YAML has parse errors, is not a top-level sequence,
 * or contains no inheritable entries.
 */
export function extractInheritableDshProfilePatchYaml(rawYaml: string): string | null {
  const doc = parseDocument(rawYaml, { prettyErrors: true });
  if (doc.errors.length > 0 || !isSeq(doc.contents)) {
    return null;
  }

  const keptItems = doc.contents.items.filter(shouldInheritPatchItem);
  if (keptItems.length === 0) {
    return null;
  }

  doc.contents.items = keptItems;
  return doc.toString();
}

function findInheritableSiblingPatch(
  resolvedHome: string,
  targetProfileName: string,
  candidates: readonly string[],
): Readonly<{ readonly sourceProfile: string; readonly yaml: string }> | undefined {
  for (const rawCandidate of candidates) {
    const candidate = rawCandidate.trim();
    if (candidate === targetProfileName || !isSafeProfileName(candidate)) {
      continue;
    }
    const candidatePatchPath = path.join(resolvedHome, 'profiles', candidate, 'cordis.patch.yml');
    if (!fs.existsSync(candidatePatchPath)) {
      continue;
    }
    try {
      const rawYaml = fs.readFileSync(candidatePatchPath, 'utf8');
      const inheritedYaml = extractInheritableDshProfilePatchYaml(rawYaml);
      if (inheritedYaml !== null) {
        return { sourceProfile: candidate, yaml: inheritedYaml };
      }
    } catch {
      // Ignore unreadable or malformed sibling patches so Virtualism boot never blocks.
    }
  }
  return undefined;
}

function isSameRealPath(linkPath: string, targetPath: string): boolean {
  try {
    return fs.realpathSync(linkPath) === fs.realpathSync(targetPath);
  } catch {
    return false;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function buildTargetBundles(includeBundle: string): readonly string[] {
  const bundles = [...DEFAULT_BASE_BUNDLES];
  if (!bundles.includes(includeBundle)) {
    bundles.push(includeBundle);
  }
  return bundles;
}

function readExistingBundles(manifest: Record<string, unknown>): readonly string[] | undefined {
  const dsh = manifest['dsh'];
  if (!isRecord(dsh)) {
    return undefined;
  }
  const profile = dsh['profile'];
  if (!isRecord(profile)) {
    return undefined;
  }
  const bundles = profile['bundles'];
  if (!Array.isArray(bundles)) {
    return undefined;
  }
  return bundles.filter((item): item is string => typeof item === 'string' && item.length > 0);
}

function ensureLocalBundleLink(
  profileDir: string,
  includeBundle: string,
  targetBundleDir: string,
): boolean {
  const segments = includeBundle.split('/').filter((part) => part.length > 0);
  if (segments.length === 0 || segments.length > 2) {
    return false;
  }
  if (!fs.existsSync(path.join(targetBundleDir, 'package.json'))) {
    return false;
  }

  const linkPath = path.join(profileDir, 'node_modules', ...segments);
  fs.mkdirSync(path.dirname(linkPath), { recursive: true });

  try {
    const stat = fs.lstatSync(linkPath);
    if (stat.isSymbolicLink()) {
      // Preserve valid existing links pointing to the active bundle; repair broken or moved links.
      if (fs.existsSync(linkPath) && isSameRealPath(linkPath, targetBundleDir)) {
        return false;
      }
      fs.unlinkSync(linkPath);
    } else {
      // Real installed directory already exists in profile node_modules; leave untouched.
      return false;
    }
  } catch (error) {
    if (
      typeof error !== 'object' ||
      error === null ||
      !('code' in error) ||
      error.code !== 'ENOENT'
    ) {
      throw error;
    }
  }

  const symlinkType = process.platform === 'win32' ? 'junction' : 'dir';
  fs.symlinkSync(targetBundleDir, linkPath, symlinkType);
  return true;
}

/**
 * Idempotently initializes `<dshHome>/profiles/<profileName>` so `dsh <profileName>`
 * and `virtualism` boot cleanly with `@virtualism/bundle`.
 *
 * Existing user `cordis.patch.yml` files are NEVER overwritten.
 *
 * @throws {Error} when `profileName` is invalid or an existing `package.json` is not a JSON object.
 */
export function initVirtualismProfile(
  options: Readonly<InitVirtualismProfileOptions>,
): InitVirtualismProfileResult {
  const profileName = assertValidProfileName(options.profileName ?? DEFAULT_PROFILE_NAME);
  const includeBundle = options.includeBundle ?? BUNDLE_PACKAGE_NAME;
  const resolvedHome = path.resolve(options.dshHome);
  const profileDir = path.join(resolvedHome, 'profiles', profileName);
  const manifestPath = path.join(profileDir, 'package.json');
  const rootConfigPath = path.join(profileDir, 'cordis.yml');
  const patchPath = path.join(profileDir, 'cordis.patch.yml');
  const workspacePath = path.join(profileDir, 'pnpm-workspace.yaml');

  fs.mkdirSync(profileDir, { recursive: true });

  const defaultBundles = buildTargetBundles(includeBundle);
  let effectiveBundles: readonly string[] = defaultBundles;
  let createdManifest = false;

  if (!fs.existsSync(manifestPath)) {
    const manifest = {
      name: `dsh-profile-${profileName}`,
      private: true,
      type: 'module',
      dependencies: {},
      dsh: {
        profile: {
          bundles: [...defaultBundles],
        },
      },
    };
    fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    createdManifest = true;
  } else {
    const parsed: unknown = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (!isRecord(parsed)) {
      throw new Error(`Profile manifest ${manifestPath} must contain a JSON object`);
    }
    const existingBundles = readExistingBundles(parsed);
    if (existingBundles === undefined) {
      const existingDsh = isRecord(parsed['dsh']) ? parsed['dsh'] : {};
      const existingProfile = isRecord(existingDsh['profile']) ? existingDsh['profile'] : {};
      const updated = {
        ...parsed,
        dsh: {
          ...existingDsh,
          profile: {
            ...existingProfile,
            bundles: [...defaultBundles],
          },
        },
      };
      fs.writeFileSync(manifestPath, `${JSON.stringify(updated, null, 2)}\n`, 'utf8');
      effectiveBundles = defaultBundles;
    } else if (!existingBundles.includes(includeBundle)) {
      const merged = [...existingBundles, includeBundle];
      const existingDsh = isRecord(parsed['dsh']) ? parsed['dsh'] : {};
      const existingProfile = isRecord(existingDsh['profile']) ? existingDsh['profile'] : {};
      const updated = {
        ...parsed,
        dsh: {
          ...existingDsh,
          profile: {
            ...existingProfile,
            bundles: merged,
          },
        },
      };
      fs.writeFileSync(manifestPath, `${JSON.stringify(updated, null, 2)}\n`, 'utf8');
      effectiveBundles = merged;
    } else {
      effectiveBundles = existingBundles;
    }
  }

  if (!fs.existsSync(rootConfigPath)) {
    fs.writeFileSync(rootConfigPath, PROFILE_ROOT_CONFIG, 'utf8');
  }

  let createdPatch = false;
  let inheritedPatchFrom: string | undefined;
  if (!fs.existsSync(patchPath)) {
    const inherited = findInheritableSiblingPatch(
      resolvedHome,
      profileName,
      options.inheritFromProfiles ?? DEFAULT_INHERIT_SOURCE_PROFILES,
    );
    if (inherited !== undefined) {
      fs.writeFileSync(patchPath, inherited.yaml, 'utf8');
      inheritedPatchFrom = inherited.sourceProfile;
    } else {
      fs.writeFileSync(patchPath, PROFILE_PATCH_TEMPLATE, 'utf8');
    }
    createdPatch = true;
  }

  if (!fs.existsSync(workspacePath)) {
    fs.writeFileSync(workspacePath, PROFILE_PNPM_WORKSPACE, 'utf8');
  }

  const targetBundleDir =
    options.bundleDir !== undefined
      ? path.resolve(options.bundleDir)
      : includeBundle === BUNDLE_PACKAGE_NAME
        ? resolveBundlePackageDir()
        : undefined;

  const linkedBundle =
    targetBundleDir !== undefined
      ? ensureLocalBundleLink(profileDir, includeBundle, targetBundleDir)
      : false;

  return {
    profileName,
    profileDir,
    manifestPath,
    rootConfigPath,
    patchPath,
    bundles: effectiveBundles,
    createdManifest,
    createdPatch,
    linkedBundle,
    ...(inheritedPatchFrom !== undefined ? { inheritedPatchFrom } : {}),
  };
}
