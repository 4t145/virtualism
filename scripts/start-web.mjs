import { runVirtualismCli } from '../packages/bundle/lib/index.js';

const rawArgs = process.argv.slice(2);
const forwardedArgs = rawArgs[0] === '--' ? rawArgs.slice(1) : rawArgs;

// Omit `--profile-dir` by default so local runs initialize and mutate
// `$DSH_HOME/profiles/virtualism` outside the git repository, while still
// honoring explicit `--profile-dir` / `--dsh-home` / `--profile-name` flags.
const exitCode = await runVirtualismCli(['start', ...forwardedArgs]);
if (exitCode !== 0) {
  process.exit(exitCode);
}
