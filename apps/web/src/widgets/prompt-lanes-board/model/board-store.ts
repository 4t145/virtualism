import type {
  CharacterDef,
  LoreEntryDef,
  OverlayId,
  OverlayPatchDef,
  RuleBlockDef,
  Tier0BlockDef,
  WorldDef,
  WorldId,
} from '@virtualism/shared';
import { createObservableStore, type ObservableSnapshot } from '../../../shared/store.ts';

export const TIER0_DYNAMIC_MACRO_REGEX = /\{\{\s*(time|date|random|dice|roll|state\b)[^}]*\}\}/i;

export type Tier0GateViolation =
  | {
      readonly kind: 'has-when-predicate';
      readonly blockId: string;
      readonly when: string;
    }
  | {
      readonly kind: 'has-dynamic-macro';
      readonly blockId: string;
      readonly matchedMacro: string;
    };

export type Tier0GateResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly violation: Tier0GateViolation };

export interface LedgerPreviewSummary {
  readonly turnCount: number;
  readonly checkpointSummaries: readonly string[];
}

export interface PromptLanesBoardState {
  readonly worldId?: WorldId;
  readonly worldTitle?: string;
  readonly tier0Blocks: readonly Tier0BlockDef[];
  readonly characters: readonly CharacterDef[];
  readonly ledger: LedgerPreviewSummary;
  readonly loreEntries: readonly LoreEntryDef[];
  readonly ruleBlocks: readonly RuleBlockDef[];
  readonly removedTier0Ids: readonly string[];
  readonly removedLoreIds: readonly string[];
  readonly removedRuleIds: readonly string[];
  readonly dirty: boolean;
  readonly gateRejection?: Tier0GateViolation;
  readonly revision: number;
}

export interface SaveOverlayInput {
  readonly id: OverlayId;
  readonly title: string;
  readonly priority: number;
  readonly version?: string;
}

export interface PromptLanesBoardStore extends ObservableSnapshot<PromptLanesBoardState> {
  loadWorld(
    world: Readonly<WorldDef>,
    characters?: readonly CharacterDef[],
    ledger?: Readonly<LedgerPreviewSummary>,
  ): void;
  addTier0Block(input: Readonly<{ id: string; title?: string; content: string }>): boolean;
  updateTier0Block(id: string, patch: Readonly<{ title?: string; content: string }>): boolean;
  removeTier0Block(id: string): void;
  reorderTier0Block(id: string, targetIndex: number): void;
  moveBlockToTier0(sourceKind: 'lore' | 'rule', id: string): boolean;
  moveTier0BlockToTier2(
    id: string,
    targetKind: 'lore' | 'rule',
    options?: Readonly<{ keywords?: readonly string[]; when?: string }>,
  ): boolean;
  addLoreEntry(
    input: Readonly<{
      id: string;
      content: string;
      keywords?: readonly string[];
      when?: string;
      stickyTurns?: number;
      cooldownTurns?: number;
    }>,
  ): void;
  updateLoreEntry(
    id: string,
    patch: Readonly<{ content: string; keywords?: readonly string[]; when?: string }>,
  ): void;
  removeLoreEntry(id: string): void;
  addRuleBlock(input: Readonly<{ id: string; when: string; content: string }>): void;
  updateRuleBlock(id: string, patch: Readonly<{ when: string; content: string }>): void;
  removeRuleBlock(id: string): void;
  clearGateRejection(): void;
  buildOverlayPatchDef(input: Readonly<SaveOverlayInput>): OverlayPatchDef | undefined;
}

/**
 * Pure static macro and predicate gate protecting Tier 0 from KV cache busting.
 */
export function validateTier0Eligibility(
  blockId: string,
  content: string,
  when?: string,
): Tier0GateResult {
  if (when !== undefined && when.trim().length > 0) {
    return {
      ok: false,
      violation: {
        kind: 'has-when-predicate',
        blockId,
        when: when.trim(),
      },
    };
  }
  const macroMatch = TIER0_DYNAMIC_MACRO_REGEX.exec(content);
  if (macroMatch !== null) {
    return {
      ok: false,
      violation: {
        kind: 'has-dynamic-macro',
        blockId,
        matchedMacro: macroMatch[0],
      },
    };
  }
  return { ok: true };
}

