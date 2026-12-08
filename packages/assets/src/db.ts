import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { type Context, Service } from '@deepseek-ai/cordis';
import { dshHomePath } from '@deepseek-ai/dsh-home-paths';
import {
  DomainError,
  type SqliteDatabaseFace,
  type VirtualismDbServiceFace,
} from '@virtualism/shared';

export const DEFAULT_SQLITE_BUSY_TIMEOUT_MS = 5000;

export const ASSETS_SCHEMA_MODULE_ID = 'assets' as const;

export const ASSETS_SCHEMA_V1_SQL = `
CREATE TABLE IF NOT EXISTS asset_packages (
  package_id TEXT PRIMARY KEY,
  package_name TEXT NOT NULL,
  version TEXT NOT NULL,
  track TEXT NOT NULL CHECK (track IN ('fast-data', 'full-cordis')),
  archive_sha256 TEXT NOT NULL,
  source_url TEXT,
  manifest_json TEXT NOT NULL,
  installed_at_ms INTEGER NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS idx_asset_packages_sha256
  ON asset_packages (archive_sha256);

CREATE TABLE IF NOT EXISTS worlds (
  id TEXT PRIMARY KEY,
  package_id TEXT,
  version TEXT NOT NULL,
  title TEXT NOT NULL,
  def_json TEXT NOT NULL,
  updated_at_ms INTEGER NOT NULL,
  FOREIGN KEY (package_id) REFERENCES asset_packages(package_id) ON DELETE SET NULL
) STRICT;

CREATE TABLE IF NOT EXISTS characters (
  id TEXT PRIMARY KEY,
  package_id TEXT,
  version TEXT NOT NULL,
  name TEXT NOT NULL,
  def_json TEXT NOT NULL,
  updated_at_ms INTEGER NOT NULL,
  FOREIGN KEY (package_id) REFERENCES asset_packages(package_id) ON DELETE SET NULL
) STRICT;

CREATE TABLE IF NOT EXISTS scenarios (
  id TEXT PRIMARY KEY,
  package_id TEXT,
  version TEXT NOT NULL,
  title TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('dm', 'multi-agent')),
  def_json TEXT NOT NULL,
  updated_at_ms INTEGER NOT NULL,
  FOREIGN KEY (package_id) REFERENCES asset_packages(package_id) ON DELETE SET NULL
) STRICT;

CREATE TABLE IF NOT EXISTS local_overlays (
  id TEXT PRIMARY KEY,
  package_id TEXT,
  version TEXT NOT NULL,
  title TEXT NOT NULL,
  priority REAL NOT NULL,
  def_json TEXT NOT NULL,
  updated_at_ms INTEGER NOT NULL,
  FOREIGN KEY (package_id) REFERENCES asset_packages(package_id) ON DELETE SET NULL
) STRICT;

CREATE INDEX IF NOT EXISTS idx_local_overlays_priority
  ON local_overlays (priority ASC, id ASC);

CREATE TABLE IF NOT EXISTS staged_code_bundles (
  staging_id TEXT PRIMARY KEY,
  package_name TEXT NOT NULL,
  version TEXT NOT NULL,
  archive_sha256 TEXT NOT NULL,
  staged_path TEXT NOT NULL,
  code_entries_json TEXT NOT NULL,
  external_code_deps_json TEXT NOT NULL,
  manifest_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'installed', 'rejected')),
  created_at_ms INTEGER NOT NULL,
  resolved_at_ms INTEGER
) STRICT;

CREATE INDEX IF NOT EXISTS idx_staged_code_bundles_status
  ON staged_code_bundles (status, created_at_ms ASC);
`;

export const ASSETS_SCHEMA_V2_SQL = `
CREATE TABLE IF NOT EXISTS prompt_layers (
  id TEXT PRIMARY KEY,
  package_id TEXT,
  version TEXT NOT NULL,
  title TEXT NOT NULL,
  archetype TEXT,
  def_json TEXT NOT NULL,
  updated_at_ms INTEGER NOT NULL,
  FOREIGN KEY (package_id) REFERENCES asset_packages(package_id) ON DELETE SET NULL
) STRICT;

CREATE INDEX IF NOT EXISTS idx_prompt_layers_archetype
  ON prompt_layers (archetype, id ASC);
`;

