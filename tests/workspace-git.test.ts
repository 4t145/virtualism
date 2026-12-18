import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Context } from '@deepseek-ai/cordis';
import type {
  Agent,
  AgentHandle,
  AgentRegistry,
  CreateAgentOptions,
  ResumeAgentOptions,
} from '@deepseek-ai/dsh-agent';
import type { ContentBlock, UserMessage } from '@deepseek-ai/dsh-llm';
import type {
  SessionEvent,
  SessionHeader,
  SessionId,
  SessionLogOffset,
  SessionSeq,
} from '@deepseek-ai/dsh-session';
import type { Session } from '@deepseek-ai/dsh-session-store';
import type { ToolRunContext } from '@deepseek-ai/dsh-tools';
import { afterEach, describe, expect, it } from 'vitest';
import {
  registerAssetsRpcAndFetchRoutes,
  VirtualismAssetsService,
  VirtualismDbService,
  VirtualismRpcRouter,
} from '../packages/assets/src/index.ts';
import VirtualismPromptsService from '../packages/prompt-composer/src/index.ts';
import {
  parseLayerId,
  parseWorkspaceRelPath,
  VIRTUALISM_RPC_SCHEMAS,
} from '../packages/shared/src/index.ts';
import {
  SandboxScriptRunner,
  STUDIO_EDIT_FILE_TOOL_NAME,
  STUDIO_WRITE_FILE_TOOL_NAME,
  VirtualismStudioAgent,
} from '../packages/state-mechanics/src/index.ts';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const requireFromState = createRequire(
  realpathSync(join(REPO_ROOT, 'packages/state-mechanics/package.json')),
);

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

interface RuntimeTestDeps {
  readonly ContextCtor: new () => Context;
  readonly SessionStorePlugin: Parameters<Context['plugin']>[0];
  readonly SessionProjectionRegistryPlugin: Parameters<Context['plugin']>[0];
  readonly SessionClass: {
    readonly fromData: (data: unknown, opts: { readonly mode: 'create' }) => Session;
  };
  readonly SESSION_FORMAT_VERSION: number;
  readonly SessionLogOffsetFn: (n: number) => SessionLogOffset;
  readonly createUserMessage: (input: {
    readonly content: readonly ContentBlock[];
    readonly source: { readonly kind: 'user' };
  }) => UserMessage;
  readonly agentEvents: (
    ctx: Context,
    agent: Agent,
  ) => {
    readonly serial: (event: string, payload: Record<string, unknown>) => Promise<void>;
    readonly emit: (event: string, payload: Record<string, unknown>) => void;
    readonly waterfall: <R>(
      event: string,
      payload: Record<string, unknown>,
      fallback: () => Promise<R>,
    ) => Promise<R>;
  };
}

function loadRuntimeTestDeps(): RuntimeTestDeps {
  const cordis = requireFromState('@deepseek-ai/cordis') as {
    readonly Context: new () => Context;
  };
  const dshAgent = requireFromState('@deepseek-ai/dsh-agent') as {
    readonly agentEvents: RuntimeTestDeps['agentEvents'];
  };
  const dshLlm = requireFromState('@deepseek-ai/dsh-llm') as {
    readonly createUserMessage: RuntimeTestDeps['createUserMessage'];
  };
  const dshSession = requireFromState('@deepseek-ai/dsh-session') as {
    readonly SESSION_FORMAT_VERSION: number;
    readonly SessionLogOffset: (n: number) => SessionLogOffset;
  };
  const dshSessionStore = requireFromState('@deepseek-ai/dsh-session-store') as {
    readonly default: Parameters<Context['plugin']>[0];
    readonly Session: RuntimeTestDeps['SessionClass'];
  };
  const dshSessionProjection = requireFromState('@deepseek-ai/dsh-session-projection') as {
    readonly default: Parameters<Context['plugin']>[0];
  };

  return {
    ContextCtor: cordis.Context,
    SessionStorePlugin: dshSessionStore.default,
    SessionProjectionRegistryPlugin: dshSessionProjection.default,
    SessionClass: dshSessionStore.Session,
    SESSION_FORMAT_VERSION: dshSession.SESSION_FORMAT_VERSION,
    SessionLogOffsetFn: dshSession.SessionLogOffset,
    createUserMessage: dshLlm.createUserMessage,
    agentEvents: dshAgent.agentEvents,
  };
}

