# Phase 3 落地规划：FSD 前端外壳、Fluent/多主题底座与现代聊天气泡

本规划对应 [里程碑路线图](../roadmap/milestones.md) 的 Phase 3，严格对齐 `@deepseek-ai/dsh@0.2.3-alpha.4` 的 `dsh.client` 浏览器微内核与 `SlotMap` 契约，定义 `apps/web`（`@virtualism/web`）的 **Feature-Sliced Design (FSD)** 完整目录规范、Mozilla Fluent 国际化加载与双向同步链、多主题 × 明暗双色 22 令牌全量映射及 `tavern.*` 动态插件槽位契约。

---

## 1. `apps/web`（`@virtualism/web`）微内核装配与 FSD 目录结构

### 1.1 底座 HTML Shell 复用与单实例 React 19 边界

- `@deepseek-ai/dsh-web-app` 的 `web-runtime` 行原生托管无 React 的微内核引导页（`@deepseek-ai/dsh-web-frontend/dist/index.html`），并由 `ui-react` 行向全局客户端模块表唯一提供 `react`（19.3）、`react-dom` 与 `@tanstack/react-virtual`。
- `apps/web` 作为双面工作区包 `@virtualism/web` 挂载进 `profiles/virtualism/cordis.patch.yml`（新增 `- id: virtualism-web` / `name: '@virtualism/web'`）：
  - `exports["."]` -> `./lib/index.js`（轻量宿主占位插件）；
  - `exports["./client"]` -> `./lib/client.js`（由 `scripts/build-client-bundle.mjs` 打包为 `window.__ModuleLoader__.load({ id: '@virtualism/web', factory })`，外部化 `react`、`react-dom`、`@tanstack/react-virtual`、`@deepseek-ai/cordis` 及 `@deepseek-ai/dsh-*`）；
  - `package.json#dsh.client` 声明：`{ "platform": "web", "inject": ["@deepseek-ai/dsh-client-ui-renderer", "@deepseek-ai/dsh-client-ui-session", "@deepseek-ai/dsh-client-ui-theme", "@deepseek-ai/dsh-client-locale", "@deepseek-ai/dsh-client-ui-settings", "@deepseek-ai/dsh-api-remotes", "@deepseek-ai/dsh-client-connection"] }`；客户端插件运行时 `export const inject` 显式列出 `['slots', 'uiSession', 'theme', 'locale', 'connection', 'remote', 'remote.session', 'remote.settings', 'remote.models', 'remote.credentials', 'remote.account', 'remote.pluginManager']`。
- 该架构既 100% 保持 `apps/web` 作为仓库唯一前端 FSD 根目录，又彻底杜绝双份 React 实例冲突，并完整继承 `dsh-client-hmr` 客户端热更新能力。
- **原生设置与市场视图（直连底座权威 Remote）**：保留无头 `ui-settings` 提供 `configForms` 服务，禁用强耦合于 IDE 壳层（`ui-layout` / `ui-sidebar`）的 `ui-settings-*` 页面包与 `ui-plugin-manager`；`pages/settings.tsx` 与 `pages/market.tsx` 直接以原生 Fluent + `--vt-*` 多主题组件构建界面，底层直连 `ctx.remote.settings`、`ctx.remote.models`、`ctx.remote.credentials`、`ctx.remote.account`、`ctx.remote.pluginManager` 与 `/virtualism` RPC 通道下的 `assets/*`，做到配置真相 100% 共享且视觉与本地化零割裂。

### 1.2 Feature-Sliced Design (FSD) 严格目录与分段规范

严格执行 `app` $\rightarrow$ `pages` $\rightarrow$ `widgets` $\rightarrow$ `features` $\rightarrow$ `entities` $\rightarrow$ `shared` 单向依赖，严禁内部嵌套 `index.ts` Barrel；每个多文件业务 Slice 以 `<slice>.ts(x)` 为门面，内部统一按 `model/`（**零 React 依赖**）、`ui/`、`api/`、`i18n/`（就近维护中英 `.ftl` 词条）及 `tests.ts` 分段：

