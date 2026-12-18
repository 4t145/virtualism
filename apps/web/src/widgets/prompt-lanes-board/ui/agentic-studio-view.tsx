import { useLocalization } from '@fluent/react';
import {
  type FoldedLayerComposition,
  isTopLevelProject,
  type LayerId,
  type MediaAssetSummary,
  type ParsedStudioElementMention,
  type PromptLayerDef,
  parseWorkspaceRelPath,
  type SandboxUiSurfaceDef,
  tryParseWorkspaceRelPath,
  type WorkspaceEntryNode,
  type WorkspaceRelPath,
} from '@virtualism/shared';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  type StudioAgentComposerInject,
  StudioAgentPane,
  type StudioAgentStore,
  type StudioTurnGitCheckpoint,
} from '../../../features/studio-agent.ts';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import type { TavernRpcClient } from '../../../shared/rpc-client.ts';
import { planAssetUploadPaths } from '../model/asset-uploads.ts';
import type { LayerAlgebraWorkbenchStore } from '../model/layer-algebra-store.ts';
import {
  buildSemanticWorkspaceIndex,
  pickDefaultAgenticSelectedPath,
} from '../model/semantic-file-lens.ts';
import type { WorkspaceFilesStore } from '../model/workspace-files-store.ts';
import { AgenticSemanticTreePane } from './agentic-semantic-tree.tsx';
import { AgenticVisualCanvas } from './agentic-visual-canvas.tsx';

