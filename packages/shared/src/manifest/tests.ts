import { describe, expect, it } from 'vitest';
import { DomainError, parseCasAssetUri } from '../ids.ts';
import {
  mergeStateContract,
  mergeStateContracts,
  parseCharacterDef,
  parseVirtualismPackageExt,
  type StateContractDef,
} from '../manifest.ts';

const AVATAR_URI = parseCasAssetUri(
  'cas://sha256/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
);

describe('manifest schemas and homomorphic state contract merging', () => {
  it('validates character snapshots with optional avatar and pure-layer package manifests', () => {
    const withAvatar = parseCharacterDef({
      id: 'elena',
      version: '1.0.0',
      name: 'Elena',
      persona: { coreIdentity: 'Archivist of the Silver Spire.' },
      presentation: { avatar: AVATAR_URI, accentHue: 210 },
    });
    expect(withAvatar.presentation.avatar).toBe(AVATAR_URI);

    const withoutAvatar = parseCharacterDef({
      id: 'kael',
      version: '1.0.0',
      name: 'Kael',
      persona: { coreIdentity: 'Wandering bladesmith.' },
      presentation: { accentHue: 30 },
    });
    expect(withoutAvatar.presentation.avatar).toBeUndefined();

    const pkgExt = parseVirtualismPackageExt({
      schemaVersion: 1,
      layers: ['./layers/eldoria.json'],
      contentDependencies: { '@community/base-lore': '^1.0.0' },
      sourceUrl: 'https://example.com/pack.vtavern',
    });
    expect(pkgExt.schemaVersion).toBe(1);
    expect(pkgExt.layers).toEqual(['./layers/eldoria.json']);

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

  it('merges state contracts with fieldsPatch deletions, $delta clamping, and secret writes', () => {
    const base: StateContractDef = {
      fields: {
        hp: { kind: 'integer', min: 0, max: 100 },
        obsolete: { kind: 'string' },
        secretFlag: { kind: 'boolean', visibility: 'secret' },
      },
      initialState: { hp: 50, obsolete: 'remove-me', secretFlag: false },
    };

    const patched = mergeStateContract(base, {
      fieldsPatch: {
        hp: { kind: 'integer', min: 0, max: 200 },
        obsolete: null,
        mana: { kind: 'integer', min: 0, max: 50 },
      },
      initialStateMerge: { hp: { $delta: 30 }, mana: 25, obsolete: null, secretFlag: true },
    });

    expect(patched?.fields['obsolete']).toBeUndefined();
    expect(patched?.fields['mana']?.kind).toBe('integer');
    expect(patched?.initialState).toEqual({
      hp: 80,
      mana: 25,
      secretFlag: true,
    });

    const combined = mergeStateContracts([
      base,
      {
        fields: { stamina: { kind: 'integer', min: 0, max: 100 } },
        initialState: { stamina: 40 },
      },
    ]);
    expect(combined?.initialState['stamina']).toBe(40);
    expect(combined?.initialState['hp']).toBe(50);
  });
});
