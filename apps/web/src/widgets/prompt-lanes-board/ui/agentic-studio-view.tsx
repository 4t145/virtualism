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
import { FolderKanban, Plus } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  type StudioAgentComposerInject,
  StudioAgentPane,
  type StudioAgentStore,
} from '../../../features/studio-agent.ts';
import { formatFluentMessage } from '../../../shared/i18n.ts';
import type { TavernRpcClient } from '../../../shared/rpc-client.ts';
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../shared/ui.ts';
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
  readonly creatingProject: boolean;
  readonly treeCollapsed?: boolean;
  readonly pendingComposerInject?: StudioAgentComposerInject;
  readonly onToggleTreeCollapsed?: () => void;
  readonly onSelectProject: (layerId: LayerId) => void;
  readonly onCreateProject: () => Promise<void>;
  readonly onPreviewFrontend: (layerId: LayerId) => void;
  readonly onOpenFullFrontendPreview: (surface: SandboxUiSurfaceDef) => void;
  readonly onOpenFileInIde?: (filePath: string) => void;
  readonly onNavigateToMention: (mention: ParsedStudioElementMention) => void;
  readonly onInjectPrompt: (text: string, mode?: 'replace' | 'append-mention') => void;
  readonly onOpenSettings: () => void;
}

/**
 * Zero-Scare 3-Column Agentic Studio View:
 * - Leftmost: Project switcher + Studio AI Architect conversation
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
  creatingProject,
  treeCollapsed: controlledTreeCollapsed,
  pendingComposerInject,
  onToggleTreeCollapsed,
  onSelectProject,
  onCreateProject,
  onPreviewFrontend,
  onOpenFullFrontendPreview,
  onNavigateToMention,
  onInjectPrompt,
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

  const projects = useMemo(() => catalog.filter((item) => isTopLevelProject(item)), [catalog]);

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

  // Reset or keep valid selection across project switches and file deletions
  useEffect(() => {
    if (selectedPath !== undefined) {
      const stillExists =
        findFileNodeInTree(workspaceTree, selectedPath) !== undefined ||
        selectedPath === 'project.yaml' ||
        selectedPath === 'layer.yaml';
      if (stillExists) {
        return;
      }
    }
    setSelectedPath(defaultSelectedPath);
  }, [workspaceTree, selectedPath, defaultSelectedPath]);

  const effectiveSelectedPath: WorkspaceRelPath | undefined =
    selectedPath ??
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

  const handleUploadAssetFile = useCallback(
    async (file: File): Promise<void> => {
      const cleanName =
        file.name.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'asset.png';
      const targetRel = parseWorkspaceRelPath(`assets/uploads/${cleanName}`);
      const base64 = await encodeFileToBase64(file);
      const ok = await filesStore.uploadBinaryFile(targetRel, base64, file.type);
      if (ok) {
        setSelectedPath(targetRel);
        void studioAgentController.refreshMediaAssets();
      }
    },
    [filesStore, studioAgentController],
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
      {/* ① Leftmost Column: Project Switcher + Primary AI Architect Conversation */}
      <div className="flex h-full min-h-0 w-[380px] shrink-0 flex-col xl:w-[430px]">
        <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-r border-b border-border-subtle bg-surface-elevated/60 px-3">
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <FolderKanban className="h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden="true" />
            {projects.length > 0 ? (
              <div className="min-w-0 flex-1">
                <Select
                  value={activeRootDraft.id}
                  onValueChange={(val) => {
                    const matched = projects.find((p) => p.id === val);
                    if (matched !== undefined) {
                      onSelectProject(matched.id);
                    }
                  }}
                >
                  <SelectTrigger
                    data-agentic-project-select="true"
                    aria-label={formatFluentMessage(l10n, 'lanes-agentic-project-select-aria')}
                    className="h-7 min-w-0 border-border-subtle bg-surface-canvas px-2 text-xs font-semibold"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {projects.map((proj) => (
                      <SelectItem key={proj.id} value={proj.id}>
                        {proj.title.trim().length > 0 ? proj.title : proj.id}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : (
              <span className="truncate text-xs font-semibold text-fg-primary">
                {projectDisplayTitle}
              </span>
            )}
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={creatingProject}
            data-agentic-new-project="true"
            className="h-7 shrink-0 gap-1 px-2 text-xs"
            onClick={() => {
              void onCreateProject();
            }}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{formatFluentMessage(l10n, 'lanes-agentic-new-project-btn')}</span>
          </Button>
        </div>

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
            {...(pendingComposerInject !== undefined ? { pendingComposerInject } : {})}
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
        onToggleCollapsed={handleToggleCollapsed}
        onSelectFile={setSelectedPath}
        onUploadAssetFile={handleUploadAssetFile}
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
        onOpenSettings={onOpenSettings}
        onMediaChanged={() => {
          void filesStore.refreshTree();
          void studioAgentController.refreshMediaAssets();
        }}
        onSendAiInstruction={(instruction) => onInjectPrompt(instruction, 'replace')}
      />
    </div>
  );
}
