# Plugin market & static feeds feature localization (zh-CN)
market-tab-discover = 插件市场索引
market-tab-feeds = 静态社区源
market-tab-installed = 已安装插件 ({ $count })
market-sources-heading = 官方与自定义市场索引源
market-sources-description = 添加或切换 DSH 市场索引源，在线检索并安装社区扩展包。
market-source-input =
    .placeholder = 添加 DSH 市场索引 JSON 或 Git 地址…
    .aria-label = 市场索引 URL
market-source-add = 添加索引
market-sources-empty = 尚未配置插件市场索引，可在上方粘贴社区索引链接。
market-search-input =
    .placeholder = 搜索插件、角色扩展或主题包…
    .aria-label = 搜索市场插件
market-search-action = 搜索
market-results-empty = 当前订阅源下暂无匹配条目。
market-status-installed = 已安装
market-status-provided = 随底座提供
market-status-update = 可更新
market-bundles-empty = 未检测到已安装的扩展包或 Cordis 插件。
market-bundle-official = 官方
market-bundle-enabled = 已启用
market-bundle-disabled = 已停用
market-error-banner = 扩展市场请求失败：{ $message }
market-static-heading = 静态社区 JSON 资产源
market-static-description = 订阅托管于静态站点的去中心化 JSON 目录，一键拉取并校验导入 .vtavern 资产包或防吞图海报。
market-static-input =
    .placeholder = https://example.org/virtualism-feed.json
    .aria-label = 静态 JSON 订阅源 URL
market-static-add = 订阅静态源
market-static-empty = 尚未订阅静态 JSON 资产源，可在上方填入社区源链接。
market-static-bundles-empty = 该静态订阅源中暂无可导入的资产包。
market-static-import-action = 导入资产包
market-static-importing = 导入中…
market-static-import-success = 已导入 { $name }（世界 { $worlds } · 角色 { $characters } · 剧本 { $scenarios }）。
market-static-import-layers-success =
    { $layers ->
        [0] 已导入 { $name }。
       *[other] 已导入 { $name }（共 { $layers } 层）。
    }
market-static-kind-data-pack = 纯数据包
market-static-kind-code-plugin = 代码插件
market-static-kind-poster = 载体海报
market-static-author = 作者：{ $author }
market-static-remove-feed =
    .aria-label = 移除订阅源 { $url }
