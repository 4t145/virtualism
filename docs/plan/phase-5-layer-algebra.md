# Phase 5 Implementation Plan: Prompt Layer Algebra, Pluggable Hybrid Triggers & Dual Observability

This plan specifies the concrete TypeScript contracts, algebraic folding laws, Cordis service interfaces, SQLite persistence tables, `/virtualism` RPC schemas, and frontend FSD slices required to land Virtualism's **Prompt & Capability Layer Algebra** and **Dual Observability Architecture**.

---

## 1. Core Algebraic Model (`@virtualism/shared/src/layer.ts`)

### 1.1 Branded Identifier & Homogeneous `PromptLayerDef`

Every declarative package—whether a 1-on-1 companion persona, a cross-story character actor, a standalone lore/memory pack, a TRPG rule preset, a multi-character drama story, or a user's local Canvas tweak—is represented by a single homogeneous `PromptLayerDef` type forming a Monoid `(PromptLayerDef, ∘, IdentityLayer)`:

```ts
declare const LayerIdBrand: unique symbol;
export type LayerId = string & { readonly [LayerIdBrand]: true };

export type LayerArchetype = 'persona' | 'lore' | 'rules' | 'preset' | 'story' | 'tweak';

export type LayerSectionMode = 'replace' | 'append' | 'prepend';

export interface LayerSectionPatch {
  /** Layout order in Tier 0 prefix (inherits lower layer's order on override when omitted; defaults to 500 on new insert). */
  readonly order?: number;
  readonly title?: string;
  readonly mode?: LayerSectionMode;
  readonly content: string;
  /** Optional actor isolation tag: in multi-actor mode, mounted exclusively into that actor's child session scope. */
  readonly actor?: CharacterId;
}

export interface LayerTriggerPatch {
  readonly order?: number;
  readonly content?: string;
  /** Hard boolean state predicate (`packages/shared/src/predicate.ts`). Vetoed before scoring when false. */
  readonly guard?: string | null;
  /** Exact proper-noun / phrase anchors pinned via Aho-Corasick lexical scan. */
  readonly anchors?: readonly string[];
  readonly secondaryAnchors?: {
    readonly mode: 'all' | 'none';
    readonly keywords: readonly string[];
  } | null;
  /** Natural-language semantic & BM25 cue description (falls back to `content` when omitted). */
  readonly cue?: string | null;
  readonly scanWindowTurns?: number;
  readonly allowRecursion?: boolean;
  readonly lifecycle?: {
    readonly stickyTurns?: number;
    readonly cooldownTurns?: number;
    readonly inclusionGroup?: { readonly group: string; readonly priority: number };
  } | null;
  readonly actor?: CharacterId;
}

export interface ResolvedLayerSection {
  readonly id: string;
  readonly order: number;
  readonly title?: string;
  readonly content: string;
  readonly actor?: CharacterId;
}

export interface ResolvedLayerTrigger {
  readonly id: string;
  readonly order: number;
  readonly content: string;
  readonly guard?: string;
  readonly anchors: readonly string[];
  readonly secondaryAnchors?: {
    readonly mode: 'all' | 'none';
    readonly keywords: readonly string[];
  };
  readonly cue?: string;
  readonly scanWindowTurns?: number;
  readonly allowRecursion?: boolean;
  readonly lifecycle?: {
    readonly stickyTurns?: number;
    readonly cooldownTurns?: number;
    readonly inclusionGroup?: { readonly group: string; readonly priority: number };
  };
  readonly actor?: CharacterId;
}

export type CapabilityConfigValue = boolean | JsonObject;

export interface LayerActorProfile {
  readonly id: CharacterId;
  readonly name: string;
  readonly aliases?: readonly string[];
  readonly presentation: CharacterPresentationDef;
}

export interface PromptLayerDef {
  readonly id: LayerId;
  readonly version: string;
  readonly title: string;
  readonly summary?: string;
  /** UI shelf categorization badge; zero hardcoded branching in the folding kernel. */
  readonly archetype?: LayerArchetype;
  /** Directed acyclic base dependencies expanded via Post-Order DFS (first-visit deduplication) before this layer. */
  readonly includes?: readonly LayerId[];
  /** Keyed static prefix sections (`null` suppresses/removes an inherited section). */
  readonly sections?: Readonly<Record<string, LayerSectionPatch | null>>;
  /** Keyed ephemeral triggers unifying associative lore, memories, rules, and character dynamic traits (`null` removes). */
  readonly triggers?: Readonly<Record<string, LayerTriggerPatch | null>>;
  /** Homomorphic state contract & initial value fragment (`mergeStateContract`). */
  readonly state?: StateContractPatchDef;
  /** Cordis runtime capability toggles/configs (`'drama-xml'`, `'mechanics'`, `'a2ui'`, `'multi-actor'`, or plugin IDs). */
  readonly capabilities?: Readonly<Record<string, CapabilityConfigValue>>;
  /** Keyed opening greetings/branches (`applyKeyedListPatch`). */
  readonly openings?: KeyedListPatch<ScenarioOpeningDef>;
  /** Optional actor visual/identity metadata contributed by persona/character layers. */
  readonly actors?: Readonly<Record<CharacterId, LayerActorProfile | null>>;
  /** Optional player persona definition (`null` clears inherited player persona). */
  readonly playerPersona?: { readonly name: string; readonly description?: string } | null;
}
```

