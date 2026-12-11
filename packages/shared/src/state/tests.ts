import { describe, expect, it } from 'vitest';
import type { JsonObject } from '../ids.ts';
import type { StateContractDef } from '../manifest.ts';
import {
  collectPublicStateContractTexts,
  formatCompactPublicStateSchemaSummary,
  formatPublicStateContractLines,
} from '../state.ts';

describe('state contract public schema formatters', () => {
  it('returns empty output when no public fields or initialWorldState keys exist', () => {
    expect(formatPublicStateContractLines(undefined)).toEqual([]);
    expect(formatPublicStateContractLines(undefined, {})).toEqual([]);
    expect(formatCompactPublicStateSchemaSummary(undefined, {})).toBe('');

    const secretOnlyContract: StateContractDef = {
      fields: {
        secretPlot: { kind: 'string', visibility: 'secret', description: 'Hidden conspiracy' },
        secretVault: {
          kind: 'object',
          properties: {
            pinCode: { kind: 'integer', visibility: 'secret' },
          },
        },
        secretRecords: {
          kind: 'collection',
          itemFields: {
            codename: { kind: 'string', visibility: 'secret' },
          },
        },
      },
      initialState: {
        secretPlot: 'classified',
        secretVault: { pinCode: 9999 },
        secretRecords: {},
      },
    };

    expect(
      formatPublicStateContractLines(secretOnlyContract, secretOnlyContract.initialState),
    ).toEqual([]);
    expect(
      formatCompactPublicStateSchemaSummary(secretOnlyContract, secretOnlyContract.initialState),
    ).toBe('');
    expect(collectPublicStateContractTexts(secretOnlyContract)).toEqual([]);
  });

  it('formats empty collections with full itemFields, bounds, enums, nested objects, and fallback initial keys while stripping secrets recursively', () => {
    const contract: StateContractDef = {
      fields: {
        phase: {
          kind: 'string',
          enumValues: ['onboarding', 'active', 'ended'],
          description: 'Current game phase',
        },
        secretTwist: {
          kind: 'string',
          visibility: 'secret',
          description: 'DO_NOT_EXPOSE_TWIST',
        },
        player: {
          kind: 'object',
          description: 'Core player sheet',
          properties: {
            hp: { kind: 'integer', min: 0, maxRef: 'maxHp', description: 'Current health' },
            maxHp: { kind: 'integer', min: 1 },
            points: { kind: 'integer', min: 0 },
            hiddenCurse: { kind: 'boolean', visibility: 'secret', description: 'DO_NOT_EXPOSE' },
          },
        },
        dossiers: {
          kind: 'collection',
          description: 'Discovered character cards',
          itemFields: {
            name: { kind: 'string', description: 'Character display name' },
            depth: { kind: 'integer', min: 0, max: 100, description: 'Relationship depth' },
            secretAgenda: { kind: 'string', visibility: 'secret', description: 'TOP_SECRET' },
          },
        },
      },
      initialState: {
        phase: 'onboarding',
        secretTwist: 'butler-did-it',
        player: { hp: 20, maxHp: 20, points: 0, hiddenCurse: true },
        dossiers: {},
        customFlag: true,
        customScore: 42.5,
      },
    };

    const lines = formatPublicStateContractLines(contract, contract.initialState);
    const rendered = lines.join('\n');

    expect(lines).toEqual([
      '- customFlag: boolean',
      '- customScore: number',
      '- dossiers: collection<entryId, { depth: integer [0..100], name: string }> — Discovered character cards',
      '  - <entryId>.depth: integer [0..100] — Relationship depth',
      '  - <entryId>.name: string — Character display name',
      '- phase: string ("onboarding" | "active" | "ended") — Current game phase',
      '- player: { hp: integer [0..maxRef:maxHp], maxHp: integer [min:1], points: integer [min:0] } — Core player sheet',
      '  - hp: integer [0..maxRef:maxHp] — Current health',
    ]);

    // Zero secret field leakage at any nesting depth
    expect(rendered).not.toContain('secretTwist');
    expect(rendered).not.toContain('DO_NOT_EXPOSE');
    expect(rendered).not.toContain('hiddenCurse');
    expect(rendered).not.toContain('secretAgenda');
    expect(rendered).not.toContain('TOP_SECRET');

    const compact = formatCompactPublicStateSchemaSummary(contract, contract.initialState);
    expect(compact).toContain(
      'dossiers: collection<entryId, { depth: integer [0..100] (Relationship depth), name: string (Character display name) }> (Discovered character cards)',
    );
    expect(compact).toContain(
      'phase: string ("onboarding" | "active" | "ended") (Current game phase)',
    );
    expect(compact).toContain(
      'player: { hp: integer [0..maxRef:maxHp] (Current health), maxHp: integer [min:1], points: integer [min:0] } (Core player sheet)',
    );
    expect(compact).toContain('customFlag: boolean');
    expect(compact).not.toContain('secretTwist');
    expect(compact).not.toContain('secretAgenda');
    expect(compact).not.toContain('hiddenCurse');
  });

  it('produces 100% byte-identical output regardless of key insertion order (UTF-16 sorted)', () => {
    const contractA: StateContractDef = {
      fields: {
        zeta: { kind: 'integer', max: 10 },
        Alpha: { kind: 'boolean' },
        beta: {
          kind: 'collection',
          itemFields: {
            zKey: { kind: 'string' },
            aKey: { kind: 'number', min: -1, max: 1 },
          },
        },
      },
      initialState: { zExtra: 1, aExtra: 'hi' },
    };
    const contractB: StateContractDef = {
      fields: {
        beta: {
          kind: 'collection',
          itemFields: {
            aKey: { kind: 'number', min: -1, max: 1 },
            zKey: { kind: 'string' },
          },
        },
        Alpha: { kind: 'boolean' },
        zeta: { kind: 'integer', max: 10 },
      },
      initialState: { aExtra: 'hi', zExtra: 1 },
    };

    const initialA: JsonObject = { zExtra: 1, aExtra: 'hi' };
    const initialB: JsonObject = { aExtra: 'hi', zExtra: 1 };

    expect(formatPublicStateContractLines(contractA, initialA)).toEqual(
      formatPublicStateContractLines(contractB, initialB),
    );
    expect(formatCompactPublicStateSchemaSummary(contractA, initialA)).toBe(
      formatCompactPublicStateSchemaSummary(contractB, initialB),
    );
    // UTF-16 order: 'Alpha' ('A'=65) precedes 'aExtra' ('a'=97)
    expect(formatPublicStateContractLines(contractA, initialA)[0]).toBe('- Alpha: boolean');
  });

  it('caps compact summary length cleanly without splitting UTF-16 surrogate pairs', () => {
    const contract: StateContractDef = {
      fields: {
        status: { kind: 'string', description: '🌟🌟🌟🌟🌟🌟🌟🌟🌟🌟' },
        notes: { kind: 'string', description: 'Long narrative tracking field for live UI sync' },
      },
      initialState: {},
    };

    const capped = formatCompactPublicStateSchemaSummary(contract, {}, 30);
    expect(capped.length).toBeLessThanOrEqual(30);
    expect(capped.endsWith('...')).toBe(true);
    // Ensure no unpaired high surrogate remains before '...'
    const body = capped.slice(0, -3);
    const lastCode = body.charCodeAt(body.length - 1);
    expect(lastCode >= 0xd800 && lastCode <= 0xdbff).toBe(false);
  });
});
