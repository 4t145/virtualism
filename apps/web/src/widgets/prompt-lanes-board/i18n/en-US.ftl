# Layer Studio localization (en-US)
lanes-board-no-layers = No prompt layers available yet. Click "New Layer" to create one or import a bundle from the Layer Shelf.
lanes-board-save-error = Action failed: { $message }

# Top Studio Header Bar
lanes-studio-focus-folded = Merged Overview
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
lanes-studio-identity-title = Pure Native Chat
lanes-studio-telemetry-layers =
    { $count ->
        [0] 0 active layers
        [one] 1 active layer
       *[other] { $count } active layers
    }
lanes-studio-telemetry-tokens = Prefix ~{ $tokens } tok
lanes-studio-telemetry-tools =
    { $count ->
        [0] 0 auto-mounted tools
        [one] 1 auto-mounted tool
       *[other] { $count } auto-mounted tools
    }
lanes-studio-new-layer-btn = New Layer
lanes-studio-compile-preview-btn = Compile Preview & Probe
lanes-studio-save-layer-btn = Save Layer
lanes-studio-save-recipe-btn = Save as Recipe…
lanes-studio-update-recipe-btn = Save as Recipe…
lanes-studio-opening-select-aria = Select opening scene for test run
lanes-studio-try-run-btn = Test Run Config
lanes-layer-saved-notice = Saved layer "{ $title }"

# Save Recipe Dialog
lanes-save-dialog-title-create = Save as Recipe
lanes-save-dialog-title-update = Save Recipe & Changes
lanes-save-dialog-desc = Persist the active layer stack and inline overrides as a reusable Recipe layer that can be played directly or stacked inside larger mixes.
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

# Left Column: Active Layer Stack & Available Layers Catalog
lanes-stack-clear-identity = Clear Stack
lanes-stack-start-session = Test Run Config
lanes-stack-start-identity = Test Pure Native Chat
lanes-stack-launching = Starting session…
lanes-stack-heading = Active Layer Stack ({ $count })
lanes-stack-lww-hint = Top layers override lower ones · Click any layer to edit
lanes-stack-folded-selector = Merged Overview
lanes-stack-folded-desc = View final merged content and cross-layer overrides
lanes-stack-identity-badge = 0 Layers
lanes-stack-identity-title = Pure Native Chat
lanes-stack-identity-desc = No extra layers — chat directly with the base model. Click "Add Layer" below to stack layers or "New Blank Layer" to create from scratch.
lanes-stack-add-layer-btn = Add Layer
lanes-stack-new-blank-btn = New Blank Layer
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
    .aria-label = Expand or collapse included layers for "{ $title }"
lanes-tree-cycle-badge = Cycle

lanes-dot-sections-title = System Prompts
lanes-dot-triggers-title = Triggered Lore & Rules
lanes-dot-state-title = World State
lanes-dot-capabilities-title = Features & Includes

lanes-catalog-heading = Available Layers
lanes-catalog-search-input =
    .placeholder = Search layers by title or ID…
    .aria-label = Search available layers
lanes-catalog-filter-all = All
lanes-catalog-filter-recipe = Recipes & Stories
lanes-catalog-filter-persona = Personas
lanes-catalog-filter-world-rules = Worlds & Rules
lanes-catalog-filter-tweak = Tweaks
lanes-catalog-add-btn = Stack
lanes-catalog-in-stack = Stacked
lanes-catalog-empty = No layers match this filter.
lanes-catalog-edit-aria =
    .aria-label = Edit layer "{ $title }"
    .title = Edit layer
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

# Center Column: Cross-Layer Overrides Bar & 4 Content Tabs
lanes-overrides-heading = Cross-Layer Overrides ({ $count })
lanes-overrides-clean = No conflicts across layers (no shared items overridden or suppressed)
lanes-overrides-category-sections = System Prompt
lanes-overrides-category-triggers = Trigger
lanes-overrides-category-state = World State
lanes-overrides-category-capabilities = Feature
lanes-overrides-cap-drama-xml = Drama XML
lanes-overrides-cap-mechanics = Mechanics
lanes-overrides-cap-a2ui = Interactive UI
lanes-overrides-cap-multi-actor = Multi-Actor
lanes-overrides-cap-cast = Cast
lanes-overrides-cap-openings = Openings
lanes-overrides-pill = { $category } · { $item }: { $origin } → { $winner } ({ $action })
lanes-overrides-pill-single = { $category } · { $item }: { $winner } ({ $action })
lanes-overrides-pill-aria =
    .aria-label = Edit { $category } "{ $item }" in layer "{ $winner }"
