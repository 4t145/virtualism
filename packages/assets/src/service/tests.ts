import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import * as clientConnectionPlugin from '@deepseek-ai/dsh-client-connection';
import {
  BUILTIN_CAPABILITY_IDS,
  extractCasSha256,
  parseCharacterId,
  parseLayerId,
  readCastCapability,
  VIRTUALISM_FETCH_CAS_PATH,
  VIRTUALISM_FETCH_UPLOAD_PATH,
  VIRTUALISM_RPC_CHANNEL,
  VIRTUALISM_RPC_SCHEMAS,
} from '@virtualism/shared';
import { strToU8, zipSync } from 'fflate';
import { PNG } from 'pngjs';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import * as assetsPlugin from '../index.ts';
import { encodePolyglotPoster } from '../polyglot.ts';
import {
  CAS_CACHE_CONTROL_HEADER,
  handleBundleUploadFetchRequest,
  handleCasFetchRequest,
} from '../rpc-handlers.ts';
import { VirtualismAssetsService } from '../service.ts';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'virtualism-assets-e2e-'));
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

function createValidPng(width: number, height: number, fillR = 40): Uint8Array {
  const png = new PNG({ width, height });
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = fillR;
    png.data[i + 1] = 80;
    png.data[i + 2] = 140;
    png.data[i + 3] = 255;
  }
  const buf = PNG.sync.write(png, { colorType: 6 });
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

function makeLayerBundleZip(): Uint8Array {
  const avatarPng = createValidPng(64, 64, 180);
  return zipSync({
    'package.json': strToU8(
      JSON.stringify({
        name: '@community/elena-pack',
        version: '1.0.0',
        virtualism: {
          schemaVersion: 1,
          layers: ['./layers/mist-harbor.json', './layers/elena.yaml', './layers/dockside.json'],
        },
      }),
    ),
    'layers/mist-harbor.json': strToU8(
      JSON.stringify({
        id: 'mist-harbor',
        version: '1.0.0',
        title: 'Mist Harbor',
        archetype: 'lore',
        playable: false,
        sections: {
          fog: { order: 1, content: 'Heavy sea fog.' },
        },
      }),
    ),
    'layers/elena.yaml': strToU8(
      [
        'id: elena',
        'version: 1.0.0',
        'title: Elena',
        'archetype: persona',
        'playable: false',
        'sections:',
        '  persona-elena:',
        '    order: 300',
        '    actor: elena',
        '    content: Watchful lighthouse keeper.',
        'capabilities:',
        '  cast:',
        '    actors:',
        '      elena:',
        '        id: elena',
        '        name: Elena',
        '        presentation:',
        '          avatar: ./media/avatar.png',
      ].join('\n'),
    ),
    'layers/media/avatar.png': avatarPng,
    'layers/dockside.json': strToU8(
      JSON.stringify({
        id: 'dockside',
        version: '1.0.0',
        title: 'Dockside Meeting',
        archetype: 'recipe',
        playable: true,
        includes: ['mist-harbor', 'elena'],
        capabilities: {
          [BUILTIN_CAPABILITY_IDS.dramaXml]: true,
          [BUILTIN_CAPABILITY_IDS.openings]: {
            items: {
              intro: {
                id: 'intro',
                title: 'First Light',
                segments: [
                  { kind: 'narration', id: 'seg-0', markdown: 'Lanterns glow.', closed: true },
                ],
              },
            },
          },
        },
      }),
    ),
  });
}

