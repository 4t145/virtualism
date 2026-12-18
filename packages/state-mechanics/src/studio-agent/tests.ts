import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import {
  type Agent,
  type AgentHandle,
  type AgentRegistry,
  agentEvents,
  type CreateAgentOptions,
  type ResumeAgentOptions,
} from '@deepseek-ai/dsh-agent';
import { createUserMessage, type ImageBlock } from '@deepseek-ai/dsh-llm';
import { extractTextContent } from '@deepseek-ai/dsh-llm/message';
import {
  SESSION_FORMAT_VERSION,
  type SessionEvent,
  type SessionHeader,
  SessionId,
  SessionLogOffset,
  type SessionSeq,
} from '@deepseek-ai/dsh-session';
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection';
import SessionStore, { appendPluginRecord, Session } from '@deepseek-ai/dsh-session-store';
import type { ToolRunContext } from '@deepseek-ai/dsh-tools';
import VirtualismPromptsService from '@virtualism/prompt-composer';
import {
  type AssetUri,
  type CasSha256,
  classifyWorkspaceFileRole,
  DomainError,
  extractCasSha256,
  extractWorkspaceAssetLocation,
  formatCasAssetUri,
  formatWorkspaceAssetUri,
  type ImageGenConfigSnapshot,
  type ImageGenGenerateInput,
  inferWorkspaceMimeType,
  isBinaryMediaPath,
  isCasAssetUri,
  isMediaAssetPath,
  isTopLevelProject,
  isWorkspaceAssetUri,
  type LayerId,
  type MediaAssetSummary,
  PLUGIN_RECORD_TYPES,
  type PromptLayerDef,
  parseCasSha256,
  parseLayerId,
  parsePromptLayerDef,
  parseScenarioId,
  parseWorkspaceRelPath,
  VIRTUALISM_RPC_SCHEMAS,
  type VirtualismAssetsServiceFace,
  type VirtualismImageGenFace,
  type VirtualismRpcHandler,
  type VirtualismRpcRegistryFace,
  type WorkspaceEntryNode,
  type WorkspaceGitCommitSummary,
  type WorkspaceGitFileChange,
  type WorkspaceGitSnapshotKind,
  type WorkspaceGitStatusSnapshot,
  type WorkspaceRelPath,
  type WorkspaceScope,
  type WorkspaceUnitSnapshot,
} from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { VirtualismMechanicsRegistry } from '../mechanics.ts';
import { createVirtualismWorldStateProjection } from '../projection.ts';
import { registerStudioRpcHandlers } from '../rpc-handlers.ts';
import { SandboxScriptRunner } from '../sandbox.ts';
import {
  buildStudioArchitectSystemPrompt,
  MAX_HYDRATED_PROMPT_GUIDE_CHARS,
  STUDIO_CREATE_PROJECT_TOOL_NAME,
  STUDIO_DELETE_FILE_TOOL_NAME,
  STUDIO_EDIT_FILE_TOOL_NAME,
  STUDIO_GENERATE_IMAGE_TOOL_NAME,
  STUDIO_GREP_FILES_TOOL_NAME,
  STUDIO_LIST_FILES_TOOL_NAME,
  STUDIO_MOVE_FILE_TOOL_NAME,
  STUDIO_READ_FILE_TOOL_NAME,
  STUDIO_TEST_MECHANIC_TOOL_NAME,
  STUDIO_TOOL_NAMES,
  STUDIO_VALIDATE_PROJECT_TOOL_NAME,
  STUDIO_WRITE_FILE_TOOL_NAME,
  VirtualismStudioAgent,
} from '../studio-agent.ts';
import {
  COMMIT_TURN_EFFECTS_TOOL_NAME,
  createVirtualismTools,
  RENDER_A2UI_TOOL_NAME,
  RESOLVE_MECHANIC_TOOL_NAME,
} from '../tools.ts';

function createInMemorySession(id: SessionId): Session {
  const header: SessionHeader = Object.freeze({
    version: SESSION_FORMAT_VERSION,
    id,
    createdAt: Date.now(),
    isSeeded: false,
  });
  const log: SessionEvent[] = [];
  const stateCache = new Map<object, { seq: number; value: unknown }>();

  const readonlyView = {
    header,
    inheritedEventCount: SessionLogOffset(0),
    get seq(): SessionLogOffset {
      return SessionLogOffset(log.length);
    },
    get isEmpty(): boolean {
      return log.length === 0;
    },
    async readEvents(
      fromSeq: SessionLogOffset = SessionLogOffset(0),
      toSeqExclusive: SessionLogOffset = SessionLogOffset(log.length),
    ): Promise<readonly SessionEvent[]> {
      return Object.freeze(log.slice(fromSeq, toSeqExclusive));
    },
    eventAt(seq: SessionSeq): SessionEvent | undefined {
      return log[seq];
    },
    snapshotEvents(
      fromSeq: SessionLogOffset = SessionLogOffset(0),
      toSeqExclusive: SessionLogOffset = SessionLogOffset(log.length),
    ): readonly SessionEvent[] {
      return Object.freeze(log.slice(fromSeq, toSeqExclusive));
    },
    evaluateState<S>(def: {
      readonly init: (h: SessionHeader, inherited: SessionLogOffset) => S;
      readonly apply: (s: S, e: SessionEvent) => S;
    }): S {
      let entry = stateCache.get(def);
      if (entry === undefined) {
        entry = { seq: 0, value: def.init(header, SessionLogOffset(0)) };
        stateCache.set(def, entry);
      }
      let current = entry.value as S;
      while (entry.seq < log.length) {
        const evt = log[entry.seq];
        if (evt !== undefined) {
          current = def.apply(current, evt);
        }
        entry.seq += 1;
      }
      entry.value = current;
      return current;
    },
    async fork(): Promise<never> {
      throw new Error('fork unsupported in test shim');
    },
  };

  return Session.fromData(
    {
      header,
      inheritedEventCount: SessionLogOffset(0),
      get seq(): SessionLogOffset {
        return SessionLogOffset(log.length);
      },
      get isEmpty(): boolean {
        return log.length === 0;
      },
      readEvents: readonlyView.readEvents,
      eventAt: readonlyView.eventAt,
      snapshotEvents: readonlyView.snapshotEvents,
      evaluateState: readonlyView.evaluateState,
      fork: readonlyView.fork,
      append(events: readonly SessionEvent[]): void {
        log.push(...events);
      },
      async flush(): Promise<void> {
        // no-op
      },
      async close(): Promise<void> {
        // no-op
      },
      readonlyView() {
        return readonlyView;
      },
    },
    { mode: 'create' },
  );
}

interface InMemoryAssetsHarness {
  readonly service: VirtualismAssetsServiceFace;
  readonly layers: Map<LayerId, PromptLayerDef>;
  readonly putCasBlob: (
    bytes: Uint8Array,
    mimeType: string,
    label: string,
    tags?: readonly string[],
  ) => MediaAssetSummary;
  readonly putWorkspaceBinary: (
    scope: WorkspaceScope,
    ownerId: LayerId,
    relPath: string,
    bytes: Uint8Array,
  ) => AssetUri;
}