```text
apps/web/
├── package.json                        # name: "@virtualism/web", exports "." & "./client", dsh.client
├── tsconfig.json                       # extends ../../tsconfig.base.json (DOM + react-jsx)
└── src/
    ├── index.ts                        # 顶层宿主入口 (唯一允许的顶层 index.ts)
    ├── client.ts                       # 顶层浏览器 dsh.client 入口 (委托 app/shell-plugin.ts)
    ├── app/                            # [Layer 1: App] 全局装配、根槽位接管、切片词条引导与主题样式表
    │   ├── shell-plugin.ts             # 注册 'root' Slot、声明 tavern.* 子槽位、挂载全局服务
    │   ├── i18n-bootstrap.ts           # 顶层汇聚注册 pages/widgets/features/entities 各切片 i18n/*.ftl (严守 FSD 下向依赖)
    │   ├── providers.tsx               # 组合 ThemeProvider + LocalizationProvider + RootFrame
    │   └── styles/
    │       ├── tokens.css              # 全部 22 个 --vt-* 语义变量、Tailwind v4 @theme 与 --dsw-alias-* 桥接
    │       └── themes/
    │           ├── obsidian.css        # 默认现代中性主题 ([data-vt-theme="obsidian"][data-vt-scheme="light"|"dark"])
    │           └── parchment.css       # 古典书卷墨水主题 ([data-vt-theme="parchment"][data-vt-scheme="light"|"dark"])
    ├── pages/                          # [Layer 2: Pages] 对应 tavern.main.panel 各主工作区视图
    │   ├── chat.tsx
    │   ├── library.tsx
    │   ├── library/
    │   │   └── i18n/
    │   │       ├── zh-CN.ftl
    │   │       └── en-US.ftl
    │   ├── canvas.tsx                  # Phase 3 占位壳，Phase 4 装配三泳道看板与缓存水位线
    │   ├── market.tsx                  # 静态订阅源浏览 + 直连 ctx.remote.pluginManager
    │   ├── market/
    │   │   └── i18n/
    │   │       ├── zh-CN.ftl
    │   │       └── en-US.ftl
    │   ├── settings.tsx                # 外观/语言切换 + 直连 ctx.remote.settings / models / credentials / account
    │   └── settings/
    │       └── i18n/
    │           ├── zh-CN.ftl
    │           └── en-US.ftl
    ├── widgets/                        # [Layer 3: Widgets] 复合界面区块与 tavern.* Slot 渲染宿主
    │   ├── nav-rail.tsx
    │   ├── nav-rail/
    │   │   └── i18n/
    │   │       ├── zh-CN.ftl
    │   │       └── en-US.ftl
    │   ├── chat-thread.tsx
    │   ├── chat-thread/
    │   │   ├── model/
    │   │   │   └── virtual-items.ts
    │   │   ├── ui/
    │   │   │   ├── virtual-list.tsx    # 基于 ui-react 共享 @tanstack/react-virtual 的气泡虚拟滚动
    │   │   │   └── turn-row.tsx
    │   │   └── i18n/
    │   │       ├── zh-CN.ftl
    │   │       └── en-US.ftl
    │   ├── chat-composer.tsx           # 组合 AI Elements PromptInput 与 tavern.composer.toolbar
    │   ├── chat-composer/
    │   │   └── i18n/
    │   │       ├── zh-CN.ftl
    │   │       └── en-US.ftl
    │   ├── state-inspector.tsx         # 右侧实时公开 WorldState 树与 $delta 变更脉冲高亮面板
    │   └── state-inspector/
    │       └── i18n/
    │           ├── zh-CN.ftl
    │           └── en-US.ftl
    ├── features/                       # [Layer 4: Features] 用户意图交互切片
    │   ├── send-turn.ts
    │   ├── send-turn/
    │   │   ├── model/
    │   │   │   └── controller.ts
    │   │   └── ui/
    │   │       └── send-controls.tsx
    │   ├── branch-navigation.ts        # < 1 / N > Swipe 切换、重刷与编辑台词分叉
    │   ├── branch-navigation/
    │   │   ├── api/
    │   │   │   └── branch-rpc.ts
    │   │   ├── model/
    │   │   │   └── branch-store.ts
    │   │   ├── ui/
    │   │   │   └── branch-bar.tsx      # 封装 AI Elements BranchSelector
    │   │   ├── i18n/
    │   │   │   ├── zh-CN.ftl
    │   │   │   └── en-US.ftl
    │   │   └── tests.ts
    │   ├── bundle-import.ts            # 拖入归档/双栖海报 PNG、视觉二维码回退与代码插件信任弹窗
    │   ├── bundle-import/
    │   │   ├── api/
    │   │   │   └── upload-client.ts
    │   │   ├── model/
    │   │   │   └── import-flow-store.ts
    │   │   ├── ui/
    │   │   │   ├── dropzone.tsx
    │   │   │   └── code-trust-dialog.tsx
    │   │   ├── i18n/
    │   │   │   ├── zh-CN.ftl
    │   │   │   └── en-US.ftl
    │   │   └── tests.ts
    │   ├── preferences-switch.ts       # 主题风格、明暗双色模式与 Fluent 语言即时切换器
    │   └── preferences-switch/
    │       ├── ui/
    │       │   └── appearance-controls.tsx
    │       └── i18n/
    │           ├── zh-CN.ftl
    │           └── en-US.ftl
    ├── entities/                       # [Layer 5: Entities] 核心领域实体 (model 100% React-free)
    │   ├── narrative-turn.ts
    │   ├── narrative-turn/
    │   │   ├── model/
    │   │   │   └── turn-stream-store.ts # 基于 @deepseek-ai/dsh-client-store 驱动流式 XML 解析
    │   │   ├── ui/
    │   │   │   ├── speech-bubble.tsx    # 现代角色聊天气泡（CAS 情绪头像、徽章、安全流式 Markdown）
    │   │   │   └── narration-bar.tsx    # 环境旁白卡片
    │   │   ├── i18n/
    │   │   │   ├── zh-CN.ftl
    │   │   │   └── en-US.ftl
    │   │   └── tests.ts                 # 纯 Node 环境 Vitest 状态机与事件折叠单测
    │   ├── world-state.ts
    │   ├── world-state/
    │   │   ├── model/
    │   │   │   └── state-diff-store.ts
    │   │   └── tests.ts
    │   ├── character-card.ts
    │   ├── character-card/
    │   │   └── ui/
    │   │       └── avatar-badge.tsx
    │   ├── mechanic-roll.ts
    │   └── mechanic-roll/
    │       ├── ui/
    │       │   └── roll-result-card.tsx # 封装 AI Elements Tool 卡片展示骰点与检定详情
    │       └── i18n/
    │           ├── zh-CN.ftl
    │           └── en-US.ftl
    └── shared/                         # [Layer 6: Shared] 无业务基础设施（同时暴露给动态插件复用）
        ├── ui.ts                       # 基础组件库统一显式门面 (禁 shared/ui/index.ts)
        ├── ui/                         # shadcn/ui (Radix Primitives) + AI Elements 纯展示原语
        │   ├── button.tsx
        │   ├── card.tsx
        │   ├── dialog.tsx
        │   ├── input.tsx
        │   ├── progress.tsx
        │   ├── select.tsx
        │   ├── slider.tsx
        │   ├── switch.tsx
        │   ├── tabs.tsx
        │   ├── ai-message.tsx
        │   ├── ai-branch.tsx
        │   ├── ai-reasoning.tsx
        │   ├── ai-tool.tsx
        │   └── ai-prompt-input.tsx
        ├── rpc-client.ts               # 基于 ctx.connection.rpc.call('/virtualism', ...) 的强类型 Zod 客户端封装
        ├── theme.ts                    # 多主题 × 明暗双配色状态机与动态主题插件注册中心
        ├── theme/
        │   ├── registry.ts
        │   └── tests.ts
        ├── i18n.ts                     # Mozilla Fluent 运行时、common 基准词条、协商回退与 ctx.locale 桥接 (零上层导入)
        ├── i18n/
        │   ├── common/
        │   │   ├── zh-CN.ftl
        │   │   └── en-US.ftl
        │   ├── bundle-registry.ts
        │   └── tests.ts
        └── slots.ts                    # 向 @deepseek-ai/dsh-client-ui-slots/client 合并 tavern.* SlotMap
```

