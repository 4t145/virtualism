import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  extractCasSha256,
  isCasAssetUri,
  parseCharacterId,
  readCastCapability,
  readOpeningsCapability,
} from '@virtualism/shared';
import { strToU8, zipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import { CasStore } from '../cas.ts';
import { BundleImportFlow } from '../classifier.ts';
import { sanitizeSvg } from './svg-sanitizer.ts';
import { parseSafeYaml } from './yaml-loader.ts';
import { inspectZipStructure, locateZipEocd, unpackSafeZip } from './zip-guard.ts';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'virtualism-classifier-test-'));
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

const SAMPLE_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

const SAMPLE_WEBP = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]);

function makeFastDataZip(): Uint8Array {
  return zipSync({
    'package.json': strToU8(
      JSON.stringify({
        name: '@community/mist-harbor-pack',
        version: '1.2.0',
        virtualism: {
          schemaVersion: 1,
          layers: ['./layers/mist-harbor.yaml', './layers/elena.yaml', './layers/arrival.json'],
          contentDependencies: {
            '@community/base-lore': '^1.0.0',
          },
        },
      }),
    ),
    'layers/mist-harbor.yaml': strToU8(
      [
        'id: mist-harbor',
        'version: 1.0.0',
        'title: Mist Harbor',
        'archetype: lore',
        'playable: false',
        'sections:',
        '  axiom-fog:',
        '    order: 1',
        '    content: Eternal fog blankets the piers.',
      ].join('\n'),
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
        '    content: Keeper of the old lighthouse.',
        'capabilities:',
        '  cast:',
        '    actors:',
        '      elena:',
        '        id: elena',
        '        name: Elena',
        '        presentation:',
        '          avatar: ./sprites/avatar.png',
        '          sprites:',
        '            smile: ./sprites/smile.webp',
        '            emblem: ./sprites/emblem.svg',
      ].join('\n'),
    ),
    'layers/sprites/avatar.png': SAMPLE_PNG,
    'layers/sprites/smile.webp': SAMPLE_WEBP,
    'layers/sprites/emblem.svg': strToU8(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><script>alert(1)</script><circle cx="8" cy="8" r="6" onclick="evil()"/></svg>',
    ),
    'layers/arrival.json': strToU8(
      JSON.stringify({
        id: 'harbor-arrival',
        version: '1.0.0',
        title: 'Arrival at Mist Harbor',
        archetype: 'recipe',
        playable: true,
        includes: ['mist-harbor', 'elena'],
        capabilities: {
          'drama-xml': true,
          openings: {
            items: {
              'dock-night': {
                id: 'dock-night',
                title: 'Midnight Dock',
                segments: [
                  { kind: 'narration', id: 'seg-0', markdown: 'A bell rings.', closed: true },
                ],
              },
            },
          },
        },
      }),
    ),
  });
}

