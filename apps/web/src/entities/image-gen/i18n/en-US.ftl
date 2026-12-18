# Universal Image Generation entity localization (en-US)

# Protocols
image-gen-protocol-google-gemini = Google Gemini
image-gen-protocol-google-gemini-hint = Native Google Gemini image generation API (Nano Banana / Imagen).
image-gen-protocol-openai-images = OpenAI-Compatible
image-gen-protocol-openai-images-hint = Supports OpenAI, SiliconFlow, OneAPI / NewAPI, and any /images/generations endpoint.
image-gen-protocol-dashscope-async = Alibaba DashScope (Wanx)
image-gen-protocol-dashscope-async-hint = Asynchronous task protocol for Alibaba Cloud Tongyi Wanxiang image generation.
image-gen-protocol-sd-webui = Local SD WebUI / Forge
image-gen-protocol-sd-webui-hint = Connects to local or LAN Stable Diffusion WebUI / Forge (/sdapi/v1/txt2img); keyless by default.
image-gen-protocol-comfyui = Local ComfyUI
image-gen-protocol-comfyui-hint = Connects to local or LAN ComfyUI with optional custom API Workflow JSON templates.

# Aspect Ratios
image-gen-aspect-1-1 = 1:1 Square
image-gen-aspect-3-4 = 3:4 Portrait
image-gen-aspect-4-3 = 4:3 Landscape
image-gen-aspect-16-9 = 16:9 Widescreen
image-gen-aspect-9-16 = 9:16 Vertical

# ImageGenDialog
image-gen-dialog-title = AI Image Generation
image-gen-dialog-desc = Generate illustrations, character portraits, and scene assets via your configured cloud or local image routes; outputs are saved to CAS media storage automatically.
image-gen-dialog-route-label = Generation Route
image-gen-dialog-route-aria = Select image generation route
image-gen-dialog-route-auto = Auto-select Ready Route
image-gen-dialog-route-auto-resolved = Auto ({ $route })
image-gen-dialog-no-ready-banner = No ready image generation route is available. Configure a cloud API key or enable a local SD WebUI / ComfyUI route in Settings.
image-gen-dialog-open-settings-btn = Open Settings
image-gen-dialog-prompt-label = Image Prompt
image-gen-dialog-prompt-input =
    .placeholder = Describe subject, composition, lighting, and art style…
    .aria-label = Image generation prompt
image-gen-dialog-negative-label = Negative Prompt (Optional)
image-gen-dialog-negative-input =
    .placeholder = Elements to avoid, e.g. blurry, extra fingers, watermark…
    .aria-label = Negative prompt
image-gen-dialog-aspect-label = Aspect Ratio
image-gen-dialog-refs-label = Reference Images (Optional, { $count } / { $max } selected)
image-gen-dialog-refs-hint = Attach workspace images for character or style consistency.
image-gen-dialog-ref-toggle-aria = Toggle reference image "{ $label }"
image-gen-dialog-generate-btn = Generate Image
image-gen-dialog-regenerate-btn = Regenerate
image-gen-dialog-generating-btn = Generating…
image-gen-dialog-preview-alt = Generated image preview
image-gen-dialog-saved-notice = Automatically saved to workspace Media Library
image-gen-dialog-meta-elapsed = { $ms } ms
image-gen-dialog-copy-uri-btn = Copy CAS URI
image-gen-dialog-copied-uri-btn = URI Copied
image-gen-dialog-apply-btn = Use Image
image-gen-dialog-error-banner = Generation failed: { $message }

# ImageGenSettingsCard
image-gen-settings-title = Image Generation Services
image-gen-settings-desc = Configure cloud and local image routes (Gemini, OpenAI / SiliconFlow / OneAPI, Tongyi Wanxiang, SD WebUI, ComfyUI) shared by runtime tools, Studio media, and custom HTML stages.
image-gen-settings-test-btn = Test Generation
image-gen-settings-add-route-btn = Add Custom Route
image-gen-settings-default-route-label = Default Image Route
image-gen-settings-default-route-aria = Select default image generation route
image-gen-settings-effective-badge = Active: { $route }
image-gen-settings-no-effective-badge = No Ready Route
image-gen-settings-loading = Loading image generation routes…
image-gen-settings-empty = No image generation routes loaded yet.
image-gen-settings-error-banner = Image generation configuration failed: { $message }
image-gen-settings-notice-saved = Saved image route "{ $target }"
image-gen-settings-notice-default = Default image route set to "{ $target }"
image-gen-settings-notice-deleted = Deleted custom route "{ $target }"
image-gen-settings-notice-reset = Reset built-in route "{ $target }" to defaults

