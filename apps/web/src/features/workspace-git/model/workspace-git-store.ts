import {
  DEFAULT_WORKSPACE_GIT_REMOTE_NAME,
  type LayerId,
  type VirtualismRpcResponse,
  type WorkspaceGitDiffSnapshot,
  type WorkspaceGitDiffTarget,
  type WorkspaceGitStatusSnapshot,
  type WorkspaceScope,
  type WorkspaceUnitSnapshot,
} from '@virtualism/shared';
import type { TavernRpcClient, VirtualismRpcCallResult } from '../../../shared/rpc-client.ts';
import { createObservableStore, type ObservableSnapshot } from '../../../shared/store.ts';

export interface WorkspaceGitTarget {
  readonly scope: WorkspaceScope;
  readonly ownerId: LayerId;
}

export interface WorkspaceFilesRestoredPayload {
  readonly scope: WorkspaceScope;
  readonly ownerId: LayerId;
  readonly snapshot: WorkspaceUnitSnapshot;
  readonly workspaceRevision: number;
}

export type WorkspaceGitBusyAction =
  | 'idle'
  | 'init'
  | 'commit'
  | 'restore'
  | 'discard'
  | 'branch'
  | 'remote'
  | 'pull'
  | 'push';

export type WorkspaceGitMutationPhase = 'init' | 'commit' | 'restore' | 'checkoutBranch' | 'pull';

export type WorkspaceGitDiffViewState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'loading'; readonly target: WorkspaceGitDiffTarget }
  | {
      readonly kind: 'ready';
      readonly target: WorkspaceGitDiffTarget;
      readonly diff: WorkspaceGitDiffSnapshot;
    }
  | {
      readonly kind: 'error';
      readonly target: WorkspaceGitDiffTarget;
      readonly message: string;
    };

export type WorkspaceGitNotice =
  | { readonly kind: 'initialized' }
  | { readonly kind: 'committed'; readonly shortSha?: string }
  | { readonly kind: 'nothing-to-commit' }
  | { readonly kind: 'restored'; readonly targetSha: string }
  | { readonly kind: 'discarded' }
  | { readonly kind: 'branch-switched'; readonly branch: string; readonly created: boolean }
  | { readonly kind: 'remote-saved' }
  | { readonly kind: 'remote-cleared' }
  | { readonly kind: 'pulled' }
  | { readonly kind: 'pushed' };

export interface WorkspaceGitStoreSnapshot {
  readonly target: WorkspaceGitTarget | null;
  readonly status: WorkspaceGitStatusSnapshot | null;
  readonly loadingStatus: boolean;
  readonly diffView: WorkspaceGitDiffViewState;
  readonly busyAction: WorkspaceGitBusyAction;
  readonly actionError: string | null;
  readonly notice: WorkspaceGitNotice | null;
}

export interface WorkspaceGitStoreDeps {
  readonly rpc: Pick<TavernRpcClient, 'call'>;
  /**
   * Optional hook invoked before mutating Git operations (`init`, `commit`, `restore`,
   * `checkoutBranch`, `pull`) so the host Studio workbench can flush in-memory auto-saves to disk.
   */
  readonly beforeGitMutation?: (action: WorkspaceGitMutationPhase) => Promise<void> | void;
  /**
   * Invoked whenever `restore`, `discardChanges`, `checkoutBranch`, or `pull` mutates workspace
   * files on disk so the Studio workbench can hot-reload compiled layers, open files, and assets.
   */
  readonly onWorkspaceFilesRestored?: (payload: Readonly<WorkspaceFilesRestoredPayload>) => void;
}

export interface WorkspaceGitInitOptions {
  readonly initialBranch?: string;
  readonly message?: string;
  readonly signal?: AbortSignal;
}

export interface WorkspaceGitRestoreOptions {
  readonly message?: string;
  readonly signal?: AbortSignal;
}

export interface WorkspaceGitCheckoutBranchOptions {
  readonly create?: boolean;
  readonly signal?: AbortSignal;
}

export interface WorkspaceGitSaveRemoteOptions {
  readonly name?: string;
  readonly signal?: AbortSignal;
}

