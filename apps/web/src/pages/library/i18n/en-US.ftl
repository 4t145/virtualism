# Library page localization (en-US)
library-title = Layer Shelf
library-subtitle = Launch standalone playable experiences in one click, or open modular layer bricks in the Layer Studio for editing and stacking
library-action-new-layer = New Layer
library-action-identity-chat = Pure Native Chat
library-open-canvas = Open Layer Studio

library-filter-all = All ({ $count })
library-filter-playable = Playable ({ $count })
library-filter-bricks = Modular Bricks ({ $count })
library-filter-persona = Personas ({ $count })
library-filter-world-rules = Worlds & Rules ({ $count })
library-filter-tweak-recipe = Tweaks & Recipes ({ $count })

library-section-playable-title = Playable Experiences
library-section-playable-desc = Complete standalone experiences ready to launch directly, or open in the Layer Studio to edit and compose further.
library-section-bricks-title = Modular Layer Bricks
library-section-bricks-desc = Reusable personas, worlds, rulesets, and patches designed for direct editing and stacking into any mix in the Studio.
library-section-count =
    { $count ->
        [one] 1 item
       *[other] { $count } items
    }

library-archetype-persona = Persona
library-archetype-story = Story
library-archetype-lore = Lore
library-archetype-rules = Rules
library-archetype-preset = Preset
library-archetype-tweak = Tweak
library-archetype-recipe = Recipe

library-badge-playable = Playable
library-badge-brick = Brick

library-prim-sections = Prompts
library-prim-triggers = Triggers
library-prim-state = State
library-prim-capabilities = Features
library-prim-includes =
    { $count ->
        [one] Includes 1 layer
       *[other] Includes { $count } layers
    }
library-prim-count-active = { $label } · { $count }
library-prim-count-mixed = { $label } · +{ $add }/-{ $remove }
library-prim-count-cutout = { $label } · ✕{ $remove }
library-prim-transparent = { $label } ·

library-layer-pure-chat = Natural Markdown · 0 Tools
library-layer-drama-tools = Drama XML · { $tools } Auto-Mounted Tools
library-layer-markdown-tools = Natural Markdown · { $tools } Auto-Mounted Tools
library-layer-multi-actor = Multi-Actor Room
library-layer-includes-list = Includes: { $deps }

library-action-start-experience = Start Experience
library-action-edit-in-studio = Edit in Studio
library-action-edit-layer = Edit Layer
library-action-push-to-stack = Stack in Studio

library-empty-layers = No prompt layers match this filter yet. Create a new layer or drop a .vtavern / Polyglot PNG bundle above.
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
