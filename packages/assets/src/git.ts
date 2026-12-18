import { existsSync, lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  compareUtf16,
  DEFAULT_WORKSPACE_GIT_INITIAL_BRANCH,
  DEFAULT_WORKSPACE_GIT_LOG_LIMIT,
  DEFAULT_WORKSPACE_GIT_REMOTE_NAME,
  DomainError,
  type FinalizeStudioTurnGitSnapshotInput,
  type FinalizeStudioTurnGitSnapshotOutput,
  type LayerId,
  type PrepareStudioTurnGitGuardInput,
  type PrepareStudioTurnGitGuardOutput,
  type WorkspaceGitCheckoutBranchInput,
  type WorkspaceGitCheckoutBranchOutput,
  type WorkspaceGitCommitInput,
  type WorkspaceGitCommitOutput,
  type WorkspaceGitDiffFileEntry,
  type WorkspaceGitDiffSnapshot,
  type WorkspaceGitDiscardChangesInput,
  type WorkspaceGitDiscardChangesOutput,
  type WorkspaceGitGetDiffInput,
  type WorkspaceGitGetStatusInput,
  type WorkspaceGitInitInput,
  type WorkspaceGitInitOutput,
  type WorkspaceGitPullInput,
  type WorkspaceGitPullOutput,
  type WorkspaceGitPushInput,
  type WorkspaceGitPushOutput,
  type WorkspaceGitRestoreInput,
  type WorkspaceGitRestoreOutput,
  type WorkspaceGitSetRemoteInput,
  type WorkspaceGitSetRemoteOutput,
  type WorkspaceGitStatusSnapshot,
  type WorkspaceScope,
} from '@virtualism/shared';
import {
  buildUntrackedFileDiffEntry,
  enforceDiffPayloadCaps,
  parseGitNameStatusZ,
  parseUnifiedDiffWithMetadata,
} from './git/diff.ts';
import {
  type CommitTrailerMetadata,
  formatCommitMessageWithTrailers,
  isGitAuthErrorOutput,
  isGitMergeConflictOutput,
  isGitNonFastForwardErrorOutput,
  isGitRemoteRefMissingOutput,
  isGitUnrelatedHistoriesOutput,
  parseBranchesForEachRef,
  parseCommitLogOutput,
  parseRemotesVerbose,
  parseStatusPorcelainV2,
  validateGitBranchArgBasic,
  validateGitCommitSha,
  validateGitRemoteName,
  validateGitRemoteUrl,
} from './git/parsers.ts';
import {
  DEFAULT_GIT_BINARY,
  isUnitGitInitialized,
  probeGitAvailability,
  runGitCommand,
} from './git/runner.ts';
import type { WorkspaceStore } from './workspace.ts';

export {
  MAX_GIT_DIFF_FILE_PATCH_BYTES,
  MAX_GIT_DIFF_TOTAL_BYTES,
} from './git/diff.ts';
export {
  GIT_TRAILER_PRE_TURN_BASE,
  GIT_TRAILER_RESTORED_FROM,
  GIT_TRAILER_SNAPSHOT_KIND,
  GIT_TRAILER_STUDIO_SESSION,
  GIT_TRAILER_STUDIO_TURN,
  validateGitRemoteName,
  validateGitRemoteUrl,
} from './git/parsers.ts';

export const DEFAULT_GITIGNORE_ENTRIES = ['.DS_Store', 'Thumbs.db', '*.tmp', '.vt-tmp-*'] as const;

const FALLBACK_GIT_AUTHOR_NAME = 'Virtualism Studio' as const;
const FALLBACK_GIT_AUTHOR_EMAIL = 'studio@virtualism.local' as const;

const GIT_LOG_FORMAT = '%H%x1f%h%x1f%s%x1f%an%x1f%at%x1f%B%x1e' as const;

export interface WorkspaceGitServiceOptions {
  readonly workspace: WorkspaceStore;
  readonly gitBinary?: string;
  /** Permits `file://` and local absolute directory remote URLs strictly in automated tests. */
  readonly allowLocalRemotePathsForTesting?: boolean;
}

function unitQueueKey(scope: WorkspaceScope, ownerId: LayerId): string {
  return `${scope}:${ownerId}`;
}

function waitForPromiseWithAbort(promise: Promise<void>, signal?: AbortSignal): Promise<void> {
  if (signal === undefined) {
    return promise;
  }
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      reject(signal.reason ?? new Error('Git operation aborted while waiting for unit lock'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      () => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      },
      () => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      },
    );
  });
}

function ensureDefaultGitignore(unitRealDir: string): void {
  const ignorePath = join(unitRealDir, '.gitignore');
  if (existsSync(ignorePath)) {
    const st = lstatSync(ignorePath);
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new DomainError(
        'WORKSPACE_PATH_ESCAPE',
        'Existing ".gitignore" must be a regular file, not a symlink or directory',
      );
    }
    const existingText = readFileSync(ignorePath, 'utf8');
    const existingLines = new Set(
      existingText
        .replace(/\r\n/g, '\n')
        .split('\n')
        .map((line) => line.trim()),
    );
    const missing = DEFAULT_GITIGNORE_ENTRIES.filter((entry) => !existingLines.has(entry));
    if (missing.length === 0) {
      return;
    }
    const prefix =
      existingText.length === 0 || existingText.endsWith('\n') ? existingText : `${existingText}\n`;
    writeFileSync(ignorePath, `${prefix}${missing.join('\n')}\n`, 'utf8');
    return;
  }

  writeFileSync(ignorePath, `${DEFAULT_GITIGNORE_ENTRIES.join('\n')}\n`, 'utf8');
}

