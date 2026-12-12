import { assertNever, type SandboxUiLayoutMode } from '@virtualism/shared';

/**
 * Scope inputs identifying a session's stage configuration.
 * Any change in `scopeKey` synchronously resets surface overrides and immersive chrome.
 */
export interface StageScopeInput {
  readonly sessionId?: string;
  readonly sandboxUiMode?: SandboxUiLayoutMode;
  readonly pluginRendererId?: string;
}

/**
 * Immutable capability snapshot describing which non-native stage surfaces exist
 * for the active session scope.
 */
export interface StageSurfaceCapabilities {
  readonly scopeKey: string;
  readonly sandboxUiMode?: SandboxUiLayoutMode;
  readonly hasPluginRenderer: boolean;
}

/** Axis 1 — User's preferred surface selection within the current scope. */
export type PreferredStageSurface = 'auto' | 'project' | 'plugin' | 'classic';

/** Axis 1 — Concrete stage surface resolved from preference and session capabilities. */
export type ResolvedStageSurface =
  | { readonly kind: 'project-stage' }
  | { readonly kind: 'project-companion'; readonly mode: 'sidebar' | 'hud' }
  | { readonly kind: 'plugin' }
  | { readonly kind: 'classic' };

/** Axis 2 — Chrome presentation mode, strictly orthogonal to active surface selection. */
export type StageChromeMode = 'workspace' | 'immersive';

/** Scope-bound stage view state held across renders. */
export interface StageViewState {
  readonly scopeKey: string;
  readonly preferredSurface: PreferredStageSurface;
  readonly chrome: StageChromeMode;
}

/** Pure transition events for the orthogonal stage view state machine. */
export type StageViewEvent =
  | { readonly type: 'ENTER_IMMERSIVE' }
  | { readonly type: 'EXIT_IMMERSIVE' }
  | { readonly type: 'SELECT_SURFACE'; readonly surface: PreferredStageSurface };

/** Workspace header control visibility derived purely from the resolved stage view. */
export interface ResolvedStageHeaderControls {
  /** Show 1-click button to return to the project's `sandboxUi` surface. */
  readonly showReturnToProject: boolean;
  /** Show 1-click button to enter immersive fullscreen chrome. */
  readonly showEnterImmersive: boolean;
  /** Show 1-click button to switch from a full non-native stage to Classic Narrative view. */
  readonly showSwitchToClassic: boolean;
  /** Show 1-click button to switch to (or return to) the matched plugin Story Renderer. */
  readonly showSwitchToPlugin: boolean;
  /** Highlight the plugin switcher as the primary return control when viewing Classic without project `sandboxUi`. */
  readonly emphasizePluginReturn: boolean;
}

/** Complete synchronous projection of stage surface, chrome mode, and header controls. */
export interface ResolvedStageView {
  readonly state: StageViewState;
  readonly activeSurface: ResolvedStageSurface;
  readonly chrome: StageChromeMode;
  readonly canEnterImmersive: boolean;
  readonly controls: ResolvedStageHeaderControls;
}

/**
 * Computes a deterministic scope key from session identity, sandbox layout mode, and
 * custom plugin renderer id so scope transitions reset transient overrides synchronously.
 */
export function buildStageScopeKey(input: Readonly<StageScopeInput>): string {
  const sessionPart = input.sessionId ?? '__none__';
  const sandboxPart = input.sandboxUiMode ?? 'none';
  const pluginPart = input.pluginRendererId ?? 'default';
  return `${sessionPart}::${sandboxPart}::${pluginPart}`;
}

/** Creates the clean default workspace state bound to `scopeKey`. */
export function createInitialStageViewState(scopeKey: string): StageViewState {
  return {
    scopeKey,
    preferredSurface: 'auto',
    chrome: 'workspace',
  };
}

/**
 * Synchronously resets state when `capabilities.scopeKey` changes, eliminating
 * multi-render `useEffect` reset cascades.
 */
export function normalizeStageViewState(
  state: Readonly<StageViewState>,
  capabilities: Readonly<StageSurfaceCapabilities>,
): StageViewState {
  if (state.scopeKey !== capabilities.scopeKey) {
    return createInitialStageViewState(capabilities.scopeKey);
  }
  return state;
}

function resolveProjectSurface(
  sandboxUiMode: SandboxUiLayoutMode | undefined,
):
  | Extract<ResolvedStageSurface, { readonly kind: 'project-stage' | 'project-companion' }>
  | undefined {
  if (sandboxUiMode === undefined) {
    return undefined;
  }
  switch (sandboxUiMode) {
    case 'stage':
      return { kind: 'project-stage' };
    case 'sidebar':
    case 'hud':
      return { kind: 'project-companion', mode: sandboxUiMode };
    default:
      return assertNever(sandboxUiMode);
  }
}

function resolveAutoSurface(
  capabilities: Readonly<StageSurfaceCapabilities>,
): ResolvedStageSurface {
  const projectSurface = resolveProjectSurface(capabilities.sandboxUiMode);
  if (projectSurface !== undefined) {
    return projectSurface;
  }
  if (capabilities.hasPluginRenderer) {
    return { kind: 'plugin' };
  }
  return { kind: 'classic' };
}

