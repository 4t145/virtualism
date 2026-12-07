# Phase 4 落地规划：三泳道画布、缓存诊断器、多角色群聊与 A2UI/文学压缩

本规划对应 [里程碑路线图](../roadmap/milestones.md) 的 Phase 4，定义三泳道可视化编排画布、Prefix KV Cache 水位线诊断器、`@virtualism/multi-actor` 独立子智能体群聊协调器、A2UI 底层声明式渲染底座以及 `@virtualism/compaction-rp` 文学连续性压缩与分支隔离 FTS5 归档的完整实现规格。

---

## 1. Phase 4 宿主 Profile 完整装配与三泳道画布/缓存诊断器

### 1.1 `profiles/virtualism/cordis.patch.yml` Phase 4 最终增量

在 Phase 1–3 已挂载组件之上，Phase 4 启用文学压缩引擎与多角色子智能体群聊协调器（保持底座默认 `compaction-basic` 为 `disabled: true`）：

```yaml
# 在 profiles/virtualism/cordis.patch.yml 的 insert 列表中追加：
#   - id: virtualism-multi-actor
#     name: '@virtualism/multi-actor'
#   - id: virtualism-compaction-rp
#     name: '@virtualism/compaction-rp'
```

### 1.2 三泳道积木画布（`apps/web/src/widgets/prompt-lanes-board`）
- 基于 `@atlaskit/pragmatic-drag-and-drop` 构建三列物理隔离看板（Tier 0 静态冻结列 / Tier 1 账本与压缩预览列 / Tier 2 动态触发列）。
- **跨泳道拖拽静态门禁**：当用户将含有 `when` 谓词或匹配动态宏正则（`/\{\{\s*(time|date|random|dice|roll|state\b)[^}]*\}\}/i`）的积木拖入 Tier 0 时，`model/` 纯状态层即时校验并阻断落位，通过 Fluent 词条提示静态泳道缓存保护规则。
- **无损叠加层落盘**：画布中的所有积木排序、新增与编辑均序列化为 `OverlayPatchDef` 并通过 `/virtualism` RPC 通道的 `overlays/save` 端点（经 `ctx.virtualismDb`）持久化至 `$DSH_HOME/virtualism/virtualism.sqlite`，不污染上游只读原始资产包。

### 1.3 缓存命中水位线诊断面板（`apps/web/src/widgets/cache-diagnostics`）

宿主端 `/virtualism` RPC 通道的 `diagnostics/turnCache` 端点以只读连接查询 `<sessionsRoot>/.segments/sessions.sqlite` 的 `session_llm_calls` 与 `session_summary` 视图，结合会话 `plugin:virtualism/lore-tick` 与压缩事件，输出逐轮缓存诊断快照：

```ts
export type CacheMissAttribution =
  | 'cold-start'
  | 'branch-fork'
  | 'compaction-rebaseline'
  | 'normal-incremental';

export interface TurnCacheDiagnostic {
  readonly turn: number;
  readonly step: number;
  readonly provider: string;
  readonly model: string;
  readonly inputTokens: number;
  /** SQLite 中可能为 NULL 的统计列在宿主查询层统一 COALESCE 为 0 */
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly outputTokens: number;
  readonly reasoningTokens: number;
  readonly missAttribution: CacheMissAttribution;
  readonly activatedLoreIds: readonly string[];
  readonly activatedRuleIds: readonly string[];
}
```

**确定性 `missAttribution` 判定优先级（自上而下首条命中即返回）**：
1. `'cold-start'`：该会话无父分支（`inherited_count === 0`）且为该会话首条 `session_llm_calls` 记录（`turn === 1 && step === 1`）；
2. `'branch-fork'`：该会话为分叉子会话（`inherited_count > 0`）且当前记录为分叉后在本 `session_id` 上产生的第一条模型请求；
3. `'compaction-rebaseline'`：在上一条模型请求与当前请求序号之间存在已提交的 `compaction/*` 表层压缩替换事件；
4. `'normal-incremental'`：常规多轮增量或同轮工具二次推理步骤。

---

## 2. `@virtualism/multi-actor` 多子智能体群聊协调器

### 2.1 模块目录结构（禁嵌套 `index.ts`）

```text
packages/multi-actor/
├── package.json
├── tsconfig.json
└── src/
    ├── index.ts                  # Cordis 宿主插件入口 (注册房间投影、群聊调度服务与 /virtualism rooms/* RPC)
    ├── room-projection.ts        # plugin:virtualism/room-turn 投影折叠
    ├── coordinator.ts            # 单队列串行房间调度器、子智能体预绑定与发言人遴选协议
    ├── coordinator/
    │   ├── speaker-selector.ts   # @提及 / 耳语直达 / 声明序轮转策略
    │   └── tests.ts
    └── branch-sync.ts            # 群聊重刷/分叉时主房间与各角色子会话游标同步分叉
```