---

## 2. 多主题 × 明暗双色完整语义 Token 契约（`shared/theme.ts`）

### 2.1 二维正交主题状态模型与 `ObservableSnapshot`

```ts
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store';
import type { ThemeId } from '@virtualism/shared';

export type ColorSchemePreference = 'light' | 'dark' | 'system';
export type ResolvedColorScheme = 'light' | 'dark';

export interface ThemeSemanticTokens {
  readonly surfaceCanvas: string;
  readonly surfacePanel: string;
  readonly surfaceElevated: string;
  readonly fgPrimary: string;
  readonly fgSecondary: string;
  readonly fgMuted: string;
  readonly borderSubtle: string;
  readonly borderStrong: string;
  readonly accentPrimary: string;
  readonly accentForeground: string;
  readonly bubbleUserBg: string;
  readonly bubbleUserFg: string;
  readonly bubbleActorBg: string;
  readonly bubbleActorFg: string;
  readonly narrationBg: string;
  readonly narrationFg: string;
  readonly lanePinnedAccent: string;
  readonly laneLedgerAccent: string;
  readonly laneEphemeralAccent: string;
  readonly statusSuccess: string;
  readonly statusWarning: string;
  readonly statusDanger: string;
}

/** 每套注册主题必须同时显式提供 light 与 dark 两套完整语义 Token（缺失任一侧在编译期直接报错） */
export interface ThemePresetDefinition {
  readonly id: ThemeId;
  readonly labelMessageId: string;
  readonly radiusBase: string;
  readonly schemes: {
    readonly light: Readonly<ThemeSemanticTokens>;
    readonly dark: Readonly<ThemeSemanticTokens>;
  };
}

export interface TavernThemeSnapshot {
  readonly activeThemeId: ThemeId;
  readonly preference: ColorSchemePreference;
  readonly resolvedScheme: ResolvedColorScheme;
  readonly presets: ReadonlyArray<ThemePresetDefinition>;
}

export interface TavernThemeService extends ObservableSnapshot<TavernThemeSnapshot> {
  setTheme(id: ThemeId): void;
  setColorSchemePreference(pref: ColorSchemePreference): void;
  registerThemePreset(preset: Readonly<ThemePresetDefinition>): () => void;
}
```

