import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runVirtualismCli } from '../packages/bundle/lib/index.js';

const scriptDir = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = resolve(scriptDir, '..');
const profileDir = resolve(repoRoot, 'profiles/virtualism');

const rawArgs = process.argv.slice(2);
const forwardedArgs = rawArgs[0] === '--' ? rawArgs.slice(1) : rawArgs;

const exitCode = await runVirtualismCli([
  'start',
  '--profile-dir',
  profileDir,
  '--',
  ...forwardedArgs,
]);
if (exitCode !== 0) {
  process.exit(exitCode);
}