### 2.2 角色子会话 Tier 0 独立锁定、增量投递与公共状态同步

依托 `@deepseek-ai/dsh-subagent-spawn-in-process`（宿主 **`ctx.subagents`** 服务，`provider: 'spawn'`）为每位参演角色维护独立持久子会话，确保多角色交替发言时各自 100% 命中专属 Prefix KV Cache：

```ts
import type { SessionSeq } from '@deepseek-ai/dsh-session';
import type { CharacterId, SessionId } from '@virtualism/shared';

export interface RoomTranscriptEntry {
  readonly roomSeq: number;
  readonly roomTurn: number;
  readonly speakerKind: 'player' | 'actor' | 'narrator';
  readonly speakerId: string;
  readonly markdown: string;
  /** 'public' 对全场广播；{ whisperTo: CharacterId } 仅投递至目标角色子会话与玩家视图 */
  readonly visibility: 'public' | { readonly whisperTo: CharacterId };
}

export interface RoomTurnPayload {
  readonly roomTurn: number;
  readonly entriesAdded: readonly RoomTranscriptEntry[];
  readonly actorChildSessions: Readonly<Record<CharacterId, SessionId>>;
  readonly lastDeliveredRoomSeq: Readonly<Record<CharacterId, number>>;
  /** 记录本房间轮次结束时各角色子会话的最新事件序号，供群聊分支分叉原子对齐 */
  readonly actorCheckpointSeqs: Readonly<Record<CharacterId, SessionSeq>>;
}

declare module '@deepseek-ai/dsh-session/types' {
  interface PluginRecordMap {
    'plugin:virtualism/room-turn': RoomTurnPayload;
  }
}
```

**四大运行协议**：
1. **角色子会话专属 Tier 0 预绑定（`ctx.subagents.startActivation`）**：首次为角色 `C` 创建子智能体时，协调器先生成保留 `childId: SessionId`，将 `childId -> singleActorScenarioLock`（仅锁定世界公理 + 角色 `C` 自身完整人设，并携带 `roomParentSessionId: parentRoomSession.id`）登记至 `@virtualism/prompt-composer` 的待绑定表，随后调用 `ctx.subagents.startActivation({ provider: 'spawn', parent: parentRoomAgent, prompt, label: character.name, name: character.id, childId, delivery: 'caller', agentOptions, signal })`。子会话刚创建触发 `agent/created` 时，首行 `consumePendingChildScenarioLockIfPresent(agent.session)` 立即写入 seq `0` 的 `plugin:virtualism/scenario-lock`，紧接着挂载的 `virtualism:tier0` 系统提示词节即锁定为角色 `C` 终身不变的第 0 号系统节点。
2. **确定性发言调度与单队列串行化**：每个群聊房间维护单一异步命令队列串行执行回合：
   - 若玩家消息为私密耳语（`visibility: { whisperTo: targetId }`），本轮仅调度 `targetId` 唯一回应且其回复默认继承相同耳语可见性；
   - 若玩家公屏消息显式 `@charId` 点名一至多名角色，按点名顺序依次唤醒对应角色；
   - 否则按 `ScenarioDef.characterIds` 声明顺序轮转调度，单轮最多唤醒 `ScenarioDef.options?.maxActorsPerPlayerTurn ?? characterIds.length`（钳制在 `1..6`）名角色。
3. **跨会话公共状态同源读写与认知隔离**：
   - 当子会话携带 `roomParentSessionId` 时，`@virtualism/prompt-composer` 在组装角色 `C` 的 `step === 1` 动态尾帧时直接读取**主房间会话**的最新公开 `worldState`；角色 `C` 调用 `commit_turn_effects` 或 `resolve_mechanic` 时，状态归并直接提交至主房间会话的 `plugin:virtualism/turn-effects`。因此同轮下一位接话角色立即在自身尾帧看到前一位角色造成的环境/物品变化；
   - 增量台词投递仅筛选 `roomSeq > lastDeliveredRoomSeq[C]` 且 `visibility === 'public' || visibility.whisperTo === C` 的条目，封装为 `<room_transcript>...</room_transcript>` 送入角色 `C` 子会话——其他角色的思维链与私密耳语在物理上永不进入角色 `C` 的 SQLite 分段。
4. **群聊分支原子分叉（`branch-sync.ts`）**：对群聊房间第 `T` 轮执行重刷或分叉时，除在主房间锚点分叉主会话外，同时读取第 `T - 1` 轮 `RoomTurnPayload.actorCheckpointSeqs`，通过 `ctx.sessionQuery.observeSession(actorSessionId)` 的 `data.fork()` 为各参演角色同步派生对齐到该历史时间点的子会话映射并写入新分支记录，确保跨分支切换时各角色的私有记忆与 KV 缓存前缀同样严丝合缝。

