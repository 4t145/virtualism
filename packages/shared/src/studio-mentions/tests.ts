import { describe, expect, it } from 'vitest';
import {
  detectActiveStudioAtQuery,
  extractStudioAssetMentions,
  foldLayerStack,
  formatCasMention,
  formatLayerMention,
  parseCasSha256,
  parseLayerId,
  parsePromptLayerDef,
  sandboxUiLayoutModeSchema,
  sandboxUiSurfaceDefSchema,
} from '../index.ts';

const SHA_A = parseCasSha256('0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef');
const SHA_B = parseCasSha256('fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210');

describe('studio-mentions grammar and helpers', () => {
  it('formats canonical @layer and @cas mention tokens', () => {
    expect(formatLayerMention(parseLayerId('elena.v1_alpha-01'))).toBe('@layer:elena.v1_alpha-01');
    expect(formatCasMention(SHA_A)).toBe(`@cas:${SHA_A}`);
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
  });

  it('ignores malformed layer IDs, invalid CAS hashes, and embedded email-like tokens', () => {
    const overlongLayer = 'a'.repeat(65);
    const overlongSha = `${SHA_A}0`;
    const upperSha = SHA_A.toUpperCase();
    const prompt = [
      `Invalid layers: @layer:UpperCase @layer:-leading @layer:../escape @layer:foo/bar @layer:${overlongLayer} @layer: @layer:...`,
      `Embedded email: user@layer:elena foo@cas:${SHA_A} notcas://sha256/${SHA_B}`,
      `Invalid CAS: @cas:deadbeef @cas:${upperSha} @cas:${overlongSha} cas://sha256/${upperSha} cas://sha256/${overlongSha}`,
      `Valid survivor: @layer:ok-layer and @cas:${SHA_A}`,
    ].join('\n');

    expect(extractStudioAssetMentions(prompt)).toEqual({
      layerIds: [parseLayerId('ok-layer')],
      casSha256s: [SHA_A],
    });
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
