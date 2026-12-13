// @vitest-environment happy-dom
import { LocalizationProvider } from '@fluent/react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import {
  BUILTIN_CAPABILITY_IDS,
  type CapabilityConfigValue,
  formatCasAssetUri,
  type ImageGenGenerateOutput,
  type JsonObject,
  parseCasSha256,
  parseCharacterId,
  readCastCapability,
  VIRTUALISM_RPC_SCHEMAS,
} from '@virtualism/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createTavernA2UIService } from '../../entities/a2ui-surface.ts';
import imageGenEnUs from '../../entities/image-gen/i18n/en-US.ftl';
import imageGenZhCn from '../../entities/image-gen/i18n/zh-CN.ftl';
import { createTavernI18nService } from '../../shared/i18n.ts';
import { createTavernLiveSessionBridge } from '../../shared/live-session.ts';
import { createTavernRpcClient } from '../../shared/rpc-client.ts';
import { createTavernStudioService } from '../../shared/studio-extensions.ts';
import { createTavernThemeService } from '../../shared/theme.ts';
import { type TavernShellContextValue, TavernShellProvider } from '../../shared/ui.ts';
import {
  buildImageGenCapabilityConfig,
  CastCapabilityPanel,
  ImageGenCapabilityPanel,
  registerBuiltInRpCapabilities,
} from '../rp-capabilities.ts';
import rpCapsEnUs from './i18n/en-US.ftl';
import rpCapsZhCn from './i18n/zh-CN.ftl';

const PORTRAIT_SHA = parseCasSha256('e'.repeat(64));

function createRpCapabilitiesTestEnv(options?: {
  readonly locale?: 'zh-CN' | 'en-US';
  readonly onGenerateRpc?: (payload: unknown) => ImageGenGenerateOutput;
}) {
  const i18nCtrl = createTavernI18nService({ initialLocale: options?.locale ?? 'zh-CN' });
  const disposeRp = i18nCtrl.service.registerResources({
    namespace: 'features.rp-capabilities',
    resources: { 'zh-CN': rpCapsZhCn, 'en-US': rpCapsEnUs },
  });
  const disposeImg = i18nCtrl.service.registerResources({
    namespace: 'entities.image-gen',
    resources: { 'zh-CN': imageGenZhCn, 'en-US': imageGenEnUs },
  });
  const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
  const a2ui = createTavernA2UIService();
  const liveSession = createTavernLiveSessionBridge();
  const studio = createTavernStudioService();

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
      if (endpoint === 'assets/listMedia') {
        return { ok: true, value: { media: [] } };
      }
      if (endpoint === 'imageGen/generate' && options?.onGenerateRpc !== undefined) {
        const parsed = VIRTUALISM_RPC_SCHEMAS['imageGen/generate'].request.parse(payload);
        return { ok: true, value: options.onGenerateRpc(parsed) };
      }
      return { ok: false, error: { code: 'UNUSED', message: endpoint, details: {} } };
    },
  });

  const shell: TavernShellContextValue = {
    theme: themeCtrl.service,
    i18n: i18nCtrl.service,
    a2ui,
    tavernStudio: studio,
    liveSession,
    rpc,
    remote: {} as TavernShellContextValue['remote'],
    activePanel: 'canvas',
    previousWorkspacePanel: 'chat',
    activeSettingsSection: 'models',
    setActivePanel: () => undefined,
    openSettings: () => undefined,
    setSettingsSection: () => undefined,
    exitSettings: () => undefined,
    activeSessionId: undefined,
    setActiveSessionId: () => undefined,
    renderSlot: () => null,
    SessionProvider: ({ children }) => <>{children}</>,
  };

  return {
    shell,
    studio,
    i18n: i18nCtrl.service,
    l10n: i18nCtrl.service.getSnapshot().l10n,
    dispose: () => {
      disposeImg();
      disposeRp();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    },
  };
}

afterEach(() => {
  cleanup();
});