function resolveActiveSurface(
  preferred: PreferredStageSurface,
  capabilities: Readonly<StageSurfaceCapabilities>,
): ResolvedStageSurface {
  switch (preferred) {
    case 'auto':
      return resolveAutoSurface(capabilities);
    case 'project':
      return resolveProjectSurface(capabilities.sandboxUiMode) ?? resolveAutoSurface(capabilities);
    case 'plugin':
      return capabilities.hasPluginRenderer ? { kind: 'plugin' } : resolveAutoSurface(capabilities);
    case 'classic':
      return { kind: 'classic' };
    default:
      return assertNever(preferred);
  }
}

function isSurfaceImmersiveCapable(surface: Readonly<ResolvedStageSurface>): boolean {
  switch (surface.kind) {
    case 'project-stage':
    case 'plugin':
      return true;
    case 'project-companion':
    case 'classic':
      return false;
    default:
      return assertNever(surface);
  }
}

function resolveHeaderControls(
  activeSurface: Readonly<ResolvedStageSurface>,
  capabilities: Readonly<StageSurfaceCapabilities>,
  canEnterImmersive: boolean,
): ResolvedStageHeaderControls {
  const hasProjectSandboxUi = capabilities.sandboxUiMode !== undefined;
  switch (activeSurface.kind) {
    case 'project-stage':
      return {
        showReturnToProject: false,
        showEnterImmersive: canEnterImmersive,
        showSwitchToClassic: true,
        showSwitchToPlugin: capabilities.hasPluginRenderer,
        emphasizePluginReturn: false,
      };
    case 'project-companion':
      return {
        showReturnToProject: false,
        showEnterImmersive: false,
        showSwitchToClassic: false,
        showSwitchToPlugin: capabilities.hasPluginRenderer,
        emphasizePluginReturn: false,
      };
    case 'plugin':
      return {
        showReturnToProject: hasProjectSandboxUi,
        showEnterImmersive: canEnterImmersive,
        showSwitchToClassic: true,
        showSwitchToPlugin: false,
        emphasizePluginReturn: false,
      };
    case 'classic':
      return {
        showReturnToProject: hasProjectSandboxUi,
        showEnterImmersive: false,
        showSwitchToClassic: false,
        showSwitchToPlugin: capabilities.hasPluginRenderer,
        emphasizePluginReturn: !hasProjectSandboxUi && capabilities.hasPluginRenderer,
      };
    default:
      return assertNever(activeSurface);
  }
}

/**
 * Pure projection resolving the active surface, chrome mode, and workspace controls
 * from `state` and `capabilities`.
 */
export function resolveStageView(
  state: Readonly<StageViewState>,
  capabilities: Readonly<StageSurfaceCapabilities>,
): ResolvedStageView {
  const normalized = normalizeStageViewState(state, capabilities);
  const activeSurface = resolveActiveSurface(normalized.preferredSurface, capabilities);
  const canEnterImmersive = isSurfaceImmersiveCapable(activeSurface);
  const chrome: StageChromeMode =
    normalized.chrome === 'immersive' && canEnterImmersive ? 'immersive' : 'workspace';
  const controls = resolveHeaderControls(activeSurface, capabilities, canEnterImmersive);

  return {
    state: normalized,
    activeSurface,
    chrome,
    canEnterImmersive,
    controls,
  };
}

/**
 * Pure state transition reducer for the two-axis stage state machine.
 *
 * Key invariants:
 * - `ENTER_IMMERSIVE` only activates when `canEnterImmersive` is true and strictly preserves `preferredSurface`.
 * - `EXIT_IMMERSIVE` only changes `chrome` back to `'workspace'` and NEVER mutates `preferredSurface`.
 * - `SELECT_SURFACE` updates `preferredSurface` and always keeps `chrome` in `'workspace'`.
 */
export function reduceStageViewState(
  state: Readonly<StageViewState>,
  event: Readonly<StageViewEvent>,
  capabilities: Readonly<StageSurfaceCapabilities>,
): StageViewState {
  const resolved = resolveStageView(state, capabilities);
  const current = resolved.state;

  switch (event.type) {
    case 'ENTER_IMMERSIVE': {
      if (!resolved.canEnterImmersive) {
        if (current.chrome === 'workspace') {
          return current;
        }
        return {
          scopeKey: current.scopeKey,
          preferredSurface: current.preferredSurface,
          chrome: 'workspace',
        };
      }
      if (current.chrome === 'immersive') {
        return current;
      }
      return {
        scopeKey: current.scopeKey,
        preferredSurface: current.preferredSurface,
        chrome: 'immersive',
      };
    }
    case 'EXIT_IMMERSIVE': {
      if (current.chrome === 'workspace') {
        return current;
      }
      return {
        scopeKey: current.scopeKey,
        preferredSurface: current.preferredSurface,
        chrome: 'workspace',
      };
    }
    case 'SELECT_SURFACE': {
      if (current.preferredSurface === event.surface && current.chrome === 'workspace') {
        return current;
      }
      return {
        scopeKey: current.scopeKey,
        preferredSurface: event.surface,
        chrome: 'workspace',
      };
    }
    default:
      return assertNever(event);
  }
}
