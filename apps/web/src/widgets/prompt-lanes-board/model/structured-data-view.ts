import {
  isPlainObject,
  type JsonObject,
  type JsonValue,
  jsonObjectSchema,
  jsonValueSchema,
} from '@virtualism/shared';

export type ScalarCellValue = string | number | boolean | null;

/**
 * Classifies a `JsonObject` into the friendliest zero-code visual representation:
 * - `'record-map'`: `{ [rowId]: { colA: scalar, colB: scalar, ... } }` -> Editable Spreadsheet Table
 * - `'wrapped-rows'`: `{ [listKey]: [ { colA: scalar, ... }, ... ] }` (single array property) -> Editable Spreadsheet Table
 * - `'flat-kv'`: `{ [key]: scalar | scalar[] }` -> Clean Labeled Key-Value Form Cards
 * - `'nested-tree'`: complex multi-level structure -> Read-Only Visual Nested Cards (with AI Edit assist)
 */
export type VisualStructuredShape =
  | {
      readonly kind: 'record-map';
      readonly columns: readonly string[];
      readonly rows: readonly {
        readonly rowKey: string;
        readonly cells: Readonly<Record<string, ScalarCellValue>>;
      }[];
    }
  | {
      readonly kind: 'wrapped-rows';
      readonly arrayKey: string;
      readonly columns: readonly string[];
      readonly rows: readonly {
        readonly rowIndex: number;
        readonly cells: Readonly<Record<string, ScalarCellValue>>;
      }[];
    }
  | {
      readonly kind: 'flat-kv';
      readonly entries: readonly {
        readonly key: string;
        readonly value: ScalarCellValue | readonly ScalarCellValue[];
      }[];
    }
  | {
      readonly kind: 'nested-tree';
      readonly root: JsonObject;
    };

function isScalar(v: JsonValue | undefined): v is ScalarCellValue {
  return v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';
}

function isFlatScalarRecord(
  v: JsonValue | undefined,
): v is Readonly<Record<string, ScalarCellValue>> {
  if (!isPlainObject(v)) {
    return false;
  }
  const vals = Object.values(v);
  return vals.length > 0 && vals.every((item) => isScalar(item));
}

export function analyzeStructuredObject(data: JsonObject): VisualStructuredShape {
  const keys = Object.keys(data);
  if (keys.length === 0) {
    return { kind: 'flat-kv', entries: [] };
  }

  // Case 1: Single top-level array of flat scalar objects (e.g. `{ items: [ { id, name, cost }, ... ] }`)
  if (keys.length === 1) {
    const onlyKey = keys[0];
    if (onlyKey !== undefined) {
      const candidate = data[onlyKey];
      if (
        Array.isArray(candidate) &&
        candidate.length > 0 &&
        candidate.every((row) => isFlatScalarRecord(row))
      ) {
        const colSet = new Set<string>();
        const rows: { rowIndex: number; cells: Readonly<Record<string, ScalarCellValue>> }[] = [];
        for (let idx = 0; idx < candidate.length; idx += 1) {
          const item = candidate[idx];
          if (isFlatScalarRecord(item)) {
            for (const c of Object.keys(item)) {
              colSet.add(c);
            }
            rows.push({ rowIndex: idx, cells: item });
          }
        }
        return {
          kind: 'wrapped-rows',
          arrayKey: onlyKey,
          columns: [...colSet],
          rows,
        };
      }
    }
  }

  // Case 2: Map of rowId -> flat scalar record (e.g. `ward_investigation_catalog.yaml`)
  if (keys.every((k) => isFlatScalarRecord(data[k]))) {
    const colSet = new Set<string>();
    const rows: { rowKey: string; cells: Readonly<Record<string, ScalarCellValue>> }[] = [];
    for (const k of keys) {
      const rec = data[k];
      if (isFlatScalarRecord(rec)) {
        for (const c of Object.keys(rec)) {
          colSet.add(c);
        }
        rows.push({ rowKey: k, cells: rec });
      }
    }
    if (colSet.size > 0) {
      return {
        kind: 'record-map',
        columns: [...colSet],
        rows,
      };
    }
  }

  // Case 3: Flat key -> scalar (or scalar array)
  const flatEntries: { key: string; value: ScalarCellValue | readonly ScalarCellValue[] }[] = [];
  let allFlat = true;
  for (const k of keys) {
    const val = data[k];
    if (isScalar(val)) {
      flatEntries.push({ key: k, value: val });
    } else if (Array.isArray(val) && val.every((el) => isScalar(el))) {
      const scalarList: ScalarCellValue[] = [];
      for (const el of val) {
        if (isScalar(el)) {
          scalarList.push(el);
        }
      }
      flatEntries.push({ key: k, value: scalarList });
    } else {
      allFlat = false;
      break;
    }
  }
  if (allFlat) {
    return { kind: 'flat-kv', entries: flatEntries };
  }

  return { kind: 'nested-tree', root: data };
}

export function coerceEditedCellInput(
  rawText: string,
  previousValue: ScalarCellValue | undefined,
): ScalarCellValue {
  if (typeof previousValue === 'number') {
    const num = Number(rawText.trim());
    return Number.isFinite(num) ? num : 0;
  }
  if (typeof previousValue === 'boolean') {
    return rawText === 'true';
  }
  const trimmed = rawText.trim();
  if (previousValue === undefined) {
    if (trimmed === 'true') return true;
    if (trimmed === 'false') return false;
    if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
      const parsed = Number(trimmed);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }
  return rawText;
}

export function formatScalarForDisplay(val: ScalarCellValue | undefined): string {
  if (val === undefined || val === null) {
    return '';
  }
  return String(val);
}

/**
 * Parses out-of-boundary JSON (or simple flat key-value YAML) safely into a `JsonObject`
 * for zero-code visual presentation without throwing.
 */
export function tryParseStructuredFileText(
  content: string,
  format: 'json' | 'yaml',
): { readonly data: JsonObject; readonly writable: boolean } | undefined {
  const trimmed = content.trim();
  if (trimmed.length === 0) {
    return { data: {}, writable: format === 'json' };
  }
  if (format === 'json' || trimmed.startsWith('{')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      const objRes = jsonObjectSchema.safeParse(parsed);
      if (objRes.success) {
        return { data: objRes.data, writable: format === 'json' };
      }
      const arrRes = jsonValueSchema.array().safeParse(parsed);
      if (arrRes.success) {
        return { data: { items: arrRes.data }, writable: false };
      }
    } catch {
      if (format === 'json') {
        return undefined;
      }
    }
  }

  // Lightweight zero-dependency reader for simple `key: value` YAML files in browser client
  const out: Record<string, JsonValue> = {};
  let matchedCount = 0;
  for (const rawLine of trimmed.split('\n')) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith('#') || line === '---') {
      continue;
    }
    if (/^\s/.test(rawLine) || line.startsWith('- ')) {
      // Multi-level nested YAML: let read-only summary or AI handle edits safely
      return matchedCount > 0 ? { data: out, writable: false } : undefined;
    }
    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) {
      return undefined;
    }
    const key = line.slice(0, colonIdx).trim();
    const rawVal = line.slice(colonIdx + 1).trim();
    if (key.length === 0) {
      continue;
    }
    const unquoted =
      (rawVal.startsWith('"') && rawVal.endsWith('"')) ||
      (rawVal.startsWith("'") && rawVal.endsWith("'"))
        ? rawVal.slice(1, -1)
        : rawVal;
    out[key] = coerceEditedCellInput(unquoted, undefined);
    matchedCount += 1;
  }
  return matchedCount > 0 ? { data: out, writable: false } : undefined;
}
