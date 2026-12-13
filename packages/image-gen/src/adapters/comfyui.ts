import { randomInt, randomUUID } from 'node:crypto';
import { MAX_SINGLE_MEDIA_UPLOAD_BYTES } from '@virtualism/assets';
import {
  aspectRatioToDimensions,
  DomainError,
  isPlainObject,
  type JsonObject,
  type JsonValue,
} from '@virtualism/shared';
import {
  type ImageProtocolAdapter,
  type ImageProtocolRequest,
  type ImageProtocolResult,
  mimeTypeToFileExtension,
  readBoundedResponseBytes,
  readHttpErrorDetail,
  readNumberExtraParam,
  sleepWithSignal,
  toArrayBufferCopy,
} from '../adapters.ts';

export const DEFAULT_COMFYUI_POLL_INTERVAL_MS = 1000;
export const DEFAULT_COMFYUI_POLL_TIMEOUT_MS = 120_000;

export const DEFAULT_COMFYUI_WORKFLOW_TEMPLATE: string = JSON.stringify(
  {
    '3': {
      class_type: 'KSampler',
      inputs: {
        seed: '{{seed}}',
        steps: 20,
        cfg: 7,
        sampler_name: 'euler',
        scheduler: 'normal',
        denoise: 1,
        model: ['4', 0],
        positive: ['6', 0],
        negative: ['7', 0],
        latent_image: ['5', 0],
      },
    },
    '4': {
      class_type: 'CheckpointLoaderSimple',
      inputs: {
        ckpt_name: '{{model}}',
      },
    },
    '5': {
      class_type: 'EmptyLatentImage',
      inputs: {
        width: '{{width}}',
        height: '{{height}}',
        batch_size: 1,
      },
    },
    '6': {
      class_type: 'CLIPTextEncode',
      inputs: {
        text: '{{prompt}}',
        clip: ['4', 1],
      },
    },
    '7': {
      class_type: 'CLIPTextEncode',
      inputs: {
        text: '{{negative_prompt}}',
        clip: ['4', 1],
      },
    },
    '8': {
      class_type: 'VAEDecode',
      inputs: {
        samples: ['3', 0],
        vae: ['4', 2],
      },
    },
    '9': {
      class_type: 'SaveImage',
      inputs: {
        filename_prefix: 'Virtualism',
        images: ['8', 0],
      },
    },
  },
  null,
  2,
);

export interface ComfyWorkflowVars {
  readonly prompt: string;
  readonly negativePrompt: string;
  readonly width: number;
  readonly height: number;
  readonly seed: number;
  readonly model: string;
  readonly referenceImage: string;
}

function substituteWorkflowObject(
  record: Readonly<Record<string, unknown>>,
  vars: Readonly<ComfyWorkflowVars>,
): JsonObject {
  const out: Record<string, JsonValue> = {};
  for (const [k, v] of Object.entries(record)) {
    if (Object.hasOwn(record, k)) {
      out[k] = substituteWorkflowValue(v, vars);
    }
  }
  return out;
}

function substituteWorkflowValue(value: unknown, vars: Readonly<ComfyWorkflowVars>): JsonValue {
  if (typeof value === 'string') {
    if (value === '{{width}}') {
      return vars.width;
    }
    if (value === '{{height}}') {
      return vars.height;
    }
    if (value === '{{seed}}') {
      return vars.seed;
    }
    if (value === '{{prompt}}') {
      return vars.prompt;
    }
    if (value === '{{negative_prompt}}') {
      return vars.negativePrompt;
    }
    if (value === '{{model}}') {
      return vars.model;
    }
    if (value === '{{reference_image}}') {
      return vars.referenceImage;
    }
    return value
      .replaceAll('{{prompt}}', vars.prompt)
      .replaceAll('{{negative_prompt}}', vars.negativePrompt)
      .replaceAll('{{width}}', String(vars.width))
      .replaceAll('{{height}}', String(vars.height))
      .replaceAll('{{seed}}', String(vars.seed))
      .replaceAll('{{model}}', vars.model)
      .replaceAll('{{reference_image}}', vars.referenceImage);
  }
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => substituteWorkflowValue(item, vars));
  }
  if (isPlainObject(value)) {
    return substituteWorkflowObject(value, vars);
  }
  return null;
}

/**
 * Parses a ComfyUI API-format workflow JSON template and substitutes placeholders
 * safely inside the JSON AST so quotes or newlines in user prompts never corrupt JSON syntax.
 *
 * @throws {DomainError} `INVALID_COMFYUI_WORKFLOW`
 */
