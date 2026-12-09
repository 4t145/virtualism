# Geometric Layer Studio localization (zh-CN)
lanes-board-no-layers = 尚未发现可用提示词图层，点击「新建图层」开始创作，或前往图层书架导入资源包。
lanes-board-save-error = 操作失败：{ $message }

# Top Studio Header Bar
lanes-studio-focus-folded = ∑ 合成栈视图
lanes-studio-focus-single-layer = 单层编辑：{ $title }
lanes-studio-focus-new-layer = 单层编辑：新建图层
lanes-studio-editing-recipe = 正在编辑配方：{ $title }
lanes-studio-unsaved-badge = 未保存改动
lanes-studio-saved-badge = 已保存
lanes-studio-detach-recipe = 新建组合
lanes-studio-detach-recipe-aria =
    .aria-label = 脱离当前配方并保留层栈以新建组合
    .title = 脱离当前配方，保留当前层栈用于新建配方
lanes-studio-draft-title = 自由组合工作台
lanes-studio-draft-modified = 含未保存微调
lanes-studio-identity-title = Id 零层基准
lanes-studio-telemetry-layers = 叠合 { $count } 层
lanes-studio-telemetry-tokens = 前缀 ~{ $tokens } tok
lanes-studio-telemetry-tools = { $count } 个涌现工具
lanes-studio-new-layer-btn = 新建图层
lanes-studio-save-layer-btn = 保存图层
lanes-studio-save-recipe-btn = 另存为配方…
lanes-studio-update-recipe-btn = 另存为配方…
lanes-studio-opening-select-aria = 选择试跑开局序幕
lanes-studio-try-run-btn = 试跑当前配置
lanes-layer-saved-notice = 已保存图层「{ $title }」

# Save Recipe Dialog
lanes-save-dialog-title-create = 保存为我的配方
lanes-save-dialog-title-update = 保存配方与改动
lanes-save-dialog-desc = 将当前层栈顺序与内联微调保存为可复用的配方图层，既可直接体验也可作为积木二次叠层。
lanes-save-mode-label = 保存方式
lanes-save-mode-update = 更新当前配方
lanes-save-mode-update-desc = 直接覆写「{ $title }」并同步到图层书架
lanes-save-mode-create = 另存为新配方
lanes-save-mode-create-fresh = 保存为我的配方
lanes-save-mode-create-desc = 打包当前层栈引用与内联微调为独立配方图层
lanes-save-mode-tweak = 仅将改动存为补丁层
lanes-save-mode-tweak-desc = 仅保存栈顶内联微调（tweak），不包含下层引用
lanes-save-field-title-label = 配方名称
lanes-save-field-title-tweak-label = 补丁层名称
lanes-save-field-title-input =
    .placeholder = 例如：雨夜咖啡馆 · 轻松陪伴版
    .aria-label = 配方或补丁名称
lanes-save-field-summary-label = 简介（可选）
lanes-save-field-summary-input =
    .placeholder = 简短备注这套配方的风格、节奏或使用场景…
    .aria-label = 配方简介
lanes-save-advanced-id-toggle = 高级：自定义图层 ID（自动生成：{ $previewId }）
lanes-save-field-id-locked = 配方标识：{ $id }
lanes-save-field-id-input =
    .placeholder = 留空自动生成（{ $previewId }）
    .aria-label = 自定义图层 ID
lanes-save-field-id-hint = 仅允许小写字母、数字、点、短横线与下划线；中文名称会自动生成稳定的唯一标识。
lanes-save-payload-recipe-summary = 包含 { $layers } 个引用层 · { $overrides } 项内联微调
lanes-save-payload-tweak-summary = 仅包含 { $overrides } 项内联微调（无引用层）
lanes-save-submit-update = 更新当前配方
lanes-save-submit-create = 保存配方
lanes-save-submit-tweak = 保存补丁层
lanes-save-submitting = 正在保存…
lanes-recipe-saved-notice = 已保存配方「{ $title }」
lanes-recipe-updated-notice = 已更新配方「{ $title }」
lanes-recipe-deleted-notice = 已删除图层「{ $title }」
lanes-tweak-saved = 已保存补丁层「{ $title }」并压入当前栈顶

