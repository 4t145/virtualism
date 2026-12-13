import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import {
  type Agent,
  type AgentHandle,
  type AgentRegistry,
  agentEvents,
  type CreateAgentOptions,
  type ResumeAgentOptions,
} from '@deepseek-ai/dsh-agent';
import { createUserMessage, type ImageBlock } from '@deepseek-ai/dsh-llm';
import { extractTextContent } from '@deepseek-ai/dsh-llm/message';
import {
  SESSION_FORMAT_VERSION,
  type SessionEvent,
  type SessionHeader,
  SessionId,
  SessionLogOffset,
  type SessionSeq,
} from '@deepseek-ai/dsh-session';
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection';
import SessionStore, { appendPluginRecord, Session } from '@deepseek-ai/dsh-session-store';
import type { ToolRunContext } from '@deepseek-ai/dsh-tools';
import VirtualismPromptsService from '@virtualism/prompt-composer';
import {
  type CasSha256,
  DomainError,
  formatCasAssetUri,
  type ImageGenConfigSnapshot,
  type ImageGenGenerateInput,
  type LayerId,
  type MediaAssetSummary,
  PLUGIN_RECORD_TYPES,
  type PromptLayerDef,
  parseCasSha256,
  parseLayerId,
  parsePromptLayerDef,
  parseScenarioId,
  VIRTUALISM_RPC_SCHEMAS,
  type VirtualismAssetsServiceFace,
  type VirtualismImageGenFace,
  type VirtualismRpcHandler,
  type VirtualismRpcRegistryFace,
} from '@virtualism/shared';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { VirtualismMechanicsRegistry } from '../mechanics.ts';
import { createVirtualismWorldStateProjection } from '../projection.ts';
import { registerStudioRpcHandlers } from '../rpc-handlers.ts';
import { SandboxScriptRunner } from '../sandbox.ts';
import {
  buildStudioArchitectSystemPrompt,
  STUDIO_DELETE_LAYER_TOOL_NAME,
  STUDIO_DESIGN_FRONTEND_TOOL_NAME,
  STUDIO_GENERATE_IMAGE_TOOL_NAME,
  STUDIO_INSPECT_WORKSPACE_TOOL_NAME,
  STUDIO_READ_LAYER_TOOL_NAME,
  STUDIO_TEST_MECHANIC_TOOL_NAME,
  STUDIO_TOOL_NAMES,
  STUDIO_UPSERT_LAYER_TOOL_NAME,
  VirtualismStudioAgent,
} from '../studio-agent.ts';
import {
  COMMIT_TURN_EFFECTS_TOOL_NAME,
  createVirtualismTools,
  RENDER_A2UI_TOOL_NAME,
  RESOLVE_MECHANIC_TOOL_NAME,
} from '../tools.ts';

