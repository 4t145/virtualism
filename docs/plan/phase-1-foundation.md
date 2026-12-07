# Phase 1 落地规划：工程基建、领域代数内核与资产双轨准入

本规划对应 [里程碑路线图](../roadmap/milestones.md) 的 Phase 1，定义工作区构建与静态架构门禁、Phase 1 基础宿主 Profile、`@virtualism/shared` 纯领域代数内核（含跨包共享契约）以及 `@virtualism/assets` 统一包双轨准入与双栖海报编解码的完整工程规格。

---

## 1. 工作区工程、构建流水线与静态架构门禁

### 1.1 根目录与基础宿主 Profile 文件清单

```text
virtualism/
├── AGENTS.md
├── package.json                        # 统一脚本: typecheck, lint, format, test, build
├── pnpm-workspace.yaml                 # 包含 packages/*, apps/*, profiles/*
├── tsconfig.base.json                  # 严格 TypeScript 编译基线 (TypeScript ^5.8)
├── biome.json                          # 统一语法/类型/格式化门禁 (禁 any, 禁 !, 禁空 catch)
├── vitest.config.ts                    # 并行隔离测试配置
├── scripts/
│   ├── verify-architecture.mjs         # 静态架构门禁 (禁嵌套 index.ts / FSD 单向层级 / 禁硬编码颜色 / 禁硬编码 JSX 文案)
│   └── build-client-bundle.mjs         # dsh.client 浏览器懒加载 CJS 模块包与 Tailwind v4 CSS 构建器
└── profiles/
    └── virtualism/
        ├── package.json                # 声明 dsh.profile.bundles: ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app"]
        └── cordis.patch.yml            # Phase 1 基础裁剪与 SQLite 分段存储挂载（Phase 2 增量追加编排与元工具）
```

### 1.2 TypeScript 严格基线与模块编译策略（`tsconfig.base.json`）

- 统一采用 **TypeScript `^5.8.0`**，开启 `NodeNext` + `rewriteRelativeImportExtensions: true`。源码内部统一书写显式 `.ts` / `.tsx` 相对导入后缀（如 `import { clampValue } from './state-merge/clamp.ts'`）；运行 `tsc -b` 时由编译器原生将 `lib/` 产物中的相对后缀重写为 `.js`，同时保留 `.d.ts` 与 `.d.ts.map` 供 NodeNext 与编辑器跳转。
- `apps/web/tsconfig.json` 继承 `tsconfig.base.json`，补充 `"jsx": "react-jsx"` 与 `"lib": ["ES2024", "DOM", "DOM.Iterable"]`。其宿主面（`src/index.ts` -> `lib/index.js`）由 `tsc -b` 产出；浏览器客户端面（`src/client.ts` -> `lib/client.js`）由 `scripts/build-client-bundle.mjs` 打包为 `@deepseek-ai/dsh-client-modules` 标准懒加载工厂格式 `window.__ModuleLoader__.load({ id: '@virtualism/web', factory: (require) => { ... } })`，并将 `react`、`react/jsx-runtime`、`react-dom`、`react-dom/client`、`@tanstack/react-virtual`、`@deepseek-ai/cordis` 及所有 `@deepseek-ai/dsh-*` 声明为外部请求以共享底座单实例运行时。

```json
{
  "compilerOptions": {
    "target": "ES2024",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "rewriteRelativeImportExtensions": true,
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "noImplicitOverride": true,
    "noPropertyAccessFromIndexSignature": true,
    "verbatimModuleSyntax": true,
    "isolatedModules": true,
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true,
    "skipLibCheck": true
  }
}
```

### 1.3 `pnpm run lint` 双重静态门禁（Biome + `scripts/verify-architecture.mjs`）

根 `package.json` 的 `"lint"` 脚本固定为 `"biome check . && node ./scripts/verify-architecture.mjs"`，其中 `scripts/verify-architecture.mjs` 基于 TypeScript AST（`ts.createSourceFile`）强制校验 Biome 无法覆盖的四条仓库架构红线（任何违规以非零退出码阻断交付）：

1. **禁绝内部嵌套 `index.ts` / `index.tsx` Barrel**：扫描 `packages/*/src/**` 与 `apps/*/src/**`，除顶层包入口 `src/index.ts` 与 `src/client.ts` 外，出现任何嵌套 `index.ts(x)` 直接报错。
2. **FSD 单向层级与同层隔离校验**：解析 `apps/web/src/**/*.{ts,tsx}` 的所有静态/动态导入路径，按层级权重 `app (6) > pages (5) > widgets (4) > features (3) > entities (2) > shared (1)` 校验：禁止向同层其他 Slice 导入（仅允许 `entities/<slice>/@x/<target>.ts` 的 `import type` 纯类型交叉引用）及禁止向上层导入。
3. **零硬编码颜色校验**：扫描 `apps/web/src/**/*.{ts,tsx,css}`（排除主题定义文件 `apps/web/src/app/styles/themes/*.css` 与单测文件 `**/tests.{ts,tsx}`），拦截 `#hex`、`rgb()`/`rgba()`、`hsl()`/`hsla()`、`oklch()` 字面色值以及 Tailwind 原始色板工具类（`/(?:^|[\s"'`])(?:bg|text|border|ring|fill|stroke|from|via|to)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/`）。
4. **零硬编码 UI 自然语言文案校验**：遍历 `apps/web/src/**/*.tsx`（排除 `**/tests.tsx`）的 JSX AST：拒绝包含字母或 CJK 字符的裸 `JsxText` 子节点（纯数字、符号与 `<Localized>` 占位标签除外），并拒绝在 `placeholder`、`title`、`aria-label`、`alt` 属性上直接赋自然语言字符串字面量。

### 1.4 Phase 1 基础宿主 Profile（`profiles/virtualism/`）

对齐 `@deepseek-ai/dsh@0.2.3-alpha.4` 真实 Bundle 清单，`profiles/virtualism/package.json` 声明 `dsh.profile.bundles: ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app"]`。Phase 1 交付可直接通过 `@deepseek-ai/dsh/profile-boot` 校验启动的基础裁剪层（注意：**保留 `working-directory` 服务**以满足 `dsh-subagent` 的硬注入依赖；**显式禁用 `agent-preset-registry` 及全部 4 个内置编码预设**防止编码工具从预设作用域回流；Phase 1 暂不写入 `system-prompt.config.toolOrder`，待 Phase 2 注册双元工具后再补入，避免 `dsh-system-prompt` 启动期校验未注册工具名报错）：

