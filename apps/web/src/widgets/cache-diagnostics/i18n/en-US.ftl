# Prefix KV Cache & turn trigger telemetry localization (en-US)
cache-diag-title = Prefix KV Cache & Trigger Telemetry
cache-diag-no-session = Select an active session to inspect per-turn KV cache waterlines and trigger telemetry.
cache-diag-empty = No model call telemetry recorded for this session yet.
cache-diag-error = Failed to load cache diagnostics: { $message }
cache-diag-kpi-hit-rate = Overall Prefix Hit Rate
cache-diag-kpi-cached-tokens = Total Cache Read
cache-diag-kpi-write-tokens = Total Cache Write
cache-diag-kpi-calls = Inference Steps
cache-diag-legend-cached = Cache Read
cache-diag-legend-write = Cache Write
cache-diag-legend-uncached = Uncached Input
cache-diag-turn-step = Turn { $turn } · Step { $step }
cache-diag-tokens-detail = Read { $cached } / Write { $write } / Uncached { $uncached } (Total { $total }) · Output { $output }
cache-diag-zero-below-floor = Prefix remained byte-stable; shared prefix ({ $prefix } tok) is below Gemini's implicit-cache minimum threshold (~{ $floor } tok for Pro/frontier models), or preview endpoint ({ $model }) does not emit cachedContentTokenCount.
cache-diag-zero-unreported = Prefix remained byte-stable (append-only continuation), but upstream endpoint ({ $model }) did not report cached token counts in usageMetadata.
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
