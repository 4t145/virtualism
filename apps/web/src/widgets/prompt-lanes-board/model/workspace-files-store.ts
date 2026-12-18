import {
  type LayerId,
  type PromptLayerDef,
  parseWorkspaceRelPath,
  tryParseWorkspaceRelPath,
  type WorkspaceAssetUri,
  type WorkspaceEntryNode,
  type WorkspaceFileRole,
  type WorkspaceRelPath,
  type WorkspaceScope,
  type WorkspaceUnitSnapshot,
} from '@virtualism/shared';
import { invalidateWorkspaceAssetDataUriCache } from '../../../entities/sandbox-hud.ts';
import type { TavernRpcClient } from '../../../shared/rpc-client.ts';
import { createObservableStore, type ObservableSnapshot } from '../../../shared/store.ts';

export type StudioViewMode = 'agentic' | 'engineering';
export type EngineeringWorkbenchNavMode = 'layers' | 'files';

export function isProtectedManifestPath(relPath: string): boolean {
  return (
    relPath === 'project.yaml' ||
    relPath === 'project.yml' ||
    relPath === 'layer.yaml' ||
    relPath === 'layer.yml'
  );
}

export function isProtectedWorkspaceEntryPath(relPath: string): boolean {
  return isProtectedManifestPath(relPath) || relPath === '.git' || relPath.startsWith('.git/');
}

export type OpenWorkspaceFileState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'loading'; readonly relPath: WorkspaceRelPath }
  | {
      readonly kind: 'text';
      readonly relPath: WorkspaceRelPath;
      readonly role: WorkspaceFileRole;
      readonly mimeType: string;
      readonly sizeBytes: number;
      readonly diskContent: string;
      readonly draftContent: string;
      readonly dirty: boolean;
      readonly saveStatus: 'clean' | 'saving' | 'saved' | 'error';
      readonly saveError?: string;
    }
  | {
      readonly kind: 'binary';
      readonly relPath: WorkspaceRelPath;
      readonly role: WorkspaceFileRole;
      readonly mimeType: string;
      readonly sizeBytes: number;
      readonly assetUri: WorkspaceAssetUri;
    }
  | {
      readonly kind: 'error';
      readonly relPath: WorkspaceRelPath;
      readonly message: string;
    };

export interface WorkspaceFilesSnapshot {
  readonly scope: WorkspaceScope | null;
  readonly ownerId: LayerId | null;
  readonly unitSnapshot: WorkspaceUnitSnapshot | null;
  readonly loadingTree: boolean;
  readonly selectedFilePath: WorkspaceRelPath | null;
  readonly openFile: OpenWorkspaceFileState;
  readonly splitUiPreviewOpen: boolean;
  readonly recentTouchedFiles: readonly string[];
  readonly lastActionError: string | null;
}

export interface WorkspaceFilesStoreDeps {
  readonly rpc: Pick<TavernRpcClient, 'call'>;
  readonly autoSaveDebounceMs?: number;
  readonly onCompiledLayersChanged?: (layers: readonly PromptLayerDef[]) => void;
  readonly onMediaChanged?: () => void;
  readonly onDiskMutated?: () => void;
}

export interface WorkspaceFilesStore extends ObservableSnapshot<WorkspaceFilesSnapshot> {
  syncTargetUnit(
    target: Readonly<{ scope: WorkspaceScope; ownerId: LayerId }> | null,
    signal?: AbortSignal,
  ): Promise<void>;
  refreshTree(signal?: AbortSignal): Promise<void>;
  reconcileRestoredSnapshot(
    snapshot: Readonly<WorkspaceUnitSnapshot>,
    signal?: AbortSignal,
  ): Promise<void>;
  pollRevisionOnce(signal?: AbortSignal): Promise<void>;
  openFile(rawPath: string, signal?: AbortSignal): Promise<boolean>;
  closeFile(): Promise<void>;
  updateDraftContent(nextContent: string): void;
  flushOpenFileSave(signal?: AbortSignal): Promise<boolean>;
  createTextFile(rawPath: string, initialContent?: string, signal?: AbortSignal): Promise<boolean>;
  createFolder(rawPath: string, signal?: AbortSignal): Promise<boolean>;
  uploadBinaryFile(
    rawPath: string,
    bytesBase64: string,
    mimeType?: string,
    signal?: AbortSignal,
  ): Promise<boolean>;
  renameEntry(fromRawPath: string, toRawPath: string, signal?: AbortSignal): Promise<boolean>;
  deleteEntry(rawPath: string, signal?: AbortSignal): Promise<boolean>;
  setSplitUiPreviewOpen(open: boolean): void;
  recordTouchedFile(filePath: string): void;
  clearActionError(): void;
  dispose(): void;
}

