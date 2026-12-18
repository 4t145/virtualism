# Unified session stage & state panel localization (en-US)
story-stage-default-title = Virtualism
story-stage-mode-dm = Structured Output
story-stage-mode-companion = Standard Chat
story-stage-mode-multi-agent = Multi-Actor
story-stage-zero-tools = 0 Tools
story-stage-turn-count =
    { $count ->
        [one] 1 turn
       *[other] { $count } turns
    }
story-stage-stream-error = Session stream error: { $message }
story-stage-freeform-chip = Stateless
story-stage-multi-actor-chip = Multi-Actor
story-stage-avatar-alt = Avatar of { $name }
story-stage-world-sheet-toggle = State Panel
story-stage-world-sheet-open =
    .aria-label = Expand state and interactive panel
    .title = Expand State Panel
story-stage-world-sheet-close =
    .aria-label = Collapse state and interactive panel
    .title = Collapse State Panel
story-stage-hud-heading = Interactive UI
story-stage-state-heading = State Data
story-stage-state-awaiting = No state data recorded yet.
story-stage-changes-badge =
    { $count ->
        [one] 1 change
       *[other] { $count } changes
    }
story-stage-clear-highlights = Clear Highlights
story-stage-pending-heading = Pending Local Actions
story-stage-change-added = Added
story-stage-change-removed = Removed
story-stage-change-modified = Δ
story-stage-switch-classic-btn = Standard Chat View
story-stage-return-stage-btn = Return to Custom UI
story-stage-return-custom-ui-btn = Return to Custom UI
story-stage-switch-plugin-btn = Switch to { $label }
story-stage-custom-stage-badge = Fullscreen Custom UI
story-stage-custom-sidebar-badge = Sidebar UI
story-stage-classic-override-hint = Viewing in Standard Chat View. Return to the custom UI anytime.
story-stage-fallback-chat-notice = This custom HTML does not integrate the chat stream (snap.turns / sendPrompt); the native chat box is shown alongside it.
story-stage-fallback-hide-btn = Hide Dialogue
story-stage-fallback-restore-btn = Show Native Dialogue
story-stage-sidebar-collapse-btn =
    .aria-label = Collapse custom sidebar panel
    .title = Collapse custom sidebar panel
story-stage-sidebar-expand-btn = Show Sidebar UI
    .aria-label = Expand custom sidebar panel
    .title = Expand custom sidebar panel
story-stage-immersive-enter-btn = Fullscreen
story-stage-immersive-exit-btn = Exit Fullscreen
    .aria-label = Exit fullscreen (Press Esc to exit)
    .title = Exit fullscreen (Esc)
story-stage-alert-max-tokens-empty = Output hit the max-token ceiling with no visible reply. Increase Max Output Tokens or regenerate.
story-stage-alert-max-tokens-partial = The latest reply hit the max-token ceiling and may be truncated.
story-stage-alert-turn-error = Generation error: { $detail }
story-stage-alert-turn-error-unknown = The latest turn failed. Try regenerating or inspect Debug Observability.
story-stage-alert-regenerate-btn = Regenerate
story-stage-alert-classic-btn = Classic View
story-stage-alert-debug-btn = Debug
story-stage-alert-dismiss-btn =
    .aria-label = Dismiss alert
    .title = Dismiss alert
