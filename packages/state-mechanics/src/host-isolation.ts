import type { Context } from '@deepseek-ai/cordis';

/**
 * Core DSH tool-infrastructure packages required for Virtualism's own
 * `commit_turn_effects`, `resolve_mechanic`, and Studio tools to execute.
 */
export const ALLOWED_HOST_TOOL_INFRA_PACKAGES: ReadonlySet<string> = new Set([
  '@deepseek-ai/dsh-tools',
  '@deepseek-ai/dsh-tool-registry-native',
  '@deepseek-ai/dsh-tool-call-timeout-policy',
  '@deepseek-ai/dsh-tool-subagent/model-selection-settings',
]);

/**
 * Canonical set of host coding-preset, host-shell/fs/MCP, and default DSH
 * coding-UI entry IDs disabled by `profiles/virtualism/cordis.patch.yml`.
 *
 * Enforced in-memory by {@link mountRuntimeHostIsolation} so booting via pure
 * `dsh virtualism` cannot have global `$DSH_HOME/cordis.patch.yml` entries
 * re-enable host coding tools or mount default DSH IDE chrome.
 */
export const VIRTUALISM_ISOLATED_HOST_ENTRY_IDS: ReadonlySet<string> = new Set([
  'session-persistence-jsonl',
  'compaction-basic',
  'agent-preset-registry',
  'preset-standard',
  'preset-ptc',
  'preset-minimal',
  'preset-cordis',
  'tool-fs',
  'tool-fs-search',
  'tool-bash',
  'tool-pwsh',
  'tool-jobs',
  'tool-skill',
  'skill-filesystem',
  'skill-office',
  'office-kit',
  'tool-todo',
  'tool-goal',
  'command-goal',
  'plan-mode',
  'agent-instructions',
  'harness-dev-context',
  'tool-workflow',
  'workflow-ptc',
  'tool-web',
  'tool-subagent',
  'tool-subagent-fork',
  'tool-subagent-control',
  'tool-agent-team',
  'tool-session-control',
  'tool-plugin-manager',
  'cordis-host-runner',
  'cordis-client-runner',
  'terminal-controller',
  'workspace-files',
  'workspace-changes',
  'workspace-dependencies',
  'deliverable-file-references',
  'open-in-app',
  'mcp-account',
  'mcp-manager',
  'mcp-resources',
  'session-log-download',
  'message-quotes',
  'directory-picker',
  'ui-layout',
  'ui-context-menu',
  'remote-connection',
  'ui-sidebar',
  'ui-sidebar-right',
  'ui-sidebar-documentpreview',
  'ui-sidebar-browser',
  'ui-sidebar-terminal',
  'ui-sidebar-files',
  'ui-chat',
  'ui-conversation',
  'ui-workspace',
  'ui-settings-general',
  'ui-settings-models',
  'ui-settings-account',
  'ui-settings-agent-loop',
  'ui-settings-session-log',
  'ui-settings-shell',
  'ui-settings-subagent',
  'ui-settings-web-search',
  'ui-plugin-manager',
  'ui-connector-account',
  'ui-account-notifications',
  'ui-brand-official',
  'ui-cordis',
  'ui-deliverables',
  'ui-directory-picker-browse',
  'ui-directory-picker-native',
  'ui-file-actions',
  'ui-file-drag',
  'ui-open-in-app',
  'ui-workflow-run',
  'ui-input-trigger',
  'ui-commands',
  'ui-skill',
  'ui-agent-team',
  'ui-subagent',
  'ui-reference',
  'ui-secret-mask',
  'ui-jobs',
  'ui-schedule',
  'ui-session-panel',
  'ui-goal',
  'ui-message-feedback',
  'ui-model-selection',
  'ui-permission',
  'ui-agent-preset',
  'entry-customization',
  'ui-plan',
  'ui-user-questions',
  'ui-trajectory',
  'ui-approval',
  'ui-attachment',
  'ui-tool',
  'ui-shortcuts',
  'client-ui-action-cards',
  'client-ui-creation-recommendations',
  'client-ui-plugin-recommendations',
]);

