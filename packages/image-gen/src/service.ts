import { type Context, Service } from '@deepseek-ai/cordis';
import {
  credentialRef,
  credentialRefConfigured,
  isCredentialRefName,
  normalizeApiKey,
  resolveCredentialRef,
} from '@deepseek-ai/dsh-credentials';
import {
  AUTO_IMAGE_ROUTE_ID,
  DEFAULT_IMAGE_ASPECT_RATIO,
  DomainError,
  extractCasSha256,
  type ImageGenConfigSnapshot,
  type ImageGenGenerateInput,
  type ImageGenGenerateOutput,
  type ImageGenRouteConfig,
  type ImageGenRouteStatus,
  imageGenGenerateInputSchema,
  isCasAssetUri,
  type VirtualismAssetsServiceFace,
  type VirtualismDbServiceFace,
  type VirtualismImageGenFace,
} from '@virtualism/shared';
import {
  BUILTIN_IMAGE_PROTOCOL_ADAPTERS,
  type ImageProtocolAdapter,
  type ReferenceImageBlob,
} from './adapters.ts';
import { ImageGenRouteStore } from './store.ts';

export interface ImageGenCredentialResolver {
  resolve(envName: string, signal: AbortSignal): Promise<string | undefined>;
  isConfigured(envName: string, signal: AbortSignal): Promise<boolean>;
}

export interface VirtualismImageGenServiceOptions {
  readonly db: VirtualismDbServiceFace;
  readonly assets: VirtualismAssetsServiceFace;
  readonly fetchImpl?: typeof fetch;
  readonly credentialResolver?: ImageGenCredentialResolver;
  /** Optional explicit env map used instead of `process.env` when no DSH credentials service is mounted. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly allowPrivateNetworkForTesting?: boolean;
  readonly pollIntervalMs?: number;
  readonly pollTimeoutMs?: number;
  readonly clock?: () => number;
}

const MAX_DERIVED_LABEL_LENGTH = 48;

function deriveLabelFromPrompt(prompt: string): string {
  const collapsed = prompt.replace(/\s+/g, ' ').trim();
  if (collapsed.length === 0) {
    return 'generated-image';
  }
  return collapsed.slice(0, MAX_DERIVED_LABEL_LENGTH);
}

function resolveEffectiveRouteId(
  defaultRouteId: string,
  routes: readonly ImageGenRouteStatus[],
): string | undefined {
  if (defaultRouteId !== AUTO_IMAGE_ROUTE_ID) {
    const matched = routes.find((entry) => entry.route.id === defaultRouteId);
    return matched?.ready === true ? matched.route.id : undefined;
  }

  // Smart `auto` resolution: prefer enabled cloud routes with configured credentials first,
  // then fall back to explicitly enabled keyless local routes (SD WebUI / ComfyUI).
  const cloudReady = routes.find((entry) => entry.ready && entry.route.apiKeyEnv !== undefined);
  if (cloudReady !== undefined) {
    return cloudReady.route.id;
  }
  const localReady = routes.find((entry) => entry.ready);
  return localReady?.route.id;
}

/**
 * First-class Cordis capability service (`ctx.virtualismImageGen`) orchestrating route
 * persistence, DSH credential lookup, CAS reference hydration, pluggable protocol adapter
 * dispatch, and automatic CAS persistence of generated artwork.
 */
export class VirtualismImageGenService extends Service implements VirtualismImageGenFace {
  readonly store: ImageGenRouteStore;
  private readonly assets: VirtualismAssetsServiceFace;
  private readonly fetchImpl: typeof fetch;
  private readonly credentialResolver: ImageGenCredentialResolver | undefined;
  private readonly envOverride: Readonly<Record<string, string | undefined>> | undefined;
  private readonly allowPrivateNetworkForTesting: boolean | undefined;
  private readonly pollIntervalMs: number | undefined;
  private readonly pollTimeoutMs: number | undefined;
  private readonly clock: () => number;
  private readonly adapters = new Map<string, ImageProtocolAdapter>();

