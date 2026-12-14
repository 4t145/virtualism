import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync, gzipSync, inflateRawSync } from 'node:zlib';
import { Data, NtExecutable, NtExecutableResource, Resource } from 'resedit';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..');
const DIST_WINDOWS_DIR = path.join(REPO_ROOT, 'dist', 'windows');
const DIST_RELEASE_DIR = path.join(REPO_ROOT, 'dist', 'release');
const RELEASE_DIR = path.join(DIST_WINDOWS_DIR, 'Virtualism');
const RELEASE_EXE_PATH = path.join(RELEASE_DIR, 'Virtualism.exe');
const RELEASE_APP_DIR = path.join(RELEASE_DIR, 'app');
const RELEASE_ZIP_PATH = path.join(DIST_WINDOWS_DIR, 'Virtualism-windows-x64.zip');
const RELEASE_BUNDLE_FILENAME = 'virtualism-app-bundle.tar.gz';
const RELEASE_BUNDLE_PATH = path.join(DIST_RELEASE_DIR, RELEASE_BUNDLE_FILENAME);
const RELEASE_MANIFEST_FILENAME = 'virtualism-update-manifest.json';
const RELEASE_MANIFEST_PATH = path.join(DIST_RELEASE_DIR, RELEASE_MANIFEST_FILENAME);
const BUNDLE_META_FILENAME = 'virtualism-bundle.json';
const GITHUB_RELEASES_LATEST_URL = 'https://github.com/4t145/virtualism/releases/latest';
const LAUNCHER_DIR = path.join(REPO_ROOT, 'launcher');
const LAUNCHER_ICON_PNG = path.join(LAUNCHER_DIR, 'assets', 'icon.png');
const LAUNCHER_MANIFEST_PATH = path.join(LAUNCHER_DIR, 'nsh.json');

const ICON_SIZES = [256, 64, 48, 32, 16];
const WINDOWS_LANG_EN_US = 1033;
const WINDOWS_CODEPAGE_UNICODE = 1200;
const MIN_COMPATIBLE_LAUNCHER_VERSION = '0.1.0';
const MAX_RELEASE_FILE_COUNT = 350;
const MAX_ARCHIVE_BYTES = 25 * 1024 * 1024;
const DEFAULT_SMOKE_NPM_REGISTRY = 'https://registry.npmmirror.com';
const SOURCE_MAPPING_URL_LINE_RE = /^\s*\/\/# sourceMappingURL=.*$/gm;
const FORBIDDEN_WINDOWS_EXECUTE_CAPABILITIES = [
  'powershell.exe',
  'cmd.exe',
  'certutil',
  'sha256sum',
  'shasum',
];
const FORBIDDEN_BYTECODE_SUBSTRINGS = [
  'powershell',
  'EncodedCommand',
  'ExecutionPolicy',
  'Win32_Process',
  'certutil',
];

const PRODUCTION_WORKSPACE_DIRS = [
  'packages/shared',
  'packages/assets',
  'packages/image-gen',
  'packages/prompt-composer',
  'packages/state-mechanics',
  'packages/multi-actor',
  'packages/compaction-rp',
  'packages/layer-frame',
  'packages/showcase-changan',
  'packages/bundle',
  'apps/web',
  'profiles/virtualism',
];

const ALREADY_COMPRESSED_EXTS = new Set([
  '.png',
  '.webp',
  '.jpg',
  '.jpeg',
  '.gif',
  '.zip',
  '.gz',
  '.br',
  '.zst',
  '.woff2',
]);

