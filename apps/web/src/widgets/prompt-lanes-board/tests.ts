import {
  BUILTIN_CAPABILITY_IDS,
  foldLayerStack,
  type PromptLayerDef,
  parseCharacterId,
  parseLayerId,
  promptLayerDefSchema,
  readCastCapability,
  readOpeningsCapability,
  SLUG_ID_PATTERN,
} from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import { matchesCatalogFilter } from './model/archetypes.ts';
import {
  buildMultiActorCapabilityConfig,
  filterPublicWorldState,
  readMultiActorMaxTurns,
  setCastPlayerPersonaInConfig,
  upsertCastActorInConfig,
  upsertOpeningInConfig,
} from './model/capability-editors.ts';
import {
  buildCollapsibleStackTree,
  extractCrossLayerOverrides,
  wouldCreateIncludeCycle,
} from './model/geometric-matrix.ts';
import {
  createLayerAlgebraStore,
  DRAFT_TWEAK_LAYER_ID,
  deriveLayerSlugId,
  validateTier0Eligibility,
} from './model/layer-algebra-store.ts';
import {
  computeCapabilityDiffs,
  computeLineDiff,
  computeSectionDiffs,
  computeSingleLayerStateTreeDiff,
  computeStackTreeDiff,
  computeStateTreeDiff,
  computeTriggerDiffs,
} from './model/tree-diff.ts';
import { computeStackDropTargetIndex } from './ui/stack-workbench-pane.tsx';

