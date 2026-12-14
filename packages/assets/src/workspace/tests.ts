import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BUILTIN_CAPABILITY_IDS,
  parseCharacterId,
  parseLayerId,
  parseWorkspaceRelPath,
  readCastCapability,
  readOpeningsCapability,
} from '@virtualism/shared';
import { PNG } from 'pngjs';
import { afterEach, describe, expect, it } from 'vitest';
import { WorkspaceStore } from '../workspace.ts';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'virtualism-workspace-test-'));
  tempDirs.push(dir);
  return dir;
}

function makePngBytes(): Uint8Array {
  const png = new PNG({ width: 16, height: 16 });
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = 200;
    png.data[i + 1] = 120;
    png.data[i + 2] = 60;
    png.data[i + 3] = 255;
  }
  const buf = PNG.sync.write(png);
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('WorkspaceStore File-First Directory Engine & Multi-File UI Bundler', () => {
  it('compiles multi-file ui/ (HTML + CSS @import + ES module JS + ../assets/*) and preserves ui/ across form edits', () => {
    const root = createTempDir();
    const store = new WorkspaceStore({ workspaceRoot: root, watchFs: false });
    try {
      const projId = parseLayerId('lantern-mystery');
      store.createUnit({
        scope: 'project',
        id: projId,
        title: '上元奇案',
        template: 'blank',
      });

      // Upload real media files into semantic subfolders
      store.uploadBinaryFile({
        scope: 'project',
        ownerId: projId,
        relPath: parseWorkspaceRelPath('assets/portraits/peizhao.png'),
        bytes: makePngBytes(),
      });
      store.uploadBinaryFile({
        scope: 'project',
        ownerId: projId,
        relPath: parseWorkspaceRelPath('assets/stage/map.png'),
        bytes: makePngBytes(),
      });

      // Author multi-file UI with CSS @import, local ES module import, and ../assets/... paths
      store.writeTextFile({
        scope: 'project',
        ownerId: projId,
        relPath: parseWorkspaceRelPath('ui/tokens.css'),
        content: '.map-bg { background-image: url("../assets/stage/map.png"); }\n',
      });
      store.writeTextFile({
        scope: 'project',
        ownerId: projId,
        relPath: parseWorkspaceRelPath('ui/style.css'),
        content: '@import "./tokens.css";\nbody { margin: 0; }\n',
      });
      store.writeTextFile({
        scope: 'project',
        ownerId: projId,
        relPath: parseWorkspaceRelPath('ui/render-turns.js'),
        content: 'export function formatTurn(t) { return t.prose || ""; }\n',
      });
      store.writeTextFile({
        scope: 'project',
        ownerId: projId,
        relPath: parseWorkspaceRelPath('ui/stage.js'),
        content: [
          'import { formatTurn } from "./render-turns.js";',
          'window.Virtualism.subscribe((snap) => {',
          '  const count = (snap.turns || []).map(formatTurn).length;',
          '  if (count < 0) window.Virtualism.sendPrompt("noop");',
          '});',
          '',
        ].join('\n'),
      });
      store.writeTextFile({
        scope: 'project',
        ownerId: projId,
        relPath: parseWorkspaceRelPath('ui/index.html'),
        content: [
          '<!doctype html>',
          '<html><head><link rel="stylesheet" href="./style.css" /></head>',
          '<body>',
          '  <img id="hero" src="../assets/portraits/peizhao.png" />',
          '  <div class="map-bg"></div>',
          '  <script type="module" src="./stage.js"></script>',
          '</body></html>',
          '',
        ].join('\n'),
      });

      // Author character card using clean relative path
      store.writeTextFile({
        scope: 'project',
        ownerId: projId,
        relPath: parseWorkspaceRelPath('cast/peizhao.yaml'),
        content: [
          'id: peizhao',
          'name: 裴昭',
          'aliases: [旅帅]',
          'avatar: ./assets/portraits/peizhao.png',
          'accentHue: 12',
          'persona: 左金吾卫旅帅，寡言果决。',
          '',
        ].join('\n'),
      });

      const compiled = store.getLayer(projId);
      expect(compiled).toBeDefined();
      expect(compiled?.sandboxUi?.mode).toBe('stage');
      expect(compiled?.sandboxUi?.entryPath).toBe('ui/index.html');
      expect(compiled?.sandboxUi?.html).toContain(
        'vt-asset://project/lantern-mystery/assets/portraits/peizhao.png',
      );
      expect(compiled?.sandboxUi?.html).toContain(
        'url("vt-asset://project/lantern-mystery/assets/stage/map.png")',
      );
      expect(compiled?.sandboxUi?.html).toContain('formatTurn');
      expect(compiled?.sandboxUi?.assetAliases?.['../assets/portraits/peizhao.png']).toBe(
        'vt-asset://project/lantern-mystery/assets/portraits/peizhao.png',
      );

      const cast = readCastCapability(compiled?.capabilities);
      const peizhao = cast.actors[parseCharacterId('peizhao')];
      expect(peizhao?.presentation.avatar).toBe(
        'vt-asset://project/lantern-mystery/assets/portraits/peizhao.png',
      );
      expect(compiled?.sections?.['persona:peizhao']?.content).toContain('左金吾卫旅帅');

      // Non-destructive Visual Form Save: edit project title & add an opening via `saveLayer`
      if (compiled !== undefined) {
        store.saveLayer({
          ...compiled,
          title: '上元奇案 · 修订版',
          capabilities: {
            ...compiled.capabilities,
            [BUILTIN_CAPABILITY_IDS.openings]: {
              items: {
                dusk: {
                  id: 'dusk',
                  title: '酉初 · 西市',
                  segments: [{ kind: 'narration', id: 's1', markdown: '暮鼓初响。', closed: true }],
                },
              },
            },
          },
        });
      }

      // Verify multi-file `ui/index.html`, `ui/style.css`, `ui/stage.js` were NOT clobbered!
      const rawIndexOnDisk = readFileSync(
        join(root, 'projects', 'lantern-mystery', 'ui', 'index.html'),
        'utf8',
      );
      expect(rawIndexOnDisk).toContain('<link rel="stylesheet" href="./style.css" />');
      expect(rawIndexOnDisk).toContain('src="../assets/portraits/peizhao.png"');
      expect(existsSync(join(root, 'projects', 'lantern-mystery', 'ui', 'render-turns.js'))).toBe(
        true,
      );

      // And `cast/peizhao.yaml` on disk stays clean relative `./assets/portraits/peizhao.png`!
      const rawCastOnDisk = readFileSync(
        join(root, 'projects', 'lantern-mystery', 'cast', 'peizhao.yaml'),
        'utf8',
      );
      expect(rawCastOnDisk).toContain('./assets/portraits/peizhao.png');
      expect(rawCastOnDisk).not.toContain('vt-asset://');

      const recompiled = store.getLayer(projId);
      expect(recompiled?.title).toBe('上元奇案 · 修订版');
      expect(readOpeningsCapability(recompiled?.capabilities)).toHaveLength(1);
    } finally {
      store.close();
    }
  });

  it('rejects symlink escapes and protects root manifests from accidental file deletion', () => {
    const root = createTempDir();
    const outsideFile = join(root, 'outside-secret.txt');
    writeFileSync(outsideFile, 'top-secret', 'utf8');

    const store = new WorkspaceStore({ workspaceRoot: join(root, 'ws'), watchFs: false });
    try {
      const projId = parseLayerId('safe-proj');
      store.createUnit({ scope: 'project', id: projId, title: 'Safe Project' });

      const sneakyLink = join(root, 'ws', 'projects', 'safe-proj', 'prompts', 'escape.md');
      symlinkSync(outsideFile, sneakyLink);

      expect(() =>
        store.readFile('project', projId, parseWorkspaceRelPath('prompts/escape.md')),
      ).toThrow(/Symlink|not a regular file/);

      expect(() =>
        store.deleteEntry('project', projId, parseWorkspaceRelPath('project.yaml')),
      ).toThrow(/Cannot delete root manifest/);
    } finally {
      store.close();
    }
  });
});