  constructor(ctx: Context, options: Readonly<VirtualismImageGenServiceOptions>) {
    super(ctx, 'virtualismImageGen');
    this.store = new ImageGenRouteStore(options.db);
    this.assets = options.assets;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.credentialResolver = options.credentialResolver;
    this.envOverride = options.env;
    this.allowPrivateNetworkForTesting = options.allowPrivateNetworkForTesting;
    this.pollIntervalMs = options.pollIntervalMs;
    this.pollTimeoutMs = options.pollTimeoutMs;
    this.clock = options.clock ?? Date.now;

    for (const adapter of BUILTIN_IMAGE_PROTOCOL_ADAPTERS) {
      this.adapters.set(adapter.protocol, adapter);
    }
  }

  /**
   * Reversibly registers a protocol adapter (for built-in override or third-party Cordis plugins).
   */
  registerAdapter(adapter: ImageProtocolAdapter): () => void {
    const previous = this.adapters.get(adapter.protocol);
    this.adapters.set(adapter.protocol, adapter);
    return () => {
      if (this.adapters.get(adapter.protocol) !== adapter) {
        return;
      }
      if (previous !== undefined) {
        this.adapters.set(adapter.protocol, previous);
      } else {
        this.adapters.delete(adapter.protocol);
      }
    };
  }

  private async isCredentialConfigured(
    envName: string | undefined,
    signal: AbortSignal,
  ): Promise<boolean> {
    signal.throwIfAborted();
    if (envName === undefined || envName.trim().length === 0) {
      return true;
    }
    const trimmed = envName.trim();
    if (!isCredentialRefName(trimmed)) {
      return false;
    }
    if (this.credentialResolver !== undefined) {
      return this.credentialResolver.isConfigured(trimmed, signal);
    }
    if (this.ctx.get('credentials') !== undefined) {
      return credentialRefConfigured(this.ctx, credentialRef(trimmed));
    }
    const sourceEnv = this.envOverride ?? process.env;
    const raw = sourceEnv[trimmed];
    return typeof raw === 'string' && normalizeApiKey(raw).ok;
  }

  private async resolveApiKey(
    envName: string | undefined,
    signal: AbortSignal,
  ): Promise<string | undefined> {
    signal.throwIfAborted();
    if (envName === undefined || envName.trim().length === 0) {
      return undefined;
    }
    const trimmed = envName.trim();
    if (!isCredentialRefName(trimmed)) {
      return undefined;
    }

    let raw: string | undefined;
    if (this.credentialResolver !== undefined) {
      raw = await this.credentialResolver.resolve(trimmed, signal);
    } else if (this.ctx.get('credentials') !== undefined) {
      raw = await resolveCredentialRef(this.ctx, credentialRef(trimmed));
    } else {
      const sourceEnv = this.envOverride ?? process.env;
      raw = sourceEnv[trimmed];
    }

    signal.throwIfAborted();
    if (raw === undefined) {
      return undefined;
    }
    const checked = normalizeApiKey(raw);
    if (!checked.ok) {
      throw new DomainError(
        'IMAGE_GEN_INVALID_CREDENTIAL',
        `Credential "${trimmed}" is malformed (${checked.reason})`,
      );
    }
    return checked.value;
  }

  async getConfig(signal?: AbortSignal): Promise<ImageGenConfigSnapshot> {
    const effectiveSignal = signal ?? new AbortController().signal;
    effectiveSignal.throwIfAborted();

    const storedRoutes = this.store.listRoutes();
    const defaultRouteId = this.store.getDefaultRouteId();

    const routes: ImageGenRouteStatus[] = [];
    for (const entry of storedRoutes) {
      effectiveSignal.throwIfAborted();
      const credentialConfigured = await this.isCredentialConfigured(
        entry.route.apiKeyEnv,
        effectiveSignal,
      );
      routes.push({
        route: entry.route,
        builtin: entry.builtin,
        credentialConfigured,
        ready: entry.route.enabled && credentialConfigured,
      });
    }

    const effectiveRouteId = resolveEffectiveRouteId(defaultRouteId, routes);
    return {
      defaultRouteId,
      ...(effectiveRouteId !== undefined ? { effectiveRouteId } : {}),
      routes,
    };
  }

