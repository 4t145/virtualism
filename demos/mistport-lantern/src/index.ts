import type { Context } from '@deepseek-ai/cordis';
import Schema from '@deepseek-ai/schemastery';
import { VirtualismAssetsService } from '@virtualism/assets';
import {
  buildMistportDemoArchiveBytes,
  DEMO_ELENA_ID,
  DEMO_KESTER_ID,
  DEMO_MISTPORT_DM_SCENARIO_ID,
  DEMO_MISTPORT_PACKAGE_NAME,
  DEMO_MISTPORT_PACKAGE_VERSION,
  DEMO_MISTPORT_ROOM_SCENARIO_ID,
  DEMO_MISTPORT_WORLD_ID,
  ensureMistportDemoSeeded,
} from './pack.ts';

export const PACKAGE_NAME = DEMO_MISTPORT_PACKAGE_NAME;
export const name = 'virtualism-demo-mistport-lantern' as const;
export const inject: string[] = ['virtualismAssets'];

export interface MistportLanternDemoConfig {
  readonly seedOnStart?: boolean;
}

export const Config: Schema<MistportLanternDemoConfig> = Schema.object({
  seedOnStart: Schema.boolean()
    .default(true)
    .description(
      'Idempotently seed the Mistport Lantern world, characters, and scenarios on plugin startup.',
    ),
});

/**
 * Optional Cordis demo plugin seeding the Mistport Lantern steampunk mystery world,
 * Elena & Kester characters, DM chronicle scenario, and multi-actor whisper room scenario.
 */
export function apply(ctx: Context, config: MistportLanternDemoConfig = {}): void {
  if (config.seedOnStart === false) {
    return;
  }
  const assets = ctx.virtualismAssets;
  if (!(assets instanceof VirtualismAssetsService)) {
    return;
  }
  ctx.effect(() => {
    const abortController = new AbortController();
    void ensureMistportDemoSeeded(assets, abortController.signal).catch((error: unknown) => {
      if (abortController.signal.aborted) {
        return;
      }
      ctx.logger(PACKAGE_NAME).warn('Failed to seed Mistport Lantern demo:', error);
    });
    return () => {
      abortController.abort();
    };
  });
}

export {
  buildMistportDemoArchiveBytes,
  DEMO_ELENA_ID,
  DEMO_KESTER_ID,
  DEMO_MISTPORT_DM_SCENARIO_ID,
  DEMO_MISTPORT_PACKAGE_NAME,
  DEMO_MISTPORT_PACKAGE_VERSION,
  DEMO_MISTPORT_ROOM_SCENARIO_ID,
  DEMO_MISTPORT_WORLD_ID,
  ensureMistportDemoSeeded,
};
