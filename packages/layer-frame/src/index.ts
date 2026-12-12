import type { Context } from '@deepseek-ai/cordis';
import Schema from '@deepseek-ai/schemastery';
import type { LayerId, PromptLayerDef } from '@virtualism/shared';
import { buildNarrativeImmunityLayer, NARRATIVE_IMMUNITY_LAYER_ID } from './layer.ts';

export {
  buildNarrativeImmunityLayer,
  FRAME_LAYER_VERSION,
  NARRATIVE_IMMUNITY_LAYER_ID,
} from './layer.ts';

export const PACKAGE_NAME = '@virtualism/layer-frame';

/** Must match `package.json#name` for Cordis plugin correlation. */
export const name = PACKAGE_NAME;

export const inject: string[] = ['virtualismAssets'];

export interface FrameLayerConfig {
  readonly reseed?: boolean;
}

export const Config: Schema<FrameLayerConfig> = Schema.object({
  reseed: Schema.boolean()
    .default(false)
    .description('Rewrite the frame layer even when the stored version already matches.'),
});

/**
 * The storage surface the seed actually needs.
 *
 * Narrow on purpose: seeding is a two-call conversation with persistence, and a
 * full `VirtualismAssetsService` parameter would drag the archive importer,
 * network guards, and RPC router into every test of it.
 */
export interface FrameLayerSink {
  getLayer(id: LayerId): PromptLayerDef | undefined;
  saveLayer(layer: Readonly<PromptLayerDef>): unknown;
}

export interface SeedFrameLayerOptions {
  readonly force?: boolean;
}

/**
 * Idempotently install the narrative-immunity frame.
 *
 * Version-gated rather than existence-gated: `getLayer !== undefined` alone
 * would pin every install to the text shipped at first boot, so a frame revision
 * could never reach an existing profile. Matching versions are left untouched so
 * a locally edited copy survives restarts.
 *
 * @param sink - layer persistence face.
 * @param options - `force` rewrites regardless of the stored version.
 * @returns whether a write happened.
 */
export function seedFrameLayer(
  sink: FrameLayerSink,
  options: Readonly<SeedFrameLayerOptions> = {},
): boolean {
  const next = buildNarrativeImmunityLayer();
  const existing = sink.getLayer(NARRATIVE_IMMUNITY_LAYER_ID);
  if (options.force !== true && existing !== undefined && existing.version === next.version) {
    return false;
  }
  sink.saveLayer(next);
  return true;
}

/**
 * Host-side Cordis plugin: seeds the frame into the asset store on mount.
 *
 * Deliberately hosts no `llm/stream` listener. The prompt moves this layer
 * ports — role separation, fictional reference, the stop-the-turn precedent, the
 * deliberation budget — all take effect as folded prompt sections. The two
 * request-rewriting tricks that the same source preset used are unavailable here
 * by design, and reimplementing them would be strictly worse:
 *
 * - Forging `skip_thought_signature_validator` on synthetic assistant turns is
 *   pointless: pi-ai binds thinking signatures to a digest of system prompt,
 *   tools, and every earlier message, so synthesizing history changes the prefix,
 *   invalidates the signature, and makes a checking endpoint reject the whole
 *   request. Messages without real replay state are additionally downgraded to
 *   `api: 'dsh-foreign'` and never replayed as same-model output.
 * - Rewriting a loop-built request cannot happen at all: it reaches `llm/stream`
 *   deep-frozen, because request content is a pure function of the session log.
 *
 * Forcing tool-call output was the third trick, and it belongs to
 * `@virtualism/state-mechanics`' tool emergence laws, not to a framing layer.
 *
 * Runs outside `ctx.effect`: seeding is one synchronous write with nothing to
 * unwind, and mounting an effect that only returns an empty disposer would
 * advertise reversibility the plugin does not have.
 */
export function apply(ctx: Context, config: FrameLayerConfig = {}): void {
  const assets = ctx.get('virtualismAssets');
  if (assets === undefined) {
    return;
  }
  try {
    seedFrameLayer(assets, { force: config.reseed === true });
  } catch (error: unknown) {
    ctx.logger(PACKAGE_NAME).warn('Failed to seed the narrative-immunity frame:', error);
  }
}
