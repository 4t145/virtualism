import { aspectRatioToDimensions, DomainError, isPlainObject } from '@virtualism/shared';
import {
  decodeImageBase64,
  type ImageProtocolAdapter,
  type ImageProtocolRequest,
  type ImageProtocolResult,
  readHttpErrorDetail,
  readNumberExtraParam,
  readStringExtraParam,
} from '../adapters.ts';

const DEFAULT_SD_WEBUI_STEPS = 24;
const DEFAULT_SD_WEBUI_CFG_SCALE = 7;
const DEFAULT_SD_WEBUI_DENOISING_STRENGTH = 0.65;

/**
 * Protocol Family 4a: Local Stable Diffusion WebUI / Forge (`/sdapi/v1/txt2img` & `/sdapi/v1/img2img`).
 * Connects directly to the user-configured local/LAN `route.baseUrl` (keyless by default).
 */
export const sdWebUiAdapter: ImageProtocolAdapter = {
  protocol: 'sd-webui',

  async generate(request: Readonly<ImageProtocolRequest>): Promise<ImageProtocolResult> {
    request.signal.throwIfAborted();

    const baseUrl = request.route.baseUrl.replace(/\/+$/, '');
    const dims = aspectRatioToDimensions(request.aspectRatio);
    const steps =
      readNumberExtraParam(request.route.extraParams, 'steps') ?? DEFAULT_SD_WEBUI_STEPS;
    const cfgScale =
      readNumberExtraParam(request.route.extraParams, 'cfgScale') ?? DEFAULT_SD_WEBUI_CFG_SCALE;
    const denoisingStrength =
      readNumberExtraParam(request.route.extraParams, 'denoisingStrength') ??
      DEFAULT_SD_WEBUI_DENOISING_STRENGTH;
    const samplerName = readStringExtraParam(request.route.extraParams, 'samplerName');

    const headers: Record<string, string> = {
      'content-type': 'application/json',
    };
    if (request.apiKey !== undefined && request.apiKey.length > 0) {
      headers['authorization'] = `Bearer ${request.apiKey}`;
    }

    const isImg2Img = request.referenceImages.length > 0;
    const endpoint = isImg2Img ? `${baseUrl}/sdapi/v1/img2img` : `${baseUrl}/sdapi/v1/txt2img`;

    const body: Record<string, unknown> = {
      prompt: request.prompt,
      negative_prompt: request.negativePrompt ?? '',
      width: dims.width,
      height: dims.height,
      steps,
      cfg_scale: cfgScale,
      seed: request.seed ?? -1,
      ...(samplerName !== undefined ? { sampler_name: samplerName } : {}),
      ...(request.model.trim().length > 0
        ? { override_settings: { sd_model_checkpoint: request.model.trim() } }
        : {}),
      ...(isImg2Img
        ? {
            init_images: request.referenceImages.map((img) =>
              Buffer.from(img.bytes).toString('base64'),
            ),
            denoising_strength: denoisingStrength,
          }
        : {}),
    };

    const response = await request.fetchImpl(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: request.signal,
    });

    request.signal.throwIfAborted();
    if (!response.ok) {
      const detail = await readHttpErrorDetail(response);
      throw new DomainError('IMAGE_GEN_PROVIDER_ERROR', `SD WebUI request failed: ${detail}`);
    }

    const payload: unknown = await response.json();
    request.signal.throwIfAborted();
    if (!isPlainObject(payload) || !Array.isArray(payload['images'])) {
      throw new DomainError(
        'IMAGE_GEN_INVALID_RESPONSE',
        'SD WebUI response did not contain an images array',
      );
    }

    const firstImage = payload['images'][0];
    if (typeof firstImage !== 'string' || firstImage.trim().length === 0) {
      throw new DomainError('IMAGE_GEN_EMPTY_OUTPUT', 'SD WebUI returned an empty images array');
    }

    return {
      bytes: decodeImageBase64(firstImage),
    };
  },
};