export function renderComfyWorkflowGraph(
  templateJson: string,
  vars: Readonly<ComfyWorkflowVars>,
): JsonObject {
  let parsed: unknown;
  try {
    parsed = JSON.parse(templateJson);
  } catch (error) {
    throw new DomainError(
      'INVALID_COMFYUI_WORKFLOW',
      'ComfyUI workflow template must be valid JSON',
      { cause: error },
    );
  }
  if (!isPlainObject(parsed)) {
    throw new DomainError(
      'INVALID_COMFYUI_WORKFLOW',
      'ComfyUI workflow template must be a JSON object mapping node IDs to node definitions',
    );
  }
  return substituteWorkflowObject(parsed, vars);
}

interface ComfyOutputImageRef {
  readonly filename: string;
  readonly subfolder: string;
  readonly type: string;
}

function findFirstOutputImage(
  historyEntry: Readonly<Record<string, unknown>>,
): ComfyOutputImageRef | undefined {
  const outputs = historyEntry['outputs'];
  if (!isPlainObject(outputs)) {
    return undefined;
  }
  for (const nodeOut of Object.values(outputs)) {
    if (!isPlainObject(nodeOut) || !Array.isArray(nodeOut['images'])) {
      continue;
    }
    for (const image of nodeOut['images']) {
      if (!isPlainObject(image) || typeof image['filename'] !== 'string') {
        continue;
      }
      const filename = image['filename'].trim();
      if (filename.length === 0) {
        continue;
      }
      const subfolder = typeof image['subfolder'] === 'string' ? image['subfolder'] : '';
      const type =
        typeof image['type'] === 'string' && image['type'].length > 0 ? image['type'] : 'output';
      return { filename, subfolder, type };
    }
  }
  return undefined;
}

/**
 * Protocol Family 4b: Local ComfyUI (`/upload/image` + `/prompt` API workflow + `/history` polling + `/view`).
 */