describe('zip-guard security boundaries', () => {
  it('rejects ZIP bombs exceeding inflation ratio (>100:1 for >64 KiB), including forged headers', () => {
    // 256 KiB of zero bytes compresses down to ~300 bytes (> 800:1 ratio)
    const bombPayload = new Uint8Array(256 * 1024);
    const bombZip = zipSync({ 'bomb.md': bombPayload }, { level: 9 });

    expect(() => unpackSafeZip(bombZip)).toThrow(/inflation ratio/i);

    // Forge Central Directory uncompressedSize down to 100 bytes so header check passes;
    // streaming Inflate must still catch the actual >100:1 expansion during decompression.
    const forgedBomb = bombZip.slice();
    const eocd = locateZipEocd(forgedBomb);
    expect(eocd).toBeDefined();
    if (eocd !== undefined) {
      const view = new DataView(forgedBomb.buffer, forgedBomb.byteOffset, forgedBomb.byteLength);
      view.setUint32(eocd.centralDirectoryOffset + 24, 100, true);
    }
    expect(() => unpackSafeZip(forgedBomb)).toThrow(/inflation ratio/i);
  });

  it('rejects ZIP path traversal, backslashes, and absolute paths', () => {
    const traversalZip = zipSync({ '../evil.json': strToU8('{}') });
    expect(() => inspectZipStructure(traversalZip)).toThrow(/forbidden path segment/i);

    const absZip = zipSync({ '/etc/passwd.json': strToU8('{}') });
    expect(() => inspectZipStructure(absZip)).toThrow(/absolute path/i);

    const backslashZip = zipSync({ 'foo\\bar.json': strToU8('{}') });
    expect(() => inspectZipStructure(backslashZip)).toThrow(/backslash/i);
  });

  it('rejects encrypted ZIP entries (General Purpose Bit Flag bit 0)', () => {
    const archive = zipSync({ 'note.md': strToU8('secret') }).slice();
    const eocd = locateZipEocd(archive);
    expect(eocd).toBeDefined();
    if (eocd !== undefined) {
      const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
      // Set bit 0 (encrypted) in Central Directory general purpose bit flag (+8)
      const prevFlags = view.getUint16(eocd.centralDirectoryOffset + 8, true);
      view.setUint16(eocd.centralDirectoryOffset + 8, prevFlags | 0x0001, true);
    }
    expect(() => inspectZipStructure(archive)).toThrow(/Encrypted ZIP entry/i);
  });

  it('rejects ZIP64 markers, symlinks, excessive entry counts, and disallowed extensions', () => {
    const symlinkZip = zipSync({
      'link.md': [strToU8('/etc/passwd'), { os: 3, attrs: 0o120777 << 16 }],
    });
    expect(() => inspectZipStructure(symlinkZip)).toThrow(/symbolic link/i);

    const zip64Archive = zipSync({ 'a.md': strToU8('hi') }).slice();
    const eocd = locateZipEocd(zip64Archive);
    if (eocd !== undefined) {
      const view = new DataView(
        zip64Archive.buffer,
        zip64Archive.byteOffset,
        zip64Archive.byteLength,
      );
      view.setUint32(eocd.centralDirectoryOffset + 24, 0xffffffff, true);
    }
    expect(() => inspectZipStructure(zip64Archive)).toThrow(/ZIP64/i);

    const exeZip = zipSync({ 'payload.exe': strToU8('MZ') });
    expect(() => inspectZipStructure(exeZip)).toThrow(/disallowed extension/i);

    const tooManyFiles: Record<string, Uint8Array> = {};
    for (let i = 0; i < 6; i += 1) {
      tooManyFiles[`f${i}.md`] = strToU8('x');
    }
    expect(() => inspectZipStructure(zipSync(tooManyFiles), { maxEntries: 5 })).toThrow(
      /exceeding limit/i,
    );
  });
});

describe('yaml-loader safety', () => {
  it('rejects !!js/custom tags, !!binary, non-finite numbers, Billion Laughs aliases, and prototype pollution keys', () => {
    expect(() => parseSafeYaml('fn: !!js/function "function(){ return 1 }"')).toThrow(/tag|YAML/i);
    expect(() => parseSafeYaml('raw: !!binary "R0lGODlh"')).toThrow(/tag|YAML/i);
    expect(() => parseSafeYaml('custom: !evil payload')).toThrow(/tag|YAML/i);
    expect(() => parseSafeYaml('n: .inf')).toThrow(/Non-finite/i);
    expect(() => parseSafeYaml('n: .nan')).toThrow(/Non-finite/i);

    const billionLaughs = [
      'a: &a ["lol", "lol", "lol"]',
      'b: &b [*a, *a, *a]',
      'c: [*b, *b, *b]',
    ].join('\n');
    expect(() => parseSafeYaml(billionLaughs)).toThrow(/alias/i);

    expect(() => parseSafeYaml('__proto__:\n  polluted: true')).toThrow(/Forbidden/i);
  });
});

describe('svg-sanitizer XXE & XSS defenses', () => {
  it('blocks <!DOCTYPE and <!ENTITY (XXE)', () => {
    const xxe =
      '<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg>&xxe;</svg>';
    expect(() => sanitizeSvg(xxe)).toThrow(/XXE|DOCTYPE|ENTITY/i);
  });

  it('strips scripts, foreignObject, external use, dangerous SMIL, unsafe style, on* attrs, and javascript: URIs', () => {
    const hostile = [
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" onload="pwn()">',
      '  <defs><circle id="ok" cx="4" cy="4" r="2"/></defs>',
      '  <style>@import url("https://evil.example/a.css");</style>',
      '  <style>@\\69mport url("https://evil.example/escaped.css");</style>',
      '  <style>rect { fill: url(https://evil.example/bg.png); }</style>',
      '  <script>fetch("https://evil.example")</script>',
      '  <foreignObject><div>evil</div></foreignObject>',
      '  <iframe src="https://evil.example"/>',
      '  <use xlink:href="https://evil.example/x.svg#icon"/>',
      '  <use xlink:href="#ok"/>',
      '  <a xlink:href="javascript:alert(1)"><rect width="10" height="10" onclick="boom()"/></a>',
      '  <a href="java&#x09;script:alert(2)"><rect width="5" height="5"/></a>',
      '  <image href="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="/>',
      '  <image href="data:image/png;base64,iVBORw0KGgo="/>',
      '  <rect width="10" height="10"><set attributeName="href" to="javascript:alert(1)"/><animate attributeName="xlink:href" values="javascript:alert(3)"/></rect>',
      '  <rect width="10" height="10" style="fill: url(https://evil.example/bg.png)"/>',
      '</svg>',
    ].join('\n');

    const { sanitizedSvg, strippedItems } = sanitizeSvg(hostile);
    expect(sanitizedSvg).not.toContain('<script');
    expect(sanitizedSvg).not.toContain('foreignObject');
    expect(sanitizedSvg).not.toContain('<iframe');
    expect(sanitizedSvg).not.toContain('@import');
    expect(sanitizedSvg).not.toContain('onload');
    expect(sanitizedSvg).not.toContain('onclick');
    expect(sanitizedSvg).not.toContain('javascript:');
    expect(sanitizedSvg).not.toContain('evil.example');
    expect(sanitizedSvg).not.toContain('data:image/svg+xml');
    expect(sanitizedSvg).not.toContain('<set');
    // Safe internal fragment <use> and safe raster base64 data URI survive
    expect(sanitizedSvg).toContain('xlink:href="#ok"');
    expect(sanitizedSvg).toContain('data:image/png;base64,iVBORw0KGgo=');
    expect(strippedItems.length).toBeGreaterThanOrEqual(8);
  });
});

