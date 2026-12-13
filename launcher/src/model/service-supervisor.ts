import { signal } from 'nsh';
import {
  type LauncherHostAdapter,
  type ProcessExitEvent,
  type ProcessHandle,
  prepareDirectNodeInvocation,
} from './host-adapter';
import {
  buildChildNetworkEnv,
  type NetworkProber,
  type NetworkProbeState,
  resolveEffectiveNpmRegistryUrl,
} from './network-probe';
import { type NodeRuntimeManager, type ProvisionPhase, resolveNpmCommand } from './node-runtime';
import { type LauncherSettings, parsePublicUrl } from './settings';

export const MAX_LOG_LINES = 300;
/** Upper bound a service start waits for a first network probe before falling back to defaults. */
export const START_PROBE_TIMEOUT_MS = 2500;
const DEPS_INSTALL_TIMEOUT_MS = 10 * 60 * 1000;
const WRITE_PROBE_FILENAME = '.vt-write-probe';

export type LogStream = 'stdout' | 'stderr' | 'system';

export interface LogEntry {
  readonly id: number;
  readonly timestamp: string;
  readonly stream: LogStream;
  readonly text: string;
}

export type ServiceState =
  | { readonly kind: 'idle' }
  | {
      readonly kind: 'provisioning-node';
      readonly phase: ProvisionPhase;
      readonly detail: string;
    }
  | {
      readonly kind: 'bootstrapping-deps';
      readonly registryUrl: string;
    }
  | { readonly kind: 'starting'; readonly pid: number; readonly scriptPath: string }
  | {
      readonly kind: 'running';
      readonly pid: number;
      readonly entryUrl: string;
      readonly scriptPath: string;
    }
  | { readonly kind: 'stopping'; readonly pid: number }
  | { readonly kind: 'error'; readonly code: string; readonly message: string };

// Strip ANSI SGR color sequences commonly emitted by CLI loggers.
const ANSI_ESCAPE_RE = new RegExp(`${String.fromCharCode(0x1b)}\\[[0-9;]*[A-Za-z]`, 'g');
const URL_TOKEN_RE = /(https?:\/\/[^\s"'<>`]+)/gi;
const ANNOUNCEMENT_LABEL_RE =
  /^\s*(?:local|network|public|tunnel|web\s*app|webapp|server|url|entry|open|ready|listening|serving|label)\b[^:]*:\s*/i;
const ANNOUNCEMENT_CONTEXT_RE =
  /\b(?:webapp|listening|ready|serving|running|started|open|workspace|local|public|tunnel)\b/i;

function isWildcardBindHost(hostname: string): boolean {
  const lowered = hostname.toLowerCase();
  return lowered === '0.0.0.0' || lowered === '::' || lowered === '[::]';
}

function normalizeDisplayHost(fallbackHost: string): string {
  const trimmed = fallbackHost.trim();
  if (trimmed.length === 0 || isWildcardBindHost(trimmed)) {
    return '127.0.0.1';
  }
  return trimmed;
}

function trimUrlTrailingPunctuation(rawUrl: string): string {
  let cleaned = rawUrl;
  while (cleaned.length > 0 && /[),.;\]}>]$/.test(cleaned)) {
    cleaned = cleaned.slice(0, -1);
  }
  return cleaned;
}

function isLoopbackHost(hostname: string): boolean {
  const lowered = hostname.toLowerCase();
  return (
    lowered === '127.0.0.1' || lowered === 'localhost' || lowered === '::1' || lowered === '[::1]'
  );
}

/**
 * Parses a line of DSH WebApp stdout/stderr to extract an announced workspace entry URL.
 * Accepts direct URLs (`http://127.0.0.1:3180/?token=...`), labeled announcements
 * (`label: https://...`, `WebApp listening at http://...`), and rewrites wildcard bind hosts
 * (`0.0.0.0` / `[::]`) to a reachable loopback/fallback host. Returns `null` for unrelated lines.
 */
