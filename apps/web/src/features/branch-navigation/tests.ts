import { SessionId, SessionSeq } from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import type { BranchRpcAdapter } from './api/branch-rpc.ts';
import { createBranchNavigationStore } from './model/branch-store.ts';

describe('features/branch-navigation', () => {
  it('loads siblings, switches branches, swipes to regenerate, and forks edited prompts', async () => {
    const rootId = SessionId('sess-root');
    const branch2Id = SessionId('sess-branch-2');
    const branch3Id = SessionId('sess-branch-3');
    const switchedTo: SessionId[] = [];
    const editPrompts: string[] = [];

    const siblingsList = [
      {
        sessionId: rootId,
        parentSessionId: null,
        forkTurn: 2,
        forkAnchorSeq: SessionSeq(5),
        createdAtMs: 1000,
      },
      {
        sessionId: branch2Id,
        parentSessionId: rootId,
        forkTurn: 2,
        forkAnchorSeq: SessionSeq(5),
        createdAtMs: 2000,
      },
    ];

    const api: BranchRpcAdapter = {
      async listSiblings(sessionId, turn) {
        const activeIndex = siblingsList.findIndex((s) => s.sessionId === sessionId);
        return {
          ok: true,
          value: {
            lineageRootId: rootId,
            turn,
            activeIndex,
            siblings: [...siblingsList],
          },
        };
      },
      async swipeTurn(sessionId, turn) {
        siblingsList.push({
          sessionId: branch3Id,
          parentSessionId: sessionId,
          forkTurn: turn,
          forkAnchorSeq: SessionSeq(5),
          createdAtMs: 3000,
        });
        return {
          ok: true,
          value: {
            sessionId: branch3Id,
            parentSessionId: sessionId,
            lineageRootId: rootId,
            forkTurn: turn,
            forkAnchorSeq: SessionSeq(5),
          },
        };
      },
      async editAndForkTurn(sessionId, turn, editedPrompt) {
        editPrompts.push(editedPrompt);
        return {
          ok: true,
          value: {
            sessionId: branch2Id,
            parentSessionId: sessionId,
            lineageRootId: rootId,
            forkTurn: turn,
            forkAnchorSeq: SessionSeq(5),
          },
        };
      },
    };

    const store = createBranchNavigationStore({
      api,
      onSwitchSession: (id) => switchedTo.push(id),
    });

    await store.loadSiblings(rootId, 2);
    expect(store.getSnapshot().byTurn[2]?.siblings).toHaveLength(2);
    expect(store.getSnapshot().byTurn[2]?.activeIndex).toBe(0);

    // Navigate next (< 1 / 2 > -> < 2 / 2 >)
    expect(store.switchSibling(2, 1)).toBe(branch2Id);
    expect(switchedTo).toEqual([branch2Id]);

    // Swipe creates branch3 and switches to it
    const swipedId = await store.swipeTurn(branch2Id, 2);
    expect(swipedId).toBe(branch3Id);
    expect(store.getSnapshot().byTurn[2]?.siblings).toHaveLength(3);
    expect(store.getSnapshot().byTurn[2]?.activeIndex).toBe(2);

    // Edit & Fork sends edited prompt
    const editedBranch = await store.editAndForkTurn(rootId, 2, 'I quietly inspect the lock.');
    expect(editedBranch).toBe(branch2Id);
    expect(editPrompts).toEqual(['I quietly inspect the lock.']);

    // Downstream turns (> switched turn) are pruned while ancestor & switched turns stay cached
    await store.loadSiblings(branch2Id, 3);
    expect(store.getSnapshot().byTurn[3]?.siblings).toHaveLength(3);
    expect(store.switchSibling(2, -1)).toBe(rootId);
    expect(store.getSnapshot().byTurn[2]).toBeDefined();
    expect(store.getSnapshot().byTurn[3]).toBeUndefined();
  });
});
