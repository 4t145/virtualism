# TypeScript & Node.js Coding Guidelines

These guidelines apply strictly to hand-written TypeScript/TSX source code across both Node.js Host packages and Browser Client packages in this repository, not to generated artifacts.

---

## 0. Core Philosophy: Quality, Gestalt & *Shì* (势)

**Coding is in essence complex systems engineering—it demands a holistic grasp of the system rather than the mechanical assembly of isolated code fragments.** What we call "code quality" is, in its deeper sense, **Quality** (*良质*) itself: something that cannot be exhausted by a single local metric or a one-line lint rule, yet can be perceived across facets—as **Gestalt** (a whole greater than the sum of its parts), as ***Shì* (势)** (the relational configuration and tension among elements), and as **engineering art and aesthetics**.

Approach complex systems holistically and reject keyhole-style local patching:

- **Whole Before Part**: No type, class, function, or plugin holds meaning in isolation; its meaning lives in its relationships with everything around it. Step back to perceive the surrounding topology and Cordis service graph before editing so new code grows naturally from the existing grain without bolted-on seams.
- **Shape Code Through Relationships**: Conceptually peer modules and dual operations (e.g., Host vs. Client faces, fold vs. serialize, mount vs. dispose) should share symmetric structures and naming rhythms; subordinate details should recede beneath narrow interfaces; tightly coupled state and behavior belong together, while orthogonal concerns keep clear boundaries.
- **Use Aesthetic Intuition to Detect Imbalance**: Ugly, contorted code riddled with optional flags, runtime type-casts, and pass-through patches is rarely a mere stylistic blemish—it is an alarm that a local change has broken the system's Gestalt and *Shì*. When a new requirement feels awkward to force in, never jam it in just to minimize a local diff; return to the whole-system view, realign conceptual boundaries, and implement cleanly within the reshaped design.

---

## 1. Module Architecture & Code Organization

### Submodules, Static Assets & Ban on Internal Barrel Files

Organize submodules using the `<module>.ts` + `<module>/` directory convention. **NEVER proliferate nested `index.ts` barrel files inside `src/`** (reserve `src/index.ts` and `src/client.ts` strictly for top-level package entry points declared in `package.json#exports`). Nested `index.ts` barrels obscure editor navigation, invite circular module evaluation traps, and degrade bundler tree-shaking.

Place static fixtures or templates under `<module>/assets/`, and isolate white-box unit tests in `<module>/tests.ts` (or `<module>.test.ts`):

```text
🟦 src/
  +-- 📄 index.ts                 # Top-level Host package entry ONLY
  +-- 📄 client.ts                # Top-level Browser dsh.client entry ONLY (when dual-face)
  +-- 📄 composer.ts              # Cohesive domain facade for the `composer` module
  +-- 📂 composer/
        +-- 📂 assets/
        |     +-- 📄 system-frame.xml
        +-- 📄 lane-compiler.ts
        +-- 📄 lore-matcher.ts
        +-- 🧪 tests.ts
```

### Directory Hierarchy Mirrors Conceptual Hierarchy

Structure module trees around domain concepts and abstraction levels. Sibling files in the same directory must represent peer concepts at the same architectural level—never flatten subordinate implementations alongside core domain concepts.

**Good ✅**: Group subordinate implementations and domain models into dedicated subdirectories

```text
📄 mechanics.ts
  +-- 📂 builtin/
  |     +-- 📄 dice-check.ts
  |     +-- 📄 recall-memory.ts
  +-- 📄 builtin.ts
  +-- 📄 merge-engine.ts
  +-- 📄 model.ts
  +-- 📂 model/
  |     +-- 📄 patch.ts
  |     +-- 📄 schema.ts
  +-- 🧪 tests.ts
```

**Bad 🚫**: Flat layout mixing concrete implementations, domain models, and cross-cutting concerns

```text
📄 mechanics.ts
  +-- 📄 dice-check.ts
  +-- 📄 recall-memory.ts
  +-- 📄 merge-engine.ts
  +-- 📄 patch.ts
  +-- 📄 schema.ts
  +-- 🧪 tests.ts
```

### Deep Modules, Narrow Interfaces & Package Encapsulation

Maintainer and AI attention is a scarce resource. Design modules and workspace packages for **progressive disclosure of complexity**:

- **Hard Package Boundaries via `package.json#exports`**: Keep helper functions, internal state classes, and implementation types unexported by default. Explicitly whitelist public entry points in `package.json` `"exports"` so internal files cannot be deep-imported across packages.
- **Deep Modules (No Pass-Through Shallow Wrappers)**: Decompose long functions into focused, single-responsibility helpers—but **do not extract trivial, single-call expressions without independent domain meaning into thin pass-through functions**. Every layer of indirection must pay for its navigation cost by genuinely hiding complexity or enforcing an invariant.
- **Strict Separation of Object Layer and React View Layer**: On the frontend, all domain state, streaming parsers, and projection folding must live in **React-free TypeScript modules** (backed by `@deepseek-ai/dsh-client-store`). React `.tsx` files must remain thin, declarative view projections subscribed via Slot hooks or `useSyncExternalStore`—never bury domain state machines inside `useEffect` chains.

### Frontend Feature-Sliced Design (FSD), Fluent i18n & Dual-Scheme Theming

The frontend application (`apps/web`) strictly follows **Feature-Sliced Design (FSD)** paired with day-one localization and multi-theme discipline:

- **Unidirectional FSD Layer Hierarchy**: Organize frontend code across `app` → `pages` → `widgets` → `features` → `entities` → `shared`. Modules in a given layer may **only** import from layers strictly below them; cross-imports between sibling slices on the same layer are forbidden (compose siblings in `widgets` / `pages`, or use explicit `@x` entity cross-references only for pure types). Inside each slice, separate `model/` (React-free stores and domain logic), `ui/` (declarative React components), `api/` (remote RPC adapters), and `i18n/` (`.ftl` localization files).
- **Zero Hardcoded UI Copy (Mozilla Fluent)**: Never hardcode user-visible natural-language strings in `.tsx` or store modules. Author all copy in Mozilla Fluent (`.ftl`) resources and resolve via `@fluent/react` (`<Localized>` / `useLocalization`) with deterministic locale fallback (`activeLocale` → `en-US`). Leverage Fluent selectors for plurals, gender/pronoun agreement, and element attributes.
- **Zero Hardcoded Theme Colors (Multi-Theme × Light/Dark)**: Never write literal color values (`#hex`, `rgb()`, `hsl()`, `oklch()`) or raw Tailwind palette classes (`bg-zinc-900`, `text-blue-500`) inside components or feature styles. Reference only semantic design tokens (`--vt-*`, bridged cleanly onto `shadcn/ui` and `--dsw-*` tokens). Every registered theme preset **must** define both `light` and `dark` color scheme variants with verified contrast.

---

## 2. Type Semantics & API Design

Enable strict TypeScript compiler flags (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `verbatimModuleSyntax`). Types and signatures are executable architecture—**ban `any` and ban unvalidated `as T` casts**.

### Make Illegal States Unrepresentable

1. **Bind Mutually Exclusive States with Discriminated Unions**: Never represent phase-dependent data by combining a `status` field with parallel optional properties (e.g., `{ status: 'idle' | 'done' | 'error'; data?: T; error?: E }`). Model them as discriminated unions over a literal `kind` (or `type`) tag, and enforce exhaustive `switch` matching with `assertNever` (avoiding catch-all `default` branches that silently swallow newly added variants):

   ```ts
   export type TaskState<T, E> =
     | { readonly kind: 'pending' }
     | { readonly kind: 'running'; readonly startedAtMs: number }
     | { readonly kind: 'done'; readonly value: T }
     | { readonly kind: 'failed'; readonly error: E };

   export function assertNever(value: never): never {
     throw new Error(`Unhandled discriminated union member: ${JSON.stringify(value)}`);
   }
   ```

2. **Parse, Don't Validate & Branded Newtypes**: Parse raw untrusted inputs (disk JSON/YAML, SQLite rows, LLM tool arguments, RPC payloads) **once** at system boundaries via `zod` / `@deepseek-ai/schemastery` into `Readonly` domain structures and **Branded Newtypes** (`SessionId`, `CharacterId`, `CasSha256`). Trust type invariants inside the core domain instead of repeating defensive `typeof` checks. Reject ambiguous positional `boolean` or bare `undefined` parameters (`foo(false, undefined)`).

   ```ts
   declare const CharacterIdBrand: unique symbol;
   export type CharacterId = string & { readonly [CharacterIdBrand]: true };

   export function parseCharacterId(raw: string): CharacterId {
     const trimmed = raw.trim();
     if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(trimmed)) {
       throw new DomainError('INVALID_CHARACTER_ID', `Invalid character id "${raw}"`);
     }
     return trimmed as CharacterId;
   }
   ```

3. **Avoid Raw Positional Tuples**: Do not return or accept anonymous tuples (`[string, number, boolean]`) across module boundaries; define named `Readonly` interfaces with explicit property semantics.

### Intentional Naming & Eliminating Redundancy

