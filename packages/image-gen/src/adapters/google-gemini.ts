import { DomainError, isPlainObject } from '@virtualism/shared';
import {
  decodeImageBase64,
  type ImageProtocolAdapter,
  type ImageProtocolRequest,
  type ImageProtocolResult,
  readHttpErrorDetail,
} from '../adapters.ts';

function readInlineImagePart(
  part: Readonly<Record<string, unknown>>,
): { readonly data: string; readonly mimeType?: string } | undefined {
  const inlineRaw = part['inlineData'] ?? part['inline_data'];
  if (!isPlainObject(inlineRaw)) {
    return undefined;
  }
  const data = inlineRaw['data'];
  if (typeof data !== 'string' || data.trim().length === 0) {
    return undefined;
  }
  const mimeRaw = inlineRaw['mimeType'] ?? inlineRaw['mime_type'];
  const mimeType = typeof mimeRaw === 'string' && mimeRaw.trim().length > 0 ? mimeRaw : undefined;
  return {
    data,
    ...(mimeType !== undefined ? { mimeType } : {}),
  };
}

/**
 * Protocol Family 2: Google Gemini native multimodal image generation (`:generateContent`)
 * supporting multi-image reference `inlineData` parts and native `imageConfig.aspectRatio`.
 */
export const googleGeminiAdapter: ImageProtocolAdapter = {
  protocol: 'google-gemini',

  async generate(request: Readonly<ImageProtocolRequest>): Promise<ImageProtocolResult> {
    request.signal.throwIfAborted();

    if (request.apiKey === undefined || request.apiKey.length === 0) {
      throw new DomainError(
        'IMAGE_GEN_CREDENTIAL_MISSING',
        `Google Gemini route "${request.route.id}" requires an API key`,
      );
    }

    const baseUrl = request.route.baseUrl.replace(/\/+$/, '');
    const endpoint = `${baseUrl}/models/${encodeURIComponent(request.model)}:generateContent`;
    const fullPrompt =
      request.negativePrompt !== undefined && request.negativePrompt.trim().length > 0
        ? `${request.prompt}\n\nAvoid: ${request.negativePrompt.trim()}`
        : request.prompt;

    const parts: Array<Record<string, unknown>> = request.referenceImages.map((img) => ({
      inlineData: {
        mimeType: img.mimeType,
        data: Buffer.from(img.bytes).toString('base64'),
      },
    }));
    parts.push({ text: fullPrompt });

    const body = {
      contents: [
        {
          role: 'user',
          parts,
        },
      ],
      generationConfig: {
        responseModalities: ['TEXT', 'IMAGE'],
        imageConfig: {
          aspectRatio: request.aspectRatio,
        },
      },
    };

    const response = await request.fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': request.apiKey,
      },
      body: JSON.stringify(body),
      signal: request.signal,
    });

    request.signal.throwIfAborted();
    if (!response.ok) {
      const detail = await readHttpErrorDetail(response);
      throw new DomainError(
        'IMAGE_GEN_PROVIDER_ERROR',
        `Google Gemini image request failed: ${detail}`,
      );
    }

    const payload: unknown = await response.json();
    request.signal.throwIfAborted();
    if (!isPlainObject(payload)) {
      throw new DomainError(
        'IMAGE_GEN_INVALID_RESPONSE',
        'Google Gemini image response must be a JSON object',
      );
    }

    const candidates = Array.isArray(payload['candidates']) ? payload['candidates'] : [];
    const firstCandidate = candidates[0];
    if (!isPlainObject(firstCandidate)) {
      const feedback = isPlainObject(payload['promptFeedback'])
        ? payload['promptFeedback']
        : undefined;
      const blockReason =
        typeof feedback?.['blockReason'] === 'string' ? feedback['blockReason'] : undefined;
      throw new DomainError(
        'IMAGE_GEN_EMPTY_OUTPUT',
        blockReason !== undefined
          ? `Google Gemini blocked image generation (${blockReason})`
          : 'Google Gemini returned no candidates',
      );
    }

    const content = isPlainObject(firstCandidate['content'])
      ? firstCandidate['content']
      : undefined;
    const responseParts = Array.isArray(content?.['parts']) ? content['parts'] : [];

    let imageData: { readonly data: string; readonly mimeType?: string } | undefined;
    const textChunks: string[] = [];

    for (const part of responseParts) {
      if (!isPlainObject(part)) {
        continue;
      }
      if (imageData === undefined) {
        imageData = readInlineImagePart(part);
      }
      if (typeof part['text'] === 'string' && part['text'].trim().length > 0) {
        textChunks.push(part['text'].trim());
      }
    }

    if (imageData === undefined) {
      const finishReason =
        typeof firstCandidate['finishReason'] === 'string'
          ? firstCandidate['finishReason']
          : undefined;
      const textNote = textChunks.length > 0 ? `: ${textChunks.join(' ').slice(0, 200)}` : '';
      throw new DomainError(
        'IMAGE_GEN_EMPTY_OUTPUT',
        finishReason !== undefined
          ? `Google Gemini returned no image part (finishReason=${finishReason})${textNote}`
          : `Google Gemini returned no image part${textNote}`,
      );
    }

    const bytes = decodeImageBase64(imageData.data);
    const revisedPrompt = textChunks.length > 0 ? textChunks.join('\n') : undefined;
    return {
      bytes,
      ...(imageData.mimeType !== undefined ? { mimeType: imageData.mimeType } : {}),
      ...(revisedPrompt !== undefined ? { revisedPrompt } : {}),
    };
  },
};