/**
 * Host Git Version Control Engine scoped strictly per workspace unit (`projects/<id>` or
 * `modules/<id>`). Provides serialized per-unit execution, parent `.git` ceiling isolation,
 * structured `VT-*` trailers, non-destructive linear forward restore, and Studio Agent
 * pre-mutation / post-turn automatic snapshots.
 */
export class WorkspaceGitService {
  private readonly workspace: WorkspaceStore;
  private readonly gitBinary: string;
  private readonly allowLocalRemotePathsForTesting: boolean;
  private readonly unitQueues = new Map<string, Promise<void>>();

  constructor(options: Readonly<WorkspaceGitServiceOptions>) {
    this.workspace = options.workspace;
    this.gitBinary = options.gitBinary ?? DEFAULT_GIT_BINARY;
    this.allowLocalRemotePathsForTesting = options.allowLocalRemotePathsForTesting === true;
  }

  private async enqueueUnitTask<T>(
    scope: WorkspaceScope,
    ownerId: LayerId,
    signal: AbortSignal | undefined,
    task: () => Promise<T>,
  ): Promise<T> {
    signal?.throwIfAborted();
    const key = unitQueueKey(scope, ownerId);
    const previous = this.unitQueues.get(key) ?? Promise.resolve();

    let releaseLock: () => void = () => undefined;
    const currentGate = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    const nextTail = previous.catch(() => undefined).then(() => currentGate);
    this.unitQueues.set(key, nextTail);

    try {
      await waitForPromiseWithAbort(previous, signal);
      signal?.throwIfAborted();
      return await task();
    } finally {
      releaseLock();
      if (this.unitQueues.get(key) === nextTail) {
        this.unitQueues.delete(key);
      }
    }
  }

  private runGit(
    cwd: string,
    args: readonly string[],
    options?: Readonly<{
      readonly signal?: AbortSignal;
      readonly allowNonZero?: boolean;
      readonly enforceParentCeiling?: boolean;
    }>,
  ) {
    return runGitCommand(args, {
      cwd,
      gitBinary: this.gitBinary,
      ...(options?.signal !== undefined ? { signal: options.signal } : {}),
      ...(options?.allowNonZero !== undefined ? { allowNonZero: options.allowNonZero } : {}),
      ...(options?.enforceParentCeiling !== undefined
        ? { enforceParentCeiling: options.enforceParentCeiling }
        : {}),
    });
  }

  private async requireGitAvailable(unitRealDir: string, signal?: AbortSignal): Promise<string> {
    const probe = await probeGitAvailability(unitRealDir, {
      gitBinary: this.gitBinary,
      ...(signal !== undefined ? { signal } : {}),
    });
    if (!probe.available) {
      throw new DomainError('GIT_UNAVAILABLE', probe.reason);
    }
    return probe.version;
  }

  private async requireInitializedRepo(
    scope: WorkspaceScope,
    ownerId: LayerId,
    signal?: AbortSignal,
  ): Promise<{ readonly unitRealDir: string; readonly gitVersion: string }> {
    const unitRealDir = this.workspace.resolveUnitDirectory(scope, ownerId);
    const gitVersion = await this.requireGitAvailable(unitRealDir, signal);
    if (!isUnitGitInitialized(unitRealDir)) {
      throw new DomainError(
        'GIT_NOT_INITIALIZED',
        `Git version control is not initialized for ${scope} "${ownerId}"`,
      );
    }
    return { unitRealDir, gitVersion };
  }

  private async validateBranchName(
    cwd: string,
    rawBranch: string,
    signal?: AbortSignal,
  ): Promise<string> {
    const cleaned = validateGitBranchArgBasic(rawBranch);
    const check = await this.runGit(cwd, ['check-ref-format', '--branch', cleaned], {
      ...(signal !== undefined ? { signal } : {}),
      allowNonZero: true,
      enforceParentCeiling: false,
    });
    if (check.exitCode !== 0) {
      throw new DomainError('INVALID_GIT_BRANCH', `Invalid Git branch name "${rawBranch}"`);
    }
    return cleaned;
  }

  private async resolveCommitAuthorArgs(
    unitRealDir: string,
    signal?: AbortSignal,
  ): Promise<readonly string[]> {
    const [nameRes, emailRes] = await Promise.all([
      this.runGit(unitRealDir, ['config', '--get', 'user.name'], {
        ...(signal !== undefined ? { signal } : {}),
        allowNonZero: true,
      }),
      this.runGit(unitRealDir, ['config', '--get', 'user.email'], {
        ...(signal !== undefined ? { signal } : {}),
        allowNonZero: true,
      }),
    ]);

    const extra: string[] = [];
    if (nameRes.exitCode !== 0 || nameRes.stdout.trim().length === 0) {
      extra.push('-c', `user.name=${FALLBACK_GIT_AUTHOR_NAME}`);
    }
    if (emailRes.exitCode !== 0 || emailRes.stdout.trim().length === 0) {
      extra.push('-c', `user.email=${FALLBACK_GIT_AUTHOR_EMAIL}`);
    }
    return extra;
  }

  private async hasWorkingTreeChanges(unitRealDir: string, signal?: AbortSignal): Promise<boolean> {
    const res = await this.runGit(unitRealDir, ['status', '--porcelain=v1', '-uall'], {
      ...(signal !== undefined ? { signal } : {}),
    });
    return res.stdout.trim().length > 0;
  }

  private async readHeadShaOrNull(
    unitRealDir: string,
    signal?: AbortSignal,
  ): Promise<string | null> {
    const res = await this.runGit(unitRealDir, ['rev-parse', '--verify', 'HEAD'], {
      ...(signal !== undefined ? { signal } : {}),
      allowNonZero: true,
    });
    if (res.exitCode !== 0) {
      return null;
    }
    const sha = res.stdout.trim();
    return sha.length > 0 ? sha : null;
  }

