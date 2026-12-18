// @vitest-environment happy-dom
import { FluentResource } from '@fluent/bundle';
import { LocalizationProvider } from '@fluent/react';
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import {
  BUILTIN_CAPABILITY_IDS,
  foldLayerStack,
  isProjectLocalLayer,
  type PromptLayerDef,
  parseCharacterId,
  parseLayerId,
  promptLayerDefSchema,
  readCastCapability,
  readOpeningsCapability,
  SessionId,
  SLUG_ID_PATTERN,
  VIRTUALISM_RPC_SCHEMAS,
} from '@virtualism/shared';
import { createElement, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import sandboxHudEnUs from '../../entities/sandbox-hud/i18n/en-US.ftl';
import sandboxHudZhCn from '../../entities/sandbox-hud/i18n/zh-CN.ftl';
import bundleImportEnUs from '../../features/bundle-import/i18n/en-US.ftl';
import bundleImportZhCn from '../../features/bundle-import/i18n/zh-CN.ftl';
import {
  createBundleImportApi,
  createBundleImportFlowStore,
} from '../../features/bundle-import.ts';
import {
  buildMultiActorCapabilityConfig,
  readMultiActorMaxTurns,
  setCastPlayerPersonaInConfig,
  upsertCastActorInConfig,
  upsertOpeningInConfig,
} from '../../features/rp-capabilities.ts';
import studioAgentEnUs from '../../features/studio-agent/i18n/en-US.ftl';
import studioAgentZhCn from '../../features/studio-agent/i18n/zh-CN.ftl';
import type { TavernA2UIService } from '../../shared/a2ui.ts';
import { createTavernI18nService } from '../../shared/i18n.ts';
import { createTavernLiveSessionBridge } from '../../shared/live-session.ts';
import { createTavernRpcClient } from '../../shared/rpc-client.ts';
import { createTavernThemeService } from '../../shared/theme.ts';
import {
  createTavernStudioService,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  type TavernShellContextValue,
  TavernShellProvider,
} from '../../shared/ui.ts';
import { PromptLanesBoardWidget } from '../prompt-lanes-board.tsx';
import promptLanesEnUs from './i18n/en-US.ftl';
import promptLanesZhCn from './i18n/zh-CN.ftl';
import { filterPublicWorldState } from './model/capability-editors.ts';
import {
  buildFolderTree,
  collectCatalogTags,
  matchesKindAndFolderAndTags,
  planFolderSubtreeRename,
  resolveLayerKind,
} from './model/folder-tags.ts';
import {
  buildCollapsibleStackTree,
  countDistinctDescendantLayers,
  extractCrossLayerOverrides,
  wouldCreateIncludeCycle,
} from './model/geometric-matrix.ts';
import {
  computeListDropTargetIndex,
  createLayerAlgebraStore,
  deriveLayerSlugId,
  hasOwnLayerPatches,
  normalizePromptLayer,
  validateTier0Eligibility,
} from './model/layer-algebra-store.ts';
import { buildSaveModulePlan, materializeFoldedToModule } from './model/save-module.ts';
import {
  computeCapabilityDiffs,
  computeLineDiff,
  computeSectionDiffs,
  computeSingleLayerStateTreeDiff,
  computeStackTreeDiff,
  computeStateTreeDiff,
  computeTriggerDiffs,
} from './model/tree-diff.ts';
import {
  clearPersistedWorkspace,
  readPersistedWorkspace,
  WORKSPACE_STORAGE_KEY,
  writePersistedWorkspace,
} from './model/workspace-persistence.ts';
import { AdvancedSandboxEditor } from './ui/editors/advanced-sandbox-editor.tsx';
import { computeStackDropTargetIndex } from './ui/stack-workbench-pane.tsx';
import { StudioExplorerPane } from './ui/studio-explorer-pane.tsx';
import { StudioHeaderBar } from './ui/studio-header-bar.tsx';

describe('widgets/prompt-lanes-board unified single-work layer-algebra-store', () => {
  function switchToEngineeringIde(container: HTMLElement): void {
    const btn = container.querySelector('[data-studio-view-mode="engineering"]');
    if (!(btn instanceof HTMLElement)) {
      throw new Error('Expected IDE View toggle button');
    }
    fireEvent.click(btn);
  }

  function openWorkspaceCatalog(container: HTMLElement): void {
    if (container.querySelector('[data-studio-explorer="true"]') !== null) {
      return;
    }
    const btn = container.querySelector('[data-open-workspace-catalog="true"]');
    if (!(btn instanceof HTMLElement)) {
      throw new Error('Expected Projects & Modules catalog popup trigger');
    }
    fireEvent.click(btn);
  }

  const loreLayer: PromptLayerDef = {
    id: parseLayerId('mistport-lore'),
    version: '1.0.0',
    title: 'Mistport Lore',
    kind: 'vlayer',
    folder: 'mistport/world',
    tags: ['harbor', 'mystery'],
    sections: {
      'world:tone': { order: 100, title: 'World Tone', content: 'Rain-soaked coastal intrigue.' },
    },
    triggers: {
      'mem-dock': {
        order: 10,
        anchors: ['dock'],
        cue: 'Foggy harbor bells at midnight',
        content: 'Dock 7 is sealed after curfew.',
      },
    },
  };

  const storyLayer: PromptLayerDef = {
    id: parseLayerId('mistport-story'),
    version: '1.0.0',
    title: 'Mistport Story',
    kind: 'vrecipe',
    folder: 'mistport',
    tags: ['harbor', 'campaign'],
    includes: [parseLayerId('mistport-lore')],
    capabilities: { [BUILTIN_CAPABILITY_IDS.dramaXml]: true },
    sections: {
      'story:premise': {
        order: 200,
        title: 'Premise',
        content: 'A lantern flickers in the storm.',
      },
    },
  };

  const tweakA: PromptLayerDef = {
    id: parseLayerId('tweak-warm'),
    version: '1.0.0',
    title: 'Warm Tone Tweak',
    kind: 'vlayer',
    folder: 'tweaks',
    tags: ['warm'],
    sections: {
      'world:tone': { mode: 'replace', content: 'Warm nostalgic harbor dusk.' },
    },
  };

  const tweakB: PromptLayerDef = {
    id: parseLayerId('tweak-noir'),
    version: '1.0.0',
    title: 'Noir Tone Tweak',
    kind: 'vlayer',
    folder: 'tweaks',
    tags: ['noir'],
    sections: {
      'world:tone': { mode: 'replace', content: 'Hardboiled midnight noir.' },
    },
  };

  const companionLayer: PromptLayerDef = {
    id: parseLayerId('lin-wan-companion'),
    version: '1.0.0',
    title: 'Lin Wan Companion',
    kind: 'vrecipe',
    folder: 'companions',
    tags: ['cozy', '1v1'],
    sections: {
      'persona:core': { order: 100, title: 'Persona', content: 'Gentle late-night companion.' },
    },
  };

  it('cold-starts with ONE blank draft work (totalLayerCount === 1, never 0) and launches pure 0-layer chat with zero dummy draftTopLayer', () => {
    const store = createLayerAlgebraStore();
    const initial = store.getSnapshot();

    expect(initial.activeWork.isNew).toBe(true);
    expect(initial.activeWork.draft.title).toBe('');
    expect(initial.activeWork.draft.kind).toBe('vrecipe');
    expect(initial.focus).toEqual({ kind: 'self' });
    expect(initial.totalLayerCount).toBe(1);
    expect(initial.baseEntryIds).toEqual([]);
    expect(initial.linearizedBaseLayers).toEqual([]);
    expect(initial.folded.sections).toEqual([]);
    expect(initial.folded.activeToolNames).toEqual([]);
    expect(hasOwnLayerPatches(initial.activeWork.draft)).toBe(false);

    // Loading catalog without initial stack keeps the blank draft work intact
    store.loadCatalog([loreLayer, storyLayer, companionLayer]);
    expect(store.getSnapshot().activeWork.isNew).toBe(true);
    expect(store.getSnapshot().focus).toEqual({ kind: 'self' });
    expect(store.getSnapshot().totalLayerCount).toBe(1);

    // Case 2 RPC payload: blank draft with no own patches -> `{ entryLayerIds: [] }` (no dummy draftTopLayer)
    expect(store.getPreviewRpcPayload()).toEqual({ entryLayerIds: [] });
    expect(store.getLaunchRpcPayload()).toEqual({ entryLayerIds: [] });
  });

  it('manages underneath base stack directly on activeWork.draft.includes with cycle guards, Last-Write-Wins reordering, and focus fallback', () => {
    expect(validateTier0Eligibility('x', 'Static prose').ok).toBe(true);
    expect(validateTier0Eligibility('x', 'Roll {{dice 1d20}}').ok).toBe(false);
    expect(validateTier0Eligibility('x', 'Static', 'state.hp < 5').ok).toBe(false);

    const store = createLayerAlgebraStore();
    store.loadCatalog([loreLayer, storyLayer, tweakA, tweakB, companionLayer], [storyLayer.id]);

    // `openWorkWithBaseStack` / `initialBaseStack` creates a composite draft focused on `merged`
    expect(store.getSnapshot().activeWork.isNew).toBe(true);
    expect(store.getSnapshot().activeWork.draft.kind).toBe('vrecipe');
    expect(store.getSnapshot().focus).toEqual({ kind: 'merged' });
    expect(store.getSnapshot().baseEntryIds).toEqual([storyLayer.id]);
    expect(store.getSnapshot().linearizedBaseLayers.map((l) => l.id)).toEqual([
      loreLayer.id,
      storyLayer.id,
    ]);
    // 1 (`★ Self Layer`) + 2 linearized base layers = 3
    expect(store.getSnapshot().totalLayerCount).toBe(3);
    expect(store.getSnapshot().folded.sections.map((s) => s.id)).toEqual([
      'world:tone',
      'story:premise',
    ]);

    // Case 2 RPC payload: pure composite draft without own patches passes base entryLayerIds only
    expect(store.getPreviewRpcPayload()).toEqual({ entryLayerIds: [storyLayer.id] });

    // Add tweakA then tweakB -> tweakB sits highest among base layers and wins
    expect(store.addBaseLayer(tweakA.id)).toBe(true);
    expect(store.addBaseLayer(tweakB.id)).toBe(true);
    // Rejects duplicate base layer
    expect(store.addBaseLayer(tweakB.id)).toBe(false);
    // Rejects self-reference
    expect(store.addBaseLayer(store.getSnapshot().activeWork.draft.id)).toBe(false);

    expect(store.getSnapshot().baseEntryIds).toEqual([storyLayer.id, tweakA.id, tweakB.id]);
    expect(store.getSnapshot().folded.sections[0]?.content).toBe('Hardboiled midnight noir.');
    expect(store.getSnapshot().folded.provenance.sections['world:tone']).toMatchObject({
      originLayerId: loreLayer.id,
      winningLayerId: tweakB.id,
      active: true,
    });

    // Move tweakA up -> tweakA now overrides tweakB
    store.moveBaseLayer(tweakA.id, 'up');
    expect(store.getSnapshot().baseEntryIds).toEqual([storyLayer.id, tweakB.id, tweakA.id]);
    expect(store.getSnapshot().folded.sections[0]?.content).toBe('Warm nostalgic harbor dusk.');

    // Move storyLayer freely above tweakB
    store.moveBaseLayer(storyLayer.id, 'up');
    expect(store.getSnapshot().baseEntryIds).toEqual([tweakB.id, storyLayer.id, tweakA.id]);

    // Selecting a base layer focuses `{ kind: 'base', layerId }`, and removing it auto-falls back to `{ kind: 'self' }`
    store.selectBaseLayer(tweakA.id);
    expect(store.getSnapshot().focus).toEqual({ kind: 'base', layerId: tweakA.id });
    store.removeBaseLayer(tweakA.id);
    expect(store.getSnapshot().focus).toEqual({ kind: 'self' });
    expect(store.getSnapshot().baseEntryIds).toEqual([tweakB.id, storyLayer.id]);

    // Clearing base layers leaves strictly `★ Self Layer` (totalLayerCount === 1)
    store.clearBaseLayers();
    expect(store.getSnapshot().baseEntryIds).toEqual([]);
    expect(store.getSnapshot().linearizedBaseLayers).toEqual([]);
    expect(store.getSnapshot().totalLayerCount).toBe(1);
    expect(store.getSnapshot().folded.sections).toEqual([]);
  });

  it('writes Merged Overview edits, suppressions, restores, and capability toggles directly into ★ Self Layer (no ghost overlay)', () => {
    const store = createLayerAlgebraStore();
    store.loadCatalog([loreLayer, storyLayer, companionLayer], [storyLayer.id]);

    // 1. Direct write-through section edit from Merged Overview writes to `activeWork.draft.sections`
    expect(
      store.upsertDraftSection('world:tone', {
        mode: 'replace',
        content: 'Golden lantern warmth.',
      }),
    ).toBe(true);
    expect(store.getSnapshot().activeWork.draft.sections?.['world:tone']).toMatchObject({
      mode: 'replace',
      content: 'Golden lantern warmth.',
    });
    expect(store.getSnapshot().folded.sections[0]?.content).toBe('Golden lantern warmth.');

    // Case 3 RPC payload: unsaved draft with own patches strips `includes` from `draftTopLayer` and supplies safe title
    const rpcPayload = store.getPreviewRpcPayload();
    expect(rpcPayload.entryLayerIds).toEqual([storyLayer.id]);
    expect(rpcPayload.draftTopLayer).toBeDefined();
    expect(rpcPayload.draftTopLayer?.includes).toBeUndefined();
    expect(rpcPayload.draftTopLayer?.title).toBe('Untitled Project');
    expect(promptLayerDefSchema.safeParse(rpcPayload.draftTopLayer).success).toBe(true);

    // Tier 0 dynamic macro gate rejects dynamic macros
    expect(
      store.upsertDraftSection('persona:clock', {
        content: 'Current time is {{time}}',
      }),
    ).toBe(false);
    expect(store.getSnapshot().gateRejection?.kind).toBe('has-dynamic-macro');

    // 2. Restore section deletes the override key from `★ Self Layer` so inherited base returns
    store.restoreSection('world:tone');
    expect(store.getSnapshot().activeWork.draft.sections?.['world:tone']).toBeUndefined();
    expect(store.getSnapshot().folded.sections[0]?.content).toBe('Rain-soaked coastal intrigue.');

    // 3. Suppress inherited section -> writes `null` mask into `★ Self Layer`
    store.suppressSection('world:tone');
    expect(store.getSnapshot().activeWork.draft.sections?.['world:tone']).toBeNull();
    expect(store.getSnapshot().removedSections.map((e) => e.key)).toEqual(['world:tone']);

    // Suppress self-only section -> cleanly deletes key instead of leaving a `null` tombstone
    expect(
      store.upsertDraftSection('self:note', {
        mode: 'replace',
        content: 'Local note.',
      }),
    ).toBe(true);
    store.suppressSection('self:note');
    expect(store.getSnapshot().activeWork.draft.sections?.['self:note']).toBeUndefined();

    // 4. Trigger write-through: suppress inherited (`null`), restore, suppress self-only (delete)
    store.suppressTrigger('mem-dock');
    expect(store.getSnapshot().activeWork.draft.triggers?.['mem-dock']).toBeNull();
    expect(store.getSnapshot().removedTriggers.map((e) => e.key)).toEqual(['mem-dock']);
    store.restoreTrigger('mem-dock');
    expect(store.getSnapshot().removedTriggers).toEqual([]);

    store.upsertDraftTrigger('self:trig', { anchors: ['tea'], content: 'Warm tea.' });
    store.suppressTrigger('self:trig');
    expect(store.getSnapshot().activeWork.draft.triggers?.['self:trig']).toBeUndefined();

    // 5. Capability mount / mask / restore write-through:
    // `drama-xml` is inherited ON from `storyLayer` -> masking writes `null` mask
    store.maskDraftCapability(BUILTIN_CAPABILITY_IDS.dramaXml);
    expect(
      store.getSnapshot().activeWork.draft.capabilities?.[BUILTIN_CAPABILITY_IDS.dramaXml],
    ).toBeNull();
    expect(
      Object.hasOwn(store.getSnapshot().folded.capabilities, BUILTIN_CAPABILITY_IDS.dramaXml),
    ).toBe(false);

    // Removing the mask key cleanly restores inherited `drama-xml`
    store.removeDraftCapabilityKey(BUILTIN_CAPABILITY_IDS.dramaXml);
    expect(
      Object.hasOwn(
        store.getSnapshot().activeWork.draft.capabilities ?? {},
        BUILTIN_CAPABILITY_IDS.dramaXml,
      ),
    ).toBe(false);
    expect(
      Object.hasOwn(store.getSnapshot().folded.capabilities, BUILTIN_CAPABILITY_IDS.dramaXml),
    ).toBe(true);

    // Mounting non-inherited `mechanics` & `a2ui` mounts orthogonal tools; unmounting removes key cleanly
    store.mountCapability(BUILTIN_CAPABILITY_IDS.mechanics, true);
    store.mountCapability(BUILTIN_CAPABILITY_IDS.a2ui, true);
    expect(store.getSnapshot().folded.activeToolNames).toEqual(['render_a2ui', 'resolve_mechanic']);
    store.removeDraftCapabilityKey(BUILTIN_CAPABILITY_IDS.a2ui);
    expect(
      Object.hasOwn(
        store.getSnapshot().activeWork.draft.capabilities ?? {},
        BUILTIN_CAPABILITY_IDS.a2ui,
      ),
    ).toBe(false);
  });

  it('handles pushToWorkBaseStack safely without mutating saved layers, and strips self-cycles on openLayerForEditing', () => {
    const selfCyclicRecipe: PromptLayerDef = {
      id: parseLayerId('cyclic-rec'),
      version: '1.0.0',
      title: 'Cyclic Recipe',
      kind: 'vrecipe',
      includes: [parseLayerId('cyclic-rec'), companionLayer.id],
      capabilities: { [BUILTIN_CAPABILITY_IDS.mechanics]: true },
    };

    const store = createLayerAlgebraStore();
    store.loadCatalog([loreLayer, storyLayer, tweakA, companionLayer, selfCyclicRecipe]);

    // Pushing onto a blank draft promotes it to a composite recipe and focuses `merged`
    expect(store.pushToWorkBaseStack(companionLayer.id)).toBe(true);
    expect(store.getSnapshot().activeWork.isNew).toBe(true);
    expect(store.getSnapshot().activeWork.draft.kind).toBe('vrecipe');
    expect(store.getSnapshot().baseEntryIds).toEqual([companionLayer.id]);
    expect(store.getSnapshot().focus).toEqual({ kind: 'merged' });

    // Open a saved layer -> `isNew: false`, clean RPC payload `{ entryLayerIds: [id] }`
    expect(store.openLayerForEditing(selfCyclicRecipe.id)).toBe(true);
    expect(store.getSnapshot().activeWork.isNew).toBe(false);
    expect(store.getSnapshot().activeWork.isDirty).toBe(false);
    expect(store.getSnapshot().baseEntryIds).toEqual([companionLayer.id]);
    expect(store.getSnapshot().focus).toEqual({ kind: 'self' });
    expect(store.getPreviewRpcPayload()).toEqual({ entryLayerIds: [selfCyclicRecipe.id] });

    // Pushing onto a persisted root adds `tweakA` to its base stack, focuses `merged`, and marks it dirty for auto-save
    expect(store.pushToWorkBaseStack(tweakA.id)).toBe(true);
    expect(store.getSnapshot().activeWork.isNew).toBe(false);
    expect(store.getSnapshot().activeWork.draft.id).toBe(selfCyclicRecipe.id);
    expect(store.getSnapshot().baseEntryIds).toEqual([companionLayer.id, tweakA.id]);
    expect(store.getSnapshot().dirtyLayerIds).toContain(selfCyclicRecipe.id);
    expect(store.getSnapshot().focus).toEqual({ kind: 'merged' });

    // Removing currently open saved layer from catalog switches cleanly to the next available top-level project
    expect(store.openLayerForEditing(selfCyclicRecipe.id)).toBe(true);
    store.removeCatalogLayer(selfCyclicRecipe.id);
    expect(store.getSnapshot().activeWork.isNew).toBe(false);
    expect(store.getSnapshot().activeWork.draft.id).toBe(storyLayer.id);
    expect(store.getSnapshot().focus).toEqual({ kind: 'self' });
  });

  it('derives deterministic valid LayerIds for ASCII, pure CJK, emoji, mixed titles, and deduplicates collisions', () => {
    const asciiId = deriveLayerSlugId('Midnight Noir Mix!', 'recipe');
    expect(asciiId).toBe(parseLayerId('recipe-midnight-noir-mix'));
    expect(SLUG_ID_PATTERN.test(asciiId)).toBe(true);

    const cjkA1 = deriveLayerSlugId('深夜雨夜林晚配方', 'recipe');
    const cjkA2 = deriveLayerSlugId('深夜雨夜林晚配方', 'recipe');
    const cjkB = deriveLayerSlugId('晨间咖啡林晚配方', 'recipe');
    expect(cjkA1).toBe(cjkA2);
    expect(cjkA1).not.toBe(cjkB);
    expect(SLUG_ID_PATTERN.test(cjkA1)).toBe(true);
    expect(cjkA1.startsWith('recipe-')).toBe(true);

    const emojiId = deriveLayerSlugId('🌧️☕✨', 'tweak');
    expect(SLUG_ID_PATTERN.test(emojiId)).toBe(true);
    expect(emojiId.startsWith('tweak-')).toBe(true);

    const mixedId = deriveLayerSlugId('林晚 Noir v2', 'recipe');
    expect(SLUG_ID_PATTERN.test(mixedId)).toBe(true);
    expect(mixedId).toContain('noir-v2');

    const dedup = deriveLayerSlugId('Midnight Noir Mix', 'recipe', [
      'recipe-midnight-noir-mix',
      'recipe-midnight-noir-mix-2',
    ]);
    expect(dedup).toBe(parseLayerId('recipe-midnight-noir-mix-3'));

    const longId = deriveLayerSlugId('a'.repeat(120), 'recipe', [`recipe-${'a'.repeat(57)}`]);
    expect(longId.length).toBeLessThanOrEqual(64);
    expect(SLUG_ID_PATTERN.test(longId)).toBe(true);
    expect(longId.endsWith('-2')).toBe(true);
  });

  it('extracts concrete cross-layer overrides across all 4 primitives, returns empty for disjoint stacks, and builds collapsible DAG trees with cycle guards', () => {
    const baseLayer: PromptLayerDef = {
      id: parseLayerId('world-base'),
      version: '1.0.0',
      title: 'World Base',
      kind: 'vlayer',
      sections: {
        'world:tone': { order: 10, title: 'World Tone', content: 'Foggy coast.' },
        'world:rules': { order: 20, title: 'Curfew Rules', content: 'Stay indoors after dusk.' },
      },
      triggers: {
        'lore:bell': { anchors: ['bell'], content: 'The bell rings thrice.' },
      },
      state: {
        fieldsPatch: {
          trust: { kind: 'integer', min: 0, max: 100 },
          secretCode: { kind: 'string', visibility: 'secret' },
        },
        initialStateMerge: { trust: 10, secretCode: 'HIDDEN' },
      },
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.dramaXml]: true,
        [BUILTIN_CAPABILITY_IDS.mechanics]: true,
        [BUILTIN_CAPABILITY_IDS.cast]: {
          actors: {
            [parseCharacterId('seraphina')]: {
              id: parseCharacterId('seraphina'),
              name: 'Seraphina',
              presentation: { accentHue: 150 },
            },
          },
        },
      },
    };

    const disjointLayer: PromptLayerDef = {
      id: parseLayerId('disjoint-ally'),
      version: '1.0.0',
      title: 'Disjoint Ally',
      kind: 'vlayer',
      sections: {
        'persona:ally': { order: 30, title: 'Ally', content: 'Quiet lookout on the ridge.' },
      },
    };

    const patchRecipe: PromptLayerDef = {
      id: parseLayerId('noir-recipe'),
      version: '1.0.0',
      title: 'Noir Recipe',
      kind: 'vrecipe',
      includes: [baseLayer.id],
      sections: {
        'world:tone': { mode: 'append', content: 'Neon rain reflects on brass.' },
        'world:rules': null,
      },
      triggers: {
        'lore:bell': { cue: 'Midnight harbor chime' },
      },
      state: {
        initialStateMerge: { trust: 25 },
      },
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.mechanics]: false,
        [BUILTIN_CAPABILITY_IDS.cast]: {
          playerPersona: { name: 'Valen' },
        },
      },
    };

    const wrapperRecipe: PromptLayerDef = {
      id: parseLayerId('grand-campaign'),
      version: '1.0.0',
      title: 'Grand Campaign',
      kind: 'vrecipe',
      includes: [patchRecipe.id],
    };

    expect(matchesKindAndFolderAndTags(patchRecipe, { kind: 'all' })).toBe(true);
    expect(matchesKindAndFolderAndTags(patchRecipe, { kind: 'vrecipe' })).toBe(true);
    expect(matchesKindAndFolderAndTags(patchRecipe, { kind: 'vlayer' })).toBe(false);

    const disjointFolded = foldLayerStack([baseLayer, disjointLayer]);
    expect(extractCrossLayerOverrides(disjointFolded, [baseLayer, disjointLayer])).toEqual([]);

    const catalog = [baseLayer, patchRecipe, wrapperRecipe];
    const folded = foldLayerStack(catalog);
    const overrides = extractCrossLayerOverrides(folded, catalog);
    expect(overrides).toEqual([
      {
        primitive: 'sections',
        key: 'world:tone',
        itemTitle: 'World Tone',
        originLayerId: baseLayer.id,
        originLayerTitle: 'World Base',
        winningLayerId: patchRecipe.id,
        winningLayerTitle: 'Noir Recipe',
        action: 'append',
        active: true,
        stepCount: 2,
        isSelfWinner: false,
      },
      {
        primitive: 'sections',
        key: 'world:rules',
        itemTitle: 'Curfew Rules',
        originLayerId: baseLayer.id,
        originLayerTitle: 'World Base',
        winningLayerId: patchRecipe.id,
        winningLayerTitle: 'Noir Recipe',
        action: 'remove',
        active: false,
        stepCount: 2,
        isSelfWinner: false,
      },
      {
        primitive: 'triggers',
        key: 'lore:bell',
        originLayerId: baseLayer.id,
        originLayerTitle: 'World Base',
        winningLayerId: patchRecipe.id,
        winningLayerTitle: 'Noir Recipe',
        action: 'patch',
        active: true,
        stepCount: 2,
        isSelfWinner: false,
      },
      {
        primitive: 'state',
        key: 'trust',
        originLayerId: baseLayer.id,
        originLayerTitle: 'World Base',
        winningLayerId: patchRecipe.id,
        winningLayerTitle: 'Noir Recipe',
        action: 'patch',
        active: true,
        stepCount: 2,
        isSelfWinner: false,
      },
      {
        primitive: 'capabilities',
        key: BUILTIN_CAPABILITY_IDS.mechanics,
        originLayerId: baseLayer.id,
        originLayerTitle: 'World Base',
        winningLayerId: patchRecipe.id,
        winningLayerTitle: 'Noir Recipe',
        action: 'remove',
        active: false,
        stepCount: 2,
        isSelfWinner: false,
      },
      {
        primitive: 'capabilities',
        key: BUILTIN_CAPABILITY_IDS.cast,
        originLayerId: baseLayer.id,
        originLayerTitle: 'World Base',
        winningLayerId: patchRecipe.id,
        winningLayerTitle: 'Noir Recipe',
        action: 'patch',
        active: true,
        stepCount: 2,
        isSelfWinner: false,
      },
    ]);

    const byId = new Map<PromptLayerDef['id'], PromptLayerDef>([
      [baseLayer.id, baseLayer],
      [patchRecipe.id, patchRecipe],
      [wrapperRecipe.id, wrapperRecipe],
    ]);
    const tree = buildCollapsibleStackTree([wrapperRecipe.id], byId, [
      baseLayer,
      patchRecipe,
      wrapperRecipe,
    ]);
    expect(tree).toHaveLength(1);
    expect(tree[0]?.layerId).toBe(wrapperRecipe.id);
    expect(tree[0]?.children[0]?.layerId).toBe(patchRecipe.id);
    expect(tree[0]?.children[0]?.children[0]?.layerId).toBe(baseLayer.id);
    if (tree[0] !== undefined) {
      expect(countDistinctDescendantLayers(tree[0])).toBe(2);
    }

    expect(wouldCreateIncludeCycle(baseLayer.id, wrapperRecipe.id, byId)).toBe(true);
    expect(wouldCreateIncludeCycle(baseLayer.id, baseLayer.id, byId)).toBe(true);
    expect(wouldCreateIncludeCycle(wrapperRecipe.id, baseLayer.id, byId)).toBe(false);

    // Store tracks crossLayerOverrides and attributes suppressions directly to `activeWork.draft.id` (`isSelfWinner: true`)
    const store = createLayerAlgebraStore();
    store.loadCatalog(catalog, [wrapperRecipe.id]);
    expect(store.getSnapshot().crossLayerOverrides).toHaveLength(6);

    const selfId = store.getSnapshot().activeWork.draft.id;
    store.suppressSection('world:tone');
    const selfOverride = store
      .getSnapshot()
      .crossLayerOverrides.find((item) => item.key === 'world:tone');
    expect(selfOverride).toMatchObject({
      primitive: 'sections',
      winningLayerId: selfId,
      action: 'remove',
      active: false,
      isSelfWinner: true,
    });

    const publicState = filterPublicWorldState(
      store.getSnapshot().folded.initialWorldState,
      store.getSnapshot().folded.stateContract,
    );
    expect(publicState).toEqual({ trust: 25 });
  });

  it('authors a brand-new work from scratch across all 4 primitives + base stack + dynamic cast/openings/multi-actor capability configs', () => {
    const store = createLayerAlgebraStore();
    store.loadCatalog([loreLayer, storyLayer]);

    store.startCreateNewLayer();
    expect(store.getSnapshot().focus).toEqual({ kind: 'self' });
    expect(store.getSnapshot().activeWork.isNew).toBe(true);

    store.updateDraftMeta({
      title: '星海茶馆',
      kind: 'vrecipe',
      folder: 'scifi/teahouse',
      tags: ['cozy', 'orbital'],
      summary: 'A quiet orbital teahouse.',
    });
    const derivedId = store.getSnapshot().activeWork.draft.id;
    expect(derivedId.startsWith('project-')).toBe(true);
    expect(store.getSnapshot().activeWork.draft.folder).toBe('scifi/teahouse');
    expect(store.getSnapshot().activeWork.draft.tags).toEqual(['cozy', 'orbital']);

    // 1. Sections (+ Tier 0 dynamic macro gate + null cutout mask)
    expect(store.upsertDraftSection('bad:clock', { content: 'Now {{time}}' })).toBe(false);
    expect(store.getSnapshot().gateRejection?.kind).toBe('has-dynamic-macro');
    expect(
      store.upsertDraftSection('scene:premise', {
        order: 100,
        title: 'Premise',
        mode: 'replace',
        content: 'Warm jasmine steam drifts past the viewport.',
      }),
    ).toBe(true);
    store.maskDraftSection('world:tone');
    expect(store.getSnapshot().activeWork.draft.sections?.['world:tone']).toBeNull();

    // 2. Triggers
    store.upsertDraftTrigger('mem-starlight', {
      channel: 'lore',
      anchors: ['starlight', 'tea'],
      cue: 'Memories of orbital tea service',
      lifecycle: { stickyTurns: 2, cooldownTurns: 1 },
      content: 'The brass kettle was forged on Ceres.',
    });

    // 3. State -> emergently activates `commit_turn_effects`
    expect(store.getSnapshot().folded.activeToolNames).toEqual([]);
    store.upsertDraftStateField('warmth', {
      kind: 'integer',
      visibility: 'public',
      min: 0,
      max: 100,
      description: 'Teahouse warmth',
    });
    store.setDraftInitialStateMerge({ warmth: 75 });
    expect(store.getSnapshot().folded.activeToolNames).toEqual(['commit_turn_effects']);

    // 4. Base stack (cycle-safe) & Dynamic Capabilities (cast, openings, multi-actor)
    expect(store.addBaseLayer(loreLayer.id)).toBe(true);
    store.mountCapability(BUILTIN_CAPABILITY_IDS.cast, { actors: {} });
    const ariaId = parseCharacterId('aria');
    let castCfg = upsertCastActorInConfig(
      store.getSnapshot().activeWork.draft.capabilities?.[BUILTIN_CAPABILITY_IDS.cast],
      {
        id: ariaId,
        name: 'Aria',
        aliases: ['Host'],
        presentation: { accentHue: 185 },
      },
    );
    castCfg = setCastPlayerPersonaInConfig(castCfg, {
      name: 'Traveler',
      description: 'Weary pilot seeking tea',
    });
    store.setDraftCapabilityConfig(BUILTIN_CAPABILITY_IDS.cast, castCfg);

    store.mountCapability(BUILTIN_CAPABILITY_IDS.openings, { items: {} });
    const openingsCfg = upsertOpeningInConfig(
      store.getSnapshot().activeWork.draft.capabilities?.[BUILTIN_CAPABILITY_IDS.openings],
      {
        id: 'open-arrival',
        order: 10,
        title: 'Docking at Dusk',
        segments: [
          { kind: 'narration', id: 's1', markdown: 'The airlock sighs open.', closed: true },
        ],
      },
    );
    store.setDraftCapabilityConfig(BUILTIN_CAPABILITY_IDS.openings, openingsCfg);

    store.mountCapability(
      BUILTIN_CAPABILITY_IDS.multiActor,
      buildMultiActorCapabilityConfig(undefined, 3),
    );

    const draft = store.getSnapshot().activeWork.draft;
    expect(promptLayerDefSchema.safeParse(draft).success).toBe(true);
    expect(readCastCapability(draft.capabilities).actors[ariaId]?.name).toBe('Aria');
    expect(readCastCapability(draft.capabilities).playerPersona?.name).toBe('Traveler');
    expect(readOpeningsCapability(draft.capabilities)).toHaveLength(1);
    expect(readMultiActorMaxTurns(draft.capabilities?.[BUILTIN_CAPABILITY_IDS.multiActor])).toBe(3);

    // Preview & Launch RPC payloads pass base entryLayerIds + stripped draftTopLayer
    const rpcPayload = store.getPreviewRpcPayload();
    expect(rpcPayload.entryLayerIds).toEqual([loreLayer.id]);
    expect(rpcPayload.draftTopLayer?.id).toBe(draft.id);
    expect(rpcPayload.draftTopLayer?.includes).toBeUndefined();

    // Applying saved work marks it clean and switches RPC payload to `[saved.id]`
    store.applySavedWork(draft);
    expect(store.getSnapshot().activeWork.isNew).toBe(false);
    expect(store.getSnapshot().activeWork.isDirty).toBe(false);
    expect(store.getPreviewRpcPayload()).toEqual({ entryLayerIds: [draft.id] });
  });

  it('computes recursive Git-style tree diffs: leaf replacement, nested recursion, added sibling subtrees, null-deleted ghosts, capability diffs, and section/trigger text diffs', () => {
    const rulesLayer: PromptLayerDef = {
      id: parseLayerId('dnd-5e-srd-rules'),
      version: '1.0.0',
      title: 'D&D 5e 核心规则',
      kind: 'vlayer',
      state: {
        fieldsPatch: {
          pc: {
            kind: 'object',
            visibility: 'public',
            properties: {
              name: { kind: 'string', description: '冒险者姓名' },
              hp: { kind: 'integer', min: 0, maxRef: 'maxHp', description: '当前生命值' },
              maxHp: { kind: 'integer', min: 1, max: 300 },
              abilities: {
                kind: 'object',
                properties: {
                  str: { kind: 'integer', min: 1, max: 30 },
                  dex: { kind: 'integer', min: 1, max: 30 },
                },
              },
            },
          },
          secrets: {
            kind: 'object',
            visibility: 'secret',
            properties: {
              vaultCode: { kind: 'string', visibility: 'secret' },
            },
          },
          legacyFlag: { kind: 'boolean' },
        },
        initialStateMerge: {
          pc: {
            name: '无名旅人',
            hp: 12,
            maxHp: 12,
            abilities: { str: 10, dex: 10 },
            inventory: ['火把 ×2', '麻绳 (50尺)'],
          },
          secrets: {
            vaultCode: 'ASTRAL-7',
          },
          legacyFlag: true,
        },
      },
      sections: {
        'rules:core': { order: 10, title: '核心裁决', content: 'Line A\nLine B\nLine C' },
        'rules:obsolete': { order: 20, title: '旧版条目', content: 'Deprecated rule text.' },
      },
      triggers: {
        'rule:combat': {
          order: 10,
          channel: 'rule',
          guard: 'state.combat.active == true',
          anchors: ['攻击', 'attack'],
          cue: '战斗回合',
          content: 'Roll attack first.',
        },
        'rule:legacy': {
          order: 20,
          channel: 'lore',
          anchors: ['old'],
          content: 'Old lore content.',
        },
      },
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.mechanics]: true,
        [BUILTIN_CAPABILITY_IDS.cast]: {
          actors: {
            [parseCharacterId('seraphina')]: {
              id: parseCharacterId('seraphina'),
              name: '塞拉芬娜',
              presentation: { accentHue: 152 },
            },
          },
        },
      },
    };

    const paladinLayer: PromptLayerDef = {
      id: parseLayerId('dnd-pc-valen-paladin'),
      version: '1.0.0',
      title: '瓦伦 · 晨曦圣武士 (Lv.3)',
      kind: 'vlayer',
      state: {
        initialStateMerge: {
          pc: {
            name: '瓦伦',
            hp: 28,
            maxHp: 28,
            abilities: { str: 16, dex: 10 },
            inventory: ['长剑 (1d8+3 挥砍)', '晨曦纹章盾 (+2 AC)'],
            oath: { title: '晨曦之誓', tenet: '庇护弱者' },
          },
          legacyFlag: null,
        },
      },
      sections: {
        'rules:core': { order: 10, mode: 'replace', content: 'Line A\nLine B (revised)\nLine C' },
        'rules:obsolete': null,
      },
      triggers: {
        'rule:combat': {
          guard: 'state.combat.active == true && state.pc.hp > 0',
          anchors: ['攻击', '至圣斩'],
          content: 'Roll attack first, then smite if desired.',
        },
        'rule:legacy': null,
      },
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.mechanics]: false,
        [BUILTIN_CAPABILITY_IDS.cast]: {
          playerPersona: {
            name: '瓦伦 · 晨曦圣武士 (Lv.3)',
          },
        },
      },
    };

    const folded = foldLayerStack([rulesLayer, paladinLayer]);
    const stateDiff = computeStateTreeDiff([rulesLayer, paladinLayer], folded.stateContract);

    const pcNode = stateDiff.roots.find((n) => n.key === 'pc');
    expect(pcNode?.status).toBe('modified-branch');
    expect(pcNode?.counts.replaced).toBe(5);
    expect(pcNode?.counts.added).toBe(1);
    expect(pcNode?.counts.unchanged).toBe(1);

    const nameNode = pcNode?.children.find((n) => n.key === 'name');
    expect(nameNode).toMatchObject({
      path: 'pc.name',
      status: 'replaced',
      previousValue: '无名旅人',
      previousLayerTitle: 'D&D 5e 核心规则',
      currentValue: '瓦伦',
      winningLayerTitle: '瓦伦 · 晨曦圣武士 (Lv.3)',
    });
    expect(nameNode?.fieldSchema?.kind).toBe('string');

    const abilitiesNode = pcNode?.children.find((n) => n.key === 'abilities');
    expect(abilitiesNode?.status).toBe('modified-branch');
    const strNode = abilitiesNode?.children.find((n) => n.key === 'str');
    const dexNode = abilitiesNode?.children.find((n) => n.key === 'dex');
    expect(strNode).toMatchObject({
      path: 'pc.abilities.str',
      status: 'replaced',
      previousValue: 10,
      currentValue: 16,
    });
    expect(dexNode).toMatchObject({
      path: 'pc.abilities.dex',
      status: 'unchanged',
      currentValue: 10,
      originLayerTitle: 'D&D 5e 核心规则',
    });

    const oathNode = pcNode?.children.find((n) => n.key === 'oath');
    expect(oathNode).toMatchObject({
      path: 'pc.oath',
      status: 'added',
      winningLayerTitle: '瓦伦 · 晨曦圣武士 (Lv.3)',
    });
    expect(oathNode?.children.map((c) => c.key)).toEqual(['title', 'tenet']);

    const legacyNode = stateDiff.roots.find((n) => n.key === 'legacyFlag');
    expect(legacyNode).toMatchObject({
      path: 'legacyFlag',
      status: 'removed',
      previousValue: true,
      previousLayerTitle: 'D&D 5e 核心规则',
      removedByLayerTitle: '瓦伦 · 晨曦圣武士 (Lv.3)',
    });
    expect(legacyNode?.currentValue).toBeUndefined();

    const ghostObjDiff = computeStackTreeDiff([
      {
        layerId: rulesLayer.id,
        layerTitle: rulesLayer.title,
        patch: { dungeon: { trap: { dc: 14, damage: '2d6' }, torch: true } },
      },
      {
        layerId: paladinLayer.id,
        layerTitle: paladinLayer.title,
        patch: { dungeon: { trap: null } },
      },
    ]);
    const dungeonBranch = ghostObjDiff.roots.find((n) => n.key === 'dungeon');
    expect(dungeonBranch?.status).toBe('modified-branch');
    const removedTrap = dungeonBranch?.children.find((n) => n.key === 'trap');
    expect(removedTrap).toMatchObject({
      path: 'dungeon.trap',
      status: 'removed',
      previousValue: { dc: 14, damage: '2d6' },
      previousLayerTitle: 'D&D 5e 核心规则',
      removedByLayerTitle: '瓦伦 · 晨曦圣武士 (Lv.3)',
    });
    expect(removedTrap?.children.map((c) => c.key)).toEqual(['dc', 'damage']);

    const secretsNode = stateDiff.roots.find((n) => n.key === 'secrets');
    expect(secretsNode?.isSecret).toBe(true);
    expect(secretsNode?.children[0]?.isSecret).toBe(true);

    const singleLayerDiff = computeSingleLayerStateTreeDiff(
      [rulesLayer],
      paladinLayer,
      folded.stateContract,
    );
    expect(singleLayerDiff.roots.find((n) => n.key === 'pc')?.status).toBe('modified-branch');
    expect(singleLayerDiff.roots.find((n) => n.key === 'secrets')?.status).toBe('unchanged');

    const capDiffs = computeCapabilityDiffs([rulesLayer, paladinLayer]);
    const castCap = capDiffs.find((c) => c.capabilityId === BUILTIN_CAPABILITY_IDS.cast);
    expect(castCap?.status).toBe('modified-branch');
    const personaNode = castCap?.configTreeDiff?.roots.find((n) => n.key === 'playerPersona');
    expect(personaNode).toMatchObject({
      path: 'playerPersona',
      status: 'added',
      winningLayerTitle: '瓦伦 · 晨曦圣武士 (Lv.3)',
    });

    const mechCap = capDiffs.find((c) => c.capabilityId === BUILTIN_CAPABILITY_IDS.mechanics);
    expect(mechCap).toMatchObject({
      status: 'removed',
      active: false,
      previousLayerTitle: 'D&D 5e 核心规则',
      removedByLayerTitle: '瓦伦 · 晨曦圣武士 (Lv.3)',
    });

    const secDiffs = computeSectionDiffs([rulesLayer, paladinLayer]);
    expect(secDiffs['rules:core']?.status).toBe('modified');
    expect(secDiffs['rules:core']?.lineDiff).toEqual([
      { kind: 'context', text: 'Line A' },
      { kind: 'removed', text: 'Line B' },
      { kind: 'added', text: 'Line B (revised)' },
      { kind: 'context', text: 'Line C' },
    ]);
    expect(secDiffs['rules:obsolete']).toMatchObject({
      status: 'removed',
      removedByLayerTitle: '瓦伦 · 晨曦圣武士 (Lv.3)',
      previousLayerTitle: 'D&D 5e 核心规则',
    });
    expect(secDiffs['rules:obsolete']?.previous?.content).toBe('Deprecated rule text.');

    const trigDiffs = computeTriggerDiffs([rulesLayer, paladinLayer]);
    expect(trigDiffs['rule:combat']?.status).toBe('modified');
    expect(trigDiffs['rule:combat']?.fieldDiffs.map((f) => f.field)).toEqual(['guard', 'anchors']);
    expect(trigDiffs['rule:combat']?.contentChanged).toBe(true);
    expect(trigDiffs['rule:legacy']).toMatchObject({
      status: 'removed',
      removedByLayerTitle: '瓦伦 · 晨曦圣武士 (Lv.3)',
    });
    expect(trigDiffs['rule:legacy']?.previous?.content).toBe('Old lore content.');

    expect(computeLineDiff('alpha\nbeta', 'alpha\ngamma')).toEqual([
      { kind: 'context', text: 'alpha' },
      { kind: 'removed', text: 'beta' },
      { kind: 'added', text: 'gamma' },
    ]);

    const store = createLayerAlgebraStore();
    store.loadCatalog([rulesLayer, paladinLayer], [rulesLayer.id, paladinLayer.id]);
    const pcOverride = store
      .getSnapshot()
      .crossLayerOverrides.find((item) => item.primitive === 'state' && item.key === 'pc');
    expect(pcOverride?.diffSummary).toMatchObject({
      added: 1,
      replaced: 5,
      removed: 0,
    });
    expect(pcOverride?.diffSummary?.samplePaths).toEqual(['name', 'hp', 'maxHp']);

    const castOverride = store
      .getSnapshot()
      .crossLayerOverrides.find(
        (item) => item.primitive === 'capabilities' && item.key === BUILTIN_CAPABILITY_IDS.cast,
      );
    expect(castOverride?.diffSummary).toEqual({
      added: 1,
      replaced: 0,
      removed: 0,
      samplePaths: ['playerPersona'],
      totalPaths: 1,
    });
  });

  it('reorders base stack layers to any target index via reorderBaseLayer and translates visual top/bottom drag drops accurately', () => {
    const store = createLayerAlgebraStore();
    store.loadCatalog(
      [loreLayer, storyLayer, tweakA, tweakB, companionLayer],
      [storyLayer.id, tweakA.id, tweakB.id],
    );

    expect(store.getSnapshot().baseEntryIds).toEqual([storyLayer.id, tweakA.id, tweakB.id]);
    expect(store.getSnapshot().folded.sections[0]?.content).toBe('Hardboiled midnight noir.');

    // Move tweakB (top, index 2) to bottom (index 0) -> tweakA becomes highest base winner
    store.reorderBaseLayer(tweakB.id, 0);
    expect(store.getSnapshot().baseEntryIds).toEqual([tweakB.id, storyLayer.id, tweakA.id]);
    expect(store.getSnapshot().folded.sections[0]?.content).toBe('Warm nostalgic harbor dusk.');

    // Move tweakB back to top via out-of-bounds high target index (clamped to 2)
    store.reorderBaseLayer(tweakB.id, 99);
    expect(store.getSnapshot().baseEntryIds).toEqual([storyLayer.id, tweakA.id, tweakB.id]);
    expect(store.getSnapshot().folded.sections[0]?.content).toBe('Hardboiled midnight noir.');

    // Move storyLayer (index 0) to middle (index 1)
    store.reorderBaseLayer(storyLayer.id, 1);
    expect(store.getSnapshot().baseEntryIds).toEqual([tweakA.id, storyLayer.id, tweakB.id]);

    // No-op on same index or unknown layer ID
    const revBefore = store.getSnapshot().revision;
    store.reorderBaseLayer(storyLayer.id, 1);
    store.reorderBaseLayer(parseLayerId('non-existent'), 0);
    expect(store.getSnapshot().revision).toBe(revBefore);

    // Visual top-to-bottom drop index math for baseEntryIds = [A(0), B(1), C(2)] (visual: C, B, A)
    const stack = [storyLayer.id, tweakA.id, tweakB.id] as const;
    expect(computeStackDropTargetIndex(stack, storyLayer.id, tweakB.id, 'top')).toBe(2);
    expect(computeStackDropTargetIndex(stack, storyLayer.id, tweakB.id, 'bottom')).toBe(1);
    expect(computeStackDropTargetIndex(stack, tweakB.id, storyLayer.id, 'bottom')).toBe(0);
    expect(computeStackDropTargetIndex(stack, tweakB.id, storyLayer.id, 'top')).toBe(1);
    expect(computeStackDropTargetIndex(stack, tweakB.id, tweakA.id, 'top')).toBeNull();
    expect(computeStackDropTargetIndex(stack, tweakA.id, tweakB.id, 'bottom')).toBeNull();
  });

  it('builds nested folder trees, aggregates #tags, plans subtree renames, and authors Tier-1 sandbox primitives on LayerAlgebraWorkbenchStore', () => {
    const rootLayer: PromptLayerDef = {
      id: parseLayerId('root-note'),
      version: '1.0.0',
      title: 'Root Note',
      kind: 'vlayer',
      tags: ['harbor'],
    };
    const catalog = [loreLayer, storyLayer, tweakA, tweakB, companionLayer, rootLayer];
    const tree = buildFolderTree(catalog, ['empty-folder/sub']);

    expect(tree.allCount).toBe(6);
    expect(tree.rootCount).toBe(1);
    expect(tree.allFolderPaths).toEqual([
      'companions',
      'empty-folder',
      'empty-folder/sub',
      'mistport',
      'mistport/world',
      'tweaks',
    ]);
    const mistportNode = tree.roots.find((n) => n.path === 'mistport');
    expect(mistportNode?.directCount).toBe(1);
    expect(mistportNode?.totalCount).toBe(2);
    expect(mistportNode?.children[0]?.path).toBe('mistport/world');

    const tags = collectCatalogTags(catalog);
    expect(tags[0]).toEqual({ tag: 'harbor', count: 3 });

    expect(
      matchesKindAndFolderAndTags(loreLayer, {
        kind: 'vlayer',
        folder: { kind: 'folder', path: 'mistport' },
        tags: ['harbor', 'mystery'],
        searchQuery: 'mistport',
      }),
    ).toBe(true);
    expect(
      matchesKindAndFolderAndTags(loreLayer, {
        folder: { kind: 'root' },
      }),
    ).toBe(false);
    expect(resolveLayerKind(storyLayer)).toBe('vrecipe');
    expect(resolveLayerKind(loreLayer)).toBe('vlayer');

    const renamePlan = planFolderSubtreeRename(catalog, 'mistport', 'harbor-pack');
    expect(renamePlan).toEqual([
      { targetFolder: 'harbor-pack', layerIds: [storyLayer.id] },
      { targetFolder: 'harbor-pack/world', layerIds: [loreLayer.id] },
    ]);

    // Store Tier-1 Sandbox authoring, Explorer folder pre-fill & promoteToRecipe
    const store = createLayerAlgebraStore();
    store.startCreateNewLayer({ folder: 'mistport/characters' });
    expect(store.getSnapshot().activeWork.draft.folder).toBe('mistport/characters');
    expect(store.getSnapshot().activeWork.draft.kind).toBe('vlayer');
    store.promoteToRecipe();
    expect(store.getSnapshot().activeWork.draft.kind).toBe('vrecipe');
    store.mountCapability(BUILTIN_CAPABILITY_IDS.openings, { items: {} });
    expect(
      Object.hasOwn(
        store.getSnapshot().activeWork.draft.capabilities ?? {},
        BUILTIN_CAPABILITY_IDS.openings,
      ),
    ).toBe(true);

    store.upsertDraftScript('roll_check', {
      id: 'roll_check',
      description: 'Roll 1d20 check',
      code: "return { total: ctx.dice.roll('1d20').total };",
    });
    store.upsertDraftTable('loot', { common: ['Lantern', 'Rope'] });
    store.setDraftSandboxUi({ title: 'Compass', heightPx: 220, html: '<div>HUD</div>' });
    store.setDraftPermissions({ storage: true, net: ['api.example.com'] });
    store.setDraftRemoteInput(loreLayer.id, { url: 'https://example.com/lore.vlayer' });

    const snap = store.getSnapshot();
    expect(snap.folded.activeToolNames).toContain('resolve_mechanic');
    expect(snap.folded.scripts['roll_check']?.id).toBe('roll_check');
    expect(snap.folded.tables['loot']).toEqual({ common: ['Lantern', 'Rope'] });
    expect(snap.folded.sandboxUi?.title).toBe('Compass');
    expect(snap.folded.permissions).toEqual({ storage: true, net: ['api.example.com'] });
    expect(snap.activeWork.draft.remoteInputs?.[loreLayer.id]?.url).toBe(
      'https://example.com/lore.vlayer',
    );
    expect(hasOwnLayerPatches(snap.activeWork.draft)).toBe(true);

    store.removeDraftScriptKey('roll_check');
    store.removeDraftTableKey('loot');
    store.setDraftSandboxUi(undefined);
    store.setDraftPermissions(undefined);
    store.setDraftRemoteInput(loreLayer.id, undefined);
    expect(store.getSnapshot().folded.scripts).toEqual({});
    expect(store.getSnapshot().folded.tables).toEqual({});
    expect(store.getSnapshot().folded.sandboxUi).toBeUndefined();
    expect(store.getSnapshot().folded.permissions).toBeUndefined();
  });

  it('edits owned Project-Local Layers in-place with lower-layer diffs, preserves dirty edits across server syncs, and tracks race-free auto-save versions', () => {
    const projectId = parseLayerId('proj-clockwork');
    const localLayerId = parseLayerId('local-clockwork-tweak');

    const sharedBase: PromptLayerDef = {
      id: parseLayerId('shared-world-core'),
      version: '1.0.0',
      title: 'Shared World Core',
      kind: 'vlayer',
      sections: {
        'world:tone': { order: 100, title: 'Tone', content: 'Quiet brass gears.' },
      },
    };

    const localLayer: PromptLayerDef = normalizePromptLayer({
      id: localLayerId,
      version: '1.0.0',
      title: 'Project Tone Layer',
      kind: 'vlayer',
      ownerProjectId: projectId,
      folder: 'should-be-stripped',
      sections: {
        'world:tone': { mode: 'append', content: 'Steam hisses at midnight.' },
      },
    });
    expect(isProjectLocalLayer(localLayer, projectId)).toBe(true);
    expect(localLayer.ownerProjectId).toBe(projectId);
    expect(localLayer.kind).toBe('vlayer');
    expect(localLayer.folder).toBeUndefined();

    const projectRoot: PromptLayerDef = {
      id: projectId,
      version: '1.0.0',
      title: 'Clockwork Chronicles',
      kind: 'vrecipe',
      includes: [sharedBase.id, localLayer.id],
    };

    const store = createLayerAlgebraStore();
    store.loadCatalog([sharedBase, localLayer, projectRoot]);
    expect(store.openLayerForEditing(projectId)).toBe(true);

    // Selecting an external base enters read-only `base` focus; selecting an owned local layer enters `local-layer` focus
    store.selectStackLayer(sharedBase.id);
    expect(store.getSnapshot().focus).toEqual({ kind: 'base', layerId: sharedBase.id });
    // Content edits are blocked while focused on read-only external dependency
    store.upsertDraftSection('forbidden:edit', { content: 'Should be ignored' });
    expect(store.getSnapshot().dirtyLayerIds).toEqual([]);

    store.selectStackLayer(localLayer.id);
    expect(store.getSnapshot().focus).toEqual({ kind: 'local-layer', layerId: localLayer.id });
    expect(store.getSnapshot().focusedLocalLayer?.inheritedFolded.sections[0]?.content).toBe(
      'Quiet brass gears.',
    );
    expect(store.getSnapshot().focusedLocalLayer?.sectionDiffs['world:tone']?.status).toBe(
      'modified',
    );

    // Editing in-place mutates ONLY the project-local layer, preserves `ownerProjectId`, and marks it dirty
    store.updateDraftMeta({ title: 'Clockwork Local Override' });
    store.upsertDraftSection('local:note', { content: 'Copper lanterns glow.' });
    const afterEdit = store.getSnapshot();
    expect(afterEdit.dirtyLayerIds).toEqual([localLayerId]);
    expect(afterEdit.focusedLocalLayer?.layer.title).toBe('Clockwork Local Override');
    expect(afterEdit.focusedLocalLayer?.layer.ownerProjectId).toBe(projectId);
    expect(afterEdit.folded.sections.map((s) => s.id)).toContain('local:note');

    // Capture save batch v1, then simulate a newer edit v2 arriving BEFORE saveBatch(v1) resolves
    const batchV1 = store.getDirtyLayersForSave('Untitled');
    expect(batchV1.layers).toHaveLength(1);
    expect(batchV1.layers[0]?.id).toBe(localLayerId);

    store.upsertDraftSection('local:note', { content: 'Copper lanterns glow brightly.' });
    // Stale server catalog sync MUST NOT clobber dirty in-memory edits
    store.loadCatalog([sharedBase, localLayer, projectRoot]);
    expect(store.getSnapshot().focusedLocalLayer?.layer.sections?.['local:note']?.content).toBe(
      'Copper lanterns glow brightly.',
    );

    // Marking v1 saved leaves `localLayerId` dirty because v2 has a newer version!
    store.markLayersSaved(batchV1.layers, batchV1.versions);
    expect(store.getSnapshot().dirtyLayerIds).toEqual([localLayerId]);

    // Flushing v2 clears `dirtyLayerIds` cleanly and sets status to `saved`
    const batchV2 = store.getDirtyLayersForSave('Untitled');
    store.markLayersSaved(batchV2.layers, batchV2.versions);
    expect(store.getSnapshot().dirtyLayerIds).toEqual([]);
    expect(store.getSnapshot().autoSaveStatus).toBe('saved');
    expect(store.getLaunchRpcPayload()).toEqual({ entryLayerIds: [projectId] });

    // Workspace persistence safely handles absent storage / roundtrip
    clearPersistedWorkspace();
    writePersistedWorkspace({
      activeRootId: projectId,
      focus: { kind: 'local-layer', layerId: localLayerId },
      activeTab: 'triggers',
      explorerOpen: false,
    });
    // In Node environment without window.localStorage, readPersistedWorkspace returns undefined cleanly without throwing
    const persisted = readPersistedWorkspace();
    if (persisted !== undefined) {
      expect(persisted.activeRootId).toBe(projectId);
      expect(persisted.focus).toEqual({ kind: 'local-layer', layerId: localLayerId });
      expect(persisted.activeTab).toBe('triggers');
      expect(persisted.explorerOpen).toBe(false);
    }
    clearPersistedWorkspace();
  });

  afterEach(() => {
    cleanup();
    clearPersistedWorkspace();
  });

  it('computes top-to-bottom list drop indices, preserves sectionOrder normalization, reorders draft sections/triggers in-place, and emits semantic slot/anchor diffs without numeric order', () => {
    const ids = ['alpha', 'beta', 'gamma'] as const;
    expect(computeListDropTargetIndex(ids, 'alpha', 'gamma', 'top')).toBe(1);
    expect(computeListDropTargetIndex(ids, 'alpha', 'gamma', 'bottom')).toBe(2);
    expect(computeListDropTargetIndex(ids, 'gamma', 'alpha', 'top')).toBe(0);
    expect(computeListDropTargetIndex(ids, 'gamma', 'alpha', 'bottom')).toBe(1);
    expect(computeListDropTargetIndex(ids, 'alpha', 'beta', 'top')).toBeNull();
    expect(computeListDropTargetIndex(ids, 'gamma', 'beta', 'bottom')).toBeNull();
    expect(computeListDropTargetIndex(ids, 'alpha', 'alpha', 'top')).toBeNull();
    expect(computeListDropTargetIndex(ids, 'missing', 'beta', 'bottom')).toBeNull();
    expect(computeListDropTargetIndex(['only'], 'only', 'only', 'bottom')).toBeNull();

    // `normalizePromptLayer` & `hasOwnLayerPatches` preserve `sectionOrder` (`null`, deduped array, or omitted on empty)
    const clearedLayer = normalizePromptLayer({
      id: parseLayerId('order-clear'),
      version: '1.0.0',
      title: 'Clear Order',
      sectionOrder: null,
    });
    expect(clearedLayer.sectionOrder).toBeNull();
    expect(hasOwnLayerPatches(clearedLayer)).toBe(true);

    const pinnedLayer = normalizePromptLayer({
      id: parseLayerId('order-pin'),
      version: '1.0.0',
      title: 'Pin Order',
      sectionOrder: [' sec-b ', '', 'sec-a', 'sec-b'],
    });
    expect(pinnedLayer.sectionOrder).toEqual(['sec-b', 'sec-a']);
    expect(hasOwnLayerPatches(pinnedLayer)).toBe(true);

    const emptyOrderLayer = normalizePromptLayer({
      id: parseLayerId('order-empty'),
      version: '1.0.0',
      title: 'Empty Order',
      sectionOrder: ['  '],
    });
    expect(emptyOrderLayer.sectionOrder).toBeUndefined();
    expect(hasOwnLayerPatches(emptyOrderLayer)).toBe(false);

    // Within-layer section & trigger reordering marks focused layer dirty and preserves exact card order
    const editableLayer: PromptLayerDef = {
      id: parseLayerId('editable-story'),
      version: '1.0.0',
      title: 'Editable Story',
      kind: 'vrecipe',
      sections: {
        'sec:one': { title: 'One', content: 'First section.' },
        'sec:two': { title: 'Two', content: 'Second section.' },
        'sec:three': { title: 'Three', content: 'Third section.' },
      },
      triggers: {
        'trig:a': { anchors: ['a'], content: 'Trigger A.' },
        'trig:b': { anchors: ['b'], content: 'Trigger B.' },
        'trig:c': { anchors: ['c'], content: 'Trigger C.' },
      },
    };
    const store = createLayerAlgebraStore();
    store.loadCatalog([editableLayer]);
    expect(store.openLayerForEditing(editableLayer.id)).toBe(true);

    store.moveDraftSection('sec:three', 'up');
    expect(Object.keys(store.getSnapshot().activeWork.draft.sections ?? {})).toEqual([
      'sec:one',
      'sec:three',
      'sec:two',
    ]);
    expect(store.getSnapshot().folded.sections.map((s) => s.id)).toEqual([
      'sec:one',
      'sec:three',
      'sec:two',
    ]);
    expect(store.getSnapshot().dirtyLayerIds).toEqual([editableLayer.id]);

    store.reorderDraftSection('sec:two', 0);
    expect(Object.keys(store.getSnapshot().activeWork.draft.sections ?? {})).toEqual([
      'sec:two',
      'sec:one',
      'sec:three',
    ]);

    // Boundary no-op does not advance revision
    const revBeforeNoop = store.getSnapshot().revision;
    store.moveDraftSection('sec:two', 'up');
    expect(store.getSnapshot().revision).toBe(revBeforeNoop);

    store.moveDraftTrigger('trig:a', 'down');
    expect(Object.keys(store.getSnapshot().activeWork.draft.triggers ?? {})).toEqual([
      'trig:b',
      'trig:a',
      'trig:c',
    ]);
    store.reorderDraftTrigger('trig:c', 0);
    expect(Object.keys(store.getSnapshot().activeWork.draft.triggers ?? {})).toEqual([
      'trig:c',
      'trig:b',
      'trig:a',
    ]);

    // Semantic section/trigger diffs track `slot`, `before`, `after` and NEVER numeric `order`
    const baseSemantic: PromptLayerDef = {
      id: parseLayerId('sem-base'),
      version: '1.0.0',
      title: 'Semantic Base',
      sections: {
        'core:voice': { slot: 'body', after: ['core:intro'], content: 'Base voice.' },
      },
      triggers: {
        'trig:mood': { order: 100, anchors: ['rain'], content: 'Rain mood.' },
      },
    };
    const topSemantic: PromptLayerDef = {
      id: parseLayerId('sem-top'),
      version: '1.0.0',
      title: 'Semantic Top',
      sections: {
        'core:voice': {
          slot: 'preamble',
          before: ['core:rules'],
          after: null,
          content: 'Base voice.',
        },
      },
      triggers: {
        'trig:mood': { order: 800, anchors: ['rain'], content: 'Rain mood.' },
      },
    };
    const secDiffs = computeSectionDiffs([baseSemantic, topSemantic]);
    expect(secDiffs['core:voice']?.changedMetaFields).toEqual([
      { field: 'slot', before: 'body', after: 'preamble' },
      { field: 'before', after: 'core:rules' },
      { field: 'after', before: 'core:intro' },
    ]);
    const trigDiffs = computeTriggerDiffs([baseSemantic, topSemantic]);
    expect(trigDiffs['trig:mood']?.fieldDiffs).toEqual([]);
  });

  it('pins merged sectionOrder across external read-only base layers and restores automatic slot/topological order via resetRootSectionOrder', () => {
    const baseA: PromptLayerDef = {
      id: parseLayerId('ext-base-a'),
      version: '1.0.0',
      title: 'External Base A',
      kind: 'vlayer',
      sections: {
        'base-a:intro': { slot: 'preamble', title: 'Intro', content: 'Preamble intro.' },
        'base-a:world': { title: 'World', content: 'Body world.' },
      },
    };
    const baseB: PromptLayerDef = {
      id: parseLayerId('ext-base-b'),
      version: '1.0.0',
      title: 'External Base B',
      kind: 'vlayer',
      sections: {
        'base-b:rules': { title: 'Rules', content: 'Body rules.' },
        'base-b:closing': { slot: 'postamble', title: 'Closing', content: 'Postamble closing.' },
      },
    };
    const projectRoot: PromptLayerDef = {
      id: parseLayerId('proj-merged-order'),
      version: '1.0.0',
      title: 'Merged Order Project',
      kind: 'vrecipe',
      includes: [baseA.id, baseB.id],
    };

    const store = createLayerAlgebraStore();
    store.loadCatalog([baseA, baseB, projectRoot]);
    expect(store.openLayerForEditing(projectRoot.id, { focus: { kind: 'merged' } })).toBe(true);

    expect(store.getSnapshot().folded.sections.map((s) => s.id)).toEqual([
      'base-a:intro',
      'base-a:world',
      'base-b:rules',
      'base-b:closing',
    ]);
    expect(store.getSnapshot().folded.sectionOrder).toBeUndefined();

    // Moving a section from external baseB up pins `sectionOrder` on projectRoot without touching base layers
    store.moveMergedSection('base-b:rules', 'up');
    expect(store.getSnapshot().activeWork.draft.sectionOrder).toEqual([
      'base-a:intro',
      'base-b:rules',
      'base-a:world',
      'base-b:closing',
    ]);
    expect(store.getSnapshot().folded.sections.map((s) => s.id)).toEqual([
      'base-a:intro',
      'base-b:rules',
      'base-a:world',
      'base-b:closing',
    ]);
    expect(store.getSnapshot().dirtyLayerIds).toEqual([projectRoot.id]);

    // Drag-reordering postamble section to index 0 overrides slot grouping cleanly via Tier-3 pinning
    store.reorderMergedSection('base-b:closing', 0);
    expect(store.getSnapshot().folded.sections.map((s) => s.id)).toEqual([
      'base-b:closing',
      'base-a:intro',
      'base-b:rules',
      'base-a:world',
    ]);

    // Resetting restores automatic slot/stack ordering and clears `sectionOrder`
    store.resetRootSectionOrder();
    expect(store.getSnapshot().activeWork.draft.sectionOrder).toBeUndefined();
    expect(store.getSnapshot().folded.sectionOrder).toBeUndefined();
    expect(store.getSnapshot().folded.sections.map((s) => s.id)).toEqual([
      'base-a:intro',
      'base-a:world',
      'base-b:rules',
      'base-b:closing',
    ]);

    // When an inherited base pins `sectionOrder`, `resetRootSectionOrder()` writes `sectionOrder: null`
    const pinnedBase: PromptLayerDef = {
      ...baseB,
      id: parseLayerId('ext-base-pinned'),
      sectionOrder: ['base-b:closing', 'base-b:rules'],
    };
    const inheritedPinProject: PromptLayerDef = {
      id: parseLayerId('proj-clear-inherited-pin'),
      version: '1.0.0',
      title: 'Clear Inherited Pin Project',
      kind: 'vrecipe',
      includes: [pinnedBase.id],
    };
    store.loadCatalog([baseA, pinnedBase, inheritedPinProject]);
    expect(store.openLayerForEditing(inheritedPinProject.id, { focus: { kind: 'merged' } })).toBe(
      true,
    );
    expect(store.getSnapshot().folded.sections.map((s) => s.id)).toEqual([
      'base-b:closing',
      'base-b:rules',
    ]);
    store.resetRootSectionOrder();
    expect(store.getSnapshot().activeWork.draft.sectionOrder).toBeNull();
    expect(store.getSnapshot().folded.sectionOrder).toBeUndefined();
    expect(store.getSnapshot().folded.sections.map((s) => s.id)).toEqual([
      'base-b:rules',
      'base-b:closing',
    ]);
  });

  it('renders PromptLanesBoardWidget with zero magic order badges/inputs, saves semantic slot & after anchor in SectionEditDialog, and pins/resets merged section order', async () => {
    const baseA: PromptLayerDef = {
      id: parseLayerId('ui-ext-a'),
      version: '1.0.0',
      title: '外部基底 A',
      kind: 'vlayer',
      sections: {
        'base-a:intro': { slot: 'preamble', title: '开篇设定', content: '港口夜雾弥漫。' },
        'base-a:world': { title: '世界规则', content: '灯塔每夜亮起。' },
      },
      triggers: {
        'base-a:fog': { anchors: ['迷雾'], content: '浓雾遮蔽视线。' },
      },
    };
    const baseB: PromptLayerDef = {
      id: parseLayerId('ui-ext-b'),
      version: '1.0.0',
      title: '外部基底 B',
      kind: 'vlayer',
      sections: {
        'base-b:rules': { title: '互动准则', content: '保持克制与留白。' },
      },
    };
    const projectRoot: PromptLayerDef = {
      id: parseLayerId('ui-proj-order'),
      version: '1.0.0',
      title: '无魔法数字项目',
      kind: 'vrecipe',
      includes: [baseA.id, baseB.id],
      sections: {
        'self:body': { title: '本层正文', content: '默认主体正文段落。' },
      },
      triggers: {
        'self:trig': { anchors: ['钟声'], content: '午夜钟声敲响。' },
      },
    };

    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeBundleI18n = i18nCtrl.service.registerResources({
      namespace: 'bundle-import',
      resources: {
        'zh-CN': bundleImportZhCn,
        'en-US': bundleImportEnUs,
      },
    });
    const disposeLanesI18n = i18nCtrl.service.registerResources({
      namespace: 'prompt-lanes-board',
      resources: {
        'zh-CN': promptLanesZhCn,
        'en-US': promptLanesEnUs,
      },
    });
    const disposeAgentI18n = i18nCtrl.service.registerResources({
      namespace: 'features.studio-agent',
      resources: {
        'zh-CN': studioAgentZhCn,
        'en-US': studioAgentEnUs,
      },
    });
    const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
    const a2ui: TavernA2UIService = {
      getSnapshot: () => ({ revision: 0, componentNames: [] }),
      subscribe: () => () => undefined,
      registerCatalogComponent: () => () => undefined,
      getComponent: () => undefined,
      listComponentNames: () => [],
    };
    const studioService = createTavernStudioService();
    const liveSession = createTavernLiveSessionBridge();
    const rpc = createTavernRpcClient({
      async call(_channel, endpoint, payload) {
        if (endpoint === 'layers/previewStack') {
          return { ok: true, value: { estimatedPrefixTokens: 42, compiledTier0: 'preview' } };
        }
        if (endpoint === 'layers/saveBatch') {
          const batchPayload = payload as { readonly layers: readonly PromptLayerDef[] };
          return { ok: true, value: { layers: batchPayload.layers } };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: 'unknown', details: {} } };
      },
    });

    const shellValue: TavernShellContextValue = {
      theme: themeCtrl.service,
      i18n: i18nCtrl.service,
      a2ui,
      tavernStudio: studioService,
      liveSession,
      rpc,
      remote: {} as TavernShellContextValue['remote'],
      activePanel: 'canvas',
      previousWorkspacePanel: 'canvas',
      activeSettingsSection: 'appearance',
      setActivePanel: () => undefined,
      openSettings: () => undefined,
      setSettingsSection: () => undefined,
      exitSettings: () => undefined,
      activeSessionId: undefined,
      setActiveSessionId: () => undefined,
      renderSlot: () => null,
      SessionProvider: ({ children }) => createElement('div', null, children),
    };

    const store = createLayerAlgebraStore();

    try {
      const view = render(
        createElement(LocalizationProvider, {
          l10n: i18nCtrl.service.getSnapshot().l10n,
          children: createElement(TavernShellProvider, {
            value: shellValue,
            children: createElement(PromptLanesBoardWidget, {
              layers: [baseA, baseB, projectRoot],
              catalogLoaded: true,
              initialRecipeId: projectRoot.id,
              algebraStore: store,
            }),
          }),
        }),
      );
      expect(view.container.querySelector('[data-agentic-studio-view="true"]')).not.toBeNull();
      switchToEngineeringIde(view.container);

      // 1. Self layer cards show ZERO `#500` numeric order badges and omit slot badges on default `body`
      const selfBodyCard = await waitFor(() => {
        const el = view.container.querySelector('[data-draft-section="self:body"]');
        expect(el).not.toBeNull();
        return el as HTMLElement;
      });
      expect(selfBodyCard.textContent).not.toContain('#500');
      expect(selfBodyCard.querySelector('[data-section-slot-badge]')).toBeNull();

      // 2. Open SectionEditDialog: confirm ZERO numeric order inputs/presets; select `置顶导言` + `after` anchor
      fireEvent.click(within(view.container).getByRole('button', { name: '新增提示词' }));
      const secDialog = await waitFor(() => {
        const el = document.querySelector('[data-section-editor-dialog="true"]');
        expect(el).not.toBeNull();
        return el as HTMLElement;
      });
      expect(secDialog.querySelector('[data-order-presets]')).toBeNull();
      expect(secDialog.querySelector('#vt-section-dialog-order')).toBeNull();
      expect(secDialog.querySelector('[data-section-slot-picker="true"]')).not.toBeNull();

      fireEvent.change(within(secDialog).getByRole('textbox', { name: '提示词段 ID' }), {
        target: { value: 'self:lead' },
      });
      const preambleBtn = secDialog.querySelector('[data-slot-option="preamble"]');
      expect(preambleBtn).not.toBeNull();
      if (preambleBtn instanceof HTMLElement) {
        fireEvent.click(preambleBtn);
      }

      const toggleAnchorsBtn = secDialog.querySelector('[data-toggle-relative-anchors="true"]');
      expect(toggleAnchorsBtn).not.toBeNull();
      if (toggleAnchorsBtn instanceof HTMLElement) {
        fireEvent.click(toggleAnchorsBtn);
      }
      const afterInput = secDialog.querySelector('[data-input-after-anchor="true"]');
      const addAfterBtn = secDialog.querySelector('[data-add-after-anchor-btn="true"]');
      expect(afterInput).not.toBeNull();
      expect(addAfterBtn).not.toBeNull();
      if (afterInput instanceof HTMLInputElement && addAfterBtn instanceof HTMLElement) {
        fireEvent.change(afterInput, { target: { value: 'base-a:intro' } });
        fireEvent.click(addAfterBtn);
      }
      expect(secDialog.querySelector('[data-remove-after-anchor="base-a:intro"]')).not.toBeNull();

      fireEvent.change(within(secDialog).getByRole('textbox', { name: '提示词段正文' }), {
        target: { value: '置顶导言紧跟开篇设定之后。' },
      });
      fireEvent.click(within(secDialog).getByRole('button', { name: '保存' }));

      await waitFor(() => {
        expect(document.querySelector('[data-section-editor-dialog="true"]')).toBeNull();
        const leadCard = view.container.querySelector('[data-draft-section="self:lead"]');
        expect(leadCard).not.toBeNull();
        expect(leadCard?.querySelector('[data-section-slot-badge="preamble"]')).not.toBeNull();
        expect(leadCard?.querySelector('[data-section-after-badge="true"]')).not.toBeNull();
        expect(leadCard?.textContent).not.toContain('#500');
      });

      const savedLeadPatch = store.getSnapshot().activeWork.draft.sections?.['self:lead'];
      expect(savedLeadPatch).toEqual({
        slot: 'preamble',
        after: ['base-a:intro'],
        mode: 'replace',
        content: '置顶导言紧跟开篇设定之后。',
      });
      expect(savedLeadPatch?.order).toBeUndefined();

      // Within-layer section move-up button reorders cards directly in `★ 本层`
      expect(view.container.querySelector('[data-section-drag-handle="self:lead"]')).not.toBeNull();
      const draftMoveUpBtn = view.container.querySelector('[data-move-section-up="self:lead"]');
      expect(draftMoveUpBtn).not.toBeNull();
      if (draftMoveUpBtn instanceof HTMLElement) {
        fireEvent.click(draftMoveUpBtn);
      }
      expect(Object.keys(store.getSnapshot().activeWork.draft.sections ?? {})).toEqual([
        'self:lead',
        'self:body',
      ]);

      // 3. Switch to Triggers tab: confirm ZERO `#500` badges and ZERO numeric order in TriggerEditDialog
      const triggersTab = view.container.querySelector('[data-primitive-tab="triggers"]');
      if (triggersTab instanceof HTMLElement) {
        fireEvent.mouseDown(triggersTab);
        fireEvent.click(triggersTab);
      }
      const selfTrigCard = await waitFor(() => {
        const el = view.container.querySelector('[data-draft-trigger="self:trig"]');
        expect(el).not.toBeNull();
        return el as HTMLElement;
      });
      expect(selfTrigCard.textContent).not.toContain('#500');

      fireEvent.click(within(view.container).getByRole('button', { name: '新增触发词条' }));
      const trigDialog = await waitFor(() => {
        const el = document.querySelector('[data-trigger-editor-dialog="true"]');
        expect(el).not.toBeNull();
        return el as HTMLElement;
      });
      expect(trigDialog.querySelector('[data-order-presets]')).toBeNull();
      expect(trigDialog.querySelector('#vt-trigger-dialog-order')).toBeNull();
      fireEvent.change(within(trigDialog).getByRole('textbox', { name: '触发词条 ID' }), {
        target: { value: 'self:bell-two' },
      });
      fireEvent.change(within(trigDialog).getByRole('textbox', { name: '触发词条正文' }), {
        target: { value: '第二声钟响。' },
      });
      fireEvent.click(within(trigDialog).getByRole('button', { name: '保存' }));
      await waitFor(() => {
        expect(document.querySelector('[data-trigger-editor-dialog="true"]')).toBeNull();
      });
      expect(
        store.getSnapshot().activeWork.draft.triggers?.['self:bell-two']?.order,
      ).toBeUndefined();

      // Within-layer trigger drag handle + move-up button reorders triggers directly
      expect(
        view.container.querySelector('[data-trigger-drag-handle="self:bell-two"]'),
      ).not.toBeNull();
      const draftTrigUpBtn = view.container.querySelector('[data-move-trigger-up="self:bell-two"]');
      expect(draftTrigUpBtn).not.toBeNull();
      if (draftTrigUpBtn instanceof HTMLElement) {
        fireEvent.click(draftTrigUpBtn);
      }
      expect(Object.keys(store.getSnapshot().activeWork.draft.triggers ?? {})).toEqual([
        'self:bell-two',
        'self:trig',
      ]);

      // 3b. Inspect external read-only base layer: ZERO `#500` badges & semantic slot badge present
      const selectBaseABtn = view.container.querySelector('[data-select-layer="ui-ext-a"]');
      expect(selectBaseABtn).not.toBeNull();
      if (selectBaseABtn instanceof HTMLElement) {
        fireEvent.click(selectBaseABtn);
      }
      const readonlySectionsTab = view.container.querySelector('[data-primitive-tab="sections"]');
      if (readonlySectionsTab instanceof HTMLElement) {
        fireEvent.mouseDown(readonlySectionsTab);
        fireEvent.click(readonlySectionsTab);
      }
      await waitFor(() => {
        const roIntro = view.container.querySelector('[data-readonly-section="base-a:intro"]');
        const roWorld = view.container.querySelector('[data-readonly-section="base-a:world"]');
        expect(roIntro?.querySelector('[data-section-slot-badge="preamble"]')).not.toBeNull();
        expect(roWorld?.querySelector('[data-section-slot-badge]')).toBeNull();
        expect(roIntro?.textContent).not.toContain('#500');
        expect(roWorld?.textContent).not.toContain('#500');
      });

      // 4. Switch to Merged Overview (`合并总览`) -> `提示词` tab: reorder external base sections & reset
      const mergedBtn = view.container.querySelector('[data-select-merged-overview="true"]');
      expect(mergedBtn).not.toBeNull();
      if (mergedBtn instanceof HTMLElement) {
        fireEvent.click(mergedBtn);
      }
      const sectionsTab = view.container.querySelector('[data-primitive-tab="sections"]');
      if (sectionsTab instanceof HTMLElement) {
        fireEvent.mouseDown(sectionsTab);
        fireEvent.click(sectionsTab);
      }

      await waitFor(() => {
        const cardIds = Array.from(view.container.querySelectorAll('[data-section-card]')).map(
          (el) => el.getAttribute('data-section-card'),
        );
        expect(cardIds).toEqual([
          'base-a:intro',
          'self:lead',
          'base-a:world',
          'base-b:rules',
          'self:body',
        ]);
      });

      expect(view.container.querySelector('[data-pinned-section-order-bar="true"]')).toBeNull();
      for (const card of Array.from(view.container.querySelectorAll('[data-section-card]'))) {
        expect(card.textContent).not.toContain('#0');
        expect(card.textContent).not.toContain('#500');
      }

      // Move `base-b:rules` up above `base-a:world` via keyboard-accessible button
      const moveUpBtn = view.container.querySelector(
        '[data-move-merged-section-up="base-b:rules"]',
      );
      expect(moveUpBtn).not.toBeNull();
      if (moveUpBtn instanceof HTMLElement) {
        fireEvent.click(moveUpBtn);
      }

      await waitFor(() => {
        expect(
          view.container.querySelector('[data-pinned-section-order-bar="true"]'),
        ).not.toBeNull();
        const cardIds = Array.from(view.container.querySelectorAll('[data-section-card]')).map(
          (el) => el.getAttribute('data-section-card'),
        );
        expect(cardIds).toEqual([
          'base-a:intro',
          'self:lead',
          'base-b:rules',
          'base-a:world',
          'self:body',
        ]);
      });

      // Clicking `恢复自动排序` restores automatic slot + anchor order and hides the pinned banner
      const resetOrderBtn = view.container.querySelector('[data-reset-section-order="true"]');
      expect(resetOrderBtn).not.toBeNull();
      if (resetOrderBtn instanceof HTMLElement) {
        fireEvent.click(resetOrderBtn);
      }

      await waitFor(() => {
        expect(view.container.querySelector('[data-pinned-section-order-bar="true"]')).toBeNull();
        const cardIds = Array.from(view.container.querySelectorAll('[data-section-card]')).map(
          (el) => el.getAttribute('data-section-card'),
        );
        expect(cardIds).toEqual([
          'base-a:intro',
          'self:lead',
          'base-a:world',
          'base-b:rules',
          'self:body',
        ]);
      });

      view.unmount();
    } finally {
      clearPersistedWorkspace();
      disposeAgentI18n();
      disposeLanesI18n();
      disposeBundleI18n();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('saves mode:"stage" on sandboxUi and runs the interactive Live Frontend Preview in AdvancedSandboxEditor', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeLanesI18n = i18nCtrl.service.registerResources({
      namespace: 'widgets.prompt-lanes-board',
      resources: { 'en-US': promptLanesEnUs, 'zh-CN': promptLanesZhCn },
    });
    const disposeHudI18n = i18nCtrl.service.registerResources({
      namespace: 'entities.sandbox-hud',
      resources: { 'en-US': sandboxHudEnUs, 'zh-CN': sandboxHudZhCn },
    });
    const disposeAgentI18n = i18nCtrl.service.registerResources({
      namespace: 'features.studio-agent',
      resources: { 'en-US': studioAgentEnUs, 'zh-CN': studioAgentZhCn },
    });
    const themeCtrl = createTavernThemeService({
      initialPreference: 'dark',
    });
    const a2ui = {
      getSnapshot: () => ({ revision: 0, surfaces: {} }),
      subscribe: () => () => undefined,
      registerComponent: () => () => undefined,
      applyMessage: () => undefined,
      clearSession: () => undefined,
    } as unknown as TavernA2UIService;
    const liveSession = createTavernLiveSessionBridge();
    const rpc = createTavernRpcClient({
      async call() {
        return { ok: true, value: { targetId: 'stage-author-demo', granted: {} } };
      },
    });
    const shellValue: TavernShellContextValue = {
      theme: themeCtrl.service,
      i18n: i18nCtrl.service,
      a2ui,
      liveSession,
      rpc,
      remote: {} as TavernShellContextValue['remote'],
      activePanel: 'canvas',
      previousWorkspacePanel: 'canvas',
      activeSettingsSection: 'appearance',
      setActivePanel: () => undefined,
      openSettings: () => undefined,
      setSettingsSection: () => undefined,
      exitSettings: () => undefined,
      activeSessionId: undefined,
      setActiveSessionId: () => undefined,
      renderSlot: () => null,
      SessionProvider: ({ children }) => createElement('div', null, children),
    };

    const elenaId = parseCharacterId('elena');
    const draftLayer: PromptLayerDef = {
      id: parseLayerId('stage-author-demo'),
      version: '1.0.0',
      title: 'Starlight Stage',
      kind: 'vrecipe',
      state: {
        fieldsPatch: {
          hp: { kind: 'integer', min: 0, max: 100 },
        },
        initialStateMerge: { hp: 50 },
      },
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.cast]: {
          actors: {
            [elenaId]: {
              id: elenaId,
              name: 'Elena',
              presentation: { accentHue: 210 },
            },
          },
        },
        [BUILTIN_CAPABILITY_IDS.openings]: {
          items: {
            'open-1': {
              id: 'open-1',
              order: 1,
              title: 'Dawn on Deck',
              segments: [
                {
                  kind: 'narration',
                  id: 's-1',
                  markdown: 'Morning mist curls across the brass railing.',
                  closed: true,
                },
              ],
            },
          },
        },
      },
    };
    const folded = foldLayerStack([draftLayer]);
    const onSetSandboxUi = vi.fn();
    const onOpenFullFrontendPreview = vi.fn();

    try {
      const view = render(
        createElement(LocalizationProvider, {
          l10n: i18nCtrl.service.getSnapshot().l10n,
          children: createElement(TavernShellProvider, {
            value: shellValue,
            children: createElement(AdvancedSandboxEditor, {
              draft: draftLayer,
              effectiveFolded: folded,
              onUpsertScript: () => undefined,
              onMaskScript: () => undefined,
              onRemoveScriptKey: () => undefined,
              onSetSandboxUi,
              onSetPermissions: () => undefined,
              onSetRemoteInput: () => undefined,
              onOpenFullFrontendPreview,
            }),
          }),
        }),
      );

      // Open Custom UI configuration panel
      const configureBtn = view.container.querySelector('[data-configure-sandbox-ui="true"]');
      expect(configureBtn).not.toBeNull();
      if (configureBtn instanceof HTMLElement) {
        fireEvent.click(configureBtn);
      }

      // New custom UI defaults to `'stage'` with 3 layout mode options (`stage`, `sidebar`, `hud`)
      const stageRadio = view.container.querySelector('[data-sandbox-ui-mode="stage"]');
      const sidebarRadio = view.container.querySelector('[data-sandbox-ui-mode="sidebar"]');
      const hudRadio = view.container.querySelector('[data-sandbox-ui-mode="hud"]');
      expect(stageRadio?.getAttribute('aria-pressed')).toBe('true');
      expect(sidebarRadio?.getAttribute('aria-pressed')).toBe('false');
      expect(hudRadio?.getAttribute('aria-pressed')).toBe('false');
      expect(
        view.container.querySelector('[data-sandbox-ui-stage-height-hint="true"]'),
      ).not.toBeNull();

      const heightInput = view.container.querySelector('[data-sandbox-ui-height="true"]');
      expect((heightInput as HTMLInputElement | null)?.disabled).toBe(true);

      // Switching to `'sidebar'` keeps heightPx disabled; switching to `'hud'` re-enables heightPx
      if (sidebarRadio instanceof HTMLElement) {
        fireEvent.click(sidebarRadio);
      }
      expect(sidebarRadio?.getAttribute('aria-pressed')).toBe('true');
      expect((heightInput as HTMLInputElement | null)?.disabled).toBe(true);

      if (hudRadio instanceof HTMLElement) {
        fireEvent.click(hudRadio);
      }
      expect(hudRadio?.getAttribute('aria-pressed')).toBe('true');
      expect((heightInput as HTMLInputElement | null)?.disabled).toBe(false);

      // Switch back to `'stage'` before entering HTML
      if (stageRadio instanceof HTMLElement) {
        fireEvent.click(stageRadio);
      }
      expect(stageRadio?.getAttribute('aria-pressed')).toBe('true');
      expect((heightInput as HTMLInputElement | null)?.disabled).toBe(true);
      // Brand-new unconfigured layer does NOT prematurely auto-save before Apply
      expect(onSetSandboxUi).not.toHaveBeenCalled();

      // Brand-new layer has no preview until HTML is entered
      expect(view.container.querySelector('[data-sandbox-ui-live-preview="true"]')).toBeNull();

      const titleInput = view.container.querySelector('[data-sandbox-ui-title="true"]');
      const htmlInput = view.container.querySelector('[data-sandbox-ui-html="true"]');
      if (titleInput instanceof HTMLInputElement && htmlInput instanceof HTMLTextAreaElement) {
        fireEvent.change(titleInput, { target: { value: 'Starlight VN Stage' } });
        fireEvent.change(htmlInput, { target: { value: '<main id="stage-ui">Deck</main>' } });
      }

      // Typing HTML immediately auto-renders the live Stage preview EVEN BEFORE clicking Apply!
      const autoPreviewRoot = await waitFor(() => {
        const el = view.container.querySelector('[data-sandbox-ui-live-preview="true"]');
        expect(el).not.toBeNull();
        return el as HTMLElement;
      });
      expect(
        autoPreviewRoot.querySelector('[data-sandbox-preview-stage-viewport="true"]'),
      ).not.toBeNull();

      // Editor header full-window preview button passes the live unsaved surface
      const openFullBtn = view.container.querySelector('[data-editor-open-full-preview="true"]');
      expect(openFullBtn).not.toBeNull();
      if (openFullBtn instanceof HTMLElement) {
        fireEvent.click(openFullBtn);
      }
      expect(onOpenFullFrontendPreview).toHaveBeenCalledWith({
        title: 'Starlight VN Stage',
        html: '<main id="stage-ui">Deck</main>',
        mode: 'stage',
        heightPx: 280,
      });

      // Applying emits `mode: 'stage'` on SandboxUiSurfaceDef
      const applyBtn = view.container.querySelector('[data-apply-sandbox-ui="true"]');
      expect(applyBtn).not.toBeNull();
      if (applyBtn instanceof HTMLElement) {
        fireEvent.click(applyBtn);
      }
      expect(onSetSandboxUi).toHaveBeenCalledWith({
        title: 'Starlight VN Stage',
        html: '<main id="stage-ui">Deck</main>',
        mode: 'stage',
        heightPx: 280,
      });

      // Toggle preview closed and back open cleanly
      const previewToggleBtn = view.container.querySelector('[data-toggle-sandbox-preview="true"]');
      expect(previewToggleBtn).not.toBeNull();
      if (previewToggleBtn instanceof HTMLElement) {
        fireEvent.click(previewToggleBtn);
      }
      expect(view.container.querySelector('[data-sandbox-ui-live-preview="true"]')).toBeNull();
      if (previewToggleBtn instanceof HTMLElement) {
        fireEvent.click(previewToggleBtn);
      }

      const previewRoot = await waitFor(() => {
        const el = view.container.querySelector('[data-sandbox-ui-live-preview="true"]');
        expect(el).not.toBeNull();
        return el as HTMLElement;
      });
      expect(
        previewRoot.querySelector('[data-sandbox-preview-stage-viewport="true"]'),
      ).not.toBeNull();

      const iframeBeforeReload = previewRoot.querySelector('iframe');
      expect(iframeBeforeReload).not.toBeNull();
      expect(iframeBeforeReload?.getAttribute('sandbox')).toBe('allow-scripts');

      // Clicking Reload Page cleanly remounts the sandboxed iframe
      const reloadBtn = previewRoot.querySelector('[data-reload-sandbox-preview="true"]');
      expect(reloadBtn).not.toBeNull();
      if (reloadBtn instanceof HTMLElement) {
        fireEvent.click(reloadBtn);
      }
      const iframe = await waitFor(() => {
        const nextIframe = previewRoot.querySelector('iframe');
        expect(nextIframe).not.toBeNull();
        expect(nextIframe).not.toBe(iframeBeforeReload);
        return nextIframe as HTMLIFrameElement;
      });

      const fakeIframeWindow = { postMessage: vi.fn() } as unknown as Window;
      Object.defineProperty(iframe, 'contentWindow', {
        configurable: true,
        value: fakeIframeWindow,
      });
      fireEvent.load(iframe);

      // Initial preview state includes folded initialWorldState, cast actors, and opening turn
      expect(fakeIframeWindow.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'virtualism:state',
          publicWorldState: { hp: 50 },
          worldTitle: 'Starlight Stage',
          actors: expect.objectContaining({
            [elenaId]: expect.objectContaining({ name: 'Elena' }),
          }),
          turns: [expect.objectContaining({ turn: 0, openingTitle: 'Dawn on Deck' })],
        }),
        '*',
      );

      // Local action with $delta updates previewWorldState live via mergeWorldState
      window.dispatchEvent(
        new MessageEvent('message', {
          source: fakeIframeWindow,
          data: {
            type: 'virtualism:local-action',
            actionId: 'heal',
            stateMerge: { hp: { $delta: 15 } },
            summaryForNextTurn: 'Restored 15 HP',
          },
        }),
      );
      await waitFor(() => {
        expect(fakeIframeWindow.postMessage).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'virtualism:state',
            publicWorldState: { hp: 65 },
          }),
          '*',
        );
      });

      // sendPrompt appends an interactive preview turn
      window.dispatchEvent(
        new MessageEvent('message', {
          source: fakeIframeWindow,
          data: {
            type: 'virtualism:prompt',
            prompt: 'Inspect the compass rose.',
          },
        }),
      );
      await waitFor(() => {
        expect(fakeIframeWindow.postMessage).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'virtualism:state',
            turn: 1,
            turns: expect.arrayContaining([
              expect.objectContaining({ turn: 1, userText: 'Inspect the compass rose.' }),
            ]),
          }),
          '*',
        );
      });

      // Open Simulator & Source Inspector -> push simulated AI narration turn & inspect HTML source
      const inspectorToggle = previewRoot.querySelector('[data-toggle-preview-inspector="true"]');
      expect(inspectorToggle).not.toBeNull();
      if (inspectorToggle instanceof HTMLElement) {
        fireEvent.click(inspectorToggle);
      }
      const simInput = await waitFor(() => {
        const input = previewRoot.querySelector('[data-simulate-narrative-turn-input="true"]');
        expect(input).not.toBeNull();
        return input as HTMLInputElement;
      });
      expect(previewRoot.querySelector('[data-sandbox-preview-world-state="true"]')).not.toBeNull();
      fireEvent.change(simInput, {
        target: { value: 'A silver comet arcs silently across the observatory dome.' },
      });
      const simSendBtn = previewRoot.querySelector('[data-simulate-narrative-turn-send="true"]');
      expect(simSendBtn).not.toBeNull();
      if (simSendBtn instanceof HTMLElement) {
        fireEvent.click(simSendBtn);
      }
      await waitFor(() => {
        expect(fakeIframeWindow.postMessage).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'virtualism:state',
            turn: 2,
            turns: expect.arrayContaining([
              expect.objectContaining({
                turn: 2,
                segments: [
                  expect.objectContaining({
                    kind: 'narration',
                    markdown: 'A silver comet arcs silently across the observatory dome.',
                  }),
                ],
              }),
            ]),
          }),
          '*',
        );
      });

      const sourceTab = previewRoot.querySelector('[data-preview-inspector-tab="source"]');
      expect(sourceTab).not.toBeNull();
      if (sourceTab instanceof HTMLElement) {
        fireEvent.mouseDown(sourceTab);
        fireEvent.click(sourceTab);
      }
      await waitFor(() => {
        const pre = previewRoot.querySelector('[data-sandbox-preview-html-source="true"]');
        expect(pre?.textContent).toContain('<main id="stage-ui">Deck</main>');
      });

      // Reset Preview State restores initialWorldState and initial opening turns
      const resetBtn = previewRoot.querySelector('[data-reset-sandbox-preview="true"]');
      expect(resetBtn).not.toBeNull();
      if (resetBtn instanceof HTMLElement) {
        fireEvent.click(resetBtn);
      }
      await waitFor(() => {
        const calls = (fakeIframeWindow.postMessage as ReturnType<typeof vi.fn>).mock.calls;
        const lastPayload = calls[calls.length - 1]?.[0] as {
          publicWorldState?: Record<string, unknown>;
          turns?: readonly unknown[];
        };
        expect(lastPayload.publicWorldState).toEqual({ hp: 50 });
        expect(lastPayload.turns).toHaveLength(1);
      });

      view.unmount();
    } finally {
      disposeAgentI18n();
      disposeHudI18n();
      disposeLanesI18n();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('immediately applies 1-click layout mode switches (hud -> sidebar -> stage) on an existing configured sandboxUi layer', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeLanesI18n = i18nCtrl.service.registerResources({
      namespace: 'widgets.prompt-lanes-board',
      resources: { 'en-US': promptLanesEnUs, 'zh-CN': promptLanesZhCn },
    });
    const disposeHudI18n = i18nCtrl.service.registerResources({
      namespace: 'entities.sandbox-hud',
      resources: { 'en-US': sandboxHudEnUs, 'zh-CN': sandboxHudZhCn },
    });
    const disposeAgentI18n = i18nCtrl.service.registerResources({
      namespace: 'features.studio-agent',
      resources: { 'en-US': studioAgentEnUs, 'zh-CN': studioAgentZhCn },
    });
    const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
    const rpc = createTavernRpcClient({
      async call(_channel, endpoint) {
        if (endpoint === 'sandbox/getPermissions') {
          return { ok: true, value: { targetId: 'existing-hud', granted: {} } };
        }
        return { ok: false, error: { code: 'UNUSED', message: 'unused', details: {} } };
      },
    });
    const shellValue: TavernShellContextValue = {
      theme: themeCtrl.service,
      i18n: i18nCtrl.service,
      a2ui: {
        getSnapshot: () => ({ revision: 0, surfaces: {} }),
        subscribe: () => () => undefined,
        registerComponent: () => () => undefined,
        applyMessage: () => undefined,
        clearSession: () => undefined,
      } as unknown as TavernA2UIService,
      liveSession: createTavernLiveSessionBridge(),
      rpc,
      remote: {} as TavernShellContextValue['remote'],
      activePanel: 'canvas',
      previousWorkspacePanel: 'canvas',
      activeSettingsSection: 'appearance',
      setActivePanel: () => undefined,
      openSettings: () => undefined,
      setSettingsSection: () => undefined,
      exitSettings: () => undefined,
      activeSessionId: undefined,
      setActiveSessionId: () => undefined,
      renderSlot: () => null,
      SessionProvider: ({ children }) => createElement('div', null, children),
    };

    const existingLayer: PromptLayerDef = {
      id: parseLayerId('existing-hud'),
      version: '1.0.0',
      title: 'Existing HUD World',
      kind: 'vrecipe',
      sandboxUi: {
        title: 'Phone Status',
        mode: 'hud',
        heightPx: 300,
        html: '<aside id="phone">Phone</aside>',
      },
    };
    const folded = foldLayerStack([existingLayer]);
    const onSetSandboxUi = vi.fn();

    try {
      const view = render(
        createElement(LocalizationProvider, {
          l10n: i18nCtrl.service.getSnapshot().l10n,
          children: createElement(TavernShellProvider, {
            value: shellValue,
            children: createElement(AdvancedSandboxEditor, {
              draft: existingLayer,
              effectiveFolded: folded,
              onUpsertScript: () => undefined,
              onMaskScript: () => undefined,
              onRemoveScriptKey: () => undefined,
              onSetSandboxUi,
              onSetPermissions: () => undefined,
              onSetRemoteInput: () => undefined,
            }),
          }),
        }),
      );

      const stageBtn = view.container.querySelector('[data-sandbox-ui-mode="stage"]');
      const sidebarBtn = view.container.querySelector('[data-sandbox-ui-mode="sidebar"]');
      const hudBtn = view.container.querySelector('[data-sandbox-ui-mode="hud"]');
      expect(hudBtn?.getAttribute('aria-pressed')).toBe('true');

      // 1-click switch to `'sidebar'` immediately fires onSetSandboxUi and updates live preview viewport
      if (sidebarBtn instanceof HTMLElement) {
        fireEvent.click(sidebarBtn);
      }
      expect(onSetSandboxUi).toHaveBeenLastCalledWith({
        title: 'Phone Status',
        html: '<aside id="phone">Phone</aside>',
        mode: 'sidebar',
        heightPx: 300,
      });
      await waitFor(() => {
        expect(
          view.container.querySelector('[data-sandbox-preview-sidebar-viewport="true"]'),
        ).not.toBeNull();
      });

      // 1-click switch to `'stage'` immediately fires onSetSandboxUi
      if (stageBtn instanceof HTMLElement) {
        fireEvent.click(stageBtn);
      }
      expect(onSetSandboxUi).toHaveBeenLastCalledWith({
        title: 'Phone Status',
        html: '<aside id="phone">Phone</aside>',
        mode: 'stage',
        heightPx: 300,
      });
      await waitFor(() => {
        expect(
          view.container.querySelector('[data-sandbox-preview-stage-viewport="true"]'),
        ).not.toBeNull();
      });

      view.unmount();
    } finally {
      disposeAgentI18n();
      disposeHudI18n();
      disposeLanesI18n();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('renders ubiquitous live HTML preview across Merged Overview, Base Readonly View, Header UI Preview Dialog, and Inherited Override shortcut', async () => {
    clearPersistedWorkspace();
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeLanesI18n = i18nCtrl.service.registerResources({
      namespace: 'widgets.prompt-lanes-board',
      resources: { 'en-US': promptLanesEnUs, 'zh-CN': promptLanesZhCn },
    });
    const disposeBundleI18n = i18nCtrl.service.registerResources({
      namespace: 'features.bundle-import',
      resources: { 'en-US': bundleImportEnUs, 'zh-CN': bundleImportZhCn },
    });
    const disposeHudI18n = i18nCtrl.service.registerResources({
      namespace: 'entities.sandbox-hud',
      resources: { 'en-US': sandboxHudEnUs, 'zh-CN': sandboxHudZhCn },
    });
    const disposeAgentI18n = i18nCtrl.service.registerResources({
      namespace: 'features.studio-agent',
      resources: { 'en-US': studioAgentEnUs, 'zh-CN': studioAgentZhCn },
    });
    const themeCtrl = createTavernThemeService({ initialPreference: 'dark' });
    const studioService = createTavernStudioService();
    const a2ui = {
      getSnapshot: () => ({ revision: 0, surfaces: {} }),
      subscribe: () => () => undefined,
      registerComponent: () => () => undefined,
      applyMessage: () => undefined,
      clearSession: () => undefined,
    } as unknown as TavernA2UIService;
    const liveSession = createTavernLiveSessionBridge();
    const rpc = createTavernRpcClient({
      async call(_channel, endpoint) {
        if (endpoint === 'layers/previewStack') {
          return {
            ok: true,
            value: {
              linearizedLayers: [],
              folded: foldLayerStack([]),
              compiledTier0: '<world />',
              estimatedPrefixTokens: 12,
            },
          };
        }
        if (endpoint === 'sandbox/getPermissions') {
          return { ok: true, value: { targetId: 'proj-hud-demo', granted: {} } };
        }
        return { ok: true, value: {} };
      },
    });
    const shellValue: TavernShellContextValue = {
      theme: themeCtrl.service,
      i18n: i18nCtrl.service,
      a2ui,
      tavernStudio: studioService,
      liveSession,
      rpc,
      remote: {} as TavernShellContextValue['remote'],
      activePanel: 'canvas',
      previousWorkspacePanel: 'canvas',
      activeSettingsSection: 'appearance',
      setActivePanel: () => undefined,
      openSettings: () => undefined,
      setSettingsSection: () => undefined,
      exitSettings: () => undefined,
      activeSessionId: undefined,
      setActiveSessionId: () => undefined,
      renderSlot: () => null,
      SessionProvider: ({ children }) => createElement('div', null, children),
    };

    const projId = parseLayerId('proj-hud-demo');
    const localUiLayerId = parseLayerId('local-hud-stage');
    const sharedBaseUiId = parseLayerId('shared-base-hud');
    const plainProjId = parseLayerId('proj-plain-empty');

    const sharedBaseLayer: PromptLayerDef = {
      id: sharedBaseUiId,
      version: '1.0.0',
      title: 'Shared Compass HUD',
      kind: 'vlayer',
      sandboxUi: {
        mode: 'hud',
        title: 'Base Compass HUD',
        heightPx: 220,
        html: '<div id="base-compass">North</div>',
      },
    };
    const localUiLayer: PromptLayerDef = {
      id: localUiLayerId,
      version: '1.0.0',
      title: 'Project Stage Surface',
      kind: 'vlayer',
      ownerProjectId: projId,
      sandboxUi: {
        mode: 'stage',
        title: 'Observatory Custom Stage',
        html: '<section id="local-stage">Starlight Deck</section>',
      },
    };
    const projectWithUi: PromptLayerDef = {
      id: projId,
      version: '1.0.0',
      title: 'Observatory Project',
      kind: 'vrecipe',
      includes: [sharedBaseUiId, localUiLayerId],
    };
    const plainProject: PromptLayerDef = {
      id: plainProjId,
      version: '1.0.0',
      title: 'Plain Text Project',
      kind: 'vrecipe',
    };

    const store = createLayerAlgebraStore();

    try {
      const view = render(
        createElement(LocalizationProvider, {
          l10n: i18nCtrl.service.getSnapshot().l10n,
          children: createElement(TavernShellProvider, {
            value: shellValue,
            children: createElement(PromptLanesBoardWidget, {
              layers: [projectWithUi, localUiLayer, sharedBaseLayer, plainProject],
              catalogLoaded: true,
              initialRecipeId: projId,
              algebraStore: store,
            }),
          }),
        }),
      );
      switchToEngineeringIde(view.container);

      // 1. Header bar displays `UI Preview` button whenever `folded.sandboxUi` exists
      const headerPreviewBtn = await waitFor(() => {
        const btn = view.container.querySelector('[data-open-frontend-preview="true"]');
        expect(btn).not.toBeNull();
        return btn as HTMLElement;
      });
      fireEvent.click(headerPreviewBtn);

      // Full-window FrontendPreviewDialog mounts with fluid/desktop/mobile viewport switcher
      const dialog = await waitFor(() => {
        const el = document.body.querySelector('[data-frontend-preview-dialog="true"]');
        expect(el).not.toBeNull();
        return el as HTMLElement;
      });
      expect(dialog.querySelector('iframe[sandbox="allow-scripts"]')).not.toBeNull();
      expect(dialog.querySelector('[data-preview-viewport="fluid"]')).not.toBeNull();

      const mobileBtn = dialog.querySelector('[data-preview-viewport-btn="mobile"]');
      expect(mobileBtn).not.toBeNull();
      if (mobileBtn instanceof HTMLElement) {
        fireEvent.click(mobileBtn);
      }
      expect(dialog.querySelector('[data-preview-viewport="mobile"]')).not.toBeNull();

      const desktopBtn = dialog.querySelector('[data-preview-viewport-btn="desktop"]');
      expect(desktopBtn).not.toBeNull();
      if (desktopBtn instanceof HTMLElement) {
        fireEvent.click(desktopBtn);
      }
      expect(dialog.querySelector('[data-preview-viewport="desktop"]')).not.toBeNull();

      // Clicking "Edit HTML Code" closes modal and focuses the winning project-local layer on Tab 4
      const jumpEditorBtn = dialog.querySelector('[data-frontend-preview-jump-editor="true"]');
      expect(jumpEditorBtn).not.toBeNull();
      if (jumpEditorBtn instanceof HTMLElement) {
        fireEvent.click(jumpEditorBtn);
      }
      await waitFor(() => {
        expect(document.body.querySelector('[data-frontend-preview-dialog="true"]')).toBeNull();
        expect(store.getSnapshot().focus).toEqual({
          kind: 'local-layer',
          layerId: localUiLayerId,
        });
        expect(store.getSnapshot().activePrimitiveTab).toBe('scripts');
      });

      // 2. Merged Overview (`focus.kind === 'merged'`) Tab 4 renders live SandboxUiFrame directly
      store.selectMergedOverview('scripts');
      const mergedPreview = await waitFor(() => {
        const el = view.container.querySelector(
          '[data-folded-primitives-view="true"] [data-sandbox-ui-live-preview="true"]',
        );
        expect(el).not.toBeNull();
        return el as HTMLElement;
      });
      expect(mergedPreview.querySelector('iframe[sandbox="allow-scripts"]')).not.toBeNull();

      // Clicking "Edit HTML" inside Merged Overview jumps to winning local layer on Tab 4
      const editHtmlBtn = mergedPreview.querySelector('[data-edit-sandbox-html="true"]');
      expect(editHtmlBtn).not.toBeNull();
      if (editHtmlBtn instanceof HTMLElement) {
        fireEvent.click(editHtmlBtn);
      }
      await waitFor(() => {
        expect(store.getSnapshot().focus).toEqual({
          kind: 'local-layer',
          layerId: localUiLayerId,
        });
        expect(store.getSnapshot().activePrimitiveTab).toBe('scripts');
      });

      // 3. Base Readonly View (`focus.kind === 'base'`) Tab 4 renders live SandboxUiFrame & expands modal
      store.selectBaseLayer(sharedBaseUiId, 'scripts');
      const basePreview = await waitFor(() => {
        const el = view.container.querySelector(
          `[data-base-layer-readonly-view="${sharedBaseUiId}"] [data-sandbox-ui-live-preview="true"]`,
        );
        expect(el).not.toBeNull();
        return el as HTMLElement;
      });
      expect(basePreview.querySelector('iframe[sandbox="allow-scripts"]')).not.toBeNull();
      const baseExpandBtn = basePreview.querySelector('[data-expand-sandbox-preview="true"]');
      expect(baseExpandBtn).not.toBeNull();
      if (baseExpandBtn instanceof HTMLElement) {
        fireEvent.click(baseExpandBtn);
      }
      await waitFor(() => {
        const expandedDialog = document.body.querySelector('[data-frontend-preview-dialog="true"]');
        expect(expandedDialog).not.toBeNull();
        expect(expandedDialog?.querySelector('iframe')?.getAttribute('srcdoc')).toContain(
          'base-compass',
        );
      });

      // Close modal via close button
      const closeBtn = document.body.querySelector('[data-frontend-preview-close="true"]');
      expect(closeBtn).not.toBeNull();
      if (closeBtn instanceof HTMLElement) {
        fireEvent.click(closeBtn);
      }
      await waitFor(() => {
        expect(document.body.querySelector('[data-frontend-preview-dialog="true"]')).toBeNull();
      });

      // 4. Self layer inheriting sandboxUi shows 1-click "Override Inherited HTML" shortcut
      store.selectSelfLayer('scripts');
      const overrideBtn = await waitFor(() => {
        const btn = view.container.querySelector('[data-override-inherited-sandbox-ui="true"]');
        expect(btn).not.toBeNull();
        return btn as HTMLElement;
      });
      fireEvent.click(overrideBtn);
      await waitFor(() => {
        const textarea = view.container.querySelector(
          '[data-sandbox-ui-html="true"]',
        ) as HTMLTextAreaElement | null;
        expect(textarea?.value).toContain('Starlight Deck');
      });

      // 5. Project without sandboxUi hides header preview button & shows 1-click configure CTA in Merged Overview
      store.openLayerForEditing(plainProjId, { focus: { kind: 'merged' }, tab: 'scripts' });
      await waitFor(() => {
        expect(view.container.querySelector('[data-open-frontend-preview="true"]')).toBeNull();
        expect(
          view.container.querySelector('[data-merged-configure-sandbox-ui="true"]'),
        ).not.toBeNull();
      });
      const mergedConfigureBtn = view.container.querySelector(
        '[data-merged-configure-sandbox-ui="true"]',
      );
      if (mergedConfigureBtn instanceof HTMLElement) {
        fireEvent.click(mergedConfigureBtn);
      }
      await waitFor(() => {
        expect(store.getSnapshot().focus).toEqual({ kind: 'self' });
        expect(store.getSnapshot().activePrimitiveTab).toBe('scripts');
      });

      view.unmount();
    } finally {
      disposeAgentI18n();
      disposeHudI18n();
      disposeBundleI18n();
      disposeLanesI18n();
      i18nCtrl.dispose();
      themeCtrl.dispose();
      clearPersistedWorkspace();
    }
  });

  it('applies live external AI Agent mutations onto open projects, owned local layers, and deletions without losing sync', () => {
    const store = createLayerAlgebraStore();
    const projId = parseLayerId('proj-atelier');
    const otherProjId = parseLayerId('proj-fallback');
    const localId = parseLayerId('local-atelier-rules');

    const initialProject: PromptLayerDef = {
      id: projId,
      version: '1.0.0',
      title: 'Atelier Project',
      kind: 'vrecipe',
      includes: [localId],
      sections: {
        'core:intro': { mode: 'replace', content: 'Initial intro.' },
      },
    };
    const initialLocal: PromptLayerDef = {
      id: localId,
      version: '1.0.0',
      title: 'Atelier Rules',
      kind: 'vlayer',
      ownerProjectId: projId,
      sections: {
        'rules:base': { mode: 'replace', content: 'Old rule text.' },
      },
    };
    const fallbackProject: PromptLayerDef = {
      id: otherProjId,
      version: '1.0.0',
      title: 'Fallback Story',
      kind: 'vrecipe',
    };

    store.loadCatalog([initialProject, initialLocal, fallbackProject]);
    expect(store.openLayerForEditing(projId)).toBe(true);

    // Clean catalog refresh updates open project draft immediately
    store.loadCatalog([
      {
        ...initialProject,
        title: 'Atelier Project Refreshed',
      },
      initialLocal,
      fallbackProject,
    ]);
    expect(store.getSnapshot().activeWork.draft.title).toBe('Atelier Project Refreshed');
    expect(store.getSnapshot().activeWork.isDirty).toBe(false);

    // Dirty an edit locally, then receive authoritative external AI Agent mutation -> supersedes draft & clears dirty
    store.upsertDraftSection('temp:draft', { mode: 'replace', content: 'Unsaved scratch' });
    expect(store.getSnapshot().dirtyLayerIds).toContain(projId);

    const prevSavedRev = store.getSnapshot().savedRevision;
    const agentUpdatedProject: PromptLayerDef = {
      ...initialProject,
      title: 'Atelier Stage Edition',
      sections: {
        'core:intro': { mode: 'replace', content: 'Expanded intro by Studio Agent.' },
        'world:mood': { mode: 'replace', content: 'Warm twilight studio.' },
      },
      sandboxUi: {
        mode: 'stage',
        title: 'Atelier Full Stage',
        html: '<main id="atelier-stage">Stage Ready</main>',
      },
    };

    store.applyExternalLayerMutations({ mutatedLayers: [agentUpdatedProject] });

    const afterProjectMutation = store.getSnapshot();
    expect(afterProjectMutation.activeWork.isNew).toBe(false);
    expect(afterProjectMutation.activeWork.isDirty).toBe(false);
    expect(afterProjectMutation.dirtyLayerIds).toEqual([]);
    expect(afterProjectMutation.savedRevision).toBe(prevSavedRev + 1);
    expect(afterProjectMutation.autoSaveStatus).toBe('saved');
    expect(afterProjectMutation.activeWork.draft.title).toBe('Atelier Stage Edition');
    expect(afterProjectMutation.activeWork.draft.sections?.['world:mood']?.content).toBe(
      'Warm twilight studio.',
    );
    expect(afterProjectMutation.activeWork.draft.sandboxUi?.mode).toBe('stage');
    expect(afterProjectMutation.folded.sandboxUi?.mode).toBe('stage');
    expect(afterProjectMutation.folded.sections.map((s) => s.id)).toContain('world:mood');

    // Focus owned local layer -> apply external mutation to local layer -> updates focusedLocalLayer & folded live
    expect(store.openProjectLocalLayer(projId, localId)).toBe(true);
    store.applyExternalLayerMutations({
      mutatedLayers: [
        {
          ...initialLocal,
          sections: {
            'rules:base': { mode: 'replace', content: 'Updated deterministic rule text.' },
          },
        },
      ],
    });
    const afterLocalMutation = store.getSnapshot();
    expect(afterLocalMutation.focus).toEqual({ kind: 'local-layer', layerId: localId });
    expect(afterLocalMutation.focusedLocalLayer?.layer.sections?.['rules:base']?.content).toBe(
      'Updated deterministic rule text.',
    );
    expect(afterLocalMutation.folded.sections.find((s) => s.id === 'rules:base')?.content).toBe(
      'Updated deterministic rule text.',
    );

    // External deletion of active project switches activeWork cleanly to fallback project
    store.applyExternalLayerMutations({ deletedLayerIds: [projId, localId] });
    const afterDelete = store.getSnapshot();
    expect(afterDelete.activeWork.draft.id).toBe(otherProjId);
    expect(afterDelete.focus).toEqual({ kind: 'self' });
    expect(afterDelete.catalog.map((l) => l.id)).toEqual([otherProjId]);

    // External deletion of last remaining project creates blank work cleanly
    store.applyExternalLayerMutations({ deletedLayerIds: [otherProjId] });
    expect(store.getSnapshot().activeWork.isNew).toBe(true);
    expect(store.getSnapshot().catalog).toEqual([]);
  });

  it('persists studioAgentOpen and studioAgentSessionId while remaining backward-compatible with legacy workspace JSON', () => {
    clearPersistedWorkspace();
    const legacyRootId = parseLayerId('legacy-proj');
    window.localStorage.setItem(
      WORKSPACE_STORAGE_KEY,
      JSON.stringify({
        activeRootId: legacyRootId,
        focus: { kind: 'self' },
        activeTab: 'sections',
        explorerOpen: true,
      }),
    );

    const parsedLegacy = readPersistedWorkspace();
    expect(parsedLegacy).toEqual({
      activeRootId: legacyRootId,
      focus: { kind: 'self' },
      activeTab: 'sections',
      explorerOpen: true,
    });
    expect(parsedLegacy?.studioAgentOpen).toBeUndefined();
    expect(parsedLegacy?.studioAgentSessionId).toBeUndefined();

    const studioSid = SessionId('vt-studio-persist-1');
    const studioSidB = SessionId('vt-studio-persist-2');
    const projectBId = parseLayerId('project-b');
    writePersistedWorkspace({
      activeRootId: legacyRootId,
      focus: { kind: 'self' },
      activeTab: 'scripts',
      explorerOpen: false,
      studioAgentOpen: true,
      studioAgentSessionId: studioSid,
      studioAgentSessionsByRoot: {
        [legacyRootId]: studioSid,
        [projectBId]: studioSidB,
      },
    });
    expect(readPersistedWorkspace()).toEqual({
      activeRootId: legacyRootId,
      focus: { kind: 'self' },
      activeTab: 'scripts',
      explorerOpen: false,
      studioAgentOpen: true,
      studioAgentSessionId: studioSid,
      studioAgentSessionsByRoot: {
        [legacyRootId]: studioSid,
        [projectBId]: studioSidB,
      },
    });
    clearPersistedWorkspace();
  });

  it('enforces single-line SelectTrigger truncation and renders long opening labels with tooltips in StudioHeaderBar', () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeLanesI18n = i18nCtrl.service.registerResources({
      namespace: 'widgets.prompt-lanes-board',
      resources: { 'zh-CN': promptLanesZhCn, 'en-US': promptLanesEnUs },
    });

    const longOpeningA = '探索开局：火把照亮的坠星前庭与深邃回廊（长标题防溢出验证）';
    const longOpeningB = '潜行开局：雨夜码头的潮汐暗门与秘密通道';

    try {
      // 1. Primitive `<Select>` preserves selected label inside `<SelectTrigger>` with single-line truncation classes
      const primitiveView = render(
        createElement(
          Select,
          { value: 'opening-a' },
          createElement(
            SelectTrigger,
            { 'data-test-select-trigger': 'true', className: 'h-7 px-2 text-[11px]' } as Record<
              string,
              unknown
            >,
            createElement(SelectValue, null),
          ),
          createElement(
            SelectContent,
            null,
            createElement(SelectItem, { value: 'opening-a' }, longOpeningA),
            createElement(SelectItem, { value: 'opening-b' }, longOpeningB),
          ),
        ),
      );

      const primitiveTrigger = primitiveView.container.querySelector(
        '[data-test-select-trigger="true"]',
      );
      expect(primitiveTrigger).not.toBeNull();
      expect(primitiveTrigger?.className).toContain('whitespace-nowrap');
      expect(primitiveTrigger?.className).toContain('overflow-hidden');
      expect(primitiveTrigger?.className).toContain('min-w-0');
      expect(primitiveTrigger?.className).toContain('text-left');
      expect(primitiveTrigger?.className).toContain('[&>span]:truncate');
      expect(primitiveTrigger?.className).toContain('[&>span]:min-w-0');
      expect(primitiveTrigger?.className).toContain('[&>span]:flex-1');
      expect(primitiveTrigger?.textContent).toContain(longOpeningA);
      primitiveView.unmount();

      // 2. `StudioHeaderBar` opening selector uses single-line truncation, bounded wrapper width, and full title tooltip
      const store = createLayerAlgebraStore();
      const activeWork = store.getSnapshot().activeWork;
      const headerView = render(
        createElement(LocalizationProvider, {
          l10n: i18nCtrl.service.getSnapshot().l10n,
          children: createElement(StudioHeaderBar, {
            activeWork,
            focus: { kind: 'self' },
            docPropsOpen: false,
            launchingSession: false,
            availableOpenings: [
              { id: 'opening-a', title: longOpeningA, order: 1, segments: [] },
              { id: 'opening-b', title: longOpeningB, order: 2, segments: [] },
            ],
            selectedOpeningId: 'opening-a',
            onToggleDocProps: () => undefined,
            onSelectProjectRoot: () => undefined,
            onUpdateTitle: () => undefined,
            onUpdateKind: () => undefined,
            onSelectOpeningId: () => undefined,
            onStartSession: async () => undefined,
          }),
        }),
      );

      const openingTrigger = headerView.container.querySelector(
        '[data-studio-opening-select="true"]',
      );
      expect(openingTrigger).not.toBeNull();
      expect(openingTrigger?.getAttribute('title')).toBe(longOpeningA);
      expect(openingTrigger?.className).toContain('whitespace-nowrap');
      expect(openingTrigger?.className).toContain('[&>span]:truncate');
      expect(openingTrigger?.textContent).toContain(longOpeningA);
      expect(openingTrigger?.parentElement?.className).toContain('max-w-[180px]');
      headerView.unmount();
    } finally {
      disposeLanesI18n();
      i18nCtrl.dispose();
    }
  });

  it('renders StudioExplorerPane with 2 switchable tabs (My Projects / Modules), untitled row fallbacks, and 1-click quick-add base & local layer actions', async () => {
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeLanesI18n = i18nCtrl.service.registerResources({
      namespace: 'widgets.prompt-lanes-board',
      resources: { 'zh-CN': promptLanesZhCn, 'en-US': promptLanesEnUs },
    });
    const disposeBundleI18n = i18nCtrl.service.registerResources({
      namespace: 'features.bundle-import',
      resources: { 'zh-CN': bundleImportZhCn, 'en-US': bundleImportEnUs },
    });

    const rpc = createTavernRpcClient({
      async call() {
        return { ok: true, value: {} };
      },
    });
    const importStore = createBundleImportFlowStore({ api: createBundleImportApi(rpc) });

    const projAId = parseLayerId('proj-citadel');
    const localChildId = parseLayerId('local-citadel-map');
    const sharedLibId = parseLayerId('lib-srd-core');
    const alreadyBaseId = parseLayerId('lib-existing-base');

    const projA: PromptLayerDef = {
      id: projAId,
      version: '1.0.0',
      title: '坠星圣坛远征',
      kind: 'vrecipe',
      folder: 'campaigns',
      tags: ['fantasy', 'campaign'],
      includes: [alreadyBaseId, localChildId],
    };
    const localChild: PromptLayerDef = {
      id: localChildId,
      version: '1.0.0',
      title: '',
      kind: 'vlayer',
      ownerProjectId: projAId,
    };
    const sharedLib: PromptLayerDef = {
      id: sharedLibId,
      version: '1.0.0',
      title: 'D&D 5e 规则模块',
      kind: 'vlayer',
      folder: 'rules/dnd',
      tags: ['trpg', 'srd'],
    };
    const alreadyBase: PromptLayerDef = {
      id: alreadyBaseId,
      version: '1.0.0',
      title: '已挂基底模块',
      kind: 'vlayer',
      tags: ['core'],
    };

    const onAddBaseLayer = vi.fn();
    const onCreateLocalLayerForProject = vi.fn(async () => undefined);
    const onCreateProject = vi.fn(async () => undefined);
    const onCreateLibraryLayer = vi.fn(async () => undefined);

    try {
      const view = render(
        createElement(LocalizationProvider, {
          l10n: i18nCtrl.service.getSnapshot().l10n,
          children: createElement(StudioExplorerPane, {
            catalog: [projA, localChild, sharedLib, alreadyBase],
            activeWork: {
              draft: projA,
              isNew: false,
              isDirty: false,
              hasCustomId: false,
            },
            focus: { kind: 'self' },
            baseEntryIds: [alreadyBaseId],
            pendingCodeTrust: [],
            loadingCatalog: false,
            deletingLayerId: null,
            rpc,
            importStore,
            onCreateProject,
            onCreateLibraryLayer,
            onCreateLocalLayerForProject,
            onOpenLayer: () => undefined,
            onOpenProjectLocalLayer: () => undefined,
            onAddBaseLayer,
            onForkIntoCurrentProject: async () => undefined,
            onPublishLocalToLibrary: async () => undefined,
            onExportLayer: async () => undefined,
            onDeleteLayer: async () => undefined,
            onRefreshCatalog: () => undefined,
            onStatusNotice: () => undefined,
          }),
        }),
      );

      // 1. Tag cloud is completely absent and 2-tab segmented switcher replaces vertical split
      expect(view.container.querySelector('[data-explorer-tag-bar="true"]')).toBeNull();
      expect(view.container.querySelector('[data-explorer-tag]')).toBeNull();
      expect(view.container.querySelector('[data-explorer-split-panes="true"]')).toBeNull();

      const tabsList = view.container.querySelector('[data-explorer-tabs="true"]');
      const projectsTab = view.container.querySelector('[data-explorer-tab="projects"]');
      const libraryTab = view.container.querySelector('[data-explorer-tab="library"]');
      expect(tabsList).not.toBeNull();
      expect(projectsTab?.getAttribute('aria-selected')).toBe('true');
      expect(libraryTab?.getAttribute('aria-selected')).toBe('false');

      // 2. Projects tab renders full-height projects panel & hides library panel
      expect(
        view.container.querySelector('[data-explorer-projects-section="true"]'),
      ).not.toBeNull();
      expect(view.container.querySelector('[data-explorer-projects-body="true"]')).not.toBeNull();
      expect(view.container.querySelector('[data-explorer-library-section="true"]')).toBeNull();

      // Project local child is nested, renders localized untitled fallback when title === "", and collapses cleanly
      const localRowEl = view.container.querySelector(
        `[data-explorer-project-children="${projAId}"] [data-explorer-local-file="${localChildId}"]`,
      );
      expect(localRowEl).not.toBeNull();
      expect(localRowEl?.textContent?.trim()).toBe('未命名图层');

      const projChildrenToggle = view.container.querySelector(
        `[data-explorer-project-toggle="${projAId}"]`,
      );
      expect(projChildrenToggle?.getAttribute('aria-expanded')).toBe('true');
      if (projChildrenToggle instanceof HTMLElement) {
        fireEvent.click(projChildrenToggle);
      }
      expect(projChildrenToggle?.getAttribute('aria-expanded')).toBe('false');
      expect(
        view.container.querySelector(`[data-explorer-project-children="${projAId}"]`),
      ).toBeNull();

      // 3. Quick-create local layer & contextual `+ 新建项目` button work on Projects tab
      const quickNewLocalBtn = view.container.querySelector(`[data-quick-new-local="${projAId}"]`);
      expect(quickNewLocalBtn).not.toBeNull();
      if (quickNewLocalBtn instanceof HTMLElement) {
        fireEvent.click(quickNewLocalBtn);
      }
      expect(onCreateLocalLayerForProject).toHaveBeenCalledWith(projAId);

      const newProjectBtn = view.container.querySelector('[data-explorer-new-project="true"]');
      expect(newProjectBtn?.getAttribute('data-explorer-new-btn')).toBe('true');
      expect(view.container.querySelector('[data-explorer-new-library-layer="true"]')).toBeNull();
      if (newProjectBtn instanceof HTMLElement) {
        fireEvent.click(newProjectBtn);
      }
      expect(onCreateProject).toHaveBeenCalledTimes(1);

      // 4. Switching to `模块库` tab mounts full-height library panel & contextual `+ 新建模块` button
      if (libraryTab instanceof HTMLElement) {
        fireEvent.click(libraryTab);
      }
      expect(libraryTab?.getAttribute('aria-selected')).toBe('true');
      expect(projectsTab?.getAttribute('aria-selected')).toBe('false');
      expect(view.container.querySelector('[data-explorer-library-section="true"]')).not.toBeNull();
      expect(view.container.querySelector('[data-explorer-library-body="true"]')).not.toBeNull();
      expect(view.container.querySelector('[data-explorer-projects-section="true"]')).toBeNull();

      const newLibraryBtn = view.container.querySelector(
        '[data-explorer-new-library-layer="true"]',
      );
      expect(newLibraryBtn?.getAttribute('data-explorer-new-btn')).toBe('true');
      expect(view.container.querySelector('[data-explorer-new-project="true"]')).toBeNull();
      if (newLibraryBtn instanceof HTMLElement) {
        fireEvent.click(newLibraryBtn);
      }
      expect(onCreateLibraryLayer).toHaveBeenCalledTimes(1);

      // 5. Quick-add base button appears only for addable library modules, not already-added bases
      const quickAddBtn = view.container.querySelector(`[data-quick-add-base="${sharedLibId}"]`);
      expect(quickAddBtn).not.toBeNull();
      expect(view.container.querySelector(`[data-quick-add-base="${alreadyBaseId}"]`)).toBeNull();
      if (quickAddBtn instanceof HTMLElement) {
        fireEvent.click(quickAddBtn);
      }
      expect(onAddBaseLayer).toHaveBeenCalledTimes(1);
      expect(onAddBaseLayer).toHaveBeenCalledWith(sharedLibId);
      // Stays on Modules tab after quick-adding to the active project stack
      expect(libraryTab?.getAttribute('aria-selected')).toBe('true');

      // 6. Searching by tag (`trpg`) filters cleanly across tabs
      const searchInput = view.container.querySelector('[data-explorer-search="true"]');
      if (searchInput instanceof HTMLInputElement) {
        fireEvent.change(searchInput, { target: { value: 'trpg' } });
      }
      await waitFor(() => {
        expect(
          view.container.querySelector(`[data-explorer-file="${sharedLibId}"]`),
        ).not.toBeNull();
        expect(view.container.querySelector(`[data-explorer-file="${alreadyBaseId}"]`)).toBeNull();
      });

      if (projectsTab instanceof HTMLElement) {
        fireEvent.click(projectsTab);
      }
      expect(view.container.querySelector(`[data-explorer-file="${projAId}"]`)).toBeNull();
      if (searchInput instanceof HTMLInputElement) {
        fireEvent.change(searchInput, { target: { value: '' } });
      }
      await waitFor(() => {
        expect(view.container.querySelector(`[data-explorer-file="${projAId}"]`)).not.toBeNull();
      });

      view.unmount();
    } finally {
      disposeBundleI18n();
      disposeLanesI18n();
      i18nCtrl.dispose();
    }
  });

  it('keeps cleared inline title empty across 300ms layers/saveBatch auto-save + onLayersPersisted catalog reload echo and persists subsequent renames', async () => {
    clearPersistedWorkspace();
    const themeCtrl = createTavernThemeService();
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeLanesI18n = i18nCtrl.service.registerResources({
      namespace: 'widgets.prompt-lanes-board',
      resources: { 'zh-CN': promptLanesZhCn, 'en-US': promptLanesEnUs },
    });
    const disposeBundleI18n = i18nCtrl.service.registerResources({
      namespace: 'features.bundle-import',
      resources: { 'zh-CN': bundleImportZhCn, 'en-US': bundleImportEnUs },
    });
    const disposeAgentI18n = i18nCtrl.service.registerResources({
      namespace: 'features.studio-agent',
      resources: { 'zh-CN': studioAgentZhCn, 'en-US': studioAgentEnUs },
    });
    const studioService = createTavernStudioService();
    const liveSession = createTavernLiveSessionBridge();
    const a2ui = {
      getSnapshot: () => ({ components: new Map(), surfaceRevision: 0 }),
      subscribe: () => () => undefined,
      registerComponent: () => () => undefined,
      resolveComponent: () => undefined,
    } as unknown as TavernA2UIService;

    const projId = parseLayerId('proj-title-clear-check');
    const initialProj: PromptLayerDef = {
      id: projId,
      version: '1.0.0',
      title: '初始项目标题',
      kind: 'vrecipe',
      tags: ['drama'],
    };

    const saveBatchPayloads: PromptLayerDef[][] = [];
    const rpc = createTavernRpcClient({
      async call(_channel, endpoint, payload) {
        if (endpoint === 'layers/previewStack') {
          return {
            ok: true,
            value: {
              linearizedLayers: [initialProj],
              folded: foldLayerStack([initialProj]),
              compiledTier0: '',
              estimatedPrefixTokens: 12,
            },
          };
        }
        if (endpoint === 'layers/saveBatch') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['layers/saveBatch'].request.parse(payload);
          saveBatchPayloads.push([...parsed.layers]);
          return {
            ok: true,
            value: { layers: [...parsed.layers] },
          };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
      },
    });

    const shellValue: TavernShellContextValue = {
      theme: themeCtrl.service,
      i18n: i18nCtrl.service,
      a2ui,
      tavernStudio: studioService,
      liveSession,
      rpc,
      remote: {} as TavernShellContextValue['remote'],
      activePanel: 'canvas',
      previousWorkspacePanel: 'canvas',
      activeSettingsSection: 'appearance',
      setActivePanel: () => undefined,
      openSettings: () => undefined,
      setSettingsSection: () => undefined,
      exitSettings: () => undefined,
      activeSessionId: undefined,
      setActiveSessionId: () => undefined,
      renderSlot: () => null,
      SessionProvider: ({ children }) => createElement('div', null, children),
    };

    const store = createLayerAlgebraStore();

    function StatefulHostHarness() {
      const [layers, setLayers] = useState<readonly PromptLayerDef[]>([initialProj]);
      return createElement(PromptLanesBoardWidget, {
        layers,
        catalogLoaded: true,
        initialRecipeId: projId,
        algebraStore: store,
        onLayersPersisted: (persisted) => {
          setLayers((prev) => {
            const byId = new Map(prev.map((layer) => [layer.id, layer]));
            for (const item of persisted) {
              byId.set(item.id, item);
            }
            return [...byId.values()];
          });
        },
      });
    }

    try {
      const view = render(
        createElement(LocalizationProvider, {
          l10n: i18nCtrl.service.getSnapshot().l10n,
          children: createElement(TavernShellProvider, {
            value: shellValue,
            children: createElement(StatefulHostHarness),
          }),
        }),
      );
      switchToEngineeringIde(view.container);

      const titleInput = await waitFor(() => {
        const el = view.container.querySelector('[data-studio-inline-title="true"]');
        expect(el).toBeInstanceOf(HTMLInputElement);
        expect((el as HTMLInputElement).value).toBe('初始项目标题');
        return el as HTMLInputElement;
      });

      // Clear title completely to ""
      fireEvent.change(titleInput, { target: { value: '' } });
      expect(titleInput.value).toBe('');

      // Wait past the 300ms layers/saveBatch debounce + parent onLayersPersisted catalog echo
      await waitFor(
        () => {
          expect(saveBatchPayloads.length).toBeGreaterThanOrEqual(1);
          expect(
            view.container.querySelector('[data-studio-autosave-status="saved"]'),
          ).not.toBeNull();
        },
        { timeout: 2500 },
      );

      // Server received fallbackTitle, parent echoed it back into `layers` prop, yet `<Input>` stays ""!
      expect(saveBatchPayloads[0]?.[0]?.title).toBe('未命名图层');
      expect(titleInput.value).toBe('');

      // Meanwhile Explorer popup tree row & Stack row display non-blank localized fallback titles
      openWorkspaceCatalog(view.container);
      const explorerRow = view.container.querySelector(`[data-explorer-file="${projId}"]`);
      expect(explorerRow?.textContent?.trim()).toBe('未命名项目');
      const selfStackBtn = view.container.querySelector('[data-select-self-layer="true"]');
      expect(selfStackBtn?.textContent).toContain('未命名图层');

      // Typing a brand-new title afterward persists cleanly
      fireEvent.change(titleInput, { target: { value: '星港全新剧场' } });
      expect(titleInput.value).toBe('星港全新剧场');
      await waitFor(
        () => {
          expect(saveBatchPayloads.length).toBeGreaterThanOrEqual(2);
          expect(saveBatchPayloads.at(-1)?.[0]?.title).toBe('星港全新剧场');
        },
        { timeout: 2500 },
      );
      expect(titleInput.value).toBe('星港全新剧场');

      // Verify external AI Copilot mutation with a non-empty title immediately overrides a cleared title
      fireEvent.change(titleInput, { target: { value: '' } });
      expect(titleInput.value).toBe('');
      store.applyExternalLayerMutations({
        mutatedLayers: [{ ...initialProj, title: 'AI 助手拟定的标题' }],
      });
      await waitFor(() => {
        expect(titleInput.value).toBe('AI 助手拟定的标题');
      });

      view.unmount();
    } finally {
      clearPersistedWorkspace();
      disposeAgentI18n();
      disposeBundleI18n();
      disposeLanesI18n();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('partitions Studio into 4 IDE zones with all left/right panel toggles exclusively in StudioBottomBar and clean top-bar action hierarchy', async () => {
    clearPersistedWorkspace();
    const themeCtrl = createTavernThemeService();
    const i18nCtrl = createTavernI18nService({ initialLocale: 'zh-CN' });
    const disposeLanesI18n = i18nCtrl.service.registerResources({
      namespace: 'widgets.prompt-lanes-board',
      resources: { 'zh-CN': promptLanesZhCn, 'en-US': promptLanesEnUs },
    });
    const disposeBundleI18n = i18nCtrl.service.registerResources({
      namespace: 'features.bundle-import',
      resources: { 'zh-CN': bundleImportZhCn, 'en-US': bundleImportEnUs },
    });
    const disposeAgentI18n = i18nCtrl.service.registerResources({
      namespace: 'features.studio-agent',
      resources: { 'zh-CN': studioAgentZhCn, 'en-US': studioAgentEnUs },
    });
    const studioService = createTavernStudioService();
    const liveSession = createTavernLiveSessionBridge();
    const a2ui = {
      getSnapshot: () => ({ components: new Map(), surfaceRevision: 0 }),
      subscribe: () => () => undefined,
      registerComponent: () => () => undefined,
      resolveComponent: () => undefined,
    } as unknown as TavernA2UIService;

    const projId = parseLayerId('proj-4zone-check');
    const proj: PromptLayerDef = {
      id: projId,
      version: '1.0.0',
      title: '四区布局测试项目',
      kind: 'vrecipe',
      tags: ['cyberpunk', 'noir'],
    };

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint) {
        if (endpoint === 'layers/previewStack') {
          return {
            ok: true,
            value: {
              linearizedLayers: [proj],
              folded: foldLayerStack([proj]),
              compiledTier0: 'System prompt text',
              estimatedPrefixTokens: 42,
            },
          };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
      },
    });

    const shellValue: TavernShellContextValue = {
      theme: themeCtrl.service,
      i18n: i18nCtrl.service,
      a2ui,
      tavernStudio: studioService,
      liveSession,
      rpc,
      remote: {} as TavernShellContextValue['remote'],
      activePanel: 'canvas',
      previousWorkspacePanel: 'canvas',
      activeSettingsSection: 'appearance',
      setActivePanel: () => undefined,
      openSettings: () => undefined,
      setSettingsSection: () => undefined,
      exitSettings: () => undefined,
      activeSessionId: undefined,
      setActiveSessionId: () => undefined,
      renderSlot: () => null,
      SessionProvider: ({ children }) => createElement('div', null, children),
    };

    try {
      const view = render(
        createElement(LocalizationProvider, {
          l10n: i18nCtrl.service.getSnapshot().l10n,
          children: createElement(TavernShellProvider, {
            value: shellValue,
            children: createElement(PromptLanesBoardWidget, {
              layers: [proj],
              catalogLoaded: true,
              initialRecipeId: projId,
            }),
          }),
        }),
      );
      switchToEngineeringIde(view.container);

      const headerBar = await waitFor(() => {
        const el = view.container.querySelector('[data-studio-header-bar="true"]');
        expect(el).not.toBeNull();
        return el as HTMLElement;
      });
      const bottomBar = view.container.querySelector('[data-studio-bottom-bar="true"]');
      expect(bottomBar).not.toBeNull();

      // 1. Top bar houses the Projects & Modules popup trigger (`[data-open-workspace-catalog="true"]`),
      // omits the accidental inline kind-mutation toggle (`[data-layer-kind-toggle]`),
      // and keeps left/right panel toggles exclusively in StudioBottomBar and zero auto-save badge
      expect(headerBar.querySelector('[data-open-workspace-catalog="true"]')).not.toBeNull();
      expect(headerBar.querySelector('[data-layer-kind-toggle]')).toBeNull();
      expect(headerBar.querySelector('[data-studio-kind-badge="vrecipe"]')).not.toBeNull();
      expect(headerBar.querySelector('[data-toggle-studio-explorer]')).toBeNull();
      expect(headerBar.querySelector('[data-toggle-stack-workbench]')).toBeNull();
      expect(headerBar.querySelector('[data-toggle-studio-agent]')).toBeNull();
      expect(headerBar.querySelector('[data-studio-autosave-status]')).toBeNull();
      expect(headerBar.querySelector('[data-header-open-workspace-git]')).toBeNull();
      expect(headerBar.querySelector('[data-open-compile-preview]')).toBeNull();

      // Compact properties icon button displays tag count badge, and clicking the quiet kind badge opens DocPropertiesDrawer containing `[data-layer-kind-toggle]`
      const docPropsBtn = headerBar.querySelector('[data-toggle-doc-properties="true"]');
      expect(docPropsBtn).not.toBeNull();
      expect(docPropsBtn?.querySelector('[data-doc-props-tag-count="2"]')).not.toBeNull();
      const kindBadgeBtn = headerBar.querySelector('[data-studio-kind-badge="vrecipe"]');
      if (kindBadgeBtn instanceof HTMLElement) {
        fireEvent.click(kindBadgeBtn);
      }
      await waitFor(() => {
        const drawer = document.querySelector('[data-doc-properties-drawer="true"]');
        expect(drawer).not.toBeNull();
        expect(drawer?.querySelector('[data-layer-kind-toggle="true"]')).not.toBeNull();
      });
      const closePropsBtn = document.querySelector('[data-doc-properties-close="true"]');
      if (closePropsBtn instanceof HTMLElement) {
        fireEvent.click(closePropsBtn);
      }

      // 2. Bottom function bar houses view-specific panel toggles + auto-save + compile summary (without duplicating the header catalog trigger)
      const catalogTriggerBtn = headerBar.querySelector('[data-open-workspace-catalog="true"]');
      const toggleStackBtn = bottomBar?.querySelector('[data-toggle-stack-workbench="true"]');
      const toggleAgentBtn = bottomBar?.querySelector('[data-toggle-studio-agent="true"]');
      const autoSaveEl = bottomBar?.querySelector('[data-studio-autosave-status="saved"]');
      const compileSummaryBtn = bottomBar?.querySelector('[data-bottom-compile-summary="true"]');
      expect(bottomBar?.querySelector('[data-toggle-studio-explorer]')).toBeNull();
      expect(catalogTriggerBtn).not.toBeNull();
      expect(toggleStackBtn).not.toBeNull();
      expect(toggleAgentBtn).not.toBeNull();
      expect(autoSaveEl).not.toBeNull();
      expect(compileSummaryBtn).not.toBeNull();

      // Default open states in IDE View: Catalog Popup=false (on-demand), Stack=true, Agent=false
      expect(catalogTriggerBtn?.getAttribute('aria-expanded')).toBe('false');
      expect(toggleStackBtn?.getAttribute('aria-pressed')).toBe('true');
      expect(toggleAgentBtn?.getAttribute('aria-pressed')).toBe('false');
      expect(view.container.querySelector('[data-studio-explorer="true"]')).toBeNull();
      expect(view.container.querySelector('[data-stack-workbench-pane="true"]')).not.toBeNull();

      // Toggle Projects & Modules popup on & back off via StudioHeaderBar's canonical trigger
      if (catalogTriggerBtn instanceof HTMLElement) {
        fireEvent.click(catalogTriggerBtn);
      }
      expect(catalogTriggerBtn?.getAttribute('aria-expanded')).toBe('true');
      expect(view.container.querySelector('[data-studio-explorer="true"]')).not.toBeNull();
      expect(
        view.container.querySelector('[data-workspace-catalog-popover="true"]'),
      ).not.toBeNull();
      if (catalogTriggerBtn instanceof HTMLElement) {
        fireEvent.click(catalogTriggerBtn);
      }
      expect(catalogTriggerBtn?.getAttribute('aria-expanded')).toBe('false');
      expect(view.container.querySelector('[data-studio-explorer="true"]')).toBeNull();

      // Toggle Left Layer Stack Workbench off & back on in-session without persisting closed flags
      if (toggleStackBtn instanceof HTMLElement) {
        fireEvent.click(toggleStackBtn);
      }
      expect(toggleStackBtn?.getAttribute('aria-pressed')).toBe('false');
      expect(view.container.querySelector('[data-stack-workbench-pane="true"]')).toBeNull();
      expect(readPersistedWorkspace()?.stackWorkbenchOpen).toBeUndefined();
      if (toggleStackBtn instanceof HTMLElement) {
        fireEvent.click(toggleStackBtn);
      }
      expect(toggleStackBtn?.getAttribute('aria-pressed')).toBe('true');
      expect(view.container.querySelector('[data-stack-workbench-pane="true"]')).not.toBeNull();
      expect(readPersistedWorkspace()?.stackWorkbenchOpen).toBeUndefined();

      // Toggle Right AI Copilot sidebar on & back off
      if (toggleAgentBtn instanceof HTMLElement) {
        fireEvent.click(toggleAgentBtn);
      }
      expect(toggleAgentBtn?.getAttribute('aria-pressed')).toBe('true');
      expect(view.container.querySelector('[data-studio-agent-pane="true"]')).not.toBeNull();
      if (toggleAgentBtn instanceof HTMLElement) {
        fireEvent.click(toggleAgentBtn);
      }
      expect(toggleAgentBtn?.getAttribute('aria-pressed')).toBe('false');
      expect(view.container.querySelector('[data-studio-agent-pane="true"]')).toBeNull();

      // Switching to Agentic View keeps StudioBottomBar active with Project Structure toggle, no duplicate catalog trigger, and hides redundant AI dock toggle
      const agenticBtn = headerBar.querySelector('[data-studio-view-mode="agentic"]');
      if (agenticBtn instanceof HTMLElement) {
        fireEvent.click(agenticBtn);
      }
      expect(headerBar.querySelector('[data-open-workspace-catalog="true"]')).not.toBeNull();
      expect(bottomBar?.querySelector('[data-toggle-studio-explorer]')).toBeNull();
      expect(bottomBar?.querySelector('[data-toggle-agentic-tree="true"]')).not.toBeNull();
      expect(bottomBar?.querySelector('[data-toggle-studio-agent="true"]')).toBeNull();

      view.unmount();

      // Re-mounting even when stale `explorerOpen: false` & `stackWorkbenchOpen: false` exist in storage
      // MUST still open 叠加层栈 (`[data-stack-workbench-pane="true"]`) by default while keeping the popup closed
      expect(WORKSPACE_STORAGE_KEY).toBe('virtualism.ide.workspace.v2');
      writePersistedWorkspace({
        activeRootId: projId,
        focus: { kind: 'self' },
        activeTab: 'sections',
        explorerOpen: false,
        stackWorkbenchOpen: false,
      });

      const remountedView = render(
        createElement(LocalizationProvider, {
          l10n: i18nCtrl.service.getSnapshot().l10n,
          children: createElement(TavernShellProvider, {
            value: shellValue,
            children: createElement(PromptLanesBoardWidget, {
              layers: [proj],
              catalogLoaded: true,
              initialRecipeId: projId,
            }),
          }),
        }),
      );
      switchToEngineeringIde(remountedView.container);

      await waitFor(() => {
        expect(remountedView.container.querySelector('[data-studio-explorer="true"]')).toBeNull();
        expect(
          remountedView.container.querySelector('[data-stack-workbench-pane="true"]'),
        ).not.toBeNull();
      });
      const remountedHeaderBar = remountedView.container.querySelector(
        '[data-studio-header-bar="true"]',
      );
      const remountedBottomBar = remountedView.container.querySelector(
        '[data-studio-bottom-bar="true"]',
      );
      expect(
        remountedHeaderBar
          ?.querySelector('[data-open-workspace-catalog="true"]')
          ?.getAttribute('aria-expanded'),
      ).toBe('false');
      expect(remountedBottomBar?.querySelector('[data-toggle-studio-explorer]')).toBeNull();
      expect(
        remountedBottomBar
          ?.querySelector('[data-toggle-stack-workbench="true"]')
          ?.getAttribute('aria-pressed'),
      ).toBe('true');

      remountedView.unmount();
    } finally {
      clearPersistedWorkspace();
      disposeAgentI18n();
      disposeBundleI18n();
      disposeLanesI18n();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('plans atomic project-self extraction, local-layer linking, dependency-flattened copies, and custom folder persistence cleanly', () => {
    const baseLore: PromptLayerDef = {
      id: parseLayerId('base-lore'),
      version: '1.0.0',
      title: 'Base Lore',
      kind: 'vlayer',
      sections: {
        'world:base': { slot: 'preamble', content: 'Ancient mist harbor.' },
      },
      triggers: {
        'trig-bell': { anchors: ['bell'], content: 'Harbor bell rings thrice.' },
      },
      state: {
        fieldsPatch: {
          fogLevel: { kind: 'integer', min: 0, max: 10, visibility: 'public' },
        },
        initialStateMerge: { fogLevel: 3 },
      },
    };

    const localLayer: PromptLayerDef = {
      id: parseLayerId('local-weather'),
      version: '1.0.0',
      title: 'Harbor Weather',
      kind: 'vlayer',
      ownerProjectId: parseLayerId('proj-mist'),
      sections: {
        'env:weather': { slot: 'body', content: 'Freezing sleet lashes the pier.' },
      },
    };

    const project: PromptLayerDef = {
      id: parseLayerId('proj-mist'),
      version: '1.0.0',
      title: 'Mistport Chronicles',
      kind: 'vrecipe',
      includes: [baseLore.id, localLayer.id],
      sections: {
        'story:hook': { slot: 'postamble', content: 'A lantern flickers on Pier 9.' },
      },
      triggers: {
        'trig-lantern': { anchors: ['lantern'], content: 'The wick burns blue.' },
      },
      state: {
        initialStateMerge: { fogLevel: 7 },
      },
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.dramaXml]: true,
      },
      tables: {
        clues: { pier9: 'silver-key' },
      },
      scripts: {
        'calc-fog': { id: 'calc-fog', code: 'return state.fogLevel + 1;' },
      },
      sandboxUi: {
        title: 'Fog Meter',
        html: '<div>Fog</div>',
        mode: 'hud',
      },
      permissions: {
        storage: true,
      },
    };

    const catalog = [baseLore, localLayer, project];
    const foldedBefore = foldLayerStack([baseLore, localLayer, project]);

    // 1. Extract project `★ Self` into standalone `vlayer` and mount onto `project.includes`
    const selfPlan = buildSaveModulePlan(
      {
        kind: 'project-self',
        project,
        meta: {
          id: parseLayerId('mod-mist-hook'),
          title: 'Mist Hook Module',
          folder: 'worlds/mistport',
          tags: ['mystery', 'intro'],
        },
        extractAndMount: true,
      },
      catalog,
    );
    expect(selfPlan.newModule.kind).toBe('vlayer');
    expect(selfPlan.newModule.includes).toBeUndefined();
    expect(selfPlan.newModule.ownerProjectId).toBeUndefined();
    expect(selfPlan.newModule.folder).toBe('worlds/mistport');
    expect(selfPlan.newModule.tags).toEqual(['mystery', 'intro']);
    expect(selfPlan.layersToSave).toHaveLength(2);
    const updatedProj = selfPlan.layersToSave[1];
    expect(updatedProj).toBeDefined();
    if (updatedProj !== undefined) {
      expect(updatedProj.includes).toEqual([baseLore.id, localLayer.id, selfPlan.newModule.id]);
      expect(hasOwnLayerPatches(updatedProj)).toBe(false);
      const foldedAfter = foldLayerStack([baseLore, localLayer, selfPlan.newModule, updatedProj]);
      expect(foldedAfter.sections).toEqual(foldedBefore.sections);
      expect(foldedAfter.triggers).toEqual(foldedBefore.triggers);
      expect(foldedAfter.initialWorldState).toEqual(foldedBefore.initialWorldState);
      expect(foldedAfter.capabilities).toEqual(foldedBefore.capabilities);
      expect(foldedAfter.tables).toEqual(foldedBefore.tables);
      expect(foldedAfter.scripts).toEqual(foldedBefore.scripts);
      expect(foldedAfter.sandboxUi).toEqual(foldedBefore.sandboxUi);
      expect(foldedAfter.permissions).toEqual(foldedBefore.permissions);
    }

    // 2. Link local layer -> replaces localLayer.id in project.includes and schedules delete
    const linkPlan = buildSaveModulePlan(
      {
        kind: 'local-layer',
        projectId: project.id,
        layer: localLayer,
        meta: {
          id: parseLayerId('mod-weather'),
          title: 'Shared Harbor Weather',
          folder: 'mechanics/weather',
          tags: ['weather'],
        },
        linkToCurrentProject: true,
      },
      catalog,
    );
    expect(linkPlan.newModule.ownerProjectId).toBeUndefined();
    expect(linkPlan.newModule.kind).toBe('vlayer');
    expect(linkPlan.layerIdToDelete).toBe(localLayer.id);
    expect(linkPlan.layersToSave[1]?.includes).toEqual([baseLore.id, linkPlan.newModule.id]);

    // 3. Flatten dependencies into a standalone single-layer module via `layer-copy`
    const mergedCopyPlan = buildSaveModulePlan(
      {
        kind: 'layer-copy',
        sourceLayer: project,
        meta: {
          id: parseLayerId('mod-mist-all-in-one'),
          title: 'Mistport All-in-One',
        },
        mergeDependencies: true,
      },
      catalog,
    );
    expect(mergedCopyPlan.newModule.includes).toBeUndefined();
    expect(mergedCopyPlan.newModule.kind).toBe('vlayer');
    const foldedMaterialized = foldLayerStack([mergedCopyPlan.newModule]);
    expect(foldedMaterialized.sections.map((s) => ({ id: s.id, content: s.content }))).toEqual(
      foldedBefore.sections.map((s) => ({ id: s.id, content: s.content })),
    );
    expect(foldedMaterialized.triggers.map((t) => t.id)).toEqual(
      foldedBefore.triggers.map((t) => t.id),
    );
    expect(foldedMaterialized.initialWorldState).toEqual(foldedBefore.initialWorldState);
    expect(
      materializeFoldedToModule(foldedBefore, { id: parseLayerId('mat-check'), title: 'Check' })
        .kind,
    ).toBe('vlayer');

    // 4. Custom folders persist & normalize cleanly via workspace-persistence
    clearPersistedWorkspace();
    writePersistedWorkspace({
      customProjectFolders: [' campaigns/noir/ ', 'campaigns/noir', 'sci-fi'],
      customLibraryFolders: ['mechanics/dice', '  '],
    });
    const persisted = readPersistedWorkspace();
    expect(persisted?.customProjectFolders).toEqual(['campaigns/noir', 'sci-fi']);
    expect(persisted?.customLibraryFolders).toEqual(['mechanics/dice']);
    clearPersistedWorkspace();
  });

  it('supports SaveModuleDialog for Project self-layer extraction and local-layer promotion with linking', async () => {
    clearPersistedWorkspace();
    const themeCtrl = createTavernThemeService();
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeLanesI18n = i18nCtrl.service.registerResources({
      namespace: 'widgets.prompt-lanes-board',
      resources: { 'en-US': promptLanesEnUs, 'zh-CN': promptLanesZhCn },
    });
    const disposeBundleI18n = i18nCtrl.service.registerResources({
      namespace: 'features.bundle-import',
      resources: { 'en-US': bundleImportEnUs, 'zh-CN': bundleImportZhCn },
    });
    const disposeAgentI18n = i18nCtrl.service.registerResources({
      namespace: 'features.studio-agent',
      resources: { 'en-US': studioAgentEnUs, 'zh-CN': studioAgentZhCn },
    });
    const studioService = createTavernStudioService();
    const liveSession = createTavernLiveSessionBridge();
    const a2ui: TavernA2UIService = {
      getSnapshot: () => ({ revision: 0, componentNames: [] }),
      subscribe: () => () => undefined,
      registerCatalogComponent: () => () => undefined,
      getComponent: () => undefined,
      listComponentNames: () => [],
    };

    const projId = parseLayerId('proj-save-mod');
    const localId = parseLayerId('local-weather-1');
    const existingLibId = parseLayerId('lib-tone-1');

    const db = new Map<string, PromptLayerDef>([
      [
        existingLibId,
        {
          id: existingLibId,
          version: '1.0.0',
          title: 'Gothic Tone',
          kind: 'vlayer',
          folder: 'styles/gothic',
          sections: {
            'style:gothic': { slot: 'preamble', content: 'Candlelit shadows.' },
          },
        },
      ],
      [
        localId,
        {
          id: localId,
          version: '1.0.0',
          title: 'Storm Weather Local',
          kind: 'vlayer',
          ownerProjectId: projId,
          sections: {
            'env:storm': { slot: 'body', content: 'Thunder rolls across the bay.' },
          },
        },
      ],
      [
        projId,
        {
          id: projId,
          version: '1.0.0',
          title: 'Harbor Saga',
          kind: 'vrecipe',
          includes: [existingLibId, localId],
          sections: {
            'self:hook': { slot: 'postamble', content: 'A stranger knocks at midnight.' },
          },
        },
      ],
    ]);

    const saveBatchCalls: (readonly PromptLayerDef[])[] = [];
    const deleteCalls: string[] = [];

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint, payload) {
        if (endpoint === 'layers/save') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['layers/save'].request.parse(payload);
          db.set(parsed.layer.id, parsed.layer);
          return { ok: true, value: { layer: parsed.layer } };
        }
        if (endpoint === 'layers/saveBatch') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['layers/saveBatch'].request.parse(payload);
          saveBatchCalls.push(parsed.layers);
          for (const layer of parsed.layers) {
            db.set(layer.id, layer);
          }
          return { ok: true, value: { layers: [...parsed.layers] } };
        }
        if (endpoint === 'layers/delete') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['layers/delete'].request.parse(payload);
          deleteCalls.push(parsed.layerId);
          db.delete(parsed.layerId);
          return { ok: true, value: { deleted: true, layerId: parsed.layerId } };
        }
        if (endpoint === 'layers/previewStack') {
          return {
            ok: true,
            value: {
              linearizedLayers: [...db.values()],
              folded: foldLayerStack([...db.values()]),
              compiledTier0: 'Compiled',
              estimatedPrefixTokens: 64,
            },
          };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
      },
    });

    const shellValue: TavernShellContextValue = {
      theme: themeCtrl.service,
      i18n: i18nCtrl.service,
      a2ui,
      tavernStudio: studioService,
      liveSession,
      rpc,
      remote: {} as TavernShellContextValue['remote'],
      activePanel: 'canvas',
      previousWorkspacePanel: 'canvas',
      activeSettingsSection: 'appearance',
      setActivePanel: () => undefined,
      openSettings: () => undefined,
      setSettingsSection: () => undefined,
      exitSettings: () => undefined,
      activeSessionId: undefined,
      setActiveSessionId: () => undefined,
      renderSlot: () => null,
      SessionProvider: ({ children }) => createElement('div', null, children),
    };

    try {
      const store = createLayerAlgebraStore();
      const view = render(
        createElement(LocalizationProvider, {
          l10n: i18nCtrl.service.getSnapshot().l10n,
          children: createElement(TavernShellProvider, {
            value: shellValue,
            children: createElement(PromptLanesBoardWidget, {
              layers: [...db.values()],
              catalogLoaded: true,
              initialRecipeId: projId,
              algebraStore: store,
            }),
          }),
        }),
      );
      switchToEngineeringIde(view.container);

      const foldedBeforeExtract = store.getSnapshot().folded;

      // 1. Both LayerEditorView and StackWorkbenchPane expose Save Self Layer as Module
      const saveSelfBtn = await waitFor(() => {
        const btn = view.container.querySelector('[data-save-self-as-module="true"]');
        expect(btn).toBeInstanceOf(HTMLButtonElement);
        if (!(btn instanceof HTMLButtonElement)) {
          throw new Error('Expected save-self button');
        }
        expect(btn.disabled).toBe(false);
        return btn;
      });
      expect(view.container.querySelector('[data-stack-save-self-module="true"]')).not.toBeNull();
      expect(
        view.container.querySelector(`[data-stack-save-local-module="${localId}"]`),
      ).not.toBeNull();

      // Open SaveModuleDialog for Project `★ Self`
      fireEvent.click(saveSelfBtn);
      const selfDialog = await waitFor(() => {
        const dlg = document.querySelector('[data-save-module-dialog="true"]');
        expect(dlg).toBeInstanceOf(HTMLElement);
        if (!(dlg instanceof HTMLElement)) {
          throw new Error('Expected SaveModuleDialog');
        }
        expect(dlg.getAttribute('data-save-module-kind')).toBe('project-self');
        return dlg;
      });

      const titleInput = selfDialog.querySelector('[data-save-module-title-input="true"]');
      if (titleInput instanceof HTMLInputElement) {
        fireEvent.change(titleInput, { target: { value: 'Midnight Hook Brick' } });
      }
      const folderPill = selfDialog.querySelector('[data-save-module-folder-pill="styles/gothic"]');
      expect(folderPill).not.toBeNull();
      if (folderPill instanceof HTMLElement) {
        fireEvent.click(folderPill);
      }
      const extractCb = selfDialog.querySelector('[data-save-module-extract-checkbox="true"]');
      expect(extractCb instanceof HTMLInputElement && extractCb.checked).toBe(true);

      const submitBtn = selfDialog.querySelector('[data-save-module-submit="true"]');
      if (submitBtn instanceof HTMLElement) {
        fireEvent.click(submitBtn);
      }

      await waitFor(() => {
        expect(document.querySelector('[data-save-module-dialog="true"]')).toBeNull();
        expect(saveBatchCalls).toHaveLength(1);
      });

      // Verify new shared module extracted, mounted on project, self patches cleared, folded identical!
      const savedSelfBatch = saveBatchCalls[0];
      expect(savedSelfBatch).toHaveLength(2);
      const extractedMod = savedSelfBatch?.[0];
      const updatedProj = savedSelfBatch?.[1];
      expect(extractedMod?.kind).toBe('vlayer');
      expect(extractedMod?.folder).toBe('styles/gothic');
      expect(extractedMod?.includes).toBeUndefined();
      expect(extractedMod?.sections?.['self:hook']?.content).toBe('A stranger knocks at midnight.');
      expect(updatedProj?.id).toBe(projId);
      expect(updatedProj?.includes).toEqual([existingLibId, localId, extractedMod?.id]);
      expect(updatedProj !== undefined && hasOwnLayerPatches(updatedProj)).toBe(false);
      expect(store.getSnapshot().folded.sections).toEqual(foldedBeforeExtract.sections);
      const updatedSaveSelfBtn = view.container.querySelector('[data-save-self-as-module="true"]');
      expect(updatedSaveSelfBtn instanceof HTMLButtonElement && updatedSaveSelfBtn.disabled).toBe(
        true,
      );

      // 2. Focus Project-Local Layer and promote/link it via SaveModuleDialog
      const localStackBtn = view.container.querySelector(`[data-select-layer="${localId}"]`);
      expect(localStackBtn).not.toBeNull();
      if (localStackBtn instanceof HTMLElement) {
        fireEvent.click(localStackBtn);
      }
      const saveLocalBtn = await waitFor(() => {
        const btn = view.container.querySelector(`[data-save-local-as-module="${localId}"]`);
        expect(btn).toBeInstanceOf(HTMLElement);
        if (!(btn instanceof HTMLElement)) {
          throw new Error('Expected save-local button');
        }
        return btn;
      });
      fireEvent.click(saveLocalBtn);

      const localDialog = await waitFor(() => {
        const dlg = document.querySelector('[data-save-module-dialog="true"]');
        expect(dlg).toBeInstanceOf(HTMLElement);
        if (!(dlg instanceof HTMLElement)) {
          throw new Error('Expected local SaveModuleDialog');
        }
        expect(dlg.getAttribute('data-save-module-kind')).toBe('local-layer');
        return dlg;
      });
      const localTitleInput = localDialog.querySelector('[data-save-module-title-input="true"]');
      if (localTitleInput instanceof HTMLInputElement) {
        fireEvent.change(localTitleInput, { target: { value: 'Reusable Storm Weather' } });
      }
      const localFolderInput = localDialog.querySelector('[data-save-module-folder-input="true"]');
      if (localFolderInput instanceof HTMLInputElement) {
        fireEvent.change(localFolderInput, { target: { value: 'mechanics/weather' } });
      }
      const localTagInput = localDialog.querySelector('[data-save-module-tag-input="true"]');
      if (localTagInput instanceof HTMLInputElement) {
        fireEvent.change(localTagInput, { target: { value: 'weather, storm' } });
        fireEvent.keyDown(localTagInput, { key: 'Enter' });
      }
      const linkCb = localDialog.querySelector('[data-save-module-link-checkbox="true"]');
      expect(linkCb instanceof HTMLInputElement && linkCb.checked).toBe(true);

      const localSubmitBtn = localDialog.querySelector('[data-save-module-submit="true"]');
      if (localSubmitBtn instanceof HTMLElement) {
        fireEvent.click(localSubmitBtn);
      }

      await waitFor(() => {
        expect(document.querySelector('[data-save-module-dialog="true"]')).toBeNull();
        expect(saveBatchCalls).toHaveLength(2);
        expect(deleteCalls).toContain(localId);
      });

      const promotedMod = saveBatchCalls[1]?.[0];
      const relinkedProj = saveBatchCalls[1]?.[1];
      expect(promotedMod?.ownerProjectId).toBeUndefined();
      expect(promotedMod?.folder).toBe('mechanics/weather');
      expect(promotedMod?.tags).toEqual(['weather', 'storm']);
      expect(relinkedProj?.includes).toEqual([existingLibId, promotedMod?.id, extractedMod?.id]);

      // Focus switched cleanly to BaseLayerReadonlyView with `[data-save-base-as-module]` action
      await waitFor(() => {
        expect(
          view.container.querySelector(`[data-save-base-as-module="${promotedMod?.id ?? ''}"]`),
        ).not.toBeNull();
      });

      view.unmount();
    } finally {
      clearPersistedWorkspace();
      disposeAgentI18n();
      disposeBundleI18n();
      disposeLanesI18n();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('supports creating persistent folders, subfolders, quick-creating projects in folders, drag-dropping projects into folders, and deleting empty folders in Projects view', async () => {
    clearPersistedWorkspace();
    const themeCtrl = createTavernThemeService();
    const i18nCtrl = createTavernI18nService({ initialLocale: 'en-US' });
    const disposeLanesI18n = i18nCtrl.service.registerResources({
      namespace: 'widgets.prompt-lanes-board',
      resources: { 'en-US': promptLanesEnUs, 'zh-CN': promptLanesZhCn },
    });
    const disposeBundleI18n = i18nCtrl.service.registerResources({
      namespace: 'features.bundle-import',
      resources: { 'en-US': bundleImportEnUs, 'zh-CN': bundleImportZhCn },
    });
    const disposeAgentI18n = i18nCtrl.service.registerResources({
      namespace: 'features.studio-agent',
      resources: { 'en-US': studioAgentEnUs, 'zh-CN': studioAgentZhCn },
    });
    const studioService = createTavernStudioService();
    const liveSession = createTavernLiveSessionBridge();
    const a2ui: TavernA2UIService = {
      getSnapshot: () => ({ revision: 0, componentNames: [] }),
      subscribe: () => () => undefined,
      registerCatalogComponent: () => () => undefined,
      getComponent: () => undefined,
      listComponentNames: () => [],
    };

    const rootProjId = parseLayerId('proj-root-noir');
    const rootProj: PromptLayerDef = {
      id: rootProjId,
      version: '1.0.0',
      title: 'Noir Detective',
      kind: 'vrecipe',
    };

    const savedLayers: PromptLayerDef[] = [];
    const moveFolderCalls: { readonly layerIds: readonly string[]; readonly folder: string }[] = [];

    const rpc = createTavernRpcClient({
      async call(_channel, endpoint, payload) {
        if (endpoint === 'layers/save') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['layers/save'].request.parse(payload);
          savedLayers.push(parsed.layer);
          return { ok: true, value: { layer: parsed.layer } };
        }
        if (endpoint === 'layers/moveFolder') {
          const parsed = VIRTUALISM_RPC_SCHEMAS['layers/moveFolder'].request.parse(payload);
          moveFolderCalls.push({ layerIds: [...parsed.layerIds], folder: parsed.folder });
          return {
            ok: true,
            value: {
              updatedCount: parsed.layerIds.length,
              ...(parsed.folder.length > 0 ? { folder: parsed.folder } : {}),
            },
          };
        }
        if (endpoint === 'layers/previewStack') {
          return {
            ok: true,
            value: {
              linearizedLayers: [rootProj],
              folded: foldLayerStack([rootProj]),
              compiledTier0: '',
              estimatedPrefixTokens: 0,
            },
          };
        }
        return { ok: false, error: { code: 'UNKNOWN', message: endpoint, details: {} } };
      },
    });

    const shellValue: TavernShellContextValue = {
      theme: themeCtrl.service,
      i18n: i18nCtrl.service,
      a2ui,
      tavernStudio: studioService,
      liveSession,
      rpc,
      remote: {} as TavernShellContextValue['remote'],
      activePanel: 'canvas',
      previousWorkspacePanel: 'canvas',
      activeSettingsSection: 'appearance',
      setActivePanel: () => undefined,
      openSettings: () => undefined,
      setSettingsSection: () => undefined,
      exitSettings: () => undefined,
      activeSessionId: undefined,
      setActiveSessionId: () => undefined,
      renderSlot: () => null,
      SessionProvider: ({ children }) => createElement('div', null, children),
    };

    try {
      const renderBoard = () =>
        render(
          createElement(LocalizationProvider, {
            l10n: i18nCtrl.service.getSnapshot().l10n,
            children: createElement(TavernShellProvider, {
              value: shellValue,
              children: createElement(PromptLanesBoardWidget, {
                layers: [rootProj],
                catalogLoaded: true,
                initialRecipeId: rootProjId,
              }),
            }),
          }),
        );

      const view1 = renderBoard();
      switchToEngineeringIde(view1.container);
      openWorkspaceCatalog(view1.container);

      // 1. Click dedicated FolderPlus toolbar button in `My Projects`
      const quickFolderBtn = await waitFor(() => {
        const btn = view1.container.querySelector('[data-explorer-quick-new-folder="true"]');
        expect(btn).toBeInstanceOf(HTMLElement);
        if (!(btn instanceof HTMLElement)) {
          throw new Error('Expected quick new folder button');
        }
        return btn;
      });
      fireEvent.click(quickFolderBtn);

      const folderInput = await waitFor(() => {
        const input = view1.container.querySelector('[data-explorer-new-folder-input="true"]');
        expect(input).toBeInstanceOf(HTMLInputElement);
        if (!(input instanceof HTMLInputElement)) {
          throw new Error('Expected new folder input');
        }
        return input;
      });
      fireEvent.change(folderInput, { target: { value: 'campaigns/noir' } });
      const confirmBtn = view1.container.querySelector('[data-explorer-new-folder-confirm="true"]');
      if (confirmBtn instanceof HTMLElement) {
        fireEvent.click(confirmBtn);
      }

      await waitFor(() => {
        expect(
          view1.container.querySelector('[data-explorer-folder="campaigns/noir"]'),
        ).not.toBeNull();
        expect(readPersistedWorkspace()?.customProjectFolders).toContain('campaigns/noir');
      });

      // 2. Create nested subfolder via folder row quick action (`data-folder-new-subfolder`)
      const newSubBtn = view1.container.querySelector(
        '[data-folder-new-subfolder="campaigns/noir"]',
      );
      expect(newSubBtn).not.toBeNull();
      if (newSubBtn instanceof HTMLElement) {
        fireEvent.click(newSubBtn);
      }
      const subInput = view1.container.querySelector('[data-explorer-new-folder-input="true"]');
      expect(subInput).toBeInstanceOf(HTMLInputElement);
      if (subInput instanceof HTMLInputElement) {
        expect(subInput.value).toBe('campaigns/noir/');
        fireEvent.change(subInput, { target: { value: 'campaigns/noir/act-1' } });
        fireEvent.keyDown(subInput, { key: 'Enter' });
      }

      await waitFor(() => {
        expect(
          view1.container.querySelector('[data-explorer-folder="campaigns/noir/act-1"]'),
        ).not.toBeNull();
        expect(readPersistedWorkspace()?.customProjectFolders).toContain('campaigns/noir/act-1');
      });

      // 3. Unmount and remount -> empty custom folders survive reload
      view1.unmount();
      const view2 = renderBoard();
      openWorkspaceCatalog(view2.container);
      await waitFor(() => {
        expect(
          view2.container.querySelector('[data-explorer-folder="campaigns/noir"]'),
        ).not.toBeNull();
        expect(
          view2.container.querySelector('[data-explorer-folder="campaigns/noir/act-1"]'),
        ).not.toBeNull();
      });

      // 4. Delete empty leaf subfolder via Trash2 quick button
      const deleteLeafBtn = view2.container.querySelector(
        '[data-delete-empty-folder="campaigns/noir/act-1"]',
      );
      expect(deleteLeafBtn).not.toBeNull();
      if (deleteLeafBtn instanceof HTMLElement) {
        fireEvent.click(deleteLeafBtn);
      }
      await waitFor(() => {
        expect(
          view2.container.querySelector('[data-explorer-folder="campaigns/noir/act-1"]'),
        ).toBeNull();
        expect(readPersistedWorkspace()?.customProjectFolders).toEqual(['campaigns/noir']);
      });

      // 5. Drag root project and drop onto `campaigns/noir` folder row -> calls `layers/moveFolder`
      const draggableRow = view2.container.querySelector(
        `[data-explorer-file-row="${rootProjId}"] > [draggable="true"]`,
      );
      const targetFolderRow = view2.container.querySelector(
        '[data-explorer-folder-row="campaigns/noir"]',
      );
      expect(draggableRow).not.toBeNull();
      expect(targetFolderRow).not.toBeNull();
      if (draggableRow instanceof HTMLElement && targetFolderRow instanceof HTMLElement) {
        fireEvent.dragStart(draggableRow);
        fireEvent.dragOver(targetFolderRow);
        fireEvent.drop(targetFolderRow);
      }
      await waitFor(() => {
        expect(moveFolderCalls).toEqual([{ layerIds: [rootProjId], folder: 'campaigns/noir' }]);
      });

      // 6. Quick-create a brand-new Project directly inside `campaigns/noir` via template picker dialog
      const quickCreateBtn = view2.container.querySelector(
        '[data-folder-quick-create="campaigns/noir"]',
      );
      expect(quickCreateBtn).not.toBeNull();
      if (quickCreateBtn instanceof HTMLElement) {
        fireEvent.click(quickCreateBtn);
      }
      const confirmTplBtn = await waitFor(() => {
        const btn = document.querySelector('[data-project-template-confirm="true"]');
        expect(btn).toBeInstanceOf(HTMLElement);
        return btn as HTMLElement;
      });
      fireEvent.click(confirmTplBtn);
      await waitFor(() => {
        expect(savedLayers).toHaveLength(1);
        expect(savedLayers[0]?.kind).toBe('vrecipe');
        expect(savedLayers[0]?.folder).toBe('campaigns/noir');
      });

      view2.unmount();
    } finally {
      clearPersistedWorkspace();
      disposeAgentI18n();
      disposeBundleI18n();
      disposeLanesI18n();
      i18nCtrl.dispose();
      themeCtrl.dispose();
    }
  });

  it('maintains 100% Fluent message key parity between prompt-lanes-board zh-CN.ftl and en-US.ftl', () => {
    const collectKeys = (source: string): string[] => {
      const resource = new FluentResource(source);
      const keys: string[] = [];
      for (const entry of resource.body) {
        keys.push(entry.id);
        for (const attrName of Object.keys(entry.attributes)) {
          keys.push(`${entry.id}.${attrName}`);
        }
      }
      return keys.sort();
    };
    expect(collectKeys(promptLanesZhCn)).toEqual(collectKeys(promptLanesEnUs));
  });
});
