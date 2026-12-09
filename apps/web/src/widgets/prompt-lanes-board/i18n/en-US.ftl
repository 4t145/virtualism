# Geometric Layer Studio localization (en-US)
lanes-board-no-layers = No prompt layers available yet. Click "New Layer" to author one or import a bundle from the Layer Shelf.
lanes-board-save-error = Action failed: { $message }

# Top Studio Header Bar
lanes-studio-focus-folded = ∑ Folded Stack View
lanes-studio-focus-single-layer = Editing Layer: { $title }
lanes-studio-focus-new-layer = Editing Layer: New Layer
lanes-studio-editing-recipe = Editing Recipe: { $title }
lanes-studio-unsaved-badge = Unsaved edits
lanes-studio-saved-badge = Saved
lanes-studio-detach-recipe = New Mix
lanes-studio-detach-recipe-aria =
    .aria-label = Detach from current recipe while keeping the active stack
    .title = Detach from current recipe and keep stack as a new mix
lanes-studio-draft-title = Custom Layer Mix
lanes-studio-draft-modified = Unsaved inline tweaks
lanes-studio-identity-title = Id · 0-Layer Baseline
lanes-studio-telemetry-layers =
    { $count ->
        [0] 0 active layers
        [one] 1 active layer
       *[other] { $count } active layers
    }
lanes-studio-telemetry-tokens = Prefix ~{ $tokens } tok
lanes-studio-telemetry-tools =
    { $count ->
        [0] 0 tools
        [one] 1 tool
       *[other] { $count } tools
    }
lanes-studio-new-layer-btn = New Layer
lanes-studio-save-layer-btn = Save Layer
lanes-studio-save-recipe-btn = Save as Recipe…
lanes-studio-update-recipe-btn = Save as Recipe…
lanes-studio-opening-select-aria = Select opening scene for test run
lanes-studio-try-run-btn = Test Run Config
lanes-layer-saved-notice = Saved layer "{ $title }"

# Save Recipe Dialog
lanes-save-dialog-title-create = Save as Recipe
lanes-save-dialog-title-update = Save Recipe & Changes
lanes-save-dialog-desc = Persist the active layer stack and inline overrides as a reusable Recipe layer that can be played directly or stacked inside larger compositions.
lanes-save-mode-label = Save Mode
lanes-save-mode-update = Update Current Recipe
lanes-save-mode-update-desc = Overwrite "{ $title }" in place and sync to the Layer Shelf
lanes-save-mode-create = Save as New Recipe
lanes-save-mode-create-fresh = Save as New Recipe
lanes-save-mode-create-desc = Bundle the active layer stack order and inline overrides as a Recipe
lanes-save-mode-tweak = Save Changes as Tweak Only
lanes-save-mode-tweak-desc = Save only top-layer inline tweaks without included layers
lanes-save-field-title-label = Recipe Name
lanes-save-field-title-tweak-label = Tweak Name
lanes-save-field-title-input =
    .placeholder = e.g. Rainy Cafe Mix
    .aria-label = Recipe or tweak name
lanes-save-field-summary-label = Summary (optional)
lanes-save-field-summary-input =
    .placeholder = Short note describing this recipe's tone or scenario…
    .aria-label = Recipe summary
lanes-save-advanced-id-toggle = Advanced: Custom Layer ID (auto: { $previewId })
lanes-save-field-id-locked = Recipe ID: { $id }
lanes-save-field-id-input =
    .placeholder = Leave blank to auto-generate ({ $previewId })
    .aria-label = Custom layer ID
lanes-save-field-id-hint = Lowercase ASCII letters, digits, dots, hyphens, and underscores; non-ASCII titles auto-derive a deterministic slug.
lanes-save-payload-recipe-summary =
    Includes { $layers ->
        [one] 1 stacked layer
       *[other] { $layers } stacked layers
    } · { $overrides ->
        [one] 1 inline override
       *[other] { $overrides } inline overrides
    }
lanes-save-payload-tweak-summary =
    Saves { $overrides ->
        [one] 1 inline override
       *[other] { $overrides } inline overrides
    } only (no includes)
