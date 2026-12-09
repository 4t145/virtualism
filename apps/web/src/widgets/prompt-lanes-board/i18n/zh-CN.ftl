# Layer Studio localization (zh-CN)
lanes-board-no-layers = 尚未发现可用提示词图层，可直接在此新建创作，或前往图层书架导入资源包。
lanes-board-save-error = 操作失败：{ $message }

# Top Document Bar
lanes-studio-untitled-layer = 未命名新图层
lanes-studio-doc-title = ★ { $title }
lanes-studio-badge-playable = 可直接开玩
lanes-studio-badge-brick = 模块积木
lanes-studio-status-draft = 未保存草稿
lanes-studio-unsaved-badge = 未保存改动
lanes-studio-saved-badge = 已保存
lanes-studio-new-doc-btn = 新建空白
lanes-studio-open-doc-btn = 切换已有…
lanes-studio-identity-title = 纯净原生对话
lanes-studio-telemetry-layers = 共 { $count } 层
lanes-studio-telemetry-tokens = ~{ $tokens } tok
lanes-studio-telemetry-tools = { $count } 个工具
lanes-studio-compile-preview-btn = 编译预览
lanes-studio-save-btn = 保存
lanes-studio-save-copy-btn = 另存为…
lanes-studio-opening-select-aria = 选择试玩开局序幕
lanes-studio-try-run-btn = 直接试玩
lanes-layer-saved-notice = 已保存作品「{ $title }」
lanes-layer-saved-copy-notice = 已另存为新作品「{ $title }」
lanes-recipe-deleted-notice = 已删除图层「{ $title }」

# Unified Work Save Dialog
lanes-work-save-title-new = 保存当前作品
lanes-work-save-title-copy = 另存为新作品
lanes-work-save-desc-new = 为当前作品起个名字并保存到图层书架，之后可随时直接开玩或作为下层基底复用。
lanes-work-save-desc-copy = 基于当前结构栈与「★ 本层」内容保存为一份独立副本，原图层保持不变。
lanes-work-save-field-title-label = 作品标题
lanes-work-save-field-title-input =
    .placeholder = 例如：雨夜咖啡馆 · 轻松陪伴版
    .aria-label = 作品标题
lanes-work-save-field-summary-label = 一句话简介（可选）
lanes-work-save-field-summary-input =
    .placeholder = 简短备注这套作品的风格、节奏或使用场景…
    .aria-label = 作品简介
lanes-work-save-field-playable-label = 设为可直接开玩
lanes-work-save-field-playable-desc = 开启后将出现在书架「可独立开局作品」区并提供直接开玩按钮；关闭则作为模块积木存放。
lanes-save-advanced-id-toggle = 高级：自定义图层 ID（自动生成：{ $previewId }）
lanes-save-field-id-input =
    .placeholder = 留空自动生成（{ $previewId }）
    .aria-label = 自定义图层 ID
lanes-save-field-id-hint = 仅允许小写字母、数字、点、短横线与下划线；中文名称会自动生成稳定的唯一标识。
lanes-work-save-payload-summary = 包含 { $bases } 个下层基底 · 本层 { $patches } 项内容声明
lanes-work-save-submit-new = 保存作品
lanes-work-save-submit-copy = 另存为副本
lanes-work-save-copy-default-title = { $title }（副本）
lanes-save-submitting = 正在保存…

# Left Column: Unified Work Structure Stack
lanes-stack-launching = 正在创建会话…
lanes-stack-work-heading = 本作品结构栈
lanes-stack-merged-selector = 合并总览（最终生效）
lanes-stack-merged-desc = 查看本层与下层基底合并后的最终内容与差异
lanes-stack-self-badge = 栈顶本层
lanes-stack-self-subtitle-with-base = 本层新增与对下层的覆盖补丁
lanes-stack-self-subtitle-standalone = 当前正在编辑的图层本身
lanes-stack-base-heading = ↓ 下层基底（上覆盖下）
lanes-stack-clear-base-btn = 清空基底
lanes-stack-base-empty-hint = 无下层基底（纯独立图层）。需要组合或打补丁时点下方添加。
lanes-stack-add-base-btn = 添加下层基底
lanes-stack-move-higher =
    .aria-label = 提升叠放优先级（移向栈顶）
    .title = 移向栈顶（优先覆盖下层）