  private async stageAllAndCommitIfDirty(
    unitRealDir: string,
    message: string,
    trailers: Readonly<CommitTrailerMetadata>,
    signal?: AbortSignal,
  ): Promise<{ readonly committed: boolean; readonly commitSha?: string }> {
    await this.runGit(unitRealDir, ['add', '-A'], {
      ...(signal !== undefined ? { signal } : {}),
    });

    const hasStaged = await this.hasWorkingTreeChanges(unitRealDir, signal);
    if (!hasStaged) {
      return { committed: false };
    }

    const authorArgs = await this.resolveCommitAuthorArgs(unitRealDir, signal);
    const fullMessage = formatCommitMessageWithTrailers(message, trailers);
    await this.runGit(unitRealDir, [...authorArgs, 'commit', '-m', fullMessage], {
      ...(signal !== undefined ? { signal } : {}),
    });

    const sha = await this.readHeadShaOrNull(unitRealDir, signal);
    return {
      committed: true,
      ...(sha !== null ? { commitSha: sha } : {}),
    };
  }

  private async readReadyStatusUnlocked(
    scope: WorkspaceScope,
    ownerId: LayerId,
    unitRealDir: string,
    gitVersion: string,
    limit: number,
    signal?: AbortSignal,
  ): Promise<Extract<WorkspaceGitStatusSnapshot, { readonly kind: 'ready' }>> {
    const [statusRes, branchRes, remoteRes] = await Promise.all([
      this.runGit(unitRealDir, ['status', '--porcelain=v2', '--branch', '-uall', '-z'], {
        ...(signal !== undefined ? { signal } : {}),
      }),
      this.runGit(
        unitRealDir,
        ['for-each-ref', '--format=%(HEAD)%x1f%(refname:short)%x1f%(upstream:short)', 'refs/heads'],
        {
          ...(signal !== undefined ? { signal } : {}),
        },
      ),
      this.runGit(unitRealDir, ['remote', '-v'], {
        ...(signal !== undefined ? { signal } : {}),
      }),
    ]);

    const parsedStatus = parseStatusPorcelainV2(statusRes.stdout);
    const branches = parseBranchesForEachRef(branchRes.stdout);
    const remotes = parseRemotesVerbose(remoteRes.stdout);

    let recentCommits: ReturnType<typeof parseCommitLogOutput> = [];
    if (parsedStatus.headSha !== null) {
      const logRes = await this.runGit(
        unitRealDir,
        ['log', '-n', String(limit), `--format=${GIT_LOG_FORMAT}`],
        {
          ...(signal !== undefined ? { signal } : {}),
          allowNonZero: true,
        },
      );
      if (logRes.exitCode === 0) {
        recentCommits = parseCommitLogOutput(logRes.stdout);
      }
    }

    return {
      kind: 'ready',
      scope,
      ownerId,
      unitDir: unitRealDir,
      gitVersion,
      headSha: parsedStatus.headSha,
      currentBranch: parsedStatus.currentBranch,
      detached: parsedStatus.detached,
      aheadCount: parsedStatus.aheadCount,
      behindCount: parsedStatus.behindCount,
      dirty: parsedStatus.changes.length > 0,
      changes: parsedStatus.changes,
      branches,
      remotes,
      recentCommits,
    };
  }

  async getStatus(
    input: Readonly<WorkspaceGitGetStatusInput>,
    signal?: AbortSignal,
  ): Promise<WorkspaceGitStatusSnapshot> {
    signal?.throwIfAborted();
    const unitRealDir = this.workspace.resolveUnitDirectory(input.scope, input.ownerId);
    const probe = await probeGitAvailability(unitRealDir, {
      gitBinary: this.gitBinary,
      ...(signal !== undefined ? { signal } : {}),
    });
    if (!probe.available) {
      return {
        kind: 'git-unavailable',
        scope: input.scope,
        ownerId: input.ownerId,
        unitDir: unitRealDir,
        reason: probe.reason,
      };
    }

    if (!isUnitGitInitialized(unitRealDir)) {
      return {
        kind: 'uninitialized',
        scope: input.scope,
        ownerId: input.ownerId,
        unitDir: unitRealDir,
        gitVersion: probe.version,
      };
    }

    const limit = input.limit ?? DEFAULT_WORKSPACE_GIT_LOG_LIMIT;
    return this.enqueueUnitTask(input.scope, input.ownerId, signal, async () => {
      if (!isUnitGitInitialized(unitRealDir)) {
        return {
          kind: 'uninitialized',
          scope: input.scope,
          ownerId: input.ownerId,
          unitDir: unitRealDir,
          gitVersion: probe.version,
        };
      }
      return this.readReadyStatusUnlocked(
        input.scope,
        input.ownerId,
        unitRealDir,
        probe.version,
        limit,
        signal,
      );
    });
  }

  async init(
    input: Readonly<WorkspaceGitInitInput>,
    signal?: AbortSignal,
  ): Promise<WorkspaceGitInitOutput> {
    signal?.throwIfAborted();
    const unitRealDir = this.workspace.resolveUnitDirectory(input.scope, input.ownerId);
    const gitVersion = await this.requireGitAvailable(unitRealDir, signal);
    const initialBranch = await this.validateBranchName(
      unitRealDir,
      input.initialBranch ?? DEFAULT_WORKSPACE_GIT_INITIAL_BRANCH,
      signal,
    );

    return this.enqueueUnitTask(input.scope, input.ownerId, signal, async () => {
      ensureDefaultGitignore(unitRealDir);

      if (!isUnitGitInitialized(unitRealDir)) {
        await this.runGit(unitRealDir, ['init'], {
          ...(signal !== undefined ? { signal } : {}),
        });
        // Use `symbolic-ref HEAD` rather than `git init -b` so Git 2.x < 2.28 works identically.
        await this.runGit(unitRealDir, ['symbolic-ref', 'HEAD', `refs/heads/${initialBranch}`], {
          ...(signal !== undefined ? { signal } : {}),
        });
      }

      const existingHead = await this.readHeadShaOrNull(unitRealDir, signal);
      if (existingHead === null) {
        const initMessage = input.message?.trim() || '[Init] Enable version control';
        await this.stageAllAndCommitIfDirty(
          unitRealDir,
          initMessage,
          { snapshotKind: 'init' },
          signal,
        );
      }

      const status = await this.readReadyStatusUnlocked(
        input.scope,
        input.ownerId,
        unitRealDir,
        gitVersion,
        DEFAULT_WORKSPACE_GIT_LOG_LIMIT,
        signal,
      );
      return { status };
    });
  }

