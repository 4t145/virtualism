# Studio AI Copilot localization (en-US)
studio-agent-title = AI Copilot
studio-agent-status-working = Working
studio-agent-new-session =
    .aria-label = Start a new AI Copilot conversation
    .title = New Conversation
studio-agent-close =
    .aria-label = Close AI Copilot pane
    .title = Close Copilot

studio-agent-session-select-aria = Select AI Copilot conversation
studio-agent-session-new-draft = New Chat
studio-agent-session-untitled = Studio Session
studio-agent-model-select-aria = Select AI Copilot model
studio-agent-model-default = Default Model

studio-agent-context-project = Project: { $title }
studio-agent-context-focused = Focused: { $title }
studio-agent-context-none = No active project

studio-agent-empty-title = Studio AI Copilot
studio-agent-empty-desc = Inspect and edit system prompts, triggers, state fields, sandbox scripts, and custom frontends. Type @ to reference workspace elements or media files by category.

studio-agent-quick-full-stage-chip = Design fullscreen custom UI
studio-agent-quick-full-stage-prompt-upgrade = Based on the state schema and rules of { $project }, upgrade { $ui } into a fullscreen custom UI (mode: "stage") integrating the chat stream (snap.turns), main input (sendPrompt / cancelTurn / regenerateTurn), and interactive panels.
studio-agent-quick-full-stage-prompt = Based on the state schema and rules of { $target }, design a fullscreen custom UI (mode: "stage") integrating the chat stream (snap.turns), main input (sendPrompt / cancelTurn / regenerateTurn), and interactive panels.
studio-agent-quick-full-stage-prompt-generic = Based on the active project's state schema and rules, design a fullscreen custom UI (mode: "stage") integrating the chat stream (snap.turns), main input (sendPrompt / cancelTurn / regenerateTurn), and interactive panels.

studio-agent-starter-stage-label = Design a fullscreen custom UI
studio-agent-starter-stage-prompt = Design a responsive fullscreen custom UI (mode: "stage") for { $target }, connected to window.Virtualism state and actions.
studio-agent-starter-stage-prompt-generic = Design a responsive fullscreen custom UI (mode: "stage") for the active project, connected to window.Virtualism state and actions.

studio-agent-starter-expand-label = Expand prompts, triggers & state
studio-agent-starter-expand-prompt = Read { $target } first, then expand its system prompts, triggers, state schema, and character configuration.
studio-agent-starter-expand-prompt-generic = Inspect the workspace first, then expand the active project's system prompts, triggers, state schema, and character configuration.

studio-agent-starter-mechanic-label = Write & test a sandbox script
studio-agent-starter-mechanic-prompt = Write a sandbox rule script using ctx.dice.roll for { $target }, then verify it with the sandbox test tool.
studio-agent-starter-mechanic-prompt-generic = Write a sandbox rule script using ctx.dice.roll for the active project, then verify it with the sandbox test tool.

studio-agent-tool-list-files = List Workspace Files
studio-agent-tool-read-file = Read Workspace File
studio-agent-tool-write-file = Write Workspace File
studio-agent-tool-edit-file = Edit File Diff
studio-agent-tool-move-file = Move / Rename File
studio-agent-tool-delete-file = Delete Workspace File
studio-agent-tool-grep-files = Search Workspace Files
studio-agent-tool-create-project = Create Project Directory
studio-agent-tool-validate-project = Validate Project
studio-agent-tool-validate-ok = Validation passed
studio-agent-tool-validate-issues =
    { $count ->
        [one] 1 issue found
       *[other] { $count } issues found
    }
studio-agent-tool-open-file-ide = Open in IDE View
studio-agent-tool-inspect-workspace = Inspect Workspace
studio-agent-tool-read-layer = Read Layer Structure
studio-agent-tool-upsert-layer = Edit Project / Layer
studio-agent-tool-design-frontend = Edit Custom UI
studio-agent-tool-test-mechanic = Test Sandbox Script
studio-agent-tool-delete-layer = Delete Layer
studio-agent-tool-generate-image = Generate Image Asset
studio-agent-tool-stream-chars = { $count } chars
studio-agent-tool-mode-stage = Fullscreen UI
studio-agent-tool-mode-sidebar = Sidebar Split
studio-agent-tool-mode-hud = Top Panel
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