export function extractAnnouncedEntryUrl(
  line: string,
  fallbackHost: string,
  fallbackPort: number,
): string | null {
  const plain = line.replace(ANSI_ESCAPE_RE, '').trim();
  if (plain.length === 0) {
    return null;
  }
  // Ignore error trace lines unless they explicitly carry an auth token.
  const looksLikeError = /^(?:error|warn|warning|typeerror|referenceerror|at\s+)/i.test(plain);

  const hasLabelPrefix = ANNOUNCEMENT_LABEL_RE.test(plain);
  const hasAnnouncementContext = hasLabelPrefix || ANNOUNCEMENT_CONTEXT_RE.test(plain);
  const normalizedFallbackHost = normalizeDisplayHost(fallbackHost);

  const matches = [...plain.matchAll(URL_TOKEN_RE)];
  for (const match of matches) {
    const rawCandidate = match[1];
    if (rawCandidate === undefined) {
      continue;
    }
    const candidate = trimUrlTrailingPunctuation(rawCandidate);
    const parsed = URL.parse(candidate);
    if (parsed === null || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) {
      continue;
    }

    const hasTokenParam = parsed.searchParams.has('token');
    if (looksLikeError && !hasTokenParam) {
      continue;
    }

    const parsedPort =
      parsed.port.length > 0
        ? Number.parseInt(parsed.port, 10)
        : parsed.protocol === 'https:'
          ? 443
          : 80;
    const matchesExpectedPort = parsedPort === fallbackPort;
    const matchesLocalHost =
      isLoopbackHost(parsed.hostname) ||
      isWildcardBindHost(parsed.hostname) ||
      parsed.hostname.toLowerCase() === normalizedFallbackHost.toLowerCase();
    const isBareUrlLine = plain === candidate;

    const qualifies =
      hasTokenParam ||
      (matchesLocalHost && matchesExpectedPort) ||
      hasLabelPrefix ||
      (isBareUrlLine && (matchesLocalHost || parsed.protocol === 'https:')) ||
      (hasAnnouncementContext && (matchesLocalHost || matchesExpectedPort));

    if (!qualifies) {
      continue;
    }

    if (isWildcardBindHost(parsed.hostname)) {
      parsed.hostname = normalizedFallbackHost;
    }
    return parsed.href;
  }

  return null;
}

export function buildLaunchArgs(
  scriptPath: string,
  settings: Readonly<LauncherSettings>,
): readonly string[] {
  const args: string[] = [
    scriptPath,
    '--host',
    settings.host,
    '--port',
    String(settings.port),
    '--no-open',
  ];

  const publicParsed = parsePublicUrl(settings.publicUrl);
  if (publicParsed !== null) {
    args.push('--public-url', publicParsed.href, '--trusted-host', publicParsed.hostname);
  }
  return args;
}

