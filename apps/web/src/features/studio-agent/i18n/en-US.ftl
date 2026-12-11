# Studio AI Copilot localization (en-US)
studio-agent-title = AI Studio Copilot
studio-agent-new-session =
    .aria-label = Start a new Studio Copilot conversation
    .title = New Conversation
studio-agent-close =
    .aria-label = Close AI Studio Copilot pane
    .title = Close Copilot

studio-agent-session-select-aria = Select Studio Copilot conversation
studio-agent-session-untitled = Studio Session
studio-agent-model-select-aria = Select Studio Copilot model
studio-agent-model-default = Default Model

studio-agent-context-project = Project: { $title }
studio-agent-context-focused = Focused: { $title }
studio-agent-context-none = No active project

studio-agent-empty-title = Studio AI Copilot
studio-agent-empty-desc = Inspect and edit system prompts, triggered lore, world state schemas, sandbox rule scripts, and full-stage custom frontends directly. Type @ to reference projects, layers, or uploaded media assets.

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
    .placeholder = Ask Copilot to author layers or UI, type @ to mention assets, Enter to send…
    .aria-label = Studio Copilot prompt input

studio-agent-mention-btn = @ Assets
    .aria-label = Insert @ asset mention
    .title = Mention a project, layer, or media asset
studio-agent-upload-media-btn = Upload Media
    .aria-label = Upload image or audio media asset
    .title = Upload local image or audio media to the CAS library
studio-agent-uploading-media = Uploading…
studio-agent-drop-hint = Drop image or audio files to upload and reference
studio-agent-unsupported-file = Only PNG, JPEG, WebP, GIF, SVG images and audio files are supported.
studio-agent-send-btn = Send
studio-agent-cancel-btn = Stop

studio-agent-mention-popover-aria = Referenceable projects, layers, and media assets
studio-agent-mention-section-layers = Projects & Layers
studio-agent-mention-section-media = Media Assets
studio-agent-mention-kind-project = Project
studio-agent-mention-kind-local = Local
studio-agent-mention-kind-shared = Shared
studio-agent-mention-empty = No matching projects, layers, or media assets.
studio-agent-user-mention-layer-aria = View layer { $id }
