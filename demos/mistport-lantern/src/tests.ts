import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import { VirtualismAssetsService, VirtualismDbService } from '@virtualism/assets';
import {
  BUILTIN_CAPABILITY_IDS,
  evaluateWhen,
  extractCasSha256,
  foldLayerStack,
  isPlayableLayer,
  linearizeLayerIncludes,
  parseLayerId,
  readCastCapability,
  readOpeningsCapability,
} from '@virtualism/shared';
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
  it('seeds all 5 native 4-primitive Mistport layers with CAS SVG avatars and valid triggers idempotently', async () => {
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
      expect(catalog.layers.map((l) => l.id).sort()).toEqual([
        parseLayerId('elena'),
        parseLayerId('kester'),
        DEMO_MISTPORT_DM_SCENARIO_ID,
        DEMO_MISTPORT_WORLD_ID,
        DEMO_MISTPORT_ROOM_SCENARIO_ID,
      ]);

      const worldLayer = assets.getLayer(DEMO_MISTPORT_WORLD_ID);
      const elenaLayer = assets.getLayer(parseLayerId('elena'));
      const kesterLayer = assets.getLayer(parseLayerId('kester'));
      const dmLayer = assets.getLayer(DEMO_MISTPORT_DM_SCENARIO_ID);
      const roomLayer = assets.getLayer(DEMO_MISTPORT_ROOM_SCENARIO_ID);

      expect(worldLayer?.kind).toBe('vlayer');
      expect(worldLayer?.folder).toBe('mistport/world');
      expect(worldLayer?.tags).toEqual(['雾港', '蒸汽朋克', '世界观']);
      expect(elenaLayer?.kind).toBe('vlayer');
      expect(elenaLayer?.folder).toBe('mistport/characters');
      expect(elenaLayer?.tags).toEqual(['雾港', '角色']);
      expect(kesterLayer?.kind).toBe('vlayer');
      expect(kesterLayer?.folder).toBe('mistport/characters');
      expect(kesterLayer?.tags).toEqual(['雾港', '角色']);
      expect(dmLayer?.kind).toBe('vrecipe');
      expect(dmLayer?.folder).toBe('mistport');
      expect(dmLayer?.tags).toEqual(['雾港', '群像剧', '悬疑']);
      expect(roomLayer?.kind).toBe('vrecipe');
      expect(roomLayer?.folder).toBe('mistport');
      expect(roomLayer?.tags).toEqual(['雾港', '群像剧', '悬疑']);
      expect(worldLayer !== undefined && isPlayableLayer(worldLayer)).toBe(false);
      expect(elenaLayer !== undefined && isPlayableLayer(elenaLayer)).toBe(false);
      expect(kesterLayer !== undefined && isPlayableLayer(kesterLayer)).toBe(false);
      expect(dmLayer !== undefined && isPlayableLayer(dmLayer)).toBe(true);
      expect(roomLayer !== undefined && isPlayableLayer(roomLayer)).toBe(true);

      const elenaActor = readCastCapability(elenaLayer?.capabilities).actors[DEMO_ELENA_ID];
      expect(elenaActor?.presentation.avatar).toBeDefined();
      if (elenaActor?.presentation.avatar !== undefined) {
        const casRead = await assets.readCasAsset(
          extractCasSha256(elenaActor.presentation.avatar),
          signal,
        );
        expect(casRead?.mimeType).toBe('image/svg+xml');
      }

      const kesterActor = readCastCapability(kesterLayer?.capabilities).actors[DEMO_KESTER_ID];
      expect(kesterActor?.presentation.avatar).toBeDefined();
      if (kesterActor?.presentation.avatar !== undefined) {
        const casRead = await assets.readCasAsset(
          extractCasSha256(kesterActor.presentation.avatar),
          signal,
        );
        expect(casRead?.mimeType).toBe('image/svg+xml');
      }

      // Linearize & fold DM recipe and verify cast, openings, tools, and trigger guards
      const dmStack = linearizeLayerIncludes([DEMO_MISTPORT_DM_SCENARIO_ID], (id) =>
        assets.getLayer(id),
      );
      const foldedDm = foldLayerStack(dmStack);
      expect(foldedDm.activeToolNames).toEqual([
        'commit_turn_effects',
        'render_a2ui',
        'resolve_mechanic',
      ]);
      const dmCast = readCastCapability(foldedDm.capabilities);
      expect(Object.keys(dmCast.actors).sort()).toEqual([DEMO_ELENA_ID, DEMO_KESTER_ID]);
      expect(dmCast.playerPersona?.name).toBe('调查员');
      expect(readOpeningsCapability(foldedDm.capabilities).map((o) => o.id)).toEqual([
        'opening-rainy-counter',
        'opening-harbor-chase',
      ]);
      for (const trigger of foldedDm.triggers) {
        if (trigger.guard !== undefined) {
          expect(
            evaluateWhen(trigger.guard, { state: foldedDm.initialWorldState, turn: 1 }).ok,
          ).toBe(true);
        }
      }

      // Linearize & fold Multi-Actor room recipe
      const roomStack = linearizeLayerIncludes([DEMO_MISTPORT_ROOM_SCENARIO_ID], (id) =>
        assets.getLayer(id),
      );
      const foldedRoom = foldLayerStack(roomStack);
      expect(foldedRoom.capabilities[BUILTIN_CAPABILITY_IDS.multiActor]).toEqual({
        maxActorsPerTurn: 2,
      });
      expect(readOpeningsCapability(foldedRoom.capabilities).map((o) => o.id)).toEqual([
        'opening-room-parley',
      ]);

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
      expect(assets.getLayer(DEMO_MISTPORT_DM_SCENARIO_ID)).toBeUndefined();
      await disabledFork.dispose();

      const enabledFork = ctx.plugin(mistportPlugin, { seedOnStart: true });
      await enabledFork.await();

      for (let attempt = 0; attempt < 40; attempt += 1) {
        if (assets.getLayer(DEMO_MISTPORT_DM_SCENARIO_ID) !== undefined) {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(assets.getLayer(DEMO_MISTPORT_DM_SCENARIO_ID)?.kind).toBe('vrecipe');
      expect(assets.getLayer(DEMO_MISTPORT_DM_SCENARIO_ID)?.folder).toBe('mistport');
      expect(
        assets.getLayer(DEMO_MISTPORT_ROOM_SCENARIO_ID)?.capabilities?.[
          BUILTIN_CAPABILITY_IDS.multiActor
        ],
      ).toEqual({ maxActorsPerTurn: 2 });
      await enabledFork.dispose();

      db.close();
    } finally {
      await ctx.fiber.dispose();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