```yaml
# profiles/virtualism/cordis.patch.yml (Phase 1 基线；Phase 2 在此之上追加编排插件与 toolOrder)
- id: session-persistence-jsonl
  disabled: true

- id: system-prompt
  config:
    includeHarnessIdentity: false
    includeRuntimeContext: false
    personaPrefix: ''
    personaSuffix: ''

# 彻底关闭内置编码预设注册表与四个默认编码预设，阻断 preset 内隔离挂载的 bash/fs/cordis 工具
- id: agent-preset-registry
  disabled: true
- id: preset-standard
  disabled: true
- id: preset-ptc
  disabled: true
- id: preset-minimal
  disabled: true
- id: preset-cordis
  disabled: true

# 显式禁用所有宿主机命令执行、文件系统读写、编程辅助工具与动态脚本评估器
# 注意：保留 working-directory 元数据服务（dsh-subagent 硬依赖该注入项，且 includeRuntimeContext: false 已屏蔽其提示词输出）
- id: tool-fs
  disabled: true
- id: tool-fs-search
  disabled: true
- id: tool-bash
  disabled: true
- id: tool-pwsh
  disabled: true
- id: tool-jobs
  disabled: true
- id: tool-skill
  disabled: true
- id: skill-filesystem
  disabled: true
- id: skill-office
  disabled: true
- id: office-kit
  disabled: true
- id: tool-todo
  disabled: true
- id: tool-goal
  disabled: true
- id: command-goal
  disabled: true
- id: plan-mode
  disabled: true
- id: agent-instructions
  disabled: true
- id: harness-dev-context
  disabled: true
- id: tool-workflow
  disabled: true
- id: workflow-ptc
  disabled: true
- id: tool-web
  disabled: true
- id: tool-subagent
  disabled: true
- id: tool-subagent-fork
  disabled: true
- id: tool-subagent-control
  disabled: true
- id: tool-agent-team
  disabled: true
- id: tool-session-control
  disabled: true
- id: tool-plugin-manager
  disabled: true
- id: cordis-host-runner
  disabled: true
- id: cordis-client-runner
  disabled: true
- id: terminal-controller
  disabled: true
- id: workspace-files
  disabled: true
- id: workspace-changes
  disabled: true
- id: deliverable-file-references
  disabled: true
- id: open-in-app
  disabled: true

# 卸载 dsh-web-app 默认编程向 UI 壳层与侧栏（保留 client-hmr, modules, connection, authentication-token,
# file-upload, api-remotes, ui-settings [无头 configForms 服务，ui-theme 与 locale 硬依赖该项],
# ui-theme, locale, shortcuts, ui-responsive, ui-react, ui-slots, ui-primitives, ui-dockkit,
# ui-renderer, ui-session, ui-session-status, resources 微内核底座）
- id: ui-layout
  disabled: true
- id: ui-context-menu
  disabled: true
- id: remote-connection
  disabled: true
- id: ui-sidebar
  disabled: true
- id: ui-sidebar-right
  disabled: true
- id: ui-sidebar-documentpreview
  disabled: true
- id: ui-sidebar-browser
  disabled: true
- id: ui-sidebar-terminal
  disabled: true
- id: ui-sidebar-files
  disabled: true
- id: ui-chat
  disabled: true
- id: ui-conversation
  disabled: true
- id: ui-workspace
  disabled: true
- id: ui-settings-general
  disabled: true
- id: ui-settings-models
  disabled: true
- id: ui-settings-account
  disabled: true
- id: ui-settings-agent-loop
  disabled: true
- id: ui-settings-session-log
  disabled: true
- id: ui-settings-shell
  disabled: true
- id: ui-settings-subagent
  disabled: true
- id: ui-settings-web-search
  disabled: true
- id: ui-plugin-manager
  disabled: true
- id: ui-connector-account
  disabled: true
- id: ui-account-notifications
  disabled: true
- id: ui-brand-official
  disabled: true
- id: ui-cordis
  disabled: true
- id: ui-deliverables
  disabled: true
- id: ui-directory-picker-browse
  disabled: true
- id: ui-directory-picker-native
  disabled: true
- id: ui-file-actions
  disabled: true
- id: ui-file-drag
  disabled: true
- id: ui-open-in-app
  disabled: true
- id: ui-workflow-run
  disabled: true
- id: ui-input-trigger
  disabled: true
- id: ui-commands
  disabled: true
- id: ui-skill
  disabled: true
- id: ui-agent-team
  disabled: true
- id: ui-subagent
  disabled: true
- id: ui-reference
  disabled: true
- id: ui-secret-mask
  disabled: true
- id: ui-jobs
  disabled: true
- id: ui-schedule
  disabled: true
- id: ui-session-panel
  disabled: true
- id: ui-goal
  disabled: true
- id: ui-message-feedback
  disabled: true
- id: ui-model-selection
  disabled: true
- id: ui-permission
  disabled: true
- id: ui-agent-preset
  disabled: true
- id: entry-customization
  disabled: true
- id: ui-plan
  disabled: true
- id: ui-user-questions
  disabled: true
- id: ui-trajectory
  disabled: true
- id: ui-approval
  disabled: true
- id: ui-attachment
  disabled: true
- id: ui-tool
  disabled: true
- id: ui-shortcuts
  disabled: true
- id: client-ui-action-cards
  disabled: true
- id: client-ui-creation-recommendations
  disabled: true
- id: client-ui-plugin-recommendations
  disabled: true

- insert:
    - id: session-persistence-sqlite
      name: '@deepseek-ai/dsh-session-persistence-sqlite'
      config:
        root: !!js dshHomePath('sessions')
        compression: zstd

    - id: virtualism-assets
      name: '@virtualism/assets'
```

