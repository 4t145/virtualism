import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import * as clientConnectionPlugin from '@deepseek-ai/dsh-client-connection';
import {
  BUILTIN_CAPABILITY_IDS,
  DomainError,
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
import { MAX_SINGLE_MEDIA_UPLOAD_BYTES, VirtualismAssetsService } from '../service.ts';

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
      'assets/importFromUrl',
      'assets/list',
      'assets/listMedia',
      'assets/uploadMedia',
      'layers/delete',
      'layers/list',
      'layers/moveFolder',
      'layers/save',
      'layers/saveBatch',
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
    expect(listed.media).toHaveLength(1);
    expect(listed.media?.[0]).toMatchObject({
      mimeType: 'image/png',
      label: 'avatar.png',
    });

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

  it('supports .vlayer single-layer export, .vrecipe transitive export, raw JSON import, and layers/moveFolder RPC', async () => {
    const rootDir = createTempDir();
    const ctx = new Context();
    const fiber = ctx.plugin(assetsPlugin, {
      dbPath: join(rootDir, 'virtualism.sqlite'),
      rootDir,
    });
    await fiber;

    const rpc = ctx.get('virtualismRpc');
    const assets = ctx.get('virtualismAssets');
    const db = ctx.get('virtualismDb');
    if (!(assets instanceof VirtualismAssetsService) || rpc === undefined || db === undefined) {
      throw new Error('Expected initialized assets services');
    }

    const ac = new AbortController();

    // 1. Raw JSON single-file import (single layer) with targetFolder assignment
    const baseJson = strToU8(
      JSON.stringify({
        id: 'json-base',
        version: '1.0.0',
        title: 'JSON Base Layer',
        kind: 'vlayer',
        tags: ['#world', 'steam'],
        sections: { 'world:intro': { order: 10, content: 'Harbor mist.' } },
      }),
    );
    const baseImported = await assets.importArchive(baseJson, {
      signal: ac.signal,
      targetFolder: '/community\\worlds//',
    });
    expect(baseImported.kind).toBe('imported-fast');
    expect(assets.getLayer(parseLayerId('json-base'))?.folder).toBe('community/worlds');
    expect(assets.getLayer(parseLayerId('json-base'))?.tags).toEqual(['world', 'steam']);

    // 2. Raw JSON multi-layer bundle import preserving explicit sub-folder while assigning targetFolder to root layers
    const multiJson = strToU8(
      JSON.stringify({
        name: '@community/raw-bundle',
        version: '2.0.0',
        layers: [
          {
            id: 'json-char',
            version: '1.0.0',
            title: 'JSON Character',
            kind: 'vlayer',
            folder: 'custom/chars',
          },
          {
            id: 'json-recipe',
            version: '1.0.0',
            title: 'JSON Recipe',
            kind: 'vrecipe',
            includes: ['json-base', 'json-char'],
          },
        ],
      }),
    );
    const multiImported = await assets.importArchive(multiJson, {
      signal: ac.signal,
      targetFolder: 'imported',
    });
    expect(multiImported.kind).toBe('imported-fast');
    expect(assets.getLayer(parseLayerId('json-char'))?.folder).toBe('custom/chars');
    expect(assets.getLayer(parseLayerId('json-recipe'))?.folder).toBe('imported');

    // 3. Export as .vlayer (single layer ONLY, does NOT bundle includes)
    const vlayerRaw = await rpc.dispatch(
      'assets/exportBundle',
      { format: 'vlayer', targetId: 'json-recipe' },
      ac.signal,
    );
    const vlayerExported = VIRTUALISM_RPC_SCHEMAS['assets/exportBundle'].response.parse(vlayerRaw);
    expect(vlayerExported.fileName).toBe('json-recipe.vlayer');
    expect(vlayerExported.mimeType).toBe('application/zip');
    const vlayerEntries = assetsPlugin.unpackSafeZip(
      new Uint8Array(Buffer.from(vlayerExported.bytesBase64, 'base64')),
    );
    expect(vlayerEntries.has('layers/json-recipe.json')).toBe(true);
    expect(vlayerEntries.has('layers/json-base.json')).toBe(false);
    expect(vlayerEntries.has('layers/json-char.json')).toBe(false);

    // 4. Export as .vrecipe (bundles full transitive includes closure)
    const vrecipeRaw = await rpc.dispatch(
      'assets/exportBundle',
      { format: 'vrecipe', targetId: 'json-recipe' },
      ac.signal,
    );
    const vrecipeExported =
      VIRTUALISM_RPC_SCHEMAS['assets/exportBundle'].response.parse(vrecipeRaw);
    expect(vrecipeExported.fileName).toBe('json-recipe.vrecipe');
    expect(vrecipeExported.mimeType).toBe('application/zip');
    const vrecipeEntries = assetsPlugin.unpackSafeZip(
      new Uint8Array(Buffer.from(vrecipeExported.bytesBase64, 'base64')),
    );
    expect(vrecipeEntries.has('layers/json-recipe.json')).toBe(true);
    expect(vrecipeEntries.has('layers/json-base.json')).toBe(true);
    expect(vrecipeEntries.has('layers/json-char.json')).toBe(true);

    // 5. layers/moveFolder RPC updates both SQLite folder column & def_json, and clears to root on ""
    const moved = VIRTUALISM_RPC_SCHEMAS['layers/moveFolder'].response.parse(
      await rpc.dispatch(
        'layers/moveFolder',
        { layerIds: ['json-base', 'json-recipe', 'nonexistent-id'], folder: ' /vault\\archive/ ' },
        ac.signal,
      ),
    );
    expect(moved).toEqual({ updatedCount: 2, folder: 'vault/archive' });
    expect(assets.getLayer(parseLayerId('json-base'))?.folder).toBe('vault/archive');
    expect(assets.getLayer(parseLayerId('json-recipe'))?.folder).toBe('vault/archive');
    const dbRow = db.db
      .prepare('SELECT kind, folder FROM prompt_layers WHERE id = ?')
      .get('json-recipe');
    expect(dbRow).toEqual({ kind: 'vrecipe', folder: 'vault/archive' });

    const movedToRoot = VIRTUALISM_RPC_SCHEMAS['layers/moveFolder'].response.parse(
      await rpc.dispatch('layers/moveFolder', { layerIds: ['json-recipe'], folder: '' }, ac.signal),
    );
    expect(movedToRoot).toEqual({ updatedCount: 1 });
    expect(assets.getLayer(parseLayerId('json-recipe'))?.folder).toBeUndefined();
    const rootRow = db.db
      .prepare('SELECT folder FROM prompt_layers WHERE id = ?')
      .get('json-recipe');
    expect(rootRow?.['folder']).toBeNull();

    await fiber.dispose();
  });

  it('enforces SSRF guards, SHA-256 verification, and multi-hop Nix-Flake remoteInputs resolution in importFromUrl', async () => {
    const rootDir = createTempDir();
    const ctx = new Context();
    const db = new assetsPlugin.VirtualismDbService(ctx, {
      dbPath: join(rootDir, 'remote.sqlite'),
    });

    const baseLayerPayload = strToU8(
      JSON.stringify({
        id: 'remote-base',
        version: '1.0.0',
        title: 'Remote Base World',
        kind: 'vlayer',
        sections: { 'world:core': { order: 10, content: 'Floating archipelago.' } },
      }),
    );
    const baseSha = assetsPlugin.computeSha256(baseLayerPayload);

    const midLayerPayload = strToU8(
      JSON.stringify({
        id: 'remote-mid',
        version: '1.0.0',
        title: 'Remote Mid Rules',
        kind: 'vlayer',
        includes: ['remote-base'],
        remoteInputs: {
          'remote-base': {
            url: 'https://registry.virtualism.example/layers/remote-base.vlayer.json',
            sha256: baseSha,
          },
        },
      }),
    );
    const midSha = assetsPlugin.computeSha256(midLayerPayload);

    const rootRecipePayload = strToU8(
      JSON.stringify({
        id: 'remote-recipe',
        version: '1.0.0',
        title: 'Remote Flake Recipe',
        kind: 'vrecipe',
        includes: ['remote-mid'],
        remoteInputs: {
          'remote-mid': {
            url: 'https://registry.virtualism.example/layers/remote-mid.vlayer.json',
            sha256: midSha,
          },
        },
      }),
    );
    const rootSha = assetsPlugin.computeSha256(rootRecipePayload);

    const badDepRecipePayload = strToU8(
      JSON.stringify({
        id: 'bad-dep-recipe',
        version: '1.0.0',
        title: 'Bad Dep Recipe',
        kind: 'vrecipe',
        includes: ['tampered-dep'],
        remoteInputs: {
          'tampered-dep': {
            url: 'https://registry.virtualism.example/layers/tampered.json',
            sha256: 'f'.repeat(64),
          },
        },
      }),
    );

    const cycleAPayload = strToU8(
      JSON.stringify({
        id: 'cycle-a',
        version: '1.0.0',
        title: 'Cycle A',
        kind: 'vlayer',
        includes: ['cycle-b'],
        remoteInputs: {
          'cycle-b': { url: 'https://registry.virtualism.example/cycle/b.json' },
        },
      }),
    );
    const cycleBPayload = strToU8(
      JSON.stringify({
        id: 'cycle-b',
        version: '1.0.0',
        title: 'Cycle B',
        kind: 'vlayer',
        includes: ['cycle-a'],
        remoteInputs: {
          'cycle-a': { url: 'https://registry.virtualism.example/cycle/a.json' },
        },
      }),
    );

    const fetchedUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      fetchedUrls.push(url);

      if (url === 'https://registry.virtualism.example/redirect-to-loopback') {
        return new Response(null, {
          status: 302,
          headers: { location: 'http://127.0.0.1:8080/internal-secret' },
        });
      }
      if (url === 'https://registry.virtualism.example/recipes/root.vrecipe.json') {
        return new Response(Buffer.from(rootRecipePayload), { status: 200 });
      }
      if (url === 'https://registry.virtualism.example/layers/remote-mid.vlayer.json') {
        return new Response(Buffer.from(midLayerPayload), { status: 200 });
      }
      if (url === 'https://registry.virtualism.example/layers/remote-base.vlayer.json') {
        return new Response(Buffer.from(baseLayerPayload), { status: 200 });
      }
      if (url === 'https://registry.virtualism.example/recipes/bad-dep.json') {
        return new Response(Buffer.from(badDepRecipePayload), { status: 200 });
      }
      if (url === 'https://registry.virtualism.example/layers/tampered.json') {
        return new Response(
          JSON.stringify({ id: 'tampered-dep', version: '1.0.0', title: 'Tampered' }),
          { status: 200 },
        );
      }
      if (url === 'https://registry.virtualism.example/cycle/a.json') {
        return new Response(Buffer.from(cycleAPayload), { status: 200 });
      }
      if (url === 'https://registry.virtualism.example/cycle/b.json') {
        return new Response(Buffer.from(cycleBPayload), { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    };

    const assets = new VirtualismAssetsService(ctx, {
      db,
      rootDir,
      fetchImpl: mockFetch,
    });
    const rpc = new assetsPlugin.VirtualismRpcRouter(ctx);
    assetsPlugin.registerAssetsRpcAndFetchRoutes(ctx, rpc, assets);
    const ac = new AbortController();

    // 1. SSRF Guard rejects non-HTTPS, localhost, private IPv4/CGNAT/metadata, private IPv6, and redirects to loopback
    const blockedUrls = [
      'http://registry.virtualism.example/plain.json',
      'https://localhost/secret.json',
      'https://api.localhost/secret.json',
      'https://127.0.0.1/secret.json',
      'https://10.0.0.8/secret.json',
      'https://172.16.4.2/secret.json',
      'https://192.168.1.5/secret.json',
      'https://169.254.169.254/latest/meta-data/',
      'https://100.64.0.1/cgnat.json',
      'https://[::1]/loopback.json',
      'https://[fc00::1]/ula.json',
      'https://[fe80::1]/link-local.json',
      'https://[::ffff:127.0.0.1]/mapped.json',
    ];
    for (const blocked of blockedUrls) {
      const res = await assets.importFromUrl({ url: blocked }, ac.signal);
      expect(res.kind).toBe('rejected');
      if (res.kind === 'rejected') {
        expect(res.reason.code).toBe('SSRF_BLOCKED_URL');
      }
    }
    // None of the directly blocked URLs should even invoke fetchImpl
    expect(fetchedUrls).toEqual([]);

    // Redirect from public HTTPS URL -> loopback must be caught by SSRF guard before following
    const redirectBlocked = await assets.importFromUrl(
      { url: 'https://registry.virtualism.example/redirect-to-loopback' },
      ac.signal,
    );
    expect(redirectBlocked.kind).toBe('rejected');
    if (redirectBlocked.kind === 'rejected') {
      expect(redirectBlocked.reason.code).toBe('SSRF_BLOCKED_URL');
    }

    // 2. SHA-256 mismatch rejects BEFORE unpacking and never writes layer into LayerStore
    const mismatch = await assets.importFromUrl(
      {
        url: 'https://registry.virtualism.example/recipes/root.vrecipe.json',
        expectedSha256: assetsPlugin.computeSha256(strToU8('wrong-bytes')),
      },
      ac.signal,
    );
    expect(mismatch.kind).toBe('rejected');
    if (mismatch.kind === 'rejected') {
      expect(mismatch.reason.code).toBe('SHA256_MISMATCH');
    }
    expect(assets.getLayer(parseLayerId('remote-recipe'))).toBeUndefined();

    // 3. Multi-hop Nix-Flake remoteInputs resolution via assets/importFromUrl RPC
    fetchedUrls.length = 0;
    const importedRaw = await rpc.dispatch(
      'assets/importFromUrl',
      {
        url: 'https://registry.virtualism.example/recipes/root.vrecipe.json',
        expectedSha256: rootSha,
        targetFolder: 'remote-flakes',
      },
      ac.signal,
    );
    const imported = VIRTUALISM_RPC_SCHEMAS['assets/importFromUrl'].response.parse(importedRaw);
    expect(imported.kind).toBe('imported-fast');
    if (imported.kind === 'imported-fast') {
      expect(imported.layerIds).toEqual([parseLayerId('remote-recipe')]);
      expect(imported.resolvedRemoteInputsCount).toBe(2);
    }
    expect(assets.getLayer(parseLayerId('remote-recipe'))?.folder).toBe('remote-flakes');
    expect(assets.getLayer(parseLayerId('remote-mid'))?.folder).toBe('remote-flakes');
    expect(assets.getLayer(parseLayerId('remote-base'))?.folder).toBe('remote-flakes');

    // Re-importing root skips already-installed remote inputs (0 redundant dep fetches)
    fetchedUrls.length = 0;
    const reimported = await assets.importFromUrl(
      {
        url: 'https://registry.virtualism.example/recipes/root.vrecipe.json',
        expectedSha256: rootSha,
      },
      ac.signal,
    );
    expect(reimported.kind).toBe('imported-fast');
    if (reimported.kind === 'imported-fast') {
      expect(reimported.resolvedRemoteInputsCount).toBe(0);
    }
    expect(fetchedUrls).toEqual(['https://registry.virtualism.example/recipes/root.vrecipe.json']);

    // 4. Nested remoteInput SHA-256 mismatch surfaces clean rejection and never saves tampered dep
    const badDepRes = await assets.importFromUrl(
      { url: 'https://registry.virtualism.example/recipes/bad-dep.json' },
      ac.signal,
    );
    expect(badDepRes.kind).toBe('rejected');
    if (badDepRes.kind === 'rejected') {
      expect(badDepRes.reason.code).toBe('SHA256_MISMATCH');
    }
    expect(assets.getLayer(parseLayerId('tampered-dep'))).toBeUndefined();

    // 5. Cyclic remoteInputs terminates cleanly via visited URL / installed layer guard
    const cycleRes = await assets.importFromUrl(
      { url: 'https://registry.virtualism.example/cycle/a.json' },
      ac.signal,
    );
    expect(cycleRes.kind).toBe('imported-fast');
    if (cycleRes.kind === 'imported-fast') {
      expect(cycleRes.resolvedRemoteInputsCount).toBe(1);
    }
    expect(assets.getLayer(parseLayerId('cycle-a'))).toBeDefined();
    expect(assets.getLayer(parseLayerId('cycle-b'))).toBeDefined();

    db.close();
    await ctx.fiber.dispose();
  });

  it('supports ownerProjectId SQLite v3 persistence, atomic layers/saveBatch, cascadeProjectLocal deletion, and .vlayer vs .vrecipe export scoping', async () => {
    const rootDir = createTempDir();
    const ctx = new Context();
    const fiber = ctx.plugin(assetsPlugin, {
      dbPath: join(rootDir, 'project-local.sqlite'),
      rootDir,
    });
    await fiber;

    const rpc = ctx.get('virtualismRpc');
    const assets = ctx.get('virtualismAssets');
    const db = ctx.get('virtualismDb');
    if (!(assets instanceof VirtualismAssetsService) || rpc === undefined || db === undefined) {
      throw new Error('Expected initialized assets services');
    }

    const ac = new AbortController();
    const projectAId = parseLayerId('project-citadel');
    const projectBId = parseLayerId('project-harbor');
    const sharedRulesId = parseLayerId('shared-core-rules');
    const localWorldAId = parseLayerId('citadel-local-world');
    const localNotesAId = parseLayerId('citadel-local-notes');
    const localHarborBId = parseLayerId('harbor-local-dock');

    // 1. Atomic layers/saveBatch persists project + owned project-local layers + shared rules
    const batchSavedRaw = await rpc.dispatch(
      'layers/saveBatch',
      {
        layers: [
          {
            id: sharedRulesId,
            version: '1.0.0',
            title: 'Shared Core Rules',
            kind: 'vlayer',
            folder: 'shared/rules',
          },
          {
            id: localWorldAId,
            version: '1.0.0',
            title: 'Citadel Local World',
            kind: 'vlayer',
            ownerProjectId: projectAId,
            folder: 'citadel/worlds',
            sections: { 'world:citadel': { order: 10, content: 'Sunken star stones.' } },
          },
          {
            id: localNotesAId,
            version: '1.0.0',
            title: 'Citadel Local Notes',
            kind: 'vlayer',
            ownerProjectId: projectAId,
          },
          {
            id: localHarborBId,
            version: '1.0.0',
            title: 'Harbor Local Dock',
            kind: 'vlayer',
            ownerProjectId: projectBId,
          },
          {
            id: projectBId,
            version: '1.0.0',
            title: 'Harbor Project',
            kind: 'vrecipe',
            includes: [localHarborBId],
          },
          {
            id: projectAId,
            version: '1.0.0',
            title: 'Citadel Project',
            kind: 'vrecipe',
            includes: [sharedRulesId, localWorldAId, localHarborBId],
          },
        ],
      },
      ac.signal,
    );
    const batchSaved = VIRTUALISM_RPC_SCHEMAS['layers/saveBatch'].response.parse(batchSavedRaw);
    expect(batchSaved.layers).toHaveLength(6);

    const localRow = db.db
      .prepare('SELECT owner_project_id FROM prompt_layers WHERE id = ?')
      .get(localWorldAId);
    expect(localRow?.['owner_project_id']).toBe(projectAId);
    const sharedRow = db.db
      .prepare('SELECT owner_project_id FROM prompt_layers WHERE id = ?')
      .get(sharedRulesId);
    expect(sharedRow?.['owner_project_id']).toBeNull();

    // 2. saveBatch rolls back atomically when any item fails validation (zero partial commits)
    expect(() =>
      assets.saveLayersBatch([
        {
          id: parseLayerId('should-not-persist'),
          version: '1.0.0',
          title: 'Transient Layer',
          kind: 'vlayer',
        },
        {
          id: parseLayerId('invalid-layer'),
          version: '',
          title: '',
          kind: 'vlayer',
        },
      ]),
    ).toThrow();
    expect(assets.getLayer(parseLayerId('should-not-persist'))).toBeUndefined();

    // 3. Standalone .vlayer export of a project-local layer strips ownerProjectId so re-import lands in Shared Public Library
    const standaloneRaw = await rpc.dispatch(
      'assets/exportBundle',
      { format: 'vlayer', targetId: localWorldAId },
      ac.signal,
    );
    const standaloneExported =
      VIRTUALISM_RPC_SCHEMAS['assets/exportBundle'].response.parse(standaloneRaw);
    const standaloneEntries = assetsPlugin.unpackSafeZip(
      new Uint8Array(Buffer.from(standaloneExported.bytesBase64, 'base64')),
    );
    const standaloneJsonBytes = standaloneEntries.get(`layers/${localWorldAId}.json`);
    expect(standaloneJsonBytes).toBeDefined();
    if (standaloneJsonBytes !== undefined) {
      const parsedJson = z
        .record(z.string(), z.unknown())
        .parse(JSON.parse(new TextDecoder().decode(standaloneJsonBytes)));
      expect('ownerProjectId' in parsedJson).toBe(false);
    }

    const vlayerFreshDir = createTempDir();
    const vlayerFreshCtx = new Context();
    const vlayerFreshFiber = vlayerFreshCtx.plugin(assetsPlugin, {
      dbPath: join(vlayerFreshDir, 'vlayer-import.sqlite'),
      rootDir: vlayerFreshDir,
    });
    await vlayerFreshFiber;
    const vlayerFreshAssets = vlayerFreshCtx.get('virtualismAssets');
    if (vlayerFreshAssets instanceof VirtualismAssetsService) {
      const reimported = await vlayerFreshAssets.importArchive(
        new Uint8Array(Buffer.from(standaloneExported.bytesBase64, 'base64')),
        { signal: ac.signal },
      );
      expect(reimported.kind).toBe('imported-fast');
      expect(vlayerFreshAssets.getLayer(localWorldAId)?.ownerProjectId).toBeUndefined();
    }
    await vlayerFreshFiber.dispose();

    // 4. Project .vrecipe export preserves ownerProjectId on sub-layers owned by rootLayerId,
    // keeps shared library modules unowned, and strips foreign project ownership
    const projectRaw = await rpc.dispatch(
      'assets/exportBundle',
      { format: 'vrecipe', targetId: projectAId },
      ac.signal,
    );
    const projectExported =
      VIRTUALISM_RPC_SCHEMAS['assets/exportBundle'].response.parse(projectRaw);

    const vrecipeFreshDir = createTempDir();
    const vrecipeFreshCtx = new Context();
    const vrecipeFreshFiber = vrecipeFreshCtx.plugin(assetsPlugin, {
      dbPath: join(vrecipeFreshDir, 'vrecipe-import.sqlite'),
      rootDir: vrecipeFreshDir,
    });
    await vrecipeFreshFiber;
    const vrecipeFreshAssets = vrecipeFreshCtx.get('virtualismAssets');
    if (vrecipeFreshAssets instanceof VirtualismAssetsService) {
      const reimported = await vrecipeFreshAssets.importArchive(
        new Uint8Array(Buffer.from(projectExported.bytesBase64, 'base64')),
        { signal: ac.signal },
      );
      expect(reimported.kind).toBe('imported-fast');
      expect(vrecipeFreshAssets.getLayer(projectAId)?.ownerProjectId).toBeUndefined();
      expect(vrecipeFreshAssets.getLayer(localWorldAId)?.ownerProjectId).toBe(projectAId);
      expect(vrecipeFreshAssets.getLayer(sharedRulesId)?.ownerProjectId).toBeUndefined();
      expect(vrecipeFreshAssets.getLayer(localHarborBId)?.ownerProjectId).toBeUndefined();
    }
    await vrecipeFreshFiber.dispose();

    // 5. Non-cascading delete leaves owned project-local layers intact and omits deletedLocalLayerIds
    const nonCascadeRaw = await rpc.dispatch(
      'layers/delete',
      { layerId: projectBId, cascadeProjectLocal: false },
      ac.signal,
    );
    expect(nonCascadeRaw).toEqual({ deleted: true, layerId: projectBId });
    expect(assets.getLayer(projectBId)).toBeUndefined();
    expect(assets.getLayer(localHarborBId)?.ownerProjectId).toBe(projectBId);

    // 6. Cascading delete atomically removes projectA AND all layers where owner_project_id = projectAId
    // while keeping shared library modules and other projects' layers untouched
    const cascadeRaw = await rpc.dispatch(
      'layers/delete',
      { layerId: projectAId, cascadeProjectLocal: true },
      ac.signal,
    );
    const cascadeParsed = VIRTUALISM_RPC_SCHEMAS['layers/delete'].response.parse(cascadeRaw);
    expect(cascadeParsed).toEqual({
      deleted: true,
      layerId: projectAId,
      deletedLocalLayerIds: [localNotesAId, localWorldAId],
    });
    expect(assets.getLayer(projectAId)).toBeUndefined();
    expect(assets.getLayer(localWorldAId)).toBeUndefined();
    expect(assets.getLayer(localNotesAId)).toBeUndefined();
    expect(assets.getLayer(sharedRulesId)).toBeDefined();
    expect(assets.getLayer(localHarborBId)).toBeDefined();

    await fiber.dispose();
  });

  it('supports uploadMediaAsset magic-byte sniffing, deduplication, 16 MiB cap, backfill discovery, and media RPC round-trip', async () => {
    const rootDir = createTempDir();
    const ctx = new Context();
    const fiber = ctx.plugin(assetsPlugin, {
      dbPath: join(rootDir, 'media.sqlite'),
      rootDir,
    });
    await fiber;

    const assets = ctx.get('virtualismAssets');
    const rpc = ctx.get('virtualismRpc');
    if (!(assets instanceof VirtualismAssetsService) || rpc === undefined) {
      throw new Error('Expected initialized VirtualismAssetsService and VirtualismRpcRouter');
    }

    const ac = new AbortController();

    // 1. Upload PNG (authoritative magic-byte sniffing ignores wrong client MIME), deduplicate & update metadata
    const pngBytes = createValidPng(32, 32, 120);
    const pngFirst = await assets.uploadMediaAsset(
      {
        label: '  Lantern Portrait  ',
        bytes: pngBytes,
        expectedMimeType: 'application/octet-stream',
        tags: [' #Portrait ', 'Hero', 'portrait', 'Portrait'],
      },
      ac.signal,
    );
    expect(pngFirst.deduplicated).toBe(false);
    expect(pngFirst.asset.mimeType).toBe('image/png');
    expect(pngFirst.asset.sizeBytes).toBe(pngBytes.byteLength);
    expect(pngFirst.asset.label).toBe('Lantern Portrait');
    expect(pngFirst.asset.tags).toEqual(['Portrait', 'Hero', 'portrait']);

    const pngSecond = await assets.uploadMediaAsset(
      {
        label: 'Lantern Portrait v2',
        bytes: pngBytes,
        tags: ['updated'],
      },
      ac.signal,
    );
    expect(pngSecond.deduplicated).toBe(true);
    expect(pngSecond.asset.sha256).toBe(pngFirst.asset.sha256);
    expect(pngSecond.asset.label).toBe('Lantern Portrait v2');
    expect(pngSecond.asset.tags).toEqual(['updated']);
    expect(pngSecond.asset.createdAtMs).toBe(pngFirst.asset.createdAtMs);

    // 2. Upload SVG (sanitizes <script> and sniffs image/svg+xml) and audio WAV (magic bytes RIFF...WAVE)
    const hostileSvgBytes = new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><script>alert(1)</script><circle cx="8" cy="8" r="6"/></svg>',
    );
    const svgUpload = await assets.uploadMediaAsset(
      {
        label: '   ',
        bytes: hostileSvgBytes,
      },
      ac.signal,
    );
    expect(svgUpload.deduplicated).toBe(false);
    expect(svgUpload.asset.mimeType).toBe('image/svg+xml');
    expect(svgUpload.asset.label).toBe(`asset-${svgUpload.asset.sha256.slice(0, 8)}`);
    const storedSvg = await assets.readCasAsset(svgUpload.asset.sha256, ac.signal);
    expect(new TextDecoder().decode(storedSvg?.bytes)).not.toContain('<script');

    const wavBytes = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45, 0x66, 0x6d, 0x74,
      0x20, 0x10, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00,
    ]);
    const wavUpload = await assets.uploadMediaAsset(
      {
        label: 'chime.wav',
        bytes: wavBytes,
        tags: ['sfx'],
      },
      ac.signal,
    );
    expect(wavUpload.deduplicated).toBe(false);
    expect(wavUpload.asset.mimeType).toBe('audio/wav');

    // 3. Reject unsupported bytes, empty bytes, and >16 MiB payload
    await expect(
      assets.uploadMediaAsset(
        { label: 'notes.txt', bytes: new TextEncoder().encode('plain text not media') },
        ac.signal,
      ),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof DomainError && err.code === 'UNSUPPORTED_MEDIA_TYPE',
    );

    await expect(
      assets.uploadMediaAsset({ label: 'empty', bytes: new Uint8Array(0) }, ac.signal),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof DomainError && err.code === 'EMPTY_MEDIA_ASSET',
    );

    const oversized = new Uint8Array(MAX_SINGLE_MEDIA_UPLOAD_BYTES + 1);
    await expect(
      assets.uploadMediaAsset({ label: 'huge.png', bytes: oversized }, ac.signal),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof DomainError && err.code === 'MEDIA_TOO_LARGE',
    );

    // 4. Backfill discovery: put a blob directly into CAS + reference it in a layer without indexing in SQLite
    const legacyPng = createValidPng(16, 16, 210);
    const legacyPut = await assets.cas.putAsset(legacyPng, { signal: ac.signal });
    const stageSvg = new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg"><rect width="4" height="4"/></svg>',
    );
    const stagePut = await assets.cas.putAsset(stageSvg, { signal: ac.signal });

    assets.saveLayer({
      id: parseLayerId('legacy-elena'),
      version: '1.0.0',
      title: 'Legacy Elena',
      kind: 'vlayer',
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.cast]: {
          actors: {
            elena: {
              id: 'elena',
              name: 'Elena',
              presentation: {
                avatar: legacyPut.uri,
              },
            },
          },
        },
      },
      sandboxUi: {
        title: 'Stage',
        html: `<img src="${stagePut.uri}" />`,
        mode: 'stage',
      },
    });

    const listedAfterBackfill = await assets.listMediaAssets(ac.signal);
    const backfilledAvatar = listedAfterBackfill.find((item) => item.sha256 === legacyPut.sha256);
    expect(backfilledAvatar).toBeDefined();
    expect(backfilledAvatar?.label).toBe('Elena-avatar.png');
    expect(backfilledAvatar?.mimeType).toBe('image/png');

    const backfilledStage = listedAfterBackfill.find((item) => item.sha256 === stagePut.sha256);
    expect(backfilledStage).toBeDefined();
    expect(backfilledStage?.label).toBe('Legacy Elena.svg');
    expect(backfilledStage?.mimeType).toBe('image/svg+xml');

    // Idempotent second call must not duplicate rows
    const listedAgain = await assets.listMediaAssets(ac.signal);
    expect(listedAgain).toHaveLength(listedAfterBackfill.length);

    // 5. RPC round-trip: assets/uploadMedia, assets/listMedia, assets/list, and invalid base64 rejection
    const rpcPng = createValidPng(24, 24, 55);
    const rpcUploadRaw = await rpc.dispatch(
      'assets/uploadMedia',
      {
        label: 'rpc-badge.png',
        mimeType: 'image/png',
        bytesBase64: Buffer.from(rpcPng).toString('base64'),
        tags: ['badge', 'studio'],
      },
      ac.signal,
    );
    const rpcUploaded = VIRTUALISM_RPC_SCHEMAS['assets/uploadMedia'].response.parse(rpcUploadRaw);
    expect(rpcUploaded.deduplicated).toBe(false);
    expect(rpcUploaded.asset.label).toBe('rpc-badge.png');
    expect(rpcUploaded.asset.mimeType).toBe('image/png');
    expect(rpcUploaded.asset.tags).toEqual(['badge', 'studio']);

    const rpcMediaList = VIRTUALISM_RPC_SCHEMAS['assets/listMedia'].response.parse(
      await rpc.dispatch('assets/listMedia', {}, ac.signal),
    );
    expect(rpcMediaList.media.some((item) => item.sha256 === rpcUploaded.asset.sha256)).toBe(true);
    expect(rpcMediaList.media.some((item) => item.sha256 === legacyPut.sha256)).toBe(true);

    const rpcCatalog = VIRTUALISM_RPC_SCHEMAS['assets/list'].response.parse(
      await rpc.dispatch('assets/list', {}, ac.signal),
    );
    expect(rpcCatalog.media).toEqual(rpcMediaList.media);

    await expect(
      rpc.dispatch(
        'assets/uploadMedia',
        {
          label: 'bad.png',
          bytesBase64: '!!!not-valid-base64!!!',
        },
        ac.signal,
      ),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof DomainError && err.code === 'INVALID_MEDIA_BASE64',
    );

    // 6. Archive import preserves existing user-assigned label on conflict and indexes new archive media
    const userRenamedArchiveAvatar = createValidPng(64, 64, 180);
    const customLabelUpload = await assets.uploadMediaAsset(
      {
        label: 'Custom Elena Portrait',
        bytes: userRenamedArchiveAvatar,
        tags: ['custom'],
      },
      ac.signal,
    );
    const archiveOutcome = await assets.importArchive(makeLayerBundleZip(), { signal: ac.signal });
    expect(archiveOutcome.kind).toBe('imported-fast');
    const dbForArchive = ctx.get('virtualismDb');
    const directArchiveLinks = dbForArchive?.db
      .prepare(
        'SELECT project_id FROM cas_media_project_links WHERE sha256 = ? ORDER BY project_id ASC',
      )
      .all(customLabelUpload.asset.sha256)
      .map((row) => row['project_id']);
    expect(directArchiveLinks).toEqual([parseLayerId('dockside')]);
    const afterArchiveImport = await assets.listMediaAssets(ac.signal);
    const preserved = afterArchiveImport.find(
      (item) => item.sha256 === customLabelUpload.asset.sha256,
    );
    expect(preserved?.label).toBe('Custom Elena Portrait');
    expect(preserved?.tags).toEqual(['custom']);
    expect(preserved?.projectIds).toEqual([parseLayerId('dockside'), parseLayerId('elena')]);

    await fiber.dispose();
  });

  it('persists cas_media_project_links across upload, deduplication, RPC filter, archive import, and retroactive backfill', async () => {
    const rootDir = createTempDir();
    const ctx = new Context();
    const fiber = ctx.plugin(assetsPlugin, {
      dbPath: join(rootDir, 'media-projects.sqlite'),
      rootDir,
    });
    await fiber;

    const assets = ctx.get('virtualismAssets');
    const rpc = ctx.get('virtualismRpc');
    const db = ctx.get('virtualismDb');
    if (!(assets instanceof VirtualismAssetsService) || rpc === undefined || db === undefined) {
      throw new Error('Expected initialized assets, rpc, and db services');
    }

    const ac = new AbortController();
    const projA = parseLayerId('proj-alpha');
    const projB = parseLayerId('proj-beta');
    const projC = parseLayerId('proj-gamma');

    // 1. Direct upload links projectId and preserves union across deduplicated re-uploads
    const sharedPng = createValidPng(20, 20, 90);
    const firstUpload = await assets.uploadMediaAsset(
      { label: 'shared.png', bytes: sharedPng, projectId: projA },
      ac.signal,
    );
    expect(firstUpload.deduplicated).toBe(false);
    expect(firstUpload.asset.projectIds).toEqual([projA]);

    const secondUpload = await assets.uploadMediaAsset(
      { label: 'shared.png', bytes: sharedPng, projectId: projB },
      ac.signal,
    );
    expect(secondUpload.deduplicated).toBe(true);
    expect(secondUpload.asset.projectIds).toEqual([projA, projB]);

    // Multi-project upload deduplicates and sorts projectIds ASC
    const multiPng = createValidPng(20, 20, 140);
    const multiUpload = await assets.uploadMediaAsset(
      { label: 'multi.png', bytes: multiPng, projectId: projB, projectIds: [projA, projB] },
      ac.signal,
    );
    expect(multiUpload.asset.projectIds).toEqual([projA, projB]);

    // Unlinked upload returns empty projectIds array
    const orphanPng = createValidPng(20, 20, 200);
    const orphanUpload = await assets.uploadMediaAsset(
      { label: 'orphan.png', bytes: orphanPng },
      ac.signal,
    );
    expect(orphanUpload.asset.projectIds).toEqual([]);

    // 2. Service & RPC projectId filtering
    const listA = await assets.listMediaAssets(ac.signal, { projectId: projA });
    expect(listA.map((item) => item.sha256).sort()).toEqual(
      [firstUpload.asset.sha256, multiUpload.asset.sha256].sort(),
    );
    expect(await assets.listMediaAssets(ac.signal, { projectId: projC })).toEqual([]);

    const gammaPng = createValidPng(20, 20, 15);
    const rpcUploaded = VIRTUALISM_RPC_SCHEMAS['assets/uploadMedia'].response.parse(
      await rpc.dispatch(
        'assets/uploadMedia',
        {
          label: 'gamma-cover.png',
          bytesBase64: Buffer.from(gammaPng).toString('base64'),
          projectId: projC,
        },
        ac.signal,
      ),
    );
    expect(rpcUploaded.asset.projectIds).toEqual([projC]);

    const rpcListedC = VIRTUALISM_RPC_SCHEMAS['assets/listMedia'].response.parse(
      await rpc.dispatch('assets/listMedia', { projectId: projC }, ac.signal),
    );
    expect(rpcListedC.media.map((item) => item.sha256)).toEqual([rpcUploaded.asset.sha256]);

    // 3. Retroactive project-link sync in backfillLayerMediaAssets for already-indexed CAS rows
    const retroProj = parseLayerId('proj-retro');
    const retroCastMod = parseLayerId('retro-cast-mod');
    const retroLocalLayer = parseLayerId('retro-local-stage');
    const castPng = createValidPng(16, 16, 33);
    const stagePng = createValidPng(16, 16, 66);
    const localPng = createValidPng(16, 16, 99);

    // Pre-insert into cas_media_assets with zero cas_media_project_links (simulates v4 DB upgrade)
    const castUpload = await assets.uploadMediaAsset(
      { label: 'cast-portrait.png', bytes: castPng },
      ac.signal,
    );
    const stageUpload = await assets.uploadMediaAsset(
      { label: 'stage-map.png', bytes: stagePng },
      ac.signal,
    );
    const localUpload = await assets.uploadMediaAsset(
      { label: 'local-scroll.png', bytes: localPng },
      ac.signal,
    );
    expect(castUpload.asset.projectIds).toEqual([]);
    expect(stageUpload.asset.projectIds).toEqual([]);
    expect(localUpload.asset.projectIds).toEqual([]);

    assets.saveLayersBatch([
      {
        id: retroCastMod,
        version: '1.0.0',
        title: 'Retro Cast Module',
        kind: 'vlayer',
        capabilities: {
          [BUILTIN_CAPABILITY_IDS.cast]: {
            actors: {
              detective: {
                id: 'detective',
                name: 'Detective',
                presentation: { avatar: castUpload.asset.uri },
              },
            },
          },
        },
      },
      {
        id: retroLocalLayer,
        version: '1.0.0',
        title: 'Retro Local',
        kind: 'vlayer',
        ownerProjectId: retroProj,
        sandboxUi: {
          title: 'Local HUD',
          html: `<img src="${localUpload.asset.uri}" />`,
          mode: 'hud',
        },
      },
      {
        id: retroProj,
        version: '1.0.0',
        title: 'Retro Mystery Project',
        kind: 'vrecipe',
        includes: [retroCastMod, retroLocalLayer],
        sandboxUi: {
          title: 'Stage',
          html: `<img src="${stageUpload.asset.uri}" />`,
          mode: 'stage',
        },
      },
    ]);

    const retroMedia = await assets.listMediaAssets(ac.signal, { projectId: retroProj });
    expect(retroMedia.map((item) => item.sha256).sort()).toEqual(
      [castUpload.asset.sha256, stageUpload.asset.sha256, localUpload.asset.sha256].sort(),
    );
    const retroCastEntry = retroMedia.find((item) => item.sha256 === castUpload.asset.sha256);
    expect(retroCastEntry?.projectIds).toEqual([retroProj, retroCastMod].sort());

    // Orphan remains unlinked and invisible to retroProj
    const allAfterRetro = await assets.listMediaAssets(ac.signal);
    const orphanAfterRetro = allAfterRetro.find(
      (item) => item.sha256 === orphanUpload.asset.sha256,
    );
    expect(orphanAfterRetro?.projectIds).toEqual([]);

    // 4. Standalone .vlayer archive import links ingested media to layer.ownerProjectId ?? layer.id
    const standaloneAvatarPng = createValidPng(24, 24, 177);
    const standaloneZip = zipSync({
      'package.json': strToU8(
        JSON.stringify({
          name: '@community/standalone-cast',
          version: '1.0.0',
          virtualism: {
            schemaVersion: 1,
            layers: ['./layers/solo-cast.json'],
          },
        }),
      ),
      'layers/solo-cast.json': strToU8(
        JSON.stringify({
          id: 'solo-cast',
          version: '1.0.0',
          title: 'Solo Cast',
          kind: 'vlayer',
          capabilities: {
            [BUILTIN_CAPABILITY_IDS.cast]: {
              actors: {
                bard: {
                  id: 'bard',
                  name: 'Bard',
                  presentation: { avatar: './media/bard.png' },
                },
              },
            },
          },
        }),
      ),
      'layers/media/bard.png': standaloneAvatarPng,
    });
    const standaloneOutcome = await assets.importArchive(standaloneZip, { signal: ac.signal });
    expect(standaloneOutcome.kind).toBe('imported-fast');
    const soloMedia = await assets.listMediaAssets(ac.signal, {
      projectId: parseLayerId('solo-cast'),
    });
    expect(soloMedia).toHaveLength(1);
    expect(soloMedia[0]?.projectIds).toEqual([parseLayerId('solo-cast')]);

    // Verify SQLite table stores the exact links without duplicates
    const linkCountRow = db.db
      .prepare('SELECT COUNT(*) AS cnt FROM cas_media_project_links WHERE sha256 = ?')
      .get(soloMedia[0]?.sha256 ?? '');
    expect(linkCountRow?.['cnt']).toBe(1);

    await fiber.dispose();
  });
});
