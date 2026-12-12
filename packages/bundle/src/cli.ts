import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runVirtualismDoctor, type VirtualismDoctorReport } from './doctor.ts';
import {
  DEFAULT_PROFILE_NAME,
  type DshRuntimeBridge,
  loadDshRuntime,
  loadDshRuntimeSync,
  readBundlePackageVersion,
} from './dsh-runtime.ts';
import { writeBundleHostIsolationOverlay } from './host-isolation.ts';
import { type InitVirtualismProfileResult, initVirtualismProfile } from './profile-init.ts';

function assertNever(value: never): never {
  throw new Error(`Unhandled CLI command variant: ${JSON.stringify(value)}`);
}

function resolveEffectiveDshHome(
  configured: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
): string {
  try {
    return loadDshRuntimeSync().resolveDshHome(configured, env);
  } catch {
    if (configured !== undefined && configured.trim().length > 0) {
      return path.resolve(configured.trim());
    }
    const envHome = env['DSH_HOME'];
    if (envHome !== undefined && envHome.trim().length > 0) {
      return path.resolve(envHome.trim());
    }
    return path.join(os.homedir(), '.dsh');
  }
}

export type VirtualismCliCommand =
  | { readonly kind: 'help' }
  | { readonly kind: 'version' }
  | {
      readonly kind: 'init-profile';
      readonly profileName: string;
      readonly dshHome?: string;
      readonly json: boolean;
    }
  | {
      readonly kind: 'doctor';
      readonly dshHome?: string;
      readonly json: boolean;
    }
  | {
      readonly kind: 'start';
      readonly profileDir?: string;
      readonly profileName?: string;
      readonly dshHome?: string;
      readonly webAppArgs: readonly string[];
    };

export type ParseVirtualismCliResult =
  | { readonly ok: true; readonly command: VirtualismCliCommand }
  | { readonly ok: false; readonly error: string };

export interface VirtualismStartInvocation {
  readonly profileDir?: string;
  readonly profileName: string;
  readonly dshHome?: string;
  readonly webAppArgs: readonly string[];
}

export interface VirtualismCliIo {
  readonly stdout?: (chunk: string) => void;
  readonly stderr?: (chunk: string) => void;
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly launchProfile?: (invocation: Readonly<VirtualismStartInvocation>) => Promise<number>;
}

function readOptionValue(
  argv: readonly string[],
  index: number,
  flag: string,
):
  | { readonly ok: true; readonly value: string; readonly nextIndex: number }
  | { readonly ok: false; readonly error: string } {
  const token = argv[index] ?? '';
  const eqIndex = token.indexOf('=');
  if (eqIndex >= 0) {
    const value = token.slice(eqIndex + 1);
    if (value.length === 0) {
      return { ok: false, error: `Missing value for ${flag}` };
    }
    return { ok: true, value, nextIndex: index + 1 };
  }
  const next = argv[index + 1];
  if (next === undefined || next.length === 0 || next.startsWith('-')) {
    return { ok: false, error: `Missing value for ${flag}` };
  }
  return { ok: true, value: next, nextIndex: index + 2 };
}

function parseInitProfileArgs(argv: readonly string[]): ParseVirtualismCliResult {
  let profileName = DEFAULT_PROFILE_NAME;
  let dshHome: string | undefined;
  let json = false;

  for (let i = 0; i < argv.length; ) {
    const arg = argv[i] ?? '';
    if (arg === '--') {
      i += 1;
      continue;
    }
    if (arg === '--help' || arg === '-h') {
      return { ok: true, command: { kind: 'help' } };
    }
    if (arg === '--json') {
      json = true;
      i += 1;
      continue;
    }
    if (arg === '--name' || arg.startsWith('--name=')) {
      const parsed = readOptionValue(argv, i, '--name');
      if (!parsed.ok) {
        return parsed;
      }
      profileName = parsed.value;
      i = parsed.nextIndex;
      continue;
    }
    if (arg === '--dsh-home' || arg.startsWith('--dsh-home=')) {
      const parsed = readOptionValue(argv, i, '--dsh-home');
      if (!parsed.ok) {
        return parsed;
      }
      dshHome = parsed.value;
      i = parsed.nextIndex;
      continue;
    }
    return { ok: false, error: `Unknown option for init-profile: ${arg}` };
  }

  return {
    ok: true,
    command: {
      kind: 'init-profile',
      profileName,
      ...(dshHome !== undefined ? { dshHome } : {}),
      json,
    },
  };
}

