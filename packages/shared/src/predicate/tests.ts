import { describe, expect, it } from 'vitest';
import {
  evaluateWhen,
  MAX_AST_DEPTH,
  MAX_EXPR_LENGTH,
  type PredicateEvalContext,
} from '../predicate.ts';

const SAMPLE_CTX: PredicateEvalContext = {
  turn: 5,
  state: {
    actors: {
      elena: {
        hp: 12,
        maxHp: 20,
        role: 'mage',
        alive: true,
        tags: ['arcane', 'ally'],
      },
    },
    inventory: {
      lantern: { qty: 1 },
      rusty_key: { qty: 1 },
    },
    flags: {
      doorOpen: false,
      zero: 0,
      emptyStr: '',
      nullish: null,
    },
    badKey: '__proto__',
  },
};

describe('predicate evaluator', () => {
  it('evaluates nested paths, arithmetic, comparisons, precedence, and short-circuiting', () => {
    expect(
      evaluateWhen('state.actors.elena.hp + 8 == state.actors.elena.maxHp', SAMPLE_CTX),
    ).toEqual({
      ok: true,
      matched: true,
    });
    expect(evaluateWhen('turn >= 5 && state.actors.elena.hp < 15', SAMPLE_CTX)).toEqual({
      ok: true,
      matched: true,
    });
    expect(evaluateWhen('!state.flags.doorOpen || false', SAMPLE_CTX)).toEqual({
      ok: true,
      matched: true,
    });
    expect(evaluateWhen('-state.actors.elena.hp == -12', SAMPLE_CTX)).toEqual({
      ok: true,
      matched: true,
    });
    // Short-circuit prevents EVAL_TYPE_ERROR on dead RHS branch
    expect(evaluateWhen('false && (state.actors.elena.role + 1)', SAMPLE_CTX)).toEqual({
      ok: true,
      matched: false,
    });
    expect(evaluateWhen('true || (state.actors.elena.role - 1)', SAMPLE_CTX)).toEqual({
      ok: true,
      matched: true,
    });
  });

  it('enforces strict type-safe equality without JS coercion and safe missing traversal', () => {
    expect(evaluateWhen('state.missing.deep.path == null', SAMPLE_CTX)).toEqual({
      ok: true,
      matched: true,
    });
    expect(evaluateWhen('state.flags.nullish == state.missing', SAMPLE_CTX)).toEqual({
      ok: true,
      matched: true,
    });
    expect(evaluateWhen('state.flags.zero == ""', SAMPLE_CTX)).toEqual({
      ok: true,
      matched: false,
    });
    expect(evaluateWhen('state.flags.doorOpen == 0', SAMPLE_CTX)).toEqual({
      ok: true,
      matched: false,
    });
    expect(evaluateWhen('1 == "1"', SAMPLE_CTX)).toEqual({
      ok: true,
      matched: false,
    });
    expect(evaluateWhen('state.missing < 10', SAMPLE_CTX)).toEqual({
      ok: true,
      matched: false,
    });
    expect(evaluateWhen('"alpha" < "beta"', SAMPLE_CTX)).toEqual({
      ok: true,
      matched: true,
    });
  });

  it('supports whitelist builtins has, get, count, and in with array literals', () => {
    expect(evaluateWhen("has(state.inventory, 'rusty_key')", SAMPLE_CTX)).toEqual({
      ok: true,
      matched: true,
    });
    expect(evaluateWhen("has(state.missing, 'rusty_key')", SAMPLE_CTX)).toEqual({
      ok: true,
      matched: false,
    });
    expect(evaluateWhen("get(state.actors.elena, 'role') == 'mage'", SAMPLE_CTX)).toEqual({
      ok: true,
      matched: true,
    });
    expect(evaluateWhen('count(state.inventory) == 2', SAMPLE_CTX)).toEqual({
      ok: true,
      matched: true,
    });
    expect(evaluateWhen('count(state.actors.elena.tags) == 2', SAMPLE_CTX)).toEqual({
      ok: true,
      matched: true,
    });
    expect(evaluateWhen('count(state.missing) == 0', SAMPLE_CTX)).toEqual({
      ok: true,
      matched: true,
    });
    expect(evaluateWhen("in(state.actors.elena.role, ['mage', 'cleric'])", SAMPLE_CTX)).toEqual({
      ok: true,
      matched: true,
    });
    expect(evaluateWhen("in('lantern', state.inventory)", SAMPLE_CTX)).toEqual({
      ok: true,
      matched: true,
    });
    expect(evaluateWhen('state.actors.elena.tags[1] == "ally"', SAMPLE_CTX)).toEqual({
      ok: true,
      matched: true,
    });
  });

  it('blocks __proto__, prototype, and constructor across dot, bracket, and builtin calls', () => {
    const attacks = [
      'state.__proto__',
      'state.prototype',
      'state.constructor',
      'state["__proto__"]',
      "state['constructor']",
      'state[state.badKey]',
      'state.missing["__proto__"]',
      'has(state, "__proto__")',
      'get(state, "prototype")',
      'in("constructor", state)',
    ];

    for (const expr of attacks) {
      const res = evaluateWhen(expr, SAMPLE_CTX);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe('FORBIDDEN_PROPERTY');
      }
    }
  });

  it('returns SYNTAX_ERROR and EVAL_TYPE_ERROR on invalid functions, roots, or operand types', () => {
    const syntaxCases = [
      '',
      'window.location',
      'eval("1")',
      'has(state)',
      'count(state, 2)',
      'state.actors()',
      '"unterminated',
      '1..2',
    ];
    for (const expr of syntaxCases) {
      const res = evaluateWhen(expr, SAMPLE_CTX);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe('SYNTAX_ERROR');
      }
    }

    const typeCases = ['"a" + "b"', 'state.missing + 1', '-state.actors.elena.role', 'count(123)'];
    for (const expr of typeCases) {
      const res = evaluateWhen(expr, SAMPLE_CTX);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe('EVAL_TYPE_ERROR');
      }
    }
  });

  it('enforces DoS limits for length, AST depth, and AST node count', () => {
    const tooLong = `turn == ${'1'.repeat(MAX_EXPR_LENGTH)}`;
    const lenRes = evaluateWhen(tooLong, SAMPLE_CTX);
    expect(lenRes.ok).toBe(false);
    if (!lenRes.ok) {
      expect(lenRes.code).toBe('LIMIT_EXCEEDED');
    }

    const deepParens = `${'('.repeat(MAX_AST_DEPTH + 2)}true${')'.repeat(MAX_AST_DEPTH + 2)}`;
    const depthRes = evaluateWhen(deepParens, SAMPLE_CTX);
    expect(depthRes.ok).toBe(false);
    if (!depthRes.ok) {
      expect(depthRes.code).toBe('LIMIT_EXCEEDED');
    }

    const tooManyNodes = Array.from({ length: 140 }, () => '1').join('+');
    const nodesRes = evaluateWhen(tooManyNodes, SAMPLE_CTX);
    expect(nodesRes.ok).toBe(false);
    if (!nodesRes.ok) {
      expect(nodesRes.code).toBe('LIMIT_EXCEEDED');
    }
  });
});
