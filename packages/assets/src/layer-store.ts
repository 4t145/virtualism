import {
  DomainError,
  type LayerId,
  type MoveLayersFolderResponse,
  normalizeFolderPath,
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
    const kind = validated.kind ?? 'vlayer';
    const folder = validated.folder ?? null;

    this.database.db
      .prepare(
        `INSERT INTO prompt_layers (id, package_id, version, title, archetype, kind, folder, def_json, updated_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           package_id = excluded.package_id,
           version = excluded.version,
           title = excluded.title,
           archetype = excluded.archetype,
           kind = excluded.kind,
           folder = excluded.folder,
           def_json = excluded.def_json,
           updated_at_ms = excluded.updated_at_ms`,
      )
      .run(
        validated.id,
        packageId,
        validated.version,
        validated.title,
        archetype,
        kind,
        folder,
        defJson,
        nowMs,
      );

    return validated;
  }

  /**
   * Atomically updates the virtual folder of existing layers (`""` / `"/"` moves to root).
   * @throws {DomainError} `INVALID_FOLDER_PATH`
   */
  moveFolder(layerIds: readonly LayerId[], rawFolder: string): MoveLayersFolderResponse {
    const normalizedFolder = normalizeFolderPath(rawFolder);
    const uniqueIds = [...new Set(layerIds)];
    const nowMs = Date.now();

    const updatedCount = this.database.withTransaction((txDb) => {
      const selectStmt = txDb.prepare('SELECT def_json FROM prompt_layers WHERE id = ?');
      const updateStmt = txDb.prepare(
        'UPDATE prompt_layers SET folder = ?, def_json = ?, updated_at_ms = ? WHERE id = ?',
      );
      let count = 0;

      for (const id of uniqueIds) {
        const row = selectStmt.get(id);
        if (row === undefined) {
          continue;
        }
        const current = decodeLayerRow(row);
        const { folder: _prevFolder, ...withoutFolder } = current;
        const nextLayer = parsePromptLayerDef({
          ...withoutFolder,
          ...(normalizedFolder !== undefined ? { folder: normalizedFolder } : {}),
        });
        updateStmt.run(nextLayer.folder ?? null, JSON.stringify(nextLayer), nowMs, nextLayer.id);
        count += 1;
      }

      return count;
    });

    return {
      updatedCount,
      ...(normalizedFolder !== undefined ? { folder: normalizedFolder } : {}),
    };
  }

  delete(id: LayerId): boolean {
    const result = this.database.db.prepare('DELETE FROM prompt_layers WHERE id = ?').run(id);
    return Number(result.changes) > 0;
  }
}
