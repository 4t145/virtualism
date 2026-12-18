import { z } from 'zod';
import { layerIdSchema, sessionIdSchema, workspaceScopeSchema } from './ids/schemas.ts';
import type { LayerId, SessionId, WorkspaceScope } from './ids.ts';
import { workspaceUnitSnapshotSchema } from './workspace/schemas.ts';
import type { WorkspaceUnitSnapshot } from './workspace.ts';

export const WORKSPACE_GIT_SNAPSHOT_KINDS = [
  'manual',
  'ai-turn',
  'pre-ai',
  'pre-restore',
  'restore',
  'pre-switch',
  'init',
] as const;

export type WorkspaceGitSnapshotKind = (typeof WORKSPACE_GIT_SNAPSHOT_KINDS)[number];

export const WORKSPACE_GIT_FILE_STATUSES = [
  'added',
  'modified',
  'deleted',
  'renamed',
  'untracked',
] as const;

export type WorkspaceGitFileStatus = (typeof WORKSPACE_GIT_FILE_STATUSES)[number];

export const DEFAULT_WORKSPACE_GIT_LOG_LIMIT = 50 as const;
export const MIN_WORKSPACE_GIT_LOG_LIMIT = 1 as const;
export const MAX_WORKSPACE_GIT_LOG_LIMIT = 200 as const;
export const DEFAULT_WORKSPACE_GIT_REMOTE_NAME = 'origin' as const;
export const DEFAULT_WORKSPACE_GIT_INITIAL_BRANCH = 'main' as const;
export const GIT_COMMIT_SHA_PATTERN = /^[0-9a-f]{4,40}$/i;

export interface WorkspaceGitFileChange {
  readonly path: string;
  readonly oldPath?: string;
  readonly status: WorkspaceGitFileStatus;
}

export interface WorkspaceGitCommitSummary {
  readonly sha: string;
  readonly shortSha: string;
  readonly subject: string;
  readonly authorName: string;
  readonly committedAtMs: number;
  readonly snapshotKind: WorkspaceGitSnapshotKind;
  readonly studioSessionId?: SessionId;
  readonly studioTurn?: number;
  readonly preTurnBaseSha?: string;
  readonly restoredFromSha?: string;
}

export interface WorkspaceGitBranchInfo {
  readonly name: string;
  readonly current: boolean;
  readonly upstream?: string;
}

export interface WorkspaceGitRemoteInfo {
  readonly name: string;
  readonly fetchUrl: string;
  readonly pushUrl: string;
}

export type WorkspaceGitStatusSnapshot =
  | {
      readonly kind: 'git-unavailable';
      readonly scope: WorkspaceScope;
      readonly ownerId: LayerId;
      readonly unitDir: string;
      readonly reason: string;
    }
  | {
      readonly kind: 'uninitialized';
      readonly scope: WorkspaceScope;
      readonly ownerId: LayerId;
      readonly unitDir: string;
      readonly gitVersion: string;
    }
  | {
      readonly kind: 'ready';
      readonly scope: WorkspaceScope;
      readonly ownerId: LayerId;
      readonly unitDir: string;
      readonly gitVersion: string;
      readonly headSha: string | null;
      readonly currentBranch: string | null;
      readonly detached: boolean;
      readonly aheadCount: number;
      readonly behindCount: number;
      readonly dirty: boolean;
      readonly changes: readonly WorkspaceGitFileChange[];
      readonly branches: readonly WorkspaceGitBranchInfo[];
      readonly remotes: readonly WorkspaceGitRemoteInfo[];
      readonly recentCommits: readonly WorkspaceGitCommitSummary[];
    };

export type WorkspaceGitDiffTarget =
  | { readonly kind: 'working-tree' }
  | { readonly kind: 'commit'; readonly sha: string };

export interface WorkspaceGitDiffFileEntry {
  readonly path: string;
  readonly oldPath?: string;
  readonly status: WorkspaceGitFileStatus;
  readonly isBinary: boolean;
  readonly addedLines: number;
  readonly removedLines: number;
  readonly patch: string;
  readonly truncated?: boolean;
}

