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
  readonly referenceImages?: readonly string[];
}

interface NormalizedComfyWorkflowVars {
  readonly prompt: string;
  readonly negativePrompt: string;
  readonly width: number;
  readonly height: number;
  readonly seed: number;
  readonly model: string;
  readonly ref1: string;
  readonly ref2: string;
  readonly ref3: string;
  readonly ref4: string;
  readonly hasReference: boolean;
}

function normalizeComfyWorkflowVars(
  vars: Readonly<ComfyWorkflowVars>,
): NormalizedComfyWorkflowVars {
  const list =
    vars.referenceImages !== undefined
      ? vars.referenceImages
      : vars.referenceImage.length > 0
        ? [vars.referenceImage]
        : [];
  const ref1 = list[0] ?? vars.referenceImage ?? '';
  const ref2 = list[1] ?? '';
  const ref3 = list[2] ?? '';
  const ref4 = list[3] ?? '';
  return {
    prompt: vars.prompt,
    negativePrompt: vars.negativePrompt,
    width: vars.width,
    height: vars.height,
    seed: vars.seed,
    model: vars.model,
    ref1,
    ref2,
    ref3,
    ref4,
    hasReference: ref1.length > 0,
  };
}

function substituteWorkflowObject(
  record: Readonly<Record<string, unknown>>,
  vars: Readonly<NormalizedComfyWorkflowVars>,
): JsonObject {
  const out: Record<string, JsonValue> = {};
  for (const [k, v] of Object.entries(record)) {
    if (Object.hasOwn(record, k)) {
      out[k] = substituteWorkflowValue(v, vars);
    }
  }
  return out;
}