### 2.2 全量 22 令牌 CSS 桥接、角色色相变量与底座 `--dsw-alias-*` / `ctx.theme` 同步（`tokens.css`）

- 主题切换时，状态机同步更新 `document.documentElement` 与 `document.body` 上的 `data-vt-theme="<themeId>"` 及 `data-vt-scheme="light"|"dark"`，双向同步 `@deepseek-ai/dsh-client-ui-theme`（`ctx.theme`）的明暗模式与 `ctx.theme.overrideTokens('virtualism-theme', ...)` 叠加层。
- **角色 `accentHue` 零硬编码色值约定**：当 `CharacterDef.presentation.accentHue` 存在时，`.tsx` 组件仅通过具名扩展样式接口（`interface ActorAccentStyle extends CSSProperties { readonly '--vt-actor-hue'?: string }`，零 `as` 强转、零颜色字面量）写入纯数值色相变量 `--vt-actor-hue`；明暗双态下的实际 `oklch(...)` 明度与色度曲线全部在 `app/styles/themes/*.css` 内基于 `var(--vt-actor-hue)` 计算产出 `--vt-actor-accent`。
- `tokens.css` 将 `ThemeSemanticTokens` 的**全部 22 个语义令牌**完整映射至 Tailwind v4 `@theme inline`、`shadcn/ui` 标准令牌与底座 `design-platform.css` 真实定义的 `--dsw-alias-*` 变量（置于 `body[data-vt-theme], body[data-ds-dark-theme][data-vt-theme]` 选择器下以高于底座默认 `body` 优先级）：

