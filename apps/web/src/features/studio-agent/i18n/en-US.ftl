# Studio AI Copilot localization (en-US)
studio-agent-title = AI Studio Copilot
studio-agent-new-session =
    .aria-label = Start a new Studio Copilot conversation
    .title = New Conversation
studio-agent-close =
    .aria-label = Close AI Studio Copilot pane
    .title = Close Copilot

studio-agent-session-select-aria = Select Studio Copilot conversation
studio-agent-session-new-draft = New Chat
studio-agent-session-untitled = Studio Session
studio-agent-model-select-aria = Select Studio Copilot model
studio-agent-model-default = Default Model

studio-agent-context-project = Project: { $title }
studio-agent-context-focused = Focused: { $title }
studio-agent-context-none = No active project

studio-agent-empty-title = Studio AI Copilot
studio-agent-empty-desc = Inspect and edit system prompts, triggered lore, world state schemas, sandbox rule scripts, and full-stage custom frontends directly. Type @ to browse and reference any editable workspace element or media asset by category.

studio-agent-quick-full-stage-chip = Design a full-screen custom game UI taking over the stage
studio-agent-quick-full-stage-prompt-upgrade = Based on the theme, world state, and mechanics of { $project }, upgrade { $ui } into a 100% full-viewport custom game interface (mode: "stage") integrating the story dialogue stream (snap.turns), main player composer (sendPrompt / cancelTurn / regenerateTurn), and custom interactive panels.
studio-agent-quick-full-stage-prompt = Based on the theme, world state, and mechanics of { $target }, design a 100% full-viewport custom game interface (mode: "stage") taking over the entire screen, integrating the story dialogue stream (snap.turns), main player composer (sendPrompt / cancelTurn / regenerateTurn), and custom interactive panels.
studio-agent-quick-full-stage-prompt-generic = Based on the active project's theme, world state, and mechanics, design a 100% full-viewport custom game interface (mode: "stage") taking over the entire screen, integrating the story dialogue stream (snap.turns), main player composer (sendPrompt / cancelTurn / regenerateTurn), and custom interactive panels.

studio-agent-starter-stage-label = Design a full-stage custom frontend
studio-agent-starter-stage-prompt = Design a responsive full-viewport custom game stage frontend (mode: "stage") for { $target }, wired to window.Virtualism state and actions.
studio-agent-starter-stage-prompt-generic = Design a responsive full-viewport custom game stage frontend (mode: "stage") for the active project, wired to window.Virtualism state and actions.

studio-agent-starter-expand-label = Expand prompts, triggers & cast state
studio-agent-starter-expand-prompt = Read { $target } first, then expand its system prompts, triggered lore/rules, world state schema, and cast configuration.
studio-agent-starter-expand-prompt-generic = Inspect the workspace first, then expand the active project's system prompts, triggered lore/rules, world state schema, and cast configuration.

studio-agent-starter-mechanic-label = Write & test a sandbox rule script
studio-agent-starter-mechanic-prompt = Write a deterministic sandbox rule script using ctx.dice.roll for { $target }, then verify it with the sandbox test tool.
studio-agent-starter-mechanic-prompt-generic = Write a deterministic sandbox rule script using ctx.dice.roll for the active project, then verify it with the sandbox test tool.

studio-agent-tool-inspect-workspace = Inspect Workspace & Assets
studio-agent-tool-read-layer = Read Layer Structure
studio-agent-tool-upsert-layer = Edit Project / Layer
studio-agent-tool-design-frontend = Design Custom Frontend
studio-agent-tool-test-mechanic = Test Sandbox Mechanic
studio-agent-tool-delete-layer = Delete Layer
studio-agent-tool-mode-stage = Full Stage
studio-agent-tool-mode-sidebar = Sidebar Split
studio-agent-tool-mode-hud = HUD Panel
studio-agent-tool-jump-layer = View Layer
studio-agent-tool-preview-frontend = Preview UI
studio-agent-tool-deleted-count =
    { $count ->
        [one] Deleted 1 layer
       *[other] Deleted { $count } layers
    }
studio-agent-tool-error = [{ $code }] { $message }

studio-agent-turn-aborted = Generation stopped
studio-agent-turn-interrupted = Turn interrupted

studio-agent-input =
    .placeholder = Ask Copilot to author layers or UI, type @ to reference prompts/state/actors/UI/media, Enter to send…
    .aria-label = Studio Copilot prompt input

studio-agent-mention-btn = Mention Assets
    .aria-label = Mention workspace assets
    .title = Mention prompts, triggers, state, scripts, actors, layers, or media assets
studio-agent-upload-media-btn = Upload Media
    .aria-label = Upload image or audio media asset
    .title = Upload local image or audio media to the CAS library
studio-agent-uploading-media = Uploading…
studio-agent-drop-hint = Drop image or audio files to upload and reference
studio-agent-unsupported-file = Only PNG, JPEG, WebP, GIF, SVG images and audio files are supported.
studio-agent-send-btn = Send
    .aria-label = Send message
    .title = Send message (Enter)
studio-agent-cancel-btn = Stop
    .aria-label = Stop generation
    .title = Stop generation

studio-agent-mention-popover-aria = Referenceable workspace elements and media assets
studio-agent-mention-categories-aria = Filter references by category
studio-agent-mention-tab-hint = Tab category · ↑↓ select · Enter insert
studio-agent-mention-cat-all = All
studio-agent-mention-section-sections = Prompts
studio-agent-mention-section-triggers = Triggers
studio-agent-mention-section-state = State & Tables
studio-agent-mention-section-scripts = Scripts & UI
studio-agent-mention-section-capabilities = Cast & Openings
studio-agent-mention-section-layers = Projects & Layers
studio-agent-mention-section-media = Media Assets

studio-agent-mention-slot-preamble = Preamble
studio-agent-mention-slot-body = Body
studio-agent-mention-slot-postamble = Postamble
studio-agent-mention-channel-lore = Lore
studio-agent-mention-channel-rule = Rule
studio-agent-mention-state-secret = Secret
studio-agent-mention-kind-table = Table
studio-agent-mention-table-entries =
    { $count ->
        [one] 1 entry
       *[other] { $count } entries
    }
studio-agent-mention-kind-script = Script
studio-agent-mention-ui-stage = Full Stage
studio-agent-mention-ui-sidebar = Sidebar Split
studio-agent-mention-ui-hud = HUD Panel
studio-agent-mention-kind-actor = Actor
studio-agent-mention-kind-opening = Opening
studio-agent-mention-kind-project = Project
studio-agent-mention-kind-local = Local
studio-agent-mention-kind-shared = Shared
studio-agent-mention-empty = No matching prompts, triggers, state fields, scripts, actors, layers, or media.

studio-agent-chip-kind-project = Project
studio-agent-chip-kind-layer = Layer
studio-agent-chip-kind-section = Prompt
studio-agent-chip-kind-trigger = Trigger
studio-agent-chip-kind-state = State
studio-agent-chip-kind-table = Table
studio-agent-chip-kind-script = Script
studio-agent-chip-kind-ui = UI
studio-agent-chip-kind-actor = Actor
studio-agent-chip-kind-opening = Opening
studio-agent-chip-kind-cas = Media
studio-agent-chip-label = { $kind } · { $label }
studio-agent-chip-jump-aria = Jump to { $kind }: { $label } ({ $canonical })
studio-agent-user-mention-layer-aria = View layer { $id }
