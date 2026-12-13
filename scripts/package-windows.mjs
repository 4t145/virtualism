import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';
import { Data, NtExecutable, NtExecutableResource, Resource } from 'resedit';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..');
const DIST_WINDOWS_DIR = path.join(REPO_ROOT, 'dist', 'windows');
const RELEASE_DIR = path.join(DIST_WINDOWS_DIR, 'Virtualism');
const RELEASE_EXE_PATH = path.join(RELEASE_DIR, 'Virtualism.exe');
const RELEASE_APP_DIR = path.join(RELEASE_DIR, 'app');
const RELEASE_ZIP_PATH = path.join(DIST_WINDOWS_DIR, 'Virtualism-windows-x64.zip');
const LAUNCHER_DIR = path.join(REPO_ROOT, 'launcher');
const LAUNCHER_ICON_PNG = path.join(LAUNCHER_DIR, 'assets', 'icon.png');
const LAUNCHER_MANIFEST_PATH = path.join(LAUNCHER_DIR, 'nsh.json');

const ICON_SIZES = [256, 64, 48, 32, 16];
const WINDOWS_LANG_EN_US = 1033;
const WINDOWS_CODEPAGE_UNICODE = 1200;

const PRODUCTION_WORKSPACE_DIRS = [
  'packages/shared',
  'packages/assets',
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

/** Packages explicitly disabled in `@virtualism/bundle/cordis.patch.yml` or for non-win32-x64 OSes. */
const PRUNED_NODE_MODULE_PATHS = [
  '@deepseek-ai/libreoffice-kit-win32-x64',
  '@deepseek-ai/libreoffice-kit',
  'node-pty/prebuilds/darwin-x64',
  'node-pty/prebuilds/darwin-arm64',
  'node-pty/prebuilds/linux-x64',
  'node-pty/prebuilds/linux-arm64',
  'node-pty/prebuilds/win32-arm64',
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
    return { major: 0, minor: 1, patch: 0, build: 0, text: '0.1.0.0' };
  }
  const major = Number.parseInt(match[1] ?? '0', 10);
  const minor = Number.parseInt(match[2] ?? '1', 10);
  const patch = Number.parseInt(match[3] ?? '0', 10);
  const build = Number.parseInt(match[4] ?? '0', 10);
  return { major, minor, patch, build, text: `${major}.${minor}.${patch}.${build}` };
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
  await fsp.writeFile(exePath, patchedExe);

  // Round-trip verification of embedded PE resources.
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

  return {
    originalSize: rawExe.length,
    patchedSize: patchedExe.length,
    iconFrameCount: iconGroups[0]?.icons.length ?? 0,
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

async function copyCompiledLibDir(srcLibDir, dstLibDir) {
  await fsp.mkdir(dstLibDir, { recursive: true });
  const entries = await fsp.readdir(srcLibDir, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(srcLibDir, entry.name);
    const dstPath = path.join(dstLibDir, entry.name);
    if (entry.isDirectory()) {
      await copyCompiledLibDir(srcPath, dstPath);
    } else if (entry.isFile() && !isExcludedBuildArtifact(srcPath)) {
      await fsp.copyFile(srcPath, dstPath);
    }
  }
}

async function dereferenceAllSymlinks(rootDir) {
  let dereferenced = 0;
  const stack = [rootDir];
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined) continue;
    const entries = await fsp.readdir(current);
    for (const name of entries) {
      const fullPath = path.join(current, name);
      const stat = await fsp.lstat(fullPath);
      if (stat.isSymbolicLink()) {
        const realTarget = await fsp.realpath(fullPath);
        await fsp.unlink(fullPath);
        await fsp.cp(realTarget, fullPath, { recursive: true, dereference: true });
        dereferenced += 1;
      } else if (stat.isDirectory()) {
        stack.push(fullPath);
      }
    }
  }
  return dereferenced;
}

