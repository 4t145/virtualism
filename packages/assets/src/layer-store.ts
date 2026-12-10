import {
  DomainError,
  type LayerId,
  type MoveLayersFolderResponse,
  normalizeFolderPath,
  type PromptLayerDef,
  parseLayerId,
  parsePromptLayerDef,
  type VirtualismDbServiceFace,
} from '@virtualism/shared';

const UPSERT_PROMPT_LAYER_SQL = `INSERT INTO prompt_layers (id, package_id, version, title, archetype, kind, folder, owner_project_id, def_json, updated_at_ms)
 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
 ON CONFLICT(id) DO UPDATE SET
   package_id = excluded.package_id,
   version = excluded.version,
   title = excluded.title,
   archetype = excluded.archetype,
   kind = excluded.kind,
   folder = excluded.folder,
   owner_project_id = excluded.owner_project_id,
   def_json = excluded.def_json,
   updated_at_ms = excluded.updated_at_ms`;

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

export interface DeleteLayerOptions {
  readonly cascadeProjectLocal?: boolean;
}

export interface DeleteLayerResult {
  readonly deleted: boolean;
  readonly deletedLocalLayerIds: readonly LayerId[];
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
    const ownerProjectId = validated.ownerProjectId ?? null;

    this.database.db
      .prepare(UPSERT_PROMPT_LAYER_SQL)
      .run(
        validated.id,
        packageId,
        validated.version,
        validated.title,
        archetype,
        kind,
        folder,
        ownerProjectId,
        defJson,
        nowMs,
      );

    return validated;
  }

  /**
   * Validates and upserts multiple `PromptLayerDef` records atomically inside a single SQLite
   * transaction so multi-layer project mutations either all commit or all roll back.
   * @throws {DomainError} `INVALID_LAYER_DEF`
   */
  saveBatch(
    layers: readonly PromptLayerDef[],
    options?: Readonly<SaveLayerOptions>,
  ): readonly PromptLayerDef[] {
    if (layers.length === 0) {
      return [];
    }

    const validatedLayers = layers.map((layer) => parsePromptLayerDef(layer));
    const nowMs = Date.now();
    const packageId = options?.packageId ?? null;

    this.database.withTransaction((txDb) => {
      const upsertStmt = txDb.prepare(UPSERT_PROMPT_LAYER_SQL);
      for (const validated of validatedLayers) {
        upsertStmt.run(
          validated.id,
          packageId,
          validated.version,
          validated.title,
          validated.archetype ?? null,
          validated.kind ?? 'vlayer',
          validated.folder ?? null,
          validated.ownerProjectId ?? null,
          JSON.stringify(validated),
          nowMs,
        );
      }
    });

    return validatedLayers;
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
    return this.deleteWithOptions(id).deleted;
  }

  /**
   * Deletes a layer by ID, optionally cascading atomically to all project-local layers whose
   * `owner_project_id` matches `id` inside a single SQLite transaction.
   */
  deleteWithOptions(id: LayerId, options?: Readonly<DeleteLayerOptions>): DeleteLayerResult {
    if (options?.cascadeProjectLocal !== true) {
      const result = this.database.db.prepare('DELETE FROM prompt_layers WHERE id = ?').run(id);
      return {
        deleted: Number(result.changes) > 0,
        deletedLocalLayerIds: [],
      };
    }

    return this.database.withTransaction((txDb) => {
      const localRows = txDb
        .prepare(
          'SELECT id FROM prompt_layers WHERE owner_project_id = ? AND id != ? ORDER BY id ASC',
        )
        .all(id, id);
      const deletedLocalLayerIds: LayerId[] = [];
      for (const row of localRows) {
        const rawId = row['id'];
        if (typeof rawId === 'string') {
          deletedLocalLayerIds.push(parseLayerId(rawId));
        }
      }

      if (deletedLocalLayerIds.length > 0) {
        txDb
          .prepare('DELETE FROM prompt_layers WHERE owner_project_id = ? AND id != ?')
          .run(id, id);
      }

      const primaryResult = txDb.prepare('DELETE FROM prompt_layers WHERE id = ?').run(id);
      return {
        deleted: Number(primaryResult.changes) > 0,
        deletedLocalLayerIds,
      };
    });
  }
}
