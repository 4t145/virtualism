import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import {
  DomainError,
  parseLayerId,
  parseWorkspaceRelPath,
  SessionId,
  VIRTUALISM_RPC_SCHEMAS,
} from '@virtualism/shared';
import { PNG } from 'pngjs';
import { afterEach, describe, expect, it } from 'vitest';
import { VirtualismDbService } from '../db.ts';
import {
  DEFAULT_GITIGNORE_ENTRIES,
  MAX_GIT_DIFF_FILE_PATCH_BYTES,
  WorkspaceGitService,
} from '../git.ts';
import { registerAssetsRpcAndFetchRoutes } from '../rpc-handlers.ts';
import { VirtualismRpcRouter } from '../rpc-router.ts';
import { VirtualismAssetsService } from '../service.ts';
import { WorkspaceStore } from '../workspace.ts';

const tempDirs: string[] = [];

function createTempDir(prefix = 'virtualism-git-test-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makePngBytes(): Uint8Array {
  const png = new PNG({ width: 8, height: 8 });
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = 90;
    png.data[i + 1] = 140;
    png.data[i + 2] = 210;
    png.data[i + 3] = 255;
  }
  const buf = PNG.sync.write(png);
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

function runHostGitSync(cwd: string, args: readonly string[]): string {
  return execFileSync(
    'git',
    ['-c', 'user.name=Test User', '-c', 'user.email=test@example.com', ...args],
    {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
        LC_MESSAGES: 'C',
        LANGUAGE: 'C',
      },
    },
  );
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('WorkspaceGitService host Git version control engine', () => {
  it('enforces parent .git ceiling isolation and reports git-unavailable cleanly', async () => {
    const parentRoot = createTempDir('virtualism-parent-git-');
    runHostGitSync(parentRoot, ['init']);
    writeFileSync(join(parentRoot, 'README.md'), 'parent repo\n', 'utf8');
    runHostGitSync(parentRoot, ['add', 'README.md']);
    runHostGitSync(parentRoot, ['commit', '-m', 'parent commit']);

    const workspaceRoot = join(parentRoot, 'workspace');
    const store = new WorkspaceStore({ workspaceRoot, watchFs: false });
    try {
      const projectId = parseLayerId('isolated-story');
      store.createUnit({
        scope: 'project',
        id: projectId,
        title: 'Isolated Story',
        template: 'blank',
      });

      const git = new WorkspaceGitService({ workspace: store });
      const status = await git.getStatus(
        { scope: 'project', ownerId: projectId },
        new AbortController().signal,
      );
      expect(status.kind).toBe('uninitialized');
      if (status.kind === 'uninitialized') {
        expect(status.gitVersion).toContain('git version');
      }

      const missingGit = new WorkspaceGitService({
        workspace: store,
        gitBinary: 'definitely-nonexistent-git-binary-virtualism',
      });
      const unavailable = await missingGit.getStatus(
        { scope: 'project', ownerId: projectId },
        new AbortController().signal,
      );
      expect(unavailable.kind).toBe('git-unavailable');
      if (unavailable.kind === 'git-unavailable') {
        expect(unavailable.reason.length).toBeGreaterThan(0);
      }
    } finally {
      store.close();
    }
  });

  it('initializes .gitignore + main baseline commit, supports Chinese filenames & binary/untracked/truncated diffs, and avoids .git fs.watch loops', async () => {
    const root = createTempDir();
    const store = new WorkspaceStore({ workspaceRoot: root, watchFs: true });
    try {
      const projectId = parseLayerId('guanyin-bridge');
      store.createUnit({
        scope: 'project',
        id: projectId,
        title: '观音桥纪事',
        template: 'blank',
      });

      const unitDir = store.resolveUnitDirectory('project', projectId);
      // Pre-populate a custom .gitignore line to verify preservation on init.
      writeFileSync(join(unitDir, '.gitignore'), 'custom-cache/\n', 'utf8');

      const git = new WorkspaceGitService({ workspace: store });
      const initRes = await git.init(
        { scope: 'project', ownerId: projectId },
        new AbortController().signal,
      );
      expect(initRes.status.kind).toBe('ready');
      if (initRes.status.kind !== 'ready') {
        throw new Error('Expected ready status after init');
      }
      expect(initRes.status.currentBranch).toBe('main');
      expect(initRes.status.detached).toBe(false);
      expect(initRes.status.dirty).toBe(false);
      expect(initRes.status.recentCommits).toHaveLength(1);
      expect(initRes.status.recentCommits[0]?.snapshotKind).toBe('init');

      const gitignoreText = readFileSync(join(unitDir, '.gitignore'), 'utf8');
      expect(gitignoreText).toContain('custom-cache/');
      for (const entry of DEFAULT_GITIGNORE_ENTRIES) {
        expect(gitignoreText).toContain(entry);
      }

      // Verify read-only/metadata Git commands do NOT trigger WorkspaceStore fs.watch loops!
      // Wait past any initial debounce from .gitignore creation, then track change callbacks.
      await new Promise((resolve) => setTimeout(resolve, 160));
      let watchEvents = 0;
      const disposeListener = store.onChange(() => {
        watchEvents += 1;
      });
      try {
        await git.getStatus({ scope: 'project', ownerId: projectId }, new AbortController().signal);
        await git.getDiff(
          { scope: 'project', ownerId: projectId, target: { kind: 'working-tree' } },
          new AbortController().signal,
        );
        await new Promise((resolve) => setTimeout(resolve, 160));
        expect(watchEvents).toBe(0);
      } finally {
        disposeListener();
      }

      // Create Chinese-named markdown file, untracked binary PNG, and oversized text file
      store.writeTextFile({
        scope: 'project',
        ownerId: projectId,
        relPath: parseWorkspaceRelPath('prompts/观音桥.md'),
        content: '---\nslot: body\ntitle: 观音桥\n---\n夜雨将至，石桥雾气弥漫。\n',
      });
      store.uploadBinaryFile({
        scope: 'project',
        ownerId: projectId,
        relPath: parseWorkspaceRelPath('assets/cover.png'),
        bytes: makePngBytes(),
      });
      const bigLine = `${'长文本测试行'.repeat(12)}\n`;
      store.writeTextFile({
        scope: 'project',
        ownerId: projectId,
        relPath: parseWorkspaceRelPath('prompts/oversized.md'),
        content: bigLine.repeat(500),
      });

      const wtDiff = await git.getDiff(
        { scope: 'project', ownerId: projectId, target: { kind: 'working-tree' } },
        new AbortController().signal,
      );
      expect(wtDiff.target).toEqual({ kind: 'working-tree' });
      const zhEntry = wtDiff.files.find((f) => f.path === 'prompts/观音桥.md');
      expect(zhEntry).toBeDefined();
      expect(zhEntry?.status).toBe('untracked');
      expect(zhEntry?.isBinary).toBe(false);
      expect(zhEntry?.addedLines).toBeGreaterThan(0);
      expect(zhEntry?.patch).toContain('夜雨将至，石桥雾气弥漫。');

      const pngEntry = wtDiff.files.find((f) => f.path === 'assets/cover.png');
      expect(pngEntry).toBeDefined();
      expect(pngEntry?.isBinary).toBe(true);
      expect(pngEntry?.patch).toBe('');

      const oversizedEntry = wtDiff.files.find((f) => f.path === 'prompts/oversized.md');
      expect(oversizedEntry?.truncated).toBe(true);
      expect(Buffer.byteLength(oversizedEntry?.patch ?? '', 'utf8')).toBeLessThanOrEqual(
        MAX_GIT_DIFF_FILE_PATCH_BYTES,
      );
      expect(wtDiff.truncated).toBe(true);

      // Commit manual snapshot and inspect commit diff
      const commitRes = await git.commit(
        { scope: 'project', ownerId: projectId, message: '新增观音桥场景与封面图' },
        new AbortController().signal,
      );
      expect(commitRes.committed).toBe(true);
      expect(commitRes.commitSha).toBeDefined();
      expect(commitRes.status.kind).toBe('ready');
      if (commitRes.status.kind === 'ready') {
        expect(commitRes.status.dirty).toBe(false);
        expect(commitRes.status.recentCommits[0]?.snapshotKind).toBe('manual');
        expect(commitRes.status.recentCommits[0]?.subject).toBe('新增观音桥场景与封面图');
      }

      const commitDiff = await git.getDiff(
        {
          scope: 'project',
          ownerId: projectId,
          target: { kind: 'commit', sha: commitRes.commitSha ?? '' },
        },
        new AbortController().signal,
      );
      const committedZh = commitDiff.files.find((f) => f.path === 'prompts/观音桥.md');
      expect(committedZh?.status).toBe('added');
      expect(committedZh?.patch).toContain('+夜雨将至，石桥雾气弥漫。');
      const committedPng = commitDiff.files.find((f) => f.path === 'assets/cover.png');
      expect(committedPng?.isBinary).toBe(true);
      expect(committedPng?.patch).toBe('');

      // Committing again when clean is a safe no-op
      const cleanCommit = await git.commit(
        { scope: 'project', ownerId: projectId, message: 'No-op commit' },
        new AbortController().signal,
      );
      expect(cleanCommit.committed).toBe(false);
      expect(cleanCommit.commitSha).toBeUndefined();
    } finally {
      store.close();
    }
  });

  it('performs non-destructive linear forward restore without detaching HEAD and updates WorkspaceStore compiled layers', async () => {
    const root = createTempDir();
    const store = new WorkspaceStore({ workspaceRoot: root, watchFs: false });
    try {
      const projectId = parseLayerId('forward-restore');
      store.createUnit({
        scope: 'project',
        id: projectId,
        title: 'Forward Restore',
        template: 'blank',
      });
      store.writeTextFile({
        scope: 'project',
        ownerId: projectId,
        relPath: parseWorkspaceRelPath('prompts/01-intro.md'),
        content: '---\nslot: body\ntitle: Intro\n---\nVersion 1 intro text.\n',
      });

      const git = new WorkspaceGitService({ workspace: store });
      const initRes = await git.init(
        { scope: 'project', ownerId: projectId },
        new AbortController().signal,
      );
      expect(initRes.status.kind).toBe('ready');
      const initSha = initRes.status.kind === 'ready' ? (initRes.status.headSha ?? '') : '';
      expect(initSha).toMatch(/^[0-9a-f]{40}$/);

      // Commit v2 adding a new prompt file and modifying intro
      store.writeTextFile({
        scope: 'project',
        ownerId: projectId,
        relPath: parseWorkspaceRelPath('prompts/01-intro.md'),
        content: '---\nslot: body\ntitle: Intro\n---\nVersion 2 intro text.\n',
      });
      store.writeTextFile({
        scope: 'project',
        ownerId: projectId,
        relPath: parseWorkspaceRelPath('prompts/02-later.md'),
        content: '---\nslot: body\ntitle: Later\n---\nAdded in v2.\n',
      });
      await git.commit(
        { scope: 'project', ownerId: projectId, message: 'Add v2 content' },
        new AbortController().signal,
      );

      // Make dirty uncommitted edits + an untracked file before restoring to initSha
      store.writeTextFile({
        scope: 'project',
        ownerId: projectId,
        relPath: parseWorkspaceRelPath('prompts/01-intro.md'),
        content: '---\nslot: body\ntitle: Intro\n---\nDirty unsaved edit!\n',
      });
      store.writeTextFile({
        scope: 'project',
        ownerId: projectId,
        relPath: parseWorkspaceRelPath('prompts/03-scratch.md'),
        content: '---\nslot: body\ntitle: Scratch\n---\nUnsaved scratchpad.\n',
      });

      const restoreRes = await git.restore(
        { scope: 'project', ownerId: projectId, targetSha: initSha },
        new AbortController().signal,
      );

      expect(restoreRes.restored).toBe(true);
      expect(restoreRes.preRestoreCommitSha).toMatch(/^[0-9a-f]{40}$/);
      expect(restoreRes.restoreCommitSha).toMatch(/^[0-9a-f]{40}$/);
      expect(restoreRes.status.kind).toBe('ready');
      if (restoreRes.status.kind !== 'ready') {
        throw new Error('Expected ready status after restore');
      }

      // HEAD stays on `main` (linear forward restore, never detached!)
      expect(restoreRes.status.detached).toBe(false);
      expect(restoreRes.status.currentBranch).toBe('main');
      expect(restoreRes.status.dirty).toBe(false);
      expect(restoreRes.status.recentCommits[0]?.snapshotKind).toBe('restore');
      expect(restoreRes.status.recentCommits[0]?.restoredFromSha).toBe(initSha);
      expect(restoreRes.status.recentCommits[1]?.snapshotKind).toBe('pre-restore');
      expect(restoreRes.status.recentCommits[1]?.sha).toBe(restoreRes.preRestoreCommitSha);

      // Target files restored identically; files added in later commits or untracked are deleted
      const unitDir = store.resolveUnitDirectory('project', projectId);
      expect(readFileSync(join(unitDir, 'prompts/01-intro.md'), 'utf8')).toContain(
        'Version 1 intro text.',
      );
      expect(existsSync(join(unitDir, 'prompts/02-later.md'))).toBe(false);
      expect(existsSync(join(unitDir, 'prompts/03-scratch.md'))).toBe(false);

      // WorkspaceStore compiled PromptLayerDef reflects the restored content immediately
      const compiledRoot = restoreRes.workspaceSnapshot.compiledLayers.find(
        (l) => l.id === projectId,
      );
      const introSection = compiledRoot?.sections?.['01-intro'];
      expect(
        introSection && typeof introSection === 'object' ? introSection.content : '',
      ).toContain('Version 1 intro text.');
      expect(compiledRoot?.sections?.['02-later']).toBeUndefined();

      // And we can still recover the dirty edit from preRestoreCommitSha!
      const recoverRes = await git.restore(
        {
          scope: 'project',
          ownerId: projectId,
          targetSha: restoreRes.preRestoreCommitSha ?? '',
        },
        new AbortController().signal,
      );
      expect(recoverRes.restored).toBe(true);
      expect(readFileSync(join(unitDir, 'prompts/01-intro.md'), 'utf8')).toContain(
        'Dirty unsaved edit!',
      );
      expect(existsSync(join(unitDir, 'prompts/03-scratch.md'))).toBe(true);

      // Verify discardChanges resets dirty tracked & untracked modifications
      store.writeTextFile({
        scope: 'project',
        ownerId: projectId,
        relPath: parseWorkspaceRelPath('prompts/01-intro.md'),
        content: '---\nslot: body\ntitle: Intro\n---\nWill be discarded.\n',
      });
      store.writeTextFile({
        scope: 'project',
        ownerId: projectId,
        relPath: parseWorkspaceRelPath('prompts/99-temp.md'),
        content: '---\nslot: body\ntitle: Temp\n---\nTemp.\n',
      });
      const discardRes = await git.discardChanges(
        { scope: 'project', ownerId: projectId },
        new AbortController().signal,
      );
      expect(discardRes.discarded).toBe(true);
      expect(readFileSync(join(unitDir, 'prompts/01-intro.md'), 'utf8')).toContain(
        'Dirty unsaved edit!',
      );
      expect(existsSync(join(unitDir, 'prompts/99-temp.md'))).toBe(false);
    } finally {
      store.close();
    }
  });

  it('guards dirty edits on checkoutBranch, enforces strict remote URL security, and safely aborts merge conflicts on pull', async () => {
    const root = createTempDir();
    const bareRemoteDir = createTempDir('virtualism-bare-remote-');
    const peerCloneDir = createTempDir('virtualism-peer-clone-');
    runHostGitSync(bareRemoteDir, ['init', '--bare']);

    const store = new WorkspaceStore({ workspaceRoot: root, watchFs: false });
    try {
      const projectId = parseLayerId('branch-remote-test');
      store.createUnit({
        scope: 'project',
        id: projectId,
        title: 'Branch & Remote Test',
        template: 'blank',
      });
      store.writeTextFile({
        scope: 'project',
        ownerId: projectId,
        relPath: parseWorkspaceRelPath('prompts/lore.md'),
        content: '---\nslot: body\ntitle: Lore\n---\nLine A\n',
      });

      const strictGit = new WorkspaceGitService({ workspace: store });
      await strictGit.init({ scope: 'project', ownerId: projectId }, new AbortController().signal);

      // Reject invalid branch names (flag injection & malformed refs)
      await expect(
        strictGit.checkoutBranch(
          { scope: 'project', ownerId: projectId, branch: '--evil', create: true },
          new AbortController().signal,
        ),
      ).rejects.toMatchObject({ code: 'INVALID_GIT_BRANCH' });
      await expect(
        strictGit.checkoutBranch(
          { scope: 'project', ownerId: projectId, branch: 'bad..branch', create: true },
          new AbortController().signal,
        ),
      ).rejects.toMatchObject({ code: 'INVALID_GIT_BRANCH' });

      // Create new branch, make dirty edit, then switch back to main -> auto-guarded as pre-switch!
      const createdBranch = await strictGit.checkoutBranch(
        { scope: 'project', ownerId: projectId, branch: 'alt-ending', create: true },
        new AbortController().signal,
      );
      expect(createdBranch.status.kind).toBe('ready');
      if (createdBranch.status.kind === 'ready') {
        expect(createdBranch.status.currentBranch).toBe('alt-ending');
      }

      store.writeTextFile({
        scope: 'project',
        ownerId: projectId,
        relPath: parseWorkspaceRelPath('prompts/lore.md'),
        content: '---\nslot: body\ntitle: Lore\n---\nAlternate branch draft\n',
      });

      const backToMain = await strictGit.checkoutBranch(
        { scope: 'project', ownerId: projectId, branch: 'main' },
        new AbortController().signal,
      );
      expect(backToMain.preSwitchCommitSha).toMatch(/^[0-9a-f]{40}$/);
      expect(backToMain.status.kind).toBe('ready');
      if (backToMain.status.kind === 'ready') {
        expect(backToMain.status.currentBranch).toBe('main');
      }
      const unitDir = store.resolveUnitDirectory('project', projectId);
      expect(readFileSync(join(unitDir, 'prompts/lore.md'), 'utf8')).toContain('Line A');

      // Switch back to alt-ending and verify auto-guarded edit survived
      const backToAlt = await strictGit.checkoutBranch(
        { scope: 'project', ownerId: projectId, branch: 'alt-ending' },
        new AbortController().signal,
      );
      expect(backToAlt.status.kind).toBe('ready');
      if (backToAlt.status.kind === 'ready') {
        expect(backToAlt.status.recentCommits[0]?.snapshotKind).toBe('pre-switch');
      }
      expect(readFileSync(join(unitDir, 'prompts/lore.md'), 'utf8')).toContain(
        'Alternate branch draft',
      );
      await strictGit.checkoutBranch(
        { scope: 'project', ownerId: projectId, branch: 'main' },
        new AbortController().signal,
      );

      // Strict remote URL validation rejects ext::, leading -, file://, and local paths by default
      for (const unsafeUrl of [
        'ext::sh -c id',
        'EXT::touch /tmp/pwned',
        '--upload-pack=evil',
        `file://${bareRemoteDir}`,
        bareRemoteDir,
      ]) {
        await expect(
          strictGit.setRemote(
            { scope: 'project', ownerId: projectId, url: unsafeUrl },
            new AbortController().signal,
          ),
        ).rejects.toMatchObject({ code: 'INVALID_GIT_REMOTE_URL' });
      }

      // Valid https & SCP-style remotes succeed, and null removes remote cleanly
      const httpsRemote = await strictGit.setRemote(
        { scope: 'project', ownerId: projectId, url: 'https://github.com/example/story.git' },
        new AbortController().signal,
      );
      expect(httpsRemote.status.kind === 'ready' ? httpsRemote.status.remotes : []).toHaveLength(1);
      const scpRemote = await strictGit.setRemote(
        { scope: 'project', ownerId: projectId, url: 'git@github.com:example/story.git' },
        new AbortController().signal,
      );
      expect(scpRemote.status.kind === 'ready' ? scpRemote.status.remotes[0]?.fetchUrl : '').toBe(
        'git@github.com:example/story.git',
      );
      const clearedRemote = await strictGit.setRemote(
        { scope: 'project', ownerId: projectId, url: null },
        new AbortController().signal,
      );
      expect(
        clearedRemote.status.kind === 'ready' ? clearedRemote.status.remotes : [],
      ).toHaveLength(0);

      // Now test real push + clone + non-conflicting pull + conflicting pull abort with local bare remote
      const testGit = new WorkspaceGitService({
        workspace: store,
        allowLocalRemotePathsForTesting: true,
      });
      await testGit.setRemote(
        { scope: 'project', ownerId: projectId, url: bareRemoteDir },
        new AbortController().signal,
      );

      const pushed = await testGit.push(
        { scope: 'project', ownerId: projectId },
        new AbortController().signal,
      );
      expect(pushed.status.kind).toBe('ready');

      // Clone bare remote into peer dir and push a non-conflicting new file
      const peerRepo = join(peerCloneDir, 'peer');
      mkdirSync(peerRepo, { recursive: true });
      runHostGitSync(peerCloneDir, ['clone', bareRemoteDir, peerRepo]);
      runHostGitSync(peerRepo, ['checkout', 'main']);
      writeFileSync(
        join(peerRepo, 'prompts/remote-note.md'),
        '---\nslot: body\ntitle: Remote Note\n---\nFrom collaborator.\n',
        'utf8',
      );
      runHostGitSync(peerRepo, ['add', '-A']);
      runHostGitSync(peerRepo, ['commit', '-m', 'Add remote note']);
      runHostGitSync(peerRepo, ['push', 'origin', 'main']);

      // Local push now fails with GIT_PUSH_REJECTED (non-fast-forward) before pulling
      store.writeTextFile({
        scope: 'project',
        ownerId: projectId,
        relPath: parseWorkspaceRelPath('prompts/local-note.md'),
        content: '---\nslot: body\ntitle: Local Note\n---\nFrom local studio.\n',
      });
      await testGit.commit(
        { scope: 'project', ownerId: projectId, message: 'Add local note' },
        new AbortController().signal,
      );
      await expect(
        testGit.push({ scope: 'project', ownerId: projectId }, new AbortController().signal),
      ).rejects.toMatchObject({ code: 'GIT_PUSH_REJECTED' });

      // Pull merges cleanly and updates WorkspaceStore immediately
      const pulled = await testGit.pull(
        { scope: 'project', ownerId: projectId },
        new AbortController().signal,
      );
      expect(existsSync(join(unitDir, 'prompts/remote-note.md'))).toBe(true);
      const compiledRoot = pulled.workspaceSnapshot.compiledLayers.find((l) => l.id === projectId);
      expect(compiledRoot?.sections?.['remote-note']).toBeDefined();

      // Push merged state back so both sides share common ancestor
      await testGit.push({ scope: 'project', ownerId: projectId }, new AbortController().signal);

      // Now create a genuine line-level merge conflict on prompts/lore.md
      runHostGitSync(peerRepo, ['pull', 'origin', 'main']);
      writeFileSync(
        join(peerRepo, 'prompts/lore.md'),
        '---\nslot: body\ntitle: Lore\n---\nRemote conflicting line!\n',
        'utf8',
      );
      runHostGitSync(peerRepo, ['add', 'prompts/lore.md']);
      runHostGitSync(peerRepo, ['commit', '-m', 'Remote conflicting change']);
      runHostGitSync(peerRepo, ['push', 'origin', 'main']);

      store.writeTextFile({
        scope: 'project',
        ownerId: projectId,
        relPath: parseWorkspaceRelPath('prompts/lore.md'),
        content: '---\nslot: body\ntitle: Lore\n---\nLocal conflicting line!\n',
      });
      await testGit.commit(
        { scope: 'project', ownerId: projectId, message: 'Local conflicting change' },
        new AbortController().signal,
      );

      // Pull MUST abort cleanly with GIT_MERGE_CONFLICT and ZERO conflict markers on disk!
      let caughtError: unknown;
      try {
        await testGit.pull({ scope: 'project', ownerId: projectId }, new AbortController().signal);
      } catch (err: unknown) {
        caughtError = err;
      }
      expect(caughtError).toBeInstanceOf(DomainError);
      expect((caughtError as DomainError).code).toBe('GIT_MERGE_CONFLICT');
      expect(existsSync(join(unitDir, '.git', 'MERGE_HEAD'))).toBe(false);
      const loreAfterAbort = readFileSync(join(unitDir, 'prompts/lore.md'), 'utf8');
      expect(loreAfterAbort).not.toContain('<<<<<<<');
      expect(loreAfterAbort).not.toContain('=======');
      expect(loreAfterAbort).not.toContain('>>>>>>>');
      expect(loreAfterAbort).toContain('Local conflicting line!');
    } finally {
      store.close();
    }
  });

  it('wires all workspaceGit/* RPC endpoints through VirtualismAssetsService and VirtualismRpcRouter', async () => {
    const root = createTempDir();
    const ctx = new Context();
    const db = new VirtualismDbService(ctx, { dbPath: ':memory:' });
    const rpc = new VirtualismRpcRouter(ctx);
    const assets = new VirtualismAssetsService(ctx, {
      db,
      rootDir: root,
      watchWorkspace: false,
    });
    registerAssetsRpcAndFetchRoutes(ctx, rpc, assets);

    try {
      const projectId = parseLayerId('rpc-git-project');
      await assets.createWorkspaceUnit({
        scope: 'project',
        id: projectId,
        title: 'RPC Git Project',
        template: 'blank',
      });

      const signal = new AbortController().signal;
      const before = VIRTUALISM_RPC_SCHEMAS['workspaceGit/getStatus'].response.parse(
        await rpc.dispatch(
          'workspaceGit/getStatus',
          { scope: 'project', ownerId: projectId },
          signal,
        ),
      );
      expect(before.kind).toBe('uninitialized');

      const inited = VIRTUALISM_RPC_SCHEMAS['workspaceGit/init'].response.parse(
        await rpc.dispatch('workspaceGit/init', { scope: 'project', ownerId: projectId }, signal),
      );
      expect(inited.status.kind).toBe('ready');

      // Exercise Studio Agent guard + finalize helpers directly via VirtualismAssetsService
      await assets.writeWorkspaceTextFile({
        scope: 'project',
        ownerId: projectId,
        relPath: parseWorkspaceRelPath('prompts/lore.md'),
        content: '---\nslot: body\ntitle: Lore\n---\nManual user draft.\n',
      });
      const guard = await assets.prepareStudioTurnGitGuard(
        {
          scope: 'project',
          ownerId: projectId,
          sessionId: SessionId('vt-studio-rpc-test'),
          turn: 1,
        },
        signal,
      );
      expect(guard.tracked).toBe(true);
      expect(guard.guardCommitSha).toMatch(/^[0-9a-f]{40}$/);
      expect(guard.preTurnBaseSha).toBe(guard.guardCommitSha);

      await assets.writeWorkspaceTextFile({
        scope: 'project',
        ownerId: projectId,
        relPath: parseWorkspaceRelPath('prompts/lore.md'),
        content: '---\nslot: body\ntitle: Lore\n---\nAI revised draft.\n',
      });
      const finalized = await assets.finalizeStudioTurnGitSnapshot(
        {
          scope: 'project',
          ownerId: projectId,
          sessionId: SessionId('vt-studio-rpc-test'),
          turn: 1,
          promptSummary: 'Polish lore opening',
          preTurnBaseSha: guard.preTurnBaseSha,
        },
        signal,
      );
      expect(finalized.committed).toBe(true);

      const after = VIRTUALISM_RPC_SCHEMAS['workspaceGit/getStatus'].response.parse(
        await rpc.dispatch(
          'workspaceGit/getStatus',
          { scope: 'project', ownerId: projectId },
          signal,
        ),
      );
      expect(after.kind).toBe('ready');
      if (after.kind === 'ready') {
        expect(after.recentCommits[0]?.snapshotKind).toBe('ai-turn');
        expect(after.recentCommits[0]?.studioSessionId).toBe(SessionId('vt-studio-rpc-test'));
        expect(after.recentCommits[0]?.studioTurn).toBe(1);
        expect(after.recentCommits[0]?.preTurnBaseSha).toBe(guard.guardCommitSha);
        expect(after.recentCommits[1]?.snapshotKind).toBe('pre-ai');
        expect(after.recentCommits[2]?.snapshotKind).toBe('init');
      }

      // Verify per-unit async mutex serializes concurrent getStatus + commit calls without .git/index.lock races
      await assets.writeWorkspaceTextFile({
        scope: 'project',
        ownerId: projectId,
        relPath: parseWorkspaceRelPath('prompts/concurrent.md'),
        content: '---\nslot: body\ntitle: Concurrent\n---\nTesting serialized queue.\n',
      });
      const [c1, s1, c2, s2] = await Promise.all([
        assets.commitWorkspaceGit(
          { scope: 'project', ownerId: projectId, message: 'Concurrent 1' },
          signal,
        ),
        assets.getWorkspaceGitStatus({ scope: 'project', ownerId: projectId }, signal),
        assets.commitWorkspaceGit(
          { scope: 'project', ownerId: projectId, message: 'Concurrent 2' },
          signal,
        ),
        assets.getWorkspaceGitStatus({ scope: 'project', ownerId: projectId }, signal),
      ]);
      expect(c1.committed).toBe(true);
      expect(c2.committed).toBe(false);
      expect(s1.kind).toBe('ready');
      expect(s2.kind).toBe('ready');
    } finally {
      await ctx.fiber.dispose();
    }
  });
});