---

## 3. A2UI 底层声明式渲染器（`apps/web/src/entities/a2ui-surface` & `widgets/a2ui-surface-host`）

### 3.1 A2UI 绑定语法、安全校验与双模动作回传

直接复用 `@virtualism/shared`（`a2ui.ts`）定义的 `A2UISurfaceSnapshot` 与上限常量（`MAX_ACTIVE_A2UI_SURFACES = 16`、`MAX_A2UI_COMPONENTS_PER_SURFACE = 128`、`MAX_A2UI_TREE_DEPTH = 12`）：

```ts
import type { JsonObject } from '@virtualism/shared';

export type A2UIBindingValue<T> =
  | T
  | { readonly $bind: string }   // RFC 6901 JSON Pointer -> 当前 Surface 私有 dataModel
  | { readonly $state: string }; // RFC 6901 JSON Pointer -> 当前会话公开 WorldState (物理隔离 secret 字段)

export type A2UIProtocolMessage =
  | {
      readonly type: 'createSurface';
      readonly surfaceId: string;
      readonly slot: 'inline' | 'hud' | 'modal';
      readonly anchorTurn?: number;
    }
  | {
      readonly type: 'updateComponents';
      readonly surfaceId: string;
      readonly rootId: string;
      readonly components: ReadonlyArray<import('@virtualism/shared').A2UIComponentNode>;
    }
  | {
      readonly type: 'updateDataModel';
      readonly surfaceId: string;
      readonly mergeData: JsonObject;
    }
  | {
      readonly type: 'deleteSurface';
      readonly surfaceId: string;
    };

export type A2UIUserAction =
  | {
      readonly mode: 'local';
      readonly surfaceId: string;
      readonly actionId: string;
      readonly stateMerge?: JsonObject;
      readonly summaryForNextTurn: string;
    }
  | {
      readonly mode: 'turn';
      readonly surfaceId: string;
      readonly actionId: string;
      readonly playerPrompt: string;
      readonly payload?: JsonObject;
    };
```

**安全与投递不变量**：
1. **安全 JSON Pointer 与公开状态边界**：`$bind` 与 `$state` 统一经受控 RFC 6901 解析器读取，任何包含 `__proto__`、`prototype`、`constructor` 段或非法转义的指针直接拒绝并返回 `undefined`；`$state` 仅订阅经宿主 `wire.view` 裁剪后的**公开** `worldState` 快照，物理杜绝通过自定义面板窥探暗线数值。
2. **逐组件 Zod Props 校验与无环树遍历**：每个注册进 `A2UI_CATALOG_REGISTRY` 的组件必须附带 Zod Props Schema，校验失败的单个节点降级渲染为非致命诊断占位块；渲染树按深度上限 `12` 与 `visited: Set<string>` 双重防环遍历。
3. **双模 `A2UIUserAction` 投递**：
   - `mode: 'local'`：调用 `/virtualism` RPC 通道的 `sessions/submitLocalAction` 端点，在宿主侧以 `{ allowSecretWrites: false }` 归并 `stateMerge` 并将 `summaryForNextTurn` 压入 `pendingSummaries`，零模型请求开销；
   - `mode: 'turn'`：若携带 `payload`，确定性序列化为 `<ui_action surface="${surfaceId}" action="${actionId}">${canonicalJson(payload)}</ui_action>` 附加在 `playerPrompt` 末尾发起常规对话轮次。

### 3.2 受控组件目录到 `shared/ui.ts` 的 1:1 映射
内置 `A2UI_CATALOG_REGISTRY` 全部映射至 `shared/ui.ts` 中的 `shadcn/ui`（Radix）标准组件（零硬编码颜色，自动跟随任意主题与明暗模式）：
- 布局容器：`Card`, `Row`, `Column`, `Grid`, `Tabs`, `Collapsible`, `Separator`
- 数据展示：`Text`（禁用原始 HTML 的安全 Markdown 渲染）, `Badge`, `StatBar`（映射 `Progress`）, `KeyValueList`
- 交互触发：`Button`, `TextField`, `Slider`, `Select`, `Switch`
- 动态插件扩展：暴露客户端服务 `ctx.tavernA2UI.registerCatalogComponent(name, propsSchema, Component)`，返回与 Cordis Fiber 生命周期绑定的卸载清理函数。

---

## 4. `@virtualism/compaction-rp` 文学连续性压缩与分支隔离 FTS5 归档

### 4.1 模块目录结构（禁嵌套 `index.ts`）

