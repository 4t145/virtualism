import { z } from 'zod';
import {
  assetUriSchema,
  jsonObjectSchema,
  layerIdSchema,
  workspaceRelPathSchema,
} from './ids/schemas.ts';
import {
  type AssetUri,
  assertNever,
  isPlainObject,
  type JsonObject,
  type LayerId,
  SLUG_ID_PATTERN,
  type WorkspaceRelPath,
} from './ids.ts';
import { mediaAssetSummarySchema } from './studio-mentions/schemas.ts';
import type { MediaAssetSummary } from './studio-mentions.ts';

export const IMAGE_ASPECT_RATIOS = ['1:1', '3:4', '4:3', '16:9', '9:16'] as const;
export type ImageAspectRatio = (typeof IMAGE_ASPECT_RATIOS)[number];
export const DEFAULT_IMAGE_ASPECT_RATIO: ImageAspectRatio = '1:1';
export const imageAspectRatioSchema: z.ZodType<ImageAspectRatio> = z.enum(IMAGE_ASPECT_RATIOS);

export const IMAGE_PROVIDER_PROTOCOLS = [
  'openai-images',
  'google-gemini',
  'dashscope-async',
  'sd-webui',
  'comfyui',
] as const;
export type ImageProviderProtocol = (typeof IMAGE_PROVIDER_PROTOCOLS)[number];
export const imageProviderProtocolSchema: z.ZodType<ImageProviderProtocol> =
  z.enum(IMAGE_PROVIDER_PROTOCOLS);

export const AUTO_IMAGE_ROUTE_ID = 'auto' as const;
export const MAX_IMAGE_GEN_REFERENCE_ASSETS = 4 as const;
export const MAX_IMAGE_GEN_ACTORS = 8 as const;
export const MAX_IMAGE_GEN_ACTOR_QUERY_LENGTH = 120 as const;
export const MAX_IMAGE_GEN_PROMPT_LENGTH = 8000 as const;
export const MAX_IMAGE_GEN_NEGATIVE_PROMPT_LENGTH = 4000 as const;
export const MAX_IMAGE_GEN_PROMPT_GUIDE_LENGTH = 262_144 as const;

const POSIX_ENV_VAR_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;

function isHttpOrHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isValidWorkflowTemplateJson(raw: string): boolean {
  try {
    const parsed: unknown = JSON.parse(raw);
    return isPlainObject(parsed);
  } catch {
    return false;
  }
}

export interface ImageDimensions {
  readonly width: number;
  readonly height: number;
}

/**
 * Maps a canonical aspect ratio to 64-aligned pixel dimensions suitable for
 * Stable Diffusion, ComfyUI, Flux/Kolors, and generic OpenAI-compatible endpoints.
 */
export function aspectRatioToDimensions(aspectRatio: ImageAspectRatio): Readonly<ImageDimensions> {
  switch (aspectRatio) {
    case '1:1':
      return { width: 1024, height: 1024 };
    case '3:4':
      return { width: 896, height: 1152 };
    case '4:3':
      return { width: 1152, height: 896 };
    case '16:9':
      return { width: 1344, height: 768 };
    case '9:16':
      return { width: 768, height: 1344 };
    default:
      return assertNever(aspectRatio);
  }
}

/**
 * Deterministically maps a canonical aspect ratio to an OpenAI `/images/generations`
 * `size` string tailored to the target model family (`gpt-image-*`, `dall-e-3`, `dall-e-2`,
 * or generic 64-aligned OpenAI-compatible image endpoints such as SiliconFlow / OneAPI).
 */
export function aspectRatioToOpenAiSize(aspectRatio: ImageAspectRatio, model?: string): string {
  const normalizedModel = model?.trim().toLowerCase() ?? '';

  if (normalizedModel === 'dall-e-2' || normalizedModel.endsWith('/dall-e-2')) {
    return '1024x1024';
  }

  if (normalizedModel.includes('dall-e-3')) {
    switch (aspectRatio) {
      case '1:1':
        return '1024x1024';
      case '3:4':
      case '9:16':
        return '1024x1792';
      case '4:3':
      case '16:9':
        return '1792x1024';
      default:
        return assertNever(aspectRatio);
    }
  }

  if (normalizedModel.length === 0 || normalizedModel.includes('gpt-image')) {
    switch (aspectRatio) {
      case '1:1':
        return '1024x1024';
      case '3:4':
      case '9:16':
        return '1024x1536';
      case '4:3':
      case '16:9':
        return '1536x1024';
      default:
        return assertNever(aspectRatio);
    }
  }

  const dims = aspectRatioToDimensions(aspectRatio);
  return `${dims.width}x${dims.height}`;
}

export interface ImageGenRouteConfig {
  readonly id: string;
  readonly label: string;
  readonly protocol: ImageProviderProtocol;
  readonly enabled: boolean;
  readonly baseUrl: string;
  readonly model: string;
  readonly apiKeyEnv?: string;
  readonly defaultAspectRatio?: ImageAspectRatio;
  readonly extraParams?: JsonObject;
  readonly workflowTemplateJson?: string;
  readonly referenceWorkflowTemplateJson?: string;
  readonly promptGuide?: string;
}