### 1.2 Built-in Capability Identifiers & Zero-Tool Emergence Laws

```ts
export const BUILTIN_CAPABILITY_IDS = {
  dramaXml: 'drama-xml',
  mechanics: 'mechanics',
  a2ui: 'a2ui',
  multiActor: 'multi-actor',
} as const;
```

- **`drama-xml` inactive (default for 1v1 Companion / natural chat)**:
  - No `<narration>` / `<speech>` XML protocol block is injected into Tier 0; the model converses in natural Markdown prose with zero tag overhead.
- **`drama-xml` active (`true`)**:
  - Injects the structured `<narration>` / `<speech char="..." emotion="...">` protocol section (unless overridden by an explicit `protocol:expression` section in the stack).
- **State Tracking (`commit_turn_effects`) Emergence**:
  - `hasStateTracking` is `true` **if and only if** the folded `stateContract` has at least one field in `fields` OR non-empty `initialState`.
  - When `hasStateTracking === false` AND `a2ui` capability is inactive: **`commit_turn_effects` is completely omitted from the session's `ToolRegistry` view**, and `<current_state>` is omitted from the ephemeral tail!
- **Mechanics (`resolve_mechanic`) Emergence**:
  - `resolve_mechanic` is exposed in the session's `ToolRegistry` view **if and only if** `capabilities['mechanics']` is active (`true` or a config `JsonObject`).
  - Consequently, a pure 1v1 Companion layer (`capabilities: {}`, no `state`) runs with **0 tools (`[]`)** and **0 XML ceremony**!

### 1.3 DAG Topological Linearization & Provenance-Tracking Fold

1. **`linearizeLayerIncludes(entryIds, lookup)`**:
   - Performs Post-Order DFS over `includes` starting from `entryIds` in list order, keeping first-visit deduplication and throwing `DomainError('LAYER_INCLUDE_CYCLE', ...)` on cycle or `DomainError('LAYER_NOT_FOUND', ...)` on missing dependency.
   - Zero cross-package magic `priority` numbers: **Override Order** is strictly bottom-to-top position in the linearized `readonly PromptLayerDef[]` stack; **Layout Order** inside Tier 0 / Ephemeral Tail is strictly `(item.order ASC, item.id ASC)`.
2. **`foldLayerStack(orderedLayers)`**:
   - Folds `[L_1, ..., L_n]` into `FoldedLayerComposition` containing:
     - `layerOrder: readonly LayerId[]`
     - `sections: readonly ResolvedLayerSection[]`
     - `triggers: readonly ResolvedLayerTrigger[]`
     - `stateContract?: StateContractDef` (`undefined` when empty!)
     - `initialWorldState: JsonObject`
     - `capabilities: Readonly<Record<string, JsonObject | true>>` (only active capabilities; `false` entries remove lower activations)
     - `openings: readonly ScenarioOpeningDef[]`
     - `actors: Readonly<Record<CharacterId, LayerActorProfile>>`
     - `playerPersona?: { readonly name: string; readonly description?: string }`
     - `provenance`: full per-key lineage (`sections`, `triggers`, `stateFields`, `capabilities`) recording `originLayerId`, `winningLayerId`, `active: boolean`, and ordered `steps: readonly { layerId: LayerId; action: 'insert' | 'replace' | 'append' | 'prepend' | 'patch' | 'remove' }[]`.
