# Library page localization (en-US)
library-title = Prompt Layer Shelf
library-subtitle = Homogeneous Layer Monoid: launch any layer in one click, compose arbitrary multi-layer stacks, or start a 0-layer Identity chat
library-action-identity-chat = 0-Layer Pure Chat (Id)
library-open-canvas = Open Composer
library-filter-all = All ({ $count })
library-filter-recipe = My Recipes ({ $count })
library-filter-persona = Companion & Persona ({ $count })
library-filter-story = Story Modules ({ $count })
library-filter-lore-rules = Lore & Rules ({ $count })
library-filter-tweak = Tweaks ({ $count })

library-stack-tray-title =
    { $count ->
        [one] Active Composition Stack (1 layer · Top wins)
       *[other] Active Composition Stack ({ $count } layers · Top wins)
    }
library-stack-tray-summary = Folded: { $sections } sections · { $triggers } triggers · { $tools } tools
library-stack-move-earlier =
    .aria-label = Move toward stack bottom (lower precedence)
    .title = Move lower
library-stack-move-later =
    .aria-label = Move toward stack top (higher precedence)
    .title = Move higher (overrides earlier layers)
library-stack-open-canvas = Open in Composer
library-stack-launch-btn = Start Chat from Stack
library-stack-clear-btn = Clear Stack

library-archetype-persona = Persona
library-archetype-story = Story
library-archetype-lore = Lore
library-archetype-rules = Rules
library-archetype-preset = Preset
library-archetype-tweak = Tweak
library-archetype-recipe = Recipe

library-layer-pure-chat = Natural Markdown · 0 Tools
library-layer-drama-tools = Drama XML · { $tools } Tools
library-layer-markdown-tools = Natural Markdown · { $tools } Tools
library-layer-multi-actor = Multi-Actor Room
library-layer-stats = Sections: { $sections } · Triggers: { $triggers } · Deps: { $includes }
library-layer-includes-list = Includes: { $deps }
library-layer-stack-add = Add to Stack
library-layer-stack-pos = In Stack #{ $order }
library-layer-inspect-canvas = Open in Composer
library-layer-edit-recipe = Edit Recipe
library-layer-start-chat = Start Chat
library-empty-layers = No prompt layers match this filter yet. Drop a .vtavern or Polyglot PNG bundle above to import.
library-pending-trust-banner =
    { $count ->
        [one] 1 executable plugin package awaiting security approval
       *[other] { $count } executable plugin packages awaiting security approval
    }
library-pending-trust-review = Review Trust
library-opening-select-label = Opening Scene
library-export-vtavern = .vtavern
library-export-poster = Poster PNG
library-item-version = { $id } · v{ $version }
library-error-banner = Action failed: { $message }
