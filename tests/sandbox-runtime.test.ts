import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type {
  ContentBlock,
  GenerateOptions,
  LlmAdapter,
  LlmProviderInfo,
  LlmResolvedModelInfo,
  RequestMessage,
  StreamChunk,
  TokenUsage,
  ToolCallId,
} from '@deepseek-ai/dsh-llm';
import type { SessionId } from '@deepseek-ai/dsh-session';
import { describe, expect, it } from 'vitest';
import * as assetsPlugin from '../packages/assets/src/index.ts';
import VirtualismPromptsService from '../packages/prompt-composer/src/index.ts';
import {
  BUILTIN_CAPABILITY_IDS,
  type JsonObject,
  type PromptLayerDef,
  parseCharacterId,
  parseLayerId,
  projectPublicStateView,
  type StateContractDef,
  VIRTUALISM_RPC_SCHEMAS,
  type VirtualismRpcResponse,
} from '../packages/shared/src/index.ts';
import VirtualismStateService, {
  COMMIT_TURN_EFFECTS_TOOL_NAME,
  DICE_CHECK_MECHANIC_ID,
  RESOLVE_MECHANIC_TOOL_NAME,
  SandboxScriptRunner,
} from '../packages/state-mechanics/src/index.ts';

const REPO_ROOT = resolve(import.meta.dirname, '..');

const requireFromDshBase = createRequire(
  realpathSync(
    join(REPO_ROOT, 'profiles/virtualism/node_modules/@deepseek-ai/dsh-base/package.json'),
  ),
);
const requireFromProfile = createRequire(
  realpathSync(join(REPO_ROOT, 'profiles/virtualism/package.json')),
);

interface DshRuntimeModules {
  readonly ContextCtor: new () => Context;
  readonly LlmRuntime: unknown;
  readonly LlmAdapterBase: new () => LlmAdapter;
  readonly createUserMessage: (input: {
    readonly content: readonly ContentBlock[];
    readonly source: { readonly kind: 'user' };
  }) => Parameters<Agent['followup']>[0];
  readonly SessionStore: unknown;
  readonly SessionProjectionRegistry: unknown;
  readonly sessionPersistenceSqlite: unknown;
  readonly PersistedSessionDataService: unknown;
  readonly SqliteSessionQueryEngine: unknown;
  readonly SystemPrompt: unknown;
  readonly ToolsService: unknown;
  readonly nativeToolRegistry: unknown;
  readonly SandboxPolicyService: unknown;
  readonly FsSandboxService: unknown;
  readonly WorkingDirectoryService: unknown;
  readonly AgentRegistry: unknown;
  readonly AgentDefaultModelConfig: unknown;
  readonly AgentLoop: unknown;
  readonly TokenMeter: unknown;
}

let cachedMods: Promise<DshRuntimeModules> | undefined;

async function importResolved(
  resolver: NodeRequire,
  specifier: string,
): Promise<Record<string, unknown>> {
  const fileUrl = pathToFileURL(realpathSync(resolver.resolve(specifier))).href;
  const loaded: unknown = await import(fileUrl);
  if (typeof loaded !== 'object' || loaded === null) {
    throw new Error(`Expected module namespace for ${specifier}`);
  }
  return loaded as Record<string, unknown>;
}

