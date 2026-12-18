import { describe, expect, it } from 'vitest';
import {
  AUTO_IMAGE_ROUTE_ID,
  aspectRatioToDimensions,
  aspectRatioToOpenAiSize,
  BUILTIN_CAPABILITY_IDS,
  computeEmergentCoreTools,
  DEFAULT_IMAGE_ASPECT_RATIO,
  DEFAULT_IMAGE_GEN_MAX_PER_TURN,
  foldLayerStack,
  formatCasAssetUri,
  IMAGE_ASPECT_RATIOS,
  IMAGE_PROVIDER_PROTOCOLS,
  imageGenConfigSnapshotSchema,
  imageGenGenerateInputSchema,
  imageGenGenerateOutputSchema,
  imageGenRouteConfigSchema,
  MAX_IMAGE_GEN_PROMPT_GUIDE_LENGTH,
  parseCasAssetUri,
  parseCasSha256,
  parseLayerId,
  parsePromptLayerDef,
  readImageGenCapability,
  VIRTUALISM_CORE_TOOL_NAMES,
  VIRTUALISM_RPC_SCHEMAS,
} from '../index.ts';

const VALID_HEX = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const VALID_URI = parseCasAssetUri(`cas://sha256/${VALID_HEX}`);

describe('@virtualism/shared image-gen contracts', () => {
  it('exposes canonical aspect ratios, 64-aligned dimensions, and OpenAI size mappings', () => {
    expect(IMAGE_ASPECT_RATIOS).toEqual(['1:1', '3:4', '4:3', '16:9', '9:16']);
    expect(DEFAULT_IMAGE_ASPECT_RATIO).toBe('1:1');
    expect(IMAGE_PROVIDER_PROTOCOLS).toEqual([
      'openai-images',
      'google-gemini',
      'dashscope-async',
      'sd-webui',
      'comfyui',
    ]);
    expect(AUTO_IMAGE_ROUTE_ID).toBe('auto');

    for (const ratio of IMAGE_ASPECT_RATIOS) {
      const dims = aspectRatioToDimensions(ratio);
      expect(dims.width % 64).toBe(0);
      expect(dims.height % 64).toBe(0);
    }
    expect(aspectRatioToDimensions('1:1')).toEqual({ width: 1024, height: 1024 });
    expect(aspectRatioToDimensions('3:4')).toEqual({ width: 896, height: 1152 });
    expect(aspectRatioToDimensions('4:3')).toEqual({ width: 1152, height: 896 });
    expect(aspectRatioToDimensions('16:9')).toEqual({ width: 1344, height: 768 });
    expect(aspectRatioToDimensions('9:16')).toEqual({ width: 768, height: 1344 });

    expect(aspectRatioToOpenAiSize('1:1', 'gpt-image-1')).toBe('1024x1024');
    expect(aspectRatioToOpenAiSize('3:4', 'gpt-image-1')).toBe('1024x1536');
    expect(aspectRatioToOpenAiSize('9:16', 'gpt-image-1')).toBe('1024x1536');
    expect(aspectRatioToOpenAiSize('16:9', 'gpt-image-1')).toBe('1536x1024');
    expect(aspectRatioToOpenAiSize('16:9')).toBe('1536x1024');
    expect(aspectRatioToOpenAiSize('3:4', 'dall-e-3')).toBe('1024x1792');
    expect(aspectRatioToOpenAiSize('16:9', 'dall-e-3')).toBe('1792x1024');
    expect(aspectRatioToOpenAiSize('16:9', 'dall-e-2')).toBe('1024x1024');
    expect(aspectRatioToOpenAiSize('16:9', 'Kwai-Kolors/Kolors')).toBe('1344x768');
  });

  it('validates ImageGenRouteConfig, ImageGenGenerateInput/Output, and exactOptionalPropertyTypes hygiene', () => {
    const parsedRoute = imageGenRouteConfigSchema.parse({
      id: 'custom-flux',
      label: 'Custom Flux',
      protocol: 'openai-images',
      enabled: true,
      baseUrl: 'https://api.example.com/v1///',
      model: 'flux-schnell',
      apiKeyEnv: 'CUSTOM_FLUX_KEY',
      defaultAspectRatio: '16:9',
      extraParams: { steps: 20 },
    });
    expect(parsedRoute.baseUrl).toBe('https://api.example.com/v1');
    expect(parsedRoute.apiKeyEnv).toBe('CUSTOM_FLUX_KEY');
    expect(Object.hasOwn(parsedRoute, 'workflowTemplateJson')).toBe(false);
    expect(Object.hasOwn(parsedRoute, 'promptGuide')).toBe(false);

    const routeWithGuide = imageGenRouteConfigSchema.parse({
      id: 'guided-route',
      label: 'Guided Route',
      protocol: 'openai-images',
      enabled: true,
      baseUrl: 'https://api.example.com/v1',
      model: 'guided-v1',
      promptGuide: '  # Style Rules\n\n- Start with composition.\n  ',
    });
    expect(routeWithGuide.promptGuide).toBe('# Style Rules\n\n- Start with composition.');

    const keylessLocal = imageGenRouteConfigSchema.parse({
      id: 'local-sd',
      label: 'Local SD',
      protocol: 'sd-webui',
      enabled: false,
      baseUrl: 'http://127.0.0.1:7860',
      model: '',
      apiKeyEnv: '   ',
      promptGuide: '   \n\t  ',
    });
    expect(Object.hasOwn(keylessLocal, 'apiKeyEnv')).toBe(false);
    expect(Object.hasOwn(keylessLocal, 'promptGuide')).toBe(false);

    expect(MAX_IMAGE_GEN_PROMPT_GUIDE_LENGTH).toBe(262_144);
    expect(() =>
      imageGenRouteConfigSchema.parse({
        id: 'oversized-guide',
        label: 'Oversized Guide',
        protocol: 'openai-images',
        enabled: true,
        baseUrl: 'https://api.example.com/v1',
        model: 'guided-v1',
        promptGuide: 'x'.repeat(MAX_IMAGE_GEN_PROMPT_GUIDE_LENGTH + 1),
      }),
    ).toThrow();

    // Rejects reserved 'auto' id, non-http URL, invalid env var name, and invalid workflow JSON
    expect(() =>
      imageGenRouteConfigSchema.parse({
        id: 'auto',
        label: 'Bad',
        protocol: 'openai-images',
        enabled: true,
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-image-1',
      }),
    ).toThrow();
    expect(() =>
      imageGenRouteConfigSchema.parse({
        id: 'bad-url',
        label: 'Bad',
        protocol: 'openai-images',
        enabled: true,
        baseUrl: 'ftp://example.com',
        model: 'gpt-image-1',
      }),
    ).toThrow();
    expect(() =>
      imageGenRouteConfigSchema.parse({
        id: 'bad-env',
        label: 'Bad',
        protocol: 'openai-images',
        enabled: true,
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-image-1',
        apiKeyEnv: '123-INVALID',
      }),
    ).toThrow();
    expect(() =>
      imageGenRouteConfigSchema.parse({
        id: 'bad-workflow',
        label: 'Bad',
        protocol: 'comfyui',
        enabled: true,
        baseUrl: 'http://127.0.0.1:8188',
        model: '',
        workflowTemplateJson: '[1, 2, 3]',
      }),
    ).toThrow();

    const genInMinimal = imageGenGenerateInputSchema.parse({
      prompt: '  A glowing lantern in mist  ',
    });
    expect(genInMinimal).toEqual({ prompt: 'A glowing lantern in mist' });
    expect(Object.hasOwn(genInMinimal, 'negativePrompt')).toBe(false);
    expect(Object.hasOwn(genInMinimal, 'referenceAssets')).toBe(false);
    expect(Object.hasOwn(genInMinimal, 'projectId')).toBe(false);

    const genInFull = imageGenGenerateInputSchema.parse({
      prompt: 'Harbor scene',
      negativePrompt: 'blurry',
      aspectRatio: '16:9',
      referenceAssets: [VALID_URI],
      routeId: 'google-gemini',
      model: 'gemini-2.5-flash-image',
      seed: 42,
      label: 'harbor.png',
      tags: ['scene', 'cg'],
      projectId: 'harbor-chronicle',
    });
    expect(genInFull.referenceAssets).toEqual([VALID_URI]);
    expect(genInFull.projectId).toBe(parseLayerId('harbor-chronicle'));

    // Rejects invalid projectId
    expect(() =>
      imageGenGenerateInputSchema.parse({
        prompt: 'Bad project',
        projectId: 'Invalid Upper',
      }),
    ).toThrow();

    // Rejects >4 referenceAssets
    expect(() =>
      imageGenGenerateInputSchema.parse({
        prompt: 'Too many refs',
        referenceAssets: [VALID_URI, VALID_URI, VALID_URI, VALID_URI, VALID_URI],
      }),
    ).toThrow();

    const genOut = imageGenGenerateOutputSchema.parse({
      asset: {
        sha256: VALID_HEX,
        uri: formatCasAssetUri(parseCasSha256(VALID_HEX)),
        mimeType: 'image/png',
        sizeBytes: 1024,
        label: 'harbor.png',
        tags: ['ai-generated', 'google-gemini'],
        createdAtMs: 1700000000000,
      },
      routeId: 'google-gemini',
      protocol: 'google-gemini',
      model: 'gemini-2.5-flash-image',
      aspectRatio: '16:9',
      elapsedMs: 320,
    });
    expect(Object.hasOwn(genOut, 'revisedPrompt')).toBe(false);

    const snapshot = imageGenConfigSnapshotSchema.parse({
      defaultRouteId: 'auto',
      effectiveRouteId: 'custom-flux',
      routes: [
        {
          route: parsedRoute,
          builtin: false,
          credentialConfigured: true,
          ready: true,
        },
      ],
    });
    expect(snapshot.effectiveRouteId).toBe('custom-flux');
  });

  it('normalizes image-gen capability configs and emits generate_image emergently', () => {
    expect(BUILTIN_CAPABILITY_IDS.imageGen).toBe('image-gen');
    expect(VIRTUALISM_CORE_TOOL_NAMES).toContain('generate_image');

    expect(readImageGenCapability(undefined)).toEqual({ enabled: false, maxImagesPerTurn: 0 });
    expect(readImageGenCapability({ 'image-gen': false })).toEqual({
      enabled: false,
      maxImagesPerTurn: 0,
    });
    expect(readImageGenCapability({ 'image-gen': null })).toEqual({
      enabled: false,
      maxImagesPerTurn: 0,
    });
    expect(readImageGenCapability({ 'image-gen': true })).toEqual({
      enabled: true,
      maxImagesPerTurn: DEFAULT_IMAGE_GEN_MAX_PER_TURN,
    });
    expect(
      readImageGenCapability({
        'image-gen': {
          stylePrompt: '  watercolor ink wash  ',
          defaultAspectRatio: '3:4',
          maxImagesPerTurn: 99,
          routeId: 'google-gemini',
        },
      }),
    ).toEqual({
      enabled: true,
      stylePrompt: 'watercolor ink wash',
      defaultAspectRatio: '3:4',
      maxImagesPerTurn: 8,
      routeId: 'google-gemini',
    });
    expect(
      readImageGenCapability({
        'image-gen': { maxImagesPerTurn: 0 },
      }).maxImagesPerTurn,
    ).toBe(1);

    expect(
      computeEmergentCoreTools({
        hasStateTracking: false,
        capabilities: { 'image-gen': true },
      }),
    ).toEqual(['generate_image']);
    expect(
      computeEmergentCoreTools({
        hasStateTracking: false,
        capabilities: { 'image-gen': false },
      }),
    ).toEqual([]);

    const layerWithImageGen = parsePromptLayerDef({
      id: 'illustrated-story',
      version: '1.0.0',
      title: 'Illustrated Story',
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.imageGen]: {
          stylePrompt: 'cinematic oil painting',
          defaultAspectRatio: '16:9',
          maxImagesPerTurn: 3,
        },
      },
    });
    const folded = foldLayerStack([layerWithImageGen]);
    expect(folded.activeToolNames).toEqual(['generate_image']);

    // Masking image-gen removes generate_image cleanly
    const maskedLayer = parsePromptLayerDef({
      id: 'disable-image-gen',
      version: '1.0.0',
      title: 'Disable Image Gen',
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.imageGen]: false,
      },
    });
    expect(foldLayerStack([layerWithImageGen, maskedLayer]).activeToolNames).toEqual([]);
  });

  it('validates all 5 imageGen/* RPC request/response schemas strictly', () => {
    expect(VIRTUALISM_RPC_SCHEMAS['imageGen/getConfig'].request.parse({})).toEqual({});
    expect(() =>
      VIRTUALISM_RPC_SCHEMAS['imageGen/getConfig'].request.parse({ unexpected: true }),
    ).toThrow();

    const saveReq = VIRTUALISM_RPC_SCHEMAS['imageGen/saveRoute'].request.parse({
      route: {
        id: 'local-sd-webui',
        label: 'Local SD',
        protocol: 'sd-webui',
        enabled: true,
        baseUrl: 'http://127.0.0.1:7860',
        model: '',
      },
      setAsDefault: true,
    });
    expect(saveReq.setAsDefault).toBe(true);

    expect(
      VIRTUALISM_RPC_SCHEMAS['imageGen/deleteRoute'].request.parse({ routeId: 'custom-1' }),
    ).toEqual({ routeId: 'custom-1' });
    expect(
      VIRTUALISM_RPC_SCHEMAS['imageGen/setDefaultRoute'].request.parse({
        defaultRouteId: 'auto',
      }),
    ).toEqual({ defaultRouteId: 'auto' });
    expect(
      VIRTUALISM_RPC_SCHEMAS['imageGen/generate'].request.parse({
        prompt: 'A moonlit courtyard',
        projectId: 'courtyard-tale',
      }),
    ).toEqual({ prompt: 'A moonlit courtyard', projectId: parseLayerId('courtyard-tale') });
  });
});
