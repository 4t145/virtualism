import { execFile } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DomainError } from '@virtualism/shared';

export const DEFAULT_GIT_BINARY = 'git' as const;
export const GIT_EXEC_MAX_BUFFER_BYTES = 16 * 1024 * 1024;

/**
 * Git environment variables that redirect repository discovery or config away from `cwd`.
 * Stripped unconditionally so host/worktree/hook environments can never hijack per-unit repos.
 */
const STRIPPED_GIT_ENV_KEYS: ReadonlySet<string> = new Set([
  'LC_ALL',
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_COMMON_DIR',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_CONFIG_PARAMETERS',
  'GIT_CONFIG_COUNT',
  'GIT_NAMESPACE',
  'GIT_SUPER_PREFIX',
  'GIT_PREFIX',
]);

export interface GitCommandResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface RunGitOptions {
  readonly cwd: string;
  readonly gitBinary?: string;
  readonly signal?: AbortSignal;
  /** When `true`, returns non-zero numeric exit codes instead of throwing `DomainError`. */
  readonly allowNonZero?: boolean;
  /** Sets `GIT_CEILING_DIRECTORIES` to `dirname(cwd)` by default; set `false` only for `--version` / `check-ref-format`. */
  readonly enforceParentCeiling?: boolean;
}

export type GitAvailabilityResult =
  | { readonly available: true; readonly version: string }
  | { readonly available: false; readonly reason: string };

export function buildGitSubprocessEnv(cwd: string, enforceParentCeiling = true): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined || STRIPPED_GIT_ENV_KEYS.has(key)) {
      continue;
    }
    env[key] = value;
  }

  if (enforceParentCeiling) {
    env['GIT_CEILING_DIRECTORIES'] = dirname(cwd);
  }
  env['GIT_TERMINAL_PROMPT'] = '0';
  env['GCM_INTERACTIVE'] = 'never';
  env['LC_MESSAGES'] = 'C';
  env['LANGUAGE'] = 'C';
  if (env['LANG'] === undefined || env['LANG'].trim().length === 0) {
    env['LANG'] = 'C.UTF-8';
  }
  return env;
}

function isErrnoCode(error: unknown, expected: string): boolean {
  return typeof error === 'object' && error !== null && Reflect.get(error, 'code') === expected;
}

function readNumericExitCode(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) {
    return undefined;
  }
  const code: unknown = Reflect.get(error, 'code');
  if (typeof code === 'number' && Number.isInteger(code)) {
    return code;
  }
  const status: unknown = Reflect.get(error, 'status');
  if (typeof status === 'number' && Number.isInteger(status)) {
    return status;
  }
  return undefined;
}

/**
 * Verifies whether `<unitRealDir>/.git` exists as a regular directory, rejecting symbolic links
 * so crafted workspaces can never trick Git into operating outside the jailed unit directory.
 *
 * @throws {DomainError} `GIT_SYMLINK_FORBIDDEN`
 */
export function isUnitGitInitialized(unitRealDir: string): boolean {
  const dotGitPath = join(unitRealDir, '.git');
  try {
    const stat = lstatSync(dotGitPath);
    if (stat.isSymbolicLink()) {
      throw new DomainError(
        'GIT_SYMLINK_FORBIDDEN',
        `Refusing to operate on symbolic-link ".git" inside "${unitRealDir}"`,
      );
    }
    return stat.isDirectory();
  } catch (err: unknown) {
    if (isErrnoCode(err, 'ENOENT')) {
      return false;
    }
    throw err;
  }
}

/**
 * Safely invokes the host `git` binary via `execFile` (never a shell) with `core.quotepath=false`,
 * non-interactive environment guards, parent ceiling isolation, and `AbortSignal` propagation.
 *
 * @throws {DomainError} `GIT_UNAVAILABLE` | `GIT_COMMAND_FAILED`
 */
export function runGitCommand(
  args: readonly string[],
  options: Readonly<RunGitOptions>,
): Promise<GitCommandResult> {
  options.signal?.throwIfAborted();

  const gitBinary = options.gitBinary ?? DEFAULT_GIT_BINARY;
  const fullArgs = ['-c', 'core.quotepath=false', ...args];
  const env = buildGitSubprocessEnv(options.cwd, options.enforceParentCeiling !== false);

  return new Promise<GitCommandResult>((resolvePromise, rejectPromise) => {
    execFile(
      gitBinary,
      fullArgs,
      {
        cwd: options.cwd,
        env,
        ...(options.signal !== undefined ? { signal: options.signal } : {}),
        maxBuffer: GIT_EXEC_MAX_BUFFER_BYTES,
        encoding: 'utf8',
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (options.signal?.aborted) {
          rejectPromise(options.signal.reason ?? error ?? new Error('Git command aborted'));
          return;
        }

        if (error === null) {
          resolvePromise({ exitCode: 0, stdout, stderr });
          return;
        }

        if (isErrnoCode(error, 'ENOENT')) {
          rejectPromise(
            new DomainError('GIT_UNAVAILABLE', `Host git binary "${gitBinary}" was not found`, {
              cause: error,
            }),
          );
          return;
        }

        const exitCode = readNumericExitCode(error);
        if (exitCode !== undefined && options.allowNonZero === true) {
          resolvePromise({ exitCode, stdout, stderr });
          return;
        }

        const detail = stderr.trim() || stdout.trim() || error.message;
        rejectPromise(
          new DomainError(
            'GIT_COMMAND_FAILED',
            `git ${args[0] ?? ''} failed (${exitCode ?? 'error'}): ${detail}`,
            { cause: error },
          ),
        );
      },
    );
  });
}

/**
 * Probes host `git --version` availability without throwing when `git` is absent.
 */
export async function probeGitAvailability(
  cwd: string,
  options?: Readonly<{ readonly gitBinary?: string; readonly signal?: AbortSignal }>,
): Promise<GitAvailabilityResult> {
  options?.signal?.throwIfAborted();
  try {
    const result = await runGitCommand(['--version'], {
      cwd,
      ...(options?.gitBinary !== undefined ? { gitBinary: options.gitBinary } : {}),
      ...(options?.signal !== undefined ? { signal: options.signal } : {}),
      enforceParentCeiling: false,
      allowNonZero: true,
    });
    if (result.exitCode !== 0) {
      const reason = result.stderr.trim() || result.stdout.trim() || `exit code ${result.exitCode}`;
      return { available: false, reason };
    }
    const version = result.stdout.trim() || 'git';
    return { available: true, version };
  } catch (err: unknown) {
    if (options?.signal?.aborted) {
      throw err;
    }
    const reason = err instanceof Error ? err.message : String(err);
    return { available: false, reason };
  }
}