function createInMemorySession(deps: RuntimeTestDeps, id: SessionId): Session {
  const header: SessionHeader = Object.freeze({
    version: deps.SESSION_FORMAT_VERSION,
    id,
    createdAt: Date.now(),
    isSeeded: false,
  }) as SessionHeader;
  const log: SessionEvent[] = [];
  const stateCache = new Map<object, { seq: number; value: unknown }>();

  const readonlyView = {
    header,
    inheritedEventCount: deps.SessionLogOffsetFn(0),
    get seq(): SessionLogOffset {
      return deps.SessionLogOffsetFn(log.length);
    },
    get isEmpty(): boolean {
      return log.length === 0;
    },
    async readEvents(
      fromSeq: SessionLogOffset = deps.SessionLogOffsetFn(0),
      toSeqExclusive: SessionLogOffset = deps.SessionLogOffsetFn(log.length),
    ): Promise<readonly SessionEvent[]> {
      return Object.freeze(log.slice(fromSeq, toSeqExclusive));
    },
    eventAt(seq: SessionSeq): SessionEvent | undefined {
      return log[seq];
    },
    snapshotEvents(
      fromSeq: SessionLogOffset = deps.SessionLogOffsetFn(0),
      toSeqExclusive: SessionLogOffset = deps.SessionLogOffsetFn(log.length),
    ): readonly SessionEvent[] {
      return Object.freeze(log.slice(fromSeq, toSeqExclusive));
    },
    evaluateState<S>(def: {
      readonly init: (h: SessionHeader, inherited: SessionLogOffset) => S;
      readonly apply: (s: S, e: SessionEvent) => S;
    }): S {
      let entry = stateCache.get(def);
      if (entry === undefined) {
        entry = { seq: 0, value: def.init(header, deps.SessionLogOffsetFn(0)) };
        stateCache.set(def, entry);
      }
      let current = entry.value as S;
      while (entry.seq < log.length) {
        const evt = log[entry.seq];
        if (evt !== undefined) {
          current = def.apply(current, evt);
        }
        entry.seq += 1;
      }
      entry.value = current;
      return current;
    },
    async fork(): Promise<never> {
      throw new Error('fork unsupported in test shim');
    },
  };

  return deps.SessionClass.fromData(
    {
      ...readonlyView,
      append(events: readonly SessionEvent[]): void {
        log.push(...events);
      },
      async flush(): Promise<void> {
        // no-op
      },
      async close(): Promise<void> {
        // no-op
      },
      readonlyView() {
        return readonlyView;
      },
    },
    { mode: 'create' },
  );
}

function createScopedAgentRegistry(ctx: Context, deps: RuntimeTestDeps) {
  const agents = new Map<SessionId, Agent>();
  const detachers: Array<() => void> = [];

  const registry = {
    async create(createOpts: CreateAgentOptions): Promise<AgentHandle> {
      const session = createInMemorySession(deps, createOpts.sessionId);
      const detach = ctx.sessions.enter(session);
      detachers.push(detach);
      ctx.sessions.announce(session);

      const agent = {
        id: session.id,
        session,
        ctx,
        options: createOpts.agentOptions ?? {},
        model: {
          select: () => undefined,
        },
        steer: () => undefined,
        inject: () => undefined,
      } as unknown as Agent;

      agents.set(session.id, agent);
      const commit = await createOpts.setup?.(agent.ctx, agent);
      commit?.commit();

      await deps.agentEvents(ctx, agent).serial('agent/created', {
        source: 'startup',
      });

      return {
        agent,
        release: () => undefined,
      } as unknown as AgentHandle;
    },
    async resume(resumeOpts: ResumeAgentOptions): Promise<AgentHandle> {
      const existing = agents.get(resumeOpts.resumeSessionId);
      if (existing === undefined) {
        throw new Error(`Session "${resumeOpts.resumeSessionId}" not found`);
      }
      return {
        agent: existing,
        release: () => undefined,
      } as unknown as AgentHandle;
    },
  } as unknown as AgentRegistry;

  return {
    registry,
    agents,
    detachAll() {
      for (const fn of detachers) {
        fn();
      }
    },
  };
}