```text
packages/compaction-rp/
├── package.json
├── tsconfig.json
└── src/
    ├── index.ts                  # Cordis 宿主插件入口 (inject: ['virtualismDb', 'tokenMeter'], 提供 CompactionEngine)
    ├── engine.ts                 # 继承 @deepseek-ai/dsh-compaction CompactionEngine (实现 compactIfNeeded/compactNow/compactRegion)
    ├── engine/
    │   ├── range-selector.ts     # 保护节点 0、跳过尾部未消隐 ephemeral-tail、确保 toolPairingBalanced
    │   ├── literary-prompt.ts    # 五段式文学连续性摘要提示词与解析器
    │   └── tests.ts
    ├── archive-fts.ts            # 基于 ctx.virtualismDb 的外部内容 FTS5 归档与祖先链分支隔离检索
    └── archive-fts/
        └── tests.ts
```

### 4.2 `CompactionEngine` 完整事件协议与五段式文学摘要（`engine.ts`）
1. 继承 `@deepseek-ai/dsh-compaction` 的 `CompactionEngine`，完整实现 **`compactIfNeeded`**、**`compactNow`** 与 **`compactRegion`** 三个抽象方法；当 `ctx.tokenMeter` 触发高水位线或手动调用压缩时，`range-selector.ts` 选取早期已闭合且满足 `toolPairingBalanced` 的连续轮次区间 `[startSeq, endSeq]`：
   - **永久豁免**：第 `0` 号静态冻结系统节点（`virtualism:tier0`）、最近 `keepRecentTurns`（默认 `6` 轮）原文，以及任何尚未消隐的 `virtualism:ephemeral-tail` 尾部节点；
2. 生成包含五段固定文学维度的结构化章节摘要（① 时间线因果纪要；② 在场角色情感与关系张力变化；③ 未回收伏笔与悬念清单；④ 已达成承诺/交易；⑤ 角色代表性语气原句采样），严格遵循 `dsh-compaction` 四步持久化括号协议写入会话日志：`compaction/start` $\rightarrow$ `compaction/summary` $\rightarrow$ 携带 `source: compactCheckpointSource(compactionId, sourceCommandId)` 与 `surfaceOp: { op: 'replace', startSeq, endSeq }` 的 `user/message` $\rightarrow$ `compaction/end`（与 `ctx.tokenMeter` 水位重算及崩溃恢复检测 100% 兼容；权威 `worldState` 驻留于独立 `SessionProjection`，压缩前后零数值丢失）。

### 4.3 祖先链精确作用域 SQLite FTS5 原文归档（彻底杜绝跨分支串味）

通过 `inject: ['virtualismDb']` 共享 `$DSH_HOME/virtualism/virtualism.sqlite` 单一 WAL 连接注册以下迁移表，采用**「源会话序号区间 + 祖先链窗口过滤」**模型而非粗粒度根会话键：

```sql
CREATE TABLE IF NOT EXISTS narrative_archive (
  row_id INTEGER PRIMARY KEY AUTOINCREMENT,
  origin_session_id TEXT NOT NULL,
  start_seq INTEGER NOT NULL,
  end_seq INTEGER NOT NULL,
  turn INTEGER NOT NULL,
  speaker TEXT NOT NULL,
  content TEXT NOT NULL,
  UNIQUE(origin_session_id, start_seq, end_seq, speaker)
);

CREATE INDEX IF NOT EXISTS idx_narrative_archive_origin
  ON narrative_archive(origin_session_id, end_seq);

CREATE VIRTUAL TABLE IF NOT EXISTS narrative_archive_fts USING fts5(
  speaker,
  content,
  content='narrative_archive',
  content_rowid='row_id',
  tokenize='unicode61'
);
```

- **归档写入**：压缩折叠区间 `[startSeq, endSeq]` 前，将该区间内每条消息按其**真实归属的 `origin_session_id`** 及事件序号写入 `narrative_archive` 并同步索引至 `narrative_archive_fts`（`UNIQUE` 约束保证分叉继承段重复压缩时幂等去重）。
- **分支安全 `recall_memory` 检索**：当会话 `S` 调用 `resolve_mechanic({ mechanicId: 'recall_memory', params: { query, speaker?, limit? } })` 时：
  1. 沿 `branch_nodes` 从当前 `S` 向上回溯至 `lineage_root_id`，构造精确可见祖先窗口链：`[(S, Number.MAX_SAFE_INTEGER), (parent_1, forkAnchorSeq_1), (parent_2, forkAnchorSeq_2), ..., (root, forkAnchorSeq_k)]`；
  2. 执行 FTS5 `MATCH` 联合过滤：仅返回满足 `origin_session_id = ancestor.id AND end_seq <= ancestor.maxInheritedSeq` 的归档条目（按 BM25 相关性与 `turn DESC` 排序，默认上限 `5` 条）。
  3. 由此既能 100% 召回本分支及分叉前共同祖先的早期细节原话，又在物理上 100% 隔离平行兄弟分支在分叉点之后产生的任何记忆！
