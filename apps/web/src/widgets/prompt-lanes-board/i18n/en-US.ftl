# Layer Studio localization (en-US)
lanes-board-no-layers = No saved layers yet. Author directly here or import a bundle from the Layer Shelf.
lanes-board-save-error = Action failed: { $message }

# Top Document Bar
lanes-studio-untitled-layer = Untitled Layer
lanes-studio-doc-title = ★ { $title }
lanes-studio-badge-vrecipe = Playable Recipe (vrecipe)
lanes-studio-badge-vlayer = Modular Layer (vlayer)
lanes-studio-status-draft = Unsaved Draft
lanes-studio-status-unsaved = Unsaved
lanes-studio-unsaved-badge = Unsaved Edits
lanes-studio-saved-badge = Saved
lanes-studio-toggle-explorer =
    .aria-label = Toggle left resource explorer
    .title = Explorer
lanes-studio-toggle-stack = Layer Stack
    .aria-label = Toggle left layer stack panel
    .title = Layer Stack
lanes-studio-agent-toggle = AI Copilot
    .aria-label = Toggle right AI Copilot sidebar
    .title = AI Copilot
lanes-studio-bottom-bar-aria = Studio bottom bar
lanes-studio-bottom-compile-summary =
    { $layers ->
        [one] 1 layer · ~{ $tokens } tok
       *[other] { $layers } layers · ~{ $tokens } tok
    }
lanes-studio-kind-short-vlayer = Module
lanes-studio-kind-short-vrecipe = Recipe
lanes-studio-doc-props-btn = Properties
lanes-doc-props-title-project = Project Properties
lanes-doc-props-title-module = Module Properties
lanes-doc-props-title-local = Local Layer Properties
lanes-doc-props-desc-root = Configure identifier, version, folder path, #tags, and summary for "{ $title }".
lanes-doc-props-desc-local = Configure version, #tags, and summary for project-local layer "{ $title }".
lanes-studio-new-doc-btn = New Blank
lanes-studio-open-doc-btn = Open Layer…
lanes-studio-identity-title = Pure Native Chat
lanes-studio-telemetry-layers =
    { $count ->
        [one] 1 layer
       *[other] { $count } layers
    }
lanes-studio-telemetry-tokens = ~{ $tokens } tok
lanes-studio-telemetry-tools =
    { $count ->
        [0] 0 tools
        [one] 1 tool
       *[other] { $count } tools
    }
lanes-studio-compile-preview-btn = Compile Preview
lanes-studio-frontend-preview-btn = UI Preview
lanes-studio-ai-agent-btn = AI Copilot
lanes-studio-save-btn = Save
lanes-studio-save-copy-btn = Save As Copy…
lanes-studio-opening-select-aria = Select opening scene for test play
lanes-studio-try-run-btn = Test Play
lanes-layer-saved-notice = Saved "{ $title }"
lanes-layer-saved-copy-notice = Saved copy as "{ $title }"
lanes-recipe-deleted-notice = Deleted layer "{ $title }"

# Unified Work Save Dialog
lanes-work-save-title-new = Save Work
lanes-work-save-title-copy = Save As Copy
lanes-work-save-desc-new = Name this work and save it to your Layer Shelf so you can play it directly or reuse it as a base layer.
lanes-work-save-desc-copy = Save an independent copy of the current base stack and ★ Self Layer without modifying the original layer.
lanes-work-save-field-title-label = Work Title
lanes-work-save-field-title-input =
    .placeholder = e.g. Rainy Cafe Mix
    .aria-label = Work title
lanes-work-save-field-summary-label = One-Line Summary (optional)
lanes-work-save-field-summary-input =
    .placeholder = Short note describing this work's tone or scenario…
    .aria-label = Work summary
lanes-save-advanced-id-toggle = Advanced: Custom Layer ID (auto: { $previewId })
lanes-save-field-id-input =
    .placeholder = Leave blank to auto-generate ({ $previewId })
    .aria-label = Custom layer ID
lanes-save-field-id-hint = Lowercase ASCII letters, digits, dots, hyphens, and underscores; non-ASCII titles auto-derive a deterministic slug.
lanes-work-save-payload-summary =
    Includes { $bases ->
        [one] 1 base layer
       *[other] { $bases } base layers
    } · { $patches ->
        [one] 1 self-layer entry
       *[other] { $patches } self-layer entries
    }
lanes-work-save-submit-new = Save Work
lanes-work-save-submit-copy = Save Copy
lanes-work-save-copy-default-title = { $title } (Copy)
lanes-save-submitting = Saving…

# Left Column: Unified Work Structure Stack
lanes-stack-launching = Starting session…
lanes-stack-work-heading = Layer Stack
lanes-stack-merged-selector = Merged Overview
lanes-stack-merged-desc = View final merged content and diffs across base + self
lanes-stack-self-badge = Self
lanes-stack-self-subtitle-with-base = Additions & overrides atop base layers
lanes-stack-self-subtitle-standalone = The standalone layer you are editing
lanes-stack-base-heading = ↓ Base Layers
lanes-stack-clear-base-btn = Clear
lanes-stack-base-empty-hint = No base layers yet. Use the buttons above to create a local layer or import a shared module.
lanes-stack-add-base-btn = Import Module
    .aria-label = Import External Module
    .title = Stack an external shared module underneath
lanes-stack-move-higher =
    .aria-label = Raise stack precedence (move higher)
    .title = Move higher (overrides lower layers)
lanes-stack-move-lower =
    .aria-label = Lower stack precedence (move lower)
    .title = Move lower
lanes-stack-remove-layer =
    .aria-label = Remove base layer from stack
