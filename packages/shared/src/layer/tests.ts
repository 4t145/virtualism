import { describe, expect, it } from 'vitest';
import {
  BUILTIN_CAPABILITY_IDS,
  createIdentityLayer,
  DEFAULT_LAYER_SECTION_SLOT,
  DomainError,
  foldedLayerCompositionSchema,
  foldLayerStack,
  hasStageNarrativeBridge,
  inferSectionSlotFromLegacyOrder,
  inspectLayerPrimitives,
  isPlayableLayer,
  isProjectLocalLayer,
  isSharedLibraryLayer,
  isTopLevelProject,
  linearizeLayerIncludes,
  normalizeFolderPath,
  normalizeLayerTags,
  normalizeSectionAnchors,
  type PromptLayerDef,
  parseCasAssetUri,
  parseCasSha256,
  parseCharacterId,
  parseLayerId,
  parsePromptLayerDef,
  readCastCapability,
  readOpeningsCapability,
  resolvedLayerSectionSchema,
  SessionId,
  sandboxUiLayoutModeSchema,
  VIRTUALISM_RPC_SCHEMAS,
} from '../index.ts';

const SAMPLE_AVATAR = parseCasAssetUri(
  'cas://sha256/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
);

describe('Pure 4-Primitive PromptLayerDef Monoid & Universal RFC-7396 Capability Folding', () => {
  it('satisfies identity and zero-tool emergence laws for pure 1v1 companion layers using cast & openings capabilities', () => {
    const idFold = foldLayerStack([createIdentityLayer()]);
    expect(idFold.sections).toEqual([]);
    expect(idFold.triggers).toEqual([]);
    expect(idFold.stateContract).toBeUndefined();
    expect(idFold.hasStateTracking).toBe(false);
    expect(idFold.capabilities).toEqual({});
    expect(idFold.activeToolNames).toEqual([]);

    const companionLayer = parsePromptLayerDef({
      id: 'lin-wan',
      version: '1.0.0',
      title: '林晚',
      archetype: 'persona',
      playable: true,
      sections: {
        'persona:lin-wan': {
          order: 300,
          content: '林晚是住在街角旧书店楼上的插画师，说话温和自然。',
        },
      },
      triggers: {
        'memory:rainy-bus': {
          order: 10,
          cue: '聊到下雨、停电、等末班车或第一次见面时',
          content: '两年前暴雨停电的夜晚，你们在末班公交站分喝了一罐热咖啡。',
          lifecycle: { stickyTurns: 2 },
        },
      },
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.cast]: {
          actors: {
            'lin-wan': {
              id: 'lin-wan',
              name: '林晚',
              aliases: ['晚晚'],
              presentation: { avatar: SAMPLE_AVATAR, accentHue: 24 },
            },
          },
        },
        [BUILTIN_CAPABILITY_IDS.openings]: {
          items: {
            default: {
              id: 'default',
              title: '深夜热可可',
              segments: [
                {
                  kind: 'narration',
                  id: 'open-1',
                  markdown: '这么晚还没睡？刚煮了热可可，过来坐会儿吧。',
                  closed: true,
                },
              ],
            },
          },
        },
      },
    });

    const companionFold = foldLayerStack([companionLayer]);
    expect(companionFold.hasStateTracking).toBe(false);
    expect(companionFold.stateContract).toBeUndefined();
    expect(companionFold.activeToolNames).toEqual([]);
    expect(companionFold.sections).toHaveLength(1);
    expect(companionFold.triggers[0]?.cue).toContain('末班车');

    const cast = readCastCapability(companionFold.capabilities);
    expect(cast.actors[parseCharacterId('lin-wan')]?.name).toBe('林晚');
    const openings = readOpeningsCapability(companionFold.capabilities);
    expect(openings).toHaveLength(1);
    expect(openings[0]?.id).toBe('default');
    expect(isPlayableLayer(companionLayer, companionFold.capabilities)).toBe(true);
  });

  it('linearizes diamond DAG includes via Post-Order DFS and rejects cycles', () => {
    const base = parsePromptLayerDef({
      id: 'base-world',
      version: '1.0.0',
      title: 'Base World',
    });
    const left = parsePromptLayerDef({
      id: 'char-a',
      version: '1.0.0',
      title: 'Char A',
      includes: ['base-world'],
    });
    const right = parsePromptLayerDef({
      id: 'char-b',
      version: '1.0.0',
      title: 'Char B',
      includes: ['base-world'],
    });
    const story = parsePromptLayerDef({
      id: 'story-pack',
      version: '1.0.0',
      title: 'Story Pack',
      includes: ['char-a', 'char-b'],
    });

    const map = new Map<string, PromptLayerDef>([base, left, right, story].map((l) => [l.id, l]));
    const linearized = linearizeLayerIncludes([story.id], (id) => map.get(id));
    expect(linearized.map((l) => l.id)).toEqual(['base-world', 'char-a', 'char-b', 'story-pack']);

    const cycA = parsePromptLayerDef({
      id: 'cyc-a',
      version: '1.0.0',
      title: 'Cyc A',
      includes: ['cyc-b'],
    });
    const cycB = parsePromptLayerDef({
      id: 'cyc-b',
      version: '1.0.0',
      title: 'Cyc B',
      includes: ['cyc-a'],
    });
    const cycMap = new Map<string, PromptLayerDef>([
      [cycA.id, cycA],
      [cycB.id, cycB],
    ]);
    expect(() => linearizeLayerIncludes([cycA.id], (id) => cycMap.get(id))).toThrowError(
      DomainError,
    );
  });

  it('folds capabilities universally with RFC-7396 recursive merge, null/false removal, and provenance', () => {
    const l1 = parsePromptLayerDef({
      id: 'layer-base',
      version: '1.0.0',
      title: 'Base',
      sections: {
        'protocol:expression': { order: 100, content: 'Base XML protocol' },
        'persona:hero': { order: 300, content: 'Brave detective.' },
        'legacy:bloat': { order: 900, content: 'Remove me.' },
      },
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.dramaXml]: true,
        [BUILTIN_CAPABILITY_IDS.mechanics]: true,
        [BUILTIN_CAPABILITY_IDS.multiActor]: { maxActorsPerTurn: 2 },
        [BUILTIN_CAPABILITY_IDS.cast]: {
          actors: {
            elena: {
              id: 'elena',
              name: 'Elena',
              aliases: ['Boss'],
              presentation: { avatar: SAMPLE_AVATAR, accentHue: 35 },
            },
            kester: {
              id: 'kester',
              name: 'Kester',
              presentation: { accentHue: 205 },
            },
          },
          playerPersona: { name: 'Investigator', description: 'Carries a brass compass.' },
        },
        [BUILTIN_CAPABILITY_IDS.openings]: {
          items: {
            'open-b': {
              id: 'open-b',
              order: 20,
              title: 'Second',
              segments: [{ kind: 'narration', id: 's2', markdown: 'Second.', closed: true }],
            },
            'open-a': {
              id: 'open-a',
              order: 10,
              title: 'First',
              segments: [{ kind: 'narration', id: 's1', markdown: 'First.', closed: true }],
            },
          },
        },
      },
    });

    const l2 = parsePromptLayerDef({
      id: 'layer-user-tweak',
      version: '1.0.0',
      title: 'User Tweak',
      sections: {
        'protocol:expression': { content: 'Natural conversational Markdown' },
        'persona:hero': { mode: 'append', content: 'Walks with a slight limp.' },
        'legacy:bloat': null,
      },
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.mechanics]: false,
        // `true` over existing JsonObject preserves the existing object config
        [BUILTIN_CAPABILITY_IDS.multiActor]: true,
        [BUILTIN_CAPABILITY_IDS.cast]: {
          actors: {
            elena: {
              name: 'Captain Elena',
              presentation: { accentHue: 42 },
            },
            kester: null,
          },
          playerPersona: { description: 'Holds the raven-sealed letter.' },
        },
        [BUILTIN_CAPABILITY_IDS.openings]: {
          items: {
            'open-b': null,
            'open-c': {
              id: 'open-c',
              order: 5,
              title: 'Prologue',
              segments: [{ kind: 'narration', id: 's0', markdown: 'Prologue.', closed: true }],
            },
          },
        },
      },
    });

    const l3 = parsePromptLayerDef({
      id: 'layer-null-cap',
      version: '1.0.0',
      title: 'Disable Drama XML via null',
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.dramaXml]: null,
      },
    });

    const folded = foldLayerStack([l1, l2, l3]);
    expect(
      folded.sections.map((s) => ({ id: s.id, slot: s.slot, order: s.order, content: s.content })),
    ).toEqual([
      {
        id: 'protocol:expression',
        slot: 'preamble',
        order: 0,
        content: 'Natural conversational Markdown',
      },
      {
        id: 'persona:hero',
        slot: 'body',
        order: 1,
        content: 'Brave detective.\nWalks with a slight limp.',
      },
    ]);
    expect(folded.activeToolNames).toEqual([]);
    expect(folded.capabilities[BUILTIN_CAPABILITY_IDS.multiActor]).toEqual({
      maxActorsPerTurn: 2,
    });
    expect(folded.capabilities[BUILTIN_CAPABILITY_IDS.dramaXml]).toBeUndefined();
    expect(folded.capabilities[BUILTIN_CAPABILITY_IDS.mechanics]).toBeUndefined();

    const cast = readCastCapability(folded.capabilities);
    expect(Object.keys(cast.actors)).toEqual(['elena']);
    expect(cast.actors[parseCharacterId('elena')]).toEqual({
      id: parseCharacterId('elena'),
      name: 'Captain Elena',
      aliases: ['Boss'],
      presentation: { avatar: SAMPLE_AVATAR, accentHue: 42 },
    });
    expect(cast.playerPersona).toEqual({
      name: 'Investigator',
      description: 'Holds the raven-sealed letter.',
    });

    const openings = readOpeningsCapability(folded.capabilities);
    expect(openings.map((o) => o.id)).toEqual(['open-c', 'open-a']);

    expect(folded.provenance.capabilities[BUILTIN_CAPABILITY_IDS.multiActor]?.steps).toEqual([
      { layerId: 'layer-base', action: 'insert' },
      { layerId: 'layer-user-tweak', action: 'replace' },
    ]);
    expect(folded.provenance.capabilities[BUILTIN_CAPABILITY_IDS.cast]?.steps).toEqual([
      { layerId: 'layer-base', action: 'insert' },
      { layerId: 'layer-user-tweak', action: 'patch' },
    ]);
    expect(folded.provenance.capabilities[BUILTIN_CAPABILITY_IDS.dramaXml]?.active).toBe(false);
    expect(folded.provenance.capabilities[BUILTIN_CAPABILITY_IDS.mechanics]?.active).toBe(false);
  });

  it('tracks state provenance across both fieldsPatch and initialStateMerge patches', () => {
    const rules = parsePromptLayerDef({
      id: 'dnd-rules',
      version: '1.0.0',
      title: 'D&D Rules',
      state: {
        fieldsPatch: {
          pc: {
            kind: 'object',
            properties: {
              name: { kind: 'string' },
              hp: { kind: 'integer', min: 0 },
            },
          },
          combat: {
            kind: 'object',
            properties: { active: { kind: 'boolean' } },
          },
        },
        initialStateMerge: {
          pc: { name: 'Adventurer', hp: 12 },
          combat: { active: false },
        },
      },
    });
    const paladin = parsePromptLayerDef({
      id: 'valen-paladin',
      version: '1.0.0',
      title: 'Valen Paladin',
      state: {
        initialStateMerge: {
          pc: { name: 'Valen', hp: 28 },
        },
      },
    });

    const folded = foldLayerStack([rules, paladin]);
    expect(folded.provenance.stateFields['pc']).toEqual({
      key: 'pc',
      originLayerId: parseLayerId('dnd-rules'),
      winningLayerId: parseLayerId('valen-paladin'),
      active: true,
      steps: [
        { layerId: parseLayerId('dnd-rules'), action: 'insert' },
        { layerId: parseLayerId('valen-paladin'), action: 'patch' },
      ],
    });
    expect(folded.provenance.stateFields['combat']?.steps).toEqual([
      { layerId: parseLayerId('dnd-rules'), action: 'insert' },
    ]);
  });

  it('computes isPlayableLayer and inspectLayerPrimitives accurately and validates RPC schemas', () => {
    const brickLayer = parsePromptLayerDef({
      id: 'world-brick',
      version: '1.0.0',
      title: 'World Brick',
      archetype: 'lore',
      playable: false,
      includes: ['dep-a'],
      sections: { 'world:premise': { content: 'Foggy harbor.' }, 'old:block': null },
      triggers: { 'lore:amber': { content: 'Amber.', anchors: ['amber'] }, 'old:lore': null },
      state: {
        fieldsPatch: { sanity: { kind: 'integer', min: 0, max: 100 } },
        initialStateMerge: { sanity: 80 },
      },
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.dramaXml]: true,
        [BUILTIN_CAPABILITY_IDS.mechanics]: false,
        [BUILTIN_CAPABILITY_IDS.a2ui]: null,
      },
    });

    expect(isPlayableLayer(brickLayer)).toBe(false);
    expect(inspectLayerPrimitives(brickLayer)).toEqual({
      hasSections: true,
      hasTriggers: true,
      hasState: true,
      hasCapabilities: true,
      hasIncludes: true,
      hasTables: false,
      hasScripts: false,
      hasSandboxUi: false,
      counts: {
        sectionsUpsert: 1,
        sectionsRemove: 1,
        triggersUpsert: 1,
        triggersRemove: 1,
        stateFields: 1,
        capabilitiesEnable: 1,
        capabilitiesDisable: 2,
        includes: 1,
        tablesUpsert: 0,
        tablesRemove: 0,
        scriptsUpsert: 0,
        scriptsRemove: 0,
      },
    });

    const recipeLayer = parsePromptLayerDef({
      id: 'my-recipe',
      version: '1.0.0',
      title: 'My Recipe',
      archetype: 'recipe',
    });
    expect(isPlayableLayer(recipeLayer)).toBe(true);

    const suppressedRecipe = parsePromptLayerDef({
      id: 'hidden-recipe',
      version: '1.0.0',
      title: 'Hidden Recipe',
      archetype: 'recipe',
      playable: false,
    });
    expect(isPlayableLayer(suppressedRecipe)).toBe(false);

    const folded = foldLayerStack([brickLayer]);
    const parsedCreate = VIRTUALISM_RPC_SCHEMAS['sessions/createFromLayers'].response.parse({
      sessionId: SessionId('vt-layer-1'),
      primaryLayerId: 'world-brick',
      layerOrder: folded.layerOrder,
      mode: 'dm',
      activeToolNames: folded.activeToolNames,
    });
    expect(parsedCreate.activeToolNames).toEqual(['commit_turn_effects']);

    const parsedPreview = VIRTUALISM_RPC_SCHEMAS['layers/previewStack'].response.parse({
      linearizedLayers: [brickLayer],
      folded,
      compiledTier0: 'Tier 0 preview',
      estimatedPrefixTokens: 128,
    });
    expect(parsedPreview.folded.initialWorldState).toEqual({ sanity: 80 });
    expect(parseLayerId('my-recipe')).toBe('my-recipe');
  });

  it('normalizes folder paths, tags, LayerKind inference, and remoteInputs lock table', () => {
    expect(normalizeFolderPath(undefined)).toBeUndefined();
    expect(normalizeFolderPath('')).toBeUndefined();
    expect(normalizeFolderPath('  ///  ')).toBeUndefined();
    expect(normalizeFolderPath(' \\mistport\\\\characters/ ')).toBe('mistport/characters');
    expect(() => normalizeFolderPath('mistport/../secret')).toThrowError(DomainError);
    expect(() => normalizeFolderPath('./local')).toThrowError(DomainError);
    expect(() => normalizeFolderPath('bad\u0000folder')).toThrowError(DomainError);
    expect(() => normalizeFolderPath('a'.repeat(129))).toThrowError(DomainError);

    expect(normalizeLayerTags(undefined)).toBeUndefined();
    expect(normalizeLayerTags(['', '   ', '#'])).toBeUndefined();
    expect(normalizeLayerTags([' #角色 ', '角色', '##D&D 5e', '  规则  '])).toEqual([
      '角色',
      'D&D 5e',
      '规则',
    ]);
    const capped = normalizeLayerTags(
      Array.from({ length: 20 }, (_, i) => `#tag-${String(i).padStart(2, '0')}-${'x'.repeat(40)}`),
    );
    expect(capped).toHaveLength(16);
    expect(capped?.[0]).toHaveLength(32);

    const validSha = 'a'.repeat(64);
    const parsedVRecipe = parsePromptLayerDef({
      id: 'flake-campaign',
      version: '1.0.0',
      title: 'Flake Campaign',
      kind: 'vrecipe',
      folder: '/dnd5e\\campaigns//',
      tags: ['#D&D 5e', 'D&D 5e', '跑团'],
      includes: ['base-rules'],
      remoteInputs: {
        'base-rules': {
          url: 'https://example.com/base-rules.vlayer.json',
          sha256: validSha,
        },
      },
    });
    expect(parsedVRecipe.kind).toBe('vrecipe');
    expect(parsedVRecipe.folder).toBe('dnd5e/campaigns');
    expect(parsedVRecipe.tags).toEqual(['D&D 5e', '跑团']);
    expect(parsedVRecipe.remoteInputs?.[parseLayerId('base-rules')]).toEqual({
      url: 'https://example.com/base-rules.vlayer.json',
      sha256: parseCasSha256(validSha),
    });
    expect(isPlayableLayer(parsedVRecipe)).toBe(true);

    // Explicit kind: 'vlayer' overrides openings capability in isPlayableLayer
    const explicitBrick = parsePromptLayerDef({
      id: 'explicit-brick',
      version: '1.0.0',
      title: 'Explicit Brick',
      kind: 'vlayer',
      folder: '  /  ',
      tags: ['#', ''],
      capabilities: {
        [BUILTIN_CAPABILITY_IDS.openings]: {
          items: {
            intro: {
              id: 'intro',
              title: 'Intro',
              segments: [{ kind: 'narration', id: 's1', markdown: 'Hi.', closed: true }],
            },
          },
        },
      },
    });
    expect(explicitBrick.kind).toBe('vlayer');
    expect('folder' in explicitBrick).toBe(false);
    expect('tags' in explicitBrick).toBe(false);
    expect(isPlayableLayer(explicitBrick)).toBe(false);

    // Rejects invalid folder path & non-http(s) remoteInputs URLs
    expect(() =>
      parsePromptLayerDef({
        id: 'bad-folder-layer',
        version: '1.0.0',
        title: 'Bad',
        folder: 'safe/../escape',
      }),
    ).toThrowError(DomainError);

    expect(() =>
      parsePromptLayerDef({
        id: 'bad-remote-url',
        version: '1.0.0',
        title: 'Bad Remote',
        remoteInputs: {
          dep: { url: 'file:///etc/passwd' },
        },
      }),
    ).toThrowError(DomainError);
  });

  it('folds Tier-1 sandbox tables, scripts, sandboxUi, permissions and derives emergent resolve_mechanic tool', () => {
    const baseLayer = parsePromptLayerDef({
      id: 'sandbox-base',
      version: '1.0.0',
      title: 'Sandbox Base',
      kind: 'vlayer',
      tables: {
        weapons: {
          longsword: { damage: '1d8', type: 'slashing' },
          dagger: { damage: '1d4', type: 'piercing' },
        },
        loot: {
          tier1: ['torch', 'rope'],
        },
      },
      scripts: {
        roll_weather: {
          id: 'roll_weather',
          description: 'Roll harbor weather deterministically',
          code: 'return { data: { weather: "fog" } };',
        },
        temp_helper: {
          id: 'temp_helper',
          code: 'return { data: {} };',
        },
      },
      sandboxUi: {
        title: 'Base HUD',
        html: '<div>Base HUD</div>',
        heightPx: 200,
      },
      permissions: {
        storage: true,
        net: ['API.Example.com', 'api.example.com'],
        llm: false,
      },
    });

    const overlayLayer = parsePromptLayerDef({
      id: 'sandbox-overlay',
      version: '1.0.0',
      title: 'Sandbox Overlay',
      kind: 'vrecipe',
      tables: {
        weapons: {
          longsword: { damage: '1d10' },
          dagger: null,
        },
        loot: null,
      },
      scripts: {
        temp_helper: null,
        roll_weather: {
          id: 'roll_weather',
          description: 'Updated storm weather check',
          code: 'return { data: { weather: "storm" } };',
        },
      },
      sandboxUi: {
        title: 'Storm HUD',
        html: '<div>Storm HUD</div>',
        heightPx: 260,
      },
      permissions: {
        net: ['cdn.example.com', 'API.Example.com'],
        llm: true,
      },
    });

    const folded = foldLayerStack([baseLayer, overlayLayer]);
    expect(folded.tables).toEqual({
      weapons: {
        longsword: { damage: '1d10', type: 'slashing' },
      },
    });
    expect(Object.keys(folded.scripts)).toEqual(['roll_weather']);
    expect(folded.scripts['roll_weather']?.description).toBe('Updated storm weather check');
    expect(folded.sandboxUi).toEqual({
      title: 'Storm HUD',
      html: '<div>Storm HUD</div>',
      heightPx: 260,
    });
    expect(folded.permissions).toEqual({
      storage: true,
      net: ['api.example.com', 'cdn.example.com'],
      llm: true,
    });
    // Emergent Tool Law: resolve_mechanic activates from folded.scripts even without capabilities.mechanics
    expect(folded.activeToolNames).toEqual(['resolve_mechanic']);
    expect(foldedLayerCompositionSchema.parse(folded)).toEqual(folded);

    // Masking sandboxUi, clearing permissions, and removing last script removes resolve_mechanic
    const maskLayer = parsePromptLayerDef({
      id: 'sandbox-mask',
      version: '1.0.0',
      title: 'Sandbox Mask',
      kind: 'vlayer',
      scripts: { roll_weather: null },
      sandboxUi: null,
      permissions: null,
    });
    const maskedFold = foldLayerStack([baseLayer, overlayLayer, maskLayer]);
    expect(maskedFold.scripts).toEqual({});
    expect(maskedFold.sandboxUi).toBeUndefined();
    expect(maskedFold.permissions).toBeUndefined();
    expect(maskedFold.activeToolNames).toEqual([]);

    const inspected = inspectLayerPrimitives(overlayLayer);
    expect(inspected.hasTables).toBe(true);
    expect(inspected.hasScripts).toBe(true);
    expect(inspected.hasSandboxUi).toBe(true);
    expect(inspected.counts.tablesUpsert).toBe(1);
    expect(inspected.counts.tablesRemove).toBe(1);
    expect(inspected.counts.scriptsUpsert).toBe(1);
    expect(inspected.counts.scriptsRemove).toBe(1);
  });

  it('validates ownerProjectId ownership semantics, classification helpers, and saveBatch / cascade delete RPC schemas', () => {
    const projectAlphaId = parseLayerId('project-alpha');
    const projectBetaId = parseLayerId('project-beta');

    const topProject = parsePromptLayerDef({
      id: projectAlphaId,
      version: '1.0.0',
      title: 'Project Alpha',
      kind: 'vrecipe',
      // Self-referencing ownerProjectId is normalized away so a project cannot own itself
      ownerProjectId: projectAlphaId,
    });
    expect('ownerProjectId' in topProject).toBe(false);
    expect(isTopLevelProject(topProject)).toBe(true);
    expect(isSharedLibraryLayer(topProject)).toBe(false);
    expect(isProjectLocalLayer(topProject)).toBe(false);

    const sharedModule = parsePromptLayerDef({
      id: 'shared-rules',
      version: '1.0.0',
      title: 'Shared Rules',
      kind: 'vlayer',
      folder: 'core/rules',
    });
    expect('ownerProjectId' in sharedModule).toBe(false);
    expect(isSharedLibraryLayer(sharedModule)).toBe(true);
    expect(isTopLevelProject(sharedModule)).toBe(false);
    expect(isProjectLocalLayer(sharedModule)).toBe(false);

    const localWorld = parsePromptLayerDef({
      id: 'alpha-world',
      version: '1.0.0',
      title: 'Alpha Private World',
      kind: 'vlayer',
      ownerProjectId: projectAlphaId,
    });
    expect(localWorld.ownerProjectId).toBe(projectAlphaId);
    expect(isProjectLocalLayer(localWorld)).toBe(true);
    expect(isProjectLocalLayer(localWorld, projectAlphaId)).toBe(true);
    expect(isProjectLocalLayer(localWorld, projectBetaId)).toBe(false);
    expect(isSharedLibraryLayer(localWorld)).toBe(false);
    expect(isTopLevelProject(localWorld)).toBe(false);

    const localPlayableSubLayer = parsePromptLayerDef({
      id: 'alpha-side-episode',
      version: '1.0.0',
      title: 'Alpha Side Episode',
      kind: 'vrecipe',
      ownerProjectId: projectAlphaId,
    });
    expect(isProjectLocalLayer(localPlayableSubLayer, projectAlphaId)).toBe(true);
    expect(isTopLevelProject(localPlayableSubLayer)).toBe(false);
    expect(isSharedLibraryLayer(localPlayableSubLayer)).toBe(false);

    expect(() =>
      parsePromptLayerDef({
        id: 'bad-owner-layer',
        version: '1.0.0',
        title: 'Bad Owner',
        ownerProjectId: 'INVALID OWNER ID!',
      }),
    ).toThrowError(DomainError);

    // layers/saveBatch schema bounds (1..64)
    const batchReq = VIRTUALISM_RPC_SCHEMAS['layers/saveBatch'].request.parse({
      layers: [topProject, localWorld],
    });
    expect(batchReq.layers.map((l) => l.id)).toEqual([projectAlphaId, parseLayerId('alpha-world')]);
    expect(() =>
      VIRTUALISM_RPC_SCHEMAS['layers/saveBatch'].request.parse({ layers: [] }),
    ).toThrow();
    expect(() =>
      VIRTUALISM_RPC_SCHEMAS['layers/saveBatch'].request.parse({
        layers: Array.from({ length: 65 }, (_, i) => ({
          id: `batch-item-${i}`,
          version: '1.0.0',
          title: `Item ${i}`,
        })),
      }),
    ).toThrow();

    // layers/delete cascadeProjectLocal & deletedLocalLayerIds optional exactOptionalPropertyTypes hygiene
    const simpleDeleteReq = VIRTUALISM_RPC_SCHEMAS['layers/delete'].request.parse({
      layerId: projectAlphaId,
    });
    expect(simpleDeleteReq).toEqual({ layerId: projectAlphaId });
    expect('cascadeProjectLocal' in simpleDeleteReq).toBe(false);

    const cascadeDeleteReq = VIRTUALISM_RPC_SCHEMAS['layers/delete'].request.parse({
      layerId: projectAlphaId,
      cascadeProjectLocal: true,
    });
    expect(cascadeDeleteReq).toEqual({
      layerId: projectAlphaId,
      cascadeProjectLocal: true,
    });

    const simpleDeleteRes = VIRTUALISM_RPC_SCHEMAS['layers/delete'].response.parse({
      deleted: true,
      layerId: projectAlphaId,
    });
    expect(simpleDeleteRes).toEqual({ deleted: true, layerId: projectAlphaId });
    expect('deletedLocalLayerIds' in simpleDeleteRes).toBe(false);

    const cascadeDeleteRes = VIRTUALISM_RPC_SCHEMAS['layers/delete'].response.parse({
      deleted: true,
      layerId: projectAlphaId,
      deletedLocalLayerIds: ['alpha-world'],
    });
    expect(cascadeDeleteRes).toEqual({
      deleted: true,
      layerId: projectAlphaId,
      deletedLocalLayerIds: [parseLayerId('alpha-world')],
    });
  });
});