export interface ImageGenRouteStatus {
  readonly route: ImageGenRouteConfig;
  readonly builtin: boolean;
  readonly credentialConfigured: boolean;
  readonly ready: boolean;
}

export interface ImageGenConfigSnapshot {
  readonly defaultRouteId: string;
  readonly effectiveRouteId?: string;
  readonly routes: readonly ImageGenRouteStatus[];
}

export interface ImageGenGenerateInput {
  readonly prompt: string;
  readonly negativePrompt?: string;
  readonly aspectRatio?: ImageAspectRatio;
  readonly referenceAssets?: readonly AssetUri[];
  readonly routeId?: string;
  readonly model?: string;
  readonly seed?: number;
  readonly label?: string;
  readonly tags?: readonly string[];
  readonly projectId?: LayerId;
  /** Optional relative file path inside `projects/<projectId>/` (e.g. `'assets/portraits/hero.webp'`) to persist directly on disk. */
  readonly outputPath?: WorkspaceRelPath;
}

export interface ImageGenGenerateOutput {
  readonly asset: MediaAssetSummary;
  readonly routeId: string;
  readonly protocol: ImageProviderProtocol;
  readonly model: string;
  readonly aspectRatio: ImageAspectRatio;
  readonly revisedPrompt?: string;
  readonly elapsedMs: number;
}

/**
 * Narrow structural service face exposed by `@virtualism/image-gen` on `ctx.virtualismImageGen`
 * so downstream packages (`@virtualism/state-mechanics`) can invoke image generation without
 * compile-time coupling to the provider implementation package.
 */
export interface VirtualismImageGenFace {
  getConfig(signal?: AbortSignal): Promise<ImageGenConfigSnapshot>;
  saveRoute(
    route: Readonly<ImageGenRouteConfig>,
    options?: Readonly<{ readonly setAsDefault?: boolean }>,
    signal?: AbortSignal,
  ): Promise<ImageGenConfigSnapshot>;
  deleteRoute(routeId: string, signal?: AbortSignal): Promise<ImageGenConfigSnapshot>;
  setDefaultRoute(defaultRouteId: string, signal?: AbortSignal): Promise<ImageGenConfigSnapshot>;
  generate(
    input: Readonly<ImageGenGenerateInput>,
    signal?: AbortSignal,
  ): Promise<ImageGenGenerateOutput>;
}

export const imageGenRouteIdSchema: z.ZodType<string> = z
  .string()
  .trim()
  .refine(
    (raw) => SLUG_ID_PATTERN.test(raw) && raw !== AUTO_IMAGE_ROUTE_ID,
    `Route id must match ${SLUG_ID_PATTERN.source} and cannot be "${AUTO_IMAGE_ROUTE_ID}"`,
  );

export const imageGenRouteConfigSchema: z.ZodType<ImageGenRouteConfig> = z
  .object({
    id: imageGenRouteIdSchema,
    label: z.string().trim().min(1).max(120),
    protocol: imageProviderProtocolSchema,
    enabled: z.boolean(),
    baseUrl: z
      .string()
      .trim()
      .url()
      .refine(isHttpOrHttpsUrl, 'Image route baseUrl must use http:// or https://'),
    model: z.string().trim().max(200),
    apiKeyEnv: z
      .string()
      .trim()
      .refine(
        (raw) => raw.length === 0 || POSIX_ENV_VAR_PATTERN.test(raw),
        'apiKeyEnv must be a valid POSIX environment variable name',
      )
      .optional(),
    defaultAspectRatio: imageAspectRatioSchema.optional(),
    extraParams: jsonObjectSchema.optional(),
    workflowTemplateJson: z
      .string()
      .refine(
        (raw) => raw.trim().length === 0 || isValidWorkflowTemplateJson(raw),
        'workflowTemplateJson must be a valid JSON object',
      )
      .optional(),
    referenceWorkflowTemplateJson: z
      .string()
      .refine(
        (raw) => raw.trim().length === 0 || isValidWorkflowTemplateJson(raw),
        'referenceWorkflowTemplateJson must be a valid JSON object',
      )
      .optional(),
    promptGuide: z.string().max(MAX_IMAGE_GEN_PROMPT_GUIDE_LENGTH).optional(),
  })
  .strict()
  .transform((raw): ImageGenRouteConfig => {
    const apiKeyEnv =
      raw.apiKeyEnv !== undefined && raw.apiKeyEnv.length > 0 ? raw.apiKeyEnv : undefined;
    const workflowTemplateJson =
      raw.workflowTemplateJson !== undefined && raw.workflowTemplateJson.trim().length > 0
        ? raw.workflowTemplateJson
        : undefined;
    const referenceWorkflowTemplateJson =
      raw.referenceWorkflowTemplateJson !== undefined &&
      raw.referenceWorkflowTemplateJson.trim().length > 0
        ? raw.referenceWorkflowTemplateJson
        : undefined;
    const trimmedPromptGuide = raw.promptGuide?.trim();
    const promptGuide =
      trimmedPromptGuide !== undefined && trimmedPromptGuide.length > 0
        ? trimmedPromptGuide
        : undefined;
    return {
      id: raw.id,
      label: raw.label,
      protocol: raw.protocol,
      enabled: raw.enabled,
      baseUrl: raw.baseUrl.replace(/\/+$/, ''),
      model: raw.model,
      ...(apiKeyEnv !== undefined ? { apiKeyEnv } : {}),
      ...(raw.defaultAspectRatio !== undefined
        ? { defaultAspectRatio: raw.defaultAspectRatio }
        : {}),
      ...(raw.extraParams !== undefined ? { extraParams: raw.extraParams } : {}),
      ...(workflowTemplateJson !== undefined ? { workflowTemplateJson } : {}),
      ...(referenceWorkflowTemplateJson !== undefined ? { referenceWorkflowTemplateJson } : {}),
      ...(promptGuide !== undefined ? { promptGuide } : {}),
    };
  });

