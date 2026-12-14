import { describe, expect, it } from 'vitest';
import {
  BUILTIN_CAPABILITY_IDS,
  detectActiveStudioAtQuery,
  extractStudioAssetMentions,
  filterMediaAssetsForProject,
  foldLayerStack,
  formatActorMention,
  formatCasAssetUri,
  formatCasMention,
  formatImageModelMention,
  formatLayerMention,
  formatOpeningMention,
  formatProjectMention,
  formatScriptMention,
  formatSectionMention,
  formatStateFieldMention,
  formatTableMention,
  formatTriggerMention,
  formatUiMention,
  type MediaAssetSummary,
  mediaAssetSummarySchema,
  parseCasSha256,
  parseLayerId,
  parsePromptLayerDef,
  STUDIO_IMAGE_MODEL_MENTION_PREFIX,
  sandboxUiLayoutModeSchema,
  sandboxUiSurfaceDefSchema,
  tokenizeStudioMentions,
} from '../index.ts';

const SHA_A = parseCasSha256('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef');
const SHA_B = parseCasSha256('fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210');

describe('studio-mentions grammar and helpers', () => {
  it('formats canonical mention tokens across all 11 editable element kinds', () => {
    const layerId = parseLayerId('elena.v1_alpha-01');
    const projectId = parseLayerId('skyship-odyssey');

    expect(formatProjectMention(projectId)).toBe('@project:skyship-odyssey');
    expect(formatLayerMention(layerId)).toBe('@layer:elena.v1_alpha-01');
    expect(formatSectionMention('dm-core')).toBe('@section:dm-core');
    expect(formatSectionMention('dm-core', layerId)).toBe('@section:elena.v1_alpha-01/dm-core');
    expect(formatTriggerMention('low-hp')).toBe('@trigger:low-hp');
    expect(formatTriggerMention('low-hp', layerId)).toBe('@trigger:elena.v1_alpha-01/low-hp');
    expect(formatStateFieldMention('pc.abilities.str')).toBe('@state:pc.abilities.str');
    expect(formatStateFieldMention('pc.hp', projectId)).toBe('@state:skyship-odyssey/pc.hp');
    expect(formatTableMention('loot_weights')).toBe('@table:loot_weights');
    expect(formatTableMention('loot_weights', projectId)).toBe(
      '@table:skyship-odyssey/loot_weights',
    );
    expect(formatScriptMention('storm_check')).toBe('@script:storm_check');
    expect(formatScriptMention('storm_check', layerId)).toBe(
      '@script:elena.v1_alpha-01/storm_check',
    );
    expect(formatUiMention(projectId)).toBe('@ui:skyship-odyssey');
    expect(formatActorMention('valen')).toBe('@actor:valen');
    expect(formatActorMention('valen', layerId)).toBe('@actor:elena.v1_alpha-01/valen');
    expect(formatOpeningMention('opening-harbor')).toBe('@opening:opening-harbor');
    expect(formatOpeningMention('opening-harbor', projectId)).toBe(
      '@opening:skyship-odyssey/opening-harbor',
    );
    expect(formatCasMention(SHA_A)).toBe(`@cas:${SHA_A}`);
    expect(STUDIO_IMAGE_MODEL_MENTION_PREFIX).toBe('@image-model:');
    expect(formatImageModelMention('google-gemini')).toBe('@image-model:google-gemini');
    expect(formatImageModelMention('  auto  ')).toBe('@image-model:auto');
  });

  it('extracts and deduplicates @layer, @cas, and cas://sha256 references in appearance order', () => {
    const prompt = [
      `Update @layer:elena and @layer:mist-harbor. Also inspect (@layer:v1.2_alpha).`,
      `Repeat @layer:elena and CJK 请修改@layer:dockside的开场白.`,
      `Use cas://sha256/${SHA_B} as stage background, @cas:${SHA_A} for avatar,`,
      `and reuse @cas:${SHA_B} plus <img src="cas://sha256/${SHA_A}" />.`,
    ].join('\n');

    const extracted = extractStudioAssetMentions(prompt);
    expect(extracted.layerIds).toEqual([
      parseLayerId('elena'),
      parseLayerId('mist-harbor'),
      parseLayerId('v1.2_alpha'),
      parseLayerId('dockside'),
    ]);
    expect(extracted.casSha256s).toEqual([SHA_B, SHA_A]);
    expect(extracted.elements.map((el) => el.canonical)).toEqual([
      '@layer:elena',
      '@layer:mist-harbor',
      '@layer:v1.2_alpha',
      '@layer:dockside',
      `@cas:${SHA_B}`,
      `@cas:${SHA_A}`,
    ]);
  });

  it('parses all 11 mention kinds including layer-qualified targets and deep dotted state paths', () => {
    const prompt = [
      'Refactor @project:my-rpg and @layer:rules-base (also re-referencing @layer:my-rpg).',
      'Trim @section:combat-rules and @section:rules-base/intro.v1.',
      'Tighten @trigger:low_hp and @trigger:rules-base/ambush-rule.',
      'Raise @state:pc.abilities.str and @state:rules-base/combat.round.',
      'Sync @table:weapons_v2 and @table:rules-base/loot_table.',
      'Fix @script:damage_roll and @script:rules-base/critCheck.',
      'Redesign @ui:my-rpg for @actor:valen and @actor:cast-pack/elena.',
      'Rewrite @opening:opening-dock and @opening:my-rpg/opening-alt.',
      `Attach @cas:${SHA_A} and cas://sha256/${SHA_A}.`,
    ].join('\n');

    const extracted = extractStudioAssetMentions(prompt);

    // layerIds includes unique IDs from both @project and @layer in appearance order
    expect(extracted.layerIds).toEqual([parseLayerId('my-rpg'), parseLayerId('rules-base')]);
    expect(extracted.casSha256s).toEqual([SHA_A]);

    expect(extracted.elements).toEqual([
      {
        kind: 'project',
        category: 'layers',
        layerId: parseLayerId('my-rpg'),
        canonical: '@project:my-rpg',
      },
      {
        kind: 'layer',
        category: 'layers',
        layerId: parseLayerId('rules-base'),
        canonical: '@layer:rules-base',
      },
      {
        kind: 'layer',
        category: 'layers',
        layerId: parseLayerId('my-rpg'),
        canonical: '@layer:my-rpg',
      },
      {
        kind: 'section',
        category: 'sections',
        targetId: 'combat-rules',
        canonical: '@section:combat-rules',
      },
      {
        kind: 'section',
        category: 'sections',
        targetId: 'intro.v1',
        layerId: parseLayerId('rules-base'),
        canonical: '@section:rules-base/intro.v1',
      },
      {
        kind: 'trigger',
        category: 'triggers',
        targetId: 'low_hp',
        canonical: '@trigger:low_hp',
      },
      {
        kind: 'trigger',
        category: 'triggers',
        targetId: 'ambush-rule',
        layerId: parseLayerId('rules-base'),
        canonical: '@trigger:rules-base/ambush-rule',
      },
      {
        kind: 'state',
        category: 'state',
        fieldPath: 'pc.abilities.str',
        canonical: '@state:pc.abilities.str',
      },
      {
        kind: 'state',
        category: 'state',
        fieldPath: 'combat.round',
        layerId: parseLayerId('rules-base'),
        canonical: '@state:rules-base/combat.round',
      },
      {
        kind: 'table',
        category: 'state',
        tableKey: 'weapons_v2',
        canonical: '@table:weapons_v2',
      },
      {
        kind: 'table',
        category: 'state',
        tableKey: 'loot_table',
        layerId: parseLayerId('rules-base'),
        canonical: '@table:rules-base/loot_table',
      },
      {
        kind: 'script',
        category: 'scripts',
        scriptId: 'damage_roll',
        canonical: '@script:damage_roll',
      },
      {
        kind: 'script',
        category: 'scripts',
        scriptId: 'critCheck',
        layerId: parseLayerId('rules-base'),
        canonical: '@script:rules-base/critCheck',
      },
      {
        kind: 'ui',
        category: 'scripts',
        layerId: parseLayerId('my-rpg'),
        canonical: '@ui:my-rpg',
      },
      {
        kind: 'actor',
        category: 'capabilities',
        characterId: 'valen',
        canonical: '@actor:valen',
      },
      {
        kind: 'actor',
        category: 'capabilities',
        characterId: 'elena',
        layerId: parseLayerId('cast-pack'),
        canonical: '@actor:cast-pack/elena',
      },
      {
        kind: 'opening',
        category: 'capabilities',
        openingId: 'opening-dock',
        canonical: '@opening:opening-dock',
      },
      {
        kind: 'opening',
        category: 'capabilities',
        openingId: 'opening-alt',
        layerId: parseLayerId('my-rpg'),
        canonical: '@opening:my-rpg/opening-alt',
      },
      {
        kind: 'cas',
        category: 'media',
        sha256: SHA_A,
        canonical: `@cas:${SHA_A}`,
      },
    ]);

    // Verify exactOptionalPropertyTypes hygiene: unqualified mentions omit layerId key
    const unqualifiedSection = extracted.elements.find(
      (e) => e.canonical === '@section:combat-rules',
    );
    expect(unqualifiedSection).toBeDefined();
    expect(unqualifiedSection !== undefined && Object.hasOwn(unqualifiedSection, 'layerId')).toBe(
      false,
    );
  });

  it('tokenizes prompts losslessly across CJK boundaries, sentence punctuation, and CAS URIs', () => {
    expect(tokenizeStudioMentions('')).toEqual([]);
    expect(tokenizeStudioMentions('plain text only')).toEqual([
      { kind: 'text', text: 'plain text only' },
    ]);

    const cjkPrompt = '请精简 @section:dm-core，并把 @state:pc.hp 上限调高。';
    const cjkSegments = tokenizeStudioMentions(cjkPrompt);
    expect(cjkSegments).toEqual([
      { kind: 'text', text: '请精简 ' },
      {
        kind: 'mention',
        raw: '@section:dm-core',
        mention: {
          kind: 'section',
          category: 'sections',
          targetId: 'dm-core',
          canonical: '@section:dm-core',
        },
      },
      { kind: 'text', text: '，并把 ' },
      {
        kind: 'mention',
        raw: '@state:pc.hp',
        mention: {
          kind: 'state',
          category: 'state',
          fieldPath: 'pc.hp',
          canonical: '@state:pc.hp',
        },
      },
      { kind: 'text', text: ' 上限调高。' },
    ]);

    const punctuatedPrompt = `Update @state:pc.hp. Check (@section:base-lore/combat-rules)... and <img src="cas://sha256/${SHA_B}" />!`;
    const punctuatedSegments = tokenizeStudioMentions(punctuatedPrompt);
    expect(punctuatedSegments).toEqual([
      { kind: 'text', text: 'Update ' },
      {
        kind: 'mention',
        raw: '@state:pc.hp',
        mention: {
          kind: 'state',
          category: 'state',
          fieldPath: 'pc.hp',
          canonical: '@state:pc.hp',
        },
      },
      { kind: 'text', text: '. Check (' },
      {
        kind: 'mention',
        raw: '@section:base-lore/combat-rules',
        mention: {
          kind: 'section',
          category: 'sections',
          targetId: 'combat-rules',
          layerId: parseLayerId('base-lore'),
          canonical: '@section:base-lore/combat-rules',
        },
      },
      { kind: 'text', text: ')... and <img src="' },
      {
        kind: 'mention',
        raw: `cas://sha256/${SHA_B}`,
        mention: {
          kind: 'cas',
          category: 'media',
          sha256: SHA_B,
          canonical: `@cas:${SHA_B}`,
        },
      },
      { kind: 'text', text: '" />!' },
    ]);

    // Lossless roundtrip check
    const reconstruct = (input: string): string =>
      tokenizeStudioMentions(input)
        .map((seg) => (seg.kind === 'text' ? seg.text : seg.raw))
        .join('');
    expect(reconstruct(cjkPrompt)).toBe(cjkPrompt);
    expect(reconstruct(punctuatedPrompt)).toBe(punctuatedPrompt);
  });

  it('ignores malformed IDs, invalid state paths, forbidden keys, and embedded email-like tokens', () => {
    const overlongLayer = 'a'.repeat(65);
    const overlongTarget = 'b'.repeat(129);
    const overlongSha = `${SHA_A}0`;
    const upperSha = SHA_A.toUpperCase();
    const prompt = [
      `Invalid layers: @layer:UpperCase @layer:-leading @layer:../escape @layer:foo/bar @layer:${overlongLayer} @layer: @layer:...`,
      `Invalid project/ui: @project:UpperCase @project:a/b @ui:UpperCase @ui:a/b`,
      `Invalid qualified targets: @section:/no-layer @section:base-lore/ @section:Upper/sec @section:a/b/c @section:../escape @section:${overlongTarget}`,
      `Invalid state paths: @state:pc..hp @state:-hp @state:pc.-hp @state:pc.__proto__ @state:constructor @state:${overlongTarget}`,
      `Invalid prototype keys: @section:__proto__ @trigger:prototype @table:constructor @script:__proto__ @opening:prototype`,
      `Invalid actor: @actor:UpperCase @actor:-bad @actor:a/b/c`,
      `Embedded email: user@layer:elena foo@cas:${SHA_A} bar@section:dm-core baz@state:pc.hp notcas://sha256/${SHA_B}`,
      `Invalid CAS: @cas:deadbeef @cas:${upperSha} @cas:${overlongSha} cas://sha256/${upperSha} cas://sha256/${overlongSha}`,
      `Valid survivor: @layer:ok-layer and @cas:${SHA_A}`,
    ].join('\n');

    expect(extractStudioAssetMentions(prompt)).toEqual({
      layerIds: [parseLayerId('ok-layer')],
      casSha256s: [SHA_A],
      fileMentions: [],
      elements: [
        {
          kind: 'layer',
          category: 'layers',
          layerId: parseLayerId('ok-layer'),
          canonical: '@layer:ok-layer',
        },
        {
          kind: 'cas',
          category: 'media',
          sha256: SHA_A,
          canonical: `@cas:${SHA_A}`,
        },
      ],
    });

    // Malformed tokens stay untouched inside surrounding text segments
    const invalidOnly =
      'Keep @state:pc..hp, @section:__proto__, @section:bad::id, and @section::leading as plain text.';
    expect(tokenizeStudioMentions(invalidOnly)).toEqual([{ kind: 'text', text: invalidOnly }]);
  });

  it('supports internal colons in namespaced element IDs while stripping trailing colon punctuation', () => {
    const prompt =
      '精简 @section:world:seed: 并调整 @trigger:lore:amber-shard 与 @section:rules-base/rules:dm-protocol。';
    const segments = tokenizeStudioMentions(prompt);
    expect(segments).toEqual([
      { kind: 'text', text: '精简 ' },
      {
        kind: 'mention',
        raw: '@section:world:seed',
        mention: {
          kind: 'section',
          category: 'sections',
          targetId: 'world:seed',
          canonical: '@section:world:seed',
        },
      },
      { kind: 'text', text: ': 并调整 ' },
      {
        kind: 'mention',
        raw: '@trigger:lore:amber-shard',
        mention: {
          kind: 'trigger',
          category: 'triggers',
          targetId: 'lore:amber-shard',
          canonical: '@trigger:lore:amber-shard',
        },
      },
      { kind: 'text', text: ' 与 ' },
      {
        kind: 'mention',
        raw: '@section:rules-base/rules:dm-protocol',
        mention: {
          kind: 'section',
          category: 'sections',
          targetId: 'rules:dm-protocol',
          layerId: parseLayerId('rules-base'),
          canonical: '@section:rules-base/rules:dm-protocol',
        },
      },
      { kind: 'text', text: '。' },
    ]);

    const reconstructed = segments.map((s) => (s.kind === 'text' ? s.text : s.raw)).join('');
    expect(reconstructed).toBe(prompt);
  });

  it('detects active @ autocomplete queries at cursorOffset accurately', () => {
    expect(detectActiveStudioAtQuery('@', 1)).toEqual({
      startOffset: 0,
      endOffset: 1,
      query: '',
    });
    expect(detectActiveStudioAtQuery('@layer:el', 9)).toEqual({
      startOffset: 0,
      endOffset: 9,
      query: 'layer:el',
    });
    expect(detectActiveStudioAtQuery('Use @cas:ab for icon', 11)).toEqual({
      startOffset: 4,
      endOffset: 11,
      query: 'cas:ab',
    });
    expect(detectActiveStudioAtQuery('line1\n@avatar', 13)).toEqual({
      startOffset: 6,
      endOffset: 13,
      query: 'avatar',
    });
    expect(detectActiveStudioAtQuery('hello\t@', 7)).toEqual({
      startOffset: 6,
      endOffset: 7,
      query: '',
    });

    // Negative cases: no active token, non-whitespace before @, whitespace after token, out-of-range cursor
    expect(detectActiveStudioAtQuery('@', 0)).toBeUndefined();
    expect(detectActiveStudioAtQuery('@layer:el', -1)).toBeUndefined();
    expect(detectActiveStudioAtQuery('@layer:el', 10)).toBeUndefined();
    expect(detectActiveStudioAtQuery('@layer:el', 2.5)).toBeUndefined();
    expect(detectActiveStudioAtQuery('user@example.com', 16)).toBeUndefined();
    expect(detectActiveStudioAtQuery('hello @@', 8)).toBeUndefined();
    expect(detectActiveStudioAtQuery('@layer:el next', 10)).toBeUndefined();
    expect(detectActiveStudioAtQuery('plain text without mention', 10)).toBeUndefined();
  });

  it('formats, extracts, deduplicates, validates, and tokenizes @image-model:<routeId> mentions', () => {
    expect(formatImageModelMention('siliconflow-images')).toBe('@image-model:siliconflow-images');
    expect(formatImageModelMention(' local-comfyui ')).toBe('@image-model:local-comfyui');

    const prompt = [
      'Use @image-model:google-gemini, (@image-model:openai-images), and @image-model:auto.',
      '中文场景：请用@image-model:siliconflow-images，帮我生成角色立绘（备选@image-model:dashscope-wanx）。',
      'Local routes: @image-model:local-sd-webui and @image-model:local-comfyui.',
      'Duplicate @image-model:google-gemini and @image-model:auto should deduplicate.',
      `Invalid slugs: @image-model:UpperCase @image-model:-leading @image-model:.leading @image-model:foo/bar @image-model:__proto__ @image-model: @image-model:${'a'.repeat(65)} user@image-model:google-gemini`,
    ].join('\n');

    const extracted = extractStudioAssetMentions(prompt);
    expect(extracted.layerIds).toEqual([]);
    expect(extracted.casSha256s).toEqual([]);
    expect(extracted.elements).toEqual([
      {
        kind: 'image-model',
        category: 'image-models',
        routeId: 'google-gemini',
        canonical: '@image-model:google-gemini',
      },
      {
        kind: 'image-model',
        category: 'image-models',
        routeId: 'openai-images',
        canonical: '@image-model:openai-images',
      },
      {
        kind: 'image-model',
        category: 'image-models',
        routeId: 'auto',
        canonical: '@image-model:auto',
      },
      {
        kind: 'image-model',
        category: 'image-models',
        routeId: 'siliconflow-images',
        canonical: '@image-model:siliconflow-images',
      },
      {
        kind: 'image-model',
        category: 'image-models',
        routeId: 'dashscope-wanx',
        canonical: '@image-model:dashscope-wanx',
      },
      {
        kind: 'image-model',
        category: 'image-models',
        routeId: 'local-sd-webui',
        canonical: '@image-model:local-sd-webui',
      },
      {
        kind: 'image-model',
        category: 'image-models',
        routeId: 'local-comfyui',
        canonical: '@image-model:local-comfyui',
      },
    ]);

    const cjkInput =
      '@image-model:siliconflow-images，帮我生成角色立绘（也可回退到 @image-model:auto）。';
    const cjkSegments = tokenizeStudioMentions(cjkInput);
    expect(cjkSegments).toEqual([
      {
        kind: 'mention',
        raw: '@image-model:siliconflow-images',
        mention: {
          kind: 'image-model',
          category: 'image-models',
          routeId: 'siliconflow-images',
          canonical: '@image-model:siliconflow-images',
        },
      },
      { kind: 'text', text: '，帮我生成角色立绘（也可回退到 ' },
      {
        kind: 'mention',
        raw: '@image-model:auto',
        mention: {
          kind: 'image-model',
          category: 'image-models',
          routeId: 'auto',
          canonical: '@image-model:auto',
        },
      },
      { kind: 'text', text: '）。' },
    ]);
    expect(cjkSegments.map((s) => (s.kind === 'text' ? s.text : s.raw)).join('')).toBe(cjkInput);

    const asciiPunct =
      'Try (@image-model:google-gemini), @image-model:flux.v1., or @image-model:local-comfyui: ok.';
    const asciiSegments = tokenizeStudioMentions(asciiPunct);
    expect(asciiSegments).toEqual([
      { kind: 'text', text: 'Try (' },
      {
        kind: 'mention',
        raw: '@image-model:google-gemini',
        mention: {
          kind: 'image-model',
          category: 'image-models',
          routeId: 'google-gemini',
          canonical: '@image-model:google-gemini',
        },
      },
      { kind: 'text', text: '), ' },
      {
        kind: 'mention',
        raw: '@image-model:flux.v1',
        mention: {
          kind: 'image-model',
          category: 'image-models',
          routeId: 'flux.v1',
          canonical: '@image-model:flux.v1',
        },
      },
      { kind: 'text', text: '., or ' },
      {
        kind: 'mention',
        raw: '@image-model:local-comfyui',
        mention: {
          kind: 'image-model',
          category: 'image-models',
          routeId: 'local-comfyui',
          canonical: '@image-model:local-comfyui',
        },
      },
      { kind: 'text', text: ': ok.' },
    ]);
    expect(asciiSegments.map((s) => (s.kind === 'text' ? s.text : s.raw)).join('')).toBe(
      asciiPunct,
    );

    const invalidOnly = 'Ignore @image-model:UpperCase and @image-model:foo/bar.';
    expect(tokenizeStudioMentions(invalidOnly)).toEqual([{ kind: 'text', text: invalidOnly }]);
  });
});

