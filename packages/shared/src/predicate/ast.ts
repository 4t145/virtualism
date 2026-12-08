import type { PredicateErrorCode } from '../predicate.ts';
import type { Token } from './tokenizer.ts';

export const MAX_AST_DEPTH = 24;
export const MAX_AST_NODES = 256;

export const FORBIDDEN_PROPERTY_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'prototype',
  'constructor',
]);

export type BuiltinFunctionName = 'has' | 'get' | 'count' | 'in';

const BUILTIN_ARITY: Readonly<Record<BuiltinFunctionName, number>> = {
  has: 2,
  get: 2,
  count: 1,
  in: 2,
};

function isBuiltinFunctionName(name: string): name is BuiltinFunctionName {
  return name === 'has' || name === 'get' || name === 'count' || name === 'in';
}

export type PredicateBinaryOp = '||' | '&&' | '==' | '!=' | '<' | '<=' | '>' | '>=' | '+' | '-';
export type PredicateUnaryOp = '!' | '-';

export type PredicateAst =
  | { readonly kind: 'literal'; readonly value: string | number | boolean | null }
  | { readonly kind: 'root'; readonly name: 'state' | 'turn' }
  | { readonly kind: 'array'; readonly elements: readonly PredicateAst[] }
  | { readonly kind: 'unary'; readonly op: PredicateUnaryOp; readonly operand: PredicateAst }
  | {
      readonly kind: 'binary';
      readonly op: PredicateBinaryOp;
      readonly left: PredicateAst;
      readonly right: PredicateAst;
    }
  | { readonly kind: 'member'; readonly object: PredicateAst; readonly property: string }
  | { readonly kind: 'index'; readonly object: PredicateAst; readonly index: PredicateAst }
  | {
      readonly kind: 'call';
      readonly callee: BuiltinFunctionName;
      readonly args: readonly PredicateAst[];
    };

export type ParseAstResult =
  | { readonly ok: true; readonly ast: PredicateAst }
  | { readonly ok: false; readonly code: PredicateErrorCode; readonly detail: string };

function binaryPrecedence(token: Token): number {
  if (token.kind !== 'op') return 0;
  switch (token.op) {
    case '||':
      return 10;
    case '&&':
      return 20;
    case '==':
    case '!=':
      return 30;
    case '<':
    case '<=':
    case '>':
    case '>=':
      return 40;
    case '+':
    case '-':
      return 50;
    case '!':
      return 0;
  }
}

const UNARY_PRECEDENCE = 60;
const POSTFIX_PRECEDENCE = 70;

class ParseAbort extends Error {
  readonly code: PredicateErrorCode;
  readonly detail: string;

  constructor(code: PredicateErrorCode, detail: string) {
    super(detail);
    this.code = code;
    this.detail = detail;
  }
}

class PrattParser {
  private pos = 0;
  private nodeCount = 0;

  constructor(private readonly tokens: readonly Token[]) {}

  parse(): PredicateAst {
    if (this.peek().kind === 'eof') {
      throw new ParseAbort('SYNTAX_ERROR', 'Empty predicate expression');
    }
    const expr = this.parseExpression(0, 1);
    const trailing = this.peek();
    if (trailing.kind !== 'eof') {
      throw new ParseAbort(
        'SYNTAX_ERROR',
        `Unexpected trailing token "${trailing.kind}" at position ${trailing.pos}`,
      );
    }
    return expr;
  }

  private peek(): Token {
    const tok = this.tokens[this.pos];
    if (tok !== undefined) {
      return tok;
    }
    return { kind: 'eof', pos: 0 };
  }

  private advance(): Token {
    const tok = this.peek();
    if (tok.kind !== 'eof') {
      this.pos += 1;
    }
    return tok;
  }

  private bumpNodes(depth: number): void {
    if (depth > MAX_AST_DEPTH) {
      throw new ParseAbort('LIMIT_EXCEEDED', `AST depth exceeded limit ${MAX_AST_DEPTH}`);
    }
    this.nodeCount += 1;
    if (this.nodeCount > MAX_AST_NODES) {
      throw new ParseAbort('LIMIT_EXCEEDED', `AST node count exceeded limit ${MAX_AST_NODES}`);
    }
  }

  private expectPunct(ch: '.' | '(' | ')' | '[' | ']' | ','): void {
    const tok = this.advance();
    if (tok.kind !== 'punct' || tok.ch !== ch) {
      throw new ParseAbort('SYNTAX_ERROR', `Expected "${ch}" at position ${tok.pos}`);
    }
  }

