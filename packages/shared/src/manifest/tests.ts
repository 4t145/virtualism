import { describe, expect, it } from 'vitest';
import {
  DomainError,
  parseCasAssetUri,
  parseCharacterId,
  parseOverlayId,
  parseScenarioId,
  parseWorldId,
} from '../ids.ts';
import {
  applyOverlayPatches,
  type CharacterDef,
  type OverlayPatchDef,
  parseCharacterDef,
  parseOverlayPatchDef,
  parseRawCharacterDef,
  parseScenarioDef,
  parseVirtualismPackageExt,
  parseWorldDef,
  type ScenarioDef,
  type WorldDef,
} from '../manifest.ts';

const AVATAR_URI = parseCasAssetUri(
  'cas://sha256/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
);
const ALT_AVATAR_URI = parseCasAssetUri(
  'cas://sha256/fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210',
);

const BASE_WORLD: WorldDef = parseWorldDef({
  id: 'eldoria',
  version: '1.0.0',
  title: 'Eldoria',
  tier0Blocks: [
    { id: 'b-2', order: 20, content: 'Magic has a price.' },
    { id: 'b-1', order: 10, content: 'The realm rests on floating isles.' },
  ],
  loreEntries: [
    {
      id: 'lore-key',
      order: 10,
      content: 'The brass key opens the crypt.',
      trigger: { keywords: ['brass key'], scanWindowTurns: 2 },
      lifecycle: { stickyTurns: 2, cooldownTurns: 1 },
    },
  ],
  ruleBlocks: [{ id: 'rule-1', order: 5, when: 'turn >= 1', content: 'Keep tension steady.' }],
  stateContract: {
    fields: {
      hp: { kind: 'integer', min: 0, max: 100 },
      secretFlag: { kind: 'boolean', visibility: 'secret' },
    },
    initialState: { hp: 50, secretFlag: false },
  },
});

const BASE_CHAR: CharacterDef = parseCharacterDef({
  id: 'elena',
  version: '1.0.0',
  name: 'Elena',
  persona: {
    coreIdentity: 'Archivist of the Silver Spire.',
    speechStyle: 'Measured and precise.',
  },
  presentation: {
    avatar: AVATAR_URI,
    accentHue: 210,
  },
});

const BASE_SCENARIO: ScenarioDef = parseScenarioDef({
  id: 'spire-arrival',
  version: '1.0.0',
  title: 'Arrival at the Spire',
  mode: 'dm',
  worldId: 'eldoria',
  characterIds: ['elena'],
  openings: [
    {
      id: 'open-1',
      title: 'Dusk',
      segments: [{ kind: 'narration', id: 'seg-0', markdown: 'Dusk falls.', closed: true }],
    },
  ],
  options: { tailPlacement: 'after-user', enableGenerativeA2UI: false },
});

describe('manifest schemas and deterministic overlay folding', () => {
  it('validates raw and runtime manifests and throws DomainError on invalid payloads', () => {
    const rawChar = parseRawCharacterDef({
      id: 'kael',
      version: '1.0.0',
      name: 'Kael',
      persona: { coreIdentity: 'Wandering bladesmith.' },
      presentation: { avatar: './assets/kael.webp' },
    });
    expect(rawChar.presentation.avatar).toBe('./assets/kael.webp');

    const pkgExt = parseVirtualismPackageExt({
      schemaVersion: 1,
      worlds: ['./worlds/eldoria.yaml'],
      contentDependencies: { '@community/base-lore': '^1.0.0' },
      sourceUrl: 'https://example.com/pack.vtavern',
    });
    expect(pkgExt.schemaVersion).toBe(1);

    expect(() => parseWorldDef({ id: 'BAD ID', version: '1.0.0', title: 'Bad' })).toThrowError(
      DomainError,
    );
    expect(() =>
      parseCharacterDef({
        id: 'elena',
        version: '1.0.0',
        name: 'Elena',
        persona: { coreIdentity: 'Test' },
        presentation: { avatar: './relative-not-allowed-at-runtime.png' },
      }),
    ).toThrowError(DomainError);
  });

  it('folds overlays strictly in (priority ASC, id ASC) order with KeyedListPatch and StateContractPatchDef', () => {
    const overlayLate: OverlayPatchDef = parseOverlayPatchDef({
      id: 'z-override',
      version: '1.0.0',
      title: 'Late Tie-Breaker',
      priority: 10,
      patches: [
        {
          targetKind: 'world',
          targetId: 'eldoria',
          title: 'Eldoria Shattered',
          tier0Blocks: {
            removeIds: ['b-2'],
            upsert: [{ id: 'b-0', order: 1, content: 'First axiom.' }],
          },
          stateContract: {
            fieldsPatch: {
              hp: { kind: 'integer', min: 0, max: 200 },
              mana: { kind: 'integer', min: 0, max: 50 },
            },
            initialStateMerge: { hp: { $delta: 20 }, mana: 30, secretFlag: true },
          },
        },
        {
          targetKind: 'character',
          targetId: 'elena',
          name: 'Archivist Elena',
          personaPatch: { speechStyle: 'Urgent and guarded.' },
          presentationPatch: { avatar: ALT_AVATAR_URI },
        },
        {
          targetKind: 'scenario',
          targetId: 'spire-arrival',
          optionsPatch: { enableGenerativeA2UI: true },
        },
      ],
    });

    const overlayEarly: OverlayPatchDef = parseOverlayPatchDef({
      id: 'a-first',
      version: '1.0.0',
      title: 'Early Tie-Breaker',
      priority: 10,
      patches: [
        {
          targetKind: 'world',
          targetId: 'eldoria',
          title: 'Eldoria Intermediate',
          stateContract: {
            initialStateMerge: { hp: 80 },
          },
        },
      ],
    });

    const worldId = parseWorldId('eldoria');
    const charId = parseCharacterId('elena');
    const scenarioId = parseScenarioId('spire-arrival');
    expect(parseOverlayId('a-first')).toBe('a-first');

    // Pass overlays in reverse order to verify deterministic (priority ASC, id ASC) sorting
    const folded = applyOverlayPatches(
      {
        worlds: { [worldId]: BASE_WORLD },
        characters: { [charId]: BASE_CHAR },
        scenarios: { [scenarioId]: BASE_SCENARIO },
      },
      [overlayLate, overlayEarly],
    );

    const nextWorld = folded.worlds[worldId];
    expect(nextWorld?.title).toBe('Eldoria Shattered');
    expect(nextWorld?.tier0Blocks.map((b) => b.id)).toEqual(['b-0', 'b-1']);
    const initial = nextWorld?.stateContract?.initialState;
    expect(initial?.['hp']).toBe(100);
    expect(initial?.['mana']).toBe(30);
    expect(initial?.['secretFlag']).toBe(true);

    const nextChar = folded.characters[charId];
    expect(nextChar?.name).toBe('Archivist Elena');
    expect(nextChar?.persona.coreIdentity).toBe('Archivist of the Silver Spire.');
    expect(nextChar?.persona.speechStyle).toBe('Urgent and guarded.');
    expect(nextChar?.presentation.avatar).toBe(ALT_AVATAR_URI);

    const nextScenario = folded.scenarios[scenarioId];
    expect(nextScenario?.options?.enableGenerativeA2UI).toBe(true);
    expect(nextScenario?.options?.tailPlacement).toBe('after-user');
  });
});
