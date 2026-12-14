import { describe, expect, it } from 'vitest';
import {
  extractWorkspaceAssetLocation,
  formatWorkspaceAssetUri,
  isAssetUri,
  isWorkspaceAssetUri,
  parseAssetUri,
  parseLayerId,
  parseWorkspaceAssetUri,
  parseWorkspaceRelPath,
} from '../ids.ts';
import { VIRTUALISM_FETCH_ASSET_PATH, VIRTUALISM_RPC_SCHEMAS } from '../rpc.ts';
import { extractStudioAssetMentions, formatFileMention } from '../studio-mentions.ts';
import {
  classifyWorkspaceFileRole,
  inferWorkspaceMimeType,
  isBinaryMediaPath,
  isMediaAssetPath,
} from '../workspace.ts';

describe('workspace branded paths, asset URIs, roles, and @file mentions', () => {
  it('normalizes safe relative paths and rejects traversal, absolute paths, and Windows device names', () => {
    expect(parseWorkspaceRelPath('./ui/index.html')).toBe('ui/index.html');
    expect(parseWorkspaceRelPath('assets\\portraits\\peizhao.webp')).toBe(
      'assets/portraits/peizhao.webp',
    );
    expect(parseWorkspaceRelPath('project.yaml')).toBe('project.yaml');

    expect(() => parseWorkspaceRelPath('')).toThrow(/non-empty/);
    expect(() => parseWorkspaceRelPath('/etc/passwd')).toThrow(/relative/);
    expect(() => parseWorkspaceRelPath('C:\\Windows\\System32')).toThrow(/relative/);
    expect(() => parseWorkspaceRelPath('../secret.txt')).toThrow(/disallowed segment/);
    expect(() => parseWorkspaceRelPath('ui/../../etc/shadow')).toThrow(/disallowed segment/);
    expect(() => parseWorkspaceRelPath('assets/CON.png')).toThrow(/reserved/);
    expect(() => parseWorkspaceRelPath('assets/bad\u0000.png')).toThrow(/control/);
  });

  it('parses and extracts vt-asset:// workspace URIs and unified AssetUri values', () => {
    const ownerId = parseLayerId('changan-shichen-lantern-case');
    const relPath = parseWorkspaceRelPath('assets/stage/changan-map.webp');
    const uri = formatWorkspaceAssetUri('project', ownerId, relPath);

    expect(uri).toBe(
      'vt-asset://project/changan-shichen-lantern-case/assets/stage/changan-map.webp',
    );
    expect(isWorkspaceAssetUri(uri)).toBe(true);
    expect(isAssetUri(uri)).toBe(true);
    expect(parseAssetUri(uri)).toBe(uri);
    expect(extractWorkspaceAssetLocation(parseWorkspaceAssetUri(uri))).toEqual({
      scope: 'project',
      ownerId,
      relPath,
    });
    expect(VIRTUALISM_FETCH_ASSET_PATH).toBe('/api/virtualism/asset');

    expect(() => parseWorkspaceAssetUri('vt-asset://project/changan/../../escape.png')).toThrow();
    expect(() => parseAssetUri('https://example.com/a.png')).toThrow();
  });

  it('classifies workspace authoring file roles and media extensions', () => {
    expect(classifyWorkspaceFileRole('project.yaml')).toBe('manifest');
    expect(classifyWorkspaceFileRole('layer.yml')).toBe('manifest');
    expect(classifyWorkspaceFileRole('state.yaml')).toBe('state');
    expect(classifyWorkspaceFileRole('prompts/01-world.md')).toBe('prompt');
    expect(classifyWorkspaceFileRole('lore/curfew.md')).toBe('lore');
    expect(classifyWorkspaceFileRole('cast/peizhao.yaml')).toBe('cast');
    expect(classifyWorkspaceFileRole('openings/lantern.yaml')).toBe('opening');
    expect(classifyWorkspaceFileRole('tables/wards.json')).toBe('table');
    expect(classifyWorkspaceFileRole('scripts/shichen.js')).toBe('script');
    expect(classifyWorkspaceFileRole('ui/index.html')).toBe('ui');
    expect(classifyWorkspaceFileRole('ui/style.css')).toBe('ui');
    expect(classifyWorkspaceFileRole('assets/portraits/peizhao.webp')).toBe('asset');
    expect(classifyWorkspaceFileRole('layers/local-sub/prompts/intro.md')).toBe('prompt');

    expect(isBinaryMediaPath('assets/portraits/peizhao.webp')).toBe(true);
    expect(isBinaryMediaPath('assets/icons/crest.svg')).toBe(false);
    expect(isMediaAssetPath('assets/icons/crest.svg')).toBe(true);
    expect(inferWorkspaceMimeType('assets/portraits/peizhao.webp')).toBe('image/webp');
  });

  it('parses @file: mentions for project files, media assets, and @modules/ read-only paths', () => {
    const prompt = [
      `请优化 ${formatFileMention('ui/style.css')} 的配色，`,
      `参考立绘 ${formatFileMention('assets/portraits/peizhao.webp')}，`,
      `并对齐 ${formatFileMention('prompts/01-contract.md', { moduleId: parseLayerId('frame-narrative-immunity') })}。`,
      '忽略非法越界路径 @file:../etc/passwd 和 @file:/root/.ssh/id_rsa。',
    ].join('');

    const extracted = extractStudioAssetMentions(prompt);
    expect(extracted.fileMentions).toEqual([
      {
        kind: 'file',
        category: 'files',
        relPath: parseWorkspaceRelPath('ui/style.css'),
        canonical: '@file:ui/style.css',
      },
      {
        kind: 'file',
        category: 'media',
        relPath: parseWorkspaceRelPath('assets/portraits/peizhao.webp'),
        canonical: '@file:assets/portraits/peizhao.webp',
      },
      {
        kind: 'file',
        category: 'files',
        moduleId: parseLayerId('frame-narrative-immunity'),
        relPath: parseWorkspaceRelPath('prompts/01-contract.md'),
        canonical: '@file:@modules/frame-narrative-immunity/prompts/01-contract.md',
      },
    ]);
  });

  it('validates workspace/* RPC request schemas', () => {
    const req = VIRTUALISM_RPC_SCHEMAS['workspace/writeFile'].request.parse({
      scope: 'project',
      ownerId: 'changan-shichen-lantern-case',
      relPath: './ui/style.css',
      content: 'body { margin: 0; }',
      overwrite: true,
    });
    expect(req).toEqual({
      scope: 'project',
      ownerId: parseLayerId('changan-shichen-lantern-case'),
      relPath: parseWorkspaceRelPath('ui/style.css'),
      content: 'body { margin: 0; }',
      overwrite: true,
    });
  });
});