function formatBytes(bytes) {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1)} KiB`;
  }
  return `${bytes} B`;
}

function runCommandOrThrow(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? REPO_ROOT,
    env: options.env ?? process.env,
    stdio: options.capture ? 'pipe' : 'inherit',
    encoding: 'utf8',
  });
  if (result.error !== undefined) {
    throw new Error(`Failed to execute "${command}": ${result.error.message}`, {
      cause: result.error,
    });
  }
  if (result.status !== 0) {
    const detail = options.capture ? `\n${result.stdout ?? ''}\n${result.stderr ?? ''}` : '';
    throw new Error(
      `Command "${command} ${args.join(' ')}" exited with status ${result.status ?? 'null'}${detail}`,
    );
  }
  return {
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

function parseLauncherVersion() {
  const manifest = JSON.parse(fs.readFileSync(LAUNCHER_MANIFEST_PATH, 'utf8'));
  const raw = typeof manifest.version === 'string' ? manifest.version.trim() : '0.1.0';
  const match = /^(\d+)\.(\d+)\.(\d+)(?:\.(\d+))?/.exec(raw);
  if (match === null) {
    return { major: 0, minor: 1, patch: 0, build: 0, semver: '0.1.0', text: '0.1.0.0' };
  }
  const major = Number.parseInt(match[1] ?? '0', 10);
  const minor = Number.parseInt(match[2] ?? '1', 10);
  const patch = Number.parseInt(match[3] ?? '0', 10);
  const build = Number.parseInt(match[4] ?? '0', 10);
  return {
    major,
    minor,
    patch,
    build,
    semver: `${major}.${minor}.${patch}`,
    text: `${major}.${minor}.${patch}.${build}`,
  };
}

/**
 * Generates multi-resolution PNG frames (`256, 64, 48, 32, 16`) with `ffmpeg` and assembles a
 * standard Windows Vista/10/11 PNG-in-ICO binary buffer.
 */
async function buildMultiSizeIcoBuffer(sourcePngPath) {
  const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'virtualism-ico-'));
  try {
    const frames = [];
    for (const size of ICON_SIZES) {
      const outPng = path.join(tempDir, `icon-${size}.png`);
      execFileSync(
        'ffmpeg',
        [
          '-y',
          '-loglevel',
          'error',
          '-i',
          sourcePngPath,
          '-vf',
          `scale=${size}:${size}:flags=lanczos`,
          '-frames:v',
          '1',
          outPng,
        ],
        { stdio: 'pipe' },
      );
      const pngBytes = await fsp.readFile(outPng);
      frames.push({ size, pngBytes });
    }

    const headerSize = 6;
    const dirEntrySize = 16;
    const directoryEnd = headerSize + dirEntrySize * frames.length;
    const totalPayload = frames.reduce((sum, frame) => sum + frame.pngBytes.length, 0);
    const ico = Buffer.alloc(directoryEnd + totalPayload);

    // ICONDIR header: reserved=0, type=1 (ICO), count=frames.length
    ico.writeUInt16LE(0, 0);
    ico.writeUInt16LE(1, 2);
    ico.writeUInt16LE(frames.length, 4);

    let dataOffset = directoryEnd;
    for (let i = 0; i < frames.length; i += 1) {
      const frame = frames[i];
      if (frame === undefined) continue;
      const entryOff = headerSize + i * dirEntrySize;
      const dimByte = frame.size >= 256 ? 0 : frame.size;
      ico.writeUInt8(dimByte, entryOff + 0); // width (0 encodes 256)
      ico.writeUInt8(dimByte, entryOff + 1); // height (0 encodes 256)
      ico.writeUInt8(0, entryOff + 2); // color palette count
      ico.writeUInt8(0, entryOff + 3); // reserved
      ico.writeUInt16LE(1, entryOff + 4); // color planes
      ico.writeUInt16LE(32, entryOff + 6); // bits per pixel
      ico.writeUInt32LE(frame.pngBytes.length, entryOff + 8); // bytes in resource
      ico.writeUInt32LE(dataOffset, entryOff + 12); // image offset
      frame.pngBytes.copy(ico, dataOffset);
      dataOffset += frame.pngBytes.length;
    }

    return ico;
  } finally {
    await fsp.rm(tempDir, { recursive: true, force: true });
  }
}

/**
 * Strips an unreferenced trailing COFF symbol + string table emitted by cross-linkers (`lld-link`)
 * so `pe-library`/`resedit` can parse the PE binary cleanly. Verifies every PE structural invariant
 * before truncating so real overlays or long section names are never damaged.
 */
function stripTrailingCoffSymbols(rawExe) {
  if (rawExe.length < 0x40 || rawExe.readUInt16LE(0) !== 0x5a4d) {
    throw new Error('Invalid PE executable: missing MZ header');
  }
  const peOff = rawExe.readUInt32LE(0x3c);
  if (peOff + 24 > rawExe.length || rawExe.readUInt32LE(peOff) !== 0x00004550) {
    throw new Error('Invalid PE executable: missing PE\\0\\0 signature');
  }

  const numSections = rawExe.readUInt16LE(peOff + 6);
  const ptrToSymbolTable = rawExe.readUInt32LE(peOff + 12);
  const numSymbols = rawExe.readUInt32LE(peOff + 16);
  const optionalHeaderSize = rawExe.readUInt16LE(peOff + 20);
  if (numSymbols === 0 && ptrToSymbolTable === 0) {
    return rawExe;
  }

  const sectionTableOff = peOff + 24 + optionalHeaderSize;
  let lastSectionEnd = 0;
  for (let i = 0; i < numSections; i += 1) {
    const off = sectionTableOff + i * 40;
    const name = rawExe
      .subarray(off, off + 8)
      .toString('ascii')
      .replace(/\0+$/, '');
    if (name.startsWith('/')) {
      throw new Error(
        `Refusing to strip COFF string table: section "${name}" references long string-table name`,
      );
    }
    const rawSize = rawExe.readUInt32LE(off + 16);
    const rawPtr = rawExe.readUInt32LE(off + 20);
    if (rawPtr + rawSize > lastSectionEnd) {
      lastSectionEnd = rawPtr + rawSize;
    }
  }

  if (ptrToSymbolTable < lastSectionEnd) {
    throw new Error(
      `COFF symbol table (${ptrToSymbolTable}) overlaps section data ending at ${lastSectionEnd}`,
    );
  }
  const strTabOff = ptrToSymbolTable + numSymbols * 18;
  if (strTabOff + 4 > rawExe.length) {
    throw new Error('COFF symbol table extends past end of PE file');
  }
  const strTabSize = rawExe.readUInt32LE(strTabOff);
  const strTabEnd = strTabOff + strTabSize;
  if (strTabEnd > rawExe.length) {
    throw new Error('COFF string table extends past end of PE file');
  }
  for (let i = strTabEnd; i < rawExe.length; i += 1) {
    if (rawExe[i] !== 0) {
      throw new Error(
        `Refusing to strip COFF symbol table: non-zero overlay data found at byte ${i}`,
      );
    }
  }

  const stripped = Buffer.from(rawExe.subarray(0, ptrToSymbolTable));
  stripped.writeUInt32LE(0, peOff + 12);
  stripped.writeUInt32LE(0, peOff + 16);
  return stripped;
}

function locatePeChecksumOffset(buf) {
  if (buf.length < 0x40 || buf.readUInt16LE(0) !== 0x5a4d) {
    throw new Error('Invalid PE executable: missing MZ header');
  }
  const peOff = buf.readUInt32LE(0x3c);
  if (peOff + 24 > buf.length || buf.readUInt32LE(peOff) !== 0x00004550) {
    throw new Error('Invalid PE executable: missing PE\\0\\0 signature');
  }
  const optionalHeaderSize = buf.readUInt16LE(peOff + 20);
  const optOff = peOff + 24;
  const checksumOff = optOff + 64;
  if (optionalHeaderSize < 68 || checksumOff + 4 > buf.length) {
    throw new Error('Invalid PE executable: Optional Header too small for CheckSum');
  }
  const magic = buf.readUInt16LE(optOff);
  if (magic !== 0x010b && magic !== 0x020b) {
    throw new Error(
      `Invalid PE executable: unsupported Optional Header magic 0x${magic.toString(16)}`,
    );
  }
  return checksumOff;
}

/**
 * Computes the Microsoft PE Optional Header CheckSum (`ImageHlp!CheckSumMappedFile` algorithm):
 * 16-bit one's-complement folded sum of the image with the 4-byte CheckSum field zeroed, plus
 * the total image byte length. Works identically for PE32 (`0x10b`) and PE32+ (`0x20b`).
 */
export function computePeChecksum(buf) {
  const checksumOff = locatePeChecksumOffset(buf);
  let sum = 0;
  for (let i = 0; i < buf.length; i += 2) {
    const b0 = i >= checksumOff && i < checksumOff + 4 ? 0 : (buf[i] ?? 0);
    const b1 =
      i + 1 < buf.length && !(i + 1 >= checksumOff && i + 1 < checksumOff + 4)
        ? (buf[i + 1] ?? 0)
        : 0;
    sum += b0 | (b1 << 8);
    sum = (sum & 0xffff) + (sum >>> 16);
  }
  sum = ((sum & 0xffff) + (sum >>> 16)) & 0xffff;
  return (sum + buf.length) >>> 0;
}

/**
 * Computes and writes a valid non-zero PE Optional Header CheckSum into `exeBuf` in-place,
 * then verifies the written value against a fresh recomputation.
 */
export function writePeChecksum(exeBuf) {
  const checksumOff = locatePeChecksumOffset(exeBuf);
  exeBuf.writeUInt32LE(0, checksumOff);
  const checksum = computePeChecksum(exeBuf);
  exeBuf.writeUInt32LE(checksum, checksumOff);
  const written = exeBuf.readUInt32LE(checksumOff);
  if (written === 0 || written !== checksum || computePeChecksum(exeBuf) !== written) {
    throw new Error(
      `PE CheckSum verification failed: expected 0x${checksum.toString(16)}, got 0x${written.toString(16)}`,
    );
  }
  return checksum;
}

/**
 * Static AV-hygiene gate verifying that packaged Windows capabilities grant zero high-risk
 * LOLBins and that the compiled QuickJS bytecode (`nsh/bundle.nshc`) contains zero high-risk
 * heuristic strings before the release archive is created.
 */
export async function assertCleanWindowsCapabilitiesAndBytecode(releaseDir = RELEASE_DIR) {
  const capabilitiesPath = path.join(releaseDir, 'nsh', 'capabilities.json');
  const bundlePath = path.join(releaseDir, 'nsh', 'bundle.nshc');

  const rawCaps = JSON.parse(await fsp.readFile(capabilitiesPath, 'utf8'));
  const executeList = rawCaps?.process?.execute;
  if (!Array.isArray(executeList)) {
    throw new Error(
      `AV-hygiene gate failed: ${capabilitiesPath} is missing a process.execute array`,
    );
  }

  const normalizedExecute = new Set(
    executeList.filter((item) => typeof item === 'string').map((item) => item.trim().toLowerCase()),
  );
  const forbiddenCapabilitiesFound = FORBIDDEN_WINDOWS_EXECUTE_CAPABILITIES.filter((entry) =>
    normalizedExecute.has(entry.toLowerCase()),
  );
  if (forbiddenCapabilitiesFound.length > 0) {
    throw new Error(
      `AV-hygiene gate failed: ${capabilitiesPath} grants forbidden process.execute entries: ${forbiddenCapabilitiesFound.join(', ')}`,
    );
  }

  const bytecode = await fsp.readFile(bundlePath);
  const bytecodeAsciiLower = bytecode.toString('latin1').toLowerCase();
  const forbiddenStringsFound = FORBIDDEN_BYTECODE_SUBSTRINGS.filter((needle) =>
    bytecodeAsciiLower.includes(needle.toLowerCase()),
  );
  if (forbiddenStringsFound.length > 0) {
    throw new Error(
      `AV-hygiene gate failed: ${bundlePath} contains forbidden heuristic substring(s): ${forbiddenStringsFound.join(', ')}`,
    );
  }

  return {
    executeCount: executeList.length,
    bytecodeBytes: bytecode.length,
  };
}

async function patchWindowsExecutableResources(exePath, versionInfo) {
  const icoBuffer = await buildMultiSizeIcoBuffer(LAUNCHER_ICON_PNG);
  const iconFile = Data.IconFile.from(icoBuffer);
  if (iconFile.icons.length !== ICON_SIZES.length) {
    throw new Error(`Expected ${ICON_SIZES.length} ICO frames, got ${iconFile.icons.length}`);
  }

  const rawExe = await fsp.readFile(exePath);
  const cleanExe = stripTrailingCoffSymbols(rawExe);
  const exe = NtExecutable.from(cleanExe, { ignoreCert: true });
  const res = NtExecutableResource.from(exe);

  Resource.IconGroupEntry.replaceIconsForResource(
    res.entries,
    1,
    WINDOWS_LANG_EN_US,
    iconFile.icons.map((item) => item.data),
  );

  const vi = Resource.VersionInfo.createEmpty();
  vi.fixedInfo.fileOS = Resource.VersionFileOS.NT_Windows32;
  vi.fixedInfo.fileType = Resource.VersionFileType.App;
  vi.setFileVersion(
    versionInfo.major,
    versionInfo.minor,
    versionInfo.patch,
    versionInfo.build,
    WINDOWS_LANG_EN_US,
  );
  vi.setProductVersion(
    versionInfo.major,
    versionInfo.minor,
    versionInfo.patch,
    versionInfo.build,
    WINDOWS_LANG_EN_US,
  );
  vi.setStringValues(
    { lang: WINDOWS_LANG_EN_US, codepage: WINDOWS_CODEPAGE_UNICODE },
    {
      FileDescription: 'Virtualism Desktop Launcher',
      ProductName: 'Virtualism',
      CompanyName: 'Virtualism',
      OriginalFilename: 'Virtualism.exe',
      InternalName: 'Virtualism',
      FileVersion: versionInfo.text,
      ProductVersion: versionInfo.text,
    },
  );
  vi.outputToResourceEntries(res.entries);
  res.outputResource(exe);

  const patchedExe = Buffer.from(exe.generate());
  const checksum = writePeChecksum(patchedExe);
  await fsp.writeFile(exePath, patchedExe);

  // Round-trip verification of embedded PE resources and header checksum.
  const verifyExe = NtExecutable.from(patchedExe, { ignoreCert: true });
  const verifyRes = NtExecutableResource.from(verifyExe);
  const iconGroups = Resource.IconGroupEntry.fromEntries(verifyRes.entries);
  const versionInfos = Resource.VersionInfo.fromEntries(verifyRes.entries);
  if (iconGroups.length === 0 || (iconGroups[0]?.icons.length ?? 0) !== ICON_SIZES.length) {
    throw new Error('PE icon resource verification failed after patching Virtualism.exe');
  }
  const verifiedStrings = versionInfos[0]?.getStringValues({
    lang: WINDOWS_LANG_EN_US,
    codepage: WINDOWS_CODEPAGE_UNICODE,
  });
  if (
    verifiedStrings?.ProductName !== 'Virtualism' ||
    verifiedStrings?.OriginalFilename !== 'Virtualism.exe'
  ) {
    throw new Error('PE VersionInfo resource verification failed after patching Virtualism.exe');
  }
  const verifiedChecksum = patchedExe.readUInt32LE(locatePeChecksumOffset(patchedExe));
  if (verifiedChecksum === 0 || verifiedChecksum !== checksum) {
    throw new Error('PE CheckSum verification failed after patching Virtualism.exe');
  }

  return {
    originalSize: rawExe.length,
    patchedSize: patchedExe.length,
    iconFrameCount: iconGroups[0]?.icons.length ?? 0,
    checksum,
  };
}

function isExcludedBuildArtifact(filePath) {
  const base = path.basename(filePath);
  if (
    base === 'tests.js' ||
    base === 'tests.d.ts' ||
    base === 'tests.js.map' ||
    base === 'tests.d.ts.map' ||
    base.endsWith('.test.js') ||
    base.endsWith('.test.d.ts') ||
    base.endsWith('.test.js.map') ||
    base.endsWith('.test.d.ts.map') ||
    base.endsWith('.d.ts') ||
    base.endsWith('.d.ts.map') ||
    base.endsWith('.js.map')
  ) {
    return true;
  }
  return false;
}

/**
 * Copies a compiled JS file while stripping trailing/inline `//# sourceMappingURL=...` directives
 * (reducing bundled `apps/web/lib/client.js` from ~10.4 MiB to ~3.1 MiB and keeping every file
 * well below NSH's 8 MiB `fs.writeFile` cap for read-only fallback mirroring).
 */
async function copyStrippedJsFile(srcPath, dstPath) {
  const raw = await fsp.readFile(srcPath, 'utf8');
  const stripped = raw.replace(SOURCE_MAPPING_URL_LINE_RE, '');
  await fsp.writeFile(dstPath, stripped, 'utf8');
}

async function copyCompiledLibDir(srcLibDir, dstLibDir) {
  await fsp.mkdir(dstLibDir, { recursive: true });
  const entries = await fsp.readdir(srcLibDir, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(srcLibDir, entry.name);
    const dstPath = path.join(dstLibDir, entry.name);
    if (entry.isDirectory()) {
      await copyCompiledLibDir(srcPath, dstPath);
    } else if (entry.isFile() && !isExcludedBuildArtifact(srcPath)) {
      if (
        entry.name.endsWith('.js') ||
        entry.name.endsWith('.mjs') ||
        entry.name.endsWith('.cjs')
      ) {
        await copyStrippedJsFile(srcPath, dstPath);
      }
    }
  }
}

async function copyWebCompiledLib(srcLibDir, dstLibDir) {
  await fsp.mkdir(dstLibDir, { recursive: true });
  for (const requiredFile of ['index.js', 'client.js']) {
    const srcPath = path.join(srcLibDir, requiredFile);
    if (!fs.existsSync(srcPath)) {
      throw new Error(`Expected compiled @virtualism/web artifact at ${srcPath}`);
    }
    await copyStrippedJsFile(srcPath, path.join(dstLibDir, requiredFile));
  }

  const entries = await fsp.readdir(srcLibDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isFile() && entry.name.startsWith('client') && entry.name.endsWith('.css')) {
      await fsp.copyFile(path.join(srcLibDir, entry.name), path.join(dstLibDir, entry.name));
    }
  }
}