async function encodeFileToBase64(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const slice = bytes.subarray(offset, offset + chunkSize);
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

function findFileNodeInTree(
  nodes: readonly WorkspaceEntryNode[],
  targetPath: WorkspaceRelPath,
): Extract<WorkspaceEntryNode, { readonly kind: 'file' }> | undefined {
  for (const node of nodes) {
    if (node.kind === 'file') {
      if (node.relPath === targetPath) {
        return node;
      }
    } else {
      const found = findFileNodeInTree(node.children, targetPath);
      if (found !== undefined) {
        return found;
      }
    }
  }
  return undefined;
}

export interface AgenticStudioViewProps {
  readonly studioAgentController: StudioAgentStore;
  readonly algebraStore: LayerAlgebraWorkbenchStore;
  readonly filesStore: WorkspaceFilesStore;
  readonly rpc?: Pick<TavernRpcClient, 'call'>;
  readonly catalog: readonly PromptLayerDef[];
  readonly activeRootDraft: PromptLayerDef;
  readonly focusedLayer?: PromptLayerDef;
  readonly folded: FoldedLayerComposition;
  readonly projectMediaAssets: readonly MediaAssetSummary[];
  readonly layerTitles: ReadonlyMap<LayerId, string>;
  readonly treeCollapsed?: boolean;
  readonly composerFocusNonce?: number;
  readonly pendingComposerInject?: StudioAgentComposerInject;
  readonly turnGitCheckpoints?: ReadonlyMap<number, StudioTurnGitCheckpoint>;
  readonly onUndoTurnGitCheckpoint?: (turn: number, preTurnBaseSha: string) => void;
  readonly onOpenGitHistory?: () => void;
  readonly onToggleTreeCollapsed?: () => void;
  readonly onSelectProject: (layerId: LayerId) => void;
  readonly onOpenModuleLibrary?: () => void;
  readonly onOpenImageGen?: () => void;
  readonly onPreviewFrontend: (layerId: LayerId) => void;
  readonly onOpenFullFrontendPreview: (surface: SandboxUiSurfaceDef) => void;
  readonly onOpenFileInIde?: (filePath: string) => void;
  readonly onNavigateToMention: (mention: ParsedStudioElementMention) => void;
  readonly onInjectPrompt: (text: string, mode?: 'replace' | 'append-mention') => void;
  readonly onBeforeDiskFileMutation?: () => Promise<void>;
  readonly onOpenSettings: () => void;
}

/**
 * Zero-Scare 3-Column Agentic Studio View:
 * - Leftmost: Full-height primary Studio AI Architect conversation
 * - Middle: Collapsible 1:1 Isomorphic Semantic File Tree (human titles, zero intimidating extensions)
 * - Rightmost: Dedicated zero-code visual editor / live interactive stage / 4-tier fallback card for every file
 */
export function AgenticStudioView({
  studioAgentController,
  algebraStore,
  filesStore,
  rpc,
  catalog,
  activeRootDraft,
  focusedLayer,
  folded,
  projectMediaAssets,
  layerTitles,
  treeCollapsed: controlledTreeCollapsed,
  composerFocusNonce,
  pendingComposerInject,
  turnGitCheckpoints,
  onUndoTurnGitCheckpoint,
  onOpenGitHistory,
  onToggleTreeCollapsed,
  onSelectProject,
  onOpenModuleLibrary,
  onOpenImageGen,
  onPreviewFrontend,
  onOpenFullFrontendPreview,
  onNavigateToMention,
  onInjectPrompt,
  onBeforeDiskFileMutation,
  onOpenSettings,
}: AgenticStudioViewProps) {
  const { l10n } = useLocalization();
  const filesSnap = useSyncExternalStore(
    filesStore.subscribe,
    filesStore.getSnapshot,
    filesStore.getSnapshot,
  );
  const [uncontrolledCollapsed, setUncontrolledCollapsed] = useState(false);
  const [selectedPath, setSelectedPath] = useState<WorkspaceRelPath | undefined>(undefined);

  const treeCollapsed = controlledTreeCollapsed ?? uncontrolledCollapsed;
  const handleToggleCollapsed = useCallback(() => {
    if (onToggleTreeCollapsed !== undefined) {
      onToggleTreeCollapsed();
    } else {
      setUncontrolledCollapsed((prev) => !prev);
    }
  }, [onToggleTreeCollapsed]);

  const workspaceTree = filesSnap.unitSnapshot?.tree ?? [];
  const sourceMap = filesSnap.unitSnapshot?.sourceMap;

  const semanticIndex = useMemo(
    () =>
      buildSemanticWorkspaceIndex({
        draftLayer: activeRootDraft,
        folded,
        ...(sourceMap !== undefined ? { sourceMap } : {}),
      }),
    [activeRootDraft, folded, sourceMap],
  );

  const defaultSelectedPath = useMemo(
    () => pickDefaultAgenticSelectedPath(workspaceTree, sourceMap),
    [workspaceTree, sourceMap],
  );

  const selectedPathStillValid =
    selectedPath !== undefined &&
    (findFileNodeInTree(workspaceTree, selectedPath) !== undefined ||
      selectedPath === 'project.yaml' ||
      selectedPath === 'layer.yaml');

  // Reset or keep valid selection across project switches and file deletions
  useEffect(() => {
    if (selectedPathStillValid) {
      return;
    }
    setSelectedPath(defaultSelectedPath);
  }, [selectedPathStillValid, defaultSelectedPath]);

  const effectiveSelectedPath: WorkspaceRelPath | undefined =
    (selectedPathStillValid ? selectedPath : undefined) ??
    defaultSelectedPath ??
    (folded.sandboxUi?.entryPath !== undefined
      ? folded.sandboxUi.entryPath
      : parseWorkspaceRelPath(isTopLevelProject(activeRootDraft) ? 'project.yaml' : 'layer.yaml'));

  const selectedTreeNode = useMemo(
    () =>
      effectiveSelectedPath !== undefined
        ? findFileNodeInTree(workspaceTree, effectiveSelectedPath)
        : undefined,
    [workspaceTree, effectiveSelectedPath],
  );

  const activePresentation = useMemo(
    () =>
      effectiveSelectedPath !== undefined
        ? semanticIndex.resolveFile(effectiveSelectedPath, {
            ...(selectedTreeNode?.mimeType !== undefined
              ? { mimeType: selectedTreeNode.mimeType }
              : {}),
            ...(selectedTreeNode?.assetUri !== undefined
              ? { assetUri: selectedTreeNode.assetUri }
              : {}),
            ...(selectedTreeNode !== undefined ? { isBinary: selectedTreeNode.isBinary } : {}),
          })
        : undefined,
    [semanticIndex, effectiveSelectedPath, selectedTreeNode],
  );

  const projectDisplayTitle =
    activeRootDraft.title.trim().length > 0
      ? activeRootDraft.title.trim()
      : formatFluentMessage(l10n, 'lanes-studio-untitled-layer');

  const handleSelectRawPath = useCallback((rawPath: string): void => {
    const cleaned = rawPath.trim().replace(/^\.\//, '');
    const parsed = tryParseWorkspaceRelPath(cleaned);
    if (parsed !== undefined) {
      setSelectedPath(parsed);
    }
  }, []);

  const handleUploadAssetFiles = useCallback(
    async (files: readonly File[]): Promise<void> => {
      const targetPaths = planAssetUploadPaths(files.map((file) => file.name));
      let lastUploaded: WorkspaceRelPath | undefined;
      for (const [index, file] of files.entries()) {
        const rawTarget = targetPaths[index];
        if (rawTarget === undefined) {
          continue;
        }
        const targetRel = parseWorkspaceRelPath(rawTarget);
        const base64 = await encodeFileToBase64(file);
        if (await filesStore.uploadBinaryFile(targetRel, base64, file.type)) {
          lastUploaded = targetRel;
        }
      }
      if (lastUploaded !== undefined) {
        setSelectedPath(lastUploaded);
        void studioAgentController.refreshMediaAssets();
      }
    },
    [filesStore, studioAgentController],
  );

  const handleDeleteEntry = useCallback(
    async (relPath: WorkspaceRelPath): Promise<boolean> => {
      await onBeforeDiskFileMutation?.();
      const ok = await filesStore.deleteEntry(relPath);
      if (ok) {
        void studioAgentController.refreshMediaAssets();
      }
      return ok;
    },
    [onBeforeDiskFileMutation, filesStore, studioAgentController],
  );

  const handleNavigateMentionInAgentic = useCallback(
    (mention: ParsedStudioElementMention): void => {
      if (mention.kind === 'file') {
        setSelectedPath(mention.relPath);
        return;
      }
      if (mention.kind === 'ui' && folded.sandboxUi?.entryPath !== undefined) {
        setSelectedPath(folded.sandboxUi.entryPath);
        return;
      }
      if (mention.kind === 'actor' && sourceMap?.actors[mention.characterId] !== undefined) {
        const actorPath = sourceMap.actors[mention.characterId];
        if (actorPath !== undefined) {
          setSelectedPath(actorPath);
          return;
        }
      }
      if (mention.kind === 'opening' && sourceMap?.openings[mention.openingId] !== undefined) {
        const openPath = sourceMap.openings[mention.openingId];
        if (openPath !== undefined) {
          setSelectedPath(openPath);
          return;
        }
      }
      if (mention.kind === 'section' && sourceMap?.sections[mention.targetId] !== undefined) {
        const secPath = sourceMap.sections[mention.targetId];
        if (secPath !== undefined) {
          setSelectedPath(secPath);
          return;
        }
      }
      if (mention.kind === 'trigger' && sourceMap?.triggers[mention.targetId] !== undefined) {
        const trigPath = sourceMap.triggers[mention.targetId];
        if (trigPath !== undefined) {
          setSelectedPath(trigPath);
          return;
        }
      }
      if (mention.kind === 'table' && sourceMap?.tables[mention.tableKey] !== undefined) {
        const tablePath = sourceMap.tables[mention.tableKey];
        if (tablePath !== undefined) {
          setSelectedPath(tablePath);
          return;
        }
      }
      if (mention.kind === 'script' && sourceMap?.scripts[mention.scriptId] !== undefined) {
        const scriptPath = sourceMap.scripts[mention.scriptId];
        if (scriptPath !== undefined) {
          setSelectedPath(scriptPath);
          return;
        }
      }
      if (mention.kind === 'state' && sourceMap?.statePath !== undefined) {
        setSelectedPath(sourceMap.statePath);
        return;
      }
      onNavigateToMention(mention);
    },
    [folded.sandboxUi, sourceMap, onNavigateToMention],
  );

  return (
    <div
      data-agentic-studio-view="true"
      className="flex min-h-0 flex-1 overflow-hidden bg-surface-canvas"
    >
      {/* ① Leftmost Column: Full-Height Primary AI Architect Conversation */}
      <div className="flex h-full min-h-0 w-[380px] shrink-0 flex-col xl:w-[430px]">
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <StudioAgentPane
            controller={studioAgentController}
            catalog={catalog}
            mediaAssetsOverride={projectMediaAssets}
            workspaceTree={workspaceTree}
            activeFolded={folded}
            activeRootDraft={activeRootDraft}
            {...(focusedLayer !== undefined ? { focusedLayer } : {})}
            layerTitles={layerTitles}
            layoutVariant="primary"
            hideCloseButton={true}
            {...(composerFocusNonce !== undefined ? { focusNonce: composerFocusNonce } : {})}
            {...(pendingComposerInject !== undefined ? { pendingComposerInject } : {})}
            {...(turnGitCheckpoints !== undefined ? { turnGitCheckpoints } : {})}
            {...(onUndoTurnGitCheckpoint !== undefined ? { onUndoTurnGitCheckpoint } : {})}
            {...(onOpenGitHistory !== undefined ? { onOpenGitHistory } : {})}
            onFocusLayer={onSelectProject}
            onPreviewFrontend={(layerId) => {
              if (folded.sandboxUi?.entryPath !== undefined) {
                setSelectedPath(folded.sandboxUi.entryPath);
              } else {
                onPreviewFrontend(layerId);
              }
            }}
            onOpenFileInVisualCanvas={handleSelectRawPath}
            onNavigateToMention={handleNavigateMentionInAgentic}
            onClose={() => undefined}
          />
        </div>
      </div>

      {/* ② Middle Column: Collapsible 1:1 Isomorphic Semantic File Tree */}
      <AgenticSemanticTreePane
        tree={workspaceTree}
        loading={filesSnap.loadingTree}
        collapsed={treeCollapsed}
        selectedFilePath={effectiveSelectedPath}
        recentTouchedFiles={filesSnap.recentTouchedFiles}
        semanticIndex={semanticIndex}
        actionError={filesSnap.lastActionError}
        onClearActionError={() => filesStore.clearActionError()}
        onDeleteEntry={handleDeleteEntry}
        onToggleCollapsed={handleToggleCollapsed}
        onSelectFile={setSelectedPath}
        onUploadAssetFiles={handleUploadAssetFiles}
        {...(onOpenImageGen !== undefined ? { onOpenImageGen } : {})}
        onReferenceInAiChat={(mention) => onInjectPrompt(mention, 'append-mention')}
      />

      {/* ③ Rightmost Column: Zero-Code Visual Editor / Live Stage / Fallback Card */}
      <AgenticVisualCanvas
        presentation={activePresentation}
        draftLayer={activeRootDraft}
        folded={folded}
        projectTitle={projectDisplayTitle}
        projectMediaAssets={projectMediaAssets}
        layerTitles={layerTitles}
        algebraStore={algebraStore}
        filesStore={filesStore}
        {...(rpc !== undefined ? { rpc } : {})}
        onOpenFullFrontendPreview={onOpenFullFrontendPreview}
        {...(onOpenModuleLibrary !== undefined ? { onOpenModuleLibrary } : {})}
        onOpenSettings={onOpenSettings}
        onMediaChanged={() => {
          void filesStore.refreshTree();
          void studioAgentController.refreshMediaAssets();
        }}
        onDeleteEntry={handleDeleteEntry}
        onSendAiInstruction={(instruction) => onInjectPrompt(instruction, 'replace')}
      />
    </div>
  );
}
