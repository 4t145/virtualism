import { type LayerId, layerIdSchema, type SessionId, sessionIdSchema } from '@virtualism/shared';
import { z } from 'zod';
import { tryNormalizeFolderPath } from './folder-tags.ts';
import type { StudioPrimitiveKey } from './geometric-matrix.ts';
import type { StudioStackFocus } from './layer-algebra-store.ts';
import type { EngineeringWorkbenchNavMode, StudioViewMode } from './workspace-files-store.ts';

export const WORKSPACE_STORAGE_KEY = 'virtualism.ide.workspace.v2';

const studioPrimitiveKeySchema = z.enum([
  'sections',
  'triggers',
  'state',
  'scripts',
  'capabilities',
]);

const studioStackFocusSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('merged') }),
  z.object({ kind: z.literal('self') }),
  z.object({ kind: z.literal('local-layer'), layerId: layerIdSchema }),
  z.object({ kind: z.literal('base'), layerId: layerIdSchema }),
]);

const studioViewModeSchema = z.enum(['agentic', 'engineering']);
const engineeringNavModeSchema = z.enum(['layers', 'files']);

const persistedIdeWorkspaceSchema = z.object({
  activeRootId: layerIdSchema.optional(),
  focus: studioStackFocusSchema.optional(),
  activeTab: studioPrimitiveKeySchema.optional(),
  studioViewMode: studioViewModeSchema.optional(),
  engineeringNavMode: engineeringNavModeSchema.optional(),
  agenticTreeCollapsed: z.boolean().optional(),
  explorerOpen: z.boolean().optional(),
  stackWorkbenchOpen: z.boolean().optional(),
  studioAgentOpen: z.boolean().optional(),
  studioAgentSessionId: sessionIdSchema.optional(),
  studioAgentSessionsByRoot: z.record(z.string(), sessionIdSchema).optional(),
  customProjectFolders: z.array(z.string()).optional(),
  customLibraryFolders: z.array(z.string()).optional(),
});

export interface PersistedIdeWorkspace {
  readonly activeRootId?: LayerId;
  readonly focus?: StudioStackFocus;
  readonly activeTab?: StudioPrimitiveKey;
  readonly studioViewMode?: StudioViewMode;
  readonly engineeringNavMode?: EngineeringWorkbenchNavMode;
  readonly agenticTreeCollapsed?: boolean;
  readonly explorerOpen?: boolean;
  readonly stackWorkbenchOpen?: boolean;
  readonly studioAgentOpen?: boolean;
  readonly studioAgentSessionId?: SessionId;
  readonly studioAgentSessionsByRoot?: Readonly<Record<string, SessionId>>;
  readonly customProjectFolders?: readonly string[];
  readonly customLibraryFolders?: readonly string[];
}

function normalizePersistedSessionsByRoot(
  raw?: Readonly<Record<string, SessionId>>,
): Readonly<Record<string, SessionId>> | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const normalized: Record<string, SessionId> = {};
  let count = 0;
  for (const [key, value] of Object.entries(raw)) {
    if (!Object.hasOwn(raw, key)) {
      continue;
    }
    const parsedKey = layerIdSchema.safeParse(key);
    const parsedSession = sessionIdSchema.safeParse(value);
    if (parsedKey.success && parsedSession.success) {
      normalized[parsedKey.data] = parsedSession.data;
      count += 1;
    }
  }
  return count > 0 ? normalized : undefined;
}

function normalizePersistedFolders(raw?: readonly string[]): readonly string[] | undefined {
  if (raw === undefined || raw.length === 0) {
    return undefined;
  }
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const entry of raw) {
    const clean = tryNormalizeFolderPath(entry);
    if (clean !== undefined && !seen.has(clean)) {
      seen.add(clean);
      normalized.push(clean);
    }
  }
  return normalized.length > 0 ? normalized : undefined;
}

