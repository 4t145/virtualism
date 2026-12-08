# Prompt Composer Studio localization (en-US)
lanes-board-no-layers = No prompt layers available yet. Import a bundle from the Layer Shelf first.
lanes-board-save-error = Action failed: { $message }

# Top Studio Bar
lanes-studio-editing-recipe = Editing Recipe: { $title }
lanes-studio-unsaved-badge = Unsaved edits
lanes-studio-saved-badge = Saved
lanes-studio-detach-recipe = New Mix
lanes-studio-detach-recipe-aria =
    .aria-label = Detach from current recipe while keeping the active stack
    .title = Detach from current recipe and keep stack as a new mix
lanes-studio-draft-title = Custom Layer Mix
lanes-studio-draft-modified = Unsaved inline tweaks
lanes-studio-identity-title = Identity · 0-Layer Pure Mode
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
lanes-studio-save-recipe-btn = Save Recipe
lanes-studio-update-recipe-btn = Save Recipe

# Save Recipe Dialog
lanes-save-dialog-title-create = Save My Recipe
lanes-save-dialog-title-update = Save Recipe & Changes
lanes-save-dialog-desc = Persist the active layer stack and inline tweaks as a reusable Recipe layer you can reopen, launch, or export anytime.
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
    .placeholder = e.g. Late-Night Rainy Lin Wan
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
lanes-recipe-deleted-notice = Deleted recipe "{ $title }"
lanes-tweak-saved = Saved tweak "{ $title }" and pushed it onto the stack top

# Left Pane: Saved Recipes, Active Stack, Layer Catalog
lanes-recipes-heading = Saved Recipes
lanes-recipes-count = { $count }
lanes-recipes-deps-badge =
    { $count ->
        [one] 1 layer
       *[other] { $count } layers
    }
lanes-recipes-editing-tag = Editing
lanes-recipes-load-aria =
    .aria-label = Load recipe "{ $title }" into Composer for editing
lanes-recipes-delete-aria =
    .aria-label = Delete recipe "{ $title }"

lanes-stack-clear-identity = Reset to Id
lanes-stack-start-session = Start Session from Stack
lanes-stack-start-identity = Start Identity Session (0 Layers)
lanes-stack-launching = Starting session…
lanes-stack-heading =
    { $count ->
        [0] Active Stack (0 layers)
        [one] Active Stack (1 layer)
       *[other] Active Stack ({ $count } layers)
    }
lanes-stack-lww-hint = Top wins · Last-Write-Wins
lanes-stack-identity-badge = Id
lanes-stack-identity-title = Monoid Identity Element (0-Layer Pure Mode)
lanes-stack-identity-desc = 0 sections · 0 triggers · 0 tools. Add layers from the catalog below or start pure native model chat.
lanes-stack-draft-label = Top Inline Tweaks
lanes-stack-draft-unsaved-tag = Unsaved
lanes-stack-draft-recipe-tag = Recipe inline
lanes-stack-top-wins = Top · Wins
lanes-stack-reset-draft = Discard
lanes-stack-role-explicit = Explicit
lanes-stack-role-included = Included
lanes-stack-role-included-by = Included by { $parents }
lanes-stack-move-higher =
    .aria-label = Raise stack precedence (move higher)
    .title = Move higher (overrides lower layers)
lanes-stack-move-lower =
    .aria-label = Lower stack precedence (move lower)
    .title = Move lower
lanes-stack-remove-layer =
    .aria-label = Remove layer from stack

lanes-catalog-heading = Layer Catalog
lanes-catalog-filter-all = All
lanes-catalog-filter-persona = Persona
lanes-catalog-filter-story = Story
lanes-catalog-filter-lore-rules = Lore & Rules
lanes-catalog-filter-tweak = Tweaks
lanes-catalog-add-btn = Add
lanes-catalog-in-stack = Stacked
lanes-catalog-empty = No layers in this category yet.
lanes-catalog-item-meta = { $sections } sec · { $triggers } trig