function createInMemorySession(id: SessionId): Session {
  const header: SessionHeader = Object.freeze({
    version: SESSION_FORMAT_VERSION,
    id,
    createdAt: Date.now(),
    isSeeded: false,
  });
  const log: SessionEvent[] = [];
  const stateCache = new Map<object, { seq: number; value: unknown }>();

  const readonlyView = {
    header,
    inheritedEventCount: SessionLogOffset(0),
    get seq(): SessionLogOffset {
      return SessionLogOffset(log.length);
    },
    get isEmpty(): boolean {
      return log.length === 0;
    },
    async readEvents(
      fromSeq: SessionLogOffset = SessionLogOffset(0),
      toSeqExclusive: SessionLogOffset = SessionLogOffset(log.length),
    ): Promise<readonly SessionEvent[]> {
      return Object.freeze(log.slice(fromSeq, toSeqExclusive));
    },
    eventAt(seq: SessionSeq): SessionEvent | undefined {
      return log[seq];
    },
    snapshotEvents(
      fromSeq: SessionLogOffset = SessionLogOffset(0),
      toSeqExclusive: SessionLogOffset = SessionLogOffset(log.length),
    ): readonly SessionEvent[] {
      return Object.freeze(log.slice(fromSeq, toSeqExclusive));
    },
    evaluateState<S>(def: {
      readonly init: (h: SessionHeader, inherited: SessionLogOffset) => S;
      readonly apply: (s: S, e: SessionEvent) => S;
    }): S {
      let entry = stateCache.get(def);
      if (entry === undefined) {
        entry = { seq: 0, value: def.init(header, SessionLogOffset(0)) };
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

  return Session.fromData(
    {
      header,
      inheritedEventCount: SessionLogOffset(0),
      get seq(): SessionLogOffset {
        return SessionLogOffset(log.length);
      },
      get isEmpty(): boolean {
        return log.length === 0;
      },
      readEvents: readonlyView.readEvents,
      eventAt: readonlyView.eventAt,
      snapshotEvents: readonlyView.snapshotEvents,
      evaluateState: readonlyView.evaluateState,
      fork: readonlyView.fork,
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

interface InMemoryAssetsHarness {
  readonly service: VirtualismAssetsServiceFace;
  readonly layers: Map<LayerId, PromptLayerDef>;
  readonly putCasBlob: (
    bytes: Uint8Array,
    mimeType: string,
    label: string,
    tags?: readonly string[],
  ) => MediaAssetSummary;
}

function createInMemoryAssets(): InMemoryAssetsHarness {
  const layers = new Map<LayerId, PromptLayerDef>();
  const casBlobs = new Map<CasSha256, { readonly bytes: Uint8Array; readonly mimeType: string }>();
  const mediaIndex = new Map<CasSha256, MediaAssetSummary>();

  const putCasBlob = (
    bytes: Uint8Array,
    mimeType: string,
    label: string,
    tags: readonly string[] = [],
  ): MediaAssetSummary => {
    const sha256 = parseCasSha256(createHash('sha256').update(bytes).digest('hex'));
    casBlobs.set(sha256, { bytes, mimeType });
    const summary: MediaAssetSummary = {
      sha256,
      uri: formatCasAssetUri(sha256),
      mimeType,
      sizeBytes: bytes.byteLength,
      label,
      tags: [...tags],
      createdAtMs: Date.now(),
    };
    mediaIndex.set(sha256, summary);
    return summary;
  };

  const service: VirtualismAssetsServiceFace = {
    listAssets() {
      return {
        packages: [],
        layers: [...layers.values()],
        pendingCodeTrust: [],
        media: [...mediaIndex.values()],
      };
    },
    getLayer(id) {
      return layers.get(id);
    },
    listLayers() {
      return [...layers.values()];
    },
    saveLayer(layer) {
      const validated = parsePromptLayerDef(layer);
      layers.set(validated.id, validated);
      return validated;
    },
    saveLayersBatch(batch) {
      const validated = batch.map((item) => parsePromptLayerDef(item));
      for (const item of validated) {
        layers.set(item.id, item);
      }
      return validated;
    },
    deleteLayer(id) {
      return layers.delete(id);
    },
    deleteLayerWithOptions(id, options) {
      const deletedLocalLayerIds: LayerId[] = [];
      if (options?.cascadeProjectLocal === true) {
        for (const [candidateId, candidate] of [...layers.entries()]) {
          if (candidate.ownerProjectId === id && candidateId !== id) {
            layers.delete(candidateId);
            deletedLocalLayerIds.push(candidateId);
          }
        }
      }
      const deleted = layers.delete(id);
      return { deleted, deletedLocalLayerIds };
    },
    async readCasAsset(sha256) {
      return casBlobs.get(sha256);
    },
    async listMediaAssets() {
      return [...mediaIndex.values()];
    },
    async approveCodeTrust() {
      throw new Error('not implemented');
    },
    async exportBundle() {
      throw new Error('not implemented');
    },
  };

  return { service, layers, putCasBlob };
}

function createInMemoryRpcRegistry(): VirtualismRpcRegistryFace {
  const routes = new Map<
    string,
    {
      readonly reqSchema: z.ZodType<unknown>;
      readonly resSchema: z.ZodType<unknown>;
      readonly handler: VirtualismRpcHandler<unknown, unknown>;
    }
  >();

  return {
    register<Req, Res>(
      endpoint: string,
      reqSchema: z.ZodType<Req>,
      resSchema: z.ZodType<Res>,
      handler: VirtualismRpcHandler<Req, Res>,
    ): () => void {
      routes.set(endpoint, {
        reqSchema,
        resSchema,
        handler: handler as VirtualismRpcHandler<unknown, unknown>,
      });
      return () => {
        routes.delete(endpoint);
      };
    },
    async dispatch(endpoint: string, payload: unknown, signal: AbortSignal): Promise<unknown> {
      const entry = routes.get(endpoint);
      if (entry === undefined) {
        throw new DomainError('RPC_NOT_FOUND', `Unknown endpoint "${endpoint}"`);
      }
      const parsedReq = entry.reqSchema.parse(payload);
      const rawRes = await entry.handler(parsedReq, signal);
      return entry.resSchema.parse(rawRes);
    },
    listEndpoints(): readonly string[] {
      return [...routes.keys()].sort();
    },
  };
}

interface FakeAgentRegistryHarness {
  readonly registry: AgentRegistry;
  readonly agents: Map<SessionId, Agent>;
  readonly selectedModels: Map<SessionId, { readonly provider: string; readonly model: string }>;
  readonly detachAll: () => void;
}

function createFakeAgentRegistry(
  ctx: Context,
  options?: Readonly<{ readonly emitAgentCreated?: boolean }>,
): FakeAgentRegistryHarness {
  const agents = new Map<SessionId, Agent>();
  const selectedModels = new Map<
    SessionId,
    { readonly provider: string; readonly model: string }
  >();
  const detachers: Array<() => void> = [];

  const makeAgent = (session: Session): Agent => ({
    id: session.id,
    options: {},
    session,
    model: {
      current: () => selectedModels.get(session.id),
      select: (sel: { readonly provider: string; readonly model: string }) => {
        selectedModels.set(session.id, sel);
      },
    },
    inbox: {
      nextTurn: [],
      nextStep: [],
      clear: () => {
        // no-op
      },
      append: () => {
        // no-op
      },
      prepend: () => {
        // no-op
      },
      replace: () => false,
      remove: () => false,
      splice: () => [],
    },
    status: 'running',
    ctx,
    cancel: () => {
      // no-op
    },
    whenIdle: async () => {
      // no-op
    },
    runMaintenance: async (task) => task(new AbortController().signal),
    send: () => {
      // no-op
    },
    followup: () => {
      // no-op
    },
    steer: () => {
      // no-op
    },
    inject: () => {
      // no-op
    },
  });

  const registry = {
    async create(createOpts: CreateAgentOptions): Promise<AgentHandle> {
      const session = createInMemorySession(createOpts.sessionId);
      const detach = ctx.sessions.enter(session);
      detachers.push(detach);
      ctx.sessions.announce(session);

      const agent = makeAgent(session);
      agents.set(session.id, agent);

      const commit = await createOpts.setup?.(agent.ctx, agent);
      commit?.commit();

      if (options?.emitAgentCreated !== false) {
        await agentEvents(ctx, agent).serial('agent/created', {
          source: 'startup',
        });
      }

      return {
        agent,
        release: () => {
          // no-op
        },
      } as unknown as AgentHandle;
    },
    async resume(resumeOpts: ResumeAgentOptions): Promise<AgentHandle> {
      const existing = agents.get(resumeOpts.resumeSessionId);
      if (existing === undefined) {
        throw new Error(`Persisted session "${resumeOpts.resumeSessionId}" does not exist`);
      }
      return {
        agent: existing,
        release: () => {
          // no-op
        },
      } as unknown as AgentHandle;
    },
  } as unknown as AgentRegistry;

  return {
    registry,
    agents,
    selectedModels,
    detachAll: () => {
      for (const fn of detachers) {
        fn();
      }
    },
  };
}

function makeToolExec(
  ctx: Context,
  agent: Agent,
  callId: string,
  name: string,
  args: unknown,
): ToolRunContext {
  return {
    ctx,
    agent,
    callId,
    name,
    args,
    signal: new AbortController().signal,
    concludeTurn: () => {
      // no-op
    },
  } as unknown as ToolRunContext;
}

interface CapturedSystemPromptSection {
  readonly name: string;
  readonly order: number;
  readonly complete?: boolean;
  readonly interpolate?: boolean;
  readonly text: () => string;
}

async function bootBaseContext(): Promise<{
  readonly ctx: Context;
  readonly registeredSections: CapturedSystemPromptSection[];
}> {
  const ctx = new Context();
  const registeredSections: CapturedSystemPromptSection[] = [];
  Reflect.set(ctx, 'systemPrompt', {
    section(def: CapturedSystemPromptSection) {
      registeredSections.push(def);
      return () => {
        const idx = registeredSections.indexOf(def);
        if (idx !== -1) {
          registeredSections.splice(idx, 1);
        }
      };
    },
  });
  await ctx.plugin(SessionStore).await();
  await ctx.plugin(SessionProjectionRegistry).await();
  await ctx.plugin(VirtualismPromptsService).await();
  return { ctx, registeredSections };
}

describe('VirtualismStudioAgent, scoped Studio tools, and multimodal hydration', () => {
  it('handles studio/createSession, studio/setWorkspaceContext, projection wire view, and strict tool/prompt isolation', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'vt-studio-agent-test-'));
    const { ctx, registeredSections } = await bootBaseContext();
    const fakeAgents = createFakeAgentRegistry(ctx, { emitAgentCreated: false });

    try {
      const worldStateHandle = await ctx.sessionProjections.register(
        createVirtualismWorldStateProjection(),
      );
      const assets = createInMemoryAssets();
      assets.service.saveLayer(
        parsePromptLayerDef({
          id: parseLayerId('clockwork-atelier'),
          version: '1.0.0',
          title: 'Clockwork Atelier',
          kind: 'vrecipe',
        }),
      );

      const validatedModels: Array<{ readonly provider: string; readonly model: string }> = [];
      const renamedTitles = new Map<SessionId, string>();

      const studioAgent = new VirtualismStudioAgent({
        assets: assets.service,
        prompts: ctx.virtualismPrompts,
        sessions: ctx.sessions,
        agents: fakeAgents.registry,
        sandboxRunner: new SandboxScriptRunner(),
        sessionCwd: join(tempDir, 'studio-cwd'),
        getSessionTitle: () => ({
          rename(session: Session, title: string) {
            renamedTitles.set(session.id, title);
          },
        }),
        validateModelSelection: async (sel) => {
          validatedModels.push(sel);
        },
      });

      const disposeHooks = ctx.virtualismPrompts.registerStudioAgentHooks(
        studioAgent.lifecycleHooks,
      );
      const rpc = createInMemoryRpcRegistry();
      const disposeRpc = registerStudioRpcHandlers(rpc, studioAgent);

      expect(rpc.listEndpoints()).toEqual(['studio/createSession', 'studio/setWorkspaceContext']);

      const signal = new AbortController().signal;

      // Reject incomplete model override
      await expect(
        studioAgent.createSession({ provider: 'deepseek' }, signal),
      ).rejects.toMatchObject({ code: 'INVALID_MODEL_SELECTION' });

      // Create Studio session via RPC without explicit title -> must NOT pin title via rename()
      // so @deepseek-ai/dsh-session-title can auto-derive a distinct title from the first prompt.
      const created = VIRTUALISM_RPC_SCHEMAS['studio/createSession'].response.parse(
        await rpc.dispatch(
          'studio/createSession',
          {
            activeProjectId: 'clockwork-atelier',
            provider: 'deepseek',
            model: 'deepseek-chat',
          },
          signal,
        ),
      );
      expect(created.sessionId).toMatch(/^vt-studio-/);
      expect(created.title).toBe('Studio: Clockwork Atelier');
      expect(validatedModels).toEqual([{ provider: 'deepseek', model: 'deepseek-chat' }]);
      expect(fakeAgents.selectedModels.get(created.sessionId)).toEqual({
        provider: 'deepseek',
        model: 'deepseek-chat',
      });
      expect(renamedTitles.has(created.sessionId)).toBe(false);

      // Whitespace-only title passed directly to createSession also leaves the session unpinned
      const blankTitleCreated = await studioAgent.createSession(
        {
          activeProjectId: parseLayerId('clockwork-atelier'),
          title: '   ',
        },
        signal,
      );
      expect(blankTitleCreated.title).toBe('Studio: Clockwork Atelier');
      expect(renamedTitles.has(blankTitleCreated.sessionId)).toBe(false);

      // Explicit non-empty title DOES pin via sessionTitle.rename()
      const explicitCreated = VIRTUALISM_RPC_SCHEMAS['studio/createSession'].response.parse(
        await rpc.dispatch(
          'studio/createSession',
          {
            activeProjectId: 'clockwork-atelier',
            title: '  Custom Boss Encounter  ',
          },
          signal,
        ),
      );
      expect(explicitCreated.title).toBe('Custom Boss Encounter');
      expect(renamedTitles.get(explicitCreated.sessionId)).toBe('Custom Boss Encounter');

      const studioSession = ctx.sessions.get(created.sessionId);
      expect(studioSession).toBeDefined();
      if (studioSession === undefined) {
        throw new Error('Expected studio session to be entered in SessionStore');
      }
      expect(ctx.virtualismPrompts.isStudioSession(studioSession)).toBe(true);
      const initialLock = ctx.virtualismPrompts.studioSessionStateOf(studioSession);
      expect(initialLock?.activeProjectId).toBe(parseLayerId('clockwork-atelier'));
      expect(initialLock?.focusedLayerId).toBeUndefined();

      // Update workspace context via RPC
      const updated = VIRTUALISM_RPC_SCHEMAS['studio/setWorkspaceContext'].response.parse(
        await rpc.dispatch(
          'studio/setWorkspaceContext',
          {
            sessionId: created.sessionId,
            activeProjectId: 'clockwork-atelier',
            focusedLayerId: 'npc-roster',
          },
          signal,
        ),
      );
      expect(updated).toEqual({ updated: true });
      const updatedLock = ctx.virtualismPrompts.studioSessionStateOf(studioSession);
      expect(updatedLock?.activeProjectId).toBe(parseLayerId('clockwork-atelier'));
      expect(updatedLock?.focusedLayerId).toBe(parseLayerId('npc-roster'));
      expect(updatedLock?.createdAtMs).toBe(initialLock?.createdAtMs);

      // Verify wire snapshot on SessionProjectionRegistry carries virtualismStudioSession
      const wireSnapshot = ctx.sessionProjections.snapshot(studioSession);
      expect(wireSnapshot.values['virtualismStudioSession']).toEqual(updatedLock);

      // Verify unknown session rejects with SESSION_NOT_FOUND
      await expect(
        studioAgent.setWorkspaceContext({ sessionId: SessionId('nonexistent-studio') }, signal),
      ).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' });

      // Create Story Play session and verify NOT_STUDIO_SESSION rejection
      const storyHandle = await fakeAgents.registry.create({
        sessionId: SessionId('vt-story-1'),
        setup: (_agentCtx, agent) => {
          appendPluginRecord(agent.session, PLUGIN_RECORD_TYPES.scenarioLock, {
            schemaVersion: 1,
            scenarioId: parseScenarioId('clockwork-atelier'),
            compiledTier0: 'STORY_PREFIX',
            characterSnapshots: {},
            initialWorldState: { hp: 10 },
            hasStateTracking: true,
            enableGenerativeA2UI: true,
            activeToolNames: ['commit_turn_effects', 'render_a2ui', 'resolve_mechanic'],
            mode: 'dm',
            tailPlacement: 'after-user',
          });
        },
      });
      await expect(
        studioAgent.setWorkspaceContext({ sessionId: storyHandle.agent.session.id }, signal),
      ).rejects.toMatchObject({ code: 'NOT_STUDIO_SESSION' });

      const liveStudioAgent = fakeAgents.agents.get(created.sessionId);
      if (liveStudioAgent === undefined) {
        throw new Error('Expected live studio agent');
      }

      // Mount Studio agent/created and verify virtualism:studio-architect mounts cleanly without colliding with virtualism:tier0
      registeredSections.length = 0;
      await agentEvents(ctx, liveStudioAgent).serial('agent/created', { source: 'startup' });
      expect(registeredSections.map((s) => s.name)).toEqual(['virtualism:studio-architect']);
      const studioSection = registeredSections[0];
      expect(studioSection?.complete).toBe(true);
      expect(studioSection?.order).toBe(0);
      expect(studioSection?.interpolate).toBe(false);
      const assembledStudioPrompt = studioSection?.text() ?? '';
      expect(assembledStudioPrompt).toContain('<studio_architect_role>');
      expect(assembledStudioPrompt).toContain('<studio_element_mentions>');
      expect(assembledStudioPrompt).toContain('@section:<sectionId>');
      expect(assembledStudioPrompt).toContain('@state:<fieldPath>');
      expect(assembledStudioPrompt).toContain('@ui:<layerId>');
      expect(assembledStudioPrompt).toContain('mode: "stage"');
      expect(assembledStudioPrompt).toContain('mode: "sidebar"');
      expect(assembledStudioPrompt).toContain('mode: "hud"');
      expect(assembledStudioPrompt).toContain('snap.turns');
      expect(assembledStudioPrompt).toContain('window.Virtualism.sendPrompt');
      expect(assembledStudioPrompt).toContain('window.Virtualism.cancelTurn');
      expect(assembledStudioPrompt).toContain('window.Virtualism.regenerateTurn');
      expect(assembledStudioPrompt).toContain('window.Virtualism.onState');
      expect(assembledStudioPrompt).toContain('visually isolated from the host workspace theme');
      expect(assembledStudioPrompt).toContain(':root { color-scheme: dark }');
      expect(assembledStudioPrompt).toContain('font: inherit');
      expect(assembledStudioPrompt).toContain('var(--vt-host-surface-canvas)');
      expect(assembledStudioPrompt).toContain('data-vt-theme-sync="host"');
      expect(assembledStudioPrompt).not.toContain('STORY_PREFIX');

      // Story agent/created mounts virtualism:tier0 (not virtualism:studio-architect)
      registeredSections.length = 0;
      await agentEvents(ctx, storyHandle.agent).serial('agent/created', { source: 'startup' });
      expect(registeredSections.map((s) => s.name)).toEqual(['virtualism:tier0']);
      expect(registeredSections[0]?.text()).toBe('STORY_PREFIX');

      // Strict Tool Isolation between Story tools and Studio tools
      const mechanics = new VirtualismMechanicsRegistry(ctx);
      const storyTools = createVirtualismTools({
        sessions: ctx.sessions,
        prompts: ctx.virtualismPrompts,
        mechanics,
        worldStateHandle,
      });

      // Studio session sees all 6 studio_* tools and ZERO story tools
      expect(studioAgent.toolRegistry.getAll(liveStudioAgent).map((t) => t.name)).toEqual([
        ...STUDIO_TOOL_NAMES,
      ]);
      for (const toolName of STUDIO_TOOL_NAMES) {
        expect(studioAgent.toolRegistry.get(toolName, liveStudioAgent)?.name).toBe(toolName);
      }
      expect(storyTools.toolRegistry.getAll(liveStudioAgent)).toEqual([]);
      expect(
        storyTools.toolRegistry.get(COMMIT_TURN_EFFECTS_TOOL_NAME, liveStudioAgent),
      ).toBeUndefined();
      expect(storyTools.toolRegistry.get(RENDER_A2UI_TOOL_NAME, liveStudioAgent)).toBeUndefined();
      expect(
        storyTools.toolRegistry.get(RESOLVE_MECHANIC_TOOL_NAME, liveStudioAgent),
      ).toBeUndefined();

      // Story session sees all 3 story tools and ZERO studio_* tools
      expect(storyTools.toolRegistry.getAll(storyHandle.agent).map((t) => t.name)).toEqual([
        COMMIT_TURN_EFFECTS_TOOL_NAME,
        RENDER_A2UI_TOOL_NAME,
        RESOLVE_MECHANIC_TOOL_NAME,
      ]);
      expect(studioAgent.toolRegistry.getAll(storyHandle.agent)).toEqual([]);
      for (const toolName of STUDIO_TOOL_NAMES) {
        expect(studioAgent.toolRegistry.get(toolName, storyHandle.agent)).toBeUndefined();
      }

      // Unscoped lookups expose both sets for known-tool validation
      expect(studioAgent.toolRegistry.getAll(undefined)).toHaveLength(7);
      expect(storyTools.toolRegistry.getAll(undefined)).toHaveLength(4);

      disposeRpc();
      expect(rpc.listEndpoints()).toEqual([]);
      disposeHooks();
    } finally {
      fakeAgents.detachAll();
      await ctx.fiber.dispose();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('validates and executes all 6 Studio tools (upsert, macro/cycle guards, frontend CAS check, worker mechanic test, delete)', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'vt-studio-tools-test-'));
    const { ctx } = await bootBaseContext();
    const fakeAgents = createFakeAgentRegistry(ctx);

    try {
      const assets = createInMemoryAssets();
      const portraitAsset = assets.putCasBlob(
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        'image/png',
        'hero-portrait.png',
        ['portrait'],
      );

      const studioAgent = new VirtualismStudioAgent({
        assets: assets.service,
        prompts: ctx.virtualismPrompts,
        sessions: ctx.sessions,
        agents: fakeAgents.registry,
        sandboxRunner: new SandboxScriptRunner(),
        sessionCwd: join(tempDir, 'studio-cwd'),
      });

      const created = await studioAgent.createSession(
        { title: 'Tool Workbench' },
        new AbortController().signal,
      );
      const liveAgent = fakeAgents.agents.get(created.sessionId);
      if (liveAgent === undefined) {
        throw new Error('Expected live studio agent');
      }

      const callTool = async (
        name: (typeof STUDIO_TOOL_NAMES)[number],
        args: Record<string, unknown>,
      ): Promise<Record<string, unknown>> => {
        const tool = studioAgent.toolRegistry.get(name, liveAgent);
        if (tool === undefined) {
          throw new Error(`Missing studio tool ${name}`);
        }
        const raw = await tool.execute(
          args,
          makeToolExec(ctx, liveAgent, `call-${name}`, name, args),
        );
        return raw as Record<string, unknown>;
      };

      // 1. Create a vrecipe project via studio_upsert_layer
      const createProjRes = await callTool(STUDIO_UPSERT_LAYER_TOOL_NAME, {
        layerId: 'skyship-odyssey',
        kind: 'vrecipe',
        title: 'Skyship Odyssey',
        sectionsPatch: {
          setting: {
            slot: 'preamble',
            title: 'World Premise',
            content: 'Airships sail between floating archipelagos.',
          },
        },
        statePatch: {
          fieldsPatch: {
            hull: { kind: 'integer', min: 0, max: 100 },
            fuel: { kind: 'integer', min: 0, max: 50 },
          },
          initialStateMerge: {
            hull: 80,
            fuel: 30,
          },
        },
        capabilitiesPatch: {
          'drama-xml': true,
        },
      });
      expect(createProjRes['ok']).toBe(true);
      expect(createProjRes['targetLayerId']).toBe('skyship-odyssey');
      expect((createProjRes['mutatedLayers'] as unknown[]).length).toBe(1);

      // Update workspace context to point at the new project
      await studioAgent.setWorkspaceContext(
        {
          sessionId: created.sessionId,
          activeProjectId: parseLayerId('skyship-odyssey'),
        },
        new AbortController().signal,
      );

      // 2. Create a project-local vlayer attached automatically to ownerProjectId
      const createLocalRes = await callTool(STUDIO_UPSERT_LAYER_TOOL_NAME, {
        layerId: 'skyship-dice-rules',
        kind: 'vlayer',
        ownerProjectId: 'skyship-odyssey',
        title: 'Airship Storm Rules',
        sectionsPatch: {
          storms: {
            slot: 'body',
            content: 'Storm gusts strain the hull and require navigation checks.',
          },
        },
        scriptsPatch: {
          storm_check: {
            description: 'Roll 2d6+3 navigation check and drain fuel',
            code: `
              const roll = ctx.dice.roll('2d6+3');
              const dc = typeof args.dc === 'number' ? args.dc : 10;
              return {
                total: roll.total,
                rolls: roll.rolls,
                passed: roll.total >= dc,
                statePatch: {
                  fuel: { $delta: -5 },
                  hull: { $delta: roll.total >= dc ? 0 : -10 },
                },
              };
            `,
          },
        },
      });
      expect(createLocalRes['ok']).toBe(true);
      const mutatedAfterAttach = createLocalRes['mutatedLayers'] as PromptLayerDef[];
      expect(mutatedAfterAttach.map((l) => l.id)).toEqual([
        parseLayerId('skyship-dice-rules'),
        parseLayerId('skyship-odyssey'),
      ]);
      expect(assets.service.getLayer(parseLayerId('skyship-odyssey'))?.includes).toEqual([
        parseLayerId('skyship-dice-rules'),
      ]);

      // 3. Reject forbidden dynamic {{...}} macro in static Tier 0 section
      const macroReject = await callTool(STUDIO_UPSERT_LAYER_TOOL_NAME, {
        layerId: 'skyship-dice-rules',
        sectionsPatch: {
          bad_macro: {
            slot: 'body',
            content: 'Current hull is {{state.hull}} right now.',
          },
        },
      });
      expect(macroReject['ok']).toBe(false);
      expect(macroReject['errorCode']).toBe('TIER0_DYNAMIC_MACRO_FORBIDDEN');
      expect(
        assets.service.getLayer(parseLayerId('skyship-dice-rules'))?.sections?.['bad_macro'],
      ).toBeUndefined();

      // 4. Reject dependency cycle BEFORE writing to SQLite
      const cycleReject = await callTool(STUDIO_UPSERT_LAYER_TOOL_NAME, {
        layerId: 'skyship-dice-rules',
        addIncludes: ['skyship-odyssey'],
      });
      expect(cycleReject['ok']).toBe(false);
      expect(cycleReject['errorCode']).toBe('LAYER_CYCLE_DETECTED');
      expect(assets.service.getLayer(parseLayerId('skyship-dice-rules'))?.includes).toBeUndefined();

      // 5. Inspect workspace & read layer
      const inspectRes = await callTool(STUDIO_INSPECT_WORKSPACE_TOOL_NAME, {
        includeMedia: true,
      });
      expect(inspectRes['ok']).toBe(true);
      expect((inspectRes['projects'] as unknown[]).length).toBe(1);
      expect((inspectRes['projectLocalLayers'] as unknown[]).length).toBe(1);
      expect((inspectRes['mediaAssets'] as unknown[]).length).toBe(1);
      const activeFolded = inspectRes['activeProjectFolded'] as Record<string, unknown>;
      expect(activeFolded['layerOrder']).toEqual(['skyship-dice-rules', 'skyship-odyssey']);

      const readRes = await callTool(STUDIO_READ_LAYER_TOOL_NAME, {
        layerId: 'skyship-odyssey',
      });
      expect(readRes['ok']).toBe(true);
      expect((readRes['layer'] as PromptLayerDef).id).toBe(parseLayerId('skyship-odyssey'));

      // 6. studio_design_frontend: reject hallucinated/missing CAS URI
      const missingSha = 'a'.repeat(64);
      const badFrontendRes = await callTool(STUDIO_DESIGN_FRONTEND_TOOL_NAME, {
        mode: 'stage',
        title: 'Airship Bridge',
        html: `<div class="stage"><img src="cas://sha256/${missingSha}" /></div>`,
      });
      expect(badFrontendRes['ok']).toBe(false);
      expect(badFrontendRes['errorCode']).toBe('MISSING_CAS_ASSET');
      expect(badFrontendRes['missingCasUris']).toEqual([`cas://sha256/${missingSha}`]);
      expect(assets.service.getLayer(parseLayerId('skyship-odyssey'))?.sandboxUi).toBeUndefined();

      // Reject malformed short CAS hash too
      const malformedFrontendRes = await callTool(STUDIO_DESIGN_FRONTEND_TOOL_NAME, {
        mode: 'stage',
        html: '<img src="cas://sha256/deadbeef" />',
      });
      expect(malformedFrontendRes['ok']).toBe(false);
      expect(malformedFrontendRes['errorCode']).toBe('MISSING_CAS_ASSET');

      // Accept valid existing CAS asset URI in stage mode and enable A2UI (emits non-blocking stagePlayabilityWarning when turns/sendPrompt are omitted)
      const goodFrontendRes = await callTool(STUDIO_DESIGN_FRONTEND_TOOL_NAME, {
        mode: 'stage',
        title: 'Airship Bridge',
        enableGenerativeA2UI: true,
        html: `<main style="background:var(--vt-surface-canvas)"><img src="${portraitAsset.uri}" /></main>`,
      });
      expect(goodFrontendRes['ok']).toBe(true);
      expect(goodFrontendRes['mode']).toBe('stage');
      expect(goodFrontendRes['referencedCasUris']).toEqual([portraitAsset.uri]);
      expect(String(goodFrontendRes['stagePlayabilityWarning'] ?? '')).toContain('snap.turns');
      expect(String(goodFrontendRes['stagePlayabilityWarning'] ?? '')).toContain('sendPrompt');
      const updatedProj = assets.service.getLayer(parseLayerId('skyship-odyssey'));
      expect(updatedProj?.sandboxUi?.mode).toBe('stage');
      expect(updatedProj?.capabilities?.['a2ui']).toBe(true);

      // Playable stage HTML with both `turns` and `sendPrompt` returns zero warning
      const playableStageRes = await callTool(STUDIO_DESIGN_FRONTEND_TOOL_NAME, {
        mode: 'stage',
        title: 'Playable Bridge Stage',
        html: `<main><div id="log"></div><input id="in" /><script>window.Virtualism.onState((snap) => { log.textContent = String(snap.turns.length); }); window.Virtualism.sendPrompt('Launch');</script></main>`,
      });
      expect(playableStageRes['ok']).toBe(true);
      expect(playableStageRes['mode']).toBe('stage');
      expect(playableStageRes['stagePlayabilityWarning']).toBeUndefined();

      // Supports `mode: 'sidebar'` cleanly with zero stage playability warning
      const sidebarRes = await callTool(STUDIO_DESIGN_FRONTEND_TOOL_NAME, {
        mode: 'sidebar',
        title: 'Bridge Phone Sidebar',
        html: '<aside id="phone">Status Sidebar</aside>',
      });
      expect(sidebarRes['ok']).toBe(true);
      expect(sidebarRes['mode']).toBe('sidebar');
      expect(sidebarRes['stagePlayabilityWarning']).toBeUndefined();
      expect(assets.service.getLayer(parseLayerId('skyship-odyssey'))?.sandboxUi?.mode).toBe(
        'sidebar',
      );

      // Existing `hud` layer upgraded to `stage` by default when new `html` is supplied without explicit `mode`
      const hudRes = await callTool(STUDIO_DESIGN_FRONTEND_TOOL_NAME, {
        mode: 'hud',
        title: 'Legacy Top Strip',
        heightPx: 200,
        html: '<div id="strip">Top HUD</div>',
      });
      expect(hudRes['ok']).toBe(true);
      expect(hudRes['mode']).toBe('hud');

      // Metadata-only update without `html` preserves existing `hud` mode
      const hudRenameRes = await callTool(STUDIO_DESIGN_FRONTEND_TOOL_NAME, {
        title: 'Renamed Top Strip',
      });
      expect(hudRenameRes['ok']).toBe(true);
      expect(hudRenameRes['mode']).toBe('hud');

      // Redesigning HTML without explicit `mode` breaks out of sticky `hud` and defaults to `stage`
      const redesignUpgradeRes = await callTool(STUDIO_DESIGN_FRONTEND_TOOL_NAME, {
        title: 'Full Custom Interface',
        html: `<section><div id="turns"></div><script>window.Virtualism.onState((s) => { turns.textContent = s.turns.length; }); const send = (t) => window.Virtualism.sendPrompt(t);</script></section>`,
      });
      expect(redesignUpgradeRes['ok']).toBe(true);
      expect(redesignUpgradeRes['mode']).toBe('stage');
      expect(redesignUpgradeRes['stagePlayabilityWarning']).toBeUndefined();
      expect(assets.service.getLayer(parseLayerId('skyship-odyssey'))?.sandboxUi?.mode).toBe(
        'stage',
      );

      // 7. studio_test_mechanic: run script with ctx.dice.roll and verify merged nextWorldState
      const testMechRes = await callTool(STUDIO_TEST_MECHANIC_TOOL_NAME, {
        layerId: 'skyship-odyssey',
        scriptId: 'storm_check',
        args: { dc: 9 },
      });
      expect(testMechRes['ok']).toBe(true);
      const outcome = testMechRes['outcome'] as Record<string, unknown>;
      expect(outcome['ok']).toBe(true);
      const data = outcome['data'] as Record<string, unknown>;
      expect(typeof data['total']).toBe('number');
      expect((data['total'] as number) >= 5 && (data['total'] as number) <= 15).toBe(true);
      const nextState = outcome['nextWorldState'] as Record<string, unknown>;
      expect(nextState['fuel']).toBe(25);
      expect(typeof outcome['durationMs']).toBe('number');

      // Script runtime error surfaces cleanly inside outcome without throwing
      const errMechRes = await callTool(STUDIO_TEST_MECHANIC_TOOL_NAME, {
        code: "throw new Error('intentional mechanic failure');",
      });
      expect(errMechRes['ok']).toBe(true);
      expect((errMechRes['outcome'] as Record<string, unknown>)['ok']).toBe(false);

      // 8. studio_delete_layer: detach project-local layer from owning project includes and delete
      const deleteLocalRes = await callTool(STUDIO_DELETE_LAYER_TOOL_NAME, {
        layerId: 'skyship-dice-rules',
      });
      expect(deleteLocalRes['ok']).toBe(true);
      expect(deleteLocalRes['deletedLayerIds']).toEqual([parseLayerId('skyship-dice-rules')]);
      expect(assets.service.getLayer(parseLayerId('skyship-dice-rules'))).toBeUndefined();
      expect(assets.service.getLayer(parseLayerId('skyship-odyssey'))?.includes).toBeUndefined();
      expect((deleteLocalRes['mutatedLayers'] as PromptLayerDef[]).map((l) => l.id)).toEqual([
        parseLayerId('skyship-odyssey'),
      ]);
    } finally {
      fakeAgents.detachAll();
      await ctx.fiber.dispose();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('hydrates <studio_workspace_focus>, @layer:<id>, SVG source, and multimodal raster ImageBlocks in augmentPreStepMessages', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'vt-studio-hydrate-test-'));
    const { ctx } = await bootBaseContext();
    const fakeAgents = createFakeAgentRegistry(ctx);

    try {
      const assets = createInMemoryAssets();
      assets.service.saveLayer(
        parsePromptLayerDef({
          id: parseLayerId('base-lore'),
          version: '1.0.0',
          title: 'Archipelago Lore',
          kind: 'vlayer',
          sections: {
            islands: { slot: 'body', content: 'Seven floating islands orbit the storm core.' },
          },
        }),
      );
      assets.service.saveLayer(
        parsePromptLayerDef({
          id: parseLayerId('main-project'),
          version: '1.0.0',
          title: 'Storm Core Project',
          kind: 'vrecipe',
          includes: [parseLayerId('base-lore')],
        }),
      );

      const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
      const pngAsset = assets.putCasBlob(pngBytes, 'image/png', 'captain-badge.png');
      const svgText =
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/></svg>';
      const svgAsset = assets.putCasBlob(
        new TextEncoder().encode(svgText),
        'image/svg+xml',
        'compass-icon.svg',
      );

      let attachmentsProvider: (() => unknown) | undefined = () => ({
        async saveImages(
          inputs: readonly {
            readonly data: Uint8Array;
            readonly mediaType: string;
            readonly name?: string;
          }[],
        ) {
          return inputs.map((item, idx) => ({
            attachmentId: `att-${idx}`,
            mediaType: item.mediaType,
            bytes: item.data.byteLength,
            width: 64,
            height: 64,
            name: item.name,
          }));
        },
      });

      const studioAgent = new VirtualismStudioAgent({
        assets: assets.service,
        prompts: ctx.virtualismPrompts,
        sessions: ctx.sessions,
        agents: fakeAgents.registry,
        sandboxRunner: new SandboxScriptRunner(),
        sessionCwd: join(tempDir, 'studio-cwd'),
        getAttachments: () => attachmentsProvider?.(),
      });

      const created = await studioAgent.createSession(
        {
          activeProjectId: parseLayerId('main-project'),
          focusedLayerId: parseLayerId('base-lore'),
        },
        new AbortController().signal,
      );
      const studioSession = ctx.sessions.get(created.sessionId);
      if (studioSession === undefined) {
        throw new Error('Expected studio session');
      }

      const missingSha = 'f'.repeat(64);
      const userPrompt = createUserMessage({
        content: [
          {
            type: 'text',
            text: `Inspect @layer:base-lore and @layer:unknown-layer with @cas:${pngAsset.sha256}, ${svgAsset.uri}, and @cas:${missingSha}.`,
          },
        ],
        source: { kind: 'user' },
      });

      const augmented = await studioAgent.augmentPreStepMessages({
        session: studioSession,
        turn: 1,
        step: 1,
        messages: [userPrompt],
        signal: new AbortController().signal,
      });

      expect(augmented).toHaveLength(2);
      const ctxMsg = augmented[1];
      expect(ctxMsg?.source).toEqual({ kind: 'virtualism:studio-context', turn: 1 });

      const textPart = extractTextContent(ctxMsg?.content ?? []);
      expect(textPart).toContain('<studio_workspace_focus>');
      expect(textPart).toContain('<active_project id="main-project"');
      expect(textPart).toContain('<focused_layer id="base-lore"');
      expect(textPart).toContain('<referenced_layer id="base-lore" kind="vlayer">');
      expect(textPart).toContain('Seven floating islands orbit the storm core.');
      expect(textPart).toContain('<missing_layer id="unknown-layer" />');
      expect(textPart).toContain(`uri="${pngAsset.uri}"`);
      expect(textPart).toContain('attachedAsImage="true"');
      expect(textPart).toContain(`uri="${svgAsset.uri}"`);
      expect(textPart).toContain('<svg_source>');
      expect(textPart).toContain('&lt;svg xmlns=');
      expect(textPart).toContain(`<missing_cas_asset uri="cas://sha256/${missingSha}" />`);

      const imageBlocks = (ctxMsg?.content ?? []).filter(
        (block): block is ImageBlock => block.type === 'image',
      );
      expect(imageBlocks).toHaveLength(1);
      expect(imageBlocks[0]?.attachment).toMatchObject({
        attachmentId: 'att-0',
        mediaType: 'image/png',
      });

      // Graceful fallback when attachments service is absent
      attachmentsProvider = undefined;
      const augmentedWithoutAttachments = await studioAgent.augmentPreStepMessages({
        session: studioSession,
        turn: 2,
        step: 1,
        messages: [userPrompt],
        signal: new AbortController().signal,
      });
      const fallbackMsg = augmentedWithoutAttachments[1];
      const fallbackImages = (fallbackMsg?.content ?? []).filter((b) => b.type === 'image');
      expect(fallbackImages).toHaveLength(0);
      const fallbackText = extractTextContent(fallbackMsg?.content ?? []);
      expect(fallbackText).toContain(`uri="${pngAsset.uri}"`);
      expect(fallbackText).not.toContain('attachedAsImage="true"');

      // Graceful fallback when attachments.saveImages throws (e.g. invalid raster bytes)
      attachmentsProvider = () => ({
        async saveImages() {
          throw new Error('corrupt image bytes');
        },
      });
      const augmentedOnThrow = await studioAgent.augmentPreStepMessages({
        session: studioSession,
        turn: 3,
        step: 1,
        messages: [userPrompt],
        signal: new AbortController().signal,
      });
      expect((augmentedOnThrow[1]?.content ?? []).filter((b) => b.type === 'image')).toHaveLength(
        0,
      );
    } finally {
      fakeAgents.detachAll();
      await ctx.fiber.dispose();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('hydrates all 11 editable-element mention kinds, catalog fallbacks, missing tags, and truncation bounds', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'vt-studio-elements-hydrate-test-'));
    const { ctx } = await bootBaseContext();
    const fakeAgents = createFakeAgentRegistry(ctx);

    try {
      const assets = createInMemoryAssets();
      const avatarAsset = assets.putCasBlob(
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01]),
        'image/png',
        'aria-avatar.png',
      );

      assets.service.saveLayer(
        parsePromptLayerDef({
          id: parseLayerId('base-mechanics'),
          version: '1.0.0',
          title: 'Skyship Base Mechanics',
          kind: 'vlayer',
          sections: {
            'combat-rules': {
              slot: 'body',
              title: 'Combat Rules',
              after: ['setting'],
              content: 'Resolve boarding actions with contested agility checks.',
            },
          },
          triggers: {
            'storm-lore': {
              channel: 'lore',
              anchors: ['tempest', 'maelstrom'],
              content: 'The Maelstrom rips copper sails apart.',
            },
            'low-hull': {
              channel: 'rule',
              guard: 'state.pc.hp <= 10',
              content: 'Warn the crew that structural integrity is critical.',
            },
          },
          state: {
            fieldsPatch: {
              pc: {
                kind: 'object',
                properties: {
                  hp: { kind: 'integer', min: 0, max: 100, description: 'Current health' },
                  abilities: {
                    kind: 'object',
                    properties: {
                      str: { kind: 'integer', min: 1, max: 20, description: 'Strength' },
                    },
                  },
                },
              },
              combat: {
                kind: 'object',
                properties: {
                  enemies: {
                    kind: 'collection',
                    itemFields: {
                      hp: { kind: 'integer', min: 0, max: 200 },
                    },
                  },
                },
              },
            },
            initialStateMerge: {
              pc: {
                hp: 42,
                abilities: { str: 16 },
              },
              combat: {
                enemies: {
                  drake_1: { hp: 35 },
                },
              },
            },
          },
          tables: {
            loot_weights: { common: 70, rare: 25, relic: 5 },
          },
          scripts: {
            storm_check: {
              id: 'storm_check',
              description: 'Roll storm survival check',
              code: 'return { ok: true, roll: ctx.dice.roll("1d20").total };',
            },
          },
          capabilities: {
            cast: {
              actors: {
                aria: {
                  id: 'aria',
                  name: 'Captain Aria',
                  aliases: ['Aria'],
                  presentation: {
                    avatar: avatarAsset.uri,
                    accentHue: 210,
                  },
                },
              },
            },
          },
        }),
      );

      assets.service.saveLayer(
        parsePromptLayerDef({
          id: parseLayerId('main-rpg'),
          version: '1.0.0',
          title: 'Skyship Chronicles',
          kind: 'vrecipe',
          includes: [parseLayerId('base-mechanics')],
          sections: {
            setting: {
              slot: 'preamble',
              title: 'Premise',
              content: 'Floating bastions drift above the clouds.',
            },
          },
          capabilities: {
            openings: {
              items: {
                'opening-deck': {
                  id: 'opening-deck',
                  title: 'Storm on the Foredeck',
                  segments: [
                    {
                      kind: 'narration',
                      id: 'seg-1',
                      markdown: 'Lightning cracks across the brass rigging.',
                      closed: true,
                    },
                  ],
                },
              },
            },
          },
          sandboxUi: {
            mode: 'stage',
            title: 'Skyship Bridge HUD',
            heightPx: 480,
            html: '<main data-bridge="true"><h1>Bridge</h1></main>',
          },
        }),
      );

      // Unattached library layer to verify explicit <layerId>/<id> and catalog scan fallbacks
      assets.service.saveLayer(
        parsePromptLayerDef({
          id: parseLayerId('external-pack'),
          version: '1.0.0',
          title: 'External Lore Pack',
          kind: 'vlayer',
          sections: {
            'extra-sec': {
              slot: 'postamble',
              title: 'Appendix',
              content: 'External appendix lore text.',
            },
          },
          tables: {
            catalog_table: { guild: 'Navigators' },
          },
          capabilities: {
            cast: {
              actors: {
                valen: {
                  id: 'valen',
                  name: 'Quartermaster Valen',
                  presentation: {},
                },
              },
            },
          },
        }),
      );

      const studioAgent = new VirtualismStudioAgent({
        assets: assets.service,
        prompts: ctx.virtualismPrompts,
        sessions: ctx.sessions,
        agents: fakeAgents.registry,
        sandboxRunner: new SandboxScriptRunner(),
        sessionCwd: join(tempDir, 'studio-cwd'),
      });

      const created = await studioAgent.createSession(
        { activeProjectId: parseLayerId('main-rpg') },
        new AbortController().signal,
      );
      const studioSession = ctx.sessions.get(created.sessionId);
      if (studioSession === undefined) {
        throw new Error('Expected studio session');
      }

      const fullPrompt = createUserMessage({
        content: [
          {
            type: 'text',
            text: [
              'Review @project:main-rpg and duplicate @layer:main-rpg plus @layer:base-mechanics.',
              'Edit @section:combat-rules and @section:external-pack/extra-sec.',
              'Check @trigger:storm-lore and @trigger:low-hull.',
              'Adjust @state:pc.hp, @state:pc.abilities.str, and @state:combat.enemies.hp.',
              'Inspect @table:loot_weights, @table:catalog_table, and @script:storm_check.',
              'Redesign @ui:main-rpg using @actor:aria, @actor:valen, @opening:opening-deck,',
              `and @cas:${avatarAsset.sha256}.`,
            ].join('\n'),
          },
        ],
        source: { kind: 'user' },
      });

      const augmented = await studioAgent.augmentPreStepMessages({
        session: studioSession,
        turn: 1,
        step: 1,
        messages: [fullPrompt],
        signal: new AbortController().signal,
      });

      const textPart = extractTextContent(augmented[1]?.content ?? []);

      // @project:main-rpg and @layer:main-rpg deduplicate to a single <referenced_layer id="main-rpg">
      const mainProjectLayerMatches = textPart.match(/<referenced_layer id="main-rpg"/g) ?? [];
      expect(mainProjectLayerMatches).toHaveLength(1);
      expect(textPart).toContain('<referenced_layer id="main-rpg" kind="vrecipe">');
      expect(textPart).toContain('<referenced_layer id="base-mechanics" kind="vlayer">');

      // Sections (folded + layer-qualified external)
      expect(textPart).toContain(
        '<referenced_section id="combat-rules" slot="body" sourceLayerId="base-mechanics" title="Combat Rules">',
      );
      expect(textPart).toContain('Resolve boarding actions with contested agility checks.');
      expect(textPart).toContain(
        '<referenced_section id="extra-sec" slot="postamble" sourceLayerId="external-pack" title="Appendix">',
      );

      // Triggers (lore + rule)
      expect(textPart).toContain(
        '<referenced_trigger id="storm-lore" channel="lore" sourceLayerId="base-mechanics">',
      );
      expect(textPart).toContain(
        '<referenced_trigger id="low-hull" channel="rule" sourceLayerId="base-mechanics">',
      );

      // State fields (nested object, deep nested leaf, collection itemFields)
      expect(textPart).toContain('<referenced_state_field path="pc.hp">');
      expect(textPart).toContain('"initialValue":42');
      expect(textPart).toContain('"winningLayerId":"base-mechanics"');
      expect(textPart).toContain('<referenced_state_field path="pc.abilities.str">');
      expect(textPart).toContain('"initialValue":16');
      expect(textPart).toContain('<referenced_state_field path="combat.enemies.hp">');
      expect(textPart).toContain('"max":200');

      // Tables (folded + catalog fallback)
      expect(textPart).toContain(
        '<referenced_table key="loot_weights" sourceLayerId="base-mechanics">',
      );
      expect(textPart).toContain(
        '<referenced_table key="catalog_table" sourceLayerId="external-pack">',
      );

      // Script
      expect(textPart).toContain(
        '<referenced_script id="storm_check" description="Roll storm survival check" sourceLayerId="base-mechanics">',
      );
      expect(textPart).toContain('ctx.dice.roll("1d20").total');

      // Frontend UI
      expect(textPart).toContain(
        '<referenced_frontend layerId="main-rpg" mode="stage" title="Skyship Bridge HUD" heightPx="480">',
      );
      expect(textPart).toContain('&lt;main data-bridge="true"&gt;');

      // Actors (folded + catalog fallback)
      expect(textPart).toContain('<referenced_actor id="aria" sourceLayerId="base-mechanics">');
      expect(textPart).toContain('Captain Aria');
      expect(textPart).toContain('<referenced_actor id="valen" sourceLayerId="external-pack">');
      expect(textPart).toContain('Quartermaster Valen');

      // Opening
      expect(textPart).toContain(
        '<referenced_opening id="opening-deck" title="Storm on the Foredeck" sourceLayerId="main-rpg">',
      );
      expect(textPart).toContain('Lightning cracks across the brass rigging.');

      // CAS asset
      expect(textPart).toContain(`uri="${avatarAsset.uri}"`);

      // Verify missing_* tags for nonexistent elements of every kind
      const missingPrompt = createUserMessage({
        content: [
          {
            type: 'text',
            text: [
              '@project:nope-proj @section:nope-sec @trigger:nope-trig @state:nope.path',
              '@table:nope-table @script:nope-script @ui:base-mechanics @actor:nope-actor @opening:nope-open',
            ].join(' '),
          },
        ],
        source: { kind: 'user' },
      });
      const missingAug = await studioAgent.augmentPreStepMessages({
        session: studioSession,
        turn: 2,
        step: 1,
        messages: [missingPrompt],
        signal: new AbortController().signal,
      });
      const missingText = extractTextContent(missingAug[1]?.content ?? []);
      expect(missingText).toContain('<missing_layer id="nope-proj" />');
      expect(missingText).toContain('<missing_section id="nope-sec" />');
      expect(missingText).toContain('<missing_trigger id="nope-trig" />');
      expect(missingText).toContain('<missing_state_field path="nope.path" />');
      expect(missingText).toContain('<missing_table key="nope-table" />');
      expect(missingText).toContain('<missing_script id="nope-script" />');
      expect(missingText).toContain('<missing_frontend layerId="base-mechanics" />');
      expect(missingText).toContain('<missing_actor id="nope-actor" />');
      expect(missingText).toContain('<missing_opening id="nope-open" />');

      // Verify truncation guard above MAX_HYDRATED_ELEMENTS_PER_TURN (16)
      const manyMentions = Array.from({ length: 19 }, (_, idx) => `@section:sec-${idx}`).join(' ');
      const truncAug = await studioAgent.augmentPreStepMessages({
        session: studioSession,
        turn: 3,
        step: 1,
        messages: [
          createUserMessage({
            content: [{ type: 'text', text: manyMentions }],
            source: { kind: 'user' },
          }),
        ],
        signal: new AbortController().signal,
      });
      const truncText = extractTextContent(truncAug[1]?.content ?? []);
      expect(truncText).toContain('<missing_section id="sec-15" />');
      expect(truncText).not.toContain('<missing_section id="sec-16" />');
      expect(truncText).toContain('<truncated_elements omittedCount="3" />');
    } finally {
      fakeAgents.detachAll();
      await ctx.fiber.dispose();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('documents two-way live UI <-> conversation agent state synchronization and visual art direction in Studio Architect prompt', () => {
    const prompt = buildStudioArchitectSystemPrompt();
    expect(prompt).toContain('4. Two-Way UI <-> Conversation Agent State Synchronization');
    expect(prompt).toContain('<world_state_contract>');
    expect(prompt).toContain('call `commit_turn_effects` FIRST before writing narrative prose');
    expect(prompt).toContain('`collection` `itemFields`');
    expect(prompt).toContain('<visual_asset_art_direction>');
    expect(prompt).toContain('studio_generate_image');
    expect(prompt).toContain('"image-gen"');
    expect(prompt).toContain('@image-model:<routeId>');
    expect(prompt).toContain('<referenced_image_model');
    expect(prompt).toContain('capabilities["image-gen"].routeId');
  });

  it('hydrates @image-model:<routeId> mentions lazily with route metadata, auto routing, and missing fallbacks', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'vt-studio-img-mention-test-'));
    const { ctx } = await bootBaseContext();
    const fakeAgents = createFakeAgentRegistry(ctx);

    try {
      const assets = createInMemoryAssets();
      let configCalls = 0;
      let currentSnapshot: ImageGenConfigSnapshot = {
        defaultRouteId: 'google-gemini',
        effectiveRouteId: 'google-gemini',
        routes: [
          {
            route: {
              id: 'google-gemini',
              label: 'Google Gemini Image',
              protocol: 'google-gemini',
              enabled: true,
              baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
              model: 'gemini-2.5-flash-image',
              apiKeyEnv: 'GEMINI_API_KEY',
            },
            builtin: true,
            credentialConfigured: true,
            ready: true,
          },
          {
            route: {
              id: 'siliconflow-images',
              label: 'SiliconFlow Flux',
              protocol: 'openai-images',
              enabled: true,
              baseUrl: 'https://api.siliconflow.cn/v1',
              model: 'black-forest-labs/FLUX.1-schnell',
              apiKeyEnv: 'SILICONFLOW_API_KEY',
            },
            builtin: true,
            credentialConfigured: false,
            ready: false,
          },
        ],
      };
      let shouldThrowConfig = false;

      const mockImageGen: VirtualismImageGenFace = {
        async getConfig(signal) {
          signal?.throwIfAborted();
          configCalls += 1;
          if (shouldThrowConfig) {
            throw new Error('config store unavailable');
          }
          return currentSnapshot;
        },
        async saveRoute() {
          return currentSnapshot;
        },
        async deleteRoute() {
          return currentSnapshot;
        },
        async setDefaultRoute() {
          return currentSnapshot;
        },
        async generate() {
          throw new Error('not called in hydration test');
        },
      };

      let imageGenRef: VirtualismImageGenFace | undefined = mockImageGen;

      const studioAgent = new VirtualismStudioAgent({
        assets: assets.service,
        prompts: ctx.virtualismPrompts,
        sessions: ctx.sessions,
        agents: fakeAgents.registry,
        sandboxRunner: new SandboxScriptRunner(),
        getImageGen: () => imageGenRef,
        sessionCwd: join(tempDir, 'studio-cwd'),
      });

      const created = await studioAgent.createSession({}, new AbortController().signal);
      const studioSession = ctx.sessions.get(created.sessionId);
      if (studioSession === undefined) {
        throw new Error('Expected studio session');
      }

      // 1. Prompts without @image-model: never call imageGen.getConfig
      await studioAgent.augmentPreStepMessages({
        session: studioSession,
        turn: 1,
        step: 1,
        messages: [
          createUserMessage({
            content: [{ type: 'text', text: 'Inspect @layer:missing-layer without image models.' }],
            source: { kind: 'user' },
          }),
        ],
        signal: new AbortController().signal,
      });
      expect(configCalls).toBe(0);

      // 2. Multiple @image-model mentions fetch getConfig exactly once and hydrate configured, auto, and missing routes
      const multiMentionAug = await studioAgent.augmentPreStepMessages({
        session: studioSession,
        turn: 2,
        step: 1,
        messages: [
          createUserMessage({
            content: [
              {
                type: 'text',
                text: 'Generate with @image-model:google-gemini, fallback @image-model:siliconflow-images，也检查 @image-model:auto 和 @image-model:nonexistent-route。',
              },
            ],
            source: { kind: 'user' },
          }),
        ],
        signal: new AbortController().signal,
      });
      expect(configCalls).toBe(1);

      const multiText = extractTextContent(multiMentionAug[1]?.content ?? []);
      expect(multiText).toContain(
        '<referenced_image_model id="google-gemini" label="Google Gemini Image" protocol="google-gemini" model="gemini-2.5-flash-image" enabled="true" credentialConfigured="true" ready="true" isDefault="true" />',
      );
      expect(multiText).toContain(
        '<referenced_image_model id="siliconflow-images" label="SiliconFlow Flux" protocol="openai-images" model="black-forest-labs/FLUX.1-schnell" enabled="true" credentialConfigured="false" ready="false" isDefault="false" />',
      );
      expect(multiText).toContain(
        '<referenced_image_model id="auto" defaultRouteId="google-gemini" effectiveRouteId="google-gemini" ready="true" />',
      );
      expect(multiText).toContain('<missing_image_model id="nonexistent-route" />');

      // 3. @image-model:auto without an effectiveRouteId omits effectiveRouteId and sets ready="false"
      currentSnapshot = {
        defaultRouteId: 'auto',
        routes: [],
      };
      const autoNotReadyAug = await studioAgent.augmentPreStepMessages({
        session: studioSession,
        turn: 3,
        step: 1,
        messages: [
          createUserMessage({
            content: [{ type: 'text', text: 'Check @image-model:auto readiness.' }],
            source: { kind: 'user' },
          }),
        ],
        signal: new AbortController().signal,
      });
      expect(configCalls).toBe(2);
      const autoNotReadyText = extractTextContent(autoNotReadyAug[1]?.content ?? []);
      expect(autoNotReadyText).toContain(
        '<referenced_image_model id="auto" defaultRouteId="auto" ready="false" />',
      );
      expect(autoNotReadyText).not.toContain('effectiveRouteId=');

      // 4. Non-abort getConfig errors degrade gracefully to missing_image_model tags
      shouldThrowConfig = true;
      const errFallbackAug = await studioAgent.augmentPreStepMessages({
        session: studioSession,
        turn: 4,
        step: 1,
        messages: [
          createUserMessage({
            content: [
              { type: 'text', text: 'Use @image-model:auto and @image-model:google-gemini.' },
            ],
            source: { kind: 'user' },
          }),
        ],
        signal: new AbortController().signal,
      });
      const errFallbackText = extractTextContent(errFallbackAug[1]?.content ?? []);
      expect(errFallbackText).toContain(
        '<missing_image_model id="auto" reason="service_unavailable" />',
      );
      expect(errFallbackText).toContain('<missing_image_model id="google-gemini" />');

      // 5. Absent imageGen service emits service_unavailable for auto and missing_image_model for explicit route
      shouldThrowConfig = false;
      imageGenRef = undefined;
      const unavailableAug = await studioAgent.augmentPreStepMessages({
        session: studioSession,
        turn: 5,
        step: 1,
        messages: [
          createUserMessage({
            content: [
              { type: 'text', text: 'Try @image-model:auto or @image-model:google-gemini.' },
            ],
            source: { kind: 'user' },
          }),
        ],
        signal: new AbortController().signal,
      });
      const unavailableText = extractTextContent(unavailableAug[1]?.content ?? []);
      expect(unavailableText).toContain(
        '<missing_image_model id="auto" reason="service_unavailable" />',
      );
      expect(unavailableText).toContain('<missing_image_model id="google-gemini" />');

      // 6. Abort errors during getConfig propagate rather than being swallowed
      const abortController = new AbortController();
      imageGenRef = {
        ...mockImageGen,
        async getConfig() {
          abortController.abort(new Error('turn aborted'));
          throw abortController.signal.reason;
        },
      };
      await expect(
        studioAgent.augmentPreStepMessages({
          session: studioSession,
          turn: 6,
          step: 1,
          messages: [
            createUserMessage({
              content: [{ type: 'text', text: 'Use @image-model:google-gemini.' }],
              source: { kind: 'user' },
            }),
          ],
          signal: abortController.signal,
        }),
      ).rejects.toThrow('turn aborted');
    } finally {
      fakeAgents.detachAll();
      await ctx.fiber.dispose();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('executes studio_generate_image cleanly for configured and unconfigured imageGen services', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'vt-studio-img-test-'));
    const { ctx } = await bootBaseContext();
    const fakeAgents = createFakeAgentRegistry(ctx);

    try {
      const assets = createInMemoryAssets();
      const refAsset = assets.putCasBlob(
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        'image/png',
        'base-char.png',
      );
      const generatedSha = parseCasSha256('b'.repeat(64));
      const generatedUri = formatCasAssetUri(generatedSha);
      const captured: ImageGenGenerateInput[] = [];

      const mockImageGen: VirtualismImageGenFace = {
        async getConfig() {
          return { defaultRouteId: 'auto', effectiveRouteId: 'google-gemini', routes: [] };
        },
        async saveRoute() {
          return { defaultRouteId: 'auto', routes: [] };
        },
        async deleteRoute() {
          return { defaultRouteId: 'auto', routes: [] };
        },
        async setDefaultRoute() {
          return { defaultRouteId: 'auto', routes: [] };
        },
        async generate(input) {
          captured.push(input);
          return {
            asset: {
              sha256: generatedSha,
              uri: generatedUri,
              mimeType: 'image/png',
              sizeBytes: 2048,
              label: input.label ?? 'portrait.png',
              tags: ['ai-generated', 'google-gemini', ...(input.tags ?? [])],
              createdAtMs: 1700000000000,
            },
            routeId: input.routeId ?? 'google-gemini',
            protocol: 'google-gemini',
            model: 'gemini-2.5-flash-image',
            aspectRatio: input.aspectRatio ?? '3:4',
            elapsedMs: 180,
          };
        },
      };

      const studioWithImg = new VirtualismStudioAgent({
        assets: assets.service,
        prompts: ctx.virtualismPrompts,
        sessions: ctx.sessions,
        agents: fakeAgents.registry,
        sandboxRunner: new SandboxScriptRunner(),
        imageGen: mockImageGen,
        sessionCwd: tempDir,
      });

      const created = await studioWithImg.createSession({}, new AbortController().signal);
      const session = ctx.sessions.get(created.sessionId);
      expect(session).toBeDefined();
      if (session === undefined) return;

      const execCtx: ToolRunContext = {
        callId: 'tc-studio-img' as ToolRunContext['callId'],
        rootCallId: 'tc-studio-img' as ToolRunContext['rootCallId'],
        token: Symbol('studio-img') as ToolRunContext['token'],
        name: STUDIO_GENERATE_IMAGE_TOOL_NAME,
        arguments: {},
        signal: new AbortController().signal,
        deferContext: () => undefined,
        concludeTurn: () => undefined,
      };

      const result = await studioWithImg.tools.generateImageTool.execute(
        {
          prompt: 'Portrait of a clockwork scholar, painterly oil style',
          aspectRatio: '3:4',
          referenceAssets: [refAsset.uri],
          label: 'scholar-avatar',
          tags: ['avatar'],
        },
        execCtx,
      );
      expect(result).toEqual({
        ok: true,
        uri: generatedUri,
        sha256: generatedSha,
        mimeType: 'image/png',
        byteLength: 2048,
        aspectRatio: '3:4',
        routeId: 'google-gemini',
        model: 'gemini-2.5-flash-image',
      });
      expect(captured[0]?.referenceAssets).toEqual([refAsset.uri]);
      expect(Object.hasOwn(captured[0] ?? {}, 'projectId')).toBe(false);

      // When invoked with a Studio agent bound to an activeProjectId, forwards projectId
      const projectAId = parseLayerId('clockwork-academy');
      const focusedLayerId = parseLayerId('clockwork-cast');
      const scopedCreated = await studioWithImg.createSession(
        { activeProjectId: projectAId, focusedLayerId },
        new AbortController().signal,
      );
      const scopedAgent = fakeAgents.agents.get(scopedCreated.sessionId);
      expect(scopedAgent).toBeDefined();
      if (scopedAgent !== undefined) {
        const scopedExec = makeToolExec(
          ctx,
          scopedAgent,
          'tc-studio-img-scoped',
          STUDIO_GENERATE_IMAGE_TOOL_NAME,
          { prompt: 'Clockwork hall' },
        );
        const scopedResult = await studioWithImg.tools.generateImageTool.execute(
          { prompt: 'Clockwork hall', aspectRatio: '16:9' },
          scopedExec,
        );
        expect(scopedResult).toMatchObject({ ok: true });
        expect(captured[1]?.projectId).toBe(projectAId);
      }

      // Falls back to focusedLayerId when activeProjectId is absent
      const focusedOnlyCreated = await studioWithImg.createSession(
        { focusedLayerId },
        new AbortController().signal,
      );
      const focusedAgent = fakeAgents.agents.get(focusedOnlyCreated.sessionId);
      expect(focusedAgent).toBeDefined();
      if (focusedAgent !== undefined) {
        const focusedExec = makeToolExec(
          ctx,
          focusedAgent,
          'tc-studio-img-focused',
          STUDIO_GENERATE_IMAGE_TOOL_NAME,
          { prompt: 'Portrait for focused layer' },
        );
        const focusedResult = await studioWithImg.tools.generateImageTool.execute(
          { prompt: 'Portrait for focused layer' },
          focusedExec,
        );
        expect(focusedResult).toMatchObject({ ok: true });
        expect(captured[2]?.projectId).toBe(focusedLayerId);
      }

      // Without imageGen wired, studio_generate_image returns graceful { ok: false, code, message }
      const studioWithoutImg = new VirtualismStudioAgent({
        assets: assets.service,
        prompts: ctx.virtualismPrompts,
        sessions: ctx.sessions,
        agents: fakeAgents.registry,
        sandboxRunner: new SandboxScriptRunner(),
        sessionCwd: tempDir,
      });
      const unconfigured = await studioWithoutImg.tools.generateImageTool.execute(
        { prompt: 'No provider' },
        execCtx,
      );
      expect(unconfigured).toMatchObject({
        ok: false,
        code: 'IMAGE_GEN_UNAVAILABLE',
      });
    } finally {
      fakeAgents.detachAll();
      await ctx.fiber.dispose();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