  private parseExpression(minPrecedence: number, depth: number): PredicateAst {
    if (depth > MAX_AST_DEPTH) {
      throw new ParseAbort('LIMIT_EXCEEDED', `AST depth exceeded limit ${MAX_AST_DEPTH}`);
    }

    let left = this.parsePrefix(depth);

    while (true) {
      const next = this.peek();

      // Postfix property access `.ident` and dynamic index `[expr]`
      if (
        POSTFIX_PRECEDENCE > minPrecedence &&
        next.kind === 'punct' &&
        (next.ch === '.' || next.ch === '[')
      ) {
        if (next.ch === '.') {
          this.advance();
          const propTok = this.advance();
          if (propTok.kind !== 'ident') {
            throw new ParseAbort(
              'SYNTAX_ERROR',
              `Expected property identifier after "." at position ${propTok.pos}`,
            );
          }
          if (FORBIDDEN_PROPERTY_KEYS.has(propTok.name)) {
            throw new ParseAbort(
              'FORBIDDEN_PROPERTY',
              `Access to forbidden property "${propTok.name}" is blocked`,
            );
          }
          this.bumpNodes(depth + 1);
          left = { kind: 'member', object: left, property: propTok.name };
          continue;
        }

        // `[expr]`
        this.advance();
        const indexExpr = this.parseExpression(0, depth + 1);
        this.expectPunct(']');
        this.bumpNodes(depth + 1);
        left = { kind: 'index', object: left, index: indexExpr };
        continue;
      }

      const prec = binaryPrecedence(next);
      if (prec <= minPrecedence || next.kind !== 'op' || next.op === '!') {
        break;
      }

      const op = next.op;
      this.advance();
      const right = this.parseExpression(prec, depth + 1);
      this.bumpNodes(depth + 1);
      left = { kind: 'binary', op, left, right };
    }

    return left;
  }

  private parsePrefix(depth: number): PredicateAst {
    const tok = this.advance();

    if (tok.kind === 'number' || tok.kind === 'string' || tok.kind === 'boolean') {
      this.bumpNodes(depth);
      return { kind: 'literal', value: tok.value };
    }

    if (tok.kind === 'null') {
      this.bumpNodes(depth);
      return { kind: 'literal', value: null };
    }

    if (tok.kind === 'op' && (tok.op === '!' || tok.op === '-')) {
      const operand = this.parseExpression(UNARY_PRECEDENCE, depth + 1);
      this.bumpNodes(depth);
      return { kind: 'unary', op: tok.op, operand };
    }

    if (tok.kind === 'punct' && tok.ch === '(') {
      const inner = this.parseExpression(0, depth + 1);
      this.expectPunct(')');
      return inner;
    }

    if (tok.kind === 'punct' && tok.ch === '[') {
      const elements: PredicateAst[] = [];
      const afterBracket = this.peek();
      if (!(afterBracket.kind === 'punct' && afterBracket.ch === ']')) {
        while (true) {
          elements.push(this.parseExpression(0, depth + 1));
          const sep = this.peek();
          if (sep.kind === 'punct' && sep.ch === ',') {
            this.advance();
            continue;
          }
          break;
        }
      }
      this.expectPunct(']');
      this.bumpNodes(depth);
      return { kind: 'array', elements };
    }

    if (tok.kind === 'ident') {
      const next = this.peek();
      if (next.kind === 'punct' && next.ch === '(') {
        this.advance(); // consume '('
        const args: PredicateAst[] = [];
        const afterOpen = this.peek();
        if (!(afterOpen.kind === 'punct' && afterOpen.ch === ')')) {
          while (true) {
            args.push(this.parseExpression(0, depth + 1));
            const sep = this.peek();
            if (sep.kind === 'punct' && sep.ch === ',') {
              this.advance();
              continue;
            }
            break;
          }
        }
        this.expectPunct(')');

        if (!isBuiltinFunctionName(tok.name)) {
          throw new ParseAbort(
            'SYNTAX_ERROR',
            `Unknown predicate function "${tok.name}" at position ${tok.pos}`,
          );
        }
        const expectedArity = BUILTIN_ARITY[tok.name];
        if (args.length !== expectedArity) {
          throw new ParseAbort(
            'SYNTAX_ERROR',
            `Function "${tok.name}" expects ${expectedArity} argument(s), got ${args.length}`,
          );
        }
        this.bumpNodes(depth);
        return { kind: 'call', callee: tok.name, args };
      }

      if (tok.name === 'state' || tok.name === 'turn') {
        this.bumpNodes(depth);
        return { kind: 'root', name: tok.name };
      }

      throw new ParseAbort(
        'SYNTAX_ERROR',
        `Unknown root identifier "${tok.name}" at position ${tok.pos} (only "state" and "turn" are bound)`,
      );
    }

    throw new ParseAbort('SYNTAX_ERROR', `Unexpected token "${tok.kind}" at position ${tok.pos}`);
  }
}

export function parsePredicateAst(tokens: readonly Token[]): ParseAstResult {
  const parser = new PrattParser(tokens);
  try {
    return { ok: true, ast: parser.parse() };
  } catch (err: unknown) {
    if (err instanceof ParseAbort) {
      return { ok: false, code: err.code, detail: err.detail };
    }
    throw err;
  }
}