lanes-stack-move-lower =
    .aria-label = 降低叠放优先级（移向栈底）
    .title = 移向栈底
lanes-stack-remove-layer =
    .aria-label = 从下层基底移出该层
lanes-tree-toggle-aria =
    .aria-label = 展开或折叠「{ $title }」的引用图层
lanes-tree-cycle-badge = 循环引用

lanes-dot-sections-title = 常驻提示词
lanes-dot-triggers-title = 按需触发词条
lanes-dot-state-title = 世界状态表
lanes-dot-capabilities-title = 功能开关

# Single-Purpose Layer Picker Dialog (add-base / open-doc)
lanes-catalog-heading = 全部可用图层
lanes-catalog-search-input =
    .placeholder = 搜索图层名称或 ID…
    .aria-label = 搜索图层目录
lanes-catalog-filter-all = 全部
lanes-catalog-filter-recipe = 配方/成品
lanes-catalog-filter-persona = 角色
lanes-catalog-filter-world-rules = 世界/规则
lanes-catalog-filter-tweak = 补丁
lanes-catalog-empty = 当前筛选条件下暂无匹配图层。
lanes-recipes-deps-badge = 引 { $count } 层
lanes-recipes-delete-aria =
    .aria-label = 删除图层「{ $title }」

lanes-picker-base-title = 选择下层基底图层
lanes-picker-base-desc = 挑选现有积木或配方垫在「★ 本层」下方；后加入的基底位于更上层。
lanes-picker-add-base-btn = 垫入基底
lanes-picker-current-self-badge = 当前本层
lanes-picker-in-base-badge = 已在基底中
lanes-picker-cycle-blocked = 不可循环引用
lanes-picker-playable-badge = 可直接开玩

lanes-picker-open-title = 打开已有图层
lanes-picker-open-desc = 选择要加载到工坊主画布进行编辑的图层或配方。
lanes-picker-open-doc-btn = 打开编辑
lanes-picker-currently-open-badge = 当前已打开

lanes-archetype-persona = 角色
lanes-archetype-lore = 世界
lanes-archetype-rules = 规则
lanes-archetype-preset = 预设
lanes-archetype-story = 剧场
lanes-archetype-tweak = 补丁
lanes-archetype-recipe = 配方

# Right Column: Cross-Layer Overrides Bar & 4 Content Tabs
lanes-overrides-heading = 跨层覆盖与合并（{ $count }）
lanes-overrides-clean = 各层内容互不冲突（无同名项覆盖或屏蔽）
lanes-overrides-category-sections = 常驻提示词
lanes-overrides-category-triggers = 触发词条
lanes-overrides-category-state = 世界状态
lanes-overrides-category-capabilities = 功能开关
lanes-overrides-cap-drama-xml = 戏剧 XML
lanes-overrides-cap-mechanics = 叙事机制
lanes-overrides-cap-a2ui = 动态界面
lanes-overrides-cap-multi-actor = 多角色群聊
lanes-overrides-cap-cast = 演员表
lanes-overrides-cap-openings = 开局序幕
lanes-overrides-pill = { $category } · { $item }：{ $origin } → { $winner }（{ $action }）
lanes-overrides-pill-single = { $category } · { $item }：{ $winner }（{ $action }）
lanes-overrides-pill-jump-aria =
    .aria-label = 切换至「{ $category }」查看「{ $item }」的变更详情
lanes-overrides-summary-added = 新增 { $count } 项: { $paths }
lanes-overrides-summary-added-one = 新增 { $paths }
lanes-overrides-summary-replaced = 修改 { $count } 项: { $paths }
lanes-overrides-summary-removed = 删除 { $count } 项: { $paths }
lanes-overrides-summary-mixed = { $parts }: { $paths }

lanes-prim-tab-sections = 常驻提示词
lanes-prim-tab-triggers = 按需触发词条
lanes-prim-tab-state = 世界状态表
lanes-prim-tab-capabilities = 功能开关