# Left Column (Z Axis): Stack Tree & Algebraically Closed Catalog
lanes-stack-clear-identity = 清空回退至 Id
lanes-stack-start-session = 试跑当前配置
lanes-stack-start-identity = 0 层纯净试跑
lanes-stack-launching = 正在创建会话…
lanes-stack-heading = Z 轴胶片层栈（{ $count } 层）
lanes-stack-lww-hint = 栈顶优先覆盖 · 点击任意图层原位编辑
lanes-stack-folded-selector = 拍平合成投影
lanes-stack-folded-desc = 透视二维截面矩阵与全部折叠原语
lanes-stack-identity-badge = Id
lanes-stack-identity-title = 幺半群单位元（0 层透明基准）
lanes-stack-identity-desc = 0 段落 · 0 触发 · 0 状态 · 0 工具。从下方目录点击「叠入」组合层栈，或点击「新建图层」从零创作。
lanes-stack-draft-label = 栈顶内联微调
lanes-stack-draft-unsaved-tag = 未保存
lanes-stack-draft-recipe-tag = 配方内联
lanes-stack-top-wins = 栈顶生效
lanes-stack-reset-draft = 撤销微调
lanes-stack-move-higher =
    .aria-label = 提升叠放优先级（移向栈顶）
    .title = 移向栈顶（优先覆盖下层）
lanes-stack-move-lower =
    .aria-label = 降低叠放优先级（移向栈底）
    .title = 移向栈底
lanes-stack-remove-layer =
    .aria-label = 从层栈移出该层
lanes-tree-toggle-aria =
    .aria-label = 展开或折叠「{ $title }」的依赖子树
lanes-tree-cycle-badge = 循环引用

lanes-dot-sections-title = 静态段落
lanes-dot-triggers-title = 瞬态触发
lanes-dot-state-title = 状态契约
lanes-dot-capabilities-title = 能力挂载

lanes-catalog-heading = 全闭合图层目录
lanes-catalog-search-input =
    .placeholder = 搜索图层名称或 ID…
    .aria-label = 搜索图层目录
lanes-catalog-filter-all = 全部
lanes-catalog-filter-recipe = 配方/成品
lanes-catalog-filter-persona = 角色
lanes-catalog-filter-world-rules = 世界/规则
lanes-catalog-filter-tweak = 补丁
lanes-catalog-add-btn = 叠入
lanes-catalog-in-stack = 已叠入
lanes-catalog-empty = 当前筛选条件下暂无匹配图层。
lanes-catalog-edit-aria =
    .aria-label = 在工坊原位编辑「{ $title }」
    .title = 原位编辑图层
lanes-recipes-deps-badge = 引 { $count } 层
lanes-recipes-delete-aria =
    .aria-label = 删除图层「{ $title }」

lanes-archetype-persona = 角色
lanes-archetype-lore = 世界
lanes-archetype-rules = 规则
lanes-archetype-preset = 预设
lanes-archetype-story = 剧场
lanes-archetype-tweak = 补丁
lanes-archetype-recipe = 配方

# Center Column (X Axis): 2D Geometric Film Matrix & 4 Homomorphic Primitive Tabs
lanes-matrix-heading = Z × X 二维几何截面透视图
lanes-matrix-legend = ● 写入/覆盖 · ◐ 追加/局部补丁 · ✕ 抹除 · · 透明
lanes-matrix-col-layer = 胶片层（顶 → 底）
lanes-matrix-col-sections = 1. 静态段落
lanes-matrix-col-triggers = 2. 瞬态触发
lanes-matrix-col-state = 3. 状态契约
lanes-matrix-col-capabilities = 4. 能力挂载
lanes-matrix-cell-aria =
    .aria-label = 跳转编辑「{ $layer }」的{ $primitive }

lanes-prim-tab-sections = 1. 静态段落
lanes-prim-tab-triggers = 2. 瞬态触发
lanes-prim-tab-state = 3. 状态契约
lanes-prim-tab-capabilities = 4. 依赖与能力

# Single-Layer Editor Metadata & Controls
lanes-editor-meta-heading-new = 新建图层元数据
lanes-editor-meta-heading-edit = 图层元数据与开关
lanes-editor-save-btn = 保存此图层
lanes-editor-reset-btn = 重置未保存修改
lanes-editor-title-label = 图层名称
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
lanes-editor-playable-label = 作为可独立开局作品
lanes-editor-playable-desc = 开启后将出现在书架「可独立开局作品」区并提供直接体验按钮
lanes-editor-summary-input =
    .placeholder = 简介说明该图层的定位、基调或用途（可选）…
    .aria-label = 图层简介
