import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import { extractCasSha256 } from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import { VirtualismDbService } from '../db.ts';
import { VirtualismAssetsService } from '../service.ts';
import {
  buildStarterPackArchiveBytes,
  ensureStarterPackSeeded,
  STARTER_DM_SCENARIO_ID,
  STARTER_ELENA_ID,
  STARTER_KESTER_ID,
  STARTER_ROOM_SCENARIO_ID,
  STARTER_WORLD_ID,
} from '../starter-pack.ts';

describe('built-in Mistport starter pack (packages/assets/src/starter-pack.ts)', () => {
  it('admits fast-data starter bundle with sanitized SVG avatars, world lore/state contract, DM & Multi-Actor scenarios, and is idempotent', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vt-starter-pack-'));
    const ctx = new Context();
    try {
      const db = new VirtualismDbService(ctx, { dbPath: join(dir, 'starter.sqlite') });
      const assets = new VirtualismAssetsService(ctx, { db, rootDir: dir });
      const signal = new AbortController().signal;

      expect(buildStarterPackArchiveBytes().byteLength).toBeGreaterThan(500);

      const firstOutcome = await ensureStarterPackSeeded(assets, signal);
      expect(firstOutcome).not.toBeNull();
      expect(firstOutcome?.kind).toBe('imported-fast');

      const catalog = assets.listAssets();
      expect(catalog.worlds.map((w) => w.id)).toEqual([STARTER_WORLD_ID]);
      expect(catalog.characters.map((c) => c.id)).toEqual([STARTER_ELENA_ID, STARTER_KESTER_ID]);
      expect(catalog.scenarios.map((s) => s.id)).toEqual([
        STARTER_DM_SCENARIO_ID,
        STARTER_ROOM_SCENARIO_ID,
      ]);

      const elena = assets.getCharacter(STARTER_ELENA_ID);
      expect(elena).toBeDefined();
      if (elena === undefined) {
        throw new Error('Expected starter character elena to exist');
      }
      const elenaAvatarSha = extractCasSha256(elena.presentation.avatar);
      const casRead = await assets.readCasAsset(elenaAvatarSha, signal);
      expect(casRead?.mimeType).toBe('image/svg+xml');

      // Second invocation must be a no-op once scenarios exist
      const secondOutcome = await ensureStarterPackSeeded(assets, signal);
      expect(secondOutcome).toBeNull();

      db.close();
    } finally {
      await ctx.fiber.dispose();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