const SCHEMA_MIGRATIONS_DDL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  module_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  applied_at_ms INTEGER NOT NULL,
  PRIMARY KEY (module_id, version)
) STRICT;
`;

export function defaultVirtualismRootDir(): string {
  return dshHomePath('virtualism');
}

export function defaultVirtualismDbPath(): string {
  return join(defaultVirtualismRootDir(), 'virtualism.sqlite');
}

export interface VirtualismDatabaseOptions {
  readonly dbPath?: string;
}

/**
 * Standalone owner of the single WAL `DatabaseSync` connection for Virtualism metadata.
 * Downstream packages share this handle through `ctx.virtualismDb` to avoid multi-handle
 * `SQLITE_BUSY` and DDL races.
 */
export class VirtualismDatabase implements VirtualismDbServiceFace, Disposable {
  readonly dbPath: string;
  private readonly rawDb: DatabaseSync;
  private savepointCounter = 0;
  private closed = false;

  constructor(options?: Readonly<VirtualismDatabaseOptions>) {
    this.dbPath = options?.dbPath ?? defaultVirtualismDbPath();
    if (this.dbPath !== ':memory:') {
      mkdirSync(dirname(this.dbPath), { recursive: true });
    }

    this.rawDb = new DatabaseSync(this.dbPath, {
      enableForeignKeyConstraints: true,
      timeout: DEFAULT_SQLITE_BUSY_TIMEOUT_MS,
    });

    this.rawDb.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = ${DEFAULT_SQLITE_BUSY_TIMEOUT_MS};
      PRAGMA foreign_keys = ON;
    `);
    this.rawDb.exec(SCHEMA_MIGRATIONS_DDL);
  }

  get db(): SqliteDatabaseFace {
    this.assertOpen();
    return this.rawDb;
  }

  get isOpen(): boolean {
    return !this.closed && this.rawDb.isOpen;
  }

  /**
   * Applies a versioned SQL DDL migration once per `(moduleId, version)`.
   * @throws {DomainError} `INVALID_MIGRATION_ARGS` or `DB_CLOSED`
   */
  migrate(moduleId: string, version: number, sql: string): void {
    this.assertOpen();
    const trimmedModuleId = moduleId.trim();
    if (trimmedModuleId.length === 0) {
      throw new DomainError('INVALID_MIGRATION_ARGS', 'Migration moduleId must be non-empty');
    }
    if (!Number.isInteger(version) || version < 1) {
      throw new DomainError(
        'INVALID_MIGRATION_ARGS',
        `Migration version must be a positive integer, got ${String(version)}`,
      );
    }

    this.withTransaction((txDb) => {
      const existing = txDb
        .prepare('SELECT 1 AS applied FROM schema_migrations WHERE module_id = ? AND version = ?')
        .get(trimmedModuleId, version);
      if (existing !== undefined) {
        return;
      }
      txDb.exec(sql);
      txDb
        .prepare(
          'INSERT INTO schema_migrations (module_id, version, applied_at_ms) VALUES (?, ?, ?)',
        )
        .run(trimmedModuleId, version, Date.now());
    });
  }

  /**
   * Runs `fn` synchronously inside `BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK`.
   * Re-entrant calls within an active transaction automatically nest via `SAVEPOINT`.
   * @throws {DomainError} `DB_CLOSED`
   */
  withTransaction<T>(fn: (db: SqliteDatabaseFace) => T): T {
    this.assertOpen();
    if (this.rawDb.isTransaction) {
      this.savepointCounter += 1;
      const savepoint = `vt_sp_${this.savepointCounter}`;
      this.rawDb.exec(`SAVEPOINT ${savepoint}`);
      try {
        const result = fn(this.rawDb);
        this.rawDb.exec(`RELEASE SAVEPOINT ${savepoint}`);
        return result;
      } catch (error) {
        if (this.rawDb.isOpen && this.rawDb.isTransaction) {
          this.rawDb.exec(`ROLLBACK TO SAVEPOINT ${savepoint}; RELEASE SAVEPOINT ${savepoint}`);
        }
        throw error;
      }
    }

    this.rawDb.exec('BEGIN IMMEDIATE');
    try {
      const result = fn(this.rawDb);
      this.rawDb.exec('COMMIT');
      return result;
    } catch (error) {
      if (this.rawDb.isOpen && this.rawDb.isTransaction) {
        this.rawDb.exec('ROLLBACK');
      }
      throw error;
    }
  }

  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    if (this.rawDb.isOpen) {
      this.rawDb.close();
    }
  }

  [Symbol.dispose](): void {
    this.close();
  }

  private assertOpen(): void {
    if (this.closed || !this.rawDb.isOpen) {
      throw new DomainError('DB_CLOSED', `Virtualism SQLite database "${this.dbPath}" is closed`);
    }
  }
}

/**
 * Registers the core `@virtualism/assets` tables on the shared Virtualism SQLite database.
 */
export function registerAssetsSchema(database: VirtualismDbServiceFace): void {
  database.migrate(ASSETS_SCHEMA_MODULE_ID, 1, ASSETS_SCHEMA_V1_SQL);
  database.migrate(ASSETS_SCHEMA_MODULE_ID, 2, ASSETS_SCHEMA_V2_SQL);
}

/**
 * Cordis host service providing `ctx.virtualismDb` with automatic fiber-bound connection disposal.
 */
export class VirtualismDbService extends Service implements VirtualismDbServiceFace {
  private readonly handle: VirtualismDatabase;

  constructor(ctx: Context, options?: Readonly<VirtualismDatabaseOptions>) {
    super(ctx, 'virtualismDb');
    this.handle = new VirtualismDatabase(options);
    registerAssetsSchema(this.handle);
    ctx.effect(() => () => {
      this.handle.close();
    });
  }

  get dbPath(): string {
    return this.handle.dbPath;
  }

  get db(): SqliteDatabaseFace {
    return this.handle.db;
  }

  get isOpen(): boolean {
    return this.handle.isOpen;
  }

  migrate(moduleId: string, version: number, sql: string): void {
    this.handle.migrate(moduleId, version, sql);
  }

  withTransaction<T>(fn: (db: SqliteDatabaseFace) => T): T {
    return this.handle.withTransaction(fn);
  }

  close(): void {
    this.handle.close();
  }
}
