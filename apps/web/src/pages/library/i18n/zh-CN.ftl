# Library page localization (zh-CN)
library-title = 图层书架
library-subtitle = 通过虚拟文件夹与 #标签 井然管理可玩配方 (vrecipe) 与模块库 (vlayer)，支持本地拖拽与网络 URL 递归拉取依赖
library-action-new-layer = 新建图层
library-action-identity-chat = 纯净原生对话
library-open-canvas = 前往图层工坊
library-action-url-import = 从网络 URL 引入

# Left Folder Tree
library-folder-tree-heading = 文件夹目录
library-folder-new-btn = 新建文件夹
library-folder-new-input =
    .placeholder = 例如：fantasy/characters
    .aria-label = 新建文件夹路径
library-folder-create-confirm = 创建文件夹
library-folder-invalid-error = 文件夹路径不可包含 "."、".." 或控制字符，且不超过 128 个字符。
library-folder-all = 全部内容
library-folder-root = 根目录 (/)
library-folder-toggle-aria =
    .aria-label = 展开或折叠文件夹「{ $name }」
library-folder-rename-btn = 重命名此文件夹

# Kind Filter, Search & Tag Bar
library-kind-filter-all = 全部 ({ $count })
library-kind-filter-vrecipe = 可玩配方 ({ $count })
library-kind-filter-vlayer = 模块库 ({ $count })
library-search-input =
    .placeholder = 按名称、ID、文件夹或 #标签 搜索…
    .aria-label = 搜索资源
library-tag-bar-heading = #标签筛选
library-tag-chip = #{ $tag } ({ $count })
library-tag-badge = #{ $tag }
library-tag-clear-all = 清除标签
library-folder-badge = { $folder }

# Badges & Primitive Strip
library-badge-vrecipe = 可玩配方
library-badge-vlayer = 模块库

library-prim-sections = 提示词
library-prim-triggers = 触发词条
library-prim-state = 世界状态
library-prim-capabilities = 功能
library-prim-includes = 引用 { $count } 层
library-prim-scripts = { $count } 个脚本
library-prim-tables = { $count } 张数据表
library-prim-sandbox-ui = 隔离界面
library-prim-count-active = { $label } · { $count }
library-prim-count-mixed = { $label } · +{ $add }/-{ $remove }
library-prim-count-cutout = { $label } · ✕{ $remove }
library-prim-transparent = { $label } ·

library-layer-pure-chat = 自然 Markdown · 0 工具
library-layer-drama-tools = 戏剧 XML · 自动挂载 { $tools } 个工具
library-layer-markdown-tools = 自然 Markdown · 自动挂载 { $tools } 个工具
library-layer-multi-actor = 多角色群聊
library-layer-includes-list = 引用底层：{ $deps }

# Card Actions
library-action-start-experience = 直接开玩
library-action-edit-layer = 编辑
library-action-push-to-stack = 作为基底组合
library-action-move-folder = 移动文件夹…
library-export-vrecipe = .vrecipe
library-export-vlayer = .vlayer
library-export-poster = 海报 PNG

# Move / Rename Folder Dialog
library-move-folder-title = 移动「{ $title }」到文件夹
library-move-folder-desc = 移动文件夹仅调整展示目录，不会修改图层 ID 或破坏任何跨层引用。
library-rename-folder-title = 重命名文件夹「{ $folder }」
library-rename-folder-desc = 将此文件夹及子目录下的 { $count } 项资源迁移至新路径，所有图层 ID 与引用保持不变。
library-move-folder-input-label = 目标文件夹路径
library-move-folder-input =
    .placeholder = 例如：fantasy/characters（留空则移至根目录）
    .aria-label = 目标文件夹路径
library-move-folder-hint = 使用 "/" 分隔多级目录；留空则移动到根目录 (/)。
library-move-folder-confirm = 确认移动

# Remote URL Import Dialog
library-url-import-title = 从网络 URL 引入资源包
library-url-import-desc = 输入 .vrecipe、.vlayer、.vtavern、.json 或双栖海报 PNG 的远程链接；若配方锁定了远程依赖（remoteInputs），将自动递归拉取并校验。
library-url-import-url-label = 远程资源 URL
library-url-import-url-input =
    .placeholder = https://example.com/pack.vrecipe
    .aria-label = 远程资源链接
library-url-import-sha256-label = SHA-256 校验锁（可选）
library-url-import-sha256-input =
    .placeholder = 64 位小写十六进制哈希（可选）
    .aria-label = 预期 SHA-256 哈希
library-url-import-folder-label = 目标文件夹（可选）
library-url-import-folder-input =
    .placeholder = 留空则沿用包内目录或放至根目录
    .aria-label = 目标文件夹路径
library-url-import-invalid-url = 请输入合法的 http:// 或 https:// 链接。
library-url-import-invalid-sha256 = SHA-256 必须是精确的 64 位小写十六进制字符串。
library-url-import-rejected = 引入被拒绝（{ $code }）：{ $message }
library-url-import-submit = 拉取并导入
library-url-import-submitting = 正在拉取…
library-url-import-success = 已引入「{ $pkgName }」（v{ $version }，共 { $layers } 层）
library-url-import-success-with-deps = 已引入「{ $pkgName }」（v{ $version }，共 { $layers } 层）· 自动拉取 { $deps } 个远程依赖

# Notices & Misc
library-empty-layers = 当前目录或筛选条件下暂无匹配内容，可新建图层、清除筛选，或通过上方拖拽/网络 URL 引入。
library-pending-trust-banner = 有 { $count } 个待审批的可执行插件包
library-pending-trust-review = 审查权限
library-opening-select-label = 选择开局序幕
library-item-version = { $id } · v{ $version }
library-error-banner = 操作失败：{ $message }
library-folder-moved-notice = 已将 { $count } 项移至「{ $folder }」
library-folder-root-name = 根目录 (/)