```css
@import "tailwindcss";

@theme inline {
  /* shadcn/ui 标准语义桥接 */
  --color-background: var(--vt-surface-canvas);
  --color-foreground: var(--vt-fg-primary);
  --color-card: var(--vt-surface-panel);
  --color-card-foreground: var(--vt-fg-primary);
  --color-popover: var(--vt-surface-elevated);
  --color-popover-foreground: var(--vt-fg-primary);
  --color-primary: var(--vt-accent-primary);
  --color-primary-foreground: var(--vt-accent-foreground);
  --color-secondary: var(--vt-surface-elevated);
  --color-secondary-foreground: var(--vt-fg-secondary);
  --color-muted: var(--vt-surface-elevated);
  --color-muted-foreground: var(--vt-fg-muted);
  --color-border: var(--vt-border-subtle);
  --color-input: var(--vt-border-strong);
  --color-ring: var(--vt-accent-primary);
  --color-destructive: var(--vt-status-danger);

  /* Virtualism 全部 22 个语义颜色工具类 + 角色动态强调色 (1:1 对应 ThemeSemanticTokens) */
  --color-surface-canvas: var(--vt-surface-canvas);
  --color-surface-panel: var(--vt-surface-panel);
  --color-surface-elevated: var(--vt-surface-elevated);
  --color-fg-primary: var(--vt-fg-primary);
  --color-fg-secondary: var(--vt-fg-secondary);
  --color-fg-muted: var(--vt-fg-muted);
  --color-border-subtle: var(--vt-border-subtle);
  --color-border-strong: var(--vt-border-strong);
  --color-accent-primary: var(--vt-accent-primary);
  --color-accent-foreground: var(--vt-accent-foreground);
  --color-actor-accent: var(--vt-actor-accent);
  --color-bubble-user: var(--vt-bubble-user-bg);
  --color-bubble-user-fg: var(--vt-bubble-user-fg);
  --color-bubble-actor: var(--vt-bubble-actor-bg);
  --color-bubble-actor-fg: var(--vt-bubble-actor-fg);
  --color-narration: var(--vt-narration-bg);
  --color-narration-fg: var(--vt-narration-fg);
  --color-lane-pinned: var(--vt-lane-pinned-accent);
  --color-lane-ledger: var(--vt-lane-ledger-accent);
  --color-lane-ephemeral: var(--vt-lane-ephemeral-accent);
  --color-status-success: var(--vt-status-success);
  --color-status-warning: var(--vt-status-warning);
  --color-status-danger: var(--vt-status-danger);
  --radius-lg: var(--vt-radius-base);
}

/* 精确对齐 dsh-client-ui-theme design-platform.css 真实别名令牌并覆盖 body 默认优先级 */
body[data-vt-theme],
body[data-ds-dark-theme][data-vt-theme] {
  --dsw-alias-bg-base: var(--vt-surface-canvas);
  --dsw-alias-bg-layer-1: var(--vt-surface-panel);
  --dsw-alias-bg-layer-2: var(--vt-surface-elevated);
  --dsw-alias-bg-overlay: var(--vt-surface-elevated);
  --dsw-alias-label-primary: var(--vt-fg-primary);
  --dsw-alias-label-secondary: var(--vt-fg-secondary);
  --dsw-alias-label-tertiary: var(--vt-fg-muted);
  --dsw-alias-border-l1: var(--vt-border-subtle);
  --dsw-alias-border-l2: var(--vt-border-strong);
  --dsw-alias-brand-primary: var(--vt-accent-primary);
}
```

---

## 3. Mozilla Fluent 国际化架构与 `ctx.locale` 双向同步（`shared/i18n.ts`）

### 3.1 `ObservableSnapshot` 服务契约、底座语言桥接与 FSD 顶层词条引导
- 直接复用 `@deepseek-ai/dsh-client-store` 的 `ObservableSnapshot<TavernI18nSnapshot>` 作为无框架响应式快照接口。
- **与 `@deepseek-ai/dsh-client-locale`（`ctx.locale`）双向同步**：`dsh-client-locale` 采用短语言码（`'zh'` / `'en'`），桥接规则固定为：
  - Fluent `'zh-CN'`（及 `zh-*`）$\leftrightarrow$ `ctx.locale` `'zh'`；
  - Fluent `'en-US'`（及其他非中文语言回退）$\leftrightarrow$ `ctx.locale` `'en'`；
  - 任一侧变更通过防重入守卫同步更新另一侧，保证宿主内置错误消息、快捷键提示与酒馆 Fluent 词条始终语言一致。
- **严守 FSD 单向层级的切片词条汇聚（`app/i18n-bootstrap.ts`）**：最底层 `shared/i18n/bundle-registry.ts` 仅自带 `shared/i18n/common/{zh-CN,en-US}.ftl` 并暴露 `registerResources()`，**绝不反向导入任何上层 Slice**；由最顶层 `app/i18n-bootstrap.ts` 集中静态导入 `pages/*/i18n`、`widgets/*/i18n`、`features/*/i18n`、`entities/*/i18n` 的 `.ftl` 文本并在 `app/shell-plugin.ts` 启动时批量注册，连同第三方动态插件注入的词条按 `(activeLocale -> 'en-US')` 协商链组装为不可变 `ReactLocalization` 实例。

```ts
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store';
import type { ReactLocalization } from '@fluent/react';

export type SupportedLocale = 'zh-CN' | 'en-US' | (string & {});

export interface FluentResourceContribution {
  readonly namespace: string;
  readonly resources: Readonly<Partial<Record<SupportedLocale, string>>>;
}

export interface TavernI18nSnapshot {
  readonly locale: SupportedLocale;
  readonly l10n: ReactLocalization;
}

export interface TavernI18nService extends ObservableSnapshot<TavernI18nSnapshot> {
  setLocale(locale: SupportedLocale): void;
  /** 动态注册命名空间 .ftl 资源，返回供 Cordis fiber 卸载时自动回收的清理函数 */
  registerResources(contribution: Readonly<FluentResourceContribution>): () => void;
}
```