function sortByOrderAndId<T extends { readonly order: number; readonly id: string }>(
  items: readonly T[],
): T[] {
  return [...items].sort((a, b) =>
    a.order !== b.order ? a.order - b.order : a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
}

function reindexOrders<T extends { readonly order: number }>(items: readonly T[]): T[] {
  return items.map((item, idx) => ({
    ...item,
    order: (idx + 1) * 10,
  }));
}

function withoutId(ids: readonly string[], id: string): readonly string[] {
  return ids.filter((item) => item !== id);
}

function withId(ids: readonly string[], id: string): readonly string[] {
  return ids.includes(id) ? ids : [...ids, id];
}

/**
 * React-free state machine backing the Three-Lane Prompt Canvas board.
 * Enforces cross-lane static Tier 0 gating and serializes non-destructive edits
 * into deterministic `OverlayPatchDef` documents.
 */
export function createPromptLanesBoardStore(): PromptLanesBoardStore {
  const initial: PromptLanesBoardState = {
    tier0Blocks: [],
    characters: [],
    ledger: { turnCount: 0, checkpointSummaries: [] },
    loreEntries: [],
    ruleBlocks: [],
    removedTier0Ids: [],
    removedLoreIds: [],
    removedRuleIds: [],
    dirty: false,
    revision: 0,
  };

  const store = createObservableStore<PromptLanesBoardState>(initial);

  const commit = (
    updater: (prev: PromptLanesBoardState) => Omit<PromptLanesBoardState, 'revision'>,
  ): void => {
    const prev = store.getSnapshot();
    const next = updater(prev);
    store.set({
      ...next,
      revision: prev.revision + 1,
    });
  };

  const rejectGate = (violation: Tier0GateViolation): void => {
    commit((prev) => ({
      ...prev,
      gateRejection: violation,
    }));
  };

  return {
    getSnapshot(): PromptLanesBoardState {
      return store.getSnapshot();
    },

    subscribe(listener: () => void): () => void {
      return store.subscribe(listener);
    },

    loadWorld(
      world: Readonly<WorldDef>,
      characters: readonly CharacterDef[] = [],
      ledger: Readonly<LedgerPreviewSummary> = { turnCount: 0, checkpointSummaries: [] },
    ): void {
      commit(() => ({
        worldId: world.id,
        worldTitle: world.title,
        tier0Blocks: sortByOrderAndId(world.tier0Blocks),
        characters: [...characters],
        ledger: {
          turnCount: ledger.turnCount,
          checkpointSummaries: [...ledger.checkpointSummaries],
        },
        loreEntries: sortByOrderAndId(world.loreEntries),
        ruleBlocks: sortByOrderAndId(world.ruleBlocks),
        removedTier0Ids: [],
        removedLoreIds: [],
        removedRuleIds: [],
        dirty: false,
      }));
    },

    addTier0Block(input): boolean {
      const gate = validateTier0Eligibility(input.id, input.content);
      if (!gate.ok) {
        rejectGate(gate.violation);
        return false;
      }
      commit((prev) => {
        const nextOrder = (prev.tier0Blocks.length + 1) * 10;
        const created: Tier0BlockDef = {
          id: input.id.trim(),
          order: nextOrder,
          ...(input.title !== undefined && input.title.trim().length > 0
            ? { title: input.title.trim() }
            : {}),
          content: input.content,
        };
        const { gateRejection: _cleared, ...rest } = prev;
        return {
          ...rest,
          tier0Blocks: [...prev.tier0Blocks.filter((b) => b.id !== created.id), created],
          removedTier0Ids: withoutId(prev.removedTier0Ids, created.id),
          dirty: true,
        };
      });
      return true;
    },

    updateTier0Block(id, patch): boolean {
      const gate = validateTier0Eligibility(id, patch.content);
      if (!gate.ok) {
        rejectGate(gate.violation);
        return false;
      }
      commit((prev) => {
        const { gateRejection: _cleared, ...rest } = prev;
        return {
          ...rest,
          tier0Blocks: prev.tier0Blocks.map((block) =>
            block.id === id
              ? {
                  id: block.id,
                  order: block.order,
                  ...(patch.title !== undefined && patch.title.trim().length > 0
                    ? { title: patch.title.trim() }
                    : {}),
                  content: patch.content,
                }
              : block,
          ),
          dirty: true,
        };
      });
      return true;
    },

    removeTier0Block(id): void {
      commit((prev) => {
        const { gateRejection: _cleared, ...rest } = prev;
        return {
          ...rest,
          tier0Blocks: reindexOrders(prev.tier0Blocks.filter((b) => b.id !== id)),
          removedTier0Ids: withId(prev.removedTier0Ids, id),
          dirty: true,
        };
      });
    },

    reorderTier0Block(id, targetIndex): void {
      commit((prev) => {
        const currentIdx = prev.tier0Blocks.findIndex((b) => b.id === id);
        if (currentIdx === -1) {
          return prev;
        }
        const boundedTarget = Math.max(0, Math.min(prev.tier0Blocks.length - 1, targetIndex));
        if (currentIdx === boundedTarget) {
          return prev;
        }
        const mutable = [...prev.tier0Blocks];
        const [moved] = mutable.splice(currentIdx, 1);
        if (moved === undefined) {
          return prev;
        }
        mutable.splice(boundedTarget, 0, moved);
        const { gateRejection: _cleared, ...rest } = prev;
        return {
          ...rest,
          tier0Blocks: reindexOrders(mutable),
          dirty: true,
        };
      });
    },

    moveBlockToTier0(sourceKind, id): boolean {
      const snap = store.getSnapshot();
      if (sourceKind === 'rule') {
        const rule = snap.ruleBlocks.find((r) => r.id === id);
        if (rule === undefined) {
          return false;
        }
        const gate = validateTier0Eligibility(rule.id, rule.content, rule.when);
        if (!gate.ok) {
          rejectGate(gate.violation);
          return false;
        }
        commit((prev) => {
          const { gateRejection: _cleared, ...rest } = prev;
          const promoted: Tier0BlockDef = {
            id: rule.id,
            order: (prev.tier0Blocks.length + 1) * 10,
            title: rule.id,
            content: rule.content,
          };
          return {
            ...rest,
            ruleBlocks: reindexOrders(prev.ruleBlocks.filter((r) => r.id !== id)),
            removedRuleIds: withId(prev.removedRuleIds, id),
            tier0Blocks: [...prev.tier0Blocks.filter((b) => b.id !== id), promoted],
            removedTier0Ids: withoutId(prev.removedTier0Ids, id),
            dirty: true,
          };
        });
        return true;
      }

      const lore = snap.loreEntries.find((e) => e.id === id);
      if (lore === undefined) {
        return false;
      }
      const gate = validateTier0Eligibility(lore.id, lore.content, lore.trigger.when);
      if (!gate.ok) {
        rejectGate(gate.violation);
        return false;
      }

      commit((prev) => {
        const { gateRejection: _cleared, ...rest } = prev;
        const promoted: Tier0BlockDef = {
          id: lore.id,
          order: (prev.tier0Blocks.length + 1) * 10,
          title: lore.id,
          content: lore.content,
        };
        return {
          ...rest,
          loreEntries: reindexOrders(prev.loreEntries.filter((e) => e.id !== id)),
          removedLoreIds: withId(prev.removedLoreIds, id),
          tier0Blocks: [...prev.tier0Blocks.filter((b) => b.id !== id), promoted],
          removedTier0Ids: withoutId(prev.removedTier0Ids, id),
          dirty: true,
        };
      });
      return true;
    },

    moveTier0BlockToTier2(id, targetKind, options): boolean {
      const snap = store.getSnapshot();
      const block = snap.tier0Blocks.find((b) => b.id === id);
      if (block === undefined) {
        return false;
      }

      if (targetKind === 'rule') {
        commit((prev) => {
          const { gateRejection: _cleared, ...rest } = prev;
          const demoted: RuleBlockDef = {
            id: block.id,
            order: (prev.ruleBlocks.length + 1) * 10,
            when:
              options?.when !== undefined && options.when.trim().length > 0
                ? options.when.trim()
                : 'turn >= 1',
            content: block.content,
          };
          return {
            ...rest,
            tier0Blocks: reindexOrders(prev.tier0Blocks.filter((b) => b.id !== id)),
            removedTier0Ids: withId(prev.removedTier0Ids, id),
            ruleBlocks: [...prev.ruleBlocks.filter((r) => r.id !== id), demoted],
            removedRuleIds: withoutId(prev.removedRuleIds, id),
            dirty: true,
          };
        });
        return true;
      }

      commit((prev) => {
        const { gateRejection: _cleared, ...rest } = prev;
        const keywords =
          options?.keywords !== undefined && options.keywords.length > 0
            ? options.keywords
            : [block.title ?? block.id];
        const demoted: LoreEntryDef = {
          id: block.id,
          order: (prev.loreEntries.length + 1) * 10,
          content: block.content,
          trigger: {
            keywords,
            ...(options?.when !== undefined && options.when.trim().length > 0
              ? { when: options.when.trim() }
              : {}),
          },
        };
        return {
          ...rest,
          tier0Blocks: reindexOrders(prev.tier0Blocks.filter((b) => b.id !== id)),
          removedTier0Ids: withId(prev.removedTier0Ids, id),
          loreEntries: [...prev.loreEntries.filter((e) => e.id !== id), demoted],
          removedLoreIds: withoutId(prev.removedLoreIds, id),
          dirty: true,
        };
      });
      return true;
    },

    addLoreEntry(input): void {
      commit((prev) => {
        const { gateRejection: _cleared, ...rest } = prev;
        const created: LoreEntryDef = {
          id: input.id.trim(),
          order: (prev.loreEntries.length + 1) * 10,
          content: input.content,
          trigger: {
            ...(input.keywords !== undefined && input.keywords.length > 0
              ? { keywords: [...input.keywords] }
              : {}),
            ...(input.when !== undefined && input.when.trim().length > 0
              ? { when: input.when.trim() }
              : {}),
          },
          ...(input.stickyTurns !== undefined || input.cooldownTurns !== undefined
            ? {
                lifecycle: {
                  ...(input.stickyTurns !== undefined ? { stickyTurns: input.stickyTurns } : {}),
                  ...(input.cooldownTurns !== undefined
                    ? { cooldownTurns: input.cooldownTurns }
                    : {}),
                },
              }
            : {}),
        };
        return {
          ...rest,
          loreEntries: [...prev.loreEntries.filter((e) => e.id !== created.id), created],
          removedLoreIds: withoutId(prev.removedLoreIds, created.id),
          dirty: true,
        };
      });
    },

    updateLoreEntry(id, patch): void {
      commit((prev) => {
        const { gateRejection: _cleared, ...rest } = prev;
        return {
          ...rest,
          loreEntries: prev.loreEntries.map((entry) =>
            entry.id === id
              ? {
                  ...entry,
                  content: patch.content,
                  trigger: {
                    ...entry.trigger,
                    ...(patch.keywords !== undefined ? { keywords: [...patch.keywords] } : {}),
                    ...(patch.when !== undefined && patch.when.trim().length > 0
                      ? { when: patch.when.trim() }
                      : {}),
                  },
                }
              : entry,
          ),
          dirty: true,
        };
      });
    },

    removeLoreEntry(id): void {
      commit((prev) => {
        const { gateRejection: _cleared, ...rest } = prev;
        return {
          ...rest,
          loreEntries: reindexOrders(prev.loreEntries.filter((e) => e.id !== id)),
          removedLoreIds: withId(prev.removedLoreIds, id),
          dirty: true,
        };
      });
    },

    addRuleBlock(input): void {
      commit((prev) => {
        const { gateRejection: _cleared, ...rest } = prev;
        const created: RuleBlockDef = {
          id: input.id.trim(),
          order: (prev.ruleBlocks.length + 1) * 10,
          when: input.when.trim(),
          content: input.content,
        };
        return {
          ...rest,
          ruleBlocks: [...prev.ruleBlocks.filter((r) => r.id !== created.id), created],
          removedRuleIds: withoutId(prev.removedRuleIds, created.id),
          dirty: true,
        };
      });
    },

    updateRuleBlock(id, patch): void {
      commit((prev) => {
        const { gateRejection: _cleared, ...rest } = prev;
        return {
          ...rest,
          ruleBlocks: prev.ruleBlocks.map((rule) =>
            rule.id === id
              ? {
                  ...rule,
                  when: patch.when.trim(),
                  content: patch.content,
                }
              : rule,
          ),
          dirty: true,
        };
      });
    },

    removeRuleBlock(id): void {
      commit((prev) => {
        const { gateRejection: _cleared, ...rest } = prev;
        return {
          ...rest,
          ruleBlocks: reindexOrders(prev.ruleBlocks.filter((r) => r.id !== id)),
          removedRuleIds: withId(prev.removedRuleIds, id),
          dirty: true,
        };
      });
    },

    clearGateRejection(): void {
      const prev = store.getSnapshot();
      if (prev.gateRejection === undefined) {
        return;
      }
      const { gateRejection: _cleared, ...rest } = prev;
      store.set({
        ...rest,
        revision: prev.revision + 1,
      });
    },

    buildOverlayPatchDef(input): OverlayPatchDef | undefined {
      const snap = store.getSnapshot();
      if (snap.worldId === undefined) {
        return undefined;
      }
      return {
        id: input.id,
        version: input.version ?? '1.0.0',
        title: input.title.trim(),
        priority: input.priority,
        patches: [
          {
            targetKind: 'world',
            targetId: snap.worldId,
            tier0Blocks: {
              upsert: snap.tier0Blocks,
              ...(snap.removedTier0Ids.length > 0 ? { removeIds: snap.removedTier0Ids } : {}),
            },
            loreEntries: {
              upsert: snap.loreEntries,
              ...(snap.removedLoreIds.length > 0 ? { removeIds: snap.removedLoreIds } : {}),
            },
            ruleBlocks: {
              upsert: snap.ruleBlocks,
              ...(snap.removedRuleIds.length > 0 ? { removeIds: snap.removedRuleIds } : {}),
            },
          },
        ],
      };
    },
  };
}