lanes-save-submit-update = Update Current Recipe
lanes-save-submit-create = Save Recipe
lanes-save-submit-tweak = Save Tweak Layer
lanes-save-submitting = Saving…
lanes-recipe-saved-notice = Saved recipe "{ $title }"
lanes-recipe-updated-notice = Updated recipe "{ $title }"
lanes-recipe-deleted-notice = Deleted layer "{ $title }"
lanes-tweak-saved = Saved tweak "{ $title }" and pushed it onto the stack top

# Left Column (Z Axis): Stack Tree & Algebraically Closed Catalog
lanes-stack-clear-identity = Reset to Id
lanes-stack-start-session = Test Run Config
lanes-stack-start-identity = Test Run Identity (0 Layers)
lanes-stack-launching = Starting session…
lanes-stack-heading =
    { $count ->
        [0] Z-Axis Film Stack (0 layers)
        [one] Z-Axis Film Stack (1 layer)
       *[other] Z-Axis Film Stack ({ $count } layers)
    }
lanes-stack-lww-hint = Top wins · Click any layer to edit in-place
lanes-stack-folded-selector = Folded Output Projection
lanes-stack-folded-desc = Inspect 2D film matrix and merged 4-primitive output
lanes-stack-identity-badge = Id
lanes-stack-identity-title = Monoid Identity Element (0-Layer Baseline)
lanes-stack-identity-desc = 0 sections · 0 triggers · 0 state · 0 tools. Stack layers from the catalog below or click New Layer to author from scratch.
lanes-stack-draft-label = Top Inline Tweaks
lanes-stack-draft-unsaved-tag = Unsaved
lanes-stack-draft-recipe-tag = Recipe inline
lanes-stack-top-wins = Top · Wins
lanes-stack-reset-draft = Discard
lanes-stack-move-higher =
    .aria-label = Raise stack precedence (move higher)
    .title = Move higher (overrides lower layers)
lanes-stack-move-lower =
    .aria-label = Lower stack precedence (move lower)
    .title = Move lower
lanes-stack-remove-layer =
    .aria-label = Remove layer from stack
lanes-tree-toggle-aria =
    .aria-label = Expand or collapse dependencies for "{ $title }"
lanes-tree-cycle-badge = Cycle

lanes-dot-sections-title = Static Sections
lanes-dot-triggers-title = Ephemeral Triggers
lanes-dot-state-title = State Contract
lanes-dot-capabilities-title = Capabilities

lanes-catalog-heading = All-Layers Catalog
lanes-catalog-search-input =
    .placeholder = Search layers by title or ID…
    .aria-label = Search layer catalog
lanes-catalog-filter-all = All
lanes-catalog-filter-recipe = Recipes & Stories
lanes-catalog-filter-persona = Personas
lanes-catalog-filter-world-rules = Worlds & Rules
lanes-catalog-filter-tweak = Tweaks
lanes-catalog-add-btn = Stack
lanes-catalog-in-stack = Stacked
lanes-catalog-empty = No layers match this filter.
lanes-catalog-edit-aria =
    .aria-label = Edit layer "{ $title }" in place
    .title = Edit layer in place
lanes-recipes-deps-badge =
    { $count ->
        [one] 1 dep
       *[other] { $count } deps
    }
lanes-recipes-delete-aria =
    .aria-label = Delete layer "{ $title }"

lanes-archetype-persona = Persona
lanes-archetype-lore = Lore
lanes-archetype-rules = Rules
lanes-archetype-preset = Preset
lanes-archetype-story = Story
lanes-archetype-tweak = Tweak
lanes-archetype-recipe = Recipe

# Center Column (X Axis): 2D Geometric Film Matrix & 4 Homomorphic Primitive Tabs
lanes-matrix-heading = Z × X Geometric Film Matrix
lanes-matrix-legend = ● opaque · ◐ blend · ✕ cutout · · transparent
lanes-matrix-col-layer = Film Sheet (Top → Base)
lanes-matrix-col-sections = 1. Sections
lanes-matrix-col-triggers = 2. Triggers
lanes-matrix-col-state = 3. State
lanes-matrix-col-capabilities = 4. Capabilities
lanes-matrix-cell-aria =
    .aria-label = Edit { $primitive } on layer "{ $layer }"

lanes-prim-tab-sections = 1. Sections
lanes-prim-tab-triggers = 2. Triggers
lanes-prim-tab-state = 3. State
lanes-prim-tab-capabilities = 4. Includes & Caps