async function collectWorkspaceVersions() {
  const versions = new Map();
  for (const relPkgDir of PRODUCTION_WORKSPACE_DIRS) {
    const pkgJsonPath = path.join(REPO_ROOT, relPkgDir, 'package.json');
    const pkgJson = JSON.parse(await fsp.readFile(pkgJsonPath, 'utf8'));
    if (typeof pkgJson.name !== 'string' || typeof pkgJson.version !== 'string') {
      throw new Error(`Missing name/version in ${pkgJsonPath}`);
    }
    versions.set(pkgJson.name, pkgJson.version);
  }
  return versions;
}

function rewriteWorkspaceSpecifiers(pkgJson, workspaceVersions, relPkgDir) {
  for (const field of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
    const deps = pkgJson[field];
    if (deps === undefined || deps === null || typeof deps !== 'object') {
      continue;
    }
    for (const [depName, rawSpec] of Object.entries(deps)) {
      if (typeof rawSpec === 'string' && rawSpec.startsWith('workspace:')) {
        const exactVersion = workspaceVersions.get(depName);
        if (exactVersion === undefined) {
          throw new Error(
            `Cannot resolve workspace specifier "${depName}": "${rawSpec}" in ${relPkgDir}/package.json`,
          );
        }
        deps[depName] = exactVersion;
      }
    }
  }

  const serialized = `${JSON.stringify(pkgJson, null, 2)}\n`;
  if (serialized.includes('workspace:')) {
    throw new Error(
      `Unresolved "workspace:" specifier remains in staged ${relPkgDir}/package.json`,
    );
  }
  return serialized;
}

