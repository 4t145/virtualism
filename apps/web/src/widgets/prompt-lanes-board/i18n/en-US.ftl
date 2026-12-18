# Layer Studio localization (en-US)
lanes-board-no-layers = No saved layers yet. Create a project or import a bundle from the Explorer.
lanes-board-save-error = Action failed: { $message }

# Top Document Bar
lanes-studio-untitled-layer = Untitled Layer
lanes-studio-doc-title = ★ { $title }
lanes-studio-badge-vrecipe = Project (vrecipe)
lanes-studio-badge-vlayer = Module (vlayer)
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
lanes-studio-bottom-context-summary-agentic = Context ~{ $tokens } tok
lanes-studio-bottom-agent-busy = AI working…
lanes-studio-bottom-diagnostics =
    { $count ->
        [one] 1 issue
       *[other] { $count } issues
    }
    .aria-label = View { $count } workspace diagnostics
    .title = Click to inspect diagnostics and compile preview
lanes-studio-kind-short-vlayer = Module
lanes-studio-kind-short-vrecipe = Project
lanes-studio-doc-props-btn = Properties
lanes-doc-props-title-project = Project Properties
lanes-doc-props-title-module = Module Properties
lanes-doc-props-title-local = Local Layer Properties
lanes-doc-props-desc-root = Configure identifier, version, folder path, #tags, and summary for "{ $title }".
lanes-doc-props-desc-local = Configure version, #tags, and summary for project-local layer "{ $title }".
lanes-studio-new-doc-btn = New Blank
lanes-studio-open-doc-btn = Open Layer…
lanes-studio-identity-title = Blank Chat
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
lanes-studio-opening-select-aria = Select opening branch
lanes-studio-try-run-btn = Test Run
lanes-layer-saved-notice = Saved "{ $title }"
lanes-layer-saved-copy-notice = Saved copy as "{ $title }"
lanes-recipe-deleted-notice = Deleted layer "{ $title }"

# Unified Project Save Dialog
lanes-work-save-title-new = Save Project
lanes-work-save-title-copy = Save As Copy
lanes-work-save-desc-new = Name and save this project to the Explorer to run it directly or include it as a base layer.
lanes-work-save-desc-copy = Save an independent copy of the current base stack and ★ Self Layer without modifying the original layer.
lanes-work-save-field-title-label = Project Title
lanes-work-save-field-title-input =
    .placeholder = e.g. Support Assistant Template
    .aria-label = Project title
lanes-work-save-field-summary-label = Summary (optional)
lanes-work-save-field-summary-input =
    .placeholder = Brief description of this project…
    .aria-label = Project summary
lanes-save-advanced-id-toggle = Advanced: Custom Layer ID (auto: { $previewId })
lanes-save-field-id-input =
    .placeholder = Leave blank to auto-generate ({ $previewId })
    .aria-label = Custom layer ID
lanes-save-field-id-hint = Lowercase ASCII letters, digits, dots, hyphens, and underscores; non-ASCII titles derive a deterministic slug.
lanes-work-save-payload-summary =
    Includes { $bases ->
        [one] 1 base layer
       *[other] { $bases } base layers
    } · { $patches ->
        [one] 1 self-layer entry
       *[other] { $patches } self-layer entries
    }
lanes-work-save-submit-new = Save Project
lanes-work-save-submit-copy = Save Copy
lanes-work-save-copy-default-title = { $title } (Copy)
lanes-save-submitting = Saving…

# Left Column: Unified Layer Stack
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
        [one] Project Pack · 1 enclosed layer
       *[other] Project Pack · { $count } enclosed layers
    }

lanes-dot-sections-title = System Prompts
lanes-dot-triggers-title = Triggers
lanes-dot-state-title = State
lanes-dot-capabilities-title = Capabilities

# Single-Purpose Layer Picker Dialog (add-base / open-doc)
lanes-catalog-heading = Available Layers
lanes-catalog-search-input =
    .placeholder = Search layers by title, ID, folder, or #tag…
    .aria-label = Search available layers
lanes-catalog-filter-all = All
lanes-catalog-filter-vrecipe = Projects (vrecipe)
lanes-catalog-filter-vlayer = Modules (vlayer)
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
lanes-picker-base-desc = Choose an existing module or project to stack underneath ★ Self Layer; later bases take higher precedence.
lanes-picker-add-base-btn = Add as Base
lanes-picker-current-self-badge = Current Self
lanes-picker-in-base-badge = In Base Stack
lanes-picker-cycle-blocked = Cycle Blocked

lanes-picker-open-title = Open Existing Layer
lanes-picker-open-desc = Choose a saved layer or project to open in Layer Studio.
lanes-picker-open-doc-btn = Open to Edit
lanes-picker-currently-open-badge = Currently Open

# Right Column: Cross-Layer Overrides Bar & Content Tabs
lanes-overrides-heading = Cross-Layer Overrides ({ $count })
lanes-overrides-clean = No overlapping items overridden or masked across layers
lanes-overrides-category-sections = System Prompt
lanes-overrides-category-triggers = Trigger
lanes-overrides-category-state = State & Data
lanes-overrides-category-cast = Characters & Openings
lanes-overrides-category-advanced = Scripts & Advanced
lanes-overrides-category-capabilities = Capability
lanes-overrides-cap-drama-xml = Structured XML
lanes-overrides-cap-mechanics = Rules & Dice
lanes-overrides-cap-a2ui = Interactive UI
lanes-overrides-cap-multi-actor = Multi-Actor
lanes-overrides-cap-cast = Characters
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
lanes-merged-context-banner = Merged Overview: shows the combined output of Base Layers + ★ Self Layer. Edits, masks, and capability changes write to ★ Self Layer without modifying base layers.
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
lanes-base-readonly-desc = External shared module (read-only). Duplicate into this project to edit locally, or open the source module.
lanes-base-readonly-fork-btn = Duplicate into Project to Edit
lanes-base-readonly-open-btn = Open Source Module ↗
lanes-base-readonly-includes-label = Further includes:
lanes-base-readonly-sections-empty = This base layer defines no system prompts.
lanes-base-readonly-triggers-empty = This base layer defines no trigger entries.
lanes-base-readonly-state-empty = This base layer defines no state fields, initial values, or lookup tables.
lanes-base-readonly-cast-empty = This base layer defines no characters or opening branches.
lanes-base-readonly-caps-empty = This base layer declares no scripts or runtime options.
lanes-folded-cast-empty = No characters or opening branches configured in this stack.
lanes-base-readonly-cap-enabled = Enabled
lanes-base-readonly-cap-disabled = Disabled / Masked
lanes-base-readonly-schema-fields = State Field Definitions (Read-Only)
lanes-base-readonly-initial-state = Initial State Patch (Read-Only)
lanes-base-readonly-player-persona = User Profile: { $name }

