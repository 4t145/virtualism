import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import { VirtualismAssetsService, VirtualismDbService } from '@virtualism/assets';
import { extractCasSha256, parseLayerId } from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import * as mistportPlugin from './index.ts';
import {
  buildMistportDemoArchiveBytes,
  DEMO_ELENA_ID,
  DEMO_KESTER_ID,
  DEMO_MISTPORT_DM_SCENARIO_ID,
  DEMO_MISTPORT_ROOM_SCENARIO_ID,
  DEMO_MISTPORT_WORLD_ID,
  ensureMistportDemoSeeded,
} from './index.ts';

describe('@virtualism/demo-mistport-lantern', () => {
  it('seeds Mistport world, Elena & Kester SVG avatars, DM chronicle, and Multi-Actor room idempotently', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vt-demo-mistport-'));
    const ctx = new Context();
    try {
      const db = new VirtualismDbService(ctx, { dbPath: join(dir, 'mistport.sqlite') });
      const assets = new VirtualismAssetsService(ctx, { db, rootDir: dir });
      const signal = new AbortController().signal;

      expect(buildMistportDemoArchiveBytes().byteLength).toBeGreaterThan(500);

      const first = await ensureMistportDemoSeeded(assets, signal);
      expect(first?.kind).toBe('imported-fast');

      const catalog = assets.listAssets();
      expect(catalog.worlds.map((w) => w.id)).toEqual([DEMO_MISTPORT_WORLD_ID]);
      expect(catalog.characters.map((c) => c.id)).toEqual([DEMO_ELENA_ID, DEMO_KESTER_ID]);
      expect(catalog.scenarios.map((s) => s.id)).toEqual([
        DEMO_MISTPORT_DM_SCENARIO_ID,
        DEMO_MISTPORT_ROOM_SCENARIO_ID,
      ]);

      const elena = assets.getCharacter(DEMO_ELENA_ID);
      expect(elena).toBeDefined();
      if (elena !== undefined) {
        const casRead = await assets.readCasAsset(
          extractCasSha256(elena.presentation.avatar),
          signal,
        );
        expect(casRead?.mimeType).toBe('image/svg+xml');
      }

      const kester = assets.getCharacter(DEMO_KESTER_ID);
      expect(kester).toBeDefined();
      if (kester !== undefined) {
        const casRead = await assets.readCasAsset(
          extractCasSha256(kester.presentation.avatar),
          signal,
        );
        expect(casRead?.mimeType).toBe('image/svg+xml');
      }

      expect(
        catalog.layers?.some((layer) => layer.id === parseLayerId(DEMO_MISTPORT_DM_SCENARIO_ID)),
      ).toBe(true);
      expect(
        catalog.layers?.some((layer) => layer.id === parseLayerId(DEMO_MISTPORT_ROOM_SCENARIO_ID)),
      ).toBe(true);

      // Second invocation is an idempotent no-op
      expect(await ensureMistportDemoSeeded(assets, signal)).toBeNull();

      db.close();
    } finally {
      await ctx.fiber.dispose();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('respects seedOnStart=false and seeds automatically when mounted as a Cordis plugin', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vt-demo-mistport-plugin-'));
    const ctx = new Context();
    try {
      const db = new VirtualismDbService(ctx, { dbPath: join(dir, 'plugin.sqlite') });
      const assets = new VirtualismAssetsService(ctx, { db, rootDir: dir });

      const disabledFork = ctx.plugin(mistportPlugin, { seedOnStart: false });
      await disabledFork.await();
      expect(assets.getScenario(DEMO_MISTPORT_DM_SCENARIO_ID)).toBeUndefined();
      await disabledFork.dispose();

      const enabledFork = ctx.plugin(mistportPlugin, { seedOnStart: true });
      await enabledFork.await();

      for (let attempt = 0; attempt < 40; attempt += 1) {
        if (assets.getScenario(DEMO_MISTPORT_DM_SCENARIO_ID) !== undefined) {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(assets.getScenario(DEMO_MISTPORT_DM_SCENARIO_ID)?.mode).toBe('dm');
      expect(assets.getScenario(DEMO_MISTPORT_ROOM_SCENARIO_ID)?.mode).toBe('multi-agent');
      await enabledFork.dispose();

      db.close();
    } finally {
      await ctx.fiber.dispose();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
