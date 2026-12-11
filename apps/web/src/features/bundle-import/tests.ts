import { parseCasSha256, parseLayerId } from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import { createTavernRpcClient } from '../../shared/rpc-client.ts';
import {
  type BundleImportApi,
  createBundleImportApi,
  decodeQrSourceUrlFromRgba,
} from './api/upload-client.ts';
import { createBundleImportFlowStore } from './model/import-flow-store.ts';

describe('features/bundle-import', () => {
  it('handles fast-track import, code-trust approval, and visual QR fallback cleanly', async () => {
    let importedCalls = 0;
    const trustDecisions: Array<{ stagingId: string; approved: boolean }> = [];
    let mode: 'fast' | 'trust' | 'fallback' = 'fast';

    const api: BundleImportApi = {
      async uploadBundle() {
        if (mode === 'fast') {
          return {
            ok: true,
            value: {
              kind: 'imported-fast',
              packageName: '@tavern/lantern-inn',
              version: '1.2.0',
              counts: { worlds: 1, characters: 2, scenarios: 1, overlays: 0 },
              layerCount: 0,
            },
          };
        }
        if (mode === 'trust') {
          return {
            ok: true,
            value: {
              kind: 'requires-code-trust',
              pending: {
                stagingId: 'stage-42',
                packageName: '@tavern/custom-combat',
                version: '0.4.0',
                codeEntries: ['lib/client.js', 'lib/index.js'],
                externalCodeDeps: ['dice-roller'],
                createdAtMs: 123456,
              },
            },
          };
        }
        return {
          ok: true,
          value: {
            kind: 'remote-fallback-needed',
            reason: 'zip-eocd-missing',
          },
        };
      },

      async approveCodeTrust(stagingId, approved) {
        trustDecisions.push({ stagingId, approved });
        return {
          ok: true,
          value: {
            stagingId,
            status: approved ? 'installed' : 'rejected',
            ...(approved ? { packageName: '@tavern/custom-combat' } : {}),
          },
        };
      },
    };

    const store = createBundleImportFlowStore({
      api,
      onImported: () => {
        importedCalls += 1;
      },
    });

    // 1. Fast-track pure-data pack
    mode = 'fast';
    await store.importFile({
      name: 'lantern.vtavern',
      type: 'application/zip',
      bytes: new Uint8Array([1, 2, 3]),
    });
    expect(store.getSnapshot()).toEqual({
      kind: 'imported',
      packageName: '@tavern/lantern-inn',
      version: '1.2.0',
      counts: { worlds: 1, characters: 2, scenarios: 1, overlays: 0 },
    });
    expect(importedCalls).toBe(1);

    // 2. Executable code archive -> CodeTrustDialog -> approve
    mode = 'trust';
    await store.importFile({
      name: 'combat.vtavern',
      type: 'application/zip',
      bytes: new Uint8Array([4, 5, 6]),
    });
    expect(store.getSnapshot().kind).toBe('awaiting-code-trust');
    await store.resolveCodeTrust(true);
    expect(trustDecisions).toEqual([{ stagingId: 'stage-42', approved: true }]);
    expect(store.getSnapshot().kind).toBe('imported');
    expect(importedCalls).toBe(2);

    // 3. Lossy poster image triggers browser QR fallback callback
    mode = 'fallback';
    await store.importFile({
      name: 'lossy-poster.jpg',
      type: 'image/jpeg',
      bytes: new Uint8Array([0xff, 0xd8]),
      scanQrFallback: async () => 'https://example.org/bundles/lantern.vtavern',
    });
    expect(store.getSnapshot()).toEqual({
      kind: 'remote-fallback',
      fileName: 'lossy-poster.jpg',
      sourceUrl: 'https://example.org/bundles/lantern.vtavern',
      qrScanning: false,
      reason: 'zip-eocd-missing',
    });
  });

  it('returns undefined safely when scanning blank RGBA frames with jsqr', () => {
    const blank = new Uint8ClampedArray(32 * 32 * 4);
    expect(decodeQrSourceUrlFromRgba(blank, 32, 32)).toBeUndefined();
    expect(decodeQrSourceUrlFromRgba(blank, 0, 0)).toBeUndefined();
  });

  it('supports one-click importFromUrl including resolvedRemoteInputsCount and rejection handling', async () => {
    let importedCalls = 0;
    const api: BundleImportApi = {
      async uploadBundle() {
        return { ok: false, error: { code: 'UNUSED', message: 'unused' } };
      },
      async approveCodeTrust(stagingId) {
        return { ok: true, value: { stagingId, status: 'rejected' } };
      },
      async importFromUrl(request) {
        if (request.url.includes('blocked')) {
          return {
            ok: true,
            value: {
              kind: 'rejected',
              reason: { code: 'SSRF_BLOCKED', message: 'Private host denied' },
            },
          };
        }
        return {
          ok: true,
          value: {
            kind: 'imported-fast',
            packageId: 'pkg-remote-1',
            packageName: 'remote-citadel',
            version: '1.0.0',
            archiveSha256: parseCasSha256('a'.repeat(64)),
            layerIds: [parseLayerId('remote-citadel')],
            ingestedMediaCount: 0,
            resolvedRemoteInputsCount: 2,
          },
        };
      },
    };

    const store = createBundleImportFlowStore({
      api,
      onImported: () => {
        importedCalls += 1;
      },
    });

    await store.importFromUrl({ url: 'https://example.org/citadel.vrecipe' });
    expect(store.getSnapshot()).toEqual({
      kind: 'imported',
      packageName: 'remote-citadel',
      version: '1.0.0',
      counts: { worlds: 0, characters: 0, scenarios: 0, overlays: 0 },
      resolvedRemoteInputsCount: 2,
    });
    expect(importedCalls).toBe(1);

    await store.importFromUrl({ url: 'https://blocked.example.org/bad.vrecipe' });
    expect(store.getSnapshot()).toEqual({
      kind: 'rejected',
      code: 'SSRF_BLOCKED',
      message: 'Private host denied',
    });
  });

  it('unwraps real Host HTTP upload envelopes (imported-fast, rejected reason, and error envelopes) through createTavernRpcClient + createBundleImportFlowStore', async () => {
    const stubConnectionRpc = {
      call: async () => ({
        ok: false as const,
        error: { code: 'UNUSED', message: 'unused', details: {} },
      }),
    };

    // 1. Real Host HTTP 200 `{ ok: true, outcome: { kind: 'imported-fast', ... layerIds } }`
    let importedCalls = 0;
    const fastRpc = createTavernRpcClient(stubConnectionRpc, {
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            ok: true,
            outcome: {
              kind: 'imported-fast',
              packageId: 'pkg-mistport',
              packageName: 'mistport-chronicles',
              version: '2.1.0',
              archiveSha256: 'b'.repeat(64),
              layerIds: ['layer-world', 'layer-cast'],
              ingestedMediaCount: 3,
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    });
    const fastStore = createBundleImportFlowStore({
      api: createBundleImportApi(fastRpc),
      onImported: () => {
        importedCalls += 1;
      },
    });
    await fastStore.importFile({
      name: 'mistport.vrecipe',
      type: 'application/json',
      bytes: new Uint8Array([0x7b, 0x7d]),
    });
    expect(fastStore.getSnapshot()).toEqual({
      kind: 'imported',
      packageName: 'mistport-chronicles',
      version: '2.1.0',
      counts: { worlds: 0, characters: 0, scenarios: 0, overlays: 0 },
      layerCount: 2,
    });
    expect(importedCalls).toBe(1);

    // 2. Real Host HTTP 422 `{ ok: false, outcome: { kind: 'rejected', reason: { code, message } } }`
    const rejectedRpc = createTavernRpcClient(stubConnectionRpc, {
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            ok: false,
            outcome: {
              kind: 'rejected',
              reason: {
                code: 'ZIP_PATH_TRAVERSAL',
                message: 'Archive entry escapes root directory',
              },
            },
          }),
          { status: 422, headers: { 'content-type': 'application/json' } },
        ),
    });
    const rejectedStore = createBundleImportFlowStore({
      api: createBundleImportApi(rejectedRpc),
    });
    await rejectedStore.importFile({
      name: 'malicious.vtavern',
      type: 'application/zip',
      bytes: new Uint8Array([0x50, 0x4b]),
    });
    expect(rejectedStore.getSnapshot()).toEqual({
      kind: 'rejected',
      code: 'ZIP_PATH_TRAVERSAL',
      message: 'Archive entry escapes root directory',
    });

    // 3. Real Host HTTP 413 `{ ok: false, error: { code, message } }`
    const errorRpc = createTavernRpcClient(stubConnectionRpc, {
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            ok: false,
            error: {
              code: 'UPLOAD_LIMIT_EXCEEDED',
              message: 'Upload size exceeds 64 MiB limit',
            },
          }),
          { status: 413, headers: { 'content-type': 'application/json' } },
        ),
    });
    const errorStore = createBundleImportFlowStore({
      api: createBundleImportApi(errorRpc),
    });
    await errorStore.importFile({
      name: 'huge.vtavern',
      type: 'application/zip',
      bytes: new Uint8Array([0x50, 0x4b]),
    });
    expect(errorStore.getSnapshot()).toEqual({
      kind: 'rejected',
      code: 'UPLOAD_LIMIT_EXCEEDED',
      message: 'Upload size exceeds 64 MiB limit',
    });

    // 4. Backward-compatible bare unwrapped payloads continue to parse cleanly
    const legacyBareRpc = createTavernRpcClient(stubConnectionRpc, {
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            kind: 'rejected',
            code: 'LEGACY_REJECTED',
            message: 'Unwrapped legacy payload',
          }),
          { status: 422, headers: { 'content-type': 'application/json' } },
        ),
    });
    const legacyBareRes = await legacyBareRpc.uploadBundle(new Uint8Array([1]), {
      fileName: 'legacy.vtavern',
      mimeType: 'application/zip',
    });
    expect(legacyBareRes).toEqual({
      ok: true,
      value: {
        kind: 'rejected',
        code: 'LEGACY_REJECTED',
        message: 'Unwrapped legacy payload',
      },
    });
  });
});
