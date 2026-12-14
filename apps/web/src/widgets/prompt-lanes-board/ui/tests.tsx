// @vitest-environment happy-dom
import { LocalizationProvider } from '@fluent/react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import {
  BUILTIN_CAPABILITY_IDS,
  foldLayerStack,
  formatCasAssetUri,
  formatWorkspaceAssetUri,
  type ImageGenGenerateOutput,
  type MediaAssetSummary,
  type PromptLayerDef,
  parseCasSha256,
  parseCharacterId,
  parseLayerId,
  parseWorkspaceRelPath,
  VIRTUALISM_RPC_SCHEMAS,
  type WorkspaceUnitSnapshot,
} from '@virtualism/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
import { createTavernRpcClient } from '../../../shared/rpc-client.ts';
import lanesEnUs from '../i18n/en-US.ftl';
import lanesZhCn from '../i18n/zh-CN.ftl';
import { createLayerAlgebraStore } from '../model/layer-algebra-store.ts';
import { createWorkspaceFilesStore } from '../model/workspace-files-store.ts';
import { AgenticStudioView } from './agentic-studio-view.tsx';
import { StudioBottomBar } from './studio-bottom-bar.tsx';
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
            explorerOpen={true}
            stackWorkbenchOpen={true}
            studioAgentOpen={false}
            studioAgentBusy={false}
            autoSaveStatus="saved"
            hasPendingDirty={false}
            totalLayerCount={2}
            estimatedPrefixTokens={420}
            onToggleExplorer={() => undefined}
            onToggleStackWorkbench={() => undefined}
            onToggleStudioAgent={() => undefined}
            onRetryAutoSave={() => undefined}
            onOpenCompilePreview={() => undefined}
          />
        </LocalizationProvider>,
      );

      const idleToggle = container.querySelector('[data-toggle-studio-agent="true"]');
      expect(idleToggle?.getAttribute('data-studio-agent-busy')).toBe('false');
      expect(idleToggle?.querySelector('.animate-spin')).toBeNull();

      rerender(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <StudioBottomBar
            explorerOpen={true}
            stackWorkbenchOpen={true}
            studioAgentOpen={false}
            studioAgentBusy={true}
            autoSaveStatus="saved"
            hasPendingDirty={false}
            totalLayerCount={2}
            estimatedPrefixTokens={420}
            onToggleExplorer={() => undefined}
            onToggleStackWorkbench={() => undefined}
            onToggleStudioAgent={() => undefined}
            onRetryAutoSave={() => undefined}
            onOpenCompilePreview={() => undefined}
          />
        </LocalizationProvider>,
      );

      const busyToggle = container.querySelector('[data-toggle-studio-agent="true"]');
      expect(busyToggle?.getAttribute('data-studio-agent-busy')).toBe('true');
      expect(busyToggle?.querySelector('.animate-spin')).not.toBeNull();
      expect(busyToggle?.querySelector('.animate-pulse')).not.toBeNull();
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
              projectId={projId}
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
              onOpenCompilePreview={() => undefined}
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
});
