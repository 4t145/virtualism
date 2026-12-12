import { Context } from '@deepseek-ai/cordis';
import { describe, expect, it, vi } from 'vitest';
import {
  ALLOWED_HOST_TOOL_INFRA_PACKAGES,
  isIsolatedHostToolPluginName,
  type LoaderEntryLike,
  type LoaderFiberLike,
  type LoaderLike,
  mountRuntimeHostIsolation,
  shouldIsolateHostLoaderEntry,
  VIRTUALISM_ISOLATED_HOST_ENTRY_IDS,
} from '../host-isolation.ts';

interface SimulatedFiber extends LoaderFiberLike {
  uid: number | null;
  state: number;
  disposed: boolean;
  disposeCount: number;
}

function createSimulatedFiber(uid: number): SimulatedFiber {
  const fiber: SimulatedFiber = {
    uid,
    state: 2, // Cordis FiberState.ACTIVE
    disposed: false,
    disposeCount: 0,
    async dispose() {
      fiber.disposeCount += 1;
      fiber.disposed = true;
      fiber.uid = null;
      fiber.state = 4; // Cordis FiberState.DISPOSED
    },
  };
  return fiber;
}

interface SimulatedEntry extends LoaderEntryLike {
  readonly id: string;
  readonly options: {
    id: string;
    name: string;
    disabled?: boolean;
    group?: boolean;
  };
  fiber: SimulatedFiber | undefined;
  _initTask: Promise<void> | undefined;
  updateCalls: number;
}

function createSimulatedEntry(init: {
  readonly id: string;
  readonly optionsId?: string;
  readonly name: string;
  readonly disabled?: boolean;
  readonly fiber?: SimulatedFiber;
  readonly initTask?: Promise<void>;
}): SimulatedEntry {
  const options: SimulatedEntry['options'] = {
    id: init.optionsId ?? init.id,
    name: init.name,
    ...(init.disabled !== undefined ? { disabled: init.disabled } : {}),
  };

  const entry: SimulatedEntry = {
    id: init.id,
    options,
    get disabled() {
      return options.disabled === true;
    },
    fiber: init.fiber,
    _initTask: init.initTask,
    updateCalls: 0,
    async update(patch) {
      entry.updateCalls += 1;
      options.disabled = patch.disabled;
      if (entry.disabled && entry.fiber !== undefined) {
        await entry.fiber.dispose();
      }
    },
  };
  return entry;
}

interface SimulatedLoader extends LoaderLike {
  readonly entryList: SimulatedEntry[];
  readonly commit: ReturnType<typeof vi.fn>;
  readonly update: ReturnType<typeof vi.fn>;
}

function createSimulatedLoader(initialEntries: readonly SimulatedEntry[]): SimulatedLoader {
  const entryList = [...initialEntries];
  const commit = vi.fn();
  const update = vi.fn(async (id: string, patch: Readonly<{ readonly disabled: true }>) => {
    const target = entryList.find((entry) => entry.id === id || entry.options.id === id);
    if (target !== undefined) {
      await target.update(patch);
    }
    commit({ id, options: patch });
  });

  return {
    entryList,
    commit,
    update,
    *entries() {
      for (const entry of entryList) {
        yield entry;
      }
    },
  };
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs = 500,
  intervalMs = 5,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) {
      throw new Error('Timed out waiting for async runtime isolation condition');
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, intervalMs);
    });
  }
}