export interface WorkspaceGitSyncRemoteOptions {
  readonly remote?: string;
  readonly branch?: string;
  readonly signal?: AbortSignal;
}

export interface WorkspaceGitStore extends ObservableSnapshot<WorkspaceGitStoreSnapshot> {
  syncTargetUnit(target: Readonly<WorkspaceGitTarget> | null, signal?: AbortSignal): Promise<void>;
  refreshStatus(signal?: AbortSignal): Promise<boolean>;
  initRepo(options?: Readonly<WorkspaceGitInitOptions>): Promise<boolean>;
  commitSnapshot(message: string, signal?: AbortSignal): Promise<boolean>;
  inspectWorkingDiff(signal?: AbortSignal): Promise<boolean>;
  inspectCommitDiff(sha: string, signal?: AbortSignal): Promise<boolean>;
  closeDiff(): void;
  restoreToCommit(
    targetSha: string,
    options?: Readonly<WorkspaceGitRestoreOptions>,
  ): Promise<boolean>;
  discardWorkingChanges(signal?: AbortSignal): Promise<boolean>;
  switchOrCreateBranch(
    branch: string,
    options?: Readonly<WorkspaceGitCheckoutBranchOptions>,
  ): Promise<boolean>;
  saveRemoteUrl(
    url: string | null,
    options?: Readonly<WorkspaceGitSaveRemoteOptions>,
  ): Promise<boolean>;
  pullRemote(options?: Readonly<WorkspaceGitSyncRemoteOptions>): Promise<boolean>;
  pushRemote(options?: Readonly<WorkspaceGitSyncRemoteOptions>): Promise<boolean>;
  clearFeedback(): void;
  dispose(): void;
}

function sameTarget(
  a: Readonly<WorkspaceGitTarget> | null,
  b: Readonly<WorkspaceGitTarget> | null,
): boolean {
  if (a === null || b === null) {
    return a === b;
  }
  return a.scope === b.scope && a.ownerId === b.ownerId;
}