---

## 2. `@virtualism/shared` 纯领域代数内核与跨包协议契约

严格遵守 `<module>.ts` + `<module>/` 组织规范，严禁内部嵌套 `index.ts`：

```text
packages/shared/
├── package.json
├── tsconfig.json
└── src/
    ├── index.ts                  # 包唯一公开导出面
    ├── ids.ts                    # Branded Newtypes、正则语法与 SessionId 统一重导出
    ├── ids/
    │   └── tests.ts
    ├── manifest.ts               # WorldDef / CharacterDef / ScenarioDef / OverlayPatchDef 与叠加归并算法
    ├── manifest/
    │   ├── schemas.ts            # Zod 严格解析校验器
    │   ├── overlay-merge.ts      # Keyed 数组与状态契约叠加纯函数
    │   └── tests.ts
    ├── a2ui.ts                   # A2UI 协议消息、A2UISurfaceSnapshot 与安全状态折叠纯函数
    ├── a2ui/
    │   ├── schemas.ts
    │   └── tests.ts
    ├── rpc.ts                    # Host <-> Client 共享的 /virtualism RPC 通道请求/响应 Zod 契约表
    ├── state-merge.ts            # 同构递归状态归并引擎、增量组合与 public/secret 规范化裁剪
    ├── state-merge/
    │   ├── clamp.ts
    │   └── tests.ts
    ├── predicate.ts              # 无 eval 受限安全布尔表达式 Pratt 解析求值器
    ├── predicate/
    │   ├── tokenizer.ts
    │   ├── ast.ts
    │   └── tests.ts
    ├── narrative-xml.ts          # 确定性流式 XML 状态机解析器 (<narration> / <speech>)
    └── narrative-xml/
        ├── fsm.ts
        └── tests.ts
```

### 2.1 Branded Newtypes 与精确语法边界（`ids.ts`）

- 直接从 `@deepseek-ai/dsh-session` 重导出 `SessionId`（绝不在业务层退化为裸 `string`）。
- 精确校验正则与规范化规则：
  - `SLUG_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/`：适用于 `WorldId`、`CharacterId`、`ScenarioId`、`OverlayId`、`ThemeId`（输入先 `.trim()`，不匹配抛出 `DomainError('INVALID_<KIND>_ID', ...)`）。
  - `CAS_SHA256_PATTERN = /^[0-9a-f]{64}$/`：适用于 `CasSha256`（输入先 `.trim().toLowerCase()`）；`CasAssetUri = "cas://sha256/${CasSha256}"`（由 `parseCasAssetUri(raw)` 严格校验前缀与 64 位小写十六进制摘要）。

```ts
export type { SessionId } from '@deepseek-ai/dsh-session';

declare const WorldIdBrand: unique symbol;
declare const CharacterIdBrand: unique symbol;
declare const ScenarioIdBrand: unique symbol;
declare const OverlayIdBrand: unique symbol;
declare const ThemeIdBrand: unique symbol;
declare const CasSha256Brand: unique symbol;

export type WorldId = string & { readonly [WorldIdBrand]: true };
export type CharacterId = string & { readonly [CharacterIdBrand]: true };
export type ScenarioId = string & { readonly [ScenarioIdBrand]: true };
export type OverlayId = string & { readonly [OverlayIdBrand]: true };
export type ThemeId = string & { readonly [ThemeIdBrand]: true };
export type CasSha256 = string & { readonly [CasSha256Brand]: true };
export type CasAssetUri = `cas://sha256/${CasSha256}`;

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | readonly JsonValue[] | { readonly [key: string]: JsonValue };
export type JsonObject = { readonly [key: string]: JsonValue };
```

### 2.2 核心资产定义、`OverlayPatchDef` 与确定性叠加语义（`manifest.ts`）

```ts
export interface StateContractDef {
  readonly fields: Readonly<Record<string, StateFieldSchema>>;
  readonly initialState: JsonObject;
}

export type StateFieldSchema =
  | {
      readonly kind: 'number' | 'integer';
      readonly visibility?: 'public' | 'secret';
      readonly min?: number;
      readonly max?: number;
      /** 支持同级字段名（如 "maxHp"）或从状态根出发的点分路径（如 "stats.maxHp"） */
      readonly maxRef?: string;
      readonly description?: string;
    }
  | {
      readonly kind: 'string' | 'boolean';
      readonly visibility?: 'public' | 'secret';
      readonly enumValues?: readonly string[];
      readonly description?: string;
    }
  | {
      /** 序列化为 Record<ItemId, JsonObject> 键值映射字典，天然支持同构递归归并 */
      readonly kind: 'collection';
      readonly visibility?: 'public' | 'secret';
      readonly itemFields: Readonly<Record<string, StateFieldSchema>>;
      readonly description?: string;
    }
  | {
      readonly kind: 'object';
      readonly visibility?: 'public' | 'secret';
      readonly properties: Readonly<Record<string, StateFieldSchema>>;
    };