async function assertSlimReleaseInvariants(rootDir) {
  let fileCount = 0;
  let totalBytes = 0;
  const symlinks = [];
  const nodeModulesDirs = [];
  const workspaceSpecFiles = [];
  const stack = [rootDir];

  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined) continue;
    const entries = await fsp.readdir(current);
    for (const name of entries) {
      const fullPath = path.join(current, name);
      const stat = await fsp.lstat(fullPath);
      if (stat.isSymbolicLink()) {
        symlinks.push(path.relative(rootDir, fullPath));
      } else if (stat.isDirectory()) {
        if (name === 'node_modules') {
          nodeModulesDirs.push(path.relative(rootDir, fullPath));
        }
        stack.push(fullPath);
      } else if (stat.isFile()) {
        fileCount += 1;
        totalBytes += stat.size;
        if (name === 'package.json') {
          const raw = await fsp.readFile(fullPath, 'utf8');
          if (raw.includes('workspace:')) {
            workspaceSpecFiles.push(path.relative(rootDir, fullPath));
          }
        }
      }
    }
  }

  if (symlinks.length > 0) {
    throw new Error(
      `Found ${symlinks.length} symlink(s) in Windows release tree (must be 0): ${symlinks.slice(0, 10).join(', ')}`,
    );
  }
  if (nodeModulesDirs.length > 0) {
    throw new Error(
      `Found ${nodeModulesDirs.length} node_modules directory(ies) in slim release tree (must be 0): ${nodeModulesDirs.join(', ')}`,
    );
  }
  if (workspaceSpecFiles.length > 0) {
    throw new Error(
      `Found unresolved "workspace:" specifier(s) in staged package.json: ${workspaceSpecFiles.join(', ')}`,
    );
  }
  if (fileCount >= MAX_RELEASE_FILE_COUNT) {
    throw new Error(
      `Slim Windows release file count (${fileCount}) exceeds limit (${MAX_RELEASE_FILE_COUNT})`,
    );
  }
  return { fileCount, totalBytes };
}