lanes-overrides-pill-draft-aria =
    .aria-label = View inline tweak for { $category } "{ $item }"
lanes-overrides-pill-jump-aria =
    .aria-label = Jump to { $category } tab to inspect changes for "{ $item }"
lanes-overrides-summary-added = added { $count }: { $paths }
lanes-overrides-summary-added-one = added { $paths }
lanes-overrides-summary-replaced = modified { $count }: { $paths }
lanes-overrides-summary-removed = removed { $count }: { $paths }
lanes-overrides-summary-mixed = { $parts }: { $paths }

lanes-prim-tab-sections = System Prompts
lanes-prim-tab-triggers = Triggered Lore & Rules
lanes-prim-tab-state = World State
lanes-prim-tab-capabilities = Features & Includes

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

# Single-Layer Editor Tab 1: System Prompts
lanes-editor-sections-hint = System prompt sections declared in this layer: replace, append, prepend, or suppress lower layers
lanes-editor-sections-empty = No system prompts added to this layer yet. Click above to add one.
lanes-editor-cutout-section-badge = Suppressed from lower layer
lanes-editor-mask-section-heading = Suppress Matching Lower-Layer Item
lanes-editor-mask-section-input =
    .placeholder = Enter lower-layer prompt ID to suppress…
    .aria-label = Section ID to suppress
lanes-editor-mask-btn = Suppress

# Single-Layer Editor Tab 2: Triggered Lore & Rules
lanes-editor-triggers-hint = Lore memories and rules injected on demand via keywords, semantic cues, or state conditions
lanes-editor-triggers-empty = No triggered lore or rules added to this layer yet. Click above to add one.
lanes-editor-trigger-channel-label = Trigger channel
lanes-editor-sticky-input =
    .placeholder = Sticky turns
    .aria-label = Sticky turns
lanes-editor-cooldown-input =
    .placeholder = Cooldown turns
    .aria-label = Cooldown turns
lanes-editor-cutout-trigger-badge = Suppressed from lower layer
lanes-editor-mask-trigger-heading = Suppress Matching Lower-Layer Item
lanes-editor-mask-trigger-input =
    .placeholder = Enter lower-layer trigger ID to suppress…
    .aria-label = Trigger ID to suppress

# Single-Layer Editor Tab 3: World State
lanes-state-section-title = World State
lanes-state-fields-count =
    { $count ->
        [one] 1 field
       *[other] { $count } fields
    }
lanes-state-zero-badge = Stateless · 0 State Tools
lanes-state-zero-desc = No state fields or initial values declared — runs as pure chat without <current_state> or commit_turn_effects.
lanes-state-emergent-active-badge = World State Active · Auto-Mounts commit_turn_effects
lanes-state-emergent-active-desc = World state fields or initial values detected — runtime automatically injects public <current_state> and auto-mounts commit_turn_effects.
lanes-state-visibility-public = Public
lanes-state-visibility-secret = Secret
lanes-state-kind-integer = Integer (integer)
lanes-state-kind-number = Number (number)
lanes-state-kind-string = String (string)
lanes-state-kind-boolean = Boolean (boolean)
lanes-state-kind-object = Nested Object (object)
lanes-state-kind-collection = Keyed Collection (collection)
lanes-editor-state-fields-heading = State Field Definitions
lanes-editor-state-add-field = Add State Field
lanes-editor-state-fields-empty = No state fields added to this layer yet.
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
lanes-editor-mask-state-heading = Suppress Matching Lower-Layer State Field
lanes-editor-initial-state-heading = Initial World State (JSON)
lanes-editor-initial-state-input =
    .aria-label = Initial world state JSON
lanes-editor-apply-json-btn = Validate & Apply JSON
lanes-editor-state-json-invalid = Please enter a valid JSON object (e.g. { "{ \"trust\": 20 }" }).
lanes-editor-state-json-applied = Initial state JSON applied to draft
lanes-folded-initial-state-toggle = Inspect Merged Initial World State JSON

