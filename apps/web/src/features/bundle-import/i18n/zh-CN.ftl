# Bundle import feature localization (zh-CN)
bundle-dropzone-title = 拖入 .vrecipe / .vlayer / .vtavern / .json 或双栖海报 PNG
bundle-dropzone-subtitle = 纯数据包瞬间免脚本导入；有损海报支持视觉二维码降级识别与一键拉取远程依赖
bundle-dropzone-browse = 选择文件
bundle-dropzone-uploading = 正在解析与安全校验「{ $fileName }」…
bundle-dropzone-imported = 已导入「{ $pkgName }」({ $version })
bundle-dropzone-imported-with-deps = 已导入「{ $pkgName }」({ $version }) · 自动拉取 { $deps } 个远程依赖
bundle-dropzone-rejected = 导入被安全门禁拒绝（{ $code }）：{ $message }
bundle-dropzone-qr-scanning = 海报尾部数据已受损，正在扫描右下角视觉二维码回退…
bundle-dropzone-fallback-found = 已识别远程源地址：{ $url }
bundle-dropzone-fallback-missing = 图片已损毁且未检测到有效的来源二维码，请重新获取原始海报或 .vrecipe / .vlayer 包。
bundle-dropzone-pull-remote = 一键直接拉取
bundle-dropzone-open-source = 打开源地址

bundle-trust-dialog-title = 安全确认：此包包含可执行插件代码
bundle-trust-dialog-desc =
    包「{ $pkgName }」并非纯设定数据包，共声明了 { $entryCount } 个代码入口。仅在完全信任作者时批准安装。
bundle-trust-entries-heading = 检测到的代码入口
bundle-trust-deps-heading = 外部可执行依赖
bundle-trust-deps-empty = 无外部依赖
bundle-trust-approve = 信任并安装插件
bundle-trust-reject = 拒绝并清理暂存

# Remote URL Import Dialog
bundle-url-import-title = 从网络 URL 引入资源包
bundle-url-import-desc = 输入 .vrecipe、.vlayer、.vtavern、.json 或双栖海报 PNG 的远程链接；若配方锁定了远程依赖（remoteInputs），将自动递归拉取并校验。
bundle-url-import-url-label = 远程资源 URL
bundle-url-import-url-input =
    .placeholder = https://example.com/pack.vrecipe
    .aria-label = 远程资源链接
bundle-url-import-sha256-label = SHA-256 校验锁（可选）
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
bundle-url-import-rejected = 引入被拒绝（{ $code }）：{ $message }
bundle-url-import-submit = 拉取并导入
bundle-url-import-submitting = 正在拉取…
bundle-url-import-success = 已引入「{ $pkgName }」（v{ $version }，共 { $layers } 层）
bundle-url-import-success-with-deps = 已引入「{ $pkgName }」（v{ $version }，共 { $layers } 层）· 自动拉取 { $deps } 个远程依赖