# Self-Layer Editor Metadata & Controls
lanes-editor-meta-heading-new = ★ Self Layer Metadata (New Draft)
lanes-editor-meta-heading-edit = ★ Self Layer Metadata
lanes-editor-save-btn = Save Project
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
lanes-editor-kind-vlayer = Module (vlayer)
lanes-editor-kind-vrecipe = Project (vrecipe)
lanes-editor-folder-label = Virtual Folder (optional)
lanes-editor-folder-input =
    .placeholder = e.g. templates/support (blank = Root)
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
    .placeholder = Short summary describing this layer (optional)…
    .aria-label = Layer summary
lanes-editor-invalid-layer-id = Layer ID must be 1–64 lowercase ASCII characters starting with a letter or digit (a-z, 0-9, ., _, -).
lanes-editor-invalid-actor-id = Character ID must be a lowercase slug (e.g. elena).
lanes-editor-actor-input =
    .placeholder = Optional character scope ID
    .aria-label = Character scope ID

# Self-Layer Editor Tab 1: System Prompts
lanes-editor-sections-hint = System prompt sections declared in ★ Self Layer: replace, append, prepend, or suppress lower layers.
lanes-editor-sections-empty = No system prompts added to ★ Self Layer yet. Click above to add one.
lanes-editor-cutout-section-badge = Masked in ★ Self Layer
lanes-editor-mask-section-heading = Suppress Matching Lower-Layer Item
lanes-editor-mask-section-input =
    .placeholder = Enter lower-layer prompt ID to suppress…
    .aria-label = Section ID to suppress
lanes-editor-mask-btn = Suppress

# Self-Layer Editor Tab 2: Triggers
lanes-editor-triggers-hint = Entries and rules injected on demand via keywords, semantic cues, or state conditions.
lanes-editor-triggers-empty = No trigger entries added to ★ Self Layer yet. Click above to add one.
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

# Self-Layer Editor Tab 3: State
lanes-state-section-title = State
lanes-state-fields-count =
    { $count ->
        [one] 1 field
       *[other] { $count } fields
    }
lanes-state-zero-badge = Stateless · 0 State Tools
lanes-state-zero-desc = No state fields or initial values declared. Sessions run without <current_state> or commit_turn_effects.
lanes-state-emergent-active-badge = State Active · Mounts commit_turn_effects
lanes-state-emergent-active-desc = State fields or initial values declared. Runtime compiles public schemas into <world_state_contract> and mounts the commit_turn_effects tool.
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
lanes-editor-initial-state-heading = Initial State (JSON)
lanes-editor-initial-state-input =
    .aria-label = Initial state JSON
lanes-editor-apply-json-btn = Validate & Apply JSON
lanes-editor-state-json-invalid = Please enter a valid JSON object (e.g. { "{ \"trust\": 20 }" }).
lanes-editor-state-json-applied = Initial state JSON applied to draft
lanes-folded-initial-state-toggle = Inspect Merged Initial State JSON

# Self-Layer Editor Tab 4: Capabilities
lanes-cap-section-title = Capabilities & Extensions
lanes-cap-tri-inherit = Inherit
lanes-cap-tri-enable = Enable
lanes-cap-tri-disable = Disable
lanes-cap-inherited-on = Inherited On

lanes-cap-drama-xml-label = Structured XML (drama-xml)
lanes-cap-drama-xml-desc = Enables <narration>/<speech> structured output format (defaults to plain Markdown when off)
lanes-cap-mechanics-label = Rules & Dice (mechanics)
lanes-cap-mechanics-desc = Mounts the resolve_mechanic tool for the model
lanes-cap-a2ui-label = Interactive UI Surfaces (a2ui)
lanes-cap-a2ui-desc = Mounts the render_a2ui tool for declarative interactive surfaces
lanes-cap-multi-actor-label = Multi-Actor Mode (multi-actor)
lanes-cap-multi-actor-desc = Runs isolated per-character child sessions
lanes-cap-cast-label = Characters (cast)
lanes-cap-cast-desc = Configures characters, avatars, accent hues, and optional user profile (0 extra tools)
lanes-cap-openings-label = Opening Branches (openings)
lanes-cap-openings-desc = Configures selectable initial messages and state overrides (0 extra tools)

lanes-multi-actor-max-label = Max characters responding per turn (maxActorsPerTurn)

lanes-cast-panel-heading = Characters & User Profile
lanes-cast-add-actor-btn = Add Character
lanes-cast-mask-inherited-btn = Mask Inherited Characters
lanes-cast-masked-notice = Inherited characters are masked in ★ Self Layer.
lanes-cast-actors-empty = No characters configured. Click "Add Character" to define profiles.
lanes-cast-actor-id-input =
    .placeholder = Character ID (e.g. aria)
    .aria-label = Character ID
lanes-cast-actor-name-input =
    .placeholder = Display name (e.g. Aria)
    .aria-label = Character display name
lanes-cast-actor-aliases-input =
    .placeholder = Aliases (comma-separated, optional)
    .aria-label = Character aliases
lanes-cast-actor-hue-input =
    .placeholder = Accent hue 0–360
    .aria-label = Character accent hue