function parseDoctorArgs(argv: readonly string[]): ParseVirtualismCliResult {
  let dshHome: string | undefined;
  let json = false;

  for (let i = 0; i < argv.length; ) {
    const arg = argv[i] ?? '';
    if (arg === '--') {
      i += 1;
      continue;
    }
    if (arg === '--help' || arg === '-h') {
      return { ok: true, command: { kind: 'help' } };
    }
    if (arg === '--json') {
      json = true;
      i += 1;
      continue;
    }
    if (arg === '--dsh-home' || arg.startsWith('--dsh-home=')) {
      const parsed = readOptionValue(argv, i, '--dsh-home');
      if (!parsed.ok) {
        return parsed;
      }
      dshHome = parsed.value;
      i = parsed.nextIndex;
      continue;
    }
    return { ok: false, error: `Unknown option for doctor: ${arg}` };
  }

  return {
    ok: true,
    command: {
      kind: 'doctor',
      ...(dshHome !== undefined ? { dshHome } : {}),
      json,
    },
  };
}

function parseStartArgs(argv: readonly string[]): ParseVirtualismCliResult {
  let profileDir: string | undefined;
  let profileName: string | undefined;
  let dshHome: string | undefined;
  const webAppArgs: string[] = [];

  for (let i = 0; i < argv.length; ) {
    const arg = argv[i] ?? '';
    if (arg === '--') {
      webAppArgs.push(...argv.slice(i + 1));
      break;
    }
    if (arg === '--profile-dir' || arg.startsWith('--profile-dir=')) {
      const parsed = readOptionValue(argv, i, '--profile-dir');
      if (!parsed.ok) {
        return parsed;
      }
      profileDir = parsed.value;
      i = parsed.nextIndex;
      continue;
    }
    if (arg === '--dsh-home' || arg.startsWith('--dsh-home=')) {
      const parsed = readOptionValue(argv, i, '--dsh-home');
      if (!parsed.ok) {
        return parsed;
      }
      dshHome = parsed.value;
      i = parsed.nextIndex;
      continue;
    }
    if (arg === '--profile-name' || arg.startsWith('--profile-name=')) {
      const parsed = readOptionValue(argv, i, '--profile-name');
      if (!parsed.ok) {
        return parsed;
      }
      profileName = parsed.value;
      i = parsed.nextIndex;
      continue;
    }
    webAppArgs.push(arg);
    i += 1;
  }

  return {
    ok: true,
    command: {
      kind: 'start',
      ...(profileDir !== undefined ? { profileDir } : {}),
      ...(profileName !== undefined ? { profileName } : {}),
      ...(dshHome !== undefined ? { dshHome } : {}),
      webAppArgs,
    },
  };
}

/** Parses `virtualism` CLI arguments into a typed command union. */
export function parseVirtualismCliArgs(argv: readonly string[]): ParseVirtualismCliResult {
  const normalized = argv[0] === '--' ? argv.slice(1) : argv;
  const first = normalized[0];

  if (first === undefined) {
    return {
      ok: true,
      command: { kind: 'start', webAppArgs: [] },
    };
  }
  if (first === '--help' || first === '-h' || first === 'help') {
    return { ok: true, command: { kind: 'help' } };
  }
  if (first === '--version' || first === '-v') {
    return { ok: true, command: { kind: 'version' } };
  }
  if (first === 'init-profile') {
    return parseInitProfileArgs(normalized.slice(1));
  }
  if (first === 'doctor') {
    return parseDoctorArgs(normalized.slice(1));
  }
  if (first === 'start') {
    return parseStartArgs(normalized.slice(1));
  }
  return parseStartArgs(normalized);
}

export function formatVirtualismHelp(): string {
  return [
    'Usage:',
    '  virtualism [start] [--profile-dir <dir>] [--dsh-home <dir>] [...webAppFlags]',
    '  virtualism init-profile [--name <name>] [--dsh-home <dir>] [--json]',
    '  virtualism doctor [--dsh-home <dir>] [--json]',
    '  virtualism --version | -v',
    '  virtualism --help | -h',
    '',
    'Commands:',
    '  start         Launch Virtualism web workspace via DSH (default command)',
    '  init-profile  Idempotently initialize $DSH_HOME/profiles/<name> with @virtualism/bundle',
    '  doctor        Verify Node >=24, node:sqlite, DSH runtime, and bundle patch availability',
    '',
  ].join('\n');
}

function formatDoctorText(report: Readonly<VirtualismDoctorReport>): string {
  return [
    `Virtualism Doctor: ${report.ok ? 'OK' : 'FAILED'}`,
    `  Node.js:        ${report.nodeVersion} (${report.nodeMajorOk ? 'ok' : 'requires >=24'})`,
    `  node:sqlite:    ${report.sqliteAvailable ? 'available' : 'unavailable'}`,
    `  DSH runtime:    ${report.dshRuntimeVersion ?? 'unavailable'}`,
    `  DSH_HOME:       ${report.dshHome}`,
    `  Bundle patch:   ${report.bundlePatchPath} (${report.bundlePatchExists ? 'found' : 'missing'})`,
    '',
  ].join('\n');
}

