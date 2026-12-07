# Phase 2 落地规划：三泳道编排、同构状态归并与会话分支闭环

本规划对应 [里程碑路线图](../roadmap/milestones.md) 的 Phase 2，在 Phase 1 工程与领域代数基线之上，严格对齐 `@deepseek-ai/dsh@0.2.3-alpha.4` 的 V4 会话格式、插件记录与进程内分叉契约，落地 `@virtualism/prompt-composer`、`@virtualism/state-mechanics`、分支拓扑数据库及完整宿主 RPC/HTTP 接口。

---

## 1. Phase 2 宿主 Profile 增量装配与包目录结构

### 1.1 `profiles/virtualism/cordis.patch.yml` Phase 2 增量变更

在 [Phase 1 基础 Profile](./phase-1-foundation.md#14-phase-1-基础宿主-profileprofilesvirtualism) 之上，Phase 2 为 `system-prompt` 锁定静态双元工具字典顺序，并在 `insert` 段挂载两个核心编排包：

```yaml
- id: system-prompt
  config:
    includeHarnessIdentity: false
    includeRuntimeContext: false
    personaPrefix: ''
    personaSuffix: ''
    toolOrder:
      - commit_turn_effects
      - resolve_mechanic
      - '<unlisted-tools>'

# 在 Phase 1 的 insert 列表中追加：
#   - id: virtualism-prompt-composer
#     name: '@virtualism/prompt-composer'
#   - id: virtualism-state-mechanics
#     name: '@virtualism/state-mechanics'
```

### 1.2 `@virtualism/prompt-composer` 与 `@virtualism/state-mechanics` 目录结构

严格遵循 `<module>.ts` + `<module>/` 规范（无任何内部嵌套 `index.ts`）：

```text
packages/prompt-composer/
├── package.json
├── tsconfig.json
└── src/
    ├── index.ts                  # Cordis 插件入口 (注册 projections, agent/created, agent/request)
    ├── projections.ts            # virtualismScenario / virtualismLore / virtualismTailTracker 投影
    ├── tier0-compiler.ts         # 静态宏扫描门禁与确定性 Tier 0 XML 组装器
    ├── tier0-compiler/
    │   └── tests.ts
    ├── lore-engine.ts            # NFKC Aho-Corasick 词法自动机 + Pratt 谓词 + Sticky/Cooldown 调度
    ├── lore-engine/
    │   ├── aho-corasick.ts
    │   └── tests.ts
    ├── tail-elision.ts           # V4 步骤内空 system-prompt 表层替换消隐与动态尾帧组装
    └── tail-elision/
        └── tests.ts

packages/state-mechanics/
├── package.json
├── tsconfig.json
└── src/
    ├── index.ts                  # Cordis 插件入口 (注册投影、双元工具、分支与会话 RPC)
    ├── projection.ts             # virtualismWorldState 投影与 public/secret 客户端视图裁剪
    ├── mechanics.ts              # VirtualismMechanicsRegistry 服务与可逆注册表
    ├── mechanics/
    │   ├── dice-check.ts         # HMAC-SHA256(session.id, turn:step:callIndex) 可重放检定
    │   ├── reveal-secret.ts      # 受控暗线条件核验与按需披露
    │   └── tests.ts
    ├── tools.ts                  # commit_turn_effects (Yield/Continuation) 与 resolve_mechanic (Loop)
    ├── tools/
    │   └── tests.ts
    ├── branches.ts               # ctx.virtualismDb branch_nodes DAG 与 observeSession().data.fork() 编排
    ├── branches/
    │   └── tests.ts
    └── rpc-handlers.ts           # 向 ctx.virtualismRpc (/virtualism 通道) 可逆注册 sessions/* 与 branches/* 端点
```

---

## 2. V4 兼容插件持久化记录（`appendPluginRecord`）与 `SessionProjection`

### 2.1 `PluginRecordMap` 与 `MessageSourceMap` 类型声明合并

`@deepseek-ai/dsh@0.2.3-alpha.4` 的 V4 SQLite 恢复校验器（`restoreReleasedV4Artifact`）要求一切非内置会话事件必须携带 `ignorable: true`，而 `Session.append()` 不写入该标志；因此所有 Virtualism 领域持久化记录**必须且只能通过 `@deepseek-ai/dsh-session-store` 导出的 `appendPluginRecord(session, type, data)` 写入、通过 `pluginRecordOf(event)` 读取**。同时向 `@deepseek-ai/dsh-llm` 的 `MessageSourceMap` 合并动态尾帧消息来源标识（注意每个映射值必须包含与键同名的字面量 `readonly kind` 字段）：

```ts
import type {
  A2UISurfaceSnapshot,
  CharacterDef,
  CharacterId,
  JsonObject,
  NarrativeSegment,
  ScenarioId,
  SessionId,
  StateContractDef,
  WorldDef,
} from '@virtualism/shared';

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'virtualism:ephemeral-tail': {
      readonly kind: 'virtualism:ephemeral-tail';
      readonly turn: number;
    };
  }
}

declare module '@deepseek-ai/dsh-session/types' {
  interface PluginRecordMap {
    'plugin:virtualism/scenario-lock': ScenarioLockPayload;
    'plugin:virtualism/lore-tick': LoreTickPayload;
    'plugin:virtualism/turn-effects': TurnEffectsPayload;
    'plugin:virtualism/local-action': LocalActionPayload;
  }
}

export interface ScenarioLockPayload {
  readonly schemaVersion: 1;
  readonly scenarioId: ScenarioId;
  readonly compiledTier0: string;
  readonly worldSnapshot?: WorldDef;
  readonly characterSnapshots: Readonly<Record<CharacterId, CharacterDef>>;
  readonly mergedStateContract?: StateContractDef;
  readonly initialWorldState: JsonObject;
  /**
   * V4 规范严禁在 turn/start { turn: 1 } 之前裸写 assistant/message；
   * 开局问候语直接固化于此（同时编入 compiledTier0 末尾 <opening_scene>），前端作为 Turn 0 渲染。
   */
  readonly selectedOpening?: {
    readonly id: string;
    readonly title: string;
    readonly segments: readonly NarrativeSegment[];
  };
  /** Phase 4 multi-agent 模式下，角色子会话指向所属主控群聊房间 SessionId 以共享权威公开状态 */
  readonly roomParentSessionId?: SessionId;
  readonly mode: 'dm' | 'multi-agent';
  readonly tailPlacement: 'after-user';
}

export interface StickyEntryTimer {
  readonly remainingSticky: number;
  readonly cooldownUntilTurn: number;
}

export interface LoreTickPayload {
  readonly turn: number;
  readonly activeLoreIds: readonly string[];
  readonly activeRuleIds: readonly string[];
  readonly stickyTimers: Readonly<Record<string, StickyEntryTimer>>;
}

export interface TurnEffectsPayload {
  readonly turn: number;
  readonly step: number;
  readonly callId?: string;
  readonly deltaApplied?: JsonObject;
  readonly reconciledNotes?: readonly string[];
  /** 变更后的完整权威状态树（含 public 与 secret），支持投影检查点 O(1) 恢复 */
  readonly worldState: JsonObject;
  /** 变更后的完整活跃 A2UI Surface 字典 */
  readonly a2uiSurfaces: Readonly<Record<string, A2UISurfaceSnapshot>>;
  /** 标记本轮已消费清空之前的本地交互摘要队列 */
  readonly pendingSummaries: readonly string[];
}

export interface LocalActionPayload {
  readonly actionId: string;
  readonly summaryForNextTurn: string;
  readonly worldState: JsonObject;
  readonly a2uiSurfaces: Readonly<Record<string, A2UISurfaceSnapshot>>;
  readonly pendingSummaries: readonly string[];
}
```

### 2.2 纯同步投影与 `Object.is` 引用不变铁律

通过 `const handle = await ctx.sessionProjections.register(...)` 注册四个 `SessionProjection`（`virtualismScenario`、`virtualismLore`、`virtualismTailTracker`、`virtualismWorldState`），并由各自宿主服务持有返回的强类型 `ProjectionHandle<S>`（读取快照统一调用 **`handle.stateOf(session)`**，注意 `ctx.sessionProjections` 无 `.read()` 方法）：
- 每个 `apply(state, event)` 均为 100% 纯同步折叠函数，当事件无关本域时**原样返回 `state` 引用**（保证 `Object.is(prev, next) === true`）。
- `virtualismWorldState`：
  - 收到 `plugin:virtualism/scenario-lock` 时初始化 `worldState = payload.initialWorldState`；
  - 收到 `plugin:virtualism/local-action` 或 `plugin:virtualism/turn-effects` 时直接采用载荷内的全量快照（同时刷新 `pendingSummaries`）；
  - **纯文本自然结束回合清空 `pendingSummaries`**：收到 `event.type === 'turn/end'` 且 `event.data.reason.kind === 'completed'` 时，若 `state.pendingSummaries.length === 0` 原样返回 `state`（保持 `Object.is` 引用不变），否则返回 `{ ...state, pendingSummaries: [] }`；若 `reason.kind` 为 `'aborted'` / `'error'` / `'blocked'` 则保留 `pendingSummaries` 供下一轮重投。
- `virtualismTailTracker`：同步折叠 `step/start` / `step/end` 维护当前打开步骤 `{ openTurn: number | null; openStep: number | null }`，并折叠携带 `source.kind === 'virtualism:ephemeral-tail'` 的 `user/message` 及执行 `surfaceOp.op === 'replace'` 的 `system/message`，实时维护 `activeTails: ReadonlyArray<{ readonly seq: SessionSeq; readonly turn: number }>`（供 `ToolRunContext` 内部无需依赖不存在的 `exec.turn`/`exec.step` 即可精确获取当前打开步骤与待消隐序号）。
- 客户端 `wire.view(state)` 默认通过 `projectPublicStateView(state.worldState, state.contract)` 剥离 `visibility: 'secret'` 字段，并在公开字段未发生实际变化时复用上一次视图对象引用。

---

## 3. `@virtualism/prompt-composer` 三泳道编译、世界书引擎与 V4 步骤内尾帧消隐

### 3.1 Tier 0 确定性模板、防炸档固化与 `agent/created` 自动恢复挂载

1. **静态宏门禁与确定性 Tier 0 XML 组装顺序**：
   - 合并基础资产与按 `(priority ASC, id ASC)` 排序的 `OverlayPatchDef` 后，扫描所有进入 Tier 0 的文本块；凡匹配 `/\{\{\s*(time|date|random|dice|roll|state\b)[^}]*\}\}/i` 立即拒绝创建并返回违规积木 `id`。
   - Tier 0 严格按以下固定章节顺序拼接（缺省章节整段省略，无随机空白或时间戳）：
     1. `<narrative_protocol>`：声明 `<narration>` 与 `<speech char="..." emotion="...">` 输出语法及 `commit_turn_effects` / `resolve_mechanic` 调用纪律；
     2. `<world_axioms>`：`WorldDef.tier0Blocks` 按 `(order ASC, id ASC)` 排序输出；
     3. `<characters>`：按 `ScenarioDef.characterIds` 声明顺序依次输出各角色 `coreIdentity`、`speechStyle` 与 `dialogueExamples`；
     4. `<a2ui_catalog>`：仅当 `ScenarioDef.options?.enableGenerativeA2UI === true` 时附加受控组件声明；
     5. `<player_persona>`：存在玩家人设时附加；
     6. `<opening_scene>`：存在 `selectedOpening` 时将其 `segments` 序列化为规范 `<narration>` / `<speech>` 示例，作为第一轮续写的无缝上文锚点。
2. **创建首帧固化与冷恢复自动挂载（`order: 0` + `text` 字段）**：
   - 新建会话（或 Phase 4 预绑定角色子会话）时，在启动首轮对话前调用 `appendPluginRecord(session, 'plugin:virtualism/scenario-lock', lockPayload)` 将编译结果永久写入该会话 SQLite 第 `0` 号记录。
   - 在宿主全局监听 `ctx.on('agent/created', ({ agent }) => ...)`（注意载荷解构为 `{ agent, source, signal }`；同时覆盖 `ctx.agents.create`、`ctx.agents.createFromData` 以及浏览器重连触发的 `ctx.agents.resume`），向 `agent.ctx.systemPrompt` 注册唯一完整前缀节（字段名为 **`text`**，必须显式指定 `order: 0`）：

```ts
ctx.on('agent/created', ({ agent }) => {
  // 若该 childSessionId 在 Phase 4 子智能体预绑定表中存在待写入 lockPayload，先于首步装配写入 seq 0
  consumePendingChildScenarioLockIfPresent(agent.session);

  agent.ctx.systemPrompt.section({
    name: 'virtualism:tier0',
    order: 0,
    complete: true,
    interpolate: false,
    text: () => scenarioProjectionHandle.stateOf(agent.session)?.compiledTier0 ?? '',
  });
});
```

### 3.2 世界书触发、驻留生命周期与 Tier 2 XML 精确规格（`lore-engine.ts`）

1. **多语言词法匹配与扫描窗口**：
   - 所有关键词与待扫描文本统一经 `text.normalize('NFKC').toLowerCase()` 归一化后送入预编译 Aho-Corasick 自动机做子串匹配（无需依赖空格分词，天然同时兼容英文词组与中文/日文连续子串）。
   - 默认 `scanWindowTurns = 2`（即扫描本轮玩家输入 `U_t` + 最近 `scanWindowTurns - 1` 轮已提交的玩家与助手可见正文；若 `turn === 1` 且存在 `selectedOpening`，亦将其文本纳入首轮扫描窗口）。
2. **`keywords`、`secondary` 与 `when` 组合逻辑**：
   - 若词条同时声明非空 `keywords` 与 `when`：采用**逻辑与（`AND`）**——词法命中（且满足 `secondary` 的 `'all'` 全命中或 `'none'` 全未命中过滤）**并且** `evaluateWhen(when, { state: fullWorldState, turn })` 为 `true` 时激活；
   - 若仅声明 `keywords`：词法（含 `secondary`）命中即激活；
   - 若未声明 `keywords` 仅声明 `when`：纯状态条件触发词条，`evaluateWhen` 为 `true` 即激活。
3. **受限递归激活（`allowRecursion`）**：
   - 最大递归深度 `MAX_LORE_RECURSION_DEPTH = 2`：第 `0` 轮扫描对话窗口得出初始命中集 `S_0`；第 `d`（`1 <= d <= 2`）轮仅将上一轮新激活词条的 `content` 拼接后扫描尚未激活且显式标记 `trigger.allowRecursion === true` 的候选词条。
4. **Sticky 驻留、Cooldown 冷却与互斥组优先级**：
   - 若词条在第 `t` 轮处于冷却期内（`t < timer.cooldownUntilTurn`），跳过常规触发；
   - 若词条在第 `t` 轮被新鲜触发：当轮激活；若配置 `stickyTurns = K`（`K > 0`），写入 `remainingSticky = K`，使其在后续未重复命中的 `t + 1 .. t + K` 轮持续保持激活并逐轮递减 `remainingSticky`（驻留期间若再次被关键词新鲜命中，刷新 `remainingSticky = K`）；当驻留自然归零的下一轮，若配置了 `cooldownTurns = C`（`C > 0`），设置 `cooldownUntilTurn = currentTurn + C`；
   - 同属一个 `lifecycle.inclusionGroup.group` 的已激活词条，取 **`priority` 数值最大者**唯一胜出（平局按 `order ASC`，再按 `id ASC` 决胜）。
5. **规范化 Tier 2 `<ephemeral_context>` 结构与单步注入纪律**：
   - 动态尾帧**仅在每轮 `step === 1` 时计算并追加一次**（同时写入 `plugin:virtualism/lore-tick` 记录）；同轮 `resolve_mechanic` 引发的 `step >= 2` 二次请求直接复用 `step === 1` 已在表层末尾的尾帧，绝不重复追加。
   - `pendingSummaries` 在 `step === 1` 注入 `<pending_ui_actions>`，但**仅在本轮成功闭合或执行 `commit_turn_effects` 时才清空**——若玩家中途 `cancel()` 当前轮次，未消费的本地交互摘要在下一轮自动保留重投。
   - 多厂商显式缓存断点（Anthropic `cache_control` / DeepSeek 64-token 自动前缀块）由底座 `dsh-llm` 与 `dsh-llm-pi-ai` 适配器在协议层原生处理；Virtualism 通过保持节点 `0` 与历史消息字节绝对不变自动获得最高缓存复用。

```xml
<ephemeral_context turn="3">
  <triggered_lore>
    <entry id="rusty-key-lore">...</entry>
  </triggered_lore>
  <active_rules>
    <rule id="low-sanity-hallucination">...</rule>
  </active_rules>
  <pending_ui_actions>
    <action id="equip-lantern">Player equipped Brass Lantern from inventory panel.</action>
  </pending_ui_actions>
  <current_state>{"actors":{"elena":{"affection":42,"hp":18,"maxHp":20}}}</current_state>
</ephemeral_context>
```

### 3.3 严守 V4 生命周期的双 Waterfall 尾帧注入与步骤内双重消隐（`tail-elision.ts`）

**关键底座约束（已对齐 `dsh-agent-loop@0.2.3-alpha.4` 源码执行序）**：
1. `dsh-agent-loop` 单步推理的真实写入顺序为：`agent/pre-step` waterfall（产出 `decision.messages`）$\rightarrow$ `step/start` $\rightarrow$ `agent/request` waterfall $\rightarrow$ `assembly.systemUpdates()`（首轮写入表层第 `0` 号受保护 `system/message`）$\rightarrow$ 依次写入 `decision.messages`（本轮玩家 `user/message`）$\rightarrow$ `deriveMessages()`。
   - 因此**本轮新动态尾帧绝不能在 `agent/request` 内直接 `session.append`**（否则第 1 轮会抢在 `system/message` 之前占据表层头节点导致 V4 报错，第 2+ 轮会排在玩家消息之前）；**本轮动态尾帧必须在 `agent.ctx.on('agent/pre-step', ...)`（`step === 1`）中追加到 `downstream.messages` 末尾**，由 `dsh-agent-loop` 结构性保证 `System(0) -> Player User(t) -> EphemeralTail(t)` 顺序绝对成立！
   - 而**历史残留尾帧的表层替换消隐**（追加空 `system/message`）属于 `STEP_EVENT_TYPES`，则**必须在 `step/start` 之后**（即 `commit_turn_effects.execute()` 内或下一轮 `agent.ctx.on('agent/request', ...)` 内）执行。
2. `createSystemMessage('')` 缺失 `source.sections` 数组，会触发 `dsh-system-prompt` 将 `needsRebuild` 置为 `true` 并在下轮重写第 0 号系统节点；**必须使用 `createMessage({ role: 'system', content: [], source: { kind: 'system-prompt', sections: [] } })`**，该消息既在 `session.deriveEventMessage()` 中返回 `null`（从模型可见上下文彻底消失），又命中 `dsh-system-prompt/src/projection.ts` 的无操作分支（`!source.reset && source.sections.length === 0 => return state`），保证 Tier 0 零重建。
3. 严禁调用已废弃的 `session.eventAt()`，统一由 `virtualismTailTracker` 投影实时维护强类型 `SessionSeq` 列表 `activeTails: ReadonlyArray<{ readonly seq: SessionSeq; readonly turn: number }>` 以及 `{ openTurn, openStep }`。

```ts
import { createMessage } from '@deepseek-ai/dsh-llm';
import type { SessionSeq } from '@deepseek-ai/dsh-session';
import type { Session } from '@deepseek-ai/dsh-session-store';

export function elideTrackedEphemeralTailsInOpenStep(
  session: Session,
  activeTails: ReadonlyArray<{ readonly seq: SessionSeq; readonly turn: number }>,
  options: Readonly<{ beforeTurnExclusive: number; openTurn: number; openStep: number }>,
): void {
  for (const tail of activeTails) {
    if (tail.turn >= options.beforeTurnExclusive) continue;
    session.append(
      'system/message',
      {
        turn: options.openTurn,
        step: options.openStep,
        message: createMessage({
          role: 'system',
          content: [],
          source: { kind: 'system-prompt', sections: [] },
        }),
      },
      {
        surfaceOp: { op: 'replace', startSeq: tail.seq, endSeq: tail.seq },
        sourceEventSeqs: [tail.seq],
      },
    );
  }
}
```

**在 `agent/created` 中挂载于 `agent.ctx` 的钩子分工**：
- **尾帧注入（`agent.ctx.on('agent/pre-step', async ({ turn, step, signal }, next) => ...)`）**：先执行 `const downstream = await next()`；若 `step !== 1 || downstream.kind !== 'enter'` 直接原样返回 `downstream`；否则基于 `downstream.messages` 与当前状态投影编译本轮 `<ephemeral_context>`，写入 `plugin:virtualism/lore-tick`，并返回 `{ ...downstream, messages: [...downstream.messages, ephemeralTailMessage] }`。
- **消隐守卫 1（Yield 提交当步即时消隐）**：在 `commit_turn_effects.execute()` 即将调用 `exec.concludeTurn()` 闭合本轮前，从 `tailTrackerHandle.stateOf(exec.agent.session)` 读取 `{ activeTails, openTurn, openStep }`（均非空），调用 `elideTrackedEphemeralTailsInOpenStep(exec.agent.session, activeTails, { beforeTurnExclusive: openTurn + 1, openTurn, openStep })` 当场抹除本轮尾帧。
- **消隐守卫 2（下轮 `step === 1` 请求前自愈守卫，`agent.ctx.on('agent/request', async ({ turn, step }, next) => ...)`）**：当 `step === 1` 时（此时 `step/start` 已写入；第 1 轮 `activeTails` 为空自动无操作；第 2+ 轮若上轮因纯文本自然结束、中途 `cancel()` 或从历史点 `fork()` 留有 `tail.turn < turn` 的旧尾帧，在此合法打开步骤内将其全部替换为无增量空系统节点），随后**必须执行 `return next()`** 放行后续请求组装。

---

## 4. `@virtualism/state-mechanics` 双元工具、独立 SQLite 索引与宿主 RPC/HTTP

### 4.1 `commit_turn_effects` 与多工具协同/补写上限契约（`tools.ts`）

遵循 `@deepseek-ai/dsh-tools` 严格 JSON Schema 校验要求（`type: 'object'` 节点显式声明 `additionalProperties`）：

```ts
export const MAX_EMPTY_PROSE_CONTINUATIONS = 1;

export const commitTurnEffectsTool = defineTool({
  name: 'commit_turn_effects',
  description:
    'Merge partial public state updates or optional A2UI surface messages at the END of your narrative response. Always emit your narrative <narration>/<speech> content first before calling this tool in the same response. Omit this tool if no state or UI changed.',
  parameters: {
    stateMerge: {
      type: 'object',
      additionalProperties: true,
      description:
        'Partial state tree homomorphic to <current_state>: objects and keyed collections merge recursively, `null` deletes a key, and `{"$delta": N}` adds/subtracts numbers with automatic clamping.',
    },
    a2ui: {
      type: 'array',
      description: 'Optional A2UI surface protocol messages when custom dynamic UI is required.',
      items: { type: 'json' },
    },
  },
  output: {
    schema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        ok: { type: 'boolean', required: true },
        notes: { type: 'array', items: { type: 'string' } },
        awaitingNarrative: { type: 'boolean' },
      },
    },
    render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
  },
  async execute(args, exec) {
    exec.signal.throwIfAborted();
    // 1. 读取 virtualismWorldState 与 virtualismScenario 契约，以 { allowSecretWrites: false } 执行 mergeWorldState，
    //    并通过 applyA2UIMessages 折叠可选 a2ui 消息；
    // 2. 调用 appendPluginRecord(session, 'plugin:virtualism/turn-effects', { ..., pendingSummaries: [] }) 持久化新快照；
    // 3. 通过 await session.readEvents(...) 检查当前 step 最新提交的 assistant/message：
    //    - hasSiblingNonCommitTools: 同条消息内是否存在 name !== 'commit_turn_effects' 的 tool-call 块（如与 resolve_mechanic 并行调用）；
    //    - hasVisibleProse: 同条消息 TextBlock（忽略 reasoning 块）拼接去空白后长度是否 > 0；
    // 4. 分支决策：
    //    - 若 hasSiblingNonCommitTools === true：不调用 concludeTurn()，让 resolve_mechanic 结果进入下一步续写；
    //    - 否则若 hasVisibleProse === true 或本轮已触发过补写重试（continuationCount >= MAX_EMPTY_PROSE_CONTINUATIONS）：
    //      执行守卫 1 步骤内尾帧消隐，调用 exec.concludeTurn() 单步终结回合；
    //    - 否则（首次漏写正文）：递增本轮补写计数并返回 { ok: true, awaitingNarrative: true }，唤醒模型补写正文且已归并状态无损保留。
  },
});
```

### 4.2 `resolve_mechanic` 工具契约与内置可重放裁决器（`mechanics.ts`）

```ts
export const resolveMechanicTool = defineTool({
  name: 'resolve_mechanic',
  description:
    'Execute a deterministic rule check, seeded dice roll, secret clue verification, or long-term memory recall BEFORE writing the outcome narrative.',
  parameters: {
    mechanicId: {
      type: 'string',
      required: true,
      description: 'Registered mechanic identifier (e.g. "dice_check", "reveal_secret", "recall_memory").',
    },
    params: {
      type: 'object',
      additionalProperties: true,
      required: true,
      description: 'Mechanic-specific arguments.',
    },
  },
  output: {
    schema: {
      type: 'object',
      additionalProperties: true,
      properties: {
        mechanicId: { type: 'string', required: true },
        ok: { type: 'boolean', required: true },
      },
    },
    render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
  },
  async execute(args, exec) { /* 委托 ctx.virtualismMechanics.invoke(...) */ },
});
```

- **确定性种子与 `callIndex`**：`callIndex` 定义为当前 `step` 的 `assistant/message` 中全部 `tool-call` 内容块里当前调用的 `0-based` 序号。随机数流由 `HMAC-SHA256(key = session.id, data = "${turn}:${step}:${callIndex}:<drawCounter>")` 派生（同一会话重放 100% 一致；分叉重刷产生新 `SessionId` 后自动获得全新独立骰点）。
- **Phase 2 内置两项核心裁决器**（第三方全轨插件可通过 `ctx.virtualismMechanics.register(id, handler)` 动态增补）：
  1. `dice_check`：支持 `{ sides?: number (默认 20, 2..1000), count?: number (默认 1, 1..20), modifier?: number (默认 0), statPath?: string, dc?: number, mode?: 'normal' | 'advantage' | 'disadvantage' }`，自动从权威 `worldState` 读取 `statPath` 数值加成并返回 `{ rolls, keptRolls, statBonus, modifier, total, dc, outcome: 'critical_success' | 'success' | 'failure' | 'critical_failure' }`。
  2. `reveal_secret`：支持 `{ secretPath: string, conditionExpr?: string }`，在宿主侧对包含 `secret` 字段的全量 `worldState` 运行 `evaluateWhen(conditionExpr)`；条件满足时返回 `{ unlocked: true, secretPath, value }` 向模型受控披露该暗线事实，未满足时返回 `{ unlocked: false, secretPath }`。

### 4.3 SQLite 存储所有权边界与多级嵌套分支拓扑（`branches.ts`）

1. **严格的数据库所有权物理隔离与单一连接治理**：
   - `<sessionsRoot>/.segments/sessions.sqlite` 由 `@deepseek-ai/dsh-session-persistence-sqlite` 独占写入与迁移；Virtualism **仅在只读模式**（`new DatabaseSync(path, { readOnly: true })`）下查询其中的 `session_llm_calls` 与 `session_summary` 视图，绝不向其创建自定义表或触发器。
   - Virtualism 自有索引统一存储在独立数据库 **`$DSH_HOME/virtualism/virtualism.sqlite`**，由 `@virtualism/assets` 提供的 **`ctx.virtualismDb`** 独占维护唯一 WAL 连接（`busy_timeout = 5000`）；`@virtualism/state-mechanics` 通过 `inject: ['virtualismDb']` 注册 `branch_nodes` 表迁移。
2. **多级重刷不丢兄弟的 `branch_nodes` 分组键与冷/热统一 `fork()`**：
   - 表结构：`branch_nodes(session_id TEXT PRIMARY KEY, lineage_root_id TEXT NOT NULL, parent_session_id TEXT, fork_turn INTEGER NOT NULL, fork_anchor_seq INTEGER NOT NULL, created_at_ms INTEGER NOT NULL)`（另建联合索引 `idx_branch_siblings(lineage_root_id, fork_turn, fork_anchor_seq)`）。
   - 开局根会话创建时写入 `(sessionId, lineageRootId = sessionId, parentSessionId = NULL, forkTurn = 0, forkAnchorSeq = 0)`。
   - 对会话 `S` 的第 `T` 轮执行重刷（`swipeTurn`）或改词分叉（`editAndForkTurn`）时：
     - **运行态安全栅栏**：若 `const activeAgent = ctx.agents.get(S)` 当前非空闲，先同步调用 `activeAgent.cancel({ kind: 'user' })` 并 `await activeAgent.whenIdle()` 等待当前步骤安全收尾；
     - 通过 `using observed = await ctx.sessionQuery.observeSession(S)` 统一打开冷/热会话只读观察句柄，定位 `turn/start { turn: T }` 事件序号 `turnStartSeq`（因 `plugin:virtualism/scenario-lock` 恒占序号 `0`，任意有效轮次均满足 `turnStartSeq >= 1`），构造强类型锚点 **`const forkAnchorSeq = SessionSeq(turnStartSeq - 1)`**（天然截断在第 `T` 轮的用户消息与动态尾帧之前！）；
     - 调用 `dsh@0.2.3-alpha.4` 标准零拷贝分段分叉 API：`const childData = await observed.data.fork(childSessionId, { at: forkAnchorSeq, meta: { parentSession: S } })`，并携带当前默认模型选择 `const agentOptions = ctx.agentDefaultModel.currentSelection()` 调用 `await ctx.agents.createFromData(childData, { mode: 'create', agentOptions })` 激活新分支会话；
     - 在 `branch_nodes` 中记录 `(childSessionId, lineageRootId = rootOf(S), parentSessionId = S, forkTurn = T, forkAnchorSeq)`（若源会话 `S` 自身在该 `(lineageRootId, T, forkAnchorSeq)` 尚未登记锚点行，同步为源会话记录该分叉点关联），随后向新分支投递原玩家台词（重刷）或新台词（改词）。
   - **`listSiblings(sessionId, turn)`**：按 `(lineage_root_id, fork_turn = turn, fork_anchor_seq)` 查询所有共享同一历史前缀锚点的分支并按 `(created_at_ms ASC, session_id ASC)` 排序，确保无论从根分支还是子孙分支再次点击 Swipe，楼层 `< 1 / N >` 切换器始终完整列出同一分叉点的全部兄弟分支！

### 4.4 宿主与前端通信契约（`/virtualism` 专用 RPC 通道 & `/api/virtualism/*` 精确 Fetch 路由）

由于 `@deepseek-ai/dsh-api-gateway` 已在宿主启动期独占注册了 `ctx.connection.rpc.intercept('/api', ...)`，Virtualism 自有业务 RPC 统一通过 `@virtualism/assets` 提供的 **`ctx.virtualismRpc`** 服务独占挂载在独立已鉴权通道 **`ctx.connection.rpc.handle('/virtualism', handler)`** 上（前端通过 `ctx.connection.rpc.call('/virtualism', '<domain>/<method>', payload, signal)` 调用，请求与响应均由 `@virtualism/shared` 的 `rpc.ts` Zod Schema 双端校验；对官方模型/设置/账户/插件管理则直接调用 `ctx.remote.settings`、`ctx.remote.models`、`ctx.remote.credentials`、`ctx.remote.account`、`ctx.remote.pluginManager`、`ctx.remote.session`）：

- **`/virtualism` 专用 JSON RPC 通道端点**（各宿主包通过 `ctx.effect(() => ctx.virtualismRpc.register(...))` 可逆注册）：
  - `assets/list`：列出已导入的世界、角色、剧本与本地叠加层摘要；
  - `assets/approveCodeTrust`：对暂存的 `requires-code-trust` 归档执行用户授权后的 `dsh-plugin-manager` 全轨安装；
  - `assets/exportBundle`：将指定角色/世界导出为 `.vtavern` 或双栖海报卡；
  - `overlays/save` / `overlays/delete`：保存或删除 `OverlayPatchDef`（同时供 Phase 4 三泳道画布落盘）；
  - `sessions/createFromScenario`：接收 `{ scenarioId, openingId?, overlayIds }`，执行静态宏门禁、创建会话、固化 `plugin:virtualism/scenario-lock` 并登记 `branch_nodes` 根节点，返回 `{ sessionId }`；
  - `sessions/submitLocalAction`：处理 A2UI `mode: 'local'` 动作，归并公开状态并追加 `plugin:virtualism/local-action`；
  - `branches/swipeTurn`、`branches/editAndForkTurn`、`branches/listSiblings`：执行零拷贝分支重刷、改词分叉与楼层兄弟查询；
  - `diagnostics/turnCache`（Phase 4）：只读查询 `sessions.sqlite` `session_llm_calls` 与 `lore-tick` 返回 `TurnCacheDiagnostic[]`；
  - `rooms/sendTurn`（Phase 4）：驱动 `multi-agent` 群聊房间回合调度。
- **精确二进制 Fetch 路由**（`ctx.connection.fetch.register(...)`，注意 `dsh-client-connection` 强制校验 `ConnectionFetchRoute.path` 必须以 `'/api/'` 开头且必填 `requestBody`）：
  - `{ path: '/api/virtualism/cas', methods: ['GET', 'HEAD'], requestBody: 'buffered', fetch }`：通过 `GET /api/virtualism/cas?sha256=<64位hex>` 流式返回本地 CAS 媒体文件，附带 `Cache-Control: public, max-age=31536000, immutable`；
  - `{ path: '/api/virtualism/bundles/upload', methods: ['POST'], requestBody: 'streaming', fetch }`：流式接收 `.vtavern` 或双栖海报 `.png` 上传字节并驱动 `BundleImportFlow.classify()`。
