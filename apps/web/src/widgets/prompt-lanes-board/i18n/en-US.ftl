# Three-lane Layer Algebra prompt canvas localization (en-US)
lanes-board-select-world = Select World to Arrange
lanes-board-no-world = No worlds imported yet. Import a bundle from the Library first.
lanes-board-no-layers = No prompt layers available yet. Import a bundle from the Library first.
lanes-board-overlay-id-input =
    .placeholder = Overlay ID (e.g. custom-headcanon)
    .aria-label = Overlay identifier
lanes-board-overlay-title-input =
    .placeholder = Overlay title (e.g. Personal Headcanon)
    .aria-label = Overlay title
lanes-board-save-overlay = Save as Overlay
lanes-board-saved-overlay = Saved board changes cleanly as overlay "{ $title }"
lanes-board-save-error = Action failed: { $message }

lanes-stack-select-base = Base Entry Layer
lanes-stack-add-extra-label = Stack Extra Layer
lanes-stack-add-extra-placeholder = Pick a layer to stack on top…
lanes-stack-add-extra-btn = Stack
lanes-stack-start-session = Start Session from Stack
lanes-stack-launching = Starting session…
lanes-stack-heading =
    { $count ->
        [one] Linearized Layer Stack (1 layer)
       *[other] Linearized Layer Stack ({ $count } layers)
    }
lanes-stack-lww-hint = Top wins (Last-Write-Wins) · Bottom dependencies load first
lanes-stack-draft-label = Unsaved Canvas Tweak Draft (Top Preview)
lanes-stack-top-wins = Top · Wins
lanes-stack-reset-draft = Discard Draft
lanes-stack-role-base = Base Entry
lanes-stack-role-extra = Stacked
lanes-stack-role-included = Included Dep
lanes-stack-move-higher =
    .aria-label = Raise stack precedence (move higher)
    .title = Move higher (overrides lower layers)
lanes-stack-move-lower =
    .aria-label = Lower stack precedence (move lower)
    .title = Move lower
lanes-stack-remove-extra =
    .aria-label = Remove layer from stack
lanes-stack-save-tweak = Save Local Tweak Layer
lanes-tweak-id-input =
    .placeholder = Tweak layer ID (e.g. late-night-tweak)
    .aria-label = Tweak layer identifier
lanes-tweak-title-input =
    .placeholder = Tweak title (e.g. Personal Headcanon)
    .aria-label = Tweak layer title
lanes-tweak-saved = Saved local tweak layer "{ $title }" and stacked it on top

lanes-archetype-persona = Persona
lanes-archetype-lore = Lore
lanes-archetype-rules = Rules
lanes-archetype-preset = Preset
lanes-archetype-story = Story
lanes-archetype-tweak = Tweak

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

lanes-tier0-heading = Tier 0 · Static Prefix Sections
lanes-tier0-hint = Folded static prefix blocks sorted by (order, id) with full provenance lineage
lanes-tier0-section-count =
    { $count ->
        [one] 1 active section
       *[other] { $count } active sections
    }
lanes-prefix-tokens-badge = Est. Prefix ~{ $tokens } tok
lanes-tier0-empty = No static prefix sections in this stack (Identity Layer: pure native model chat).
lanes-tier0-characters-heading = Character Core Personas ({ $count })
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

lanes-tier1-heading = Tier 1 · Append-Only Ledger
lanes-tier1-hint = Read-only turn history and 5-part literary compaction checkpoints
lanes-tier1-turns =
    { $count ->
        [one] 1 recorded turn
       *[other] { $count } recorded turns
    }
lanes-tier1-checkpoints-empty = No literary compaction checkpoints yet.

lanes-lane1-heading = Lane 1 · Capabilities & Tool Contract
lanes-lane1-hint = Toggle structured drama XML, mechanics, A2UI & multi-actor; zero ceremony when unused
lanes-cap-section-title = Cordis Runtime Capabilities
lanes-cap-active-count = { $count } active
lanes-cap-drama-xml-label = Structured Drama XML (drama-xml)
lanes-cap-drama-xml-desc = Off = natural Markdown chat; On = <narration>/<speech> theatrical protocol
lanes-cap-mechanics-label = Narrative Mechanics (mechanics)
lanes-cap-mechanics-desc = Exposes resolve_mechanic dice & clue tools to the model
lanes-cap-a2ui-label = Generative A2UI Surfaces (a2ui)
lanes-cap-a2ui-desc = Allows interactive UI surfaces via commit_turn_effects
lanes-cap-multi-actor-label = Multi-Actor Theater (multi-actor)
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

lanes-tier2-heading = Lane 2 · Triggers, State & Live Probe
lanes-tier2-hint = Hybrid anchor + BM25 + vector triggers, homomorphic state contract, and real-time probe
lanes-tier2-lore-section = Lore Entries ({ $count })
lanes-tier2-rules-section = Rule Blocks ({ $count })
lanes-tier2-add-lore = Add Lore
lanes-tier2-add-rule = Add Rule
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

lanes-action-move-up =
    .aria-label = Move block up
lanes-action-move-down =
    .aria-label = Move block down
lanes-action-promote-tier0 = Promote to Tier 0
lanes-action-demote-tier2 = Demote to Tier 2
lanes-action-drag-handle =
    .aria-label = Drag block across lanes
