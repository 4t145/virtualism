# Workspace Git Version Control localization (en-US)
workspace-git-dialog-title = Version Control
workspace-git-dialog-title-with-project = Version Control · { $title }
workspace-git-dialog-desc = Save named milestones, inspect diffs, roll back with one click, or sync this project with an external Git remote.

workspace-git-loading-status = Checking version history status…
workspace-git-status-unavailable-title = Version Control Unavailable
workspace-git-status-unavailable-desc = Make sure this project is saved in the workspace directory, then click Retry.
workspace-git-retry-btn = Retry
workspace-git-refresh-btn = Refresh
    .aria-label = Refresh version repository status
    .title = Refresh version repository status

workspace-git-copy-dir-btn = Copy Path
    .aria-label = Copy local project directory path
    .title = Copy local directory path
workspace-git-copied-dir-btn = Path Copied
workspace-git-local-dir-label = Local Project Directory

# Git Unavailable State
workspace-git-unavailable-title = Git CLI Not Found on Host
workspace-git-unavailable-desc = Version control requires the Git command-line tool to be installed and available on PATH. Install Git, then click Retry below.
workspace-git-unavailable-install-hint = Install Git via xcode-select --install or brew install git on macOS, Git for Windows on Windows, or your system package manager on Linux.
workspace-git-unavailable-reason-label = Diagnostic Details

# Uninitialized State (Zero-Scare Onboarding)
workspace-git-uninit-title = Enable Version Control for This Project
workspace-git-uninit-desc = Creates an isolated version history inside this project folder so your work stays protected without affecting other projects.
workspace-git-uninit-benefit-milestones = Save named milestones whenever you reach a good checkpoint
workspace-git-uninit-benefit-diff = Inspect file-by-file and line-by-line changes clearly
workspace-git-uninit-benefit-rollback = Restore any earlier version in one click (unsaved edits are automatically backed up)
workspace-git-uninit-benefit-ai-guard = Automatic safety checkpoints before AI edits with one-click turn undo
workspace-git-init-btn = Enable Version Control
workspace-git-init-busy = Initializing repository…

# Tabs
workspace-git-tabs-aria = Version control view tabs
workspace-git-tab-timeline = Version Timeline
workspace-git-tab-advanced = Branches & Remote Git

# Working Tree Card
workspace-git-working-tree-title = Unsaved Workspace Changes
workspace-git-working-clean = All files match the latest saved version.
workspace-git-working-dirty-summary =
    { $count ->
        [one] 1 file has changes not yet saved as a new version
       *[other] { $count } files have changes not yet saved as a new version
    }
workspace-git-view-working-diff-btn = View Unsaved Diff
workspace-git-discard-trigger-btn = Discard Changes
workspace-git-discard-confirm-prompt = Discard all unsaved changes and revert files to the current version?
workspace-git-discard-confirm-btn = Confirm Discard
workspace-git-discard-busy = Reverting files…

workspace-git-commit-input =
    .placeholder = Snapshot note (optional; leave blank for default name)…
    .aria-label = Version snapshot message
workspace-git-commit-btn = Save Version
workspace-git-commit-busy = Saving version…
workspace-git-default-commit-message = Manual snapshot

# File status badges
workspace-git-file-status-added = Added
workspace-git-file-status-modified = Modified
workspace-git-file-status-deleted = Deleted
workspace-git-file-status-renamed = Renamed
workspace-git-file-status-untracked = New

# Diff Inspector
workspace-git-diff-loading = Loading diff…
workspace-git-diff-working-title = Unsaved Changes Diff
workspace-git-diff-commit-title = Changes in Version { $sha }
workspace-git-diff-summary =
    { $files ->
        [one] 1 file · +{ $added } / -{ $removed }
       *[other] { $files } files · +{ $added } / -{ $removed }
    }
workspace-git-diff-empty = No file differences found for this target.
workspace-git-diff-binary = Binary asset file (image, audio, etc.); line-by-line text diff is unavailable.
workspace-git-diff-truncated = Diff output is large and has been truncated.
workspace-git-diff-file-truncated = This file's diff is large and was partially truncated.
workspace-git-diff-close-btn = Close Diff
    .aria-label = Close diff inspector
    .title = Close diff inspector

# Commit History Timeline
workspace-git-history-title = Version History
workspace-git-history-count =
    { $count ->
        [one] 1 snapshot
       *[other] { $count } snapshots
    }
workspace-git-history-empty = No saved versions yet.
workspace-git-head-badge = Current (HEAD)
workspace-git-view-commit-diff-btn = View Changes
workspace-git-restore-commit-btn = Restore Version
workspace-git-undo-ai-commit-btn = Undo This AI Turn
workspace-git-restore-busy = Restoring version…

# Snapshot Kind Badges
workspace-git-kind-manual = Manual
workspace-git-kind-ai-turn = AI Assistant
workspace-git-kind-pre-ai = Pre-AI Guard
workspace-git-kind-pre-restore = Auto Backup
workspace-git-kind-pre-switch = Auto Backup
workspace-git-kind-restore = Restored
workspace-git-kind-init = Initial

# Advanced Tab: Branches & Remote
workspace-git-branches-title = Branches
workspace-git-current-branch-label = Current Branch
workspace-git-detached-head-badge = Detached HEAD
workspace-git-branch-current-badge = Current
workspace-git-switch-branch-btn = Switch
workspace-git-branch-busy = Switching branch…
workspace-git-new-branch-input =
    .placeholder = New branch name (e.g. feature/chapter-2)…
    .aria-label = New branch name
workspace-git-create-branch-btn = Create & Switch Branch

workspace-git-remote-title = Remote Repository (origin) & Sync
workspace-git-remote-desc = Connect a GitHub, Gitea, or self-hosted Git URL to pull and push this project directly.
workspace-git-remote-url-input =
    .placeholder = e.g. https://github.com/user/repo.git or ssh://… (clear & save to disconnect)
    .aria-label = Remote origin URL
workspace-git-save-remote-btn = Save Remote URL
workspace-git-save-remote-busy = Saving…
workspace-git-sync-ahead =
    { $count ->
        [one] Ahead by 1 commit
       *[other] Ahead by { $count } commits
    }
workspace-git-sync-behind =
    { $count ->
        [one] Behind by 1 commit
       *[other] Behind by { $count } commits
    }
workspace-git-pull-btn = Pull
workspace-git-pull-busy = Pulling…
workspace-git-push-btn = Push
workspace-git-push-busy = Pushing…

# Action Notices
workspace-git-notice-initialized = Enabled version control and created the initial snapshot.
workspace-git-notice-committed = Saved new version snapshot ({ $sha }).
workspace-git-notice-committed-generic = Saved new version snapshot.
workspace-git-notice-nothing-to-commit = No new changes to save.
workspace-git-notice-restored = Restored version { $sha } and reloaded workspace files.
workspace-git-notice-discarded = Discarded unsaved changes and reloaded workspace files.
workspace-git-notice-branch-created = Created and switched to branch "{ $branch }".
workspace-git-notice-branch-switched = Switched to branch "{ $branch }".
workspace-git-notice-remote-saved = Saved remote origin URL.
workspace-git-notice-remote-cleared = Removed remote origin configuration.
workspace-git-notice-pulled = Pulled latest updates from remote and reloaded workspace.
workspace-git-notice-pushed = Pushed local versions to remote repository.