# Single-Layer Editor Metadata & Controls
lanes-editor-meta-heading-new = New Layer Metadata
lanes-editor-meta-heading-edit = Layer Metadata
lanes-editor-save-btn = Save Layer
lanes-editor-reset-btn = Reset Unsaved Changes
lanes-editor-title-label = Layer Title
lanes-editor-title-input =
    .placeholder = Enter layer title (slug ID derives automatically)…
    .aria-label = Layer title
lanes-editor-id-label = Layer ID
lanes-editor-id-input =
    .aria-label = Layer slug ID
lanes-editor-version-label = Version
lanes-editor-version-input =
    .aria-label = Layer version
lanes-editor-archetype-label = Archetype
lanes-editor-playable-label = Standalone Playable Experience
lanes-editor-playable-desc = Shows in the Playable Experiences shelf with a direct Start Experience button
lanes-editor-summary-input =
    .placeholder = Short summary describing this layer's role or tone (optional)…
    .aria-label = Layer summary
lanes-editor-invalid-layer-id = Layer ID must be 1–64 lowercase ASCII characters starting with a letter or digit (a-z, 0-9, ., _, -).
lanes-editor-invalid-actor-id = Character ID must be a lowercase slug (e.g. elena).
lanes-editor-order-input =
    .placeholder = Order (default 500)
    .aria-label = Sort order
lanes-editor-actor-input =
    .placeholder = Optional actor scope ID
    .aria-label = Actor scope ID

# Single-Layer Editor Tab 1: Sections
lanes-editor-sections-hint = Static prefix sections (t = 0) declared on this sheet: replace, append, prepend, or null cutout
lanes-editor-sections-empty = This sheet is transparent (·) on the Sections plane. Click above to add a section.
lanes-editor-cutout-section-badge = Cutout mask (null)
lanes-editor-mask-section-heading = Cutout Inherited Section (write null mask)
lanes-editor-mask-section-input =
    .placeholder = Enter inherited section ID to mask…
    .aria-label = Section ID to mask
lanes-editor-mask-btn = Write ✕ Mask

# Single-Layer Editor Tab 2: Triggers
lanes-editor-triggers-hint = Ephemeral triggers (t = k) declared on this sheet: guard predicates, anchors, semantic cues, and lifecycle
lanes-editor-triggers-empty = This sheet is transparent (·) on the Triggers plane. Click above to add a trigger.
lanes-editor-trigger-channel-label = Trigger channel
lanes-editor-sticky-input =
    .placeholder = Sticky turns
    .aria-label = Sticky turns
lanes-editor-cooldown-input =
    .placeholder = Cooldown turns
    .aria-label = Cooldown turns
lanes-editor-cutout-trigger-badge = Cutout mask (null)
lanes-editor-mask-trigger-heading = Cutout Inherited Trigger (write null mask)
lanes-editor-mask-trigger-input =
    .placeholder = Enter inherited trigger ID to mask…
    .aria-label = Trigger ID to mask

# Single-Layer Editor Tab 3: State Contract
lanes-state-section-title = Homomorphic State Contract
lanes-state-fields-count =
    { $count ->
        [one] 1 field
       *[other] { $count } fields
    }
lanes-state-zero-badge = Zero-State · 0 State Tools
lanes-state-zero-desc = No state fields or initial values declared — runs in zero-state mode without <current_state> or commit_turn_effects.
lanes-state-emergent-active-badge = Active State Contract · Enables <current_state> & commit_turn_effects
lanes-state-emergent-active-desc = Non-empty state contract detected — runtime automatically injects public <current_state> and exposes commit_turn_effects.
lanes-state-visibility-public = Public
lanes-state-visibility-secret = Secret
lanes-state-kind-integer = Integer (integer)
lanes-state-kind-number = Number (number)
lanes-state-kind-string = String (string)
lanes-state-kind-boolean = Boolean (boolean)
lanes-state-kind-object = Nested Object (object)
lanes-state-kind-collection = Keyed Collection (collection)
lanes-editor-state-fields-heading = State Field Schema Patches (fieldsPatch)
lanes-editor-state-add-field = Add State Field
lanes-editor-state-fields-empty = No state field schemas declared on this sheet yet.
lanes-editor-state-key-input =
    .placeholder = Field key (e.g. hp, trust, inventory)
    .aria-label = State field key
