import { useLocalization } from '@fluent/react';
import {
  type FoldedLayerComposition,
  formatActorMention,
  formatCasMention,
  formatFileMention,
  isTopLevelProject,
  type LayerId,
  type MediaAssetSummary,
  type ParsedStudioElementMention,
  type PromptLayerDef,
  readCastCapability,
  readOpeningsCapability,
  type SandboxUiSurfaceDef,
  type WorkspaceEntryNode,
} from '@virtualism/shared';
import {
  BookOpen,
  Code2,
  Database,
  FileCode2,
  FolderKanban,
  Image as ImageIcon,
  ImagePlus,
  LayoutPanelTop,
  Plus,
  Sparkles,
  User,
} from 'lucide-react';
import { type ChangeEvent, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ImageGenDialog } from '../../../entities/image-gen.ts';
import {
  type StudioAgentComposerInject,
  StudioAgentPane,
  type StudioAgentStore,
} from '../../../features/studio-agent.ts';
import { formatFluentAttribute, formatFluentMessage } from '../../../shared/i18n.ts';
import { resolveCasAssetUrl } from '../../../shared/rpc-client.ts';
import {
  Badge,
  Button,
  cn,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../shared/ui.ts';
import type { WorkspaceFilesStore } from '../model/workspace-files-store.ts';
import { AiReferenceButton } from './ai-reference-button.tsx';
import { SandboxPreviewWorkbench } from './sandbox-preview-workbench.tsx';

type AgenticCanvasTab = 'stage' | 'gallery' | 'files';

interface FlatWorkspaceFileItem {
  readonly relPath: string;
  readonly role: string;
  readonly sizeBytes: number;
}

function collectFlatFiles(nodes: readonly WorkspaceEntryNode[]): readonly FlatWorkspaceFileItem[] {
  const out: FlatWorkspaceFileItem[] = [];
  const visit = (list: readonly WorkspaceEntryNode[]) => {
    for (const entry of list) {
      if (entry.kind === 'directory') {
        visit(entry.children);
      } else {
        out.push({
          relPath: entry.relPath,
          role: entry.role,
          sizeBytes: entry.sizeBytes,
        });
      }
    }
  };
  visit(nodes);
  return out;
}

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

export interface AgenticStudioViewProps {
  readonly studioAgentController: StudioAgentStore;
  readonly filesStore: WorkspaceFilesStore;
  readonly catalog: readonly PromptLayerDef[];
  readonly activeRootDraft: PromptLayerDef;
  readonly focusedLayer?: PromptLayerDef;
  readonly folded: FoldedLayerComposition;
  readonly projectMediaAssets: readonly MediaAssetSummary[];
  readonly layerTitles: ReadonlyMap<LayerId, string>;
  readonly creatingProject: boolean;
  readonly pendingComposerInject?: StudioAgentComposerInject;
  readonly onSelectProject: (layerId: LayerId) => void;
  readonly onCreateProject: () => Promise<void>;
  readonly onPreviewFrontend: (layerId: LayerId) => void;
  readonly onOpenFullFrontendPreview: (surface: SandboxUiSurfaceDef) => void;
  readonly onOpenFileInIde: (filePath: string) => void;
  readonly onNavigateToMention: (mention: ParsedStudioElementMention) => void;
  readonly onInjectPrompt: (text: string, mode?: 'replace' | 'append-mention') => void;
  readonly onOpenSettings: () => void;
}

export function AgenticStudioView({
  studioAgentController,
  filesStore,
  catalog,
  activeRootDraft,
  focusedLayer,
  folded,
  projectMediaAssets,
  layerTitles,
  creatingProject,
  pendingComposerInject,
  onSelectProject,
  onCreateProject,
  onPreviewFrontend,
  onOpenFullFrontendPreview,
  onOpenFileInIde,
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
  const [rightTab, setRightTab] = useState<AgenticCanvasTab>('stage');
  const [imageGenOpen, setImageGenOpen] = useState(false);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  const projects = useMemo(() => catalog.filter((item) => isTopLevelProject(item)), [catalog]);
  const workspaceTree = filesSnap.unitSnapshot?.tree ?? [];
  const allFlatFiles = useMemo(() => collectFlatFiles(workspaceTree), [workspaceTree]);
  const castActors = useMemo(
    () => Object.values(readCastCapability(folded.capabilities).actors),
    [folded.capabilities],
  );
  const openings = useMemo(
    () => readOpeningsCapability(folded.capabilities),
    [folded.capabilities],
  );
  const stateFieldKeys = useMemo(
    () => Object.keys(folded.stateContract?.fields ?? {}),
    [folded.stateContract],
  );

  const projectDisplayTitle =
    activeRootDraft.title.trim().length > 0
      ? activeRootDraft.title.trim()
      : formatFluentMessage(l10n, 'lanes-studio-untitled-layer');

  const handleUploadAsset = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file === undefined) {
      return;
    }
    const cleanName =
      file.name.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'upload.png';
    const base64 = await encodeFileToBase64(file);
    const ok = await filesStore.uploadBinaryFile(`assets/uploads/${cleanName}`, base64, file.type);
    if (ok) {
      void studioAgentController.refreshMediaAssets();
    }
  };

  return (
    <div
      data-agentic-studio-view="true"
      className="flex min-h-0 flex-1 overflow-hidden bg-surface-canvas"
    >
      {/* Left Column: Project Switcher + Full-Height Studio Architect Conversation */}
      <div className="flex h-full min-h-0 w-[400px] shrink-0 flex-col xl:w-[460px]">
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
              onPreviewFrontend(layerId);
              setRightTab('stage');
            }}
            onOpenFileInIde={onOpenFileInIde}
            onNavigateToMention={onNavigateToMention}
            onClose={() => undefined}
          />
        </div>
      </div>

      {/* Right Column: Live Hot-Reloading Stage Preview, Visual Gallery, & Touched Files */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface-canvas">
        <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border-subtle bg-surface-panel px-3">
          <div
            role="tablist"
            aria-label={formatFluentMessage(l10n, 'lanes-agentic-canvas-tabs-aria')}
            className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-surface-canvas p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={rightTab === 'stage'}
              data-agentic-canvas-tab="stage"
              onClick={() => setRightTab('stage')}
              className={cn(
                'flex h-6 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors cursor-pointer',
                rightTab === 'stage'
                  ? 'bg-accent-primary text-accent-foreground shadow-2xs'
                  : 'text-fg-secondary hover:text-fg-primary',
              )}
            >
              <LayoutPanelTop className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-agentic-tab-stage')}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={rightTab === 'gallery'}
              data-agentic-canvas-tab="gallery"
              onClick={() => setRightTab('gallery')}
              className={cn(
                'flex h-6 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors cursor-pointer',
                rightTab === 'gallery'
                  ? 'bg-accent-primary text-accent-foreground shadow-2xs'
                  : 'text-fg-secondary hover:text-fg-primary',
              )}
            >
              <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-agentic-tab-gallery')}</span>
              <span className="font-mono text-[10px] opacity-80">
                {castActors.length + projectMediaAssets.length}
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={rightTab === 'files'}
              data-agentic-canvas-tab="files"
              onClick={() => setRightTab('files')}
              className={cn(
                'flex h-6 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors cursor-pointer',
                rightTab === 'files'
                  ? 'bg-accent-primary text-accent-foreground shadow-2xs'
                  : 'text-fg-secondary hover:text-fg-primary',
              )}
            >
              <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-agentic-tab-files')}</span>
              <span className="font-mono text-[10px] opacity-80">{allFlatFiles.length}</span>
            </button>
          </div>

          {folded.sandboxUi?.entryPath !== undefined && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-agentic-jump-ui-source="true"
              className="h-7 gap-1 px-2 text-xs text-fg-secondary hover:text-fg-primary"
              onClick={() => onOpenFileInIde(folded.sandboxUi?.entryPath ?? 'ui/index.html')}
            >
              <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{formatFluentMessage(l10n, 'lanes-agentic-open-ui-code-btn')}</span>
            </Button>
          )}
        </div>

        {/* Tab 1: Live Hot-Reloading Stage Preview */}
        {rightTab === 'stage' && (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-3">
            {folded.sandboxUi !== undefined ? (
              <SandboxPreviewWorkbench
                surface={folded.sandboxUi}
                folded={folded}
                projectId={activeRootDraft.id}
                worldTitle={projectDisplayTitle}
                fullModal={true}
                onExpandFullPreview={onOpenFullFrontendPreview}
                onEditHtml={() => onOpenFileInIde(folded.sandboxUi?.entryPath ?? 'ui/index.html')}
              />
            ) : (
              <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto rounded-2xl border border-dashed border-border-strong bg-surface-panel/70 p-8">
                <div className="flex max-w-xl flex-col items-center gap-4 text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-border-subtle bg-accent-primary/15 text-accent-primary">
                    <Sparkles className="h-6 w-6" aria-hidden="true" />
                  </div>
                  <div className="space-y-1.5">
                    <h3 className="text-base font-semibold text-fg-primary">
                      {projectDisplayTitle}
                    </h3>
                    <p className="text-xs leading-relaxed text-fg-secondary">
                      {activeRootDraft.summary ??
                        formatFluentMessage(l10n, 'lanes-agentic-no-ui-desc')}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <Badge variant="muted" className="gap-1 text-[11px]">
                      <User className="h-3 w-3 text-accent-primary" aria-hidden="true" />
                      <span>
                        {formatFluentMessage(l10n, 'lanes-agentic-stat-actors', {
                          count: castActors.length,
                        })}
                      </span>
                    </Badge>
                    <Badge variant="muted" className="gap-1 text-[11px]">
                      <Database className="h-3 w-3 text-accent-primary" aria-hidden="true" />
                      <span>
                        {formatFluentMessage(l10n, 'lanes-agentic-stat-state', {
                          count: stateFieldKeys.length,
                        })}
                      </span>
                    </Badge>
                    <Badge variant="muted" className="gap-1 text-[11px]">
                      <BookOpen className="h-3 w-3 text-accent-primary" aria-hidden="true" />
                      <span>
                        {formatFluentMessage(l10n, 'lanes-agentic-stat-openings', {
                          count: openings.length,
                        })}
                      </span>
                    </Badge>
                  </div>

                  {openings[0] !== undefined && (
                    <div className="w-full rounded-xl border border-border-subtle bg-surface-canvas p-3.5 text-left text-xs">
                      <div className="mb-1 font-semibold text-fg-primary">{openings[0].title}</div>
                      <p className="line-clamp-4 leading-relaxed text-fg-secondary">
                        {openings[0].segments.map((s) => s.markdown).join(' ')}
                      </p>
                    </div>
                  )}

                  <Button
                    type="button"
                    data-agentic-design-stage-cta="true"
                    onClick={() =>
                      onInjectPrompt(
                        formatFluentMessage(l10n, 'lanes-agentic-design-stage-prompt'),
                        'replace',
                      )
                    }
                    className="gap-1.5"
                  >
                    <Sparkles className="h-4 w-4" aria-hidden="true" />
                    <span>{formatFluentMessage(l10n, 'lanes-agentic-design-stage-btn')}</span>
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Tab 2: Cast Characters & Visual Assets Gallery */}
        {rightTab === 'gallery' && (
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
            {/* Cast Section */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-fg-primary">
                  {formatFluentMessage(l10n, 'lanes-actors-heading', { count: castActors.length })}
                </h3>
              </div>
              {castActors.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border-subtle bg-surface-panel/60 px-4 py-4 text-xs text-fg-muted">
                  {formatFluentMessage(l10n, 'lanes-agentic-cast-empty')}
                </p>
              ) : (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {castActors.map((actor) => {
                    const avatarSrc =
                      actor.presentation.avatar !== undefined
                        ? resolveCasAssetUrl(actor.presentation.avatar)
                        : undefined;
                    return (
                      <div
                        key={actor.id}
                        className="flex items-center justify-between gap-2.5 rounded-xl border border-border-subtle bg-surface-panel p-2.5"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          {avatarSrc !== undefined ? (
                            <img
                              src={avatarSrc}
                              alt={actor.name}
                              className="h-10 w-10 shrink-0 rounded-lg border border-border-subtle bg-surface-canvas object-cover"
                            />
                          ) : (
                            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border-subtle bg-accent-primary/15 text-sm font-semibold text-accent-primary">
                              {actor.name.slice(0, 1)}
                            </span>
                          )}
                          <div className="min-w-0">
                            <div className="truncate text-xs font-semibold text-fg-primary">
                              {actor.name}
                            </div>
                            <div className="truncate font-mono text-[10px] text-fg-muted">
                              {actor.id}
                            </div>
                          </div>
                        </div>
                        <AiReferenceButton
                          mention={formatActorMention(actor.id)}
                          onReference={(m) => onInjectPrompt(m, 'append-mention')}
                        />
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Assets Section */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-fg-primary">
                  {formatFluentMessage(l10n, 'lanes-explorer-media-heading')} (
                  {projectMediaAssets.length})
                </h3>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 gap-1 px-2.5 text-xs"
                    onClick={() => uploadInputRef.current?.click()}
                  >
                    <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{formatFluentMessage(l10n, 'lanes-agentic-upload-asset-btn')}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="h-7 gap-1 px-2.5 text-xs"
                    onClick={() => setImageGenOpen(true)}
                  >
                    <Sparkles className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
                    <span>{formatFluentMessage(l10n, 'lanes-explorer-ai-image-btn')}</span>
                  </Button>
                  <input
                    ref={uploadInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                    className="hidden"
                    onChange={(e) => {
                      void handleUploadAsset(e);
                    }}
                  />
                </div>
              </div>

              {projectMediaAssets.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border-subtle bg-surface-panel/60 px-4 py-6 text-center text-xs text-fg-muted">
                  {formatFluentMessage(l10n, 'lanes-explorer-media-empty')}
                </p>
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                  {projectMediaAssets.map((asset) => {
                    const isImg = asset.mimeType.startsWith('image/');
                    const imgUrl = isImg ? resolveCasAssetUrl(asset.uri) : undefined;
                    const mentionToken =
                      asset.relPath !== undefined
                        ? formatFileMention(asset.relPath)
                        : formatCasMention(asset.sha256);
                    return (
                      <div
                        key={asset.uri}
                        className="group flex flex-col overflow-hidden rounded-xl border border-border-subtle bg-surface-panel"
                      >
                        <button
                          type="button"
                          disabled={asset.relPath === undefined}
                          onClick={() => {
                            if (asset.relPath !== undefined) {
                              onOpenFileInIde(asset.relPath);
                            }
                          }}
                          className="flex aspect-4/3 w-full items-center justify-center overflow-hidden bg-surface-canvas cursor-pointer"
                        >
                          {imgUrl !== undefined ? (
                            <img
                              src={imgUrl}
                              alt={asset.label}
                              className="h-full w-full object-cover transition-transform group-hover:scale-105"
                            />
                          ) : (
                            <ImageIcon className="h-6 w-6 text-fg-muted" aria-hidden="true" />
                          )}
                        </button>
                        <div className="flex items-center justify-between gap-1.5 px-2.5 py-2">
                          <div className="min-w-0">
                            <div className="truncate text-xs font-medium text-fg-primary">
                              {asset.label}
                            </div>
                            <div className="truncate font-mono text-[10px] text-fg-muted">
                              {asset.relPath ?? asset.sha256.slice(0, 12)}
                            </div>
                          </div>
                          <AiReferenceButton
                            mention={mentionToken}
                            onReference={(m) => onInjectPrompt(m, 'append-mention')}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        )}

        {/* Tab 3: Touched Files & Full Project Directory Quick-Jump */}
        {rightTab === 'files' && (
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
            {filesSnap.recentTouchedFiles.length > 0 && (
              <section className="space-y-2">
                <h3 className="text-xs font-semibold text-fg-primary">
                  {formatFluentMessage(l10n, 'lanes-agentic-recent-files-heading')}
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  {filesSnap.recentTouchedFiles.map((filePath) => (
                    <button
                      key={filePath}
                      type="button"
                      onClick={() => onOpenFileInIde(filePath)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-accent-primary/40 bg-accent-primary/10 px-2.5 py-1 font-mono text-xs text-fg-primary transition-colors hover:bg-accent-primary/20 cursor-pointer"
                    >
                      <FileCode2 className="h-3.5 w-3.5 text-accent-primary" aria-hidden="true" />
                      <span>{filePath}</span>
                    </button>
                  ))}
                </div>
              </section>
            )}

            <section className="space-y-2">
              <h3 className="text-xs font-semibold text-fg-primary">
                {formatFluentMessage(l10n, 'lanes-ws-files-heading')} ({allFlatFiles.length})
              </h3>
              {allFlatFiles.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border-subtle bg-surface-panel/60 px-4 py-6 text-center text-xs text-fg-muted">
                  {formatFluentMessage(l10n, 'lanes-ws-empty-tree')}
                </p>
              ) : (
                <div className="divide-y divide-border-subtle overflow-hidden rounded-xl border border-border-subtle bg-surface-panel">
                  {allFlatFiles.map((item) => (
                    <div
                      key={item.relPath}
                      className="flex items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-surface-elevated/60"
                    >
                      <button
                        type="button"
                        data-agentic-open-file={item.relPath}
                        onClick={() => onOpenFileInIde(item.relPath)}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
                      >
                        <FileCode2
                          className="h-3.5 w-3.5 shrink-0 text-accent-primary"
                          aria-hidden="true"
                        />
                        <span className="truncate font-mono text-fg-primary">{item.relPath}</span>
                        <Badge variant="muted" className="shrink-0 font-mono text-[10px]">
                          {item.role}
                        </Badge>
                      </button>

                      <div className="flex shrink-0 items-center gap-1">
                        <AiReferenceButton
                          mention={formatFileMention(item.relPath)}
                          onReference={(m) => onInjectPrompt(m, 'append-mention')}
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          aria-label={formatFluentAttribute(
                            l10n,
                            'lanes-agentic-open-in-ide-aria',
                            'aria-label',
                            { path: item.relPath },
                          )}
                          className="h-6 px-2 text-[11px]"
                          onClick={() => onOpenFileInIde(item.relPath)}
                        >
                          {formatFluentMessage(l10n, 'lanes-agentic-open-in-ide-btn')}
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </div>

      <ImageGenDialog
        open={imageGenOpen}
        onOpenChange={setImageGenOpen}
        projectId={activeRootDraft.id}
        availableMediaAssets={projectMediaAssets}
        onOpenSettings={onOpenSettings}
        onMediaSaved={() => {
          void filesStore.refreshTree();
          void studioAgentController.refreshMediaAssets();
        }}
      />
    </div>
  );
}
