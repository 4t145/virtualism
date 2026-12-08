# Prompt Composer Studio localization (zh-CN)
lanes-board-no-layers = 尚未发现可用提示词层，请先前往「层包书架」导入资源包。
lanes-board-save-error = 操作失败：{ $message }

# Top Studio Bar
lanes-studio-editing-recipe = 正在编辑配方：{ $title }
lanes-studio-unsaved-badge = 未保存改动
lanes-studio-saved-badge = 已保存
lanes-studio-detach-recipe = 新建组合
lanes-studio-detach-recipe-aria =
    .aria-label = 脱离当前配方并保留层栈以新建组合
    .title = 脱离当前配方，保留当前层栈用于新建配方
lanes-studio-draft-title = 自由组合工作台
lanes-studio-draft-modified = 含未保存微调
lanes-studio-identity-title = 单位元 · 0 层纯净模式
lanes-studio-telemetry-layers = { $count } 层生效
lanes-studio-telemetry-tokens = 前缀 ~{ $tokens } tok
lanes-studio-telemetry-tools = { $count } 工具
lanes-studio-save-recipe-btn = 保存配方
lanes-studio-update-recipe-btn = 保存配方

# Save Recipe Dialog
lanes-save-dialog-title-create = 保存为我的配方
lanes-save-dialog-title-update = 保存配方与改动
lanes-save-dialog-desc = 将当前层栈顺序与内联微调保存为可复用的配方层，支持随时重新编辑、一键开聊或打包分享。
lanes-save-mode-label = 保存方式
lanes-save-mode-update = 更新当前配方
lanes-save-mode-update-desc = 直接覆写「{ $title }」并同步到层包书架
lanes-save-mode-create = 另存为新配方
lanes-save-mode-create-fresh = 保存为我的配方
lanes-save-mode-create-desc = 打包当前层栈引用与内联微调为独立配方
lanes-save-mode-tweak = 仅将改动存为补丁层
lanes-save-mode-tweak-desc = 仅保存栈顶内联微调（tweak），不包含下层引用
lanes-save-field-title-label = 配方名称
lanes-save-field-title-tweak-label = 补丁层名称
lanes-save-field-title-input =
    .placeholder = 例如：深夜雨夜林晚 · 轻松陪伴版
    .aria-label = 配方或补丁名称
lanes-save-field-summary-label = 简介（可选）
lanes-save-field-summary-input =
    .placeholder = 简短备注这套配方的风格、节奏或使用场景…
    .aria-label = 配方简介
lanes-save-advanced-id-toggle = 高级：自定义层 ID（自动生成：{ $previewId }）
lanes-save-field-id-locked = 配方标识：{ $id }
lanes-save-field-id-input =
    .placeholder = 留空自动生成（{ $previewId }）
    .aria-label = 自定义层 ID
lanes-save-field-id-hint = 仅允许小写字母、数字、点、短横线与下划线；中文名称会自动生成稳定的唯一标识。
lanes-save-payload-recipe-summary = 包含 { $layers } 个引用层 · { $overrides } 项内联微调
lanes-save-payload-tweak-summary = 仅包含 { $overrides } 项内联微调（无引用层）
lanes-save-submit-update = 更新当前配方
lanes-save-submit-create = 保存配方
lanes-save-submit-tweak = 保存补丁层
lanes-save-submitting = 正在保存…
lanes-recipe-saved-notice = 已保存配方「{ $title }」
lanes-recipe-updated-notice = 已更新配方「{ $title }」
lanes-recipe-deleted-notice = 已删除配方「{ $title }」
lanes-tweak-saved = 已保存补丁层「{ $title }」并压入当前栈顶

# Left Pane: Saved Recipes, Active Stack, Layer Catalog
lanes-recipes-heading = 我的配方
lanes-recipes-count = { $count } 套
lanes-recipes-deps-badge = { $count } 层
lanes-recipes-editing-tag = 编辑中
lanes-recipes-load-aria =
    .aria-label = 加载配方「{ $title }」到组合器编辑
lanes-recipes-delete-aria =
    .aria-label = 删除配方「{ $title }」

lanes-stack-clear-identity = 清空为 0 层
lanes-stack-start-session = 一键开聊
lanes-stack-start-identity = 0 层纯净开聊
lanes-stack-launching = 正在创建会话…
lanes-stack-heading = 当前生效层栈（{ $count } 层）
lanes-stack-lww-hint = 栈顶优先覆盖（LWW）
lanes-stack-identity-badge = Id
lanes-stack-identity-title = 幺半群单位元（0 层纯净模式）
lanes-stack-identity-desc = 0 前缀段 · 0 触发块 · 0 工具。从下方目录点击「入栈」开始组合，或直接与原生大模型对话。
lanes-stack-draft-label = 栈顶内联微调
lanes-stack-draft-unsaved-tag = 未保存
lanes-stack-draft-recipe-tag = 配方内联
lanes-stack-top-wins = 栈顶生效
lanes-stack-reset-draft = 撤销微调
lanes-stack-role-explicit = 显式入栈
lanes-stack-role-included = 依赖展开
lanes-stack-role-included-by = 由 { $parents } 引入
lanes-stack-move-higher =
    .aria-label = 提升叠放优先级（移向栈顶）
    .title = 移向栈顶（优先覆盖下层）
