import {
  assertNever,
  IMAGE_PROVIDER_PROTOCOLS,
  type ImageAspectRatio,
  type ImageGenConfigSnapshot,
  type ImageGenRouteConfig,
  type ImageGenRouteStatus,
  type ImageProviderProtocol,
  imageGenRouteConfigSchema,
  imageGenRouteIdSchema,
  isPlainObject,
  MAX_IMAGE_GEN_PROMPT_GUIDE_LENGTH,
  type MediaAssetSummary,
} from '@virtualism/shared';

export { IMAGE_PROVIDER_PROTOCOLS };

export const COMFYUI_WORKFLOW_PLACEHOLDERS = [
  '{{prompt}}',
  '{{negative_prompt}}',
  '{{width}}',
  '{{height}}',
  '{{seed}}',
  '{{model}}',
  '{{reference_image}}',
  '{{reference_image_1}}',
  '{{reference_image_2}}',
  '{{reference_image_3}}',
  '{{reference_image_4}}',
  '{{has_reference_image}}',
] as const;

export interface ImageProtocolMetadata {
  readonly protocol: ImageProviderProtocol;
  readonly defaultBaseUrl: string;
  readonly defaultModel: string;
  readonly defaultApiKeyEnv: string;
  readonly requiresCredential: boolean;
  readonly supportsWorkflowTemplate: boolean;
  readonly labelMessageId: string;
  readonly hintMessageId: string;
}

export const IMAGE_PROTOCOL_METADATA: Readonly<
  Record<ImageProviderProtocol, ImageProtocolMetadata>
> = Object.freeze({
  'google-gemini': {
    protocol: 'google-gemini',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash-image',
    defaultApiKeyEnv: 'GEMINI_API_KEY',
    requiresCredential: true,
    supportsWorkflowTemplate: false,
    labelMessageId: 'image-gen-protocol-google-gemini',
    hintMessageId: 'image-gen-protocol-google-gemini-hint',
  },
  'openai-images': {
    protocol: 'openai-images',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-image-1',
    defaultApiKeyEnv: 'OPENAI_API_KEY',
    requiresCredential: true,
    supportsWorkflowTemplate: false,
    labelMessageId: 'image-gen-protocol-openai-images',
    hintMessageId: 'image-gen-protocol-openai-images-hint',
  },
  'dashscope-async': {
    protocol: 'dashscope-async',
    defaultBaseUrl: 'https://dashscope.aliyuncs.com',
    defaultModel: 'wanx2.1-t2i-turbo',
    defaultApiKeyEnv: 'DASHSCOPE_API_KEY',
    requiresCredential: true,
    supportsWorkflowTemplate: false,
    labelMessageId: 'image-gen-protocol-dashscope-async',
    hintMessageId: 'image-gen-protocol-dashscope-async-hint',
  },
  'sd-webui': {
    protocol: 'sd-webui',
    defaultBaseUrl: 'http://127.0.0.1:7860',
    defaultModel: '',
    defaultApiKeyEnv: '',
    requiresCredential: false,
    supportsWorkflowTemplate: false,
    labelMessageId: 'image-gen-protocol-sd-webui',
    hintMessageId: 'image-gen-protocol-sd-webui-hint',
  },
  comfyui: {
    protocol: 'comfyui',
    defaultBaseUrl: 'http://127.0.0.1:8188',
    defaultModel: 'v1-5-pruned-emaonly.safetensors',
    defaultApiKeyEnv: '',
    requiresCredential: false,
    supportsWorkflowTemplate: true,
    labelMessageId: 'image-gen-protocol-comfyui',
    hintMessageId: 'image-gen-protocol-comfyui-hint',
  },
});

export interface ImageRouteEditorDraft {
  readonly id: string;
  readonly label: string;
  readonly protocol: ImageProviderProtocol;
  readonly enabled: boolean;
  readonly baseUrl: string;
  readonly model: string;
  readonly apiKeyEnv: string;
  readonly secretValue: string;
  readonly defaultAspectRatio: ImageAspectRatio | '';
  readonly workflowTemplateJson: string;
  readonly referenceWorkflowTemplateJson: string;
  readonly promptGuide: string;
}

export type RouteDraftValidationErrorCode =
  | 'INVALID_ROUTE_ID'
  | 'EMPTY_LABEL'
  | 'INVALID_BASE_URL'
  | 'INVALID_API_KEY_ENV'
  | 'INVALID_WORKFLOW_JSON'
  | 'PROMPT_GUIDE_TOO_LONG'
  | 'INVALID_ROUTE_CONFIG';

export type BuildRouteConfigResult =
  | { readonly ok: true; readonly value: ImageGenRouteConfig }
  | { readonly ok: false; readonly errorCode: RouteDraftValidationErrorCode };

