# Plugin market & static feeds feature localization (zh-CN)
market-tab-discover = 扩展索引
market-tab-feeds = 静态资源源
market-tab-installed = 已安装 ({ $count })
market-sources-heading = 扩展索引源
market-sources-description = 添加或切换索引源，检索并安装扩展包。
market-source-input =
    .placeholder = 索引 JSON 或 Git 地址…
    .aria-label = 扩展索引 URL
market-source-add = 添加索引
market-sources-empty = 尚未添加扩展索引，可在上方输入索引链接。
market-search-input =
    .placeholder = 搜索插件、功能扩展或配色主题…
    .aria-label = 搜索扩展
market-search-action = 搜索
market-results-empty = 当前索引源下暂无匹配条目。
market-status-installed = 已安装
market-status-provided = 内置
market-status-update = 可更新
market-bundles-empty = 暂无已安装的扩展包或插件。
market-bundle-official = 官方
market-bundle-enabled = 已启用
market-bundle-disabled = 已停用
market-error-banner = 请求失败：{ $message }
market-static-heading = 静态 JSON 资源源
market-static-description = 订阅静态 JSON 目录，拉取并导入 .vtavern 资源包或 PNG 图层海报。
market-static-input =
    .placeholder = https://example.org/virtualism-feed.json
    .aria-label = 静态 JSON 订阅源 URL
market-static-add = 订阅源
market-static-empty = 尚未订阅静态 JSON 资源源，可在上方填入订阅源链接。
market-static-bundles-empty = 该订阅源中暂无可导入的资源包。
market-static-import-action = 导入资源包
market-static-importing = 导入中…
market-static-import-success = 已导入 { $name }（世界 { $worlds } · 角色 { $characters } · 项目 { $scenarios }）。
market-static-import-layers-success =
    { $layers ->
        [0] 已导入 { $name }。
       *[other] 已导入 { $name }（共 { $layers } 层）。
    }
market-static-kind-data-pack = 数据包
market-static-kind-code-plugin = 代码插件
market-static-kind-poster = PNG 图层海报
market-static-author = 作者：{ $author }
market-static-remove-feed =
    .aria-label = 移除订阅源 { $url }
