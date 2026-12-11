# Plugin market & static feeds feature localization (en-US)
market-tab-discover = Market Indexes
market-tab-feeds = Static Community Feeds
market-tab-installed = Installed ({ $count })
market-sources-heading = Official & Custom Market Indexes
market-sources-description = Subscribe to DSH plugin market indexes to search and install extensions live.
market-source-input =
    .placeholder = Add DSH plugin market index JSON or Git URL…
    .aria-label = Market index URL
market-source-add = Add Index
market-sources-empty = No DSH market indexes configured yet. Paste a community index URL above.
market-search-input =
    .placeholder = Search plugins, mechanics, or theme packs…
    .aria-label = Search market plugins
market-search-action = Search
market-results-empty = No matching entries found in this index.
market-status-installed = Installed
market-status-provided = Built-in
market-status-update = Update available
market-bundles-empty = No installed DSH bundles or Cordis plugins found.
market-bundle-official = Official
market-bundle-enabled = Enabled
market-bundle-disabled = Disabled
market-error-banner = Extension market request failed: { $message }
market-static-heading = Static Community JSON Feeds
market-static-description = Subscribe to decentralized static JSON catalogs hosting .vtavern packs and Polyglot Poster PNGs.
market-static-input =
    .placeholder = https://example.org/virtualism-feed.json
    .aria-label = Static JSON feed URL
market-static-add = Subscribe Feed
market-static-empty = No static JSON feeds subscribed yet. Add a feed URL above to browse community asset packs.
market-static-bundles-empty = This static feed currently lists no downloadable bundles.
market-static-import-action = Import Pack
market-static-importing = Importing…
market-static-import-success = Imported { $name } ({ $worlds } worlds, { $characters } characters, { $scenarios } scenarios).
market-static-import-layers-success =
    { $layers ->
        [0] Imported { $name }.
        [one] Imported { $name } (1 layer).
       *[other] Imported { $name } ({ $layers } layers).
    }
market-static-kind-data-pack = Data Pack
market-static-kind-code-plugin = Code Plugin
market-static-kind-poster = Polyglot Poster
market-static-author = by { $author }
market-static-remove-feed =
    .aria-label = Remove feed { $url }