const POSIX_ENV_VAR_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;

function isHttpOrHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function protocolLabelMessageId(protocol: ImageProviderProtocol): string {
  switch (protocol) {
    case 'google-gemini':
      return 'image-gen-protocol-google-gemini';
    case 'openai-images':
      return 'image-gen-protocol-openai-images';
    case 'dashscope-async':
      return 'image-gen-protocol-dashscope-async';
    case 'sd-webui':
      return 'image-gen-protocol-sd-webui';
    case 'comfyui':
      return 'image-gen-protocol-comfyui';
    default:
      return assertNever(protocol);
  }
}

export function protocolHintMessageId(protocol: ImageProviderProtocol): string {
  switch (protocol) {
    case 'google-gemini':
      return 'image-gen-protocol-google-gemini-hint';
    case 'openai-images':
      return 'image-gen-protocol-openai-images-hint';
    case 'dashscope-async':
      return 'image-gen-protocol-dashscope-async-hint';
    case 'sd-webui':
      return 'image-gen-protocol-sd-webui-hint';
    case 'comfyui':
      return 'image-gen-protocol-comfyui-hint';
    default:
      return assertNever(protocol);
  }
}

export function aspectRatioMessageId(ratio: ImageAspectRatio): string {
  switch (ratio) {
    case '1:1':
      return 'image-gen-aspect-1-1';
    case '3:4':
      return 'image-gen-aspect-3-4';
    case '4:3':
      return 'image-gen-aspect-4-3';
    case '16:9':
      return 'image-gen-aspect-16-9';
    case '9:16':
      return 'image-gen-aspect-9-16';
    default:
      return assertNever(ratio);
  }
}

export function validationErrorMessageId(code: RouteDraftValidationErrorCode): string {
  switch (code) {
    case 'INVALID_ROUTE_ID':
      return 'image-gen-validation-invalid-id';
    case 'EMPTY_LABEL':
      return 'image-gen-validation-empty-label';
    case 'INVALID_BASE_URL':
      return 'image-gen-validation-invalid-url';
    case 'INVALID_API_KEY_ENV':
      return 'image-gen-validation-invalid-env';
    case 'INVALID_WORKFLOW_JSON':
      return 'image-gen-validation-invalid-workflow';
    case 'PROMPT_GUIDE_TOO_LONG':
      return 'image-gen-validation-prompt-guide-too-long';
    case 'INVALID_ROUTE_CONFIG':
      return 'image-gen-validation-invalid-config';
    default:
      return assertNever(code);
  }
}

export function createRouteDraftFromConfig(
  route: Readonly<ImageGenRouteConfig>,
): ImageRouteEditorDraft {
  return {
    id: route.id,
    label: route.label,
    protocol: route.protocol,
    enabled: route.enabled,
    baseUrl: route.baseUrl,
    model: route.model,
    apiKeyEnv: route.apiKeyEnv ?? '',
    secretValue: '',
    defaultAspectRatio: route.defaultAspectRatio ?? '',
    workflowTemplateJson: route.workflowTemplateJson ?? '',
    referenceWorkflowTemplateJson: route.referenceWorkflowTemplateJson ?? '',
    promptGuide: route.promptGuide ?? '',
  };
}

export function createNewCustomRouteDraft(
  protocol: ImageProviderProtocol = 'openai-images',
): ImageRouteEditorDraft {
  const meta = IMAGE_PROTOCOL_METADATA[protocol];
  return {
    id: '',
    label: '',
    protocol,
    enabled: true,
    baseUrl: meta.defaultBaseUrl,
    model: meta.defaultModel,
    apiKeyEnv: meta.defaultApiKeyEnv,
    secretValue: '',
    defaultAspectRatio: '',
    workflowTemplateJson: '',
    referenceWorkflowTemplateJson: '',
    promptGuide: '',
  };
}

/**
 * Transitions a new custom route draft to a different protocol, replacing `baseUrl`, `model`,
 * and `apiKeyEnv` only when they still match the previous protocol's defaults (or are empty).
 */
