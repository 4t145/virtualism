# Common shared vocabulary (en-US)
app-brand-name = Virtualism
app-brand-tagline = Modular prompt and interactive workspace

common-action-save = Save
common-action-cancel = Cancel
common-action-close = Close
common-action-confirm = Confirm
common-action-delete = Delete
common-action-refresh = Refresh
common-action-retry = Retry
common-action-copy = Copy
common-action-edit = Edit
common-action-export = Export
common-action-import = Import
common-action-install = Install
common-action-remove = Remove
common-action-enable = Enable
common-action-disable = Disable
common-action-loading = Loading…
common-action-reference-in-ai = Reference in AI Chat
common-action-reference-in-ai-aria = Reference { $mention } in AI Chat

common-status-ready = Ready
common-status-running = Streaming
common-status-error = Error
common-status-empty = Nothing here yet

theme-preset-oscilloscope = Oscilloscope
theme-preset-obsidian = Obsidian
theme-preset-parchment = Parchment

ai-reasoning-title = Reasoning
ai-reasoning-streaming-badge = Thinking…
ai-reasoning-chars =
    { $chars ->
        [one] 1 char
       *[other] { $chars } chars
    }
ai-reasoning-toggle =
    .aria-label = Toggle reasoning details
ai-tool-status-running = Running
ai-tool-status-success = Completed
ai-tool-status-error = Failed
ai-tool-toggle =
    .aria-label = Toggle tool invocation details
ai-branch-prev =
    .aria-label = Previous branch
ai-branch-next =
    .aria-label = Next branch
ai-prompt-send = Send
ai-prompt-stop = Stop

# UI Primitives chrome (MarkdownText, CodeBlock, DiffBlock, JsonTree)
dsh-code-label = Code
dsh-code-copy = Copy
dsh-code-copied = Copied
dsh-code-wrap = Wrap lines
dsh-code-unwrap = Disable line wrap
dsh-markdown-footnotes = Footnotes
dsh-diff-collapse = Collapse diff
dsh-diff-collapse-aria = Collapse hidden diff lines
dsh-diff-expand =
    { $hidden ->
        [one] Show 1 more line
       *[other] Show { $hidden } more lines
    }
dsh-diff-expand-aria =
    { $hidden ->
        [one] Expand 1 hidden diff line
       *[other] Expand { $hidden } hidden diff lines
    }
dsh-json-tree-label = JSON inspector
dsh-json-copy-value = Copy value
dsh-json-copy-json = Copy JSON
dsh-json-copy-path = Copy path
dsh-json-copy-pretty-json = Copy formatted JSON
dsh-json-copy-compact-json = Copy compact JSON
dsh-json-copied = Copied
dsh-json-copy-failed = Copy failed
dsh-json-collapse-node = Collapse node
dsh-json-expand-node = Expand node
dsh-json-copy-button-title = { $action }
