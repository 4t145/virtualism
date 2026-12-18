import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Context } from '@deepseek-ai/cordis';
import type { Agent, AgentHandle } from '@deepseek-ai/dsh-agent';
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
import {
  encodePolyglotPoster,
  parsePngChunks,
  readVirtualismRefFromPng,
  VirtualismAssetsService,
} from '../packages/assets/src/index.ts';
import LiteraryCompactionEngine, {
  RECALL_MEMORY_MECHANIC_ID,
} from '../packages/compaction-rp/src/index.ts';
import {
  type ImageProtocolAdapter,
  type ImageProtocolRequest,
  registerImageGenRpcHandlers,
  VirtualismImageGenService,
} from '../packages/image-gen/src/index.ts';
import * as layerFramePlugin from '../packages/layer-frame/src/index.ts';
import {
  FRAME_LAYER_VERSION,
  NARRATIVE_IMMUNITY_LAYER_ID,
} from '../packages/layer-frame/src/index.ts';
import VirtualismMultiActorService from '../packages/multi-actor/src/index.ts';
import VirtualismPromptsService from '../packages/prompt-composer/src/index.ts';
import {
  BUILTIN_CAPABILITY_IDS,
  type CharacterId,
  formatWorkspaceAssetUri,
  isCasAssetUri,
  type JsonObject,
  type LayerId,
  type PromptLayerDef,
  parseAssetUri,
  parseCharacterId,
  parseLayerId,
  parseWorkspaceRelPath,
  type TurnCacheDiagnostic,
  VIRTUALISM_RPC_SCHEMAS,
  type VirtualismRpcResponse,
} from '../packages/shared/src/index.ts';
import VirtualismStateService, {
  COMMIT_TURN_EFFECTS_TOOL_NAME,
  createSeededDiceRoller,
  DICE_CHECK_MECHANIC_ID,
  GENERATE_IMAGE_TOOL_NAME,
  type MechanicExecutionContext,
  type MechanicHandlerResult,
  RESOLVE_MECHANIC_TOOL_NAME,
  REVEAL_SECRET_MECHANIC_ID,
  readOptionalFiniteNumberPath,
  rollSeededD20,
  runDiceCheckMechanic,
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
const requireFromAssets = createRequire(
  realpathSync(join(REPO_ROOT, 'packages/assets/package.json')),
);

interface DshRuntimeModules {
  readonly ContextCtor: new () => Context;
  readonly LlmRuntime: unknown;
  readonly LlmAdapterBase: new () => LlmAdapter;
  readonly createUserMessage: (input: {
    readonly content: readonly ContentBlock[];
    readonly source: { readonly kind: 'user' };
  }) => Parameters<Agent['followup']>[0];
  readonly extractTextContent: (
    content: readonly ContentBlock[],
    options?: { readonly separator?: string; readonly trim?: boolean },
  ) => string;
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
  readonly SubagentRuntime: unknown;
  readonly subagentSpawnInProcess: unknown;
  readonly zipSync: (
    data: Record<string, Uint8Array>,
    opts?: { readonly level?: number },
  ) => Uint8Array;
  readonly strToU8: (str: string) => Uint8Array;
  readonly PngCtor: new (opts: {
    readonly width: number;
    readonly height: number;
  }) => {
    readonly data: Uint8Array;
  };
  readonly writePngSync: (
    png: { readonly data: Uint8Array },
    opts?: { readonly colorType?: number },
  ) => Buffer;
}

let cachedRuntimeModules: Promise<DshRuntimeModules> | undefined;

async function importResolved(
  resolver: NodeRequire,
  specifier: string,
): Promise<Record<string, unknown>> {
  const fileUrl = pathToFileURL(realpathSync(resolver.resolve(specifier))).href;
  const loaded: unknown = await import(fileUrl);
  if (typeof loaded !== 'object' || loaded === null) {
    throw new Error(`Expected module namespace object for ${specifier}`);
  }
  return loaded as Record<string, unknown>;
}

function loadDshRuntimeModules(): Promise<DshRuntimeModules> {
  if (cachedRuntimeModules !== undefined) {
    return cachedRuntimeModules;
  }
  cachedRuntimeModules = (async () => {
    const [
      cordisMod,
      llmMod,
      llmMsgMod,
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
      subagentMod,
      subagentSpawnMod,
      fflateMod,
      pngjsMod,
    ] = await Promise.all([
      importResolved(requireFromDshBase, '@deepseek-ai/cordis'),
      importResolved(requireFromDshBase, '@deepseek-ai/dsh-llm'),
      importResolved(requireFromDshBase, '@deepseek-ai/dsh-llm/message'),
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
      importResolved(requireFromDshBase, '@deepseek-ai/dsh-subagent'),
      importResolved(requireFromDshBase, '@deepseek-ai/dsh-subagent-spawn-in-process'),
      importResolved(requireFromAssets, 'fflate'),
      importResolved(requireFromAssets, 'pngjs'),
    ]);

    const pngNamespace = pngjsMod['PNG'] as {
      new (opts: {
        readonly width: number;
        readonly height: number;
      }): {
        readonly data: Uint8Array;
      };
      readonly sync: {
        readonly write: (
          png: { readonly data: Uint8Array },
          opts?: { readonly colorType?: number },
        ) => Buffer;
      };
    };

    return {
      ContextCtor: cordisMod['Context'] as DshRuntimeModules['ContextCtor'],
      LlmRuntime: llmMod['default'],
      LlmAdapterBase: llmMod['LlmAdapter'] as DshRuntimeModules['LlmAdapterBase'],
      createUserMessage: llmMod['createUserMessage'] as DshRuntimeModules['createUserMessage'],
      extractTextContent: llmMsgMod[
        'extractTextContent'
      ] as DshRuntimeModules['extractTextContent'],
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
      SubagentRuntime: subagentMod['default'],
      subagentSpawnInProcess: subagentSpawnMod,
      zipSync: fflateMod['zipSync'] as DshRuntimeModules['zipSync'],
      strToU8: fflateMod['strToU8'] as DshRuntimeModules['strToU8'],
      PngCtor: pngNamespace,
      writePngSync: pngNamespace.sync.write.bind(pngNamespace.sync),
    };
  })();
  return cachedRuntimeModules;
}

interface ScriptedToolCall {
  readonly id: string;
  readonly name: string;
  readonly arguments: Readonly<Record<string, unknown>>;
}

interface ScriptedModelReply {
  readonly reasoning?: string;
  readonly text?: string;
  readonly toolCalls?: readonly ScriptedToolCall[];
  readonly usage?: TokenUsage;
  /** Invoked after emitting an initial delta so tests can trigger mid-stream cancellation. */
  readonly onMidStream?: (options: Readonly<GenerateOptions>) => Promise<void> | void;
}

interface RecordedLlmCall {
  readonly callIndex: number;
  readonly provider: string;
  readonly model: string;
  readonly purpose?: string;
  readonly sessionId?: SessionId;
  readonly messages: readonly RequestMessage[];
  readonly toolNames: readonly string[];
  readonly tools: NonNullable<GenerateOptions['tools']>;
}

type ScriptedResponder = (
  options: Readonly<GenerateOptions>,
  callIndex: number,
) => Promise<ScriptedModelReply> | ScriptedModelReply;

function createScriptedAdapter(
  mods: DshRuntimeModules,
  responder: ScriptedResponder,
): {
  readonly adapter: LlmAdapter;
  readonly calls: RecordedLlmCall[];
} {
  const calls: RecordedLlmCall[] = [];
  const Base = mods.LlmAdapterBase;

  class ScriptedNarrativeLlmAdapter extends Base {
    override providerInfo(provider: string): LlmProviderInfo {
      return { id: provider, name: 'Deterministic Scripted Narrative Provider' };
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

    override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
      const callIndex = calls.length;
      calls.push({
        callIndex,
        provider: options.provider,
        model: options.model,
        ...(options.purpose !== undefined ? { purpose: String(options.purpose) } : {}),
        ...(options.sessionId !== undefined ? { sessionId: options.sessionId } : {}),
        messages: structuredClone(options.messages),
        toolNames: (options.tools ?? []).map((t) => t.name),
        tools: structuredClone(options.tools ?? []),
      });

      const reply = await responder(options, callIndex);

      let blockIdx = 0;
      if (reply.reasoning !== undefined && reply.reasoning.length > 0) {
        const idx = blockIdx;
        blockIdx += 1;
        yield { type: 'block-start', index: idx, blockType: 'reasoning' };
        yield { type: 'reasoning-delta', index: idx, text: reply.reasoning };
        yield {
          type: 'block-end',
          index: idx,
          block: { type: 'reasoning', text: reply.reasoning },
        };
      }

      if (reply.text !== undefined && reply.text.length > 0) {
        const idx = blockIdx;
        blockIdx += 1;
        yield { type: 'block-start', index: idx, blockType: 'text' };

        if (reply.onMidStream !== undefined) {
          const splitAt = Math.max(1, Math.floor(reply.text.length / 2));
          yield { type: 'text-delta', index: idx, text: reply.text.slice(0, splitAt) };
          await reply.onMidStream(options);
          if (options.signal?.aborted === true) {
            yield {
              type: 'finish',
              reason: {
                kind: 'aborted',
                failure: { code: 'ABORTED', message: 'Cancelled mid-stream' },
              },
            };
            return;
          }
          yield { type: 'text-delta', index: idx, text: reply.text.slice(splitAt) };
        } else {
          yield { type: 'text-delta', index: idx, text: reply.text };
        }

        yield { type: 'block-end', index: idx, block: { type: 'text', text: reply.text } };
      } else if (reply.onMidStream !== undefined) {
        await reply.onMidStream(options);
        if (options.signal?.aborted === true) {
          yield {
            type: 'finish',
            reason: {
              kind: 'aborted',
              failure: { code: 'ABORTED', message: 'Cancelled mid-stream' },
            },
          };
          return;
        }
      }

      const toolCalls = reply.toolCalls ?? [];
      for (const tc of toolCalls) {
        const idx = blockIdx;
        blockIdx += 1;
        const argsJson = JSON.stringify(tc.arguments);
        const callId = tc.id as ToolCallId;
        yield { type: 'block-start', index: idx, blockType: 'tool-call' };
        yield {
          type: 'tool-call-delta',
          index: idx,
          id: callId,
          name: tc.name,
          argumentsDelta: argsJson,
        };
        yield {
          type: 'block-end',
          index: idx,
          block: {
            type: 'tool-call',
            id: callId,
            name: tc.name,
            arguments: argsJson,
          },
        };
      }

      const defaultUsage: TokenUsage = {
        inputTokens: 120 + options.messages.length * 10,
        outputTokens: 48,
        cacheReadTokens: callIndex > 0 ? 100 : 0,
        cacheWriteTokens: callIndex === 0 ? 100 : 0,
        reasoningTokens: reply.reasoning !== undefined ? 16 : 0,
      };

      yield { type: 'usage', usage: reply.usage ?? defaultUsage };
      yield {
        type: 'finish',
        reason: { kind: toolCalls.length > 0 ? 'tool-calls' : 'stop' },
      };
    }
  }

  return { adapter: new ScriptedNarrativeLlmAdapter(), calls };
}

interface BootedFullStackHost {
  readonly ctx: Context;
  readonly mods: DshRuntimeModules;
  readonly calls: RecordedLlmCall[];
  readonly sessionsDir: string;
  readonly virtualismDir: string;
  readonly virtualismDbPath: string;
  readonly sendUserTurn: (agent: Agent, prompt: string) => Promise<void>;
  readonly rpc: <K extends keyof typeof VIRTUALISM_RPC_SCHEMAS>(
    endpoint: K,
    payload: unknown,
    signal?: AbortSignal,
  ) => Promise<VirtualismRpcResponse<K>>;
  readonly dispose: () => Promise<void>;
}

async function bootFullStackHost(options: {
  readonly rootTempDir: string;
  readonly responder: ScriptedResponder;
  readonly compactionKeepRecentTurns?: number;
}): Promise<BootedFullStackHost> {
  const mods = await loadDshRuntimeModules();
  const sessionsDir = join(options.rootTempDir, 'sessions');
  const virtualismDir = join(options.rootTempDir, 'virtualism');
  const virtualismDbPath = join(virtualismDir, 'virtualism.sqlite');

  const ctx = new mods.ContextCtor();
  const pluginFn = ctx.plugin.bind(ctx) as (plugin: unknown, config?: unknown) => Promise<unknown>;

  // Core DSH runtime stack mirroring profiles/virtualism/cordis.patch.yml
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
    model: 'mock-rp',
    reasoningEffort: undefined,
  });
  await pluginFn(mods.AgentLoop, { agents: [] });
  await pluginFn(mods.TokenMeter);
  await pluginFn(mods.SubagentRuntime);
  await pluginFn(mods.subagentSpawnInProcess, { providerName: 'spawn' });

  const { adapter, calls } = createScriptedAdapter(mods, options.responder);
  const disposeAdapter = ctx.llm.registerAdapter(['mock'], adapter);

  // All Virtualism host packages mounted through real Cordis service resolution (bare universal core)
  await pluginFn(assetsPlugin, {
    dbPath: virtualismDbPath,
    rootDir: virtualismDir,
  });
  await pluginFn(VirtualismPromptsService);
  await pluginFn(VirtualismStateService, { sessionsRoot: sessionsDir });
  await pluginFn(VirtualismMultiActorService);
  await pluginFn(LiteraryCompactionEngine, {
    keepRecentTurns: options.compactionKeepRecentTurns ?? 2,
    auto: false,
  });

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
    mods,
    calls,
    sessionsDir,
    virtualismDir,
    virtualismDbPath,
    sendUserTurn,
    rpc,
    dispose: async () => {
      disposeAdapter();
      await ctx.fiber.dispose();
    },
  };
}

function makeSolidPng(
  mods: DshRuntimeModules,
  width: number,
  height: number,
  rgb: readonly [number, number, number],
): Uint8Array {
  const png = new mods.PngCtor({ width, height });
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      png.data[idx] = rgb[0];
      png.data[idx + 1] = rgb[1];
      png.data[idx + 2] = rgb[2];
      png.data[idx + 3] = 255;
    }
  }
  const buf = mods.writePngSync(png, { colorType: 6 });
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

function extractMessageText(mods: DshRuntimeModules, msg: RequestMessage | undefined): string {
  if (msg === undefined) {
    return '';
  }
  return mods.extractTextContent(msg.content, { separator: '\n' });
}

function countOccurrences(haystack: string, needle: string): number {
  if (needle.length === 0) {
    return 0;
  }
  let count = 0;
  let pos = 0;
  while (true) {
    const idx = haystack.indexOf(needle, pos);
    if (idx === -1) {
      break;
    }
    count += 1;
    pos = idx + needle.length;
  }
  return count;
}

function requireDefined<T>(value: T | undefined | null, label: string): T {
  if (value === undefined || value === null) {
    throw new Error(`Expected ${label} to be defined`);
  }
  return value;
}

async function withTempWorkspace<T>(
  prefix: string,
  fn: (tempDir: string) => Promise<T>,
): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function buildMultiSpritePolyglotCard(
  mods: DshRuntimeModules,
  options: {
    readonly worldLayerId: LayerId;
    readonly characterId: CharacterId;
    readonly scenarioLayerId: LayerId;
  },
): Uint8Array {
  const avatarPng = makeSolidPng(mods, 24, 24, [180, 120, 60]);
  const calmSpritePng = makeSolidPng(mods, 24, 24, [70, 140, 190]);
  const tenseSpritePng = makeSolidPng(mods, 24, 24, [190, 60, 70]);
  const characterLayerId = parseLayerId(options.characterId);

  const worldLayer: PromptLayerDef = {
    id: options.worldLayerId,
    version: '1.0.0',
    title: 'Clockwork Harbor',
    archetype: 'lore',
    playable: false,
    sections: {
      'world:axiom-clockwork': {
        order: 1,
        content: 'AXIOM_V1: Every tide obeys the bronze pendulum of Clockwork Harbor.',
      },
    },
    triggers: {
      'belltower-lore': {
        order: 1,
        channel: 'lore',
        anchors: ['belltower'],
        scanWindowTurns: 2,
        lifecycle: { stickyTurns: 2 },
        content: 'LORE_BELLTOWER: The belltower hides a sealed astrolabe chamber.',
      },
      'low-hp-rule': {
        order: 1,
        channel: 'rule',
        guard: 'state.actors.elena.hp < 10',
        content: 'RULE_LOW_HP: Describe shortness of breath when HP drops below 10.',
      },
    },
    state: {
      fieldsPatch: {
        actors: {
          kind: 'collection',
          itemFields: {
            hp: { kind: 'integer', min: 0, maxRef: 'maxHp' },
            maxHp: { kind: 'integer', min: 1, max: 100 },
            perception: { kind: 'integer', min: 0, max: 20 },
          },
        },
        coins: { kind: 'integer', min: 0, max: 1000 },
        clueFound: { kind: 'boolean' },
        lanternLit: { kind: 'boolean' },
        branchTag: { kind: 'string' },
        secretVaultCode: { kind: 'string', visibility: 'secret' },
      },
      initialStateMerge: {
        actors: {
          elena: { hp: 16, maxHp: 20, perception: 4 },
        },
        coins: 20,
        clueFound: false,
        lanternLit: false,
        branchTag: 'start',
        secretVaultCode: 'VAULT-OMEGA-9',
      },
    },
  };

  const characterLayer: PromptLayerDef = {
    id: characterLayerId,
    version: '1.0.0',
    title: 'Elena Vance',
    archetype: 'persona',
    playable: false,
    sections: {
      'persona:elena': {
        order: 200,
        actor: options.characterId,
        content: [
          'CHAR_V1_ELENA: Clockwork detective who inspects every brass gear twice.',
          'Speech style: Crisp, observant, measured.',
        ].join('\n'),
      },
    },
    capabilities: {
      [BUILTIN_CAPABILITY_IDS.cast]: {
        actors: {
          [options.characterId]: {
            id: options.characterId,
            name: 'Elena Vance',
            presentation: {
              avatar: '../assets/elena-avatar.png',
              sprites: {
                calm: '../assets/elena-calm.png',
                tense: '../assets/elena-tense.png',
              },
            },
          },
        },
      },
    },
  };

  const scenarioLayer: PromptLayerDef = {
    id: options.scenarioLayerId,
    version: '1.0.0',
    title: 'The Bronze Pendulum',
    archetype: 'recipe',
    playable: true,
    includes: [options.worldLayerId, characterLayerId],
    capabilities: {
      [BUILTIN_CAPABILITY_IDS.dramaXml]: true,
      [BUILTIN_CAPABILITY_IDS.mechanics]: true,
      [BUILTIN_CAPABILITY_IDS.openings]: {
        items: {
          'pier-arrival': {
            id: 'pier-arrival',
            order: 10,
            title: 'Fog at Pier Nine',
            segments: [
              {
                kind: 'narration',
                id: 'open-1',
                markdown: 'Harbor fog curls over the iron pier.',
                closed: true,
              },
              {
                kind: 'speech',
                id: 'open-2',
                characterId: options.characterId,
                attributes: { emotion: 'calm' },
                markdown: 'Keep your ledger dry — the night watch is late.',
                closed: true,
              },
            ],
          },
        },
      },
    },
  };

  const zipArchive = mods.zipSync(
    {
      'package.json': mods.strToU8(
        JSON.stringify({
          name: '@community/clockwork-harbor',
          version: '1.0.0',
          virtualism: {
            schemaVersion: 1,
            layers: [
              './layers/clockwork-harbor.json',
              './layers/elena.json',
              './layers/bronze-pendulum.json',
            ],
          },
        }),
      ),
      'layers/clockwork-harbor.json': mods.strToU8(JSON.stringify(worldLayer)),
      'layers/elena.json': mods.strToU8(JSON.stringify(characterLayer)),
      'layers/bronze-pendulum.json': mods.strToU8(JSON.stringify(scenarioLayer)),
      'assets/elena-avatar.png': avatarPng,
      'assets/elena-calm.png': calmSpritePng,
      'assets/elena-tense.png': tenseSpritePng,
    },
    { level: 6 },
  );

  const coverPng = makeSolidPng(mods, 320, 320, [24, 34, 58]);
  return encodePolyglotPoster({
    coverPng,
    zipArchive,
    sourceUrl: 'https://cards.virtualism.example/clockwork-harbor.vtavern',
    embedQrBadge: true,
  }).polyglotBytes;
}