async function stageWindowsAppPayload() {
  await fsp.rm(RELEASE_APP_DIR, { recursive: true, force: true });
  await fsp.mkdir(RELEASE_APP_DIR, { recursive: true });

  const workspaceVersions = await collectWorkspaceVersions();
  const bundleVersion = workspaceVersions.get('@virtualism/bundle');
  if (bundleVersion === undefined) {
    throw new Error('Could not resolve version for @virtualism/bundle');
  }

  // Stub out disabled LibreOffice kit so first-run `npm install` skips downloading ~75 MiB of
  // unused binaries on end-user machines.
  const emptyStubDir = path.join(RELEASE_APP_DIR, 'stubs', 'empty');
  await fsp.mkdir(emptyStubDir, { recursive: true });
  await fsp.writeFile(
    path.join(emptyStubDir, 'package.json'),
    `${JSON.stringify(
      {
        name: '@deepseek-ai/libreoffice-kit',
        version: '0.0.0-stub',
        type: 'module',
        exports: './index.js',
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
  await fsp.writeFile(path.join(emptyStubDir, 'index.js'), 'export {};\n', 'utf8');

  await fsp.writeFile(
    path.join(RELEASE_APP_DIR, 'package.json'),
    `${JSON.stringify(
      {
        name: 'virtualism-standalone-runtime',
        private: true,
        type: 'module',
        workspaces: ['packages/*', 'apps/*', 'profiles/*'],
        dependencies: {
          '@virtualism/bundle': bundleVersion,
        },
        overrides: {
          zod: '4.6.6',
          '@deepseek-ai/libreoffice-kit': 'file:./stubs/empty',
        },
      },
      null,
      2,
    )}\n`,
    'utf8',
  );

  await fsp.mkdir(path.join(RELEASE_APP_DIR, 'scripts'), { recursive: true });
  await fsp.copyFile(
    path.join(REPO_ROOT, 'scripts', 'start-web.mjs'),
    path.join(RELEASE_APP_DIR, 'scripts', 'start-web.mjs'),
  );

  for (const relPkgDir of PRODUCTION_WORKSPACE_DIRS) {
    const srcDir = path.join(REPO_ROOT, relPkgDir);
    const dstDir = path.join(RELEASE_APP_DIR, relPkgDir);
    await fsp.mkdir(dstDir, { recursive: true });

    const pkgJson = JSON.parse(await fsp.readFile(path.join(srcDir, 'package.json'), 'utf8'));
    delete pkgJson.devDependencies;
    delete pkgJson.scripts;

    if (relPkgDir === 'apps/web') {
      // apps/web/lib/index.js has zero runtime imports and lib/client.js bundles all browser UI
      // deps via esbuild, so trim browser-only dependencies to avoid ~50+ MiB of unused downloads.
      const deps = pkgJson.dependencies ?? {};
      const cordisVersion = deps['@deepseek-ai/cordis'];
      const zodVersion = deps['zod'];
      const sharedVersion = workspaceVersions.get('@virtualism/shared');
      if (
        typeof cordisVersion !== 'string' ||
        typeof zodVersion !== 'string' ||
        typeof sharedVersion !== 'string'
      ) {
        throw new Error(
          'apps/web/package.json is missing required runtime dependency (@deepseek-ai/cordis, @virtualism/shared, or zod)',
        );
      }
      pkgJson.dependencies = {
        '@deepseek-ai/cordis': cordisVersion,
        '@virtualism/shared': sharedVersion,
        zod: zodVersion,
      };
    }

    const sanitizedPkgText = rewriteWorkspaceSpecifiers(pkgJson, workspaceVersions, relPkgDir);
    await fsp.writeFile(path.join(dstDir, 'package.json'), sanitizedPkgText, 'utf8');

    const srcLib = path.join(srcDir, 'lib');
    if (fs.existsSync(srcLib)) {
      if (relPkgDir === 'apps/web') {
        await copyWebCompiledLib(srcLib, path.join(dstDir, 'lib'));
      } else {
        await copyCompiledLibDir(srcLib, path.join(dstDir, 'lib'));
      }
    }

    for (const subdir of ['assets', 'bin', 'locale']) {
      const srcSub = path.join(srcDir, subdir);
      if (fs.existsSync(srcSub)) {
        await fsp.cp(srcSub, path.join(dstDir, subdir), { recursive: true, dereference: true });
      }
    }

    for (const file of ['cordis.patch.yml', 'icon.svg']) {
      const srcFile = path.join(srcDir, file);
      if (fs.existsSync(srcFile)) {
        await fsp.copyFile(srcFile, path.join(dstDir, file));
      }
    }
  }
}

function canonicalizeJsonValue(value) {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeJsonValue(item));
  }
  if (typeof value === 'object' && value !== null) {
    const sorted = {};
    for (const key of Object.keys(value).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
      sorted[key] = canonicalizeJsonValue(value[key]);
    }
    return sorted;
  }
  return value;
}

/**
 * Computes deterministic `virtualism-bundle.json` identity metadata over all staged files in
 * `appDir` (excluding `virtualism-bundle.json` itself): `buildId` covers sorted relative paths
 * and bytes, while `depsHash` covers root and workspace `package.json` dependency graphs.
 */
export async function computeBundleMetadata(appDir, version, builtAt = new Date().toISOString()) {
  const files = await collectFilesSorted(appDir);
  const buildHash = createHash('sha256');
  const depsHash = createHash('sha256');

  for (const { fullPath } of files) {
    const relPosix = path.relative(appDir, fullPath).split(path.sep).join('/');
    if (relPosix === BUNDLE_META_FILENAME) {
      continue;
    }
    const rawBytes = await fsp.readFile(fullPath);
    buildHash.update(relPosix, 'utf8');
    buildHash.update('\0');
    buildHash.update(rawBytes);
    buildHash.update('\0');

    if (path.basename(fullPath) === 'package.json') {
      const parsed = JSON.parse(rawBytes.toString('utf8'));
      const depSlice = canonicalizeJsonValue({
        dependencies: parsed.dependencies ?? {},
        optionalDependencies: parsed.optionalDependencies ?? {},
        peerDependencies: parsed.peerDependencies ?? {},
        overrides: parsed.overrides ?? {},
        workspaces: parsed.workspaces ?? [],
      });
      depsHash.update(relPosix, 'utf8');
      depsHash.update('\0');
      depsHash.update(JSON.stringify(depSlice), 'utf8');
      depsHash.update('\0');
    }
  }

  return {
    schemaVersion: 1,
    version,
    buildId: buildHash.digest('hex').slice(0, 16).toLowerCase(),
    depsHash: depsHash.digest('hex').slice(0, 16).toLowerCase(),
    builtAt,
  };
}

async function writeBundleMetadata(appDir, version) {
  const metadata = await computeBundleMetadata(appDir, version);
  await fsp.writeFile(
    path.join(appDir, BUNDLE_META_FILENAME),
    `${JSON.stringify(metadata, null, 2)}\n`,
    'utf8',
  );
  return metadata;
}

function locateCoLocatedNpmCli() {
  const realNode = fs.realpathSync(process.execPath);
  const candidateNodePaths = [realNode, process.execPath];
  for (const nodePath of candidateNodePaths) {
    const nodeDir = path.dirname(nodePath);
    const posixCandidate = path.join(
      path.dirname(nodeDir),
      'lib',
      'node_modules',
      'npm',
      'bin',
      'npm-cli.js',
    );
    if (fs.existsSync(posixCandidate)) {
      return posixCandidate;
    }
    const winCandidate = path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js');
    if (fs.existsSync(winCandidate)) {
      return winCandidate;
    }
  }
  throw new Error(`Could not locate co-located npm-cli.js next to Node binary ${realNode}`);
}

/**
 * Copies the staged slim `app/` skeleton into an isolated temp directory, runs the exact same
 * `npm install` command the desktop launcher uses on first launch, and verifies `virtualism.mjs`
 * CLI, `doctor --json`, and all 10 `@virtualism/*` ESM imports while keeping `dist/` pristine.
 */
async function smokeTestStagedSkeleton() {
  const smokeDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'virtualism-win-smoke-'));
  try {
    await fsp.cp(RELEASE_APP_DIR, smokeDir, { recursive: true });
    const npmCliJs = locateCoLocatedNpmCli();
    const registryUrl = process.env.NPM_CONFIG_REGISTRY || DEFAULT_SMOKE_NPM_REGISTRY;
    console.log(`Running isolated first-run npm install smoke test (${registryUrl})...`);
    runCommandOrThrow(
      process.execPath,
      [
        npmCliJs,
        'install',
        '--omit=dev',
        '--ignore-scripts',
        '--no-audit',
        '--no-fund',
        '--registry',
        registryUrl,
      ],
      { cwd: smokeDir },
    );

    const cliEntry = path.join(smokeDir, 'packages', 'bundle', 'bin', 'virtualism.mjs');
    const versionOut = runCommandOrThrow(process.execPath, [cliEntry, '--version'], {
      cwd: smokeDir,
      capture: true,
    });
    const versionText = versionOut.stdout.trim();
    if (versionText.length === 0) {
      throw new Error('Smoke-tested virtualism.mjs --version returned empty output');
    }

    const doctorOut = runCommandOrThrow(process.execPath, [cliEntry, 'doctor', '--json'], {
      cwd: smokeDir,
      capture: true,
    });
    const report = JSON.parse(doctorOut.stdout);
    if (report.ok !== true || report.bundlePatchExists !== true) {
      throw new Error(`Smoke-tested virtualism doctor failed: ${doctorOut.stdout}`);
    }
    console.log(
      `Isolated skeleton smoke-test passed: virtualism ${versionText}, DSH ${report.dshRuntimeVersion}, Node ${report.nodeVersion}`,
    );

    runCommandOrThrow(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        [
          "const pkgs = ['@virtualism/shared', '@virtualism/assets', '@virtualism/image-gen', '@virtualism/prompt-composer',",
          "  '@virtualism/state-mechanics', '@virtualism/multi-actor', '@virtualism/compaction-rp',",
          "  '@virtualism/layer-frame', '@virtualism/showcase-changan', '@virtualism/bundle', '@virtualism/web'];",
          'for (const pkg of pkgs) { await import(pkg); }',
          "console.log('Verified ' + pkgs.length + ' @virtualism/* ESM modules resolve cleanly.');",
        ].join(' '),
      ],
      { cwd: smokeDir },
    );
  } finally {
    await fsp.rm(smokeDir, { recursive: true, force: true });
  }
}

async function writeReleaseReadme() {
  const lines = [
    'Virtualism Desktop for Windows (x64)',
    '====================================',
    '',
    '快速开始 / Quick Start',
    '----------------------',
    '1. 请先将整个 Virtualism 文件夹完整解压到任意本地目录（不要直接在压缩包预览中运行）。',
    '   Extract the entire "Virtualism" folder to a local directory before running.',
    '2. 双击运行 Virtualism.exe，点击「启动服务」。',
    '   Double-click Virtualism.exe and click "Start Service".',
    '3. 首次点击「启动服务」时，启动器会自动配置 Node.js 24（如尚未安装），并通过测速最快的镜像源（npmmirror / npmjs）自动安装运行依赖；后续启动均为秒开。',
    '   On first click of "Start Service", the launcher automatically provisions Node.js 24',
    '   (if not installed) and installs Virtualism runtime dependencies using the fastest',
    '   detected mirror (npmmirror / npmjs). Subsequent starts are instant.',
    '4. 如需手动指定国内镜像源或配置代理，可在主界面右上角「设置 -> 网络与国内加速」中调整。',
    '   To pick a mirror or configure a custom proxy, open Settings -> Network & Mirrors.',
    '',
    '目录说明 / Contents',
    '-------------------',
    '- Virtualism.exe  桌面启动器主程序（支持系统托盘后台运行）',
    '- nsh/            启动器界面与资源文件',
    '- app/            预编译的 Virtualism 运行骨架（零符号链接，首次启动自动安装运行依赖）',
    '',
  ];
  await fsp.writeFile(path.join(RELEASE_DIR, 'README.txt'), lines.join('\r\n'), 'utf8');
}

