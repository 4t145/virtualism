# Three-lane prompt canvas board localization (en-US)
lanes-board-select-world = Select World to Arrange
lanes-board-no-world = No worlds imported yet. Import a bundle from the Library first.
lanes-board-overlay-id-input =
    .placeholder = Overlay ID (e.g. custom-headcanon)
    .aria-label = Overlay identifier
lanes-board-overlay-title-input =
    .placeholder = Overlay title (e.g. Personal Headcanon)
    .aria-label = Overlay title
lanes-board-save-overlay = Save as Overlay
lanes-board-saved-overlay = Saved board changes cleanly as overlay "{ $title }"
lanes-board-save-error = Failed to save overlay: { $message }

lanes-gate-when-blocked = Blocked: Block "{ $blockId }" declares a dynamic predicate ({ $when }) and cannot enter Tier 0 without invalidating the Prefix KV Cache.
lanes-gate-macro-blocked = Blocked: Block "{ $blockId }" contains dynamic macro { $macro } and cannot enter Tier 0 without busting prefix cache hits on every turn.

lanes-tier0-heading = Tier 0 · Pinned Static Prefix
lanes-tier0-hint = Static blocks only — preserves byte-stable Prefix KV Cache hits across turns
lanes-tier0-characters-heading = Character Core Personas ({ $count })
lanes-tier0-add-block = Add Static Block
lanes-tier0-block-id =
    .placeholder = Block ID (e.g. world-tone)
    .aria-label = Static block ID
lanes-tier0-block-content =
    .placeholder = Write static world axioms (dynamic macros forbidden)…
    .aria-label = Static block content

lanes-tier1-heading = Tier 1 · Append-Only Ledger
lanes-tier1-hint = Read-only turn history and 5-part literary compaction checkpoints
lanes-tier1-turns =
    { $count ->
        [one] 1 recorded turn
       *[other] { $count } recorded turns
    }
lanes-tier1-checkpoints-empty = No literary compaction checkpoints yet.

lanes-tier2-heading = Tier 2 · Ephemeral Tail
lanes-tier2-hint = Keyword/predicate lore entries and dynamic rules, auto-elided after each turn
lanes-tier2-lore-section = Lore Entries ({ $count })
lanes-tier2-rules-section = Rule Blocks ({ $count })
lanes-tier2-add-lore = Add Lore
lanes-tier2-add-rule = Add Rule
lanes-tier2-when-badge = when: { $when }
lanes-tier2-keywords-badge = keywords: { $keywords }
lanes-tier2-sticky-badge = sticky { $sticky }t
lanes-tier2-cooldown-badge = cooldown { $cooldown }t

lanes-action-move-up =
    .aria-label = Move block up
lanes-action-move-down =
    .aria-label = Move block down
lanes-action-promote-tier0 = Promote to Tier 0
lanes-action-demote-tier2 = Demote to Tier 2
lanes-action-drag-handle =
    .aria-label = Drag block across lanes