describe('VirtualismAssetsService & Cordis Plugin Integration', () => {
  it('mounts virtualismDb, virtualismRpc, virtualismAssets, executes RPC endpoints, and exports/re-imports Polyglot posters', async () => {
    const rootDir = createTempDir();
    const ctx = new Context();
    const fiber = ctx.plugin(assetsPlugin, {
      dbPath: join(rootDir, 'virtualism.sqlite'),
      rootDir,
    });
    await fiber;

    const rpc = ctx.get('virtualismRpc');
    const assets = ctx.get('virtualismAssets');
    expect(rpc).toBeDefined();
    expect(assets).toBeInstanceOf(VirtualismAssetsService);
    expect(rpc?.listEndpoints()).toEqual([
      'assets/approveCodeTrust',
      'assets/exportBundle',
      'assets/list',
      'layers/delete',
      'layers/list',
      'layers/save',
    ]);

    if (!(assets instanceof VirtualismAssetsService) || rpc === undefined) {
      throw new Error('Expected initialized VirtualismAssetsService and VirtualismRpcRouter');
    }

    const ac = new AbortController();

    // 1. Import fast-data bundle
    const importRes = await assets.importArchive(makeLayerBundleZip(), { signal: ac.signal });
    expect(importRes.kind).toBe('imported-fast');
    if (importRes.kind !== 'imported-fast') {
      return;
    }
    expect(importRes.layerIds).toEqual([
      parseLayerId('mist-harbor'),
      parseLayerId('elena'),
      parseLayerId('dockside'),
    ]);
    expect(importRes.ingestedMediaCount).toBe(1);

    // 2. Verify assets/list RPC
    const listed = VIRTUALISM_RPC_SCHEMAS['assets/list'].response.parse(
      await rpc.dispatch('assets/list', {}, ac.signal),
    );
    expect(listed.packages).toHaveLength(1);
    expect(listed.packages[0]?.packageName).toBe('@community/elena-pack');
    expect(listed.layers.map((l) => l.id)).toEqual([
      parseLayerId('dockside'),
      parseLayerId('elena'),
      parseLayerId('mist-harbor'),
    ]);
    expect(listed.pendingCodeTrust).toEqual([]);

    // 3. Layer RPC CRUD
    const customLayerId = parseLayerId('cozy-tweak');
    const savedLayer = await rpc.dispatch(
      'layers/save',
      {
        layer: {
          id: customLayerId,
          version: '1.0.0',
          title: 'Cozy Tweak',
          archetype: 'tweak',
          sections: {
            'tone:cozy': { order: 400, content: 'Keep responses warm and concise.' },
          },
        },
      },
      ac.signal,
    );
    expect(savedLayer).toMatchObject({ layer: { id: 'cozy-tweak' } });

    const layerList = VIRTUALISM_RPC_SCHEMAS['layers/list'].response.parse(
      await rpc.dispatch('layers/list', {}, ac.signal),
    );
    expect(layerList.layers.some((l) => l.id === customLayerId)).toBe(true);

    const deletedLayer = await rpc.dispatch('layers/delete', { layerId: customLayerId }, ac.signal);
    expect(deletedLayer).toEqual({ deleted: true, layerId: customLayerId });

    // 4a. Export as .vtavern ZIP via RPC, verifying self-contained assets/<sha256>.png
    const vtavernRaw = await rpc.dispatch(
      'assets/exportBundle',
      {
        format: 'vtavern',
        targetId: 'elena',
      },
      ac.signal,
    );
    const vtavernExported =
      VIRTUALISM_RPC_SCHEMAS['assets/exportBundle'].response.parse(vtavernRaw);
    expect(vtavernExported.fileName).toBe('layer-elena.vtavern');
    expect(vtavernExported.mimeType).toBe('application/zip');
    const vtavernBytes = new Uint8Array(Buffer.from(vtavernExported.bytesBase64, 'base64'));
    const vtavernEntries = assetsPlugin.unpackSafeZip(vtavernBytes);
    const elenaOrigLayer = assets.getLayer(parseLayerId('elena'));
    const elenaOrig = readCastCapability(elenaOrigLayer?.capabilities).actors[
      parseCharacterId('elena')
    ];
    expect(elenaOrig?.presentation.avatar).toBeDefined();
    if (elenaOrig?.presentation.avatar !== undefined) {
      const expectedAssetEntry = `assets/${extractCasSha256(elenaOrig.presentation.avatar)}.png`;
      expect(vtavernEntries.has(expectedAssetEntry)).toBe(true);
    }

    // 4b. Export dockside recipe (transitive closure) as Polyglot PNG+ZIP poster and re-import into fresh DB
    const coverPng = createValidPng(320, 320, 90);
    const exportedRaw = await rpc.dispatch(
      'assets/exportBundle',
      {
        format: 'polyglot-poster',
        targetId: 'dockside',
        coverPngBase64: Buffer.from(coverPng).toString('base64'),
        sourceUrl: 'https://cards.virtualism.example/dockside.vtavern',
      },
      ac.signal,
    );
    const exported = VIRTUALISM_RPC_SCHEMAS['assets/exportBundle'].response.parse(exportedRaw);

    expect(exported.fileName).toBe('layer-dockside.png');
    expect(exported.mimeType).toBe('image/png');
    const polyglotBytes = new Uint8Array(Buffer.from(exported.bytesBase64, 'base64'));

    const freshDir = createTempDir();
    const freshCtx = new Context();
    const freshFiber = freshCtx.plugin(assetsPlugin, {
      dbPath: join(freshDir, 'virtualism.sqlite'),
      rootDir: freshDir,
    });
    await freshFiber;

    const freshAssets = freshCtx.get('virtualismAssets');
    expect(freshAssets).toBeInstanceOf(VirtualismAssetsService);
    if (freshAssets instanceof VirtualismAssetsService) {
      const reimported = await freshAssets.importArchive(polyglotBytes, { signal: ac.signal });
      expect(reimported.kind).toBe('imported-fast');
      const restoredElenaLayer = freshAssets.getLayer(parseLayerId('elena'));
      const restoredElena = readCastCapability(restoredElenaLayer?.capabilities).actors[
        parseCharacterId('elena')
      ];
      expect(restoredElena?.presentation.avatar).toBeDefined();
      if (restoredElena?.presentation.avatar !== undefined) {
        const avatarSha = extractCasSha256(restoredElena.presentation.avatar);
        const restoredAvatar = await freshAssets.readCasAsset(avatarSha, ac.signal);
        expect(restoredAvatar?.mimeType).toBe('image/png');
      }
    }

    await freshFiber.dispose();
    await fiber.dispose();
  });

  it('stages code-trust bundles, delegates approval to ctx.get("pluginManager") when mounted, and cleans up rejections', async () => {
    const rootDir = createTempDir();
    const ctx = new Context();
    const installedSpecs: Array<{ readonly spec: string; readonly hasPackageJson: boolean }> = [];

    const pmFiber = ctx.plugin((c) => {
      c.reflect.provide('pluginManager', {
        installBundle: async (spec: string) => {
          installedSpecs.push({
            spec,
            hasPackageJson: existsSync(join(spec, 'package.json')),
          });
          return { ok: true };
        },
      });
    });
    await pmFiber;

    const fiber = ctx.plugin(assetsPlugin, {
      dbPath: join(rootDir, 'virtualism.sqlite'),
      rootDir,
    });
    await fiber;

    const assets = ctx.get('virtualismAssets');
    const rpc = ctx.get('virtualismRpc');
    if (!(assets instanceof VirtualismAssetsService) || rpc === undefined) {
      throw new Error('Expected plugin services');
    }

    const codeZip = zipSync({
      'package.json': strToU8(
        JSON.stringify({
          name: '@community/custom-combat',
          version: '0.2.0',
          main: './index.js',
          dependencies: { zod: '^4.0.0' },
        }),
      ),
      'index.js': strToU8('export const ready = true;'),
    });

    const ac = new AbortController();
    const stagedA = await assets.importArchive(codeZip, { signal: ac.signal });
    expect(stagedA.kind).toBe('requires-code-trust');
    if (stagedA.kind !== 'requires-code-trust') {
      return;
    }

    const rejectRes = await rpc.dispatch(
      'assets/approveCodeTrust',
      { stagingId: stagedA.pending.stagingId, approved: false },
      ac.signal,
    );
    expect(rejectRes).toEqual({
      stagingId: stagedA.pending.stagingId,
      status: 'rejected',
      packageName: '@community/custom-combat',
    });
    expect(installedSpecs).toHaveLength(0);

    const stagedB = await assets.importArchive(codeZip, { signal: ac.signal });
    expect(stagedB.kind).toBe('requires-code-trust');
    if (stagedB.kind !== 'requires-code-trust') {
      return;
    }
    const approveRes = await rpc.dispatch(
      'assets/approveCodeTrust',
      { stagingId: stagedB.pending.stagingId, approved: true },
      ac.signal,
    );
    expect(approveRes).toEqual({
      stagingId: stagedB.pending.stagingId,
      status: 'installed',
      packageName: '@community/custom-combat',
    });
    expect(installedSpecs).toHaveLength(1);
    expect(installedSpecs[0]?.hasPackageJson).toBe(true);
    if (installedSpecs[0] !== undefined) {
      expect(existsSync(installedSpecs[0].spec)).toBe(false);
    }

    expect(assets.listAssets().pendingCodeTrust).toEqual([]);
    await fiber.dispose();
    await pmFiber.dispose();
  });

  it('serves CAS GET/HEAD with immutable caching and enforces streaming upload byte cap on Fetch routes', async () => {
    const rootDir = createTempDir();
    const ctx = new Context();
    const connFiber = ctx.plugin(clientConnectionPlugin);
    await connFiber;

    const assetsFiber = ctx.plugin(assetsPlugin, {
      dbPath: join(rootDir, 'virtualism.sqlite'),
      rootDir,
    });
    await assetsFiber;

    const connection = ctx.get('connection');
    const assets = ctx.get('virtualismAssets');
    expect(connection).toBeDefined();
    expect(assets).toBeInstanceOf(VirtualismAssetsService);
    if (connection === undefined || !(assets instanceof VirtualismAssetsService)) {
      return;
    }

    const sharedFetch = connection.createSharedFetchHandler('/api');

    // 1. Upload via streaming POST /api/virtualism/bundles/upload through HostConnectionService
    const bundleZip = makeLayerBundleZip();
    const uploadReq = new Request(`http://127.0.0.1${VIRTUALISM_FETCH_UPLOAD_PATH}`, {
      method: 'POST',
      body: Buffer.from(bundleZip),
    });
    const uploadRes = await sharedFetch.fetch(uploadReq, connection.browserPeer);
    expect(uploadRes.status).toBe(200);
    const uploadSchema = z.object({
      ok: z.boolean(),
      outcome: z.object({ kind: z.string() }),
    });
    const uploadJson = uploadSchema.parse(await uploadRes.json());
    expect(uploadJson.ok).toBe(true);
    expect(uploadJson.outcome.kind).toBe('imported-fast');

    // 2. Fetch ingested avatar via GET & HEAD /api/virtualism/cas?sha256=...
    const elenaLayer = assets.getLayer(parseLayerId('elena'));
    const elena = readCastCapability(elenaLayer?.capabilities).actors[parseCharacterId('elena')];
    expect(elena?.presentation.avatar).toBeDefined();
    if (elena?.presentation.avatar === undefined) {
      return;
    }
    const sha = extractCasSha256(elena.presentation.avatar);

    const casGetRes = await sharedFetch.fetch(
      new Request(`http://127.0.0.1${VIRTUALISM_FETCH_CAS_PATH}?sha256=${sha}`, { method: 'GET' }),
      connection.browserPeer,
    );
    expect(casGetRes.status).toBe(200);
    expect(casGetRes.headers.get('content-type')).toBe('image/png');
    expect(casGetRes.headers.get('cache-control')).toBe(CAS_CACHE_CONTROL_HEADER);
    const casBody = new Uint8Array(await casGetRes.arrayBuffer());
    expect(casBody.byteLength).toBeGreaterThan(0);

    const casHeadRes = await handleCasFetchRequest(
      assets,
      new Request(`http://127.0.0.1${VIRTUALISM_FETCH_CAS_PATH}?sha256=${sha}`, { method: 'HEAD' }),
    );
    expect(casHeadRes.status).toBe(200);
    expect(casHeadRes.headers.get('content-length')).toBe(String(casBody.byteLength));
    expect(await casHeadRes.text()).toBe('');

    // 3. Invalid SHA-256 -> 400
    const badShaRes = await handleCasFetchRequest(
      assets,
      new Request(`http://127.0.0.1${VIRTUALISM_FETCH_CAS_PATH}?sha256=not-a-hash`),
    );
    expect(badShaRes.status).toBe(400);

    // 4. Streaming byte cap enforcement -> 413 Payload Too Large
    const oversizedStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(1024));
        controller.enqueue(new Uint8Array(1024));
        controller.close();
      },
    });
    const streamInit: RequestInit & { duplex: 'half' } = {
      method: 'POST',
      body: oversizedStream,
      duplex: 'half',
    };
    const cappedRes = await handleBundleUploadFetchRequest(
      assets,
      new Request(`http://127.0.0.1${VIRTUALISM_FETCH_UPLOAD_PATH}`, streamInit),
      { maxUploadBytes: 1500 },
    );
    expect(cappedRes.status).toBe(413);

    // 5. Truncated polyglot poster upload returns Tier 2 remote-fallback-needed
    const poly = encodePolyglotPoster({
      coverPng: createValidPng(256, 256),
      zipArchive: bundleZip,
      sourceUrl: 'https://cards.virtualism.example/truncated.vtavern',
    });
    const truncated = poly.polyglotBytes.subarray(0, poly.pngByteLength);
    const fallbackRes = await handleBundleUploadFetchRequest(
      assets,
      new Request(`http://127.0.0.1${VIRTUALISM_FETCH_UPLOAD_PATH}`, {
        method: 'POST',
        body: Buffer.from(truncated),
      }),
    );
    expect(fallbackRes.status).toBe(200);
    const fallbackSchema = z.object({
      outcome: z.object({
        kind: z.string(),
        tier: z.number(),
        sourceUrl: z.string(),
      }),
    });
    const fallbackJson = fallbackSchema.parse(await fallbackRes.json());
    expect(fallbackJson.outcome).toEqual({
      kind: 'remote-fallback-needed',
      tier: 2,
      sourceUrl: 'https://cards.virtualism.example/truncated.vtavern',
    });

    expect(VIRTUALISM_RPC_CHANNEL).toBe('/virtualism');

    await assetsFiber.dispose();
    await connFiber.dispose();
  });
});
