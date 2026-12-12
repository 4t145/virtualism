import fs from 'node:fs';
import path from 'node:path';
import {
  BUNDLE_PACKAGE_NAME,
  DEFAULT_BASE_BUNDLES,
  DEFAULT_PROFILE_NAME,
  resolveBundlePackageDir,
} from './dsh-runtime.ts';

const PROFILE_ROOT_CONFIG = '[]\n';
const PROFILE_PATCH_TEMPLATE = '[]\n';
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
}

function assertValidProfileName(profileName: string): string {
  const trimmed = profileName.trim();
  if (
    trimmed.length === 0 ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed === '.' ||
    trimmed === '..' ||
    trimmed === 'node_modules'
  ) {
    throw new Error(`Invalid Virtualism profile name: ${JSON.stringify(profileName)}`);
  }
  return trimmed;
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
      // Preserve valid existing links; repair broken/stale symlinks cleanly.
      if (fs.existsSync(linkPath)) {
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
  if (!fs.existsSync(patchPath)) {
    fs.writeFileSync(patchPath, PROFILE_PATCH_TEMPLATE, 'utf8');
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
  };
}
