import { assertNever, isPlainObject, type JsonObject, type JsonValue } from './ids.ts';
import {
  FORBIDDEN_PROPERTY_KEYS,
  MAX_AST_DEPTH,
  MAX_AST_NODES,
  type PredicateAst,
  parsePredicateAst,
} from './predicate/ast.ts';
import { MAX_EXPR_LENGTH, tokenizePredicate } from './predicate/tokenizer.ts';

export { MAX_AST_DEPTH, MAX_AST_NODES, MAX_EXPR_LENGTH };

export interface PredicateEvalContext {
  readonly state: Readonly<JsonObject>;
  readonly turn: number;
}

export type PredicateErrorCode =
  | 'SYNTAX_ERROR'
  | 'FORBIDDEN_PROPERTY'
  | 'LIMIT_EXCEEDED'
  | 'EVAL_TYPE_ERROR';

export type PredicateResult =
  | { readonly ok: true; readonly matched: boolean }
  | { readonly ok: false; readonly code: PredicateErrorCode; readonly detail: string };

type RuntimeValue = JsonValue | undefined | readonly RuntimeValue[];

class EvalAbort extends Error {
  readonly code: PredicateErrorCode;
  readonly detail: string;

  constructor(code: PredicateErrorCode, detail: string) {
    super(detail);
    this.code = code;
    this.detail = detail;
  }
}

function toTruthy(value: RuntimeValue): boolean {
  if (value === false || value === null || value === undefined || value === 0 || value === '') {
    return false;
  }
  if (typeof value === 'number' && Number.isNaN(value)) {
    return false;
  }
  return true;
}

function strictPredicateEqual(left: RuntimeValue, right: RuntimeValue): boolean {
  const leftNullish = left === null || left === undefined;
  const rightNullish = right === null || right === undefined;
  if (leftNullish && rightNullish) {
    return true;
  }
  if (leftNullish || rightNullish) {
    return false;
  }
  if (typeof left !== typeof right) {
    return false;
  }
  return left === right;
}

function assertNotForbiddenKey(key: string): void {
  if (FORBIDDEN_PROPERTY_KEYS.has(key)) {
    throw new EvalAbort('FORBIDDEN_PROPERTY', `Access to forbidden property "${key}" is blocked`);
  }
}

function readSafeProperty(target: RuntimeValue, key: RuntimeValue): RuntimeValue {
  if (typeof key === 'string') {
    assertNotForbiddenKey(key);
  }
  if (target === null || target === undefined) {
    return undefined;
  }
  if (Array.isArray(target)) {
    if (typeof key === 'number' && Number.isInteger(key) && key >= 0 && key < target.length) {
      return target[key];
    }
    return undefined;
  }
  if (isPlainObject(target)) {
    if (typeof key === 'string') {
      return Object.hasOwn(target, key) ? (target[key] as RuntimeValue) : undefined;
    }
    if (typeof key === 'number' && Number.isFinite(key)) {
      const strKey = String(key);
      assertNotForbiddenKey(strKey);
      return Object.hasOwn(target, strKey) ? (target[strKey] as RuntimeValue) : undefined;
    }
    return undefined;
  }
  return undefined;
}