1. **Leverage Module Namespaces**: Inside the `lore` module, name the type `Entry` (imported as `import type * as lore from './lore.ts'` -> `lore.Entry`), rather than `LoreEntry`, unless re-exported into a flat shared prelude where the module qualifier disappears.
2. **Do Not Repeat Type Names in Properties**: Inside `CharacterProfile`, name the property `name` rather than `characterName`. Bind destructured local variables as `characterName` only when local lexical scope requires disambiguation.

### Parameter Grouping & Wire Compatibility

1. **Fold Excessive Parameters into Semantic Objects**: Functions taking more than 2–3 arguments (or any optional flags) must group them into typed `Readonly` parameter/options structs:

   ```ts
   // Good ✅: Distinct target, payload, and options structs
   function compileTurnPrompt(
     session: SessionReader,
     input: Readonly<TurnInput>,
     options?: Readonly<CompileOptions>,
   ): CompiledPrompt;
   ```

2. **Backward-Compatible Wire & Persistence Schemas**: Reuse canonical wire/event schemas rather than proliferating near-duplicates. With `exactOptionalPropertyTypes: true`, omit absent optional properties entirely (`...(val !== undefined ? { val } : {})`) rather than serializing `{ val: undefined }` or breaking lossless JSON validation in `dsh-session`.

---

## 3. Core Design Patterns

### Accessor (Contextual View) Pattern vs. God Services & Monkey-Patching

When partitioning a rich core context (`Session`, `WorldStateStore`, or a database repository) across multiple domains, **NEVER dump dozens of domain methods onto a monolithic God class, NEVER monkey-patch prototypes, and NEVER scatter flat `xxxHelper(store, ctx, param, arg1, arg2)` utility bags**.

Use the **Accessor (Contextual View) Pattern** to project scoped, capability-constrained secondary namespaces:

1. **Scoped Context Injection & Read/Write Capability Isolation**

   ```ts
   export interface StateReader {
     readRoot(): Readonly<WorldState>;
   }

   export interface StateWriter extends StateReader {
     commitRoot(next: WorldState, meta: CommitMeta): void;
   }

   // Read-only operations accept any C extending StateReader (works for both readers and writers)
   export class InventoryAccessor<C extends StateReader> {
     constructor(
       private readonly actorId: CharacterId,
       private readonly ctx: C,
     ) {}

     hasItem(itemId: ItemId): boolean {
       return Object.hasOwn(this.ctx.readRoot().actors[this.actorId]?.inventory ?? {}, itemId);
     }

     // `this` parameter constraint restricts mutating methods strictly to StateWriter views!
     grantItem(this: InventoryAccessor<StateWriter>, item: Readonly<InventoryItem>): void {
       const next = mergeInventoryItem(this.ctx.readRoot(), this.actorId, item);
       this.ctx.commitRoot(next, { source: 'inventory.grant' });
     }
   }

   // Top-level facade provides clean chained secondary namespaces with zero global pollution:
   // readView.inventory(elenaId).hasItem(keyId);       // ✅ Compiles
   // readView.inventory(elenaId).grantItem(potion);    // 🚫 Compile-time error on read-only view!
   // writeView.inventory(elenaId).grantItem(potion);   // ✅ Compiles
   ```

2. **Cordis Service Extension Boundaries**: Use Cordis `declare module '@deepseek-ai/cordis' { interface Context { ... } }` strictly to register genuine, cohesive lifecycle-managed services—never to attach one-off helper functions onto `ctx`.

### Typed Capabilities & Unforgeable Proof Tokens

Encode runtime invariants ("must run inside a SQLite transaction", "must seal ephemeral tail before turn end", "must pass fast-track safety gate") directly into type signatures:

1. **Hoist Capabilities to the Orchestration Layer**: Never open hidden transactions or acquire locks deep inside leaf helpers, nor rely on implicit `AsyncLocalStorage` magic when explicit capability passing is clear. Acquire the capability handle at the orchestration boundary and pass it explicitly into accessors.
2. **Enforce Terminal Actions via Unforgeable Proof Tokens**: Use private fields (`#brand`) and `private constructor` so only the terminal operation can mint the return token:

   ```ts
   export class Committed<T> {
     readonly #proof = true;
     private constructor(readonly value: T) {}

     /** @internal Restricted to SqliteTx.commit */
     static mint<T>(txToken: symbol, expected: symbol, value: T): Committed<T> {
       if (txToken !== expected) throw new Error('Forged commit token');
       return new Committed(value);
     }
   }

   // Every code path returning Promise<Committed<Receipt>> is statically forced to commit the tx
   export async function importBundle(db: SqliteDb, archive: VerifiedArchive): Promise<Committed<ImportReceipt>> {
     return db.withTransaction(async (tx) => {
       const receipt = await persistArchive(tx, archive);
       return tx.commit(receipt);
     });
   }
   ```

