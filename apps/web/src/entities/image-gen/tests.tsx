// @vitest-environment happy-dom
import { LocalizationProvider } from '@fluent/react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import {
  formatCasAssetUri,
  type ImageGenConfigSnapshot,
  type ImageGenGenerateOutput,
  type ImageGenRouteConfig,
  MAX_IMAGE_GEN_PROMPT_GUIDE_LENGTH,
  type MediaAssetSummary,
  parseCasSha256,
  parseLayerId,
  VIRTUALISM_RPC_SCHEMAS,
} from '@virtualism/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTavernI18nService } from '../../shared/i18n.ts';
import { createTavernRpcClient } from '../../shared/rpc-client.ts';
import { rewriteCasUrisInMarkdown, SafeMarkdown } from '../../shared/ui/safe-markdown.tsx';
import {
  applyProtocolDefaultsToNewDraft,
  buildRouteConfigFromDraft,
  createNewCustomRouteDraft,
  createRouteDraftFromConfig,
  IMAGE_PROTOCOL_METADATA,
  IMAGE_PROVIDER_PROTOCOLS,
  ImageGenDialog,
  ImageGenSettingsCard,
  validateWorkflowTemplateJson,
  validationErrorMessageId,
} from '../image-gen.ts';
import imageGenEnUs from './i18n/en-US.ftl';
import imageGenZhCn from './i18n/zh-CN.ftl';

const SHA_1 = parseCasSha256('1'.repeat(64));
const SHA_2 = parseCasSha256('2'.repeat(64));
const SHA_3 = parseCasSha256('3'.repeat(64));
const SHA_4 = parseCasSha256('4'.repeat(64));
const SHA_5 = parseCasSha256('5'.repeat(64));
const SHA_OUT = parseCasSha256('a'.repeat(64));

function createImageGenTestI18n(locale: 'zh-CN' | 'en-US' = 'zh-CN') {
  const controller = createTavernI18nService({ initialLocale: locale });
  const disposeSlice = controller.service.registerResources({
    namespace: 'entities.image-gen',
    resources: { 'zh-CN': imageGenZhCn, 'en-US': imageGenEnUs },
  });
  return {
    service: controller.service,
    l10n: controller.service.getSnapshot().l10n,
    dispose: () => {
      disposeSlice();
      controller.dispose();
    },
  };
}

function makeMediaAsset(
  sha256: ReturnType<typeof parseCasSha256>,
  label: string,
): MediaAssetSummary {
  return {
    sha256,
    uri: formatCasAssetUri(sha256),
    mimeType: 'image/png',
    sizeBytes: 1024,
    label,
    tags: ['studio'],
    createdAtMs: 1_700_000_000_000,
  };
}

function makeInitialSnapshot(overrides?: Partial<ImageGenConfigSnapshot>): ImageGenConfigSnapshot {
  return {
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
      {
        route: {
          id: 'siliconflow-images',
          label: 'SiliconFlow (Flux / Kolors)',
          protocol: 'openai-images',
          enabled: true,
          baseUrl: 'https://api.siliconflow.cn/v1',
          model: 'Kwai-Kolors/Kolors',
          apiKeyEnv: 'SILICONFLOW_API_KEY',
        },
        builtin: true,
        credentialConfigured: false,
        ready: false,
      },
      {
        route: {
          id: 'dashscope-wanx',
          label: 'Alibaba DashScope',
          protocol: 'dashscope-async',
          enabled: true,
          baseUrl: 'https://dashscope.aliyuncs.com',
          model: 'wanx2.1-t2i-turbo',
          apiKeyEnv: 'DASHSCOPE_API_KEY',
        },
        builtin: true,
        credentialConfigured: false,
        ready: false,
      },
      {
        route: {
          id: 'local-sd-webui',
          label: 'Local SD WebUI / Forge',
          protocol: 'sd-webui',
          enabled: false,
          baseUrl: 'http://127.0.0.1:7860',
          model: '',
        },
        builtin: true,
        credentialConfigured: true,
        ready: false,
      },
      {
        route: {
          id: 'local-comfyui',
          label: 'Local ComfyUI',
          protocol: 'comfyui',
          enabled: false,
          baseUrl: 'http://127.0.0.1:8188',
          model: 'v1-5-pruned-emaonly.safetensors',
        },
        builtin: true,
        credentialConfigured: true,
        ready: false,
      },
    ],
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
});