function getSafeStorage(): Storage | undefined {
  try {
    if (typeof window !== 'undefined' && window.localStorage !== undefined) {
      return window.localStorage;
    }
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
      return globalThis.localStorage;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function readPersistedWorkspace(): PersistedIdeWorkspace | undefined {
  const storage = getSafeStorage();
  if (storage === undefined) {
    return undefined;
  }
  try {
    const raw = storage.getItem(WORKSPACE_STORAGE_KEY);
    if (raw === null || raw.trim().length === 0) {
      return undefined;
    }
    const json: unknown = JSON.parse(raw);
    const parsed = persistedIdeWorkspaceSchema.safeParse(json);
    if (!parsed.success) {
      return undefined;
    }
    const data = parsed.data;
    const customProjectFolders = normalizePersistedFolders(data.customProjectFolders);
    const customLibraryFolders = normalizePersistedFolders(data.customLibraryFolders);
    const studioAgentSessionsByRoot = normalizePersistedSessionsByRoot(
      data.studioAgentSessionsByRoot,
    );
    return {
      ...(data.activeRootId !== undefined ? { activeRootId: data.activeRootId } : {}),
      ...(data.focus !== undefined ? { focus: data.focus } : {}),
      ...(data.activeTab !== undefined ? { activeTab: data.activeTab } : {}),
      ...(data.studioViewMode !== undefined ? { studioViewMode: data.studioViewMode } : {}),
      ...(data.engineeringNavMode !== undefined
        ? { engineeringNavMode: data.engineeringNavMode }
        : {}),
      ...(data.agenticTreeCollapsed !== undefined
        ? { agenticTreeCollapsed: data.agenticTreeCollapsed }
        : {}),
      ...(data.explorerOpen !== undefined ? { explorerOpen: data.explorerOpen } : {}),
      ...(data.stackWorkbenchOpen !== undefined
        ? { stackWorkbenchOpen: data.stackWorkbenchOpen }
        : {}),
      ...(data.studioAgentOpen !== undefined ? { studioAgentOpen: data.studioAgentOpen } : {}),
      ...(data.studioAgentSessionId !== undefined
        ? { studioAgentSessionId: data.studioAgentSessionId }
        : {}),
      ...(studioAgentSessionsByRoot !== undefined ? { studioAgentSessionsByRoot } : {}),
      ...(customProjectFolders !== undefined ? { customProjectFolders } : {}),
      ...(customLibraryFolders !== undefined ? { customLibraryFolders } : {}),
    };
  } catch {
    return undefined;
  }
}

export function writePersistedWorkspace(workspace: Readonly<PersistedIdeWorkspace>): void {
  const storage = getSafeStorage();
  if (storage === undefined) {
    return;
  }
  try {
    const customProjectFolders = normalizePersistedFolders(workspace.customProjectFolders);
    const customLibraryFolders = normalizePersistedFolders(workspace.customLibraryFolders);
    const studioAgentSessionsByRoot = normalizePersistedSessionsByRoot(
      workspace.studioAgentSessionsByRoot,
    );
    const payload = {
      ...(workspace.activeRootId !== undefined ? { activeRootId: workspace.activeRootId } : {}),
      ...(workspace.focus !== undefined ? { focus: workspace.focus } : {}),
      ...(workspace.activeTab !== undefined ? { activeTab: workspace.activeTab } : {}),
      ...(workspace.studioViewMode !== undefined
        ? { studioViewMode: workspace.studioViewMode }
        : {}),
      ...(workspace.engineeringNavMode !== undefined
        ? { engineeringNavMode: workspace.engineeringNavMode }
        : {}),
      ...(workspace.agenticTreeCollapsed !== undefined
        ? { agenticTreeCollapsed: workspace.agenticTreeCollapsed }
        : {}),
      ...(workspace.explorerOpen !== undefined ? { explorerOpen: workspace.explorerOpen } : {}),
      ...(workspace.stackWorkbenchOpen !== undefined
        ? { stackWorkbenchOpen: workspace.stackWorkbenchOpen }
        : {}),
      ...(workspace.studioAgentOpen !== undefined
        ? { studioAgentOpen: workspace.studioAgentOpen }
        : {}),
      ...(workspace.studioAgentSessionId !== undefined
        ? { studioAgentSessionId: workspace.studioAgentSessionId }
        : {}),
      ...(studioAgentSessionsByRoot !== undefined ? { studioAgentSessionsByRoot } : {}),
      ...(customProjectFolders !== undefined ? { customProjectFolders } : {}),
      ...(customLibraryFolders !== undefined ? { customLibraryFolders } : {}),
    };
    storage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or privacy-mode errors cleanly.
  }
}

export function clearPersistedWorkspace(): void {
  const storage = getSafeStorage();
  if (storage === undefined) {
    return;
  }
  try {
    storage.removeItem(WORKSPACE_STORAGE_KEY);
  } catch {
    // Ignore restricted storage environments.
  }
}
