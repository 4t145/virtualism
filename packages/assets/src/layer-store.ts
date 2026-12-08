import {
  DomainError,
  type LayerId,
  type PromptLayerDef,
  parsePromptLayerDef,
  type VirtualismDbServiceFace,
} from '@virtualism/shared';

function decodeLayerRow(row: Record<string, unknown>): PromptLayerDef {
  const rawJson = row['def_json'];
  if (typeof rawJson !== 'string') {
    throw new DomainError(
      'LAYER_ROW_CORRUPT',
      'Stored prompt layer row is missing def_json string',
    );
  }
  const parsed: unknown = JSON.parse(rawJson);
  return parsePromptLayerDef(parsed);
}

export interface SaveLayerOptions {
  readonly packageId?: string;
}

/**
 * Persistence facade for native `PromptLayerDef` records stored in `prompt_layers`.
 */
export class LayerStore {
  constructor(private readonly database: VirtualismDbServiceFace) {}

  listNative(): readonly PromptLayerDef[] {
    const rows = this.database.db
      .prepare('SELECT def_json FROM prompt_layers ORDER BY id ASC')
      .all();
    return rows.map(decodeLayerRow);
  }

  getNative(id: LayerId): PromptLayerDef | undefined {
    const row = this.database.db.prepare('SELECT def_json FROM prompt_layers WHERE id = ?').get(id);
    if (row === undefined) {
      return undefined;
    }
    return decodeLayerRow(row);
  }

  /**
   * Validates and upserts a `PromptLayerDef` into `prompt_layers`.
   * @throws {DomainError} `INVALID_LAYER_DEF`
   */
  save(layer: Readonly<PromptLayerDef>, options?: Readonly<SaveLayerOptions>): PromptLayerDef {
    const validated = parsePromptLayerDef(layer);
    const nowMs = Date.now();
    const defJson = JSON.stringify(validated);
    const packageId = options?.packageId ?? null;
    const archetype = validated.archetype ?? null;

    this.database.db
      .prepare(
        `INSERT INTO prompt_layers (id, package_id, version, title, archetype, def_json, updated_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           package_id = excluded.package_id,
           version = excluded.version,
           title = excluded.title,
           archetype = excluded.archetype,
           def_json = excluded.def_json,
           updated_at_ms = excluded.updated_at_ms`,
      )
      .run(validated.id, packageId, validated.version, validated.title, archetype, defJson, nowMs);

    return validated;
  }

  delete(id: LayerId): boolean {
    const result = this.database.db.prepare('DELETE FROM prompt_layers WHERE id = ?').run(id);
    return Number(result.changes) > 0;
  }
}
