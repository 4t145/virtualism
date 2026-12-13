import { aspectRatioToOpenAiSize, DomainError, isPlainObject } from '@virtualism/shared';
import {
  decodeImageBase64,
  downloadGeneratedImageBytes,
  type ImageProtocolAdapter,
  type ImageProtocolRequest,
  type ImageProtocolResult,
  mimeTypeToFileExtension,
  readBooleanExtraParam,
  readHttpErrorDetail,
  readStringExtraParam,
  toArrayBufferCopy,
} from '../adapters.ts';

function isGptImageModel(model: string): boolean {
  return model.trim().toLowerCase().includes('gpt-image');
}

function isOfficialOpenAiModel(model: string): boolean {
  const lower = model.trim().toLowerCase();
  return lower.includes('gpt-image') || lower.includes('dall-e');
}

function combinePromptForOpenAi(prompt: string, negativePrompt: string | undefined): string {
  if (negativePrompt === undefined || negativePrompt.trim().length === 0) {
    return prompt;
  }
  return `${prompt}\n\nAvoid: ${negativePrompt.trim()}`;
}

async function parseOpenAiImageResponse(
  payload: unknown,
  request: Readonly<ImageProtocolRequest>,
): Promise<ImageProtocolResult> {
  if (!isPlainObject(payload)) {
    throw new DomainError(
      'IMAGE_GEN_INVALID_RESPONSE',
      'OpenAI-compatible image response must be a JSON object',
    );
  }

  const dataList = Array.isArray(payload['data'])
    ? payload['data']
    : Array.isArray(payload['images'])
      ? payload['images']
      : undefined;

  const firstItem = dataList?.[0];
  if (!isPlainObject(firstItem)) {
    throw new DomainError(
      'IMAGE_GEN_EMPTY_OUTPUT',
      'OpenAI-compatible image provider returned no image entries',
    );
  }

  const revisedPrompt =
    typeof firstItem['revised_prompt'] === 'string' && firstItem['revised_prompt'].trim().length > 0
      ? firstItem['revised_prompt'].trim()
      : undefined;

  if (typeof firstItem['b64_json'] === 'string' && firstItem['b64_json'].trim().length > 0) {
    const bytes = decodeImageBase64(firstItem['b64_json']);
    return {
      bytes,
      ...(revisedPrompt !== undefined ? { revisedPrompt } : {}),
    };
  }

  if (typeof firstItem['url'] === 'string' && firstItem['url'].trim().length > 0) {
    const bytes = await downloadGeneratedImageBytes(firstItem['url'].trim(), request);
    return {
      bytes,
      ...(revisedPrompt !== undefined ? { revisedPrompt } : {}),
    };
  }

  throw new DomainError(
    'IMAGE_GEN_EMPTY_OUTPUT',
    'OpenAI-compatible image entry contained neither b64_json nor url',
  );
}

/**
 * Protocol Family 1: OpenAI `/images/generations` & `/images/edits` (compatible with OpenAI
 * `gpt-image-*` / `dall-e-3`, SiliconFlow Flux/Kolors, OneAPI, LiteLLM, and OpenAI-compatible proxies).
 */
export const openAiImagesAdapter: ImageProtocolAdapter = {
  protocol: 'openai-images',

  async generate(request: Readonly<ImageProtocolRequest>): Promise<ImageProtocolResult> {
    request.signal.throwIfAborted();

    const baseUrl = request.route.baseUrl.replace(/\/+$/, '');
    const size =
      readStringExtraParam(request.route.extraParams, 'sizeOverride') ??
      aspectRatioToOpenAiSize(request.aspectRatio, request.model);
    const useEdits =
      request.referenceImages.length > 0 &&
      readBooleanExtraParam(request.route.extraParams, 'useEditsEndpoint') !== false;
    const gptImage = isGptImageModel(request.model);
    const officialOpenAi = isOfficialOpenAiModel(request.model);

    const headers: Record<string, string> = {};
    if (request.apiKey !== undefined && request.apiKey.length > 0) {
      headers['authorization'] = `Bearer ${request.apiKey}`;
    }

    let response: Response;
    if (useEdits) {
      const form = new FormData();
      form.append('model', request.model);
      form.append('prompt', combinePromptForOpenAi(request.prompt, request.negativePrompt));
      form.append('size', size);
      if (!gptImage) {
        form.append('response_format', 'b64_json');
      }

      const imageFieldName = request.referenceImages.length > 1 ? 'image[]' : 'image';
      for (let i = 0; i < request.referenceImages.length; i += 1) {
        const ref = request.referenceImages[i];
        if (ref === undefined) {
          continue;
        }
        const ext = mimeTypeToFileExtension(ref.mimeType);
        const blob = new Blob([toArrayBufferCopy(ref.bytes)], { type: ref.mimeType });
        form.append(imageFieldName, blob, `reference-${i + 1}.${ext}`);
      }

      response = await request.fetchImpl(`${baseUrl}/images/edits`, {
        method: 'POST',
        headers,
        body: form,
        signal: request.signal,
      });
    } else {
      const body: Record<string, unknown> = {
        model: request.model,
        prompt: officialOpenAi
          ? combinePromptForOpenAi(request.prompt, request.negativePrompt)
          : request.prompt,
        size,
        n: 1,
        ...(!gptImage ? { response_format: 'b64_json' } : {}),
        ...(!officialOpenAi && request.negativePrompt !== undefined
          ? { negative_prompt: request.negativePrompt }
          : {}),
        ...(!officialOpenAi && request.seed !== undefined ? { seed: request.seed } : {}),
      };

      headers['content-type'] = 'application/json';
      response = await request.fetchImpl(`${baseUrl}/images/generations`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: request.signal,
      });
    }

    request.signal.throwIfAborted();
    if (!response.ok) {
      const detail = await readHttpErrorDetail(response);
      throw new DomainError(
        'IMAGE_GEN_PROVIDER_ERROR',
        `OpenAI-compatible image request failed: ${detail}`,
      );
    }

    const payload: unknown = await response.json();
    request.signal.throwIfAborted();
    return parseOpenAiImageResponse(payload, request);
  },
};