async function removeAllDotBinDirs(rootDir) {
  const stack = [rootDir];
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined) continue;
    const entries = await fsp.readdir(current);
    for (const name of entries) {
      const fullPath = path.join(current, name);
      const stat = await fsp.lstat(fullPath);
      if (name === '.bin') {
        await fsp.rm(fullPath, { recursive: true, force: true });
      } else if (stat.isDirectory() && !stat.isSymbolicLink()) {
        stack.push(fullPath);
      }
    }
  }
}

function isDevNoiseFile(fileName) {
  return (
    fileName.endsWith('.d.ts') ||
    fileName.endsWith('.d.mts') ||
    fileName.endsWith('.d.cts') ||
    fileName.endsWith('.d.ts.map') ||
    fileName.endsWith('.d.mts.map') ||
    fileName.endsWith('.d.cts.map') ||
    fileName.endsWith('.js.map') ||
    fileName.endsWith('.mjs.map') ||
    fileName.endsWith('.cjs.map')
  );
}

async function pruneDevTypeAndMapFiles(rootDir) {
  let removedFiles = 0;
  let removedBytes = 0;
  const stack = [rootDir];
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined) continue;
    const entries = await fsp.readdir(current);
    for (const name of entries) {
      const fullPath = path.join(current, name);
      const stat = await fsp.lstat(fullPath);
      if (stat.isDirectory() && !stat.isSymbolicLink()) {
        stack.push(fullPath);
      } else if (stat.isFile() && isDevNoiseFile(name)) {
        removedFiles += 1;
        removedBytes += stat.size;
        await fsp.unlink(fullPath);
      }
    }
  }
  return { removedFiles, removedBytes };
}

async function assertZeroSymlinksAndMeasure(rootDir) {
  let fileCount = 0;
  let totalBytes = 0;
  const symlinks = [];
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
        stack.push(fullPath);
      } else if (stat.isFile()) {
        fileCount += 1;
        totalBytes += stat.size;
      }
    }
  }

  if (symlinks.length > 0) {
    throw new Error(
      `Found ${symlinks.length} symlink(s) in Windows release tree (must be 0): ${symlinks.slice(0, 10).join(', ')}`,
    );
  }
  return { fileCount, totalBytes };
}