function toDosDateTime(mtime) {
  const year = Math.max(1980, Math.min(2107, mtime.getFullYear()));
  const month = mtime.getMonth() + 1;
  const day = mtime.getDate();
  const hours = mtime.getHours();
  const minutes = mtime.getMinutes();
  const seconds = Math.floor(mtime.getSeconds() / 2);
  return {
    dosTime: (hours << 11) | (minutes << 5) | seconds,
    dosDate: ((year - 1980) << 9) | (month << 5) | day,
  };
}

async function collectFilesSorted(rootDir) {
  const results = [];
  async function walk(dir) {
    const entries = await fsp.readdir(dir);
    entries.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    for (const name of entries) {
      const fullPath = path.join(dir, name);
      const stat = await fsp.lstat(fullPath);
      if (stat.isSymbolicLink()) {
        throw new Error(`Unexpected symlink while zipping: ${fullPath}`);
      }
      if (stat.isDirectory()) {
        await walk(fullPath);
      } else if (stat.isFile()) {
        results.push({ fullPath, stat });
      }
    }
  }
  await walk(rootDir);
  return results;
}

/**
 * Writes a standards-compliant streaming PKZIP archive (UTF-8 filenames, MS-DOS attributes,
 * optimal Store/Deflate per entry) without external `zip` binaries.
 */
async function createZipArchive(sourceDir, archiveRootPrefix, outputZipPath) {
  const files = await collectFilesSorted(sourceDir);
  const fh = await fsp.open(outputZipPath, 'w');
  const centralRecords = [];
  let offset = 0;

  try {
    for (const { fullPath, stat } of files) {
      const relPosix = path.relative(sourceDir, fullPath).split(path.sep).join('/');
      const entryName = `${archiveRootPrefix}/${relPosix}`;
      const nameBuf = Buffer.from(entryName, 'utf8');
      const rawData = await fsp.readFile(fullPath);
      const fileCrc = crc32(rawData) >>> 0;
      const ext = path.extname(fullPath).toLowerCase();

      let method = 0;
      let payload = rawData;
      if (rawData.length > 0 && !ALREADY_COMPRESSED_EXTS.has(ext)) {
        const deflated = deflateRawSync(rawData, { level: 6 });
        if (deflated.length < rawData.length) {
          method = 8;
          payload = deflated;
        }
      }

      const { dosTime, dosDate } = toDosDateTime(stat.mtime);
      const flags = 0x0800; // UTF-8 filename encoding

      const localHeader = Buffer.alloc(30);
      localHeader.writeUInt32LE(0x04034b50, 0);
      localHeader.writeUInt16LE(20, 4); // version needed to extract (2.0)
      localHeader.writeUInt16LE(flags, 6);
      localHeader.writeUInt16LE(method, 8);
      localHeader.writeUInt16LE(dosTime, 10);
      localHeader.writeUInt16LE(dosDate, 12);
      localHeader.writeUInt32LE(fileCrc, 14);
      localHeader.writeUInt32LE(payload.length, 18);
      localHeader.writeUInt32LE(rawData.length, 22);
      localHeader.writeUInt16LE(nameBuf.length, 26);
      localHeader.writeUInt16LE(0, 28); // extra field length

      await fh.write(localHeader);
      await fh.write(nameBuf);
      if (payload.length > 0) {
        await fh.write(payload);
      }

      const central = Buffer.alloc(46 + nameBuf.length);
      central.writeUInt32LE(0x02014b50, 0);
      central.writeUInt16LE(0x0014, 4); // version made by: MS-DOS / 2.0
      central.writeUInt16LE(20, 6); // version needed to extract
      central.writeUInt16LE(flags, 8);
      central.writeUInt16LE(method, 10);
      central.writeUInt16LE(dosTime, 12);
      central.writeUInt16LE(dosDate, 14);
      central.writeUInt32LE(fileCrc, 16);
      central.writeUInt32LE(payload.length, 20);
      central.writeUInt32LE(rawData.length, 24);
      central.writeUInt16LE(nameBuf.length, 28);
      central.writeUInt16LE(0, 30); // extra length
      central.writeUInt16LE(0, 32); // comment length
      central.writeUInt16LE(0, 34); // disk number start
      central.writeUInt16LE(0, 36); // internal file attributes
      central.writeUInt32LE(0x20, 38); // external file attributes (DOS archive bit)
      central.writeUInt32LE(offset, 42); // local header offset
      nameBuf.copy(central, 46);
      centralRecords.push(central);

      offset += localHeader.length + nameBuf.length + payload.length;
    }

    const centralDirOffset = offset;
    let centralDirSize = 0;
    for (const record of centralRecords) {
      await fh.write(record);
      centralDirSize += record.length;
    }

    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4); // disk number
    eocd.writeUInt16LE(0, 6); // central dir start disk
    eocd.writeUInt16LE(centralRecords.length, 8);
    eocd.writeUInt16LE(centralRecords.length, 10);
    eocd.writeUInt32LE(centralDirSize, 12);
    eocd.writeUInt32LE(centralDirOffset, 16);
    eocd.writeUInt16LE(0, 20); // comment length
    await fh.write(eocd);

    return {
      entryCount: centralRecords.length,
      archiveSize: centralDirOffset + centralDirSize + 22,
    };
  } finally {
    await fh.close();
  }
}

/**
 * Verifies ZIP structural integrity (EOCD + Central Directory) and decompresses + CRC-checks
 * required key release entries.
 */
