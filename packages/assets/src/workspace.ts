import {
  existsSync,
  type FSWatcher,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  watch,
  writeFileSync,
} from 'node:fs';
import { dirname, join, posix, resolve, sep } from 'node:path';
import {
  type CreateWorkspaceUnitInput,
  classifyWorkspaceFileRole,
  compareUtf16,
  DomainError,
  extractWorkspaceAssetLocation,
  formatWorkspaceAssetUri,
  inferWorkspaceMimeType,
  isBinaryMediaPath,
  isMediaAssetPath,
  isTopLevelProject,
  type LayerId,
  type MediaAssetSummary,
  type MoveLayersFolderResponse,
  type MoveWorkspaceEntryInput,
  normalizeFolderPath,
  normalizeLayerTags,
  type PromptLayerDef,
  parseLayerId,
  parsePromptLayerDef,
  parseWorkspaceRelPath,
  SLUG_ID_PATTERN,
  type UploadWorkspaceBinaryFileInput,
  type UploadWorkspaceBinaryFileOutput,
  type WorkspaceAssetUri,
  type WorkspaceEntryNode,
  type WorkspaceReadFileResult,
  type WorkspaceRelPath,
  type WorkspaceRevisionSnapshot,
  type WorkspaceScope,
  type WorkspaceUnitSnapshot,
  type WriteWorkspaceTextFileInput,
  type WriteWorkspaceTextFileOutput,
} from '@virtualism/shared';
import { computeSha256, mimeTypeToExtension, sniffMediaMimeType } from './cas.ts';
import { sanitizeSvgBytes } from './classifier/svg-sanitizer.ts';
import { compileWorkspaceUnitDirectory } from './workspace/compiler.ts';
import { decompileLayerToDirectory } from './workspace/decompiler.ts';
import { materializeProjectTemplateFiles } from './workspace/templates.ts';

export interface DeleteLayerOptions {
  readonly cascadeProjectLocal?: boolean;
}

export interface DeleteLayerResult {
  readonly deleted: boolean;
  readonly deletedLocalLayerIds: readonly LayerId[];
}

export const MAX_WORKSPACE_TEXT_FILE_BYTES = 4 * 1024 * 1024;
export const MAX_WORKSPACE_BINARY_FILE_BYTES = 16 * 1024 * 1024;

export interface WorkspaceStoreOptions {
  readonly workspaceRoot: string;
  /** Enables recursive `fs.watch` hot-reloading for external editor / Git modifications (default `true`). */
  readonly watchFs?: boolean;
}

interface IndexedLayerOwner {
  readonly scope: WorkspaceScope;
  readonly ownerId: LayerId;
  readonly isSubLayer: boolean;
  readonly layer: PromptLayerDef;
}

interface CachedMediaDigest {
  readonly sizeBytes: number;
  readonly updatedAtMs: number;
  readonly sha256: ReturnType<typeof computeSha256>;
  readonly mimeType: string;
}

function unitKey(scope: WorkspaceScope, ownerId: LayerId): string {
  return `${scope}:${ownerId}`;
}

function deriveSlugFromTitle(title: string, prefix: string): LayerId {
  const ascii = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const suffix = Math.random().toString(36).slice(2, 7);
  const candidate = ascii.length >= 2 ? `${ascii}-${suffix}` : `${prefix}-${suffix}`;
  return parseLayerId(candidate);
}