/** Cordis `FiberState.DISPOSED` numeric value in `@deepseek-ai/cordis`. */
const CORDIS_FIBER_DISPOSED_STATE = 4;

/** Structural view of a Cordis plugin fiber attached to a loader entry. */
export interface LoaderFiberLike {
  readonly uid?: unknown;
  readonly state?: unknown;
  dispose(): Promise<void> | void;
}

/** Structural view of a Cordis loader entry's options object. */
export interface LoaderEntryOptionsLike {
  readonly id?: unknown;
  readonly name?: unknown;
  readonly disabled?: unknown;
  readonly group?: unknown;
}

/**
 * Structural view of a `@deepseek-ai/cordis-plugin-loader` `Entry` node.
 *
 * Calling `entry.update({ disabled: true })` directly on an `Entry` merges
 * `{ disabled: true }` in memory and disposes `entry.fiber` without invoking
 * `EntryTree.commit()`, leaving `$DSH_HOME/cordis.patch.yml` untouched on disk.
 */
export interface LoaderEntryLike {
  readonly id?: unknown;
  readonly options: LoaderEntryOptionsLike;
  readonly disabled?: unknown;
  readonly fiber?: LoaderFiberLike | undefined;
  readonly _initTask?: unknown;
  update(options: Readonly<{ readonly disabled: true }>): Promise<void> | void;
}

/** Structural view of a `@deepseek-ai/cordis-plugin-loader` `EntryTree` / `Loader`. */
export interface LoaderLike {
  entries(): Iterable<unknown>;
}

/**
 * Returns true when a Cordis plugin specifier represents a host MCP bridge,
 * coding-assistant tool, preset bundle, or Cordis script runner that must
 * never mount inside Virtualism's narrative runtime.
 */
export function isIsolatedHostToolPluginName(packageName: unknown): boolean {
  if (typeof packageName !== 'string' || ALLOWED_HOST_TOOL_INFRA_PACKAGES.has(packageName)) {
    return false;
  }
  return (
    packageName.startsWith('@deepseek-ai/dsh-mcp-') ||
    packageName === '@deepseek-ai/dsh-cua-mcp' ||
    packageName.startsWith('@deepseek-ai/dsh-tool-') ||
    packageName.startsWith('@deepseek-ai/dsh-experimental-tool-') ||
    packageName === '@deepseek-ai/dsh-cordis-host-runner' ||
    packageName === '@deepseek-ai/dsh-cordis-client-runner' ||
    packageName === '@deepseek-ai/dsh-agent-preset-registry' ||
    packageName === '@deepseek-ai/dsh-agent-preset'
  );
}

/**
 * Returns true when a Cordis loader entry should be isolated and disabled in
 * memory by Virtualism, matching either an isolated plugin package specifier
 * or a full/leaf entry ID in {@link VIRTUALISM_ISOLATED_HOST_ENTRY_IDS}.
 */
export function shouldIsolateHostLoaderEntry(
  options: Readonly<{ readonly id?: unknown; readonly name?: unknown }>,
): boolean {
  if (isIsolatedHostToolPluginName(options.name)) {
    return true;
  }
  if (typeof options.id !== 'string' || options.id.length === 0) {
    return false;
  }
  if (VIRTUALISM_ISOLATED_HOST_ENTRY_IDS.has(options.id)) {
    return true;
  }
  const sepIndex = options.id.lastIndexOf(':');
  if (sepIndex >= 0) {
    const leafId = options.id.slice(sepIndex + 1);
    if (VIRTUALISM_ISOLATED_HOST_ENTRY_IDS.has(leafId)) {
      return true;
    }
  }
  return false;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    typeof Reflect.get(value, 'then') === 'function'
  );
}