describe('3-Tier Zero-Magic-Number Prompt & Trigger Ordering Algebra', () => {
  it('preserves natural bottom-to-top × card order and keeps in-place overrides in their original position', () => {
    const base = parsePromptLayerDef({
      id: 'base-cards',
      version: '1.0.0',
      title: 'Base Cards',
      sections: {
        'z-first': { content: 'Base Z' },
        'm-middle': { content: 'Base M' },
        'a-second': { content: 'Base A' },
      },
      triggers: {
        'z-trig': { cue: 'z cue', content: 'Z trigger' },
        'a-trig': { cue: 'a cue', content: 'A trigger' },
      },
    });
    const overlay = parsePromptLayerDef({
      id: 'overlay-cards',
      version: '1.0.0',
      title: 'Overlay Cards',
      sections: {
        'b-new': { content: 'Overlay B' },
        'z-first': { mode: 'replace', content: 'Replaced Z' },
        'm-middle': { mode: 'append', content: 'Appended M' },
        'a-second': { mode: 'prepend', content: 'Prepended A' },
      },
      triggers: {
        'b-trig': { cue: 'b cue', content: 'B trigger' },
        'z-trig': { content: 'Patched Z trigger' },
      },
    });

    const folded = foldLayerStack([base, overlay]);
    expect(
      folded.sections.map((s) => ({ id: s.id, slot: s.slot, order: s.order, content: s.content })),
    ).toEqual([
      { id: 'z-first', slot: 'body', order: 0, content: 'Replaced Z' },
      { id: 'm-middle', slot: 'body', order: 1, content: 'Base M\nAppended M' },
      { id: 'a-second', slot: 'body', order: 2, content: 'Prepended A\nBase A' },
      { id: 'b-new', slot: 'body', order: 3, content: 'Overlay B' },
    ]);

    expect(folded.triggers.map((t) => ({ id: t.id, order: t.order, content: t.content }))).toEqual([
      { id: 'z-trig', order: 0, content: 'Patched Z trigger' },
      { id: 'a-trig', order: 1, content: 'A trigger' },
      { id: 'b-trig', order: 2, content: 'B trigger' },
    ]);
  });

  it('partitions sections across layers by coarse slot (preamble -> body -> postamble)', () => {
    const base = parsePromptLayerDef({
      id: 'base-slots',
      version: '1.0.0',
      title: 'Base Slots',
      sections: {
        'base-tail': { slot: 'postamble', content: 'Base postamble reminder' },
        'base-body': { content: 'Base body lore' },
      },
    });
    const top = parsePromptLayerDef({
      id: 'top-slots',
      version: '1.0.0',
      title: 'Top Slots',
      sections: {
        'top-body': { content: 'Top body character' },
        'top-frame': { slot: 'preamble', content: 'Top preamble contract' },
      },
    });

    const folded = foldLayerStack([base, top]);
    expect(folded.sections.map((s) => ({ id: s.id, slot: s.slot, order: s.order }))).toEqual([
      { id: 'top-frame', slot: 'preamble', order: 0 },
      { id: 'base-body', slot: 'body', order: 1 },
      { id: 'top-body', slot: 'body', order: 2 },
      { id: 'base-tail', slot: 'postamble', order: 3 },
    ]);
  });

  it('resolves within-slot before/after topological anchors, null clearing, and deterministic cycle breaking', () => {
    expect(normalizeSectionAnchors(['  a  ', '', 'a', 'self', 'b'], 'self')).toEqual(['a', 'b']);
    expect(normalizeSectionAnchors(['self', '   '], 'self')).toBeUndefined();
    expect(normalizeSectionAnchors(null, 'self')).toBeUndefined();

    const base = parsePromptLayerDef({
      id: 'topo-base',
      version: '1.0.0',
      title: 'Topo Base',
      sections: {
        'sec-c': { after: ['sec-b', 'missing-ghost', 'sec-c'], content: 'C' },
        'sec-b': { before: ['sec-c'], content: 'B' },
        'sec-a': { before: ['sec-b'], content: 'A' },
      },
    });
    const foldedDag = foldLayerStack([base]);
    expect(foldedDag.sections.map((s) => ({ id: s.id, order: s.order }))).toEqual([
      { id: 'sec-a', order: 0 },
      { id: 'sec-b', order: 1 },
      { id: 'sec-c', order: 2 },
    ]);
    // Self-anchor dropped during normalization, dangling anchor preserved as normalized string
    expect(foldedDag.sections[2]?.after).toEqual(['sec-b', 'missing-ghost']);
    expect(foldedLayerCompositionSchema.parse(foldedDag)).toEqual(foldedDag);

    // Clearing inherited anchors via `null` restores natural card order
    const clearAnchors = parsePromptLayerDef({
      id: 'topo-clear',
      version: '1.0.0',
      title: 'Clear Anchors',
      sections: {
        'sec-c': { after: null, content: 'C cleared' },
        'sec-b': { before: null, content: 'B cleared' },
        'sec-a': { before: null, content: 'A cleared' },
      },
    });
    const foldedCleared = foldLayerStack([base, clearAnchors]);
    expect(foldedCleared.sections.map((s) => s.id)).toEqual(['sec-c', 'sec-b', 'sec-a']);
    expect(foldedCleared.sections[0]?.after).toBeUndefined();
    expect(foldedCleared.sections[1]?.before).toBeUndefined();
    expect(foldedCleared.sections[2]?.before).toBeUndefined();

    // Author cycle (A after B, B after A) breaks deterministically by smallest naturalIndex
    const cycleLayer = parsePromptLayerDef({
      id: 'topo-cycle',
      version: '1.0.0',
      title: 'Topo Cycle',
      sections: {
        'cyc-a': { after: ['cyc-b'], content: 'A' },
        'cyc-b': { after: ['cyc-a'], content: 'B' },
        'cyc-c': { after: ['cyc-b'], content: 'C' },
      },
    });
    const foldedCycle = foldLayerStack([cycleLayer]);
    expect(foldedCycle.sections.map((s) => ({ id: s.id, order: s.order }))).toEqual([
      { id: 'cyc-a', order: 0 },
      { id: 'cyc-b', order: 1 },
      { id: 'cyc-c', order: 2 },
    ]);
  });

  it('supports Tier-3 project-level sectionOrder pinning, topological tail append, and null reset', () => {
    const rules = parsePromptLayerDef({
      id: 'pin-rules',
      version: '1.0.0',
      title: 'Rules',
      sections: {
        'rules:core': { slot: 'preamble', content: 'Core rules' },
      },
    });
    const world = parsePromptLayerDef({
      id: 'pin-world',
      version: '1.0.0',
      title: 'World',
      sections: {
        'world:z-end': { after: ['world:a-start'], content: 'World end' },
        'world:a-start': { content: 'World start' },
      },
    });
    const cast = parsePromptLayerDef({
      id: 'pin-cast',
      version: '1.0.0',
      title: 'Cast',
      sections: {
        'persona:hero': { content: 'Hero' },
        'tail:notes': { slot: 'postamble', content: 'Notes' },
      },
    });
    const recipe = parsePromptLayerDef({
      id: 'pin-recipe',
      version: '1.0.0',
      title: 'Pinned Recipe',
      sectionOrder: ['  persona:hero  ', 'tail:notes', 'persona:hero', 'nonexistent-id'],
    });
    expect(recipe.sectionOrder).toEqual(['persona:hero', 'tail:notes', 'nonexistent-id']);

    const foldedPinned = foldLayerStack([rules, world, cast, recipe]);
    expect(foldedPinned.sectionOrder).toEqual(['persona:hero', 'tail:notes', 'nonexistent-id']);
    expect(foldedPinned.sections.map((s) => ({ id: s.id, order: s.order }))).toEqual([
      { id: 'persona:hero', order: 0 },
      { id: 'tail:notes', order: 1 },
      { id: 'rules:core', order: 2 },
      { id: 'world:a-start', order: 3 },
      { id: 'world:z-end', order: 4 },
    ]);
    expect(foldedLayerCompositionSchema.parse(foldedPinned)).toEqual(foldedPinned);

    // `sectionOrder: null` clears inherited pinning and restores Tier-2 slot + topological order
    const unpin = parsePromptLayerDef({
      id: 'unpin-layer',
      version: '1.0.0',
      title: 'Unpin',
      sectionOrder: null,
    });
    expect(unpin.sectionOrder).toBeNull();

    const foldedUnpinned = foldLayerStack([rules, world, cast, recipe, unpin]);
    expect('sectionOrder' in foldedUnpinned).toBe(false);
    expect(foldedUnpinned.sections.map((s) => s.id)).toEqual([
      'rules:core',
      'world:a-start',
      'world:z-end',
      'persona:hero',
      'tail:notes',
    ]);

    // Empty / whitespace-only sectionOrder array normalizes away on schema parse
    const emptyPin = parsePromptLayerDef({
      id: 'empty-pin',
      version: '1.0.0',
      title: 'Empty Pin',
      sectionOrder: ['   '],
    });
    expect('sectionOrder' in emptyPin).toBe(false);
  });

  it('infers slots from legacy numeric order weights on fold and resolvedLayerSectionSchema parse', () => {
    expect(DEFAULT_LAYER_SECTION_SLOT).toBe('body');
    expect(inferSectionSlotFromLegacyOrder(undefined)).toBe('body');
    expect(inferSectionSlotFromLegacyOrder(Number.NaN)).toBe('body');
    expect(inferSectionSlotFromLegacyOrder(10)).toBe('preamble');
    expect(inferSectionSlotFromLegacyOrder(250)).toBe('preamble');
    expect(inferSectionSlotFromLegacyOrder(251)).toBe('body');
    expect(inferSectionSlotFromLegacyOrder(500)).toBe('body');
    expect(inferSectionSlotFromLegacyOrder(749)).toBe('body');
    expect(inferSectionSlotFromLegacyOrder(750)).toBe('postamble');
    expect(inferSectionSlotFromLegacyOrder(900)).toBe('postamble');

    const legacyLayer = parsePromptLayerDef({
      id: 'legacy-weights',
      version: '1.0.0',
      title: 'Legacy Weights',
      sections: {
        'sec-post': { order: 900, content: 'Postamble' },
        'sec-body': { order: 500, content: 'Body' },
        'sec-pre': { order: 10, content: 'Preamble' },
      },
    });
    const folded = foldLayerStack([legacyLayer]);
    expect(folded.sections.map((s) => ({ id: s.id, slot: s.slot, order: s.order }))).toEqual([
      { id: 'sec-pre', slot: 'preamble', order: 0 },
      { id: 'sec-body', slot: 'body', order: 1 },
      { id: 'sec-post', slot: 'postamble', order: 2 },
    ]);

    // Legacy persisted ResolvedLayerSection without `slot` derives slot from legacy `order`
    expect(
      resolvedLayerSectionSchema.parse({ id: 'legacy-pre', order: 10, content: 'Pre' }).slot,
    ).toBe('preamble');
    expect(
      resolvedLayerSectionSchema.parse({ id: 'legacy-body', order: 500, content: 'Body' }).slot,
    ).toBe('body');
    expect(
      resolvedLayerSectionSchema.parse({ id: 'legacy-post', order: 900, content: 'Post' }).slot,
    ).toBe('postamble');
  });

  it('validates and folds all 3 SandboxUiLayoutMode topologies (hud, sidebar, stage) cleanly', () => {
    expect(sandboxUiLayoutModeSchema.parse('hud')).toBe('hud');
    expect(sandboxUiLayoutModeSchema.parse('sidebar')).toBe('sidebar');
    expect(sandboxUiLayoutModeSchema.parse('stage')).toBe('stage');
    expect(() => sandboxUiLayoutModeSchema.parse('floating')).toThrow();

    const baseHud = parsePromptLayerDef({
      id: 'ui-base-hud',
      version: '1.0.0',
      title: 'Base HUD',
      sandboxUi: {
        title: 'Status Strip',
        mode: 'hud',
        heightPx: 200,
        html: '<div>HUD</div>',
      },
    });
    const sidebarOverride = parsePromptLayerDef({
      id: 'ui-sidebar-override',
      version: '1.0.0',
      title: 'Sidebar Companion',
      sandboxUi: {
        title: 'Phone Companion',
        mode: 'sidebar',
        html: '<aside>Phone UI</aside>',
      },
    });
    const stageOverride = parsePromptLayerDef({
      id: 'ui-stage-override',
      version: '1.0.0',
      title: 'Full Custom Stage',
      sandboxUi: {
        title: 'Custom Stage',
        mode: 'stage',
        html: '<main>Stage UI</main>',
      },
    });

    const foldedSidebar = foldLayerStack([baseHud, sidebarOverride]);
    expect(foldedSidebar.sandboxUi).toEqual({
      title: 'Phone Companion',
      mode: 'sidebar',
      html: '<aside>Phone UI</aside>',
    });
    expect(foldedLayerCompositionSchema.parse(foldedSidebar)).toEqual(foldedSidebar);

    const foldedStage = foldLayerStack([baseHud, sidebarOverride, stageOverride]);
    expect(foldedStage.sandboxUi).toEqual({
      title: 'Custom Stage',
      mode: 'stage',
      html: '<main>Stage UI</main>',
    });
    expect(foldedLayerCompositionSchema.parse(foldedStage)).toEqual(foldedStage);
  });

  it('detects complete stage narrative bridge (turns + sendPrompt) accurately via hasStageNarrativeBridge', () => {
    expect(
      hasStageNarrativeBridge(
        '<main><div id="log"></div><script>window.Virtualism.onState(s => render(s.turns)); btn.onclick = () => window.Virtualism.sendPrompt(input.value);</script></main>',
      ),
    ).toBe(true);

    // Missing sendPrompt
    expect(
      hasStageNarrativeBridge(
        '<main><script>window.Virtualism.onState(s => console.log(s.turns));</script></main>',
      ),
    ).toBe(false);

    // Missing turns (e.g. phone/stats widget only)
    expect(
      hasStageNarrativeBridge(
        '<aside><button onclick="window.Virtualism.sendPrompt(\'ping\')">Ping</button></aside>',
      ),
    ).toBe(false);

    // Substring lookalikes must not trigger word-boundary match
    expect(
      hasStageNarrativeBridge(
        '<script>function returnsValue() { return sendPromptAsync(); }</script>',
      ),
    ).toBe(false);

    // Empty or plain markup
    expect(hasStageNarrativeBridge('')).toBe(false);
    expect(hasStageNarrativeBridge('<div>Plain Stats HUD</div>')).toBe(false);
  });
});