### 3.2 切片内 `.ftl` 词条示例

```fluent
# apps/web/src/widgets/chat-composer/i18n/zh-CN.ftl
chat-composer-input =
    .placeholder = 输入你的行动或台词…（Shift + Enter 换行）
    .aria-label = 剧情对话输入框

# apps/web/src/features/branch-navigation/i18n/zh-CN.ftl
branch-switcher-status =
    .aria-label = 当前位于第 { $current } 条分支，共 { $total } 条分支

# apps/web/src/features/bundle-import/i18n/zh-CN.ftl
bundle-trust-dialog-title = 安全确认：此包包含可执行插件代码
bundle-trust-dialog-desc =
    包「{ $pkgName }」并非纯设定数据包，共声明了 { $entryCount } 个代码入口。仅在完全信任作者时批准安装。
```

```fluent
# apps/web/src/widgets/chat-composer/i18n/en-US.ftl
chat-composer-input =
    .placeholder = Describe your action or dialogue… (Shift + Enter for newline)
    .aria-label = Narrative message input

# apps/web/src/features/branch-navigation/i18n/en-US.ftl
branch-switcher-status =
    .aria-label = Branch { $current } of { $total }

# apps/web/src/features/bundle-import/i18n/en-US.ftl
bundle-trust-dialog-title = Security Notice: Executable Plugin Code Detected
bundle-trust-dialog-desc =
    Package "{ $pkgName }" contains { $entryCount ->
        [one] 1 executable code entry
       *[other] { $entryCount } executable code entries
    }. Approve installation only if you trust the author.
```

---

## 4. `tavern.*` 客户端动态插件槽位契约（`shared/slots.ts`）

严格对齐 `@deepseek-ai/dsh-client-ui-slots/client` 的词法模块合并要求（显式声明 `kind` 与 `scope`；注意在 `scope: 'session'` 与 `scope: 'session-maybe'` 下，`ui-slots` 框架通过 `ui-session` 作用域适配器自动向组件标准属性注入强类型品牌化的 `sessionId: SessionId`，因此 `owner` 属性绝不重复声明裸 `string` `sessionId`）：

```ts
import type { NarrativeSegment } from '@virtualism/shared';

export type TavernMainPanelId = 'chat' | 'library' | 'canvas' | 'market' | 'settings' | (string & {});

export interface TavernBubbleAddonOwnerProps {
  readonly turn: number;
  readonly segment: NarrativeSegment;
}

export interface TavernTurnOwnerProps {
  readonly turn: number;
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    tavernTheme: import('./theme.ts').TavernThemeService;
    tavernI18n: import('./i18n.ts').TavernI18nService;
  }
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotMap {
    /** 左侧主导航栏扩展项列表 */
    'tavern.nav.rail': {
      kind: 'list';
      scope: 'root';
    };
    /** 中央主视图区，按 panelId 键值路由（'chat' | 'library' | 'canvas' | 'market' | 'settings' 及插件注册页） */
    'tavern.main.panel': {
      kind: 'keyed';
      scope: 'root';
    };
    /** 会话顶部状态条挂件（框架自动注入当前活跃 SessionId） */
    'tavern.chat.header': {
      kind: 'list';
      scope: 'session';
    };
    /** 角色发言气泡或旁白块尾部挂件（如语音朗读按钮、情绪立绘角标） */
    'tavern.message.bubble.addon': {
      kind: 'list';
      scope: 'session';
      owner: TavernBubbleAddonOwnerProps;
    };
    /** 楼层底部内联扩展区（A2UI inline surface 及第三方楼层卡片挂载点） */
    'tavern.message.inline': {
      kind: 'list';
      scope: 'session';
      owner: TavernTurnOwnerProps;
    };
    /** 楼层操作工具条附加按钮 */
    'tavern.message.actions': {
      kind: 'list';
      scope: 'session';
      owner: TavernTurnOwnerProps;
    };
    /** 右侧检查器侧栏标签页列表（内置世界状态检查器、A2UI hud surface、Phase 4 缓存诊断器） */
    'tavern.sidebar.right': {
      kind: 'list';
      scope: 'session';
    };
    /** 底部消息输入台工具栏扩展按钮 */
    'tavern.composer.toolbar': {
      kind: 'list';
      scope: 'session';
    };
    /** 全局或当前会话级悬浮模态层（代码信任弹窗、A2UI modal surface） */
    'tavern.overlay.modal': {
      kind: 'list';
      scope: 'session-maybe';
    };
  }
}
```