function formatThrownError(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/**
 * React-free observable store coordinating per-unit Git status, diff inspection,
 * snapshot commits, safe restores, branch switching, and remote sync over `/virtualism` RPC.
 */
export function createWorkspaceGitStore(deps: Readonly<WorkspaceGitStoreDeps>): WorkspaceGitStore {
  const observable = createObservableStore<WorkspaceGitStoreSnapshot>({
    target: null,
    status: null,
    loadingStatus: false,
    diffView: { kind: 'idle' },
    busyAction: 'idle',
    actionError: null,
    notice: null,
  });

  let disposed = false;
  let statusSeq = 0;
  let diffSeq = 0;

  const isStillCurrent = (target: Readonly<WorkspaceGitTarget>, signal?: AbortSignal): boolean => {
    if (disposed || signal?.aborted === true) {
      return false;
    }
    return sameTarget(observable.getSnapshot().target, target);
  };

  const fetchStatusSilent = async (
    target: Readonly<WorkspaceGitTarget>,
    signal?: AbortSignal,
  ): Promise<boolean> => {
    statusSeq += 1;
    const mySeq = statusSeq;

    observable.update((prev) => (prev.loadingStatus ? prev : { ...prev, loadingStatus: true }));

    let res: VirtualismRpcCallResult<VirtualismRpcResponse<'workspaceGit/getStatus'>>;
    try {
      res = await deps.rpc.call(
        'workspaceGit/getStatus',
        {
          scope: target.scope,
          ownerId: target.ownerId,
        },
        signal,
      );
    } catch {
      // Degrade cleanly when legacy test mocks omit workspaceGit/getStatus without noisy errors.
      if (!disposed && mySeq === statusSeq && sameTarget(observable.getSnapshot().target, target)) {
        observable.update((prev) => ({
          ...prev,
          loadingStatus: false,
        }));
      }
      return false;
    }

    if (
      disposed ||
      signal?.aborted === true ||
      mySeq !== statusSeq ||
      !sameTarget(observable.getSnapshot().target, target)
    ) {
      return false;
    }

    if (!res.ok) {
      observable.update((prev) => ({
        ...prev,
        loadingStatus: false,
      }));
      return false;
    }

    observable.update((prev) => ({
      ...prev,
      status: res.value,
      loadingStatus: false,
    }));
    return true;
  };

  const inspectDiffInternal = async (
    diffTarget: WorkspaceGitDiffTarget,
    signal?: AbortSignal,
  ): Promise<boolean> => {
    const target = observable.getSnapshot().target;
    if (target === null) {
      return false;
    }

    diffSeq += 1;
    const mySeq = diffSeq;

    observable.update((prev) => ({
      ...prev,
      diffView: { kind: 'loading', target: diffTarget },
    }));

    let res: VirtualismRpcCallResult<VirtualismRpcResponse<'workspaceGit/getDiff'>>;
    try {
      res = await deps.rpc.call(
        'workspaceGit/getDiff',
        {
          scope: target.scope,
          ownerId: target.ownerId,
          target: diffTarget,
        },
        signal,
      );
    } catch (cause: unknown) {
      if (!isStillCurrent(target, signal) || mySeq !== diffSeq) {
        return false;
      }
      observable.update((prev) => ({
        ...prev,
        diffView: {
          kind: 'error',
          target: diffTarget,
          message: formatThrownError(cause),
        },
      }));
      return false;
    }

    if (!isStillCurrent(target, signal) || mySeq !== diffSeq) {
      return false;
    }

    if (!res.ok) {
      observable.update((prev) => ({
        ...prev,
        diffView: {
          kind: 'error',
          target: diffTarget,
          message: res.error.message,
        },
      }));
      return false;
    }

    observable.update((prev) => ({
      ...prev,
      diffView: {
        kind: 'ready',
        target: diffTarget,
        diff: res.value,
      },
    }));
    return true;
  };

  const beginAction = (
    action: Exclude<WorkspaceGitBusyAction, 'idle'>,
  ): WorkspaceGitTarget | null => {
    const snap = observable.getSnapshot();
    if (snap.target === null || snap.busyAction !== 'idle') {
      return null;
    }
    observable.update((prev) => ({
      ...prev,
      busyAction: action,
      actionError: null,
      notice: null,
    }));
    return snap.target;
  };

  const failAction = (target: Readonly<WorkspaceGitTarget>, message: string): false => {
    if (!disposed && sameTarget(observable.getSnapshot().target, target)) {
      observable.update((prev) => ({
        ...prev,
        busyAction: 'idle',
        actionError: message,
      }));
    } else if (!disposed) {
      observable.update((prev) =>
        prev.busyAction === 'idle' ? prev : { ...prev, busyAction: 'idle' },
      );
    }
    return false;
  };

  const clearBusyIfAborted = (): false => {
    if (!disposed) {
      observable.update((prev) =>
        prev.busyAction === 'idle' ? prev : { ...prev, busyAction: 'idle' },
      );
    }
    return false;
  };

  const runBeforeMutation = async (
    action: WorkspaceGitMutationPhase,
    target: Readonly<WorkspaceGitTarget>,
    signal?: AbortSignal,
  ): Promise<boolean> => {
    if (deps.beforeGitMutation === undefined) {
      return true;
    }
    try {
      await deps.beforeGitMutation(action);
      return isStillCurrent(target, signal);
    } catch (cause: unknown) {
      failAction(target, formatThrownError(cause));
      return false;
    }
  };

  return {
    getSnapshot: observable.getSnapshot,
    subscribe: observable.subscribe,

    async syncTargetUnit(target, signal): Promise<void> {
      const current = observable.getSnapshot();
      if (sameTarget(current.target, target)) {
        return;
      }

      statusSeq += 1;
      diffSeq += 1;

      if (target === null) {
        observable.set({
          target: null,
          status: null,
          loadingStatus: false,
          diffView: { kind: 'idle' },
          busyAction: 'idle',
          actionError: null,
          notice: null,
        });
        return;
      }

      const nextTarget: WorkspaceGitTarget = {
        scope: target.scope,
        ownerId: target.ownerId,
      };
      observable.set({
        target: nextTarget,
        status: null,
        loadingStatus: true,
        diffView: { kind: 'idle' },
        busyAction: 'idle',
        actionError: null,
        notice: null,
      });

      await fetchStatusSilent(nextTarget, signal);
    },

    async refreshStatus(signal): Promise<boolean> {
      const target = observable.getSnapshot().target;
      if (target === null) {
        return false;
      }
      return fetchStatusSilent(target, signal);
    },

    async initRepo(options): Promise<boolean> {
      const target = beginAction('init');
      if (target === null) {
        return false;
      }
      if (!(await runBeforeMutation('init', target, options?.signal))) {
        return clearBusyIfAborted();
      }

      let res: VirtualismRpcCallResult<VirtualismRpcResponse<'workspaceGit/init'>>;
      try {
        res = await deps.rpc.call(
          'workspaceGit/init',
          {
            scope: target.scope,
            ownerId: target.ownerId,
            ...(options?.initialBranch !== undefined
              ? { initialBranch: options.initialBranch }
              : {}),
            ...(options?.message !== undefined ? { message: options.message } : {}),
          },
          options?.signal,
        );
      } catch (cause: unknown) {
        return failAction(target, formatThrownError(cause));
      }

      if (!isStillCurrent(target, options?.signal)) {
        return clearBusyIfAborted();
      }
      if (!res.ok) {
        return failAction(target, res.error.message);
      }

      statusSeq += 1;
      observable.update((prev) => ({
        ...prev,
        status: res.value.status,
        loadingStatus: false,
        diffView: { kind: 'idle' },
        busyAction: 'idle',
        actionError: null,
        notice: { kind: 'initialized' },
      }));
      return true;
    },

    async commitSnapshot(message, signal): Promise<boolean> {
      const trimmed = message.trim();
      if (trimmed.length === 0) {
        return false;
      }
      const target = beginAction('commit');
      if (target === null) {
        return false;
      }
      if (!(await runBeforeMutation('commit', target, signal))) {
        return clearBusyIfAborted();
      }

      let res: VirtualismRpcCallResult<VirtualismRpcResponse<'workspaceGit/commit'>>;
      try {
        res = await deps.rpc.call(
          'workspaceGit/commit',
          {
            scope: target.scope,
            ownerId: target.ownerId,
            message: trimmed,
          },
          signal,
        );
      } catch (cause: unknown) {
        return failAction(target, formatThrownError(cause));
      }

      if (!isStillCurrent(target, signal)) {
        return clearBusyIfAborted();
      }
      if (!res.ok) {
        return failAction(target, res.error.message);
      }

      statusSeq += 1;
      const shortSha =
        res.value.commitSha !== undefined ? res.value.commitSha.slice(0, 7) : undefined;
      observable.update((prev) => ({
        ...prev,
        status: res.value.status,
        loadingStatus: false,
        diffView:
          prev.diffView.kind !== 'idle' && prev.diffView.target.kind === 'working-tree'
            ? { kind: 'idle' }
            : prev.diffView,
        busyAction: 'idle',
        actionError: null,
        notice: res.value.committed
          ? {
              kind: 'committed',
              ...(shortSha !== undefined ? { shortSha } : {}),
            }
          : { kind: 'nothing-to-commit' },
      }));
      return true;
    },

    inspectWorkingDiff(signal): Promise<boolean> {
      return inspectDiffInternal({ kind: 'working-tree' }, signal);
    },

    inspectCommitDiff(sha, signal): Promise<boolean> {
      const trimmed = sha.trim();
      if (trimmed.length === 0) {
        return Promise.resolve(false);
      }
      return inspectDiffInternal({ kind: 'commit', sha: trimmed }, signal);
    },

    closeDiff(): void {
      diffSeq += 1;
      observable.update((prev) =>
        prev.diffView.kind === 'idle' ? prev : { ...prev, diffView: { kind: 'idle' } },
      );
    },

    async restoreToCommit(targetSha, options): Promise<boolean> {
      const trimmedSha = targetSha.trim();
      if (trimmedSha.length === 0) {
        return false;
      }
      const target = beginAction('restore');
      if (target === null) {
        return false;
      }
      if (!(await runBeforeMutation('restore', target, options?.signal))) {
        return clearBusyIfAborted();
      }

      let res: VirtualismRpcCallResult<VirtualismRpcResponse<'workspaceGit/restore'>>;
      try {
        res = await deps.rpc.call(
          'workspaceGit/restore',
          {
            scope: target.scope,
            ownerId: target.ownerId,
            targetSha: trimmedSha,
            ...(options?.message !== undefined ? { message: options.message } : {}),
          },
          options?.signal,
        );
      } catch (cause: unknown) {
        return failAction(target, formatThrownError(cause));
      }

      if (!isStillCurrent(target, options?.signal)) {
        return clearBusyIfAborted();
      }
      if (!res.ok) {
        return failAction(target, res.error.message);
      }

      statusSeq += 1;
      diffSeq += 1;
      observable.update((prev) => ({
        ...prev,
        status: res.value.status,
        loadingStatus: false,
        diffView: { kind: 'idle' },
        busyAction: 'idle',
        actionError: null,
        notice: { kind: 'restored', targetSha: trimmedSha.slice(0, 7) },
      }));

      deps.onWorkspaceFilesRestored?.({
        scope: target.scope,
        ownerId: target.ownerId,
        snapshot: res.value.workspaceSnapshot,
        workspaceRevision: res.value.workspaceRevision,
      });
      return true;
    },

    async discardWorkingChanges(signal): Promise<boolean> {
      const target = beginAction('discard');
      if (target === null) {
        return false;
      }

      let res: VirtualismRpcCallResult<VirtualismRpcResponse<'workspaceGit/discardChanges'>>;
      try {
        res = await deps.rpc.call(
          'workspaceGit/discardChanges',
          {
            scope: target.scope,
            ownerId: target.ownerId,
          },
          signal,
        );
      } catch (cause: unknown) {
        return failAction(target, formatThrownError(cause));
      }

      if (!isStillCurrent(target, signal)) {
        return clearBusyIfAborted();
      }
      if (!res.ok) {
        return failAction(target, res.error.message);
      }

      statusSeq += 1;
      diffSeq += 1;
      observable.update((prev) => ({
        ...prev,
        status: res.value.status,
        loadingStatus: false,
        diffView: { kind: 'idle' },
        busyAction: 'idle',
        actionError: null,
        notice: { kind: 'discarded' },
      }));

      deps.onWorkspaceFilesRestored?.({
        scope: target.scope,
        ownerId: target.ownerId,
        snapshot: res.value.workspaceSnapshot,
        workspaceRevision: res.value.workspaceRevision,
      });
      return true;
    },

    async switchOrCreateBranch(branch, options): Promise<boolean> {
      const trimmedBranch = branch.trim();
      if (trimmedBranch.length === 0) {
        return false;
      }
      const target = beginAction('branch');
      if (target === null) {
        return false;
      }
      if (!(await runBeforeMutation('checkoutBranch', target, options?.signal))) {
        return clearBusyIfAborted();
      }

      const create = options?.create === true;
      let res: VirtualismRpcCallResult<VirtualismRpcResponse<'workspaceGit/checkoutBranch'>>;
      try {
        res = await deps.rpc.call(
          'workspaceGit/checkoutBranch',
          {
            scope: target.scope,
            ownerId: target.ownerId,
            branch: trimmedBranch,
            ...(create ? { create: true } : {}),
          },
          options?.signal,
        );
      } catch (cause: unknown) {
        return failAction(target, formatThrownError(cause));
      }

      if (!isStillCurrent(target, options?.signal)) {
        return clearBusyIfAborted();
      }
      if (!res.ok) {
        return failAction(target, res.error.message);
      }

      statusSeq += 1;
      diffSeq += 1;
      observable.update((prev) => ({
        ...prev,
        status: res.value.status,
        loadingStatus: false,
        diffView: { kind: 'idle' },
        busyAction: 'idle',
        actionError: null,
        notice: { kind: 'branch-switched', branch: trimmedBranch, created: create },
      }));

      deps.onWorkspaceFilesRestored?.({
        scope: target.scope,
        ownerId: target.ownerId,
        snapshot: res.value.workspaceSnapshot,
        workspaceRevision: res.value.workspaceRevision,
      });
      return true;
    },

    async saveRemoteUrl(url, options): Promise<boolean> {
      const target = beginAction('remote');
      if (target === null) {
        return false;
      }

      const normalizedUrl = url === null ? null : url.trim().length > 0 ? url.trim() : null;
      const remoteName = options?.name ?? DEFAULT_WORKSPACE_GIT_REMOTE_NAME;

      let res: VirtualismRpcCallResult<VirtualismRpcResponse<'workspaceGit/setRemote'>>;
      try {
        res = await deps.rpc.call(
          'workspaceGit/setRemote',
          {
            scope: target.scope,
            ownerId: target.ownerId,
            name: remoteName,
            url: normalizedUrl,
          },
          options?.signal,
        );
      } catch (cause: unknown) {
        return failAction(target, formatThrownError(cause));
      }

      if (!isStillCurrent(target, options?.signal)) {
        return clearBusyIfAborted();
      }
      if (!res.ok) {
        return failAction(target, res.error.message);
      }

      statusSeq += 1;
      observable.update((prev) => ({
        ...prev,
        status: res.value.status,
        loadingStatus: false,
        busyAction: 'idle',
        actionError: null,
        notice: normalizedUrl !== null ? { kind: 'remote-saved' } : { kind: 'remote-cleared' },
      }));
      return true;
    },

    async pullRemote(options): Promise<boolean> {
      const target = beginAction('pull');
      if (target === null) {
        return false;
      }
      if (!(await runBeforeMutation('pull', target, options?.signal))) {
        return clearBusyIfAborted();
      }

      let res: VirtualismRpcCallResult<VirtualismRpcResponse<'workspaceGit/pull'>>;
      try {
        res = await deps.rpc.call(
          'workspaceGit/pull',
          {
            scope: target.scope,
            ownerId: target.ownerId,
            ...(options?.remote !== undefined ? { remote: options.remote } : {}),
            ...(options?.branch !== undefined ? { branch: options.branch } : {}),
          },
          options?.signal,
        );
      } catch (cause: unknown) {
        return failAction(target, formatThrownError(cause));
      }

      if (!isStillCurrent(target, options?.signal)) {
        return clearBusyIfAborted();
      }
      if (!res.ok) {
        return failAction(target, res.error.message);
      }

      statusSeq += 1;
      diffSeq += 1;
      observable.update((prev) => ({
        ...prev,
        status: res.value.status,
        loadingStatus: false,
        diffView: { kind: 'idle' },
        busyAction: 'idle',
        actionError: null,
        notice: { kind: 'pulled' },
      }));

      deps.onWorkspaceFilesRestored?.({
        scope: target.scope,
        ownerId: target.ownerId,
        snapshot: res.value.workspaceSnapshot,
        workspaceRevision: res.value.workspaceRevision,
      });
      return true;
    },

    async pushRemote(options): Promise<boolean> {
      const target = beginAction('push');
      if (target === null) {
        return false;
      }

      let res: VirtualismRpcCallResult<VirtualismRpcResponse<'workspaceGit/push'>>;
      try {
        res = await deps.rpc.call(
          'workspaceGit/push',
          {
            scope: target.scope,
            ownerId: target.ownerId,
            ...(options?.remote !== undefined ? { remote: options.remote } : {}),
            ...(options?.branch !== undefined ? { branch: options.branch } : {}),
          },
          options?.signal,
        );
      } catch (cause: unknown) {
        return failAction(target, formatThrownError(cause));
      }

      if (!isStillCurrent(target, options?.signal)) {
        return clearBusyIfAborted();
      }
      if (!res.ok) {
        return failAction(target, res.error.message);
      }

      statusSeq += 1;
      observable.update((prev) => ({
        ...prev,
        status: res.value.status,
        loadingStatus: false,
        busyAction: 'idle',
        actionError: null,
        notice: { kind: 'pushed' },
      }));
      return true;
    },

    clearFeedback(): void {
      observable.update((prev) =>
        prev.actionError === null && prev.notice === null
          ? prev
          : { ...prev, actionError: null, notice: null },
      );
    },

    dispose(): void {
      disposed = true;
      statusSeq += 1;
      diffSeq += 1;
    },
  };
}
