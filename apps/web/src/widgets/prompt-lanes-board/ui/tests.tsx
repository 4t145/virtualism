// @vitest-environment happy-dom
import { LocalizationProvider } from '@fluent/react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import {
  BUILTIN_CAPABILITY_IDS,
  foldLayerStack,
  formatCasAssetUri,
  formatWorkspaceAssetUri,
  type ImageGenGenerateInput,
  type ImageGenGenerateOutput,
  type MediaAssetSummary,
  type PromptLayerDef,
  parseCasSha256,
  parseCharacterId,
  parseLayerId,
  parseWorkspaceRelPath,
  type SandboxUiSurfaceDef,
  VIRTUALISM_RPC_SCHEMAS,
  type WorkspaceEntryNode,
  type WorkspaceGitStatusSnapshot,
  type WorkspaceUnitSnapshot,
} from '@virtualism/shared';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTavernA2UIService } from '../../../entities/a2ui-surface.ts';
import imageGenEnUs from '../../../entities/image-gen/i18n/en-US.ftl';
import imageGenZhCn from '../../../entities/image-gen/i18n/zh-CN.ftl';
import { ImageGenDialog } from '../../../entities/image-gen.ts';
import sandboxHudEnUs from '../../../entities/sandbox-hud/i18n/en-US.ftl';
import sandboxHudZhCn from '../../../entities/sandbox-hud/i18n/zh-CN.ftl';
import bundleImportEnUs from '../../../features/bundle-import/i18n/en-US.ftl';
import bundleImportZhCn from '../../../features/bundle-import/i18n/zh-CN.ftl';
import {
  createBundleImportApi,
  createBundleImportFlowStore,
} from '../../../features/bundle-import.ts';
import studioAgentEnUs from '../../../features/studio-agent/i18n/en-US.ftl';
import studioAgentZhCn from '../../../features/studio-agent/i18n/zh-CN.ftl';
import { createStudioAgentStore } from '../../../features/studio-agent.ts';
import { createTavernI18nService } from '../../../shared/i18n.ts';
import { createTavernLiveSessionBridge } from '../../../shared/live-session.ts';
import { createTavernRpcClient } from '../../../shared/rpc-client.ts';
import { createTavernStoryUIService } from '../../../shared/story-ui.ts';
import { createTavernThemeService } from '../../../shared/theme.ts';
import { type TavernShellContextValue, TavernShellProvider } from '../../../shared/ui.ts';
import { clearPersistedWorkspace, PromptLanesBoardWidget } from '../../prompt-lanes-board.tsx';
import lanesEnUs from '../i18n/en-US.ftl';
import lanesZhCn from '../i18n/zh-CN.ftl';
import { planAssetUploadPaths } from '../model/asset-uploads.ts';
import { createLayerAlgebraStore } from '../model/layer-algebra-store.ts';
import {
  buildSemanticWorkspaceIndex,
  pickDefaultAgenticSelectedPath,
} from '../model/semantic-file-lens.ts';
import { resolveTreeEntryShortcut } from '../model/tree-shortcuts.ts';
import { createWorkspaceFilesStore } from '../model/workspace-files-store.ts';
import { AgenticSemanticTreePane } from './agentic-semantic-tree.tsx';
import { AgenticStudioView } from './agentic-studio-view.tsx';
import { SandboxPreviewWorkbench } from './sandbox-preview-workbench.tsx';
import { StudioBottomBar } from './studio-bottom-bar.tsx';
import { StudioExplorerPane } from './studio-explorer-pane.tsx';
import { StudioHeaderBar } from './studio-header-bar.tsx';
import {
  CreateProjectTemplateDialog,
  WorkspaceCatalogPopover,
} from './workspace-catalog-popover.tsx';
import { WorkspaceFileEditorPane, WorkspaceFileTreePane } from './workspace-file-workbench.tsx';

const REF_SHA = parseCasSha256('4'.repeat(64));
const OUT_SHA = parseCasSha256('9'.repeat(64));

afterEach(() => {
  cleanup();
});

