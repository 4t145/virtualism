# Library page localization (en-US)
library-title = Layer Explorer
library-subtitle = Organize playable recipes (vrecipe) and modular layers (vlayer) in virtual folders, filter by #tags, or import packs from disk & remote URLs
library-action-new-layer = New Layer
library-action-identity-chat = Pure Native Chat
library-open-canvas = Open Layer Studio
library-action-url-import = Import from URL

# Left Folder Tree
library-folder-tree-heading = Folders
library-folder-new-btn = New Folder
library-folder-new-input =
    .placeholder = e.g. fantasy/characters
    .aria-label = New folder path
library-folder-create-confirm = Create Folder
library-folder-invalid-error = Folder path cannot contain "." or ".." segments, control characters, or exceed 128 characters.
library-folder-all = All Items
library-folder-root = Root (/)
library-folder-toggle-aria =
    .aria-label = Expand or collapse folder { $name }
library-folder-rename-btn = Rename Folder

# Kind Filter, Search & Tag Bar
library-kind-filter-all = All ({ $count })
library-kind-filter-vrecipe = Playable Recipes ({ $count })
library-kind-filter-vlayer = Modular Layers ({ $count })
library-search-input =
    .placeholder = Search by title, ID, folder, or #tag…
    .aria-label = Search layers
library-tag-bar-heading = Tags
library-tag-chip = #{ $tag } ({ $count })
library-tag-badge = #{ $tag }
library-tag-clear-all = Clear Tags
library-folder-badge = { $folder }

# Badges & Primitive Strip
library-badge-vrecipe = Playable Recipe
library-badge-vlayer = Modular Layer

library-prim-sections = Prompts
library-prim-triggers = Triggers
library-prim-state = State
library-prim-capabilities = Features
library-prim-includes =
    { $count ->
        [one] Includes 1 layer
       *[other] Includes { $count } layers
    }
library-prim-scripts =
    { $count ->
        [one] 1 script
       *[other] { $count } scripts
    }
library-prim-tables =
    { $count ->
        [one] 1 table
       *[other] { $count } tables
    }
library-prim-sandbox-ui = Custom HUD
library-prim-count-active = { $label } · { $count }
library-prim-count-mixed = { $label } · +{ $add }/-{ $remove }
library-prim-count-cutout = { $label } · ✕{ $remove }
library-prim-transparent = { $label } ·

library-layer-pure-chat = Natural Markdown · 0 Tools
library-layer-drama-tools = Drama XML · { $tools } Auto-Mounted Tools
library-layer-markdown-tools = Natural Markdown · { $tools } Auto-Mounted Tools
library-layer-multi-actor = Multi-Actor Room
library-layer-includes-list = Includes: { $deps }

# Card Actions
library-action-start-experience = Play Now
library-action-edit-layer = Edit
library-action-push-to-stack = Stack as Base
library-action-move-folder = Move Folder…
library-export-vrecipe = .vrecipe
library-export-vlayer = .vlayer
library-export-poster = Poster PNG

# Move / Rename Folder Dialog
library-move-folder-title = Move "{ $title }" to Folder
library-move-folder-desc = Virtual folders only organize your shelf. Layer IDs and cross-layer includes stay untouched.
library-rename-folder-title = Rename Folder "{ $folder }"
library-rename-folder-desc =
    Moves { $count ->
        [one] 1 layer
       *[other] { $count } layers
    } in this folder subtree to the new path without changing any layer ID.
library-move-folder-input-label = Target Folder Path
library-move-folder-input =
    .placeholder = e.g. fantasy/characters (leave blank for Root)
    .aria-label = Target folder path
library-move-folder-hint = Use "/" for nested directories, or leave blank to move to Root (/).
library-move-folder-confirm = Move

# Remote URL Import Dialog
library-url-import-title = Import Pack from Remote URL
library-url-import-desc = Pull a .vrecipe, .vlayer, .vtavern, .json, or Polyglot PNG poster from an HTTPS URL. Any locked remote dependencies (remoteInputs) are resolved recursively.
library-url-import-url-label = Remote URL
library-url-import-url-input =
    .placeholder = https://example.com/pack.vrecipe
    .aria-label = Remote pack URL
library-url-import-sha256-label = Expected SHA-256 Lock (optional)
library-url-import-sha256-input =
    .placeholder = 64-character lowercase hex digest (optional)
    .aria-label = Expected SHA-256 hash
library-url-import-folder-label = Target Folder (optional)
library-url-import-folder-input =
    .placeholder = Leave blank to keep pack folder or place in Root
    .aria-label = Target folder path
library-url-import-invalid-url = Please enter a valid http:// or https:// URL.
library-url-import-invalid-sha256 = SHA-256 must be exactly 64 lowercase hexadecimal characters.
library-url-import-rejected = Rejected ({ $code }): { $message }
library-url-import-submit = Pull & Import
library-url-import-submitting = Pulling…
library-url-import-success =
    Imported "{ $pkgName }" (v{ $version }, { $layers ->
        [one] 1 layer
       *[other] { $layers } layers
    })
library-url-import-success-with-deps =
    Imported "{ $pkgName }" (v{ $version }, { $layers ->
        [one] 1 layer
       *[other] { $layers } layers
    }) · auto-pulled { $deps ->
        [one] 1 remote dependency
       *[other] { $deps } remote dependencies
    }

# Notices & Misc
library-empty-layers = No items match this folder, kind, or tag filter. Create a new layer, clear filters, or import a pack above.
library-pending-trust-banner =
    { $count ->
        [one] 1 executable plugin package awaiting security approval
       *[other] { $count } executable plugin packages awaiting security approval
    }
library-pending-trust-review = Review Trust
library-opening-select-label = Opening Scene
library-item-version = { $id } · v{ $version }
library-error-banner = Action failed: { $message }
library-folder-moved-notice =
    Moved { $count ->
        [one] 1 item
       *[other] { $count } items
    } to { $folder }
library-folder-root-name = Root (/)
