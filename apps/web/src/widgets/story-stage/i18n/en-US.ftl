# Unified story stage & in-stage HUD/world-sheet localization (en-US)
story-stage-default-title = Virtualism
story-stage-mode-dm = Structured Narrative
story-stage-mode-companion = Standard Chat
story-stage-mode-multi-agent = Multi-Agent
story-stage-zero-tools = 0 Tools
story-stage-turn-count =
    { $count ->
        [one] 1 turn
       *[other] { $count } turns
    }
story-stage-stream-error = Session stream error: { $message }
story-stage-freeform-chip = Freeform
story-stage-multi-actor-chip = Ensemble
story-stage-avatar-alt = Avatar of { $name }
story-stage-world-sheet-toggle = World Sheet
story-stage-world-sheet-open =
    .aria-label = Expand world state and interactive HUD sheet
    .title = Expand World Sheet
story-stage-world-sheet-close =
    .aria-label = Collapse world state and interactive HUD sheet
    .title = Collapse World Sheet
story-stage-hud-heading = Interactive Story HUD
story-stage-state-heading = World & Character State
story-stage-state-awaiting = World state fields will appear here as the narrative progresses.
story-stage-changes-badge =
    { $count ->
        [one] 1 change
       *[other] { $count } changes
    }
story-stage-clear-highlights = Clear Highlights
story-stage-pending-heading = Queued Story Actions
story-stage-change-added = Added
story-stage-change-removed = Removed
story-stage-change-modified = Δ
story-stage-switch-classic-btn = Switch to Classic View
story-stage-return-stage-btn = Return to Custom Stage
story-stage-return-custom-ui-btn = Return to Custom UI
story-stage-switch-plugin-btn = Switch to { $label }
story-stage-custom-stage-badge = Custom Stage
story-stage-custom-sidebar-badge = Sidebar UI
story-stage-classic-override-hint = Viewing in Classic Narrative mode. Return to the custom game stage anytime.
story-stage-fallback-chat-notice = This custom HTML does not embed story dialogue yet (snap.turns / sendPrompt), so the native main dialogue box is preserved automatically.
story-stage-fallback-hide-btn = Hide Dialogue
story-stage-fallback-restore-btn = Show Main Dialogue
story-stage-sidebar-collapse-btn =
    .aria-label = Collapse custom sidebar panel
    .title = Collapse custom sidebar panel
story-stage-sidebar-expand-btn = Show Sidebar UI
    .aria-label = Expand custom sidebar panel
    .title = Expand custom sidebar panel
story-stage-immersive-enter-btn = Immersive Fullscreen
story-stage-immersive-exit-btn = Exit Immersive · Esc
    .aria-label = Exit immersive fullscreen (Press Esc to exit)
    .title = Exit immersive fullscreen (Esc)
story-stage-immersive-move-corner =
    .aria-label = Move floating exit control to next corner
    .title = Move to next corner
