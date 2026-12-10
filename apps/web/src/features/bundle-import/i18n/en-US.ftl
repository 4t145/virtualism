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

# Remote URL Import Dialog
bundle-url-import-title = Import Pack from Remote URL
bundle-url-import-desc = Pull a .vrecipe, .vlayer, .vtavern, .json, or Polyglot PNG poster from an HTTPS URL. Any locked remote dependencies (remoteInputs) are resolved recursively.
bundle-url-import-url-label = Remote URL
bundle-url-import-url-input =
    .placeholder = https://example.com/pack.vrecipe
    .aria-label = Remote pack URL
bundle-url-import-sha256-label = Expected SHA-256 Lock (optional)
bundle-url-import-sha256-input =
    .placeholder = 64-character lowercase hex digest (optional)
    .aria-label = Expected SHA-256 hash
bundle-url-import-folder-label = Target Folder (optional)
bundle-url-import-folder-input =
    .placeholder = Leave blank to keep pack folder or place in Root
    .aria-label = Target folder path
bundle-url-import-invalid-url = Please enter a valid http:// or https:// URL.
bundle-url-import-invalid-sha256 = SHA-256 must be exactly 64 lowercase hexadecimal characters.
bundle-url-import-invalid-folder = Folder path cannot contain "." or ".." segments, control characters, or exceed 128 characters.
bundle-url-import-rejected = Rejected ({ $code }): { $message }
bundle-url-import-submit = Pull & Import
bundle-url-import-submitting = Pulling…
bundle-url-import-success =
    Imported "{ $pkgName }" (v{ $version }, { $layers ->
        [one] 1 layer
       *[other] { $layers } layers
    })
bundle-url-import-success-with-deps =
    Imported "{ $pkgName }" (v{ $version }, { $layers ->
        [one] 1 layer
       *[other] { $layers } layers
    }) · auto-pulled { $deps ->
        [one] 1 remote dependency
       *[other] { $deps } remote dependencies
    }
