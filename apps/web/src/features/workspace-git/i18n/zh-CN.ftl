# Workspace Git Version Control localization (zh-CN)
workspace-git-dialog-title = 版本管理
workspace-git-dialog-title-with-project = 版本管理 · { $title }
workspace-git-dialog-desc = 为当前项目保存里程碑快照、对比改动、一键回退历史或同步至外部 Git 仓库。

workspace-git-loading-status = 正在检查版本仓库状态…
workspace-git-status-unavailable-title = 暂无法读取版本仓库状态
workspace-git-status-unavailable-desc = 请确认当前项目已保存到工作区目录，然后点击重试。
workspace-git-retry-btn = 重新检测
workspace-git-refresh-btn = 刷新状态
    .aria-label = 刷新版本仓库状态
    .title = 刷新版本仓库状态

workspace-git-copy-dir-btn = 复制目录路径
    .aria-label = 复制本地项目目录路径
    .title = 复制本地目录路径
workspace-git-copied-dir-btn = 已复制路径
workspace-git-local-dir-label = 本地项目目录

# Git Unavailable State
workspace-git-unavailable-title = 未检测到本机 Git 工具
workspace-git-unavailable-desc = 版本管理功能需要宿主环境中已安装 Git 命令行工具（在 PATH 中可执行）。请先安装 Git，完成后点击下方「重新检测」。
workspace-git-unavailable-install-hint = 安装方式：macOS 可运行 xcode-select --install 或 brew install git；Windows 可安装 Git for Windows；Linux 可通过系统包管理器安装 git。
workspace-git-unavailable-reason-label = 检测详情

# Uninitialized State (Zero-Scare Onboarding)
workspace-git-uninit-title = 为此项目开启版本管理
workspace-git-uninit-desc = 开启后会在当前项目目录内创建独立的版本历史，随时保护你的创作进度，不会影响其他项目。
workspace-git-uninit-benefit-milestones = 随时保存命名版本里程碑，记录重要创作节点
workspace-git-uninit-benefit-diff = 清晰查看每次修改了哪些文件与具体改动行
workspace-git-uninit-benefit-rollback = 任意历史版本一键安全回退（自动保护当前未保存修改）
workspace-git-uninit-benefit-ai-guard = AI 助手每次修改前自动创建保护点，支持单轮一键撤回
workspace-git-init-btn = 开启版本管理
workspace-git-init-busy = 正在初始化版本库…

# Tabs
workspace-git-tabs-aria = 版本管理视图切换
workspace-git-tab-timeline = 版本时间线
workspace-git-tab-advanced = 分支与远程 Git

# Working Tree Card
workspace-git-working-tree-title = 当前工作区改动
workspace-git-working-clean = 所有文件均与最新保存的版本完全一致，暂无未保存改动。
workspace-git-working-dirty-summary = 检测到 { $count } 个文件有尚未保存为新版本的改动
workspace-git-view-working-diff-btn = 对比未保存改动
workspace-git-discard-trigger-btn = 放弃改动
workspace-git-discard-confirm-prompt = 确认放弃所有未保存的改动并恢复到当前版本？
workspace-git-discard-confirm-btn = 确认放弃
workspace-git-discard-busy = 正在恢复工作区…

workspace-git-commit-input =
    .placeholder = 输入版本备注（可选，留空将自动使用默认快照名）…
    .aria-label = 版本快照备注
workspace-git-commit-btn = 保存版本
workspace-git-commit-busy = 正在保存版本…
workspace-git-default-commit-message = 手动版本快照

# File status badges
workspace-git-file-status-added = 新增
workspace-git-file-status-modified = 修改
workspace-git-file-status-deleted = 删除
workspace-git-file-status-renamed = 重命名
workspace-git-file-status-untracked = 新文件