# Merged Overview Context & Write-Through Copy
lanes-merged-context-banner = 合并总览：展示「下层基底」与「★ 本层」叠加后的最终生效结果。此处的新增、改写、屏蔽与开关会直接写入「★ 本层」，不会改动任何下层基底。
lanes-section-revert-self =
    .aria-label = 撤销本层改写（恢复基底）
    .title = 撤销本层改写（恢复基底）
lanes-trigger-revert-self =
    .aria-label = 撤销本层改写（恢复基底）
    .title = 撤销本层改写（恢复基底）
lanes-action-restore = 恢复下层原版
lanes-action-restore-base = 撤销本层屏蔽（恢复基底）

# Read-Only Base Layer Inspector
lanes-base-readonly-title = 🔒 只读透视基底：{ $title }
lanes-base-readonly-desc = 为防止误改公共积木影响其他作品，下层基底在此仅支持只读查看。若需覆盖其内容，请切换到「★ 本层」或「合并总览」；若需直接修改原图层，请点击右侧单独打开。
lanes-base-readonly-open-btn = 单独打开编辑此图层 ↗
lanes-base-readonly-includes-label = 本基底进一步引用：
lanes-base-readonly-sections-empty = 该基底图层未声明常驻提示词。
lanes-base-readonly-triggers-empty = 该基底图层未声明按需触发词条。
lanes-base-readonly-state-empty = 该基底图层未声明世界状态字段或初始值。
lanes-base-readonly-caps-empty = 该基底图层未声明功能开关。
lanes-base-readonly-cap-enabled = 已开启
lanes-base-readonly-cap-disabled = 已关闭 / 屏蔽
lanes-base-readonly-schema-fields = 状态字段声明（只读）
lanes-base-readonly-initial-state = 初始世界状态补丁（只读）
lanes-base-readonly-player-persona = 玩家扮演人设：{ $name }

# Self-Layer Editor Metadata & Controls
lanes-editor-meta-heading-new = ★ 本层元数据（新作品草稿）
lanes-editor-meta-heading-edit = ★ 本层元数据与开关
lanes-editor-save-btn = 保存此作品
lanes-editor-reset-btn = 重置未保存修改
lanes-editor-title-label = 作品 / 图层名称
lanes-editor-title-input =
    .placeholder = 输入图层标题（新图层将自动推导 ID）…
    .aria-label = 图层标题
lanes-editor-id-label = 图层 ID
lanes-editor-id-input =
    .aria-label = 图层唯一标识 ID
lanes-editor-version-label = 版本
lanes-editor-version-input =
    .aria-label = 图层版本号
lanes-editor-archetype-label = 图层原型分类
lanes-editor-playable-label = 设为可直接开玩
lanes-editor-playable-desc = 开启后将出现在书架「可独立开局作品」区并提供直接开玩按钮
lanes-editor-summary-input =
    .placeholder = 简介说明该图层的定位、基调或用途（可选）…
    .aria-label = 图层简介
lanes-editor-invalid-layer-id = 图层 ID 仅允许以小写字母或数字开头的 1–64 位 slug（a-z、0-9、.、_、-）。
lanes-editor-invalid-actor-id = 角色 ID 仅允许小写字母、数字、点、短横线或下划线（如 elena）。
lanes-editor-order-input =
    .placeholder = 排序权重（默认 500）
    .aria-label = 排序权重
lanes-editor-actor-input =
    .placeholder = 可选角色隔离 ID（多角色群聊用）
    .aria-label = 角色隔离 ID

# Self-Layer Editor Tab 1: System Prompts
lanes-editor-sections-hint = 本层声明的常驻提示词，可替换、追加、前置拼接或屏蔽下层同名项
lanes-editor-sections-empty = 当前图层暂未添加此项内容。点击右上角按钮添加常驻提示词。
lanes-editor-cutout-section-badge = 已在 ★ 本层屏蔽
lanes-editor-mask-section-heading = 屏蔽下层同名项
lanes-editor-mask-section-input =
    .placeholder = 输入要屏蔽的下层段落 ID…
    .aria-label = 要屏蔽的段落 ID
lanes-editor-mask-btn = 添加屏蔽