lanes-tree-toggle-aria =
    .aria-label = Expand or collapse included layers for "{ $title }"
lanes-tree-cycle-badge = Cycle
lanes-stack-vrecipe-blackbox-badge =
    { $count ->
        [one] Recipe Pack · 1 enclosed layer
       *[other] Recipe Pack · { $count } enclosed layers
    }

lanes-dot-sections-title = System Prompts
lanes-dot-triggers-title = Triggered Lore & Rules
lanes-dot-state-title = World State
lanes-dot-capabilities-title = Capabilities

# Single-Purpose Layer Picker Dialog (add-base / open-doc)
lanes-catalog-heading = Available Layers
lanes-catalog-search-input =
    .placeholder = Search layers by title, ID, folder, or #tag…
    .aria-label = Search available layers
lanes-catalog-filter-all = All
lanes-catalog-filter-vrecipe = Playable Recipes (vrecipe)
lanes-catalog-filter-vlayer = Modular Layers (vlayer)
lanes-picker-folder-filter-aria = Filter layers by folder
lanes-picker-folder-all = All Folders
lanes-picker-folder-root = Root (/)
lanes-catalog-empty = No layers match this filter.
lanes-recipes-deps-badge =
    { $count ->
        [one] 1 dep
       *[other] { $count } deps
    }
lanes-recipes-delete-aria =
    .aria-label = Delete layer "{ $title }"

lanes-picker-base-title = Select Base Layer
lanes-picker-base-desc = Pick an existing modular layer or recipe to stack underneath ★ Self Layer; later bases sit higher.
lanes-picker-add-base-btn = Add as Base
lanes-picker-current-self-badge = Current Self
lanes-picker-in-base-badge = In Base Stack
lanes-picker-cycle-blocked = Cycle Blocked

lanes-picker-open-title = Open Existing Layer
lanes-picker-open-desc = Choose a saved layer or recipe to load into the Layer Studio canvas.
lanes-picker-open-doc-btn = Open to Edit
lanes-picker-currently-open-badge = Currently Open

# Right Column: Cross-Layer Overrides Bar & 4 Content Tabs
lanes-overrides-heading = Cross-Layer Overrides ({ $count })
lanes-overrides-clean = No conflicts across layers (no shared items overridden or suppressed)
lanes-overrides-category-sections = System Prompt
lanes-overrides-category-triggers = Trigger
lanes-overrides-category-state = State & Data
lanes-overrides-category-cast = Cast & Openings
lanes-overrides-category-advanced = Scripts & Advanced
lanes-overrides-category-capabilities = Capability
lanes-overrides-cap-drama-xml = Drama XML
lanes-overrides-cap-mechanics = Mechanics
lanes-overrides-cap-a2ui = Interactive UI
lanes-overrides-cap-multi-actor = Multi-Actor
lanes-overrides-cap-cast = Cast
lanes-overrides-cap-openings = Openings
lanes-overrides-pill = { $category } · { $item }: { $origin } → { $winner } ({ $action })
lanes-overrides-pill-single = { $category } · { $item }: { $winner } ({ $action })
lanes-overrides-pill-jump-aria =
    .aria-label = Jump to { $category } tab to inspect changes for "{ $item }"
lanes-overrides-summary-added = added { $count }: { $paths }
lanes-overrides-summary-added-one = added { $paths }
lanes-overrides-summary-replaced = modified { $count }: { $paths }
lanes-overrides-summary-removed = removed { $count }: { $paths }
lanes-overrides-summary-mixed = { $parts }: { $paths }

lanes-prim-tab-sections = Prompts
lanes-prim-tab-triggers = Triggers
lanes-prim-tab-state = State & Data
lanes-prim-tab-scripts = Scripts & UI
lanes-prim-tab-capabilities = Capabilities

# Merged Overview Context & Write-Through Copy
lanes-merged-context-banner = Merged Overview: shows the final effective result of Base Layers + ★ Self Layer. Edits, masks, and capability toggles here write directly into ★ Self Layer without changing any base bricks.
lanes-section-revert-self =
    .aria-label = Revert Self Override (Restore Base)
    .title = Revert Self Override (Restore Base)
lanes-trigger-revert-self =
    .aria-label = Revert Self Override (Restore Base)
    .title = Revert Self Override (Restore Base)
lanes-action-restore = Restore Base
lanes-action-restore-base = Undo Mask (Restore Base)

# Read-Only Base Layer Inspector
lanes-base-readonly-title = 🔒 External Dependency (Read-Only): { $title }
lanes-base-readonly-desc = External shared modules and recipes are read-only here to keep shared libraries safe. Fork a copy into this project to customize it locally, or open the original source module directly.
lanes-base-readonly-fork-btn = Fork into Project to Edit
lanes-base-readonly-open-btn = Open Shared Source ↗
lanes-base-readonly-includes-label = Further includes:
lanes-base-readonly-sections-empty = This base layer defines no system prompts.
lanes-base-readonly-triggers-empty = This base layer defines no triggered lore or rules.
lanes-base-readonly-state-empty = This base layer defines no world state fields, initial values, or lookup tables.
lanes-base-readonly-cast-empty = This base layer defines no cast or opening scenes.
lanes-base-readonly-caps-empty = This base layer declares no scripts or runtime options.
lanes-folded-cast-empty = No cast or opening scenes configured in this stack.
lanes-base-readonly-cap-enabled = Enabled
lanes-base-readonly-cap-disabled = Disabled / Masked
lanes-base-readonly-schema-fields = State Field Definitions (Read-Only)
lanes-base-readonly-initial-state = Initial World State Patch (Read-Only)
lanes-base-readonly-player-persona = Player Persona: { $name }