function isLoaderEntryLike(value: unknown): value is LoaderEntryLike {
  if (!isRecord(value)) {
    return false;
  }
  const options = Reflect.get(value, 'options');
  const update = Reflect.get(value, 'update');
  return isRecord(options) && typeof update === 'function';
}

function isLoaderLike(value: unknown): value is LoaderLike {
  if (!isRecord(value)) {
    return false;
  }
  return typeof Reflect.get(value, 'entries') === 'function';
}

function isEntryDisabled(entry: LoaderEntryLike): boolean {
  try {
    if (entry.disabled === true) {
      return true;
    }
  } catch {
    // Throwing `!!js` disabled expressions in Cordis loader count as disabled.
    return true;
  }
  return entry.options.disabled === true;
}

function hasLiveFiber(entry: LoaderEntryLike, disposedFibers: WeakSet<object>): boolean {
  const fiber = entry.fiber;
  if (typeof fiber !== 'object' || fiber === null) {
    return false;
  }
  if (disposedFibers.has(fiber)) {
    return false;
  }
  if (Reflect.get(fiber, 'uid') === null) {
    return false;
  }
  if (Reflect.get(fiber, 'state') === CORDIS_FIBER_DISPOSED_STATE) {
    return false;
  }
  return true;
}

function resolveLoader(ctx: Context): LoaderLike | undefined {
  const activeLoader: unknown = ctx.get('loader');
  if (isLoaderLike(activeLoader)) {
    return activeLoader;
  }
  const pendingLoader: unknown = ctx.get('loader', false);
  return isLoaderLike(pendingLoader) ? pendingLoader : undefined;
}

export interface IsolateEntryOptions {
  readonly disposedFibers?: WeakSet<object>;
  readonly isDisposed?: () => boolean;
  readonly onInitTaskError?: (error: unknown) => void;
}

async function disableEntryInMemory(
  entry: LoaderEntryLike,
  disposedFibers: WeakSet<object>,
): Promise<void> {
  const fiber = entry.fiber;
  const trackFiber = typeof fiber === 'object' && fiber !== null;
  if (trackFiber) {
    disposedFibers.add(fiber);
  }
  try {
    await entry.update({ disabled: true });
  } catch (error) {
    if (trackFiber) {
      disposedFibers.delete(fiber);
    }
    throw error;
  }
}

/**
 * Isolates a single Cordis loader `Entry` strictly in memory without invoking
 * `EntryTree.commit()`.
 *
 * Handles the async mid-import race where `entry._initTask` is still awaiting
 * `import(entry.options.name)` when isolation runs: after setting
 * `{ disabled: true }`, awaits `_initTask` and re-disables if `_initTask`
 * attached a live `entry.fiber` upon settling.
 */
export async function isolateLoaderEntryInMemory(
  entry: LoaderEntryLike,
  options?: Readonly<IsolateEntryOptions>,
): Promise<boolean> {
  if (entry.options.group === true) {
    return false;
  }
  const candidateId = entry.options.id ?? entry.id;
  if (!shouldIsolateHostLoaderEntry({ id: candidateId, name: entry.options.name })) {
    return false;
  }

  const disposedFibers = options?.disposedFibers ?? new WeakSet<object>();
  let isolated = false;

  if (!isEntryDisabled(entry) || hasLiveFiber(entry, disposedFibers)) {
    await disableEntryInMemory(entry, disposedFibers);
    isolated = true;
  }

  const initTask: unknown = Reflect.get(entry, '_initTask');
  if (isThenable(initTask)) {
    try {
      await initTask;
    } catch (error) {
      options?.onInitTaskError?.(error);
    }
    if (options?.isDisposed?.() === true) {
      return isolated;
    }
    if (!isEntryDisabled(entry) || hasLiveFiber(entry, disposedFibers)) {
      await disableEntryInMemory(entry, disposedFibers);
      isolated = true;
    }
  }

  return isolated;
}

