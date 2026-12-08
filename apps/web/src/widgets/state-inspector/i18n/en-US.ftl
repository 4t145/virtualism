# Conversation inspector widget localization (en-US)
inspector-title = Conversation Inspector
inspector-tab-observability = Observability
inspector-tab-state = State
inspector-tab-extensions = HUD
inspector-empty = No public world state fields in this session yet.
inspector-observability-empty = Activate a session to inspect Prefix KV Cache hit rates and turn trigger telemetry.
inspector-zero-state-chip = Pure Chat
inspector-zero-state-title = Pure Conversation Mode (Zero-State)
inspector-zero-state-desc = This session declares no state tracking fields and runs with zero tool overhead. Prefix KV Cache waterlines and trigger recall telemetry remain live in the Observability tab.
inspector-zero-state-goto-obs = Open Observability Tab
inspector-changes-badge =
    { $count ->
        [one] 1 change
       *[other] { $count } changes
    }
inspector-clear-highlights = Clear Highlights
inspector-pending-heading = Pending Local Actions
inspector-change-added = Added
inspector-change-removed = Removed
inspector-extensions-empty = Plugins and A2UI HUD panels can mount via the tavern.sidebar.right slot.
