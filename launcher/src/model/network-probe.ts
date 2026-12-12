import { signal } from 'nsh';
import { assertNever, type LauncherHostAdapter } from './host-adapter';

export type ProxyMode = 'system' | 'custom' | 'direct';
export type ConcreteNodeMirrorId = 'npmmirror' | 'tuna' | 'official';
export type NodeMirrorPreference = 'auto' | ConcreteNodeMirrorId;
export type ConcreteNpmRegistryId = 'npmmirror' | 'official';
export type NpmRegistryPreference = 'auto' | ConcreteNpmRegistryId;

export interface NodeMirror {
  readonly id: ConcreteNodeMirrorId;
  /** Root of a `nodejs.org/dist`-shaped tree (`index.json`, `<version>/SHASUMS256.txt`, archives). */
  readonly baseUrl: string;
  readonly probeUrl: string;
}

export interface NpmRegistry {
  readonly id: ConcreteNpmRegistryId;
  readonly registryUrl: string;
  readonly probeUrl: string;
}

/** Canonical fallback order; `official` is last so domestic mirrors win ties and failures. */
export const NODE_MIRROR_IDS: readonly ConcreteNodeMirrorId[] = ['npmmirror', 'tuna', 'official'];
export const NPM_REGISTRY_IDS: readonly ConcreteNpmRegistryId[] = ['npmmirror', 'official'];

export const NODE_MIRRORS: Readonly<Record<ConcreteNodeMirrorId, NodeMirror>> = {
  npmmirror: {
    id: 'npmmirror',
    baseUrl: 'https://npmmirror.com/mirrors/node',
    probeUrl: 'https://npmmirror.com/mirrors/node/index.tab',
  },
  tuna: {
    id: 'tuna',
    baseUrl: 'https://mirrors.tuna.tsinghua.edu.cn/nodejs-release',
    probeUrl: 'https://mirrors.tuna.tsinghua.edu.cn/nodejs-release/index.tab',
  },
  official: {
    id: 'official',
    baseUrl: 'https://nodejs.org/dist',
    probeUrl: 'https://nodejs.org/dist/index.tab',
  },
};

export const NPM_REGISTRIES: Readonly<Record<ConcreteNpmRegistryId, NpmRegistry>> = {
  npmmirror: {
    id: 'npmmirror',
    registryUrl: 'https://registry.npmmirror.com',
    probeUrl: 'https://registry.npmmirror.com/-/ping',
  },
  official: {
    id: 'official',
    registryUrl: 'https://registry.npmjs.org',
    probeUrl: 'https://registry.npmjs.org/-/ping',
  },
};

/** Loopback plus domestic hosts that must never be tunnelled through an overseas proxy. */
export const DEFAULT_NO_PROXY =
  '127.0.0.1,localhost,::1,*.local,*.cn,api.deepseek.com,npmmirror.com,.npmmirror.com,mirrors.tuna.tsinghua.edu.cn';
const LOOPBACK_NO_PROXY = '127.0.0.1,localhost,::1';

const PROXY_ENV_NAMES = [
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'ALL_PROXY',
  'http_proxy',
  'https_proxy',
  'all_proxy',
] as const;
const SYSTEM_PROXY_LOOKUP_ORDER = [
  'HTTPS_PROXY',
  'HTTP_PROXY',
  'ALL_PROXY',
  'https_proxy',
  'http_proxy',
  'all_proxy',
] as const;
const PROXY_PROTOCOLS: ReadonlySet<string> = new Set(['http:', 'https:', 'socks5:', 'socks5h:']);

export interface EndpointProbeSample {
  readonly ok: boolean;
  readonly latencyMs: number | null;
}

export interface ReadyNetworkProbeState {
  readonly kind: 'ready';
  readonly nodeMirrors: Readonly<Record<ConcreteNodeMirrorId, EndpointProbeSample>>;
  readonly npmRegistries: Readonly<Record<ConcreteNpmRegistryId, EndpointProbeSample>>;
  readonly fastestNodeMirror: ConcreteNodeMirrorId | null;
  readonly fastestNpmRegistry: ConcreteNpmRegistryId | null;
  readonly detectedSystemProxy: string | null;
}

export type NetworkProbeState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'probing' }
  | ReadyNetworkProbeState;

export function isProxyMode(value: unknown): value is ProxyMode {
  return value === 'system' || value === 'custom' || value === 'direct';
}

export function isNodeMirrorPreference(value: unknown): value is NodeMirrorPreference {
  return value === 'auto' || value === 'npmmirror' || value === 'tuna' || value === 'official';
}

export function isNpmRegistryPreference(value: unknown): value is NpmRegistryPreference {
  return value === 'auto' || value === 'npmmirror' || value === 'official';
}