# Self-Layer Editor Tab 2: Triggered Lore & Rules
lanes-editor-triggers-hint = 对话中按关键词、语义线索或状态条件按需注入的词条与规则，支持驻留与冷却轮数
lanes-editor-triggers-empty = 当前图层暂未添加此项内容。点击右上角按钮添加触发词条。
lanes-editor-trigger-channel-label = 词条类型
lanes-editor-sticky-input =
    .placeholder = 驻留轮数 stickyTurns
    .aria-label = 驻留轮数
lanes-editor-cooldown-input =
    .placeholder = 冷却轮数 cooldownTurns
    .aria-label = 冷却轮数
lanes-editor-cutout-trigger-badge = 已在 ★ 本层屏蔽
lanes-editor-mask-trigger-heading = 屏蔽下层同名项
lanes-editor-mask-trigger-input =
    .placeholder = 输入要屏蔽的下层触发词条 ID…
    .aria-label = 要屏蔽的触发词条 ID

# Self-Layer Editor Tab 3: World State
lanes-state-section-title = 世界状态表
lanes-state-fields-count = { $count } 个字段
lanes-state-zero-badge = 无状态模式 · 0 个状态工具
lanes-state-zero-desc = 未声明状态字段与初始值，会话以纯净对话运行，不注入 <current_state> 且不自动挂载 commit_turn_effects。
lanes-state-emergent-active-badge = 已启用状态追踪 · 自动挂载 commit_turn_effects
lanes-state-emergent-active-desc = 检测到世界状态字段或初始值，运行时将自动注入公开状态并向模型自动挂载 commit_turn_effects 工具。
lanes-state-visibility-public = 公开
lanes-state-visibility-secret = 私密（Secret）
lanes-state-kind-integer = 整数 (integer)
lanes-state-kind-number = 数值 (number)
lanes-state-kind-string = 文本 (string)
lanes-state-kind-boolean = 布尔 (boolean)
lanes-state-kind-object = 嵌套对象 (object)
lanes-state-kind-collection = 键值集合 (collection)
lanes-editor-state-fields-heading = 状态字段定义
lanes-editor-state-add-field = 添加状态字段
lanes-editor-state-fields-empty = 当前图层暂未添加此项内容。
lanes-editor-state-key-input =
    .placeholder = 字段键名（如 hp、trust、inventory）
    .aria-label = 状态字段键名
lanes-editor-state-kind-label = 字段类型
lanes-editor-state-visibility-label = 字段可见性
lanes-editor-state-min-input =
    .placeholder = 最小值 min（可选）
    .aria-label = 字段最小值
lanes-editor-state-max-input =
    .placeholder = 最大值 max（可选）
    .aria-label = 字段最大值
lanes-editor-state-desc-input =
    .placeholder = 字段含义说明（供给模型理解）…
    .aria-label = 状态字段说明
lanes-editor-state-object-props-hint = 以 JSON 对象编辑嵌套 properties（每个键对应一个合法 StateFieldSchema）：
lanes-editor-state-collection-items-hint = 以 JSON 对象编辑集合 itemFields（每个键对应一个合法 StateFieldSchema）：
lanes-editor-state-nested-input =
    .aria-label = 嵌套状态字段 Schema JSON
lanes-editor-state-nested-invalid = 嵌套 Schema 必须是合法的 StateFieldSchema 映射 JSON。
lanes-editor-mask-state-heading = 屏蔽下层同名项
lanes-editor-initial-state-heading = 初始世界状态（JSON）
lanes-editor-initial-state-input =
    .aria-label = 初始世界状态 JSON
lanes-editor-apply-json-btn = 校验并应用 JSON
lanes-editor-state-json-invalid = 请输入合法的 JSON 对象（例如 { "{ \"trust\": 20 }" }）。
lanes-editor-state-json-applied = 初始状态 JSON 已更新到草稿
lanes-folded-initial-state-toggle = 查看合并后的初始世界状态 JSON

# Self-Layer Editor Tab 4: Capabilities
lanes-cap-section-title = 功能开关与扩展配置
lanes-cap-tri-inherit = 沿用下层
lanes-cap-tri-enable = 开启
lanes-cap-tri-disable = 关闭
lanes-cap-inherited-on = 已由下层开启

