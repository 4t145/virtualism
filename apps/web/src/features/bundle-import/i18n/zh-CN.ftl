# Bundle import feature localization (zh-CN)
bundle-dropzone-title = 拖入 .vrecipe / .vlayer / .vtavern / .json 或 PNG 图层海报
bundle-dropzone-subtitle = 数据包导入时不执行脚本；受损 PNG 可通过二维码恢复来源链接。
bundle-dropzone-browse = 选择文件
bundle-dropzone-uploading = 正在解析并校验「{ $fileName }」…
bundle-dropzone-imported = 已导入「{ $pkgName }」({ $version })
bundle-dropzone-imported-with-deps = 已导入「{ $pkgName }」({ $version }) · 已拉取 { $deps } 个远程依赖
bundle-dropzone-rejected = 导入被拒绝（{ $code }）：{ $message }
bundle-dropzone-qr-scanning = 图片尾部数据已受损，正在扫描二维码以恢复来源链接…
bundle-dropzone-fallback-found = 已识别远程源地址：{ $url }
bundle-dropzone-fallback-missing = 图片数据已受损且未检测到有效二维码，请使用原始 PNG 图层海报或 .vrecipe / .vlayer 文件。
bundle-dropzone-pull-remote = 通过 URL 拉取
bundle-dropzone-open-source = 打开源地址

bundle-trust-dialog-title = 安全确认：此包包含可执行插件代码
bundle-trust-dialog-desc =
    包「{ $pkgName }」声明了 { $entryCount } 个可执行代码入口。仅在信任作者时批准安装。
bundle-trust-entries-heading = 代码入口
bundle-trust-deps-heading = 外部可执行依赖
bundle-trust-deps-empty = 无外部依赖
bundle-trust-approve = 信任并安装插件
bundle-trust-reject = 拒绝并清理暂存

# Remote URL Import Dialog
bundle-url-import-title = 从远程 URL 导入资源包
bundle-url-import-desc = 输入 .vrecipe、.vlayer、.vtavern、.json 或 PNG 图层海报的 URL；声明的 remoteInputs 依赖将自动递归拉取并校验。
bundle-url-import-url-label = 远程资源 URL
bundle-url-import-url-input =
    .placeholder = https://example.com/pack.vrecipe
    .aria-label = 远程资源链接
bundle-url-import-sha256-label = SHA-256 校验值（可选）
bundle-url-import-sha256-input =
    .placeholder = 64 位小写十六进制哈希（可选）
    .aria-label = 预期 SHA-256 哈希
bundle-url-import-folder-label = 目标目录（可选）
bundle-url-import-folder-input =
    .placeholder = 留空则沿用包内目录或放至根目录
    .aria-label = 目标目录路径
bundle-url-import-invalid-url = 请输入合法的 http:// 或 https:// 链接。
bundle-url-import-invalid-sha256 = SHA-256 必须是精确的 64 位小写十六进制字符串。
bundle-url-import-invalid-folder = 目录路径不可包含 "."、".." 或控制字符，且不超过 128 个字符。
bundle-url-import-rejected = 导入被拒绝（{ $code }）：{ $message }
bundle-url-import-submit = 拉取并导入
bundle-url-import-submitting = 正在拉取…
bundle-url-import-success = 已导入「{ $pkgName }」（v{ $version }，共 { $layers } 层）
bundle-url-import-success-with-deps = 已导入「{ $pkgName }」（v{ $version }，共 { $layers } 层）· 已拉取 { $deps } 个远程依赖