export interface WorkspaceGitDiffSnapshot {
  readonly scope: WorkspaceScope;
  readonly ownerId: LayerId;
  readonly target: WorkspaceGitDiffTarget;
  readonly files: readonly WorkspaceGitDiffFileEntry[];
  readonly totalAddedLines: number;
  readonly totalRemovedLines: number;
  readonly truncated?: boolean;
}

// ---------------------------------------------------------------------------
// RPC Request / Response Domain Interfaces
// ---------------------------------------------------------------------------

export interface WorkspaceGitGetStatusInput {
  readonly scope: WorkspaceScope;
  readonly ownerId: LayerId;
  readonly limit?: number;
}

export interface WorkspaceGitInitInput {
  readonly scope: WorkspaceScope;
  readonly ownerId: LayerId;
  readonly initialBranch?: string;
  readonly message?: string;
}

export interface WorkspaceGitInitOutput {
  readonly status: WorkspaceGitStatusSnapshot;
}

export interface WorkspaceGitCommitInput {
  readonly scope: WorkspaceScope;
  readonly ownerId: LayerId;
  readonly message: string;
}

export interface WorkspaceGitCommitOutput {
  readonly committed: boolean;
  readonly commitSha?: string;
  readonly status: WorkspaceGitStatusSnapshot;
}

export interface WorkspaceGitGetDiffInput {
  readonly scope: WorkspaceScope;
  readonly ownerId: LayerId;
  readonly target: WorkspaceGitDiffTarget;
}

export interface WorkspaceGitRestoreInput {
  readonly scope: WorkspaceScope;
  readonly ownerId: LayerId;
  readonly targetSha: string;
  readonly message?: string;
}

export interface WorkspaceGitRestoreOutput {
  readonly restored: boolean;
  readonly preRestoreCommitSha?: string;
  readonly restoreCommitSha?: string;
  readonly status: WorkspaceGitStatusSnapshot;
  readonly workspaceSnapshot: WorkspaceUnitSnapshot;
  readonly workspaceRevision: number;
}

export interface WorkspaceGitDiscardChangesInput {
  readonly scope: WorkspaceScope;
  readonly ownerId: LayerId;
}

export interface WorkspaceGitDiscardChangesOutput {
  readonly discarded: boolean;
  readonly status: WorkspaceGitStatusSnapshot;
  readonly workspaceSnapshot: WorkspaceUnitSnapshot;
  readonly workspaceRevision: number;
}

export interface WorkspaceGitCheckoutBranchInput {
  readonly scope: WorkspaceScope;
  readonly ownerId: LayerId;
  readonly branch: string;
  readonly create?: boolean;
}

export interface WorkspaceGitCheckoutBranchOutput {
  readonly preSwitchCommitSha?: string;
  readonly status: WorkspaceGitStatusSnapshot;
  readonly workspaceSnapshot: WorkspaceUnitSnapshot;
  readonly workspaceRevision: number;
}

export interface WorkspaceGitSetRemoteInput {
  readonly scope: WorkspaceScope;
  readonly ownerId: LayerId;
  readonly name?: string;
  readonly url: string | null;
}

export interface WorkspaceGitSetRemoteOutput {
  readonly status: WorkspaceGitStatusSnapshot;
}

export interface WorkspaceGitPullInput {
  readonly scope: WorkspaceScope;
  readonly ownerId: LayerId;
  readonly remote?: string;
  readonly branch?: string;
}

export interface WorkspaceGitPullOutput {
  readonly status: WorkspaceGitStatusSnapshot;
  readonly workspaceSnapshot: WorkspaceUnitSnapshot;
  readonly workspaceRevision: number;
}

export interface WorkspaceGitPushInput {
  readonly scope: WorkspaceScope;
  readonly ownerId: LayerId;
  readonly remote?: string;
  readonly branch?: string;
}