describe('shared/ui/safe-markdown CAS URI rewriting', () => {
  it('rewrites canonical cas://sha256 URIs outside code spans while leaving code blocks, inline code, and invalid hashes untouched', () => {
    const validUri = formatCasAssetUri(SHA_1);
    const invalidShort = 'cas://sha256/deadbeef';
    const invalidUpper = `cas://sha256/${'A'.repeat(64)}`;
    const invalidLong = `cas://sha256/${'a'.repeat(65)}`;

    const markdown = [
      `![Scene CG](${validUri})`,
      `Inline code: \`${validUri}\` and normal text.`,
      `Invalid refs: ${invalidShort} ${invalidUpper} ${invalidLong}`,
      '```markdown',
      `![Inside Fence](${validUri})`,
      '```',
      `After fence: ![Portrait](${formatCasAssetUri(SHA_2)})`,
    ].join('\n');

    const rewritten = rewriteCasUrisInMarkdown(markdown);
    expect(rewritten).toContain(`![Scene CG](/api/virtualism/cas?sha256=${SHA_1})`);
    expect(rewritten).toContain(`Inline code: \`${validUri}\` and normal text.`);
    expect(rewritten).toContain(`Invalid refs: ${invalidShort} ${invalidUpper} ${invalidLong}`);
    expect(rewritten).toContain(`![Inside Fence](${validUri})`);
    expect(rewritten).toContain(`After fence: ![Portrait](/api/virtualism/cas?sha256=${SHA_2})`);
  });

  it('renders an <img> pointing to /api/virtualism/cas?sha256=... inside SafeMarkdown', () => {
    const i18n = createImageGenTestI18n('zh-CN');
    try {
      const validUri = formatCasAssetUri(SHA_OUT);
      const { container } = render(
        <LocalizationProvider l10n={i18n.l10n}>
          <SafeMarkdown content={`![Harbor CG](${validUri})\n\nFoggy lanterns glow.`} />
        </LocalizationProvider>,
      );

      const img = container.querySelector('img');
      expect(img).not.toBeNull();
      expect(img?.getAttribute('src')).toMatch(
        new RegExp(`^https?://[^/]+/api/virtualism/cas\\?sha256=${SHA_OUT}$`),
      );
      expect(img?.getAttribute('alt')).toBe('Harbor CG');
      expect(container.textContent).toContain('Foggy lanterns glow.');
    } finally {
      i18n.dispose();
    }
  });
});

