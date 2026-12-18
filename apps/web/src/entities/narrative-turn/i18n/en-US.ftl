# Narrative turn entity localization (en-US)
narrative-role-narrator = Narrator
narrative-role-companion = Assistant
narrative-role-player = You
narrative-role-unknown = Unknown Speaker
narrative-opening-badge = Opening
narrative-status-streaming = Generating…
narrative-status-aborted = Aborted
narrative-status-interrupted = Interrupted
narrative-status-error = Generation error: { $detail }
narrative-status-error-unknown = Generation failed. Please retry or open Debug Observability for details.
narrative-truncation-empty-title = Output hit the max-token ceiling (no visible reply)
narrative-truncation-empty-desc = The model exhausted its output token limit during reasoning or tool calls without producing visible reply text. Adjust Max Output Tokens in top-bar Request Parameters or regenerate this turn.
narrative-truncation-partial-title = Reply reached max output tokens (truncated)
narrative-truncation-partial-desc = This response was cut off at the max output token ceiling. Increase Max Output Tokens in top-bar Request Parameters or regenerate if needed.
narrative-turn-label = Turn { $turn }
narrative-avatar-alt = Avatar of { $name }
narrative-whisper-badge = Private Message · { $target }
narrative-tool-group-running = Running turn tools ({ $done }/{ $total })
narrative-tool-group-settled =
    { $count ->
        [one] Executed 1 turn tool
       *[other] Executed { $count } turn tools
    }