  async saveRoute(
    route: Readonly<ImageGenRouteConfig>,
    options?: Readonly<{ readonly setAsDefault?: boolean }>,
    signal?: AbortSignal,
  ): Promise<ImageGenConfigSnapshot> {
    const effectiveSignal = signal ?? new AbortController().signal;
    effectiveSignal.throwIfAborted();
    this.store.saveRoute(route, options?.setAsDefault === true);
    return this.getConfig(effectiveSignal);
  }

  async deleteRoute(routeId: string, signal?: AbortSignal): Promise<ImageGenConfigSnapshot> {
    const effectiveSignal = signal ?? new AbortController().signal;
    effectiveSignal.throwIfAborted();
    this.store.deleteRoute(routeId);
    return this.getConfig(effectiveSignal);
  }

  async setDefaultRoute(
    defaultRouteId: string,
    signal?: AbortSignal,
  ): Promise<ImageGenConfigSnapshot> {
    const effectiveSignal = signal ?? new AbortController().signal;
    effectiveSignal.throwIfAborted();
    this.store.setDefaultRouteId(defaultRouteId);
    return this.getConfig(effectiveSignal);
  }

  /**
   * Generates an image via the selected (or auto-resolved) route, hydrates any CAS reference
   * images, persists generated bytes into CAS, and returns the `MediaAssetSummary` metadata.
   *
   * @throws {DomainError} `INVALID_IMAGE_GEN_INPUT` | `IMAGE_GEN_NOT_CONFIGURED` | `IMAGE_GEN_ROUTE_NOT_FOUND` |
   *   `IMAGE_GEN_ROUTE_DISABLED` | `IMAGE_GEN_CREDENTIAL_MISSING` | `IMAGE_GEN_UNSUPPORTED_PROTOCOL` |
   *   `REFERENCE_ASSET_NOT_FOUND` | `IMAGE_GEN_CAS_UNAVAILABLE` | adapter errors
   */
  async generate(
    input: Readonly<ImageGenGenerateInput>,
    signal?: AbortSignal,
  ): Promise<ImageGenGenerateOutput> {
    const effectiveSignal = signal ?? new AbortController().signal;
    effectiveSignal.throwIfAborted();

    const parsedRes = imageGenGenerateInputSchema.safeParse(input);
    if (!parsedRes.success) {
      throw new DomainError('INVALID_IMAGE_GEN_INPUT', parsedRes.error.message, {
        cause: parsedRes.error,
      });
    }
    const parsed = parsedRes.data;
    const startedAt = this.clock();

    let route: ImageGenRouteConfig;
    if (parsed.routeId !== undefined && parsed.routeId !== AUTO_IMAGE_ROUTE_ID) {
      const found = this.store.getRoute(parsed.routeId);
      if (found === undefined) {
        throw new DomainError(
          'IMAGE_GEN_ROUTE_NOT_FOUND',
          `Image generation route "${parsed.routeId}" was not found`,
        );
      }
      if (!found.route.enabled) {
        throw new DomainError(
          'IMAGE_GEN_ROUTE_DISABLED',
          `Image generation route "${found.route.id}" is disabled`,
        );
      }
      route = found.route;
    } else {
      const snapshot = await this.getConfig(effectiveSignal);
      const effectiveId = snapshot.effectiveRouteId;
      if (effectiveId === undefined) {
        throw new DomainError(
          'IMAGE_GEN_NOT_CONFIGURED',
          'No enabled image generation route with valid credentials is configured. Configure an API key or enable a local SD/ComfyUI route in Settings.',
        );
      }
      const matched = snapshot.routes.find((entry) => entry.route.id === effectiveId);
      if (matched === undefined) {
        throw new DomainError(
          'IMAGE_GEN_NOT_CONFIGURED',
          `Resolved default route "${effectiveId}" could not be loaded`,
        );
      }
      route = matched.route;
    }

    const apiKey = await this.resolveApiKey(route.apiKeyEnv, effectiveSignal);
    if (route.apiKeyEnv !== undefined && apiKey === undefined) {
      throw new DomainError(
        'IMAGE_GEN_CREDENTIAL_MISSING',
        `Image generation route "${route.id}" requires credential "${route.apiKeyEnv}"`,
      );
    }

    const adapter = this.adapters.get(route.protocol);
    if (adapter === undefined) {
      throw new DomainError(
        'IMAGE_GEN_UNSUPPORTED_PROTOCOL',
        `No image protocol adapter is registered for "${route.protocol}"`,
      );
    }

    const referenceImages: ReferenceImageBlob[] = [];
    for (const refUri of parsed.referenceAssets ?? []) {
      effectiveSignal.throwIfAborted();
      const blob =
        this.assets.readAsset !== undefined
          ? await this.assets.readAsset(refUri, effectiveSignal)
          : isCasAssetUri(refUri)
            ? await this.assets.readCasAsset(extractCasSha256(refUri), effectiveSignal)
            : undefined;
      effectiveSignal.throwIfAborted();
      if (blob === undefined) {
        throw new DomainError(
          'REFERENCE_ASSET_NOT_FOUND',
          `Reference asset "${refUri}" does not exist`,
        );
      }
      referenceImages.push({
        uri: refUri,
        bytes: blob.bytes,
        mimeType: blob.mimeType,
      });
    }

    const aspectRatio =
      parsed.aspectRatio ?? route.defaultAspectRatio ?? DEFAULT_IMAGE_ASPECT_RATIO;
    const model = parsed.model ?? route.model;

    const adapterResult = await adapter.generate({
      route,
      prompt: parsed.prompt,
      ...(parsed.negativePrompt !== undefined ? { negativePrompt: parsed.negativePrompt } : {}),
      aspectRatio,
      model,
      ...(parsed.seed !== undefined ? { seed: parsed.seed } : {}),
      ...(apiKey !== undefined ? { apiKey } : {}),
      referenceImages,
      signal: effectiveSignal,
      fetchImpl: this.fetchImpl,
      ...(this.allowPrivateNetworkForTesting !== undefined
        ? { allowPrivateNetworkForTesting: this.allowPrivateNetworkForTesting }
        : {}),
      ...(this.pollIntervalMs !== undefined ? { pollIntervalMs: this.pollIntervalMs } : {}),
      ...(this.pollTimeoutMs !== undefined ? { pollTimeoutMs: this.pollTimeoutMs } : {}),
    });
    effectiveSignal.throwIfAborted();

    if (this.assets.uploadMediaAsset === undefined) {
      throw new DomainError(
        'IMAGE_GEN_CAS_UNAVAILABLE',
        'Assets service does not expose uploadMediaAsset for persisting generated images',
      );
    }

    const uploadTags = ['ai-generated', route.protocol, ...(parsed.tags ?? [])];
    const uploaded = await this.assets.uploadMediaAsset(
      {
        bytes: adapterResult.bytes,
        ...(adapterResult.mimeType !== undefined
          ? { expectedMimeType: adapterResult.mimeType }
          : {}),
        label: parsed.label ?? deriveLabelFromPrompt(parsed.prompt),
        tags: uploadTags,
        ...(parsed.projectId !== undefined ? { projectId: parsed.projectId } : {}),
        ...(parsed.outputPath !== undefined ? { relPath: parsed.outputPath } : {}),
      },
      effectiveSignal,
    );
    effectiveSignal.throwIfAborted();

    const elapsedMs = Math.max(0, this.clock() - startedAt);
    return {
      asset: uploaded.asset,
      routeId: route.id,
      protocol: route.protocol,
      model,
      aspectRatio,
      ...(adapterResult.revisedPrompt !== undefined
        ? { revisedPrompt: adapterResult.revisedPrompt }
        : {}),
      elapsedMs,
    };
  }
}