describe('widgets/prompt-lanes-board WorkspaceCatalogPopover, Templates & File-Tree Image Gen', () => {
  it('triggers project-scoped ImageGenDialog from WorkspaceFileTreePane with workspace media assets and invokes imageGen/generate', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeLanes = i18nCtrl.service.registerResources({
      namespace: 'widgets.prompt-lanes-board',
      resources: { 'zh-CN': lanesZhCn, 'en-US': lanesEnUs },
    });
    const disposeImg = i18nCtrl.service.registerResources({
      namespace: 'entities.image-gen',
      resources: { 'zh-CN': imageGenZhCn, 'en-US': imageGenEnUs },
    });

    const generateRequests: unknown[] = [];
    const generatedUri = formatCasAssetUri(OUT_SHA);
    const projectId = parseLayerId('demo-studio-project');
    const existingRef: MediaAssetSummary = {
      sha256: REF_SHA,
      uri: formatCasAssetUri(REF_SHA),
      mimeType: 'image/png',
      sizeBytes: 512,
      label: 'Existing Bg',
      tags: ['studio'],
      createdAtMs: 1_700_000_000_000,
      projectIds: [projectId],
    };

    const output: ImageGenGenerateOutput = {
      asset: {
        sha256: OUT_SHA,
        uri: generatedUri,
        mimeType: 'image/png',
        sizeBytes: 2048,
        label: 'Generated Bg',
        tags: ['studio'],
        createdAtMs: 1_700_000_000_100,
        projectIds: [projectId],
        relPath: parseWorkspaceRelPath('assets/generated/bg.png'),
      },
      routeId: 'google-gemini',
      protocol: 'google-gemini',
      model: 'gemini-2.5-flash-image',
      aspectRatio: '16:9',
      elapsedMs: 800,
    };

    const rpc = createTavernRpcClient({
      call: async (_channel, endpoint, payload) => {
        if (endpoint === 'workspace/getSnapshot') {
          return {
            ok: true,
            value: {
              snapshot: {
                scope: 'project',
                ownerId: projectId,
                revision: 1,
                tree: [],
                compiledLayers: [],
                sourceMap: {
                  scope: 'project',
                  ownerId: projectId,
                  manifestPath: parseWorkspaceRelPath('project.yaml'),
                  sections: {},
                  triggers: {},
                  actors: {},
                  openings: {},
                  tables: {},
                  scripts: {},
                  uiFiles: [],
                },
                diagnostics: [],
              },
              workspaceRevision: 1,
            },
          };
        }
        if (endpoint === 'imageGen/getConfig') {
          return {
            ok: true,
            value: {
              defaultRouteId: 'auto',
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
              ],
            },
          };
        }
        if (endpoint === 'imageGen/generate') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['imageGen/generate'].request.parse(payload);
          generateRequests.push(parsed);
          return { ok: true, value: output };
        }
        return { ok: false, error: { code: 'UNUSED', message: endpoint, details: {} } };
      },
    });

    const filesStore = createWorkspaceFilesStore({ rpc });
    const onMediaSaved = vi.fn();

    try {
      await filesStore.syncTargetUnit({ scope: 'project', ownerId: projectId });
      let dialogOpen = false;
      const { container, rerender } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <div>
            <WorkspaceFileTreePane
              filesStore={filesStore}
              onOpenImageGen={() => {
                dialogOpen = true;
              }}
            />
            <ImageGenDialog
              open={dialogOpen}
              onOpenChange={() => undefined}
              rpc={rpc}
              projectId={projectId}
              availableMediaAssets={[existingRef]}
              onMediaSaved={onMediaSaved}
            />
          </div>
        </LocalizationProvider>,
      );

      const aiImageBtn = container.querySelector('[data-workspace-ai-image-btn="true"]');
      expect(aiImageBtn instanceof HTMLButtonElement).toBe(true);
      if (aiImageBtn instanceof HTMLButtonElement) {
        fireEvent.click(aiImageBtn);
      }
      expect(dialogOpen).toBe(true);

      rerender(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <div>
            <WorkspaceFileTreePane filesStore={filesStore} onOpenImageGen={() => undefined} />
            <ImageGenDialog
              open={true}
              onOpenChange={() => undefined}
              rpc={rpc}
              projectId={projectId}
              availableMediaAssets={[existingRef]}
              onMediaSaved={onMediaSaved}
            />
          </div>
        </LocalizationProvider>,
      );

      await waitFor(() => {
        expect(document.querySelector('[data-image-gen-dialog="true"]')).not.toBeNull();
      });

      const dialog = document.querySelector('[data-image-gen-dialog="true"]');
      expect(dialog instanceof HTMLElement).toBe(true);
      if (dialog instanceof HTMLElement) {
        const refChip = dialog.querySelector(`[data-image-gen-ref-chip="${REF_SHA}"]`);
        expect(refChip instanceof HTMLButtonElement).toBe(true);
        if (refChip instanceof HTMLButtonElement) {
          fireEvent.click(refChip);
        }

        const promptTextarea = dialog.querySelector('[data-image-gen-prompt-input="true"]');
        if (promptTextarea instanceof HTMLTextAreaElement) {
          fireEvent.change(promptTextarea, { target: { value: 'Rainy cyber neon alley' } });
        }

        const aspectBtn = dialog.querySelector('[data-image-gen-aspect="16:9"]');
        if (aspectBtn instanceof HTMLButtonElement) {
          fireEvent.click(aspectBtn);
        }

        const submitBtn = dialog.querySelector('[data-image-gen-submit-btn="true"]');
        if (submitBtn instanceof HTMLButtonElement) {
          fireEvent.click(submitBtn);
        }

        await waitFor(() => {
          expect(onMediaSaved).toHaveBeenCalledTimes(1);
        });
      }

      expect(generateRequests).toEqual([
        {
          prompt: 'Rainy cyber neon alley',
          aspectRatio: '16:9',
          projectId,
          referenceAssets: [existingRef.uri],
        },
      ]);
    } finally {
      filesStore.dispose();
      disposeImg();
      disposeLanes();
      i18nCtrl.dispose();
    }
  });

  it('renders a live spinning indicator on the StudioBottomBar AI Copilot toggle while studioAgentBusy is true even when collapsed', () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeLanes = i18nCtrl.service.registerResources({
      namespace: 'widgets.prompt-lanes-board',
      resources: { 'zh-CN': lanesZhCn, 'en-US': lanesEnUs },
    });

    try {
      const { container, rerender } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <StudioBottomBar
            stackWorkbenchOpen={true}
            studioAgentOpen={false}
            studioAgentBusy={false}
            autoSaveStatus="saved"
            hasPendingDirty={false}
            totalLayerCount={2}
            estimatedPrefixTokens={420}
            onToggleStackWorkbench={() => undefined}
            onToggleStudioAgent={() => undefined}
            onRetryAutoSave={() => undefined}
            onOpenCompilePreview={() => undefined}
          />
        </LocalizationProvider>,
      );

      expect(container.querySelector('[data-toggle-studio-explorer]')).toBeNull();
      const idleToggle = container.querySelector('[data-toggle-studio-agent="true"]');
      expect(idleToggle?.getAttribute('data-studio-agent-busy')).toBe('false');
      expect(idleToggle?.querySelector('.animate-spin')).toBeNull();

      rerender(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <StudioBottomBar
            stackWorkbenchOpen={true}
            studioAgentOpen={false}
            studioAgentBusy={true}
            autoSaveStatus="saved"
            hasPendingDirty={false}
            totalLayerCount={2}
            estimatedPrefixTokens={420}
            onToggleStackWorkbench={() => undefined}
            onToggleStudioAgent={() => undefined}
            onRetryAutoSave={() => undefined}
            onOpenCompilePreview={() => undefined}
          />
        </LocalizationProvider>,
      );

      expect(container.querySelector('[data-toggle-studio-explorer]')).toBeNull();
      const busyToggle = container.querySelector('[data-toggle-studio-agent="true"]');
      expect(busyToggle?.getAttribute('data-studio-agent-busy')).toBe('true');
      expect(busyToggle?.querySelector('.animate-spin')).not.toBeNull();
      expect(busyToggle?.querySelector('.animate-pulse')).not.toBeNull();

      // In Agentic View with projectFileCount and studioAgentBusy, render file count badge and live AI working indicator
      rerender(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <StudioBottomBar
            studioViewMode="agentic"
            stackWorkbenchOpen={true}
            agenticTreeOpen={false}
            projectFileCount={5}
            studioAgentOpen={false}
            studioAgentBusy={true}
            autoSaveStatus="saved"
            hasPendingDirty={false}
            totalLayerCount={2}
            estimatedPrefixTokens={420}
            onToggleStackWorkbench={() => undefined}
            onToggleAgenticTree={() => undefined}
            onToggleStudioAgent={() => undefined}
            onRetryAutoSave={() => undefined}
            onOpenCompilePreview={() => undefined}
          />
        </LocalizationProvider>,
      );

      expect(container.querySelector('[data-bottom-file-count="5"]')?.textContent).toBe('5');
      expect(container.querySelector('[data-bottom-agent-busy="true"]')).not.toBeNull();
      expect(container.querySelector('[data-bottom-agent-busy="true"]')?.textContent).toContain(
        'AI 生成中…',
      );
      const agenticSummaryBtn = container.querySelector('[data-bottom-compile-summary="true"]');
      expect(agenticSummaryBtn?.getAttribute('aria-label')).toBe('编译预览');
      expect(agenticSummaryBtn?.textContent).toContain('上下文 ~420 tokens');
      expect(agenticSummaryBtn?.textContent).not.toContain('层');

      // In Agentic View without onToggleAgenticTree, omit left dock and leading divider; keep calm saved telemetry and diagnostics hidden at 0
      rerender(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <StudioBottomBar
            studioViewMode="agentic"
            stackWorkbenchOpen={true}
            studioAgentOpen={false}
            studioAgentBusy={false}
            autoSaveStatus="saved"
            hasPendingDirty={false}
            diagnosticCount={0}
            totalLayerCount={2}
            estimatedPrefixTokens={420}
            onToggleStackWorkbench={() => undefined}
            onToggleStudioAgent={() => undefined}
            onRetryAutoSave={() => undefined}
            onOpenCompilePreview={() => undefined}
          />
        </LocalizationProvider>,
      );

      expect(container.querySelector('[data-toggle-studio-explorer]')).toBeNull();
      expect(container.querySelector('[data-toggle-agentic-tree]')).toBeNull();
      expect(container.querySelector('[data-bottom-dock-left]')).toBeNull();
      expect(container.querySelector('[data-bottom-diagnostics]')).toBeNull();
      expect(container.querySelector('[data-bottom-agent-busy]')).toBeNull();
      const statusStrip = container.querySelector('[data-bottom-status-strip="true"]');
      const savedStatus = statusStrip?.firstElementChild;
      expect(savedStatus?.getAttribute('data-studio-autosave-status')).toBe('saved');
      expect(savedStatus?.className).toContain('text-fg-muted');
      expect(savedStatus?.className).not.toContain('text-status-success');

      // In IDE View with diagnostics & saving/error status, show full layer summary, conditional diagnostics pill, and retry button
      let previewClicks = 0;
      let retryClicks = 0;
      rerender(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <StudioBottomBar
            studioViewMode="engineering"
            stackWorkbenchOpen={true}
            studioAgentOpen={false}
            studioAgentBusy={false}
            autoSaveStatus="error"
            hasPendingDirty={true}
            autoSaveError="Disk write failed"
            diagnosticCount={2}
            hasDiagnosticError={false}
            totalLayerCount={3}
            estimatedPrefixTokens={640}
            onToggleStackWorkbench={() => undefined}
            onToggleStudioAgent={() => undefined}
            onRetryAutoSave={() => {
              retryClicks += 1;
            }}
            onOpenCompilePreview={() => {
              previewClicks += 1;
            }}
          />
        </LocalizationProvider>,
      );

      const ideSummaryBtn = container.querySelector('[data-bottom-compile-summary="true"]');
      expect(ideSummaryBtn?.textContent).toContain('3 层 · ~640 tok');
      const warnDiagBtn = container.querySelector('[data-bottom-diagnostics="true"]');
      expect(warnDiagBtn?.getAttribute('data-diagnostic-severity')).toBe('warning');
      expect(warnDiagBtn?.className).toContain('text-status-warning');
      expect(warnDiagBtn?.textContent).toContain('2 项问题');
      if (warnDiagBtn instanceof HTMLButtonElement) {
        fireEvent.click(warnDiagBtn);
      }
      expect(previewClicks).toBe(1);

      const errorSaveBtn = container.querySelector('[data-studio-autosave-status="error"]');
      expect(errorSaveBtn instanceof HTMLButtonElement).toBe(true);
      if (errorSaveBtn instanceof HTMLButtonElement) {
        fireEvent.click(errorSaveBtn);
      }
      expect(retryClicks).toBe(1);

      rerender(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <StudioBottomBar
            studioViewMode="engineering"
            stackWorkbenchOpen={true}
            studioAgentOpen={false}
            studioAgentBusy={false}
            autoSaveStatus="saving"
            hasPendingDirty={false}
            diagnosticCount={1}
            hasDiagnosticError={true}
            totalLayerCount={3}
            estimatedPrefixTokens={640}
            onToggleStackWorkbench={() => undefined}
            onToggleStudioAgent={() => undefined}
            onRetryAutoSave={() => undefined}
            onOpenCompilePreview={() => undefined}
          />
        </LocalizationProvider>,
      );

      const savingEl = container.querySelector('[data-studio-autosave-status="saving"]');
      expect(savingEl?.className).toContain('text-accent-primary');
      expect(savingEl?.querySelector('.animate-spin')).not.toBeNull();
      const errDiagBtn = container.querySelector('[data-bottom-diagnostics="true"]');
      expect(errDiagBtn?.getAttribute('data-diagnostic-severity')).toBe('error');
      expect(errDiagBtn?.className).toContain('text-status-danger');
    } finally {
      disposeLanes();
      i18nCtrl.dispose();
    }
  });

  it('renders WorkspaceCatalogPopover without legacy CAS media drawer and supports CreateProjectTemplateDialog across all 5 starter templates', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeLanes = i18nCtrl.service.registerResources({
      namespace: 'widgets.prompt-lanes-board',
      resources: { 'zh-CN': lanesZhCn, 'en-US': lanesEnUs },
    });
    const disposeImport = i18nCtrl.service.registerResources({
      namespace: 'features.bundle-import',
      resources: { 'zh-CN': bundleImportZhCn, 'en-US': bundleImportEnUs },
    });

    const projA = parseLayerId('proj-explorer-a');
    const modShared = parseLayerId('mod-shared-dice');
    const alphaProject: PromptLayerDef = {
      id: projA,
      version: '1.0.0',
      kind: 'vrecipe',
      title: 'Project Alpha',
      includes: [],
      sections: {},
      triggers: {},
    };
    const catalog: readonly PromptLayerDef[] = [
      alphaProject,
      {
        id: modShared,
        version: '1.0.0',
        kind: 'vlayer',
        title: 'Shared Dice Rules',
        includes: [],
        sections: {},
        triggers: {},
      },
    ];

    const rpc = createTavernRpcClient({
      call: async (_channel, endpoint) => ({
        ok: false,
        error: { code: 'UNUSED', message: endpoint, details: {} },
      }),
    });

    const importStore = createBundleImportFlowStore({ api: createBundleImportApi(rpc) });
    const onOpenChange = vi.fn();
    const onOpenLayer = vi.fn();
    const confirmedTemplates: Array<{
      readonly title: string;
      readonly template: string;
      readonly folder?: string;
    }> = [];

    try {
      const { container, rerender } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <div>
            <WorkspaceCatalogPopover
              open={true}
              section="projects"
              sectionNonce={1}
              onOpenChange={onOpenChange}
              catalog={catalog}
              activeWork={{
                draft: alphaProject,
                isNew: false,
                hasCustomId: true,
                isDirty: false,
              }}
              focus={{ kind: 'self' }}
              baseEntryIds={[]}
              pendingCodeTrust={[]}
              loadingCatalog={false}
              deletingLayerId={null}
              rpc={rpc}
              importStore={importStore}
              onCreateProject={async () => undefined}
              onCreateLibraryLayer={async () => undefined}
              onCreateLocalLayerForProject={async () => undefined}
              onOpenLayer={onOpenLayer}
              onOpenProjectLocalLayer={() => undefined}
              onAddBaseLayer={() => undefined}
              onForkIntoCurrentProject={async () => undefined}
              onPublishLocalToLibrary={async () => undefined}
              onExportLayer={async () => undefined}
              onDeleteLayer={async () => undefined}
              onRefreshCatalog={() => undefined}
              onStatusNotice={() => undefined}
            />
            <CreateProjectTemplateDialog
              open={true}
              targetFolder="campaigns"
              creating={false}
              onOpenChange={() => undefined}
              onConfirmCreate={async (req) => {
                confirmedTemplates.push(req);
              }}
            />
          </div>
        </LocalizationProvider>,
      );

      // Legacy CAS media drawer and header AI image button are completely gone from StudioExplorerPane
      expect(container.querySelector('[data-workspace-catalog-popover="true"]')).not.toBeNull();
      expect(container.querySelector('[data-explorer-media-section="true"]')).toBeNull();
      expect(container.querySelector('[data-explorer-ai-image-btn="true"]')).toBeNull();

      // Switching requestedSection to 'library' jumps directly to the Module Library tab
      rerender(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <div>
            <WorkspaceCatalogPopover
              open={true}
              section="library"
              sectionNonce={2}
              onOpenChange={onOpenChange}
              catalog={catalog}
              activeWork={{
                draft: alphaProject,
                isNew: false,
                hasCustomId: true,
                isDirty: false,
              }}
              focus={{ kind: 'self' }}
              baseEntryIds={[]}
              pendingCodeTrust={[]}
              loadingCatalog={false}
              deletingLayerId={null}
              rpc={rpc}
              importStore={importStore}
              onCreateProject={async () => undefined}
              onCreateLibraryLayer={async () => undefined}
              onCreateLocalLayerForProject={async () => undefined}
              onOpenLayer={onOpenLayer}
              onOpenProjectLocalLayer={() => undefined}
              onAddBaseLayer={() => undefined}
              onForkIntoCurrentProject={async () => undefined}
              onPublishLocalToLibrary={async () => undefined}
              onExportLayer={async () => undefined}
              onDeleteLayer={async () => undefined}
              onRefreshCatalog={() => undefined}
              onStatusNotice={() => undefined}
            />
            <CreateProjectTemplateDialog
              open={true}
              targetFolder="campaigns"
              creating={false}
              onOpenChange={() => undefined}
              onConfirmCreate={async (req) => {
                confirmedTemplates.push(req);
              }}
            />
          </div>
        </LocalizationProvider>,
      );

      await waitFor(() => {
        expect(
          container.querySelector('[data-explorer-tab="library"]')?.getAttribute('aria-selected'),
        ).toBe('true');
      });

      // Template dialog exposes all 5 cross-genre starter cards: blank, companion, scifi, ancient, dnd
      const tplDialog = document.querySelector('[data-create-project-template-dialog="true"]');
      expect(tplDialog).not.toBeNull();
      for (const tplId of ['blank', 'companion', 'scifi', 'ancient', 'dnd']) {
        expect(
          tplDialog?.querySelector(`[data-project-template-option="${tplId}"]`),
        ).not.toBeNull();
      }

      const dndBtn = tplDialog?.querySelector('[data-project-template-option="dnd"]');
      if (dndBtn instanceof HTMLButtonElement) {
        fireEvent.click(dndBtn);
      }
      const confirmBtn = tplDialog?.querySelector('[data-project-template-confirm="true"]');
      if (confirmBtn instanceof HTMLButtonElement) {
        fireEvent.click(confirmBtn);
      }

      await waitFor(() => {
        expect(confirmedTemplates).toEqual([
          {
            title: '灰烬酒馆与龙骨地城',
            template: 'dnd',
            folder: 'campaigns',
          },
        ]);
      });
    } finally {
      disposeImport();
      disposeLanes();
      i18nCtrl.dispose();
    }
  });

  it('syncs on-disk directory tree in WorkspaceFileTreePane and auto-saves code edits with live split preview in WorkspaceFileEditorPane', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeLanes = i18nCtrl.service.registerResources({
      namespace: 'widgets.prompt-lanes-board',
      resources: { 'zh-CN': lanesZhCn, 'en-US': lanesEnUs },
    });
    const disposeHud = i18nCtrl.service.registerResources({
      namespace: 'entities.sandbox-hud',
      resources: { 'zh-CN': sandboxHudZhCn, 'en-US': sandboxHudEnUs },
    });

    const projId = parseLayerId('changan-file-workbench');
    const htmlPath = parseWorkspaceRelPath('ui/index.html');
    let diskHtml = '<main data-stage="v1"><h1>Lantern Stage</h1></main>';

    const buildCompiledLayer = (html: string): PromptLayerDef => ({
      id: projId,
      version: '1.0.0',
      kind: 'vrecipe',
      title: 'ChangAn File Workbench',
      includes: [],
      sections: {},
      triggers: {},
      sandboxUi: {
        mode: 'stage',
        entryPath: htmlPath,
        html,
      },
    });

    const buildSnapshot = (html: string): WorkspaceUnitSnapshot => ({
      scope: 'project',
      ownerId: projId,
      revision: 1,
      tree: [
        {
          kind: 'file',
          name: 'project.yaml',
          relPath: parseWorkspaceRelPath('project.yaml'),
          role: 'manifest',
          sizeBytes: 120,
          updatedAtMs: 1_700_000_000_000,
          isBinary: false,
        },
        {
          kind: 'directory',
          name: 'ui',
          relPath: parseWorkspaceRelPath('ui'),
          children: [
            {
              kind: 'file',
              name: 'index.html',
              relPath: htmlPath,
              role: 'ui',
              sizeBytes: html.length,
              updatedAtMs: 1_700_000_000_100,
              isBinary: false,
            },
          ],
        },
      ],
      compiledLayers: [buildCompiledLayer(html)],
      sourceMap: {
        scope: 'project',
        ownerId: projId,
        manifestPath: parseWorkspaceRelPath('project.yaml'),
        sections: {},
        triggers: {},
        actors: {},
        openings: {},
        tables: {},
        scripts: {},
        uiFiles: [htmlPath],
        uiEntryPath: htmlPath,
      },
      diagnostics: [],
    });

    const writeCalls: Array<{ readonly relPath: string; readonly content: string }> = [];
    const compiledNotifications: Array<readonly PromptLayerDef[]> = [];

    const rpc = createTavernRpcClient({
      call: async (_channel, endpoint, payload) => {
        if (endpoint === 'workspace/getSnapshot') {
          return { ok: true, value: { snapshot: buildSnapshot(diskHtml), workspaceRevision: 1 } };
        }
        if (endpoint === 'workspace/readFile') {
          const req = VIRTUALISM_RPC_SCHEMAS['workspace/readFile'].request.parse(payload);
          return {
            ok: true,
            value: {
              kind: 'text',
              relPath: req.relPath,
              role: 'ui',
              mimeType: 'text/html',
              sizeBytes: diskHtml.length,
              updatedAtMs: 1_700_000_000_100,
              content: diskHtml,
            },
          };
        }
        if (endpoint === 'workspace/writeFile') {
          const req = VIRTUALISM_RPC_SCHEMAS['workspace/writeFile'].request.parse(payload);
          diskHtml = req.content;
          writeCalls.push({ relPath: req.relPath, content: req.content });
          return {
            ok: true,
            value: {
              relPath: req.relPath,
              sizeBytes: req.content.length,
              updatedAtMs: 1_700_000_000_200,
              snapshot: buildSnapshot(diskHtml),
            },
          };
        }
        return { ok: false, error: { code: 'UNUSED', message: endpoint, details: {} } };
      },
    });

    const filesStore = createWorkspaceFilesStore({
      rpc,
      autoSaveDebounceMs: 25,
      onCompiledLayersChanged: (layers) => {
        compiledNotifications.push(layers);
      },
    });

    try {
      await filesStore.syncTargetUnit({ scope: 'project', ownerId: projId });
      const initialFolded = foldLayerStack([buildCompiledLayer(diskHtml)]);

      const { container } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <div className="flex h-[600px]">
            <WorkspaceFileTreePane filesStore={filesStore} />
            <WorkspaceFileEditorPane
              filesStore={filesStore}
              folded={initialFolded}
              projectTitle="ChangAn File Workbench"
            />
          </div>
        </LocalizationProvider>,
      );

      const openHtmlBtn = container.querySelector('[data-workspace-open-file="ui/index.html"]');
      expect(openHtmlBtn instanceof HTMLButtonElement).toBe(true);
      if (openHtmlBtn instanceof HTMLButtonElement) {
        fireEvent.click(openHtmlBtn);
      }

      await waitFor(() => {
        expect(container.querySelector('[data-workspace-code-editor="true"]')).not.toBeNull();
      });

      // Split live preview is mounted alongside the line-numbered code editor for ui/index.html
      expect(container.querySelector('[data-workspace-split-ui-preview="true"]')).not.toBeNull();

      const editor = container.querySelector(
        '[data-workspace-code-editor="true"]',
      ) as HTMLTextAreaElement;
      expect(editor.value).toContain('Lantern Stage');

      const updatedHtml = '<main data-stage="v2"><h1>Moonlit Lantern Stage</h1></main>';
      fireEvent.change(editor, { target: { value: updatedHtml } });

      await waitFor(() => {
        expect(writeCalls).toEqual([{ relPath: 'ui/index.html', content: updatedHtml }]);
        expect(compiledNotifications.length).toBeGreaterThanOrEqual(1);
        expect(
          container
            .querySelector('[data-workspace-file-save-status]')
            ?.getAttribute('data-workspace-file-save-status'),
        ).toBe('saved');
      });

      // Back to Visual Form closes the open file buffer cleanly
      const backBtn = container.querySelector('[data-workspace-back-to-visual="true"]');
      expect(backBtn instanceof HTMLButtonElement).toBe(true);
      if (backBtn instanceof HTMLButtonElement) {
        fireEvent.click(backBtn);
      }
      await waitFor(() => {
        expect(filesStore.getSnapshot().openFile.kind).toBe('idle');
      });
    } finally {
      filesStore.dispose();
      disposeHud();
      disposeLanes();
      i18nCtrl.dispose();
    }
  });

  it('switches StudioHeaderBar between Engineering IDE and Agentic View and jumps 1-click from Agentic View into Engineering file code', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeLanes = i18nCtrl.service.registerResources({
      namespace: 'widgets.prompt-lanes-board',
      resources: { 'zh-CN': lanesZhCn, 'en-US': lanesEnUs },
    });
    const disposeAgent = i18nCtrl.service.registerResources({
      namespace: 'features.studio-agent',
      resources: { 'zh-CN': studioAgentZhCn, 'en-US': studioAgentEnUs },
    });
    const disposeHud = i18nCtrl.service.registerResources({
      namespace: 'entities.sandbox-hud',
      resources: { 'zh-CN': sandboxHudZhCn, 'en-US': sandboxHudEnUs },
    });
    const disposeImg = i18nCtrl.service.registerResources({
      namespace: 'entities.image-gen',
      resources: { 'zh-CN': imageGenZhCn, 'en-US': imageGenEnUs },
    });

    const projId = parseLayerId('dual-studio-demo');
    const peiId = parseCharacterId('peizhao');
    const entryRel = parseWorkspaceRelPath('ui/index.html');
    const castRel = parseWorkspaceRelPath('cast/peizhao.yaml');
    const scriptRel = parseWorkspaceRelPath('scripts/shichen_investigate.js');
    const customModuleRel = parseWorkspaceRelPath('custom-tools/math-helper.ts');
    const portraitRel = parseWorkspaceRelPath('assets/portraits/pei.webp');
    const portraitUri = formatWorkspaceAssetUri('project', projId, portraitRel);
    const projectLayer: PromptLayerDef = {
      id: projId,
      version: '1.0.0',
      kind: 'vrecipe',
      title: 'Dual Studio Demo',
      includes: [],
      sections: {},
      triggers: {},
      scripts: {
        shichen_investigate: {
          id: 'shichen_investigate',
          description: '坊市勘查 — 消耗一刻时辰搜寻当前坊市线索。',
          code: '(ctx, args) => ({ clueFound: true, target: args.ward ?? "西市" })',
        },
      },
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.cast]: {
          actors: {
            [peiId]: {
              id: peiId,
              name: '裴昭',
              presentation: { avatar: portraitUri },
            },
          },
        },
      },
      sandboxUi: {
        mode: 'stage',
        entryPath: entryRel,
        html: '<section>Agentic Stage</section>',
      },
    };
    const snapshot: WorkspaceUnitSnapshot = {
      scope: 'project',
      ownerId: projId,
      revision: 1,
      tree: [
        {
          kind: 'directory',
          name: 'cast',
          relPath: parseWorkspaceRelPath('cast'),
          children: [
            {
              kind: 'file',
              name: 'peizhao.yaml',
              relPath: castRel,
              role: 'cast',
              sizeBytes: 96,
              updatedAtMs: 1_700_000_000_000,
              isBinary: false,
            },
          ],
        },
        {
          kind: 'directory',
          name: 'custom-tools',
          relPath: parseWorkspaceRelPath('custom-tools'),
          children: [
            {
              kind: 'file',
              name: 'math-helper.ts',
              relPath: customModuleRel,
              role: 'other',
              sizeBytes: 128,
              updatedAtMs: 1_700_000_000_000,
              isBinary: false,
            },
          ],
        },
        {
          kind: 'directory',
          name: 'scripts',
          relPath: parseWorkspaceRelPath('scripts'),
          children: [
            {
              kind: 'file',
              name: 'shichen_investigate.js',
              relPath: scriptRel,
              role: 'script',
              sizeBytes: 112,
              updatedAtMs: 1_700_000_000_000,
              isBinary: false,
            },
          ],
        },
        {
          kind: 'directory',
          name: 'ui',
          relPath: parseWorkspaceRelPath('ui'),
          children: [
            {
              kind: 'file',
              name: 'index.html',
              relPath: entryRel,
              role: 'ui',
              sizeBytes: 32,
              updatedAtMs: 1_700_000_000_000,
              isBinary: false,
            },
          ],
        },
      ],
      compiledLayers: [projectLayer],
      sourceMap: {
        scope: 'project',
        ownerId: projId,
        manifestPath: parseWorkspaceRelPath('project.yaml'),
        sections: {},
        triggers: {},
        actors: { [peiId]: castRel },
        openings: {},
        tables: {},
        scripts: { shichen_investigate: scriptRel },
        uiFiles: [entryRel],
        uiEntryPath: entryRel,
      },
      diagnostics: [],
    };

    let currentSnapshot: WorkspaceUnitSnapshot = snapshot;
    const rpc = createTavernRpcClient({
      call: async (_channel, endpoint) => {
        if (endpoint === 'workspace/getSnapshot') {
          return { ok: true, value: { snapshot: currentSnapshot, workspaceRevision: 1 } };
        }
        if (endpoint === 'assets/listMedia') {
          return { ok: true, value: { assets: [] } };
        }
        if (endpoint === 'sandbox/testScript') {
          return {
            ok: true,
            value: {
              ok: true,
              data: { clueFound: true, roll: 17 },
              nextWorldState: {},
              durationMs: 4,
            },
          };
        }
        return { ok: false, error: { code: 'UNUSED', message: endpoint, details: {} } };
      },
    });

    const algebraStore = createLayerAlgebraStore();
    algebraStore.loadCatalog([projectLayer]);
    algebraStore.openLayerForEditing(projId);
    const filesStore = createWorkspaceFilesStore({ rpc });
    const studioAgent = createStudioAgentStore({
      rpc,
      remote: {
        session: {
          list: async () => ({ ok: true, value: { items: [], hasMore: false } }),
          follow: () => {
            const gen = (async function* () {
              // idle mock follow stream
            })();
            return Object.assign(gen, {
              send: (_msg: never) => undefined,
              end: () => undefined,
              dispose: () => undefined,
            });
          },
        },
      },
    });

    const viewModeChanges: string[] = [];
    const injectedPrompts: string[] = [];

    try {
      await filesStore.syncTargetUnit({ scope: 'project', ownerId: projId });
      filesStore.recordTouchedFile('ui/index.html');

      const mediaAsset: MediaAssetSummary = {
        sha256: OUT_SHA,
        uri: portraitUri,
        mimeType: 'image/webp',
        sizeBytes: 1024,
        label: 'pei.webp',
        tags: [],
        createdAtMs: 1_700_000_000_000,
        projectIds: [projId],
        relPath: portraitRel,
      };

      const openingRel = parseWorkspaceRelPath('openings/start.md');
      const stageImgRel = parseWorkspaceRelPath('assets/stage/banner.svg');
      const projectLayerWithOpening: PromptLayerDef = {
        ...projectLayer,
        capabilities: {
          ...projectLayer.capabilities,
          [BUILTIN_CAPABILITY_IDS.openings]: {
            items: {
              start: {
                id: 'start',
                title: '深夜来信',
                segments: [
                  {
                    kind: 'narration',
                    id: 'open-start-0',
                    markdown: '雨点敲在窗台上，手机屏幕亮了起来。',
                    closed: true,
                  },
                ],
              },
            },
          },
        },
      };
      const foldedWithOpening = foldLayerStack([projectLayerWithOpening]);
      const snapshotWithAssets: WorkspaceUnitSnapshot = {
        ...snapshot,
        tree: [
          ...snapshot.tree,
          {
            kind: 'directory',
            name: 'openings',
            relPath: parseWorkspaceRelPath('openings'),
            children: [
              {
                kind: 'file',
                name: 'start.md',
                relPath: openingRel,
                role: 'opening',
                sizeBytes: 64,
                updatedAtMs: 1_700_000_000_000,
                isBinary: false,
              },
            ],
          },
          {
            kind: 'directory',
            name: 'assets',
            relPath: parseWorkspaceRelPath('assets'),
            children: [
              {
                kind: 'directory',
                name: 'stage',
                relPath: parseWorkspaceRelPath('assets/stage'),
                children: [
                  {
                    kind: 'file',
                    name: 'banner.svg',
                    relPath: stageImgRel,
                    role: 'asset',
                    sizeBytes: 128,
                    updatedAtMs: 1_700_000_000_000,
                    isBinary: true,
                    mimeType: 'image/svg+xml',
                  },
                ],
              },
            ],
          },
        ],
        compiledLayers: [projectLayerWithOpening],
        sourceMap: {
          ...snapshot.sourceMap,
          openings: { start: openingRel },
        },
      };
      currentSnapshot = snapshotWithAssets;
      await filesStore.refreshTree();

      const { container } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <div>
            <StudioHeaderBar
              activeWork={{
                draft: projectLayerWithOpening,
                isNew: false,
                hasCustomId: true,
                isDirty: false,
              }}
              focus={{ kind: 'self' }}
              docPropsOpen={false}
              launchingSession={false}
              availableOpenings={[]}
              selectedOpeningId=""
              studioViewMode="agentic"
              onChangeStudioViewMode={(mode) => viewModeChanges.push(mode)}
              onToggleWorkspaceCatalog={() => undefined}
              onToggleDocProps={() => undefined}
              onSelectProjectRoot={() => undefined}
              onUpdateTitle={() => undefined}
              onUpdateKind={() => undefined}
              onSelectOpeningId={() => undefined}
              onStartSession={async () => undefined}
            />
            <AgenticStudioView
              studioAgentController={studioAgent}
              algebraStore={algebraStore}
              filesStore={filesStore}
              rpc={rpc}
              catalog={[projectLayerWithOpening]}
              activeRootDraft={projectLayerWithOpening}
              folded={foldedWithOpening}
              projectMediaAssets={[mediaAsset]}
              layerTitles={new Map([[projId, projectLayerWithOpening.title]])}
              onSelectProject={() => undefined}
              onPreviewFrontend={() => undefined}
              onOpenFullFrontendPreview={() => undefined}
              onNavigateToMention={() => undefined}
              onInjectPrompt={(text) => injectedPrompts.push(text)}
              onOpenSettings={() => undefined}
            />
          </div>
        </LocalizationProvider>,
      );

      // Top header renders IDE View (not legacy "工程化 IDE") + Projects & Modules popup trigger
      const engBtn = container.querySelector('[data-studio-view-mode="engineering"]');
      expect(engBtn?.textContent).toContain('IDE 视图');
      expect(container.querySelector('[data-open-workspace-catalog="true"]')).not.toBeNull();
      if (engBtn instanceof HTMLButtonElement) {
        fireEvent.click(engBtn);
      }
      expect(viewModeChanges).toEqual(['engineering']);

      // 3-Column Agentic View mounts primary AI chat + expanded 1:1 Semantic File Tree + Live UI Stage by default
      expect(container.querySelector('[data-agentic-studio-view="true"]')).not.toBeNull();
      expect(container.querySelector('[data-studio-agent-close="true"]')).toBeNull();
      expect(container.querySelector('[data-agentic-file-tree="expanded"]')).not.toBeNull();
      expect(container.querySelector('[data-visual-editor="ui-stage"]')).not.toBeNull();

      // Nested assets/stage folder renders verbatim directory name ("stage"), never pre-baked "场景画卷"
      const stageDirBtn = container.querySelector('[data-agentic-tree-dir="assets/stage"]');
      expect(stageDirBtn?.querySelector('span')?.textContent).toBe('stage');
      expect(container.textContent).not.toContain('场景画卷');

      // Opening file defaults to universal prose Markdown editor (no forced Galgame speaker dropdown)
      const openingBtn = container.querySelector('[data-agentic-select-file="openings/start.md"]');
      expect(openingBtn?.textContent).toContain('深夜来信');
      if (openingBtn instanceof HTMLButtonElement) {
        fireEvent.click(openingBtn);
      }
      expect(container.querySelector('[data-visual-editor="opening-scene"]')).not.toBeNull();
      expect(container.querySelector('[data-visual-opening-prose="true"]')).not.toBeNull();
      expect(container.querySelector('[data-visual-opening-switch-prose="true"]')).toBeNull();

      // Opting into multi-speaker segments reveals segment mode on demand
      const toggleSegBtn = container.querySelector('[data-visual-opening-switch-segments="true"]');
      expect(toggleSegBtn).toBeInstanceOf(HTMLButtonElement);
      if (toggleSegBtn instanceof HTMLButtonElement) {
        fireEvent.click(toggleSegBtn);
      }
      expect(container.querySelector('[data-visual-opening-prose="true"]')).toBeNull();
      expect(container.querySelector('[data-visual-opening-switch-prose="true"]')).not.toBeNull();

      // Semantic tree translates cast/peizhao.yaml -> "裴昭" and preserves custom-tools/math-helper.ts 1:1
      const castFileBtn = container.querySelector('[data-agentic-select-file="cast/peizhao.yaml"]');
      expect(castFileBtn?.textContent).toContain('裴昭');
      if (castFileBtn instanceof HTMLButtonElement) {
        fireEvent.click(castFileBtn);
      }
      expect(container.querySelector('[data-visual-editor="cast-actor"]')).not.toBeNull();

      // Clicking scripts/shichen_investigate.js renders zero-code Rule Card & runs sandbox/testScript
      const scriptFileBtn = container.querySelector(
        '[data-agentic-select-file="scripts/shichen_investigate.js"]',
      );
      expect(scriptFileBtn?.textContent).toContain('坊市勘查');
      if (scriptFileBtn instanceof HTMLButtonElement) {
        fireEvent.click(scriptFileBtn);
      }
      expect(container.querySelector('[data-visual-editor="mechanic-script"]')).not.toBeNull();
      const runRuleBtn = container.querySelector('[data-visual-script-run-btn="true"]');
      if (runRuleBtn instanceof HTMLButtonElement) {
        fireEvent.click(runRuleBtn);
      }
      await waitFor(() => {
        expect(container.querySelector('[data-visual-script-outcome="ok"]')).not.toBeNull();
      });

      // Out-of-boundary engineer file falls back cleanly to zero-code AI-Managed Module Card
      const customFileBtn = container.querySelector(
        '[data-agentic-select-file="custom-tools/math-helper.ts"]',
      );
      expect(customFileBtn instanceof HTMLButtonElement).toBe(true);
      if (customFileBtn instanceof HTMLButtonElement) {
        fireEvent.click(customFileBtn);
      }
      expect(container.querySelector('[data-visual-editor="fallback-ai-module"]')).not.toBeNull();

      // Middle file tree collapses and expands cleanly
      const collapseBtn = container.querySelector('[data-agentic-collapse-tree="true"]');
      if (collapseBtn instanceof HTMLButtonElement) {
        fireEvent.click(collapseBtn);
      }
      expect(container.querySelector('[data-agentic-file-tree="collapsed"]')).not.toBeNull();
      const expandBtn = container.querySelector('[data-agentic-expand-tree="true"]');
      if (expandBtn instanceof HTMLButtonElement) {
        fireEvent.click(expandBtn);
      }
      expect(container.querySelector('[data-agentic-file-tree="expanded"]')).not.toBeNull();
    } finally {
      studioAgent.dispose();
      filesStore.dispose();
      disposeImg();
      disposeHud();
      disposeAgent();
      disposeLanes();
      i18nCtrl.dispose();
    }
  });

  it('omits projectId when SandboxPreviewWorkbench handles window.Virtualism.generateImage so preview renders persist only in CAS', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeLanes = i18nCtrl.service.registerResources({
      namespace: 'widgets.prompt-lanes-board',
      resources: { 'en-US': lanesEnUs, 'zh-CN': lanesZhCn },
    });
    const disposeHud = i18nCtrl.service.registerResources({
      namespace: 'entities.sandbox-hud',
      resources: { 'en-US': sandboxHudEnUs, 'zh-CN': sandboxHudZhCn },
    });
    const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
    const a2ui = createTavernA2UIService();
    const storyUI = createTavernStoryUIService(() => null);
    const liveSession = createTavernLiveSessionBridge();

    const projId = parseLayerId('preview-isolation-project');
    const portraitRef = formatWorkspaceAssetUri(
      'project',
      projId,
      parseWorkspaceRelPath('assets/portraits/hero.png'),
    );
    const genUri = formatCasAssetUri(OUT_SHA);
    const rpcPayloads: ImageGenGenerateInput[] = [];

    const rpc = createTavernRpcClient({
      call: async (_channel, endpoint, payload) => {
        if (endpoint === 'imageGen/generate') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['imageGen/generate'].request.parse(payload);
          rpcPayloads.push(parsed);
          return {
            ok: true,
            value: {
              asset: {
                sha256: OUT_SHA,
                uri: genUri,
                mimeType: 'image/png',
                sizeBytes: 256,
                label: 'Preview CG',
                tags: ['sandbox-preview'],
                createdAtMs: 1_700_000_000_200,
              },
              routeId: 'local-comfyui',
              protocol: 'comfyui',
              model: 'sdxl',
              aspectRatio: '16:9',
              elapsedMs: 180,
            },
          };
        }
        return { ok: false, error: { code: 'UNUSED', message: endpoint, details: {} } };
      },
    });

    const shellValue: TavernShellContextValue = {
      theme: themeCtrl.service,
      i18n: i18nCtrl.service,
      a2ui,
      storyUI,
      liveSession,
      rpc,
      remote: {} as TavernShellContextValue['remote'],
      activePanel: 'studio',
      previousWorkspacePanel: 'studio',
      activeSettingsSection: 'appearance',
      setActivePanel: () => undefined,
      openSettings: () => undefined,
      setSettingsSection: () => undefined,
      exitSettings: () => undefined,
      activeSessionId: undefined,
      setActiveSessionId: () => undefined,
      renderSlot: () => null,
      SessionProvider: ({ children }) => <>{children}</>,
    };

    const previewSurface: SandboxUiSurfaceDef = {
      title: 'Preview Stage',
      mode: 'stage',
      html: '<main>Preview</main><script>window.Virtualism.onState(s => s.turns); window.Virtualism.sendPrompt("ok");</script>',
    };
    const projectLayer: PromptLayerDef = {
      id: projId,
      version: '1.0.0',
      kind: 'vrecipe',
      title: 'Preview Isolation Project',
      includes: [],
      sections: {},
      triggers: {},
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.imageGen]: {
          stylePrompt: 'cel shaded anime',
          defaultAspectRatio: '16:9',
          routeId: 'local-comfyui',
        },
      },
      sandboxUi: previewSurface,
    };
    const folded = foldLayerStack([projectLayer]);

    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(
      async () =>
        new Response(new Uint8Array([137, 80, 78, 71]), {
          headers: { 'Content-Type': 'image/png' },
        }),
    ) as unknown as typeof fetch;

    try {
      const { container } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shellValue}>
            <SandboxPreviewWorkbench
              surface={previewSurface}
              folded={folded}
              worldTitle="Preview Isolation Project"
            />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      const iframe = container.querySelector('iframe');
      expect(iframe).not.toBeNull();
      const posted: unknown[] = [];
      const fakeWin = { postMessage: (msg: unknown) => posted.push(msg) };
      if (iframe !== null) {
        Object.defineProperty(iframe, 'contentWindow', { configurable: true, value: fakeWin });
      }

      window.dispatchEvent(
        new MessageEvent('message', {
          source: fakeWin as unknown as MessageEventSource,
          data: {
            type: 'virtualism:generate-image',
            requestId: 'preview-gen-1',
            prompt: 'Courtyard in dusk light',
            referenceAssets: [portraitRef],
            label: 'Preview Test Shot',
          },
        }),
      );

      await waitFor(() => {
        expect(posted).toContainEqual(
          expect.objectContaining({
            type: 'virtualism:image-generated',
            requestId: 'preview-gen-1',
            ok: true,
            uri: genUri,
          }),
        );
      });

      expect(rpcPayloads).toEqual([
        {
          prompt: 'cel shaded anime\n\nCourtyard in dusk light',
          aspectRatio: '16:9',
          routeId: 'local-comfyui',
          referenceAssets: [portraitRef],
          label: 'Preview Test Shot',
          tags: ['sandbox-preview'],
        },
      ]);
      expect(Object.hasOwn(rpcPayloads[0] ?? {}, 'projectId')).toBe(false);
    } finally {
      globalThis.fetch = originalFetch;
      disposeHud();
      disposeLanes();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('hides .gitignore and other dotfiles in AgenticSemanticTreePane while keeping regular files and accurate counts', () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeLanes = i18nCtrl.service.registerResources({
      namespace: 'widgets.prompt-lanes-board',
      resources: { 'zh-CN': lanesZhCn, 'en-US': lanesEnUs },
    });

    const projectId = parseLayerId('proj-dotfile-filter');
    const draftLayer: PromptLayerDef = {
      id: projectId,
      version: '1.0.0',
      kind: 'vrecipe',
      title: 'Dotfile Filter Project',
    };
    const folded = foldLayerStack([draftLayer]);
    const semanticIndex = buildSemanticWorkspaceIndex({ draftLayer, folded });

    const tree: readonly WorkspaceEntryNode[] = [
      {
        kind: 'file',
        name: '.gitignore',
        relPath: parseWorkspaceRelPath('.gitignore'),
        role: 'other',
        sizeBytes: 42,
        updatedAtMs: 1_700_000_000_000,
        isBinary: false,
        mimeType: 'text/plain',
      },
      {
        kind: 'file',
        name: '.gitattributes',
        relPath: parseWorkspaceRelPath('.gitattributes'),
        role: 'other',
        sizeBytes: 24,
        updatedAtMs: 1_700_000_000_000,
        isBinary: false,
        mimeType: 'text/plain',
      },
      {
        kind: 'file',
        name: 'project.yaml',
        relPath: parseWorkspaceRelPath('project.yaml'),
        role: 'manifest',
        sizeBytes: 120,
        updatedAtMs: 1_700_000_000_000,
        isBinary: false,
        mimeType: 'application/yaml',
      },
      {
        kind: 'directory',
        name: 'prompts',
        relPath: parseWorkspaceRelPath('prompts'),
        children: [
          {
            kind: 'file',
            name: '.DS_Store',
            relPath: parseWorkspaceRelPath('prompts/.DS_Store'),
            role: 'other',
            sizeBytes: 16,
            updatedAtMs: 1_700_000_000_000,
            isBinary: true,
            mimeType: 'application/octet-stream',
          },
          {
            kind: 'file',
            name: 'system.md',
            relPath: parseWorkspaceRelPath('prompts/system.md'),
            role: 'prompt',
            sizeBytes: 88,
            updatedAtMs: 1_700_000_000_000,
            isBinary: false,
            mimeType: 'text/markdown',
          },
        ],
      },
    ];

    expect(pickDefaultAgenticSelectedPath(tree)).toBe(parseWorkspaceRelPath('project.yaml'));

    try {
      const { container, rerender } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <AgenticSemanticTreePane
            tree={tree}
            loading={false}
            collapsed={false}
            selectedFilePath={parseWorkspaceRelPath('project.yaml')}
            recentTouchedFiles={[]}
            semanticIndex={semanticIndex}
            onToggleCollapsed={() => undefined}
            onSelectFile={() => undefined}
            onUploadAssetFiles={async () => undefined}
            onReferenceInAiChat={() => undefined}
          />
        </LocalizationProvider>,
      );

      expect(container.querySelector('[data-agentic-tree-file-row=".gitignore"]')).toBeNull();
      expect(container.querySelector('[data-agentic-tree-file-row=".gitattributes"]')).toBeNull();
      expect(
        container.querySelector('[data-agentic-tree-file-row="prompts/.DS_Store"]'),
      ).toBeNull();
      expect(container.querySelector('[data-agentic-tree-file-row="project.yaml"]')).not.toBeNull();
      expect(
        container.querySelector('[data-agentic-tree-file-row="prompts/system.md"]'),
      ).not.toBeNull();

      // Directory file count excludes nested dotfiles (prompts has 1 visible file, not 2)
      const promptsDirBtn = container.querySelector('[data-agentic-tree-dir="prompts"]');
      expect(promptsDirBtn?.textContent).toContain('1');
      expect(promptsDirBtn?.textContent).not.toContain('2');

      // Collapsed total file count excludes all dotfiles (2 visible files total)
      rerender(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <AgenticSemanticTreePane
            tree={tree}
            loading={false}
            collapsed={true}
            selectedFilePath={parseWorkspaceRelPath('project.yaml')}
            recentTouchedFiles={[]}
            semanticIndex={semanticIndex}
            onToggleCollapsed={() => undefined}
            onSelectFile={() => undefined}
            onUploadAssetFiles={async () => undefined}
            onReferenceInAiChat={() => undefined}
          />
        </LocalizationProvider>,
      );
      expect(container.textContent).toContain('2');
    } finally {
      disposeLanes();
      i18nCtrl.dispose();
    }
  });

  it('renders canonical Git trigger in StudioBottomBar without header duplication and reconciles restored files', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeLanes = i18nCtrl.service.registerResources({
      namespace: 'widgets.prompt-lanes-board',
      resources: { 'zh-CN': lanesZhCn, 'en-US': lanesEnUs },
    });

    const projectId = parseLayerId('proj-git-bars');
    const draftLayer: PromptLayerDef = {
      id: projectId,
      version: '1.0.0',
      kind: 'vrecipe',
      title: 'Git Bars Project',
    };
    const readyStatus: WorkspaceGitStatusSnapshot = {
      kind: 'ready',
      scope: 'project',
      ownerId: projectId,
      unitDir: '/workspace/projects/proj-git-bars',
      gitVersion: 'git version 2.47.0',
      headSha: '1'.repeat(40),
      currentBranch: 'feature/story-arc',
      detached: false,
      aheadCount: 0,
      behindCount: 0,
      dirty: true,
      changes: [
        { path: 'project.yaml', status: 'modified' },
        { path: 'prompts/system.md', status: 'modified' },
      ],
      branches: [{ name: 'feature/story-arc', current: true }],
      remotes: [],
      recentCommits: [],
    };
    let openGitClicks = 0;

    try {
      const { container } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <div>
            <StudioHeaderBar
              activeWork={{
                draft: draftLayer,
                isNew: false,
                hasCustomId: true,
                isDirty: false,
              }}
              focus={{ kind: 'merged' }}
              docPropsOpen={false}
              launchingSession={false}
              availableOpenings={[]}
              selectedOpeningId=""
              onToggleDocProps={() => undefined}
              onSelectProjectRoot={() => undefined}
              onUpdateTitle={() => undefined}
              onSelectOpeningId={() => undefined}
              onStartSession={async () => undefined}
            />
            <StudioBottomBar
              stackWorkbenchOpen={true}
              studioAgentOpen={false}
              autoSaveStatus="saved"
              hasPendingDirty={false}
              gitStatus={readyStatus}
              totalLayerCount={1}
              estimatedPrefixTokens={42}
              onToggleStackWorkbench={() => undefined}
              onToggleStudioAgent={() => undefined}
              onRetryAutoSave={() => undefined}
              onOpenWorkspaceGit={() => {
                openGitClicks += 1;
              }}
              onOpenCompilePreview={() => undefined}
            />
          </div>
        </LocalizationProvider>,
      );

      const bottomGitBtn = container.querySelector('[data-open-workspace-git="true"]');
      expect(bottomGitBtn instanceof HTMLButtonElement).toBe(true);
      expect(bottomGitBtn?.textContent).toContain('feature/story-arc');
      expect(container.querySelector('[data-workspace-git-dirty-count="2"]')?.textContent).toBe(
        '2',
      );

      expect(container.querySelector('[data-header-open-workspace-git]')).toBeNull();
      expect(container.querySelector('[data-open-compile-preview]')).toBeNull();

      if (bottomGitBtn instanceof HTMLButtonElement) {
        fireEvent.click(bottomGitBtn);
      }
      expect(openGitClicks).toBe(1);

      // Verify WorkspaceFilesStore.reconcileRestoredSnapshot reloads an open file and closes a deleted one
      let diskText = 'v1 content';
      const baseSourceMap = {
        scope: 'project' as const,
        ownerId: projectId,
        manifestPath: parseWorkspaceRelPath('project.yaml'),
        sections: {},
        triggers: {},
        actors: {},
        openings: {},
        tables: {},
        scripts: {},
        uiFiles: [],
      };
      const filesRpc = createTavernRpcClient({
        call: async (_channel, endpoint, payload) => {
          if (endpoint === 'workspace/getSnapshot') {
            return {
              ok: true,
              value: {
                snapshot: {
                  scope: 'project',
                  ownerId: projectId,
                  revision: 1,
                  tree: [
                    {
                      kind: 'file',
                      name: 'notes.md',
                      relPath: parseWorkspaceRelPath('notes.md'),
                      role: 'other',
                      sizeBytes: diskText.length,
                      updatedAtMs: 1_700_000_000_000,
                      isBinary: false,
                      mimeType: 'text/markdown',
                    },
                  ],
                  compiledLayers: [draftLayer],
                  sourceMap: baseSourceMap,
                  diagnostics: [],
                },
                workspaceRevision: 1,
              },
            };
          }
          if (endpoint === 'workspace/readFile') {
            const parsed = VIRTUALISM_RPC_SCHEMAS['workspace/readFile'].request.parse(payload);
            return {
              ok: true,
              value: {
                kind: 'text',
                relPath: parsed.relPath,
                role: 'other',
                mimeType: 'text/markdown',
                sizeBytes: diskText.length,
                updatedAtMs: 1_700_000_000_000,
                content: diskText,
              },
            };
          }
          return { ok: false, error: { code: 'UNUSED', message: endpoint, details: {} } };
        },
      });

      const filesStore = createWorkspaceFilesStore({ rpc: filesRpc });
      await filesStore.syncTargetUnit({ scope: 'project', ownerId: projectId });
      await filesStore.openFile('notes.md');
      expect(filesStore.getSnapshot().openFile).toMatchObject({
        kind: 'text',
        diskContent: 'v1 content',
      });

      // Restored snapshot still has notes.md with updated content -> reloads from disk
      diskText = 'restored v0 content';
      await filesStore.reconcileRestoredSnapshot({
        scope: 'project',
        ownerId: projectId,
        revision: 2,
        tree: [
          {
            kind: 'file',
            name: 'notes.md',
            relPath: parseWorkspaceRelPath('notes.md'),
            role: 'other',
            sizeBytes: diskText.length,
            updatedAtMs: 1_700_000_001_000,
            isBinary: false,
            mimeType: 'text/markdown',
          },
        ],
        compiledLayers: [draftLayer],
        sourceMap: baseSourceMap,
        diagnostics: [],
      });
      expect(filesStore.getSnapshot().openFile).toMatchObject({
        kind: 'text',
        diskContent: 'restored v0 content',
        dirty: false,
      });

      // Restored snapshot removes notes.md -> open file closes cleanly to idle
      await filesStore.reconcileRestoredSnapshot({
        scope: 'project',
        ownerId: projectId,
        revision: 3,
        tree: [],
        compiledLayers: [draftLayer],
        sourceMap: baseSourceMap,
        diagnostics: [],
      });
      expect(filesStore.getSnapshot().openFile).toEqual({ kind: 'idle' });
      expect(filesStore.getSnapshot().selectedFilePath).toBeNull();
      filesStore.dispose();
    } finally {
      disposeLanes();
      i18nCtrl.dispose();
    }
  });

  it('supports inline 2-step file and folder deletion across AgenticSemanticTreePane and AgenticVisualCanvas while protecting project.yaml', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeLanes = i18nCtrl.service.registerResources({
      namespace: 'widgets.prompt-lanes-board',
      resources: { 'zh-CN': lanesZhCn, 'en-US': lanesEnUs },
    });
    const disposeAgent = i18nCtrl.service.registerResources({
      namespace: 'features.studio-agent',
      resources: { 'zh-CN': studioAgentZhCn, 'en-US': studioAgentEnUs },
    });
    const disposeHud = i18nCtrl.service.registerResources({
      namespace: 'entities.sandbox-hud',
      resources: { 'zh-CN': sandboxHudZhCn, 'en-US': sandboxHudEnUs },
    });
    const disposeImg = i18nCtrl.service.registerResources({
      namespace: 'entities.image-gen',
      resources: { 'zh-CN': imageGenZhCn, 'en-US': imageGenEnUs },
    });

    const projId = parseLayerId('proj-agentic-delete');
    const manifestRel = parseWorkspaceRelPath('project.yaml');
    const unusedImgRel = parseWorkspaceRelPath('assets/unused.png');
    const extraPromptRel = parseWorkspaceRelPath('prompts/extra.md');

    const projectLayer: PromptLayerDef = {
      id: projId,
      version: '1.0.0',
      kind: 'vrecipe',
      title: 'Agentic Delete Demo',
      includes: [],
      sections: {
        extra: {
          title: '额外设定',
          content: '测试删除段落',
          slot: 'body',
        },
      },
      triggers: {},
    };

    const removeFromTree = (
      nodes: readonly WorkspaceEntryNode[],
      targetRel: string,
    ): readonly WorkspaceEntryNode[] => {
      const next: WorkspaceEntryNode[] = [];
      for (const node of nodes) {
        if (node.relPath === targetRel) {
          continue;
        }
        if (node.kind === 'directory') {
          next.push({
            ...node,
            children: removeFromTree(node.children, targetRel),
          });
        } else {
          next.push(node);
        }
      }
      return next;
    };

    let revision = 1;
    let currentTree: readonly WorkspaceEntryNode[] = [
      {
        kind: 'file',
        name: 'project.yaml',
        relPath: manifestRel,
        role: 'manifest',
        sizeBytes: 96,
        updatedAtMs: 1_700_000_000_000,
        isBinary: false,
      },
      {
        kind: 'directory',
        name: 'assets',
        relPath: parseWorkspaceRelPath('assets'),
        children: [
          {
            kind: 'file',
            name: 'unused.png',
            relPath: unusedImgRel,
            role: 'asset',
            sizeBytes: 256,
            updatedAtMs: 1_700_000_000_000,
            isBinary: true,
            mimeType: 'image/png',
            assetUri: formatWorkspaceAssetUri('project', projId, unusedImgRel),
          },
        ],
      },
      {
        kind: 'directory',
        name: 'prompts',
        relPath: parseWorkspaceRelPath('prompts'),
        children: [
          {
            kind: 'file',
            name: 'extra.md',
            relPath: extraPromptRel,
            role: 'prompt',
            sizeBytes: 48,
            updatedAtMs: 1_700_000_000_000,
            isBinary: false,
            mimeType: 'text/markdown',
          },
        ],
      },
    ];

    const buildSnapshot = (): WorkspaceUnitSnapshot => ({
      scope: 'project',
      ownerId: projId,
      revision,
      tree: currentTree,
      compiledLayers: [projectLayer],
      sourceMap: {
        scope: 'project',
        ownerId: projId,
        manifestPath: manifestRel,
        sections: currentTree.some(
          (n) =>
            n.kind === 'directory' &&
            n.relPath === 'prompts' &&
            n.children.some((c) => c.relPath === extraPromptRel),
        )
          ? { extra: extraPromptRel }
          : {},
        triggers: {},
        actors: {},
        openings: {},
        tables: {},
        scripts: {},
        uiFiles: [],
      },
      diagnostics: [],
    });

    const eventsLog: string[] = [];
    const deletedPaths: string[] = [];
    let failNextDeleteMessage: string | null = null;

    const rpc = createTavernRpcClient({
      call: async (_channel, endpoint, payload) => {
        if (endpoint === 'workspace/getSnapshot') {
          return { ok: true, value: { snapshot: buildSnapshot(), workspaceRevision: revision } };
        }
        if (endpoint === 'workspace/deleteEntry') {
          const req = VIRTUALISM_RPC_SCHEMAS['workspace/deleteEntry'].request.parse(payload);
          eventsLog.push(`delete:${req.relPath}`);
          if (failNextDeleteMessage !== null) {
            const msg = failNextDeleteMessage;
            failNextDeleteMessage = null;
            return {
              ok: false,
              error: { code: 'WORKSPACE_DELETE_FAILED', message: msg, details: {} },
            };
          }
          deletedPaths.push(req.relPath);
          revision += 1;
          currentTree = removeFromTree(currentTree, req.relPath);
          return {
            ok: true,
            value: {
              deleted: true,
              snapshot: buildSnapshot(),
            },
          };
        }
        if (endpoint === 'assets/listMedia') {
          return { ok: true, value: { assets: [] } };
        }
        return { ok: false, error: { code: 'UNUSED', message: endpoint, details: {} } };
      },
    });

    const algebraStore = createLayerAlgebraStore();
    algebraStore.loadCatalog([projectLayer]);
    algebraStore.openLayerForEditing(projId);
    const filesStore = createWorkspaceFilesStore({ rpc });
    const studioAgent = createStudioAgentStore({
      rpc,
      remote: {
        session: {
          list: async () => ({ ok: true, value: { items: [], hasMore: false } }),
          follow: () => {
            const gen = (async function* () {
              // idle mock follow stream
            })();
            return Object.assign(gen, {
              send: (_msg: never) => undefined,
              end: () => undefined,
              dispose: () => undefined,
            });
          },
        },
      },
    });

    try {
      await filesStore.syncTargetUnit({ scope: 'project', ownerId: projId });
      const folded = foldLayerStack([projectLayer]);

      const { container } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <AgenticStudioView
            studioAgentController={studioAgent}
            algebraStore={algebraStore}
            filesStore={filesStore}
            rpc={rpc}
            catalog={[projectLayer]}
            activeRootDraft={projectLayer}
            folded={folded}
            projectMediaAssets={[]}
            layerTitles={new Map([[projId, projectLayer.title]])}
            onSelectProject={() => undefined}
            onPreviewFrontend={() => undefined}
            onOpenFullFrontendPreview={() => undefined}
            onNavigateToMention={() => undefined}
            onInjectPrompt={() => undefined}
            onBeforeDiskFileMutation={async () => {
              eventsLog.push('flush-autosave');
            }}
            onOpenSettings={() => undefined}
          />
        </LocalizationProvider>,
      );

      // Valid HTML: never nest a <button> inside another <button>
      expect(container.querySelectorAll('button button').length).toBe(0);

      // Root manifest `project.yaml` has NO delete button in tree or canvas
      expect(container.querySelector('[data-agentic-delete-entry="project.yaml"]')).toBeNull();
      expect(container.querySelector('[data-visual-canvas-delete="project.yaml"]')).toBeNull();

      // Select assets/unused.png -> shows both tree delete button (always visible) and canvas delete button
      const imgSelectBtn = container.querySelector(
        '[data-agentic-select-file="assets/unused.png"]',
      );
      expect(imgSelectBtn instanceof HTMLButtonElement).toBe(true);
      if (imgSelectBtn instanceof HTMLButtonElement) {
        fireEvent.click(imgSelectBtn);
      }
      expect(
        container
          .querySelector('[data-agentic-visual-canvas]')
          ?.getAttribute('data-agentic-selected-path'),
      ).toBe('assets/unused.png');
      expect(
        container.querySelector('[data-visual-canvas-delete="assets/unused.png"]'),
      ).not.toBeNull();

      // Step 1: arm delete on assets/unused.png -> confirm & cancel appear, no RPC sent yet
      const deleteImgBtn = container.querySelector(
        '[data-agentic-delete-entry="assets/unused.png"]',
      );
      expect(deleteImgBtn instanceof HTMLButtonElement).toBe(true);
      if (deleteImgBtn instanceof HTMLButtonElement) {
        fireEvent.click(deleteImgBtn);
      }
      expect(deletedPaths).toEqual([]);
      const cancelImgBtn = container.querySelector(
        '[data-agentic-cancel-delete="assets/unused.png"]',
      );
      expect(cancelImgBtn instanceof HTMLButtonElement).toBe(true);
      expect(
        container.querySelector('[data-agentic-confirm-delete="assets/unused.png"]'),
      ).not.toBeNull();

      // Cancel via button resets confirmation state
      if (cancelImgBtn instanceof HTMLButtonElement) {
        fireEvent.click(cancelImgBtn);
      }
      expect(
        container.querySelector('[data-agentic-confirm-delete="assets/unused.png"]'),
      ).toBeNull();

      // Re-arm and cancel via Escape key
      const deleteImgBtnAgain = container.querySelector(
        '[data-agentic-delete-entry="assets/unused.png"]',
      );
      if (deleteImgBtnAgain instanceof HTMLButtonElement) {
        fireEvent.click(deleteImgBtnAgain);
      }
      expect(
        container.querySelector('[data-agentic-confirm-delete="assets/unused.png"]'),
      ).not.toBeNull();
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(
        container.querySelector('[data-agentic-confirm-delete="assets/unused.png"]'),
      ).toBeNull();

      // Re-arm and confirm deletion -> flushes auto-save first, deletes file, and falls back selection cleanly
      const deleteImgBtnThird = container.querySelector(
        '[data-agentic-delete-entry="assets/unused.png"]',
      );
      if (deleteImgBtnThird instanceof HTMLButtonElement) {
        fireEvent.click(deleteImgBtnThird);
      }
      const confirmImgBtn = container.querySelector(
        '[data-agentic-confirm-delete="assets/unused.png"]',
      );
      expect(confirmImgBtn instanceof HTMLButtonElement).toBe(true);
      if (confirmImgBtn instanceof HTMLButtonElement) {
        fireEvent.click(confirmImgBtn);
      }

      await waitFor(() => {
        expect(deletedPaths).toEqual(['assets/unused.png']);
        expect(
          container.querySelector('[data-agentic-tree-file-row="assets/unused.png"]'),
        ).toBeNull();
        expect(
          container
            .querySelector('[data-agentic-visual-canvas]')
            ?.getAttribute('data-agentic-selected-path'),
        ).toBe('project.yaml');
      });
      expect(eventsLog.slice(0, 2)).toEqual(['flush-autosave', 'delete:assets/unused.png']);

      // Direct deletion from AgenticVisualCanvas header on prompts/extra.md
      const promptSelectBtn = container.querySelector(
        '[data-agentic-select-file="prompts/extra.md"]',
      );
      if (promptSelectBtn instanceof HTMLButtonElement) {
        fireEvent.click(promptSelectBtn);
      }
      const canvasDelBtn = container.querySelector(
        '[data-visual-canvas-delete="prompts/extra.md"]',
      );
      expect(canvasDelBtn instanceof HTMLButtonElement).toBe(true);
      if (canvasDelBtn instanceof HTMLButtonElement) {
        fireEvent.click(canvasDelBtn);
      }
      const canvasConfirmBtn = container.querySelector(
        '[data-visual-canvas-confirm-delete="prompts/extra.md"]',
      );
      expect(canvasConfirmBtn instanceof HTMLButtonElement).toBe(true);
      if (canvasConfirmBtn instanceof HTMLButtonElement) {
        fireEvent.click(canvasConfirmBtn);
      }

      await waitFor(() => {
        expect(deletedPaths).toEqual(['assets/unused.png', 'prompts/extra.md']);
        expect(
          container.querySelector('[data-agentic-tree-file-row="prompts/extra.md"]'),
        ).toBeNull();
      });

      // Directory deletion in AgenticSemanticTreePane (assets folder) + error banner display
      failNextDeleteMessage = 'Permission denied on assets';
      const deleteAssetsDirBtn = container.querySelector('[data-agentic-delete-entry="assets"]');
      expect(deleteAssetsDirBtn instanceof HTMLButtonElement).toBe(true);
      if (deleteAssetsDirBtn instanceof HTMLButtonElement) {
        fireEvent.click(deleteAssetsDirBtn);
      }
      const confirmAssetsFailBtn = container.querySelector(
        '[data-agentic-confirm-delete="assets"]',
      );
      if (confirmAssetsFailBtn instanceof HTMLButtonElement) {
        fireEvent.click(confirmAssetsFailBtn);
      }

      await waitFor(() => {
        const alertEl = container.querySelector('[data-agentic-tree-action-error="true"]');
        expect(alertEl?.getAttribute('role')).toBe('alert');
        expect(alertEl?.textContent).toContain('Permission denied on assets');
      });

      const clearErrorBtn = container.querySelector('[data-agentic-tree-clear-error="true"]');
      if (clearErrorBtn instanceof HTMLButtonElement) {
        fireEvent.click(clearErrorBtn);
      }
      expect(container.querySelector('[data-agentic-tree-action-error="true"]')).toBeNull();

      // Retry directory deletion succeeds
      const deleteAssetsDirRetry = container.querySelector('[data-agentic-delete-entry="assets"]');
      if (deleteAssetsDirRetry instanceof HTMLButtonElement) {
        fireEvent.click(deleteAssetsDirRetry);
      }
      const confirmAssetsBtn = container.querySelector('[data-agentic-confirm-delete="assets"]');
      if (confirmAssetsBtn instanceof HTMLButtonElement) {
        fireEvent.click(confirmAssetsBtn);
      }

      await waitFor(() => {
        expect(deletedPaths).toEqual(['assets/unused.png', 'prompts/extra.md', 'assets']);
        expect(container.querySelector('[data-agentic-tree-dir="assets"]')).toBeNull();
      });
    } finally {
      studioAgent.dispose();
      filesStore.dispose();
      disposeImg();
      disposeHud();
      disposeAgent();
      disposeLanes();
      i18nCtrl.dispose();
    }
  });

  it('supports inline 2-step file and folder deletion in IDE WorkspaceFileTreePane with valid button nesting and protected-path guards', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeLanes = i18nCtrl.service.registerResources({
      namespace: 'widgets.prompt-lanes-board',
      resources: { 'zh-CN': lanesZhCn, 'en-US': lanesEnUs },
    });

    const projId = parseLayerId('proj-ide-delete');
    const manifestRel = parseWorkspaceRelPath('project.yaml');
    const gitDirRel = parseWorkspaceRelPath('.git');
    const gitHeadRel = parseWorkspaceRelPath('.git/HEAD');
    const extraPromptRel = parseWorkspaceRelPath('prompts/extra.md');
    const unusedImgRel = parseWorkspaceRelPath('assets/unused.png');

    const removeFromTree = (
      nodes: readonly WorkspaceEntryNode[],
      targetRel: string,
    ): readonly WorkspaceEntryNode[] => {
      const next: WorkspaceEntryNode[] = [];
      for (const node of nodes) {
        if (node.relPath === targetRel) {
          continue;
        }
        if (node.kind === 'directory') {
          next.push({
            ...node,
            children: removeFromTree(node.children, targetRel),
          });
        } else {
          next.push(node);
        }
      }
      return next;
    };

    let revision = 1;
    let currentTree: readonly WorkspaceEntryNode[] = [
      {
        kind: 'file',
        name: 'project.yaml',
        relPath: manifestRel,
        role: 'manifest',
        sizeBytes: 96,
        updatedAtMs: 1_700_000_000_000,
        isBinary: false,
      },
      {
        kind: 'directory',
        name: '.git',
        relPath: gitDirRel,
        children: [
          {
            kind: 'file',
            name: 'HEAD',
            relPath: gitHeadRel,
            role: 'other',
            sizeBytes: 24,
            updatedAtMs: 1_700_000_000_000,
            isBinary: false,
          },
        ],
      },
      {
        kind: 'directory',
        name: 'prompts',
        relPath: parseWorkspaceRelPath('prompts'),
        children: [
          {
            kind: 'file',
            name: 'extra.md',
            relPath: extraPromptRel,
            role: 'prompt',
            sizeBytes: 48,
            updatedAtMs: 1_700_000_000_000,
            isBinary: false,
          },
        ],
      },
      {
        kind: 'directory',
        name: 'assets',
        relPath: parseWorkspaceRelPath('assets'),
        children: [
          {
            kind: 'file',
            name: 'unused.png',
            relPath: unusedImgRel,
            role: 'asset',
            sizeBytes: 128,
            updatedAtMs: 1_700_000_000_000,
            isBinary: true,
            mimeType: 'image/png',
          },
        ],
      },
    ];

    const buildSnapshot = (): WorkspaceUnitSnapshot => ({
      scope: 'project',
      ownerId: projId,
      revision,
      tree: currentTree,
      compiledLayers: [],
      sourceMap: {
        scope: 'project',
        ownerId: projId,
        manifestPath: manifestRel,
        sections: {},
        triggers: {},
        actors: {},
        openings: {},
        tables: {},
        scripts: {},
        uiFiles: [],
      },
      diagnostics: [],
    });

    const eventsLog: string[] = [];
    const deletedPaths: string[] = [];
    let failNextDeleteMessage: string | null = null;

    const rpc = createTavernRpcClient({
      call: async (_channel, endpoint, payload) => {
        if (endpoint === 'workspace/getSnapshot') {
          return { ok: true, value: { snapshot: buildSnapshot(), workspaceRevision: revision } };
        }
        if (endpoint === 'workspace/deleteEntry') {
          const req = VIRTUALISM_RPC_SCHEMAS['workspace/deleteEntry'].request.parse(payload);
          eventsLog.push(`delete:${req.relPath}`);
          if (failNextDeleteMessage !== null) {
            const msg = failNextDeleteMessage;
            failNextDeleteMessage = null;
            return {
              ok: false,
              error: { code: 'WORKSPACE_DELETE_FAILED', message: msg, details: {} },
            };
          }
          deletedPaths.push(req.relPath);
          revision += 1;
          currentTree = removeFromTree(currentTree, req.relPath);
          return {
            ok: true,
            value: {
              deleted: true,
              snapshot: buildSnapshot(),
            },
          };
        }
        return { ok: false, error: { code: 'UNUSED', message: endpoint, details: {} } };
      },
    });

    const filesStore = createWorkspaceFilesStore({ rpc });

    try {
      await filesStore.syncTargetUnit({ scope: 'project', ownerId: projId });

      const { container } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <WorkspaceFileTreePane
            filesStore={filesStore}
            onBeforeDeleteEntry={async () => {
              eventsLog.push('flush-autosave');
            }}
          />
        </LocalizationProvider>,
      );

      // Valid HTML: zero <button> nested inside <button>
      expect(container.querySelectorAll('button button').length).toBe(0);

      // Protected paths (`project.yaml`, `.git`, `.git/HEAD`) never expose delete buttons
      expect(container.querySelector('[data-workspace-delete-file="project.yaml"]')).toBeNull();
      expect(container.querySelector('[data-workspace-delete-dir=".git"]')).toBeNull();
      expect(container.querySelector('[data-workspace-delete-file=".git/HEAD"]')).toBeNull();

      // File 2-step deletion (`prompts/extra.md`)
      const delFileBtn = container.querySelector('[data-workspace-delete-file="prompts/extra.md"]');
      expect(delFileBtn instanceof HTMLButtonElement).toBe(true);
      if (delFileBtn instanceof HTMLButtonElement) {
        fireEvent.click(delFileBtn);
      }
      expect(deletedPaths).toEqual([]);
      const cancelFileBtn = container.querySelector(
        '[data-workspace-cancel-delete="prompts/extra.md"]',
      );
      expect(cancelFileBtn instanceof HTMLButtonElement).toBe(true);
      if (cancelFileBtn instanceof HTMLButtonElement) {
        fireEvent.click(cancelFileBtn);
      }
      expect(
        container.querySelector('[data-workspace-confirm-delete="prompts/extra.md"]'),
      ).toBeNull();

      const delFileBtn2 = container.querySelector(
        '[data-workspace-delete-file="prompts/extra.md"]',
      );
      if (delFileBtn2 instanceof HTMLButtonElement) {
        fireEvent.click(delFileBtn2);
      }
      const confirmFileBtn = container.querySelector(
        '[data-workspace-confirm-delete="prompts/extra.md"]',
      );
      expect(confirmFileBtn instanceof HTMLButtonElement).toBe(true);
      if (confirmFileBtn instanceof HTMLButtonElement) {
        fireEvent.click(confirmFileBtn);
      }

      await waitFor(() => {
        expect(deletedPaths).toEqual(['prompts/extra.md']);
        expect(container.querySelector('[data-workspace-file-row="prompts/extra.md"]')).toBeNull();
      });

      // Directory 2-step deletion (`assets`) — first verify failed delete surfaces dismissible role="alert"
      failNextDeleteMessage = 'Locked asset directory';
      const delDirFailBtn = container.querySelector('[data-workspace-delete-dir="assets"]');
      expect(delDirFailBtn instanceof HTMLButtonElement).toBe(true);
      if (delDirFailBtn instanceof HTMLButtonElement) {
        fireEvent.click(delDirFailBtn);
      }
      expect(deletedPaths).toEqual(['prompts/extra.md']);
      const confirmDirFailBtn = container.querySelector('[data-workspace-confirm-delete="assets"]');
      expect(confirmDirFailBtn instanceof HTMLButtonElement).toBe(true);
      if (confirmDirFailBtn instanceof HTMLButtonElement) {
        fireEvent.click(confirmDirFailBtn);
      }
      await waitFor(() => {
        const alertEl = container.querySelector('[data-workspace-tree-action-error="true"]');
        expect(alertEl?.getAttribute('role')).toBe('alert');
        expect(alertEl?.textContent).toContain('Locked asset directory');
      });
      const clearErrBtn = container.querySelector('[data-workspace-tree-clear-error="true"]');
      if (clearErrBtn instanceof HTMLButtonElement) {
        fireEvent.click(clearErrBtn);
      }
      expect(container.querySelector('[data-workspace-tree-action-error="true"]')).toBeNull();

      // Retry directory 2-step deletion (`assets`) succeeds
      const delDirBtn = container.querySelector('[data-workspace-delete-dir="assets"]');
      expect(delDirBtn instanceof HTMLButtonElement).toBe(true);
      if (delDirBtn instanceof HTMLButtonElement) {
        fireEvent.click(delDirBtn);
      }
      const confirmDirBtn = container.querySelector('[data-workspace-confirm-delete="assets"]');
      expect(confirmDirBtn instanceof HTMLButtonElement).toBe(true);
      if (confirmDirBtn instanceof HTMLButtonElement) {
        fireEvent.click(confirmDirBtn);
      }

      await waitFor(() => {
        expect(deletedPaths).toEqual(['prompts/extra.md', 'assets']);
        expect(container.querySelector('[data-workspace-dir-row="assets"]')).toBeNull();
      });

      expect(eventsLog).toEqual([
        'flush-autosave',
        'delete:prompts/extra.md',
        'flush-autosave',
        'delete:assets',
        'flush-autosave',
        'delete:assets',
      ]);
    } finally {
      filesStore.dispose();
      disposeLanes();
      i18nCtrl.dispose();
    }
  });

  it('plans collision-free upload paths and resolves tree shortcuts only outside text-editing targets', () => {
    expect(
      planAssetUploadPaths(['Hero Art.png', 'hero-art.png', '截图.png', '照片.png', '']),
    ).toEqual([
      'assets/uploads/Hero-Art.png',
      'assets/uploads/hero-art-2.png',
      'assets/uploads/asset.png',
      'assets/uploads/asset-2.png',
      'assets/uploads/asset-3.png',
    ]);

    const button = document.createElement('button');
    const input = document.createElement('input');
    const base = { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };
    expect(resolveTreeEntryShortcut({ ...base, key: 'F2', target: button })).toBe('rename');
    expect(resolveTreeEntryShortcut({ ...base, key: 'Delete', target: button })).toBe('delete');
    expect(resolveTreeEntryShortcut({ ...base, key: 'Backspace', target: button })).toBe('delete');
    expect(resolveTreeEntryShortcut({ ...base, key: 'Delete', target: input })).toBeNull();
    expect(resolveTreeEntryShortcut({ ...base, key: 'F2', target: input })).toBeNull();
    expect(
      resolveTreeEntryShortcut({ ...base, key: 'Delete', target: button, isComposing: true }),
    ).toBeNull();
    expect(
      resolveTreeEntryShortcut({ ...base, ctrlKey: true, key: 'Backspace', target: button }),
    ).toBeNull();
    expect(resolveTreeEntryShortcut({ ...base, key: 'Enter', target: button })).toBeNull();
  });

  it('uploads every selected file from WorkspaceFileTreePane and supports Delete / F2 shortcuts on focused rows', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeLanes = i18nCtrl.service.registerResources({
      namespace: 'widgets.prompt-lanes-board',
      resources: { 'zh-CN': lanesZhCn, 'en-US': lanesEnUs },
    });

    const projId = parseLayerId('proj-tree-shortcuts');
    let fileNames: readonly string[] = ['notes.md'];
    const buildSnapshot = (): WorkspaceUnitSnapshot => ({
      scope: 'project',
      ownerId: projId,
      revision: 1,
      tree: [
        {
          kind: 'file',
          name: 'project.yaml',
          relPath: parseWorkspaceRelPath('project.yaml'),
          role: 'manifest',
          sizeBytes: 64,
          updatedAtMs: 1_700_000_000_000,
          isBinary: false,
        },
        ...fileNames.map(
          (name): WorkspaceEntryNode => ({
            kind: 'file',
            name: name.slice(name.lastIndexOf('/') + 1),
            relPath: parseWorkspaceRelPath(name),
            role: 'other',
            sizeBytes: 8,
            updatedAtMs: 1_700_000_000_000,
            isBinary: false,
          }),
        ),
      ],
      compiledLayers: [],
      sourceMap: {
        scope: 'project',
        ownerId: projId,
        manifestPath: parseWorkspaceRelPath('project.yaml'),
        sections: {},
        triggers: {},
        actors: {},
        openings: {},
        tables: {},
        scripts: {},
        uiFiles: [],
      },
      diagnostics: [],
    });

    const uploads: string[] = [];
    const moves: Array<{ readonly fromPath: string; readonly toPath: string }> = [];
    const rpc = createTavernRpcClient({
      call: async (_channel, endpoint, payload) => {
        if (endpoint === 'workspace/getSnapshot') {
          return { ok: true, value: { snapshot: buildSnapshot(), workspaceRevision: 1 } };
        }
        if (endpoint === 'workspace/uploadBinary') {
          const req = VIRTUALISM_RPC_SCHEMAS['workspace/uploadBinary'].request.parse(payload);
          uploads.push(req.relPath);
          fileNames = [...fileNames, req.relPath];
          const sha = parseCasSha256('7'.repeat(64));
          return {
            ok: true,
            value: {
              relPath: req.relPath,
              asset: {
                sha256: sha,
                uri: formatCasAssetUri(sha),
                mimeType: req.mimeType ?? 'image/png',
                sizeBytes: 4,
                tags: [],
                createdAtMs: 1,
              },
              snapshot: buildSnapshot(),
            },
          };
        }
        if (endpoint === 'workspace/moveEntry') {
          const req = VIRTUALISM_RPC_SCHEMAS['workspace/moveEntry'].request.parse(payload);
          moves.push({ fromPath: req.fromPath, toPath: req.toPath });
          fileNames = fileNames.map((name) => (name === req.fromPath ? req.toPath : name));
          return {
            ok: true,
            value: { fromPath: req.fromPath, toPath: req.toPath, snapshot: buildSnapshot() },
          };
        }
        return { ok: false, error: { code: 'UNUSED', message: endpoint, details: {} } };
      },
    });
    const filesStore = createWorkspaceFilesStore({ rpc });

    try {
      await filesStore.syncTargetUnit({ scope: 'project', ownerId: projId });
      const { container } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <WorkspaceFileTreePane filesStore={filesStore} />
        </LocalizationProvider>,
      );

      // 1. Multi-file selection uploads every picked file under assets/uploads/
      const uploadInput = container.querySelector(
        '[data-workspace-upload-asset-input="true"]',
      ) as HTMLInputElement;
      expect(uploadInput.multiple).toBe(true);
      fireEvent.change(uploadInput, {
        target: {
          files: [
            new File([new Uint8Array([1, 2])], 'cover.png', { type: 'image/png' }),
            new File([new Uint8Array([3, 4])], 'cover.png', { type: 'image/png' }),
            new File([new Uint8Array([5, 6])], 'map.webp', { type: 'image/webp' }),
          ],
        },
      });
      await waitFor(() => {
        expect(uploads).toEqual([
          'assets/uploads/cover.png',
          'assets/uploads/cover-2.png',
          'assets/uploads/map.webp',
        ]);
      });

      // 2. Delete on a focused row arms the inline confirmation; protected manifests ignore it
      const notesBtn = await waitFor(() => {
        const el = container.querySelector('[data-workspace-open-file="notes.md"]');
        expect(el).not.toBeNull();
        return el as HTMLButtonElement;
      });
      notesBtn.focus();
      fireEvent.keyDown(notesBtn, { key: 'Delete' });
      expect(container.querySelector('[data-workspace-confirm-delete="notes.md"]')).not.toBeNull();
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(container.querySelector('[data-workspace-confirm-delete="notes.md"]')).toBeNull();

      const manifestBtn = container.querySelector(
        '[data-workspace-open-file="project.yaml"]',
      ) as HTMLButtonElement;
      fireEvent.keyDown(manifestBtn, { key: 'Delete' });
      fireEvent.keyDown(manifestBtn, { key: 'F2' });
      expect(container.querySelector('[data-workspace-confirm-delete="project.yaml"]')).toBeNull();
      expect(container.querySelector('[data-workspace-rename-input="project.yaml"]')).toBeNull();

      // 3. F2 opens an inline rename input; typing Delete/Backspace inside it never arms deletion
      expect(
        container.querySelector('[data-workspace-rename-entry="notes.md"]')?.getAttribute('title'),
      ).toContain('F2');
      fireEvent.keyDown(notesBtn, { key: 'F2' });
      const renameInput = container.querySelector(
        '[data-workspace-rename-input="notes.md"]',
      ) as HTMLInputElement;
      expect(renameInput).not.toBeNull();
      expect(renameInput.value).toBe('notes.md');
      fireEvent.keyDown(renameInput, { key: 'Backspace' });
      fireEvent.keyDown(renameInput, { key: 'Delete' });
      expect(container.querySelector('[data-workspace-confirm-delete="notes.md"]')).toBeNull();

      fireEvent.change(renameInput, { target: { value: 'lore.md' } });
      fireEvent.keyDown(renameInput, { key: 'Enter' });
      await waitFor(() => {
        expect(moves).toEqual([{ fromPath: 'notes.md', toPath: 'lore.md' }]);
        expect(container.querySelector('[data-workspace-open-file="lore.md"]')).not.toBeNull();
        expect(container.querySelector('[data-workspace-rename-input]')).toBeNull();
      });
    } finally {
      filesStore.dispose();
      disposeLanes();
      i18nCtrl.dispose();
    }
  });

  it('forwards every selected file from AgenticSemanticTreePane and arms 2-step delete with the Delete key', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeLanes = i18nCtrl.service.registerResources({
      namespace: 'widgets.prompt-lanes-board',
      resources: { 'zh-CN': lanesZhCn, 'en-US': lanesEnUs },
    });

    const projectId = parseLayerId('proj-agentic-shortcuts');
    const draftLayer: PromptLayerDef = {
      id: projectId,
      version: '1.0.0',
      kind: 'vrecipe',
      title: 'Agentic Shortcuts',
    };
    const semanticIndex = buildSemanticWorkspaceIndex({
      draftLayer,
      folded: foldLayerStack([draftLayer]),
    });
    const tree: readonly WorkspaceEntryNode[] = [
      {
        kind: 'file',
        name: 'project.yaml',
        relPath: parseWorkspaceRelPath('project.yaml'),
        role: 'manifest',
        sizeBytes: 64,
        updatedAtMs: 1_700_000_000_000,
        isBinary: false,
      },
      {
        kind: 'file',
        name: 'system.md',
        relPath: parseWorkspaceRelPath('prompts/system.md'),
        role: 'prompt',
        sizeBytes: 64,
        updatedAtMs: 1_700_000_000_000,
        isBinary: false,
      },
    ];
    const uploadedBatches: Array<readonly string[]> = [];
    const deleted: string[] = [];

    try {
      const { container } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <AgenticSemanticTreePane
            tree={tree}
            loading={false}
            collapsed={false}
            selectedFilePath={undefined}
            recentTouchedFiles={[]}
            semanticIndex={semanticIndex}
            onDeleteEntry={async (relPath) => {
              deleted.push(relPath);
              return true;
            }}
            onToggleCollapsed={() => undefined}
            onSelectFile={() => undefined}
            onUploadAssetFiles={async (files) => {
              uploadedBatches.push(files.map((file) => file.name));
            }}
            onReferenceInAiChat={() => undefined}
          />
        </LocalizationProvider>,
      );

      const uploadInput = container.querySelector(
        '[data-agentic-tree-upload-input="true"]',
      ) as HTMLInputElement;
      expect(uploadInput.multiple).toBe(true);
      fireEvent.change(uploadInput, {
        target: {
          files: [
            new File([new Uint8Array([1])], 'a.png', { type: 'image/png' }),
            new File([new Uint8Array([2])], 'b.ogg', { type: 'audio/ogg' }),
          ],
        },
      });
      expect(uploadedBatches).toEqual([['a.png', 'b.ogg']]);

      const promptBtn = container.querySelector(
        '[data-agentic-select-file="prompts/system.md"]',
      ) as HTMLButtonElement;
      fireEvent.keyDown(promptBtn, { key: 'Delete' });
      const confirmBtn = container.querySelector(
        '[data-agentic-confirm-delete="prompts/system.md"]',
      );
      expect(confirmBtn).not.toBeNull();
      expect(deleted).toEqual([]);
      if (confirmBtn instanceof HTMLButtonElement) {
        fireEvent.click(confirmBtn);
      }
      await waitFor(() => {
        expect(deleted).toEqual(['prompts/system.md']);
      });

      const manifestBtn = container.querySelector(
        '[data-agentic-select-file="project.yaml"]',
      ) as HTMLButtonElement;
      fireEvent.keyDown(manifestBtn, { key: 'Delete' });
      expect(container.querySelector('[data-agentic-confirm-delete="project.yaml"]')).toBeNull();
    } finally {
      disposeLanes();
      i18nCtrl.dispose();
    }
  });

  it('arms inline delete confirmation with Delete and opens folder rename with F2 on focused StudioExplorerPane rows', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeLanes = i18nCtrl.service.registerResources({
      namespace: 'widgets.prompt-lanes-board',
      resources: { 'zh-CN': lanesZhCn, 'en-US': lanesEnUs },
    });
    const disposeBundle = i18nCtrl.service.registerResources({
      namespace: 'features.bundle-import',
      resources: { 'zh-CN': bundleImportZhCn, 'en-US': bundleImportEnUs },
    });
    const rpc = createTavernRpcClient({
      async call() {
        return { ok: true, value: {} };
      },
    });
    const importStore = createBundleImportFlowStore({ api: createBundleImportApi(rpc) });

    const projId = parseLayerId('proj-explorer-keys');
    const localId = parseLayerId('local-explorer-keys');
    const project: PromptLayerDef = {
      id: projId,
      version: '1.0.0',
      title: '快捷键项目',
      kind: 'vrecipe',
      folder: 'campaigns',
      includes: [localId],
    };
    const localLayer: PromptLayerDef = {
      id: localId,
      version: '1.0.0',
      title: '本地图层',
      kind: 'vlayer',
      ownerProjectId: projId,
    };
    const onDeleteLayer = vi.fn(async (_layer: PromptLayerDef) => undefined);

    try {
      const { container } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <StudioExplorerPane
            catalog={[project, localLayer]}
            activeWork={{ draft: project, isNew: false, isDirty: false, hasCustomId: false }}
            focus={{ kind: 'self' }}
            baseEntryIds={[]}
            pendingCodeTrust={[]}
            loadingCatalog={false}
            deletingLayerId={null}
            rpc={rpc}
            importStore={importStore}
            onCreateProject={async () => undefined}
            onCreateLibraryLayer={async () => undefined}
            onCreateLocalLayerForProject={async () => undefined}
            onOpenLayer={() => undefined}
            onOpenProjectLocalLayer={() => undefined}
            onAddBaseLayer={() => undefined}
            onForkIntoCurrentProject={async () => undefined}
            onPublishLocalToLibrary={async () => undefined}
            onExportLayer={async () => undefined}
            onDeleteLayer={onDeleteLayer}
            onRefreshCatalog={() => undefined}
            onStatusNotice={() => undefined}
          />
        </LocalizationProvider>,
      );

      const projectBtn = container.querySelector(
        `[data-explorer-file="${projId}"]`,
      ) as HTMLButtonElement;
      fireEvent.keyDown(projectBtn, { key: 'Delete' });
      expect(container.querySelector(`[data-explorer-confirm-delete="${projId}"]`)).not.toBeNull();
      expect(onDeleteLayer).not.toHaveBeenCalled();
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(container.querySelector(`[data-explorer-confirm-delete="${projId}"]`)).toBeNull();

      const localBtn = container.querySelector(
        `[data-explorer-local-file="${localId}"]`,
      ) as HTMLButtonElement;
      fireEvent.keyDown(localBtn, { key: 'Backspace' });
      const confirmLocal = container.querySelector(`[data-explorer-confirm-delete="${localId}"]`);
      expect(confirmLocal).not.toBeNull();
      expect(container.querySelector(`[data-explorer-confirm-delete="${projId}"]`)).toBeNull();
      if (confirmLocal instanceof HTMLButtonElement) {
        fireEvent.click(confirmLocal);
      }
      expect(onDeleteLayer).toHaveBeenCalledWith(localLayer);
      expect(container.querySelector(`[data-explorer-confirm-delete="${localId}"]`)).toBeNull();

      // Typing inside the explorer search input never triggers row shortcuts
      const searchInput = container.querySelector('input');
      expect(searchInput).not.toBeNull();
      if (searchInput !== null) {
        fireEvent.keyDown(searchInput, { key: 'Delete' });
        fireEvent.keyDown(searchInput, { key: 'F2' });
      }
      expect(container.querySelector('[data-explorer-confirm-delete]')).toBeNull();
      expect(document.querySelector('[data-move-folder-dialog="true"]')).toBeNull();

      const folderBtn = container.querySelector(
        '[data-explorer-folder="campaigns"]',
      ) as HTMLButtonElement;
      expect(
        container.querySelector('[data-rename-folder-btn="campaigns"]')?.getAttribute('title'),
      ).toContain('F2');
      fireEvent.keyDown(folderBtn, { key: 'F2' });
      await waitFor(() => {
        expect(document.querySelector('[data-move-folder-dialog="true"]')).not.toBeNull();
      });
    } finally {
      disposeBundle();
      disposeLanes();
      i18nCtrl.dispose();
    }
  });

  it('handles create-blank-card (StrictMode-idempotent, collapsed tree, blank callout, auto-focus, auto-expand on new file) and open-template-picker intents', async () => {
    clearPersistedWorkspace();
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeLanes = i18nCtrl.service.registerResources({
      namespace: 'widgets.prompt-lanes-board',
      resources: { 'zh-CN': lanesZhCn, 'en-US': lanesEnUs },
    });
    const disposeAgent = i18nCtrl.service.registerResources({
      namespace: 'features.studio-agent',
      resources: { 'zh-CN': studioAgentZhCn, 'en-US': studioAgentEnUs },
    });
    const disposeBundle = i18nCtrl.service.registerResources({
      namespace: 'features.bundle-import',
      resources: { 'zh-CN': bundleImportZhCn, 'en-US': bundleImportEnUs },
    });
    const disposeImg = i18nCtrl.service.registerResources({
      namespace: 'entities.image-gen',
      resources: { 'zh-CN': imageGenZhCn, 'en-US': imageGenEnUs },
    });
    const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
    const a2ui = createTavernA2UIService();
    const liveSession = createTavernLiveSessionBridge();
    const storyUI = createTavernStoryUIService(() => null);

    const createdId = parseLayerId('untitled-story-card-1');
    const createdLayer: PromptLayerDef = {
      id: createdId,
      version: '0.1.0',
      title: '未命名故事卡',
      kind: 'vrecipe',
      includes: [],
      sections: {},
      triggers: {},
    };
    const manifestRel = parseWorkspaceRelPath('project.yaml');
    const promptsDirRel = parseWorkspaceRelPath('prompts');
    const worldPromptRel = parseWorkspaceRelPath('prompts/world.md');

    let currentTree: readonly WorkspaceEntryNode[] = [
      {
        kind: 'file',
        name: 'project.yaml',
        relPath: manifestRel,
        role: 'manifest',
        sizeBytes: 42,
        updatedAtMs: 1_700_000_000_000,
        isBinary: false,
      },
      {
        kind: 'directory',
        name: 'prompts',
        relPath: promptsDirRel,
        children: [],
      },
    ];
    let currentRevision = 1;
    const createUnitCalls: Array<{
      readonly scope: string;
      readonly title: string;
      readonly template?: string;
    }> = [];

    const buildSnapshot = (): WorkspaceUnitSnapshot => ({
      scope: 'project',
      ownerId: createdId,
      revision: currentRevision,
      tree: currentTree,
      compiledLayers: [createdLayer],
      sourceMap: {
        scope: 'project',
        ownerId: createdId,
        manifestPath: manifestRel,
        sections: {},
        triggers: {},
        actors: {},
        openings: {},
        tables: {},
        scripts: {},
        uiFiles: [],
      },
      diagnostics: [],
    });

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint, payload) {
        if (endpoint === 'workspace/createUnit') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['workspace/createUnit'].request.parse(payload);
          createUnitCalls.push(parsed);
          return {
            ok: true,
            value: {
              layer: createdLayer,
              snapshot: buildSnapshot(),
            },
          };
        }
        if (endpoint === 'workspace/getRevision') {
          return {
            ok: true,
            value: {
              workspaceRevision: currentRevision,
              unitRevisions: { [createdId]: currentRevision },
            },
          };
        }
        if (endpoint === 'workspace/getSnapshot') {
          return {
            ok: true,
            value: {
              snapshot: buildSnapshot(),
              workspaceRevision: currentRevision,
            },
          };
        }
        if (endpoint === 'workspaceGit/getStatus') {
          const status: WorkspaceGitStatusSnapshot = {
            kind: 'git-unavailable',
            scope: 'project',
            ownerId: createdId,
            unitDir: `/tmp/workspace/projects/${createdId}`,
            reason: 'not-git',
          };
          return { ok: true, value: status };
        }
        if (endpoint === 'assets/listMedia') {
          return { ok: true, value: { assets: [] } };
        }
        if (endpoint === 'imageGen/getConfig') {
          return { ok: true, value: { defaultRouteId: 'auto', routes: [] } };
        }
        if (endpoint === 'layers/previewStack') {
          return {
            ok: true,
            value: {
              linearizedLayers: [createdLayer],
              folded: foldLayerStack([createdLayer]),
              compiledTier0: '',
              estimatedPrefixTokens: 0,
            },
          };
        }
        if (endpoint === 'studio/setWorkspaceContext') {
          return { ok: true, value: { updated: true } };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
      },
    });

    const remote = {
      session: {
        list: async () => ({ ok: true, value: { items: [], hasMore: false } }),
        follow: (_args: unknown, signal?: AbortSignal) => ({
          async *[Symbol.asyncIterator]() {
            await new Promise<void>((resolve) => {
              if (signal?.aborted) {
                resolve();
                return;
              }
              signal?.addEventListener('abort', () => resolve(), { once: true });
            });
          },
        }),
        prompt: async () => ({ ok: true, value: {} }),
        cancel: async () => ({ ok: true, value: {} }),
      },
    } as unknown as TavernShellContextValue['remote'];

    const shell: TavernShellContextValue = {
      theme: themeCtrl.service,
      i18n: i18nCtrl.service,
      a2ui,
      storyUI,
      liveSession,
      rpc,
      remote,
      activePanel: 'canvas',
      previousWorkspacePanel: 'canvas',
      activeSettingsSection: 'appearance',
      setActivePanel: () => undefined,
      openSettings: () => undefined,
      setSettingsSection: () => undefined,
      exitSettings: () => undefined,
      activeSessionId: undefined,
      setActiveSessionId: () => undefined,
      renderSlot: () => null,
      SessionProvider: ({ children }) => <>{children}</>,
    };

    try {
      // First verify StrictMode idempotency: mounting under React.StrictMode invokes workspace/createUnit strictly once
      const strictView = render(
        <StrictMode>
          <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
            <TavernShellProvider value={shell}>
              <PromptLanesBoardWidget
                layers={[]}
                catalogLoaded={true}
                navigationIntent={{ kind: 'create-blank-card', seq: 1 }}
              />
            </TavernShellProvider>
          </LocalizationProvider>
        </StrictMode>,
      );

      await waitFor(() => {
        expect(createUnitCalls).toEqual([
          {
            scope: 'project',
            title: '未命名故事卡',
            template: 'blank',
          },
        ]);
      });
      strictView.unmount();

      // Reset calls and exercise the full live lifecycle (collapsed tree -> auto-expand on new file -> template picker)
      createUnitCalls.length = 0;
      clearPersistedWorkspace();

      const view = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shell}>
            <PromptLanesBoardWidget
              layers={[]}
              catalogLoaded={true}
              navigationIntent={{ kind: 'create-blank-card', seq: 2 }}
            />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      // 1. Creates exactly one blank story card via workspace/createUnit with zero modal dialog
      await waitFor(() => {
        expect(createUnitCalls).toEqual([
          {
            scope: 'project',
            title: '未命名故事卡',
            template: 'blank',
          },
        ]);
      });
      expect(document.querySelector('[data-create-project-template-dialog="true"]')).toBeNull();

      // 2. Opens Agentic View with collapsed empty tree, blank card overview callout, zero-prefill guide, and focused empty composer
      await waitFor(() => {
        expect(view.container.querySelector('[data-agentic-studio-view="true"]')).not.toBeNull();
        expect(view.container.querySelector('[data-agentic-file-tree="collapsed"]')).not.toBeNull();
        expect(
          view.container.querySelector('[data-agentic-blank-card-callout="true"]'),
        ).not.toBeNull();
        expect(
          view.container.querySelector('[data-studio-onboarding-guide="true"]'),
        ).not.toBeNull();
        expect(view.container.querySelector('[data-copilot-quick-full-stage]')).toBeNull();
        expect(view.container.querySelector('[data-studio-starter-prompt]')).toBeNull();
      });

      const input = view.container.querySelector(
        '[data-studio-agent-input="true"]',
      ) as HTMLTextAreaElement;
      expect(input).toBeInstanceOf(HTMLTextAreaElement);
      expect(input.value).toBe('');
      await waitFor(() => {
        expect(document.activeElement).toBe(input);
      });

      // 3. When AI or user adds a real content file (e.g. prompts/world.md) and the revision poll updates the tree, the file tree auto-expands
      currentRevision = 2;
      currentTree = [
        {
          kind: 'file',
          name: 'project.yaml',
          relPath: manifestRel,
          role: 'manifest',
          sizeBytes: 42,
          updatedAtMs: 1_700_000_000_000,
          isBinary: false,
        },
        {
          kind: 'directory',
          name: 'prompts',
          relPath: promptsDirRel,
          children: [
            {
              kind: 'file',
              name: 'world.md',
              relPath: worldPromptRel,
              role: 'prompt',
              sizeBytes: 120,
              updatedAtMs: 1_700_000_001_000,
              isBinary: false,
            },
          ],
        },
      ];

      await waitFor(
        () => {
          expect(
            view.container.querySelector('[data-agentic-file-tree="expanded"]'),
          ).not.toBeNull();
        },
        { timeout: 5000 },
      );

      // 4. Subsequent open-template-picker intent opens CreateProjectTemplateDialog
      view.rerender(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <TavernShellProvider value={shell}>
            <PromptLanesBoardWidget
              layers={[createdLayer]}
              catalogLoaded={true}
              navigationIntent={{ kind: 'open-template-picker', seq: 3 }}
            />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      await waitFor(() => {
        expect(
          document.querySelector('[data-create-project-template-dialog="true"]'),
        ).not.toBeNull();
      });

      view.unmount();
    } finally {
      clearPersistedWorkspace();
      disposeImg();
      disposeBundle();
      disposeAgent();
      disposeLanes();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  }, 10_000);
});