async function stageWindowsAppPayload() {
  await fsp.rm(RELEASE_APP_DIR, { recursive: true, force: true });
  await fsp.mkdir(RELEASE_APP_DIR, { recursive: true });

  // Stage sanitized root package.json referencing @virtualism/bundle so pnpm hoists every
  // runtime dependency cleanly to app/node_modules.
  await fsp.writeFile(
    path.join(RELEASE_APP_DIR, 'package.json'),
    `${JSON.stringify(
      {
        name: 'virtualism-standalone-runtime',
        private: true,
        type: 'module',
        dependencies: {
          '@virtualism/bundle': 'workspace:*',
        },
      },
      null,
      2,
    )}\n`,
    'utf8',
  );

  await fsp.writeFile(
    path.join(RELEASE_APP_DIR, 'pnpm-workspace.yaml'),
    [
      'packages:',
      '  - "packages/*"',
      '  - "apps/*"',
      '  - "profiles/*"',
      'nodeLinker: hoisted',
      'overrides:',
      '  zod: "4.6.6"',
      'minimumReleaseAge: 0',
      'verifyDepsBeforeRun: false',
      'supportedArchitectures:',
      '  os:',
      '    - win32',
      '  cpu:',
      '    - x64',
      '',
    ].join('\n'),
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
    await fsp.writeFile(
      path.join(dstDir, 'package.json'),
      `${JSON.stringify(pkgJson, null, 2)}\n`,
      'utf8',
    );

    const srcLib = path.join(srcDir, 'lib');
    if (fs.existsSync(srcLib)) {
      await copyCompiledLibDir(srcLib, path.join(dstDir, 'lib'));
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

  console.log('Installing win32-x64 production dependencies into dist/windows/Virtualism/app...');
  runCommandOrThrow('pnpm', ['install', '--prod', '--ignore-scripts', '--no-frozen-lockfile'], {
    cwd: RELEASE_APP_DIR,
    env: { ...process.env, CI: 'true' },
  });

  // Remove temporary pnpm workspace metadata & symlinked .bin directories.
  await fsp.rm(path.join(RELEASE_APP_DIR, 'pnpm-workspace.yaml'), { force: true });
  await fsp.rm(path.join(RELEASE_APP_DIR, 'pnpm-lock.yaml'), { force: true });
  await fsp.rm(path.join(RELEASE_APP_DIR, 'node_modules', '.modules.yaml'), { force: true });
  await fsp.rm(path.join(RELEASE_APP_DIR, 'node_modules', '.pnpm'), {
    recursive: true,
    force: true,
  });
  await removeAllDotBinDirs(RELEASE_APP_DIR);

  // Replace root package.json with clean standalone metadata (no `workspace:*` specifiers left).
  await fsp.writeFile(
    path.join(RELEASE_APP_DIR, 'package.json'),
    `${JSON.stringify(
      {
        name: 'virtualism-standalone-runtime',
        private: true,
        type: 'module',
      },
      null,
      2,
    )}\n`,
    'utf8',
  );

  // Materialize every production @virtualism/* package as a real directory inside
  // app/node_modules/@virtualism/* (removing any nested @virtualism symlinks inside them first
  // so no cyclic copies happen, while preserving any genuine version-conflict nested packages).
  const virtualismScopeDir = path.join(RELEASE_APP_DIR, 'node_modules', '@virtualism');
  await fsp.mkdir(virtualismScopeDir, { recursive: true });
  for (const relPkgDir of PRODUCTION_WORKSPACE_DIRS) {
    if (relPkgDir === 'profiles/virtualism') {
      continue;
    }
    const stagedPkgDir = path.join(RELEASE_APP_DIR, relPkgDir);
    const pkgJson = JSON.parse(await fsp.readFile(path.join(stagedPkgDir, 'package.json'), 'utf8'));
    const pkgName = typeof pkgJson.name === 'string' ? pkgJson.name : '';
    if (!pkgName.startsWith('@virtualism/')) {
      throw new Error(`Expected @virtualism/* package name in ${relPkgDir}, got "${pkgName}"`);
    }
    const shortName = pkgName.slice('@virtualism/'.length);

    // Drop nested `@virtualism/*` links inside each workspace package's node_modules; those resolve
    // directly from hoisted `app/node_modules/@virtualism/*`.
    const nestedVirtualismDir = path.join(stagedPkgDir, 'node_modules', '@virtualism');
    if (fs.existsSync(nestedVirtualismDir)) {
      await fsp.rm(nestedVirtualismDir, { recursive: true, force: true });
    }
    const nestedNmDir = path.join(stagedPkgDir, 'node_modules');
    if (fs.existsSync(nestedNmDir) && (await fsp.readdir(nestedNmDir)).length === 0) {
      await fsp.rm(nestedNmDir, { recursive: true, force: true });
    }

    const targetDir = path.join(virtualismScopeDir, shortName);
    await fsp.rm(targetDir, { recursive: true, force: true });
    await fsp.cp(stagedPkgDir, targetDir, { recursive: true, dereference: true });
  }

  // Clean nested @virtualism links under profiles/virtualism as well.
  const profileNestedNm = path.join(RELEASE_APP_DIR, 'profiles', 'virtualism', 'node_modules');
  if (fs.existsSync(profileNestedNm)) {
    const nestedVt = path.join(profileNestedNm, '@virtualism');
    if (fs.existsSync(nestedVt)) {
      await fsp.rm(nestedVt, { recursive: true, force: true });
    }
    if ((await fsp.readdir(profileNestedNm)).length === 0) {
      await fsp.rm(profileNestedNm, { recursive: true, force: true });
    }
  }

  // Dereference any remaining symlinks anywhere under app/.
  const derefCount = await dereferenceAllSymlinks(RELEASE_APP_DIR);
  console.log(`Dereferenced ${derefCount} remaining symlink(s) into real directories.`);

  // Remove duplicated non-entry workspace source folders now that real copies live in
  // app/node_modules/@virtualism/* (keep packages/bundle, profiles/virtualism, scripts/start-web.mjs).
  for (const relPkgDir of PRODUCTION_WORKSPACE_DIRS) {
    if (relPkgDir !== 'packages/bundle' && relPkgDir !== 'profiles/virtualism') {
      await fsp.rm(path.join(RELEASE_APP_DIR, relPkgDir), { recursive: true, force: true });
    }
  }
  await fsp.rm(path.join(RELEASE_APP_DIR, 'apps'), { recursive: true, force: true });

  // Prune packages explicitly disabled in cordis.patch.yml and non-win32-x64 native prebuilds.
  for (const relPrunePath of PRUNED_NODE_MODULE_PATHS) {
    const fullPrunePath = path.join(RELEASE_APP_DIR, 'node_modules', relPrunePath);
    if (fs.existsSync(fullPrunePath)) {
      await fsp.rm(fullPrunePath, { recursive: true, force: true });
    }
  }

  // Prune non-runtime TypeScript declaration and sourcemap files inside app/node_modules to keep
  // archive size lean and Windows Explorer extraction fast.
  const pruned = await pruneDevTypeAndMapFiles(path.join(RELEASE_APP_DIR, 'node_modules'));
  console.log(
    `Pruned ${pruned.removedFiles} non-runtime .d.ts/.map files (${formatBytes(pruned.removedBytes)}).`,
  );
}

function smokeTestStagedPayload() {
  const cliEntry = path.join(RELEASE_APP_DIR, 'packages', 'bundle', 'bin', 'virtualism.mjs');
  const versionOut = runCommandOrThrow(process.execPath, [cliEntry, '--version'], {
    cwd: RELEASE_APP_DIR,
    capture: true,
  });
  const versionText = versionOut.stdout.trim();
  if (versionText.length === 0) {
    throw new Error('Staged virtualism.mjs --version returned empty output');
  }

  const doctorOut = runCommandOrThrow(process.execPath, [cliEntry, 'doctor', '--json'], {
    cwd: RELEASE_APP_DIR,
    capture: true,
  });
  const report = JSON.parse(doctorOut.stdout);
  if (report.ok !== true || report.bundlePatchExists !== true) {
    throw new Error(`Staged virtualism doctor failed: ${doctorOut.stdout}`);
  }
  console.log(
    `Staged app smoke-test passed: virtualism ${versionText}, DSH ${report.dshRuntimeVersion}, Node ${report.nodeVersion}`,
  );

  // Verify every production @virtualism/* module resolves cleanly from app/node_modules.
  runCommandOrThrow(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      [
        "const pkgs = ['@virtualism/shared', '@virtualism/assets', '@virtualism/prompt-composer',",
        "  '@virtualism/state-mechanics', '@virtualism/multi-actor', '@virtualism/compaction-rp',",
        "  '@virtualism/layer-frame', '@virtualism/showcase-changan', '@virtualism/bundle', '@virtualism/web'];",
        'for (const pkg of pkgs) { await import(pkg); }',
        "console.log('Verified ' + pkgs.length + ' @virtualism/* ESM modules resolve cleanly.');",
      ].join(' '),
    ],
    { cwd: RELEASE_APP_DIR },
  );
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
    '3. 首次启动时，若系统尚未安装 Node.js 24+，启动器会自动下载、校验 SHA-256 并解压独立的 Node.js 24 运行时。',
    '   On first run, if Node.js 24+ is not installed, the launcher automatically downloads,',
    '   verifies (SHA-256), and extracts an isolated Node.js 24 runtime.',
    '4. 如需配置国内镜像源或代理，可在主界面右上角「设置 -> 网络与国内加速」中调整。',
    '   For domestic mirrors or custom proxy settings, open Settings -> Network & Mirrors.',
    '',
    '目录说明 / Contents',
    '-------------------',
    '- Virtualism.exe  桌面启动器主程序（支持系统托盘后台运行）',
    '- nsh/            启动器界面与资源文件',
    '- app/            预打包的 Virtualism 生产应用与运行依赖（零符号链接，无需 Git/pnpm）',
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

async function main() {
  const versionInfo = parseLauncherVersion();

  console.log('Step A: Building production workspace (pnpm run build:dist)...');
  runCommandOrThrow('pnpm', ['run', 'build:dist']);

  console.log('Step B: Building native NSH Windows runner...');
  await fsp.rm(DIST_WINDOWS_DIR, { recursive: true, force: true });
  runCommandOrThrow('nsh', ['package', '--target', 'windows', '-o', 'dist/windows', 'launcher']);
  await fsp.rm(path.join(DIST_WINDOWS_DIR, 'nsh-windows-app.linked.rsp'), { force: true });
  await fsp.rm(path.join(DIST_WINDOWS_DIR, 'Virtualism.zip'), { force: true });

  console.log('Step C: Embedding multi-size .ico icon & PE VersionInfo into Virtualism.exe...');
  const peResult = await patchWindowsExecutableResources(RELEASE_EXE_PATH, versionInfo);
  console.log(
    `Patched Virtualism.exe: ${formatBytes(peResult.originalSize)} -> ${formatBytes(peResult.patchedSize)} (${peResult.iconFrameCount} icon frames, VersionInfo ${versionInfo.text})`,
  );

  console.log('Step D: Staging zero-symlink win32-x64 production app payload...');
  await stageWindowsAppPayload();
  const treeStats = await assertZeroSymlinksAndMeasure(RELEASE_DIR);
  console.log(
    `Verified 0 symlinks across ${treeStats.fileCount} files (${formatBytes(treeStats.totalBytes)} uncompressed).`,
  );
  smokeTestStagedPayload();

  console.log('Step E: Writing README.txt and creating Virtualism-windows-x64.zip...');
  await writeReleaseReadme();
  const zipResult = await createZipArchive(RELEASE_DIR, 'Virtualism', RELEASE_ZIP_PATH);
  const verifiedEntries = await verifyZipArchive(RELEASE_ZIP_PATH, [
    'Virtualism/Virtualism.exe',
    'Virtualism/README.txt',
    'Virtualism/nsh/bundle.nshc',
    'Virtualism/nsh/capabilities.json',
    'Virtualism/app/packages/bundle/bin/virtualism.mjs',
    'Virtualism/app/packages/bundle/cordis.patch.yml',
    'Virtualism/app/profiles/virtualism/cordis.patch.yml',
    'Virtualism/app/scripts/start-web.mjs',
  ]);

  const finalExeSize = (await fsp.stat(RELEASE_EXE_PATH)).size;
  console.log('');
  console.log('Windows x64 Release Package complete:');
  console.log(
    `  Folder:  ${path.relative(REPO_ROOT, RELEASE_DIR)} (${formatBytes(treeStats.totalBytes)}, 0 symlinks)`,
  );
  console.log(
    `  Exe:     ${path.relative(REPO_ROOT, RELEASE_EXE_PATH)} (${formatBytes(finalExeSize)})`,
  );
  console.log(
    `  Archive: ${path.relative(REPO_ROOT, RELEASE_ZIP_PATH)} (${formatBytes(zipResult.archiveSize)}, ${verifiedEntries} entries verified)`,
  );
}

await main();
