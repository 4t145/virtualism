import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import {
  extractCasSha256,
  parseCharacterId,
  parseLayerId,
  parseScenarioId,
  parseWorldId,
} from '@virtualism/shared';
import { strToU8, zipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import { VirtualismDbService } from '../db.ts';
import { VirtualismAssetsService } from '../service.ts';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'virtualism-layer-store-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

const SAMPLE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
  <rect width="64" height="64" fill="#222" />
  <circle cx="32" cy="32" r="18" fill="#e0a96d" />
</svg>`;

describe('LayerStore & unified lifted layer catalog', () => {
  it('supports native CRUD, canonical lifting of world/character/scenario/overlay, native precedence, and layer bundle import/export', async () => {
    const dir = createTempDir();
    const ctx = new Context();
    try {
      const db = new VirtualismDbService(ctx, { dbPath: join(dir, 'layers.sqlite') });
      const assets = new VirtualismAssetsService(ctx, { db, rootDir: dir });
      const signal = new AbortController().signal;

      // 1. Import fast-data zip containing both a native layer with relative actor SVG and legacy world/char/scenario
      const zip = zipSync({
        'package.json': strToU8(
          JSON.stringify({
            name: '@community/layer-pack',
            version: '1.0.0',
            virtualism: {
              schemaVersion: 1,
              layers: ['./layers/companion-a.json'],
              worlds: ['./worlds/base-world.json'],
              characters: ['./characters/hero.json'],
              scenarios: ['./scenarios/quest.json'],
            },
          }),
        ),
        'layers/media/companion.svg': strToU8(SAMPLE_SVG),
        'layers/companion-a.json': strToU8(
          JSON.stringify({
            id: 'companion-a',
            version: '1.0.0',
            title: 'Companion A',
            archetype: 'persona',
            capabilities: {},
            actors: {
              'hero-a': {
                id: 'hero-a',
                name: 'Aria',
                presentation: {
                  avatar: './media/companion.svg',
                  sprites: { happy: './media/companion.svg' },
                },
              },
            },
            sections: {
              'persona:aria': { order: 300, content: 'Warm companion Aria.' },
            },
            triggers: {
              'mem:tea': {
                order: 100,
                cue: 'drinking warm jasmine tea at night',
                content: 'Aria loves jasmine tea.',
                channel: 'lore',
              },
            },
          }),
        ),
        'characters/media/hero.svg': strToU8(SAMPLE_SVG),
        'worlds/base-world.json': strToU8(
          JSON.stringify({
            id: 'base-world',
            version: '1.0.0',
            title: 'Base World',
            tier0Blocks: [{ id: 'law-1', order: 1, content: 'Gravity pulls downward.' }],
            loreEntries: [],
            ruleBlocks: [],
          }),
        ),
        'characters/hero.json': strToU8(
          JSON.stringify({
            id: 'hero',
            version: '1.0.0',
            name: 'Hero',
            persona: { coreIdentity: 'Brave explorer.' },
            presentation: { avatar: './media/hero.svg' },
          }),
        ),
        'scenarios/quest.json': strToU8(
          JSON.stringify({
            id: 'quest',
            version: '1.0.0',
            title: 'The Quest',
            mode: 'dm',
            worldId: 'base-world',
            characterIds: ['hero'],
            openings: [],
          }),
        ),
      });

      const imported = await assets.importArchive(zip, { signal });
      expect(imported.kind).toBe('imported-fast');
      if (imported.kind !== 'imported-fast') return;
      expect(imported.layerIds).toEqual([parseLayerId('companion-a')]);
      expect(imported.worldIds).toEqual([parseWorldId('base-world')]);
      expect(imported.characterIds).toEqual([parseCharacterId('hero')]);
      expect(imported.scenarioIds).toEqual([parseScenarioId('quest')]);

      // Verify actor media was rewritten to CAS URI and stored in CAS pool
      const compLayer = assets.getLayer(parseLayerId('companion-a'));
      expect(compLayer).toBeDefined();
      const actor = compLayer?.actors?.[parseCharacterId('hero-a')];
      expect(actor).not.toBeNull();
      expect(actor?.presentation.avatar.startsWith('cas://sha256/')).toBe(true);
      if (actor !== undefined && actor !== null) {
        const casBlob = await assets.readCasAsset(extractCasSha256(actor.presentation.avatar));
        expect(casBlob?.mimeType).toBe('image/svg+xml');
      }

      // 2. listLayers() returns native + lifted layers deduplicated in sorted order
      const unified = assets.listLayers();
      expect(unified.map((l) => l.id)).toEqual([
        parseLayerId('base-world'),
        parseLayerId('companion-a'),
        parseLayerId('hero'),
        parseLayerId('quest'),
      ]);
      expect(assets.listAssets().layers?.map((l) => l.id)).toEqual(unified.map((l) => l.id));

      // 3. Native prompt_layers takes precedence over lifted world of the same ID
      const worldLayerBefore = assets.getLayer(parseLayerId('base-world'));
      expect(worldLayerBefore?.title).toBe('Base World');

      assets.saveLayer({
        id: parseLayerId('base-world'),
        version: '2.0.0',
        title: 'Overridden Native Base World',
        archetype: 'lore',
        sections: { 'world:override': { order: 10, content: 'Native layer wins!' } },
      });

      const worldLayerAfter = assets.getLayer(parseLayerId('base-world'));
      expect(worldLayerAfter?.title).toBe('Overridden Native Base World');
      expect(assets.listLayers().find((l) => l.id === parseLayerId('base-world'))?.title).toBe(
        'Overridden Native Base World',
      );

      // Deleting the native override restores the lifted world fallback!
      expect(assets.deleteLayer(parseLayerId('base-world'))).toBe(true);
      expect(assets.deleteLayer(parseLayerId('base-world'))).toBe(false);
      expect(assets.getLayer(parseLayerId('base-world'))?.title).toBe('Base World');

      // 4. Export targetKind: 'layer' and re-import cleanly into a fresh DB
      const exported = await assets.exportBundle(
        { format: 'vtavern', targetKind: 'layer', targetId: 'companion-a' },
        signal,
      );
      expect(exported.fileName).toBe('layer-companion-a.vtavern');

      const freshDir = createTempDir();
      const freshCtx = new Context();
      try {
        const freshDb = new VirtualismDbService(freshCtx, {
          dbPath: join(freshDir, 'fresh.sqlite'),
        });
        const freshAssets = new VirtualismAssetsService(freshCtx, {
          db: freshDb,
          rootDir: freshDir,
        });
        const zipBytes = new Uint8Array(Buffer.from(exported.bytesBase64, 'base64'));
        const reimported = await freshAssets.importArchive(zipBytes, { signal });
        expect(reimported.kind).toBe('imported-fast');
        const restored = freshAssets.getLayer(parseLayerId('companion-a'));
        expect(restored?.title).toBe('Companion A');
        expect(restored?.triggers?.['mem:tea']?.cue).toBe('drinking warm jasmine tea at night');
        const restoredActor = restored?.actors?.[parseCharacterId('hero-a')];
        expect(restoredActor).not.toBeNull();
        if (restoredActor !== undefined && restoredActor !== null) {
          const restoredMedia = await freshAssets.readCasAsset(
            extractCasSha256(restoredActor.presentation.avatar),
          );
          expect(restoredMedia?.mimeType).toBe('image/svg+xml');
        }
        freshDb.close();
      } finally {
        await freshCtx.fiber.dispose();
      }

      db.close();
    } finally {
      await ctx.fiber.dispose();
    }
  });
});
