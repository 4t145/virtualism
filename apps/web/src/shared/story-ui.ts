import {
  type A2UISurfaceSnapshot,
  type CharacterDef,
  DomainError,
  type JsonObject,
  type JsonValue,
  type LayerId,
  type ScenarioId,
  type SessionId,
  type StateContractDef,
} from '@virtualism/shared';
import type { ReactNode } from 'react';
import { createObservableStore, type ObservableSnapshot } from './store.ts';

export const DEFAULT_STORY_RENDERER_ID = 'builtin:default';

export type StateChangeKind = 'added' | 'changed' | 'removed';

export interface StateChangeEntry {
  readonly path: string;
  readonly kind: StateChangeKind;
  readonly previousValue?: JsonValue;
  readonly nextValue?: JsonValue;
  readonly numericDelta?: number;
  readonly changedAtTurn: number;
}

export interface WorldStateSnapshot {
  readonly publicState: JsonObject;
  readonly contract?: StateContractDef;
  readonly recentChanges: Readonly<Record<string, StateChangeEntry>>;
  readonly latestTurn: number;
  readonly pendingSummaries: readonly string[];
  readonly revision: number;
}

/**
 * Purely diegetic (in-story) session data passed to the active Story UI Renderer.
 * Engine-level debug/observability metrics (KV cache tokens, prefix hashes, BM25
 * trigger scores, tail token budgets) are intentionally excluded from this plane.
 */
export interface StoryRenderData {
  readonly sessionId?: SessionId;
  readonly mode: 'dm' | 'multi-agent';
  readonly worldTitle?: string;
  readonly scenarioId?: ScenarioId;
  readonly layerOrder?: readonly LayerId[];
  readonly hasStateTracking: boolean;
  readonly characters: Readonly<Record<string, CharacterDef>>;
  readonly worldState: WorldStateSnapshot;
  readonly hudSurfaces: readonly A2UISurfaceSnapshot[];
  readonly a2uiSurfaces: Readonly<Record<string, A2UISurfaceSnapshot>>;
}

export interface StoryLocalActionInput {
  readonly surfaceId: string;
  readonly actionId: string;
  readonly stateMerge?: JsonObject;
  readonly summaryForNextTurn: string;
}

export interface StoryRenderActions {
  readonly clearHighlights: () => void;
  readonly submitLocalAction: (input: Readonly<StoryLocalActionInput>) => Promise<void>;
  readonly submitTurnPrompt: (prompt: string) => Promise<void>;
}

export interface StoryRendererProps {
  readonly data: Readonly<StoryRenderData>;
  readonly actions: Readonly<StoryRenderActions>;
  /**
   * Pre-bound `tavern.sidebar.right` slot outlet containing additive in-story HUD
   * surfaces (e.g. A2UI `'hud'` cards and plugin story addons). Custom renderers may
   * compose this outlet into their layout or omit it for a full takeover UI.
   */
  readonly extensionsSlot?: ReactNode;
}

export type StoryRendererComponent = (props: StoryRendererProps) => ReactNode;

export type StoryRendererLabel = string | (() => string);

export interface StoryRendererRegistration {
  readonly id: string;
  readonly label?: StoryRendererLabel;
  /**
   * Precedence among matching plugin overrides (default `0`; higher priority wins,
   * ties resolve in LIFO registration order so newly mounted plugins override older ones).
   * All plugin registrations outrank the built-in default renderer.
   */
  readonly priority?: number;
  /**
   * Optional pure selector over diegetic `StoryRenderData`.
   * Omit to override the Story UI for all sessions; provide to activate only for
   * matching worlds/layers/contracts while other sessions fall back cleanly.
   */
  readonly match?: (data: Readonly<StoryRenderData>) => boolean;
  readonly component: StoryRendererComponent;
}

export interface ResolvedStoryRenderer {
  readonly id: string;
  readonly isCustomOverride: boolean;
  readonly label?: string;
  readonly component: StoryRendererComponent;
}

export interface TavernStoryUISnapshot {
  readonly revision: number;
  readonly rendererIds: readonly string[];
}