function loadDshRuntimeModules(): Promise<DshRuntimeModules> {
  if (cachedMods !== undefined) {
    return cachedMods;
  }
  cachedMods = (async () => {
    const [
      cordisMod,
      llmMod,
      sessionStoreMod,
      projectionMod,
      sqlitePersistMod,
      dataPersistedMod,
      querySqliteMod,
      systemPromptMod,
      toolsMod,
      toolNativeMod,
      sandboxPolicyMod,
      fsSandboxMod,
      workingDirMod,
      agentMod,
      defaultModelMod,
      agentLoopMod,
      tokenMeterMod,
    ] = await Promise.all([
      importResolved(requireFromDshBase, '@deepseek-ai/cordis'),
      importResolved(requireFromDshBase, '@deepseek-ai/dsh-llm'),
      importResolved(requireFromDshBase, '@deepseek-ai/dsh-session-store'),
      importResolved(requireFromDshBase, '@deepseek-ai/dsh-session-projection'),
      importResolved(requireFromProfile, '@deepseek-ai/dsh-session-persistence-sqlite'),
      importResolved(requireFromDshBase, '@deepseek-ai/dsh-session-data-persisted'),
      importResolved(requireFromDshBase, '@deepseek-ai/dsh-session-query-sqlite'),
      importResolved(requireFromDshBase, '@deepseek-ai/dsh-system-prompt'),
      importResolved(requireFromDshBase, '@deepseek-ai/dsh-tools'),
      importResolved(requireFromDshBase, '@deepseek-ai/dsh-tool-registry-native'),
      importResolved(requireFromDshBase, '@deepseek-ai/dsh-sandbox-policy'),
      importResolved(requireFromDshBase, '@deepseek-ai/dsh-fs-sandbox'),
      importResolved(requireFromDshBase, '@deepseek-ai/dsh-working-directory'),
      importResolved(requireFromDshBase, '@deepseek-ai/dsh-agent'),
      importResolved(requireFromDshBase, '@deepseek-ai/dsh-agent-default-model'),
      importResolved(requireFromDshBase, '@deepseek-ai/dsh-agent-loop'),
      importResolved(requireFromDshBase, '@deepseek-ai/dsh-token-meter'),
    ]);

    return {
      ContextCtor: cordisMod['Context'] as DshRuntimeModules['ContextCtor'],
      LlmRuntime: llmMod['default'],
      LlmAdapterBase: llmMod['LlmAdapter'] as DshRuntimeModules['LlmAdapterBase'],
      createUserMessage: llmMod['createUserMessage'] as DshRuntimeModules['createUserMessage'],
      SessionStore: sessionStoreMod['default'],
      SessionProjectionRegistry: projectionMod['default'],
      sessionPersistenceSqlite: sqlitePersistMod,
      PersistedSessionDataService: dataPersistedMod['default'],
      SqliteSessionQueryEngine: querySqliteMod['default'],
      SystemPrompt: systemPromptMod['default'],
      ToolsService: toolsMod['default'],
      nativeToolRegistry: toolNativeMod,
      SandboxPolicyService: sandboxPolicyMod['default'],
      FsSandboxService: fsSandboxMod['default'],
      WorkingDirectoryService: workingDirMod['default'],
      AgentRegistry: agentMod['default'],
      AgentDefaultModelConfig: defaultModelMod['default'],
      AgentLoop: agentLoopMod['default'],
      TokenMeter: tokenMeterMod['default'],
    };
  })();
  return cachedMods;
}

interface ScriptedToolCall {
  readonly id: string;
  readonly name: string;
  readonly arguments: Readonly<Record<string, unknown>>;
}

interface ScriptedReply {
  readonly text?: string;
  readonly toolCalls?: readonly ScriptedToolCall[];
}

interface RecordedCall {
  readonly messages: readonly RequestMessage[];
  readonly toolNames: readonly string[];
}

type ScriptedResponder = (
  options: Readonly<GenerateOptions>,
  callIndex: number,
) => Promise<ScriptedReply> | ScriptedReply;

function withTempWorkspace<T>(prefix: string, fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  return fn(dir).finally(() => {
    rmSync(dir, { recursive: true, force: true });
  });
}

function requireDefined<T>(value: T | undefined, label: string): T {
  if (value === undefined) {
    throw new Error(`Expected ${label} to be defined`);
  }
  return value;
}