# Single-Layer Editor Tab 4: Features & Includes
lanes-editor-includes-heading = Included Base Layers
lanes-editor-includes-hint = Include any non-cyclic layer (including recipes) as a lower base; this layer overrides matching items.
lanes-editor-includes-select-aria = Select base layer to include
lanes-editor-includes-add-btn = Add Include

lanes-cap-section-title = Built-in Features & Extensions
lanes-cap-tri-inherit = Inherit
lanes-cap-tri-enable = Enable
lanes-cap-tri-disable = Disable
lanes-cap-inherited-on = Inherited On

lanes-cap-drama-xml-label = Structured Drama XML (drama-xml)
lanes-cap-drama-xml-desc = Off uses natural Markdown replies; On activates <narration>/<speech> scene protocol
lanes-cap-mechanics-label = Narrative Mechanics & Dice (mechanics)
lanes-cap-mechanics-desc = Auto-mounts the resolve_mechanic tool for the model
lanes-cap-a2ui-label = Interactive UI Surfaces (a2ui)
lanes-cap-a2ui-desc = Auto-mounts the render_a2ui tool for declarative interactive surfaces
lanes-cap-multi-actor-label = Multi-Actor Room (multi-actor)
lanes-cap-multi-actor-desc = Runs isolated per-actor child sessions for group roleplay
lanes-cap-cast-label = Cast & Presentation (cast)
lanes-cap-cast-desc = Configures actors, avatars, accent hues, and optional player persona (0 extra tools)
lanes-cap-openings-label = Opening Branches (openings)
lanes-cap-openings-desc = Configures selectable opening scenes and state overrides (0 extra tools)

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

# Right Column: Live Compiled Preview & Trigger Probe
lanes-runtime-pane-heading = Live Compiled Preview
lanes-runtime-target-folded = Merged Overview
lanes-runtime-tab-lanes = Compiled Preview
lanes-runtime-tab-probe = Trigger Probe
lanes-runtime-lane0-title = Pinned System Prefix (KV Cache)
lanes-runtime-lane1-title = Output & Expression Mode
lanes-runtime-lane2-title = Dynamic Per-Turn Injection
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
lanes-compiled-heading = Compiled System Prefix
lanes-compiled-host-badge = Host Compiled
lanes-compiled-local-badge = Local Preview
lanes-compiled-copied = Copied
lanes-compiled-empty-title = Pure Native Chat (No Extra Layers)
lanes-compiled-empty-desc = No extra layers — chat directly with the base model.

# Provenance & Errors
lanes-prov-action-insert = added
lanes-prov-action-replace = replaced
lanes-prov-action-append = appended
lanes-prov-action-prepend = prepended
lanes-prov-action-patch = patched
lanes-prov-action-remove = suppressed
lanes-prov-tooltip = Origin: { $origin } → Active: { $winner } ({ $action }, { $steps } step(s))

lanes-fold-error = Layer stack error [{ $code }]: { $message }
lanes-gate-when-blocked = Blocked: "{ $blockId }" declares a dynamic condition ({ $when }) and cannot be placed in the pinned system prefix without invalidating the KV cache.
lanes-gate-macro-blocked = Blocked: "{ $blockId }" contains dynamic macro { $macro } and cannot be placed in the pinned system prefix without busting prefix cache hits every turn.

# Shared Section / Tool / Trigger Labels
lanes-tier0-heading = System Prompts
lanes-tier0-hint = Merged system prompt sections pinned across turns to maximize KV cache hits
lanes-tier0-section-count =
    { $count ->
        [one] 1 active section
       *[other] { $count } active sections
    }
lanes-prefix-tokens-badge = ~{ $tokens } tok
lanes-tier0-empty = No extra layers — chat directly with the base model (Pure Native Chat).
lanes-tier0-add-block = Add System Prompt
lanes-tier0-block-id =
    .placeholder = Section ID (e.g. persona:tone)
    .aria-label = System prompt ID
lanes-tier0-block-title =
    .placeholder = Optional title (e.g. Voice & Tone)
    .aria-label = System prompt title
lanes-tier0-block-content =
    .placeholder = Write static persona or world instructions (dynamic macros forbidden)…
    .aria-label = System prompt content
lanes-section-mode-label = Patch Mode
lanes-section-suppress =
    .aria-label = Suppress lower-layer item
    .title = Suppress matching lower-layer item
lanes-removed-sections-heading =
    { $count ->
        [one] 1 suppressed section
       *[other] { $count } suppressed sections
    }
lanes-action-restore = Restore