const DEFAULT_FILE_AUTOSAVE_MS = 350;
const MAX_RECENT_TOUCHED_FILES = 16;

function hasFilePathInTree(
  nodes: readonly WorkspaceEntryNode[],
  targetPath: WorkspaceRelPath,
): boolean {
  for (const node of nodes) {
    if (node.kind === 'file') {
      if (node.relPath === targetPath) {
        return true;
      }
    } else if (hasFilePathInTree(node.children, targetPath)) {
      return true;
    }
  }
  return false;
}

function normalizeToolOrUserPath(
  rawPath: string,
  activeOwnerId: LayerId | null,
): WorkspaceRelPath | undefined {
  let cleaned = rawPath.trim();
  while (cleaned.startsWith('./')) {
    cleaned = cleaned.slice(2);
  }
  if (cleaned.startsWith('@projects/') || cleaned.startsWith('@modules/')) {
    const isProj = cleaned.startsWith('@projects/');
    const rest = cleaned.slice(isProj ? '@projects/'.length : '@modules/'.length);
    const slashIdx = rest.indexOf('/');
    if (slashIdx < 0) {
      return undefined;
    }
    const prefixOwner = rest.slice(0, slashIdx);
    if (activeOwnerId !== null && prefixOwner !== activeOwnerId) {
      return undefined;
    }
    cleaned = rest.slice(slashIdx + 1);
  }
  return tryParseWorkspaceRelPath(cleaned);
}

/**
 * React-free observable store managing on-disk file trees, active code/media file buffers,
 * debounced disk persistence, and external filesystem revision synchronization.
 */