  async commit(
    input: Readonly<WorkspaceGitCommitInput>,
    signal?: AbortSignal,
  ): Promise<WorkspaceGitCommitOutput> {
    signal?.throwIfAborted();
    const trimmedMessage = input.message.trim();
    if (trimmedMessage.length === 0) {
      throw new DomainError('INVALID_GIT_COMMIT_MESSAGE', 'Commit message must be non-empty');
    }

    return this.enqueueUnitTask(input.scope, input.ownerId, signal, async () => {
      const { unitRealDir, gitVersion } = await this.requireInitializedRepo(
        input.scope,
        input.ownerId,
        signal,
      );

      const commitRes = await this.stageAllAndCommitIfDirty(
        unitRealDir,
        trimmedMessage,
        { snapshotKind: 'manual' },
        signal,
      );
      const status = await this.readReadyStatusUnlocked(
        input.scope,
        input.ownerId,
        unitRealDir,
        gitVersion,
        DEFAULT_WORKSPACE_GIT_LOG_LIMIT,
        signal,
      );

      return {
        committed: commitRes.committed,
        ...(commitRes.commitSha !== undefined ? { commitSha: commitRes.commitSha } : {}),
        status,
      };
    });
  }

  async getDiff(
    input: Readonly<WorkspaceGitGetDiffInput>,
    signal?: AbortSignal,
  ): Promise<WorkspaceGitDiffSnapshot> {
    signal?.throwIfAborted();

    return this.enqueueUnitTask(input.scope, input.ownerId, signal, async () => {
      const { unitRealDir } = await this.requireInitializedRepo(input.scope, input.ownerId, signal);

      if (input.target.kind === 'commit') {
        const cleanSha = validateGitCommitSha(input.target.sha);
        const resolvedRes = await this.runGit(
          unitRealDir,
          ['rev-parse', '--verify', `${cleanSha}^{commit}`],
          {
            ...(signal !== undefined ? { signal } : {}),
            allowNonZero: true,
          },
        );
        if (resolvedRes.exitCode !== 0) {
          throw new DomainError(
            'GIT_COMMIT_NOT_FOUND',
            `Git commit "${input.target.sha}" was not found`,
          );
        }
        const resolvedSha = resolvedRes.stdout.trim();

        const [nameStatusRes, patchRes] = await Promise.all([
          this.runGit(
            unitRealDir,
            [
              'diff-tree',
              '--root',
              '--no-commit-id',
              '-r',
              '--name-status',
              '-M',
              '-z',
              resolvedSha,
            ],
            {
              ...(signal !== undefined ? { signal } : {}),
            },
          ),
          this.runGit(
            unitRealDir,
            [
              'show',
              '--root',
              '--format=',
              '--patch',
              '-M',
              '--no-color',
              '--no-ext-diff',
              resolvedSha,
            ],
            {
              ...(signal !== undefined ? { signal } : {}),
            },
          ),
        ]);

        const entries = parseUnifiedDiffWithMetadata(
          patchRes.stdout,
          parseGitNameStatusZ(nameStatusRes.stdout),
        );
        const capped = enforceDiffPayloadCaps(entries);
        return {
          scope: input.scope,
          ownerId: input.ownerId,
          target: { kind: 'commit', sha: resolvedSha },
          files: capped.files,
          totalAddedLines: capped.totalAddedLines,
          totalRemovedLines: capped.totalRemovedLines,
          ...(capped.truncated ? { truncated: true } : {}),
        };
      }

      const statusRes = await this.runGit(
        unitRealDir,
        ['status', '--porcelain=v2', '--branch', '-uall', '-z'],
        {
          ...(signal !== undefined ? { signal } : {}),
        },
      );
      const parsedStatus = parseStatusPorcelainV2(statusRes.stdout);

      const diffBaseArgs = parsedStatus.headSha !== null ? ['HEAD'] : ['--cached'];
      const [nameStatusRes, patchRes] = await Promise.all([
        this.runGit(unitRealDir, ['diff', ...diffBaseArgs, '--name-status', '-M', '-z'], {
          ...(signal !== undefined ? { signal } : {}),
        }),
        this.runGit(unitRealDir, ['diff', ...diffBaseArgs, '-M', '--no-color', '--no-ext-diff'], {
          ...(signal !== undefined ? { signal } : {}),
        }),
      ]);

      const trackedEntries = parseUnifiedDiffWithMetadata(
        patchRes.stdout,
        parseGitNameStatusZ(nameStatusRes.stdout),
      );
      const allEntries: WorkspaceGitDiffFileEntry[] = [...trackedEntries];

      for (const relPath of parsedStatus.untrackedPaths) {
        const untrackedEntry = await buildUntrackedFileDiffEntry(unitRealDir, relPath, signal);
        if (untrackedEntry !== undefined) {
          allEntries.push(untrackedEntry);
        }
      }

      allEntries.sort((a, b) => compareUtf16(a.path, b.path));
      const capped = enforceDiffPayloadCaps(allEntries);
      return {
        scope: input.scope,
        ownerId: input.ownerId,
        target: { kind: 'working-tree' },
        files: capped.files,
        totalAddedLines: capped.totalAddedLines,
        totalRemovedLines: capped.totalRemovedLines,
        ...(capped.truncated ? { truncated: true } : {}),
      };
    });
  }

