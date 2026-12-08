import { describe, expect, it } from 'vitest';
import {
  assertNever,
  DomainError,
  extractCasSha256,
  formatCasAssetUri,
  invariant,
  parseCasAssetUri,
  parseCasSha256,
  parseCharacterId,
  parseOverlayId,
  parseScenarioId,
  parseThemeId,
  parseWorldId,
  SessionId,
  SessionSeq,
} from '../ids.ts';

const VALID_HEX = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';

describe('ids', () => {
  it('parses and trims valid slug branded IDs', () => {
    expect(parseWorldId('  eldoria.v1_alpha-01  ')).toBe('eldoria.v1_alpha-01');
    expect(parseCharacterId('elena')).toBe('elena');
    expect(parseScenarioId('0-intro')).toBe('0-intro');
    expect(parseOverlayId('local.headcanon_1')).toBe('local.headcanon_1');
    expect(parseThemeId('obsidian')).toBe('obsidian');
    expect(parseWorldId('a'.repeat(64))).toBe('a'.repeat(64));
  });

  it('rejects malformed slug IDs with specific DomainError codes', () => {
    const cases: ReadonlyArray<readonly [() => unknown, string]> = [
      [() => parseWorldId(''), 'INVALID_WORLD_ID'],
      [() => parseWorldId('UpperCase'), 'INVALID_WORLD_ID'],
      [() => parseCharacterId('-leading-dash'), 'INVALID_CHARACTER_ID'],
      [() => parseScenarioId('a'.repeat(65)), 'INVALID_SCENARIO_ID'],
      [() => parseOverlayId('../escape'), 'INVALID_OVERLAY_ID'],
      [() => parseThemeId('bad space'), 'INVALID_THEME_ID'],
    ];

    for (const [fn, expectedCode] of cases) {
      try {
        fn();
        expect.unreachable(`Expected DomainError(${expectedCode})`);
      } catch (err: unknown) {
        expect(err).toBeInstanceOf(DomainError);
        expect((err as DomainError).code).toBe(expectedCode);
      }
    }
  });

  it('normalizes CasSha256 and strictly validates CasAssetUri', () => {
    const sha = parseCasSha256(`  ${VALID_HEX.toUpperCase()}  `);
    expect(sha).toBe(VALID_HEX);

    const uri = formatCasAssetUri(sha);
    expect(uri).toBe(`cas://sha256/${VALID_HEX}`);
    expect(parseCasAssetUri(`  ${uri}  `)).toBe(uri);
    expect(extractCasSha256(uri)).toBe(sha);

    expect(() => parseCasSha256('deadbeef')).toThrowError(DomainError);
    expect(() => parseCasAssetUri(`cas://sha256/${VALID_HEX.toUpperCase()}`)).toThrowError(
      DomainError,
    );
    expect(() => parseCasAssetUri(`http://sha256/${VALID_HEX}`)).toThrowError(DomainError);
  });

  it('re-exports SessionId and SessionSeq brand constructors from @deepseek-ai/dsh-session', () => {
    const sid = SessionId('sess-001');
    const seq = SessionSeq(42);
    expect(sid).toBe('sess-001');
    expect(seq).toBe(42);
  });

  it('enforces invariant and assertNever via DomainError', () => {
    expect(() => invariant(true, 'ok')).not.toThrow();
    expect(() => invariant(false, 'broken', 'CUSTOM_CODE')).toThrowError(DomainError);
    try {
      invariant(false, 'broken', 'CUSTOM_CODE');
    } catch (err: unknown) {
      expect(err).toBeInstanceOf(DomainError);
      expect((err as DomainError).code).toBe('CUSTOM_CODE');
    }

    const unexpected = 'ghost' as never;
    expect(() => assertNever(unexpected)).toThrowError(DomainError);
  });
});
