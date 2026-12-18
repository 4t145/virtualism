import {
  type A2UISurfaceSnapshot,
  type AssetUri,
  type CasAssetUri,
  type CharacterDef,
  DomainError,
  type ImageAspectRatio,
  type JsonObject,
  type JsonValue,
  type LayerId,
  type NarrativeSegment,
  type RoomTranscriptEntry,
  type RoomVisibility,
  type SandboxUiSurfaceDef,
  type ScenarioId,
  type SessionId,
  type StateContractDef,
  type TurnOutcomeKind,
  type VirtualismCoreToolName,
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

export type NarrativeTurnStatus = 'streaming' | 'completed' | 'aborted' | 'error' | 'interrupted';
export type NarrativeTurnStopReason = TurnOutcomeKind;
export type NarrativeTurnTruncationNotice = 'max-tokens-empty' | 'max-tokens-partial';

export interface TurnReasoningEntry {
  readonly id: string;
  readonly step: number;
  readonly text: string;
  readonly streaming: boolean;
}

export interface TurnToolInvocation {
  readonly callId: string;
  readonly step: number;
  readonly name: string;
  readonly argumentsRaw: string;
  readonly status: 'running' | 'success' | 'error';
  readonly resultText?: string;
  readonly resultJson?: unknown;
  readonly errorReason?: string;
}

export interface StoryGeneratedImageEntry {
  readonly rootUri: CasAssetUri;
  readonly uri: CasAssetUri;
  readonly turn: number;
  readonly prompt: string;
  readonly negativePrompt?: string;
  readonly aspectRatio?: ImageAspectRatio;
  readonly label?: string;
  readonly actors?: readonly string[];
  readonly referenceAssets?: readonly AssetUri[];
  readonly routeId?: string;
  readonly model?: string;
  readonly regenCount: number;
}

export interface RegenerateStoryImageInput {
  readonly targetUri: CasAssetUri;
  readonly turn?: number;
  readonly prompt: string;
  readonly negativePrompt?: string;
  readonly aspectRatio?: ImageAspectRatio;
  readonly label?: string;
  readonly actors?: readonly string[];
  readonly referenceAssets?: readonly AssetUri[];
}

export interface NarrativeTurn {
  readonly turn: number;
  readonly status: NarrativeTurnStatus;
  readonly stopReason?: NarrativeTurnStopReason;
  readonly truncationNotice?: NarrativeTurnTruncationNotice;
  readonly openingTitle?: string;
  readonly userText?: string;
  readonly userTimeMs?: number;
  readonly reasoning: readonly TurnReasoningEntry[];
  readonly segments: readonly NarrativeSegment[];
  readonly roomEntries: readonly RoomTranscriptEntry[];
  readonly toolCalls: readonly TurnToolInvocation[];
  readonly generatedImages?: readonly StoryGeneratedImageEntry[];
  readonly errorMessage?: string;
}

export interface SelectedModelRoute {
  readonly provider: string;
  readonly model: string;
  readonly reasoningEffort?: string;
}

export interface NarrativeTimelineSnapshot {
  readonly turns: readonly NarrativeTurn[];
  readonly characters: Readonly<Record<string, CharacterDef>>;
  readonly actorChildSessions: Readonly<Record<string, SessionId>>;
  readonly generatedImages: Readonly<Record<string, StoryGeneratedImageEntry>>;
  readonly scenarioId?: ScenarioId;
  readonly worldTitle?: string;
  readonly selectedModel?: SelectedModelRoute;
  readonly mode: 'dm' | 'multi-agent';
  /** False when the session runs without `drama-xml` (pure natural Markdown companion chat). */
  readonly dramaXmlEnabled: boolean;
  readonly hasStateTracking?: boolean;
  readonly activeToolNames?: readonly VirtualismCoreToolName[];
  readonly capabilities?: Readonly<Record<string, true | JsonObject>>;
  readonly layerOrder?: readonly LayerId[];
  readonly sandboxUi?: SandboxUiSurfaceDef;
  readonly revision: number;
}

export interface StoryConversationSnapshot {
  readonly turns: readonly NarrativeTurn[];
  readonly isStreaming: boolean;
  readonly streamError: string | null;
  readonly dramaXmlEnabled: boolean;
  readonly generatedImages: Readonly<Record<string, StoryGeneratedImageEntry>>;
}

/**
 * Unified diegetic (in-story) session snapshot handed as ONE indivisible whole to
 * the active Story UI Renderer (`ctx.tavernStoryUI`).
 * Combines the narrative Conversation (`turns`, streaming state, speech/narration
 * segments, mechanic rolls, room transcripts) AND the World State (`publicState`,
 * `contract`, `$delta` changes, queued local actions), Cast, and A2UI surfaces.
 *
 * Engine-level debug/observability metrics (KV cache tokens, prefix hashes, BM25
 * trigger scores, tail token budgets) live strictly outside this plane.
 */
export interface StoryRenderData {
  readonly sessionId?: SessionId;
  /**
   * Stable stage continuity identity preserved across in-tree branch transitions
   * (`regenerateTurn` / `editAndForkTurn` / `switchBranch`) and rotated whenever
   * switching to an unrelated session. Falls back to `sessionId` when omitted.
   */
  readonly continuityKey?: string;
  readonly mode: 'dm' | 'multi-agent';
  readonly worldTitle?: string;
  readonly scenarioId?: ScenarioId;
  readonly layerOrder?: readonly LayerId[];
  readonly hasStateTracking: boolean;
  readonly activeToolNames?: readonly VirtualismCoreToolName[];
  readonly capabilities?: Readonly<Record<string, true | JsonObject>>;
  readonly conversation: StoryConversationSnapshot;
  readonly characters: Readonly<Record<string, CharacterDef>>;
  readonly worldState: WorldStateSnapshot;
  readonly hudSurfaces: readonly A2UISurfaceSnapshot[];
  readonly a2uiSurfaces: Readonly<Record<string, A2UISurfaceSnapshot>>;
  readonly sandboxUi?: SandboxUiSurfaceDef;
}

export interface StoryLocalActionInput {
  readonly surfaceId: string;
  readonly actionId: string;
  readonly stateMerge?: JsonObject;
  readonly summaryForNextTurn: string;
}

export interface StorySendTurnOptions {
  /** Multi-actor room visibility (`'public'` or `{ whisperTo: CharacterId }`). Ignored in single-DM mode. */
  readonly visibility?: RoomVisibility;
  readonly signal?: AbortSignal;
}

export interface StoryActionOutcome {
  readonly ok: boolean;
  readonly code?: string;
  readonly message?: string;
}

export interface StoryRenderActions {
  /** Submit a player turn into the narrative conversation (routes DM prompt vs. multi-actor room turn). */
  readonly sendTurn: (
    prompt: string,
    options?: Readonly<StorySendTurnOptions>,
  ) => Promise<StoryActionOutcome>;
  /** Cancel an in-flight streaming turn. */
  readonly cancelTurn: () => Promise<StoryActionOutcome>;
  /** Commit an immediate zero-LLM in-story state mutation (`$delta` / RFC 7396 merge) and queue its narrative summary. */
  readonly submitLocalAction: (input: Readonly<StoryLocalActionInput>) => Promise<void>;
  /** Clear `$delta` change highlight badges on `worldState.recentChanges`. */
  readonly clearHighlights: () => void;
  /** Fork and regenerate an assistant response at `turn` (`turn >= 1`). */
  readonly regenerateTurn: (turn: number) => Promise<SessionId | undefined>;
  /** Edit a previous player prompt at `turn` (`turn >= 1`) and fork a new branch. */
  readonly editAndForkTurn: (turn: number, editedPrompt: string) => Promise<SessionId | undefined>;
  /** Switch to the previous (`-1`) or next (`1`) sibling branch at `turn`. */
  readonly switchBranch: (turn: number, delta: -1 | 1) => SessionId | undefined;
  /** Regenerate a generated story CAS image in place (same prompt or edited prompt/aspectRatio). */
  readonly regenerateStoryImage?: (
    input: Readonly<RegenerateStoryImageInput>,
  ) => Promise<StoryGeneratedImageEntry | undefined>;
}

/**
 * Pre-bound composable stage building blocks supplied by the host shell.
 * Custom plugin renderers may either take over 100% of the stage from `data` + `actions`
 * (e.g. a Visual Novel / Galgame / CRPG Tabletop UI) or compose any of these default
 * conversation/HUD building blocks inside a custom layout.
 */
export interface StoryStageParts {
  readonly conversationStream: ReactNode;
  readonly composer: ReactNode;
  readonly extensionsSlot?: ReactNode;
}

export interface StoryRendererProps {
  readonly data: Readonly<StoryRenderData>;
  readonly actions: Readonly<StoryRenderActions>;
  readonly parts: Readonly<StoryStageParts>;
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
   * Omit to override the entire Story Stage for all sessions; provide to activate only for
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

export interface MechanicCardInvocationView {
  readonly callId: string;
  readonly name: string;
  readonly argumentsRaw: string;
  readonly status: 'running' | 'success' | 'error';
  readonly resultText?: string;
  readonly resultJson?: unknown;
  readonly errorReason?: string;
}

export interface MechanicCardRendererProps {
  readonly invocation: MechanicCardInvocationView;
  readonly className?: string;
}

export type MechanicCardComponent = (props: MechanicCardRendererProps) => ReactNode;

export interface MechanicCardRegistration {
  readonly mechanicId: string;
  /**
   * Precedence among registrations for the same `mechanicId` (default `0`; higher priority wins,
   * ties resolve in LIFO registration order so newly mounted plugins override older ones).
   */
  readonly priority?: number;
  readonly component: MechanicCardComponent;
}

export interface TavernStoryUISnapshot {
  readonly revision: number;
  readonly rendererIds: readonly string[];
  readonly mechanicCardIds: readonly string[];
}

/**
 * Pluggable Story Stage Renderer & Mechanic Card registry exposed on Cordis Context as
 * `ctx.tavernStoryUI`. Owns rendering of the unified diegetic Story Stage (Conversation +
 * World State + Cast + HUD) and custom `resolve_mechanic` result cards. Ships with
 * Virtualism's default integrated Story Stage Renderer; third-party `dsh.client` plugins
 * register custom renderers or mechanic cards and receive a reversible `() => void` disposer.
 */
export interface TavernStoryUIService extends ObservableSnapshot<TavernStoryUISnapshot> {
  registerRenderer(registration: Readonly<StoryRendererRegistration>): () => void;
  resolveRenderer(data: Readonly<StoryRenderData>): ResolvedStoryRenderer;
  listRendererIds(): readonly string[];
  registerMechanicCard(registration: Readonly<MechanicCardRegistration>): () => void;
  resolveMechanicCard(mechanicId: string): MechanicCardComponent | undefined;
}

interface StoredStoryRenderer {
  readonly seq: number;
  readonly id: string;
  readonly priority: number;
  readonly label?: StoryRendererLabel;
  readonly match?: (data: Readonly<StoryRenderData>) => boolean;
  readonly component: StoryRendererComponent;
}

interface StoredMechanicCard {
  readonly seq: number;
  readonly mechanicId: string;
  readonly priority: number;
  readonly component: MechanicCardComponent;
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
 * @throws {DomainError} `INVALID_STORY_RENDERER_ID` when a renderer registration specifies an empty id or reserves `builtin:default`.
 * @throws {DomainError} `INVALID_MECHANIC_CARD_ID` when a mechanic card registration specifies an empty `mechanicId`.
 */
export function createTavernStoryUIService(
  defaultComponent: StoryRendererComponent,
): TavernStoryUIService {
  const entries: StoredStoryRenderer[] = [];
  const mechanicCards: StoredMechanicCard[] = [];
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

  const listMechanicCardIds = (): readonly string[] => {
    const ordered = [...mechanicCards].sort((a, b) => {
      if (b.priority !== a.priority) {
        return b.priority - a.priority;
      }
      return b.seq - a.seq;
    });
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const item of ordered) {
      if (!seen.has(item.mechanicId)) {
        seen.add(item.mechanicId);
        unique.push(item.mechanicId);
      }
    }
    return unique;
  };

  const store = createObservableStore<TavernStoryUISnapshot>({
    revision: 0,
    rendererIds: [],
    mechanicCardIds: [],
  });

  const publish = (): void => {
    revision += 1;
    store.set({
      revision,
      rendererIds: listIds(),
      mechanicCardIds: listMechanicCardIds(),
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

    registerMechanicCard(registration: Readonly<MechanicCardRegistration>): () => void {
      const normalizedId = registration.mechanicId.trim();
      if (normalizedId.length === 0) {
        throw new DomainError(
          'INVALID_MECHANIC_CARD_ID',
          `Invalid custom mechanic card id "${registration.mechanicId}"`,
        );
      }

      const seq = nextSeq;
      nextSeq += 1;
      const priority =
        registration.priority !== undefined && Number.isFinite(registration.priority)
          ? registration.priority
          : 0;

      const stored: StoredMechanicCard = {
        seq,
        mechanicId: normalizedId,
        priority,
        component: registration.component,
      };

      mechanicCards.push(stored);
      publish();

      let disposed = false;
      return () => {
        if (disposed) {
          return;
        }
        disposed = true;
        const idx = mechanicCards.findIndex((item) => item.seq === seq);
        if (idx !== -1) {
          mechanicCards.splice(idx, 1);
          publish();
        }
      };
    },

    resolveMechanicCard(mechanicId: string): MechanicCardComponent | undefined {
      const normalizedId = mechanicId.trim();
      if (normalizedId.length === 0 || mechanicCards.length === 0) {
        return undefined;
      }
      const candidates = mechanicCards
        .filter((item) => item.mechanicId === normalizedId)
        .sort((a, b) => {
          if (b.priority !== a.priority) {
            return b.priority - a.priority;
          }
          return b.seq - a.seq;
        });
      return candidates[0]?.component;
    },
  };
}
