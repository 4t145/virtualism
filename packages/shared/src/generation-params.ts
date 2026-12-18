import { z } from 'zod';

export const MIN_LLM_TEMPERATURE = 0 as const;
export const MAX_LLM_TEMPERATURE = 2 as const;
export const MIN_LLM_MAX_TOKENS = 256 as const;
export const MAX_LLM_MAX_TOKENS = 262144 as const;
export const MAX_LLM_STOP_SEQUENCES = 4 as const;
export const MAX_LLM_STOP_SEQUENCE_LENGTH = 64 as const;

export interface LlmGenerationParams {
  readonly temperature?: number;
  readonly maxTokens?: number;
  readonly stopSequences?: readonly string[];
}

export interface LlmGenerationParamsSnapshot {
  readonly globalDefaults: LlmGenerationParams;
  readonly sessionOverrides?: LlmGenerationParams;
  readonly effective: LlmGenerationParams;
}

export function normalizeLlmGenerationParams(
  params: Readonly<LlmGenerationParams> | null | undefined,
): LlmGenerationParams {
  if (params === null || params === undefined) {
    return {};
  }
  const stopSequences =
    params.stopSequences !== undefined && params.stopSequences.length > 0
      ? [...params.stopSequences]
      : undefined;
  return {
    ...(params.temperature !== undefined ? { temperature: params.temperature } : {}),
    ...(params.maxTokens !== undefined ? { maxTokens: params.maxTokens } : {}),
    ...(stopSequences !== undefined ? { stopSequences } : {}),
  };
}

export function isLlmGenerationParamsEmpty(
  params: Readonly<LlmGenerationParams> | null | undefined,
): boolean {
  if (params === null || params === undefined) {
    return true;
  }
  return (
    params.temperature === undefined &&
    params.maxTokens === undefined &&
    (params.stopSequences === undefined || params.stopSequences.length === 0)
  );
}

export function resolveEffectiveLlmGenerationParams(
  globalDefaults: Readonly<LlmGenerationParams>,
  sessionOverrides?: Readonly<LlmGenerationParams>,
): LlmGenerationParams {
  const normGlobal = normalizeLlmGenerationParams(globalDefaults);
  if (sessionOverrides === undefined) {
    return normGlobal;
  }
  const normSession = normalizeLlmGenerationParams(sessionOverrides);
  const temperature = normSession.temperature ?? normGlobal.temperature;
  const maxTokens = normSession.maxTokens ?? normGlobal.maxTokens;
  const stopSequences = normSession.stopSequences ?? normGlobal.stopSequences;
  return {
    ...(temperature !== undefined ? { temperature } : {}),
    ...(maxTokens !== undefined ? { maxTokens } : {}),
    ...(stopSequences !== undefined ? { stopSequences: [...stopSequences] } : {}),
  };
}

export const llmGenerationParamsSchema: z.ZodType<LlmGenerationParams> = z
  .object({
    temperature: z.number().finite().min(MIN_LLM_TEMPERATURE).max(MAX_LLM_TEMPERATURE).optional(),
    maxTokens: z.number().int().min(MIN_LLM_MAX_TOKENS).max(MAX_LLM_MAX_TOKENS).optional(),
    stopSequences: z
      .array(z.string().min(1).max(MAX_LLM_STOP_SEQUENCE_LENGTH))
      .max(MAX_LLM_STOP_SEQUENCES)
      .optional(),
  })
  .strict()
  .transform(
    (raw): LlmGenerationParams =>
      normalizeLlmGenerationParams({
        ...(raw.temperature !== undefined ? { temperature: raw.temperature } : {}),
        ...(raw.maxTokens !== undefined ? { maxTokens: raw.maxTokens } : {}),
        ...(raw.stopSequences !== undefined ? { stopSequences: raw.stopSequences } : {}),
      }),
  );

export const llmGenerationParamsSnapshotSchema: z.ZodType<LlmGenerationParamsSnapshot> = z
  .object({
    globalDefaults: llmGenerationParamsSchema,
    sessionOverrides: llmGenerationParamsSchema.optional(),
    effective: llmGenerationParamsSchema,
  })
  .transform(
    (raw): LlmGenerationParamsSnapshot => ({
      globalDefaults: raw.globalDefaults,
      ...(raw.sessionOverrides !== undefined && !isLlmGenerationParamsEmpty(raw.sessionOverrides)
        ? { sessionOverrides: raw.sessionOverrides }
        : {}),
      effective: raw.effective,
    }),
  );
