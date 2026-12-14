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
import { StudioExplorerPane } from './studio-explorer-pane.tsx';
import { StudioHeaderBar } from './studio-header-bar.tsx';
import { WorkspaceFileEditorPane, WorkspaceFileTreePane } from './workspace-file-workbench.tsx';

const REF_SHA = parseCasSha256('4'.repeat(64));
const OUT_SHA = parseCasSha256('9'.repeat(64));

afterEach(() => {
  cleanup();
});

describe('widgets/prompt-lanes-board StudioExplorerPane AI Image Generation', () => {
  it('opens ImageGenDialog with workspace media assets, invokes imageGen/generate, and refreshes media catalog', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeLanes = i18nCtrl.service.registerResources({
      namespace: 'widgets.prompt-lanes-board',
      resources: { 'zh-CN': lanesZhCn, 'en-US': lanesEnUs },
    });
    const disposeImg = i18nCtrl.service.registerResources({
      namespace: 'entities.image-gen',
      resources: { 'zh-CN': imageGenZhCn, 'en-US': imageGenEnUs },
    });
    const disposeImport = i18nCtrl.service.registerResources({
      namespace: 'features.bundle-import',
      resources: { 'zh-CN': bundleImportZhCn, 'en-US': bundleImportEnUs },
    });

    const generateRequests: unknown[] = [];
    const generatedUri = formatCasAssetUri(OUT_SHA);
    const existingRef: MediaAssetSummary = {
      sha256: REF_SHA,
      uri: formatCasAssetUri(REF_SHA),
      mimeType: 'image/png',
      sizeBytes: 512,
      label: 'Existing Bg',
      tags: ['studio'],
      createdAtMs: 1_700_000_000_000,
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
      },
      routeId: 'google-gemini',
      protocol: 'google-gemini',
      model: 'gemini-2.5-flash-image',
      aspectRatio: '16:9',
      elapsedMs: 800,
    };

    const rpc = createTavernRpcClient({
      call: async (_channel, endpoint, payload) => {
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

    const importStore = createBundleImportFlowStore({ api: createBundleImportApi(rpc) });
    const onMediaAssetsChanged = vi.fn();
    const onStatusNotice = vi.fn();
    const projectId = parseLayerId('demo-studio-project');

    try {
      const { container } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <StudioExplorerPane
            catalog={[]}
            activeWork={{
              draft: {
                id: projectId,
                version: '1.0.0',
                kind: 'vrecipe',
                title: 'Studio Project',
                includes: [],
                sections: {},
                triggers: {},
              },
              isNew: true,
              hasCustomId: false,
              isDirty: false,
            }}
            focus={{ kind: 'self' }}
            baseEntryIds={[]}
            pendingCodeTrust={[]}
            loadingCatalog={false}
            deletingLayerId={null}
            rpc={rpc}
            importStore={importStore}
            mediaAssets={[existingRef]}
            onMediaAssetsChanged={onMediaAssetsChanged}
            onCreateProject={async () => undefined}
            onCreateLibraryLayer={async () => undefined}
            onCreateLocalLayerForProject={async () => undefined}
            onOpenLayer={() => undefined}
            onOpenProjectLocalLayer={() => undefined}
            onAddBaseLayer={() => undefined}
            onForkIntoCurrentProject={async () => undefined}
            onPublishLocalToLibrary={async () => undefined}
            onExportLayer={async () => undefined}
            onDeleteLayer={async () => undefined}
            onRefreshCatalog={() => undefined}
            onStatusNotice={onStatusNotice}
          />
        </LocalizationProvider>,
      );

      const aiImageBtn = container.querySelector('[data-explorer-ai-image-btn="true"]');
      expect(aiImageBtn instanceof HTMLButtonElement).toBe(true);
      if (aiImageBtn instanceof HTMLButtonElement) {
        fireEvent.click(aiImageBtn);
      }

      await waitFor(() => {
        expect(document.querySelector('[data-image-gen-dialog="true"]')).not.toBeNull();
      });

      const dialog = document.querySelector('[data-image-gen-dialog="true"]');
      expect(dialog instanceof HTMLElement).toBe(true);
      if (dialog instanceof HTMLElement) {
        // Existing media asset appears as selectable reference chip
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
          expect(onMediaAssetsChanged).toHaveBeenCalledTimes(1);
        });
      }

      expect(generateRequests).toEqual([
        {
          prompt: 'Rainy cyber neon alley',
          aspectRatio: '16:9',
          referenceAssets: [existingRef.uri],
          tags: ['studio'],
        },
      ]);
      expect(onStatusNotice).toHaveBeenCalledWith(expect.stringContaining(generatedUri));
    } finally {
      disposeImport();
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

  it('always renders collapsible project-scoped media section with direct projectId upload, scope toggle auto-reset, and projectId AI generation', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeLanes = i18nCtrl.service.registerResources({
      namespace: 'widgets.prompt-lanes-board',
      resources: { 'zh-CN': lanesZhCn, 'en-US': lanesEnUs },
    });
    const disposeImg = i18nCtrl.service.registerResources({
      namespace: 'entities.image-gen',
      resources: { 'zh-CN': imageGenZhCn, 'en-US': imageGenEnUs },
    });
    const disposeImport = i18nCtrl.service.registerResources({
      namespace: 'features.bundle-import',
      resources: { 'zh-CN': bundleImportZhCn, 'en-US': bundleImportEnUs },
    });

    const projA = parseLayerId('proj-explorer-a');
    const projB = parseLayerId('proj-explorer-b');
    const shaOther = parseCasSha256('7'.repeat(64));
    const otherAsset: MediaAssetSummary = {
      sha256: shaOther,
      uri: formatCasAssetUri(shaOther),
      mimeType: 'image/png',
      sizeBytes: 256,
      label: 'Other Project Art',
      tags: [],
      createdAtMs: 1_700_000_000_000,
      projectIds: [projB],
    };
    const uploadedAsset: MediaAssetSummary = {
      sha256: OUT_SHA,
      uri: formatCasAssetUri(OUT_SHA),
      mimeType: 'image/png',
      sizeBytes: 64,
      label: 'proj-a-map.png',
      tags: [],
      createdAtMs: 1_700_000_000_500,
      projectIds: [projA],
    };

    const uploadCalls: Array<{ readonly label: string; readonly projectId?: string }> = [];
    const generateCalls: Array<{ readonly prompt: string; readonly projectId?: string }> = [];

    const rpc = createTavernRpcClient({
      call: async (_channel, endpoint, payload) => {
        if (endpoint === 'assets/uploadMedia') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['assets/uploadMedia'].request.parse(payload);
          uploadCalls.push(parsed);
          return { ok: true, value: { asset: uploadedAsset, deduplicated: false } };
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
          generateCalls.push(parsed);
          return {
            ok: true,
            value: {
              asset: uploadedAsset,
              routeId: 'google-gemini',
              protocol: 'google-gemini',
              model: 'gemini-2.5-flash-image',
              aspectRatio: '1:1',
              elapsedMs: 500,
            },
          };
        }
        return { ok: false, error: { code: 'UNUSED', message: endpoint, details: {} } };
      },
    });

    const importStore = createBundleImportFlowStore({ api: createBundleImportApi(rpc) });
    const onMediaAssetsChanged = vi.fn();
    const onStatusNotice = vi.fn();

    const makeExplorerProps = (activeId: typeof projA, scoped: readonly MediaAssetSummary[]) => ({
      catalog: [],
      activeWork: {
        draft: {
          id: activeId,
          version: '1.0.0',
          kind: 'vrecipe' as const,
          title: activeId,
          includes: [],
          sections: {},
          triggers: {},
        },
        isNew: false,
        hasCustomId: true,
        isDirty: false,
      },
      focus: { kind: 'self' as const },
      baseEntryIds: [],
      pendingCodeTrust: [],
      loadingCatalog: false,
      deletingLayerId: null,
      rpc,
      importStore,
      activeProjectId: activeId,
      mediaAssets: scoped,
      allMediaAssets: [...scoped, otherAsset],
      onMediaAssetsChanged,
      onCreateProject: async () => undefined,
      onCreateLibraryLayer: async () => undefined,
      onCreateLocalLayerForProject: async () => undefined,
      onOpenLayer: () => undefined,
      onOpenProjectLocalLayer: () => undefined,
      onAddBaseLayer: () => undefined,
      onForkIntoCurrentProject: async () => undefined,
      onPublishLocalToLibrary: async () => undefined,
      onExportLayer: async () => undefined,
      onDeleteLayer: async () => undefined,
      onRefreshCatalog: () => undefined,
      onStatusNotice,
    });

    try {
      // 1. Project A starts with 0 project media assets -> footer still renders (collapsed by default with count 0)
      const { container, rerender } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <StudioExplorerPane {...makeExplorerProps(projA, [])} />
        </LocalizationProvider>,
      );

      expect(container.querySelector('[data-explorer-media-section="true"]')).not.toBeNull();
      expect(container.querySelector('[data-explorer-media-count="0"]')).not.toBeNull();
      expect(container.querySelector('[data-explorer-media-list="true"]')).toBeNull();

      // Expand media footer -> shows empty state + Project (0) / All (1) scope switcher
      const toggleBtn = container.querySelector('[data-explorer-media-toggle="true"]');
      expect(toggleBtn instanceof HTMLButtonElement).toBe(true);
      if (toggleBtn instanceof HTMLButtonElement) {
        fireEvent.click(toggleBtn);
      }
      expect(container.querySelector('[data-explorer-media-empty="true"]')).not.toBeNull();
      expect(container.querySelector(`[data-explorer-media-item="${shaOther}"]`)).toBeNull();

      // Toggle to "All" -> reveals cross-project asset
      const allScopeBtn = container.querySelector('[data-explorer-media-scope="all"]');
      expect(allScopeBtn instanceof HTMLButtonElement).toBe(true);
      if (allScopeBtn instanceof HTMLButtonElement) {
        fireEvent.click(allScopeBtn);
      }
      expect(container.querySelector(`[data-explorer-media-item="${shaOther}"]`)).not.toBeNull();

      // Switching activeProjectId auto-resets scope back to 'project'
      rerender(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <StudioExplorerPane {...makeExplorerProps(projB, [])} />
        </LocalizationProvider>,
      );
      await waitFor(() => {
        expect(
          container
            .querySelector('[data-explorer-media-section="true"]')
            ?.getAttribute('data-explorer-media-scope-active'),
        ).toBe('project');
        expect(container.querySelector(`[data-explorer-media-item="${shaOther}"]`)).toBeNull();
      });

      // Switch back to projA and upload a media file directly from Explorer header -> passes projectId: projA
      rerender(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <StudioExplorerPane {...makeExplorerProps(projA, [])} />
        </LocalizationProvider>,
      );
      const uploadInput = container.querySelector(
        '[data-explorer-media-upload-input="true"]',
      ) as HTMLInputElement;
      const pngFile = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'proj-a-map.png', {
        type: 'image/png',
      });
      fireEvent.change(uploadInput, { target: { files: [pngFile] } });

      await waitFor(() => {
        expect(uploadCalls).toHaveLength(1);
        expect(uploadCalls[0]?.projectId).toBe(projA);
        expect(uploadCalls[0]?.label).toBe('proj-a-map.png');
        expect(onMediaAssetsChanged).toHaveBeenCalledTimes(1);
      });

      // Explorer AI Image button passes activeProjectId to ImageGenDialog -> imageGen/generate
      const aiImageBtn = container.querySelector('[data-explorer-ai-image-btn="true"]');
      if (aiImageBtn instanceof HTMLButtonElement) {
        fireEvent.click(aiImageBtn);
      }
      await waitFor(() => {
        expect(document.querySelector('[data-image-gen-dialog="true"]')).not.toBeNull();
      });
      const promptInput = document.querySelector('[data-image-gen-prompt-input="true"]');
      if (promptInput instanceof HTMLTextAreaElement) {
        fireEvent.change(promptInput, { target: { value: 'Moonlit courtyard' } });
      }
      const submitBtn = document.querySelector('[data-image-gen-submit-btn="true"]');
      if (submitBtn instanceof HTMLButtonElement) {
        fireEvent.click(submitBtn);
      }
      await waitFor(() => {
        expect(generateCalls).toHaveLength(1);
        expect(generateCalls[0]?.projectId).toBe(projA);
      });
    } finally {
      disposeImport();
      disposeImg();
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
    const folded = foldLayerStack([projectLayer]);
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

    const rpc = createTavernRpcClient({
      call: async (_channel, endpoint) => {
        if (endpoint === 'workspace/getSnapshot') {
          return { ok: true, value: { snapshot, workspaceRevision: 1 } };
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

      const { container } = render(
        <LocalizationProvider l10n={i18nCtrl.service.getSnapshot().l10n}>
          <div>
            <StudioHeaderBar
              activeWork={{
                draft: projectLayer,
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
              catalog={[projectLayer]}
              activeRootDraft={projectLayer}
              folded={folded}
              projectMediaAssets={[mediaAsset]}
              layerTitles={new Map([[projId, projectLayer.title]])}
              creatingProject={false}
              onSelectProject={() => undefined}
              onCreateProject={async () => undefined}
              onPreviewFrontend={() => undefined}
              onOpenFullFrontendPreview={() => undefined}
              onNavigateToMention={() => undefined}
              onInjectPrompt={(text) => injectedPrompts.push(text)}
              onOpenSettings={() => undefined}
            />
          </div>
        </LocalizationProvider>,
      );

      // Top header segmented toggle renders both modes and dispatches mode transitions
      const engBtn = container.querySelector('[data-studio-view-mode="engineering"]');
      expect(engBtn instanceof HTMLButtonElement).toBe(true);
      if (engBtn instanceof HTMLButtonElement) {
        fireEvent.click(engBtn);
      }
      expect(viewModeChanges).toEqual(['engineering']);

      // 3-Column Agentic View mounts primary AI chat + expanded 1:1 Semantic File Tree + Live UI Stage by default
      expect(container.querySelector('[data-agentic-studio-view="true"]')).not.toBeNull();
      expect(container.querySelector('[data-studio-agent-close="true"]')).toBeNull();
      expect(container.querySelector('[data-agentic-file-tree="expanded"]')).not.toBeNull();
      expect(container.querySelector('[data-visual-editor="ui-stage"]')).not.toBeNull();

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