### Typestate Pattern: Decoupling Multi-Phase Stateful Flows

When an async workflow accumulates scattered `let foo: Foo | undefined` mutable variables across preparation, execution, retry, and rollback phases, model each phase as a distinct **Typed State Node (`Flow<S>`) + Discriminated Transition Union**:

- Store phase-specific payloads directly inside `readonly state: S` so data valid only in `Verifying` physically does not exist in `Preparing`.
- Confine branching logic inside each phase's transition method so the top-level driver reads as a crystal-clear state topology loop.
- **Pragmatic Restraint**: Reserve Typestate for genuine multi-phase protocols, retry/rollback state machines, or strict lifecycle ordering. Write simple linear async sequences directly.

```ts
export interface Preparing { readonly rawArchive: Uint8Array }
export interface Classified { readonly manifest: PackageManifest; readonly track: 'fast-data' | 'full-cordis' }
export interface AwaitingTrust { readonly manifest: PackageManifest; readonly codeEntries: readonly string[] }

export type ClassifyTransition =
  | { readonly kind: 'admitted-fast'; readonly flow: ImportFlow<Classified> }
  | { readonly kind: 'requires-approval'; readonly flow: ImportFlow<AwaitingTrust> }
  | { readonly kind: 'rejected'; readonly reason: SecurityViolation };

export class ImportFlow<S> {
  constructor(
    readonly ctx: ImportSharedCtx,
    readonly state: S,
  ) {}

  classify(this: ImportFlow<Preparing>): ClassifyTransition {
    // Branching localized; downstream phases receive exact narrowed payloads without optional unwrapping
    /* ... */
  }
}
```

### Polymorphism Dispatch Ladder

Do not reflexively build deep OOP inheritance hierarchies or over-parameterized generic classes. Choose dispatch mechanisms from lightest to heaviest:

1. **Closed, Finite Set → Discriminated Union + Exhaustive `switch`**: Zero class indirection, effortless JSON serialization, full TypeScript control-flow narrowing.
2. **Static Capability Reuse → Narrow Structural Interfaces at Function/Accessor Boundaries**: e.g., `<R extends SessionReader>` on an accessor. Never let generic parameters infect long-lived top-level Cordis services.
3. **Open Runtime Plugin Seams → Reversible Cordis Registry**: Register implementations via `ctx.effect()` / disposer callbacks (`() => void`) so dynamic plugin unmounting cleanly unwinds all registrations without memory or state leaks.

---

## 4. Async, Concurrency & Error Handling

### Flat Control Flow, Cooperative Cancellation & Reversible Effects

- **Guard Clauses Over Nesting**: Use early returns and type-narrowing guards to keep the happy path flat and unindented.
- **Mandatory `AbortSignal` Propagation**: Every async I/O, stream consumer, timer, or RPC boundary must accept `signal: AbortSignal`, check `signal.throwIfAborted()` at phase boundaries, and forward `signal` to downstream calls.
- **Reversible Cordis Lifecycle**: Every event listener, slot registration, timer, or projection handle acquired by a plugin must be tied to its Cordis fiber disposal so HMR and dynamic plugin toggling leave zero dangling side effects.

### Event-Loop Interleaving & State Ownership Discipline

Single-threaded JavaScript is **not** free of concurrency bugs—**every `await` is a suspension point across which external events, WebSocket frames, cancellations, or sibling turns can mutate shared state**:

- **Never Read-Await-Mutate Shared State**: Capture an immutable snapshot *before* `await`, perform async I/O without holding assumptions about mutable fields, and commit post-`await` updates via compare-and-set (`expectedRevision`), append-only `Session.append()`, or a single-owner async command queue.
- **Pure Synchronous Projection Folds**: `dsh-session-projection` `apply(state, event)` functions must be 100% pure, synchronous, and return the exact `state` reference unchanged (`Object.is`) when an event does not affect the domain—preventing spurious downstream UI re-renders.

### Layered Error Handling

- **Result Unions vs. Structured Domain Errors**:
  - For expected boundary outcomes (RPC calls, user input parsing, partial patch warnings), return explicit discriminated results (`{ readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E }`).
  - For exceptional failures, throw structured `Error` subclasses carrying a stable machine-routable `readonly code: string` and preserving causal chains via `{ cause: originalError }`—never route error handling by regex-matching human error message strings.