lanes-archetype-persona = Persona
lanes-archetype-lore = Lore
lanes-archetype-rules = Rules
lanes-archetype-preset = Preset
lanes-archetype-story = Story
lanes-archetype-tweak = Tweak
lanes-archetype-recipe = Recipe

# Right Pane Tabs & Compiled Preview
lanes-tab-overview = Three-Lane Overview
lanes-tab-probe = Trigger Probe Lab
lanes-tab-compiled = Compiled Prefix Preview
lanes-tier2-open-probe-btn = Test in Probe Lab
lanes-probe-subtitle = Enter mock player input and optional world state to test guard predicates, hybrid retrieval scores, and tail token budgets.
lanes-compiled-heading = Compiled Tier 0 Static System Prefix
lanes-compiled-host-badge = Host Compiled
lanes-compiled-local-badge = Local Preview
lanes-compiled-copied = Copied
lanes-compiled-empty-title = Empty Static Prefix (0-Layer Identity Mode)
lanes-compiled-empty-desc = No system prompt is injected — the model responds in pure native chat mode. Add layers from the catalog on the left to compose.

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

# Lane 0: Tier 0 Static Prefix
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

# Lane 1: Capabilities & Emergent Tools
lanes-lane1-heading = Lane 1 · Capabilities & Tool Contract
lanes-lane1-hint = Toggle drama XML protocol, mechanics, A2UI, and multi-actor rooms with emergent zero-tool scoping
lanes-cap-section-title = Cordis Runtime Capabilities
lanes-cap-active-count = { $count } enabled
lanes-cap-drama-xml-label = Structured Drama XML (drama-xml)
lanes-cap-drama-xml-desc = Off uses natural Markdown replies; On activates <narration>/<speech> scene protocol
lanes-cap-mechanics-label = Narrative Mechanics & Dice (mechanics)
lanes-cap-mechanics-desc = Exposes the resolve_mechanic tool to the model
lanes-cap-a2ui-label = Generative UI Surfaces (a2ui)
lanes-cap-a2ui-desc = Exposes the dedicated render_a2ui tool to render interactive A2UI surfaces
lanes-cap-multi-actor-label = Multi-Actor Room (multi-actor)
lanes-cap-multi-actor-desc = Runs isolated per-actor child sessions for group roleplay
lanes-tools-heading = Emergent Tool Contract
lanes-tools-zero-badge = 0 Tools (Pure Conversation)
lanes-tools-zero-desc = No state fields, mechanics, or A2UI enabled — zero tool schema overhead for natural chat.
lanes-tools-active-desc =
    { $count ->
        [one] 1 core tool exposed by active capabilities & state contract.
       *[other] { $count } core tools exposed by active capabilities & state contract.
    }
lanes-openings-heading = Folded Openings
lanes-openings-empty = No preset opening scenes — conversation starts immediately on the first user message.
lanes-actors-heading = Mounted Actors ({ $count })

# Lane 2: Ephemeral Triggers & Homomorphic State
lanes-tier2-heading = Lane 2 · Dynamic Triggers & State
lanes-tier2-hint = Hybrid anchor + BM25 + vector triggers and homomorphic world state contract
lanes-tier2-when-badge = guard: { $when }
lanes-tier2-keywords-badge = anchors: { $keywords }
lanes-tier2-sticky-badge = sticky { $sticky }t
lanes-tier2-cooldown-badge = cooldown { $cooldown }t

lanes-triggers-section = Folded Triggers ({ $count })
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

lanes-probe-title = Live Hybrid Trigger Probe
lanes-probe-candidate-count =
    { $count ->
        [one] 1 candidate
       *[other] { $count } candidates
    }
lanes-probe-query-input =
    .placeholder = Type a test message (e.g. "It is raining again, like waiting for the last bus")…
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

lanes-state-section-title = Homomorphic State Contract
lanes-state-fields-count =
    { $count ->
        [one] 1 field
       *[other] { $count } fields
    }
lanes-state-zero-badge = Zero-State
lanes-state-zero-desc = No state fields declared — runs in zero-state pure conversation mode without <current_state>.
lanes-state-visibility-public = Public
lanes-state-visibility-secret = Secret