  /**
   * Non-destructive linear forward restore: preserves any uncommitted dirty edits in a
   * `pre-restore` auto-guard commit, checks out the exact tree of `targetSha` onto the current
   * branch (never detaching `HEAD`), commits a forward `restore` snapshot, and reloads `WorkspaceStore`.
   */
  async restore(
    input: Readonly<WorkspaceGitRestoreInput>,
    signal?: AbortSignal,
  ): Promise<WorkspaceGitRestoreOutput> {
    signal?.throwIfAborted();
    const cleanTargetSha = validateGitCommitSha(input.targetSha);

    return this.enqueueUnitTask(input.scope, input.ownerId, signal, async () => {
      const { unitRealDir, gitVersion } = await this.requireInitializedRepo(
        input.scope,
        input.ownerId,
        signal,
      );

      const resolvedRes = await this.runGit(
        unitRealDir,
        ['rev-parse', '--verify', `${cleanTargetSha}^{commit}`],
        {
          ...(signal !== undefined ? { signal } : {}),
          allowNonZero: true,
        },
      );
      if (resolvedRes.exitCode !== 0) {
        throw new DomainError(
          'GIT_COMMIT_NOT_FOUND',
          `Git commit "${input.targetSha}" was not found`,
        );
      }
      const resolvedTargetSha = resolvedRes.stdout.trim();
      const shortTargetSha = resolvedTargetSha.slice(0, 7);

      // Step A: Auto-guard any uncommitted edits so creators never lose work on restore.
      let preRestoreCommitSha: string | undefined;
      if (await this.hasWorkingTreeChanges(unitRealDir, signal)) {
        const guard = await this.stageAllAndCommitIfDirty(
          unitRealDir,
          '[Auto-Guard] Unsaved edits before restore',
          { snapshotKind: 'pre-restore' },
          signal,
        );
        preRestoreCommitSha = guard.commitSha;
      }

      // Step B: Materialize exact tree of `resolvedTargetSha` onto current branch without detaching HEAD.
      const treeListRes = await this.runGit(
        unitRealDir,
        ['ls-tree', '-r', '--name-only', resolvedTargetSha],
        {
          ...(signal !== undefined ? { signal } : {}),
        },
      );
      const targetHasFiles = treeListRes.stdout.trim().length > 0;

      await this.runGit(unitRealDir, ['rm', '-rf', '--ignore-unmatch', '--', '.'], {
        ...(signal !== undefined ? { signal } : {}),
      });
      await this.runGit(unitRealDir, ['clean', '-fd'], {
        ...(signal !== undefined ? { signal } : {}),
      });
      if (targetHasFiles) {
        await this.runGit(unitRealDir, ['checkout', resolvedTargetSha, '--', '.'], {
          ...(signal !== undefined ? { signal } : {}),
        });
      }

      const restoreMessage = input.message?.trim() || `[Restore] Restore version ${shortTargetSha}`;
      const restoreCommit = await this.stageAllAndCommitIfDirty(
        unitRealDir,
        restoreMessage,
        {
          snapshotKind: 'restore',
          restoredFromSha: resolvedTargetSha,
        },
        signal,
      );

      // Step C: Synchronize WorkspaceStore immediately so compiled PromptLayerDefs reflect disk.
      const synced = this.workspace.syncUnitFromDiskAndNotify(input.scope, input.ownerId);
      const status = await this.readReadyStatusUnlocked(
        input.scope,
        input.ownerId,
        unitRealDir,
        gitVersion,
        DEFAULT_WORKSPACE_GIT_LOG_LIMIT,
        signal,
      );

      return {
        restored: restoreCommit.committed,
        ...(preRestoreCommitSha !== undefined ? { preRestoreCommitSha } : {}),
        ...(restoreCommit.commitSha !== undefined
          ? { restoreCommitSha: restoreCommit.commitSha }
          : {}),
        status,
        workspaceSnapshot: synced.snapshot,
        workspaceRevision: synced.workspaceRevision,
      };
    });
  }

  async discardChanges(
    input: Readonly<WorkspaceGitDiscardChangesInput>,
    signal?: AbortSignal,
  ): Promise<WorkspaceGitDiscardChangesOutput> {
    signal?.throwIfAborted();

    return this.enqueueUnitTask(input.scope, input.ownerId, signal, async () => {
      const { unitRealDir, gitVersion } = await this.requireInitializedRepo(
        input.scope,
        input.ownerId,
        signal,
      );

      const headSha = await this.readHeadShaOrNull(unitRealDir, signal);
      if (headSha === null) {
        throw new DomainError(
          'GIT_NO_HEAD_COMMIT',
          'Cannot discard working-tree changes before an initial commit exists',
        );
      }

      const dirty = await this.hasWorkingTreeChanges(unitRealDir, signal);
      if (!dirty) {
        const existingSnap =
          this.workspace.getUnitSnapshot(input.scope, input.ownerId) ??
          this.workspace.syncUnitFromDiskAndNotify(input.scope, input.ownerId).snapshot;
        const status = await this.readReadyStatusUnlocked(
          input.scope,
          input.ownerId,
          unitRealDir,
          gitVersion,
          DEFAULT_WORKSPACE_GIT_LOG_LIMIT,
          signal,
        );
        return {
          discarded: false,
          status,
          workspaceSnapshot: existingSnap,
          workspaceRevision: this.workspace.getRevisionSnapshot().workspaceRevision,
        };
      }

      await this.runGit(unitRealDir, ['reset', '--hard', 'HEAD'], {
        ...(signal !== undefined ? { signal } : {}),
      });
      await this.runGit(unitRealDir, ['clean', '-fd'], {
        ...(signal !== undefined ? { signal } : {}),
      });

      const synced = this.workspace.syncUnitFromDiskAndNotify(input.scope, input.ownerId);
      const status = await this.readReadyStatusUnlocked(
        input.scope,
        input.ownerId,
        unitRealDir,
        gitVersion,
        DEFAULT_WORKSPACE_GIT_LOG_LIMIT,
        signal,
      );

      return {
        discarded: true,
        status,
        workspaceSnapshot: synced.snapshot,
        workspaceRevision: synced.workspaceRevision,
      };
    });
  }

