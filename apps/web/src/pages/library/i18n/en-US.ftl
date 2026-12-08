# Library page localization (en-US)
library-title = Layer & Asset Library
library-subtitle = Launch 1v1 companion personas or composite stories in one click, stack extra lore/tweak layers, and import/export .vtavern or Polyglot PNG cards
library-tab-layers = Layers & Presets ({ $count })
library-tab-scenarios = Scenarios ({ $count })
library-tab-characters = Characters ({ $count })
library-tab-worlds = Worlds ({ $count })
library-tab-overlays = Overlays ({ $count })
library-filter-all = All ({ $count })
library-filter-persona = Companion & Persona ({ $count })
library-filter-story = Story Modules ({ $count })
library-filter-lore-rules = Lore & Rules ({ $count })
library-filter-tweak = Local Tweaks ({ $count })
library-open-canvas = Compose in Canvas
library-extra-stack-label =
    { $count ->
        [one] 1 extra layer queued on top:
       *[other] { $count } extra layers queued on top:
    }
library-extra-stack-clear = Clear Stack
library-archetype-persona = Companion / Persona
library-archetype-story = Story Module
library-archetype-lore = Lore / Memory
library-archetype-rules = Rules
library-archetype-preset = Preset
library-archetype-tweak = Local Tweak
library-layer-pure-chat = Natural Markdown · 0 Tools
library-layer-drama-tools = Drama XML · { $tools } Tools
library-layer-markdown-tools = Natural Markdown · { $tools } Tools
library-layer-stats = Sections: { $sections } · Triggers: { $triggers } · Deps: { $includes }
library-layer-stack = Stack
library-layer-unstack = Stacked
library-layer-start-chat = Start Chat
library-empty-layers = No prompt layers match this filter yet. Drop a bundle above to import.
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
