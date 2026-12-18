# Prefix KV Cache & turn trigger telemetry localization (en-US)
cache-diag-title = Prefix KV Cache & Trigger Telemetry
cache-diag-no-session = Select an active session to inspect per-turn cache metrics and trigger telemetry.
cache-diag-empty = No model call telemetry recorded for this session yet.
cache-diag-error = Failed to load cache diagnostics: { $message }
cache-diag-kpi-hit-rate = Prefix Cache Hit Rate
cache-diag-kpi-baseline = Baseline
cache-diag-kpi-unreported = Unreported
cache-diag-kpi-dash = —
cache-diag-kpi-cached-tokens = Total Cache Read
cache-diag-kpi-write-tokens = Total Cache Write
cache-diag-kpi-peak-input = Peak Input Tokens
cache-diag-kpi-calls = Inference Steps
cache-diag-session-notice-gemini-floor = Endpoint ({ $model }) did not return cache counters (peak shared prefix { $prefix } tok is below Gemini's ~{ $floor } tok implicit cache threshold, or this endpoint omits cachedContentTokenCount). Bars below show per-turn input token growth.
cache-diag-session-notice-unreported = Endpoint ({ $model }) did not return cached token counters in usageMetadata. Bars below show per-turn input token growth.
cache-diag-legend-cached = Cache Read
cache-diag-legend-write = Cache Write
cache-diag-legend-uncached = Uncached Input
cache-diag-turn-step = Turn { $turn } · Step { $step }
cache-diag-turn-step-short = T{ $turn }·S{ $step }
cache-diag-turn-total-badge = { $total } tok
cache-diag-triggers-short = { $count } trig
cache-diag-triggers-none-short = 0 trig
cache-diag-triggers-dropped-short = (-{ $count })
cache-diag-tokens-detail = Read { $cached } / Write { $write } / Uncached { $uncached } (Total { $total }) · Output { $output }
cache-diag-tokens-detail-unreported = Input { $input } tok · Output { $output } tok
cache-diag-attr-cold-start = Cold Start
cache-diag-attr-branch-fork = Branch Fork
cache-diag-attr-compaction-rebaseline = Compaction Rebaseline
cache-diag-attr-normal-incremental = Incremental
cache-diag-lore-chip = Entry: { $id }
cache-diag-rule-chip = Rule: { $id }
cache-diag-triggers-heading =
    { $count ->
        [one] 1 trigger activated
       *[other] { $count } triggers activated
    }
cache-diag-trigger-budget = Injection Budget { $used } / { $limit } tok
cache-diag-trigger-pinned = Pinned
cache-diag-trigger-score-tokens = RRF { $score } · ~{ $tokens } tok
cache-diag-dropped-budget = Budget dropped: { $ids }
cache-debug-panel-title = Debug Observability
cache-debug-badge = DEBUG
cache-debug-close =
    .aria-label = Close debug observability panel
    .title = Close Debug Observability
cache-debug-runtime-heading = Runtime Context
cache-debug-field-session = Session ID
cache-debug-field-model = Model Route
cache-debug-field-mode = Orchestration
cache-debug-mode-dm = Standard Session
cache-debug-mode-multi = Multi-Actor Session
cache-debug-format-xml = Structured XML
cache-debug-format-md = Plain Markdown
cache-debug-field-tools = Mounted Tools
cache-debug-zero-tools = 0 Tools
cache-debug-field-layers = Active Layer Stack
cache-diag-outcome-max-tokens = Max Tokens
cache-diag-outcome-error = Error
cache-diag-outcome-aborted = Aborted
cache-diag-outcome-interrupted = Interrupted
cache-diag-outcome-empty-output = Empty Output
cache-diag-outcome-empty-output-desc = This turn produced no visible narrative text (output tokens may have been spent on reasoning or unclosed tool calls).
cache-diag-reasoning-tokens = Reasoning { $tokens } tok
cache-diag-tool-calls =
    { $count ->
        [one] 1 tool call
       *[other] { $count } tool calls
    }
cache-diag-params-heading = Request Params
cache-diag-param-temperature = Temp { $value }
cache-diag-param-max-tokens = Max { $value }
cache-diag-param-effort = Effort { $value }