export interface Tier0BlockDef {
  readonly id: string;
  readonly order: number;
  readonly title?: string;
  readonly content: string;
}

export interface LoreEntryDef {
  readonly id: string;
  readonly order: number;
  readonly content: string;
  readonly trigger: {
    readonly keywords?: readonly string[];
    readonly secondary?: { readonly mode: 'all' | 'none'; readonly keywords: readonly string[] };
    readonly when?: string;
    readonly scanWindowTurns?: number;
    readonly allowRecursion?: boolean;
  };
  readonly lifecycle?: {
    readonly stickyTurns?: number;
    readonly cooldownTurns?: number;
    readonly inclusionGroup?: { readonly group: string; readonly priority: number };
  };
}

export interface RuleBlockDef {
  readonly id: string;
  readonly order: number;
  readonly when: string;
  readonly content: string;
}

export interface WorldDef {
  readonly id: WorldId;
  readonly version: string;
  readonly title: string;
  readonly summary?: string;
  readonly tier0Blocks: readonly Tier0BlockDef[];
  readonly loreEntries: readonly LoreEntryDef[];
  readonly ruleBlocks: readonly RuleBlockDef[];
  readonly stateContract?: StateContractDef;
}

export interface CharacterDef {
  readonly id: CharacterId;
  readonly version: string;
  readonly name: string;
  readonly aliases?: readonly string[];
  readonly persona: {
    readonly coreIdentity: string;
    readonly speechStyle?: string;
    readonly dialogueExamples?: ReadonlyArray<
      ReadonlyArray<{ readonly speaker: string; readonly text: string }>
    >;
  };
  readonly dynamicTraits?: readonly RuleBlockDef[];
  readonly stateExtension?: StateContractDef;
  readonly presentation: {
    /** 包内静态文件允许写相对路径（导入时重写为 CasAssetUri）；运行时内存中一律为 CasAssetUri */
    readonly avatar: CasAssetUri;
    readonly sprites?: Readonly<Record<string, CasAssetUri>>;
    readonly accentHue?: number;
    readonly voice?: { readonly providerId?: string; readonly voiceId?: string };
  };
}

export interface ScenarioOpeningDef {
  readonly id: string;
  readonly title: string;
  readonly segments: readonly NarrativeSegment[];
  readonly stateOverrides?: JsonObject;
}

export interface ScenarioDef {
  readonly id: ScenarioId;
  readonly version: string;
  readonly title: string;
  readonly mode: 'dm' | 'multi-agent';
  readonly worldId?: WorldId;
  readonly characterIds: readonly CharacterId[];
  readonly playerPersona?: { readonly name: string; readonly description?: string };
  readonly openings: readonly ScenarioOpeningDef[];
  readonly options?: {
    readonly tailPlacement?: 'after-user';
    readonly enableGenerativeA2UI?: boolean;
    readonly maxActorsPerPlayerTurn?: number;
  };
}

/** 按稳定 id 对有序积木数组执行无冲突增量插入/覆盖与删除 */
export interface KeyedListPatch<T extends { readonly id: string }> {
  readonly upsert?: readonly T[];
  readonly removeIds?: readonly string[];
}

export interface StateContractPatchDef {
  readonly fieldsPatch?: Readonly<Record<string, StateFieldSchema | null>>;
  readonly initialStateMerge?: JsonObject;
}

export type OverlayTargetPatch =
  | {
      readonly targetKind: 'world';
      readonly targetId: WorldId;
      readonly title?: string;
      readonly summary?: string;
      readonly tier0Blocks?: KeyedListPatch<Tier0BlockDef>;
      readonly loreEntries?: KeyedListPatch<LoreEntryDef>;
      readonly ruleBlocks?: KeyedListPatch<RuleBlockDef>;
      readonly stateContract?: StateContractPatchDef;
    }
  | {
      readonly targetKind: 'character';
      readonly targetId: CharacterId;
      readonly name?: string;
      readonly personaPatch?: Partial<CharacterDef['persona']>;
      readonly dynamicTraits?: KeyedListPatch<RuleBlockDef>;
      readonly stateExtension?: StateContractPatchDef;
      readonly presentationPatch?: Partial<CharacterDef['presentation']>;
    }
  | {
      readonly targetKind: 'scenario';
      readonly targetId: ScenarioId;
      readonly title?: string;
      readonly characterIds?: readonly CharacterId[];
      readonly playerPersona?: ScenarioDef['playerPersona'];
      readonly openings?: KeyedListPatch<ScenarioOpeningDef>;
      readonly optionsPatch?: ScenarioDef['options'];
    };

/** 本地私设叠加层与第三方无冲突 DLC 补丁统一模型 */
export interface OverlayPatchDef {
  readonly id: OverlayId;
  readonly version: string;
  readonly title: string;
  /** 多叠加层同时激活时严格按 (priority ASC, id ASC) 确定性顺序依次折叠 */
  readonly priority: number;
  readonly patches: readonly OverlayTargetPatch[];
}
```

- **`KeyedListPatch<T>` 合并规则**：先按 `removeIds` 从基础列表过滤对应 `id`，再将 `upsert` 中同 `id` 项原位替换、新 `id` 项追加，最后对携带 `order: number` 的积木统一按 `(order ASC, id ASC)` 稳定排序。
- **`StateContractPatchDef` 合并规则**：`fieldsPatch` 中值为 `null` 移除字段契约，非 `null` 覆盖/新增字段契约；`initialStateMerge` 通过 `mergeWorldState(base.initialState, initialStateMerge, nextContract, { allowSecretWrites: true })` 合流。

### 2.3 A2UI 快照与跨阶段共享协议类型（`a2ui.ts`）

将 `A2UISurfaceSnapshot` 与 `A2UIProtocolMessage` 下沉至 `@virtualism/shared`，供 Phase 2 会话投影与 Phase 4 A2UI 渲染器共享同一权威类型：

```ts
export const MAX_ACTIVE_A2UI_SURFACES = 16;
export const MAX_A2UI_COMPONENTS_PER_SURFACE = 128;
export const MAX_A2UI_TREE_DEPTH = 12;

