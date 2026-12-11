# Studio AI Copilot localization (zh-CN)
studio-agent-title = AI 创作助手
studio-agent-new-session =
    .aria-label = 新建 AI 创作对话
    .title = 新建对话
studio-agent-close =
    .aria-label = 收起 AI 创作助手
    .title = 收起助手

studio-agent-session-select-aria = 选择 AI 创作对话
studio-agent-session-new-draft = 新对话
studio-agent-session-untitled = 创作会话
studio-agent-model-select-aria = 选择 AI 创作模型
studio-agent-model-default = 默认模型

studio-agent-context-project = 当前项目：{ $title }
studio-agent-context-focused = 聚焦图层：{ $title }
studio-agent-context-none = 暂未选中项目

studio-agent-empty-title = AI 创作工坊助手
studio-agent-empty-desc = 可直接读写当前项目的提示词、触发词条、世界状态、沙箱规则脚本与全屏自定义前端界面。输入 @ 可按分类引用任意可编辑元素或媒体素材。

studio-agent-quick-full-stage-chip = 设计接管整个界面的自定义游戏 UI
studio-agent-quick-full-stage-prompt-upgrade = 请帮我基于 { $project } 的题材、世界状态与机制，将 { $ui } 升级为接管整个视口的全屏自定义游戏界面（mode: "stage"），完整整合剧情对话流（snap.turns）、玩家主输入框（sendPrompt / cancelTurn / regenerateTurn）与自定义交互面板。
studio-agent-quick-full-stage-prompt = 请结合 { $target } 的题材、世界状态与机制，为我设计一套接管整个视口的全屏自定义游戏界面（mode: "stage"），完整整合剧情对话流（snap.turns）、玩家主输入框（sendPrompt / cancelTurn / regenerateTurn）与自定义交互面板。
studio-agent-quick-full-stage-prompt-generic = 请结合当前项目的题材、世界状态与机制，为我设计一套接管整个视口的全屏自定义游戏界面（mode: "stage"），完整整合剧情对话流（snap.turns）、玩家主输入框（sendPrompt / cancelTurn / regenerateTurn）与自定义交互面板。

studio-agent-starter-stage-label = 设计全屏自定义游戏界面
studio-agent-starter-stage-prompt = 请结合 { $target } 的题材与世界状态，设计一套响应式的全屏游戏舞台自定义前端界面（mode: "stage"），并接入 window.Virtualism 状态与操作。
studio-agent-starter-stage-prompt-generic = 请为当前项目设计一套响应式的全屏游戏舞台自定义前端界面（mode: "stage"），并接入 window.Virtualism 状态与操作。

studio-agent-starter-expand-label = 完善提示词、触发词与角色状态
studio-agent-starter-expand-prompt = 请先读取 { $target } 的结构，帮我补充常驻提示词、按需触发词条、世界状态字段以及登场角色配置。
studio-agent-starter-expand-prompt-generic = 请先巡检工作区项目结构，帮我补充常驻提示词、按需触发词条、世界状态字段以及登场角色配置。

studio-agent-starter-mechanic-label = 编写并测试沙箱规则脚本
studio-agent-starter-mechanic-prompt = 请为 { $target } 编写一个使用 ctx.dice.roll 的确定性沙箱规则脚本，并在写入后用沙箱工具实际试跑验证。
studio-agent-starter-mechanic-prompt-generic = 请为当前项目编写一个使用 ctx.dice.roll 的确定性沙箱规则脚本，并在写入后用沙箱工具实际试跑验证。

studio-agent-tool-inspect-workspace = 巡检工作区与资产
studio-agent-tool-read-layer = 读取图层结构
studio-agent-tool-upsert-layer = 编辑项目/图层
studio-agent-tool-design-frontend = 设计自定义前端界面
studio-agent-tool-test-mechanic = 沙箱测试规则脚本
studio-agent-tool-delete-layer = 删除图层
studio-agent-tool-mode-stage = 全屏舞台
studio-agent-tool-mode-sidebar = 侧边分屏
studio-agent-tool-mode-hud = HUD 面板
studio-agent-tool-jump-layer = 查看图层
studio-agent-tool-preview-frontend = 预览前端
studio-agent-tool-deleted-count = 已删除 { $count } 个图层
studio-agent-tool-error = [{ $code }] { $message }

