# Virtualism 文档导航

本目录存放 Virtualism 的长期权威技术规范，按抽象层次严格划分为三个独立子目录：

## 1. 架构纲领（[`arch/`](./arch/)）
阐明系统设计公理、分层拓扑、核心不变式与机制模型（不含具体代码实现细节）：
- [总体架构与职责边界](./arch/overview.md)：Prefix KV Cache 优先公理、`@deepseek-ai/dsh` 三层拓扑、底座裁剪边界与全局不变式。
- [三泳道提示词、状态归并与多角色架构](./arch/prompt-and-state.md)：三泳道缓存对齐与尾帧双重消隐、世界书驻留机制、同构可结合状态归并、双模态元工具与多角色群聊双范式。
- [统一插件包生态、双轨安全与分享架构](./arch/ecosystem.md)：统一 `dsh` 包规范、快慢双轨安全准入、CAS 媒体去重、三渠道分享体系、Overlay 叠加层与开局快照防炸档。
- [前端架构：FSD 分层、插件槽位、国际化与多主题体系](./arch/frontend.md)：前端微内核、FSD 单向分层、对象/视图隔离、`tavern.*` 槽位与 A2UI 边界、Mozilla Fluent 本地化与多主题明暗双色语义系统。

## 2. 演进路线图（[`roadmap/`](./roadmap/)）
定义系统分阶段演进脉络、各阶段范围边界与可观测验收判据（不含具体代码实现细节）：
- [里程碑演进路线图](./roadmap/milestones.md)：Phase 1 至 Phase 4 交付矩阵与阶段门禁。

## 3. 落地实施规划（[`plan/`](./plan/)）
承载面向编码落地的工程目录清单、TypeScript 类型契约、持久化事件结构、状态机细则与验证用例：
- [Phase 1 落地规划：工程基建、领域代数内核与资产双轨准入](./plan/phase-1-foundation.md)
- [Phase 2 落地规划：三泳道编排、同构状态归并与会话分支闭环](./plan/phase-2-orchestration.md)
- [Phase 3 落地规划：FSD 前端外壳、Fluent/多主题底座与现代聊天气泡](./plan/phase-3-frontend-chat.md)
- [Phase 4 落地规划：三泳道画布、缓存诊断器、多角色群聊与 A2UI/文学压缩](./plan/phase-4-canvas-and-advanced.md)