describe('SandboxUiSurfaceDef layout mode schema', () => {
  it('parses hud and stage layout modes, omits undefined mode, and preserves mode through foldLayerStack', () => {
    expect(sandboxUiLayoutModeSchema.parse('hud')).toBe('hud');
    expect(sandboxUiLayoutModeSchema.parse('stage')).toBe('stage');
    expect(() => sandboxUiLayoutModeSchema.parse('fullscreen')).toThrow();

    const withoutMode = sandboxUiSurfaceDefSchema.parse({
      title: 'Status HUD',
      html: '<div>HUD</div>',
    });
    expect(withoutMode).toEqual({
      title: 'Status HUD',
      html: '<div>HUD</div>',
    });
    expect(Object.hasOwn(withoutMode, 'mode')).toBe(false);

    const hudSurface = sandboxUiSurfaceDefSchema.parse({
      html: '<div>HUD</div>',
      mode: 'hud',
      heightPx: 240,
    });
    expect(hudSurface).toEqual({
      html: '<div>HUD</div>',
      heightPx: 240,
      mode: 'hud',
    });

    const stageLayer = parsePromptLayerDef({
      id: 'stage-game',
      version: '1.0.0',
      title: 'Stage Game',
      kind: 'vrecipe',
      sandboxUi: {
        title: 'Main Stage',
        html: '<main>Custom Stage</main>',
        mode: 'stage',
      },
    });
    expect(stageLayer.sandboxUi?.mode).toBe('stage');

    const folded = foldLayerStack([stageLayer]);
    expect(folded.sandboxUi).toEqual({
      title: 'Main Stage',
      html: '<main>Custom Stage</main>',
      mode: 'stage',
    });
  });
});