studio-agent-turn-aborted = 已停止生成
studio-agent-turn-interrupted = 本轮已中断

studio-agent-input =
    .placeholder = 向 AI 助手描述创作需求，输入 @ 按分类引用提示词/状态/角色/前端/素材，Enter 发送…
    .aria-label = 向 AI 创作助手输入指令

studio-agent-mention-btn = 引用资产
    .aria-label = 引用工作区资产
    .title = 引用提示词、触发词、状态、脚本、角色、图层或媒体素材
studio-agent-upload-media-btn = 上传素材
    .aria-label = 上传图片或音频素材
    .title = 上传本地图片或音频素材到工作区 CAS 库
studio-agent-uploading-media = 上传中…
studio-agent-drop-hint = 松开以上传图片或音频素材并自动插入引用
studio-agent-unsupported-file = 仅支持上传 PNG、JPEG、WebP、GIF、SVG 图片或音频素材。
studio-agent-send-btn = 发送
    .aria-label = 发送消息
    .title = 发送消息（Enter）
studio-agent-cancel-btn = 停止
    .aria-label = 停止生成
    .title = 停止生成

studio-agent-mention-popover-aria = 可引用的工作区元素与媒体素材
studio-agent-mention-categories-aria = 按资产分类筛选
studio-agent-mention-tab-hint = Tab 切换分类 · ↑↓ 选择 · Enter 插入
studio-agent-mention-cat-all = 全部
studio-agent-mention-section-sections = 提示词
studio-agent-mention-section-triggers = 触发词
studio-agent-mention-section-state = 状态与表
studio-agent-mention-section-scripts = 脚本与界面
studio-agent-mention-section-capabilities = 角色与开场
studio-agent-mention-section-layers = 项目与图层
studio-agent-mention-section-media = 媒体素材

studio-agent-mention-slot-preamble = 前置
studio-agent-mention-slot-body = 主体
studio-agent-mention-slot-postamble = 后置
studio-agent-mention-channel-lore = 设定
studio-agent-mention-channel-rule = 规则
studio-agent-mention-state-secret = 私密
studio-agent-mention-kind-table = 数据表
studio-agent-mention-table-entries = { $count } 项
studio-agent-mention-kind-script = 脚本
studio-agent-mention-ui-stage = 全屏舞台
studio-agent-mention-ui-sidebar = 侧栏分屏
studio-agent-mention-ui-hud = HUD 面板
studio-agent-mention-kind-actor = 角色
studio-agent-mention-kind-opening = 开场
studio-agent-mention-kind-project = 项目
studio-agent-mention-kind-local = 项目内层
studio-agent-mention-kind-shared = 公共模块
studio-agent-mention-empty = 未找到匹配的提示词、触发词、状态、脚本、角色、图层或素材。

studio-agent-chip-kind-project = 项目
studio-agent-chip-kind-layer = 图层
studio-agent-chip-kind-section = 提示词
studio-agent-chip-kind-trigger = 触发词
studio-agent-chip-kind-state = 状态
studio-agent-chip-kind-table = 数据表
studio-agent-chip-kind-script = 脚本
studio-agent-chip-kind-ui = 前端
studio-agent-chip-kind-actor = 角色
studio-agent-chip-kind-opening = 开场
studio-agent-chip-kind-cas = 素材
studio-agent-chip-label = { $kind } · { $label }
studio-agent-chip-jump-aria = 跳转到 { $kind }：{ $label }（{ $canonical }）
studio-agent-user-mention-layer-aria = 查看图层 { $id }