export interface WorkspaceGitPushOutput {
  readonly status: WorkspaceGitStatusSnapshot;
}

// ---------------------------------------------------------------------------
// Studio Agent Automatic Pre-Mutation & Post-Turn Git Snapshot Contracts
// ---------------------------------------------------------------------------

export interface PrepareStudioTurnGitGuardInput {
  readonly scope: WorkspaceScope;
  readonly ownerId: LayerId;
  readonly sessionId: SessionId;
  readonly turn: number;
}

export interface PrepareStudioTurnGitGuardOutput {
  readonly tracked: boolean;
  readonly preTurnBaseSha: string | null;
  readonly guardCommitSha?: string;
}

export interface FinalizeStudioTurnGitSnapshotInput {
  readonly scope: WorkspaceScope;
  readonly ownerId: LayerId;
  readonly sessionId: SessionId;
  readonly turn: number;
  readonly promptSummary?: string;
  readonly preTurnBaseSha: string | null;
}

export interface FinalizeStudioTurnGitSnapshotOutput {
  readonly committed: boolean;
  readonly commitSha?: string;
}

// ---------------------------------------------------------------------------
// Canonical Zod Schemas
// ---------------------------------------------------------------------------

const gitCommitShaSchema = z
  .string()
  .trim()
  .regex(GIT_COMMIT_SHA_PATTERN, 'Expected a 4-to-40 character hexadecimal Git commit SHA');

export const workspaceGitSnapshotKindSchema: z.ZodType<WorkspaceGitSnapshotKind> = z.enum(
  WORKSPACE_GIT_SNAPSHOT_KINDS,
);

export const workspaceGitFileStatusSchema: z.ZodType<WorkspaceGitFileStatus> = z.enum(
  WORKSPACE_GIT_FILE_STATUSES,
);

export const workspaceGitFileChangeSchema: z.ZodType<WorkspaceGitFileChange> = z
  .object({
    path: z.string().min(1),
    oldPath: z.string().min(1).optional(),
    status: workspaceGitFileStatusSchema,
  })
  .transform(
    (raw): WorkspaceGitFileChange => ({
      path: raw.path,
      ...(raw.oldPath !== undefined ? { oldPath: raw.oldPath } : {}),
      status: raw.status,
    }),
  );

export const workspaceGitCommitSummarySchema: z.ZodType<WorkspaceGitCommitSummary> = z
  .object({
    sha: z.string().min(1),
    shortSha: z.string().min(1),
    subject: z.string(),
    authorName: z.string(),
    committedAtMs: z.number().int().nonnegative(),
    snapshotKind: workspaceGitSnapshotKindSchema,
    studioSessionId: sessionIdSchema.optional(),
    studioTurn: z.number().int().nonnegative().optional(),
    preTurnBaseSha: z.string().min(1).optional(),
    restoredFromSha: z.string().min(1).optional(),
  })
  .transform(
    (raw): WorkspaceGitCommitSummary => ({
      sha: raw.sha,
      shortSha: raw.shortSha,
      subject: raw.subject,
      authorName: raw.authorName,
      committedAtMs: raw.committedAtMs,
      snapshotKind: raw.snapshotKind,
      ...(raw.studioSessionId !== undefined ? { studioSessionId: raw.studioSessionId } : {}),
      ...(raw.studioTurn !== undefined ? { studioTurn: raw.studioTurn } : {}),
      ...(raw.preTurnBaseSha !== undefined ? { preTurnBaseSha: raw.preTurnBaseSha } : {}),
      ...(raw.restoredFromSha !== undefined ? { restoredFromSha: raw.restoredFromSha } : {}),
    }),
  );

export const workspaceGitBranchInfoSchema: z.ZodType<WorkspaceGitBranchInfo> = z
  .object({
    name: z.string().min(1),
    current: z.boolean(),
    upstream: z.string().min(1).optional(),
  })
  .transform(
    (raw): WorkspaceGitBranchInfo => ({
      name: raw.name,
      current: raw.current,
      ...(raw.upstream !== undefined ? { upstream: raw.upstream } : {}),
    }),
  );