export const comfyUiAdapter: ImageProtocolAdapter = {
  protocol: 'comfyui',

  async generate(request: Readonly<ImageProtocolRequest>): Promise<ImageProtocolResult> {
    request.signal.throwIfAborted();

    const baseUrl = request.route.baseUrl.replace(/\/+$/, '');
    const authHeaders: Record<string, string> = {};
    if (request.apiKey !== undefined && request.apiKey.length > 0) {
      authHeaders['authorization'] = `Bearer ${request.apiKey}`;
    }

    let uploadedRefName = '';
    const firstRef = request.referenceImages[0];
    if (firstRef !== undefined) {
      const form = new FormData();
      const ext = mimeTypeToFileExtension(firstRef.mimeType);
      const blob = new Blob([toArrayBufferCopy(firstRef.bytes)], { type: firstRef.mimeType });
      form.append('image', blob, `virtualism-ref.${ext}`);
      form.append('overwrite', 'true');

      const uploadResp = await request.fetchImpl(`${baseUrl}/upload/image`, {
        method: 'POST',
        headers: authHeaders,
        body: form,
        signal: request.signal,
      });
      request.signal.throwIfAborted();
      if (!uploadResp.ok) {
        const detail = await readHttpErrorDetail(uploadResp);
        throw new DomainError(
          'IMAGE_GEN_PROVIDER_ERROR',
          `ComfyUI reference image upload failed: ${detail}`,
        );
      }
      const uploadJson: unknown = await uploadResp.json();
      request.signal.throwIfAborted();
      if (isPlainObject(uploadJson) && typeof uploadJson['name'] === 'string') {
        const sub =
          typeof uploadJson['subfolder'] === 'string' ? uploadJson['subfolder'].trim() : '';
        uploadedRefName = sub.length > 0 ? `${sub}/${uploadJson['name']}` : uploadJson['name'];
      }
    }

    const dims = aspectRatioToDimensions(request.aspectRatio);
    const seed = request.seed ?? randomInt(1, 2_147_483_647);
    const templateJson =
      request.route.workflowTemplateJson !== undefined &&
      request.route.workflowTemplateJson.trim().length > 0
        ? request.route.workflowTemplateJson
        : DEFAULT_COMFYUI_WORKFLOW_TEMPLATE;

    const graph = renderComfyWorkflowGraph(templateJson, {
      prompt: request.prompt,
      negativePrompt: request.negativePrompt ?? '',
      width: dims.width,
      height: dims.height,
      seed,
      model: request.model,
      referenceImage: uploadedRefName,
    });

    const submitResp = await request.fetchImpl(`${baseUrl}/prompt`, {
      method: 'POST',
      headers: {
        ...authHeaders,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        prompt: graph,
        client_id: randomUUID(),
      }),
      signal: request.signal,
    });
    request.signal.throwIfAborted();
    if (!submitResp.ok) {
      const detail = await readHttpErrorDetail(submitResp);
      throw new DomainError('IMAGE_GEN_PROVIDER_ERROR', `ComfyUI /prompt failed: ${detail}`);
    }

    const submitJson: unknown = await submitResp.json();
    request.signal.throwIfAborted();
    const promptId =
      isPlainObject(submitJson) &&
      typeof submitJson['prompt_id'] === 'string' &&
      submitJson['prompt_id'].trim().length > 0
        ? submitJson['prompt_id'].trim()
        : undefined;
    if (promptId === undefined) {
      throw new DomainError(
        'IMAGE_GEN_INVALID_RESPONSE',
        'ComfyUI /prompt response did not include prompt_id',
      );
    }

    const pollIntervalMs =
      request.pollIntervalMs ??
      readNumberExtraParam(request.route.extraParams, 'pollIntervalMs') ??
      DEFAULT_COMFYUI_POLL_INTERVAL_MS;
    const pollTimeoutMs =
      request.pollTimeoutMs ??
      readNumberExtraParam(request.route.extraParams, 'pollTimeoutMs') ??
      DEFAULT_COMFYUI_POLL_TIMEOUT_MS;
    const deadlineMs = Date.now() + pollTimeoutMs;
    const historyUrl = `${baseUrl}/history/${encodeURIComponent(promptId)}`;

    let outputImage: ComfyOutputImageRef | undefined;
    while (outputImage === undefined) {
      request.signal.throwIfAborted();
      const historyResp = await request.fetchImpl(historyUrl, {
        method: 'GET',
        headers: authHeaders,
        signal: request.signal,
      });
      request.signal.throwIfAborted();
      if (!historyResp.ok) {
        const detail = await readHttpErrorDetail(historyResp);
        throw new DomainError(
          'IMAGE_GEN_PROVIDER_ERROR',
          `ComfyUI /history poll failed for "${promptId}": ${detail}`,
        );
      }

      const historyJson: unknown = await historyResp.json();
      request.signal.throwIfAborted();
      const entry =
        isPlainObject(historyJson) && isPlainObject(historyJson[promptId])
          ? historyJson[promptId]
          : undefined;

      if (entry !== undefined) {
        const statusObj = isPlainObject(entry['status']) ? entry['status'] : undefined;
        if (statusObj?.['status_str'] === 'error') {
          throw new DomainError(
            'IMAGE_GEN_TASK_FAILED',
            `ComfyUI workflow "${promptId}" failed during execution`,
          );
        }
        outputImage = findFirstOutputImage(entry);
        if (outputImage !== undefined) {
          break;
        }
        if (statusObj?.['completed'] === true) {
          throw new DomainError(
            'IMAGE_GEN_EMPTY_OUTPUT',
            `ComfyUI workflow "${promptId}" completed without producing any output images`,
          );
        }
      }

      if (Date.now() >= deadlineMs) {
        throw new DomainError(
          'IMAGE_GEN_TIMEOUT',
          `ComfyUI workflow "${promptId}" timed out after ${pollTimeoutMs}ms`,
        );
      }

      await sleepWithSignal(pollIntervalMs, request.signal);
    }

    const viewParams = new URLSearchParams({
      filename: outputImage.filename,
      subfolder: outputImage.subfolder,
      type: outputImage.type,
    });
    const viewResp = await request.fetchImpl(`${baseUrl}/view?${viewParams.toString()}`, {
      method: 'GET',
      headers: authHeaders,
      signal: request.signal,
    });
    request.signal.throwIfAborted();
    if (!viewResp.ok) {
      const detail = await readHttpErrorDetail(viewResp);
      throw new DomainError(
        'IMAGE_GEN_DOWNLOAD_FAILED',
        `ComfyUI /view download failed: ${detail}`,
      );
    }

    const bytes = await readBoundedResponseBytes(
      viewResp,
      MAX_SINGLE_MEDIA_UPLOAD_BYTES,
      request.signal,
    );
    return { bytes };
  },
};