export interface A2UIComponentNode {
  readonly id: string;
  readonly component: string;
  readonly props?: Readonly<Record<string, JsonValue>>;
  readonly children?: readonly string[];
}

export interface A2UISurfaceSnapshot {
  readonly surfaceId: string;
  readonly slot: 'inline' | 'hud' | 'modal';
  readonly anchorTurn?: number;
  readonly rootId?: string;
  readonly components: Readonly<Record<string, A2UIComponentNode>>;
  readonly dataModel: JsonObject;
}
```

- `applyA2UIMessages(currentSurfaces, messages)` 纯函数执行上限检查（`MAX_ACTIVE_A2UI_SURFACES`、`MAX_A2UI_COMPONENTS_PER_SURFACE`）与 `children` 有向无环图（DAG）环检测及最大深度（`MAX_A2UI_TREE_DEPTH`）校验；非法或成环消息保留原 Surface 状态并输出 `reconciledNotes`，绝不导致回合崩溃。

### 2.4 同构递归状态归并精确语义（`state-merge.ts`）

```ts
export interface MergeWorldStateOptions {
  /**
   * 是否允许写入 visibility === 'secret' 的字段。
   * 默认 false：大模型调用 commit_turn_effects 时严禁篡改暗线字段；
   * 开局 stateOverrides 与受信任 resolve_mechanic 处理器显式传入 true。
   */
  readonly allowSecretWrites?: boolean;
}

export interface StateMergeOutcome {
  readonly nextState: JsonObject;
  readonly reconciledNotes: readonly string[];
}

export function mergeWorldState(
  baseState: Readonly<JsonObject>,
  deltaTree: Readonly<JsonObject>,
  contract?: Readonly<StateContractDef>,
  options?: Readonly<MergeWorldStateOptions>,
): StateMergeOutcome;

/** 在不经过中间钳制的前提下组合两个局部增量树（用于结合律代数验证与批处理合并） */
export function composeStateDeltas(
  firstDelta: Readonly<JsonObject>,
  secondDelta: Readonly<JsonObject>,
): JsonObject;

/** 物理剥离所有 visibility: 'secret' 子树，输出无空白、键按字典序排列的 Canonical JSON */
export function projectPublicStateCanonical(
  state: Readonly<JsonObject>,
  contract?: Readonly<StateContractDef>,
): string;
```

**边界与代数规则**：
1. **`$delta` 精确识别与缺失初值**：仅当节点为**唯一自有键是 `"$delta"` 且满足 `typeof v === 'number' && Number.isFinite(v)`** 的普通对象时识别为增量算子。若 `baseState` 对应路径缺失（`undefined`），基准初值视为 `0`（计算 `0 + v`）；若 `baseState` 对应路径已存在但非有限数值，则保留原值并记录 `reconciledNotes`（`type_mismatch:<path>`）。
2. **`integer` 浮点容错**：若契约声明 `kind: 'integer'` 而归并结果为非整数浮点数，使用 `Math.trunc(val)` 截断取整并记录 `reconciledNotes`（`coerced_integer:<path>`），不丢弃更新。
3. **两阶段「先全树归并、后全局钳制（Merge-then-Clamp）」与 `maxRef` 联动**：
   - 阶段 A 递归完成所有键删除（`null`）、数组整体替换（遵循 RFC 7396，数组不做下标合并）、标量覆盖与 `$delta` 原始加减（最大递归深度 `16`，无条件剥离 `__proto__`、`prototype`、`constructor` 键）。
   - 阶段 B 遍历契约对所有数值叶子执行 `[min ?? -Infinity, effectiveMax ?? Infinity]` 钳制。其中 `maxRef` 若不含 `.` 则先在同父对象下查找兄弟字段（如 `hp` 引用同角色对象的 `maxHp`），否则从 `nextState` 根按点分路径解析。因此同一补丁内同时修改 `maxHp` 与 `hp`、或单独下调 `maxHp` 低于当前 `hp` 时，`hp` 均被确定性重钳制至新 `maxHp`。
   - **结合律契约与 `composeStateDeltas(A, B)` 叶子组合规则**：在未触碰上下界饱和区间时 `mergeWorldState(mergeWorldState(S, A).nextState, B).nextState` 与 `mergeWorldState(S, composeStateDeltas(A, B)).nextState` 严格相等。为此 `composeStateDeltas(A, B)` 对同键 `k` 的叶子组合遵循三条精确代数规则：
     - 若 `A[k] === null`（先删除键）且 `B[k]` 为 `{ "$delta": d }`：组合结果为纯数值标量 `d`（因删除后缺省初值为 `0`，`0 + d = d`，绝不能保留为 `{ "$delta": d }` 叠加到原值上）；
     - 若 `typeof A[k] === 'number'`（先覆盖为绝对数值）且 `B[k]` 为 `{ "$delta": d }`：组合结果为纯数值 `A[k] + d`；
     - 若 `A[k]` 为 `{ "$delta": d1 }` 且 `B[k]` 为 `{ "$delta": d2 }`：组合结果为 `{ "$delta": d1 + d2 }`；其余情形按 RFC 7396 递归对象合并或 `B[k]` 覆盖 `A[k]`。
4. **开放契约与暗线写保护**：`contract` 未声明的扩展键默认允许作为 `public` 动态字段写入；当 `options?.allowSecretWrites !== true` 时，任何命中 `visibility: 'secret'`（或位于 `secret` 祖先节点下）的写入均被拦截，保留 `baseState` 原暗线值并写入 `reconciledNotes`（`secret_field_protected:<path>`）。
5. **Canonical JSON 格式**：`projectPublicStateCanonical` 剥离全部 `secret` 叶子与 `secret` 子树（契约中声明为 `public` 的空 `object` / `collection` 容器仍保留为 `{}` 以维持稳定树形），所有对象键按 UTF-16 代码单元升序递归排序后输出**单行紧凑 JSON**（无缩进空白，节省每轮尾帧 Token）。

### 2.5 受限无代码安全布尔谓词完整语法（`predicate.ts`）

- **DoS 与安全上限**：`MAX_EXPR_LENGTH = 1024` 字符、`MAX_AST_DEPTH = 24`、`MAX_AST_NODES = 256`。超限立即返回 `{ ok: false, code: 'LIMIT_EXCEEDED', detail }`。
- **词法与字面量**：根变量仅绑定 `state` 与 `turn`；支持布尔字面量 `true`/`false`、`null`、十进制有限数值、单引号或双引号字符串字面量（支持 `\"`, `\'`, `\\`, `\n` 转义），以及供 `in(val, list)` 使用的一维数组字面量 `[expr, ...]`。
- **运算符优先级表（由低到高）**：
  1. `||`（逻辑或，短路求值，优先级 `10`）
  2. `&&`（逻辑与，短路求值，优先级 `20`）
  3. `==`、`!=`（严格类型安全相等：同类型按值比较；路径缺失产生的 `undefined` 与 `null` 视为相等，但不做 JS `0 == ""` 或 `false == 0` 隐式转换，优先级 `30`）
  4. `<`、`<=`、`>`、`>=`（仅当两侧同为有限 `number` 或同为 `string` 时比较；任一侧缺失或类型不匹配返回 `false`，优先级 `40`）
  5. `+`、`-`（二元加减，仅限有限 `number`，否则返回 `EVAL_TYPE_ERROR`，优先级 `50`）
  6. `!`、`-`（一元逻辑非与数值取反，优先级 `60`）
  7. `.ident`、`[expr]`、`fn(arg1, ...)`（属性访问、动态下标访问与白名单函数调用，优先级 `70`）