/**
 * Mounts in-memory Cordis loader isolation for Virtualism so booting via pure
 * `dsh virtualism` (or hot-reloading `$DSH_HOME/cordis.patch.yml`) immediately
 * disables global host MCP servers, coding tools, and default DSH coding-UI
 * rows without ever mutating `$DSH_HOME/cordis.patch.yml` on disk.
 *
 * Register via `ctx.effect(() => mountRuntimeHostIsolation(ctx))` so all event
 * listeners unwind cleanly on fiber disposal.
 */
export function mountRuntimeHostIsolation(ctx: Context): () => void {
  let disposed = false;
  const logger = ctx.logger('virtualism:host-isolation');
  const disposedFibers = new WeakSet<object>();

  const isolateEntry = async (entry: LoaderEntryLike): Promise<void> => {
    if (disposed) {
      return;
    }
    try {
      await isolateLoaderEntryInMemory(entry, {
        disposedFibers,
        isDisposed: () => disposed,
        onInitTaskError: (error) => {
          logger.debug('Isolated loader entry init task settled with error: %s', String(error));
        },
      });
    } catch (error) {
      logger.warn('Failed to isolate host loader entry: %s', String(error));
    }
  };

  const sweepLoader = async (loader: LoaderLike): Promise<void> => {
    if (disposed) {
      return;
    }
    try {
      const entries: LoaderEntryLike[] = [];
      for (const candidate of loader.entries()) {
        if (isLoaderEntryLike(candidate)) {
          entries.push(candidate);
        }
      }
      await Promise.allSettled(entries.map((entry) => isolateEntry(entry)));
    } catch (error) {
      logger.warn('Failed to sweep Cordis loader entries for host isolation: %s', String(error));
    }
  };

  const sweepActiveLoader = (): void => {
    if (disposed) {
      return;
    }
    const loader = resolveLoader(ctx);
    if (loader !== undefined) {
      void sweepLoader(loader);
    }
  };

  // 1. Immediate sweep on mount
  sweepActiveLoader();

  // 2. Re-sweep if `loader` becomes available later in the Cordis service graph
  const disposeServiceListener = ctx.on(
    'internal/service',
    (serviceName, serviceValue: unknown) => {
      if (disposed || serviceName !== 'loader') {
        return;
      }
      if (isLoaderLike(serviceValue)) {
        void sweepLoader(serviceValue);
        return;
      }
      sweepActiveLoader();
    },
  );

  // 3. Intercept newly initialized / updated entries on Cordis's `loader/patch-context` waterfall
  const disposePatchContextListener: unknown = ctx.events.on(
    'loader/patch-context',
    (entry: unknown, next: () => unknown) => {
      const result = next();
      if (!disposed && isLoaderEntryLike(entry)) {
        const candidateId = entry.options.id ?? entry.id;
        if (shouldIsolateHostLoaderEntry({ id: candidateId, name: entry.options.name })) {
          const scheduleIsolation = (): void => {
            queueMicrotask(() => {
              if (!disposed) {
                void isolateEntry(entry);
              }
            });
          };
          if (isThenable(result)) {
            void Promise.resolve(result).then(scheduleIsolation, scheduleIsolation);
          } else {
            scheduleIsolation();
          }
        }
      }
      return result;
    },
    { global: true },
  );

  // 4. Re-sweep whenever `dsh-app-boot` hot-reloads `$DSH_HOME/cordis.patch.yml`
  const disposeConfigReloadListener: unknown = ctx.events.on(
    'app-boot/config-reload',
    () => {
      sweepActiveLoader();
    },
    { global: true },
  );

  return () => {
    if (disposed) {
      return;
    }
    disposed = true;
    disposeServiceListener();
    if (typeof disposePatchContextListener === 'function') {
      disposePatchContextListener();
    }
    if (typeof disposeConfigReloadListener === 'function') {
      disposeConfigReloadListener();
    }
  };
}
