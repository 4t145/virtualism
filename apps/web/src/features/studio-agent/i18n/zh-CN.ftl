# Studio AI Copilot localization (zh-CN)
studio-agent-title = AI 助手
studio-agent-status-working = 生成中
studio-agent-new-session =
    .aria-label = 新建 AI 助手对话
    .title = 新建对话
studio-agent-close =
    .aria-label = 收起 AI 助手
    .title = 收起助手

studio-agent-session-select-aria = 选择 AI 助手对话
studio-agent-session-new-draft = 新对话
studio-agent-session-untitled = 工坊会话
studio-agent-model-select-aria = 选择 AI 助手模型
studio-agent-model-default = 默认模型

studio-agent-context-project = 当前项目：{ $title }
studio-agent-context-focused = 当前图层：{ $title }
studio-agent-context-none = 未选中项目

studio-agent-empty-title = 工坊 AI 助手
studio-agent-empty-desc = 读写当前项目的提示词、触发词条、状态字段、沙箱脚本与自定义前端界面。输入 @ 可按分类引用项目元素或媒体文件。

studio-agent-quick-full-stage-chip = 生成全屏自定义界面
studio-agent-quick-full-stage-prompt-upgrade = 基于 { $project } 的状态字段与规则，将 { $ui } 升级为全屏自定义界面（mode: "stage"），集成对话流（snap.turns）、主输入框（sendPrompt / cancelTurn / regenerateTurn）与交互面板。
studio-agent-quick-full-stage-prompt = 基于 { $target } 的状态字段与规则，设计全屏自定义界面（mode: "stage"），集成对话流（snap.turns）、主输入框（sendPrompt / cancelTurn / regenerateTurn）与交互面板。
studio-agent-quick-full-stage-prompt-generic = 基于当前项目的状态字段与规则，设计全屏自定义界面（mode: "stage"），集成对话流（snap.turns）、主输入框（sendPrompt / cancelTurn / regenerateTurn）与交互面板。

studio-agent-starter-stage-label = 设计全屏自定义界面
studio-agent-starter-stage-prompt = 基于 { $target } 的状态字段设计响应式全屏自定义前端界面（mode: "stage"），接入 window.Virtualism 状态与操作。
studio-agent-starter-stage-prompt-generic = 为当前项目设计响应式全屏自定义前端界面（mode: "stage"），接入 window.Virtualism 状态与操作。

studio-agent-starter-expand-label = 完善提示词、触发词与状态配置
studio-agent-starter-expand-prompt = 读取 { $target } 的结构，补充常驻提示词、触发词条、状态字段与角色配置。
studio-agent-starter-expand-prompt-generic = 检查工作区项目结构，补充常驻提示词、触发词条、状态字段与角色配置。

studio-agent-starter-mechanic-label = 编写并测试沙箱规则脚本
studio-agent-starter-mechanic-prompt = 为 { $target } 编写使用 ctx.dice.roll 的沙箱规则脚本，并在写入后用沙箱工具测试验证。
studio-agent-starter-mechanic-prompt-generic = 为当前项目编写使用 ctx.dice.roll 的沙箱规则脚本，并在写入后用沙箱工具测试验证。

studio-agent-tool-list-files = 列出工作区文件
studio-agent-tool-read-file = 读取项目文件
studio-agent-tool-write-file = 写入项目文件
studio-agent-tool-edit-file = 编辑文件差异
studio-agent-tool-move-file = 移动或重命名文件
studio-agent-tool-delete-file = 删除项目文件
studio-agent-tool-grep-files = 搜索项目文件
studio-agent-tool-create-project = 创建项目目录
studio-agent-tool-validate-project = 校验项目完整性
studio-agent-tool-validate-ok = 校验通过
studio-agent-tool-validate-issues = 发现 { $count } 项问题
studio-agent-tool-open-file-ide = 在工程视图打开
studio-agent-tool-inspect-workspace = 检查工作区与资源
studio-agent-tool-read-layer = 读取图层结构
studio-agent-tool-upsert-layer = 编辑项目/图层
studio-agent-tool-design-frontend = 编辑自定义界面
studio-agent-tool-test-mechanic = 测试沙箱脚本
studio-agent-tool-delete-layer = 删除图层
studio-agent-tool-generate-image = 生成图像素材
studio-agent-tool-stream-chars = 已接收 { $count } 字符
studio-agent-tool-mode-stage = 全屏界面
studio-agent-tool-mode-sidebar = 侧边分屏
studio-agent-tool-mode-hud = 顶部面板
studio-agent-tool-jump-layer = 查看图层
studio-agent-tool-preview-frontend = 预览前端
studio-agent-tool-deleted-count = 已删除 { $count } 个图层
studio-agent-tool-error = [{ $code }] { $message }