- **原型链污染全路径封堵**：无论是点属性 `state.__proto__`、动态下标 `state['constructor']` 还是内置函数 `has(dict, '__proto__')` / `get(dict, 'prototype')`，一旦属性键命中 `FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor'])` 立即中止求值并返回 `{ ok: false, code: 'FORBIDDEN_PROPERTY', detail }`；所有对象读取均通过 `Object.hasOwn(obj, key)` 执行。
- **白名单纯函数**：
  - `has(dict, key)`：`dict` 为非数组对象且 `typeof key === 'string'` 时返回 `Object.hasOwn(dict, key)`，若 `dict` 为 `null`/`undefined` 返回 `false`；
  - `get(dict, key)`：安全返回属性或 `undefined`；
  - `count(collectionOrArray)`：对象返回 `Object.keys(v).length`，数组返回 `v.length`，`null`/`undefined` 返回 `0`；
  - `in(val, arrayOrDict)`：右侧为数组时按严格相等查找元素，右侧为对象且 `typeof val === 'string'` 时等价于 `has(right, val)`。
  - 未知函数名或参数个数不匹配返回 `{ ok: false, code: 'SYNTAX_ERROR', detail }`；顶层结果按非假值（除 `false`, `null`, `undefined`, `0`, `""`, `NaN` 外为 `true`）收敛为 `matched: boolean`。

```ts
export interface PredicateEvalContext {
  readonly state: Readonly<JsonObject>;
  readonly turn: number;
}

export type PredicateErrorCode =
  | 'SYNTAX_ERROR'
  | 'FORBIDDEN_PROPERTY'
  | 'LIMIT_EXCEEDED'
  | 'EVAL_TYPE_ERROR';

export type PredicateResult =
  | { readonly ok: true; readonly matched: boolean }
  | { readonly ok: false; readonly code: PredicateErrorCode; readonly detail: string };

export function evaluateWhen(
  expression: string,
  ctx: Readonly<PredicateEvalContext>,
): PredicateResult;
```

### 2.6 流式结构化 XML 叙事状态机精确边界（`narrative-xml.ts`）

```ts
export type NarrativeSegment =
  | {
      readonly kind: 'narration';
      readonly id: string;
      readonly markdown: string;
      readonly closed: boolean;
    }
  | {
      readonly kind: 'speech';
      readonly id: string;
      readonly characterId: string;
      readonly attributes: Readonly<Record<string, string>>;
      readonly markdown: string;
      readonly closed: boolean;
    };

export interface NarrativeStreamParser {
  push(chunk: string): readonly NarrativeSegment[];
  finish(): readonly NarrativeSegment[];
}
```