- **Document Failure Conditions**: Public functions that throw or return failure unions must document `@throws` / failure codes in JSDoc.
- **Never Swallow Errors & Ban Non-Null Assertions (`!`)**: Empty `catch {}` blocks and postfix `!` assertions (`map.get(k)!`) are strictly banned. Narrow explicitly or use an explicit assertion helper (`invariant(value !== undefined, 'clear invariant reason')`).

---

## 5. Implementation Hygiene & Comments

### Trust Proven Platform & Ecosystem Primitives

- **Prefer Standard Web/Node & Platform Primitives Over Hand-Rolled Hacks**: Use `Object.hasOwn`, `structuredClone`, `URL`, Web `ReadableStream`, `Intl`, `zod`, and `@deepseek-ai/dsh-*` platform primitives (`dsh-util-values` `deepFreeze`, `dsh-client-store`, `dsh-client-ui-slots`) rather than reinventing ad-hoc utilities or regex parsers for structured grammars (use proper state-machine/AST parsers for XML and expressions).

### Governing Magic Values

Evaluate literal constants against four tiers:

1. **One-off Test Fixtures**: Values used once in a single test may be written inline.
2. **Self-Evident Trivial Constants**: Universal invariants (`0`, `1`, `''`) may be written directly.
3. **Tunable Parameters**: User- or profile-tunable settings belong in Cordis `Config` schemas (`@deepseek-ai/schemastery` / `zod`) with explicit defaults.
4. **Fixed Domain/Protocol Constants**: Non-configurable protocol literals (event names, magic bytes, limits) must be named `const` exports.

### High-Signal Comments

Comments transfer critical context that types and names alone cannot express:

1. **Concise & Selective**: Comment only non-obvious invariants (e.g., KV cache prefix stability, `dsh` surface replacement rules), edge cases, or subtle trade-offs; never narrate what the code visibly does.
2. **Write for Future Maintainers, Not as a Changelog**: Explain *why the current code behaves as it does*, never the history of discarded attempts or private chat discussions.
   - **Bad 🚫**: *"We used RFC 6902 earlier, switched to Merge Patch after discussion."*
   - **Good ✅**: *"Homomorphic recursive merge matches `<current_state>` tree shape and commutes across multi-step turn commits (RFC 7396 + `$delta`)."*
3. **Cite Authoritative Sources**: Link directly to RFCs, specifications, upstream `dsh` package contracts, or issue records.

---

## 6. Testing & Verification Workflow

### Test Organization & Boundaries

- **Placement & Granularity**: Isolate white-box unit tests in `<module>/tests.ts` (or `<module>.test.ts`) rather than mixing test code into production modules; place cross-package black-box integration tests under `tests/`. Group tests by cohesive domain capability rather than scattering ad-hoc files.
- **Test Observable Contracts, Not Implementation Details**: Assert externally observable behavior—byte-level `deriveMessages()` prefix stability across turns, state merge algebraic laws, streaming XML parser chunk-boundary invariance, and security gate rejections—rather than mocking internal private helpers.
- **Parallel Test Isolation**: Vitest runs suites concurrently—never mutate `process.env`, global singletons, or shared filesystem paths across tests. Inject configuration and temporary directories explicitly per test context.

### Pre-Delivery Verification Loop

Writing code is not completing the task. Before finishing any code change, run and pass all checks in order:

1. `pnpm run typecheck` (zero TypeScript compiler errors across all workspace packages)
2. `pnpm run lint` (zero linter warnings or errors)
3. `pnpm run format` (enforce canonical formatting)
4. `pnpm run test` (all affected unit and integration tests pass)

---

## 7. Documentation Governance (`docs/` vs. `agent-workspace/`)

Maintain a strict boundary between authoritative repository documentation and transient agent working notes:

- **Evergreen Public Documentation (`docs/`)**: Never treat `docs/` as a conversation log or changelog. Write every file in `docs/` as a timeless, authoritative specification of the current architecture—omit version history noise, discarded alternatives from chat sessions, and dated diary entries.
- **Separation of Abstraction Levels**:
  - `docs/arch/` — High-level architectural blueprints, system topology, invariants, boundaries, and conceptual models. **Do not put code snippets or implementation schemas in `docs/arch/`.**
  - `docs/roadmap/` — Strategic milestones, scope boundaries, and observable acceptance criteria. **Do not put code snippets in `docs/roadmap/`.**
  - `docs/plan/` — Concrete engineering implementation plans containing exact TypeScript interfaces, data schemas, state-machine specifications, and file-level tasks.
- **Transient Agent Scratchpad (`agent-workspace/`)**: Place all temporary AI-to-human or AI-to-subagent discussion drafts, exploratory benchmarks, and session handoff notes inside `agent-workspace/`, never inside `docs/`.

