# Chat thread widget localization (en-US)
chat-thread-empty-title = Start a Conversation
chat-thread-empty-desc = Send a message below to begin.
chat-thread-mode-dm = Structured Output
chat-thread-mode-companion = Standard Chat
chat-thread-mode-multi-agent = Multi-Actor
chat-thread-zero-tools = 0 Tools
chat-thread-turn-count =
    { $count ->
        [one] 1 turn
       *[other] { $count } turns
    }
chat-thread-list-aria =
    .aria-label = Conversation timeline

# Generated Story Image Regeneration
chat-thread-image-default-alt = Story illustration
chat-thread-image-regen-version = v{ $version }
chat-thread-image-regen-same = Regenerate
chat-thread-image-regenerating = Generating…
chat-thread-image-regen-same-tip =
    .aria-label = Regenerate this image in place with the current prompt
    .title = Regenerate this image in place with the current prompt
chat-thread-image-regen-no-prompt-tip =
    .aria-label = Original prompt metadata is unavailable. Click Edit Prompt to enter a new prompt and regenerate.
    .title = Original prompt metadata is unavailable. Click Edit Prompt to enter a new prompt and regenerate.
chat-thread-image-regen-edit = Edit Prompt
chat-thread-image-regen-edit-tip =
    .aria-label = Edit the prompt, negative prompt, or aspect ratio and regenerate this image
    .title = Edit the prompt, negative prompt, or aspect ratio and regenerate this image
chat-thread-image-prompt-label = Image Prompt
chat-thread-image-prompt-input =
    .placeholder = Describe the scene, lighting, subject, and composition…
    .aria-label = Image prompt
chat-thread-image-negative-label = Negative Prompt (optional)
chat-thread-image-negative-input =
    .placeholder = Elements or artifacts to avoid, e.g. blurry, extra fingers…
    .aria-label = Negative prompt
chat-thread-image-aspect-label = Aspect Ratio
chat-thread-image-aspect-1-1 = 1:1
chat-thread-image-aspect-3-4 = 3:4
chat-thread-image-aspect-4-3 = 4:3
chat-thread-image-aspect-16-9 = 16:9
chat-thread-image-aspect-9-16 = 9:16
chat-thread-image-regen-confirm = Regenerate Image
chat-thread-image-regen-cancel = Cancel
chat-thread-image-regen-error = Image regeneration failed: { $detail }
chat-thread-image-regen-error-unknown = Image generation service returned an unknown error
chat-thread-image-regen-error-dismiss =
    .aria-label = Dismiss error notice
    .title = Dismiss error notice