lanes-editor-invalid-layer-id = 图层 ID 仅允许以小写字母或数字开头的 1–64 位 slug（a-z、0-9、.、_、-）。
lanes-editor-invalid-actor-id = 角色 ID 仅允许小写字母、数字、点、短横线或下划线（如 elena）。
lanes-editor-order-input =
    .placeholder = 排序权重（默认 500）
    .aria-label = 排序权重
lanes-editor-actor-input =
    .placeholder = 可选角色隔离 ID（多智能体用）
    .aria-label = 角色隔离 ID

# Single-Layer Editor Tab 1: Sections
lanes-editor-sections-hint = 本层声明的静态前缀段（t = 0），支持 replace / append / prepend 与 null 抹除
lanes-editor-sections-empty = 本层在「静态段落」平面当前为透明（·）。点击右上角按钮添加新段落。
lanes-editor-cutout-section-badge = 抹除继承段落（null）
lanes-editor-mask-section-heading = 抹除继承段落（写入 null 镂空遮罩）
lanes-editor-mask-section-input =
    .placeholder = 输入要抹除的下层段落 ID…
    .aria-label = 要抹除的段落 ID
lanes-editor-mask-btn = 写入 ✕ 抹除

# Single-Layer Editor Tab 2: Triggers
lanes-editor-triggers-hint = 本层声明的瞬态按需触发块（t = k），支持门禁谓词、精确锚点、语义线索与生命周期
lanes-editor-triggers-empty = 本层在「瞬态触发」平面当前为透明（·）。点击右上角按钮添加触发块。
lanes-editor-trigger-channel-label = 触发通道
lanes-editor-sticky-input =
    .placeholder = 驻留轮数 stickyTurns
    .aria-label = 驻留轮数
lanes-editor-cooldown-input =
    .placeholder = 冷却轮数 cooldownTurns
    .aria-label = 冷却轮数
lanes-editor-cutout-trigger-badge = 抹除继承触发器（null）
lanes-editor-mask-trigger-heading = 抹除继承触发器（写入 null 镂空遮罩）
lanes-editor-mask-trigger-input =
    .placeholder = 输入要抹除的下层触发器 ID…
    .aria-label = 要抹除的触发器 ID

# Single-Layer Editor Tab 3: State Contract
lanes-state-section-title = 同态世界状态契约
lanes-state-fields-count = { $count } 个字段
lanes-state-zero-badge = 无状态模式 · 0 状态工具
lanes-state-zero-desc = 未声明状态字段与初始值，会话以零状态纯对话运行，不注入 <current_state> 且不激活 commit_turn_effects。
lanes-state-emergent-active-badge = 非空状态契约 · 自动激活 <current_state> 与 commit_turn_effects
lanes-state-emergent-active-desc = 检测到有效状态字段或初始世界状态，运行时将自动注入公开状态尾帧并向模型暴露 commit_turn_effects 工具。
lanes-state-visibility-public = 公开
lanes-state-visibility-secret = 私密（Secret）
lanes-state-kind-integer = 整数 (integer)
lanes-state-kind-number = 数值 (number)
lanes-state-kind-string = 文本 (string)
lanes-state-kind-boolean = 布尔 (boolean)
lanes-state-kind-object = 嵌套对象 (object)
lanes-state-kind-collection = 键值集合 (collection)
lanes-editor-state-fields-heading = 状态字段 Schema 补丁（fieldsPatch）
lanes-editor-state-add-field = 添加状态字段
lanes-editor-state-fields-empty = 本层尚未声明状态字段 Schema。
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
lanes-editor-mask-state-heading = 抹除继承状态字段（写入 null）
lanes-editor-initial-state-heading = 初始世界状态合并补丁（initialStateMerge JSON）
lanes-editor-initial-state-input =
    .aria-label = 初始世界状态 JSON
lanes-editor-apply-json-btn = 校验并应用 JSON
lanes-editor-state-json-invalid = 请输入合法的 JSON 对象（例如 { "{ \"trust\": 20 }" }）。
lanes-editor-state-json-applied = 初始状态 JSON 已更新到草稿
lanes-folded-initial-state-toggle = 查看折叠后初始世界状态 JSON

