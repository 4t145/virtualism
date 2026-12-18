import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import CredentialProvider, {
  type CredentialInfo,
  type CredentialKey,
  type CredentialRecord,
  type CredentialRecordEntry,
  type CredentialRecordInfo,
  type CredentialRef,
  type ResolvedCredential,
} from '@deepseek-ai/dsh-credentials';
import {
  VirtualismAssetsService,
  VirtualismDbService,
  VirtualismRpcRouter,
} from '@virtualism/assets';
import {
  AUTO_IMAGE_ROUTE_ID,
  DomainError,
  isPlainObject,
  MAX_IMAGE_GEN_PROMPT_GUIDE_LENGTH,
  parseCasAssetUri,
  parseLayerId,
  VIRTUALISM_RPC_SCHEMAS,
} from '@virtualism/shared';
import { describe, expect, it, vi } from 'vitest';
import * as imageGenPlugin from './index.ts';
import {
  aspectRatioToDashScopeSize,
  BUILTIN_IMAGE_ROUTES,
  DEFAULT_COMFYUI_WORKFLOW_TEMPLATE,
  renderComfyWorkflowGraph,
  VirtualismImageGenService,
} from './index.ts';

// Minimal valid 1x1 transparent PNG bytes (67 bytes) so CasStore magic-byte sniffing accepts it.
const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const TINY_PNG_BYTES = new Uint8Array(Buffer.from(TINY_PNG_BASE64, 'base64'));

function createPngBytesWithTag(tagByte: number): Uint8Array {
  // Append a tiny trailing byte after IEND? Wait: PNG magic sniff checks header 89 50 4E 47 0D 0A 1A 0A.
  // Keep valid 1x1 PNG plus a harmless tEXt-free distinct payload by changing CRC/padding only? Better:
  // CasStore sniffs magic bytes (`89 50 4E 47 0D 0A 1A 0A`), so distinct valid bytes starting with PNG header work cleanly.
  const out = new Uint8Array(TINY_PNG_BYTES.byteLength + 1);
  out.set(TINY_PNG_BYTES, 0);
  out[TINY_PNG_BYTES.byteLength] = tagByte;
  return out;
}

class InMemoryCredentialProvider extends CredentialProvider {
  private readonly secrets = new Map<string, string>();

  constructor(ctx: Context, initial?: Readonly<Record<string, string>>) {
    super(ctx);
    if (initial !== undefined) {
      for (const [k, v] of Object.entries(initial)) {
        this.secrets.set(k, v);
      }
    }
  }

  async resolve(ref: CredentialRef): Promise<ResolvedCredential | undefined> {
    const val = this.secrets.get(String(ref));
    return val !== undefined && val.length > 0 ? { value: val, source: 'memory' } : undefined;
  }

  async describe(ref: CredentialRef): Promise<CredentialInfo> {
    const val = this.secrets.get(String(ref));
    return {
      configured: val !== undefined && val.length > 0,
      ...(val !== undefined && val.length > 0 ? { source: 'memory' } : {}),
      writable: true,
    };
  }

  async set(ref: CredentialRef, value: string): Promise<void> {
    this.secrets.set(String(ref), value);
  }

  async unset(ref: CredentialRef): Promise<void> {
    this.secrets.delete(String(ref));
  }

  async readRecord(_key: CredentialKey): Promise<CredentialRecord | undefined> {
    return undefined;
  }

  async describeRecord(_key: CredentialKey): Promise<CredentialRecordInfo> {
    return { configured: false, writable: false };
  }

  async listRecords(): Promise<readonly CredentialRecordEntry[]> {
    return [];
  }

  async modifyRecord(
    _key: CredentialKey,
    _mutate: (current: CredentialRecord | undefined) => Promise<CredentialRecord | undefined>,
  ): Promise<CredentialRecord | undefined> {
    return undefined;
  }

  async deleteRecord(_key: CredentialKey): Promise<void> {
    // no-op
  }
}