studio-agent-elapsed-seconds = { $seconds }s
studio-agent-elapsed-minutes = { $minutes }m { $seconds }s
studio-agent-activity-creating-session = Initializing Studio session…
studio-agent-activity-submitting = Submitting prompt & workspace context…
studio-agent-activity-waiting-model = Analyzing context & thinking…
studio-agent-activity-waiting-model-step = Step { $step } · Continuing from tool results…
studio-agent-activity-reasoning = Reasoning ({ $chars } chars)…
studio-agent-activity-streaming-tool = Streaming { $tool } payload ({ $chars } chars)…
studio-agent-activity-executing-tool = Running { $tool }…
studio-agent-activity-executing-image = Generating image asset…
studio-agent-activity-streaming-reply = Writing response ({ $chars } chars)…

studio-agent-input =
    .placeholder = Ask Copilot to edit layers or UI, type @ to reference prompts/state/characters/UI/media, Enter to send…
    .aria-label = Studio Copilot prompt input

studio-agent-mention-btn = Mention
    .aria-label = Mention workspace elements
    .title = Mention prompts, triggers, state, scripts, characters, layers, or media files
studio-agent-upload-media-btn = Upload Media
    .aria-label = Upload image or audio file
    .title = Upload local image or audio file to CAS storage
studio-agent-uploading-media = Uploading…
studio-agent-drop-hint = Drop image or audio files to upload and reference
studio-agent-unsupported-file = Only PNG, JPEG, WebP, GIF, SVG images and audio files are supported.
studio-agent-send-btn = Send
    .aria-label = Send message
    .title = Send message (Enter)
studio-agent-cancel-btn = Stop
    .aria-label = Stop generation
    .title = Stop generation

studio-agent-mention-popover-aria = Referenceable workspace elements and media files
studio-agent-mention-categories-aria = Filter references by category
studio-agent-mention-tab-hint = Tab category · ↑↓ select · Enter insert
studio-agent-mention-cat-all = All
studio-agent-mention-section-files = Files
studio-agent-mention-section-sections = Prompts
studio-agent-mention-section-triggers = Triggers
studio-agent-mention-section-state = State & Tables
studio-agent-mention-section-scripts = Scripts & UI
studio-agent-mention-section-capabilities = Characters & Openings
studio-agent-mention-section-layers = Projects & Layers
studio-agent-mention-section-media = Media Files
studio-agent-mention-section-image-models = Image Models

studio-agent-mention-slot-preamble = Preamble
studio-agent-mention-slot-body = Body
studio-agent-mention-slot-postamble = Postamble
studio-agent-mention-channel-lore = Entry
studio-agent-mention-channel-rule = Rule
studio-agent-mention-state-secret = Secret
studio-agent-mention-kind-table = Table
studio-agent-mention-table-entries =
    { $count ->
        [one] 1 entry
       *[other] { $count } entries
    }
studio-agent-mention-kind-script = Script
studio-agent-mention-ui-stage = Fullscreen UI
studio-agent-mention-ui-sidebar = Sidebar Split
studio-agent-mention-ui-hud = Top Panel
studio-agent-mention-kind-actor = Character
studio-agent-mention-kind-opening = Opening
studio-agent-mention-kind-project = Project
studio-agent-mention-kind-local = Local
studio-agent-mention-kind-shared = Shared
studio-agent-mention-image-model-auto = Auto-select Image Route
studio-agent-mention-image-model-ready = Ready
studio-agent-mention-image-model-unconfigured = Unconfigured
studio-agent-mention-empty = No matching prompts, triggers, state fields, scripts, characters, layers, media files, or image models.

studio-agent-chip-kind-file = File
studio-agent-chip-kind-project = Project
studio-agent-chip-kind-layer = Layer
studio-agent-chip-kind-section = Prompt
studio-agent-chip-kind-trigger = Trigger
studio-agent-chip-kind-state = State
studio-agent-chip-kind-table = Table
studio-agent-chip-kind-script = Script
studio-agent-chip-kind-ui = UI
studio-agent-chip-kind-actor = Character
studio-agent-chip-kind-opening = Opening
studio-agent-chip-kind-cas = Media
studio-agent-chip-kind-image-model = Image Model
studio-agent-chip-label = { $kind } · { $label }
studio-agent-chip-jump-aria = Jump to { $kind }: { $label } ({ $canonical })
studio-agent-user-mention-layer-aria = View layer { $id }
studio-agent-tool-show-diff-btn = View change details
studio-agent-tool-hide-diff-btn = Hide change details
studio-agent-tool-open-file-visual = View in canvas