# Single-Layer Editor Tab 4: Includes & Capabilities + Dynamic Extension Panels
lanes-editor-includes-heading = 依赖引入（includes 有向无环图）
lanes-editor-includes-hint = 可引入任意非循环图层（含配方），按后序深度优先展开并作为本层基座。
lanes-editor-includes-select-aria = 选择要引入的依赖图层
lanes-editor-includes-add-btn = 添加依赖

lanes-cap-section-title = 6 大内置能力与按需扩展面板
lanes-cap-tri-inherit = 继承 ·
lanes-cap-tri-enable = 开启 ●
lanes-cap-tri-disable = 关停 ✕
lanes-cap-inherited-on = 已由下层继承开启

lanes-cap-drama-xml-label = 结构化戏剧 XML（drama-xml）
lanes-cap-drama-xml-desc = 关闭时使用自然 Markdown 对话；开启后启用 <narration>/<speech> 分镜协议
lanes-cap-mechanics-label = 叙事机制与掷骰（mechanics）
lanes-cap-mechanics-desc = 开启后向模型暴露 resolve_mechanic 工具
lanes-cap-a2ui-label = 声明式动态界面（a2ui）
lanes-cap-a2ui-desc = 开启后向模型暴露 render_a2ui 工具以渲染动态交互界面
lanes-cap-multi-actor-label = 多智能体群聊调度（multi-actor）
lanes-cap-multi-actor-desc = 开启后按角色隔离视界并行编排多智能体发言
lanes-cap-cast-label = 演员与角色表现（cast）
lanes-cap-cast-desc = 配置登场角色头像、别名、主题色相及玩家扮演人设（不注入任何 LLM 工具）
lanes-cap-openings-label = 开局序幕分支（openings）
lanes-cap-openings-desc = 配置可选开场白分镜与初始状态覆写，赋予图层独立开局体验（不注入任何 LLM 工具）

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

# Right Column (T Axis): Runtime 3-Lane Projection & Trigger Probe Lab
lanes-runtime-pane-heading = T 轴运行时投影
lanes-runtime-target-folded = ∑ 合成栈
lanes-runtime-tab-lanes = 三泳道与编译前缀
lanes-runtime-tab-probe = 触发探针
lanes-runtime-lane0-title = Lane 0 · 钉住静态前缀（KV 缓存）
lanes-runtime-lane1-title = Lane 1 · 历史与表达契约
lanes-runtime-lane2-title = Lane 2 · 瞬态尾帧与公开状态
lanes-runtime-expr-markdown = 自然 Markdown 对话
lanes-runtime-expr-drama = 戏剧 XML 分镜
lanes-runtime-multi-actor-badge = 多智能体 · 最多 { $max } 角色/轮
lanes-runtime-openings-badge = { $count } 个开局分支
lanes-runtime-public-state-toggle = 公开 <current_state> 预览（已脱敏私密字段）

# Compiled Preview & Probe
lanes-compiled-heading = Tier 0 静态系统前缀
lanes-compiled-host-badge = Host 编译
lanes-compiled-local-badge = 本地预估
lanes-compiled-copied = 已复制
lanes-compiled-empty-title = 当前无静态前缀输出（0 层单位元模式）
lanes-compiled-empty-desc = 系统提示词为空，模型将以纯粹原生对话模式回应。

# Provenance & Errors
lanes-prov-action-insert = 新增
lanes-prov-action-replace = 替换覆盖
lanes-prov-action-append = 追加拼接
lanes-prov-action-prepend = 前置拼接
lanes-prov-action-patch = 局部补丁
lanes-prov-action-remove = 抹除屏蔽
lanes-prov-tooltip = 起源层：{ $origin } → 生效层：{ $winner }（{ $action }，共 { $steps } 步）

lanes-fold-error = 层栈拓扑展开异常 [{ $code }]：{ $message }
lanes-gate-when-blocked = 已拦截：积木「{ $blockId }」包含动态条件谓词 ({ $when })，不得写入 Tier 0 静态泳道，否则将破坏 Prefix KV Cache 前缀命中！
lanes-gate-macro-blocked = 已拦截：积木「{ $blockId }」包含动态宏 { $macro }，不得写入 Tier 0 静态泳道，否则每轮前缀都会失效！

# Lane 0 / Lane 1 / Lane 2 shared labels
lanes-tier0-heading = Tier 0 · 静态前缀段
lanes-tier0-hint = 按 (order, id) 折叠展开的静态前缀段与溯源谱系，跨轮保持字节级 KV 缓存命中
lanes-tier0-section-count = { $count } 个活跃段落
lanes-prefix-tokens-badge = ~{ $tokens } tok
lanes-tier0-empty = 当前层栈无静态前缀段（0 层单位元模式）。
lanes-tier0-add-block = 新增静态段落
lanes-tier0-block-id =
    .placeholder = 段 ID（如 persona:tone）
    .aria-label = 静态前缀段 ID