function evaluateNode(node: PredicateAst, ctx: Readonly<PredicateEvalContext>): RuntimeValue {
  switch (node.kind) {
    case 'literal':
      return node.value;

    case 'root':
      return node.name === 'state' ? ctx.state : ctx.turn;

    case 'array':
      return node.elements.map((el) => evaluateNode(el, ctx));

    case 'unary': {
      const val = evaluateNode(node.operand, ctx);
      if (node.op === '!') {
        return !toTruthy(val);
      }
      if (typeof val !== 'number' || !Number.isFinite(val)) {
        throw new EvalAbort(
          'EVAL_TYPE_ERROR',
          `Unary "-" requires a finite number, received ${typeof val}`,
        );
      }
      const negated = -val;
      return negated === 0 ? 0 : negated;
    }

    case 'binary': {
      if (node.op === '||') {
        const left = evaluateNode(node.left, ctx);
        return toTruthy(left) ? left : evaluateNode(node.right, ctx);
      }
      if (node.op === '&&') {
        const left = evaluateNode(node.left, ctx);
        return !toTruthy(left) ? left : evaluateNode(node.right, ctx);
      }

      const left = evaluateNode(node.left, ctx);
      const right = evaluateNode(node.right, ctx);

      if (node.op === '==') {
        return strictPredicateEqual(left, right);
      }
      if (node.op === '!=') {
        return !strictPredicateEqual(left, right);
      }

      if (node.op === '<' || node.op === '<=' || node.op === '>' || node.op === '>=') {
        if (
          typeof left === 'number' &&
          typeof right === 'number' &&
          Number.isFinite(left) &&
          Number.isFinite(right)
        ) {
          if (node.op === '<') return left < right;
          if (node.op === '<=') return left <= right;
          if (node.op === '>') return left > right;
          return left >= right;
        }
        if (typeof left === 'string' && typeof right === 'string') {
          if (node.op === '<') return left < right;
          if (node.op === '<=') return left <= right;
          if (node.op === '>') return left > right;
          return left >= right;
        }
        return false;
      }

      // Binary '+' and '-' strictly require finite numbers
      if (
        typeof left !== 'number' ||
        typeof right !== 'number' ||
        !Number.isFinite(left) ||
        !Number.isFinite(right)
      ) {
        throw new EvalAbort(
          'EVAL_TYPE_ERROR',
          `Operator "${node.op}" requires finite numeric operands`,
        );
      }
      const computed = node.op === '+' ? left + right : left - right;
      if (!Number.isFinite(computed)) {
        throw new EvalAbort('EVAL_TYPE_ERROR', `Operator "${node.op}" produced non-finite number`);
      }
      return computed === 0 ? 0 : computed;
    }

    case 'member': {
      assertNotForbiddenKey(node.property);
      const obj = evaluateNode(node.object, ctx);
      return readSafeProperty(obj, node.property);
    }

    case 'index': {
      const obj = evaluateNode(node.object, ctx);
      const key = evaluateNode(node.index, ctx);
      return readSafeProperty(obj, key);
    }

    case 'call': {
      switch (node.callee) {
        case 'has': {
          const dictArg = node.args[0];
          const keyArg = node.args[1];
          if (dictArg === undefined || keyArg === undefined) {
            throw new EvalAbort('SYNTAX_ERROR', 'has() requires 2 arguments');
          }
          const dict = evaluateNode(dictArg, ctx);
          const key = evaluateNode(keyArg, ctx);
          if (typeof key === 'string') {
            assertNotForbiddenKey(key);
          }
          if (dict === null || dict === undefined) {
            return false;
          }
          if (isPlainObject(dict) && typeof key === 'string') {
            return Object.hasOwn(dict, key);
          }
          return false;
        }

        case 'get': {
          const dictArg = node.args[0];
          const keyArg = node.args[1];
          if (dictArg === undefined || keyArg === undefined) {
            throw new EvalAbort('SYNTAX_ERROR', 'get() requires 2 arguments');
          }
          const dict = evaluateNode(dictArg, ctx);
          const key = evaluateNode(keyArg, ctx);
          return readSafeProperty(dict, key);
        }

        case 'count': {
          const targetArg = node.args[0];
          if (targetArg === undefined) {
            throw new EvalAbort('SYNTAX_ERROR', 'count() requires 1 argument');
          }
          const target = evaluateNode(targetArg, ctx);
          if (target === null || target === undefined) {
            return 0;
          }
          if (Array.isArray(target)) {
            return target.length;
          }
          if (isPlainObject(target)) {
            return Object.keys(target).length;
          }
          throw new EvalAbort(
            'EVAL_TYPE_ERROR',
            `count() expects an object, array, null, or undefined, received ${typeof target}`,
          );
        }

        case 'in': {
          const valArg = node.args[0];
          const containerArg = node.args[1];
          if (valArg === undefined || containerArg === undefined) {
            throw new EvalAbort('SYNTAX_ERROR', 'in() requires 2 arguments');
          }
          const val = evaluateNode(valArg, ctx);
          const container = evaluateNode(containerArg, ctx);
          if (container === null || container === undefined) {
            return false;
          }
          if (Array.isArray(container)) {
            return container.some((el) => strictPredicateEqual(val, el));
          }
          if (isPlainObject(container)) {
            if (typeof val === 'string') {
              assertNotForbiddenKey(val);
              return Object.hasOwn(container, val);
            }
            return false;
          }
          return false;
        }

        default:
          return assertNever(node.callee);
      }
    }

    default:
      return assertNever(node);
  }
}

/**
 * Evaluates a safe, code-free boolean predicate expression against `{ state, turn }`
 * using a bounded Pratt parser with zero `eval`/`Function` usage.
 */
export function evaluateWhen(
  expression: string,
  ctx: Readonly<PredicateEvalContext>,
): PredicateResult {
  const tokenized = tokenizePredicate(expression);
  if (!tokenized.ok) {
    return tokenized;
  }

  const parsed = parsePredicateAst(tokenized.tokens);
  if (!parsed.ok) {
    return parsed;
  }

  try {
    const raw = evaluateNode(parsed.ast, ctx);
    return { ok: true, matched: toTruthy(raw) };
  } catch (err: unknown) {
    if (err instanceof EvalAbort) {
      return { ok: false, code: err.code, detail: err.detail };
    }
    throw err;
  }
}
