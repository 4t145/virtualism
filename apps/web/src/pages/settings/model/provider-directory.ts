import type {
  CredentialInfo,
  LlmConfigurableProvider,
  LlmNativeAuth,
  LlmProviderInfo,
  SettingsDescribeValue,
  SettingsNamespaceView,
  SettingsPathOpView,
} from '@deepseek-ai/dsh-api-remotes/client';
import { isPlainObject } from '@virtualism/shared';

type SettingsJsonValue = Extract<SettingsPathOpView, { op: 'set' }>['value'];

export const GOOGLE_AI_STUDIO_PROVIDER_ID = 'google';
export const GOOGLE_AI_STUDIO_CREDENTIAL_REF = 'GEMINI_API_KEY';

export const PI_AI_SETTINGS_NS = 'llm-pi-ai';

export const SUPPORTED_CUSTOM_PROTOCOLS = [
  'openai-completions',
  'openai-responses',
  'anthropic-messages',
  'google-generative-ai',
] as const;

export type CustomWireProtocol = (typeof SUPPORTED_CUSTOM_PROTOCOLS)[number];

export const COMMON_CREDENTIAL_REFS = [
  'DEEPSEEK_API_KEY',
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  GOOGLE_AI_STUDIO_CREDENTIAL_REF,
  'OPENROUTER_API_KEY',
  'GROQ_API_KEY',
  'XAI_API_KEY',
  'SILICONFLOW_API_KEY',
  'DASHSCOPE_API_KEY',
  'FAL_KEY',
] as const;

export const FEATURED_PROVIDER_ORDER = [
  'deepseek',
  'deepseek-official',
  'anthropic',
  'openai',
  'google',
  'openrouter',
  'xai',
  'groq',
  'mistral',
  'moonshotai-cn',
  'moonshotai',
  'minimax-cn',
  'minimax',
  'qwen-token-plan-cn',
  'qwen-token-plan',
] as const;

/** Maximum references accepted by a single `remote.credentials.describe` batch. */
export const MAX_CREDENTIAL_DESCRIBE_BATCH = 64;

const CREDENTIAL_REF_GRAMMAR = /^[A-Za-z_][A-Za-z0-9_]*$/;
const CUSTOM_ROUTE_ID_GRAMMAR = /^[a-z0-9][a-z0-9._-]{0,63}$/;

export interface ConfiguredRouteProfile {
  readonly apiKeyEnv?: string;
  readonly displayName?: string;
  readonly api?: string;
  readonly baseURL?: string;
  readonly modelIds: readonly string[];
}

export interface ProviderDirectoryRow {
  readonly provider: string;
  readonly displayName: string;
  readonly settingsNs: string;
  readonly settingsPath: readonly string[];
  readonly namespaceRevision?: number;
  readonly declared: boolean;
  readonly active: boolean;
  readonly configuredInSettings: boolean;
  readonly defaultBaseURL?: string;
  readonly credentialRef: string;
  readonly credentialInfo?: CredentialInfo;
  readonly nativeEnvRefs: readonly string[];
  readonly supportsOAuth: boolean;
  readonly profile: ConfiguredRouteProfile;
  readonly error?: string;
  readonly featuredRank: number;
}

export interface EnableProviderDraft {
  readonly settingsNs: string;
  readonly settingsPath: readonly string[];
  readonly expectedRevision?: number;
  readonly declared: boolean;
  readonly credentialRef?: string;
  readonly displayName?: string;
  readonly api?: string;
  readonly baseURL?: string;
  readonly modelIds?: readonly string[];
}

export interface DisableProviderTarget {
  readonly settingsNs: string;
  readonly settingsPath: readonly string[];
  readonly expectedRevision?: number;
}

export interface ProviderMutationPlan {
  readonly settingsNs: string;
  readonly expectedRevision?: number;
  readonly ops: SettingsPathOpView[];
}