lanes-editor-state-kind-label = Field kind
lanes-editor-state-visibility-label = Field visibility
lanes-editor-state-min-input =
    .placeholder = Min value (optional)
    .aria-label = Minimum value
lanes-editor-state-max-input =
    .placeholder = Max value (optional)
    .aria-label = Maximum value
lanes-editor-state-desc-input =
    .placeholder = Field description for the model…
    .aria-label = State field description
lanes-editor-state-object-props-hint = Edit nested properties JSON (map of field key to valid StateFieldSchema):
lanes-editor-state-collection-items-hint = Edit collection itemFields JSON (map of field key to valid StateFieldSchema):
lanes-editor-state-nested-input =
    .aria-label = Nested state schema JSON
lanes-editor-state-nested-invalid = Nested schema must be a valid JSON map of StateFieldSchema objects.
lanes-editor-mask-state-heading = Cutout Inherited State Field (write null)
lanes-editor-initial-state-heading = Initial World State Merge Patch (initialStateMerge JSON)
lanes-editor-initial-state-input =
    .aria-label = Initial world state JSON
lanes-editor-apply-json-btn = Validate & Apply JSON
lanes-editor-state-json-invalid = Please enter a valid JSON object (e.g. { "{ \"trust\": 20 }" }).
lanes-editor-state-json-applied = Initial state JSON applied to draft
lanes-folded-initial-state-toggle = Inspect Folded Initial World State JSON

# Single-Layer Editor Tab 4: Includes & Capabilities + Dynamic Extension Panels
lanes-editor-includes-heading = Dependencies (includes DAG)
lanes-editor-includes-hint = Include any non-cyclic catalog layer (including recipes) as a lower base dependency.
lanes-editor-includes-select-aria = Select layer dependency to include
lanes-editor-includes-add-btn = Add Dependency

lanes-cap-section-title = 6 Built-in Capabilities & Dynamic Extension Panels
lanes-cap-tri-inherit = Inherit ·
lanes-cap-tri-enable = Enable ●
lanes-cap-tri-disable = Disable ✕
lanes-cap-inherited-on = Inherited On

lanes-cap-drama-xml-label = Structured Drama XML (drama-xml)
lanes-cap-drama-xml-desc = Off uses natural Markdown replies; On activates <narration>/<speech> scene protocol
lanes-cap-mechanics-label = Narrative Mechanics & Dice (mechanics)
lanes-cap-mechanics-desc = Exposes the resolve_mechanic tool to the model
lanes-cap-a2ui-label = Generative UI Surfaces (a2ui)
lanes-cap-a2ui-desc = Exposes the render_a2ui tool for declarative interactive surfaces
lanes-cap-multi-actor-label = Multi-Actor Room (multi-actor)
lanes-cap-multi-actor-desc = Runs isolated per-actor child sessions for group roleplay
lanes-cap-cast-label = Cast & Presentation (cast)
lanes-cap-cast-desc = Configures actors, avatars, accent hues, and optional player persona (0 LLM tools)
lanes-cap-openings-label = Opening Branches (openings)
lanes-cap-openings-desc = Configures selectable opening scenes and state overrides (0 LLM tools)

lanes-multi-actor-max-label = Max actors responding per turn (maxActorsPerTurn)

lanes-cast-panel-heading = Cast Actors & Player Persona
lanes-cast-add-actor-btn = Add Actor
lanes-cast-actors-empty = No actors configured yet. Click "Add Actor" to define cast profiles.
lanes-cast-actor-id-input =
    .placeholder = Actor ID (e.g. aria)
    .aria-label = Actor character ID
lanes-cast-actor-name-input =
    .placeholder = Display name (e.g. Aria)
    .aria-label = Actor display name
lanes-cast-actor-aliases-input =
    .placeholder = Aliases (comma-separated, optional)
    .aria-label = Actor aliases
lanes-cast-actor-hue-input =
    .placeholder = Accent hue 0–360
    .aria-label = Actor accent hue