lanes-cap-drama-xml-label = 结构化戏剧 XML（drama-xml）
lanes-cap-drama-xml-desc = 关闭时使用自然 Markdown 对话；开启后启用 <narration>/<speech> 分镜协议
lanes-cap-mechanics-label = 叙事机制与掷骰（mechanics）
lanes-cap-mechanics-desc = 开启后自动挂载 resolve_mechanic 工具
lanes-cap-a2ui-label = 声明式动态界面（a2ui）
lanes-cap-a2ui-desc = 开启后自动挂载 render_a2ui 工具以渲染动态交互界面
lanes-cap-multi-actor-label = 多角色群聊模式（multi-actor）
lanes-cap-multi-actor-desc = 开启后按角色隔离视角并行编排多角色发言
lanes-cap-cast-label = 演员与角色表现（cast）
lanes-cap-cast-desc = 配置登场角色头像、别名、主题色相及玩家扮演人设（不挂载额外工具）
lanes-cap-openings-label = 开局序幕分支（openings）
lanes-cap-openings-desc = 配置可选开场白分镜与初始状态覆写，赋予图层独立开局体验（不挂载额外工具）

lanes-multi-actor-max-label = 每轮最大并行发言角色数（maxActorsPerTurn）

lanes-cast-panel-heading = 演员表与玩家人设配置
lanes-cast-add-actor-btn = 添加演员
lanes-cast-actors-empty = 尚未配置演员，点击「添加演员」挂载角色头像与别名。
lanes-cast-actor-id-input =
    .placeholder = 角色 ID（如 aria）
    .aria-label = 演员角色 ID
lanes-cast-actor-name-input =
    .placeholder = 展示姓名（如 艾莉亚）
    .aria-label = 演员姓名
lanes-cast-actor-aliases-input =
    .placeholder = 别名（逗号分隔，可选）
    .aria-label = 演员别名
lanes-cast-actor-hue-input =
    .placeholder = 主题色相 0–360
    .aria-label = 演员主题色相
lanes-cast-actor-avatar-input =
    .placeholder = 可选头像 URI（cas://sha256/...）
    .aria-label = 演员头像 CAS URI
lanes-cast-invalid-avatar = 头像地址必须是合法的 cas://sha256/<64位小写十六进制> URI。
lanes-cast-hue-badge = 色相 { $hue }°
lanes-cast-player-persona-heading = 玩家扮演人设（playerPersona，可选）
lanes-cast-player-name-input =
    .placeholder = 玩家称呼（如 调查员）
    .aria-label = 玩家人设名称
lanes-cast-player-desc-input =
    .placeholder = 玩家身份简述（可选）
    .aria-label = 玩家人设简介

lanes-openings-panel-heading = 开局序幕分支编辑器
lanes-openings-add-btn = 新增开局分支
lanes-openings-id-input =
    .placeholder = 分支 ID（如 opening-rain）
    .aria-label = 开局分支 ID
lanes-openings-title-input =
    .placeholder = 分支标题（如 雨夜初遇）
    .aria-label = 开局分支标题
lanes-openings-segments-heading = 序幕分镜片段（旁白 / 角色台词）
lanes-openings-add-segment = 追加片段
lanes-openings-segment-kind-label = 片段类型
lanes-openings-segment-narration = 旁白 / 散文
lanes-openings-segment-speech = 角色台词
lanes-openings-segment-char-input =
    .placeholder = 角色 ID
    .aria-label = 台词角色 ID
lanes-openings-segment-emotion-input =
    .placeholder = 情绪标签
    .aria-label = 台词情绪标签
lanes-openings-segment-text-input =
    .placeholder = 输入开场旁白或角色台词 Markdown 内容…
    .aria-label = 序幕片段正文
lanes-openings-overrides-input =
    .placeholder = 可选状态覆写 JSON（stateOverrides，留空则不覆写）
    .aria-label = 开局状态覆写 JSON
lanes-openings-speech-char-required = 角色台词片段必须填写角色 ID。