export function isValidCredentialRef(value: string): boolean {
  return CREDENTIAL_REF_GRAMMAR.test(value.trim());
}

export function isValidCustomRouteId(value: string): boolean {
  return CUSTOM_ROUTE_ID_GRAMMAR.test(value.trim());
}

export function isCustomWireProtocol(value: string): value is CustomWireProtocol {
  return (SUPPORTED_CUSTOM_PROTOCOLS as readonly string[]).includes(value);
}

export function defaultProtocolForProvider(provider: string): CustomWireProtocol {
  if (provider === GOOGLE_AI_STUDIO_PROVIDER_ID) {
    return 'google-generative-ai';
  }
  if (provider === 'anthropic') {
    return 'anthropic-messages';
  }
  return 'openai-completions';
}

/**
 * Picks the canonical credential reference for a provider route:
 * 1. Explicit `profile.apiKeyEnv` when configured and valid
 * 2. An `*_API_KEY` entry in `nativeAuth.env` (e.g. `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`)
 * 3. First valid entry in `nativeAuth.env`
 * 4. Canonical `GEMINI_API_KEY` fallback for `google` or upper-snake fallback derived from `provider`
 */
export function deriveDefaultCredentialRef(
  provider: string,
  nativeAuth?: LlmNativeAuth,
  configuredApiKeyEnv?: string,
): string {
  if (configuredApiKeyEnv !== undefined && isValidCredentialRef(configuredApiKeyEnv)) {
    return configuredApiKeyEnv.trim();
  }
  const envList = nativeAuth?.env ?? [];
  const apiKeyMatch = envList.find((ref) => ref.endsWith('_API_KEY') && isValidCredentialRef(ref));
  if (apiKeyMatch !== undefined) {
    return apiKeyMatch;
  }
  const firstValid = envList.find((ref) => isValidCredentialRef(ref));
  if (firstValid !== undefined) {
    return firstValid;
  }
  if (provider === GOOGLE_AI_STUDIO_PROVIDER_ID) {
    return GOOGLE_AI_STUDIO_CREDENTIAL_REF;
  }
  const normalized = provider
    .trim()
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase();
  const base =
    normalized.length === 0
      ? 'CUSTOM_PROVIDER'
      : /^[0-9]/.test(normalized)
        ? `PROVIDER_${normalized}`
        : normalized;
  return base.endsWith('_API_KEY') ? base : `${base}_API_KEY`;
}

/**
 * Deduplicates valid credential reference names and splits them into batches
 * honoring `CredentialsController`'s 64-reference wire ceiling.
 */
export function chunkCredentialRefs(
  refs: readonly string[],
  batchSize = MAX_CREDENTIAL_DESCRIBE_BATCH,
): readonly (readonly string[])[] {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const raw of refs) {
    const trimmed = raw.trim();
    if (!isValidCredentialRef(trimmed) || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    unique.push(trimmed);
  }
  const chunks: string[][] = [];
  const step = Math.max(1, batchSize);
  for (let idx = 0; idx < unique.length; idx += step) {
    chunks.push(unique.slice(idx, idx + step));
  }
  return chunks;
}

