# Library page localization (en-US)
library-title = Asset & Scenario Workshop
library-subtitle = Import .vtavern bundles or Polyglot PNG posters, manage worlds, characters, scenarios, and local overlays
library-tab-scenarios = Scenarios ({ $count })
library-tab-characters = Characters ({ $count })
library-tab-worlds = Worlds ({ $count })
library-tab-overlays = Overlays ({ $count })
library-pending-trust-banner =
    { $count ->
        [one] 1 executable plugin package awaiting security approval
       *[other] { $count } executable plugin packages awaiting security approval
    }
library-pending-trust-review = Review Trust
library-opening-select-label = Opening Scene
library-start-session = Start Session
library-export-vtavern = Export .vtavern
library-export-poster = Export Polyglot PNG
library-empty-scenarios = No scenarios imported yet. Drop a bundle above to get started.
library-empty-characters = No character cards imported yet.
library-empty-worlds = No worlds imported yet.
library-empty-overlays = No local overlays saved yet.
library-world-stats = Tier 0: { $tier0 } · Lore: { $lore } · Rules: { $rules }
library-character-sprites =
    { $count ->
        [one] 1 emotion sprite
       *[other] { $count } emotion sprites
    }
library-overlay-meta = Priority { $priority } · { $patches } patches
library-item-version = { $id } · v{ $version }
library-error-banner = Action failed: { $message }