async function withHarness<T>(
  fn: (harness: {
    readonly ctx: Context;
    readonly db: VirtualismDbService;
    readonly rpc: VirtualismRpcRouter;
    readonly assets: VirtualismAssetsService;
    readonly tempDir: string;
  }) => Promise<T>,
): Promise<T> {
  const tempDir = mkdtempSync(join(tmpdir(), 'virtualism-image-gen-test-'));
  const ctx = new Context();
  const db = new VirtualismDbService(ctx, { dbPath: ':memory:' });
  const rpc = new VirtualismRpcRouter(ctx);
  const assets = new VirtualismAssetsService(ctx, { db, rootDir: tempDir });
  try {
    return await fn({ ctx, db, rpc, assets, tempDir });
  } finally {
    await ctx.fiber.dispose();
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function binaryResponse(bytes: Uint8Array, contentType = 'image/png'): Response {
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  copy.set(bytes);
  return new Response(copy, {
    status: 200,
    headers: { 'content-type': contentType },
  });
}

function parseJsonRecord(raw: string): Readonly<Record<string, unknown>> {
  const parsed: unknown = JSON.parse(raw);
  if (!isPlainObject(parsed)) {
    throw new Error('Expected JSON object request body');
  }
  return parsed;
}

describe('@virtualism/image-gen store, credentials, and auto route resolution', () => {
  it('seeds all 6 built-in presets, persists overrides/custom routes in SQLite, and resolves auto priority', async () => {
    await withHarness(async ({ ctx, db, assets }) => {
      const env: Record<string, string | undefined> = {};
      const service = new VirtualismImageGenService(ctx, { db, assets, env });

      // Nothing configured yet -> no effective route
      const emptyCfg = await service.getConfig();
      expect(emptyCfg.defaultRouteId).toBe(AUTO_IMAGE_ROUTE_ID);
      expect(emptyCfg.effectiveRouteId).toBeUndefined();
      expect(emptyCfg.routes.map((r) => r.route.id)).toEqual(BUILTIN_IMAGE_ROUTES.map((r) => r.id));
      expect(emptyCfg.routes.every((r) => r.builtin)).toBe(true);
      // Keyless local routes are credentialConfigured=true but enabled=false -> ready=false
      const sdStatus = emptyCfg.routes.find((r) => r.route.id === 'local-sd-webui');
      expect(sdStatus?.credentialConfigured).toBe(true);
      expect(sdStatus?.ready).toBe(false);

      // Enabling local SD makes auto resolve to local-sd-webui
      const afterLocalEnable = await service.saveRoute({
        id: 'local-sd-webui',
        label: 'Local SD WebUI / Forge',
        protocol: 'sd-webui',
        enabled: true,
        baseUrl: 'http://127.0.0.1:7860',
        model: '',
      });
      expect(afterLocalEnable.effectiveRouteId).toBe('local-sd-webui');

      // Configuring a cloud API key prioritizes the cloud route over keyless local in `auto`
      env['OPENAI_API_KEY'] = 'sk-test-openai';
      const afterCloudKey = await service.getConfig();
      expect(afterCloudKey.effectiveRouteId).toBe('openai-images');

      // Adding a custom route with setAsDefault promotes it and deleting it falls back to 'auto'
      const afterCustom = await service.saveRoute(
        {
          id: 'my-oneapi',
          label: 'My OneAPI',
          protocol: 'openai-images',
          enabled: true,
          baseUrl: 'https://oneapi.example.com/v1',
          model: 'flux-pro',
          apiKeyEnv: 'OPENAI_API_KEY',
        },
        { setAsDefault: true },
      );
      expect(afterCustom.defaultRouteId).toBe('my-oneapi');
      expect(afterCustom.effectiveRouteId).toBe('my-oneapi');
      expect(afterCustom.routes.find((r) => r.route.id === 'my-oneapi')?.builtin).toBe(false);

      const afterDeleteCustom = await service.deleteRoute('my-oneapi');
      expect(afterDeleteCustom.defaultRouteId).toBe(AUTO_IMAGE_ROUTE_ID);
      expect(afterDeleteCustom.routes.find((r) => r.route.id === 'my-oneapi')).toBeUndefined();

      // Deleting a built-in route resets its override back to defaults (local-sd-webui -> enabled: false)
      const afterResetBuiltin = await service.deleteRoute('local-sd-webui');
      expect(
        afterResetBuiltin.routes.find((r) => r.route.id === 'local-sd-webui')?.route.enabled,
      ).toBe(false);

      // Unknown default route throws DomainError
      await expect(service.setDefaultRoute('nonexistent-route')).rejects.toMatchObject({
        code: 'IMAGE_GEN_ROUTE_NOT_FOUND',
      });
    });
  });

  it('persists, round-trips, updates, and clears multi-kilobyte Markdown promptGuide strings in SQLite', async () => {
    await withHarness(async ({ ctx, db, assets }) => {
      const service = new VirtualismImageGenService(ctx, { db, assets, env: {} });

      const largeMarkdownGuide = [
        '# Model Prompt Writing Guide',
        '',
        '## Layout & Subject Ordering',
        ...Array.from(
          { length: 180 },
          (_, idx) =>
            `- Rule ${idx + 1}: Specify camera framing, lighting cues, and concise scene tags (<tag_${idx + 1}> & palette).`,
        ),
      ].join('\n');
      expect(largeMarkdownGuide.length).toBeGreaterThan(12_000);

      // 1. Save custom route with multi-kilobyte Markdown promptGuide (with surrounding whitespace)
      const afterCreate = await service.saveRoute({
        id: 'guided-local-model',
        label: 'Guided Local Model',
        protocol: 'comfyui',
        enabled: true,
        baseUrl: 'http://127.0.0.1:8188',
        model: 'guided-checkpoint.safetensors',
        promptGuide: `\n  ${largeMarkdownGuide}\n  `,
      });
      const createdRoute = afterCreate.routes.find((r) => r.route.id === 'guided-local-model');
      expect(createdRoute?.route.promptGuide).toBe(largeMarkdownGuide);

      // Verify SQLite round-trip via fresh getConfig & direct store lookup
      const fetched = await service.getConfig();
      const fetchedRoute = fetched.routes.find((r) => r.route.id === 'guided-local-model');
      expect(fetchedRoute?.route.promptGuide).toBe(largeMarkdownGuide);
      expect(service.store.getRoute('guided-local-model')?.route.promptGuide).toBe(
        largeMarkdownGuide,
      );

      // 2. Update promptGuide to a revised specification
      const updatedGuide = '# Revised Specification\n\n- Open with medium and lighting style.';
      const afterUpdate = await service.saveRoute({
        id: 'guided-local-model',
        label: 'Guided Local Model',
        protocol: 'comfyui',
        enabled: true,
        baseUrl: 'http://127.0.0.1:8188',
        model: 'guided-checkpoint.safetensors',
        promptGuide: updatedGuide,
      });
      expect(
        afterUpdate.routes.find((r) => r.route.id === 'guided-local-model')?.route.promptGuide,
      ).toBe(updatedGuide);

      // 3. Clear promptGuide by omitting it (promptGuide: undefined)
      const afterClear = await service.saveRoute({
        id: 'guided-local-model',
        label: 'Guided Local Model',
        protocol: 'comfyui',
        enabled: true,
        baseUrl: 'http://127.0.0.1:8188',
        model: 'guided-checkpoint.safetensors',
      });
      const clearedRoute = afterClear.routes.find((r) => r.route.id === 'guided-local-model');
      expect(clearedRoute?.route.promptGuide).toBeUndefined();
      expect(Object.hasOwn(clearedRoute?.route ?? {}, 'promptGuide')).toBe(false);

      // 4. Clearing with whitespace-only string also omits promptGuide cleanly
      const afterWhitespace = await service.saveRoute({
        id: 'guided-local-model',
        label: 'Guided Local Model',
        protocol: 'comfyui',
        enabled: true,
        baseUrl: 'http://127.0.0.1:8188',
        model: 'guided-checkpoint.safetensors',
        promptGuide: '   \n\t  ',
      });
      const whitespaceRoute = afterWhitespace.routes.find(
        (r) => r.route.id === 'guided-local-model',
      );
      expect(whitespaceRoute?.route.promptGuide).toBeUndefined();
      expect(Object.hasOwn(whitespaceRoute?.route ?? {}, 'promptGuide')).toBe(false);

      // 5. Oversized promptGuide is rejected with INVALID_IMAGE_ROUTE
      await expect(
        service.saveRoute({
          id: 'guided-local-model',
          label: 'Guided Local Model',
          protocol: 'comfyui',
          enabled: true,
          baseUrl: 'http://127.0.0.1:8188',
          model: 'guided-checkpoint.safetensors',
          promptGuide: 'a'.repeat(MAX_IMAGE_GEN_PROMPT_GUIDE_LENGTH + 1),
        }),
      ).rejects.toMatchObject({ code: 'INVALID_IMAGE_ROUTE' });
    });
  });

  it('integrates live with DSH CredentialProvider on ctx.credentials', async () => {
    await withHarness(async ({ ctx, db, assets }) => {
      new InMemoryCredentialProvider(ctx, { GEMINI_API_KEY: '  AIza-dsh-vault-key  ' });
      const seenHeaders: string[] = [];

      const service = new VirtualismImageGenService(ctx, {
        db,
        assets,
        fetchImpl: async (_input, init) => {
          const headers = new Headers(init?.headers);
          seenHeaders.push(headers.get('x-goog-api-key') ?? '');
          return jsonResponse({
            candidates: [
              {
                content: {
                  parts: [
                    { inlineData: { mimeType: 'image/png', data: TINY_PNG_BASE64 } },
                    { text: 'Glowing lantern scene' },
                  ],
                },
              },
            ],
          });
        },
      });

      const cfg = await service.getConfig();
      expect(cfg.effectiveRouteId).toBe('google-gemini');

      const generated = await service.generate({ prompt: 'A glowing brass lantern' });
      expect(seenHeaders).toEqual(['AIza-dsh-vault-key']);
      expect(generated.routeId).toBe('google-gemini');
      expect(generated.revisedPrompt).toBe('Glowing lantern scene');
      expect(generated.asset.mimeType).toBe('image/png');
    });
  });
});

describe('@virtualism/image-gen all 5 protocol adapters + CAS + cancellation', () => {
  it('Family 1 (openai-images): handles /images/generations (b64 & URL) and /images/edits with CAS reference', async () => {
    await withHarness(async ({ ctx, db, assets }) => {
      const uploadedRef = await assets.uploadMediaAsset({
        label: 'char-ref.png',
        bytes: createPngBytesWithTag(1),
      });

      const requests: Array<{
        readonly url: string;
        readonly auth: string | null;
        readonly isFormData: boolean;
        readonly jsonBody?: Readonly<Record<string, unknown>>;
      }> = [];

      const fetchImpl: typeof fetch = async (input, init) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url === 'https://cdn.siliconflow.example/generated.png') {
          return binaryResponse(createPngBytesWithTag(2), 'image/png');
        }
        const headers = new Headers(init?.headers);
        const isFormData = init?.body instanceof FormData;
        const jsonBody = typeof init?.body === 'string' ? parseJsonRecord(init.body) : undefined;
        requests.push({
          url,
          auth: headers.get('authorization'),
          isFormData,
          ...(jsonBody !== undefined ? { jsonBody } : {}),
        });

        if (url.includes('siliconflow.cn')) {
          return jsonResponse({
            images: [{ url: 'https://cdn.siliconflow.example/generated.png' }],
          });
        }
        return jsonResponse({
          data: [
            {
              b64_json: TINY_PNG_BASE64,
              revised_prompt: 'Refined painterly harbor',
            },
          ],
        });
      };

      const service = new VirtualismImageGenService(ctx, {
        db,
        assets,
        fetchImpl,
        env: {
          OPENAI_API_KEY: 'sk-openai-1',
          SILICONFLOW_API_KEY: 'sk-sf-1',
        },
      });

      // 1a. OpenAI gpt-image-1 /images/generations
      const out1 = await service.generate({
        prompt: 'Misty harbor at twilight',
        aspectRatio: '16:9',
        routeId: 'openai-images',
      });
      expect(out1.routeId).toBe('openai-images');
      expect(out1.protocol).toBe('openai-images');
      expect(out1.revisedPrompt).toBe('Refined painterly harbor');
      expect(out1.asset.tags).toContain('ai-generated');
      expect(out1.asset.tags).toContain('openai-images');
      expect(requests[0]?.url).toBe('https://api.openai.com/v1/images/generations');
      expect(requests[0]?.auth).toBe('Bearer sk-openai-1');
      expect(requests[0]?.jsonBody?.['size']).toBe('1536x1024');
      expect(Object.hasOwn(requests[0]?.jsonBody ?? {}, 'response_format')).toBe(false);

      // 1b. OpenAI /images/edits multipart FormData when referenceAssets is provided
      const out2 = await service.generate({
        prompt: 'Same character in rain',
        aspectRatio: '3:4',
        referenceAssets: [uploadedRef.asset.uri],
        routeId: 'openai-images',
      });
      expect(out2.asset.mimeType).toBe('image/png');
      expect(requests[1]?.url).toBe('https://api.openai.com/v1/images/edits');
      expect(requests[1]?.isFormData).toBe(true);

      // 1c. SiliconFlow URL response + negative_prompt + seed + 64-aligned size
      const out3 = await service.generate({
        prompt: 'Bamboo courtyard',
        negativePrompt: 'watermark',
        aspectRatio: '4:3',
        seed: 777,
        routeId: 'siliconflow-images',
      });
      expect(requests[2]?.url).toBe('https://api.siliconflow.cn/v1/images/generations');
      expect(requests[2]?.jsonBody?.['size']).toBe('1152x896');
      expect(requests[2]?.jsonBody?.['negative_prompt']).toBe('watermark');
      expect(requests[2]?.jsonBody?.['seed']).toBe(777);
      const storedCas = await assets.readCasAsset(out3.asset.sha256);
      expect(storedCas?.bytes).toEqual(createPngBytesWithTag(2));
    });
  });

  it('Family 2 (google-gemini): sends reference inlineData + imageConfig and rejects text-only output', async () => {
    await withHarness(async ({ ctx, db, assets }) => {
      const ref = await assets.uploadMediaAsset({
        label: 'style-ref.png',
        bytes: createPngBytesWithTag(3),
      });

      let capturedBody: Readonly<Record<string, unknown>> | undefined;
      let returnEmpty = false;

      const service = new VirtualismImageGenService(ctx, {
        db,
        assets,
        env: { GEMINI_API_KEY: 'gm-secret' },
        fetchImpl: async (input, init) => {
          const url =
            typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
          expect(url).toBe(
            'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent',
          );
          expect(new Headers(init?.headers).get('x-goog-api-key')).toBe('gm-secret');
          capturedBody = parseJsonRecord(String(init?.body));
          if (returnEmpty) {
            return jsonResponse({
              candidates: [
                {
                  finishReason: 'SAFETY',
                  content: { parts: [{ text: 'Cannot comply' }] },
                },
              ],
            });
          }
          return jsonResponse({
            candidates: [
              {
                content: {
                  parts: [
                    { text: 'Ink-wash pavilion' },
                    { inline_data: { mime_type: 'image/png', data: TINY_PNG_BASE64 } },
                  ],
                },
              },
            ],
          });
        },
      });

      const out = await service.generate({
        prompt: 'Pavilion in autumn mist',
        aspectRatio: '9:16',
        referenceAssets: [ref.asset.uri],
        routeId: 'google-gemini',
      });
      expect(out.aspectRatio).toBe('9:16');
      expect(out.revisedPrompt).toBe('Ink-wash pavilion');

      const contents = capturedBody?.['contents'];
      expect(Array.isArray(contents)).toBe(true);
      const firstContent = Array.isArray(contents) ? contents[0] : undefined;
      expect(isPlainObject(firstContent)).toBe(true);
      const parts =
        isPlainObject(firstContent) && Array.isArray(firstContent['parts'])
          ? firstContent['parts']
          : [];
      expect(parts).toHaveLength(2);
      expect(isPlainObject(parts[0]) && isPlainObject(parts[0]['inlineData'])).toBe(true);
      const genConfig = capturedBody?.['generationConfig'];
      expect(isPlainObject(genConfig) && genConfig['imageConfig']).toEqual({ aspectRatio: '9:16' });

      // Text-only / safety block throws IMAGE_GEN_EMPTY_OUTPUT
      returnEmpty = true;
      await expect(
        service.generate({ prompt: 'Blocked prompt', routeId: 'google-gemini' }),
      ).rejects.toMatchObject({ code: 'IMAGE_GEN_EMPTY_OUTPUT' });
    });
  });

  it('Family 3 (dashscope-async): submits async task, polls until SUCCEEDED, surfaces FAILED, and honors AbortSignal', async () => {
    expect(aspectRatioToDashScopeSize('1:1')).toBe('1024*1024');
    expect(aspectRatioToDashScopeSize('3:4')).toBe('768*1024');
    expect(aspectRatioToDashScopeSize('4:3')).toBe('1024*768');
    expect(aspectRatioToDashScopeSize('16:9')).toBe('1280*720');
    expect(aspectRatioToDashScopeSize('9:16')).toBe('720*1280');

    await withHarness(async ({ ctx, db, assets }) => {
      const ref = await assets.uploadMediaAsset({
        label: 'wanx-ref.png',
        bytes: createPngBytesWithTag(4),
      });

      let pollCount = 0;
      let mode: 'succeed' | 'fail' | 'hang' = 'succeed';
      let capturedSubmitBody: Readonly<Record<string, unknown>> | undefined;

      const service = new VirtualismImageGenService(ctx, {
        db,
        assets,
        env: { DASHSCOPE_API_KEY: 'sk-dash-1' },
        pollIntervalMs: 5,
        fetchImpl: async (input, init) => {
          const url =
            typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
          if (url.endsWith('/api/v1/services/aigc/text2image/image-synthesis')) {
            expect(new Headers(init?.headers).get('x-dashscope-async')).toBe('enable');
            capturedSubmitBody = parseJsonRecord(String(init?.body));
            pollCount = 0;
            return jsonResponse({ output: { task_id: 'task-abc-123' } });
          }
          if (url.endsWith('/api/v1/tasks/task-abc-123')) {
            pollCount += 1;
            if (mode === 'fail') {
              return jsonResponse({
                output: {
                  task_status: 'FAILED',
                  code: 'DataInspectionFailed',
                  message: 'Prompt rejected by moderation',
                },
              });
            }
            if (mode === 'hang' || pollCount < 2) {
              return jsonResponse({ output: { task_status: 'RUNNING' } });
            }
            return jsonResponse({
              output: {
                task_status: 'SUCCEEDED',
                results: [
                  {
                    url: 'https://oss.dashscope.example/result.png',
                    actual_prompt: 'Expanded Tang dynasty street',
                  },
                ],
              },
            });
          }
          if (url === 'https://oss.dashscope.example/result.png') {
            return binaryResponse(createPngBytesWithTag(5), 'image/png');
          }
          return new Response('Not found', { status: 404 });
        },
      });

      const out = await service.generate({
        prompt: 'Tang dynasty lantern market',
        aspectRatio: '16:9',
        referenceAssets: [ref.asset.uri],
        routeId: 'dashscope-wanx',
      });
      expect(pollCount).toBe(2);
      expect(out.revisedPrompt).toBe('Expanded Tang dynasty street');
      const inputObj = capturedSubmitBody?.['input'];
      expect(isPlainObject(inputObj) && typeof inputObj['ref_img'] === 'string').toBe(true);
      expect(
        isPlainObject(capturedSubmitBody?.['parameters']) &&
          capturedSubmitBody['parameters']['size'],
      ).toBe('1280*720');

      mode = 'fail';
      await expect(
        service.generate({ prompt: 'Bad prompt', routeId: 'dashscope-wanx' }),
      ).rejects.toMatchObject({
        code: 'IMAGE_GEN_TASK_FAILED',
      });

      // Cooperative AbortSignal cancellation during polling sleep
      mode = 'hang';
      const ac = new AbortController();
      setTimeout(() => ac.abort(new DOMException('Cancelled by user', 'AbortError')), 20);
      await expect(
        service.generate({ prompt: 'Slow task', routeId: 'dashscope-wanx' }, ac.signal),
      ).rejects.toThrow();
    });
  });

  it('Family 4a (sd-webui): supports keyless local txt2img & img2img with data-URI base64 stripping', async () => {
    await withHarness(async ({ ctx, db, assets }) => {
      const ref = await assets.uploadMediaAsset({
        label: 'sd-ref.png',
        bytes: createPngBytesWithTag(6),
      });
      const calls: Array<{
        readonly url: string;
        readonly body: Readonly<Record<string, unknown>>;
      }> = [];

      const service = new VirtualismImageGenService(ctx, {
        db,
        assets,
        fetchImpl: async (input, init) => {
          const url =
            typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
          calls.push({
            url,
            body: parseJsonRecord(String(init?.body)),
          });
          return jsonResponse({
            images: [`data:image/png;base64,${TINY_PNG_BASE64}`],
          });
        },
      });

      await service.saveRoute({
        id: 'local-sd-webui',
        label: 'Local SD WebUI',
        protocol: 'sd-webui',
        enabled: true,
        baseUrl: 'http://127.0.0.1:7860',
        model: 'animagine-xl.safetensors',
        extraParams: { steps: 30, cfgScale: 6.5 },
      });

      // txt2img
      const out1 = await service.generate({
        prompt: 'Cyberpunk alley',
        negativePrompt: 'lowres',
        aspectRatio: '3:4',
        seed: 123,
        routeId: 'local-sd-webui',
      });
      expect(out1.asset.mimeType).toBe('image/png');
      expect(calls[0]?.url).toBe('http://127.0.0.1:7860/sdapi/v1/txt2img');
      expect(calls[0]?.body['width']).toBe(896);
      expect(calls[0]?.body['height']).toBe(1152);
      expect(calls[0]?.body['steps']).toBe(30);
      expect(calls[0]?.body['override_settings']).toEqual({
        sd_model_checkpoint: 'animagine-xl.safetensors',
      });

      // img2img
      await service.generate({
        prompt: 'Cyberpunk alley at dawn',
        referenceAssets: [ref.asset.uri],
        routeId: 'local-sd-webui',
      });
      expect(calls[1]?.url).toBe('http://127.0.0.1:7860/sdapi/v1/img2img');
      expect(Array.isArray(calls[1]?.body['init_images'])).toBe(true);
      expect(calls[1]?.body['denoising_strength']).toBe(0.65);
    });
  });

  it('Family 4b (comfyui): safely substitutes workflow JSON AST, uploads reference, polls /history, and fetches /view', async () => {
    const graph = renderComfyWorkflowGraph(DEFAULT_COMFYUI_WORKFLOW_TEMPLATE, {
      prompt: 'Line 1 "quoted"\nLine 2 \\ backslash',
      negativePrompt: 'blurry "artifact"',
      width: 1344,
      height: 768,
      seed: 9988,
      model: 'flux.safetensors',
      referenceImage: 'uploaded.png',
    });
    const node3 = graph['3'];
    const node5 = graph['5'];
    const node6 = graph['6'];
    expect(isPlainObject(node3) && isPlainObject(node3['inputs']) && node3['inputs']['seed']).toBe(
      9988,
    );
    expect(isPlainObject(node5) && isPlainObject(node5['inputs']) && node5['inputs']['width']).toBe(
      1344,
    );
    expect(
      isPlainObject(node5) && isPlainObject(node5['inputs']) && node5['inputs']['height'],
    ).toBe(768);
    expect(isPlainObject(node6) && isPlainObject(node6['inputs']) && node6['inputs']['text']).toBe(
      'Line 1 "quoted"\nLine 2 \\ backslash',
    );

    await withHarness(async ({ ctx, db, assets }) => {
      const ref = await assets.uploadMediaAsset({
        label: 'comfy-ref.png',
        bytes: createPngBytesWithTag(7),
      });

      let uploadedRef = false;
      let submittedWorkflow: Readonly<Record<string, unknown>> | undefined;
      let historyPolls = 0;

      const service = new VirtualismImageGenService(ctx, {
        db,
        assets,
        pollIntervalMs: 5,
        fetchImpl: async (input, init) => {
          const url =
            typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
          if (url === 'http://127.0.0.1:8188/upload/image') {
            expect(init?.body instanceof FormData).toBe(true);
            uploadedRef = true;
            return jsonResponse({ name: 'virtualism-ref.png', subfolder: 'refs' });
          }
          if (url === 'http://127.0.0.1:8188/prompt') {
            const parsed = parseJsonRecord(String(init?.body));
            submittedWorkflow = isPlainObject(parsed['prompt']) ? parsed['prompt'] : undefined;
            return jsonResponse({ prompt_id: 'comfy-job-1' });
          }
          if (url === 'http://127.0.0.1:8188/history/comfy-job-1') {
            historyPolls += 1;
            if (historyPolls === 1) {
              return jsonResponse({});
            }
            return jsonResponse({
              'comfy-job-1': {
                outputs: {
                  '9': {
                    images: [{ filename: 'Virtualism_00001_.png', subfolder: '', type: 'output' }],
                  },
                },
              },
            });
          }
          if (url.startsWith('http://127.0.0.1:8188/view?')) {
            expect(url).toContain('filename=Virtualism_00001_.png');
            return binaryResponse(createPngBytesWithTag(8), 'image/png');
          }
          return new Response('Not Found', { status: 404 });
        },
      });

      const customTemplate = JSON.stringify({
        '1': { class_type: 'LoadImage', inputs: { image: '{{reference_image}}' } },
        '2': { class_type: 'Text', inputs: { text: 'Masterpiece: {{prompt}}', w: '{{width}}' } },
      });

      await service.saveRoute({
        id: 'local-comfyui',
        label: 'Local ComfyUI',
        protocol: 'comfyui',
        enabled: true,
        baseUrl: 'http://127.0.0.1:8188',
        model: 'sdxl.safetensors',
        workflowTemplateJson: customTemplate,
      });

      const out = await service.generate({
        prompt: 'Moonlit bamboo',
        aspectRatio: '16:9',
        referenceAssets: [ref.asset.uri],
        routeId: 'local-comfyui',
      });

      expect(uploadedRef).toBe(true);
      expect(historyPolls).toBe(2);
      const node1 = submittedWorkflow?.['1'];
      expect(
        isPlainObject(node1) && isPlainObject(node1['inputs']) && node1['inputs']['image'],
      ).toBe('refs/virtualism-ref.png');
      const node2 = submittedWorkflow?.['2'];
      expect(isPlainObject(node2) && isPlainObject(node2['inputs']) && node2['inputs']['w']).toBe(
        1344,
      );
      expect(out.asset.tags).toContain('comfyui');
      const readBack = await assets.readCasAsset(out.asset.sha256);
      expect(readBack?.bytes).toEqual(createPngBytesWithTag(8));
    });
  });

  it('Family 4b (comfyui): dispatches single route across 0..4 references via referenceWorkflowTemplateJson and prunes unused LoadImage slots', async () => {
    await withHarness(async ({ ctx, db, assets }) => {
      const refA = await assets.uploadMediaAsset({
        label: 'actor-a.png',
        bytes: createPngBytesWithTag(21),
      });
      const refB = await assets.uploadMediaAsset({
        label: 'actor-b.png',
        bytes: createPngBytesWithTag(22),
      });

      let uploadCounter = 0;
      const submittedGraphs: Array<Readonly<Record<string, unknown>>> = [];

      const service = new VirtualismImageGenService(ctx, {
        db,
        assets,
        pollIntervalMs: 5,
        fetchImpl: async (input, init) => {
          const url =
            typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
          if (url === 'http://127.0.0.1:8188/upload/image') {
            uploadCounter += 1;
            return jsonResponse({ name: `char-${uploadCounter}.png`, subfolder: 'cast' });
          }
          if (url === 'http://127.0.0.1:8188/prompt') {
            const parsed = parseJsonRecord(String(init?.body));
            if (isPlainObject(parsed['prompt'])) {
              submittedGraphs.push(parsed['prompt']);
            }
            return jsonResponse({ prompt_id: 'comfy-multi-ref' });
          }
          if (url === 'http://127.0.0.1:8188/history/comfy-multi-ref') {
            return jsonResponse({
              'comfy-multi-ref': {
                outputs: {
                  '9': {
                    images: [{ filename: 'MultiRef_01.png', subfolder: '', type: 'output' }],
                  },
                },
              },
            });
          }
          if (url.startsWith('http://127.0.0.1:8188/view?')) {
            return binaryResponse(createPngBytesWithTag(23), 'image/png');
          }
          return new Response('Not Found', { status: 404 });
        },
      });

      const t2iTemplate = JSON.stringify({
        '1': {
          class_type: 'EmptyFlux2LatentImage',
          inputs: { width: '{{width}}', height: '{{height}}' },
        },
        '9': {
          class_type: 'SaveImage',
          inputs: { filename_prefix: 'T2I', prompt_text: '{{prompt}}' },
        },
      });
      const multiRefTemplate = JSON.stringify({
        '101': { class_type: 'LoadImage', inputs: { image: '{{reference_image_1}}' } },
        '201': {
          class_type: 'ImageScaleToTotalPixels',
          inputs: { image: ['101', 0], megapixels: 1 },
        },
        '102': { class_type: 'LoadImage', inputs: { image: '{{reference_image_2}}' } },
        '202': {
          class_type: 'ImageScaleToTotalPixels',
          inputs: { image: ['102', 0], megapixels: 1 },
        },
        '103': { class_type: 'LoadImage', inputs: { image: '{{reference_image_3}}' } },
        '203': {
          class_type: 'ImageScaleToTotalPixels',
          inputs: { image: ['103', 0], megapixels: 1 },
        },
        '39': {
          class_type: 'TextEncodeMOSSImageEdit',
          inputs: {
            prompt: '{{prompt}}',
            'images.image_0': ['201', 0],
            'images.image_1': ['202', 0],
            'images.image_2': ['203', 0],
          },
        },
        '9': {
          class_type: 'SaveImage',
          inputs: { filename_prefix: 'MultiRef', images: ['39', 0] },
        },
      });

      await service.saveRoute({
        id: 'local-comfyui',
        label: 'Unified Multimodal ComfyUI',
        protocol: 'comfyui',
        enabled: true,
        baseUrl: 'http://127.0.0.1:8188',
        model: 'moss_image_sft_bf16.safetensors',
        workflowTemplateJson: t2iTemplate,
        referenceWorkflowTemplateJson: multiRefTemplate,
      });

      // 1. 0 reference assets -> uses workflowTemplateJson (T2I)
      await service.generate({
        prompt: 'Empty misty street',
        routeId: 'local-comfyui',
      });
      expect(uploadCounter).toBe(0);
      expect(Object.hasOwn(submittedGraphs[0] ?? {}, '1')).toBe(true);
      expect(Object.hasOwn(submittedGraphs[0] ?? {}, '39')).toBe(false);

      // 2. 2 reference assets -> switches to referenceWorkflowTemplateJson, uploads both, and prunes slot 3 ('103' & '203')!
      await service.generate({
        prompt: 'Two characters facing each other under lanterns',
        referenceAssets: [refA.asset.uri, refB.asset.uri],
        routeId: 'local-comfyui',
      });
      expect(uploadCounter).toBe(2);
      const refGraph = submittedGraphs[1] ?? {};
      expect(Object.hasOwn(refGraph, '101')).toBe(true);
      expect(Object.hasOwn(refGraph, '201')).toBe(true);
      expect(Object.hasOwn(refGraph, '102')).toBe(true);
      expect(Object.hasOwn(refGraph, '202')).toBe(true);
      expect(Object.hasOwn(refGraph, '103')).toBe(false);
      expect(Object.hasOwn(refGraph, '203')).toBe(false);
      const encodeNode = refGraph['39'];
      expect(isPlainObject(encodeNode) && isPlainObject(encodeNode['inputs'])).toBe(true);
      if (isPlainObject(encodeNode) && isPlainObject(encodeNode['inputs'])) {
        expect(encodeNode['inputs']['images.image_0']).toEqual(['201', 0]);
        expect(encodeNode['inputs']['images.image_1']).toEqual(['202', 0]);
        expect(Object.hasOwn(encodeNode['inputs'], 'images.image_2')).toBe(false);
      }
    });
  });

  it('Family 4b (comfyui) & Family 3 (dashscope-async): omit default poll timeout, honor AbortSignal, and enforce opt-in positive pollTimeoutMs', async () => {
    let simulatedNow = 1_700_000_000_000;
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => simulatedNow);

    try {
      let comfyPolls = 0;
      let comfyMode: 'long-succeed' | 'never-finish' = 'long-succeed';
      let clockStepMs = 60_000;
      let abortAfterPolls: {
        readonly count: number;
        readonly controller: AbortController;
      } | null = null;

      const comfyFetch: typeof fetch = async (input) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url === 'http://127.0.0.1:8188/prompt') {
          comfyPolls = 0;
          return jsonResponse({ prompt_id: 'comfy-long-job' });
        }
        if (url === 'http://127.0.0.1:8188/history/comfy-long-job') {
          comfyPolls += 1;
          simulatedNow += clockStepMs;
          if (abortAfterPolls !== null && comfyPolls >= abortAfterPolls.count) {
            abortAfterPolls.controller.abort(new DOMException('Stopped by user', 'AbortError'));
          }
          if (comfyMode === 'long-succeed' && comfyPolls >= 12) {
            return jsonResponse({
              'comfy-long-job': {
                outputs: {
                  '9': {
                    images: [{ filename: 'LongJob_00001_.png', subfolder: '', type: 'output' }],
                  },
                },
              },
            });
          }
          return jsonResponse({});
        }
        if (url.startsWith('http://127.0.0.1:8188/view?')) {
          return binaryResponse(createPngBytesWithTag(31), 'image/png');
        }
        return new Response('Not Found', { status: 404 });
      };

      await withHarness(async ({ ctx, db, assets }) => {
        const unboundedService = new VirtualismImageGenService(ctx, {
          db,
          assets,
          pollIntervalMs: 1,
          fetchImpl: comfyFetch,
        });

        await unboundedService.saveRoute({
          id: 'local-comfyui',
          label: 'Local ComfyUI',
          protocol: 'comfyui',
          enabled: true,
          baseUrl: 'http://127.0.0.1:8188',
          model: 'moss_image_sft_bf16.safetensors',
        });

        // (a1) Without pollTimeoutMs, ComfyUI polls across 12 minutes of simulated wall-clock time cleanly
        const longResult = await unboundedService.generate({
          prompt: 'Heavy 28-step local workflow',
          routeId: 'local-comfyui',
        });
        expect(comfyPolls).toBe(12);
        expect(longResult.asset.mimeType).toBe('image/png');

        // (a2) Non-positive route extraParams.pollTimeoutMs (0) also keeps polling unbounded
        await unboundedService.saveRoute({
          id: 'local-comfyui',
          label: 'Local ComfyUI',
          protocol: 'comfyui',
          enabled: true,
          baseUrl: 'http://127.0.0.1:8188',
          model: 'moss_image_sft_bf16.safetensors',
          extraParams: { pollTimeoutMs: 0 },
        });
        await unboundedService.generate({
          prompt: 'Explicitly disabled timeout workflow',
          routeId: 'local-comfyui',
        });
        expect(comfyPolls).toBe(12);

        // (a3) Without pollTimeoutMs, cooperative AbortSignal still cancels immediately
        comfyMode = 'never-finish';
        const abortController = new AbortController();
        abortAfterPolls = { count: 10, controller: abortController };
        let caughtAbort: unknown;
        try {
          await unboundedService.generate(
            { prompt: 'User stops long queue wait', routeId: 'local-comfyui' },
            abortController.signal,
          );
        } catch (err) {
          caughtAbort = err;
        }
        expect(comfyPolls).toBe(10);
        expect(caughtAbort).toBeInstanceOf(DOMException);
        if (caughtAbort instanceof DOMException) {
          expect(caughtAbort.name).toBe('AbortError');
        }
        abortAfterPolls = null;

        // (b2) Opt-in positive pollTimeoutMs via route.extraParams.pollTimeoutMs fires IMAGE_GEN_TIMEOUT deterministically
        clockStepMs = 60;
        await unboundedService.saveRoute({
          id: 'local-comfyui',
          label: 'Local ComfyUI',
          protocol: 'comfyui',
          enabled: true,
          baseUrl: 'http://127.0.0.1:8188',
          model: 'moss_image_sft_bf16.safetensors',
          extraParams: { pollTimeoutMs: 100 },
        });
        await expect(
          unboundedService.generate({
            prompt: 'Bounded via route extraParams',
            routeId: 'local-comfyui',
          }),
        ).rejects.toSatisfy(
          (err: unknown) => err instanceof DomainError && err.code === 'IMAGE_GEN_TIMEOUT',
        );
        expect(comfyPolls).toBe(2);
      });

      // (b1) Opt-in positive pollTimeoutMs via service options fires IMAGE_GEN_TIMEOUT deterministically
      await withHarness(async ({ ctx, db, assets }) => {
        clockStepMs = 60;
        const timedService = new VirtualismImageGenService(ctx, {
          db,
          assets,
          pollIntervalMs: 1,
          pollTimeoutMs: 100,
          fetchImpl: comfyFetch,
        });
        await timedService.saveRoute({
          id: 'local-comfyui',
          label: 'Local ComfyUI',
          protocol: 'comfyui',
          enabled: true,
          baseUrl: 'http://127.0.0.1:8188',
          model: 'moss_image_sft_bf16.safetensors',
        });
        await expect(
          timedService.generate({
            prompt: 'Bounded via service options',
            routeId: 'local-comfyui',
          }),
        ).rejects.toSatisfy(
          (err: unknown) => err instanceof DomainError && err.code === 'IMAGE_GEN_TIMEOUT',
        );
        expect(comfyPolls).toBe(2);
      });

      // (c) DashScope async shares the same default-unbounded + opt-in positive pollTimeoutMs contract
      await withHarness(async ({ ctx, db, assets }) => {
        let dashPolls = 0;
        let dashMode: 'long-succeed' | 'never-finish' = 'long-succeed';
        const dashService = new VirtualismImageGenService(ctx, {
          db,
          assets,
          env: { DASHSCOPE_API_KEY: 'sk-dash-timeout-test' },
          pollIntervalMs: 1,
          fetchImpl: async (input) => {
            const url =
              typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
            if (url.endsWith('/api/v1/services/aigc/text2image/image-synthesis')) {
              dashPolls = 0;
              return jsonResponse({ output: { task_id: 'dash-long-job' } });
            }
            if (url.endsWith('/api/v1/tasks/dash-long-job')) {
              dashPolls += 1;
              simulatedNow += clockStepMs;
              if (dashMode === 'long-succeed' && dashPolls >= 10) {
                return jsonResponse({
                  output: {
                    task_status: 'SUCCEEDED',
                    results: [{ url: 'https://oss.dashscope.example/long-result.png' }],
                  },
                });
              }
              return jsonResponse({ output: { task_status: 'RUNNING' } });
            }
            if (url === 'https://oss.dashscope.example/long-result.png') {
              return binaryResponse(createPngBytesWithTag(32), 'image/png');
            }
            return new Response('Not Found', { status: 404 });
          },
        });

        clockStepMs = 60_000;
        const dashLongOut = await dashService.generate({
          prompt: 'Queued DashScope job',
          routeId: 'dashscope-wanx',
        });
        expect(dashPolls).toBe(10);
        expect(dashLongOut.asset.mimeType).toBe('image/png');

        dashMode = 'never-finish';
        clockStepMs = 60;
        await dashService.saveRoute({
          id: 'dashscope-wanx',
          label: 'Alibaba DashScope Wanx',
          protocol: 'dashscope-async',
          enabled: true,
          baseUrl: 'https://dashscope.aliyuncs.com',
          model: 'wanx2.1-t2i-turbo',
          apiKeyEnv: 'DASHSCOPE_API_KEY',
          extraParams: { pollTimeoutMs: 100 },
        });
        await expect(
          dashService.generate({
            prompt: 'Timed DashScope job',
            routeId: 'dashscope-wanx',
          }),
        ).rejects.toSatisfy(
          (err: unknown) => err instanceof DomainError && err.code === 'IMAGE_GEN_TIMEOUT',
        );
        expect(dashPolls).toBe(2);
      });
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('rejects missing CAS reference assets and supports reversible Cordis plugin + RPC + custom adapter lifecycle', async () => {
    await withHarness(async ({ ctx, rpc, assets }) => {
      const fork = ctx.plugin(imageGenPlugin);
      await fork.await();

      const endpoints = rpc.listEndpoints();
      expect(endpoints).toContain('imageGen/getConfig');
      expect(endpoints).toContain('imageGen/saveRoute');
      expect(endpoints).toContain('imageGen/deleteRoute');
      expect(endpoints).toContain('imageGen/setDefaultRoute');
      expect(endpoints).toContain('imageGen/generate');

      const signal = new AbortController().signal;
      const cfg = VIRTUALISM_RPC_SCHEMAS['imageGen/getConfig'].response.parse(
        await rpc.dispatch('imageGen/getConfig', {}, signal),
      );
      expect(cfg.defaultRouteId).toBe(AUTO_IMAGE_ROUTE_ID);

      // Register reversible mock adapter override on the live service
      const liveService = ctx.get('virtualismImageGen');
      expect(liveService).toBeInstanceOf(VirtualismImageGenService);
      if (!(liveService instanceof VirtualismImageGenService)) {
        return;
      }
      const unregisterAdapter = liveService.registerAdapter({
        protocol: 'sd-webui',
        async generate() {
          return { bytes: createPngBytesWithTag(9), mimeType: 'image/png' };
        },
      });

      await rpc.dispatch(
        'imageGen/saveRoute',
        {
          route: {
            id: 'local-sd-webui',
            label: 'Local SD',
            protocol: 'sd-webui',
            enabled: true,
            baseUrl: 'http://127.0.0.1:7860',
            model: '',
          },
          setAsDefault: true,
        },
        signal,
      );

      // Missing CAS reference throws REFERENCE_ASSET_NOT_FOUND
      const missingUri = parseCasAssetUri(`cas://sha256/${'f'.repeat(64)}`);
      await expect(
        liveService.generate({
          prompt: 'With missing ref',
          referenceAssets: [missingUri],
        }),
      ).rejects.toSatisfy(
        (err: unknown) => err instanceof DomainError && err.code === 'REFERENCE_ASSET_NOT_FOUND',
      );

      // RPC generate succeeds via custom adapter, stores in CAS, and forwards projectId link
      const scopedProjectId = parseLayerId('rpc-scoped-project');
      const genOut = VIRTUALISM_RPC_SCHEMAS['imageGen/generate'].response.parse(
        await rpc.dispatch(
          'imageGen/generate',
          {
            prompt: 'Via RPC',
            label: 'rpc-image',
            tags: ['rpc-test'],
            projectId: scopedProjectId,
          },
          signal,
        ),
      );
      expect(genOut.routeId).toBe('local-sd-webui');
      expect(genOut.asset.label).toBe('rpc-image');
      expect(genOut.asset.tags).toEqual(['ai-generated', 'sd-webui', 'rpc-test']);
      expect(genOut.asset.projectIds).toEqual([scopedProjectId]);
      expect(
        (await assets.listMediaAssets(signal, { projectId: scopedProjectId })).map(
          (item) => item.sha256,
        ),
      ).toEqual([genOut.asset.sha256]);
      expect(
        await assets.listMediaAssets(signal, { projectId: parseLayerId('other-project') }),
      ).toEqual([]);

      // RPC generate with explicit outputPath writes straight to workspace disk and can be used as vt-asset:// reference
      assets.saveLayer({
        id: scopedProjectId,
        kind: 'vrecipe',
        title: 'RPC Scoped Project',
        version: '1.0.0',
      });
      const outPathGen = VIRTUALISM_RPC_SCHEMAS['imageGen/generate'].response.parse(
        await rpc.dispatch(
          'imageGen/generate',
          {
            prompt: 'Hero Portrait',
            projectId: scopedProjectId,
            outputPath: 'assets/portraits/hero.png',
            referenceAssets: [genOut.asset.uri],
          },
          signal,
        ),
      );
      expect(outPathGen.asset.uri).toBe(
        `vt-asset://project/${scopedProjectId}/assets/portraits/hero.png`,
      );
      expect(outPathGen.asset.relPath).toBe('assets/portraits/hero.png');

      unregisterAdapter();

      // Disposing plugin fiber cleanly unregisters all 5 imageGen/* RPC endpoints
      await fork.dispose();
      const afterDisposeEndpoints = rpc.listEndpoints();
      expect(afterDisposeEndpoints).not.toContain('imageGen/getConfig');
      expect(afterDisposeEndpoints).not.toContain('imageGen/generate');
    });
  });
});
