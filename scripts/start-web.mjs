import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { writeHostIsolationOverlay } from './isolate-host-tools.mjs';

const scriptDir = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = resolve(scriptDir, '..');
const profilePkgPath = resolve(repoRoot, 'profiles/virtualism/package.json');

const profileRequire = createRequire(profilePkgPath);
const profileBootUrl = pathToFileURL(profileRequire.resolve('@deepseek-ai/dsh/profile-boot')).href;
const { INSTALL_ANCHOR, runProfile } = await import(profileBootUrl);

const dshRequire = createRequire(INSTALL_ANCHOR);
const appBootUrl = pathToFileURL(dshRequire.resolve('@deepseek-ai/dsh-app-boot')).href;
const homePathsUrl = pathToFileURL(dshRequire.resolve('@deepseek-ai/dsh-home-paths')).href;
const { StartupError, composeEntries, loadLayeredEnv, loadOptionalPatches, loadProfile } =
  await import(appBootUrl);
const { resolveDshHome } = await import(homePathsUrl);

const rawArgs = process.argv.slice(2);
const forwardedArgs = rawArgs[0] === '--' ? rawArgs.slice(1) : rawArgs;

const resolved = loadProfile('virtualism', 'virtualism', INSTALL_ANCHOR, repoRoot, {
  userLayer: true,
});
const { overlayPath: hostIsolationOverlayPath } = writeHostIsolationOverlay({
  binName: 'virtualism',
  resolvedProfile: resolved,
  dshHome: resolveDshHome(),
  loadOptionalPatches,
  composeEntries,
});

try {
  await runProfile({
    environment: loadLayeredEnv('dsh'),
    profile: 'virtualism',
    resolvedProfile: {
      profile: resolved,
      installAnchor: INSTALL_ANCHOR,
    },
    patchFiles: [hostIsolationOverlayPath],
    args: forwardedArgs,
  });
} catch (error) {
  if (error instanceof StartupError) {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  }
  throw error;
}