export const workspaceGitRemoteInfoSchema: z.ZodType<WorkspaceGitRemoteInfo> = z.object({
  name: z.string().min(1),
  fetchUrl: z.string().min(1),
  pushUrl: z.string().min(1),
});

export const workspaceGitStatusSnapshotSchema: z.ZodType<WorkspaceGitStatusSnapshot> =
  z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('git-unavailable'),
      scope: workspaceScopeSchema,
      ownerId: layerIdSchema,
      unitDir: z.string().min(1),
      reason: z.string().min(1),
    }),
    z.object({
      kind: z.literal('uninitialized'),
      scope: workspaceScopeSchema,
      ownerId: layerIdSchema,
      unitDir: z.string().min(1),
      gitVersion: z.string().min(1),
    }),
    z.object({
      kind: z.literal('ready'),
      scope: workspaceScopeSchema,
      ownerId: layerIdSchema,
      unitDir: z.string().min(1),
      gitVersion: z.string().min(1),
      headSha: z.string().min(1).nullable(),
      currentBranch: z.string().min(1).nullable(),
      detached: z.boolean(),
      aheadCount: z.number().int().nonnegative(),
      behindCount: z.number().int().nonnegative(),
      dirty: z.boolean(),
      changes: z.array(workspaceGitFileChangeSchema),
      branches: z.array(workspaceGitBranchInfoSchema),
      remotes: z.array(workspaceGitRemoteInfoSchema),
      recentCommits: z.array(workspaceGitCommitSummarySchema),
    }),
  ]);

export const workspaceGitDiffTargetSchema: z.ZodType<WorkspaceGitDiffTarget> = z.discriminatedUnion(
  'kind',
  [
    z.object({
      kind: z.literal('working-tree'),
    }),
    z.object({
      kind: z.literal('commit'),
      sha: gitCommitShaSchema,
    }),
  ],
);

export const workspaceGitDiffFileEntrySchema: z.ZodType<WorkspaceGitDiffFileEntry> = z
  .object({
    path: z.string().min(1),
    oldPath: z.string().min(1).optional(),
    status: workspaceGitFileStatusSchema,
    isBinary: z.boolean(),
    addedLines: z.number().int().nonnegative(),
    removedLines: z.number().int().nonnegative(),
    patch: z.string(),
    truncated: z.boolean().optional(),
  })
  .transform(
    (raw): WorkspaceGitDiffFileEntry => ({
      path: raw.path,
      ...(raw.oldPath !== undefined ? { oldPath: raw.oldPath } : {}),
      status: raw.status,
      isBinary: raw.isBinary,
      addedLines: raw.addedLines,
      removedLines: raw.removedLines,
      patch: raw.patch,
      ...(raw.truncated !== undefined ? { truncated: raw.truncated } : {}),
    }),
  );

export const workspaceGitDiffSnapshotSchema: z.ZodType<WorkspaceGitDiffSnapshot> = z
  .object({
    scope: workspaceScopeSchema,
    ownerId: layerIdSchema,
    target: workspaceGitDiffTargetSchema,
    files: z.array(workspaceGitDiffFileEntrySchema),
    totalAddedLines: z.number().int().nonnegative(),
    totalRemovedLines: z.number().int().nonnegative(),
    truncated: z.boolean().optional(),
  })
  .transform(
    (raw): WorkspaceGitDiffSnapshot => ({
      scope: raw.scope,
      ownerId: raw.ownerId,
      target: raw.target,
      files: raw.files,
      totalAddedLines: raw.totalAddedLines,
      totalRemovedLines: raw.totalRemovedLines,
      ...(raw.truncated !== undefined ? { truncated: raw.truncated } : {}),
    }),
  );

