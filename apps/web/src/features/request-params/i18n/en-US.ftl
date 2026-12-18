# LLM Request Parameters localization (en-US)
request-params-trigger-label = Params
request-params-trigger-aria = Configure LLM request parameters
request-params-trigger-title = Request Parameters (Temperature, Max Tokens & Stop Sequences)
request-params-badge-temp = T { $value }
request-params-badge-stop = { $count } stop

request-params-scope-session-title = Session Parameters
request-params-scope-global-title = Global Default Parameters
request-params-status-overridden = Session Override
request-params-status-following-global = Following Global Default
request-params-status-custom-global = Custom Global Default
request-params-status-model-default = Model Default
request-params-reset-to-global = Reset to Global Default
request-params-promote-to-global = Set as Global Default
request-params-reset-model-default = Reset to Model Default
request-params-apply-btn = Apply

request-params-temp-label = Temperature
request-params-temp-follow-default = Follow model default
request-params-temp-custom = Custom
request-params-temp-switch-aria = Toggle custom sampling temperature
request-params-temp-slider-aria = Sampling temperature slider
request-params-temp-input-aria = Sampling temperature value
request-params-temp-reset-btn = Reset
request-params-temp-hint = Lower values are more deterministic; higher values increase variety (0.00 – 2.00).

request-params-max-tokens-label = Max Output Tokens
request-params-max-tokens-preset-default = Default
request-params-max-tokens-input =
    .placeholder = Leave blank for model default (256 – 262144)
    .aria-label = Max output tokens
request-params-max-tokens-hint = Caps output tokens per step (including reasoning) to prevent runaway loops or silent cutoffs.

request-params-stop-label = Stop Sequences
request-params-stop-input =
    .placeholder = Comma or newline separated, up to 4 items (≤ 64 chars each)
    .aria-label = Stop sequences
request-params-stop-hint = Supported natively on DeepSeek routes; automatically omitted on pi-ai routes (Google / Anthropic / OpenAI, etc.) for protocol safety.

request-params-err-temperature = Temperature must be a finite number between 0.00 and 2.00.
request-params-err-max-tokens = Max Output Tokens must be an integer between 256 and 262144.
request-params-err-stop-count = At most 4 stop sequences are allowed.
request-params-err-stop-length = Each stop sequence must be 64 characters or fewer.

request-params-settings-title = Default Request Parameters
request-params-settings-desc = Configure global default temperature, max output tokens, and stop sequences for story & chat sessions (can be overridden per session in the top bar).
request-params-settings-save = Save Defaults
request-params-settings-saved = Saved global default request parameters.
request-params-settings-reset-saved = Restored model default parameters.
request-params-settings-error = Failed to save request parameters: { $message }
