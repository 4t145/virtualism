import {
  isLlmGenerationParamsEmpty,
  type LlmGenerationParams,
  MAX_LLM_MAX_TOKENS,
  MAX_LLM_STOP_SEQUENCE_LENGTH,
  MAX_LLM_STOP_SEQUENCES,
  MAX_LLM_TEMPERATURE,
  MIN_LLM_MAX_TOKENS,
  MIN_LLM_TEMPERATURE,
  normalizeLlmGenerationParams,
} from '@virtualism/shared';

export const DEFAULT_CUSTOM_TEMPERATURE = 0.7 as const;
export const TEMPERATURE_STEP = 0.05 as const;

export const MAX_TOKENS_PRESETS = [2048, 4096, 8192, 16384, 32768] as const;

export type RequestParamsValidationErrorCode =
  | 'INVALID_TEMPERATURE'
  | 'INVALID_MAX_TOKENS'
  | 'TOO_MANY_STOP_SEQUENCES'
  | 'STOP_SEQUENCE_TOO_LONG';

export interface RequestParamsDraft {
  readonly temperatureEnabled: boolean;
  readonly temperatureValue: number;
  readonly temperatureText: string;
  readonly maxTokensText: string;
  readonly stopSequencesText: string;
}

export type BuildParamsDraftResult =
  | { readonly ok: true; readonly params: LlmGenerationParams }
  | { readonly ok: false; readonly errorCode: RequestParamsValidationErrorCode };

export function formatTemperatureDisplay(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return rounded.toFixed(2).replace(/0$/, '');
}

export function formatCompactTokenCount(tokens: number): string {
  if (tokens >= 1024 && tokens % 1024 === 0) {
    return `${tokens / 1024}K`;
  }
  return String(tokens);
}

export function formatStopSequencesText(sequences: readonly string[] | undefined): string {
  if (sequences === undefined || sequences.length === 0) {
    return '';
  }
  const hasComma = sequences.some((item) => item.includes(','));
  return sequences.join(hasComma ? '\n' : ', ');
}

export function parseStopSequencesText(raw: string): readonly string[] {
  const parts = raw.split(/[,\r\n]+/);
  const result: string[] = [];
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed.length > 0) {
      result.push(trimmed);
    }
  }
  return result;
}

export function createRequestParamsDraft(
  params: Readonly<LlmGenerationParams>,
): RequestParamsDraft {
  const temperatureEnabled = params.temperature !== undefined;
  const temperatureValue = params.temperature ?? DEFAULT_CUSTOM_TEMPERATURE;
  return {
    temperatureEnabled,
    temperatureValue,
    temperatureText: temperatureValue.toFixed(2),
    maxTokensText: params.maxTokens !== undefined ? String(params.maxTokens) : '',
    stopSequencesText: formatStopSequencesText(params.stopSequences),
  };
}

export function buildGenerationParamsFromDraft(
  draft: Readonly<RequestParamsDraft>,
): BuildParamsDraftResult {
  let temperature: number | undefined;
  if (draft.temperatureEnabled) {
    const parsedTemp = Number(draft.temperatureText.trim());
    if (
      draft.temperatureText.trim().length === 0 ||
      !Number.isFinite(parsedTemp) ||
      parsedTemp < MIN_LLM_TEMPERATURE ||
      parsedTemp > MAX_LLM_TEMPERATURE
    ) {
      return { ok: false, errorCode: 'INVALID_TEMPERATURE' };
    }
    temperature = Math.round(parsedTemp * 100) / 100;
  }

  let maxTokens: number | undefined;
  const trimmedMax = draft.maxTokensText.trim();
  if (trimmedMax.length > 0) {
    if (!/^\d+$/.test(trimmedMax)) {
      return { ok: false, errorCode: 'INVALID_MAX_TOKENS' };
    }
    const parsedMax = Number.parseInt(trimmedMax, 10);
    if (
      !Number.isSafeInteger(parsedMax) ||
      parsedMax < MIN_LLM_MAX_TOKENS ||
      parsedMax > MAX_LLM_MAX_TOKENS
    ) {
      return { ok: false, errorCode: 'INVALID_MAX_TOKENS' };
    }
    maxTokens = parsedMax;
  }

  const stopSequences = parseStopSequencesText(draft.stopSequencesText);
  if (stopSequences.length > MAX_LLM_STOP_SEQUENCES) {
    return { ok: false, errorCode: 'TOO_MANY_STOP_SEQUENCES' };
  }
  for (const seq of stopSequences) {
    if (seq.length > MAX_LLM_STOP_SEQUENCE_LENGTH) {
      return { ok: false, errorCode: 'STOP_SEQUENCE_TOO_LONG' };
    }
  }

  return {
    ok: true,
    params: normalizeLlmGenerationParams({
      ...(temperature !== undefined ? { temperature } : {}),
      ...(maxTokens !== undefined ? { maxTokens } : {}),
      ...(stopSequences.length > 0 ? { stopSequences } : {}),
    }),
  };
}

export function hasActiveGenerationParams(params: Readonly<LlmGenerationParams>): boolean {
  return !isLlmGenerationParamsEmpty(params);
}

export function areGenerationParamsEqual(
  left: Readonly<LlmGenerationParams>,
  right: Readonly<LlmGenerationParams>,
): boolean {
  const a = normalizeLlmGenerationParams(left);
  const b = normalizeLlmGenerationParams(right);
  if (a.temperature !== b.temperature || a.maxTokens !== b.maxTokens) {
    return false;
  }
  const aStops = a.stopSequences ?? [];
  const bStops = b.stopSequences ?? [];
  if (aStops.length !== bStops.length) {
    return false;
  }
  for (let i = 0; i < aStops.length; i += 1) {
    if (aStops[i] !== bStops[i]) {
      return false;
    }
  }
  return true;
}

export function validationErrorMessageId(code: RequestParamsValidationErrorCode): string {
  switch (code) {
    case 'INVALID_TEMPERATURE':
      return 'request-params-err-temperature';
    case 'INVALID_MAX_TOKENS':
      return 'request-params-err-max-tokens';
    case 'TOO_MANY_STOP_SEQUENCES':
      return 'request-params-err-stop-count';
    case 'STOP_SEQUENCE_TOO_LONG':
      return 'request-params-err-stop-length';
  }
}