lanes-tier0-block-title =
    .placeholder = 可选标题（如 说话语气）
    .aria-label = 静态前缀段标题
lanes-tier0-block-content =
    .placeholder = 输入静态设定或叙事公理（禁用动态宏）…
    .aria-label = 静态前缀段正文
lanes-section-mode-label = 叠层方式
lanes-section-suppress =
    .aria-label = 在栈顶屏蔽此段
    .title = 屏蔽此段（写入 null）
lanes-removed-sections-heading = 已屏蔽前缀段 ({ $count })
lanes-action-restore = 恢复

lanes-tools-heading = 涌现工具契约
lanes-tools-zero-badge = 0 工具（纯粹自然对话）
lanes-tools-zero-desc = 未声明状态字段且未开启机制/A2UI，零工具 Schema 开销，专注自然交流。
lanes-openings-heading = 折叠开局序幕
lanes-openings-empty = 未定义预设开局，用户可直接发送首条消息开启对话。
lanes-actors-heading = 已挂载演员 ({ $count })

lanes-tier2-hint = 按需召回的记忆/规则触发块与同态世界状态字段契约
lanes-tier2-when-badge = 门禁：{ $when }
lanes-tier2-keywords-badge = 锚点：{ $keywords }
lanes-tier2-sticky-badge = 驻留 { $sticky } 轮
lanes-tier2-cooldown-badge = 冷却 { $cooldown } 轮

lanes-triggers-section = { $count } 条触发块
lanes-triggers-empty = 当前层栈无动态触发块。
lanes-triggers-add = 新增触发块
lanes-trigger-channel-lore = 记忆/词条
lanes-trigger-channel-rule = 规则/状态
lanes-trigger-cue-preview = 语义线索：{ $cue }
lanes-trigger-suppress =
    .aria-label = 在栈顶屏蔽此触发块
    .title = 屏蔽此触发块（写入 null）
lanes-removed-triggers-heading = 已屏蔽触发块 ({ $count })
lanes-trigger-id-input =
    .placeholder = 触发块 ID（如 mem-rain-bus）
    .aria-label = 触发块 ID
lanes-trigger-anchors-input =
    .placeholder = 精确锚点词（逗号分隔，可留空）
    .aria-label = 触发锚点词
lanes-trigger-cue-input =
    .placeholder = 自然语言触发线索（BM25 / 向量召回）
    .aria-label = 自然语言触发线索
lanes-trigger-guard-input =
    .placeholder = 可选状态硬门禁（如 state.trust >= 50）
    .aria-label = 状态硬门禁表达式
lanes-trigger-content-input =
    .placeholder = 命中后注入尾帧的回忆、设定或行为提示…
    .aria-label = 触发块正文

lanes-probe-title = 触发沙盒探针
lanes-probe-subtitle = 输入模拟玩家台词与可选世界状态，实时检验各触发块的门禁、混合召回得分与尾帧预算分配。
lanes-probe-candidate-count = { $count } 个候选
lanes-probe-query-input =
    .placeholder = 输入模拟玩家台词，测试锚点、BM25 与语义触发…
    .aria-label = 触发探针模拟输入
lanes-probe-mock-state-toggle = 模拟世界状态 JSON（测试 guard 门禁）
lanes-probe-mock-state-input =
    .aria-label = 模拟世界状态 JSON
lanes-probe-run-btn = 运行触发探测
lanes-probe-running = 正在探测…
lanes-probe-invalid-state = 模拟状态必须是合法的 JSON 对象。
lanes-probe-scorers-label = 活跃评分器：
lanes-probe-budget = 尾帧预算 { $used } / { $limit } tok
lanes-probe-empty-results = 无触发候选返回。
lanes-probe-status-selected = 已命中注入
lanes-probe-status-vetoed = 门禁否决
lanes-probe-status-cooldown = 冷却中
lanes-probe-status-budget-dropped = 超预算裁剪
lanes-probe-status-skipped = 未达阈值
lanes-probe-score-tokens = RRF { $score } · ~{ $tokens } tok
lanes-probe-pinned = 锚点锁定