3. **Canonical Lifting of Legacy Manifests (`worldToLayer`, `characterToLayer`, `scenarioToLayer`, `overlayToLayer`)**:
   - Pure deterministic adapters lift existing `WorldDef`, `CharacterDef`, `ScenarioDef`, and `OverlayPatchDef` assets into `PromptLayerDef` instances so 100% of existing `.vtavern` / Polyglot `.png` packs and test suites interoperate seamlessly with the Layer Algebra!

---

## 2. Cordis Pluggable Hybrid Trigger Engine (`@virtualism/prompt-composer`)

### 2.1 `VirtualismTriggersService` (`ctx.virtualismTriggers`)

```ts
export interface TriggerScorerCandidate {
  readonly id: string;
  readonly cueText: string;
  readonly content: string;
}

export interface TriggerScorerHit {
  readonly triggerId: string;
  readonly score: number;
}

export interface TriggerScorerInput {
  readonly queryText: string;
  readonly turnTexts: readonly TurnTextSlice[];
  readonly candidates: readonly TriggerScorerCandidate[];
}

export interface TriggerScorer {
  readonly id: string;
  score(
    input: Readonly<TriggerScorerInput>,
    signal: AbortSignal,
  ): Promise<readonly TriggerScorerHit[]> | readonly TriggerScorerHit[];
}
```

- **Reversible Plugin Seam**: `ctx.virtualismTriggers.registerScorer(scorer): () => void` (unwound automatically on Cordis fiber disposal).
- **Stage 1 — Hard Guard & Cooldown Veto**:
  - Evaluates `trigger.guard` against `fullWorldState` via `evaluateStatePredicate` and checks `cooldownUntilTurn > turn`. Vetoed triggers never enter scoring.
  - Pure predicate triggers (`guard !== undefined && anchors.length === 0 && cue === undefined`) activate deterministically whenever `guard` evaluates to `true` (preserving exact rule/trait behavior!).
- **Stage 2 — Exact Anchors + Built-in CJK/Word BM25 + External Vector Scorers + RRF**:
  - **Exact Anchors**: Aho-Corasick scan over `scanWindowTurns` (+ `secondaryAnchors` + bounded recursion `MAX_LORE_RECURSION_DEPTH = 3`) marks matching triggers as `pinned: true` (`matchedBy: ['anchor']`).
  - **Built-in Zero-Config Scorer (`builtin:bm25`)**: Tokenizes Latin/digit words + CJK character bigrams & unigrams over `cue ?? content`, scoring against the query window via Okapi BM25 ($k_1 = 1.2, b = 0.75$) with minimum term-overlap gating so unrelated small talk yields 0 hits.
  - **Plugin Scorers & RRF**: Awaits registered external scorers (e.g., remote `/embeddings` or local ONNX vector plugins) under `AbortSignal` + soft timeout (`default 800ms`); timeouts degrade non-fatally to completed scorers. Merges all scorer rankings via Reciprocal Rank Fusion:
    $$\text{rrf}(d) = \frac{1}{|S_{\text{active}}|} \sum_{s \in S_{\text{active}}} \frac{k_{\text{rrf}} + 1}{k_{\text{rrf}} + \text{rank}_s(d)}, \quad k_{\text{rrf}} = 60$$
    normalizing single-rank #1 across all active scorers to `1.0`.
- **Stage 3 — Schmitt Hysteresis, Inclusion Group Mutex & Token Budget Packing**:
  - Cold entries require `pinned || rrfScore >= enterThreshold`; previously active entries stay active while `remainingSticky > 0 || rrfScore >= keepThreshold`.
  - Applies `inclusionGroup` mutex, then packs triggers greedily within `maxTriggerTokens` (default `1600` estimated tokens), recording `TriggerHitTelemetry` (`id`, `pinned`, `score`, `matchedBy`, `estimatedTokens`) and `droppedByBudgetIds` into the turn's event record and `diagnostics/turnCache` response!

---

## 3. Persistence, Starter Pack & `/virtualism` RPC Extensions