function formatInitProfileText(result: Readonly<InitVirtualismProfileResult>): string {
  return [
    `Initialized Virtualism profile "${result.profileName}" at ${result.profileDir}`,
    `  Bundles:  ${result.bundles.join(', ')}`,
    `  Manifest: ${result.manifestPath}`,
    `  Patch:    ${result.patchPath}`,
    '',
  ].join('\n');
}

function detectDevRepoProfileDir(cwd: string, profileName: string): string | undefined {
  const candidateDir = path.join(cwd, 'profiles', profileName);
  if (fs.existsSync(path.join(candidateDir, 'package.json'))) {
    return candidateDir;
  }
  return undefined;
}

async function launchVirtualismProfile(
  invocation: Readonly<VirtualismStartInvocation>,
  cwd: string,
  env: Readonly<Record<string, string | undefined>>,
  stderr: (chunk: string) => void,
): Promise<number> {
  const runtime: DshRuntimeBridge = await loadDshRuntime();
  const dshHome = runtime.resolveDshHome(invocation.dshHome, env);

  if (invocation.dshHome !== undefined) {
    process.env['DSH_HOME'] = dshHome;
  }

  let resolvedProfileDir: string;
  if (invocation.profileDir !== undefined) {
    resolvedProfileDir = path.resolve(cwd, invocation.profileDir);
  } else {
    const devRepoProfileDir =
      invocation.dshHome === undefined
        ? detectDevRepoProfileDir(cwd, invocation.profileName)
        : undefined;
    if (devRepoProfileDir !== undefined) {
      resolvedProfileDir = devRepoProfileDir;
    } else {
      const initialized = initVirtualismProfile({
        dshHome,
        profileName: invocation.profileName,
      });
      resolvedProfileDir = initialized.profileDir;
    }
  }

  const resolved = runtime.loadProfileDirectory(
    'virtualism',
    resolvedProfileDir,
    runtime.installAnchor,
    { userLayer: true },
  );

  const { overlayPath } = writeBundleHostIsolationOverlay({
    binName: 'virtualism',
    resolvedProfile: resolved,
    dshHome,
    loadOptionalPatches: runtime.loadOptionalPatches,
    composeEntries: runtime.composeEntries,
  });

  try {
    await runtime.runProfile({
      environment: runtime.loadLayeredEnv('dsh', cwd),
      profile: invocation.profileName,
      resolvedProfile: {
        profile: resolved,
        installAnchor: runtime.installAnchor,
      },
      patchFiles: [overlayPath],
      args: invocation.webAppArgs,
    });
    return 0;
  } catch (error) {
    if (error instanceof runtime.StartupError) {
      stderr(`${error.message}\n`);
      return 1;
    }
    throw error;
  }
}

/** Executes the `virtualism` CLI and returns the process exit code. */
export async function runVirtualismCli(
  argv: readonly string[],
  io?: Readonly<VirtualismCliIo>,
): Promise<number> {
  const stdout = io?.stdout ?? ((chunk: string) => void process.stdout.write(chunk));
  const stderr = io?.stderr ?? ((chunk: string) => void process.stderr.write(chunk));
  const cwd = io?.cwd ?? process.cwd();
  const env = io?.env ?? process.env;

  const parsed = parseVirtualismCliArgs(argv);
  if (!parsed.ok) {
    stderr(`virtualism: ${parsed.error}\n`);
    return 1;
  }

  const { command } = parsed;
  switch (command.kind) {
    case 'help': {
      stdout(formatVirtualismHelp());
      return 0;
    }
    case 'version': {
      stdout(`${readBundlePackageVersion()}\n`);
      return 0;
    }
    case 'doctor': {
      const effectiveDshHome = resolveEffectiveDshHome(command.dshHome, env);
      const report = runVirtualismDoctor({ dshHome: effectiveDshHome });
      if (command.json) {
        stdout(`${JSON.stringify(report, null, 2)}\n`);
      } else {
        stdout(formatDoctorText(report));
      }
      return report.ok ? 0 : 1;
    }
    case 'init-profile': {
      const effectiveDshHome = resolveEffectiveDshHome(command.dshHome, env);
      const result = initVirtualismProfile({
        dshHome: effectiveDshHome,
        profileName: command.profileName,
      });
      if (command.json) {
        stdout(`${JSON.stringify(result, null, 2)}\n`);
      } else {
        stdout(formatInitProfileText(result));
      }
      return 0;
    }
    case 'start': {
      const invocation: VirtualismStartInvocation = {
        profileName: command.profileName ?? DEFAULT_PROFILE_NAME,
        ...(command.profileDir !== undefined ? { profileDir: command.profileDir } : {}),
        ...(command.dshHome !== undefined ? { dshHome: command.dshHome } : {}),
        webAppArgs: command.webAppArgs,
      };
      if (io?.launchProfile !== undefined) {
        return io.launchProfile(invocation);
      }
      return launchVirtualismProfile(invocation, cwd, env, stderr);
    }
    default:
      return assertNever(command);
  }
}
