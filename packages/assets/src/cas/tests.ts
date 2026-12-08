import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseCasSha256 } from '@virtualism/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { CasStore, computeSha256, sniffMediaMimeType } from '../cas.ts';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'virtualism-cas-test-'));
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

// Minimal 1x1 PNG header + bytes
const SAMPLE_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const SAMPLE_WEBP = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]);
const SAMPLE_OGG = new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0x00, 0x02, 0x00, 0x00]);
const SAMPLE_SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');

describe('CasStore', () => {
  it('sniffs supported image and audio MIME types from magic bytes', () => {
    expect(sniffMediaMimeType(SAMPLE_PNG)).toBe('image/png');
    expect(sniffMediaMimeType(SAMPLE_WEBP)).toBe('image/webp');
    expect(sniffMediaMimeType(SAMPLE_OGG)).toBe('audio/ogg');
    expect(sniffMediaMimeType(SAMPLE_SVG)).toBe('image/svg+xml');
    expect(sniffMediaMimeType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffMediaMimeType(new TextEncoder().encode('ID3\x03\x00'))).toBe('audio/mpeg');
    expect(sniffMediaMimeType(new TextEncoder().encode('RIFF\x24\x00\x00\x00WAVEfmt '))).toBe(
      'audio/wav',
    );
    expect(
      sniffMediaMimeType(
        new Uint8Array([
          0x00, 0x00, 0x00, 0x14, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66, 0x00, 0x00, 0x00,
          0x00,
        ]),
      ),
    ).toBe('image/avif');
    expect(sniffMediaMimeType(new TextEncoder().encode('plain text not media'))).toBeUndefined();
  });

  it('stores assets atomically under cas/sha256/<2-char>/<hash>, deduplicates, and reads back', async () => {
    const rootDir = createTempDir();
    const cas = new CasStore({ rootDir });

    const first = await cas.putAsset(SAMPLE_PNG, { expectedMimeType: 'image/png' });
    expect(first.deduplicated).toBe(false);
    expect(first.mimeType).toBe('image/png');
    expect(first.uri).toBe(`cas://sha256/${first.sha256}`);
    expect(cas.getAssetPath(first.sha256)).toBe(
      join(rootDir, 'cas', 'sha256', first.sha256.slice(0, 2), first.sha256),
    );

    // Ensure no leftover .tmp files exist in the bucket directory
    const bucketFiles = readdirSync(join(rootDir, 'cas', 'sha256', first.sha256.slice(0, 2)));
    expect(bucketFiles).toEqual([first.sha256]);

    // Second write of identical bytes deduplicates
    const second = await cas.putAsset(SAMPLE_PNG);
    expect(second.deduplicated).toBe(true);
    expect(second.sha256).toBe(first.sha256);

    const loaded = await cas.readCasAsset(first.sha256);
    expect(loaded).toBeDefined();
    expect(loaded?.mimeType).toBe('image/png');
    expect(loaded?.bytes).toEqual(SAMPLE_PNG);
  });

  it('rejects empty payloads, unsupported binary data, MIME mismatches, and detects corruption', async () => {
    const rootDir = createTempDir();
    const cas = new CasStore({ rootDir });

    await expect(cas.putAsset(new Uint8Array())).rejects.toMatchObject({
      code: 'EMPTY_MEDIA_ASSET',
    });

    await expect(cas.putAsset(new TextEncoder().encode('not-an-image'))).rejects.toMatchObject({
      code: 'UNSUPPORTED_MEDIA_TYPE',
    });

    await expect(
      cas.putAsset(SAMPLE_PNG, { expectedMimeType: 'image/webp' }),
    ).rejects.toMatchObject({
      code: 'MIME_MISMATCH',
    });

    const missingSha = parseCasSha256('0'.repeat(64));
    expect(await cas.readCasAsset(missingSha)).toBeUndefined();

    // Tamper with stored file and verify integrity detection
    const stored = await cas.putAsset(SAMPLE_WEBP);
    expect(stored.sha256).toBe(computeSha256(SAMPLE_WEBP));
    writeFileSync(cas.getAssetPath(stored.sha256), SAMPLE_PNG);
    await expect(cas.readCasAsset(stored.sha256)).rejects.toMatchObject({
      code: 'CAS_CORRUPT_ASSET',
    });
  });
});