export function parseModelIdList(raw: string): readonly string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(/[\n,]+/)) {
    const trimmed = part.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

function walkJsonPath(root: unknown, path: readonly string[]): unknown {
  let cursor: unknown = root;
  for (const key of path) {
    if (!isPlainObject(cursor) || !Object.hasOwn(cursor, key)) {
      return undefined;
    }
    cursor = cursor[key];
  }
  return cursor;
}

export function readConfiguredRouteProfile(
  nsView: SettingsNamespaceView | undefined,
  settingsPath: readonly string[],
): {
  readonly presentInUser: boolean;
  readonly profile: ConfiguredRouteProfile;
} {
  if (nsView === undefined) {
    return { presentInUser: false, profile: { modelIds: [] } };
  }

  const resolvedNode = walkJsonPath(nsView.value, settingsPath);
  const userNode = nsView.user !== undefined ? walkJsonPath(nsView.user, settingsPath) : undefined;

  const presentInUser =
    settingsPath.length === 0
      ? isPlainObject(userNode) &&
        (typeof userNode['apiKeyEnv'] === 'string' || typeof userNode['baseURL'] === 'string')
      : isPlainObject(userNode);

  if (!isPlainObject(resolvedNode)) {
    return { presentInUser, profile: { modelIds: [] } };
  }

  const apiKeyEnv =
    typeof resolvedNode['apiKeyEnv'] === 'string' && resolvedNode['apiKeyEnv'].trim().length > 0
      ? resolvedNode['apiKeyEnv'].trim()
      : undefined;
  const displayName =
    typeof resolvedNode['displayName'] === 'string' && resolvedNode['displayName'].trim().length > 0
      ? resolvedNode['displayName'].trim()
      : undefined;
  const api =
    typeof resolvedNode['api'] === 'string' && resolvedNode['api'].trim().length > 0
      ? resolvedNode['api'].trim()
      : undefined;
  const baseURL =
    typeof resolvedNode['baseURL'] === 'string' && resolvedNode['baseURL'].trim().length > 0
      ? resolvedNode['baseURL'].trim()
      : undefined;

  const modelIds: string[] = [];
  if (Array.isArray(resolvedNode['models'])) {
    for (const item of resolvedNode['models']) {
      if (isPlainObject(item) && typeof item['id'] === 'string' && item['id'].trim().length > 0) {
        modelIds.push(item['id'].trim());
      }
    }
  }

  return {
    presentInUser,
    profile: {
      ...(apiKeyEnv !== undefined ? { apiKeyEnv } : {}),
      ...(displayName !== undefined ? { displayName } : {}),
      ...(api !== undefined ? { api } : {}),
      ...(baseURL !== undefined ? { baseURL } : {}),
      modelIds,
    },
  };
}

/**
 * Builds a schema-valid `remote.settings.mutate` plan to activate or update a provider route.
 *
 * Enforces `@deepseek-ai/dsh-llm-pi-ai` profile constraints:
 * - Never writes empty strings (`baseURL: ""` or `displayName: ""`) or `provider` inside the profile value.
 * - For root-section namespaces (`settingsPath.length === 0`, e.g. `llm-deepseek`), mutates individual leaf keys
 *   instead of clobbering unrelated root configuration fields (`thinking`, `maxTokens`, etc.).
 */
export function buildEnableProviderMutation(
  draft: Readonly<EnableProviderDraft>,
): ProviderMutationPlan {
  const trimmedRef = draft.credentialRef?.trim();
  const trimmedDisplayName = draft.displayName?.trim();
  const trimmedApi = draft.api?.trim();
  const trimmedBaseUrl = draft.baseURL?.trim();
  const cleanModelIds = (draft.modelIds ?? [])
    .map((id) => id.trim())
    .filter((id, idx, arr) => id.length > 0 && arr.indexOf(id) === idx);

  if (draft.settingsPath.length === 0) {
    const ops: SettingsPathOpView[] = [];
    if (trimmedRef !== undefined && trimmedRef.length > 0) {
      ops.push({ op: 'set', path: ['apiKeyEnv'], value: trimmedRef });
    }
    if (trimmedBaseUrl !== undefined && trimmedBaseUrl.length > 0) {
      ops.push({ op: 'set', path: ['baseURL'], value: trimmedBaseUrl });
    } else {
      ops.push({ op: 'unset', path: ['baseURL'] });
    }
    return {
      settingsNs: draft.settingsNs,
      ...(draft.expectedRevision !== undefined ? { expectedRevision: draft.expectedRevision } : {}),
      ops,
    };
  }

  const profileValue: Record<string, SettingsJsonValue> = {};
  if (trimmedRef !== undefined && trimmedRef.length > 0) {
    profileValue['apiKeyEnv'] = trimmedRef;
  }
  if (draft.declared && trimmedDisplayName !== undefined && trimmedDisplayName.length > 0) {
    profileValue['displayName'] = trimmedDisplayName;
  }
  if (
    trimmedApi !== undefined &&
    trimmedApi.length > 0 &&
    (draft.declared || cleanModelIds.length > 0)
  ) {
    profileValue['api'] = trimmedApi;
  }
  if (trimmedBaseUrl !== undefined && trimmedBaseUrl.length > 0) {
    profileValue['baseURL'] = trimmedBaseUrl;
  }
  if (cleanModelIds.length > 0) {
    profileValue['models'] = cleanModelIds.map((id) => ({ id }));
  }

  return {
    settingsNs: draft.settingsNs,
    ...(draft.expectedRevision !== undefined ? { expectedRevision: draft.expectedRevision } : {}),
    ops: [
      {
        op: 'set',
        path: [...draft.settingsPath],
        value: profileValue,
      },
    ],
  };
}

export function buildDisableProviderMutation(
  target: Readonly<DisableProviderTarget>,
): ProviderMutationPlan {
  const ops: SettingsPathOpView[] =
    target.settingsPath.length === 0
      ? [
          { op: 'unset', path: ['apiKeyEnv'] },
          { op: 'unset', path: ['baseURL'] },
        ]
      : [{ op: 'unset', path: [...target.settingsPath] }];

  return {
    settingsNs: target.settingsNs,
    ...(target.expectedRevision !== undefined ? { expectedRevision: target.expectedRevision } : {}),
    ops,
  };
}

function computeFeaturedRank(providerId: string): number {
  const idx = (FEATURED_PROVIDER_ORDER as readonly string[]).indexOf(providerId);
  return idx === -1 ? 999 : idx;
}

export interface AssembleProviderDirectoryInput {
  readonly activeProviders: readonly LlmProviderInfo[];
  readonly configurableProviders: readonly LlmConfigurableProvider[];
  readonly settings: SettingsDescribeValue | null;
  readonly credentials: Readonly<Record<string, CredentialInfo>>;
}

/**
 * Joins `remote.llm.listProviders()`, `remote.llm.listConfigurableProviders()`,
 * `remote.settings.describe()`, and `remote.credentials.describe()` into a
 * deterministic, neutral directory sorted by live status, featured rank, and name.
 */
export function assembleProviderDirectory(
  input: Readonly<AssembleProviderDirectoryInput>,
): readonly ProviderDirectoryRow[] {
  const activeById = new Map<string, LlmProviderInfo>();
  for (const active of input.activeProviders) {
    activeById.set(active.id, active);
  }

  const nsByName = new Map<string, SettingsNamespaceView>();
  for (const ns of input.settings?.namespaces ?? []) {
    nsByName.set(ns.ns, ns);
  }

  const entries = new Map<string, LlmConfigurableProvider>();
  for (const item of input.configurableProviders) {
    entries.set(item.provider, item);
  }

  // Also surface user-declared custom routes stored under `llm-pi-ai.providers.*`
  // in case an entry failed validation before directory publication.
  const piAiNs = nsByName.get(PI_AI_SETTINGS_NS);
  const rawProvidersNode =
    piAiNs !== undefined ? walkJsonPath(piAiNs.value, ['providers']) : undefined;
  if (isPlainObject(rawProvidersNode)) {
    for (const [routeKey, rawProfile] of Object.entries(rawProvidersNode)) {
      if (!entries.has(routeKey) && isPlainObject(rawProfile)) {
        const display =
          typeof rawProfile['displayName'] === 'string' &&
          rawProfile['displayName'].trim().length > 0
            ? rawProfile['displayName'].trim()
            : routeKey;
        entries.set(routeKey, {
          provider: routeKey,
          displayName: display,
          settingsNs: PI_AI_SETTINGS_NS,
          settingsPath: ['providers', routeKey],
          declared: true,
        });
      }
    }
  }

  const rows: ProviderDirectoryRow[] = [];
  for (const entry of entries.values()) {
    const nsView = nsByName.get(entry.settingsNs);
    const { presentInUser, profile } = readConfiguredRouteProfile(nsView, entry.settingsPath);
    const credentialRef = deriveDefaultCredentialRef(
      entry.provider,
      entry.nativeAuth,
      profile.apiKeyEnv,
    );
    const credInfo = input.credentials[credentialRef];
    const activeInfo = activeById.get(entry.provider);
    const displayName = profile.displayName ?? activeInfo?.name ?? entry.displayName;

    rows.push({
      provider: entry.provider,
      displayName,
      settingsNs: entry.settingsNs,
      settingsPath: [...entry.settingsPath],
      ...(nsView !== undefined ? { namespaceRevision: nsView.revision } : {}),
      declared: entry.declared === true,
      active: activeInfo !== undefined,
      configuredInSettings: presentInUser,
      ...(entry.defaultBaseURL !== undefined ? { defaultBaseURL: entry.defaultBaseURL } : {}),
      credentialRef,
      ...(credInfo !== undefined ? { credentialInfo: credInfo } : {}),
      nativeEnvRefs: entry.nativeAuth?.env ?? [],
      supportsOAuth: entry.nativeAuth?.oauth === true,
      profile,
      ...(entry.error !== undefined ? { error: entry.error } : {}),
      featuredRank: computeFeaturedRank(entry.provider),
    });
  }

  rows.sort((left, right) => {
    // 1. Active or user-configured routes sort ahead of dormant routes.
    const leftLive = left.active || left.configuredInSettings;
    const rightLive = right.active || right.configuredInSettings;
    if (leftLive !== rightLive) {
      return leftLive ? -1 : 1;
    }

    // 2. Featured ecosystem providers sort by curated rank.
    if (left.featuredRank !== right.featuredRank) {
      return left.featuredRank - right.featuredRank;
    }

    // 3. Deterministic alphabetical tie-breaker.
    return left.displayName.localeCompare(right.displayName);
  });

  return rows;
}

export function isEnabledProviderRow(row: Readonly<ProviderDirectoryRow>): boolean {
  return row.active || row.configuredInSettings;
}

export function matchesProviderSearch(
  row: Readonly<ProviderDirectoryRow>,
  rawQuery: string,
): boolean {
  const query = rawQuery.trim().toLowerCase();
  if (query.length === 0) {
    return true;
  }
  return (
    row.provider.toLowerCase().includes(query) ||
    row.displayName.toLowerCase().includes(query) ||
    row.credentialRef.toLowerCase().includes(query) ||
    row.settingsNs.toLowerCase().includes(query)
  );
}

/**
 * Validates a preferred reasoning effort against a model's declared effort tiers.
 * Returns `undefined` when the model exposes no configurable effort tiers so the
 * host never receives an unsupported `reasoningEffort`.
 */
export function resolveEffortForModel(
  reasoning:
    | Readonly<{
        readonly efforts: readonly { readonly id: string }[];
        readonly defaultEffort?: string;
      }>
    | undefined,
  preferredEffort: string | undefined,
): string | undefined {
  if (reasoning === undefined || reasoning.efforts.length === 0) {
    return undefined;
  }
  if (
    preferredEffort !== undefined &&
    reasoning.efforts.some((effort) => effort.id === preferredEffort)
  ) {
    return preferredEffort;
  }
  if (
    reasoning.defaultEffort !== undefined &&
    reasoning.efforts.some((effort) => effort.id === reasoning.defaultEffort)
  ) {
    return reasoning.defaultEffort;
  }
  return reasoning.efforts[0]?.id;
}