export function parseProxyUrl(raw: string): URL | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || /\s/.test(trimmed)) {
    return null;
  }
  const parsed = URL.parse(trimmed);
  if (parsed === null || !PROXY_PROTOCOLS.has(parsed.protocol) || parsed.hostname.length === 0) {
    return null;
  }
  return parsed;
}

function readEnvValue(
  hostAdapter: Pick<LauncherHostAdapter, 'env'>,
  name: string,
): string | undefined {
  const value = hostAdapter.env(name)?.trim();
  return value !== undefined && value.length > 0 ? value : undefined;
}

export function detectSystemProxy(hostAdapter: Pick<LauncherHostAdapter, 'env'>): string | null {
  for (const name of SYSTEM_PROXY_LOOKUP_ORDER) {
    const value = readEnvValue(hostAdapter, name);
    if (value !== undefined) {
      return value;
    }
  }
  return null;
}

function pickFastest<K extends string>(
  ids: readonly K[],
  samples: Readonly<Record<K, EndpointProbeSample>>,
): K | null {
  let best: { readonly id: K; readonly latencyMs: number } | null = null;
  for (const id of ids) {
    const sample = samples[id];
    if (!sample.ok || sample.latencyMs === null) {
      continue;
    }
    if (best === null || sample.latencyMs < best.latencyMs) {
      best = { id, latencyMs: sample.latencyMs };
    }
  }
  return best?.id ?? null;
}

async function probeEndpoint(
  hostAdapter: Pick<LauncherHostAdapter, 'probeUrlHead'>,
  url: string,
  timeoutMs: number | undefined,
): Promise<EndpointProbeSample> {
  const result = await hostAdapter.probeUrlHead(url, timeoutMs);
  return { ok: result.ok, latencyMs: result.ok ? result.latencyMs : null };
}

/** Probes every Node mirror and npm registry concurrently with HTTP HEAD and ranks by RTT. */
export async function runNetworkProbe(
  hostAdapter: Pick<LauncherHostAdapter, 'probeUrlHead' | 'env'>,
  timeoutMs?: number,
): Promise<ReadyNetworkProbeState> {
  const [npmmirror, tuna, official, npmNpmmirror, npmOfficial] = await Promise.all([
    probeEndpoint(hostAdapter, NODE_MIRRORS.npmmirror.probeUrl, timeoutMs),
    probeEndpoint(hostAdapter, NODE_MIRRORS.tuna.probeUrl, timeoutMs),
    probeEndpoint(hostAdapter, NODE_MIRRORS.official.probeUrl, timeoutMs),
    probeEndpoint(hostAdapter, NPM_REGISTRIES.npmmirror.probeUrl, timeoutMs),
    probeEndpoint(hostAdapter, NPM_REGISTRIES.official.probeUrl, timeoutMs),
  ]);
  const nodeMirrors = { npmmirror, tuna, official };
  const npmRegistries = { npmmirror: npmNpmmirror, official: npmOfficial };
  return {
    kind: 'ready',
    nodeMirrors,
    npmRegistries,
    fastestNodeMirror: pickFastest(NODE_MIRROR_IDS, nodeMirrors),
    fastestNpmRegistry: pickFastest(NPM_REGISTRY_IDS, npmRegistries),
    detectedSystemProxy: detectSystemProxy(hostAdapter),
  };
}

/**
 * Orders Node mirrors for download attempts. An explicit choice goes first with the remaining
 * mirrors as fallback; `auto` ranks reachable mirrors by measured RTT, then unreachable ones in
 * canonical order. Every mirror (including `official`) always appears so failover is exhaustive.
 */
export function resolveOrderedNodeMirrors(
  preference: NodeMirrorPreference,
  probeState: NetworkProbeState,
): readonly ConcreteNodeMirrorId[] {
  if (preference !== 'auto') {
    return [preference, ...NODE_MIRROR_IDS.filter((id) => id !== preference)];
  }
  if (probeState.kind !== 'ready') {
    return NODE_MIRROR_IDS;
  }
  const reachable = NODE_MIRROR_IDS.filter((id) => probeState.nodeMirrors[id].ok).sort(
    (left, right) =>
      (probeState.nodeMirrors[left].latencyMs ?? Number.POSITIVE_INFINITY) -
      (probeState.nodeMirrors[right].latencyMs ?? Number.POSITIVE_INFINITY),
  );
  const unreachable = NODE_MIRROR_IDS.filter((id) => !probeState.nodeMirrors[id].ok);
  return [...reachable, ...unreachable];
}

export function resolveEffectiveNpmRegistryUrl(
  preference: NpmRegistryPreference,
  probeState: NetworkProbeState,
): string {
  if (preference !== 'auto') {
    return NPM_REGISTRIES[preference].registryUrl;
  }
  if (probeState.kind === 'ready' && probeState.fastestNpmRegistry !== null) {
    return NPM_REGISTRIES[probeState.fastestNpmRegistry].registryUrl;
  }
  return NPM_REGISTRIES.official.registryUrl;
}

