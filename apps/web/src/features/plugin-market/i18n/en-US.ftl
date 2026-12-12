# Plugin market & static feeds feature localization (en-US)
market-tab-discover = Extension Indexes
market-tab-feeds = Static Feeds
market-tab-installed = Installed ({ $count })
market-sources-heading = Extension Indexes
market-sources-description = Subscribe to extension indexes to search and install packages.
market-source-input =
    .placeholder = Index JSON or Git URL…
    .aria-label = Extension index URL
market-source-add = Add Index
market-sources-empty = No extension indexes configured. Paste an index URL above.
market-search-input =
    .placeholder = Search plugins, extensions, or themes…
    .aria-label = Search extensions
market-search-action = Search
market-results-empty = No matching entries in this index.
market-status-installed = Installed
market-status-provided = Built-in
market-status-update = Update available
market-bundles-empty = No installed bundles or plugins.
market-bundle-official = Official
market-bundle-enabled = Enabled
market-bundle-disabled = Disabled
market-error-banner = Request failed: { $message }
market-static-heading = Static JSON Feeds
market-static-description = Subscribe to static JSON catalogs hosting .vtavern bundles and PNG Bundle Images.
market-static-input =
    .placeholder = https://example.org/virtualism-feed.json
    .aria-label = Static JSON feed URL
market-static-add = Subscribe Feed
market-static-empty = No static JSON feeds subscribed. Add a feed URL above to browse bundles.
market-static-bundles-empty = This static feed lists no downloadable bundles.
market-static-import-action = Import Pack
market-static-importing = Importing…
market-static-import-success = Imported { $name } ({ $worlds } worlds, { $characters } characters, { $scenarios } projects).
market-static-import-layers-success =
    { $layers ->
        [0] Imported { $name }.
        [one] Imported { $name } (1 layer).
       *[other] Imported { $name } ({ $layers } layers).
    }
market-static-kind-data-pack = Data Pack
market-static-kind-code-plugin = Code Plugin
market-static-kind-poster = PNG Bundle Image
market-static-author = by { $author }
market-static-remove-feed =
    .aria-label = Remove feed { $url }