function createInMemoryAssets(): InMemoryAssetsHarness {
  const layers = new Map<LayerId, PromptLayerDef>();
  const casBlobs = new Map<CasSha256, { readonly bytes: Uint8Array; readonly mimeType: string }>();
  const mediaIndex = new Map<CasSha256, MediaAssetSummary>();
  const unitFiles = new Map<string, Map<WorkspaceRelPath, string | Uint8Array>>();
  interface InMemoryGitCommit {
    readonly sha: string;
    readonly summary: WorkspaceGitCommitSummary;
    readonly tree: ReadonlyMap<WorkspaceRelPath, string | Uint8Array>;
  }
  const gitRepos = new Map<string, InMemoryGitCommit[]>();
  let workspaceRevision = 1;
  let gitCommitSeq = 0;

  const unitKey = (scope: WorkspaceScope, ownerId: LayerId): string => `${scope}:${ownerId}`;

  const cloneFileTree = (
    files: ReadonlyMap<WorkspaceRelPath, string | Uint8Array>,
  ): Map<WorkspaceRelPath, string | Uint8Array> => {
    const copy = new Map<WorkspaceRelPath, string | Uint8Array>();
    for (const [k, v] of files.entries()) {
      copy.set(k, typeof v === 'string' ? v : new Uint8Array(v));
    }
    return copy;
  };

  const diffInMemoryTrees = (
    base: ReadonlyMap<WorkspaceRelPath, string | Uint8Array>,
    current: ReadonlyMap<WorkspaceRelPath, string | Uint8Array>,
  ): readonly WorkspaceGitFileChange[] => {
    const changes: WorkspaceGitFileChange[] = [];
    for (const [path, curVal] of current.entries()) {
      const prevVal = base.get(path);
      if (prevVal === undefined) {
        changes.push({ path, status: 'untracked' });
      } else if (
        typeof curVal === 'string' && typeof prevVal === 'string'
          ? curVal !== prevVal
          : Buffer.compare(Buffer.from(curVal), Buffer.from(prevVal)) !== 0
      ) {
        changes.push({ path, status: 'modified' });
      }
    }
    for (const path of base.keys()) {
      if (!current.has(path)) {
        changes.push({ path, status: 'deleted' });
      }
    }
    return changes;
  };

  const buildInMemoryGitStatus = (
    scope: WorkspaceScope,
    ownerId: LayerId,
  ): WorkspaceGitStatusSnapshot => {
    const key = unitKey(scope, ownerId);
    const commits = gitRepos.get(key);
    const unitDir = `/memory/workspace/${scope}s/${ownerId}`;
    if (commits === undefined) {
      return {
        kind: 'uninitialized',
        scope,
        ownerId,
        unitDir,
        gitVersion: 'git version 2.45.0 (in-memory)',
      };
    }
    const head = commits[0];
    const files = ensureUnitMap(scope, ownerId);
    const changes = diffInMemoryTrees(head?.tree ?? new Map(), files);
    return {
      kind: 'ready',
      scope,
      ownerId,
      unitDir,
      gitVersion: 'git version 2.45.0 (in-memory)',
      headSha: head?.sha ?? null,
      currentBranch: 'main',
      detached: false,
      aheadCount: 0,
      behindCount: 0,
      dirty: changes.length > 0,
      changes,
      branches: [{ name: 'main', current: true }],
      remotes: [],
      recentCommits: commits.map((c) => c.summary),
    };
  };

  const pushInMemoryCommit = (
    scope: WorkspaceScope,
    ownerId: LayerId,
    subject: string,
    snapshotKind: WorkspaceGitSnapshotKind,
    extra?: Readonly<{
      readonly studioSessionId?: SessionId;
      readonly studioTurn?: number;
      readonly preTurnBaseSha?: string;
      readonly restoredFromSha?: string;
    }>,
  ): string | undefined => {
    const key = unitKey(scope, ownerId);
    const commits = gitRepos.get(key);
    if (commits === undefined) {
      return undefined;
    }
    const files = ensureUnitMap(scope, ownerId);
    const head = commits[0];
    if (head !== undefined && diffInMemoryTrees(head.tree, files).length === 0) {
      return undefined;
    }
    gitCommitSeq += 1;
    const sha = createHash('sha1').update(`${key}:${gitCommitSeq}:${subject}`).digest('hex');
    const summary: WorkspaceGitCommitSummary = {
      sha,
      shortSha: sha.slice(0, 7),
      subject,
      authorName: 'Virtualism Studio',
      committedAtMs: 1700000000000 + gitCommitSeq * 1000,
      snapshotKind,
      ...(extra?.studioSessionId !== undefined ? { studioSessionId: extra.studioSessionId } : {}),
      ...(extra?.studioTurn !== undefined ? { studioTurn: extra.studioTurn } : {}),
      ...(extra?.preTurnBaseSha !== undefined ? { preTurnBaseSha: extra.preTurnBaseSha } : {}),
      ...(extra?.restoredFromSha !== undefined ? { restoredFromSha: extra.restoredFromSha } : {}),
    };
    commits.unshift({ sha, summary, tree: cloneFileTree(files) });
    return sha;
  };

  const ensureUnitMap = (
    scope: WorkspaceScope,
    ownerId: LayerId,
  ): Map<WorkspaceRelPath, string | Uint8Array> => {
    const key = unitKey(scope, ownerId);
    let found = unitFiles.get(key);
    if (found === undefined) {
      found = new Map();
      unitFiles.set(key, found);
    }
    return found;
  };

  const recompileUnit = (scope: WorkspaceScope, ownerId: LayerId): void => {
    const files = ensureUnitMap(scope, ownerId);
    const existing = layers.get(ownerId);
    const sections: Record<string, { readonly slot: 'body'; readonly content: string }> = {
      ...(existing?.sections as Record<
        string,
        { readonly slot: 'body'; readonly content: string }
      >),
    };
    for (const k of Object.keys(sections)) {
      if (k.startsWith('prompt_')) {
        delete sections[k];
      }
    }
    const scripts: Record<string, { readonly id: string; readonly code: string }> = {};
    let uiHtml: string | undefined;
    let uiJs = '';
    const assetAliases: Record<string, AssetUri> = {};

    for (const [relPath, content] of files.entries()) {
      if (isMediaAssetPath(relPath)) {
        const uri = formatWorkspaceAssetUri(scope, ownerId, relPath);
        assetAliases[`./${relPath}`] = uri;
        assetAliases[`../${relPath}`] = uri;
      }
      if (typeof content !== 'string') {
        continue;
      }
      if (relPath.startsWith('prompts/') && relPath.endsWith('.md')) {
        const slug = relPath.slice('prompts/'.length, -'.md'.length).replace(/\//g, '-');
        sections[`prompt_${slug}`] = { slot: 'body', content };
      } else if (relPath.startsWith('scripts/') && relPath.endsWith('.js')) {
        const slug = relPath.slice('scripts/'.length, -'.js'.length).replace(/\//g, '_');
        scripts[slug] = { id: slug, code: content };
      } else if (relPath === 'ui/index.html') {
        uiHtml = content;
      } else if (relPath === 'ui/stage.js') {
        uiJs = content;
      }
    }

    const baseTitle = existing?.title ?? ownerId;
    const nextLayer = parsePromptLayerDef({
      id: ownerId,
      kind: scope === 'project' ? 'vrecipe' : 'vlayer',
      title: baseTitle,
      version: existing?.version ?? '1.0.0',
      ...(existing?.summary !== undefined ? { summary: existing.summary } : {}),
      ...(existing?.includes !== undefined ? { includes: existing.includes } : {}),
      ...(existing?.state !== undefined ? { state: existing.state } : {}),
      ...(existing?.capabilities !== undefined ? { capabilities: existing.capabilities } : {}),
      ...(Object.keys(sections).length > 0 ? { sections } : {}),
      ...(Object.keys(scripts).length > 0 ? { scripts } : {}),
      ...(uiHtml !== undefined
        ? {
            sandboxUi: {
              mode: 'stage',
              entryPath: parseWorkspaceRelPath('ui/index.html'),
              html: uiJs.length > 0 ? `${uiHtml}\n<script>${uiJs}</script>` : uiHtml,
              ...(Object.keys(assetAliases).length > 0 ? { assetAliases } : {}),
            },
          }
        : {}),
    });
    layers.set(ownerId, nextLayer);
    workspaceRevision += 1;
  };

  const buildUnitSnapshot = (
    scope: WorkspaceScope,
    ownerId: LayerId,
  ): WorkspaceUnitSnapshot | undefined => {
    const layer = layers.get(ownerId);
    const files = unitFiles.get(unitKey(scope, ownerId));
    if (layer === undefined && files === undefined) {
      return undefined;
    }
    const expectedScope: WorkspaceScope =
      layer !== undefined ? (isTopLevelProject(layer) ? 'project' : 'module') : scope;
    if (expectedScope !== scope && files === undefined) {
      return undefined;
    }
    const tree: WorkspaceEntryNode[] = [];
    for (const [relPath, val] of (files ?? new Map()).entries()) {
      const sizeBytes = typeof val === 'string' ? Buffer.byteLength(val, 'utf8') : val.byteLength;
      tree.push({
        kind: 'file',
        name: relPath.split('/').pop() ?? relPath,
        relPath,
        role: classifyWorkspaceFileRole(relPath),
        sizeBytes,
        updatedAtMs: 1700000000000,
        isBinary: typeof val !== 'string',
        mimeType: inferWorkspaceMimeType(relPath),
        ...(isMediaAssetPath(relPath)
          ? { assetUri: formatWorkspaceAssetUri(scope, ownerId, relPath) }
          : {}),
      });
    }
    return {
      scope,
      ownerId,
      revision: workspaceRevision,
      compiledLayers: layer !== undefined ? [layer] : [],
      tree,
      sourceMap: {
        scope,
        ownerId,
        manifestPath: parseWorkspaceRelPath(scope === 'project' ? 'project.yaml' : 'layer.yaml'),
        sections: {},
        triggers: {},
        actors: {},
        openings: {},
        tables: {},
        scripts: {},
        uiFiles: [],
      },
      diagnostics: [],
    };
  };

  const putCasBlob = (
    bytes: Uint8Array,
    mimeType: string,
    label: string,
    tags: readonly string[] = [],
  ): MediaAssetSummary => {
    const sha256 = parseCasSha256(createHash('sha256').update(bytes).digest('hex'));
    casBlobs.set(sha256, { bytes, mimeType });
    const summary: MediaAssetSummary = {
      sha256,
      uri: formatCasAssetUri(sha256),
      mimeType,
      sizeBytes: bytes.byteLength,
      label,
      tags: [...tags],
      createdAtMs: Date.now(),
    };
    mediaIndex.set(sha256, summary);
    return summary;
  };

  const putWorkspaceBinary = (
    scope: WorkspaceScope,
    ownerId: LayerId,
    rawRelPath: string,
    bytes: Uint8Array,
  ): AssetUri => {
    const relPath = parseWorkspaceRelPath(rawRelPath);
    const files = ensureUnitMap(scope, ownerId);
    files.set(relPath, bytes);
    recompileUnit(scope, ownerId);
    return formatWorkspaceAssetUri(scope, ownerId, relPath);
  };

  const service: VirtualismAssetsServiceFace = {
    listAssets() {
      return {
        packages: [],
        layers: [...layers.values()],
        pendingCodeTrust: [],
        media: [...mediaIndex.values()],
      };
    },
    getLayer(id) {
      return layers.get(id);
    },
    listLayers() {
      return [...layers.values()];
    },
    saveLayer(layer) {
      const validated = parsePromptLayerDef(layer);
      layers.set(validated.id, validated);
      const scope: WorkspaceScope = isTopLevelProject(validated) ? 'project' : 'module';
      const files = ensureUnitMap(scope, validated.id);
      const manifestRel = parseWorkspaceRelPath(
        scope === 'project' ? 'project.yaml' : 'layer.yaml',
      );
      if (!files.has(manifestRel)) {
        files.set(manifestRel, `title: ${validated.title}\nversion: ${validated.version}\n`);
      }
      return validated;
    },
    saveLayersBatch(batch) {
      return batch.map((item) => service.saveLayer(item));
    },
    deleteLayer(id) {
      unitFiles.delete(unitKey('project', id));
      unitFiles.delete(unitKey('module', id));
      return layers.delete(id);
    },
    deleteLayerWithOptions(id, options) {
      const deletedLocalLayerIds: LayerId[] = [];
      if (options?.cascadeProjectLocal === true) {
        for (const [candidateId, candidate] of [...layers.entries()]) {
          if (candidate.ownerProjectId === id && candidateId !== id) {
            layers.delete(candidateId);
            deletedLocalLayerIds.push(candidateId);
          }
        }
      }
      const deleted = service.deleteLayer(id);
      return { deleted, deletedLocalLayerIds };
    },
    async readCasAsset(sha256) {
      return casBlobs.get(sha256);
    },
    async readAsset(uri) {
      if (isCasAssetUri(uri)) {
        return casBlobs.get(extractCasSha256(uri));
      }
      if (isWorkspaceAssetUri(uri)) {
        const loc = extractWorkspaceAssetLocation(uri);
        const val = unitFiles.get(unitKey(loc.scope, loc.ownerId))?.get(loc.relPath);
        if (val === undefined) {
          return undefined;
        }
        const bytes = typeof val === 'string' ? new TextEncoder().encode(val) : val;
        return {
          bytes,
          mimeType: inferWorkspaceMimeType(loc.relPath),
        };
      }
      return undefined;
    },
    async listMediaAssets() {
      return [...mediaIndex.values()];
    },
    getWorkspaceRevision() {
      return {
        workspaceRevision,
        unitRevisions: {},
      };
    },
    getWorkspaceSnapshot(scope, ownerId) {
      return buildUnitSnapshot(scope, ownerId);
    },
    async readWorkspaceFile(scope, ownerId, relPath) {
      const val = unitFiles.get(unitKey(scope, ownerId))?.get(relPath);
      if (val === undefined) {
        throw new DomainError('FILE_NOT_FOUND', `File "${relPath}" was not found`);
      }
      const role = classifyWorkspaceFileRole(relPath);
      const mimeType = inferWorkspaceMimeType(relPath);
      if (typeof val !== 'string' || isBinaryMediaPath(relPath)) {
        const byteSize = typeof val === 'string' ? Buffer.byteLength(val, 'utf8') : val.byteLength;
        return {
          kind: 'binary',
          relPath,
          role,
          mimeType,
          sizeBytes: byteSize,
          updatedAtMs: 1700000000000,
          assetUri: formatWorkspaceAssetUri(scope, ownerId, relPath),
        };
      }
      return {
        kind: 'text',
        relPath,
        role,
        mimeType,
        sizeBytes: Buffer.byteLength(val, 'utf8'),
        updatedAtMs: 1700000000000,
        content: val,
      };
    },
    async writeWorkspaceTextFile(input) {
      const files = ensureUnitMap(input.scope, input.ownerId);
      files.set(input.relPath, input.content);
      recompileUnit(input.scope, input.ownerId);
      const snapshot = buildUnitSnapshot(input.scope, input.ownerId);
      if (snapshot === undefined) {
        throw new Error('Expected snapshot after write');
      }
      return {
        relPath: input.relPath,
        sizeBytes: Buffer.byteLength(input.content, 'utf8'),
        updatedAtMs: 1700000000000,
        snapshot,
      };
    },
    async createWorkspaceDirectory(scope, ownerId, relPath) {
      ensureUnitMap(scope, ownerId);
      const snapshot = buildUnitSnapshot(scope, ownerId);
      if (snapshot === undefined) {
        throw new Error('Expected snapshot');
      }
      return { relPath, snapshot };
    },
    async moveWorkspaceEntry(input) {
      const files = ensureUnitMap(input.scope, input.ownerId);
      const existing = files.get(input.fromPath);
      if (existing === undefined) {
        throw new DomainError('FILE_NOT_FOUND', `Source "${input.fromPath}" not found`);
      }
      if (files.has(input.toPath) && input.overwrite !== true) {
        throw new DomainError('FILE_ALREADY_EXISTS', `Destination "${input.toPath}" exists`);
      }
      files.delete(input.fromPath);
      files.set(input.toPath, existing);
      recompileUnit(input.scope, input.ownerId);
      const snapshot = buildUnitSnapshot(input.scope, input.ownerId);
      if (snapshot === undefined) {
        throw new Error('Expected snapshot');
      }
      return { fromPath: input.fromPath, toPath: input.toPath, snapshot };
    },
    async deleteWorkspaceEntry(scope, ownerId, relPath) {
      if (relPath === 'project.yaml' || relPath === 'layer.yaml') {
        throw new DomainError('CANNOT_DELETE_MANIFEST', 'Cannot delete root manifest');
      }
      const files = ensureUnitMap(scope, ownerId);
      const deleted = files.delete(relPath);
      recompileUnit(scope, ownerId);
      const snapshot = buildUnitSnapshot(scope, ownerId);
      if (snapshot === undefined) {
        throw new Error('Expected snapshot');
      }
      return { deleted, snapshot };
    },
    async createWorkspaceUnit(input) {
      const unitId = input.id ?? parseLayerId('auto-unit');
      if (layers.has(unitId)) {
        throw new DomainError('UNIT_ALREADY_EXISTS', `Unit "${unitId}" already exists`);
      }
      const layer = parsePromptLayerDef({
        id: unitId,
        kind: input.scope === 'project' ? 'vrecipe' : 'vlayer',
        title: input.title,
        version: '1.0.0',
        ...(input.summary !== undefined ? { summary: input.summary } : {}),
        ...(input.includes !== undefined && input.includes.length > 0
          ? { includes: [...input.includes] }
          : {}),
      });
      layers.set(unitId, layer);
      const files = ensureUnitMap(input.scope, unitId);
      const manifestRel = parseWorkspaceRelPath(
        input.scope === 'project' ? 'project.yaml' : 'layer.yaml',
      );
      files.set(manifestRel, `title: ${input.title}\nversion: 1.0.0\n`);
      workspaceRevision += 1;
      const snapshot = buildUnitSnapshot(input.scope, unitId);
      if (snapshot === undefined) {
        throw new Error('Expected snapshot');
      }
      return { layer, snapshot };
    },
    async getWorkspaceGitStatus(input) {
      return buildInMemoryGitStatus(input.scope, input.ownerId);
    },
    async initWorkspaceGit(input) {
      const key = unitKey(input.scope, input.ownerId);
      if (!gitRepos.has(key)) {
        gitRepos.set(key, []);
        pushInMemoryCommit(
          input.scope,
          input.ownerId,
          input.message ?? '[Init] Enable version control',
          'init',
        );
      }
      return { status: buildInMemoryGitStatus(input.scope, input.ownerId) };
    },
    async restoreWorkspaceGit(input) {
      const key = unitKey(input.scope, input.ownerId);
      const commits = gitRepos.get(key);
      if (commits === undefined) {
        throw new DomainError('GIT_NOT_INITIALIZED', 'Git not initialized');
      }
      const target = commits.find(
        (c) => c.sha === input.targetSha || c.sha.startsWith(input.targetSha),
      );
      if (target === undefined) {
        throw new DomainError('GIT_COMMIT_NOT_FOUND', `Commit "${input.targetSha}" not found`);
      }
      const preRestoreCommitSha = pushInMemoryCommit(
        input.scope,
        input.ownerId,
        '[Auto-Guard] Unsaved edits before restore',
        'pre-restore',
      );
      unitFiles.set(key, cloneFileTree(target.tree));
      recompileUnit(input.scope, input.ownerId);
      const restoreCommitSha = pushInMemoryCommit(
        input.scope,
        input.ownerId,
        input.message ?? `[Restore] Restore version ${target.summary.shortSha}`,
        'restore',
        { restoredFromSha: target.sha },
      );
      const workspaceSnapshot = buildUnitSnapshot(input.scope, input.ownerId);
      if (workspaceSnapshot === undefined) {
        throw new Error('Expected snapshot after restore');
      }
      return {
        restored: restoreCommitSha !== undefined,
        ...(preRestoreCommitSha !== undefined ? { preRestoreCommitSha } : {}),
        ...(restoreCommitSha !== undefined ? { restoreCommitSha } : {}),
        status: buildInMemoryGitStatus(input.scope, input.ownerId),
        workspaceSnapshot,
        workspaceRevision,
      };
    },
    async prepareStudioTurnGitGuard(input) {
      const key = unitKey(input.scope, input.ownerId);
      const commits = gitRepos.get(key);
      if (commits === undefined) {
        return { tracked: false, preTurnBaseSha: null };
      }
      const guardCommitSha = pushInMemoryCommit(
        input.scope,
        input.ownerId,
        '[Auto-Guard] Before AI edit',
        'pre-ai',
        { studioSessionId: input.sessionId, studioTurn: input.turn },
      );
      const headSha = commits[0]?.sha ?? null;
      return {
        tracked: true,
        preTurnBaseSha: guardCommitSha ?? headSha,
        ...(guardCommitSha !== undefined ? { guardCommitSha } : {}),
      };
    },
    async finalizeStudioTurnGitSnapshot(input) {
      const key = unitKey(input.scope, input.ownerId);
      if (!gitRepos.has(key)) {
        return { committed: false };
      }
      const subject =
        input.promptSummary !== undefined && input.promptSummary.trim().length > 0
          ? `[AI] ${input.promptSummary.trim()}`
          : '[AI] Studio workspace update';
      const commitSha = pushInMemoryCommit(input.scope, input.ownerId, subject, 'ai-turn', {
        studioSessionId: input.sessionId,
        studioTurn: input.turn,
        ...(input.preTurnBaseSha !== null ? { preTurnBaseSha: input.preTurnBaseSha } : {}),
      });
      return {
        committed: commitSha !== undefined,
        ...(commitSha !== undefined ? { commitSha } : {}),
      };
    },
    async approveCodeTrust() {
      throw new Error('not implemented');
    },
    async exportBundle() {
      throw new Error('not implemented');
    },
  };

  return { service, layers, putCasBlob, putWorkspaceBinary };
}

function createInMemoryRpcRegistry(): VirtualismRpcRegistryFace {
  const routes = new Map<
    string,
    {
      readonly reqSchema: z.ZodType<unknown>;
      readonly resSchema: z.ZodType<unknown>;
      readonly handler: VirtualismRpcHandler<unknown, unknown>;
    }
  >();

  return {
    register<Req, Res>(
      endpoint: string,
      reqSchema: z.ZodType<Req>,
      resSchema: z.ZodType<Res>,
      handler: VirtualismRpcHandler<Req, Res>,
    ): () => void {
      routes.set(endpoint, {
        reqSchema,
        resSchema,
        handler: handler as VirtualismRpcHandler<unknown, unknown>,
      });
      return () => {
        routes.delete(endpoint);
      };
    },
    async dispatch(endpoint: string, payload: unknown, signal: AbortSignal): Promise<unknown> {
      const entry = routes.get(endpoint);
      if (entry === undefined) {
        throw new DomainError('RPC_NOT_FOUND', `Unknown endpoint "${endpoint}"`);
      }
      const parsedReq = entry.reqSchema.parse(payload);
      const rawRes = await entry.handler(parsedReq, signal);
      return entry.resSchema.parse(rawRes);
    },
    listEndpoints(): readonly string[] {
      return [...routes.keys()].sort();
    },
  };
}

interface FakeAgentRegistryHarness {
  readonly registry: AgentRegistry;
  readonly agents: Map<SessionId, Agent>;
  readonly selectedModels: Map<SessionId, { readonly provider: string; readonly model: string }>;
  readonly detachAll: () => void;
}

function createFakeAgentRegistry(
  ctx: Context,
  options?: Readonly<{ readonly emitAgentCreated?: boolean }>,
): FakeAgentRegistryHarness {
  const agents = new Map<SessionId, Agent>();
  const selectedModels = new Map<
    SessionId,
    { readonly provider: string; readonly model: string }
  >();
  const detachers: Array<() => void> = [];

  const makeAgent = (session: Session): Agent => ({
    id: session.id,
    options: {},
    session,
    model: {
      current: () => selectedModels.get(session.id),
      select: (sel: { readonly provider: string; readonly model: string }) => {
        selectedModels.set(session.id, sel);
      },
    },
    inbox: {
      nextTurn: [],
      nextStep: [],
      clear: () => {
        // no-op
      },
      append: () => {
        // no-op
      },
      prepend: () => {
        // no-op
      },
      replace: () => false,
      remove: () => false,
      splice: () => [],
    },
    status: 'running',
    ctx,
    cancel: () => {
      // no-op
    },
    whenIdle: async () => {
      // no-op
    },
    runMaintenance: async (task) => task(new AbortController().signal),
    send: () => {
      // no-op
    },
    followup: () => {
      // no-op
    },
    steer: () => {
      // no-op
    },
    inject: () => {
      // no-op
    },
  });

  const registry = {
    async create(createOpts: CreateAgentOptions): Promise<AgentHandle> {
      const session = createInMemorySession(createOpts.sessionId);
      const detach = ctx.sessions.enter(session);
      detachers.push(detach);
      ctx.sessions.announce(session);

      const agent = makeAgent(session);
      agents.set(session.id, agent);

      const commit = await createOpts.setup?.(agent.ctx, agent);
      commit?.commit();

      if (options?.emitAgentCreated !== false) {
        await agentEvents(ctx, agent).serial('agent/created', {
          source: 'startup',
        });
      }

      return {
        agent,
        release: () => {
          // no-op
        },
      } as unknown as AgentHandle;
    },
    async resume(resumeOpts: ResumeAgentOptions): Promise<AgentHandle> {
      const existing = agents.get(resumeOpts.resumeSessionId);
      if (existing === undefined) {
        throw new Error(`Persisted session "${resumeOpts.resumeSessionId}" does not exist`);
      }
      return {
        agent: existing,
        release: () => {
          // no-op
        },
      } as unknown as AgentHandle;
    },
  } as unknown as AgentRegistry;

  return {
    registry,
    agents,
    selectedModels,
    detachAll: () => {
      for (const fn of detachers) {
        fn();
      }
    },
  };
}

function makeToolExec(
  ctx: Context,
  agent: Agent,
  callId: string,
  name: string,
  args: unknown,
): ToolRunContext {
  return {
    ctx,
    agent,
    callId,
    name,
    args,
    signal: new AbortController().signal,
    concludeTurn: () => {
      // no-op
    },
  } as unknown as ToolRunContext;
}

interface CapturedSystemPromptSection {
  readonly name: string;
  readonly order: number;
  readonly complete?: boolean;
  readonly interpolate?: boolean;
  readonly text: () => string;
}

async function bootBaseContext(): Promise<{
  readonly ctx: Context;
  readonly registeredSections: CapturedSystemPromptSection[];
}> {
  const ctx = new Context();
  const registeredSections: CapturedSystemPromptSection[] = [];
  Reflect.set(ctx, 'systemPrompt', {
    section(def: CapturedSystemPromptSection) {
      registeredSections.push(def);
      return () => {
        const idx = registeredSections.indexOf(def);
        if (idx !== -1) {
          registeredSections.splice(idx, 1);
        }
      };
    },
  });
  await ctx.plugin(SessionStore).await();
  await ctx.plugin(SessionProjectionRegistry).await();
  await ctx.plugin(VirtualismPromptsService).await();
  return { ctx, registeredSections };
}

describe('VirtualismStudioAgent, scoped Studio tools, and multimodal hydration', () => {
  it('handles studio/createSession, studio/setWorkspaceContext, projection wire view, and strict tool/prompt isolation', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'vt-studio-agent-test-'));
    const { ctx, registeredSections } = await bootBaseContext();
    const fakeAgents = createFakeAgentRegistry(ctx, { emitAgentCreated: false });

    try {
      const worldStateHandle = await ctx.sessionProjections.register(
        createVirtualismWorldStateProjection(),
      );
      const assets = createInMemoryAssets();
      assets.service.saveLayer(
        parsePromptLayerDef({
          id: parseLayerId('clockwork-atelier'),
          version: '1.0.0',
          title: 'Clockwork Atelier',
          kind: 'vrecipe',
        }),
      );

      const validatedModels: Array<{ readonly provider: string; readonly model: string }> = [];
      const renamedTitles = new Map<SessionId, string>();

      const studioAgent = new VirtualismStudioAgent({
        assets: assets.service,
        prompts: ctx.virtualismPrompts,
        sessions: ctx.sessions,
        agents: fakeAgents.registry,
        sandboxRunner: new SandboxScriptRunner(),
        sessionCwd: join(tempDir, 'studio-cwd'),
        getSessionTitle: () => ({
          rename(session: Session, title: string) {
            renamedTitles.set(session.id, title);
          },
        }),
        validateModelSelection: async (sel) => {
          validatedModels.push(sel);
        },
      });

      const disposeHooks = ctx.virtualismPrompts.registerStudioAgentHooks(
        studioAgent.lifecycleHooks,
      );
      const rpc = createInMemoryRpcRegistry();
      const disposeRpc = registerStudioRpcHandlers(rpc, studioAgent);

      expect(rpc.listEndpoints()).toEqual(['studio/createSession', 'studio/setWorkspaceContext']);

      const signal = new AbortController().signal;

      // Reject incomplete model override
      await expect(
        studioAgent.createSession({ provider: 'deepseek' }, signal),
      ).rejects.toMatchObject({ code: 'INVALID_MODEL_SELECTION' });

      // Create Studio session via RPC without explicit title -> must NOT pin title via rename()
      // so @deepseek-ai/dsh-session-title can auto-derive a distinct title from the first prompt.
      const created = VIRTUALISM_RPC_SCHEMAS['studio/createSession'].response.parse(
        await rpc.dispatch(
          'studio/createSession',
          {
            activeProjectId: 'clockwork-atelier',
            provider: 'deepseek',
            model: 'deepseek-chat',
          },
          signal,
        ),
      );
      expect(created.sessionId).toMatch(/^vt-studio-/);
      expect(created.title).toBe('Studio: Clockwork Atelier');
      expect(validatedModels).toEqual([{ provider: 'deepseek', model: 'deepseek-chat' }]);
      expect(fakeAgents.selectedModels.get(created.sessionId)).toEqual({
        provider: 'deepseek',
        model: 'deepseek-chat',
      });
      expect(renamedTitles.has(created.sessionId)).toBe(false);

      // Whitespace-only title passed directly to createSession also leaves the session unpinned
      const blankTitleCreated = await studioAgent.createSession(
        {
          activeProjectId: parseLayerId('clockwork-atelier'),
          title: '   ',
        },
        signal,
      );
      expect(blankTitleCreated.title).toBe('Studio: Clockwork Atelier');
      expect(renamedTitles.has(blankTitleCreated.sessionId)).toBe(false);

      // Explicit non-empty title DOES pin via sessionTitle.rename()
      const explicitCreated = VIRTUALISM_RPC_SCHEMAS['studio/createSession'].response.parse(
        await rpc.dispatch(
          'studio/createSession',
          {
            activeProjectId: 'clockwork-atelier',
            title: '  Custom Boss Encounter  ',
          },
          signal,
        ),
      );
      expect(explicitCreated.title).toBe('Custom Boss Encounter');
      expect(renamedTitles.get(explicitCreated.sessionId)).toBe('Custom Boss Encounter');

      const studioSession = ctx.sessions.get(created.sessionId);
      expect(studioSession).toBeDefined();
      if (studioSession === undefined) {
        throw new Error('Expected studio session to be entered in SessionStore');
      }
      expect(ctx.virtualismPrompts.isStudioSession(studioSession)).toBe(true);
      const initialLock = ctx.virtualismPrompts.studioSessionStateOf(studioSession);
      expect(initialLock?.activeProjectId).toBe(parseLayerId('clockwork-atelier'));
      expect(initialLock?.focusedLayerId).toBeUndefined();

      // Update workspace context via RPC
      const updated = VIRTUALISM_RPC_SCHEMAS['studio/setWorkspaceContext'].response.parse(
        await rpc.dispatch(
          'studio/setWorkspaceContext',
          {
            sessionId: created.sessionId,
            activeProjectId: 'clockwork-atelier',
            focusedLayerId: 'npc-roster',
          },
          signal,
        ),
      );
      expect(updated).toEqual({ updated: true });
      const updatedLock = ctx.virtualismPrompts.studioSessionStateOf(studioSession);
      expect(updatedLock?.activeProjectId).toBe(parseLayerId('clockwork-atelier'));
      expect(updatedLock?.focusedLayerId).toBe(parseLayerId('npc-roster'));
      expect(updatedLock?.createdAtMs).toBe(initialLock?.createdAtMs);

      // Verify wire snapshot on SessionProjectionRegistry carries virtualismStudioSession
      const wireSnapshot = ctx.sessionProjections.snapshot(studioSession);
      expect(wireSnapshot.values['virtualismStudioSession']).toEqual(updatedLock);

      // Verify unknown session rejects with SESSION_NOT_FOUND
      await expect(
        studioAgent.setWorkspaceContext({ sessionId: SessionId('nonexistent-studio') }, signal),
      ).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });

      // Create Story Play session and verify NOT_STUDIO_SESSION rejection
      const storyHandle = await fakeAgents.registry.create({
        sessionId: SessionId('vt-story-1'),
        setup: (_agentCtx, agent) => {
          appendPluginRecord(agent.session, PLUGIN_RECORD_TYPES.scenarioLock, {
            schemaVersion: 1,
            scenarioId: parseScenarioId('clockwork-atelier'),
            compiledTier0: 'STORY_PREFIX',
            characterSnapshots: {},
            initialWorldState: { hp: 10 },
            hasStateTracking: true,
            enableGenerativeA2UI: true,
            activeToolNames: ['commit_turn_effects', 'render_a2ui', 'resolve_mechanic'],
            mode: 'dm',
            tailPlacement: 'after-user',
          });
        },
      });
      await expect(
        studioAgent.setWorkspaceContext({ sessionId: storyHandle.agent.session.id }, signal),
      ).rejects.toMatchObject({ code: 'NOT_STUDIO_SESSION' });

      const liveStudioAgent = fakeAgents.agents.get(created.sessionId);
      if (liveStudioAgent === undefined) {
        throw new Error('Expected live studio agent');
      }

      // Mount Studio agent/created and verify virtualism:studio-architect mounts cleanly without colliding with virtualism:tier0
      registeredSections.length = 0;
      await agentEvents(ctx, liveStudioAgent).serial('agent/created', { source: 'startup' });
      expect(registeredSections.map((s) => s.name)).toEqual(['virtualism:studio-architect']);
      const studioSection = registeredSections[0];
      expect(studioSection?.complete).toBe(true);
      expect(studioSection?.order).toBe(0);
      expect(studioSection?.interpolate).toBe(false);
      const assembledStudioPrompt = studioSection?.text() ?? '';
      expect(assembledStudioPrompt).toContain('<studio_architect_role>');
      expect(assembledStudioPrompt).toContain('<studio_element_mentions>');
      expect(assembledStudioPrompt).toContain('@section:<sectionId>');
      expect(assembledStudioPrompt).toContain('@state:<fieldPath>');
      expect(assembledStudioPrompt).toContain('@ui:<layerId>');
      expect(assembledStudioPrompt).toContain('mode: "stage"');
      expect(assembledStudioPrompt).toContain('mode: "sidebar"');
      expect(assembledStudioPrompt).toContain('mode: "hud"');
      expect(assembledStudioPrompt).toContain('snap.turns');
      expect(assembledStudioPrompt).toContain('window.Virtualism.sendPrompt');
      expect(assembledStudioPrompt).toContain('window.Virtualism.cancelTurn');
      expect(assembledStudioPrompt).toContain('window.Virtualism.regenerateTurn');
      expect(assembledStudioPrompt).toContain('window.Virtualism.onState');
      expect(assembledStudioPrompt).toContain('visually isolated from the host workspace theme');
      expect(assembledStudioPrompt).toContain(':root { color-scheme: dark }');
      expect(assembledStudioPrompt).toContain('font: inherit');
      expect(assembledStudioPrompt).toContain('var(--vt-host-surface-canvas)');
      expect(assembledStudioPrompt).toContain('data-vt-theme-sync="host"');
      expect(assembledStudioPrompt).not.toContain('STORY_PREFIX');

      // Story agent/created mounts virtualism:tier0 (not virtualism:studio-architect)
      registeredSections.length = 0;
      await agentEvents(ctx, storyHandle.agent).serial('agent/created', { source: 'startup' });
      expect(registeredSections.map((s) => s.name)).toEqual(['virtualism:tier0']);
      expect(registeredSections[0]?.text()).toBe('STORY_PREFIX');

      // Strict Tool Isolation between Story tools and Studio tools
      const mechanics = new VirtualismMechanicsRegistry(ctx);
      const storyTools = createVirtualismTools({
        sessions: ctx.sessions,
        prompts: ctx.virtualismPrompts,
        mechanics,
        worldStateHandle,
      });

      // Studio session sees all 6 studio_* tools and ZERO story tools
      expect(studioAgent.toolRegistry.getAll(liveStudioAgent).map((t) => t.name)).toEqual([
        ...STUDIO_TOOL_NAMES,
      ]);
      for (const toolName of STUDIO_TOOL_NAMES) {
        expect(studioAgent.toolRegistry.get(toolName, liveStudioAgent)?.name).toBe(toolName);
      }
      expect(storyTools.toolRegistry.getAll(liveStudioAgent)).toEqual([]);
      expect(
        storyTools.toolRegistry.get(COMMIT_TURN_EFFECTS_TOOL_NAME, liveStudioAgent),
      ).toBeUndefined();
      expect(storyTools.toolRegistry.get(RENDER_A2UI_TOOL_NAME, liveStudioAgent)).toBeUndefined();
      expect(
        storyTools.toolRegistry.get(RESOLVE_MECHANIC_TOOL_NAME, liveStudioAgent),
      ).toBeUndefined();

      // Story session sees all 3 story tools and ZERO studio_* tools
      expect(storyTools.toolRegistry.getAll(storyHandle.agent).map((t) => t.name)).toEqual([
        COMMIT_TURN_EFFECTS_TOOL_NAME,
        RENDER_A2UI_TOOL_NAME,
        RESOLVE_MECHANIC_TOOL_NAME,
      ]);
      expect(studioAgent.toolRegistry.getAll(storyHandle.agent)).toEqual([]);
      for (const toolName of STUDIO_TOOL_NAMES) {
        expect(studioAgent.toolRegistry.get(toolName, storyHandle.agent)).toBeUndefined();
      }

      // Unscoped lookups expose both sets for known-tool validation
      expect(studioAgent.toolRegistry.getAll(undefined)).toHaveLength(11);
      expect(storyTools.toolRegistry.getAll(undefined)).toHaveLength(4);

      disposeRpc();
      expect(rpc.listEndpoints()).toEqual([]);
      disposeHooks();
    } finally {
      fakeAgents.detachAll();
      await ctx.fiber.dispose();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('validates and executes all 11 workspace-jailed Studio file & domain tools (create_project, write/edit/read/list/move/delete/grep, macro rollback, readonly builtin guard, validate_project, test_mechanic)', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'vt-studio-tools-test-'));
    const { ctx } = await bootBaseContext();
    const fakeAgents = createFakeAgentRegistry(ctx);

    try {
      const assets = createInMemoryAssets();
      assets.service.saveLayer(
        parsePromptLayerDef({
          id: parseLayerId('frame-narrative-immunity'),
          kind: 'vlayer',
          title: 'Frame Narrative Immunity',
          version: '1.0.0',
          sections: {
            frame: { slot: 'preamble', content: 'Stay inside the story world.' },
          },
        }),
      );

      let savedImagesCount = 0;
      const studioAgent = new VirtualismStudioAgent({
        assets: assets.service,
        prompts: ctx.virtualismPrompts,
        sessions: ctx.sessions,
        agents: fakeAgents.registry,
        sandboxRunner: new SandboxScriptRunner(),
        getAttachments: () => ({
          async saveImages(inputs: readonly { readonly mediaType: string }[]) {
            savedImagesCount += inputs.length;
            return inputs.map((item, idx) => ({
              attachmentId: `att-read-${idx}`,
              mediaType: item.mediaType,
            }));
          },
        }),
        sessionCwd: join(tempDir, 'studio-cwd'),
      });

      const created = await studioAgent.createSession(
        { title: 'Tool Workbench' },
        new AbortController().signal,
      );
      const liveAgent = fakeAgents.agents.get(created.sessionId);
      if (liveAgent === undefined) {
        throw new Error('Expected live studio agent');
      }

      const callTool = async (
        name: (typeof STUDIO_TOOL_NAMES)[number],
        args: Record<string, unknown>,
      ): Promise<Record<string, unknown>> => {
        const tool = studioAgent.toolRegistry.get(name, liveAgent);
        if (tool === undefined) {
          throw new Error(`Missing studio tool ${name}`);
        }
        const raw = await tool.execute(
          args,
          makeToolExec(ctx, liveAgent, `call-${name}`, name, args),
        );
        return raw as Record<string, unknown>;
      };

      // 1. studio_create_project creates workspace/projects/<id>/, mounts frame-narrative-immunity by default, and focuses session
      const createProjRes = await callTool(STUDIO_CREATE_PROJECT_TOOL_NAME, {
        id: 'skyship-odyssey',
        title: 'Skyship Odyssey',
        summary: 'Floating archipelago adventure',
      });
      expect(createProjRes['ok']).toBe(true);
      expect(createProjRes['id']).toBe('skyship-odyssey');
      expect(createProjRes['includes']).toEqual(['frame-narrative-immunity']);
      expect(createProjRes['focusedInSession']).toBe(true);

      // Seed state contract on skyship-odyssey for mechanic test
      const currentProj = assets.service.getLayer(parseLayerId('skyship-odyssey'));
      if (currentProj !== undefined) {
        assets.service.saveLayer({
          ...currentProj,
          state: {
            fieldsPatch: {
              hull: { kind: 'integer', min: 0, max: 100 },
              fuel: { kind: 'integer', min: 0, max: 50 },
            },
            initialStateMerge: {
              hull: 80,
              fuel: 30,
            },
          },
        });
      }

      // 2. studio_write_file writes prompts, multi-file UI, and scripts with unified DiffHunk[]
      const writePromptRes = await callTool(STUDIO_WRITE_FILE_TOOL_NAME, {
        path: 'prompts/10-setting.md',
        content: 'Airships sail between floating archipelagos.\n',
      });
      expect(writePromptRes['ok']).toBe(true);
      expect(writePromptRes['created']).toBe(true);
      expect(writePromptRes['addedLines']).toBe(1);
      expect(Array.isArray(writePromptRes['diffs'])).toBe(true);

      // Render output preserves bounded diffs for live TavernDiffBlock rendering in StudioAgentStore
      const writeRendered = studioAgent.tools.writeFileTool.output.render(
        {},
        writePromptRes as { readonly ok: boolean } & Record<
          string,
          string | number | boolean | null
        >,
      );
      expect(extractTextContent(writeRendered)).toContain('"diffs"');

      // 3. Reject forbidden dynamic {{...}} macro in static Tier 0 prompt file
      const macroReject = await callTool(STUDIO_WRITE_FILE_TOOL_NAME, {
        path: 'prompts/bad-macro.md',
        content: 'Current hull is {{state.hull}} right now.',
      });
      expect(macroReject['ok']).toBe(false);
      expect(macroReject['errorCode']).toBe('DYNAMIC_MACRO_FORBIDDEN');

      // 4. Reject mutations on built-in read-only module @modules/frame-narrative-immunity
      const readonlyReject = await callTool(STUDIO_WRITE_FILE_TOOL_NAME, {
        path: '@modules/frame-narrative-immunity/prompts/hack.md',
        content: 'Overwrite builtin',
      });
      expect(readonlyReject['ok']).toBe(false);
      expect(readonlyReject['errorCode']).toBe('READONLY_BUILTIN_MODULE');

      // 5. studio_edit_file applies surgical search-and-replace and rejects missing targets
      const editPromptRes = await callTool(STUDIO_EDIT_FILE_TOOL_NAME, {
        path: 'prompts/10-setting.md',
        oldText: 'floating archipelagos.',
        newText: 'seven storm-lit floating archipelagos.',
      });
      expect(editPromptRes['ok']).toBe(true);
      expect(editPromptRes['editsApplied']).toBe(1);
      expect(Array.isArray(editPromptRes['diffs'])).toBe(true);

      const badEditRes = await callTool(STUDIO_EDIT_FILE_TOOL_NAME, {
        path: 'prompts/10-setting.md',
        oldText: 'nonexistent phrase',
        newText: 'replacement',
      });
      expect(badEditRes['ok']).toBe(false);
      expect(badEditRes['errorCode']).toBe('EDIT_TARGET_NOT_FOUND');

      // 6. studio_read_file returns numbered lines for text and multimodal ImageBlock for raster images
      const readTextRes = await callTool(STUDIO_READ_FILE_TOOL_NAME, {
        path: 'prompts/10-setting.md',
      });
      expect(readTextRes['ok']).toBe(true);
      expect(readTextRes['content']).toContain(
        '1: Airships sail between seven storm-lit floating archipelagos.',
      );

      assets.putWorkspaceBinary(
        'project',
        parseLayerId('skyship-odyssey'),
        'assets/portraits/captain.png',
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      );
      const readImgRes = await callTool(STUDIO_READ_FILE_TOOL_NAME, {
        path: 'assets/portraits/captain.png',
      });
      expect(readImgRes['ok']).toBe(true);
      expect(readImgRes['kind']).toBe('binary');
      expect(readImgRes['attachedAsImage']).toBe(true);
      expect(savedImagesCount).toBe(1);
      const imgRendered = studioAgent.tools.readFileTool.output.render(
        {},
        readImgRes as { readonly ok: boolean } & Record<string, string | number | boolean | null>,
      );
      expect(imgRendered.some((b) => b.type === 'image')).toBe(true);

      // 7. Write multi-file UI + script, validate stage playability & test mechanic via scriptPath
      await callTool(STUDIO_WRITE_FILE_TOOL_NAME, {
        path: 'ui/index.html',
        content: '<main><div id="log"></div><img src="../assets/portraits/captain.png" /></main>',
      });
      // Without onState(turns) + sendPrompt, studio_validate_project flags stage playability error
      const invalidStageVal = await callTool(STUDIO_VALIDATE_PROJECT_TOOL_NAME, {});
      expect(invalidStageVal['ok']).toBe(true);
      expect(invalidStageVal['valid']).toBe(false);

      // Add ui/stage.js satisfying stage playability contract -> validate_project passes!
      await callTool(STUDIO_WRITE_FILE_TOOL_NAME, {
        path: 'ui/stage.js',
        content:
          "window.Virtualism.onState((snap) => { log.textContent = String(snap.turns.length); }); window.Virtualism.sendPrompt('Sail');",
      });
      const validStageVal = await callTool(STUDIO_VALIDATE_PROJECT_TOOL_NAME, {});
      expect(validStageVal['ok']).toBe(true);
      expect(validStageVal['valid']).toBe(true);

      await callTool(STUDIO_WRITE_FILE_TOOL_NAME, {
        path: 'scripts/storm_check.js',
        content: `
          (ctx, args) => {
            const roll = ctx.dice.roll('2d6+3');
            const dc = typeof args.dc === 'number' ? args.dc : 10;
            return {
              total: roll.total,
              passed: roll.total >= dc,
              statePatch: { fuel: { $delta: -5 } },
            };
          }
        `,
      });
      const testMechRes = await callTool(STUDIO_TEST_MECHANIC_TOOL_NAME, {
        scriptPath: 'scripts/storm_check.js',
        args: { dc: 9 },
      });
      expect(testMechRes['ok']).toBe(true);
      const outcome = testMechRes['outcome'] as Record<string, unknown>;
      expect(outcome['ok']).toBe(true);
      expect((outcome['nextWorldState'] as Record<string, unknown>)['fuel']).toBe(25);

      // 8. studio_list_files, studio_grep_files, studio_move_file, studio_delete_file
      const listRes = await callTool(STUDIO_LIST_FILES_TOOL_NAME, {});
      expect(listRes['ok']).toBe(true);
      expect((listRes['entries'] as unknown[]).length).toBeGreaterThanOrEqual(5);

      const grepRes = await callTool(STUDIO_GREP_FILES_TOOL_NAME, {
        query: 'storm-lit',
      });
      expect(grepRes['ok']).toBe(true);
      expect(grepRes['matchCount']).toBe(1);

      await callTool(STUDIO_WRITE_FILE_TOOL_NAME, {
        path: 'lore/draft.md',
        content: 'Draft lore note',
      });
      const moveRes = await callTool(STUDIO_MOVE_FILE_TOOL_NAME, {
        fromPath: 'lore/draft.md',
        toPath: 'lore/islands.md',
      });
      expect(moveRes['ok']).toBe(true);

      const delRes = await callTool(STUDIO_DELETE_FILE_TOOL_NAME, {
        path: 'lore/islands.md',
      });
      expect(delRes['ok']).toBe(true);
      expect(delRes['deleted']).toBe(true);

      // Also verify @file: text and raster image mention hydration in augmentPreStepMessages
      const session = ctx.sessions.get(created.sessionId);
      if (session !== undefined) {
        const aug = await studioAgent.augmentPreStepMessages({
          session,
          turn: 1,
          step: 1,
          messages: [
            createUserMessage({
              content: [
                {
                  type: 'text',
                  text: 'Check @file:prompts/10-setting.md and @file:assets/portraits/captain.png please.',
                },
              ],
              source: { kind: 'user' },
            }),
          ],
          signal: new AbortController().signal,
        });
        const augText = extractTextContent(aug[1]?.content ?? []);
        expect(augText).toContain('<referenced_file path="prompts/10-setting.md"');
        expect(augText).toContain('seven storm-lit floating archipelagos');
        expect(augText).toContain(
          '<referenced_file path="assets/portraits/captain.png" uri="vt-asset://project/skyship-odyssey/assets/portraits/captain.png"',
        );
        expect(augText).toContain('attachedAsImage="true"');
        expect((aug[1]?.content ?? []).some((b: { type: string }) => b.type === 'image')).toBe(
          true,
        );
      }
    } finally {
      fakeAgents.detachAll();
      await ctx.fiber.dispose();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('hydrates <studio_workspace_focus>, @layer:<id>, SVG source, and multimodal raster ImageBlocks in augmentPreStepMessages', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'vt-studio-hydrate-test-'));
    const { ctx } = await bootBaseContext();
    const fakeAgents = createFakeAgentRegistry(ctx);

    try {
      const assets = createInMemoryAssets();
      assets.service.saveLayer(
        parsePromptLayerDef({
          id: parseLayerId('base-lore'),
          version: '1.0.0',
          title: 'Archipelago Lore',
          kind: 'vlayer',
          sections: {
            islands: { slot: 'body', content: 'Seven floating islands orbit the storm core.' },
          },
        }),
      );
      assets.service.saveLayer(
        parsePromptLayerDef({
          id: parseLayerId('main-project'),
          version: '1.0.0',
          title: 'Storm Core Project',
          kind: 'vrecipe',
          includes: [parseLayerId('base-lore')],
        }),
      );

      const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
      const pngAsset = assets.putCasBlob(pngBytes, 'image/png', 'captain-badge.png');
      const svgText =
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/></svg>';
      const svgAsset = assets.putCasBlob(
        new TextEncoder().encode(svgText),
        'image/svg+xml',
        'compass-icon.svg',
      );

      let attachmentsProvider: (() => unknown) | undefined = () => ({
        async saveImages(
          inputs: readonly {
            readonly data: Uint8Array;
            readonly mediaType: string;
            readonly name?: string;
          }[],
        ) {
          return inputs.map((item, idx) => ({
            attachmentId: `att-${idx}`,
            mediaType: item.mediaType,
            bytes: item.data.byteLength,
            width: 64,
            height: 64,
            name: item.name,
          }));
        },
      });

      const studioAgent = new VirtualismStudioAgent({
        assets: assets.service,
        prompts: ctx.virtualismPrompts,
        sessions: ctx.sessions,
        agents: fakeAgents.registry,
        sandboxRunner: new SandboxScriptRunner(),
        sessionCwd: join(tempDir, 'studio-cwd'),
        getAttachments: () => attachmentsProvider?.(),
      });

      const created = await studioAgent.createSession(
        {
          activeProjectId: parseLayerId('main-project'),
          focusedLayerId: parseLayerId('base-lore'),
        },
        new AbortController().signal,
      );
      const studioSession = ctx.sessions.get(created.sessionId);
      if (studioSession === undefined) {
        throw new Error('Expected studio session');
      }

      const missingSha = 'f'.repeat(64);
      const userPrompt = createUserMessage({
        content: [
          {
            type: 'text',
            text: `Inspect @layer:base-lore and @layer:unknown-layer with @cas:${pngAsset.sha256}, ${svgAsset.uri}, and @cas:${missingSha}.`,
          },
        ],
        source: { kind: 'user' },
      });

      const augmented = await studioAgent.augmentPreStepMessages({
        session: studioSession,
        turn: 1,
        step: 1,
        messages: [userPrompt],
        signal: new AbortController().signal,
      });

      expect(augmented).toHaveLength(2);
      const ctxMsg = augmented[1];
      expect(ctxMsg?.source).toEqual({ kind: 'virtualism:studio-context', turn: 1 });

      const textPart = extractTextContent(ctxMsg?.content ?? []);
      expect(textPart).toContain('<studio_workspace_focus>');
      expect(textPart).toContain('<active_project id="main-project"');
      expect(textPart).toContain('<focused_layer id="base-lore"');
      expect(textPart).toContain('<referenced_layer id="base-lore" kind="vlayer">');
      expect(textPart).toContain('Seven floating islands orbit the storm core.');
      expect(textPart).toContain('<missing_layer id="unknown-layer" />');
      expect(textPart).toContain(`uri="${pngAsset.uri}"`);
      expect(textPart).toContain('attachedAsImage="true"');
      expect(textPart).toContain(`uri="${svgAsset.uri}"`);
      expect(textPart).toContain('<svg_source>');
      expect(textPart).toContain('&lt;svg xmlns=');
      expect(textPart).toContain(`<missing_cas_asset uri="cas://sha256/${missingSha}" />`);

      const imageBlocks = (ctxMsg?.content ?? []).filter(
        (block): block is ImageBlock => block.type === 'image',
      );
      expect(imageBlocks).toHaveLength(1);
      expect(imageBlocks[0]?.attachment).toMatchObject({
        attachmentId: 'att-0',
        mediaType: 'image/png',
      });

      // Graceful fallback when attachments service is absent
      attachmentsProvider = undefined;
      const augmentedWithoutAttachments = await studioAgent.augmentPreStepMessages({
        session: studioSession,
        turn: 2,
        step: 1,
        messages: [userPrompt],
        signal: new AbortController().signal,
      });
      const fallbackMsg = augmentedWithoutAttachments[1];
      const fallbackImages = (fallbackMsg?.content ?? []).filter((b) => b.type === 'image');
      expect(fallbackImages).toHaveLength(0);
      const fallbackText = extractTextContent(fallbackMsg?.content ?? []);
      expect(fallbackText).toContain(`uri="${pngAsset.uri}"`);
      expect(fallbackText).not.toContain('attachedAsImage="true"');

      // Graceful fallback when attachments.saveImages throws (e.g. invalid raster bytes)
      attachmentsProvider = () => ({
        async saveImages() {
          throw new Error('corrupt image bytes');
        },
      });
      const augmentedOnThrow = await studioAgent.augmentPreStepMessages({
        session: studioSession,
        turn: 3,
        step: 1,
        messages: [userPrompt],
        signal: new AbortController().signal,
      });
      expect((augmentedOnThrow[1]?.content ?? []).filter((b) => b.type === 'image')).toHaveLength(
        0,
      );
    } finally {
      fakeAgents.detachAll();
      await ctx.fiber.dispose();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('hydrates all 11 editable-element mention kinds, catalog fallbacks, missing tags, and truncation bounds', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'vt-studio-elements-hydrate-test-'));
    const { ctx } = await bootBaseContext();
    const fakeAgents = createFakeAgentRegistry(ctx);

    try {
      const assets = createInMemoryAssets();
      const avatarAsset = assets.putCasBlob(
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01]),
        'image/png',
        'aria-avatar.png',
      );

      assets.service.saveLayer(
        parsePromptLayerDef({
          id: parseLayerId('base-mechanics'),
          version: '1.0.0',
          title: 'Skyship Base Mechanics',
          kind: 'vlayer',
          sections: {
            'combat-rules': {
              slot: 'body',
              title: 'Combat Rules',
              after: ['setting'],
              content: 'Resolve boarding actions with contested agility checks.',
            },
          },
          triggers: {
            'storm-lore': {
              channel: 'lore',
              anchors: ['tempest', 'maelstrom'],
              content: 'The Maelstrom rips copper sails apart.',
            },
            'low-hull': {
              channel: 'rule',
              guard: 'state.pc.hp <= 10',
              content: 'Warn the crew that structural integrity is critical.',
            },
          },
          state: {
            fieldsPatch: {
              pc: {
                kind: 'object',
                properties: {
                  hp: { kind: 'integer', min: 0, max: 100, description: 'Current health' },
                  abilities: {
                    kind: 'object',
                    properties: {
                      str: { kind: 'integer', min: 1, max: 20, description: 'Strength' },
                    },
                  },
                },
              },
              combat: {
                kind: 'object',
                properties: {
                  enemies: {
                    kind: 'collection',
                    itemFields: {
                      hp: { kind: 'integer', min: 0, max: 200 },
                    },
                  },
                },
              },
            },
            initialStateMerge: {
              pc: {
                hp: 42,
                abilities: { str: 16 },
              },
              combat: {
                enemies: {
                  drake_1: { hp: 35 },
                },
              },
            },
          },
          tables: {
            loot_weights: { common: 70, rare: 25, relic: 5 },
          },
          scripts: {
            storm_check: {
              id: 'storm_check',
              description: 'Roll storm survival check',
              code: 'return { ok: true, roll: ctx.dice.roll("1d20").total };',
            },
          },
          capabilities: {
            cast: {
              actors: {
                aria: {
                  id: 'aria',
                  name: 'Captain Aria',
                  aliases: ['Aria'],
                  presentation: {
                    avatar: avatarAsset.uri,
                    accentHue: 210,
                  },
                },
              },
            },
          },
        }),
      );

      assets.service.saveLayer(
        parsePromptLayerDef({
          id: parseLayerId('main-rpg'),
          version: '1.0.0',
          title: 'Skyship Chronicles',
          kind: 'vrecipe',
          includes: [parseLayerId('base-mechanics')],
          sections: {
            setting: {
              slot: 'preamble',
              title: 'Premise',
              content: 'Floating bastions drift above the clouds.',
            },
          },
          capabilities: {
            openings: {
              items: {
                'opening-deck': {
                  id: 'opening-deck',
                  title: 'Storm on the Foredeck',
                  segments: [
                    {
                      kind: 'narration',
                      id: 'seg-1',
                      markdown: 'Lightning cracks across the brass rigging.',
                      closed: true,
                    },
                  ],
                },
              },
            },
          },
          sandboxUi: {
            mode: 'stage',
            title: 'Skyship Bridge HUD',
            heightPx: 480,
            html: '<main data-bridge="true"><h1>Bridge</h1></main>',
          },
        }),
      );

      // Unattached library layer to verify explicit <layerId>/<id> and catalog scan fallbacks
      assets.service.saveLayer(
        parsePromptLayerDef({
          id: parseLayerId('external-pack'),
          version: '1.0.0',
          title: 'External Lore Pack',
          kind: 'vlayer',
          sections: {
            'extra-sec': {
              slot: 'postamble',
              title: 'Appendix',
              content: 'External appendix lore text.',
            },
          },
          tables: {
            catalog_table: { guild: 'Navigators' },
          },
          capabilities: {
            cast: {
              actors: {
                valen: {
                  id: 'valen',
                  name: 'Quartermaster Valen',
                  presentation: {},
                },
              },
            },
          },
        }),
      );

      const studioAgent = new VirtualismStudioAgent({
        assets: assets.service,
        prompts: ctx.virtualismPrompts,
        sessions: ctx.sessions,
        agents: fakeAgents.registry,
        sandboxRunner: new SandboxScriptRunner(),
        sessionCwd: join(tempDir, 'studio-cwd'),
      });

      const created = await studioAgent.createSession(
        { activeProjectId: parseLayerId('main-rpg') },
        new AbortController().signal,
      );
      const studioSession = ctx.sessions.get(created.sessionId);
      if (studioSession === undefined) {
        throw new Error('Expected studio session');
      }

      const fullPrompt = createUserMessage({
        content: [
          {
            type: 'text',
            text: [
              'Review @project:main-rpg and duplicate @layer:main-rpg plus @layer:base-mechanics.',
              'Edit @section:combat-rules and @section:external-pack/extra-sec.',
              'Check @trigger:storm-lore and @trigger:low-hull.',
              'Adjust @state:pc.hp, @state:pc.abilities.str, and @state:combat.enemies.hp.',
              'Inspect @table:loot_weights, @table:catalog_table, and @script:storm_check.',
              'Redesign @ui:main-rpg using @actor:aria, @actor:valen, @opening:opening-deck,',
              `and @cas:${avatarAsset.sha256}.`,
            ].join('\n'),
          },
        ],
        source: { kind: 'user' },
      });

      const augmented = await studioAgent.augmentPreStepMessages({
        session: studioSession,
        turn: 1,
        step: 1,
        messages: [fullPrompt],
        signal: new AbortController().signal,
      });

      const textPart = extractTextContent(augmented[1]?.content ?? []);

      // @project:main-rpg and @layer:main-rpg deduplicate to a single <referenced_layer id="main-rpg">
      const mainProjectLayerMatches = textPart.match(/<referenced_layer id="main-rpg"/g) ?? [];
      expect(mainProjectLayerMatches).toHaveLength(1);
      expect(textPart).toContain('<referenced_layer id="main-rpg" kind="vrecipe">');
      expect(textPart).toContain('<referenced_layer id="base-mechanics" kind="vlayer">');

      // Sections (folded + layer-qualified external)
      expect(textPart).toContain(
        '<referenced_section id="combat-rules" slot="body" sourceLayerId="base-mechanics" title="Combat Rules">',
      );
      expect(textPart).toContain('Resolve boarding actions with contested agility checks.');
      expect(textPart).toContain(
        '<referenced_section id="extra-sec" slot="postamble" sourceLayerId="external-pack" title="Appendix">',
      );

      // Triggers (lore + rule)
      expect(textPart).toContain(
        '<referenced_trigger id="storm-lore" channel="lore" sourceLayerId="base-mechanics">',
      );
      expect(textPart).toContain(
        '<referenced_trigger id="low-hull" channel="rule" sourceLayerId="base-mechanics">',
      );

      // State fields (nested object, deep nested leaf, collection itemFields)
      expect(textPart).toContain('<referenced_state_field path="pc.hp">');
      expect(textPart).toContain('"initialValue":42');
      expect(textPart).toContain('"winningLayerId":"base-mechanics"');
      expect(textPart).toContain('<referenced_state_field path="pc.abilities.str">');
      expect(textPart).toContain('"initialValue":16');
      expect(textPart).toContain('<referenced_state_field path="combat.enemies.hp">');
      expect(textPart).toContain('"max":200');

      // Tables (folded + catalog fallback)
      expect(textPart).toContain(
        '<referenced_table key="loot_weights" sourceLayerId="base-mechanics">',
      );
      expect(textPart).toContain(
        '<referenced_table key="catalog_table" sourceLayerId="external-pack">',
      );

      // Script
      expect(textPart).toContain(
        '<referenced_script id="storm_check" description="Roll storm survival check" sourceLayerId="base-mechanics">',
      );
      expect(textPart).toContain('ctx.dice.roll("1d20").total');

      // Frontend UI
      expect(textPart).toContain(
        '<referenced_frontend layerId="main-rpg" mode="stage" title="Skyship Bridge HUD" heightPx="480">',
      );
      expect(textPart).toContain('&lt;main data-bridge="true"&gt;');

      // Actors (folded + catalog fallback)
      expect(textPart).toContain('<referenced_actor id="aria" sourceLayerId="base-mechanics">');
      expect(textPart).toContain('Captain Aria');
      expect(textPart).toContain('<referenced_actor id="valen" sourceLayerId="external-pack">');
      expect(textPart).toContain('Quartermaster Valen');

      // Opening
      expect(textPart).toContain(
        '<referenced_opening id="opening-deck" title="Storm on the Foredeck" sourceLayerId="main-rpg">',
      );
      expect(textPart).toContain('Lightning cracks across the brass rigging.');

      // CAS asset
      expect(textPart).toContain(`uri="${avatarAsset.uri}"`);

      // Verify missing_* tags for nonexistent elements of every kind
      const missingPrompt = createUserMessage({
        content: [
          {
            type: 'text',
            text: [
              '@project:nope-proj @section:nope-sec @trigger:nope-trig @state:nope.path',
              '@table:nope-table @script:nope-script @ui:base-mechanics @actor:nope-actor @opening:nope-open',
            ].join(' '),
          },
        ],
        source: { kind: 'user' },
      });
      const missingAug = await studioAgent.augmentPreStepMessages({
        session: studioSession,
        turn: 2,
        step: 1,
        messages: [missingPrompt],
        signal: new AbortController().signal,
      });
      const missingText = extractTextContent(missingAug[1]?.content ?? []);
      expect(missingText).toContain('<missing_layer id="nope-proj" />');
      expect(missingText).toContain('<missing_section id="nope-sec" />');
      expect(missingText).toContain('<missing_trigger id="nope-trig" />');
      expect(missingText).toContain('<missing_state_field path="nope.path" />');
      expect(missingText).toContain('<missing_table key="nope-table" />');
      expect(missingText).toContain('<missing_script id="nope-script" />');
      expect(missingText).toContain('<missing_frontend layerId="base-mechanics" />');
      expect(missingText).toContain('<missing_actor id="nope-actor" />');
      expect(missingText).toContain('<missing_opening id="nope-open" />');

      // Verify truncation guard above MAX_HYDRATED_ELEMENTS_PER_TURN (16)
      const manyMentions = Array.from({ length: 19 }, (_, idx) => `@section:sec-${idx}`).join(' ');
      const truncAug = await studioAgent.augmentPreStepMessages({
        session: studioSession,
        turn: 3,
        step: 1,
        messages: [
          createUserMessage({
            content: [{ type: 'text', text: manyMentions }],
            source: { kind: 'user' },
          }),
        ],
        signal: new AbortController().signal,
      });
      const truncText = extractTextContent(truncAug[1]?.content ?? []);
      expect(truncText).toContain('<missing_section id="sec-15" />');
      expect(truncText).not.toContain('<missing_section id="sec-16" />');
      expect(truncText).toContain('<truncated_elements omittedCount="3" />');
    } finally {
      fakeAgents.detachAll();
      await ctx.fiber.dispose();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('documents file-first directory layout, multi-file ui/, and relative assets/ art direction in Studio Architect prompt', () => {
    const prompt = buildStudioArchitectSystemPrompt();
    expect(prompt).toContain('<story_decomposition_specification>');
    expect(prompt).toContain('Open Engineer Extension Boundary');
    expect(prompt).toContain('<workspace_directory_architecture>');
    expect(prompt).toContain('triggers/<id>.md');
    expect(prompt).toContain('studio_edit_file');
    expect(prompt).toContain('studio_write_file');
    expect(prompt).toContain('ui/index.html');
    expect(prompt).toContain('ui/style.css');
    expect(prompt).toContain('ui/stage.js');
    expect(prompt).toContain('commit_turn_effects');
    expect(prompt).toContain('<visual_asset_art_direction>');
    expect(prompt).toContain('studio_generate_image');
    expect(prompt).toContain('outputPath');
    expect(prompt).toContain('@file:<path>');
    expect(prompt).toContain('@image-model:<routeId>');
    expect(prompt).toContain('<prompt_guide>');
    expect(prompt).toContain('<blank_card_onboarding>');
    expect(prompt).toContain('未命名故事卡');
    expect(prompt).toContain('Untitled Story Card');
    expect(prompt).toContain('空白企划');
    expect(prompt).toContain('project.yaml');
  });

  it('hydrates @image-model:<routeId> mentions lazily with route metadata, auto routing, and missing fallbacks', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'vt-studio-img-mention-test-'));
    const { ctx } = await bootBaseContext();
    const fakeAgents = createFakeAgentRegistry(ctx);

    try {
      const assets = createInMemoryAssets();
      let configCalls = 0;
      let currentSnapshot: ImageGenConfigSnapshot = {
        defaultRouteId: 'google-gemini',
        effectiveRouteId: 'google-gemini',
        routes: [
          {
            route: {
              id: 'google-gemini',
              label: 'Google Gemini Image',
              protocol: 'google-gemini',
              enabled: true,
              baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
              model: 'gemini-2.5-flash-image',
              apiKeyEnv: 'GEMINI_API_KEY',
            },
            builtin: true,
            credentialConfigured: true,
            ready: true,
          },
          {
            route: {
              id: 'siliconflow-images',
              label: 'SiliconFlow Flux',
              protocol: 'openai-images',
              enabled: true,
              baseUrl: 'https://api.siliconflow.cn/v1',
              model: 'black-forest-labs/FLUX.1-schnell',
              apiKeyEnv: 'SILICONFLOW_API_KEY',
            },
            builtin: true,
            credentialConfigured: false,
            ready: false,
          },
        ],
      };
      let shouldThrowConfig = false;

      const mockImageGen: VirtualismImageGenFace = {
        async getConfig(signal) {
          signal?.throwIfAborted();
          configCalls += 1;
          if (shouldThrowConfig) {
            throw new Error('config store unavailable');
          }
          return currentSnapshot;
        },
        async saveRoute() {
          return currentSnapshot;
        },
        async deleteRoute() {
          return currentSnapshot;
        },
        async setDefaultRoute() {
          return currentSnapshot;
        },
        async generate() {
          throw new Error('not called in hydration test');
        },
      };

      let imageGenRef: VirtualismImageGenFace | undefined = mockImageGen;

      const studioAgent = new VirtualismStudioAgent({
        assets: assets.service,
        prompts: ctx.virtualismPrompts,
        sessions: ctx.sessions,
        agents: fakeAgents.registry,
        sandboxRunner: new SandboxScriptRunner(),
        getImageGen: () => imageGenRef,
        sessionCwd: join(tempDir, 'studio-cwd'),
      });

      const created = await studioAgent.createSession({}, new AbortController().signal);
      const studioSession = ctx.sessions.get(created.sessionId);
      if (studioSession === undefined) {
        throw new Error('Expected studio session');
      }

      // 1. Prompts without @image-model: never call imageGen.getConfig
      await studioAgent.augmentPreStepMessages({
        session: studioSession,
        turn: 1,
        step: 1,
        messages: [
          createUserMessage({
            content: [{ type: 'text', text: 'Inspect @layer:missing-layer without image models.' }],
            source: { kind: 'user' },
          }),
        ],
        signal: new AbortController().signal,
      });
      expect(configCalls).toBe(0);

      // 2. Multiple @image-model mentions fetch getConfig exactly once and hydrate configured, auto, and missing routes
      const multiMentionAug = await studioAgent.augmentPreStepMessages({
        session: studioSession,
        turn: 2,
        step: 1,
        messages: [
          createUserMessage({
            content: [
              {
                type: 'text',
                text: 'Generate with @image-model:google-gemini, fallback @image-model:siliconflow-images，也检查 @image-model:auto 和 @image-model:nonexistent-route。',
              },
            ],
            source: { kind: 'user' },
          }),
        ],
        signal: new AbortController().signal,
      });
      expect(configCalls).toBe(1);

      const multiText = extractTextContent(multiMentionAug[1]?.content ?? []);
      expect(multiText).toContain(
        '<referenced_image_model id="google-gemini" label="Google Gemini Image" protocol="google-gemini" model="gemini-2.5-flash-image" enabled="true" credentialConfigured="true" ready="true" isDefault="true" />',
      );
      expect(multiText).toContain(
        '<referenced_image_model id="siliconflow-images" label="SiliconFlow Flux" protocol="openai-images" model="black-forest-labs/FLUX.1-schnell" enabled="true" credentialConfigured="false" ready="false" isDefault="false" />',
      );
      expect(multiText).toContain(
        '<referenced_image_model id="auto" defaultRouteId="google-gemini" effectiveRouteId="google-gemini" ready="true" />',
      );
      expect(multiText).toContain('<missing_image_model id="nonexistent-route" />');

      // 3. @image-model:auto without an effectiveRouteId omits effectiveRouteId and sets ready="false"
      currentSnapshot = {
        defaultRouteId: 'auto',
        routes: [],
      };
      const autoNotReadyAug = await studioAgent.augmentPreStepMessages({
        session: studioSession,
        turn: 3,
        step: 1,
        messages: [
          createUserMessage({
            content: [{ type: 'text', text: 'Check @image-model:auto readiness.' }],
            source: { kind: 'user' },
          }),
        ],
        signal: new AbortController().signal,
      });
      expect(configCalls).toBe(2);
      const autoNotReadyText = extractTextContent(autoNotReadyAug[1]?.content ?? []);
      expect(autoNotReadyText).toContain(
        '<referenced_image_model id="auto" defaultRouteId="auto" ready="false" />',
      );
      expect(autoNotReadyText).not.toContain('effectiveRouteId=');

      // 4. Non-abort getConfig errors degrade gracefully to missing_image_model tags
      shouldThrowConfig = true;
      const errFallbackAug = await studioAgent.augmentPreStepMessages({
        session: studioSession,
        turn: 4,
        step: 1,
        messages: [
          createUserMessage({
            content: [
              { type: 'text', text: 'Use @image-model:auto and @image-model:google-gemini.' },
            ],
            source: { kind: 'user' },
          }),
        ],
        signal: new AbortController().signal,
      });
      const errFallbackText = extractTextContent(errFallbackAug[1]?.content ?? []);
      expect(errFallbackText).toContain(
        '<missing_image_model id="auto" reason="service_unavailable" />',
      );
      expect(errFallbackText).toContain('<missing_image_model id="google-gemini" />');

      // 5. Absent imageGen service emits service_unavailable for auto and missing_image_model for explicit route
      shouldThrowConfig = false;
      imageGenRef = undefined;
      const unavailableAug = await studioAgent.augmentPreStepMessages({
        session: studioSession,
        turn: 5,
        step: 1,
        messages: [
          createUserMessage({
            content: [
              { type: 'text', text: 'Try @image-model:auto or @image-model:google-gemini.' },
            ],
            source: { kind: 'user' },
          }),
        ],
        signal: new AbortController().signal,
      });
      const unavailableText = extractTextContent(unavailableAug[1]?.content ?? []);
      expect(unavailableText).toContain(
        '<missing_image_model id="auto" reason="service_unavailable" />',
      );
      expect(unavailableText).toContain('<missing_image_model id="google-gemini" />');

      // 6. Abort errors during getConfig propagate rather than being swallowed
      const abortController = new AbortController();
      imageGenRef = {
        ...mockImageGen,
        async getConfig() {
          abortController.abort(new Error('turn aborted'));
          throw abortController.signal.reason;
        },
      };
      await expect(
        studioAgent.augmentPreStepMessages({
          session: studioSession,
          turn: 6,
          step: 1,
          messages: [
            createUserMessage({
              content: [{ type: 'text', text: 'Use @image-model:google-gemini.' }],
              source: { kind: 'user' },
            }),
          ],
          signal: abortController.signal,
        }),
      ).rejects.toThrow('turn aborted');
    } finally {
      fakeAgents.detachAll();
      await ctx.fiber.dispose();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('hydrates <prompt_guide> inside <referenced_image_model> for explicit and auto mentions, including truncation', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'vt-studio-img-guide-test-'));
    const { ctx } = await bootBaseContext();
    const fakeAgents = createFakeAgentRegistry(ctx);

    try {
      const assets = createInMemoryAssets();
      const shortGuide = '# Prompt Guide\n- Begin with <style> & framing.\n- Avoid watermark tags.';
      const oversizedGuide = `${'A'.repeat(MAX_HYDRATED_PROMPT_GUIDE_CHARS)}TAIL_TRUNCATED`;

      let currentSnapshot: ImageGenConfigSnapshot = {
        defaultRouteId: 'auto',
        effectiveRouteId: 'guided-route',
        routes: [
          {
            route: {
              id: 'guided-route',
              label: 'Guided Route',
              protocol: 'comfyui',
              enabled: true,
              baseUrl: 'http://127.0.0.1:8188',
              model: 'guided-v1.safetensors',
              promptGuide: shortGuide,
            },
            builtin: false,
            credentialConfigured: true,
            ready: true,
          },
          {
            route: {
              id: 'plain-route',
              label: 'Plain Route',
              protocol: 'openai-images',
              enabled: true,
              baseUrl: 'https://api.example.com/v1',
              model: 'plain-v1',
              apiKeyEnv: 'OPENAI_API_KEY',
            },
            builtin: false,
            credentialConfigured: true,
            ready: true,
          },
          {
            route: {
              id: 'huge-guide-route',
              label: 'Huge Guide Route',
              protocol: 'sd-webui',
              enabled: true,
              baseUrl: 'http://127.0.0.1:7860',
              model: 'huge-v1',
              promptGuide: oversizedGuide,
            },
            builtin: false,
            credentialConfigured: true,
            ready: true,
          },
        ],
      };

      const mockImageGen: VirtualismImageGenFace = {
        async getConfig() {
          return currentSnapshot;
        },
        async saveRoute() {
          return currentSnapshot;
        },
        async deleteRoute() {
          return currentSnapshot;
        },
        async setDefaultRoute() {
          return currentSnapshot;
        },
        async generate() {
          throw new Error('not called in prompt guide hydration test');
        },
      };

      const studioAgent = new VirtualismStudioAgent({
        assets: assets.service,
        prompts: ctx.virtualismPrompts,
        sessions: ctx.sessions,
        agents: fakeAgents.registry,
        sandboxRunner: new SandboxScriptRunner(),
        imageGen: mockImageGen,
        sessionCwd: join(tempDir, 'studio-cwd'),
      });

      const created = await studioAgent.createSession({}, new AbortController().signal);
      const studioSession = ctx.sessions.get(created.sessionId);
      if (studioSession === undefined) {
        throw new Error('Expected studio session');
      }

      // 1. Explicit guided route, plain route, oversized route, and auto pointing to guided route
      const aug1 = await studioAgent.augmentPreStepMessages({
        session: studioSession,
        turn: 1,
        step: 1,
        messages: [
          createUserMessage({
            content: [
              {
                type: 'text',
                text: 'Compare @image-model:guided-route, @image-model:plain-route, @image-model:huge-guide-route, and @image-model:auto.',
              },
            ],
            source: { kind: 'user' },
          }),
        ],
        signal: new AbortController().signal,
      });

      const text1 = extractTextContent(aug1[1]?.content ?? []);
      const escapedShortGuide =
        '# Prompt Guide\n- Begin with &lt;style&gt; &amp; framing.\n- Avoid watermark tags.';

      expect(text1).toContain(
        [
          '  <referenced_image_model id="guided-route" label="Guided Route" protocol="comfyui" model="guided-v1.safetensors" enabled="true" credentialConfigured="true" ready="true" isDefault="false">',
          `    <prompt_guide charCount="${shortGuide.length}" truncated="false">${escapedShortGuide}</prompt_guide>`,
          '  </referenced_image_model>',
        ].join('\n'),
      );

      expect(text1).toContain(
        '  <referenced_image_model id="plain-route" label="Plain Route" protocol="openai-images" model="plain-v1" enabled="true" credentialConfigured="true" ready="true" isDefault="false" />',
      );

      expect(text1).toContain(
        [
          '  <referenced_image_model id="auto" defaultRouteId="auto" effectiveRouteId="guided-route" ready="true">',
          `    <prompt_guide charCount="${shortGuide.length}" truncated="false">${escapedShortGuide}</prompt_guide>`,
          '  </referenced_image_model>',
        ].join('\n'),
      );

      expect(text1).toContain(
        `<prompt_guide charCount="${oversizedGuide.length}" truncated="true">${'A'.repeat(MAX_HYDRATED_PROMPT_GUIDE_CHARS)}</prompt_guide>`,
      );
      expect(text1).not.toContain('TAIL_TRUNCATED');

      // 2. When @image-model:auto resolves to a route without promptGuide, keep self-closing tag
      currentSnapshot = {
        ...currentSnapshot,
        effectiveRouteId: 'plain-route',
      };
      const aug2 = await studioAgent.augmentPreStepMessages({
        session: studioSession,
        turn: 2,
        step: 1,
        messages: [
          createUserMessage({
            content: [{ type: 'text', text: 'Use @image-model:auto.' }],
            source: { kind: 'user' },
          }),
        ],
        signal: new AbortController().signal,
      });
      const text2 = extractTextContent(aug2[1]?.content ?? []);
      expect(text2).toContain(
        '  <referenced_image_model id="auto" defaultRouteId="auto" effectiveRouteId="plain-route" ready="true" />',
      );
      expect(text2).not.toContain('<prompt_guide');
    } finally {
      fakeAgents.detachAll();
      await ctx.fiber.dispose();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('executes studio_generate_image cleanly for configured and unconfigured imageGen services', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'vt-studio-img-test-'));
    const { ctx } = await bootBaseContext();
    const fakeAgents = createFakeAgentRegistry(ctx);

    try {
      const assets = createInMemoryAssets();
      const refAsset = assets.putCasBlob(
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        'image/png',
        'base-char.png',
      );
      const generatedSha = parseCasSha256('b'.repeat(64));
      const generatedUri = formatCasAssetUri(generatedSha);
      const captured: ImageGenGenerateInput[] = [];

      const mockImageGen: VirtualismImageGenFace = {
        async getConfig() {
          return { defaultRouteId: 'auto', effectiveRouteId: 'google-gemini', routes: [] };
        },
        async saveRoute() {
          return { defaultRouteId: 'auto', routes: [] };
        },
        async deleteRoute() {
          return { defaultRouteId: 'auto', routes: [] };
        },
        async setDefaultRoute() {
          return { defaultRouteId: 'auto', routes: [] };
        },
        async generate(input) {
          captured.push(input);
          return {
            asset: {
              sha256: generatedSha,
              uri: generatedUri,
              mimeType: 'image/png',
              sizeBytes: 2048,
              label: input.label ?? 'portrait.png',
              tags: ['ai-generated', 'google-gemini', ...(input.tags ?? [])],
              createdAtMs: 1700000000000,
            },
            routeId: input.routeId ?? 'google-gemini',
            protocol: 'google-gemini',
            model: 'gemini-2.5-flash-image',
            aspectRatio: input.aspectRatio ?? '3:4',
            elapsedMs: 180,
          };
        },
      };

      const studioWithImg = new VirtualismStudioAgent({
        assets: assets.service,
        prompts: ctx.virtualismPrompts,
        sessions: ctx.sessions,
        agents: fakeAgents.registry,
        sandboxRunner: new SandboxScriptRunner(),
        imageGen: mockImageGen,
        sessionCwd: tempDir,
      });

      const created = await studioWithImg.createSession({}, new AbortController().signal);
      const session = ctx.sessions.get(created.sessionId);
      expect(session).toBeDefined();
      if (session === undefined) return;

      const execCtx: ToolRunContext = {
        callId: 'tc-studio-img' as ToolRunContext['callId'],
        rootCallId: 'tc-studio-img' as ToolRunContext['rootCallId'],
        token: Symbol('studio-img') as ToolRunContext['token'],
        name: STUDIO_GENERATE_IMAGE_TOOL_NAME,
        arguments: {},
        signal: new AbortController().signal,
        deferContext: () => undefined,
        concludeTurn: () => undefined,
      };

      const result = await studioWithImg.tools.generateImageTool.execute(
        {
          prompt: 'Portrait of a clockwork scholar, painterly oil style',
          aspectRatio: '3:4',
          referenceAssets: [refAsset.uri],
          label: 'scholar-avatar',
          tags: ['avatar'],
        },
        execCtx,
      );
      expect(result).toEqual({
        ok: true,
        uri: generatedUri,
        sha256: generatedSha,
        mimeType: 'image/png',
        byteLength: 2048,
        aspectRatio: '3:4',
        routeId: 'google-gemini',
        model: 'gemini-2.5-flash-image',
      });
      expect(captured[0]?.referenceAssets).toEqual([refAsset.uri]);
      expect(Object.hasOwn(captured[0] ?? {}, 'projectId')).toBe(false);

      // When invoked with a Studio agent bound to an existing workspace project, forwards projectId, outputPath, and referencePaths
      const projectAId = parseLayerId('clockwork-academy');
      const focusedLayerId = parseLayerId('clockwork-cast');
      assets.service.saveLayer(
        parsePromptLayerDef({
          id: projectAId,
          kind: 'vrecipe',
          title: 'Clockwork Academy',
          version: '1.0.0',
        }),
      );
      assets.service.saveLayer(
        parsePromptLayerDef({
          id: focusedLayerId,
          kind: 'vlayer',
          title: 'Clockwork Cast',
          version: '1.0.0',
        }),
      );
      const scopedCreated = await studioWithImg.createSession(
        { activeProjectId: projectAId, focusedLayerId },
        new AbortController().signal,
      );
      const scopedAgent = fakeAgents.agents.get(scopedCreated.sessionId);
      expect(scopedAgent).toBeDefined();
      if (scopedAgent !== undefined) {
        const scopedExec = makeToolExec(
          ctx,
          scopedAgent,
          'tc-studio-img-scoped',
          STUDIO_GENERATE_IMAGE_TOOL_NAME,
          { prompt: 'Clockwork hall' },
        );
        const scopedResult = await studioWithImg.tools.generateImageTool.execute(
          {
            prompt: 'Clockwork hall',
            aspectRatio: '16:9',
            outputPath: 'assets/stage/hall.png',
            referencePaths: ['assets/portraits/dean.png'],
          },
          scopedExec,
        );
        expect(scopedResult).toMatchObject({
          ok: true,
          outputPath: 'assets/stage/hall.png',
          relativeFromRoot: './assets/stage/hall.png',
          relativeFromUi: '../assets/stage/hall.png',
        });
        expect(captured[1]?.projectId).toBe(projectAId);
        expect(captured[1]?.outputPath).toBe('assets/stage/hall.png');
        expect(captured[1]?.referenceAssets).toEqual([
          'vt-asset://project/clockwork-academy/assets/portraits/dean.png',
        ]);
      }

      // Falls back to focusedLayerId when activeProjectId is absent
      const focusedOnlyCreated = await studioWithImg.createSession(
        { focusedLayerId },
        new AbortController().signal,
      );
      const focusedAgent = fakeAgents.agents.get(focusedOnlyCreated.sessionId);
      expect(focusedAgent).toBeDefined();
      if (focusedAgent !== undefined) {
        const focusedExec = makeToolExec(
          ctx,
          focusedAgent,
          'tc-studio-img-focused',
          STUDIO_GENERATE_IMAGE_TOOL_NAME,
          { prompt: 'Portrait for focused layer' },
        );
        const focusedResult = await studioWithImg.tools.generateImageTool.execute(
          { prompt: 'Portrait for focused layer' },
          focusedExec,
        );
        expect(focusedResult).toMatchObject({ ok: true });
        expect(captured[2]?.projectId).toBe(focusedLayerId);
      }

      // Without imageGen wired, studio_generate_image returns graceful { ok: false, code, message }
      const studioWithoutImg = new VirtualismStudioAgent({
        assets: assets.service,
        prompts: ctx.virtualismPrompts,
        sessions: ctx.sessions,
        agents: fakeAgents.registry,
        sandboxRunner: new SandboxScriptRunner(),
        sessionCwd: tempDir,
      });
      const unconfigured = await studioWithoutImg.tools.generateImageTool.execute(
        { prompt: 'No provider' },
        execCtx,
      );
      expect(unconfigured).toMatchObject({
        ok: false,
        code: 'IMAGE_GEN_UNAVAILABLE',
      });
    } finally {
      fakeAgents.detachAll();
      await ctx.fiber.dispose();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('auto-guards dirty user edits as pre-ai before Studio tool mutations, seals ai-turn on turn end, and restores pre-AI state in 1 call', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'virtualism-studio-git-auto-'));
    const { ctx } = await bootBaseContext();
    const assets = createInMemoryAssets();
    const fakeAgents = createFakeAgentRegistry(ctx);

    try {
      const projectId = parseLayerId('git-auto-project');
      await assets.service.createWorkspaceUnit?.({
        scope: 'project',
        id: projectId,
        title: 'Git Auto Snapshot Project',
      });
      await assets.service.writeWorkspaceTextFile?.({
        scope: 'project',
        ownerId: projectId,
        relPath: parseWorkspaceRelPath('prompts/lore.md'),
        content: 'Initial committed lore text.\n',
      });

      // Initialize Git baseline (`init` commit)
      const initRes = await assets.service.initWorkspaceGit?.({
        scope: 'project',
        ownerId: projectId,
      });
      expect(initRes?.status.kind).toBe('ready');

      // User makes a manual uncommitted edit to prompts/lore.md before invoking Studio Agent
      await assets.service.writeWorkspaceTextFile?.({
        scope: 'project',
        ownerId: projectId,
        relPath: parseWorkspaceRelPath('prompts/lore.md'),
        content: 'User manual uncommitted lore draft.\n',
      });

      const studio = new VirtualismStudioAgent({
        assets: assets.service,
        prompts: ctx.virtualismPrompts,
        sessions: ctx.sessions,
        agents: fakeAgents.registry,
        sandboxRunner: new SandboxScriptRunner(),
        sessionCwd: tempDir,
      });
      ctx.virtualismPrompts.registerStudioAgentHooks(studio.lifecycleHooks);

      const created = await studio.createSession(
        { activeProjectId: projectId },
        new AbortController().signal,
      );
      const agent = fakeAgents.agents.get(created.sessionId);
      expect(agent).toBeDefined();
      if (agent === undefined) {
        throw new Error('Expected Studio agent');
      }

      // Step 1: pre-step records user prompt summary & turn number
      const userPrompt = createUserMessage({
        content: [{ type: 'text', text: '  Expand lore   and add epilogue section\nwith twist  ' }],
        source: { kind: 'user' },
      });
      await studio.augmentPreStepMessages({
        session: agent.session,
        turn: 1,
        step: 1,
        messages: [userPrompt],
        signal: new AbortController().signal,
      });

      // Tool 1: studio_edit_file triggers pre-ai guard ONCE before mutating prompts/lore.md
      const editRes = await studio.tools.editFileTool.execute(
        {
          path: 'prompts/lore.md',
          oldText: 'User manual uncommitted lore draft.',
          newText: 'AI-expanded lore prose.',
        },
        makeToolExec(ctx, agent, 'tc-git-edit-1', STUDIO_EDIT_FILE_TOOL_NAME, {}),
      );
      expect(editRes).toMatchObject({ ok: true });

      // Tool 2: studio_write_file in same turn reuses the same pre-turn base without duplicating pre-ai
      const writeRes = await studio.tools.writeFileTool.execute(
        {
          path: 'prompts/epilogue.md',
          content: 'AI-written epilogue chapter.\n',
        },
        makeToolExec(ctx, agent, 'tc-git-write-2', STUDIO_WRITE_FILE_TOOL_NAME, {}),
      );
      expect(writeRes).toMatchObject({ ok: true });

      // Finalize turn (and invoke twice to verify idempotency)
      await studio.onTurnFinished({ session: agent.session, turn: 1 });
      await studio.onTurnFinished({ session: agent.session, turn: 1 });

      const status = await assets.service.getWorkspaceGitStatus?.({
        scope: 'project',
        ownerId: projectId,
      });
      expect(status?.kind).toBe('ready');
      if (status?.kind !== 'ready') {
        throw new Error('Expected ready Git status');
      }
      expect(status.dirty).toBe(false);
      expect(status.recentCommits).toHaveLength(3);

      const [aiCommit, preAiCommit, initCommit] = status.recentCommits;
      expect(aiCommit?.snapshotKind).toBe('ai-turn');
      expect(aiCommit?.subject).toBe('[AI] Expand lore and add epilogue section with twist');
      expect(aiCommit?.studioSessionId).toBe(created.sessionId);
      expect(aiCommit?.studioTurn).toBe(1);
      expect(aiCommit?.preTurnBaseSha).toBe(preAiCommit?.sha);

      expect(preAiCommit?.snapshotKind).toBe('pre-ai');
      expect(preAiCommit?.studioSessionId).toBe(created.sessionId);
      expect(preAiCommit?.studioTurn).toBe(1);

      expect(initCommit?.snapshotKind).toBe('init');

      // 1-call restore using preTurnBaseSha restores exact pre-AI state (including user's manual edit!)
      const restoreRes = await assets.service.restoreWorkspaceGit?.({
        scope: 'project',
        ownerId: projectId,
        targetSha: aiCommit?.preTurnBaseSha ?? '',
      });
      expect(restoreRes?.restored).toBe(true);

      const loreAfterRestore = await assets.service.readWorkspaceFile?.(
        'project',
        projectId,
        parseWorkspaceRelPath('prompts/lore.md'),
      );
      expect(loreAfterRestore?.kind === 'text' ? loreAfterRestore.content : '').toBe(
        'User manual uncommitted lore draft.\n',
      );
      await expect(
        assets.service.readWorkspaceFile?.(
          'project',
          projectId,
          parseWorkspaceRelPath('prompts/epilogue.md'),
        ),
      ).rejects.toThrow();

      // Uninitialized project never fails or blocks Studio tools
      const plainProjectId = parseLayerId('untracked-project');
      await assets.service.createWorkspaceUnit?.({
        scope: 'project',
        id: plainProjectId,
        title: 'Untracked Project',
      });
      const plainCreated = await studio.createSession(
        { activeProjectId: plainProjectId },
        new AbortController().signal,
      );
      const plainAgent = fakeAgents.agents.get(plainCreated.sessionId);
      expect(plainAgent).toBeDefined();
      if (plainAgent !== undefined) {
        const plainWrite = await studio.tools.writeFileTool.execute(
          { path: 'prompts/note.md', content: 'Works without Git.\n' },
          makeToolExec(ctx, plainAgent, 'tc-plain-write', STUDIO_WRITE_FILE_TOOL_NAME, {}),
        );
        expect(plainWrite).toMatchObject({ ok: true });
        await studio.onTurnFinished({ session: plainAgent.session, turn: 1 });
      }
    } finally {
      fakeAgents.detachAll();
      await ctx.fiber.dispose();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