export const workspaceGitGetStatusRequestSchema = z
  .object({
    scope: workspaceScopeSchema,
    ownerId: layerIdSchema,
    limit: z
      .number()
      .int()
      .min(MIN_WORKSPACE_GIT_LOG_LIMIT)
      .max(MAX_WORKSPACE_GIT_LOG_LIMIT)
      .optional(),
  })
  .transform(
    (raw): WorkspaceGitGetStatusInput => ({
      scope: raw.scope,
      ownerId: raw.ownerId,
      ...(raw.limit !== undefined ? { limit: raw.limit } : {}),
    }),
  );

export const workspaceGitInitRequestSchema = z
  .object({
    scope: workspaceScopeSchema,
    ownerId: layerIdSchema,
    initialBranch: z.string().trim().min(1).max(128).optional(),
    message: z.string().trim().min(1).max(2000).optional(),
  })
  .transform(
    (raw): WorkspaceGitInitInput => ({
      scope: raw.scope,
      ownerId: raw.ownerId,
      ...(raw.initialBranch !== undefined ? { initialBranch: raw.initialBranch } : {}),
      ...(raw.message !== undefined ? { message: raw.message } : {}),
    }),
  );

export const workspaceGitInitResponseSchema: z.ZodType<WorkspaceGitInitOutput> = z.object({
  status: workspaceGitStatusSnapshotSchema,
});

export const workspaceGitCommitRequestSchema = z.object({
  scope: workspaceScopeSchema,
  ownerId: layerIdSchema,
  message: z.string().trim().min(1).max(2000),
});

export const workspaceGitCommitResponseSchema: z.ZodType<WorkspaceGitCommitOutput> = z
  .object({
    committed: z.boolean(),
    commitSha: z.string().min(1).optional(),
    status: workspaceGitStatusSnapshotSchema,
  })
  .transform(
    (raw): WorkspaceGitCommitOutput => ({
      committed: raw.committed,
      ...(raw.commitSha !== undefined ? { commitSha: raw.commitSha } : {}),
      status: raw.status,
    }),
  );

export const workspaceGitGetDiffRequestSchema = z.object({
  scope: workspaceScopeSchema,
  ownerId: layerIdSchema,
  target: workspaceGitDiffTargetSchema,
});

export const workspaceGitRestoreRequestSchema = z
  .object({
    scope: workspaceScopeSchema,
    ownerId: layerIdSchema,
    targetSha: gitCommitShaSchema,
    message: z.string().trim().min(1).max(2000).optional(),
  })
  .transform(
    (raw): WorkspaceGitRestoreInput => ({
      scope: raw.scope,
      ownerId: raw.ownerId,
      targetSha: raw.targetSha,
      ...(raw.message !== undefined ? { message: raw.message } : {}),
    }),
  );

export const workspaceGitRestoreResponseSchema: z.ZodType<WorkspaceGitRestoreOutput> = z
  .object({
    restored: z.boolean(),
    preRestoreCommitSha: z.string().min(1).optional(),
    restoreCommitSha: z.string().min(1).optional(),
    status: workspaceGitStatusSnapshotSchema,
    workspaceSnapshot: workspaceUnitSnapshotSchema,
    workspaceRevision: z.number().int().nonnegative(),
  })
  .transform(
    (raw): WorkspaceGitRestoreOutput => ({
      restored: raw.restored,
      ...(raw.preRestoreCommitSha !== undefined
        ? { preRestoreCommitSha: raw.preRestoreCommitSha }
        : {}),
      ...(raw.restoreCommitSha !== undefined ? { restoreCommitSha: raw.restoreCommitSha } : {}),
      status: raw.status,
      workspaceSnapshot: raw.workspaceSnapshot,
      workspaceRevision: raw.workspaceRevision,
    }),
  );

export const workspaceGitDiscardChangesRequestSchema = z.object({
  scope: workspaceScopeSchema,
  ownerId: layerIdSchema,
});

