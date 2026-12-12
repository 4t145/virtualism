# Prefix KV Cache & turn trigger telemetry localization (en-US)
cache-diag-title = Prefix KV Cache & Trigger Telemetry
cache-diag-no-session = Select an active session to inspect per-turn KV cache waterlines and trigger telemetry.
cache-diag-empty = No model call telemetry recorded for this session yet.
cache-diag-error = Failed to load cache diagnostics: { $message }
cache-diag-kpi-hit-rate = Overall Prefix Hit Rate
cache-diag-kpi-baseline = Baseline
cache-diag-kpi-unreported = Unreported
cache-diag-kpi-dash = —
cache-diag-kpi-cached-tokens = Total Cache Read
cache-diag-kpi-write-tokens = Total Cache Write
cache-diag-kpi-peak-input = Peak Input Waterline
cache-diag-kpi-calls = Inference Steps
cache-diag-session-notice-gemini-floor = Endpoint ({ $model }) did not report implicit cache counters (peak shared prefix { $prefix } tok is below Gemini's ~{ $floor } tok floor, or this preview endpoint omits cachedContentTokenCount). Local prefix remains append-only; proportional bars below track per-turn input growth.
cache-diag-session-notice-unreported = Endpoint ({ $model }) did not report cached token counters in usageMetadata. Local prefix remains append-only; proportional bars below track per-turn input growth.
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
cache-diag-attr-normal-incremental = Normal Incremental
cache-diag-lore-chip = Lore: { $id }
cache-diag-rule-chip = Rule: { $id }
cache-diag-triggers-heading =
    { $count ->
        [one] 1 trigger activated
       *[other] { $count } triggers activated
    }
cache-diag-trigger-budget = Tail Budget { $used } / { $limit } tok
cache-diag-trigger-pinned = Pinned
cache-diag-trigger-score-tokens = RRF { $score } · ~{ $tokens } tok
cache-diag-dropped-budget = Budget dropped: { $ids }
cache-debug-panel-title = Debug Observability
cache-debug-badge = DEBUG
cache-debug-close =
    .aria-label = Close debug observability panel
    .title = Close Debug Observability
cache-debug-runtime-heading = Runtime Execution Context
cache-debug-field-session = Session ID
cache-debug-field-model = Model Route
cache-debug-field-mode = Orchestration
cache-debug-mode-dm = Single DM
cache-debug-mode-multi = Multi-Actor Room
cache-debug-format-xml = Drama XML
cache-debug-format-md = Natural Markdown
cache-debug-field-tools = Mounted Tools
cache-debug-zero-tools = 0 Tools (Pure Conversation)
cache-debug-field-layers = Linearized Layer Stack