lanes-tools-heading = Auto-Mounted Tools
lanes-tools-zero-badge = 0 Tools (Pure Conversation)
lanes-tools-zero-desc = No world state, mechanics, or interactive UI enabled — zero tool schema overhead for natural chat.
lanes-openings-heading = Opening Scenes
lanes-openings-empty = No preset opening scenes — conversation starts immediately on the first user message.
lanes-actors-heading = Mounted Actors ({ $count })

lanes-tier2-hint = Lore memories and rules injected on demand via keywords, semantic cues, or state guards
lanes-tier2-when-badge = guard: { $when }
lanes-tier2-keywords-badge = keywords: { $keywords }
lanes-tier2-sticky-badge = sticky { $sticky }t
lanes-tier2-cooldown-badge = cooldown { $cooldown }t

lanes-triggers-section =
    { $count ->
        [one] 1 trigger
       *[other] { $count } triggers
    }
lanes-triggers-empty = No triggered lore or rules in this layer stack.
lanes-triggers-add = Add Trigger
lanes-trigger-channel-lore = Lore / Memory
lanes-trigger-channel-rule = Rule / Trait
lanes-trigger-cue-preview = Cue: { $cue }
lanes-trigger-suppress =
    .aria-label = Suppress lower-layer item
    .title = Suppress matching lower-layer item
lanes-removed-triggers-heading =
    { $count ->
        [one] 1 suppressed trigger
       *[other] { $count } suppressed triggers
    }
lanes-trigger-id-input =
    .placeholder = Trigger ID (e.g. mem-rain-bus)
    .aria-label = Trigger ID
lanes-trigger-anchors-input =
    .placeholder = Exact keywords (comma-separated, optional)
    .aria-label = Trigger anchors
lanes-trigger-cue-input =
    .placeholder = Natural-language semantic/BM25 cue
    .aria-label = Trigger semantic cue
lanes-trigger-guard-input =
    .placeholder = Optional state condition (e.g. state.trust >= 50)
    .aria-label = Trigger guard predicate
lanes-trigger-content-input =
    .placeholder = Memory, lore, or rule injected into the turn when triggered…
    .aria-label = Trigger content

lanes-probe-title = Trigger Probe Lab
lanes-probe-subtitle = Enter mock player input and optional world state to test condition guards, retrieval scores, and dynamic injection budgets.
lanes-probe-candidate-count =
    { $count ->
        [one] 1 candidate
       *[other] { $count } candidates
    }
lanes-probe-query-input =
    .placeholder = Type a test message to probe keywords, BM25, and conditions…
    .aria-label = Trigger probe test message
lanes-probe-mock-state-toggle = Mock World State JSON (test state conditions)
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
lanes-probe-pinned = Keyword Pinned

# On-Demand Layer Picker & Compile Preview Dialogs
lanes-picker-dialog-title = Add Available Layer
lanes-picker-dialog-desc = Pick any available layer (including saved recipes) to add onto the active stack, or open it for in-place editing.
lanes-picker-add-to-stack-btn = Add to Stack
lanes-picker-edit-in-place-btn = Edit Layer
lanes-picker-cycle-blocked = Cycle Blocked
lanes-picker-playable-badge = Playable

lanes-compile-dialog-title = Compile Preview & Trigger Probe
lanes-compile-dialog-desc = Inspect the compiled Tier 0 system prefix, auto-mounted tools, and public world state, or run live trigger probe tests.

# Structural Tree & Text Git-Style Diff Views
lanes-diff-filter-all = Show All Nodes
lanes-diff-filter-changes = Changes Only
lanes-diff-expand-all = Expand All
lanes-diff-collapse-all = Collapse All
lanes-diff-status-added = + Added Subtree
lanes-diff-status-replaced = ~ Modified
lanes-diff-status-removed = - Deleted Subtree
lanes-diff-branch-added = +{ $count } added
lanes-diff-branch-replaced = ~{ $count } modified
lanes-diff-branch-removed = -{ $count } deleted
lanes-diff-no-changes = No cross-layer diff
lanes-diff-filter-empty = No changed nodes match this filter. Switch to "Show All Nodes" to inspect the full tree.
lanes-diff-empty-tree = No structured nodes to display.
lanes-diff-removed-by = Deleted by { $remover } (from { $origin })
lanes-diff-removed-by-only = Deleted by { $remover }
lanes-diff-schema-only = Schema field only (no initial value yet)
lanes-diff-object-summary =
    { $count ->
        [one] 1 key
       *[other] { $count } keys
    }