export function applyProtocolDefaultsToNewDraft(
  draft: Readonly<ImageRouteEditorDraft>,
  nextProtocol: ImageProviderProtocol,
): ImageRouteEditorDraft {
  const prevMeta = IMAGE_PROTOCOL_METADATA[draft.protocol];
  const nextMeta = IMAGE_PROTOCOL_METADATA[nextProtocol];

  const baseUrl =
    draft.baseUrl.trim().length === 0 || draft.baseUrl.trim() === prevMeta.defaultBaseUrl
      ? nextMeta.defaultBaseUrl
      : draft.baseUrl;
  const model =
    draft.model.trim().length === 0 || draft.model.trim() === prevMeta.defaultModel
      ? nextMeta.defaultModel
      : draft.model;
  const apiKeyEnv =
    draft.apiKeyEnv.trim().length === 0 || draft.apiKeyEnv.trim() === prevMeta.defaultApiKeyEnv
      ? nextMeta.defaultApiKeyEnv
      : draft.apiKeyEnv;

  return {
    ...draft,
    protocol: nextProtocol,
    baseUrl,
    model,
    apiKeyEnv,
    workflowTemplateJson: nextMeta.supportsWorkflowTemplate ? draft.workflowTemplateJson : '',
    referenceWorkflowTemplateJson: nextMeta.supportsWorkflowTemplate
      ? draft.referenceWorkflowTemplateJson
      : '',
  };
}

/**
 * Validates optional ComfyUI API Workflow JSON (empty/whitespace means "use built-in template").
 */
export function validateWorkflowTemplateJson(
  raw: string,
): { readonly ok: true } | { readonly ok: false; readonly errorCode: 'INVALID_WORKFLOW_JSON' } {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: true };
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (!isPlainObject(parsed)) {
      return { ok: false, errorCode: 'INVALID_WORKFLOW_JSON' };
    }
    return { ok: true };
  } catch {
    return { ok: false, errorCode: 'INVALID_WORKFLOW_JSON' };
  }
}

/**
 * Validates and normalizes an editor draft into a schema-verified `ImageGenRouteConfig`.
 */
export function buildRouteConfigFromDraft(
  draft: Readonly<ImageRouteEditorDraft>,
): BuildRouteConfigResult {
  const id = draft.id.trim();
  if (!imageGenRouteIdSchema.safeParse(id).success) {
    return { ok: false, errorCode: 'INVALID_ROUTE_ID' };
  }

  const label = draft.label.trim();
  if (label.length === 0) {
    return { ok: false, errorCode: 'EMPTY_LABEL' };
  }

  const baseUrl = draft.baseUrl.trim();
  if (!isHttpOrHttpsUrl(baseUrl)) {
    return { ok: false, errorCode: 'INVALID_BASE_URL' };
  }

  const apiKeyEnv = draft.apiKeyEnv.trim();
  if (apiKeyEnv.length > 0 && !POSIX_ENV_VAR_PATTERN.test(apiKeyEnv)) {
    return { ok: false, errorCode: 'INVALID_API_KEY_ENV' };
  }

  const workflowRaw = draft.protocol === 'comfyui' ? draft.workflowTemplateJson.trim() : '';
  if (workflowRaw.length > 0 && !validateWorkflowTemplateJson(workflowRaw).ok) {
    return { ok: false, errorCode: 'INVALID_WORKFLOW_JSON' };
  }

  const refWorkflowRaw =
    draft.protocol === 'comfyui' ? draft.referenceWorkflowTemplateJson.trim() : '';
  if (refWorkflowRaw.length > 0 && !validateWorkflowTemplateJson(refWorkflowRaw).ok) {
    return { ok: false, errorCode: 'INVALID_WORKFLOW_JSON' };
  }

  const trimmedPromptGuide = draft.promptGuide.trim();
  if (trimmedPromptGuide.length > MAX_IMAGE_GEN_PROMPT_GUIDE_LENGTH) {
    return { ok: false, errorCode: 'PROMPT_GUIDE_TOO_LONG' };
  }

  const candidate = {
    id,
    label,
    protocol: draft.protocol,
    enabled: draft.enabled,
    baseUrl,
    model: draft.model.trim(),
    ...(apiKeyEnv.length > 0 ? { apiKeyEnv } : {}),
    ...(draft.defaultAspectRatio !== '' ? { defaultAspectRatio: draft.defaultAspectRatio } : {}),
    ...(workflowRaw.length > 0 ? { workflowTemplateJson: workflowRaw } : {}),
    ...(refWorkflowRaw.length > 0 ? { referenceWorkflowTemplateJson: refWorkflowRaw } : {}),
    ...(trimmedPromptGuide.length > 0 ? { promptGuide: trimmedPromptGuide } : {}),
  };

  const parsed = imageGenRouteConfigSchema.safeParse(candidate);
  if (!parsed.success) {
    return { ok: false, errorCode: 'INVALID_ROUTE_CONFIG' };
  }

  return { ok: true, value: parsed.data };
}

export function findReadyImageRoutes(
  snapshot: Readonly<ImageGenConfigSnapshot> | null,
): readonly ImageGenRouteStatus[] {
  if (snapshot === null) {
    return [];
  }
  return snapshot.routes.filter((entry) => entry.ready);
}

export function isImageMediaAsset(asset: Readonly<MediaAssetSummary>): boolean {
  return asset.mimeType.trim().toLowerCase().startsWith('image/');
}