lanes-cast-actor-avatar-input =
    .placeholder = Optional avatar URI (cas://sha256/...)
    .aria-label = Actor avatar CAS URI
lanes-cast-invalid-avatar = Avatar URI must match cas://sha256/<64 lowercase hex>.
lanes-cast-hue-badge = Hue { $hue }°
lanes-cast-player-persona-heading = Player Persona (optional)
lanes-cast-player-name-input =
    .placeholder = Player display name (e.g. Investigator)
    .aria-label = Player persona name
lanes-cast-player-desc-input =
    .placeholder = Player role description (optional)
    .aria-label = Player persona description

lanes-openings-panel-heading = Opening Branches Editor
lanes-openings-add-btn = Add Opening Branch
lanes-openings-id-input =
    .placeholder = Opening ID (e.g. opening-rain)
    .aria-label = Opening branch ID
lanes-openings-title-input =
    .placeholder = Opening title (e.g. Rainy Arrival)
    .aria-label = Opening branch title
lanes-openings-segments-heading = Opening Segments (Narration / Speech)
lanes-openings-add-segment = Add Segment
lanes-openings-segment-kind-label = Segment kind
lanes-openings-segment-narration = Narration / Prose
lanes-openings-segment-speech = Character Speech
lanes-openings-segment-char-input =
    .placeholder = Character ID
    .aria-label = Speech character ID
lanes-openings-segment-emotion-input =
    .placeholder = Emotion
    .aria-label = Speech emotion
lanes-openings-segment-text-input =
    .placeholder = Write narration or dialogue Markdown…
    .aria-label = Opening segment text
lanes-openings-overrides-input =
    .placeholder = Optional stateOverrides JSON
    .aria-label = Opening stateOverrides JSON
lanes-openings-speech-char-required = Speech segments require a character ID.

# Right Column (T Axis): Runtime 3-Lane Projection & Trigger Probe Lab
lanes-runtime-pane-heading = T-Axis Runtime Projection
lanes-runtime-target-folded = ∑ Active Stack
lanes-runtime-tab-lanes = Runtime Lanes & Tier 0
lanes-runtime-tab-probe = Trigger Probe
lanes-runtime-lane0-title = Lane 0 · Pinned Tier 0 Prefix
lanes-runtime-lane1-title = Lane 1 · History & Expression
lanes-runtime-lane2-title = Lane 2 · Ephemeral Tail & Public State
lanes-runtime-expr-markdown = Natural Markdown
lanes-runtime-expr-drama = Drama XML
lanes-runtime-multi-actor-badge = Multi-Actor · max { $max }/turn
lanes-runtime-openings-badge =
    { $count ->
        [one] 1 opening
       *[other] { $count } openings
    }
lanes-runtime-public-state-toggle = Public <current_state> Preview (secrets stripped)

# Compiled Preview & Probe
lanes-compiled-heading = Compiled Tier 0 Static Prefix
lanes-compiled-host-badge = Host Compiled
lanes-compiled-local-badge = Local Preview
lanes-compiled-copied = Copied
lanes-compiled-empty-title = Empty Static Prefix (0-Layer Identity Mode)
lanes-compiled-empty-desc = No system prompt is injected — the model responds in pure native chat mode.

# Provenance & Errors
lanes-prov-action-insert = insert
lanes-prov-action-replace = replace
lanes-prov-action-append = append
lanes-prov-action-prepend = prepend
lanes-prov-action-patch = patch
lanes-prov-action-remove = remove
lanes-prov-tooltip = Origin: { $origin } → Winner: { $winner } ({ $action }, { $steps } step(s))

lanes-fold-error = Layer stack linearization error [{ $code }]: { $message }
lanes-gate-when-blocked = Blocked: Block "{ $blockId }" declares a dynamic predicate ({ $when }) and cannot enter Tier 0 without invalidating the Prefix KV Cache.
lanes-gate-macro-blocked = Blocked: Block "{ $blockId }" contains dynamic macro { $macro } and cannot enter Tier 0 without busting prefix cache hits on every turn.

# Lane 0 / Lane 1 / Lane 2 shared labels
lanes-tier0-heading = Tier 0 · Static Prefix Sections
lanes-tier0-hint = Folded static prefix blocks sorted by (order, id) with full provenance lineage
lanes-tier0-section-count =
    { $count ->
        [one] 1 active section
       *[other] { $count } active sections
    }
lanes-prefix-tokens-badge = ~{ $tokens } tok
lanes-tier0-empty = No static prefix sections in this stack (Identity Layer: pure native model chat).
lanes-tier0-add-block = Add Static Section
lanes-tier0-block-id =
    .placeholder = Section ID (e.g. persona:tone)
    .aria-label = Static section ID
lanes-tier0-block-title =
    .placeholder = Optional title (e.g. Voice & Tone)
    .aria-label = Static section title
lanes-tier0-block-content =
    .placeholder = Write static axioms or persona prose (dynamic macros forbidden)…
    .aria-label = Static section content
lanes-section-mode-label = Patch Mode
lanes-section-suppress =
    .aria-label = Suppress section in top layer
    .title = Suppress section (write null)
lanes-removed-sections-heading =
    { $count ->
        [one] 1 suppressed section
       *[other] { $count } suppressed sections
    }
lanes-action-restore = Restore

lanes-tools-heading = Emergent Tool Contract
lanes-tools-zero-badge = 0 Tools (Pure Conversation)
lanes-tools-zero-desc = No state fields, mechanics, or A2UI enabled — zero tool schema overhead for natural chat.
lanes-openings-heading = Folded Openings
lanes-openings-empty = No preset opening scenes — conversation starts immediately on the first user message.
lanes-actors-heading = Mounted Actors ({ $count })

lanes-tier2-hint = Hybrid anchor + BM25 + vector triggers and homomorphic world state contract
lanes-tier2-when-badge = guard: { $when }
lanes-tier2-keywords-badge = anchors: { $keywords }
lanes-tier2-sticky-badge = sticky { $sticky }t
lanes-tier2-cooldown-badge = cooldown { $cooldown }t

lanes-triggers-section =
    { $count ->
        [one] 1 trigger
       *[other] { $count } triggers
    }
lanes-triggers-empty = No ephemeral triggers in this layer stack.
lanes-triggers-add = Add Trigger
lanes-trigger-channel-lore = Lore / Memory
lanes-trigger-channel-rule = Rule / Trait
lanes-trigger-cue-preview = Cue: { $cue }
lanes-trigger-suppress =
    .aria-label = Suppress trigger in top layer
    .title = Suppress trigger (write null)
lanes-removed-triggers-heading =
    { $count ->
        [one] 1 suppressed trigger
       *[other] { $count } suppressed triggers
    }
lanes-trigger-id-input =
    .placeholder = Trigger ID (e.g. mem-rain-bus)
    .aria-label = Trigger ID
lanes-trigger-anchors-input =
    .placeholder = Exact anchor keywords (comma-separated, optional)
    .aria-label = Trigger anchors
lanes-trigger-cue-input =
    .placeholder = Natural-language semantic/BM25 cue
    .aria-label = Trigger semantic cue
lanes-trigger-guard-input =
    .placeholder = Optional hard guard predicate (e.g. state.trust >= 50)
    .aria-label = Trigger guard predicate
lanes-trigger-content-input =
    .placeholder = Memory, lore, or rule injected into the ephemeral tail when triggered…
    .aria-label = Trigger content

lanes-probe-title = Trigger Probe Lab
lanes-probe-subtitle = Enter mock player input and optional world state to test guard predicates, hybrid retrieval scores, and tail token budgets.
lanes-probe-candidate-count =
    { $count ->
        [one] 1 candidate
       *[other] { $count } candidates
    }
lanes-probe-query-input =
    .placeholder = Type a test message to probe anchors, BM25, and guards…
    .aria-label = Trigger probe test message
lanes-probe-mock-state-toggle = Mock World State JSON (test guard predicates)
lanes-probe-mock-state-input =
    .aria-label = Mock world state JSON
lanes-probe-run-btn = Run Trigger Probe
lanes-probe-running = Probing…
lanes-probe-invalid-state = Mock world state must be a valid JSON object.
lanes-probe-scorers-label = Active Scorers:
lanes-probe-budget = Tail Budget { $used } / { $limit } tok
lanes-probe-empty-results = No trigger candidates evaluated.
lanes-probe-status-selected = Selected
lanes-probe-status-vetoed = Guard Vetoed
lanes-probe-status-cooldown = Cooldown
lanes-probe-status-budget-dropped = Dropped (Budget)
lanes-probe-status-skipped = Below Threshold
lanes-probe-score-tokens = RRF { $score } · ~{ $tokens } tok
lanes-probe-pinned = Anchor Pinned