describe('features/rp-capabilities image-gen & cast avatar AI generation', () => {
  it('registers built-in image-gen capability and edits stylePrompt, defaultAspectRatio, maxImagesPerTurn, and routeId', () => {
    const env = createRpCapabilitiesTestEnv();
    const disposeCaps = registerBuiltInRpCapabilities(env.studio, env.i18n);
    try {
      const reg = env.studio.getCapability(BUILTIN_CAPABILITY_IDS.imageGen);
      expect(reg).toBeDefined();
      expect(reg?.label()).toContain('图像生成');
      expect(reg?.PanelComponent).toBe(ImageGenCapabilityPanel);

      let currentConfig: CapabilityConfigValue = {
        stylePrompt: 'watercolor ink',
        defaultAspectRatio: '16:9',
        maxImagesPerTurn: 2,
      };
      const updates: CapabilityConfigValue[] = [];

      const view = render(
        <LocalizationProvider l10n={env.l10n}>
          <ImageGenCapabilityPanel
            capabilityId={BUILTIN_CAPABILITY_IDS.imageGen}
            layerKind="vrecipe"
            config={currentConfig}
            onChangeConfig={(next) => {
              currentConfig = next;
              updates.push(next);
            }}
          />
        </LocalizationProvider>,
      );

      expect(view.container.textContent).toContain('generate_image');

      const styleInput = view.container.querySelector('[data-image-gen-cap-style-prompt="true"]');
      expect(styleInput instanceof HTMLTextAreaElement).toBe(true);
      if (styleInput instanceof HTMLTextAreaElement) {
        fireEvent.change(styleInput, { target: { value: 'cinematic oil painting' } });
      }
      expect(updates[0]).toMatchObject({
        stylePrompt: 'cinematic oil painting',
        defaultAspectRatio: '16:9',
        maxImagesPerTurn: 2,
      });

      const maxInput = view.container.querySelector('[data-image-gen-cap-max="true"]');
      if (maxInput instanceof HTMLInputElement) {
        fireEvent.change(maxInput, { target: { value: '12' } });
      }
      expect(updates[1]).toMatchObject({ maxImagesPerTurn: 8 });

      const routeInput = view.container.querySelector('[data-image-gen-cap-route="true"]');
      if (routeInput instanceof HTMLInputElement) {
        fireEvent.change(routeInput, { target: { value: 'local-comfyui' } });
      }
      expect(updates[2]).toMatchObject({ routeId: 'local-comfyui' });

      expect(
        buildImageGenCapabilityConfig(
          { stylePrompt: 'a', routeId: 'r' },
          { stylePrompt: '  ', routeId: '' },
        ),
      ).toEqual({});

      // Read-only summary view
      view.rerender(
        <LocalizationProvider l10n={env.l10n}>
          <ImageGenCapabilityPanel
            capabilityId={BUILTIN_CAPABILITY_IDS.imageGen}
            layerKind="vrecipe"
            config={{
              stylePrompt: 'cinematic oil painting',
              defaultAspectRatio: '3:4',
              maxImagesPerTurn: 4,
              routeId: 'local-comfyui',
            }}
            readOnly={true}
            onChangeConfig={() => undefined}
          />
        </LocalizationProvider>,
      );
      expect(view.container.textContent).toContain('cinematic oil painting');
      expect(view.container.textContent).toContain('3:4');
      expect(view.container.textContent).toContain('local-comfyui');
    } finally {
      disposeCaps();
      env.dispose();
    }
  });

  it('generates and binds a canonical cas://sha256/... portrait URI inside CastCapabilityPanel', async () => {
    const generatedPayloads: unknown[] = [];
    const expectedUri = formatCasAssetUri(PORTRAIT_SHA);

    const env = createRpCapabilitiesTestEnv({
      onGenerateRpc: (payload) => {
        generatedPayloads.push(payload);
        return {
          asset: {
            sha256: PORTRAIT_SHA,
            uri: expectedUri,
            mimeType: 'image/png',
            sizeBytes: 2048,
            label: 'Elena Portrait',
            tags: ['avatar'],
            createdAtMs: 1_700_000_000_000,
          },
          routeId: 'google-gemini',
          protocol: 'google-gemini',
          model: 'gemini-2.5-flash-image',
          aspectRatio: '3:4',
          elapsedMs: 950,
        };
      },
    });

    let castConfig: true | JsonObject = { actors: {} };

    try {
      const { container } = render(
        <LocalizationProvider l10n={env.l10n}>
          <TavernShellProvider value={env.shell}>
            <CastCapabilityPanel
              capabilityId={BUILTIN_CAPABILITY_IDS.cast}
              layerKind="vrecipe"
              config={castConfig}
              onChangeConfig={(next) => {
                if (typeof next === 'object' && next !== null) {
                  castConfig = next;
                }
              }}
            />
          </TavernShellProvider>
        </LocalizationProvider>,
      );

      // 1. Open Add Character form
      const addActorBtn = container.querySelector('[data-cast-add-actor-btn="true"]');
      expect(addActorBtn instanceof HTMLButtonElement).toBe(true);
      if (addActorBtn instanceof HTMLButtonElement) {
        fireEvent.click(addActorBtn);
      }

      const idInput = container.querySelector('input[aria-label="角色 ID"]');
      const nameInput = container.querySelector('input[aria-label="角色显示名称"]');
      if (idInput instanceof HTMLInputElement) {
        fireEvent.change(idInput, { target: { value: 'elena' } });
      }
      if (nameInput instanceof HTMLInputElement) {
        fireEvent.change(nameInput, { target: { value: 'Elena' } });
      }

      // 2. Click "AI 生成立绘" button
      const genAvatarBtn = container.querySelector('[data-cast-generate-avatar-btn="true"]');
      expect(genAvatarBtn instanceof HTMLButtonElement).toBe(true);
      if (genAvatarBtn instanceof HTMLButtonElement) {
        fireEvent.click(genAvatarBtn);
      }

      await waitFor(() => {
        expect(document.querySelector('[data-image-gen-dialog="true"]')).not.toBeNull();
      });

      const dialog = document.querySelector('[data-image-gen-dialog="true"]');
      expect(dialog instanceof HTMLElement).toBe(true);
      if (dialog instanceof HTMLElement) {
        // Default aspect ratio for Cast Portrait is 3:4 and initial prompt is actor name
        expect(
          dialog.querySelector('[data-image-gen-aspect="3:4"]')?.getAttribute('aria-pressed'),
        ).toBe('true');

        const submitBtn = dialog.querySelector('[data-image-gen-submit-btn="true"]');
        if (submitBtn instanceof HTMLButtonElement) {
          fireEvent.click(submitBtn);
        }

        await waitFor(() => {
          expect(dialog.querySelector('[data-image-gen-apply-btn="true"]')).not.toBeNull();
        });

        const applyBtn = dialog.querySelector('[data-image-gen-apply-btn="true"]');
        if (applyBtn instanceof HTMLButtonElement) {
          fireEvent.click(applyBtn);
        }
      }

      // 3. Avatar input receives cas://sha256/... and renders live thumbnail preview
      await waitFor(() => {
        const previewImg = container.querySelector('[data-cast-avatar-preview="true"]');
        expect(previewImg?.getAttribute('src')).toBe(`/api/virtualism/cas?sha256=${PORTRAIT_SHA}`);
      });

      expect(generatedPayloads).toEqual([
        {
          prompt: 'Elena',
          aspectRatio: '3:4',
          label: 'Elena',
          tags: ['avatar'],
        },
      ]);

      // 4. Save actor profile and verify persisted cast capability carries avatar URI
      const saveActorBtn = Array.from(container.querySelectorAll('button')).find(
        (btn) => btn.textContent?.trim() === '保存',
      );
      expect(saveActorBtn instanceof HTMLButtonElement).toBe(true);
      if (saveActorBtn instanceof HTMLButtonElement) {
        fireEvent.click(saveActorBtn);
      }

      const parsedCast = readCastCapability({ cast: castConfig });
      expect(parsedCast.actors[parseCharacterId('elena')]?.presentation.avatar).toBe(expectedUri);
    } finally {
      env.dispose();
    }
  });
});
