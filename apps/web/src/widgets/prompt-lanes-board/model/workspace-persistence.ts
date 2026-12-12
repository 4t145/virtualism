import { type LayerId, layerIdSchema, type SessionId, sessionIdSchema } from '@virtualism/shared';
import { z } from 'zod';
import type { StudioPrimitiveKey } from './geometric-matrix.ts';
import type { StudioStackFocus } from './layer-algebra-store.ts';

export const WORKSPACE_STORAGE_KEY = 'virtualism.ide.workspace.v1';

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

const persistedIdeWorkspaceSchema = z.object({
  activeRootId: layerIdSchema.optional(),
  focus: studioStackFocusSchema.optional(),
  activeTab: studioPrimitiveKeySchema.optional(),
  explorerOpen: z.boolean().optional(),
  stackWorkbenchOpen: z.boolean().optional(),
  studioAgentOpen: z.boolean().optional(),
  studioAgentSessionId: sessionIdSchema.optional(),
});

export interface PersistedIdeWorkspace {
  readonly activeRootId?: LayerId;
  readonly focus?: StudioStackFocus;
  readonly activeTab?: StudioPrimitiveKey;
  readonly explorerOpen?: boolean;
  readonly stackWorkbenchOpen?: boolean;
  readonly studioAgentOpen?: boolean;
  readonly studioAgentSessionId?: SessionId;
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
    return {
      ...(data.activeRootId !== undefined ? { activeRootId: data.activeRootId } : {}),
      ...(data.focus !== undefined ? { focus: data.focus } : {}),
      ...(data.activeTab !== undefined ? { activeTab: data.activeTab } : {}),
      ...(data.explorerOpen !== undefined ? { explorerOpen: data.explorerOpen } : {}),
      ...(data.stackWorkbenchOpen !== undefined
        ? { stackWorkbenchOpen: data.stackWorkbenchOpen }
        : {}),
      ...(data.studioAgentOpen !== undefined ? { studioAgentOpen: data.studioAgentOpen } : {}),
      ...(data.studioAgentSessionId !== undefined
        ? { studioAgentSessionId: data.studioAgentSessionId }
        : {}),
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
    const payload = {
      ...(workspace.activeRootId !== undefined ? { activeRootId: workspace.activeRootId } : {}),
      ...(workspace.focus !== undefined ? { focus: workspace.focus } : {}),
      ...(workspace.activeTab !== undefined ? { activeTab: workspace.activeTab } : {}),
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