studio-agent-turn-aborted = 已停止生成
studio-agent-turn-interrupted = 本轮已中断

studio-agent-elapsed-seconds = { $seconds }s
studio-agent-elapsed-minutes = { $minutes }m { $seconds }s
studio-agent-activity-creating-session = 正在创建工坊会话…
studio-agent-activity-submitting = 正在提交指令并同步工作区上下文…
studio-agent-activity-waiting-model = AI 正在分析上下文并思考…
studio-agent-activity-waiting-model-step = 第 { $step } 步 · 正在结合工具结果继续推理…
studio-agent-activity-reasoning = AI 正在深度思考（已推理 { $chars } 字）…
studio-agent-activity-streaming-tool = 正在生成「{ $tool }」参数（已传输 { $chars } 字符）…
studio-agent-activity-executing-tool = 正在执行「{ $tool }」…
studio-agent-activity-executing-image = 正在调用生图模型绘制素材…
studio-agent-activity-streaming-reply = AI 正在输出回复（{ $chars } 字）…

studio-agent-input =
    .placeholder = 输入指令，使用 @ 引用提示词/状态/角色/前端/素材，Enter 发送…
    .aria-label = 向 AI 助手输入指令

studio-agent-mention-btn = 引用元素
    .aria-label = 引用工作区元素
    .title = 引用提示词、触发词、状态、脚本、角色、图层或媒体文件
studio-agent-upload-media-btn = 上传媒体
    .aria-label = 上传图片或音频文件
    .title = 上传图片或音频到 CAS 存储
studio-agent-uploading-media = 上传中…
studio-agent-drop-hint = 松开以上传图片或音频文件并插入引用
studio-agent-unsupported-file = 仅支持上传 PNG、JPEG、WebP、GIF、SVG 图片或音频文件。
studio-agent-send-btn = 发送
    .aria-label = 发送消息
    .title = 发送消息（Enter）
studio-agent-cancel-btn = 停止
    .aria-label = 停止生成
    .title = 停止生成

studio-agent-mention-popover-aria = 可引用的工作区元素与媒体文件
studio-agent-mention-categories-aria = 按分类筛选引用
studio-agent-mention-tab-hint = Tab 切换分类 · ↑↓ 选择 · Enter 插入
studio-agent-mention-cat-all = 全部
studio-agent-mention-section-files = 项目文件
studio-agent-mention-section-sections = 提示词
studio-agent-mention-section-triggers = 触发词
studio-agent-mention-section-state = 状态与表
studio-agent-mention-section-scripts = 脚本与界面
studio-agent-mention-section-capabilities = 角色与开场
studio-agent-mention-section-layers = 项目与图层
studio-agent-mention-section-media = 媒体文件
studio-agent-mention-section-image-models = 生图模型

studio-agent-mention-slot-preamble = 前置
studio-agent-mention-slot-body = 主体
studio-agent-mention-slot-postamble = 后置
studio-agent-mention-channel-lore = 词条
studio-agent-mention-channel-rule = 规则
studio-agent-mention-state-secret = 私密
studio-agent-mention-kind-table = 数据表
studio-agent-mention-table-entries = { $count } 项
studio-agent-mention-kind-script = 脚本
studio-agent-mention-ui-stage = 全屏界面
studio-agent-mention-ui-sidebar = 侧栏分屏
studio-agent-mention-ui-hud = 顶部面板
studio-agent-mention-kind-actor = 角色
studio-agent-mention-kind-opening = 开场
studio-agent-mention-kind-project = 项目
studio-agent-mention-kind-local = 项目内层
studio-agent-mention-kind-shared = 公共模块
studio-agent-mention-image-model-auto = 自动优选生图路由
studio-agent-mention-image-model-ready = 已就绪
studio-agent-mention-image-model-unconfigured = 未配置
studio-agent-mention-empty = 未找到匹配的提示词、触发词、状态、脚本、角色、图层、媒体文件或生图模型。

studio-agent-chip-kind-file = 文件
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
studio-agent-chip-kind-cas = 媒体
studio-agent-chip-kind-image-model = 生图模型
studio-agent-chip-label = { $kind } · { $label }
studio-agent-chip-jump-aria = 跳转到 { $kind }：{ $label }（{ $canonical }）
studio-agent-user-mention-layer-aria = 查看图层 { $id }
studio-agent-tool-show-diff-btn = 查看改动详情
studio-agent-tool-hide-diff-btn = 收起改动详情
studio-agent-tool-open-file-visual = 在右侧画布查看