lanes-diff-toggle-node-aria =
    .aria-label = Expand or collapse node "{ $path }"
lanes-diff-single-layer-state-heading = Layer State Tree Diff Preview (vs Lower Base)
lanes-diff-single-layer-cap-heading = Layer Feature Config Diff Preview (vs Lower Base)
lanes-diff-cap-disabled-notice = Disabled by { $remover } (previously from { $origin })
lanes-diff-cap-removed-heading = Disabled by Higher Layers ({ $count })
lanes-diff-toggle-text-diff = Cross-Layer Diff ({ $origin } → { $winner })
lanes-diff-old-from = Previous (from { $layer })
lanes-diff-new-from = Updated (from { $layer })
lanes-diff-appended-from = Appended (from { $layer })
lanes-diff-prepended-from = Prepended (from { $layer })
lanes-diff-deleted-card-badge = Deleted
lanes-diff-deleted-by = Deleted by { $remover } · originally from { $origin }
lanes-diff-field-title = Title
lanes-diff-field-order = Order
lanes-diff-field-actor = Actor
lanes-diff-field-channel = Channel
lanes-diff-field-guard = Guard
lanes-diff-field-anchors = Anchors
lanes-diff-field-cue = Cue
lanes-diff-field-lifecycle = Lifecycle
lanes-diff-field-empty = (none)

# Expandable Prompt Body
lanes-prompt-expand-full =
    { $lines ->
        [one] Expand full text (1 line)
       *[other] Expand full text ({ $lines } lines)
    }
lanes-prompt-collapse-full = Collapse
lanes-prompt-view-markdown = Render Markdown
lanes-prompt-view-plain = Plain Text

# Dedicated Pop-Up Section & Trigger Edit Modal Dialogs
lanes-section-dialog-title-new = New System Prompt
lanes-section-dialog-title-edit = Edit System Prompt
lanes-section-dialog-title-override = Override System Prompt (Stack Top)
lanes-section-dialog-desc-layer = Configure metadata and static prompt text for this layer's Tier 0 system prefix.
lanes-section-dialog-desc-override = Apply a stack-top override patch for this prompt section without modifying lower base layers.
lanes-trigger-dialog-title-new = New Triggered Lore / Rule
lanes-trigger-dialog-title-edit = Edit Triggered Lore / Rule
lanes-trigger-dialog-title-override = Override Triggered Lore / Rule (Stack Top)
lanes-trigger-dialog-desc-layer = Configure activation conditions, keywords, semantic cue, and dynamic injection content.
lanes-trigger-dialog-desc-override = Apply a stack-top override patch for this trigger without modifying lower base layers.
lanes-edit-dialog-tab-write = Write
lanes-edit-dialog-tab-preview = Markdown Preview
lanes-edit-dialog-tab-diff = Diff vs Lower Layer
lanes-edit-dialog-preview-empty = Nothing to preview yet — write prompt text in the Write tab.
lanes-edit-dialog-diff-no-base = No lower-layer baseline to compare yet — showing new content.
lanes-edit-dialog-diff-unchanged = No text changes compared to lower layer.
lanes-edit-dialog-diff-base-label = Lower Layer
lanes-edit-dialog-diff-draft-label = Current Draft
lanes-edit-dialog-field-id = Section ID
lanes-edit-dialog-field-title = Title
lanes-edit-dialog-field-order = Order
lanes-edit-dialog-field-mode = Layer Mode
lanes-edit-dialog-field-actor = Actor Scope
lanes-edit-dialog-field-trigger-id = Trigger ID
lanes-edit-dialog-field-channel = Type
lanes-edit-dialog-field-anchors = Exact Anchor Keywords
lanes-edit-dialog-field-guard = Guard Condition (guard)
lanes-edit-dialog-field-cue = Semantic Cue (cue)
lanes-edit-dialog-field-sticky = Sticky Turns
lanes-edit-dialog-field-cooldown = Cooldown Turns
lanes-edit-dialog-shortcut-hint = Ctrl/⌘ + Enter to save

# Drag-and-Drop Stack Reordering
lanes-stack-drag-handle =
    .aria-label = Drag to reorder layer "{ $title }"
    .title = Drag to reorder layer precedence
