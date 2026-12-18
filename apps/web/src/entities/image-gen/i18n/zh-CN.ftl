# Universal Image Generation entity localization (zh-CN)

# Protocols
image-gen-protocol-google-gemini = Google Gemini
image-gen-protocol-google-gemini-hint = 调用 Google Gemini 原生图像生成接口（Nano Banana / Imagen）。
image-gen-protocol-openai-images = OpenAI 兼容协议
image-gen-protocol-openai-images-hint = 支持 OpenAI、SiliconFlow（硅基流动）、OneAPI / NewAPI 等 /images/generations 端点。
image-gen-protocol-dashscope-async = 阿里百炼 · 通义万相
image-gen-protocol-dashscope-async-hint = 异步任务协议，适配通义万相（Wanx）云端绘图服务。
image-gen-protocol-sd-webui = 本地 SD WebUI / Forge
image-gen-protocol-sd-webui-hint = 连接本地或局域网 Stable Diffusion WebUI / Forge（/sdapi/v1/txt2img），默认免密钥。
image-gen-protocol-comfyui = 本地 ComfyUI
image-gen-protocol-comfyui-hint = 连接本地或局域网 ComfyUI 服务，支持自定义 API 工作流 JSON 模板。

# Aspect Ratios
image-gen-aspect-1-1 = 1:1 方形
image-gen-aspect-3-4 = 3:4 竖版立绘
image-gen-aspect-4-3 = 4:3 横版插图
image-gen-aspect-16-9 = 16:9 宽屏场景
image-gen-aspect-9-16 = 9:16 竖屏壁纸

# ImageGenDialog
image-gen-dialog-title = AI 图像生成
image-gen-dialog-desc = 使用已配置的云端或本地图像生成路由创作插画、角色立绘与场景素材，结果将自动归档到媒体库（CAS）。
image-gen-dialog-route-label = 生成路由
image-gen-dialog-route-aria = 选择图像生成路由
image-gen-dialog-route-auto = 自动优选已就绪路由
image-gen-dialog-route-auto-resolved = 自动优选（当前：{ $route }）
image-gen-dialog-no-ready-banner = 当前暂无可用的图像生成路由。请先在设置中配置云端 API 密钥，或启用本地 SD WebUI / ComfyUI 路由。
image-gen-dialog-open-settings-btn = 前往设置配置
image-gen-dialog-prompt-label = 画面提示词
image-gen-dialog-prompt-input =
    .placeholder = 描述想要生成的画面主体、构图、光影与艺术风格…
    .aria-label = 图像生成提示词
image-gen-dialog-negative-label = 反向提示词（可选）
image-gen-dialog-negative-input =
    .placeholder = 不希望出现的元素，例如：模糊、畸形手指、水印…
    .aria-label = 反向提示词
image-gen-dialog-aspect-label = 画面比例
image-gen-dialog-refs-label = 参考图（可选，已选 { $count } / { $max }）
image-gen-dialog-refs-hint = 从媒体库中选择参考图以保持角色外观或画风一致。
image-gen-dialog-ref-toggle-aria = 切换参考图「{ $label }」
image-gen-dialog-generate-btn = 开始生成
image-gen-dialog-regenerate-btn = 重新生成
image-gen-dialog-generating-btn = 正在生成图像…
image-gen-dialog-preview-alt = AI 生成图像预览
image-gen-dialog-saved-notice = 已自动保存至工作区媒体库
image-gen-dialog-meta-elapsed = 耗时 { $ms } ms
image-gen-dialog-copy-uri-btn = 复制 CAS URI
image-gen-dialog-copied-uri-btn = 已复制 URI
image-gen-dialog-apply-btn = 应用此图片
image-gen-dialog-error-banner = 生成失败：{ $message }

# ImageGenSettingsCard
image-gen-settings-title = 图像生成服务
image-gen-settings-desc = 统一配置云端与本地生图路由（Gemini、OpenAI / SiliconFlow / OneAPI、通义万相、SD WebUI、ComfyUI），供运行时插画工具、工坊素材与自定义界面共用。
image-gen-settings-test-btn = 测试生图
image-gen-settings-add-route-btn = 添加自定义生图路由
image-gen-settings-default-route-label = 默认生图路由
image-gen-settings-default-route-aria = 选择默认图像生成路由
image-gen-settings-effective-badge = 当前生效：{ $route }
image-gen-settings-no-effective-badge = 暂无可用路由
image-gen-settings-loading = 正在加载生图路由配置…
image-gen-settings-empty = 尚未加载到图像生成路由配置。
image-gen-settings-error-banner = 图像生成配置操作失败：{ $message }
image-gen-settings-notice-saved = 已保存生图路由「{ $target }」
image-gen-settings-notice-default = 已将默认生图路由切换为「{ $target }」
image-gen-settings-notice-deleted = 已删除自定义路由「{ $target }」
image-gen-settings-notice-reset = 已将内置路由「{ $target }」恢复为默认配置