async function verifyZipArchive(zipPath, requiredEntries) {
  const fh = await fsp.open(zipPath, 'r');
  try {
    const stat = await fh.stat();
    const eocdBuf = Buffer.alloc(22);
    await fh.read(eocdBuf, 0, 22, stat.size - 22);
    if (eocdBuf.readUInt32LE(0) !== 0x06054b50) {
      throw new Error('ZIP verification failed: missing End-of-Central-Directory signature');
    }
    const entryCount = eocdBuf.readUInt16LE(10);
    const cdSize = eocdBuf.readUInt32LE(12);
    const cdOffset = eocdBuf.readUInt32LE(16);

    const cdBuf = Buffer.alloc(cdSize);
    await fh.read(cdBuf, 0, cdSize, cdOffset);

    const requiredSet = new Set(requiredEntries);
    const foundRequired = new Set();
    let pos = 0;
    let parsedEntries = 0;

    while (pos < cdSize) {
      if (cdBuf.readUInt32LE(pos) !== 0x02014b50) {
        throw new Error(`ZIP verification failed: bad central directory signature at ${pos}`);
      }
      const method = cdBuf.readUInt16LE(pos + 10);
      const expectedCrc = cdBuf.readUInt32LE(pos + 16);
      const compSize = cdBuf.readUInt32LE(pos + 20);
      const uncompSize = cdBuf.readUInt32LE(pos + 24);
      const nameLen = cdBuf.readUInt16LE(pos + 28);
      const extraLen = cdBuf.readUInt16LE(pos + 30);
      const commentLen = cdBuf.readUInt16LE(pos + 32);
      const localOff = cdBuf.readUInt32LE(pos + 42);
      const entryName = cdBuf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
      pos += 46 + nameLen + extraLen + commentLen;
      parsedEntries += 1;

      if (requiredSet.has(entryName)) {
        const lh = Buffer.alloc(30);
        await fh.read(lh, 0, 30, localOff);
        if (lh.readUInt32LE(0) !== 0x04034b50) {
          throw new Error(`ZIP verification failed: bad local header for ${entryName}`);
        }
        const lhNameLen = lh.readUInt16LE(26);
        const lhExtraLen = lh.readUInt16LE(28);
        const compBuf = Buffer.alloc(compSize);
        if (compSize > 0) {
          await fh.read(compBuf, 0, compSize, localOff + 30 + lhNameLen + lhExtraLen);
        }
        const inflated = method === 8 ? inflateRawSync(compBuf) : compBuf;
        if (inflated.length !== uncompSize) {
          throw new Error(`ZIP verification failed: size mismatch for ${entryName}`);
        }
        if (crc32(inflated) >>> 0 !== expectedCrc) {
          throw new Error(`ZIP verification failed: CRC-32 mismatch for ${entryName}`);
        }
        foundRequired.add(entryName);
      }
    }

    if (parsedEntries !== entryCount) {
      throw new Error(
        `ZIP verification failed: central directory count mismatch (${parsedEntries} vs ${entryCount})`,
      );
    }
    for (const required of requiredEntries) {
      if (!foundRequired.has(required)) {
        throw new Error(`ZIP verification failed: missing required entry "${required}"`);
      }
    }
    return parsedEntries;
  } finally {
    await fh.close();
  }
}

function writeOctalField(header, offset, length, value) {
  const octal = Math.max(0, value)
    .toString(8)
    .padStart(length - 1, '0');
  header.write(`${octal}\0`, offset, length, 'ascii');
}

function formatPaxRecord(key, value) {
  const body = ` ${key}=${value}\n`;
  const bodyBytes = Buffer.byteLength(body, 'utf8');
  let total = bodyBytes + 1;
  while (total !== bodyBytes + String(total).length) {
    total = bodyBytes + String(total).length;
  }
  return Buffer.from(`${total}${body}`, 'utf8');
}

function splitUstarName(entryName) {
  if (/[^\x20-\x7e]/.test(entryName)) {
    return null;
  }
  if (entryName.length <= 100) {
    return { prefix: '', name: entryName };
  }
  if (entryName.length > 256) {
    return null;
  }
  // Find the rightmost slash that keeps prefix <= 155 and suffix <= 100.
  for (let idx = Math.min(155, entryName.length - 1); idx > 0; idx -= 1) {
    if (entryName[idx] === '/') {
      const prefix = entryName.slice(0, idx);
      const name = entryName.slice(idx + 1);
      if (prefix.length <= 155 && name.length > 0 && name.length <= 100) {
        return { prefix, name };
      }
    }
  }
  return null;
}

function buildTarHeaderBlock(name, prefix, size, mode, typeflag) {
  const header = Buffer.alloc(512, 0);
  header.write(name, 0, Math.min(100, Buffer.byteLength(name, 'utf8')), 'utf8');
  writeOctalField(header, 100, 8, mode);
  writeOctalField(header, 108, 8, 0); // uid
  writeOctalField(header, 116, 8, 0); // gid
  writeOctalField(header, 124, 12, size);
  writeOctalField(header, 136, 12, 0); // deterministic mtime = Unix epoch 0
  header.fill(0x20, 148, 156); // checksum placeholder spaces
  header.write(typeflag, 156, 1, 'ascii');
  header.write('ustar\0', 257, 6, 'ascii');
  header.write('00', 263, 2, 'ascii');
  if (prefix.length > 0) {
    header.write(prefix, 345, Math.min(155, Buffer.byteLength(prefix, 'utf8')), 'utf8');
  }

  let checksum = 0;
  for (let i = 0; i < 512; i += 1) {
    checksum += header[i] ?? 0;
  }
  const chksumStr = `${checksum.toString(8).padStart(6, '0')}\0 `;
  header.write(chksumStr, 148, 8, 'ascii');
  return header;
}

function padTarBlock(buf) {
  const rem = buf.length % 512;
  if (rem === 0) {
    return buf;
  }
  return Buffer.concat([buf, Buffer.alloc(512 - rem, 0)]);
}

function appendTarEntry(chunks, entryName, payload, mode, typeflag) {
  const ustarParts = splitUstarName(entryName);
  if (ustarParts !== null) {
    chunks.push(
      buildTarHeaderBlock(ustarParts.name, ustarParts.prefix, payload.length, mode, typeflag),
    );
  } else {
    const paxData = formatPaxRecord('path', entryName);
    const paxShortName = `PaxHeader/${createHash('sha256').update(entryName).digest('hex').slice(0, 16)}`;
    chunks.push(buildTarHeaderBlock(paxShortName, '', paxData.length, 0o644, 'x'));
    chunks.push(padTarBlock(paxData));
    const fallbackName = entryName.replace(/[^\x20-\x7e]/g, '_').slice(-100);
    chunks.push(buildTarHeaderBlock(fallbackName, '', payload.length, mode, typeflag));
  }

  if (payload.length > 0) {
    chunks.push(padTarBlock(payload));
  }
}

/**
 * Creates a deterministic POSIX USTAR/PAX `.tar.gz` archive of `sourceDir` at root level
 * (relative paths like `package.json`, `virtualism-bundle.json`, `packages/...`) with fixed
 * epoch mtime and zero uid/gid so repeated builds over identical inputs yield identical SHA-256.
 */
export async function createDeterministicTarGz(sourceDir, outputTarGzPath) {
  const files = await collectFilesSorted(sourceDir);
  const dirSet = new Set();
  for (const { fullPath } of files) {
    const relPosix = path.relative(sourceDir, fullPath).split(path.sep).join('/');
    const parts = relPosix.split('/');
    for (let i = 1; i < parts.length; i += 1) {
      dirSet.add(parts.slice(0, i).join('/'));
    }
  }
  const sortedDirs = [...dirSet].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const chunks = [];
  for (const dirPosix of sortedDirs) {
    appendTarEntry(chunks, `${dirPosix}/`, Buffer.alloc(0), 0o755, '5');
  }
  for (const { fullPath } of files) {
    const relPosix = path.relative(sourceDir, fullPath).split(path.sep).join('/');
    const rawData = await fsp.readFile(fullPath);
    const mode = relPosix.startsWith('packages/bundle/bin/') ? 0o755 : 0o644;
    appendTarEntry(chunks, relPosix, rawData, mode, '0');
  }
  // Standard POSIX tar end-of-archive marker: two 512-byte zero blocks.
  chunks.push(Buffer.alloc(1024, 0));

  const tarBuffer = Buffer.concat(chunks);
  const gzBuffer = gzipSync(tarBuffer, { level: 9 });
  await fsp.mkdir(path.dirname(outputTarGzPath), { recursive: true });
  await fsp.writeFile(outputTarGzPath, gzBuffer);

  const sha256 = createHash('sha256').update(gzBuffer).digest('hex').toLowerCase();
  return {
    entryCount: files.length,
    archiveSize: gzBuffer.length,
    sha256,
  };
}