export const workspaceGitDiscardChangesResponseSchema: z.ZodType<WorkspaceGitDiscardChangesOutput> =
  z.object({
    discarded: z.boolean(),
    status: workspaceGitStatusSnapshotSchema,
    workspaceSnapshot: workspaceUnitSnapshotSchema,
    workspaceRevision: z.number().int().nonnegative(),
  });

export const workspaceGitCheckoutBranchRequestSchema = z
  .object({
    scope: workspaceScopeSchema,
    ownerId: layerIdSchema,
    branch: z.string().trim().min(1).max(128),
    create: z.boolean().optional(),
  })
  .transform(
    (raw): WorkspaceGitCheckoutBranchInput => ({
      scope: raw.scope,
      ownerId: raw.ownerId,
      branch: raw.branch,
      ...(raw.create !== undefined ? { create: raw.create } : {}),
    }),
  );

export const workspaceGitCheckoutBranchResponseSchema: z.ZodType<WorkspaceGitCheckoutBranchOutput> =
  z
    .object({
      preSwitchCommitSha: z.string().min(1).optional(),
      status: workspaceGitStatusSnapshotSchema,
      workspaceSnapshot: workspaceUnitSnapshotSchema,
      workspaceRevision: z.number().int().nonnegative(),
    })
    .transform(
      (raw): WorkspaceGitCheckoutBranchOutput => ({
        ...(raw.preSwitchCommitSha !== undefined
          ? { preSwitchCommitSha: raw.preSwitchCommitSha }
          : {}),
        status: raw.status,
        workspaceSnapshot: raw.workspaceSnapshot,
        workspaceRevision: raw.workspaceRevision,
      }),
    );

export const workspaceGitSetRemoteRequestSchema = z
  .object({
    scope: workspaceScopeSchema,
    ownerId: layerIdSchema,
    name: z.string().trim().min(1).max(64).optional(),
    url: z.string().trim().max(1024).nullable(),
  })
  .transform(
    (raw): WorkspaceGitSetRemoteInput => ({
      scope: raw.scope,
      ownerId: raw.ownerId,
      ...(raw.name !== undefined ? { name: raw.name } : {}),
      url: raw.url,
    }),
  );

export const workspaceGitSetRemoteResponseSchema: z.ZodType<WorkspaceGitSetRemoteOutput> = z.object(
  {
    status: workspaceGitStatusSnapshotSchema,
  },
);

export const workspaceGitPullRequestSchema = z
  .object({
    scope: workspaceScopeSchema,
    ownerId: layerIdSchema,
    remote: z.string().trim().min(1).max(64).optional(),
    branch: z.string().trim().min(1).max(128).optional(),
  })
  .transform(
    (raw): WorkspaceGitPullInput => ({
      scope: raw.scope,
      ownerId: raw.ownerId,
      ...(raw.remote !== undefined ? { remote: raw.remote } : {}),
      ...(raw.branch !== undefined ? { branch: raw.branch } : {}),
    }),
  );

export const workspaceGitPullResponseSchema: z.ZodType<WorkspaceGitPullOutput> = z.object({
  status: workspaceGitStatusSnapshotSchema,
  workspaceSnapshot: workspaceUnitSnapshotSchema,
  workspaceRevision: z.number().int().nonnegative(),
});

export const workspaceGitPushRequestSchema = z
  .object({
    scope: workspaceScopeSchema,
    ownerId: layerIdSchema,
    remote: z.string().trim().min(1).max(64).optional(),
    branch: z.string().trim().min(1).max(128).optional(),
  })
  .transform(
    (raw): WorkspaceGitPushInput => ({
      scope: raw.scope,
      ownerId: raw.ownerId,
      ...(raw.remote !== undefined ? { remote: raw.remote } : {}),
      ...(raw.branch !== undefined ? { branch: raw.branch } : {}),
    }),
  );

export const workspaceGitPushResponseSchema: z.ZodType<WorkspaceGitPushOutput> = z.object({
  status: workspaceGitStatusSnapshotSchema,
});