describe('entities/image-gen route-draft model', () => {
  it('provides protocol defaults for all 5 protocols and validates route drafts + ComfyUI JSON', () => {
    expect(IMAGE_PROVIDER_PROTOCOLS).toEqual([
      'openai-images',
      'google-gemini',
      'dashscope-async',
      'sd-webui',
      'comfyui',
    ]);
    for (const protocol of IMAGE_PROVIDER_PROTOCOLS) {
      expect(IMAGE_PROTOCOL_METADATA[protocol].defaultBaseUrl).toMatch(/^https?:\/\//);
    }

    const baseDraft = createNewCustomRouteDraft('openai-images');
    expect(baseDraft.promptGuide).toBe('');
    const comfyDraft = applyProtocolDefaultsToNewDraft(
      { ...baseDraft, promptGuide: '# Custom Guide\n- Keep prompts concise.' },
      'comfyui',
    );
    expect(comfyDraft.baseUrl).toBe('http://127.0.0.1:8188');
    expect(comfyDraft.apiKeyEnv).toBe('');
    expect(comfyDraft.promptGuide).toBe('# Custom Guide\n- Keep prompts concise.');

    expect(validateWorkflowTemplateJson('').ok).toBe(true);
    expect(validateWorkflowTemplateJson('{"1":{"class_type":"KSampler"}}').ok).toBe(true);
    expect(validateWorkflowTemplateJson('[1,2,3]').ok).toBe(false);
    expect(validateWorkflowTemplateJson('{bad json').ok).toBe(false);

    expect(buildRouteConfigFromDraft({ ...comfyDraft, id: 'auto', label: 'Bad' })).toEqual({
      ok: false,
      errorCode: 'INVALID_ROUTE_ID',
    });

    expect(
      buildRouteConfigFromDraft({
        ...comfyDraft,
        id: 'lan-comfy',
        label: 'LAN ComfyUI',
        workflowTemplateJson: '{broken',
      }),
    ).toEqual({
      ok: false,
      errorCode: 'INVALID_WORKFLOW_JSON',
    });

    expect(
      buildRouteConfigFromDraft({
        ...comfyDraft,
        id: 'lan-comfy',
        label: 'LAN ComfyUI',
        referenceWorkflowTemplateJson: '{broken-ref',
      }),
    ).toEqual({
      ok: false,
      errorCode: 'INVALID_WORKFLOW_JSON',
    });

    const validBuilt = buildRouteConfigFromDraft({
      ...comfyDraft,
      id: 'lan-comfy',
      label: 'LAN ComfyUI',
      baseUrl: 'http://192.168.1.20:8188/',
      workflowTemplateJson: '{"3":{"inputs":{"text":"{{prompt}}"}}}',
      referenceWorkflowTemplateJson:
        '{"101":{"class_type":"LoadImage","inputs":{"image":"{{reference_image_1}}"}}}',
      promptGuide: '  # Model Guide\n- Put subject first.  ',
    });
    expect(validBuilt.ok).toBe(true);
    if (validBuilt.ok) {
      expect(validBuilt.value.baseUrl).toBe('http://192.168.1.20:8188');
      expect(validBuilt.value.workflowTemplateJson).toBe('{"3":{"inputs":{"text":"{{prompt}}"}}}');
      expect(validBuilt.value.referenceWorkflowTemplateJson).toBe(
        '{"101":{"class_type":"LoadImage","inputs":{"image":"{{reference_image_1}}"}}}',
      );
      expect(validBuilt.value.promptGuide).toBe('# Model Guide\n- Put subject first.');
      const roundTripped = createRouteDraftFromConfig(validBuilt.value);
      expect(roundTripped.id).toBe('lan-comfy');
      expect(roundTripped.referenceWorkflowTemplateJson).toBe(
        '{"101":{"class_type":"LoadImage","inputs":{"image":"{{reference_image_1}}"}}}',
      );
      expect(roundTripped.promptGuide).toBe('# Model Guide\n- Put subject first.');
    }

    // Whitespace-only promptGuide is omitted cleanly; oversized promptGuide returns PROMPT_GUIDE_TOO_LONG
    const emptyGuideBuilt = buildRouteConfigFromDraft({
      ...comfyDraft,
      id: 'lan-comfy-empty-guide',
      label: 'LAN ComfyUI Empty Guide',
      promptGuide: '   \n\t  ',
    });
    expect(emptyGuideBuilt.ok).toBe(true);
    if (emptyGuideBuilt.ok) {
      expect(Object.hasOwn(emptyGuideBuilt.value, 'promptGuide')).toBe(false);
    }

    expect(
      buildRouteConfigFromDraft({
        ...comfyDraft,
        id: 'lan-comfy-huge',
        label: 'LAN ComfyUI Huge Guide',
        promptGuide: 'x'.repeat(MAX_IMAGE_GEN_PROMPT_GUIDE_LENGTH + 1),
      }),
    ).toEqual({
      ok: false,
      errorCode: 'PROMPT_GUIDE_TOO_LONG',
    });
    expect(validationErrorMessageId('PROMPT_GUIDE_TOO_LONG')).toBe(
      'image-gen-validation-prompt-guide-too-long',
    );
  });
});

describe('entities/image-gen ImageGenSettingsCard', () => {
  it('loads routes, switches default route, edits ComfyUI workflow JSON & SD WebUI, and adds/deletes custom routes', async () => {
    const i18n = createImageGenTestI18n('zh-CN');
    let snapshot = makeInitialSnapshot();
    const savedRoutes: ImageGenRouteConfig[] = [];
    const defaultChanges: string[] = [];
    const deletedRouteIds: string[] = [];
    const savedCreds: Array<{ readonly ref: string; readonly value: string }> = [];

    const rpc = createTavernRpcClient({
      call: async (_channel, endpoint, payload) => {
        if (endpoint === 'imageGen/getConfig') {
          return { ok: true, value: snapshot };
        }
        if (endpoint === 'imageGen/setDefaultRoute') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['imageGen/setDefaultRoute'].request.parse(payload);
          defaultChanges.push(parsed.defaultRouteId);
          snapshot = {
            ...snapshot,
            defaultRouteId: parsed.defaultRouteId,
            effectiveRouteId:
              parsed.defaultRouteId === 'auto' ? 'google-gemini' : parsed.defaultRouteId,
          };
          return { ok: true, value: snapshot };
        }
        if (endpoint === 'imageGen/saveRoute') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['imageGen/saveRoute'].request.parse(payload);
          savedRoutes.push(parsed.route);
          const existingIdx = snapshot.routes.findIndex((r) => r.route.id === parsed.route.id);
          const credConfigured =
            parsed.route.apiKeyEnv === undefined ||
            parsed.route.apiKeyEnv === 'GEMINI_API_KEY' ||
            savedCreds.some((c) => c.ref === parsed.route.apiKeyEnv);
          const nextEntry = {
            route: parsed.route,
            builtin: existingIdx !== -1 ? (snapshot.routes[existingIdx]?.builtin ?? false) : false,
            credentialConfigured: credConfigured,
            ready: parsed.route.enabled && credConfigured,
          };
          const nextRoutes =
            existingIdx !== -1
              ? snapshot.routes.map((entry, idx) => (idx === existingIdx ? nextEntry : entry))
              : [...snapshot.routes, nextEntry];
          snapshot = {
            ...snapshot,
            defaultRouteId: parsed.setAsDefault ? parsed.route.id : snapshot.defaultRouteId,
            routes: nextRoutes,
          };
          return { ok: true, value: snapshot };
        }
        if (endpoint === 'imageGen/deleteRoute') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['imageGen/deleteRoute'].request.parse(payload);
          deletedRouteIds.push(parsed.routeId);
          snapshot = {
            ...snapshot,
            routes: snapshot.routes.filter((entry) => entry.route.id !== parsed.routeId),
          };
          return { ok: true, value: snapshot };
        }
        return {
          ok: false,
          error: { code: 'UNEXPECTED', message: endpoint, details: {} },
        };
      },
    });

    try {
      const { container } = render(
        <LocalizationProvider l10n={i18n.l10n}>
          <ImageGenSettingsCard
            rpc={rpc}
            onSaveCredential={async (ref, value) => {
              savedCreds.push({ ref, value });
              return true;
            }}
          />
        </LocalizationProvider>,
      );

      // 1. Wait for all 5 routes to load
      await waitFor(() => {
        expect(
          container.querySelector('[data-image-gen-route-row="google-gemini"]'),
        ).not.toBeNull();
        expect(
          container.querySelector('[data-image-gen-route-row="local-comfyui"]'),
        ).not.toBeNull();
        expect(
          container.querySelector('[data-image-gen-route-row="local-sd-webui"]'),
        ).not.toBeNull();
      });

      // 1b. Copyable @image-model:<id> handle badge copies canonical mention to clipboard
      const copiedTexts: string[] = [];
      const originalClipboard = navigator.clipboard;
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            copiedTexts.push(text);
          },
        },
      });
      try {
        const mentionCopyBtn = container.querySelector(
          '[data-copy-image-model-mention="google-gemini"]',
        );
        expect(mentionCopyBtn instanceof HTMLButtonElement).toBe(true);
        expect(mentionCopyBtn?.textContent).toContain('@image-model:google-gemini');
        if (mentionCopyBtn instanceof HTMLButtonElement) {
          fireEvent.click(mentionCopyBtn);
        }
        await waitFor(() => {
          expect(copiedTexts).toEqual(['@image-model:google-gemini']);
        });
      } finally {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: originalClipboard,
        });
      }

      // 2. Toggle local SD WebUI enabled via Switch
      const sdToggle = container.querySelector('[data-image-gen-route-toggle="local-sd-webui"]');
      expect(sdToggle).not.toBeNull();
      if (sdToggle instanceof HTMLElement) {
        fireEvent.click(sdToggle);
      }
      await waitFor(() => {
        expect(savedRoutes.some((r) => r.id === 'local-sd-webui' && r.enabled)).toBe(true);
      });

      // 3. Switch default route via Select
      const defaultSelect = container.querySelector('[data-image-gen-default-route="true"]');
      expect(defaultSelect instanceof HTMLElement).toBe(true);
      if (defaultSelect instanceof HTMLElement) {
        fireEvent.keyDown(defaultSelect, { key: 'ArrowDown' });
      }
      fireEvent.click(await screen.findByRole('option', { name: 'Local SD WebUI / Forge' }));
      await waitFor(() => {
        expect(defaultChanges).toEqual(['local-sd-webui']);
      });

      // 4. Expand local-comfyui, reject invalid JSON, then save valid ComfyUI workflow JSON
      const comfyEditBtn = container.querySelector('[data-image-gen-route-edit="local-comfyui"]');
      if (comfyEditBtn instanceof HTMLElement) {
        fireEvent.click(comfyEditBtn);
      }
      const comfyEditor = container.querySelector('[data-image-gen-route-editor="local-comfyui"]');
      expect(comfyEditor instanceof HTMLElement).toBe(true);
      if (comfyEditor instanceof HTMLElement) {
        const workflowTextarea = within(comfyEditor).getByRole('textbox', {
          name: 'ComfyUI 工作流 JSON 模板',
        });
        fireEvent.change(workflowTextarea, { target: { value: '{not-valid-json' } });
        const saveComfyBtn = comfyEditor.querySelector(
          '[data-image-gen-route-save="local-comfyui"]',
        );
        if (saveComfyBtn instanceof HTMLElement) {
          fireEvent.click(saveComfyBtn);
        }
        expect(
          comfyEditor.querySelector('[data-image-gen-validation-error="true"]')?.textContent,
        ).toContain('JSON');

        const validWorkflow = JSON.stringify({
          '6': { inputs: { text: '{{prompt}}' }, class_type: 'CLIPTextEncode' },
        });
        const validRefWorkflow = JSON.stringify({
          '101': { inputs: { image: '{{reference_image_1}}' }, class_type: 'LoadImage' },
          '6': { inputs: { text: '{{prompt}}' }, class_type: 'CLIPTextEncode' },
        });
        const refWorkflowTextarea = within(comfyEditor).getByRole('textbox', {
          name: 'ComfyUI 多参考图工作流 JSON 模板',
        });
        fireEvent.change(workflowTextarea, { target: { value: validWorkflow } });
        fireEvent.change(refWorkflowTextarea, { target: { value: validRefWorkflow } });
        if (saveComfyBtn instanceof HTMLElement) {
          fireEvent.click(saveComfyBtn);
        }
        await waitFor(() => {
          expect(
            savedRoutes.some(
              (r) =>
                r.id === 'local-comfyui' &&
                r.workflowTemplateJson === validWorkflow &&
                r.referenceWorkflowTemplateJson === validRefWorkflow,
            ),
          ).toBe(true);
        });
      }

      // 5. Add a custom OneAPI route with inline credential write
      const openCustomBtn = container.querySelector('[data-image-gen-open-custom="true"]');
      if (openCustomBtn instanceof HTMLElement) {
        fireEvent.click(openCustomBtn);
      }
      const customForm = container.querySelector('[data-image-gen-custom-form="true"]');
      expect(customForm instanceof HTMLElement).toBe(true);
      if (customForm instanceof HTMLElement) {
        fireEvent.change(within(customForm).getByRole('textbox', { name: '生图路由 ID' }), {
          target: { value: 'my-oneapi-flux' },
        });
        fireEvent.change(within(customForm).getByRole('textbox', { name: '生图路由显示名称' }), {
          target: { value: 'My OneAPI Flux' },
        });
        fireEvent.change(within(customForm).getByRole('textbox', { name: '生图接口 Base URL' }), {
          target: { value: 'https://oneapi.example.com/v1' },
        });
        fireEvent.change(within(customForm).getByRole('textbox', { name: '生图模型名称' }), {
          target: { value: 'flux-schnell' },
        });
        fireEvent.change(within(customForm).getByRole('textbox', { name: '生图凭据环境变量名' }), {
          target: { value: 'ONEAPI_KEY' },
        });
        fireEvent.change(within(customForm).getByLabelText('生图 API 密钥值'), {
          target: { value: 'sk-test-123' },
        });

        const saveCustomBtn = customForm.querySelector('[data-image-gen-custom-save-btn="true"]');
        if (saveCustomBtn instanceof HTMLElement) {
          fireEvent.click(saveCustomBtn);
        }
      }

      await waitFor(() => {
        expect(savedCreds).toEqual([{ ref: 'ONEAPI_KEY', value: 'sk-test-123' }]);
        expect(
          container.querySelector('[data-image-gen-route-row="my-oneapi-flux"]'),
        ).not.toBeNull();
      });

      // 6. Expand custom route and delete it
      const customEditBtn = container.querySelector('[data-image-gen-route-edit="my-oneapi-flux"]');
      if (customEditBtn instanceof HTMLElement) {
        fireEvent.click(customEditBtn);
      }
      const deleteBtn = container.querySelector('[data-image-gen-route-delete="my-oneapi-flux"]');
      if (deleteBtn instanceof HTMLElement) {
        fireEvent.click(deleteBtn);
      }
      await waitFor(() => {
        expect(deletedRouteIds).toEqual(['my-oneapi-flux']);
      });
    } finally {
      i18n.dispose();
    }
  });

  it('imports a .md prompt guide, saves route with promptGuide badge, and clears promptGuide cleanly', async () => {
    const i18n = createImageGenTestI18n('zh-CN');
    let snapshot = makeInitialSnapshot();
    const savedRoutes: ImageGenRouteConfig[] = [];

    const rpc = createTavernRpcClient({
      call: async (_channel, endpoint, payload) => {
        if (endpoint === 'imageGen/getConfig') {
          return { ok: true, value: snapshot };
        }
        if (endpoint === 'imageGen/saveRoute') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['imageGen/saveRoute'].request.parse(payload);
          savedRoutes.push(parsed.route);
          snapshot = {
            ...snapshot,
            routes: snapshot.routes.map((entry) =>
              entry.route.id === parsed.route.id ? { ...entry, route: parsed.route } : entry,
            ),
          };
          return { ok: true, value: snapshot };
        }
        return { ok: false, error: { code: 'UNEXPECTED', message: endpoint, details: {} } };
      },
    });

    try {
      const { container } = render(
        <LocalizationProvider l10n={i18n.l10n}>
          <ImageGenSettingsCard rpc={rpc} />
        </LocalizationProvider>,
      );

      await waitFor(() => {
        expect(
          container.querySelector('[data-image-gen-route-row="google-gemini"]'),
        ).not.toBeNull();
      });

      // Initially no prompt guide badge on google-gemini
      expect(
        container.querySelector('[data-image-route-has-prompt-guide="google-gemini"]'),
      ).toBeNull();

      // Expand google-gemini editor
      const editBtn = container.querySelector('[data-image-gen-route-edit="google-gemini"]');
      expect(editBtn instanceof HTMLButtonElement).toBe(true);
      if (editBtn instanceof HTMLButtonElement) {
        fireEvent.click(editBtn);
      }

      const editor = container.querySelector('[data-image-gen-route-editor="google-gemini"]');
      expect(editor instanceof HTMLElement).toBe(true);
      if (!(editor instanceof HTMLElement)) {
        return;
      }

      // Clear button hidden while empty
      expect(editor.querySelector('[data-image-gen-clear-guide-btn="true"]')).toBeNull();
      expect(editor.querySelector('[data-image-gen-prompt-guide-count="true"]')).toBeNull();

      // Import a .md file into the prompt guide textarea
      const importBtn = editor.querySelector('[data-image-gen-import-guide-btn="true"]');
      const fileInput = editor.querySelector('[data-image-gen-import-guide-input="true"]');
      expect(importBtn instanceof HTMLButtonElement).toBe(true);
      expect(fileInput instanceof HTMLInputElement).toBe(true);

      const importedGuide = '# Gemini Prompt Guide\n\n- Lead with composition and lighting.';
      const mdFile = new File([importedGuide], 'gemini-guide.md', { type: 'text/markdown' });
      if (importBtn instanceof HTMLButtonElement && fileInput instanceof HTMLInputElement) {
        const clickSpy = vi.spyOn(fileInput, 'click');
        fireEvent.click(importBtn);
        expect(clickSpy).toHaveBeenCalledTimes(1);
        clickSpy.mockRestore();
        fireEvent.change(fileInput, { target: { files: [mdFile] } });
      }

      const guideTextarea = editor.querySelector('[data-image-gen-draft-prompt-guide="true"]');
      expect(guideTextarea instanceof HTMLTextAreaElement).toBe(true);
      if (!(guideTextarea instanceof HTMLTextAreaElement)) {
        return;
      }

      await waitFor(() => {
        expect(guideTextarea.value).toBe(importedGuide);
      });
      expect(editor.querySelector('[data-image-gen-prompt-guide-count="true"]')?.textContent).toBe(
        `${importedGuide.length} 字符`,
      );
      expect(editor.querySelector('[data-image-gen-clear-guide-btn="true"]')).not.toBeNull();

      // Append an extra line manually via textarea edit
      const editedGuide = `${importedGuide}\n- Avoid text overlays.`;
      fireEvent.change(guideTextarea, { target: { value: editedGuide } });

      // Save route and verify promptGuide persisted + route badge renders
      const saveBtn = editor.querySelector('[data-image-gen-route-save="google-gemini"]');
      expect(saveBtn instanceof HTMLButtonElement).toBe(true);
      if (saveBtn instanceof HTMLButtonElement) {
        fireEvent.click(saveBtn);
      }

      await waitFor(() => {
        expect(savedRoutes).toHaveLength(1);
        expect(savedRoutes[0]?.promptGuide).toBe(editedGuide);
        const guideBadge = container.querySelector(
          '[data-image-route-has-prompt-guide="google-gemini"]',
        );
        expect(guideBadge).not.toBeNull();
        expect(guideBadge?.textContent).toBe('已配写词规范');
      });

      // Clear prompt guide via clear button and re-save
      const clearBtn = editor.querySelector('[data-image-gen-clear-guide-btn="true"]');
      expect(clearBtn instanceof HTMLButtonElement).toBe(true);
      if (clearBtn instanceof HTMLButtonElement) {
        fireEvent.click(clearBtn);
      }
      expect(guideTextarea.value).toBe('');
      expect(editor.querySelector('[data-image-gen-clear-guide-btn="true"]')).toBeNull();

      if (saveBtn instanceof HTMLButtonElement) {
        fireEvent.click(saveBtn);
      }

      await waitFor(() => {
        expect(savedRoutes).toHaveLength(2);
        expect(savedRoutes[1]?.promptGuide).toBeUndefined();
        expect(Object.hasOwn(savedRoutes[1] ?? {}, 'promptGuide')).toBe(false);
        expect(
          container.querySelector('[data-image-route-has-prompt-guide="google-gemini"]'),
        ).toBeNull();
      });
    } finally {
      i18n.dispose();
    }
  });
});

