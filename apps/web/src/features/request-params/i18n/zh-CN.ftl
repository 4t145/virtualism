# LLM Request Parameters localization (zh-CN)
request-params-trigger-label = 参数
request-params-trigger-aria = 配置模型请求参数
request-params-trigger-title = 请求参数（温度、最大输出与停止词）
request-params-badge-temp = T { $value }
request-params-badge-stop = { $count } 停止词

request-params-scope-session-title = 当前会话参数
request-params-scope-global-title = 全局默认参数
request-params-status-overridden = 会话已覆盖
request-params-status-following-global = 跟随全局默认
request-params-status-custom-global = 已设全局默认
request-params-status-model-default = 跟随模型默认
request-params-reset-to-global = 重置跟随全局默认
request-params-promote-to-global = 设为全局默认
request-params-reset-model-default = 恢复模型默认
request-params-apply-btn = 应用参数

request-params-temp-label = 采样温度
request-params-temp-follow-default = 跟随模型默认
request-params-temp-custom = 自定义
request-params-temp-switch-aria = 启用或关闭自定义采样温度
request-params-temp-slider-aria = 采样温度滑块
request-params-temp-input-aria = 采样温度数值
request-params-temp-reset-btn = 重置默认
request-params-temp-hint = 较低值更稳重确定，较高值更有创造力（0.00 – 2.00）。

request-params-max-tokens-label = 最大输出上限
request-params-max-tokens-preset-default = 默认
request-params-max-tokens-input =
    .placeholder = 留空跟随模型默认（256 – 262144）
    .aria-label = 最大输出 Token 上限
request-params-max-tokens-hint = 限制单步最大输出 Token（含推理过程），避免超长思考耗尽额度。

request-params-stop-label = 停止词
request-params-stop-input =
    .placeholder = 用逗号或换行分隔，最多 4 条（每条 ≤ 64 字符）
    .aria-label = 停止词列表
request-params-stop-hint = DeepSeek 原生路由支持停止词；通过 pi-ai 协议路由（Google / Anthropic / OpenAI 等）时将自动省略以避免协议报错。

request-params-err-temperature = 采样温度必须为 0.00 到 2.00 之间的有限数值。
request-params-err-max-tokens = 最大输出上限必须为 256 到 262144 之间的整数。
request-params-err-stop-count = 停止词最多支持 4 条。
request-params-err-stop-length = 每条停止词长度不能超过 64 个字符。

request-params-settings-title = 默认请求参数
request-params-settings-desc = 为所有对话与故事会话设置全局默认采样温度、最大输出上限与停止词（会话顶部栏可随时按会话单独覆盖）。
request-params-settings-save = 保存默认参数
request-params-settings-saved = 已保存全局默认请求参数。
request-params-settings-reset-saved = 已恢复跟随模型默认参数。
request-params-settings-error = 保存请求参数失败：{ $message }