# Route Row Badges & Actions
image-gen-badge-ready = Ready
image-gen-badge-missing-cred = Missing Key
image-gen-badge-disabled = Disabled
image-gen-badge-keyless = Local Keyless
image-gen-badge-builtin = Built-in
image-gen-badge-custom = Custom
image-gen-badge-default = Default
image-gen-badge-prompt-guide = Prompt Guide
image-gen-route-toggle-aria = Enable or disable image route "{ $label }"
image-gen-route-edit-btn = Edit Route
image-gen-route-collapse-btn = Collapse
image-gen-route-save-btn = Save Route
image-gen-route-set-default-btn = Set Default
image-gen-route-reset-btn = Reset Preset
image-gen-route-delete-btn = Delete Route
image-gen-route-mention-copy-aria = Copy image model handle { $mention }
image-gen-route-mention-copy-title = Copy { $mention } to reference this image model in Studio AI Chat
image-gen-route-mention-copied-aria = Copied { $mention }
image-gen-route-mention-copied-title = Copied { $mention }

# Route Editor Fields
image-gen-custom-form-title = Add Custom Image Generation Route
image-gen-custom-form-desc = Connect OneAPI / NewAPI gateways, custom SiliconFlow models, or LAN ComfyUI / SD WebUI servers.
image-gen-field-id-label = Route ID
image-gen-field-id-input =
    .placeholder = e.g. my-oneapi-flux
    .aria-label = Image route ID
image-gen-field-label-label = Display Name
image-gen-field-label-input =
    .placeholder = e.g. My OneAPI Flux
    .aria-label = Image route display name
image-gen-field-protocol-label = Protocol
image-gen-field-protocol-aria = Select image protocol
image-gen-field-base-url-label = Endpoint Base URL
image-gen-field-base-url-input =
    .placeholder = https://api.example.com/v1
    .aria-label = Image endpoint base URL
image-gen-field-model-label = Model (Model ID / Checkpoint)
image-gen-field-model-input =
    .placeholder = e.g. gpt-image-1, Kwai-Kolors/Kolors, or checkpoint filename
    .aria-label = Image model name
image-gen-field-api-key-env-label = API Key Env Var (blank for local keyless)
image-gen-field-api-key-env-input =
    .placeholder = e.g. SILICONFLOW_API_KEY
    .aria-label = Image API key environment variable
image-gen-field-secret-label = Write API Key Now (optional, saved to Credential Vault)
image-gen-field-secret-input =
    .placeholder = Leave blank to keep existing credential
    .aria-label = Image API key value
image-gen-field-aspect-label = Route Default Aspect Ratio (Optional)
image-gen-field-aspect-aria = Select route default aspect ratio
image-gen-field-aspect-unset = Caller Default (1:1)
image-gen-field-workflow-label = ComfyUI API Workflow JSON Template (Optional)
image-gen-field-workflow-hint = Leave blank for the built-in txt2img workflow; custom JSON supports placeholders:
image-gen-field-workflow-input =
    .placeholder = Paste JSON exported via ComfyUI "Save (API Format)"…
    .aria-label = ComfyUI workflow JSON template
image-gen-field-ref-workflow-label = ComfyUI Multi-Reference Workflow JSON Template (Optional, auto-used for 1..4 refs)
image-gen-field-ref-workflow-hint = Automatically selected when character portraits or reference images are attached; unused LoadImage slots (reference_image_1..4) are pruned automatically. Leave blank to reuse the template above.
image-gen-field-ref-workflow-input =
    .placeholder = Paste multi-reference API JSON using { "{{" }reference_image_1{ "}}" }..{ "{{" }reference_image_4{ "}}" }…
    .aria-label = ComfyUI multi-reference workflow JSON template
image-gen-field-prompt-guide-label = Prompt Writing Guide (Optional)
image-gen-field-prompt-guide-hint = Attach this model's Markdown prompt specification so AI agents follow its exact syntax and structure whenever @image-model:<routeId> is referenced in Studio.
image-gen-field-prompt-guide-char-count = { $count } chars
image-gen-field-prompt-guide-import-btn = Import .md / .txt
image-gen-field-prompt-guide-import-aria = Import model prompt guide text file
image-gen-field-prompt-guide-clear-btn = Clear
image-gen-field-prompt-guide-import-error = Failed to read the prompt guide file. Ensure it is a readable UTF-8 text file.
image-gen-field-prompt-guide-input =
    .placeholder = Paste or import this model's Markdown or plain-text prompt specification (caption structure, style opening, forbidden tags, etc.)…
    .aria-label = Prompt writing guide

# Validation Errors
image-gen-validation-invalid-id = Route ID must be a lowercase slug (a-z, 0-9, ., _, -) and cannot be "auto".
image-gen-validation-empty-label = Display name is required.
image-gen-validation-invalid-url = Enter a valid http:// or https:// base URL.
image-gen-validation-invalid-env = Env var must be a valid POSIX identifier (e.g. OPENAI_API_KEY).
image-gen-validation-invalid-workflow = ComfyUI workflow template must be a valid JSON object.
image-gen-validation-prompt-guide-too-long = Prompt writing guide exceeds the 262,144-character limit.
image-gen-validation-invalid-config = Route configuration is invalid; please check all fields.
