import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import {
  BUILTIN_CAPABILITY_IDS,
  extractCasSha256,
  parseCharacterId,
  parseLayerId,
  readCastCapability,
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

describe('LayerStore & pure-layer catalog', () => {
  it('supports native CRUD, cast capability media rewriting, transitive DAG export, and clean round-trip re-import', async () => {
    const dir = createTempDir();
    const ctx = new Context();
    try {
      const db = new VirtualismDbService(ctx, { dbPath: join(dir, 'layers.sqlite') });
      const assets = new VirtualismAssetsService(ctx, { db, rootDir: dir });
      const signal = new AbortController().signal;

      const zip = zipSync({
        'package.json': strToU8(
          JSON.stringify({
            name: '@community/layer-pack',
            version: '1.0.0',
            virtualism: {
              schemaVersion: 1,
              layers: ['./layers/base-world.json', './layers/companion-a.json'],
            },
          }),
        ),
        'layers/media/companion.svg': strToU8(SAMPLE_SVG),
        'layers/base-world.json': strToU8(
          JSON.stringify({
            id: 'base-world',
            version: '1.0.0',
            title: 'Base World',
            archetype: 'lore',
            playable: false,
            sections: {
              'world:law-1': { order: 1, content: 'Gravity pulls downward.' },
            },
          }),
        ),
        'layers/companion-a.json': strToU8(
          JSON.stringify({
            id: 'companion-a',
            version: '1.0.0',
            title: 'Companion A',
            archetype: 'persona',
            playable: true,
            includes: ['base-world'],
            capabilities: {
              [BUILTIN_CAPABILITY_IDS.cast]: {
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
      });

      const imported = await assets.importArchive(zip, { signal });
      expect(imported.kind).toBe('imported-fast');
      if (imported.kind !== 'imported-fast') return;
      expect(imported.layerIds).toEqual([parseLayerId('base-world'), parseLayerId('companion-a')]);

      const compLayer = assets.getLayer(parseLayerId('companion-a'));
      expect(compLayer).toBeDefined();
      const actor = readCastCapability(compLayer?.capabilities).actors[parseCharacterId('hero-a')];
      expect(actor?.presentation.avatar?.startsWith('cas://sha256/')).toBe(true);
      if (actor?.presentation.avatar !== undefined) {
        const casBlob = await assets.readCasAsset(extractCasSha256(actor.presentation.avatar));
        expect(casBlob?.mimeType).toBe('image/svg+xml');
      }

      const listed = assets.listLayers();
      expect(listed.map((l) => l.id)).toEqual([
        parseLayerId('base-world'),
        parseLayerId('companion-a'),
      ]);
      const snapshot = assets.listAssets();
      expect(snapshot.packages).toHaveLength(1);
      expect(snapshot.layers.map((l) => l.id)).toEqual(listed.map((l) => l.id));

      // Upsert & delete CRUD
      assets.saveLayer({
        id: parseLayerId('temp-tweak'),
        version: '1.0.0',
        title: 'Temp Tweak',
        archetype: 'tweak',
        sections: { 'tone:override': { order: 10, content: 'Warm tone.' } },
      });
      expect(assets.getLayer(parseLayerId('temp-tweak'))?.title).toBe('Temp Tweak');
      expect(assets.deleteLayer(parseLayerId('temp-tweak'))).toBe(true);
      expect(assets.deleteLayer(parseLayerId('temp-tweak'))).toBe(false);

      // Export companion-a -> transitively includes base-world and packs CAS media
      const exported = await assets.exportBundle(
        { format: 'vtavern', targetId: parseLayerId('companion-a') },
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
        expect(freshAssets.getLayer(parseLayerId('base-world'))?.title).toBe('Base World');
        const restored = freshAssets.getLayer(parseLayerId('companion-a'));
        expect(restored?.title).toBe('Companion A');
        expect(restored?.triggers?.['mem:tea']?.cue).toBe('drinking warm jasmine tea at night');
        const restoredActor = readCastCapability(restored?.capabilities).actors[
          parseCharacterId('hero-a')
        ];
        expect(restoredActor?.presentation.avatar).toBeDefined();
        if (restoredActor?.presentation.avatar !== undefined) {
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
