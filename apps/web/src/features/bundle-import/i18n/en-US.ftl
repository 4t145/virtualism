# Bundle import feature localization (en-US)
bundle-dropzone-title = Drop a .vrecipe, .vlayer, .vtavern, .json, or Polyglot PNG poster
bundle-dropzone-subtitle = Pure data packs import instantly without executing scripts; lossy posters trigger QR fallback and one-click URL pull
bundle-dropzone-browse = Choose File
bundle-dropzone-uploading = Inspecting and verifying "{ $fileName }"…
bundle-dropzone-imported = Imported "{ $pkgName }" ({ $version })
bundle-dropzone-imported-with-deps =
    Imported "{ $pkgName }" ({ $version }) · pulled { $deps ->
        [one] 1 remote dependency
       *[other] { $deps } remote dependencies
    }
bundle-dropzone-rejected = Import rejected ({ $code }): { $message }
bundle-dropzone-qr-scanning = Embedded archive stripped; scanning poster corner QR badge…
bundle-dropzone-fallback-found = Recovered remote source URL: { $url }
bundle-dropzone-fallback-missing = Image payload was stripped and no valid QR badge was found. Request the original poster or .vrecipe/.vlayer archive.
bundle-dropzone-pull-remote = Pull Directly via URL
bundle-dropzone-open-source = Open Source URL

bundle-trust-dialog-title = Security Notice: Executable Plugin Code Detected
bundle-trust-dialog-desc =
    Package "{ $pkgName }" contains { $entryCount ->
        [one] 1 executable code entry
       *[other] { $entryCount } executable code entries
    }. Approve installation only if you trust the author.
bundle-trust-entries-heading = Detected Code Entries
bundle-trust-deps-heading = External Executable Dependencies
bundle-trust-deps-empty = None declared
bundle-trust-approve = Trust & Install Plugin
bundle-trust-reject = Reject & Discard