function buildMultiActorArchive(
  mods: DshRuntimeModules,
  options: {
    readonly worldLayerId: LayerId;
    readonly elenaId: CharacterId;
    readonly marcusId: CharacterId;
    readonly scenarioLayerId: LayerId;
  },
): Uint8Array {
  const elenaAvatar = makeSolidPng(mods, 16, 16, [120, 90, 180]);
  const marcusAvatar = makeSolidPng(mods, 16, 16, [60, 150, 110]);
  const elenaLayerId = parseLayerId(options.elenaId);
  const marcusLayerId = parseLayerId(options.marcusId);

  const worldLayer: PromptLayerDef = {
    id: options.worldLayerId,
    version: '1.0.0',
    title: 'Observatory Council',
    archetype: 'lore',
    playable: false,
    sections: {
      'world:council-axiom': {
        order: 1,
        content: 'COUNCIL_AXIOM: The observatory vault seals at midnight.',
      },
    },
    state: {
      fieldsPatch: {
        doorUnlocked: { kind: 'boolean', visibility: 'public' },
        coins: { kind: 'integer', visibility: 'public', min: 0, max: 500 },
        vaultPassphrase: { kind: 'string', visibility: 'secret' },
      },
      initialStateMerge: {
        doorUnlocked: false,
        coins: 50,
        vaultPassphrase: 'SECRET-OBSERVATORY-42',
      },
    },
  };

  const elenaLayer: PromptLayerDef = {
    id: elenaLayerId,
    version: '1.0.0',
    title: 'Elena Vance',
    archetype: 'persona',
    playable: false,
    sections: {
      'persona:elena': {
        order: 200,
        actor: options.elenaId,
        content: 'ELENA_ONLY_IDENTITY: Horologist loyal to the brass guild.',
      },
    },
    capabilities: {
      [BUILTIN_CAPABILITY_IDS.cast]: {
        actors: {
          [options.elenaId]: {
            id: options.elenaId,
            name: 'Elena Vance',
            presentation: { avatar: '../assets/elena.png' },
          },
        },
      },
    },
  };

  const marcusLayer: PromptLayerDef = {
    id: marcusLayerId,
    version: '1.0.0',
    title: 'Marcus Vale',
    archetype: 'persona',
    playable: false,
    sections: {
      'persona:marcus': {
        order: 210,
        actor: options.marcusId,
        content: 'MARCUS_ONLY_IDENTITY: Blind archivist who decodes wax seals by touch.',
      },
    },
    capabilities: {
      [BUILTIN_CAPABILITY_IDS.cast]: {
        actors: {
          [options.marcusId]: {
            id: options.marcusId,
            name: 'Marcus Vale',
            presentation: { avatar: '../assets/marcus.png' },
          },
        },
      },
    },
  };

  const scenarioLayer: PromptLayerDef = {
    id: options.scenarioLayerId,
    version: '1.0.0',
    title: 'Council of Brass',
    archetype: 'recipe',
    playable: true,
    includes: [options.worldLayerId, elenaLayerId, marcusLayerId],
    capabilities: {
      [BUILTIN_CAPABILITY_IDS.dramaXml]: true,
      [BUILTIN_CAPABILITY_IDS.mechanics]: true,
      [BUILTIN_CAPABILITY_IDS.multiActor]: { maxActorsPerTurn: 2 },
    },
  };

  return mods.zipSync(
    {
      'package.json': mods.strToU8(
        JSON.stringify({
          name: '@community/observatory-council',
          version: '1.0.0',
          virtualism: {
            schemaVersion: 1,
            layers: [
              './layers/observatory.json',
              './layers/elena.json',
              './layers/marcus.json',
              './layers/council.json',
            ],
          },
        }),
      ),
      'layers/observatory.json': mods.strToU8(JSON.stringify(worldLayer)),
      'layers/elena.json': mods.strToU8(JSON.stringify(elenaLayer)),
      'layers/marcus.json': mods.strToU8(JSON.stringify(marcusLayer)),
      'layers/council.json': mods.strToU8(JSON.stringify(scenarioLayer)),
      'assets/elena.png': elenaAvatar,
      'assets/marcus.png': marcusAvatar,
    },
    { level: 6 },
  );
}