# Self-Layer Editor Metadata & Controls
lanes-editor-meta-heading-new = ★ Self Layer Metadata (New Draft)
lanes-editor-meta-heading-edit = ★ Self Layer Metadata
lanes-editor-save-btn = Save Work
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
lanes-editor-kind-label = Asset Kind
lanes-editor-kind-vlayer = Modular Layer (vlayer)
lanes-editor-kind-vrecipe = Playable Recipe (vrecipe)
lanes-editor-folder-label = Virtual Folder (optional)
lanes-editor-folder-input =
    .placeholder = e.g. fantasy/characters (blank = Root)
    .aria-label = Virtual folder path
lanes-editor-invalid-folder = Folder path cannot contain "." or ".." segments, control characters, or exceed 128 characters.
lanes-editor-tags-label = Tags (#tags)
lanes-editor-tags-input =
    .placeholder = Type a tag and press Enter or comma…
    .aria-label = Add tag
lanes-editor-tags-add-aria = Add tag
lanes-editor-tag-pill = #{ $tag }
lanes-editor-tag-remove-aria =
    .aria-label = Remove tag { $tag }
lanes-editor-summary-input =
    .placeholder = Short summary describing this layer's role or tone (optional)…
    .aria-label = Layer summary
lanes-editor-invalid-layer-id = Layer ID must be 1–64 lowercase ASCII characters starting with a letter or digit (a-z, 0-9, ., _, -).
lanes-editor-invalid-actor-id = Character ID must be a lowercase slug (e.g. elena).
lanes-editor-actor-input =
    .placeholder = Optional actor scope ID
    .aria-label = Actor scope ID

# Self-Layer Editor Tab 1: System Prompts
lanes-editor-sections-hint = System prompt sections declared in ★ Self Layer: replace, append, prepend, or suppress lower layers
lanes-editor-sections-empty = No system prompts added to ★ Self Layer yet. Click above to add one.
lanes-editor-cutout-section-badge = Masked in ★ Self Layer
lanes-editor-mask-section-heading = Suppress Matching Lower-Layer Item
lanes-editor-mask-section-input =
    .placeholder = Enter lower-layer prompt ID to suppress…
    .aria-label = Section ID to suppress
lanes-editor-mask-btn = Suppress

# Self-Layer Editor Tab 2: Triggered Lore & Rules
lanes-editor-triggers-hint = Lore memories and rules injected on demand via keywords, semantic cues, or state conditions
lanes-editor-triggers-empty = No triggered lore or rules added to ★ Self Layer yet. Click above to add one.
lanes-editor-trigger-channel-label = Trigger channel
lanes-editor-sticky-input =
    .placeholder = Sticky turns
    .aria-label = Sticky turns
lanes-editor-cooldown-input =
    .placeholder = Cooldown turns
    .aria-label = Cooldown turns
lanes-editor-cutout-trigger-badge = Masked in ★ Self Layer
lanes-editor-mask-trigger-heading = Suppress Matching Lower-Layer Item
lanes-editor-mask-trigger-input =
    .placeholder = Enter lower-layer trigger ID to suppress…
    .aria-label = Trigger ID to suppress

# Self-Layer Editor Tab 3: World State
lanes-state-section-title = World State
lanes-state-fields-count =
    { $count ->
        [one] 1 field
       *[other] { $count } fields
    }
lanes-state-zero-badge = Stateless · 0 State Tools
lanes-state-zero-desc = No state fields or initial values declared — runs as pure chat without <current_state> or commit_turn_effects.
lanes-state-emergent-active-badge = World State Active · Auto-Mounts commit_turn_effects
lanes-state-emergent-active-desc = World state fields or initial values detected — runtime automatically compiles public state schemas (including collection itemFields and descriptions) into <world_state_contract> and commit_turn_effects so the conversation agent updates the live UI before writing narrative prose.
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
lanes-editor-state-fields-empty = No state fields added to ★ Self Layer yet.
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

# Self-Layer Editor Tab 4: Capabilities
lanes-cap-section-title = Capabilities & Extensions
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

lanes-cast-panel-heading = Cast & Player Persona
lanes-cast-add-actor-btn = Add Actor
lanes-cast-mask-inherited-btn = Mask Inherited Cast
lanes-cast-masked-notice = Inherited cast is masked in ★ Self Layer.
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

lanes-openings-panel-heading = Opening Scenes
lanes-openings-add-btn = Add Opening Branch
lanes-openings-mask-inherited-btn = Mask Inherited Openings
lanes-openings-masked-notice = Inherited opening scenes are masked in ★ Self Layer.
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
lanes-openings-vrecipe-gate-desc = Opening branches belong to playable recipes (vrecipe); modular layers (vlayer) only supply reusable lore, state, and capabilities.
lanes-openings-vrecipe-gate-btn = Switch to Playable Recipe & Configure Openings

# Tier-1 Sandbox Authoring Panel
lanes-sandbox-panel-heading = Tier-1 Isolated Sandbox (Scripts, Tables, Custom HUD & Permissions)
lanes-sandbox-panel-desc = Define deterministic Worker-thread scripts (resolve_mechanic), zero-token lookup tables (ctx.tables), isolated HTML HUDs, and explicit OCap permissions.
lanes-sandbox-scripts-heading = Sandbox Rule Scripts (scripts)
lanes-sandbox-scripts-desc = Executed in an isolated Worker thread via resolve_mechanic with ctx.dice, ctx.state, ctx.tables, and optional statePatch return.
lanes-sandbox-scripts-add = Add Script
lanes-sandbox-scripts-empty = No sandbox scripts defined on ★ Self Layer yet.
lanes-sandbox-script-id-input =
    .placeholder = Mechanic ID (e.g. calc_check)
    .aria-label = Sandbox script ID
lanes-sandbox-script-desc-input =
    .placeholder = Short tool description for the LLM (optional)
    .aria-label = Sandbox script description
lanes-sandbox-script-code-input =
    .placeholder = const roll = ctx.dice.roll('2d20kh1 + 4'); return { total: roll.total };
    .aria-label = Sandbox script JavaScript code
lanes-sandbox-script-id-required = Script ID is required.
lanes-sandbox-script-code-required = Enter JavaScript code before running a test.
lanes-sandbox-test-args-label = Live Test Arguments (JSON)
lanes-sandbox-test-args-input =
    .placeholder = { "{ \"dc\": 12 }" }
    .aria-label = Script test arguments JSON
lanes-sandbox-test-run-btn = Test Script
lanes-sandbox-test-ok-badge = Ran in { $ms } ms
lanes-sandbox-test-output-label = Script Return Data
lanes-sandbox-test-state-label = Reconciled Next World State
lanes-sandbox-test-error-badge = Script error [{ $code }]: { $message }
lanes-sandbox-masked-badge = Masked (null)
lanes-sandbox-inherited-scripts-label = Inherited scripts:

lanes-sandbox-tables-heading = Static Lookup Tables
lanes-sandbox-tables-short-hint = Zero-token JSON tables exposed via ctx.tables
lanes-sandbox-tables-desc = Structured JSON reference tables exposed via ctx.tables with zero Tier 0 prompt token cost.
lanes-sandbox-tables-add = Add Static Table
lanes-sandbox-table-inspect-toggle = Inspect Table JSON
lanes-sandbox-tables-empty = No static lookup tables defined on ★ Self Layer yet.
lanes-sandbox-table-key-input =
    .placeholder = Table key (e.g. loot_table)
    .aria-label = Static table key
lanes-sandbox-table-json-input =
    .placeholder = { "{ \"common\": [\"Lantern\", \"Rope\"] }" }
    .aria-label = Static table JSON object
lanes-sandbox-inherited-tables-label = Inherited tables:

lanes-sandbox-ui-heading = Custom HTML HUD
lanes-sandbox-ui-configure-btn = Configure Custom HUD
lanes-sandbox-ui-configured = Configured
lanes-sandbox-ui-desc = Renders inside a cross-origin-isolated iframe (sandbox="allow-scripts" only) communicating via window.Virtualism. Declare matching public fields under State & Data so the conversation agent automatically syncs UI updates via commit_turn_effects.
lanes-sandbox-ui-title-input =
    .placeholder = HUD Title (optional)
    .aria-label = Sandbox HUD title
lanes-sandbox-ui-height-input =
    .placeholder = Height px (280)
    .aria-label = Sandbox HUD height in pixels
lanes-sandbox-ui-html-input =
    .placeholder = <div id="hud"></div><script>window.Virtualism.onState(s => { ... });</script>
    .aria-label = Sandbox HUD HTML source
lanes-sandbox-ui-apply = Apply HUD
lanes-sandbox-ui-clear = Clear HUD
lanes-sandbox-ui-mode-label = Presentation Mode
lanes-sandbox-ui-mode-hud-title = Top Compact Strip
lanes-sandbox-ui-mode-hud-desc = Small collapsible status strip pinned above the narrative stream with fixed pixel height
lanes-sandbox-ui-mode-sidebar-title = Side-by-Side Split
lanes-sandbox-ui-mode-sidebar-desc = Full-height custom companion panel docked on the left alongside the native story stream
lanes-sandbox-ui-mode-stage-title = Full-Screen Custom UI
lanes-sandbox-ui-mode-stage-desc = Takes over 100% of the story stage to freely lay out dialogue, player input, and panels
lanes-sandbox-ui-stage-height-hint = Full-screen custom UI fills viewport height automatically (fixed height applies to Top Compact Strip only)
lanes-sandbox-ui-sidebar-height-hint = Side-by-side split panel fills sidebar height automatically (fixed height applies to Top Compact Strip only)
lanes-sandbox-ui-preview-heading = Live Frontend Preview
lanes-sandbox-ui-preview-toggle-open = Show Live Preview
lanes-sandbox-ui-preview-toggle-close = Hide Preview
lanes-sandbox-ui-preview-reset-btn = Reset Preview State
lanes-sandbox-ui-preview-reload-btn = Reload Page
lanes-sandbox-ui-preview-expand-btn = Full-Window Preview
lanes-sandbox-ui-preview-edit-btn = Edit HTML
lanes-sandbox-ui-preview-viewport-group-aria = Preview viewport size presets
lanes-sandbox-ui-preview-viewport-fluid = Fluid
lanes-sandbox-ui-preview-viewport-desktop = Desktop
lanes-sandbox-ui-preview-viewport-mobile = Mobile
lanes-sandbox-ui-preview-inspector-btn = State & Source
lanes-sandbox-ui-preview-tab-simulator = State & Turn Simulator
lanes-sandbox-ui-preview-tab-source = HTML Source
lanes-sandbox-ui-preview-simulate-label = Simulate Narrative Turn (test dialogue rendering with 0 tokens)
lanes-sandbox-ui-preview-simulate-input =
    .placeholder = Enter simulated AI narration to push into turns…
    .aria-label = Simulated AI narration text
lanes-sandbox-ui-preview-simulate-send = Push Turn
lanes-sandbox-ui-preview-state-heading = Live Simulated World State (publicWorldState)
lanes-sandbox-ui-preview-state-empty = World state is currently empty; updates from commitLocalAction appear here live.
lanes-sandbox-ui-preview-action-log-heading = Recent Preview Events ({ $count })
lanes-sandbox-ui-preview-log-local-action = Local action: { $actionId }
lanes-sandbox-ui-preview-log-prompt = Prompt sent: { $prompt }
lanes-sandbox-ui-preview-log-simulated-turn = Simulated narration turn { $turn }
lanes-sandbox-ui-preview-source-heading = HTML Source (Read-Only)
lanes-sandbox-ui-preview-copy-html = Copy HTML
lanes-sandbox-ui-preview-copied-html = Copied HTML
lanes-sandbox-ui-inherited-badge = Inherited
lanes-sandbox-ui-inherited-desc = Active custom HTML UI is inherited from a base layer. Preview it live below or load its source into this layer to override.
lanes-sandbox-ui-override-inherited-btn = Override Inherited HTML
lanes-sandbox-ui-preview-echo-narration = (Preview simulation) Received prompt from custom frontend: { $prompt }
lanes-sandbox-ui-preview-turns-badge =
    { $count ->
        [one] 1 preview turn
       *[other] { $count } preview turns
    }
lanes-sandbox-ui-preview-host-chat-badge = Native Main Dialogue Preview
lanes-sandbox-ui-preview-host-chat-empty = No story turns yet. Send a test action below or trigger sendPrompt from your custom interface.
lanes-sandbox-ui-preview-host-chat-input =
    .placeholder = Type a test action in the preview dialogue box…
    .aria-label = Preview main dialogue test input
lanes-sandbox-ui-preview-host-chat-send = Send
lanes-sandbox-ui-preview-missing-bridge-notice = This custom HTML does not embed story dialogue yet (snap.turns / sendPrompt), so Virtualism preserves the native main dialogue box automatically.
lanes-sandbox-ui-preview-log-cancel = Frontend requested cancelTurn()
lanes-sandbox-ui-preview-log-regenerate = Frontend requested regenerateTurn({ $turn })
lanes-sandbox-ui-ai-design-full-stage-btn = Design Full-Screen UI with AI
lanes-sandbox-ui-ai-upgrade-full-stage-btn = Upgrade to Full-Screen UI with AI
lanes-sandbox-ui-stage-missing-bridge-desc = This full-screen HTML does not yet reference snap.turns dialogue rendering or window.Virtualism.sendPrompt input submission. Until integrated, Virtualism automatically keeps a fallback native dialogue column alongside it so the main dialogue box never disappears.
lanes-sandbox-ui-ai-integrate-dialogue-btn = Ask AI to Integrate Main Dialogue Box
lanes-ai-design-full-stage-upgrade-prompt = Based on the theme, world state, and mechanics of { $project }, upgrade/redesign { $ui } into a 100% full-viewport custom game interface (mode: "stage") that natively integrates the story dialogue stream (rendering snap.turns narration and actor speech), the main player composer (calling window.Virtualism.sendPrompt, plus cancelTurn and regenerateTurn controls), and the existing custom panels using adaptive light/dark theme tokens.
lanes-ai-design-full-stage-create-prompt = Based on the theme, world state, cast, and mechanics of { $target }, design a 100% full-viewport custom game interface (mode: "stage") taking over the entire screen, natively integrating the story dialogue stream (rendering snap.turns narration and actor speech), the main player composer (calling window.Virtualism.sendPrompt, plus cancelTurn and regenerateTurn controls), and custom interactive panels using adaptive light/dark theme tokens.
lanes-ai-design-full-stage-create-prompt-generic = Based on the active project's theme, world state, cast, and mechanics, design a 100% full-viewport custom game interface (mode: "stage") taking over the entire screen, natively integrating the story dialogue stream (rendering snap.turns narration and actor speech), the main player composer (calling window.Virtualism.sendPrompt, plus cancelTurn and regenerateTurn controls), and custom interactive panels using adaptive light/dark theme tokens.
lanes-frontend-preview-dialog-title = Live Custom HTML UI Preview
lanes-frontend-preview-dialog-desc = Interact with this custom HTML surface inside a cross-origin-isolated sandbox with viewport presets, reload, state inspection, and simulated narrative turns.
lanes-frontend-preview-jump-editor-btn = Edit HTML Code

lanes-sandbox-perm-heading = External Permissions & User Grant (permissions)
lanes-sandbox-perm-desc = Capabilities stay disabled unless both declared here and explicitly granted by the user.
lanes-sandbox-perm-storage-label = Persistent KV Storage (ctx.storage)
lanes-sandbox-perm-storage-desc = Allows scripts to read and write scoped key-value state across turns.
lanes-sandbox-perm-net-label = Allowed HTTPS Domains (ctx.net)
lanes-sandbox-perm-net-input =
    .placeholder = api.example.com
    .aria-label = Allowed HTTPS domain
lanes-sandbox-perm-net-add = Add Domain
lanes-sandbox-perm-net-remove-aria =
    .aria-label = Remove domain { $domain }
lanes-sandbox-perm-status-label = Granted to this layer:
lanes-sandbox-perm-granted-storage = Storage Granted
lanes-sandbox-perm-granted-net =
    { $count ->
        [one] 1 Net Domain
       *[other] { $count } Net Domains
    }
lanes-sandbox-perm-granted-none = None Granted
lanes-sandbox-perm-grant-btn = Grant Declared Permissions
lanes-sandbox-perm-revoke-btn = Revoke
lanes-sandbox-perm-granted-notice = Permissions granted for this layer.
lanes-sandbox-perm-revoked-notice = Permissions revoked for this layer.

lanes-sandbox-remote-inputs-heading = Remote Dependency Locks (remoteInputs · { $count })
lanes-sandbox-remote-inputs-desc = Pin remote URL and optional SHA-256 hashes for included base layers so recipes auto-pull dependencies like a Nix Flake.
lanes-sandbox-remote-id-input =
    .placeholder = Dependency layer ID
    .aria-label = Remote dependency layer ID
lanes-sandbox-remote-url-input =
    .placeholder = https://example.com/layer.vlayer
    .aria-label = Remote dependency URL
lanes-sandbox-remote-sha-input =
    .placeholder = Optional 64-hex SHA-256
    .aria-label = Remote dependency SHA-256
lanes-sandbox-remote-add-btn = Pin Remote Input
lanes-sandbox-remote-invalid-url = Enter a valid http:// or https:// URL.
lanes-sandbox-remote-invalid-sha = SHA-256 must be 64 lowercase hex characters.

# Live Compiled Preview & Trigger Probe Dialog
lanes-compile-dialog-title = Compile Preview & Trigger Probe
lanes-compile-dialog-desc = Inspect the compiled Tier 0 system prefix, auto-mounted tools, and public world state, or run live trigger probe tests.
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
lanes-tier0-empty = No system prompts in this work yet — launches as pure native chat.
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
    .aria-label = Mask in ★ Self Layer (Hide)
    .title = Mask in ★ Self Layer (Hide)
lanes-removed-sections-heading =
    { $count ->
        [one] 1 section masked in ★ Self Layer
       *[other] { $count } sections masked in ★ Self Layer
    }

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
lanes-triggers-empty = No triggered lore or rules in this work yet.
lanes-triggers-add = Add Trigger
lanes-trigger-channel-lore = Lore / Memory
lanes-trigger-channel-rule = Rule / Trait
lanes-trigger-cue-preview = Cue: { $cue }
lanes-trigger-suppress =
    .aria-label = Mask in ★ Self Layer (Hide)
    .title = Mask in ★ Self Layer (Hide)
lanes-removed-triggers-heading =
    { $count ->
        [one] 1 trigger masked in ★ Self Layer
       *[other] { $count } triggers masked in ★ Self Layer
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
lanes-diff-single-layer-state-heading = Self Layer State Tree Diff Preview (vs Base Layers)
lanes-diff-single-layer-cap-heading = Self Layer Capability Config Diff Preview (vs Base Layers)
lanes-diff-cap-disabled-notice = Disabled by { $remover } (previously from { $origin })
lanes-diff-cap-removed-heading = Disabled by Higher Layers ({ $count })
lanes-diff-toggle-text-diff = Cross-Layer Diff ({ $origin } → { $winner })
lanes-diff-old-from = Previous (from { $layer })
lanes-diff-new-from = Updated (from { $layer })
lanes-diff-appended-from = Appended (from { $layer })
lanes-diff-prepended-from = Prepended (from { $layer })
lanes-diff-deleted-card-badge = Masked
lanes-diff-deleted-by = Masked by { $remover } · originally from { $origin }
lanes-diff-field-title = Title
lanes-diff-field-slot = Prompt Slot
lanes-diff-field-before = Before
lanes-diff-field-after = After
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
lanes-section-dialog-title-override = Write Override to ★ Self Layer (System Prompt)
lanes-section-dialog-desc-layer = Configure metadata and static prompt text for ★ Self Layer's Tier 0 system prefix.
lanes-section-dialog-desc-override = Write this override directly into ★ Self Layer without modifying any lower base layers.
lanes-trigger-dialog-title-new = New Triggered Lore / Rule
lanes-trigger-dialog-title-edit = Edit Triggered Lore / Rule
lanes-trigger-dialog-title-override = Write Override to ★ Self Layer (Trigger)
lanes-trigger-dialog-desc-layer = Configure activation conditions, keywords, semantic cue, and dynamic injection content.
lanes-trigger-dialog-desc-override = Write this trigger override directly into ★ Self Layer without modifying any lower base layers.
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
lanes-edit-dialog-field-slot = Prompt Slot
lanes-section-slot-option-preamble = Preamble
lanes-section-slot-option-body = Body (Default)
lanes-section-slot-option-postamble = Postamble
lanes-section-slot-badge-preamble = Preamble
lanes-section-slot-badge-body = Body
lanes-section-slot-badge-postamble = Postamble
lanes-section-after-badge = After { $targets }
lanes-section-before-badge = Before { $targets }
lanes-edit-dialog-relative-anchors-toggle = Relative Position Anchors (Optional)
lanes-edit-dialog-field-after = Place After Section (after)
lanes-edit-dialog-field-before = Place Before Section (before)
lanes-edit-dialog-select-after-anchor =
    .placeholder = Pick an existing section…
    .aria-label = Select section to place after
lanes-edit-dialog-select-before-anchor =
    .placeholder = Pick an existing section…
    .aria-label = Select section to place before
lanes-edit-dialog-anchor-input =
    .placeholder = Or type a section ID and press Enter…
lanes-edit-dialog-after-input-aria =
    .aria-label = Type section ID to place after
lanes-edit-dialog-before-input-aria =
    .aria-label = Type section ID to place before
lanes-edit-dialog-add-anchor-btn =
    .aria-label = Add position anchor
lanes-edit-dialog-remove-anchor-aria =
    .aria-label = Remove anchor { $id }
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

# Drag-and-Drop Stack & Card Reordering
lanes-stack-drag-handle =
    .aria-label = Drag to reorder base layer "{ $title }"
    .title = Drag to reorder base layer precedence
lanes-section-drag-handle =
    .aria-label = Drag to reorder prompt section "{ $title }"
    .title = Drag to reorder
lanes-trigger-drag-handle =
    .aria-label = Drag to reorder trigger "{ $title }"
    .title = Drag to reorder
lanes-card-move-up =
    .aria-label = Move item up
    .title = Move up
lanes-card-move-down =
    .aria-label = Move item down
    .title = Move down
lanes-section-order-pinned-notice = Merged overview is pinned to a custom prompt order.
lanes-section-order-reset-btn = Restore Auto Order

# Advanced Runtime Card
lanes-advanced-runtime-heading = Runtime Protocols & Options

# IDE Left Resource Explorer
lanes-explorer-heading = Explorer
lanes-explorer-new-btn = New
lanes-explorer-import-btn = Import
lanes-explorer-import-local = Upload Local Pack / Poster…
lanes-explorer-import-url = Import from URL…
lanes-explorer-new-folder = New Folder…
lanes-explorer-refresh = Refresh Explorer
lanes-explorer-new-folder-input =
    .placeholder = e.g. fantasy/characters
    .aria-label = New folder path
lanes-explorer-create-folder-confirm = Create Folder
lanes-explorer-search-input =
    .placeholder = Search projects or modules…
    .aria-label = Search explorer
lanes-explorer-search-empty = No matching items for this search.
lanes-explorer-empty = No matching items. Click New or drop a pack here.
lanes-explorer-root-name = Root (/)
lanes-explorer-folder-toggle-aria =
    .aria-label = Expand or collapse folder { $name }
lanes-explorer-rename-folder-aria =
    .aria-label = Rename folder { $folder }
    .title = Rename folder
lanes-explorer-file-menu-aria =
    .aria-label = More actions for "{ $title }"
    .title = More actions
lanes-explorer-action-add-base = Stack as Base
lanes-explorer-action-move = Move to Folder…
lanes-explorer-action-export-vrecipe = Export .vrecipe
lanes-explorer-action-export-vlayer = Export .vlayer
lanes-explorer-action-export-poster = Export Poster PNG
lanes-explorer-pending-trust =
    { $count ->
        [one] 1 pending plugin
       *[other] { $count } pending plugins
    }
lanes-explorer-review-trust = Review
lanes-folder-moved-notice =
    Moved { $count ->
        [one] 1 item
       *[other] { $count } items
    } to { $folder }

# Move / Rename Folder Dialog
lanes-move-folder-title = Move "{ $title }" to Folder
lanes-move-folder-desc = Virtual folders only organize your workspace. Layer IDs and cross-layer includes stay untouched.
lanes-rename-folder-title = Rename Folder "{ $folder }"
lanes-rename-folder-desc =
    Moves { $count ->
        [one] 1 layer
       *[other] { $count } layers
    } in this folder subtree to the new path without changing any layer ID.
lanes-move-folder-input-label = Target Folder Path
lanes-move-folder-input =
    .placeholder = e.g. fantasy/characters (leave blank for Root)
    .aria-label = Target folder path
lanes-move-folder-hint = Use "/" for nested directories, or leave blank to move to Root (/).
lanes-move-folder-confirm = Move

# Wave 2: Auto-Saving Project IDE & Pluggable Secondary Capabilities
lanes-studio-autosave-saved = Auto-saved
lanes-studio-autosave-saving = Saving…
lanes-studio-autosave-error = Auto-save failed · Click to retry
lanes-studio-default-project-title = Untitled Project
lanes-studio-default-library-title = Untitled Module
lanes-studio-default-local-title = Project Layer { $index }

lanes-stack-project-heading = Project Layer Stack
lanes-stack-module-heading = Module Layer Stack
lanes-stack-project-root-title = ★ Project Entry: { $title }
lanes-stack-project-entry-badge = Project Entry
lanes-stack-local-badge = Local
lanes-stack-external-badge = Shared
lanes-stack-create-local-btn = New Layer
    .aria-label = New Project Layer
    .title = Create a local layer owned by this project

lanes-local-layer-banner-title = Project-Local Layer: { $title }
lanes-local-layer-banner-desc = Owned by this project and editable in-place with real-time auto-save.
lanes-local-publish-to-library-btn = Publish to Shared Library
lanes-local-export-vlayer-btn = Export .vlayer
lanes-local-published-notice = Published "{ $title }" to Shared Library

lanes-fork-local-title = { $title } (Project Copy)
lanes-fork-local-notice = Forked "{ $title }" into this project for local editing

lanes-explorer-tabs-aria = Switch explorer view
lanes-explorer-projects-heading = My Projects
lanes-explorer-new-project-btn = New Project
lanes-explorer-projects-empty = No projects yet. Click "New Project" to start.
lanes-explorer-library-tab = Modules
lanes-explorer-library-heading = Shared Library
lanes-explorer-new-library-btn = New Module
lanes-explorer-library-empty = No shared modules yet.
lanes-explorer-quick-add-base-aria =
    .aria-label = Add "{ $title }" to current project base
    .title = Add to current project base
lanes-explorer-quick-new-local-aria =
    .aria-label = New project layer in "{ $title }"
    .title = New project layer
lanes-explorer-project-children-toggle-aria =
    .aria-label = Expand or collapse local layers for "{ $title }"
lanes-explorer-action-new-local = New Project Layer
lanes-explorer-action-add-project-base = Include as Project Base
lanes-explorer-action-fork-local = Fork into Current Project
lanes-explorer-action-delete-project = Delete Project
lanes-explorer-action-delete-module = Delete Module

lanes-overrides-category-scripts = Scripts & UI
lanes-folded-scripts-empty = No sandbox scripts or custom HTML HUD configured in this stack.
lanes-merged-sandbox-ui-empty-desc = No custom HTML UI configured yet. Create and live-preview an interactive HUD panel or full-viewport game stage.
lanes-merged-configure-sandbox-ui-btn = Configure Custom HTML UI
lanes-base-readonly-scripts-empty = This external dependency defines no sandbox scripts or custom HTML HUD.

lanes-cap-host-heading = Mounted Capabilities
lanes-cap-mount-btn = Mount Capability
lanes-cap-host-empty-title = No secondary capabilities mounted yet
lanes-cap-host-empty-desc = Keep projects lean by default. Mount capability plugins (or any custom capability ID) on demand.
lanes-cap-source-own = Mounted Here
lanes-cap-source-inherited = Inherited
lanes-cap-source-override = Overridden Here
lanes-cap-masked-badge = Masked (Disabled Here)
lanes-cap-unmount-btn = Unmount
lanes-cap-mask-btn = Mask
lanes-cap-revert-override-btn = Revert Override
lanes-cap-restore-inherited-btn = Restore Inherited
lanes-cap-picker-title = Mount Secondary Capability
lanes-cap-picker-desc = Choose from registered Studio capability plugins or mount a custom capability ID with JSON configuration.
lanes-cap-picker-no-registered = No capability plugins are registered in this Studio instance.
lanes-cap-picker-recipe-recommended = Recipe Recommended
lanes-cap-picker-mounted = Mounted
lanes-cap-picker-mount-action = Mount
lanes-cap-custom-heading = Mount Custom Capability ID
lanes-cap-custom-desc = Mount any custom or third-party capability identifier; unregistered capabilities automatically render a JSON tree and editor.
lanes-cap-custom-id-input =
    .placeholder = Custom capability ID (e.g. my-plugin-combat)
    .aria-label = Custom capability ID
lanes-cap-custom-json-input =
    .placeholder = Optional JSON object config (leave blank for true)
    .aria-label = Custom capability JSON configuration
lanes-cap-custom-id-required = Please enter a capability ID.
lanes-cap-custom-mount-btn = Mount Custom Capability
lanes-cap-generic-edit-json-btn = Edit JSON Config
lanes-cap-generic-apply-json-btn = Apply JSON
lanes-cap-generic-json-input =
    .aria-label = Capability JSON configuration
lanes-cap-generic-json-invalid = Please enter "true" or a valid JSON object.

# Save Layer as Reusable Module & Explorer Folder Actions
lanes-save-module-title-local = Save Local Layer as Module
lanes-save-module-desc-local = Save this project-local layer into the Shared Library as a reusable .vlayer module with custom folder and tags.
lanes-save-module-title-self = Save Self Layer as Module
lanes-save-module-desc-self = Extract only the prompts, triggers, state, scripts, and capabilities authored on this project's entry layer into a standalone atomic module.
lanes-save-module-title-copy = Save as Shared Module
lanes-save-module-desc-copy = Create a standalone reusable .vlayer copy in the Shared Library for cross-project composition.
lanes-save-module-field-title-label = Module Title
lanes-save-module-field-title-input =
    .placeholder = e.g. Harbor Weather System, Character Persona Module
    .aria-label = Module title
lanes-save-module-folder-pills-label = Quick-pick folder
lanes-save-module-link-local-label = Reference this shared module in the current project after saving (replaces local layer)
lanes-save-module-link-local-hint = Removes the redundant local layer and seamlessly replaces its slot in the project stack with the new shared module.
lanes-save-module-extract-mount-label = Mount into current project stack after extracting (and clear duplicated self-layer content)
lanes-save-module-extract-mount-hint = Keeps the folded project output 100% identical while turning self-layer edits into a composable shared module.
lanes-save-module-merge-deps-label = Merge included dependencies into a standalone single-layer module
lanes-save-module-merge-deps-hint = Materializes this layer and its { $count } included dependencies into a self-contained .vlayer; uncheck to copy only its own patches.
lanes-save-module-payload-summary = Includes { $patches } own layer patch entries
lanes-save-module-payload-summary-merged = Merges { $deps } base dependencies + { $patches } own patch entries
lanes-save-module-submit-btn = Save as Module
lanes-save-module-notice-saved = Saved "{ $title }" to Shared Library
lanes-save-module-notice-linked = Saved "{ $title }" to Shared Library and linked it in the current project
lanes-save-module-notice-extracted = Extracted self layer into module "{ $title }" and mounted it in the project stack

lanes-local-save-as-module-btn = Save as Module…
lanes-self-save-as-module-btn = Save Self Layer as Module…
lanes-self-save-as-module-hint = Extract edits authored directly on this project's entry layer into a standalone reusable module
lanes-self-save-as-module-empty-title = No own edits on this layer to extract yet
lanes-stack-save-self-module-aria =
    .aria-label = Save self layer as shared module…
    .title = Save self layer as shared module…
lanes-stack-save-local-module-aria =
    .aria-label = Save "{ $title }" as shared module…
    .title = Save as shared module…
lanes-base-readonly-save-module-btn = Save as Module…
lanes-explorer-action-save-as-module = Save as Shared Module…
lanes-explorer-action-save-local-module = Save as Module…

lanes-explorer-quick-new-folder =
    .aria-label = New Folder
    .title = New Folder
lanes-explorer-folder-quick-create-project-aria =
    .aria-label = New Project in "{ $folder }"
    .title = New Project in this folder
lanes-explorer-folder-quick-create-module-aria =
    .aria-label = New Module in "{ $folder }"
    .title = New Module in this folder
lanes-explorer-folder-new-subfolder-aria =
    .aria-label = New Subfolder in "{ $folder }"
    .title = New Subfolder
lanes-explorer-delete-empty-folder-aria =
    .aria-label = Delete empty folder "{ $folder }"
    .title = Delete empty folder