function verifyTarGzArchive(tarGzPath, requiredEntries) {
  const listOut = runCommandOrThrow('tar', ['-tzf', tarGzPath], { capture: true });
  const entries = new Set(
    listOut.stdout
      .split(/\r?\n/)
      .map((line) => line.trim().replace(/^\.\//, ''))
      .filter((line) => line.length > 0),
  );
  for (const required of requiredEntries) {
    if (!entries.has(required)) {
      throw new Error(`tar.gz verification failed: missing required entry "${required}"`);
    }
  }
  return entries.size;
}

async function generateGitHubReleaseArtifacts(versionInfo, bundleMeta) {
  await fsp.mkdir(DIST_RELEASE_DIR, { recursive: true });
  const tarResult = await createDeterministicTarGz(RELEASE_APP_DIR, RELEASE_BUNDLE_PATH);
  const verifiedTarEntries = verifyTarGzArchive(RELEASE_BUNDLE_PATH, [
    'package.json',
    BUNDLE_META_FILENAME,
    'packages/bundle/bin/virtualism.mjs',
    'packages/bundle/cordis.patch.yml',
    'apps/web/lib/index.js',
    'apps/web/lib/client.js',
    'profiles/virtualism/cordis.patch.yml',
    'scripts/start-web.mjs',
  ]);

  const manifest = {
    schemaVersion: 1,
    version: versionInfo.semver,
    buildId: bundleMeta.buildId,
    depsHash: bundleMeta.depsHash,
    minLauncherVersion: MIN_COMPATIBLE_LAUNCHER_VERSION,
    bundleFileName: RELEASE_BUNDLE_FILENAME,
    bundleUrl: `${GITHUB_RELEASES_LATEST_URL}/download/${RELEASE_BUNDLE_FILENAME}`,
    bundleSha256: tarResult.sha256,
    bundleSizeBytes: tarResult.archiveSize,
    releasePageUrl: GITHUB_RELEASES_LATEST_URL,
    publishedAt: new Date().toISOString(),
  };
  await fsp.writeFile(RELEASE_MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  return {
    tarResult,
    verifiedTarEntries,
    manifest,
  };
}

async function main() {
  const skipNpmSmoke = process.argv.includes('--skip-npm-smoke');
  const versionInfo = parseLauncherVersion();

  console.log('Step A: Building production workspace (pnpm run build:dist)...');
  runCommandOrThrow('pnpm', ['run', 'build:dist']);

  console.log('Step B: Building native NSH Windows runner...');
  await fsp.rm(DIST_WINDOWS_DIR, { recursive: true, force: true });
  runCommandOrThrow('nsh', ['package', '--target', 'windows', '-o', 'dist/windows', 'launcher']);
  await fsp.rm(path.join(DIST_WINDOWS_DIR, 'nsh-windows-app.linked.rsp'), { force: true });
  await fsp.rm(path.join(DIST_WINDOWS_DIR, 'Virtualism.zip'), { force: true });

  console.log(
    'Step C: Embedding multi-size .ico icon, PE VersionInfo, and CheckSum into Virtualism.exe...',
  );
  const peResult = await patchWindowsExecutableResources(RELEASE_EXE_PATH, versionInfo);
  console.log(
    `Patched Virtualism.exe: ${formatBytes(peResult.originalSize)} -> ${formatBytes(peResult.patchedSize)} (${peResult.iconFrameCount} icon frames, VersionInfo ${versionInfo.text}, CheckSum 0x${peResult.checksum.toString(16).padStart(8, '0')})`,
  );

  const hygieneStats = await assertCleanWindowsCapabilitiesAndBytecode(RELEASE_DIR);
  console.log(
    `AV-hygiene gate passed: ${hygieneStats.executeCount} granted executables, 0 forbidden LOLBins or bytecode strings across ${formatBytes(hygieneStats.bytecodeBytes)}.`,
  );

  console.log('Step D: Staging slim online-bootstrap app skeleton (0 node_modules, 0 symlinks)...');
  await stageWindowsAppPayload();
  const bundleMeta = await writeBundleMetadata(RELEASE_APP_DIR, versionInfo.semver);
  console.log(
    `Wrote app/${BUNDLE_META_FILENAME}: v${bundleMeta.version} (buildId=${bundleMeta.buildId}, depsHash=${bundleMeta.depsHash}).`,
  );
  await writeReleaseReadme();
  const treeStats = await assertSlimReleaseInvariants(RELEASE_DIR);
  console.log(
    `Verified 0 symlinks, 0 node_modules, 0 workspace: specifiers across ${treeStats.fileCount} files (${formatBytes(treeStats.totalBytes)} uncompressed).`,
  );
  if (skipNpmSmoke) {
    console.log('Skipping isolated npm install smoke test (--skip-npm-smoke).');
  } else {
    await smokeTestStagedSkeleton();
  }

  console.log('Step E: Creating and verifying Virtualism-windows-x64.zip...');
  const zipResult = await createZipArchive(RELEASE_DIR, 'Virtualism', RELEASE_ZIP_PATH);
  const verifiedEntries = await verifyZipArchive(RELEASE_ZIP_PATH, [
    'Virtualism/Virtualism.exe',
    'Virtualism/README.txt',
    'Virtualism/nsh/bundle.nshc',
    'Virtualism/nsh/capabilities.json',
    'Virtualism/app/package.json',
    `Virtualism/app/${BUNDLE_META_FILENAME}`,
    'Virtualism/app/stubs/empty/package.json',
    'Virtualism/app/stubs/empty/index.js',
    'Virtualism/app/packages/bundle/bin/virtualism.mjs',
    'Virtualism/app/packages/bundle/cordis.patch.yml',
    'Virtualism/app/profiles/virtualism/cordis.patch.yml',
    'Virtualism/app/scripts/start-web.mjs',
  ]);
  if (zipResult.archiveSize >= MAX_ARCHIVE_BYTES) {
    throw new Error(
      `Slim Windows ZIP archive (${formatBytes(zipResult.archiveSize)}) exceeds limit (${formatBytes(MAX_ARCHIVE_BYTES)})`,
    );
  }

  console.log('Step F: Generating GitHub Releases hot-update bundle and manifest...');
  const releaseResult = await generateGitHubReleaseArtifacts(versionInfo, bundleMeta);

  const finalExeSize = (await fsp.stat(RELEASE_EXE_PATH)).size;
  console.log('');
  console.log('Windows x64 Release Package complete:');
  console.log(
    `  Folder:   ${path.relative(REPO_ROOT, RELEASE_DIR)} (${treeStats.fileCount} files, ${formatBytes(treeStats.totalBytes)}, 0 symlinks, 0 node_modules)`,
  );
  console.log(
    `  Exe:      ${path.relative(REPO_ROOT, RELEASE_EXE_PATH)} (${formatBytes(finalExeSize)})`,
  );
  console.log(
    `  Archive:  ${path.relative(REPO_ROOT, RELEASE_ZIP_PATH)} (${formatBytes(zipResult.archiveSize)}, ${verifiedEntries} entries verified)`,
  );
  console.log(
    `  Bundle:   ${path.relative(REPO_ROOT, RELEASE_BUNDLE_PATH)} (${formatBytes(releaseResult.tarResult.archiveSize)}, sha256=${releaseResult.tarResult.sha256}, ${releaseResult.verifiedTarEntries} entries verified)`,
  );
  console.log(
    `  Manifest: ${path.relative(REPO_ROOT, RELEASE_MANIFEST_PATH)} (v${releaseResult.manifest.version}, buildId=${releaseResult.manifest.buildId}, depsHash=${releaseResult.manifest.depsHash})`,
  );
}

const isDirectExecution =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  await main();
}