  async checkoutBranch(
    input: Readonly<WorkspaceGitCheckoutBranchInput>,
    signal?: AbortSignal,
  ): Promise<WorkspaceGitCheckoutBranchOutput> {
    signal?.throwIfAborted();

    return this.enqueueUnitTask(input.scope, input.ownerId, signal, async () => {
      const { unitRealDir, gitVersion } = await this.requireInitializedRepo(
        input.scope,
        input.ownerId,
        signal,
      );

      const branch = await this.validateBranchName(unitRealDir, input.branch, signal);
      const refCheck = await this.runGit(
        unitRealDir,
        ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`],
        {
          ...(signal !== undefined ? { signal } : {}),
          allowNonZero: true,
        },
      );
      const branchExists = refCheck.exitCode === 0;

      let preSwitchCommitSha: string | undefined;

      if (input.create === true) {
        if (branchExists) {
          throw new DomainError(
            'GIT_BRANCH_EXISTS',
            `Git branch "${branch}" already exists in ${input.scope} "${input.ownerId}"`,
          );
        }
        await this.runGit(unitRealDir, ['checkout', '-b', branch], {
          ...(signal !== undefined ? { signal } : {}),
        });
      } else {
        if (!branchExists) {
          throw new DomainError(
            'GIT_BRANCH_NOT_FOUND',
            `Git branch "${branch}" does not exist in ${input.scope} "${input.ownerId}"`,
          );
        }

        const currentStatus = await this.readReadyStatusUnlocked(
          input.scope,
          input.ownerId,
          unitRealDir,
          gitVersion,
          1,
          signal,
        );

        if (currentStatus.detached || currentStatus.currentBranch !== branch) {
          if (currentStatus.dirty) {
            const guard = await this.stageAllAndCommitIfDirty(
              unitRealDir,
              '[Auto-Guard] Unsaved edits before switching branch',
              { snapshotKind: 'pre-switch' },
              signal,
            );
            preSwitchCommitSha = guard.commitSha;
          }
          await this.runGit(unitRealDir, ['checkout', branch], {
            ...(signal !== undefined ? { signal } : {}),
          });
        }
      }

      const synced = this.workspace.syncUnitFromDiskAndNotify(input.scope, input.ownerId);
      const status = await this.readReadyStatusUnlocked(
        input.scope,
        input.ownerId,
        unitRealDir,
        gitVersion,
        DEFAULT_WORKSPACE_GIT_LOG_LIMIT,
        signal,
      );

      return {
        ...(preSwitchCommitSha !== undefined ? { preSwitchCommitSha } : {}),
        status,
        workspaceSnapshot: synced.snapshot,
        workspaceRevision: synced.workspaceRevision,
      };
    });
  }

  async setRemote(
    input: Readonly<WorkspaceGitSetRemoteInput>,
    signal?: AbortSignal,
  ): Promise<WorkspaceGitSetRemoteOutput> {
    signal?.throwIfAborted();
    const remoteName = validateGitRemoteName(input.name ?? DEFAULT_WORKSPACE_GIT_REMOTE_NAME);
    const trimmedUrl = input.url === null ? '' : input.url.trim();
    const validatedUrl =
      trimmedUrl.length > 0
        ? validateGitRemoteUrl(trimmedUrl, this.allowLocalRemotePathsForTesting)
        : null;

    return this.enqueueUnitTask(input.scope, input.ownerId, signal, async () => {
      const { unitRealDir, gitVersion } = await this.requireInitializedRepo(
        input.scope,
        input.ownerId,
        signal,
      );

      const remotesRes = await this.runGit(unitRealDir, ['remote'], {
        ...(signal !== undefined ? { signal } : {}),
      });
      const existingRemotes = new Set(
        remotesRes.stdout
          .replace(/\r\n/g, '\n')
          .split('\n')
          .map((line) => line.trim())
          .filter((line) => line.length > 0),
      );

      if (validatedUrl === null) {
        if (existingRemotes.has(remoteName)) {
          await this.runGit(unitRealDir, ['remote', 'remove', remoteName], {
            ...(signal !== undefined ? { signal } : {}),
          });
        }
      } else if (existingRemotes.has(remoteName)) {
        await this.runGit(unitRealDir, ['remote', 'set-url', remoteName, validatedUrl], {
          ...(signal !== undefined ? { signal } : {}),
        });
      } else {
        await this.runGit(unitRealDir, ['remote', 'add', remoteName, validatedUrl], {
          ...(signal !== undefined ? { signal } : {}),
        });
      }

      const status = await this.readReadyStatusUnlocked(
        input.scope,
        input.ownerId,
        unitRealDir,
        gitVersion,
        DEFAULT_WORKSPACE_GIT_LOG_LIMIT,
        signal,
      );
      return { status };
    });
  }

  async pull(
    input: Readonly<WorkspaceGitPullInput>,
    signal?: AbortSignal,
  ): Promise<WorkspaceGitPullOutput> {
    signal?.throwIfAborted();
    const remoteName = validateGitRemoteName(input.remote ?? DEFAULT_WORKSPACE_GIT_REMOTE_NAME);

    return this.enqueueUnitTask(input.scope, input.ownerId, signal, async () => {
      const { unitRealDir, gitVersion } = await this.requireInitializedRepo(
        input.scope,
        input.ownerId,
        signal,
      );

      const currentStatus = await this.readReadyStatusUnlocked(
        input.scope,
        input.ownerId,
        unitRealDir,
        gitVersion,
        1,
        signal,
      );
      if (!currentStatus.remotes.some((r) => r.name === remoteName)) {
        throw new DomainError(
          'GIT_REMOTE_NOT_FOUND',
          `Git remote "${remoteName}" is not configured for ${input.scope} "${input.ownerId}"`,
        );
      }

      const targetBranch =
        input.branch !== undefined
          ? await this.validateBranchName(unitRealDir, input.branch, signal)
          : currentStatus.currentBranch;
      if (targetBranch === null || (input.branch === undefined && currentStatus.detached)) {
        throw new DomainError(
          'GIT_DETACHED_HEAD',
          'Cannot pull while HEAD is detached; checkout a branch or specify a branch explicitly',
        );
      }

      if (currentStatus.dirty) {
        await this.stageAllAndCommitIfDirty(
          unitRealDir,
          '[Auto-Guard] Unsaved edits before pull',
          { snapshotKind: 'pre-switch' },
          signal,
        );
      }

      const authorArgs = await this.resolveCommitAuthorArgs(unitRealDir, signal);
      let pullRes = await this.runGit(
        unitRealDir,
        [...authorArgs, 'pull', '--no-rebase', '--no-edit', remoteName, targetBranch],
        {
          ...(signal !== undefined ? { signal } : {}),
          allowNonZero: true,
        },
      );

      if (
        pullRes.exitCode !== 0 &&
        isGitUnrelatedHistoriesOutput(`${pullRes.stderr}\n${pullRes.stdout}`)
      ) {
        pullRes = await this.runGit(
          unitRealDir,
          [
            ...authorArgs,
            'pull',
            '--no-rebase',
            '--no-edit',
            '--allow-unrelated-histories',
            remoteName,
            targetBranch,
          ],
          {
            ...(signal !== undefined ? { signal } : {}),
            allowNonZero: true,
          },
        );
      }

      if (pullRes.exitCode !== 0) {
        const combined = `${pullRes.stderr}\n${pullRes.stdout}`.trim();
        const mergeHeadPath = join(unitRealDir, '.git', 'MERGE_HEAD');
        if (existsSync(mergeHeadPath) || isGitMergeConflictOutput(combined)) {
          // Always abort cleanly so workspace YAML/Markdown files never contain conflict markers.
          const abortRes = await this.runGit(unitRealDir, ['merge', '--abort'], {
            ...(signal !== undefined ? { signal } : {}),
            allowNonZero: true,
          });
          if (abortRes.exitCode !== 0 || existsSync(mergeHeadPath)) {
            await this.runGit(unitRealDir, ['reset', '--merge'], {
              ...(signal !== undefined ? { signal } : {}),
              allowNonZero: true,
            });
          }
          this.workspace.syncUnitFromDiskAndNotify(input.scope, input.ownerId);
          throw new DomainError(
            'GIT_MERGE_CONFLICT',
            'Pull aborted due to merge conflicts between local and remote versions; working files were left clean without conflict markers',
          );
        }

        if (isGitAuthErrorOutput(combined)) {
          throw new DomainError(
            'GIT_AUTH_FAILED',
            `Git authentication failed while pulling from "${remoteName}": ${combined}`,
          );
        }
        if (isGitRemoteRefMissingOutput(combined)) {
          throw new DomainError(
            'GIT_REMOTE_BRANCH_NOT_FOUND',
            `Remote branch "${targetBranch}" was not found on "${remoteName}"`,
          );
        }
        throw new DomainError(
          'GIT_PULL_FAILED',
          `Git pull from "${remoteName}/${targetBranch}" failed: ${combined}`,
        );
      }

      const synced = this.workspace.syncUnitFromDiskAndNotify(input.scope, input.ownerId);
      const status = await this.readReadyStatusUnlocked(
        input.scope,
        input.ownerId,
        unitRealDir,
        gitVersion,
        DEFAULT_WORKSPACE_GIT_LOG_LIMIT,
        signal,
      );

      return {
        status,
        workspaceSnapshot: synced.snapshot,
        workspaceRevision: synced.workspaceRevision,
      };
    });
  }

  async push(
    input: Readonly<WorkspaceGitPushInput>,
    signal?: AbortSignal,
  ): Promise<WorkspaceGitPushOutput> {
    signal?.throwIfAborted();
    const remoteName = validateGitRemoteName(input.remote ?? DEFAULT_WORKSPACE_GIT_REMOTE_NAME);

    return this.enqueueUnitTask(input.scope, input.ownerId, signal, async () => {
      const { unitRealDir, gitVersion } = await this.requireInitializedRepo(
        input.scope,
        input.ownerId,
        signal,
      );

      const currentStatus = await this.readReadyStatusUnlocked(
        input.scope,
        input.ownerId,
        unitRealDir,
        gitVersion,
        1,
        signal,
      );
      if (!currentStatus.remotes.some((r) => r.name === remoteName)) {
        throw new DomainError(
          'GIT_REMOTE_NOT_FOUND',
          `Git remote "${remoteName}" is not configured for ${input.scope} "${input.ownerId}"`,
        );
      }
      if (currentStatus.headSha === null) {
        throw new DomainError(
          'GIT_NO_HEAD_COMMIT',
          'Cannot push before an initial commit exists in this workspace unit',
        );
      }

      const targetBranch =
        input.branch !== undefined
          ? await this.validateBranchName(unitRealDir, input.branch, signal)
          : currentStatus.currentBranch;
      if (targetBranch === null || (input.branch === undefined && currentStatus.detached)) {
        throw new DomainError(
          'GIT_DETACHED_HEAD',
          'Cannot push from a detached HEAD; checkout a branch or specify a branch explicitly',
        );
      }

      const pushRes = await this.runGit(unitRealDir, ['push', '-u', remoteName, targetBranch], {
        ...(signal !== undefined ? { signal } : {}),
        allowNonZero: true,
      });

      if (pushRes.exitCode !== 0) {
        const combined = `${pushRes.stderr}\n${pushRes.stdout}`.trim();
        if (isGitAuthErrorOutput(combined)) {
          throw new DomainError(
            'GIT_AUTH_FAILED',
            `Git authentication failed while pushing to "${remoteName}": ${combined}`,
          );
        }
        if (isGitNonFastForwardErrorOutput(combined)) {
          throw new DomainError(
            'GIT_PUSH_REJECTED',
            `Push to "${remoteName}/${targetBranch}" was rejected (non-fast-forward); pull remote changes first`,
          );
        }
        throw new DomainError(
          'GIT_PUSH_FAILED',
          `Git push to "${remoteName}/${targetBranch}" failed: ${combined}`,
        );
      }

      const status = await this.readReadyStatusUnlocked(
        input.scope,
        input.ownerId,
        unitRealDir,
        gitVersion,
        DEFAULT_WORKSPACE_GIT_LOG_LIMIT,
        signal,
      );
      return { status };
    });
  }

  /**
   * Studio Agent pre-mutation guard: if the target workspace unit has Git initialized and has
   * uncommitted edits, snapshots them as a `pre-ai` commit so 1-click undo can restore the exact
   * pre-AI user workspace state. Never throws or blocks when Git is uninitialized or unavailable.
   */
  async prepareStudioTurnGuard(
    input: Readonly<PrepareStudioTurnGitGuardInput>,
    signal?: AbortSignal,
  ): Promise<PrepareStudioTurnGitGuardOutput> {
    signal?.throwIfAborted();
    let unitRealDir: string;
    try {
      unitRealDir = this.workspace.resolveUnitDirectory(input.scope, input.ownerId);
    } catch {
      return { tracked: false, preTurnBaseSha: null };
    }

    const probe = await probeGitAvailability(unitRealDir, {
      gitBinary: this.gitBinary,
      ...(signal !== undefined ? { signal } : {}),
    });
    if (!probe.available) {
      return { tracked: false, preTurnBaseSha: null };
    }

    try {
      if (!isUnitGitInitialized(unitRealDir)) {
        return { tracked: false, preTurnBaseSha: null };
      }
    } catch {
      return { tracked: false, preTurnBaseSha: null };
    }

    return this.enqueueUnitTask(input.scope, input.ownerId, signal, async () => {
      if (!isUnitGitInitialized(unitRealDir)) {
        return { tracked: false, preTurnBaseSha: null };
      }

      let guardCommitSha: string | undefined;
      if (await this.hasWorkingTreeChanges(unitRealDir, signal)) {
        const guard = await this.stageAllAndCommitIfDirty(
          unitRealDir,
          '[Auto-Guard] Before AI edit',
          {
            snapshotKind: 'pre-ai',
            studioSessionId: input.sessionId,
            studioTurn: input.turn,
          },
          signal,
        );
        guardCommitSha = guard.commitSha;
      }

      const preTurnBaseSha = guardCommitSha ?? (await this.readHeadShaOrNull(unitRealDir, signal));
      return {
        tracked: true,
        preTurnBaseSha,
        ...(guardCommitSha !== undefined ? { guardCommitSha } : {}),
      };
    });
  }

  /**
   * Studio Agent post-turn snapshot sealer: commits any working-tree mutations performed during
   * the turn with structured `ai-turn` trailers pointing back to `preTurnBaseSha`.
   */
  async finalizeStudioTurnSnapshot(
    input: Readonly<FinalizeStudioTurnGitSnapshotInput>,
    signal?: AbortSignal,
  ): Promise<FinalizeStudioTurnGitSnapshotOutput> {
    signal?.throwIfAborted();
    let unitRealDir: string;
    try {
      unitRealDir = this.workspace.resolveUnitDirectory(input.scope, input.ownerId);
    } catch {
      return { committed: false };
    }

    const probe = await probeGitAvailability(unitRealDir, {
      gitBinary: this.gitBinary,
      ...(signal !== undefined ? { signal } : {}),
    });
    if (!probe.available) {
      return { committed: false };
    }

    try {
      if (!isUnitGitInitialized(unitRealDir)) {
        return { committed: false };
      }
    } catch {
      return { committed: false };
    }

    return this.enqueueUnitTask(input.scope, input.ownerId, signal, async () => {
      if (!isUnitGitInitialized(unitRealDir)) {
        return { committed: false };
      }

      const dirty = await this.hasWorkingTreeChanges(unitRealDir, signal);
      if (!dirty) {
        return { committed: false };
      }

      const summary = input.promptSummary?.trim();
      const message =
        summary !== undefined && summary.length > 0
          ? `[AI] ${summary}`
          : '[AI] Studio workspace update';

      const result = await this.stageAllAndCommitIfDirty(
        unitRealDir,
        message,
        {
          snapshotKind: 'ai-turn',
          studioSessionId: input.sessionId,
          studioTurn: input.turn,
          ...(input.preTurnBaseSha !== null ? { preTurnBaseSha: input.preTurnBaseSha } : {}),
        },
        signal,
      );

      return {
        committed: result.committed,
        ...(result.commitSha !== undefined ? { commitSha: result.commitSha } : {}),
      };
    });
  }
}