function substituteWorkflowValue(
  value: unknown,
  vars: Readonly<NormalizedComfyWorkflowVars>,
): JsonValue {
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
    if (value === '{{has_reference_image}}') {
      return vars.hasReference;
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
    if (value === '{{reference_image}}' || value === '{{reference_image_1}}') {
      return vars.ref1;
    }
    if (value === '{{reference_image_2}}') {
      return vars.ref2;
    }
    if (value === '{{reference_image_3}}') {
      return vars.ref3;
    }
    if (value === '{{reference_image_4}}') {
      return vars.ref4;
    }
    return value
      .replaceAll('{{prompt}}', vars.prompt)
      .replaceAll('{{negative_prompt}}', vars.negativePrompt)
      .replaceAll('{{width}}', String(vars.width))
      .replaceAll('{{height}}', String(vars.height))
      .replaceAll('{{seed}}', String(vars.seed))
      .replaceAll('{{model}}', vars.model)
      .replaceAll('{{has_reference_image}}', String(vars.hasReference))
      .replaceAll('{{reference_image}}', vars.ref1)
      .replaceAll('{{reference_image_1}}', vars.ref1)
      .replaceAll('{{reference_image_2}}', vars.ref2)
      .replaceAll('{{reference_image_3}}', vars.ref3)
      .replaceAll('{{reference_image_4}}', vars.ref4);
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

const SINGLE_IMAGE_PREPROCESS_CLASSES: ReadonlySet<string> = new Set([
  'ImageScale',
  'ImageScaleBy',
  'ImageScaleToTotalPixels',
  'ImageCrop',
  'ImagePadForOutpaint',
  'GetImageSize',
  'VAEEncode',
]);

function isComfyNodeLinkTuple(value: unknown): value is readonly [string, number] {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    typeof value[0] === 'string' &&
    typeof value[1] === 'number'
  );
}

/**
 * Prunes unpopulated `LoadImage` / `LoadImageMask` slots (where `inputs.image` evaluated
 * to `""`) and their single-input image preprocessing wrappers, disconnecting those
 * pruned links from downstream multi-reference consumers (e.g. `TextEncodeMOSSImageEdit`
 * `images.image_1..3`) so one 4-reference template runs cleanly with 1, 2, 3, or 4 images.
 */
function pruneEmptyReferenceImageBranches(graph: JsonObject): JsonObject {
  const prunedNodeIds = new Set<string>();

  for (const [nodeId, nodeVal] of Object.entries(graph)) {
    if (!isPlainObject(nodeVal)) {
      continue;
    }
    const classType = nodeVal['class_type'];
    const inputs = nodeVal['inputs'];
    if (
      (classType === 'LoadImage' || classType === 'LoadImageMask') &&
      isPlainObject(inputs) &&
      typeof inputs['image'] === 'string' &&
      inputs['image'].trim().length === 0
    ) {
      prunedNodeIds.add(nodeId);
    }
  }

  if (prunedNodeIds.size === 0) {
    return graph;
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (const [nodeId, nodeVal] of Object.entries(graph)) {
      if (prunedNodeIds.has(nodeId) || !isPlainObject(nodeVal)) {
        continue;
      }
      const classType = nodeVal['class_type'];
      const inputs = nodeVal['inputs'];
      if (
        typeof classType === 'string' &&
        SINGLE_IMAGE_PREPROCESS_CLASSES.has(classType) &&
        isPlainObject(inputs)
      ) {
        const primaryLink = inputs['image'] ?? inputs['pixels'];
        if (isComfyNodeLinkTuple(primaryLink) && prunedNodeIds.has(primaryLink[0])) {
          prunedNodeIds.add(nodeId);
          changed = true;
        }
      }
    }
  }

  const cleanedGraph: Record<string, JsonValue> = {};
  for (const [nodeId, nodeVal] of Object.entries(graph)) {
    if (prunedNodeIds.has(nodeId)) {
      continue;
    }
    if (!isPlainObject(nodeVal) || !isPlainObject(nodeVal['inputs'])) {
      cleanedGraph[nodeId] = nodeVal;
      continue;
    }
    const rawInputs = nodeVal['inputs'];
    const cleanedInputs: Record<string, JsonValue> = {};
    for (const [inputKey, inputVal] of Object.entries(rawInputs)) {
      if (isComfyNodeLinkTuple(inputVal) && prunedNodeIds.has(inputVal[0])) {
        continue;
      }
      cleanedInputs[inputKey] = inputVal;
    }
    cleanedGraph[nodeId] = {
      ...nodeVal,
      inputs: cleanedInputs,
    };
  }
  return cleanedGraph;
}

/**
 * Parses a ComfyUI API-format workflow JSON template, substitutes placeholders
 * safely inside the JSON AST so quotes or newlines in user prompts never corrupt JSON syntax,
 * and prunes any unpopulated optional reference-image loader branches.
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
  const normalizedVars = normalizeComfyWorkflowVars(vars);
  return pruneEmptyReferenceImageBranches(substituteWorkflowObject(parsed, normalizedVars));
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

    const uploadedRefNames: string[] = [];
    for (let idx = 0; idx < request.referenceImages.length; idx += 1) {
      const refBlob = request.referenceImages[idx];
      if (refBlob === undefined) {
        continue;
      }
      const form = new FormData();
      const ext = mimeTypeToFileExtension(refBlob.mimeType);
      const blob = new Blob([toArrayBufferCopy(refBlob.bytes)], { type: refBlob.mimeType });
      const fileLabel =
        request.referenceImages.length === 1
          ? `virtualism-ref.${ext}`
          : `virtualism-ref-${idx + 1}.${ext}`;
      form.append('image', blob, fileLabel);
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
        uploadedRefNames.push(sub.length > 0 ? `${sub}/${uploadJson['name']}` : uploadJson['name']);
      }
    }

    const dims = aspectRatioToDimensions(request.aspectRatio);
    const seed = request.seed ?? randomInt(1, 2_147_483_647);
    const refTemplate = request.route.referenceWorkflowTemplateJson;
    const baseTemplate = request.route.workflowTemplateJson;
    const templateJson =
      uploadedRefNames.length > 0 && refTemplate !== undefined && refTemplate.trim().length > 0
        ? refTemplate
        : baseTemplate !== undefined && baseTemplate.trim().length > 0
          ? baseTemplate
          : DEFAULT_COMFYUI_WORKFLOW_TEMPLATE;

    const graph = renderComfyWorkflowGraph(templateJson, {
      prompt: request.prompt,
      negativePrompt: request.negativePrompt ?? '',
      width: dims.width,
      height: dims.height,
      seed,
      model: request.model,
      referenceImage: uploadedRefNames[0] ?? '',
      referenceImages: uploadedRefNames,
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
    // Do not arm a default wall-clock deadline so heavy local/Colab workflows run until
    // completion, provider failure, or cooperative AbortSignal cancellation unless opted in.
    const rawPollTimeoutMs =
      request.pollTimeoutMs ?? readNumberExtraParam(request.route.extraParams, 'pollTimeoutMs');
    const pollTimeoutMs =
      rawPollTimeoutMs !== undefined && Number.isFinite(rawPollTimeoutMs) && rawPollTimeoutMs > 0
        ? rawPollTimeoutMs
        : undefined;
    const deadlineMs = pollTimeoutMs !== undefined ? Date.now() + pollTimeoutMs : undefined;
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

      if (deadlineMs !== undefined && pollTimeoutMs !== undefined && Date.now() >= deadlineMs) {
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