function makeToolExec(ctx: Context, agent: Agent, callId: string, name: string): ToolRunContext {
  return {
    ctx,
    agent,
    callId,
    name,
    args: {},
    signal: new AbortController().signal,
    concludeTurn: () => undefined,
  } as unknown as ToolRunContext;
}

describe('Cross-Package Host Git + Studio Agent Auto-Snapshot E2E', () => {
  it('auto-commits pre-ai and ai-turn snapshots against real host git via prompt-composer lifecycle hooks, including aborted-turn idle cleanup and 1-call restore', async () => {
    const deps = loadRuntimeTestDeps();
    const rootDir = createTempDir('virtualism-e2e-git-root-');
    const sessionsDir = createTempDir('virtualism-e2e-git-sessions-');
    const ctx = new deps.ContextCtor();
    Reflect.set(ctx, 'systemPrompt', {
      section: () => () => undefined,
    });

    await ctx.plugin(deps.SessionStorePlugin).await();
    await ctx.plugin(deps.SessionProjectionRegistryPlugin).await();
    await ctx.plugin(VirtualismPromptsService).await();

    const db = new VirtualismDbService(ctx, { dbPath: ':memory:' });
    const rpc = new VirtualismRpcRouter(ctx);
    const assets = new VirtualismAssetsService(ctx, {
      db,
      rootDir,
      watchWorkspace: false,
    });
    registerAssetsRpcAndFetchRoutes(ctx, rpc, assets);

    const agentReg = createScopedAgentRegistry(ctx, deps);

    try {
      const studio = new VirtualismStudioAgent({
        assets,
        prompts: ctx.virtualismPrompts,
        sessions: ctx.sessions,
        agents: agentReg.registry,
        sandboxRunner: new SandboxScriptRunner(),
        sessionCwd: sessionsDir,
      });
      ctx.virtualismPrompts.registerStudioAgentHooks(studio.lifecycleHooks);

      const projectId = parseLayerId('e2e-git-story');
      await assets.createWorkspaceUnit({
        scope: 'project',
        id: projectId,
        title: 'E2E Git Story',
        template: 'blank',
      });
      await assets.writeWorkspaceTextFile({
        scope: 'project',
        ownerId: projectId,
        relPath: parseWorkspaceRelPath('prompts/lore.md'),
        content: '---\nslot: body\ntitle: Lore\n---\nBaseline committed lore.\n',
      });

      const signal = new AbortController().signal;
      await rpc.dispatch('workspaceGit/init', { scope: 'project', ownerId: projectId }, signal);

      // User makes a manual uncommitted edit before invoking Studio Agent
      await assets.writeWorkspaceTextFile({
        scope: 'project',
        ownerId: projectId,
        relPath: parseWorkspaceRelPath('prompts/lore.md'),
        content: '---\nslot: body\ntitle: Lore\n---\nUser manual unsaved edit.\n',
      });

      const created = await studio.createSession({ activeProjectId: projectId }, signal);
      const agent = agentReg.agents.get(created.sessionId);
      expect(agent).toBeDefined();
      if (agent === undefined) {
        throw new Error('Expected Studio agent');
      }

      // Turn 1: real prompt-composer pre-step + Studio tools + agent/turn-stopping
      const userMsg = deps.createUserMessage({
        content: [{ type: 'text', text: 'Rewrite lore tone and add guild rules' }],
        source: { kind: 'user' },
      });
      await deps.agentEvents(ctx, agent).waterfall(
        'agent/pre-step',
        {
          messages: [userMsg],
          turn: 1,
          step: 1,
          signal,
          modelSelection: { provider: 'mock', model: 'mock-1' },
        },
        async () => ({ kind: 'enter' as const, messages: [userMsg] }),
      );

      const editResult = await studio.tools.editFileTool.execute(
        {
          path: 'prompts/lore.md',
          oldText: 'User manual unsaved edit.',
          newText: 'AI refined gothic lore.',
        },
        makeToolExec(ctx, agent, 'tc-e2e-1', STUDIO_EDIT_FILE_TOOL_NAME),
      );
      expect(editResult).toMatchObject({ ok: true });

      const writeResult = await studio.tools.writeFileTool.execute(
        {
          path: 'prompts/guild.md',
          content: '---\nslot: body\ntitle: Guild\n---\nGuild rules drafted by AI.\n',
        },
        makeToolExec(ctx, agent, 'tc-e2e-2', STUDIO_WRITE_FILE_TOOL_NAME),
      );
      expect(writeResult).toMatchObject({ ok: true });

      // Trigger real Cordis serial `agent/turn-stopping`
      await deps.agentEvents(ctx, agent).serial('agent/turn-stopping', {
        turn: 1,
        signal,
      });

      const statusTurn1 = VIRTUALISM_RPC_SCHEMAS['workspaceGit/getStatus'].response.parse(
        await rpc.dispatch(
          'workspaceGit/getStatus',
          { scope: 'project', ownerId: projectId },
          signal,
        ),
      );
      expect(statusTurn1.kind).toBe('ready');
      if (statusTurn1.kind !== 'ready') {
        throw new Error('Expected ready Git status');
      }
      expect(statusTurn1.dirty).toBe(false);
      expect(statusTurn1.recentCommits).toHaveLength(3);
      const [ai1, preAi1, init1] = statusTurn1.recentCommits;
      expect(ai1?.snapshotKind).toBe('ai-turn');
      expect(ai1?.subject).toBe('[AI] Rewrite lore tone and add guild rules');
      expect(ai1?.studioSessionId).toBe(created.sessionId);
      expect(ai1?.studioTurn).toBe(1);
      expect(ai1?.preTurnBaseSha).toBe(preAi1?.sha);
      expect(preAi1?.snapshotKind).toBe('pre-ai');
      expect(init1?.snapshotKind).toBe('init');

      // Turn 2: simulate an ABORTED turn (mutates file in step 1, skips turn-stopping, emits agent/status: idle)
      const turn2Msg = deps.createUserMessage({
        content: [{ type: 'text', text: 'Add aborted draft note' }],
        source: { kind: 'user' },
      });
      await deps.agentEvents(ctx, agent).waterfall(
        'agent/pre-step',
        {
          messages: [turn2Msg],
          turn: 2,
          step: 1,
          signal,
          modelSelection: { provider: 'mock', model: 'mock-1' },
        },
        async () => ({ kind: 'enter' as const, messages: [turn2Msg] }),
      );
      await studio.tools.writeFileTool.execute(
        {
          path: 'prompts/partial.md',
          content: '---\nslot: body\ntitle: Partial\n---\nPartial work before user abort.\n',
        },
        makeToolExec(ctx, agent, 'tc-e2e-3', STUDIO_WRITE_FILE_TOOL_NAME),
      );
      // Emit idle directly without turn-stopping -> flushes post-turn snapshot asynchronously
      deps.agentEvents(ctx, agent).emit('agent/status', { status: 'idle' });
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 250));

      const statusTurn2 = VIRTUALISM_RPC_SCHEMAS['workspaceGit/getStatus'].response.parse(
        await rpc.dispatch(
          'workspaceGit/getStatus',
          { scope: 'project', ownerId: projectId },
          signal,
        ),
      );
      expect(statusTurn2.kind).toBe('ready');
      if (statusTurn2.kind === 'ready') {
        expect(statusTurn2.dirty).toBe(false);
        expect(statusTurn2.recentCommits[0]?.snapshotKind).toBe('ai-turn');
        expect(statusTurn2.recentCommits[0]?.subject).toBe('[AI] Add aborted draft note');
        expect(statusTurn2.recentCommits[0]?.studioTurn).toBe(2);
      }

      // 1-call RPC restore using Turn 1's preTurnBaseSha restores exact pre-AI state (user manual edit!)
      const restoreOut = VIRTUALISM_RPC_SCHEMAS['workspaceGit/restore'].response.parse(
        await rpc.dispatch(
          'workspaceGit/restore',
          {
            scope: 'project',
            ownerId: projectId,
            targetSha: ai1?.preTurnBaseSha ?? '',
          },
          signal,
        ),
      );
      expect(restoreOut.restored).toBe(true);
      const unitDir = assets.workspace.resolveUnitDirectory('project', projectId);
      expect(readFileSync(join(unitDir, 'prompts/lore.md'), 'utf8')).toContain(
        'User manual unsaved edit.',
      );
      expect(existsSync(join(unitDir, 'prompts/guild.md'))).toBe(false);
      expect(existsSync(join(unitDir, 'prompts/partial.md'))).toBe(false);
    } finally {
      agentReg.detachAll();
      await ctx.fiber.dispose();
    }
  });
});
