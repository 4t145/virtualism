# Three-lane prompt canvas board localization (zh-CN)
lanes-board-select-world = 选择编排世界书
lanes-board-no-world = 尚未导入世界书，请先前往「资产库」导入资源包。
lanes-board-overlay-id-input =
    .placeholder = 叠加层 ID（如 custom-headcanon）
    .aria-label = 叠加层标识
lanes-board-overlay-title-input =
    .placeholder = 叠加层名称（如 我的私设修订）
    .aria-label = 叠加层名称
lanes-board-save-overlay = 保存为 Overlay 叠加层
lanes-board-saved-overlay = 已将编排改动无损保存为叠加层「{ $title }」
lanes-board-save-error = 保存叠加层失败：{ $message }

lanes-gate-when-blocked = 已拦截：积木「{ $blockId }」包含动态条件谓词 ({ $when })，不得拖入 Tier 0 静态泳道，否则将破坏 Prefix KV Cache 前缀命中！
lanes-gate-macro-blocked = 已拦截：积木「{ $blockId }」包含动态宏 { $macro }，不得写入 Tier 0 静态泳道，否则每轮前缀都会失效！

lanes-tier0-heading = Tier 0 · 静态缓存前缀
lanes-tier0-hint = 仅允许静态设定积木，保持跨轮字节级 KV 缓存前缀稳定
lanes-tier0-characters-heading = 角色核心人设预览 ({ $count })
lanes-tier0-add-block = 新增静态积木
lanes-tier0-block-id =
    .placeholder = 积木 ID（如 world-tone）
    .aria-label = 静态积木 ID
lanes-tier0-block-content =
    .placeholder = 输入静态世界设定或叙事公理（禁用动态宏）…
    .aria-label = 静态积木正文

lanes-tier1-heading = Tier 1 · 追加历史账本
lanes-tier1-hint = 只读历史对话与五段式文学压缩检查点，不可反向改写
lanes-tier1-turns = 已记录 { $count } 轮历史
lanes-tier1-checkpoints-empty = 尚未触发文学连续性压缩检查点。

lanes-tier2-heading = Tier 2 · 动态尾帧触发
lanes-tier2-hint = 世界书关键词/状态谓词与动态规则，回合结束自动表层消隐
lanes-tier2-lore-section = 世界书词条 ({ $count })
lanes-tier2-rules-section = 动态规则块 ({ $count })
lanes-tier2-add-lore = 新增词条
lanes-tier2-add-rule = 新增规则
lanes-tier2-when-badge = 条件：{ $when }
lanes-tier2-keywords-badge = 关键词：{ $keywords }
lanes-tier2-sticky-badge = 驻留 { $sticky } 轮
lanes-tier2-cooldown-badge = 冷却 { $cooldown } 轮

lanes-action-move-up =
    .aria-label = 上移积木
lanes-action-move-down =
    .aria-label = 下移积木
lanes-action-promote-tier0 = 移入 Tier 0
lanes-action-demote-tier2 = 移至 Tier 2
lanes-action-drag-handle =
    .aria-label = 拖拽调整泳道位置