**确定性词法状态机规则（保证任意随机字节分块 `1..N` 输出 `deepStrictEqual`）**：
1. **确定性单调段落 ID**：每个解析器实例内部维护从 `0` 递增的整型计数器，生成 `'seg-0'`、`'seg-1'`、`'seg-2'`……绝不使用随机 UUID 或时间戳。
2. **结构标签识别范围**：仅将 `<narration>`（允许带空白或属性，属性忽略）与 `<speech ...>`（支持双引号 `"..."` 与单引号 `'...'` 属性值）识别为顶层结构块标签。
3. **块内字面 `<`、内联 HTML 与自愈闭合**：在已打开的 `<narration>` 或 `<speech>` 内部，除对应的闭合标签（`</narration>` / `</speech>`）以及模型漏写闭合标签时新开启的顶层 `<narration>` / `<speech ...>`（此时自动将前一段标记 `closed: true` 并开启新段）外，一切其他 `<` 字符（如 `a < b`、`<3`、`<em>`、`<br/>` 或未知标签 `<foo>`）均原样保留进当前段的 `markdown` 正文。
4. **顶层标签间空白抑制与无标签回退**：在两个已闭合顶层结构标签之间，纯空白字符（`[\s\r\n]+`）直接丢弃，绝不产出空白 `narration` 气泡；一旦在顶层遇到非空白且非 `<narration`/`<speech` 的裸文本，自动开启一段 `kind: 'narration'` 承接直至遇到下一个顶层 `<narration>` / `<speech>` 或流结束。
5. **属性提取与 XML 实体解码**：`<speech>` 的 `char` 属性经 XML 实体解码与 `.trim()` 后写入 `segment.characterId`（若缺失或为空字符串则回退为 `'unknown'`），且**`char` 键不再重复出现在 `segment.attributes` 中**（其余如 `emotion`、`tone`、`target` 均解码 `&quot;`、`&apos;`、`&lt;`、`&gt;`、`&amp;` 后存入 `attributes`）；段内 `markdown` 正文仅对标准五种 XML 命名实体（`&lt;`, `&gt;`, `&amp;`, `&quot;`, `&apos;`）做流式安全反转义（跨 chunk 截断的 `&...;` 在缓冲至 `;` 或超 8 字节非实体字符后再刷出）。

---

## 3. `@virtualism/assets` 统一 `dsh` 包双轨准入、CAS 与双栖海报编解码

### 3.1 模块目录结构（禁嵌套 `index.ts`）

```text
packages/assets/
├── package.json
├── tsconfig.json
└── src/
    ├── index.ts                  # Cordis 宿主插件入口 (提供 ctx.virtualismDb + ctx.virtualismRpc + ctx.virtualismAssets)
    ├── service.ts                # VirtualismAssetsService 门面
    ├── db.ts                     # VirtualismDbService: 独占持有单一 WAL DatabaseSync 连接与 schema_migrations 注册
    ├── rpc-router.ts             # VirtualismRpcRouter: 独占持有 ctx.connection.rpc.handle('/virtualism', ...) 可逆路由器
    ├── cas.ts                    # SHA-256 内容寻址媒体池 ($DSH_HOME/virtualism/cas/sha256/<aa>/<hash>)
    ├── cas/
    │   └── tests.ts
    ├── classifier.ts             # Typestate 双轨准入状态机 (BundleImportFlow<S>)
    ├── classifier/
    │   ├── zip-guard.ts          # ZIP 炸弹/加密位/路径穿越检查
    │   ├── svg-sanitizer.ts      # 严格无 XXE SVG XSS 清洗器
    │   ├── yaml-loader.ts        # JSON_SCHEMA 安全 YAML 解析与相对媒体路径重写
    │   └── tests.ts
    ├── overlay.ts                # 本地 OverlayPatchDef CRUD 与分层折叠
    ├── polyglot.ts               # PNG + ZIP 双栖海报封装与三级降级解包 (EOCD -> iTXt -> QR 角标)
    ├── polyglot/
    │   ├── png-chunks.ts         # PNG IHDR/iTXt/IEND CRC32 读写
    │   ├── zip-offset.ts         # CD localHeaderOffset + EOCD centralDirectoryOffset 双重偏移修正
    │   ├── qr-badge.ts           # 纯 JS RGBA 视觉二维码角标渲染与 jsqr 解码
    │   └── tests.ts
    └── rpc-handlers.ts           # 向 ctx.virtualismRpc 注册 assets/* & overlays/* 端点，并注册 /api/virtualism/* Fetch 路由
```

- **单一 SQLite 连接与迁移中枢（`ctx.virtualismDb`）**：由 `@virtualism/assets` 的 `db.ts` 独占打开 `$DSH_HOME/virtualism/virtualism.sqlite` 的唯一 `DatabaseSync` 实例（初始化即执行 `PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;` 与 `schema_migrations` 表），暴露 `ctx.virtualismDb.migrate(moduleId, version, sql)` 与事务包装器；下游 `@virtualism/state-mechanics` 与 `@virtualism/compaction-rp` 均通过 `inject: ['virtualismDb']` 复用同一连接，彻底消除多实例并发打开造成的 `SQLITE_BUSY` 与 DDL 竞态。
- **单一专用 RPC 通道中枢（`ctx.virtualismRpc`）**：由于 `@deepseek-ai/dsh-api-gateway` 已独占 `/api` 的唯一 `intercept` 槽位，`rpc-router.ts` 通过 `ctx.connection.rpc.handle('/virtualism', ...)` 注册独立已鉴权通道 `/virtualism`，暴露 `ctx.virtualismRpc.register(endpoint, reqSchema, resSchema, handler): () => void`，供各宿主插件通过 `ctx.effect` 可逆挂载各自领域端点。

### 3.2 `package.json` 扩展清单与快轨安全门禁（`classifier.ts`）

统一在标准 `package.json` 顶层 `"virtualism"` 字段承载声明式资产索引：

```ts
export interface VirtualismPackageExt {
  readonly schemaVersion: 1;
  readonly worlds?: readonly string[];
  readonly characters?: readonly string[];
  readonly scenarios?: readonly string[];
  readonly overlays?: readonly string[];
  /** 纯数据内容包之间的依赖声明（区别于包含可执行代码的 npm dependencies） */
  readonly contentDependencies?: Readonly<Record<string, string>>;
  readonly sourceUrl?: string;
}
```

