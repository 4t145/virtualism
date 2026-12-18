// @vitest-environment happy-dom
import { LocalizationProvider } from '@fluent/react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import {
  type LayerId,
  parseLayerId,
  parseWorkspaceRelPath,
  SessionId,
  VIRTUALISM_RPC_SCHEMAS,
  type WorkspaceGitCommitSummary,
  type WorkspaceGitDiffSnapshot,
  type WorkspaceGitStatusSnapshot,
  type WorkspaceUnitSnapshot,
} from '@virtualism/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTavernI18nService } from '../../shared/i18n.ts';
import { createTavernRpcClient } from '../../shared/rpc-client.ts';
import {
  createWorkspaceGitStore,
  type WorkspaceFilesRestoredPayload,
  WorkspaceGitDialog,
  type WorkspaceGitMutationPhase,
} from '../workspace-git.ts';
import workspaceGitEnUs from './i18n/en-US.ftl';
import workspaceGitZhCn from './i18n/zh-CN.ftl';

const PROJECT_ID: LayerId = parseLayerId('proj-git-demo');
const UNIT_DIR = '/workspace/projects/proj-git-demo';
const INIT_SHA = '1111111111111111111111111111111111111111';
const MANUAL_SHA = '2222222222222222222222222222222222222222';
const MANUAL_SHA_2 = '2222222222222222222222222222222222222223';
const PRE_AI_SHA = '3333333333333333333333333333333333333333';
const AI_TURN_SHA = '4444444444444444444444444444444444444444';
const RESTORE_SHA = '5555555555555555555555555555555555555555';

function extractFtlMessageIds(ftlSource: string): readonly string[] {
  const ids: string[] = [];
  for (const line of ftlSource.split('\n')) {
    const match = /^([a-z][a-z0-9-]*)\s*=/.exec(line);
    if (match?.[1] !== undefined) {
      ids.push(match[1]);
    }
  }
  return ids.sort();
}

function makeUnitSnapshot(revision: number): WorkspaceUnitSnapshot {
  return {
    scope: 'project',
    ownerId: PROJECT_ID,
    revision,
    tree: [
      {
        kind: 'file',
        name: 'project.yaml',
        relPath: parseWorkspaceRelPath('project.yaml'),
        role: 'manifest',
        sizeBytes: 128,
        updatedAtMs: 1_700_000_000_000,
        isBinary: false,
        mimeType: 'application/yaml',
      },
    ],
    compiledLayers: [
      {
        id: PROJECT_ID,
        version: '1.0.0',
        kind: 'vrecipe',
        title: `Project Rev ${revision}`,
      },
    ],
    sourceMap: {
      scope: 'project',
      ownerId: PROJECT_ID,
      manifestPath: parseWorkspaceRelPath('project.yaml'),
      sections: {},
      triggers: {},
      actors: {},
      openings: {},
      tables: {},
      scripts: {},
      uiFiles: [],
    },
    diagnostics: [],
  };
}

function makeReadyStatus(
  overrides?: Partial<Extract<WorkspaceGitStatusSnapshot, { readonly kind: 'ready' }>>,
): Extract<WorkspaceGitStatusSnapshot, { readonly kind: 'ready' }> {
  return {
    kind: 'ready',
    scope: 'project',
    ownerId: PROJECT_ID,
    unitDir: UNIT_DIR,
    gitVersion: 'git version 2.47.0',
    headSha: INIT_SHA,
    currentBranch: 'main',
    detached: false,
    aheadCount: 0,
    behindCount: 0,
    dirty: false,
    changes: [],
    branches: [{ name: 'main', current: true }],
    remotes: [],
    recentCommits: [
      {
        sha: INIT_SHA,
        shortSha: INIT_SHA.slice(0, 7),
        subject: 'Initial snapshot',
        authorName: 'Creator',
        committedAtMs: 1_700_000_000_000,
        snapshotKind: 'init',
      },
    ],
    ...overrides,
  };
}

function createTestI18n(locale: 'zh-CN' | 'en-US' = 'zh-CN') {
  const ctrl = createTavernI18nService({ initialLocale: locale });
  const disposeSlice = ctrl.service.registerResources({
    namespace: 'features.workspace-git',
    resources: {
      'zh-CN': workspaceGitZhCn,
      'en-US': workspaceGitEnUs,
    },
  });
  return {
    l10n: ctrl.service.getSnapshot().l10n,
    dispose() {
      disposeSlice();
      ctrl.dispose();
    },
  };
}

