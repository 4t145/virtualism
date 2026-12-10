import { parseCasSha256, parseLayerId } from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import { type BundleImportApi, decodeQrSourceUrlFromRgba } from './api/upload-client.ts';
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
});