describe('entities/image-gen ImageGenDialog', () => {
  it('selects aspect ratio & up to 4 reference assets, invokes imageGen/generate, previews CAS image, and fires onGenerated', async () => {
    const i18n = createImageGenTestI18n('zh-CN');
    const generateCalls: unknown[] = [];
    const appliedOutputs: ImageGenGenerateOutput[] = [];
    const mediaAssets: readonly MediaAssetSummary[] = [
      makeMediaAsset(SHA_1, 'Ref One'),
      makeMediaAsset(SHA_2, 'Ref Two'),
      makeMediaAsset(SHA_3, 'Ref Three'),
      makeMediaAsset(SHA_4, 'Ref Four'),
      makeMediaAsset(SHA_5, 'Ref Five'),
    ];

    const generatedOutput: ImageGenGenerateOutput = {
      asset: makeMediaAsset(SHA_OUT, 'Generated Scene'),
      routeId: 'google-gemini',
      protocol: 'google-gemini',
      model: 'gemini-2.5-flash-image',
      aspectRatio: '16:9',
      elapsedMs: 1420,
    };

    const rpc = createTavernRpcClient({
      call: async (_channel, endpoint, payload) => {
        if (endpoint === 'imageGen/getConfig') {
          return { ok: true, value: makeInitialSnapshot() };
        }
        if (endpoint === 'imageGen/generate') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['imageGen/generate'].request.parse(payload);
          generateCalls.push(parsed);
          return { ok: true, value: generatedOutput };
        }
        return { ok: false, error: { code: 'UNUSED', message: endpoint, details: {} } };
      },
    });

    const onOpenChange = vi.fn();
    try {
      render(
        <LocalizationProvider l10n={i18n.l10n}>
          <ImageGenDialog
            open={true}
            onOpenChange={onOpenChange}
            rpc={rpc}
            availableMediaAssets={mediaAssets}
            initialPrompt="Misty harbor at twilight"
            defaultTags={['scene']}
            onGenerated={(output) => appliedOutputs.push(output)}
          />
        </LocalizationProvider>,
      );

      await waitFor(() => {
        expect(document.querySelector('[data-image-gen-dialog="true"]')).not.toBeNull();
      });

      const dialog = document.querySelector('[data-image-gen-dialog="true"]');
      expect(dialog instanceof HTMLElement).toBe(true);
      if (!(dialog instanceof HTMLElement)) {
        return;
      }

      // Select 16:9 aspect ratio pill
      const ratioBtn = dialog.querySelector('[data-image-gen-aspect="16:9"]');
      expect(ratioBtn instanceof HTMLButtonElement).toBe(true);
      if (ratioBtn instanceof HTMLButtonElement) {
        fireEvent.click(ratioBtn);
      }

      // Add negative prompt
      const negInput = dialog.querySelector('[data-image-gen-negative-input="true"]');
      if (negInput instanceof HTMLInputElement) {
        fireEvent.change(negInput, { target: { value: 'blurry, text' } });
      }

      // Select 4 reference chips and verify 5th chip is disabled at cap=4
      for (const sha of [SHA_1, SHA_2, SHA_3, SHA_4]) {
        const chip = dialog.querySelector(`[data-image-gen-ref-chip="${sha}"]`);
        expect(chip instanceof HTMLButtonElement).toBe(true);
        if (chip instanceof HTMLButtonElement) {
          fireEvent.click(chip);
        }
      }
      const fifthChip = dialog.querySelector(`[data-image-gen-ref-chip="${SHA_5}"]`);
      expect(fifthChip instanceof HTMLButtonElement && fifthChip.disabled).toBe(true);

      // Deselect SHA_3 and SHA_4 so 2 references remain
      const thirdChip = dialog.querySelector(`[data-image-gen-ref-chip="${SHA_3}"]`);
      const fourthChip = dialog.querySelector(`[data-image-gen-ref-chip="${SHA_4}"]`);
      if (thirdChip instanceof HTMLButtonElement) fireEvent.click(thirdChip);
      if (fourthChip instanceof HTMLButtonElement) fireEvent.click(fourthChip);

      // Click Generate
      const submitBtn = dialog.querySelector('[data-image-gen-submit-btn="true"]');
      expect(submitBtn instanceof HTMLButtonElement).toBe(true);
      if (submitBtn instanceof HTMLButtonElement) {
        fireEvent.click(submitBtn);
      }

      await waitFor(() => {
        const previewImg = dialog.querySelector('[data-image-gen-preview-img="true"]');
        expect(previewImg?.getAttribute('src')).toBe(`/api/virtualism/cas?sha256=${SHA_OUT}`);
      });

      expect(generateCalls).toEqual([
        {
          prompt: 'Misty harbor at twilight',
          negativePrompt: 'blurry, text',
          aspectRatio: '16:9',
          referenceAssets: [formatCasAssetUri(SHA_1), formatCasAssetUri(SHA_2)],
          tags: ['scene'],
        },
      ]);

      expect(dialog.querySelector('[data-image-gen-result-uri="true"]')?.textContent).toBe(
        formatCasAssetUri(SHA_OUT),
      );

      // Click Apply / Use Image
      const applyBtn = dialog.querySelector('[data-image-gen-apply-btn="true"]');
      expect(applyBtn instanceof HTMLButtonElement).toBe(true);
      if (applyBtn instanceof HTMLButtonElement) {
        fireEvent.click(applyBtn);
      }

      expect(appliedOutputs).toEqual([generatedOutput]);
      expect(onOpenChange).toHaveBeenCalledWith(false);
    } finally {
      i18n.dispose();
    }
  });

  it('shows warning banner and Open Settings CTA when no image generation route is ready', async () => {
    const i18n = createImageGenTestI18n('en-US');
    const onOpenSettings = vi.fn();
    const onOpenChange = vi.fn();
    const rpc = createTavernRpcClient({
      call: async (_channel, endpoint) => {
        if (endpoint === 'imageGen/getConfig') {
          return {
            ok: true,
            value: {
              defaultRouteId: 'auto',
              routes: [
                {
                  route: {
                    id: 'google-gemini',
                    label: 'Google Gemini',
                    protocol: 'google-gemini',
                    enabled: true,
                    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
                    model: 'gemini-2.5-flash-image',
                    apiKeyEnv: 'GEMINI_API_KEY',
                  },
                  builtin: true,
                  credentialConfigured: false,
                  ready: false,
                },
              ],
            },
          };
        }
        return { ok: false, error: { code: 'UNUSED', message: endpoint, details: {} } };
      },
    });

    try {
      render(
        <LocalizationProvider l10n={i18n.l10n}>
          <ImageGenDialog
            open={true}
            onOpenChange={onOpenChange}
            rpc={rpc}
            availableMediaAssets={[]}
            onOpenSettings={onOpenSettings}
          />
        </LocalizationProvider>,
      );

      await waitFor(() => {
        expect(document.querySelector('[data-image-gen-no-route-banner="true"]')).not.toBeNull();
      });

      const openSettingsBtn = document.querySelector('[data-image-gen-open-settings-btn="true"]');
      expect(openSettingsBtn instanceof HTMLButtonElement).toBe(true);
      if (openSettingsBtn instanceof HTMLButtonElement) {
        fireEvent.click(openSettingsBtn);
      }
      expect(onOpenSettings).toHaveBeenCalledTimes(1);
    } finally {
      i18n.dispose();
    }
  });

  it('scopes fetched reference media assets by projectId and passes projectId to imageGen/generate', async () => {
    const i18n = createImageGenTestI18n('zh-CN');
    const projA = parseLayerId('proj-alpha');
    const projB = parseLayerId('proj-beta');
    const generateCalls: unknown[] = [];

    const assetA: MediaAssetSummary = {
      sha256: SHA_1,
      uri: formatCasAssetUri(SHA_1),
      mimeType: 'image/png',
      sizeBytes: 128,
      label: 'Alpha Ref',
      tags: [],
      createdAtMs: 1000,
      projectIds: [projA],
    };
    const assetB: MediaAssetSummary = {
      sha256: SHA_2,
      uri: formatCasAssetUri(SHA_2),
      mimeType: 'image/png',
      sizeBytes: 128,
      label: 'Beta Ref',
      tags: [],
      createdAtMs: 2000,
      projectIds: [projB],
    };

    const generatedOutput: ImageGenGenerateOutput = {
      asset: {
        sha256: SHA_OUT,
        uri: formatCasAssetUri(SHA_OUT),
        mimeType: 'image/png',
        sizeBytes: 512,
        label: 'Generated Alpha',
        tags: ['portrait'],
        createdAtMs: 3000,
        projectIds: [projA],
      },
      routeId: 'google-gemini',
      protocol: 'google-gemini',
      model: 'gemini-2.5-flash-image',
      aspectRatio: '1:1',
      elapsedMs: 400,
    };

    const rpc = createTavernRpcClient({
      call: async (_channel, endpoint, payload) => {
        if (endpoint === 'imageGen/getConfig') {
          return { ok: true, value: makeInitialSnapshot() };
        }
        if (endpoint === 'assets/listMedia') {
          return { ok: true, value: { media: [assetA, assetB] } };
        }
        if (endpoint === 'imageGen/generate') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['imageGen/generate'].request.parse(payload);
          generateCalls.push(parsed);
          return { ok: true, value: generatedOutput };
        }
        return { ok: false, error: { code: 'UNUSED', message: endpoint, details: {} } };
      },
    });

    try {
      render(
        <LocalizationProvider l10n={i18n.l10n}>
          <ImageGenDialog
            open={true}
            onOpenChange={() => undefined}
            rpc={rpc}
            projectId={projA}
            initialPrompt="Lantern portrait"
            defaultTags={['portrait']}
          />
        </LocalizationProvider>,
      );

      await waitFor(() => {
        expect(document.querySelector(`[data-image-gen-ref-chip="${SHA_1}"]`)).not.toBeNull();
      });
      // Asset owned by projB must be filtered out when projectId is projA
      expect(document.querySelector(`[data-image-gen-ref-chip="${SHA_2}"]`)).toBeNull();

      const submitBtn = document.querySelector('[data-image-gen-submit-btn="true"]');
      expect(submitBtn instanceof HTMLButtonElement).toBe(true);
      if (submitBtn instanceof HTMLButtonElement) {
        fireEvent.click(submitBtn);
      }

      await waitFor(() => {
        expect(generateCalls).toHaveLength(1);
      });
      expect(generateCalls[0]).toEqual({
        prompt: 'Lantern portrait',
        aspectRatio: '1:1',
        tags: ['portrait'],
        projectId: projA,
      });
    } finally {
      i18n.dispose();
    }
  });
});
