import { assertNever, DomainError, type ImageAspectRatio, isPlainObject } from '@virtualism/shared';
import {
  downloadGeneratedImageBytes,
  type ImageProtocolAdapter,
  type ImageProtocolRequest,
  type ImageProtocolResult,
  readHttpErrorDetail,
  readNumberExtraParam,
  sleepWithSignal,
} from '../adapters.ts';

export const DEFAULT_DASHSCOPE_POLL_INTERVAL_MS = 1500;

export function aspectRatioToDashScopeSize(aspectRatio: ImageAspectRatio): string {
  switch (aspectRatio) {
    case '1:1':
      return '1024*1024';
    case '3:4':
      return '768*1024';
    case '4:3':
      return '1024*768';
    case '16:9':
      return '1280*720';
    case '9:16':
      return '720*1280';
    default:
      return assertNever(aspectRatio);
  }
}

/**
 * Protocol Family 3: Alibaba DashScope (Tongyi Wanxiang / Qwen-Image) asynchronous task
 * submission (`X-DashScope-Async: enable`) + cooperative `AbortSignal` task polling.
 */
export const dashScopeAsyncAdapter: ImageProtocolAdapter = {
  protocol: 'dashscope-async',

  async generate(request: Readonly<ImageProtocolRequest>): Promise<ImageProtocolResult> {
    request.signal.throwIfAborted();

    if (request.apiKey === undefined || request.apiKey.length === 0) {
      throw new DomainError(
        'IMAGE_GEN_CREDENTIAL_MISSING',
        `DashScope route "${request.route.id}" requires an API key`,
      );
    }

    const baseUrl = request.route.baseUrl.replace(/\/+$/, '');
    const size = aspectRatioToDashScopeSize(request.aspectRatio);
    const ref0 = request.referenceImages[0];

    const submitBody = {
      model: request.model,
      input: {
        prompt: request.prompt,
        ...(request.negativePrompt !== undefined
          ? { negative_prompt: request.negativePrompt }
          : {}),
        ...(ref0 !== undefined
          ? {
              ref_img: `data:${ref0.mimeType};base64,${Buffer.from(ref0.bytes).toString('base64')}`,
            }
          : {}),
      },
      parameters: {
        size,
        n: 1,
        ...(request.seed !== undefined ? { seed: request.seed } : {}),
      },
    };

    const submitResp = await request.fetchImpl(
      `${baseUrl}/api/v1/services/aigc/text2image/image-synthesis`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${request.apiKey}`,
          'x-dashscope-async': 'enable',
        },
        body: JSON.stringify(submitBody),
        signal: request.signal,
      },
    );

    request.signal.throwIfAborted();
    if (!submitResp.ok) {
      const detail = await readHttpErrorDetail(submitResp);
      throw new DomainError(
        'IMAGE_GEN_PROVIDER_ERROR',
        `DashScope task submission failed: ${detail}`,
      );
    }

    const submitJson: unknown = await submitResp.json();
    request.signal.throwIfAborted();
    const submitOutput =
      isPlainObject(submitJson) && isPlainObject(submitJson['output'])
        ? submitJson['output']
        : undefined;
    const taskId =
      typeof submitOutput?.['task_id'] === 'string' && submitOutput['task_id'].trim().length > 0
        ? submitOutput['task_id'].trim()
        : undefined;
    if (taskId === undefined) {
      throw new DomainError(
        'IMAGE_GEN_INVALID_RESPONSE',
        'DashScope async submission response did not include output.task_id',
      );
    }

    const pollIntervalMs =
      request.pollIntervalMs ??
      readNumberExtraParam(request.route.extraParams, 'pollIntervalMs') ??
      DEFAULT_DASHSCOPE_POLL_INTERVAL_MS;
    // Do not arm a default wall-clock deadline; poll cooperatively until completion, failure,
    // or AbortSignal cancellation unless an explicit positive pollTimeoutMs is configured.
    const rawPollTimeoutMs =
      request.pollTimeoutMs ?? readNumberExtraParam(request.route.extraParams, 'pollTimeoutMs');
    const pollTimeoutMs =
      rawPollTimeoutMs !== undefined && Number.isFinite(rawPollTimeoutMs) && rawPollTimeoutMs > 0
        ? rawPollTimeoutMs
        : undefined;
    const deadlineMs = pollTimeoutMs !== undefined ? Date.now() + pollTimeoutMs : undefined;
    const taskUrl = `${baseUrl}/api/v1/tasks/${encodeURIComponent(taskId)}`;

    while (true) {
      request.signal.throwIfAborted();
      const pollResp = await request.fetchImpl(taskUrl, {
        method: 'GET',
        headers: {
          authorization: `Bearer ${request.apiKey}`,
        },
        signal: request.signal,
      });

      request.signal.throwIfAborted();
      if (!pollResp.ok) {
        const detail = await readHttpErrorDetail(pollResp);
        throw new DomainError(
          'IMAGE_GEN_PROVIDER_ERROR',
          `DashScope task poll failed for "${taskId}": ${detail}`,
        );
      }

      const pollJson: unknown = await pollResp.json();
      request.signal.throwIfAborted();
      const output =
        isPlainObject(pollJson) && isPlainObject(pollJson['output'])
          ? pollJson['output']
          : undefined;
      const status = typeof output?.['task_status'] === 'string' ? output['task_status'] : '';

      if (status === 'SUCCEEDED') {
        const results = Array.isArray(output?.['results']) ? output['results'] : [];
        const firstResult = results[0];
        if (!isPlainObject(firstResult) || typeof firstResult['url'] !== 'string') {
          throw new DomainError(
            'IMAGE_GEN_EMPTY_OUTPUT',
            `DashScope task "${taskId}" succeeded without an image URL`,
          );
        }
        const bytes = await downloadGeneratedImageBytes(firstResult['url'].trim(), request);
        const actualPrompt =
          typeof firstResult['actual_prompt'] === 'string' &&
          firstResult['actual_prompt'].trim().length > 0
            ? firstResult['actual_prompt'].trim()
            : undefined;
        return {
          bytes,
          ...(actualPrompt !== undefined ? { revisedPrompt: actualPrompt } : {}),
        };
      }

      if (status === 'FAILED' || status === 'CANCELED' || status === 'UNKNOWN') {
        const errCode = typeof output?.['code'] === 'string' ? output['code'] : status;
        const errMessage =
          typeof output?.['message'] === 'string'
            ? output['message']
            : `DashScope task "${taskId}" ended with status ${status}`;
        throw new DomainError(
          'IMAGE_GEN_TASK_FAILED',
          `DashScope error (${errCode}): ${errMessage}`,
        );
      }

      if (deadlineMs !== undefined && pollTimeoutMs !== undefined && Date.now() >= deadlineMs) {
        throw new DomainError(
          'IMAGE_GEN_TIMEOUT',
          `DashScope task "${taskId}" timed out after ${pollTimeoutMs}ms`,
        );
      }

      await sleepWithSignal(pollIntervalMs, request.signal);
    }
  },
};