async function bootSandboxHost(options: {
  readonly rootTempDir: string;
  readonly responder: ScriptedResponder;
}) {
  const mods = await loadDshRuntimeModules();
  const sessionsDir = join(options.rootTempDir, 'sessions');
  const virtualismDir = join(options.rootTempDir, 'virtualism');
  const virtualismDbPath = join(virtualismDir, 'virtualism.sqlite');

  const ctx = new mods.ContextCtor();
  const pluginFn = ctx.plugin.bind(ctx) as (plugin: unknown, config?: unknown) => Promise<unknown>;

  await pluginFn(mods.LlmRuntime);
  await pluginFn(mods.SessionStore);
  await pluginFn(mods.SessionProjectionRegistry);
  await pluginFn(mods.sessionPersistenceSqlite, { root: sessionsDir });
  await pluginFn(mods.PersistedSessionDataService);
  await pluginFn(mods.SqliteSessionQueryEngine, { path: ':memory:', openAt: 'never' });
  await pluginFn(mods.SystemPrompt, {
    includeHarnessIdentity: false,
    includeRuntimeContext: false,
    personaPrefix: '',
    personaSuffix: '',
    toolOrder: [COMMIT_TURN_EFFECTS_TOOL_NAME, RESOLVE_MECHANIC_TOOL_NAME, '<unlisted-tools>'],
  });
  await pluginFn(mods.ToolsService);
  await pluginFn(mods.nativeToolRegistry);
  await pluginFn(mods.SandboxPolicyService, {
    mode: 'read-only',
    workspaceRoot: options.rootTempDir,
  });
  await pluginFn(mods.FsSandboxService, { cwd: options.rootTempDir });
  await pluginFn(mods.WorkingDirectoryService, { defaultDirectory: options.rootTempDir });
  await pluginFn(mods.AgentRegistry);
  await pluginFn(mods.AgentDefaultModelConfig, {
    provider: 'mock',
    model: 'mock-sandbox',
    reasoningEffort: undefined,
  });
  await pluginFn(mods.AgentLoop, { agents: [] });
  await pluginFn(mods.TokenMeter);

  const calls: RecordedCall[] = [];
  const Base = mods.LlmAdapterBase;
  class ScriptedSandboxAdapter extends Base {
    override providerInfo(provider: string): LlmProviderInfo {
      return { id: provider, name: 'Mock Sandbox Provider' };
    }
    override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
      return {
        provider,
        id: model,
        name: model,
        context: { contextWindow: 65536 },
        defaultMaxTokens: 4096,
      };
    }
    override async *stream(genOpts: GenerateOptions): AsyncIterable<StreamChunk> {
      const idx = calls.length;
      calls.push({
        messages: structuredClone(genOpts.messages),
        toolNames: (genOpts.tools ?? []).map((t) => t.name),
      });
      const reply = await options.responder(genOpts, idx);
      let blockIdx = 0;

      if (reply.text !== undefined && reply.text.length > 0) {
        const bi = blockIdx;
        blockIdx += 1;
        yield { type: 'block-start', index: bi, blockType: 'text' };
        yield { type: 'text-delta', index: bi, text: reply.text };
        yield { type: 'block-end', index: bi, block: { type: 'text', text: reply.text } };
      }

      const toolCalls = reply.toolCalls ?? [];
      for (const tc of toolCalls) {
        const bi = blockIdx;
        blockIdx += 1;
        const argsJson = JSON.stringify(tc.arguments);
        const callId = tc.id as ToolCallId;
        yield { type: 'block-start', index: bi, blockType: 'tool-call' };
        yield {
          type: 'tool-call-delta',
          index: bi,
          id: callId,
          name: tc.name,
          argumentsDelta: argsJson,
        };
        yield {
          type: 'block-end',
          index: bi,
          block: { type: 'tool-call', id: callId, name: tc.name, arguments: argsJson },
        };
      }

      const usage: TokenUsage = {
        inputTokens: 100,
        outputTokens: 40,
        cacheReadTokens: idx > 0 ? 80 : 0,
        cacheWriteTokens: idx === 0 ? 80 : 0,
        reasoningTokens: 0,
      };
      yield { type: 'usage', usage };
      yield { type: 'finish', reason: { kind: toolCalls.length > 0 ? 'tool-calls' : 'stop' } };
    }
  }

  const disposeAdapter = ctx.llm.registerAdapter(['mock'], new ScriptedSandboxAdapter());

  await pluginFn(assetsPlugin, {
    dbPath: virtualismDbPath,
    rootDir: virtualismDir,
  });
  await pluginFn(VirtualismPromptsService);
  await pluginFn(VirtualismStateService, { sessionsRoot: sessionsDir });

  const sendUserTurn = async (agent: Agent, prompt: string): Promise<void> => {
    const msg = mods.createUserMessage({
      content: [{ type: 'text', text: prompt }],
      source: { kind: 'user' },
    });
    agent.followup(msg);
    await agent.whenIdle();
  };

  const rpc = async <K extends keyof typeof VIRTUALISM_RPC_SCHEMAS>(
    endpoint: K,
    payload: unknown,
    signal: AbortSignal = new AbortController().signal,
  ): Promise<VirtualismRpcResponse<K>> => {
    const raw = await ctx.virtualismRpc.dispatch(endpoint, payload, signal);
    return VIRTUALISM_RPC_SCHEMAS[endpoint].response.parse(raw) as VirtualismRpcResponse<K>;
  };

  return {
    ctx,
    calls,
    sendUserTurn,
    rpc,
    dispose: async () => {
      disposeAdapter();
      await ctx.fiber.dispose();
    },
  };
}