afterEach(() => {
  cleanup();
});

describe('features/workspace-git', () => {
  it('maintains 100% Fluent message key parity between zh-CN.ftl and en-US.ftl', () => {
    expect(extractFtlMessageIds(workspaceGitZhCn)).toEqual(extractFtlMessageIds(workspaceGitEnUs));
  });

  it('degrades quietly when legacy test mocks throw or omit workspaceGit/getStatus', async () => {
    const store = createWorkspaceGitStore({
      rpc: {
        call: vi.fn(async () => {
          throw new Error('workspaceGit/getStatus not mocked');
        }),
      },
    });

    await expect(
      store.syncTargetUnit({ scope: 'project', ownerId: PROJECT_ID }),
    ).resolves.toBeUndefined();

    expect(store.getSnapshot().status).toBeNull();
    expect(store.getSnapshot().loadingStatus).toBe(false);
    expect(store.getSnapshot().actionError).toBeNull();
    store.dispose();
  });

  it('renders git-unavailable state and retries detection cleanly', async () => {
    const i18n = createTestI18n('zh-CN');
    let calls = 0;

    const rpc = createTavernRpcClient({
      call: async (_channel, endpoint) => {
        if (endpoint === 'workspaceGit/getStatus') {
          calls += 1;
          if (calls <= 2) {
            return {
              ok: true,
              value: {
                kind: 'git-unavailable',
                scope: 'project',
                ownerId: PROJECT_ID,
                unitDir: UNIT_DIR,
                reason: 'ENOENT: git executable not found',
              },
            };
          }
          return {
            ok: true,
            value: {
              kind: 'uninitialized',
              scope: 'project',
              ownerId: PROJECT_ID,
              unitDir: UNIT_DIR,
              gitVersion: 'git version 2.47.0',
            },
          };
        }
        return { ok: false, error: { code: 'UNUSED', message: endpoint, details: {} } };
      },
    });

    const store = createWorkspaceGitStore({ rpc });
    await store.syncTargetUnit({ scope: 'project', ownerId: PROJECT_ID });

    try {
      render(
        <LocalizationProvider l10n={i18n.l10n}>
          <WorkspaceGitDialog open={true} onOpenChange={() => undefined} store={store} />
        </LocalizationProvider>,
      );

      // Dialog stays in git-unavailable state showing diagnostic reason, unitDir, and Retry button
      await waitFor(() => {
        const panel = document.querySelector('[data-git-state="git-unavailable"]');
        expect(panel).not.toBeNull();
        expect(panel?.textContent).toContain('ENOENT: git executable not found');
        expect(panel?.textContent).toContain(UNIT_DIR);
        expect(document.querySelector('[data-git-copy-dir="true"]')).not.toBeNull();
      });

      const retryBtn = document.querySelector('[data-git-retry-btn="true"]');
      expect(retryBtn instanceof HTMLButtonElement).toBe(true);
      if (retryBtn instanceof HTMLButtonElement) {
        fireEvent.click(retryBtn);
      }

      await waitFor(() => {
        expect(document.querySelector('[data-git-init-btn="true"]')).not.toBeNull();
      });
    } finally {
      store.dispose();
      i18n.dispose();
    }
  });

  it('initializes an uninitialized repository on click and transitions to ready state', async () => {
    const i18n = createTestI18n('zh-CN');
    let status: WorkspaceGitStatusSnapshot = {
      kind: 'uninitialized',
      scope: 'project',
      ownerId: PROJECT_ID,
      unitDir: UNIT_DIR,
      gitVersion: 'git version 2.47.0',
    };
    const mutations: WorkspaceGitMutationPhase[] = [];

    const rpc = createTavernRpcClient({
      call: async (_channel, endpoint, payload) => {
        if (endpoint === 'workspaceGit/getStatus') {
          return { ok: true, value: status };
        }
        if (endpoint === 'workspaceGit/init') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['workspaceGit/init'].request.parse(payload);
          expect(parsed.ownerId).toBe(PROJECT_ID);
          status = makeReadyStatus();
          return { ok: true, value: { status } };
        }
        return { ok: false, error: { code: 'UNUSED', message: endpoint, details: {} } };
      },
    });

    const store = createWorkspaceGitStore({
      rpc,
      beforeGitMutation: (phase) => {
        mutations.push(phase);
      },
    });
    await store.syncTargetUnit({ scope: 'project', ownerId: PROJECT_ID });

    try {
      render(
        <LocalizationProvider l10n={i18n.l10n}>
          <WorkspaceGitDialog
            open={true}
            onOpenChange={() => undefined}
            store={store}
            projectTitle="Harbor"
          />
        </LocalizationProvider>,
      );

      const initBtn = await waitFor(() => {
        const el = document.querySelector('[data-git-init-btn="true"]');
        if (!(el instanceof HTMLButtonElement)) {
          throw new Error('Expected init button');
        }
        return el;
      });
      fireEvent.click(initBtn);

      await waitFor(() => {
        expect(document.querySelector('[data-git-state="ready"]')).not.toBeNull();
        expect(document.querySelector(`[data-git-commit-row="${INIT_SHA}"]`)).not.toBeNull();
      });
      expect(mutations).toEqual(['init']);
    } finally {
      store.dispose();
      i18n.dispose();
    }
  });

  it('views working diff, commits with custom and 1-click default messages, and discards with 2-click guard', async () => {
    const i18n = createTestI18n('zh-CN');
    const commitMessages: string[] = [];
    const restoredEvents: WorkspaceFilesRestoredPayload[] = [];
    let status = makeReadyStatus({
      dirty: true,
      changes: [
        { path: 'prompts/system.md', status: 'modified' },
        { path: 'assets/cover.png', status: 'added' },
      ],
    });

    const workingDiff: WorkspaceGitDiffSnapshot = {
      scope: 'project',
      ownerId: PROJECT_ID,
      target: { kind: 'working-tree' },
      totalAddedLines: 2,
      totalRemovedLines: 1,
      truncated: true,
      files: [
        {
          path: 'prompts/system.md',
          status: 'modified',
          isBinary: false,
          addedLines: 2,
          removedLines: 1,
          patch: [
            'diff --git a/prompts/system.md b/prompts/system.md',
            '@@ -1,2 +1,3 @@',
            ' context line',
            '-old world rule',
            '+new world rule',
            '+extra detail',
          ].join('\n'),
        },
        {
          path: 'assets/cover.png',
          status: 'added',
          isBinary: true,
          addedLines: 0,
          removedLines: 0,
          patch: '',
        },
      ],
    };

    const rpc = createTavernRpcClient({
      call: async (_channel, endpoint, payload) => {
        if (endpoint === 'workspaceGit/getStatus') {
          return { ok: true, value: status };
        }
        if (endpoint === 'workspaceGit/getDiff') {
          return { ok: true, value: workingDiff };
        }
        if (endpoint === 'workspaceGit/commit') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['workspaceGit/commit'].request.parse(payload);
          commitMessages.push(parsed.message);
          const nextSha = commitMessages.length === 1 ? MANUAL_SHA : MANUAL_SHA_2;
          status = makeReadyStatus({
            headSha: nextSha,
            dirty: commitMessages.length === 1,
            changes:
              commitMessages.length === 1
                ? [{ path: 'prompts/system.md', status: 'modified' }]
                : [],
            recentCommits: [
              {
                sha: nextSha,
                shortSha: nextSha.slice(0, 7),
                subject: parsed.message,
                authorName: 'Creator',
                committedAtMs: 1_700_000_005_000 + commitMessages.length * 1000,
                snapshotKind: 'manual',
              },
              ...status.recentCommits,
            ],
          });
          return {
            ok: true,
            value: { committed: true, commitSha: nextSha, status },
          };
        }
        if (endpoint === 'workspaceGit/discardChanges') {
          status = makeReadyStatus({ headSha: MANUAL_SHA, dirty: false, changes: [] });
          return {
            ok: true,
            value: {
              discarded: true,
              status,
              workspaceSnapshot: makeUnitSnapshot(9),
              workspaceRevision: 9,
            },
          };
        }
        return { ok: false, error: { code: 'UNUSED', message: endpoint, details: {} } };
      },
    });

    const store = createWorkspaceGitStore({
      rpc,
      onWorkspaceFilesRestored: (evt) => restoredEvents.push(evt),
    });
    await store.syncTargetUnit({ scope: 'project', ownerId: PROJECT_ID });

    try {
      render(
        <LocalizationProvider l10n={i18n.l10n}>
          <WorkspaceGitDialog open={true} onOpenChange={() => undefined} store={store} />
        </LocalizationProvider>,
      );

      // 1. Inspect working-tree diff
      const viewDiffBtn = await waitFor(() => {
        const el = document.querySelector('[data-git-view-working-diff="true"]');
        if (!(el instanceof HTMLButtonElement)) {
          throw new Error('Expected working diff button');
        }
        return el;
      });
      fireEvent.click(viewDiffBtn);

      await waitFor(() => {
        expect(document.querySelector('[data-git-diff-inspector="true"]')).not.toBeNull();
        expect(document.querySelectorAll('[data-git-diff-line="added"]')).toHaveLength(2);
        expect(document.querySelectorAll('[data-git-diff-line="removed"]')).toHaveLength(1);
        expect(document.querySelectorAll('[data-git-diff-line="hunk"]')).toHaveLength(1);
        expect(document.querySelector('[data-git-diff-binary="assets/cover.png"]')).not.toBeNull();
        expect(document.querySelector('[data-git-diff-truncated="true"]')).not.toBeNull();
      });

      const closeDiffBtn = document.querySelector('[data-git-close-diff="true"]');
      expect(closeDiffBtn instanceof HTMLButtonElement).toBe(true);
      if (closeDiffBtn instanceof HTMLButtonElement) {
        fireEvent.click(closeDiffBtn);
      }
      expect(document.querySelector('[data-git-diff-inspector="true"]')).toBeNull();

      // 2. Commit with custom message
      const commitInput = document.querySelector('[data-git-commit-input="true"]');
      const commitBtn = document.querySelector('[data-git-commit-btn="true"]');
      expect(commitInput instanceof HTMLInputElement).toBe(true);
      expect(commitBtn instanceof HTMLButtonElement).toBe(true);
      if (commitInput instanceof HTMLInputElement && commitBtn instanceof HTMLButtonElement) {
        fireEvent.change(commitInput, { target: { value: '第一章定稿' } });
        fireEvent.click(commitBtn);
      }

      await waitFor(() => {
        expect(commitMessages).toEqual(['第一章定稿']);
      });

      // 3. Commit with empty input -> uses localized default message in 1 click
      const commitBtnSecond = document.querySelector('[data-git-commit-btn="true"]');
      expect(commitBtnSecond instanceof HTMLButtonElement).toBe(true);
      if (commitBtnSecond instanceof HTMLButtonElement) {
        fireEvent.click(commitBtnSecond);
      }

      await waitFor(() => {
        expect(commitMessages).toEqual(['第一章定稿', '手动版本快照']);
        expect(document.querySelector('[data-git-working-clean="true"]')).not.toBeNull();
      });

      // 4. Mark dirty again and test 2-click discard guard
      status = makeReadyStatus({
        headSha: MANUAL_SHA,
        dirty: true,
        changes: [{ path: 'prompts/system.md', status: 'modified' }],
      });
      await store.refreshStatus();

      const discardTrigger = await waitFor(() => {
        const el = document.querySelector('[data-git-discard-trigger="true"]');
        if (!(el instanceof HTMLButtonElement)) {
          throw new Error('Expected discard trigger');
        }
        return el;
      });
      fireEvent.click(discardTrigger);

      const discardConfirm = await waitFor(() => {
        const el = document.querySelector('[data-git-discard-confirm="true"]');
        if (!(el instanceof HTMLButtonElement)) {
          throw new Error('Expected discard confirm button');
        }
        return el;
      });
      fireEvent.click(discardConfirm);

      await waitFor(() => {
        expect(restoredEvents).toHaveLength(1);
        expect(restoredEvents[0]?.workspaceRevision).toBe(9);
      });
    } finally {
      store.dispose();
      i18n.dispose();
    }
  });

  it('renders snapshotKind badges, restores older commits, and undoes AI turns via preTurnBaseSha', async () => {
    const i18n = createTestI18n('zh-CN');
    const restoreCalls: string[] = [];
    const restoredEvents: WorkspaceFilesRestoredPayload[] = [];

    const commits: readonly WorkspaceGitCommitSummary[] = [
      {
        sha: AI_TURN_SHA,
        shortSha: AI_TURN_SHA.slice(0, 7),
        subject: '[AI Turn 1] Add harbor dialogue',
        authorName: 'Studio AI',
        committedAtMs: 1_700_000_040_000,
        snapshotKind: 'ai-turn',
        studioSessionId: SessionId('vt-studio-demo'),
        studioTurn: 1,
        preTurnBaseSha: PRE_AI_SHA,
      },
      {
        sha: PRE_AI_SHA,
        shortSha: PRE_AI_SHA.slice(0, 7),
        subject: '[Auto-Guard] Before AI Turn 1',
        authorName: 'Virtualism',
        committedAtMs: 1_700_000_030_000,
        snapshotKind: 'pre-ai',
      },
      {
        sha: MANUAL_SHA,
        shortSha: MANUAL_SHA.slice(0, 7),
        subject: 'Manual checkpoint',
        authorName: 'Creator',
        committedAtMs: 1_700_000_020_000,
        snapshotKind: 'manual',
      },
      {
        sha: INIT_SHA,
        shortSha: INIT_SHA.slice(0, 7),
        subject: 'Initial snapshot',
        authorName: 'Creator',
        committedAtMs: 1_700_000_010_000,
        snapshotKind: 'init',
      },
    ];

    let status = makeReadyStatus({
      headSha: AI_TURN_SHA,
      recentCommits: commits,
    });

    const rpc = createTavernRpcClient({
      call: async (_channel, endpoint, payload) => {
        if (endpoint === 'workspaceGit/getStatus') {
          return { ok: true, value: status };
        }
        if (endpoint === 'workspaceGit/getDiff') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['workspaceGit/getDiff'].request.parse(payload);
          return {
            ok: true,
            value: {
              scope: 'project',
              ownerId: PROJECT_ID,
              target: parsed.target,
              totalAddedLines: 1,
              totalRemovedLines: 0,
              files: [
                {
                  path: 'prompts/dialogue.md',
                  status: 'added',
                  isBinary: false,
                  addedLines: 1,
                  removedLines: 0,
                  patch: '@@ -0,0 +1,1 @@\n+Harbor night line',
                },
              ],
            },
          };
        }
        if (endpoint === 'workspaceGit/restore') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['workspaceGit/restore'].request.parse(payload);
          restoreCalls.push(parsed.targetSha);
          status = makeReadyStatus({
            headSha: RESTORE_SHA,
            recentCommits: [
              {
                sha: RESTORE_SHA,
                shortSha: RESTORE_SHA.slice(0, 7),
                subject: `Restore ${parsed.targetSha.slice(0, 7)}`,
                authorName: 'Creator',
                committedAtMs: 1_700_000_050_000,
                snapshotKind: 'restore',
                restoredFromSha: parsed.targetSha,
              },
              ...commits,
            ],
          });
          return {
            ok: true,
            value: {
              restored: true,
              restoreCommitSha: RESTORE_SHA,
              status,
              workspaceSnapshot: makeUnitSnapshot(restoreCalls.length + 10),
              workspaceRevision: restoreCalls.length + 10,
            },
          };
        }
        return { ok: false, error: { code: 'UNUSED', message: endpoint, details: {} } };
      },
    });

    const store = createWorkspaceGitStore({
      rpc,
      onWorkspaceFilesRestored: (evt) => restoredEvents.push(evt),
    });
    await store.syncTargetUnit({ scope: 'project', ownerId: PROJECT_ID });

    try {
      render(
        <LocalizationProvider l10n={i18n.l10n}>
          <WorkspaceGitDialog open={true} onOpenChange={() => undefined} store={store} />
        </LocalizationProvider>,
      );

      await waitFor(() => {
        expect(document.querySelector('[data-git-snapshot-kind="ai-turn"]')).not.toBeNull();
        expect(document.querySelector('[data-git-snapshot-kind="pre-ai"]')).not.toBeNull();
        expect(document.querySelector('[data-git-snapshot-kind="manual"]')).not.toBeNull();
        expect(document.querySelector('[data-git-snapshot-kind="init"]')).not.toBeNull();
        expect(document.querySelector('[data-git-head-badge="true"]')).not.toBeNull();
      });

      // View commit diff on AI turn commit
      const viewCommitDiffBtn = document.querySelector(
        `[data-git-view-commit-diff="${AI_TURN_SHA}"]`,
      );
      expect(viewCommitDiffBtn instanceof HTMLButtonElement).toBe(true);
      if (viewCommitDiffBtn instanceof HTMLButtonElement) {
        fireEvent.click(viewCommitDiffBtn);
      }
      await waitFor(() => {
        expect(document.querySelector('[data-git-diff-file="prompts/dialogue.md"]')).not.toBeNull();
      });

      // Undo AI turn -> must restore preTurnBaseSha, NOT AI_TURN_SHA
      const undoAiBtn = document.querySelector(`[data-git-undo-ai-commit="${AI_TURN_SHA}"]`);
      expect(undoAiBtn instanceof HTMLButtonElement).toBe(true);
      if (undoAiBtn instanceof HTMLButtonElement) {
        fireEvent.click(undoAiBtn);
      }

      await waitFor(() => {
        expect(restoreCalls).toEqual([PRE_AI_SHA]);
        expect(restoredEvents).toHaveLength(1);
      });

      // Restore manual commit directly
      const restoreManualBtn = document.querySelector(`[data-git-restore-commit="${MANUAL_SHA}"]`);
      expect(restoreManualBtn instanceof HTMLButtonElement).toBe(true);
      if (restoreManualBtn instanceof HTMLButtonElement) {
        fireEvent.click(restoreManualBtn);
      }

      await waitFor(() => {
        expect(restoreCalls).toEqual([PRE_AI_SHA, MANUAL_SHA]);
        expect(restoredEvents).toHaveLength(2);
      });
    } finally {
      store.dispose();
      i18n.dispose();
    }
  });

  it('supports branch creation/switching, remote origin save, pull, and push error alerts in Advanced tab', async () => {
    const i18n = createTestI18n('en-US');
    const restoredEvents: WorkspaceFilesRestoredPayload[] = [];
    const branchOps: Array<{ readonly branch: string; readonly create: boolean }> = [];
    const savedRemotes: Array<string | null> = [];
    let pullCount = 0;

    let status = makeReadyStatus({
      aheadCount: 2,
      behindCount: 1,
      branches: [
        { name: 'main', current: true, upstream: 'origin/main' },
        { name: 'draft/alt-ending', current: false },
      ],
      remotes: [
        {
          name: 'origin',
          fetchUrl: 'https://example.com/old.git',
          pushUrl: 'https://example.com/old.git',
        },
      ],
    });

    const rpc = createTavernRpcClient({
      call: async (_channel, endpoint, payload) => {
        if (endpoint === 'workspaceGit/getStatus') {
          return { ok: true, value: status };
        }
        if (endpoint === 'workspaceGit/checkoutBranch') {
          const parsed =
            VIRTUALISM_RPC_SCHEMAS['workspaceGit/checkoutBranch'].request.parse(payload);
          branchOps.push({ branch: parsed.branch, create: parsed.create === true });
          const nextBranches = status.branches.some((b) => b.name === parsed.branch)
            ? status.branches.map((b) => ({ ...b, current: b.name === parsed.branch }))
            : [
                ...status.branches.map((b) => ({ ...b, current: false })),
                { name: parsed.branch, current: true },
              ];
          status = { ...status, currentBranch: parsed.branch, branches: nextBranches };
          return {
            ok: true,
            value: {
              status,
              workspaceSnapshot: makeUnitSnapshot(branchOps.length + 20),
              workspaceRevision: branchOps.length + 20,
            },
          };
        }
        if (endpoint === 'workspaceGit/setRemote') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['workspaceGit/setRemote'].request.parse(payload);
          savedRemotes.push(parsed.url);
          status = {
            ...status,
            remotes:
              parsed.url !== null
                ? [{ name: 'origin', fetchUrl: parsed.url, pushUrl: parsed.url }]
                : [],
          };
          return { ok: true, value: { status } };
        }
        if (endpoint === 'workspaceGit/pull') {
          pullCount += 1;
          status = { ...status, behindCount: 0 };
          return {
            ok: true,
            value: {
              status,
              workspaceSnapshot: makeUnitSnapshot(30),
              workspaceRevision: 30,
            },
          };
        }
        if (endpoint === 'workspaceGit/push') {
          return {
            ok: false,
            error: {
              code: 'GIT_PUSH_REJECTED',
              message: 'Remote rejected push (non-fast-forward)',
              details: {},
            },
          };
        }
        return { ok: false, error: { code: 'UNUSED', message: endpoint, details: {} } };
      },
    });

    const store = createWorkspaceGitStore({
      rpc,
      onWorkspaceFilesRestored: (evt) => restoredEvents.push(evt),
    });
    await store.syncTargetUnit({ scope: 'project', ownerId: PROJECT_ID });

    try {
      render(
        <LocalizationProvider l10n={i18n.l10n}>
          <WorkspaceGitDialog open={true} onOpenChange={() => undefined} store={store} />
        </LocalizationProvider>,
      );

      // Switch to Advanced tab
      const advTab = await waitFor(() => {
        const el = document.querySelector('[data-git-tab="advanced"]');
        if (!(el instanceof HTMLButtonElement)) {
          throw new Error('Expected advanced tab');
        }
        return el;
      });
      fireEvent.click(advTab);

      await waitFor(() => {
        expect(document.querySelector('[data-git-panel="advanced"]')).not.toBeNull();
        expect(document.querySelector('[data-git-ahead-badge="2"]')).not.toBeNull();
        expect(document.querySelector('[data-git-behind-badge="1"]')).not.toBeNull();
      });

      // Switch to existing branch
      const switchBtn = document.querySelector('[data-git-switch-branch="draft/alt-ending"]');
      expect(switchBtn instanceof HTMLButtonElement).toBe(true);
      if (switchBtn instanceof HTMLButtonElement) {
        fireEvent.click(switchBtn);
      }
      await waitFor(() => {
        expect(branchOps).toEqual([{ branch: 'draft/alt-ending', create: false }]);
      });

      // Create & switch to a new branch
      const branchInput = document.querySelector('[data-git-new-branch-input="true"]');
      const createBranchBtn = document.querySelector('[data-git-create-branch-btn="true"]');
      expect(branchInput instanceof HTMLInputElement).toBe(true);
      expect(createBranchBtn instanceof HTMLButtonElement).toBe(true);
      if (branchInput instanceof HTMLInputElement && createBranchBtn instanceof HTMLButtonElement) {
        fireEvent.change(branchInput, { target: { value: 'feature/chapter-2' } });
        fireEvent.click(createBranchBtn);
      }
      await waitFor(() => {
        expect(branchOps).toEqual([
          { branch: 'draft/alt-ending', create: false },
          { branch: 'feature/chapter-2', create: true },
        ]);
      });

      // Save updated origin remote URL
      const remoteInput = document.querySelector('[data-git-remote-url-input="true"]');
      const saveRemoteBtn = document.querySelector('[data-git-save-remote-btn="true"]');
      expect(remoteInput instanceof HTMLInputElement).toBe(true);
      expect(saveRemoteBtn instanceof HTMLButtonElement).toBe(true);
      if (remoteInput instanceof HTMLInputElement && saveRemoteBtn instanceof HTMLButtonElement) {
        expect(remoteInput.value).toBe('https://example.com/old.git');
        fireEvent.change(remoteInput, {
          target: { value: 'https://github.com/creator/harbor.git' },
        });
        fireEvent.click(saveRemoteBtn);
      }
      await waitFor(() => {
        expect(savedRemotes).toEqual(['https://github.com/creator/harbor.git']);
      });

      // Pull from remote -> invokes onWorkspaceFilesRestored
      const pullBtn = document.querySelector('[data-git-pull-btn="true"]');
      expect(pullBtn instanceof HTMLButtonElement).toBe(true);
      if (pullBtn instanceof HTMLButtonElement) {
        fireEvent.click(pullBtn);
      }
      await waitFor(() => {
        expect(pullCount).toBe(1);
        expect(restoredEvents).toHaveLength(3);
      });

      // Push fails -> surfaces structured RPC error in role="alert"
      const pushBtn = document.querySelector('[data-git-push-btn="true"]');
      expect(pushBtn instanceof HTMLButtonElement).toBe(true);
      if (pushBtn instanceof HTMLButtonElement) {
        fireEvent.click(pushBtn);
      }
      await waitFor(() => {
        const alertEl = document.querySelector('[data-git-action-error="true"][role="alert"]');
        expect(alertEl?.textContent).toContain('Remote rejected push (non-fast-forward)');
      });
    } finally {
      store.dispose();
      i18n.dispose();
    }
  });
});