# Diff Inspector
workspace-git-diff-loading = 正在加载改动对比…
workspace-git-diff-working-title = 未保存改动对比
workspace-git-diff-commit-title = 版本 { $sha } 的改动对比
workspace-git-diff-summary = { $files } 个文件 · +{ $added } / -{ $removed }
workspace-git-diff-empty = 该视图下没有检测到文件差异。
workspace-git-diff-binary = 二进制资源文件（图片、音频等），无法按文本逐行展示差异。
workspace-git-diff-truncated = 内容较长，部分差异已截断显示。
workspace-git-diff-file-truncated = 该文件差异较长，已截断部分内容。
workspace-git-diff-close-btn = 收起对比
    .aria-label = 收起改动对比面板
    .title = 收起改动对比

# Commit History Timeline
workspace-git-history-title = 版本历史
workspace-git-history-count = 共 { $count } 条记录
workspace-git-history-empty = 暂无历史版本记录。
workspace-git-head-badge = 当前版本
workspace-git-view-commit-diff-btn = 查看改动
workspace-git-restore-commit-btn = 回退到此版本
workspace-git-undo-ai-commit-btn = 撤回此轮 AI 修改
workspace-git-restore-busy = 正在回退版本…

# Snapshot Kind Badges
workspace-git-kind-manual = 手动版本
workspace-git-kind-ai-turn = AI 助手
workspace-git-kind-pre-ai = AI 修改前保护
workspace-git-kind-pre-restore = 自动保护点
workspace-git-kind-pre-switch = 自动保护点
workspace-git-kind-restore = 版本回退
workspace-git-kind-init = 初始版本

# Advanced Tab: Branches & Remote
workspace-git-branches-title = 分支管理
workspace-git-current-branch-label = 当前分支
workspace-git-detached-head-badge = 游离 HEAD 状态
workspace-git-branch-current-badge = 当前
workspace-git-switch-branch-btn = 切换
workspace-git-branch-busy = 正在切换分支…
workspace-git-new-branch-input =
    .placeholder = 输入新分支名称（例如 feature/chapter-2）…
    .aria-label = 新分支名称
workspace-git-create-branch-btn = 新建并切换分支

workspace-git-remote-title = 远程仓库（origin）与同步
workspace-git-remote-desc = 绑定 GitHub、Gitea 或自建 Git 仓库地址后，可直接在此拉取或推送当前项目。
workspace-git-remote-url-input =
    .placeholder = 例如 https://github.com/user/repo.git 或 ssh://…（留空并保存可解绑）
    .aria-label = 远程仓库 origin 地址
workspace-git-save-remote-btn = 保存远程地址
workspace-git-save-remote-busy = 正在保存…
workspace-git-sync-ahead = 领先远程 { $count } 个提交
workspace-git-sync-behind = 落后远程 { $count } 个提交
workspace-git-pull-btn = 拉取 (Pull)
workspace-git-pull-busy = 正在拉取…
workspace-git-push-btn = 推送 (Push)
workspace-git-push-busy = 正在推送…

# Action Notices
workspace-git-notice-initialized = 已为当前项目开启版本管理并创建初始版本。
workspace-git-notice-committed = 已保存新版本快照（{ $sha }）。
workspace-git-notice-committed-generic = 已保存新版本快照。
workspace-git-notice-nothing-to-commit = 当前没有需要保存的新改动。
workspace-git-notice-restored = 已回退至版本 { $sha }，并自动重新加载了工作区文件。
workspace-git-notice-discarded = 已放弃未保存的改动并恢复工作区文件。
workspace-git-notice-branch-created = 已新建并切换至分支「{ $branch }」。
workspace-git-notice-branch-switched = 已切换至分支「{ $branch }」。
workspace-git-notice-remote-saved = 已保存远程仓库 origin 地址。
workspace-git-notice-remote-cleared = 已移除远程仓库 origin 配置。
workspace-git-notice-pulled = 已从远程仓库拉取最新内容并刷新工作区。
workspace-git-notice-pushed = 已成功推送本地版本至远程仓库。
