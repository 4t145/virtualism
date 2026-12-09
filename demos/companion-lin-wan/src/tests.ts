import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import { VirtualismAssetsService, VirtualismDbService } from '@virtualism/assets';
import { extractCasSha256, foldLayerStack, linearizeLayerIncludes } from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import * as companionPlugin from './index.ts';
import {
  buildLinWanDemoArchiveBytes,
  DEMO_COMPANION_LAYER_ID,
  DEMO_LIN_WAN_ID,
  ensureLinWanDemoSeeded,
} from './index.ts';

describe('@virtualism/demo-companion-lin-wan', () => {
  it('seeds the 0-tool / 0-XML Lin Wan companion layer idempotently with sanitized SVG avatar and natural cues', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vt-demo-lin-wan-'));
    const ctx = new Context();
    try {
      const db = new VirtualismDbService(ctx, { dbPath: join(dir, 'demo.sqlite') });
      const assets = new VirtualismAssetsService(ctx, { db, rootDir: dir });
      const signal = new AbortController().signal;

      expect(buildLinWanDemoArchiveBytes().byteLength).toBeGreaterThan(200);

      const first = await ensureLinWanDemoSeeded(assets, signal);
      expect(first?.kind).toBe('imported-fast');

      const companion = assets.getLayer(DEMO_COMPANION_LAYER_ID);
      expect(companion).toBeDefined();
      expect(companion?.archetype).toBe('persona');
      expect(companion?.capabilities).toEqual({});
      expect(companion?.state).toBeUndefined();
      expect(companion?.triggers?.['memory:rainy-bus-stop']?.cue).toBeTruthy();
      expect(companion?.triggers?.['memory:rainy-bus-stop']?.anchors).toBeUndefined();
      expect(companion?.triggers?.['memory:hot-cocoa']?.cue).toBeTruthy();
      expect(companion?.triggers?.['memory:rooftop-sketchbook']?.cue).toBeTruthy();

      const actor = companion?.actors?.[DEMO_LIN_WAN_ID];
      expect(actor).toBeDefined();
      if (actor !== undefined && actor !== null) {
        const cas = await assets.readCasAsset(extractCasSha256(actor.presentation.avatar), signal);
        expect(cas?.mimeType).toBe('image/svg+xml');
      }

      const ordered = linearizeLayerIncludes([DEMO_COMPANION_LAYER_ID], (id) =>
        assets.getLayer(id),
      );
      const folded = foldLayerStack(ordered);
      expect(folded.activeToolNames).toEqual([]);
      expect(folded.hasStateTracking).toBe(false);

      // Idempotent second call returns null
      expect(await ensureLinWanDemoSeeded(assets, signal)).toBeNull();

      db.close();
    } finally {
      await ctx.fiber.dispose();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('respects seedOnStart=false and seeds automatically when mounted as a Cordis plugin', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vt-demo-lin-wan-plugin-'));
    const ctx = new Context();
    try {
      const db = new VirtualismDbService(ctx, { dbPath: join(dir, 'plugin.sqlite') });
      const assets = new VirtualismAssetsService(ctx, { db, rootDir: dir });

      const disabledFork = ctx.plugin(companionPlugin, { seedOnStart: false });
      await disabledFork.await();
      expect(assets.getLayer(DEMO_COMPANION_LAYER_ID)).toBeUndefined();
      await disabledFork.dispose();

      const enabledFork = ctx.plugin(companionPlugin, { seedOnStart: true });
      await enabledFork.await();

      // Wait briefly for async fast-data archive import effect to settle
      for (let attempt = 0; attempt < 40; attempt += 1) {
        if (assets.getLayer(DEMO_COMPANION_LAYER_ID) !== undefined) {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(assets.getLayer(DEMO_COMPANION_LAYER_ID)?.archetype).toBe('persona');
      await enabledFork.dispose();

      db.close();
    } finally {
      await ctx.fiber.dispose();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
