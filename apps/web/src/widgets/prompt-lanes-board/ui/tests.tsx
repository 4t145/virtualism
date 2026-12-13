// @vitest-environment happy-dom
import { LocalizationProvider } from '@fluent/react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import {
  formatCasAssetUri,
  type ImageGenGenerateOutput,
  type MediaAssetSummary,
  parseCasSha256,
  parseLayerId,
  VIRTUALISM_RPC_SCHEMAS,
} from '@virtualism/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import imageGenEnUs from '../../../entities/image-gen/i18n/en-US.ftl';
import imageGenZhCn from '../../../entities/image-gen/i18n/zh-CN.ftl';
import bundleImportEnUs from '../../../features/bundle-import/i18n/en-US.ftl';
import bundleImportZhCn from '../../../features/bundle-import/i18n/zh-CN.ftl';
import {
  createBundleImportApi,
  createBundleImportFlowStore,
} from '../../../features/bundle-import.ts';
import { createTavernI18nService } from '../../../shared/i18n.ts';
import { createTavernRpcClient } from '../../../shared/rpc-client.ts';
import lanesEnUs from '../i18n/en-US.ftl';
import lanesZhCn from '../i18n/zh-CN.ftl';
import { StudioBottomBar } from './studio-bottom-bar.tsx';
import { StudioExplorerPane } from './studio-explorer-pane.tsx';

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
});