# Route Row Badges & Actions
image-gen-badge-ready = 已就绪
image-gen-badge-missing-cred = 缺少凭据
image-gen-badge-disabled = 已停用
image-gen-badge-keyless = 本地免密
image-gen-badge-builtin = 内置
image-gen-badge-custom = 自定义
image-gen-badge-default = 默认
image-gen-badge-prompt-guide = 已配写词规范
image-gen-route-toggle-aria = 启用或停用生图路由「{ $label }」
image-gen-route-edit-btn = 编辑路由
image-gen-route-collapse-btn = 收起
image-gen-route-save-btn = 保存路由
image-gen-route-set-default-btn = 设为默认
image-gen-route-reset-btn = 恢复默认
image-gen-route-delete-btn = 删除路由
image-gen-route-mention-copy-aria = 复制生图模型引用标识 { $mention }
image-gen-route-mention-copy-title = 点击复制 { $mention }，可在工坊 AI 会话中引用此生图模型
image-gen-route-mention-copied-aria = 已复制 { $mention }
image-gen-route-mention-copied-title = 已复制 { $mention }

# Route Editor Fields
image-gen-custom-form-title = 新增自定义图像生成路由
image-gen-custom-form-desc = 可接入 OneAPI / NewAPI、自定义 SiliconFlow 模型或局域网 ComfyUI / SD WebUI 服务。
image-gen-field-id-label = 路由 ID
image-gen-field-id-input =
    .placeholder = 例如：my-oneapi-flux
    .aria-label = 生图路由 ID
image-gen-field-label-label = 显示名称
image-gen-field-label-input =
    .placeholder = 例如：我的 OneAPI Flux
    .aria-label = 生图路由显示名称
image-gen-field-protocol-label = 协议类型
image-gen-field-protocol-aria = 选择生图协议类型
image-gen-field-base-url-label = 接口 Base URL
image-gen-field-base-url-input =
    .placeholder = https://api.example.com/v1
    .aria-label = 生图接口 Base URL
image-gen-field-model-label = 模型名称（Model / Checkpoint）
image-gen-field-model-input =
    .placeholder = 例如：gpt-image-1、Kwai-Kolors/Kolors 或模型文件名
    .aria-label = 生图模型名称
image-gen-field-api-key-env-label = API 密钥环境变量名（本地免密可留空）
image-gen-field-api-key-env-input =
    .placeholder = 例如：SILICONFLOW_API_KEY
    .aria-label = 生图凭据环境变量名
image-gen-field-secret-label = 直接写入 API 密钥（可选，写入凭据库）
image-gen-field-secret-input =
    .placeholder = 留空则保持现有凭据不变
    .aria-label = 生图 API 密钥值
image-gen-field-aspect-label = 路由默认比例（可选）
image-gen-field-aspect-aria = 选择路由默认画面比例
image-gen-field-aspect-unset = 跟随调用方（默认 1:1）
image-gen-field-workflow-label = ComfyUI API 工作流 JSON 模板（可选）
image-gen-field-workflow-hint = 留空使用内置标准文生图模板；自定义 JSON 可使用以下占位符：
image-gen-field-workflow-input =
    .placeholder = 粘贴 ComfyUI 「Save (API Format)」导出的 JSON 对象…
    .aria-label = ComfyUI 工作流 JSON 模板
image-gen-field-ref-workflow-label = ComfyUI 多参考图工作流 JSON 模板（可选，1..4 参考图自动切换）
image-gen-field-ref-workflow-hint = 当请求附带角色立绘或参考图时自动启用；未填充的 LoadImage 槽位（reference_image_1..4）将自动裁剪。留空则复用上方模板。
image-gen-field-ref-workflow-input =
    .placeholder = 粘贴包含 { "{{" }reference_image_1{ "}}" }..{ "{{" }reference_image_4{ "}}" } 的多参考图 API JSON…
    .aria-label = ComfyUI 多参考图工作流 JSON 模板
image-gen-field-prompt-guide-label = 生图提示词规范（可选）
image-gen-field-prompt-guide-hint = 附加该模型的 Markdown 写词规范后，在工坊会话中使用 @image-model:<路由ID> 引用此模型时，AI 将严格遵循该规范的语法与结构编写画面提示词。
image-gen-field-prompt-guide-char-count = { $count } 字符
image-gen-field-prompt-guide-import-btn = 导入 .md / .txt
image-gen-field-prompt-guide-import-aria = 导入模型提示词规范文本文件
image-gen-field-prompt-guide-clear-btn = 清空
image-gen-field-prompt-guide-import-error = 读取规范文件失败，请确认文件为可读的 UTF-8 文本。
image-gen-field-prompt-guide-input =
    .placeholder = 粘贴或导入该模型的 Markdown / 纯文本提示词编写规范（如构图结构、风格前缀、禁用标签等）…
    .aria-label = 生图提示词规范

# Validation Errors
image-gen-validation-invalid-id = 路由 ID 仅允许小写字母、数字、点、短横线或下划线，且不可为 auto。
image-gen-validation-empty-label = 请填写路由显示名称。
image-gen-validation-invalid-url = 请输入合法的 http:// 或 https:// 接口地址。
image-gen-validation-invalid-env = 环境变量名需符合 POSIX 命名规范（如 OPENAI_API_KEY）。
image-gen-validation-invalid-workflow = ComfyUI 工作流模板必须是合法的 JSON 对象。
image-gen-validation-prompt-guide-too-long = 生图提示词规范内容过长，最多允许 262,144 个字符。
image-gen-validation-invalid-config = 路由配置校验未通过，请检查各项输入。
