import {
  applyOverlayPatches,
  DomainError,
  type OverlayableAssetBundle,
  type OverlayId,
  type OverlayPatchDef,
  parseOverlayPatchDef,
  type VirtualismDbServiceFace,
} from '@virtualism/shared';

function decodeOverlayRow(row: Record<string, unknown>): OverlayPatchDef {
  const rawJson = row['def_json'];
  if (typeof rawJson !== 'string') {
    throw new DomainError('OVERLAY_ROW_CORRUPT', 'Stored overlay row is missing def_json string');
  }
  const parsed: unknown = JSON.parse(rawJson);
  return parseOverlayPatchDef(parsed);
}

export interface SaveOverlayOptions {
  readonly packageId?: string;
}

/**
 * Persistence and deterministic resolution facade for `OverlayPatchDef` records in `local_overlays`.
 */
export class OverlayStore {
  constructor(private readonly database: VirtualismDbServiceFace) {}

  list(): readonly OverlayPatchDef[] {
    const rows = this.database.db
      .prepare('SELECT def_json FROM local_overlays ORDER BY priority ASC, id ASC')
      .all();
    return rows.map(decodeOverlayRow);
  }

  get(id: OverlayId): OverlayPatchDef | undefined {
    const row = this.database.db
      .prepare('SELECT def_json FROM local_overlays WHERE id = ?')
      .get(id);
    if (row === undefined) {
      return undefined;
    }
    return decodeOverlayRow(row);
  }

  /**
   * Validates and upserts an `OverlayPatchDef` into `local_overlays`.
   * @throws {DomainError} `INVALID_OVERLAY_PATCH_DEF`
   */
  save(
    overlay: Readonly<OverlayPatchDef>,
    options?: Readonly<SaveOverlayOptions>,
  ): OverlayPatchDef {
    const validated = parseOverlayPatchDef(overlay);
    const nowMs = Date.now();
    const defJson = JSON.stringify(validated);
    const packageId = options?.packageId ?? null;

    this.database.db
      .prepare(
        `INSERT INTO local_overlays (id, package_id, version, title, priority, def_json, updated_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           package_id = excluded.package_id,
           version = excluded.version,
           title = excluded.title,
           priority = excluded.priority,
           def_json = excluded.def_json,
           updated_at_ms = excluded.updated_at_ms`,
      )
      .run(
        validated.id,
        packageId,
        validated.version,
        validated.title,
        validated.priority,
        defJson,
        nowMs,
      );

    return validated;
  }

  delete(id: OverlayId): boolean {
    const result = this.database.db.prepare('DELETE FROM local_overlays WHERE id = ?').run(id);
    return Number(result.changes) > 0;
  }

  /**
   * Deterministically folds either the explicitly requested overlay ids or all stored overlays
   * (`priority ASC, id ASC`) onto a base asset bundle via `@virtualism/shared` `applyOverlayPatches`.
   * @throws {DomainError} `OVERLAY_NOT_FOUND`
   */
  resolveBundle(
    base: Readonly<OverlayableAssetBundle>,
    overlayIds?: readonly OverlayId[],
  ): OverlayableAssetBundle {
    if (overlayIds === undefined) {
      return applyOverlayPatches(base, this.list());
    }

    const selected: OverlayPatchDef[] = [];
    for (const overlayId of overlayIds) {
      const overlay = this.get(overlayId);
      if (overlay === undefined) {
        throw new DomainError('OVERLAY_NOT_FOUND', `Overlay "${overlayId}" does not exist`);
      }
      selected.push(overlay);
    }
    return applyOverlayPatches(base, selected);
  }
}