export function createWorkspaceFilesStore(
  deps: Readonly<WorkspaceFilesStoreDeps>,
): WorkspaceFilesStore {
  const debounceMs = deps.autoSaveDebounceMs ?? DEFAULT_FILE_AUTOSAVE_MS;
  const observable = createObservableStore<WorkspaceFilesSnapshot>({
    scope: null,
    ownerId: null,
    unitSnapshot: null,
    loadingTree: false,
    selectedFilePath: null,
    openFile: { kind: 'idle' },
    splitUiPreviewOpen: true,
    recentTouchedFiles: [],
    lastActionError: null,
  });

  let disposed = false;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let lastKnownWorkspaceRevision: number | null = null;
  let openFileSeq = 0;
  let snapshotSeq = 0;

  const clearSaveTimer = (): void => {
    if (saveTimer !== null) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
  };

  const pushTouchedFile = (prev: readonly string[], filePath: string): readonly string[] => {
    const trimmed = filePath.trim();
    if (trimmed.length === 0 || trimmed === '.') {
      return prev;
    }
    const filtered = prev.filter((item) => item !== trimmed);
    return [trimmed, ...filtered].slice(0, MAX_RECENT_TOUCHED_FILES);
  };

  const applyNewUnitSnapshot = (nextSnap: WorkspaceUnitSnapshot, notifyCompiled: boolean): void => {
    observable.update((prev) => ({
      ...prev,
      unitSnapshot: nextSnap,
      loadingTree: false,
    }));
    if (notifyCompiled && nextSnap.compiledLayers.length > 0) {
      deps.onCompiledLayersChanged?.(nextSnap.compiledLayers);
    }
  };

  const flushOpenFileSave = async (signal?: AbortSignal): Promise<boolean> => {
    clearSaveTimer();
    const snap = observable.getSnapshot();
    if (
      snap.scope === null ||
      snap.ownerId === null ||
      snap.openFile.kind !== 'text' ||
      !snap.openFile.dirty
    ) {
      return true;
    }

    const savingPath = snap.openFile.relPath;
    const contentToSave = snap.openFile.draftContent;
    const targetScope = snap.scope;
    const targetOwnerId = snap.ownerId;

    observable.update((prev) => {
      if (prev.openFile.kind !== 'text' || prev.openFile.relPath !== savingPath) {
        return prev;
      }
      return {
        ...prev,
        openFile: {
          ...prev.openFile,
          saveStatus: 'saving',
        },
      };
    });

    const res = await deps.rpc.call(
      'workspace/writeFile',
      {
        scope: targetScope,
        ownerId: targetOwnerId,
        relPath: savingPath,
        content: contentToSave,
      },
      signal,
    );

    if (disposed || signal?.aborted === true) {
      return false;
    }

    if (!res.ok) {
      observable.update((prev) => {
        if (prev.openFile.kind !== 'text' || prev.openFile.relPath !== savingPath) {
          return prev;
        }
        return {
          ...prev,
          openFile: {
            ...prev.openFile,
            saveStatus: 'error',
            saveError: res.error.message,
          },
        };
      });
      return false;
    }

    snapshotSeq += 1;
    observable.update((prev) => {
      const nextTouched = pushTouchedFile(prev.recentTouchedFiles, savingPath);
      if (prev.openFile.kind !== 'text' || prev.openFile.relPath !== savingPath) {
        return {
          ...prev,
          unitSnapshot: res.value.snapshot,
          recentTouchedFiles: nextTouched,
        };
      }
      const stillMatchesDraft = prev.openFile.draftContent === contentToSave;
      return {
        ...prev,
        unitSnapshot: res.value.snapshot,
        recentTouchedFiles: nextTouched,
        openFile: {
          kind: 'text',
          relPath: prev.openFile.relPath,
          role: prev.openFile.role,
          mimeType: prev.openFile.mimeType,
          sizeBytes: res.value.sizeBytes,
          diskContent: contentToSave,
          draftContent: prev.openFile.draftContent,
          dirty: !stillMatchesDraft,
          saveStatus: stillMatchesDraft ? 'saved' : 'saving',
        },
      };
    });

    if (res.value.snapshot.compiledLayers.length > 0) {
      deps.onCompiledLayersChanged?.(res.value.snapshot.compiledLayers);
    }
    deps.onDiskMutated?.();
    return true;
  };

  const loadOpenFileFromDisk = async (
    scope: WorkspaceScope,
    ownerId: LayerId,
    relPath: WorkspaceRelPath,
    signal?: AbortSignal,
  ): Promise<boolean> => {
    openFileSeq += 1;
    const mySeq = openFileSeq;

    observable.update((prev) => ({
      ...prev,
      selectedFilePath: relPath,
      openFile: { kind: 'loading', relPath },
      lastActionError: null,
    }));

    const res = await deps.rpc.call(
      'workspace/readFile',
      {
        scope,
        ownerId,
        relPath,
      },
      signal,
    );

    if (disposed || signal?.aborted === true || mySeq !== openFileSeq) {
      return false;
    }

    if (!res.ok) {
      observable.update((prev) => ({
        ...prev,
        openFile: {
          kind: 'error',
          relPath,
          message: res.error.message,
        },
      }));
      return false;
    }

    const fileData = res.value;
    if (fileData.kind === 'binary') {
      observable.update((prev) => ({
        ...prev,
        selectedFilePath: relPath,
        openFile: {
          kind: 'binary',
          relPath: fileData.relPath,
          role: fileData.role,
          mimeType: fileData.mimeType,
          sizeBytes: fileData.sizeBytes,
          assetUri: fileData.assetUri,
        },
      }));
      return true;
    }

    observable.update((prev) => ({
      ...prev,
      selectedFilePath: relPath,
      openFile: {
        kind: 'text',
        relPath: fileData.relPath,
        role: fileData.role,
        mimeType: fileData.mimeType,
        sizeBytes: fileData.sizeBytes,
        diskContent: fileData.content,
        draftContent: fileData.content,
        dirty: false,
        saveStatus: 'clean',
      },
    }));
    return true;
  };

  const refreshTreeInternal = async (
    notifyCompiled: boolean,
    reloadCleanOpenFile: boolean,
    signal?: AbortSignal,
  ): Promise<void> => {
    const snap = observable.getSnapshot();
    if (snap.scope === null || snap.ownerId === null) {
      return;
    }
    const targetScope = snap.scope;
    const targetOwnerId = snap.ownerId;
    snapshotSeq += 1;
    const mySnapshotSeq = snapshotSeq;

    const res = await deps.rpc.call(
      'workspace/getSnapshot',
      {
        scope: targetScope,
        ownerId: targetOwnerId,
      },
      signal,
    );

    if (disposed || signal?.aborted === true || mySnapshotSeq !== snapshotSeq) {
      return;
    }

    const current = observable.getSnapshot();
    if (current.scope !== targetScope || current.ownerId !== targetOwnerId) {
      return;
    }

    if (!res.ok) {
      // Degrade quietly when running against in-memory mock RPCs without workspace/* handlers.
      observable.update((prev) => ({
        ...prev,
        loadingTree: false,
      }));
      return;
    }

    lastKnownWorkspaceRevision = res.value.workspaceRevision;
    applyNewUnitSnapshot(res.value.snapshot, notifyCompiled);

    if (
      reloadCleanOpenFile &&
      current.selectedFilePath !== null &&
      !(current.openFile.kind === 'text' && current.openFile.dirty)
    ) {
      if (hasFilePathInTree(res.value.snapshot.tree, current.selectedFilePath)) {
        await loadOpenFileFromDisk(targetScope, targetOwnerId, current.selectedFilePath, signal);
      } else {
        openFileSeq += 1;
        observable.update((prev) => ({
          ...prev,
          selectedFilePath: null,
          openFile: { kind: 'idle' },
        }));
      }
    }
  };

  return {
    getSnapshot: observable.getSnapshot,
    subscribe: observable.subscribe,

    async syncTargetUnit(target, signal): Promise<void> {
      const current = observable.getSnapshot();
      const nextScope = target?.scope ?? null;
      const nextOwner = target?.ownerId ?? null;
      if (current.scope === nextScope && current.ownerId === nextOwner) {
        return;
      }

      await flushOpenFileSave(signal);
      if (disposed || signal?.aborted === true) {
        return;
      }

      openFileSeq += 1;
      snapshotSeq += 1;
      if (target === null) {
        observable.set({
          scope: null,
          ownerId: null,
          unitSnapshot: null,
          loadingTree: false,
          selectedFilePath: null,
          openFile: { kind: 'idle' },
          splitUiPreviewOpen: current.splitUiPreviewOpen,
          recentTouchedFiles: [],
          lastActionError: null,
        });
        return;
      }

      observable.set({
        scope: target.scope,
        ownerId: target.ownerId,
        unitSnapshot: null,
        loadingTree: true,
        selectedFilePath: null,
        openFile: { kind: 'idle' },
        splitUiPreviewOpen: current.splitUiPreviewOpen,
        recentTouchedFiles: [],
        lastActionError: null,
      });

      await refreshTreeInternal(false, false, signal);
    },

    async refreshTree(signal): Promise<void> {
      invalidateWorkspaceAssetDataUriCache();
      await refreshTreeInternal(true, true, signal);
    },

    async reconcileRestoredSnapshot(restoredSnapshot, signal): Promise<void> {
      clearSaveTimer();
      snapshotSeq += 1;
      invalidateWorkspaceAssetDataUriCache();
      const current = observable.getSnapshot();
      if (
        current.scope !== restoredSnapshot.scope ||
        current.ownerId !== restoredSnapshot.ownerId
      ) {
        return;
      }

      const openPath = current.selectedFilePath;
      const openFileStillExists =
        openPath !== null && hasFilePathInTree(restoredSnapshot.tree, openPath);

      observable.update((prev) => ({
        ...prev,
        unitSnapshot: restoredSnapshot,
        loadingTree: false,
        ...(openPath !== null && !openFileStillExists
          ? { selectedFilePath: null, openFile: { kind: 'idle' as const } }
          : {}),
      }));

      if (openPath !== null && !openFileStillExists) {
        openFileSeq += 1;
      } else if (openPath !== null && openFileStillExists) {
        await loadOpenFileFromDisk(
          restoredSnapshot.scope,
          restoredSnapshot.ownerId,
          openPath,
          signal,
        );
      }
    },

    async pollRevisionOnce(signal): Promise<void> {
      const res = await deps.rpc.call('workspace/getRevision', {}, signal);
      if (disposed || signal?.aborted === true || !res.ok) {
        return;
      }
      const nextRev = res.value.workspaceRevision;
      if (lastKnownWorkspaceRevision === null) {
        lastKnownWorkspaceRevision = nextRev;
        return;
      }
      if (nextRev !== lastKnownWorkspaceRevision) {
        lastKnownWorkspaceRevision = nextRev;
        invalidateWorkspaceAssetDataUriCache();
        await refreshTreeInternal(true, true, signal);
        deps.onDiskMutated?.();
      }
    },

    async openFile(rawPath, signal): Promise<boolean> {
      await flushOpenFileSave(signal);
      const current = observable.getSnapshot();
      if (current.scope === null || current.ownerId === null) {
        return false;
      }
      const relPath = normalizeToolOrUserPath(rawPath, current.ownerId);
      if (relPath === undefined) {
        observable.update((prev) => ({
          ...prev,
          lastActionError: rawPath,
        }));
        return false;
      }
      return loadOpenFileFromDisk(current.scope, current.ownerId, relPath, signal);
    },

    async closeFile(): Promise<void> {
      await flushOpenFileSave();
      openFileSeq += 1;
      observable.update((prev) => ({
        ...prev,
        selectedFilePath: null,
        openFile: { kind: 'idle' },
      }));
    },

    updateDraftContent(nextContent): void {
      observable.update((prev) => {
        if (prev.openFile.kind !== 'text') {
          return prev;
        }
        const dirty = nextContent !== prev.openFile.diskContent;
        return {
          ...prev,
          openFile: {
            ...prev.openFile,
            draftContent: nextContent,
            dirty,
            saveStatus: dirty ? 'saving' : 'clean',
          },
        };
      });

      clearSaveTimer();
      saveTimer = setTimeout(() => {
        saveTimer = null;
        void flushOpenFileSave();
      }, debounceMs);
    },

    flushOpenFileSave,

    async createTextFile(rawPath, initialContent = '', signal): Promise<boolean> {
      await flushOpenFileSave(signal);
      const current = observable.getSnapshot();
      if (current.scope === null || current.ownerId === null) {
        return false;
      }
      let relPath: WorkspaceRelPath;
      try {
        relPath = parseWorkspaceRelPath(rawPath.trim().replace(/^\.\//, ''));
      } catch (err: unknown) {
        observable.update((prev) => ({
          ...prev,
          lastActionError: err instanceof Error ? err.message : String(err),
        }));
        return false;
      }

      const res = await deps.rpc.call(
        'workspace/writeFile',
        {
          scope: current.scope,
          ownerId: current.ownerId,
          relPath,
          content: initialContent,
          overwrite: false,
        },
        signal,
      );
      if (disposed || signal?.aborted === true) {
        return false;
      }
      if (!res.ok) {
        observable.update((prev) => ({
          ...prev,
          lastActionError: res.error.message,
        }));
        return false;
      }

      snapshotSeq += 1;
      applyNewUnitSnapshot(res.value.snapshot, true);
      deps.onDiskMutated?.();
      observable.update((prev) => ({
        ...prev,
        recentTouchedFiles: pushTouchedFile(prev.recentTouchedFiles, relPath),
        lastActionError: null,
      }));
      return loadOpenFileFromDisk(current.scope, current.ownerId, relPath, signal);
    },

    async createFolder(rawPath, signal): Promise<boolean> {
      const current = observable.getSnapshot();
      if (current.scope === null || current.ownerId === null) {
        return false;
      }
      let relPath: WorkspaceRelPath;
      try {
        relPath = parseWorkspaceRelPath(rawPath.trim().replace(/^\.\//, '').replace(/\/+$/, ''));
      } catch (err: unknown) {
        observable.update((prev) => ({
          ...prev,
          lastActionError: err instanceof Error ? err.message : String(err),
        }));
        return false;
      }

      const res = await deps.rpc.call(
        'workspace/createDirectory',
        {
          scope: current.scope,
          ownerId: current.ownerId,
          relPath,
        },
        signal,
      );
      if (disposed || signal?.aborted === true) {
        return false;
      }
      if (!res.ok) {
        observable.update((prev) => ({
          ...prev,
          lastActionError: res.error.message,
        }));
        return false;
      }
      snapshotSeq += 1;
      applyNewUnitSnapshot(res.value.snapshot, false);
      deps.onDiskMutated?.();
      observable.update((prev) => ({ ...prev, lastActionError: null }));
      return true;
    },

    async uploadBinaryFile(rawPath, bytesBase64, mimeType, signal): Promise<boolean> {
      const current = observable.getSnapshot();
      if (current.scope === null || current.ownerId === null) {
        return false;
      }
      let relPath: WorkspaceRelPath;
      try {
        relPath = parseWorkspaceRelPath(rawPath.trim().replace(/^\.\//, ''));
      } catch (err: unknown) {
        observable.update((prev) => ({
          ...prev,
          lastActionError: err instanceof Error ? err.message : String(err),
        }));
        return false;
      }

      const res = await deps.rpc.call(
        'workspace/uploadBinary',
        {
          scope: current.scope,
          ownerId: current.ownerId,
          relPath,
          bytesBase64,
          ...(mimeType !== undefined && mimeType.trim().length > 0
            ? { mimeType: mimeType.trim() }
            : {}),
          overwrite: true,
        },
        signal,
      );
      if (disposed || signal?.aborted === true) {
        return false;
      }
      if (!res.ok) {
        observable.update((prev) => ({
          ...prev,
          lastActionError: res.error.message,
        }));
        return false;
      }

      snapshotSeq += 1;
      invalidateWorkspaceAssetDataUriCache();
      applyNewUnitSnapshot(res.value.snapshot, true);
      deps.onMediaChanged?.();
      deps.onDiskMutated?.();
      observable.update((prev) => ({
        ...prev,
        recentTouchedFiles: pushTouchedFile(prev.recentTouchedFiles, relPath),
        lastActionError: null,
      }));
      return loadOpenFileFromDisk(current.scope, current.ownerId, relPath, signal);
    },

    async renameEntry(fromRawPath, toRawPath, signal): Promise<boolean> {
      await flushOpenFileSave(signal);
      const current = observable.getSnapshot();
      if (current.scope === null || current.ownerId === null) {
        return false;
      }
      let fromPath: WorkspaceRelPath;
      let toPath: WorkspaceRelPath;
      try {
        fromPath = parseWorkspaceRelPath(fromRawPath.trim().replace(/^\.\//, ''));
        toPath = parseWorkspaceRelPath(toRawPath.trim().replace(/^\.\//, ''));
      } catch (err: unknown) {
        observable.update((prev) => ({
          ...prev,
          lastActionError: err instanceof Error ? err.message : String(err),
        }));
        return false;
      }

      const res = await deps.rpc.call(
        'workspace/moveEntry',
        {
          scope: current.scope,
          ownerId: current.ownerId,
          fromPath,
          toPath,
          overwrite: false,
        },
        signal,
      );
      if (disposed || signal?.aborted === true) {
        return false;
      }
      if (!res.ok) {
        observable.update((prev) => ({
          ...prev,
          lastActionError: res.error.message,
        }));
        return false;
      }

      snapshotSeq += 1;
      invalidateWorkspaceAssetDataUriCache();
      applyNewUnitSnapshot(res.value.snapshot, true);
      deps.onMediaChanged?.();
      deps.onDiskMutated?.();
      const wasSelected = current.selectedFilePath === fromPath;
      if (wasSelected) {
        await loadOpenFileFromDisk(current.scope, current.ownerId, toPath, signal);
      }
      return true;
    },

    async deleteEntry(rawPath, signal): Promise<boolean> {
      const initial = observable.getSnapshot();
      if (initial.scope === null || initial.ownerId === null) {
        return false;
      }
      let relPath: WorkspaceRelPath;
      try {
        relPath = parseWorkspaceRelPath(rawPath.trim().replace(/^\.\//, ''));
      } catch (err: unknown) {
        observable.update((prev) => ({
          ...prev,
          lastActionError: err instanceof Error ? err.message : String(err),
        }));
        return false;
      }

      const matchesDeletedPath = (candidate: string | null): boolean =>
        candidate === relPath || candidate?.startsWith(`${relPath}/`) === true;

      if (matchesDeletedPath(initial.selectedFilePath)) {
        clearSaveTimer();
      } else {
        await flushOpenFileSave(signal);
        if (disposed || signal?.aborted === true) {
          return false;
        }
      }

      const current = observable.getSnapshot();
      if (current.scope === null || current.ownerId === null) {
        return false;
      }
      const targetScope = current.scope;
      const targetOwnerId = current.ownerId;

      const res = await deps.rpc.call(
        'workspace/deleteEntry',
        {
          scope: targetScope,
          ownerId: targetOwnerId,
          relPath,
        },
        signal,
      );
      if (disposed || signal?.aborted === true) {
        return false;
      }
      if (!res.ok) {
        observable.update((prev) => ({
          ...prev,
          lastActionError: res.error.message,
        }));
        return false;
      }

      snapshotSeq += 1;
      const latest = observable.getSnapshot();
      if (latest.scope !== targetScope || latest.ownerId !== targetOwnerId) {
        return true;
      }

      const deletedActiveFile = matchesDeletedPath(latest.selectedFilePath);
      if (deletedActiveFile) {
        clearSaveTimer();
        openFileSeq += 1;
      }

      invalidateWorkspaceAssetDataUriCache();
      observable.update((prev) => ({
        ...prev,
        unitSnapshot: res.value.snapshot,
        loadingTree: false,
        lastActionError: null,
        recentTouchedFiles: prev.recentTouchedFiles.filter((item) => !matchesDeletedPath(item)),
        ...(deletedActiveFile
          ? { selectedFilePath: null, openFile: { kind: 'idle' as const } }
          : {}),
      }));
      if (res.value.snapshot.compiledLayers.length > 0) {
        deps.onCompiledLayersChanged?.(res.value.snapshot.compiledLayers);
      }
      deps.onMediaChanged?.();
      deps.onDiskMutated?.();
      return true;
    },

    setSplitUiPreviewOpen(open): void {
      observable.update((prev) => ({
        ...prev,
        splitUiPreviewOpen: open,
      }));
    },

    recordTouchedFile(filePath): void {
      observable.update((prev) => ({
        ...prev,
        recentTouchedFiles: pushTouchedFile(prev.recentTouchedFiles, filePath),
      }));
    },

    clearActionError(): void {
      observable.update((prev) =>
        prev.lastActionError === null ? prev : { ...prev, lastActionError: null },
      );
    },

    dispose(): void {
      disposed = true;
      clearSaveTimer();
    },
  };
}