describe('widgets/prompt-lanes-board layer-algebra-store', () => {
  const loreLayer: PromptLayerDef = {
    id: parseLayerId('mistport-lore'),
    version: '1.0.0',
    title: 'Mistport Lore',
    archetype: 'lore',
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
    archetype: 'story',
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
    archetype: 'tweak',
    sections: {
      'world:tone': { mode: 'replace', content: 'Warm nostalgic harbor dusk.' },
    },
  };

  const tweakB: PromptLayerDef = {
    id: parseLayerId('tweak-noir'),
    version: '1.0.0',
    title: 'Noir Tone Tweak',
    archetype: 'tweak',
    sections: {
      'world:tone': { mode: 'replace', content: 'Hardboiled midnight noir.' },
    },
  };

  const companionLayer: PromptLayerDef = {
    id: parseLayerId('lin-wan-companion'),
    version: '1.0.0',
    title: 'Lin Wan Companion',
    archetype: 'persona',
    sections: {
      'persona:core': { order: 100, title: 'Persona', content: 'Gentle late-night companion.' },
    },
  };

  it('treats all explicit layers homogeneously (zero base vs extra split), tracks includedBy, and reorders any layer under Last-Write-Wins', () => {
    expect(validateTier0Eligibility('x', 'Static prose').ok).toBe(true);
    expect(validateTier0Eligibility('x', 'Roll {{dice 1d20}}').ok).toBe(false);
    expect(validateTier0Eligibility('x', 'Static', 'state.hp < 5').ok).toBe(false);

    const store = createLayerAlgebraStore();
    store.loadCatalog([loreLayer, storyLayer, tweakA, tweakB, companionLayer], [storyLayer.id]);

    // `storyLayer` auto-expands `mistport-lore` below it and records `includedBy`
    expect(store.getSnapshot().entryLayerIds).toEqual([storyLayer.id]);
    expect(store.getSnapshot().includedBy[loreLayer.id]).toEqual([storyLayer.id]);
    expect(store.getSnapshot().linearizedLayers.map((l) => l.id)).toEqual([
      loreLayer.id,
      storyLayer.id,
    ]);
    expect(store.getSnapshot().folded.sections.map((s) => s.id)).toEqual([
      'world:tone',
      'story:premise',
    ]);

    // Push tweakA then tweakB -> tweakB sits on top and wins
    store.pushLayer(tweakA.id);
    store.pushLayer(tweakB.id);
    expect(store.getSnapshot().entryLayerIds).toEqual([storyLayer.id, tweakA.id, tweakB.id]);
    expect(store.getSnapshot().folded.sections[0]?.content).toBe('Hardboiled midnight noir.');
    expect(store.getSnapshot().folded.provenance.sections['world:tone']).toMatchObject({
      originLayerId: loreLayer.id,
      winningLayerId: tweakB.id,
      active: true,
    });

    // Move tweakA up -> tweakA now sits above tweakB and wins; even storyLayer can move freely!
    store.moveLayer(tweakA.id, 'up');
    expect(store.getSnapshot().entryLayerIds).toEqual([storyLayer.id, tweakB.id, tweakA.id]);
    expect(store.getSnapshot().folded.sections[0]?.content).toBe('Warm nostalgic harbor dusk.');

    // Move storyLayer itself up above tweakB (impossible under legacy "base vs overlay" split!)
    store.moveLayer(storyLayer.id, 'up');
    expect(store.getSnapshot().entryLayerIds).toEqual([tweakB.id, storyLayer.id, tweakA.id]);

    // Clear stack down to Monoid Identity `Id` (`entryLayerIds: []`) -> 0 sections, 0 tools
    store.clearStack();
    expect(store.getSnapshot().entryLayerIds).toEqual([]);
    expect(store.getSnapshot().linearizedLayers).toEqual([]);
    expect(store.getSnapshot().folded.sections).toEqual([]);
    expect(store.getSnapshot().folded.activeToolNames).toEqual([]);
  });

  it('supports authoring a brand-new layer from scratch on Identity [], enforces Tier 0 macro gate, and computes emergent 0-tool contract', () => {
    const store = createLayerAlgebraStore();
    store.loadCatalog([companionLayer], [companionLayer.id]);

    // Pure companion starts with 0 tools and natural Markdown (no drama-xml)
    expect(store.getSnapshot().folded.activeToolNames).toEqual([]);
    expect(Object.hasOwn(store.getSnapshot().folded.capabilities, 'drama-xml')).toBe(false);

    // Toggle mechanics & a2ui capabilities live -> orthogonal tools emerge (`render_a2ui` without `commit_turn_effects` since companion has 0 state!)
    store.toggleCapability(BUILTIN_CAPABILITY_IDS.mechanics, true);
    expect(store.getSnapshot().folded.activeToolNames).toEqual(['resolve_mechanic']);
    store.toggleCapability(BUILTIN_CAPABILITY_IDS.a2ui, true);
    expect(store.getSnapshot().folded.activeToolNames).toEqual(['render_a2ui', 'resolve_mechanic']);

    // Dynamic macro in Tier 0 section is rejected by the KV cache gate
    expect(
      store.upsertSectionPatch('persona:clock', {
        content: 'Current time is {{time}}',
      }),
    ).toBe(false);
    expect(store.getSnapshot().gateRejection?.kind).toBe('has-dynamic-macro');

    // Clear down to 0-layer Identity `Id` and author a brand-new standalone layer from scratch
    store.clearStack();
    expect(
      store.upsertSectionPatch('custom:voice', {
        title: 'Voice',
        mode: 'replace',
        content: 'Soft spoken radio host.',
      }),
    ).toBe(true);

    const built = store.buildTweakLayerDef({
      id: parseLayerId('midnight-radio'),
      title: 'Midnight Radio',
    });
    expect(built).toBeDefined();
    expect(promptLayerDefSchema.safeParse(built).success).toBe(true);
  });

  it('derives deterministic valid LayerIds for ASCII, pure CJK, emoji, mixed titles, and deduplicates collisions', () => {
    const asciiId = deriveLayerSlugId('Midnight Noir Mix!', 'recipe');
    expect(asciiId).toBe(parseLayerId('recipe-midnight-noir-mix'));
    expect(SLUG_ID_PATTERN.test(asciiId)).toBe(true);

    // Pure Chinese / CJK titles produce deterministic hashed slugs matching SLUG_ID_PATTERN
    const cjkA1 = deriveLayerSlugId('深夜雨夜林晚配方', 'recipe');
    const cjkA2 = deriveLayerSlugId('深夜雨夜林晚配方', 'recipe');
    const cjkB = deriveLayerSlugId('晨间咖啡林晚配方', 'recipe');
    expect(cjkA1).toBe(cjkA2);
    expect(cjkA1).not.toBe(cjkB);
    expect(SLUG_ID_PATTERN.test(cjkA1)).toBe(true);
    expect(cjkA1.startsWith('recipe-')).toBe(true);

    // Pure emoji title
    const emojiId = deriveLayerSlugId('🌧️☕✨', 'tweak');
    expect(SLUG_ID_PATTERN.test(emojiId)).toBe(true);
    expect(emojiId.startsWith('tweak-')).toBe(true);

    // Mixed CJK + ASCII preserves ASCII hint + deterministic hash
    const mixedId = deriveLayerSlugId('林晚 Noir v2', 'recipe');
    expect(SLUG_ID_PATTERN.test(mixedId)).toBe(true);
    expect(mixedId).toContain('noir-v2');

    // Collision deduplication against existingIds while staying <= 64 chars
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

  it('supports saving multi-layer Recipes without inline tweaks, unpacking for in-place editing, self-cycle guards, and dirty detection', () => {
    const store = createLayerAlgebraStore();
    store.loadCatalog([loreLayer, storyLayer, tweakA, companionLayer], []);

    // Identity 0-layer cannot save a recipe until at least one layer or tweak exists
    expect(store.getSnapshot().canSaveRecipe).toBe(false);
    expect(
      store.buildRecipeLayerDef({ id: parseLayerId('empty-rec'), title: 'Empty' }),
    ).toBeUndefined();

    // Combining 2 layers with ZERO inline edits is immediately a valid Recipe!
    store.pushLayer(companionLayer.id);
    store.pushLayer(tweakA.id);
    expect(store.getSnapshot().hasDraftChanges).toBe(false);
    expect(store.getSnapshot().canSaveRecipe).toBe(true);

    const recipeId = deriveLayerSlugId('雨夜双人配方', 'recipe');
    const builtRecipe = store.buildRecipeLayerDef({
      id: recipeId,
      title: '雨夜双人配方',
      summary: '林晚 + 温暖黄昏微调',
    });
    expect(builtRecipe).toBeDefined();
    expect(builtRecipe?.archetype).toBe('recipe');
    expect(builtRecipe?.includes).toEqual([companionLayer.id, tweakA.id]);
    expect(builtRecipe?.sections).toBeUndefined();
    expect(promptLayerDefSchema.safeParse(builtRecipe).success).toBe(true);

    // Sync saved recipe -> becomes active clean `editingRecipe`
    if (builtRecipe !== undefined) {
      store.applySavedRecipe(builtRecipe);
    }
    expect(store.getSnapshot().editingRecipe?.id).toBe(recipeId);
    expect(store.getSnapshot().isEditingRecipeDirty).toBe(false);
    expect(store.getSnapshot().entryLayerIds).toEqual([companionLayer.id, tweakA.id]);

    // Pushing self onto stack is guarded against cycles while editing
    store.pushLayer(recipeId);
    expect(store.getSnapshot().entryLayerIds).toEqual([companionLayer.id, tweakA.id]);

    // Inline tweak marks the unpacked recipe dirty
    expect(
      store.upsertSectionPatch('custom:greeting', {
        mode: 'replace',
        content: 'Speak softly by the window.',
      }),
    ).toBe(true);
    expect(store.getSnapshot().isEditingRecipeDirty).toBe(true);

    // Updating recipe in place preserves ID and embeds inline overrides
    const updatedRecipe = store.buildRecipeLayerDef({
      id: recipeId,
      title: '雨夜双人配方 v2',
    });
    expect(updatedRecipe?.includes).toEqual([companionLayer.id, tweakA.id]);
    expect(updatedRecipe?.sections?.['custom:greeting']?.content).toBe(
      'Speak softly by the window.',
    );

    if (updatedRecipe !== undefined) {
      store.applySavedRecipe(updatedRecipe);
    }
    expect(store.getSnapshot().isEditingRecipeDirty).toBe(false);

    // Detaching preserves live stack + tweaks so user can save as a new mix
    store.detachEditingRecipe();
    expect(store.getSnapshot().editingRecipe).toBeUndefined();
    expect(store.getSnapshot().entryLayerIds).toEqual([companionLayer.id, tweakA.id]);
    expect(store.getSnapshot().hasDraftChanges).toBe(true);

    // Loading a recipe with a self-referential include safely filters out self-cycles
    const selfCyclicRecipe: PromptLayerDef = {
      id: parseLayerId('cyclic-rec'),
      version: '1.0.0',
      title: 'Cyclic Recipe',
      archetype: 'recipe',
      includes: [parseLayerId('cyclic-rec'), companionLayer.id],
      capabilities: { [BUILTIN_CAPABILITY_IDS.mechanics]: true },
    };
    store.loadCatalog([loreLayer, storyLayer, tweakA, companionLayer, selfCyclicRecipe]);
    expect(store.loadRecipeForEditing(selfCyclicRecipe.id)).toBe(true);
    expect(store.getSnapshot().entryLayerIds).toEqual([companionLayer.id]);
    expect(store.getSnapshot().draftTweak.capabilities).toEqual({
      [BUILTIN_CAPABILITY_IDS.mechanics]: true,
    });
    expect(store.getSnapshot().isEditingRecipeDirty).toBe(false);

    // Removing the edited recipe from catalog clears editingRecipe cleanly
    store.removeCatalogLayer(selfCyclicRecipe.id);
    expect(store.getSnapshot().editingRecipe).toBeUndefined();
  });

  it('extracts concrete cross-layer overrides across all 4 primitives, returns empty for disjoint stacks, and builds collapsible DAG trees with cycle guards', () => {
    const baseLayer: PromptLayerDef = {
      id: parseLayerId('world-base'),
      version: '1.0.0',
      title: 'World Base',
      archetype: 'lore',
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
      archetype: 'persona',
      sections: {
        'persona:ally': { order: 30, title: 'Ally', content: 'Quiet lookout on the ridge.' },
      },
    };

    const patchRecipe: PromptLayerDef = {
      id: parseLayerId('noir-recipe'),
      version: '1.0.0',
      title: 'Noir Recipe',
      archetype: 'recipe',
      playable: true,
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
      archetype: 'recipe',
      includes: [patchRecipe.id],
    };

    // 100% Algebraic Closure: recipes are NEVER excluded from the 'all' catalog filter
    expect(matchesCatalogFilter(patchRecipe, 'all')).toBe(true);
    expect(matchesCatalogFilter(patchRecipe, 'recipe')).toBe(true);

    // Disjoint stack -> 0 cross-layer overrides
    const disjointFolded = foldLayerStack([baseLayer, disjointLayer]);
    expect(extractCrossLayerOverrides(disjointFolded, [baseLayer, disjointLayer])).toEqual([]);

    // Multi-layer stack with overrides, patches, and suppressions across all 4 primitives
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
        isDraftWinner: false,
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
        isDraftWinner: false,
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
        isDraftWinner: false,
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
        isDraftWinner: false,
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
        isDraftWinner: false,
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
        isDraftWinner: false,
      },
    ]);

    // Collapsible DAG tree preserves nested recipes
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

    // Transitive cycle detection prevents baseLayer from including wrapperRecipe
    expect(wouldCreateIncludeCycle(baseLayer.id, wrapperRecipe.id, byId)).toBe(true);
    expect(wouldCreateIncludeCycle(baseLayer.id, baseLayer.id, byId)).toBe(true);
    expect(wouldCreateIncludeCycle(wrapperRecipe.id, baseLayer.id, byId)).toBe(false);

    // Store snapshot tracks crossLayerOverrides and flags inline draft winners
    const store = createLayerAlgebraStore();
    store.loadCatalog(catalog, [wrapperRecipe.id]);
    expect(store.getSnapshot().crossLayerOverrides).toHaveLength(6);

    store.suppressSection('world:tone');
    const draftOverride = store
      .getSnapshot()
      .crossLayerOverrides.find((item) => item.key === 'world:tone');
    expect(draftOverride).toMatchObject({
      primitive: 'sections',
      winningLayerId: DRAFT_TWEAK_LAYER_ID,
      action: 'remove',
      active: false,
      isDraftWinner: true,
    });

    // Secret state masking strips visibility: 'secret' fields for Lane 2 preview
    const publicState = filterPublicWorldState(
      store.getSnapshot().folded.initialWorldState,
      store.getSnapshot().folded.stateContract,
    );
    expect(publicState).toEqual({ trust: 25 });
  });

  it('authors a brand-new layer from scratch across all 4 primitives + dynamic cast/openings/multi-actor capability configs', () => {
    const store = createLayerAlgebraStore();
    store.loadCatalog([loreLayer, storyLayer], [storyLayer.id]);

    // Create new layer from scratch
    store.startCreateNewLayer();
    expect(store.getSnapshot().focus.kind).toBe('layer');
    expect(store.getSnapshot().activeLayerEditor?.isNew).toBe(true);

    // Updating title auto-derives valid slug ID
    store.updateDraftMeta({
      title: '星海茶馆',
      archetype: 'story',
      playable: true,
      summary: 'A quiet orbital teahouse.',
    });
    const derivedId = store.getSnapshot().activeLayerEditor?.draft.id;
    expect(derivedId).toBeDefined();
    expect(derivedId?.startsWith('story-')).toBe(true);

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
    expect(store.getSnapshot().activeLayerEditor?.draft.sections?.['world:tone']).toBeNull();

    // 2. Triggers
    store.upsertDraftTrigger('mem-starlight', {
      channel: 'lore',
      anchors: ['starlight', 'tea'],
      cue: 'Memories of orbital tea service',
      lifecycle: { stickyTurns: 2, cooldownTurns: 1 },
      content: 'The brass kettle was forged on Ceres.',
    });

    // 3. State -> emergently activates `commit_turn_effects`
    expect(store.getSnapshot().activeLayerPreview?.folded.activeToolNames).toEqual([]);
    store.upsertDraftStateField('warmth', {
      kind: 'integer',
      visibility: 'public',
      min: 0,
      max: 100,
      description: 'Teahouse warmth',
    });
    store.setDraftInitialStateMerge({ warmth: 75 });
    expect(store.getSnapshot().activeLayerPreview?.folded.activeToolNames).toEqual([
      'commit_turn_effects',
    ]);

    // 4. Includes (cycle-safe) & Dynamic Capabilities (cast, openings, multi-actor)
    expect(store.addDraftInclude(loreLayer.id)).toBe(true);
    store.setDraftCapabilityMode(BUILTIN_CAPABILITY_IDS.cast, 'enable');
    const ariaId = parseCharacterId('aria');
    let castCfg = upsertCastActorInConfig(
      store.getSnapshot().activeLayerEditor?.draft.capabilities?.[BUILTIN_CAPABILITY_IDS.cast],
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

    store.setDraftCapabilityMode(BUILTIN_CAPABILITY_IDS.openings, 'enable');
    const openingsCfg = upsertOpeningInConfig(
      store.getSnapshot().activeLayerEditor?.draft.capabilities?.[BUILTIN_CAPABILITY_IDS.openings],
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

    store.setDraftCapabilityMode(BUILTIN_CAPABILITY_IDS.multiActor, 'enable');
    store.setDraftCapabilityConfig(
      BUILTIN_CAPABILITY_IDS.multiActor,
      buildMultiActorCapabilityConfig(undefined, 3),
    );

    const draft = store.getSnapshot().activeLayerEditor?.draft;
    expect(draft).toBeDefined();
    expect(promptLayerDefSchema.safeParse(draft).success).toBe(true);
    expect(readCastCapability(draft?.capabilities).actors[ariaId]?.name).toBe('Aria');
    expect(readCastCapability(draft?.capabilities).playerPersona?.name).toBe('Traveler');
    expect(readOpeningsCapability(draft?.capabilities)).toHaveLength(1);
    expect(readMultiActorMaxTurns(draft?.capabilities)).toBe(3);

    // Preview & Launch RPC payloads pass includes + draftTopLayer for unsaved layers
    const rpcPayload = store.getPreviewRpcPayload();
    expect(rpcPayload.entryLayerIds).toEqual([loreLayer.id]);
    expect(rpcPayload.draftTopLayer?.id).toBe(draft?.id);

    // Applying saved layer marks editor clean and adds to catalog
    if (draft !== undefined) {
      store.applySavedLayer(draft);
    }
    expect(store.getSnapshot().activeLayerEditor?.isNew).toBe(false);
    expect(store.getSnapshot().activeLayerEditor?.isDirty).toBe(false);
    expect(store.getPreviewRpcPayload()).toEqual({ entryLayerIds: [draft?.id] });
  });

  it('computes recursive Git-style tree diffs: leaf replacement, nested recursion, added sibling subtrees, null-deleted ghosts, capability diffs, and section/trigger text diffs', () => {
    const rulesLayer: PromptLayerDef = {
      id: parseLayerId('dnd-5e-srd-rules'),
      version: '1.0.0',
      title: 'D&D 5e 核心规则',
      archetype: 'rules',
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
      archetype: 'preset',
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

    // 1. Nested object recursion (`pc` -> `modified-branch`, `abilities` -> `modified-branch`)
    const pcNode = stateDiff.roots.find((n) => n.key === 'pc');
    expect(pcNode?.status).toBe('modified-branch');
    expect(pcNode?.counts.replaced).toBe(5); // name, hp, maxHp, abilities.str, inventory
    expect(pcNode?.counts.added).toBe(1); // oath subtree
    expect(pcNode?.counts.unchanged).toBe(1); // abilities.dex (identical 10 -> 10 stays unchanged!)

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

    // 2. Added sibling subtree inside existing parent object (`pc.oath`)
    const oathNode = pcNode?.children.find((n) => n.key === 'oath');
    expect(oathNode).toMatchObject({
      path: 'pc.oath',
      status: 'added',
      winningLayerTitle: '瓦伦 · 晨曦圣武士 (Lv.3)',
    });
    expect(oathNode?.children.map((c) => c.key)).toEqual(['title', 'tenet']);

    // 3. Null-deleted ghost subtree retention (`legacyFlag: null` & nested object null removal)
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

    // Secret visibility propagates down to children
    const secretsNode = stateDiff.roots.find((n) => n.key === 'secrets');
    expect(secretsNode?.isSecret).toBe(true);
    expect(secretsNode?.children[0]?.isSecret).toBe(true);

    // 4. Single-layer diff mode compares base layers against active edited layer
    const singleLayerDiff = computeSingleLayerStateTreeDiff(
      [rulesLayer],
      paladinLayer,
      folded.stateContract,
    );
    expect(singleLayerDiff.roots.find((n) => n.key === 'pc')?.status).toBe('modified-branch');
    expect(singleLayerDiff.roots.find((n) => n.key === 'secrets')?.status).toBe('unchanged');

    // 5. Capability tree diff (`cast` shows `+ playerPersona`, `mechanics` shows disabled ghost)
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

    // 6. Section & trigger cross-layer text & field diffs + LCS line diff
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

    // 7. Store integrates diffSummary into crossLayerOverrides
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

  it('reorders explicit stack layers to any target index via reorderLayer and translates visual top/bottom drag drops accurately', () => {
    const store = createLayerAlgebraStore();
    store.loadCatalog(
      [loreLayer, storyLayer, tweakA, tweakB, companionLayer],
      [storyLayer.id, tweakA.id, tweakB.id],
    );

    expect(store.getSnapshot().entryLayerIds).toEqual([storyLayer.id, tweakA.id, tweakB.id]);
    expect(store.getSnapshot().folded.sections[0]?.content).toBe('Hardboiled midnight noir.');

    // Move tweakB (top, index 2) to bottom (index 0) -> tweakA becomes top winner
    store.reorderLayer(tweakB.id, 0);
    expect(store.getSnapshot().entryLayerIds).toEqual([tweakB.id, storyLayer.id, tweakA.id]);
    expect(store.getSnapshot().folded.sections[0]?.content).toBe('Warm nostalgic harbor dusk.');

    // Move tweakB (index 0) back to top via out-of-bounds high target index (clamped to 2)
    store.reorderLayer(tweakB.id, 99);
    expect(store.getSnapshot().entryLayerIds).toEqual([storyLayer.id, tweakA.id, tweakB.id]);
    expect(store.getSnapshot().folded.sections[0]?.content).toBe('Hardboiled midnight noir.');

    // Move storyLayer (index 0) to middle (index 1)
    store.reorderLayer(storyLayer.id, 1);
    expect(store.getSnapshot().entryLayerIds).toEqual([tweakA.id, storyLayer.id, tweakB.id]);

    // No-op on same index or unknown layer ID
    const revBefore = store.getSnapshot().revision;
    store.reorderLayer(storyLayer.id, 1);
    store.reorderLayer(parseLayerId('non-existent'), 0);
    expect(store.getSnapshot().revision).toBe(revBefore);

    // Visual top-to-bottom drop index math for entryLayerIds = [A(0), B(1), C(2)] (visual: C, B, A)
    const stack = [storyLayer.id, tweakA.id, tweakB.id] as const;
    // Drag bottom (storyLayer) onto top edge of top (tweakB) -> moves to top index 2
    expect(computeStackDropTargetIndex(stack, storyLayer.id, tweakB.id, 'top')).toBe(2);
    // Drag bottom (storyLayer) onto bottom edge of top (tweakB) -> moves to middle index 1
    expect(computeStackDropTargetIndex(stack, storyLayer.id, tweakB.id, 'bottom')).toBe(1);
    // Drag top (tweakB) onto bottom edge of bottom (storyLayer) -> moves to bottom index 0
    expect(computeStackDropTargetIndex(stack, tweakB.id, storyLayer.id, 'bottom')).toBe(0);
    // Drag top (tweakB) onto top edge of bottom (storyLayer) -> moves to middle index 1
    expect(computeStackDropTargetIndex(stack, tweakB.id, storyLayer.id, 'top')).toBe(1);
    // Dropping adjacent item into its existing slot is a no-op (null)
    expect(computeStackDropTargetIndex(stack, tweakB.id, tweakA.id, 'top')).toBeNull();
    expect(computeStackDropTargetIndex(stack, tweakA.id, tweakB.id, 'bottom')).toBeNull();
  });
});