describe('Virtualism full-stack Cordis + SQLite E2E narrative engine', () => {
  it('boots all 6 Virtualism host packages together inside a real Cordis Context with exact toolOrder and all RPC/mechanic registrations', async () => {
    await withTempWorkspace('vt-e2e-boot-', async (tempDir) => {
      const host = await bootFullStackHost({
        rootTempDir: tempDir,
        responder: () => ({
          text: '<narration>The lantern flickers to life.</narration>',
        }),
      });

      try {
        expect(host.ctx.virtualismDb).toBeDefined();
        expect(host.ctx.virtualismRpc).toBeDefined();
        expect(host.ctx.virtualismAssets).toBeDefined();
        expect(host.ctx.virtualismPrompts).toBeDefined();
        expect(host.ctx.virtualismTriggers).toBeDefined();
        expect(host.ctx.virtualismState).toBeDefined();
        expect(host.ctx.virtualismMechanics).toBeDefined();
        expect(host.ctx.virtualismMultiActor).toBeDefined();
        expect(host.ctx.compaction).toBeDefined();

        expect(host.ctx.virtualismRpc.listEndpoints()).toEqual([
          'assets/approveCodeTrust',
          'assets/exportBundle',
          'assets/importFromUrl',
          'assets/list',
          'assets/listMedia',
          'assets/uploadMedia',
          'branches/editAndForkTurn',
          'branches/listSiblings',
          'branches/swipeTurn',
          'diagnostics/turnCache',
          'layers/delete',
          'layers/list',
          'layers/moveFolder',
          'layers/previewStack',
          'layers/save',
          'layers/saveBatch',
          'models/getGenerationParams',
          'models/setDefault',
          'models/setGenerationParams',
          'rooms/sendTurn',
          'sandbox/getPermissions',
          'sandbox/setPermissions',
          'sandbox/testScript',
          'sessions/createFromLayers',
          'sessions/delete',
          'sessions/getScenarioSyncStatus',
          'sessions/listCatalogMeta',
          'sessions/regenerateStoryImage',
          'sessions/submitLocalAction',
          'sessions/syncScenarioPrompt',
          'sessions/updateCatalogMeta',
          'studio/createSession',
          'studio/setWorkspaceContext',
          'triggers/probe',
          'workspace/createDirectory',
          'workspace/createUnit',
          'workspace/deleteEntry',
          'workspace/getRevision',
          'workspace/getSnapshot',
          'workspace/moveEntry',
          'workspace/readFile',
          'workspace/uploadBinary',
          'workspace/writeFile',
          'workspaceGit/checkoutBranch',
          'workspaceGit/commit',
          'workspaceGit/discardChanges',
          'workspaceGit/getDiff',
          'workspaceGit/getStatus',
          'workspaceGit/init',
          'workspaceGit/pull',
          'workspaceGit/push',
          'workspaceGit/restore',
          'workspaceGit/setRemote',
        ]);

        expect(host.ctx.virtualismMechanics.has(DICE_CHECK_MECHANIC_ID)).toBe(true);
        expect(host.ctx.virtualismMechanics.has(REVEAL_SECRET_MECHANIC_ID)).toBe(true);
        expect(host.ctx.virtualismMechanics.has(RECALL_MEMORY_MECHANIC_ID)).toBe(true);

        // Import scenario layers, create session, run 1 turn and verify static toolOrder
        const worldLayerId = parseLayerId('clockwork-harbor');
        const elenaId = parseCharacterId('elena');
        const scenarioLayerId = parseLayerId('bronze-pendulum');
        const polyglot = buildMultiSpritePolyglotCard(host.mods, {
          worldLayerId,
          characterId: elenaId,
          scenarioLayerId,
        });

        const imported = await host.ctx.virtualismAssets.importArchive(polyglot, {
          signal: new AbortController().signal,
        });
        expect(imported.kind).toBe('imported-fast');

        const created = await host.rpc('sessions/createFromLayers', {
          entryLayerIds: [scenarioLayerId],
          openingId: 'pier-arrival',
        });
        const agent = requireDefined(host.ctx.agents.get(created.sessionId), 'created agent');
        await host.sendUserTurn(agent, 'Check the pier.');

        expect(host.calls).toHaveLength(1);
        expect(host.calls[0]?.toolNames).toEqual([
          COMMIT_TURN_EFFECTS_TOOL_NAME,
          RESOLVE_MECHANIC_TOOL_NAME,
        ]);
      } finally {
        await host.dispose();
      }
    });
  });

  it('E2E 1 — Polyglot PNG+ZIP import, session-lock anti-corruption ("防炸档"), and cold SQLite V4 restore', async () => {
    await withTempWorkspace('vt-e2e-polyglot-cold-', async (tempDir) => {
      const worldLayerId = parseLayerId('clockwork-harbor');
      const elenaId = parseCharacterId('elena');
      const elenaLayerId = parseLayerId('elena');
      const scenarioLayerId = parseLayerId('bronze-pendulum');

      let sessionId: SessionId;
      let turn1SystemMessageJson = '';
      let turn1UserAndAssistantJson = '';

      // ── Phase A: Boot Host #1, import Polyglot PNG+ZIP, run Turn 1, mutate/delete external assets ──
      const host1 = await bootFullStackHost({
        rootTempDir: tempDir,
        responder: () => ({
          text: '<narration>Elena adjusts her brass lens.</narration><speech char="elena" emotion="calm">Turn one is sealed in stone.</speech>',
          toolCalls: [
            {
              id: 'tc-e2e1-t1',
              name: COMMIT_TURN_EFFECTS_TOOL_NAME,
              arguments: { stateMerge: { coins: { $delta: -4 } } },
            },
          ],
        }),
      });

      try {
        const polyglotBytes = buildMultiSpritePolyglotCard(host1.mods, {
          worldLayerId,
          characterId: elenaId,
          scenarioLayerId,
        });

        // Verify valid PNG + iTXt metadata before import
        const parsedPng = parsePngChunks(polyglotBytes);
        expect(parsedPng.chunks.some((c) => c.type === 'iTXt')).toBe(true);
        expect(readVirtualismRefFromPng(polyglotBytes)?.sourceUrl).toBe(
          'https://cards.virtualism.example/clockwork-harbor.vtavern',
        );

        const signal = new AbortController().signal;
        const imported = await host1.ctx.virtualismAssets.importArchive(polyglotBytes, { signal });
        expect(imported.kind).toBe('imported-fast');
        if (imported.kind === 'imported-fast') {
          expect(imported.ingestedMediaCount).toBe(3);
          expect(imported.layerIds).toEqual([worldLayerId, elenaLayerId, scenarioLayerId]);
        }

        const created = await host1.rpc(
          'sessions/createFromLayers',
          { entryLayerIds: [scenarioLayerId], openingId: 'pier-arrival' },
          signal,
        );
        sessionId = created.sessionId;

        const agent1 = requireDefined(host1.ctx.agents.get(sessionId), 'host1 agent');
        await host1.sendUserTurn(agent1, 'Examine the harbor ledger.');

        expect(host1.calls).toHaveLength(1);
        const req1 = requireDefined(host1.calls[0], 'turn 1 request');
        const req1SystemText = extractMessageText(host1.mods, req1.messages[0]);
        expect(req1SystemText).toContain('AXIOM_V1');
        expect(req1SystemText).toContain('CHAR_V1_ELENA');
        expect(req1SystemText).toContain('Harbor fog curls over the iron pier.');

        turn1SystemMessageJson = JSON.stringify(req1.messages[0]);
        turn1UserAndAssistantJson = JSON.stringify(agent1.session.deriveMessages());

        expect(host1.ctx.virtualismState.worldStateOf(agent1.session).worldState['coins']).toBe(16);

        // Mutate & delete the external on-disk workspace layers inside @virtualism/assets!
        host1.ctx.virtualismAssets.deleteLayer(scenarioLayerId);
        host1.ctx.virtualismAssets.deleteLayer(elenaLayerId);
        const existingWorld = requireDefined(
          host1.ctx.virtualismAssets.getLayer(worldLayerId),
          'existing world layer',
        );
        host1.ctx.virtualismAssets.saveLayer({
          ...existingWorld,
          title: 'MUTATED_WORLD_V2',
        });
        expect(host1.ctx.virtualismAssets.getLayer(elenaLayerId)).toBeUndefined();
        expect(host1.ctx.virtualismAssets.getLayer(scenarioLayerId)).toBeUndefined();
        expect(host1.ctx.virtualismAssets.getLayer(worldLayerId)?.title).toBe('MUTATED_WORLD_V2');

        await host1.ctx.sessions.flush(agent1.session);
      } finally {
        await host1.dispose();
      }

      // ── Phase B: Boot fresh Host #2 on same SQLite directory, cold-resume (restoreReleasedV4Artifact), run Turn 2 ──
      const host2 = await bootFullStackHost({
        rootTempDir: tempDir,
        responder: () => ({
          text: '<speech char="elena" emotion="calm">Even after cold restart, history holds.</speech>',
        }),
      });

      try {
        const signal = new AbortController().signal;
        // Confirm external layers are still deleted/mutated in Host #2's shared virtualism.sqlite
        expect(host2.ctx.virtualismAssets.getLayer(elenaLayerId)).toBeUndefined();
        expect(host2.ctx.virtualismAssets.getLayer(worldLayerId)?.title).toBe('MUTATED_WORLD_V2');

        const resumedHandle: AgentHandle = await host2.ctx.agents.resume({
          resumeSessionId: sessionId,
          agentOptions: host2.ctx.agentDefaultModel.currentSelection(),
          signal,
        });

        // Cold SQLite V4 restore preserved sealed Turn 1 history & WorldState 100%
        expect(JSON.stringify(resumedHandle.agent.session.deriveMessages())).toBe(
          turn1UserAndAssistantJson,
        );
        expect(
          host2.ctx.virtualismState.worldStateOf(resumedHandle.agent.session).worldState['coins'],
        ).toBe(16);

        await host2.sendUserTurn(resumedHandle.agent, 'Continue along Pier Nine.');

        expect(host2.calls).toHaveLength(1);
        const req2 = requireDefined(host2.calls[0], 'turn 2 request after cold restore');

        // Node 0 system prompt MUST be 100% byte-identical to Turn 1 despite deleted/mutated external assets!
        expect(JSON.stringify(req2.messages[0])).toBe(turn1SystemMessageJson);
        expect(extractMessageText(host2.mods, req2.messages[0])).not.toContain('MUTATED_WORLD_V2');
        expect(JSON.stringify(req2.messages)).toContain('Turn one is sealed in stone.');
      } finally {
        await host2.dispose();
      }
    });
  });

  it('E2E 2 — 100% byte-identical prefix KV cache invariance across all 5 turn lifecycles + cold SQLite V4 restore', async () => {
    await withTempWorkspace('vt-e2e-kv-5lifecycles-', async (tempDir) => {
      const worldLayerId = parseLayerId('clockwork-harbor');
      const elenaId = parseCharacterId('elena');
      const scenarioLayerId = parseLayerId('bronze-pendulum');

      let activeAgent: Agent | undefined;
      let sessionId: SessionId;
      let turn5Cancelled = false;

      const host1 = await bootFullStackHost({
        rootTempDir: tempDir,
        responder: (options, callIndex) => {
          // Call 0: Turn 1 — Pure XML narrative turn (no tools)
          if (callIndex === 0) {
            return {
              text: '<narration>Rain taps the brass awning.</narration><speech char="elena" emotion="calm">Follow me inside.</speech>',
            };
          }

          // Call 1: Turn 2 — Narrative + commit_turn_effects (single-request Yield, maxRef clamp, blocked secret write)
          if (callIndex === 1) {
            return {
              text: '<narration>Elena bandages her wrist and counts her gears.</narration><speech char="elena" emotion="calm">Good as new.</speech>',
              toolCalls: [
                {
                  id: 'tc-t2-commit',
                  name: COMMIT_TURN_EFFECTS_TOOL_NAME,
                  arguments: {
                    stateMerge: {
                      actors: { elena: { hp: { $delta: 100 } } },
                      secretVaultCode: 'TAMPERED-BY-LLM',
                    },
                  },
                },
              ],
            };
          }

          // Call 2: Turn 3 Step 1 — resolve_mechanic (dice_check + reveal_secret)
          if (callIndex === 2) {
            return {
              toolCalls: [
                {
                  id: 'tc-t3-dice',
                  name: RESOLVE_MECHANIC_TOOL_NAME,
                  arguments: {
                    mechanicId: DICE_CHECK_MECHANIC_ID,
                    params: { sides: 20, count: 1, statPath: 'actors.elena.perception', dc: 10 },
                  },
                },
                {
                  id: 'tc-t3-secret',
                  name: RESOLVE_MECHANIC_TOOL_NAME,
                  arguments: {
                    mechanicId: REVEAL_SECRET_MECHANIC_ID,
                    params: {
                      secretPath: 'secretVaultCode',
                      conditionExpr: 'state.actors.elena.hp >= 15',
                    },
                  },
                },
              ],
            };
          }

          // Call 3: Turn 3 Step 2 — reads mechanic results, commits clueFound + narrative -> Yield!
          if (callIndex === 3) {
            return {
              text: '<speech char="elena" emotion="tense">The cipher unlocks the hidden vault inscription.</speech>',
              toolCalls: [
                {
                  id: 'tc-t3-commit',
                  name: COMMIT_TURN_EFFECTS_TOOL_NAME,
                  arguments: { stateMerge: { clueFound: true } },
                },
              ],
            };
          }

          // Call 4: Turn 4 Step 1 — Empty-prose commit_turn_effects -> awaitingNarrative continuation!
          if (callIndex === 4) {
            return {
              toolCalls: [
                {
                  id: 'tc-t4-empty-commit',
                  name: COMMIT_TURN_EFFECTS_TOOL_NAME,
                  arguments: { stateMerge: { coins: { $delta: -3 } } },
                },
              ],
            };
          }

          // Call 5: Turn 4 Step 2 — Follow-up narrative after awaitingNarrative: true
          if (callIndex === 5) {
            return {
              text: '<speech char="elena" emotion="calm">Three silver coins placed on the counter.</speech>',
            };
          }

          // Call 6: Turn 5 — Mid-turn agent.cancel({ kind: 'user' }) leaving orphaned tail & preserving pendingSummaries!
          if (callIndex === 6) {
            return {
              text: '<narration>Elena begins to raise the lantern...</narration>',
              onMidStream: () => {
                if (!turn5Cancelled && activeAgent !== undefined) {
                  turn5Cancelled = true;
                  activeAgent.cancel({ kind: 'user' });
                }
              },
            };
          }

          // Call 7: Turn 6 — Recovers after Turn 5 cancel; Guard 2 heals orphaned Turn 5 tail & pendingSummaries arrives!
          return {
            text: `<speech char="elena" emotion="calm">Your lit lantern illuminates the hall (${options.messages.length} msgs).</speech>`,
          };
        },
      });

      const assertNoHistoricalEphemeralLeak = (
        messages: readonly RequestMessage[],
        expectedFinalTurn: number,
      ): void => {
        for (let i = 0; i < messages.length - 1; i += 1) {
          const text = extractMessageText(host1.mods, messages[i]);
          expect(text).not.toContain('<ephemeral_context');
        }
        const tailText = extractMessageText(host1.mods, messages[messages.length - 1]);
        expect(tailText).toContain(`<ephemeral_context turn="${expectedFinalTurn}">`);
      };

      try {
        const signal = new AbortController().signal;
        const polyglot = buildMultiSpritePolyglotCard(host1.mods, {
          worldLayerId,
          characterId: elenaId,
          scenarioLayerId,
        });
        expect((await host1.ctx.virtualismAssets.importArchive(polyglot, { signal })).kind).toBe(
          'imported-fast',
        );

        const created = await host1.rpc(
          'sessions/createFromLayers',
          { entryLayerIds: [scenarioLayerId], openingId: 'pier-arrival' },
          signal,
        );
        sessionId = created.sessionId;
        const agent = requireDefined(host1.ctx.agents.get(sessionId), 'e2e2 agent');
        activeAgent = agent;

        // ── Lifecycle 1: Pure XML narrative turn ──
        await host1.sendUserTurn(agent, 'Step under the awning.');
        expect(host1.calls).toHaveLength(1);
        const req1 = requireDefined(host1.calls[0], 'req1');
        assertNoHistoricalEphemeralLeak(req1.messages, 1);

        // Turn 1 had no commit_turn_effects, so its tail stays active until Turn 2's Guard 2 elides it.
        expect(
          host1.ctx.virtualismPrompts.tailTrackerStateOf(agent.session).activeTails,
        ).toHaveLength(1);
        // Sealed Turn 1 messages (excluding Turn 1's un-elided ephemeral tail; DSH working-directory emits a one-time runtime-context user frame on Turn 1)
        const sealedAfterTurn1 = agent.session
          .deriveMessages()
          .filter((m) => !extractMessageText(host1.mods, m).includes('<ephemeral_context'));
        expect(sealedAfterTurn1[0]?.role).toBe('system');
        expect(sealedAfterTurn1[1]?.role).toBe('user');
        expect(sealedAfterTurn1[sealedAfterTurn1.length - 1]?.role).toBe('assistant');
        expect(JSON.stringify(sealedAfterTurn1)).not.toContain('<ephemeral_context');

        // ── Lifecycle 2: Narrative + commit_turn_effects (Yield + Guard 1 immediate elision) ──
        await host1.sendUserTurn(agent, 'Tend to your wounds and inspect the lock.');
        // Single-request Yield: only 1 new LLM call (total 2)!
        expect(host1.calls).toHaveLength(2);
        const req2 = requireDefined(host1.calls[1], 'req2');
        assertNoHistoricalEphemeralLeak(req2.messages, 2);
        // Prefix covering Turn 1 is 100% byte-identical and Node 0 was NOT rebuilt!
        expect(JSON.stringify(req2.messages.slice(0, sealedAfterTurn1.length))).toBe(
          JSON.stringify(sealedAfterTurn1),
        );

        // Guard 1 immediately elided Turn 2's tail before Turn 2 closed!
        expect(host1.ctx.virtualismPrompts.tailTrackerStateOf(agent.session).activeTails).toEqual(
          [],
        );

        // Assert maxRef clamping (hp clamped to maxHp=20) & secret write blocked!
        const stateAfterT2 = host1.ctx.virtualismState.worldStateOf(agent.session).worldState;
        expect(stateAfterT2['actors']).toEqual({ elena: { hp: 20, maxHp: 20, perception: 4 } });
        expect(stateAfterT2['secretVaultCode']).toBe('VAULT-OMEGA-9');

        const sealedAfterTurn2 = agent.session.deriveMessages();
        expect(JSON.stringify(sealedAfterTurn2)).not.toContain('<ephemeral_context');

        // ── Lifecycle 3: resolve_mechanic (dice_check + reveal_secret) 2-step loop ──
        await host1.sendUserTurn(agent, 'Roll perception and decode the vault mark.');
        expect(host1.calls).toHaveLength(4);
        const req3Step1 = requireDefined(host1.calls[2], 'req3Step1');
        const req3Step2 = requireDefined(host1.calls[3], 'req3Step2');

        assertNoHistoricalEphemeralLeak(req3Step1.messages, 3);
        // Prefix covering Turns 1..2 is 100% byte-identical!
        expect(JSON.stringify(req3Step1.messages.slice(0, sealedAfterTurn2.length))).toBe(
          JSON.stringify(sealedAfterTurn2),
        );
        // Secret NEVER leaked into <current_state> in Turn 3 Step 1!
        const req3Tail = extractMessageText(
          host1.mods,
          req3Step1.messages[req3Step1.messages.length - 1],
        );
        expect(req3Tail).toContain('"hp":20');
        expect(req3Tail).not.toContain('VAULT-OMEGA-9');

        // Step 2 reuses Step 1's <ephemeral_context> verbatim with ZERO duplication!
        expect(JSON.stringify(req3Step2.messages.slice(0, req3Step1.messages.length))).toBe(
          JSON.stringify(req3Step1.messages),
        );
        expect(countOccurrences(JSON.stringify(req3Step2.messages), '<ephemeral_context')).toBe(1);
        // Both mechanic tool results arrived in Step 2 as clean XML (including unlocked secret!)
        const req3ToolTexts = req3Step2.messages
          .filter((m) => m.role === 'tool')
          .slice(-2)
          .map((m) => extractMessageText(host1.mods, m));
        const combinedToolText = req3ToolTexts.join('\n');
        expect(combinedToolText).toContain('<mechanic_result id="reveal_secret" status="ok"');
        expect(combinedToolText).toContain('unlocked="true"');
        expect(combinedToolText).toContain('VAULT-OMEGA-9');
        expect(combinedToolText).toContain('<mechanic_result id="dice_check" status="ok"');
        expect(combinedToolText).toContain('stat_path="actors.elena.perception"');
        expect(combinedToolText).toContain('stat_value="4"');

        // Session tool/result events also carry 100% lossless structured meta for UI cards!
        const turn3Events = await agent.session.readEvents();
        const turn3ToolResultMetas = turn3Events
          .filter((evt) => evt.type === 'tool/result' && evt.data.turn === 3 && evt.data.step === 1)
          .map((evt) => evt.data.meta);
        expect(turn3ToolResultMetas).toContainEqual(
          expect.objectContaining({
            mechanicId: DICE_CHECK_MECHANIC_ID,
            ok: true,
            statBonus: 4,
          }),
        );
        expect(turn3ToolResultMetas).toContainEqual(
          expect.objectContaining({
            mechanicId: REVEAL_SECRET_MECHANIC_ID,
            ok: true,
            unlocked: true,
            value: 'VAULT-OMEGA-9',
          }),
        );

        // Turn 3 Step 2 yielded with Guard 1 immediate elision!
        expect(host1.ctx.virtualismPrompts.tailTrackerStateOf(agent.session).activeTails).toEqual(
          [],
        );
        expect(host1.ctx.virtualismState.worldStateOf(agent.session).worldState['clueFound']).toBe(
          true,
        );
        const sealedAfterTurn3 = agent.session.deriveMessages();
        expect(JSON.stringify(sealedAfterTurn3)).not.toContain('<ephemeral_context');

        // ── Lifecycle 4: Empty-prose commit_turn_effects -> awaitingNarrative: true continuation ──
        await host1.sendUserTurn(agent, 'Pay the harbor master three silver coins.');
        expect(host1.calls).toHaveLength(6);
        const req4Step1 = requireDefined(host1.calls[4], 'req4Step1');
        const req4Step2 = requireDefined(host1.calls[5], 'req4Step2');

        assertNoHistoricalEphemeralLeak(req4Step1.messages, 4);
        expect(JSON.stringify(req4Step1.messages.slice(0, sealedAfterTurn3.length))).toBe(
          JSON.stringify(sealedAfterTurn3),
        );
        // Step 2 received <state_synced ... awaiting_narrative="true"> XML and reused Step 1's single ephemeral tail!
        expect(JSON.stringify(req4Step2.messages.slice(0, req4Step1.messages.length))).toBe(
          JSON.stringify(req4Step1.messages),
        );
        const req4LastToolText = extractMessageText(
          host1.mods,
          req4Step2.messages[req4Step2.messages.length - 1],
        );
        expect(req4LastToolText).toContain(
          '<state_synced status="ok" updated="coins" awaiting_narrative="true">',
        );
        expect(req4LastToolText).toContain(
          'Live UI &amp; public world state updated synchronously.',
        );
        const turn4Events = await agent.session.readEvents();
        const turn4Step1CommitResult = turn4Events.find(
          (evt) => evt.type === 'tool/result' && evt.data.turn === 4 && evt.data.step === 1,
        );
        expect(turn4Step1CommitResult?.type).toBe('tool/result');
        if (turn4Step1CommitResult?.type === 'tool/result') {
          expect(turn4Step1CommitResult.data.meta).toMatchObject({
            ok: true,
            updatedKeys: ['coins'],
            awaitingNarrative: true,
          });
        }
        expect(countOccurrences(JSON.stringify(req4Step2.messages), '<ephemeral_context')).toBe(1);
        expect(host1.ctx.virtualismState.worldStateOf(agent.session).worldState['coins']).toBe(17);

        const sealedAfterTurn4 = agent.session
          .deriveMessages()
          .filter((m) => !extractMessageText(host1.mods, m).includes('<ephemeral_context'));

        // ── Lifecycle 5: Local A2UI submitLocalAction -> mid-turn cancel -> Turn 6 Guard 2 recovery ──
        const localRes = await host1.rpc(
          'sessions/submitLocalAction',
          {
            sessionId,
            surfaceId: 'gear-hud',
            actionId: 'ignite-lantern',
            stateMerge: { lanternLit: true },
            summaryForNextTurn: 'Player ignited the Brass Lantern.',
          },
          signal,
        );
        expect(localRes.ok).toBe(true);
        expect(localRes.pendingSummaries).toEqual(['Player ignited the Brass Lantern.']);
        expect(host1.calls).toHaveLength(6); // Zero LLM calls for local action!

        // Turn 5 is cancelled mid-stream!
        await host1.sendUserTurn(agent, 'Raise the lantern toward the archway.');
        expect(turn5Cancelled).toBe(true);
        expect(host1.calls).toHaveLength(7);
        const req5 = requireDefined(host1.calls[6], 'req5');
        assertNoHistoricalEphemeralLeak(req5.messages, 5);
        expect(JSON.stringify(req5.messages.slice(0, sealedAfterTurn4.length))).toBe(
          JSON.stringify(sealedAfterTurn4),
        );

        // Cancelled turn MUST preserve pendingSummaries AND leave orphaned tail for Guard 2!
        expect(host1.ctx.virtualismState.worldStateOf(agent.session).pendingSummaries).toEqual([
          'Player ignited the Brass Lantern.',
        ]);
        expect(
          host1.ctx.virtualismPrompts.tailTrackerStateOf(agent.session).activeTails.length,
        ).toBeGreaterThanOrEqual(1);

        // Turn 6 heals Turn 5's orphaned tail via Guard 2, delivers preserved pendingSummaries, and keeps Turns 1..4 byte-identical!
        await host1.sendUserTurn(agent, 'Step into the sunlit gallery.');
        expect(host1.calls).toHaveLength(8);
        const req6 = requireDefined(host1.calls[7], 'req6');
        assertNoHistoricalEphemeralLeak(req6.messages, 6);
        expect(JSON.stringify(req6.messages.slice(0, sealedAfterTurn4.length))).toBe(
          JSON.stringify(sealedAfterTurn4),
        );

        const req6TailText = extractMessageText(
          host1.mods,
          req6.messages[req6.messages.length - 1],
        );
        expect(req6TailText).toContain('<pending_ui_actions>');
        expect(req6TailText).toContain('Player ignited the Brass Lantern.');
        expect(req6TailText).toContain('"lanternLit":true');
        expect(req6TailText).not.toContain('VAULT-OMEGA-9');

        // Completed Turn 6 clears pendingSummaries automatically via virtualismWorldState projection!
        expect(host1.ctx.virtualismState.worldStateOf(agent.session).pendingSummaries).toEqual([]);

        await host1.ctx.sessions.flush(agent.session);
      } finally {
        await host1.dispose();
      }

      // ── Cold SQLite V4 Restore after ALL 5 lifecycles ──
      const host2 = await bootFullStackHost({
        rootTempDir: tempDir,
        responder: () => ({ text: '<narration>Cold restore verified.</narration>' }),
      });

      try {
        const signal = new AbortController().signal;
        const resumed = await host2.ctx.agents.resume({
          resumeSessionId: sessionId,
          agentOptions: host2.ctx.agentDefaultModel.currentSelection(),
          signal,
        });
        const restoredState = host2.ctx.virtualismState.worldStateOf(resumed.agent.session);
        expect(restoredState.worldState).toEqual({
          actors: { elena: { hp: 20, maxHp: 20, perception: 4 } },
          coins: 17,
          clueFound: true,
          lanternLit: true,
          branchTag: 'start',
          secretVaultCode: 'VAULT-OMEGA-9',
        });
        expect(restoredState.pendingSummaries).toEqual([]);

        // Read-only SQLite diagnostics/turnCache reads persisted session_llm_calls cleanly
        const diag = await host2.rpc('diagnostics/turnCache', { sessionId }, signal);
        expect(diag.diagnostics.length).toBeGreaterThanOrEqual(6);
        expect(diag.diagnostics[0]?.missAttribution).toBe('cold-start');
      } finally {
        await host2.dispose();
      }
    });
  });

  it('E2E 3 — Nested < 1 / N > branch swiping, edit-fork, seeded dice divergence, and atomic state + sticky lore rollback', async () => {
    await withTempWorkspace('vt-e2e-branches-', async (tempDir) => {
      const worldLayerId = parseLayerId('clockwork-harbor');
      const elenaId = parseCharacterId('elena');
      const scenarioLayerId = parseLayerId('bronze-pendulum');

      const rollsBySession = new Map<SessionId, readonly number[]>();
      const ephemeralTurn3BySession = new Map<SessionId, string>();
      const stepCountBySession = new Map<SessionId, number>();

      const host = await bootFullStackHost({
        rootTempDir: tempDir,
        responder: (options) => {
          const sid = requireDefined(options.sessionId, 'options.sessionId');
          const seqStep = (stepCountBySession.get(sid) ?? 0) + 1;
          stepCountBySession.set(sid, seqStep);

          const fullText = JSON.stringify(options.messages);
          const lastMsgText = extractMessageText(
            host.mods,
            options.messages[options.messages.length - 1],
          );

          // Turn 1 on root: trigger sticky lore 'belltower' (stickyTurns=2) and spend 5 coins (20 -> 15)
          if (lastMsgText.includes('<ephemeral_context turn="1">')) {
            return {
              text: '<narration>We approach the old belltower.</narration>',
              toolCalls: [
                {
                  id: `tc-t1-${sid}`,
                  name: COMMIT_TURN_EFFECTS_TOOL_NAME,
                  arguments: { stateMerge: { coins: { $delta: -5 }, branchTag: 'after-t1' } },
                },
              ],
            };
          }

          // Turn 2 on root: no keyword, but scanWindowTurns=2 still sees Turn 1 and refreshes sticky=2
          if (lastMsgText.includes('<ephemeral_context turn="2">')) {
            return {
              text: '<narration>We pause on the stone steps and listen.</narration>',
              toolCalls: [
                {
                  id: `tc-t2-${sid}`,
                  name: COMMIT_TURN_EFFECTS_TOOL_NAME,
                  arguments: { stateMerge: { branchTag: 'after-t2' } },
                },
              ],
            };
          }

          // Turn 3 Step 1 (on Root, B1, OR B2): Turn 1 exited scanWindowTurns=2 so sticky ticks 2 -> 1!
          // Invoke deterministic seeded 4d1000 dice_check to prove replay determinism + sibling divergence!
          if (lastMsgText.includes('<ephemeral_context turn="3">')) {
            ephemeralTurn3BySession.set(sid, lastMsgText);
            return {
              toolCalls: [
                {
                  id: `tc-t3-dice-${sid}`,
                  name: RESOLVE_MECHANIC_TOOL_NAME,
                  arguments: {
                    mechanicId: DICE_CHECK_MECHANIC_ID,
                    params: { sides: 1000, count: 4 },
                  },
                },
              ],
            };
          }

          // Turn 3 Step 2: parse returned dice rolls from XML tool result and commit branch-specific state!
          const toolResultMsg = options.messages[options.messages.length - 1];
          const toolResultText = extractMessageText(host.mods, toolResultMsg);
          const rollsMatch = /rolls="([^"]+)"/.exec(toolResultText);
          if (rollsMatch?.[1] !== undefined) {
            const parsedRolls = rollsMatch[1]
              .split(',')
              .map((part) => Number.parseInt(part.trim(), 10))
              .filter((n) => Number.isFinite(n));
            if (parsedRolls.length > 0) {
              rollsBySession.set(sid, parsedRolls);
            }
          }

          if (fullText.includes('Inspect the cellar instead.')) {
            return {
              text: '<speech char="elena">Cellar path chosen (Branch B2).</speech>',
              toolCalls: [
                {
                  id: `tc-t3-commit-b2-${sid}`,
                  name: COMMIT_TURN_EFFECTS_TOOL_NAME,
                  arguments: { stateMerge: { coins: { $delta: 20 }, branchTag: 'b2-cellar' } },
                },
              ],
            };
          }

          // Root vs B1 commit distinct deltas to verify atomic rollback before B1 and B2!
          const isRoot = rollsBySession.size === 1;
          return {
            text: isRoot
              ? '<speech char="elena">Root attempt on the clock.</speech>'
              : '<speech char="elena">Swiped attempt B1 on the clock.</speech>',
            toolCalls: [
              {
                id: `tc-t3-commit-${sid}`,
                name: COMMIT_TURN_EFFECTS_TOOL_NAME,
                arguments: {
                  stateMerge: isRoot
                    ? { coins: { $delta: -10 }, branchTag: 'root-t3' }
                    : { coins: { $delta: -2 }, branchTag: 'b1-swipe' },
                },
              },
            ],
          };
        },
      });

      try {
        const signal = new AbortController().signal;
        const polyglot = buildMultiSpritePolyglotCard(host.mods, {
          worldLayerId,
          characterId: elenaId,
          scenarioLayerId,
        });
        expect((await host.ctx.virtualismAssets.importArchive(polyglot, { signal })).kind).toBe(
          'imported-fast',
        );

        const created = await host.rpc(
          'sessions/createFromLayers',
          { entryLayerIds: [scenarioLayerId], openingId: 'pier-arrival' },
          signal,
        );
        const rootId = created.sessionId;
        const rootAgent = requireDefined(host.ctx.agents.get(rootId), 'root agent');

        // Turn 1: triggers belltower-lore (stickyTurns=2), coins 20 -> 15
        await host.sendUserTurn(rootAgent, 'Walk toward the belltower gate.');
        expect(host.ctx.virtualismState.worldStateOf(rootAgent.session).worldState['coins']).toBe(
          15,
        );
        expect(
          host.ctx.virtualismPrompts.loreStateOf(rootAgent.session).stickyTimers['belltower-lore']
            ?.remainingSticky,
        ).toBe(2);

        // Turn 2: scanWindowTurns=2 still sees Turn 1's keyword and refreshes sticky=2
        await host.sendUserTurn(rootAgent, 'Pause quietly on the wet cobblestones.');
        expect(
          host.ctx.virtualismPrompts.loreStateOf(rootAgent.session).stickyTimers['belltower-lore']
            ?.remainingSticky,
        ).toBe(2);

        // Turn 3 on Root: Turn 1 left scan window -> sticky ticks 2 -> 1, coins 15 -> 5
        await host.sendUserTurn(rootAgent, 'Inspect the clockwork lock.');
        expect(host.ctx.virtualismState.worldStateOf(rootAgent.session).worldState).toMatchObject({
          coins: 5,
          branchTag: 'root-t3',
        });
        expect(
          host.ctx.virtualismPrompts.loreStateOf(rootAgent.session).stickyTimers['belltower-lore']
            ?.remainingSticky,
        ).toBe(1);

        // Swipe Turn 3 from Root -> Branch B1!
        const b1 = await host.rpc('branches/swipeTurn', { sessionId: rootId, turn: 3 }, signal);
        const b1Agent = requireDefined(host.ctx.agents.get(b1.sessionId), 'b1 agent');
        await b1Agent.whenIdle();

        // Nested Edit-Fork Turn 3 from B1 -> Branch B2!
        const b2 = await host.rpc(
          'branches/editAndForkTurn',
          { sessionId: b1.sessionId, turn: 3, editedPrompt: 'Inspect the cellar instead.' },
          signal,
        );
        const b2Agent = requireDefined(host.ctx.agents.get(b2.sessionId), 'b2 agent');
        await b2Agent.whenIdle();

        // 1. Nested < 1 / 3 > sibling list is identical from Root, B1, and B2!
        expect(b1.forkAnchorSeq).toBe(b2.forkAnchorSeq);
        const expectedOrder = [rootId, b1.sessionId, b2.sessionId];

        const sibsRoot = await host.rpc(
          'branches/listSiblings',
          { sessionId: rootId, turn: 3 },
          signal,
        );
        const sibsB1 = await host.rpc(
          'branches/listSiblings',
          { sessionId: b1.sessionId, turn: 3 },
          signal,
        );
        const sibsB2 = await host.rpc(
          'branches/listSiblings',
          { sessionId: b2.sessionId, turn: 3 },
          signal,
        );

        expect(sibsRoot.siblings.map((s) => s.sessionId)).toEqual(expectedOrder);
        expect(sibsRoot.activeIndex).toBe(0);
        expect(sibsB1.siblings.map((s) => s.sessionId)).toEqual(expectedOrder);
        expect(sibsB1.activeIndex).toBe(1);
        expect(sibsB2.siblings.map((s) => s.sessionId)).toEqual(expectedOrder);
        expect(sibsB2.activeIndex).toBe(2);

        // 2. Seeded dice_check is 100% deterministic on replay yet diverges across sibling SessionIds!
        const rootRolls = requireDefined(rollsBySession.get(rootId), 'root rolls');
        const b1Rolls = requireDefined(rollsBySession.get(b1.sessionId), 'b1 rolls');
        const b2Rolls = requireDefined(rollsBySession.get(b2.sessionId), 'b2 rolls');

        const replayedRoot = runDiceCheckMechanic(
          { sides: 1000, count: 4 },
          {
            session: rootAgent.session,
            stateSession: rootAgent.session,
            turn: 3,
            step: 1,
            callIndex: 0,
            callId: 'replay-check',
            worldState: {},
            signal,
          },
        );
        expect(replayedRoot['rolls']).toEqual(rootRolls);
        expect(b1Rolls).not.toEqual(rootRolls);
        expect(b2Rolls).not.toEqual(rootRolls);
        expect(b2Rolls).not.toEqual(b1Rolls);

        // 3. Atomic worldState rollback AND sticky lore timer synchronization across all 3 branches!
        expect(host.ctx.virtualismState.worldStateOf(rootAgent.session).worldState).toMatchObject({
          coins: 5,
          branchTag: 'root-t3',
        });
        expect(host.ctx.virtualismState.worldStateOf(b1Agent.session).worldState).toMatchObject({
          coins: 13,
          branchTag: 'b1-swipe',
        });
        expect(host.ctx.virtualismState.worldStateOf(b2Agent.session).worldState).toMatchObject({
          coins: 35,
          branchTag: 'b2-cellar',
        });

        // Every branch rolled back to Turn 2's coins=15 and active sticky belltower-lore before Turn 3 ran!
        for (const sid of expectedOrder) {
          const tail = requireDefined(ephemeralTurn3BySession.get(sid), `turn3 tail for ${sid}`);
          expect(tail).toContain('"coins":15');
          expect(tail).toContain('id="belltower-lore"');
          expect(tail).toContain('"branchTag":"after-t2"');
        }
        expect(
          host.ctx.virtualismPrompts.loreStateOf(b1Agent.session).stickyTimers['belltower-lore']
            ?.remainingSticky,
        ).toBe(1);
        expect(
          host.ctx.virtualismPrompts.loreStateOf(b2Agent.session).stickyTimers['belltower-lore']
            ?.remainingSticky,
        ).toBe(1);

        // 4. Verify SQLite diagnostics/turnCache attributes B1's first own call as 'branch-fork'!
        await host.ctx.sessions.flush(b1Agent.session);
        const b1Diag = await host.rpc('diagnostics/turnCache', { sessionId: b1.sessionId }, signal);
        const forkEntries = b1Diag.diagnostics.filter(
          (d: TurnCacheDiagnostic) => d.missAttribution === 'branch-fork',
        );
        expect(forkEntries).toHaveLength(1);
      } finally {
        await host.dispose();
      }
    });
  });

  it('E2E 4A — Multi-actor room whisper cognitive isolation, immutable exclusive Tier 0, shared state, and automatic room branch-fork hook', async () => {
    await withTempWorkspace('vt-e2e-multi-actor-', async (tempDir) => {
      const worldLayerId = parseLayerId('observatory');
      const elenaId = parseCharacterId('elena');
      const marcusId = parseCharacterId('marcus');
      const scenarioLayerId = parseLayerId('council-of-brass');

      let elenaCallCount = 0;

      const host = await bootFullStackHost({
        rootTempDir: tempDir,
        responder: (options) => {
          const sysText = extractMessageText(host.mods, options.messages[0]);
          const allText = JSON.stringify(options.messages);

          if (sysText.includes('ELENA_ONLY_IDENTITY')) {
            elenaCallCount += 1;
            if (allText.includes('Inspect the northern balcony')) {
              return {
                text: '<speech char="elena">Swiped branch: checking the balcony latch.</speech>',
                toolCalls: [
                  {
                    id: `tc-elena-balcony-${elenaCallCount}`,
                    name: COMMIT_TURN_EFFECTS_TOOL_NAME,
                    arguments: { stateMerge: { doorUnlocked: false, coins: { $delta: -2 } } },
                  },
                ],
              };
            }
            if (allText.includes('WHISPER_CODE_ALPHA_99') && !allText.includes('brass door')) {
              return {
                reasoning: 'ELENA_SECRET_REASONING: Hiding the obsidian compass in my coat.',
                text: '<speech char="elena">Understood — WHISPER_ACK_COMPASS is safe with me.</speech>',
              };
            }
            return {
              reasoning: 'ELENA_PRIVATE_THOUGHT_T2: Unbolting the door now.',
              text: '<speech char="elena">I turn the bronze latch and unlock the brass door.</speech>',
              toolCalls: [
                {
                  id: `tc-elena-unlock-${elenaCallCount}`,
                  name: COMMIT_TURN_EFFECTS_TOOL_NAME,
                  arguments: { stateMerge: { doorUnlocked: true, coins: { $delta: -7 } } },
                },
              ],
            };
          }

          if (sysText.includes('MARCUS_ONLY_IDENTITY')) {
            return {
              reasoning: 'MARCUS_PRIVATE_THOUGHT: Listening to the latch click open.',
              text: '<speech char="marcus">I heard the bolt slide free. Let us enter.</speech>',
            };
          }

          return { text: '<narration>Unexpected actor.</narration>' };
        },
      });

      try {
        const signal = new AbortController().signal;
        const archive = buildMultiActorArchive(host.mods, {
          worldLayerId,
          elenaId,
          marcusId,
          scenarioLayerId,
        });
        expect((await host.ctx.virtualismAssets.importArchive(archive, { signal })).kind).toBe(
          'imported-fast',
        );

        const created = await host.rpc(
          'sessions/createFromLayers',
          { entryLayerIds: [scenarioLayerId] },
          signal,
        );
        expect(created.mode).toBe('multi-agent');
        const roomId = created.sessionId;

        // Room Turn 1: Whisper strictly to Elena (Actor A)
        const roomTurn1 = await host.rpc(
          'rooms/sendTurn',
          {
            sessionId: roomId,
            prompt: 'WHISPER_CODE_ALPHA_99: Hide the obsidian compass before Marcus notices.',
            visibility: { whisperTo: elenaId },
          },
          signal,
        );
        expect(roomTurn1.roomTurn).toBe(1);
        expect(Object.keys(roomTurn1.actorChildSessions)).toEqual([elenaId]);

        const elenaChildId = requireDefined(
          roomTurn1.actorChildSessions[elenaId],
          'elena child session',
        );

        // Room Turn 2: Public broadcast waking Elena first (commits state), then Marcus!
        const roomTurn2 = await host.rpc(
          'rooms/sendTurn',
          {
            sessionId: roomId,
            prompt: 'Let us inspect the brass door together.',
          },
          signal,
        );
        expect(roomTurn2.roomTurn).toBe(2);
        expect(roomTurn2.entriesAdded.map((e) => e.speakerId)).toEqual([
          'player',
          elenaId,
          marcusId,
        ]);

        const marcusChildId = requireDefined(
          roomTurn2.actorChildSessions[marcusId],
          'marcus child session',
        );

        const elenaCalls = host.calls.filter((c) => c.sessionId === elenaChildId);
        const marcusCalls = host.calls.filter((c) => c.sessionId === marcusChildId);
        expect(elenaCalls).toHaveLength(2);
        expect(marcusCalls).toHaveLength(1);

        // 1. Exclusive, immutable Tier 0 per actor across multiple rounds!
        const elenaTier0Round1 = JSON.stringify(elenaCalls[0]?.messages[0]);
        const elenaTier0Round2 = JSON.stringify(elenaCalls[1]?.messages[0]);
        expect(elenaTier0Round2).toBe(elenaTier0Round1);
        expect(elenaTier0Round1).toContain('ELENA_ONLY_IDENTITY');
        expect(elenaTier0Round1).not.toContain('MARCUS_ONLY_IDENTITY');

        const marcusTier0 = JSON.stringify(marcusCalls[0]?.messages[0]);
        expect(marcusTier0).toContain('MARCUS_ONLY_IDENTITY');
        expect(marcusTier0).not.toContain('ELENA_ONLY_IDENTITY');

        // 2. Physical cognitive isolation: Actor B (Marcus) sees ZERO substring of Actor A's whisper or reasoning!
        const marcusFullPayload = JSON.stringify(marcusCalls[0]?.messages);
        expect(marcusFullPayload).not.toContain('WHISPER_CODE_ALPHA_99');
        expect(marcusFullPayload).not.toContain('obsidian compass');
        expect(marcusFullPayload).not.toContain('WHISPER_ACK_COMPASS');
        expect(marcusFullPayload).not.toContain('ELENA_SECRET_REASONING');
        expect(marcusFullPayload).not.toContain('SECRET-OBSERVATORY-42');

        // 3. Actor A's commit_turn_effects state mutation is immediately visible in Actor B's <current_state>!
        const marcusTail = extractMessageText(
          host.mods,
          marcusCalls[0]?.messages[marcusCalls[0].messages.length - 1],
        );
        expect(marcusTail).toContain('"doorUnlocked":true');
        expect(marcusTail).toContain('"coins":43');

        // 4. Automatic room branch-fork hook via branches/editAndForkTurn on multi-agent room!
        const forkedRoom = await host.rpc(
          'branches/editAndForkTurn',
          {
            sessionId: roomId,
            turn: 2,
            editedPrompt: 'Inspect the northern balcony instead.',
          },
          signal,
        );
        expect(forkedRoom.parentSessionId).toBe(roomId);
        expect(forkedRoom.forkTurn).toBe(2);

        const forkedRoomSession = requireDefined(
          host.ctx.sessions.get(forkedRoom.sessionId),
          'forked room session',
        );
        const forkedRoomState = host.ctx.virtualismMultiActor.roomStateOf(forkedRoomSession);
        const forkedElenaId = requireDefined(
          forkedRoomState.actorChildSessions[elenaId],
          'forked elena child',
        );
        const forkedMarcusId = requireDefined(
          forkedRoomState.actorChildSessions[marcusId],
          'forked marcus child',
        );

        // Forked actors are distinct child sessions from the original room!
        expect(forkedElenaId).not.toBe(elenaChildId);
        expect(forkedMarcusId).not.toBe(marcusChildId);

        // Parent room's Turn 2 state mutation (coins: 43, doorUnlocked: true) was rolled back to 50 before applying -2 -> 48!
        expect(host.ctx.virtualismState.worldStateOf(forkedRoomSession).worldState).toMatchObject({
          doorUnlocked: false,
          coins: 48,
        });
        // Original room state remains untouched at coins: 43, doorUnlocked: true!
        const origRoomSession = requireDefined(host.ctx.sessions.get(roomId), 'original room');
        expect(host.ctx.virtualismState.worldStateOf(origRoomSession).worldState).toMatchObject({
          doorUnlocked: true,
          coins: 43,
        });

        // Forked Elena retained Turn 1 whisper memory while forked Marcus still has ZERO whisper leakage!
        const forkedElenaCall = host.calls.find((c) => c.sessionId === forkedElenaId);
        const forkedMarcusCall = host.calls.find((c) => c.sessionId === forkedMarcusId);
        expect(JSON.stringify(forkedElenaCall?.messages)).toContain('WHISPER_CODE_ALPHA_99');
        expect(JSON.stringify(forkedMarcusCall?.messages)).not.toContain('WHISPER_CODE_ALPHA_99');

        const roomSibs = await host.rpc(
          'branches/listSiblings',
          { sessionId: forkedRoom.sessionId, turn: 2 },
          signal,
        );
        expect(roomSibs.siblings.map((s) => s.sessionId)).toEqual([roomId, forkedRoom.sessionId]);
        expect(roomSibs.activeIndex).toBe(1);
      } finally {
        await host.dispose();
      }
    });
  });

  it('E2E 4B — Literary compaction + branch-isolated ancestor-scoped FTS5 recall_memory', async () => {
    await withTempWorkspace('vt-e2e-compaction-fts5-', async (tempDir) => {
      const worldLayerId = parseLayerId('clockwork-harbor');
      const elenaId = parseCharacterId('elena');
      const scenarioLayerId = parseLayerId('bronze-pendulum');

      const recallToolXmlOnRight: string[] = [];

      const host = await bootFullStackHost({
        rootTempDir: tempDir,
        compactionKeepRecentTurns: 1,
        responder: (options) => {
          // Handle @virtualism/compaction-rp summarization requests deterministically
          if (options.purpose === 'compaction') {
            return {
              text: [
                '## 1. Timeline & Causality',
                'The investigators examined the harbor clues and moved deeper into the archive.',
                '',
                '## 2. Emotional & Relational Shifts',
                'Elena grew increasingly focused as the case unfolded.',
                '',
                '## 3. Unresolved Foreshadowing & Hooks',
                'An engraved mechanism still awaits alignment.',
                '',
                '## 4. Active Promises & Deals',
                'Elena vowed to safeguard the bronze artifacts.',
                '',
                '## 5. Verbatim Voice Samples',
                '- elena: "Precision outlives rumor."',
              ].join('\n'),
            };
          }

          const lastText = extractMessageText(
            host.mods,
            options.messages[options.messages.length - 1],
          );
          const allText = JSON.stringify(options.messages);

          // Turn 1 (shared pre-fork): contains unique phrase COBALT_PENDULUM_INSCRIPTION and sets coins = 77
          if (lastText.includes('<ephemeral_context turn="1">')) {
            return {
              text: '<speech char="elena">Record this verbatim: COBALT_PENDULUM_INSCRIPTION marks the true vault.</speech>',
              toolCalls: [
                {
                  id: 'tc-c-t1',
                  name: COMMIT_TURN_EFFECTS_TOOL_NAME,
                  arguments: { stateMerge: { coins: 77 } },
                },
              ],
            };
          }

          if (lastText.includes('<ephemeral_context turn="2">')) {
            return {
              text: '<speech char="elena">Turn two steady progress along the quay.</speech>',
            };
          }

          if (lastText.includes('<ephemeral_context turn="3">')) {
            return {
              text: '<speech char="elena">Turn three reaches the branching corridor.</speech>',
            };
          }

          // Turn 4 diverges across Root / Left / Right branches!
          if (lastText.includes('<ephemeral_context turn="4">')) {
            if (allText.includes('Take the LEFT gallery')) {
              return {
                text: '<speech char="elena">On the left path we uncovered LEFT_BRANCH_SAPPHIRE_KEY.</speech>',
              };
            }
            if (allText.includes('Take the RIGHT gallery')) {
              return {
                text: '<speech char="elena">On the right path we uncovered RIGHT_BRANCH_AMBER_SEAL.</speech>',
              };
            }
            return {
              text: '<speech char="elena">Root path inspects the central stairwell.</speech>',
            };
          }

          if (lastText.includes('<ephemeral_context turn="5">')) {
            return { text: '<speech char="elena">Turn five seals the archive behind us.</speech>' };
          }

          // Turn 6 Step 1 on Right: invoke recall_memory for shared pre-fork, own post-fork, AND Left's post-fork!
          if (lastText.includes('<ephemeral_context turn="6">')) {
            return {
              toolCalls: [
                {
                  id: 'tc-recall-shared',
                  name: RESOLVE_MECHANIC_TOOL_NAME,
                  arguments: {
                    mechanicId: RECALL_MEMORY_MECHANIC_ID,
                    params: { query: 'COBALT_PENDULUM_INSCRIPTION' },
                  },
                },
                {
                  id: 'tc-recall-right',
                  name: RESOLVE_MECHANIC_TOOL_NAME,
                  arguments: {
                    mechanicId: RECALL_MEMORY_MECHANIC_ID,
                    params: { query: 'RIGHT_BRANCH_AMBER_SEAL' },
                  },
                },
                {
                  id: 'tc-recall-left',
                  name: RESOLVE_MECHANIC_TOOL_NAME,
                  arguments: {
                    mechanicId: RECALL_MEMORY_MECHANIC_ID,
                    params: { query: 'LEFT_BRANCH_SAPPHIRE_KEY' },
                  },
                },
              ],
            };
          }

          // Turn 6 Step 2 on Right: capture the 3 XML tool results returned by recall_memory!
          const trailingToolResults = options.messages.slice(-3);
          for (const msg of trailingToolResults) {
            if (msg.role === 'tool') {
              recallToolXmlOnRight.push(extractMessageText(host.mods, msg));
            }
          }
          return {
            text: '<speech char="elena">Memory recall complete — only our true timeline remains.</speech>',
          };
        },
      });

      try {
        const signal = new AbortController().signal;
        const polyglot = buildMultiSpritePolyglotCard(host.mods, {
          worldLayerId,
          characterId: elenaId,
          scenarioLayerId,
        });
        expect((await host.ctx.virtualismAssets.importArchive(polyglot, { signal })).kind).toBe(
          'imported-fast',
        );

        const created = await host.rpc(
          'sessions/createFromLayers',
          { entryLayerIds: [scenarioLayerId], openingId: 'pier-arrival' },
          signal,
        );
        const rootId = created.sessionId;
        const rootAgent = requireDefined(host.ctx.agents.get(rootId), 'root agent');

        // Run shared Turns 1..3 on Root
        await host.sendUserTurn(rootAgent, 'Inspect the cobalt pendulum.');
        await host.sendUserTurn(rootAgent, 'Walk down the quay.');
        await host.sendUserTurn(rootAgent, 'Enter the branching corridor.');

        const tier0ContentBeforeCompaction = JSON.stringify(
          rootAgent.session.deriveMessages()[0]?.content,
        );

        // Compact early turns (Turns 1..2) on Root -> archives COBALT_PENDULUM_INSCRIPTION into FTS5!
        const rootCompact = await host.ctx.compaction.compactNow(rootAgent, signal);
        expect(rootCompact).not.toBeNull();
        // Node 0 content immutable & worldState.coins=77 100% lossless!
        expect(JSON.stringify(rootAgent.session.deriveMessages()[0]?.content)).toBe(
          tier0ContentBeforeCompaction,
        );
        expect(host.ctx.virtualismState.worldStateOf(rootAgent.session).worldState['coins']).toBe(
          77,
        );

        // Run Turn 4 on Root, then fork two sibling branches Left and Right at Turn 4!
        await host.sendUserTurn(rootAgent, 'Take the central stairwell.');

        const leftBranch = await host.rpc(
          'branches/editAndForkTurn',
          { sessionId: rootId, turn: 4, editedPrompt: 'Take the LEFT gallery.' },
          signal,
        );
        const leftAgent = requireDefined(host.ctx.agents.get(leftBranch.sessionId), 'left agent');
        await leftAgent.whenIdle();
        await host.sendUserTurn(leftAgent, 'Advance further into the left wing.');

        // Compact Left so LEFT_BRANCH_SAPPHIRE_KEY (Turn 4 on Left) is archived in FTS5 under Left's origin_session_id!
        const leftCompact = await host.ctx.compaction.compactNow(leftAgent, signal);
        expect(leftCompact).not.toBeNull();

        const rightBranch = await host.rpc(
          'branches/editAndForkTurn',
          { sessionId: rootId, turn: 4, editedPrompt: 'Take the RIGHT gallery.' },
          signal,
        );
        const rightAgent = requireDefined(
          host.ctx.agents.get(rightBranch.sessionId),
          'right agent',
        );
        await rightAgent.whenIdle();
        await host.sendUserTurn(rightAgent, 'Advance further into the right wing.');

        // Compact Right so RIGHT_BRANCH_AMBER_SEAL (Turn 4 on Right) is archived in FTS5 under Right's origin_session_id!
        const rightCompact = await host.ctx.compaction.compactNow(rightAgent, signal);
        expect(rightCompact).not.toBeNull();

        // Confirm Right's Node 0 Tier 0 content and lossless worldState survived compaction!
        expect(rightAgent.session.deriveMessages()[0]?.role).toBe('system');
        expect(JSON.stringify(rightAgent.session.deriveMessages()[0]?.content)).toBe(
          tier0ContentBeforeCompaction,
        );
        expect(host.ctx.virtualismState.worldStateOf(rightAgent.session).worldState['coins']).toBe(
          77,
        );

        // Run Turn 6 on Right invoking resolve_mechanic({ mechanicId: 'recall_memory' }) for all 3 queries!
        await host.sendUserTurn(rightAgent, 'Recall everything we discovered across the archive.');

        expect(recallToolXmlOnRight).toHaveLength(3);

        // Verify model-facing XML tool results carry clean <mechanic_result id="recall_memory" ...> blocks
        const sharedXml = recallToolXmlOnRight.find((xml) =>
          xml.includes('query="COBALT_PENDULUM_INSCRIPTION"'),
        );
        const rightXml = recallToolXmlOnRight.find((xml) =>
          xml.includes('query="RIGHT_BRANCH_AMBER_SEAL"'),
        );
        const leftXml = recallToolXmlOnRight.find((xml) =>
          xml.includes('query="LEFT_BRANCH_SAPPHIRE_KEY"'),
        );
        expect(sharedXml).toContain('<mechanic_result id="recall_memory" status="ok" count="1"');
        expect(sharedXml).toContain('COBALT_PENDULUM_INSCRIPTION');
        expect(rightXml).toContain('<mechanic_result id="recall_memory" status="ok" count="1"');
        expect(rightXml).toContain('RIGHT_BRANCH_AMBER_SEAL');
        expect(leftXml).toBe(
          '<mechanic_result id="recall_memory" status="ok" count="0" query="LEFT_BRANCH_SAPPHIRE_KEY" />',
        );

        // Verify durable session tool/result events also carry lossless structured meta!
        const rightEvents = await rightAgent.session.readEvents();
        const recallMetas = rightEvents
          .filter((evt) => evt.type === 'tool/result')
          .map((evt) => evt.data.meta)
          .filter(
            (meta): meta is JsonObject =>
              typeof meta === 'object' &&
              meta !== null &&
              !Array.isArray(meta) &&
              meta['mechanicId'] === RECALL_MEMORY_MECHANIC_ID,
          );
        expect(recallMetas).toHaveLength(3);

        const sharedRes = recallMetas.find((r) => r['query'] === 'COBALT_PENDULUM_INSCRIPTION');
        const rightRes = recallMetas.find((r) => r['query'] === 'RIGHT_BRANCH_AMBER_SEAL');
        const leftRes = recallMetas.find((r) => r['query'] === 'LEFT_BRANCH_SAPPHIRE_KEY');

        // Shared pre-fork memory recalled on Right!
        expect(sharedRes?.['ok']).toBe(true);
        expect(sharedRes?.['totalMatches']).toBe(1);
        expect(JSON.stringify(sharedRes?.['matches'])).toContain('COBALT_PENDULUM_INSCRIPTION');

        // Right's own post-fork compacted memory recalled!
        expect(rightRes?.['ok']).toBe(true);
        expect(rightRes?.['totalMatches']).toBe(1);
        expect(JSON.stringify(rightRes?.['matches'])).toContain('RIGHT_BRANCH_AMBER_SEAL');

        // Left sibling's post-fork compacted memory MUST return ZERO results on Right!
        expect(leftRes?.['ok']).toBe(true);
        expect(leftRes?.['totalMatches']).toBe(0);
        expect(leftRes?.['matches']).toEqual([]);
      } finally {
        await host.dispose();
      }
    });
  });

  it('Bare Universal Core: boots with empty catalog & only universal mechanics, runs 0-layer Identity (Id) session and custom synthetic layer cleanly with zero demo plugins', async () => {
    await withTempWorkspace('vt-e2e-bare-core-', async (tempDir) => {
      const host = await bootFullStackHost({
        rootTempDir: tempDir,
        responder: (_options, callIndex) => {
          if (callIndex === 0) {
            return { text: 'Hello from a pure zero-layer Identity session!' };
          }
          if (callIndex === 1) {
            return {
              text: '<narration>A brass lantern flickers across the dry dock.</narration>',
              toolCalls: [
                {
                  id: 'bare-commit-1' as ToolCallId,
                  name: COMMIT_TURN_EFFECTS_TOOL_NAME,
                  arguments: {
                    stateMerge: { fuel: { $delta: -2 } },
                  },
                },
              ],
            };
          }
          return { text: 'ok' };
        },
      });
      const signal = new AbortController().signal;

      try {
        // 1. Bare core starts with a completely empty catalog and zero demo mechanics
        const catalog = await host.rpc('assets/list', {}, signal);
        expect(catalog.packages).toEqual([]);
        expect(catalog.layers).toEqual([]);
        expect(catalog.pendingCodeTrust).toEqual([]);
        expect(host.ctx.virtualismMechanics.listIds()).toEqual([
          DICE_CHECK_MECHANIC_ID,
          REVEAL_SECRET_MECHANIC_ID,
          RECALL_MEMORY_MECHANIC_ID,
        ]);

        // 2. Run a 0-layer Identity (Id) session cleanly with zero tools and zero XML ceremony
        const idSessionRes = await host.rpc(
          'sessions/createFromLayers',
          { entryLayerIds: [] },
          signal,
        );
        expect(idSessionRes.layerOrder).toEqual([]);
        expect(idSessionRes.activeToolNames).toEqual([]);

        const idAgent = requireDefined(
          host.ctx.agents.get(idSessionRes.sessionId),
          'identity agent',
        );
        await host.sendUserTurn(idAgent, 'Just chatting with zero layers.');
        expect(host.calls).toHaveLength(1);
        expect(host.calls[0]?.toolNames).toEqual([]);
        const idSystem = extractMessageText(host.mods, host.calls[0]?.messages[0]);
        expect(idSystem).not.toContain('<narrative_protocol>');

        // 3. Save a synthetic custom layer directly via RPC and run a turn with state tracking + dice_check
        const syntheticLayerId = parseLayerId('synthetic-dockyard-test');
        await host.rpc(
          'layers/save',
          {
            layer: {
              id: syntheticLayerId,
              version: '1.0.0',
              title: 'Synthetic Dry Dock',
              archetype: 'story',
              capabilities: {
                [BUILTIN_CAPABILITY_IDS.dramaXml]: true,
                [BUILTIN_CAPABILITY_IDS.mechanics]: true,
              },
              state: {
                fieldsPatch: {
                  fuel: { kind: 'integer', min: 0, max: 10 },
                },
                initialStateMerge: {
                  fuel: 8,
                },
              },
              sections: {
                'world:dock': {
                  order: 100,
                  title: 'Dry Dock Premise',
                  content: 'A quiet synthetic dry dock for bare-core verification.',
                },
              },
            },
          },
          signal,
        );

        const synthRes = await host.rpc(
          'sessions/createFromLayers',
          { entryLayerIds: [syntheticLayerId] },
          signal,
        );
        expect(synthRes.layerOrder).toEqual([syntheticLayerId]);
        expect(synthRes.activeToolNames).toEqual([
          COMMIT_TURN_EFFECTS_TOOL_NAME,
          RESOLVE_MECHANIC_TOOL_NAME,
        ]);

        const synthAgent = requireDefined(
          host.ctx.agents.get(synthRes.sessionId),
          'synthetic agent',
        );
        await host.sendUserTurn(synthAgent, 'Ignite the brass lantern.');

        const worldState = host.ctx.virtualismState.worldStateOf(synthAgent.session).worldState;
        expect(worldState).toEqual({ fuel: 6 });

        const checkRes = await host.ctx.virtualismMechanics.invoke(
          DICE_CHECK_MECHANIC_ID,
          { sides: 20, count: 1, dc: 10 },
          {
            session: synthAgent.session,
            stateSession: synthAgent.session,
            turn: 1,
            step: 1,
            callIndex: 0,
            callId: 'bare-dice-1',
            worldState,
            signal,
          },
        );
        expect(checkRes.ok).toBe(true);
      } finally {
        await host.dispose();
      }
    });
  });

  it('Phase 5 Layer Algebra: runs pure-Markdown 1v1 companion layer with 0 tools & 0 XML ceremony, natural BM25 recall on Turn 2, and reversible vector TriggerScorer RRF fusion', async () => {
    await withTempWorkspace('vt-e2e-phase5-layers-', async (tempDir) => {
      const host = await bootFullStackHost({
        rootTempDir: tempDir,
        responder: (_options, callIndex) => {
          if (callIndex === 0) {
            return {
              text: '辛苦啦，先坐下来歇一会儿吧，今天工作还顺利吗？',
            };
          }
          if (callIndex === 1) {
            return {
              text: '哈哈，我也一下子想到前年 204 路站台那场大雨了，那把透明伞现在还在玄关挂着呢。',
            };
          }
          return {
            text: '嗯，窗外的雨慢慢变小了，今晚早点休息吧。',
          };
        },
      });

      try {
        const signal = new AbortController().signal;
        const assetsService = host.ctx.virtualismAssets;
        expect(assetsService).toBeInstanceOf(VirtualismAssetsService);
        if (!(assetsService instanceof VirtualismAssetsService)) {
          throw new Error('Expected VirtualismAssetsService instance');
        }

        const companionLayerId = parseLayerId('e2e-companion-pure');
        const companionActorId = parseCharacterId('e2e-companion-actor');
        const companionLayer: PromptLayerDef = {
          id: companionLayerId,
          version: '1.0.0',
          title: '苏澄 · 深夜热可可（1v1 陪伴测试层）',
          summary: '零工具、零状态表、零 XML 仪式感的纯粹 1v1 中文陪伴测试层。',
          kind: 'vrecipe',
          folder: 'companions',
          tags: ['陪伴', '日常', '1v1'],
          capabilities: {
            [BUILTIN_CAPABILITY_IDS.cast]: {
              actors: {
                [companionActorId]: {
                  id: companionActorId,
                  name: '苏澄',
                  aliases: ['澄澄'],
                  presentation: {
                    avatar: './media/companion.svg',
                    accentHue: 24,
                  },
                },
              },
            },
            [BUILTIN_CAPABILITY_IDS.openings]: {
              items: {
                'opening-midnight-cocoa': {
                  id: 'opening-midnight-cocoa',
                  order: 10,
                  title: '深夜客厅与刚温好的陶瓷杯',
                  segments: [
                    {
                      kind: 'speech',
                      id: 'e2e-comp-open-1',
                      characterId: companionActorId,
                      attributes: { emotion: 'warm' },
                      markdown: '夜深啦，刚温好一杯热可可，今天过得怎么样？',
                      closed: true,
                    },
                  ],
                },
              },
            },
          },
          sections: {
            'persona:companion': {
              title: '苏澄 · 角色设定',
              actor: companionActorId,
              content:
                '你是苏澄，温柔敏锐的老朋友。请直接使用自然真诚的中文 Markdown 对话回复，不要输出任何 XML 标签或状态栏。',
            },
          },
          triggers: {
            'memory:rainy-bus-stop': {
              cue: '下雨、暴雨、停电、末班公交车、等车、站台、雨伞、第一次相遇或怕黑的时候',
              content:
                '【共同记忆 · 雨夜末班车】：前年秋夜突降暴雨，你和苏澄曾在 204 路末班公交站台下合撑一把透明长柄伞等车。',
              lifecycle: { stickyTurns: 2 },
              channel: 'lore',
            },
            'memory:rooftop-sketchbook': {
              cue: '画画、速写本、天台、晚风、星星、灵感枯竭、想逃离城市或聊未来梦想的时候',
              content:
                '【共同记忆 · 天台速写本】：苏澄随身带着牛皮纸速写本，扉页画着老洋房天台吹晚风时的橘粉色晚霞。',
              lifecycle: { stickyTurns: 2 },
              channel: 'lore',
            },
          },
        };
        const companionArchive = host.mods.zipSync(
          {
            'package.json': host.mods.strToU8(
              JSON.stringify(
                {
                  name: '@virtualism/e2e-companion-fixture',
                  version: '1.0.0',
                  virtualism: {
                    schemaVersion: 1,
                    layers: ['./layers/e2e-companion-pure.json'],
                  },
                },
                null,
                2,
              ),
            ),
            'layers/media/companion.svg': host.mods.strToU8(
              '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="14" fill="#d97706"/></svg>',
            ),
            'layers/e2e-companion-pure.json': host.mods.strToU8(
              JSON.stringify(companionLayer, null, 2),
            ),
          },
          { level: 6 },
        );

        // 1. Seed pure-Markdown 1v1 layer deterministically & verify via layers/list + layers/previewStack
        const seeded = await assetsService.importArchive(companionArchive, { signal });
        expect(seeded.kind).toBe('imported-fast');

        const listedLayers = await host.rpc('layers/list', {}, signal);
        expect(listedLayers.layers.some((l) => l.id === companionLayerId)).toBe(true);

        const preview = await host.rpc(
          'layers/previewStack',
          { entryLayerIds: [companionLayerId] },
          signal,
        );
        expect(preview.folded.activeToolNames).toEqual([]);
        expect(preview.folded.hasStateTracking).toBe(false);
        expect(preview.compiledTier0).not.toContain('<narrative_protocol>');
        expect(preview.estimatedPrefixTokens).toBeGreaterThan(0);

        // 2. Launch 1v1 Companion session via sessions/createFromLayers
        const created = await host.rpc(
          'sessions/createFromLayers',
          { entryLayerIds: [companionLayerId] },
          signal,
        );
        expect(created.primaryLayerId).toBe(companionLayerId);
        expect(created.layerOrder).toEqual([companionLayerId]);
        expect(created.mode).toBe('dm');
        expect(created.activeToolNames).toEqual([]);

        const agent = requireDefined(host.ctx.agents.get(created.sessionId), 'companion agent');

        // 3. Turn 1: Unrelated greeting -> 0 tools, 0 <narrative_protocol>, and ZERO <ephemeral_context> tail noise!
        await host.sendUserTurn(agent, '晚上好呀，今天忙完终于回家了。');
        expect(host.calls).toHaveLength(1);
        const turn1Call = requireDefined(host.calls[0], 'turn 1 call');
        expect(turn1Call.toolNames).toEqual([]);

        const turn1System = extractMessageText(host.mods, turn1Call.messages[0]);
        expect(turn1System).toContain('苏澄');
        expect(turn1System).not.toContain('<narrative_protocol>');
        expect(turn1System).not.toContain('<speech ');
        expect(turn1System).not.toContain('<a2ui_catalog>');
        // Clean tail: zero <ephemeral_context> appended on Turn 1 because hasStateTracking === false and 0 triggers fired!
        expect(host.ctx.virtualismPrompts.tailTrackerStateOf(agent.session).activeTails).toEqual(
          [],
        );
        expect(
          turn1Call.messages.some((m) =>
            extractMessageText(host.mods, m).includes('<ephemeral_context'),
          ),
        ).toBe(false);

        // 4. Turn 2: Mention waiting for a late-night bus in the rain -> BM25 naturally recalls memory:rainy-bus-stop!
        await host.sendUserTurn(agent, '外头又下雨了，忽然想起以前在雨里等末班公交车的时候。');
        expect(host.calls).toHaveLength(2);
        const turn2Call = requireDefined(host.calls[1], 'turn 2 call');
        expect(turn2Call.toolNames).toEqual([]);
        // Tier 0 system prompt remains byte-for-byte identical across turns for Prefix KV Cache stability!
        expect(extractMessageText(host.mods, turn2Call.messages[0])).toBe(turn1System);

        const turn2LastMsg = extractMessageText(
          host.mods,
          turn2Call.messages[turn2Call.messages.length - 1],
        );
        expect(turn2LastMsg).toContain('<ephemeral_context turn="2">');
        expect(turn2LastMsg).toContain('<entry id="memory:rainy-bus-stop">');
        expect(turn2LastMsg).toContain('204 路末班公交站台');
        // Zero-state clean tail omits <current_state> completely!
        expect(turn2LastMsg).not.toContain('<current_state>');

        // 5. Turn 3: Guard 2 elides Turn 2's ephemeral tail; diagnostics/turnCache exposes triggerHits telemetry!
        await host.sendUserTurn(agent, '雨声听起来挺让人放松的。');
        expect(host.calls).toHaveLength(3);
        const turn3Call = requireDefined(host.calls[2], 'turn 3 call');
        const turn3AllText = turn3Call.messages
          .map((m) => extractMessageText(host.mods, m))
          .join('\n');
        expect(turn3AllText).not.toContain('<ephemeral_context turn="2">');
        // Sticky carry keeps memory:rainy-bus-stop warm on Turn 3
        expect(turn3AllText).toContain('<ephemeral_context turn="3">');
        expect(turn3AllText).toContain('<entry id="memory:rainy-bus-stop">');

        await host.ctx.sessions.flush(agent.session);
        const diag = await host.rpc(
          'diagnostics/turnCache',
          { sessionId: created.sessionId },
          signal,
        );
        const turn2Diag = diag.diagnostics.find((d) => d.turn === 2);
        expect(turn2Diag?.activatedLoreIds).toEqual(['memory:rainy-bus-stop']);
        expect(turn2Diag?.triggerHits).toHaveLength(1);
        expect(turn2Diag?.triggerHits?.[0]?.id).toBe('memory:rainy-bus-stop');
        expect(turn2Diag?.triggerHits?.[0]?.matchedBy).toEqual(['builtin:bm25']);
        expect(turn2Diag?.budgetUsedTokens).toBeGreaterThan(0);
        expect(turn2Diag?.budgetLimitTokens).toBe(1600);
        expect(turn2Diag?.droppedByBudgetIds).toEqual([]);

        // 6. Register custom vector TriggerScorer on ctx.virtualismTriggers -> merges via RRF in triggers/probe & cleanly unwinds!
        const paraphraseQuery = '总觉得最近步子迈得太匆忙，胸口闷闷的想放空片刻。';
        const beforePluginProbe = await host.rpc(
          'triggers/probe',
          {
            entryLayerIds: [companionLayerId],
            queryText: paraphraseQuery,
          },
          signal,
        );
        expect(beforePluginProbe.activeScorerIds).toEqual(['builtin:bm25']);
        expect(
          beforePluginProbe.items.find((i) => i.id === 'memory:rooftop-sketchbook')?.selected,
        ).toBe(false);

        const disposeVectorScorer = host.ctx.virtualismTriggers.registerScorer({
          id: 'plugin:e2e-vector',
          async score(input) {
            if (input.queryText.includes('胸口闷闷的')) {
              return [{ triggerId: 'memory:rooftop-sketchbook', score: 0.94 }];
            }
            return [];
          },
        });

        try {
          const withPluginProbe = await host.rpc(
            'triggers/probe',
            {
              entryLayerIds: [companionLayerId],
              queryText: paraphraseQuery,
            },
            signal,
          );
          expect(withPluginProbe.activeScorerIds).toEqual(['builtin:bm25', 'plugin:e2e-vector']);
          const sketchbookItem = withPluginProbe.items.find(
            (i) => i.id === 'memory:rooftop-sketchbook',
          );
          expect(sketchbookItem?.selected).toBe(true);
          expect(sketchbookItem?.matchedBy).toEqual(['plugin:e2e-vector']);
          expect(sketchbookItem?.score).toBe(0.5);
        } finally {
          disposeVectorScorer();
        }

        // After disposal, custom scorer unwinds cleanly from triggers/probe!
        const afterDisposeProbe = await host.rpc(
          'triggers/probe',
          {
            entryLayerIds: [companionLayerId],
            queryText: paraphraseQuery,
          },
          signal,
        );
        expect(afterDisposeProbe.activeScorerIds).toEqual(['builtin:bm25']);
        expect(
          afterDisposeProbe.items.find((i) => i.id === 'memory:rooftop-sketchbook')?.selected,
        ).toBe(false);
      } finally {
        await host.dispose();
      }
    });
  });

  it('registers custom d20 mechanics on virtualismMechanics, launches a modular TRPG recipe with opening selection, probes guarded triggers, swaps PC layers, and updates live worldState', async () => {
    await withTempWorkspace('vt-e2e-trpg-custom-mechanics-', async (tempDir) => {
      const customAbilityCheckId = 'e2e_d20_ability_check';
      const customAttackRollId = 'e2e_d20_attack_roll';

      const host = await bootFullStackHost({
        rootTempDir: tempDir,
        responder: (_options, callIndex) => {
          if (callIndex === 0) {
            return {
              toolCalls: [
                {
                  id: 'trpg-mech-1',
                  name: RESOLVE_MECHANIC_TOOL_NAME,
                  arguments: {
                    mechanicId: customAbilityCheckId,
                    params: {
                      ability: 'int',
                      proficient: 'expertise',
                      dc: 13,
                    },
                  },
                },
                {
                  id: 'trpg-commit-1',
                  name: COMMIT_TURN_EFFECTS_TOOL_NAME,
                  arguments: {
                    stateMerge: {
                      pc: { spellSlots1: { $delta: -1 } },
                      combat: { round: { $delta: 1 } },
                    },
                  },
                },
              ],
            };
          }
          return { text: '<narration>星界符文随着奥秘检定亮起，暗门缓缓滑开。</narration>' };
        },
      });
      const signal = new AbortController().signal;

      try {
        // Before registering inline mechanics, custom IDs are absent from bare core
        expect(host.ctx.virtualismMechanics.has(customAbilityCheckId)).toBe(false);
        expect(host.ctx.virtualismMechanics.has(customAttackRollId)).toBe(false);

        const computeAbilityMod = (score: number): number => Math.floor((score - 10) / 2);

        const disposeAbilityCheck = host.ctx.virtualismMechanics.register(
          customAbilityCheckId,
          (
            rawParams: Readonly<JsonObject>,
            context: Readonly<MechanicExecutionContext>,
          ): MechanicHandlerResult => {
            const ability = typeof rawParams['ability'] === 'string' ? rawParams['ability'] : 'int';
            const proficient =
              rawParams['proficient'] === 'expertise'
                ? 'expertise'
                : rawParams['proficient'] === 'proficient'
                  ? 'proficient'
                  : 'none';
            const dc = typeof rawParams['dc'] === 'number' ? rawParams['dc'] : 10;
            const abilityScore =
              readOptionalFiniteNumberPath(context.worldState, `pc.abilities.${ability}`) ?? 10;
            const profBase =
              readOptionalFiniteNumberPath(context.worldState, 'pc.proficiencyBonus') ?? 2;
            const abilityMod = computeAbilityMod(abilityScore);
            const appliedProfBonus =
              proficient === 'expertise'
                ? profBase * 2
                : proficient === 'proficient'
                  ? profBase
                  : 0;
            const rollOne = createSeededDiceRoller(
              context.session.id,
              context.turn,
              context.step,
              context.callIndex,
            );
            const { d20Rolls, keptD20 } = rollSeededD20(rollOne, 'normal');
            const total = keptD20 + abilityMod + appliedProfBonus;
            return {
              valid: true,
              ability,
              d20Rolls: [...d20Rolls],
              keptD20,
              abilityScore,
              abilityMod,
              appliedProfBonus,
              total,
              dc,
              outcome: total >= dc ? 'success' : 'failure',
            };
          },
        );

        const disposeAttackRoll = host.ctx.virtualismMechanics.register(
          customAttackRollId,
          (
            rawParams: Readonly<JsonObject>,
            context: Readonly<MechanicExecutionContext>,
          ): MechanicHandlerResult => {
            const ability = typeof rawParams['ability'] === 'string' ? rawParams['ability'] : 'int';
            const proficient = rawParams['proficient'] !== false;
            const targetAc = typeof rawParams['targetAc'] === 'number' ? rawParams['targetAc'] : 12;
            const abilityScore =
              readOptionalFiniteNumberPath(context.worldState, `pc.abilities.${ability}`) ?? 10;
            const profBase =
              readOptionalFiniteNumberPath(context.worldState, 'pc.proficiencyBonus') ?? 2;
            const attackBonus = computeAbilityMod(abilityScore) + (proficient ? profBase : 0);
            const rollOne = createSeededDiceRoller(
              context.session.id,
              context.turn,
              context.step,
              context.callIndex,
            );
            const { d20Rolls, keptD20 } = rollSeededD20(rollOne, 'normal');
            const toHitTotal = keptD20 + attackBonus;
            return {
              valid: true,
              d20Rolls: [...d20Rolls],
              keptD20,
              attackBonus,
              toHitTotal,
              targetAc,
              hitOutcome: toHitTotal >= targetAc ? 'hit' : 'miss',
            };
          },
        );

        try {
          expect(host.ctx.virtualismMechanics.has(customAbilityCheckId)).toBe(true);
          expect(host.ctx.virtualismMechanics.has(customAttackRollId)).toBe(true);

          const assetsService = host.ctx.virtualismAssets;
          expect(assetsService).toBeInstanceOf(VirtualismAssetsService);
          if (!(assetsService instanceof VirtualismAssetsService)) {
            throw new Error('Expected VirtualismAssetsService instance');
          }

          const rulesLayerId = parseLayerId('e2e-trpg-rules');
          const worldLayerId = parseLayerId('e2e-trpg-world');
          const companionLayerId = parseLayerId('e2e-trpg-companion');
          const knightLayerId = parseLayerId('e2e-trpg-pc-knight');
          const mageLayerId = parseLayerId('e2e-trpg-pc-mage');
          const campaignRecipeId = parseLayerId('e2e-trpg-campaign');
          const rangerActorId = parseCharacterId('e2e-ranger');

          const rulesLayer: PromptLayerDef = {
            id: rulesLayerId,
            version: '1.0.0',
            title: 'E2E TRPG Rules Engine',
            kind: 'vlayer',
            capabilities: {
              [BUILTIN_CAPABILITY_IDS.dramaXml]: true,
              [BUILTIN_CAPABILITY_IDS.mechanics]: true,
              [BUILTIN_CAPABILITY_IDS.a2ui]: true,
            },
            state: {
              fieldsPatch: {
                pc: {
                  kind: 'object',
                  visibility: 'public',
                  properties: {
                    name: { kind: 'string' },
                    hp: { kind: 'integer', min: 0, maxRef: 'maxHp' },
                    maxHp: { kind: 'integer', min: 1, max: 300 },
                    ac: { kind: 'integer', min: 1, max: 30 },
                    proficiencyBonus: { kind: 'integer', min: 2, max: 6 },
                    spellSlots1: { kind: 'integer', min: 0, maxRef: 'maxSpellSlots1' },
                    maxSpellSlots1: { kind: 'integer', min: 0, max: 10 },
                    abilities: {
                      kind: 'object',
                      properties: {
                        str: { kind: 'integer', min: 1, max: 30 },
                        int: { kind: 'integer', min: 1, max: 30 },
                      },
                    },
                  },
                },
                combat: {
                  kind: 'object',
                  visibility: 'public',
                  properties: {
                    active: { kind: 'boolean' },
                    round: { kind: 'integer', min: 0, max: 99 },
                    zone: { kind: 'string' },
                  },
                },
              },
              initialStateMerge: {
                pc: {
                  name: '旅人',
                  hp: 12,
                  maxHp: 12,
                  ac: 12,
                  proficiencyBonus: 2,
                  spellSlots1: 0,
                  maxSpellSlots1: 0,
                  abilities: { str: 10, int: 10 },
                },
                combat: { active: false, round: 0, zone: '钟塔前庭' },
              },
            },
            sections: {
              'rules:protocol': {
                slot: 'preamble',
                title: 'TRPG Adjudication Protocol',
                content: 'Use resolve_mechanic for d20 checks and commit_turn_effects for updates.',
              },
            },
            triggers: {
              'rule:combat-loop': {
                channel: 'rule',
                guard: 'state.combat.active == true',
                anchors: ['攻击', '短弓', '哥布林', 'attack'],
                cue: '进入战斗回合交锋，武器攻击与敌人反击结算',
                content: '当前处于活跃战斗回合，优先结算攻击掷骰并推进轮次。',
              },
              'rule:death-save': {
                channel: 'rule',
                guard: 'state.pc.hp <= 0',
                cue: '倒地昏迷死亡豁免检定',
                content: '玩家生命值归零，需立即进行死亡豁免检定。',
              },
            },
          };

          const worldLayer: PromptLayerDef = {
            id: worldLayerId,
            version: '1.0.0',
            title: 'E2E Citadel Dungeon',
            kind: 'vlayer',
            sections: {
              'world:overview': {
                title: 'Dungeon Overview',
                content: '三段式遗迹：坍塌吊桥、星界符文回廊与幽影圣坛。',
              },
            },
            triggers: {
              'bestiary:goblin-ambushers': {
                channel: 'lore',
                anchors: ['哥布林', '伏击', '吊桥', '短弓'],
                cue: '断桥阴影里的绿皮斥候与冷箭偷袭',
                content: '哥布林斥候：AC 13，HP 9，持短弓据守断桥高处。',
              },
              'bestiary:citadel-boss': {
                channel: 'lore',
                anchors: ['沃尔加斯', '骸骨骑士', '幽影圣坛'],
                cue: '幽影圣坛王座上的不死骸骨骑士苏醒',
                content: '骸骨骑士沃尔加斯：AC 16，HP 36，守护幽影圣坛王座。',
              },
              'dungeon:star-rune-corridor': {
                channel: 'lore',
                anchors: ['符文', '石碑', '回廊', '铭文'],
                cue: '辨认回廊石碑上的古老星界符文铭文',
                content: '星界符文回廊：需 DC 13 奥秘检定破译石碑铭文开启暗门。',
              },
            },
          };

          const companionLayer: PromptLayerDef = {
            id: companionLayerId,
            version: '1.0.0',
            title: 'E2E Ranger Companion',
            kind: 'vlayer',
            capabilities: {
              [BUILTIN_CAPABILITY_IDS.cast]: {
                actors: {
                  [rangerActorId]: {
                    id: rangerActorId,
                    name: '塞拉芬娜',
                  },
                },
              },
            },
            sections: {
              'companion:ranger': {
                title: 'Ranger Companion',
                actor: rangerActorId,
                content: '游侠塞拉芬娜负责远程侦察与掩护。',
              },
            },
          };

          const knightLayer: PromptLayerDef = {
            id: knightLayerId,
            version: '1.0.0',
            title: 'E2E Knight PC',
            kind: 'vlayer',
            state: {
              initialStateMerge: {
                pc: {
                  name: '瓦伦',
                  hp: 28,
                  maxHp: 28,
                  ac: 18,
                  proficiencyBonus: 2,
                  spellSlots1: 3,
                  maxSpellSlots1: 3,
                  abilities: { str: 16, int: 10 },
                },
              },
            },
            sections: {
              'pc:sheet': { title: 'Knight Sheet', content: '圣武士瓦伦，HP 28，AC 18。' },
            },
          };

          const mageLayer: PromptLayerDef = {
            id: mageLayerId,
            version: '1.0.0',
            title: 'E2E Mage PC',
            kind: 'vlayer',
            state: {
              initialStateMerge: {
                pc: {
                  name: '莱拉',
                  hp: 20,
                  maxHp: 20,
                  ac: 15,
                  proficiencyBonus: 2,
                  spellSlots1: 4,
                  maxSpellSlots1: 4,
                  abilities: { str: 8, int: 17 },
                },
              },
            },
            sections: {
              'pc:sheet': { title: 'Mage Sheet', content: '星象法师莱拉，HP 20，AC 15，INT 17。' },
            },
          };

          const campaignRecipe: PromptLayerDef = {
            id: campaignRecipeId,
            version: '1.0.0',
            title: 'E2E Modular TRPG Recipe',
            kind: 'vrecipe',
            includes: [rulesLayerId, worldLayerId, companionLayerId, knightLayerId],
            capabilities: {
              [BUILTIN_CAPABILITY_IDS.openings]: {
                items: {
                  'opening-gate': {
                    id: 'opening-gate',
                    order: 10,
                    title: '前庭探索开局',
                    stateOverrides: {
                      combat: { active: false, round: 0, zone: '钟塔前庭' },
                    },
                    segments: [
                      {
                        kind: 'narration',
                        id: 'trpg-open-gate',
                        markdown: '火把照亮半塌的钟塔前庭。',
                        closed: true,
                      },
                    ],
                  },
                  'opening-bridge-ambush': {
                    id: 'opening-bridge-ambush',
                    order: 20,
                    title: '断桥遭遇战开局',
                    stateOverrides: {
                      combat: { active: true, round: 1, zone: '坍塌吊桥' },
                    },
                    segments: [
                      {
                        kind: 'narration',
                        id: 'trpg-open-ambush',
                        markdown: '短箭从断桥阴影射出，战斗第一轮打响！',
                        closed: true,
                      },
                    ],
                  },
                },
              },
            },
          };

          const trpgArchive = host.mods.zipSync(
            {
              'package.json': host.mods.strToU8(
                JSON.stringify(
                  {
                    name: '@virtualism/e2e-trpg-fixture',
                    version: '1.0.0',
                    virtualism: {
                      schemaVersion: 1,
                      layers: [
                        './layers/rules.json',
                        './layers/world.json',
                        './layers/companion.json',
                        './layers/knight.json',
                        './layers/mage.json',
                        './layers/campaign.json',
                      ],
                    },
                  },
                  null,
                  2,
                ),
              ),
              'layers/rules.json': host.mods.strToU8(JSON.stringify(rulesLayer, null, 2)),
              'layers/world.json': host.mods.strToU8(JSON.stringify(worldLayer, null, 2)),
              'layers/companion.json': host.mods.strToU8(JSON.stringify(companionLayer, null, 2)),
              'layers/knight.json': host.mods.strToU8(JSON.stringify(knightLayer, null, 2)),
              'layers/mage.json': host.mods.strToU8(JSON.stringify(mageLayer, null, 2)),
              'layers/campaign.json': host.mods.strToU8(JSON.stringify(campaignRecipe, null, 2)),
            },
            { level: 6 },
          );
          const imported = await assetsService.importArchive(trpgArchive, { signal });
          expect(imported.kind).toBe('imported-fast');

          // 1. Launch TRPG recipe with the Round 1 bridge ambush opening
          const ambushSessionRes = await host.rpc(
            'sessions/createFromLayers',
            {
              entryLayerIds: [campaignRecipeId],
              openingId: 'opening-bridge-ambush',
            },
            signal,
          );
          expect(ambushSessionRes.activeToolNames).toEqual([
            'commit_turn_effects',
            'render_a2ui',
            'resolve_mechanic',
          ]);

          const ambushSession = host.ctx.sessions.get(ambushSessionRes.sessionId);
          expect(ambushSession).toBeDefined();
          if (ambushSession === undefined) {
            throw new Error('Expected ambush session to be active');
          }
          const ambushState = host.ctx.virtualismState.worldStateOf(ambushSession).worldState;
          expect(ambushState['pc']).toMatchObject({ name: '瓦伦', hp: 28, ac: 18 });
          expect(ambushState['combat']).toMatchObject({
            active: true,
            round: 1,
            zone: '坍塌吊桥',
          });

          // 2. Hybrid trigger probe fires guarded combat loop + goblin bestiary while keeping boss & death-save dormant
          const probeRes = await host.rpc(
            'triggers/probe',
            {
              entryLayerIds: [campaignRecipeId],
              queryText: '我冲向断桥上的哥布林斥候，准备先解决高处的短弓手！',
              worldState: ambushState,
              turn: 1,
            },
            signal,
          );
          expect(probeRes.items.find((i) => i.id === 'rule:combat-loop')?.selected).toBe(true);
          expect(probeRes.items.find((i) => i.id === 'bestiary:goblin-ambushers')?.selected).toBe(
            true,
          );
          expect(probeRes.items.find((i) => i.id === 'bestiary:citadel-boss')?.selected).toBe(
            false,
          );
          expect(probeRes.items.find((i) => i.id === 'rule:death-save')?.selected).toBe(false);

          // Probing the boss room wakes boss stat block cleanly
          const bossProbeRes = await host.rpc(
            'triggers/probe',
            {
              entryLayerIds: [campaignRecipeId],
              queryText: '我们踏入幽影圣坛，骸骨骑士沃尔加斯自王座起身。',
              worldState: ambushState,
              turn: 2,
            },
            signal,
          );
          expect(bossProbeRes.items.find((i) => i.id === 'bestiary:citadel-boss')?.selected).toBe(
            true,
          );

          // Probing the rune corridor wakes the puzzle/secret trigger
          const runeProbeRes = await host.rpc(
            'triggers/probe',
            {
              entryLayerIds: [campaignRecipeId],
              queryText: '我凑近回廊石碑，仔细辨认上面发光的星界符文铭文。',
              worldState: ambushState,
              turn: 3,
            },
            signal,
          );
          expect(
            runeProbeRes.items.find((i) => i.id === 'dungeon:star-rune-corridor')?.selected,
          ).toBe(true);

          // 3. Hot-swap Knight -> Mage PC layer, invoke custom d20 mechanics against live worldState, and commit state updates
          const wizardSessionRes = await host.rpc(
            'sessions/createFromLayers',
            {
              entryLayerIds: [rulesLayerId, worldLayerId, companionLayerId, mageLayerId],
            },
            signal,
          );
          const wizardSession = host.ctx.sessions.get(wizardSessionRes.sessionId);
          expect(wizardSession).toBeDefined();
          if (wizardSession === undefined) {
            throw new Error('Expected wizard session to be active');
          }
          const wizardState = host.ctx.virtualismState.worldStateOf(wizardSession).worldState;
          expect(wizardState['pc']).toMatchObject({
            name: '莱拉',
            hp: 20,
            ac: 15,
            spellSlots1: 4,
          });

          const arcanaCheck = await host.ctx.virtualismMechanics.invoke(
            customAbilityCheckId,
            {
              ability: 'int',
              proficient: 'expertise',
              dc: 13,
            },
            {
              session: wizardSession,
              stateSession: wizardSession,
              turn: 1,
              step: 1,
              callIndex: 0,
              callId: 'trpg-e2e-check',
              worldState: wizardState,
              signal,
            },
          );
          expect(arcanaCheck.ok).toBe(true);
          if (arcanaCheck.ok) {
            expect(arcanaCheck.data['abilityScore']).toBe(17);
            expect(arcanaCheck.data['abilityMod']).toBe(3);
            expect(arcanaCheck.data['appliedProfBonus']).toBe(4);
          }

          const fireBolt = await host.ctx.virtualismMechanics.invoke(
            customAttackRollId,
            {
              ability: 'int',
              proficient: true,
              targetAc: 13,
            },
            {
              session: wizardSession,
              stateSession: wizardSession,
              turn: 1,
              step: 1,
              callIndex: 1,
              callId: 'trpg-e2e-atk',
              worldState: wizardState,
              signal,
            },
          );
          expect(fireBolt.ok).toBe(true);
          if (fireBolt.ok) {
            expect(fireBolt.data['attackBonus']).toBe(5);
            expect(fireBolt.data['valid']).toBe(true);
          }

          // Execute a live turn that runs custom resolve_mechanic + commit_turn_effects and mutates worldState
          const wizardAgent = requireDefined(
            host.ctx.agents.get(wizardSessionRes.sessionId),
            'wizard agent',
          );
          await host.sendUserTurn(wizardAgent, '我用奥秘检定破译星界铭文并消耗一个一环法术位。');
          const updatedWizardState =
            host.ctx.virtualismState.worldStateOf(wizardSession).worldState;
          expect(updatedWizardState['pc']).toMatchObject({ name: '莱拉', spellSlots1: 3 });
          expect(updatedWizardState['combat']).toMatchObject({ round: 1 });
        } finally {
          disposeAttackRoll();
          disposeAbilityCheck();
        }

        // Disposing custom mechanic registrations cleanly removes them from registry
        expect(host.ctx.virtualismMechanics.has(customAbilityCheckId)).toBe(false);
        expect(host.ctx.virtualismMechanics.has(customAttackRollId)).toBe(false);
      } finally {
        await host.dispose();
      }
    });
  });

  it('Live UI State Sync E2E: compiles <world_state_contract>, enriches commit_turn_effects with empty collection itemFields, emits <state_sync_directive>, and executes 2-step Tool-First sync with 100% Prefix KV Cache invariance', async () => {
    await withTempWorkspace('vt-e2e-live-ui-sync-', async (tempDir) => {
      const host = await bootFullStackHost({
        rootTempDir: tempDir,
        responder: (_options, callIndex) => {
          // Turn 1 Step 1: Tool-First commit_turn_effects (zero visible prose) debuts a collection item & updates phase
          if (callIndex === 0) {
            return {
              toolCalls: [
                {
                  id: 'tc-live-ui-t1-s1',
                  name: COMMIT_TURN_EFFECTS_TOOL_NAME,
                  arguments: {
                    stateMerge: {
                      phase: 'active',
                      dossiers: {
                        alice: {
                          name: 'Alice',
                          depth: 45,
                          secretNote: 'MUST_BE_BLOCKED',
                        },
                      },
                    },
                  },
                },
              ],
            };
          }
          // Turn 1 Step 2: Narrative reply streamed after { ok: true, awaitingNarrative: true, instruction }
          if (callIndex === 1) {
            return {
              text: 'Alice steps out of the rain and slides her badge across the counter.',
            };
          }
          // Turn 2: Pure dialogue turn with no state changes
          return {
            text: 'She nods silently, waiting for your next question.',
          };
        },
      });

      try {
        const signal = new AbortController().signal;
        const layerId = parseLayerId('live-ui-deck');
        const liveUiLayer: PromptLayerDef = {
          id: layerId,
          version: '1.0.0',
          title: 'Live UI Deck',
          kind: 'vrecipe',
          sections: {
            'premise:main': {
              content: 'Natural Markdown detective simulation paired with a live monitor UI.',
            },
          },
          state: {
            fieldsPatch: {
              phase: {
                kind: 'string',
                enumValues: ['onboarding', 'active'],
                description: 'Current monitor mode',
              },
              dossiers: {
                kind: 'collection',
                description: 'Discovered NPC dossiers displayed in live UI',
                itemFields: {
                  name: { kind: 'string', description: 'Display name' },
                  depth: { kind: 'integer', min: 0, max: 100, description: 'Trust depth' },
                  secretNote: {
                    kind: 'string',
                    visibility: 'secret',
                    description: 'TOP_SECRET_NOTE',
                  },
                },
              },
            },
            initialStateMerge: {
              phase: 'onboarding',
              dossiers: {},
            },
          },
          sandboxUi: {
            title: 'Character Monitor',
            mode: 'stage',
            html: '<div id="monitor">RAW_UI_HTML_SENTINEL</div>',
          },
        };

        await host.rpc('layers/save', { layer: liveUiLayer }, signal);
        const created = await host.rpc(
          'sessions/createFromLayers',
          { entryLayerIds: [layerId] },
          signal,
        );
        expect(created.activeToolNames).toEqual([COMMIT_TURN_EFFECTS_TOOL_NAME]);

        const agent = requireDefined(host.ctx.agents.get(created.sessionId), 'live-ui agent');

        // Turn 1: 2-step Tool-First live UI state sync -> prose
        await host.sendUserTurn(agent, 'Begin the briefing and introduce Alice.');
        expect(host.calls).toHaveLength(2);

        const req1Step1 = requireDefined(host.calls[0], 'turn 1 step 1');
        const req1Step2 = requireDefined(host.calls[1], 'turn 1 step 2');

        // 1. Tier 0 system prompt (non-drama-xml): NO <narrative_protocol>, HAS <world_state_contract> with empty collection schema + UI binding
        const systemPrompt1 = extractMessageText(host.mods, req1Step1.messages[0]);
        expect(systemPrompt1).not.toContain('<narrative_protocol>');
        expect(systemPrompt1).toContain('<world_state_contract>');
        expect(systemPrompt1).toContain('active custom UI "Character Monitor"');
        expect(systemPrompt1).not.toContain('RAW_UI_HTML_SENTINEL');
        expect(systemPrompt1).toContain(
          'dossiers: collection&lt;entryId, { depth: integer [0..100], name: string }&gt;',
        );
        expect(systemPrompt1).not.toContain('secretNote');
        expect(systemPrompt1).not.toContain('TOP_SECRET_NOTE');

        // 2. Dynamic commit_turn_effects tool schema injected onto wire exposes collection itemFields & hides secrets
        const commitToolWire1 = req1Step1.tools.find(
          (tool) => tool.name === COMMIT_TURN_EFFECTS_TOOL_NAME,
        );
        expect(commitToolWire1).toBeDefined();
        expect(commitToolWire1?.description).toContain('call this tool FIRST');
        const commitToolWireJson = JSON.stringify(commitToolWire1?.parameters ?? {});
        expect(commitToolWireJson).toContain('Active public state schema for this session:');
        expect(commitToolWireJson).toContain('dossiers: collection<entryId,');
        expect(commitToolWireJson).not.toContain('secretNote');
        expect(commitToolWireJson).not.toContain('TOP_SECRET_NOTE');

        // 3. Turn 1 Step 1 ephemeral tail ends with <current_state> AND <state_sync_directive>
        const tail1Text = extractMessageText(
          host.mods,
          req1Step1.messages[req1Step1.messages.length - 1],
        );
        expect(tail1Text).toContain(
          '<current_state>{"dossiers":{},"phase":"onboarding"}</current_state>',
        );
        expect(tail1Text).toContain('<state_sync_directive>');

        // 4. Turn 1 Step 2 reuses Step 1's prefix + receives clean <state_synced ...> XML while session event carries lossless structured meta!
        expect(JSON.stringify(req1Step2.messages.slice(0, req1Step1.messages.length))).toBe(
          JSON.stringify(req1Step1.messages),
        );
        const toolResultText = extractMessageText(
          host.mods,
          req1Step2.messages[req1Step2.messages.length - 1],
        );
        expect(toolResultText).toContain(
          '<state_synced status="ok" updated="phase, dossiers" awaiting_narrative="true">',
        );
        expect(toolResultText).toContain(
          '<reconciled_notes>secret_field_protected:dossiers.alice.secretNote</reconciled_notes>',
        );
        expect(toolResultText).toContain('Live UI &amp; public world state updated synchronously.');
        expect(toolResultText).toContain('</state_synced>');

        const turn1Events = await agent.session.readEvents();
        const turn1CommitEvent = turn1Events.find(
          (evt) => evt.type === 'tool/result' && evt.data.turn === 1 && evt.data.step === 1,
        );
        expect(turn1CommitEvent?.type).toBe('tool/result');
        if (turn1CommitEvent?.type === 'tool/result') {
          expect(turn1CommitEvent.data.meta).toEqual({
            ok: true,
            updatedKeys: ['phase', 'dossiers'],
            notes: ['secret_field_protected:dossiers.alice.secretNote'],
            awaitingNarrative: true,
            instruction:
              'Live UI & public world state updated synchronously. Now write your narrative reply for this turn (do NOT call commit_turn_effects again unless another state change occurs).',
          });
        }

        // 5. Authoritative live UI state updated synchronously with Alice while blocking secretNote!
        const liveWorldState = host.ctx.virtualismState.worldStateOf(agent.session).worldState;
        expect(liveWorldState).toEqual({
          phase: 'active',
          dossiers: {
            alice: {
              name: 'Alice',
              depth: 45,
            },
          },
        });

        const sealedAfterTurn1 = agent.session
          .deriveMessages()
          .filter((m) => !extractMessageText(host.mods, m).includes('<ephemeral_context'));

        // Turn 2: Guard 2 elides Turn 1's ephemeral tail (including <state_sync_directive>), preserving 100% Prefix KV Cache!
        await host.sendUserTurn(agent, 'Ask Alice about the harbor.');
        expect(host.calls).toHaveLength(3);
        const req2 = requireDefined(host.calls[2], 'turn 2');

        expect(JSON.stringify(req2.messages.slice(0, sealedAfterTurn1.length))).toBe(
          JSON.stringify(sealedAfterTurn1),
        );
        expect(JSON.stringify(req2.tools)).toBe(JSON.stringify(req1Step1.tools));
        for (let i = 0; i < req2.messages.length - 1; i += 1) {
          expect(extractMessageText(host.mods, req2.messages[i])).not.toContain(
            '<ephemeral_context',
          );
        }
        const tail2Text = extractMessageText(host.mods, req2.messages[req2.messages.length - 1]);
        expect(tail2Text).toContain(
          '<current_state>{"dossiers":{"alice":{"depth":45,"name":"Alice"}},"phase":"active"}</current_state>',
        );
        expect(tail2Text).toContain('<state_sync_directive>');
      } finally {
        await host.dispose();
      }
    });
  });

  it('mounts @virtualism/layer-frame plugin, auto-seeds frame-narrative-immunity, preserves 0-tool purity alone, and compiles all 9 preamble sections ahead of stateful scenario body sections and <world_state_contract>', async () => {
    await withTempWorkspace('vt-e2e-layer-frame-', async (tempDir) => {
      const host = await bootFullStackHost({
        rootTempDir: tempDir,
        responder: () => ({
          text: 'She sets the brass lantern down on the cedar desk and looks up.',
        }),
      });
      const signal = new AbortController().signal;

      try {
        const expectedFrameSectionIds = [
          'frame:effort',
          'frame:narrator',
          'frame:contract',
          'frame:referent',
          'frame:consent',
          'frame:precedent',
          'frame:register',
          'frame:example',
          'frame:deliberation',
        ] as const;

        // Before mounting @virtualism/layer-frame, the frame layer is not seeded yet
        expect(host.ctx.virtualismAssets.getLayer(NARRATIVE_IMMUNITY_LAYER_ID)).toBeUndefined();

        // Mount the real Cordis plugin onto the booted full-stack host
        await host.ctx.plugin(layerFramePlugin).await();

        // 1. Verify automatic seeding into ctx.virtualismAssets & layers/list RPC
        const seededLayer = host.ctx.virtualismAssets.getLayer(NARRATIVE_IMMUNITY_LAYER_ID);
        expect(seededLayer).toBeDefined();
        expect(seededLayer?.version).toBe(FRAME_LAYER_VERSION);
        expect(seededLayer?.kind).toBe('vlayer');
        expect(seededLayer?.folder).toBe('frame');
        expect(seededLayer?.triggers).toBeUndefined();

        const listed = await host.rpc('layers/list', {}, signal);
        const listedFrame = listed.layers.find((l) => l.id === NARRATIVE_IMMUNITY_LAYER_ID);
        expect(listedFrame?.version).toBe(FRAME_LAYER_VERSION);

        // 2. Stacked alone: preserves strict 0-tool purity, 0 triggers, and all 9 preamble sections
        const previewAlone = await host.rpc(
          'layers/previewStack',
          { entryLayerIds: [NARRATIVE_IMMUNITY_LAYER_ID] },
          signal,
        );
        expect(previewAlone.folded.activeToolNames).toEqual([]);
        expect(previewAlone.folded.hasStateTracking).toBe(false);
        expect(previewAlone.folded.triggers).toEqual([]);
        expect(previewAlone.folded.sections.map((section) => section.id)).toEqual([
          ...expectedFrameSectionIds,
        ]);
        expect(previewAlone.folded.sections.every((section) => section.slot === 'preamble')).toBe(
          true,
        );
        expect(previewAlone.compiledTier0).not.toContain('<world_state_contract>');
        expect(previewAlone.compiledTier0).not.toContain('<narrative_protocol>');

        const sessionAlone = await host.rpc(
          'sessions/createFromLayers',
          { entryLayerIds: [NARRATIVE_IMMUNITY_LAYER_ID] },
          signal,
        );
        expect(sessionAlone.activeToolNames).toEqual([]);
        const agentAlone = requireDefined(
          host.ctx.agents.get(sessionAlone.sessionId),
          'frame-only agent',
        );
        await host.sendUserTurn(agentAlone, '从窗边开始写吧。');
        expect(host.calls).toHaveLength(1);
        const aloneCall = requireDefined(host.calls[0], 'frame-only LLM call');
        expect(aloneCall.toolNames).toEqual([]);
        const aloneSystem = extractMessageText(host.mods, aloneCall.messages[0]);
        expect(aloneSystem).not.toContain('<world_state_contract>');

        // 3. Stacked under a stateful scenario layer: all 9 frame:* preamble sections compile in order
        //    strictly ahead of scenario body sections and <world_state_contract>
        const statefulScenarioId = parseLayerId('frame-e2e-stateful-scenario');
        const statefulScenarioLayer: PromptLayerDef = {
          id: statefulScenarioId,
          version: '1.0.0',
          title: 'Harbor Lantern Study',
          kind: 'vrecipe',
          sections: {
            'persona:cast': {
              slot: 'body',
              title: 'Character Cast',
              content: 'SCENARIO_CAST_SENTINEL: Lin holds the lantern beside the harbor chart.',
            },
            'scene:premise': {
              slot: 'body',
              after: ['persona:cast'],
              title: 'Scene Premise',
              content: 'SCENARIO_PREMISE_SENTINEL: Late rain taps against the study glass.',
            },
          },
          state: {
            fieldsPatch: {
              tension: { kind: 'integer', min: 0, max: 100, description: 'Current scene tension' },
              lanternLit: { kind: 'boolean', description: 'Whether the desk lantern is lit' },
            },
            initialStateMerge: {
              tension: 25,
              lanternLit: true,
            },
          },
        };

        await host.rpc('layers/save', { layer: statefulScenarioLayer }, signal);

        const previewStacked = await host.rpc(
          'layers/previewStack',
          { entryLayerIds: [NARRATIVE_IMMUNITY_LAYER_ID, statefulScenarioId] },
          signal,
        );
        expect(previewStacked.folded.layerOrder).toEqual([
          NARRATIVE_IMMUNITY_LAYER_ID,
          statefulScenarioId,
        ]);
        expect(previewStacked.folded.sections.map((section) => section.id)).toEqual([
          ...expectedFrameSectionIds,
          'persona:cast',
          'scene:premise',
        ]);
        expect(
          previewStacked.folded.sections
            .slice(0, expectedFrameSectionIds.length)
            .every((section) => section.slot === 'preamble'),
        ).toBe(true);
        expect(
          previewStacked.folded.sections
            .slice(expectedFrameSectionIds.length)
            .map((section) => section.slot),
        ).toEqual(['body', 'body']);
        expect(previewStacked.folded.hasStateTracking).toBe(true);
        expect(previewStacked.folded.activeToolNames).toEqual([COMMIT_TURN_EFFECTS_TOOL_NAME]);

        const sessionStacked = await host.rpc(
          'sessions/createFromLayers',
          { entryLayerIds: [NARRATIVE_IMMUNITY_LAYER_ID, statefulScenarioId] },
          signal,
        );
        expect(sessionStacked.layerOrder).toEqual([
          NARRATIVE_IMMUNITY_LAYER_ID,
          statefulScenarioId,
        ]);
        expect(sessionStacked.activeToolNames).toEqual([COMMIT_TURN_EFFECTS_TOOL_NAME]);

        const agentStacked = requireDefined(
          host.ctx.agents.get(sessionStacked.sessionId),
          'frame+scenario agent',
        );
        await host.sendUserTurn(agentStacked, '把灯拨亮一点，继续往下写。');
        expect(host.calls).toHaveLength(2);

        const stackedCall = requireDefined(host.calls[1], 'frame+scenario LLM call');
        expect(stackedCall.toolNames).toEqual([COMMIT_TURN_EFFECTS_TOOL_NAME]);
        const stackedSystem = extractMessageText(host.mods, stackedCall.messages[0]);

        const orderedMarkers = [
          ...expectedFrameSectionIds.map((id) => `<section id="${id}"`),
          '<section id="persona:cast"',
          '<section id="scene:premise"',
          '<world_state_contract>',
        ];
        let previousOffset = -1;
        for (const marker of orderedMarkers) {
          const offset = stackedSystem.indexOf(marker);
          expect(offset, `expected Tier 0 system prompt to contain ${marker}`).toBeGreaterThan(-1);
          expect(
            offset,
            `expected ${marker} to appear after previous section/contract`,
          ).toBeGreaterThan(previousOffset);
          previousOffset = offset;
        }
      } finally {
        await host.dispose();
      }
    });
  });

  it('isolates runtime story-turn generate_image CGs in CAS without polluting workspace project assets/ while preserving vt-asset:// cast portrait references and design-time projectId writes', async () => {
    await withTempWorkspace('virtualism-e2e-runtime-cg-', async (rootTempDir) => {
      const signal = new AbortController().signal;
      let generatedToolUri = '';
      const capturedAdapterRequests: ImageProtocolRequest[] = [];

      const listRelativeFiles = (dir: string, prefix = ''): string[] => {
        if (!existsSync(dir)) {
          return [];
        }
        const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
          a.name.localeCompare(b.name),
        );
        const out: string[] = [];
        for (const entry of entries) {
          const rel = prefix.length > 0 ? `${prefix}/${entry.name}` : entry.name;
          if (entry.isDirectory()) {
            out.push(...listRelativeFiles(join(dir, entry.name), rel));
          } else {
            out.push(rel);
          }
        }
        return out;
      };

      const host = await bootFullStackHost({
        rootTempDir,
        responder: (options, callIndex) => {
          if (callIndex === 0) {
            return {
              toolCalls: [
                {
                  id: 'tc-runtime-cg-1',
                  name: GENERATE_IMAGE_TOOL_NAME,
                  arguments: {
                    prompt: 'Elena standing beside a glowing harbor lantern in rain',
                    actors: ['elena'],
                    label: 'Harbor Rain CG',
                  },
                },
              ],
            };
          }
          // Extract returned URI from the XML tool result so narrative embeds it cleanly.
          for (const msg of options.messages) {
            const text = extractMessageText(host.mods, msg);
            const match = /uri="([^"]+)"/.exec(text);
            if (match?.[1] !== undefined) {
              generatedToolUri = match[1];
            }
          }
          return {
            text: `<narration>\n![Harbor Rain CG](${generatedToolUri})\nRain streaked across the harbor glass.\n</narration>`,
          };
        },
      });

      const portraitPng = makeSolidPng(host.mods, 4, 4, [20, 90, 180]);
      const runtimeCgPng = makeSolidPng(host.mods, 8, 8, [210, 120, 40]);
      const designTimeCoverPng = makeSolidPng(host.mods, 6, 6, [40, 180, 90]);
      let adapterCallCount = 0;

      const stubAdapter: ImageProtocolAdapter = {
        protocol: 'sd-webui',
        async generate(req) {
          capturedAdapterRequests.push(req);
          adapterCallCount += 1;
          return {
            bytes: adapterCallCount === 1 ? runtimeCgPng : designTimeCoverPng,
            mimeType: 'image/png',
          };
        },
      };

      const imageGenService = new VirtualismImageGenService(host.ctx, {
        db: host.ctx.virtualismDb,
        assets: host.ctx.virtualismAssets,
      });
      registerImageGenRpcHandlers(host.ctx, host.ctx.virtualismRpc, imageGenService);
      const disposeAdapter = imageGenService.registerAdapter(stubAdapter);

      try {
        await imageGenService.saveRoute(
          {
            id: 'local-sd-webui',
            label: 'Local SD WebUI Test',
            protocol: 'sd-webui',
            enabled: true,
            baseUrl: 'http://127.0.0.1:7860',
            model: 'test-sdxl',
          },
          { setAsDefault: true },
          signal,
        );

        const projectId = parseLayerId('harbor-cg-isolation');
        const elenaId = parseCharacterId('elena');
        const portraitRelPath = parseWorkspaceRelPath('assets/portraits/elena.png');
        const portraitUri = formatWorkspaceAssetUri('project', projectId, portraitRelPath);

        const projectLayer: PromptLayerDef = {
          id: projectId,
          version: '1.0.0',
          title: 'Harbor CG Isolation Study',
          kind: 'vrecipe',
          sections: {
            'scene:premise': {
              slot: 'body',
              title: 'Premise',
              content: 'Rain falls across the silent harbor pier.',
            },
          },
          capabilities: {
            [BUILTIN_CAPABILITY_IDS.cast]: {
              actors: {
                [elenaId]: {
                  id: elenaId,
                  name: 'Elena',
                  presentation: {
                    avatar: portraitUri,
                  },
                },
              },
            },
            [BUILTIN_CAPABILITY_IDS.imageGen]: {
              stylePrompt: 'painterly ink wash',
              defaultAspectRatio: '16:9',
              maxImagesPerTurn: 1,
              routeId: 'local-sd-webui',
            },
          },
        };

        // 1. Materialize project and authored portrait onto workspace/projects/<projectId>/assets/
        await host.rpc('layers/save', { layer: projectLayer }, signal);
        const uploadedPortrait = await host.ctx.virtualismAssets.uploadMediaAsset(
          {
            bytes: portraitPng,
            label: 'elena.png',
            projectId,
            relPath: portraitRelPath,
            tags: ['portrait'],
          },
          signal,
        );
        expect(uploadedPortrait.asset.uri).toBe(portraitUri);

        const assetsDir = join(host.virtualismDir, 'workspace', 'projects', projectId, 'assets');
        const beforeDiskFiles = listRelativeFiles(assetsDir);
        expect(beforeDiskFiles).toEqual(['portraits/elena.png']);
        const beforeSnapshot = requireDefined(
          host.ctx.virtualismAssets.workspace.getUnitSnapshot('project', projectId),
          'workspace project snapshot before runtime turn',
        );

        // 2. Launch gameplay session and trigger story-turn generate_image({ actors: ['elena'] })
        const created = await host.rpc(
          'sessions/createFromLayers',
          { entryLayerIds: [projectId] },
          signal,
        );
        expect(created.activeToolNames).toContain(GENERATE_IMAGE_TOOL_NAME);

        const agent = requireDefined(
          host.ctx.agents.get(created.sessionId),
          'runtime CG session agent',
        );
        await host.sendUserTurn(agent, 'Show Elena waiting by the harbor lantern.');

        expect(capturedAdapterRequests).toHaveLength(1);
        const runtimeReq = requireDefined(capturedAdapterRequests[0], 'runtime adapter request');
        expect(runtimeReq.referenceImages).toHaveLength(1);
        expect(runtimeReq.referenceImages[0]?.uri).toBe(portraitUri);
        expect(Buffer.from(runtimeReq.referenceImages[0]?.bytes ?? [])).toEqual(
          Buffer.from(portraitPng),
        );

        // 3. Generated story CG lives strictly in CAS, is readable via readAsset, and NEVER writes into project assets/
        const parsedRuntimeUri = parseAssetUri(generatedToolUri);
        expect(isCasAssetUri(parsedRuntimeUri)).toBe(true);
        const storedRuntimeBlob = await host.ctx.virtualismAssets.readAsset(
          parsedRuntimeUri,
          signal,
        );
        expect(storedRuntimeBlob).toBeDefined();
        expect(Buffer.from(storedRuntimeBlob?.bytes ?? [])).toEqual(Buffer.from(runtimeCgPng));

        const afterDiskFiles = listRelativeFiles(assetsDir);
        expect(afterDiskFiles).toEqual(['portraits/elena.png']);
        const afterSnapshot = requireDefined(
          host.ctx.virtualismAssets.workspace.getUnitSnapshot('project', projectId),
          'workspace project snapshot after runtime turn',
        );
        expect(afterSnapshot.revision).toBe(beforeSnapshot.revision);

        const projectMediaAfterRuntime = await host.ctx.virtualismAssets.listMediaAssets(signal, {
          projectId,
        });
        expect(projectMediaAfterRuntime.map((asset) => asset.uri)).toEqual([portraitUri]);

        // 4. Design-time imageGen/generate WITH projectId still materializes authored assets inside project assets/
        const designTimeOut = await host.rpc(
          'imageGen/generate',
          {
            prompt: 'Harbor project cover illustration',
            projectId,
            outputPath: 'assets/cover.png',
            label: 'Cover',
            tags: ['cover'],
          },
          signal,
        );
        const expectedCoverUri = formatWorkspaceAssetUri(
          'project',
          projectId,
          parseWorkspaceRelPath('assets/cover.png'),
        );
        expect(designTimeOut.asset.uri).toBe(expectedCoverUri);
        expect(listRelativeFiles(assetsDir)).toEqual(['cover.png', 'portraits/elena.png']);
      } finally {
        disposeAdapter();
        await host.dispose();
      }
    });
  });
});