function extractToolResultTextsFromMessages(
  messages: readonly RequestMessage[],
): ReadonlyMap<string, string> {
  const results = new Map<string, string>();
  for (const msg of messages) {
    if (msg.role !== 'tool') {
      continue;
    }
    const textParts: string[] = [];
    for (const block of msg.content) {
      if (block.type === 'text') {
        textParts.push(block.text);
      }
    }
    results.set(String(msg.toolCallId), textParts.join(''));
  }
  return results;
}

async function readSessionToolResultMetaByCallId(
  session: Agent['session'],
): Promise<ReadonlyMap<string, JsonObject>> {
  const out = new Map<string, JsonObject>();
  const events = await session.readEvents();
  for (const evt of events) {
    if (evt.type !== 'tool/result') {
      continue;
    }
    const callId = evt.data.message.source.callId;
    const meta = evt.data.meta;
    if (typeof meta === 'object' && meta !== null && !Array.isArray(meta)) {
      out.set(String(callId), meta as JsonObject);
    }
  }
  return out;
}

describe('Tier-1 Sandbox Runtime E2E (Worker OCap, Permissions RPC, resolve_mechanic, Branch Replay)', () => {
  it('supports dark-box ctx.state, ctx.publicState redaction, ctx.tables, deterministic dice, timeout isolation, zero ambient authority, and OCap storage/net', async () => {
    await withTempWorkspace('vt-sandbox-rpc-', async (tempDir) => {
      const host = await bootSandboxHost({
        rootTempDir: tempDir,
        responder: () => ({ text: 'ok' }),
      });

      try {
        const targetId = parseLayerId('vault-rules');
        const initialPerms = await host.rpc('sandbox/getPermissions', { targetId });
        expect(initialPerms).toEqual({ targetId, granted: {} });

        const updatedPerms = await host.rpc('sandbox/setPermissions', {
          targetId,
          granted: { storage: true, net: ['API.Lore.Test', 'api.lore.test'] },
        });
        expect(updatedPerms).toEqual({
          targetId,
          granted: { storage: true, net: ['api.lore.test'] },
        });
        expect(await host.rpc('sandbox/getPermissions', { targetId })).toEqual(updatedPerms);

        // sandbox/testScript RPC: secret state + public redaction + tables + deterministic dice + statePatch
        const contract: StateContractDef = {
          fields: {
            hp: { kind: 'integer', min: 0, max: 20 },
            secretTrap: { kind: 'boolean', visibility: 'secret' },
          },
          initialState: { hp: 12, secretTrap: true },
        };
        const testScriptCode = `
          const adv = ctx.dice.roll('2d20kh1 + 5');
          const stat = ctx.dice.roll('4d6dl1');
          return {
            adv,
            stat,
            sawSecret: ctx.state.secretTrap,
            publicHidden: ctx.publicState.secretTrap === undefined,
            lootGold: ctx.tables.loot.vault.gold,
            ambientStripped: typeof process === 'undefined' && typeof fetch === 'undefined',
            statePatch: { hp: { $delta: -3 }, secretTrap: false },
          };
        `;

        const run1 = await host.rpc('sandbox/testScript', {
          code: testScriptCode,
          worldState: { hp: 12, secretTrap: true },
          stateContract: contract,
          tables: { loot: { vault: { gold: 75 } } },
          seed: 'e2e-fixed-seed',
        });
        const run2 = await host.rpc('sandbox/testScript', {
          code: testScriptCode,
          worldState: { hp: 12, secretTrap: true },
          stateContract: contract,
          tables: { loot: { vault: { gold: 75 } } },
          seed: 'e2e-fixed-seed',
        });

        expect(run1.ok).toBe(true);
        expect(run2.ok).toBe(true);
        if (run1.ok && run2.ok) {
          expect(run1.data).toEqual(run2.data);
          expect(run1.data['sawSecret']).toBe(true);
          expect(run1.data['publicHidden']).toBe(true);
          expect(run1.data['lootGold']).toBe(75);
          expect(run1.data['ambientStripped']).toBe(true);
          expect(run1.nextWorldState).toEqual({ hp: 9, secretTrap: false });
        }

        // OCap storage persistence across testScript runs when permissions.storage is declared
        const storeRun1 = await host.rpc('sandbox/testScript', {
          code: `
            const prev = (await ctx.storage.get('streak')) ?? 0;
            await ctx.storage.set('streak', prev + 1);
            return { streak: prev + 1 };
          `,
          permissions: { storage: true },
        });
        const storeRun2 = await host.rpc('sandbox/testScript', {
          code: `
            const prev = (await ctx.storage.get('streak')) ?? 0;
            await ctx.storage.set('streak', prev + 1);
            return { streak: prev + 1 };
          `,
          permissions: { storage: true },
        });
        expect(storeRun1.ok).toBe(true);
        expect(storeRun2.ok).toBe(true);
        if (storeRun1.ok && storeRun2.ok) {
          expect(storeRun1.data['streak']).toBe(1);
          expect(storeRun2.data['streak']).toBe(2);
        }

        // Infinite loop killed cleanly via SANDBOX_TIMEOUT
        const timeoutRunner = new SandboxScriptRunner({
          kvStore: host.ctx.virtualismState.sandbox.permissionsStore,
          defaultTimeoutMs: 120,
        });
        const timeoutRes = await timeoutRunner.run({
          code: 'while (true) {}',
          seed: 'e2e-timeout',
          signal: new AbortController().signal,
        });
        expect(timeoutRes.ok).toBe(false);
        if (!timeoutRes.ok) {
          expect(timeoutRes.code).toBe('SANDBOX_TIMEOUT');
        }

        // OCap ctx.net allows granted domain and rejects unlisted domain with SANDBOX_NET_DENIED
        const netRunner = new SandboxScriptRunner({
          fetchImpl: async (url) => {
            const href = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
            return new Response(JSON.stringify({ fetched: href }), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            });
          },
        });
        const allowedNet = await netRunner.run({
          code: 'return await ctx.net.fetchJson("https://api.lore.test/entry/1");',
          seed: 'e2e-net-ok',
          declaredPermissions: { net: ['api.lore.test'] },
          grantedPermissions: updatedPerms.granted,
          signal: new AbortController().signal,
        });
        expect(allowedNet.ok).toBe(true);
        if (allowedNet.ok) {
          expect(allowedNet.data).toEqual({ fetched: 'https://api.lore.test/entry/1' });
        }

        const deniedNet = await netRunner.run({
          code: 'return await ctx.net.fetchJson("https://unlisted.example.org/data");',
          seed: 'e2e-net-deny',
          declaredPermissions: { net: ['api.lore.test', 'unlisted.example.org'] },
          grantedPermissions: updatedPerms.granted,
          signal: new AbortController().signal,
        });
        expect(deniedNet.ok).toBe(false);
        if (!deniedNet.ok) {
          expect(deniedNet.code).toBe('SANDBOX_NET_DENIED');
        }
      } finally {
        await host.dispose();
      }
    });
  });

  it('executes layer scripts via resolve_mechanic, applies statePatch (including secrets), respects OCap storage grant, falls back to built-in dice_check, and survives branch fork/replay', async () => {
    await withTempWorkspace('vt-sandbox-e2e-', async (tempDir) => {
      let stepCounter = 0;
      let capturedTurn1Xml: string | undefined;
      let capturedTurn2Xml: string | undefined;
      let capturedBuiltinXml: string | undefined;

      const host = await bootSandboxHost({
        rootTempDir: tempDir,
        responder: (genOpts) => {
          stepCounter += 1;
          const toolResults = extractToolResultTextsFromMessages(genOpts.messages);

          // Turn 1 Step 1: call custom sandbox script `disarm_vault`
          if (stepCounter === 1) {
            return {
              toolCalls: [
                {
                  id: 'tc-disarm-1',
                  name: RESOLVE_MECHANIC_TOOL_NAME,
                  arguments: {
                    mechanicId: 'disarm_vault',
                    params: { tool: 'brass-pick' },
                  },
                },
              ],
            };
          }
          // Turn 1 Step 2: read tool result and emit final prose
          if (stepCounter === 2) {
            capturedTurn1Xml = toolResults.get('tc-disarm-1');
            return {
              text: '<narration>The hidden needle trap clicks harmlessly as the vault opens.</narration>',
            };
          }
          // Turn 2 Step 1: call `disarm_vault` again (after storage permission granted) + builtin `dice_check`
          if (stepCounter === 3) {
            return {
              toolCalls: [
                {
                  id: 'tc-disarm-2',
                  name: RESOLVE_MECHANIC_TOOL_NAME,
                  arguments: {
                    mechanicId: 'disarm_vault',
                    params: { tool: 'skeleton-key' },
                  },
                },
                {
                  id: 'tc-builtin-dice',
                  name: RESOLVE_MECHANIC_TOOL_NAME,
                  arguments: {
                    mechanicId: DICE_CHECK_MECHANIC_ID,
                    params: { sides: 20, count: 1, dc: 10 },
                  },
                },
              ],
            };
          }
          // Turn 2 Step 2: capture both tool results and conclude
          if (stepCounter === 4) {
            capturedTurn2Xml = toolResults.get('tc-disarm-2');
            capturedBuiltinXml = toolResults.get('tc-builtin-dice');
            return {
              text: '<narration>You catalog the recovered ledger inside the chamber.</narration>',
            };
          }
          // Forked Turn 2 Step 1: simple prose response on forked branch
          return {
            text: '<narration>On the alternate timeline, you leave the vault sealed and step back.</narration>',
          };
        },
      });

      try {
        const scenarioId = parseLayerId('clockwork-vault');
        const elenaId = parseCharacterId('elena');
        const layerDef: PromptLayerDef = {
          id: scenarioId,
          version: '1.0.0',
          title: 'Clockwork Vault',
          kind: 'vrecipe',
          sections: {
            'premise:vault': {
              order: 100,
              content: 'An arcane clockwork vault beneath Mistport harbor.',
            },
          },
          state: {
            fieldsPatch: {
              hp: { kind: 'integer', min: 0, max: 20 },
              gold: { kind: 'integer', min: 0, max: 500 },
              trapArmed: { kind: 'boolean', visibility: 'secret' },
              vaultCode: { kind: 'string', visibility: 'secret' },
            },
            initialStateMerge: {
              hp: 15,
              gold: 10,
              trapArmed: true,
              vaultCode: 'OMEGA-7',
            },
          },
          capabilities: {
            [BUILTIN_CAPABILITY_IDS.cast]: {
              actors: {
                [elenaId]: {
                  id: elenaId,
                  name: 'Elena Vance',
                  aliases: ['Watchmaker'],
                  presentation: {
                    displayName: 'Elena Vance',
                    accentHue: 210,
                    avatarStyle: 'portrait',
                    sprites: {},
                  },
                },
              },
            },
          },
          tables: {
            vaultLoot: {
              chest: { gold: 25, trapDamage: 4 },
            },
          },
          scripts: {
            disarm_vault: {
              id: 'disarm_vault',
              description: 'Resolve hidden vault trap adjudication and loot distribution',
              code: `
                const roll = ctx.dice.roll('2d20kh1 + 5');
                const loot = ctx.tables.vaultLoot.chest;
                const memoryHits = ctx.memory.search('lantern', 5);
                const sawTrap = ctx.state.trapArmed === true;
                const publicRedacted = ctx.publicState.trapArmed === undefined && ctx.publicState.vaultCode === undefined;
                let storageVisits = null;
                if (ctx.storage !== undefined) {
                  const prev = (await ctx.storage.get('disarm_runs')) ?? 0;
                  storageVisits = prev + 1;
                  await ctx.storage.set('disarm_runs', storageVisits);
                }
                const damage = sawTrap ? loot.trapDamage : 0;
                return {
                  toolUsed: args.tool,
                  rollTotal: roll.total,
                  sawTrap,
                  publicRedacted,
                  actorCount: Object.keys(ctx.actors).length,
                  memoryHitCount: memoryHits.length,
                  storageVisits,
                  statePatch: sawTrap
                    ? { hp: { $delta: -damage }, gold: { $delta: loot.gold }, trapArmed: false }
                    : { gold: { $delta: 5 } },
                };
              `,
            },
          },
          permissions: {
            storage: true,
          },
        };

        await host.rpc('layers/save', { layer: layerDef });

        const created = await host.rpc('sessions/createFromLayers', {
          entryLayerIds: [scenarioId],
        });
        expect(created.activeToolNames).toEqual([
          COMMIT_TURN_EFFECTS_TOOL_NAME,
          RESOLVE_MECHANIC_TOOL_NAME,
        ]);

        const rootAgent = requireDefined(host.ctx.agents.get(created.sessionId), 'root agent');

        // Turn 1: storage NOT granted yet -> ctx.storage is undefined, secret trap disarmed via statePatch!
        await host.sendUserTurn(
          rootAgent,
          'I hold up my brass lantern and carefully disarm the clockwork vault.',
        );

        // Verify model-facing XML tool result for sandbox script
        const turn1Xml = requireDefined(capturedTurn1Xml, 'turn 1 sandbox tool XML');
        expect(turn1Xml).toContain('<mechanic_result id="disarm_vault" status="ok">');
        expect(turn1Xml).toContain('<field name="toolUsed">brass-pick</field>');
        expect(turn1Xml).toContain('<field name="sawTrap">true</field>');
        expect(turn1Xml).toContain('<field name="storageVisits">null</field>');

        // Verify durable session tool/result meta preserves exact lossless JSON
        const turn1Metas = await readSessionToolResultMetaByCallId(rootAgent.session);
        const turn1Payload = requireDefined(
          turn1Metas.get('tc-disarm-1'),
          'turn 1 sandbox tool result meta',
        );
        expect(turn1Payload['ok']).toBe(true);
        expect(turn1Payload['mechanicId']).toBe('disarm_vault');
        const turn1Data = turn1Payload['data'] as JsonObject;
        expect(turn1Data['toolUsed']).toBe('brass-pick');
        expect(turn1Data['sawTrap']).toBe(true);
        expect(turn1Data['publicRedacted']).toBe(true);
        expect(turn1Data['actorCount']).toBe(1);
        expect(turn1Data['memoryHitCount']).toBe(1);
        expect(turn1Data['storageVisits']).toBeNull();

        // Authoritative worldState has BOTH public (hp, gold) and secret (trapArmed) mutations applied
        const afterTurn1 = host.ctx.virtualismState.worldStateOf(rootAgent.session);
        expect(afterTurn1.worldState).toEqual({
          hp: 11,
          gold: 35,
          trapArmed: false,
          vaultCode: 'OMEGA-7',
        });
        // Public projection still strips secret fields
        const publicAfterTurn1 = projectPublicStateView(afterTurn1.worldState, afterTurn1.contract);
        expect(publicAfterTurn1).toEqual({ hp: 11, gold: 35 });

        // Grant storage permission via RPC and run Turn 2
        await host.rpc('sandbox/setPermissions', {
          targetId: scenarioId,
          granted: { storage: true },
        });
        await host.sendUserTurn(rootAgent, 'Search the inner compartment with the lantern.');

        const turn2Xml = requireDefined(capturedTurn2Xml, 'turn 2 sandbox tool XML');
        expect(turn2Xml).toContain('<mechanic_result id="disarm_vault" status="ok">');
        expect(turn2Xml).toContain('<field name="sawTrap">false</field>');
        expect(turn2Xml).toContain('<field name="storageVisits">1</field>');

        const builtinXml = requireDefined(capturedBuiltinXml, 'builtin dice_check XML');
        expect(builtinXml).toContain('<mechanic_result id="dice_check" status="ok"');

        const turn2Metas = await readSessionToolResultMetaByCallId(rootAgent.session);
        const turn2Payload = requireDefined(
          turn2Metas.get('tc-disarm-2'),
          'turn 2 sandbox tool result meta',
        );
        expect(turn2Payload['ok']).toBe(true);
        const turn2Data = turn2Payload['data'] as JsonObject;
        expect(turn2Data['sawTrap']).toBe(false);
        expect(turn2Data['storageVisits']).toBe(1);

        // Built-in dice_check mechanic fallthrough worked alongside sandbox script!
        const builtinPayload = requireDefined(
          turn2Metas.get('tc-builtin-dice'),
          'builtin dice_check result meta',
        );
        expect(builtinPayload['ok']).toBe(true);
        expect(builtinPayload['mechanicId']).toBe(DICE_CHECK_MECHANIC_ID);

        const afterTurn2 = host.ctx.virtualismState.worldStateOf(rootAgent.session);
        expect(afterTurn2.worldState).toEqual({
          hp: 11,
          gold: 40,
          trapArmed: false,
          vaultCode: 'OMEGA-7',
        });

        // Branch fork at Turn 2 via editAndForkTurn: forked session replays Turn 1's statePatch cleanly!
        const forked = await host.rpc('branches/editAndForkTurn', {
          sessionId: created.sessionId,
          turn: 2,
          editedPrompt: 'Actually, step away from the vault without taking more gold.',
        });
        const forkedSessionId: SessionId = forked.sessionId;
        const forkedAgent = requireDefined(host.ctx.agents.get(forkedSessionId), 'forked agent');
        const forkedState = host.ctx.virtualismState.worldStateOf(forkedAgent.session);

        // Turn 1's sandbox statePatch (hp=11, gold=35, trapArmed=false) survived zero-copy branch fork,
        // while Turn 2's +5 gold from the original branch was NOT carried onto the forked branch!
        expect(forkedState.worldState).toEqual({
          hp: 11,
          gold: 35,
          trapArmed: false,
          vaultCode: 'OMEGA-7',
        });
      } finally {
        await host.dispose();
      }
    });
  });
});
