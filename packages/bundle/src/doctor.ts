import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { loadDshRuntimeSync, resolveBundlePatchPath } from './dsh-runtime.ts';

const REQUIRED_NODE_MAJOR = 24;

export interface VirtualismDoctorOptions {
  readonly dshHome?: string;
}

export interface VirtualismDoctorReport {
  readonly ok: boolean;
  readonly nodeVersion: string;
  readonly nodeMajorOk: boolean;
  readonly sqliteAvailable: boolean;
  readonly dshRuntimeVersion: string | null;
  readonly dshHome: string;
  readonly bundlePatchPath: string;
  readonly bundlePatchExists: boolean;
}

function parseNodeMajor(nodeVersion: string): number {
  const firstSegment = nodeVersion.split('.')[0] ?? '';
  const parsed = Number.parseInt(firstSegment, 10);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function checkSqliteAvailable(): boolean {
  try {
    const req = createRequire(import.meta.url);
    const mod: unknown = req('node:sqlite');
    if (typeof mod !== 'object' || mod === null) {
      return false;
    }
    const DatabaseSyncCtor = Reflect.get(mod, 'DatabaseSync');
    if (typeof DatabaseSyncCtor !== 'function') {
      return false;
    }
    const db = new (DatabaseSyncCtor as new (location: string) => { close(): void })(':memory:');
    db.close();
    return true;
  } catch {
    return false;
  }
}

function resolveFallbackDshHome(configured?: string): string {
  if (configured !== undefined && configured.trim().length > 0) {
    return path.resolve(configured.trim());
  }
  const envHome = process.env['DSH_HOME'];
  if (envHome !== undefined && envHome.trim().length > 0) {
    return path.resolve(envHome.trim());
  }
  return path.join(os.homedir(), '.dsh');
}

/**
 * Inspects runtime prerequisites for Virtualism (Node >=24, `node:sqlite`,
 * DSH runtime version, `$DSH_HOME`, and `@virtualism/bundle`'s patch manifest).
 */
export function runVirtualismDoctor(
  options?: Readonly<VirtualismDoctorOptions>,
): VirtualismDoctorReport {
  const nodeVersion = process.versions.node;
  const nodeMajorOk = parseNodeMajor(nodeVersion) >= REQUIRED_NODE_MAJOR;
  const sqliteAvailable = checkSqliteAvailable();
  const bundlePatchPath = resolveBundlePatchPath();
  const bundlePatchExists = fs.existsSync(bundlePatchPath);

  let dshRuntimeVersion: string | null = null;
  let dshHome = resolveFallbackDshHome(options?.dshHome);

  try {
    const runtime = loadDshRuntimeSync();
    dshRuntimeVersion = runtime.getDshRuntimeVersion();
    dshHome = runtime.resolveDshHome(options?.dshHome);
  } catch {
    dshRuntimeVersion = null;
  }

  const ok = nodeMajorOk && sqliteAvailable && dshRuntimeVersion !== null && bundlePatchExists;

  return {
    ok,
    nodeVersion,
    nodeMajorOk,
    sqliteAvailable,
    dshRuntimeVersion,
    dshHome,
    bundlePatchPath,
    bundlePatchExists,
  };
}