describe('project-scoped media filtering and MediaAssetSummary schema', () => {
  const SHA_C = parseCasSha256('1111111111111111111111111111111111111111111111111111111111111111');
  const SHA_D = parseCasSha256('2222222222222222222222222222222222222222222222222222222222222222');
  const SHA_E = parseCasSha256('3333333333333333333333333333333333333333333333333333333333333333');
  const SHA_F = parseCasSha256('4444444444444444444444444444444444444444444444444444444444444444');

  const makeAsset = (
    sha256: ReturnType<typeof parseCasSha256>,
    label: string,
    projectIds?: readonly ReturnType<typeof parseLayerId>[],
  ): MediaAssetSummary => ({
    sha256,
    uri: formatCasAssetUri(sha256),
    mimeType: 'image/png',
    sizeBytes: 128,
    label,
    tags: [],
    createdAtMs: 1700000000000,
    ...(projectIds !== undefined ? { projectIds } : {}),
  });

  it('validates optional projectIds on mediaAssetSummarySchema with exactOptionalPropertyTypes hygiene', () => {
    const legacy = mediaAssetSummarySchema.parse({
      sha256: SHA_A,
      uri: formatCasAssetUri(SHA_A),
      mimeType: 'image/png',
      sizeBytes: 64,
      label: 'legacy.png',
      tags: [],
      createdAtMs: 1700000000000,
    });
    expect(Object.hasOwn(legacy, 'projectIds')).toBe(false);

    const linked = mediaAssetSummarySchema.parse({
      sha256: SHA_B,
      uri: formatCasAssetUri(SHA_B),
      mimeType: 'image/webp',
      sizeBytes: 256,
      label: 'linked.webp',
      tags: ['portrait'],
      createdAtMs: 1700000000000,
      projectIds: ['proj-alpha', 'proj-beta'],
    });
    expect(linked.projectIds).toEqual([parseLayerId('proj-alpha'), parseLayerId('proj-beta')]);

    expect(() =>
      mediaAssetSummarySchema.parse({
        sha256: SHA_B,
        uri: formatCasAssetUri(SHA_B),
        mimeType: 'image/webp',
        sizeBytes: 256,
        label: 'bad.webp',
        tags: [],
        createdAtMs: 1700000000000,
        projectIds: ['Bad Upper'],
      }),
    ).toThrow();
  });

  it('filters media assets strictly by active project, stack layer links, CAS references, and legacy fallback', () => {
    const projA = parseLayerId('proj-alpha');
    const projB = parseLayerId('proj-beta');
    const sharedCast = parseLayerId('shared-cast');

    const legacyMock = makeAsset(SHA_A, 'legacy-mock.png');
    const ownedByA = makeAsset(SHA_B, 'alpha-cover.png', [projA]);
    const ownedBySharedCast = makeAsset(SHA_C, 'shared-portrait.png', [sharedCast]);
    const unlinkedButReferenced = makeAsset(SHA_D, 'inline-stage-art.png', []);
    const unlinkedOrphan = makeAsset(SHA_E, 'orphan.png', []);
    const ownedByBOnly = makeAsset(SHA_F, 'beta-only.png', [projB]);

    const allAssets: readonly MediaAssetSummary[] = [
      legacyMock,
      ownedByA,
      ownedBySharedCast,
      unlinkedButReferenced,
      unlinkedOrphan,
      ownedByBOnly,
    ];

    // No activeRootId returns input reference unchanged
    expect(filterMediaAssetsForProject(allAssets, {})).toBe(allAssets);

    const stackLayers = [
      parsePromptLayerDef({
        id: sharedCast,
        version: '1.0.0',
        title: 'Shared Cast',
        kind: 'vlayer',
        capabilities: {
          [BUILTIN_CAPABILITY_IDS.cast]: {
            actors: {
              hero: {
                id: 'hero',
                name: 'Hero',
                presentation: { avatar: formatCasAssetUri(SHA_D) },
              },
            },
          },
        },
      }),
      parsePromptLayerDef({
        id: projA,
        version: '1.0.0',
        title: 'Project Alpha',
        kind: 'vrecipe',
        includes: [sharedCast],
      }),
    ];

    // Active project A keeps: legacy mock, linked to projA, linked to sharedCast in stack,
    // and directly referenced in stack layers — excluding orphan and projB-only assets.
    const forA = filterMediaAssetsForProject(allAssets, {
      activeRootId: projA,
      activeStackLayerIds: new Set([sharedCast, projA]),
      activeStackLayers: stackLayers,
    });
    expect(forA.map((a) => a.label)).toEqual([
      'legacy-mock.png',
      'alpha-cover.png',
      'shared-portrait.png',
      'inline-stage-art.png',
    ]);

    // Active project B without stack references only sees legacy mock and projB-linked asset
    const forB = filterMediaAssetsForProject(allAssets, {
      activeRootId: projB,
      activeStackLayerIds: new Set([projB]),
      activeStackLayers: [
        parsePromptLayerDef({
          id: projB,
          version: '1.0.0',
          title: 'Project Beta',
          kind: 'vrecipe',
        }),
      ],
    });
    expect(forB.map((a) => a.label)).toEqual(['legacy-mock.png', 'beta-only.png']);
  });
});