lanes-stack-move-lower =
    .aria-label = 降低叠放优先级（移向栈底）
    .title = 移向栈底
lanes-stack-remove-layer =
    .aria-label = 从层栈移出该层

lanes-catalog-heading = 可用层包目录
lanes-catalog-filter-all = 全部
lanes-catalog-filter-persona = 角色
lanes-catalog-filter-story = 剧场
lanes-catalog-filter-lore-rules = 设定与规则
lanes-catalog-filter-tweak = 微调
lanes-catalog-add-btn = 入栈
lanes-catalog-in-stack = 已入栈
lanes-catalog-empty = 当前分类下暂无可用层包。
lanes-catalog-item-meta = { $sections } 段 · { $triggers } 触发

lanes-archetype-persona = 角色
lanes-archetype-lore = 设定
lanes-archetype-rules = 规则
lanes-archetype-preset = 预设
lanes-archetype-story = 剧场
lanes-archetype-tweak = 微调
lanes-archetype-recipe = 配方

# Right Pane Tabs & Compiled Preview
lanes-tab-overview = 三泳道总览
lanes-tab-probe = 触发探针实验室
lanes-tab-compiled = 编译前缀预览
lanes-tier2-open-probe-btn = 在探针实验室测试
lanes-probe-subtitle = 输入模拟玩家台词与可选世界状态，实时检验各触发块的门禁、混合召回得分与尾帧预算分配。
lanes-compiled-heading = Tier 0 静态系统前缀（编译结果）
lanes-compiled-host-badge = Host 精确编译
lanes-compiled-local-badge = 本地预估预览
lanes-compiled-copied = 已复制
lanes-compiled-empty-title = 当前无静态前缀输出（0 层单位元模式）
lanes-compiled-empty-desc = 系统提示词为空，模型将以纯粹原生对话模式回应。在左侧层包目录点击「入栈」即可组合提示词。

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

# Lane 0: Tier 0 Static Prefix
lanes-tier0-heading = Tier 0 · 静态前缀段
lanes-tier0-hint = 按 (order, id) 折叠展开的静态前缀段与溯源谱系，跨轮保持字节级 KV 缓存命中
lanes-tier0-section-count = { $count } 个活跃段
lanes-prefix-tokens-badge = ~{ $tokens } tok
lanes-tier0-empty = 当前层栈无静态前缀段（0 层单位元模式）。
lanes-tier0-add-block = 新增静态前缀段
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

# Lane 1: Capabilities & Emergent Tools
lanes-lane1-heading = Lane 1 · 能力与工具契约
lanes-lane1-hint = 控制戏剧协议、机制工具、A2UI 与多智能体，工具按需涌现
lanes-cap-section-title = Cordis 运行时能力
lanes-cap-active-count = { $count } 项开启
lanes-cap-drama-xml-label = 结构化戏剧 XML（drama-xml）
lanes-cap-drama-xml-desc = 关闭时使用自然 Markdown 对话；开启后启用 <narration>/<speech> 分镜协议
lanes-cap-mechanics-label = 叙事机制与掷骰（mechanics）
lanes-cap-mechanics-desc = 开启后向模型暴露 resolve_mechanic 工具
lanes-cap-a2ui-label = 声明式动态界面（a2ui）
lanes-cap-a2ui-desc = 开启后向模型暴露 render_a2ui 工具以渲染动态交互界面
lanes-cap-multi-actor-label = 多智能体群聊剧场（multi-actor）
lanes-cap-multi-actor-desc = 开启后按角色隔离视界并行编排多智能体发言
lanes-tools-heading = 涌现工具契约
lanes-tools-zero-badge = 0 工具（纯粹自然对话）
lanes-tools-zero-desc = 未声明状态字段且未开启机制/A2UI，零工具 Schema 开销，专注自然交流。
lanes-tools-active-desc = 根据当前能力开关与状态契约，向模型暴露 { $count } 个核心工具。
lanes-openings-heading = 折叠开局序幕
lanes-openings-empty = 未定义预设开局，用户可直接发送首条消息开启对话。
lanes-actors-heading = 已挂载角色身份 ({ $count })

# Lane 2: Ephemeral Triggers & Homomorphic State
lanes-tier2-heading = Lane 2 · 动态触发与状态契约
lanes-tier2-hint = 按需召回的记忆/规则触发块与同态世界状态字段契约
lanes-tier2-when-badge = 门禁：{ $when }
lanes-tier2-keywords-badge = 锚点：{ $keywords }
lanes-tier2-sticky-badge = 驻留 { $sticky } 轮
lanes-tier2-cooldown-badge = 冷却 { $cooldown } 轮

lanes-triggers-section = 折叠触发块 ({ $count })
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

lanes-probe-title = 实时混合触发探针（Trigger Probe）
lanes-probe-candidate-count = { $count } 个候选
lanes-probe-query-input =
    .placeholder = 输入模拟玩家台词，如「外头又下雨了，想起以前等末班车的时候」…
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

lanes-state-section-title = 同态世界状态契约
lanes-state-fields-count = { $count } 个字段
lanes-state-zero-badge = 零状态模式
lanes-state-zero-desc = 未声明状态字段，会话将以零状态纯对话方式运行，不注入 <current_state>。
lanes-state-visibility-public = 公开
lanes-state-visibility-secret = 隐藏（Secret）