/**
 * Pluggable Story UI Renderer registry exposed on Cordis Context as `ctx.tavernStoryUI`.
 * Ships with Virtualism's default diegetic Story Renderer; third-party `dsh.client`
 * plugins register custom Story UI renderers and receive a reversible `() => void` disposer.
 */
export interface TavernStoryUIService extends ObservableSnapshot<TavernStoryUISnapshot> {
  registerRenderer(registration: Readonly<StoryRendererRegistration>): () => void;
  resolveRenderer(data: Readonly<StoryRenderData>): ResolvedStoryRenderer;
  listRendererIds(): readonly string[];
}

interface StoredStoryRenderer {
  readonly seq: number;
  readonly id: string;
  readonly priority: number;
  readonly label?: StoryRendererLabel;
  readonly match?: (data: Readonly<StoryRenderData>) => boolean;
  readonly component: StoryRendererComponent;
}

function resolveRendererLabel(label: StoryRendererLabel | undefined): string | undefined {
  if (label === undefined) {
    return undefined;
  }
  const value = typeof label === 'function' ? label() : label;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Creates a React-free, reversible `TavernStoryUIService` backed by a default
 * `StoryRendererComponent` fallback.
 *
 * @throws {DomainError} `INVALID_STORY_RENDERER_ID` when a registration specifies an empty id or reserves `builtin:default`.
 */
export function createTavernStoryUIService(
  defaultComponent: StoryRendererComponent,
): TavernStoryUIService {
  const entries: StoredStoryRenderer[] = [];
  let nextSeq = 1;
  let revision = 0;

  const listIds = (): readonly string[] => {
    const ordered = [...entries].sort((a, b) => {
      if (b.priority !== a.priority) {
        return b.priority - a.priority;
      }
      return b.seq - a.seq;
    });
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const item of ordered) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        unique.push(item.id);
      }
    }
    return unique;
  };

  const store = createObservableStore<TavernStoryUISnapshot>({
    revision: 0,
    rendererIds: [],
  });

  const publish = (): void => {
    revision += 1;
    store.set({
      revision,
      rendererIds: listIds(),
    });
  };

  return {
    getSnapshot(): TavernStoryUISnapshot {
      return store.getSnapshot();
    },

    subscribe(listener: () => void): () => void {
      return store.subscribe(listener);
    },

    registerRenderer(registration: Readonly<StoryRendererRegistration>): () => void {
      const normalizedId = registration.id.trim();
      if (normalizedId.length === 0 || normalizedId === DEFAULT_STORY_RENDERER_ID) {
        throw new DomainError(
          'INVALID_STORY_RENDERER_ID',
          `Invalid custom Story UI renderer id "${registration.id}"`,
        );
      }

      const seq = nextSeq;
      nextSeq += 1;
      const priority =
        registration.priority !== undefined && Number.isFinite(registration.priority)
          ? registration.priority
          : 0;

      const stored: StoredStoryRenderer = {
        seq,
        id: normalizedId,
        priority,
        ...(registration.label !== undefined ? { label: registration.label } : {}),
        ...(registration.match !== undefined ? { match: registration.match } : {}),
        component: registration.component,
      };

      entries.push(stored);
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

    resolveRenderer(data: Readonly<StoryRenderData>): ResolvedStoryRenderer {
      if (entries.length > 0) {
        const ranked = [...entries].sort((a, b) => {
          if (b.priority !== a.priority) {
            return b.priority - a.priority;
          }
          return b.seq - a.seq;
        });

        for (const candidate of ranked) {
          const matched = candidate.match === undefined ? true : candidate.match(data);
          if (matched) {
            const resolvedLabel = resolveRendererLabel(candidate.label);
            return {
              id: candidate.id,
              isCustomOverride: true,
              ...(resolvedLabel !== undefined ? { label: resolvedLabel } : {}),
              component: candidate.component,
            };
          }
        }
      }

      return {
        id: DEFAULT_STORY_RENDERER_ID,
        isCustomOverride: false,
        component: defaultComponent,
      };
    },

    listRendererIds(): readonly string[] {
      return listIds();
    },
  };
}