**`BundleImportFlow<RawArchivePhase>.classify()` 快轨准入与安全防线**：
1. **代码特征分流（`fast-data` vs `requires-code-trust`）**：
   - 若 `package.json` 存在 `main`、`module`、`browser`、`bin`、`scripts`、`exports`、`imports`、`dsh.client`、`dsh.bundle` 中的任一字段，或声明了非空的 `dependencies` / `optionalDependencies`，或归档内含 `.js`/`.mjs`/`.cjs`/`.ts`/`.wasm` 文件：一律转入 `requires-code-trust`（前端弹窗展示 `codeEntries` 与 `externalCodeDeps`，用户显式批准后方委托 `dsh-plugin-manager` 全轨安装）。
   - 纯数据包之间的设定引用统一写在 `virtualism.contentDependencies`，绝不触发 `pnpm` 脚本执行。
2. **ZIP 炸弹与归档边界防线（`zip-guard.ts`）**：
   - 压缩流上限 `64 MiB`、解压后总字节上限 `128 MiB`、单文件解压上限 `32 MiB`、总条目数上限 `512`；对解压后大于 `64 KiB` 的条目强制校验膨胀比 `<= 100:1`；
   - 拒绝加密条目（General Purpose Bit Flag 第 0 位为 `1`）、拒绝 ZIP64 超大归档、拒绝符号链接、绝对路径、包含 `..` 或反斜杠的路径段，以及白名单（`.json`, `.yaml`, `.yml`, `.md`, `.webp`, `.png`, `.jpg`, `.jpeg`, `.avif`, `.svg`, `.ogg`, `.mp3`, `.wav`）之外的文件扩展名。
3. **YAML 与 SVG 深度消毒**：
   - YAML 仅允许 JSON 兼容标量/映射/序列（禁止 `!!js` 等任何自定义 Tag 与锚点指数级别名膨胀 Billion Laughs）；
   - SVG 清洗器首先拒绝含 `<!DOCTYPE` 或 `<!ENTITY` 的 XML（防 XXE），随后递归剥离 `<script>`、`<foreignObject>`、`<iframe>`、`<object>`、`<embed>`、外部 `<use>`、指向 `href`/`xlink:href`/`on*` 的 SMIL `<animate*>`/`<set>` 元素、包含 `@import` 或外部 `url()`/`javascript:` 的 `<style>` 块、一切 `on*` 事件属性，以及以 `javascript:`、`vbscript:` 或非 `data:image/(png|jpeg|webp|gif);base64,` 开头的链接属性。
4. **相对媒体路径与 CAS 双向重写**：
   - 导入快轨包时，将 `CharacterDef.presentation` 内的包内相对路径（如 `./sprites/smile.webp`）读取字节计算 SHA-256，原子落盘至 `$DSH_HOME/virtualism/cas/sha256/<前2位>/<64位hex>`，并在存入 `$DSH_HOME/virtualism/virtualism.sqlite` `asset_packages` 表前统一重写为 `cas://sha256/<64位hex>`；
   - 导出 `.vtavern` 或双栖海报时，自动从本地 CAS 池收集被引用的媒体字节打包进 `assets/<sha256>.<ext>`，实现离线自包含闭环。

### 3.3 双栖海报卡（`PNG + ZIP` Polyglot）双重偏移修正与纯 JS 角标

- **封装写入（`encodePolyglotPoster`）**：
  1. 在基础海报 PNG 右下角安全边距内通过纯 JS 像素混合（`pngjs` / 纯 `zlib` PNG 编解码 + `qrcode` 矩阵生成，零原生 Canvas 依赖，Node 与浏览器环境一致运行）可选绘制半透明 `sourceUrl` 二维码角标；
  2. 在 `IEND` 块之前注入 UTF-8 `iTXt` 块（Keyword: `virtualism.ref`，内容为 `JSON.stringify({ schemaVersion: 1, sourceUrl, sha256 })`）并重算块 CRC32；
  3. 闭合 `IEND` 后记 PNG 总字节长度为 `P = pngBytes.byteLength`，追加标准 ZIP 字节流，并在追加副本上**同时修正两处 32 位无符号小端偏移量**：
     - 遍历 Central Directory 每一条 File Header（签名 `0x02014b50`），将其 `+42` 字节处的 **`localHeaderOffset`** 加上 `P`；
     - 将尾部 End of Central Directory（EOCD，签名 `0x06054b50`）`+16` 字节处的 **`centralDirectoryOffset`** 同样加上 `P`。
  4. 由此产出的 `.png` 文件既能被任何图片查看器正常渲染，又能被标准 `unzip` 及本引擎的随机访问 ZIP 读取器按修正后 EOCD 直接定位 Central Directory 与全部 Local File Headers。
- **三级降级解包链（`decodePolyglotOrFallback`）**：
  1. **Level 1（无损原图直解）**：从文件尾部向前扫描定位合法 `EOCD`（校验 `centralDirectoryOffset + centralDirectorySize <= totalLength` 及首条 CD 签名 `0x02014b50`），命中则直接无网解包完整多立绘与世界书资产；
  2. **Level 2（社交平台剥离尾部后的 PNG 元数据回退）**：若无合法 ZIP 尾部但文件头为 PNG 签名，解析 `virtualism.ref` `iTXt` 块返回 `{ kind: 'remote-fallback-needed', sourceUrl, expectedSha256 }`；
  3. **Level 3（有损转码 JPEG/WebP 后的视觉角标回退）**：若图片已被社交平台重编码为 JPEG/WebP（或在 Node 单测传入 RGBA 像素帧），调用纯 JS `jsqr` 扫描右下角区域解码出 `sourceUrl`，返回 `{ kind: 'remote-fallback-needed', sourceUrl }` 交由前端确认拉取。