function sanitizeAssetFileName(label: string, ext: string): string {
  const withoutExt = label.replace(/\.[A-Za-z0-9]{1,6}$/, '');
  const cleaned = withoutExt
    .trim()
    .replace(/[/\\:*?"<>|]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  const stem = cleaned.length > 0 ? cleaned : 'asset';
  return `${stem}${ext}`;
}

function collectMediaNodes(
  nodes: readonly WorkspaceEntryNode[],
  acc: Array<Extract<WorkspaceEntryNode, { readonly kind: 'file' }>>,
): void {
  for (const node of nodes) {
    if (node.kind === 'directory') {
      collectMediaNodes(node.children, acc);
    } else if (node.assetUri !== undefined || isMediaAssetPath(node.relPath)) {
      acc.push(node);
    }
  }
}

/**
 * Authoritative File-First Workspace Engine (`$DSH_HOME/virtualism/workspace/{projects,modules}`).
 *
 * Maintains a realpath-jailed directory store, synchronous compiled `PromptLayerDef` snapshot cache,
 * non-destructive single-file form write-back, and debounced `fs.watch` live synchronization.
 */
export class WorkspaceStore implements Disposable {
  readonly workspaceRoot: string;
  readonly projectsDir: string;
  readonly modulesDir: string;

  private workspaceRevision = 1;
  private readonly unitSnapshots = new Map<string, WorkspaceUnitSnapshot>();
  private readonly layersById = new Map<LayerId, IndexedLayerOwner>();
  private readonly mediaDigestCache = new Map<string, CachedMediaDigest>();
  private readonly listeners = new Set<() => void>();
  private watcher: FSWatcher | undefined;
  private watchDebounceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private selfMutationDepth = 0;
  private closed = false;

  constructor(options: Readonly<WorkspaceStoreOptions>) {
    mkdirSync(options.workspaceRoot, { recursive: true });
    this.workspaceRoot = realpathSync(options.workspaceRoot);
    this.projectsDir = join(this.workspaceRoot, 'projects');
    this.modulesDir = join(this.workspaceRoot, 'modules');
    mkdirSync(this.projectsDir, { recursive: true });
    mkdirSync(this.modulesDir, { recursive: true });

    this.reloadAllFromDisk();

    if (options.watchFs !== false) {
      this.startWatcher();
    }
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitChange(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // Keep listener notifications isolated.
      }
    }
  }

  private startWatcher(): void {
    try {
      this.watcher = watch(
        this.workspaceRoot,
        { recursive: true, persistent: false },
        (_eventType, rawFilename) => {
          if (this.closed || this.selfMutationDepth > 0 || typeof rawFilename !== 'string') {
            return;
          }
          const normalized = rawFilename.replaceAll('\\', '/');
          if (normalized.includes('.vt-tmp-') || normalized.endsWith('.tmp')) {
            return;
          }
          const parts = normalized.split('/').filter((p) => p.length > 0);
          // Read-only git status/fetch updates `.git/index` and `.git/FETCH_HEAD`; ignore `.git`
          // entirely so Git commands never trigger workspace hot-reload feedback loops.
          if (parts[2] === '.git' || parts.includes('.git')) {
            return;
          }
          const group = parts[0];
          const rawOwner = parts[1];
          if ((group !== 'projects' && group !== 'modules') || rawOwner === undefined) {
            return;
          }
          if (!SLUG_ID_PATTERN.test(rawOwner)) {
            return;
          }
          const scope: WorkspaceScope = group === 'projects' ? 'project' : 'module';
          const ownerId = parseLayerId(rawOwner);
          const key = unitKey(scope, ownerId);

          const prevTimer = this.watchDebounceTimers.get(key);
          if (prevTimer !== undefined) {
            clearTimeout(prevTimer);
          }
          const timer = setTimeout(() => {
            this.watchDebounceTimers.delete(key);
            if (this.closed) return;
            this.syncUnitFromDisk(scope, ownerId);
            this.emitChange();
          }, 80);
          this.watchDebounceTimers.set(key, timer);
        },
      );
    } catch {
      // Gracefully degrade if recursive fs.watch is unavailable in restricted sandboxes.
      this.watcher = undefined;
    }
  }

  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    for (const timer of this.watchDebounceTimers.values()) {
      clearTimeout(timer);
    }
    this.watchDebounceTimers.clear();
    this.watcher?.close();
    this.watcher = undefined;
    this.listeners.clear();
  }

  [Symbol.dispose](): void {
    this.close();
  }

  private runSelfMutation<T>(fn: () => T): T {
    this.selfMutationDepth += 1;
    try {
      return fn();
    } finally {
      this.selfMutationDepth -= 1;
    }
  }

  private unitBaseDir(scope: WorkspaceScope, ownerId: LayerId): string {
    return join(scope === 'project' ? this.projectsDir : this.modulesDir, ownerId);
  }

  /**
   * Resolves and verifies the canonical real directory for `(scope, ownerId)`, confirming it
   * exists, is a regular directory (not a symlink), and resides strictly inside `projectsDir`
   * or `modulesDir`.
   *
   * @throws {DomainError} `INVALID_LAYER_ID` | `WORKSPACE_UNIT_NOT_FOUND` | `WORKSPACE_PATH_ESCAPE`
   */
  resolveUnitDirectory(scope: WorkspaceScope, ownerId: LayerId): string {
    const validOwner = parseLayerId(ownerId);
    const parentRealDir = realpathSync(scope === 'project' ? this.projectsDir : this.modulesDir);
    const rawUnitDir = this.unitBaseDir(scope, validOwner);

    if (!existsSync(rawUnitDir)) {
      throw new DomainError(
        'WORKSPACE_UNIT_NOT_FOUND',
        `Workspace ${scope} "${validOwner}" does not exist`,
      );
    }

    const unitStat = lstatSync(rawUnitDir);
    if (unitStat.isSymbolicLink() || !unitStat.isDirectory()) {
      throw new DomainError(
        'WORKSPACE_PATH_ESCAPE',
        `Workspace root for "${validOwner}" is not a regular directory`,
      );
    }

    const unitRealDir = realpathSync(rawUnitDir);
    if (!unitRealDir.startsWith(`${parentRealDir}${sep}`)) {
      throw new DomainError(
        'WORKSPACE_PATH_ESCAPE',
        `Workspace root for "${validOwner}" escapes ${scope}s directory`,
      );
    }

    return unitRealDir;
  }

  /**
   * Re-synchronizes a unit from disk after an external/Git working-tree mutation, cancels any
   * pending watch debounce timer for the same unit, and notifies subscribers immediately.
   *
   * @throws {DomainError} `WORKSPACE_UNIT_NOT_FOUND`
   */
  syncUnitFromDiskAndNotify(
    scope: WorkspaceScope,
    ownerId: LayerId,
  ): { readonly snapshot: WorkspaceUnitSnapshot; readonly workspaceRevision: number } {
    const validOwner = parseLayerId(ownerId);
    const key = unitKey(scope, validOwner);
    const prevTimer = this.watchDebounceTimers.get(key);
    if (prevTimer !== undefined) {
      clearTimeout(prevTimer);
      this.watchDebounceTimers.delete(key);
    }
    const snapshot = this.syncUnitFromDisk(scope, validOwner);
    if (snapshot === undefined) {
      throw new DomainError(
        'WORKSPACE_UNIT_NOT_FOUND',
        `Workspace ${scope} "${validOwner}" was not found after disk synchronization`,
      );
    }
    this.emitChange();
    return {
      snapshot,
      workspaceRevision: this.workspaceRevision,
    };
  }

  /**
   * Resolves `relPath` strictly inside `(scope, ownerId)`, verifying `realpath` boundaries
   * across existing ancestors and rejecting symlinks.
   *
   * @throws {DomainError} `WORKSPACE_UNIT_NOT_FOUND` | `WORKSPACE_PATH_ESCAPE`
   */
  resolveSafeEntryPath(
    scope: WorkspaceScope,
    ownerId: LayerId,
    relPath: WorkspaceRelPath,
    options?: Readonly<{ readonly allowCreateUnit?: boolean }>,
  ): { readonly unitRealDir: string; readonly targetPath: string } {
    const validOwner = parseLayerId(ownerId);
    const validRel = parseWorkspaceRelPath(relPath);
    const rawUnitDir = this.unitBaseDir(scope, validOwner);

    if (!existsSync(rawUnitDir)) {
      if (options?.allowCreateUnit === true) {
        mkdirSync(rawUnitDir, { recursive: true });
      } else {
        throw new DomainError(
          'WORKSPACE_UNIT_NOT_FOUND',
          `Workspace ${scope} "${validOwner}" does not exist`,
        );
      }
    }

    const unitStat = lstatSync(rawUnitDir);
    if (unitStat.isSymbolicLink() || !unitStat.isDirectory()) {
      throw new DomainError(
        'WORKSPACE_PATH_ESCAPE',
        `Workspace root for "${validOwner}" is not a regular directory`,
      );
    }
    const unitRealDir = realpathSync(rawUnitDir);
    const targetPath = resolve(unitRealDir, validRel);

    if (targetPath !== unitRealDir && !targetPath.startsWith(`${unitRealDir}${sep}`)) {
      throw new DomainError(
        'WORKSPACE_PATH_ESCAPE',
        `Path "${validRel}" escapes workspace "${validOwner}"`,
      );
    }

    // Walk up to the deepest existing ancestor and verify its realpath stays inside `unitRealDir`
    let cursor = targetPath;
    while (!existsSync(cursor)) {
      const parent = dirname(cursor);
      if (parent === cursor) {
        break;
      }
      cursor = parent;
    }
    if (existsSync(cursor)) {
      const cursorLstat = lstatSync(cursor);
      if (cursorLstat.isSymbolicLink()) {
        throw new DomainError(
          'WORKSPACE_PATH_ESCAPE',
          `Symlink traversal rejected at "${validRel}"`,
        );
      }
      const cursorReal = realpathSync(cursor);
      if (cursorReal !== unitRealDir && !cursorReal.startsWith(`${unitRealDir}${sep}`)) {
        throw new DomainError(
          'WORKSPACE_PATH_ESCAPE',
          `Resolved path "${validRel}" escapes workspace "${validOwner}"`,
        );
      }
    }

    return { unitRealDir, targetPath };
  }

  reloadAllFromDisk(): void {
    this.unitSnapshots.clear();
    this.layersById.clear();

    const scanGroup = (groupDir: string, scope: WorkspaceScope): void => {
      if (!existsSync(groupDir)) {
        return;
      }
      const entries = readdirSync(groupDir, { withFileTypes: true }).sort((a, b) =>
        compareUtf16(a.name, b.name),
      );
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.isSymbolicLink() || !SLUG_ID_PATTERN.test(entry.name)) {
          continue;
        }
        this.syncUnitFromDisk(scope, parseLayerId(entry.name));
      }
    };

    // Load modules first, then projects (so projects win if an ID collision ever occurred on disk)
    scanGroup(this.modulesDir, 'module');
    scanGroup(this.projectsDir, 'project');
  }

  private removeUnitFromIndex(scope: WorkspaceScope, ownerId: LayerId): void {
    const key = unitKey(scope, ownerId);
    const existing = this.unitSnapshots.get(key);
    if (existing !== undefined) {
      for (const compiled of existing.compiledLayers) {
        const currentOwner = this.layersById.get(compiled.id);
        if (currentOwner?.scope === scope && currentOwner.ownerId === ownerId) {
          this.layersById.delete(compiled.id);
        }
      }
      this.unitSnapshots.delete(key);
    }
  }

  syncUnitFromDisk(scope: WorkspaceScope, ownerId: LayerId): WorkspaceUnitSnapshot | undefined {
    const dir = this.unitBaseDir(scope, ownerId);
    const key = unitKey(scope, ownerId);
    const prevSnapshot = this.unitSnapshots.get(key);

    if (!existsSync(dir)) {
      if (prevSnapshot !== undefined) {
        this.removeUnitFromIndex(scope, ownerId);
        this.workspaceRevision += 1;
      }
      return undefined;
    }

    this.removeUnitFromIndex(scope, ownerId);
    const compiled = compileWorkspaceUnitDirectory(dir, scope, ownerId);
    const nextRevision = (prevSnapshot?.revision ?? 0) + 1;
    this.workspaceRevision += 1;

    const snapshot: WorkspaceUnitSnapshot = {
      scope,
      ownerId,
      revision: nextRevision,
      tree: compiled.tree,
      compiledLayers: compiled.compiledLayers,
      sourceMap: compiled.sourceMap,
      diagnostics: compiled.diagnostics,
    };

    this.unitSnapshots.set(key, snapshot);
    for (const layer of compiled.compiledLayers) {
      this.layersById.set(layer.id, {
        scope,
        ownerId,
        isSubLayer: layer.id !== ownerId,
        layer,
      });
    }
    return snapshot;
  }

  getRevisionSnapshot(): WorkspaceRevisionSnapshot {
    const unitRevisions: Record<string, number> = {};
    for (const [key, snap] of this.unitSnapshots.entries()) {
      unitRevisions[key] = snap.revision;
    }
    return {
      workspaceRevision: this.workspaceRevision,
      unitRevisions,
    };
  }

  getUnitSnapshot(scope: WorkspaceScope, ownerId: LayerId): WorkspaceUnitSnapshot | undefined {
    return this.unitSnapshots.get(unitKey(scope, ownerId));
  }

  findLayerOwner(
    layerId: LayerId,
  ): { readonly scope: WorkspaceScope; readonly ownerId: LayerId } | undefined {
    const entry = this.layersById.get(layerId);
    return entry !== undefined ? { scope: entry.scope, ownerId: entry.ownerId } : undefined;
  }

  listLayers(): readonly PromptLayerDef[] {
    return [...this.layersById.values()]
      .map((item) => item.layer)
      .sort((a, b) => compareUtf16(a.id, b.id));
  }

  getLayer(id: LayerId): PromptLayerDef | undefined {
    return this.layersById.get(id)?.layer;
  }

  /**
   * Non-destructively writes a `PromptLayerDef` to its canonical workspace directory
   * (`projects/<id>/`, `projects/<ownerProjectId>/layers/<id>/`, or `modules/<id>/`)
   * and returns the freshly compiled `PromptLayerDef`.
   */
  saveLayer(rawLayer: Readonly<PromptLayerDef>): PromptLayerDef {
    const validated = parsePromptLayerDef(rawLayer);
    return this.runSelfMutation(() => {
      // Determine target scope & unit owner
      let targetScope: WorkspaceScope;
      let targetOwnerId: LayerId;
      let layerDir: string;
      let relPrefix = '';

      if (validated.ownerProjectId !== undefined) {
        targetScope = 'project';
        targetOwnerId = validated.ownerProjectId;
        layerDir = join(this.unitBaseDir('project', targetOwnerId), 'layers', validated.id);
        relPrefix = `layers/${validated.id}`;
      } else if (isTopLevelProject(validated)) {
        targetScope = 'project';
        targetOwnerId = validated.id;
        layerDir = this.unitBaseDir('project', targetOwnerId);
      } else {
        targetScope = 'module';
        targetOwnerId = validated.id;
        layerDir = this.unitBaseDir('module', targetOwnerId);
      }

      // If the layer previously existed under the opposite top-level scope (e.g. promoted between vlayer & vrecipe), clean old unit dir
      const prevOwner = this.layersById.get(validated.id);
      if (
        prevOwner !== undefined &&
        (prevOwner.scope !== targetScope || prevOwner.ownerId !== targetOwnerId)
      ) {
        if (!prevOwner.isSubLayer) {
          rmSync(this.unitBaseDir(prevOwner.scope, prevOwner.ownerId), {
            recursive: true,
            force: true,
          });
          this.removeUnitFromIndex(prevOwner.scope, prevOwner.ownerId);
        } else {
          rmSync(
            join(this.unitBaseDir(prevOwner.scope, prevOwner.ownerId), 'layers', validated.id),
            { recursive: true, force: true },
          );
          this.syncUnitFromDisk(prevOwner.scope, prevOwner.ownerId);
        }
      }

      const unitRootDir = this.unitBaseDir(targetScope, targetOwnerId);
      const existingSnap = this.unitSnapshots.get(unitKey(targetScope, targetOwnerId));

      decompileLayerToDirectory(validated, {
        unitRootDir,
        layerDir,
        relDirPrefix: relPrefix,
        scope: targetScope,
        assetOwnerId: targetOwnerId,
        ...(relPrefix.length === 0 && existingSnap !== undefined
          ? { existingSourceMap: existingSnap.sourceMap }
          : {}),
      });

      this.syncUnitFromDisk(targetScope, targetOwnerId);
      this.emitChange();
      return this.getLayer(validated.id) ?? validated;
    });
  }

  saveLayersBatch(layers: readonly PromptLayerDef[]): readonly PromptLayerDef[] {
    if (layers.length === 0) {
      return [];
    }
    const validatedAll = layers.map((l) => parsePromptLayerDef(l));
    // Write top-level units before sub-layers so parent project dirs exist first
    const ordered = [...validatedAll].sort((a, b) => {
      const aSub = a.ownerProjectId !== undefined ? 1 : 0;
      const bSub = b.ownerProjectId !== undefined ? 1 : 0;
      return aSub - bSub;
    });
    for (const item of ordered) {
      this.saveLayer(item);
    }
    return validatedAll.map((l) => this.getLayer(l.id) ?? l);
  }

  moveFolder(layerIds: readonly LayerId[], rawFolder: string): MoveLayersFolderResponse {
    const normalizedFolder = normalizeFolderPath(rawFolder);
    const uniqueIds = [...new Set(layerIds)];
    let updatedCount = 0;

    for (const id of uniqueIds) {
      const current = this.getLayer(id);
      if (current === undefined) {
        continue;
      }
      const { folder: _oldFolder, ...rest } = current;
      this.saveLayer({
        ...rest,
        ...(normalizedFolder !== undefined ? { folder: normalizedFolder } : {}),
      });
      updatedCount += 1;
    }

    return {
      updatedCount,
      ...(normalizedFolder !== undefined ? { folder: normalizedFolder } : {}),
    };
  }

  deleteLayer(id: LayerId): boolean {
    return this.deleteLayerWithOptions(id).deleted;
  }

  deleteLayerWithOptions(id: LayerId, options?: Readonly<DeleteLayerOptions>): DeleteLayerResult {
    const entry = this.layersById.get(id);
    if (entry === undefined) {
      return { deleted: false, deletedLocalLayerIds: [] };
    }

    return this.runSelfMutation(() => {
      if (entry.isSubLayer) {
        const subDir = join(this.unitBaseDir(entry.scope, entry.ownerId), 'layers', id);
        rmSync(subDir, { recursive: true, force: true });
        this.syncUnitFromDisk(entry.scope, entry.ownerId);
        this.emitChange();
        return { deleted: true, deletedLocalLayerIds: [] };
      }

      const snap = this.unitSnapshots.get(unitKey(entry.scope, entry.ownerId));
      const localSubIds = (snap?.compiledLayers ?? []).filter((l) => l.id !== id).map((l) => l.id);

      if (options?.cascadeProjectLocal !== true && localSubIds.length > 0) {
        // Promote local sub-layers out if cascade was not requested, or keep parity with old LayerStore:
        // when cascadeProjectLocal is false and sub-layers exist inside `projects/<id>/layers/`, preserve sub-layers as standalone modules!
        for (const subId of localSubIds) {
          const subLayer = this.getLayer(subId);
          if (subLayer !== undefined) {
            const { ownerProjectId: _owner, ...standalone } = subLayer;
            this.saveLayer(standalone);
          }
        }
      }

      rmSync(this.unitBaseDir(entry.scope, entry.ownerId), { recursive: true, force: true });
      this.removeUnitFromIndex(entry.scope, entry.ownerId);
      this.workspaceRevision += 1;
      this.emitChange();

      return {
        deleted: true,
        deletedLocalLayerIds: options?.cascadeProjectLocal === true ? localSubIds : [],
      };
    });
  }

  readFile(
    scope: WorkspaceScope,
    ownerId: LayerId,
    relPath: WorkspaceRelPath,
  ): WorkspaceReadFileResult {
    const { targetPath } = this.resolveSafeEntryPath(scope, ownerId, relPath);
    if (!existsSync(targetPath)) {
      throw new DomainError(
        'WORKSPACE_FILE_NOT_FOUND',
        `File "${relPath}" does not exist in ${scope} "${ownerId}"`,
      );
    }
    const st = lstatSync(targetPath);
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new DomainError(
        'WORKSPACE_NOT_A_FILE',
        `Path "${relPath}" in ${scope} "${ownerId}" is not a regular file`,
      );
    }

    const role = classifyWorkspaceFileRole(relPath);
    const mimeType = inferWorkspaceMimeType(relPath);
    const updatedAtMs = Math.trunc(st.mtimeMs);

    if (isBinaryMediaPath(relPath)) {
      return {
        kind: 'binary',
        relPath,
        role,
        mimeType,
        sizeBytes: st.size,
        updatedAtMs,
        assetUri: formatWorkspaceAssetUri(scope, ownerId, relPath),
      };
    }

    if (st.size > MAX_WORKSPACE_TEXT_FILE_BYTES) {
      throw new DomainError(
        'WORKSPACE_FILE_TOO_LARGE',
        `Text file "${relPath}" (${st.size} bytes) exceeds limit of ${MAX_WORKSPACE_TEXT_FILE_BYTES} bytes`,
      );
    }

    const content = readFileSync(targetPath, 'utf8');
    return {
      kind: 'text',
      relPath,
      role,
      content,
      sizeBytes: st.size,
      updatedAtMs,
      mimeType,
    };
  }

  readBinaryBytes(
    scope: WorkspaceScope,
    ownerId: LayerId,
    relPath: WorkspaceRelPath,
  ): { readonly bytes: Uint8Array; readonly mimeType: string; readonly etag: string } | undefined {
    let resolved: { readonly targetPath: string };
    try {
      resolved = this.resolveSafeEntryPath(scope, ownerId, relPath);
    } catch {
      return undefined;
    }
    if (!existsSync(resolved.targetPath)) {
      return undefined;
    }
    const st = lstatSync(resolved.targetPath);
    if (st.isSymbolicLink() || !st.isFile()) {
      return undefined;
    }
    const buf = readFileSync(resolved.targetPath);
    const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    let mimeType = inferWorkspaceMimeType(relPath);
    const sniffed = sniffMediaMimeType(bytes);
    if (sniffed !== undefined) {
      mimeType = sniffed;
    }
    const etag = `"w-${Math.trunc(st.mtimeMs)}-${st.size}"`;
    return { bytes, mimeType, etag };
  }

  readWorkspaceAssetUri(
    uri: WorkspaceAssetUri,
  ): { readonly bytes: Uint8Array; readonly mimeType: string; readonly etag: string } | undefined {
    const loc = extractWorkspaceAssetLocation(uri);
    return this.readBinaryBytes(loc.scope, loc.ownerId, loc.relPath);
  }

  writeTextFile(input: Readonly<WriteWorkspaceTextFileInput>): WriteWorkspaceTextFileOutput {
    const byteLength = Buffer.byteLength(input.content, 'utf8');
    if (byteLength > MAX_WORKSPACE_TEXT_FILE_BYTES) {
      throw new DomainError(
        'WORKSPACE_FILE_TOO_LARGE',
        `File "${input.relPath}" (${byteLength} bytes) exceeds limit of ${MAX_WORKSPACE_TEXT_FILE_BYTES} bytes`,
      );
    }

    return this.runSelfMutation(() => {
      const { targetPath } = this.resolveSafeEntryPath(input.scope, input.ownerId, input.relPath);
      if (existsSync(targetPath)) {
        const existingStat = lstatSync(targetPath);
        if (existingStat.isDirectory()) {
          throw new DomainError(
            'WORKSPACE_IS_DIRECTORY',
            `Cannot write file over directory "${input.relPath}"`,
          );
        }
        if (input.overwrite === false) {
          throw new DomainError(
            'WORKSPACE_FILE_EXISTS',
            `File "${input.relPath}" already exists and overwrite is false`,
          );
        }
      }

      let contentToWrite = input.content;
      if (input.relPath.toLowerCase().endsWith('.svg')) {
        const sanitized = sanitizeSvgBytes(Buffer.from(input.content, 'utf8'));
        contentToWrite = Buffer.from(sanitized.bytes).toString('utf8');
      }

      mkdirSync(dirname(targetPath), { recursive: true });
      const tmpPath = `${targetPath}.vt-tmp-${process.pid}-${Date.now()}`;
      writeFileSync(tmpPath, contentToWrite, 'utf8');
      renameSync(tmpPath, targetPath);

      const st = statSync(targetPath);
      const snapshot = this.syncUnitFromDisk(input.scope, input.ownerId);
      if (snapshot === undefined) {
        throw new DomainError(
          'WORKSPACE_UNIT_NOT_FOUND',
          `Workspace ${input.scope} "${input.ownerId}" disappeared during write`,
        );
      }
      this.emitChange();

      return {
        relPath: input.relPath,
        sizeBytes: st.size,
        updatedAtMs: Math.trunc(st.mtimeMs),
        snapshot,
      };
    });
  }

  uploadBinaryFile(
    input: Readonly<UploadWorkspaceBinaryFileInput>,
  ): UploadWorkspaceBinaryFileOutput {
    if (input.bytes.byteLength === 0) {
      throw new DomainError('EMPTY_MEDIA_ASSET', 'Cannot upload an empty media file');
    }
    if (input.bytes.byteLength > MAX_WORKSPACE_BINARY_FILE_BYTES) {
      throw new DomainError(
        'MEDIA_TOO_LARGE',
        `Media size ${input.bytes.byteLength} exceeds maximum of ${MAX_WORKSPACE_BINARY_FILE_BYTES} bytes`,
      );
    }

    const sniffed = sniffMediaMimeType(input.bytes);
    if (sniffed === undefined) {
      throw new DomainError(
        'UNSUPPORTED_MEDIA_TYPE',
        'Uploaded binary file does not match any supported media magic bytes (PNG, JPEG, WebP, GIF, AVIF, SVG)',
      );
    }
    const storedBytes =
      sniffed === 'image/svg+xml' ? sanitizeSvgBytes(input.bytes).bytes : input.bytes;

    return this.runSelfMutation(() => {
      const { targetPath } = this.resolveSafeEntryPath(input.scope, input.ownerId, input.relPath);
      if (existsSync(targetPath)) {
        const stExisting = lstatSync(targetPath);
        if (stExisting.isDirectory()) {
          throw new DomainError(
            'WORKSPACE_IS_DIRECTORY',
            `Cannot write media file over directory "${input.relPath}"`,
          );
        }
        if (input.overwrite === false) {
          throw new DomainError(
            'WORKSPACE_FILE_EXISTS',
            `Media file "${input.relPath}" already exists and overwrite is false`,
          );
        }
      }

      mkdirSync(dirname(targetPath), { recursive: true });
      const tmpPath = `${targetPath}.vt-tmp-${process.pid}-${Date.now()}`;
      writeFileSync(tmpPath, storedBytes);
      renameSync(tmpPath, targetPath);

      const st = statSync(targetPath);
      const sha256 = computeSha256(storedBytes);
      const uri = formatWorkspaceAssetUri(input.scope, input.ownerId, input.relPath);
      const cacheKey = `${input.scope}:${input.ownerId}:${input.relPath}`;
      this.mediaDigestCache.set(cacheKey, {
        sizeBytes: st.size,
        updatedAtMs: Math.trunc(st.mtimeMs),
        sha256,
        mimeType: sniffed,
      });

      const snapshot = this.syncUnitFromDisk(input.scope, input.ownerId);
      if (snapshot === undefined) {
        throw new DomainError(
          'WORKSPACE_UNIT_NOT_FOUND',
          `Workspace ${input.scope} "${input.ownerId}" disappeared during upload`,
        );
      }
      this.emitChange();

      const asset: MediaAssetSummary = {
        sha256,
        uri,
        mimeType: sniffed,
        sizeBytes: st.size,
        label: posix.basename(input.relPath),
        tags: [],
        createdAtMs: Math.trunc(st.mtimeMs),
        projectIds: input.scope === 'project' ? [input.ownerId] : [],
        relPath: input.relPath,
        ownerScope: input.scope,
        ownerId: input.ownerId,
      };

      return {
        relPath: input.relPath,
        asset,
        snapshot,
      };
    });
  }

  /**
   * Allocates a clean, collision-free `assets/...` relative path for uploaded/generated media
   * when the caller provides a human `label` instead of an explicit `relPath`.
   */
  allocateMediaRelPath(
    scope: WorkspaceScope,
    ownerId: LayerId,
    label: string,
    mimeType: string,
    subdir = 'assets',
  ): WorkspaceRelPath {
    const ext = mimeTypeToExtension(mimeType as Parameters<typeof mimeTypeToExtension>[0]);
    const fileName = sanitizeAssetFileName(label, ext);
    const stem = fileName.slice(0, fileName.length - ext.length);
    const cleanSubdir = subdir.replace(/^\/+|\/+$/g, '') || 'assets';

    const unitDir = this.unitBaseDir(scope, ownerId);
    let candidate = parseWorkspaceRelPath(`${cleanSubdir}/${fileName}`);
    let counter = 2;
    while (existsSync(join(unitDir, candidate))) {
      candidate = parseWorkspaceRelPath(`${cleanSubdir}/${stem}-${counter}${ext}`);
      counter += 1;
    }
    return candidate;
  }

  createDirectory(
    scope: WorkspaceScope,
    ownerId: LayerId,
    relPath: WorkspaceRelPath,
  ): { readonly relPath: WorkspaceRelPath; readonly snapshot: WorkspaceUnitSnapshot } {
    return this.runSelfMutation(() => {
      const { targetPath } = this.resolveSafeEntryPath(scope, ownerId, relPath);
      if (existsSync(targetPath) && !statSync(targetPath).isDirectory()) {
        throw new DomainError('WORKSPACE_FILE_EXISTS', `A file already exists at "${relPath}"`);
      }
      mkdirSync(targetPath, { recursive: true });
      const snapshot = this.syncUnitFromDisk(scope, ownerId);
      if (snapshot === undefined) {
        throw new DomainError(
          'WORKSPACE_UNIT_NOT_FOUND',
          `Workspace ${scope} "${ownerId}" not found`,
        );
      }
      this.emitChange();
      return { relPath, snapshot };
    });
  }

  moveEntry(input: Readonly<MoveWorkspaceEntryInput>): {
    readonly fromPath: WorkspaceRelPath;
    readonly toPath: WorkspaceRelPath;
    readonly snapshot: WorkspaceUnitSnapshot;
  } {
    if (input.fromPath === input.toPath) {
      const snap = this.getUnitSnapshot(input.scope, input.ownerId);
      if (snap === undefined) {
        throw new DomainError(
          'WORKSPACE_UNIT_NOT_FOUND',
          `Workspace ${input.scope} "${input.ownerId}" not found`,
        );
      }
      return { fromPath: input.fromPath, toPath: input.toPath, snapshot: snap };
    }
    if (input.toPath.startsWith(`${input.fromPath}/`)) {
      throw new DomainError(
        'WORKSPACE_INVALID_MOVE',
        `Cannot move directory "${input.fromPath}" into its own descendant "${input.toPath}"`,
      );
    }

    return this.runSelfMutation(() => {
      const fromResolved = this.resolveSafeEntryPath(input.scope, input.ownerId, input.fromPath);
      const toResolved = this.resolveSafeEntryPath(input.scope, input.ownerId, input.toPath);

      if (!existsSync(fromResolved.targetPath)) {
        throw new DomainError(
          'WORKSPACE_FILE_NOT_FOUND',
          `Source path "${input.fromPath}" does not exist`,
        );
      }
      if (existsSync(toResolved.targetPath) && input.overwrite !== true) {
        throw new DomainError(
          'WORKSPACE_FILE_EXISTS',
          `Destination "${input.toPath}" already exists`,
        );
      }
      if (existsSync(toResolved.targetPath) && input.overwrite === true) {
        rmSync(toResolved.targetPath, { recursive: true, force: true });
      }

      mkdirSync(dirname(toResolved.targetPath), { recursive: true });
      renameSync(fromResolved.targetPath, toResolved.targetPath);

      const snapshot = this.syncUnitFromDisk(input.scope, input.ownerId);
      if (snapshot === undefined) {
        throw new DomainError(
          'WORKSPACE_UNIT_NOT_FOUND',
          `Workspace ${input.scope} "${input.ownerId}" not found`,
        );
      }
      this.emitChange();
      return { fromPath: input.fromPath, toPath: input.toPath, snapshot };
    });
  }

  /**
   * Deletes a file or directory inside a workspace unit, rejecting protected root manifests
   * and the unit's internal `.git` directory tree.
   *
   * @throws {DomainError} `WORKSPACE_PROTECTED_MANIFEST` | `WORKSPACE_PROTECTED_ENTRY` | `WORKSPACE_UNIT_NOT_FOUND` | `WORKSPACE_PATH_ESCAPE`
   */
  deleteEntry(
    scope: WorkspaceScope,
    ownerId: LayerId,
    relPath: WorkspaceRelPath,
  ): { readonly deleted: boolean; readonly snapshot: WorkspaceUnitSnapshot } {
    const normalizedRel = parseWorkspaceRelPath(relPath);
    if (
      normalizedRel === 'project.yaml' ||
      normalizedRel === 'project.yml' ||
      normalizedRel === 'layer.yaml' ||
      normalizedRel === 'layer.yml'
    ) {
      throw new DomainError(
        'WORKSPACE_PROTECTED_MANIFEST',
        `Cannot delete root manifest "${normalizedRel}"; delete the ${scope} instead`,
      );
    }
    if (normalizedRel === '.git' || normalizedRel.startsWith('.git/')) {
      throw new DomainError(
        'WORKSPACE_PROTECTED_ENTRY',
        `Cannot delete protected Git path "${normalizedRel}"`,
      );
    }

    return this.runSelfMutation(() => {
      const { targetPath } = this.resolveSafeEntryPath(scope, ownerId, normalizedRel);
      const existed = existsSync(targetPath);
      if (existed) {
        rmSync(targetPath, { recursive: true, force: true });
      }
      const snapshot = this.syncUnitFromDisk(scope, ownerId);
      if (snapshot === undefined) {
        throw new DomainError(
          'WORKSPACE_UNIT_NOT_FOUND',
          `Workspace ${scope} "${ownerId}" not found`,
        );
      }
      if (existed) {
        this.emitChange();
      }
      return { deleted: existed, snapshot };
    });
  }

  createUnit(input: Readonly<CreateWorkspaceUnitInput>): {
    readonly layer: PromptLayerDef;
    readonly snapshot: WorkspaceUnitSnapshot;
  } {
    const ownerId =
      input.id ??
      deriveSlugFromTitle(input.title, input.scope === 'project' ? 'project' : 'module');

    if (this.layersById.has(ownerId)) {
      throw new DomainError(
        'WORKSPACE_UNIT_ALREADY_EXISTS',
        `A project or module with ID "${ownerId}" already exists`,
      );
    }

    return this.runSelfMutation(() => {
      const unitDir = this.unitBaseDir(input.scope, ownerId);
      mkdirSync(unitDir, { recursive: true });
      mkdirSync(join(unitDir, 'prompts'), { recursive: true });

      const folder = input.folder !== undefined ? normalizeFolderPath(input.folder) : undefined;
      const tags = normalizeLayerTags(input.tags);
      const baseLayer: PromptLayerDef = {
        id: ownerId,
        version: '0.1.0',
        title: input.title.trim(),
        ...(input.summary !== undefined ? { summary: input.summary } : {}),
        kind: input.scope === 'project' ? 'vrecipe' : 'vlayer',
        ...(folder !== undefined ? { folder } : {}),
        ...(tags !== undefined ? { tags } : {}),
        ...(input.includes !== undefined && input.includes.length > 0
          ? { includes: input.includes }
          : {}),
      };

      if (input.scope === 'project' && input.template !== undefined && input.template !== 'blank') {
        materializeProjectTemplateFiles({
          unitDir,
          ownerId,
          title: input.title.trim(),
          ...(input.summary !== undefined ? { summary: input.summary } : {}),
          ...(folder !== undefined ? { folder } : {}),
          ...(tags !== undefined ? { tags } : {}),
          ...(input.includes !== undefined ? { includes: input.includes } : {}),
          template: input.template,
        });
      } else {
        decompileLayerToDirectory(baseLayer, {
          unitRootDir: unitDir,
          layerDir: unitDir,
          scope: input.scope,
          assetOwnerId: ownerId,
        });
      }

      const snapshot = this.syncUnitFromDisk(input.scope, ownerId);
      if (snapshot === undefined) {
        throw new DomainError(
          'WORKSPACE_UNIT_NOT_FOUND',
          `Failed to initialize ${input.scope} "${ownerId}"`,
        );
      }
      this.emitChange();
      const layer =
        snapshot.compiledLayers.find((item) => item.id === ownerId) ??
        snapshot.compiledLayers[0] ??
        baseLayer;
      return { layer, snapshot };
    });
  }

  /**
   * Lists all media files (`assets/**`, images, SVGs) across workspace projects and modules,
   * optionally filtered to a specific `projectId` (including modules mounted by that project).
   */
  listMediaAssets(filterProjectId?: LayerId): readonly MediaAssetSummary[] {
    // Build map: moduleId -> top-level projectIds that transitively include it
    const allLayers = this.listLayers();
    const byId = new Map<LayerId, PromptLayerDef>();
    for (const l of allLayers) {
      byId.set(l.id, l);
    }
    const includingProjectsByModule = new Map<LayerId, Set<LayerId>>();
    for (const proj of allLayers) {
      if (!isTopLevelProject(proj)) continue;
      const visited = new Set<LayerId>([proj.id]);
      const queue = [...(proj.includes ?? [])];
      while (queue.length > 0) {
        const depId = queue.pop();
        if (depId === undefined || visited.has(depId)) continue;
        visited.add(depId);
        let set = includingProjectsByModule.get(depId);
        if (set === undefined) {
          set = new Set<LayerId>();
          includingProjectsByModule.set(depId, set);
        }
        set.add(proj.id);
        const depLayer = byId.get(depId);
        for (const nextId of depLayer?.includes ?? []) {
          if (!visited.has(nextId)) queue.push(nextId);
        }
      }
    }

    const items: MediaAssetSummary[] = [];
    for (const snap of this.unitSnapshots.values()) {
      const ownerProjectIds: LayerId[] =
        snap.scope === 'project'
          ? [snap.ownerId]
          : [
              ...new Set([snap.ownerId, ...(includingProjectsByModule.get(snap.ownerId) ?? [])]),
            ].sort(compareUtf16);

      if (filterProjectId !== undefined && !ownerProjectIds.includes(filterProjectId)) {
        continue;
      }

      const mediaFiles: Array<Extract<WorkspaceEntryNode, { readonly kind: 'file' }>> = [];
      collectMediaNodes(snap.tree, mediaFiles);

      for (const fileNode of mediaFiles) {
        const cacheKey = `${snap.scope}:${snap.ownerId}:${fileNode.relPath}`;
        let cached = this.mediaDigestCache.get(cacheKey);
        if (
          cached === undefined ||
          cached.sizeBytes !== fileNode.sizeBytes ||
          cached.updatedAtMs !== fileNode.updatedAtMs
        ) {
          const readRes = this.readBinaryBytes(snap.scope, snap.ownerId, fileNode.relPath);
          if (readRes === undefined) {
            continue;
          }
          cached = {
            sizeBytes: fileNode.sizeBytes,
            updatedAtMs: fileNode.updatedAtMs,
            sha256: computeSha256(readRes.bytes),
            mimeType: readRes.mimeType,
          };
          this.mediaDigestCache.set(cacheKey, cached);
        }

        const uri = formatWorkspaceAssetUri(snap.scope, snap.ownerId, fileNode.relPath);
        items.push({
          sha256: cached.sha256,
          uri,
          mimeType: cached.mimeType,
          sizeBytes: fileNode.sizeBytes,
          label: fileNode.name,
          tags: [],
          createdAtMs: fileNode.updatedAtMs,
          projectIds: ownerProjectIds,
          relPath: fileNode.relPath,
          ownerScope: snap.scope,
          ownerId: snap.ownerId,
        });
      }
    }

    items.sort((a, b) => {
      if (b.createdAtMs !== a.createdAtMs) {
        return b.createdAtMs - a.createdAtMs;
      }
      return compareUtf16(a.uri, b.uri);
    });
    return items;
  }

  /**
   * Collects all raw files on disk inside a workspace unit (`projects/<id>/` or `modules/<id>/`)
   * as relative POSIX paths -> `Uint8Array` for clean directory-native `.vrecipe`/`.vlayer` zip export.
   */
  exportUnitRawFiles(
    scope: WorkspaceScope,
    ownerId: LayerId,
  ): ReadonlyMap<WorkspaceRelPath, Uint8Array> {
    const snap = this.getUnitSnapshot(scope, ownerId);
    if (snap === undefined) {
      throw new DomainError(
        'WORKSPACE_UNIT_NOT_FOUND',
        `Workspace ${scope} "${ownerId}" not found`,
      );
    }
    const out = new Map<WorkspaceRelPath, Uint8Array>();
    const unitDir = this.unitBaseDir(scope, ownerId);

    const walkNodes = (nodes: readonly WorkspaceEntryNode[]): void => {
      for (const node of nodes) {
        if (node.kind === 'directory') {
          walkNodes(node.children);
        } else {
          const full = join(unitDir, node.relPath);
          if (existsSync(full)) {
            const buf = readFileSync(full);
            out.set(node.relPath, new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
          }
        }
      }
    };
    walkNodes(snap.tree);
    return out;
  }

  /**
   * Atomically materializes a verified map of relative files directly into `(scope, ownerId)`
   * (used by multi-file directory seeding and directory-format `.vpack`/`.vrecipe` archive import).
   */
  importUnitRawFiles(
    scope: WorkspaceScope,
    ownerId: LayerId,
    files: ReadonlyMap<WorkspaceRelPath, Uint8Array>,
    options?: Readonly<{ readonly cleanExisting?: boolean }>,
  ): WorkspaceUnitSnapshot {
    const validOwner = parseLayerId(ownerId);
    return this.runSelfMutation(() => {
      const unitDir = this.unitBaseDir(scope, validOwner);
      if (options?.cleanExisting === true && existsSync(unitDir)) {
        rmSync(unitDir, { recursive: true, force: true });
      }
      mkdirSync(unitDir, { recursive: true });

      for (const [rawRel, bytes] of files.entries()) {
        const relPath = parseWorkspaceRelPath(rawRel);
        const { targetPath } = this.resolveSafeEntryPath(scope, validOwner, relPath, {
          allowCreateUnit: true,
        });
        let safeBytes = bytes;
        if (relPath.toLowerCase().endsWith('.svg')) {
          safeBytes = sanitizeSvgBytes(bytes).bytes;
        } else if (isMediaAssetPath(relPath)) {
          const sniffed = sniffMediaMimeType(bytes);
          if (sniffed === 'image/svg+xml') {
            safeBytes = sanitizeSvgBytes(bytes).bytes;
          }
        }
        mkdirSync(dirname(targetPath), { recursive: true });
        writeFileSync(targetPath, safeBytes);
      }

      const snap = this.syncUnitFromDisk(scope, validOwner);
      if (snap === undefined) {
        throw new DomainError(
          'WORKSPACE_IMPORT_FAILED',
          `Failed to compile imported ${scope} "${validOwner}"`,
        );
      }
      this.emitChange();
      return snap;
    });
  }
}
