import type { Context } from '@deepseek-ai/cordis';
import Schema from '@deepseek-ai/schemastery';
import { VirtualismAssetsService } from '@virtualism/assets';
import {
  buildLinWanDemoArchiveBytes,
  DEMO_COMPANION_LAYER_ID,
  DEMO_COMPANION_PACKAGE_NAME,
  DEMO_COMPANION_PACKAGE_VERSION,
  DEMO_LIN_WAN_ID,
  ensureLinWanDemoSeeded,
} from './pack.ts';

export const PACKAGE_NAME = DEMO_COMPANION_PACKAGE_NAME;
export const name = 'virtualism-demo-companion-lin-wan' as const;
export const inject: string[] = ['virtualismAssets'];

export interface CompanionLinWanDemoConfig {
  readonly seedOnStart?: boolean;
}

export const Config: Schema<CompanionLinWanDemoConfig> = Schema.object({
  seedOnStart: Schema.boolean()
    .default(true)
    .description('Idempotently seed the Lin Wan 1v1 companion demo layer on plugin startup.'),
});

/**
 * Optional Cordis demo plugin seeding the pure 0-tool / 0-XML 1v1 companion layer
 * (`lin-wan-companion`) into `ctx.virtualismAssets`.
 */
export function apply(ctx: Context, config: CompanionLinWanDemoConfig = {}): void {
  if (config.seedOnStart === false) {
    return;
  }
  const assets = ctx.virtualismAssets;
  if (!(assets instanceof VirtualismAssetsService)) {
    return;
  }
  ctx.effect(() => {
    const abortController = new AbortController();
    void ensureLinWanDemoSeeded(assets, abortController.signal).catch((error: unknown) => {
      if (abortController.signal.aborted) {
        return;
      }
      ctx.logger(PACKAGE_NAME).warn('Failed to seed Lin Wan companion demo:', error);
    });
    return () => {
      abortController.abort();
    };
  });
}

export {
  buildLinWanDemoArchiveBytes,
  DEMO_COMPANION_LAYER_ID,
  DEMO_COMPANION_PACKAGE_NAME,
  DEMO_COMPANION_PACKAGE_VERSION,
  DEMO_LIN_WAN_ID,
  ensureLinWanDemoSeeded,
};
