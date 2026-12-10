import { DomainError } from '@virtualism/shared';

export const MIN_SANDBOX_DICE_COUNT = 1;
export const MAX_SANDBOX_DICE_COUNT = 100;
export const MIN_SANDBOX_DICE_SIDES = 2;
export const MAX_SANDBOX_DICE_SIDES = 1000;
export const MAX_DICE_EXPRESSION_LENGTH = 256;
export const MAX_DICE_TERMS = 32;

const UINT32_RANGE = 0x1_0000_0000;

export interface SandboxRng {
  next(): number;
  int(min: number, max: number): number;
  pick<T>(items: readonly T[]): T | undefined;
  shuffle<T>(items: readonly T[]): T[];
}

export interface DiceRollResult {
  readonly expression: string;
  readonly rolls: readonly number[];
  readonly kept: readonly number[];
  readonly modifier: number;
  readonly total: number;
}

export interface SandboxDice {
  roll(expression: string): DiceRollResult;
}

type DiceSelectorMode = 'kh' | 'kl' | 'dh' | 'dl';

interface DiceSelector {
  readonly mode: DiceSelectorMode;
  readonly count: number;
}

type ParsedDiceTerm =
  | {
      readonly kind: 'dice';
      readonly sign: 1 | -1;
      readonly count: number;
      readonly sides: number;
      readonly selector?: DiceSelector;
    }
  | {
      readonly kind: 'const';
      readonly sign: 1 | -1;
      readonly value: number;
    };

