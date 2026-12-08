import { strToU8, unzipSync, zipSync } from 'fflate';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { locateZipEocd, unpackSafeZip } from '../classifier/zip-guard.ts';
import { decodePolyglotOrFallback, encodePolyglotPoster } from '../polyglot.ts';
import { parsePngChunks, readVirtualismRefFromPng, VIRTUALISM_ITXT_KEYWORD } from './png-chunks.ts';
import { decodePngToRgba } from './qr-badge.ts';
import { inspectPolyglotZipOffsets } from './zip-offset.ts';

function createCoverPng(width: number, height: number): Uint8Array {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      png.data[idx] = (x * 3) & 0xff;
      png.data[idx + 1] = (y * 2) & 0xff;
      png.data[idx + 2] = 96;
      png.data[idx + 3] = 255;
    }
  }
  const buf = PNG.sync.write(png, { colorType: 6 });
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

describe('Polyglot PNG+ZIP encoder & 3-tier fallback decoder', () => {
  const sourceUrl = 'https://cards.virtualism.example/packs/elena-v1.vtavern';

  function makeSampleZip(): Uint8Array {
    return zipSync({
      'package.json': strToU8(
        JSON.stringify({
          name: '@community/elena-card',
          version: '1.0.0',
          virtualism: { schemaVersion: 1 },
        }),
      ),
      'notes/readme.md': strToU8('# Elena\nKeeper of Mist Harbor.'),
    });
  }

  it('shifts BOTH Central Directory localHeaderOffset (+42) and EOCD centralDirectoryOffset (+16) by +pngBytes.byteLength', () => {
    const coverPng = createCoverPng(320, 320);
    const originalZip = makeSampleZip();
    const origEocd = locateZipEocd(originalZip);
    const origOffsets = inspectPolyglotZipOffsets(originalZip);
    expect(origEocd).toBeDefined();
    expect(origOffsets).toBeDefined();

    const encoded = encodePolyglotPoster({
      coverPng,
      zipArchive: originalZip,
      sourceUrl,
      embedQrBadge: true,
    });

    // PNG prefix must still decode cleanly as a valid PNG with virtualism.ref iTXt chunk
    const { chunks, pngByteLength } = parsePngChunks(encoded.polyglotBytes);
    expect(pngByteLength).toBe(encoded.pngByteLength);
    expect(chunks.some((c) => c.type === 'iTXt')).toBe(true);

    const refMeta = readVirtualismRefFromPng(encoded.polyglotBytes);
    expect(refMeta).toEqual({
      schemaVersion: 1,
      sourceUrl,
      sha256: encoded.zipSha256,
    });

    // Verify exact dual offset shift by +P
    const shiftedOffsets = inspectPolyglotZipOffsets(encoded.polyglotBytes);
    expect(shiftedOffsets).toBeDefined();
    if (origEocd !== undefined && origOffsets !== undefined && shiftedOffsets !== undefined) {
      expect(shiftedOffsets.centralDirectoryOffset).toBe(
        origEocd.centralDirectoryOffset + pngByteLength,
      );
      expect(shiftedOffsets.localHeaderOffsets).toEqual(
        origOffsets.localHeaderOffsets.map((off) => off + pngByteLength),
      );
    }

    // Tier 1 direct offline unpack directly from the full polyglot PNG+ZIP bytes!
    const tier1 = decodePolyglotOrFallback({ bytes: encoded.polyglotBytes });
    expect(tier1.kind).toBe('polyglot-zip');
    if (tier1.kind === 'polyglot-zip') {
      expect(tier1.tier).toBe(1);
      expect(tier1.metadata?.sourceUrl).toBe(sourceUrl);
      const unpacked = unpackSafeZip(tier1.archiveBytes);
      expect(new TextDecoder().decode(unpacked.get('notes/readme.md'))).toBe(
        '# Elena\nKeeper of Mist Harbor.',
      );
      // Verify standard third-party PKZIP reader (`fflate.unzipSync`) also reads the shifted polyglot directly
      const standardUnzip = unzipSync(encoded.polyglotBytes);
      expect(new TextDecoder().decode(standardUnzip['notes/readme.md'])).toBe(
        '# Elena\nKeeper of Mist Harbor.',
      );
    }
  });

  it('falls back to Tier 2 (iTXt virtualism.ref) when social platform strips the ZIP tail', () => {
    const coverPng = createCoverPng(320, 320);
    const originalZip = makeSampleZip();
    const encoded = encodePolyglotPoster({
      coverPng,
      zipArchive: originalZip,
      sourceUrl,
      embedQrBadge: true,
    });

    // Truncate right after IEND (simulating CDN/chat stripping trailing bytes)
    const truncatedPng = encoded.polyglotBytes.subarray(0, encoded.pngByteLength);
    const tier2 = decodePolyglotOrFallback({ bytes: truncatedPng });
    expect(tier2).toEqual({
      kind: 'remote-fallback-needed',
      tier: 2,
      sourceUrl,
      expectedSha256: encoded.zipSha256,
    });
  });

  it('falls back to Tier 3 (pure-JS jsqr corner scan) when re-encoded without ZIP tail or iTXt chunks', () => {
    const coverPng = createCoverPng(360, 360);
    const originalZip = makeSampleZip();
    const encoded = encodePolyglotPoster({
      coverPng,
      zipArchive: originalZip,
      sourceUrl,
      embedQrBadge: true,
    });

    // Decode pixels and re-pack as a brand-new PNG with zero iTXt metadata and zero ZIP tail
    const rgba = decodePngToRgba(encoded.polyglotBytes);
    expect(rgba).toBeDefined();
    if (rgba === undefined) {
      return;
    }

    // Also simulate slight lossy quantization noise (like JPEG/WebP recompression)
    const noisyData = new Uint8ClampedArray(rgba.data.length);
    for (let i = 0; i < rgba.data.length; i += 4) {
      noisyData[i] = Math.min(255, Math.max(0, (rgba.data[i] ?? 0) + ((i % 7) - 3)));
      noisyData[i + 1] = Math.min(255, Math.max(0, (rgba.data[i + 1] ?? 0) + ((i % 5) - 2)));
      noisyData[i + 2] = Math.min(255, Math.max(0, (rgba.data[i + 2] ?? 0) + ((i % 3) - 1)));
      noisyData[i + 3] = 255;
    }

    const tier3FromRgba = decodePolyglotOrFallback({
      rgbaFrame: { data: noisyData, width: rgba.width, height: rgba.height },
    });
    expect(tier3FromRgba).toEqual({
      kind: 'remote-fallback-needed',
      tier: 3,
      sourceUrl,
    });

    // Also test Tier 3 directly from a metadata-stripped PNG buffer
    const strippedPngObj = new PNG({ width: rgba.width, height: rgba.height });
    strippedPngObj.data = Buffer.from(noisyData);
    const strippedPngBytes = new Uint8Array(PNG.sync.write(strippedPngObj));
    expect(parsePngChunks(strippedPngBytes).chunks.some((c) => c.type === 'iTXt')).toBe(false);
    expect(VIRTUALISM_ITXT_KEYWORD).toBe('virtualism.ref');

    const tier3FromStrippedPng = decodePolyglotOrFallback({ bytes: strippedPngBytes });
    expect(tier3FromStrippedPng).toEqual({
      kind: 'remote-fallback-needed',
      tier: 3,
      sourceUrl,
    });
  });

  it('returns unrecognized for arbitrary non-polyglot non-QR buffers', () => {
    const plainPng = createCoverPng(64, 64);
    const result = decodePolyglotOrFallback({ bytes: plainPng });
    expect(result.kind).toBe('unrecognized');
  });
});