describe('BundleImportFlow dual-track classifier', () => {
  it('admits pure-data bundles, rewrites relative presentation media to cas:// URIs, and sanitizes SVGs', async () => {
    const cas = new CasStore({ rootDir: createTempDir() });
    const archive = makeFastDataZip();

    const transition = BundleImportFlow.prepare({ rawArchive: archive }).classify();
    expect(transition.kind).toBe('admitted-fast');
    if (transition.kind !== 'admitted-fast') {
      return;
    }

    const ac = new AbortController();
    const ingested = await transition.flow.ingestFastData({ cas, signal: ac.signal });

    expect(ingested.packageName).toBe('@community/mist-harbor-pack');
    expect(ingested.layers).toHaveLength(3);

    const elenaLayer = ingested.layers.find((l) => l.id === 'elena');
    const elena = readCastCapability(elenaLayer?.capabilities).actors[parseCharacterId('elena')];
    expect(elena?.presentation.avatar?.startsWith('cas://sha256/')).toBe(true);
    expect(elena?.presentation.sprites?.['smile']?.startsWith('cas://sha256/')).toBe(true);

    const arrivalLayer = ingested.layers.find((l) => l.id === 'harbor-arrival');
    expect(readOpeningsCapability(arrivalLayer?.capabilities).map((o) => o.id)).toEqual([
      'dock-night',
    ]);

    const emblemUri = elena?.presentation.sprites?.['emblem'];
    expect(emblemUri).toBeDefined();
    if (emblemUri !== undefined && isCasAssetUri(emblemUri)) {
      const storedSvg = await cas.readCasAsset(extractCasSha256(emblemUri));
      expect(storedSvg?.mimeType).toBe('image/svg+xml');
      const svgText = new TextDecoder().decode(storedSvg?.bytes);
      expect(svgText).not.toContain('<script');
      expect(svgText).not.toContain('onclick');
      expect(svgText).toContain('<circle');
    }
  });

  it('routes bundles with code files, scripts, dsh.client, or npm dependencies to requires-code-trust', () => {
    const withJsFile = zipSync({
      'package.json': strToU8(
        JSON.stringify({
          name: '@thirdparty/dice-plugin',
          version: '0.1.0',
          virtualism: { schemaVersion: 1 },
        }),
      ),
      'lib/plugin.js': strToU8('export function apply() {}'),
    });

    const jsTransition = BundleImportFlow.prepare({ rawArchive: withJsFile }).classify();
    expect(jsTransition.kind).toBe('requires-code-trust');
    if (jsTransition.kind === 'requires-code-trust') {
      expect(jsTransition.flow.state.codeEntries).toContain('lib/plugin.js');
    }

    const withDshClientAndDeps = zipSync({
      'package.json': strToU8(
        JSON.stringify({
          name: '@thirdparty/hud-widget',
          version: '2.0.0',
          dsh: { client: './lib/client.js' },
          dependencies: { lodash: '^4.17.21' },
          scripts: { postinstall: 'echo hi' },
        }),
      ),
    });

    const manifestTransition = BundleImportFlow.prepare({
      rawArchive: withDshClientAndDeps,
    }).classify();
    expect(manifestTransition.kind).toBe('requires-code-trust');
    if (manifestTransition.kind === 'requires-code-trust') {
      expect(manifestTransition.flow.state.codeEntries).toContain('package.json#dsh.client');
      expect(manifestTransition.flow.state.codeEntries).toContain('package.json#scripts');
      expect(manifestTransition.flow.state.externalCodeDeps).toEqual(['lodash@^4.17.21']);
    }
  });
});