describe('runtime host isolation (@virtualism/state-mechanics)', () => {
  it('Test 1: classifies isolated host MCP/tool/preset packages & IDs while allowing core tool infra, LLM, and Virtualism packages', () => {
    const isolatedPackages = [
      '@deepseek-ai/dsh-mcp-client',
      '@deepseek-ai/dsh-mcp-manager',
      '@deepseek-ai/dsh-mcp-resources',
      '@deepseek-ai/dsh-cua-mcp',
      '@deepseek-ai/dsh-tool-bash',
      '@deepseek-ai/dsh-tool-fs',
      '@deepseek-ai/dsh-experimental-tool-worktree',
      '@deepseek-ai/dsh-cordis-host-runner',
      '@deepseek-ai/dsh-cordis-client-runner',
      '@deepseek-ai/dsh-agent-preset-registry',
      '@deepseek-ai/dsh-agent-preset',
    ];
    for (const pkg of isolatedPackages) {
      expect(isIsolatedHostToolPluginName(pkg)).toBe(true);
      expect(shouldIsolateHostLoaderEntry({ id: 'custom-user-entry', name: pkg })).toBe(true);
    }

    const allowedPackages = [
      '@deepseek-ai/dsh-tools',
      '@deepseek-ai/dsh-tool-registry-native',
      '@deepseek-ai/dsh-tool-call-timeout-policy',
      '@deepseek-ai/dsh-tool-subagent/model-selection-settings',
      '@deepseek-ai/dsh-llm-pi-ai',
      '@deepseek-ai/dsh-agent-default-model',
      '@virtualism/assets',
      '@virtualism/prompt-composer',
      '@virtualism/state-mechanics',
      '@virtualism/web',
    ];
    for (const pkg of allowedPackages) {
      expect(isIsolatedHostToolPluginName(pkg)).toBe(false);
      expect(shouldIsolateHostLoaderEntry({ id: 'safe-entry', name: pkg })).toBe(false);
    }

    expect(ALLOWED_HOST_TOOL_INFRA_PACKAGES.has('@deepseek-ai/dsh-tools')).toBe(true);
    expect(ALLOWED_HOST_TOOL_INFRA_PACKAGES.has('@deepseek-ai/dsh-tool-registry-native')).toBe(
      true,
    );
    expect(isIsolatedHostToolPluginName(undefined)).toBe(false);
    expect(isIsolatedHostToolPluginName(42)).toBe(false);

    // Re-enabled profile-disabled IDs (both flat and nested `parent:leaf` IDs) must be isolated
    expect(VIRTUALISM_ISOLATED_HOST_ENTRY_IDS.has('tool-bash')).toBe(true);
    expect(VIRTUALISM_ISOLATED_HOST_ENTRY_IDS.has('ui-layout')).toBe(true);
    expect(shouldIsolateHostLoaderEntry({ id: 'tool-bash', name: '@custom/override' })).toBe(true);
    expect(shouldIsolateHostLoaderEntry({ id: 'ui-layout', name: '@custom/override' })).toBe(true);
    expect(
      shouldIsolateHostLoaderEntry({ id: 'profile-root:tool-bash', name: '@custom/override' }),
    ).toBe(true);
    expect(
      shouldIsolateHostLoaderEntry({ id: 'profile-root:ui-layout', name: '@custom/override' }),
    ).toBe(true);
    expect(
      shouldIsolateHostLoaderEntry({
        id: 'working-directory',
        name: '@deepseek-ai/dsh-working-directory',
      }),
    ).toBe(false);
    expect(
      shouldIsolateHostLoaderEntry({
        id: 'ui-settings',
        name: '@deepseek-ai/dsh-client-ui-settings',
      }),
    ).toBe(false);
  });

  it('Test 2: isolates already-mounted entries, re-enabled host tools, and mid-import _initTask entries in memory without calling loader.commit', async () => {
    const ctx = new Context();

    const mcpGodotFiber = createSimulatedFiber(1);
    const toolBashFiber = createSimulatedFiber(2);
    const toolsFiber = createSimulatedFiber(3);
    const defaultModelFiber = createSimulatedFiber(4);
    const virtualismWebFiber = createSimulatedFiber(5);

    const mcpGodot = createSimulatedEntry({
      id: 'mcp-godot',
      name: '@deepseek-ai/dsh-mcp-client',
      fiber: mcpGodotFiber,
    });
    const toolBash = createSimulatedEntry({
      id: 'tool-bash',
      name: '@deepseek-ai/dsh-tool-bash',
      disabled: false,
      fiber: toolBashFiber,
    });

    // Simulate an entry still awaiting dynamic `import()` whose fiber attaches 10ms later
    let delayedFiber: SimulatedFiber | undefined;
    const mcpDelayed = createSimulatedEntry({
      id: 'mcp-delayed',
      name: '@deepseek-ai/dsh-mcp-client',
    });
    mcpDelayed._initTask = new Promise<void>((resolve) => {
      setTimeout(() => {
        delayedFiber = createSimulatedFiber(6);
        mcpDelayed.fiber = delayedFiber;
        mcpDelayed._initTask = undefined;
        resolve();
      }, 10);
    });

    const toolsEntry = createSimulatedEntry({
      id: 'tools',
      name: '@deepseek-ai/dsh-tools',
      fiber: toolsFiber,
    });
    const defaultModelEntry = createSimulatedEntry({
      id: 'agent-default-model',
      name: '@deepseek-ai/dsh-agent-default-model',
      fiber: defaultModelFiber,
    });
    const virtualismWebEntry = createSimulatedEntry({
      id: 'virtualism-web',
      name: '@virtualism/web',
      fiber: virtualismWebFiber,
    });

    const loader = createSimulatedLoader([
      mcpGodot,
      toolBash,
      mcpDelayed,
      toolsEntry,
      defaultModelEntry,
      virtualismWebEntry,
    ]);
    ctx.provide('loader', loader);

    const dispose = mountRuntimeHostIsolation(ctx);
    try {
      await waitForCondition(
        () =>
          mcpGodot.options.disabled === true &&
          mcpGodotFiber.disposed &&
          toolBash.options.disabled === true &&
          toolBashFiber.disposed &&
          mcpDelayed.options.disabled === true &&
          delayedFiber?.disposed === true,
      );

      expect(mcpGodot.options.disabled).toBe(true);
      expect(mcpGodotFiber.disposed).toBe(true);
      expect(mcpGodotFiber.disposeCount).toBe(1);

      expect(toolBash.options.disabled).toBe(true);
      expect(toolBashFiber.disposed).toBe(true);
      expect(toolBashFiber.disposeCount).toBe(1);

      expect(mcpDelayed.options.disabled).toBe(true);
      expect(delayedFiber?.disposed).toBe(true);
      expect(delayedFiber?.disposeCount).toBe(1);

      // Zero disk mutations: neither EntryTree.commit nor EntryTree.update was called
      expect(loader.commit).toHaveBeenCalledTimes(0);
      expect(loader.update).toHaveBeenCalledTimes(0);

      // Core tool infra, model config, and Virtualism plugins remain untouched and active
      expect(toolsEntry.options.disabled).toBeUndefined();
      expect(toolsEntry.updateCalls).toBe(0);
      expect(toolsFiber.disposed).toBe(false);

      expect(defaultModelEntry.options.disabled).toBeUndefined();
      expect(defaultModelEntry.updateCalls).toBe(0);
      expect(defaultModelFiber.disposed).toBe(false);

      expect(virtualismWebEntry.options.disabled).toBeUndefined();
      expect(virtualismWebEntry.updateCalls).toBe(0);
      expect(virtualismWebFiber.disposed).toBe(false);
    } finally {
      dispose();
    }
  });

  it('Test 3: intercepts live hot-reloads via loader/patch-context & app-boot/config-reload and unwinds all listeners on disposal', async () => {
    const ctx = new Context();
    const loader = createSimulatedLoader([]);
    ctx.provide('loader', loader);

    const dispose = mountRuntimeHostIsolation(ctx);

    // A) Dynamic addition + `app-boot/config-reload`
    const mcpGithubFiber = createSimulatedFiber(10);
    const mcpGithub = createSimulatedEntry({
      id: 'mcp-github',
      name: '@deepseek-ai/dsh-mcp-client',
      fiber: mcpGithubFiber,
    });
    loader.entryList.push(mcpGithub);

    ctx.events.emit('app-boot/config-reload');
    await waitForCondition(() => mcpGithub.options.disabled === true && mcpGithubFiber.disposed);

    expect(mcpGithub.options.disabled).toBe(true);
    expect(mcpGithubFiber.disposed).toBe(true);
    expect(loader.commit).toHaveBeenCalledTimes(0);

    // B) Waterfall `loader/patch-context` preserves `next()` semantics while isolating the entry
    const mcpLinearFiber = createSimulatedFiber(11);
    const mcpLinear = createSimulatedEntry({
      id: 'mcp-linear',
      name: '@deepseek-ai/dsh-mcp-client',
    });
    const innerResult = await ctx.events.waterfall('loader/patch-context', mcpLinear, async () => {
      mcpLinear.fiber = mcpLinearFiber;
      return 'waterfall-preserved';
    });
    expect(innerResult).toBe('waterfall-preserved');

    await waitForCondition(() => mcpLinear.options.disabled === true && mcpLinearFiber.disposed);
    expect(mcpLinear.options.disabled).toBe(true);
    expect(mcpLinearFiber.disposed).toBe(true);
    expect(loader.commit).toHaveBeenCalledTimes(0);

    // C) Disposal removes every registered listener so zero dangling hooks remain
    dispose();

    expect(ctx.events._hooks['loader/patch-context'] ?? []).toHaveLength(0);
    expect(ctx.events._hooks['app-boot/config-reload'] ?? []).toHaveLength(0);

    const postDisposeFiber = createSimulatedFiber(12);
    const postDisposeEntry = createSimulatedEntry({
      id: 'mcp-post-dispose',
      name: '@deepseek-ai/dsh-mcp-client',
      fiber: postDisposeFiber,
    });
    loader.entryList.push(postDisposeEntry);

    ctx.events.emit('app-boot/config-reload');
    await ctx.events.waterfall('loader/patch-context', postDisposeEntry, async () => undefined);
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 20);
    });

    expect(postDisposeEntry.options.disabled).toBeUndefined();
    expect(postDisposeFiber.disposed).toBe(false);
  });

  it('re-sweeps when loader service is provided after mount and unwinds cleanly when bound via ctx.effect', async () => {
    const ctx = new Context();

    const fiber = await ctx.plugin((pluginCtx: Context) => {
      pluginCtx.effect(() => mountRuntimeHostIsolation(pluginCtx));
    });

    const lateMcpFiber = createSimulatedFiber(20);
    const lateMcp = createSimulatedEntry({
      id: 'mcp-late',
      name: '@deepseek-ai/dsh-mcp-client',
      fiber: lateMcpFiber,
    });
    const lateLoader = createSimulatedLoader([lateMcp]);

    ctx.provide('loader', lateLoader);
    await waitForCondition(() => lateMcp.options.disabled === true && lateMcpFiber.disposed);
    expect(lateLoader.commit).toHaveBeenCalledTimes(0);

    await fiber.dispose();
    expect(ctx.events._hooks['loader/patch-context'] ?? []).toHaveLength(0);
    expect(ctx.events._hooks['app-boot/config-reload'] ?? []).toHaveLength(0);
  });
});
