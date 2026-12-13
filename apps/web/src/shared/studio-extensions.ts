import {
  type CapabilityConfigValue,
  DomainError,
  type JsonObject,
  type LayerId,
  type LayerKind,
} from '@virtualism/shared';
import type { ComponentType } from 'react';
import { createObservableStore, type ObservableSnapshot } from './store.ts';

export interface StudioCapabilityPanelProps {
  readonly capabilityId: string;
  readonly layerKind: LayerKind;
  readonly layerId?: LayerId;
  /** Optional owning root project ID for project-scoped asset generation inside capability panels. */
  readonly projectId?: LayerId;
  readonly config: true | JsonObject;
  readonly inheritedConfig?: true | JsonObject;
  readonly readOnly?: boolean;
  readonly onChangeConfig: (next: CapabilityConfigValue) => void;
  readonly onPromoteToRecipe?: () => void;
  readonly onReferenceInAiChat?: (mention: string) => void;
}

export interface StudioCapabilityRegistration {
  readonly capabilityId: string;
  readonly label: () => string;
  readonly description?: () => string;
  readonly defaultValue: () => CapabilityConfigValue;
  readonly recommendedKind?: LayerKind;
  /** When true, mounting this capability unlocks per-actor prompt/trigger scoping (`section.actor` / `trigger.actor`). */
  readonly enablesActorScoping?: boolean;
  /** Optional custom configuration panel; unregistered or custom capabilities fall back to a generic JsonTree + JSON editor. */
  readonly PanelComponent?: ComponentType<StudioCapabilityPanelProps>;
}

export interface TavernStudioSnapshot {
  readonly revision: number;
  readonly capabilityIds: readonly string[];
  readonly capabilities: readonly StudioCapabilityRegistration[];
}

/**
 * Open, domain-agnostic Secondary Capability UI Registry exposed on Cordis Context as
 * `ctx.tavernStudio`. Built-in RP/narrative capabilities and third-party `dsh.client`
 * plugins register capability metadata & optional configuration panels here and receive
 * a reversible `() => void` disposer that cleanly unwinds on plugin unmount.
 */
export interface TavernStudioService extends ObservableSnapshot<TavernStudioSnapshot> {
  registerCapability(registration: Readonly<StudioCapabilityRegistration>): () => void;
  getCapability(capabilityId: string): StudioCapabilityRegistration | undefined;
  listCapabilities(): readonly StudioCapabilityRegistration[];
  /** Returns true iff any active capability is registered with `enablesActorScoping === true`. */
  hasActorScopingEnabled(
    activeCapabilities: Readonly<Record<string, true | JsonObject>> | undefined,
  ): boolean;
}

interface StoredCapabilityRegistration {
  readonly seq: number;
  readonly capabilityId: string;
  readonly registration: StudioCapabilityRegistration;
}

/**
 * Creates a React-free, reversible `TavernStudioService` backed by `createObservableStore`.
 * Multiple registrations for the same `capabilityId` resolve LIFO (newest wins) while
 * preserving first-registered ordering in `listCapabilities()`, unwinding cleanly on disposal.
 *
 * @throws {DomainError} `INVALID_STUDIO_CAPABILITY_ID` when `capabilityId` is blank.
 */
export function createTavernStudioService(): TavernStudioService {
  const entries: StoredCapabilityRegistration[] = [];
  let nextSeq = 1;
  let revision = 0;

  const resolveLatestById = (capabilityId: string): StudioCapabilityRegistration | undefined => {
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const entry = entries[i];
      if (entry !== undefined && entry.capabilityId === capabilityId) {
        return entry.registration;
      }
    }
    return undefined;
  };

  const buildOrderedCapabilities = (): readonly StudioCapabilityRegistration[] => {
    const seen = new Set<string>();
    const ordered: StudioCapabilityRegistration[] = [];
    for (const entry of entries) {
      if (seen.has(entry.capabilityId)) {
        continue;
      }
      seen.add(entry.capabilityId);
      const latest = resolveLatestById(entry.capabilityId);
      if (latest !== undefined) {
        ordered.push(latest);
      }
    }
    return ordered;
  };

  const store = createObservableStore<TavernStudioSnapshot>({
    revision: 0,
    capabilityIds: [],
    capabilities: [],
  });

  const publish = (): void => {
    revision += 1;
    const capabilities = buildOrderedCapabilities();
    store.set({
      revision,
      capabilityIds: capabilities.map((item) => item.capabilityId),
      capabilities,
    });
  };

  return {
    getSnapshot(): TavernStudioSnapshot {
      return store.getSnapshot();
    },

    subscribe(listener: () => void): () => void {
      return store.subscribe(listener);
    },

    registerCapability(registration: Readonly<StudioCapabilityRegistration>): () => void {
      const normalizedId = registration.capabilityId.trim();
      if (normalizedId.length === 0) {
        throw new DomainError(
          'INVALID_STUDIO_CAPABILITY_ID',
          `Invalid Studio capability id "${registration.capabilityId}"`,
        );
      }

      const seq = nextSeq;
      nextSeq += 1;

      const normalizedRegistration: StudioCapabilityRegistration = {
        capabilityId: normalizedId,
        label: registration.label,
        ...(registration.description !== undefined
          ? { description: registration.description }
          : {}),
        defaultValue: registration.defaultValue,
        ...(registration.recommendedKind !== undefined
          ? { recommendedKind: registration.recommendedKind }
          : {}),
        ...(registration.enablesActorScoping !== undefined
          ? { enablesActorScoping: registration.enablesActorScoping }
          : {}),
        ...(registration.PanelComponent !== undefined
          ? { PanelComponent: registration.PanelComponent }
          : {}),
      };

      entries.push({
        seq,
        capabilityId: normalizedId,
        registration: normalizedRegistration,
      });
      publish();

      let disposed = false;
      return () => {
        if (disposed) {
          return;
        }
        disposed = true;
        const idx = entries.findIndex((item) => item.seq === seq);
        if (idx !== -1) {
          entries.splice(idx, 1);
          publish();
        }
      };
    },

    getCapability(capabilityId: string): StudioCapabilityRegistration | undefined {
      const normalizedId = capabilityId.trim();
      if (normalizedId.length === 0) {
        return undefined;
      }
      return resolveLatestById(normalizedId);
    },

    listCapabilities(): readonly StudioCapabilityRegistration[] {
      return store.getSnapshot().capabilities;
    },

    hasActorScopingEnabled(
      activeCapabilities: Readonly<Record<string, true | JsonObject>> | undefined,
    ): boolean {
      if (activeCapabilities === undefined) {
        return false;
      }
      for (const capId of Object.keys(activeCapabilities)) {
        if (!Object.hasOwn(activeCapabilities, capId)) {
          continue;
        }
        const reg = resolveLatestById(capId);
        if (reg?.enablesActorScoping === true) {
          return true;
        }
      }
      return false;
    },
  };
}