function clampInt(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function rotl32(x: number, k: number): number {
  return ((x << k) | (x >>> (32 - k))) >>> 0;
}

/**
 * Hashes an arbitrary seed string into four non-zero 32-bit unsigned integers (`cyrb128`)
 * suitable for initializing `xoshiro128**`.
 */
function hashSeed128(seed: string): readonly [number, number, number, number] {
  let h1 = 1779033703;
  let h2 = 3144134277;
  let h3 = 1013904242;
  let h4 = 2773480762;
  for (let i = 0; i < seed.length; i += 1) {
    const k = seed.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  let s0 = (h1 ^ h2 ^ h3 ^ h4) >>> 0;
  const s1 = (h2 ^ s0) >>> 0;
  const s2 = (h3 ^ s0) >>> 0;
  const s3 = (h4 ^ s0) >>> 0;
  if ((s0 | s1 | s2 | s3) === 0) {
    s0 = 1;
  }
  return [s0, s1, s2, s3];
}

/**
 * Creates a deterministic seeded `xoshiro128**` PRNG with unbiased integer range drawing.
 */
export function createSandboxRng(seed: string): SandboxRng {
  let [s0, s1, s2, s3] = hashSeed128(seed);

  function nextUint32(): number {
    const result = Math.imul(rotl32(Math.imul(s1, 5), 7), 9) >>> 0;
    const t = (s1 << 9) >>> 0;
    s2 = (s2 ^ s0) >>> 0;
    s3 = (s3 ^ s1) >>> 0;
    s1 = (s1 ^ s2) >>> 0;
    s0 = (s0 ^ s3) >>> 0;
    s2 = (s2 ^ t) >>> 0;
    s3 = rotl32(s3, 11);
    return result;
  }

  function next(): number {
    return nextUint32() / UINT32_RANGE;
  }

  function int(min: number, max: number): number {
    if (!Number.isFinite(min) || !Number.isFinite(max)) {
      throw new RangeError('rng.int: min and max must be finite numbers');
    }
    const lo = Math.ceil(min);
    const hi = Math.floor(max);
    if (lo > hi) {
      throw new RangeError(`rng.int: min (${String(min)}) must be <= max (${String(max)})`);
    }
    const span = hi - lo + 1;
    if (span <= 1) {
      return lo;
    }
    if (span <= UINT32_RANGE) {
      const limit = Math.floor(UINT32_RANGE / span) * span;
      while (true) {
        const v = nextUint32();
        if (v < limit) {
          return lo + (v % span);
        }
      }
    }
    return lo + Math.floor(next() * span);
  }

  function pick<T>(items: readonly T[]): T | undefined {
    if (items.length === 0) {
      return undefined;
    }
    return items[int(0, items.length - 1)];
  }

  function shuffle<T>(items: readonly T[]): T[] {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = int(0, i);
      const tmp = copy[i];
      const swap = copy[j];
      if (tmp !== undefined && swap !== undefined) {
        copy[i] = swap;
        copy[j] = tmp;
      }
    }
    return copy;
  }

  return Object.freeze({ next, int, pick, shuffle });
}

function isDigitCode(code: number): boolean {
  return code >= 48 && code <= 57;
}

function isAsciiLetterCode(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isWhitespaceCode(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13;
}

function parseSelectorMode(raw: string): DiceSelectorMode | undefined {
  switch (raw) {
    case 'kh':
    case 'kl':
    case 'dh':
    case 'dl':
      return raw;
    default:
      return undefined;
  }
}

/**
 * State-machine parser for TRPG dice expressions (e.g. `"2d20kh1 + 5"`, `"4d6dl1"`,
 * `"2d8 + 1d6 + 3"`). Clamps dice counts to `[1, 100]` and sides to `[2, 1000]`.
 *
 * @throws {DomainError} `INVALID_DICE_EXPRESSION`
 */
export function parseDiceExpression(rawExpression: string): readonly ParsedDiceTerm[] {
  const expr = rawExpression.trim();
  if (expr.length === 0) {
    throw new DomainError('INVALID_DICE_EXPRESSION', 'Dice expression must be non-empty');
  }
  if (expr.length > MAX_DICE_EXPRESSION_LENGTH) {
    throw new DomainError(
      'INVALID_DICE_EXPRESSION',
      `Dice expression exceeds maximum length of ${MAX_DICE_EXPRESSION_LENGTH} characters`,
    );
  }

  const terms: ParsedDiceTerm[] = [];
  let pos = 0;

  const skipWs = (): void => {
    while (pos < expr.length && isWhitespaceCode(expr.charCodeAt(pos))) {
      pos += 1;
    }
  };

  const readDigits = (): string => {
    const start = pos;
    while (pos < expr.length && isDigitCode(expr.charCodeAt(pos))) {
      pos += 1;
    }
    return expr.slice(start, pos);
  };

  const readLetters = (): string => {
    const start = pos;
    while (pos < expr.length && isAsciiLetterCode(expr.charCodeAt(pos))) {
      pos += 1;
    }
    return expr.slice(start, pos);
  };

  while (pos < expr.length) {
    skipWs();
    let sign: 1 | -1 = 1;
    const ch = expr[pos];
    if (terms.length === 0) {
      if (ch === '+') {
        pos += 1;
        skipWs();
      } else if (ch === '-') {
        sign = -1;
        pos += 1;
        skipWs();
      }
    } else {
      if (ch === '+') {
        pos += 1;
        skipWs();
      } else if (ch === '-') {
        sign = -1;
        pos += 1;
        skipWs();
      } else {
        throw new DomainError(
          'INVALID_DICE_EXPRESSION',
          `Expected "+" or "-" at position ${pos} in dice expression "${rawExpression}"`,
        );
      }
    }

    if (pos >= expr.length) {
      throw new DomainError(
        'INVALID_DICE_EXPRESSION',
        `Unexpected end of dice expression "${rawExpression}"`,
      );
    }

    const leadingDigits = readDigits();
    const afterDigits = expr[pos];

    if (afterDigits === 'd' || afterDigits === 'D') {
      pos += 1;
      const sidesDigits = readDigits();
      if (sidesDigits.length === 0) {
        throw new DomainError(
          'INVALID_DICE_EXPRESSION',
          `Missing die sides after "d" at position ${pos} in "${rawExpression}"`,
        );
      }
      const rawCount = leadingDigits.length === 0 ? 1 : Number.parseInt(leadingDigits, 10);
      const rawSides = Number.parseInt(sidesDigits, 10);
      const count = clampInt(rawCount, MIN_SANDBOX_DICE_COUNT, MAX_SANDBOX_DICE_COUNT);
      const sides = clampInt(rawSides, MIN_SANDBOX_DICE_SIDES, MAX_SANDBOX_DICE_SIDES);

      let selector: DiceSelector | undefined;
      if (pos < expr.length && isAsciiLetterCode(expr.charCodeAt(pos))) {
        const modWord = readLetters().toLowerCase();
        const mode = parseSelectorMode(modWord);
        if (mode === undefined) {
          throw new DomainError(
            'INVALID_DICE_EXPRESSION',
            `Unsupported dice modifier "${modWord}" in "${rawExpression}"`,
          );
        }
        const selectorDigits = readDigits();
        const selectorCount = selectorDigits.length === 0 ? 1 : Number.parseInt(selectorDigits, 10);
        selector = { mode, count: selectorCount };
      }

      terms.push({
        kind: 'dice',
        sign,
        count,
        sides,
        ...(selector !== undefined ? { selector } : {}),
      });
    } else if (leadingDigits.length > 0) {
      const value = Number.parseInt(leadingDigits, 10);
      if (!Number.isSafeInteger(value)) {
        throw new DomainError(
          'INVALID_DICE_EXPRESSION',
          `Numeric constant out of range in "${rawExpression}"`,
        );
      }
      terms.push({ kind: 'const', sign, value });
    } else {
      throw new DomainError(
        'INVALID_DICE_EXPRESSION',
        `Unexpected character "${afterDigits ?? ''}" at position ${pos} in "${rawExpression}"`,
      );
    }

    if (terms.length > MAX_DICE_TERMS) {
      throw new DomainError(
        'INVALID_DICE_EXPRESSION',
        `Dice expression exceeds maximum of ${MAX_DICE_TERMS} terms`,
      );
    }

    skipWs();
  }

  return terms;
}

/**
 * Creates a deterministic TRPG dice evaluator backed by the given `SandboxRng`.
 */
export function createSandboxDice(rng: SandboxRng): SandboxDice {
  function roll(expression: string): DiceRollResult {
    const trimmed = expression.trim();
    const terms = parseDiceExpression(trimmed);
    const rolls: number[] = [];
    const kept: number[] = [];
    let modifier = 0;
    let diceSum = 0;

    for (const term of terms) {
      if (term.kind === 'const') {
        modifier += term.sign * term.value;
        continue;
      }

      const termRolls: number[] = [];
      for (let i = 0; i < term.count; i += 1) {
        const face = rng.int(1, term.sides);
        termRolls.push(face);
        rolls.push(face);
      }

      let keptMask: boolean[];
      if (term.selector === undefined) {
        keptMask = new Array<boolean>(term.count).fill(true);
      } else {
        const { mode, count: selCount } = term.selector;
        const indices = Array.from({ length: term.count }, (_, idx) => idx);
        const sortDesc = mode === 'kh' || mode === 'dh';
        indices.sort((a, b) => {
          const va = termRolls[a] ?? 0;
          const vb = termRolls[b] ?? 0;
          if (va !== vb) {
            return sortDesc ? vb - va : va - vb;
          }
          return a - b;
        });
        const clampedSel = clampInt(selCount, 0, term.count);
        const keepIt = mode === 'kh' || mode === 'kl';
        keptMask = new Array<boolean>(term.count).fill(!keepIt);
        for (let i = 0; i < clampedSel; i += 1) {
          const idx = indices[i];
          if (idx !== undefined) {
            keptMask[idx] = keepIt;
          }
        }
      }

      for (let i = 0; i < termRolls.length; i += 1) {
        if (keptMask[i] === true) {
          const face = termRolls[i] ?? 0;
          const signed = term.sign * face;
          kept.push(signed);
          diceSum += signed;
        }
      }
    }

    return Object.freeze({
      expression: trimmed,
      rolls: Object.freeze(rolls),
      kept: Object.freeze(kept),
      modifier,
      total: diceSum + modifier,
    });
  }

  return Object.freeze({ roll });
}

/**
 * Pure ES2024 JavaScript runtime defining `createSandboxRng` and `createSandboxDice`
 * with bit-for-bit identical semantics to the TypeScript host helpers above, embedded
 * directly inside the isolated Worker-Thread VM context.
 */
export const SANDBOX_DICE_WORKER_RUNTIME_JS = `
const MIN_DICE_COUNT = ${MIN_SANDBOX_DICE_COUNT};
const MAX_DICE_COUNT = ${MAX_SANDBOX_DICE_COUNT};
const MIN_DICE_SIDES = ${MIN_SANDBOX_DICE_SIDES};
const MAX_DICE_SIDES = ${MAX_SANDBOX_DICE_SIDES};
const MAX_DICE_EXPR_LEN = ${MAX_DICE_EXPRESSION_LENGTH};
const MAX_DICE_TERM_COUNT = ${MAX_DICE_TERMS};
const UINT32_RANGE = 0x100000000;

function clampInt(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function rotl32(x, k) {
  return ((x << k) | (x >>> (32 - k))) >>> 0;
}

function hashSeed128(seed) {
  const s = String(seed);
  let h1 = 1779033703;
  let h2 = 3144134277;
  let h3 = 1013904242;
  let h4 = 2773480762;
  for (let i = 0; i < s.length; i += 1) {
    const k = s.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  let s0 = (h1 ^ h2 ^ h3 ^ h4) >>> 0;
  const s1 = (h2 ^ s0) >>> 0;
  const s2 = (h3 ^ s0) >>> 0;
  const s3 = (h4 ^ s0) >>> 0;
  if ((s0 | s1 | s2 | s3) === 0) {
    s0 = 1;
  }
  return [s0, s1, s2, s3];
}

function createSandboxRng(seed) {
  let [s0, s1, s2, s3] = hashSeed128(seed);

  function nextUint32() {
    const result = Math.imul(rotl32(Math.imul(s1, 5), 7), 9) >>> 0;
    const t = (s1 << 9) >>> 0;
    s2 = (s2 ^ s0) >>> 0;
    s3 = (s3 ^ s1) >>> 0;
    s1 = (s1 ^ s2) >>> 0;
    s0 = (s0 ^ s3) >>> 0;
    s2 = (s2 ^ t) >>> 0;
    s3 = rotl32(s3, 11);
    return result;
  }

  function next() {
    return nextUint32() / UINT32_RANGE;
  }

  function int(min, max) {
    if (typeof min !== 'number' || typeof max !== 'number' || !Number.isFinite(min) || !Number.isFinite(max)) {
      throw new RangeError('rng.int: min and max must be finite numbers');
    }
    const lo = Math.ceil(min);
    const hi = Math.floor(max);
    if (lo > hi) {
      throw new RangeError('rng.int: min (' + min + ') must be <= max (' + max + ')');
    }
    const span = hi - lo + 1;
    if (span <= 1) return lo;
    if (span <= UINT32_RANGE) {
      const limit = Math.floor(UINT32_RANGE / span) * span;
      while (true) {
        const v = nextUint32();
        if (v < limit) return lo + (v % span);
      }
    }
    return lo + Math.floor(next() * span);
  }

  function pick(items) {
    if (!Array.isArray(items) || items.length === 0) return undefined;
    return items[int(0, items.length - 1)];
  }

  function shuffle(items) {
    if (!Array.isArray(items)) return [];
    const copy = items.slice();
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = int(0, i);
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  return Object.freeze({ next, int, pick, shuffle });
}

function isDigitCode(code) {
  return code >= 48 && code <= 57;
}

function isAsciiLetterCode(code) {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isWhitespaceCode(code) {
  return code === 32 || code === 9 || code === 10 || code === 13;
}

function createDiceError(message) {
  const err = new Error(message);
  err.code = 'INVALID_DICE_EXPRESSION';
  return err;
}

function parseDiceExpression(rawExpression) {
  if (typeof rawExpression !== 'string') {
    throw createDiceError('Dice expression must be a string');
  }
  const expr = rawExpression.trim();
  if (expr.length === 0) {
    throw createDiceError('Dice expression must be non-empty');
  }
  if (expr.length > MAX_DICE_EXPR_LEN) {
    throw createDiceError('Dice expression exceeds maximum length of ' + MAX_DICE_EXPR_LEN + ' characters');
  }

  const terms = [];
  let pos = 0;

  function skipWs() {
    while (pos < expr.length && isWhitespaceCode(expr.charCodeAt(pos))) {
      pos += 1;
    }
  }

  function readDigits() {
    const start = pos;
    while (pos < expr.length && isDigitCode(expr.charCodeAt(pos))) {
      pos += 1;
    }
    return expr.slice(start, pos);
  }

  function readLetters() {
    const start = pos;
    while (pos < expr.length && isAsciiLetterCode(expr.charCodeAt(pos))) {
      pos += 1;
    }
    return expr.slice(start, pos);
  }

  while (pos < expr.length) {
    skipWs();
    let sign = 1;
    const ch = expr[pos];
    if (terms.length === 0) {
      if (ch === '+') {
        pos += 1;
        skipWs();
      } else if (ch === '-') {
        sign = -1;
        pos += 1;
        skipWs();
      }
    } else {
      if (ch === '+') {
        pos += 1;
        skipWs();
      } else if (ch === '-') {
        sign = -1;
        pos += 1;
        skipWs();
      } else {
        throw createDiceError('Expected "+" or "-" at position ' + pos + ' in dice expression "' + rawExpression + '"');
      }
    }

    if (pos >= expr.length) {
      throw createDiceError('Unexpected end of dice expression "' + rawExpression + '"');
    }

    const leadingDigits = readDigits();
    const afterDigits = expr[pos];

    if (afterDigits === 'd' || afterDigits === 'D') {
      pos += 1;
      const sidesDigits = readDigits();
      if (sidesDigits.length === 0) {
        throw createDiceError('Missing die sides after "d" at position ' + pos + ' in "' + rawExpression + '"');
      }
      const rawCount = leadingDigits.length === 0 ? 1 : Number.parseInt(leadingDigits, 10);
      const rawSides = Number.parseInt(sidesDigits, 10);
      const count = clampInt(rawCount, MIN_DICE_COUNT, MAX_DICE_COUNT);
      const sides = clampInt(rawSides, MIN_DICE_SIDES, MAX_DICE_SIDES);

      let selector = undefined;
      if (pos < expr.length && isAsciiLetterCode(expr.charCodeAt(pos))) {
        const modWord = readLetters().toLowerCase();
        if (modWord !== 'kh' && modWord !== 'kl' && modWord !== 'dh' && modWord !== 'dl') {
          throw createDiceError('Unsupported dice modifier "' + modWord + '" in "' + rawExpression + '"');
        }
        const selectorDigits = readDigits();
        const selectorCount = selectorDigits.length === 0 ? 1 : Number.parseInt(selectorDigits, 10);
        selector = { mode: modWord, count: selectorCount };
      }

      terms.push({ kind: 'dice', sign, count, sides, selector });
    } else if (leadingDigits.length > 0) {
      const value = Number.parseInt(leadingDigits, 10);
      if (!Number.isSafeInteger(value)) {
        throw createDiceError('Numeric constant out of range in "' + rawExpression + '"');
      }
      terms.push({ kind: 'const', sign, value });
    } else {
      throw createDiceError('Unexpected character "' + (afterDigits || '') + '" at position ' + pos + ' in "' + rawExpression + '"');
    }

    if (terms.length > MAX_DICE_TERM_COUNT) {
      throw createDiceError('Dice expression exceeds maximum of ' + MAX_DICE_TERM_COUNT + ' terms');
    }

    skipWs();
  }

  return terms;
}

function createSandboxDice(rng) {
  function roll(expression) {
    const trimmed = typeof expression === 'string' ? expression.trim() : '';
    const terms = parseDiceExpression(expression);
    const rolls = [];
    const kept = [];
    let modifier = 0;
    let diceSum = 0;

    for (const term of terms) {
      if (term.kind === 'const') {
        modifier += term.sign * term.value;
        continue;
      }

      const termRolls = [];
      for (let i = 0; i < term.count; i += 1) {
        const face = rng.int(1, term.sides);
        termRolls.push(face);
        rolls.push(face);
      }

      let keptMask;
      if (term.selector === undefined) {
        keptMask = new Array(term.count).fill(true);
      } else {
        const mode = term.selector.mode;
        const selCount = term.selector.count;
        const indices = [];
        for (let idx = 0; idx < term.count; idx += 1) indices.push(idx);
        const sortDesc = mode === 'kh' || mode === 'dh';
        indices.sort(function (a, b) {
          const va = termRolls[a];
          const vb = termRolls[b];
          if (va !== vb) return sortDesc ? vb - va : va - vb;
          return a - b;
        });
        const clampedSel = clampInt(selCount, 0, term.count);
        const keepIt = mode === 'kh' || mode === 'kl';
        keptMask = new Array(term.count).fill(!keepIt);
        for (let i = 0; i < clampedSel; i += 1) {
          keptMask[indices[i]] = keepIt;
        }
      }

      for (let i = 0; i < termRolls.length; i += 1) {
        if (keptMask[i] === true) {
          const signed = term.sign * termRolls[i];
          kept.push(signed);
          diceSum += signed;
        }
      }
    }

    return Object.freeze({
      expression: trimmed,
      rolls: Object.freeze(rolls),
      kept: Object.freeze(kept),
      modifier,
      total: diceSum + modifier,
    });
  }

  return Object.freeze({ roll });
}
`;