# Live Compiled Preview & Trigger Probe Dialog
lanes-compile-dialog-title = 编译预览与触发测试
lanes-compile-dialog-desc = 查看当前作品最终编译生成的固定系统前缀、自动挂载工具与公开世界状态，并在触发测试沙盒中验证词条命中。
lanes-runtime-pane-heading = 实时编译预览
lanes-runtime-target-folded = 合并总览
lanes-runtime-tab-lanes = 实时预览
lanes-runtime-tab-probe = 触发测试
lanes-runtime-lane0-title = 固定系统前缀（KV 缓存区）
lanes-runtime-lane1-title = 对话输出模式
lanes-runtime-lane2-title = 当轮动态注入区
lanes-runtime-expr-markdown = 自然 Markdown 对话
lanes-runtime-expr-drama = 戏剧 XML 分镜
lanes-runtime-multi-actor-badge = 多角色群聊 · 最多 { $max } 角色/轮
lanes-runtime-openings-badge = { $count } 个开局分支
lanes-runtime-public-state-toggle = 公开 <current_state> 预览（已脱敏私密字段）

# Compiled Preview & Probe
lanes-compiled-heading = 完整系统提示词预览
lanes-compiled-host-badge = Host 编译
lanes-compiled-local-badge = 本地预估
lanes-compiled-copied = 已复制
lanes-compiled-empty-title = 纯净原生对话（无附加设定）
lanes-compiled-empty-desc = 无附加系统提示词，直接与基础模型对话。

# Provenance & Errors
lanes-prov-action-insert = 新增
lanes-prov-action-replace = 替换覆盖
lanes-prov-action-append = 追加内容
lanes-prov-action-prepend = 前置内容
lanes-prov-action-patch = 局部修改
lanes-prov-action-remove = 已屏蔽
lanes-prov-tooltip = 来源层：{ $origin } → 生效层：{ $winner }（{ $action }，共 { $steps } 层参与）

lanes-fold-error = 层栈展开异常 [{ $code }]：{ $message }
lanes-gate-when-blocked = 已拦截：「{ $blockId }」包含动态条件 ({ $when })，不得写入常驻提示词，否则会破坏 KV 缓存命中。
lanes-gate-macro-blocked = 已拦截：「{ $blockId }」包含动态变量 { $macro }，不得写入常驻提示词，否则每轮前缀缓存都会失效。

# Shared Section / Tool / Trigger Labels
lanes-tier0-heading = 常驻提示词
lanes-tier0-hint = 按顺序合并生效的常驻系统提示词，跨轮固定以保持 KV 缓存命中
lanes-tier0-section-count = { $count } 个生效段落
lanes-prefix-tokens-badge = ~{ $tokens } tok
lanes-tier0-empty = 当前作品尚未添加常驻提示词，将直接以纯净原生对话运行。
lanes-tier0-add-block = 新增提示词
lanes-tier0-block-id =
    .placeholder = 段 ID（如 persona:tone）
    .aria-label = 提示词段 ID
lanes-tier0-block-title =
    .placeholder = 可选标题（如 说话语气）
    .aria-label = 提示词段标题
lanes-tier0-block-content =
    .placeholder = 输入常驻设定或指令（禁用动态变量）…
    .aria-label = 提示词段正文
lanes-section-mode-label = 叠层方式
lanes-section-suppress =
    .aria-label = 写入 ★ 本层屏蔽（隐藏此项）
    .title = 写入 ★ 本层屏蔽（隐藏此项）
lanes-removed-sections-heading = 已在 ★ 本层屏蔽的提示词 ({ $count })

lanes-tools-heading = 自动挂载工具
lanes-tools-zero-badge = 0 工具（纯净自然对话）
lanes-tools-zero-desc = 未启用世界状态表、掷骰机制或动态界面，零工具开销，专注自然交流。
lanes-openings-heading = 开局序幕
lanes-openings-empty = 未定义预设开局，用户可直接发送首条消息开启对话。
lanes-actors-heading = 登场角色 ({ $count })

lanes-tier2-hint = 对话中按关键词、语义线索或状态条件自动注入的记忆词条与规则
lanes-tier2-when-badge = 触发条件：{ $when }
lanes-tier2-keywords-badge = 关键词：{ $keywords }
lanes-tier2-sticky-badge = 驻留 { $sticky } 轮
lanes-tier2-cooldown-badge = 冷却 { $cooldown } 轮