function mergeNoProxyLists(...lists: readonly (string | undefined)[]): string {
  const merged: string[] = [];
  for (const list of lists) {
    for (const entry of (list ?? '').split(',')) {
      const trimmed = entry.trim();
      if (trimmed.length > 0 && !merged.includes(trimmed)) {
        merged.push(trimmed);
      }
    }
  }
  return merged.join(',');
}

export interface ChildNetworkSettings {
  readonly proxyMode: ProxyMode;
  readonly proxyUrl: string;
  readonly npmRegistry: NpmRegistryPreference;
}

export interface ChildNetworkEnv {
  readonly env: Readonly<Record<string, string>>;
  readonly unsetEnv: readonly string[];
}

/**
 * Builds the proxy and registry environment for the Node 24 host child. Node 24's built-in
 * `fetch` ignores `HTTP(S)_PROXY` unless `NODE_USE_ENV_PROXY=1`, so the flag is set whenever a
 * proxy is in effect, alongside a `NO_PROXY` list that keeps loopback traffic (and, for custom
 * proxies, domestic hosts) direct.
 * @see https://nodejs.org/api/cli.html#node_use_env_proxy1
 */
export function buildChildNetworkEnv(
  settings: Readonly<ChildNetworkSettings>,
  probeState: NetworkProbeState,
  hostAdapter: Pick<LauncherHostAdapter, 'env'>,
): ChildNetworkEnv {
  const env: Record<string, string> = {
    NPM_CONFIG_REGISTRY: resolveEffectiveNpmRegistryUrl(settings.npmRegistry, probeState),
  };
  const existingNoProxy =
    readEnvValue(hostAdapter, 'NO_PROXY') ?? readEnvValue(hostAdapter, 'no_proxy');

  switch (settings.proxyMode) {
    case 'direct':
      return { env, unsetEnv: [...PROXY_ENV_NAMES, 'NODE_USE_ENV_PROXY'] };
    case 'custom': {
      const proxyUrl = settings.proxyUrl.trim();
      if (parseProxyUrl(proxyUrl) === null) {
        return { env, unsetEnv: [] };
      }
      env['HTTP_PROXY'] = proxyUrl;
      env['HTTPS_PROXY'] = proxyUrl;
      env['NODE_USE_ENV_PROXY'] = '1';
      env['NO_PROXY'] = mergeNoProxyLists(existingNoProxy, DEFAULT_NO_PROXY);
      // Lowercase variants take precedence over uppercase in curl/undici; drop stale host values.
      return { env, unsetEnv: ['http_proxy', 'https_proxy', 'all_proxy', 'ALL_PROXY', 'no_proxy'] };
    }
    case 'system': {
      if (detectSystemProxy(hostAdapter) === null) {
        return { env, unsetEnv: [] };
      }
      env['NODE_USE_ENV_PROXY'] = '1';
      env['NO_PROXY'] = mergeNoProxyLists(existingNoProxy, LOOPBACK_NO_PROXY);
      return { env, unsetEnv: [] };
    }
    default:
      return assertNever(settings.proxyMode);
  }
}

export interface NetworkProber {
  readonly state: () => NetworkProbeState;
  /** Starts a fresh probe, or joins the one already in flight. */
  probe(timeoutMs?: number): Promise<ReadyNetworkProbeState>;
  /** Resolves the current `ready` state, probing first when none exists yet. */
  ensureReady(timeoutMs?: number): Promise<ReadyNetworkProbeState>;
}

export function createNetworkProber(
  hostAdapter: Pick<LauncherHostAdapter, 'probeUrlHead' | 'env'>,
): NetworkProber {
  const probeState = signal<NetworkProbeState>({ kind: 'idle' });
  let inFlight: Promise<ReadyNetworkProbeState> | null = null;

  function probe(timeoutMs?: number): Promise<ReadyNetworkProbeState> {
    if (inFlight !== null) {
      return inFlight;
    }
    probeState.set({ kind: 'probing' });
    const pending = runNetworkProbe(hostAdapter, timeoutMs).then((ready) => {
      probeState.set(ready);
      return ready;
    });
    inFlight = pending.finally(() => {
      inFlight = null;
    });
    return inFlight;
  }

  function ensureReady(timeoutMs?: number): Promise<ReadyNetworkProbeState> {
    const current = probeState();
    if (current.kind === 'ready') {
      return Promise.resolve(current);
    }
    return probe(timeoutMs);
  }

  return {
    state: () => probeState(),
    probe,
    ensureReady,
  };
}
