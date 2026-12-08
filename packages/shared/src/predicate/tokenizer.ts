export const MAX_EXPR_LENGTH = 1024;

export type Token =
  | { readonly kind: 'number'; readonly value: number; readonly pos: number }
  | { readonly kind: 'string'; readonly value: string; readonly pos: number }
  | { readonly kind: 'boolean'; readonly value: boolean; readonly pos: number }
  | { readonly kind: 'null'; readonly pos: number }
  | { readonly kind: 'ident'; readonly name: string; readonly pos: number }
  | {
      readonly kind: 'op';
      readonly op: '||' | '&&' | '==' | '!=' | '<' | '<=' | '>' | '>=' | '+' | '-' | '!';
      readonly pos: number;
    }
  | { readonly kind: 'punct'; readonly ch: '.' | '(' | ')' | '[' | ']' | ','; readonly pos: number }
  | { readonly kind: 'eof'; readonly pos: number };

export type TokenizeResult =
  | { readonly ok: true; readonly tokens: readonly Token[] }
  | {
      readonly ok: false;
      readonly code: 'SYNTAX_ERROR' | 'LIMIT_EXCEEDED';
      readonly detail: string;
    };

function isWhitespace(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';
}

function isDigit(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return c >= 48 && c <= 57;
}

function isIdentStart(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36;
}

function isIdentPart(ch: string): boolean {
  return isIdentStart(ch) || isDigit(ch);
}

export function tokenizePredicate(expression: string): TokenizeResult {
  if (expression.length > MAX_EXPR_LENGTH) {
    return {
      ok: false,
      code: 'LIMIT_EXCEEDED',
      detail: `Expression length ${expression.length} exceeds limit ${MAX_EXPR_LENGTH}`,
    };
  }

  const tokens: Token[] = [];
  let i = 0;
  const len = expression.length;

  while (i < len) {
    const ch = expression.charAt(i);
    if (isWhitespace(ch)) {
      i += 1;
      continue;
    }

    const start = i;

    // Two-character operators
    if (i + 1 < len) {
      const two = expression.slice(i, i + 2);
      if (
        two === '||' ||
        two === '&&' ||
        two === '==' ||
        two === '!=' ||
        two === '<=' ||
        two === '>='
      ) {
        tokens.push({ kind: 'op', op: two, pos: start });
        i += 2;
        continue;
      }
    }

    // Single-character operators
    if (ch === '<' || ch === '>' || ch === '+' || ch === '-' || ch === '!') {
      tokens.push({ kind: 'op', op: ch, pos: start });
      i += 1;
      continue;
    }

    // Punctuation
    if (ch === '.' || ch === '(' || ch === ')' || ch === '[' || ch === ']' || ch === ',') {
      tokens.push({ kind: 'punct', ch, pos: start });
      i += 1;
      continue;
    }

    // String literals
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i += 1;
      let strVal = '';
      let terminated = false;
      while (i < len) {
        const cur = expression.charAt(i);
        if (cur === '\\') {
          i += 1;
          if (i >= len) {
            return {
              ok: false,
              code: 'SYNTAX_ERROR',
              detail: `Unterminated escape sequence at position ${start}`,
            };
          }
          const esc = expression.charAt(i);
          if (esc === '"') strVal += '"';
          else if (esc === "'") strVal += "'";
          else if (esc === '\\') strVal += '\\';
          else if (esc === 'n') strVal += '\n';
          else if (esc === 'r') strVal += '\r';
          else if (esc === 't') strVal += '\t';
          else {
            return {
              ok: false,
              code: 'SYNTAX_ERROR',
              detail: `Unsupported string escape "\\${esc}" at position ${i}`,
            };
          }
          i += 1;
          continue;
        }
        if (cur === quote) {
          i += 1;
          terminated = true;
          break;
        }
        strVal += cur;
        i += 1;
      }
      if (!terminated) {
        return {
          ok: false,
          code: 'SYNTAX_ERROR',
          detail: `Unterminated string literal at position ${start}`,
        };
      }
      tokens.push({ kind: 'string', value: strVal, pos: start });
      continue;
    }

    // Numbers
    if (isDigit(ch)) {
      while (i < len && isDigit(expression.charAt(i))) {
        i += 1;
      }
      if (i < len && expression.charAt(i) === '.') {
        i += 1;
        if (i >= len || !isDigit(expression.charAt(i))) {
          return {
            ok: false,
            code: 'SYNTAX_ERROR',
            detail: `Invalid decimal number at position ${start}`,
          };
        }
        while (i < len && isDigit(expression.charAt(i))) {
          i += 1;
        }
      }
      if (i < len && expression.charAt(i) === '.') {
        return {
          ok: false,
          code: 'SYNTAX_ERROR',
          detail: `Invalid numeric literal at position ${start}`,
        };
      }
      const rawNum = expression.slice(start, i);
      const numVal = Number(rawNum);
      if (!Number.isFinite(numVal)) {
        return {
          ok: false,
          code: 'SYNTAX_ERROR',
          detail: `Non-finite numeric literal "${rawNum}" at position ${start}`,
        };
      }
      tokens.push({ kind: 'number', value: numVal, pos: start });
      continue;
    }

    // Identifiers and keywords
    if (isIdentStart(ch)) {
      while (i < len && isIdentPart(expression.charAt(i))) {
        i += 1;
      }
      const word = expression.slice(start, i);
      if (word === 'true') {
        tokens.push({ kind: 'boolean', value: true, pos: start });
      } else if (word === 'false') {
        tokens.push({ kind: 'boolean', value: false, pos: start });
      } else if (word === 'null') {
        tokens.push({ kind: 'null', pos: start });
      } else {
        tokens.push({ kind: 'ident', name: word, pos: start });
      }
      continue;
    }

    return {
      ok: false,
      code: 'SYNTAX_ERROR',
      detail: `Unexpected character "${ch}" at position ${start}`,
    };
  }

  tokens.push({ kind: 'eof', pos: len });
  return { ok: true, tokens };
}