lanes-triggers-section = { $count } 条触发词条
lanes-triggers-empty = 当前作品暂无按需触发词条。
lanes-triggers-add = 新增触发词条
lanes-trigger-channel-lore = 记忆/词条
lanes-trigger-channel-rule = 规则/状态
lanes-trigger-cue-preview = 语义线索：{ $cue }
lanes-trigger-suppress =
    .aria-label = 写入 ★ 本层屏蔽（隐藏此项）
    .title = 写入 ★ 本层屏蔽（隐藏此项）
lanes-removed-triggers-heading = 已在 ★ 本层屏蔽的触发词条 ({ $count })
lanes-trigger-id-input =
    .placeholder = 词条 ID（如 mem-rain-bus）
    .aria-label = 触发词条 ID
lanes-trigger-anchors-input =
    .placeholder = 精确关键词（逗号分隔，可留空）
    .aria-label = 触发关键词
lanes-trigger-cue-input =
    .placeholder = 自然语言触发线索（BM25 / 语义召回）
    .aria-label = 自然语言触发线索
lanes-trigger-guard-input =
    .placeholder = 可选状态条件（如 state.trust >= 50）
    .aria-label = 状态触发条件表达式
lanes-trigger-content-input =
    .placeholder = 命中后动态注入的回忆、设定或行为提示…
    .aria-label = 触发词条正文

lanes-probe-title = 触发测试沙盒
lanes-probe-subtitle = 输入模拟玩家台词与可选世界状态，实时检验各触发词条的条件判断、召回得分与预算分配。
lanes-probe-candidate-count = { $count } 个候选
lanes-probe-query-input =
    .placeholder = 输入模拟玩家台词，测试关键词、BM25 与语义触发…
    .aria-label = 触发测试模拟输入
lanes-probe-mock-state-toggle = 模拟世界状态 JSON（测试状态条件）
lanes-probe-mock-state-input =
    .aria-label = 模拟世界状态 JSON
lanes-probe-run-btn = 运行触发测试
lanes-probe-running = 正在测试…
lanes-probe-invalid-state = 模拟状态必须是合法的 JSON 对象。
lanes-probe-scorers-label = 活跃评分器：
lanes-probe-budget = 动态注入预算 { $used } / { $limit } tok
lanes-probe-empty-results = 无触发候选返回。
lanes-probe-status-selected = 已命中注入
lanes-probe-status-vetoed = 条件未满足
lanes-probe-status-cooldown = 冷却中
lanes-probe-status-budget-dropped = 超预算裁剪
lanes-probe-status-skipped = 未达阈值
lanes-probe-score-tokens = RRF { $score } · ~{ $tokens } tok
lanes-probe-pinned = 关键词锁定

# Structural Tree & Text Git-Style Diff Views
lanes-diff-filter-all = 显示全部节点
lanes-diff-filter-changes = 仅看跨层变更
lanes-diff-expand-all = 全部展开
lanes-diff-collapse-all = 全部折叠
lanes-diff-status-added = + 新增子树
lanes-diff-status-replaced = ~ 修改
lanes-diff-status-removed = - 已删除子树
lanes-diff-branch-added = 新增 { $count } 项
lanes-diff-branch-replaced = 修改 { $count } 项
lanes-diff-branch-removed = 删除 { $count } 项
lanes-diff-no-changes = 无跨层差异
lanes-diff-filter-empty = 当前筛选下无变更节点，可切换至「显示全部节点」查看完整结构树。
lanes-diff-empty-tree = 暂无可展示的结构节点。
lanes-diff-removed-by = 由 { $remover } 删除（原来自 { $origin }）
lanes-diff-removed-by-only = 由 { $remover } 删除
lanes-diff-schema-only = 仅声明字段类型（暂无初始值）
lanes-diff-object-summary = { $count } 个子键
lanes-diff-toggle-node-aria =
    .aria-label = 展开或折叠节点「{ $path }」