export const imageGenRouteStatusSchema: z.ZodType<ImageGenRouteStatus> = z
  .object({
    route: imageGenRouteConfigSchema,
    builtin: z.boolean(),
    credentialConfigured: z.boolean(),
    ready: z.boolean(),
  })
  .strict();

export const imageGenConfigSnapshotSchema: z.ZodType<ImageGenConfigSnapshot> = z
  .object({
    defaultRouteId: z.string().trim().min(1).max(64),
    effectiveRouteId: z.string().trim().min(1).max(64).optional(),
    routes: z.array(imageGenRouteStatusSchema),
  })
  .strict()
  .transform(
    (raw): ImageGenConfigSnapshot => ({
      defaultRouteId: raw.defaultRouteId,
      ...(raw.effectiveRouteId !== undefined ? { effectiveRouteId: raw.effectiveRouteId } : {}),
      routes: raw.routes,
    }),
  );

export const imageGenGenerateInputSchema: z.ZodType<ImageGenGenerateInput> = z
  .object({
    prompt: z.string().trim().min(1).max(MAX_IMAGE_GEN_PROMPT_LENGTH),
    negativePrompt: z.string().trim().max(MAX_IMAGE_GEN_NEGATIVE_PROMPT_LENGTH).optional(),
    aspectRatio: imageAspectRatioSchema.optional(),
    referenceAssets: z.array(assetUriSchema).max(MAX_IMAGE_GEN_REFERENCE_ASSETS).optional(),
    routeId: z.string().trim().min(1).max(64).optional(),
    model: z.string().trim().min(1).max(200).optional(),
    seed: z.number().int().min(0).max(2_147_483_647).optional(),
    label: z.string().trim().min(1).max(160).optional(),
    tags: z.array(z.string().trim().min(1).max(32)).max(16).optional(),
    projectId: layerIdSchema.optional(),
    outputPath: workspaceRelPathSchema.optional(),
  })
  .strict()
  .transform((raw): ImageGenGenerateInput => {
    const negativePrompt =
      raw.negativePrompt !== undefined && raw.negativePrompt.length > 0
        ? raw.negativePrompt
        : undefined;
    return {
      prompt: raw.prompt,
      ...(negativePrompt !== undefined ? { negativePrompt } : {}),
      ...(raw.aspectRatio !== undefined ? { aspectRatio: raw.aspectRatio } : {}),
      ...(raw.referenceAssets !== undefined ? { referenceAssets: raw.referenceAssets } : {}),
      ...(raw.routeId !== undefined ? { routeId: raw.routeId } : {}),
      ...(raw.model !== undefined ? { model: raw.model } : {}),
      ...(raw.seed !== undefined ? { seed: raw.seed } : {}),
      ...(raw.label !== undefined ? { label: raw.label } : {}),
      ...(raw.tags !== undefined ? { tags: raw.tags } : {}),
      ...(raw.projectId !== undefined ? { projectId: raw.projectId } : {}),
      ...(raw.outputPath !== undefined ? { outputPath: raw.outputPath } : {}),
    };
  });

export const imageGenGenerateOutputSchema: z.ZodType<ImageGenGenerateOutput> = z
  .object({
    asset: mediaAssetSummarySchema,
    routeId: z.string().min(1).max(64),
    protocol: imageProviderProtocolSchema,
    model: z.string().max(200),
    aspectRatio: imageAspectRatioSchema,
    revisedPrompt: z.string().min(1).optional(),
    elapsedMs: z.number().nonnegative(),
  })
  .strict()
  .transform(
    (raw): ImageGenGenerateOutput => ({
      asset: raw.asset,
      routeId: raw.routeId,
      protocol: raw.protocol,
      model: raw.model,
      aspectRatio: raw.aspectRatio,
      ...(raw.revisedPrompt !== undefined ? { revisedPrompt: raw.revisedPrompt } : {}),
      elapsedMs: raw.elapsedMs,
    }),
  );