1. **SQLite `prompt_layers` Table (`@virtualism/assets`)**:
   - Stores native `PromptLayerDef` rows alongside virtual lifted views of imported `worlds`, `characters`, `scenarios`, and `local_overlays` (`listAllLayers()` returns unified `PromptLayerDef[]` deduplicated with explicit `prompt_layers` taking precedence).
   - `virtualismPackageExtSchema` accepts optional `layers?: readonly string[]` in `package.json#virtualism` on the Fast Data Track!
   - **Starter Pack (`starter-pack.ts`)**: Seeds **both** the multi-layer Mistport drama/TRPG pack AND a native 1-click 1v1 Companion layer **`lin-wan-companion`（「林晚 · 深夜热可可」，`archetype: 'persona'`, `capabilities: {}`, 0 tools, pure natural Markdown chat, with natural-language `cue` associative memory triggers)**!
2. **New `/virtualism` RPC Endpoints (`@virtualism/shared/src/rpc.ts`)**:
   - `layers/list`: lists all available `PromptLayerDef`s (native + canonically lifted).
   - `layers/save` & `layers/delete`: saves/deletes user `PromptLayerDef`s (replacing raw overlay-only editing while keeping `overlays/*` backward-compatible).
   - `layers/previewStack`: given `entryLayerIds: readonly LayerId[]` (plus optional inline draft layer), runs `linearizeLayerIncludes` + `foldLayerStack` and returns the linearized layer list, folded composition, token estimates, active tool list (`[]` vs `['commit_turn_effects']` vs `['commit_turn_effects', 'resolve_mechanic']`), and full `provenance` lineage!
   - `triggers/probe`: given `entryLayerIds` (or `sessionId`), `queryText`, and optional `mockState`, executes `ctx.virtualismTriggers` live (including any active vector scorer plugins!) and returns step-by-step guard status, RRF scores, scorer attributions, and budget packing!
   - `sessions/createFromLayers`: starts a new narrative or companion session directly from any `entryLayerIds: readonly LayerId[]` (1 layer for instant 1v1 Companion chat, or $N$ stacked layers for custom compositions)!
   - Enriches `TurnCacheDiagnostic` (`diagnostics/turnCache`) with `triggerTelemetry` (`matchedBy`, `estimatedTokens`, `budgetUsedTokens`, `droppedByBudgetIds`) for Conversation Observability.

---

## 4. Dual Observability Frontend (`apps/web/src/**`)

1. **Prompt Observability — `CanvasPage` & `PromptLanesBoardWidget` (Three-Lane Layer Algebra Workbench)**:
   - Removes the `CacheDiagnosticsWidget` tab from `CanvasPage` (completing the strict separation of Prompt Observability vs. Conversation Observability).
   - Displays the **Ordered Layer Stack Composer** (select base persona/story layer, inspect auto-expanded `includes` layers from bottom to top, add/toggle/reorder extra layers on top, save tweaks as a top-of-stack `PromptLayerDef`).
   - Renders the **Three-Lane Algebraic Fold View**:
     - **Lane 0 (Static Prefix `sections` & `capabilities`)**: shows every folded section in `(order, id)` layout order with **Provenance Badges** (`originLayerId` -> `winningLayerId`, `replace` / `append` / `removed` count) and Tier 0 static macro gate checks.
     - **Lane 1 (Session Contract & Active Tools)**: shows active capabilities (`drama-xml` vs Natural Markdown, `0 tools` vs `commit_turn_effects` / `resolve_mechanic`, openings).
     - **Lane 2 (Ephemeral `triggers` & Homomorphic `state`)**: shows folded associative/predicate triggers, state fields (`public` vs `secret`), and an interactive **Live Trigger Probe** (`triggers/probe`) to test natural-language BM25/Vector recall and `guard` vetoes in real time!
2. **Conversation Observability — `ChatPage` Right Inspector & `LibraryPage` Layer Shelf**:
   - `StateInspectorWidget` (right sidebar of `ChatPage`) organizes **Conversation Observability** into clean tabs: **KV Cache & 轮次触发可观测性** (`CacheDiagnosticsWidget` with waterline bars, hit-rate KPIs, miss attribution, and per-turn trigger hit telemetry) and **世界状态** (gracefully showing a clean "Pure Conversation Mode (No State Tracking)" badge on 0-state Companion sessions while defaulting directly to the KV Cache & Trigger Observability view!).
   - `LibraryPage` surfaces standalone Companion / Persona layers and Composite Story layers with 1-click launch (`sessions/createFromLayers` / `sessions/createFromScenario`) and optional extra Layer Stack drawer.