lanes-cast-actor-avatar-input =
    .placeholder = Optional avatar URI (cas://sha256/...)
    .aria-label = Character avatar CAS URI
lanes-cast-invalid-avatar = Avatar URI must match cas://sha256/<64 lowercase hex>.
lanes-cast-hue-badge = Hue { $hue }°
lanes-cast-player-persona-heading = User Profile (playerPersona, optional)
lanes-cast-player-name-input =
    .placeholder = Display name (e.g. Investigator)
    .aria-label = User profile name
lanes-cast-player-desc-input =
    .placeholder = Profile description (optional)
    .aria-label = User profile description

lanes-openings-panel-heading = Opening Branches
lanes-openings-add-btn = Add Opening Branch
lanes-openings-mask-inherited-btn = Mask Inherited Openings
lanes-openings-masked-notice = Inherited opening branches are masked in ★ Self Layer.
lanes-openings-id-input =
    .placeholder = Branch ID (e.g. opening-default)
    .aria-label = Opening branch ID
lanes-openings-title-input =
    .placeholder = Branch title (e.g. Default Opening)
    .aria-label = Opening branch title
lanes-openings-segments-heading = Opening Segments (Narration / Speech)
lanes-openings-add-segment = Add Segment
lanes-openings-segment-kind-label = Segment kind
lanes-openings-segment-narration = Narration / Text
lanes-openings-segment-speech = Character Speech
lanes-openings-segment-char-input =
    .placeholder = Character ID
    .aria-label = Speech character ID
lanes-openings-segment-emotion-input =
    .placeholder = Emotion
    .aria-label = Speech emotion
lanes-openings-segment-text-input =
    .placeholder = Write narration or character speech Markdown…
    .aria-label = Opening segment text
lanes-openings-overrides-input =
    .placeholder = Optional stateOverrides JSON
    .aria-label = Opening stateOverrides JSON
lanes-openings-speech-char-required = Speech segments require a character ID.
lanes-openings-vrecipe-gate-desc = Opening branches apply only to projects (vrecipe); shared modules (vlayer) do not define launch entries.
lanes-openings-vrecipe-gate-btn = Switch to Project (vrecipe) & Configure Openings

# Sandbox Authoring Panel
lanes-sandbox-panel-heading = Sandbox Extensions (Scripts, Tables, Custom UI & Permissions)
lanes-sandbox-panel-desc = Configure Worker-thread scripts (resolve_mechanic), static JSON tables (ctx.tables), isolated HTML UI, and external permissions.
lanes-sandbox-scripts-heading = Sandbox Rule Scripts (scripts)
lanes-sandbox-scripts-desc = Executed in an isolated Worker thread via resolve_mechanic with ctx.dice, ctx.state, ctx.tables, and optional statePatch return.
lanes-sandbox-scripts-add = Add Script
lanes-sandbox-scripts-empty = No sandbox scripts defined on ★ Self Layer yet.
lanes-sandbox-script-id-input =
    .placeholder = Script ID (e.g. calc_check)
    .aria-label = Sandbox script ID
lanes-sandbox-script-desc-input =
    .placeholder = Short tool description for the LLM (optional)
    .aria-label = Sandbox script description
lanes-sandbox-script-code-input =
    .placeholder = const roll = ctx.dice.roll('2d20kh1 + 4'); return { total: roll.total };
    .aria-label = Sandbox script JavaScript code
lanes-sandbox-script-id-required = Script ID is required.
lanes-sandbox-script-code-required = Enter JavaScript code before running a test.
lanes-sandbox-test-args-label = Test Arguments (JSON)
lanes-sandbox-test-args-input =
    .placeholder = { "{ \"dc\": 12 }" }
    .aria-label = Script test arguments JSON
lanes-sandbox-test-run-btn = Test Script
lanes-sandbox-test-ok-badge = Ran in { $ms } ms
lanes-sandbox-test-output-label = Script Return Data
lanes-sandbox-test-state-label = Merged Next State
lanes-sandbox-test-error-badge = Script error [{ $code }]: { $message }
lanes-sandbox-masked-badge = Masked (null)
lanes-sandbox-inherited-scripts-label = Inherited scripts:

lanes-sandbox-tables-heading = Static Lookup Tables
lanes-sandbox-tables-short-hint = JSON tables via ctx.tables
lanes-sandbox-tables-desc = Static JSON tables read by scripts via ctx.tables (excluded from system prompts).
lanes-sandbox-tables-add = Add Static Table
lanes-sandbox-table-inspect-toggle = Inspect Table JSON
lanes-sandbox-tables-empty = No static lookup tables defined on ★ Self Layer yet.
lanes-sandbox-table-key-input =
    .placeholder = Table key (e.g. loot_table)
    .aria-label = Static table key
lanes-sandbox-table-json-input =
    .placeholder = { "{ \"common\": [\"item_a\", \"item_b\"] }" }
    .aria-label = Static table JSON object
lanes-sandbox-inherited-tables-label = Inherited tables:

lanes-sandbox-ui-heading = Custom HTML UI
lanes-sandbox-ui-configure-btn = Configure Custom UI
lanes-sandbox-ui-configured = Configured
lanes-sandbox-ui-desc = Renders inside an isolated iframe (sandbox="allow-scripts") communicating with public state and actions via window.Virtualism.
lanes-sandbox-ui-title-input =
    .placeholder = Custom UI title (optional)
    .aria-label = Sandbox UI title
lanes-sandbox-ui-height-input =
    .placeholder = Height px (280)
    .aria-label = Sandbox UI height in pixels
lanes-sandbox-ui-html-input =
    .placeholder = <div id="hud"></div><script>window.Virtualism.onState(s => { ... });</script>
    .aria-label = Sandbox UI HTML source
lanes-sandbox-ui-apply = Apply UI
lanes-sandbox-ui-clear = Clear UI
lanes-sandbox-ui-mode-label = Presentation Mode
lanes-sandbox-ui-mode-hud-title = Top Panel
lanes-sandbox-ui-mode-hud-desc = Fixed-height collapsible panel above the chat stream
lanes-sandbox-ui-mode-sidebar-title = Side-by-Side Split
lanes-sandbox-ui-mode-sidebar-desc = Custom panel on the left alongside the native chat stream
lanes-sandbox-ui-mode-stage-title = Fullscreen Custom UI
lanes-sandbox-ui-mode-stage-desc = Occupies the full main viewport for custom chat, input, and panel layout
lanes-sandbox-ui-stage-height-hint = Fullscreen UI fills viewport height automatically (fixed height applies to Top Panel only)
lanes-sandbox-ui-sidebar-height-hint = Side-by-side split panel fills sidebar height automatically (fixed height applies to Top Panel only)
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
lanes-sandbox-ui-preview-tab-simulator = State & Message Simulator
lanes-sandbox-ui-preview-tab-source = HTML Source
lanes-sandbox-ui-preview-simulate-label = Simulate Message (local preview, no model call)
lanes-sandbox-ui-preview-simulate-input =
    .placeholder = Enter simulated reply text to push into turns…
    .aria-label = Simulated reply text
lanes-sandbox-ui-preview-simulate-send = Push Turn
lanes-sandbox-ui-preview-state-heading = Simulated State (publicWorldState)
lanes-sandbox-ui-preview-state-empty = State is currently empty; updates from commitLocalAction appear here.
lanes-sandbox-ui-preview-action-log-heading = Recent Preview Events ({ $count })
lanes-sandbox-ui-preview-log-local-action = Local action: { $actionId }
lanes-sandbox-ui-preview-log-prompt = Prompt sent: { $prompt }
lanes-sandbox-ui-preview-log-simulated-turn = Simulated turn { $turn }
lanes-sandbox-ui-preview-source-heading = HTML Source (Read-Only)
lanes-sandbox-ui-preview-copy-html = Copy HTML
lanes-sandbox-ui-preview-copied-html = Copied HTML
lanes-sandbox-ui-inherited-badge = Inherited
lanes-sandbox-ui-inherited-desc = Active custom HTML UI is inherited from a base layer. Preview it below or load its source into this layer to override.
lanes-sandbox-ui-override-inherited-btn = Override Inherited HTML
lanes-sandbox-ui-preview-echo-narration = (Preview simulation) Received prompt from custom UI: { $prompt }
lanes-sandbox-ui-preview-turns-badge =
    { $count ->
        [one] 1 preview turn
       *[other] { $count } preview turns
    }
lanes-sandbox-ui-preview-host-chat-badge = Native Chat Box Preview
lanes-sandbox-ui-preview-host-chat-empty = No turns yet. Send a test message below or trigger sendPrompt from your custom interface.
lanes-sandbox-ui-preview-host-chat-input =
    .placeholder = Type a test message in the preview chat box…
    .aria-label = Preview chat test input
lanes-sandbox-ui-preview-host-chat-send = Send
lanes-sandbox-ui-preview-missing-bridge-notice = This custom HTML does not integrate the chat stream (snap.turns / sendPrompt); the native chat box is shown alongside it at runtime.
lanes-sandbox-ui-preview-log-cancel = Frontend requested cancelTurn()
lanes-sandbox-ui-preview-log-regenerate = Frontend requested regenerateTurn({ $turn })
lanes-sandbox-ui-stage-missing-bridge-desc = This fullscreen HTML does not reference snap.turns rendering or window.Virtualism.sendPrompt input submission; a native chat column is kept alongside it at runtime.
lanes-frontend-preview-dialog-title = Custom HTML UI Preview
lanes-frontend-preview-dialog-desc = Preview this custom HTML UI inside an isolated sandbox with viewport presets, reload, state inspection, and simulated messages.
lanes-frontend-preview-jump-editor-btn = Edit HTML Code

lanes-sandbox-perm-heading = External Permissions & User Grant (permissions)
lanes-sandbox-perm-desc = Declare and authorize persistent storage or outbound HTTPS domains for sandbox scripts.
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
lanes-sandbox-remote-inputs-desc = Bind remote download URLs and optional SHA-256 checksums for dependency layers.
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
lanes-compile-dialog-desc = Inspect the compiled system prompt, mounted tools, and public state, or test trigger activation.
lanes-runtime-pane-heading = Compile Preview
lanes-runtime-target-folded = Merged Overview
lanes-runtime-tab-lanes = Compile Preview
lanes-runtime-tab-probe = Trigger Probe
lanes-runtime-lane0-title = System Prompt Prefix
lanes-runtime-lane1-title = Output Format
lanes-runtime-lane2-title = Per-Turn Dynamic Injection
lanes-runtime-expr-markdown = Plain Markdown
lanes-runtime-expr-drama = Structured XML
lanes-runtime-multi-actor-badge = Multi-Actor · max { $max }/turn
lanes-runtime-openings-badge =
    { $count ->
        [one] 1 opening
       *[other] { $count } openings
    }
lanes-runtime-public-state-toggle = Public <current_state> Preview (secrets stripped)

# Compiled Preview & Probe
lanes-compiled-heading = Compiled System Prompt
lanes-compiled-host-badge = Host Compiled
lanes-compiled-local-badge = Local Preview
lanes-compiled-copied = Copied
lanes-compiled-empty-title = Blank Chat (No Extra Layers)
lanes-compiled-empty-desc = No system prompt layers — chat directly with the model.

# Provenance & Errors
lanes-prov-action-insert = added
lanes-prov-action-replace = replaced
lanes-prov-action-append = appended
lanes-prov-action-prepend = prepended
lanes-prov-action-patch = patched
lanes-prov-action-remove = suppressed
lanes-prov-tooltip = Origin: { $origin } → Active: { $winner } ({ $action }, { $steps } step(s))

lanes-fold-error = Layer stack error [{ $code }]: { $message }
lanes-gate-when-blocked = System prompt section "{ $blockId }" cannot use dynamic condition ({ $when }); use a trigger entry instead.
lanes-gate-macro-blocked = System prompt section "{ $blockId }" cannot use dynamic macro { $macro }; use a trigger entry or state field instead.

# Shared Section / Tool / Trigger Labels
lanes-tier0-heading = System Prompts
lanes-tier0-hint = Ordered static system prompt sections kept constant across turns.
lanes-tier0-section-count =
    { $count ->
        [one] 1 active section
       *[other] { $count } active sections
    }
lanes-prefix-tokens-badge = ~{ $tokens } tok
lanes-tier0-empty = No system prompts in this project — runs as blank chat.
lanes-tier0-add-block = Add System Prompt
lanes-tier0-block-id =
    .placeholder = Section ID (e.g. persona:tone)
    .aria-label = System prompt ID
lanes-tier0-block-title =
    .placeholder = Optional title (e.g. Response Style)
    .aria-label = System prompt title
lanes-tier0-block-content =
    .placeholder = Write static prompt instructions (dynamic macros unsupported)…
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

lanes-tools-heading = Mounted Tools
lanes-tools-zero-badge = 0 Tools
lanes-tools-zero-desc = No state, scripts, or interactive UI enabled; no extra tools mounted.
lanes-openings-heading = Opening Branches
lanes-openings-empty = No opening branches defined. Conversation begins on the first user message.
lanes-actors-heading = Characters ({ $count })

lanes-tier2-hint = Entries and rules injected on demand via keywords, semantic cues, or state guards.
lanes-tier2-when-badge = guard: { $when }
lanes-tier2-keywords-badge = keywords: { $keywords }
lanes-tier2-sticky-badge = sticky { $sticky }t
lanes-tier2-cooldown-badge = cooldown { $cooldown }t

lanes-triggers-section =
    { $count ->
        [one] 1 trigger
       *[other] { $count } triggers
    }
lanes-triggers-empty = No trigger entries in this project yet.
lanes-triggers-add = Add Trigger
lanes-trigger-channel-lore = Entry / Context
lanes-trigger-channel-rule = Rule / Constraint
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
    .placeholder = Trigger ID (e.g. entry-rain-bus)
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
    .placeholder = Context or rule text injected into the turn when triggered…
    .aria-label = Trigger content

lanes-probe-title = Trigger Probe
lanes-probe-subtitle = Enter a test message and optional state JSON to check condition guards, retrieval scores, and budget filtering.
lanes-probe-candidate-count =
    { $count ->
        [one] 1 candidate
       *[other] { $count } candidates
    }
lanes-probe-query-input =
    .placeholder = Type a test message to probe keywords, BM25, and conditions…
    .aria-label = Trigger probe test message
lanes-probe-mock-state-toggle = Mock State JSON (test state conditions)
lanes-probe-mock-state-input =
    .aria-label = Mock state JSON
lanes-probe-run-btn = Run Trigger Probe
lanes-probe-running = Probing…
lanes-probe-invalid-state = Mock state must be a valid JSON object.
lanes-probe-scorers-label = Active Scorers:
lanes-probe-budget = Injection Budget { $used } / { $limit } tok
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
lanes-diff-field-actor = Character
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
lanes-section-dialog-desc-layer = Configure metadata and static prompt text for ★ Self Layer.
lanes-section-dialog-desc-override = Write this override directly into ★ Self Layer without modifying lower base layers.
lanes-trigger-dialog-title-new = New Trigger Entry
lanes-trigger-dialog-title-edit = Edit Trigger Entry
lanes-trigger-dialog-title-override = Write Override to ★ Self Layer (Trigger)
lanes-trigger-dialog-desc-layer = Configure activation conditions, keywords, semantic cue, and injection content.
lanes-trigger-dialog-desc-override = Write this trigger override directly into ★ Self Layer without modifying lower base layers.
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
lanes-edit-dialog-field-actor = Character Scope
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
lanes-explorer-import-local = Upload Local Pack / PNG Bundle Image…
lanes-explorer-import-url = Import from URL…
lanes-explorer-new-folder = New Folder…
lanes-explorer-refresh = Refresh Explorer
lanes-explorer-new-folder-input =
    .placeholder = e.g. templates/support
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
    .title = Rename folder (F2)
lanes-explorer-file-menu-aria =
    .aria-label = More actions for "{ $title }"
    .title = More actions
lanes-explorer-action-add-base = Stack as Base
lanes-explorer-action-move = Move to Folder…
lanes-explorer-action-export-vrecipe = Export .vrecipe
lanes-explorer-action-export-vlayer = Export .vlayer
lanes-explorer-action-export-poster = Export PNG Bundle Image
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
    .placeholder = e.g. templates/support (leave blank for Root)
    .aria-label = Target folder path
lanes-move-folder-hint = Use "/" for nested directories, or leave blank to move to Root (/).
lanes-move-folder-confirm = Move

# Auto-Saving Project IDE & Pluggable Secondary Capabilities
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
lanes-local-layer-banner-desc = Owned by this project and editable in-place with auto-save.
lanes-local-publish-to-library-btn = Publish to Shared Library
lanes-local-export-vlayer-btn = Export .vlayer
lanes-local-published-notice = Published "{ $title }" to Shared Library

lanes-fork-local-title = { $title } (Project Copy)
lanes-fork-local-notice = Duplicated "{ $title }" into this project for local editing

lanes-explorer-tabs-aria = Switch explorer view
lanes-explorer-projects-heading = Projects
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
lanes-explorer-action-fork-local = Duplicate into Current Project
lanes-explorer-action-delete-project = Delete Project
lanes-explorer-action-delete-module = Delete Module

lanes-overrides-category-scripts = Scripts & UI
lanes-folded-scripts-empty = No sandbox scripts or custom HTML UI configured in this stack.
lanes-merged-sandbox-ui-empty-desc = No custom HTML UI configured for this project.
lanes-merged-configure-sandbox-ui-btn = Configure Custom HTML UI
lanes-base-readonly-scripts-empty = This external dependency defines no sandbox scripts or custom HTML UI.

lanes-cap-host-heading = Mounted Capabilities
lanes-cap-mount-btn = Mount Capability
lanes-cap-host-empty-title = No capabilities mounted
lanes-cap-host-empty-desc = Mount registered capability extensions or custom JSON configurations.
lanes-cap-source-own = Mounted Here
lanes-cap-source-inherited = Inherited
lanes-cap-source-override = Overridden Here
lanes-cap-masked-badge = Masked (Disabled Here)
lanes-cap-unmount-btn = Unmount
lanes-cap-mask-btn = Mask
lanes-cap-revert-override-btn = Revert Override
lanes-cap-restore-inherited-btn = Restore Inherited
lanes-cap-picker-title = Mount Capability
lanes-cap-picker-desc = Choose from registered capability extensions or mount a custom capability ID with JSON configuration.
lanes-cap-picker-no-registered = No capability extensions are registered.
lanes-cap-picker-recipe-recommended = For Projects
lanes-cap-picker-mounted = Mounted
lanes-cap-picker-mount-action = Mount
lanes-cap-custom-heading = Mount Custom Capability ID
lanes-cap-custom-desc = Mount a custom capability ID with JSON configuration; a generic JSON editor is provided automatically.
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
lanes-save-module-desc-local = Save this project-local layer into the Shared Library as a .vlayer module with folder and tags.
lanes-save-module-title-self = Save Self Layer as Module
lanes-save-module-desc-self = Extract prompts, triggers, state, scripts, and capabilities authored on this project's entry layer into a standalone .vlayer module.
lanes-save-module-title-copy = Save as Shared Module
lanes-save-module-desc-copy = Create a standalone .vlayer copy in the Shared Library.
lanes-save-module-field-title-label = Module Title
lanes-save-module-field-title-input =
    .placeholder = e.g. Output Formatting, Base State Schema
    .aria-label = Module title
lanes-save-module-folder-pills-label = Quick-pick folder
lanes-save-module-link-local-label = Reference this shared module in the current project after saving (replaces local layer)
lanes-save-module-link-local-hint = Removes the local layer and places the new shared module in the same stack slot.
lanes-save-module-extract-mount-label = Mount into current project stack after extracting (and clear duplicated self-layer content)
lanes-save-module-extract-mount-hint = Keeps the merged output identical while moving self-layer edits into the new shared module.
lanes-save-module-merge-deps-label = Merge included dependencies into a standalone single-layer module
lanes-save-module-merge-deps-hint = Combines this layer and its { $count } included dependencies into a self-contained .vlayer; uncheck to copy only its own patches.
lanes-save-module-payload-summary = Includes { $patches } own layer patch entries
lanes-save-module-payload-summary-merged = Merges { $deps } base dependencies + { $patches } own patch entries
lanes-save-module-submit-btn = Save as Module
lanes-save-module-notice-saved = Saved "{ $title }" to Shared Library
lanes-save-module-notice-linked = Saved "{ $title }" to Shared Library and linked it in the current project
lanes-save-module-notice-extracted = Extracted self layer into module "{ $title }" and mounted it in the project stack

lanes-local-save-as-module-btn = Save as Module…
lanes-self-save-as-module-btn = Save Self Layer as Module…
lanes-self-save-as-module-hint = Extract edits authored on this project's entry layer into a standalone module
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
    .title = Delete empty folder (Delete)
lanes-explorer-ai-image-btn = AI Image
    .aria-label = Generate an image asset with AI into the Media Library
    .title = AI Image Generation
lanes-explorer-ai-image-saved = Generated image saved to Media Library: { $uri }
lanes-explorer-ai-image-copied = Copied asset URI: { $uri }
lanes-explorer-media-heading = Media Assets
lanes-explorer-media-toggle-aria = Toggle media assets list
lanes-explorer-media-upload-btn =
    .aria-label = Upload media asset to active project
    .title = Upload media asset to active project
lanes-explorer-media-uploading = Uploading media asset…
lanes-explorer-media-uploaded = Uploaded media asset: { $label }
lanes-explorer-media-unsupported-file = Only image (PNG/JPEG/WebP/GIF/SVG) or audio files are supported
lanes-explorer-media-empty = No media assets in this project yet. Upload an image/audio file or click "AI Image" above.
lanes-explorer-media-scope-project = Project ({ $count })
lanes-explorer-media-scope-all = All ({ $total })

# Dual-Mode Studio (Agentic View & IDE View)
lanes-studio-view-mode-aria = Switch Studio view mode
lanes-studio-view-agentic = Agentic View
lanes-studio-view-engineering = IDE View
lanes-eng-nav-tabs-aria = Switch between Layer Stack and Project Files
lanes-eng-nav-layers = Layer Stack
lanes-eng-nav-files = Project Files

lanes-ws-files-heading = Project Files
lanes-ws-new-file-btn =
    .aria-label = New file
    .title = New file
lanes-ws-new-folder-btn =
    .aria-label = New folder
    .title = New folder
lanes-ws-upload-asset-btn =
    .aria-label = Upload asset into assets/uploads/
    .title = Upload image asset to project directory
lanes-ws-refresh-btn =
    .aria-label = Refresh on-disk file tree
    .title = Refresh on-disk file tree
lanes-ws-new-file-input =
    .placeholder = Relative path, e.g. ui/hud.js or prompts/rules.md
    .aria-label = New file relative path
lanes-ws-new-folder-input =
    .placeholder = Relative directory, e.g. assets/sprites
    .aria-label = New folder relative path
lanes-ws-create-confirm = Create
lanes-ws-loading = Reading workspace files…
lanes-ws-empty-tree = No files in this workspace directory yet.
lanes-ws-diagnostics-count =
    { $count ->
        [one] 1 file diagnostic
       *[other] { $count } file diagnostics
    }
lanes-ws-delete-file-aria =
    .aria-label = Delete file { $path }
    .title = Delete { $path } (Delete)
lanes-ws-delete-dir-aria =
    .aria-label = Delete folder { $path }
    .title = Delete folder { $path } and its contents (Delete)
lanes-ws-confirm-delete-file-aria =
    .aria-label = Confirm deleting file { $path }
    .title = Click again to delete { $path }
lanes-ws-confirm-delete-dir-aria =
    .aria-label = Confirm deleting folder { $path }
    .title = Click again to delete folder { $path } and all contents
lanes-ws-cancel-delete-aria =
    .aria-label = Cancel deletion
    .title = Cancel deletion
lanes-ws-delete-entry-btn = Delete File
lanes-ws-delete-confirm-btn = Confirm Delete
lanes-ws-back-to-visual-btn = Visual Form
lanes-ws-save-error = Disk save failed
lanes-ws-save-saving = Saving to disk…
lanes-ws-save-synced = Synced on disk
lanes-ws-split-preview-btn = Split Stage Preview
lanes-ws-code-editor-aria =
    .aria-label = Edit source file { $path }

lanes-agentic-project-select-aria = Select active project
lanes-agentic-new-project-btn = New Project
lanes-agentic-canvas-tabs-aria = Switch live preview canvas
lanes-agentic-tab-stage = Live Stage
lanes-agentic-tab-gallery = Cast & Assets
lanes-agentic-tab-files = Project Files
lanes-agentic-open-ui-code-btn = Open UI Source in IDE
lanes-agentic-no-ui-desc = Describe your world, cast, state mechanics, or custom frontend stage to the Studio Architect on the left. Files are written directly to disk and hot-reloaded here.
lanes-agentic-stat-actors =
    { $count ->
        [one] 1 Character
       *[other] { $count } Characters
    }
lanes-agentic-stat-state =
    { $count ->
        [one] 1 State Field
       *[other] { $count } State Fields
    }
lanes-agentic-stat-openings =
    { $count ->
        [one] 1 Opening
       *[other] { $count } Openings
    }
lanes-agentic-design-stage-prompt = Design a bespoke multi-file custom frontend stage across ui/index.html, ui/style.css, and ui/stage.js tailored to this project's world, characters, and state fields, and generate visual assets in assets/.
lanes-agentic-design-stage-btn = Ask AI to Design Custom Stage
lanes-agentic-cast-empty = No characters defined yet (cast/*.yaml). Ask the AI Architect on the left to author characters and portraits.
lanes-agentic-upload-asset-btn = Upload Asset
lanes-agentic-recent-files-heading = Recently Modified Files
lanes-agentic-open-in-ide-aria =
    .aria-label = Open { $path } in IDE View
lanes-agentic-open-in-ide-btn = Open in IDE

# 3-Column Zero-Scare Agentic Studio & Isomorphic Semantic File Tree
lanes-agentic-tree-heading = Project Structure
lanes-agentic-tree-collapse-btn =
    .aria-label = Collapse file tree
    .title = Collapse project file tree
lanes-agentic-tree-expand-btn =
    .aria-label = Expand file tree
    .title = Expand project file tree

lanes-semantic-dir-prompts = Prompts
lanes-semantic-dir-cast = Characters
lanes-semantic-dir-openings = Openings
lanes-semantic-dir-lore = Lore Entries
lanes-semantic-dir-triggers = Triggers
lanes-semantic-dir-tables = Data Tables
lanes-semantic-dir-scripts = Rule Scripts
lanes-semantic-dir-ui = Interactive UI
lanes-semantic-dir-assets = Assets
lanes-semantic-dir-sublayers = Sub-Modules

lanes-semantic-file-manifest = Project Overview
lanes-semantic-file-state = State Variables
lanes-semantic-file-player = Player Persona
lanes-semantic-file-ui-entry = Main UI Entry
lanes-semantic-file-ui-style = UI Stylesheet
lanes-semantic-file-ui-logic = UI Logic

lanes-visual-ask-ai-btn = Ask AI
lanes-visual-manifest-subtitle = Configure project title, summary, tags, included modules, and AI art style
lanes-visual-manifest-title-label = Project Title
lanes-visual-manifest-summary-label = Project Summary
lanes-visual-manifest-summary-input =
    .placeholder = Summarize the setting, tone, and core interaction…
    .aria-label = Project summary
lanes-visual-manifest-tags-label = Tags
lanes-visual-manifest-tag-input =
    .placeholder = Add tag + Enter…
    .aria-label = Add tag
lanes-visual-art-direction-heading = AI Art Style & Default Aspect Ratio
lanes-visual-art-direction-desc = Shared visual style prompt used across generated avatars and scene illustrations
lanes-visual-art-style-input =
    .placeholder = e.g. Clean modern illustration, crisp sci-fi telemetry blueprint, painterly fantasy…
    .aria-label = Global visual art style prompt
lanes-visual-includes-heading = Included Shared Modules
lanes-visual-includes-add-btn = Add Module…
lanes-visual-includes-empty = No shared modules mounted yet. Click "Add Module…" to pick from the Module Library.
lanes-visual-ai-manifest-input =
    .placeholder = Tell the AI what prompts, characters, state variables, or UI features to add…
    .aria-label = Send project-level instruction to AI

lanes-visual-prompt-subtitle = Always-on core instructions, world rules, and writing tone (auto-saved)
lanes-visual-prompt-content-aria = Core prompt body
lanes-visual-ai-prompt-input =
    .placeholder = e.g. Tighten the narrative pacing or clarify interaction rules…
    .aria-label = Ask AI to refine this prompt section

lanes-visual-lore-subtitle = Context entry recalled automatically when matching keywords appear
lanes-visual-trigger-rule-subtitle = Directive activated dynamically when state conditions hold
lanes-visual-channel-lore = Lore Entry
lanes-visual-channel-rule = Conditional Trigger
lanes-visual-anchor-input =
    .placeholder = Keyword + Enter…
    .aria-label = Add trigger keyword
lanes-visual-lore-content-label = Entry Content
lanes-visual-ai-lore-input =
    .placeholder = e.g. Expand with richer details and matching trigger keywords…
    .aria-label = Ask AI to expand this lore or trigger entry

lanes-visual-cast-upload-avatar = Upload Avatar
lanes-visual-cast-ai-avatar = AI Avatar
lanes-visual-cast-name-label = Character Name
lanes-visual-cast-aliases-label = Titles & Aliases (comma-separated)
lanes-visual-cast-aliases-input =
    .placeholder = e.g. Ship AI, Guide, Shopkeeper
lanes-visual-cast-persona-label = Background, Personality & Voice
lanes-visual-cast-persona-input =
    .placeholder = Describe role, personality traits, speaking habits, and motives…
lanes-visual-ai-cast-input =
    .placeholder = e.g. Enrich their speaking habits and generate a matching avatar…
    .aria-label = Ask AI to update this character

lanes-visual-player-subtitle = Default player name and identity in the experience
lanes-visual-player-name-label = Player Name
lanes-visual-player-desc-label = Identity & Background

lanes-visual-opening-subtitle = Opening scene prose shown at the start of a session (Markdown supported)
lanes-visual-opening-title-label = Opening Title
lanes-visual-opening-mode-segments-btn = Switch to Multi-Speaker Segments
lanes-visual-opening-mode-prose-btn = Merge into Plain Opening Text
lanes-visual-seg-narration = Narration
lanes-visual-seg-speech = Dialogue
lanes-visual-seg-speaker-aria = Choose speaking character
lanes-visual-seg-text-aria = Opening prose content
lanes-visual-add-narration-btn = Add Narration
lanes-visual-add-speech-btn = Add Dialogue
lanes-visual-ai-opening-input =
    .placeholder = e.g. Refine the opening atmosphere and end on an inviting hook…
    .aria-label = Ask AI to rewrite or polish this opening

lanes-visual-state-subtitle = Variables, counters, and flags tracked automatically across turns
lanes-visual-state-empty = No state variables defined yet. Add one below or ask the AI to design them.
lanes-visual-state-kind-integer = Integer
lanes-visual-state-kind-number = Number
lanes-visual-state-kind-string = Text
lanes-visual-state-kind-boolean = Toggle
lanes-visual-state-kind-collection = Collection
lanes-visual-state-kind-object = Group
lanes-visual-state-desc-input =
    .placeholder = Variable purpose (e.g. HP, rapport, reactor power)
    .aria-label = State variable description
lanes-visual-state-complex-count =
    { $count ->
        [one] 1 initial item
       *[other] { $count } initial items
    }
lanes-visual-state-new-key-input =
    .placeholder = Variable key (e.g. hp)
    .aria-label = New state variable key
lanes-visual-state-new-kind-aria = Choose variable type
lanes-visual-state-add-btn = Add Variable
lanes-visual-ai-state-input =
    .placeholder = e.g. Design core stats and inventory tracking variables…
    .aria-label = Ask AI to design or update state variables

lanes-visual-table-id-col = Entry
lanes-visual-table-new-row-input =
    .placeholder = New entry key…
    .aria-label = New row key
lanes-visual-table-add-row-btn = Add Row
lanes-visual-table-empty = No entries in this table yet.
lanes-visual-table-subtitle = Structured data table readable by rule scripts and custom UI
lanes-visual-ai-table-input =
    .placeholder = e.g. Populate 5 starter records in this data table…
    .aria-label = Ask AI to populate or edit this table

lanes-visual-script-subtitle = Deterministic calculation & check script (simulate outcomes below)
lanes-visual-script-purpose-heading = What This Rule Does
lanes-visual-script-no-desc = Runs dice rolls or state calculations during turns. Click "Test Rule" below to simulate an outcome.
lanes-visual-script-params-heading = Test Inputs (Optional)
lanes-visual-script-add-param-btn = Add Input
lanes-visual-script-param-key-input =
    .placeholder = Input name (e.g. dc)
    .aria-label = Test input name
lanes-visual-script-param-val-input =
    .placeholder = Test value (e.g. 12)
    .aria-label = Test input value
lanes-visual-script-run-btn = Test Rule
lanes-visual-script-outcome-heading = Simulated Outcome
lanes-visual-ai-script-input =
    .placeholder = Tell the AI how to adjust this rule (e.g. tune difficulty curve or add critical bonus)…
    .aria-label = Ask AI to modify this rule script

lanes-visual-ai-ui-input =
    .placeholder = Tell the AI how to adjust this interface (e.g. larger font, cleaner layout, new color palette)…
    .aria-label = Ask AI to refine this interactive interface

lanes-visual-media-replace-btn = Replace File
lanes-visual-media-regenerate-btn = Regenerate with AI
lanes-visual-ai-media-input =
    .placeholder = e.g. Generate a new variant based on this asset or apply it to the UI…
    .aria-label = Ask AI to edit or use this media asset

lanes-visual-fallback-doc-subtitle = Project Document
lanes-visual-fallback-data-subtitle = Structured Data View
lanes-visual-fallback-data-ai-managed = This file uses custom multi-level structure. Describe any change below and the AI will update it safely.
lanes-visual-fallback-module-desc = This is a custom code module. You never need to read or write code here—simply tell the AI on the left what behavior you want, or switch to IDE View in the top bar for direct file editing.
lanes-visual-fallback-module-explain-prompt = Explain in plain, non-technical language what this module does in my project.
lanes-visual-fallback-module-explain-btn = Ask AI What This Does
lanes-visual-ai-module-input =
    .placeholder = Tell the AI how you want to change this extension module…
    .aria-label = Ask AI to update this extension module

# Workspace Projects & Modules Popover + Cross-Genre Project Templates
lanes-catalog-popup-btn = Projects & Modules
    .aria-label = Open Projects & Modules panel
    .title = Switch project, start from template, or mount shared modules
lanes-catalog-popup-title = Projects & Module Library
lanes-catalog-popup-subtitle = Switch active project, start from a genre template, or mount reusable modules

lanes-tpl-dialog-title = New Project · Choose Starter Template
lanes-tpl-dialog-subtitle = Start from a clean blank project or a full-featured cross-genre starter template
lanes-tpl-title-label = Project Title (optional, defaults to template title)
lanes-tpl-title-input =
    .placeholder = Enter custom project title…
    .aria-label = New project title
lanes-tpl-create-btn = Create & Open Project
lanes-tpl-creating-btn = Creating…

lanes-tpl-blank-title = Blank Project
lanes-tpl-blank-genre = Minimal Start
lanes-tpl-blank-desc = Initializes only a clean project manifest and prompts folder without extra files.
lanes-tpl-blank-default-name = Untitled Project
lanes-onboarding-blank-card-default-name = Untitled Story Card
lanes-agentic-blank-card-callout-title = Your blank story card is ready — no forms required
lanes-agentic-blank-card-callout-desc = Just describe your world, characters, opening scene, or desired interface to the AI on the left. As you chat, generated characters, story settings, and custom interactive interfaces will appear live right here.

lanes-tpl-companion-title = Late-Night Breeze & Hot Cocoa
lanes-tpl-companion-genre = Companion · Sidebar Note UI
lanes-tpl-companion-desc = Modern slice-of-life 1v1 companion with character profile, prose opening, rapport & mood state, memory lore, and sidebar note card UI.
lanes-tpl-companion-default-name = Late-Night Breeze & Hot Cocoa

lanes-tpl-scifi-title = Deep-Space Beacon: USV Helios
lanes-tpl-scifi-genre = Hard Sci-Fi · Full-Stage Bridge Terminal
lanes-tpl-scifi-desc = Deep-space ship crisis terminal with hull/reactor/O2 telemetry, low-power trigger, signal data table, power-reroute script, and full-stage bridge UI.
lanes-tpl-scifi-default-name = Deep-Space Beacon: USV Helios

lanes-tpl-ancient-title = Misty Canal: Night Barge Mystery
lanes-tpl-ancient-genre = Classical Mystery · Full-Stage Dossier UI
lanes-tpl-ancient-desc = Rainy night canal investigation with multi-character questioning, watch countdown & clues, lore entries, evidence table, cabin inspection script, and scroll stage UI.
lanes-tpl-ancient-default-name = Misty Canal: Night Barge Mystery

lanes-tpl-dnd-title = Ember Tavern & Dragonbone Keep
lanes-tpl-dnd-genre = Fantasy D&D · Top Character & D20 HUD
lanes-tpl-dnd-desc = D&D 5e dungeon crawl with DM guide, rogue companion & player sheet, encounter table, D20 advantage/disadvantage skill check script, and top adventure HUD.
lanes-tpl-dnd-default-name = Ember Tavern & Dragonbone Keep

# Workspace Git Triggers & Notices
lanes-studio-git-btn = Git
    .aria-label = Open Version Control
    .title = Open project version control and snapshot history
lanes-studio-git-head-label = HEAD
lanes-studio-git-dirty-count-aria =
    { $count ->
        [one] 1 unsaved version change
       *[other] { $count } unsaved version changes
    }
lanes-studio-git-restored-notice = Workspace files restored from version history
lanes-ws-rename-entry-aria =
    .aria-label = Rename { $path }
    .title = Rename { $path } (F2)
lanes-ws-rename-input =
    .aria-label = New name for { $path }; Enter to confirm, Esc to cancel
lanes-explorer-confirm-delete-aria =
    .aria-label = Confirm deleting "{ $title }"
    .title = Click again to delete "{ $title }" (Esc to cancel)
lanes-shortcut-key-delete = Del