export async function resolveLaunchScript(
  hostAdapter: LauncherHostAdapter,
  appRootDir: string,
): Promise<string | null> {
  const trimmedRoot = appRootDir.trim();
  if (trimmedRoot.length === 0) {
    return null;
  }
  const candidates = [
    hostAdapter.pathJoin(trimmedRoot, 'packages', 'bundle', 'bin', 'virtualism.mjs'),
    hostAdapter.pathJoin(trimmedRoot, 'scripts', 'start-web.mjs'),
  ];
  for (const candidate of candidates) {
    if (await hostAdapter.fileExists(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Checks whether runtime dependencies are already installed in `appRootDir`, supporting both
 * hoisted `npm install` (`node_modules/@deepseek-ai/dsh`) and isolated `pnpm` monorepo layouts
 * (`packages/bundle/node_modules/@deepseek-ai/dsh`).
 */
export async function hasInstalledAppDependencies(
  hostAdapter: LauncherHostAdapter,
  appRootDir: string,
): Promise<boolean> {
  const trimmedRoot = appRootDir.trim();
  if (trimmedRoot.length === 0) {
    return false;
  }
  const hoistedSentinel = hostAdapter.pathJoin(
    trimmedRoot,
    'node_modules',
    '@deepseek-ai',
    'dsh',
    'package.json',
  );
  if (await hostAdapter.fileExists(hoistedSentinel)) {
    return true;
  }
  const pnpmSentinel = hostAdapter.pathJoin(
    trimmedRoot,
    'packages',
    'bundle',
    'node_modules',
    '@deepseek-ai',
    'dsh',
    'package.json',
  );
  return await hostAdapter.fileExists(pnpmSentinel);
}

async function isDirectoryWritable(
  hostAdapter: LauncherHostAdapter,
  dirPath: string,
): Promise<boolean> {
  const probePath = hostAdapter.pathJoin(dirPath, WRITE_PROBE_FILENAME);
  try {
    await hostAdapter.writeTextFile(probePath, '');
  } catch (error) {
    console.debug(`Directory ${dirPath} is not writable`, error);
    return false;
  }
  try {
    await hostAdapter.unlink(probePath);
  } catch (cleanupError) {
    console.debug(`Could not remove write probe ${probePath}`, cleanupError);
  }
  return true;
}

async function mirrorAppSkeleton(
  hostAdapter: LauncherHostAdapter,
  sourceDir: string,
  targetDir: string,
  isCancelled: () => boolean,
): Promise<void> {
  if (isCancelled()) {
    return;
  }
  await hostAdapter.mkdir(targetDir);
  const entries = await hostAdapter.readdir(sourceDir);
  for (const name of entries) {
    if (isCancelled()) {
      return;
    }
    if (name === 'node_modules' || name === WRITE_PROBE_FILENAME) {
      continue;
    }
    const srcPath = hostAdapter.pathJoin(sourceDir, name);
    const dstPath = hostAdapter.pathJoin(targetDir, name);
    if (await hostAdapter.isDirectory(srcPath)) {
      await mirrorAppSkeleton(hostAdapter, srcPath, dstPath, isCancelled);
    } else {
      const bytes = await hostAdapter.readBytesFile(srcPath);
      if (isCancelled()) {
        return;
      }
      await hostAdapter.writeBytesFile(dstPath, bytes);
    }
  }
}

function formatTimeStamp(): string {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

async function cleanupLaunchSpecFile(
  hostAdapter: Pick<LauncherHostAdapter, 'unlink'>,
  specPath: string | undefined,
): Promise<void> {
  if (specPath === undefined) {
    return;
  }
  try {
    await hostAdapter.unlink(specPath);
  } catch (cleanupError) {
    console.debug(`Could not remove launch spec ${specPath}`, cleanupError);
  }
}

export interface ServiceSupervisor {
  readonly state: () => ServiceState;
  readonly logs: () => readonly LogEntry[];
  readonly lastScriptPath: () => string | null;
  appendLog(stream: LogStream, text: string): void;
  clearLogs(): void;
  formatLogsForClipboard(): string;
  start(settings: Readonly<LauncherSettings>): Promise<void>;
  stop(): void;
  dispose(): void;
}

export function createServiceSupervisor(
  hostAdapter: LauncherHostAdapter,
  runtimeManager: NodeRuntimeManager,
  networkProber: NetworkProber,
): ServiceSupervisor {
  const serviceState = signal<ServiceState>({ kind: 'idle' });
  const logEntries = signal<readonly LogEntry[]>([]);
  const lastScript = signal<string | null>(null);

  let nextLogId = 1;
  let runGeneration = 0;
  let activeChild: ProcessHandle | null = null;

  function appendLog(stream: LogStream, text: string): void {
    const trimmed = text.replace(/\r?\n$/, '');
    if (trimmed.length === 0) {
      return;
    }
    const entry: LogEntry = {
      id: nextLogId,
      timestamp: formatTimeStamp(),
      stream,
      text: trimmed,
    };
    nextLogId += 1;
    logEntries.update((previous) => {
      const next = [...previous, entry];
      return next.length > MAX_LOG_LINES ? next.slice(next.length - MAX_LOG_LINES) : next;
    });
  }

  function clearLogs(): void {
    logEntries.set([]);
  }

  function formatLogsForClipboard(): string {
    return logEntries()
      .map((entry) => `[${entry.timestamp}] [${entry.stream}] ${entry.text}`)
      .join('\n');
  }

  /** Waits (bounded) for a measured probe only when an `auto` preference actually needs one. */
  async function probeStateFor(needsMeasurement: boolean): Promise<NetworkProbeState> {
    if (!needsMeasurement) {
      return networkProber.state();
    }
    return await networkProber.ensureReady(START_PROBE_TIMEOUT_MS);
  }

  async function start(settings: Readonly<LauncherSettings>): Promise<void> {
    const current = serviceState();
    if (
      current.kind === 'provisioning-node' ||
      current.kind === 'bootstrapping-deps' ||
      current.kind === 'starting' ||
      current.kind === 'running' ||
      current.kind === 'stopping'
    ) {
      return;
    }

    runGeneration += 1;
    const generation = runGeneration;

    const appRoot = settings.appRootDir.trim();
    if (appRoot.length === 0) {
      const message = 'Application directory is not configured.';
      appendLog('system', message);
      serviceState.set({ kind: 'error', code: 'APP_ROOT_MISSING', message });
      return;
    }

    const scriptPath = await resolveLaunchScript(hostAdapter, appRoot);
    if (generation !== runGeneration) {
      return;
    }
    if (scriptPath === null) {
      const message = `No Virtualism launch script found under ${appRoot}`;
      appendLog('system', message);
      serviceState.set({ kind: 'error', code: 'ENTRY_SCRIPT_NOT_FOUND', message });
      return;
    }
    lastScript.set(scriptPath);

    let runtime = await runtimeManager.probe(settings.nodeMode, { appRootDir: appRoot });
    if (generation !== runGeneration) {
      return;
    }

    if (runtime.kind !== 'ready') {
      serviceState.set({
        kind: 'provisioning-node',
        phase: 'fetching-metadata',
        detail: 'Node.js 24',
      });
      const mirrorProbeState = await probeStateFor(settings.nodeMirror === 'auto');
      if (generation !== runGeneration) {
        return;
      }
      runtime = await runtimeManager.installManagedNode24({
        appRootDir: appRoot,
        nodeMirror: settings.nodeMirror,
        proxyMode: settings.proxyMode,
        proxyUrl: settings.proxyUrl,
        probeState: mirrorProbeState,
        onLog: (line) => {
          appendLog('system', line);
          const currentRuntime = runtimeManager.state();
          if (generation === runGeneration && currentRuntime.kind === 'installing') {
            serviceState.set({
              kind: 'provisioning-node',
              phase: currentRuntime.phase,
              detail: currentRuntime.version ?? 'Node.js 24',
            });
          }
        },
      });
      if (generation !== runGeneration) {
        return;
      }
      if (runtime.kind !== 'ready') {
        const message =
          runtime.kind === 'error'
            ? runtime.message
            : 'Compatible Node.js 24 runtime could not be provisioned.';
        const code = runtime.kind === 'error' ? runtime.code : 'NODE_UNAVAILABLE';
        serviceState.set({ kind: 'error', code, message });
        return;
      }
    }

    const registryProbeState = await probeStateFor(settings.npmRegistry === 'auto');
    if (generation !== runGeneration) {
      return;
    }
    const networkEnv = buildChildNetworkEnv(settings, registryProbeState, hostAdapter);
    appendLog(
      'system',
      `Network: proxy mode ${settings.proxyMode}, NODE_USE_ENV_PROXY=${networkEnv.env['NODE_USE_ENV_PROXY'] ?? 'unset'}, NPM_CONFIG_REGISTRY=${networkEnv.env['NPM_CONFIG_REGISTRY'] ?? 'unset'}`,
    );

    let effectiveAppRoot = appRoot;
    let effectiveScriptPath = scriptPath;
    const hasDepsInAppRoot = await hasInstalledAppDependencies(hostAdapter, appRoot);
    if (generation !== runGeneration) {
      return;
    }

    if (!hasDepsInAppRoot) {
      const effectiveRegistryUrl =
        networkEnv.env['NPM_CONFIG_REGISTRY'] ??
        resolveEffectiveNpmRegistryUrl(settings.npmRegistry, registryProbeState);

      const writable = await isDirectoryWritable(hostAdapter, appRoot);
      if (generation !== runGeneration) {
        return;
      }

      if (!writable) {
        const dataDir = hostAdapter.dataDir();
        if (dataDir === null) {
          const message = `Application directory ${appRoot} is read-only and no writable data directory is available.`;
          appendLog('stderr', message);
          serviceState.set({ kind: 'error', code: 'APP_ROOT_READONLY', message });
          return;
        }
        effectiveAppRoot = hostAdapter.pathJoin(dataDir, 'app-runtime');
        const existingMirroredScript = await resolveLaunchScript(hostAdapter, effectiveAppRoot);
        const alreadyMirroredWithDeps =
          existingMirroredScript !== null &&
          (await hasInstalledAppDependencies(hostAdapter, effectiveAppRoot));
        if (generation !== runGeneration) {
          return;
        }
        if (alreadyMirroredWithDeps) {
          appendLog('system', `Using existing writable runtime mirror at ${effectiveAppRoot}`);
        } else {
          serviceState.set({ kind: 'bootstrapping-deps', registryUrl: effectiveRegistryUrl });
          appendLog(
            'system',
            `Application directory ${appRoot} is read-only; mirroring runtime skeleton to ${effectiveAppRoot}`,
          );
          try {
            await mirrorAppSkeleton(
              hostAdapter,
              appRoot,
              effectiveAppRoot,
              () => generation !== runGeneration,
            );
          } catch (error) {
            if (generation !== runGeneration) {
              return;
            }
            const message = error instanceof Error ? error.message : String(error);
            appendLog('stderr', `Failed to mirror runtime skeleton: ${message}`);
            serviceState.set({ kind: 'error', code: 'APP_MIRROR_FAILED', message });
            return;
          }
          if (generation !== runGeneration) {
            return;
          }
        }
      }

      const resolvedEffectiveScript = await resolveLaunchScript(hostAdapter, effectiveAppRoot);
      if (generation !== runGeneration) {
        return;
      }
      if (resolvedEffectiveScript === null) {
        const message = `No Virtualism launch script found under ${effectiveAppRoot}`;
        appendLog('stderr', message);
        serviceState.set({ kind: 'error', code: 'ENTRY_SCRIPT_NOT_FOUND', message });
        return;
      }
      effectiveScriptPath = resolvedEffectiveScript;
      lastScript.set(effectiveScriptPath);

      const hasDepsInEffectiveRoot = await hasInstalledAppDependencies(
        hostAdapter,
        effectiveAppRoot,
      );
      if (generation !== runGeneration) {
        return;
      }

      if (!hasDepsInEffectiveRoot) {
        serviceState.set({ kind: 'bootstrapping-deps', registryUrl: effectiveRegistryUrl });
        const npmSpec = await resolveNpmCommand(hostAdapter, runtime.binaryPath);
        if (generation !== runGeneration) {
          return;
        }

        // Do NOT pass `--legacy-peer-deps`: npm v11 skips required peerDependencies (such as
        // `@deepseek-ai/dsh-scope`) when that flag is set.
        const npmArgs: readonly string[] = [
          ...npmSpec.prefixArgs,
          'install',
          '--omit=dev',
          '--ignore-scripts',
          '--no-audit',
          '--no-fund',
          '--registry',
          effectiveRegistryUrl,
        ];
        appendLog(
          'system',
          `Installing runtime dependencies (${effectiveRegistryUrl}): ${npmSpec.command} ${npmArgs.join(' ')}`,
        );

        let npmChild: ProcessHandle;
        let npmSpecPath: string | undefined;
        try {
          const preparedNpm = await prepareDirectNodeInvocation(
            hostAdapter,
            npmSpec.command,
            npmArgs,
            {
              cwd: effectiveAppRoot,
              env: networkEnv.env,
              unsetEnv: networkEnv.unsetEnv,
              timeoutMs: DEPS_INSTALL_TIMEOUT_MS,
            },
          );
          npmSpecPath = preparedNpm.specPath;
          if (generation !== runGeneration) {
            await cleanupLaunchSpecFile(hostAdapter, npmSpecPath);
            return;
          }
          npmChild = hostAdapter.spawnProcess(
            preparedNpm.command,
            preparedNpm.args,
            preparedNpm.options,
          );
        } catch (error) {
          await cleanupLaunchSpecFile(hostAdapter, npmSpecPath);
          const message = error instanceof Error ? error.message : String(error);
          appendLog('stderr', `Failed to launch dependency installer: ${message}`);
          serviceState.set({ kind: 'error', code: 'DEPS_BOOTSTRAP_FAILED', message });
          return;
        }

        activeChild = npmChild;
        const npmExit = await new Promise<ProcessExitEvent>((resolve) => {
          npmChild.onStdout((line) => {
            if (generation === runGeneration) {
              appendLog('stdout', line);
            }
          });
          npmChild.onStderr((line) => {
            if (generation === runGeneration) {
              appendLog('stderr', line);
            }
          });
          npmChild.onExit((exitEvent) => {
            resolve(exitEvent);
          });
        });

        if (activeChild === npmChild) {
          activeChild = null;
        }
        if (generation !== runGeneration) {
          return;
        }

        if (npmExit.code !== 0) {
          const codeLabel =
            npmExit.code !== null
              ? String(npmExit.code)
              : (npmExit.signal ?? npmExit.errorCode ?? 'unknown');
          const message = npmExit.error
            ? `Dependency installation failed (${codeLabel}): ${npmExit.error}`
            : `Dependency installation exited with ${codeLabel}`;
          appendLog('stderr', message);
          serviceState.set({ kind: 'error', code: 'DEPS_BOOTSTRAP_FAILED', message });
          return;
        }

        const verifiedDeps = await hasInstalledAppDependencies(hostAdapter, effectiveAppRoot);
        if (generation !== runGeneration) {
          return;
        }
        if (!verifiedDeps) {
          const message = `Dependency installation completed, but @deepseek-ai/dsh is still missing under ${effectiveAppRoot}`;
          appendLog('stderr', message);
          serviceState.set({ kind: 'error', code: 'DEPS_BOOTSTRAP_INCOMPLETE', message });
          return;
        }
        appendLog('system', 'Runtime dependencies installed successfully.');
      }
    }

    const launchArgs = buildLaunchArgs(effectiveScriptPath, settings);
    appendLog('system', `Launching ${runtime.binaryPath} ${launchArgs.join(' ')}`);

    let child: ProcessHandle;
    let launchSpecPath: string | undefined;
    try {
      const preparedLaunch = await prepareDirectNodeInvocation(
        hostAdapter,
        runtime.binaryPath,
        launchArgs,
        {
          cwd: effectiveAppRoot,
          env: networkEnv.env,
          unsetEnv: networkEnv.unsetEnv,
        },
      );
      launchSpecPath = preparedLaunch.specPath;
      if (generation !== runGeneration) {
        await cleanupLaunchSpecFile(hostAdapter, launchSpecPath);
        return;
      }
      child = hostAdapter.spawnProcess(
        preparedLaunch.command,
        preparedLaunch.args,
        preparedLaunch.options,
      );
    } catch (error) {
      await cleanupLaunchSpecFile(hostAdapter, launchSpecPath);
      const message = error instanceof Error ? error.message : String(error);
      appendLog('stderr', `Failed to spawn Virtualism host: ${message}`);
      serviceState.set({ kind: 'error', code: 'SPAWN_FAILED', message });
      return;
    }

    activeChild = child;
    serviceState.set({ kind: 'starting', pid: child.pid, scriptPath: effectiveScriptPath });

    const handleOutputLine = (stream: 'stdout' | 'stderr', line: string): void => {
      if (generation !== runGeneration) {
        return;
      }
      appendLog(stream, line);
      const stateNow = serviceState();
      if (stateNow.kind !== 'starting') {
        return;
      }
      const entryUrl = extractAnnouncedEntryUrl(line, settings.host, settings.port);
      if (entryUrl === null) {
        return;
      }
      serviceState.set({
        kind: 'running',
        pid: child.pid,
        entryUrl,
        scriptPath: effectiveScriptPath,
      });
      if (settings.autoOpenBrowser) {
        void hostAdapter.openExternalUrl(entryUrl).catch((openError) => {
          appendLog('stderr', `Failed to auto-open browser: ${String(openError)}`);
        });
      }
    };

    child.onStdout((line) => handleOutputLine('stdout', line));
    child.onStderr((line) => handleOutputLine('stderr', line));
    child.onExit((exitEvent) => {
      if (generation !== runGeneration) {
        return;
      }
      activeChild = null;
      const previousState = serviceState();
      if (previousState.kind === 'stopping') {
        appendLog('system', 'Virtualism host stopped.');
        serviceState.set({ kind: 'idle' });
        return;
      }
      const codeLabel =
        exitEvent.code !== null
          ? String(exitEvent.code)
          : (exitEvent.signal ?? exitEvent.errorCode ?? 'unknown');
      const message = exitEvent.error
        ? `Process exited (${codeLabel}): ${exitEvent.error}`
        : `Virtualism host exited unexpectedly (${codeLabel})`;
      appendLog('stderr', message);
      serviceState.set({
        kind: 'error',
        code: exitEvent.errorCode ?? 'PROCESS_EXITED',
        message,
      });
    });
  }

  function stop(): void {
    const current = serviceState();
    if (activeChild !== null && (current.kind === 'starting' || current.kind === 'running')) {
      const childToKill = activeChild;
      serviceState.set({ kind: 'stopping', pid: childToKill.pid });
      appendLog('system', `Stopping Virtualism host (PID ${childToKill.pid})...`);
      try {
        childToKill.kill();
      } catch (error) {
        appendLog('stderr', `Error while stopping child process: ${String(error)}`);
        activeChild = null;
        serviceState.set({ kind: 'idle' });
      }
      return;
    }
    if (current.kind === 'bootstrapping-deps') {
      runGeneration += 1;
      const childToKill = activeChild;
      activeChild = null;
      appendLog('system', 'Dependency installation cancelled.');
      if (childToKill !== null) {
        try {
          childToKill.kill();
        } catch (error) {
          appendLog('stderr', `Error while stopping dependency installer: ${String(error)}`);
        }
      }
      serviceState.set({ kind: 'idle' });
      return;
    }
    if (current.kind === 'provisioning-node') {
      runGeneration += 1;
      serviceState.set({ kind: 'idle' });
    }
  }

  function dispose(): void {
    runGeneration += 1;
    if (activeChild !== null) {
      const childToKill = activeChild;
      activeChild = null;
      try {
        childToKill.kill();
      } catch (error) {
        console.warn('Error terminating child process during launcher dispose', error);
      }
    }
    serviceState.set({ kind: 'idle' });
  }

  return {
    state: () => serviceState(),
    logs: () => logEntries(),
    lastScriptPath: () => lastScript(),
    appendLog,
    clearLogs,
    formatLogsForClipboard,
    start,
    stop,
    dispose,
  };
}