lanes-diff-single-layer-state-heading = 本层状态树变更预览（对比下层基底）
lanes-diff-single-layer-cap-heading = 本层功能配置变更预览（对比下层基底）
lanes-diff-cap-disabled-notice = 已由 { $remover } 关停（原配置来自 { $origin }）
lanes-diff-cap-removed-heading = 已被上层关停的功能（{ $count }）
lanes-diff-toggle-text-diff = 跨层差异对比（{ $origin } → { $winner }）
lanes-diff-old-from = 原内容（来自 { $layer }）
lanes-diff-new-from = 修改后（来自 { $layer }）
lanes-diff-appended-from = 追加片段（来自 { $layer }）
lanes-diff-prepended-from = 前置片段（来自 { $layer }）
lanes-diff-deleted-card-badge = 已屏蔽
lanes-diff-deleted-by = 已由 { $remover } 屏蔽 · 原来自 { $origin }
lanes-diff-field-title = 标题
lanes-diff-field-order = 排序
lanes-diff-field-actor = 角色隔离
lanes-diff-field-channel = 类型
lanes-diff-field-guard = 触发条件
lanes-diff-field-anchors = 关键词
lanes-diff-field-cue = 语义线索
lanes-diff-field-lifecycle = 生命周期
lanes-diff-field-empty = （空）

# Expandable Prompt Body
lanes-prompt-expand-full = 展开全文（共 { $lines } 行）
lanes-prompt-collapse-full = 收起全文
lanes-prompt-view-markdown = 渲染 Markdown
lanes-prompt-view-plain = 纯文本

# Dedicated Pop-Up Section & Trigger Edit Modal Dialogs
lanes-section-dialog-title-new = 新增常驻提示词
lanes-section-dialog-title-edit = 编辑常驻提示词
lanes-section-dialog-title-override = 写入 ★ 本层覆盖（常驻提示词）
lanes-section-dialog-desc-layer = 编辑本层常驻系统提示词的元数据与静态正文，修改后即刻同步到当前作品。
lanes-section-dialog-desc-override = 将此提示词的改写直接写入「★ 本层」覆盖补丁，不会改动任何下层基底。
lanes-trigger-dialog-title-new = 新增触发词条
lanes-trigger-dialog-title-edit = 编辑触发词条
lanes-trigger-dialog-title-override = 写入 ★ 本层覆盖（触发词条）
lanes-trigger-dialog-desc-layer = 配置关键词锚点、状态条件、语义线索与命中后注入的正文内容。
lanes-trigger-dialog-desc-override = 将此触发词条的改写直接写入「★ 本层」覆盖补丁，不会改动任何下层基底。
lanes-edit-dialog-tab-write = 编写内容
lanes-edit-dialog-tab-preview = Markdown 预览
lanes-edit-dialog-tab-diff = 与下层对比 Diff
lanes-edit-dialog-preview-empty = 暂无可预览内容，请先在「编写内容」中输入正文。
lanes-edit-dialog-diff-no-base = 下层暂无基线内容，以下为本次新增内容。
lanes-edit-dialog-diff-unchanged = 与下层内容一致，暂无正文差异。
lanes-edit-dialog-diff-base-label = 下层基线
lanes-edit-dialog-diff-draft-label = 当前编辑
lanes-edit-dialog-field-id = 段落 ID
lanes-edit-dialog-field-title = 标题
lanes-edit-dialog-field-order = 排序权重
lanes-edit-dialog-field-mode = 叠层方式
lanes-edit-dialog-field-actor = 角色隔离 ID
lanes-edit-dialog-field-trigger-id = 触发词条 ID
lanes-edit-dialog-field-channel = 词条类型
lanes-edit-dialog-field-anchors = 精确锚点关键词
lanes-edit-dialog-field-guard = 门禁条件表达式（guard）
lanes-edit-dialog-field-cue = 自然语言语义线索（cue）
lanes-edit-dialog-field-sticky = 驻留轮数
lanes-edit-dialog-field-cooldown = 冷却轮数
lanes-edit-dialog-shortcut-hint = Ctrl/⌘ + Enter 快速保存

# Drag-and-Drop Stack Reordering
lanes-stack-drag-handle =
    .aria-label = 拖拽调整基底图层「{ $title }」叠放顺序
    .title = 按住拖拽调整下层基底优先级
