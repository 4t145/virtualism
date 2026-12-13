import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import { afterEach, describe, expect, it } from 'vitest';
import {
  LATEST_ASSETS_SCHEMA_VERSION,
  registerAssetsSchema,
  VirtualismDatabase,
  VirtualismDbService,
} from '../db.ts';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'virtualism-db-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('VirtualismDatabase & VirtualismDbService', () => {
  it('creates parent directory, enables WAL + foreign keys, and applies idempotent migrations', () => {
    const dir = createTempDir();
    const dbPath = join(dir, 'nested', 'virtualism.sqlite');

    const db = new VirtualismDatabase({ dbPath });
    try {
      const journalMode = db.db.prepare('PRAGMA journal_mode').get();
      expect(journalMode?.['journal_mode']).toBe('wal');

      const foreignKeys = db.db.prepare('PRAGMA foreign_keys').get();
      expect(foreignKeys?.['foreign_keys']).toBe(1);

      const busyTimeout = db.db.prepare('PRAGMA busy_timeout').get();
      expect(busyTimeout?.['timeout']).toBe(5000);

      registerAssetsSchema(db);
      // Calling migrate a second time must be a safe no-op
      registerAssetsSchema(db);

      const tables = db.db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name ASC")
        .all()
        .map((row) => row['name']);
      expect(tables).toContain('schema_migrations');
      expect(tables).toContain('asset_packages');
      expect(tables).toContain('cas_media_assets');
      expect(tables).toContain('cas_media_project_links');
      expect(tables).toContain('prompt_layers');
      expect(tables).toContain('staged_code_bundles');
      expect(tables).not.toContain('worlds');
      expect(tables).not.toContain('characters');
      expect(tables).not.toContain('scenarios');
      expect(tables).not.toContain('local_overlays');

      const migrations = db.db
        .prepare(
          'SELECT module_id, version FROM schema_migrations WHERE module_id = ? ORDER BY version ASC',
        )
        .all('assets');
      expect(LATEST_ASSETS_SCHEMA_VERSION).toBe(5);
      expect(migrations).toHaveLength(5);
      expect(migrations.map((row) => row['version'])).toEqual([1, 2, 3, 4, 5]);

      const columns = db.db
        .prepare('PRAGMA table_info(prompt_layers)')
        .all()
        .map((row) => row['name']);
      expect(columns).toContain('kind');
      expect(columns).toContain('folder');
      expect(columns).toContain('owner_project_id');

      const indexes = db.db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'prompt_layers'",
        )
        .all()
        .map((row) => row['name']);
      expect(indexes).toContain('idx_prompt_layers_owner_project');

      const mediaIndexes = db.db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'cas_media_assets'",
        )
        .all()
        .map((row) => row['name']);
      expect(mediaIndexes).toContain('idx_cas_media_assets_created');

      const linkIndexes = db.db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'cas_media_project_links'",
        )
        .all()
        .map((row) => row['name']);
      expect(linkIndexes).toContain('idx_cas_media_project_links_project');
    } finally {
      db.close();
    }
  });

  it('commits transactions, rolls back on throw, and supports nested savepoints', () => {
    const db = new VirtualismDatabase({ dbPath: ':memory:' });
    try {
      db.migrate('sample', 1, 'CREATE TABLE items (id TEXT PRIMARY KEY, val INTEGER NOT NULL)');

      db.withTransaction((tx) => {
        tx.prepare('INSERT INTO items (id, val) VALUES (?, ?)').run('a', 1);
        expect(() => {
          db.withTransaction((nested) => {
            nested.prepare('INSERT INTO items (id, val) VALUES (?, ?)').run('b', 2);
            throw new Error('inner failure');
          });
        }).toThrow('inner failure');
      });

      const rowsAfterNestedRollback = db.db.prepare('SELECT id, val FROM items ORDER BY id').all();
      expect(rowsAfterNestedRollback).toEqual([{ id: 'a', val: 1 }]);

      expect(() => {
        db.withTransaction((tx) => {
          tx.prepare('INSERT INTO items (id, val) VALUES (?, ?)').run('c', 3);
          throw new Error('outer failure');
        });
      }).toThrow('outer failure');

      const rowsAfterOuterRollback = db.db.prepare('SELECT id, val FROM items ORDER BY id').all();
      expect(rowsAfterOuterRollback).toEqual([{ id: 'a', val: 1 }]);
    } finally {
      db.close();
    }
  });

  it('provides ctx.virtualismDb and closes SQLite handle cleanly on Cordis fiber disposal', async () => {
    const dir = createTempDir();
    const dbPath = join(dir, 'cordis.sqlite');
    const ctx = new Context();

    let serviceRef: VirtualismDbService | undefined;
    const fiber = ctx.plugin((childCtx) => {
      serviceRef = new VirtualismDbService(childCtx, { dbPath });
    });
    await fiber;

    expect(ctx.get('virtualismDb')).toBeDefined();
    expect(serviceRef?.isOpen).toBe(true);
    expect(ctx.get('virtualismDb')?.dbPath).toBe(dbPath);

    await fiber.dispose();
    expect(serviceRef?.isOpen).toBe(false);
    expect(ctx.get('virtualismDb')).toBeUndefined();
  });
});
